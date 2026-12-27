// The part of StaticLoop.cpp that frees the garbage of a server between its events, where both heaps can be collected together.
// Memory never decides who is served. A client that waited would come back along with others, and they would take more than they do in Bun.
#pragma once

namespace Relief {

// Of the memory or of the heap, whichever has less left.
static Memory::Level tightest()
{
    auto heap = Memory::runtime->levelOfHeap();
    return heap.left < Memory::level.left || !Memory::level.reserve ? heap : Memory::level;
}

// The second is since the last long turn.
static bool isServer, hasHadEvent;
// Its buffer must not be in a frame that collects: old words would show through it.
NEVER_INLINE static bool hasBeenLarge() { return Memory::Report("/proc/self/status").number("\nVmHWM:\t") << 10 > Memory::limit.bytes / 2; }
// One call of a parser may take most of the memory, and nothing is collected meanwhile. So what such a turn has left must be gone before the next.
// If timers have yet to run in this turn, it is too soon to try again.
static void reviewTurn(bool hasEnded)
{
    static uint64_t endedAt, relievedAt, retries, looks;
    // The first follows the memory down at once, but up only by a quarter with each burst: what was there before may have been its input.
    static int64_t goal, retryAbove;
    uint64_t now = us_internal_coarse_ms();
    auto& level = Memory::level;
    auto& rise = Memory::rise;
    // A huge cell may be filled before the level is stale. The next request would collect below the frames of the server, where any number may point into it.
    bool wasLong = now - std::exchange(endedAt, now) >= 24 || rise.tookHalf;
    if ((looks ? looks-- : wasLong && std::exchange(hasHadEvent, false) && Memory::isStale()) || rise.tookHalf)
        Memory::runtime->check();
    // Not the difference to the last turn. An ordinary collection may have freed the input already.
    int64_t kept = std::min(rise.bytes, level.own - goal);
    bool isBurst = wasLong && kept > Memory::limit.bytes / 16 && level.room() > 0 && (kept > level.room() / 3 || (level.left > 0 && hasBeenLarge()));
    // It may still be in use for the answer.
    if (isBurst || (retries && level.own >= goal && (level.own > retryAbove || (retries > 2 && hasEnded && now >= relievedAt + 8)))) [[unlikely]] {
        if (isBurst)
            goal += (level.own - goal) / 4;
        Memory::runtime->relieve();
        endedAt = relievedAt = us_internal_coarse_ms();
        // To fill a megabyte takes about a millisecond.
        bool wasCheap = static_cast<int64_t>(endedAt - now) < 64 + (kept >> 23);
        retries = isBurst ? (wasCheap ? 4 : 1) : retries - 1;
        retryAbove = level.own + Memory::limit.bytes / 128, looks = retries ? 1000 : 0;
    }
    if (level.own < goal)
        goal = level.own, retries = looks = 0;
    rise = { level.own };
}

// It collects when less than this is left. That is 0 if it would not help.
static int64_t threshold;
// Collecting a large heap takes memory.
static int64_t lastResort(Memory::Level level) { return std::min<int64_t>(level.reserve / 8, 32 << 20); }

// Before a client is read or accepted. This does not collect.
ALWAYS_INLINE static bool isDue()
{
    isServer = hasHadEvent = true;
    if (Memory::isStale())
        Memory::runtime->check();
    auto level = tightest();
    threshold = std::min(level.reserve, std::max(threshold, level.left > 2 * lastResort(level) ? level.left / 2 : 0));
    return threshold && level.left < threshold;
}
NEVER_INLINE static void collect()
{
    if (getenv("BUN_STATIC_STATS"))
        fputs("memory is short\n", stderr);
    Memory::runtime->relieve();
    // If that was in vain, the program gets another quarter of what is left.
    auto level = tightest();
    threshold = level.left < lastResort(level) / 4 ? 0 : std::min(threshold, level.left / 4 * 3);
}

}
