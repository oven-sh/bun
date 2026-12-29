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
#include "JSArrayBufferPrototype.h"

#include "ArrayPrototypeInlines.h"
#include "JSArrayBuffer.h"
#include "JSArrayBufferPrototypeInlines.h"
#include "JSCInlines.h"
#include <wtf/text/MakeString.h>

#if ENABLE(WEBASSEMBLY)
#include "JSWebAssemblyMemory.h"
#include "WasmMemory.h"
#endif

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

static JSC_DECLARE_HOST_FUNCTION(arrayBufferProtoFuncSlice);
static JSC_DECLARE_HOST_FUNCTION(arrayBufferProtoFuncResize);
static JSC_DECLARE_HOST_FUNCTION(arrayBufferProtoFuncTransfer);
static JSC_DECLARE_HOST_FUNCTION(arrayBufferProtoFuncTransferToFixedLength);
static JSC_DECLARE_HOST_FUNCTION(arrayBufferProtoGetterFuncByteLength);
static JSC_DECLARE_HOST_FUNCTION(arrayBufferProtoGetterFuncResizable);
static JSC_DECLARE_HOST_FUNCTION(arrayBufferProtoGetterFuncMaxByteLength);
static JSC_DECLARE_HOST_FUNCTION(arrayBufferProtoGetterFuncDetached);
static JSC_DECLARE_HOST_FUNCTION(sharedArrayBufferProtoFuncSlice);
static JSC_DECLARE_HOST_FUNCTION(sharedArrayBufferProtoFuncGrow);
static JSC_DECLARE_HOST_FUNCTION(sharedArrayBufferProtoGetterFuncByteLength);
static JSC_DECLARE_HOST_FUNCTION(sharedArrayBufferProtoGetterFuncGrowable);
static JSC_DECLARE_HOST_FUNCTION(sharedArrayBufferProtoGetterFuncMaxByteLength);

std::optional<JSValue> arrayBufferSpeciesConstructorSlow(JSGlobalObject* globalObject, JSArrayBuffer* thisObject, ArrayBufferSharingMode mode)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    // https://tc39.es/ecma262/#sec-speciesconstructor

    // 1. Let ctor be ? Get(obj, "constructor").
    JSValue constructor = thisObject->get(globalObject, Identifiers::constructorAtom());
    RETURN_IF_EXCEPTION(scope, std::nullopt);

    // 2. If ctor is undefined, return defaultCtor.
    if (constructor.isUndefined())
        return std::nullopt;

    // 3. If ctor is not an Object, throw a TypeError exception.
    if (!constructor.isObject()) {
        throwTypeError(globalObject, scope, "constructor property should not be null"_s);
        return std::nullopt;
    }

    JSObject* arrayBufferConstructor = globalObject->arrayBufferConstructor(mode);
    if (constructor == arrayBufferConstructor && thisObject->realm() == globalObject) {
        if (globalObject->arrayBufferSpeciesWatchpointSet(mode).state() == IsWatched) [[likely]]
            return std::nullopt;
    }

    // 4. Let species be ? Get(ctor, %Symbol.species%).
    JSValue species = constructor.get(globalObject, Identifiers::speciesSymbol());
    RETURN_IF_EXCEPTION(scope, std::nullopt);

    // 5. If species is either undefined or null, return defaultCtor.
    if (species.isUndefinedOrNull())
        return std::nullopt;

    if (species == arrayBufferConstructor)
        return std::nullopt;

    return species;
}

static ALWAYS_INLINE std::pair<SpeciesConstructResult, JSArrayBuffer*> speciesConstructArrayBuffer(JSGlobalObject* globalObject, JSArrayBuffer* thisObject, size_t length, ArrayBufferSharingMode mode)
{
    // This is optimized way of SpeciesConstruct invoked from {ArrayBuffer,SharedArrayBuffer}.prototype.slice.
    // https://tc39.es/ecma262/#sec-arraybuffer.prototype.slice
    // https://tc39.es/ecma262/#sec-sharedarraybuffer.prototype.slice
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    constexpr std::pair<SpeciesConstructResult, JSArrayBuffer*> errorResult { SpeciesConstructResult::Exception, nullptr };
    constexpr std::pair<SpeciesConstructResult, JSArrayBuffer*> fastPathResult { SpeciesConstructResult::FastPath, nullptr };

    // Fast path in the normal case where the user has not set an own constructor and the ArrayBuffer.prototype.constructor is normal.
    // We need prototype check for subclasses of ArrayBuffer, which are ArrayBuffer objects but have a different prototype by default.
    std::optional<JSValue> species = arrayBufferSpeciesConstructor(globalObject, thisObject, mode);
    RETURN_IF_EXCEPTION(scope, errorResult);
    if (!species)
        return fastPathResult;

    // 16. Let new be ? Construct(ctor, « 𝔽(newLen) »).
    auto args = WTF::toArray<EncodedJSValue>({
        JSValue::encode(jsNumber(length)),
    });
    JSObject* newObject = construct(globalObject, species.value(), ArgList { args.data(), args.size() }, "Species construction did not get a valid constructor"_s);
    RETURN_IF_EXCEPTION(scope, errorResult);

    // 17. Perform ? RequireInternalSlot(new, [[ArrayBufferData]]).
    JSArrayBuffer* result = dynamicDowncast<JSArrayBuffer>(newObject);
    if (!result) [[unlikely]] {
        throwTypeError(globalObject, scope, "Species construction does not create ArrayBuffer"_s);
        return errorResult;
    }

    if (mode == ArrayBufferSharingMode::Default) {
        // 18. If IsSharedArrayBuffer(new) is true, throw a TypeError exception.
        if (result->isShared()) {
            throwTypeError(globalObject, scope, "ArrayBuffer.prototype.slice creates SharedArrayBuffer"_s);
            return errorResult;
        }
        // 19. If IsDetachedBuffer(new) is true, throw a TypeError exception.
        if (result->impl()->isDetached()) {
            throwVMTypeError(globalObject, scope, "Created ArrayBuffer is detached"_s);
            return errorResult;
        }
    } else {
        // 17. If IsSharedArrayBuffer(new) is false, throw a TypeError exception.
        if (!result->isShared()) {
            throwTypeError(globalObject, scope, "SharedArrayBuffer.prototype.slice creates non-shared ArrayBuffer"_s);
            return errorResult;
        }
    }

    // 20. If SameValue(new, O) is true, throw a TypeError exception.
    if (result == thisObject) {
        throwVMTypeError(globalObject, scope, "Species construction returns same ArrayBuffer to a receiver"_s);
        return errorResult;
    }

    // 21. If new.[[ArrayBufferByteLength]] < newLen, throw a TypeError exception.
    if (result->impl()->byteLength() < length) {
        throwVMTypeError(globalObject, scope, "Species construction returns ArrayBuffer which byteLength is less than requested"_s);
        return errorResult;
    }

    return { SpeciesConstructResult::CreatedObject, result };
}


static EncodedJSValue arrayBufferSlice(JSGlobalObject* globalObject, JSValue arrayBufferValue, JSValue startValue, JSValue endValue, ArrayBufferSharingMode mode)
{
    // https://tc39.es/ecma262/#sec-arraybuffer.prototype.slice
    // https://tc39.es/ecma262/#sec-sharedarraybuffer.prototype.slice

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    // 2. Perform ? RequireInternalSlot(O, [[ArrayBufferData]]).
    // 3. If IsSharedArrayBuffer(O) is true, throw a TypeError exception.
    JSArrayBuffer* thisObject = dynamicDowncast<JSArrayBuffer>(arrayBufferValue);
    if (!thisObject || (mode != thisObject->impl()->sharingMode()))
        return throwVMTypeError(globalObject, scope, (makeString("Receiver must be "_s, mode == ArrayBufferSharingMode::Default ? "ArrayBuffer"_s : "SharedArrayBuffer"_s)).impl());

    // 4. If IsDetachedBuffer(O) is true, throw a TypeError exception.
    if (mode == ArrayBufferSharingMode::Default && thisObject->impl()->isDetached())
        return throwVMTypeError(globalObject, scope, "Receiver is detached"_s);

    // 5. Let len be O.[[ArrayBufferByteLength]].
    // https://tc39.es/proposal-resizablearraybuffer/#sec-sharedarraybuffer.prototype.slice
    size_t byteLength = thisObject->impl()->byteLength(std::memory_order_seq_cst);

    size_t firstIndex = 0;
    double relativeStart = startValue.toIntegerOrInfinity(globalObject);
    RETURN_IF_EXCEPTION(scope, encodedJSValue());
    if (relativeStart < 0)
        firstIndex = static_cast<size_t>(std::max<double>(byteLength + relativeStart, 0));
    else
        firstIndex = static_cast<size_t>(std::min<double>(relativeStart, byteLength));
    ASSERT(firstIndex <= byteLength);

    size_t finalIndex = 0;
    if (!endValue.isUndefined()) {
        double relativeEnd = endValue.toIntegerOrInfinity(globalObject);
        RETURN_IF_EXCEPTION(scope, encodedJSValue());
        if (relativeEnd < 0)
            finalIndex = static_cast<size_t>(std::max<double>(byteLength + relativeEnd, 0));
        else
            finalIndex = static_cast<size_t>(std::min<double>(relativeEnd, byteLength));
    } else
        finalIndex = byteLength;
    ASSERT(finalIndex <= byteLength);

    // 14. Let newLen be max(final - first, 0).
    size_t newLength = (finalIndex >= firstIndex) ? finalIndex - firstIndex : 0;

    // 15. Let ctor be ? SpeciesConstructor(O, %ArrayBuffer%).
    auto speciesResult = speciesConstructArrayBuffer(globalObject, thisObject, newLength, mode);
    // We can only get an exception if we call some user function.
    EXCEPTION_ASSERT(!!scope.exception() == (speciesResult.first == SpeciesConstructResult::Exception));
    if (speciesResult.first == SpeciesConstructResult::Exception) [[unlikely]]
        return { };

    // 23. If IsDetachedBuffer(O) is true, throw a TypeError exception.
    if (mode == ArrayBufferSharingMode::Default && thisObject->impl()->isDetached())
        return throwVMTypeError(globalObject, scope, "Receiver is detached"_s);

    if (speciesResult.first == SpeciesConstructResult::FastPath) [[likely]] {
        ASSERT(!thisObject->impl()->isDetached());
        RefPtr<ArrayBuffer> newBuffer;
        if (mode == ArrayBufferSharingMode::Default) {
            if (thisObject->isResizableOrGrowableShared()) {
                newBuffer = ArrayBuffer::tryCreate(newLength, 1, std::nullopt);
                if (!newBuffer)
                    return JSValue::encode(throwOutOfMemoryError(globalObject, scope));
                newBuffer->setSharingMode(thisObject->impl()->sharingMode());
                if (firstIndex < thisObject->impl()->byteLength())
                    memcpy(newBuffer->data(), static_cast<const char*>(thisObject->impl()->data()) + firstIndex, std::min<size_t>(newLength, thisObject->impl()->byteLength() - firstIndex));
            }
        }

        if (!newBuffer) {
            newBuffer = thisObject->impl()->sliceWithClampedIndex(firstIndex, finalIndex);
            if (!newBuffer)
                return JSValue::encode(throwOutOfMemoryError(globalObject, scope));
        }

        Structure* structure = globalObject->arrayBufferStructure(newBuffer->sharingMode());
        JSArrayBuffer* result = JSArrayBuffer::create(vm, structure, WTF::move(newBuffer));
        return JSValue::encode(result);
    }

    // 24. Let fromBuf be O.[[ArrayBufferData]].
    // 25. Let toBuf be new.[[ArrayBufferData]].
    // 26. Perform CopyDataBlockBytes(toBuf, 0, fromBuf, first, newLen).
    JSArrayBuffer* newObject = speciesResult.second;
    ASSERT(!thisObject->impl()->isDetached());
    ASSERT(!newObject->impl()->isDetached());
    ASSERT(newObject->impl()->byteLength() >= newLength);
    if (mode == ArrayBufferSharingMode::Default) {
        if (firstIndex < thisObject->impl()->byteLength())
            memcpy(newObject->impl()->data(), static_cast<const char*>(thisObject->impl()->data()) + firstIndex, std::min<size_t>(newLength, thisObject->impl()->byteLength() - firstIndex));
    } else
        memcpy(newObject->impl()->data(), static_cast<const char*>(thisObject->impl()->data()) + firstIndex, newLength);
    return JSValue::encode(newObject);
}

static EncodedJSValue arrayBufferByteLength(JSGlobalObject* globalObject, JSValue arrayBufferValue, ArrayBufferSharingMode mode)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* thisObject = dynamicDowncast<JSArrayBuffer>(arrayBufferValue);
    if (!thisObject || (mode != thisObject->impl()->sharingMode()))
        return throwVMTypeError(globalObject, scope, (makeString("Receiver must be "_s, mode == ArrayBufferSharingMode::Default ? "ArrayBuffer"_s : "SharedArrayBuffer"_s)).impl());

    if (mode == ArrayBufferSharingMode::Default && thisObject->impl()->isDetached())
        return JSValue::encode(jsNumber(0));

    return JSValue::encode(jsNumber(thisObject->impl()->byteLength(std::memory_order_seq_cst)));
}

JSC_DEFINE_HOST_FUNCTION(arrayBufferProtoFuncSlice, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    return arrayBufferSlice(globalObject, callFrame->thisValue(), callFrame->argument(0), callFrame->argument(1), ArrayBufferSharingMode::Default);
}

JSC_DEFINE_HOST_FUNCTION(arrayBufferProtoFuncResize, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    // https://tc39.es/proposal-resizablearraybuffer/#sec-arraybuffer.prototype.resize

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue arrayBufferValue = callFrame->thisValue();

    JSArrayBuffer* thisObject = dynamicDowncast<JSArrayBuffer>(arrayBufferValue);
    if (!thisObject || (ArrayBufferSharingMode::Shared == thisObject->impl()->sharingMode()))
        return throwVMTypeError(globalObject, scope, "Receiver must be ArrayBuffer"_s);

    if (!thisObject->impl()->isResizableOrGrowableShared()) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "ArrayBuffer is not resizable"_s);

    uint64_t newByteLength = callFrame->argument(0).toIndex(globalObject, "newLength"_s);
    RETURN_IF_EXCEPTION(scope, { });

    if (thisObject->impl()->isDetached()) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "Receiver is detached"_s);

#if ENABLE(WEBASSEMBLY)
    // Wasm JS API redefines the abstract operation HostResizeArrayBuffer as follows:
    // https://webassembly.github.io/threads/js-api/index.html#abstract-operation-hostresizearraybuffer
    //
    // Further, WebAssembly-originated resizable ArrayBuffers must defer resizing to the backing
    // WebAssembly memory for correct handling of refreshing bounds-checking memories.
    if (auto* jsMemory = thisObject->associatedWasmMemoryWrapper()) {
        size_t oldByteLength = thisObject->impl()->byteLength();
        if (newByteLength < oldByteLength)
            return throwVMRangeError(globalObject, scope, "Cannot shrink WebAssembly memory"_s);
        if (newByteLength % PageCount::pageSize)
            return throwVMRangeError(globalObject, scope, makeString("WebAssembly memory cannot be resized to new byte length "_s, newByteLength, " because it is not a multiple of "_s, PageCount::pageSize).impl());
        size_t delta = newByteLength - oldByteLength;
        if (delta) {
            auto result = jsMemory->memory().grow(vm, PageCount::fromBytesUnchecked(delta));
            if (!result)
                return throwVMRangeError(globalObject, scope, makeString("ArrayBuffer resize failed with new byte length "_s, newByteLength).impl());
        }
        return JSValue::encode(jsUndefined());
    }
#endif

    if (!thisObject->impl()->resize(vm, newByteLength))
        return throwVMRangeError(globalObject, scope, makeString("ArrayBuffer resize failed with new byte length "_s, newByteLength).impl());

    return JSValue::encode(jsUndefined());
}

// https://tc39.es/proposal-arraybuffer-transfer/#sec-arraybuffercopyanddetach
enum class CopyAndDetachMode {
    PreserveResizability,
    FixedLength
};
static JSArrayBuffer* arrayBufferCopyAndDetach(JSGlobalObject* globalObject, JSArrayBuffer* arrayBuffer, size_t newByteLength, CopyAndDetachMode mode)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    ASSERT(arrayBuffer->impl()->sharingMode() == ArrayBufferSharingMode::Default);
    bool isResizable = arrayBuffer->isResizableOrGrowableShared();

    if (arrayBuffer->impl()->isDetached()) [[unlikely]] {
        throwVMTypeError(globalObject, scope, "Receiver is detached"_s);
        return nullptr;
    }

    if (!isResizable && newByteLength == arrayBuffer->impl()->byteLength()) {
        // We should just transfer!
        auto newBuffer = ArrayBuffer::tryCreateByTransfer(vm, *arrayBuffer->impl());
        if (!newBuffer) [[unlikely]] {
            throwVMRangeError(globalObject, scope, "ArrayBuffer transfer failed"_s);
            return nullptr;
        }
        return JSArrayBuffer::create(vm, globalObject->arrayBufferStructure(ArrayBufferSharingMode::Default), WTF::move(newBuffer));
    }

    if (mode == CopyAndDetachMode::PreserveResizability && isResizable) {
        if (newByteLength > arrayBuffer->impl()->maxByteLength()) [[unlikely]] {
            throwVMRangeError(globalObject, scope, makeString("ArrayBuffer transfer failed with new byte length "_s, newByteLength).impl());
            return nullptr;
        }

        auto newBuffer = ArrayBuffer::tryCreateByTransfer(vm, *arrayBuffer->impl());
        if (!newBuffer) [[unlikely]] {
            throwVMRangeError(globalObject, scope, "ArrayBuffer transfer failed"_s);
            return nullptr;
        }
        if (!newBuffer->resize(vm, newByteLength)) {
            throwVMRangeError(globalObject, scope, makeString("ArrayBuffer resize failed with new byte length "_s, newByteLength).impl());
            return nullptr;
        }
        return JSArrayBuffer::create(vm, globalObject->arrayBufferStructure(ArrayBufferSharingMode::Default), WTF::move(newBuffer));
    }

    // We should create a new ArrayBuffer and copy them since underlying ArrayBuffer characteristics are different.
    auto newBuffer = ArrayBuffer::tryCreate(newByteLength, 1, std::nullopt);
    if (!newBuffer) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }
    size_t copyLength = std::min<size_t>(newByteLength, arrayBuffer->impl()->byteLength());
    memcpy(newBuffer->data(), arrayBuffer->impl()->data(), copyLength);

    ArrayBufferContents dummyContents;
    if (!arrayBuffer->impl()->transferTo(vm, dummyContents)) [[unlikely]] {
        throwVMRangeError(globalObject, scope, "ArrayBuffer transfer failed"_s);
        return nullptr;
    }

    return JSArrayBuffer::create(vm, globalObject->arrayBufferStructure(ArrayBufferSharingMode::Default), WTF::move(newBuffer));
}

static JSArrayBuffer* arrayBufferProtoFuncTransferImpl(JSGlobalObject* globalObject, JSValue arrayBufferValue, JSValue newLengthValue, CopyAndDetachMode mode)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSArrayBuffer* thisObject = dynamicDowncast<JSArrayBuffer>(arrayBufferValue);
    if (!thisObject || (ArrayBufferSharingMode::Shared == thisObject->impl()->sharingMode())) {
        throwVMTypeError(globalObject, scope, "Receiver must be ArrayBuffer"_s);
        return nullptr;
    }

    // WebAssembly.Memory's buffer cannot be detached.
    if (thisObject->impl()->isWasmMemory()) [[unlikely]] {
        throwVMTypeError(globalObject, scope, "Receiver cannot be detached because it is WebAssembly.Memory"_s);
        return nullptr;
    }

    size_t newByteLength = 0;
    if (newLengthValue.isUndefined()) {
        if (!thisObject->impl()->isDetached())
            newByteLength = thisObject->impl()->byteLength();
    } else {
        newByteLength = newLengthValue.toIndex(globalObject, "newLength"_s);
        RETURN_IF_EXCEPTION(scope, { });
    }

    RELEASE_AND_RETURN(scope, arrayBufferCopyAndDetach(globalObject, thisObject, newByteLength, mode));
}

// https://tc39.es/proposal-arraybuffer-transfer/#sec-arraybuffer.prototype.transfer
JSC_DEFINE_HOST_FUNCTION(arrayBufferProtoFuncTransfer, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    return JSValue::encode(arrayBufferProtoFuncTransferImpl(globalObject, callFrame->thisValue(), callFrame->argument(0), CopyAndDetachMode::PreserveResizability));
}

// https://tc39.es/proposal-arraybuffer-transfer/#sec-arraybuffer.prototype.transfertofixedlength
JSC_DEFINE_HOST_FUNCTION(arrayBufferProtoFuncTransferToFixedLength, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    return JSValue::encode(arrayBufferProtoFuncTransferImpl(globalObject, callFrame->thisValue(), callFrame->argument(0), CopyAndDetachMode::FixedLength));
}

// http://tc39.github.io/ecmascript_sharedmem/shmem.html#sec-get-arraybuffer.prototype.bytelength
JSC_DEFINE_HOST_FUNCTION(arrayBufferProtoGetterFuncByteLength, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    return arrayBufferByteLength(globalObject, callFrame->thisValue(), ArrayBufferSharingMode::Default);
}

// https://tc39.es/proposal-resizablearraybuffer/#sec-get-arraybuffer.prototype.resizable
JSC_DEFINE_HOST_FUNCTION(arrayBufferProtoGetterFuncResizable, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* thisObject = dynamicDowncast<JSArrayBuffer>(callFrame->thisValue());
    if (!thisObject || (ArrayBufferSharingMode::Shared == thisObject->impl()->sharingMode()))
        return throwVMTypeError(globalObject, scope, "Receiver must be ArrayBuffer"_s);

    return JSValue::encode(jsBoolean(thisObject->impl()->isResizableNonShared()));
}

// https://tc39.es/proposal-resizablearraybuffer/#sec-get-arraybuffer.prototype.maxbytelength
JSC_DEFINE_HOST_FUNCTION(arrayBufferProtoGetterFuncMaxByteLength, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* thisObject = dynamicDowncast<JSArrayBuffer>(callFrame->thisValue());
    if (!thisObject || (ArrayBufferSharingMode::Shared == thisObject->impl()->sharingMode()))
        return throwVMTypeError(globalObject, scope, "Receiver must be ArrayBuffer"_s);

    if (auto value = thisObject->impl()->maxByteLength()) {
        ASSERT(thisObject->impl()->isResizableNonShared());
        return JSValue::encode(jsNumber(value.value()));
    }
    return JSValue::encode(jsNumber(thisObject->impl()->byteLength(std::memory_order_relaxed)));
}

// https://tc39.es/proposal-arraybuffer-transfer/#sec-get-arraybuffer.prototype.detached
JSC_DEFINE_HOST_FUNCTION(arrayBufferProtoGetterFuncDetached, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* thisObject = dynamicDowncast<JSArrayBuffer>(callFrame->thisValue());
    if (!thisObject || (ArrayBufferSharingMode::Shared == thisObject->impl()->sharingMode()))
        return throwVMTypeError(globalObject, scope, "Receiver must be ArrayBuffer"_s);

    return JSValue::encode(jsBoolean(thisObject->impl()->isDetached()));
}

JSC_DEFINE_HOST_FUNCTION(sharedArrayBufferProtoFuncSlice, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    return arrayBufferSlice(globalObject, callFrame->thisValue(), callFrame->argument(0), callFrame->argument(1), ArrayBufferSharingMode::Shared);
}

JSC_DEFINE_HOST_FUNCTION(sharedArrayBufferProtoFuncGrow, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    // https://tc39.es/proposal-resizablearraybuffer/#sec-sharedarraybuffer.prototype.grow

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue arrayBufferValue = callFrame->thisValue();

    JSArrayBuffer* thisObject = dynamicDowncast<JSArrayBuffer>(arrayBufferValue);
    if (!thisObject || (ArrayBufferSharingMode::Shared != thisObject->impl()->sharingMode()))
        return throwVMTypeError(globalObject, scope, "Receiver must be SharedArrayBuffer"_s);

    if (!thisObject->impl()->isResizableOrGrowableShared())
        return throwVMTypeError(globalObject, scope, "SharedArrayBuffer is not growable"_s);

    uint64_t newByteLength = callFrame->argument(0).toIndex(globalObject, "newLength"_s);
    RETURN_IF_EXCEPTION(scope, { });

    if (!thisObject->impl()->grow(vm, newByteLength))
        return throwVMRangeError(globalObject, scope, makeString("grow failed with new byte length "_s, newByteLength).impl());

    return JSValue::encode(jsUndefined());
}

// http://tc39.github.io/ecmascript_sharedmem/shmem.html#StructuredData.SharedArrayBuffer.prototype.get_byteLength
JSC_DEFINE_HOST_FUNCTION(sharedArrayBufferProtoGetterFuncByteLength, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    return arrayBufferByteLength(globalObject, callFrame->thisValue(), ArrayBufferSharingMode::Shared);
}

// https://tc39.es/proposal-resizablearraybuffer/#sec-get-sharedarraybuffer.prototype.growable
JSC_DEFINE_HOST_FUNCTION(sharedArrayBufferProtoGetterFuncGrowable, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* thisObject = dynamicDowncast<JSArrayBuffer>(callFrame->thisValue());
    if (!thisObject || (ArrayBufferSharingMode::Shared != thisObject->impl()->sharingMode()))
        return throwVMTypeError(globalObject, scope, "Receiver must be SharedArrayBuffer"_s);

    return JSValue::encode(jsBoolean(thisObject->impl()->isGrowableShared()));
}

// https://tc39.es/proposal-resizablearraybuffer/#sec-get-sharedarraybuffer.prototype.maxbytelength
JSC_DEFINE_HOST_FUNCTION(sharedArrayBufferProtoGetterFuncMaxByteLength, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* thisObject = dynamicDowncast<JSArrayBuffer>(callFrame->thisValue());
    if (!thisObject || (ArrayBufferSharingMode::Shared != thisObject->impl()->sharingMode()))
        return throwVMTypeError(globalObject, scope, "Receiver must be SharedArrayBuffer"_s);

    if (auto value = thisObject->impl()->maxByteLength()) {
        ASSERT(thisObject->impl()->isGrowableShared());
        return JSValue::encode(jsNumber(value.value()));
    }
    return JSValue::encode(jsNumber(thisObject->impl()->byteLength(std::memory_order_relaxed)));
}

const ClassInfo JSArrayBufferPrototype::s_info = {
    "ArrayBuffer"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSArrayBufferPrototype)
};

JSArrayBufferPrototype::JSArrayBufferPrototype(VM& vm, Structure* structure)
    : Base(vm, structure)
{
}

void JSArrayBufferPrototype::finishCreation(VM& vm, JSGlobalObject* globalObject, ArrayBufferSharingMode sharingMode)
{
    Base::finishCreation(vm);
    
    putDirectWithoutTransition(vm, Identifiers::toStringTagSymbol(), jsNontrivialString(vm, arrayBufferSharingModeName(sharingMode)), PropertyAttribute::DontEnum | PropertyAttribute::ReadOnly);
    if (sharingMode == ArrayBufferSharingMode::Default) {
        JSC_NATIVE_FUNCTION_WITHOUT_TRANSITION(Identifiers::sliceAtom(), arrayBufferProtoFuncSlice, static_cast<unsigned>(PropertyAttribute::DontEnum), 2, ImplementationVisibility::Public);
        JSC_NATIVE_GETTER_WITHOUT_TRANSITION(Identifiers::byteLengthAtom(), arrayBufferProtoGetterFuncByteLength, PropertyAttribute::DontEnum | PropertyAttribute::ReadOnly);
        JSC_NATIVE_FUNCTION_WITHOUT_TRANSITION(Identifiers::resizeAtom(), arrayBufferProtoFuncResize, static_cast<unsigned>(PropertyAttribute::DontEnum), 1, ImplementationVisibility::Public);
        JSC_NATIVE_FUNCTION_WITHOUT_TRANSITION(Identifiers::transferAtom(), arrayBufferProtoFuncTransfer, static_cast<unsigned>(PropertyAttribute::DontEnum), 0, ImplementationVisibility::Public);
        JSC_NATIVE_FUNCTION_WITHOUT_TRANSITION(Identifiers::transferToFixedLengthAtom(), arrayBufferProtoFuncTransferToFixedLength, static_cast<unsigned>(PropertyAttribute::DontEnum), 0, ImplementationVisibility::Public);
        JSC_NATIVE_GETTER_WITHOUT_TRANSITION(Identifiers::resizableAtom(), arrayBufferProtoGetterFuncResizable, PropertyAttribute::DontEnum | PropertyAttribute::ReadOnly);
        JSC_NATIVE_GETTER_WITHOUT_TRANSITION(Identifiers::maxByteLengthAtom(), arrayBufferProtoGetterFuncMaxByteLength, PropertyAttribute::DontEnum | PropertyAttribute::ReadOnly);
        JSC_NATIVE_GETTER_WITHOUT_TRANSITION(Identifiers::detachedAtom(), arrayBufferProtoGetterFuncDetached, PropertyAttribute::DontEnum | PropertyAttribute::ReadOnly);
    } else {
        JSC_NATIVE_FUNCTION_WITHOUT_TRANSITION(Identifiers::sliceAtom(), sharedArrayBufferProtoFuncSlice, static_cast<unsigned>(PropertyAttribute::DontEnum), 2, ImplementationVisibility::Public);
        JSC_NATIVE_GETTER_WITHOUT_TRANSITION(Identifiers::byteLengthAtom(), sharedArrayBufferProtoGetterFuncByteLength, PropertyAttribute::DontEnum | PropertyAttribute::ReadOnly);
        JSC_NATIVE_FUNCTION_WITHOUT_TRANSITION(Identifiers::growAtom(), sharedArrayBufferProtoFuncGrow, static_cast<unsigned>(PropertyAttribute::DontEnum), 1, ImplementationVisibility::Public);
        JSC_NATIVE_GETTER_WITHOUT_TRANSITION(Identifiers::growableAtom(), sharedArrayBufferProtoGetterFuncGrowable, PropertyAttribute::DontEnum | PropertyAttribute::ReadOnly);
        JSC_NATIVE_GETTER_WITHOUT_TRANSITION(Identifiers::maxByteLengthAtom(), sharedArrayBufferProtoGetterFuncMaxByteLength, PropertyAttribute::DontEnum | PropertyAttribute::ReadOnly);
    }
}

JSArrayBufferPrototype* JSArrayBufferPrototype::create(VM& vm, JSGlobalObject* globalObject, Structure* structure, ArrayBufferSharingMode sharingMode)
{
    JSArrayBufferPrototype* prototype =
        new (NotNull, allocateCell<JSArrayBufferPrototype>(vm))
        JSArrayBufferPrototype(vm, structure);
    prototype->finishCreation(vm, globalObject, sharingMode);
    return prototype;
}

Structure* JSArrayBufferPrototype::createStructure(
    VM& vm, JSGlobalObject* globalObject, JSValue prototype)
{
    return Structure::create(
        vm, globalObject, prototype, TypeInfo(ObjectType, StructureFlags), info());
}

} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
