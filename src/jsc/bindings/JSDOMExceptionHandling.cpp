/*
 *  Copyright (C) 1999-2001 Harri Porten (porten@kde.org)
 *  Copyright (C) 2004-2021 Apple Inc. All rights reserved.
 *  Copyright (C) 2007 Samuel Weinig <sam@webkit.org>
 *  Copyright (C) 2013 Michael Pruett <michael@68k.org>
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
 */

#include "root.h"

#include "ErrorCode.h"

#include "FormatStackTraceForJS.h"
#include "GeneratedDOMException.h"
#include "JSDOMExceptionHandling.h"
#include "JSDOMOperation.h"
#include "JSDOMPromiseDeferred.h"
#include "JSDOMPrototype.h"

#include <JavaScriptCore/ErrorHandlingScope.h>
#include <JavaScriptCore/ErrorPrototype.h>
#include <wtf/text/MakeString.h>
#include <JavaScriptCore/Exception.h>
#include <JavaScriptCore/ExceptionHelpers.h>
#include <JavaScriptCore/ScriptCallStack.h>
#include <JavaScriptCore/ScriptCallStackFactory.h>
#include "headers.h"

#include "CachedScript.h"

template<> const JSC::ClassInfo WebCore::JSDOMPrototype<Bun::Bindgen::Generated::JSDOMException>::s_info;

namespace Bun::Bindgen {
using namespace JSC;

void DOMExceptionBase::finishCreation(VM& vm)
{
    Base::finishCreationForEmbedderError(vm);

    // Even an empty trace needs a header computed at first read.
    auto* trace = stackTrace();
    if (!trace || trace->isEmpty()) {
        auto* realm = defaultGlobalObject(globalObject());
        putDirectCustomAccessor(vm, vm.propertyNames->stack, realm->m_lazyStackCustomGetterSetter.get(realm), PropertyAttribute::DontEnum | PropertyAttribute::CustomAccessor);
    }
}

void Generated::JSDOMException::setClonedStack(JSValue stack)
{
    auto& vm = this->vm();
    setStackFrames(vm, {});
    putDirect(vm, vm.propertyNames->stack, stack, static_cast<unsigned>(PropertyAttribute::DontEnum));
}

void DOMExceptionBase::willMaterializeErrorInfo(JSGlobalObject* globalObject, ErrorInstance* error)
{
    if (auto* domException = dynamicDowncast<Generated::JSDOMException>(error))
        domException->prependStackHeaderIfFramesOnly(globalObject);
}

// A collection formats the frames alone once one of them dies.
void DOMExceptionBase::prependStackHeaderIfFramesOnly(JSGlobalObject* globalObject)
{
    if (!m_stackStringIsFramesOnly || m_errorInfoMaterialized) [[likely]]
        return;
    String header = displayHeader(globalObject);
    if (globalObject->vm().hasPendingTerminationException()) [[unlikely]]
        return;
    auto& stackString = ensureRareData().stackString;
    String stack = tryMakeString(header, stackString);
    Locker locker { cellLock() };
    stackString = stack.isNull() ? WTF::move(header) : WTF::move(stack);
    m_stackStringIsFramesOnly = false;
}

void DOMExceptionBase::prepareProperty(JSCell* cell, JSGlobalObject* globalObject, PropertyName propertyName)
{
    if (isLazilyMaterialized(globalObject->vm(), propertyName)) [[unlikely]]
        uncheckedDowncast<Generated::JSDOMException>(cell)->prependStackHeaderIfFramesOnly(globalObject);
}

bool DOMExceptionBase::getOwnPropertySlot(JSObject* object, JSGlobalObject* globalObject, PropertyName propertyName, PropertySlot& slot)
{
    prepareProperty(object, globalObject, propertyName);
    return Base::getOwnPropertySlot(object, globalObject, propertyName, slot);
}

void DOMExceptionBase::getOwnSpecialPropertyNames(JSObject* object, JSGlobalObject* globalObject, PropertyNameArrayBuilder& propertyNames, DontEnumPropertiesMode mode)
{
    if (mode == DontEnumPropertiesMode::Include)
        uncheckedDowncast<Generated::JSDOMException>(object)->prependStackHeaderIfFramesOnly(globalObject);
    Base::getOwnSpecialPropertyNames(object, globalObject, propertyNames, mode);
}

bool DOMExceptionBase::defineOwnProperty(JSObject* object, JSGlobalObject* globalObject, PropertyName propertyName, const PropertyDescriptor& descriptor, bool shouldThrow)
{
    prepareProperty(object, globalObject, propertyName);
    return Base::defineOwnProperty(object, globalObject, propertyName, descriptor, shouldThrow);
}

bool DOMExceptionBase::put(JSCell* cell, JSGlobalObject* globalObject, PropertyName propertyName, JSValue value, PutPropertySlot& slot)
{
    prepareProperty(cell, globalObject, propertyName);
    return Base::put(cell, globalObject, propertyName, value, slot);
}

bool DOMExceptionBase::deleteProperty(JSCell* cell, JSGlobalObject* globalObject, PropertyName propertyName, DeletePropertySlot& slot)
{
    prepareProperty(cell, globalObject, propertyName);
    return Base::deleteProperty(cell, globalObject, propertyName, slot);
}

String DOMExceptionBase::displayHeader(JSGlobalObject* globalObject)
{
    auto name = displayName(globalObject);
    if (globalObject->vm().hasPendingTerminationException()) [[unlikely]]
        return {};
    return Bun::stackTraceHeaderOnly(name, displayMessage(globalObject));
}

// Read data properties and the DOM attributes without invoking user code.
String DOMExceptionBase::headerPart(JSGlobalObject* globalObject, PropertyName propertyName, JSString* implValue, ASCIILiteral absent)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    JSValue value;
    for (JSObject* object = this; object; object = object->getPrototypeDirect().getObject()) {
        if (object->type() == ProxyObjectType)
            return implValue->tryGetValue().data;
        PropertySlot slot(object, PropertySlot::InternalMethodType::VMInquiry, &vm);
        bool found = object->methodTable()->getOwnPropertySlot(object, globalObject, propertyName, slot);
        if (scope.exception()) [[unlikely]]
            break;
        if (!found)
            continue;
        if (slot.isValue()) {
            value = slot.getValue(globalObject, propertyName);
            break;
        }
        if (dynamicDowncast<WebCore::JSDOMPrototype<Generated::JSDOMException>>(object))
            return implValue->tryGetValue().data;
    }
    String string;
    if (!scope.exception() && value && value.isPrimitive() && !value.isUndefined() && !value.isSymbol())
        string = value.toWTFString(globalObject);
    if (scope.exception()) [[unlikely]] {
        (void)scope.tryClearException();
        return absent;
    }
    return string.isNull() ? String(absent) : WTF::move(string);
}

String DOMExceptionBase::displayName(JSGlobalObject* globalObject)
{
    return headerPart(globalObject, globalObject->vm().propertyNames->name, static_cast<Generated::JSDOMException*>(this)->m_name.get(), "Error"_s);
}

String DOMExceptionBase::displayMessage(JSGlobalObject* globalObject)
{
    return headerPart(globalObject, globalObject->vm().propertyNames->message, static_cast<Generated::JSDOMException*>(this)->m_message.get(), ""_s);
}

} // namespace Bun::Bindgen

namespace WebCore {
using namespace JSC;

void reportException(JSGlobalObject* lexicalGlobalObject, JSC::Exception* exception, CachedScript* cachedScript, bool fromModule, ExceptionDetails* exceptionDetails)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    RELEASE_ASSERT(vm.currentThreadIsHoldingAPILock());
    if (vm.isTerminationException(exception))
        return;

    // We can declare a TopExceptionScope here because we will clear the exception below if it's
    // not a TerminationException. If it's a TerminationException, it'll remain sticky in
    // the VM, but we have the check above to ensure that we do not re-enter this scope.
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);

    ErrorHandlingScope errorScope(lexicalGlobalObject->vm());

    // auto callStack = Inspector::createScriptCallStackFromException(lexicalGlobalObject, exception);
    (void)scope.tryClearException();
    vm.clearLastException();

    int lineNumber = 0;
    int columnNumber = 0;
    String exceptionSourceURL;

    // The listener's realm can be a node:vm context, which isn't a Zig::GlobalObject.
    Zig::GlobalObject::reportUncaughtExceptionAtEventLoop(lexicalGlobalObject, exception);
    RETURN_IF_EXCEPTION(scope, );

    if (exceptionDetails) {
        auto errorMessage = retrieveErrorMessage(*lexicalGlobalObject, vm, exception->value(), scope);
        exceptionDetails->message = errorMessage;
        exceptionDetails->lineNumber = lineNumber;
        exceptionDetails->columnNumber = columnNumber;
        exceptionDetails->sourceURL = exceptionSourceURL;
    }
}

// False if it took a termination: `exception`, or one that ended a handler.
static bool reportAndTakeTermination(JSGlobalObject* globalObject, JSC::Exception* exception)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    ASSERT(exception);
    if (!exception) [[unlikely]]
        return true;
    reportException(globalObject, exception);
    if (auto* pending = scope.exception()) [[unlikely]] {
        ASSERT(vm.isTerminationException(pending));
        exception = pending;
        scope.clearException();
    }
    // The emitter of `process` drops the one that ends a handler of 'uncaughtException', and the request stays.
    bool wasDropped = vm.hasTerminationRequest() && !vm.traps().isDeferringTermination();
    return !vm.isTerminationException(exception) && !wasDropped;
}

extern "C" bool WebCore__reportException(JSGlobalObject* globalObject, EncodedJSValue unthrown)
{
    auto& vm = JSC::getVM(globalObject);
    return reportAndTakeTermination(globalObject, unthrown ? JSC::Exception::create(vm, JSValue::decode(unthrown), JSC::Exception::StackCaptureAction::DoNotCaptureStack) : vm.exceptionForInspection());
}

extern "C" EncodedJSValue JSC__JSObject__call(JSObject* function, JSGlobalObject* globalObject, EncodedJSValue thisValue, const FfiSlice<EncodedJSValue>& arguments)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSValue result = profiledCall(globalObject, ProfilingReason::API, function, getCallData(function), JSValue::decode(thisValue), ArgList(const_cast<EncodedJSValue*>(arguments.ptr), arguments.len));
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(result);
}

// No native code stands between this and the catch clause that the engine looks for, so it can spare the second stack trace.
extern "C" void Bun__Bindgen__throwToCaller(JSGlobalObject* globalObject, EncodedJSValue value)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    scope.throwException(globalObject, JSValue::decode(value));
}

extern "C" EncodedJSValue JSC__JSObject__callOrReport(JSObject* function, JSGlobalObject* globalObject, EncodedJSValue thisValue, const FfiSlice<EncodedJSValue>& arguments, bool& isStopped)
{
    NakedPtr<JSC::Exception> exception;
    JSValue result = profiledCall(globalObject, ProfilingReason::Other, function, getCallData(function), JSValue::decode(thisValue), ArgList(const_cast<EncodedJSValue*>(arguments.ptr), arguments.len), exception);
    if (!exception) [[likely]]
        return JSValue::encode(result);
    isStopped = !reportAndTakeTermination(globalObject, exception);
    return {};
}

String retrieveErrorMessage(JSGlobalObject& lexicalGlobalObject, VM& vm, JSValue exception, TopExceptionScope& topExceptionScope)
{
    // FIXME: <http://webkit.org/b/115087> Web Inspector: WebCore::reportException should not evaluate JavaScript handling exceptions
    // If this is a custom exception object, call toString on it to try and get a nice string representation for the exception.
    String errorMessage;
    if (auto* error = dynamicDowncast<Bun::Bindgen::Generated::JSDOMException>(exception))
        errorMessage = error->displayHeader(&lexicalGlobalObject);
    else if (auto* error = dynamicDowncast<ErrorInstance>(exception))
        errorMessage = error->sanitizedToString(&lexicalGlobalObject);
    else
        errorMessage = exception.toWTFString(&lexicalGlobalObject);

    // We need to clear any new exception that may be thrown in the toString() call above.
    // reportException() is not supposed to be making new exceptions.
    (void)topExceptionScope.tryClearException();
    vm.clearLastException();
    return errorMessage;
}

JSValue createDOMExceptionObject(JSGlobalObject* lexicalGlobalObject, ExceptionCode ec, const String& message)
{
    return Bun::Bindgen::Generated::JSDOMException::createWithCode(lexicalGlobalObject, ec, jsString(getVM(lexicalGlobalObject), message));
}

JSValue createDOMException(JSGlobalObject* lexicalGlobalObject, ExceptionCode ec, const String& message)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    if (vm.hasPendingTerminationException()) [[unlikely]]
        return jsUndefined();

    switch (ec) {
    case ExceptionCode::ExistingExceptionError:
        return jsUndefined();

    // FIXME: Handle other WebIDL exception types.
    case ExceptionCode::TypeError:
        if (message.isEmpty())
            return createTypeError(lexicalGlobalObject);
        return createTypeError(lexicalGlobalObject, message);

    case ExceptionCode::RangeError:
        if (message.isEmpty())
            return createRangeError(lexicalGlobalObject, "Bad value"_s);
        return createRangeError(lexicalGlobalObject, message);

    // WebIDL says ExceptionCode::SyntaxError should be a DOMException named "SyntaxError",
    // but Bun throws a JS SyntaxError here (WebSocket URL validation etc.) and existing
    // code depends on `instanceof SyntaxError`. Intentional divergence from upstream.
    case ExceptionCode::SyntaxError:
    case ExceptionCode::JSSyntaxError:
        if (message.isEmpty())
            return createSyntaxError(lexicalGlobalObject);
        return createSyntaxError(lexicalGlobalObject, message);

    case ExceptionCode::StackOverflowError:
        return createStackOverflowError(lexicalGlobalObject);

    case ExceptionCode::OutOfMemoryError:
        return createOutOfMemoryError(lexicalGlobalObject);

    case ExceptionCode::InvalidThisError:
        return Bun::createInvalidThisError(lexicalGlobalObject, message.isEmpty() ? "Expected this to be of a different type"_s : message);

    case ExceptionCode::CryptoOperationFailedError:
        return Bun::createError(lexicalGlobalObject, Bun::ErrorCode::ERR_CRYPTO_OPERATION_FAILED, message.isEmpty() ? "Crypto operation failed"_s : message);

    default:
        return createDOMExceptionObject(lexicalGlobalObject, ec, message);
    }
    return {};
}

JSValue createDOMException(JSGlobalObject& lexicalGlobalObject, Exception&& exception)
{
    return createDOMException(&lexicalGlobalObject, exception.code(), exception.releaseMessage());
}

void propagateExceptionSlowPath(JSC::JSGlobalObject& lexicalGlobalObject, JSC::ThrowScope& throwScope, Exception&& exception)
{
    throwScope.assertNoExceptionExceptTermination();
    auto jsException = createDOMException(lexicalGlobalObject, WTF::move(exception));
    RETURN_IF_EXCEPTION(throwScope, );
    throwException(&lexicalGlobalObject, throwScope, jsException);
}

template<typename... StringTypes> static String makeArgumentTypeErrorMessage(unsigned argumentIndex, ASCIILiteral argumentName, ASCIILiteral interfaceName, ASCIILiteral functionName, StringTypes... strings)
{
    return makeString(
        "Argument "_s, argumentIndex + 1, " ('"_s, argumentName, "') to "_s,
        functionName ? std::make_tuple(interfaceName, "."_s, functionName) : std::make_tuple("the "_s, interfaceName, " constructor"_s),
        " must be "_s, strings...);
}

JSC::EncodedJSValue throwArgumentMustBeEnumError(JSC::JSGlobalObject& lexicalGlobalObject, JSC::ThrowScope& scope, unsigned argumentIndex, ASCIILiteral argumentName, ASCIILiteral functionInterfaceName, ASCIILiteral functionName, ASCIILiteral expectedValues)
{
    return Bun::throwError(&lexicalGlobalObject, scope, Bun::ErrorCode::ERR_INVALID_ARG_TYPE, makeArgumentTypeErrorMessage(argumentIndex, argumentName, functionInterfaceName, functionName, "one of: "_s, expectedValues));
}

JSC::EncodedJSValue throwArgumentMustBeObjectError(JSC::JSGlobalObject& lexicalGlobalObject, JSC::ThrowScope& scope, unsigned argumentIndex, ASCIILiteral argumentName, ASCIILiteral interfaceName, ASCIILiteral functionName)
{
    return Bun::throwError(&lexicalGlobalObject, scope, Bun::ErrorCode::ERR_INVALID_ARG_TYPE, makeArgumentTypeErrorMessage(argumentIndex, argumentName, interfaceName, functionName, "an object"_s));
}

JSC::EncodedJSValue throwArgumentTypeError(JSC::JSGlobalObject& lexicalGlobalObject, JSC::ThrowScope& scope, unsigned argumentIndex, ASCIILiteral argumentName, ASCIILiteral functionInterfaceName, ASCIILiteral functionName, ASCIILiteral expectedType)
{
    return Bun::throwError(&lexicalGlobalObject, scope, Bun::ErrorCode::ERR_INVALID_ARG_TYPE, makeArgumentTypeErrorMessage(argumentIndex, argumentName, functionInterfaceName, functionName, "an instance of "_s, expectedType));
}

JSC::EncodedJSValue throwRequiredMemberTypeError(JSC::JSGlobalObject& lexicalGlobalObject, JSC::ThrowScope& scope, ASCIILiteral memberName, ASCIILiteral dictionaryName, ASCIILiteral expectedType)
{
    // Only reached when a required member is absent, which Node reports as
    // ERR_MISSING_OPTION; a member that is present but ill-typed throws from the
    // converter with ERR_INVALID_ARG_TYPE instead.
    return Bun::throwError(&lexicalGlobalObject, scope, Bun::ErrorCode::ERR_MISSING_OPTION, makeString("Member "_s, dictionaryName, '.', memberName, " is required and must be an instance of "_s, expectedType));
}

JSC::EncodedJSValue throwDictionaryMemberTypeError(JSC::JSGlobalObject& lexicalGlobalObject, JSC::ThrowScope& scope, ASCIILiteral memberName, ASCIILiteral dictionaryName, ASCIILiteral expectedType)
{
    return Bun::throwError(&lexicalGlobalObject, scope, Bun::ErrorCode::ERR_INVALID_ARG_TYPE, makeString("Member "_s, dictionaryName, '.', memberName, " must be an instance of "_s, expectedType));
}

JSC::EncodedJSValue throwConstructorScriptExecutionContextUnavailableError(JSC::JSGlobalObject& lexicalGlobalObject, JSC::ThrowScope& scope, ASCIILiteral interfaceName)
{
    return throwVMError(&lexicalGlobalObject, scope, createReferenceError(&lexicalGlobalObject, makeString(interfaceName, " constructor associated execution context is unavailable"_s)));
}

void throwSequenceTypeError(JSC::JSGlobalObject& lexicalGlobalObject, JSC::ThrowScope& scope, ASCIILiteral functionName, ASCIILiteral argumentName)
{
    if (functionName && argumentName) {
        Bun::throwError(&lexicalGlobalObject, scope, Bun::ErrorCode::ERR_ARG_NOT_ITERABLE, makeString(functionName, ": "_s, argumentName, " is not iterable."_s));
    } else {
        Bun::throwError(&lexicalGlobalObject, scope, Bun::ErrorCode::ERR_INVALID_ARG_TYPE, "Value is not a sequence"_s);
    }
}

void throwNonFiniteTypeError(JSGlobalObject& lexicalGlobalObject, JSC::ThrowScope& scope)
{
    throwTypeError(&lexicalGlobalObject, scope, "The provided value is non-finite"_s);
}

JSC::EncodedJSValue rejectPromiseWithGetterTypeError(JSC::JSGlobalObject& lexicalGlobalObject, const JSC::ClassInfo* classInfo, JSC::PropertyName attributeName)
{
    return createRejectedPromiseWithTypeError(lexicalGlobalObject, JSC::makeDOMAttributeGetterTypeErrorMessage(classInfo->className, String(attributeName.uid())), RejectedPromiseWithTypeErrorCause::NativeGetter);
}

String makeThisTypeErrorMessage(ASCIILiteral interfaceName, ASCIILiteral functionName)
{
    return makeString("Can only call "_s, interfaceName, '.', functionName, " on instances of "_s, interfaceName);
}

EncodedJSValue throwThisTypeError(JSC::JSGlobalObject& lexicalGlobalObject, JSC::ThrowScope& scope, ASCIILiteral interfaceName, ASCIILiteral attributeName)
{
    scope.throwException(&lexicalGlobalObject, Bun::createInvalidThisError(&lexicalGlobalObject, makeThisTypeErrorMessage(interfaceName, attributeName)));
    return {};
}

NEVER_INLINE EncodedJSValue throwThisTypeError(JSC::JSGlobalObject& lexicalGlobalObject, ASCIILiteral interfaceName, ASCIILiteral functionName)
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(&lexicalGlobalObject));
    return throwThisTypeError(lexicalGlobalObject, scope, interfaceName, functionName);
}

NEVER_INLINE EncodedJSValue throwThisTypeError(JSC::JSGlobalObject& lexicalGlobalObject, ASCIILiteral message)
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(&lexicalGlobalObject));
    return Bun::throwError(&lexicalGlobalObject, scope, Bun::ErrorCode::ERR_INVALID_THIS, message);
}

NEVER_INLINE void throwSetterTypeError(JSC::JSGlobalObject& lexicalGlobalObject, const JSC::ClassInfo* classInfo, JSC::PropertyName attributeName)
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(&lexicalGlobalObject));
    JSC::throwDOMAttributeSetterTypeError(&lexicalGlobalObject, scope, classInfo, attributeName);
}

NEVER_INLINE EncodedJSValue throwNotEnoughArgumentsError(JSC::JSGlobalObject& lexicalGlobalObject)
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(&lexicalGlobalObject));
    throwException(&lexicalGlobalObject, scope, createNotEnoughArgumentsErrorBun(&lexicalGlobalObject));
    return {};
}

JSC::EncodedJSValue rejectPromiseWithThisTypeError(DeferredPromise& promise, ASCIILiteral interfaceName, ASCIILiteral methodName)
{
    promise.reject(ExceptionCode::InvalidThisError, makeThisTypeErrorMessage(interfaceName, methodName));
    return JSValue::encode(jsUndefined());
}

JSC::EncodedJSValue rejectPromiseWithThisTypeError(JSC::JSGlobalObject& lexicalGlobalObject, ASCIILiteral interfaceName, ASCIILiteral methodName)
{
    return createRejectedPromiseWithTypeError(lexicalGlobalObject, makeThisTypeErrorMessage(interfaceName, methodName), RejectedPromiseWithTypeErrorCause::InvalidThis);
}

} // namespace WebCore
