// For runtime/system/loop.js: waiting for descriptors, and threads for the calls that block.
#include "Natives.h"

#ifdef HAS_STATIC_TIER

#include "ZigGlobalObject.h"
#include "headers-handwritten.h"
#include "libusockets.h"
#include <JavaScriptCore/Protect.h>
#include <condition_variable>
#include <deque>
#include <list>
#include <poll.h>
#include <sys/epoll.h>
#include <sys/eventfd.h>
#include <sys/mman.h>
#include <sys/syscall.h>
#include <sys/uio.h>
#include <unicode/utf8.h>
#include <wtf/PageBlock.h>

extern "C" bool mi_on_thread_idle_start() noexcept;
extern "C" void mi_on_thread_idle_end() noexcept;
extern "C" void Bun__StaticCodec__freeSpare();
extern "C" void Bun__StaticTier__holdLoop(bool);
extern "C" void Bun__StaticTier__queueImmediates(bool endsTurn);
extern "C" void Bun__EventLoop__enter(Zig::GlobalObject*);
extern "C" void Bun__EventLoop__exit(Zig::GlobalObject*);
extern "C" bool Bun__hasJobsForCheckpoint(Zig::GlobalObject*);
extern "C" bool Bun__isNextTickQueueNew();
extern "C" void Bun__ageNextTickQueue();
extern "C" us_loop_t* uws_get_loop();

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
    RELEASE_ASSERT(number >> 8 < areas.size() && (number & 255) < areas[number >> 8]().size());
    return areas[number >> 8]()[number & 255].call(given);
}

void describe()
{
    for (unsigned area = 0; area < areas.size(); area++) {
        for (unsigned number = area << 8; auto& native : areas[area]())
            printf("native %s %u %s\n", native.name, number++, native.result);
    }
}

namespace Loop {

static int poller()
{
    static int fd = -1;
    return fd < 0 ? fd = epoll_create1(EPOLL_CLOEXEC) : fd;
}

// The descriptors that the last wait found, and that have not had their turn.
static std::array<epoll_event, 256> batch;
static std::span<epoll_event> unserved;

static int changeWatch(int fd, uint32_t before, uint32_t events)
{
    for (auto& found : unserved) {
        if (found.data.fd == fd)
            found.events &= events ? events | EPOLLERR | EPOLLHUP : 0;
    }
    epoll_event event { events, { .fd = fd } };
    int change = before ? EPOLL_CTL_MOD : EPOLL_CTL_ADD;
    return checked([&] { return epoll_ctl(poller(), events ? change : EPOLL_CTL_DEL, fd, &event); });
}

// As in Bun, all but the start of the room for input is given back a second after the last read that needed it.
constexpr size_t keptRoom = 32 << 10;
static MonotonicTime roomIsDue;
// Takes and returns how many milliseconds the loop may wait.
static int trimRoom(int timeout)
{
    int left = (roomIsDue - MonotonicTime::now()).milliseconds();
    if (left > 0)
        return std::min<unsigned>(timeout, left);
    auto rest = roomForInput().subspan(keptRoom);
    auto start = reinterpret_cast<uintptr_t>(rest.data());
    uintptr_t from = roundUpToMultipleOf(pageSize(), start), to = (start + rest.size()) & -pageSize();
    if (roomIsDue = {}; from < to)
        madvise(reinterpret_cast<void*>(from), to - from, MADV_DONTNEED);
    return timeout;
}

// A descriptor times 65536 plus its events, or -1.
static double nextEvent(int timeout, bool onlyOfBatch)
{
    while (!unserved.empty()) {
        // A callback may have made the event stale. One that has gained a hang-up or an error waits for the next batch.
        pollfd now { unserved[0].data.fd, static_cast<short>(unserved[0].events), 0 };
        unserved = unserved.subspan(1);
        if (now.events && poll(&now, 1, 0) == 1 && !(now.revents & ~now.events))
            return now.fd * 65536.0 + now.revents;
    }
    // As in Bun, whatever mask the process has inherited.
    sigset_t noSignals {};
    int count = onlyOfBatch ? 0 : epoll_pwait(poller(), batch.data(), batch.size(), roomIsDue && timeout ? trimRoom(timeout) : timeout, &noSignals);
    if (count <= 0)
        return -1;
    unserved = std::span(batch).subspan(1, count - 1);
    return batch[0].data.fd * 65536.0 + (batch[0].events & 65535);
}

static bool startThread(void* (*run)(void*))
{
    sigset_t all, old;
    pthread_t thread;
    sigfillset(&all);
    for (int fault : { SIGSEGV, SIGBUS, SIGILL, SIGFPE, SIGTRAP, SIGSYS })
        sigdelset(&all, fault);
    pthread_sigmask(SIG_SETMASK, &all, &old);
    bool hasStarted = !pthread_create(&thread, nullptr, run, nullptr) && !pthread_detach(thread);
    pthread_sigmask(SIG_SETMASK, &old, nullptr);
    return hasStarted;
}

struct Pool {
    static constexpr unsigned maxThreads = 16;
    std::mutex lock;
    // The last one gets the next job, so that few threads hold memory.
    std::vector<std::condition_variable*> sleepers;
    // Each has its id, the number of a function, and the arguments.
    std::list<std::vector<Argument>> waiting, running;
    // Those that wait for their turn to compute, and how many have it.
    std::list<std::vector<Argument>> deferred;
    unsigned computations = 0;
    std::deque<List> finished;
    unsigned threads = 0, idle = 0;
    int signal = -1;
};
static Pool& pool()
{
    static NeverDestroyed<Pool> pool;
    return pool;
}
static int jobSignal()
{
    return pool().signal < 0 ? pool().signal = eventfd(0, EFD_CLOEXEC | EFD_NONBLOCK | EFD_SEMAPHORE) : pool().signal;
}

// Later there may be no descriptors left.
void start() { poller(), jobSignal(); }

extern "C" unsigned Bun__StaticTier__threadCount();

// Only as many of these run at once as Bun's pool has threads, since one password takes 64 MB. They are not among the "maxThreads".
static bool isComputation(Arguments job)
{
#define X(area) area,
    enum class Area { STATIC_NATIVE_AREAS(X) };
#undef X
    auto area = static_cast<Area>(job[1].as<unsigned>() / 256);
    return area == Area::Crypto || area == Area::KeyObjects || area == Area::WebCrypto;
}

static void runNextJob(std::unique_lock<std::mutex>& locker)
{
    auto place = pool().waiting.begin();
    pool().running.splice(pool().running.end(), pool().waiting, place);
    auto& job = *place;
    locker.unlock();
    List result { job[0].number };
    result.push_back(call(job[1].as<unsigned>(), Arguments(job).subspan(2)));
    locker.lock();
    if (isComputation(job)) {
        // This thread goes on with the next.
        if (!pool().deferred.empty())
            pool().waiting.splice(pool().waiting.begin(), pool().deferred, pool().deferred.begin());
        else
            pool().computations--;
    }
    pool().running.erase(place);
    pool().finished.push_back(std::move(result));
    eventfd_write(pool().signal, 1);
}

static void* runJobs(void*)
{
    std::condition_variable hasWork;
    std::unique_lock locker(pool().lock);
    for (;; runNextJob(locker)) {
        pool().idle++;
        for (bool hasSpare = true; pool().waiting.empty();) {
            if (std::ranges::find(pool().sleepers, &hasWork) == pool().sleepers.end())
                pool().sleepers.push_back(&hasWork);
            // Or this thread would keep what its last job has freed.
            bool isParked = mi_on_thread_idle_start();
            // The steady clock would need a newer glibc.
            auto soon = std::chrono::system_clock::now() + std::chrono::milliseconds(200);
            bool isLate = hasSpare ? hasWork.wait_until(locker, soon) == std::cv_status::timeout : (hasWork.wait(locker), false);
            if (isParked)
                mi_on_thread_idle_end();
            if (isLate)
                Bun__StaticCodec__freeSpare(), hasSpare = false;
        }
        std::erase(pool().sleepers, &hasWork), pool().idle--;
    }
}

void eachTextOfJobs(const std::function<void(const void*)>& visit)
{
    std::unique_lock locker(pool().lock);
    for (auto* jobs : { &pool().waiting, &pool().running, &pool().deferred }) {
        for (auto& job : *jobs) {
            for (auto& argument : job)
                visit(argument.text.rawCharacters());
        }
    }
}

// The caller keeps the strings and the bytes alive.
static Value startJob(Arguments job)
{
    RELEASE_ASSERT(job.size() >= 2);
    std::unique_lock locker(pool().lock);
    if (isComputation(job)) {
        if (pool().computations >= Bun__StaticTier__threadCount()) {
            pool().deferred.emplace_back(job.begin(), job.end());
            return {};
        }
        pool().computations++;
    }
    pool().waiting.emplace_back(job.begin(), job.end());
    if (pool().waiting.size() > pool().idle && pool().threads < Pool::maxThreads + pool().computations)
        pool().threads += startThread(runJobs);
    if (!pool().threads)
        runNextJob(locker);
    if (auto* sleeper = pool().sleepers.empty() ? nullptr : pool().sleepers.back())
        pool().sleepers.pop_back(), locker.unlock(), sleeper->notify_one();
    return {};
}

static Value takeJob()
{
    std::unique_lock locker(pool().lock);
    if (eventfd_t count; eventfd_read(pool().signal, &count) || pool().finished.empty())
        return {};
    List result = std::move(pool().finished.front());
    pool().finished.pop_front();
    return result;
}

// What a pipe, a terminal or a socket has. That is empty at its end, and an errno on a failure.
static Value readSome(int fd, bool isShared)
{
    auto chunk = roomForInput();
    // Another process may have taken what was announced.
    iovec whole { chunk.data(), chunk.size() };
    int64_t count = isShared ? checked([&] { return syscall(SYS_preadv2, fd, &whole, 1, -1l, -1l, RWF_NOWAIT); }) : -ENOTSUP;
    if (count == -ENOTSUP || count == -ENOSYS || count == -EPERM || count == -EINVAL)
        count = checked([&] { return read(fd, chunk.data(), chunk.size()); });
    if (std::cmp_greater(count, keptRoom))
        roomIsDue = MonotonicTime::now() + 1_s;
    return count < 0 ? Value(count) : Value(Buffer(std::span<const uint8_t>(chunk.first(count))));
}
static int64_t writeSome(int fd, Bytes bytes, size_t from)
{
    return from > bytes.size() ? -EINVAL : checked([&] { return write(fd, bytes.data() + from, bytes.size() - from); });
}
static int closeDescriptor(int fd) { return close(fd) && errno != EINTR ? -errno : 0; }

std::span<const Native> all()
{
    static constexpr Native natives[] = { STATIC_NATIVE(changeWatch), STATIC_NATIVE(nextEvent), STATIC_NATIVE(jobSignal), STATIC_NATIVE(startJob),
        STATIC_NATIVE(takeJob), STATIC_NATIVE(readSome), STATIC_NATIVE(writeSome), STATIC_NATIVE(closeDescriptor) };
    return natives;
}

} // namespace Loop

namespace Guest {

enum class Turn {
    Events,
    Timeouts,
    Immediates,
    MoreImmediates,
};
// Added to one of those.
constexpr int IsIdle = 4;
static Zig::GlobalObject* realm;
static JSC::EncodedJSValue callback;
static thread_local bool isHere;
static double firstDue;
static bool isHeld, hasSources, isWatched, firesTimeouts, hasFailed, hasDueImmediates, isAmongJobs;

bool isIdle() { return !Bun__hasJobsForCheckpoint(realm) && !Bun__isNextTickQueueNew(); }

static bool drains;
bool isDraining() { return drains; }

void finishJobs()
{
    // The first tick of all does not wait for them.
    Bun__isNextTickQueueNew() ? Bun__ageNextTickQueue() : realm->vm().drainMicrotasks();
}

static void give(Turn turn, double detail = 0)
{
    auto encode = [](double n) { return JSC::JSValue::encode(JSC::jsNumber(n)); };
    Bun__EventLoop__enter(realm);
    Bun__EventLoop__runCallback2(realm, callback, JSC::JSValue::encode(JSC::jsUndefined()), encode(static_cast<int>(turn) + (isIdle() ? IsIdle : 0)), encode(detail));
    if (std::exchange(isAmongJobs, false))
        finishJobs();
    Bun__EventLoop__exit(realm);
}

void wakeAt(double due, unsigned news)
{
    firstDue = due, hasSources = news & ExpectsEvents, hasDueImmediates = news & HasDueImmediates;
    if (news & IsAmongJobs)
        isAmongJobs = true;
    drains = news & IsDraining;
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

void join(JSC::JSGlobalObject* global, JSC::JSValue takeTurn, bool polls)
{
    JSC::gcProtect(takeTurn);
    realm = defaultGlobalObject(global), callback = JSC::JSValue::encode(takeTurn), isHere = true;
    us_loop_set_guest(uws_get_loop(), [] { give(Turn::Events); }, beforeWait);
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
extern "C" bool Bun__StaticTier__hasWorkLeft() { return isHere && (hasSources || !std::isinf(firstDue)); }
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
// If the program does get to run, it names the next one.
extern "C" void Bun__StaticTier__fireTimeouts(uint64_t spare) { firstDue = INFINITY, give(Turn::Timeouts, spare / 1e6); }
// Returns whether there are more.
extern "C" bool Bun__StaticTier__runImmediates(bool isFirst, bool isAlive)
{
    hasDueImmediates = false;
    give(isFirst ? Turn::Immediates : Turn::MoreImmediates, isAlive);
    return hasDueImmediates;
}

} // namespace Guest

} // namespace Bun::StaticTier::Natives

#endif
