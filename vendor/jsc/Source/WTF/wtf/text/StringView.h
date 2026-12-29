/*
 * Copyright (C) 2014-2019 Apple Inc. All rights reserved.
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

#include <limits.h>
#include <unicode/utypes.h>
#include <wtf/Forward.h>
#include <wtf/RetainPtr.h>
#include <wtf/SwiftBridging.h>
#include <wtf/Vector.h>
#include <wtf/text/CString.h>
#include <wtf/text/ConversionMode.h>
#include <wtf/text/Latin1Character.h>
#include <wtf/text/StringCommon.h>
#include <wtf/text/UTF8ConversionError.h>

#if ASSERT_ENABLED
#define CHECK_STRINGVIEW_LIFETIME 1
#else
#define CHECK_STRINGVIEW_LIFETIME 0
#endif

OBJC_CLASS NSString;

namespace WTF {

class AdaptiveStringSearcherTables;
template<typename T> class ValueOrReference;

// StringView is a non-owning reference to a string, similar to the proposed std::string_view.
// SWIFT_SAFE because Swift 6.5 can't tell what the untyped m_characters points at, so it would treat every StringView
// as unsafe. SWIFT_VIEW keeps a StringView from outliving its characters, except through a StringView& parameter,
// whose lifetime Swift doesn't check. Members that hand out the characters without that protection, or read them
// without checking is8Bit(), are SWIFT_UNSAFE.

class WTF_VIEW_TYPE SWIFT_VIEW SWIFT_SAFE StringView final {
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED(StringView);
public:
    StringView();
#if CHECK_STRINGVIEW_LIFETIME
    ~StringView();
    StringView(StringView&&);
    StringView(const StringView&);
    NODELETE StringView& operator=(StringView&&);
    StringView& operator=(const StringView&);
#else
    // FIXME: (rdar://193741772) Swift counts a class that declares a copy constructor as owning what it points at, and
    // takes a method that returns a class that doesn't, from one that does, for an unsafe projection: Swift 6.3 and 6.4
    // drop it and Swift 6.5 requires unsafe, despite SWIFT_VIEW and LIFETIME_BOUND. Declaring the copy operations,
    // though StringView owns nothing, keeps methods such as URL::path() safe.
    StringView(const StringView&) = default;
    StringView& operator=(const StringView&) = default;
#endif

    StringView(const AtomString& string LIFETIME_BOUND);
    StringView(const String& string LIFETIME_BOUND);
    StringView(const ValueOrReference<String>& string LIFETIME_BOUND);
    StringView(const StringImpl& string LIFETIME_BOUND);
    StringView(const StringImpl* string LIFETIME_BOUND);
    // Only for the default pointer traits, so that calls with e.g. PackedRefPtr arguments to functions overloaded on
    // StringView and raw pointers don't become ambiguous.
    template<typename X> requires std::is_convertible_v<X*, const StringImpl*>
    StringView(const RefPtr<X>& string LIFETIME_BOUND)
        : StringView(static_cast<const StringImpl*>(string.get()))
    {
    }
    template<typename X> requires std::is_convertible_v<X*, const StringImpl*>
    StringView(const Ref<X>& string LIFETIME_BOUND)
        : StringView(static_cast<const StringImpl&>(string.get()))
    {
    }
    StringView(std::span<const Latin1Character> span LIFETIME_BOUND);
    StringView(std::span<const char16_t> span LIFETIME_BOUND);
    StringView(std::span<const char> span LIFETIME_BOUND); // FIXME: Consider dropping this overload. Callers should pass Latin1Character/char16_t instead.
    StringView(const void* string LIFETIME_BOUND, unsigned length, bool is8bit);
    StringView(ASCIILiteral literal LIFETIME_BOUND_FOR_SWIFT_BEFORE_6_5) LIFETIME_FOR_SWIFT_6_5(immortal);
    StringView(const ASCIICString& string LIFETIME_BOUND);

    ALWAYS_INLINE static StringView fromLatin1(const char* characters LIFETIME_BOUND) { return StringView { characters }; }

    unsigned length() const;
    bool isEmpty() const;

    explicit operator bool() const;
    bool isNull() const;

    char16_t codeUnitAt(unsigned index) const;
    char16_t operator[](unsigned index) const;
    char32_t codePointAt(unsigned index) const;
    char32_t codePointBefore(unsigned index) const;
    unsigned codePointCount() const;

    class CodeUnits;
    CodeUnits codeUnits() const;

    class CodePoints;
    CodePoints codePoints() const;

    class GraphemeClusters;
    GraphemeClusters graphemeClusters() const;

    bool is8Bit() const;
    unsigned sizeInBytes() const;

    const void* rawCharacters() const LIFETIME_BOUND { return m_characters; }
    // SWIFT_UNSAFE because these check is8Bit() only when security assertions are enabled.
    SWIFT_UNSAFE std::span<const Latin1Character> span8() const LIFETIME_BOUND;
    SWIFT_UNSAFE std::span<const char16_t> span16() const LIFETIME_BOUND;
    std::span<const char16_t> unsafeSpan16() const { return span16(); }
    template<typename CharacterType> std::span<const CharacterType> span() const LIFETIME_BOUND;

    unsigned hash() const;

    bool containsOnlyASCII() const;

    String toString() const;
    // SWIFT_UNSAFE because what the WithoutCopying functions return doesn't keep the characters alive.
    SWIFT_UNSAFE String toStringWithoutCopying() const;
    AtomString toAtomString() const;
    AtomString toExistingAtomString() const;

#if USE(CF)
    // These functions convert null strings to empty strings.
    WTF_EXPORT_PRIVATE RetainPtr<CFStringRef> createCFString() const;
    WTF_EXPORT_PRIVATE SWIFT_UNSAFE RetainPtr<CFStringRef> createCFStringWithoutCopying() const;
#endif

#ifdef __OBJC__
    // These functions convert null strings to empty strings.
    WTF_EXPORT_PRIVATE RetainPtr<NSString> createNSString() const;
    WTF_EXPORT_PRIVATE SWIFT_UNSAFE RetainPtr<NSString> createNSStringWithoutCopying() const;
#endif

    template<size_t N>
    class UpconvertedCharactersWithSize;
    using UpconvertedCharacters = UpconvertedCharactersWithSize<32>;

    template<size_t N = 32>
    UpconvertedCharactersWithSize<N> upconvertedCharacters() const;

    template<typename CharacterType> void getCharacters(std::span<CharacterType>) const;
    template<typename CharacterType> void getCharacters8(std::span<CharacterType>) const;
    template<typename CharacterType> void getCharacters16(std::span<CharacterType>) const;

    enum class CaseConvertType { Upper, Lower };
    WTF_EXPORT_PRIVATE void getCharactersWithASCIICase(CaseConvertType, std::span<Latin1Character>) const;
    WTF_EXPORT_PRIVATE void getCharactersWithASCIICase(CaseConvertType, std::span<char16_t>) const;

    StringView substring(unsigned start, unsigned length = std::numeric_limits<unsigned>::max()) const LIFETIME_BOUND_FOR_SWIFT_BEFORE_6_5 LIFETIME_FOR_SWIFT_6_5(copy self);
    StringView left(unsigned length) const LIFETIME_BOUND_FOR_SWIFT_BEFORE_6_5 LIFETIME_FOR_SWIFT_6_5(copy self) { return substring(0, length); }
    StringView right(unsigned length) const LIFETIME_BOUND_FOR_SWIFT_BEFORE_6_5 LIFETIME_FOR_SWIFT_6_5(copy self) { return substring(this->length() - length, length); }

    StringView trim(CodeUnitMatchFunction) const LIFETIME_BOUND_FOR_SWIFT_BEFORE_6_5 LIFETIME_FOR_SWIFT_6_5(copy self);

    class SplitResult;
    SplitResult split(char16_t) const;
    SplitResult splitAllowingEmptyEntries(char16_t) const;

    NODELETE size_t find(char16_t, unsigned start = 0) const;
    NODELETE size_t find(Latin1Character, unsigned start = 0) const;
    ALWAYS_INLINE size_t find(char c, unsigned start = 0) const { return find(byteCast<Latin1Character>(c), start); }
    template<typename CodeUnitMatchFunction>
        requires (std::is_invocable_r_v<bool, CodeUnitMatchFunction, char16_t>)
    NODELETE size_t find(NOESCAPE const CodeUnitMatchFunction&, unsigned start = 0) const;
    ALWAYS_INLINE size_t find(ASCIILiteral literal, unsigned start = 0) const { return find(literal.span8(), start); }
    NODELETE WTF_EXPORT_PRIVATE size_t find(StringView, unsigned start = 0) const;
    NODELETE WTF_EXPORT_PRIVATE size_t find(AdaptiveStringSearcherTables&, StringView, unsigned start = 0) const;

    NODELETE size_t reverseFind(char16_t, unsigned index = std::numeric_limits<unsigned>::max()) const;
    NODELETE ALWAYS_INLINE size_t reverseFind(ASCIILiteral literal, unsigned start = std::numeric_limits<unsigned>::max()) const { return reverseFind(literal.span8(), start); }
    NODELETE WTF_EXPORT_PRIVATE size_t reverseFind(StringView, unsigned start = std::numeric_limits<unsigned>::max()) const;

    NODELETE WTF_EXPORT_PRIVATE size_t findIgnoringASCIICase(StringView) const;
    NODELETE WTF_EXPORT_PRIVATE size_t findIgnoringASCIICase(StringView, unsigned start) const;

    WTF_EXPORT_PRIVATE String convertToASCIILowercase() const;
    WTF_EXPORT_PRIVATE String convertToASCIIUppercase() const;
    WTF_EXPORT_PRIVATE AtomString convertToASCIILowercaseAtom() const;

    NODELETE WTF_EXPORT_PRIVATE std::optional<char32_t> convertToSingleCodePoint() const;

    // The single code point that a string of more than one code point normalizes to under NFC, if there is one.
    WTF_EXPORT_PRIVATE std::optional<char32_t> precomposedCharacter() const;

    NODELETE bool contains(char16_t) const;
    template<typename CodeUnitMatchFunction>
        requires (std::is_invocable_r_v<bool, CodeUnitMatchFunction, char16_t>)
    NODELETE bool contains(NOESCAPE const CodeUnitMatchFunction&) const;
    bool contains(ASCIILiteral literal) const { return find(literal) != notFound; }
    bool contains(StringView string) const { return find(string) != notFound; }

    NODELETE WTF_EXPORT_PRIVATE bool containsIgnoringASCIICase(StringView) const;
    NODELETE WTF_EXPORT_PRIVATE bool containsIgnoringASCIICase(StringView, unsigned start) const;

    template<bool isSpecialCharacter(char16_t)> NODELETE bool containsOnly() const;

    NODELETE WTF_EXPORT_PRIVATE bool startsWith(char16_t) const;
    NODELETE WTF_EXPORT_PRIVATE bool startsWith(StringView) const;
    NODELETE WTF_EXPORT_PRIVATE bool startsWithIgnoringASCIICase(StringView) const;
    NODELETE WTF_EXPORT_PRIVATE bool hasInfixStartingAt(StringView prefix, unsigned start) const;

    NODELETE WTF_EXPORT_PRIVATE bool endsWith(char16_t) const;
    NODELETE WTF_EXPORT_PRIVATE bool endsWith(StringView) const;
    NODELETE WTF_EXPORT_PRIVATE bool endsWithIgnoringASCIICase(StringView) const;
    NODELETE WTF_EXPORT_PRIVATE bool hasInfixEndingAt(StringView suffix, unsigned end) const;

    float toFloat(bool& isValid) const;
    double toDouble(bool& isValid) const;

    static void invalidate(const StringImpl&);

    struct UnderlyingString;

#ifndef NDEBUG
    WTF_EXPORT_PRIVATE void show() const;
#endif

private:
    // Clients should use StringView(ASCIILiteral) or StringView::fromLatin1() instead.
    explicit StringView(const char* characters LIFETIME_BOUND);

    friend bool equal(StringView, StringView);
    friend bool equal(StringView, StringView, unsigned length);
    friend WTF_EXPORT_PRIVATE bool equalRespectingNullity(StringView, StringView);
    friend size_t findCommon(StringView haystack, StringView needle, unsigned start);

    void initialize(std::span<const Latin1Character>);
    void initialize(std::span<const char16_t>);

    NODELETE WTF_EXPORT_PRIVATE size_t find(std::span<const Latin1Character> match, unsigned start) const;
    NODELETE WTF_EXPORT_PRIVATE size_t reverseFind(std::span<const Latin1Character> match, unsigned start) const;

    template<typename CharacterType, typename MatchedCharacterPredicate>
    StringView trim(std::span<const CharacterType>, NOESCAPE const MatchedCharacterPredicate&) const;

    NODELETE WTF_EXPORT_PRIVATE bool underlyingStringIsValidImpl() const;
    NODELETE WTF_EXPORT_PRIVATE void setUnderlyingStringImpl(const StringImpl*);
    NODELETE WTF_EXPORT_PRIVATE void setUnderlyingStringImpl(const StringView&);

#if CHECK_STRINGVIEW_LIFETIME
    bool underlyingStringIsValid() const { return underlyingStringIsValidImpl(); }
    void setUnderlyingString(const StringImpl* stringImpl) { setUnderlyingStringImpl(stringImpl); }
    void setUnderlyingString(const StringView& stringView) { setUnderlyingStringImpl(stringView); }
    void adoptUnderlyingString(UnderlyingString*);
#else
    bool underlyingStringIsValid() const { return true; }
    void setUnderlyingString(const StringImpl*) { }
    void setUnderlyingString(const StringView&) { }
#endif

    void clear();

    const void* m_characters { nullptr };
    unsigned m_length { 0 };
    bool m_is8Bit { true };

#if CHECK_STRINGVIEW_LIFETIME
    UnderlyingString* m_underlyingString { nullptr };
#endif
};

#if !CHECK_STRINGVIEW_LIFETIME
static_assert(std::is_trivially_copyable_v<StringView>);
#endif

template<typename CharacterType, size_t inlineCapacity> void append(Vector<CharacterType, inlineCapacity>&, StringView);

bool equal(StringView, StringView);
bool equal(StringView, std::span<const Latin1Character>);

bool equalIgnoringASCIICase(StringView, StringView);
bool equalIgnoringASCIICase(StringView, ASCIILiteral);

NODELETE WTF_EXPORT_PRIVATE bool equalRespectingNullity(StringView, StringView);
bool equalIgnoringNullity(StringView, StringView);

bool equalLettersIgnoringASCIICase(StringView, ASCIILiteral);
bool startsWithLettersIgnoringASCIICase(StringView, ASCIILiteral);

inline bool operator==(StringView a, StringView b) { return equal(a, b); }
inline bool operator==(StringView a, ASCIILiteral b) { return equal(a, b); }

struct StringViewWithUnderlyingString;

// This returns a StringView of the normalized result, and a String that is either
// null, if the input was already normalized, or contains the normalized result
// and needs to be kept around so the StringView remains valid. Typically the
// easiest way to use it correctly is to put it into a local and use the StringView.
WTF_EXPORT_PRIVATE StringViewWithUnderlyingString normalizedNFC(StringView);

WTF_EXPORT_PRIVATE String normalizedNFC(const String&);

WTF_EXPORT_PRIVATE Vector<uint8_t> utf8Bytes(NOESCAPE_FOR_SWIFT StringView);
// Fails with UTF8ConversionError::OutOfMemory if the UTF-8 is too long to fit in a Vector.
WTF_EXPORT_PRIVATE std::expected<Vector<uint8_t>, UTF8ConversionError> tryUTF8Bytes(StringView);

LIFETIME_FOR_SWIFT_6_5(immortal) inline StringView nullStringView() { return { }; }
LIFETIME_FOR_SWIFT_6_5(immortal) inline StringView emptyStringView() { return ""_span; }

NODELETE WTF_EXPORT_PRIVATE std::strong_ordering codePointCompare(StringView, StringView);
NODELETE inline bool codePointCompareLessThan(StringView a, StringView b)
{
    return codePointCompare(a, b) < 0;
}

WTF_EXPORT_PRIVATE size_t utf8Length(StringView);
// Needs a buffer of exactly utf8Length(). Unpaired surrogates become replacement characters.
WTF_EXPORT_PRIVATE void convertToUTF8(StringView, std::span<char8_t>);

WTF_EXPORT_PRIVATE std::expected<UTF8CString, UTF8ConversionError> tryMakeUTF8CString(StringView, ConversionMode = ConversionMode::Lenient);
WTF_EXPORT_PRIVATE std::expected<UTF8CString, UTF8ConversionError> tryMakeUTF8CString(std::span<const Latin1Character>);
WTF_EXPORT_PRIVATE std::expected<UTF8CString, UTF8ConversionError> tryMakeUTF8CString(std::span<const char16_t>, ConversionMode = ConversionMode::Lenient);
WTF_EXPORT_PRIVATE UTF8CString makeUTF8CString(StringView, ConversionMode = ConversionMode::Lenient);
WTF_EXPORT_PRIVATE UTF8CString makeUTF8CString(std::span<const Latin1Character>);
WTF_EXPORT_PRIVATE UTF8CString makeUTF8CString(std::span<const char16_t>, ConversionMode = ConversionMode::Lenient);

WTF_EXPORT_PRIVATE ASCIICString makeASCIICString(StringView);

WTF_EXPORT_PRIVATE Latin1CString makeLatin1CString(StringView);

template<typename Func>
std::expected<std::invoke_result_t<Func, std::span<const char8_t>>, UTF8ConversionError> tryGetUTF8(NOESCAPE const Func&, StringView, ConversionMode = ConversionMode::Lenient);
template<typename Func>
std::expected<std::invoke_result_t<Func, std::span<const char8_t>>, UTF8ConversionError> tryGetUTF8(NOESCAPE const Func&, std::span<const Latin1Character>);
template<typename Func>
std::expected<std::invoke_result_t<Func, std::span<const char8_t>>, UTF8ConversionError> tryGetUTF8(NOESCAPE const Func&, std::span<const char16_t>, ConversionMode = ConversionMode::Lenient);
WTF_EXPORT_PRIVATE std::expected<void, UTF8ConversionError> tryConvertToUTF8(std::span<const char16_t>, Vector<char8_t, 1024>&, ConversionMode);

} // namespace WTF

#include <wtf/ValueOrReference.h>
#include <wtf/text/AtomString.h>
#include <wtf/text/WTFString.h>

namespace WTF {

namespace Detail {
WTF_EXPORT_PRIVATE RefPtr<StringImpl> normalizedNFC(StringImpl*);
}

template<StringImplPointerLike T> inline RefPtr<StringImpl> normalizedNFC(const T& string)
{
    auto* impl = toStringImplPointer(string);
    return Detail::normalizedNFC(impl);
}

struct StringViewWithUnderlyingString {
    WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(StringViewWithUnderlyingString);
    StringViewWithUnderlyingString() = default;

    StringViewWithUnderlyingString(StringView passedView, const String& passedUnderlyingString)
        : underlyingString(passedUnderlyingString)
        , view(WTF::move(passedView))
    { }

    String underlyingString;
    StringView view;

    String toString() const;
    AtomString toAtomString() const;
};

inline StringView::StringView()
{
}

inline String StringViewWithUnderlyingString::toString() const
{
    if (view.length() == underlyingString.length()) [[likely]]
        return underlyingString;
    return view.toString();
}

inline AtomString StringViewWithUnderlyingString::toAtomString() const
{
    if (view.length() == underlyingString.length()) [[likely]]
        return AtomString { underlyingString };
    return view.toAtomString();
}

#if CHECK_STRINGVIEW_LIFETIME

inline StringView::~StringView()
{
    setUnderlyingString(nullptr);
}

inline StringView::StringView(StringView&& other)
    : m_characters(other.m_characters)
    , m_length(other.m_length)
    , m_is8Bit(other.m_is8Bit)
{
    ASSERT(other.underlyingStringIsValid());

    other.clear();

    setUnderlyingString(other);
    other.setUnderlyingString(nullptr);
}

inline StringView::StringView(const StringView& other)
    : m_characters(other.m_characters)
    , m_length(other.m_length)
    , m_is8Bit(other.m_is8Bit)
{
    ASSERT(other.underlyingStringIsValid());

    setUnderlyingString(other);
}

inline StringView& StringView::operator=(StringView&& other)
{
    ASSERT(other.underlyingStringIsValid());

    m_characters = other.m_characters;
    m_length = other.m_length;
    m_is8Bit = other.m_is8Bit;

    other.clear();

    setUnderlyingString(other);
    other.setUnderlyingString(nullptr);

    return *this;
}

inline StringView& StringView::operator=(const StringView& other)
{
    ASSERT(other.underlyingStringIsValid());

    m_characters = other.m_characters;
    m_length = other.m_length;
    m_is8Bit = other.m_is8Bit;

    setUnderlyingString(other);

    return *this;
}

#endif // CHECK_STRINGVIEW_LIFETIME

inline void StringView::initialize(std::span<const Latin1Character> characters)
{
    m_characters = characters.data();
    m_length = characters.size();
    m_is8Bit = true;
}

inline void StringView::initialize(std::span<const char16_t> characters)
{
    m_characters = characters.data();
    m_length = characters.size();
    m_is8Bit = false;
}

inline StringView::StringView(std::span<const Latin1Character> characters LIFETIME_BOUND)
{
    initialize(characters);
}

inline StringView::StringView(std::span<const char16_t> characters LIFETIME_BOUND)
{
    initialize(characters);
}

inline StringView::StringView(const char* characters LIFETIME_BOUND)
    : StringView { unsafeSpan(characters) }
{
}

inline StringView::StringView(std::span<const char> characters LIFETIME_BOUND)
{
    initialize(byteCast<Latin1Character>(characters));
}

inline StringView::StringView(const void* characters LIFETIME_BOUND, unsigned length, bool is8bit)
    : m_characters(characters)
    , m_length(length)
    , m_is8Bit(is8bit)
{
}

inline StringView::StringView(ASCIILiteral string)
{
    initialize(string.span8());
}

inline StringView::StringView(const ASCIICString& string LIFETIME_BOUND)
{
    initialize(byteCast<Latin1Character>(string.span()));
}

inline StringView::StringView(const StringImpl& string LIFETIME_BOUND)
{
    setUnderlyingString(&string);
    if (string.is8Bit())
        initialize(string.span8());
    else
        initialize(string.span16());
}

inline StringView::StringView(const StringImpl* string LIFETIME_BOUND)
{
    if (!string)
        return;

    setUnderlyingString(string);
    if (string->is8Bit())
        initialize(string->span8());
    else
        initialize(string->span16());
}

inline StringView::StringView(const String& string LIFETIME_BOUND)
{
    setUnderlyingString(string.impl());
    if (!string.impl()) {
        clear();
        return;
    }
    if (string.is8Bit()) {
        initialize(string.span8());
        return;
    }
    initialize(string.span16());
}

inline StringView::StringView(const AtomString& atomString LIFETIME_BOUND)
    : StringView(atomString.string())
{
}

inline StringView::StringView(const ValueOrReference<String>& string LIFETIME_BOUND)
    : StringView(string.get())
{
}

inline void StringView::clear()
{
    m_characters = nullptr;
    m_length = 0;
    m_is8Bit = true;
}

inline std::span<const Latin1Character> StringView::span8() const LIFETIME_BOUND
{
    ASSERT_WITH_SECURITY_IMPLICATION(is8Bit());
    ASSERT(underlyingStringIsValid());
    return unsafeMakeSpan(static_cast<const Latin1Character*>(m_characters), m_length);
}

inline std::span<const char16_t> StringView::span16() const LIFETIME_BOUND
{
    ASSERT_WITH_SECURITY_IMPLICATION(!is8Bit() || isEmpty());
    ASSERT(underlyingStringIsValid());
    return unsafeMakeSpan(static_cast<const char16_t*>(m_characters), m_length);
}

inline unsigned StringView::hash() const
{
    if (is8Bit())
        return StringHasher::computeHashAndMaskTop8Bits(span8());
    return StringHasher::computeHashAndMaskTop8Bits(span16());
}

template<> ALWAYS_INLINE std::span<const Latin1Character> StringView::span<Latin1Character>() const LIFETIME_BOUND
{
    return span8();
}

template<> ALWAYS_INLINE std::span<const char16_t> StringView::span<char16_t>() const LIFETIME_BOUND
{
    return span16();
}

inline bool StringView::containsOnlyASCII() const
{
    if (is8Bit())
        return charactersAreAllASCII(span8());
    return charactersAreAllASCII(span16());
}

template<size_t N>
class StringView::UpconvertedCharactersWithSize {
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED(UpconvertedCharactersWithSize);
public:
    explicit UpconvertedCharactersWithSize(StringView);
    operator const char16_t*() const LIFETIME_BOUND { return m_characters.data(); }
    const char16_t* get() const LIFETIME_BOUND { return m_characters.data(); }
    operator std::span<const char16_t>() const LIFETIME_BOUND { return m_characters; }
    std::span<const char16_t> span() const LIFETIME_BOUND { return m_characters; }

private:
    Vector<char16_t, N> m_upconvertedCharacters;
    std::span<const char16_t> m_characters;
};

template<size_t N>
inline StringView::UpconvertedCharactersWithSize<N> StringView::upconvertedCharacters() const
{
    return UpconvertedCharactersWithSize<N>(*this);
}

inline bool StringView::isNull() const
{
    return !m_characters;
}

inline bool StringView::isEmpty() const
{
    return !length();
}

inline unsigned StringView::length() const
{
    return m_length;
}

inline StringView::operator bool() const
{
    return !isNull();
}

inline bool StringView::is8Bit() const
{
    return m_is8Bit;
}

inline unsigned StringView::sizeInBytes() const
{
    return m_length * (m_is8Bit ? sizeof(Latin1Character) : sizeof(char16_t));
}

inline StringView StringView::substring(unsigned start, unsigned length) const
{
    if (start >= this->length())
        return emptyStringView();
    unsigned maxLength = this->length() - start;

    if (length >= maxLength) {
        if (!start)
            return *this;
        length = maxLength;
    }

    if (is8Bit()) {
        StringView result(span8().subspan(start, length));
        result.setUnderlyingString(*this);
        return result;
    }
    StringView result(span16().subspan(start, length));
    result.setUnderlyingString(*this);
    return result;
}

inline char16_t StringView::codeUnitAt(unsigned index) const
{
    if (is8Bit())
        return span8()[index];
    return span16()[index];
}

inline char16_t StringView::operator[](unsigned index) const
{
    return codeUnitAt(index);
}

inline char32_t StringView::codePointAt(unsigned index) const
{
    ASSERT(index < length());
    if (m_is8Bit)
        return span8()[index];
    auto characters = span16();
    if (U16_IS_SINGLE(characters[index]))
        return characters[index];
    if (index + 1 < length() && U16_IS_LEAD(characters[index]) && U16_IS_TRAIL(characters[index + 1]))
        return U16_GET_SUPPLEMENTARY(characters[index], characters[index + 1]);
    return characters[index];
}

inline unsigned StringView::codePointCount() const
{
    if (m_is8Bit)
        return length();
    auto characters = span16();
    unsigned count = 0;
    for (size_t i = 0; i < characters.size(); ++count)
        U16_FWD_1(characters, i, characters.size());
    return count;
}

inline char32_t StringView::codePointBefore(unsigned index) const
{
    ASSERT(index > 0 && index <= length());
    unsigned offset = index;
    char32_t codePoint;
    U16_PREV(*this, 0, offset, codePoint);
    return codePoint;
}

inline bool StringView::contains(char16_t character) const
{
    return find(character) != notFound;
}

template<typename CodeUnitMatchFunction>
    requires (std::is_invocable_r_v<bool, CodeUnitMatchFunction, char16_t>)
inline bool StringView::contains(NOESCAPE const CodeUnitMatchFunction& function) const
{
    return find(function) != notFound;
}

template<bool isSpecialCharacter(char16_t)> inline bool StringView::containsOnly() const
{
    if (is8Bit())
        return WTF::containsOnly<isSpecialCharacter>(span8());
    return WTF::containsOnly<isSpecialCharacter>(span16());
}

template<typename CharacterType> inline void StringView::getCharacters8(std::span<CharacterType> destination) const
{
    StringImpl::copyCharacters(destination, span8());
}

template<typename CharacterType> inline void StringView::getCharacters16(std::span<CharacterType> destination) const
{
    StringImpl::copyCharacters(destination, span16());
}

template<typename CharacterType> inline void StringView::getCharacters(std::span<CharacterType> destination) const
{
    if (is8Bit())
        getCharacters8(destination);
    else
        getCharacters16(destination);
}

template<size_t N>
inline StringView::UpconvertedCharactersWithSize<N>::UpconvertedCharactersWithSize(StringView string)
{
    if (!string.is8Bit()) {
        m_characters = string.span16();
        return;
    }
    m_upconvertedCharacters.grow(string.m_length);
    StringImpl::copyCharacters(m_upconvertedCharacters.mutableSpan(), string.span8());
    m_characters = m_upconvertedCharacters.span();
}

inline String StringView::toString() const
{
    if (is8Bit())
        return span8();
    return span16();
}

inline AtomString StringView::toAtomString() const
{
    if (is8Bit())
        return span8();
    return span16();
}

inline AtomString StringView::toExistingAtomString() const
{
    if (is8Bit())
        return AtomStringImpl::lookUp(span8());
    return AtomStringImpl::lookUp(span16());
}

inline float StringView::toFloat(bool& isValid) const
{
    if (is8Bit())
        return charactersToFloat(span8(), &isValid);
    return charactersToFloat(span16(), &isValid);
}

inline double StringView::toDouble(bool& isValid) const
{
    if (is8Bit())
        return charactersToDouble(span8(), &isValid);
    return charactersToDouble(span16(), &isValid);
}

inline String StringView::toStringWithoutCopying() const
{
    if (is8Bit())
        return StringImpl::createWithoutCopying(span8());
    return StringImpl::createWithoutCopying(span16());
}

inline size_t StringView::find(char16_t character, unsigned start) const
{
    if (is8Bit())
        return WTF::find(span8(), character, start);
    return WTF::find(span16(), character, start);
}

inline size_t StringView::find(Latin1Character character, unsigned start) const
{
    if (is8Bit())
        return WTF::find(span8(), character, start);
    return WTF::find(span16(), character, start);
}

template<typename CodeUnitMatchFunction>
    requires (std::is_invocable_r_v<bool, CodeUnitMatchFunction, char16_t>)
inline size_t StringView::find(NOESCAPE const CodeUnitMatchFunction& matchFunction, unsigned start) const
{
    if (is8Bit())
        return WTF::find(span8(), matchFunction, start);
    return WTF::find(span16(), matchFunction, start);
}

SUPPRESS_NODELETE inline size_t StringView::reverseFind(char16_t character, unsigned start) const
{
    if (is8Bit())
        return WTF::reverseFind(span8(), character, start);
    return WTF::reverseFind(span16(), character, start);
}

#if !CHECK_STRINGVIEW_LIFETIME

inline void StringView::invalidate(const StringImpl&)
{
}

#endif

template<> class StringTypeAdapter<StringView> {
public:
    StringTypeAdapter(StringView string)
        : m_string { string }
    {
    }

    unsigned length() const { return m_string.length(); }
    bool is8Bit() const { return m_string.is8Bit(); }
    template<typename CharacterType> void writeTo(std::span<CharacterType> destination) { m_string.getCharacters(destination); }

private:
    StringView m_string;
};

template<typename CharacterType, size_t inlineCapacity> void append(Vector<CharacterType, inlineCapacity>& buffer, StringView string)
{
    size_t oldSize = buffer.size();
    buffer.grow(oldSize + string.length());
    string.getCharacters(buffer.mutableSpan().subspan(oldSize));
}

ALWAYS_INLINE bool equal(StringView a, StringView b, unsigned length)
{
    if (a.m_characters == b.m_characters) {
        ASSERT(a.is8Bit() == b.is8Bit());
        return true;
    }

    return equalCommon(a, b, length);
}

ALWAYS_INLINE bool equal(StringView a, StringView b)
{
    if (a.m_characters == b.m_characters) {
        ASSERT(a.is8Bit() == b.is8Bit());
        return a.length() == b.length();
    }

    return equalCommon(a, b);
}

inline bool equal(StringView a, std::span<const Latin1Character> b)
{
    if (!b.data())
        return !a.isEmpty();
    if (a.isEmpty())
        return !b.data();

    if (a.length() != b.size())
        return false;

    if (a.is8Bit())
        return equal(a.span8().data(), b);
    return equal(a.span16().data(), b);
}

ALWAYS_INLINE bool equal(StringView a, ASCIILiteral b)
{
    return equal(a, b.span8());
}

inline bool equalIgnoringASCIICase(StringView a, StringView b)
{
    return equalIgnoringASCIICaseCommon(a, b);
}

inline bool equalIgnoringASCIICase(StringView a, ASCIILiteral b)
{
    return equalIgnoringASCIICaseCommon(a, b.characters());
}

class WTF_VIEW_TYPE StringView::SplitResult {
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED(SplitResult);
public:
    SplitResult(StringView view LIFETIME_BOUND, char16_t separator, bool allowEmptyEntries);

    class Iterator;
    Iterator begin() const LIFETIME_BOUND;
    Iterator end() const LIFETIME_BOUND;

private:
    StringView m_string;
    char16_t m_separator;
    bool m_allowEmptyEntries;
};

class WTF_VIEW_TYPE StringView::GraphemeClusters {
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED(GraphemeClusters);
public:
    explicit GraphemeClusters(StringView view LIFETIME_BOUND);

    class Iterator;
    Iterator begin() const LIFETIME_BOUND;
    Iterator end() const LIFETIME_BOUND;

private:
    StringView m_stringView;
};

class WTF_VIEW_TYPE StringView::CodePoints {
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED(CodePoints);
public:
    explicit CodePoints(StringView view LIFETIME_BOUND);

    class Iterator;
    Iterator begin() const LIFETIME_BOUND;
    Iterator end() const LIFETIME_BOUND;
    Iterator codePointAt(unsigned index) const LIFETIME_BOUND;

private:
    StringView m_stringView;
};

class WTF_VIEW_TYPE StringView::CodeUnits {
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED(CodeUnits);
public:
    explicit CodeUnits(StringView view LIFETIME_BOUND);

    class Iterator;
    Iterator begin() const LIFETIME_BOUND;
    Iterator end() const LIFETIME_BOUND;

private:
    StringView m_stringView;
};

class WTF_VIEW_TYPE StringView::SplitResult::Iterator {
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED(Iterator);
public:
    using iterator_category = std::forward_iterator_tag;
    using value_type = StringView;
    using difference_type = ptrdiff_t;
    using pointer = value_type*;
    using reference = value_type&;

    NODELETE StringView operator*() const LIFETIME_BOUND_FOR_SWIFT;

    NODELETE WTF_EXPORT_PRIVATE Iterator& operator++();

    NODELETE bool operator==(const Iterator&) const;

private:
    enum PositionTag { AtEnd };
    Iterator(const SplitResult&);
    Iterator(const SplitResult&, PositionTag);

    NODELETE WTF_EXPORT_PRIVATE void findNextSubstring();

    friend SplitResult;

    const SplitResult& m_result;
    unsigned m_position { 0 };
    unsigned m_length;
    bool m_isDone;
};

class WTF_VIEW_TYPE StringView::GraphemeClusters::Iterator {
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED(Iterator);
public:
    Iterator() = delete;
    WTF_EXPORT_PRIVATE Iterator(StringView view LIFETIME_BOUND, unsigned index);
    WTF_EXPORT_PRIVATE ~Iterator();

    Iterator(const Iterator&) = delete;
    WTF_EXPORT_PRIVATE Iterator(Iterator&&);
    Iterator& operator=(const Iterator&) = delete;
    Iterator& operator=(Iterator&&) = delete;

    NODELETE WTF_EXPORT_PRIVATE StringView operator*() const LIFETIME_BOUND_FOR_SWIFT;
    WTF_EXPORT_PRIVATE Iterator& operator++();

    NODELETE WTF_EXPORT_PRIVATE bool operator==(const Iterator&) const;

private:
    class Impl;

    std::unique_ptr<Impl> m_impl;
};

class WTF_VIEW_TYPE StringView::CodePoints::Iterator {
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED(Iterator);
public:
    using iterator_category = std::bidirectional_iterator_tag;
    using value_type = char32_t;
    using difference_type = ptrdiff_t;
    Iterator() = default;
    Iterator(StringView view LIFETIME_BOUND, unsigned index);

    char32_t operator*() const;
    Iterator& operator++();
    Iterator operator++(int);
    Iterator& operator--();
    Iterator operator--(int);

    bool operator==(const Iterator&) const;

private:
    const void* m_begin { nullptr };
    const void* m_current { nullptr };
    const void* m_end { nullptr };
    bool m_is8Bit { true };
#if CHECK_STRINGVIEW_LIFETIME
    StringView m_stringView;
#endif
};

class WTF_VIEW_TYPE StringView::CodeUnits::Iterator {
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED(Iterator);
public:
    Iterator(StringView view LIFETIME_BOUND, unsigned index);

    char16_t operator*() const;
    Iterator& operator++();

    bool operator==(const Iterator&) const;

private:
    StringView m_stringView;
    unsigned m_index;
};

inline auto StringView::graphemeClusters() const -> GraphemeClusters
{
    return GraphemeClusters(*this);
}

inline auto StringView::codePoints() const -> CodePoints
{
    return CodePoints(*this);
}

inline auto StringView::codeUnits() const -> CodeUnits
{
    return CodeUnits(*this);
}

inline StringView::GraphemeClusters::GraphemeClusters(StringView stringView LIFETIME_BOUND)
    : m_stringView(stringView)
{
}

inline auto StringView::GraphemeClusters::begin() const LIFETIME_BOUND -> Iterator
{
    return Iterator(m_stringView, 0);
}

inline auto StringView::GraphemeClusters::end() const LIFETIME_BOUND -> Iterator
{
    return Iterator(m_stringView, m_stringView.length());
}

inline StringView::CodePoints::CodePoints(StringView stringView LIFETIME_BOUND)
    : m_stringView(stringView)
{
}

inline StringView::CodePoints::Iterator::Iterator(StringView stringView LIFETIME_BOUND, unsigned index)
    : m_is8Bit(stringView.is8Bit())
#if CHECK_STRINGVIEW_LIFETIME
    , m_stringView(stringView)
#endif
{
    if (m_is8Bit) {
        auto characters = stringView.span8();
        m_begin = std::to_address(characters.begin());
        m_current = characters.subspan(index).data();
        m_end = std::to_address(characters.end());
    } else {
        auto characters = stringView.span16();
        m_begin = std::to_address(characters.begin());
        m_current = characters.subspan(index).data();
        m_end = std::to_address(characters.end());
    }
}

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN
inline auto StringView::CodePoints::Iterator::operator++() -> Iterator&
{
#if CHECK_STRINGVIEW_LIFETIME
    ASSERT(m_stringView.underlyingStringIsValid());
#endif
    ASSERT_WITH_SECURITY_IMPLICATION(m_current < m_end);
    if (m_is8Bit)
        m_current = static_cast<const Latin1Character*>(m_current) + 1;
    else {
        unsigned i = 0;
        size_t length = static_cast<const char16_t*>(m_end) - static_cast<const char16_t*>(m_current);
        U16_FWD_1(static_cast<const char16_t*>(m_current), i, length);
        m_current = static_cast<const char16_t*>(m_current) + i;
    }
    return *this;
}

inline auto StringView::CodePoints::Iterator::operator++(int) -> Iterator
{
    auto result = *this;
    ++*this;
    return result;
}

inline auto StringView::CodePoints::Iterator::operator--() -> Iterator&
{
#if CHECK_STRINGVIEW_LIFETIME
    ASSERT(m_stringView.underlyingStringIsValid());
#endif
    ASSERT_WITH_SECURITY_IMPLICATION(m_current > m_begin);
    if (m_is8Bit)
        m_current = static_cast<const Latin1Character*>(m_current) - 1;
    else {
        auto* begin = static_cast<const char16_t*>(m_begin);
        auto* current = static_cast<const char16_t*>(m_current);
        unsigned i = current - begin;
        U16_BACK_1(begin, 0, i);
        m_current = begin + i;
    }
    return *this;
}

inline auto StringView::CodePoints::Iterator::operator--(int) -> Iterator
{
    auto result = *this;
    --*this;
    return result;
}

inline char32_t StringView::CodePoints::Iterator::operator*() const
{
#if CHECK_STRINGVIEW_LIFETIME
    ASSERT(m_stringView.underlyingStringIsValid());
#endif
    ASSERT_WITH_SECURITY_IMPLICATION(m_current < m_end);
    if (m_is8Bit)
        return *static_cast<const Latin1Character*>(m_current);
    char32_t codePoint;
    size_t length = static_cast<const char16_t*>(m_end) - static_cast<const char16_t*>(m_current);
    U16_GET(static_cast<const char16_t*>(m_current), 0, 0, length, codePoint);
    return codePoint;
}
WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

inline bool StringView::CodePoints::Iterator::operator==(const Iterator& other) const
{
#if CHECK_STRINGVIEW_LIFETIME
    ASSERT(m_stringView.underlyingStringIsValid());
#endif
    ASSERT(m_is8Bit == other.m_is8Bit);
    ASSERT(m_end == other.m_end);
    return m_current == other.m_current;
}

inline auto StringView::CodePoints::begin() const LIFETIME_BOUND -> Iterator
{
    return Iterator(m_stringView, 0);
}

inline auto StringView::CodePoints::end() const LIFETIME_BOUND -> Iterator
{
    return Iterator(m_stringView, m_stringView.length());
}

inline auto StringView::CodePoints::codePointAt(unsigned index) const LIFETIME_BOUND -> Iterator
{
    return Iterator(m_stringView, index);
}

inline StringView::CodeUnits::CodeUnits(StringView stringView LIFETIME_BOUND)
    : m_stringView(stringView)
{
}

inline StringView::CodeUnits::Iterator::Iterator(StringView stringView LIFETIME_BOUND, unsigned index)
    : m_stringView(stringView)
    , m_index(index)
{
}

inline auto StringView::CodeUnits::Iterator::operator++() -> Iterator&
{
    ++m_index;
    return *this;
}

inline char16_t StringView::CodeUnits::Iterator::operator*() const
{
    return m_stringView.codeUnitAt(m_index);
}

inline bool StringView::CodeUnits::Iterator::operator==(const Iterator& other) const
{
    ASSERT(m_stringView.m_characters == other.m_stringView.m_characters);
    ASSERT(m_stringView.m_length == other.m_stringView.m_length);
    return m_index == other.m_index;
}

inline auto StringView::CodeUnits::begin() const LIFETIME_BOUND -> Iterator
{
    return Iterator(m_stringView, 0);
}

inline auto StringView::CodeUnits::end() const LIFETIME_BOUND -> Iterator
{
    return Iterator(m_stringView, m_stringView.length());
}

inline auto StringView::split(char16_t separator) const -> SplitResult
{
    return SplitResult { *this, separator, false };
}

inline auto StringView::splitAllowingEmptyEntries(char16_t separator) const -> SplitResult
{
    return SplitResult { *this, separator, true };
}

inline StringView::SplitResult::SplitResult(StringView stringView LIFETIME_BOUND, char16_t separator, bool allowEmptyEntries)
    : m_string { stringView }
    , m_separator { separator }
    , m_allowEmptyEntries { allowEmptyEntries }
{
}

inline auto StringView::SplitResult::begin() const LIFETIME_BOUND -> Iterator
{
    return Iterator { *this };
}

inline auto StringView::SplitResult::end() const LIFETIME_BOUND -> Iterator
{
    return Iterator { *this, Iterator::AtEnd };
}

inline StringView::SplitResult::Iterator::Iterator(const SplitResult& result)
    : m_result { result }
    , m_isDone { result.m_string.isEmpty() && !result.m_allowEmptyEntries }
{
    findNextSubstring();
}

inline StringView::SplitResult::Iterator::Iterator(const SplitResult& result, PositionTag)
    : m_result { result }
    , m_position { result.m_string.length() }
    , m_isDone { true }
{
}

inline StringView StringView::SplitResult::Iterator::operator*() const LIFETIME_BOUND_FOR_SWIFT
{
    ASSERT(m_position <= m_result.m_string.length());
    ASSERT(!m_isDone);
    return m_result.m_string.substring(m_position, m_length);
}

inline bool StringView::SplitResult::Iterator::operator==(const Iterator& other) const
{
    ASSERT(&m_result == &other.m_result);
    return m_position == other.m_position && m_isDone == other.m_isDone;
}

template<typename CharacterType, typename MatchedCharacterPredicate>
inline StringView StringView::trim(std::span<const CharacterType> characters, NOESCAPE const MatchedCharacterPredicate& predicate) const
{
    if (!m_length)
        return *this;

    unsigned start = 0;
    unsigned end = m_length - 1;

    while (start <= end && predicate(characters[start]))
        ++start;

    if (start > end)
        return emptyStringView();

    while (end && predicate(characters[end]))
        --end;

    if (!start && end == m_length - 1)
        return *this;

    StringView result(characters.subspan(start, end + 1 - start));
    result.setUnderlyingString(*this);
    return result;
}

inline StringView StringView::trim(CodeUnitMatchFunction predicate) const
{
    if (is8Bit())
        return trim<Latin1Character>(span8(), predicate);
    return trim<char16_t>(span16(), predicate);
}

inline bool equalLettersIgnoringASCIICase(StringView string, ASCIILiteral literal)
{
    return equalLettersIgnoringASCIICaseCommon(string, literal);
}

inline bool startsWithLettersIgnoringASCIICase(StringView string, ASCIILiteral literal)
{
    return startsWithLettersIgnoringASCIICaseCommon(string, literal);
}

inline bool equalIgnoringNullity(StringView a, StringView b)
{
    // FIXME: equal(StringView, StringView) ignores nullity; consider changing to be like other string classes and respecting it.
    return equal(a, b);
}

inline bool hasUnpairedSurrogate(StringView string)
{
    return !string.is8Bit() && !isWellFormedUTF16(string.span16());
}

inline size_t findCommon(StringView haystack, StringView needle, unsigned start)
{
    unsigned needleLength = needle.length();

    if (needleLength == 1) {
        char16_t firstCharacter = needle[0];
        if (haystack.is8Bit())
            return WTF::find(haystack.span8(), firstCharacter, start);
        return WTF::find(haystack.span16(), firstCharacter, start);
    }

    if (start > haystack.length())
        return notFound;

    if (!needleLength)
        return start;

    unsigned searchLength = haystack.length() - start;
    if (needleLength > searchLength)
        return notFound;

    if (haystack.is8Bit()) {
        if (needle.is8Bit())
            return findInner(haystack.span8().subspan(start), needle.span8(), start);
        return findInner(haystack.span8().subspan(start), needle.span16(), start);
    }

    if (needle.is8Bit())
        return findInner(haystack.span16().subspan(start), needle.span8(), start);

    return findInner(haystack.span16().subspan(start), needle.span16(), start);
}

NODELETE SUPPRESS_NODELETE inline size_t findIgnoringASCIICase(StringView source, StringView stringToFind, unsigned start)
{
    unsigned sourceStringLength = source.length();
    unsigned matchLength = stringToFind.length();
    if (!matchLength)
        return std::min(start, sourceStringLength);

    // Check start & matchLength are in range.
    if (start > sourceStringLength)
        return notFound;
    unsigned searchLength = sourceStringLength - start;
    if (matchLength > searchLength)
        return notFound;

    if (source.is8Bit()) {
        if (stringToFind.is8Bit())
            return WTF::findIgnoringASCIICase(source.span8(), stringToFind.span8(), static_cast<size_t>(start));
        return WTF::findIgnoringASCIICase(source.span8(), stringToFind.span16(), static_cast<size_t>(start));
    }

    if (stringToFind.is8Bit())
        return WTF::findIgnoringASCIICase(source.span16(), stringToFind.span8(), static_cast<size_t>(start));
    return WTF::findIgnoringASCIICase(source.span16(), stringToFind.span16(), static_cast<size_t>(start));
}

NODELETE inline bool startsWith(StringView reference, StringView prefix)
{
    if (prefix.length() > reference.length())
        return false;

    if (reference.is8Bit()) {
        if (prefix.is8Bit())
            return equal(reference.span8().data(), prefix.span8());
        return equal(reference.span8().data(), prefix.span16());
    }
    if (prefix.is8Bit())
        return equal(reference.span16().data(), prefix.span8());
    return equal(reference.span16().data(), prefix.span16());
}

NODELETE inline bool startsWithIgnoringASCIICase(StringView reference, StringView prefix)
{
    if (prefix.length() > reference.length())
        return false;

    if (reference.is8Bit()) {
        if (prefix.is8Bit())
            return equalIgnoringASCIICaseWithLength(reference.span8(), prefix.span8(), prefix.length());
        return equalIgnoringASCIICaseWithLength(reference.span8(), prefix.span16(), prefix.length());
    }
    if (prefix.is8Bit())
        return equalIgnoringASCIICaseWithLength(reference.span16(), prefix.span8(), prefix.length());
    return equalIgnoringASCIICaseWithLength(reference.span16(), prefix.span16(), prefix.length());
}

NODELETE inline bool endsWith(StringView reference, StringView suffix)
{
    unsigned suffixLength = suffix.length();
    unsigned referenceLength = reference.length();
    if (suffixLength > referenceLength)
        return false;

    unsigned startOffset = referenceLength - suffixLength;

    if (reference.is8Bit()) {
        if (suffix.is8Bit())
            return equal(reference.span8().subspan(startOffset).data(), suffix.span8());
        return equal(reference.span8().subspan(startOffset).data(), suffix.span16());
    }
    if (suffix.is8Bit())
        return equal(reference.span16().subspan(startOffset).data(), suffix.span8());
    return equal(reference.span16().subspan(startOffset).data(), suffix.span16());
}

NODELETE inline bool endsWithIgnoringASCIICase(StringView reference, StringView suffix)
{
    unsigned suffixLength = suffix.length();
    unsigned referenceLength = reference.length();
    if (suffixLength > referenceLength)
        return false;

    unsigned startOffset = referenceLength - suffixLength;

    if (reference.is8Bit()) {
        if (suffix.is8Bit())
            return equalIgnoringASCIICaseWithLength(reference.span8().subspan(startOffset), suffix.span8(), suffix.length());
        return equalIgnoringASCIICaseWithLength(reference.span8().subspan(startOffset), suffix.span16(), suffix.length());
    }
    if (suffix.is8Bit())
        return equalIgnoringASCIICaseWithLength(reference.span16().subspan(startOffset), suffix.span8(), suffix.length());
    return equalIgnoringASCIICaseWithLength(reference.span16().subspan(startOffset), suffix.span16(), suffix.length());
}

inline size_t String::find(StringView string) const
{
    return m_impl ? m_impl->find(string) : notFound;
}
inline size_t String::find(StringView string, unsigned start) const
{
    return m_impl ? m_impl->find(string, start) : notFound;
}

inline size_t String::findIgnoringASCIICase(StringView string) const
{
    return m_impl ? m_impl->findIgnoringASCIICase(string) : notFound;
}

inline size_t String::findIgnoringASCIICase(StringView string, unsigned start) const
{
    return m_impl ? m_impl->findIgnoringASCIICase(string, start) : notFound;
}

inline size_t String::reverseFind(StringView string, unsigned start) const
{
    return m_impl ? m_impl->reverseFind(string, start) : notFound;
}

inline bool String::contains(StringView string) const
{
    return find(string) != notFound;
}

inline bool String::containsIgnoringASCIICase(StringView string) const
{
    return findIgnoringASCIICase(string) != notFound;
}

inline bool String::containsIgnoringASCIICase(StringView string, unsigned start) const
{
    return findIgnoringASCIICase(string, start) != notFound;
}

[[nodiscard]] inline String makeStringByReplacingAll(const String& string, StringView target, StringView replacement)
{
    if (RefPtr impl = string.impl())
        return String { impl->replace(target, replacement) };
    return string;
}

[[nodiscard]] inline String makeStringByReplacing(const String& string, unsigned start, unsigned length, StringView replacement)
{
    if (RefPtr impl = string.impl())
        return String { impl->replace(start, length, replacement) };
    return string;
}

[[nodiscard]] inline String makeStringByReplacingAll(const String& string, char16_t target, StringView replacement)
{
    if (RefPtr impl = string.impl())
        return String { impl->replace(target, replacement) };
    return string;
}

[[nodiscard]] WTF_EXPORT_PRIVATE String makeStringByReplacingAll(StringView, char16_t target, char16_t replacement);
[[nodiscard]] WTF_EXPORT_PRIVATE String makeStringBySimplifyingNewLinesSlowCase(const String&, unsigned firstCarriageReturnOffset);

[[nodiscard]] inline String makeStringBySimplifyingNewLines(const String& string)
{
    auto firstCarriageReturn = string.find('\r');
    if (firstCarriageReturn == notFound)
        return string;
    return makeStringBySimplifyingNewLinesSlowCase(string, firstCarriageReturn);
}

inline bool String::startsWith(StringView string) const
{
    return m_impl ? m_impl->startsWith(string) : string.isEmpty();
}

inline bool String::startsWithIgnoringASCIICase(StringView string) const
{
    return m_impl ? m_impl->startsWithIgnoringASCIICase(string) : string.isEmpty();
}

inline bool String::endsWith(StringView string) const
{
    return m_impl ? m_impl->endsWith(string) : string.isEmpty();
}

inline bool String::endsWithIgnoringASCIICase(StringView string) const
{
    return m_impl ? m_impl->endsWithIgnoringASCIICase(string) : string.isEmpty();
}

inline bool String::hasInfixStartingAt(StringView prefix, unsigned start) const
{
    SUPPRESS_UNCOUNTED_ARG return m_impl && prefix && m_impl->hasInfixStartingAt(prefix, start);
}

inline bool String::hasInfixEndingAt(StringView suffix, unsigned end) const
{
    SUPPRESS_UNCOUNTED_ARG return m_impl && suffix && m_impl->hasInfixEndingAt(suffix, end);
}

inline size_t AtomString::find(StringView string, size_t start) const
{
    return m_string.find(string, start);
}

inline size_t AtomString::findIgnoringASCIICase(StringView string) const
{
    return m_string.findIgnoringASCIICase(string);
}

inline size_t AtomString::findIgnoringASCIICase(StringView string, size_t start) const
{
    return m_string.findIgnoringASCIICase(string, start);
}

inline bool AtomString::contains(StringView string) const
{
    return m_string.contains(string);
}

inline bool AtomString::containsIgnoringASCIICase(StringView string) const
{
    return m_string.containsIgnoringASCIICase(string);
}

inline bool AtomString::startsWith(StringView string) const
{
    return m_string.startsWith(string);
}

inline bool AtomString::startsWithIgnoringASCIICase(StringView string) const
{
    return m_string.startsWithIgnoringASCIICase(string);
}

inline bool AtomString::endsWith(StringView string) const
{
    return m_string.endsWith(string);
}

inline bool AtomString::endsWithIgnoringASCIICase(StringView string) const
{
    return m_string.endsWithIgnoringASCIICase(string);
}

static inline std::span<const char8_t> nonNullEmptyUTF8Span()
{
    static constexpr char8_t empty = 0;
    return { &empty, 0 };
}

template<typename Func>
inline std::expected<std::invoke_result_t<Func, std::span<const char8_t>>, UTF8ConversionError> tryGetUTF8(NOESCAPE const Func& function, std::span<const Latin1Character> characters)
{
    if (characters.empty())
        return function(nonNullEmptyUTF8Span());

    auto* firstNonASCII = find8NonASCII(characters);
    if (!firstNonASCII)
        return function(byteCast<char8_t>(characters));

    size_t prefixLength = firstNonASCII - characters.data();
    auto bufferSize = checkedSum<size_t>(prefixLength, checkedProduct<size_t>(characters.size() - prefixLength, 2));
    if (bufferSize.hasOverflowed() || !isValidCapacityForVector<char8_t>(bufferSize.value())) [[unlikely]]
        return makeUnexpected(UTF8ConversionError::OutOfMemory);

    Vector<char8_t, 1024> buffer(bufferSize.value());
    memcpySpan(buffer.mutableSpan(), characters.first(prefixLength));
    auto result = Unicode::convert(characters.subspan(prefixLength), buffer.mutableSpan().subspan(prefixLength));
    ASSERT(result.code == Unicode::ConversionResultCode::Success);
    return function(buffer.span().first(prefixLength + result.buffer.size()));
}

template<typename Func>
inline std::expected<std::invoke_result_t<Func, std::span<const char8_t>>, UTF8ConversionError> tryGetUTF8(NOESCAPE const Func& function, std::span<const char16_t> characters, ConversionMode mode)
{
    if (characters.empty())
        return function(nonNullEmptyUTF8Span());

    Vector<char8_t, 1024> bufferVector;
    if (auto result = tryConvertToUTF8(characters, bufferVector, mode); !result)
        return makeUnexpected(result.error());
    return function(bufferVector.span());
}

template<typename Func>
inline std::expected<std::invoke_result_t<Func, std::span<const char8_t>>, UTF8ConversionError> tryGetUTF8(NOESCAPE const Func& function, StringView string, ConversionMode mode)
{
    if (string.is8Bit())
        return tryGetUTF8(function, string.span8());
    return tryGetUTF8(function, string.span16(), mode);
}

#ifdef __swift__
// Swift does not convert a String to a StringView.
inline UTF8CString makeUTF8CString(const String& string, ConversionMode mode = ConversionMode::Lenient)
{
    return makeUTF8CString(StringView { string }, mode);
}

// Swift can't call tryGetUTF8(), which takes a C++ callable. Returns std::nullopt if the string has an unpaired
// surrogate.
inline std::optional<Vector<uint8_t>> strictUTF8Bytes(NOESCAPE_FOR_SWIFT StringView string)
{
    auto bytes = tryGetUTF8([](std::span<const char8_t> utf8) {
        return Vector<uint8_t> { byteCast<uint8_t>(utf8) };
    }, string, ConversionMode::Strict);
    if (!bytes) {
        RELEASE_ASSERT(bytes.error() == UTF8ConversionError::Invalid);
        return std::nullopt;
    }
    return WTF::move(*bytes);
}
#endif

// The conversions that printf-style logging and formatting macros apply to strings. See wtf/Assertions.h.
inline UTF8CString printfStorage(StringView string) { return makeUTF8CString(string); }
inline UTF8CString printfStorage(const String& string) { return makeUTF8CString(StringView { string }); }
inline UTF8CString printfStorage(const AtomString& string) { return makeUTF8CString(StringView { string }); }

template<> struct VectorTraits<StringView> : VectorTraitsBase<false, void> {
    static constexpr bool canMoveWithMemcpy = true;
    static constexpr bool canCopyWithMemcpy = true;
};

template<> struct VectorTraits<StringViewWithUnderlyingString> : VectorTraitsBase<false, void> {
    static constexpr bool canMoveWithMemcpy = true;
};

} // namespace WTF

using WTF::append;
using WTF::equal;
using WTF::makeStringByReplacing;
using WTF::makeStringBySimplifyingNewLines;
using WTF::StringView;
using WTF::StringViewWithUnderlyingString;
using WTF::hasUnpairedSurrogate;
using WTF::utf8Length;
using WTF::convertToUTF8;
using WTF::tryGetUTF8;
using WTF::makeUTF8CString;
using WTF::tryMakeUTF8CString;
using WTF::makeASCIICString;
using WTF::makeLatin1CString;
using WTF::nullStringView;
using WTF::emptyStringView;
using WTF::codePointCompare;
using WTF::codePointCompareLessThan;
using WTF::utf8Bytes;
using WTF::tryUTF8Bytes;

#include <wtf/text/StringImplFunctions.h>
