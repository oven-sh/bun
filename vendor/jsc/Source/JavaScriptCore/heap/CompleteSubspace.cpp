/*
 * Copyright (C) 2017-2024 Apple Inc. All rights reserved.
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
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. ``AS IS'' AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL APPLE INC. OR
 * CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 * EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
 * PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
 * PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
 * OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE. 
 */

#include "config.h"
#include "CompleteSubspace.h"

#include "AllocatorInlines.h"
#include "JSCellInlines.h"
#include "LocalAllocatorInlines.h"
#include "MarkedBlockCage.h"
#include "MarkedSpaceInlines.h"
#include "ResourceExhaustion.h"
#include "SubspaceInlines.h"
#include <wtf/RAMSize.h>

namespace JSC {

CompleteSubspace::CompleteSubspace(ASCIICString name, JSC::Heap& heap, const HeapCellType& heapCellType, AlignedMemoryAllocator* alignedMemoryAllocator)
    : Subspace(SubspaceKind::CompleteSubspace, WTF::move(name), heap)
{
    initialize(heapCellType, alignedMemoryAllocator);
}

CompleteSubspace::~CompleteSubspace() = default;

Allocator CompleteSubspace::allocatorForNonInline(size_t size, AllocatorForMode mode)
{
    return allocatorFor(size, mode);
}

Allocator CompleteSubspace::allocatorForSlow(size_t size)
{
    size_t index = MarkedSpace::sizeClassToIndex(size);
    size_t sizeClass = MarkedSpace::s_sizeClassForSizeStep[index];
    if (!sizeClass)
        return Allocator();
    
    // This is written in such a way that it's OK for the JIT threads to end up here if they want
    // to generate code that uses some allocator that hadn't been used yet. Note that a possibly-
    // just-as-good solution would be to return null if we're in the JIT since the JIT treats null
    // allocator as "please always take the slow path". But, that could lead to performance
    // surprises and the algorithm here is pretty easy. Only this code has to hold the lock, to
    // prevent simultaneously BlockDirectory creations from multiple threads. Readers that do not take
    // the lock, such as allocatorFor() on JIT threads and "forEachAllocator" traversals, must only see
    // this allocator after it is fully initialized.
    Locker locker { m_space.directoryLock() };
    if (Allocator allocator = m_allocatorForSizeStep[index])
        return allocator;

    if (false)
        dataLog("Creating BlockDirectory/LocalAllocator for ", name(), ", ", attributes(), ", ", sizeClass, ".\n");
    
    std::unique_ptr<BlockDirectory> uniqueDirectory = makeUnique<BlockDirectory>(sizeClass);
    BlockDirectory* directory = uniqueDirectory.get();
    m_directories.append(WTF::move(uniqueDirectory));
    
    directory->setSubspace(this);
    directory->setNextDirectoryInSubspace(m_firstDirectory);
    
    std::unique_ptr<LocalAllocator> uniqueLocalAllocator =
        makeUnique<LocalAllocator>(directory);
    LocalAllocator* localAllocator = uniqueLocalAllocator.get();
    m_localAllocators.append(WTF::move(uniqueLocalAllocator));
    
    Allocator allocator(localAllocator);

    m_space.addBlockDirectory(locker, directory); // Fences before it links.
    m_firstDirectory = directory;
    WTF::storeStoreFence();

    index = MarkedSpace::sizeClassToIndex(sizeClass);
    for (;;) {
        if (MarkedSpace::s_sizeClassForSizeStep[index] != sizeClass)
            break;

        m_allocatorForSizeStep[index] = allocator;
        
        if (!index--)
            break;
    }
    
    return allocator;
}

#if USE(BUN_JSC_ADDITIONS)
static size_t sizeOfLargerCells(size_t cellSize)
{
    constexpr size_t largest = 2 * KB;
    static_assert(largest <= MarkedSpace::largeCutoff);
    if (cellSize > largest)
        return 0;
    auto sizeClassFor = [](size_t size) -> size_t {
        return MarkedSpace::s_sizeClassForSizeStep[MarkedSpace::sizeClassToIndex(size)];
    };
    size_t power = roundUpToPowerOfTwo(cellSize);
    if (sizeClassFor(power) == cellSize || sizeClassFor(power / 2) == cellSize)
        return 0;
    return sizeClassFor(power);
}

void* CompleteSubspace::tryAllocateInLargerCell(JSC::Heap& heap, BlockDirectory& directory, GCDeferralContext* deferralContext)
{
    constexpr unsigned maxNumberOfLargerCells = 16;
    constexpr unsigned maxBytesInLargerCells = 4 * KB;
    if (directory.m_numberOfLargerCells >= maxNumberOfLargerCells || (directory.m_numberOfLargerCells + 1) * directory.m_cellSize > maxBytesInLargerCells)
        return nullptr;
    size_t size = sizeOfLargerCells(directory.m_cellSize);
    if (!size)
        return nullptr;
    void* result = allocatorFor(size, AllocatorForMode::EnsureAllocator).allocate(heap, size, deferralContext, AllocationFailureMode::ReturnNull);
    if (result)
        ++directory.m_numberOfLargerCells;
    return result;
}
#endif

void* CompleteSubspace::allocateSlow(VM& vm, size_t size, GCDeferralContext* deferralContext, AllocationFailureMode failureMode)
{
    void* result = tryAllocateSlow(vm, size, deferralContext);
    if (!result && MarkedBlockCage::isRequired() && vm.heap.cage().allocationsAreInfallible()) [[unlikely]]
        failureMode = AllocationFailureMode::Assert;
    if (!result && failureMode == AllocationFailureMode::Assert) [[unlikely]] {
        while (!result && vm.heap.tryUseReserveOfExhaustedCage(alignedMemoryAllocator()))
            result = tryAllocateSlow(vm, size, deferralContext);
        if (!result) {
            if (Allocator allocator = allocatorForNonInline(size, AllocatorForMode::EnsureAllocator))
                result = allocator.allocate(vm.heap, allocator.cellSize(), deferralContext, failureMode);
            else
                result = MarkedBlockCage::tryAllocateAgain([&] { return tryAllocatePreciseWithoutCollecting(size); });
        }
    }
    if (!result) [[unlikely]] {
        if (failureMode == AllocationFailureMode::Assert)
            MarkedBlockCage::logExhaustion(MarkedBlockCage::ExhaustedHeap::Cells);
        RELEASE_ASSERT_RESOURCE_AVAILABLE(failureMode != AllocationFailureMode::Assert, MemoryExhaustion, "Crash intentionally because memory is exhausted.");
    }
    return result;
}

void* CompleteSubspace::tryAllocateSlow(VM& vm, size_t size, GCDeferralContext* deferralContext)
{
    if constexpr (validateDFGDoesGC)
        vm.verifyCanGC();

    sanitizeStackForVM(vm);

    if (Allocator allocator = allocatorForNonInline(size, AllocatorForMode::EnsureAllocator))
        return allocator.allocate(vm.heap, allocator.cellSize(), deferralContext, AllocationFailureMode::ReturnNull);
    
    if (size <= Options::preciseAllocationCutoff()
        && size <= MarkedSpace::largeCutoff) {
        dataLog("FATAL: attampting to allocate small object using large allocation.\n");
        dataLog("Requested allocation size: ", size, "\n");
        RELEASE_ASSERT_NOT_REACHED();
    }
    
    vm.heap.collectIfNecessaryOrDefer(deferralContext);
    if (Options::maxHeapSizeAsRAMSizeMultiple()) [[unlikely]] {
        if (vm.heap.capacity() > static_cast<uint64_t>(Options::maxHeapSizeAsRAMSizeMultiple()) * static_cast<uint64_t>(WTF::ramSize()))
            return nullptr;
    }

#if USE(BUN_JSC_ADDITIONS)
    if (!m_space.tryMakeRoomForPreciseAllocation()) [[unlikely]]
        return nullptr;
#endif
    void* result = tryAllocatePreciseWithoutCollecting(size);
    if (!result) [[unlikely]] {
        if (MarkedBlockCage::isRequired() && !vm.heap.isOutsideCage(alignedMemoryAllocator()))
            vm.heap.cage().didFindNoRoom(vm, MarkedBlockCage::ExhaustedHeap::Cells);
        if (vm.heap.tryCollectForExhaustedCage(deferralContext, alignedMemoryAllocator()))
            result = tryAllocatePreciseWithoutCollecting(size);
    }
    return result;
}

void* CompleteSubspace::tryAllocatePreciseWithoutCollecting(size_t size)
{
    JSC::Heap& heap = m_space.heap();
#if USE(BUN_JSC_ADDITIONS)
    if (!m_space.tryMakeRoomForPreciseAllocation()) [[unlikely]]
        return nullptr;
#endif
    PreciseAllocation* allocation = PreciseAllocation::tryCreate(heap, WTF::roundUpToMultipleOf<MarkedSpace::sizeStep>(size), this, m_space.m_preciseAllocations.size());
    if (!allocation)
        return nullptr;

    m_preciseAllocations.append(allocation);
    m_space.registerPreciseAllocation(allocation, /* isNewAllocation */ true);
    heap.vm().mutatorFence();
    return allocation->cell();
}

void* CompleteSubspace::reallocatePreciseAllocationNonVirtual(VM& vm, HeapCell* oldCell, size_t size, GCDeferralContext* deferralContext, AllocationFailureMode failureMode)
{
    if constexpr (validateDFGDoesGC)
        vm.verifyCanGC();

    // The following conditions are met in Butterfly for example.
    ASSERT(oldCell->isPreciseAllocation());

    PreciseAllocation* oldAllocation = &oldCell->preciseAllocation();
    ASSERT(oldAllocation->cellSize() <= size);
    ASSERT(oldAllocation->weakSet().isTriviallyDestructible());
    ASSERT(oldAllocation->attributes().destruction == DoesNotNeedDestruction);
    ASSERT(oldAllocation->attributes().cellKind == HeapCell::Auxiliary);
    ASSERT(size > MarkedSpace::largeCutoff);

    sanitizeStackForVM(vm);

    if (size <= Options::preciseAllocationCutoff() && size <= MarkedSpace::largeCutoff) [[unlikely]] {
        dataLog("FATAL: attampting to allocate small object using large allocation.\n");
        dataLog("Requested allocation size: ", size, "\n");
        RELEASE_ASSERT_NOT_REACHED();
    }

    vm.heap.collectIfNecessaryOrDefer(deferralContext);

    size = WTF::roundUpToMultipleOf<MarkedSpace::sizeStep>(size);
    size_t difference = size - oldAllocation->cellSize();
    unsigned oldIndexInSpace = oldAllocation->indexInSpace();
    if (oldAllocation->isOnList())
        oldAllocation->remove();

    PreciseAllocation* allocation = oldAllocation->tryReallocate(size, this);
    if (!allocation) [[unlikely]] {
        RELEASE_ASSERT_RESOURCE_AVAILABLE(failureMode != AllocationFailureMode::Assert, MemoryExhaustion, "Crash intentionally because memory is exhausted.");
        m_preciseAllocations.append(oldAllocation);
        return nullptr;
    }
    ASSERT(oldIndexInSpace == allocation->indexInSpace());

    // If reallocation changes the address, we should update HashSet.
    if (oldAllocation != allocation) {
        if (auto& set = m_space.preciseAllocationSet()) {
            set->remove(oldAllocation->cell());
            set->add(allocation->cell());
        }
    }

    m_space.m_preciseAllocations[oldIndexInSpace] = allocation;
    vm.heap.didAllocate(difference);
    m_space.m_capacity += difference;

    m_preciseAllocations.append(allocation);

    return allocation->cell();
}

void CompleteSubspace::prepareAllAllocators()
{
    for (unsigned i = MarkedSpace::numSizeClasses; i--;) {
        if (!m_allocatorForSizeStep[i])
            allocatorForSlow(MarkedSpace::s_sizeClassForSizeStep[i]);
        ASSERT(m_allocatorForSizeStep[i]);
    }
}

} // namespace JSC

