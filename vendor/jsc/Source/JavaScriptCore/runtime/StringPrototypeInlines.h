/*
 * Copyright (C) 2019-2024, 2026 Apple, Inc. All rights reserved.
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

#include "AOTKeyedLookup.h"
#include "CachedCallInlines.h"
#include "ExceptionHelpers.h"
#include "JSCellButterfly.h"
#include "ObjectConstructor.h"
#include "ParseInt.h"
#include "StringPrototype.h"
#include "StringReplaceCacheInlines.h"
#include "RegExpGlobalData.h"
#include "RegExpGlobalDataInlines.h"
#include "RegExpObject.h"
#include "RegExpObjectInlines.h"
#include <wtf/Range.h>
#include <wtf/SIMDHelpers.h>
#include <wtf/text/MakeString.h>
#include <wtf/text/StringSearch.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

inline Structure* StringPrototype::createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
{
    return Structure::create(vm, globalObject, prototype, TypeInfo(DerivedStringObjectType, StructureFlags), info());
}

ALWAYS_INLINE std::tuple<int32_t, int32_t> extractSliceOffsets(int32_t length, int32_t startValue, std::optional<int32_t> endValue)
{
    int32_t from;
    if (startValue < 0)
        from = std::max<int32_t>(length + startValue, 0);
    else
        from = std::min<int32_t>(startValue, length);

    int32_t end = endValue.value_or(length);
    int32_t to;
    if (end < 0)
        to = std::max<int32_t>(length + end, 0);
    else
        to = std::min<int32_t>(end, length);

    if (from >= to)
        return { 0, 0 };
    return { from, to };
}

enum class TrimKind : uint8_t {
    TrimStart = 1,
    TrimEnd = 2,
    TrimBoth = TrimStart | TrimEnd
};

template<TrimKind trimKind>
ALWAYS_INLINE std::tuple<unsigned, unsigned> extractTrimOffsets(StringView view)
{
    unsigned left = 0;
    unsigned right = view.length();
    auto scan = [&](auto characters) ALWAYS_INLINE_LAMBDA {
        if constexpr (static_cast<uint8_t>(trimKind) & static_cast<uint8_t>(TrimKind::TrimStart)) {
            while (left < right && isStrWhiteSpace(characters[left]))
                left++;
        }
        if constexpr (static_cast<uint8_t>(trimKind) & static_cast<uint8_t>(TrimKind::TrimEnd)) {
            while (right > left && isStrWhiteSpace(characters[right - 1]))
                right--;
        }
    };
    if (view.is8Bit())
        scan(view.span8());
    else
        scan(view.span16());
    return { left, right };
}

template<TrimKind trimKind>
ALWAYS_INLINE JSString* stringTrim(JSGlobalObject* globalObject, JSString* string)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto view = string->view(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);

    auto [left, right] = extractTrimOffsets<trimKind>(view);

    if (!left && right == view->length())
        return string;
    RELEASE_AND_RETURN(scope, jsSubstring(globalObject, vm, string, left, right - left));
}

template<typename T> concept Arithmetic = std::is_arithmetic_v<T>;

template<Arithmetic NumberType>
ALWAYS_INLINE JSString* stringSlice(JSGlobalObject* globalObject, VM& vm, JSString* string, int32_t length, NumberType start, std::optional<NumberType> endValue)
{
    if constexpr (std::is_same_v<NumberType, int32_t>) {
        auto [from, to] = extractSliceOffsets(length, start, endValue);
        return jsSubstring(globalObject, vm, string, from, to - from);
    } else {
        NumberType from = start < 0 ? length + start : start;
        NumberType end = endValue.value_or(length);
        NumberType to = end < 0 ? length + end : end;
        if (to > from && to > 0 && from < length) {
            if (from < 0)
                from = 0;
            if (to > length)
                to = length;
            return jsSubstring(globalObject, vm, string, static_cast<unsigned>(from), static_cast<unsigned>(to) - static_cast<unsigned>(from));
        }
        return jsEmptyString(vm);
    }
}

ALWAYS_INLINE std::tuple<int32_t, int32_t> extractSubstringOffsets(int32_t length, int32_t startValue, std::optional<int32_t> endValue)
{
    int32_t start = std::clamp(startValue, 0, length);
    int32_t end = std::clamp(endValue.value_or(length), 0, length);

    ASSERT(start >= 0);
    ASSERT(end >= 0);
    if (start > end)
        std::swap(start, end);
    return { start, end };
}

ALWAYS_INLINE std::tuple<int32_t, int32_t> extractSubstrOffsets(int32_t length, int32_t startValue, std::optional<int32_t> lengthValue)
{
    int32_t from;
    if (startValue < 0)
        from = std::max<int32_t>(length + startValue, 0);
    else
        from = std::min<int32_t>(startValue, length);

    int32_t span = lengthValue.value_or(length - from);
    if (span <= 0)
        return { 0, 0 };
    return { from, std::min<int32_t>(span, length - from) };
}

ALWAYS_INLINE JSString* stringSubstring(JSGlobalObject* globalObject, JSString* string, int32_t startValue, std::optional<int32_t> endValue)
{
    int length = string->length();
    RELEASE_ASSERT(length >= 0);

    auto [start, end] = extractSubstringOffsets(length, startValue, endValue);

    return jsSubstring(globalObject, string, start, end - start);
}

ALWAYS_INLINE JSString* jsSpliceSubstringsWithSeparators(JSGlobalObject* globalObject, JSString* sourceVal, StringView source, const Range<int32_t>* substringRanges, int rangeCount, const RefPtr<StringImpl>* separators, int separatorCount)
{
    VM& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (rangeCount == 1 && separatorCount == 0) {
        int sourceSize = source.length();
        int position = substringRanges[0].begin();
        int length = substringRanges[0].distance();
        if (position <= 0 && length >= sourceSize)
            return sourceVal;
        auto resolved = sourceVal->value(globalObject);
        RETURN_IF_EXCEPTION(scope, nullptr);
        // We could call String::substringSharingImpl(), but this would result in redundant checks.
        RELEASE_AND_RETURN(scope, jsString(vm, StringImpl::createSubstringSharingImpl(*resolved->get(), std::max(0, position), std::min(sourceSize, length))));
    }

    if (rangeCount == 2 && separatorCount == 1) {
        // Only profitable when jsString() below would create a rope. For shorter results, jsString()
        // flattens via tryMakeString anyway, so the substrings and the extra copy are pure overhead
        // compared to the generic single-allocation path below.
        CheckedInt32 length = substringRanges[0].distance();
        length += substringRanges[1].distance();
        length += WTF::length(separators[0]);
        if (!length.hasOverflowed()) [[likely]] {
            if (shouldMakeRope(length.value(), /* newFiberCount */ 3)) {
                auto resolved = sourceVal->value(globalObject);
                RETURN_IF_EXCEPTION(scope, nullptr);
                RefPtr<StringImpl> leftPart(StringImpl::createSubstringSharingImpl(*resolved->get(), substringRanges[0].begin(), substringRanges[0].distance()));
                RefPtr<StringImpl> rightPart(StringImpl::createSubstringSharingImpl(*resolved->get(), substringRanges[1].begin(), substringRanges[1].distance()));
                RELEASE_AND_RETURN(scope, jsString(globalObject, leftPart, protect(separators[0]), rightPart));
            }
        }
    }

    CheckedInt32 totalLength = 0;
    bool allSeparators8Bit = true;
    for (int i = 0; i < rangeCount; i++)
        totalLength += substringRanges[i].distance();
    for (int i = 0; i < separatorCount; i++) {
        totalLength += WTF::length(separators[i]);
        if (WTF::length(separators[i]) && !is8Bit(separators[i]))
            allSeparators8Bit = false;
    }
    if (totalLength.hasOverflowed()) {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }

    if (!totalLength)
        return jsEmptyString(vm);

    if (source.is8Bit() && allSeparators8Bit) {
        std::span<Latin1Character> buffer;
        auto impl = StringImpl::tryCreateUninitialized(totalLength, buffer);
        if (!impl) {
            throwOutOfMemoryError(globalObject, scope);
            return nullptr;
        }

        int maxCount = std::max(rangeCount, separatorCount);
        Checked<int, AssertNoOverflow> bufferPos = 0;
        for (int i = 0; i < maxCount; i++) {
            if (i < rangeCount) {
                auto substring = StringView { source }.substring(substringRanges[i].begin(), substringRanges[i].distance());
                substring.getCharacters8(buffer.subspan(bufferPos.value()));
                bufferPos += substring.length();
            }
            if (i < separatorCount) {
                StringView separator = separators[i];
                separator.getCharacters8(buffer.subspan(bufferPos.value()));
                bufferPos += separator.length();
            }
        }

        RELEASE_AND_RETURN(scope, jsString(vm, impl.releaseNonNull()));
    }

    std::span<char16_t> buffer;
    auto impl = StringImpl::tryCreateUninitialized(totalLength, buffer);
    if (!impl) {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }

    int maxCount = std::max(rangeCount, separatorCount);
    Checked<int, AssertNoOverflow> bufferPos = 0;
    for (int i = 0; i < maxCount; i++) {
        if (i < rangeCount) {
            auto substring = StringView { source }.substring(substringRanges[i].begin(), substringRanges[i].distance());
            substring.getCharacters(buffer.subspan(bufferPos.value()));
            bufferPos += substring.length();
        }
        if (i < separatorCount) {
            StringView separator = separators[i];
            separator.getCharacters(buffer.subspan(bufferPos.value()));
            bufferPos += separator.length();
        }
    }

    RELEASE_AND_RETURN(scope, jsString(vm, impl.releaseNonNull()));
}

ALWAYS_INLINE JSString* jsSpliceSubstringsWithSeparator(JSGlobalObject* globalObject, JSString* sourceVal, StringView source, const Range<int32_t>* substringRanges, int rangeCount, JSString* separatorVal, StringImpl* separator, int separatorCount)
{
    VM& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (rangeCount == 1 && separatorCount == 0) {
        int sourceSize = source.length();
        int position = substringRanges[0].begin();
        int length = substringRanges[0].distance();
        if (position <= 0 && length >= sourceSize)
            return sourceVal;
        auto resolved = sourceVal->value(globalObject);
        RETURN_IF_EXCEPTION(scope, nullptr);
        // We could call String::substringSharingImpl(), but this would result in redundant checks.
        RELEASE_AND_RETURN(scope, jsString(vm, StringImpl::createSubstringSharingImpl(*resolved->get(), std::max(0, position), std::min(sourceSize, length))));
    }

    if (rangeCount == 2 && separatorCount == 1) {
        // Only profitable when jsString() below would create a rope. For shorter results, jsString()
        // flattens via tryMakeString anyway, so the substrings and the extra copy are pure overhead
        // compared to the generic single-allocation path below.
        CheckedInt32 length = substringRanges[0].distance();
        length += substringRanges[1].distance();
        length += WTF::length(separator);
        if (!length.hasOverflowed()) [[likely]] {
            if (separatorVal) {
                if (shouldMakeRope(length.value(), /* newFiberCount */ 2)) {
                    auto resolved = sourceVal->value(globalObject);
                    RETURN_IF_EXCEPTION(scope, nullptr);
                    JSString* leftPart = jsString(vm, StringImpl::createSubstringSharingImpl(*resolved->get(), substringRanges[0].begin(), substringRanges[0].distance()));
                    JSString* rightPart = jsString(vm, StringImpl::createSubstringSharingImpl(*resolved->get(), substringRanges[1].begin(), substringRanges[1].distance()));
                    RELEASE_AND_RETURN(scope, jsString(globalObject, leftPart, separatorVal, rightPart));
                }
            } else if (shouldMakeRope(length.value(), /* newFiberCount */ 3)) {
                auto resolved = sourceVal->value(globalObject);
                RETURN_IF_EXCEPTION(scope, nullptr);
                RefPtr<StringImpl> leftPart(StringImpl::createSubstringSharingImpl(*resolved->get(), substringRanges[0].begin(), substringRanges[0].distance()));
                RefPtr<StringImpl> rightPart(StringImpl::createSubstringSharingImpl(*resolved->get(), substringRanges[1].begin(), substringRanges[1].distance()));
                RELEASE_AND_RETURN(scope, jsString(globalObject, leftPart, separator, rightPart));
            }
        }
    }

    CheckedInt32 totalLength = 0;
    bool allSeparators8Bit = !WTF::length(separator) || is8Bit(separator);
    for (int i = 0; i < rangeCount; i++)
        totalLength += substringRanges[i].distance();
    totalLength += CheckedInt32(separatorCount) * WTF::length(separator);
    if (totalLength.hasOverflowed()) {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }

    if (!totalLength)
        return jsEmptyString(vm);

    if (source.is8Bit() && allSeparators8Bit) {
        std::span<Latin1Character> buffer;
        auto impl = StringImpl::tryCreateUninitialized(totalLength, buffer);
        if (!impl) {
            throwOutOfMemoryError(globalObject, scope);
            return nullptr;
        }

        int maxCount = std::max(rangeCount, separatorCount);
        Checked<int, AssertNoOverflow> bufferPos = 0;
        for (int i = 0; i < maxCount; i++) {
            if (i < rangeCount) {
                auto substring = StringView { source }.substring(substringRanges[i].begin(), substringRanges[i].distance());
                substring.getCharacters8(buffer.subspan(bufferPos.value()));
                bufferPos += substring.length();
            }
            if (i < separatorCount) {
                StringView { separator }.getCharacters8(buffer.subspan(bufferPos.value()));
                bufferPos += WTF::length(separator);
            }
        }

        RELEASE_AND_RETURN(scope, jsString(vm, impl.releaseNonNull()));
    }

    std::span<char16_t> buffer;
    auto impl = StringImpl::tryCreateUninitialized(totalLength, buffer);
    if (!impl) {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }

    int maxCount = std::max(rangeCount, separatorCount);
    Checked<int, AssertNoOverflow> bufferPos = 0;
    for (int i = 0; i < maxCount; i++) {
        if (i < rangeCount) {
            auto substring = StringView { source }.substring(substringRanges[i].begin(), substringRanges[i].distance());
            substring.getCharacters(buffer.subspan(bufferPos.value()));
            bufferPos += substring.length();
        }
        if (i < separatorCount) {
            StringView { separator }.getCharacters(buffer.subspan(bufferPos.value()));
            bufferPos += WTF::length(separator);
        }
    }

    RELEASE_AND_RETURN(scope, jsString(vm, impl.releaseNonNull()));
}

enum class StringReplaceSubstitutions : bool { No, Yes };
template<StringReplaceSubstitutions substitutions>
ALWAYS_INLINE RefPtr<StringImpl> tryMakeReplacedString(StringImpl* string, StringImpl* replacement, size_t matchStart, size_t matchEnd)
{
    if constexpr (substitutions == StringReplaceSubstitutions::Yes) {
        size_t dollarPos = find(replacement, '$');
        if (dollarPos != WTF::notFound) {
            StringBuilder builder(OverflowPolicy::RecordOverflow);
            int ovector[2] = { static_cast<int>(matchStart), static_cast<int>(matchEnd) };
            substituteBackreferencesSlow(builder, replacement, string, ovector, nullptr, dollarPos);
            if (builder.hasOverflowed()) [[unlikely]]
                return { };
            if (auto result = tryMakeString(StringView(string).substring(0, matchStart), StringView { builder }, StringView(string).substring(matchEnd, length(string) - matchEnd)); !result.isNull()) [[likely]]
                return result.releaseImpl();
        }
    }
    return tryMakeString(StringView(string).substring(0, matchStart), replacement, StringView(string).substring(matchEnd, length(string) - matchEnd)).releaseImpl();
}

enum class StringReplaceUseTable : bool { No, Yes };
template<StringReplaceSubstitutions substitutions, StringReplaceUseTable useTable, typename TableType>
ALWAYS_INLINE JSString* stringReplaceStringString(JSGlobalObject* globalObject, JSString* stringCell, StringImpl* string, StringImpl* search, JSString* replacementCell, StringImpl* replacement, const TableType* table)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    size_t matchStart;
    if constexpr (useTable == StringReplaceUseTable::Yes)
        matchStart = table->find(string, search);
    else {
        UNUSED_PARAM(table);
        matchStart = StringView(string).find(vm.adaptiveStringSearcherTables(), StringView(search));
    }
    if (matchStart == notFound)
        return stringCell;

    size_t searchLength = length(search);
    size_t matchEnd = matchStart + searchLength;

    bool noSubstitutions = substitutions == StringReplaceSubstitutions::No;
    if constexpr (substitutions == StringReplaceSubstitutions::Yes)
        noSubstitutions = find(replacement, '$') == WTF::notFound;

    if (noSubstitutions) {
        std::array<JSString*, 3> strings { };
        size_t count = 0;
        if (matchStart) {
            strings[count++] = jsSubstring(globalObject, vm, stringCell, 0, matchStart);
            RETURN_IF_EXCEPTION(scope, nullptr);
        }

        if (!isEmpty(replacement))
            strings[count++] = replacementCell;

        unsigned suffixLength = length(string) - matchEnd;
        if (suffixLength) {
            strings[count++] = jsSubstring(globalObject, vm, stringCell, matchEnd, suffixLength);
            RETURN_IF_EXCEPTION(scope, nullptr);
        }

        switch (count) {
        case 0:
            return jsEmptyString(vm);
        case 1:
            return strings[0];
        case 2:
            RELEASE_AND_RETURN(scope, jsString(globalObject, strings[0], strings[1]));
        case 3:
            RELEASE_AND_RETURN(scope, jsString(globalObject, strings[0], strings[1], strings[2]));
        default:
            RELEASE_ASSERT_NOT_REACHED();
            return nullptr;
        }
    }

    auto result = tryMakeReplacedString<StringReplaceSubstitutions::Yes>(string, replacement, matchStart, matchEnd);
    if (!result) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }

    return jsString(vm, WTF::move(result));
}

template<StringReplaceSubstitutions substitutions, StringReplaceUseTable useTable, typename TableType>
ALWAYS_INLINE JSString* stringReplaceAllStringString(JSGlobalObject* globalObject, JSString* stringCell, StringImpl* string, StringImpl* search, StringImpl* replacement, const TableType* table)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    Vector<size_t, 16> matchStarts;
    size_t searchLength = length(search);

    size_t matchStart = 0;
    while (true) {
        if constexpr (useTable == StringReplaceUseTable::Yes)
            matchStart = table->find(StringView(string).substring(matchStart), search);
        else
            matchStart = StringView(string).find(vm.adaptiveStringSearcherTables(), StringView(search), matchStart);

        if (matchStart == notFound)
            break;

        if (!matchStarts.tryAppend(matchStart)) [[unlikely]] {
            throwOutOfMemoryError(globalObject, scope);
            return nullptr;
        }
        matchStart += searchLength;
        if (isEmpty(search))
            ++matchStart;
    }

    if (matchStarts.isEmpty())
        return stringCell;

    auto resultLength = CheckedSize { length(string) + matchStarts.size() * (length(replacement) - searchLength) };

    StringBuilder resultBuilder(OverflowPolicy::RecordOverflow);
    resultBuilder.reserveCapacity(resultLength);

    size_t lastMatchEnd = 0;
    for (auto start : matchStarts) {
        resultBuilder.append(StringView(string).substring(lastMatchEnd, start - lastMatchEnd));
        if constexpr (substitutions == StringReplaceSubstitutions::Yes) {
            int ovector[2] = { static_cast<int>(start), static_cast<int>(start + searchLength) };
            substituteBackreferences(resultBuilder, replacement, string, ovector, nullptr);
        } else
            resultBuilder.append(replacement);
        lastMatchEnd = start + searchLength;
    }
    resultBuilder.append(StringView(string).substring(lastMatchEnd));

    if (resultBuilder.hasOverflowed()) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }

    return jsString(vm, WTF::move(resultBuilder).toString().releaseImpl());
}

enum class StringReplaceMode : bool { Single, Global };
template <StringReplaceMode mode>
inline JSString* replaceUsingStringSearch(VM& vm, JSGlobalObject* globalObject, JSString* jsString, StringImpl* string, StringImpl* searchString, JSValue replaceValue)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    CallData callData;
    JSString* replacementCell = nullptr;
    if (replaceValue.isString())
        replacementCell = asString(replaceValue);
    else {
        callData = JSC::getCallDataInline(replaceValue);
        if (callData.type == CallData::Type::None) {
            replacementCell = replaceValue.toString(globalObject);
            RETURN_IF_EXCEPTION(scope, nullptr);
        }
    }

    if (replacementCell) {
        auto replaceString = replacementCell->value(globalObject);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if constexpr (mode == StringReplaceMode::Single)
            RELEASE_AND_RETURN(scope, (stringReplaceStringString<StringReplaceSubstitutions::Yes, StringReplaceUseTable::No, BoyerMooreHorspoolTable<uint8_t>>(globalObject, jsString, string, searchString, replacementCell, replaceString->get(), nullptr)));
        else {
            ASSERT(mode == StringReplaceMode::Global);
            RELEASE_AND_RETURN(scope, (stringReplaceAllStringString<StringReplaceSubstitutions::Yes, StringReplaceUseTable::No, BoyerMooreHorspoolTable<uint8_t>>(globalObject, jsString, string, searchString, replaceString->get(), nullptr)));
        }
    }

    ASSERT(callData.type != CallData::Type::None);
    size_t matchStart = StringView(string).find(vm.adaptiveStringSearcherTables(), StringView(searchString));
    if (matchStart == notFound)
        return jsString;

    std::optional<CachedCall> cachedCall;
    if (callData.type == CallData::Type::JS) {
        cachedCall.emplace(globalObject, uncheckedDowncast<JSFunction>(replaceValue), 3);
        RETURN_IF_EXCEPTION(scope, nullptr);
    } else if (callData.type == CallData::Type::Compiled) {
        cachedCall.emplace(globalObject, asObject(replaceValue), callData, 3);
        RETURN_IF_EXCEPTION(scope, nullptr);
    }

    size_t endOfLastMatch = 0;
    size_t searchStringLength = length(searchString);
    Vector<Range<int32_t>, 16> sourceRanges;
    Vector<RefPtr<StringImpl>, 16> replacements;
    do {
        JSValue replacement;
        if (cachedCall) {
            auto* substring = jsSubstring(globalObject, vm, jsString, matchStart, searchStringLength);
            RETURN_IF_EXCEPTION(scope, nullptr);
            replacement = cachedCall->callWithArguments(globalObject, jsUndefined(), substring, jsNumber(matchStart), jsString);
            RETURN_IF_EXCEPTION(scope, nullptr);
        } else {
            auto* substring = jsSubstring(globalObject, vm, jsString, matchStart, searchString->length());
            RETURN_IF_EXCEPTION(scope, nullptr);
            auto args = WTF::toArray<EncodedJSValue>({
                JSValue::encode(substring),
                JSValue::encode(jsNumber(matchStart)),
                JSValue::encode(jsString),
            });
            replacement = call(globalObject, replaceValue, callData, jsUndefined(), ArgList { args.data(), args.size() });
            RETURN_IF_EXCEPTION(scope, nullptr);
        }
        RefPtr<StringImpl> replaceString = replacement.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, nullptr);

        if (!sourceRanges.tryConstructAndAppend(endOfLastMatch, matchStart)) [[unlikely]] {
            throwOutOfMemoryError(globalObject, scope);
            return nullptr;
        }

        size_t matchEnd = matchStart + searchStringLength;
        if (!replacements.tryAppend(WTF::move(replaceString))) [[unlikely]] {
            throwOutOfMemoryError(globalObject, scope);
            return nullptr;
        }

        endOfLastMatch = matchEnd;
        if constexpr (mode == StringReplaceMode::Single)
            break;
        matchStart = StringView(string).find(vm.adaptiveStringSearcherTables(), StringView(searchString), !searchStringLength ? endOfLastMatch + 1 : endOfLastMatch);
    } while (matchStart != notFound);

    if (!sourceRanges.tryConstructAndAppend(endOfLastMatch, length(string))) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }
    RELEASE_AND_RETURN(scope, jsSpliceSubstringsWithSeparators(globalObject, jsString, string, sourceRanges.span().data(), sourceRanges.size(), replacements.span().data(), replacements.size()));
}

enum class DollarCheck : uint8_t { Yes, No };
template<DollarCheck check = DollarCheck::Yes>
inline JSString* tryReplaceOneCharUsingString(JSGlobalObject* globalObject, JSString* string, JSString* search, JSString* replacement)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    // FIXME: Substring should be supported. However, substring of substring is not allowed at the moment.
    if (!string->isNonSubstringRope() || string->length() < JSString::minLengthForRopeWalk)
        return nullptr;

    RETURN_IF_EXCEPTION(scope, nullptr);
    auto searchString = search->value(globalObject);
    if (length(searchString) != 1)
        RELEASE_AND_RETURN(scope, nullptr);

    auto replaceString = replacement->value(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);
    if constexpr (check == DollarCheck::Yes) {
        if (find(replaceString, '$') != notFound)
            RELEASE_AND_RETURN(scope, nullptr);
    }

    RELEASE_AND_RETURN(scope, string->tryReplaceOneChar(globalObject, searchString[0], replacement));
}

static ALWAYS_INLINE JSString* jsSpliceSubstrings(JSGlobalObject* globalObject, JSString* sourceVal, StringView source, std::span<const Range<int32_t>> substringRanges)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (substringRanges.size() == 1) {
        int sourceSize = source.length();
        int position = substringRanges.front().begin();
        int length = substringRanges.front().distance();
        if (position <= 0 && length >= sourceSize)
            return sourceVal;
        auto resolved = sourceVal->value(globalObject);
        RETURN_IF_EXCEPTION(scope, nullptr);
        // We could call String::substringSharingImpl(), but this would result in redundant checks.
        RELEASE_AND_RETURN(scope, jsString(vm, StringImpl::createSubstringSharingImpl(*resolved->get(), std::max(0, position), std::min(sourceSize, length))));
    }

    // We know that the sum of substringRanges lengths cannot exceed length of
    // source because the substringRanges were computed from the source string
    // in removeAllUsingRegExpSearch(). Hence, totalLength cannot exceed
    // String::MaxLength, and therefore, cannot overflow.
    Checked<int, AssertNoOverflow> totalLength = 0;
    for (auto& range : substringRanges)
        totalLength += range.distance();
    ASSERT(totalLength <= static_cast<int>(StringImpl::MaxLength));

    if (!totalLength)
        return jsEmptyString(vm);

    if (source.is8Bit()) {
        std::span<Latin1Character> buffer;
        auto sourceData = source.span8();
        auto impl = StringImpl::tryCreateUninitialized(totalLength, buffer);
        if (!impl) {
            throwOutOfMemoryError(globalObject, scope);
            return nullptr;
        }

        Checked<size_t, AssertNoOverflow> bufferPos = 0;
        for (auto range : substringRanges) {
            size_t srcLen = range.distance();
            StringImpl::copyCharacters(buffer.subspan(bufferPos.value()), sourceData.subspan(range.begin(), srcLen));
            bufferPos += srcLen;
        }

        RELEASE_AND_RETURN(scope, jsString(vm, impl.releaseNonNull()));
    }

    std::span<char16_t> buffer;
    auto sourceData = source.span16();

    auto impl = StringImpl::tryCreateUninitialized(totalLength, buffer);
    if (!impl) {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }

    Checked<size_t, AssertNoOverflow> bufferPos = 0;
    for (auto& range : substringRanges) {
        size_t srcLen = range.distance();
        StringImpl::copyCharacters(buffer.subspan(bufferPos.value()), sourceData.subspan(range.begin(), srcLen));
        bufferPos += srcLen;
    }

    RELEASE_AND_RETURN(scope, jsString(vm, impl.releaseNonNull()));
}

#define OUT_OF_MEMORY(exec__, scope__) \
    do { \
        throwOutOfMemoryError(exec__, scope__); \
        return nullptr; \
    } while (false)

// Records the last match the generic global loop would: the empty match at the end for \s*, and the
// trailing (or else the leading) run for \s+, which leaves the RegExp statics untouched when nothing matches.
static NEVER_INLINE JSString* removeLeadingOrTrailingSpaces(VM& vm, JSGlobalObject* globalObject, JSString* string, StringView source, RegExp* regExp)
{
    unsigned sourceLen = source.length();
    auto [left, right] = extractTrimOffsets<TrimKind::TrimBoth>(source);
    bool nothingToRemove = !left && right == sourceLen;

    MatchResult lastMatch { sourceLen, sourceLen };
    if (regExp->specificPattern() == Yarr::SpecificPattern::LeadingOrTrailingSpacesPlus) {
        if (nothingToRemove)
            return string;
        lastMatch = right < sourceLen ? MatchResult { right, sourceLen } : MatchResult { 0, left };
    }
    globalObject->regExpGlobalData().resetResultFromCache(globalObject, regExp, string, lastMatch, { });
    if (nothingToRemove)
        return string;
    return jsSubstringOfResolved(vm, string, left, right - left);
}

template<typename CharacterType>
static ALWAYS_INLINE uint64_t characterMatchBits(const CharacterType* characters, CharacterType character)
{
    using LaneType = WTF::SameSizeUnsignedInteger<CharacterType>;
    auto matches = SIMD::equal(SIMD::load(std::bit_cast<const LaneType*>(characters)), SIMD::splat<LaneType>(character));
    if constexpr (sizeof(CharacterType) == 1) {
#if CPU(X86_64)
        return static_cast<uint16_t>(simde_mm_movemask_epi8(simde_uint8x16_to_m128i(matches)));
#else
        return simde_vget_lane_u64(simde_vreinterpret_u64_u8(simde_vshrn_n_u16(simde_vreinterpretq_u16_u8(matches), 4)), 0) & 0x1111111111111111ULL;
#endif
    } else {
#if CPU(X86_64)
        return static_cast<uint16_t>(simde_mm_movemask_epi8(simde_uint16x8_to_m128i(matches))) & 0x5555;
#else
        return simde_vget_lane_u64(simde_vreinterpret_u64_u8(simde_vmovn_u16(matches)), 0) & 0x0101010101010101ULL;
#endif
    }
}

template<typename CharacterType>
static NEVER_INLINE std::optional<size_t> appendRangesBetweenOccurrences(Vector<Range<int32_t>, 64>& ranges, std::span<const CharacterType> input, CharacterType character)
{
    constexpr size_t stride = SIMD::stride<WTF::SameSizeUnsignedInteger<CharacterType>>;
#if CPU(X86_64)
    constexpr unsigned bitsPerCharacter = sizeof(CharacterType);
#else
    constexpr unsigned bitsPerCharacter = sizeof(CharacterType) * 4;
#endif

    size_t index = WTF::find(input, character);
    if (index == notFound)
        return notFound;

    size_t startIndex = 0;
    auto appendUntil = [&](size_t end) ALWAYS_INLINE_LAMBDA {
        return startIndex >= end || ranges.tryConstructAndAppend(startIndex, end);
    };

    while (input.size() - index >= stride) {
        uint64_t bits = characterMatchBits(input.data() + index, character);
        if (!bits) {
            index = WTF::find(input, character, index + stride);
            if (index == notFound) {
                index = input.size();
                break;
            }
            continue;
        }
        do {
            size_t found = index + std::countr_zero(bits) / bitsPerCharacter;
            if (!appendUntil(found)) [[unlikely]]
                return std::nullopt;
            startIndex = found + 1;
            bits &= bits - 1;
        } while (bits);
        index += stride;
    }

    for (; index < input.size(); ++index) {
        if (input[index] != character)
            continue;
        if (!appendUntil(index)) [[unlikely]]
            return std::nullopt;
        startIndex = index + 1;
    }

    size_t lastFound = startIndex - 1;
    if (!appendUntil(input.size())) [[unlikely]]
        return std::nullopt;
    return lastFound;
}

static ALWAYS_INLINE JSString* removeAllUsingRegExpSearch(VM& vm, JSGlobalObject* globalObject, JSString* string, StringView source, RegExp* regExp)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    SuperSamplerScope superSamplerScope(false);

    size_t lastIndex = 0;
    unsigned startPosition = 0;
    Vector<Range<int32_t>, 64> sourceRanges;
    unsigned sourceLen = source.length();

    auto genericMatches = [&](VM& vm, auto input, auto pattern) ALWAYS_INLINE_LAMBDA -> size_t {
        ASSERT(!pattern.empty());
        if (pattern.size() == 1) {
            using InputCharacterType = typename decltype(input)::value_type;
            char16_t character = pattern[0];
            if constexpr (sizeof(InputCharacterType) == 1) {
                if (!isLatin1(character))
                    return notFound;
            }
            auto lastFound = appendRangesBetweenOccurrences(sourceRanges, input, static_cast<InputCharacterType>(character));
            if (!lastFound) [[unlikely]] {
                throwOutOfMemoryError(globalObject, scope);
                return notFound;
            }
            return *lastFound;
        }

        unsigned startIndex = 0;
        AdaptiveStringSearcher<typename decltype(pattern)::value_type, typename decltype(input)::value_type> search(vm.adaptiveStringSearcherTables(), pattern);
        size_t found = search.search(input, startIndex);
        if (found == notFound)
            return notFound;

        size_t lastFound = notFound;
        do {
            if (startIndex < found) {
                if (!sourceRanges.tryConstructAndAppend(startIndex, found)) [[unlikely]] {
                    throwOutOfMemoryError(globalObject, scope);
                    return notFound;
                }
            }
            startIndex = found + pattern.size();
            lastFound = found;
            found = search.search(input, startIndex);
        } while (found != notFound);

        if (startIndex < sourceLen) {
            if (!sourceRanges.tryConstructAndAppend(startIndex, sourceLen)) [[unlikely]] {
                throwOutOfMemoryError(globalObject, scope);
                return notFound;
            }
        }
        return lastFound;
    };

    auto specificPattern = regExp->specificPattern();
    if (specificPattern == Yarr::SpecificPattern::LeadingOrTrailingSpacesStar || specificPattern == Yarr::SpecificPattern::LeadingOrTrailingSpacesPlus)
        RELEASE_AND_RETURN(scope, removeLeadingOrTrailingSpaces(vm, globalObject, string, source, regExp));

    if (regExp->hasValidAtom()) {
        const RefPtr<StringImpl>& pattern = regExp->atom().impl();
        ASSERT(!isEmpty(pattern));
        size_t lastIndex = 0;
        if (is8Bit(pattern)) {
            if (source.is8Bit())
                lastIndex = genericMatches(vm, source.span8(), span8(pattern));
            else
                lastIndex = genericMatches(vm, source.span16(), span8(pattern));
        } else {
            if (source.is8Bit())
                lastIndex = genericMatches(vm, source.span8(), span16(pattern));
            else
                lastIndex = genericMatches(vm, source.span16(), span16(pattern));
        }
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (lastIndex == notFound)
            return string;

        // Record the last matching.
        globalObject->regExpGlobalData().recordMatch(vm, globalObject, regExp, string, MatchResult { static_cast<unsigned>(lastIndex), static_cast<unsigned>(lastIndex + length(pattern)) }, /* oneCharacterMatch */ false);
        RELEASE_AND_RETURN(scope, jsSpliceSubstrings(globalObject, string, source, sourceRanges.span()));
    }

    while (true) {
        MatchResult result = globalObject->regExpGlobalData().performMatch(globalObject, regExp, string, source, startPosition);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (!result)
            break;

        if (lastIndex < result.start) {
            if (!sourceRanges.tryConstructAndAppend(lastIndex, result.start)) [[unlikely]]
                OUT_OF_MEMORY(globalObject, scope);
        }
        lastIndex = result.end;
        startPosition = lastIndex;

        // special case of empty match: step to the next match start (a whole
        // surrogate pair for /u, /v, where a match never starts mid-pair).
        if (result.empty()) {
            startPosition = advanceStringIndex(source, sourceLen, result.end, regExp->eitherUnicode());
            if (startPosition > sourceLen)
                break;
        }
    }

    if (!lastIndex)
        return string;

    if (static_cast<unsigned>(lastIndex) < sourceLen) {
        if (!sourceRanges.tryConstructAndAppend(lastIndex, sourceLen)) [[unlikely]]
            OUT_OF_MEMORY(globalObject, scope);
    }
    RELEASE_AND_RETURN(scope, jsSpliceSubstrings(globalObject, string, source, sourceRanges.span()));
}

ALWAYS_INLINE JSCellButterfly* addToRegExpSearchCache(VM& vm, JSGlobalObject* globalObject, JSString* string, StringImpl* source, RegExp* regExp)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (auto* entry = vm.stringReplaceCache.get(source, regExp)) {
        auto lastMatch = entry->m_lastMatch;
        auto matchResult = entry->m_matchResult;
        globalObject->regExpGlobalData().resetResultFromCache(globalObject, regExp, string, matchResult, lastMatch.span());
        RELEASE_AND_RETURN(scope, entry->m_result);
    }

    size_t lastIndex = 0;
    unsigned startPosition = 0;
    MarkedArgumentBuffer results;
    while (true) {
        int* ovector;
        MatchResult result = globalObject->regExpGlobalData().performMatch(globalObject, regExp, string, source, startPosition, &ovector);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (!result)
            break;

        for (unsigned i = 0; i < regExp->numSubpatterns() + 1; ++i) {
            int matchStart = ovector[i * 2];
            int matchEnd = ovector[i * 2 + 1];

            JSValue patternValue;

            if (matchStart < 0 || matchEnd < matchStart)
                patternValue = jsUndefined();
            else {
                patternValue = jsSubstringOfResolved(vm, string, matchStart, matchEnd - matchStart);
                RETURN_IF_EXCEPTION(scope, { });
            }

            results.append(patternValue);
        }

        results.append(jsNumber(result.start));
        if (results.hasOverflowed()) [[unlikely]] {
            throwOutOfMemoryError(globalObject, scope);
            return nullptr;
        }

        lastIndex = result.end;
        startPosition = lastIndex;

        // special case of empty match
        if (result.empty()) {
            startPosition++;
            if (startPosition > length(source))
                break;
            if (regExp->eitherUnicode() && U16_IS_LEAD(codeUnitAt(source, startPosition - 1)) && U16_IS_TRAIL(codeUnitAt(source, startPosition))) {
                startPosition++;
                if (startPosition > length(source))
                    break;
            }
        }
    }

    // Nothing matches.
    if (results.isEmpty())
        RELEASE_AND_RETURN(scope, nullptr);
    else if (results.hasOverflowed()) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }

    JSCellButterfly* result = JSCellButterfly::tryCreateFromArgList(vm, results);
    if (!result) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }

    vm.stringReplaceCache.set(source, regExp, result, globalObject->regExpGlobalData().matchResult(), regExp->ovectorSpan());
    RELEASE_AND_RETURN(scope, result);
}

#if ENABLE(AOT)
// Pieces are short: a call of memcpy() would cost more than the copy.
static ALWAYS_INLINE void copyShortPiece(Latin1Character* to, const Latin1Character* from, size_t length)
{
    auto copyBothEnds = [&]<typename Word>(Word) {
        Word first = WTF::unalignedLoad<Word>(from);
        Word last = WTF::unalignedLoad<Word>(from + length - sizeof(Word));
        WTF::unalignedStore<Word>(to, first);
        WTF::unalignedStore<Word>(to + length - sizeof(Word), last);
    };
    if (length > 2 * sizeof(uint64_t))
        memcpy(to, from, length);
    else if (length >= sizeof(uint64_t))
        copyBothEnds(uint64_t { });
    else if (length >= sizeof(uint32_t))
        copyBothEnds(uint32_t { });
    else if (length >= sizeof(uint16_t))
        copyBothEnds(uint16_t { });
    else if (length)
        *to = *from;
}

// Replaces each match with the result of a function that only looks the match up in a table, usually without a call.
class ReplacerByKeyedLookup {
    WTF_MAKE_NONCOPYABLE(ReplacerByKeyedLookup);
    WTF_FORBID_HEAP_ALLOCATION;
public:
    ReplacerByKeyedLookup(JSGlobalObject* globalObject, JSString* string, const String& source, JSObject* function, const CallData& callData, AOT::KeyedLookup& lookup)
        : m_globalObject(globalObject)
        , m_string(string)
        , m_source(source)
        , m_function(function)
        , m_callData(callData)
        , m_lookup(lookup)
    {
    }

    ~ReplacerByKeyedLookup() { forgetRecentReplacements(); }

    NEVER_INLINE JSString* replace(VM& vm, JSCellButterfly* matches)
    {
        auto scope = DECLARE_THROW_SCOPE(vm);
        EnsureStillAliveScope keepMatches(matches);
        unsigned endOfLastMatch = 0;
        unsigned length = matches->length();
        m_numberOfMatches = length / 2;
        // Reading maxShortLength characters at any offset below this stays inside the source.
        const Latin1Character* source = m_source.is8Bit() ? m_source.span8().data() : nullptr;
        unsigned endOfFullReads = source && m_source.length() > maxShortLength ? m_source.length() - maxShortLength : 0;
        for (unsigned index = 0; index < length; index += 2) {
            JSString* matched = asString(matches->get(index));
            unsigned start = matches->get(index + 1).asInt32();
            const StringImpl* key = matched->tryGetValueImpl();
            const RecentReplacement& recent = recentReplacement(key);
            unsigned between = start - endOfLastMatch;
            if (key && recent.key == key && recent.length <= maxShortLength && between <= maxShortLength && endOfLastMatch < endOfFullReads && m_characters.size() - m_used >= 3 * maxShortLength && !m_builder) [[likely]] {
                Latin1Character* to = m_characters.mutableSpan().data() + m_used;
                memcpy(to, source + endOfLastMatch, maxShortLength);
                memcpy(to + between, recent.characters.data(), maxShortLength);
                m_used += between + recent.length;
                endOfLastMatch = start + recent.keyLength;
                continue;
            }
            JSString* replacement = nullptr;
            StringImpl* text = nullptr;
            if (key && recent.key == key && recent.length > maxShortLength)
                text = recent.longText();
            else {
                replacement = findReplacement(vm, matched, start);
                RETURN_IF_EXCEPTION(scope, nullptr);
                text = replacement->getValueImpl();
            }
            bool isWritten = append(m_source, endOfLastMatch, between) && append(text, 0, text->length());
            EnsureStillAliveScope keepReplacement(replacement);
            if (!isWritten) [[unlikely]] {
                throwOutOfMemoryError(m_globalObject, scope);
                return nullptr;
            }
            endOfLastMatch = start + matched->length();
        }
        if (!append(m_source, endOfLastMatch, m_source.length() - endOfLastMatch)) [[unlikely]] {
            throwOutOfMemoryError(m_globalObject, scope);
            return nullptr;
        }
        if (m_builder)
            RELEASE_AND_RETURN(scope, jsString(vm, m_builder->toString().impl()));
        RELEASE_AND_RETURN(scope, jsString(vm, String(m_characters.span().first(m_used)).releaseImpl()));
    }

private:
    // By the atom of the match, which the array of matches keeps. No code runs while these are read.
    static constexpr unsigned maxShortLength = 16;
    struct RecentReplacement {
        const StringImpl* key { nullptr };
        unsigned keyLength { 0 };
        unsigned length { 0 };
        // The characters, or the address of a longer string, which is referenced.
        std::array<Latin1Character, maxShortLength> characters { };

        StringImpl* longText() const
        {
            StringImpl* text;
            memcpy(&text, characters.data(), sizeof(text));
            return text;
        }

        void clear()
        {
            if (length > maxShortLength)
                longText()->deref();
            key = nullptr;
            length = 0;
        }
    };
    static constexpr unsigned maxNumberOfRecentReplacements = 2048;
    static_assert(hasOneBitSet(maxNumberOfRecentReplacements));

    ALWAYS_INLINE size_t placeOf(const StringImpl* key) const
    {
        uintptr_t address = std::bit_cast<uintptr_t>(key) >> 4;
        return (address ^ address >> 11) & (m_recent.size() - 1);
    }

    ALWAYS_INLINE const RecentReplacement& recentReplacement(const StringImpl* key) const { return m_recent[placeOf(key)]; }

    void remember(const StringImpl& key, StringImpl& text)
    {
        if (m_memoryOfRecent.isEmpty()) {
            m_memoryOfRecent.grow(std::min(maxNumberOfRecentReplacements, roundUpToPowerOfTwo(m_numberOfMatches)));
            m_recent = m_memoryOfRecent.mutableSpan();
        }
        size_t place = placeOf(&key);
        RecentReplacement& recent = m_recent[place];
        if (recent.key)
            recent.clear();
        else
            m_usedPlaces.append(static_cast<uint16_t>(place));
        recent.key = &key;
        recent.keyLength = key.length();
        recent.length = text.length();
        if (recent.length <= maxShortLength) {
            memcpy(recent.characters.data(), text.span8().data(), recent.length);
            return;
        }
        text.ref();
        StringImpl* address = &text;
        memcpy(recent.characters.data(), &address, sizeof(address));
    }

    void forgetRecentReplacements()
    {
        for (uint16_t place : m_usedPlaces)
            m_recent[place].clear();
        m_usedPlaces.shrink(0);
    }

    NEVER_INLINE JSString* findReplacement(VM& vm, JSString* matched, unsigned start)
    {
        auto scope = DECLARE_THROW_SCOPE(vm);
        JSValue answer;
        // While most matches need a call, looking first is tried ever less often.
        if (m_balanceOfLookups >= 0 || hasOneBitSet(m_numberOfCalls)) {
            if (std::exchange(m_wasCalled, false))
                m_lookup.didCall();
            answer = m_lookup.tryGet(m_globalObject, matched);
            RETURN_IF_EXCEPTION(scope, nullptr);
            m_balanceOfLookups = answer ? std::max<int64_t>(m_balanceOfLookups, 0) + 1 : m_balanceOfLookups - 1;
        }
        bool isCalled = !answer;
        if (isCalled) {
            ++m_numberOfCalls;
            m_wasCalled = true;
            if (!m_cachedCall) {
                CachedCall::tryEmplace(m_cachedCall, m_globalObject, m_function, m_callData, 3);
                RETURN_IF_EXCEPTION(scope, nullptr);
            }
            answer = m_cachedCall->callWithArguments(m_globalObject, jsUndefined(), matched, jsNumber(start), m_string);
            RETURN_IF_EXCEPTION(scope, nullptr);
        }
        bool isString = answer.isString();
        JSString* replacement = answer.toString(m_globalObject);
        RETURN_IF_EXCEPTION(scope, nullptr);
        replacement->value(m_globalObject);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (isCalled)
            forgetRecentReplacements();
        else if (StringImpl* key = matched->tryGetValueImpl(); isString && key && key->isAtom()) {
            if (StringImpl* text = replacement->getValueImpl(); text->is8Bit())
                remember(*key, *text);
        }
        return replacement;
    }

    template<typename Text>
    ALWAYS_INLINE bool append(const Text& text, unsigned start, unsigned length)
    {
        auto* impl = [&] {
            if constexpr (std::is_pointer_v<Text>)
                return text;
            else
                return text.impl();
        }();
        if (!length)
            return true;
        if (m_builder || !impl->is8Bit()) [[unlikely]]
            return appendToBuilder(StringView(*impl).substring(start, length));
        if (m_characters.size() - m_used < length) [[unlikely]] {
            if (!grow(length))
                return false;
        }
        copyShortPiece(m_characters.mutableSpan().data() + m_used, impl->span8().data() + start, length);
        m_used += length;
        return true;
    }

    NEVER_INLINE bool grow(size_t length)
    {
        size_t needed = m_used + length;
        if (needed > String::MaxLength)
            return false;
        return m_characters.tryGrow(std::min<size_t>(String::MaxLength, std::max<size_t>(needed, m_characters.size() + m_characters.size() / 2 + m_source.length())));
    }

    NEVER_INLINE bool appendToBuilder(StringView piece)
    {
        if (!m_builder) {
            m_builder.emplace(OverflowPolicy::RecordOverflow);
            m_builder->append(m_characters.span().first(m_used));
        }
        m_builder->append(piece);
        return !m_builder->hasOverflowed();
    }

    JSGlobalObject* m_globalObject;
    JSString* m_string;
    const String& m_source;
    JSObject* m_function;
    const CallData& m_callData;
    AOT::KeyedLookup& m_lookup;
    std::optional<CachedCall> m_cachedCall;
    unsigned m_numberOfMatches { 0 };
    unsigned m_numberOfCalls { 0 };
    bool m_wasCalled { false };
    int64_t m_balanceOfLookups { 0 };
    // One entry that holds nothing until a replacement is remembered.
    RecentReplacement m_emptyReplacement;
    std::span<RecentReplacement> m_recent { singleElementSpan(m_emptyReplacement) };
    Vector<RecentReplacement> m_memoryOfRecent;
    Vector<uint16_t> m_usedPlaces;
    Vector<Latin1Character> m_characters;
    size_t m_used { 0 };
    std::optional<StringBuilder> m_builder;
};
#endif

static ALWAYS_INLINE JSString* replaceAllWithCacheUsingRegExpSearchThreeArguments(VM& vm, JSGlobalObject* globalObject, JSString* string, StringImpl* source, RegExp* regExp, JSObject* replaceFunction, const CallData& callData, JSCellButterfly* result)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    unsigned sourceLen = WTF::length(source);
    unsigned cachedCount = regExp->numSubpatterns() + 2;

    // regExp->numSubpatterns() + 1 for pattern args, + 2 for match start and string
    unsigned length = result->length();
    unsigned items = length / cachedCount;

#if ENABLE(AOT)
    if (callData.type == CallData::Type::Compiled) {
        if (AOT::KeyedLookup lookup(replaceFunction, callData.compiled.realm); lookup.hasObject())
            RELEASE_AND_RETURN(scope, ReplacerByKeyedLookup(globalObject, string, source, replaceFunction, callData, lookup).replace(vm, result));
    }
#endif
    MarkedArgumentBuffer replacements;
    replacements.fill(vm, items, [](JSValue*) { });
    if (replacements.hasOverflowed()) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }

    CachedCall cachedCall = CachedCall::create(globalObject, replaceFunction, callData, 3);
    RETURN_IF_EXCEPTION(scope, nullptr);

    ASSERT(!regExp->numSubpatterns());
    ASSERT(cachedCount == 2);
    uint64_t totalLength = 0;
    bool replacementsAre8Bit = true;
    {
        size_t lastIndex = 0;
        size_t index = 0;
        for (auto& slot : replacements) {
            JSString* matchedString = asString(result->get(index * 2));
            JSValue startOffset = result->get(index * 2 + 1);

            int32_t start = startOffset.asInt32();
            int32_t end = start + matchedString->length();

            JSValue jsResult = cachedCall.callWithArguments(globalObject, jsUndefined(), matchedString, startOffset, string);
            RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, nullptr);

            auto jsString = jsResult.toString(globalObject);
            RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, nullptr);

            auto string = jsString->value(globalObject);
            RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, nullptr);

            replacementsAre8Bit &= is8Bit(string);
            totalLength += WTF::length(string);
            totalLength += (start - lastIndex);
            slot = jsString;

            lastIndex = end;
            ++index;
        }
        if (static_cast<unsigned>(lastIndex) < sourceLen)
            totalLength += (sourceLen - lastIndex);
    }

    StringView sourceView { source };
    if (sourceView.is8Bit() && replacementsAre8Bit) {
        std::span<Latin1Character> buffer;
        auto impl = StringImpl::tryCreateUninitialized(totalLength, buffer);
        if (!impl) [[unlikely]] {
            throwOutOfMemoryError(globalObject, scope);
            return nullptr;
        }

        size_t lastIndex = 0;
        unsigned index = 0;
        size_t bufferPos = 0;
        for (auto& slot : replacements) {
            int32_t length = asString(result->get(index * 2))->length();
            int32_t start = result->get(index * 2 + 1).asInt32();
            int32_t end = start + length;

            auto substring = sourceView.substring(lastIndex, start - lastIndex);
            substring.getCharacters8(buffer.subspan(bufferPos));
            bufferPos += substring.length();

            auto replacement = asString(slot)->value(globalObject);
            StringView { replacement }.getCharacters(buffer.subspan(bufferPos));
            bufferPos += WTF::length(replacement);

            ++index;
            lastIndex = end;
        }
        if (static_cast<unsigned>(lastIndex) < sourceLen) {
            auto substring = sourceView.substring(lastIndex, sourceLen - lastIndex);
            substring.getCharacters8(buffer.subspan(bufferPos));
        }

        ASSERT(lastIndex <= sourceLen && (bufferPos + (sourceLen - lastIndex)) == totalLength);
        RELEASE_AND_RETURN(scope, jsString(vm, impl.releaseNonNull()));
    }

    std::span<char16_t> buffer;
    auto impl = StringImpl::tryCreateUninitialized(totalLength, buffer);
    if (!impl) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }

    size_t lastIndex = 0;
    unsigned index = 0;
    size_t bufferPos = 0;
    for (auto& slot : replacements) {
        int32_t length = asString(result->get(index * 2))->length();
        int32_t start = result->get(index * 2 + 1).asInt32();
        int32_t end = start + length;

        auto substring = sourceView.substring(lastIndex, start - lastIndex);
        substring.getCharacters(buffer.subspan(bufferPos));
        bufferPos += substring.length();

        auto replacement = asString(slot)->value(globalObject);
        StringView { replacement }.getCharacters(buffer.subspan(bufferPos));
        bufferPos += WTF::length(replacement);

        ++index;
        lastIndex = end;
    }
    if (static_cast<unsigned>(lastIndex) < sourceLen) {
        auto substring = sourceView.substring(lastIndex, sourceLen - lastIndex);
        substring.getCharacters(buffer.subspan(bufferPos));
    }

    ASSERT(lastIndex <= sourceLen && (bufferPos + (sourceLen - lastIndex)) == totalLength);
    RELEASE_AND_RETURN(scope, jsString(vm, impl.releaseNonNull()));
}

static ALWAYS_INLINE JSString* replaceAllWithCacheUsingRegExpSearch(VM& vm, JSGlobalObject* globalObject, JSString* string, StringImpl* source, RegExp* regExp, JSObject* replaceFunction, const CallData& callData)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    SuperSamplerScope superSamplerScope(true);

    ASSERT(!string->isRope()); // This is already resolved.
    ASSERT(WTF::length(source) >= Options::thresholdForStringReplaceCache());
    // Currently not caching results when named captures are specified.
    ASSERT(!regExp->hasNamedCaptures());

    unsigned sourceLen = WTF::length(source);
    unsigned cachedCount = regExp->numSubpatterns() + 2;
    unsigned argCount = cachedCount + 1;

    JSCellButterfly* result = addToRegExpSearchCache(vm, globalObject, string, source, regExp);
    RETURN_IF_EXCEPTION(scope, nullptr);
    if (!result)
        return string;

    if (argCount == 3)
        RELEASE_AND_RETURN(scope, replaceAllWithCacheUsingRegExpSearchThreeArguments(vm, globalObject, string, source, regExp, replaceFunction, callData, result));

    // regExp->numSubpatterns() + 1 for pattern args, + 2 for match start and string
    unsigned length = result->length();
    unsigned items = length / cachedCount;
    Vector<RefPtr<StringImpl>, 16> replacements;

    if (!replacements.tryReserveCapacity(items)) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }
    replacements.grow(items);

    CachedCall cachedCall = CachedCall::create(globalObject, replaceFunction, callData, argCount);
    RETURN_IF_EXCEPTION(scope, nullptr);
    if (argCount == 3) {
        ASSERT(!regExp->numSubpatterns());
        ASSERT(cachedCount == 2);
        uint64_t totalLength = 0;
        bool replacementsAre8Bit = true;
        {
            size_t lastIndex = 0;
            size_t index = 0;
            for (auto& slot : replacements) {
                JSString* matchedString = asString(result->get(index * 2));
                JSValue startOffset = result->get(index * 2 + 1);

                int32_t start = startOffset.asInt32();
                int32_t end = start + matchedString->length();

                JSValue jsResult = cachedCall.callWithArguments(globalObject, jsUndefined(), matchedString, startOffset, string);
                RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, nullptr);

                auto string = jsResult.toWTFString(globalObject);
                RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, nullptr);

                replacementsAre8Bit &= is8Bit(string);
                totalLength += WTF::length(string);
                totalLength += (start - lastIndex);
                slot = WTF::move(string);

                lastIndex = end;
                ++index;
            }
            if (static_cast<unsigned>(lastIndex) < sourceLen)
                totalLength += (sourceLen - lastIndex);
        }

        StringView sourceView { source };
        if (sourceView.is8Bit() && replacementsAre8Bit) {
            std::span<Latin1Character> buffer;
            auto impl = StringImpl::tryCreateUninitialized(totalLength, buffer);
            if (!impl) [[unlikely]] {
                throwOutOfMemoryError(globalObject, scope);
                return nullptr;
            }

            size_t lastIndex = 0;
            unsigned index = 0;
            size_t bufferPos = 0;
            for (auto& replacement : replacements) {
                int32_t length = asString(result->get(index * 2))->length();
                int32_t start = result->get(index * 2 + 1).asInt32();
                int32_t end = start + length;

                auto substring = sourceView.substring(lastIndex, start - lastIndex);
                substring.getCharacters8(buffer.subspan(bufferPos));
                bufferPos += substring.length();

                StringView { replacement }.getCharacters8(buffer.subspan(bufferPos));
                bufferPos += WTF::length(replacement);

                ++index;
                lastIndex = end;
            }
            if (static_cast<unsigned>(lastIndex) < sourceLen) {
                auto substring = sourceView.substring(lastIndex, sourceLen - lastIndex);
                substring.getCharacters8(buffer.subspan(bufferPos));
            }

            ASSERT(lastIndex <= sourceLen && (bufferPos + (sourceLen - lastIndex)) == totalLength);
            RELEASE_AND_RETURN(scope, jsString(vm, impl.releaseNonNull()));
        }

        std::span<char16_t> buffer;
        auto impl = StringImpl::tryCreateUninitialized(totalLength, buffer);
        if (!impl) [[unlikely]] {
            throwOutOfMemoryError(globalObject, scope);
            return nullptr;
        }

        size_t lastIndex = 0;
        unsigned index = 0;
        size_t bufferPos = 0;
        for (auto& replacement : replacements) {
            int32_t length = asString(result->get(index * 2))->length();
            int32_t start = result->get(index * 2 + 1).asInt32();
            int32_t end = start + length;

            auto substring = sourceView.substring(lastIndex, start - lastIndex);
            substring.getCharacters(buffer.subspan(bufferPos));
            bufferPos += substring.length();

            StringView { replacement }.getCharacters(buffer.subspan(bufferPos));
            bufferPos += WTF::length(replacement);

            ++index;
            lastIndex = end;
        }
        if (static_cast<unsigned>(lastIndex) < sourceLen) {
            auto substring = sourceView.substring(lastIndex, sourceLen - lastIndex);
            substring.getCharacters(buffer.subspan(bufferPos));
        }

        ASSERT(lastIndex <= sourceLen && (bufferPos + (sourceLen - lastIndex)) == totalLength);
        RELEASE_AND_RETURN(scope, jsString(vm, impl.releaseNonNull()));
    }

    Vector<Range<int32_t>, 16> sourceRanges;
    if (!sourceRanges.tryReserveCapacity(items + 1)) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }

    size_t lastIndex = 0;
    size_t cursor = 0;
    for (auto& slot : replacements) {
        cachedCall.clearArguments();
        for (unsigned i = 0; i < cachedCount; ++i)
            cachedCall.appendArgument(result->get(cursor + i));
        cachedCall.appendArgument(string);

        int32_t start = result->get(cursor + cachedCount - 1).asInt32();
        int32_t end = start + asString(result->get(cursor))->length();

        sourceRanges.constructAndAppend(lastIndex, start);

        cachedCall.setThis(jsUndefined());
        if (cachedCall.hasOverflowedArguments()) [[unlikely]] {
            throwOutOfMemoryError(globalObject, scope);
            return nullptr;
        }

        JSValue jsResult = cachedCall.call();
        RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, nullptr);

        auto string = jsResult.toWTFString(globalObject);
        RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, nullptr);

        slot = WTF::move(string);

        lastIndex = end;
        cursor += cachedCount;
    }

    if (static_cast<unsigned>(lastIndex) < sourceLen)
        sourceRanges.constructAndAppend(lastIndex, sourceLen);
    RELEASE_AND_RETURN(scope, jsSpliceSubstringsWithSeparators(globalObject, string, source, sourceRanges.span().data(), sourceRanges.size(), replacements.span().data(), replacements.size()));
}

static ALWAYS_INLINE JSString* tryTrimSpaces(VM& vm, JSGlobalObject* globalObject, StringView source, JSString* string, RegExp* regExp)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    unsigned sourceLen = source.length();
    unsigned left = 0;
    unsigned right = sourceLen;
    switch (regExp->specificPattern()) {
    case Yarr::SpecificPattern::TrailingSpacesPlus: {
        while (right > 0 && isStrWhiteSpace(source[right - 1]))
            right--;

        if (right == sourceLen) {
            // Not found.
            return string;
        }

        if (!right) {
            // Everything is spaces.
            globalObject->regExpGlobalData().resetResultFromCache(globalObject, regExp, string, MatchResult { 0, sourceLen }, { });
            return jsEmptyString(vm);
        }

        globalObject->regExpGlobalData().resetResultFromCache(globalObject, regExp, string, MatchResult { right, sourceLen }, { });
        auto resolved = string->value(globalObject);
        RETURN_IF_EXCEPTION(scope, nullptr);
        return jsString(vm, substringSharingImpl(resolved, 0, right));
    }
    case Yarr::SpecificPattern::LeadingSpacesPlus: {
        while (left < sourceLen && isStrWhiteSpace(source[left]))
            left++;

        if (!left)
            return string;

        if (left == sourceLen) {
            // Everything is spaces.
            globalObject->regExpGlobalData().resetResultFromCache(globalObject, regExp, string, MatchResult { 0, sourceLen }, { });
            return jsEmptyString(vm);
        }

        globalObject->regExpGlobalData().resetResultFromCache(globalObject, regExp, string, MatchResult { 0, left }, { });
        auto resolved = string->value(globalObject);
        RETURN_IF_EXCEPTION(scope, nullptr);
        return jsString(vm, substringSharingImpl(resolved, left, sourceLen));
    }
    case Yarr::SpecificPattern::TrailingSpacesStar:
    case Yarr::SpecificPattern::LeadingSpacesStar:
    case Yarr::SpecificPattern::LeadingOrTrailingSpacesStar:
    case Yarr::SpecificPattern::LeadingOrTrailingSpacesPlus:
    case Yarr::SpecificPattern::Atom:
    case Yarr::SpecificPattern::Newlines:
    case Yarr::SpecificPattern::CharacterClass:
    case Yarr::SpecificPattern::CharacterClassPlus:
    case Yarr::SpecificPattern::OptionalCRThenLF:
    case Yarr::SpecificPattern::None:
        break;
    }
    return nullptr;
}

ALWAYS_INLINE JSString* replaceAllWithStringUsingRegExpSearchNoBackreferences(VM& vm, JSGlobalObject* globalObject, JSString* string, StringView source, RegExp* regExp, JSString* replacementVal, StringImpl* replacementString)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    size_t lastIndex = 0;
    unsigned startPosition = 0;
    unsigned sourceLen = source.length();

    Vector<Range<int32_t>, 16> sourceRanges;
    size_t replacementCount = 0;

    while (1) {
        int* ovector;
        MatchResult result = globalObject->regExpGlobalData().performMatch(globalObject, regExp, string, source, startPosition, &ovector);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (!result)
            break;

        if (!sourceRanges.tryConstructAndAppend(lastIndex, result.start)) [[unlikely]]
            OUT_OF_MEMORY(globalObject, scope);

        ++replacementCount;

        lastIndex = result.end;
        startPosition = lastIndex;

        // special case of empty match
        if (result.empty()) {
            startPosition++;
            if (startPosition > sourceLen)
                break;
            if (regExp->eitherUnicode() && startPosition < sourceLen && U16_IS_LEAD(source[startPosition - 1]) && U16_IS_TRAIL(source[startPosition])) {
                startPosition++;
                if (startPosition > sourceLen)
                    break;
            }
        }
    }

    if (!lastIndex && !replacementCount)
        return string;

    if (static_cast<unsigned>(lastIndex) < sourceLen) {
        if (!sourceRanges.tryConstructAndAppend(lastIndex, sourceLen)) [[unlikely]]
            OUT_OF_MEMORY(globalObject, scope);
    }
    RELEASE_AND_RETURN(scope, jsSpliceSubstringsWithSeparator(globalObject, string, source, sourceRanges.span().data(), sourceRanges.size(), replacementVal, replacementString, replacementCount));
}

struct StringReplaceTemplatePart {
    enum class Type : uint8_t { Literal, Capture, MatchPrefix, MatchSuffix, NamedCapture };
    Type type;
    union {
        struct {
            unsigned offset;
            unsigned length;
        } range; // Literal / NamedCapture
        unsigned captureIndex; // Capture
    };

    static StringReplaceTemplatePart literal(unsigned offset, unsigned length)
    {
        StringReplaceTemplatePart part;
        part.type = Type::Literal;
        part.range = { offset, length };
        return part;
    }

    static StringReplaceTemplatePart capture(unsigned index)
    {
        StringReplaceTemplatePart part;
        part.type = Type::Capture;
        part.captureIndex = index;
        return part;
    }

    static StringReplaceTemplatePart matchPrefix()
    {
        StringReplaceTemplatePart part;
        part.type = Type::MatchPrefix;
        return part;
    }

    static StringReplaceTemplatePart matchSuffix()
    {
        StringReplaceTemplatePart part;
        part.type = Type::MatchSuffix;
        return part;
    }

    static StringReplaceTemplatePart namedCapture(unsigned nameOffset, unsigned nameLength)
    {
        StringReplaceTemplatePart part;
        part.type = Type::NamedCapture;
        part.range = { nameOffset, nameLength };
        return part;
    }
};

using StringReplaceTemplateParts = Vector<StringReplaceTemplatePart, 16>;

[[nodiscard]] ALWAYS_INLINE bool tryParseReplacementTemplate(StringReplaceTemplateParts& parts, StringView replacement, RegExp* regExp, size_t dollarPos)
{
    bool hasNamedCaptures = regExp->hasNamedCaptures();
    size_t i = dollarPos;
    unsigned offset = 0;
    do {
        if (i + 1 == replacement.length())
            break;

        char16_t ref = replacement[i + 1];
        if (ref == '$') {
            // "$$" -> "$"
            ++i;
            if (i - offset && !parts.tryAppend(StringReplaceTemplatePart::literal(offset, i - offset))) [[unlikely]]
                return false;
            offset = i + 1;
            continue;
        }

        int advance = 0;
        StringReplaceTemplatePart part;
        if (ref == '&')
            part = StringReplaceTemplatePart::capture(0);
        else if (ref == '`')
            part = StringReplaceTemplatePart::matchPrefix();
        else if (ref == '\'')
            part = StringReplaceTemplatePart::matchSuffix();
        else if (ref == '<') {
            // Named back reference
            if (!hasNamedCaptures)
                continue;

            size_t closingBracket = replacement.find('>', i + 2);
            if (closingBracket == WTF::notFound)
                continue;

            unsigned nameLength = closingBracket - i - 2;
            part = StringReplaceTemplatePart::namedCapture(i + 2, nameLength);
            advance = nameLength + 1;
        } else if (isASCIIDigit(ref)) {
            // 1- and 2-digit back references are allowed
            unsigned backrefIndex = ref - '0';
            if (backrefIndex > regExp->numSubpatterns())
                continue;
            if (replacement.length() > i + 2) {
                ref = replacement[i + 2];
                if (isASCIIDigit(ref)) {
                    unsigned twoDigitIndex = 10 * backrefIndex + ref - '0';
                    if (twoDigitIndex <= regExp->numSubpatterns()) {
                        backrefIndex = twoDigitIndex;
                        advance = 1;
                    }
                }
            }
            if (!backrefIndex)
                continue;
            part = StringReplaceTemplatePart::capture(backrefIndex);
        } else
            continue;

        if (i - offset && !parts.tryAppend(StringReplaceTemplatePart::literal(offset, i - offset))) [[unlikely]]
            return false;
        i += 1 + advance;
        offset = i + 1;
        if (!parts.tryAppend(part)) [[unlikely]]
            return false;
    } while ((i = replacement.find('$', i + 1)) != notFound);

    if (replacement.length() - offset)
        return parts.tryAppend(StringReplaceTemplatePart::literal(offset, replacement.length() - offset));
    return true;
}

ALWAYS_INLINE void appendReplacementUsingTemplate(StringBuilder& result, std::span<const StringReplaceTemplatePart> parts, StringView replacement, StringView source, const int* ovector, RegExp* regExp)
{
    using Type = StringReplaceTemplatePart::Type;
    for (auto& part : parts) {
        switch (part.type) {
        case Type::Literal:
            result.append(replacement.substring(part.range.offset, part.range.length));
            break;
        case Type::Capture: {
            int backrefStart = ovector[2 * part.captureIndex];
            int backrefEnd = ovector[2 * part.captureIndex + 1];
            if (backrefStart >= 0 && backrefEnd >= backrefStart)
                result.append(source.substring(backrefStart, backrefEnd - backrefStart));
            break;
        }
        case Type::MatchPrefix:
            result.append(source.substring(0, ovector[0]));
            break;
        case Type::MatchSuffix:
            result.append(source.substring(ovector[1]));
            break;
        case Type::NamedCapture: {
            unsigned backrefIndex = regExp->subpatternIdForGroupName(replacement.substring(part.range.offset, part.range.length), ovector);
            if (backrefIndex && backrefIndex <= regExp->numSubpatterns()) {
                int backrefStart = ovector[2 * backrefIndex];
                int backrefEnd = ovector[2 * backrefIndex + 1];
                if (backrefStart >= 0 && backrefEnd >= backrefStart)
                    result.append(source.substring(backrefStart, backrefEnd - backrefStart));
            }
            break;
        }
        }
    }
}

ALWAYS_INLINE JSString* replaceAllWithStringUsingRegExpSearch(VM& vm, JSGlobalObject* globalObject, JSString* string, StringView source, RegExp* regExp, JSString* replacementVal, StringImpl* replacementString)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    size_t dollarPos = find(replacementString, '$');
    if (dollarPos == notFound)
        RELEASE_AND_RETURN(scope, replaceAllWithStringUsingRegExpSearchNoBackreferences(vm, globalObject, string, source, regExp, replacementVal, replacementString));

    StringReplaceTemplateParts templateParts;

    size_t lastIndex = 0;
    unsigned startPosition = 0;
    unsigned sourceLen = source.length();

    bool anyMatch = false;
    MatchResult firstMatch;
    Vector<int, 32> firstOvector;
    bool usingBuilder = false;
    StringBuilder resultBuilder(OverflowPolicy::RecordOverflow);

    while (1) {
        int* ovector;
        MatchResult result = globalObject->regExpGlobalData().performMatch(globalObject, regExp, string, source, startPosition, &ovector);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (!result)
            break;

        if (!anyMatch) {
            anyMatch = true;
            if (!tryParseReplacementTemplate(templateParts, replacementString, regExp, dollarPos)) [[unlikely]]
                OUT_OF_MEMORY(globalObject, scope);
            firstMatch = result;
            firstOvector.append(std::span<const int> { ovector, static_cast<size_t>(regExp->offsetVectorSize()) });
        } else {
            if (!usingBuilder) {
                usingBuilder = true;
                resultBuilder.reserveCapacity(sourceLen);
                resultBuilder.append(StringView { source }.substring(0, firstMatch.start));
                appendReplacementUsingTemplate(resultBuilder, templateParts.span(), replacementString, source, firstOvector.span().data(), regExp);
            }
            resultBuilder.append(StringView { source }.substring(lastIndex, result.start - lastIndex));
            appendReplacementUsingTemplate(resultBuilder, templateParts.span(), replacementString, source, ovector, regExp);
            if (resultBuilder.hasOverflowed()) [[unlikely]]
                OUT_OF_MEMORY(globalObject, scope);
        }

        lastIndex = result.end;
        startPosition = lastIndex;

        // special case of empty match
        if (result.empty()) {
            startPosition++;
            if (startPosition > sourceLen)
                break;
            if (regExp->eitherUnicode() && startPosition < sourceLen && U16_IS_LEAD(source[startPosition - 1]) && U16_IS_TRAIL(source[startPosition])) {
                startPosition++;
                if (startPosition > sourceLen)
                    break;
            }
        }
    }

    if (!anyMatch)
        return string;

    if (!usingBuilder) {
        StringBuilder replacement(OverflowPolicy::RecordOverflow);
        appendReplacementUsingTemplate(replacement, templateParts.span(), replacementString, source, firstOvector.span().data(), regExp);
        if (replacement.hasOverflowed()) [[unlikely]]
            OUT_OF_MEMORY(globalObject, scope);
        auto resolved = string->value(globalObject);
        RETURN_IF_EXCEPTION(scope, nullptr);
        RefPtr<StringImpl> left = substringSharingImpl(resolved, 0, firstMatch.start);
        RefPtr<StringImpl> right = substringSharingImpl(resolved, firstMatch.end);
        RELEASE_AND_RETURN(scope, jsString(globalObject, left, replacement.toString().impl(), right));
    }

    if (static_cast<unsigned>(lastIndex) < sourceLen)
        resultBuilder.append(StringView { source }.substring(lastIndex));
    if (resultBuilder.hasOverflowed()) [[unlikely]]
        OUT_OF_MEMORY(globalObject, scope);
    RELEASE_AND_RETURN(scope, jsString(vm, WTF::move(resultBuilder).toString().releaseImpl()));
}

ALWAYS_INLINE JSString* replaceOneWithStringUsingRegExpSearch(VM& vm, JSGlobalObject* globalObject, JSString* string, StringView source, RegExp* regExp, StringImpl* replacementString)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (isEmpty(replacementString)) {
        auto* result = tryTrimSpaces(vm, globalObject, source, string, regExp);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (result)
            return result;
    }

    int* ovector;
    MatchResult result = globalObject->regExpGlobalData().performMatch(globalObject, regExp, string, source, 0, &ovector);
    RETURN_IF_EXCEPTION(scope, nullptr);
    if (!result)
        return string;

    if (isEmpty(replacementString)) {
        if (!result.start)
            return jsSubstringOfResolved(vm, string, result.end, source.length() - result.end);
        if (result.end == source.length())
            return jsSubstringOfResolved(vm, string, 0, result.start);
    }

    auto before = StringView { source }.substring(0, result.start);
    auto after = StringView { source }.substring(result.end, source.length() - result.end);

    size_t dollarPos = find(replacementString, '$');
    if (dollarPos == WTF::notFound) [[likely]] {
        auto concatenated = tryMakeString(before, StringView { replacementString }, after);
        if (!concatenated) [[unlikely]]
            OUT_OF_MEMORY(globalObject, scope);
        RELEASE_AND_RETURN(scope, jsString(vm, concatenated.releaseImpl()));
    }

    StringBuilder replacement(OverflowPolicy::RecordOverflow);
    substituteBackreferencesSlow(replacement, replacementString, source, ovector, regExp, dollarPos);
    if (replacement.hasOverflowed()) [[unlikely]]
        OUT_OF_MEMORY(globalObject, scope);
    auto concatenated = tryMakeString(before, StringView { replacement }, after);
    if (!concatenated) [[unlikely]]
        OUT_OF_MEMORY(globalObject, scope);
    RELEASE_AND_RETURN(scope, jsString(vm, concatenated.releaseImpl()));
}

inline bool checkObjectCoercible(JSValue thisValue)
{
    if (thisValue.isString())
        return true;

    if (thisValue.isUndefinedOrNull())
        return false;

    if (thisValue.isObject() && asObject(thisValue)->isEnvironment())
        return false;

    return true;
}

template<StringReplaceMode replaceMode>
ALWAYS_INLINE JSString* replace(VM& vm, JSGlobalObject* globalObject, JSValue thisValue, JSValue searchValue, JSValue replaceValue)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (!checkObjectCoercible(thisValue)) [[unlikely]] {
        throwVMTypeError(globalObject, scope, replaceMode == StringReplaceMode::Single ? "String.prototype.replace requires that |this| not be null or undefined"_s : "String.prototype.replaceAll requires |this| not to be null nor undefined"_s);
        return nullptr;
    }
    JSString* string = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);

    JSString* searchJSString = searchValue.isString() ? asString(searchValue) : nullptr;
    JSString* replaceJSString = replaceValue.isString() ? asString(replaceValue) : nullptr;

    if (searchValue.inherits<RegExpObject>())
        RELEASE_AND_RETURN(scope, replaceUsingRegExpSearch(vm, globalObject, string, searchValue, replaceValue));

    if constexpr (replaceMode == StringReplaceMode::Single) {
        if (searchJSString && replaceJSString) {
            if (JSString* result = tryReplaceOneCharUsingString<DollarCheck::Yes>(globalObject, string, searchJSString, replaceJSString))
                RELEASE_AND_RETURN(scope, result);
            RETURN_IF_EXCEPTION(scope, nullptr);
        }
    }

    auto thisString = string->value(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);

    // This path avoids an extra ref count churn for the most likely case that the search value is a string.
    if (searchJSString) [[likely]] {
        auto searchString = searchJSString->value(globalObject);
        RETURN_IF_EXCEPTION(scope, nullptr);

        RELEASE_AND_RETURN(scope, replaceUsingStringSearch<replaceMode>(vm, globalObject, string, thisString->get(), searchString->get(), replaceValue));
    }

    RefPtr<StringImpl> searchString = searchValue.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);

    RELEASE_AND_RETURN(scope, replaceUsingStringSearch<replaceMode>(vm, globalObject, string, thisString->get(), searchString.get(), replaceValue));
}

ALWAYS_INLINE bool isASCIIIdentifierStart(char16_t ch)
{
    return isASCIIAlpha(ch) || ch == '_' || ch == '$';
}

ALWAYS_INLINE char32_t codePointAt(StringImpl* string, unsigned position, unsigned length)
{
    RELEASE_ASSERT(position < length);
    if (is8Bit(string))
        return span8(string)[position];
    char32_t character;
    auto characters = span16(string);
    U16_NEXT(characters, position, length, character);
    return character;
}

} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
