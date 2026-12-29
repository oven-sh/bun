/*
 * Copyright (C) 2013-2023 Apple Inc. All rights reserved.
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

#include "Error.h"
#include "ExceptionHelpers.h"
#include "GenericTypedArrayViewInlines.h"
#include "JSArrayBuffer.h"
#include "JSArrayBufferViewInlines.h"
#include "JSCellInlines.h"
#include "JSGenericTypedArrayView.h"
#include "JSGenericTypedArrayViewInlinesLight.h"
#include "ToNativeFromValue.h"
#include "TypeError.h"
#include "TypedArrays.h"
#include <JavaScriptCore/JSGenericTypedArrayViewConstructor.h>
#include <wtf/CheckedArithmetic.h>
#include <wtf/HashFunctions.h>
#include <wtf/SIMDHelpers.h>
#include <wtf/text/MakeString.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

template<typename Adaptor>
JSGenericTypedArrayView<Adaptor>::JSGenericTypedArrayView(
    VM& vm, ConstructionContext& context)
    : Base(vm, context)
{
}

template<typename Adaptor>
JSGenericTypedArrayView<Adaptor>* JSGenericTypedArrayView<Adaptor>::create(
    JSGlobalObject* globalObject, Structure* structure, size_t length)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    ConstructionContext context(vm, structure, length, sizeof(typename Adaptor::Type));
    if (!context) {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }
    JSGenericTypedArrayView* result =
        new (NotNull, allocateCell<JSGenericTypedArrayView>(vm))
        JSGenericTypedArrayView(vm, context);
    result->finishCreation(vm);
    return result;
}

template<typename Adaptor>
JSGenericTypedArrayView<Adaptor>* JSGenericTypedArrayView<Adaptor>::createWithFastVector(
    JSGlobalObject* globalObject, Structure* structure, size_t length, void* vector)
{
    VM& vm = globalObject->vm();
    ConstructionContext context(structure, length, vector);
    RELEASE_ASSERT(context);
    JSGenericTypedArrayView* result =
        new (NotNull, allocateCell<JSGenericTypedArrayView>(vm))
        JSGenericTypedArrayView(vm, context);
    result->finishCreation(vm);
    return result;
}

template<typename Adaptor>
JSGenericTypedArrayView<Adaptor>* JSGenericTypedArrayView<Adaptor>::createUninitialized(JSGlobalObject* globalObject, Structure* structure, size_t length)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    ConstructionContext context(
        vm, structure, length, sizeof(typename Adaptor::Type),
        ConstructionContext::DontInitialize);
    if (!context) {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }
    JSGenericTypedArrayView* result =
        new (NotNull, allocateCell<JSGenericTypedArrayView>(vm))
        JSGenericTypedArrayView(vm, context);
    result->finishCreation(vm);
    return result;
}

template<typename Adaptor>
JSGenericTypedArrayView<Adaptor>* JSGenericTypedArrayView<Adaptor>::create(JSGlobalObject* globalObject, Structure* structure, RefPtr<ArrayBuffer>&& bufferMoveIn, size_t byteOffset, std::optional<size_t> length)
{
    RefPtr buffer = WTF::move(bufferMoveIn);
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    size_t elementSize = sizeof(typename Adaptor::Type);
    ASSERT(buffer);
    if (buffer->isDetached()) {
        throwTypeError(globalObject, scope, typedArrayBufferHasBeenDetachedErrorMessage);
        return nullptr;
    }

    ASSERT(length || buffer->isResizableOrGrowableShared());

    if (!ArrayBufferView::verifySubRangeLength(buffer->byteLength(), byteOffset, length.value_or(0), elementSize)) {
        throwException(globalObject, scope, createRangeError(globalObject, arrayBufferViewErrorMessageOutOfRangeOfBuffer));
        return nullptr;
    }

    if (!ArrayBufferView::verifyByteOffsetAlignment(byteOffset, elementSize)) {
        throwException(globalObject, scope, createRangeError(globalObject, "Byte offset is not aligned"_s));
        return nullptr;
    }

    ConstructionContext context(vm, structure, *buffer, byteOffset, length);
    ASSERT(context);
    JSGenericTypedArrayView* result =
        new (NotNull, allocateCell<JSGenericTypedArrayView>(vm))
        JSGenericTypedArrayView(vm, context);
    result->finishCreation(vm);
    return result;
}

template<typename Adaptor>
JSGenericTypedArrayView<Adaptor>* JSGenericTypedArrayView<Adaptor>::create(VM& vm, Structure* structure, RefPtr<typename Adaptor::ViewType>&& impl)
{
    ConstructionContext context(vm, structure, *impl->possiblySharedBuffer(), impl->byteOffsetRaw(), impl->isAutoLength() ? std::nullopt : std::optional { impl->lengthRaw() });
    ASSERT(context);
    JSGenericTypedArrayView* result =
        new (NotNull, allocateCell<JSGenericTypedArrayView>(vm))
        JSGenericTypedArrayView(vm, context);
    result->finishCreation(vm);
    return result;
}

template<typename Adaptor>
JSGenericTypedArrayView<Adaptor>* JSGenericTypedArrayView<Adaptor>::tryCreate(JSGlobalObject* globalObject, Structure* structure, RefPtr<typename Adaptor::ViewType>&& impl)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!impl->possiblySharedBuffer()) {
        throwTypeError(globalObject, scope, typedArrayBufferHasBeenDetachedErrorMessage);
        return nullptr;
    }
    return create(vm, structure, WTF::move(impl));
}

template<typename Adaptor>
JSGenericTypedArrayView<Adaptor>* JSGenericTypedArrayView<Adaptor>::create(Structure* structure, JSGlobalObject* globalObject, RefPtr<typename Adaptor::ViewType>&& impl)
{
    return create(globalObject->vm(), structure, WTF::move(impl));
}

template<typename Adaptor>
bool JSGenericTypedArrayView<Adaptor>::validateRange(
    JSGlobalObject* globalObject, size_t offset, size_t length)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (canAccessRangeQuickly(offset, length))
        return true;

    throwException(globalObject, scope, createRangeError(globalObject, "Range consisting of offset and length are out of bounds"_s));
    return false;
}

template<typename Adaptor>
template<typename OtherAdaptor>
bool JSGenericTypedArrayView<Adaptor>::setWithSpecificType(
    JSGlobalObject* globalObject, size_t offset, JSGenericTypedArrayView<OtherAdaptor>* other,
    size_t otherOffset, size_t length, CopyType type)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    // Handle the hilarious case: the act of getting the length could have resulted
    // in detaching. Well, no. That'll never happen because there cannot be
    // side-effects on getting the length of a typed array. But predicting where there
    // are, or aren't, side-effects is a fool's game so we resort to this cheap
    // check. Worst case, if we're wrong, people start seeing less things get copied
    // but we won't have a security vulnerability.
    length = std::min(length, other->length());

    RELEASE_ASSERT(other->canAccessRangeQuickly(otherOffset, length));
    bool success = validateRange(globalObject, offset, length);
    EXCEPTION_ASSERT_UNUSED(scope, !scope.exception() == success);
    if (!success)
        return false;

    if constexpr (Adaptor::contentType != OtherAdaptor::contentType) {
        throwTypeError(globalObject, scope, "Content types of source and destination typed arrays are different"_s);
        return false;
    }

    // This method doesn't support copying between the same array. Note that
    // set() will only call this if the types differ, which implicitly guarantees
    // that we can't be the same array. This is relevant because the way we detect
    // non-overlapping is by checking if either (a) either array doesn't have a
    // backing buffer or (b) the backing buffers are different, but that doesn't
    // catch the case where it's the *same* array - fortunately though, this code
    // path never needs to worry about that case.
    ASSERT(static_cast<JSCell*>(this) != static_cast<JSCell*>(other));

    // 1) If the two arrays are non-overlapping, we can copy in any order we like
    //    and we don't need an intermediate buffer. Arrays are non-overlapping
    //    when either has no backing buffer, when their data blocks differ, or
    //    when the byte ranges do not meet. Two shared buffers can be different
    //    objects and still share one data block.
    // 2) If the two arrays overlap but have the same element size, we can do a
    //    memmove-like copy where we flip-flop direction based on which vector
    //    starts before the other:
    //    A) If the destination vector is before the source vector, then a forward
    //       copy is in order.
    //    B) If the destination vector is after the source vector, then a backward
    //       copy is in order.
    // 3) If we have different element sizes and the ranges overlap then
    //    we need an intermediate vector.

    // NB. Comparisons involving elementSize will be constant-folded by template
    // specialization.

    unsigned otherElementSize = sizeof(typename OtherAdaptor::Type);

    RefPtr<ArrayBuffer> buffer = hasArrayBuffer() ? existingBuffer() : nullptr;
    RefPtr<ArrayBuffer> otherBuffer = other->hasArrayBuffer() ? other->existingBuffer() : nullptr;
    bool sameBlock = buffer && otherBuffer
        && (buffer == otherBuffer || (buffer->data() == otherBuffer->data() && buffer->isShared() && otherBuffer->isShared()));

    auto* destination = std::bit_cast<uint8_t*>(typedVector() + offset);
    auto* source = std::bit_cast<uint8_t*>(other->typedVector() + otherOffset);
    size_t destinationBytes = length * elementSize;
    size_t sourceBytes = length * otherElementSize;
    bool overlapping = sameBlock && length && destination < source + sourceBytes && source < destination + destinationBytes;

    // Handle case (1).
    if (!overlapping) {
        auto* destinationElements = typedVector() + offset;
        const auto* sourceElements = other->typedVector() + otherOffset;
        for (size_t i = 0; i < length; ++i)
            destinationElements[i] = OtherAdaptor::template convertTo<Adaptor>(sourceElements[i]);
        return true;
    }

    // Handle case (2A).
    if ((elementSize == otherElementSize && destination <= source) || type == CopyType::LeftToRight) {
        for (size_t i = 0; i < length; ++i) {
            setIndexQuicklyToNativeValue(
                offset + i, OtherAdaptor::template convertTo<Adaptor>(
                    other->getIndexQuicklyAsNativeValue(i + otherOffset)));
        }
        return true;
    }

    // Now we either have (2B) or (3) - so first we try to cover (2B).
    if (elementSize == otherElementSize) {
        for (size_t i = length; i--;) {
            setIndexQuicklyToNativeValue(
                offset + i, OtherAdaptor::template convertTo<Adaptor>(
                    other->getIndexQuicklyAsNativeValue(i + otherOffset)));
        }
        return true;
    }

    // Fail: we need an intermediate transfer buffer (i.e. case (3)).
    auto transfer = [&] (auto& buffer) {
        for (size_t i = length; i--;) {
            buffer[i] = OtherAdaptor::template convertTo<Adaptor>(
                other->getIndexQuicklyAsNativeValue(i + otherOffset));
        }
        for (size_t i = length; i--;)
            setIndexQuicklyToNativeValue(offset + i, buffer[i]);
    };

    if (WTF::isValidCapacityForVector<typename Adaptor::Type>(length)) {
        Vector<typename Adaptor::Type, 32> buffer(length);
        transfer(buffer);
    } else {
        Checked<size_t> sizeToAllocate = length;
        sizeToAllocate *= sizeof(typename Adaptor::Type);
        UniqueArray<typename Adaptor::Type> buffer = makeUniqueArray<typename Adaptor::Type>(sizeToAllocate);
        transfer(buffer);
    }

    return true;
}

template<typename Adaptor>
bool JSGenericTypedArrayView<Adaptor>::setFromTypedArray(JSGlobalObject* globalObject, size_t offset, JSArrayBufferView* object, size_t objectOffset, size_t length, CopyType type)
{
    // https://tc39.es/proposal-resizablearraybuffer/#sec-settypedarrayfromtypedarray

    ASSERT(isTypedView(object->type()));

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto memmoveFastPath = [&] (JSArrayBufferView* other) {
        // The super fast case: we can just memmove since we're the same underlying storage type.
        length = std::min(length, other->length());

        bool success = validateRange(globalObject, offset, length);
        EXCEPTION_ASSERT(!scope.exception() == success);
        if (!success)
            return false;

        RELEASE_ASSERT(JSC::elementSize(Adaptor::typeValue) == JSC::elementSize(other->type()));
        auto* target = std::bit_cast<uint8_t*>(typedVector() + offset);
        const auto* source = std::bit_cast<const uint8_t*>(std::bit_cast<typename Adaptor::Type*>(other->vector()) + objectOffset);
        size_t byteLength = length * elementSize;
        // %TypedArray%.prototype.slice copies bytes in ascending order, so a destination that
        // overlaps and follows the source reads back its own writes instead of the original bytes.
        if (type == CopyType::LeftToRight && source < target && target < source + byteLength) {
            for (size_t i = 0; i < byteLength; ++i)
                target[i] = source[i];
            return true;
        }
        memmove(target, source, byteLength);
        return true;
    };

    TypedArrayType typedArrayType = JSC::typedArrayType(object->type());
    if (typedArrayType == Adaptor::typeValue)
        return memmoveFastPath(object);

    if (isSomeUint8(typedArrayType) && isSomeUint8(Adaptor::typeValue))
        return memmoveFastPath(object);

    if (isInt(Adaptor::typeValue) && isInt(typedArrayType) && !isClamped(Adaptor::typeValue) && JSC::elementSize(Adaptor::typeValue) == JSC::elementSize(typedArrayType))
        return memmoveFastPath(object);

    switch (typedArrayType) {
    case TypeInt8:
        RELEASE_AND_RETURN(scope, setWithSpecificType<Int8Adaptor>(
            globalObject, offset, uncheckedDowncast<JSInt8Array>(object), objectOffset, length, type));
    case TypeInt16:
        RELEASE_AND_RETURN(scope, setWithSpecificType<Int16Adaptor>(
            globalObject, offset, uncheckedDowncast<JSInt16Array>(object), objectOffset, length, type));
    case TypeInt32:
        RELEASE_AND_RETURN(scope, setWithSpecificType<Int32Adaptor>(
            globalObject, offset, uncheckedDowncast<JSInt32Array>(object), objectOffset, length, type));
    case TypeUint8:
        RELEASE_AND_RETURN(scope, setWithSpecificType<Uint8Adaptor>(
            globalObject, offset, uncheckedDowncast<JSUint8Array>(object), objectOffset, length, type));
    case TypeUint8Clamped:
        RELEASE_AND_RETURN(scope, setWithSpecificType<Uint8ClampedAdaptor>(
            globalObject, offset, uncheckedDowncast<JSUint8ClampedArray>(object), objectOffset, length, type));
    case TypeUint16:
        RELEASE_AND_RETURN(scope, setWithSpecificType<Uint16Adaptor>(
            globalObject, offset, uncheckedDowncast<JSUint16Array>(object), objectOffset, length, type));
    case TypeUint32:
        RELEASE_AND_RETURN(scope, setWithSpecificType<Uint32Adaptor>(
            globalObject, offset, uncheckedDowncast<JSUint32Array>(object), objectOffset, length, type));
    case TypeFloat16:
        RELEASE_AND_RETURN(scope, setWithSpecificType<Float16Adaptor>(
            globalObject, offset, uncheckedDowncast<JSFloat16Array>(object), objectOffset, length, type));
    case TypeFloat32:
        RELEASE_AND_RETURN(scope, setWithSpecificType<Float32Adaptor>(
            globalObject, offset, uncheckedDowncast<JSFloat32Array>(object), objectOffset, length, type));
    case TypeFloat64:
        RELEASE_AND_RETURN(scope, setWithSpecificType<Float64Adaptor>(
            globalObject, offset, uncheckedDowncast<JSFloat64Array>(object), objectOffset, length, type));
    case TypeBigInt64:
        RELEASE_AND_RETURN(scope, setWithSpecificType<BigInt64Adaptor>(
            globalObject, offset, uncheckedDowncast<JSBigInt64Array>(object), objectOffset, length, type));
    case TypeBigUint64:
        RELEASE_AND_RETURN(scope, setWithSpecificType<BigUint64Adaptor>(
            globalObject, offset, uncheckedDowncast<JSBigUint64Array>(object), objectOffset, length, type));
    case NotTypedArray:
    case TypeDataView: {
        RELEASE_ASSERT_NOT_REACHED();
        return true;
    } }

    RELEASE_ASSERT_NOT_REACHED();
    return false;
}

template<typename Adaptor>
void JSGenericTypedArrayView<Adaptor>::copyFromInt32ShapeArray(size_t offset, JSArray* array, size_t objectOffset, size_t length)
{
    ASSERT(canAccessRangeQuickly(offset, length));
    ASSERT((array->indexingType() & IndexingShapeMask) == Int32Shape);
    ASSERT(Adaptor::typeValue != TypeBigInt64 && Adaptor::typeValue != TypeBigUint64);
    ASSERT((length + objectOffset) <= array->length());
    ASSERT(array->isIteratorProtocolFastAndNonObservable());

    // If the destination is uint32_t or int32_t, we can use copyElements.
    // 1. int32_t -> uint32_t conversion does not change any bit representation. So we can simply copy them.
    // 2. Hole is represented as JSEmpty in Int32Shape, which lower 32bits is zero. And we expect 0 for undefined, thus this copying simply works.
    if constexpr (Adaptor::typeValue == TypeUint8 || Adaptor::typeValue == TypeInt8) {
        WTF::copyElements(byteCast<uint8_t>(typedSpan().subspan(offset)), std::span { std::bit_cast<const uint64_t*>(array->butterfly()->contiguous().data() + objectOffset), length });
        return;
    }
    if constexpr (Adaptor::typeValue == TypeUint16 || Adaptor::typeValue == TypeInt16) {
        WTF::copyElements(spanReinterpretCast<uint16_t>(typedSpan().subspan(offset)), std::span { std::bit_cast<const uint64_t*>(array->butterfly()->contiguous().data() + objectOffset), length });
        return;
    }
    if constexpr (Adaptor::typeValue == TypeUint32 || Adaptor::typeValue == TypeInt32) {
        WTF::copyElements(spanReinterpretCast<uint32_t>(typedSpan().subspan(offset)), std::span { std::bit_cast<const uint64_t*>(array->butterfly()->contiguous().data() + objectOffset), length });
        return;
    }

    auto* destination = typedVector() + offset;
    const auto* source = array->butterfly()->contiguous().data() + objectOffset;
    for (size_t i = 0; i < length; ++i) {
        JSValue value = source[i].get();
        destination[i] = value ? Adaptor::toNativeFromInt32(value.asInt32()) : Adaptor::toNativeFromUndefined();
    }
}

template<typename Adaptor>
void JSGenericTypedArrayView<Adaptor>::copyFromDoubleShapeArray(size_t offset, JSArray* array, size_t objectOffset, size_t length)
{
    ASSERT(canAccessRangeQuickly(offset, length));
    ASSERT((array->indexingType() & IndexingShapeMask) == DoubleShape);
    ASSERT(Adaptor::typeValue != TypeBigInt64 && Adaptor::typeValue != TypeBigUint64);
    ASSERT((length + objectOffset) <= array->length());
    ASSERT(array->isIteratorProtocolFastAndNonObservable());

    if constexpr (Adaptor::typeValue == TypeFloat64 || Adaptor::typeValue == TypeFloat32) {
        WTF::copyElements(typedSpan().subspan(offset), std::span<const double> { array->butterfly()->contiguousDouble().data() + objectOffset, length });
        return;
    }

    auto* destination = typedVector() + offset;
    const auto* source = array->butterfly()->contiguousDouble().data() + objectOffset;
    for (size_t i = 0; i < length; ++i)
        destination[i] = Adaptor::toNativeFromDouble(source[i]);
}

template<typename Adaptor>
bool JSGenericTypedArrayView<Adaptor>::setFromArrayLike(JSGlobalObject* globalObject, size_t offset, JSObject* object, size_t objectOffset, size_t length)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    bool success = validateRange(globalObject, offset, length);
    EXCEPTION_ASSERT(!scope.exception() == success);
    if (!success)
        return false;

    // It is not valid to ever call object->get() with an index of more than MAX_ARRAY_INDEX.
    // So we iterate in the optimized loop up to MAX_ARRAY_INDEX, then if there is anything to do beyond this, we rely on slower code.
    size_t safeUnadjustedLength = std::min(length, static_cast<size_t>(MAX_ARRAY_INDEX) + 1);
    size_t safeLength = objectOffset <= safeUnadjustedLength ? safeUnadjustedLength - objectOffset : 0;

    if constexpr (TypedArrayStorageType != TypeBigInt64 && TypedArrayStorageType != TypeBigUint64) {
        if (JSArray* array = dynamicDowncast<JSArray>(object); array && isJSArray(array)) [[likely]] {
            if (safeLength == length && (safeLength + objectOffset) <= array->length() && array->isIteratorProtocolFastAndNonObservable()) {
                IndexingType indexingType = array->indexingType() & IndexingShapeMask;
                if (indexingType == Int32Shape) {
                    copyFromInt32ShapeArray(offset, array, objectOffset, safeLength);
                    return true;
                }
                if (indexingType == DoubleShape) {
                    copyFromDoubleShapeArray(offset, array, objectOffset, safeLength);
                    return true;
                }
            }
        }
    }

    for (size_t i = 0; i < safeLength; ++i) {
        ASSERT(i + objectOffset <= MAX_ARRAY_INDEX);
        JSValue value = object->get(globalObject, static_cast<unsigned>(i + objectOffset));
        RETURN_IF_EXCEPTION(scope, false);
        success &= setIndex(globalObject, offset + i, value);
        EXCEPTION_ASSERT(!scope.exception() || !success);
    }
    for (size_t i = safeLength; i < length; ++i) {
        JSValue value = object->get(globalObject, static_cast<uint64_t>(i + objectOffset));
        RETURN_IF_EXCEPTION(scope, false);
        success &= setIndex(globalObject, offset + i, value);
        EXCEPTION_ASSERT(!scope.exception() || !success);
    }
    return success;
}

template<typename Adaptor>
bool JSGenericTypedArrayView<Adaptor>::setFromArrayLike(JSGlobalObject* globalObject, size_t offset, JSValue sourceValue)
{
    // https://tc39.es/ecma262/#sec-settypedarrayfromarraylike

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (isDetached()) {
        throwTypeError(globalObject, scope, typedArrayBufferHasBeenDetachedErrorMessage);
        return false;
    }

    if (JSArray* array = dynamicDowncast<JSArray>(sourceValue); array && isJSArray(array)) [[likely]]
        RELEASE_AND_RETURN(scope, setFromArrayLike(globalObject, offset, array, 0, array->length()));

    size_t targetLength = this->length();

    JSObject* source = sourceValue.toObject(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    JSValue sourceLengthValue = source->get(globalObject, Identifiers::lengthAtom());
    RETURN_IF_EXCEPTION(scope, { });
    size_t sourceLength = sourceLengthValue.toLength(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    if (offset > MAX_ARRAY_BUFFER_SIZE || !isSumSmallerThanOrEqual(sourceLength, offset, targetLength)) {
        throwRangeError(globalObject, scope, "Range consisting of offset and length are out of bounds"_s);
        return false;
    }

    // It is not valid to ever call source->get() with an index of more than MAX_ARRAY_INDEX.
    // So we iterate in the optimized loop up to MAX_ARRAY_INDEX, then if there is anything to do beyond this, we rely on slower code.
    size_t safeLength = std::min(sourceLength, static_cast<size_t>(MAX_ARRAY_INDEX) + 1);
    bool success = true;
    for (size_t i = 0; i < safeLength; ++i) {
        ASSERT(i <= MAX_ARRAY_INDEX);
        JSValue value = source->get(globalObject, static_cast<unsigned>(i));
        RETURN_IF_EXCEPTION(scope, false);
        success &= setIndex(globalObject, offset + i, value);
        EXCEPTION_ASSERT(!scope.exception() || !success);
    }
    for (size_t i = safeLength; i < sourceLength; ++i) {
        JSValue value = source->get(globalObject, static_cast<uint64_t>(i));
        RETURN_IF_EXCEPTION(scope, false);
        success &= setIndex(globalObject, offset + i, value);
        EXCEPTION_ASSERT(!scope.exception() || !success);
    }
    return success;
}

template<typename Adaptor>
ArrayBuffer* JSGenericTypedArrayView<Adaptor>::existingBuffer()
{
    return existingBufferInButterfly();
}

template<typename Adaptor>
bool JSGenericTypedArrayView<Adaptor>::getOwnPropertySlot(
    JSObject* object, JSGlobalObject* globalObject, PropertyName propertyName, PropertySlot& slot)
{
    JSGenericTypedArrayView* thisObject = uncheckedDowncast<JSGenericTypedArrayView>(object);

    if (std::optional<uint32_t> index = parseIndex(propertyName))
        return getOwnPropertySlotByIndex(thisObject, globalObject, index.value(), slot);

    // https://tc39.es/ecma262/#sec-typedarray-getownproperty: a canonical numeric index string never
    // reaches the ordinary lookup, and yields an element exactly when it is a valid integer index.
    std::optional<uint64_t> integerIndex;
    if (isCanonicalNumericIndexString(propertyName.uid(), &integerIndex)) {
        if (!integerIndex) [[likely]]
            return false;
        VM& vm = globalObject->vm();
        auto scope = DECLARE_THROW_SCOPE(vm);
        if (thisObject->isDetached() || !thisObject->inBounds(integerIndex.value()))
            return false;
        size_t index = integerIndex.value(); // inBounds() has shown it is a length, so it fits.
        JSValue value;
        if constexpr (Adaptor::canConvertToJSQuickly) {
            UNUSED_VARIABLE(scope);
            value = thisObject->getIndexQuickly(index);
        } else {
            auto nativeValue = thisObject->getIndexQuicklyAsNativeValue(index);
            value = Adaptor::toJSValue(globalObject, nativeValue);
            RETURN_IF_EXCEPTION(scope, false);
        }
        slot.setValue(thisObject, static_cast<unsigned>(PropertyAttribute::None), value);
        return true;
    }

    return Base::getOwnPropertySlot(thisObject, globalObject, propertyName, slot);
}

template<typename Adaptor>
bool JSGenericTypedArrayView<Adaptor>::put(
    JSCell* cell, JSGlobalObject* globalObject, PropertyName propertyName, JSValue value,
    PutPropertySlot& slot)
{
    JSGenericTypedArrayView* thisObject = uncheckedDowncast<JSGenericTypedArrayView>(cell);

    // https://tc39.es/ecma262/#sec-typedarray-set
    if (std::optional<uint32_t> index = parseIndex(propertyName)) {
        if (isThisValueAltered(slot, thisObject)) [[unlikely]] {
            if (thisObject->isDetached() || !thisObject->inBounds(index.value()))
                return true;
            return ordinarySetSlow(globalObject, thisObject, propertyName, value, slot.thisValue(), slot.isStrictMode());
        }
        return putByIndex(thisObject, globalObject, index.value(), value, slot.isStrictMode());
    }

    std::optional<uint64_t> integerIndex;
    if (isCanonicalNumericIndexString(propertyName.uid(), &integerIndex)) {
        if (isThisValueAltered(slot, thisObject)) [[unlikely]] {
            if (!integerIndex || thisObject->isDetached() || !thisObject->inBounds(integerIndex.value()))
                return true;
            return ordinarySetSlow(globalObject, thisObject, propertyName, value, slot.thisValue(), slot.isStrictMode());
        }
        // TypedArraySetElement coerces the RHS before deciding whether the index is valid, so cases like
        // '-0' and '1.1' are still obliged to give it a chance to throw. setIndex() does the same.
        if (integerIndex) [[unlikely]]
            thisObject->setIndex(globalObject, integerIndex.value(), value);
        else
            toNativeFromValue<Adaptor>(globalObject, value);
        return true;
    }

    return Base::put(thisObject, globalObject, propertyName, value, slot);
}

template<typename Adaptor>
bool JSGenericTypedArrayView<Adaptor>::defineOwnProperty(
    JSObject* object, JSGlobalObject* globalObject, PropertyName propertyName,
    const PropertyDescriptor& descriptor, bool shouldThrow)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSGenericTypedArrayView* thisObject = uncheckedDowncast<JSGenericTypedArrayView>(object);

    // https://tc39.es/ecma262/#sec-typedarray-defineownproperty. A key past MAX_ARRAY_INDEX arrives as a
    // canonical numeric index string, so the index comes from there instead.
    std::optional<uint64_t> index = parseIndex(propertyName);
    bool isCanonicalNumeric = false;
    if (!index) [[unlikely]] {
        std::optional<uint64_t> integerIndex;
        isCanonicalNumeric = isCanonicalNumericIndexString(propertyName.uid(), &integerIndex);
        index = integerIndex;
    }

    if (index) {
        auto throwTypeErrorIfNeeded = [&] (ASCIILiteral errorMessage) -> bool {
            if (shouldThrow)
                throwTypeError(globalObject, scope, makeString(errorMessage, *index).impl());
            return false;
        };

        if (thisObject->isDetached())
            return typeError(globalObject, scope, shouldThrow, typedArrayBufferHasBeenDetachedErrorMessage);

        if (!thisObject->inBounds(index.value()))
            return throwTypeErrorIfNeeded("Attempting to store out-of-bounds property on a typed array at index: "_s);

        if (descriptor.isAccessorDescriptor())
            return throwTypeErrorIfNeeded("Attempting to store accessor property on a typed array at index: "_s);

        if (descriptor.configurablePresent() && !descriptor.configurable())
            return throwTypeErrorIfNeeded("Attempting to store non-configurable property on a typed array at index: "_s);

        if (descriptor.enumerablePresent() && !descriptor.enumerable())
            return throwTypeErrorIfNeeded("Attempting to store non-enumerable property on a typed array at index: "_s);

        if (descriptor.writablePresent() && !descriptor.writable())
            return throwTypeErrorIfNeeded("Attempting to store non-writable property on a typed array at index: "_s);

        scope.release();
        if (descriptor.value())
            thisObject->setIndex(globalObject, index.value(), descriptor.value());

        return true;
    }

    if (isCanonicalNumeric)
        return typeError(globalObject, scope, shouldThrow, "Attempting to store canonical numeric string property on a typed array"_s);

    RELEASE_AND_RETURN(scope, Base::defineOwnProperty(thisObject, globalObject, propertyName, descriptor, shouldThrow));
}

template<typename Adaptor>
bool JSGenericTypedArrayView<Adaptor>::deleteProperty(
    JSCell* cell, JSGlobalObject* globalObject, PropertyName propertyName, DeletePropertySlot& slot)
{
    JSGenericTypedArrayView* thisObject = uncheckedDowncast<JSGenericTypedArrayView>(cell);

    if (std::optional<uint32_t> index = parseIndex(propertyName))
        return deletePropertyByIndex(thisObject, globalObject, index.value());

    std::optional<uint64_t> integerIndex;
    if (isCanonicalNumericIndexString(propertyName.uid(), &integerIndex)) {
        // Integer-indexed elements can't be deleted, so we must return false when the index is valid.
        if (integerIndex) [[unlikely]]
            return thisObject->isDetached() || !thisObject->inBounds(integerIndex.value());
        return true;
    }

    return Base::deleteProperty(thisObject, globalObject, propertyName, slot);
}

template<typename Adaptor>
bool JSGenericTypedArrayView<Adaptor>::getOwnPropertySlotByIndex(
    JSObject* object, JSGlobalObject* globalObject, unsigned propertyName, PropertySlot& slot)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSGenericTypedArrayView* thisObject = uncheckedDowncast<JSGenericTypedArrayView>(object);

    if (thisObject->isDetached() || !thisObject->inBounds(propertyName))
        return false;

    JSValue value;
    if constexpr (Adaptor::canConvertToJSQuickly) {
        UNUSED_VARIABLE(scope);
        value = thisObject->getIndexQuickly(propertyName);
    } else {
        auto nativeValue = thisObject->getIndexQuicklyAsNativeValue(propertyName);
        value = Adaptor::toJSValue(globalObject, nativeValue);
        RETURN_IF_EXCEPTION(scope, false);
    }
    slot.setValue(thisObject, static_cast<unsigned>(PropertyAttribute::None), value);
    return true;
}

template<typename Adaptor>
bool JSGenericTypedArrayView<Adaptor>::putByIndex(
    JSCell* cell, JSGlobalObject* globalObject, unsigned propertyName, JSValue value, bool)
{
    JSGenericTypedArrayView* thisObject = uncheckedDowncast<JSGenericTypedArrayView>(cell);
    thisObject->setIndex(globalObject, propertyName, value);
    return true;
}

template<typename Adaptor>
bool JSGenericTypedArrayView<Adaptor>::deletePropertyByIndex(
    JSCell* cell, JSGlobalObject*, unsigned propertyName)
{
    // Integer-indexed elements can't be deleted, so we must return false when the index is valid.
    JSGenericTypedArrayView* thisObject = uncheckedDowncast<JSGenericTypedArrayView>(cell);
    return thisObject->isDetached() || !thisObject->inBounds(propertyName);
}

template<typename Adaptor>
void JSGenericTypedArrayView<Adaptor>::getOwnPropertyNames(
    JSObject* object, JSGlobalObject* globalObject, PropertyNameArrayBuilder& array, DontEnumPropertiesMode mode)
{
    VM& vm = globalObject->vm();
    JSGenericTypedArrayView* thisObject = uncheckedDowncast<JSGenericTypedArrayView>(object);

    if (array.includeStringProperties()) {
        uint64_t length = thisObject->length();
        for (uint64_t i = 0; i < length; ++i)
            array.add(Identifier::from(vm, i));
    }

    thisObject->getOwnNonIndexPropertyNames(globalObject, array, mode);
}

template<typename Adaptor>
size_t JSGenericTypedArrayView<Adaptor>::estimatedSize(JSCell* cell, VM& vm)
{
    JSGenericTypedArrayView* thisObject = uncheckedDowncast<JSGenericTypedArrayView>(cell);

    if (thisObject->m_mode == OversizeTypedArray)
        return Base::estimatedSize(thisObject, vm) + thisObject->byteLengthRaw();
    if (thisObject->m_mode == FastTypedArray && thisObject->hasVector())
        return Base::estimatedSize(thisObject, vm) + thisObject->byteLengthRaw();

    return Base::estimatedSize(thisObject, vm);
}

template<typename Adaptor>
template<typename Visitor>
void JSGenericTypedArrayView<Adaptor>::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    JSGenericTypedArrayView* thisObject = uncheckedDowncast<JSGenericTypedArrayView>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);

    TypedArrayMode mode;
    void* vector;
    size_t byteSize;

    {
        Locker locker { thisObject->cellLock() };
        mode = thisObject->m_mode;
        vector = thisObject->vector();
        byteSize = thisObject->byteLengthRaw();
    }

    switch (mode) {
    case FastTypedArray: {
        if (vector)
            visitor.markAuxiliary(vector);
        break;
    }

    case OversizeTypedArray: {
        visitor.reportExtraMemoryVisited(byteSize);
        break;
    }

    case WastefulTypedArray:
    case ResizableNonSharedWastefulTypedArray:
    case ResizableNonSharedAutoLengthWastefulTypedArray:
    case GrowableSharedWastefulTypedArray:
    case GrowableSharedAutoLengthWastefulTypedArray:
        break;

    case DataViewMode:
    case ResizableNonSharedDataViewMode:
    case ResizableNonSharedAutoLengthDataViewMode:
    case GrowableSharedDataViewMode:
    case GrowableSharedAutoLengthDataViewMode:
        RELEASE_ASSERT_NOT_REACHED();
        break;
    }
}

DEFINE_VISIT_CHILDREN_WITH_MODIFIER(template<typename Adaptor>, JSGenericTypedArrayView<Adaptor>);

template<typename Adaptor> inline size_t JSGenericTypedArrayView<Adaptor>::byteLength() const
{
    // https://tc39.es/proposal-resizablearraybuffer/#sec-get-%typedarray%.prototype.bytelength
    if (canUseRawFieldsDirectly()) [[likely]]
        return byteLengthRaw();
    IdempotentArrayBufferByteLengthGetter<std::memory_order_seq_cst> getter;
    return integerIndexedObjectByteLength(const_cast<JSGenericTypedArrayView*>(this), getter);
}

template<typename Adaptor> inline size_t JSGenericTypedArrayView<Adaptor>::byteLengthRaw() const
{
    return lengthRaw() << logElementSize(Adaptor::typeValue);
}

template<typename Adaptor> inline const typename Adaptor::Type* JSGenericTypedArrayView<Adaptor>::typedVector() const
{
    return std::bit_cast<const typename Adaptor::Type*>(vector());
}

template<typename Adaptor> inline typename Adaptor::Type* JSGenericTypedArrayView<Adaptor>::typedVector()
{
    return std::bit_cast<typename Adaptor::Type*>(vector());
}

template<typename Adaptor> inline bool JSGenericTypedArrayView<Adaptor>::inBounds(uint64_t i) const
{
    if (canUseRawFieldsDirectly()) [[likely]]
        return i < lengthRaw();
    size_t bufferByteLength = const_cast<JSGenericTypedArrayView*>(this)->existingBufferInButterfly()->byteLength();
    size_t byteOffset = const_cast<JSGenericTypedArrayView*>(this)->byteOffsetRaw();
    size_t byteLength = byteLengthRaw() + byteOffset; // Keep in mind that byteLengthRaw returns 0 for AutoLength TypedArray.
    if (byteLength > bufferByteLength)
        return false;
    if (isAutoLength()) {
        constexpr size_t logSize = logElementSize(Adaptor::typeValue);
        size_t remainingLength = bufferByteLength - byteOffset;
        return i < (remainingLength >> logSize);
    }
    return i < lengthRaw();
}

// These methods are meant to match indexed access methods that JSObject
// supports - hence the slight redundancy.
template<typename Adaptor> inline bool JSGenericTypedArrayView<Adaptor>::canGetIndexQuickly(size_t i) const
{
    return inBounds(i) && Adaptor::canConvertToJSQuickly;
}

template<typename Adaptor> inline bool JSGenericTypedArrayView<Adaptor>::canSetIndexQuickly(size_t i, JSValue value) const
{
    return inBounds(i) && value.isNumber() && Adaptor::canConvertToJSQuickly;
}

template<typename Adaptor> inline typename Adaptor::Type JSGenericTypedArrayView<Adaptor>::getIndexQuicklyAsNativeValue(size_t i) const
{
    ASSERT(inBounds(i));
    return typedVector()[i];
}

template<typename Adaptor> inline JSValue JSGenericTypedArrayView<Adaptor>::getIndexQuickly(size_t i) const
{
    return Adaptor::toJSValue(nullptr, getIndexQuicklyAsNativeValue(i));
}

template<typename Adaptor> inline void JSGenericTypedArrayView<Adaptor>::setIndexQuicklyToNativeValue(size_t i, typename Adaptor::Type value)
{
    ASSERT(inBounds(i));
    typedVector()[i] = value;
}

template<typename Adaptor> inline void JSGenericTypedArrayView<Adaptor>::setIndexQuickly(size_t i, JSValue value)
{
    ASSERT(!value.isObject());
    setIndexQuicklyToNativeValue(i, toNativeFromValue<Adaptor>(value));
}

template<typename Adaptor> inline bool JSGenericTypedArrayView<Adaptor>::setIndex(JSGlobalObject* globalObject, uint64_t i, JSValue jsValue)
{
    VM& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    typename Adaptor::Type value = toNativeFromValue<Adaptor>(globalObject, jsValue);
    RETURN_IF_EXCEPTION(scope, false);

    if (isDetached())
        return true;

    if (!inBounds(i))
        return false;

    setIndexQuicklyToNativeValue(static_cast<size_t>(i), value); // inBounds() has shown it is a length, so it fits.
    return true;
}

template<typename Adaptor> inline auto JSGenericTypedArrayView<Adaptor>::toAdaptorNativeFromValue(JSGlobalObject* globalObject, JSValue jsValue) -> ElementType
{
    return toNativeFromValue<Adaptor>(globalObject, jsValue);
}

template<typename Adaptor> inline auto JSGenericTypedArrayView<Adaptor>::toAdaptorNativeFromValueWithoutCoercion(JSValue jsValue) -> std::optional<ElementType>
{
    return toNativeFromValueWithoutCoercion<Adaptor>(jsValue);
}

template<typename Adaptor> inline auto JSGenericTypedArrayView<Adaptor>::sort([[maybe_unused]] IsVisibleToScript isVisibleToScript) -> SortResult
{
    RELEASE_ASSERT(!isDetached());
    IdempotentArrayBufferByteLengthGetter<std::memory_order_seq_cst> getter;
    auto lengthValue = integerIndexedObjectLength(this, getter);
    if (!lengthValue)
        return SortResult::Failed;

    size_t length = lengthValue.value();

    auto originalSpan = typedSpan();

#if USE(BUN_JSC_ADDITIONS)
    bool needsSnapshot = isVisibleToScript == IsVisibleToScript::Yes;
#else
    bool needsSnapshot = isShared();
#endif

    if constexpr (elementSize == 1) {
        // Measured crossover. Below this, clearing the histograms costs more than std::sort, which
        // uses insertion sort on inputs this short.
        constexpr size_t countingSortThreshold = 128;
        if (length >= countingSortThreshold) {
            countingSort(originalSpan.first(length));
            return SortResult::Success;
        }
    } else {
        // Measured crossovers against std::sort on randomly distributed input. Below these, the histogram
        // pass and the scratch allocation cost more than std::sort, which uses insertion sort on short
        // inputs. The crossover climbs with the element size because a wider element needs more passes.
        constexpr size_t radixSortThreshold = elementSize == 2 ? 128 : (elementSize == 4 ? 512 : 8192);
        if (length >= radixSortThreshold) {
            if (radixSort(originalSpan.first(length)))
                return SortResult::Success;
        }
    }

    auto elements = originalSpan.first(length);
    auto workingSet = elements;
    Vector<ElementType, 64> snapshot;
    if (needsSnapshot) {
        constexpr size_t maxLengthWithoutSnapshot = 16;
        constexpr size_t maxUnsharedSnapshotSize = 1 * MB;
        if (isShared()) {
            if (!snapshot.tryGrow(length)) [[unlikely]]
                return SortResult::OutOfMemory;
        } else if (length <= maxLengthWithoutSnapshot || elements.size_bytes() > maxUnsharedSnapshotSize || !snapshot.tryGrow(length)) {
            if constexpr (Adaptor::isFloat) {
                for (auto& element : elements)
                    element = purifyNaN(element);
            }
            introSort(elements, 2 * std::bit_width(length));
            return SortResult::Success;
        }
        workingSet = snapshot.mutableSpan();
        WTF::copyElements(workingSet, spanConstCast<const ElementType>(elements));
    }

    auto array = workingSet.data();
    switch (Adaptor::typeValue) {
    case TypeFloat16:
        sortFloat<int16_t>(array, array + length);
        break;
    case TypeFloat32:
        sortFloat<int32_t>(array, array + length);
        break;
    case TypeFloat64:
        sortFloat<int64_t>(array, array + length);
        break;
    default:
        std::sort(array, array + length);
        break;
    }

    if (needsSnapshot)
        WTF::copyElements(elements, spanConstCast<const ElementType>(workingSet));

    return SortResult::Success;
}

template<typename Adaptor> inline bool JSGenericTypedArrayView<Adaptor>::canAccessRangeQuickly(size_t offset, size_t length)
{
    return isSumSmallerThanOrEqual(offset, length, this->length());
}

template<typename Adaptor> inline Structure* JSGenericTypedArrayView<Adaptor>::createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
{
    return Structure::create(vm, globalObject, prototype, TypeInfo(typeForTypedArrayType(Adaptor::typeValue), StructureFlags), info(), NonArray | MayHaveIndexedAccessors);
}

template<typename Adaptor> template<typename, SubspaceAccess access>
inline GCClient::IsoSubspace* JSGenericTypedArrayView<Adaptor>::subspaceFor(VM& vm)
{
    switch (Adaptor::typeValue) {
    case TypeInt8:
        return vm.int8ArraySpace<access>();
    case TypeInt16:
        return vm.int16ArraySpace<access>();
    case TypeInt32:
        return vm.int32ArraySpace<access>();
    case TypeUint8:
        return vm.uint8ArraySpace<access>();
    case TypeUint8Clamped:
        return vm.uint8ClampedArraySpace<access>();
    case TypeUint16:
        return vm.uint16ArraySpace<access>();
    case TypeUint32:
        return vm.uint32ArraySpace<access>();
    case TypeFloat16:
        return vm.float16ArraySpace<access>();
    case TypeFloat32:
        return vm.float32ArraySpace<access>();
    case TypeFloat64:
        return vm.float64ArraySpace<access>();
    case TypeBigInt64:
        return vm.bigInt64ArraySpace<access>();
    case TypeBigUint64:
        return vm.bigUint64ArraySpace<access>();
    default:
        RELEASE_ASSERT_NOT_REACHED();
        return nullptr;
    }
}

template<typename Adaptor>  template<typename IntegralType>
inline void JSGenericTypedArrayView<Adaptor>::sortFloat(ElementType* begin, ElementType* end)
{
    // FIXME: Need to get m_length once.
    ASSERT(sizeof(IntegralType) == sizeof(ElementType));

    // Since there might be another view that sets the bits of
    // our floats to NaNs with negative sign bits we need to
    // purify the array.
    // We use a separate function here to avoid the strict aliasing rule.
    // We could use a union but ASAN seems to frown upon that.
    for (auto it = begin; it != end; ++it)
        *it = purifyNaN(*it);

    std::sort(reinterpret_cast_ptr<IntegralType*>(begin), reinterpret_cast_ptr<IntegralType*>(end), [](IntegralType a, IntegralType b) {
        if (a >= 0 || b >= 0)
            return a < b;
        return a > b;
    });
}

template<typename Adaptor>
ALWAYS_INLINE auto JSGenericTypedArrayView<Adaptor>::sortKey(ElementType value) -> SortKeyType
{
    auto bits = std::bit_cast<SortKeyType>(value);
    if constexpr (Adaptor::isFloat) {
        // A negative float's magnitude bits run backwards relative to unsigned order, so every bit
        // is flipped; a positive one only needs its sign bit set to sort above every negative.
        auto negative = static_cast<SortKeyType>(-static_cast<SortKeyType>(bits >= sortKeySignBit));
        return bits ^ (negative | sortKeySignBit);
    } else if constexpr (std::is_signed_v<ElementType>)
        return bits ^ sortKeySignBit;
    else
        return bits;
}

template<typename Adaptor>
inline bool JSGenericTypedArrayView<Adaptor>::isNonDescending(std::span<const ElementType> elements)
{
    constexpr size_t stride = SIMD::stride<SortKeyType>;
    ASSERT(elements.size() > stride);

    auto* bits = std::bit_cast<const SortKeyType*>(elements.data());
    auto signBitVector = SIMD::splat<SortKeyType>(sortKeySignBit);
    auto magnitudeMaskVector = SIMD::splat<SortKeyType>(static_cast<SortKeyType>(~sortKeySignBit));

    auto toKey = [&](auto value) ALWAYS_INLINE_LAMBDA {
        if constexpr (Adaptor::isFloat) {
            auto negative = SIMD::lessThan(magnitudeMaskVector, value);
            return SIMD::bitXor(value, SIMD::bitOr(negative, signBitVector));
        } else if constexpr (std::is_signed_v<ElementType>)
            return SIMD::bitXor(value, signBitVector);
        else
            return value;
    };

    // A NaN is reported as an inversion. Distinct NaN bit patterns have distinct keys and a negative
    // NaN keys below -Infinity, so key order is only the order a typed array sort requires once NaN
    // has been canonicalized, which the full sort does and this scan does not.
    auto hasInversion = [&](size_t index) ALWAYS_INLINE_LAMBDA {
        auto lower = SIMD::load(bits + index);
        auto upper = SIMD::load(bits + index + 1);
        auto inversions = SIMD::lessThan(toKey(upper), toKey(lower));
        if constexpr (Adaptor::isFloat) {
            constexpr SortKeyType infinityBits = [] {
                if constexpr (elementSize == 2) {
                    // Float16 https://en.wikipedia.org/wiki/Half-precision_floating-point_format
                    return static_cast<SortKeyType>(0b0'11111'0000000000U);
                } else if constexpr (elementSize == 4) {
                    // Float32 https://en.wikipedia.org/wiki/Single-precision_floating-point_format
                    return static_cast<SortKeyType>(0b0'11111111'00000000000000000000000U);
                } else {
                    // Float64 https://en.wikipedia.org/wiki/Double-precision_floating-point_format
                    return static_cast<SortKeyType>(0b0'11111111111'0000000000000000000000000000000000000000000000000000ULL);
                }
            }();
            auto infinityVector = SIMD::splat<SortKeyType>(infinityBits);
            auto isNaN = [&](auto value) ALWAYS_INLINE_LAMBDA {
                return SIMD::lessThan(infinityVector, SIMD::bitAnd(value, magnitudeMaskVector));
            };
            inversions = SIMD::bitOr(inversions, isNaN(lower), isNaN(upper));
        }
        return SIMD::isNonZero(inversions);
    };

    size_t lastBlock = elements.size() - 1 - stride;
    for (size_t index = 0; index < lastBlock; index += stride) {
        if (hasInversion(index))
            return false;
    }
    return !hasInversion(lastBlock);
}

template<typename Adaptor>
inline void JSGenericTypedArrayView<Adaptor>::countingSort(std::span<ElementType> elements)
{
    static_assert(sizeof(ElementType) == 1);

    // This stops at the first inversion, so it costs one block of comparisons on unsorted input, and
    // it reduces the already sorted case to a single scan.
    if (isNonDescending(elements))
        return;

    if constexpr (sizeof(size_t) > sizeof(uint32_t)) {
        if (elements.size() > std::numeric_limits<uint32_t>::max()) [[unlikely]] {
            countingSortWithCounters<uint64_t>(elements);
            return;
        }
    }
    countingSortWithCounters<uint32_t>(elements);
}

template<typename Adaptor>
template<typename CounterType>
inline void JSGenericTypedArrayView<Adaptor>::countingSortWithCounters(std::span<ElementType> elements)
{
    // Flipping the sign bit orders signed values the same way as unsigned ones, putting -128 in
    // bucket 0 and 127 in bucket 255.
    constexpr uint8_t signBias = std::is_signed_v<ElementType> ? 0x80 : 0;

    constexpr size_t bucketCount = 256;

    // Interleaving several histograms keeps repeated values from serializing. Incrementing a counter
    // otherwise has to wait for the previous increment of that same counter to forward out of the
    // store buffer, which costs several cycles per element on inputs with few distinct values.
    constexpr size_t histogramCount = 4;
    std::array<std::array<CounterType, bucketCount>, histogramCount> counts { };

    size_t index = 0;
    for (; index + histogramCount <= elements.size(); index += histogramCount) {
        for (size_t histogram = 0; histogram < histogramCount; ++histogram)
            ++counts[histogram][static_cast<uint8_t>(elements[index + histogram]) ^ signBias];
    }
    for (; index < elements.size(); ++index)
        ++counts[0][static_cast<uint8_t>(elements[index]) ^ signBias];

    // While this is scanning 256 elements twice, actually this is faster due to removing branch mis-prediction
    // for sparse results.
    std::array<CounterType, bucketCount> totals;
    std::array<uint64_t, bucketCount / 64> occupied;
    for (unsigned word = 0; word < occupied.size(); ++word) {
        uint64_t bits = 0;
        for (unsigned bit = 0; bit < 64; ++bit) {
            unsigned bucket = word * 64 + bit;
            CounterType count = 0;
            for (size_t histogram = 0; histogram < histogramCount; ++histogram)
                count += counts[histogram][bucket];
            totals[bucket] = count;
            bits |= static_cast<uint64_t>(!!count) << bit;
        }
        occupied[word] = bits;
    }

    auto* cursor = elements.data();
    for (unsigned word = 0; word < occupied.size(); ++word) {
        uint64_t bits = occupied[word];
        while (bits) {
            unsigned bucket = word * 64 + std::countr_zero(bits);
            bits &= bits - 1;
            CounterType count = totals[bucket];
            std::fill_n(cursor, count, static_cast<ElementType>(bucket ^ signBias));
            cursor += count;
        }
    }
    ASSERT(cursor == elements.data() + elements.size());
}

template<typename Adaptor>
inline bool JSGenericTypedArrayView<Adaptor>::hasFewDistinctValues(std::span<const ElementType> elements)
{
    // std::sort is close to linear on an input holding very few distinct values, and it beats radix
    // sort there no matter how few digits vary, because the histogram pass alone costs a large
    // fraction of the whole sort. Recognizing such an input has to happen before that pass is paid
    // for, so this samples instead of counting exactly. Samples are spread over the whole span rather
    // than taken from the front, so a sorted-looking prefix cannot stand in for the rest.
    constexpr size_t sampleCount = 32;
    constexpr unsigned distinctLimit = 4;

    std::array<SortKeyType, distinctLimit> seen;
    unsigned seenCount = 0;
    size_t step = std::max<size_t>(1, elements.size() / sampleCount);
    for (size_t index = 0; index < elements.size(); index += step) {
        auto bits = std::bit_cast<SortKeyType>(elements[index]);
        bool isKnown = false;
        for (unsigned seenIndex = 0; seenIndex < seenCount; ++seenIndex) {
            if (seen[seenIndex] == bits) {
                isKnown = true;
                break;
            }
        }
        if (!isKnown) {
            if (seenCount == distinctLimit)
                return false;
            seen[seenCount++] = bits;
        }
    }
    return true;
}

template<typename Adaptor>
NEVER_INLINE void JSGenericTypedArrayView<Adaptor>::introSort(std::span<ElementType> elements, unsigned depthLimit)
{
    auto isLess = [](ElementType a, ElementType b) {
        return sortKey(a) < sortKey(b);
    };

    auto moveToFront = [](std::span<ElementType> range, auto predicate) {
        size_t count = 0;
        for (auto& element : range) {
            ElementType value = element;
            element = range[count];
            range[count] = value;
            count += predicate(sortKey(value));
        }
        return count;
    };

    constexpr size_t insertionSortThreshold = 16;
    while (elements.size() > insertionSortThreshold) {
        if (!depthLimit--) {
            std::make_heap(elements.begin(), elements.end(), isLess);
            std::sort_heap(elements.begin(), elements.end(), isLess);
            return;
        }

        auto sample = [&](uint64_t ordinal) {
            return sortKey(elements[WTF::intHash(static_cast<uint64_t>(elements.size()) * 3 + ordinal) % elements.size()]);
        };
        SortKeyType a = sample(0);
        SortKeyType b = sample(1);
        SortKeyType c = sample(2);
        SortKeyType pivot = std::max(std::min(a, b), std::min(std::max(a, b), c));

        size_t count = moveToFront(elements, [pivot](SortKeyType key) { return key < pivot; });
        if (count)
            introSort(elements.first(count), depthLimit);
        else
            count = moveToFront(elements, [pivot](SortKeyType key) { return key == pivot; });
        elements = elements.subspan(count);
    }

    for (size_t next = 1; next < elements.size(); ++next) {
        ElementType value = elements[next];
        size_t index = next;
        for (; index && isLess(value, elements[index - 1]); --index)
            elements[index] = elements[index - 1];
        elements[index] = value;
    }
}

template<typename Adaptor>
NEVER_INLINE bool JSGenericTypedArrayView<Adaptor>::radixSort(std::span<ElementType> elements)
{
    static_assert(elementSize > 1);
    ASSERT(elements.size() > SIMD::stride<SortKeyType>);

    // This stops at the first inversion, so it costs one block of comparisons on unsorted input, and
    // it reduces the already sorted case to a single scan.
    if (isNonDescending(elements))
        return true;

    // Both checks come before any allocation, so handing off to std::sort costs nothing but the scans.
    if (hasFewDistinctValues(elements))
        return false;

    if constexpr (sizeof(size_t) > sizeof(uint32_t)) {
        if (elements.size() > std::numeric_limits<uint32_t>::max()) [[unlikely]]
            return radixSortWithCounters<uint64_t>(elements);
    }
    return radixSortWithCounters<uint32_t>(elements);
}

template<typename Adaptor>
template<typename CounterType>
inline bool JSGenericTypedArrayView<Adaptor>::radixSortWithCounters(std::span<ElementType> elements)
{
    constexpr unsigned digitCount = elementSize;
    constexpr size_t bucketCount = 256;

    // Interleaving several histograms keeps repeated values from serializing: incrementing a counter
    // otherwise has to wait for the previous increment of that same counter to forward out of the
    // store buffer. Each element already performs digitCount independent increments, which covers
    // that latency on its own once there are enough of them, and measurement only found interleaving
    // worth its larger table for two digit elements.
    constexpr size_t histogramCount = digitCount == 2 ? 4 : 1;

    size_t length = elements.size();

    auto source = elements;

    Vector<ElementType, 0> snapshot;
    if (isShared()) {
        if (!snapshot.tryGrow(length)) [[unlikely]]
            return false;
        WTF::copyElements(snapshot.mutableSpan(), spanConstCast<const ElementType>(elements));
        source = snapshot.mutableSpan();
    }

    std::array<std::array<std::array<CounterType, bucketCount>, digitCount>, histogramCount> counts { };

    auto accumulate = [&](size_t index, size_t histogram) ALWAYS_INLINE_LAMBDA {
        ElementType value = source[index];
        if constexpr (Adaptor::isFloat) {
            // Canonicalizing NaN here is what makes the key ordering correct: a negative NaN would
            // otherwise key below -Infinity, and a typed array sort must place NaN last.
            value = purifyNaN(value);
            source[index] = value;
        }
        SortKeyType key = sortKey(value);
        for (unsigned digit = 0; digit < digitCount; ++digit)
            ++counts[histogram][digit][static_cast<uint8_t>(key >> (digit * 8))];
    };

    size_t index = 0;
    for (; index + histogramCount <= length; index += histogramCount) {
        for (size_t histogram = 0; histogram < histogramCount; ++histogram)
            accumulate(index + histogram, histogram);
    }
    for (; index < length; ++index)
        accumulate(index, 0);

    // Merge the interleaved histograms into the first, and while scanning each digit note how many buckets it uses.
    // A digit holding one value for every element cannot change the order, so it needs no pass.
    std::array<unsigned, digitCount> activeDigits;
    unsigned activeDigitCount = 0;
    for (unsigned digit = 0; digit < digitCount; ++digit) {
        unsigned usedBuckets = 0;
        for (size_t bucket = 0; bucket < bucketCount; ++bucket) {
            CounterType count = counts[0][digit][bucket];
            for (size_t histogram = 1; histogram < histogramCount; ++histogram)
                count += counts[histogram][digit][bucket];
            counts[0][digit][bucket] = count;
            if (count)
                ++usedBuckets;
        }
        if (usedBuckets > 1)
            activeDigits[activeDigitCount++] = digit;
    }

    Vector<ElementType, 0> scratch;
    if (!scratch.tryGrow(length)) [[unlikely]]
        return false;
    auto destination = scratch.mutableSpan();

    auto abandonPass = [&] {
        if (destination.data() == elements.data())
            WTF::copyElements(elements, spanConstCast<const ElementType>(source));
        return false;
    };

    std::array<CounterType, bucketCount> cursors;
    for (unsigned active = 0; active < activeDigitCount; ++active) {
        unsigned digit = activeDigits[active];
        unsigned shift = digit * 8;

        CounterType offset = 0;
        for (size_t bucket = 0; bucket < bucketCount; ++bucket) {
            cursors[bucket] = offset;
            offset += counts[0][digit][bucket];
        }
        ASSERT(offset == length);

        // Stability is what makes the least-significant-digit-first order work: a later pass must
        // preserve the relative order an earlier one established.
        for (size_t cursor = 0; cursor < length; ++cursor) {
            ElementType value = source[cursor];
            size_t position = cursors[static_cast<uint8_t>(sortKey(value) >> shift)]++;
            if (position >= destination.size()) [[unlikely]]
                return abandonPass();
            destination[position] = value;
        }

        CounterType bucketEnd = 0;
        for (size_t bucket = 0; bucket < bucketCount; ++bucket) {
            bucketEnd += counts[0][digit][bucket];
            if (cursors[bucket] != bucketEnd) [[unlikely]]
                return abandonPass();
        }

        std::swap(source, destination);
    }

    if (source.data() != elements.data())
        WTF::copyElements(elements, spanConstCast<const ElementType>(source));
    return true;
}

template<typename PassedAdaptor> inline Structure* JSGenericResizableOrGrowableSharedTypedArrayView<PassedAdaptor>::createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
{
    return Structure::create(vm, globalObject, prototype, TypeInfo(typeForTypedArrayType(Base::Adaptor::typeValue), StructureFlags), info(), NonArray | MayHaveIndexedAccessors);
}

template<typename PassedAdaptor> inline bool JSGenericResizableOrGrowableSharedTypedArrayView<PassedAdaptor>::preventExtensions(JSObject* cell, JSGlobalObject* globalObject)
{
    // https://tc39.es/ecma262/#sec-typedarray-preventextensions
    auto* object = uncheckedDowncast<JSGenericResizableOrGrowableSharedTypedArrayView<PassedAdaptor>>(cell);
    if (object->isAutoLength())
        return false;
    if (object->isResizableNonShared())
        return false;
    return Base::preventExtensions(object, globalObject);
}

} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
