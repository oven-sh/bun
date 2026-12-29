/*
 * Copyright (C) 2012-2021, 2026 Apple Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *    notice, this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS ``AS IS''
 * AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
 * THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS
 * BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
 * CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
 * SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
 * INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
 * CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
 * ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
 * THE POSSIBILITY OF SUCH DAMAGE.
 */

#pragma once

#include "CellContainer.h"
#include "WeakImpl.h"
#include <JavaScriptCore/WeakHandleOwner.h>
#include <wtf/Atomics.h>
#include <wtf/DoublyLinkedList.h>
#include <wtf/FastMalloc.h>
#include <wtf/Lock.h>
#include <wtf/Locker.h>
#include <wtf/MathExtras.h>
#include <wtf/StdLibExtras.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

class AbstractSlotVisitor;
class Heap;
class SlotVisitor;

DECLARE_ALLOCATOR_WITH_HEAP_IDENTIFIER(WeakBlock);

enum class IsConcurrent : bool { No, Yes };

// Proxy capabilities for Heap::weakBlockLock(), since Heap is incomplete in this header.
class WTF_CAPABILITY("weak block lock") WeakBlockLock { };

// Holds the WeakImpl slots for the Weak<> handles pointing at one CellContainer's cells. The block
// is blockSize-aligned, so masking a slot address yields its block, which is what lets a Weak<>
// return its slot in constant time without knowing anything about its WeakSet.
//
// Only the mutator allocates slots. It's valid to sweep/finalize on a background thread as long as
// that finalizer clears other WeakImpls only with clearConcurrently(). The conductor and the marking
// helpers may also clear() while the world is stopped after marking ends; see assertCanClear().
class WeakBlock : public DoublyLinkedListNode<WeakBlock> {
public:
    friend class WTF::DoublyLinkedListNode<WeakBlock>;
    static constexpr size_t blockSize = 1024; // 1/16 of MarkedBlock size

    // A block is on exactly one list, and which one follows from this.
    enum class Ownership : uint8_t {
        Attached, // a WeakSet's m_blocks
        Detached, // Heap::m_detachedWeakBlocks: nothing live points out, some Weak<> still point in
        Pooled, // Heap::m_pooledWeakBlocks: no allocated slots, waiting to be handed to a WeakSet
    };

    static WeakBlock* create(Heap&, CellContainer);
    static void destroy(Heap&, WeakBlock*);

    static WeakBlock* blockFor(WeakImpl*);

    JSC::Heap& heap() const { return m_heap; }
    Lock& weakBlockLock() const WTF_RETURNS_CAPABILITY(m_weakBlockLock);
    // Markers only read the block, so this asserts the weak block lock as held shared.
    void assertIsMarkerWithWorldStopped() const WTF_ASSERTS_ACQUIRED_SHARED_CAPABILITY(m_weakBlockLock);

    bool isEmpty() const { return m_freeList.load<MemoryOrder::Relaxed>() == allWeakAtomsMask(); }
    bool hasLiveHandles(Locker<Lock>& locker) const { locker.assertIsHolding(weakBlockLock()); return hasLiveHandles(); }
    bool hasLiveHandles() const WTF_REQUIRES_SHARED_CAPABILITY(m_weakBlockLock) { return liveAtoms(); }
    bool hasOnlyFinalizedHandles(Locker<Lock>& locker) { locker.assertIsHolding(weakBlockLock()); return hasOnlyFinalizedHandles(); }
    bool hasOnlyFinalizedHandles() WTF_REQUIRES_CAPABILITY(m_weakBlockLock);
    bool hasFreeCell() const { return !!m_freeList.load<MemoryOrder::Relaxed>(); }

    void sweep();

    JS_EXPORT_PRIVATE void visit(AbstractSlotVisitor&);
    JS_EXPORT_PRIVATE void visit(SlotVisitor&);

    void reap(Locker<Lock>&);

    void reapAllLiveHandles(Locker<Lock>&);

#if ASAN_ENABLED
    void unpoisonCellsAwaitingFinalizers();
#endif

    static constexpr size_t weakImplCount() { return weakAtomsPerBlock - firstPayloadRegionWeakAtom(); }
    static constexpr size_t weakAtomsPerBlock = blockSize / sizeof(WeakImpl);

private:
    friend class Heap;
    friend class WeakImpl;
    friend class WeakSet;

    JS_EXPORT_PRIVATE void didBecomeEmpty();
    void didBecomeEmpty(Locker<Lock>&, IsConcurrent);

    void reattach(Locker<Lock>&, CellContainer);
    void setDetached(Locker<Lock>&);
    void setPooled(Locker<Lock>&);

    template<typename Visitor> void visitImpl(Visitor&);

    static WeakBlock* blockContaining(const void*);

    template<typename ContainerType, typename Visitor>
    void specializedVisit(ContainerType&, Visitor&);

    WeakBlock(Heap&, CellContainer);
    WeakImpl* weakAtoms() { return reinterpret_cast_ptr<WeakImpl*>(this); }
    WeakImpl* weakImpls() { return weakAtoms() + firstPayloadRegionWeakAtom(); }

    static constexpr size_t firstPayloadRegionWeakAtom() { return (sizeof(WeakBlock) + sizeof(WeakImpl) - 1) / sizeof(WeakImpl); }
    static constexpr uint64_t allWeakAtomsMask();
    static constexpr uint64_t bitFor(size_t weakAtom) { ASSERT(weakAtom < weakAtomsPerBlock); return 1ull << weakAtom; }
    size_t weakAtomNumber(WeakImpl* weakImpl) { return weakImpl - weakAtoms(); }
    WeakImpl* takeFreeCell();
    bool addFreeCell(WeakImpl*, WeakImpl::State previousState);
    void deallocate(WeakImpl*, WeakImpl::State previousState);

    uint64_t liveAtoms() const WTF_REQUIRES_SHARED_CAPABILITY(m_weakBlockLock) { return ~m_freeList.load<MemoryOrder::Relaxed>() & ~m_reapedAtoms.load<MemoryOrder::Relaxed>() & allWeakAtomsMask(); }
    uint64_t reapedAtoms() const { return m_reapedAtoms.load<MemoryOrder::Relaxed>() & allWeakAtomsMask(); }
    template<typename Func> static void forEachAtom(uint64_t atoms, NOESCAPE const Func& func) { WTF::forEachSetBit(singleElementSpan(std::as_const(atoms)), func); }

    Ownership ownership() const WTF_REQUIRES_CAPABILITY(m_weakBlockLock);
    void setOwnership(Locker<Lock>&, Ownership) WTF_REQUIRES_CAPABILITY(m_weakBlockLock);
    bool isIterationTarget() const { return (m_reapedAtoms.load<MemoryOrder::Relaxed>() & ownershipMask) == iterationTargetBits; }
    void setIterationTarget(Locker<Lock>&, bool);

#if ASSERT_ENABLED
    void assertAtomStatesAreConsistent(bool blockIsVisibleToOtherThreads = true) WTF_REQUIRES_CAPABILITY(m_weakBlockLock);
    JS_EXPORT_PRIVATE void assertCanClear() const;
#else
    void assertAtomStatesAreConsistent(bool = true) WTF_REQUIRES_CAPABILITY(m_weakBlockLock) { }
    ALWAYS_INLINE void assertCanClear() const { }
#endif

    // The header's weak atoms are never allocated, so their bits in m_reapedAtoms hold the Ownership.
    // Only an Attached block can be the iteration target, which is the one value Ownership leaves free.
    static constexpr uint64_t ownershipMask = 0b11;
    static constexpr uint64_t iterationTargetBits = 0b11;

    // Bit i of each word describes the ith weak atom:
    //
    //   ┌─────────────┬────────────┬───────────────┐
    //   │ Slot state  │ m_freeList │ m_reapedAtoms │
    //   ├─────────────┼────────────┼───────────────┤
    //   │ Live        │ 0          │ 0             │
    //   ├─────────────┼────────────┼───────────────┤
    //   │ Dead        │ 0          │ 1             │
    //   ├─────────────┼────────────┼───────────────┤
    //   │ Finalized   │ 0          │ 1             │
    //   ├─────────────┼────────────┼───────────────┤
    //   │ Deallocated │ 1          │ 0             │
    //   └─────────────┴────────────┴───────────────┘
    //
    // Freeing a reaped atom clears its reaped bit before setting its free bit, so it can look Live in
    // between. The Ownership and the iteration target change only under the Heap's weakBlockLock().
    NO_UNIQUE_ADDRESS WeakBlockLock m_weakBlockLock;
    Atomic<uint64_t> m_freeList;
    Atomic<uint64_t> m_reapedAtoms { 0 };
    CellContainer m_container;
    WeakBlock* m_prev;
    WeakBlock* m_next;
    JSC::Heap& m_heap;
};

inline WeakBlock* WeakBlock::blockContaining(const void* address)
{
    return std::bit_cast<WeakBlock*>(roundDownToMultipleOf<blockSize>(std::bit_cast<uintptr_t>(address)));
}

inline constexpr uint64_t WeakBlock::allWeakAtomsMask()
{
    constexpr uint64_t weakAtoms = std::numeric_limits<uint64_t>::max() >> (std::numeric_limits<uint64_t>::digits - weakAtomsPerBlock);
    constexpr uint64_t header = bitFor(firstPayloadRegionWeakAtom()) - 1;
    constexpr uint64_t mask = weakAtoms & ~header;
    static_assert(std::popcount(mask) == weakImplCount());
    static_assert(!(mask & ownershipMask));
    return mask;
}

// A member added to WeakBlock costs a WeakImpl slot in every block in the VM.
static_assert(sizeof(WeakBlock) <= 2 * sizeof(WeakImpl), "The payload must not lose a slot.");
static_assert(sizeof(WeakBlock) > sizeof(WeakImpl), "The Ownership needs both header atoms' bits.");

inline WeakBlock* WeakBlock::blockFor(WeakImpl* weakImpl)
{
    WeakBlock* block = blockContaining(weakImpl);
    ASSERT(weakImpl >= block->weakImpls() && weakImpl < block->weakImpls() + weakImplCount());
    return block;
}

inline bool WeakBlock::hasOnlyFinalizedHandles()
{
    if (isEmpty() || liveAtoms())
        return false;
    bool hasDeadHandle = false;
    forEachAtom(reapedAtoms(), [&](size_t weakAtom) {
        if (weakAtoms()[weakAtom].state() != WeakImpl::Dead)
            return IterationStatus::Continue;
        hasDeadHandle = true;
        return IterationStatus::Done;
    });
    return !hasDeadHandle;
}

inline WeakImpl* WeakBlock::takeFreeCell()
{
    uint64_t freeList = m_freeList.load<MemoryOrder::Relaxed>();
    if (!freeList)
        return nullptr;
    size_t weakAtom = ctz(freeList);
    // Only the mutator clears bits, so the bit chosen from the relaxed load is still set.
    uint64_t oldFreeList = m_freeList.exchangeAnd<MemoryOrder::Acquire>(~bitFor(weakAtom));
    ASSERT_UNUSED(oldFreeList, oldFreeList & bitFor(weakAtom));
    ASSERT(!(m_reapedAtoms.load<MemoryOrder::Relaxed>() & bitFor(weakAtom)));
    return weakAtoms() + weakAtom;
}

inline bool WeakBlock::addFreeCell(WeakImpl* weakImpl, WeakImpl::State previousState)
{
    ASSERT(weakImpl->state() == WeakImpl::Deallocated);
    ASSERT(blockFor(weakImpl) == this);
    ASSERT(previousState != WeakImpl::Deallocated);
    uint64_t bit = bitFor(weakAtomNumber(weakImpl));
    if (previousState != WeakImpl::Live) {
        uint64_t oldReapedAtoms = m_reapedAtoms.exchangeAnd<MemoryOrder::Relaxed>(~bit);
        RELEASE_ASSERT(oldReapedAtoms & bit);
    }
    uint64_t oldFreeList = m_freeList.exchangeOr<MemoryOrder::Release>(bit);
    RELEASE_ASSERT(!(oldFreeList & bit));
    return (oldFreeList | bit) == allWeakAtomsMask();
}

inline void WeakBlock::deallocate(WeakImpl* weakImpl, WeakImpl::State previousState)
{
    if (addFreeCell(weakImpl, previousState)) [[unlikely]]
        didBecomeEmpty();
}

inline WeakBlock::Ownership WeakBlock::ownership() const
{
    uint64_t bits = m_reapedAtoms.load<MemoryOrder::Relaxed>() & ownershipMask;
    if (bits == iterationTargetBits)
        return Ownership::Attached;
    return static_cast<Ownership>(bits);
}

inline void WeakBlock::setOwnership(Locker<Lock>&, Ownership ownership)
{
    ASSERT(!isIterationTarget());
    m_reapedAtoms.transaction<MemoryOrder::Relaxed>([&](uint64_t& reapedAtoms) {
        reapedAtoms = (reapedAtoms & ~ownershipMask) | static_cast<uint64_t>(ownership);
        return true;
    });
}

inline void WeakBlock::setIterationTarget(Locker<Lock>& locker, bool isIterationTarget)
{
    locker.assertIsHolding(weakBlockLock());
    if (isIterationTarget) {
        ASSERT(ownership() == Ownership::Attached && !this->isIterationTarget());
        m_reapedAtoms.exchangeOr<MemoryOrder::Relaxed>(iterationTargetBits);
    } else {
        ASSERT(this->isIterationTarget());
        m_reapedAtoms.exchangeAnd<MemoryOrder::Relaxed>(~ownershipMask);
    }
}

inline void WeakBlock::reattach(Locker<Lock>& locker, CellContainer container)
{
    locker.assertIsHolding(weakBlockLock());
    ASSERT(ownership() == Ownership::Pooled);
    ASSERT(isEmpty());
    constexpr bool blockIsVisibleToOtherThreads = false;
    assertAtomStatesAreConsistent(blockIsVisibleToOtherThreads);
    m_container = container;
    setOwnership(locker, Ownership::Attached);
}

inline void WeakBlock::setDetached(Locker<Lock>& locker)
{
    locker.assertIsHolding(weakBlockLock());
    ASSERT(ownership() == Ownership::Attached);
    ASSERT(!isIterationTarget());
    m_container = CellContainer();
    setOwnership(locker, Ownership::Detached);
}

inline void WeakBlock::setPooled(Locker<Lock>& locker)
{
    locker.assertIsHolding(weakBlockLock());
    ASSERT(isEmpty());
    ASSERT(!isIterationTarget());
    m_container = CellContainer();
    setOwnership(locker, Ownership::Pooled);
}

// Only a Dead slot can race with trySetFinalized(). A next occupant cannot overwrite this slot
// before trySetFinalized() has read it, because trySetFinalized() reads before its Release and
// addFreeCell()'s Release / takeFreeCell()'s Acquire keep this state read before the slot is reused.
inline WeakImpl::State WeakImpl::setDeallocated()
{
    State previousState = state();
    ASSERT(previousState != Deallocated);
    // FIXME: It might be faster to just always exchange here, at least on ARM64.
    if (previousState == Dead)
        return stateOf(m_weakHandleOwner.exchange<MemoryOrder::Relaxed>(Deallocated));
    m_weakHandleOwner.store<MemoryOrder::Relaxed>(Deallocated);
    return previousState;
}

SUPPRESS_NODELETE inline void WeakImpl::clear()
{
    WeakBlock* block = WeakBlock::blockFor(this);
    block->assertCanClear();
    State previousState = setDeallocated();
    block->deallocate(this, previousState);
}

} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
