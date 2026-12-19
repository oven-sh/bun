/*
 * Copyright (C) 2008-2024 Apple Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 *
 * 1.  Redistributions of source code must retain the above copyright
 *     notice, this list of conditions and the following disclaimer.
 * 2.  Redistributions in binary form must reproduce the above copyright
 *     notice, this list of conditions and the following disclaimer in the
 *     documentation and/or other materials provided with the distribution.
 * 3.  Neither the name of Apple Inc. ("Apple") nor the names of
 *     its contributors may be used to endorse or promote products derived
 *     from this software without specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE AND ITS CONTRIBUTORS "AS IS" AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL APPLE OR ITS CONTRIBUTORS BE LIABLE FOR ANY
 * DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
 * (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
 * LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND
 * ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF
 * THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#include "config.h"
#include "ExceptionHelpers.h"

#include "AOTErrorMessages.h"
#include "ErrorHandlingScope.h"
#include "Exception.h"
#include "JSCInlines.h"
#include "RuntimeType.h"
#include "TopExceptionScope.h"
#include <wtf/text/MakeString.h>
#include <wtf/text/StringBuilder.h>
#include <wtf/text/StringView.h>

namespace JSC {

JSObject* createStackOverflowError(JSGlobalObject* globalObject)
{
    auto* error = createRangeError(globalObject, "Maximum call stack size exceeded."_s);
    uncheckedDowncast<ErrorInstance>(error)->setStackOverflowError();
    return error;
}

JSObject* createUndefinedVariableError(JSGlobalObject* globalObject, const Identifier& ident)
{
    String message;
    if (ident.isPrivateName()) {
        message = tryMakeString("Can't find private variable: PrivateSymbol."_s, ident.string());
        if (!message) [[unlikely]]
            message = "Can't find private variable"_s;
    } else {
#if USE(BUN_JSC_ADDITIONS)
        message = tryMakeString(ident.string(), " is not defined"_s);
        if (!message) [[unlikely]]
            message = "Variable is not defined"_s;
#else
        message = tryMakeString("Can't find variable: "_s, ident.string());
        if (!message) [[unlikely]]
            message = "Can't find variable"_s;
#endif
    }
    return createReferenceError(globalObject, message);
}

String errorDescriptionForValue(JSGlobalObject* globalObject, JSValue v)
{
#if ENABLE(AOT)
    if (String kind = AOT::primitiveKindForErrorMessage(v); !kind.isNull())
        return kind;
#endif
    if (v.isString()) {
        auto string = asString(v)->value(globalObject);
        if (!string)
            return string;
        return tryMakeString('"', string.data, '"');
    }

    if (v.isSymbol()) {
        auto expectedDescription = asSymbol(v)->tryGetDescriptiveString();
        if (expectedDescription)
            return expectedDescription.value();
        ASSERT(expectedDescription.error() == ErrorTypeWithExtension::OutOfMemoryError);
        return String("Symbol"_s);
    }
    if (v.isObject()) {
        VM& vm = globalObject->vm();
        JSObject* object = asObject(v);
        if (object->isCallable())
            return vm.smallStrings.functionString()->value(globalObject);
        return JSObject::calculatedClassName(object);
    }
    return v.toString(globalObject)->value(globalObject);
}

NODELETE static StringView clampErrorMessage(const String& originalMessage LIFETIME_BOUND)
{
    // Hopefully this is sufficiently long. Note, this is the length of the string not the number of bytes used.
    constexpr unsigned maxLength = 2 * KB;
    return StringView(originalMessage).left(maxLength);
}

static String defaultApproximateSourceError(const String& originalMessage, StringView sourceText)
{
    return makeString(clampErrorMessage(originalMessage), " (near '..."_s, sourceText, "...')"_s);
}

String defaultSourceAppender(const String& originalMessage, StringView sourceText, RuntimeType, ErrorInstance::SourceTextWhereErrorOccurred occurrence)
{
    if (occurrence == ErrorInstance::SourceTextWhereErrorOccurred::FoundApproximateSource)
        return defaultApproximateSourceError(originalMessage, sourceText);

    ASSERT(occurrence == ErrorInstance::SourceTextWhereErrorOccurred::FoundExactSource);
    return makeStringSpecialized(clampErrorMessage(originalMessage), " (evaluating '"_s, sourceText, "')"_s);
}

NODELETE static StringView functionCallBase(StringView sourceText)
{
    // This function retrieves the 'foo.bar' substring from 'foo.bar(baz)'.
    // FIXME: This function has simple processing of /* */ style comments.
    // It doesn't properly handle embedded comments of string literals that contain
    // parenthesis or comment constructs, e.g. foo.bar("/abc\)*/").
    // https://bugs.webkit.org/show_bug.cgi?id=146304

    unsigned sourceLength = sourceText.length();
    unsigned idx = sourceLength - 1;
    if (sourceLength < 2 || sourceText[idx] != ')') {
        // For function calls that have many new lines in between their open parenthesis
        // and their closing parenthesis, the text range passed into the message appender
        // will not include the text in between these parentheses, it will just be the desired
        // text that precedes the parentheses.
        return { };
    }

    unsigned parenStack = 1;
    bool isInMultiLineComment = false;
    idx -= 1;
    // Note that we're scanning text right to left instead of the more common left to right,
    // so syntax detection is backwards.
    while (parenStack && idx) {
        char16_t curChar = sourceText[idx];
        if (isInMultiLineComment) {
            if (curChar == '*' && sourceText[idx - 1] == '/') {
                isInMultiLineComment = false;
                --idx;
            }
        } else if (curChar == '(')
            --parenStack;
        else if (curChar == ')')
            ++parenStack;
        else if (curChar == '/' && sourceText[idx - 1] == '*') {
            isInMultiLineComment = true;
            --idx;
        }

        if (idx)
            --idx;
    }

    if (parenStack) {
        // As noted in the FIXME at the top of this function, there are bugs
        // in the above string processing. This algorithm is mostly best effort
        // and it works for most JS text in practice. However, if we determine
        // that the algorithm failed, we should just return the empty value.
        return { };
    }

    // Don't display the ?. of an optional call.
    if (idx > 1 && sourceText[idx] == '.' && sourceText[idx - 1] == '?')
        idx -= 2;

    return sourceText.left(idx + 1);
}

String notAFunctionSourceAppender(const String& originalMessage, StringView sourceText, RuntimeType type, ErrorInstance::SourceTextWhereErrorOccurred occurrence)
{
    ASSERT(type != TypeFunction);

    if (occurrence == ErrorInstance::SourceTextWhereErrorOccurred::FoundApproximateSource)
        return defaultApproximateSourceError(originalMessage, sourceText);

    ASSERT(occurrence == ErrorInstance::SourceTextWhereErrorOccurred::FoundExactSource);
    auto notAFunctionIndex = originalMessage.reverseFind("is not a function"_s);
    RELEASE_ASSERT(notAFunctionIndex != notFound);
    auto displayValue = StringView { originalMessage }.left(notAFunctionIndex - 1);

    StringView base = functionCallBase(sourceText);
    if (!base)
        return defaultApproximateSourceError(originalMessage, sourceText);
    StringBuilder builder(OverflowPolicy::RecordOverflow);
    builder.append(base, " is not a function. (In '"_s, sourceText, "', '"_s, base, "' is "_s);
    if (type == TypeSymbol)
        builder.append("a Symbol"_s);
    else {
        if (type == TypeObject)
            builder.append("an instance of "_s);
        builder.append(displayValue);
    }
    builder.append(')');

    if (builder.hasOverflowed())
        return "object is not a function."_s;

    return WTF::move(builder).toString();
}

static String invalidParameterInSourceAppender(const String& originalMessage, StringView sourceText, RuntimeType type, ErrorInstance::SourceTextWhereErrorOccurred occurrence)
{
    ASSERT_UNUSED(type, type != TypeObject);

    if (occurrence == ErrorInstance::SourceTextWhereErrorOccurred::FoundApproximateSource)
        return defaultApproximateSourceError(originalMessage, sourceText);

    ASSERT(occurrence == ErrorInstance::SourceTextWhereErrorOccurred::FoundExactSource);
    auto inIndex = sourceText.reverseFind("in"_s);
    if (inIndex == notFound) {
        // This should basically never happen, since JS code must use the literal
        // text "in" for the `in` operation. However, if we fail to find "in"
        // for any reason, just fail gracefully.
        return originalMessage;
    }
    if (sourceText.find("in"_s) != inIndex)
        return makeString(originalMessage, " (evaluating '"_s, sourceText, "')"_s);

    static constexpr unsigned inLength = 2;
    auto rightHandSide = sourceText.substring(inIndex + inLength).trim(deprecatedIsSpaceOrNewline);
    return makeString(rightHandSide, " is not an Object. (evaluating '"_s, sourceText, "')"_s);
}

inline String invalidParameterInstanceofSourceAppender(const String& content, const String& originalMessage, StringView sourceText, RuntimeType, ErrorInstance::SourceTextWhereErrorOccurred occurrence)
{
    if (occurrence == ErrorInstance::SourceTextWhereErrorOccurred::FoundApproximateSource)
        return defaultApproximateSourceError(originalMessage, sourceText);

    ASSERT(occurrence == ErrorInstance::SourceTextWhereErrorOccurred::FoundExactSource);
    auto instanceofIndex = sourceText.reverseFind("instanceof"_s);
    // This can happen when Symbol.hasInstance function is directly called.
    if (instanceofIndex == notFound)
        return originalMessage;

    if (sourceText.find("instanceof"_s) != instanceofIndex)
        return makeString(originalMessage, " (evaluating '"_s, sourceText, "')"_s);

    static constexpr unsigned instanceofLength = 10;
    auto rightHandSide = sourceText.substring(instanceofIndex + instanceofLength).trim(deprecatedIsSpaceOrNewline);
    return makeString(rightHandSide, content, ". (evaluating '"_s, sourceText, "')"_s);
}

static String invalidParameterInstanceofNotFunctionSourceAppender(const String& originalMessage, StringView sourceText, RuntimeType runtimeType, ErrorInstance::SourceTextWhereErrorOccurred occurrence)
{
    return invalidParameterInstanceofSourceAppender(" is not a function"_s, originalMessage, sourceText, runtimeType, occurrence);
}

static String invalidParameterInstanceofhasInstanceValueNotFunctionSourceAppender(const String& originalMessage, StringView sourceText, RuntimeType runtimeType, ErrorInstance::SourceTextWhereErrorOccurred occurrence)
{
    return invalidParameterInstanceofSourceAppender("[Symbol.hasInstance] is not a function, undefined, or null"_s, originalMessage, sourceText, runtimeType, occurrence);
}

static String invalidPrototypeSourceAppender(const String& originalMessage, StringView sourceText, RuntimeType, ErrorInstance::SourceTextWhereErrorOccurred occurrence)
{
    if (occurrence == ErrorInstance::SourceTextWhereErrorOccurred::FoundApproximateSource)
        return defaultApproximateSourceError(originalMessage, sourceText);

    auto extendsIndex = sourceText.reverseFind("extends"_s);
    if (extendsIndex == notFound || sourceText.find("extends"_s) != extendsIndex)
        return makeString(originalMessage, " (evaluating '"_s, sourceText, "')"_s);

    return "The value of the superclass's prototype property is not an object or null."_s;
}

String constructErrorMessage(JSGlobalObject* globalObject, JSValue value, const String& message)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    String valueDescription = errorDescriptionForValue(globalObject, value);
    RETURN_IF_EXCEPTION(scope, {});
    if (!valueDescription)
        return valueDescription;
    return tryMakeString(valueDescription, ' ', message);
}

JSObject* createError(JSGlobalObject* globalObject, JSValue value, const String& message, ErrorInstance::SourceAppender appender)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);

    auto errorMessage = constructErrorMessage(globalObject, value, message);
    if (scope.exception() || !errorMessage) [[unlikely]] {
        // When we see an exception, we're not returning immediately because
        // we're in a TopExceptionScope, i.e. no exceptions are thrown past this scope.
        // We're using a TopExceptionScope because the contract for createError() is
        // that it only creates an error object; it doesn't throw it.
        scope.clearException();
        return createOutOfMemoryError(globalObject);
    }
    scope.assertNoException();
    JSObject* exception = createTypeError(globalObject, errorMessage, appender, runtimeTypeForValue(value));
    ASSERT(exception->isErrorInstance());
    return exception;
}

JSObject* createInvalidFunctionApplyParameterError(JSGlobalObject* globalObject, JSValue value)
{
    return createTypeError(globalObject, "second argument to Function.prototype.apply must be an Array-like object"_s, defaultSourceAppender, runtimeTypeForValue(value));
}

JSObject* createInvalidInParameterError(JSGlobalObject* globalObject, JSValue value)
{
    return createError(globalObject, value, "is not an Object."_s, invalidParameterInSourceAppender);
}

JSObject* createInvalidInstanceofParameterErrorNotFunction(JSGlobalObject* globalObject, JSValue value)
{
    return createError(globalObject, value, " is not a function"_s, invalidParameterInstanceofNotFunctionSourceAppender);
}

JSObject* createInvalidInstanceofParameterErrorHasInstanceValueNotFunction(JSGlobalObject* globalObject, JSValue value)
{
    return createError(globalObject, value, "[Symbol.hasInstance] is not a function, undefined, or null"_s, invalidParameterInstanceofhasInstanceValueNotFunctionSourceAppender);
}

JSObject* createNotAConstructorError(JSGlobalObject* globalObject, JSValue value)
{
    return createError(globalObject, value, "is not a constructor"_s, defaultSourceAppender);
}

JSObject* createNotAFunctionError(JSGlobalObject* globalObject, JSValue value)
{
    return createError(globalObject, value, "is not a function"_s, notAFunctionSourceAppender);
}

JSObject* createNotAnObjectError(JSGlobalObject* globalObject, JSValue value)
{
    return createError(globalObject, value, "is not an object"_s, defaultSourceAppender);
}

JSObject* createInvalidPrototypeError(JSGlobalObject* globalObject, JSValue value)
{
    return createError(globalObject, value, "is not an object or null"_s, invalidPrototypeSourceAppender);
}

JSObject* createErrorForDuplicateGlobalVariableDeclaration(JSGlobalObject* globalObject, UniquedStringImpl* key)
{
    String message = tryMakeString("Can't create duplicate variable: '"_s, StringView(key), '\'');
    if (!message) [[unlikely]]
        message = "Can't create duplicate variable"_s;
    return createSyntaxError(globalObject, message);
}

JSObject* createErrorForInvalidGlobalFunctionDeclaration(JSGlobalObject* globalObject, const Identifier& ident)
{
#if ENABLE(AOT)
    if (globalObject->structure()->isImmutableProperty(ident.impl())) [[unlikely]]
        return createTypeError(globalObject, withAOTErrorNote(makeString("Cannot declare '"_s, ident.string(), "': compiled code treats the global '"_s, ident.string(), "' as a constant, so code from a string can't replace it with a top-level function"_s)));
#endif
    String message = tryMakeString("Can't declare global function '"_s, ident.string(), "': property must be either configurable or both writable and enumerable"_s);
    if (!message) [[unlikely]]
        message = "Can't declare global function: property must be either configurable or both writable and enumerable"_s;
    return createTypeError(globalObject, message);
}

JSObject* createErrorForInvalidGlobalVarDeclaration(JSGlobalObject* globalObject, const Identifier& ident)
{
    String message = tryMakeString("Can't declare global variable '"_s, ident.string(), "': global object must be extensible"_s);
    if (!message) [[unlikely]]
        message = "Can't declare global variable: global object must be extensible"_s;
    return createTypeError(globalObject, message);
}

JSObject* createTDZError(JSGlobalObject* globalObject, StringView ident)
{
    String message = tryMakeString("Cannot access '"_s, ident, "' before initialization."_s);
    if (!message) [[unlikely]]
        return createTDZError(globalObject);
    return createReferenceError(globalObject, message);
}

JSObject* createTDZError(JSGlobalObject* globalObject)
{
    return createReferenceError(globalObject, "Cannot access uninitialized variable."_s);
}

JSObject* createTDZError(JSGlobalObject* globalObject, const Identifier& ident)
{
    if (ident.isSymbol() || ident.isPrivateName() || ident.isEmpty()) {
        return createTDZError(globalObject);
    }

    return createReferenceError(globalObject, makeString("Cannot access '"_s, ident.string(), "' before initialization."_s));
}

JSObject* createInvalidPrivateNameError(JSGlobalObject* globalObject)
{
    return createTypeError(globalObject, "Cannot access invalid private field"_s, defaultSourceAppender, TypeNothing);
}

JSObject* createRedefinedPrivateNameError(JSGlobalObject* globalObject)
{
    return createTypeError(globalObject, "Cannot redefine existing private field"_s, defaultSourceAppender, TypeNothing);
}

JSObject* createPrivateMethodAccessError(JSGlobalObject* globalObject)
{
    return createTypeError(globalObject, "Cannot access private method or acessor"_s, defaultSourceAppender, TypeNothing);
}

JSObject* createReinstallPrivateMethodError(JSGlobalObject* globalObject)
{
    return createTypeError(globalObject, "Cannot install same private methods on object more than once"_s, defaultSourceAppender, TypeNothing);
}

JSObject* createSuperNotCalledError(JSGlobalObject* globalObject)
{
    return createReferenceError(globalObject, SuperNotCalledError);
}

JSObject* createSuperCalledTwiceError(JSGlobalObject* globalObject)
{
    return createReferenceError(globalObject, SuperCalledTwiceError);
}

JSObject* createDeleteSuperPropertyError(JSGlobalObject* globalObject)
{
    return createReferenceError(globalObject, DeleteSuperPropertyError);
}

JSObject* createDestructureNullishError(JSGlobalObject* globalObject)
{
    return createTypeError(globalObject, DestructureNullishError);
}

JSObject* createStaticFieldNamedPrototypeError(JSGlobalObject* globalObject)
{
    return createTypeError(globalObject, StaticFieldNamedPrototypeError);
}

JSObject* createIteratorResultNotObjectError(JSGlobalObject* globalObject)
{
    return createTypeError(globalObject, IteratorResultNotObjectError);
}

JSObject* createYieldStarIteratorWithoutThrowError(JSGlobalObject* globalObject)
{
    return createTypeError(globalObject, YieldStarIteratorWithoutThrowError);
}

JSObject* createStaticPrivateBrandError(JSGlobalObject* globalObject)
{
    return createTypeError(globalObject, StaticPrivateBrandError);
}

JSObject* createStaticPrivateBrandOfNonObjectError(JSGlobalObject* globalObject)
{
    return createTypeError(globalObject, StaticPrivateBrandOfNonObjectError);
}

JSObject* createUndefinedPrivateGetterError(JSGlobalObject* globalObject)
{
    return createTypeError(globalObject, UndefinedPrivateGetterError);
}

JSObject* createUndefinedPrivateSetterError(JSGlobalObject* globalObject)
{
    return createTypeError(globalObject, UndefinedPrivateSetterError);
}

JSObject* createInstanceofRightHandSideNotObjectError(JSGlobalObject* globalObject)
{
    return createTypeError(globalObject, InstanceofRightHandSideNotObjectError);
}

JSObject* createSuperclassNotConstructorError(JSGlobalObject* globalObject)
{
    return createTypeError(globalObject, SuperclassNotConstructorError);
}

JSObject* createGetterNotFunctionError(JSGlobalObject* globalObject)
{
    return createTypeError(globalObject, GetterNotFunctionError);
}

JSObject* createSetterNotFunctionError(JSGlobalObject* globalObject)
{
    return createTypeError(globalObject, SetterNotFunctionError);
}

JSObject* createDefinePropertyOnNonObjectError(JSGlobalObject* globalObject)
{
    return createTypeError(globalObject, DefinePropertyOnNonObjectError);
}

JSObject* createReplaceAllNonGlobalRegExpError(JSGlobalObject* globalObject)
{
    return createTypeError(globalObject, ReplaceAllNonGlobalRegExpError);
}

JSObject* createGeneratorIsExecutingError(JSGlobalObject* globalObject)
{
    return createTypeError(globalObject, "Generator is executing"_s);
}

JSObject* createNotAGeneratorError(JSGlobalObject* globalObject)
{
    return createTypeError(globalObject, "|this| should be a generator"_s);
}

JSObject* createSpreadOfNullishError(JSGlobalObject* globalObject)
{
    return createTypeError(globalObject, "Spread syntax requires ...iterable not be null or undefined"_s);
}

JSObject* createSpreadResultNotObjectError(JSGlobalObject* globalObject)
{
    return createTypeError(globalObject, "Iterator result interface is not an object"_s);
}

JSObject* createSpreadIteratorNotFunctionError(JSGlobalObject* globalObject)
{
    return createTypeError(globalObject, "Spread syntax requires ...iterable[Symbol.iterator] to be a function"_s);
}

JSObject* createModuleGraphTooDeepError(JSGlobalObject* globalObject)
{
    return createRangeError(globalObject, ModuleGraphTooDeepError);
}

JSObject* createDeferredModuleNotReadyError(JSGlobalObject* globalObject)
{
    return createTypeError(globalObject, DeferredModuleNotReadyError);
}

String destructureNullishErrorMessage(const Identifier& propertyName)
{
    String message = tryMakeString("Cannot destructure property '"_s, propertyName.string(), "' from null or undefined value"_s);
    return message.isNull() ? String(DestructureNullishError) : message;
}

JSObject* createDestructureNullishError(JSGlobalObject* globalObject, const Identifier& propertyName)
{
    return createTypeError(globalObject, destructureNullishErrorMessage(propertyName));
}

String derivedConstructorResultErrorMessage(const String& className)
{
    if (className.isEmpty())
        return DerivedConstructorResultError;
    String message = tryMakeString("Cannot return a non-object type in the constructor of a derived class "_s, className, "."_s);
    return message.isNull() ? String(DerivedConstructorResultError) : message;
}

JSObject* createDerivedConstructorResultError(JSGlobalObject* globalObject, const String& className)
{
    return createTypeError(globalObject, derivedConstructorResultErrorMessage(className));
}

String constructorCalledWithoutNewErrorMessage(ConstructorKind kind, const String& constructorName)
{
    ASSERT(kind != ConstructorKind::None);
    bool isClass = kind != ConstructorKind::Naked;
    ASCIILiteral withoutName = isClass ? ClassConstructorCalledWithoutNewError : ConstructorCalledWithoutNewError;
    if (constructorName.isEmpty())
        return withoutName;
    String message = tryMakeString(isClass ? "Cannot call a class constructor "_s : "Cannot call a constructor "_s, constructorName, " without |new|"_s);
    return message.isNull() ? String(withoutName) : message;
}

JSObject* createConstructorCalledWithoutNewError(JSGlobalObject* globalObject, ConstructorKind kind, const String& constructorName)
{
    return createTypeError(globalObject, constructorCalledWithoutNewErrorMessage(kind, constructorName));
}

JSObject* createExportNotFoundError(JSGlobalObject* globalObject, const String& exportName, const String& moduleKey)
{
    return createSyntaxError(globalObject, makeString("Export named '"_s, exportName, "' not found in module '"_s, moduleKey, "'."_s));
}

JSObject* createAmbiguousExportError(JSGlobalObject* globalObject, const String& exportName, const String& moduleKey)
{
    return createSyntaxError(globalObject, makeString("Export named '"_s, exportName, "' cannot be resolved due to ambiguous multiple bindings in module '"_s, moduleKey, "'."_s));
}

JSObject* createMissingDefaultExportError(JSGlobalObject* globalObject, const String& moduleKey)
{
    return createSyntaxError(globalObject, makeString("Missing 'default' export in module '"_s, moduleKey, "'."_s));
}

Exception* throwOutOfMemoryError(JSGlobalObject* globalObject, ThrowScope& scope)
{
    return throwException(globalObject, scope, createOutOfMemoryError(globalObject));
}

Exception* throwOutOfMemoryError(JSGlobalObject* globalObject, ThrowScope& scope, const String& message)
{
    return throwException(globalObject, scope, createOutOfMemoryError(globalObject, message));
}

Exception* throwStackOverflowError(JSGlobalObject* globalObject, ThrowScope& scope)
{
    VM& vm = globalObject->vm();
    ErrorHandlingScope errorScope(vm);
    return throwException(globalObject, scope, createStackOverflowError(globalObject));
}

#if USE(BUN_JSC_ADDITIONS)
Exception* throwNonStaticCodeError(JSGlobalObject* globalObject, ThrowScope& scope)
{
    const String& message = globalObject->evalDisabledErrorMessage();
    if (!message.isEmpty())
        return throwException(globalObject, scope, createEvalError(globalObject, message));
    return throwException(globalObject, scope, createEvalError(globalObject, "Code generation from strings disallowed for this context"_s));
}
#endif

} // namespace JSC
