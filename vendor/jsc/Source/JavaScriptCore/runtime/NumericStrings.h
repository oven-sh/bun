/*
 * Copyright (C) 2009 Apple Inc. All rights reserved.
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

#include <algorithm>
#include <array>
#include <memory>
#include <wtf/HashFunctions.h>
#include <wtf/TZoneMalloc.h>
#include <wtf/text/WTFString.h>

namespace JSC {

class JSString;
class SmallStrings;
class VM;

class NumericStrings {
    WTF_MAKE_NONCOPYABLE(NumericStrings);
public:
    static const size_t cacheSize = 1024;
    static const size_t doubleCacheSize = 4096;

    template<typename T>
    struct CacheEntry {
        T key;
        RefPtr<StringImpl> value;
    };

    template<typename T>
    struct CacheEntryWithJSString {
        T key;
        RefPtr<StringImpl> value;
        JSString* jsString { nullptr };

        static constexpr ptrdiff_t offsetOfKey() { return OBJECT_OFFSETOF(CacheEntryWithJSString, key); }
        static constexpr ptrdiff_t offsetOfJSString() { return OBJECT_OFFSETOF(CacheEntryWithJSString, jsString); }
    };

    struct StringWithJSString {
        RefPtr<StringImpl> value;
        JSString* jsString { nullptr };

        static constexpr ptrdiff_t offsetOfJSString() { return OBJECT_OFFSETOF(StringWithJSString, jsString); }
    };

    struct DoubleCache {
        WTF_MAKE_TZONE_ALLOCATED(DoubleCache);
    public:
        std::array<CacheEntryWithJSString<double>, doubleCacheSize> m_doubleCache { };
    };

    NumericStrings()
    {
        ASSERT(!m_smallIntCache.front().value && !m_intCache.front().value && !m_unsignedCache.back().value);
    }

    ~NumericStrings()
    {
        std::destroy_at(&m_smallIntCache);
        std::destroy_at(&m_intCache);
        std::destroy_at(&m_unsignedCache);
    }

    ALWAYS_INLINE const RefPtr<StringImpl>& add(double d)
    {
        // Integral doubles format faster as integers, and share the integer caches. ToString(-0) is "0".
        int32_t i = truncateDoubleToInt32(d);
        if (i == d)
            return add(i);
        if (!m_doubleCache) [[unlikely]]
            initializeDoubleCache();
        auto& entry = lookup(d);
        if (d == entry.key && entry.value)
            return entry.value;
        entry.key = d;
        entry.value = String::number(d).releaseImpl();
        entry.jsString = nullptr;
        return entry.value;
    }

    ALWAYS_INLINE const RefPtr<StringImpl>& add(int i)
    {
        if (static_cast<unsigned>(i) < cacheSize)
            return lookupSmallString(static_cast<unsigned>(i)).value;
        auto& entry = lookup(i);
        if (i == entry.key && entry.value)
            return entry.value;
        m_usesIntCache = true;
        entry.key = i;
        entry.value = String::number(i).releaseImpl();
        entry.jsString = nullptr;
        return entry.value;
    }

    ALWAYS_INLINE const RefPtr<StringImpl>& add(unsigned i)
    {
        if (i < cacheSize)
            return lookupSmallString(static_cast<unsigned>(i)).value;
        auto& entry = lookup(i);
        if (i == entry.key && entry.value)
            return entry.value;
        entry.key = i;
        entry.value = String::number(i).releaseImpl();
        return entry.value;
    }

    JSString* addJSString(VM&, int);
    JSString* addJSString(VM&, double);

    void setJSString(int i, const RefPtr<StringImpl>& value, JSString* string)
    {
        ASSERT(static_cast<unsigned>(i) >= cacheSize);
        m_usesIntCache = true;
        auto& entry = lookup(i);
        entry.key = i;
        entry.value = value;
        entry.jsString = string;
    }

    void clearOnGarbageCollection()
    {
        if (m_usesIntCache) {
            for (auto& entry : m_intCache)
                entry.jsString = nullptr;
        }
        if (m_doubleCache) {
            for (auto& entry : m_doubleCache->m_doubleCache)
                entry.jsString = nullptr;
        }
        // 0-9 are managed by SmallStrings. They never die.
        for (unsigned i = 10; i < m_endOfUsedSmallIntCache; ++i)
            m_smallIntCache[i].jsString = nullptr;
    }

    template<typename Visitor>
    void visitAggregate(Visitor& visitor)
    {
        if (m_usesIntCache) {
            for (auto& entry : m_intCache)
                visitor.appendUnbarriered(entry.jsString);
        }
        if (m_doubleCache) {
            for (auto& entry : m_doubleCache->m_doubleCache)
                visitor.appendUnbarriered(entry.jsString);
        }
        // 0-9 are managed by SmallStrings. They never die.
        for (unsigned i = 10; i < m_endOfUsedSmallIntCache; ++i)
            visitor.appendUnbarriered(m_smallIntCache[i].jsString);
    }

    const StringWithJSString* smallIntCache() LIFETIME_BOUND { return m_smallIntCache.data(); }
    const CacheEntryWithJSString<int>* intCache() LIFETIME_BOUND { return m_intCache.data(); }

    void initializeSmallIntCache(VM&);

private:
    CacheEntryWithJSString<double>& lookup(double d)
    {
        ASSERT(m_doubleCache);
        uint64_t bits = std::bit_cast<uint64_t>(d);
        uint32_t hash = static_cast<uint32_t>(bits) ^ static_cast<uint32_t>(bits >> 32);
        return m_doubleCache->m_doubleCache[hash & (doubleCacheSize - 1)];
    }
    CacheEntryWithJSString<int>& lookup(int i) LIFETIME_BOUND { return m_intCache[WTF::IntHash<int>::hash(i) & (cacheSize - 1)]; }
    CacheEntry<unsigned>& lookup(unsigned i) LIFETIME_BOUND { return m_unsignedCache[WTF::IntHash<unsigned>::hash(i) & (cacheSize - 1)]; }
    ALWAYS_INLINE StringWithJSString& lookupSmallString(unsigned i) LIFETIME_BOUND
    {
        ASSERT(i < cacheSize);
        if (!m_smallIntCache[i].value) {
            m_endOfUsedSmallIntCache = std::max(m_endOfUsedSmallIntCache, i + 1);
            m_smallIntCache[i].value = String::number(i).releaseImpl();
        }
        return m_smallIntCache[i];
    }

    JS_EXPORT_PRIVATE void initializeDoubleCache();

    union { std::array<StringWithJSString, cacheSize> m_smallIntCache; };
    union { std::array<CacheEntryWithJSString<int>, cacheSize> m_intCache; };
    union { std::array<CacheEntry<unsigned>, cacheSize> m_unsignedCache; };
    bool m_usesIntCache { false };
    unsigned m_endOfUsedSmallIntCache { 0 };
    std::unique_ptr<DoubleCache> m_doubleCache;
};

} // namespace JSC
