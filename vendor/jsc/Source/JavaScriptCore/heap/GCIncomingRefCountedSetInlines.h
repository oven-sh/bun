/*
 * Copyright (C) 2013 Apple Inc. All rights reserved.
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

#include "Collector.h"
#include "GCIncomingRefCountedSet.h"
#include "Options.h"
#include "VM.h"
#include <atomic>
#include <wtf/Lock.h>

namespace JSC {

template<typename T>
GCIncomingRefCountedSet<T>::GCIncomingRefCountedSet()
    : m_bytes(0)
{
}

template<typename T>
void GCIncomingRefCountedSet<T>::lastChanceToFinalize()
{
    for (size_t i = m_vector.size(); i--;) {
        m_vector[i]->filterIncomingReferences([](JSCell*) { return false; }, [](T* object) {
            delete object;
        });
    }
}

template<typename T>
bool GCIncomingRefCountedSet<T>::addReference(JSCell* cell, T* object)
{
    if (!object->addIncomingReference(cell)) {
        ASSERT(object->isDeferred());
        ASSERT(object->numberOfIncomingReferences());
        if (!object->m_needsFilteringIncomingReferences) {
            object->m_needsFilteringIncomingReferences = true;
            m_markedObjectsWithNewIncomingReferences.append(object);
        }
        return false;
    }
    object->m_needsFilteringIncomingReferences = true;
    m_vector.append(object);
    m_bytes += object->gcSizeEstimateInBytes();
    ASSERT(object->isDeferred());
    ASSERT(object->numberOfIncomingReferences());
    return true;
}

template<typename T>
bool GCIncomingRefCountedSet<T>::tryReserveCapacityForNewObject()
{
    if (m_vector.size() < m_vector.capacity()) [[likely]]
        return true;
    // Grows as append() does.
    if (!m_vector.tryAppend(static_cast<T*>(nullptr)))
        return false;
    m_vector.removeLast();
    return true;
}

template<typename T>
bool GCIncomingRefCountedSet<T>::tryGrowEarly()
{
    size_t capacity = m_vector.capacity();
    if (capacity - m_vector.size() > capacity / 8) [[likely]]
        return true;
    return m_vector.tryReserveCapacity(std::max<size_t>(capacity * 2, 16));
}

template<typename T>
void GCIncomingRefCountedSet<T>::sweepInParallel(VM& vm, CollectionScope collectionScope, NOESCAPE const Invocable<bool(T*)> auto& destroyInParallel)
{
    auto deleteObject = [](T* object) {
        delete object;
    };

    auto filter = [&](T* object, NOESCAPE const auto& destroyFunction) {
        object->m_needsFilteringIncomingReferences = false;
        return object->filterIncomingReferences([&](JSCell* cell) {
            return vm.heap.isMarked(cell);
        }, destroyFunction);
    };

    // Returns true if the entry should be removed from m_vector.
    auto sweepEntry = [&](T* object, NOESCAPE const auto& destroyFunction, size_t& survivingBytes) {
        ASSERT(object->isDeferred());
        ASSERT(object->numberOfIncomingReferences());
        if (filter(object, destroyFunction))
            return true;
        survivingBytes += object->gcSizeEstimateInBytes();
        return false;
    };

    auto finish = [&](size_t survivingBytes) {
        m_oldCount = m_vector.size();

        // A full collection makes m_bytes precise. An eden collection only collects what was allocated since the last
        // collection, and the heap expects its size not to go below what the last collection left (see
        // Heap::updateAllocationLimits()). So an eden collection keeps the bytes the last sweep left, whatever happened to
        // those objects since, and is precise about the objects added after it (the only ones it visited, so survivingBytes
        // is theirs): the dead ones among them stop counting.
        if (collectionScope == CollectionScope::Full)
            m_bytes = survivingBytes;
        else
            m_bytes = m_bytesAfterLastSweep + survivingBytes;
        m_bytesAfterLastSweep = m_bytes;
    };

    size_t startIndex = 0;
    if (collectionScope == CollectionScope::Eden) {
        for (size_t i = 0; i < m_markedObjectsWithNewIncomingReferences.size(); ++i) {
            bool isRemoved = filter(m_markedObjectsWithNewIncomingReferences[i], deleteObject);
            RELEASE_ASSERT(!isRemoved);
        }
        startIndex = m_oldCount;
    }
    m_markedObjectsWithNewIncomingReferences.shrink(0);

    size_t size = m_vector.size();
    size_t count = size - startIndex;
    if (count < Options::parallelArrayBufferSweepThreshold()) {
        size_t survivingBytes = 0;
        m_vector.removeAllMatching([&](T* object) {
            return sweepEntry(object, deleteObject, survivingBytes);
        }, startIndex);
        finish(survivingBytes);
        return;
    }

    // Large contiguous chunks tend to keep buffers whose wrappers share a WeakBlock or allocator page on one thread, which reduces contention.
    size_t chunkSize = std::clamp<size_t>(count / 8, 512, 4096);
    std::atomic<size_t> nextIndex { startIndex };
    std::atomic<size_t> totalSurvivingBytes { 0 };
    Lock serialDeleteLock;
    Vector<T*> serialDeleteObjects;

    vm.heap.collector().runFunctionInParallel([&](SlotVisitor&) {
        size_t localSurvivingBytes = 0;
        Vector<T*, 16> localSerialDeleteObjects;
        auto destroy = [&](T* object) {
            if (!destroyInParallel(object))
                localSerialDeleteObjects.append(object);
        };
        for (;;) {
            size_t begin = nextIndex.fetch_add(chunkSize, std::memory_order_relaxed);
            if (begin >= size)
                break;
            size_t end = std::min(begin + chunkSize, size);
            for (size_t i = begin; i < end; ++i) {
                SUPPRESS_UNCOUNTED_LOCAL T* object = m_vector[i];
                if (sweepEntry(object, destroy, localSurvivingBytes))
                    m_vector[i] = nullptr;
            }
        }
        if (localSurvivingBytes)
            totalSurvivingBytes.fetch_add(localSurvivingBytes, std::memory_order_relaxed);
        if (!localSerialDeleteObjects.isEmpty()) {
            Locker locker { serialDeleteLock };
            serialDeleteObjects.appendVector(localSerialDeleteObjects);
        }
    });

    for (SUPPRESS_UNCOUNTED_LOCAL T* object : serialDeleteObjects)
        delete object;

    m_vector.removeAllMatching([](T* object) {
        return !object;
    }, startIndex);
    finish(totalSurvivingBytes.load(std::memory_order_relaxed));
}

} // namespace JSC
