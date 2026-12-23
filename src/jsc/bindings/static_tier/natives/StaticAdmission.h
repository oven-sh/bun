// The part of StaticLoop.cpp that lets clients wait while memory is short. See "Little memory" in DESIGN.md.
// An event that is passed over comes again with the next wait. So nothing is kept about a socket, and none can be forgotten.
#pragma once

namespace Admission {

// How long a pause waits for memory to be freed. After that, the program gets another quarter of what is left.
constexpr Seconds patience = 400_ms;

// A pause begins when less than this is left. It is 0 if none would help.
static int64_t threshold;
static MonotonicTime pausedAt, reliefIsDue;
// For a while after a pause, only one client at a time may send much. Many halves of uploads would never free anything.
static MonotonicTime narrowUntil;
static struct {
    int fd;
    MonotonicTime since, heardAt;
} leader;
static bool hasRefused, hasAdmitted;
// Each event earns 1 KB, and each new low of the memory is paid for. While some is left, clients are not what fills it.
static int64_t credit, lowest;
static void charge(Memory::Level level)
{
    int64_t most = level.reserve / 4;
    credit = std::clamp<int64_t>(credit - std::max<int64_t>(lowest - level.left, 0), -(128 << 10), most);
    lowest = std::clamp(lowest, level.left - most, level.left);
}

// Of the memory or of the heap, whichever has less left.
static Memory::Level tightest()
{
    auto heap = Memory::runtime->levelOfHeap();
    return heap.left < Memory::level.left || !Memory::level.reserve ? heap : Memory::level;
}
static int64_t lastResort(Memory::Level level) { return std::min<int64_t>(level.reserve / 8, 32 << 20); }

NEVER_INLINE static bool isExempt(int fd, bool isListener)
{
    int value = 0;
    // Where TCP tries again, a Unix socket with a full queue refuses.
    if (socklen_t size = sizeof value; isListener)
        return !pausedAt || getsockopt(fd, SOL_SOCKET, SO_DOMAIN, &value, &size) || value == AF_UNIX;
    // The end of a connection frees memory.
    if (ioctl(fd, FIONREAD, &value) || !value)
        return true;
    if (pausedAt)
        return false;
    auto now = MonotonicTime::now();
    if (now > narrowUntil)
        return narrowUntil = {}, true;
    if (value < 32 << 10)
        return true;
    if (fd != leader.fd && (now > leader.heardAt + 2_ms || now > leader.since + 100_ms))
        leader = { fd, now, now };
    return fd == leader.fd && (leader.heardAt = now, true);
}
// Whether to read from a client now, or to accept one. It does not collect.
static bool admits(int fd, bool isListener)
{
    if (!pausedAt) {
        if (Memory::isStale())
            Memory::runtime->check();
        auto level = tightest();
        charge(level);
        threshold = std::min(level.reserve, std::max(threshold, level.left > 2 * lastResort(level) ? level.left / 2 : 0));
        if (threshold && level.left < threshold) [[unlikely]]
            pausedAt = MonotonicTime::now(), reliefIsDue = {};
        else if (!narrowUntil) [[likely]]
            return credit += 1024, true;
    }
    return isExempt(fd, isListener) ? (credit += 1024 * !pausedAt, hasAdmitted = true) : !(hasRefused = true);
}

NEVER_INLINE static void reviewPause()
{
    auto start = MonotonicTime::now();
    if (start < reliefIsDue)
        return;
    bool isNew = !reliefIsDue;
    Memory::runtime->relieve();
    auto now = MonotonicTime::now();
    auto level = tightest();
    if (int64_t lower = level.left / 4 * 3; lower < std::min(threshold, level.reserve)) {
        bool areLight = (charge(level), credit > 0);
        if (!areLight && (isNew || now < pausedAt + patience))
            return void(reliefIsDue = std::min(now + std::max(2 * (now - start), 10_ms), pausedAt + patience));
        threshold = lower;
        if (level.left < lastResort(level) / (areLight ? 4 : 1)) {
            // Far beyond the limit, that is evidently none.
            if (!areLight && level.isFatal && level.left > -level.reserve && Network::resetSomeClients())
                return threshold = lastResort(level), pausedAt = now, void(reliefIsDue = now + 10_ms);
            threshold = 0;
        }
    }
    // Garbage alone is no reason to take turns.
    if (!isNew || narrowUntil)
        narrowUntil = now + 1_s, leader.since = leader.heardAt = now;
    pausedAt = {};
}
// Between two batches of events. It may collect.
static void beforeWait()
{
    if (!hasRefused && !pausedAt) [[likely]]
        return;
    if (pausedAt)
        reviewPause();
    // The wait would return at once.
    if (bool wasBusy = std::exchange(hasAdmitted, false); std::exchange(hasRefused, false) && !wasBusy)
        usleep(pausedAt ? 500 : 100);
}

}
