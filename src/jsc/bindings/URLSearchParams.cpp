/*
 * Copyright (C) 2016 Apple Inc. All rights reserved.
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
 * PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
 * OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#include "URLSearchParams.h"

#include "DOMURL.h"
#include <wtf/URLParser.h>
#include <wtf/SIMDUTF.h>
#include "helpers.h"
#include "JSURLSearchParams.h"
#include "StringSizeLimit.h"
#include "VectorSizeLimit.h"

namespace WebCore {

extern "C" WebCore::URLSearchParams* URLSearchParams__fromJS(JSC::EncodedJSValue value)
{
    return WebCoreCast<WebCore::JSURLSearchParams, WebCore::URLSearchParams>(value);
}

// callback accepting a void* and a const EncodedSlice*, returning void
typedef void (*URLSearchParams__toStringCallback)(void* ctx, const EncodedSlice* str);

// Returns false without a call of the callback if the pairs are too long for a String.
extern "C" bool URLSearchParams__toString(WebCore::URLSearchParams* urlSearchParams, void* ctx, URLSearchParams__toStringCallback callback)
{
    auto result = urlSearchParams->toString();
    if (result.hasException()) [[unlikely]]
        return false;
    String str = result.releaseReturnValue();
    auto slice = Zig::toEncodedSlice(str);
    callback(ctx, &slice);
    return true;
}

static bool canDecodeURLEncodedPart(StringView part)
{
    // There's nothing to decode, so the parser returns the part unchanged.
    if (part.containsOnlyASCII() && part.find('%') == notFound)
        return true;
    size_t utf8Length = part.is8Bit()
        ? simdutf::utf8_length_from_latin1(reinterpret_cast<const char*>(part.span8().data()), part.length())
        : simdutf::utf8_length_from_utf16le(part.span16().data(), part.length());
    return utf8Length <= Bun::maxVectorSize<char16_t>();
}

static bool tryAppendPair(Vector<KeyValuePair<String, String>>& pairs, KeyValuePair<String, String>&& pair)
{
    return pairs.size() < Bun::maxVectorSize<KeyValuePair<String, String>>() && pairs.tryAppend(WTF::move(pair));
}

ExceptionOr<Vector<KeyValuePair<String, String>>> URLSearchParams::parseURLEncodedForm(StringView input)
{
    // A UTF-16 code unit is at most 3 UTF-8 bytes.
    bool mayBeTooLong = static_cast<size_t>(input.length()) * 3 > Bun::maxVectorSize<char16_t>();
    Vector<KeyValuePair<String, String>> pairs;
    for (StringView pair : input.split('&')) {
        if (mayBeTooLong) [[unlikely]] {
            size_t equalIndex = pair.find('=');
            if (equalIndex == notFound ? !canDecodeURLEncodedPart(pair) : !canDecodeURLEncodedPart(pair.left(equalIndex)) || !canDecodeURLEncodedPart(pair.substring(equalIndex + 1)))
                return Exception { OutOfMemoryError };
        }
        if (auto nameAndValue = WTF::URLParser::parseQueryNameAndValue(pair)) {
            if (!tryAppendPair(pairs, WTF::move(*nameAndValue))) [[unlikely]]
                return Exception { OutOfMemoryError };
        }
    }
    return WTF::move(pairs);
}

// https://url.spec.whatwg.org/#concept-urlencoded-byte-serializer: what a byte is written as. 0 stands for "%XX".
static constexpr auto urlEncodedByte = [] {
    std::array<Latin1Character, 256> table {};
    for (unsigned byte = 0; byte < 256; ++byte) {
        if (byte == '*' || byte == '-' || byte == '.' || byte == '_' || (byte >= '0' && byte <= '9') || (byte >= 'A' && byte <= 'Z') || (byte >= 'a' && byte <= 'z'))
            table[byte] = byte;
    }
    table[' '] = '+';
    return table;
}();

// How long a Latin-1 character is once serialized. One from 0x80 up is two UTF-8 bytes.
static constexpr auto urlEncodedLength = [] {
    std::array<uint8_t, 256> table {};
    for (unsigned character = 0; character < 0x80; ++character)
        table[character] = urlEncodedByte[character] ? 1 : 3;
    for (unsigned character = 0x80; character < 256; ++character)
        table[character] = 6;
    return table;
}();

static size_t urlEncodedLengthOf(std::span<const Latin1Character> characters)
{
    size_t length = 0;
    for (auto character : characters)
        length += urlEncodedLength[character];
    return length;
}

// A lone surrogate is U+FFFD, as in a USVString.
static size_t urlEncodedLengthOf(std::span<const char16_t> characters)
{
    size_t length = 0;
    for (size_t i = 0; i < characters.size(); ++i) {
        char16_t character = characters[i];
        if (character < 0x80) [[likely]]
            length += urlEncodedLength[character];
        else if (character < 0x800)
            length += 6;
        else if (U16_IS_LEAD(character) && i + 1 < characters.size() && U16_IS_TRAIL(characters[i + 1])) {
            length += 12;
            ++i;
        } else
            length += 9;
    }
    return length;
}

static size_t urlEncodedLengthOf(const String& string)
{
    return string.is8Bit() ? urlEncodedLengthOf(string.span8()) : urlEncodedLengthOf(string.span16());
}

static Latin1Character* writePercentEncoded(Latin1Character* output, uint8_t byte)
{
    *output++ = '%';
    *output++ = "0123456789ABCDEF"[byte >> 4];
    *output++ = "0123456789ABCDEF"[byte & 0xF];
    return output;
}

static Latin1Character* writeURLEncoded(Latin1Character* output, std::span<const Latin1Character> characters)
{
    for (auto character : characters) {
        if (auto byte = urlEncodedByte[character]) [[likely]]
            *output++ = byte;
        else if (character < 0x80)
            output = writePercentEncoded(output, character);
        else {
            output = writePercentEncoded(output, 0xC0 | (character >> 6));
            output = writePercentEncoded(output, 0x80 | (character & 0x3F));
        }
    }
    return output;
}

static Latin1Character* writeURLEncoded(Latin1Character* output, std::span<const char16_t> characters)
{
    for (size_t i = 0; i < characters.size(); ++i) {
        char32_t character = characters[i];
        if (character < 0x80) [[likely]] {
            if (auto byte = urlEncodedByte[character]) [[likely]]
                *output++ = byte;
            else
                output = writePercentEncoded(output, character);
            continue;
        }
        if (U16_IS_SURROGATE(character)) {
            if (U16_IS_SURROGATE_LEAD(character) && i + 1 < characters.size() && U16_IS_TRAIL(characters[i + 1]))
                character = U16_GET_SUPPLEMENTARY(character, characters[++i]);
            else
                character = 0xFFFD;
        }
        std::array<uint8_t, U8_MAX_LENGTH> utf8;
        size_t utf8Length = 0;
        U8_APPEND_UNSAFE(utf8, utf8Length, character);
        for (size_t j = 0; j < utf8Length; ++j)
            output = writePercentEncoded(output, utf8[j]);
    }
    return output;
}

static Latin1Character* writeURLEncoded(Latin1Character* output, const String& string)
{
    return string.is8Bit() ? writeURLEncoded(output, string.span8()) : writeURLEncoded(output, string.span16());
}

// The first pass finds the length, so the result is one allocation, and only if it fits.
ExceptionOr<String> URLSearchParams::serializeURLEncodedForm(const Vector<KeyValuePair<String, String>>& pairs)
{
    if (pairs.isEmpty())
        return String();
    // An '=' in each pair and an '&' between pairs.
    size_t length = 2 * pairs.size() - 1;
    for (auto& pair : pairs)
        length += urlEncodedLengthOf(pair.key) + urlEncodedLengthOf(pair.value);
    if (Bun::exceedsStringLimit(length)) [[unlikely]]
        return Exception { OutOfMemoryError };
    std::span<Latin1Character> buffer;
    auto serialized = String::tryCreateUninitialized(length, buffer);
    if (serialized.isNull()) [[unlikely]]
        return Exception { OutOfMemoryError };
    auto* output = buffer.data();
    for (auto& pair : pairs) {
        if (output != buffer.data())
            *output++ = '&';
        output = writeURLEncoded(output, pair.key);
        *output++ = '=';
        output = writeURLEncoded(output, pair.value);
    }
    ASSERT(output == buffer.data() + buffer.size());
    return WTF::move(serialized);
}

static ExceptionOr<Vector<KeyValuePair<String, String>>> parseSearch(const String& search)
{
    return URLSearchParams::parseURLEncodedForm(search.startsWith('?') ? StringView(search).substring(1) : StringView(search));
}

URLSearchParams::URLSearchParams(Vector<KeyValuePair<String, String>>&& pairs, DOMURL* associatedURL)
    : m_associatedURL(associatedURL)
    , m_pairs(WTF::move(pairs))
{
}

URLSearchParams::URLSearchParams(const Vector<KeyValuePair<String, String>>& pairs)
    : m_pairs(pairs)
{
}

URLSearchParams::~URLSearchParams() = default;

ExceptionOr<Ref<URLSearchParams>> URLSearchParams::create(const String& init, DOMURL* associatedURL)
{
    auto pairs = parseSearch(init);
    if (pairs.hasException())
        return pairs.releaseException();
    return adoptRef(*new URLSearchParams(pairs.releaseReturnValue(), associatedURL));
}

ExceptionOr<Ref<URLSearchParams>> URLSearchParams::create(std::variant<Vector<Vector<String>>, Vector<KeyValuePair<String, String>>, String>&& variant)
{
    auto visitor = WTF::makeVisitor([&](const Vector<Vector<String>>& vector) -> ExceptionOr<Ref<URLSearchParams>> {
        Vector<KeyValuePair<String, String>> pairs;
        for (const auto& pair : vector) {
            if (pair.size() != 2)
                return Exception { TypeError };
            if (!tryAppendPair(pairs, { pair[0], pair[1] })) [[unlikely]]
                return Exception { OutOfMemoryError };
        }
        return adoptRef(*new URLSearchParams(WTF::move(pairs))); }, [&](const Vector<KeyValuePair<String, String>>& pairs) -> ExceptionOr<Ref<URLSearchParams>> { return adoptRef(*new URLSearchParams(pairs)); }, [&](const String& string) -> ExceptionOr<Ref<URLSearchParams>> { return create(string, nullptr); });
    return std::visit(visitor, variant);
}

String URLSearchParams::get(const StringView name) const
{
    for (const auto& pair : m_pairs) {
        if (pair.key == name)
            return pair.value;
    }
    return String();
}

bool URLSearchParams::has(const StringView name, const String& value) const
{
    for (const auto& pair : m_pairs) {
        if (pair.key == name && (value.isNull() || pair.value == value))
            return true;
    }
    return false;
}

void URLSearchParams::sort()
{
    std::stable_sort(m_pairs.begin(), m_pairs.end(), [](const auto& a, const auto& b) {
        return WTF::codePointCompareLessThan(a.key, b.key);
    });
    updateURL();
    needsSorting = false;
}

ExceptionOr<void> URLSearchParams::set(const String& name, const String& value)
{
    for (auto& pair : m_pairs) {
        if (pair.key != name)
            continue;
        if (pair.value != value)
            pair.value = value;
        bool skippedFirstMatch = false;
        m_pairs.removeAllMatching([&](const auto& pair) {
            if (pair.key == name) {
                if (skippedFirstMatch)
                    return true;
                skippedFirstMatch = true;
            }
            return false;
        });
        updateURL();
        needsSorting = true;
        return {};
    }
    return append(name, value);
}

ExceptionOr<void> URLSearchParams::append(const String& name, const String& value)
{
    if (!tryAppendPair(m_pairs, { name, value })) [[unlikely]]
        return Exception { OutOfMemoryError };
    updateURL();
    needsSorting = true;
    return {};
}

Vector<String> URLSearchParams::getAll(const StringView name) const
{
    Vector<String> values;
    values.reserveInitialCapacity(m_pairs.size());
    for (const auto& pair : m_pairs) {
        if (pair.key == name)
            values.unsafeAppendWithoutCapacityCheck(pair.value);
    }
    values.shrinkToFit();
    return values;
}

void URLSearchParams::remove(const StringView name, const String& value)
{
    m_pairs.removeAllMatching([&](const auto& pair) {
        return pair.key == name && (value.isNull() || pair.value == value);
    });
    updateURL();
    needsSorting = true;
}

ExceptionOr<String> URLSearchParams::toString() const
{
    return serializeURLEncodedForm(m_pairs);
}

void URLSearchParams::updateURL()
{
    if (m_associatedURL)
        m_associatedURL->markSearchParamsDirty();
}

ExceptionOr<void> URLSearchParams::updateFromAssociatedURL()
{
    ASSERT(m_associatedURL);
    m_pairs.clear();
    auto pairs = parseURLEncodedForm(m_associatedURL->urlIgnoringSearchParams().query());
    if (pairs.hasException())
        return pairs.releaseException();
    m_pairs = pairs.releaseReturnValue();
    return {};
}

std::optional<KeyValuePair<String, String>> URLSearchParams::Iterator::next()
{
    auto& pairs = m_target->pairs();
    if (m_index >= pairs.size())
        return std::nullopt;

    auto& pair = pairs[m_index++];
    return KeyValuePair<String, String> { pair.key, pair.value };
}

URLSearchParams::Iterator::Iterator(URLSearchParams& params)
    : m_target(params)
{
}

size_t URLSearchParams::memoryCost() const
{
    size_t cost = sizeof(URLSearchParams);
    for (const auto& pair : m_pairs) {
        cost += pair.key.sizeInBytes();
        cost += pair.value.sizeInBytes();
    }
    return cost;
}
}
