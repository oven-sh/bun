/*
 * Copyright (C) 2015 Yusuke Suzuki <utatane.tea@gmail.com>.
 * Copyright (C) 2016-2017 Apple Inc. All rights reserved.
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
#include "IteratorOperations.h"

#include "AOTPropertyWalk.h"
#include "CachedCall.h"
#include "InterpreterInlines.h"
#include "JSArrayIterator.h"
#include "JSAsyncFromSyncIterator.h"
#include "JSCInlines.h"
#include "JSMap.h"
#include "JSMapIterator.h"
#include "JSSet.h"
#include "JSSetIterator.h"
#include "JSStringIterator.h"
#include "ObjectConstructor.h"
#include "VMEntryScopeInlines.h"

namespace JSC {

static JSValue iteratorNextImpl(JSGlobalObject* globalObject, IterationRecord iterationRecord, JSValue argument)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue iterator = iterationRecord.iterator;
    JSValue nextFunction = iterationRecord.nextMethod;

    auto nextFunctionCallData = JSC::getCallDataInline(nextFunction);
    if (nextFunctionCallData.type == CallData::Type::None)
        return throwTypeError(globalObject, scope);

    auto nextFunctionArguments = WTF::toArray<EncodedJSValue>({
        JSValue::encode(argument),
    });
    JSValue result = call(globalObject, nextFunction, nextFunctionCallData, iterator, ArgList { nextFunctionArguments.data(), argument.isEmpty() ? 0u : 1u });
    RETURN_IF_EXCEPTION(scope, JSValue());

    if (!result.isObject())
        return throwTypeError(globalObject, scope, "Iterator result interface is not an object."_s);

    return result;
}

JSValue iteratorNextWithCachedCall(JSGlobalObject* globalObject, IterationRecord iterationRecord, CachedCall* cachedCall, JSValue argument)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue iterator = iterationRecord.iterator;

    ASSERT(CachedCall::supports(JSC::getCallDataInline(iterationRecord.nextMethod)));

    JSValue result;
    if (argument)
        result = cachedCall->callWithArguments(globalObject, iterator, argument);
    else
        result = cachedCall->callWithArguments(globalObject, iterator);
    RETURN_IF_EXCEPTION(scope, { });

    if (!result.isObject()) [[unlikely]]
        return throwTypeError(globalObject, scope, "Iterator result interface is not an object."_s);

    return result;
}

JSValue iteratorNext(JSGlobalObject* globalObject, IterationRecord iterationRecord, JSValue argument)
{
    return iteratorNextImpl(globalObject, iterationRecord, argument);
}

JSValue iteratorNextExported(JSGlobalObject* globalObject, IterationRecord iterationRecord, JSValue argument)
{
    return iteratorNextImpl(globalObject, iterationRecord, argument);
}

static ALWAYS_INLINE JSValue getFromIteratorResult(JSGlobalObject* globalObject, JSValue iterResult, const Identifier& name)
{
#if ENABLE(AOT)
    if (iterResult.isCell() && AOT::PropertyWalk::isCompiledObject(iterResult.asCell())) {
        JSValue value;
        if (AOT::PropertyWalk::tryGetOwnValue(asObject(iterResult), name.impl(), value) == AOT::PropertyWalk::Presence::Present)
            return value;
    }
#endif
    return iterResult.get(globalObject, name);
}

JSValue iteratorValue(JSGlobalObject* globalObject, JSValue iterResult)
{
    return getFromIteratorResult(globalObject, iterResult, globalObject->vm().propertyNames->value);
}

static bool iteratorCompleteImpl(JSGlobalObject* globalObject, JSValue iterResult)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue done = getFromIteratorResult(globalObject, iterResult, vm.propertyNames->done);
    RETURN_IF_EXCEPTION(scope, true);
    RELEASE_AND_RETURN(scope, done.toBoolean(globalObject));
}

bool iteratorComplete(JSGlobalObject* globalObject, JSValue iterResult)
{
    return iteratorCompleteImpl(globalObject, iterResult);
}

bool iteratorCompleteExported(JSGlobalObject* globalObject, JSValue iterResult)
{
    return iteratorCompleteImpl(globalObject, iterResult);
}

JSValue iteratorStep(JSGlobalObject* globalObject, IterationRecord iterationRecord)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue result = iteratorNext(globalObject, iterationRecord);
    RETURN_IF_EXCEPTION(scope, JSValue());
    bool done = iteratorComplete(globalObject, result);
    RETURN_IF_EXCEPTION(scope, JSValue());
    if (done)
        return jsBoolean(false);
    return result;
}

JSValue iteratorStepWithCachedCall(JSGlobalObject* globalObject, IterationRecord iterationRecord, CachedCall* cachedCall)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue result = iteratorNextWithCachedCall(globalObject, iterationRecord, cachedCall);
    RETURN_IF_EXCEPTION(scope, JSValue());
    bool done = iteratorComplete(globalObject, result);
    RETURN_IF_EXCEPTION(scope, JSValue());
    if (done)
        return jsBoolean(false);
    return result;
}

void iteratorClose(JSGlobalObject* globalObject, JSValue iterator)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    Exception* exception = scope.exception();
    TRY_CLEAR_EXCEPTION(scope, void());

    JSValue returnFunction = iterator.get(globalObject, vm.propertyNames->returnKeyword);
    if (scope.exception()) [[unlikely]] {
        if (exception)
            throwException(globalObject, scope, exception);
        return;
    }

    if (returnFunction.isUndefinedOrNull()) {
        if (exception)
            throwException(globalObject, scope, exception);
        return;
    }

    auto returnFunctionCallData = JSC::getCallDataInline(returnFunction);
    if (returnFunctionCallData.type == CallData::Type::None) {
        if (exception)
            throwException(globalObject, scope, exception);
        else
            throwTypeError(globalObject, scope);
        return;
    }

    JSValue innerResult = call(globalObject, returnFunction, returnFunctionCallData, iterator, ArgList { });

    if (exception) {
        throwException(globalObject, scope, exception);
        return;
    }

    RETURN_IF_EXCEPTION(scope, void());

    if (!innerResult.isObject()) {
        throwTypeError(globalObject, scope, "Iterator result interface is not an object."_s);
        return;
    }
}

Structure* createIteratorResultObjectStructure(VM& vm, JSGlobalObject& globalObject)
{
    constexpr unsigned inlineCapacity = 2;
    Structure* iteratorResultStructure = globalObject.structureCache().emptyObjectStructureForPrototype(&globalObject, globalObject.objectPrototype(), inlineCapacity);
    PropertyOffset offset;
    iteratorResultStructure = Structure::addPropertyTransition(vm, iteratorResultStructure, vm.propertyNames->value, 0, offset);
    RELEASE_ASSERT(offset == iteratorResultObjectValuePropertyOffset);
    iteratorResultStructure = Structure::addPropertyTransition(vm, iteratorResultStructure, vm.propertyNames->done, 0, offset);
    RELEASE_ASSERT(offset == iteratorResultObjectDonePropertyOffset);
    return iteratorResultStructure;
}

JSObject* createIteratorResultObject(JSGlobalObject* globalObject, JSValue value, bool done)
{
    VM& vm = globalObject->vm();
    JSObject* resultObject = constructEmptyObject(vm, globalObject->iteratorResultObjectStructure());
    resultObject->putDirectOffset(vm, iteratorResultObjectValuePropertyOffset, value);
    resultObject->putDirectOffset(vm, iteratorResultObjectDonePropertyOffset, jsBoolean(done));
    return resultObject;
}

bool hasIteratorMethod(JSGlobalObject* globalObject, JSValue value)
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (!value.isObject())
        return false;

    JSObject* object = asObject(value);
    CallData callData;
    JSValue applyMethod = object->getMethod(globalObject, callData, vm.propertyNames->iteratorSymbol, "Symbol.iterator property should be callable"_s);
    RETURN_IF_EXCEPTION(scope, false);

    return !applyMethod.isUndefined();
}

JSValue iteratorMethod(JSGlobalObject* globalObject, JSObject* object)
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    CallData callData;
    JSValue method = object->getMethod(globalObject, callData, vm.propertyNames->iteratorSymbol, "Symbol.iterator property should be callable"_s);
    RETURN_IF_EXCEPTION(scope, jsUndefined());

    return method;
}

IterationRecord iteratorForIterable(JSGlobalObject* globalObject, JSObject* object, JSValue iteratorMethod)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto iteratorMethodCallData = JSC::getCallDataInline(iteratorMethod);
    if (iteratorMethodCallData.type == CallData::Type::None) {
        throwTypeError(globalObject, scope);
        return { };
    }

    ArgList iteratorMethodArguments;
    JSValue iterator = call(globalObject, iteratorMethod, iteratorMethodCallData, object, iteratorMethodArguments);
    RETURN_IF_EXCEPTION(scope, { });

    if (!iterator.isObject()) {
        throwTypeError(globalObject, scope);
        return { };
    }

    JSValue nextMethod = iterator.getObject()->get(globalObject, vm.propertyNames->next);
    RETURN_IF_EXCEPTION(scope, { });

    return { iterator, nextMethod };
}

IterationRecord iteratorForIterable(JSGlobalObject* globalObject, JSValue iterable)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    
    JSValue iteratorFunction = iterable.get(globalObject, vm.propertyNames->iteratorSymbol);
    RETURN_IF_EXCEPTION(scope, { });
    
    auto iteratorFunctionCallData = JSC::getCallDataInline(iteratorFunction);
    if (iteratorFunctionCallData.type == CallData::Type::None) {
        throwTypeError(globalObject, scope);
        return { };
    }

    ArgList iteratorFunctionArguments;
    JSValue iterator = call(globalObject, iteratorFunction, iteratorFunctionCallData, iterable, iteratorFunctionArguments);
    RETURN_IF_EXCEPTION(scope, { });

    if (!iterator.isObject()) {
        throwTypeError(globalObject, scope);
        return { };
    }

    JSValue nextMethod = iterator.getObject()->get(globalObject, vm.propertyNames->next);
    RETURN_IF_EXCEPTION(scope, { });

    return { iterator, nextMethod };
}

IterationRecord iteratorDirect(JSGlobalObject* globalObject, JSValue object)
{
    return { object, object.get(globalObject, globalObject->vm().propertyNames->next) };
}

JSAsyncFromSyncIterator* createAsyncFromSyncIterator(JSGlobalObject* globalObject, JSObject* syncIterator, std::optional<IterationMode> knownMode)
{
    auto& vm = globalObject->vm();
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    IterationMode iterationMode = knownMode ? *knownMode : getIterationMode(vm, globalObject, syncIterator, globalObject->iteratorProtoSymbolIteratorFunction());

    // Fast* modes drive the iterator directly, never calling its `next`, so only fetch `next` for Generic mode.
    JSValue nextMethod = jsUndefined();
    if (iterationMode == IterationMode::Generic) {
        nextMethod = syncIterator->get(globalObject, vm.propertyNames->next);
        RETURN_IF_EXCEPTION(throwScope, { });
    }

    return JSAsyncFromSyncIterator::create(vm, globalObject->asyncFromSyncIteratorStructure(), syncIterator, nextMethod, iterationMode);
}

static JSObject* fastSyncIteratorForIterable(VM& vm, JSGlobalObject* globalObject, JSValue iterable, JSValue symbolIterator, std::optional<IterationMode>& reuseMode)
{
    IterationMode mode = getIterationMode(vm, globalObject, iterable, symbolIterator);
    switch (mode) {
    // Containers: @@iterator allocates a fresh primordial iterator; construct it directly.
    case IterationMode::FastArray:
        return JSArrayIterator::create(vm, globalObject->arrayIteratorStructure(), uncheckedDowncast<JSObject>(iterable.asCell()), IterationKind::Values);
    case IterationMode::FastMap:
        return JSMapIterator::create(vm, globalObject->mapIteratorStructure(), uncheckedDowncast<JSMap>(iterable.asCell()), IterationKind::Entries);
    case IterationMode::FastSet:
        return JSSetIterator::create(vm, globalObject->setIteratorStructure(), uncheckedDowncast<JSSet>(iterable.asCell()), IterationKind::Values);
    case IterationMode::FastString:
        // A primitive string container: @@iterator allocates a fresh primordial JSStringIterator.
        return JSStringIterator::create(vm, globalObject->stringIteratorStructure(), asString(iterable));
    // Iterators: @@iterator returns the iterator itself; reuse it.
    case IterationMode::FastArrayValues:
    case IterationMode::FastArrayKeys:
    case IterationMode::FastArrayEntries:
    case IterationMode::FastMapKeys:
    case IterationMode::FastMapValues:
    case IterationMode::FastMapEntries:
    case IterationMode::FastSetValues:
    case IterationMode::FastSetEntries:
        reuseMode = mode;
        return uncheckedDowncast<JSObject>(iterable.asCell());
    case IterationMode::FastAsyncGenerator:
    case IterationMode::AsyncFromSync:
    case IterationMode::Generic:
        break;
    }
    return nullptr;
}

JSAsyncFromSyncIterator* createAsyncFromSyncIteratorForIterable(JSGlobalObject* globalObject, JSValue iterable)
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    // iterable may be a primitive (e.g. a string); get()/call() box it per spec.
    JSValue syncMethod = iterable.get(globalObject, vm.propertyNames->iteratorSymbol);
    RETURN_IF_EXCEPTION(scope, { });

    std::optional<IterationMode> reuseMode;
    if (JSObject* fastIterator = fastSyncIteratorForIterable(vm, globalObject, iterable, syncMethod, reuseMode)) [[likely]]
        RELEASE_AND_RETURN(scope, createAsyncFromSyncIterator(globalObject, fastIterator, reuseMode));

    auto callData = getCallData(syncMethod);
    if (callData.type == CallData::Type::None) [[unlikely]] {
        throwTypeError(globalObject, scope, "iterable should have an iterator symbol"_s);
        return { };
    }

    auto iterator = call(globalObject, syncMethod, callData, iterable, { });
    RETURN_IF_EXCEPTION(scope, { });

    auto* iteratorObject = iterator.getObject();
    if (!iteratorObject) [[unlikely]] {
        throwTypeError(globalObject, scope, "iterator method should return an object"_s);
        return { };
    }

    RELEASE_AND_RETURN(scope, createAsyncFromSyncIterator(globalObject, iteratorObject));
}

// The wrapper is never exposed to user code, so its `next` is invariantly %AsyncFromSyncIteratorPrototype%.next.
IterationRecord createAsyncFromSyncIteratorRecord(JSGlobalObject& globalObject, JSValue iterable)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject.vm());
    auto* asyncFromSyncIterator = createAsyncFromSyncIteratorForIterable(&globalObject, iterable);
    RETURN_IF_EXCEPTION(scope, { });
    return { asyncFromSyncIterator, globalObject.asyncFromSyncIteratorPrototypeNextFunction() };
}

// https://tc39.es/ecma262/multipage/abstract-operations.html#sec-getiterator, ASYNC kind
static IterationRecord getAsyncIteratorImpl(JSGlobalObject& globalObject, JSValue iterable)
{
    auto& vm = globalObject.vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* iterableObject = iterable.getObject();
    if (!iterableObject) [[unlikely]] {
        throwTypeError(&globalObject, scope, "iterable should be an object"_s);
        return { };
    }

    CallData callData;
    auto method = iterableObject->getMethod(&globalObject, callData, vm.propertyNames->asyncIteratorSymbol, "asyncIteratorSymbol property should be callable"_s);
    RETURN_IF_EXCEPTION(scope, { });

    if (method.isUndefined())
        RELEASE_AND_RETURN(scope, createAsyncFromSyncIteratorRecord(globalObject, iterable));

    callData = getCallData(method);
    auto iterator = call(&globalObject, method, callData, iterableObject, { });
    RETURN_IF_EXCEPTION(scope, { });

    auto* iteratorObject = iterator.getObject();
    if (!iteratorObject) [[unlikely]] {
        throwTypeError(&globalObject, scope, "iterator method should return an object"_s);
        return { };
    }

    RELEASE_AND_RETURN(scope, iteratorDirect(&globalObject, iterator));
}

IterationRecord getAsyncIterator(JSGlobalObject& globalObject, JSValue iterable)
{
    return getAsyncIteratorImpl(globalObject, iterable);
}

IterationRecord getAsyncIteratorExported(JSGlobalObject& globalObject, JSValue iterable)
{
    return getAsyncIteratorImpl(globalObject, iterable);
}

JSC_DEFINE_HOST_FUNCTION(asyncFromSyncIteratorCreatePrivate, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* syncIterator = callFrame->argument(0).getObject();
    if (!syncIterator) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "Only objects can be wrapped by async-from-sync wrapper"_s);
    RELEASE_AND_RETURN(scope, JSValue::encode(createAsyncFromSyncIterator(globalObject, syncIterator)));
}

IterableValidationResult validateIterable(VM&, JSValue iterable, JSValue symbolIterator)
{
    if (!symbolIterator.isCallable()) [[unlikely]] {
        if (iterable.isNumber())
            return IterableValidationResult::NumberNotIterable;
        if (iterable.isBoolean())
            return IterableValidationResult::BooleanNotIterable;
        if (iterable.isSymbol())
            return IterableValidationResult::SymbolNotIterable;
        if (iterable.isNull())
            return IterableValidationResult::NullNotIterable;
        if (iterable.isUndefined())
            return IterableValidationResult::UndefinedNotIterable;
        if (iterable.isObject())
            return IterableValidationResult::ObjectNotIterable;
        return IterableValidationResult::ValueNotIterable;
    }

    return IterableValidationResult::Valid;
}


ASCIILiteral getIteratorErrorMessage(IterableValidationResult result, JSValue iterable)
{
    switch (result) {
    case IterableValidationResult::NullNotIterable:
        return "null is not an object"_s;
    case IterableValidationResult::UndefinedNotIterable:
        return "undefined is not an object"_s;
    case IterableValidationResult::NumberNotIterable:
        return "number is not iterable"_s;
    case IterableValidationResult::BooleanNotIterable:
        return iterable.asBoolean() ? "true is not iterable"_s : "false is not iterable"_s;
    case IterableValidationResult::SymbolNotIterable:
        return "value is not iterable"_s;
    case IterableValidationResult::ObjectNotIterable:
        return "{} is not iterable"_s;
    case IterableValidationResult::ValueNotIterable:
        return "value is not iterable"_s;
    case IterableValidationResult::Valid:
        break;
    }
    RELEASE_ASSERT_NOT_REACHED();
    return ""_s;
}

IterationMode getIterationMode(VM&, JSGlobalObject* globalObject, JSValue iterable, JSValue symbolIterator)
{
    if (!iterable.isCell()) [[unlikely]]
        return IterationMode::Generic;

    // This is correct because we just checked the watchpoint is still valid.
    JSFunction* symbolIteratorFunction = dynamicDowncast<JSFunction>(symbolIterator);
    if (!symbolIteratorFunction)
        return IterationMode::Generic;

    if (isJSArray(iterable)) {
        if (!globalObject->arrayIteratorProtocolWatchpointSet().isStillValid())
            return IterationMode::Generic;

        // We don't want to allocate the values function just to check if it's the same as our function so we use the concurrent accessor.
        // FIXME: This only works for arrays from the same global object as ourselves but we should be able to support any pairing.
        if (globalObject->arrayProtoValuesFunctionConcurrently() != symbolIteratorFunction)
            return IterationMode::Generic;

        return IterationMode::FastArray;
    }

    if (auto* arrayIterator = dynamicDowncast<JSArrayIterator>(iterable.asCell())) {
        if (!globalObject->arrayIteratorProtocolWatchpointSet().isStillValid())
            return IterationMode::Generic;

        // arrIter[Symbol.iterator] is inherited from %IteratorPrototype% and just returns this; identity-check it
        // so we can skip the call entirely and use the iterator as-is.
        if (globalObject->iteratorProtoSymbolIteratorFunction() != symbolIteratorFunction)
            return IterationMode::Generic;

        // Structure check ensures the prototype chain is the original arrayIteratorPrototype -> iteratorPrototype.
        // Also, DFG fast path needs to ensure that incoming array iterator meets the same realm's one. To ensure that DFG is using
        // MatchStructure. Thus we should gate the fast path for the array iterator with specific structure here.
        if (arrayIterator->structure() != globalObject->arrayIteratorStructure())
            return IterationMode::Generic;

        // Our fast paths require the underlying iterated object to be a plain JSArray (TypedArrays,
        // arguments objects, etc. take a different code path).
        JSObject* iteratedObject = arrayIterator->iteratedObject();
        auto* array = dynamicDowncast<JSArray>(iteratedObject);
        if (!array || !isJSArray(array))
            return IterationMode::Generic;

        switch (arrayIterator->kind()) {
        case IterationKind::Values:
            return IterationMode::FastArrayValues;
        case IterationKind::Keys:
            return IterationMode::FastArrayKeys;
        case IterationKind::Entries:
            return IterationMode::FastArrayEntries;
        }
        RELEASE_ASSERT_NOT_REACHED();
    }

    if (dynamicDowncast<JSMap>(iterable.asCell())) {
        if (!globalObject->mapIteratorProtocolWatchpointSet().isStillValid())
            return IterationMode::Generic;

        if (globalObject->mapProtoEntriesFunctionConcurrently() != symbolIteratorFunction)
            return IterationMode::Generic;

        return IterationMode::FastMap;
    }

    if (auto* mapIterator = dynamicDowncast<JSMapIterator>(iterable.asCell())) {
        if (!globalObject->mapIteratorProtocolWatchpointSet().isStillValid())
            return IterationMode::Generic;

        // mapIter[Symbol.iterator] is inherited from %IteratorPrototype% and just returns this; identity-check it
        // so we can skip the call entirely and use the iterator as-is.
        if (globalObject->iteratorProtoSymbolIteratorFunction() != symbolIteratorFunction)
            return IterationMode::Generic;

        // Structure check ensures the prototype chain is the original mapIteratorPrototype -> iteratorPrototype.
        // Also, DFG fast path needs to ensure that the incoming map iterator meets the same realm's one. To ensure that DFG is using
        // MatchStructure. Thus we should gate the fast path for the map iterator with specific structure here.
        if (mapIterator->structure() != globalObject->mapIteratorStructure())
            return IterationMode::Generic;

        switch (mapIterator->kind()) {
        case IterationKind::Keys:
            return IterationMode::FastMapKeys;
        case IterationKind::Values:
            return IterationMode::FastMapValues;
        case IterationKind::Entries:
            return IterationMode::FastMapEntries;
        }
        RELEASE_ASSERT_NOT_REACHED();
    }

    if (dynamicDowncast<JSSet>(iterable.asCell())) {
        if (!globalObject->setIteratorProtocolWatchpointSet().isStillValid())
            return IterationMode::Generic;

        if (globalObject->setProtoValuesFunctionConcurrently() != symbolIteratorFunction)
            return IterationMode::Generic;

        return IterationMode::FastSet;
    }

    if (auto* setIterator = dynamicDowncast<JSSetIterator>(iterable.asCell())) {
        if (!globalObject->setIteratorProtocolWatchpointSet().isStillValid())
            return IterationMode::Generic;

        if (globalObject->iteratorProtoSymbolIteratorFunction() != symbolIteratorFunction)
            return IterationMode::Generic;

        if (setIterator->structure() != globalObject->setIteratorStructure())
            return IterationMode::Generic;

        switch (setIterator->kind()) {
        case IterationKind::Values:
        case IterationKind::Keys:
            return IterationMode::FastSetValues;
        case IterationKind::Entries:
            return IterationMode::FastSetEntries;
        }
        RELEASE_ASSERT_NOT_REACHED();
    }

    if (iterable.isString()) {
        if (!globalObject->stringIteratorProtocolWatchpointSet().isStillValid())
            return IterationMode::Generic;

        if (globalObject->stringProtoSymbolIteratorFunctionConcurrently() != symbolIteratorFunction)
            return IterationMode::Generic;

        return IterationMode::FastString;
    }

    return IterationMode::Generic;
}

IterationMode getIterationMode(JSValue iterable)
{
    if (!isJSArray(iterable))
        return IterationMode::Generic;

    JSArray* array = uncheckedDowncast<JSArray>(iterable);
    if (!array->isIteratorProtocolFastAndNonObservable())
        return IterationMode::Generic;

    return IterationMode::FastArray;
}

} // namespace JSC
