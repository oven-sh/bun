// The memory that all threads of a program have in common. Each is a process, and finds it at the same address.
#pragma once

#include <linux/futex.h>
#include <sys/mman.h>
#include <sys/syscall.h>

namespace Bun::StaticTier::Natives::Threads {

static long futex(std::atomic<uint32_t>& word, int operation, uint32_t value, const timespec* deadline = nullptr)
{
    return syscall(SYS_futex, &word, operation, value, deadline, nullptr, FUTEX_BITSET_MATCH_ANY);
}

// No thread is stopped while it has one, and a crash ends them all.
struct SharedLock {
    enum : uint32_t {
        Free,
        Taken,
        Awaited,
    };
    std::atomic<uint32_t> word { Free };

    void lock()
    {
        for (int spins = 0; spins < 200; spins++) {
            if (uint32_t seen = Free; word.load(std::memory_order_relaxed) == Free && word.compare_exchange_weak(seen, Taken))
                return;
#if CPU(X86_64)
            __builtin_ia32_pause();
#else
            __builtin_arm_isb(15);
#endif
        }
        while (word.exchange(Awaited) != Free)
            futex(word, FUTEX_WAIT, Awaited);
    }
    void unlock()
    {
        if (word.exchange(Free) == Awaited)
            futex(word, FUTEX_WAKE, 1);
    }
};
using Locked = std::lock_guard<SharedLock>;

// Of items with "previous" and "next", in the order of their arrival.
template<typename T> struct Chain {
    SharedLock lock;
    T *first, *last;

    void append(T* item)
    {
        item->previous = last, item->next = nullptr;
        (last ? last->next : first) = item;
        last = item;
    }
    void remove(T* item)
    {
        (item->previous ? item->previous->next : first) = item->next;
        (item->next ? item->next->previous : last) = item->previous;
    }
};

// A block has a power of two of units. Only the pages that it uses take memory, so blocks are never split or joined.
struct Arena {
    static constexpr size_t size = 64ul << 30, unitCount = size / unitSize;
    static constexpr unsigned classCount = std::bit_width(unitCount);
    // What stays in memory however long nothing needs it.
    static constexpr size_t alwaysKept = 256 << 10;

    // The first of a block stands for the block.
    struct Unit {
        std::atomic<uint32_t> holders;
        uint32_t nextFree;
        // How many units its owner has asked for, and how many may be in memory.
        uint32_t wanted, touched;
    };
    struct Class {
        // The former are all zeros and take no memory.
        uint32_t firstClean, firstDirty, dirtyCount;
    };

    SharedLock lock;
    uint32_t usedUnits;
    std::atomic<uint32_t> dirtyUnits;
    Class classes[classCount];
    Unit units[unitCount];

    static unsigned classOf(size_t count) { return std::bit_width(count - 1); }
    // The header of the threads comes before this one, in the same unit.
    uint8_t* startOf(uint32_t n) { return reinterpret_cast<uint8_t*>(reinterpret_cast<uintptr_t>(this) & -unitSize) + n * unitSize; }
    uint32_t numberOf(const void* item) { return (static_cast<const uint8_t*>(item) - startOf(0)) / unitSize; }
    Unit& unitOf(const void* item) { return units[numberOf(item)]; }

    // It has one holder. Null if there is no room.
    uint8_t* newBlock(size_t bytes, bool isZeroed)
    {
        if (bytes > size / 4)
            return nullptr;
        uint32_t count = std::max<size_t>((bytes + unitSize - 1) / unitSize, 1), n;
        Locked locked(lock);
        usedUnits = std::max<uint32_t>(usedUnits, sizeof(Arena) / unitSize + 2);
        if (auto& free = classes[classOf(count)]; free.firstDirty && !isZeroed) {
            free.firstDirty = units[n = free.firstDirty].nextFree;
            free.dirtyCount--, dirtyUnits -= units[n].touched;
        } else if (free.firstClean)
            free.firstClean = units[n = free.firstClean].nextFree;
        else if (std::bit_ceil(count) <= unitCount - usedUnits)
            n = std::exchange(usedUnits, usedUnits + std::bit_ceil(count));
        else
            return nullptr;
        units[n].holders = 1, units[n].wanted = count, units[n].touched = std::max(units[n].touched, count);
        return startOf(n);
    }

    void clean(uint32_t n)
    {
        if (madvise(startOf(n), units[n].touched * unitSize, MADV_REMOVE))
            memset(startOf(n), 0, units[n].touched * unitSize);
        units[n].touched = 0;
        Locked locked(lock);
        units[n].nextFree = std::exchange(classes[classOf(units[n].wanted)].firstClean, n);
    }

    // Returns whether there is now so much in memory for nothing that "trim" should be called some time.
    bool release(const void* item, bool mayKeep, uint32_t count = 1)
    {
        uint32_t n = numberOf(item);
        if ((units[n].holders -= count))
            return false;
        if (mayKeep) {
            // A fresh page costs the sender and the receiver a fault each, which takes much longer than the copy.
            Locked locked(lock);
            if (auto& free = classes[classOf(units[n].wanted)]; free.dirtyCount < std::max(4u, 64 / units[n].wanted)) {
                free.dirtyCount++;
                units[n].nextFree = std::exchange(free.firstDirty, n);
                bool wasWasteful = isWasteful();
                dirtyUnits += units[n].touched;
                return isWasteful() && !wasWasteful;
            }
        }
        return clean(n), false;
    }

    bool isWasteful() { return dirtyUnits * unitSize > alwaysKept; }

    void trim()
    {
        auto take = [&](Class& free) {
            Locked locked(lock);
            uint32_t n = isWasteful() ? free.firstDirty : 0;
            if (n)
                free.firstDirty = units[n].nextFree, free.dirtyCount--, dirtyUnits -= units[n].touched;
            return n;
        };
        for (unsigned k = classCount; k--;) {
            while (uint32_t n = take(classes[k]))
                clean(n);
        }
    }
};

// A thread cuts small items from one unit after another. Each item is a holder of its unit.
struct Cutter {
    static constexpr size_t largest = unitSize / 2, alignment = 16;
    // The unit starts with so many holders, so that cutting does not write to what other threads write to.
    static constexpr uint32_t most = unitSize;
    uint8_t* unit;
    uint32_t used, count;

    bool finish(Arena& arena) { return unit && arena.release(std::exchange(unit, nullptr), true, most - count); }
    bool hasRoomFor(size_t bytes) { return unit && bytes <= unitSize - used; }

    // After "finish", unless it has room.
    void* cut(Arena& arena, size_t bytes)
    {
        if (!unit) {
            if (!(unit = arena.newBlock(unitSize, false)))
                return nullptr;
            arena.unitOf(unit).holders = most, used = count = 0;
        }
        count++;
        return unit + std::exchange(used, used + roundUpToMultipleOf<alignment>(bytes));
    }
};

} // namespace Bun::StaticTier::Natives::Threads
