/*
 * Copyright (C) 2017 Apple Inc. All rights reserved.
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

#pragma once

#include "AlignedMemoryAllocator.h"
#include <wtf/FastMalloc.h>

#if ENABLE(MALLOC_HEAP_BREAKDOWN)
#include <wtf/DebugHeap.h>
#endif

namespace JSC {

class FastMallocAlignedMemoryAllocator final : public AlignedMemoryAllocator {
public:
    // What the memory is for. Where the allocator keeps kinds of memory apart (see WTF::MallocDomain), cells and their storage have memory of their own.
    enum class Purpose : uint8_t { Auxiliary, Cells };

    explicit FastMallocAlignedMemoryAllocator(Purpose = Purpose::Auxiliary);
    ~FastMallocAlignedMemoryAllocator() final;
    
    void* tryAllocateAlignedMemory(size_t alignment, size_t size) final;
    void freeAlignedMemory(void*) final;
    
    void dump(PrintStream&) const final;

    void* tryAllocateMemory(size_t) final;
    void freeMemory(void*) final;
    void* tryReallocateMemory(void*, size_t) final;

private:
    MallocDomain m_domainOfBlocks;
    MallocDomain m_domainOfLargeCells;
#if ENABLE(MALLOC_HEAP_BREAKDOWN)
    WTF::DebugHeap m_heap;
#endif
};

// Hands libpas's prefault thread the options that govern it, so it runs once Options are final.
void configurePrefaultSupply();

// A process whose cells live in a cage asks this allocator for the blocks of array storage alone, and may end before it has asked for as many
// as the supply waits for. The cage's allocator has counted that many blocks of its own: the heap is ramping up.
void didPassWarmUpStartThresholdInAnotherAllocator();

// The supply of pre-warmed MarkedBlocks is a process-wide singleton with no other observer, so $vm
// reaches its state through these rather than through any VM.
bool warmUpMarkedBlocksAreEnabledForTesting();
unsigned warmUpMarkedBlockCountForTesting();
void setWarmUpMarkedBlockAllocationShouldFailForTesting(bool);

} // namespace JSC

