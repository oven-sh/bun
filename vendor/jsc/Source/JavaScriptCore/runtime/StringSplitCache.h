/*
 * Copyright (C) 2023 Apple Inc. All rights reserved.
 * Copyright (C) 2012 the V8 project authors. All rights reserved.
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

#include <JavaScriptCore/MatchResult.h>
#include <array>
#include <atomic>
#include <bit>
#include <wtf/DebugHeap.h>
#include <wtf/HashFunctions.h>
#include <wtf/Noncopyable.h>
#include <wtf/RefPtr.h>
#include <wtf/TZoneMalloc.h>
#include <wtf/UnalignedAccess.h>
#include <wtf/text/AtomStringImpl.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

DECLARE_ALLOCATOR_WITH_HEAP_IDENTIFIER_AND_EXPORT(StringSplitCache, WTF_INTERNAL);

class JSCellButterfly;
class RegExp;

class StringSplitCache {
    WTF_MAKE_TZONE_ALLOCATED(StringSplitCache);
    WTF_MAKE_NONCOPYABLE(StringSplitCache);
public:
    StringSplitCache() = default;

    struct StringEntry {
        RefPtr<StringImpl> m_subject { nullptr };
        RefPtr<StringImpl> m_separator { nullptr };
        JSCellButterfly* m_butterfly { nullptr };
    };

    struct RegExpEntry {
        RefPtr<StringImpl> m_subject { nullptr };
        RegExp* m_regExp { nullptr };
        JSCellButterfly* m_butterfly { nullptr };
        MatchResult m_lastMatch { };
    };

    // A key is the same StringImpl each time the program comes by: an atom, as every literal of a parsed program is, or a string in the image of a compiled one.
    static bool canBeKey(const StringImpl* string) { return string && string->isAtomOrInImage(); }

    // Asked when the cache has no answer. Most literals are split once, so a string of an image enters the cache at its second split, and a program that splits each of them once makes no cache.
    static bool isWorthCaching(const StringImpl& subject)
    {
        ASSERT(canBeKey(&subject));
        return subject.isAtom() || wasSplitBefore(subject);
    }

    static constexpr unsigned maxRepeatedTextLength = 16;

    static bool canBeRepeatedText(const StringImpl* string) { return string && string->is8Bit() && string->length() - 1 < maxRepeatedTextLength; }

    static bool wasSplitRecently(const StringImpl& text)
    {
        ASSERT(canBeRepeatedText(&text));
        size_t length = text.length();
        const Latin1Character* characters = text.span8().data();
        uint64_t first;
        uint64_t last = 0;
        if (length >= 8) {
            first = WTF::unalignedLoad<uint64_t>(characters);
            last = WTF::unalignedLoad<uint64_t>(characters + length - 8);
        } else if (length >= 4)
            first = WTF::unalignedLoad<uint32_t>(characters) | static_cast<uint64_t>(WTF::unalignedLoad<uint32_t>(characters + length - 4)) << 32;
        else
            first = characters[0] | characters[length / 2] << 8 | characters[length - 1] << 16;
        uint64_t hash = (first * 0x9E3779B97F4A7C15ULL ^ last) * 0xD6E8FEB86659FD93ULL + (std::bit_cast<uintptr_t>(&text) + length) * 0xA0761D6478BD642FULL;
        uint16_t tag = static_cast<uint16_t>(hash >> 48) | 1;
        auto& recentTag = s_tagsOfRecentTexts[hash >> 40 & (s_tagsOfRecentTexts.size() - 1)];
        if (recentTag.load(std::memory_order_relaxed) == tag)
            return true;
        recentTag.store(tag, std::memory_order_relaxed);
        return false;
    }

    // If a program splits more strings of its image than the cache holds, every result would evict another before it is used again. While few lookups succeed, most strings are not cached.
    static bool hasRoomForImageString()
    {
        unsigned misses = s_imageStringMisses.load(std::memory_order_relaxed);
        s_imageStringMisses.store(misses + 1, std::memory_order_relaxed);
        return misses < stringCacheSize || !(misses % imageStringMissesPerEntry);
    }

    static void noteHitOfImageString()
    {
        unsigned misses = s_imageStringMisses.load(std::memory_order_relaxed);
        s_imageStringMisses.store(misses - std::min(misses, imageStringMissesPerHit), std::memory_order_relaxed);
    }

    JSCellButterfly* getForString(StringImpl* subject, StringImpl* separator);
    JSCellButterfly* getForKeys(StringImpl* subject, StringImpl* separator);
    void setForString(StringImpl* subject, StringImpl* separator, JSCellButterfly*);

    JSCellButterfly* getForRegExp(StringImpl* subject, RegExp*, MatchResult& lastMatch);
    void setForRegExp(StringImpl* subject, RegExp*, JSCellButterfly*, MatchResult lastMatch);

    void clear()
    {
        m_stringEntries.fill(StringEntry { });
        m_regExpEntries.fill(RegExpEntry { });
    }

private:
    static constexpr unsigned stringCacheSize = 64;
    static constexpr unsigned regExpCacheSize = 256;
    static constexpr unsigned imageStringMissesPerEntry = 16;
    static constexpr unsigned imageStringMissesPerHit = 4;
    static_assert(!(stringCacheSize & (stringCacheSize - 1)));
    static_assert(!(regExpCacheSize & (regExpCacheSize - 1)));

    size_t stringEntryIndex(StringImpl* subject, StringImpl* separator) const
    {
        return pairIntHash(subject->hash(), separator->hash()) & (m_stringEntries.size() - 1);
    }

    size_t regExpEntryIndex(StringImpl* subject, RegExp* regExp) const
    {
        return pairIntHash(subject->hash(), PtrHash<RegExp*>::hash(regExp)) & (m_regExpEntries.size() - 1);
    }

    static bool wasSplitBefore(const StringImpl& subject)
    {
        uintptr_t place = std::bit_cast<uintptr_t>(&subject) / alignof(StringImpl);
        uint64_t bit = 1ull << (place % 64);
        return s_splitOnce[place / 64 % s_splitOnce.size()].fetch_or(bit, std::memory_order_relaxed) & bit;
    }

    // One bit for each string that was split. The strings are static, so all threads share the bits. If two strings share a bit, the second one is cached at its first split.
    inline static constinit std::array<std::atomic<uint64_t>, 128> s_splitOnce { };

    inline static constinit std::atomic<unsigned> s_imageStringMisses { 0 };

    inline static constinit std::array<std::atomic<uint16_t>, 64> s_tagsOfRecentTexts { };

    std::array<StringEntry, stringCacheSize> m_stringEntries { };
    std::array<RegExpEntry, regExpCacheSize> m_regExpEntries { };
};

} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
