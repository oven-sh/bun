/*
 * Copyright (C) 2007, 2008, 2010, 2013, 2014 Apple Inc. All rights reserved.
 * Copyright (C) 2007 Justin Haygood (jhaygood@reaktix.com)
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1.  Redistributions of source code must retain the above copyright
 *     notice, this list of conditions and the following disclaimer.
 * 2.  Redistributions in binary form must reproduce the above copyright
 *     notice, this list of conditions and the following disclaimer in the
 *     documentation and/or other materials provided with the distribution.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS ``AS IS'' AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS BE LIABLE FOR ANY
 * DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
 * (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
 * LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
 * ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
 * SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#pragma once

#include <atomic>
#include <wtf/FastMalloc.h>
#include <wtf/MainThread.h>
#include <wtf/Noncopyable.h>
#include <wtf/RefCounted.h>
#include <wtf/SwiftBridging.h>

namespace WTF {

class WTF_EMPTY_BASE_CLASS ThreadSafeRefCountedBase {
    WTF_MAKE_NONCOPYABLE(ThreadSafeRefCountedBase);
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED(ThreadSafeRefCountedBase);
public:
    SWIFT_UNSAFE void ref() const
    {
#if CHECK_REF_COUNTED_LIFECYCLE
        // Only load the count when the debugger uses it: compilers do not remove an unused atomic load.
        m_refCountDebugger.willRef(m_refCount.load(std::memory_order_relaxed));
#endif
        m_refCount.fetch_add(1, std::memory_order_relaxed);
    }

    bool hasOneRef() const { return m_refCount.load(std::memory_order_acquire) == 1; }
    uint32_t refCount() const { return m_refCount.load(std::memory_order_relaxed); }

    // Debug APIs
    void disableThreadingChecks() { m_refCountDebugger.disableThreadingChecks(); }
    ThreadSafeRefCountDebugger& refCountDebugger() LIFETIME_BOUND { return m_refCountDebugger; }

protected:
    ThreadSafeRefCountedBase() = default;

    ~ThreadSafeRefCountedBase()
    {
#if CHECK_REF_COUNTED_LIFECYCLE
        m_refCountDebugger.willDestroy(m_refCount.load(std::memory_order_relaxed));
#endif
        // Ideally we'd use a RELEASE_ASSERT() here but it is a 0.7-0.8% regression on Speedometer 3.
        ASSERT_WITH_SECURITY_IMPLICATION(m_refCount.load(std::memory_order_relaxed) == 1);
    }

    // Returns true if the pointer should be freed.
    bool derefBase() const
    {
#if CHECK_REF_COUNTED_LIFECYCLE
        m_refCountDebugger.willDeref(m_refCount.load(std::memory_order_relaxed));
#endif

        if (m_refCount.fetch_sub(1, std::memory_order_acq_rel) == 1) [[unlikely]] {
            m_refCountDebugger.willDelete();

            m_refCount.store(1, std::memory_order_relaxed);
            return true;
        }

        return false;
    }

private:
    mutable std::atomic<uint32_t> m_refCount { 1 };
    NO_UNIQUE_ADDRESS ThreadSafeRefCountDebugger m_refCountDebugger;
};

template<class T, DestructionThread destructionThread = DestructionThread::Any> class ThreadSafeRefCounted : public ThreadSafeRefCountedBase {
#if BUSE(HARDENED_MALLOC)
    // Where operator new is declared decides the heap (WTF_MALLOC_FOR_CLASS): with that of the base alone, every T would share one.
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED(ThreadSafeRefCounted);
#endif
public:
    SWIFT_UNSAFE void deref() const
    {
        if (!derefBase())
            return;

        // T derives from ThreadSafeRefCounted<T> (CRTP), so this is always a T.
        if constexpr (destructionThread == DestructionThread::Any) {
            SUPPRESS_MEMORY_UNSAFE_CAST delete static_cast<const T*>(this);
        } else if constexpr (destructionThread == DestructionThread::Main) {
            SUPPRESS_UNCOUNTED_LAMBDA_CAPTURE ensureOnMainThread([this] {
                SUPPRESS_MEMORY_UNSAFE_CAST delete static_cast<const T*>(this);
            });
        } else if constexpr (destructionThread == DestructionThread::MainRunLoop) {
            SUPPRESS_UNCOUNTED_LAMBDA_CAPTURE ensureOnMainRunLoop([this] {
                SUPPRESS_MEMORY_UNSAFE_CAST delete static_cast<const T*>(this);
            });
        } else
            STATIC_ASSERT_NOT_REACHED_FOR_VALUE(destructionThread, "Unexpected destructionThread enumerator value");
    }

#if defined(__swift__) && ENABLE(SWIFT_BASE_CLASS_ANNOTATIONS)
    SWIFT_UNSAFE void swiftRef() const
    {
        ref();
    }
#endif

protected:
    ThreadSafeRefCounted() = default;
    ~ThreadSafeRefCounted() = default;
} SWIFT_RETURNED_AS_UNRETAINED_BY_DEFAULT BASE_CLASS_SWIFT_SHARED_REFERENCE(.swiftRef, .deref);

} // namespace WTF

using WTF::ThreadSafeRefCounted;
