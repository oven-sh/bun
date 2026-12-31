/*
 * Copyright (C) 2012-2021 Apple Inc. All rights reserved.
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
#include "RegExpCachedResult.h"

#include "AOTRemovableFeature.h"
#include "RegExpCache.h"
#include "RegExpMatchesArray.h"

namespace JSC {

template<typename Visitor>
void RegExpCachedResult::visitAggregateImpl(Visitor& visitor)
{
    visitor.append(m_lastInput);
    visitor.append(m_lastRegExp);
    if (m_state == State::Reified) {
        WTF::loadLoadFence();
        visitor.append(m_reifiedInput);
        visitor.append(m_reifiedResult);
        visitor.append(m_reifiedLeftContext);
        visitor.append(m_reifiedRightContext);
    }
}

DEFINE_VISIT_AGGREGATE(RegExpCachedResult);

NEVER_INLINE void RegExpCachedResult::resolveSubstringInput(JSGlobalObject* globalObject, JSObject* owner)
{
    ASSERT(m_state == State::LazyWithSubstringInput);
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSString* input = jsSubstring(globalObject, m_lastInput.get(), m_inputStart, m_inputLength);
    RETURN_IF_EXCEPTION(scope, void());
    m_lastInput.set(vm, owner, input);
    m_result.start -= m_inputStart;
    m_result.end -= m_inputStart;
    m_state = State::Lazy;
}

JSString* RegExpCachedResult::input(JSGlobalObject* globalObject, JSObject* owner)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (m_state == State::LazyWithSubstringInput) [[unlikely]] {
        resolveSubstringInput(globalObject, owner);
        RETURN_IF_EXCEPTION(scope, nullptr);
    }
    return m_state == State::Reified ? m_reifiedInput.get() : m_lastInput.get();
}

void RegExpCachedResult::makeResultPrecise(StringView input)
{
    ASSERT(m_oneCharacterMatch);
    ASSERT(m_lastRegExp->hasValidAtom());
    const String& pattern = m_lastRegExp->atom();
    ASSERT(!pattern.isEmpty());
    ASSERT(pattern.length() == 1);
    size_t found = input.reverseFind(pattern.codeUnitAt(0));
    if (found != notFound) {
        m_result.start = found;
        m_result.end = found + 1;
    }
    m_oneCharacterMatch = false;
}

NEVER_INLINE JSArray* RegExpCachedResult::lastResult(JSGlobalObject* globalObject, JSObject* owner)
{
    JSC_REMOVABLE_DEFINITION(RegExp, &RegExpCachedResult::lastResult);
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (m_state == State::LazyWithSubstringInput) [[unlikely]] {
        resolveSubstringInput(globalObject, owner);
        RETURN_IF_EXCEPTION(scope, nullptr);
    }
    if (m_state != State::Reified) {
        m_reifiedInput.set(vm, owner, m_lastInput.get());
        if (!m_lastRegExp)
            m_lastRegExp.set(vm, owner, vm.regExpCache()->ensureEmptyRegExp(vm));

        JSArray* result = nullptr;
        if (m_result) {
            auto* string = m_lastInput.get();
            auto input = string->view(globalObject);
            RETURN_IF_EXCEPTION(scope, nullptr);

            if (m_oneCharacterMatch)
                makeResultPrecise(input);

            MatchResult ignoreMatched;
            result = createRegExpMatchesArray(vm, globalObject, string, input, m_lastRegExp.get(), m_result.start, ignoreMatched);
            RETURN_IF_EXCEPTION(scope, nullptr);
            if (!result) [[unlikely]] {
                throwOutOfMemoryError(globalObject, scope);
                return nullptr;
            }
        } else {
            result = createEmptyRegExpMatchesArray(globalObject, m_lastInput.get(), m_lastRegExp.get());
            RETURN_IF_EXCEPTION(scope, nullptr);
        }

        m_reifiedResult.setWithoutWriteBarrier(result);
        m_reifiedLeftContext.clear();
        m_reifiedRightContext.clear();
        vm.mutatorFence();
        m_state = State::Reified;
        vm.writeBarrier(owner);
    }
    return m_reifiedResult.get();
}

JSString* RegExpCachedResult::lastInputWithPreciseResult(JSGlobalObject* globalObject)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    ASSERT(hasLazyMatch());
    ASSERT(m_result);
    JSString* input = m_lastInput.get();
    if (m_oneCharacterMatch) {
        auto view = input->view(globalObject);
        RETURN_IF_EXCEPTION(scope, nullptr);
        makeResultPrecise(view);
    }
    return input;
}

// The match itself and the contexts around it are substrings of the last input, so they do not
// need the matches array, which would rerun the match to compute the captures.
NEVER_INLINE JSString* RegExpCachedResult::lastMatch(JSGlobalObject* globalObject, JSObject* owner)
{
    JSC_REMOVABLE_DEFINITION(RegExp, &RegExpCachedResult::lastMatch);
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (m_state == State::LazyWithSubstringInput) [[unlikely]] {
        resolveSubstringInput(globalObject, owner);
        RETURN_IF_EXCEPTION(scope, nullptr);
    }
    if (hasLazyMatch()) {
        JSString* input = lastInputWithPreciseResult(globalObject);
        RETURN_IF_EXCEPTION(scope, nullptr);
        RELEASE_AND_RETURN(scope, jsSubstring(globalObject, input, m_result.start, m_result.end - m_result.start));
    }

    JSArray* array = lastResult(globalObject, owner);
    RETURN_IF_EXCEPTION(scope, nullptr);
    if (array->length()) {
        JSValue result = JSValue(array).get(globalObject, 0U);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (result.isString())
            return asString(result);
    }
    return jsEmptyString(vm);
}

NEVER_INLINE JSString* RegExpCachedResult::leftContext(JSGlobalObject* globalObject, JSObject* owner)
{
    JSC_REMOVABLE_DEFINITION(RegExp, &RegExpCachedResult::leftContext);
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (m_state == State::LazyWithSubstringInput) [[unlikely]] {
        resolveSubstringInput(globalObject, owner);
        RETURN_IF_EXCEPTION(scope, nullptr);
    }
    if (hasLazyMatch()) {
        JSString* input = lastInputWithPreciseResult(globalObject);
        RETURN_IF_EXCEPTION(scope, nullptr);
        RELEASE_AND_RETURN(scope, jsSubstring(globalObject, input, 0, m_result.start));
    }

    lastResult(globalObject, owner);
    RETURN_IF_EXCEPTION(scope, nullptr);

    if (!m_reifiedLeftContext) {
        JSString* leftContext = jsSubstring(globalObject, m_reifiedInput.get(), 0, m_result.start);
        RETURN_IF_EXCEPTION(scope, nullptr);
        m_reifiedLeftContext.set(vm, owner, leftContext);
    }
    return m_reifiedLeftContext.get();
}

NEVER_INLINE JSString* RegExpCachedResult::rightContext(JSGlobalObject* globalObject, JSObject* owner)
{
    JSC_REMOVABLE_DEFINITION(RegExp, &RegExpCachedResult::rightContext);
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (m_state == State::LazyWithSubstringInput) [[unlikely]] {
        resolveSubstringInput(globalObject, owner);
        RETURN_IF_EXCEPTION(scope, nullptr);
    }
    if (hasLazyMatch()) {
        JSString* input = lastInputWithPreciseResult(globalObject);
        RETURN_IF_EXCEPTION(scope, nullptr);
        unsigned length = input->length();
        RELEASE_AND_RETURN(scope, jsSubstring(globalObject, input, m_result.end, length - m_result.end));
    }

    lastResult(globalObject, owner);
    RETURN_IF_EXCEPTION(scope, nullptr);

    if (!m_reifiedRightContext) {
        unsigned length = m_reifiedInput->length();
        JSString* rightContext = jsSubstring(globalObject, m_reifiedInput.get(), m_result.end, length - m_result.end);
        RETURN_IF_EXCEPTION(scope, nullptr);
        m_reifiedRightContext.set(vm, owner, rightContext);
    }
    return m_reifiedRightContext.get();
}

NEVER_INLINE void RegExpCachedResult::setInput(JSGlobalObject* globalObject, JSObject* owner, JSString* input)
{
    JSC_REMOVABLE_DEFINITION(RegExp, &RegExpCachedResult::setInput);
    // Make sure we're reified, otherwise m_reifiedInput will be ignored.
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    lastResult(globalObject, owner);
    RETURN_IF_EXCEPTION(scope, void());
    leftContext(globalObject, owner);
    RETURN_IF_EXCEPTION(scope, void());
    rightContext(globalObject, owner);
    RETURN_IF_EXCEPTION(scope, void());
    ASSERT(m_state == State::Reified);
    m_reifiedInput.set(vm, owner, input);
}

} // namespace JSC
