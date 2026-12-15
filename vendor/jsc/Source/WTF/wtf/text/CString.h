/*
 * Copyright (C) 2003-2019 Apple Inc. All rights reserved.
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

#include <concepts>
#include <span>
#include <wtf/DebugHeap.h>
#include <wtf/Forward.h>
#include <wtf/HashFunctions.h>
#include <wtf/HashTraits.h>
#include <wtf/Ref.h>
#include <wtf/StdLibExtras.h>
#include <wtf/SwiftBridging.h>
#include <wtf/TZoneMalloc.h>
#include <wtf/ThreadSafeRefCounted.h>
#include <wtf/text/ASCIIFastPath.h>
#include <wtf/text/Latin1Character.h>
#include <wtf/unicode/UTF8Conversion.h>

#ifdef __OBJC__
#include <objc/objc.h>
#include <wtf/RetainPtr.h>
#endif

namespace WTF {

DECLARE_BUFFER_ALLOCATOR_WITH_HEAP_IDENTIFIER(CStringBuffer);

// CStringBuffer is the ref-counted storage class for the characters in a CStringBase.
// The data is implicitly allocated 1 character longer than length(), as it is zero-terminated.
// Its reference count is atomic and its characters are never modified once it is shared (CStringBase is
// copy-on-write), so a buffer can be shared by CStringBases on different threads.
class CStringBuffer final : public ThreadSafeRefCounted<CStringBuffer> {
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED_WITH_HEAP_IDENTIFIER(CStringBuffer, CStringBuffer);
public:
    size_t length() const { return m_length; }

    std::span<const char> span() const LIFETIME_BOUND { return unsafeMakeSpan(m_data, m_length); }
    std::span<const char> spanIncludingNullTerminator() const LIFETIME_BOUND { return unsafeMakeSpan(m_data, m_length + 1); }

private:
    friend class CStringBase;

    static Ref<CStringBuffer> createUninitialized(size_t length);

    CStringBuffer(size_t length) : m_length(length) { }
    std::span<char> mutableSpan() LIFETIME_BOUND { return unsafeMakeSpan(m_data, m_length); }
    std::span<char> mutableSpanIncludingNullTerminator() LIFETIME_BOUND { return unsafeMakeSpan(m_data, m_length + 1); }

    const size_t m_length;
    char m_data[0];
};

// NOTE: Prefer using String.

// A null-terminated, nullable, copy-on-write char array. Useful for interacting with C-style APIs.

// A CStringBase can be copied and sent to another thread as is: its buffer is thread-safe ref-counted,
// so there is no isolatedCopy(). As with any value type, a single CStringBase object still cannot be
// modified on one thread while it is being accessed on another.

// Like const char*, CStringBase does not know its encoding. The caller must apply the right encoding when extracting characters.
// It only exists as the base of CString (UTF8CString / Latin1CString / ASCIICString) below, which carries the
// encoding in the type. Its constructors, assignments and destructor are protected, so a const CStringBase& is the only
// way to handle one directly, and neither slicing nor assigning through it can change a string's encoding.
class CStringBase {
    WTF_MAKE_TZONE_ALLOCATED_EXPORT(CStringBase, WTF_EXPORT_PRIVATE);
public:
    std::string toStdString() const;

    std::span<const char> span() const LIFETIME_BOUND; // Any encoding
    std::span<const char> spanIncludingNullTerminator() const LIFETIME_BOUND; // Any encoding

    size_t length() const;

    bool isNull() const { return !m_buffer; }
    bool isEmpty() const { return isNull() || !m_buffer->length(); }

    bool isHashTableDeletedValue() const { return m_buffer.isHashTableDeletedValue(); }

    NODELETE WTF_EXPORT_PRIVATE unsigned hash() const;

protected:
    // Any encoding. CString below exposes it typed; the encoding-erased base offers no pointer.
    const char* data() const LIFETIME_BOUND;

    CStringBase() = default;
    CStringBase(HashTableDeletedValueType) : m_buffer(HashTableDeletedValue) { }
    CStringBase(const CStringBase&) = default;
    CStringBase(CStringBase&&) = default;
    CStringBase& operator=(const CStringBase&) = default;
    CStringBase& operator=(CStringBase&&) = default;
    ~CStringBase() = default;

    // Only reachable through CString below. Each of these either puts bytes into a
    // CStringBase or hands out a buffer to put them into, and the encoding-erased base has no way to
    // say what encoding those bytes are in. An ASCII literal is valid in every supported encoding,
    // but a CStringBase built from one still has to name the encoding it is going to be read as.
    WTF_EXPORT_PRIVATE CStringBase(ASCIILiteral);
    WTF_EXPORT_PRIVATE CStringBase(std::span<const char>);
    // Also loses the length, and any embedded null, to a strlen.
    WTF_EXPORT_PRIVATE CStringBase(const char*);

    WTF_EXPORT_PRIVATE void allocateUninitialized(size_t length, std::span<char>& characterBuffer);

    // Copy-on-write
    WTF_EXPORT_PRIVATE std::span<char> mutableSpan() LIFETIME_BOUND;
    WTF_EXPORT_PRIVATE std::span<char> mutableSpanIncludingNullTerminator() LIFETIME_BOUND;
    WTF_EXPORT_PRIVATE void grow(size_t newLength);

private:
    void copyBufferIfNeeded();
    void init(std::span<const char>);
    RefPtr<CStringBuffer> m_buffer;
} SWIFT_SELF_CONTAINED;

// An ASCII literal is valid in every encoding. Two CStringBases cannot be compared: both would have been
// sliced from typed strings, and comparing them would ignore their encodings.
NODELETE WTF_EXPORT_PRIVATE bool operator==(const CStringBase&, ASCIILiteral);

WTF_EXPORT_PRIVATE UTF8CString convertToASCIILowercase(std::span<const char8_t>);
WTF_EXPORT_PRIVATE UTF8CString convertToASCIIUppercase(std::span<const char8_t>);

inline const char* CStringBase::data() const LIFETIME_BOUND
{
    return m_buffer ? m_buffer->spanIncludingNullTerminator().data() : nullptr;
}

inline std::span<const char> CStringBase::span() const LIFETIME_BOUND
{
    if (m_buffer)
        return m_buffer->span();
    return { };
}

inline std::span<const char> CStringBase::spanIncludingNullTerminator() const LIFETIME_BOUND
{
    if (m_buffer)
        return m_buffer->spanIncludingNullTerminator();
    return { };
}

inline size_t CStringBase::length() const
{
    return m_buffer ? m_buffer->length() : 0;
}

inline std::string CStringBase::toStdString() const
{
    auto span = this->span();
    return std::string { span.data(), span.size() };
}

// CStringBase is null terminated. Passing null for %s is undefined behavior, so print "(null)" like glibc does.
inline const char* safePrintfType(const CStringBase& cstring) { return cstring.isNull() ? "(null)" : cstring.spanIncludingNullTerminator().data(); }

// A C string that remembers the encoding of its bytes. Binds to const CStringBase&, which erases the encoding.
// The character type carries the encoding, following WTF convention: char8_t is UTF-8, Latin1Character is
// Latin-1, and char is ASCII, as in ASCIILiteral. For char that is a representation, not a meaning: a char in
// CStringBase itself means "any encoding", and ASCII is spelled with char here only because const char* is what C
// string interfaces take, which is what an ASCII string is for. ASCIICString::data() is therefore directly
// usable by those interfaces and needs no escape hatch.
//
// Unlike ASCIILiteral, ASCIICString cannot enforce that its bytes really are ASCII: newUninitialized hands out
// a mutable buffer, so there is no point at which the contents can be checked. It is therefore defined as
// Latin-1 restricted to 0..127, and every operation treats it that way. A stray non-ASCII byte is then merely
// a mislabeled Latin-1 byte, with no ill-defined behavior; the constructor asserts against it in debug builds.
template<typename CharacterType> class CString final : public CStringBase {
    WTF_MAKE_INHERITED_TZONE_ALLOCATED(CString);
    static_assert(std::same_as<CharacterType, char8_t> || std::same_as<CharacterType, Latin1Character> || std::same_as<CharacterType, char>);
public:
    CString() = default;

    CString(HashTableDeletedValueType)
        : CStringBase(HashTableDeletedValue)
    {
    }

    // An ASCII literal is valid in every supported encoding.
    CString(ASCIILiteral literal)
        : CStringBase(literal)
    {
    }

    explicit CString(std::span<const CharacterType> characters)
        : CStringBase(byteCast<char>(characters))
    {
        if constexpr (std::same_as<CharacterType, char>)
            ASSERT(charactersAreAllASCII(byteCast<Latin1Character>(characters)));
    }

    // std::string does not know its encoding, so this asserts that its bytes are in CharacterType's.
    explicit CString(const std::string& string)
        : CString(byteCast<CharacterType>(std::span { string }))
    {
    }

    // Null-terminated, like CStringBase(const char*), and likewise asserts the encoding of its bytes.
    explicit CString(const CharacterType* string)
        : CStringBase(byteCast<char>(string))
    {
        if constexpr (std::same_as<CharacterType, char>)
            ASSERT(charactersAreAllASCII(byteCast<Latin1Character>(CStringBase::span())));
    }

    // For bytes from external C functions, which are known to be UTF-8 but come typed as char.
    static CString unsafeFromUTF8(const char* string) requires std::same_as<CharacterType, char8_t> { return CString { byteCast<char8_t>(string) }; }
    static CString fromUTF8(std::span<const char> characters) requires std::same_as<CharacterType, char8_t> { return CString { byteCast<char8_t>(characters) }; }

    static CString newUninitialized(size_t length, std::span<CharacterType>& characterBuffer)
    {
        std::span<char> bytes;
        CString result;
        result.allocateUninitialized(length, bytes);
        characterBuffer = byteCast<CharacterType>(bytes);
        return result;
    }

    // These hide the CStringBase versions so that the encoding survives into the pointer and span types.
    const CharacterType* data() const LIFETIME_BOUND { return byteCast<CharacterType>(CStringBase::data()); }
    std::span<const CharacterType> span() const LIFETIME_BOUND { return byteCast<CharacterType>(CStringBase::span()); }
    std::span<const CharacterType> spanIncludingNullTerminator() const LIFETIME_BOUND { return byteCast<CharacterType>(CStringBase::spanIncludingNullTerminator()); }
    std::span<CharacterType> mutableSpan() LIFETIME_BOUND { return byteCast<CharacterType>(CStringBase::mutableSpan()); }
    std::span<CharacterType> mutableSpanIncludingNullTerminator() LIFETIME_BOUND { return byteCast<CharacterType>(CStringBase::mutableSpanIncludingNullTerminator()); }
    using CStringBase::grow;
    // Swift does not see members inherited from CStringBase, which it cannot import now that its destructor is protected.
    std::string toStdString() const { return CStringBase::toStdString(); }

    // This is the escape hatch for external C functions and printf-style formatting. It is named for the
    // destination rather than the contents: const char* is what C string interfaces take, which is why this
    // is char and not the char8_t that would otherwise be correct for UTF-8.
    // Interactions with other strings should go through the span. Only offered for UTF-8: Latin-1 bytes are
    // meaningful to a const char* API only when they happen to be ASCII, and such a string should have come from
    // makeLossyASCIICString(), whose data() is already a const char*. Callers that really want the raw bytes can use
    // byteCast<char>(span()) or bind a const CStringBase&.
    // FIXME: Should go away once callers that only need bytes have moved to span().
    const char* legacyCStringPointer() const LIFETIME_BOUND requires std::same_as<CharacterType, char8_t> { return CStringBase::data(); }

#if USE(FOUNDATION) && defined(__OBJC__)
    // Converts nil to a null string, like String(NSString *), which is the reverse of how
    // createNSString() below converts a null string to an empty NSString. Truncates at an embedded
    // null, as the result is a C string. Only offered for UTF-8: -cStringUsingEncoding: returns null
    // for a string Latin-1 cannot represent, which would silently produce a null string here.
    explicit CString(NSString *string) requires std::same_as<CharacterType, char8_t>
        : CStringBase(string.UTF8String)
    {
    }

    // Converts a null string to an empty string, like String::createNSString(). ASCII decodes as
    // Latin-1, so that an ASCIICString holding a mislabeled non-ASCII byte round-trips instead of failing.
    RetainPtr<NSString> createNSString() const
    {
        auto characters = span();
        if (characters.empty())
            return @"";
        constexpr auto encoding = std::same_as<CharacterType, char8_t> ? NSUTF8StringEncoding : NSISOLatin1StringEncoding;
        return adoptNS([[NSString alloc] initWithBytes:characters.data() length:characters.size() encoding:encoding]);
    }
#endif
};

// Latin-1 is refused for the same reason legacyCStringPointer() withholds a pointer from it: a printf
// destination reads the bytes back as UTF-8 or ASCII, so a non-ASCII Latin-1 byte would be garbled. Use
// makeUTF8CString(), or makeLossyASCIICString() where losing a non-ASCII character to '?' is as acceptable as it is
// for the other unprintables. This is an exact match, so it wins over the CStringBase overload above, which
// would require a derived-to-base conversion.
const char* safePrintfType(const Latin1CString&) = delete;

// Strings of different encodings cannot be compared. Convert explicitly.
template<typename CharacterType>
NODELETE bool operator==(const CString<CharacterType>& a, const CString<CharacterType>& b)
{
    if (a.isNull() != b.isNull())
        return false;
    return equalSpans(a.span(), b.span());
}

template<typename CharacterType>
bool operator<(const CString<CharacterType>& a, const CString<CharacterType>& b)
{
    if (a.isNull())
        return !b.isNull();
    if (b.isNull())
        return false;
    return is_lt(compareSpans(a.span(), b.span()));
}

// Without this, both sides would implicitly convert to String.
template<typename A, typename B> requires (!std::same_as<A, B>)
bool operator==(const CString<A>&, const CString<B>&) = delete;

template<typename CharacterType> struct CStringHash {
    static unsigned hash(const CString<CharacterType>& string) { return string.hash(); }
    NODELETE static bool equal(const CString<CharacterType>& a, const CString<CharacterType>& b)
    {
        if (a.isHashTableDeletedValue())
            return b.isHashTableDeletedValue();
        if (b.isHashTableDeletedValue())
            return false;
        return a == b;
    }
    static constexpr bool safeToCompareToEmptyOrDeleted = true;
};

template<typename CharacterType> struct DefaultHash<CString<CharacterType>> : CStringHash<CharacterType> { };
template<typename CharacterType> struct HashTraits<CString<CharacterType>> : SimpleClassHashTraits<CString<CharacterType>> { };

} // namespace WTF

using WTF::ASCIICString;
using WTF::CStringBase;
using WTF::CString;
using WTF::Latin1CString;
using WTF::UTF8CString;
using WTF::convertToASCIILowercase;
using WTF::convertToASCIIUppercase;
