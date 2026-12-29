/*
 * Copyright (C) 2024 Apple Inc. All rights reserved.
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

#include "config.h"
#include "RegExpSubstringGlobalAtomCache.h"

#include "JSCellButterfly.h"
#include "JSGlobalObjectInlines.h"
#include "RegExpObjectInlines.h"

namespace JSC {

static ALWAYS_INLINE size_t countSingleCharacterMatches(StringView view, char16_t character)
{
    if (view.is8Bit()) {
        if (!isLatin1(character))
            return 0;
        return WTF::countMatchedCharacters(view.span8(), static_cast<Latin1Character>(character));
    }
    return WTF::countMatchedCharacters(view.span16(), character);
}

template<typename Visitor>
void RegExpSubstringGlobalAtomCache::visitAggregateImpl(Visitor& visitor)
{
    visitor.append(m_lastSubstringBase);
    visitor.append(m_lastRegExp);
    visitor.append(m_lastMatchesButterfly);
}

DEFINE_VISIT_AGGREGATE(RegExpSubstringGlobalAtomCache);

JSValue RegExpSubstringGlobalAtomCache::collectMatches(JSGlobalObject* globalObject, JSRopeString* substring, RegExp* regExp)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    const String& pattern = regExp->atom();
    ASSERT(!pattern.isEmpty());

    JSString* substringBase = substring->substringBase();
    unsigned substringOffset = substring->substringOffset();
    unsigned substringLength = substring->length();
    ASSERT(!substringBase->isRope());
    auto baseView = substringBase->view(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    size_t numberOfMatches = 0;
    size_t startIndex = 0;
    MatchResult lastResult { 0, pattern.length() };
    ([&] ALWAYS_INLINE_LAMBDA {
        if (regExp != m_lastRegExp.get())
            return;
        if (substringBase != m_lastSubstringBase.get())
            return;
        if (substringOffset != m_lastSubstringOffset)
            return;
        if (substringLength < m_lastSubstringLength) {
            // A one-character atom cannot match across the cut, so drop the matches in the removed tail
            // when that is cheaper than recounting the prefix.
            if (pattern.length() != 1)
                return;
            unsigned removedLength = m_lastSubstringLength - substringLength;
            if (removedLength > substringLength)
                return;
            StringView removed = baseView->substring(substringOffset + substringLength, removedLength);
            size_t removedMatches = countSingleCharacterMatches(removed, pattern.codeUnitAt(0));
            ASSERT(removedMatches <= m_lastNumberOfMatches);
            numberOfMatches = m_lastNumberOfMatches - removedMatches;
            startIndex = substringLength;
            return;
        }
        numberOfMatches = m_lastNumberOfMatches;
        startIndex = m_lastMatchEnd;
        lastResult = m_lastResult;
    })();

    bool oneCharacterMatch = pattern.length() == 1;
    if (oneCharacterMatch) {
        if (startIndex < substringLength) {
            numberOfMatches += countSingleCharacterMatches(baseView->substring(substringOffset + startIndex, substringLength - startIndex), pattern.codeUnitAt(0));
            startIndex = substringLength;
        }
    } else {
        StringView input = baseView->substring(substringOffset, substringLength);
        MatchResult result = globalObject->regExpGlobalData().performMatch(globalObject, regExp, substring, input, startIndex);
        RETURN_IF_EXCEPTION(scope, { });

        while (result) {
            lastResult = result;
            if (numberOfMatches > MAX_STORAGE_VECTOR_LENGTH) [[unlikely]] {
                throwOutOfMemoryError(globalObject, scope);
                return { };
            }

            numberOfMatches++;
            startIndex = result.end;
            if (result.empty())
                startIndex++;

            result = globalObject->regExpGlobalData().performMatch(globalObject, regExp, substring, input, startIndex);
            RETURN_IF_EXCEPTION(scope, { });
        }
    }

    if (numberOfMatches > MAX_STORAGE_VECTOR_LENGTH) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return { };
    }

    auto updateCache = [&] ALWAYS_INLINE_LAMBDA {
        m_lastSubstringBase.set(vm, globalObject, substringBase);
        m_lastSubstringOffset = substringOffset;
        m_lastSubstringLength = substringLength;

        if (m_lastRegExp.get() != regExp) {
            m_lastMatchesButterfly.clear();
            m_lastRegExp.set(vm, globalObject, regExp);
        }
        m_lastNumberOfMatches = numberOfMatches;
        m_lastMatchEnd = startIndex;
        m_lastResult = lastResult;
    };

    if (!numberOfMatches) {
        updateCache();
        return jsNull();
    }

    JSCellButterfly* cachedButterfly = nullptr;
    JSArray* array = nullptr;
    if (numberOfMatches < MIN_SPARSE_ARRAY_INDEX && !globalObject->isHavingABadTime()) {
        JSCellButterfly* butterfly = m_lastMatchesButterfly.get();
        if (!butterfly || butterfly->length() != numberOfMatches || m_lastRegExp.get() != regExp) {
            JSString* patternString = (butterfly && m_lastRegExp.get() == regExp)
                ? asString(butterfly->get(0))
                : (oneCharacterMatch ? jsSingleCharacterString(vm, pattern.codeUnitAt(0)) : jsString(vm, pattern.impl()));
            butterfly = JSCellButterfly::tryCreateFilled(vm, CopyOnWriteArrayWithContiguous, static_cast<unsigned>(numberOfMatches), patternString);
            if (!butterfly) [[unlikely]] {
                throwOutOfMemoryError(globalObject, scope);
                return { };
            }
        }
        cachedButterfly = butterfly;
        array = JSArray::createWithButterfly(vm, nullptr, globalObject->originalArrayStructureForIndexingType(CopyOnWriteArrayWithContiguous), butterfly->toButterfly());
    } else {
        array = createPatternFilledArray(globalObject, jsString(vm, pattern.impl()), numberOfMatches);
        RETURN_IF_EXCEPTION(scope, { });
    }

    globalObject->regExpGlobalData().recordMatch(vm, globalObject, regExp, substring, lastResult, oneCharacterMatch);
    RETURN_IF_EXCEPTION(scope, { });

    updateCache();
    if (cachedButterfly) {
        if (cachedButterfly != m_lastMatchesButterfly.get())
            m_lastMatchesButterfly.set(vm, globalObject, cachedButterfly);
    } else
        m_lastMatchesButterfly.clear();
    return array;
}

} // namespace JSC
