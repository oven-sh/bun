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

#include "CollectionScope.h"
#include "GCIncomingRefCounted.h"

namespace JSC {

class VM;

// T = some subtype of GCIncomingRefCounted, must support a gcSizeEstimateInBytes()
// method.
template<typename T>
class GCIncomingRefCountedSet {
public:
    GCIncomingRefCountedSet();

    void lastChanceToFinalize();

    // Returns true if the native object is new to this set.
    ALWAYS_INLINE bool addReference(JSCell*, T*);
    // After this returns true, adding one object that is new to this set allocates nothing.
    bool tryReserveCapacityForNewObject();
    // Keeps room for an eighth of the capacity more, so that an error can be owed while objects can still be added.
    bool tryGrowEarly();

    void sweepInParallel(VM&, CollectionScope, NOESCAPE const Invocable<bool(T*)> auto& destroyInParallel);

    size_t size() const { return m_bytes; };
    
private:
    Vector<T*> m_vector;
    Vector<T*> m_markedObjectsWithNewIncomingReferences;
    size_t m_oldCount { 0 };
    size_t m_bytes;
    // m_bytes as the last sweep left it. The objects added since then are the ones from m_oldCount on, and they are
    // the only ones that an eden collection can find dead.
    size_t m_bytesAfterLastSweep { 0 };
};

} // namespace JSC
