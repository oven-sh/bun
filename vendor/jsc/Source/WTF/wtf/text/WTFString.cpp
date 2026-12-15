/*
 * (C) 1999 Lars Knoll (knoll@kde.org)
 * Copyright (C) 2004-2023 Apple Inc. All rights reserved.
 * Copyright (C) 2007-2009 Torch Mobile, Inc.
 *
 * This library is free software; you can redistribute it and/or
 * modify it under the terms of the GNU Library General Public
 * License as published by the Free Software Foundation; either
 * version 2 of the License, or (at your option) any later version.
 *
 * This library is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
 * Library General Public License for more details.
 *
 * You should have received a copy of the GNU Library General Public License
 * along with this library; see the file COPYING.LIB.  If not, write to
 * the Free Software Foundation, Inc., 51 Franklin Street, Fifth Floor,
 * Boston, MA 02110-1301, USA.
 */

#include "config.h"
#include <wtf/text/WTFString.h>

#include <cmath>
#include <wtf/ASCIICType.h>
#include <wtf/DataLog.h>
#include <wtf/Function.h>
#include <wtf/HexNumber.h>
#include <wtf/StdLibExtras.h>
#include <wtf/Vector.h>
#include <wtf/dtoa.h>
#include <wtf/text/CString.h>
#include <wtf/text/IntegerToStringConversion.h>
#include <wtf/text/MakeString.h>
#include <wtf/text/StringBuilder.h>
#include <wtf/text/StringToIntegerConversion.h>

namespace WTF {

RefPtr<StringImpl> tryMakeStringImplFromParts(std::span<const StringPart> parts)
{
    uint64_t length = 0;
    bool is8Bit = true;
    for (const StringPart& part : parts) {
        length += part.length;
        is8Bit &= part.is8Bit;
    }
    if (length > String::MaxLength) [[unlikely]]
        return nullptr;

    auto write = [&]<typename CharacterType>(std::span<CharacterType> destination, void (*StringPartWriters::* writer)(void*, std::span<CharacterType>)) -> RefPtr<StringImpl> {
        RefPtr result = StringImpl::tryCreateUninitialized(static_cast<size_t>(length), destination);
        if (!result || !destination.data())
            return result;
        for (const StringPart& part : parts) {
            if (part.writers)
                (part.writers->*writer)(part.adapter, destination);
            else
                part.text.getCharacters(destination);
            destination = destination.subspan(part.length);
        }
        return result;
    };
    if (is8Bit)
        return write(std::span<Latin1Character> { }, &StringPartWriters::writeLatin1);
    return write(std::span<char16_t> { }, &StringPartWriters::writeUTF16);
}

// Construct a string with UTF-16 data.
String::String(std::span<const char16_t> characters)
    : m_impl(characters.data() ? RefPtr { StringImpl::create(characters) } : nullptr)
{
}

// Construct a string with latin1 data.
String::String(std::span<const Latin1Character> characters)
    : m_impl(characters.data() ? RefPtr { StringImpl::create(characters) } : nullptr)
{
}

// Construct a string with UTF-8 data.
String::String(std::span<const char8_t> characters)
    : m_impl(StringImpl::create(characters))
{
}

// Construct a string with Latin-1 data. Intentionally private; `char` carries no encoding.
String::String(std::span<const char> characters)
    : m_impl(characters.data() ? RefPtr { StringImpl::create(byteCast<Latin1Character>(characters)) } : nullptr)
{
}

// Construct a string with Latin-1 data, from a null-terminated source.
String::String(const char* nullTerminatedString)
    : m_impl(nullTerminatedString ? RefPtr { StringImpl::create(byteCast<Latin1Character>(unsafeSpan(nullTerminatedString))) } : nullptr)
{
}

char32_t String::codePointAt(unsigned i) const
{
    if (!m_impl || i >= m_impl->length())
        return 0;
    SUPPRESS_UNCOUNTED_ARG return m_impl->codePointAt(i);
}

String makeStringByJoining(std::span<const String> strings, const String& separator)
{
    return makeString(interleave(strings, separator));
}

String makeStringByRemoving(const String& string, unsigned position, unsigned lengthToRemove)
{
    if (!lengthToRemove)
        return string;
    auto length = string.length();
    if (position >= length)
        return string;
    lengthToRemove = std::min(lengthToRemove, length - position);
    StringView view { string };
    return makeString(view.left(position), view.substring(position + lengthToRemove));
}

String String::substringSharingImpl(unsigned offset, unsigned length) const
{
    // FIXME: We used to check against a limit of Heap::minExtraCost / sizeof(char16_t).

    unsigned stringLength = this->length();
    offset = std::min(offset, stringLength);
    length = std::min(length, stringLength - offset);

    if (!offset && length == stringLength)
        return *this;
    SUPPRESS_UNCOUNTED_ARG return StringImpl::createSubstringSharingImpl(*m_impl, offset, length);
}

String String::convertToASCIILowercase() const
{
    // FIXME: Should this function, and the many others like it, be inlined?
    SUPPRESS_UNCOUNTED_ARG return m_impl ? m_impl->convertToASCIILowercase() : String { };
}

String String::convertToASCIIUppercase() const
{
    // FIXME: Should this function, and the many others like it, be inlined?
    SUPPRESS_UNCOUNTED_ARG return m_impl ? m_impl->convertToASCIIUppercase() : String { };
}

String String::convertToLowercaseWithoutLocale() const
{
    // FIXME: Should this function, and the many others like it, be inlined?
    SUPPRESS_UNCOUNTED_ARG return m_impl ? m_impl->convertToLowercaseWithoutLocale() : String { };
}

String String::convertToLowercaseWithoutLocaleStartingAtFailingIndex8Bit(unsigned failingIndex) const
{
    // FIXME: Should this function, and the many others like it, be inlined?
    SUPPRESS_UNCOUNTED_ARG return m_impl ? m_impl->convertToLowercaseWithoutLocaleStartingAtFailingIndex8Bit(failingIndex) : String { };
}

String String::convertToLowercaseWithoutLocaleStartingAtFailingIndex16Bit(unsigned failingIndex) const
{
    SUPPRESS_UNCOUNTED_ARG return m_impl ? m_impl->convertToLowercaseWithoutLocaleStartingAtFailingIndex16Bit(failingIndex) : String { };
}

String String::convertToUppercaseWithoutLocale() const
{
    // FIXME: Should this function, and the many others like it, be inlined?
    SUPPRESS_UNCOUNTED_ARG return m_impl ? m_impl->convertToUppercaseWithoutLocale() : String { };
}

String String::convertToLowercaseWithLocale(const AtomString& localeIdentifier) const
{
    // FIXME: Should this function, and the many others like it, be inlined?
    SUPPRESS_UNCOUNTED_ARG return m_impl ? m_impl->convertToLowercaseWithLocale(localeIdentifier) : String { };
}

String String::convertToUppercaseWithLocale(const AtomString& localeIdentifier) const
{
    // FIXME: Should this function, and the many others like it, be inlined?
    SUPPRESS_UNCOUNTED_ARG return m_impl ? m_impl->convertToUppercaseWithLocale(localeIdentifier) : String { };
}

String String::convertToUppercaseWithoutLocaleStartingAtFailingIndex8Bit(unsigned failingIndex) const
{
    SUPPRESS_UNCOUNTED_ARG return m_impl ? m_impl->convertToUppercaseWithoutLocaleStartingAtFailingIndex8Bit(failingIndex) : String { };
}

String String::convertToUppercaseWithoutLocaleStartingAtFailingIndex16Bit(unsigned failingIndex) const
{
    SUPPRESS_UNCOUNTED_ARG return m_impl ? m_impl->convertToUppercaseWithoutLocaleStartingAtFailingIndex16Bit(failingIndex) : String { };
}

String String::trim(CodeUnitMatchFunction predicate) const
{
    // FIXME: Should this function, and the many others like it, be inlined?
    SUPPRESS_UNCOUNTED_ARG return m_impl ? m_impl->trim(predicate) : String { };
}

String String::simplifyWhiteSpace(CodeUnitMatchFunction isWhiteSpace) const
{
    // FIXME: Should this function, and the many others like it, be inlined?
    SUPPRESS_UNCOUNTED_ARG return m_impl ? m_impl->simplifyWhiteSpace(isWhiteSpace) : String { };
}

String String::foldCase() const
{
    // FIXME: Should this function, and the many others like it, be inlined?
    SUPPRESS_UNCOUNTED_ARG return m_impl ? m_impl->foldCase() : String { };
}

std::expected<Vector<char16_t>, UTF8ConversionError> String::charactersWithoutNullTermination() const
{
    Vector<char16_t> result;
    if (!m_impl)
        return result;

    if (!result.tryReserveInitialCapacity(length() + 1))
        return makeUnexpected(UTF8ConversionError::OutOfMemory);

    if (is8Bit())
        result.append(span8());
    else
        result.append(span16());

    return result;
}

std::expected<Vector<char16_t>, UTF8ConversionError> String::charactersWithNullTermination() const
{
    auto result = charactersWithoutNullTermination();
    if (result)
        result.value().append(0);
    return result;
}

String String::number(int number)
{
    return numberToStringSigned<String>(number);
}

String String::number(unsigned number)
{
    return numberToStringUnsigned<String>(number);
}

String String::number(long number)
{
    return numberToStringSigned<String>(number);
}

String String::number(unsigned long number)
{
    return numberToStringUnsigned<String>(number);
}

String String::number(long long number)
{
    return numberToStringSigned<String>(number);
}

String String::number(unsigned long long number)
{
    return numberToStringUnsigned<String>(number);
}

String String::numberToStringFixedPrecision(float number, unsigned precision, TrailingZerosPolicy trailingZerosTruncatingPolicy)
{
    NumberToStringBuffer buffer;
    return String { numberToFixedPrecisionString(number, precision, buffer, trailingZerosTruncatingPolicy == TrailingZerosPolicy::Truncate) };
}

String String::numberToStringFixedPrecision(double number, unsigned precision, TrailingZerosPolicy trailingZerosTruncatingPolicy)
{
    NumberToStringBuffer buffer;
    return String { numberToFixedPrecisionString(number, precision, buffer, trailingZerosTruncatingPolicy == TrailingZerosPolicy::Truncate) };
}

String String::number(float number)
{
    NumberToStringBuffer buffer;
    return String { numberToStringAndSize(number, buffer) };
}

String String::number(double number)
{
    NumberToStringBuffer buffer;
    return String { numberToStringAndSize(number, buffer) };
}

String String::numberToStringFixedWidth(double number, unsigned decimalPlaces)
{
    NumberToStringBuffer buffer;
    return String { numberToFixedWidthString(number, decimalPlaces, buffer) };
}

double String::toDouble(bool* ok) const
{
    if (!m_impl) {
        if (ok)
            *ok = false;
        return 0.0;
    }
    SUPPRESS_UNCOUNTED_ARG return m_impl->toDouble(ok);
}

float String::toFloat(bool* ok) const
{
    if (!m_impl) {
        if (ok)
            *ok = false;
        return 0.0f;
    }
    SUPPRESS_UNCOUNTED_ARG return m_impl->toFloat(ok);
}

String String::isolatedCopy() const &
{
    // FIXME: Should this function, and the many others like it, be inlined?
    SUPPRESS_UNCOUNTED_ARG return m_impl ? m_impl->isolatedCopy() : String { };
}

String String::isolatedCopy() &&
{
    if (isSafeToSendToAnotherThread()) {
        // Since we know that our string is a temporary that will be destroyed
        // we can just steal the m_impl from it, thus avoiding a copy.
        return { WTF::move(*this) };
    }

    SUPPRESS_UNCOUNTED_ARG return m_impl ? m_impl->isolatedCopy() : String { };
}

bool String::isSafeToSendToAnotherThread() const
{
    // AtomStrings are not safe to send between threads, as ~StringImpl()
    // will try to remove them from the wrong AtomStringTable.
    return isEmpty() || (m_impl->hasOneRef() && !m_impl->isAtom());
}

template<bool allowEmptyEntries>
inline Vector<String> String::splitInternal(StringView separator) const
{
    Vector<String> result;

    unsigned startPos = 0;
    size_t endPos;
    while ((endPos = find(separator, startPos)) != notFound) {
        if (allowEmptyEntries || startPos != endPos)
            result.append(substring(startPos, endPos - startPos));
        startPos = endPos + separator.length();
    }
    if (allowEmptyEntries || startPos != length())
        result.append(substring(startPos));

    return result;
}

template<bool allowEmptyEntries>
inline void String::splitInternal(char16_t separator, NOESCAPE const SplitFunctor& functor) const
{
    StringView view(*this);

    unsigned startPos = 0;
    size_t endPos;
    while ((endPos = find(separator, startPos)) != notFound) {
        if (allowEmptyEntries || startPos != endPos)
            functor(view.substring(startPos, endPos - startPos));
        startPos = endPos + 1;
    }
    if (allowEmptyEntries || startPos != length())
        functor(view.substring(startPos));
}

template<bool allowEmptyEntries>
inline Vector<String> String::splitInternal(char16_t separator) const
{
    Vector<String> result;
    splitInternal<allowEmptyEntries>(separator, [&result](StringView item) {
        result.append(item.toString());
    });

    return result;
}

void String::split(char16_t separator, NOESCAPE const SplitFunctor& functor) const
{
    splitInternal<false>(separator, functor);
}

Vector<String> String::split(char16_t separator) const
{
    return splitInternal<false>(separator);
}

Vector<String> String::split(StringView separator) const
{
    return splitInternal<false>(separator);
}

void String::splitAllowingEmptyEntries(char16_t separator, NOESCAPE const SplitFunctor& functor) const
{
    splitInternal<true>(separator, functor);
}

Vector<String> String::splitAllowingEmptyEntries(char16_t separator) const
{
    return splitInternal<true>(separator);
}

Vector<String> String::splitAllowingEmptyEntries(StringView separator) const
{
    return splitInternal<true>(separator);
}

Latin1CString String::latin1() const
{
    // Basic Latin1 (ISO) encoding - Unicode characters 0..255 are
    // preserved, characters outside of this range are converted to '?'.

    if (isEmpty())
        return Latin1CString { ""_span8 };

    if (is8Bit())
        return Latin1CString { this->span8() };

    auto characters = this->span16();
    std::span<Latin1Character> characterBuffer;
    auto result = Latin1CString::newUninitialized(characters.size(), characterBuffer);

    size_t characterBufferIndex = 0;
    for (auto character : characters)
        characterBuffer[characterBufferIndex++] = !isLatin1(character) ? Latin1Character { '?' } : static_cast<Latin1Character>(character);

    return result;
}

String String::make8Bit(std::span<const char16_t> source)
{
    std::span<Latin1Character> destination;
    String result = String::createUninitialized(source.size(), destination);
    StringImpl::copyCharacters(destination, source);
    return result;
}

void String::convertTo16Bit()
{
    if (isNull() || !is8Bit())
        return;
    std::span<char16_t> destination;
    auto convertedString = String::createUninitialized(length(), destination);
    StringImpl::copyCharacters(destination, span8());
    *this = WTF::move(convertedString);
}

String String::fromUTF8(std::span<const char8_t> codeUnits)
{
    return codeUnits;
}

String String::fromUTF8ReplacingInvalidSequences(std::span<const char8_t> string)
{
    return StringImpl::createReplacingInvalidSequences(string);
}

String String::fromUTF8WithLatin1Fallback(std::span<const char8_t> string)
{
    String utf8 { string };
    if (!utf8) {
        // Do this assertion before chopping the size_t down to unsigned.
        RELEASE_ASSERT(string.size() <= String::MaxLength);
        return byteCast<Latin1Character>(string);
    }
    return utf8;
}

String String::fromCodePoint(char32_t codePoint)
{
    std::array<char16_t, 2> buffer;
    uint8_t length = 0;
    UBool error = false;
    U16_APPEND(buffer, length, 2, codePoint, error);
    return error ? String() : String(std::span { buffer }.first(length));
}

// String Operations

enum class WhitespacePolicy : bool { Skip, Preserve };
enum class ParseMode : bool { General, Fixed };

template<typename CharacterType, TrailingJunkPolicy trailingJunkPolicy, WhitespacePolicy whitespacePolicy, ParseMode mode>
static inline double toDoubleType(std::span<const CharacterType> data, bool* ok, size_t& parsedLength)
{
    size_t leadingSpacesLength = 0;
    if constexpr (whitespacePolicy == WhitespacePolicy::Skip) {
        while (leadingSpacesLength < data.size() && isUnicodeCompatibleASCIIWhitespace(data[leadingSpacesLength]))
            ++leadingSpacesLength;
    }

    double number;
    if constexpr (mode == ParseMode::Fixed)
        number = parseFixedDouble(data.subspan(leadingSpacesLength), parsedLength);
    else
        number = parseDouble(data.subspan(leadingSpacesLength), parsedLength);

    if (!parsedLength) {
        if (ok)
            *ok = false;
        return 0.0;
    }

    parsedLength += leadingSpacesLength;
    if (ok)
        *ok = trailingJunkPolicy == TrailingJunkPolicy::Allow || parsedLength == data.size();
    return number;
}

double charactersToDouble(std::span<const Latin1Character> data, bool* ok)
{
    size_t parsedLength;
    return toDoubleType<Latin1Character, TrailingJunkPolicy::Disallow, WhitespacePolicy::Skip, ParseMode::General>(data, ok, parsedLength);
}

double charactersToDouble(std::span<const char16_t> data, bool* ok)
{
    size_t parsedLength;
    return toDoubleType<char16_t, TrailingJunkPolicy::Disallow, WhitespacePolicy::Skip, ParseMode::General>(data, ok, parsedLength);
}

double charactersToFixedDouble(std::span<const Latin1Character> data, bool* ok)
{
    size_t parsedLength;
    return toDoubleType<Latin1Character, TrailingJunkPolicy::Disallow, WhitespacePolicy::Preserve, ParseMode::Fixed>(data, ok, parsedLength);
}

double charactersToFixedDouble(std::span<const char16_t> data, bool* ok)
{
    size_t parsedLength;
    return toDoubleType<char16_t, TrailingJunkPolicy::Disallow, WhitespacePolicy::Preserve, ParseMode::Fixed>(data, ok, parsedLength);
}

NODELETE static inline float doubleToFloatCheckingOverflow(double number, bool* isValid)
{
    float result = static_cast<float>(number);
    if (isValid && *isValid && std::isfinite(number) && !std::isfinite(result))
        *isValid = false;
    return result;
}

float charactersToFloat(std::span<const Latin1Character> data, bool* ok)
{
    size_t parsedLength;
    double number = toDoubleType<Latin1Character, TrailingJunkPolicy::Disallow, WhitespacePolicy::Skip, ParseMode::General>(data, ok, parsedLength);
    return doubleToFloatCheckingOverflow(number, ok);
}

float charactersToFloat(std::span<const char16_t> data, bool* ok)
{
    size_t parsedLength;
    double number = toDoubleType<char16_t, TrailingJunkPolicy::Disallow, WhitespacePolicy::Skip, ParseMode::General>(data, ok, parsedLength);
    return doubleToFloatCheckingOverflow(number, ok);
}

float charactersToFloat(std::span<const Latin1Character> data, size_t& parsedLength)
{
    double number = toDoubleType<Latin1Character, TrailingJunkPolicy::Allow, WhitespacePolicy::Skip, ParseMode::General>(data, nullptr, parsedLength);
    return static_cast<float>(number);
}

float charactersToFloat(std::span<const char16_t> data, size_t& parsedLength)
{
    double number = toDoubleType<char16_t, TrailingJunkPolicy::Allow, WhitespacePolicy::Skip, ParseMode::General>(data, nullptr, parsedLength);
    return static_cast<float>(number);
}

const StaticString nullStringData { nullptr };
const StaticString emptyStringData { &StringImpl::s_emptyAtomString };

} // namespace WTF

#ifndef NDEBUG

// For use in the debugger.
String* string(const char*);
Vector<char> asciiDebug(StringImpl* impl);
Vector<char> asciiDebug(String& string);

void String::show() const
{
    auto ascii = asciiDebug(impl());
    auto span = ascii.span();
    dataLogF("%.*s\n", static_cast<int>(span.size()), span.data());
}

String* string(const char* s)
{
    // Intentionally leaks memory!
    return new String(String::fromLatin1(s));
}

Vector<char> asciiDebug(StringImpl* impl)
{
    if (!impl)
        return asciiDebug(String("[null]"_s).impl());

    StringBuilder buffer;
    for (unsigned i = 0; i < impl->length(); ++i) {
        char16_t ch = (*impl)[i];
        if (isASCIIPrintable(ch)) {
            if (ch == '\\')
                buffer.append(ch);
            buffer.append(ch);
        } else {
            buffer.append('\\', 'u', hex(ch, 4));
        }
    }
    return { makeLossyASCIICString(buffer.toString()).spanIncludingNullTerminator() };
}

Vector<char> asciiDebug(String& string)
{
    return asciiDebug(string.impl());
}

#endif
