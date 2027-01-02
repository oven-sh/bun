// For runtime/system/loop.js: waiting for descriptors, and threads for the calls that block.
#include "Natives.h"

#ifdef HAS_STATIC_TIER

#include "BunProcess.h"
#include "BunSignalActions.h"
#include "BunStaticTierLikeness.h"
#include "GeneratedDomContext.h"
#include "StaticTierSources.h"
#include "ZeroStack.h"
#include "ZigGlobalObject.h"
#include "headers-handwritten.h"
#include "libusockets.h"
#include <JavaScriptCore/DeferGCInlines.h>
#include <JavaScriptCore/HeapIterationScope.h>
#include <JavaScriptCore/JSFinalizationRegistry.h>
#include <JavaScriptCore/Protect.h>
#include <JavaScriptCore/SubspaceInlines.h>
#include <bun-usockets/src/internal/internal.h>
#include <condition_variable>
#include <deque>
#include <linux/futex.h>
#include <list>
#include <map>
#include <netinet/in.h>
#include <poll.h>
#include <semaphore.h>
#include <sys/epoll.h>
#include <sys/eventfd.h>
#include <sys/ioctl.h>
#include <sys/mman.h>
#include <sys/prctl.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/sysinfo.h>
#include <sys/uio.h>
#include <unicode/utf8.h>
#include <wtf/HashCountedSet.h>
#include <wtf/MainThread.h>
#include <wtf/NumberOfCores.h>
#include <wtf/PageBlock.h>
#include <wtf/RAMSize.h>
#include <wtf/SetForScope.h>

extern "C" bool mi_on_thread_idle_start() noexcept;
extern "C" void mi_on_thread_idle_end() noexcept;
extern "C" void mi_option_set(int option, long value) noexcept;
extern std::atomic<bool (*)()> Bun__giveUpThread;
extern std::atomic<size_t (*)()> Bun__ramSizeOfProgram;
extern std::atomic<int (*)()> Bun__processorCountOfProgram;
extern std::atomic<bool (*)(bool)> Bun__makeRoomForChild;
extern "C" void Bun__atexit(void (*)(void));
extern "C" void Bun__StaticCodec__freeSpare();
extern "C" void Bun__StaticTier__holdLoop(bool);
extern "C" void Bun__StaticTier__closeAtOnce(bool);
extern "C" bool Bun__StaticTier__isUncollected(int fd);
extern "C" void Bun__StaticTier__forgetUncollected(int fd);
extern "C" bool Bun__StaticTier__isHeld(us_listen_socket_t*, uint8_t kind, void* owner);
extern "C" void Bun__StaticTier__queueImmediates(bool endsTurn);
extern "C" uint64_t Bun__StaticTier__formerListener(us_socket_group_t*);
extern "C" void uws_listen_socket_take_over(us_listen_socket_t*, us_socket_t*);
extern "C" void Bun__StaticTier__runJobs();
extern "C" bool Bun__StaticTier__hasDeferredWork();
extern "C" void Bun__StaticTier__passCheckpoint();
extern "C" void Bun__StaticTier__queueSignals();
extern "C" void Bun__StaticTier__noteEnding(bool hasFailed, bool hasPrintedError, bool hasDrained, bool isCommonJS);
extern "C" void Bun__EventLoop__enter(Zig::GlobalObject*);
extern "C" void Bun__EventLoop__exit(Zig::GlobalObject*);
extern "C" bool Bun__hasJobsForCheckpoint(Zig::GlobalObject*);
extern "C" bool Bun__isNextTickQueueNew();
extern "C" void Bun__ageNextTickQueue();
extern "C" bool Bun__StaticTier__isOfHttpServer(uint8_t kind);
extern "C" us_loop_t* uws_get_loop();
extern "C" bool uws_socket_is_h2(us_socket_t*);

namespace Bun::StaticTier::Natives {

std::string Argument::utf8() const
{
    if (text.isNull())
        return { reinterpret_cast<const char*>(bytes.data()), bytes.size() };
    if (text.is8Bit() && charactersAreAllASCII(text.span8()))
        return { reinterpret_cast<const char*>(text.span8().data()), text.length() };
    std::string out;
    out.reserve(text.length());
    for (char32_t c : text.codePoints()) {
        char units[4];
        size_t count = 0;
        U8_APPEND_UNSAFE(units, count, U_IS_SURROGATE(c) ? 0xfffd : c);
        count == 1 ? out += units[0] : out.append(units, count);
    }
    return out;
}

String decode(std::string_view utf8)
{
    return String::fromUTF8ReplacingInvalidSequences(std::span(reinterpret_cast<const char8_t*>(utf8.data()), utf8.size()));
}

#define X(area) area::all,
static constexpr std::array areas { STATIC_NATIVE_AREAS(X) };
#undef X

Value call(unsigned number, Arguments given)
{
    RELEASE_ASSERT(number >> 8 < areas.size());
    auto natives = areas[number >> 8]();
    RELEASE_ASSERT((number & 255) < natives.size());
    Memory::countCall();
    return natives[number & 255].call(given);
}

std::string_view nameOf(unsigned number)
{
    return areas[number >> 8]()[number & 255].name;
}

void describe()
{
    // BunStaticTier.cpp takes too long to compile for something that changes with each of these files.
    puts("sources " STATIC_TIER_SOURCES);
    for (unsigned area = 0; area < areas.size(); area++) {
        for (unsigned number = area << 8; auto& native : areas[area]())
            printf("native %s %u %s\n", native.name, number++, native.result);
    }
}

namespace Loop {
static int64_t connectionCount();
static bool startThread(void* (*run)(void*), void* argument = nullptr, size_t stackSize = 4 << 20);
}

#include "StaticMemory.h"
#include "StaticRelief.h"

namespace Loop {

static void beforeInputOfPoll(us_poll_t*);
static int needsRelief(us_poll_t*);
static void passOnConnections(std::span<epoll_event>, us_loop_t*);

static int poller()
{
    static int fd = -1;
    return fd < 0 ? fd = epoll_create1(EPOLL_CLOEXEC) : fd;
}

// The room before the batch is for "runLodger".
static std::array<epoll_event, 4096> roomForEvents;
constexpr auto batch = std::span(roomForEvents).last(256);
// The descriptors that the last wait found, and that have not had their turn.
static std::span<epoll_event> unserved;
static bool batchHasSent;
static int eventsOfBatch;
static int sizeOfBatch() { return eventsOfBatch; }

// The sockets of Bun.serve are in the same poller, so that a request takes one wait. Their events have a pointer, and the others this mark.
constexpr uint64_t ownMark = 1ull << 63;
// Stands for all of those sockets, with no events. They are at the start of the batch, and only good until the next call of "nextEvent".
static int lodger;
static int eventsOfLodger;
static us_loop_t* loopOfLodger;
extern "C" bool Bun__StaticTier__lodge(us_loop_t* loop, int fd)
{
    us_loop_set_doorman(loop, beforeInputOfPoll, needsRelief);
    return lodger = fd, loopOfLodger = loop, !us_loop_lodge(loop, poller());
}
// Returns how many it has.
static int putLodgerFirst(std::span<epoll_event> events)
{
    int count = 0;
    for (auto found = events.begin(); found != events.end(); found++) {
        if (!(found->data.u64 & ownMark))
            std::rotate(events.begin() + count++, found, found + 1);
    }
    return count;
}
// One turn serves every socket that is ready, with the bounds of us_internal_drain_ready_polls.
// The other loop, if any, takes the connections of the servers that have moved there.
extern "C" void Bun__StaticTier__runLodger(us_loop_t* loop, us_loop_t* other)
{
    auto run = [&](std::span<epoll_event> events) {
        if (other) [[unlikely]]
            passOnConnections(events, other);
        us_loop_run_events(loop, events.data(), events.size());
    };
    bool hasMore = eventsOfLodger && std::to_address(unserved.end()) == std::to_address(batch.end());
    run(batch.first(std::exchange(eventsOfLodger, 0)));
    for (int left = 48; hasMore && left; left--) {
        std::span room(std::max(&roomForEvents[1023], unserved.data()) - 1023, unserved.data());
        auto events = room.first(std::max(epoll_wait(poller(), room.data(), room.size(), 0), 0));
        size_t count = putLodgerFirst(events);
        hasMore = count && events.size() == room.size();
        for (size_t n = events.size(); n-- > count;) {
            // If one of the others comes again, the kernel has been through all of them.
            if (std::ranges::any_of(unserved, [&](auto& known) { return known.data.fd == events[n].data.fd; }))
                hasMore = false;
            else
                unserved = { unserved.data() - 1, unserved.size() + 1 }, unserved[0] = events[n];
        }
        run(events.first(count));
    }
}

// In milliseconds of the coarse clock. Many a program calls unref() or close() within the first.
constexpr uint64_t youth = 1000, afterTraffic = 100;

// Those of acceptors.js and serve.js.
struct Listener {
    int fd;
    bool isHeld;
    uint64_t since;
};
static Vector<Listener, 4>* listeners;
static void noteListener(int fd, bool isOpen, bool isHeld)
{
    if (!listeners)
        listeners = new Vector<Listener, 4>;
    if (size_t at = listeners->findIf([&](auto& known) { return known.fd == fd; }); at == notFound)
        listeners->append({ fd, isHeld, us_internal_coarse_ms() });
    else if (isOpen)
        listeners->at(at).isHeld = isHeld;
    else
        listeners->removeAt(at);
}
static std::span<const Listener> ownListeners() { return listeners ? listeners->span() : std::span<const Listener>(); }

// Whether a client has had an event since the last wait, and until when the earlier ones count.
static bool turnHasTraffic;
static uint64_t quietFrom;
static uint32_t turns;
static int64_t turnOfLoop() { return turns; }
static void endTraffic()
{
    if (std::exchange(turnHasTraffic, false))
        quietFrom = us_internal_coarse_ms() + afterTraffic;
}
static void endTurn() { turns++, endTraffic(); }
// The open connections of acceptors.js.
static BitVector* clients;
void noteClient(int fd)
{
    if (!clients)
        clients = new BitVector;
    clients->ensureSize(std::bit_ceil(fd + 1u)), clients->quickSet(fd);
    turnHasTraffic = true;
}
// Roughly. The two loops may be the same.
static int64_t connectionCount()
{
    auto polls = [](us_loop_t* loop) { return loop ? loop->num_polls : 0; };
    return (clients ? clients->bitCount() : 0) + std::max(polls(loopOfLodger), polls(Network::servingInEngine));
}

static bool isAccepted(int fd) { return clients && clients->get(fd); }

void beforeInput()
{
    if (Relief::isDue()) [[unlikely]]
        Relief::collect();
}
static bool isOfClient(us_poll_t* poll)
{
    int type = us_internal_poll_type(poll);
    auto* socket = reinterpret_cast<us_socket_t*>(poll);
    if (type == POLL_TYPE_SEMI_SOCKET)
        return !(us_poll_events(poll) & LIBUS_SOCKET_WRITABLE);
    return type == POLL_TYPE_SOCKET && (socket->group->head_listen_sockets || Bun__StaticTier__isOfHttpServer(socket->kind) || uws_socket_is_h2(socket));
}
// See adoption.js.
static bool hasGivenDescriptor;
// A socket that has been upgraded to TLS has left the group of its server, and nothing tells it from an outgoing one.
static bool mayBeUpgraded(us_poll_t* poll)
{
    return (hasGivenDescriptor || Network::servingInEngine) && us_internal_poll_type(poll) == POLL_TYPE_SOCKET && reinterpret_cast<us_socket_t*>(poll)->ssl;
}
static bool isShortFor(us_poll_t* poll)
{
    return (isOfClient(poll) || mayBeUpgraded(poll)) && Relief::isDue();
}
static bool hasLeftChunks(us_poll_t* poll)
{
    return hasGivenDescriptor && !callback && mayBeUpgraded(poll) && Memory::runtime->haveChunksPiledUp();
}
NEVER_INLINE static void releaseChunks(us_poll_t* poll)
{
    int waiting = 0;
    ioctl(us_poll_fd(poll), FIONREAD, &waiting);
    Memory::runtime->releaseChunks(waiting);
}
static int needsRelief(us_poll_t* poll)
{
    return isShortFor(poll) || hasLeftChunks(poll);
}
static void beforeInputOfPoll(us_poll_t* poll)
{
    if (!isShortFor(poll)) [[likely]]
        return hasLeftChunks(poll) ? releaseChunks(poll) : void();
    // Below a native, only a callback can collect. This is SHORT_OF_MEMORY in serving.js.
    Value event[] = { -1 };
    callback ? void(callBack(event)) : Relief::collect();
}
static bool usesFifthOfMemory() { return Memory::level.own > Memory::level.left / 4; }
static bool hasMuchMemory() { return Memory::level.hasMoreThan(4l << 30); }
// What is left under the nearest limit of any kind, and what the process has, or 0. To measure each time would put off the checks of the heap.
static Value roomAndUse()
{
    if (!Memory::level.reserve)
        Memory::measure(16 << 20);
    int64_t own = Memory::ownBytes();
    double room = Memory::level.reserve && Memory::level.room() > -Memory::level.reserve ? Memory::level.room() + Memory::level.own - own : 1ll << 50;
    if (Memory::isLimited)
        room = std::min<double>(room, Memory::runtime->stillAllowed());
    return List { std::max(room, 0.0), static_cast<double>(own) };
}
// Takes the bytes that the measurement misses.
static bool isShortOfMemory(int64_t unlisted)
{
    auto level = Memory::measure(16 << 20);
    return level.reserve && level.room() > -level.reserve && level.room() - unlisted < level.reserve * 3 / 2;
}
static void reviewTurn(bool hasEnded)
{
    // The engine's calls get here too, in the middle of its turn.
    if (static uint32_t reviewed; Relief::isServer && std::exchange(reviewed, turns) != turns)
        Relief::reviewTurn(hasEnded);
}

// The newest comes first. A loop has a group for each server and each kind of client.
static bool someListener(us_loop_t* loop, auto test)
{
    for (auto* group = loop ? loop->data.head : nullptr; group; group = group->next) {
        if (group->head_listen_sockets && test(*group->head_listen_sockets))
            return true;
    }
    return false;
}
static bool listens(us_loop_t* loop)
{
    return someListener(loop, [](auto&) { return true; });
}

// See movedserver.js. The engine's server is known by the inode of its listening socket, since it may be gone at any time.
static uint64_t inodeOf(us_listen_socket_t& listener)
{
    struct stat status;
    return fstat(us_poll_fd(&listener.s.p), &status) ? 0 : status.st_ino;
}
static us_socket_t* connectionOf(const epoll_event& event)
{
    auto* socket = static_cast<us_socket_t*>(event.data.ptr);
    return socket && us_internal_poll_type(static_cast<us_poll_t*>(event.data.ptr)) == POLL_TYPE_SOCKET ? socket : nullptr;
}
// As in server.rs.
struct FormerListener {
    us_socket_group_t* group;
    uint64_t inode;
};
extern "C" FormerListener Bun__StaticTier__noteMove(us_listen_socket_t* listener)
{
    // The next wait finds these again, and then they can be passed on.
    for (int n = loopOfLodger->current_ready_poll + 1; n < loopOfLodger->num_ready_polls; n++) {
        auto& event = loopOfLodger->ready_polls[n];
        if (auto* socket = connectionOf(event); socket && socket->group == listener->accept_group)
            event.data.ptr = nullptr;
    }
    return { listener->accept_group, inodeOf(*listener) };
}
// Clears the events of those that have gone.
NEVER_INLINE static void passOnConnections(std::span<epoll_event> events, us_loop_t* loop)
{
    for (auto& event : events) {
        auto* socket = connectionOf(event);
        uint64_t inode = socket ? Bun__StaticTier__formerListener(socket->group) : 0;
        if (!inode)
            continue;
        someListener(loop, [&](auto& listener) {
            bool isSuccessor = listener.accept_group->vtable == socket->group->vtable && inodeOf(listener) == inode;
            return isSuccessor && (uws_listen_socket_take_over(&listener, socket), true);
        });
        if (socket->group->loop == loop)
            event.data.ptr = nullptr;
    }
}

// The engine reports nothing, so that other programs do not pay for this.
static us_loop_t* loopOfEngine;
static void* pollOfGuest;
// It starts as 0, and a listening socket never lingers.
static size_t& sinceOf(us_listen_socket_t& listener) { return listener.s.lingered_bytes; }
NEVER_INLINE static void lookAtEngine(us_loop_t* loop)
{
    static bool hasHadClient;
    if (!listens(loop))
        return void(hasHadClient = false);
    if (!std::exchange(Network::servingInEngine, loop))
        us_loop_set_doorman(loop, beforeInputOfPoll, needsRelief);
    someListener(loop, [](auto& listener) { return sinceOf(listener) || (sinceOf(listener) = us_internal_coarse_ms(), false); });
    // The socket of an event may have been freed. So after the first client, outgoing ones count too.
    for (int n = 0; n < loop->num_ready_polls && !turnHasTraffic; n++) {
        void* poll = loop->ready_polls[n].data.ptr;
        bool isFilePoll = loop->ready_polls[n].data.u64 >> 48;
        if (!poll || isFilePoll || poll == pollOfGuest || poll == loop->data.wakeup_async)
            continue;
        auto hasClient = [&](auto& listener) { return poll == &listener || listener.accept_group->head_sockets; };
        turnHasTraffic = hasHadClient = hasHadClient || loop->data.quic_head || someListener(loop, hasClient);
    }
}
// The engine may take in much while no static code runs, and with no event of a client: with downloads, or over QUIC.
static void watchMemory(us_loop_t* loop)
{
    // A process that has never used much of its memory has little to free.
    if (Memory::level.reserve <= std::min(Memory::limit.bytes, Memory::limit.around.first) / 64 && !loop->data.quic_head)
        return;
    // Each turn may just have had a look that does not collect.
    static uint64_t lastSecond;
    if (uint64_t second = us_internal_coarse_ms() >> 10; std::exchange(lastSecond, second) != second || Memory::isStale())
        Memory::runtime->checkAndCollect();
}
uint64_t coarseTime() { return us_internal_coarse_ms(); }
// Like those of the engine's collector, its timer does not keep the loop alive.
NEVER_INLINE static void wakeEngineWithin(us_loop_t* loop, uint64_t milliseconds)
{
    static uint64_t due;
    static auto* timer = new RunLoop::Timer(RunLoop::currentSingleton(), "lull"_s, [] { due = 0; });
    // The coarse clock lags behind.
    constexpr uint64_t slack = 20;
    if (uint64_t time = coarseTime() + milliseconds; !due || time + slack < due) {
        due = time, timer->startOneShot(1_ms * (milliseconds + slack));
        // The timeout of this turn has been chosen already.
        us_wakeup_loop(loop);
    }
}
// An estimate, from a few hundred descriptors at most. It takes about ten system calls while few are open.
struct DescriptorUse {
    int limit = 0, free = 0, open = 0;
    // Those that are no sockets, if many are open.
    int files = 0;
    int calls = 0;
    // Any process with the engine has about so many.
    static constexpr int usual = 16;
    explicit DescriptorUse(bool countsFiles)
    {
        rlimit limits;
        limit = getrlimit(RLIMIT_NOFILE, &limits) ? 0 : std::min<rlim_t>(limits.rlim_cur, INT_MAX / 2);
        // It is odd, since sockets and files often take turns.
        int stride = limit >> 8 | 1;
        Vector<int, 512> found;
        for (int64_t fd = usual, step, leap = stride; fd < limit; fd += step, calls++) {
            if (fcntl(fd, F_GETFD) < 0)
                step = std::min(leap, limit - fd), free += step, leap *= 2;
            else
                step = leap = stride, open += step, found.append(fd);
        }
        if (!countsFiles || open < limit / 32)
            return;
        for (int fd : found) {
            int type;
            socklen_t size = sizeof type;
            if (calls++, getsockopt(fd, SOL_SOCKET, SO_TYPE, &type, &size) && errno == ENOTSOCK)
                files += stride;
        }
    }
};
// About how many have static owners. Those of children are sockets.
static int ownedDescriptors;
static List descriptorUse(bool countsFiles, int owned)
{
    ownedDescriptors = owned;
    DescriptorUse use(countsFiles);
    return { use.limit, use.free, use.files };
}
// Whether so many are open beside the files of uncollected.rs and the clients of servers. Any number of them could lie between samples.
static bool hasCollectibleDescriptors(int wanted, int limit)
{
    constexpr int longestGap = 1 << 16;
    Vector<in_port_t, 8> ports;
    for (int fd = DescriptorUse::usual, last = fd; fd < limit && fd - last < longestGap && wanted; fd++) {
        union {
            sockaddr any;
            sockaddr_in internet;
        } address {};
        socklen_t size = sizeof address;
        if (Bun__StaticTier__isUncollected(fd))
            last = fd;
        else if (getsockname(fd, &address.any, &size)) {
            if (errno != EBADF)
                last = fd, wanted--;
        } else if (last = fd; address.any.sa_family == AF_UNIX) {
            // A client has the name of its listener.
            wanted -= size <= sizeof(sa_family_t);
        } else {
            // Or its port, which IPv6 has in the same place.
            wanted -= ports.appendIfNotContains(address.internet.sin_port);
        }
    }
    return !wanted;
}
// Whether a FinalizationRegistry of the engine waits for an object, and may then close any descriptor.
static bool engineHasRegistrations()
{
    auto* global = defaultGlobalObject();
    auto* space = global ? global->vm().heap.finalizationRegistrySpace<JSC::SubspaceAccess::Concurrently>() : nullptr;
    if (!space)
        return false;
    JSC::DeferGCForAWhile deferred(global->vm());
    JSC::HeapIterationScope scope(global->vm().heap);
    bool isFound = false;
    space->forEachLiveCell([&](JSC::HeapCell* cell, JSC::HeapCell::Kind) {
        if (isFound)
            return;
        auto* registry = static_cast<JSC::JSFinalizationRegistry*>(cell);
        auto* function = dynamicDowncast<JSC::JSFunction>(registry->internalField(JSC::JSFinalizationRegistry::Field::Callback).get());
        Locker locker { registry->cellLock() };
        // That of node:diagnostics_channel has the names of channels, in any server.
        if (function && function->isHostOrBuiltinFunction())
            isFound = registry->liveRegistrations(locker).containsIf([](auto& entry) { return !entry.heldValue.isString() && !entry.heldValue.isSymbol(); });
        else
            isFound = registry->liveCount(locker);
    });
    return isFound;
}
static double sizeOfEngine() { return Memory::runtime->sizeOfEngine(); }
static void closeAtOnce(bool isOn) { Bun__StaticTier__closeAtOnce(isOn); }
static void noteCollectible(int fd) { Bun__StaticTier__forgetUncollected(fd); }
// The engine cannot collect the owner of a file while a dead object of the program has that. See runtime/system/descriptors.js.
static uint64_t nextLookAtDescriptors;
NEVER_INLINE static void lookAtDescriptors(us_loop_t* loop)
{
    uint64_t start = coarseTime();
    DescriptorUse use(true);
    int held = std::max(use.files, ownedDescriptors);
    bool areMany = held >= 8 && (held >= use.limit / 32 || use.free < 16);
    // In a sandbox, system calls may be slow.
    uint64_t end = coarseTime();
    nextLookAtDescriptors = end + 100 * std::min<uint64_t>(end - start, 10) + (areMany ? 30 + use.calls / 16 : 100 + use.calls / 2);
    if (areMany)
        Memory::runtime->tellOfDescriptors(), us_wakeup_loop(loop);
}
// See lull.h.
static void watchLull(us_loop_t* loop)
{
    if (double wait = Memory::runtime->collectInLull(); wait < 1 << 30) [[unlikely]]
        wait ? wakeEngineWithin(loop, wait) : us_wakeup_loop(loop);
    if (coarseTime() >= nextLookAtDescriptors) [[unlikely]]
        lookAtDescriptors(loop);
}
// Of node:http2. It may copy what the program has written to all streams in one turn, while no static code runs that could free that.
extern "C" void Bun__StaticTier__beforeWrite()
{
    if (!Bun__StaticTier__isRunning() || !isMainThread() || !Network::servingInEngine)
        return;
    if (Memory::isStale())
        Memory::runtime->check();
    Memory::runtime->collectIfPressed();
}
extern "C" bool Bun__StaticTier__isNearLimit() { return Bun__StaticTier__isRunning() && isMainThread() && Memory::isNearLimit(Memory::level); }
extern "C" size_t Bun__StaticTier__mostLength() { return Memory::runtime->mostLength(); }
// An engine that has only answered questions leaves the turns to static code.
static bool engineHasTurns;
void reviewTurn() { reviewTurn(!engineHasTurns); }
// What other threads are about to take beyond their credit.
static struct {
    std::atomic<int64_t> bytes;
    // It is odd while the loop makes room.
    std::atomic<uint32_t> round;
    // It has let a thread wait in vain, and not come round since.
    std::atomic<bool> isLoopAway;
} overdraft;
// A generous guess at how much longer than in Bun this turn has taken to start jobs and to pass their results on, less the pauses so far.
static constinit Patience delayOfTurn { 1_ms, 20_ms };
constexpr Seconds delayPerJob = 100_us, delayPerByte = 4_ns;
static void noteDelay(Seconds time) { delayOfTurn.earn(time), Memory::hadJobsSinceCollection = true; }
// Each pending job of the main thread counts as a poll of its loop.
static int pollsOfEngine() { return loopOfEngine ? loopOfEngine->num_polls : 0; }
static int notedPolls;
void noteNewJobs()
{
    if (int count = pollsOfEngine() - notedPolls; count > 0)
        notedPolls += count, noteDelay(delayPerJob * count);
}
void noteResultOfEngine(size_t bytes)
{
    if (pollsOfEngine() < notedPolls)
        notedPolls = pollsOfEngine(), noteDelay(delayPerJob + delayPerByte * bytes);
}
void noteCopyOfResult(size_t bytes)
{
    if (Memory::isLittleLeft)
        noteDelay(delayPerByte * bytes);
}
static void answerThreads()
{
    // The loop may need a thread's processor to get to the first result.
    delayOfTurn.reset(2_ms), notedPolls = pollsOfEngine();
    if (!overdraft.bytes.load(std::memory_order_relaxed) || overdraft.round & 1) [[likely]]
        return;
    overdraft.round++, overdraft.isLoopAway = false;
    Memory::runtime->makeRoomForThreads(overdraft.bytes.exchange(0));
    overdraft.round++, syscall(SYS_futex, &overdraft.round, FUTEX_WAKE_PRIVATE, INT_MAX);
}
void followEngine()
{
    static void (*beginTick)(us_loop_t*);
    if (!std::exchange(loopOfEngine, uws_get_loop()))
        beginTick = std::exchange(loopOfEngine->data.pre_cb, [](us_loop_t* loop) {
            lookAtEngine(loop), endTurn(), reviewTurn(true), answerThreads(), watchMemory(loop), watchLull(loop), engineHasTurns = isNewTurn = true;
            beginTick(loop);
            // The events stay until the next wait, so a collection just now has found them again. They are no traffic of the next turn.
            endTraffic();
        });
}

bool isServing()
{
    // Its primary may listen for it.
    static const bool isClusterWorker = getenv("NODE_UNIQUE_ID");
    if (isClusterWorker || (ownListeners().empty() && !listens(loopOfEngine)))
        return isClusterWorker;
    lookAtEngine(loopOfEngine);
    uint64_t now = us_internal_coarse_ms();
    if (turnHasTraffic || now < quietFrom)
        return true;
    // The loop accepts nobody during a burst of calls, so each tick of the clock has a look at the first queues.
    static uint64_t lastLook;
    int looks = std::exchange(lastLook, now) == now ? 0 : 8;
    auto counts = [&](int fd, uint64_t since) {
        pollfd queue { fd, POLLIN, 0 };
        return now - since >= youth || (looks-- > 0 && (turnHasTraffic = poll(&queue, 1, 0) > 0));
    };
    return std::ranges::any_of(ownListeners(), [&](auto& own) { return own.isHeld && counts(own.fd, own.since); })
        || someListener(loopOfEngine, [&](auto& listener) {
               return Bun__StaticTier__isHeld(&listener, listener.accept_kind, listener.accept_group->ext) && counts(listener.s.p.state.fd, sinceOf(listener));
           });
}
bool hasServer()
{
    return listens(loopOfLodger) || listens(loopOfEngine) || std::ranges::any_of(ownListeners(), &Listener::isHeld)
        || isServing() || (!ownListeners().empty() && clients && !clients->isEmpty());
}

// Whether that is what keeps the process running.
bool isHeldByServer()
{
    return getenv("NODE_UNIQUE_ID") || std::ranges::any_of(ownListeners(), &Listener::isHeld)
        || someListener(loopOfEngine, [](auto& listener) { return Bun__StaticTier__isHeld(&listener, listener.accept_kind, listener.accept_group->ext); });
}

// In the data of a descriptor that does not block, and whose callback may find that it has no input after all.
constexpr uint64_t takesStaleInput = 1ull << 32;

static int changeWatch(int fd, uint32_t before, uint32_t events, bool mayBeStale)
{
    for (auto& found : unserved) {
        if (found.data.fd == fd)
            found.events &= events ? events | EPOLLERR | EPOLLHUP : 0;
    }
    epoll_event event { events, { .u64 = ownMark | static_cast<uint32_t>(fd) | (mayBeStale ? takesStaleInput : 0) } };
    int change = before ? EPOLL_CTL_MOD : EPOLL_CTL_ADD;
    return checked([&] { return epoll_ctl(poller(), events ? change : EPOLL_CTL_DEL, fd, &event); });
}

// As in Bun, all but the start of the room for input is given back a second after the last read that needed it.
constexpr size_t keptRoom = 32 << 10;
static MonotonicTime roomIsDue;
// The clients of a server have one as large as Bun's.
static std::span<uint8_t> roomForClients;
// Takes and returns how many milliseconds the loop may wait.
static int trimRoom(int timeout)
{
    int left = (roomIsDue - MonotonicTime::now()).milliseconds();
    if (left > 0)
        return std::min<unsigned>(timeout, left);
    for (auto room : { roomForInput(), roomForClients }) {
        auto start = reinterpret_cast<uintptr_t>(room.data());
        uintptr_t from = roundUpToMultipleOf(pageSize(), start + keptRoom), to = (start + room.size()) & -pageSize();
        if (from < to)
            madvise(reinterpret_cast<void*>(from), to - from, MADV_DONTNEED);
    }
    roomIsDue = {};
    return timeout;
}

// A descriptor times 65536 plus its events, or -1.
static double nextEvent(int timeout, bool onlyOfBatch)
{
    eventsOfLodger = 0;
    while (!unserved.empty()) {
        // A callback may have made the event stale. One that has gained a hang-up or an error waits for the next batch.
        pollfd now { unserved[0].data.fd, static_cast<short>(unserved[0].events), 0 };
        bool isTrusted = unserved[0].data.u64 & takesStaleInput && now.events == POLLIN;
        unserved = unserved.subspan(1);
        if (isTrusted)
            return now.fd * 65536.0 + POLLIN;
        if (now.events && poll(&now, 1, 0) == 1 && !(now.revents & ~now.events))
            return now.fd * 65536.0 + now.revents;
    }
    if (onlyOfBatch)
        return -1;
    endTurn();
    // As in Bun, whatever mask the process has inherited.
    sigset_t noSignals {};
    int count = epoll_pwait(poller(), batch.data(), batch.size(), roomIsDue && timeout ? trimRoom(timeout) : timeout, &noSignals);
    eventsOfBatch = count;
    if (count <= 0)
        return -1;
    hasHadEvents = true;
    unserved = std::span(batch).first(count), batchHasSent = false;
    eventsOfLodger = putLodgerFirst(unserved);
    turnHasTraffic = eventsOfLodger || (clients && std::ranges::any_of(unserved, [](auto& event) { return clients->get(event.data.fd); }));
    unserved = unserved.subspan(std::max(eventsOfLodger, 1));
    if (eventsOfLodger)
        return lodger * 65536.0;
    return batch[0].data.fd * 65536.0 + (batch[0].events & 65535);
}

static thread_local bool isStartingThread;
static std::atomic<bool> areThreadsShort;
static bool giveUpThread(), makeRoomForChild(bool);
// The stack is as in Bun's pool. It would be whatever "ulimit -s" says.
static bool startThread(void* (*run)(void*), void* argument, size_t stackSize)
{
    SetForScope scope(isStartingThread, true);
    Bun__giveUpThread = giveUpThread, Bun__makeRoomForChild = makeRoomForChild, Bun__ramSizeOfProgram = Memory::ramSize, Bun__processorCountOfProgram = processorCount;
    sigset_t all, old;
    pthread_t thread;
    sigfillset(&all);
    for (int fault : { SIGSEGV, SIGBUS, SIGILL, SIGFPE, SIGTRAP, SIGSYS })
        sigdelset(&all, fault);
    pthread_sigmask(SIG_SETMASK, &all, &old);
    pthread_attr_t attributes;
    pthread_attr_init(&attributes);
    pthread_attr_setstacksize(&attributes, stackSize);
    bool hasStarted = !pthread_create(&thread, &attributes, run, argument) && !pthread_detach(thread);
    pthread_attr_destroy(&attributes);
    pthread_sigmask(SIG_SETMASK, &old, nullptr);
    return hasStarted;
}

struct Finished {
    List result;
    // If a server has read one that is not small.
    size_t sizeOfFile = 0;
};
// A program may ask for a call on each of a million files. Behind so many jobs, those that wait and those that have finished take less room.
constexpr size_t maxWholeJobs = 128;
// The results of the jobs that have finished behind one, in that order.
struct Followers {
    struct Result {
        double id;
        Value value;
        size_t sizeOfFile;
        unsigned function;
        bool isPaced;
        // Of its numbers, if the value is a list that has nothing else.
        uint8_t count = 0;
    };
    std::deque<Result> results;
    std::deque<double> numbers;

    void add(Result result)
    {
        if (auto* list = std::get_if<List>(&result.value.held)) {
            if (list->size() < 256 && std::ranges::all_of(*list, [](auto& x) { return std::holds_alternative<double>(x.held); })) {
                for (auto& x : std::exchange(*list, {}))
                    numbers.push_back(std::get<double>(x.held)), result.count++;
            } else if (list->size() < list->capacity() / 2) {
                // Without exceptions, shrink_to_fit does nothing.
                *list = List(std::move_iterator(list->begin()), std::move_iterator(list->end()));
            }
        }
        results.push_back(std::move(result));
    }
    Result take()
    {
        Result result = std::move(results.front());
        if (results.pop_front(); result.count) {
            result.value = List(numbers.begin(), numbers.begin() + result.count);
            numbers.erase(numbers.begin(), numbers.begin() + result.count);
        }
        return result;
    }
};
// Its id, the number of a function, and the arguments.
struct Job : std::vector<Argument> {
    using vector::vector;
    // A call that has to wait for a pipe leaves its progress here, and is made again when the pipe is ready. Meanwhile it has no thread.
    void* suspended = nullptr;
    int watched = -1;
    std::list<Job>::iterator place;
    bool isOfServer = false;
    // If a Helper has made the call, and that has been suspended.
    bool hasBegun = false;
    // See Pace.
    bool isPaced = false;
    // Of a call on a file. In a server, only if it has found others waiting.
    bool isChange = false;
    // See passReads.
    bool wasCompared = false;
    bool isInBacklog = false;
    // See awaitDescriptor.
    bool isStarved = false;
    MonotonicTime askedAt;
    // Of a read, while a thread of the pool is on it.
    MonotonicTime startedAt;
    std::atomic<bool> hasLargeFile = false;
    // See startPlainJob.
    bool isPlain = false;
    String copies[2];
    Finished finished;
    std::unique_ptr<Followers> followers;
    Arguments call() const { return Arguments(*this).subspan(2); }
};
static thread_local Job* jobOfThread;
static thread_local bool isInPool;
static struct {
    std::atomic<MonotonicTime> start;
    std::atomic<size_t> size;
} lastRead;
void noteRead(size_t size)
{
    lastRead.start = MonotonicTime::now(), lastRead.size = size;
    if (jobOfThread)
        jobOfThread->hasLargeFile = true;
}
extern "C" void** Bun__StaticLoop__suspended() { return jobOfThread ? &jobOfThread->suspended : nullptr; }
// Either Bun__StaticLoop__resume follows, perhaps before this returns, or the result is false and the wait is over.
extern "C" bool Bun__StaticFiles__park(void* suspended, Job*);

// These two take calls on files.
static bool isChange(Arguments call)
{
    auto name = call[0].text;
    if (name == "open"_s)
        return call.size() > 3 && call[3].as<int>() & (O_ACCMODE | O_CREAT | O_TRUNC);
    return !(name.startsWith("rea"_s) || name.contains("stat"_s) || name == "access"_s || name == "exists"_s || name == "awaitPart"_s || name == "fill"_s);
}
// Whether they name the same file, or one that is inside the other.
static bool areRelated(const Job& a, const Job& b)
{
    if (a[3].text.isNull() || b[3].text.isNull())
        return a[3].text.isNull() && b[3].text.isNull() && a[3].number == b[3].number && a[3].bytes.empty() && b[3].bytes.empty();
    auto namesOf = [](const Job& job) { return Arguments(job).subspan(3, job[2].text == "rename"_s || job[2].text == "copyFile"_s || job[2].text == "link"_s ? 2 : 1); };
    auto isIn = [](StringView path, StringView outer) { return (path.length() <= outer.length() || path[outer.length()] == '/') && path.startsWith(outer); };
    for (auto& one : namesOf(a)) {
        for (auto& other : namesOf(b)) {
            if (isIn(one.text, other.text) || isIn(other.text, one.text))
                return true;
        }
    }
    return false;
}

static bool isFileJob(Arguments job) { return nameOf(job[1].as<unsigned>()) == "fileJob"; }
static bool isRead(const Job& job) { return job.isPaced ? !job.isChange : isFileJob(job) && !isChange(job.call()); }

// The rest of a long queue. While it has any, the queue is not empty.
struct Overflow {
    // The arguments are an id, a function, a name, two operands and some numbers.
    static constexpr size_t firstNumber = 5, maxNumbers = 8;
    struct Call {
        using Operand = std::variant<double, StringView, Bytes>;
        double id;
        StringView name;
        Operand operands[2] {};
        MonotonicTime askedAt;
        unsigned function;
        // With 0, it stands for the next of the others.
        uint8_t size;
        // A bit for each number that is not 0.
        uint8_t hasNumber = 0;
        bool isOfServer : 1, isPaced : 1, isChange : 1, isPlain : 1;
    };
    std::deque<Call> calls;
    // Of those that have any, in the same order.
    std::deque<double> numbers;
    std::deque<String> copies;
    // The jobs that cannot be packed.
    std::list<Job> others;
    size_t changes = 0;

    void takeFirst(std::list<Job>& jobs)
    {
        auto& job = jobs.front();
        changes += job.isChange;
        // One that has begun must not start over.
        if (!job.suspended && job.size() >= firstNumber && job.size() <= firstNumber + maxNumbers && (!job.copies[0].isNull() || isFileJob(job)))
            pack(job), jobs.pop_front();
        else
            calls.push_back({}), others.splice(others.end(), jobs, jobs.begin());
    }
    void pack(Job& job)
    {
        auto& call = calls.emplace_back(Call { .id = job[0].number, .name = job[2].text, .askedAt = job.askedAt, .function = job[1].as<unsigned>(), .size = static_cast<uint8_t>(job.size()), .isOfServer = job.isOfServer, .isPaced = job.isPaced, .isChange = job.isChange, .isPlain = job.isPlain });
        for (unsigned n : { 0, 1 }) {
            if (auto& given = job[3 + n]; !given.text.isNull())
                call.operands[n] = given.text;
            else
                call.operands[n] = given.bytes.data() ? Call::Operand(std::in_place_type<Bytes>, given.bytes) : given.number;
            if (job.isPlain)
                copies.push_back(std::move(job.copies[n]));
        }
        for (size_t n = firstNumber; n < job.size(); n++) {
            if (std::bit_cast<uint64_t>(job[n].number))
                numbers.push_back(job[n].number), call.hasNumber |= 1 << (n - firstNumber);
        }
    }
    bool mayHave(Bytes bytes) const
    {
        auto isSame = [&](auto& operand) { return std::holds_alternative<Bytes>(operand) && std::get<Bytes>(operand).data() == bytes.data(); };
        return calls.size() > bytes.size() / 256
            || std::ranges::any_of(calls, [&](auto& call) { return std::ranges::any_of(call.operands, isSame); })
            || std::ranges::any_of(others, [&](auto& job) { return has(job, bytes); });
    }
    void refill(std::list<Job>& queue, size_t most)
    {
        for (; !calls.empty() && queue.size() < most; calls.pop_front()) {
            auto& call = calls.front();
            if (!call.size) {
                changes -= others.front().isChange, queue.splice(queue.end(), others, others.begin());
                continue;
            }
            auto& job = queue.emplace_back(call.size);
            job[0].number = call.id, job[1].number = call.function, job[2].text = call.name;
            for (unsigned n : { 0, 1 }) {
                if (auto* text = std::get_if<StringView>(&call.operands[n]))
                    job[3 + n].text = *text;
                else if (auto* bytes = std::get_if<Bytes>(&call.operands[n]))
                    job[3 + n].bytes = *bytes;
                else
                    job[3 + n].number = std::get<double>(call.operands[n]);
                if (call.isPlain)
                    job.copies[n] = std::move(copies.front()), copies.pop_front();
            }
            for (size_t n = firstNumber; n < job.size(); n++) {
                if (call.hasNumber >> (n - firstNumber) & 1)
                    job[n].number = numbers.front(), numbers.pop_front();
            }
            job.askedAt = call.askedAt, job.isOfServer = call.isOfServer, job.isPaced = call.isPaced, job.isPlain = call.isPlain;
            changes -= job.isChange = call.isChange;
        }
    }
};

// The calls at the front of the queue that change nothing. They may wait until the loop has room for their results, for seconds if memory is short.
// In Bun they might be over by then. So a change goes ahead of them, or has them made at once if they would see it.
struct Backlog {
    unsigned size = 0;
    std::list<Job>::iterator last;
    // Of their files, until the calls have ended. A directory counts the names in it.
    HashCountedSet<uint64_t> names;
    // A synchronous change that waits for them.
    Arguments wanted;
    // The working one, when the first of them came.
    std::string directory;

    // Links are not followed.
    std::string nameOf(const Argument& file) const
    {
        if (file.text.isNull() && file.bytes.empty())
            return std::to_string(file.as<int>());
        std::string path = file.utf8(), name = path.starts_with('/') ? "" : directory;
        for (size_t from = 0, to; from < path.size(); from = to + 1) {
            auto step = std::string_view(path).substr(from, (to = std::min(path.find('/', from), path.size())) - from);
            if (step == "..")
                name.resize(std::min(name.rfind('/'), name.size()));
            else if (!step.empty() && step != ".")
                (name += '/') += step;
        }
        return name;
    }
    static uint64_t keyOf(std::string_view name) { return std::hash<std::string_view>()(name) >> 1 | 1; }
    void note(Job& job, bool isIn)
    {
        if (char path[PATH_MAX]; names.isEmpty())
            directory = syscall(SYS_getcwd, path, sizeof(path)) > 2 ? path : "";
        job.isInBacklog = isIn;
        std::string whole = nameOf(job[3]);
        for (std::string_view name = whole; isIn ? names.add(keyOf(name)).isNewEntry : names.remove(keyOf(name));) {
            size_t slash = name.rfind('/');
            if (slash == name.npos)
                break;
            name = name.substr(0, slash);
        }
    }
    // Returns the job behind them.
    std::list<Job>::iterator extend(std::list<Job>& queue, bool alsoOfServers)
    {
        auto next = size ? std::next(last) : queue.begin();
        for (; next != queue.end() && (next->isPaced || alsoOfServers) && isRead(*next); last = next++)
            size++, note(*next, true);
        return next;
    }
    bool wouldSee(Arguments change) const
    {
        if (names.isEmpty() || change.size() < 3 || change[0].text == "mkdir"_s)
            return false;
        bool keepsFirst = change[0].text == "copyFile"_s || change[0].text == "cp"_s || change[0].text == "link"_s;
        auto has = [&](const Argument& file) { return names.contains(keyOf(nameOf(file))); };
        return (!keepsFirst && has(change[1])) || ((keepsFirst || change[0].text == "rename"_s) && has(change[2]));
    }
};

// Outside servers, a few threads make quick calls on files as fast as the loop takes the results. More would only cost time and memory.
// So the next one stands by, and looks from time to time. Meanwhile no other is woken.
struct Pace {
    static constexpr Seconds nap = 200_us;
    // In bytes.
    static constexpr size_t lead = 4 << 20;
    // With so many calls, the loop looks how much memory is left. It may be long until it takes the first result.
    static constexpr unsigned burst = 32;
    std::atomic<uint32_t> hasStandby = 0;
    // The jobs that threads are on.
    struct Active {
        const Job* job;
        MonotonicTime start;
        bool isChange;
    };
    std::vector<Active> active;
    void remove(Job& job)
    {
        if (job.isInBacklog)
            backlog.note(job, false);
        std::erase_if(active, [&](auto& it) { return it.job == &job; });
    }
    // The others may hang, and then their threads are of no use for the next.
    unsigned countOfQuick(MonotonicTime now) const
    {
        return std::ranges::count_if(active, [&](auto& it) { return now < it.start + 5_ms; });
    }
    // Calls that have waited here would start together, however far apart the program has made them. In Bun, the earlier one has had that long to finish.
    bool wouldOvertake(const Job& job, MonotonicTime now) const
    {
        return std::ranges::any_of(active, [&](auto& it) {
            return (it.isChange || job.isChange) && now < it.start + std::clamp(job.askedAt - it.job->askedAt, 1_ms, 100_ms) && areRelated(*it.job, job);
        });
    }
    Backlog backlog;
    Seconds usualTime;
    MonotonicTime lastEnd;
    // When the loop last added one or copied a file.
    MonotonicTime lastUse;
    // While one stands by, the loop leaves new ones here. The lock of the pool would be on another core each time.
    struct alignas(128) {
        std::mutex lock;
        bool isOpen = false;
        std::list<Job> jobs;
    } inbox;
};

// See askForRoom. The thread has it on its stack.
struct Wish {
    size_t size;
    bool isForText;
    std::shared_ptr<uint8_t> room {};
    std::atomic<uint32_t> isAnswered = 0;
};

// To make it must not call malloc, as a deque would, since that may ask for it. See renewCreditOfThread.
struct Pool {
    // It spins briefly. A loop that sleeps for the lock loses the time of many small jobs.
    Pool() { *lock.native_handle() = PTHREAD_ADAPTIVE_MUTEX_INITIALIZER_NP; }
    static constexpr unsigned maxThreads = 16;
    bool isWaking = false;
    Pace pace;
    std::vector<Wish*> wishes;
    // Whether the loop has to look at those. And whether it has missed one since it last did.
    std::atomic<bool> hasWishes = false;
    bool isLoopAway = false;
    std::mutex lock;
    // The last one gets the next job, so that few threads hold memory.
    std::vector<std::condition_variable*> sleepers;
    // Those that are suspended count as running.
    std::list<Job> waiting, running;
    // Once the queue has been long.
    std::optional<Overflow> overflow;
    bool overflows() const { return overflow && !overflow->calls.empty(); }
    size_t lengthOfQueue() const { return waiting.size() + (overflow ? overflow->calls.size() : 0); }
    void enqueue(std::list<Job>& jobs)
    {
        if (!overflows() && waiting.size() + jobs.size() <= maxWholeJobs)
            return waiting.splice(waiting.end(), jobs);
        while (!overflows() && waiting.size() < maxWholeJobs)
            waiting.splice(waiting.end(), jobs, jobs.begin());
        for (auto& rest = overflow ? *overflow : overflow.emplace(); !jobs.empty();)
            rest.takeFirst(jobs);
    }
    void refill(size_t most)
    {
        if (overflow)
            overflow->refill(waiting, most);
    }
    // Those that wait for their turn to compute, and how many have it.
    std::list<Job> deferred;
    unsigned computations = 0;
    // The loop takes all at once, and goes through them without the lock.
    std::list<Job> finished, taken;
    // Likewise for takePlainJob, which waits for the number to be 1.
    std::list<Job> finishedPlain, takenPlain;
    // It takes more before it has gone through the others.
    bool hasTakenMany = false;
    std::atomic<uint32_t> hasPlain = 0;
    // Or else this is called once. See expectPlainJob.
    std::atomic<void (*)()> tellEngine = nullptr;
    // Of the files that the loop has yet to copy. And since when it could have copied the next.
    size_t bytesAhead = 0;
    MonotonicTime waitsSince;
    bool isFarAhead() const { return bytesAhead > 8 << 20; }
    // When Bun, whose threads never wait for the loop, would be through with the files so far.
    // Reads must not be held back beyond that. They would see later changes, which any process may make, and through any link.
    MonotonicTime readsAreDue;
    // When the loop last added a job.
    size_t memoryLeft = SIZE_MAX, mostMemory = 0;
    // Of the jobs that have finished since the loop last had no file to copy.
    size_t recentBytes = 0, recentJobs = 0;
    // Since then. The last files of too many must not take all that is left.
    bool wereTooMany = false;
    // Only if the rest would not fit, since reads are then late. See "readsAreDue".
    bool fillsMemory()
    {
        if (!isFarAhead() || bytesAhead <= memoryLeft / 2)
            return false;
        size_t jobs = running.size() + lengthOfQueue();
        size_t each = recentBytes / recentJobs, rest = jobs * each;
        // Later calls may have much smaller results, so this does not look far. But a server needs the room for its clients.
        if (!waiting.empty() && waiting.front().isPaced)
            rest = std::min(rest, std::max(mostMemory / 8, 2 * threads * std::max<size_t>(each, lastRead.size)));
        // The heap also needs room for some copies.
        rest += std::min<size_t>(12 * each, 24 << 20);
        size_t own = wereTooMany || bytesAhead + rest > mostMemory ? 0 : Memory::ownBytes();
        return wereTooMany = !own || own + rest > mostMemory;
    }
    // See passReads.
    bool changeMayWait = false, hasPasser = false;
    std::condition_variable changeMayPass;
    // See hurryChange.
    bool isEnding = false;
    // See yieldsToEngine.
    bool isEngineStarting = false;
    // The engine may be waiting for the last thread, which only leaves an empty queue.
    bool makesWayForEngine() const { return isEngineStarting && !mustShrink; }
    // The descriptors from this one up have been found free, and are enough for the engine and the jobs so far. With 0, they have to be counted again.
    int lowestCounted = 0;
    // For the paused threads, which count as idle.
    std::condition_variable hasCaughtUp;
    unsigned threads = 0, starting = 0, idle = 0, paused = 0;
    // See giveUpThread. No other starts for a moment.
    bool mustShrink = false;
    pid_t leaver = 0;
    MonotonicTime growsFrom;
    bool letsThreadLeave() const { return mustShrink && (threads > 1 || waiting.empty()); }
    int signal = -1;
    // For Bun__StaticLoop__watch: a poller within that of the loop, and the last job that it got for each descriptor.
    std::atomic<int> watches = -1;
    std::map<int, Job*> watcherOf;
};
static Pool& pool()
{
    static NeverDestroyed<Pool> pool;
    return pool;
}
static std::atomic<MonotonicTime> lastChange;
static void finishChanges();
static void noteChange(MonotonicTime now)
{
    if (!lastChange.exchange(now))
        Bun__atexit(beforeExit = finishChanges);
}
// With the lock of the pool.
static void emptyInbox()
{
    auto& pace = pool().pace;
    std::unique_lock locker(pace.inbox.lock);
    if (pace.inbox.isOpen = pace.hasStandby; !pace.inbox.jobs.empty())
        pool().enqueue(pace.inbox.jobs), pace.lastUse = MonotonicTime::now();
}
static int jobSignal()
{
    return pool().signal < 0 ? pool().signal = aboveStdio(eventfd(0, EFD_CLOEXEC | EFD_NONBLOCK)) : pool().signal;
}

// Later there may be no descriptors left.
void start() { poller(), jobSignal(); }

extern "C" unsigned Bun__StaticTier__threadCount();
extern "C" bool Bun__StaticTier__isInPoolOfEngine();

// Only as many of these run at once as Bun's pool has threads, since one password takes 64 MB. They are not among the "maxThreads".
static bool isComputation(Arguments job)
{
#define X(area) area,
    enum class Area { STATIC_NATIVE_AREAS(X) };
#undef X
    auto area = static_cast<Area>(job[1].as<unsigned>() / 256);
    return area == Area::Crypto || area == Area::KeyObjects || area == Area::WebCrypto
        || (area == Area::Compression && nameOf(job[1].as<unsigned>()) == "codecPlainJob");
}

// Returns false once the time is over.
static bool waitWhile(std::atomic<uint32_t>& word, uint32_t value, Seconds most = Seconds::infinity())
{
    int64_t time = std::clamp(most, 0_s, 1000_h).nanosecondsAs<int64_t>();
    timespec limit { time / 1'000'000'000, time % 1'000'000'000 };
    return time && (!syscall(SYS_futex, &word, FUTEX_WAIT_PRIVATE, value, most.isInfinity() ? nullptr : &limit) || errno != ETIMEDOUT);
}
static void wake(std::atomic<uint32_t>& word) { syscall(SYS_futex, &word, FUTEX_WAKE_PRIVATE, 1); }

static void* runJobs(void*);
static void addThread()
{
    if (pool().growsFrom && pool().threads && MonotonicTime::now() < pool().growsFrom)
        return;
    // As many calls may hang as in Bun.
    auto isBelow = [](unsigned most) { return pool().threads < most + pool().computations; };
    if ((isBelow(Pool::maxThreads) || (pool().waiting.front().isPaced && isBelow(Bun__StaticTier__threadCount()))) && startThread(runJobs))
        pool().threads++, pool().starting++;
}

static bool awaitsTurnToRead();
static void letChangePass();
// To wake a thread takes longer than many a job. So one wakes at a time, and wakes the next if there is still work.
static void unlockAndWake(std::unique_lock<std::mutex>& locker)
{
    if (pool().paused)
        letChangePass();
    if (pool().waiting.empty() || (pool().waiting.front().isPaced ? pool().pace.hasStandby.load() : pool().paused && awaitsTurnToRead()))
        return locker.unlock();
    // Likewise, each starts the next.
    if (pool().threads && !pool().idle && !pool().starting)
        addThread();
    if (pool().paused && !pool().isWaking && !pool().isFarAhead())
        return pool().isWaking = true, locker.unlock(), pool().hasCaughtUp.notify_one();
    if (pool().isWaking || pool().sleepers.empty())
        return locker.unlock();
    auto* sleeper = pool().sleepers.back();
    pool().sleepers.pop_back(), pool().isWaking = true;
    locker.unlock(), sleeper->notify_one();
}

// How many it may yet take.
static int descriptorsOf(const Job& job)
{
    auto function = nameOf(job[1].as<unsigned>());
    if (isComputation(job) || function.starts_with("code") || function == "imageRun")
        return 0;
    // A lookup may have a socket for each name server.
    if (!function.starts_with("file"))
        return 4;
    auto name = job[2].text;
    // One for each level of a tree.
    if (name == "glob"_s || name == "cp"_s || ((name == "readdir"_s || name.startsWith("rm"_s)) && job[5].number))
        return 32;
    // A copy to a descriptor opens its source, and a write may duplicate it in order to wait.
    return job[3].text.isNull() && !job[3].bytes.data() && !name.endsWith("Blob"_s) ? 0 : 2;
}
// These two with the lock. The kernel gives out the highest numbers last.
static bool findsMoreDescriptors(int wanted)
{
    for (int& fd = pool().lowestCounted; wanted > 0; wanted--) {
        if (!fd || fcntl(--fd, F_GETFD) >= 0)
            return fd = 0, false;
    }
    return true;
}
// Whether so many are left once the running jobs have theirs.
static bool leavesDescriptors(int wanted)
{
    for (auto& job : pool().running) {
        // These yield before they go on. The thread of a job suspends it without the lock.
        if (!job.isStarved && !__atomic_load_n(&job.suspended, __ATOMIC_RELAXED))
            wanted += descriptorsOf(job);
    }
    if (rlimit limit {}; wanted > 0)
        getrlimit(RLIMIT_NOFILE, &limit), pool().lowestCounted = std::min<rlim_t>(limit.rlim_cur, INT_MAX);
    return findsMoreDescriptors(wanted);
}
// So many the engine needs to start. Twice as many are kept for it.
constexpr int descriptorsOfEngine = 4;
// Any thread could take those once they are closed. So a job that might do that stays in the queue until the engine has started.
static bool yieldsToEngine(const Job& job)
{
    if (!pool().makesWayForEngine())
        return false;
    int own = descriptorsOf(job);
    return own && !findsMoreDescriptors(own) && !leavesDescriptors(own + descriptorsOfEngine);
}
static void makeWayForEngine(bool isStarting)
{
    std::unique_lock locker(pool().lock);
    // A change that stays in the queue does not get its moment meanwhile. See finishChanges.
    static Seconds ageOfChange;
    if (isStarting)
        ageOfChange = MonotonicTime::now() - lastChange.load();
    else if (lastChange.load() && ageOfChange < 100_ms)
        lastChange = std::max(lastChange.load(), MonotonicTime::now() - ageOfChange);
    if (!(pool().isEngineStarting = isStarting))
        return unlockAndWake(locker);
    // The running jobs may take those that it does not need. It does not wait long for them, since an "open" that hangs already has its number.
    for (int left = 500; left && !leavesDescriptors(-descriptorsOfEngine); left--)
        locker.unlock(), usleep(100), locker.lock();
    pool().lowestCounted = 0;
}

static size_t sizeOfFile(const Job& job, const Value& result)
{
    auto* reply = std::get_if<List>(&result.held);
    if (!job.isOfServer || !reply || reply->empty())
        return 0;
    auto* text = std::get_if<String>(&reply->front().held);
    size_t size = text ? text->sizeInBytes() : reply->front().bytes().value_or(Bytes()).size();
    return (job.isPaced ? size >= 1024 : size >= 16 << 10 && isFileJob(job)) ? size : 0;
}
// Returns whether the time is over.
static bool pauseFor(std::unique_lock<std::mutex>& locker, Seconds time)
{
    auto end = std::chrono::system_clock::now() + std::chrono::microseconds(time.microsecondsAs<int64_t>());
    pool().idle++, pool().paused++, letChangePass();
    bool isLate = pool().hasCaughtUp.wait_until(locker, end) == std::cv_status::timeout;
    pool().idle--, pool().paused--, pool().isWaking = false;
    return isLate;
}
// Threads read faster than the loop copies, so a file for each client would pile up.
// But a loop that is busy with something else takes them all in one turn, or may be waiting for a later job. It only gets one short pause.
static void pauseWhileLoopCopies(std::unique_lock<std::mutex>& locker, size_t size)
{
    Seconds patience = std::min(1_ms + 1_us * size / 800, 20_ms), left = patience;
    auto rest = [&] { return pool().waitsSince + patience - MonotonicTime::now(); };
    // This thread may have had the loop's core until now.
    if (rest() > 0_s)
        pool().waitsSince = MonotonicTime::now();
    while ((left = std::min(left, pool().readsAreDue - MonotonicTime::now())) > 0_s && pool().isFarAhead()) {
        bool isLate = pauseFor(locker, left);
        left = isLate && !pool().waiting.empty() && isFileJob(pool().waiting.front()) ? rest() : 0_s;
    }
}

// With the lock. A burst may come before a new process has looked for its limit.
static void noteMemoryLeft(bool isBurst)
{
    static bool hasLooked;
    if (isBurst && !Memory::limit.bytes && !std::exchange(hasLooked, true))
        Memory::measure(16 << 20);
    pool().memoryLeft = Memory::level.reserve && Memory::level.room() >= 0 ? Memory::level.room() : SIZE_MAX;
    pool().mostMemory = (Memory::level.own + Memory::level.room()) / 16 * 15;
}
bool hasRoomForBurst(size_t bytes)
{
    std::unique_lock locker(pool().lock);
    return noteMemoryLeft(true), bytes < pool().memoryLeft / 4;
}
static bool findsUrgentJob(bool alsoOfServers);
// A loop that copies nothing for a second may be waiting for a later job.
static void pauseWhileMemoryIsShort(std::unique_lock<std::mutex>& locker)
{
    while (pool().fillsMemory() && MonotonicTime::now() < pool().waitsSince + 1_s && !pool().mustShrink) {
        hasHeldReads = true;
        if (!pool().waiting.empty() && (pool().waiting.front().isPaced || findsUrgentJob(true)))
            return;
        pauseFor(locker, 4_ms);
    }
}
// Reads that have waited may only just have begun when a change that was asked for long after them is next.
static void awaitEarlierReads(std::unique_lock<std::mutex>& locker, std::list<Job>::iterator job)
{
    auto& backlog = pool().pace.backlog;
    if (!hasHeldReads || backlog.names.isEmpty() || !isFileJob(*job) || isRead(*job))
        return;
    for (int left = 1000; left && backlog.wouldSee(job->call()) && std::ranges::any_of(pool().running.begin(), job, &Job::isInBacklog); left--)
        locker.unlock(), usleep(100), locker.lock();
}
static Value makeCall(Job& job)
{
    SetForScope current(jobOfThread, &job);
    SetForScope way(Files::worksForServer, job.isOfServer);
    return call(job[1].as<unsigned>(), Arguments(job).subspan(2));
}
static void noteResult(Job& job, Value&& value)
{
    job.finished.sizeOfFile = sizeOfFile(job, value);
    // The number of the function is for "refuses_result".
    job.finished.result = { job[0].number, Value(), job[1].number };
    job.finished.result[1] = std::move(value);
}
// These two with the lock. To have been faster than Bun for long does not allow a long pause.
static void postponeReads(Seconds time, MonotonicTime now)
{
    auto& due = pool().readsAreDue;
    if (due < now + 20_ms + time * Pool::maxThreads)
        due = std::max(due, now - 1_ms) + time;
}
static void noteFile(size_t size, MonotonicTime askedAt)
{
    auto now = MonotonicTime::now();
    if (!pool().bytesAhead)
        pool().waitsSince = now, pool().recentBytes = pool().recentJobs = 0, pool().wereTooMany = false;
    pool().bytesAhead += size, pool().recentBytes += size;
    // At first the loop is still asking. To go on meanwhile would cost a third more CPU time.
    pool().readsAreDue = std::max(pool().readsAreDue, askedAt + 10_ms);
    // From the cache into new pages.
    static const double bytesPerSecond = 1e9 * std::min(Bun__StaticTier__threadCount(), 4u);
    postponeReads(Seconds(size / bytesPerSecond), now);
}
// With the lock. Returns whether the loop has to be told. The job may be gone.
static bool addFinished(Job& job)
{
    auto& list = job.isPlain ? pool().finishedPlain : pool().finished;
    list.splice(list.end(), pool().running, job.place);
    if (job.finished.sizeOfFile)
        noteFile(job.finished.sizeOfFile, job.askedAt);
    pool().recentJobs++;
    if (job.isPlain)
        pool().hasPlain = 1;
    if (list.size() <= (job.isPlain && pool().hasTakenMany ? 1 : maxWholeJobs))
        return list.size() == 1;
    auto& followers = std::prev(job.place)->followers;
    if (!followers)
        followers = std::make_unique<Followers>();
    followers->add({ job[0].number, std::move(job.finished.result[1]), job.finished.sizeOfFile, job[1].as<unsigned>(), job.isPaced });
    return list.pop_back(), false;
}
static void tellLoop(bool isPlain)
{
    if (!isPlain)
        return void(eventfd_write(pool().signal, 1));
    auto tellEngine = pool().tellEngine.exchange(nullptr);
    tellEngine ? tellEngine() : wake(pool().hasPlain);
}

static void runNextJob(std::unique_lock<std::mutex>& locker)
{
    auto place = pool().waiting.begin();
    pool().running.splice(pool().running.end(), pool().waiting, place);
    pool().refill(maxWholeJobs);
    auto& job = *place;
    auto& pace = pool().pace;
    bool isPaced = job.isPaced, isHeld = !isPaced && job.isInBacklog;
    pace.backlog.size -= job.isInBacklog;
    auto now = MonotonicTime::now();
    if (isRead(job))
        job.startedAt = now;
    if (isPaced)
        pace.active.push_back({ &job, now, job.isChange });
    else if (isHeld)
        pace.lastEnd = now;
    awaitEarlierReads(locker, place);
    unlockAndWake(locker);
    auto start = isPaced ? MonotonicTime::now() : MonotonicTime();
    Value result;
    job.place = place;
    do {
        if (!std::exchange(job.hasBegun, false))
            result = makeCall(job);
        // Once it is parked, it belongs to another thread.
        if (job.suspended)
            locker.lock(), pace.remove(job), job.startedAt = {}, locker.unlock();
        if (job.suspended && Bun__StaticFiles__park(job.suspended, &job))
            return locker.lock();
    } while (job.suspended);
    noteResult(job, std::move(result));
    size_t size = job.finished.sizeOfFile;
    auto end = isPaced ? MonotonicTime::now() : start;
    locker.lock();
    if (isPaced)
        pace.remove(job), pace.lastEnd = std::max(pace.lastEnd, end), pace.usualTime += (std::min(end - start, 1_ms) - pace.usualTime) / 32;
    else if (isHeld)
        pace.remove(job);
    if (isComputation(job)) {
        // This thread goes on with the next.
        if (!pool().deferred.empty())
            pool().waiting.splice(pool().waiting.begin(), pool().deferred, pool().deferred.begin());
        else
            pool().computations--;
    }
    if (bool isPlain = job.isPlain; addFinished(job)) {
        // The loop would wake only to wait for the lock. Its next job needs no new thread, since this one is about to look.
        pool().idle += isInPool, locker.unlock();
        tellLoop(isPlain);
        locker.lock(), pool().idle -= isInPool;
    }
    // With smaller ones, the pauses cost a third more CPU time.
    if (size >= 384 << 10 && isInPool && !isPaced)
        pauseWhileLoopCopies(locker, size);
    if (isInPool && !isPaced)
        pauseWhileMemoryIsShort(locker);
}

// Whether the first job cannot wait for the loop. It may put another there.
static bool findsUrgentJob(bool alsoOfServers)
{
    auto& queue = pool().waiting;
    auto& backlog = pool().pace.backlog;
    if (!isRead(queue.front()))
        return true;
    pool().refill(SIZE_MAX);
    auto next = backlog.extend(queue, alsoOfServers);
    if (next == queue.end())
        return backlog.wouldSee(backlog.wanted);
    if (!((next->isPaced || isFileJob(*next)) && isChange(next->call()) && backlog.wouldSee(next->call())))
        queue.splice(queue.begin(), queue, next);
    return true;
}
// Then it goes ahead of them, as in Bun, even if they are too slow to be held back.
// But not if Bun might be through with them, since they might see it through a link. So most have to be left, and small files, which get fewer threads here, do not count.
static bool mayChangeFollowLargeReads()
{
    return pool().bytesAhead > Pace::lead && pool().recentBytes > pool().recentJobs * (256 << 10) && pool().lengthOfQueue() > 3 * pool().recentJobs
        && lastChange.load() > pool().waiting.front().askedAt;
}
void finishReadsBefore(Arguments call)
{
    if (!isChange(call))
        return;
    auto& pace = pool().pace;
    std::unique_lock locker(pool().lock);
    if (pool().bytesAhead)
        emptyInbox(), pool().refill(SIZE_MAX), pace.backlog.extend(pool().waiting, pool().fillsMemory());
    if (!(pool().bytesAhead || hasHeldReads) || !pace.backlog.wouldSee(call))
        return;
    SetForScope scope(pace.backlog.wanted, call);
    // Not for calls that hang. But on a busy machine, a thread may take long to get its turn.
    auto start = MonotonicTime::now();
    auto lastHope = [&] { return pace.backlog.size && pool().idle ? std::max(start, pace.lastEnd) : pace.lastEnd; };
    while (pace.backlog.wouldSee(call) && MonotonicTime::now() < lastHope() + 2_s)
        locker.unlock(), usleep(100), locker.lock();
}

// With the lock. Whether the process has lately taken less than half of a core, as on a slow disk.
static bool mostlyWaits(MonotonicTime now)
{
    static MonotonicTime since;
    static clock_t before;
    static bool result;
    if (Seconds time = now - since; time > 20_ms) {
        clock_t after = clock();
        result = time < 500_ms && 2 * (after - before) < time.value() * CLOCKS_PER_SEC;
        since = now, before = after;
    }
    return result;
}
static size_t readsThatFit() { return pool().memoryLeft / (5 * lastRead.size + (1 << 20)); }
// A read takes up to five times the size of its file, and a share of the cores that the loop needs to copy it.
// So no more are made at once than fit, nor than in Bun, unless they seem to hang, or both time and memory are known to be left.
static bool awaitsTurnToRead()
{
    if (!lastRead.size || pool().waiting.empty())
        return false;
    size_t fitting = readsThatFit();
    // Their results would pile up while the exit waits.
    if (pool().isEnding && fitting < Pool::maxThreads && isRead(pool().waiting.front()))
        return true;
    unsigned most = std::clamp<size_t>(fitting, 2, Bun__StaticTier__threadCount());
    if (pool().running.size() < most)
        return false;
    auto now = MonotonicTime::now(), since = now - 500_ms;
    // Any number of the others may be suspended.
    auto latest = pool().running | std::views::reverse | std::views::take(pool().threads);
    auto isRecent = [&](auto& job) { return job.startedAt > since; };
    // One that has not soon come to a large file takes a thread, but no memory.
    auto takesMemory = [&](auto& job) { return job.startedAt > (job.hasLargeFile ? since : now - 5_ms); };
    return lastRead.start.load() > since && isRead(pool().waiting.front())
        && (std::ranges::count_if(latest, takesMemory) >= most || std::ranges::count_if(latest, isRecent) >= Bun__StaticTier__threadCount())
        && !(mostlyWaits(now) && pool().memoryLeft != SIZE_MAX && fitting > 2 * Pool::maxThreads);
}

// One that has waited may only just have begun. The next must not catch up with it.
static bool isChanging() { return std::ranges::any_of(pool().running | std::views::reverse | std::views::take(pool().threads + 1), &Job::isChange); }
// In Bun, reads that only wait for memory would be under way, and so would a server's change behind them.
static std::list<Job>::iterator nextToPassReads()
{
    auto& queue = pool().waiting;
    if (!pool().changeMayWait || lastRead.size < 1 << 20 || std::max<size_t>(readsThatFit(), 2) >= Bun__StaticTier__threadCount())
        return queue.end();
    // Each pause comes here, and the queue may be very long.
    size_t left = maxWholeJobs;
    auto next = std::ranges::find_if(queue, [&](auto& job) { return !--left || (!isRead(job) && !isComputation(job)); });
    pool().changeMayWait = next != queue.end() || pool().overflows();
    if (next == queue.end() || next->isPaced || !next->isChange)
        return queue.end();
    // It has not had its moment yet. See finishChanges.
    lastChange = MonotonicTime::now();
    // To look at their files must take far less time than to read one.
    return next->wasCompared || isChanging() || std::cmp_greater(std::distance(queue.begin(), next), lastRead.size >> 17) ? queue.end() : next;
}
// A copy of an operand, for use without the lock.
struct Target {
    std::string path;
    int fd;
    Target(const Argument& file)
        : path(file.utf8())
        , fd(file.text.isNull() && !file.bytes.data() ? file.as<int>() : AT_FDCWD)
    {
    }
    // Its mode is 0 if there is no such file. Not statx, which Bun needs neither to read nor to write, so a filter may not allow it.
    struct stat status(int flags) const
    {
        struct stat s {};
        return syscall(SYS_newfstatat, fd, path.c_str(), &s, flags | AT_EMPTY_PATH), s;
    }
};
// Under any name, or through a descriptor.
static bool maySeeChange(std::span<const Target> reads, std::span<const Target> changed, std::string_view name)
{
    bool onlyAdds = changed[0].fd != AT_FDCWD || name.starts_with("write") || name == "appendFile" || name == "open" || name == "mkdir";
    return std::ranges::any_of(changed, [&](auto& target) {
        bool keepsNames = onlyAdds && target.status(0).st_mode;
        auto file = target.status(keepsNames ? 0 : AT_SYMLINK_NOFOLLOW);
        // These first make the missing directories, and then "new/../old" is there.
        if (!file.st_mode && (name.ends_with("Blob") || name == "cp") && target.path.contains("/../"))
            return true;
        // Any path may lead through these.
        return S_ISLNK(file.st_mode) || (S_ISDIR(file.st_mode) && name != "mkdir") || std::ranges::any_of(reads, [&](auto& read) {
            auto other = read.status(0);
            return !(keepsNames || S_ISREG(other.st_mode)) || other.st_ino == file.st_ino;
        });
    });
}
// Makes those changes that no earlier read would notice. A thread of the pool that was woken for them would go on to read too early.
static void* passReads(void*)
{
    auto& queue = pool().waiting;
    std::list<Job>::iterator job;
    auto findsOne = [&] { return (job = nextToPassReads()) != queue.end(); };
    std::unique_lock locker(pool().lock);
    while (!areThreadsShort && pool().changeMayPass.wait_until(locker, std::chrono::system_clock::now() + std::chrono::milliseconds(20), findsOne)) {
        std::string name = (*job)[2].utf8();
        std::vector<Target> reads, changed { (*job)[3] };
        if (name == "rename" || name == "link" || name == "cp" || name.starts_with("copy"))
            changed.push_back((*job)[4]);
        for (auto& read : std::ranges::subrange(queue.begin(), job) | std::views::filter(isRead))
            reads.push_back(read[3]);
        for (auto& other : pool().running) {
            if (other.startedAt)
                reads.push_back(other[3]);
        }
        double id = job->front().number;
        job->wasCompared = true, locker.unlock();
        bool mustWait = maySeeChange(reads, changed, name);
        locker.lock();
        job = std::ranges::find(queue, id, [](auto& other) { return other[0].number; });
        if (!mustWait && job != queue.end() && !yieldsToEngine(*job))
            queue.splice(queue.begin(), queue, job), runNextJob(locker);
    }
    return pool().hasPasser = false, nullptr;
}
static void letChangePass()
{
    if (nextToPassReads() == pool().waiting.end())
        return;
    if (pool().hasPasser)
        pool().changeMayPass.notify_one();
    else if (!areThreadsShort)
        pool().hasPasser = startThread(passReads);
}

static void hurryChange();
// Whether the caller should take the next job, perhaps after it has stood by. Or else it may sleep.
static bool findsJob(std::unique_lock<std::mutex>& locker)
{
    auto& pace = pool().pace;
    if (pool().isEnding)
        hurryChange();
    for (bool hasNapped = false;; hasNapped = true) {
        if (pace.hasStandby && pool().waiting.empty())
            emptyInbox();
        if (!pool().waiting.empty() && !pool().waiting.front().isPaced) {
            if (!awaitsTurnToRead())
                return true;
            // A thread that has finished its read takes the next.
            pool().idle--, pauseFor(locker, 20_ms), pool().idle++;
            continue;
        }
        auto now = MonotonicTime::now();
        size_t results = pool().finished.size() + pool().finishedPlain.size();
        if (pool().waiting.empty()) {
            // A loop that has yet to take so many is probably adding more.
            if (results < 16 || now > pace.lastUse + Pace::nap)
                return false;
        } else {
            // With more threads, the loop would get less time than in Bun.
            bool isAhead = pool().bytesAhead > Pace::lead
                && (now < std::min(pool().readsAreDue, pace.lastEnd + 20_ms) || pace.countOfQuick(now) >= Bun__StaticTier__threadCount()
                    || (now < pool().waitsSince + 1_s && pool().fillsMemory()));
            if (mayChangeFollowLargeReads())
                findsUrgentJob(false);
            bool isHeld = (isAhead || awaitsTurnToRead()) && !findsUrgentJob(false);
            if (!pool().waiting.front().isPaced)
                return true;
            bool areEnough = pace.countOfQuick(now) >= 1 + pace.usualTime / 8_us && !(hasNapped && now > pace.lastEnd + Pace::nap);
            if (!isHeld && !areEnough && !pace.wouldOvertake(pool().waiting.front(), now))
                return true;
        }
        if (pace.hasStandby)
            return false;
        pace.hasStandby = 1, emptyInbox(), locker.unlock();
        waitWhile(pace.hasStandby, 1, Pace::nap);
        locker.lock(), pace.hasStandby = 0, emptyInbox();
    }
}
// For a loop that has no results left.
static void unlockAndHurry(std::unique_lock<std::mutex>& locker)
{
    auto& pace = pool().pace;
    if (pace.hasStandby)
        emptyInbox();
    if (pace.hasStandby != 1 || pace.countOfQuick(MonotonicTime::now()) || pool().waiting.empty() || pool().bytesAhead)
        return unlockAndWake(locker);
    pace.hasStandby = 2, locker.unlock(), wake(pace.hasStandby);
}

static void* runJobs(void* formerHelper)
{
    // It may be notified after this thread has ended.
    auto& hasWork = *new std::condition_variable;
    isInPool = true;
    std::unique_lock locker(pool().lock);
    for (pool().starting -= !formerHelper;; runNextJob(locker)) {
        pool().idle++;
        for (bool hasSpare = true; !pool().letsThreadLeave() && (!findsJob(locker) || yieldsToEngine(pool().waiting.front()));) {
            pool().sleepers.insert(hasSpare ? pool().sleepers.end() : pool().sleepers.begin(), &hasWork);
            // Or this thread would keep what its last job has freed.
            bool isParked = mi_on_thread_idle_start();
            // The steady clock would need a newer glibc.
            auto soon = std::chrono::system_clock::now() + std::chrono::milliseconds(200);
            bool isLate = hasSpare ? hasWork.wait_until(locker, soon) == std::cv_status::timeout : (hasWork.wait(locker), false);
            pool().isWaking = false, std::erase(pool().sleepers, &hasWork);
            if (isParked)
                mi_on_thread_idle_end();
            if (isLate)
                Bun__StaticCodec__freeSpare(), hasSpare = false;
        }
        if (pool().idle--; pool().letsThreadLeave()) {
            pool().threads--, pool().mustShrink = false, pool().leaver = syscall(SYS_gettid);
            return unlockAndWake(locker), Bun__StaticCodec__freeSpare(), nullptr;
        }
    }
}

void eachTextOfJobs(const std::function<void(const void*)>& visit)
{
    std::unique_lock locker(pool().lock);
    for (auto* jobs : { &pool().waiting, &pool().running, &pool().deferred, &pool().pace.inbox.jobs, &pool().finished, &pool().taken, &pool().finishedPlain, &pool().takenPlain }) {
        for (auto& job : *jobs) {
            for (auto& argument : job)
                visit(argument.text.rawCharacters());
        }
    }
    if (!pool().overflow)
        return;
    for (auto& job : pool().overflow->others) {
        for (auto& argument : job)
            visit(argument.text.rawCharacters());
    }
    for (auto& call : pool().overflow->calls) {
        visit(call.name.rawCharacters());
        for (auto& operand : call.operands) {
            if (auto* text = std::get_if<StringView>(&operand))
                visit(text->rawCharacters());
        }
    }
}

bool someJobMayHave(Bytes bytes)
{
    std::unique_lock locker(pool().lock);
    for (auto* jobs : { &pool().waiting, &pool().running, &pool().deferred, &pool().pace.inbox.jobs }) {
        if (jobs->size() > bytes.size() / 256 || std::ranges::any_of(*jobs, [&](auto& job) { return has(job, bytes); }))
            return true;
    }
    return pool().overflow && pool().overflow->mayHave(bytes);
}

static void enlistHelpers();
// For a job that has just been added.
static void findThread(std::unique_lock<std::mutex>& locker)
{
    if (!pool().threads || (!pool().waiting.back().isPaced && !pool().waiting.front().isPaced && pool().waiting.size() > pool().idle))
        addThread();
    if (!pool().threads)
        enlistHelpers();
    if (!pool().threads)
        runNextJob(locker);
    unlockAndWake(locker);
}

static std::list<Job> newJob(Arguments given)
{
    RELEASE_ASSERT(given.size() >= 2);
    noteEngineStart = makeWayForEngine;
    std::list<Job> added;
    added.emplace_back(given.begin(), given.end()).isOfServer = !Files::areInline || hasServer();
    return added;
}
static Value addJob(std::list<Job> added)
{
    auto& job = added.front();
    if (auto& inbox = pool().pace.inbox; job.isPaced) {
        std::unique_lock locker(inbox.lock);
        if (++pacedJobs != Pace::burst && inbox.isOpen && inbox.jobs.size() < maxWholeJobs)
            return inbox.jobs.splice(inbox.jobs.end(), added), Value();
    }
    std::unique_lock locker(pool().lock);
    if (pool().pace.hasStandby)
        emptyInbox();
    if (isComputation(job)) {
        if (pool().computations >= Bun__StaticTier__threadCount()) {
            pool().deferred.splice(pool().deferred.end(), added);
            return {};
        }
        pool().computations++;
    }
    // Or a lookup or a hash would wait for the pause of each file ahead of it.
    auto place = pool().paused && !isFileJob(job) ? std::ranges::find_if(pool().waiting, [](auto& other) { return isFileJob(other); }) : pool().waiting.end();
    if (job.isPaced)
        pool().pace.lastUse = MonotonicTime::now();
    else if (!pool().waiting.empty() && isFileJob(job) && isChange(job.call()))
        job.isChange = pool().changeMayWait = true, noteChange(MonotonicTime::now());
    noteMemoryLeft(job.isPaced ? pacedJobs >= Pace::burst : job.isOfServer && pool().waiting.size() >= 8);
    if (pool().paused && pool().fillsMemory() && !isRead(job))
        pool().hasCaughtUp.notify_one();
    place == pool().waiting.end() ? pool().enqueue(added) : pool().waiting.splice(place, added);
    findThread(locker);
    return {};
}
// The caller keeps the strings and the bytes alive.
static Value startJob(Arguments given) { return addJob(newJob(given)); }

extern "C" void Bun__StaticLoop__resume(Job* job)
{
    std::unique_lock locker(pool().lock);
    std::list<Job> resumed;
    resumed.splice(resumed.end(), pool().running, job->place), pool().enqueue(resumed);
    findThread(locker);
}
// As resume, by the thread that runs the job. Returns false if that is the loop, which has to go on with it.
extern "C" bool Bun__StaticLoop__requeue(Job* job) { return isInPool && (Bun__StaticLoop__resume(job), true); }

static Seconds timeOfThread()
{
    timespec time {};
    return clock_gettime(CLOCK_THREAD_CPUTIME_ID, &time), Seconds(time.tv_sec + time.tv_nsec / 1e9);
}
// A result takes several times as long to reach static code as a script in Bun, so the engine's threads may make them faster than the loop takes them.
// Once they have no memory for more, they pause until it comes round. But only for the time that it has lost so, or spends on collecting after them.
// They do not wait for the program's own code: a read would see its later changes, and the job may be a Worker's, or one that it is waiting for.
static void awaitEarlierResults(uint32_t end)
{
    // Whatever the loop does, they pause at most eight times as long as they have worked.
    static constinit Patience patience { 1_ms, 500_ms };
    static thread_local Seconds counted;
    patience.earn(8 * (timeOfThread() - counted));
    for (uint32_t round; static_cast<int32_t>(end - (round = overdraft.round)) > 0 && (round & 1 || Memory::isCollectingAfterJobs || delayOfTurn.spend());) {
        Seconds pause = patience.spend();
        if (!pause)
            break;
        waitWhile(overdraft.round, round, pause);
    }
    // Or the waking of many threads would pay for the next wait.
    counted = timeOfThread();
}

}
// The thread may have any lock. So it takes none, and does not wait for long.
void Memory::renewCreditOfThread(int64_t coming)
{
    using namespace Loop;
    // Other threads may have yet to touch what they have just been given.
    static std::atomic<int64_t> recent;
    static std::atomic<uint64_t> recentUntil;
    if (uint64_t now = coarseTime(); now > recentUntil)
        recent = 0, recentUntil = now + 50;
    int64_t all = recent += coming;
    // To make one for it would call malloc.
    auto* thread = loopOfEngine ? Thread::currentMayBeNull() : nullptr;
    bool makesResults = loopOfEngine && isLittleLeft && Bun__StaticTier__isInPoolOfEngine();
    // For the loop to look sooner would delay each server's first answer. This is read before the grant, and set after it.
    bool mayLook = !isGrantFirm && (isInPool || Files::sharesCore || (loopOfEngine && Bun__StaticTier__isInPoolOfEngine()));
    bool mayWait = (hasServed || makesResults) && !(thread && thread->gcThreadType() != GCThreadType::None);
    int64_t most = granted, own = mayWait ? ownBytes() : 0, room = mayWait ? most - own - all : 0;
    bool awaitsCollection = hasServed && room < 0 && !(mayLook && hasPlentyFor(own, all));
    // The loop needs room to copy them, and the threads only notice a few megabytes late.
    if (makesResults)
        room -= std::min<int64_t>(granted / 8, (16 << 20) + 2 * coming);
    if (room < 0) {
        uint32_t end = (overdraft.round + 3) & ~1;
        if (!overdraft.bytes.exchange(all + 1) || !overdraft.isLoopAway) {
            if (pool().signal >= 0)
                eventfd_write(pool().signal, 1);
            if (loopOfEngine)
                us_wakeup_loop(loopOfEngine);
        }
        if (makesResults)
            awaitEarlierResults(end);
        for (uint32_t round; awaitsCollection && !overdraft.isLoopAway && static_cast<int32_t>(end - (round = overdraft.round)) > 0;) {
            if (!waitWhile(overdraft.round, round, round & 1 ? 500_ms : std::min(20_ms + Seconds(coming / 1e9), 500_ms)) && overdraft.round == round)
                overdraft.isLoopAway = true;
        }
    }
    mi_grant_credit(std::max<int64_t>(room / 4, 1 << 20));
}
namespace Loop {

static void grantWishes()
{
    answerThreads();
    if (!pool().hasWishes)
        return;
    std::unique_lock locker(pool().lock);
    auto wishes = std::exchange(pool().wishes, {});
    pool().hasWishes = pool().isLoopAway = false, locker.unlock();
    for (auto* wish : wishes)
        wish->room = Memory::runtime->lendRoom(wish->size, wish->isForText), wish->isAnswered = 1, wake(wish->isAnswered);
}

// Most calls on files come one at a time, and take less than it does to wake another core, and then the loop.
// So a helper makes them on the loop's own core, while the loop waits a moment. To spin would cost more, and to yield loses a whole slice on a busy machine.
struct Helper {
    enum State : uint32_t {
        Idle,
        Busy,
        Awaited,
        // It has a wish.
        Asking,
        // The loop has gone on, and the job ends like one of the pool.
        Late,
        // It goes on as a thread of the pool.
        Enlisted,
    };
    std::atomic<uint32_t> state = Idle;
    std::atomic<pid_t> thread = 0;
    Job* job = nullptr;
    Value result;
    // With the lock of the pool.
    State afterLate = Idle;
    static inline thread_local Helper* current;
    // While it has a job, this only changes to -1.
    std::atomic<int> core = -1;
    // These are the loop's.
    static inline Helper* all[4];
    MonotonicTime lateSince;

    static void* run(void* given)
    {
        auto& self = *(current = static_cast<Helper*>(given));
        pid_t id = syscall(SYS_gettid);
        // It is only moved after its first job, since the thread that the allocator starts then would stay on that core.
        for (Files::sharesCore = true;; self.work(), self.thread = id) {
            while (self.state == Idle) {
                if (waitWhile(self.state, Idle, 200_ms))
                    continue;
                bool isParked = mi_on_thread_idle_start();
                if (waitWhile(self.state, Idle); isParked)
                    mi_on_thread_idle_end();
            }
            if (self.state == Enlisted)
                return Files::sharesCore = false, runJobs(&self);
        }
    }
    // Returns false if the loop no longer waits.
    bool report(State news)
    {
        for (uint32_t before = state; before != Late;) {
            if (state.compare_exchange_weak(before, news))
                return before == Awaited ? wake(state) : void(), true;
        }
        return false;
    }
    void work()
    {
        result = makeCall(*job);
        job->hasBegun = job->suspended;
        if (report(Idle))
            return;
        std::unique_lock locker(pool().lock);
        Job& late = *job;
        noteResult(late, std::exchange(result, {})), state = afterLate;
        if (late.suspended)
            locker.unlock(), Bun__StaticLoop__resume(&late);
        else if (bool isPlain = late.isPlain; addFinished(late))
            locker.unlock(), tellLoop(isPlain);
    }
    // With -1, it may run wherever the loop may.
    void moveTo(int wanted)
    {
        if (wanted == core || wanted >= CPU_SETSIZE || !thread || Files::mayBeFiltered())
            return;
        cpu_set_t cores {};
        if ((core = wanted) < 0)
            syscall(SYS_sched_getaffinity, 0, sizeof cores, &cores);
        else
            CPU_SET(wanted, &cores);
        syscall(SYS_sched_setaffinity, thread.load(), sizeof cores, &cores);
    }
    // Returns false if it is late, and has taken the job.
    bool make(std::list<Job>& added, MonotonicTime end)
    {
        static const bool mayMove = !Files::mayBeFiltered();
        if (mayMove)
            moveTo(sched_getcpu());
        job = &added.front(), state = Busy, wake(state);
        for (uint32_t seen; (seen = state) != Idle;) {
            if (seen != Awaited) {
                if (state.compare_exchange_strong(seen, Awaited) && seen == Asking)
                    grantWishes();
            } else if (!waitWhile(state, Awaited, end - MonotonicTime::now()) && state == Awaited) {
                moveTo(-1), lateSince = end;
                std::unique_lock locker(pool().lock);
                if (state.compare_exchange_strong(seen, Late))
                    return job->place = added.begin(), pool().running.splice(pool().running.end(), added), false;
            }
        }
        return true;
    }
    // Another only starts in the place of those that seem to hang.
    static Helper* find(MonotonicTime now)
    {
        for (auto*& helper : all) {
            if (!helper && !startThread(run, helper = new Helper, ASAN_ENABLED ? 8 << 20 : 1 << 20))
                delete std::exchange(helper, nullptr);
            if (!helper || helper->state == Idle)
                return helper;
            if (now < helper->lateSince + 100_ms)
                break;
        }
        return nullptr;
    }
};

int processorCount()
{
    // If two threads ask WTF at once, it keeps the later answer. One may wait here with the lock of the pool, so nothing is allocated.
    return Memory::lookedUpOnce<[] {
        // WTF counts those of the thread that asks. A helper has only one, and so has a thread that it starts.
        cpu_set_t own {}, all {};
        syscall(SYS_sched_getaffinity, 0, sizeof own, &own), syscall(SYS_sched_getaffinity, getpid(), sizeof all, &all);
        if (!CPU_EQUAL(&own, &all) && !prctl(PR_GET_SECCOMP) && !syscall(SYS_sched_setaffinity, 0, sizeof all, &all) && Helper::current)
            Helper::current->core = -1;
        return WTF::numberOfProcessorCores();
    }>();
}

// To copy large files would take the loop longer than it takes the threads to read them. But they must not wait for a loop that is busy.
std::shared_ptr<uint8_t> askForRoom(size_t size, bool isForText)
{
    if (!jobOfThread || !(Files::sharesCore || isInPool))
        return nullptr;
    Wish wish { size, isForText };
    std::unique_lock locker(pool().lock);
    if (pool().isLoopAway)
        return nullptr;
    pool().wishes.push_back(&wish), pool().hasWishes = true, locker.unlock();
    if (!(Files::sharesCore && Helper::current->report(Helper::Asking))) {
        if (jobOfThread->isPlain)
            pool().hasPlain = 1;
        tellLoop(jobOfThread->isPlain);
    }
    auto end = MonotonicTime::now() + std::min(4_ms + 1_us * size / 2000, 20_ms);
    while (!wish.isAnswered) {
        if (waitWhile(wish.isAnswered, 0, end - MonotonicTime::now()))
            continue;
        if (locker.lock(); std::erase(pool().wishes, &wish))
            return pool().isLoopAway = true, nullptr;
        // The loop is at it.
        locker.unlock(), end = MonotonicTime::infinity();
    }
    return std::move(wish.room);
}

std::shared_ptr<uint8_t> roomForResult(size_t size)
{
    if (size <= 256 << 10)
        return nullptr;
    return jobOfThread ? askForRoom(size, false) : Memory::runtime->lendRoom(size, false);
}

// Each call that is under way may have one or two for a moment, and Bun may have fewer under way.
bool awaitDescriptor(MonotonicTime lastTry)
{
    if (!jobOfThread || !jobOfThread->askedAt)
        return false;
    auto& pace = pool().pace;
    std::unique_lock locker(pool().lock);
    SetForScope scope(jobOfThread->isStarved, true);
    auto mayClose = [&](auto& it) { return !it.job->isStarved && MonotonicTime::now() < std::min(it.start + 1_s, lastTry + 100_ms); };
    while (pace.lastEnd < lastTry ? std::ranges::any_of(pace.active, mayClose) : pool().makesWayForEngine())
        locker.unlock(), usleep(100), locker.lock();
    return pace.lastEnd >= lastTry;
}

static bool isOnLoop() { return syscall(SYS_gettid) == getpid(); }
// With the lock, if no more threads can start.
static void enlistHelpers()
{
    if (!isOnLoop())
        return;
    for (auto*& place : Helper::all) {
        // The loop may be making a room for one.
        if (place && (place->state == Helper::Idle || place->state == Helper::Late)) {
            auto* helper = std::exchange(place, nullptr);
            helper->moveTo(-1), helper->afterLate = Helper::Enlisted, pool().threads++;
            if (helper->state == Helper::Idle)
                helper->state = Helper::Enlisted, wake(helper->state);
        }
    }
}
// On the loop. Returns whether one has ended, if there were more than so many.
static bool endThread(unsigned kept, bool waitsForBusy, Seconds patience)
{
    auto end = MonotonicTime::now() + patience;
    auto pauses = [&] { return usleep(100), MonotonicTime::now() < end; };
    // The allocator may ask while this thread has it.
    std::unique_lock locker(pool().lock, std::defer_lock);
    while (!locker.try_lock()) {
        if (!pauses())
            return false;
    }
    if (enlistHelpers(); pool().threads <= kept || !(waitsForBusy || pool().idle))
        return false;
    pool().mustShrink = true, pool().growsFrom = end;
    for (bool hasTime = true; hasTime && pool().mustShrink; locker.lock()) {
        if (!pool().sleepers.empty())
            pool().sleepers.front()->notify_one();
        locker.unlock(), hasTime = pauses();
    }
    pool().growsFrom = MonotonicTime::now() + 50_ms;
    if (std::exchange(pool().mustShrink, false))
        return false;
    pid_t leaver = pool().leaver;
    for (locker.unlock(); !syscall(SYS_tgkill, getpid(), leaver, 0) && pauses();) {
    }
    return true;
}
// Under a limit on threads, these may have taken all, and the engine's pool ends the process unless it gets one. In Bun, the two are the same.
static bool giveUpThread()
{
    if (areThreadsShort = true; isStartingThread || !isOnLoop())
        return false;
    // Only the first request gets the last thread, or waits for a busy one.
    static bool wasAsked;
    bool isFirst = !std::exchange(wasAsked, true);
    return endThread(!isFirst, isFirst, 2_s);
}
// A child counts against the same limit, and so do its children. Only a small "ulimit -u" is known before it has been reached.
static bool makeRoomForChild(bool hasFailed)
{
    SetForScope keepsError(errno, errno);
    static const bool isLimitSmall = [] {
        rlimit limit;
        return !getrlimit(RLIMIT_NPROC, &limit) && limit.rlim_cur < 64;
    }();
    if (!(hasFailed || areThreadsShort || isLimitSmall) || !isOnLoop())
        return false;
    bool hasEnded = false;
    for (areThreadsShort = true; endThread(1, true, 20_ms);)
        hasEnded = true;
    return hasEnded || (hasFailed && endThread(0, true, 200_ms));
}

// At an exit, nobody gets the results of the reads in front of a server's change. But they may move the position of its descriptor.
static void hurryChange()
{
    auto& queue = pool().waiting;
    auto job = std::ranges::find_if(queue, [](auto& job) { return job.isChange || (isFileJob(job) && !isRead(job)); });
    auto hasDescriptor = [&](auto& other) { return isRead(other) && other[3].text.isNull() && areRelated(other, *job); };
    if (job != queue.end() && !job->isPaced && !isChanging() && std::ranges::none_of(queue.begin(), job, hasDescriptor))
        queue.splice(queue.begin(), queue, job), pool().hasCaughtUp.notify_one();
}
// An exit takes less time than it does to start a thread. So it gives recent changes a moment, or they would be lost or left half done.
static void finishChanges()
{
    auto end = lastChange.load() + 100_ms;
    auto isDone = [] {
        // After a crash, this thread may have a lock itself.
        std::unique_lock locker(pool().lock, std::defer_lock), inner(pool().pace.inbox.lock, std::defer_lock);
        auto hasChange = [](auto& jobs) { return std::ranges::any_of(jobs, &Job::isChange); };
        if (!locker.try_lock())
            return false;
        // Not outside servers, where a change may need the reads in front of it to be made.
        pool().isEnding = !pacedJobs, hurryChange();
        return inner.try_lock() && !hasChange(pool().running) && !hasChange(pool().waiting) && !(pool().overflow && pool().overflow->changes) && !hasChange(pool().pace.inbox.jobs);
    };
    while (MonotonicTime::now() < end && !isDone())
        usleep(100);
}

// The id of the last job that the loop has not waited for, until it takes the result. The calls that overlap with it are faster side by side.
static double lastUnawaited;
static void dropFirst(std::list<Job>& taken)
{
    auto& first = taken.front();
    if (first[0].number == lastUnawaited)
        lastUnawaited = 0;
    pacedJobs -= first.isPaced;
    if (first.followers && !first.followers->results.empty()) {
        auto follower = first.followers->take();
        first.resize(2), first[0].number = follower.id, first[1].number = follower.function, first.isPaced = follower.isPaced, first.isOfServer = false;
        noteResult(first, std::move(follower.value)), first.finished.sizeOfFile = follower.sizeOfFile;
        return;
    }
    taken.pop_front();
    // Other cores have written all of this. Each step needs the one that has been fetched the last time.
    auto fetch = [](auto items) {
        for (size_t at = 0; at < std::min<size_t>(items.size_bytes() + 63, 1024); at += 64)
            __builtin_prefetch(reinterpret_cast<const char*>(items.data()) + at, 1);
    };
    if (taken.size() < 3)
        return;
    auto next = taken.begin();
    if (auto* reply = std::get_if<List>(&next->finished.result[1].held))
        fetch(std::span(*reply));
    fetch(std::span((++next)->finished.result));
    fetch(std::span(reinterpret_cast<const char*>(&*++next) - 2 * sizeof(void*), sizeof(Job)));
}
// "place" says how many calls have been answered since the loop last came round. It is negative if this one should not be waited for.
static Value awaitOrAdd(std::list<Job> added, int place)
{
    // For one call, and for all those before it.
    constexpr Seconds patience = 1_ms, patienceSoFar = 200_us;
    static Seconds spent;
    static int lastPlace;
    static MonotonicTime overlapsUntil;
    static bool wasServing;
    if (static unsigned calls; !Files::areInline && (place >= 0 || !(calls++ % 16)))
        wasServing = isServing();
    grantWishes();
    // Clients would wait too, and their calls would not overlap.
    if (Files::areInline || wasServing)
        return addJob(std::move(added));
    if (place >= 0 && place <= std::exchange(lastPlace, place) && (!place || !lastUnawaited))
        spent = {};
    auto* job = &added.front();
    auto now = MonotonicTime::now();
    bool mayWait = place >= 0 && spent < patienceSoFar && !(lastUnawaited && now < overlapsUntil);
    job->askedAt = now;
    // A helper that is late may end the job, and free it, at any time.
    bool changes = job->isChange = isChange(job->call());
    double id = job->front().number;
    if (mayWait && readsMayWait()) {
        std::unique_lock locker(pool().lock);
        mayWait = pool().waiting.empty() && pool().pace.inbox.jobs.empty() && !pool().pace.wouldOvertake(*job, now) && (!hasHeldReads || pool().pace.backlog.names.isEmpty());
    }
    if (Helper* helper = mayWait ? Helper::find(now) : nullptr) {
        bool isMade = helper->make(added, now + patience);
        spent += MonotonicTime::now() - now;
        if (isMade && !job->suspended)
            return std::exchange(helper->result, {});
    }
    if (changes)
        noteChange(now);
    lastUnawaited = id, overlapsUntil = now + 10 * patience;
    if (added.empty())
        return {};
    return job->isPaced = true, addJob(std::move(added));
}
// Takes that place in front of the arguments of startJob. Returns the result if it comes soon, and then takeJob does not.
static Value awaitJob(Arguments given)
{
    RELEASE_ASSERT(given.size() >= 3);
    return awaitOrAdd(newJob(given.subspan(1)), given[0].as<int>());
}

// The same for a program without the system library, whose loop has no poller. The first two arguments of the function are texts, and are copied.
static Value startPlainJob(Arguments given)
{
    RELEASE_ASSERT(given.size() >= 5);
    auto added = newJob(given.subspan(1));
    auto& job = added.front();
    job.isPlain = true;
    for (unsigned n : { 0, 1 })
        job[2 + n].text = job.copies[n] = job[2 + n].text.toString();
    return awaitOrAdd(std::move(added), given[0].as<int>());
}
// As startJob, for such a program. The function has to return a list.
static Value startPlainComputation(Arguments given)
{
    auto added = newJob(given);
    return added.front().isPlain = true, addJob(std::move(added));
}
static void noteCopy(const Finished&);
// The list that a job has returned, and then its id. Or nothing, after at most so many milliseconds. With fewer than none, it has to have finished before the last other call.
static Value takePlainJob(double timeout)
{
    auto& taken = pool().takenPlain;
    if (taken.empty() && !pool().hasPlain && timeout > 0) {
        std::unique_lock locker(pool().lock);
        unlockAndHurry(locker);
        // As in nextEvent.
        sigset_t none {}, blocked {};
        pthread_sigmask(SIG_SETMASK, &none, &blocked);
        waitWhile(pool().hasPlain, 0, Seconds::fromMilliseconds(timeout));
        pthread_sigmask(SIG_SETMASK, &blocked, nullptr);
    }
    if (timeout >= 0 && pool().hasPlain) {
        std::unique_lock locker(pool().lock);
        taken.splice(taken.end(), pool().finishedPlain), pool().hasPlain = 0;
        pool().hasTakenMany = taken.size() > maxWholeJobs;
    }
    if (grantWishes(); taken.empty())
        return {};
    noteCopy(taken.front().finished);
    auto& result = taken.front().finished.result;
    List reply = std::get<List>(std::move(result[1].held));
    reply.push_back(result[0]), dropFirst(taken);
    return reply;
}

// If no thread can be started to wait for the descriptor of a suspended job, the loop does. Returns an errno.
extern "C" int Bun__StaticLoop__watch(Job* job, int fd, bool writes)
{
    std::unique_lock locker(pool().lock);
    if (pool().watches < 0) {
        int watches = aboveStdio(epoll_create1(EPOLL_CLOEXEC));
        if (watches < 0)
            return errno;
        // The loop takes it for the signal.
        epoll_event event { EPOLLIN, { .u64 = ownMark | takesStaleInput | static_cast<uint32_t>(pool().signal) } };
        if (int error = epoll_ctl(poller(), EPOLL_CTL_ADD, watches, &event) ? errno : 0)
            return close(watches), error;
        pool().watches = watches;
    }
    epoll_event event { (writes ? EPOLLOUT : EPOLLIN) | EPOLLONESHOT, { .ptr = job } };
    if (epoll_ctl(pool().watches, EPOLL_CTL_ADD, fd, &event))
        return errno;
    pool().watcherOf[job->watched = fd] = job;
    return 0;
}

static void resumeWatched()
{
    epoll_event event;
    // One at a time, since a job that runs on this thread may take the input or the room of the next.
    for (int left = 64; left && epoll_wait(pool().watches, &event, 1, 0) == 1; left--) {
        auto* job = static_cast<Job*>(event.data.ptr);
        std::unique_lock locker(pool().lock);
        // The program may have closed the descriptor, and its number may be that of another job by now.
        if (auto last = pool().watcherOf.find(job->watched); last != pool().watcherOf.end() && last->second == job)
            epoll_ctl(pool().watches, EPOLL_CTL_DEL, job->watched, nullptr), pool().watcherOf.erase(last);
        locker.unlock();
        Bun__StaticLoop__resume(job);
    }
}

static void setJobSignal() { eventfd_write(pool().signal, 1); }
// A large result stays here until its callback is due. Otherwise all those of a burst would be in the heap at once, beside the memory that they came from.
static size_t keptBytes;
static size_t sizeToKeep(const Finished& job)
{
    auto* list = std::get_if<List>(&job.result[1].held);
    size_t size = (list && !list->empty() ? list->front() : job.result[1]).bytes().value_or(Bytes()).size();
    return job.sizeOfFile ?: (size >= 16 << 10 ? size : 0);
}
// The heap has to have room for all.
static bool mayKeep(int64_t bytes) { return bytes <= 64 << 20 || bytes < Memory::runtime->levelOfHeap().left / 2; }
static void noteCopy(const Finished& job)
{
    if (!job.sizeOfFile)
        return;
    std::unique_lock locker(pool().lock);
    pool().bytesAhead -= job.sizeOfFile, pool().pace.lastUse = pool().waitsSince = MonotonicTime::now();
    // Bun makes no copy. If threads went on for that time too, more would pile up than there.
    postponeReads(Seconds(job.sizeOfFile / 2e9), pool().waitsSince);
    if (pacedJobs && (pool().bytesAhead > Pace::lead || (pacedJobs >= 4 && lastRead.size)))
        noteMemoryLeft(true);
    unlockAndWake(locker);
}
// Only a result that finds no other sets the signal, so whoever clears it has to take them all, or set it again.
static Value takeJob(bool clearsSignal)
{
    if (clearsSignal && pool().watches >= 0)
        resumeWatched();
    if (eventfd_t count; clearsSignal)
        eventfd_read(pool().signal, &count);
    grantWishes();
    auto& taken = pool().taken;
    if (taken.empty()) {
        std::unique_lock locker(pool().lock);
        if (pool().finished.empty())
            return unlockAndHurry(locker), Value();
        taken.swap(pool().finished);
    }
    Finished job = std::move(taken.front().finished);
    dropFirst(taken);
    size_t size = sizeToKeep(job);
    if (!size || !mayKeep(keptBytes + size))
        return noteCopy(job), std::move(job.result);
    keptBytes += size;
    // Only its id, and a number for takeFile.
    return List { job.result[0], Handles<Finished>::add(std::make_unique<Finished>(std::move(job))) };
}
static Value takeFile(uint64_t number)
{
    grantWishes();
    auto* kept = Handles<Finished>::get(number);
    RELEASE_ASSERT(kept);
    Finished job = std::move(*kept);
    Handles<Finished>::remove(number);
    keptBytes -= sizeToKeep(job);
    return noteCopy(job), std::move(job.result);
}

// Sending is half the work of a small request. A program that makes many at once leaves it to a thread, as in Bun.
struct Outbox {
    std::mutex lock;
    std::condition_variable hasWork, hasSent;
    // The first stays until it has been sent.
    std::deque<std::pair<int, std::string>> messages;
    bool isAsleep = false;
};
static Outbox* outbox;

static void* runOutbox(void*)
{
    // The system would add 50 microseconds to each nap.
    prctl(PR_SET_TIMERSLACK, 1);
    for (std::unique_lock locker(outbox->lock);;) {
        // To be woken for each message would cost as much as to send it.
        // No timed wait: the system's clock can be set back, and the steady one needs glibc 2.30.
        if (constexpr timespec nap { 0, 10'000 }; outbox->messages.empty())
            locker.unlock(), nanosleep(&nap, nullptr), locker.lock();
        while ((outbox->isAsleep = outbox->messages.empty()))
            outbox->hasWork.wait(locker);
        auto& [fd, bytes] = outbox->messages.front();
        locker.unlock();
        if (send(fd, bytes.data(), bytes.size(), MSG_NOSIGNAL) != std::ssize(bytes))
            shutdown(fd, SHUT_RDWR);
        locker.lock();
        outbox->messages.pop_front(), outbox->hasSent.notify_one();
    }
}

// Returns whether it has taken the bytes. The socket ends on a failure.
bool sendBehind(int fd, std::span<const uint8_t> bytes)
{
    // It takes more than five in a batch to pay.
    static int crowding;
    crowding = std::clamp(crowding + (std::exchange(batchHasSent, true) ? 1 : -4), 0, 256);
    if (crowding < 128 || bytes.size() > 8192)
        return false;
    static bool hasThread = processorCount() > 1 && (outbox = new Outbox, startThread(runOutbox));
    if (!hasThread)
        return false;
    // The thread does not wait for room, and a server may answer before it has read the request.
    if (int unread; awaitOutbox(fd), ioctl(fd, TIOCOUTQ, &unread) || unread)
        return false;
    std::unique_lock locker(outbox->lock);
    outbox->messages.emplace_back(fd, std::string(reinterpret_cast<const char*>(bytes.data()), bytes.size()));
    if (std::exchange(outbox->isAsleep, false))
        locker.unlock(), outbox->hasWork.notify_one();
    return true;
}

// Nothing may overtake those bytes, and they must not go to the next descriptor of that number.
void awaitOutbox(int fd)
{
    if (!outbox)
        return;
    std::unique_lock locker(outbox->lock);
    while (std::ranges::any_of(outbox->messages, [&](auto& message) { return message.first == fd; }))
        outbox->hasSent.wait(locker);
}

// What a pipe, a terminal or a socket has. That is empty at its end, and an errno on a failure.
static Value readSome(int fd, bool isSocket)
{
    auto chunk = roomForInput();
    // One read of a Unix socket goes on while the writer adds to it. After such a one, reads take what is queued. See TurnBudget in PipeReader.rs.
    static uint64_t chasesWriter;
    uint64_t bit = isSocket ? 0 : uint64_t(1) << (fd & 63);
    if (int queued; chasesWriter & bit) {
        if (ioctl(fd, FIONREAD, &queued) || queued >= 64 << 10)
            chasesWriter &= ~bit;
        else if (queued > 0 && std::cmp_less(queued, chunk.size()))
            chunk = chunk.first(queued);
    }
    auto start = bit ? MonotonicTime::now() : MonotonicTime();
    int64_t count = checked([&] { return isSocket ? recv(fd, chunk.data(), chunk.size(), MSG_DONTWAIT) : read(fd, chunk.data(), chunk.size()); });
    if (bit && count > 1024 && MonotonicTime::now() - start > 2_ms)
        chasesWriter |= bit;
    if (std::cmp_greater(count, keptRoom))
        roomIsDue = MonotonicTime::now() + 1_s;
    return count < 0 ? Value(count) : Value(Buffer(std::span<const uint8_t>(chunk.first(count))));
}
// The same for a client of a server, with as much as uSockets takes at once.
static Value readClient(int fd)
{
    if (roomForClients.empty()) [[unlikely]] {
        void* start = mmap(nullptr, LIBUS_RECV_BUFFER_LENGTH, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
        if (start == MAP_FAILED)
            return readSome(fd, true);
        madvise(start, LIBUS_RECV_BUFFER_LENGTH, MADV_NOHUGEPAGE);
        roomForClients = { static_cast<uint8_t*>(start), LIBUS_RECV_BUFFER_LENGTH };
    }
    int64_t count = checked([&] { return recv(fd, roomForClients.data(), roomForClients.size(), MSG_DONTWAIT); });
    if (std::cmp_greater(count, keptRoom))
        roomIsDue = MonotonicTime::now() + 1_s;
    return count < 0 ? Value(count) : Value(Block { { std::shared_ptr<uint8_t>(), roomForClients.data() }, static_cast<size_t>(count) });
}
static int64_t writeSome(int fd, Bytes bytes, size_t from, bool isSocket, bool posts)
{
    if (posts && sendBehind(fd, bytes))
        return bytes.size();
    awaitOutbox(fd);
    if (from > bytes.size())
        return -EINVAL;
    bytes = bytes.subspan(from);
    return checked([&] { return isSocket ? send(fd, bytes.data(), bytes.size(), MSG_NOSIGNAL) : write(fd, bytes.data(), bytes.size()); });
}
// Bytes between two texts in Latin-1, with no copy. It sends nothing if a text is stored in 16 bits.
static int64_t sendBetween(int fd, StringView before, Bytes bytes, StringView after)
{
    if (!before.is8Bit() || !after.is8Bit())
        return 0;
    auto pieceOf = [](auto span) { return iovec { const_cast<void*>(static_cast<const void*>(span.data())), span.size() }; };
    iovec pieces[] = { pieceOf(before.span8()), pieceOf(bytes), pieceOf(after.span8()) };
    msghdr message {};
    message.msg_iov = pieces, message.msg_iovlen = std::size(pieces);
    awaitOutbox(fd);
    bool isText = bytes.empty() && after.isEmpty();
    return checked([&] { return isText ? send(fd, pieces->iov_base, pieces->iov_len, MSG_NOSIGNAL) : sendmsg(fd, &message, MSG_NOSIGNAL); });
}
// Before it is closed or gets another owner.
static void forgetDescriptor(int fd)
{
    if (clients && fd >= 0)
        clients->clear(fd);
    Bun__StaticTier__forgetUncollected(fd);
    awaitOutbox(fd);
}
static void leaveDescriptorToEngine(int fd)
{
    forgetDescriptor(fd), hasGivenDescriptor = true;
    us_loop_set_doorman(uws_get_loop(), beforeInputOfPoll, needsRelief);
}
static int closeDescriptor(int fd)
{
    return forgetDescriptor(fd), close(fd) && errno != EINTR ? -errno : 0;
}
static bool postToEngine(int queue);
static bool engineHasRejections();
static void expectPlainJob();

std::span<const Native> all()
{
    static constexpr Native natives[] = { STATIC_NATIVE(changeWatch), STATIC_NATIVE(nextEvent), STATIC_NATIVE(sizeOfBatch), STATIC_NATIVE(isAccepted), STATIC_NATIVE(jobSignal), STATIC_NATIVE(startJob),
        STATIC_NATIVE(takeJob), STATIC_NATIVE(setJobSignal), STATIC_NATIVE(noteListener), STATIC_NATIVE(readSome), STATIC_NATIVE(readClient), STATIC_NATIVE(writeSome), STATIC_NATIVE(sendBetween), STATIC_NATIVE(closeDescriptor), STATIC_NATIVE(leaveDescriptorToEngine),
        STATIC_NATIVE(postToEngine), STATIC_NATIVE(engineHasRejections), STATIC_NATIVE(takeFile), STATIC_NATIVE(turnOfLoop), STATIC_NATIVE(awaitJob), STATIC_NATIVE(descriptorUse), STATIC_NATIVE(sizeOfEngine), STATIC_NATIVE(closeAtOnce), STATIC_NATIVE(noteCollectible), STATIC_NATIVE(hasCollectibleDescriptors), STATIC_NATIVE(engineHasRegistrations), STATIC_NATIVE(startPlainJob), STATIC_NATIVE(takePlainJob), STATIC_NATIVE(expectPlainJob), STATIC_NATIVE(grantWishes), STATIC_NATIVE(usesFifthOfMemory), STATIC_NATIVE(hasMuchMemory), STATIC_NATIVE(isShortOfMemory),
        STATIC_NATIVE(startPlainComputation), STATIC_NATIVE(roomAndUse) };
    return natives;
}

} // namespace Loop

namespace Guest {

enum class Turn {
    Events,
    Timeouts,
    Immediates,
    MoreImmediates,
    Mail = 8,
    Tasks,
    Rejections,
    Results,
    EarlyTasks = 16,
    Arrivals,
};
// Added to one of those.
constexpr int IsIdle = 4;
// In place of those.
constexpr int Resume = -1;
static Zig::GlobalObject* realm;
static JSC::EncodedJSValue callback, timerCallback;
static thread_local bool isHere;
static double firstDue;
static bool isHeld, hasSources, isWatched, firesTimeouts, hasFailed, hasDueImmediates, isAmongJobs, hasAskedToCollect;

bool isIdle() { return !Bun__hasJobsForCheckpoint(realm) && !Bun__isNextTickQueueNew(); }
bool isQuiet() { return isIdle() && realm->m_asyncContextData->getInternalField(0).isUndefined() && !Bun__StaticTier__hasDeferredWork(); }
void passCheckpoint() { Bun__StaticTier__passCheckpoint(); }

static bool drains;
bool isDraining() { return drains; }

void finishJobs()
{
    // The first tick of all does not wait for them.
    Bun__isNextTickQueueNew() ? Bun__ageNextTickQueue() : realm->vm().drainMicrotasks();
}

bool isCalledByLoop;
static unsigned pauses;
static bool resumesLater;

// The jobs behind the entry begin before finishTurn does.
bool isPaused() { return resumesLater || pauses; }

static JSC::EncodedJSValue encode(double n) { return JSC::JSValue::encode(JSC::jsNumber(n)); }

static void call(JSC::EncodedJSValue f, JSC::EncodedJSValue a, JSC::EncodedJSValue b)
{
    // The frames of a turn have slots that they never write, so an old address would keep its cell in every turn.
    if (hasAskedToCollect) [[unlikely]]
        Bun__zeroStackBelow();
    SetForScope scope(isCalledByLoop, !realm->vm().entryScope);
    Bun__EventLoop__runCallback2(realm, f, JSC::JSValue::encode(JSC::jsUndefined()), a, b);
}

// The program pauses where Bun runs the jobs in the middle of an event. Its own stack stays as it is, and that of the engine has no script.
static void finishTurn(JSC::JSValue context)
{
    for (;;) {
        SetForScope scope(resumesLater, isPaused());
        if (std::exchange(isAmongJobs, false))
            finishJobs();
        if (!pauses)
            return;
        pauses--;
        Bun__StaticTier__runJobs();
        realm->m_asyncContextData->putInternalField(realm->vm(), 0, context);
        call(callback, encode(Resume), encode(0));
    }
}

static void runTurn(JSC::EncodedJSValue f, JSC::EncodedJSValue a, JSC::EncodedJSValue b)
{
    // A job may run the loop, and a turn in there must not resume the one around it.
    SetForScope scope(pauses, 0u);
    JSC::JSValue context = realm->m_asyncContextData->getInternalField(0);
    Bun__EventLoop__enter(realm);
    call(f, a, b);
    finishTurn(context);
    Bun__EventLoop__exit(realm);
}

static void give(Turn turn, double detail = 0) { runTurn(callback, encode(static_cast<int>(turn) + (isIdle() ? IsIdle : 0)), encode(detail)); }

// The program does at once much that Bun does on another thread. The tasks with those results wait for the next immediates.
// With the system library, each counts for a run of them.
static thread_local unsigned newTasks;
// Those that were there at the end of the poll only wait for the timers.
static thread_local unsigned tasksOfPoll;
// Since the last poll.
static thread_local bool hasRunTasks;
static bool putsTasksFirst;
// In this turn.
static thread_local bool hasArrivals, isCatchingUp, wasCatchingUp, hasPolled;
// Until the end of the next poll.
static thread_local bool timeoutsWait;
// How often they have come before the timeout that is due.
static thread_local unsigned stepsOfArrivals;
// Those steps are for the timeouts that are due by this time, in nanoseconds.
static thread_local uint64_t arrivalsUntil;
// How many of the tasks in the engine's queue are these.
static unsigned postedBatches;
static JSC::EncodedJSValue taskCallback;

static void addTask()
{
    if (!newTasks++)
        Bun__StaticTier__holdLoop(true);
}
static void runTasks(unsigned count)
{
    hasRunTasks |= count > 0;
    if (!isHere) {
        while (count--)
            Bun__EventLoop__runCallback2(realm, taskCallback, JSC::encodedJSUndefined(), encode(0), encode(0)), Bun__StaticTier__runJobs();
        return;
    }
    give(Turn::Tasks, count);
    Bun__StaticTier__runJobs();
    if (realm->hasRejectedPromisesToReport()) [[unlikely]]
        give(Turn::Results);
}
static auto takeTasks(unsigned count)
{
    tasksOfPoll = 0;
    if (!(newTasks -= count))
        Bun__StaticTier__holdLoop(false);
    return [count](WebCore::ScriptExecutionContext&) { runTasks(count); };
}
static void postTasks(unsigned count)
{
    // As in a refill, they come before what other threads have sent.
    Bun__StaticTier__queueSignals();
    postedBatches++;
    realm->scriptExecutionContext()->postTask([run = takeTasks(count)](auto& context) { postedBatches--, run(context); });
}
void addTask(JSC::JSGlobalObject* global, JSC::JSValue f, bool isDue)
{
    if (!std::exchange(taskCallback, JSC::JSValue::encode(f)))
        JSC::gcProtect(f), realm = defaultGlobalObject(global);
    addTask();
    if (isDue)
        postTasks(newTasks);
}
extern "C" bool Bun__StaticTier__hasNewTasks() { return newTasks; }
// Returns whether they may come before the poll.
extern "C" bool Bun__StaticTier__postTasks()
{
    postTasks(newTasks);
    return !hasRunTasks && !realm->hasRejectedPromisesToReport();
}
extern "C" void Bun__StaticTier__afterPoll()
{
    hasRunTasks = timeoutsWait = false, tasksOfPoll = newTasks;
}
extern "C" void Bun__StaticTier__afterTimers()
{
    hasArrivals = hasPolled = false;
    if (!(wasCatchingUp = std::exchange(isCatchingUp, false)))
        arrivalsUntil = 0;
    if (tasksOfPoll) [[unlikely]]
        postTasks(tasksOfPoll);
}
// As awaitsReport in runtime/open/system.js. A task gives the loop another turn.
extern "C" void Bun__StaticTier__awaitReport(Zig::GlobalObject* global, bool hasOtherMode)
{
    if (!global->hasRejectedPromisesToReport())
        return;
    if (hasOtherMode || global->processObject()->wrapped().listenerCount(JSC::Identifier::fromString(global->vm(), "unhandledRejection"_s)))
        global->scriptExecutionContext()->postTask([](WebCore::ScriptExecutionContext&) {});
}

// Those of the listeners of "unhandledRejection" do not wait for any job.
extern "C" void Bun__StaticTier__takeRejections(Zig::GlobalObject* global)
{
    if (!isHere || global != realm || global->vm().hasTerminationRequest())
        return;
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(global->vm());
    JSC::JSValue f = JSC::JSValue::decode(callback);
    JSC::MarkedArgumentBuffer args;
    args.append(JSC::jsNumber(static_cast<int>(Turn::Rejections)));
    args.append(JSC::jsNumber(0));
    JSC::call(global, f, JSC::getCallData(f), JSC::jsUndefined(), args);
    // If the stack is full, they wait for the next checkpoint.
    (void)scope.tryClearException();
}
RestOfTurn restOfTurn;
static NEVER_INLINE void takeRareNews(unsigned news)
{
    if (news & (HasFailed | HasPrintedError | HasDrained | IsCommonJS))
        Bun__StaticTier__noteEnding(news & HasFailed, news & HasPrintedError, news & HasDrained, news & IsCommonJS);
    if (news & IsAmongTasks)
        defaultGlobalObject()->scriptExecutionContext()->postTask([](WebCore::ScriptExecutionContext&) { runTasks(0); });
    if (news & HasNewTasks)
        addTask();
    if (news & HasPosted && newTasks)
        WebCore::ScriptExecutionContext::postTaskTo(realm->scriptExecutionContext()->identifier(), takeTasks(newTasks));
    if (news & PutsTasksFirst)
        putsTasksFirst = true;
    if (news & HasArrivals)
        hasArrivals = true;
}

void wakeAt(double due, unsigned news)
{
    if (news >= HasFailed) [[unlikely]]
        takeRareNews(news);
    firstDue = due, hasSources = news & ExpectsEvents, hasDueImmediates = news & HasDueImmediates, hasAskedToCollect = news & HasAskedToCollect;
    if (news & IsAmongJobs)
        isAmongJobs = true;
    drains = news & IsDraining;
    pauses += !!(news & Pauses);
    if (news & IsAmongImmediates)
        Bun__StaticTier__queueImmediates(true);
    if (news & HasNewImmediates)
        Bun__StaticTier__queueImmediates(false);
    if (bool keepsAlive = news & KeepsAlive; keepsAlive != isHeld && realm) [[unlikely]]
        Bun__StaticTier__holdLoop(isHeld = keepsAlive);
}

// Takes and returns how many nanoseconds the engine may wait, or -1 for no limit.
static long long beforeWait(long long limit)
{
    if (!std::exchange(firesTimeouts, false) || !limit)
        return limit;
    // The engine is to see at once that the program has ended.
    if (static bool hasSeen; hasFailed && !std::exchange(hasSeen, true))
        return 0;
    if (std::isinf(firstDue))
        return limit;
    timespec clock;
    clock_gettime(CLOCK_MONOTONIC, &clock);
    double now = clock.tv_sec * 1e3 + clock.tv_nsec / 1e6;
    long long own = std::max(firstDue - now, 0.0) * 1e6;
    return limit < 0 ? own : std::min(own, limit);
}

static void onReadable()
{
    auto* loop = Loop::loopOfEngine;
    Loop::pollOfGuest = loop->ready_polls[loop->current_ready_poll].data.ptr;
    hasPolled = true;
    give(Turn::Events, timeoutsWait);
}

void join(JSC::JSGlobalObject* global, JSC::JSValue takeTurn, JSC::JSValue runTimer, bool polls)
{
    JSC::gcProtect(takeTurn), JSC::gcProtect(runTimer);
    realm = defaultGlobalObject(global), callback = JSC::JSValue::encode(takeTurn), timerCallback = JSC::JSValue::encode(runTimer), isHere = true;
    us_loop_set_guest(uws_get_loop(), onReadable, beforeWait);
    if (polls && !std::exchange(isWatched, true))
        RELEASE_ASSERT(!us_loop_watch_guest(Loop::poller()));
}

// The next wait is followed by the timers.
extern "C" void Bun__StaticTier__expectTimeouts(bool hasUncaughtError)
{
    if (isHere)
        firesTimeouts = true, hasFailed = hasUncaughtError;
}
extern "C" uint64_t Bun__StaticTier__firstTimeout() { return isHere && !std::isinf(firstDue) ? static_cast<uint64_t>(firstDue * 1e6) : 0; }
// Referenced or not, it may still settle a top-level await.
extern "C" bool Bun__StaticTier__hasWorkLeft() { return isHere && hasSources; }
extern "C" bool Bun__StaticTier__hasPoll() { return isHere && isWatched; }
// Whether the program waits for that descriptor, which a worker of a cluster must then not be given.
extern "C" bool Bun__StaticTier__watches(int fd)
{
    if (!isHere)
        return false;
    epoll_event event { 0, { .fd = fd } };
    if (epoll_ctl(Loop::poller(), EPOLL_CTL_ADD, fd, &event))
        return errno == EEXIST;
    return epoll_ctl(Loop::poller(), EPOLL_CTL_DEL, fd, nullptr), false;
}
// Returns whether the tasks of the program are to come first.
extern "C" bool Bun__StaticTier__fireTimeouts(uint64_t spare)
{
    // If the program does get to run, it names the next one.
    firstDue = INFINITY;
    give(Turn::Timeouts, spare / 1e6);
    return std::exchange(putsTasksFirst, false);
}
extern "C" bool Bun__StaticTier__hasArrivals(uint64_t due)
{
    if (!isHere || (!stepsOfArrivals && due <= arrivalsUntil))
        return false;
    // What is one event in Bun may be several here, or end in a task. But each step would give the clients of the engine's servers another turn.
    return hasArrivals || ((wasCatchingUp || hasPolled || newTasks || postedBatches) && !Loop::listens(Loop::loopOfEngine));
}
// The same before a timeout of the engine.
extern "C" bool Bun__StaticTier__takeArrivals(uint64_t due, uint64_t until)
{
    if (due > arrivalsUntil)
        stepsOfArrivals = 0, arrivalsUntil = until;
    // In milliseconds. "until" is one from now.
    int64_t lateness = std::clamp<int64_t>(static_cast<int64_t>(until - due) / 1000000 - 1, 0, 0xffff);
    give(Turn::Arrivals, (stepsOfArrivals++ << 18) + 4 * lateness + 2 * hasArrivals + hasPolled);
    if (!(isCatchingUp = std::exchange(putsTasksFirst, false)))
        stepsOfArrivals = 0, hasArrivals = false;
    return isCatchingUp;
}
// Returns whether the turn is to end for that. Otherwise they run now, so that nothing else overtakes the timeouts with them.
extern "C" bool Bun__StaticTier__putTasksFirst(size_t waiting, bool hasUncaughtError)
{
    if (waiting > postedBatches || hasUncaughtError || realm->hasRejectedPromisesToReport())
        return give(Turn::EarlyTasks, hasUncaughtError), false;
    tasksOfPoll = newTasks;
    return timeoutsWait = true;
}
// The entry is evaluated in a microtask, and goes on with the turn in which the program has started the engine. Returns what is left of that.
extern "C" RestOfTurn Bun__StaticTier__runEntry(Zig::GlobalObject* global)
{
    if (isHere || restOfTurn.steps)
        return {};
    Bun__EventLoop__enter(global);
    isCalledByLoop = true;
    Bun__StaticTier__runJobs();
    isCalledByLoop = false;
    finishTurn(JSC::jsUndefined());
    Bun__EventLoop__exit(global);
    return restOfTurn;
}
// Returns whether the function is that of the timers that the program has given to the engine, and has been called.
extern "C" bool Bun__StaticTier__runTimer(JSC::EncodedJSValue f, JSC::EncodedJSValue id, JSC::EncodedJSValue repeats)
{
    return isHere && f == timerCallback && !realm->vm().entryScope && (runTurn(f, id, repeats), true);
}
// Returns whether there are more.
extern "C" bool Bun__StaticTier__runImmediates(bool isFirst, bool isAlive, bool hasUncaughtError)
{
    hasDueImmediates = false;
    give(isFirst ? Turn::Immediates : Turn::MoreImmediates, hasUncaughtError ? -1 : isAlive);
    return hasDueImmediates;
}

} // namespace Guest

bool Loop::engineHasRejections() { return Guest::isHere && Guest::realm->hasRejectedPromisesToReport(); }

// For a task of the program that has found no reply. It gets another when there may be one.
void Loop::expectPlainJob()
{
    static const auto context = Guest::realm->scriptExecutionContext()->identifier();
    Bun__StaticTier__holdLoop(true);
    pool().tellEngine = [] {
        WebCore::ScriptExecutionContext::postTaskTo(context, [](auto&) {
            Bun__StaticTier__holdLoop(false);
            Bun__EventLoop__runCallback2(Guest::realm, Guest::taskCallback, JSC::encodedJSUndefined(), Guest::encode(-1), Guest::encode(0));
        });
    };
    if (pool().hasPlain)
        return tellLoop(true);
    std::unique_lock locker(pool().lock);
    unlockAndHurry(locker);
}

// For mail.js. Returns whether the program will get a turn for it.
bool Loop::postToEngine(int queue)
{
    constexpr int Own = 0, Sent = 1;
    if (!Guest::isHere)
        return false;
    auto* context = Guest::realm->scriptExecutionContext();
    auto task = [queue](WebCore::ScriptExecutionContext&) { Guest::give(Guest::Turn::Mail, queue); };
    if (queue == Own)
        context->postTask(task);
    else if (queue == Sent)
        WebCore::ScriptExecutionContext::postTaskTo(context->identifier(), task);
    else
        context->postTaskAfterYield(task);
    return true;
}

} // namespace Bun::StaticTier::Natives

#endif
