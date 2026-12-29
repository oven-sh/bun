/*
 *  Copyright (C) 1999-2001 Harri Porten (porten@kde.org)
 *  Copyright (C) 2004-2024 Apple Inc. All rights reserved.
 *  Copyright (C) 2009 Torch Mobile, Inc.
 *  Copyright (C) 2015 Jordan Harband (ljharb@gmail.com)
 *
 *  This library is free software; you can redistribute it and/or
 *  modify it under the terms of the GNU Lesser General Public
 *  License as published by the Free Software Foundation; either
 *  version 2 of the License, or (at your option) any later version.
 *
 *  This library is distributed in the hope that it will be useful,
 *  but WITHOUT ANY WARRANTY; without even the implied warranty of
 *  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
 *  Lesser General Public License for more details.
 *
 *  You should have received a copy of the GNU Lesser General Public
 *  License along with this library; if not, write to the Free Software
 *  Foundation, Inc., 51 Franklin Street, Fifth Floor, Boston, MA  02110-1301  USA
 *
 */

#include "config.h"
#include "StringPrototype.h"

#include "AOTRemovableFeature.h"
#include "AOTReplaceByCompiledCode.h"
#include "BuiltinNames.h"
#include "CachedCall.h"
#include "ExecutableBaseInlines.h"
#include "FrameTracers.h"
#include "IntegrityInlines.h"
#include "InterpreterInlines.h"
#include "IntlCollator.h"
#include "IntlObjectInlines.h"
#include "JSArray.h"
#include "JSCInlines.h"
#include "JSRegExpStringIterator.h"
#include "JSStringIterator.h"
#include "ObjectConstructor.h"
#include "ParseInt.h"
#include "RegExpConstructor.h"
#include "RegExpConstructorInlines.h"
#include "RegExpGlobalDataInlines.h"
#include "RegExpObjectInlines.h"
#include "RegExpPrototype.h"
#include "StringPrototypeInlines.h"
#include "StringSplitCacheInlines.h"
#include "SuperSampler.h"
#include "VMEntryScopeInlines.h"
#include <algorithm>
#include <unicode/unorm2.h>
#include <unicode/ustring.h>
#include <wtf/ASCIICType.h>
#include <wtf/text/StringBuilder.h>
#include <wtf/text/StringCommon.h>
#include <wtf/text/StringView.h>
#include <wtf/unicode/icu/ICUHelpers.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

STATIC_ASSERT_IS_TRIVIALLY_DESTRUCTIBLE(StringPrototype);

static JSC_DECLARE_HOST_FUNCTION(stringProtoFuncToString);
JSC_DECLARE_HOST_FUNCTION(stringProtoFuncCharAt);
JSC_DECLARE_HOST_FUNCTION(stringProtoFuncCharCodeAt);
JSC_DECLARE_HOST_FUNCTION(stringProtoFuncCodePointAt);
JSC_DECLARE_HOST_FUNCTION(stringProtoFuncIndexOf);
JSC_DECLARE_HOST_FUNCTION(stringProtoFuncLastIndexOf);
static JSC_DECLARE_HOST_FUNCTION(stringProtoFuncMatchAll);
JSC_DECLARE_HOST_FUNCTION(stringProtoFuncReplace);
JSC_DECLARE_HOST_FUNCTION(stringProtoFuncReplaceAll);
JSC_DECLARE_HOST_FUNCTION(stringProtoFuncSlice);
JSC_DECLARE_HOST_FUNCTION(stringProtoFuncSubstr);
JSC_DECLARE_HOST_FUNCTION(stringProtoFuncToLowerCase);
JSC_DECLARE_HOST_FUNCTION(stringProtoFuncToUpperCase);
JSC_DECLARE_HOST_FUNCTION(stringProtoFuncLocaleCompare);
static JSC_DECLARE_HOST_FUNCTION(stringProtoFuncToLocaleLowerCase);
static JSC_DECLARE_HOST_FUNCTION(stringProtoFuncToLocaleUpperCase);
JSC_DECLARE_HOST_FUNCTION(stringProtoFuncTrim);
JSC_DECLARE_HOST_FUNCTION(stringProtoFuncTrimStart);
JSC_DECLARE_HOST_FUNCTION(stringProtoFuncTrimEnd);
JSC_DECLARE_HOST_FUNCTION(stringProtoFuncStartsWith);
JSC_DECLARE_HOST_FUNCTION(stringProtoFuncEndsWith);
JSC_DECLARE_HOST_FUNCTION(stringProtoFuncIncludes);
static JSC_DECLARE_HOST_FUNCTION(stringProtoFuncNormalize);
JSC_DECLARE_HOST_FUNCTION(stringProtoFuncIsWellFormed);
static JSC_DECLARE_HOST_FUNCTION(stringProtoFuncToWellFormed);
JSC_DECLARE_HOST_FUNCTION(stringProtoFuncAt);
static JSC_DECLARE_HOST_FUNCTION(stringProtoFuncConcat);
static JSC_DECLARE_HOST_FUNCTION(stringProtoFuncRepeat);
static JSC_DECLARE_HOST_FUNCTION(stringProtoFuncAnchor);
static JSC_DECLARE_HOST_FUNCTION(stringProtoFuncBig);
static JSC_DECLARE_HOST_FUNCTION(stringProtoFuncBlink);
static JSC_DECLARE_HOST_FUNCTION(stringProtoFuncBold);
static JSC_DECLARE_HOST_FUNCTION(stringProtoFuncFixed);
static JSC_DECLARE_HOST_FUNCTION(stringProtoFuncFontcolor);
static JSC_DECLARE_HOST_FUNCTION(stringProtoFuncFontsize);
static JSC_DECLARE_HOST_FUNCTION(stringProtoFuncItalics);
static JSC_DECLARE_HOST_FUNCTION(stringProtoFuncLink);
static JSC_DECLARE_HOST_FUNCTION(stringProtoFuncSmall);
static JSC_DECLARE_HOST_FUNCTION(stringProtoFuncStrike);
static JSC_DECLARE_HOST_FUNCTION(stringProtoFuncSub);
static JSC_DECLARE_HOST_FUNCTION(stringProtoFuncSup);
static JSC_DECLARE_HOST_FUNCTION(stringProtoFuncPadStart);
static JSC_DECLARE_HOST_FUNCTION(stringProtoFuncPadEnd);

}

#include "StringPrototype.lut.h"

namespace JSC {

const ClassInfo StringPrototype::s_info = { "String"_s, &StringObject::s_info, &stringPrototypeTable, nullptr, CREATE_METHOD_TABLE(StringPrototype) };

/* Source for StringPrototype.lut.h
@begin stringPrototypeTable
    anchor            stringProtoFuncAnchor            DontEnum|Function 1
    big               stringProtoFuncBig               DontEnum|Function 0
    bold              stringProtoFuncBold              DontEnum|Function 0
    blink             stringProtoFuncBlink             DontEnum|Function 0
    fixed             stringProtoFuncFixed             DontEnum|Function 0
    fontcolor         stringProtoFuncFontcolor         DontEnum|Function 1
    fontsize          stringProtoFuncFontsize          DontEnum|Function 1
    italics           stringProtoFuncItalics           DontEnum|Function 0
    link              stringProtoFuncLink              DontEnum|Function 1
    small             stringProtoFuncSmall             DontEnum|Function 0
    strike            stringProtoFuncStrike            DontEnum|Function 0
    sub               stringProtoFuncSub               DontEnum|Function 0
    sup               stringProtoFuncSup               DontEnum|Function 0
@end
*/

// ECMA 15.5.4
StringPrototype::StringPrototype(VM& vm, Structure* structure)
    : StringObject(vm, structure)
{
}

void StringPrototype::finishCreation(VM& vm, JSGlobalObject* globalObject)
{
    Base::finishCreation(vm, jsEmptyString(vm));
    ASSERT(inherits(info()));

    // Bun: the members below are made with the object and are no rows of the table above, where upstream has them since
    // WebKit/WebKit@fe29e6680e. Why: JSTests/BUN-TEST-DIFFERENCES.md, section A17.
    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(Identifiers::toStringAtom(), stringProtoFuncToString, static_cast<unsigned>(PropertyAttribute::DontEnum), 0, ImplementationVisibility::Public, StringPrototypeValueOfIntrinsic);
    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(Identifiers::valueOfAtom(), stringProtoFuncToString, static_cast<unsigned>(PropertyAttribute::DontEnum), 0, ImplementationVisibility::Public, StringPrototypeValueOfIntrinsic);
    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(Identifiers::charAtAtom(), stringProtoFuncCharAt, static_cast<unsigned>(PropertyAttribute::DontEnum), 1, ImplementationVisibility::Public, CharAtIntrinsic);
    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(Identifiers::charCodeAtAtom(), stringProtoFuncCharCodeAt, static_cast<unsigned>(PropertyAttribute::DontEnum), 1, ImplementationVisibility::Public, CharCodeAtIntrinsic);
    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(Identifiers::codePointAtAtom(), stringProtoFuncCodePointAt, static_cast<unsigned>(PropertyAttribute::DontEnum), 1, ImplementationVisibility::Public, StringPrototypeCodePointAtIntrinsic);
    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(Identifiers::concatAtom(), stringProtoFuncConcat, static_cast<unsigned>(PropertyAttribute::DontEnum), 1, ImplementationVisibility::Public, StringPrototypeConcatIntrinsic);
    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(Identifiers::indexOfAtom(), stringProtoFuncIndexOf, static_cast<unsigned>(PropertyAttribute::DontEnum), 1, ImplementationVisibility::Public, StringPrototypeIndexOfIntrinsic);
    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(Identifiers::lastIndexOfAtom(), stringProtoFuncLastIndexOf, static_cast<unsigned>(PropertyAttribute::DontEnum), 1, ImplementationVisibility::Public, StringPrototypeLastIndexOfIntrinsic);
    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(Identifiers::replaceAtom(), stringProtoFuncReplace, static_cast<unsigned>(PropertyAttribute::DontEnum), 2, ImplementationVisibility::Public, StringPrototypeReplaceIntrinsic);
    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(Identifiers::replaceAllAtom(), stringProtoFuncReplaceAll, static_cast<unsigned>(PropertyAttribute::DontEnum), 2, ImplementationVisibility::Public, StringPrototypeReplaceAllIntrinsic);
    JSC_NATIVE_FUNCTION_WITHOUT_TRANSITION(Identifiers::repeatAtom(), stringProtoFuncRepeat, static_cast<unsigned>(PropertyAttribute::DontEnum), 1, ImplementationVisibility::Public);
    JSC_NATIVE_FUNCTION_WITHOUT_TRANSITION(Identifiers::padStartAtom(), stringProtoFuncPadStart, static_cast<unsigned>(PropertyAttribute::DontEnum), 1, ImplementationVisibility::Public);
    JSC_NATIVE_FUNCTION_WITHOUT_TRANSITION(Identifiers::padEndAtom(), stringProtoFuncPadEnd, static_cast<unsigned>(PropertyAttribute::DontEnum), 1, ImplementationVisibility::Public);
    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(Identifiers::sliceAtom(), stringProtoFuncSlice, static_cast<unsigned>(PropertyAttribute::DontEnum), 2, ImplementationVisibility::Public, StringPrototypeSliceIntrinsic);
    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(Identifiers::substrAtom(), stringProtoFuncSubstr, static_cast<unsigned>(PropertyAttribute::DontEnum), 2, ImplementationVisibility::Public, StringPrototypeSubstrIntrinsic);
    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(Identifiers::atAtom(), stringProtoFuncAt, static_cast<unsigned>(PropertyAttribute::DontEnum), 1, ImplementationVisibility::Public, StringPrototypeAtIntrinsic);
    putDirectWithoutTransition(vm, Identifiers::substringAtom(), globalObject->stringProtoSubstringFunction(), static_cast<unsigned>(PropertyAttribute::DontEnum));
    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(Identifiers::toLowerCaseAtom(), stringProtoFuncToLowerCase, static_cast<unsigned>(PropertyAttribute::DontEnum), 0, ImplementationVisibility::Public, StringPrototypeToLowerCaseIntrinsic);
    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(Identifiers::toUpperCaseAtom(), stringProtoFuncToUpperCase, static_cast<unsigned>(PropertyAttribute::DontEnum), 0, ImplementationVisibility::Public, StringPrototypeToUpperCaseIntrinsic);
    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(Identifiers::localeCompareAtom(), stringProtoFuncLocaleCompare, static_cast<unsigned>(PropertyAttribute::DontEnum), 1, ImplementationVisibility::Public, StringPrototypeLocaleCompareIntrinsic);
    JSC_NATIVE_FUNCTION_WITHOUT_TRANSITION(Identifiers::toLocaleLowerCaseAtom(), stringProtoFuncToLocaleLowerCase, static_cast<unsigned>(PropertyAttribute::DontEnum), 0, ImplementationVisibility::Public);
    JSC_NATIVE_FUNCTION_WITHOUT_TRANSITION(Identifiers::toLocaleUpperCaseAtom(), stringProtoFuncToLocaleUpperCase, static_cast<unsigned>(PropertyAttribute::DontEnum), 0, ImplementationVisibility::Public);
    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(Identifiers::trimAtom(), stringProtoFuncTrim, static_cast<unsigned>(PropertyAttribute::DontEnum), 0, ImplementationVisibility::Public, StringPrototypeTrimIntrinsic);
    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(Identifiers::startsWithAtom(), stringProtoFuncStartsWith, static_cast<unsigned>(PropertyAttribute::DontEnum), 1, ImplementationVisibility::Public, StringPrototypeStartsWithIntrinsic);
    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(Identifiers::endsWithAtom(), stringProtoFuncEndsWith, static_cast<unsigned>(PropertyAttribute::DontEnum), 1, ImplementationVisibility::Public, StringPrototypeEndsWithIntrinsic);
    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(Identifiers::includesAtom(), stringProtoFuncIncludes, static_cast<unsigned>(PropertyAttribute::DontEnum), 1, ImplementationVisibility::Public, StringPrototypeIncludesIntrinsic);
    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(Identifiers::matchAtom(), stringProtoFuncMatch, static_cast<unsigned>(PropertyAttribute::DontEnum), 1, ImplementationVisibility::Public, StringPrototypeMatchIntrinsic);
    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(Identifiers::searchAtom(), stringProtoFuncSearch, static_cast<unsigned>(PropertyAttribute::DontEnum), 1, ImplementationVisibility::Public, StringPrototypeSearchIntrinsic);
    JSC_NATIVE_FUNCTION_WITHOUT_TRANSITION(Identifiers::matchAllAtom(), stringProtoFuncMatchAll, static_cast<unsigned>(PropertyAttribute::DontEnum), 1, ImplementationVisibility::Public);
    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(Identifiers::splitAtom(), stringProtoFuncSplit, static_cast<unsigned>(PropertyAttribute::DontEnum), 2, ImplementationVisibility::Public, StringPrototypeSplitIntrinsic);
    JSC_NATIVE_FUNCTION_WITHOUT_TRANSITION(Identifiers::normalizeAtom(), stringProtoFuncNormalize, static_cast<unsigned>(PropertyAttribute::DontEnum), 0, ImplementationVisibility::Public);
    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(Identifiers::charCodeAtPrivateName(), stringProtoFuncCharCodeAt, static_cast<unsigned>(PropertyAttribute::DontEnum), 1, ImplementationVisibility::Public, CharCodeAtIntrinsic);

    JSFunction* trimStartFunction = JSFunction::create(vm, globalObject, 0, "trimStart"_s, stringProtoFuncTrimStart, ImplementationVisibility::Public, StringPrototypeTrimStartIntrinsic);
    JSFunction* trimEndFunction = JSFunction::create(vm, globalObject, 0, "trimEnd"_s, stringProtoFuncTrimEnd, ImplementationVisibility::Public, StringPrototypeTrimEndIntrinsic);
    putDirectWithoutTransition(vm, Identifiers::trimStartAtom(), trimStartFunction, static_cast<unsigned>(PropertyAttribute::DontEnum));
    putDirectWithoutTransition(vm, Identifiers::trimLeftAtom(), trimStartFunction, static_cast<unsigned>(PropertyAttribute::DontEnum));
    putDirectWithoutTransition(vm, Identifiers::trimEndAtom(), trimEndFunction, static_cast<unsigned>(PropertyAttribute::DontEnum));
    putDirectWithoutTransition(vm, Identifiers::trimRightAtom(), trimEndFunction, static_cast<unsigned>(PropertyAttribute::DontEnum));

    JSFunction* iteratorFunction = globalObject->stringProtoSymbolIteratorFunction();
    putDirectWithoutTransition(vm, Identifiers::iteratorSymbol(), iteratorFunction, static_cast<unsigned>(PropertyAttribute::DontEnum));

    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(Identifiers::substrPrivateName(), stringProtoFuncSubstr, static_cast<unsigned>(PropertyAttribute::DontEnum), 2, ImplementationVisibility::Public, StringPrototypeSubstrIntrinsic);
    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(Identifiers::endsWithPrivateName(), stringProtoFuncEndsWith, static_cast<unsigned>(PropertyAttribute::DontEnum), 2, ImplementationVisibility::Public, StringPrototypeEndsWithIntrinsic);
    JSC_NATIVE_FUNCTION_WITHOUT_TRANSITION(Identifiers::isWellFormedAtom(), stringProtoFuncIsWellFormed, static_cast<unsigned>(PropertyAttribute::DontEnum), 0, ImplementationVisibility::Public);
    JSC_NATIVE_FUNCTION_WITHOUT_TRANSITION(Identifiers::toWellFormedAtom(), stringProtoFuncToWellFormed, static_cast<unsigned>(PropertyAttribute::DontEnum), 0, ImplementationVisibility::Public);

    // The constructor will be added later, after StringConstructor has been built

    structure()->setMayBePrototype(true);
}

StringPrototype* StringPrototype::create(VM& vm, JSGlobalObject* globalObject, Structure* structure)
{
    StringPrototype* prototype = new (NotNull, allocateCell<StringPrototype>(vm)) StringPrototype(vm, structure);
    prototype->finishCreation(vm, globalObject);
    return prototype;
}

// ------------------------------ Functions --------------------------

NEVER_INLINE void substituteBackreferencesSlow(StringBuilder& result, StringView replacement, StringView source, const int* ovector, RegExp* reg, size_t i)
{
    bool hasNamedCaptures = reg && reg->hasNamedCaptures();
    int offset = 0;
    do {
        if (i + 1 == replacement.length())
            break;

        char16_t ref = replacement[i + 1];
        if (ref == '$') {
            // "$$" -> "$"
            ++i;
            result.append(replacement.substring(offset, i - offset));
            offset = i + 1;
            continue;
        }

        int backrefStart;
        int backrefEnd;
        int advance = 0;
        if (ref == '&') {
            backrefStart = ovector[0];
            backrefEnd = ovector[1];
        } else if (ref == '`') {
            backrefStart = 0;
            backrefEnd = ovector[0];
        } else if (ref == '\'') {
            backrefStart = ovector[1];
            backrefEnd = source.length();
        } else if (reg && ref == '<') {
            // Named back reference
            if (!hasNamedCaptures)
                continue;

            size_t closingBracket = replacement.find('>', i + 2);
            if (closingBracket == WTF::notFound)
                continue;

            unsigned nameLength = closingBracket - i - 2;
            unsigned backrefIndex = reg->subpatternIdForGroupName(replacement.substring(i + 2, nameLength), ovector);

            if (!backrefIndex || backrefIndex > reg->numSubpatterns()) {
                backrefStart = 0;
                backrefEnd = 0;
            } else {
                backrefStart = ovector[2 * backrefIndex];
                backrefEnd = ovector[2 * backrefIndex + 1];
            }
            advance = nameLength + 1;
        } else if (reg && isASCIIDigit(ref)) {
            // 1- and 2-digit back references are allowed
            unsigned backrefIndex = ref - '0';
            if (backrefIndex > reg->numSubpatterns())
                continue;
            if (replacement.length() > i + 2) {
                ref = replacement[i + 2];
                if (isASCIIDigit(ref)) {
                    backrefIndex = 10 * backrefIndex + ref - '0';
                    if (backrefIndex > reg->numSubpatterns())
                        backrefIndex = backrefIndex / 10;   // Fall back to the 1-digit reference
                    else
                        advance = 1;
                }
            }
            if (!backrefIndex)
                continue;
            backrefStart = ovector[2 * backrefIndex];
            backrefEnd = ovector[2 * backrefIndex + 1];
        } else
            continue;

        if (i - offset)
            result.append(replacement.substring(offset, i - offset));
        i += 1 + advance;
        offset = i + 1;
        if (backrefStart >= 0 && backrefEnd >= backrefStart)
            result.append(source.substring(backrefStart, backrefEnd - backrefStart));
    } while ((i = replacement.find('$', i + 1)) != notFound);

    if (replacement.length() - offset)
        result.append(replacement.substring(offset));
}

inline void substituteBackreferencesInline(StringBuilder& result, StringImpl* replacement, StringView source, const int* ovector, RegExp* reg)
{
    size_t i = find(replacement, '$');
    if (i != notFound) [[unlikely]]
        return substituteBackreferencesSlow(result, replacement, source, ovector, reg, i);

    result.append(replacement);
}

void substituteBackreferences(StringBuilder& result, StringImpl* replacement, StringView source, const int* ovector, RegExp* reg)
{
    return substituteBackreferencesInline(result, replacement, source, ovector, reg);
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncRepeatCharacter, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    // For a string which length is single, instead of creating ropes,
    // allocating a sequential buffer and fill with the repeated string for efficiency.
    ASSERT(callFrame->argumentCount() == 2);

    ASSERT(callFrame->uncheckedArgument(0).isString());
    JSString* string = asString(callFrame->uncheckedArgument(0));
    ASSERT(string->length() == 1);

    JSValue repeatCountValue = callFrame->uncheckedArgument(1);
    RELEASE_ASSERT(repeatCountValue.isNumber());
    int32_t repeatCount;
    double value = repeatCountValue.asNumber();
    if (value > JSString::MaxLength)
        return JSValue::encode(throwOutOfMemoryError(globalObject, scope));
    repeatCount = static_cast<int32_t>(value);
    ASSERT(repeatCount >= 0);
    ASSERT(!repeatCountValue.isDouble() || repeatCountValue.asDouble() == repeatCount);

    auto view = string->view(globalObject);
    ASSERT(view->length() == 1);
    scope.assertNoException();
    char16_t character = view[0];
    scope.release();
    if (isLatin1(character))
        return JSValue::encode(repeatCharacter(globalObject, static_cast<Latin1Character>(character), repeatCount));
    return JSValue::encode(repeatCharacter(globalObject, character, repeatCount));
}

NEVER_INLINE JSString* replaceUsingRegExpSearch(VM& vm, JSGlobalObject* globalObject, JSString* string, JSValue searchValue, const CallData& callData, StringImpl* replacementString, JSValue replaceValue)
{
    JSC_REMOVABLE_DEFINITION(RegExp, static_cast<JSString* (*)(VM&, JSGlobalObject*, JSString*, JSValue, const CallData&, StringImpl*, JSValue)>(replaceUsingRegExpSearch));
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto source = string->view(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);

    unsigned sourceLen = source->length();
    RegExpObject* regExpObject = uncheckedDowncast<RegExpObject>(searchValue);
    RegExp* regExp = regExpObject->regExp();
    bool global = regExp->global();
    bool hasNamedCaptures = regExp->hasNamedCaptures();
    bool hasDuplicateNamedCaptureGroups = regExp->hasDuplicateNamedCaptureGroups();
    Structure* groupsStructure = hasNamedCaptures ? regExp->ensureGroupsStructure(vm, globalObject) : nullptr;

    if (!global && regExp->sticky()) {
        // A sticky, non-global search replaces the single match at exactly lastIndex and then
        // updates lastIndex (RegExpBuiltinExec via RegExp.prototype[@@replace]); the paths below
        // all search from 0. Rare enough to leave to the generic implementation.
        // (replaceValue was already stringified into replacementString when it is not callable;
        // hand that over so a user toString runs once, as the spec requires.)
        JSValue result = regExpReplaceGeneric(globalObject, regExpObject, string, callData.type == CallData::Type::None ? JSValue(jsString(vm, replacementString)) : replaceValue);
        RETURN_IF_EXCEPTION(scope, nullptr);
        RELEASE_AND_RETURN(scope, result.toString(globalObject));
    }

    if (global) {
        // ES5.1 15.5.4.10 step 8.a.
        regExpObject->setLastIndex(globalObject, 0);
        RETURN_IF_EXCEPTION(scope, nullptr);

        if (callData.type == CallData::Type::None && !length(replacementString))
            RELEASE_AND_RETURN(scope, removeAllUsingRegExpSearch(vm, globalObject, string, source, regExp));

        if (CachedCall::supports(callData) && !hasNamedCaptures && sourceLen >= Options::thresholdForStringReplaceCache()) {
            auto resolved = string->value(globalObject);
            RETURN_IF_EXCEPTION(scope, nullptr);
            RELEASE_AND_RETURN(scope, replaceAllWithCacheUsingRegExpSearch(vm, globalObject, string, resolved->get(), regExp, asObject(replaceValue), callData));
        }
    }

    if (callData.type == CallData::Type::None) {
        if (global) {
            JSString* replacementVal = replaceValue.isString() ? asString(replaceValue) : nullptr;
            RELEASE_AND_RETURN(scope, replaceAllWithStringUsingRegExpSearch(vm, globalObject, string, source, regExp, replacementVal, replacementString));
        }
        RELEASE_AND_RETURN(scope, replaceOneWithStringUsingRegExpSearch(vm, globalObject, string, source, regExp, replacementString));
    }

    size_t lastIndex = 0;
    unsigned startPosition = 0;

    Vector<Range<int32_t>, 16> sourceRanges;
    Vector<RefPtr<StringImpl>, 16> replacements;

    // This is either a loop (if global is set) or a one-way (if not).
    if (global && CachedCall::supports(callData)) {
        // regExp->numSubpatterns() + 1 for pattern args, + 2 for match start and string
        int argCount = regExp->numSubpatterns() + 1 + 2;
        if (hasNamedCaptures)
            ++argCount;
        JSObject* func = asObject(replaceValue);
        std::optional<CachedCall> cachedCallHolder;
        CachedCall* cachedCall = nullptr;
        while (true) {
            int* ovector;
            MatchResult result = globalObject->regExpGlobalData().performMatch(globalObject, regExp, string, source, startPosition, &ovector);
            RETURN_IF_EXCEPTION(scope, nullptr);
            if (!result)
                break;

            if (!sourceRanges.tryConstructAndAppend(lastIndex, result.start)) [[unlikely]]
                OUT_OF_MEMORY(globalObject, scope);

            if (!cachedCall) {
                cachedCall = CachedCall::tryEmplace(cachedCallHolder, globalObject, func, callData, argCount);
                RETURN_IF_EXCEPTION(scope, nullptr);
            }
            cachedCall->clearArguments();
            JSObject* groups = hasNamedCaptures ? constructEmptyObject(vm, groupsStructure ? groupsStructure : globalObject->nullPrototypeObjectStructure()) : nullptr;
            PropertyOffset groupOffset = 0;

            for (unsigned i = 0; i < regExp->numSubpatterns() + 1; ++i) {
                int matchStart = ovector[i * 2];
                int matchEnd = ovector[i * 2 + 1];

                JSValue patternValue;

                if (matchStart < 0 || matchEnd < matchStart)
                    patternValue = jsUndefined();
                else {
                    patternValue = jsSubstring(globalObject, vm, string, matchStart, matchEnd - matchStart);
                    RETURN_IF_EXCEPTION(scope, nullptr);
                }

                cachedCall->appendArgument(patternValue);

                if (i && hasNamedCaptures) {
                    const AtomString& groupName = regExp->getCaptureGroupNameForSubpatternId(i);
                    if (!groupName.isEmpty()) {
                        unsigned captureIndex = i;
                        if (hasDuplicateNamedCaptureGroups) [[unlikely]]
                            captureIndex = regExp->subpatternIdForGroupName(groupName, ovector);

                        JSValue captureValue;
                        if (captureIndex == i)
                            captureValue = patternValue;
                        else if (captureIndex > 0) {
                            int captureStart = ovector[captureIndex * 2];
                            int captureEnd = ovector[captureIndex * 2 + 1];
                            if (captureStart < 0 || captureEnd < captureStart)
                                captureValue = jsUndefined();
                            else {
                                captureValue = jsSubstring(globalObject, vm, string, captureStart, captureEnd - captureStart);
                                RETURN_IF_EXCEPTION(scope, nullptr);
                            }
                        } else
                            captureValue = jsUndefined();

                        if (groupsStructure)
                            groups->putDirectOffset(vm, groupOffset++, captureValue);
                        else
                            groups->putDirect(vm, Identifier::fromString(vm, groupName), captureValue);
                    }
                }
            }

            cachedCall->appendArgument(jsNumber(result.start));
            cachedCall->appendArgument(string);
            if (hasNamedCaptures)
                cachedCall->appendArgument(groups);

            cachedCall->setThis(jsUndefined());
            if (cachedCall->hasOverflowedArguments()) [[unlikely]] {
                throwOutOfMemoryError(globalObject, scope);
                return nullptr;
            }

            JSValue jsResult = cachedCall->call();
            RETURN_IF_EXCEPTION(scope, nullptr);
            replacements.append(jsResult.toWTFString(globalObject));
            RETURN_IF_EXCEPTION(scope, nullptr);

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
    } else {
        ASSERT(callData.type != CallData::Type::None);
        do {
            int* ovector;
            MatchResult result = globalObject->regExpGlobalData().performMatch(globalObject, regExp, string, source, startPosition, &ovector);
            RETURN_IF_EXCEPTION(scope, nullptr);
            if (!result)
                break;

            if (!sourceRanges.tryConstructAndAppend(lastIndex, result.start)) [[unlikely]]
                OUT_OF_MEMORY(globalObject, scope);

            MarkedArgumentBuffer args;
            JSObject* groups = hasNamedCaptures ? constructEmptyObject(vm, groupsStructure ? groupsStructure : globalObject->nullPrototypeObjectStructure()) : nullptr;
            PropertyOffset groupOffset = 0;

            for (unsigned i = 0; i < regExp->numSubpatterns() + 1; ++i) {
                int matchStart = ovector[i * 2];
                int matchEnd = ovector[i * 2 + 1];

                JSValue patternValue;

                if (matchStart < 0 || matchEnd < matchStart)
                    patternValue = jsUndefined();
                else {
                    patternValue = jsSubstring(globalObject, vm, string, matchStart, matchEnd - matchStart);
                    RETURN_IF_EXCEPTION(scope, nullptr);
                }

                args.append(patternValue);

                if (i && hasNamedCaptures) {
                    const AtomString& groupName = regExp->getCaptureGroupNameForSubpatternId(i);
                    if (!groupName.isEmpty()) {
                        unsigned captureIndex = i;
                        if (hasDuplicateNamedCaptureGroups) [[unlikely]]
                            captureIndex = regExp->subpatternIdForGroupName(groupName, ovector);

                        JSValue captureValue;
                        if (captureIndex == i)
                            captureValue = patternValue;
                        else if (captureIndex > 0) {
                            int captureStart = ovector[captureIndex * 2];
                            int captureEnd = ovector[captureIndex * 2 + 1];
                            if (captureStart < 0 || captureEnd < captureStart)
                                captureValue = jsUndefined();
                            else {
                                captureValue = jsSubstring(globalObject, vm, string, captureStart, captureEnd - captureStart);
                                RETURN_IF_EXCEPTION(scope, nullptr);
                            }
                        } else
                            captureValue = jsUndefined();

                        if (groupsStructure)
                            groups->putDirectOffset(vm, groupOffset++, captureValue);
                        else
                            groups->putDirect(vm, Identifier::fromString(vm, groupName), captureValue);
                    }
                }
            }

            args.append(jsNumber(result.start));
            args.append(string);
            if (hasNamedCaptures)
                args.append(groups);
            if (args.hasOverflowed()) [[unlikely]] {
                throwOutOfMemoryError(globalObject, scope);
                return nullptr;
            }

            JSValue replacement = call(globalObject, replaceValue, callData, jsUndefined(), args);
            RETURN_IF_EXCEPTION(scope, nullptr);

            if (!global && !result.start && result.end == sourceLen && replacement.isString())
                return asString(replacement);

            RefPtr<StringImpl> replacementString = replacement.toWTFString(globalObject);
            RETURN_IF_EXCEPTION(scope, nullptr);
            replacements.append(replacementString);
            RETURN_IF_EXCEPTION(scope, nullptr);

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
        } while (global);
    }

    if (!lastIndex && replacements.isEmpty())
        return string;

    if (static_cast<unsigned>(lastIndex) < sourceLen) {
        if (!sourceRanges.tryConstructAndAppend(lastIndex, sourceLen)) [[unlikely]]
            OUT_OF_MEMORY(globalObject, scope);
    }
    RELEASE_AND_RETURN(scope, jsSpliceSubstringsWithSeparators(globalObject, string, source, sourceRanges.span().data(), sourceRanges.size(), replacements.span().data(), replacements.size()));
}

NEVER_INLINE JSString* replaceUsingRegExpSearch(VM& vm, JSGlobalObject* globalObject, JSString* string, JSValue searchValue, JSValue replaceValue)
{
    JSC_REMOVABLE_DEFINITION(RegExp, static_cast<JSString* (*)(VM&, JSGlobalObject*, JSString*, JSValue, JSValue)>(replaceUsingRegExpSearch));
    auto scope = DECLARE_THROW_SCOPE(vm);

    RefPtr<StringImpl> replacementString;
    auto callData = JSC::getCallDataInline(replaceValue);
    if (callData.type == CallData::Type::None) {
        replacementString = replaceValue.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, nullptr);
    }
#if ENABLE(AOT)
    if (callData.type == CallData::Type::Compiled) {
        JSString* replaced = AOT::tryReplaceByCompiledCode(globalObject, vm, string, uncheckedDowncast<RegExpObject>(searchValue), asObject(replaceValue), callData);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (replaced)
            return replaced;
    }
#endif

    RELEASE_AND_RETURN(scope, replaceUsingRegExpSearch(
        vm, globalObject, string, searchValue, callData, replacementString, replaceValue));
}

// 22.1.3.19 String.prototype.replace ( searchValue, replaceValue )
// https://tc39.es/ecma262/#sec-string.prototype.replace
JSC_DEFINE_HOST_FUNCTION(stringProtoFuncReplace, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "String.prototype.replace requires that |this| not be null or undefined"_s);

    JSValue searchValue = callFrame->argument(0);
    if (searchValue.isObject()) {
        RegExpObject* regExpObject = dynamicDowncast<RegExpObject>(searchValue);
        if (regExpObject && regExpObject->isSymbolReplaceFastAndNonObservable(globalObject)) [[likely]] {
            JSString* string = thisValue.toString(globalObject);
            RETURN_IF_EXCEPTION(scope, { });
            if (regExpObject->isSymbolReplaceFastAndNonObservable(globalObject)) [[likely]]
                RELEASE_AND_RETURN(scope, JSValue::encode(replaceUsingRegExpSearch(vm, globalObject, string, regExpObject, callFrame->argument(1))));
            RELEASE_AND_RETURN(scope, JSValue::encode(regExpReplaceGeneric(globalObject, regExpObject, string, callFrame->argument(1))));
        }

        JSObject* searchObject = asObject(searchValue);
        JSValue replacer = searchObject->get(globalObject, Identifiers::replaceSymbol());
        RETURN_IF_EXCEPTION(scope, { });

        if (!replacer.isUndefinedOrNull()) {
            auto callData = JSC::getCallData(replacer);
            if (callData.type == CallData::Type::None) [[unlikely]]
                return throwVMTypeError(globalObject, scope, "@@replace method is not callable"_s);
            auto args = WTF::toArray<EncodedJSValue>({
                JSValue::encode(thisValue),
                JSValue::encode(callFrame->argument(1)),
            });
            RELEASE_AND_RETURN(scope, JSValue::encode(call(globalObject, replacer, callData, searchValue, ArgList { args.data(), args.size() })));
        }
    }

    JSString* string = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    JSString* searchJSString = searchValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    JSValue replaceValue = callFrame->argument(1);
    if (replaceValue.isString()) {
        JSString* result = tryReplaceOneCharUsingString<DollarCheck::Yes>(globalObject, string, searchJSString, asString(replaceValue));
        RETURN_IF_EXCEPTION(scope, { });
        if (result)
            RELEASE_AND_RETURN(scope, JSValue::encode(result));
    }

    auto thisString = string->value(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    auto searchString = searchJSString->value(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    RELEASE_AND_RETURN(scope, JSValue::encode(replaceUsingStringSearch<StringReplaceMode::Single>(vm, globalObject, string, thisString->get(), searchString->get(), replaceValue)));
}

// 22.1.3.20 String.prototype.replaceAll ( searchValue, replaceValue )
// https://tc39.es/ecma262/#sec-string.prototype.replaceall
JSC_DEFINE_HOST_FUNCTION(stringProtoFuncReplaceAll, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "String.prototype.replaceAll requires |this| not to be null nor undefined"_s);

    JSValue searchValue = callFrame->argument(0);
    if (searchValue.isObject()) {
        RegExpObject* regExpObject = dynamicDowncast<RegExpObject>(searchValue);
        if (regExpObject && regExpObject->isSymbolReplaceFastAndNonObservable(globalObject)) [[likely]] {
            if (!regExpObject->regExp()->global()) [[unlikely]]
                return throwVMTypeError(globalObject, scope, "String.prototype.replaceAll argument must not be a non-global regular expression"_s);
            JSString* string = thisValue.toString(globalObject);
            RETURN_IF_EXCEPTION(scope, { });
            if (regExpObject->isSymbolReplaceFastAndNonObservable(globalObject)) [[likely]]
                RELEASE_AND_RETURN(scope, JSValue::encode(replaceUsingRegExpSearch(vm, globalObject, string, regExpObject, callFrame->argument(1))));
            RELEASE_AND_RETURN(scope, JSValue::encode(regExpReplaceGeneric(globalObject, regExpObject, string, callFrame->argument(1))));
        }

        bool searchValueIsRegExp = isRegExp(vm, globalObject, searchValue);
        RETURN_IF_EXCEPTION(scope, { });

        if (searchValueIsRegExp) {
            JSValue flagsValue = asObject(searchValue)->get(globalObject, Identifiers::flagsAtom());
            RETURN_IF_EXCEPTION(scope, { });

            RefPtr<StringImpl> flags = flagsValue.toWTFString(globalObject);
            RETURN_IF_EXCEPTION(scope, { });
            if (!contains(flags, 'g')) [[unlikely]]
                return throwVMTypeError(globalObject, scope, "String.prototype.replaceAll argument must not be a non-global regular expression"_s);
        }

        JSObject* searchObject = asObject(searchValue);
        JSValue replacer = searchObject->get(globalObject, Identifiers::replaceSymbol());
        RETURN_IF_EXCEPTION(scope, { });

        if (!replacer.isUndefinedOrNull()) {
            auto callData = JSC::getCallData(replacer);
            if (callData.type == CallData::Type::None) [[unlikely]]
                return throwVMTypeError(globalObject, scope, "@@replace method is not callable"_s);
            auto args = WTF::toArray<EncodedJSValue>({
                JSValue::encode(thisValue),
                JSValue::encode(callFrame->argument(1)),
            });
            RELEASE_AND_RETURN(scope, JSValue::encode(call(globalObject, replacer, callData, searchValue, ArgList { args.data(), args.size() })));
        }
    }

    JSString* string = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    auto thisString = string->value(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    JSString* searchJSString = searchValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    auto searchString = searchJSString->value(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    RELEASE_AND_RETURN(scope, JSValue::encode(replaceUsingStringSearch<StringReplaceMode::Global>(vm, globalObject, string, thisString->get(), searchString->get(), callFrame->argument(1))));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncToString, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    // Also used for valueOf.

    if (thisValue.isString()) {
        Integrity::auditStructureID(thisValue.asCell()->structureID());
        return JSValue::encode(thisValue);
    }

    auto* stringObject = dynamicDowncast<StringObject>(thisValue);
    if (!stringObject)
        return throwVMTypeError(globalObject, scope);

    Integrity::auditStructureID(stringObject->structureID());
    return JSValue::encode(stringObject->internalValue());
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncCharAt, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope);
    auto* thisString = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    auto view = thisString->view(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    JSValue a0 = callFrame->argument(0);
    if (a0.isUInt32()) {
        uint32_t i = a0.asUInt32();
        if (i < view->length())
            return JSValue::encode(jsSingleCharacterString(vm, view[i]));
        return JSValue::encode(jsEmptyString(vm));
    }
    double dpos = a0.toIntegerOrInfinity(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    if (dpos >= 0 && dpos < view->length())
        return JSValue::encode(jsSingleCharacterString(vm, view[static_cast<unsigned>(dpos)]));
    return JSValue::encode(jsEmptyString(vm));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncCharCodeAt, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope);
    auto* thisString = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    auto view = thisString->view(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    JSValue a0 = callFrame->argument(0);
    if (a0.isUInt32()) {
        uint32_t i = a0.asUInt32();
        if (i < view->length())
            return JSValue::encode(jsNumber(view[i]));
        return JSValue::encode(jsNaN());
    }
    double dpos = a0.toIntegerOrInfinity(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    if (dpos >= 0 && dpos < view->length())
        return JSValue::encode(jsNumber(view[static_cast<int>(dpos)]));
    return JSValue::encode(jsNaN());
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncCodePointAt, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope);

    RefPtr<StringImpl> string = thisValue.toWTFString(globalObject); // Intentionally resolving as codePointAt requires resolved strings in the higher tiers.
    RETURN_IF_EXCEPTION(scope, encodedJSValue());
    unsigned length = WTF::length(string);

    JSValue argument0 = callFrame->argument(0);
    if (argument0.isUInt32()) {
        unsigned position = argument0.asUInt32();
        if (position < length)
            return JSValue::encode(jsNumber(codePointAt(string, position, length)));
        return JSValue::encode(jsUndefined());
    }

    RETURN_IF_EXCEPTION(scope, encodedJSValue());

    double doublePosition = argument0.toIntegerOrInfinity(globalObject);
    RETURN_IF_EXCEPTION(scope, encodedJSValue());
    if (doublePosition >= 0 && doublePosition < length)
        return JSValue::encode(jsNumber(codePointAt(string, static_cast<unsigned>(doublePosition), length)));
    return JSValue::encode(jsUndefined());
}

static EncodedJSValue stringIndexOfImpl(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope);

    JSValue a0 = callFrame->argument(0);
    JSValue a1 = callFrame->argument(1);

    JSString* thisJSString = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, encodedJSValue());
    JSString* otherJSString = a0.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, encodedJSValue());

    unsigned pos = 0;
    if (!a1.isUndefined()) {
        int len = thisJSString->length();
        RELEASE_ASSERT(len >= 0);
        if (a1.isUInt32())
            pos = std::min<uint32_t>(a1.asUInt32(), len);
        else {
            double dpos = a1.toIntegerOrInfinity(globalObject);
            RETURN_IF_EXCEPTION(scope, encodedJSValue());
            if (dpos < 0)
                dpos = 0;
            else if (dpos > len)
                dpos = len;
            pos = static_cast<unsigned>(dpos);
        }
    }

    if (thisJSString->length() < otherJSString->length() + pos)
        return JSValue::encode(jsNumber(-1));

    if (otherJSString->length() == 1 && thisJSString->isRope() && thisJSString->length() >= JSString::minLengthForRopeWalk) {
        auto otherView = otherJSString->view(globalObject);
        RETURN_IF_EXCEPTION(scope, encodedJSValue());
        if (auto result = thisJSString->tryFindOneChar(globalObject, otherView[0], pos)) {
            if (*result != notFound)
                return JSValue::encode(jsNumber(*result));
            return JSValue::encode(jsNumber(-1));
        }
        // nullopt: bail out, fall through to resolve. pos is advanced past the searched range.
    }

    auto thisView = thisJSString->view(globalObject);
    RETURN_IF_EXCEPTION(scope, encodedJSValue());
    auto otherView = otherJSString->view(globalObject);
    RETURN_IF_EXCEPTION(scope, encodedJSValue());
    size_t result = thisView->find(vm.adaptiveStringSearcherTables(), otherView, pos);
    if (result == notFound)
        return JSValue::encode(jsNumber(-1));
    return JSValue::encode(jsNumber(result));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncIndexOf, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    return stringIndexOfImpl(globalObject, callFrame);
}

JSC_DEFINE_HOST_FUNCTION(builtinStringIndexOfInternal, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    ASSERT(callFrame->thisValue().isString());
    ASSERT(callFrame->argument(0).isString());
    ASSERT(callFrame->argument(1).isNumber() || callFrame->argument(1).isUndefined());
    return stringIndexOfImpl(globalObject, callFrame);
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncLastIndexOf, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    // https://tc39.es/ecma262/#sec-string.prototype.lastindexof

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    // 1. Let thisValue be the this value.
    // 2. Perform ? RequireObjectCoercible(thisValue).
    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope);

    JSValue a0 = callFrame->argument(0);
    JSValue a1 = callFrame->argument(1);

    // 3. Let str be ? ToString(thisValue).
    JSString* thisJSString = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    // 4. Let searchStr be ? ToString(searchString).
    JSString* otherJSString = a0.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    // 5. Let numPos be ? ToNumber(position).
    // 6. Assert: If position is undefined, then numPos is NaN.
    // 7. If numPos is NaN, let pos be +∞; else let pos be ! ToIntegerOrInfinity(numPos).
    // 8. Let len be the length of str.
    // 9. Let searchLen be the length of searchStr.
    // 10. If len < searchLen, return -1.
    // 11. Let start be the result of clamping pos between 0 and len - searchLen.
    double numPos = a1.toIntegerPreserveNaN(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    unsigned len = thisJSString->length();
    unsigned otherLen = otherJSString->length();
    if (len < otherLen)
        return JSValue::encode(jsNumber(-1));

    unsigned maxStart = len - otherLen;
    unsigned startPosition;
    if (numPos < 0)
        startPosition = 0;
    else if (!(numPos <= maxStart)) // true for NaN
        startPosition = maxStart;
    else
        startPosition = static_cast<unsigned>(numPos);

    auto otherView = otherJSString->view(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    // Now, startPosition is in [0, maxStart(len - otherLen)].
    if (otherLen == 1) {
        char16_t character = otherView[0];
        if (thisJSString->isRope() && len >= JSString::minLengthForRopeWalk) {
            if (auto result = thisJSString->tryFindLastOneChar(globalObject, character, startPosition)) {
                if (*result != notFound)
                    return JSValue::encode(jsNumber(*result));
                return JSValue::encode(jsNumber(-1));
            }
            // nullopt: bail out, fall through to resolve. startPosition has been narrowed.
        }

        auto thisView = thisJSString->view(globalObject);
        RETURN_IF_EXCEPTION(scope, { });

        size_t result = thisView->reverseFind(character, startPosition);
        if (result == notFound)
            return JSValue::encode(jsNumber(-1));
        return JSValue::encode(jsNumber(result));
    }

    auto thisView = thisJSString->view(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    size_t result;
    if (!startPosition)
        result = thisView->startsWith(otherView) ? 0 : notFound;
    else
        result = thisView->reverseFind(otherView, startPosition);
    if (result == notFound)
        return JSValue::encode(jsNumber(-1));
    return JSValue::encode(jsNumber(result));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncSlice, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope);
    JSString* string = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, encodedJSValue());

    JSValue a0 = callFrame->argument(0);
    JSValue a1 = callFrame->argument(1);

    int length = string->length();
    RELEASE_ASSERT(length >= 0);

    // The arg processing is very much like ArrayProtoFunc::Slice
    double start = a0.toIntegerOrInfinity(globalObject);
    RETURN_IF_EXCEPTION(scope, encodedJSValue());
    double end = a1.isUndefined() ? length : a1.toIntegerOrInfinity(globalObject);
    RETURN_IF_EXCEPTION(scope, encodedJSValue());
    RELEASE_AND_RETURN(scope, JSValue::encode(stringSlice<double>(globalObject, vm, string, length, start, end)));
}

// Return true in case of early return (resultLength got to limitLength, or there is no more room).
template<typename CharacterType, typename Indice>
static ALWAYS_INLINE bool splitStringByOneCharacterImpl(Indice& result, StringImpl* string, char16_t separatorCharacter, unsigned limitLength, bool& hasOverflowed)
{
    // 12. Let q = p.
    size_t matchPosition;
    size_t position = 0;
    // 13. Repeat, while q != s
    //   a. Call SplitMatch(S, q, R) and let z be its MatchResult result.
    //   b. If z is failure, then let q = q+1.
    //   c. Else, z is not failure
    while ((matchPosition = WTF::find(string->span<CharacterType>(), separatorCharacter, position)) != notFound) {
        // 1. Let T be a String value equal to the substring of S consisting of the characters at positions p (inclusive)
        //    through q (exclusive).
        // 2. Call the [[DefineOwnProperty]] internal method of A with arguments ToString(lengthA),
        //    Property Descriptor {[[Value]]: T, [[Writable]]: true, [[Enumerable]]: true, [[Configurable]]: true}, and false.
        if (!result.tryAppend(matchPosition)) [[unlikely]] {
            hasOverflowed = true;
            return true;
        }
        // 3. Increment lengthA by 1.
        // 4. If lengthA == lim, return A.
        if (result.size() == limitLength)
            return true;

        // 5. Let p = e.
        // 8. Let q = p.
        position = matchPosition + 1;
    }
    return false;
}

JSCell* stringSplitFast(JSGlobalObject* globalObject, JSString* thisString, JSString* separatorString, unsigned limit)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto input = thisString->value(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    ASSERT(*input);

    auto separator = separatorString->value(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    unsigned separatorLength = length(separator->get());

    // 10. If lim == 0, return A.
    if (!limit)
        RELEASE_AND_RETURN(scope, constructEmptyArray(globalObject, nullptr));

    if (limit == 0xFFFFFFFFu && !globalObject->isHavingABadTime()) [[likely]] {
        auto* cache = vm.stringSplitCache();
        if (auto* immutableButterfly = cache ? cache->getForString(input->get(), separator->get()) : nullptr) {
            Structure* arrayStructure = globalObject->originalArrayStructureForIndexingType(CopyOnWriteArrayWithContiguous);
            return JSArray::createWithButterfly(vm, nullptr, arrayStructure, immutableButterfly->toButterfly());
        }
    }

    auto& result = vm.stringSplitIndice;
    result.shrink(0);
    constexpr unsigned atomStringsArrayLimit = 100;
    const bool subjectCanBeKey = input.data->isAtomOrInImage();

    bool hasOverflowed = false;
    auto cacheAndCreateArray = [&]() -> JSArray* {
        if (hasOverflowed) [[unlikely]] {
            result.clear();
            throwOutOfMemoryError(globalObject, scope);
            return { };
        }
        if (result.isEmpty())
            return constructEmptyArray(globalObject, nullptr);

        unsigned resultSize = result.size();
        if (limit == 0xFFFFFFFFu && !globalObject->isHavingABadTime() && resultSize < MIN_SPARSE_ARRAY_INDEX) [[likely]] {
            const bool isWorthCaching = subjectCanBeKey && StringSplitCache::isWorthCaching(*input->get());
            bool makeAtomStringsArray = isWorthCaching && (input.data->isAtom() || StringSplitCache::canBeKey(separator->get())) && resultSize < atomStringsArrayLimit;
            Structure* cellButterflyStructure = makeAtomStringsArray ? vm.cellButterflyOnlyAtomStringsStructure.get() : vm.cellButterflyStructure(CopyOnWriteArrayWithContiguous);

            auto* newButterfly = JSCellButterfly::tryCreate(vm, cellButterflyStructure, resultSize);
            if (!newButterfly) [[unlikely]] {
                throwOutOfMemoryError(globalObject, scope);
                return { };
            }

            unsigned start = 0;
            auto view = thisString->view(globalObject);
            RETURN_IF_EXCEPTION(scope, { });

            bool encounteredNonAtoms = false;
            for (unsigned i = 0; i < resultSize; ++i) {
                unsigned end = result[i];
                JSString* string = nullptr;
                const bool isPotentiallyIdentifier = start < end && isASCIIIdentifierStart(view->codeUnitAt(start));
                if (makeAtomStringsArray && isPotentiallyIdentifier) {
                    // A subject in an image can be a key of the cache without being an atom: that one is atomized like any other piece.
                    if (!start && end == view->length() && input.data->isAtom()) {
                        // The whole subject, which already holds an atom.
                        if (!thisString->isDefinitelyAtom()) [[unlikely]]
                            thisString->markAsAtom();
                        string = vm.atomStringToJSStringMap.ensureValue(input->get(), [&] {
                            return thisString;
                        });
                    } else {
                        auto subView = view->substring(start, end - start);
                        auto identifier = subView.is8Bit() ? Identifier::fromString(vm, subView.span8()) : Identifier::fromString(vm, subView.span16());

                        DeferGC defer(vm);
                        string = vm.atomStringToJSStringMap.ensureValue(identifier.impl(), [&] {
                            return jsString(vm, identifier.string().impl());
                        });
                    }
                } else {
                    string = jsSubstringOfResolved(vm, thisString, start, end - start);
                    encounteredNonAtoms = true;
                }
                newButterfly->setIndex(vm, i, string);
                start = end + separatorLength;
            }
            if (makeAtomStringsArray && encounteredNonAtoms) {
                Structure* replacementStructure = vm.cellButterflyStructure(CopyOnWriteArrayWithContiguous);
                newButterfly->setStructure(vm, replacementStructure);
            }
            if (isWorthCaching)
                vm.ensureStringSplitCache().setForString(input->get(), separator->get(), newButterfly);
            Structure* arrayStructure = globalObject->originalArrayStructureForIndexingType(CopyOnWriteArrayWithContiguous);
            return JSArray::createWithButterfly(vm, nullptr, arrayStructure, newButterfly->toButterfly());
        }

        auto* array = constructEmptyArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), resultSize);
        RETURN_IF_EXCEPTION(scope, { });
        unsigned start = 0;
        for (unsigned i = 0; i < resultSize; ++i) {
            unsigned end = result[i];
            auto* string = jsSubstringOfResolved(vm, thisString, start, end - start);
            array->putDirectIndex(globalObject, i, string);
            RETURN_IF_EXCEPTION(scope, { });
            start = end + separatorLength;
        }
        return array;
    };

    // 12. If s == 0, then
    if (isEmpty(input)) {
        // a. Let z be SplitMatch(S, 0, R) where S is input, R is separator.
        // b. If z is not false, return A.
        // c. Call CreateDataProperty(A, "0", S).
        // d. Return A.
        scope.release();
        if (!isEmpty(separator->get()))
            result.append(length(input));
        return cacheAndCreateArray();
    }

    // Optimized case for splitting on the empty string.
    if (!separatorLength) {
        unsigned resultSize = std::min(limit, length(input));
        // Zero limt/input length handled in steps 9/11 respectively, above.
        ASSERT(resultSize);

        if (limit == 0xFFFFFFFFu && !globalObject->isHavingABadTime() && resultSize < MIN_SPARSE_ARRAY_INDEX) [[likely]] {
            bool makeAtomStringsArray = subjectCanBeKey && input.data->isAtom() && resultSize < atomStringsArrayLimit;
            Structure* cellButterflyStructure = makeAtomStringsArray ? vm.cellButterflyOnlyAtomStringsStructure.get() : vm.cellButterflyStructure(CopyOnWriteArrayWithContiguous);

            auto* newButterfly = JSCellButterfly::tryCreate(vm, cellButterflyStructure, resultSize);
            if (!newButterfly) [[unlikely]] {
                throwOutOfMemoryError(globalObject, scope);
                return { };
            }

            for (unsigned i = 0; i < resultSize; ++i) {
                char16_t character = input[i];
                auto* string = jsSingleCharacterString(vm, character);
                if (makeAtomStringsArray && character > maxSingleCharacterString) [[unlikely]] {
                    auto atom = string->toAtomString(globalObject);
                    RETURN_IF_EXCEPTION(scope, { });
                    DeferGC defer(vm);
                    string = vm.atomStringToJSStringMap.ensureValue(atom.data, [&] {
                        return string;
                    });
                    ASSERT(string->tryGetValueImpl() == atom.data);
                }
                newButterfly->setIndex(vm, i, string);
            }
            if (subjectCanBeKey && StringSplitCache::isWorthCaching(*input->get()))
                vm.ensureStringSplitCache().setForString(input->get(), separator->get(), newButterfly);
            Structure* arrayStructure = globalObject->originalArrayStructureForIndexingType(CopyOnWriteArrayWithContiguous);
            return JSArray::createWithButterfly(vm, nullptr, arrayStructure, newButterfly->toButterfly());
        }

        auto* array = constructEmptyArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), resultSize);
        RETURN_IF_EXCEPTION(scope, { });
        for (unsigned i = 0; i < resultSize; ++i) {
            array->putDirectIndex(globalObject, i, jsSingleCharacterString(vm, input[i]));
            RETURN_IF_EXCEPTION(scope, { });
        }
        return array;
    }

    // 3 cases:
    // -separator length == 1, 8 bits
    // -separator length == 1, 16 bits
    // -separator length > 1
    StringImpl* stringImpl = input->get();
    StringImpl* separatorImpl = separator->get();

    if (separatorLength == 1) {
        char16_t separatorCharacter = separatorImpl->at(0);
        if (stringImpl->is8Bit()) {
            if (splitStringByOneCharacterImpl<Latin1Character>(result, stringImpl, separatorCharacter, limit, hasOverflowed))
                RELEASE_AND_RETURN(scope, cacheAndCreateArray());
        } else {
            if (splitStringByOneCharacterImpl<char16_t>(result, stringImpl, separatorCharacter, limit, hasOverflowed))
                RELEASE_AND_RETURN(scope, cacheAndCreateArray());
        }
    } else {
        // 13. Let q = p.
        size_t matchPosition;
        // 14. Repeat, while q != s
        //   a. let e be SplitMatch(S, q, R).
        //   b. If e is failure, then let q = q+1.
        //   c. Else, e is an integer index <= s.
        size_t position = 0;
        while ((matchPosition = StringView(stringImpl).find(vm.adaptiveStringSearcherTables(), StringView(separatorImpl), position)) != notFound) {
            // 1. Let T be a String value equal to the substring of S consisting of the characters at positions p (inclusive)
            //    through q (exclusive).
            // 2. Call CreateDataProperty(A, ToString(lengthA), T).
            hasOverflowed = !result.tryAppend(matchPosition);
            // 3. Increment lengthA by 1.
            // 4. If lengthA == lim, return A.
            if (hasOverflowed || result.size() == limit)
                RELEASE_AND_RETURN(scope, cacheAndCreateArray());

            // 5. Let p = e.
            // 6. Let q = p.
            position = matchPosition + separatorLength;
        }
    }

    // 15. Let T be a String value equal to the substring of S consisting of the characters at positions p (inclusive)
    //     through s (exclusive).
    // 16. Call CreateDataProperty(A, ToString(lengthA), T).
    hasOverflowed = !result.tryAppend(length(input));
    RELEASE_AND_RETURN(scope, cacheAndCreateArray());
}

// ES 22.1.3.21 String.prototype.split(separator, limit)
JSC_DEFINE_HOST_FUNCTION(stringProtoFuncSplit, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    // 1. Let O be ? RequireObjectCoercible(this value).
    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "String.prototype.split requires that |this| not be null or undefined"_s);

    JSValue separatorValue = callFrame->argument(0);
    JSValue limitValue = callFrame->argument(1);

    // 2. If separator is neither undefined nor null, defer to its @@split method
    //    (if any). For primordial RegExp separators we skip the property lookup
    //    and the JS regExpPrototypeSplit body and call the C++ split engine
    //    directly — this beats the JS-builtin path on the steady state.
    if (separatorValue.isObject()) {
        JSObject* separatorObject = asObject(separatorValue);
        if (auto* regExpObject = dynamicDowncast<RegExpObject>(separatorObject); regExpObject && regExpObject->isSymbolSplitFastAndNonObservable(globalObject) && thisValue.isString() && (limitValue.isUndefined() || limitValue.isNumber())) {
            unsigned limit = 0xFFFFFFFFu;
            if (!limitValue.isUndefined()) {
                limit = limitValue.toUInt32(globalObject);
                RETURN_IF_EXCEPTION(scope, { });
            }
            RELEASE_AND_RETURN(scope, JSValue::encode(regExpSplitFast(globalObject, regExpObject, asString(thisValue), limit)));
        }

        JSValue splitter = separatorObject->get(globalObject, Identifiers::splitSymbol());
        RETURN_IF_EXCEPTION(scope, { });

        if (!splitter.isUndefinedOrNull()) {
            auto callData = JSC::getCallData(splitter);
            if (callData.type == CallData::Type::None) [[unlikely]]
                return throwVMTypeError(globalObject, scope, "@@split method is not callable"_s);
            auto args = WTF::toArray<EncodedJSValue>({
                JSValue::encode(thisValue),
                JSValue::encode(limitValue),
            });
            JSValue result = call(globalObject, splitter, callData, separatorValue, ArgList { args.data(), args.size() });
            RETURN_IF_EXCEPTION(scope, { });
            return JSValue::encode(result);
        }
    }

    // 3. Let S be ToString(O).
    JSString* thisString = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    unsigned limit = 0xFFFFFFFFu;
    if (!limitValue.isUndefined()) {
        limit = limitValue.toUInt32(globalObject);
        RETURN_IF_EXCEPTION(scope, { });
    }

    // 11. If separator is undefined, then return [thisString].
    if (separatorValue.isUndefined()) {
        if (!limit)
            RELEASE_AND_RETURN(scope, JSValue::encode(constructEmptyArray(globalObject, nullptr)));
        auto input = thisString->value(globalObject);
        RETURN_IF_EXCEPTION(scope, { });
        auto args = WTF::toArray<EncodedJSValue>({
            JSValue::encode(jsStringWithReuse(globalObject, thisString, input->get()))
        });
        RETURN_IF_EXCEPTION(scope, { });
        RELEASE_AND_RETURN(scope, JSValue::encode(constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), ArgList { args.data(), args.size() })));
    }

    // 9. ... R = ToString(separator).
    JSString* separatorString = separatorValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    RELEASE_AND_RETURN(scope, JSValue::encode(stringSplitFast(globalObject, thisString, separatorString, limit)));
}

static void throwNotAFunctionError(JSGlobalObject* globalObject, ThrowScope& scope, JSValue value)
{
    auto message = constructErrorMessage(globalObject, value, "is not a function"_s);
    RETURN_IF_EXCEPTION(scope, void());
    if (!message) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return;
    }
    throwTypeError(globalObject, scope, message);
}

JSValue stringMatchSlow(JSGlobalObject* globalObject, JSString* thisString, JSValue regexpValue)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* regExpObject = regExpCreate(globalObject, JSValue(), regexpValue, jsUndefined());
    RETURN_IF_EXCEPTION(scope, { });

    if (regExpObject->isSymbolMatchFastAndNonObservable(globalObject)) [[likely]]
        RELEASE_AND_RETURN(scope, regExpMatchFast(globalObject, regExpObject, thisString));

    JSValue matcher = regExpObject->get(globalObject, Identifiers::matchSymbol());
    RETURN_IF_EXCEPTION(scope, { });
    auto callData = JSC::getCallData(matcher);
    if (callData.type == CallData::Type::None) [[unlikely]] {
        throwNotAFunctionError(globalObject, scope, matcher);
        return { };
    }
    auto args = WTF::toArray<EncodedJSValue>({
        JSValue::encode(thisString),
    });
    RELEASE_AND_RETURN(scope, call(globalObject, matcher, callData, regExpObject, ArgList { args.data(), args.size() }));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncMatch, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "String.prototype.match requires that |this| not be null or undefined"_s);

    JSValue regexpValue = callFrame->argument(0);

    if (regexpValue.isObject()) {
        if (auto* regExpObject = dynamicDowncast<RegExpObject>(regexpValue); regExpObject && regExpObject->isSymbolMatchFastAndNonObservable(globalObject)) [[likely]] {
            JSString* thisString = thisValue.toString(globalObject);
            RETURN_IF_EXCEPTION(scope, { });
            if (regExpObject->isSymbolMatchFastAndNonObservable(globalObject)) [[likely]]
                RELEASE_AND_RETURN(scope, JSValue::encode(regExpMatchFast(globalObject, regExpObject, thisString)));
            JSValue matcher = globalObject->linkTimeConstant(LinkTimeConstant::regExpPrototypeSymbolMatch);
            auto callData = JSC::getCallData(matcher);
            ASSERT(callData.type != CallData::Type::None);
            auto args = WTF::toArray<EncodedJSValue>({
                JSValue::encode(thisString),
            });
            RELEASE_AND_RETURN(scope, JSValue::encode(call(globalObject, matcher, callData, regExpObject, ArgList { args.data(), args.size() })));
        }

        JSValue matcher = asObject(regexpValue)->get(globalObject, Identifiers::matchSymbol());
        RETURN_IF_EXCEPTION(scope, { });

        if (!matcher.isUndefinedOrNull()) {
            auto callData = JSC::getCallData(matcher);
            if (callData.type == CallData::Type::None) [[unlikely]] {
                throwNotAFunctionError(globalObject, scope, matcher);
                return { };
            }
            auto args = WTF::toArray<EncodedJSValue>({
                JSValue::encode(thisValue),
            });
            RELEASE_AND_RETURN(scope, JSValue::encode(call(globalObject, matcher, callData, regexpValue, ArgList { args.data(), args.size() })));
        }
    }

    JSString* thisString = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    RELEASE_AND_RETURN(scope, JSValue::encode(stringMatchSlow(globalObject, thisString, regexpValue)));
}

JSValue stringSearchSlow(JSGlobalObject* globalObject, JSString* thisString, JSValue regexpValue)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSObject* createdRegExp = regExpCreate(globalObject, JSValue(), regexpValue, jsUndefined());
    RETURN_IF_EXCEPTION(scope, { });

    if (auto* regExpObject = dynamicDowncast<RegExpObject>(createdRegExp); regExpObject && regExpObject->isSymbolSearchFastAndNonObservable(globalObject)) [[likely]]
        RELEASE_AND_RETURN(scope, regExpSearchFast(globalObject, regExpObject, thisString));

    JSValue searcher = createdRegExp->get(globalObject, Identifiers::searchSymbol());
    RETURN_IF_EXCEPTION(scope, { });
    auto callData = JSC::getCallData(searcher);
    if (callData.type == CallData::Type::None) [[unlikely]] {
        throwNotAFunctionError(globalObject, scope, searcher);
        return { };
    }
    auto args = WTF::toArray<EncodedJSValue>({
        JSValue::encode(thisString),
    });
    RELEASE_AND_RETURN(scope, call(globalObject, searcher, callData, createdRegExp, ArgList { args.data(), args.size() }));
}

// https://tc39.es/ecma262/#sec-string.prototype.matchall
// Spec steps 3-5: ToString(O) has already been performed; coerce regexpValue to a pattern,
// RegExpCreate it with the "g" flag, and invoke @@matchAll on the result.
JSValue stringMatchAllSlow(JSGlobalObject* globalObject, JSString* thisString, JSValue regexpValue)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    String pattern;
    if (!regexpValue.isUndefined()) {
        pattern = regexpValue.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, { });
    } else
        pattern = emptyString();

    auto* regExpObject = regExpCreate(globalObject, JSValue(), pattern, OptionSet<Yarr::Flags> { Yarr::Flags::Global });
    RETURN_IF_EXCEPTION(scope, { });

    if (regExpObject->isSymbolMatchAllFastAndNonObservable(globalObject)) [[likely]] {
        RegExp* regExp = regExpObject->regExp();
        ASSERT(regExp->global());
        bool fullUnicode = regExp->eitherUnicode();

        Structure* structure = globalObject->regExpStructure();
        RegExpObject* matcher = RegExpObject::create(vm, structure, regExp);
        matcher->setLastIndex(globalObject, 0);
        RETURN_IF_EXCEPTION(scope, { });

        auto* iterator = JSRegExpStringIterator::createWithInitialValues(vm, globalObject->regExpStringIteratorStructure());
        iterator->setRegExp(vm, matcher);
        iterator->setString(vm, thisString);
        iterator->setFlags(true, fullUnicode);
        return iterator;
    }

    JSValue matchAllMethod = regExpObject->get(globalObject, Identifiers::matchAllSymbol());
    RETURN_IF_EXCEPTION(scope, { });
    auto callData = JSC::getCallData(matchAllMethod);
    if (callData.type == CallData::Type::None) [[unlikely]] {
        throwNotAFunctionError(globalObject, scope, matchAllMethod);
        return { };
    }
    auto args = WTF::toArray<EncodedJSValue>({
        JSValue::encode(thisString),
    });
    RELEASE_AND_RETURN(scope, call(globalObject, matchAllMethod, callData, regExpObject, ArgList { args.data(), args.size() }));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncSearch, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "String.prototype.search requires that |this| not be null or undefined"_s);

    JSValue regexpValue = callFrame->argument(0);

    if (regexpValue.isObject()) {
        if (auto* regExpObject = dynamicDowncast<RegExpObject>(regexpValue); regExpObject && regExpObject->isSymbolSearchFastAndNonObservable(globalObject)) [[likely]] {
            JSString* thisString = thisValue.toString(globalObject);
            RETURN_IF_EXCEPTION(scope, { });
            if (regExpObject->isSymbolSearchFastAndNonObservable(globalObject)) [[likely]]
                RELEASE_AND_RETURN(scope, JSValue::encode(regExpSearchFast(globalObject, regExpObject, thisString)));
            // ToString(this) may have run user code that invalidated the fast path. The searcher
            // observed by GetMethod was still the primordial RegExp.prototype[@@search], so
            // continue with its generic implementation.
            RELEASE_AND_RETURN(scope, JSValue::encode(regExpSearchGeneric(globalObject, regExpObject, thisString)));
        }

        JSValue searcher = asObject(regexpValue)->get(globalObject, Identifiers::searchSymbol());
        RETURN_IF_EXCEPTION(scope, { });

        if (!searcher.isUndefinedOrNull()) {
            auto callData = JSC::getCallData(searcher);
            if (callData.type == CallData::Type::None) [[unlikely]] {
                throwNotAFunctionError(globalObject, scope, searcher);
                return { };
            }
            auto args = WTF::toArray<EncodedJSValue>({
                JSValue::encode(thisValue),
            });
            RELEASE_AND_RETURN(scope, JSValue::encode(call(globalObject, searcher, callData, regexpValue, ArgList { args.data(), args.size() })));
        }
    }

    JSString* thisString = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    RELEASE_AND_RETURN(scope, JSValue::encode(stringSearchSlow(globalObject, thisString, regexpValue)));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncMatchAll, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "String.prototype.matchAll requires |this| not to be null nor undefined"_s);

    JSValue regexpValue = callFrame->argument(0);

    if (regexpValue.isObject()) {
        if (auto* regExpObject = dynamicDowncast<RegExpObject>(regexpValue); regExpObject && regExpObject->isSymbolMatchAllFastAndNonObservable(globalObject)) [[likely]] {
            if (!regExpObject->regExp()->global()) [[unlikely]]
                return throwVMTypeError(globalObject, scope, "String.prototype.matchAll argument must not be a non-global regular expression"_s);

            JSString* thisString = thisValue.toString(globalObject);
            RETURN_IF_EXCEPTION(scope, { });
            if (regExpObject->isSymbolMatchAllFastAndNonObservable(globalObject)) [[likely]] {
                RegExp* regExp = regExpObject->regExp();
                bool global = regExp->global(); // This means that we may end up having a case that global = false if toString user function recompiles RegExp without "g" flag.
                bool fullUnicode = regExp->eitherUnicode();

                uint64_t lastIndex = regExpObject->getLastIndex().toLength(globalObject);
                RETURN_IF_EXCEPTION(scope, { });

                Structure* structure = globalObject->regExpStructure();
                RegExpObject* matcher = RegExpObject::create(vm, structure, regExp);
                matcher->setLastIndex(globalObject, lastIndex);
                RETURN_IF_EXCEPTION(scope, { });

                auto* iterator = JSRegExpStringIterator::createWithInitialValues(vm, globalObject->regExpStringIteratorStructure());
                iterator->setRegExp(vm, matcher);
                iterator->setString(vm, thisString);
                iterator->setFlags(global, fullUnicode);
                return JSValue::encode(iterator);
            }

            JSValue matcher = globalObject->linkTimeConstant(LinkTimeConstant::regExpPrototypeSymbolMatchAll);
            auto callData = JSC::getCallData(matcher);
            ASSERT(callData.type != CallData::Type::None);
            auto args = WTF::toArray<EncodedJSValue>({
                JSValue::encode(thisString),
            });
            RELEASE_AND_RETURN(scope, JSValue::encode(call(globalObject, matcher, callData, regExpObject, ArgList { args.data(), args.size() })));
        }

        bool isArgRegExp = isRegExp(vm, globalObject, regexpValue);
        RETURN_IF_EXCEPTION(scope, { });
        if (isArgRegExp) {
            JSValue flagsValue = asObject(regexpValue)->get(globalObject, Identifiers::flagsAtom());
            RETURN_IF_EXCEPTION(scope, { });
            RefPtr<StringImpl> flags = flagsValue.toWTFString(globalObject);
            RETURN_IF_EXCEPTION(scope, { });
            if (!contains(flags, 'g')) [[unlikely]]
                return throwVMTypeError(globalObject, scope, "String.prototype.matchAll argument must not be a non-global regular expression"_s);
        }

        JSValue matcher = asObject(regexpValue)->get(globalObject, Identifiers::matchAllSymbol());
        RETURN_IF_EXCEPTION(scope, { });

        if (!matcher.isUndefinedOrNull()) {
            auto callData = JSC::getCallData(matcher);
            if (callData.type == CallData::Type::None) [[unlikely]] {
                throwNotAFunctionError(globalObject, scope, matcher);
                return { };
            }
            auto args = WTF::toArray<EncodedJSValue>({
                JSValue::encode(thisValue),
            });
            RELEASE_AND_RETURN(scope, JSValue::encode(call(globalObject, matcher, callData, regexpValue, ArgList { args.data(), args.size() })));
        }
    }

    JSString* thisString = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    RELEASE_AND_RETURN(scope, JSValue::encode(stringMatchAllSlow(globalObject, thisString, regexpValue)));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncSubstr, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope);
    unsigned len;
    JSString* jsString = nullptr;
    RefPtr<StringImpl> uString;
    if (thisValue.isString()) {
        jsString = asString(thisValue);
        len = jsString->length();
    } else {
        uString = thisValue.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, encodedJSValue());
        len = WTF::length(uString);
    }

    JSValue a0 = callFrame->argument(0);
    JSValue a1 = callFrame->argument(1);

    double start = a0.toIntegerOrInfinity(globalObject);
    RETURN_IF_EXCEPTION(scope, encodedJSValue());
    double length = a1.isUndefined() ? len : a1.toIntegerOrInfinity(globalObject);
    RETURN_IF_EXCEPTION(scope, encodedJSValue());
    if (start >= len || length <= 0)
        return JSValue::encode(jsEmptyString(vm));
    if (start < 0) {
        start += len;
        if (start < 0)
            start = 0;
    }
    if (start + length > len)
        length = len - start;
    unsigned substringStart = static_cast<unsigned>(start);
    unsigned substringLength = static_cast<unsigned>(length);
    scope.release();
    if (jsString)
        return JSValue::encode(jsSubstring(globalObject, jsString, substringStart, substringLength));
    return JSValue::encode(jsSubstring(vm, uString, substringStart, substringLength));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncSubstring, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope);

    JSString* jsString = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    JSValue a0 = callFrame->argument(0);
    JSValue a1 = callFrame->argument(1);

    if (a0.isInt32() && (a1.isUndefined() || a1.isInt32())) [[likely]]
        RELEASE_AND_RETURN(scope, JSValue::encode(stringSubstring(globalObject, jsString, a0.asInt32(), a1.isUndefined() ? std::nullopt : std::optional<int32_t>(a1.asInt32()))));

    int len = jsString->length();
    RELEASE_ASSERT(len >= 0);

    double startDouble = a0.toIntegerOrInfinity(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    unsigned start = std::clamp<double>(startDouble, 0.0, len);
    unsigned end;
    if (a1.isUndefined())
        end = len;
    else {
        double endDouble = a1.toIntegerOrInfinity(globalObject);
        RETURN_IF_EXCEPTION(scope, { });
        end = std::clamp<double>(endDouble, 0.0, len);
    }
    auto [substringStart, substringEnd] = std::minmax(start, end);
    unsigned substringLength = substringEnd - substringStart;
    RELEASE_AND_RETURN(scope, JSValue::encode(jsSubstring(globalObject, jsString, substringStart, substringLength)));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncToLowerCase, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope);

    JSString* sVal = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    if (sVal->isSubstring()) {
        auto view = sVal->view(globalObject);
        auto scanQuickly = [&](auto span) ALWAYS_INLINE_LAMBDA {
            for (auto character : span) {
                if (!isASCII(character) || isASCIIUpper(character)) [[unlikely]]
                    return false;
            }
            return true;
        };

        if (view->is8Bit() ? scanQuickly(view->span8()) : scanQuickly(view->span16()))
            return JSValue::encode(sVal);
    }

    auto s = sVal->value(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    RefPtr<StringImpl> lowercasedString = convertToLowercaseWithoutLocale(s);
    if (!lowercasedString) [[unlikely]]
        return JSValue::encode(throwOutOfMemoryError(globalObject, scope));
    if (lowercasedString.get() == s->get())
        return JSValue::encode(sVal);

    RELEASE_AND_RETURN(scope, JSValue::encode(jsString(vm, WTF::move(lowercasedString))));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncToUpperCase, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope);

    JSString* sVal = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    if (sVal->isSubstring()) {
        auto view = sVal->view(globalObject);
        auto scanQuickly = [&](auto span) ALWAYS_INLINE_LAMBDA {
            for (auto character : span) {
                if (!isASCII(character) || isASCIILower(character)) [[unlikely]]
                    return false;
            }
            return true;
        };

        if (view->is8Bit() ? scanQuickly(view->span8()) : scanQuickly(view->span16()))
            return JSValue::encode(sVal);
    }

    auto s = sVal->value(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    RefPtr<StringImpl> uppercasedString = convertToUppercaseWithoutLocale(s);
    if (!uppercasedString) [[unlikely]]
        return JSValue::encode(throwOutOfMemoryError(globalObject, scope));
    if (uppercasedString.get() == s->get())
        return JSValue::encode(sVal);

    RELEASE_AND_RETURN(scope, JSValue::encode(jsString(vm, WTF::move(uppercasedString))));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncLocaleCompare, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    // 13.1.1 String.prototype.localeCompare (that [, locales [, options ]]) (ECMA-402 2.0)
    // http://ecma-international.org/publications/standards/Ecma-402.htm

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    // 1. Let O be RequireObjectCoercible(this value).
    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "String.prototype.localeCompare requires that |this| not be null or undefined"_s);

    // 2. Let S be ToString(O).
    // 3. ReturnIfAbrupt(S).
    auto* stringCell = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    auto string = stringCell->view(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    // 4. Let That be ToString(that).
    // 5. ReturnIfAbrupt(That).
    JSValue thatValue = callFrame->argument(0);
    auto* thatCell = thatValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    auto that = thatCell->view(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    JSValue locales = callFrame->argument(1);
    JSValue options = callFrame->argument(2);
    IntlCollator* collator = nullptr;
    if (locales.isUndefined() && options.isUndefined())
        collator = globalObject->defaultCollator();
    else if (locales.isString() && options.isUndefined())
        collator = globalObject->cachedLocaleCompareCollator(asString(locales));
    else {
        collator = IntlCollator::create(vm, globalObject->collatorStructure());
        collator->initializeCollator(globalObject, locales, options);
    }
    RETURN_IF_EXCEPTION(scope, encodedJSValue());
    RELEASE_AND_RETURN(scope, JSValue::encode(jsNumber(collator->compareStrings(globalObject, string, that))));
}

enum class CaseConversionMode {
    Upper,
    Lower,
};
template<CaseConversionMode mode>
static EncodedJSValue toLocaleCase(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    // 1. Let O be RequireObjectCoercible(this value).
    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope);

    // 2. Let S be ToString(O).
    JSString* sVal = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, encodedJSValue());
    auto s = sVal->value(globalObject);

    // 3. ReturnIfAbrupt(S).
    RETURN_IF_EXCEPTION(scope, encodedJSValue());

    JSValue localeValue = callFrame->argument(0);

    // Optimization for empty strings.
    if (s->get()->isEmpty() && localeValue.isUndefined())
        return JSValue::encode(sVal);

    // 4. Let requestedLocales be CanonicalizeLocaleList(locales).
    Vector<String> requestedLocales = canonicalizeLocaleList(globalObject, localeValue);

    // 5. ReturnIfAbrupt(requestedLocales).
    RETURN_IF_EXCEPTION(scope, encodedJSValue());

    // 6. Let len be the number of elements in requestedLocales.
    size_t len = requestedLocales.size();

    // 7. If len > 0, then
    // a. Let requestedLocale be the first element of requestedLocales.
    // 8. Else
    // a. Let requestedLocale be DefaultLocale().
    String requestedLocale = len > 0 ? requestedLocales.first() : defaultLocale(globalObject);

    // 9. Let noExtensionsLocale be the String value that is requestedLocale with all Unicode locale extension sequences (6.2.1) removed.
    String noExtensionsLocale = removeUnicodeLocaleExtension(requestedLocale);

    // 10. Let availableLocales be a List with the language tags of the languages for which the Unicode character database contains language sensitive case mappings.
    // Note 1: As of Unicode 5.1, the availableLocales list contains the elements "az", "el", "lt", and "tr".
    // 11. Let locale be BestAvailableLocale(availableLocales, noExtensionsLocale).
    String locale = bestAvailableLocale(noExtensionsLocale, [](const String& candidate) {
        if (candidate.length() != 2)
            return false;
        switch (computeTwoCharacters16Code(candidate)) {
        case computeTwoCharacters16Code("az"_s):
        case computeTwoCharacters16Code("el"_s):
        case computeTwoCharacters16Code("lt"_s):
        case computeTwoCharacters16Code("tr"_s):
            return true;
        default:
            return false;
        }
    });

    // 12. If locale is undefined, let locale be "und".
    if (locale.isNull()) {
        // Case mapping is locale-independent here, so skip ICU and use the root conversion.
        String converted = mode == CaseConversionMode::Lower ? s->get()->convertToLowercaseWithoutLocale() : s->get()->convertToUppercaseWithoutLocale();
        if (converted.isNull()) [[unlikely]]
            return JSValue::encode(throwOutOfMemoryError(globalObject, scope));
        if (converted.impl() == s->get())
            return JSValue::encode(sVal);
        RELEASE_AND_RETURN(scope, JSValue::encode(jsString(vm, converted.releaseImpl())));
    }

    // Delegate the following steps to icu u_strToLower or u_strToUpper.
    // 13. Let cpList be a List containing in order the code points of S as defined in ES2015, 6.1.4, starting at the first element of S.
    // 14. For each code point c in cpList, if the Unicode Character Database provides a lower(/upper) case equivalent of c that is either language insensitive or for the language locale, then replace c in cpList with that/those equivalent code point(s).
    // 15. Let cuList be a new List.
    // 16. For each code point c in cpList, in order, append to cuList the elements of the UTF-16 Encoding (defined in ES2015, 6.1.4) of c.
    // 17. Let L be a String whose elements are, in order, the elements of cuList.

    // Most strings lower/upper case will be the same size as original, so try that first.
    Vector<char16_t> buffer;
    if (!StringImpl::isValidLength<char16_t>(s->get()->length()) || !buffer.tryReserveInitialCapacity(s->get()->length())) [[unlikely]]
        return JSValue::encode(throwOutOfMemoryError(globalObject, scope));
    auto convertCase = mode == CaseConversionMode::Lower ? u_strToLower : u_strToUpper;
    auto status = callBufferProducingFunction(convertCase, buffer, StringView { s }.upconvertedCharacters().get(), s->get()->length(), makeUTF8CString(locale).legacyCStringPointer());
    if (isICUMemoryAllocationError(status)) [[unlikely]]
        return JSValue::encode(throwOutOfMemoryError(globalObject, scope));
    if (U_FAILURE(status))
        return throwVMTypeError(globalObject, scope, String::fromLatin1(u_errorName(status)).impl());

    // 18. Return L.
    RELEASE_AND_RETURN(scope, JSValue::encode(jsString(vm, String { WTF::move(buffer) }.releaseImpl())));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncToLocaleLowerCase, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    // 13.1.2 String.prototype.toLocaleLowerCase ([locales])
    // http://ecma-international.org/publications/standards/Ecma-402.htm
    return toLocaleCase<CaseConversionMode::Lower>(globalObject, callFrame);
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncToLocaleUpperCase, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    // 13.1.3 String.prototype.toLocaleUpperCase ([locales])
    // http://ecma-international.org/publications/standards/Ecma-402.htm
    // This function interprets a string value as a sequence of code points, as described in ES2015, 6.1.4. This function behaves in exactly the same way as String.prototype.toLocaleLowerCase, except that characters are mapped to their uppercase equivalents as specified in the Unicode character database.
    return toLocaleCase<CaseConversionMode::Upper>(globalObject, callFrame);
}

template<TrimKind trimKind>
static inline JSValue trimString(JSGlobalObject* globalObject, JSValue thisValue)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwTypeError(globalObject, scope);

    JSString* string = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    RELEASE_AND_RETURN(scope, stringTrim<trimKind>(globalObject, string));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncTrim, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    JSValue thisValue = callFrame->thisValue();
    return JSValue::encode(trimString<TrimKind::TrimBoth>(globalObject, thisValue));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncTrimStart, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    JSValue thisValue = callFrame->thisValue();
    return JSValue::encode(trimString<TrimKind::TrimStart>(globalObject, thisValue));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncTrimEnd, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    JSValue thisValue = callFrame->thisValue();
    return JSValue::encode(trimString<TrimKind::TrimEnd>(globalObject, thisValue));
}

NODELETE static inline unsigned clampAndTruncateToUnsigned(double value, unsigned min, unsigned max)
{
    if (value < min)
        return min;
    if (value > max)
        return max;
    return static_cast<unsigned>(value);
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncStartsWith, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope);

    auto* string = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    JSValue a0 = callFrame->argument(0);
    bool isRegularExpression = isRegExp(vm, globalObject, a0);
    RETURN_IF_EXCEPTION(scope, { });
    if (isRegularExpression) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "Argument to String.prototype.startsWith cannot be a RegExp"_s);

    auto* search = a0.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    JSValue positionArg = callFrame->argument(1);
    unsigned length = string->length();
    unsigned start;
    if (positionArg.isInt32())
        start = std::min(clampTo<unsigned>(positionArg.asInt32()), length);
    else {
        start = clampAndTruncateToUnsigned(positionArg.toIntegerOrInfinity(globalObject), 0, length);
        RETURN_IF_EXCEPTION(scope, encodedJSValue());
    }

    auto searchLength = search->length();
    if (length - start < searchLength)
        return JSValue::encode(jsBoolean(false));

    auto searchString = search->view(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    if (searchLength == 1 && string->isRope() && length >= JSString::minLengthForRopeWalk) {
        if (auto character = string->tryGetCharAt(globalObject, start))
            return JSValue::encode(jsBoolean(*character == searchString[0]));
    }

    auto stringToSearchIn = string->view(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    return JSValue::encode(jsBoolean(stringToSearchIn->hasInfixStartingAt(searchString, start)));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncEndsWith, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope);

    auto* string = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    JSValue a0 = callFrame->argument(0);
    bool isRegularExpression = isRegExp(vm, globalObject, a0);
    RETURN_IF_EXCEPTION(scope, encodedJSValue());
    if (isRegularExpression)
        return throwVMTypeError(globalObject, scope, "Argument to String.prototype.endsWith cannot be a RegExp"_s);

    auto* search = a0.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    JSValue endPositionArg = callFrame->argument(1);
    unsigned length = string->length();
    unsigned end;
    if (endPositionArg.isUndefined())
        end = length;
    else if (endPositionArg.isInt32())
        end = std::min(clampTo<unsigned>(endPositionArg.asInt32()), length);
    else {
        end = clampAndTruncateToUnsigned(endPositionArg.toIntegerOrInfinity(globalObject), 0, length);
        RETURN_IF_EXCEPTION(scope, encodedJSValue());
    }

    auto searchLength = search->length();
    if (end < searchLength)
        return JSValue::encode(jsBoolean(false));

    auto searchString = search->view(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    if (searchLength == 1 && string->isRope() && length >= JSString::minLengthForRopeWalk) {
        if (auto character = string->tryGetCharAt(globalObject, end - 1))
            return JSValue::encode(jsBoolean(*character == searchString[0]));
    }

    auto stringToSearchIn = string->view(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    return JSValue::encode(jsBoolean(stringToSearchIn->hasInfixEndingAt(searchString, end)));
}

static EncodedJSValue stringIncludesImpl(JSGlobalObject* globalObject, VM& vm, JSString* string, JSString* search, JSValue positionArg)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto length = string->length();
    unsigned start;
    if (positionArg.isInt32())
        start = std::min(clampTo<unsigned>(positionArg.asInt32()), length);
    else {
        start = clampAndTruncateToUnsigned(positionArg.toIntegerOrInfinity(globalObject), 0, length);
        RETURN_IF_EXCEPTION(scope, encodedJSValue());
    }

    auto searchLength = search->length();
    if (length - start < searchLength)
        return JSValue::encode(jsBoolean(false));

    if (searchLength == 1 && string->isRope() && string->length() >= JSString::minLengthForRopeWalk) {
        auto searchView = search->view(globalObject);
        RETURN_IF_EXCEPTION(scope, encodedJSValue());

        if (auto result = string->tryFindOneChar(globalObject, searchView[0], start))
            return JSValue::encode(jsBoolean(*result != notFound));
    }

    auto stringToSearchIn = string->view(globalObject);
    RETURN_IF_EXCEPTION(scope, encodedJSValue());
    auto searchString = search->view(globalObject);
    RETURN_IF_EXCEPTION(scope, encodedJSValue());

    return JSValue::encode(jsBoolean(stringToSearchIn->find(vm.adaptiveStringSearcherTables(), searchString, start) != notFound));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncIncludes, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope);

    auto* string = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    JSValue a0 = callFrame->argument(0);
    bool isRegularExpression = isRegExp(vm, globalObject, a0);
    RETURN_IF_EXCEPTION(scope, { });
    if (isRegularExpression) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "Argument to String.prototype.includes cannot be a RegExp"_s);

    auto* search = a0.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    JSValue positionArg = callFrame->argument(1);

    RELEASE_AND_RETURN(scope, stringIncludesImpl(globalObject, vm, string, search, positionArg));
}

JSC_DEFINE_HOST_FUNCTION(builtinStringIncludesInternal, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    ASSERT(checkObjectCoercible(thisValue));

    auto* string = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    JSValue a0 = callFrame->uncheckedArgument(0);

    auto* search = a0.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    JSValue positionArg = callFrame->argument(1);

    RELEASE_AND_RETURN(scope, stringIncludesImpl(globalObject, vm, string, search, positionArg));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncIterator, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope);
    JSString* string = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    return JSValue::encode(JSStringIterator::create(vm, globalObject->stringIteratorStructure(), string));
}

enum class NormalizationForm { NFC, NFD, NFKC, NFKD };

static const UNormalizer2* normalizer(NormalizationForm form)
{
    UErrorCode status = U_ZERO_ERROR;
    const UNormalizer2* normalizer = nullptr;
    switch (form) {
    case NormalizationForm::NFC:
        normalizer = unorm2_getNFCInstance(&status);
        break;
    case NormalizationForm::NFD:
        normalizer = unorm2_getNFDInstance(&status);
        break;
    case NormalizationForm::NFKC:
        normalizer = unorm2_getNFKCInstance(&status);
        break;
    case NormalizationForm::NFKD:
        normalizer = unorm2_getNFKDInstance(&status);
        break;
    }
    ASSERT(normalizer);
    ASSERT(U_SUCCESS(status));
    return normalizer;
}

static JSValue normalize(JSGlobalObject* globalObject, JSString* string, NormalizationForm form)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto view = string->view(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    // Latin-1 characters (U+0000..U+00FF) are left unaffected by NFC.
    // ASCII characters (U+0000..U+007F) are left unaffected by all of the Normalization Forms
    // https://unicode.org/reports/tr15/#Description_Norm
    if (view->is8Bit() && (form == NormalizationForm::NFC || view->containsOnlyASCII()))
        RELEASE_AND_RETURN(scope, string);

    // rdar://160634825
    // ICU isn't able to handle large strings due to buffer length calculations potentially overflowing.
    // We'll add a length check here to catch those cases ahead of time.
    if (view->length() >= (1 << 30))
        return throwOutOfMemoryError(globalObject, scope);

    const UNormalizer2* normalizer = JSC::normalizer(form);

    // Since ICU does not offer functions that can perform normalization or check for
    // normalization with input that is Latin-1, we need to upconvert to UTF-16 at this point.
    auto characters = view->upconvertedCharacters();

    UErrorCode status = U_ZERO_ERROR;
    UBool isNormalized = unorm2_isNormalized(normalizer, characters, view->length(), &status);
    ASSERT(U_SUCCESS(status));
    if (isNormalized)
        RELEASE_AND_RETURN(scope, string);

    int32_t normalizedStringLength = unorm2_normalize(normalizer, characters, view->length(), nullptr, 0, &status);
    if (isICUMemoryAllocationError(status))
        return throwOutOfMemoryError(globalObject, scope);
    ASSERT(needsToGrowToProduceBuffer(status));

    std::span<char16_t> buffer;
    auto result = StringImpl::tryCreateUninitialized(normalizedStringLength, buffer);
    if (!result)
        return throwOutOfMemoryError(globalObject, scope);

    status = U_ZERO_ERROR;
    unorm2_normalize(normalizer, characters, view->length(), buffer.data(), buffer.size(), &status);
    if (isICUMemoryAllocationError(status))
        return throwOutOfMemoryError(globalObject, scope);
    ASSERT(U_SUCCESS(status));

    RELEASE_AND_RETURN(scope, jsString(vm, result.releaseNonNull()));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncNormalize, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope);
    JSString* string = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    auto form = NormalizationForm::NFC;
    JSValue formValue = callFrame->argument(0);
    if (!formValue.isUndefined()) {
        auto* formCell = formValue.toString(globalObject);
        RETURN_IF_EXCEPTION(scope, { });

        auto formString = formCell->view(globalObject);
        RETURN_IF_EXCEPTION(scope, { });

        if (formString == "NFC"_s)
            form = NormalizationForm::NFC;
        else if (formString == "NFD"_s)
            form = NormalizationForm::NFD;
        else if (formString == "NFKC"_s)
            form = NormalizationForm::NFKC;
        else if (formString == "NFKD"_s)
            form = NormalizationForm::NFKD;
        else
            return throwVMRangeError(globalObject, scope, "argument does not match any normalization form"_s);
    }

    RELEASE_AND_RETURN(scope, JSValue::encode(normalize(globalObject, string, form)));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncIsWellFormed, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope);

    // Latin-1 characters do not have surrogates.
    if (thisValue.isString() && asString(thisValue)->is8Bit())
        return JSValue::encode(jsBoolean(true));

    auto* stringCell = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    auto string = stringCell->view(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    if (string->is8Bit())
        return JSValue::encode(jsBoolean(true));

    auto span = string->span16();
    return JSValue::encode(jsBoolean(WTF::isWellFormedUTF16(span)));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncToWellFormed, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope);

    // Latin-1 characters do not have surrogates.
    if (thisValue.isString() && asString(thisValue)->is8Bit())
        return JSValue::encode(thisValue);

    JSString* stringValue = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    if (stringValue->is8Bit())
        return JSValue::encode(stringValue);

    auto string = stringValue->value(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    if (is8Bit(string))
        return JSValue::encode(stringValue);

    auto characters = span16(string);

    if (WTF::isWellFormedUTF16(characters))
        return JSValue::encode(stringValue);

    std::span<char16_t> buffer;
    auto result = StringImpl::tryCreateUninitialized(characters.size(), buffer);
    if (!result) [[unlikely]]
        return JSValue::encode(throwOutOfMemoryError(globalObject, scope));
    WTF::toWellFormedUTF16(characters, buffer);

    RELEASE_AND_RETURN(scope, JSValue::encode(jsString(vm, result.releaseNonNull())));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncAt, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope);
    auto* thisString = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    auto view = thisString->view(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    uint32_t length = view->length();
    JSValue argument0 = callFrame->argument(0);
    if (argument0.isInt32()) [[likely]] {
        int32_t i = argument0.asInt32();
        int64_t k = i < 0 ? static_cast<int64_t>(length) + i : i;
        if (k < length && k >= 0)
            return JSValue::encode(jsSingleCharacterString(vm, view[k]));
        return JSValue::encode(jsUndefined());
    }
    double i = argument0.toIntegerOrInfinity(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    double k = i < 0 ? length + i : i;
    if (k < length && k >= 0)
        return JSValue::encode(jsSingleCharacterString(vm, view[static_cast<unsigned>(k)]));
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncConcat, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "String.prototype.concat requires that |this| not be null or undefined"_s);

    JSString* thisString = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    unsigned argumentCount = callFrame->argumentCount();

    if (!argumentCount)
        return JSValue::encode(thisString);

    if (argumentCount == 1) {
        JSString* arg = callFrame->uncheckedArgument(0).toString(globalObject);
        RETURN_IF_EXCEPTION(scope, { });
        RELEASE_AND_RETURN(scope, JSValue::encode(jsString(globalObject, thisString, arg)));
    }

    if (argumentCount == 2) {
        JSString* arg0 = callFrame->uncheckedArgument(0).toString(globalObject);
        RETURN_IF_EXCEPTION(scope, { });
        JSString* arg1 = callFrame->uncheckedArgument(1).toString(globalObject);
        RETURN_IF_EXCEPTION(scope, { });
        RELEASE_AND_RETURN(scope, JSValue::encode(jsString(globalObject, thisString, arg0, arg1)));
    }

    JSRopeString::RopeBuilder<RecordOverflow> ropeBuilder(vm);
    if (!ropeBuilder.append(thisString)) [[unlikely]]
        return JSValue::encode(throwOutOfMemoryError(globalObject, scope));

    for (unsigned i = 0; i < argumentCount; ++i) {
        JSString* arg = callFrame->uncheckedArgument(i).toString(globalObject);
        RETURN_IF_EXCEPTION(scope, { });
        if (!ropeBuilder.append(arg)) [[unlikely]]
            return JSValue::encode(throwOutOfMemoryError(globalObject, scope));
    }

    return JSValue::encode(ropeBuilder.release());
}

static constexpr unsigned maxPatternLengthForFlatRepeat = 8;
static constexpr unsigned maxResultLengthForFlatRepeat = 1024;

enum class PadKind : uint8_t {
    PadStart,
    PadEnd
};

template<typename CharacterType>
static void fillBufferWithPattern(std::span<CharacterType> buffer, StringView pattern)
{
    unsigned fillLength = buffer.size();
    unsigned initialCopyLength = std::min(pattern.length(), fillLength);
    pattern.left(initialCopyLength).getCharacters(buffer.first(initialCopyLength));
    unsigned copied = initialCopyLength;
    while (copied < fillLength) {
        unsigned copyLen = std::min(copied, fillLength - copied);
        memcpySpan(buffer.subspan(copied, copyLen), buffer.first(copyLen));
        copied += copyLen;
    }
}

template<typename CharacterType>
static JSString* createFillerString(JSGlobalObject* globalObject, StringView fillStringView, unsigned fillLength)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    std::span<CharacterType> buffer;
    auto impl = StringImpl::tryCreateUninitialized(fillLength, buffer);
    if (!impl) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }

    fillBufferWithPattern(buffer, fillStringView);
    RELEASE_AND_RETURN(scope, jsString(vm, impl.releaseNonNull()));
}

template<typename CharacterType, PadKind padKind>
static JSString* createPaddedString(JSGlobalObject* globalObject, StringView thisView, StringView fillStringView, unsigned maxLength, unsigned fillLength)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    std::span<CharacterType> buffer;
    auto impl = StringImpl::tryCreateUninitialized(maxLength, buffer);
    if (!impl) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }

    unsigned stringLength = thisView.length();
    if constexpr (padKind == PadKind::PadStart) {
        fillBufferWithPattern(buffer.first(fillLength), fillStringView);
        thisView.getCharacters(buffer.last(stringLength));
    } else {
        thisView.getCharacters(buffer.first(stringLength));
        fillBufferWithPattern(buffer.last(fillLength), fillStringView);
    }

    RELEASE_AND_RETURN(scope, jsString(vm, impl.releaseNonNull()));
}

template<PadKind padKind>
static JSValue padString(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]] {
        if constexpr (padKind == PadKind::PadStart)
            return throwTypeError(globalObject, scope, "String.prototype.padStart requires that |this| not be null or undefined"_s);
        else
            return throwTypeError(globalObject, scope, "String.prototype.padEnd requires that |this| not be null or undefined"_s);
    }

    JSString* thisString = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    JSValue maxLengthValue = callFrame->argument(0);
    double maxLengthDouble = maxLengthValue.toLength(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    unsigned stringLength = thisString->length();

    if (maxLengthDouble <= stringLength)
        return thisString;

    JSValue fillStringValue = callFrame->argument(1);
    JSString* fillJSString;
    if (fillStringValue.isUndefined())
        fillJSString = vm.smallStrings.singleCharacterString(' ');
    else {
        fillJSString = fillStringValue.toString(globalObject);
        RETURN_IF_EXCEPTION(scope, { });
        if (!fillJSString->length())
            return thisString;
    }

    if (maxLengthDouble > JSString::MaxLength) [[unlikely]]
        return throwOutOfMemoryError(globalObject, scope);
    unsigned maxLength = static_cast<unsigned>(maxLengthDouble);

    unsigned fillLength = maxLength - stringLength;

    if (maxLength <= maxResultLengthForFlatRepeat) {
        auto thisView = thisString->view(globalObject);
        RETURN_IF_EXCEPTION(scope, { });
        auto fillStringView = fillJSString->view(globalObject);
        RETURN_IF_EXCEPTION(scope, { });
        scope.release();
        if (thisView->is8Bit() && fillStringView->is8Bit())
            return createPaddedString<Latin1Character, padKind>(globalObject, thisView, fillStringView, maxLength, fillLength);
        return createPaddedString<char16_t, padKind>(globalObject, thisView, fillStringView, maxLength, fillLength);
    }

    RefPtr<StringImpl> fillString { fillJSString->value(globalObject)->get() };
    RETURN_IF_EXCEPTION(scope, { });
    unsigned fillStringLength = length(fillString);
    JSString* fillerString;

    if (fillStringLength == 1) {
        // Single character optimization: use repeatCharacter
        char16_t character = codeUnitAt(fillString, 0);
        if (isLatin1(character))
            fillerString = repeatCharacter(globalObject, static_cast<Latin1Character>(character), fillLength);
        else
            fillerString = repeatCharacter(globalObject, character, fillLength);
        RETURN_IF_EXCEPTION(scope, { });
    } else {
        unsigned repeatCount = fillLength / fillStringLength;
        unsigned remainingLength = fillLength - repeatCount * fillStringLength;

        auto checkedTotalLength = checkedProduct<unsigned>(fillStringLength, repeatCount);
        checkedTotalLength += remainingLength;
        if (checkedTotalLength.hasOverflowed() || checkedTotalLength > JSString::MaxLength) [[unlikely]]
            return throwOutOfMemoryError(globalObject, scope);

        if (fillStringLength <= maxPatternLengthForFlatRepeat && fillLength <= maxResultLengthForFlatRepeat) {
            // Short string optimization: build sequential buffer
            StringView fillStringView(fillString);
            if (is8Bit(fillString))
                fillerString = createFillerString<Latin1Character>(globalObject, fillStringView, fillLength);
            else
                fillerString = createFillerString<char16_t>(globalObject, fillStringView, fillLength);
            RETURN_IF_EXCEPTION(scope, { });
        } else {
            // Long string: use rope construction
            JSRopeString::RopeBuilder<RecordOverflow> ropeBuilder(vm);
            JSString* operand = fillJSString;
            while (true) {
                if (repeatCount & 1) {
                    if (!ropeBuilder.append(operand)) [[unlikely]]
                        return throwOutOfMemoryError(globalObject, scope);
                }
                repeatCount >>= 1;
                if (!repeatCount)
                    break;
                operand = jsString(globalObject, operand, operand);
                RETURN_IF_EXCEPTION(scope, { });
            }
            if (remainingLength) {
                JSString* remainderString = jsSubstring(globalObject, fillJSString, 0, remainingLength);
                RETURN_IF_EXCEPTION(scope, { });
                if (!ropeBuilder.append(remainderString)) [[unlikely]]
                    return throwOutOfMemoryError(globalObject, scope);
            }
            fillerString = ropeBuilder.release();
        }
    }

    if constexpr (padKind == PadKind::PadStart)
        RELEASE_AND_RETURN(scope, jsString(globalObject, fillerString, thisString));
    else
        RELEASE_AND_RETURN(scope, jsString(globalObject, thisString, fillerString));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncPadStart, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    return JSValue::encode(padString<PadKind::PadStart>(globalObject, callFrame));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncPadEnd, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    return JSValue::encode(padString<PadKind::PadEnd>(globalObject, callFrame));
}

template<typename CharacterType>
static JSString* repeatString(JSGlobalObject* globalObject, StringView source, unsigned repeatCount)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    unsigned sourceLength = source.length();

    auto checkedResultLength = checkedProduct<unsigned>(sourceLength, repeatCount);
    if (checkedResultLength.hasOverflowed() || checkedResultLength > JSString::MaxLength) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }
    unsigned resultLength = checkedResultLength;

    std::span<CharacterType> buffer;
    auto impl = StringImpl::tryCreateUninitialized(resultLength, buffer);
    if (!impl) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }

    source.getCharacters(buffer.first(sourceLength));

    unsigned copied = sourceLength;
    while (copied < resultLength) {
        unsigned copyLen = std::min(copied, resultLength - copied);
        memcpySpan(buffer.subspan(copied, copyLen), buffer.first(copyLen));
        copied += copyLen;
    }

    RELEASE_AND_RETURN(scope, jsString(vm, impl.releaseNonNull()));
}

static JSString* repeatRope(JSGlobalObject* globalObject, JSString* thisString, int32_t repeatCount)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSRopeString::RopeBuilder<RecordOverflow> ropeBuilder(vm);

    JSString* operand = thisString;
    while (true) {
        if (repeatCount & 1) {
            if (!ropeBuilder.append(operand)) [[unlikely]] {
                throwOutOfMemoryError(globalObject, scope);
                return nullptr;
            }
        }
        repeatCount >>= 1;
        if (!repeatCount)
            break;
        operand = jsString(globalObject, operand, operand);
        RETURN_IF_EXCEPTION(scope, nullptr);
    }

    return ropeBuilder.release();
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncRepeat, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "String.prototype.repeat requires that |this| not be null or undefined"_s);

    JSString* thisString = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    unsigned stringLength = thisString->length();

    JSValue repeatCountValue = callFrame->argument(0);
    int32_t repeatCount = 0;
    if (repeatCountValue.isInt32()) {
        repeatCount = repeatCountValue.asInt32();
        if (repeatCount < 0) [[unlikely]]
            return throwVMRangeError(globalObject, scope, "String.prototype.repeat argument must be greater than or equal to 0 and not be Infinity"_s);
        if (!stringLength)
            return JSValue::encode(jsEmptyString(vm));
    } else {
        double repeatCountDouble = repeatCountValue.toIntegerOrInfinity(globalObject);
        RETURN_IF_EXCEPTION(scope, { });
        if (repeatCountDouble < 0 || !std::isfinite(repeatCountDouble)) [[unlikely]]
            return throwVMRangeError(globalObject, scope, "String.prototype.repeat argument must be greater than or equal to 0 and not be Infinity"_s);
        if (!stringLength)
            return JSValue::encode(jsEmptyString(vm));
        if (repeatCountDouble > JSString::MaxLength) [[unlikely]]
            return JSValue::encode(throwOutOfMemoryError(globalObject, scope));
        repeatCount = repeatCountDouble;
    }

    if (!repeatCount)
        return JSValue::encode(jsEmptyString(vm));

    if (repeatCount == 1)
        return JSValue::encode(thisString);

    auto checkedResultLength = checkedProduct<unsigned>(stringLength, static_cast<unsigned>(repeatCount));
    if (checkedResultLength.hasOverflowed() || static_cast<unsigned>(checkedResultLength) > JSString::MaxLength) [[unlikely]]
        return JSValue::encode(throwOutOfMemoryError(globalObject, scope));
    unsigned resultLength = checkedResultLength;

    if (stringLength <= maxPatternLengthForFlatRepeat) {
        auto view = thisString->view(globalObject);
        RETURN_IF_EXCEPTION(scope, { });

        if (stringLength == 1) {
            // For a string which length is single, instead of creating ropes,
            // allocating a sequential buffer and fill with the repeated string for efficiency.
            char16_t character = view[0];
            scope.release();
            if (isLatin1(character))
                return JSValue::encode(repeatCharacter(globalObject, static_cast<Latin1Character>(character), repeatCount));
            return JSValue::encode(repeatCharacter(globalObject, character, repeatCount));
        }

        // Even if the string length is not single, if the resulting string length is small,
        // allocating a sequential buffer and fill with the repeated string for efficiency.
        if (resultLength <= maxResultLengthForFlatRepeat) {
            scope.release();
            if (view->is8Bit())
                return JSValue::encode(repeatString<Latin1Character>(globalObject, view, repeatCount));
            return JSValue::encode(repeatString<char16_t>(globalObject, view, repeatCount));
        }
    }

    RELEASE_AND_RETURN(scope, JSValue::encode(repeatRope(globalObject, thisString, repeatCount)));
}

static void appendEscapeAttributeValue(StringBuilder& builder, StringView value)
{
    if (value.find('"') == notFound) {
        builder.append(value);
        return;
    }

    unsigned length = value.length();
    unsigned lastPos = 0;

    for (unsigned i = 0; i < length; ++i) {
        if (value[i] == '"') {
            if (i > lastPos)
                builder.append(value.substring(lastPos, i - lastPos));
            builder.append("&quot;"_s);
            lastPos = i + 1;
        }
    }

    if (lastPos < length)
        builder.append(value.substring(lastPos));
}

static JSString* createHTML(JSGlobalObject* globalObject, JSValue thisValue, ASCIILiteral tagName, ASCIILiteral attributeName, JSValue attributeValue)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSString* string = thisValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);

    JSString* attrValueString = nullptr;
    uint64_t shortestLength = "<></>"_s.length() + 2 * tagName.length() + string->length();
    if (!attributeName.isEmpty()) {
        attrValueString = attributeValue.toString(globalObject);
        RETURN_IF_EXCEPTION(scope, nullptr);
        shortestLength += " =\"\""_s.length() + attributeName.length() + attrValueString->length();
    }
    if (shortestLength > String::MaxLength) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }

    StringBuilder result(OverflowPolicy::RecordOverflow);
    result.append('<');
    result.append(tagName);

    if (attrValueString) {
        auto attrValueView = attrValueString->view(globalObject);
        RETURN_IF_EXCEPTION(scope, nullptr);

        result.append(' ');
        result.append(attributeName);
        result.append("=\""_s);
        appendEscapeAttributeValue(result, attrValueView);
        result.append('"');
    }

    result.append('>');

    auto stringView = string->view(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);
    result.append(StringView(stringView));

    result.append("</"_s);
    result.append(tagName);
    result.append('>');

    if (result.hasOverflowed()) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }
    RELEASE_AND_RETURN(scope, jsString(vm, WTF::move(result).toString().releaseImpl()));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncAnchor, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "String.prototype.anchor requires that |this| not be null or undefined"_s);

    RELEASE_AND_RETURN(scope, JSValue::encode(createHTML(globalObject, thisValue, "a"_s, "name"_s, callFrame->argument(0))));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncBig, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "String.prototype.big requires that |this| not be null or undefined"_s);

    RELEASE_AND_RETURN(scope, JSValue::encode(createHTML(globalObject, thisValue, "big"_s, ASCIILiteral { }, jsUndefined())));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncBlink, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "String.prototype.blink requires that |this| not be null or undefined"_s);

    RELEASE_AND_RETURN(scope, JSValue::encode(createHTML(globalObject, thisValue, "blink"_s, ASCIILiteral { }, jsUndefined())));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncBold, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "String.prototype.bold requires that |this| not be null or undefined"_s);

    RELEASE_AND_RETURN(scope, JSValue::encode(createHTML(globalObject, thisValue, "b"_s, ASCIILiteral { }, jsUndefined())));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncFixed, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "String.prototype.fixed requires that |this| not be null or undefined"_s);

    RELEASE_AND_RETURN(scope, JSValue::encode(createHTML(globalObject, thisValue, "tt"_s, ASCIILiteral { }, jsUndefined())));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncFontcolor, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "String.prototype.fontcolor requires that |this| not be null or undefined"_s);

    RELEASE_AND_RETURN(scope, JSValue::encode(createHTML(globalObject, thisValue, "font"_s, "color"_s, callFrame->argument(0))));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncFontsize, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "String.prototype.fontsize requires that |this| not be null or undefined"_s);

    RELEASE_AND_RETURN(scope, JSValue::encode(createHTML(globalObject, thisValue, "font"_s, "size"_s, callFrame->argument(0))));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncItalics, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "String.prototype.italics requires that |this| not be null or undefined"_s);

    RELEASE_AND_RETURN(scope, JSValue::encode(createHTML(globalObject, thisValue, "i"_s, ASCIILiteral { }, jsUndefined())));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncLink, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "String.prototype.link requires that |this| not be null or undefined"_s);

    RELEASE_AND_RETURN(scope, JSValue::encode(createHTML(globalObject, thisValue, "a"_s, "href"_s, callFrame->argument(0))));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncSmall, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "String.prototype.small requires that |this| not be null or undefined"_s);

    RELEASE_AND_RETURN(scope, JSValue::encode(createHTML(globalObject, thisValue, "small"_s, ASCIILiteral { }, jsUndefined())));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncStrike, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "String.prototype.strike requires that |this| not be null or undefined"_s);

    RELEASE_AND_RETURN(scope, JSValue::encode(createHTML(globalObject, thisValue, "strike"_s, ASCIILiteral { }, jsUndefined())));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncSub, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "String.prototype.sub requires that |this| not be null or undefined"_s);

    RELEASE_AND_RETURN(scope, JSValue::encode(createHTML(globalObject, thisValue, "sub"_s, ASCIILiteral { }, jsUndefined())));
}

JSC_DEFINE_HOST_FUNCTION(stringProtoFuncSup, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue();
    if (!checkObjectCoercible(thisValue)) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "String.prototype.sup requires that |this| not be null or undefined"_s);

    RELEASE_AND_RETURN(scope, JSValue::encode(createHTML(globalObject, thisValue, "sup"_s, ASCIILiteral { }, jsUndefined())));
}

} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
