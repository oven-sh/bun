// What threads keep in the arena: pipes as in src/jsc/webcore/message_pipe.rs, their messages, the blocks of shared buffers,
// and those who wait for Atomics.notify. JavaScript knows each by a handle, so a thread that ends can let go of them all.
#pragma once

#include "StaticArena.h"

namespace Bun::StaticTier::Natives::Threads {

struct End;

// As in runtime/system/mailbox.js.
enum class News : uint32_t {
    Messages,
    OtherClosed,
};

struct Thread {
    Thread *previous, *next;

    SharedLock lock;
    // How many threads are about to send it the signal.
    std::atomic<uint32_t> ringers;
    bool isRung;
    // A ring. Each is twice a handle, plus its news.
    uint32_t* notices;
    uint32_t capacity, firstNotice, noticeCount;

    // The rest is for StaticWorkers.h.
    Thread* parent;
    End* control;
    std::atomic<pid_t> pid;
    bool wasTried, wasSignalled, hasFinished, isGone;
};

// One of the following, with its kind in the lowest bits.
struct Held {
    enum Kind : uintptr_t {
        // In the table of handles, the rest is then the next free one.
        Nothing,
        Port,
        Block,
        Wait,
        Subscriber,
        // The end of a worker's control pipe, which outlives it.
        Control,
    };
    uintptr_t bits { 0 };

    Held() = default;
    Held(Kind kind, const void* item)
        : bits(kind | reinterpret_cast<uintptr_t>(item))
    {
    }
    Kind kind() const { return static_cast<Kind>(bits % 8); }
    template<typename T> T* as() const { return reinterpret_cast<T*>(bits - kind()); }
};

// Its attachments and its bytes follow it.
struct Envelope {
    Envelope* next;
    uint64_t size : 40, count : 24;

    std::span<Held> attachments() { return { reinterpret_cast<Held*>(this + 1), count }; }
    Bytes bytes() { return { reinterpret_cast<uint8_t*>(this + 1) + count * sizeof(Held), size }; }
};

struct Envelopes {
    Envelope *first { nullptr }, *last { nullptr };
    size_t count { 0 };

    void append(Envelopes others)
    {
        if (!others.first)
            return;
        (first ? last->next : first) = others.first;
        last = others.last, count += others.count;
    }
    void append(Envelope* envelope) { envelope->next = nullptr, append({ envelope, envelope, 1 }); }
    Envelope* take() { return first ? (count--, std::exchange(first, first->next)) : nullptr; }
};

// These two are as in runtime/system/mailbox.js.
enum class Delivery : uint8_t {
    CloseOnly,
    Idle,
    DrainScheduled,
    // A notice for every message.
    Each,
};
enum class Closed : uint8_t {
    No,
    Collected,
    ByRequest,
};

struct Pipe;
struct End {
    Pipe* pipe;
    Thread* owner;
    uint32_t handle;
    Delivery delivery;
    std::atomic<Closed> closed;
    Envelopes inbox;
    // For those of a backlog.
    Cutter cutter;
    // Whether the last message was at the start of a unit.
    bool isLastFirst;
    // These come first. Only the thread that has this end uses them, and needs no lock.
    Envelopes taken;

    End& other();
};

struct Pipe {
    SharedLock lock;
    // For that of a worker.
    std::atomic<bool> shouldStop;
    // As in runtime/system/workers.js.
    enum Ending : uint8_t {
        Exited,
        Stopped,
        FailedToStart,
        OutOfMemory,
    } ending;
    uint8_t exitCode;
    End ends[2];
};
inline End& End::other() { return pipe->ends[this == pipe->ends]; }

// A BroadcastChannel. Its name follows it.
struct Subscriber {
    Subscriber *previous, *next;
    Chain<Subscriber>* chain;
    End* end;
    size_t length;

    std::span<char16_t> name() { return { reinterpret_cast<char16_t*>(this + 1), length }; }
};

struct Waiter {
    Waiter *previous, *next;
    const uint8_t *block, *address;
    // Of Atomics.waitAsync.
    Thread* thread;
    uint32_t handle;
    std::atomic<bool> isNotified;
    std::atomic<uint32_t> wakes;
};

struct Shared {
    pid_t mainPid, zygotePid, firstParentPid;
    std::atomic<uint32_t> lastThreadId, workerCount;
    Thread main;
    Chain<Thread> workers;
    // Microseconds in user and in system mode: of the workers that are gone, and the most that a thread has been told of all.
    std::array<double, 2> pastTimes, toldTimes;
    std::atomic<bool> isEnding, isTrimDue;
    // As wait() gives it, for a worker that has crashed.
    std::optional<int> fatalStatus;
    Chain<Subscriber> subscribers[17];
    Chain<Waiter> waiters[61];
    Arena arena;
};
static_assert(offsetof(Shared, arena) < unitSize);

static Shared* shared;
static Thread* self;

// Memory

static void wakeZygote() { kill(shared->zygotePid, SIGCHLD); }

static void trimLater(bool isNeeded)
{
    if (isNeeded && !shared->isTrimDue.exchange(true))
        wakeZygote();
}

// The former are soon gone, and one of the latter would keep all of their unit.
static Cutter forEnvelopes[2], forOthers;

static void* tryAllocate(Cutter& cutter, size_t size)
{
    if (size > Cutter::largest)
        return shared->arena.newBlock(size, false);
    if (!cutter.hasRoomFor(size))
        trimLater(cutter.finish(shared->arena));
    return cutter.cut(shared->arena, size);
}

template<typename T> static T* make(size_t more = 0)
{
    void* room = tryAllocate(forOthers, sizeof(T) + more);
    RELEASE_ASSERT(room);
    return new (room) T {};
}

static void deallocate(const void* item) { trimLater(shared->arena.release(item, true)); }
static void holdBlock(const void* block) { shared->arena.unitOf(block).holders++; }
static void releaseBlock(const void* block) { shared->arena.release(block, false); }

// Notices

// No program can listen to these. The latter tells a worker to stop, and the main thread that the zygote is gone.
constexpr int bellSignal = 60, ownSignal = 61;

// An eventfd.
static int bell = -1;

static void hearBell(int, siginfo_t*, void*)
{
    int saved = errno;
    uint64_t one = 1;
    syscall(SYS_write, bell, &one, sizeof one);
    errno = saved;
}

// The thread that wakes up would find the locks taken.
static Thread* toRing;

static void ring()
{
    if (auto* thread = std::exchange(toRing, nullptr)) {
        kill(thread->pid, bellSignal);
        thread->ringers--;
    }
}

// Whether this thread has a notice from itself, which rings no bell.
static bool hasOwnNotice;

// The caller has the lock that keeps the thread from ending.
static void tell(Thread& to, uint32_t handle, News news)
{
    ring();
    Locked locked(to.lock);
    if (to.noticeCount == to.capacity) {
        uint32_t capacity = std::max(2 * to.capacity, 32u), *notices = make<uint32_t>((capacity - 1) * sizeof(uint32_t));
        for (uint32_t n = 0; n < to.noticeCount; n++)
            notices[n] = to.notices[(to.firstNotice + n) & (to.capacity - 1)];
        if (to.notices)
            deallocate(to.notices);
        to.notices = notices, to.capacity = capacity, to.firstNotice = 0;
    }
    to.notices[(to.firstNotice + to.noticeCount++) & (to.capacity - 1)] = 2 * handle + std::to_underlying(news);
    if (&to == self)
        hasOwnNotice = true;
    else if (!std::exchange(to.isRung, true))
        to.ringers++, toRing = &to;
}

// Nothing stops the thread meanwhile.
struct Busy {
    static inline std::atomic<unsigned> depth;
    static void count(int difference)
    {
        std::atomic_signal_fence(std::memory_order_seq_cst);
        depth.store(depth.load(std::memory_order_relaxed) + difference, std::memory_order_relaxed);
        std::atomic_signal_fence(std::memory_order_seq_cst);
    }
    Busy() { count(1); }
    ~Busy() { ring(), count(-1); }
};

// The descriptor that can be read when there are notices from other threads, or an errno.
static int noticeDescriptor()
{
    return bell < 0 ? bell = aboveStdio(checked([] { return eventfd(0, EFD_CLOEXEC | EFD_NONBLOCK); })) : bell;
}

// Returns how many words it has filled.
static unsigned takeNotices(Bytes room, bool hasRung)
{
    if (uint64_t count; hasRung)
        syscall(SYS_read, bell, &count, sizeof count);
    else if (!hasOwnNotice)
        return 0;
    Locked locked(self->lock);
    self->isRung &= !hasRung;
    unsigned count = std::min<size_t>(self->noticeCount, room.size() / sizeof(uint32_t));
    for (unsigned n = 0; n < count; n++)
        memcpy(&room[n * sizeof(uint32_t)], &self->notices[self->firstNotice++ & (self->capacity - 1)], sizeof(uint32_t));
    hasOwnNotice = self->noticeCount -= count;
    return count;
}

// Handles

// None has the number 0.
static Held* handles;
static uint32_t handleCount, firstFreeHandle;

static uint32_t newHandle(Held held)
{
    uint32_t n = firstFreeHandle;
    if (n)
        firstFreeHandle = handles[n].bits / 8;
    else if (std::has_single_bit(n = ++handleCount))
        handles = static_cast<Held*>(fastRealloc(handles, 2ul * n * sizeof(Held)));
    return handles[n] = held, n;
}

static Held heldBy(uint32_t handle) { return handle && handle <= handleCount && handles[handle].kind() ? handles[handle] : Held(); }

template<typename T> static T* find(uint32_t handle, Held::Kind kind) { return heldBy(handle).kind() == kind ? handles[handle].as<T>() : nullptr; }

static Held takeHandle(uint32_t handle)
{
    Held held = heldBy(handle);
    if (held.kind())
        handles[handle].bits = 8ul * std::exchange(firstFreeHandle, handle);
    return held;
}

static End* endOf(uint32_t handle)
{
    switch (Held held = heldBy(handle); held.kind()) {
    case Held::Port:
    case Held::Control:
        return held.as<End>();
    case Held::Subscriber:
        return held.as<Subscriber>()->end;
    default:
        return nullptr;
    }
}

// Pipes

static Pipe* newPipe()
{
    auto* pipe = make<Pipe>();
    return pipe->ends[0].pipe = pipe->ends[1].pipe = pipe;
}

// Returns the messages that it has not received.
static Envelopes closeOnly(End& end, Closed how)
{
    Envelopes left = std::exchange(end.taken, {});
    bool isLast;
    {
        Locked locked(end.pipe->lock);
        end.owner = nullptr, end.closed = how;
        left.append(std::exchange(end.inbox, {}));
        trimLater(end.cutter.finish(shared->arena));
        if (auto& other = end.other(); other.owner)
            tell(*other.owner, other.handle, News::OtherClosed);
        isLast = end.other().closed != Closed::No;
    }
    if (isLast)
        deallocate(end.pipe);
    return left;
}

static void discard(Envelopes all, Closed how = Closed::ByRequest)
{
    for (; auto* envelope = all.take(); how = Closed::ByRequest) {
        for (Held held : envelope->attachments()) {
            if (held.kind() == Held::Port)
                all.append(closeOnly(*held.as<End>(), how));
            else if (held.kind() == Held::Block)
                releaseBlock(held.as<void>());
        }
        deallocate(envelope);
    }
}

static void discard(Envelope* envelope, Closed how = Closed::ByRequest)
{
    if (Envelopes all; envelope)
        all.append(envelope), discard(all, how);
}

static List newPorts()
{
    auto* pipe = newPipe();
    return { newHandle({ Held::Port, &pipe->ends[0] }), newHandle({ Held::Port, &pipe->ends[1] }) };
}

static void scheduleDrain(End& end)
{
    if (!end.owner || (end.delivery != Delivery::Idle && end.delivery != Delivery::Each))
        return;
    if (end.delivery == Delivery::Idle)
        end.delivery = Delivery::DrainScheduled;
    tell(*end.owner, end.handle, News::Messages);
}

// From now on this thread gets notices for it.
static void listenToPort(uint32_t handle, Delivery delivery)
{
    auto* end = endOf(handle);
    if (!end)
        return;
    Locked locked(end->pipe->lock);
    if (end->owner && delivery != Delivery::Idle)
        return;
    if (!end->owner || end->delivery == Delivery::CloseOnly)
        end->owner = self, end->handle = handle, end->delivery = delivery;
    size_t count = end->taken.count + end->inbox.count;
    for (size_t n = delivery == Delivery::Each ? count : !!count; n--;)
        scheduleDrain(*end);
    if (end->other().closed != Closed::No)
        tell(*self, handle, News::OtherClosed);
}

static void endDrain(uint32_t handle)
{
    if (auto* end = endOf(handle)) {
        Locked locked(end->pipe->lock);
        if (end->delivery == Delivery::DrainScheduled)
            end->delivery = Delivery::Idle;
    }
}

// If there is none and that ends a drain, the next one brings a notice again.
static bool hasMessage(uint32_t handle, bool endsDrain)
{
    auto* end = endOf(handle);
    if (!end || end->taken.first)
        return end;
    Locked locked(end->pipe->lock);
    end->taken = std::exchange(end->inbox, {});
    trimLater(end->cutter.finish(shared->arena));
    if (!end->taken.first && endsDrain && end->delivery == Delivery::DrainScheduled)
        end->delivery = Delivery::Idle;
    return end->taken.first;
}

static double countMessages(uint32_t handle)
{
    auto* end = endOf(handle);
    if (!end)
        return 0;
    Locked locked(end->pipe->lock);
    return end->taken.count + end->inbox.count;
}

static unsigned howOtherIsClosed(uint32_t handle)
{
    auto* end = endOf(handle);
    return std::to_underlying(end ? end->other().closed.load() : Closed::ByRequest);
}

// Messages

// The one that is being written, and the one that is being read.
static Envelope *draft, *opened;

static Envelope* newEnvelope(size_t size, size_t count)
{
    auto* room = size < Arena::size && count < 1 << 24 ? tryAllocate(forEnvelopes[size > 512], sizeof(Envelope) + count * sizeof(Held) + size) : nullptr;
    if (!room)
        return nullptr;
    auto* envelope = new (room) Envelope { nullptr, size, count };
    std::ranges::fill(envelope->attachments(), Held());
    return envelope;
}

uint8_t* newDraft(size_t size, size_t attachmentCount)
{
    if (!shared)
        return nullptr;
    Busy busy;
    discard(draft);
    return (draft = newEnvelope(size, attachmentCount)) ? draft->bytes().data() : nullptr;
}

// A port leaves this thread.
static void attachToDraft(uint32_t n, uint32_t handle)
{
    if (!draft || n >= draft->count || draft->attachments()[n].kind())
        return;
    if (auto* end = find<End>(handle, Held::Port)) {
        Locked locked(end->pipe->lock);
        end->owner = nullptr;
        draft->attachments()[n] = takeHandle(handle);
    } else if (auto* block = find<void>(handle, Held::Block))
        holdBlock(block), draft->attachments()[n] = heldBy(handle);
}

static bool draftHasPortOf(uint32_t handle)
{
    auto* end = endOf(handle);
    return draft && end && std::ranges::any_of(draft->attachments(), [&](Held held) { return held.kind() == Held::Port && held.as<End>()->pipe == end->pipe; });
}

// Among messages for others, each one that waits would keep a unit of its own.
static Envelope* nextToBacklog(End& to, Envelope* envelope)
{
    if (to.inbox.count < 4)
        return envelope;
    auto* start = reinterpret_cast<uint8_t*>(envelope);
    size_t size = std::to_address(envelope->bytes().end()) - start;
    // The first of a unit may yet be followed by others.
    size_t gap = std::min<size_t>(start - std::to_address(to.inbox.last->bytes().end()), to.cutter.unit ? unitSize : reinterpret_cast<uintptr_t>(start) % unitSize);
    bool wasFirst = std::exchange(to.isLastFirst, !(reinterpret_cast<uintptr_t>(start) % unitSize));
    void* room = size <= unitSize / 8 && (gap > 8 * size || (wasFirst && to.isLastFirst)) ? tryAllocate(to.cutter, size) : nullptr;
    return room ? (memcpy(room, start, size), deallocate(envelope), static_cast<Envelope*>(room)) : envelope;
}

static bool deliver(End& to, Envelope* envelope)
{
    Locked locked(to.pipe->lock);
    return to.closed == Closed::No && (to.inbox.append(nextToBacklog(to, envelope)), scheduleDrain(to), true);
}

// Without a port, it is discarded. Returns whether this thread now has a notice from itself.
static bool sendDraft(uint32_t handle)
{
    auto* from = endOf(handle);
    if (auto* envelope = std::exchange(draft, nullptr); !envelope || !from || !deliver(from->other(), envelope))
        discard(envelope);
    return hasOwnNotice;
}

// The ports that nothing has taken from it are lost.
static void closeMessage() { closedMessages++, discard(std::exchange(opened, nullptr), Closed::Collected); }

// Returns the number of its attachments, or -1 if there is none.
static int openMessage(uint32_t handle, bool endsDrain)
{
    closeMessage();
    return hasMessage(handle, endsDrain) ? (opened = endOf(handle)->taken.take())->count : -1;
}

Bytes openedMessage() { return opened ? opened->bytes() : Bytes(); }

void finishReading()
{
    if (Busy busy; opened && !opened->count)
        closeMessage();
}

// Returns a handle, or 0.
static uint32_t takeAttachment(uint32_t n)
{
    Held held = opened && n < opened->count ? std::exchange(opened->attachments()[n], {}) : Held();
    return held.kind() ? newHandle(held) : 0;
}

// BroadcastChannel

static uint32_t subscribeToChannel(StringView name)
{
    auto* subscriber = make<Subscriber>(name.length() * sizeof(char16_t));
    subscriber->length = name.length();
    name.getCharacters(subscriber->name());
    subscriber->end = newPipe()->ends;
    subscriber->end->other().closed = Closed::ByRequest;
    uint32_t handle = newHandle({ Held::Subscriber, subscriber }), hash = 0;
    subscriber->end->owner = self, subscriber->end->handle = handle, subscriber->end->delivery = Delivery::Each;
    for (char16_t unit : subscriber->name())
        hash = 31 * hash + unit;
    subscriber->chain = &shared->subscribers[hash % std::size(shared->subscribers)];
    Locked locked(subscriber->chain->lock);
    return subscriber->chain->append(subscriber), handle;
}

// Its attachments can only be blocks.
static void broadcastDraft(uint32_t handle)
{
    if (auto* from = find<Subscriber>(handle, Held::Subscriber); from && draft) {
        Locked locked(from->chain->lock);
        for (auto* to = from->chain->first; to; to = to->next) {
            if (to == from || !std::ranges::equal(to->name(), from->name()))
                continue;
            auto* copy = newEnvelope(draft->size, draft->count);
            RELEASE_ASSERT(copy);
            memcpySpan(copy->bytes(), draft->bytes());
            for (size_t n = 0; n < draft->count; n++) {
                if (Held held = draft->attachments()[n]; held.kind() == Held::Block)
                    holdBlock(held.as<void>()), copy->attachments()[n] = held;
            }
            deliver(*to->end, copy);
        }
    }
    discard(std::exchange(draft, nullptr));
}

// Shared buffers

// Returns a handle, or 0.
static uint32_t newSharedBlock(size_t size)
{
    auto* block = shared->arena.newBlock(size, true);
    return block ? newHandle({ Held::Block, block }) : 0;
}

Bytes sharedBlock(uint32_t handle)
{
    auto* block = find<uint8_t>(handle, Held::Block);
    return { block, block ? shared->arena.unitOf(block).wanted * unitSize : 0 };
}

static size_t sizeOfSharedBlock(uint32_t handle) { return sharedBlock(handle).size(); }

// It is the same in all threads.
static uint32_t numberOfSharedBlock(uint32_t handle)
{
    auto* block = find<void>(handle, Held::Block);
    return block ? shared->arena.numberOf(block) : 0;
}

// Atomics

static Chain<Waiter>& waitersAt(const void* address) { return shared->waiters[reinterpret_cast<uintptr_t>(address) % std::size(shared->waiters)]; }

// Adds the waiter, unless the element is other than expected.
static bool beginWait(Waiter& waiter, uint32_t handle, size_t offset, Bytes expected)
{
    Bytes block = sharedBlock(handle);
    if ((expected.size() != 4 && expected.size() != 8) || offset >= block.size() || offset % expected.size())
        return false;
    waiter.block = block.data(), waiter.address = &block[offset];
    Locked locked(waitersAt(waiter.address).lock);
    // Either this sees the new value, or notifyWaiters sees that there is a waiter.
    waitersAt(waiter.address).append(&waiter), std::atomic_thread_fence(std::memory_order_seq_cst);
    uint64_t found = expected.size() == 4 ? __atomic_load_n(reinterpret_cast<const uint32_t*>(waiter.address), __ATOMIC_SEQ_CST) : __atomic_load_n(reinterpret_cast<const uint64_t*>(waiter.address), __ATOMIC_SEQ_CST);
    return !memcmp(&found, expected.data(), expected.size()) || (waitersAt(waiter.address).remove(&waiter), false);
}

// Returns whether it has been notified.
static bool endWait(Waiter& waiter)
{
    if (waiter.isNotified)
        return true;
    Locked locked(waitersAt(waiter.address).lock);
    return waiter.isNotified || (waitersAt(waiter.address).remove(&waiter), false);
}

// A worker that is told to stop does not go on waiting.
static std::atomic<bool> isStopping;
static Waiter* blockingWaiter;

// As "OUTCOMES" in sharedBuffers.js.
enum Outcome {
    NotEqual,
    TimedOut,
    Notified,
};

static int waitForNotify(uint32_t handle, size_t offset, Bytes expected, double milliseconds)
{
    auto& waiter = *(blockingWaiter = blockingWaiter ?: make<Waiter>());
    waiter.isNotified = false, waiter.wakes = 0;
    if (!beginWait(waiter, handle, offset, expected))
        return NotEqual;
    timespec deadline;
    clock_gettime(CLOCK_MONOTONIC, &deadline);
    // With a deadline, a signal ends the call.
    int64_t nanoseconds = deadline.tv_nsec + static_cast<int64_t>(std::min(milliseconds > 0 ? milliseconds : 0, 4e12) * 1e6);
    deadline.tv_sec += nanoseconds / 1'000'000'000, deadline.tv_nsec = nanoseconds % 1'000'000'000;
    while (milliseconds > 0 && !waiter.isNotified && !isStopping && !(futex(waiter.wakes, FUTEX_WAIT_BITSET, 0, &deadline) && errno == ETIMEDOUT)) {
    }
    return endWait(waiter) ? Notified : TimedOut;
}

// Returns a handle that gets a notice, or 0 if the element is other than expected.
static uint32_t listenForNotify(uint32_t handle, size_t offset, Bytes expected)
{
    auto* waiter = make<Waiter>();
    waiter->thread = self, waiter->handle = newHandle({ Held::Wait, waiter });
    if (beginWait(*waiter, handle, offset, expected))
        return holdBlock(waiter->block), waiter->handle;
    return takeHandle(waiter->handle), deallocate(waiter), 0;
}

static bool wasNotified(uint32_t handle)
{
    auto* waiter = find<Waiter>(handle, Held::Wait);
    return waiter && waiter->isNotified;
}

static double notifyWaiters(uint32_t handle, size_t offset, double most)
{
    Bytes block = sharedBlock(handle);
    if (offset >= block.size())
        return 0;
    std::atomic_thread_fence(std::memory_order_seq_cst);
    if (!__atomic_load_n(&waitersAt(&block[offset]).first, __ATOMIC_RELAXED))
        return 0;
    double count = 0;
    Vector<Waiter*, 16> blocked;
    {
        auto& waiters = waitersAt(&block[offset]);
        Locked locked(waiters.lock);
        for (Waiter *waiter = waiters.first, *next; waiter && count < most; waiter = next) {
            next = waiter->next;
            if (waiter->address != &block[offset])
                continue;
            waiters.remove(waiter), count++;
            // One that blocks may be gone as soon as it sees the mark.
            auto* thread = waiter->thread;
            waiter->wakes++, waiter->isNotified = true;
            thread ? tell(*thread, waiter->handle, News::Messages) : blocked.append(waiter);
        }
    }
    // Whatever has that place by now can bear to be woken for nothing.
    for (auto* waiter : blocked)
        futex(waiter->wakes, FUTEX_WAKE, 1);
    return count;
}

// Letting go

// For a waiter, it returns whether that has been notified.
static bool closeHandle(uint32_t handle, Closed how)
{
    switch (Held held = takeHandle(handle); held.kind()) {
    case Held::Port:
        discard(closeOnly(*held.as<End>(), how == Closed::Collected ? how : Closed::ByRequest));
        return false;
    case Held::Block:
        return releaseBlock(held.as<void>()), false;
    case Held::Wait: {
        auto* waiter = held.as<Waiter>();
        bool isNotified;
        {
            // Whoever has set the mark may not have told this thread yet.
            Locked locked(waitersAt(waiter->address).lock);
            if (!(isNotified = waiter->isNotified))
                waitersAt(waiter->address).remove(waiter);
        }
        return releaseBlock(waiter->block), deallocate(waiter), isNotified;
    }
    case Held::Subscriber: {
        auto* subscriber = held.as<Subscriber>();
        {
            Locked locked(subscriber->chain->lock);
            subscriber->chain->remove(subscriber);
        }
        discard(closeOnly(*subscriber->end, Closed::ByRequest));
        return deallocate(subscriber), false;
    }
    case Held::Control: {
        Locked locked(held.as<End>()->pipe->lock);
        return held.as<End>()->owner = nullptr, false;
    }
    case Held::Nothing:
        return false;
    }
}

static void closeEverything()
{
    Busy busy;
    discard(std::exchange(draft, nullptr)), closeMessage();
    for (uint32_t handle = 1; handle <= handleCount; handle++)
        closeHandle(handle, Closed::ByRequest);
    if (blockingWaiter)
        deallocate(std::exchange(blockingWaiter, nullptr));
    for (auto* cutter : { &forEnvelopes[0], &forEnvelopes[1], &forOthers })
        trimLater(cutter->finish(shared->arena));
}

} // namespace Bun::StaticTier::Natives::Threads
