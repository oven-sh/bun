/*
 * Copyright (C) 2013-2021 Apple Inc. All rights reserved.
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

#include "config.h"
#include "JSPromiseConstructor.h"

#include "AOTBuiltinModules.h"
#include "AOTSavedFrame.h"
#include "AggregateError.h"
#include "BuiltinNames.h"
#include "CachedCall.h"
#include "GetterSetter.h"
#include "IteratorOperations.h"
#include "InterpreterInlines.h"
#include "JSCBuiltins.h"
#include "JSCInlines.h"
#include "JSFunctionWithFields.h"
#include "JSMicrotask.h"
#include "JSPromise.h"
#include "JSPromiseCombinatorsContext.h"
#include "JSPromiseCombinatorsGlobalContext.h"
#include "JSPromisePrototype.h"
#include "Microtask.h"
#include "MicrotaskQueueInlines.h"
#include "ObjectConstructor.h"
#include "VMInlines.h"

namespace JSC {

STATIC_ASSERT_IS_TRIVIALLY_DESTRUCTIBLE(JSPromiseConstructor);
JSC_DECLARE_HOST_FUNCTION(promiseConstructorFuncResolve);
static JSC_DECLARE_HOST_FUNCTION(promiseConstructorFuncReject);
static JSC_DECLARE_HOST_FUNCTION(promiseConstructorFuncWithResolvers);
static JSC_DECLARE_HOST_FUNCTION(promiseConstructorFuncAny);
static JSC_DECLARE_HOST_FUNCTION(promiseConstructorFuncRace);
static JSC_DECLARE_HOST_FUNCTION(promiseConstructorFuncAll);
static JSC_DECLARE_HOST_FUNCTION(promiseConstructorFuncAllSettled);
static JSC_DECLARE_HOST_FUNCTION(promiseConstructorFuncAllKeyed);
static JSC_DECLARE_HOST_FUNCTION(promiseConstructorFuncAllSettledKeyed);
static JSC_DECLARE_HOST_FUNCTION(promiseConstructorFuncIsPromise);

}

#include "JSPromiseConstructor.lut.h"

namespace JSC {

const ClassInfo JSPromiseConstructor::s_info = { "Function"_s, &Base::s_info, &promiseConstructorTable, nullptr, CREATE_METHOD_TABLE(JSPromiseConstructor) };

/* Source for JSPromiseConstructor.lut.h
@begin promiseConstructorTable
  resolve         promiseConstructorFuncResolve        DontEnum|Function 1 PromiseConstructorResolveIntrinsic
  reject          promiseConstructorFuncReject         DontEnum|Function 1 PromiseConstructorRejectIntrinsic
  race            promiseConstructorFuncRace           DontEnum|Function 1
  all             promiseConstructorFuncAll            DontEnum|Function 1
  allSettled      promiseConstructorFuncAllSettled     DontEnum|Function 1
  any             promiseConstructorFuncAny            DontEnum|Function 1
  withResolvers   promiseConstructorFuncWithResolvers  DontEnum|Function 0
@end
*/

JSPromiseConstructor* JSPromiseConstructor::create(VM& vm, Structure* structure, JSPromisePrototype* promisePrototype)
{
    JSGlobalObject* globalObject = structure->realm();
    BuiltinCode code = promiseConstructorPromiseConstructorCodeGenerator(vm);
    JSPromiseConstructor* constructor = nullptr;
#if ENABLE(AOT)
    if (!code.executable) {
        if (NativeExecutable* compiled = AOT::builtinExecutable(globalObject, code.id))
            constructor = new (NotNull, allocateCell<JSPromiseConstructor>(vm)) JSPromiseConstructor(vm, compiled, globalObject, structure);
        else
            code.executable = linkBuiltinCodeFromText(vm, code);
    }
#endif
    if (!constructor)
        constructor = new (NotNull, allocateCell<JSPromiseConstructor>(vm)) JSPromiseConstructor(vm, code.executable, globalObject, structure);
    constructor->finishCreation(vm, promisePrototype);
#if USE(BUN_JSC_ADDITIONS)
    constructor->addOwnInternalSlots(vm, globalObject);
#endif
    return constructor;
}

Structure* JSPromiseConstructor::createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
{
    return Structure::create(vm, globalObject, prototype, TypeInfo(JSFunctionType, StructureFlags), info());
}

JSPromiseConstructor::JSPromiseConstructor(VM& vm, FunctionExecutable* executable, JSGlobalObject* globalObject, Structure* structure)
    : Base(vm, executable, globalObject, structure)
{
}

JSPromiseConstructor::JSPromiseConstructor(VM& vm, NativeExecutable* executable, JSGlobalObject* globalObject, Structure* structure)
    : Base(vm, executable, globalObject, structure)
{
}

void JSPromiseConstructor::finishCreation(VM& vm, JSPromisePrototype* promisePrototype)
{
    Base::finishCreation(vm);
    putDirectWithoutTransition(vm, vm.propertyNames->prototype, promisePrototype, PropertyAttribute::DontEnum | PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly);

    JSGlobalObject* globalObject = this->realm();

    putDirectNonIndexAccessorWithoutTransition(vm, vm.propertyNames->speciesSymbol, globalObject->promiseSpeciesGetterSetter(), PropertyAttribute::Accessor | PropertyAttribute::ReadOnly | PropertyAttribute::DontEnum);
    JSC_BUILTIN_FUNCTION_WITHOUT_TRANSITION(vm.propertyNames->tryKeyword, promiseConstructorTryCodeGenerator, static_cast<unsigned>(PropertyAttribute::DontEnum));

    if (Options::usePromiseIsPromise())
        JSC_NATIVE_FUNCTION_WITHOUT_TRANSITION("isPromise"_s, promiseConstructorFuncIsPromise, static_cast<unsigned>(PropertyAttribute::DontEnum), 1, ImplementationVisibility::Public);

    if (Options::useAwaitDictionary()) {
        JSC_NATIVE_FUNCTION_WITHOUT_TRANSITION("allKeyed"_s, promiseConstructorFuncAllKeyed, static_cast<unsigned>(PropertyAttribute::DontEnum), 1, ImplementationVisibility::Public);
        JSC_NATIVE_FUNCTION_WITHOUT_TRANSITION("allSettledKeyed"_s, promiseConstructorFuncAllSettledKeyed, static_cast<unsigned>(PropertyAttribute::DontEnum), 1, ImplementationVisibility::Public);
    }
}

#if USE(BUN_JSC_ADDITIONS)
// Restore @resolve and @reject private properties on the Promise constructor.
// These were removed in the WebKit Promise C++ migration (7598b7e88cc0) but are needed
// for Bun's builtins which use Promise.$resolve() and Promise.$reject() patterns.
void JSPromiseConstructor::addOwnInternalSlots(VM& vm, JSGlobalObject* globalObject)
{
    // Use the standard promiseConstructorFuncResolve for @resolve.
    // InternalPromisePrototype now has @then (via addOwnInternalSlots), so Promise.$resolve().$then()
    // works correctly even when Promise.resolve() returns an InternalPromise.
    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(vm.propertyNames->builtinNames().resolvePrivateName(), promiseConstructorFuncResolve, static_cast<unsigned>(PropertyAttribute::DontEnum), 1, ImplementationVisibility::Private, PromiseConstructorResolveIntrinsic);
    JSC_NATIVE_INTRINSIC_FUNCTION_WITHOUT_TRANSITION(vm.propertyNames->builtinNames().rejectPrivateName(), promiseConstructorFuncReject, static_cast<unsigned>(PropertyAttribute::DontEnum), 1, ImplementationVisibility::Private, PromiseConstructorRejectIntrinsic);
}
#endif

JSC_DEFINE_HOST_FUNCTION(promiseConstructorFuncResolve, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue().toThis(globalObject, ECMAMode::strict());
    JSValue argument = callFrame->argument(0);

    if (!thisValue.isObject()) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "|this| is not an object"_s);

    RELEASE_AND_RETURN(scope, JSValue::encode(JSPromise::promiseResolve(globalObject, asObject(thisValue), argument)));
}

JSC_DEFINE_HOST_FUNCTION(promiseConstructorFuncReject, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue().toThis(globalObject, ECMAMode::strict());
    JSValue argument = callFrame->argument(0);

    if (!thisValue.isObject()) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "|this| is not an object"_s);

    RELEASE_AND_RETURN(scope, JSValue::encode(JSPromise::promiseReject(globalObject, asObject(thisValue), argument)));
}

JSC_DEFINE_HOST_FUNCTION(promiseConstructorFuncWithResolvers, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    JSValue thisValue = callFrame->thisValue().toThis(globalObject, ECMAMode::strict());
    return JSValue::encode(JSPromise::createNewPromiseCapability(globalObject, thisValue));
}

NODELETE static bool isFastPromiseConstructor(JSGlobalObject* globalObject, JSValue value)
{
    if (value != globalObject->promiseConstructor()) [[unlikely]]
        return false;

    if (!globalObject->promiseResolveWatchpointSet().isStillValid()) [[unlikely]]
        return false;

    return true;
}

static ALWAYS_INLINE bool canSkipIntermediatePromise(JSGlobalObject* globalObject, JSValue value)
{
    if (!globalObject->promiseThenWatchpointSet().isStillValid()) [[unlikely]]
        return false;
    if (!value.isCell())
        return true;
    JSCell* cell = value.asCell();
    if (cell->type() == JSPromiseType)
        return false;
    if (!cell->isObject())
        return true;
    return isDefinitelyNonThenable(uncheckedDowncast<JSObject>(cell), globalObject);
}

static ALWAYS_INLINE JSPromise* dynamicCastToPlainPromise(JSGlobalObject* globalObject, JSValue value)
{
    if (!value.isCell())
        return nullptr;
    JSCell* cell = value.asCell();
    if (cell->structureID() != globalObject->promiseStructure()->id()) [[unlikely]]
        return nullptr;
    if (globalObject->promiseSpeciesWatchpointSet().state() != IsWatched) [[unlikely]]
        return nullptr;
    if (!globalObject->promiseThenWatchpointSet().isStillValid()) [[unlikely]]
        return nullptr;
    return uncheckedDowncast<JSPromise>(cell);
}

static ALWAYS_INLINE unsigned vectorLengthHintForCombinator(JSValue promises, PromiseCombinatorMode mode)
{
    if (mode == PromiseCombinatorMode::Keyed) {
        if (!promises.isObject())
            return 0;
        auto* structure = asObject(promises)->structure();
        return std::min<uint64_t>(2 * (static_cast<uint64_t>(structure->inlineSize()) + structure->outOfLineSize()), MAX_STORAGE_VECTOR_LENGTH);
    }
    if (!isJSArray(promises))
        return 0;
    return std::min<unsigned>(uncheckedDowncast<JSArray>(promises)->length(), MAX_STORAGE_VECTOR_LENGTH);
}

static ALWAYS_INLINE void forEachInIterablePromiseCombinatorInput(JSGlobalObject* globalObject, JSValue promises, JSArray* values, NOESCAPE const Invocable<void(VM&, JSGlobalObject*, JSValue, uint64_t)> auto& callback)
{
    uint64_t index = 0;
    forEachInIterable(globalObject, promises, [&](VM& vm, JSGlobalObject* globalObject, JSValue value) {
        auto scope = DECLARE_THROW_SCOPE(vm);

        values->putDirectIndex(globalObject, index, jsUndefined());
        RETURN_IF_EXCEPTION(scope, void());

        scope.release();
        callback(vm, globalObject, value, index++);
    });
}

// https://tc39.es/proposal-await-dictionary/#sec-performpromiseallkeyed
// |values| is [key0, value0, key1, value1, ...], and the index passed to |callback| is that of the value.
static ALWAYS_INLINE void forEachInKeyedPromiseCombinatorInput(JSGlobalObject* globalObject, JSValue promises, JSArray* values, NOESCAPE const Invocable<void(VM&, JSGlobalObject*, JSValue, uint64_t)> auto& callback)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (!promises.isObject()) [[unlikely]] {
        throwTypeError(globalObject, scope, "Keyed promise combinators require that the first argument be an object"_s);
        return;
    }
    JSObject* object = asObject(promises);

    PropertyNameArrayBuilder properties(vm, PropertyNameMode::StringsAndSymbols, PrivateSymbolMode::Exclude);
    object->methodTable()->getOwnPropertyNames(object, globalObject, properties, DontEnumPropertiesMode::Include);
    RETURN_IF_EXCEPTION(scope, void());

    uint64_t index = 0;
    size_t numProperties = properties.size();
    for (size_t i = 0; i < numProperties; ++i) {
        const auto& propertyName = properties[i];
        ASSERT(!propertyName.isPrivateName());

        PropertySlot slot(object, PropertySlot::InternalMethodType::GetOwnProperty);
        bool hasProperty = object->methodTable()->getOwnPropertySlot(object, globalObject, propertyName, slot);
        RETURN_IF_EXCEPTION(scope, void());
        if (!hasProperty)
            continue;
        if (slot.attributes() & PropertyAttribute::DontEnum)
            continue;

        JSValue value;
        if (!slot.isTaintedByOpaqueObject()) [[likely]]
            value = slot.getValue(globalObject, propertyName);
        else
            value = object->get(globalObject, propertyName);
        RETURN_IF_EXCEPTION(scope, void());

        values->putDirectIndex(globalObject, index, identifierToJSValue(vm, propertyName));
        RETURN_IF_EXCEPTION(scope, void());
        values->putDirectIndex(globalObject, index + 1, jsUndefined());
        RETURN_IF_EXCEPTION(scope, void());

        callback(vm, globalObject, value, index + 1);
        RETURN_IF_EXCEPTION(scope, void());
        index += 2;
    }
}

template<PromiseCombinatorMode mode>
static ALWAYS_INLINE void forEachInPromiseCombinatorInput(JSGlobalObject* globalObject, JSValue promises, JSArray* values, NOESCAPE const Invocable<void(VM&, JSGlobalObject*, JSValue, uint64_t)> auto& callback)
{
    if constexpr (mode == PromiseCombinatorMode::Iterable)
        forEachInIterablePromiseCombinatorInput(globalObject, promises, values, callback);
    else
        forEachInKeyedPromiseCombinatorInput(globalObject, promises, values, callback);
}

// https://tc39.es/proposal-await-dictionary/#sec-createkeyedpromisecombinatorresultobject
static JSObject* createKeyedPromiseCombinatorResultObject(JSGlobalObject* globalObject, JSArray* entries)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    // FIXME: Use putOwnDataPropertyBatching to reduce structure transitions and out-of-line storage reallocations.
    JSObject* result = constructEmptyObject(vm, globalObject->nullPrototypeObjectStructure());
    unsigned length = entries->length();
    ASSERT(!(length % 2));
    for (unsigned i = 0; i < length; i += 2) {
        auto propertyName = entries->getDirectIndex(globalObject, i).toPropertyKey(globalObject);
        RETURN_IF_EXCEPTION(scope, { });
        JSValue value = entries->getDirectIndex(globalObject, i + 1);
        RETURN_IF_EXCEPTION(scope, { });
        result->putDirectMayBeIndex(globalObject, propertyName, value);
        RETURN_IF_EXCEPTION(scope, { });
    }
    return result;
}

static JSObject* promiseCombinatorResult(JSGlobalObject* globalObject, JSPromiseCombinatorsGlobalContext* globalContext)
{
    auto* values = uncheckedDowncast<JSArray>(globalContext->values());
    if (globalContext->mode() == PromiseCombinatorMode::Iterable) [[likely]]
        return values;
    return createKeyedPromiseCombinatorResultObject(globalObject, values);
}

void resolvePromiseCombinator(JSGlobalObject* globalObject, JSPromiseCombinatorsGlobalContext* globalContext)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* result = promiseCombinatorResult(globalObject, globalContext);
    RETURN_IF_EXCEPTION(scope, void());

    scope.release();
    uncheckedDowncast<JSPromise>(globalContext->promise())->resolve(globalObject, vm, result);
}

static void resolvePromiseCombinatorSlow(JSGlobalObject* globalObject, JSPromiseCombinatorsGlobalContext* globalContext, JSValue resolve)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* result = promiseCombinatorResult(globalObject, globalContext);
    RETURN_IF_EXCEPTION(scope, void());

    auto resolveArguments = WTF::toArray<EncodedJSValue>({
        JSValue::encode(result),
    });
    auto resolveCallData = getCallDataInline(resolve);
    scope.release();
    call(globalObject, resolve, resolveCallData, jsUndefined(), ArgList { resolveArguments.data(), resolveArguments.size() });
}

static JSObject* promiseRaceSlow(JSGlobalObject* globalObject, CallFrame* callFrame, JSValue thisValue)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto [promise, resolve, reject] = JSPromise::newPromiseCapability(globalObject, thisValue);
    RETURN_IF_EXCEPTION(scope, { });

    auto callReject = [&](JSValue exception) -> void {
        auto rejectArguments = WTF::toArray<EncodedJSValue>({
            JSValue::encode(exception),
        });
        auto rejectCallData = getCallDataInline(reject);
        scope.release();
        call(globalObject, reject, rejectCallData, jsUndefined(), ArgList { rejectArguments.data(), rejectArguments.size() });
    };
    auto callRejectWithScopeException = [&]() -> void {
        Exception* exception = scope.exception();
        ASSERT(exception);
        TRY_CLEAR_EXCEPTION(scope, void());
        callReject(exception->value());
    };

    JSValue promiseResolveValue = thisValue.get(globalObject, vm.propertyNames->resolve);
    if (scope.exception()) [[unlikely]] {
        callRejectWithScopeException();
        return promise;
    }

    if (!promiseResolveValue.isCallable()) [[unlikely]] {
        callReject(createTypeError(globalObject, "Promise resolve is not a function"_s));
        return promise;
    }
    CallData promiseResolveCallData = getCallDataInline(promiseResolveValue);
    ASSERT(promiseResolveCallData.type != CallData::Type::None);

    std::optional<CachedCall> cachedCallHolder;
    CachedCall* cachedCall = CachedCall::tryEmplace(cachedCallHolder, globalObject, promiseResolveValue.getObject(), promiseResolveCallData, 1);
    if (scope.exception()) [[unlikely]] {
        callRejectWithScopeException();
        return promise;
    }

    JSValue iterable = callFrame->argument(0);
    forEachInIterable(globalObject, iterable, [&](VM& vm, JSGlobalObject* globalObject, JSValue value) {
        auto scope = DECLARE_THROW_SCOPE(vm);

        JSValue nextPromise;
        if (cachedCall) [[likely]] {
            nextPromise = cachedCall->callWithArguments(globalObject, thisValue, value);
            RETURN_IF_EXCEPTION(scope, void());
        } else {
            auto arguments = WTF::toArray<EncodedJSValue>({
                JSValue::encode(value),
            });
            nextPromise = call(globalObject, promiseResolveValue, promiseResolveCallData, thisValue, ArgList { arguments.data(), arguments.size() });
            RETURN_IF_EXCEPTION(scope, void());
        }
        ASSERT(nextPromise);

        JSValue then = nextPromise.get(globalObject, vm.propertyNames->then);
        RETURN_IF_EXCEPTION(scope, void());
        CallData thenCallData = getCallDataInline(then);
        if (thenCallData.type == CallData::Type::None) [[unlikely]] {
            throwTypeError(globalObject, scope, "then is not a function"_s);
            return;
        }
        auto thenArguments = WTF::toArray<EncodedJSValue>({
            JSValue::encode(resolve),
            JSValue::encode(reject),
        });
        scope.release();
        call(globalObject, then, thenCallData, nextPromise, ArgList { thenArguments.data(), thenArguments.size() });
    });

    if (scope.exception()) [[unlikely]]
        callRejectWithScopeException();

    return promise;
}
JSC_DEFINE_HOST_FUNCTION(promiseConstructorFuncRace, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue().toThis(globalObject, ECMAMode::strict());

    if (!thisValue.isObject()) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "|this| is not an object"_s);

    if (!isFastPromiseConstructor(globalObject, thisValue)) [[unlikely]]
        RELEASE_AND_RETURN(scope, JSValue::encode(promiseRaceSlow(globalObject, callFrame, thisValue)));

    auto* promise = JSPromise::create(vm, globalObject->promiseStructure());

    auto callReject = [&]() -> void {
        Exception* exception = scope.exception();
        ASSERT(exception);
        TRY_CLEAR_EXCEPTION(scope, void());
        scope.release();
        promise->reject(vm, exception);
    };

    JSValue iterable = callFrame->argument(0);
    JSFunction* resolve = nullptr;
    JSFunction* reject = nullptr;
    forEachInIterable(globalObject, iterable, [&](VM& vm, JSGlobalObject* globalObject, JSValue value) {
        auto scope = DECLARE_THROW_SCOPE(vm);

        if (auto* plainPromise = dynamicCastToPlainPromise(globalObject, value)) [[likely]] {
            scope.release();
            plainPromise->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::PromiseRaceResolveJob, promise, promise);
            return;
        }

        if (canSkipIntermediatePromise(globalObject, value)) {
            scope.release();
            globalObject->queueMicrotask(vm, InternalMicrotask::PromiseRaceResolveJob, static_cast<uint8_t>(JSPromise::Status::Fulfilled), promise, value, promise);
            return;
        }

        JSPromise* nextPromise = JSPromise::resolvedPromise(globalObject, value);
        RETURN_IF_EXCEPTION(scope, void());

        if (nextPromise->isThenFastAndNonObservable()) [[likely]] {
            auto* constructor = promiseSpeciesConstructor(globalObject, nextPromise);
            RETURN_IF_EXCEPTION(scope, void());
            if (constructor == globalObject->promiseConstructor()) [[likely]] {
                scope.release();
                nextPromise->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::PromiseRaceResolveJob, promise, promise);
                return;
            }
        }

        if (!resolve || !reject)
            std::tie(resolve, reject) = promise->createFirstResolvingFunctions(vm, globalObject);
        JSValue then = nextPromise->get(globalObject, vm.propertyNames->then);
        RETURN_IF_EXCEPTION(scope, void());
        CallData thenCallData = getCallDataInline(then);
        if (thenCallData.type == CallData::Type::None) [[unlikely]] {
            throwTypeError(globalObject, scope, "then is not a function"_s);
            return;
        }
        auto thenArguments = WTF::toArray<EncodedJSValue>({
            JSValue::encode(resolve),
            JSValue::encode(reject),
        });
        scope.release();
        call(globalObject, then, thenCallData, nextPromise, ArgList { thenArguments.data(), thenArguments.size() });
    });

    if (scope.exception()) [[unlikely]]
        callReject();

    return JSValue::encode(promise);
}

template<PromiseCombinatorMode mode>
static JSObject* promiseAllSlow(JSGlobalObject* globalObject, JSValue thisValue, unsigned vectorLengthHint, NOESCAPE const auto& forEachElement)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto [promise, resolve, reject] = JSPromise::newPromiseCapability(globalObject, thisValue);
    RETURN_IF_EXCEPTION(scope, { });

    auto callReject = [&](JSValue exception) -> void {
        auto rejectArguments = WTF::toArray<EncodedJSValue>({
            JSValue::encode(exception),
        });
        auto rejectCallData = getCallDataInline(reject);
        scope.release();
        call(globalObject, reject, rejectCallData, jsUndefined(), ArgList { rejectArguments.data(), rejectArguments.size() });
    };
    auto callRejectWithScopeException = [&]() -> void {
        Exception* exception = scope.exception();
        ASSERT(exception);
        TRY_CLEAR_EXCEPTION(scope, void());
        callReject(exception->value());
    };

    JSValue promiseResolveValue = thisValue.get(globalObject, vm.propertyNames->resolve);
    if (scope.exception()) [[unlikely]] {
        callRejectWithScopeException();
        return promise;
    }

    if (!promiseResolveValue.isCallable()) [[unlikely]] {
        callReject(createTypeError(globalObject, "Promise resolve is not a function"_s));
        return promise;
    }
    CallData promiseResolveCallData = getCallDataInline(promiseResolveValue);
    ASSERT(promiseResolveCallData.type != CallData::Type::None);

    std::optional<CachedCall> cachedCallHolder;
    CachedCall* cachedCall = CachedCall::tryEmplace(cachedCallHolder, globalObject, promiseResolveValue.getObject(), promiseResolveCallData, 1);
    if (scope.exception()) [[unlikely]] {
        callRejectWithScopeException();
        return promise;
    }

    JSArray* values = JSArray::tryCreate(vm, globalObject->arrayStructureForIndexingTypeDuringAllocation(ArrayWithContiguous), 0, vectorLengthHint);
    if (!values) [[unlikely]] {
        callReject(createOutOfMemoryError(globalObject));
        return promise;
    }

    JSPromiseCombinatorsGlobalContext* globalContext = JSPromiseCombinatorsGlobalContext::create(vm, promise, values, 1, mode);

    forEachElement(values, [&](VM& vm, JSGlobalObject* globalObject, JSValue value, uint64_t index) {
        auto scope = DECLARE_THROW_SCOPE(vm);

        JSValue nextPromise;
        if (cachedCall) [[likely]] {
            nextPromise = cachedCall->callWithArguments(globalObject, thisValue, value);
            RETURN_IF_EXCEPTION(scope, void());
        } else {
            auto arguments = WTF::toArray<EncodedJSValue>({
                JSValue::encode(value),
            });
            nextPromise = call(globalObject, promiseResolveValue, promiseResolveCallData, thisValue, ArgList { arguments.data(), arguments.size() });
            RETURN_IF_EXCEPTION(scope, void());
        }
        ASSERT(nextPromise);

        globalContext->setRemainingElementsCount(globalContext->remainingElementsCount() + 1);

        JSPromiseCombinatorsContext* context = JSPromiseCombinatorsContext::create(vm, globalContext, index);

        auto* onFulfilled = JSFunctionWithFields::create(vm, globalObject, vm.promiseAllSlowFulfillFunctionExecutable());
        onFulfilled->setField(vm, JSFunctionWithFields::Field::PromiseAllContext, context);
        onFulfilled->setField(vm, JSFunctionWithFields::Field::PromiseAllResolve, resolve);

        JSValue then = nextPromise.get(globalObject, vm.propertyNames->then);
        RETURN_IF_EXCEPTION(scope, void());
        CallData thenCallData = getCallDataInline(then);
        if (thenCallData.type == CallData::Type::None) [[unlikely]] {
            throwTypeError(globalObject, scope, "then is not a function"_s);
            return;
        }

        auto thenArguments = WTF::toArray<EncodedJSValue>({
            JSValue::encode(onFulfilled),
            JSValue::encode(reject),
        });
        scope.release();
        call(globalObject, then, thenCallData, nextPromise, ArgList { thenArguments.data(), thenArguments.size() });
    });

    if (scope.exception()) [[unlikely]] {
        callRejectWithScopeException();
        return promise;
    }

    uint32_t count = globalContext->remainingElementsCount() - 1;
    globalContext->setRemainingElementsCount(count);
    if (!count) {
        resolvePromiseCombinatorSlow(globalObject, globalContext, resolve);
        if (scope.exception()) [[unlikely]] {
            callRejectWithScopeException();
            return promise;
        }
    }

    return promise;
}

template<PromiseCombinatorMode mode>
static JSObject* promiseAllSlow(JSGlobalObject* globalObject, CallFrame* callFrame, JSValue thisValue)
{
    JSValue promises = callFrame->argument(0);
    return promiseAllSlow<mode>(globalObject, thisValue, vectorLengthHintForCombinator(promises, mode), [&](JSArray* values, const auto& visit) {
        forEachInPromiseCombinatorInput<mode>(globalObject, promises, values, visit);
    });
}

template<PromiseCombinatorMode mode>
static ALWAYS_INLINE EncodedJSValue promiseAll(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue().toThis(globalObject, ECMAMode::strict());

    if (!thisValue.isObject()) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "|this| is not an object"_s);

    if (!isFastPromiseConstructor(globalObject, thisValue)) [[unlikely]]
        RELEASE_AND_RETURN(scope, JSValue::encode(promiseAllSlow<mode>(globalObject, callFrame, thisValue)));

    auto* promise = JSPromise::create(vm, globalObject->promiseStructure());

    auto callReject = [&]() -> void {
        Exception* exception = scope.exception();
        ASSERT(exception);
        TRY_CLEAR_EXCEPTION(scope, void());
        scope.release();
        promise->reject(vm, exception);
    };

    JSValue promises = callFrame->argument(0);
    JSArray* values = JSArray::tryCreate(vm, globalObject->arrayStructureForIndexingTypeDuringAllocation(ArrayWithContiguous), 0, vectorLengthHintForCombinator(promises, mode));
    if (!values) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        callReject();
        return JSValue::encode(promise);
    }

    JSPromiseCombinatorsGlobalContext* globalContext = JSPromiseCombinatorsGlobalContext::create(vm, promise, values, 1, mode);

    JSFunction* onRejected = nullptr;

    forEachInPromiseCombinatorInput<mode>(globalObject, promises, values, [&](VM& vm, JSGlobalObject* globalObject, JSValue value, uint64_t index) {
        auto scope = DECLARE_THROW_SCOPE(vm);

        if (auto* plainPromise = dynamicCastToPlainPromise(globalObject, value)) [[likely]] {
            globalContext->setRemainingElementsCount(globalContext->remainingElementsCount() + 1);
            scope.release();
            plainPromise->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::PromiseAllResolveJob, globalContext, jsNumber(index));
            return;
        }

        if (canSkipIntermediatePromise(globalObject, value)) {
            globalContext->setRemainingElementsCount(globalContext->remainingElementsCount() + 1);
            scope.release();
            globalObject->queueMicrotask(vm, InternalMicrotask::PromiseAllResolveJob, static_cast<uint8_t>(JSPromise::Status::Fulfilled), globalContext, value, jsNumber(index));
            return;
        }

        JSPromise* nextPromise = JSPromise::resolvedPromise(globalObject, value);
        RETURN_IF_EXCEPTION(scope, void());

        globalContext->setRemainingElementsCount(globalContext->remainingElementsCount() + 1);

        if (nextPromise->isThenFastAndNonObservable()) [[likely]] {
            auto* constructor = promiseSpeciesConstructor(globalObject, nextPromise);
            RETURN_IF_EXCEPTION(scope, void());
            if (constructor == globalObject->promiseConstructor()) [[likely]] {
                scope.release();
                nextPromise->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::PromiseAllResolveJob, globalContext, jsNumber(index));
                return;
            }
        }

        if (!onRejected)
            onRejected = promise->createFirstRejectFunction(vm, globalObject);
        JSValue then = nextPromise->get(globalObject, vm.propertyNames->then);
        RETURN_IF_EXCEPTION(scope, void());
        CallData thenCallData = getCallDataInline(then);
        if (thenCallData.type == CallData::Type::None) [[unlikely]] {
            throwTypeError(globalObject, scope, "then is not a function"_s);
            return;
        }

        JSPromiseCombinatorsContext* context = JSPromiseCombinatorsContext::create(vm, globalContext, index);
        auto* onFulfilled = JSFunctionWithFields::create(vm, globalObject, vm.promiseAllFulfillFunctionExecutable());
        onFulfilled->setField(vm, JSFunctionWithFields::Field::PromiseAllContext, context);

        auto thenArguments = WTF::toArray<EncodedJSValue>({
            JSValue::encode(onFulfilled),
            JSValue::encode(onRejected),
        });
        scope.release();
        call(globalObject, then, thenCallData, nextPromise, ArgList { thenArguments.data(), thenArguments.size() });
    });

    if (scope.exception()) [[unlikely]] {
        callReject();
        return JSValue::encode(promise);
    }

    uint32_t count = globalContext->remainingElementsCount() - 1;
    globalContext->setRemainingElementsCount(count);
    if (!count) {
        resolvePromiseCombinator(globalObject, globalContext);
        if (scope.exception()) [[unlikely]] {
            callReject();
            return JSValue::encode(promise);
        }
    }

    return JSValue::encode(promise);
}

JSC_DEFINE_HOST_FUNCTION(promiseConstructorFuncAll, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    return promiseAll<PromiseCombinatorMode::Iterable>(globalObject, callFrame);
}

JSC_DEFINE_HOST_FUNCTION(promiseConstructorFuncAllKeyed, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    return promiseAll<PromiseCombinatorMode::Keyed>(globalObject, callFrame);
}

#if ENABLE(AOT)
static ALWAYS_INLINE bool isDirectCall(uint32_t directCalls, uint64_t index)
{
    static_assert(AOT::SavedFrame::maxCombinatorElements == sizeof(directCalls) * 8);
    return index < AOT::SavedFrame::maxCombinatorElements && (directCalls >> index & 1);
}

static JSPromise* promiseOfDirectCall(JSGlobalObject* globalObject, VM& vm, JSValue result)
{
    if (result.isCell()) {
        JSCell* cell = result.asCell();
        if (cell->type() == JSPromiseType)
            return uncheckedDowncast<JSPromise>(cell);
        if (cell->classInfo() == AOT::SavedFrame::info())
            return uncheckedDowncast<AOT::SavedFrame>(cell)->ensurePromise(globalObject, vm);
    }
    JSPromise* promise = JSPromise::create(vm, globalObject->promiseStructure());
    promise->fulfill(vm, result);
    return promise;
}

static bool tryAddDirectCallWithoutPromise(JSGlobalObject* globalObject, VM& vm, JSPromiseCombinatorsGlobalContext* globalContext, uint32_t index, JSValue result)
{
    if (!globalObject->promiseThenWatchpointSet().isStillValid() || globalObject->promiseSpeciesWatchpointSet().state() != IsWatched) [[unlikely]]
        return false;

    if (result.isCell()) {
        JSCell* cell = result.asCell();
        if (cell->type() == JSPromiseType)
            return false;
        if (cell->classInfo() == AOT::SavedFrame::info()) {
            auto* savedFrame = uncheckedDowncast<AOT::SavedFrame>(cell);
            if (savedFrame->promise())
                return false;
            globalContext->setRemainingElementsCount(globalContext->remainingElementsCount() + 1);
            savedFrame->setCombinatorElement(vm, globalContext, index);
            return true;
        }
    }

    globalContext->setRemainingElementsCount(globalContext->remainingElementsCount() + 1);
    globalObject->queueMicrotask(vm, InternalMicrotask::PromiseAllResolveJob, static_cast<uint8_t>(JSPromise::Status::Fulfilled), globalContext, result, jsNumber(index));
    return true;
}

static JSPromise* promiseAllOfElementsFast(JSGlobalObject* globalObject, VM& vm, std::span<const EncodedJSValue> elements, uint32_t directCalls)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* promise = JSPromise::create(vm, globalObject->promiseStructure());

    auto callReject = [&]() -> void {
        Exception* exception = scope.exception();
        ASSERT(exception);
        TRY_CLEAR_EXCEPTION(scope, void());
        scope.release();
        promise->reject(vm, exception);
    };

    const unsigned numberOfElements = static_cast<unsigned>(elements.size());
    JSArray* values = JSArray::tryCreate(vm, globalObject->arrayStructureForIndexingTypeDuringAllocation(ArrayWithContiguous), numberOfElements, numberOfElements);
    if (!values) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        callReject();
        return promise;
    }
    const bool hasContiguousValues = hasContiguous(values->indexingType());
    if (hasContiguousValues) [[likely]] {
        auto slots = values->butterfly()->contiguous();
        for (unsigned index = 0; index < numberOfElements; ++index)
            slots.at(values, index).setWithoutWriteBarrier(jsUndefined());
    }

    JSPromiseCombinatorsGlobalContext* globalContext = JSPromiseCombinatorsGlobalContext::create(vm, promise, values, 1);

    JSFunction* onRejected = nullptr;

    auto addElement = [&](uint64_t index, JSValue value) {
        auto scope = DECLARE_THROW_SCOPE(vm);

        if (!hasContiguousValues) [[unlikely]] {
            values->putDirectIndex(globalObject, index, jsUndefined());
            RETURN_IF_EXCEPTION(scope, void());
        }

        if (auto* plainPromise = dynamicCastToPlainPromise(globalObject, value)) [[likely]] {
            globalContext->setRemainingElementsCount(globalContext->remainingElementsCount() + 1);
            scope.release();
            plainPromise->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::PromiseAllResolveJob, globalContext, jsNumber(index));
            return;
        }

        if (isDirectCall(directCalls, index)) {
            if (tryAddDirectCallWithoutPromise(globalObject, vm, globalContext, static_cast<uint32_t>(index), value))
                return;
            value = promiseOfDirectCall(globalObject, vm, value);
        } else if (canSkipIntermediatePromise(globalObject, value)) {
            globalContext->setRemainingElementsCount(globalContext->remainingElementsCount() + 1);
            scope.release();
            globalObject->queueMicrotask(vm, InternalMicrotask::PromiseAllResolveJob, static_cast<uint8_t>(JSPromise::Status::Fulfilled), globalContext, value, jsNumber(index));
            return;
        }

        JSPromise* nextPromise = JSPromise::resolvedPromise(globalObject, value);
        RETURN_IF_EXCEPTION(scope, void());

        globalContext->setRemainingElementsCount(globalContext->remainingElementsCount() + 1);

        if (nextPromise->isThenFastAndNonObservable()) [[likely]] {
            auto* constructor = promiseSpeciesConstructor(globalObject, nextPromise);
            RETURN_IF_EXCEPTION(scope, void());
            if (constructor == globalObject->promiseConstructor()) [[likely]] {
                scope.release();
                nextPromise->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::PromiseAllResolveJob, globalContext, jsNumber(index));
                return;
            }
        }

        if (!onRejected)
            onRejected = promise->createFirstRejectFunction(vm, globalObject);
        JSValue then = nextPromise->get(globalObject, vm.propertyNames->then);
        RETURN_IF_EXCEPTION(scope, void());
        CallData thenCallData = getCallDataInline(then);
        if (thenCallData.type == CallData::Type::None) [[unlikely]] {
            throwTypeError(globalObject, scope, "then is not a function"_s);
            return;
        }

        JSPromiseCombinatorsContext* context = JSPromiseCombinatorsContext::create(vm, globalContext, index);
        auto* onFulfilled = JSFunctionWithFields::create(vm, globalObject, vm.promiseAllFulfillFunctionExecutable());
        onFulfilled->setField(vm, JSFunctionWithFields::Field::PromiseAllContext, context);

        auto thenArguments = WTF::toArray<EncodedJSValue>({
            JSValue::encode(onFulfilled),
            JSValue::encode(onRejected),
        });
        scope.release();
        call(globalObject, then, thenCallData, nextPromise, ArgList { thenArguments.data(), thenArguments.size() });
    };

    for (uint64_t index = 0; index < elements.size(); ++index) {
        addElement(index, JSValue::decode(elements[index]));
        if (scope.exception()) [[unlikely]] {
            callReject();
            return promise;
        }
    }

    uint32_t count = globalContext->remainingElementsCount() - 1;
    globalContext->setRemainingElementsCount(count);
    if (!count) {
        scope.release();
        promise->resolve(globalObject, vm, values);
        if (scope.exception()) [[unlikely]] {
            callReject();
            return promise;
        }
    }

    return promise;
}

JSPromise* promiseAllOfElements(JSGlobalObject* globalObject, std::span<const EncodedJSValue> elements, uint32_t directCalls)
{
    VM& vm = globalObject->vm();

    if (isFastPromiseConstructor(globalObject, globalObject->promiseConstructor())) [[likely]]
        return promiseAllOfElementsFast(globalObject, vm, elements, directCalls);

    auto forEachElement = [&](JSArray* values, const auto& visit) {
        auto scope = DECLARE_THROW_SCOPE(vm);
        for (uint64_t index = 0; index < elements.size(); ++index) {
            JSValue element = JSValue::decode(elements[index]);
            if (isDirectCall(directCalls, index))
                element = promiseOfDirectCall(globalObject, vm, element);
            values->putDirectIndex(globalObject, index, jsUndefined());
            RETURN_IF_EXCEPTION(scope, void());
            visit(vm, globalObject, element, index);
            RETURN_IF_EXCEPTION(scope, void());
        }
    };
    JSObject* promise = promiseAllSlow<PromiseCombinatorMode::Iterable>(globalObject, globalObject->promiseConstructor(), static_cast<unsigned>(elements.size()), forEachElement);
    return promise ? uncheckedDowncast<JSPromise>(promise) : nullptr;
}
#endif

JSC_DEFINE_HOST_FUNCTION(promiseAllFulfillFunction, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* callee = uncheckedDowncast<JSFunctionWithFields>(callFrame->jsCallee());
    auto* context = dynamicDowncast<JSPromiseCombinatorsContext>(callee->getField(JSFunctionWithFields::Field::PromiseAllContext));
    if (!context) [[unlikely]]
        return JSValue::encode(jsUndefined());

    callee->setField(vm, JSFunctionWithFields::Field::PromiseAllContext, jsNull());

    auto* globalContext = context->globalContext();
    auto* values = uncheckedDowncast<JSArray>(globalContext->values());

    JSValue value = callFrame->argument(0);
    uint64_t index = context->index();

    values->putDirectIndex(globalObject, index, value);
    RETURN_IF_EXCEPTION(scope, { });

    uint32_t count = globalContext->remainingElementsCount() - 1;
    globalContext->setRemainingElementsCount(count);
    if (!count) {
        scope.release();
        resolvePromiseCombinator(globalObject, globalContext);
    }

    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(promiseAllSlowFulfillFunction, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* callee = uncheckedDowncast<JSFunctionWithFields>(callFrame->jsCallee());
    auto* context = dynamicDowncast<JSPromiseCombinatorsContext>(callee->getField(JSFunctionWithFields::Field::PromiseAllContext));
    if (!context) [[unlikely]]
        return JSValue::encode(jsUndefined());

    JSValue resolve = callee->getField(JSFunctionWithFields::Field::PromiseAllResolve);

    callee->setField(vm, JSFunctionWithFields::Field::PromiseAllContext, jsNull());
    callee->setField(vm, JSFunctionWithFields::Field::PromiseAllResolve, jsNull());

    auto* globalContext = context->globalContext();
    auto* values = uncheckedDowncast<JSArray>(globalContext->values());

    JSValue value = callFrame->argument(0);
    uint64_t index = context->index();

    values->putDirectIndex(globalObject, index, value);
    RETURN_IF_EXCEPTION(scope, { });

    uint32_t count = globalContext->remainingElementsCount() - 1;
    globalContext->setRemainingElementsCount(count);
    if (!count) {
        scope.release();
        resolvePromiseCombinatorSlow(globalObject, globalContext, resolve);
    }

    return JSValue::encode(jsUndefined());
}

template<PromiseCombinatorMode mode>
static JSObject* promiseAllSettledSlow(JSGlobalObject* globalObject, CallFrame* callFrame, JSValue thisValue)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto [promise, resolve, reject] = JSPromise::newPromiseCapability(globalObject, thisValue);
    RETURN_IF_EXCEPTION(scope, { });

    auto callReject = [&](JSValue exception) -> void {
        auto rejectArguments = WTF::toArray<EncodedJSValue>({
            JSValue::encode(exception),
        });
        auto rejectCallData = getCallDataInline(reject);
        scope.release();
        call(globalObject, reject, rejectCallData, jsUndefined(), ArgList { rejectArguments.data(), rejectArguments.size() });
    };
    auto callRejectWithScopeException = [&]() -> void {
        Exception* exception = scope.exception();
        ASSERT(exception);
        TRY_CLEAR_EXCEPTION(scope, void());
        callReject(exception->value());
    };

    JSValue promiseResolveValue = thisValue.get(globalObject, vm.propertyNames->resolve);
    if (scope.exception()) [[unlikely]] {
        callRejectWithScopeException();
        return promise;
    }

    if (!promiseResolveValue.isCallable()) [[unlikely]] {
        callReject(createTypeError(globalObject, "Promise resolve is not a function"_s));
        return promise;
    }
    CallData promiseResolveCallData = getCallDataInline(promiseResolveValue);
    ASSERT(promiseResolveCallData.type != CallData::Type::None);

    std::optional<CachedCall> cachedCallHolder;
    CachedCall* cachedCall = CachedCall::tryEmplace(cachedCallHolder, globalObject, promiseResolveValue.getObject(), promiseResolveCallData, 1);
    if (scope.exception()) [[unlikely]] {
        callRejectWithScopeException();
        return promise;
    }

    JSValue promises = callFrame->argument(0);
    JSArray* values = JSArray::tryCreate(vm, globalObject->arrayStructureForIndexingTypeDuringAllocation(ArrayWithContiguous), 0, vectorLengthHintForCombinator(promises, mode));
    if (!values) [[unlikely]] {
        callReject(createOutOfMemoryError(globalObject));
        return promise;
    }

    JSPromiseCombinatorsGlobalContext* globalContext = JSPromiseCombinatorsGlobalContext::create(vm, resolve, values, 1, mode);

    forEachInPromiseCombinatorInput<mode>(globalObject, promises, values, [&](VM& vm, JSGlobalObject* globalObject, JSValue value, uint64_t index) {
        auto scope = DECLARE_THROW_SCOPE(vm);

        JSValue nextPromise;
        if (cachedCall) [[likely]] {
            nextPromise = cachedCall->callWithArguments(globalObject, thisValue, value);
            RETURN_IF_EXCEPTION(scope, void());
        } else {
            auto arguments = WTF::toArray<EncodedJSValue>({
                JSValue::encode(value),
            });
            nextPromise = call(globalObject, promiseResolveValue, promiseResolveCallData, thisValue, ArgList { arguments.data(), arguments.size() });
            RETURN_IF_EXCEPTION(scope, void());
        }
        ASSERT(nextPromise);

        globalContext->setRemainingElementsCount(globalContext->remainingElementsCount() + 1);

        JSPromiseCombinatorsContext* context = JSPromiseCombinatorsContext::create(vm, globalContext, index);

        auto* onFulfilled = JSFunctionWithFields::create(vm, globalObject, vm.promiseAllSettledSlowFulfillFunctionExecutable());
        onFulfilled->setField(vm, JSFunctionWithFields::Field::PromiseAllSettledContext, context);

        auto* onRejected = JSFunctionWithFields::create(vm, globalObject, vm.promiseAllSettledSlowRejectFunctionExecutable());
        onRejected->setField(vm, JSFunctionWithFields::Field::PromiseAllSettledContext, context);

        onFulfilled->setField(vm, JSFunctionWithFields::Field::PromiseAllSettledOther, onRejected);
        onRejected->setField(vm, JSFunctionWithFields::Field::PromiseAllSettledOther, onFulfilled);

        JSValue then = nextPromise.get(globalObject, vm.propertyNames->then);
        RETURN_IF_EXCEPTION(scope, void());
        CallData thenCallData = getCallDataInline(then);
        if (thenCallData.type == CallData::Type::None) [[unlikely]] {
            throwTypeError(globalObject, scope, "then is not a function"_s);
            return;
        }

        auto thenArguments = WTF::toArray<EncodedJSValue>({
            JSValue::encode(onFulfilled),
            JSValue::encode(onRejected),
        });
        scope.release();
        call(globalObject, then, thenCallData, nextPromise, ArgList { thenArguments.data(), thenArguments.size() });
    });

    if (scope.exception()) [[unlikely]] {
        callRejectWithScopeException();
        return promise;
    }

    uint32_t count = globalContext->remainingElementsCount() - 1;
    globalContext->setRemainingElementsCount(count);
    if (!count) {
        resolvePromiseCombinatorSlow(globalObject, globalContext, resolve);
        if (scope.exception()) [[unlikely]] {
            callRejectWithScopeException();
            return promise;
        }
    }

    return promise;
}

template<PromiseCombinatorMode mode>
static ALWAYS_INLINE EncodedJSValue promiseAllSettled(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue().toThis(globalObject, ECMAMode::strict());

    if (!thisValue.isObject()) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "|this| is not an object"_s);

    if (!isFastPromiseConstructor(globalObject, thisValue)) [[unlikely]]
        RELEASE_AND_RETURN(scope, JSValue::encode(promiseAllSettledSlow<mode>(globalObject, callFrame, thisValue)));

    auto* promise = JSPromise::create(vm, globalObject->promiseStructure());

    auto callReject = [&]() -> void {
        Exception* exception = scope.exception();
        ASSERT(exception);
        TRY_CLEAR_EXCEPTION(scope, void());
        scope.release();
        promise->reject(vm, exception);
    };

    JSValue promises = callFrame->argument(0);
    JSArray* values = JSArray::tryCreate(vm, globalObject->arrayStructureForIndexingTypeDuringAllocation(ArrayWithContiguous), 0, vectorLengthHintForCombinator(promises, mode));
    if (!values) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        callReject();
        return JSValue::encode(promise);
    }

    JSPromiseCombinatorsGlobalContext* globalContext = JSPromiseCombinatorsGlobalContext::create(vm, promise, values, 1, mode);

    forEachInPromiseCombinatorInput<mode>(globalObject, promises, values, [&](VM& vm, JSGlobalObject* globalObject, JSValue value, uint64_t index) {
        auto scope = DECLARE_THROW_SCOPE(vm);

        if (auto* plainPromise = dynamicCastToPlainPromise(globalObject, value)) [[likely]] {
            globalContext->setRemainingElementsCount(globalContext->remainingElementsCount() + 1);
            scope.release();
            plainPromise->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::PromiseAllSettledResolveJob, globalContext, jsNumber(index));
            return;
        }

        if (canSkipIntermediatePromise(globalObject, value)) {
            globalContext->setRemainingElementsCount(globalContext->remainingElementsCount() + 1);
            scope.release();
            globalObject->queueMicrotask(vm, InternalMicrotask::PromiseAllSettledResolveJob, static_cast<uint8_t>(JSPromise::Status::Fulfilled), globalContext, value, jsNumber(index));
            return;
        }

        JSPromise* nextPromise = JSPromise::resolvedPromise(globalObject, value);
        RETURN_IF_EXCEPTION(scope, void());

        globalContext->setRemainingElementsCount(globalContext->remainingElementsCount() + 1);

        if (nextPromise->isThenFastAndNonObservable()) [[likely]] {
            auto* constructor = promiseSpeciesConstructor(globalObject, nextPromise);
            RETURN_IF_EXCEPTION(scope, void());
            if (constructor == globalObject->promiseConstructor()) [[likely]] {
                scope.release();
                nextPromise->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::PromiseAllSettledResolveJob, globalContext, jsNumber(index));
                return;
            }
        }

        JSPromiseCombinatorsContext* context = JSPromiseCombinatorsContext::create(vm, globalContext, index);
        auto* onFulfilled = JSFunctionWithFields::create(vm, globalObject, vm.promiseAllSettledFulfillFunctionExecutable());
        onFulfilled->setField(vm, JSFunctionWithFields::Field::PromiseAllSettledContext, context);

        auto* onRejected = JSFunctionWithFields::create(vm, globalObject, vm.promiseAllSettledRejectFunctionExecutable());
        onRejected->setField(vm, JSFunctionWithFields::Field::PromiseAllSettledContext, context);

        onFulfilled->setField(vm, JSFunctionWithFields::Field::PromiseAllSettledOther, onRejected);
        onRejected->setField(vm, JSFunctionWithFields::Field::PromiseAllSettledOther, onFulfilled);

        JSValue then = nextPromise->get(globalObject, vm.propertyNames->then);
        RETURN_IF_EXCEPTION(scope, void());
        CallData thenCallData = getCallDataInline(then);
        if (thenCallData.type == CallData::Type::None) [[unlikely]] {
            throwTypeError(globalObject, scope, "then is not a function"_s);
            return;
        }

        auto thenArguments = WTF::toArray<EncodedJSValue>({
            JSValue::encode(onFulfilled),
            JSValue::encode(onRejected),
        });
        scope.release();
        call(globalObject, then, thenCallData, nextPromise, ArgList { thenArguments.data(), thenArguments.size() });
    });

    if (scope.exception()) [[unlikely]] {
        callReject();
        return JSValue::encode(promise);
    }

    uint32_t count = globalContext->remainingElementsCount() - 1;
    globalContext->setRemainingElementsCount(count);
    if (!count) {
        resolvePromiseCombinator(globalObject, globalContext);
        if (scope.exception()) [[unlikely]] {
            callReject();
            return JSValue::encode(promise);
        }
    }

    return JSValue::encode(promise);
}

JSC_DEFINE_HOST_FUNCTION(promiseConstructorFuncAllSettled, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    return promiseAllSettled<PromiseCombinatorMode::Iterable>(globalObject, callFrame);
}

JSC_DEFINE_HOST_FUNCTION(promiseConstructorFuncAllSettledKeyed, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    return promiseAllSettled<PromiseCombinatorMode::Keyed>(globalObject, callFrame);
}

JSC_DEFINE_HOST_FUNCTION(promiseAllSettledFulfillFunction, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* callee = uncheckedDowncast<JSFunctionWithFields>(callFrame->jsCallee());
    auto* context = dynamicDowncast<JSPromiseCombinatorsContext>(callee->getField(JSFunctionWithFields::Field::PromiseAllSettledContext));
    if (!context) [[unlikely]]
        return JSValue::encode(jsUndefined());

    auto* other = dynamicDowncast<JSFunctionWithFields>(callee->getField(JSFunctionWithFields::Field::PromiseAllSettledOther));
    if (!other) [[unlikely]]
        return JSValue::encode(jsUndefined());

    callee->setField(vm, JSFunctionWithFields::Field::PromiseAllSettledContext, jsNull());
    callee->setField(vm, JSFunctionWithFields::Field::PromiseAllSettledOther, jsNull());
    other->setField(vm, JSFunctionWithFields::Field::PromiseAllSettledContext, jsNull());
    other->setField(vm, JSFunctionWithFields::Field::PromiseAllSettledOther, jsNull());

    auto* globalContext = context->globalContext();
    auto* values = uncheckedDowncast<JSArray>(globalContext->values());

    JSValue value = callFrame->argument(0);
    uint64_t index = context->index();

    JSObject* resultObject = createPromiseAllSettledFulfilledResult(globalObject, value);

    values->putDirectIndex(globalObject, index, resultObject);
    RETURN_IF_EXCEPTION(scope, { });

    uint32_t count = globalContext->remainingElementsCount() - 1;
    globalContext->setRemainingElementsCount(count);
    if (!count) {
        scope.release();
        resolvePromiseCombinator(globalObject, globalContext);
    }

    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(promiseAllSettledRejectFunction, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* callee = uncheckedDowncast<JSFunctionWithFields>(callFrame->jsCallee());
    auto* context = dynamicDowncast<JSPromiseCombinatorsContext>(callee->getField(JSFunctionWithFields::Field::PromiseAllSettledContext));
    if (!context) [[unlikely]]
        return JSValue::encode(jsUndefined());

    auto* other = dynamicDowncast<JSFunctionWithFields>(callee->getField(JSFunctionWithFields::Field::PromiseAllSettledOther));
    if (!other) [[unlikely]]
        return JSValue::encode(jsUndefined());

    callee->setField(vm, JSFunctionWithFields::Field::PromiseAllSettledContext, jsNull());
    callee->setField(vm, JSFunctionWithFields::Field::PromiseAllSettledOther, jsNull());
    other->setField(vm, JSFunctionWithFields::Field::PromiseAllSettledContext, jsNull());
    other->setField(vm, JSFunctionWithFields::Field::PromiseAllSettledOther, jsNull());

    auto* globalContext = context->globalContext();
    auto* values = uncheckedDowncast<JSArray>(globalContext->values());

    JSValue reason = callFrame->argument(0);
    uint64_t index = context->index();

    JSObject* resultObject = createPromiseAllSettledRejectedResult(globalObject, reason);

    values->putDirectIndex(globalObject, index, resultObject);
    RETURN_IF_EXCEPTION(scope, { });

    uint32_t count = globalContext->remainingElementsCount() - 1;
    globalContext->setRemainingElementsCount(count);
    if (!count) {
        scope.release();
        resolvePromiseCombinator(globalObject, globalContext);
    }

    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(promiseAllSettledSlowFulfillFunction, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* callee = uncheckedDowncast<JSFunctionWithFields>(callFrame->jsCallee());
    auto* context = dynamicDowncast<JSPromiseCombinatorsContext>(callee->getField(JSFunctionWithFields::Field::PromiseAllSettledContext));
    if (!context) [[unlikely]]
        return JSValue::encode(jsUndefined());

    auto* other = dynamicDowncast<JSFunctionWithFields>(callee->getField(JSFunctionWithFields::Field::PromiseAllSettledOther));
    if (!other) [[unlikely]]
        return JSValue::encode(jsUndefined());

    callee->setField(vm, JSFunctionWithFields::Field::PromiseAllSettledContext, jsNull());
    callee->setField(vm, JSFunctionWithFields::Field::PromiseAllSettledOther, jsNull());
    other->setField(vm, JSFunctionWithFields::Field::PromiseAllSettledContext, jsNull());
    other->setField(vm, JSFunctionWithFields::Field::PromiseAllSettledOther, jsNull());

    auto* globalContext = context->globalContext();
    auto* values = uncheckedDowncast<JSArray>(globalContext->values());
    JSValue resolve = globalContext->promise();

    JSValue value = callFrame->argument(0);
    uint64_t index = context->index();

    JSObject* resultObject = createPromiseAllSettledFulfilledResult(globalObject, value);

    values->putDirectIndex(globalObject, index, resultObject);
    RETURN_IF_EXCEPTION(scope, { });

    uint32_t count = globalContext->remainingElementsCount() - 1;
    globalContext->setRemainingElementsCount(count);
    if (!count) {
        scope.release();
        resolvePromiseCombinatorSlow(globalObject, globalContext, resolve);
    }

    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(promiseAllSettledSlowRejectFunction, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* callee = uncheckedDowncast<JSFunctionWithFields>(callFrame->jsCallee());
    auto* context = dynamicDowncast<JSPromiseCombinatorsContext>(callee->getField(JSFunctionWithFields::Field::PromiseAllSettledContext));
    if (!context) [[unlikely]]
        return JSValue::encode(jsUndefined());

    auto* other = dynamicDowncast<JSFunctionWithFields>(callee->getField(JSFunctionWithFields::Field::PromiseAllSettledOther));
    if (!other) [[unlikely]]
        return JSValue::encode(jsUndefined());

    callee->setField(vm, JSFunctionWithFields::Field::PromiseAllSettledContext, jsNull());
    callee->setField(vm, JSFunctionWithFields::Field::PromiseAllSettledOther, jsNull());
    other->setField(vm, JSFunctionWithFields::Field::PromiseAllSettledContext, jsNull());
    other->setField(vm, JSFunctionWithFields::Field::PromiseAllSettledOther, jsNull());

    auto* globalContext = context->globalContext();
    auto* values = uncheckedDowncast<JSArray>(globalContext->values());
    JSValue resolve = globalContext->promise();

    JSValue reason = callFrame->argument(0);
    uint64_t index = context->index();

    JSObject* resultObject = createPromiseAllSettledRejectedResult(globalObject, reason);
    RETURN_IF_EXCEPTION(scope, { });

    values->putDirectIndex(globalObject, index, resultObject);
    RETURN_IF_EXCEPTION(scope, { });

    uint32_t count = globalContext->remainingElementsCount() - 1;
    globalContext->setRemainingElementsCount(count);
    if (!count) {
        scope.release();
        resolvePromiseCombinatorSlow(globalObject, globalContext, resolve);
    }

    return JSValue::encode(jsUndefined());
}

static constexpr PropertyOffset promiseAllSettledStatusPropertyOffset = 0;
static constexpr PropertyOffset promiseAllSettledValuePropertyOffset = 1;
static constexpr PropertyOffset promiseAllSettledReasonPropertyOffset = 1;

Structure* createPromiseAllSettledFulfilledResultStructure(VM& vm, JSGlobalObject& globalObject)
{
    constexpr unsigned inlineCapacity = 2;
    Structure* structure = globalObject.structureCache().emptyObjectStructureForPrototype(&globalObject, globalObject.objectPrototype(), inlineCapacity);
    PropertyOffset offset;
    structure = Structure::addPropertyTransition(vm, structure, vm.propertyNames->status, 0, offset);
    RELEASE_ASSERT(offset == promiseAllSettledStatusPropertyOffset);
    structure = Structure::addPropertyTransition(vm, structure, vm.propertyNames->value, 0, offset);
    RELEASE_ASSERT(offset == promiseAllSettledValuePropertyOffset);
    return structure;
}

Structure* createPromiseAllSettledRejectedResultStructure(VM& vm, JSGlobalObject& globalObject)
{
    constexpr unsigned inlineCapacity = 2;
    Structure* structure = globalObject.structureCache().emptyObjectStructureForPrototype(&globalObject, globalObject.objectPrototype(), inlineCapacity);
    PropertyOffset offset;
    structure = Structure::addPropertyTransition(vm, structure, vm.propertyNames->status, 0, offset);
    RELEASE_ASSERT(offset == promiseAllSettledStatusPropertyOffset);
    structure = Structure::addPropertyTransition(vm, structure, vm.propertyNames->reason, 0, offset);
    RELEASE_ASSERT(offset == promiseAllSettledReasonPropertyOffset);
    return structure;
}

JSObject* createPromiseAllSettledFulfilledResult(JSGlobalObject* globalObject, JSValue value)
{
    VM& vm = globalObject->vm();
    JSObject* resultObject = constructEmptyObject(vm, globalObject->promiseAllSettledFulfilledResultStructure());
    resultObject->putDirectOffset(vm, promiseAllSettledStatusPropertyOffset, vm.smallStrings.fulfilledString());
    resultObject->putDirectOffset(vm, promiseAllSettledValuePropertyOffset, value);
    return resultObject;
}

JSObject* createPromiseAllSettledRejectedResult(JSGlobalObject* globalObject, JSValue reason)
{
    VM& vm = globalObject->vm();
    JSObject* resultObject = constructEmptyObject(vm, globalObject->promiseAllSettledRejectedResultStructure());
    resultObject->putDirectOffset(vm, promiseAllSettledStatusPropertyOffset, vm.smallStrings.rejectedString());
    resultObject->putDirectOffset(vm, promiseAllSettledReasonPropertyOffset, reason);
    return resultObject;
}

// Promise.any implementation
static JSObject* promiseAnySlow(JSGlobalObject* globalObject, CallFrame* callFrame, JSValue thisValue)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto [promise, resolve, reject] = JSPromise::newPromiseCapability(globalObject, thisValue);
    RETURN_IF_EXCEPTION(scope, { });

    auto callReject = [&](JSValue exception) -> void {
        auto rejectArguments = WTF::toArray<EncodedJSValue>({
            JSValue::encode(exception),
        });
        auto rejectCallData = getCallDataInline(reject);
        scope.release();
        call(globalObject, reject, rejectCallData, jsUndefined(), ArgList { rejectArguments.data(), rejectArguments.size() });
    };
    auto callRejectWithScopeException = [&]() -> void {
        Exception* exception = scope.exception();
        ASSERT(exception);
        TRY_CLEAR_EXCEPTION(scope, void());
        callReject(exception->value());
    };

    JSValue promiseResolveValue = thisValue.get(globalObject, vm.propertyNames->resolve);
    if (scope.exception()) [[unlikely]] {
        callRejectWithScopeException();
        return promise;
    }

    if (!promiseResolveValue.isCallable()) [[unlikely]] {
        callReject(createTypeError(globalObject, "Promise resolve is not a function"_s));
        return promise;
    }
    CallData promiseResolveCallData = getCallDataInline(promiseResolveValue);
    ASSERT(promiseResolveCallData.type != CallData::Type::None);

    std::optional<CachedCall> cachedCallHolder;
    CachedCall* cachedCall = CachedCall::tryEmplace(cachedCallHolder, globalObject, promiseResolveValue.getObject(), promiseResolveCallData, 1);
    if (scope.exception()) [[unlikely]] {
        callRejectWithScopeException();
        return promise;
    }

    JSValue iterable = callFrame->argument(0);
    JSArray* errors = JSArray::tryCreate(vm, globalObject->arrayStructureForIndexingTypeDuringAllocation(ArrayWithContiguous), 0, vectorLengthHintForCombinator(iterable, PromiseCombinatorMode::Iterable));
    if (!errors) [[unlikely]] {
        callReject(createOutOfMemoryError(globalObject));
        return promise;
    }

    JSPromiseCombinatorsGlobalContext* globalContext = JSPromiseCombinatorsGlobalContext::create(vm, promise, errors, 1);

    uint64_t index = 0;

    forEachInIterable(globalObject, iterable, [&](VM& vm, JSGlobalObject* globalObject, JSValue value) {
        auto scope = DECLARE_THROW_SCOPE(vm);

        errors->putDirectIndex(globalObject, index, jsUndefined());
        RETURN_IF_EXCEPTION(scope, void());

        JSValue nextPromise;
        if (cachedCall) [[likely]] {
            nextPromise = cachedCall->callWithArguments(globalObject, thisValue, value);
            RETURN_IF_EXCEPTION(scope, void());
        } else {
            auto arguments = WTF::toArray<EncodedJSValue>({
                JSValue::encode(value),
            });
            nextPromise = call(globalObject, promiseResolveValue, promiseResolveCallData, thisValue, ArgList { arguments.data(), arguments.size() });
            RETURN_IF_EXCEPTION(scope, void());
        }

        globalContext->setRemainingElementsCount(globalContext->remainingElementsCount() + 1);

        JSPromiseCombinatorsContext* context = JSPromiseCombinatorsContext::create(vm, globalContext, index);

        // For Promise.any slow path, use resolve directly as onFulfilled
        auto* onRejected = JSFunctionWithFields::create(vm, globalObject, vm.promiseAnySlowRejectFunctionExecutable());
        onRejected->setField(vm, JSFunctionWithFields::Field::PromiseAnyContext, context);
        onRejected->setField(vm, JSFunctionWithFields::Field::PromiseAnyReject, reject);

        JSValue then = nextPromise.get(globalObject, vm.propertyNames->then);
        RETURN_IF_EXCEPTION(scope, void());
        CallData thenCallData = getCallDataInline(then);
        if (thenCallData.type == CallData::Type::None) [[unlikely]] {
            throwTypeError(globalObject, scope, "then is not a function"_s);
            return;
        }

        auto thenArguments = WTF::toArray<EncodedJSValue>({
            JSValue::encode(resolve),
            JSValue::encode(onRejected),
        });
        scope.release();
        call(globalObject, then, thenCallData, nextPromise, ArgList { thenArguments.data(), thenArguments.size() });
        ++index;
    });

    if (scope.exception()) [[unlikely]] {
        callRejectWithScopeException();
        return promise;
    }

    uint32_t count = globalContext->remainingElementsCount() - 1;
    globalContext->setRemainingElementsCount(count);
    if (!count) {
        auto* aggregateError = createAggregateError(vm, globalObject->errorStructure(ErrorType::AggregateError), errors, String(), jsUndefined());
        callReject(aggregateError);
        if (scope.exception()) [[unlikely]] {
            callRejectWithScopeException();
            return promise;
        }
    }

    return promise;
}

JSC_DEFINE_HOST_FUNCTION(promiseConstructorFuncAny, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue thisValue = callFrame->thisValue().toThis(globalObject, ECMAMode::strict());

    if (!thisValue.isObject()) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "|this| is not an object"_s);

    if (!isFastPromiseConstructor(globalObject, thisValue)) [[unlikely]]
        RELEASE_AND_RETURN(scope, JSValue::encode(promiseAnySlow(globalObject, callFrame, thisValue)));

    auto* promise = JSPromise::create(vm, globalObject->promiseStructure());

    auto callReject = [&]() -> void {
        Exception* exception = scope.exception();
        ASSERT(exception);
        TRY_CLEAR_EXCEPTION(scope, void());
        scope.release();
        promise->reject(vm, exception);
    };

    JSValue resolve;
    JSValue iterable = callFrame->argument(0);
    JSArray* errors = JSArray::tryCreate(vm, globalObject->arrayStructureForIndexingTypeDuringAllocation(ArrayWithContiguous), 0, vectorLengthHintForCombinator(iterable, PromiseCombinatorMode::Iterable));
    if (!errors) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        callReject();
        return JSValue::encode(promise);
    }

    JSPromiseCombinatorsGlobalContext* globalContext = JSPromiseCombinatorsGlobalContext::create(vm, promise, errors, 1);

    uint64_t index = 0;

    forEachInIterable(globalObject, iterable, [&](VM& vm, JSGlobalObject* globalObject, JSValue value) {
        auto scope = DECLARE_THROW_SCOPE(vm);

        errors->putDirectIndex(globalObject, index, jsUndefined());
        RETURN_IF_EXCEPTION(scope, void());

        if (auto* plainPromise = dynamicCastToPlainPromise(globalObject, value)) [[likely]] {
            globalContext->setRemainingElementsCount(globalContext->remainingElementsCount() + 1);
            scope.release();
            plainPromise->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::PromiseAnyResolveJob, globalContext, jsNumber(index));
            ++index;
            return;
        }

        if (canSkipIntermediatePromise(globalObject, value)) {
            globalContext->setRemainingElementsCount(globalContext->remainingElementsCount() + 1);
            scope.release();
            globalObject->queueMicrotask(vm, InternalMicrotask::PromiseAnyResolveJob, static_cast<uint8_t>(JSPromise::Status::Fulfilled), globalContext, value, jsNumber(index));
            ++index;
            return;
        }

        JSPromise* nextPromise = JSPromise::resolvedPromise(globalObject, value);
        RETURN_IF_EXCEPTION(scope, void());

        globalContext->setRemainingElementsCount(globalContext->remainingElementsCount() + 1);

        if (nextPromise->isThenFastAndNonObservable()) [[likely]] {
            auto* constructor = promiseSpeciesConstructor(globalObject, nextPromise);
            RETURN_IF_EXCEPTION(scope, void());
            if (constructor == globalObject->promiseConstructor()) [[likely]] {
                scope.release();
                nextPromise->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::PromiseAnyResolveJob, globalContext, jsNumber(index));
                ++index;
                return;
            }
        }

        // For Promise.any, onFulfilled just resolves the main promise directly
        if (!resolve)
            resolve = promise->createFirstResolveFunction(vm, globalObject);

        JSPromiseCombinatorsContext* context = JSPromiseCombinatorsContext::create(vm, globalContext, index);
        auto* onRejected = JSFunctionWithFields::create(vm, globalObject, vm.promiseAnyRejectFunctionExecutable());
        onRejected->setField(vm, JSFunctionWithFields::Field::PromiseAnyContext, context);

        JSValue then = nextPromise->get(globalObject, vm.propertyNames->then);
        RETURN_IF_EXCEPTION(scope, void());
        CallData thenCallData = getCallDataInline(then);
        if (thenCallData.type == CallData::Type::None) [[unlikely]] {
            throwTypeError(globalObject, scope, "then is not a function"_s);
            return;
        }

        auto thenArguments = WTF::toArray<EncodedJSValue>({
            JSValue::encode(resolve),
            JSValue::encode(onRejected),
        });
        scope.release();
        call(globalObject, then, thenCallData, nextPromise, ArgList { thenArguments.data(), thenArguments.size() });
        ++index;
    });

    if (scope.exception()) [[unlikely]] {
        callReject();
        return JSValue::encode(promise);
    }

    uint32_t count = globalContext->remainingElementsCount() - 1;
    globalContext->setRemainingElementsCount(count);
    if (!count) {
        auto* aggregateError = createAggregateError(vm, globalObject->errorStructure(ErrorType::AggregateError), errors, String(), jsUndefined());
        scope.release();
        promise->reject(vm, aggregateError);
        if (scope.exception()) [[unlikely]] {
            callReject();
            return JSValue::encode(promise);
        }
    }

    return JSValue::encode(promise);
}

JSC_DEFINE_HOST_FUNCTION(promiseAnyRejectFunction, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* callee = uncheckedDowncast<JSFunctionWithFields>(callFrame->jsCallee());
    auto* context = dynamicDowncast<JSPromiseCombinatorsContext>(callee->getField(JSFunctionWithFields::Field::PromiseAnyContext));
    if (!context) [[unlikely]]
        return JSValue::encode(jsUndefined());

    callee->setField(vm, JSFunctionWithFields::Field::PromiseAnyContext, jsNull());

    auto* globalContext = context->globalContext();
    auto* promise = uncheckedDowncast<JSPromise>(globalContext->promise());
    auto* errors = uncheckedDowncast<JSArray>(globalContext->values());

    JSValue reason = callFrame->argument(0);
    uint64_t index = context->index();

    errors->putDirectIndex(globalObject, index, reason);
    RETURN_IF_EXCEPTION(scope, { });

    uint32_t count = globalContext->remainingElementsCount() - 1;
    globalContext->setRemainingElementsCount(count);
    if (!count) {
        auto* aggregateError = createAggregateError(vm, globalObject->errorStructure(ErrorType::AggregateError), errors, String(), jsUndefined());
        scope.release();
        promise->reject(vm, aggregateError);
    }

    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(promiseAnySlowRejectFunction, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* callee = uncheckedDowncast<JSFunctionWithFields>(callFrame->jsCallee());
    auto* context = dynamicDowncast<JSPromiseCombinatorsContext>(callee->getField(JSFunctionWithFields::Field::PromiseAnyContext));
    if (!context) [[unlikely]]
        return JSValue::encode(jsUndefined());

    JSValue reject = callee->getField(JSFunctionWithFields::Field::PromiseAnyReject);

    callee->setField(vm, JSFunctionWithFields::Field::PromiseAnyContext, jsNull());
    callee->setField(vm, JSFunctionWithFields::Field::PromiseAnyReject, jsNull());

    auto* globalContext = context->globalContext();
    auto* errors = uncheckedDowncast<JSArray>(globalContext->values());

    JSValue reason = callFrame->argument(0);
    uint64_t index = context->index();

    errors->putDirectIndex(globalObject, index, reason);
    RETURN_IF_EXCEPTION(scope, { });

    uint32_t count = globalContext->remainingElementsCount() - 1;
    globalContext->setRemainingElementsCount(count);
    if (!count) {
        auto* aggregateError = createAggregateError(vm, globalObject->errorStructure(ErrorType::AggregateError), errors, String(), jsUndefined());
        auto rejectArguments = WTF::toArray<EncodedJSValue>({
            JSValue::encode(aggregateError),
        });
        auto rejectCallData = getCallDataInline(reject);
        scope.release();
        call(globalObject, reject, rejectCallData, jsUndefined(), ArgList { rejectArguments.data(), rejectArguments.size() });
    }

    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(promiseConstructorFuncIsPromise, (JSGlobalObject*, CallFrame* callFrame))
{
    return JSValue::encode(jsBoolean(callFrame->argument(0).inherits<JSPromise>()));
}

} // namespace JSC
