/*
 * Copyright (C) 2026 Apple Inc. All rights reserved.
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

#include <utility>
#include <wtf/CanBorrow.h>
#include <wtf/Compiler.h>
#include <wtf/ForbidHeapAllocation.h>
#include <wtf/Noncopyable.h>
#include <wtf/Threading.h>

namespace WTF {

inline void assertIsOnStack(const void* object)
{
    ASSERT_UNUSED(object, Thread::currentSingleton().stack().contains(object));
}

/**
 * @brief Borrow is a scoped token that ensures a view into an object remains
 * valid even if the object performs internal destruction.
 *
 * Some objects may invalidate internal state as a side effect of mutation. For
 * example, a Vector may reallocate its backing store during append(), which
 * would invalidate any outstanding span(). A Borrow<T> prevents such
 * invalidation for as long as it is alive: if the borrowed object attempts a
 * destructive operation while a Borrow is outstanding, the program will crash
 * (via RELEASE_ASSERT) instead of silently corrupting memory.
 *
 * Borrow is noncopyable and intended for stack use.
 * @code
 * Borrow vector = object->vector();
 * auto span = vector->span(); // span is guaranteed valid for the lifetime of vector
 * use(span);
 * @endcode
 *
 * @code
 * use(borrow(object->vector())->span()); // argument is guaranteed valid for the duration of the call
 * @endcode
 *
 * A Borrow of a container can be iterated and indexed directly, without get():
 * @code
 * for (auto& item : borrow(object->vector()))
 *     use(item);
 * use(borrow(object->vector())[0]);
 * @endcode
 *
 * T must implement the CanBorrow protocol — either by inheriting from
 * CanBorrow, or by providing setIsBorrowed() / crashIfBorrowed() by hand.
 *
 * Borrow is a new concept and we are still working through the static analysis
 * that will enforce it.
 */
template<typename T>
class Borrow {
    WTF_MAKE_NONCOPYABLE(Borrow);
    WTF_FORBID_HEAP_ALLOCATION;
public:
    Borrow(T& ref LIFETIME_BOUND)
        : m_ref(ref)
        , m_previous(m_ref.setIsBorrowed(true))
    {
        assertIsOnStack(this);
    }

    ~Borrow()
    {
        bool wasBorrowed = m_ref.setIsBorrowed(m_previous);
        ASSERT_UNUSED(wasBorrowed, wasBorrowed);
    }

    operator T&() const LIFETIME_BOUND
    {
        return m_ref;
    }

    T& get() const LIFETIME_BOUND
    {
        return m_ref;
    }

    T* operator->() const LIFETIME_BOUND
    {
        return &m_ref;
    }

    auto begin() const LIFETIME_BOUND requires requires (T& t) { t.begin(); }
    {
        return m_ref.begin();
    }

    auto end() const LIFETIME_BOUND requires requires (T& t) { t.end(); }
    {
        return m_ref.end();
    }

    auto keys() const LIFETIME_BOUND requires requires (T& t) { t.keys(); }
    {
        return m_ref.keys();
    }

    auto values() const LIFETIME_BOUND requires requires (T& t) { t.values(); }
    {
        return m_ref.values();
    }

    template<typename I>
    decltype(auto) operator[](I&& index) const LIFETIME_BOUND
        requires requires (T& t, I&& i) { t[std::forward<I>(i)]; }
    {
        return m_ref[std::forward<I>(index)];
    }

private:
    T& m_ref;
    bool m_previous { false };
};

template<typename T>
Borrow(T&) -> Borrow<T>;

// -Wdangling reports false positives on temporaries in range-based for loops.
// Suppress -Wdangling entirely when we're using borrow(x) so that we don't
// have to suppress at every usage site.
// FIXME: Remove this once all supported compilers have this fix.
// Fixed in upstream Clang commit c86c815fc57c (July 2025).
// This intentionally does not push the diagnostic state: an unbalanced push would
// corrupt any enclosing push / pop pair (e.g. WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN / END
// in a header that transitively includes this one), leaking its suppressions into the
// rest of the translation unit.
#if defined(__clang__) && defined(__clang_major__) && __clang_major__ < 22
#pragma clang diagnostic ignored "-Wdangling"
#endif

template<typename T>
inline Borrow<T> borrow(T& ref LIFETIME_BOUND)
{
    return Borrow<T>(ref);
}

// Alternative to borrow() for cheap-to-copy values (e.g. String, RefPtr, scalars):
// copy(vector[i]) yields a temporary that does not depend on the container.
template<typename T>
inline T copy(const T& value)
{
    return value;
}

} // namespace WTF

using WTF::Borrow;
using WTF::borrow;
using WTF::copy;
