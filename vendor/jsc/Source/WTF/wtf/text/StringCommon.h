/*
 * Copyright (C) 2015-2023 Apple Inc. All rights reserved.
 * Copyright (C) 2022 Jarred Sumner. All rights reserved.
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

#include <algorithm>
#include <concepts>
#include <unicode/uchar.h>
#include <wtf/ASCIICType.h>
#include <wtf/Float16.h>
#include <wtf/MathExtras.h>
#include <wtf/NotFound.h>
#include <wtf/SIMDHelpers.h>
#include <wtf/StdLibExtras.h>
#include <wtf/UnalignedAccess.h>
#include <wtf/text/ASCIIFastPath.h>
#include <wtf/text/ASCIILiteral.h>
#include <wtf/unicode/UTF8Conversion.h>

namespace WTF {

inline std::span<const Latin1Character> span(const Latin1Character& character LIFETIME_BOUND)
{
    return unsafeMakeSpan(&character, 1);
}

inline std::span<const char16_t> span(const char16_t& character LIFETIME_BOUND)
{
    return unsafeMakeSpan(&character, 1);
}

inline std::span<const char> unsafeSpan(const char* string LIFETIME_BOUND)
{
WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN
    return unsafeMakeSpan(string, string ? strlen(string) : 0);
WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
}

inline std::span<const char> unsafeSpanIncludingNullTerminator(const char* string LIFETIME_BOUND)
{
WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN
    return unsafeMakeSpan(string, string ? strlen(string) + 1 : 0);
WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
}

inline std::span<const char8_t> unsafeSpan(const char8_t* string LIFETIME_BOUND)
{
    return byteCast<char8_t>(unsafeSpan(byteCast<char>(string)));
}

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN
inline std::span<const char16_t> unsafeSpan(const char16_t* string LIFETIME_BOUND)
{
    if (!string)
        return { };
    size_t length = 0;
    while (string[length])
        ++length;
    return unsafeMakeSpan(string, length);
}
WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#if !HAVE(MISSING_U8STRING)
inline std::span<const char8_t> span(const std::u8string& string LIFETIME_BOUND)
{
    return unsafeMakeSpan(string.data(), string.length());
}
#endif

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

template<typename T, std::size_t Extent>
size_t strlenSpan(std::span<T, Extent> span) requires(sizeof(T) == 1)
{
    return strnlen(byteCast<char>(span.data()), span.size());
}

using CodeUnitMatchFunction = bool (*)(char16_t);

template<typename CharacterTypeA, typename CharacterTypeB>
    requires(TriviallyComparableCodeUnits<CharacterTypeA, CharacterTypeB>)
NODELETE bool equalIgnoringASCIICase(std::span<const CharacterTypeA>, std::span<const CharacterTypeB>);

template<typename StringClassA, typename StringClassB> NODELETE bool equalIgnoringASCIICaseCommon(const StringClassA&, const StringClassB&);

template<typename CharacterType> NODELETE bool equalLettersIgnoringASCIICase(std::span<const CharacterType>, std::span<const Latin1Character> lowercaseLetters);
template<typename CharacterType> NODELETE bool equalLettersIgnoringASCIICase(std::span<const CharacterType>, ASCIILiteral);

template<typename StringClass> NODELETE bool equalLettersIgnoringASCIICaseCommon(const StringClass&, ASCIILiteral);

NODELETE bool equalIgnoringASCIICase(const char*, const char*);

template<typename T>
concept OneByteCharacterType = std::is_same_v<std::remove_const_t<T>, Latin1Character> || std::is_same_v<std::remove_const_t<T>, char8_t> || std::is_same_v<std::remove_const_t<T>, char>;

// Do comparisons 8 or 4 bytes-at-a-time on architectures where it's safe.
#if (CPU(X86_64) || CPU(ARM64)) && !ASAN_ENABLED
template<OneByteCharacterType CharacterType>
NODELETE SUPPRESS_NODELETE ALWAYS_INLINE bool equal(const CharacterType* a, std::span<const CharacterType> b)
{
    ASSERT(b.size() <= std::numeric_limits<unsigned>::max());
    unsigned length = b.size();

    // These branches could be combined into one, but it's measurably faster
    // for length 0 or 1 strings to separate them out like this.
    if (!length)
        return true;
    if (length == 1)
        return *a == b.front();

    switch (sizeof(unsigned) * CHAR_BIT - clz(length - 1)) { // Works as really fast log2, since length != 0.
    case 0:
        RELEASE_ASSERT_NOT_REACHED();
    case 1: // Length is 2.
        return unalignedLoad<uint16_t>(a) == unalignedLoad<uint16_t>(b.data());
    case 2: // Length is 3 or 4.
        return unalignedLoad<uint16_t>(a) == unalignedLoad<uint16_t>(b.data())
            && unalignedLoad<uint16_t>(a + length - 2) == unalignedLoad<uint16_t>(b.data() + length - 2);
    case 3: // Length is between 5 and 8 inclusive.
        return unalignedLoad<uint32_t>(a) == unalignedLoad<uint32_t>(b.data())
            && unalignedLoad<uint32_t>(a + length - 4) == unalignedLoad<uint32_t>(b.data() + length - 4);
    case 4: // Length is between 9 and 16 inclusive.
        return unalignedLoad<uint64_t>(a) == unalignedLoad<uint64_t>(b.data())
            && unalignedLoad<uint64_t>(a + length - 8) == unalignedLoad<uint64_t>(b.data() + length - 8);
#if CPU(ARM64)
    case 5: { // Length is between 17 and 32 inclusive.
        uint8x16_t cmp1 = vceqq_u8(unalignedLoad<uint8x16_t>(a), unalignedLoad<uint8x16_t>(b.data()));
        uint8x16_t cmp2 = vceqq_u8(unalignedLoad<uint8x16_t>(a + length - 16), unalignedLoad<uint8x16_t>(b.data() + length - 16));
        uint8x16_t combined = vandq_u8(cmp1, cmp2);
        return vminvq_u8(combined) == 0xFF; // All bytes must be 0xFF (equal).
    }
    case 6: { // Length is between 33 and 64 inclusive.
        uint8x16_t cmp1 = vceqq_u8(unalignedLoad<uint8x16_t>(a), unalignedLoad<uint8x16_t>(b.data()));
        uint8x16_t cmp2 = vceqq_u8(unalignedLoad<uint8x16_t>(a + 16), unalignedLoad<uint8x16_t>(b.data() + 16));
        uint8x16_t cmp3 = vceqq_u8(unalignedLoad<uint8x16_t>(a + length - 32), unalignedLoad<uint8x16_t>(b.data() + length - 32));
        uint8x16_t cmp4 = vceqq_u8(unalignedLoad<uint8x16_t>(a + length - 16), unalignedLoad<uint8x16_t>(b.data() + length - 16));
        uint8x16_t combined = vandq_u8(vandq_u8(cmp1, cmp2), vandq_u8(cmp3, cmp4));
        return vminvq_u8(combined) == 0xFF;
    }
    default: { // Length is longer than 64 bytes.
        // Check first 16 bytes.
        if (vminvq_u8(vceqq_u8(unalignedLoad<uint8x16_t>(a), unalignedLoad<uint8x16_t>(b.data()))) != 0xFF)
            return false;

        // Check middle in 16-byte chunks.
        unsigned i = 16;
        unsigned end = length - 16; // Leave last 16 for tail.
        for (; i < end; i += 16) {
            if (vminvq_u8(vceqq_u8(unalignedLoad<uint8x16_t>(a + i), unalignedLoad<uint8x16_t>(b.data() + i))) != 0xFF)
                return false;
        }

        // Check last 16 bytes (may overlap with previous iteration).
        return vminvq_u8(vceqq_u8(unalignedLoad<uint8x16_t>(a + length - 16), unalignedLoad<uint8x16_t>(b.data() + length - 16))) == 0xFF;
    }
#else
    default: // Length is longer than 16 bytes.
        if (unalignedLoad<uint64_t>(a) != unalignedLoad<uint64_t>(b.data()))
            return false;
        for (unsigned i = length % 8; i < length; i += 8) {
            if (unalignedLoad<uint64_t>(a + i) != unalignedLoad<uint64_t>(b.data() + i))
                return false;
        }
        return true;
#endif
    }
}

NODELETE SUPPRESS_NODELETE ALWAYS_INLINE bool equal(const char16_t* a, std::span<const char16_t> b)
{
    ASSERT(b.size() <= std::numeric_limits<unsigned>::max());
    unsigned length = b.size();

    if (!length)
        return true;
    if (length == 1)
        return *a == b.front();

    switch (sizeof(unsigned) * CHAR_BIT - clz(length - 1)) {
    case 0:
        RELEASE_ASSERT_NOT_REACHED();
    case 1: // Length is 2 (4 bytes).
        return unalignedLoad<uint32_t>(a) == unalignedLoad<uint32_t>(b.data());
    case 2: // Length is 3 or 4 (6-8 bytes).
        return unalignedLoad<uint32_t>(a) == unalignedLoad<uint32_t>(b.data())
            && unalignedLoad<uint32_t>(a + length - 2) == unalignedLoad<uint32_t>(b.data() + length - 2);
    case 3: // Length is between 5 and 8 inclusive (10-16 bytes).
        return unalignedLoad<uint64_t>(a) == unalignedLoad<uint64_t>(b.data())
            && unalignedLoad<uint64_t>(a + length - 4) == unalignedLoad<uint64_t>(b.data() + length - 4);
#if CPU(ARM64)
    case 4: { // Length is between 9 and 16 inclusive (18-32 bytes).
        uint16x8_t cmp1 = vceqq_u16(unalignedLoad<uint16x8_t>(a), unalignedLoad<uint16x8_t>(b.data()));
        uint16x8_t cmp2 = vceqq_u16(unalignedLoad<uint16x8_t>(a + length - 8), unalignedLoad<uint16x8_t>(b.data() + length - 8));
        uint16x8_t combined = vandq_u16(cmp1, cmp2);
        return vminvq_u16(combined) == 0xFFFF;
    }
    case 5: { // Length is between 17 and 32 inclusive (34-64 bytes).
        uint16x8_t cmp1 = vceqq_u16(unalignedLoad<uint16x8_t>(a), unalignedLoad<uint16x8_t>(b.data()));
        uint16x8_t cmp2 = vceqq_u16(unalignedLoad<uint16x8_t>(a + 8), unalignedLoad<uint16x8_t>(b.data() + 8));
        uint16x8_t cmp3 = vceqq_u16(unalignedLoad<uint16x8_t>(a + length - 16), unalignedLoad<uint16x8_t>(b.data() + length - 16));
        uint16x8_t cmp4 = vceqq_u16(unalignedLoad<uint16x8_t>(a + length - 8), unalignedLoad<uint16x8_t>(b.data() + length - 8));
        uint16x8_t combined = vandq_u16(vandq_u16(cmp1, cmp2), vandq_u16(cmp3, cmp4));
        return vminvq_u16(combined) == 0xFFFF;
    }
    default: { // Length is longer than 32 (64+ bytes).
        // Check first 16 char16_t (32 bytes).
        if (vminvq_u16(vceqq_u16(unalignedLoad<uint16x8_t>(a), unalignedLoad<uint16x8_t>(b.data()))) != 0xFFFF)
            return false;
        if (vminvq_u16(vceqq_u16(unalignedLoad<uint16x8_t>(a + 8), unalignedLoad<uint16x8_t>(b.data() + 8))) != 0xFFFF)
            return false;

        // Check middle in 8-element chunks.
        unsigned i = 16;
        unsigned end = length - 8; // Leave last 8 for tail.
        for (; i < end; i += 8) {
            if (vminvq_u16(vceqq_u16(unalignedLoad<uint16x8_t>(a + i), unalignedLoad<uint16x8_t>(b.data() + i))) != 0xFFFF)
                return false;
        }

        // Check last 8 char16_t (may overlap).
        return vminvq_u16(vceqq_u16(unalignedLoad<uint16x8_t>(a + length - 8), unalignedLoad<uint16x8_t>(b.data() + length - 8))) == 0xFFFF;
    }
#else
    default: // Length is longer than 8 (16 bytes).
        if (unalignedLoad<uint64_t>(a) != unalignedLoad<uint64_t>(b.data()))
            return false;
        unsigned i = 4;
        unsigned end = length - 4;
        for (; i < end; i += 4) {
            if (unalignedLoad<uint64_t>(a + i) != unalignedLoad<uint64_t>(b.data() + i))
                return false;
        }
        return unalignedLoad<uint64_t>(a + length - 4) == unalignedLoad<uint64_t>(b.data() + length - 4);
#endif
    }
}
#elif CPU(X86) && !ASAN_ENABLED
template<OneByteCharacterType CharacterType>
NODELETE ALWAYS_INLINE bool equal(const CharacterType* a, std::span<const CharacterType> b)
{
    ASSERT(b.size() <= std::numeric_limits<unsigned>::max());
    unsigned length = b.size();

    const char* aString = byteCast<char>(a);
    const char* bString = byteCast<char>(b.data());

    unsigned wordLength = length >> 2;
    for (unsigned i = 0; i != wordLength; ++i) {
        if (unalignedLoad<uint32_t>(aString) != unalignedLoad<uint32_t>(bString))
            return false;
        aString += sizeof(uint32_t);
        bString += sizeof(uint32_t);
    }

    length &= 3;

    if (length) {
        auto* aRemainder = byteCast<CharacterType>(aString);
        auto* bRemainder = byteCast<CharacterType>(bString);

        for (unsigned i = 0; i < length; ++i) {
            if (aRemainder[i] != bRemainder[i])
                return false;
        }
    }

    return true;
}

NODELETE ALWAYS_INLINE bool equal(const char16_t* a, std::span<const char16_t> b)
{
    ASSERT(b.size() <= std::numeric_limits<unsigned>::max());
    unsigned length = b.size();

    const char* aString = reinterpret_cast<const char*>(a);
    const char* bString = reinterpret_cast<const char*>(b.data());

    unsigned wordLength = length >> 1;
    for (unsigned i = 0; i != wordLength; ++i) {
        if (unalignedLoad<uint32_t>(aString) != unalignedLoad<uint32_t>(bString))
            return false;
        aString += sizeof(uint32_t);
        bString += sizeof(uint32_t);
    }

    if (length & 1 && *reinterpret_cast<const char16_t*>(aString) != *reinterpret_cast<const char16_t*>(bString))
        return false;

    return true;
}
#else
template<OneByteCharacterType CharacterType>
NODELETE ALWAYS_INLINE bool equal(const CharacterType* a, std::span<const CharacterType> b)
{
    return !memcmp(a, b.data(), b.size());
}
NODELETE ALWAYS_INLINE bool equal(const char16_t* a, std::span<const char16_t> b) { return !memcmp(a, b.data(), b.size_bytes()); }
#endif

NODELETE SUPPRESS_NODELETE ALWAYS_INLINE bool equal(const Latin1Character* a, std::span<const char16_t> b)
{
#if CPU(ARM64)
    ASSERT(b.size() <= std::numeric_limits<unsigned>::max());
    unsigned length = b.size();

    if (length >= 8) {
        uint16x8_t aHalves = vmovl_u8(unalignedLoad<uint8x8_t>(a)); // Extends 8 Latin1Characters into 8 UTF-16 code units.
        uint16x8_t bHalves = unalignedLoad<uint16x8_t>(b.data());
        if (!vminvq_u16(vceqq_u16(aHalves, bHalves)))
            return false;
        for (unsigned i = length % 8; i < length; i += 8) {
            aHalves = vmovl_u8(unalignedLoad<uint8x8_t>(a + i));
            bHalves = unalignedLoad<uint16x8_t>(b.data() + i);
            if (!vminvq_u16(vceqq_u16(aHalves, bHalves)))
                return false;
        }
        return true;
    }
    if (length >= 4) {
        auto read4 = [](const Latin1Character* p) ALWAYS_INLINE_LAMBDA {
            // Copy 32 bits and expand to 64 bits.
            uint32_t v32 = unalignedLoad<uint32_t>(p);
            uint64_t v64 = static_cast<uint64_t>(v32);
            v64 = (v64 | (v64 << 16)) & 0x0000ffff0000ffffULL;
            return static_cast<uint64_t>((v64 | (v64 << 8)) & 0x00ff00ff00ff00ffULL);
        };

        return static_cast<unsigned>(read4(a) == unalignedLoad<uint64_t>(b.data())) & static_cast<unsigned>(read4(a + (length % 4)) == unalignedLoad<uint64_t>(b.data() + (length % 4)));
    }
    if (length >= 2) {
        auto read2 = [](const Latin1Character* p) ALWAYS_INLINE_LAMBDA {
            // Copy 16 bits and expand to 32 bits.
            uint16_t v16 = unalignedLoad<uint16_t>(p);
            uint32_t v32 = static_cast<uint32_t>(v16);
            return static_cast<uint32_t>((v32 | (v32 << 8)) & 0x00ff00ffUL);
        };
        return static_cast<unsigned>(read2(a) == unalignedLoad<uint32_t>(b.data())) & static_cast<unsigned>(read2(a + (length % 2)) == unalignedLoad<uint32_t>(b.data() + (length % 2)));
    }
    if (length == 1)
        return *a == b.front();
    return true;
#else
    for (size_t i = 0; i < b.size(); ++i) {
        if (a[i] != b[i])
            return false;
    }
    return true;
#endif
}

NODELETE ALWAYS_INLINE bool equal(const char16_t* a, std::span<const Latin1Character> b)
{
    return equal(b.data(), { a, b.size() });
}

template<OneByteCharacterType CharacterType>
NODELETE ALWAYS_INLINE bool equal(std::span<const CharacterType> a, std::span<const CharacterType> b)
{
    if (a.size() != b.size())
        return false;
    return equal(a.data(), b);
}

template<OneByteCharacterType CharacterType>
NODELETE ALWAYS_INLINE bool equal(std::span<const CharacterType> a, ASCIILiteral b)
{
    return equal(a, byteCast<CharacterType>(b.span()));
}

template<typename StringClassA, typename StringClassB>
NODELETE ALWAYS_INLINE bool equalCommon(const StringClassA& a, const StringClassB& b, unsigned length)
{
    if (!length)
        return true;

    if (a.is8Bit()) {
        auto aSpan = a.span8();
        if (b.is8Bit()) {
            auto bSpan = b.span8();
            return aSpan.front() == bSpan.front() && equal(aSpan.data() + 1, bSpan.subspan(1));
        }
        auto bSpan = b.span16();
        return aSpan.front() == bSpan.front() && equal(aSpan.data() + 1, bSpan.subspan(1));
    }

    auto aSpan = a.span16();
    if (b.is8Bit()) {
        auto bSpan = b.span8();
        return aSpan.front() == bSpan.front() && equal(aSpan.data() + 1, bSpan.subspan(1));
    }
    auto bSpan = b.span16();
    return aSpan.front() == bSpan.front() && equal(aSpan.data() + 1, bSpan.subspan(1));
}

template<typename StringClassA, typename StringClassB>
NODELETE ALWAYS_INLINE bool equalCommon(const StringClassA& a, const StringClassB& b)
{
    unsigned length = a.length();
    if (length != b.length())
        return false;

    return equalCommon(a, b, length);
}

template<typename StringClassA, typename StringClassB>
NODELETE ALWAYS_INLINE bool equalCommon(const StringClassA* a, const StringClassB* b)
{
    if (a == b)
        return true;
    if (!a || !b)
        return false;
    return equal(*a, *b);
}

template<typename StringClass, unsigned length> NODELETE bool equal(const StringClass& a, const char16_t (&codeUnits)[length])
{
    if (a.length() != length)
        return false;

    if (a.is8Bit())
        return equal(a.span8().data(), { codeUnits, length });

    return equal(a.span16().data(), { codeUnits, length });
}

template<typename T>
concept ContainsEncodingAwareSpans = requires(T t)
{
    { t.is8Bit() } -> std::convertible_to<bool>;
    { t.span8() } -> std::convertible_to<std::span<const Latin1Character>>;
    { t.span16() } -> std::convertible_to<std::span<const char16_t>>;
};

template<ContainsEncodingAwareSpans StringClass>
NODELETE bool equal(const StringClass& string, std::span<const char8_t> span)
{
    if (string.is8Bit())
        return Unicode::equal(string.span8(), span);

    return Unicode::equal(string.span16(), span);
}

template<typename CharacterTypeA, typename CharacterTypeB> NODELETE SUPPRESS_NODELETE inline bool equalIgnoringASCIICaseWithLength(std::span<const CharacterTypeA> a, std::span<const CharacterTypeB> b, size_t lengthToCheck)
{
    ASSERT_WITH_SECURITY_IMPLICATION(a.size() >= lengthToCheck);
    ASSERT_WITH_SECURITY_IMPLICATION(b.size() >= lengthToCheck);

#if CPU(ARM64) || CPU(X86_64)
    if constexpr (sizeof(CharacterTypeA) == sizeof(CharacterTypeB)) {
        using UnsignedType = SameSizeUnsignedInteger<CharacterTypeA>;
        constexpr size_t stride = SIMD::stride<UnsignedType>;

        if (lengthToCheck >= stride) {
            auto upperA = SIMD::splat<UnsignedType>('A');
            auto range = SIMD::splat<UnsignedType>(static_cast<UnsignedType>('Z' - 'A'));
            auto caseBit = SIMD::splat<UnsignedType>(0x20);

            auto toLower = [&](auto vec) ALWAYS_INLINE_LAMBDA {
                auto offset = SIMD::sub(vec, upperA);
                auto isUpper = SIMD::lessThanOrEqual(offset, range);
                return SIMD::bitOr(vec, SIMD::bitAnd(isUpper, caseBit));
            };

            size_t i = 0;
            for (; i + stride <= lengthToCheck; i += stride) {
                auto aVec = SIMD::load(std::bit_cast<const UnsignedType*>(a.data() + i));
                auto bVec = SIMD::load(std::bit_cast<const UnsignedType*>(b.data() + i));
                if (SIMD::isNonZero(SIMD::bitNot(SIMD::equal(toLower(aVec), toLower(bVec)))))
                    return false;
            }

            if (i < lengthToCheck) {
                auto aVec = SIMD::load(std::bit_cast<const UnsignedType*>(a.data() + lengthToCheck - stride));
                auto bVec = SIMD::load(std::bit_cast<const UnsignedType*>(b.data() + lengthToCheck - stride));
                if (SIMD::isNonZero(SIMD::bitNot(SIMD::equal(toLower(aVec), toLower(bVec)))))
                    return false;
            }

            return true;
        }
    }
#endif

    for (size_t i = 0; i < lengthToCheck; ++i) {
        if (toASCIILower(a[i]) != toASCIILower(b[i]))
            return false;
    }
    return true;
}

template<typename CharacterTypeA, typename CharacterTypeB> NODELETE inline bool spanHasPrefixIgnoringASCIICase(std::span<const CharacterTypeA> span, std::span<const CharacterTypeB> prefix)
{
    if (span.size() < prefix.size())
        return false;
    return equalIgnoringASCIICaseWithLength(span, prefix, prefix.size());
}

template<typename CharacterTypeA, typename CharacterTypeB>
    requires(TriviallyComparableCodeUnits<CharacterTypeA, CharacterTypeB>)
NODELETE inline bool equalIgnoringASCIICase(std::span<const CharacterTypeA> a, std::span<const CharacterTypeB> b)
{
    return a.size() == b.size() && equalIgnoringASCIICaseWithLength(a, b, a.size());
}

template<OneByteCharacterType CharacterType>
NODELETE inline bool equalIgnoringASCIICase(std::span<const CharacterType> a, ASCIILiteral b)
{
    return equalIgnoringASCIICase(a, byteCast<CharacterType>(b.span()));
}

template<typename StringClassA, typename StringClassB>
NODELETE bool equalIgnoringASCIICaseCommon(const StringClassA& a, const StringClassB& b)
{
    if (a.length() != b.length())
        return false;

    if (a.is8Bit()) {
        if (b.is8Bit())
            return equalIgnoringASCIICaseWithLength(a.span8(), b.span8(), b.length());
        return equalIgnoringASCIICaseWithLength(a.span8(), b.span16(), b.length());
    }
    if (b.is8Bit())
        return equalIgnoringASCIICaseWithLength(a.span16(), b.span8(), b.length());
    return equalIgnoringASCIICaseWithLength(a.span16(), b.span16(), b.length());
}

template<typename StringClassA> NODELETE SUPPRESS_NODELETE bool equalIgnoringASCIICaseCommon(const StringClassA& a, const char* b)
{
    auto bSpan = unsafeSpan(b);
    if (a.length() != bSpan.size())
        return false;
    if (a.is8Bit())
        return equalIgnoringASCIICaseWithLength(a.span8(), bSpan, bSpan.size());
    return equalIgnoringASCIICaseWithLength(a.span16(), bSpan, bSpan.size());
}

template<typename SearchCharacterType, typename MatchCharacterType>
    requires(TriviallyComparableCodeUnits<SearchCharacterType, MatchCharacterType>)
NODELETE size_t findIgnoringASCIICase(std::span<const SearchCharacterType> source, std::span<const MatchCharacterType> matchCharacters, size_t startOffset = 0)
{
    for (size_t offset = startOffset; offset <= source.size() && source.size() - offset >= matchCharacters.size(); ++offset) {
        if (equalIgnoringASCIICaseWithLength(source.subspan(offset), matchCharacters, matchCharacters.size()))
            return offset;
    }
    return notFound;
}

template<OneByteCharacterType CharacterType>
NODELETE size_t findIgnoringASCIICase(std::span<const CharacterType> source, ASCIILiteral matchCharacters)
{
    return findIgnoringASCIICase(source, byteCast<CharacterType>(matchCharacters.span()));
}

template<typename SearchCharacterType, typename MatchCharacterType>
NODELETE bool containsIgnoringASCIICase(std::span<const SearchCharacterType> source, std::span<const MatchCharacterType> matchCharacters)
{
    return findIgnoringASCIICase(source, matchCharacters) != notFound;
}

template<typename CharacterType>
NODELETE bool containsIgnoringASCIICase(std::span<const CharacterType> source, ASCIILiteral matchCharacters)
{
    return containsIgnoringASCIICase(source, byteCast<CharacterType>(matchCharacters.span()));
}

NODELETE SUPPRESS_NODELETE inline size_t findIgnoringASCIICaseWithoutLength(const char* source, const char* matchCharacters)
{
    auto searchSpan = unsafeSpan(source);
    auto matchSpan = unsafeSpan(matchCharacters);

    return matchSpan.size() <= searchSpan.size() ? findIgnoringASCIICase(searchSpan, matchSpan, 0) : notFound;
}

template <typename SearchCharacterType, typename MatchCharacterType>
NODELETE ALWAYS_INLINE static size_t findInner(std::span<const SearchCharacterType> searchCharacters, std::span<const MatchCharacterType> matchCharacters, size_t index)
{
    // Optimization: keep a running hash of the strings,
    // only call equal() if the hashes match.

    // delta is the number of additional times to test; delta == 0 means test only once.
    size_t delta = searchCharacters.size() - matchCharacters.size();

    unsigned searchHash = 0;
    unsigned matchHash = 0;

    for (size_t i = 0; i < matchCharacters.size(); ++i) {
        searchHash += searchCharacters[i];
        matchHash += matchCharacters[i];
    }

    size_t i = 0;
    // keep looping until we match
    while (searchHash != matchHash || !equal(searchCharacters.data() + i, matchCharacters)) {
        if (i == delta)
            return notFound;
        searchHash += searchCharacters[i + matchCharacters.size()];
        searchHash -= searchCharacters[i];
        ++i;
    }
    return index + i;
}

NODELETE WTF_EXPORT_PRIVATE const uint8_t* find8VectorizedImpl(const uint8_t* pointer, uint8_t character, size_t length);

NODELETE SUPPRESS_NODELETE ALWAYS_INLINE const uint8_t* find8(const uint8_t* pointer, uint8_t character, size_t length)
{
    if (length < SIMD::stride<uint8_t>) {
        for (size_t index = 0; index < length; ++index) {
            if (pointer[index] == character)
                return pointer + index;
        }
        return nullptr;
    }

    if (auto index = SIMD::findFirstNonZeroIndex(SIMD::equal(SIMD::load(pointer), SIMD::splat<uint8_t>(character))))
        return pointer + index.value();

    return find8VectorizedImpl(pointer, character, length);
}

template<typename UnsignedType>
NODELETE SUPPRESS_NODELETE ALWAYS_INLINE const UnsignedType* findImpl(const UnsignedType* pointer, UnsignedType character, size_t length)
{
    auto charactersVector = SIMD::splat<UnsignedType>(character);
    auto vectorMatch = [&](auto value) ALWAYS_INLINE_LAMBDA {
        auto mask = SIMD::equal(value, charactersVector);
        return SIMD::findFirstNonZeroIndex(mask);
    };

    auto scalarMatch = [&](auto current) ALWAYS_INLINE_LAMBDA {
        return current == character;
    };

    auto* end = pointer + length;
    auto* cursor = SIMD::find(std::span { pointer, end }, vectorMatch, scalarMatch);
    if (cursor == end)
        return nullptr;
    return cursor;
}

NODELETE ALWAYS_INLINE const uint16_t* find16(const uint16_t* pointer, uint16_t character, size_t length)
{
    return findImpl(pointer, character, length);
}

NODELETE ALWAYS_INLINE const uint32_t* find32(const uint32_t* pointer, uint32_t character, size_t length)
{
    return findImpl(pointer, character, length);
}

template<typename LaneType>
NODELETE SUPPRESS_NODELETE ALWAYS_INLINE const LaneType* find64BitLaneImpl(const LaneType* pointer, LaneType target, size_t length)
{
    static_assert(sizeof(LaneType) == sizeof(uint64_t));
    constexpr size_t scalarThreshold = 4;
    size_t index = 0;
    size_t runway = std::min(scalarThreshold, length);
    for (; index < runway; ++index) {
        if (pointer[index] == target)
            return pointer + index;
    }
    if (runway == length)
        return nullptr;

    constexpr size_t stride = SIMD::stride<LaneType>;
    constexpr size_t unrollFactor = 4;
    constexpr size_t unrolledStride = stride * unrollFactor;

    auto targetsVector = SIMD::splat<LaneType>(target);
    auto* cursor = pointer + index;
    auto* end = pointer + length;

    struct FourVectorMatch {
        simde_uint64x2_t eq0;
        simde_uint64x2_t eq1;
        simde_uint64x2_t eq2;
        simde_uint64x2_t eq3;
        simde_uint64x2_t any;
    };
    auto compareFourVectors = [&](const LaneType* base) ALWAYS_INLINE_LAMBDA -> FourVectorMatch {
        auto eq0 = SIMD::equal(SIMD::load(base), targetsVector);
        auto eq1 = SIMD::equal(SIMD::load(base + stride), targetsVector);
        auto eq2 = SIMD::equal(SIMD::load(base + stride * 2), targetsVector);
        auto eq3 = SIMD::equal(SIMD::load(base + stride * 3), targetsVector);
        return { eq0, eq1, eq2, eq3, SIMD::bitOr(SIMD::bitOr(eq0, eq1), SIMD::bitOr(eq2, eq3)) };
    };
    auto findFirstInFourVectors = [](const LaneType* base, FourVectorMatch match) ALWAYS_INLINE_LAMBDA -> const LaneType* {
        if (auto idx = SIMD::findFirstNonZeroIndex(match.eq0))
            return base + idx.value();
        if (auto idx = SIMD::findFirstNonZeroIndex(match.eq1))
            return base + stride + idx.value();
        if (auto idx = SIMD::findFirstNonZeroIndex(match.eq2))
            return base + stride * 2 + idx.value();
        return base + stride * 3 + SIMD::findFirstNonZeroIndex(match.eq3).value_or(0);
    };

    constexpr size_t wideStride = unrolledStride * 2;
    // Over short runs the wider loop is slower than the one below.
    if (static_cast<size_t>(end - cursor) >= wideStride * 4) {
        const auto* wideEnd = end - wideStride;
        for (; cursor <= wideEnd; cursor += wideStride) {
            auto lo = compareFourVectors(cursor);
            auto hi = compareFourVectors(cursor + unrolledStride);
            if (SIMD::isNonZero(SIMD::bitOr(lo.any, hi.any))) [[unlikely]] {
                if (SIMD::isNonZero(lo.any))
                    return findFirstInFourVectors(cursor, lo);
                return findFirstInFourVectors(cursor + unrolledStride, hi);
            }
        }
    }

    for (; static_cast<size_t>(end - cursor) >= unrolledStride; cursor += unrolledStride) {
        auto match = compareFourVectors(cursor);
        if (SIMD::isNonZero(match.any)) [[unlikely]]
            return findFirstInFourVectors(cursor, match);
    }

    for (; static_cast<size_t>(end - cursor) >= stride; cursor += stride) {
        if (auto idx = SIMD::findFirstNonZeroIndex(SIMD::equal(SIMD::load(cursor), targetsVector)))
            return cursor + idx.value();
    }

    if (cursor < end && *cursor == target)
        return cursor;
    return nullptr;
}

NODELETE SUPPRESS_NODELETE ALWAYS_INLINE const uint64_t* find64(const uint64_t* pointer, uint64_t character, size_t length)
{
    return find64BitLaneImpl(pointer, character, length);
}

NODELETE SUPPRESS_NODELETE ALWAYS_INLINE const uint8_t* reverseFind8(const uint8_t* pointer, uint8_t character, size_t length)
{
    constexpr size_t thresholdLength = 16;

    size_t index = length;
    size_t runway = length > thresholdLength ? length - thresholdLength : 0;
    while (index > runway) {
        --index;
        if (pointer[index] == character)
            return pointer + index;
    }
    if (!runway)
        return nullptr;

#if OS(LINUX) && defined(__GLIBC__)
    return static_cast<const uint8_t*>(memrchr(pointer, character, runway));
#else
    auto charactersVector = SIMD::splat<uint8_t>(character);
    auto vectorMatch = [&](auto value) ALWAYS_INLINE_LAMBDA {
        auto mask = SIMD::equal(value, charactersVector);
        return SIMD::findLastNonZeroIndex(mask);
    };
    auto scalarMatch = [&](auto current) ALWAYS_INLINE_LAMBDA {
        return current == character;
    };
    auto* end = pointer + runway;
    auto* cursor = SIMD::reverseFind<uint8_t>(std::span { pointer, end }, vectorMatch, scalarMatch);
    if (cursor == end)
        return nullptr;
    return cursor;
#endif
}

template<typename UnsignedType>
NODELETE SUPPRESS_NODELETE ALWAYS_INLINE const UnsignedType* reverseFindImpl(const UnsignedType* pointer, UnsignedType character, size_t length)
{
    auto charactersVector = SIMD::splat<UnsignedType>(character);
    auto vectorMatch = [&](auto value) ALWAYS_INLINE_LAMBDA {
        auto mask = SIMD::equal(value, charactersVector);
        return SIMD::findLastNonZeroIndex(mask);
    };

    auto scalarMatch = [&](auto current) ALWAYS_INLINE_LAMBDA {
        return current == character;
    };

    constexpr size_t threshold = 32;
    auto* end = pointer + length;
    auto* cursor = SIMD::reverseFind<UnsignedType, threshold>(std::span { pointer, end }, vectorMatch, scalarMatch);
    if (cursor == end)
        return nullptr;
    return cursor;
}

NODELETE ALWAYS_INLINE const uint16_t* reverseFind16(const uint16_t* pointer, uint16_t character, size_t length)
{
    return reverseFindImpl(pointer, character, length);
}

NODELETE ALWAYS_INLINE const uint32_t* reverseFind32(const uint32_t* pointer, uint32_t character, size_t length)
{
    return reverseFindImpl(pointer, character, length);
}

NODELETE SUPPRESS_NODELETE ALWAYS_INLINE const uint64_t* reverseFind64(const uint64_t* pointer, uint64_t character, size_t length)
{
    constexpr size_t scalarThreshold = 4;
    size_t index = length;
    size_t runway = length > scalarThreshold ? length - scalarThreshold : 0;
    while (index > runway) {
        --index;
        if (pointer[index] == character)
            return pointer + index;
    }
    if (!runway)
        return nullptr;

    constexpr size_t stride = SIMD::stride<uint64_t>;
    constexpr size_t unrollFactor = 4;
    constexpr size_t unrolledStride = stride * unrollFactor;

    auto charactersVector = SIMD::splat<uint64_t>(character);
    auto vectorMatch = [&](auto value) ALWAYS_INLINE_LAMBDA {
        auto mask = SIMD::equal(value, charactersVector);
        return SIMD::findLastNonZeroIndex(mask);
    };

    auto* begin = pointer;
    auto* cursor = pointer + runway;

    while (cursor >= begin + unrolledStride) {
        cursor -= unrolledStride;
        auto v0 = SIMD::load(cursor);
        auto v1 = SIMD::load(cursor + stride);
        auto v2 = SIMD::load(cursor + stride * 2);
        auto v3 = SIMD::load(cursor + stride * 3);

        if (auto idx = vectorMatch(v3))
            return cursor + stride * 3 + idx.value();
        if (auto idx = vectorMatch(v2))
            return cursor + stride * 2 + idx.value();
        if (auto idx = vectorMatch(v1))
            return cursor + stride + idx.value();
        if (auto idx = vectorMatch(v0))
            return cursor + idx.value();
    }

    while (cursor >= begin + stride) {
        cursor -= stride;
        if (auto idx = vectorMatch(SIMD::load(cursor)))
            return cursor + idx.value();
    }

    if (cursor > begin) {
        if (auto idx = vectorMatch(SIMD::load(begin)))
            return begin + idx.value();
    }

    return nullptr;
}

NODELETE ALWAYS_INLINE const Float16* reverseFindFloat16(const Float16* pointer, Float16 target, size_t length)
{
    for (size_t index = length; index--;) {
        if (pointer[index] == target)
            return pointer + index;
    }
    return nullptr;
}

NODELETE SUPPRESS_NODELETE ALWAYS_INLINE const float* reverseFindFloat(const float* pointer, float target, size_t length)
{
    constexpr size_t scalarThreshold = 8;
    size_t index = length;
    size_t runway = length > scalarThreshold ? length - scalarThreshold : 0;
    while (index > runway) {
        --index;
        if (pointer[index] == target)
            return pointer + index;
    }
    if (!runway)
        return nullptr;

    constexpr size_t stride = SIMD::stride<float>;
    constexpr size_t unrollFactor = 4;
    constexpr size_t unrolledStride = stride * unrollFactor;

    simde_float32x4_t targetsVector = simde_vdupq_n_f32(target);
    auto vectorMatch = [&](simde_float32x4_t value) ALWAYS_INLINE_LAMBDA {
        simde_uint32x4_t mask = simde_vceqq_f32(value, targetsVector);
        return SIMD::findLastNonZeroIndex(mask);
    };

    auto* begin = pointer;
    auto* cursor = pointer + runway;

    while (cursor >= begin + unrolledStride) {
        cursor -= unrolledStride;
        auto v0 = SIMD::load(cursor);
        auto v1 = SIMD::load(cursor + stride);
        auto v2 = SIMD::load(cursor + stride * 2);
        auto v3 = SIMD::load(cursor + stride * 3);

        if (auto idx = vectorMatch(v3))
            return cursor + stride * 3 + idx.value();
        if (auto idx = vectorMatch(v2))
            return cursor + stride * 2 + idx.value();
        if (auto idx = vectorMatch(v1))
            return cursor + stride + idx.value();
        if (auto idx = vectorMatch(v0))
            return cursor + idx.value();
    }

    while (cursor >= begin + stride) {
        cursor -= stride;
        if (auto idx = vectorMatch(simde_vld1q_f32(cursor)))
            return cursor + idx.value();
    }

    if (cursor > begin) {
        if (auto idx = vectorMatch(simde_vld1q_f32(begin)))
            return begin + idx.value();
    }

    return nullptr;
}

NODELETE SUPPRESS_NODELETE ALWAYS_INLINE const double* reverseFindDouble(const double* pointer, double target, size_t length)
{
    constexpr size_t scalarThreshold = 4;
    size_t index = length;
    size_t runway = length > scalarThreshold ? length - scalarThreshold : 0;
    while (index > runway) {
        --index;
        if (pointer[index] == target)
            return pointer + index;
    }
    if (!runway)
        return nullptr;

    constexpr size_t stride = SIMD::stride<double>;
    constexpr size_t unrollFactor = 4;
    constexpr size_t unrolledStride = stride * unrollFactor;

    simde_float64x2_t targetsVector = simde_vdupq_n_f64(target);
    auto vectorMatch = [&](simde_float64x2_t value) ALWAYS_INLINE_LAMBDA {
        simde_uint64x2_t mask = simde_vceqq_f64(value, targetsVector);
        return SIMD::findLastNonZeroIndex(mask);
    };

    auto* begin = pointer;
    auto* cursor = pointer + runway;

    while (cursor >= begin + unrolledStride) {
        cursor -= unrolledStride;
        auto v0 = SIMD::load(cursor);
        auto v1 = SIMD::load(cursor + stride);
        auto v2 = SIMD::load(cursor + stride * 2);
        auto v3 = SIMD::load(cursor + stride * 3);

        if (auto idx = vectorMatch(v3))
            return cursor + stride * 3 + idx.value();
        if (auto idx = vectorMatch(v2))
            return cursor + stride * 2 + idx.value();
        if (auto idx = vectorMatch(v1))
            return cursor + stride + idx.value();
        if (auto idx = vectorMatch(v0))
            return cursor + idx.value();
    }

    while (cursor >= begin + stride) {
        cursor -= stride;
        if (auto idx = vectorMatch(SIMD::load(cursor)))
            return cursor + idx.value();
    }

    if (cursor > begin) {
        if (auto idx = vectorMatch(SIMD::load(begin)))
            return begin + idx.value();
    }

    return nullptr;
}

NODELETE SUPPRESS_NODELETE ALWAYS_INLINE const double* findNaN(const double* pointer, size_t length)
{
    constexpr size_t scalarThreshold = 4;
    size_t index = 0;
    size_t runway = std::min(scalarThreshold, length);
    for (; index < runway; ++index) {
        double value = pointer[index];
        if (value != value)
            return pointer + index;
    }
    if (runway == length)
        return nullptr;

    constexpr size_t stride = SIMD::stride<double>;
    constexpr size_t unrollFactor = 4;
    constexpr size_t unrolledStride = stride * unrollFactor;

    // NaN is the only IEEE 754 value for which self-compare yields false.
    // fcmeq(v, v) produces all-zero lanes for NaN and all-one lanes otherwise.
    auto vectorMatch = [](simde_float64x2_t value) ALWAYS_INLINE_LAMBDA {
        return SIMD::findFirstNonZeroIndex(SIMD::bitNot(SIMD::equal(value, value)));
    };

    auto* cursor = pointer + index;
    auto* end = pointer + length;

    // Common case: all doubles are ordered (dense array). AND the fcmeq results
    // together and take a single branch; if every lane stayed all-ones we skip
    // the per-vector work entirely. This avoids per-vector bitNot and branch on
    // the hot path.
    for (; cursor + unrolledStride <= end; cursor += unrolledStride) {
        auto v0 = SIMD::load(cursor);
        auto v1 = SIMD::load(cursor + stride);
        auto v2 = SIMD::load(cursor + stride * 2);
        auto v3 = SIMD::load(cursor + stride * 3);

        auto eq0 = SIMD::equal(v0, v0);
        auto eq1 = SIMD::equal(v1, v1);
        auto eq2 = SIMD::equal(v2, v2);
        auto eq3 = SIMD::equal(v3, v3);

        auto merged = SIMD::bitAnd(eq0, eq1, eq2, eq3);
        if (SIMD::isNonZero(SIMD::bitNot(merged))) [[unlikely]] {
            if (auto idx = SIMD::findFirstNonZeroIndex(SIMD::bitNot(eq0)))
                return cursor + idx.value();
            if (auto idx = SIMD::findFirstNonZeroIndex(SIMD::bitNot(eq1)))
                return cursor + stride + idx.value();
            if (auto idx = SIMD::findFirstNonZeroIndex(SIMD::bitNot(eq2)))
                return cursor + stride * 2 + idx.value();
            return cursor + stride * 3 + SIMD::findFirstNonZeroIndex(SIMD::bitNot(eq3)).value();
        }
    }

    for (; cursor + stride <= end; cursor += stride) {
        if (auto idx = vectorMatch(SIMD::load(cursor)))
            return cursor + idx.value();
    }

    if (cursor < end) {
        if (auto idx = vectorMatch(SIMD::load(end - stride)))
            return end - stride + idx.value();
    }

    return nullptr;
}

NODELETE ALWAYS_INLINE const Float16* findFloat16(const Float16* pointer, Float16 target, size_t length)
{
    for (size_t index = 0; index < length; ++index) {
        if (pointer[index] == target)
            return pointer + index;
    }
    return nullptr;
}

NODELETE WTF_EXPORT_PRIVATE const float* findFloatAlignedImpl(const float* pointer, float target, size_t length);

#if CPU(ARM64)
NODELETE SUPPRESS_NODELETE ALWAYS_INLINE const float* findFloat(const float* pointer, float target, size_t length)
{
    constexpr size_t thresholdLength = 32;
    static_assert(!(thresholdLength % (16 / sizeof(float))), "length threshold should be16-byte aligned to make floatFindAlignedImpl simpler");

    uintptr_t unaligned = reinterpret_cast<uintptr_t>(pointer) & 0xf;

    size_t index = 0;
    size_t runway = std::min(thresholdLength - (unaligned / sizeof(float)), length);
    for (; index < runway; ++index) {
        if (pointer[index] == target)
            return pointer + index;
    }
    if (runway == length)
        return nullptr;

    ASSERT(index < length);
    return findFloatAlignedImpl(pointer + index, target, length - index);
}
#else
NODELETE ALWAYS_INLINE const float* findFloat(const float* pointer, float target, size_t length)
{
    for (size_t index = 0; index < length; ++index) {
        if (pointer[index] == target)
            return pointer + index;
    }
    return nullptr;
}
#endif

NODELETE SUPPRESS_NODELETE ALWAYS_INLINE const double* findDouble(const double* pointer, double target, size_t length)
{
    return find64BitLaneImpl(pointer, target, length);
}

NODELETE WTF_EXPORT_PRIVATE const Latin1Character* find8NonASCIIAlignedImpl(std::span<const Latin1Character>);
NODELETE WTF_EXPORT_PRIVATE const char16_t* find16NonASCIIAlignedImpl(std::span<const char16_t>);

NODELETE WTF_EXPORT_PRIVATE bool isWellFormedUTF16(std::span<const char16_t>);
NODELETE WTF_EXPORT_PRIVATE void toWellFormedUTF16(std::span<const char16_t> input, std::span<char16_t> output);

NODELETE SUPPRESS_NODELETE ALWAYS_INLINE const Latin1Character* find8NonASCII(std::span<const Latin1Character> data)
{
    constexpr size_t thresholdLength = 16;
    static_assert(!(thresholdLength % (16 / sizeof(Latin1Character))), "length threshold should be 16-byte aligned to make find8NonASCIIAlignedImpl simpler");
    auto* pointer = data.data();
    auto length = data.size();
    uintptr_t unaligned = reinterpret_cast<uintptr_t>(pointer) & 0xf;

    size_t index = 0;
    size_t runway = std::min(thresholdLength - (unaligned / sizeof(Latin1Character)), length);
    for (; index < runway; ++index) {
        if (!isASCII(pointer[index]))
            return pointer + index;
    }
    if (runway == length)
        return nullptr;

    ASSERT(index < length);
    return find8NonASCIIAlignedImpl({ pointer + index, length - index });
}

NODELETE SUPPRESS_NODELETE ALWAYS_INLINE const char16_t* find16NonASCII(std::span<const char16_t> data)
{
    constexpr size_t thresholdLength = 16;
    static_assert(!(thresholdLength % (16 / sizeof(char16_t))), "length threshold should be 16-byte aligned to make find16NonASCIIAlignedImpl simpler");
    auto* pointer = data.data();
    auto length = data.size();
    uintptr_t unaligned = reinterpret_cast<uintptr_t>(pointer) & 0xf;

    size_t index = 0;
    size_t runway = std::min(thresholdLength - (unaligned / sizeof(char16_t)), length);
    for (; index < runway; ++index) {
        if (!isASCII(pointer[index]))
            return pointer + index;
    }
    if (runway == length)
        return nullptr;

    ASSERT(index < length);
    return find16NonASCIIAlignedImpl({ pointer + index, length - index });
}

template<typename T> concept IsFindableCharacter = std::is_integral_v<T> || std::same_as<T, Latin1Character>;

template<IsFindableCharacter CharacterType1, IsFindableCharacter CharacterType2>
    requires (sizeof(CharacterType1) == sizeof(CharacterType2))
NODELETE inline size_t find(std::span<const CharacterType1> characters, CharacterType2 matchCharacter, size_t index = 0)
{
    if constexpr (sizeof(CharacterType1) == 1) {
        if (index >= characters.size())
            return notFound;
        auto* result = reinterpret_cast<const CharacterType1*>(find8(std::bit_cast<const uint8_t*>(characters.data() + index), matchCharacter, characters.size() - index));
        ASSERT(!result || static_cast<unsigned>(result - characters.data()) >= index);
        if (result)
            return result - characters.data();
        return notFound;
    }

    if constexpr (sizeof(CharacterType1) == 2) {
        if (index >= characters.size())
            return notFound;
        auto* result = reinterpret_cast<const CharacterType1*>(find16(std::bit_cast<const uint16_t*>(characters.data() + index), matchCharacter, characters.size() - index));
        ASSERT(!result || static_cast<unsigned>(result - characters.data()) >= index);
        if (result)
            return result - characters.data();
        return notFound;
    }

    while (index < characters.size()) {
        if (characters[index] == matchCharacter)
            return index;
        ++index;
    }
    return notFound;
}

NODELETE ALWAYS_INLINE size_t find(std::span<const char16_t> characters, Latin1Character matchCharacter, size_t index = 0)
{
    return find(characters, static_cast<char16_t>(matchCharacter), index);
}

NODELETE inline size_t find(std::span<const Latin1Character> characters, char16_t matchCharacter, size_t index = 0)
{
    if (!isLatin1(matchCharacter))
        return notFound;
    return find(characters, static_cast<Latin1Character>(matchCharacter), index);
}

template<OneByteCharacterType CharacterType>
NODELETE inline size_t find(std::span<const CharacterType> characters, ASCIILiteral matchCharacters)
{
    return find(characters, byteCast<CharacterType>(matchCharacters.span()));
}

template<IsFindableCharacter CharacterType1, IsFindableCharacter CharacterType2>
NODELETE inline bool contains(std::span<const CharacterType1> characters, CharacterType2 matchCharacter, size_t index = 0)
{
    return find(characters, matchCharacter, index) != notFound;
}

template<OneByteCharacterType CharacterType>
NODELETE inline bool contains(std::span<const CharacterType> characters, ASCIILiteral matchCharacters)
{
    return contains(characters, byteCast<CharacterType>(matchCharacters.span()));
}

template <typename SearchCharacterType, typename MatchCharacterType>
NODELETE SUPPRESS_NODELETE ALWAYS_INLINE static size_t reverseFindInner(std::span<const SearchCharacterType> searchCharacters, std::span<const MatchCharacterType> matchCharacters, size_t start)
{
    if (searchCharacters.size() < matchCharacters.size())
        return notFound;

    // Optimization: keep a running hash of the strings,
    // only call equal if the hashes match.

    // delta is the number of additional times to test; delta == 0 means test only once.
    size_t delta = std::min(start, searchCharacters.size() - matchCharacters.size());

    unsigned searchHash = 0;
    unsigned matchHash = 0;
    for (size_t i = 0; i < matchCharacters.size(); ++i) {
        searchHash += searchCharacters[delta + i];
        matchHash += matchCharacters[i];
    }

    // keep looping until we match
    while (searchHash != matchHash || !equal(searchCharacters.data() + delta, matchCharacters)) {
        if (!delta)
            return notFound;
        --delta;
        searchHash -= searchCharacters[delta + matchCharacters.size()];
        searchHash += searchCharacters[delta];
    }
    return delta;
}

template<typename SearchCharacterType, typename MatchCharacterType>
    requires(TriviallyComparableCodeUnits<SearchCharacterType, MatchCharacterType>)
ALWAYS_INLINE static size_t reverseFind(std::span<const SearchCharacterType> searchCharacters, std::span<const MatchCharacterType> matchCharacters)
{
    return reverseFindInner(searchCharacters, matchCharacters, std::numeric_limits<size_t>::max());
}

template<OneByteCharacterType CharacterType>
ALWAYS_INLINE static size_t reverseFind(std::span<const CharacterType> searchCharacters, ASCIILiteral matchCharacters)
{
    return reverseFind(searchCharacters, byteCast<CharacterType>(matchCharacters.span()));
}

template<typename CharT, typename OneByteCharT>
concept SearchableStringByOneByteCharacter =
    sizeof(OneByteCharT) == 1
    && (std::is_same_v<std::remove_const_t<CharT>, std::remove_const_t<OneByteCharT>>
    || std::is_same_v<std::remove_const_t<OneByteCharT>, Latin1Character>);

template<typename CharacterType, typename OneByteCharacterType>
    requires SearchableStringByOneByteCharacter<CharacterType, OneByteCharacterType>
NODELETE SUPPRESS_NODELETE inline bool equalLettersIgnoringASCIICaseWithLength(std::span<const CharacterType> characters, std::span<const OneByteCharacterType> lowercaseLetters, size_t length)
{
    ASSERT_WITH_SECURITY_IMPLICATION(characters.size() >= length);
    ASSERT_WITH_SECURITY_IMPLICATION(lowercaseLetters.size() >= length);

#if CPU(ARM64) || CPU(X86_64)
    if constexpr (sizeof(CharacterType) == sizeof(OneByteCharacterType)) {
        using UnsignedType = SameSizeUnsignedInteger<CharacterType>;
        constexpr size_t stride = SIMD::stride<UnsignedType>;

        if (length >= stride) {
            auto caseBit = SIMD::splat<UnsignedType>(0x20);

            size_t i = 0;
            for (; i + stride <= length; i += stride) {
                auto charVec = SIMD::load(std::bit_cast<const UnsignedType*>(characters.data() + i));
                auto lowerVec = SIMD::load(std::bit_cast<const UnsignedType*>(lowercaseLetters.data() + i));
                auto charLowered = SIMD::bitOr(charVec, caseBit);
                if (SIMD::isNonZero(SIMD::bitNot(SIMD::equal(charLowered, lowerVec))))
                    return false;
            }

            if (i < length) {
                auto charVec = SIMD::load(std::bit_cast<const UnsignedType*>(characters.data() + length - stride));
                auto lowerVec = SIMD::load(std::bit_cast<const UnsignedType*>(lowercaseLetters.data() + length - stride));
                auto charLowered = SIMD::bitOr(charVec, caseBit);
                if (SIMD::isNonZero(SIMD::bitNot(SIMD::equal(charLowered, lowerVec))))
                    return false;
            }

            return true;
        }
    }
#endif

    for (size_t i = 0; i < length; ++i) {
        if (!isASCIIAlphaCaselessEqual(characters[i], lowercaseLetters[i]))
            return false;
    }
    return true;
}

template<typename CharacterType> NODELETE inline bool equalLettersIgnoringASCIICase(std::span<const CharacterType> characters, std::span<const Latin1Character> lowercaseLetters)
{
    return characters.size() == lowercaseLetters.size() && equalLettersIgnoringASCIICaseWithLength(characters, lowercaseLetters, lowercaseLetters.size());
}

template<typename CharacterType> NODELETE inline bool equalLettersIgnoringASCIICase(std::span<const CharacterType> characters, std::span<const char> lowercaseLetters)
{
    return equalLettersIgnoringASCIICase(characters, byteCast<Latin1Character>(lowercaseLetters));
}

template<typename CharacterType> NODELETE inline bool equalLettersIgnoringASCIICase(std::span<const CharacterType> characters, ASCIILiteral lowercaseLetters)
{
    return equalLettersIgnoringASCIICase(characters, lowercaseLetters.span8());
}

template<typename StringClass> NODELETE bool inline hasPrefixWithLettersIgnoringASCIICaseCommon(const StringClass& string, std::span<const Latin1Character> lowercaseLetters)
{
#if ASSERT_ENABLED
    ASSERT(lowercaseLetters.front());
    for (auto lowercaseLetter : lowercaseLetters)
        ASSERT(!lowercaseLetter || toASCIILowerUnchecked(lowercaseLetter) == lowercaseLetter);
#endif
    ASSERT_WITH_SECURITY_IMPLICATION(string.length() >= lowercaseLetters.size());

    if (string.is8Bit())
        return equalLettersIgnoringASCIICaseWithLength(string.span8(), lowercaseLetters, lowercaseLetters.size());
    return equalLettersIgnoringASCIICaseWithLength(string.span16(), lowercaseLetters, lowercaseLetters.size());
}

// This is intentionally not marked inline because it's used often and is not speed-critical enough to want it inlined everywhere.
template<typename StringClass> NODELETE bool equalLettersIgnoringASCIICaseCommon(const StringClass& string, std::span<const Latin1Character> literal)
{
    if (string.length() != literal.size())
        return false;
    return hasPrefixWithLettersIgnoringASCIICaseCommon(string, literal);
}

template<typename SearchCharacterType, typename MatchCharacterType>
    requires(TriviallyComparableCodeUnits<SearchCharacterType, MatchCharacterType>)
NODELETE bool startsWith(std::span<const SearchCharacterType> string, std::span<const MatchCharacterType> prefix)
{
    if (prefix.size() > string.size())
        return false;

    return equal(string.data(), prefix);
}

template<OneByteCharacterType CharacterType>
NODELETE bool startsWith(std::span<const CharacterType> string, ASCIILiteral prefix)
{
    return startsWith(string, byteCast<CharacterType>(prefix.span()));
}

template<typename SearchCharacterType, typename MatchCharacterType>
    requires(TriviallyComparableCodeUnits<SearchCharacterType, MatchCharacterType>)
NODELETE bool endsWith(std::span<const SearchCharacterType> string, std::span<const MatchCharacterType> suffix)
{
    unsigned suffixSize = suffix.size();
    unsigned referenceSize = string.size();
    if (suffixSize > referenceSize)
        return false;

    unsigned startOffset = referenceSize - suffixSize;

    return equal(string.subspan(startOffset).data(), suffix);
}

template<OneByteCharacterType CharacterType>
NODELETE bool endsWith(std::span<const CharacterType> string, ASCIILiteral suffix)
{
    return endsWith(string, byteCast<CharacterType>(suffix.span()));
}

template<typename SearchCharacterType, typename MatchCharacterType>
    requires(TriviallyComparableCodeUnits<SearchCharacterType, MatchCharacterType>)
NODELETE bool endsWithLettersIgnoringASCIICaseCommon(std::span<const SearchCharacterType> string, std::span<const MatchCharacterType> suffix)
{
    unsigned suffixLength = suffix.size();
    unsigned referenceLength = string.size();
    if (suffixLength > referenceLength)
        return false;

    unsigned startOffset = referenceLength - suffixLength;

    return equalIgnoringASCIICaseWithLength(string.subspan(startOffset), suffix, suffixLength);
}

template<typename SearchCharacterType, typename MatchCharacterType>
    requires(TriviallyComparableCodeUnits<SearchCharacterType, MatchCharacterType>)
NODELETE bool endsWithLettersIgnoringASCIICase(std::span<const SearchCharacterType> string, std::span<const MatchCharacterType> suffix)
{
    return endsWithLettersIgnoringASCIICaseCommon(string, suffix);
}

template<OneByteCharacterType CharacterType>
NODELETE bool endsWithLettersIgnoringASCIICase(std::span<const CharacterType> string, ASCIILiteral suffix)
{
    return endsWithLettersIgnoringASCIICase(string, byteCast<CharacterType>(suffix.span()));
}

template<typename SearchCharacterType, typename MatchCharacterType>
    requires(TriviallyComparableCodeUnits<SearchCharacterType, MatchCharacterType>)
NODELETE bool startsWithLettersIgnoringASCIICaseCommon(std::span<const SearchCharacterType> string, std::span<const MatchCharacterType> prefix)
{
    if (prefix.empty())
        return true;
    if (string.size() < prefix.size())
        return false;
    return equalLettersIgnoringASCIICaseWithLength(string, prefix, prefix.size());
}

template<typename SearchCharacterType, typename MatchCharacterType>
    requires(TriviallyComparableCodeUnits<SearchCharacterType, MatchCharacterType>)
NODELETE bool startsWithLettersIgnoringASCIICase(std::span<const SearchCharacterType> string, std::span<const MatchCharacterType> prefix)
{
    return startsWithLettersIgnoringASCIICaseCommon(string, prefix);
}

template<OneByteCharacterType CharacterType>
NODELETE bool startsWithLettersIgnoringASCIICase(std::span<const CharacterType> string, ASCIILiteral prefix)
{
    return startsWithLettersIgnoringASCIICase(string, byteCast<CharacterType>(prefix.span()));
}

template<typename StringClass> NODELETE bool startsWithLettersIgnoringASCIICaseCommon(const StringClass& string, std::span<const Latin1Character> prefix)
{
    if (prefix.empty())
        return true;
    if (string.length() < prefix.size())
        return false;
    return hasPrefixWithLettersIgnoringASCIICaseCommon(string, prefix);
}

template<typename StringClass> inline bool equalLettersIgnoringASCIICaseCommon(const StringClass& string, ASCIILiteral literal)
{
    return equalLettersIgnoringASCIICaseCommon(string, literal.span8());
}

template<typename StringClass> inline bool startsWithLettersIgnoringASCIICaseCommon(const StringClass& string, ASCIILiteral literal)
{
    return startsWithLettersIgnoringASCIICaseCommon(string, literal.span8());
}

SUPPRESS_NODELETE inline bool equalIgnoringASCIICase(const char* a, const char* b)
{
    return equalIgnoringASCIICase(unsafeSpan(a), unsafeSpan(b));
}

inline bool equalLettersIgnoringASCIICase(ASCIILiteral a, ASCIILiteral b)
{
    return equalLettersIgnoringASCIICase(a.span8(), b.span8());
}

inline bool equalIgnoringASCIICase(const char* string, ASCIILiteral literal)
{
    return equalIgnoringASCIICase(unsafeSpan(string), literal.span());
}

inline bool equalIgnoringASCIICase(ASCIILiteral a, ASCIILiteral b)
{
    return equalIgnoringASCIICase(a.span8(), b.span8());
}

template<typename ElementType>
ALWAYS_INLINE void copyElements(std::span<ElementType> destinationSpan, std::span<const ElementType> sourceSpan)
{
    ASSERT(!spansOverlap(destinationSpan, sourceSpan));
    RELEASE_ASSERT(destinationSpan.size() >= sourceSpan.size());
    auto* __restrict destination = destinationSpan.data();
    auto* __restrict source = sourceSpan.data();
    if (sourceSpan.size() == 1) {
        *destination = *source;
        return;
    }

    // memcpy cannot inline itself for a count it does not know, and copies short enough to pass
    // through a few registers are common enough here to be worth keeping out of libc.
    constexpr size_t maxInlineCopySize = 32;
    size_t count = sourceSpan.size_bytes();
    if (isInRange<size_t>(count, 2, maxInlineCopySize)) {
        copySmallMemory<2, maxInlineCopySize>(reinterpret_cast<uint8_t*>(destination), reinterpret_cast<const uint8_t*>(source), count);
        return;
    }
    if (count)
        std::memcpy(destination, source, count); // NOLINT
}

ALWAYS_INLINE void widen4Elements(uint16_t* destination, const uint8_t* source)
{
    simde_uint8x8_t bytes = simde_vreinterpret_u8_u32(simde_vdup_n_u32(unalignedLoad<uint32_t>(source)));
    simde_vst1_u16(destination, simde_vget_low_u16(simde_vmovl_u8(bytes)));
}

ALWAYS_INLINE void widen8Elements(uint16_t* destination, const uint8_t* source)
{
    simde_vst1q_u16(destination, simde_vmovl_u8(simde_vld1_u8(source)));
}

template<size_t maximumLength>
ALWAYS_INLINE void copySmallMemoryWidening(uint16_t* __restrict destination, const uint8_t* __restrict source, size_t length)
{
    static_assert(maximumLength <= 4 * 8);
    ASSERT(length >= 2 && length <= maximumLength);

    if (length < 4) {
        destination[0] = source[0];
        destination[1] = source[1];
        destination[length - 1] = source[length - 1];
        return;
    }
    if (length < 8) {
        widen4Elements(destination, source);
        widen4Elements(destination + length - 4, source + length - 4);
        return;
    }
    widen8Elements(destination, source);
    if (length > 16) {
        widen8Elements(destination + 8, source + 8);
        widen8Elements(destination + length - 16, source + length - 16);
    }
    widen8Elements(destination + length - 8, source + length - 8);
}

inline void copyElements(std::span<uint16_t> destinationSpan, std::span<const uint8_t> sourceSpan)
{
    ASSERT(!spansOverlap(destinationSpan, sourceSpan));
    RELEASE_ASSERT(destinationSpan.size() >= sourceSpan.size());
    auto* __restrict destination = destinationSpan.data();
    auto* __restrict source = sourceSpan.data();
    size_t length = sourceSpan.size();

    if (length == 1) {
        *destination = *source;
        return;
    }
    constexpr size_t maxInlineCopyLength = 32;
    if (isInRange<size_t>(length, 2, maxInlineCopyLength)) {
        copySmallMemoryWidening<maxInlineCopyLength>(destination, source, length);
        return;
    }

#if CPU(ARM64)
    const auto* end = destination + length;

    // Process 64 bytes at a time using NEON.
    if (length >= 64) {
        const auto* simdEnd = destination + (length & ~63);
        do {
            // Load 64 bytes (4x uint8x16_t).
            simde_uint8x16_t bytes0 = simde_vld1q_u8(source);
            simde_uint8x16_t bytes1 = simde_vld1q_u8(source + 16);
            simde_uint8x16_t bytes2 = simde_vld1q_u8(source + 32);
            simde_uint8x16_t bytes3 = simde_vld1q_u8(source + 48);
            source += 64;

            // Zero-extend uint8 to uint16 using vmovl (widening move).
            simde_uint16x8_t wide0Lo = simde_vmovl_u8(simde_vget_low_u8(bytes0));
            simde_uint16x8_t wide0Hi = simde_vmovl_u8(simde_vget_high_u8(bytes0));
            simde_uint16x8_t wide1Lo = simde_vmovl_u8(simde_vget_low_u8(bytes1));
            simde_uint16x8_t wide1Hi = simde_vmovl_u8(simde_vget_high_u8(bytes1));
            simde_uint16x8_t wide2Lo = simde_vmovl_u8(simde_vget_low_u8(bytes2));
            simde_uint16x8_t wide2Hi = simde_vmovl_u8(simde_vget_high_u8(bytes2));
            simde_uint16x8_t wide3Lo = simde_vmovl_u8(simde_vget_low_u8(bytes3));
            simde_uint16x8_t wide3Hi = simde_vmovl_u8(simde_vget_high_u8(bytes3));

            // Store 128 bytes (64 uint16_t values)
            simde_vst1q_u16(destination, wide0Lo);
            simde_vst1q_u16(destination + 8, wide0Hi);
            simde_vst1q_u16(destination + 16, wide1Lo);
            simde_vst1q_u16(destination + 24, wide1Hi);
            simde_vst1q_u16(destination + 32, wide2Lo);
            simde_vst1q_u16(destination + 40, wide2Hi);
            simde_vst1q_u16(destination + 48, wide3Lo);
            simde_vst1q_u16(destination + 56, wide3Hi);
            destination += 64;
        } while (destination != simdEnd);
    }

    // Handle remaining elements.
    while (destination != end)
        *destination++ = *source++;
#else
    for (unsigned i = 0; i < length; ++i)
        destination[i] = source[i];
#endif
}

inline void copyElements(std::span<uint8_t> destinationSpan, std::span<const uint16_t> sourceSpan)
{
    ASSERT(!spansOverlap(destinationSpan, sourceSpan));
    RELEASE_ASSERT(destinationSpan.size() >= sourceSpan.size());
    auto* __restrict destination = destinationSpan.data();
    auto* __restrict source = sourceSpan.data();
    size_t length = sourceSpan.size();

#if CPU(X86_SSE2)
    const uintptr_t memoryAccessSize = 16; // Memory accesses on 16 byte (128 bit) alignment
    const uintptr_t memoryAccessMask = memoryAccessSize - 1;

    unsigned i = 0;
    for (; i < length && !isAlignedTo<memoryAccessMask>(&source[i]); ++i)
        destination[i] = source[i];

    const uintptr_t sourceLoadSize = 32; // Process 32 bytes (16 uint16_ts) each iteration
    const unsigned utf16CodeUnitsPerLoop = sourceLoadSize / sizeof(uint16_t);
    if (length > utf16CodeUnitsPerLoop) {
        const unsigned endLength = length - utf16CodeUnitsPerLoop + 1;
        for (; i < endLength; i += utf16CodeUnitsPerLoop) {
            __m128i first8Uint16s = _mm_load_si128(reinterpret_cast<const __m128i*>(&source[i]));
            __m128i second8Uint16s = _mm_load_si128(reinterpret_cast<const __m128i*>(&source[i+8]));
            __m128i packedChars = _mm_packus_epi16(first8Uint16s, second8Uint16s);
            _mm_storeu_si128(reinterpret_cast<__m128i*>(&destination[i]), packedChars);
        }
    }

    for (; i < length; ++i)
        destination[i] = source[i];
#elif CPU(ARM64) && CPU(ADDRESS64) && !ASSERT_ENABLED
    const uint8_t* const end = destination + length;
    const uintptr_t memoryAccessSize = 16;

    if (length >= memoryAccessSize) {
        const uintptr_t memoryAccessMask = memoryAccessSize - 1;

        // Vector interleaved unpack, we only store the lower 8 bits.
        const uintptr_t lengthLeft = end - destination;
        const uint8_t* const simdEnd = destination + (lengthLeft & ~memoryAccessMask);
        do {
            __asm__(
                "ld2   { v0.16B, v1.16B }, [%[SOURCE]], #32\n\t"
                "st1   { v0.16B }, [%[DESTINATION]], #16\n\t"
                : [SOURCE]"+r" (source), [DESTINATION]"+r" (destination)
                :
                : "memory", "v0", "v1");
        } while (destination != simdEnd);
    }

    while (destination != end)
        *destination++ = static_cast<uint8_t>(*source++);
#elif CPU(ARM_NEON) && !ASSERT_ENABLED
    const uint8_t* const end = destination + length;
    const uintptr_t memoryAccessSize = 8;

    if (length >= (2 * memoryAccessSize) - 1) {
        // Prefix: align dst on 64 bits.
        const uintptr_t memoryAccessMask = memoryAccessSize - 1;
        while (!isAlignedTo<memoryAccessMask>(destination))
            *destination++ = static_cast<uint8_t>(*source++);

        // Vector interleaved unpack, we only store the lower 8 bits.
        const uintptr_t lengthLeft = end - destination;
        const uint8_t* const simdEnd = end - (lengthLeft % memoryAccessSize);
        do {
            __asm__(
                "vld2.8   { d0-d1 }, [%[SOURCE]] !\n\t"
                "vst1.8   { d0 }, [%[DESTINATION],:64] !\n\t"
                : [SOURCE]"+r" (source), [DESTINATION]"+r" (destination)
                :
                : "memory", "d0", "d1");
        } while (destination != simdEnd);
    }

    while (destination != end)
        *destination++ = static_cast<uint8_t>(*source++);
#else
    for (unsigned i = 0; i < length; ++i)
        destination[i] = static_cast<uint8_t>(source[i]);
#endif
}

inline void copyElements(std::span<uint16_t> destinationSpan, std::span<const uint32_t> sourceSpan)
{
    ASSERT(!spansOverlap(destinationSpan, sourceSpan));
    RELEASE_ASSERT(destinationSpan.size() >= sourceSpan.size());
    auto* __restrict destination = destinationSpan.data();
    auto* __restrict source = sourceSpan.data();
    size_t length = sourceSpan.size();

    const auto* end = destination + length;
#if CPU(ARM64) && CPU(ADDRESS64)
    const uintptr_t memoryAccessSize = 32 / sizeof(uint32_t);
    if (length >= memoryAccessSize) {
        const uintptr_t memoryAccessMask = memoryAccessSize - 1;
        const uintptr_t lengthLeft = end - destination;
        const auto* const simdEnd = destination + (lengthLeft & ~memoryAccessMask);
        // Use ld2 to load lower 16bit of 8 uint32_t.
        do {
            __asm__(
                "ld2   { v0.8H, v1.8H }, [%[SOURCE]], #32\n\t"
                "st1   { v0.8H }, [%[DESTINATION]], #16\n\t"
                : [SOURCE]"+r" (source), [DESTINATION]"+r" (destination)
                :
                : "memory", "v0", "v1");
        } while (destination != simdEnd);
    }
#endif
    while (destination != end)
        *destination++ = *source++;
}

inline void copyElements(std::span<uint32_t> destinationSpan, std::span<const uint64_t> sourceSpan)
{
    ASSERT(!spansOverlap(destinationSpan, sourceSpan));
    RELEASE_ASSERT(destinationSpan.size() >= sourceSpan.size());
    auto* __restrict destination = destinationSpan.data();
    auto* __restrict source = sourceSpan.data();
    size_t length = sourceSpan.size();

    const auto* end = destination + length;
#if CPU(ARM64) && CPU(ADDRESS64)
    const uintptr_t memoryAccessSize = 32 / sizeof(uint64_t);
    if (length >= memoryAccessSize) {
        const uintptr_t memoryAccessMask = memoryAccessSize - 1;
        const uintptr_t lengthLeft = end - destination;
        const auto* const simdEnd = destination + (lengthLeft & ~memoryAccessMask);
        // Use ld2 to load lower 32bit of 4 uint64_t.
        do {
            __asm__(
                "ld2   { v0.4S, v1.4S }, [%[SOURCE]], #32\n\t"
                "st1   { v0.4S }, [%[DESTINATION]], #16\n\t"
                : [SOURCE]"+r" (source), [DESTINATION]"+r" (destination)
                :
                : "memory", "v0", "v1");
        } while (destination != simdEnd);
    }
#endif
    while (destination != end)
        *destination++ = *source++;
}

inline void copyElements(std::span<uint16_t> destinationSpan, std::span<const uint64_t> sourceSpan)
{
    ASSERT(!spansOverlap(destinationSpan, sourceSpan));
    RELEASE_ASSERT(destinationSpan.size() >= sourceSpan.size());
    auto* __restrict destination = destinationSpan.data();
    auto* __restrict source = sourceSpan.data();
    size_t length = sourceSpan.size();

    const auto* end = destination + length;
#if CPU(ARM64) && CPU(ADDRESS64)
    const uintptr_t memoryAccessSize = 64 / sizeof(uint64_t);
    if (length >= memoryAccessSize) {
        const uintptr_t memoryAccessMask = memoryAccessSize - 1;
        const uintptr_t lengthLeft = end - destination;
        const auto* const simdEnd = destination + (lengthLeft & ~memoryAccessMask);
        // Use ld4 to load lower 16bit of 8 uint64_t.
        do {
            __asm__(
                "ld4   { v0.8H, v1.8H, v2.8H, v3.8H }, [%[SOURCE]], #64\n\t"
                "st1   { v0.8H }, [%[DESTINATION]], #16\n\t"
                : [SOURCE]"+r" (source), [DESTINATION]"+r" (destination)
                :
                : "memory", "v0", "v1", "v2", "v3");
        } while (destination != simdEnd);
    }
#endif
    while (destination != end)
        *destination++ = *source++;
}

inline void copyElements(std::span<uint8_t> destinationSpan, std::span<const uint64_t> sourceSpan)
{
    ASSERT(!spansOverlap(destinationSpan, sourceSpan));
    RELEASE_ASSERT(destinationSpan.size() >= sourceSpan.size());
    auto* __restrict destination = destinationSpan.data();
    auto* __restrict source = sourceSpan.data();
    size_t length = sourceSpan.size();

    const auto* end = destination + length;
#if CPU(ARM64) && CPU(ADDRESS64)
    const uintptr_t memoryAccessSize = 64 / sizeof(uint64_t);
    if (length >= memoryAccessSize) {
        const uintptr_t memoryAccessMask = memoryAccessSize - 1;
        const uintptr_t lengthLeft = end - destination;
        const auto* const simdEnd = destination + (lengthLeft & ~memoryAccessMask);
        // Since ARM64 does not ld8, we use ld4 to load lower 16bit of 8 uint64_t.
        // And then narrow 8 16bit lanes into 8 8bit lanes and store it to the destination.
        do {
            __asm__(
                "ld4   { v0.8H, v1.8H, v2.8H, v3.8H }, [%[SOURCE]], #64\n\t"
                "xtn   v0.8B, v0.8H\n\t"
                "st1   { v0.8B }, [%[DESTINATION]], #8\n\t"
                : [SOURCE]"+r" (source), [DESTINATION]"+r" (destination)
                :
                : "memory", "v0", "v1", "v2", "v3");
        } while (destination != simdEnd);
    }
#endif
    while (destination != end)
        *destination++ = *source++;
}

inline void copyElements(std::span<float> destinationSpan, std::span<const double> sourceSpan)
{
    ASSERT(!spansOverlap(destinationSpan, sourceSpan));
    RELEASE_ASSERT(destinationSpan.size() >= sourceSpan.size());
    auto* __restrict destination = destinationSpan.data();
    auto* __restrict source = sourceSpan.data();
    size_t length = sourceSpan.size();

    constexpr size_t memoryAccessSize = 8;
    static_assert(sizeof(double) == 8, "SIMD code assumes 64-bit doubles");
    static_assert(sizeof(float) == 4, "SIMD code assumes 32-bit floats");
    if (length >= memoryAccessSize) {
        const uintptr_t memoryAccessMask = memoryAccessSize - 1;
        const size_t simdIterations = length & ~memoryAccessMask;
        const auto* const sourceEnd = source + simdIterations;

        do {
            simde_float64x2_t d0 = simde_vld1q_f64(source);
            simde_float64x2_t d1 = simde_vld1q_f64(source + 2);
            simde_float64x2_t d2 = simde_vld1q_f64(source + 4);
            simde_float64x2_t d3 = simde_vld1q_f64(source + 6);
            source += memoryAccessSize;
            simde_float32x4_t converted0 = simde_vcvt_high_f32_f64(simde_vcvt_f32_f64(d0), d1);
            simde_float32x4_t converted1 = simde_vcvt_high_f32_f64(simde_vcvt_f32_f64(d2), d3);
            simde_vst1q_f32(destination, converted0);
            simde_vst1q_f32(destination + 4, converted1);
            destination += memoryAccessSize;
        } while (source != sourceEnd);
    }

    const auto* const sourceEnd = sourceSpan.data() + length;
    while (source != sourceEnd)
        *destination++ = static_cast<float>(*source++);
}

#ifndef __swift__ // FIXME: rdar://136156228
inline void copyElements(std::span<char16_t> destination, std::span<const Latin1Character> source)
{
    copyElements(spanReinterpretCast<uint16_t>(destination), byteCast<uint8_t>(source));
}

inline void copyElements(std::span<Latin1Character> destination, std::span<const char16_t> source)
{
    copyElements(byteCast<uint8_t>(destination), spanReinterpretCast<const uint16_t>(source));
}
#endif

template<typename CharacterType, CharacterType... characters>
ALWAYS_INLINE bool compareEach(CharacterType input)
{
    // Use | intentionally to reduce branches. Cast to int to silence "use of bitwise '|' with boolean operands" warning.
    return (... | static_cast<int>(input == characters));
}

template<typename CharacterType, CharacterType... characters>
ALWAYS_INLINE bool charactersContain(std::span<const CharacterType> span)
{
    auto* data = span.data();
    size_t length = span.size();

#if CPU(ARM64) || CPU(X86_64)
    constexpr size_t stride = SIMD::stride<CharacterType>;
    using UnsignedType = SameSizeUnsignedInteger<CharacterType>;
    using BulkType = decltype(SIMD::load(static_cast<const UnsignedType*>(nullptr)));
    if (length >= stride) {
        size_t index = 0;
        BulkType accumulated { };
        for (; index + stride <= length; index += stride)
            accumulated = SIMD::bitOr(accumulated, SIMD::equal<characters...>(SIMD::load(std::bit_cast<const UnsignedType*>(data + index))));

        if (index < length)
            accumulated = SIMD::bitOr(accumulated, SIMD::equal<characters...>(SIMD::load(std::bit_cast<const UnsignedType*>(data + length - stride))));

        return SIMD::isNonZero(accumulated);
    }
#endif

    for (const auto* end = data + length; data != end; ++data) {
        if (compareEach<CharacterType, characters...>(*data))
            return true;
    }
    return false;
}

template<typename CharacterType>
inline size_t countMatchedCharacters(std::span<const CharacterType> span, CharacterType character)
{
    using UnsignedType = SameSizeUnsignedInteger<CharacterType>;
    auto mask = SIMD::splat<UnsignedType>(character);
    auto vectorMatch = [&](auto input) ALWAYS_INLINE_LAMBDA {
        return SIMD::equal(input, mask);
    };
    auto scalarMatch = [&](auto input) ALWAYS_INLINE_LAMBDA {
        return input == character;
    };
    return SIMD::count(span, vectorMatch, scalarMatch);
}

template<typename CharacterType, CharacterType... characters>
inline size_t countMatchedCharacters(std::span<const CharacterType> span)
{
    auto vectorMatch = [](auto input) ALWAYS_INLINE_LAMBDA {
        return SIMD::equal<characters...>(input);
    };
    auto scalarMatch = [](auto input) ALWAYS_INLINE_LAMBDA {
        return compareEach<CharacterType, characters...>(input);
    };
    return SIMD::count(span, vectorMatch, scalarMatch);
}

struct NewlinePosition {
    size_t position { notFound };
    size_t length { 0 };
};

template<typename CharacterType>
inline NewlinePosition findNextNewline(std::span<const CharacterType> span, size_t startPosition = 0)
{
    // Find newlines matching the pattern \r\n?|\n
    // This handles: LF (\n), CR (\r), and CRLF (\r\n)

    if (startPosition >= span.size())
        return { };

    auto searchSpan = span.subspan(startPosition);
    using UnsignedType = SameSizeUnsignedInteger<CharacterType>;

    auto lfVector = SIMD::splat<UnsignedType>('\n');
    auto crVector = SIMD::splat<UnsignedType>('\r');

    auto vectorMatch = [&](auto value) ALWAYS_INLINE_LAMBDA {
        auto lfMask = SIMD::equal(value, lfVector);
        auto crMask = SIMD::equal(value, crVector);
        auto combinedMask = SIMD::bitOr(lfMask, crMask);
        return SIMD::findFirstNonZeroIndex(combinedMask);
    };

    auto scalarMatch = [&](auto current) ALWAYS_INLINE_LAMBDA {
        return current == '\n' || current == '\r';
    };

    constexpr size_t threshold = 32;
    auto* ptr = SIMD::find<CharacterType, threshold>(searchSpan, vectorMatch, scalarMatch);

    if (ptr == std::to_address(searchSpan.end()))
        return { };

    CharacterType ch = *ptr;
    size_t pos = ptr - searchSpan.data();

    if (ch == '\r') {
        if (pos + 1 < searchSpan.size() && searchSpan[pos + 1] == '\n')
            return { startPosition + pos, 2 };
        return { startPosition + pos, 1 };
    }

    return { startPosition + pos, 1 };
}

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END


inline bool operator==(ASCIILiteral a, const char* b)
{
    return equalSpans(a.spanIncludingNullTerminator(), unsafeSpanIncludingNullTerminator(b));
}

}

using WTF::charactersContain;
using WTF::contains;
using WTF::containsIgnoringASCIICase;
using WTF::endsWith;
using WTF::endsWithLettersIgnoringASCIICase;
using WTF::equalIgnoringASCIICase;
using WTF::equalIgnoringASCIICaseWithLength;
using WTF::equalLettersIgnoringASCIICase;
using WTF::equalLettersIgnoringASCIICaseWithLength;
using WTF::findIgnoringASCIICase;
using WTF::reverseFind;
using WTF::span;
using WTF::spanHasPrefixIgnoringASCIICase;
using WTF::startsWith;
using WTF::startsWithLettersIgnoringASCIICase;
using WTF::strlenSpan;
using WTF::unsafeSpan;
using WTF::unsafeSpanIncludingNullTerminator;
