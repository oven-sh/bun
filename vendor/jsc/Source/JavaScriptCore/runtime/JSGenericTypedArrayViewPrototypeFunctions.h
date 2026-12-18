/*
 * Copyright (C) 2015-2023 Apple Inc. All rights reserved.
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
/*
 * Part of TypedArray#fill code derived from bun, MIT licensed.
 * https://github.com/Jarred-Sumner/bun-releases-for-updater
 *
 * Copyright (C) 2022 Jarred Sumner. All rights reserved.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
*/

#pragma once

#include "CachedCallInlines.h"
#include "Error.h"
#include "InterpreterInlines.h"
#include "JSArrayBufferViewInlines.h"
#include "JSCBuiltins.h"
#include "JSCJSValueInlines.h"
#include "JSFunction.h"
#include "JSGenericTypedArrayViewInlines.h"
#include "JSGenericTypedArrayViewPrototypeInlines.h"
#include "JSStringJoiner.h"
#include "StableSort.h"
#include "TypedArrayAdaptors.h"
#include "TypedArrayController.h"
#include "VMEntryScopeInlines.h"
#include <wtf/Atomics.h>
#include <wtf/StdLibExtras.h>

#if OS(DARWIN)
#include <strings.h>
#endif

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

namespace JSGenericTypedArrayViewPrototypeFunctionsInternal {
static constexpr bool verbose = false;
}

template<typename ViewClass>
ALWAYS_INLINE bool speciesWatchpointIsValid(JSGlobalObject* globalObject, ViewClass* thisObject)
{
    auto* prototype = globalObject->typedArrayPrototype(ViewClass::TypedArrayStorageType);

    if (globalObject->typedArraySpeciesWatchpointSet(ViewClass::TypedArrayStorageType).state() == ClearWatchpoint) {
        globalObject->tryInstallTypedArraySpeciesWatchpoint(ViewClass::TypedArrayStorageType);
        ASSERT(globalObject->typedArraySpeciesWatchpointSet(ViewClass::TypedArrayStorageType).state() != ClearWatchpoint);
    }

    return !thisObject->hasCustomProperties()
        && prototype == thisObject->getPrototypeDirect()
        && globalObject->typedArraySpeciesWatchpointSet(ViewClass::TypedArrayStorageType).state() == IsWatched
        && globalObject->typedArrayConstructorSpeciesWatchpointSet().state() == IsWatched;
}

// This implements 22.2.4.7 TypedArraySpeciesCreate
// Note, that this function throws.
// https://tc39.es/ecma262/#typedarray-species-create
// constructArgs fills the caller's buffer and returns how many entries it used.
static constexpr size_t maximumSpeciesConstructArguments = 3;

template<typename ViewClass, typename Functor, typename SlowPathArgsConstructor>
inline JSArrayBufferView* speciesConstruct(JSGlobalObject* globalObject, ViewClass* exemplar, NOESCAPE const Functor& defaultConstructor, NOESCAPE const SlowPathArgsConstructor& constructArgs, std::optional<size_t> length)
{
    VM& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    bool inSameRealm = exemplar->realm() == globalObject;
    if (inSameRealm) [[likely]] {
        bool isValid = speciesWatchpointIsValid(globalObject, exemplar);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (isValid) [[likely]]
            RELEASE_AND_RETURN(scope, defaultConstructor());
    }

    JSValue constructorValue = exemplar->get(globalObject, vm.propertyNames->constructor);
    RETURN_IF_EXCEPTION(scope, nullptr);

    if (constructorValue.isUndefined())
        RELEASE_AND_RETURN(scope, defaultConstructor());

    if (!constructorValue.isObject()) [[unlikely]] {
        throwTypeError(globalObject, scope, "constructor Property should not be null"_s);
        return nullptr;
    }

    // Even though exemplar is extended, still we can try to use watchpoints to avoid @@species lookup if the obtained constructor is ViewClass's constructor.
    JSObject* viewClassConstructor = globalObject->typedArrayConstructor(ViewClass::TypedArrayStorageType);
    JSObject* constructor = uncheckedDowncast<JSObject>(constructorValue);
    if (constructor == viewClassConstructor) [[likely]] {
        if (inSameRealm && globalObject->typedArraySpeciesWatchpointSet(ViewClass::TypedArrayStorageType).state() == IsWatched && globalObject->typedArrayConstructorSpeciesWatchpointSet().state() == IsWatched) [[likely]]
            RELEASE_AND_RETURN(scope, defaultConstructor());
    }

    JSValue species = constructor->get(globalObject, vm.propertyNames->speciesSymbol);
    RETURN_IF_EXCEPTION(scope, nullptr);

    if (species.isUndefinedOrNull())
        RELEASE_AND_RETURN(scope, defaultConstructor());

    // If species constructor ends up the same to viewClassConstructor, let's use default fast path.
    if (species == viewClassConstructor)
        RELEASE_AND_RETURN(scope, defaultConstructor());

    std::array<EncodedJSValue, maximumSpeciesConstructArguments> args { };
    unsigned argCount = constructArgs(args);
    RETURN_IF_EXCEPTION(scope, nullptr);

    JSValue result = construct(globalObject, species, ArgList { args.data(), argCount }, "species is not a constructor"_s);
    RETURN_IF_EXCEPTION(scope, nullptr);

    if (JSArrayBufferView* view = dynamicDowncast<JSArrayBufferView>(result); view) [[likely]] {
        if (view->type() == DataViewType) [[unlikely]] {
            throwTypeError(globalObject, scope, "species constructor did not return a TypedArray View"_s);
            return nullptr;
        }

        validateTypedArray(globalObject, view);
        RETURN_IF_EXCEPTION(scope, nullptr);

        // https://tc39.es/ecma262/#typedarray-create
        // 3. If argumentList is a List of a single Number, then
        // a. If newTypedArray.[[ArrayLength]] < R(argumentList[0]), throw a TypeError exception.
        if (length) {
            if (view->length() < length.value()) [[unlikely]] {
                throwTypeError(globalObject, scope, "TypedArray.prototype.slice constructed typed array of insufficient length"_s);
                return nullptr;
            }
        }

        // https://tc39.es/ecma262/#typedarray-species-create
        // If result.[[ContentType]] ≠ exemplar.[[ContentType]], throw a TypeError exception.
        if (contentType(view->type()) != ViewClass::contentType) [[unlikely]] {
            throwTypeError(globalObject, scope, "Content types of source and created typed arrays are different"_s);
            return nullptr;
        }

        return view;
    }

    throwTypeError(globalObject, scope, "species constructor did not return a TypedArray View"_s);
    return nullptr;
}

inline size_t argumentClampedIndexFromStartOrEnd(JSGlobalObject* globalObject, JSValue value, size_t length, size_t undefinedValue = 0)
{
    if (value.isUndefined())
        return undefinedValue;

    if (value.isInt32()) [[likely]] {
        int64_t indexInt = value.asInt32();
        if (indexInt < 0) {
            indexInt += length;
            return indexInt < 0 ? 0 : static_cast<size_t>(indexInt);
        }
        return static_cast<size_t>(indexInt) > length ? length : static_cast<size_t>(indexInt);
    }

    double indexDouble = value.toIntegerOrInfinity(globalObject);
    if (indexDouble < 0) {
        indexDouble += length;
        return indexDouble < 0 ? 0 : static_cast<size_t>(indexDouble);
    }
    return indexDouble > length ? length : static_cast<size_t>(indexDouble);
}

enum class ForEachDirection { Forward, Backward };
template<ForEachDirection direction, typename ViewClass, typename Functor>
static ALWAYS_INLINE void typedArrayViewForEachImpl(JSGlobalObject* globalObject, VM& vm, ViewClass* thisObject, size_t length, NOESCAPE const Functor& functor)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto forEachLoop = [&](auto&& loopBody) ALWAYS_INLINE_LAMBDA {
        if constexpr (direction == ForEachDirection::Forward) {
            for (size_t index = 0; index < length; ++index) {
                auto status = loopBody(index);
                RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, void());
                if (IterationStatus::Done == status)
                    return;
            }
        } else {
            size_t index = length;
            while (index--) {
                auto status = loopBody(index);
                RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, void());
                if (IterationStatus::Done == status)
                    return;
            }
        }
    };

    if (!thisObject->isResizableNonShared()) [[likely]] {
        // Fixed-length TypedArrays backed by non-shared ArrayBuffers cannot shrink and go out of
        // bounds, and only need to check for detachment.
        //
        // But they may have their vectors move:
        // - Non-wasteful TypedArrays that don't have a backing ArrayBuffer yet can transition to
        //   being wasteful, and having an ArrayBuffer and change backing stores.
        // - BoundsChecking Wasm memories can reallocate.
        const bool hasStableVector = thisObject->hasArrayBuffer() && !thisObject->possiblySharedBuffer()->isWasmMemory();
        auto* array = hasStableVector ? thisObject->typedVector() : nullptr;

        forEachLoop([&](size_t index) ALWAYS_INLINE_LAMBDA -> IterationStatus {
            JSValue element = jsUndefined();
            auto nativeValue = ViewClass::Adaptor::toNativeFromUndefined();
            if (!thisObject->isDetached()) [[likely]] {
                nativeValue = (hasStableVector ? array : thisObject->typedVector())[index];
                element = ViewClass::Adaptor::toJSValue(globalObject, nativeValue);
                RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, { });
            }

            return functor(element, index, nativeValue);
        });

        return;
    }

    forEachLoop([&](size_t index) ALWAYS_INLINE_LAMBDA -> IterationStatus {
        JSValue element = jsUndefined();
        auto nativeValue = ViewClass::Adaptor::toNativeFromUndefined();
        if (!thisObject->isDetached() && thisObject->inBounds(index)) [[likely]] {
            nativeValue = thisObject->typedVector()[index];
            element = ViewClass::Adaptor::toJSValue(globalObject, nativeValue);
            RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, { });
        }

        return functor(element, index, nativeValue);
    });
}

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewProtoFuncSet(VM& vm, JSGlobalObject* globalObject, CallFrame* callFrame)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    // 22.2.3.22
    ViewClass* thisObject = uncheckedDowncast<ViewClass>(callFrame->thisValue());

    if (!callFrame->argumentCount()) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "Expected at least one argument"_s);

    size_t offset;
    if (callFrame->argumentCount() >= 2) {
        double offsetNumber = callFrame->uncheckedArgument(1).toIntegerOrInfinity(globalObject);
        RETURN_IF_EXCEPTION(scope, { });
        if (offsetNumber < 0) [[unlikely]]
            return throwVMRangeError(globalObject, scope, "Offset should not be negative"_s);
        if (offsetNumber <= maxSafeInteger() && offsetNumber <= static_cast<double>(std::numeric_limits<size_t>::max()))
            offset = offsetNumber;
        else
            offset = std::numeric_limits<size_t>::max();
    } else
        offset = 0;

    validateTypedArray(globalObject, thisObject);
    RETURN_IF_EXCEPTION(scope, { });

    JSValue source = callFrame->uncheckedArgument(0);

    if (source.isObject() && isTypedView(asObject(source)->type())) {
        JSArrayBufferView* sourceView = uncheckedDowncast<JSArrayBufferView>(source);
        IdempotentArrayBufferByteLengthGetter<std::memory_order_seq_cst> getter;
        auto lengthValue = integerIndexedObjectLength(sourceView, getter);
        if (!lengthValue) [[unlikely]]
            return throwVMTypeError(globalObject, scope, typedArrayBufferHasBeenDetachedErrorMessage);
        scope.release();
        thisObject->setFromTypedArray(globalObject, offset, sourceView, 0, lengthValue.value(), CopyType::Unobservable);
        return JSValue::encode(jsUndefined());
    }

    scope.release();
    thisObject->setFromArrayLike(globalObject, offset, source);
    return JSValue::encode(jsUndefined());
}

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewProtoFuncCopyWithin(VM& vm, JSGlobalObject* globalObject, CallFrame* callFrame)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    // 22.2.3.5
    ViewClass* thisObject = uncheckedDowncast<ViewClass>(callFrame->thisValue());
    validateTypedArray(globalObject, thisObject);
    RETURN_IF_EXCEPTION(scope, { });

    size_t length = thisObject->length();
    size_t to = argumentClampedIndexFromStartOrEnd(globalObject, callFrame->argument(0), length);
    RETURN_IF_EXCEPTION(scope, { });
    size_t from = argumentClampedIndexFromStartOrEnd(globalObject, callFrame->argument(1), length);
    RETURN_IF_EXCEPTION(scope, { });
    size_t final = argumentClampedIndexFromStartOrEnd(globalObject, callFrame->argument(2), length, length);
    RETURN_IF_EXCEPTION(scope, { });

    if (final < from)
        return JSValue::encode(callFrame->thisValue());

    ASSERT(to <= length);
    ASSERT(from <= length);
    size_t count = std::min(length - std::max(to, from), final - from);

    if (count > 0) {
        IdempotentArrayBufferByteLengthGetter<std::memory_order_seq_cst> getter;
        auto updatedLength = integerIndexedObjectLength(thisObject, getter);
        if (!updatedLength) [[unlikely]]
            return throwVMTypeError(globalObject, scope, typedArrayBufferHasBeenDetachedErrorMessage);

        // ResizableArrayBuffer can shrink the length. Thus, we need to check again to see whether we can copy things.
        // https://tc39.es/proposal-resizablearraybuffer/#sec-%typedarray%.prototype.copywithin
        if (updatedLength.value() != length) {
            length = updatedLength.value();
            if (std::max(to, from) + count > length) {
                // Either to or from index is larger than the updated length. In this case, we do not need to copy anything and finish copyWithin.
                if (std::max(to, from) > length)
                    return JSValue::encode(callFrame->thisValue());
                count = length - std::max(to, from);
            }
        }

        typename ViewClass::ElementType* array = thisObject->typedVector();
        memmove(array + to, array + from, count * thisObject->elementSize);
    }

    return JSValue::encode(callFrame->thisValue());
}

#if defined(__GLIBC__) || OS(FREEBSD)
// For shared memory, indexOf and includes call this function instead of find8, which calls memchr. Another thread can
// change an element during the search. Returning the index of an element that was equal to the target at some point is
// fine, even if the element has changed since then. But under concurrent writes, glibc's SSE2 memchr and FreeBSD's
// amd64 memchr can return an unrelated position, where the element was never equal to the target. This function returns
// an index only if the value that it reads from that element is equal to the target.
template<typename ElementType>
static ALWAYS_INLINE size_t sharedTypedArrayIndexOf(ElementType* array, size_t length, ElementType target, size_t index)
{
    for (; index < length; ++index) {
        if (WTF::atomicLoad<MemoryOrder::Relaxed>(array + index) == target)
            return index;
    }
    return WTF::notFound;
}
#endif

#if OS(LINUX) && defined(__GLIBC__)
// For shared memory, lastIndexOf calls this function instead of reverseFind8. With glibc on Linux, reverseFind8 calls
// memrchr, and this #if uses the same condition. Another thread can change an element during the search. Returning the
// index of an element that was equal to the target at some point is fine, even if the element has changed since then.
// But under concurrent writes, the SSE2 memrchr of glibc 2.35 and earlier can return an unrelated position, where the
// element was never equal to the target. This function returns an index only if the value that it reads from that
// element is equal to the target.
template<typename ElementType>
static ALWAYS_INLINE size_t sharedTypedArrayLastIndexOf(ElementType* array, size_t searchLength, ElementType target)
{
    size_t index = searchLength;
    while (index--) {
        if (WTF::atomicLoad<MemoryOrder::Relaxed>(array + index) == target)
            return index;
    }
    return WTF::notFound;
}
#endif

template<typename ViewClass>
static ALWAYS_INLINE size_t typedArrayIndexOfImpl(ViewClass* thisObject, typename ViewClass::ElementType* array, size_t length, typename ViewClass::ElementType target, size_t index)
{
    if (index >= length)
        return WTF::notFound;

    if constexpr (ViewClass::Adaptor::isInteger) {
        if constexpr (ViewClass::elementSize == 1) {
#if defined(__GLIBC__) || OS(FREEBSD)
            if (thisObject->isShared()) [[unlikely]]
                return sharedTypedArrayIndexOf(array, length, target, index);
#else
            UNUSED_PARAM(thisObject);
#endif
            auto* result = std::bit_cast<typename ViewClass::ElementType*>(WTF::find8(std::bit_cast<const uint8_t*>(array + index), target, length - index));
#if USE(BUN_JSC_ADDITIONS) && (defined(__GLIBC__) || OS(FREEBSD))
            // In Bun another thread may write a typed array that is not shared while JavaScript runs: a pending fs.read() fills its buffer from the thread pool.
            // memchr may then return a position that never held the target (see sharedTypedArrayIndexOf()), so what it found is read again.
            if (result) {
                size_t found = result - array;
                if (found < index || found >= length || WTF::atomicLoad<MemoryOrder::Relaxed>(result) != target) [[unlikely]]
                    return sharedTypedArrayIndexOf(array, length, target, index);
            }
#endif
            if (result)
                return result - array;
            return WTF::notFound;
        }

        if constexpr (ViewClass::elementSize == 2) {
            auto* result = std::bit_cast<typename ViewClass::ElementType*>(WTF::find16(std::bit_cast<const uint16_t*>(array + index), target, length - index));
            if (result)
                return result - array;
            return WTF::notFound;
        }

        if constexpr (ViewClass::elementSize == 4) {
            auto* result = std::bit_cast<typename ViewClass::ElementType*>(WTF::find32(std::bit_cast<const uint32_t*>(array + index), target, length - index));
            if (result)
                return result - array;
            return WTF::notFound;
        }

        if constexpr (ViewClass::elementSize == 8) {
            auto* result = std::bit_cast<typename ViewClass::ElementType*>(WTF::find64(std::bit_cast<const uint64_t*>(array + index), target, length - index));
            if (result)
                return result - array;
            return WTF::notFound;
        }
    }

    if constexpr (ViewClass::Adaptor::isFloat) {
        if constexpr (ViewClass::elementSize == 2) {
            auto* result = std::bit_cast<typename ViewClass::ElementType*>(WTF::findFloat16(std::bit_cast<const Float16*>(array + index), target, length - index));
            if (result)
                return result - array;
            return WTF::notFound;
        }

        if constexpr (ViewClass::elementSize == 4) {
            auto* result = std::bit_cast<typename ViewClass::ElementType*>(WTF::findFloat(std::bit_cast<const float*>(array + index), target, length - index));
            if (result)
                return result - array;
            return WTF::notFound;
        }

        if constexpr (ViewClass::elementSize == 8) {
            auto* result = std::bit_cast<typename ViewClass::ElementType*>(WTF::findDouble(std::bit_cast<const double*>(array + index), target, length - index));
            if (result)
                return result - array;
            return WTF::notFound;
        }
    }

    ASSERT_NOT_REACHED();
    return WTF::notFound;
}

template<typename ViewClass>
static ALWAYS_INLINE size_t typedArrayLastIndexOfImpl(ViewClass* thisObject, typename ViewClass::ElementType* array, size_t searchLength, typename ViewClass::ElementType target)
{
    if (!searchLength)
        return WTF::notFound;

    if constexpr (ViewClass::Adaptor::isInteger) {
        if constexpr (ViewClass::elementSize == 1) {
#if OS(LINUX) && defined(__GLIBC__)
            if (thisObject->isShared()) [[unlikely]]
                return sharedTypedArrayLastIndexOf(array, searchLength, target);
#else
            UNUSED_PARAM(thisObject);
#endif
            auto* result = std::bit_cast<typename ViewClass::ElementType*>(WTF::reverseFind8(std::bit_cast<const uint8_t*>(array), target, searchLength));
#if USE(BUN_JSC_ADDITIONS) && OS(LINUX) && defined(__GLIBC__)
            // As in typedArrayIndexOfImpl(): in Bun what memrchr found is read again (see sharedTypedArrayLastIndexOf()).
            if (result) {
                size_t found = result - array;
                if (found >= searchLength || WTF::atomicLoad<MemoryOrder::Relaxed>(result) != target) [[unlikely]]
                    return sharedTypedArrayLastIndexOf(array, searchLength, target);
            }
#endif
            if (result)
                return result - array;
            return WTF::notFound;
        }

        if constexpr (ViewClass::elementSize == 2) {
            auto* result = std::bit_cast<typename ViewClass::ElementType*>(WTF::reverseFind16(std::bit_cast<const uint16_t*>(array), target, searchLength));
            if (result)
                return result - array;
            return WTF::notFound;
        }

        if constexpr (ViewClass::elementSize == 4) {
            auto* result = std::bit_cast<typename ViewClass::ElementType*>(WTF::reverseFind32(std::bit_cast<const uint32_t*>(array), target, searchLength));
            if (result)
                return result - array;
            return WTF::notFound;
        }

        if constexpr (ViewClass::elementSize == 8) {
            auto* result = std::bit_cast<typename ViewClass::ElementType*>(WTF::reverseFind64(std::bit_cast<const uint64_t*>(array), target, searchLength));
            if (result)
                return result - array;
            return WTF::notFound;
        }
    }

    if constexpr (ViewClass::Adaptor::isFloat) {
        if constexpr (ViewClass::elementSize == 2) {
            auto* result = std::bit_cast<typename ViewClass::ElementType*>(WTF::reverseFindFloat16(std::bit_cast<const Float16*>(array), target, searchLength));
            if (result)
                return result - array;
            return WTF::notFound;
        }

        if constexpr (ViewClass::elementSize == 4) {
            auto* result = std::bit_cast<typename ViewClass::ElementType*>(WTF::reverseFindFloat(std::bit_cast<const float*>(array), target, searchLength));
            if (result)
                return result - array;
            return WTF::notFound;
        }

        if constexpr (ViewClass::elementSize == 8) {
            auto* result = std::bit_cast<typename ViewClass::ElementType*>(WTF::reverseFindDouble(std::bit_cast<const double*>(array), target, searchLength));
            if (result)
                return result - array;
            return WTF::notFound;
        }
    }

    ASSERT_NOT_REACHED();
    return WTF::notFound;
}

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewProtoFuncIncludes(VM& vm, JSGlobalObject* globalObject, CallFrame* callFrame)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    ViewClass* thisObject = uncheckedDowncast<ViewClass>(callFrame->thisValue());
    validateTypedArray(globalObject, thisObject);
    RETURN_IF_EXCEPTION(scope, { });

    size_t length = thisObject->length();

    if (!length)
        return JSValue::encode(jsBoolean(false));

    JSValue valueToFind = callFrame->argument(0);

    size_t index = argumentClampedIndexFromStartOrEnd(globalObject, callFrame->argument(1), length);
    RETURN_IF_EXCEPTION(scope, { });

    size_t updatedLength = 0;
    {
        IdempotentArrayBufferByteLengthGetter<std::memory_order_seq_cst> getter;
        auto lengthValue = integerIndexedObjectLength(thisObject, getter);
        if (!lengthValue) [[unlikely]]
            return JSValue::encode(jsBoolean(index < length && valueToFind.isUndefined()));

        updatedLength = lengthValue.value();
    }

    typename ViewClass::ElementType* array = thisObject->typedVector();
    auto targetOption = ViewClass::toAdaptorNativeFromValueWithoutCoercion(valueToFind);
    if (!targetOption) {
        // Even though our TypedArray's length is updated, we iterate up to `length`.
        // So, if `updatedLength` is smaller than `length`, we will see undefined after that.
        return JSValue::encode(jsBoolean(index < length && updatedLength < length && valueToFind.isUndefined()));
    }

    scope.assertNoExceptionExceptTermination();
    RELEASE_ASSERT(!thisObject->isDetached());

    size_t searchLength = std::min<size_t>(length, updatedLength);
    if constexpr (ViewClass::Adaptor::isFloat) {
        if constexpr (ViewClass::elementSize == 2) {
            if (std::isnan(*targetOption)) {
                for (; index < searchLength; ++index) {
                    if (std::isnan(array[index]))
                        return JSValue::encode(jsBoolean(true));
                }
                return JSValue::encode(jsBoolean(false));
            }
        } else {
            if (std::isnan(static_cast<double>(*targetOption))) {
                for (; index < searchLength; ++index) {
                    if (std::isnan(static_cast<double>(array[index])))
                        return JSValue::encode(jsBoolean(true));
                }
                return JSValue::encode(jsBoolean(false));
            }
        }
    }

    size_t result = typedArrayIndexOfImpl<ViewClass>(thisObject, array, searchLength, targetOption.value(), index);
    return JSValue::encode(jsBoolean(result != WTF::notFound));
}

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewProtoFuncIndexOf(VM& vm, JSGlobalObject* globalObject, CallFrame* callFrame)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    // 22.2.3.13
    ViewClass* thisObject = uncheckedDowncast<ViewClass>(callFrame->thisValue());
    validateTypedArray(globalObject, thisObject);
    RETURN_IF_EXCEPTION(scope, { });

    size_t length = thisObject->length();

    if (!length)
        return JSValue::encode(jsNumber(-1));

    JSValue valueToFind = callFrame->argument(0);
    size_t index = argumentClampedIndexFromStartOrEnd(globalObject, callFrame->argument(1), length);
    RETURN_IF_EXCEPTION(scope, { });

    size_t updatedLength = 0;
    {
        IdempotentArrayBufferByteLengthGetter<std::memory_order_seq_cst> getter;
        auto lengthValue = integerIndexedObjectLength(thisObject, getter);
        if (!lengthValue) [[unlikely]] {
            // indexOf only sees elements when HasProperty passed. Thus, even though length gets smaller, the trailing undefineds are not checked.
            return JSValue::encode(jsNumber(-1));
        }

        updatedLength = lengthValue.value();
    }

    typename ViewClass::ElementType* array = thisObject->typedVector();
    auto targetOption = ViewClass::toAdaptorNativeFromValueWithoutCoercion(valueToFind);
    if (!targetOption)
        return JSValue::encode(jsNumber(-1));
    scope.assertNoExceptionExceptTermination();
    RELEASE_ASSERT(!thisObject->isDetached());

    size_t searchLength = std::min<size_t>(length, updatedLength);
    size_t result = typedArrayIndexOfImpl<ViewClass>(thisObject, array, searchLength, targetOption.value(), index);
    if (result == WTF::notFound)
        return JSValue::encode(jsNumber(-1));
    return JSValue::encode(jsNumber(result));
}

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewProtoFuncJoin(VM& vm, JSGlobalObject* globalObject, CallFrame* callFrame)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    ViewClass* thisObject = uncheckedDowncast<ViewClass>(callFrame->thisValue());
    validateTypedArray(globalObject, thisObject);
    RETURN_IF_EXCEPTION(scope, { });

    size_t length = thisObject->length();
    auto joinWithSeparator = [&] (StringView separator) -> EncodedJSValue {
        IdempotentArrayBufferByteLengthGetter<std::memory_order_seq_cst> getter;
        auto updatedLength = integerIndexedObjectLength(thisObject, getter);
        if (!updatedLength) [[unlikely]] {
            JSStringJoiner joiner(separator);
            joiner.reserveCapacity(globalObject, length);
            RETURN_IF_EXCEPTION(scope, { });
            for (size_t i = 0; i < length; i++)
                joiner.appendEmptyString();
            RELEASE_AND_RETURN(scope, JSValue::encode(joiner.join(globalObject)));
        }

        size_t accessibleLength = std::min(length, updatedLength.value());
        std::span<const typename ViewClass::ElementType> elements = thisObject->typedSpan().first(accessibleLength);

        if (length == 1 && accessibleLength == 1) {
            JSValue value = ViewClass::Adaptor::toJSValue(globalObject, elements[0]);
            RETURN_IF_EXCEPTION(scope, { });
            RELEASE_AND_RETURN(scope, JSValue::encode(value.toString(globalObject)));
        }

#if !USE(BUN_JSC_ADDITIONS)
        if constexpr (std::is_integral_v<typename ViewClass::ElementType>) {
            if (!thisObject->isShared())
                RELEASE_AND_RETURN(scope, JSValue::encode(joinIntegerTypedArray(globalObject, elements, length, separator)));
        }
#endif

        // joinIntegerTypedArray() reads every element twice and must find the same values. In Bun another thread may write a typed array that is not
        // shared while JavaScript runs: a pending fs.read() fills its buffer from the thread pool. joinTypedArray() reads every element once.
        RELEASE_AND_RETURN(scope, JSValue::encode(joinTypedArray(globalObject, elements, length, separator)));
    };

    JSValue separatorValue = callFrame->argument(0);
    if (separatorValue.isUndefined())
        return joinWithSeparator(","_s);

    JSString* separatorString = separatorValue.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    auto view = separatorString->view(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    return joinWithSeparator(view);
}

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewProtoFuncFill(VM& vm, JSGlobalObject* globalObject, CallFrame* callFrame)
{
    // https://tc39.es/ecma262/#sec-%typedarray%.prototype.fill
    auto scope = DECLARE_THROW_SCOPE(vm);

    ViewClass* thisObject = uncheckedDowncast<ViewClass>(callFrame->thisValue());
    validateTypedArray(globalObject, thisObject);
    RETURN_IF_EXCEPTION(scope, { });

    size_t length = thisObject->length();
    typename ViewClass::ElementType nativeValue = ViewClass::toAdaptorNativeFromValue(globalObject, callFrame->argument(0));
    RETURN_IF_EXCEPTION(scope, { });

    size_t start = argumentClampedIndexFromStartOrEnd(globalObject, callFrame->argument(1), length, 0);
    RETURN_IF_EXCEPTION(scope, { });
    ASSERT(start <= length);

    size_t end = argumentClampedIndexFromStartOrEnd(globalObject, callFrame->argument(2), length, length);
    RETURN_IF_EXCEPTION(scope, { });
    ASSERT(end <= length);

    // ResizableArrayBuffer can shrink the length. Thus, we need to check again to see whether we can copy things.
    // https://tc39.es/proposal-resizablearraybuffer/#sec-%typedarray%.prototype.fill
    IdempotentArrayBufferByteLengthGetter<std::memory_order_seq_cst> getter;
    auto updatedLength = integerIndexedObjectLength(thisObject, getter);
    if (!updatedLength) [[unlikely]]
        return throwVMTypeError(globalObject, scope, typedArrayBufferHasBeenDetachedErrorMessage);

    end = std::min(end, updatedLength.value());

    if (!(start < end))
        return JSValue::encode(thisObject);

    size_t count = end - start;
    typename ViewClass::ElementType* underlyingVector = thisObject->typedVector();
    ASSERT_UNUSED(count, count <= length);

#if OS(DARWIN)
    if constexpr (ViewClass::elementSize == 8) {
        static_assert(sizeof(decltype(nativeValue)) == 8);
        memset_pattern8(underlyingVector + start, &nativeValue, count * ViewClass::elementSize);
        return JSValue::encode(thisObject);
    }

    if constexpr (ViewClass::elementSize == 4) {
        static_assert(sizeof(decltype(nativeValue)) == 4);
        memset_pattern4(underlyingVector + start, &nativeValue, count * ViewClass::elementSize);
        return JSValue::encode(thisObject);
    }
#endif

    if constexpr (ViewClass::elementSize == 1) {
        static_assert(sizeof(decltype(nativeValue)) == 1);
        memset(underlyingVector + start, nativeValue, count * ViewClass::elementSize);
        return JSValue::encode(thisObject);
    }

    std::fill(underlyingVector + start, underlyingVector + end, nativeValue);
    return JSValue::encode(thisObject);
}

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewProtoFuncLastIndexOf(VM& vm, JSGlobalObject* globalObject, CallFrame* callFrame)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    // 22.2.3.16
    ViewClass* thisObject = uncheckedDowncast<ViewClass>(callFrame->thisValue());
    validateTypedArray(globalObject, thisObject);
    RETURN_IF_EXCEPTION(scope, { });

    size_t length = thisObject->length();

    if (!length)
        return JSValue::encode(jsNumber(-1));

    JSValue valueToFind = callFrame->argument(0);

    size_t index = length - 1;
    if (callFrame->argumentCount() >= 2) {
        JSValue fromValue = callFrame->uncheckedArgument(1);
        double fromDouble = fromValue.toIntegerOrInfinity(globalObject);
        RETURN_IF_EXCEPTION(scope, { });
        if (fromDouble < 0) {
            fromDouble += length;
            if (fromDouble < 0)
                return JSValue::encode(jsNumber(-1));
        }
        if (fromDouble < length)
            index = static_cast<size_t>(fromDouble);
    }

    {
        IdempotentArrayBufferByteLengthGetter<std::memory_order_seq_cst> getter;
        auto lengthValue = integerIndexedObjectLength(thisObject, getter);
        if (!lengthValue) [[unlikely]]
            return JSValue::encode(jsNumber(-1));

        length = lengthValue.value();
        if (!length)
            return JSValue::encode(jsNumber(-1));
        index = std::min(length - 1, index);
    }

    auto targetOption = ViewClass::toAdaptorNativeFromValueWithoutCoercion(valueToFind);
    if (!targetOption)
        return JSValue::encode(jsNumber(-1));

    typename ViewClass::ElementType* array = thisObject->typedVector();
    scope.assertNoExceptionExceptTermination();
    RELEASE_ASSERT(!thisObject->isDetached());

    size_t searchLength = index + 1;
    size_t result = typedArrayLastIndexOfImpl<ViewClass>(thisObject, array, searchLength, targetOption.value());
    if (result == WTF::notFound)
        return JSValue::encode(jsNumber(-1));
    return JSValue::encode(jsNumber(result));
}

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewProtoGetterFuncBuffer(VM&, JSGlobalObject* globalObject, CallFrame* callFrame)
{
    // 22.2.3.3
    ViewClass* thisObject = uncheckedDowncast<ViewClass>(callFrame->thisValue());

    return JSValue::encode(thisObject->possiblySharedJSBuffer(globalObject));
}

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewProtoGetterFuncLength(VM&, JSGlobalObject*, CallFrame* callFrame)
{
    // 22.2.3.17
    ViewClass* thisObject = uncheckedDowncast<ViewClass>(callFrame->thisValue());

    return JSValue::encode(jsNumber(thisObject->length()));
}

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewProtoGetterFuncByteLength(VM&, JSGlobalObject*, CallFrame* callFrame)
{
    // 22.2.3.2
    ViewClass* thisObject = uncheckedDowncast<ViewClass>(callFrame->thisValue());

    return JSValue::encode(jsNumber(thisObject->byteLength()));
}

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewProtoGetterFuncByteOffset(VM&, JSGlobalObject*, CallFrame* callFrame)
{
    // 22.2.3.3
    ViewClass* thisObject = uncheckedDowncast<ViewClass>(callFrame->thisValue());

    return JSValue::encode(jsNumber(thisObject->byteOffset()));
}

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewProtoFuncForEach(VM& vm, JSGlobalObject* globalObject, CallFrame* callFrame)
{
    // https://tc39.es/ecma262/#sec-%typedarray%.prototype.foreach
    auto scope = DECLARE_THROW_SCOPE(vm);

    ViewClass* thisObject = uncheckedDowncast<ViewClass>(callFrame->thisValue());
    validateTypedArray(globalObject, thisObject);
    RETURN_IF_EXCEPTION(scope, { });

    size_t length = thisObject->length();

    JSValue functorValue = callFrame->argument(0);
    auto callData = JSC::getCallDataInline(functorValue);
    if (callData.type == CallData::Type::None) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "TypedArray.prototype.forEach callback must be a function"_s);

    JSValue thisArg = callFrame->argument(1);

    if (CachedCall::supports(callData)) [[likely]] {
        CachedCall cachedCall = CachedCall::create(globalObject, asObject(functorValue), callData, 3);
        RETURN_IF_EXCEPTION(scope, { });

        scope.release();
        typedArrayViewForEachImpl<ForEachDirection::Forward>(globalObject, vm, thisObject, length, [&](JSValue element, size_t index, auto) ALWAYS_INLINE_LAMBDA {
            cachedCall.callWithArguments(globalObject, thisArg, element, jsNumber(index), thisObject);
            return IterationStatus::Continue;
        });
        return JSValue::encode(jsUndefined());
    }

    scope.release();
    typedArrayViewForEachImpl<ForEachDirection::Forward>(globalObject, vm, thisObject, length, [&](JSValue element, size_t index, auto) ALWAYS_INLINE_LAMBDA {
        auto args = WTF::toArray<EncodedJSValue>({
            JSValue::encode(element),
            JSValue::encode(jsNumber(index)),
            JSValue::encode(thisObject),
        });
        call(globalObject, functorValue, callData, thisArg, ArgList { args.data(), args.size() });
        return IterationStatus::Continue;
    });
    return JSValue::encode(jsUndefined());
}

#define JSC_DISPATCH_TYPED_ARRAY(name) \
    case name##ArrayType: { \
        uncheckedDowncast<JS##name##Array>(result)->setIndex(globalObject, index, mapped); \
        break; \
    }

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewProtoFuncMap(VM& vm, JSGlobalObject* globalObject, CallFrame* callFrame)
{
    // https://tc39.es/ecma262/#sec-%typedarray%.prototype.map
    auto scope = DECLARE_THROW_SCOPE(vm);

    ViewClass* thisObject = uncheckedDowncast<ViewClass>(callFrame->thisValue());
    validateTypedArray(globalObject, thisObject);
    RETURN_IF_EXCEPTION(scope, { });

    size_t length = thisObject->length();

    JSValue functorValue = callFrame->argument(0);
    auto callData = JSC::getCallDataInline(functorValue);
    if (callData.type == CallData::Type::None) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "TypedArray.prototype.map callback must be a function"_s);

    JSValue thisArg = callFrame->argument(1);

    JSArrayBufferView* result = speciesConstruct(globalObject, thisObject, [&]() {
        bool isResizableOrGrowableShared = false;
        Structure* structure = globalObject->typedArrayStructure(ViewClass::TypedArrayStorageType, isResizableOrGrowableShared);
        return ViewClass::createUninitialized(globalObject, structure, length);
    }, [&](auto& args) {
        args[0] = JSValue::encode(jsNumber(length));
        return 1;
    }, length);
    RETURN_IF_EXCEPTION(scope, { });

    if (CachedCall::supports(callData)) [[likely]] {
        CachedCall cachedCall = CachedCall::create(globalObject, asObject(functorValue), callData, 3);
        RETURN_IF_EXCEPTION(scope, { });

        scope.release();
        typedArrayViewForEachImpl<ForEachDirection::Forward>(globalObject, vm, thisObject, length, [&](JSValue element, size_t index, auto) ALWAYS_INLINE_LAMBDA {
            auto scope = DECLARE_THROW_SCOPE(vm);

            JSValue mapped = cachedCall.callWithArguments(globalObject, thisArg, element, jsNumber(index), thisObject);
            RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, IterationStatus::Done);

            scope.release();
            switch (result->type()) {
            FOR_EACH_TYPED_ARRAY_TYPE_EXCLUDING_DATA_VIEW(JSC_DISPATCH_TYPED_ARRAY)
            default:
                RELEASE_ASSERT_NOT_REACHED();
                break;
            }
            return IterationStatus::Continue;

        });
        return JSValue::encode(result);
    }

    scope.release();
    typedArrayViewForEachImpl<ForEachDirection::Forward>(globalObject, vm, thisObject, length, [&](JSValue element, size_t index, auto) ALWAYS_INLINE_LAMBDA {
        auto scope = DECLARE_THROW_SCOPE(vm);

        auto args = WTF::toArray<EncodedJSValue>({
            JSValue::encode(element),
            JSValue::encode(jsNumber(index)),
            JSValue::encode(thisObject),
        });

        JSValue mapped = call(globalObject, functorValue, callData, thisArg, ArgList { args.data(), args.size() });
        RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, IterationStatus::Done);

        scope.release();
        switch (result->type()) {
        FOR_EACH_TYPED_ARRAY_TYPE_EXCLUDING_DATA_VIEW(JSC_DISPATCH_TYPED_ARRAY)
        default:
            RELEASE_ASSERT_NOT_REACHED();
            break;
        }
        return IterationStatus::Continue;
    });
    return JSValue::encode(result);
}

#undef JSC_DISPATCH_TYPED_ARRAY

#define JSC_DISPATCH_TYPED_ARRAY(name) \
    case name##ArrayType: { \
        if constexpr (contentType(name##ArrayType) == ViewClass::contentType) { \
            auto to = uncheckedDowncast<JS##name##Array>(result)->typedSpan(); \
            if constexpr (name##ArrayType == Uint8ClampedArrayType) { \
                if constexpr (std::is_same_v<typename decltype(from)::value_type, uint8_t>) { \
                    WTF::copyElements(to, from); \
                    break; \
                } \
            } else if constexpr (requires { WTF::copyElements(to, from); }) { \
                WTF::copyElements(to, from); \
                break; \
            } \
            size_t index = 0; \
            using Adaptor = typename JS##name##Array::Adaptor; \
            for (auto value : from) \
                to[index++] = ViewClass::Adaptor::template convertTo<Adaptor>(value); \
        } \
        break; \
    }

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewProtoFuncFilter(VM& vm, JSGlobalObject* globalObject, CallFrame* callFrame)
{
    // https://tc39.es/ecma262/#sec-%typedarray%.prototype.filter
    auto scope = DECLARE_THROW_SCOPE(vm);

    ViewClass* thisObject = uncheckedDowncast<ViewClass>(callFrame->thisValue());
    validateTypedArray(globalObject, thisObject);
    RETURN_IF_EXCEPTION(scope, { });

    size_t length = thisObject->length();

    JSValue functorValue = callFrame->argument(0);
    auto callData = JSC::getCallDataInline(functorValue);
    if (callData.type == CallData::Type::None) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "TypedArray.prototype.filter callback must be a function"_s);

    JSValue thisArg = callFrame->argument(1);
    Vector<typename ViewClass::ElementType, 256> kept;
    if (!kept.tryReserveInitialCapacity(length)) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return { };
    }

    if (CachedCall::supports(callData)) [[likely]] {
        CachedCall cachedCall = CachedCall::create(globalObject, asObject(functorValue), callData, 3);
        RETURN_IF_EXCEPTION(scope, { });

        typedArrayViewForEachImpl<ForEachDirection::Forward>(globalObject, vm, thisObject, length, [&](JSValue element, size_t index, auto nativeValue) ALWAYS_INLINE_LAMBDA {
            auto scope = DECLARE_THROW_SCOPE(vm);

            JSValue result = cachedCall.callWithArguments(globalObject, thisArg, element, jsNumber(index), thisObject);
            RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, IterationStatus::Done);

            scope.release();
            if (result.toBoolean(globalObject))
                kept.append(nativeValue);
            return IterationStatus::Continue;
        });
        RETURN_IF_EXCEPTION(scope, { });
    } else {
        typedArrayViewForEachImpl<ForEachDirection::Forward>(globalObject, vm, thisObject, length, [&](JSValue element, size_t index, auto nativeValue) ALWAYS_INLINE_LAMBDA {
            auto scope = DECLARE_THROW_SCOPE(vm);

            auto args = WTF::toArray<EncodedJSValue>({
                JSValue::encode(element),
                JSValue::encode(jsNumber(index)),
                JSValue::encode(thisObject),
            });

            JSValue result = call(globalObject, functorValue, callData, thisArg, ArgList { args.data(), args.size() });
            RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, IterationStatus::Done);

            scope.release();
            if (result.toBoolean(globalObject))
                kept.append(nativeValue);
            return IterationStatus::Continue;
        });
        RETURN_IF_EXCEPTION(scope, { });
    }
    length = kept.size();

    JSArrayBufferView* result = speciesConstruct(globalObject, thisObject, [&]() {
        bool isResizableOrGrowableShared = false;
        Structure* structure = globalObject->typedArrayStructure(ViewClass::TypedArrayStorageType, isResizableOrGrowableShared);
        return ViewClass::createUninitialized(globalObject, structure, length);
    }, [&](auto& args) {
        args[0] = JSValue::encode(jsNumber(length));
        return 1;
    }, length);
    RETURN_IF_EXCEPTION(scope, { });

    auto from = kept.span();
    ASSERT(from.size() == length);

    switch (result->type()) {
    FOR_EACH_TYPED_ARRAY_TYPE_EXCLUDING_DATA_VIEW(JSC_DISPATCH_TYPED_ARRAY)
    default:
        RELEASE_ASSERT_NOT_REACHED();
        break;
    }

    return JSValue::encode(result);
}

#undef JSC_DISPATCH_TYPED_ARRAY

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewProtoFuncFind(VM& vm, JSGlobalObject* globalObject, CallFrame* callFrame)
{
    // https://tc39.es/ecma262/#sec-%typedarray%.prototype.find
    auto scope = DECLARE_THROW_SCOPE(vm);

    ViewClass* thisObject = uncheckedDowncast<ViewClass>(callFrame->thisValue());
    validateTypedArray(globalObject, thisObject);
    RETURN_IF_EXCEPTION(scope, { });

    size_t length = thisObject->length();

    JSValue functorValue = callFrame->argument(0);
    auto callData = JSC::getCallDataInline(functorValue);
    if (callData.type == CallData::Type::None) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "TypedArray.prototype.find callback must be a function"_s);

    JSValue thisArg = callFrame->argument(1);

    if (CachedCall::supports(callData)) [[likely]] {
        CachedCall cachedCall = CachedCall::create(globalObject, asObject(functorValue), callData, 3);
        RETURN_IF_EXCEPTION(scope, { });

        scope.release();

        JSValue found = jsUndefined();
        typedArrayViewForEachImpl<ForEachDirection::Forward>(globalObject, vm, thisObject, length, [&](JSValue element, size_t index, auto) ALWAYS_INLINE_LAMBDA -> IterationStatus {
            auto scope = DECLARE_THROW_SCOPE(vm);

            JSValue result = cachedCall.callWithArguments(globalObject, thisArg, element, jsNumber(index), thisObject);
            RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, { });

            scope.release();
            if (result.toBoolean(globalObject)) {
                found = element;
                return IterationStatus::Done;
            }
            return IterationStatus::Continue;
        });
        return JSValue::encode(found);
    }

    scope.release();

    JSValue found = jsUndefined();
    typedArrayViewForEachImpl<ForEachDirection::Forward>(globalObject, vm, thisObject, length, [&](JSValue element, size_t index, auto) ALWAYS_INLINE_LAMBDA -> IterationStatus {
        auto scope = DECLARE_THROW_SCOPE(vm);

        auto args = WTF::toArray<EncodedJSValue>({
            JSValue::encode(element),
            JSValue::encode(jsNumber(index)),
            JSValue::encode(thisObject),
        });

        JSValue result = call(globalObject, functorValue, callData, thisArg, ArgList { args.data(), args.size() });
        RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, { });

        scope.release();
        if (result.toBoolean(globalObject)) {
            found = element;
            return IterationStatus::Done;
        }
        return IterationStatus::Continue;
    });
    return JSValue::encode(found);
}

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewProtoFuncFindIndex(VM& vm, JSGlobalObject* globalObject, CallFrame* callFrame)
{
    // https://tc39.es/ecma262/#sec-%typedarray%.prototype.findindex
    auto scope = DECLARE_THROW_SCOPE(vm);

    ViewClass* thisObject = uncheckedDowncast<ViewClass>(callFrame->thisValue());
    validateTypedArray(globalObject, thisObject);
    RETURN_IF_EXCEPTION(scope, { });

    size_t length = thisObject->length();

    JSValue functorValue = callFrame->argument(0);
    auto callData = JSC::getCallDataInline(functorValue);
    if (callData.type == CallData::Type::None) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "TypedArray.prototype.findIndex callback must be a function"_s);

    JSValue thisArg = callFrame->argument(1);

    if (CachedCall::supports(callData)) [[likely]] {
        CachedCall cachedCall = CachedCall::create(globalObject, asObject(functorValue), callData, 3);
        RETURN_IF_EXCEPTION(scope, { });

        scope.release();

        JSValue found = jsNumber(-1);
        typedArrayViewForEachImpl<ForEachDirection::Forward>(globalObject, vm, thisObject, length, [&](JSValue element, size_t index, auto) ALWAYS_INLINE_LAMBDA -> IterationStatus {
            auto scope = DECLARE_THROW_SCOPE(vm);

            JSValue result = cachedCall.callWithArguments(globalObject, thisArg, element, jsNumber(index), thisObject);
            RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, { });

            scope.release();
            if (result.toBoolean(globalObject)) {
                found = jsNumber(index);
                return IterationStatus::Done;
            }
            return IterationStatus::Continue;
        });
        return JSValue::encode(found);
    }

    scope.release();

    JSValue found = jsNumber(-1);
    typedArrayViewForEachImpl<ForEachDirection::Forward>(globalObject, vm, thisObject, length, [&](JSValue element, size_t index, auto) ALWAYS_INLINE_LAMBDA -> IterationStatus {
        auto scope = DECLARE_THROW_SCOPE(vm);

        auto args = WTF::toArray<EncodedJSValue>({
            JSValue::encode(element),
            JSValue::encode(jsNumber(index)),
            JSValue::encode(thisObject),
        });

        JSValue result = call(globalObject, functorValue, callData, thisArg, ArgList { args.data(), args.size() });
        RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, { });

        scope.release();
        if (result.toBoolean(globalObject)) {
            found = jsNumber(index);
            return IterationStatus::Done;
        }
        return IterationStatus::Continue;
    });
    return JSValue::encode(found);
}

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewProtoFuncFindLast(VM& vm, JSGlobalObject* globalObject, CallFrame* callFrame)
{
    // https://tc39.es/ecma262/#sec-%typedarray%.prototype.findlast
    auto scope = DECLARE_THROW_SCOPE(vm);

    ViewClass* thisObject = uncheckedDowncast<ViewClass>(callFrame->thisValue());
    validateTypedArray(globalObject, thisObject);
    RETURN_IF_EXCEPTION(scope, { });

    size_t length = thisObject->length();

    JSValue functorValue = callFrame->argument(0);
    auto callData = JSC::getCallDataInline(functorValue);
    if (callData.type == CallData::Type::None) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "TypedArray.prototype.findLast callback must be a function"_s);

    JSValue thisArg = callFrame->argument(1);

    if (CachedCall::supports(callData)) [[likely]] {
        CachedCall cachedCall = CachedCall::create(globalObject, asObject(functorValue), callData, 3);
        RETURN_IF_EXCEPTION(scope, { });

        scope.release();

        JSValue found = jsUndefined();
        typedArrayViewForEachImpl<ForEachDirection::Backward>(globalObject, vm, thisObject, length, [&](JSValue element, size_t index, auto) ALWAYS_INLINE_LAMBDA -> IterationStatus {
            auto scope = DECLARE_THROW_SCOPE(vm);

            JSValue result = cachedCall.callWithArguments(globalObject, thisArg, element, jsNumber(index), thisObject);
            RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, { });

            scope.release();
            if (result.toBoolean(globalObject)) {
                found = element;
                return IterationStatus::Done;
            }
            return IterationStatus::Continue;
        });
        return JSValue::encode(found);
    }

    scope.release();

    JSValue found = jsUndefined();
    typedArrayViewForEachImpl<ForEachDirection::Backward>(globalObject, vm, thisObject, length, [&](JSValue element, size_t index, auto) ALWAYS_INLINE_LAMBDA -> IterationStatus {
        auto scope = DECLARE_THROW_SCOPE(vm);

        auto args = WTF::toArray<EncodedJSValue>({
            JSValue::encode(element),
            JSValue::encode(jsNumber(index)),
            JSValue::encode(thisObject),
        });

        JSValue result = call(globalObject, functorValue, callData, thisArg, ArgList { args.data(), args.size() });
        RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, { });

        scope.release();
        if (result.toBoolean(globalObject)) {
            found = element;
            return IterationStatus::Done;
        }
        return IterationStatus::Continue;
    });
    return JSValue::encode(found);
}

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewProtoFuncFindLastIndex(VM& vm, JSGlobalObject* globalObject, CallFrame* callFrame)
{
    // https://tc39.es/ecma262/#sec-%typedarray%.prototype.findlastindex
    auto scope = DECLARE_THROW_SCOPE(vm);

    ViewClass* thisObject = uncheckedDowncast<ViewClass>(callFrame->thisValue());
    validateTypedArray(globalObject, thisObject);
    RETURN_IF_EXCEPTION(scope, { });

    size_t length = thisObject->length();

    JSValue functorValue = callFrame->argument(0);
    auto callData = JSC::getCallDataInline(functorValue);
    if (callData.type == CallData::Type::None) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "TypedArray.prototype.findLastIndex callback must be a function"_s);

    JSValue thisArg = callFrame->argument(1);

    if (CachedCall::supports(callData)) [[likely]] {
        CachedCall cachedCall = CachedCall::create(globalObject, asObject(functorValue), callData, 3);
        RETURN_IF_EXCEPTION(scope, { });

        scope.release();

        JSValue found = jsNumber(-1);
        typedArrayViewForEachImpl<ForEachDirection::Backward>(globalObject, vm, thisObject, length, [&](JSValue element, size_t index, auto) ALWAYS_INLINE_LAMBDA -> IterationStatus {
            auto scope = DECLARE_THROW_SCOPE(vm);

            JSValue result = cachedCall.callWithArguments(globalObject, thisArg, element, jsNumber(index), thisObject);
            RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, { });

            scope.release();
            if (result.toBoolean(globalObject)) {
                found = jsNumber(index);
                return IterationStatus::Done;
            }
            return IterationStatus::Continue;
        });
        return JSValue::encode(found);
    }

    scope.release();

    JSValue found = jsNumber(-1);
    typedArrayViewForEachImpl<ForEachDirection::Backward>(globalObject, vm, thisObject, length, [&](JSValue element, size_t index, auto) ALWAYS_INLINE_LAMBDA -> IterationStatus {
        auto scope = DECLARE_THROW_SCOPE(vm);

        auto args = WTF::toArray<EncodedJSValue>({
            JSValue::encode(element),
            JSValue::encode(jsNumber(index)),
            JSValue::encode(thisObject),
        });

        JSValue result = call(globalObject, functorValue, callData, thisArg, ArgList { args.data(), args.size() });
        RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, { });

        scope.release();
        if (result.toBoolean(globalObject)) {
            found = jsNumber(index);
            return IterationStatus::Done;
        }
        return IterationStatus::Continue;
    });
    return JSValue::encode(found);
}

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewProtoFuncEvery(VM& vm, JSGlobalObject* globalObject, CallFrame* callFrame)
{
    // https://tc39.es/ecma262/#sec-%typedarray%.prototype.every
    auto scope = DECLARE_THROW_SCOPE(vm);

    ViewClass* thisObject = uncheckedDowncast<ViewClass>(callFrame->thisValue());
    validateTypedArray(globalObject, thisObject);
    RETURN_IF_EXCEPTION(scope, { });

    size_t length = thisObject->length();

    JSValue functorValue = callFrame->argument(0);
    auto callData = JSC::getCallDataInline(functorValue);
    if (callData.type == CallData::Type::None) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "TypedArray.prototype.every callback must be a function"_s);

    JSValue thisArg = callFrame->argument(1);

    if (CachedCall::supports(callData)) [[likely]] {
        CachedCall cachedCall = CachedCall::create(globalObject, asObject(functorValue), callData, 3);
        RETURN_IF_EXCEPTION(scope, { });

        scope.release();

        JSValue condition = jsBoolean(true);
        typedArrayViewForEachImpl<ForEachDirection::Forward>(globalObject, vm, thisObject, length, [&](JSValue element, size_t index, auto) ALWAYS_INLINE_LAMBDA -> IterationStatus {
            auto scope = DECLARE_THROW_SCOPE(vm);

            JSValue result = cachedCall.callWithArguments(globalObject, thisArg, element, jsNumber(index), thisObject);
            RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, { });

            scope.release();
            if (!result.toBoolean(globalObject)) {
                condition = jsBoolean(false);
                return IterationStatus::Done;
            }
            return IterationStatus::Continue;
        });
        return JSValue::encode(condition);
    }

    scope.release();

    JSValue condition = jsBoolean(true);
    typedArrayViewForEachImpl<ForEachDirection::Forward>(globalObject, vm, thisObject, length, [&](JSValue element, size_t index, auto) ALWAYS_INLINE_LAMBDA -> IterationStatus {
        auto scope = DECLARE_THROW_SCOPE(vm);

        auto args = WTF::toArray<EncodedJSValue>({
            JSValue::encode(element),
            JSValue::encode(jsNumber(index)),
            JSValue::encode(thisObject),
        });

        JSValue result = call(globalObject, functorValue, callData, thisArg, ArgList { args.data(), args.size() });
        RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, { });

        scope.release();
        if (!result.toBoolean(globalObject)) {
            condition = jsBoolean(false);
            return IterationStatus::Done;
        }
        return IterationStatus::Continue;
    });
    return JSValue::encode(condition);
}

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewProtoFuncSome(VM& vm, JSGlobalObject* globalObject, CallFrame* callFrame)
{
    // https://tc39.es/ecma262/#sec-%typedarray%.prototype.some
    auto scope = DECLARE_THROW_SCOPE(vm);

    ViewClass* thisObject = uncheckedDowncast<ViewClass>(callFrame->thisValue());
    validateTypedArray(globalObject, thisObject);
    RETURN_IF_EXCEPTION(scope, { });

    size_t length = thisObject->length();

    JSValue functorValue = callFrame->argument(0);
    auto callData = JSC::getCallDataInline(functorValue);
    if (callData.type == CallData::Type::None) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "TypedArray.prototype.some callback must be a function"_s);

    JSValue thisArg = callFrame->argument(1);

    if (CachedCall::supports(callData)) [[likely]] {
        CachedCall cachedCall = CachedCall::create(globalObject, asObject(functorValue), callData, 3);
        RETURN_IF_EXCEPTION(scope, { });

        scope.release();

        JSValue condition = jsBoolean(false);
        typedArrayViewForEachImpl<ForEachDirection::Forward>(globalObject, vm, thisObject, length, [&](JSValue element, size_t index, auto) ALWAYS_INLINE_LAMBDA -> IterationStatus {
            auto scope = DECLARE_THROW_SCOPE(vm);

            JSValue result = cachedCall.callWithArguments(globalObject, thisArg, element, jsNumber(index), thisObject);
            RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, { });

            scope.release();
            if (result.toBoolean(globalObject)) {
                condition = jsBoolean(true);
                return IterationStatus::Done;
            }
            return IterationStatus::Continue;
        });
        return JSValue::encode(condition);
    }

    scope.release();

    JSValue condition = jsBoolean(false);
    typedArrayViewForEachImpl<ForEachDirection::Forward>(globalObject, vm, thisObject, length, [&](JSValue element, size_t index, auto) ALWAYS_INLINE_LAMBDA -> IterationStatus {
        auto scope = DECLARE_THROW_SCOPE(vm);

        auto args = WTF::toArray<EncodedJSValue>({
            JSValue::encode(element),
            JSValue::encode(jsNumber(index)),
            JSValue::encode(thisObject),
        });

        JSValue result = call(globalObject, functorValue, callData, thisArg, ArgList { args.data(), args.size() });
        RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, { });

        scope.release();
        if (result.toBoolean(globalObject)) {
            condition = jsBoolean(true);
            return IterationStatus::Done;
        }
        return IterationStatus::Continue;
    });
    return JSValue::encode(condition);
}

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewProtoFuncReduce(VM& vm, JSGlobalObject* globalObject, CallFrame* callFrame)
{
    // https://tc39.es/ecma262/#sec-%typedarray%.prototype.reduce
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* thisObject = uncheckedDowncast<ViewClass>(callFrame->thisValue());
    validateTypedArray(globalObject, thisObject);
    RETURN_IF_EXCEPTION(scope, { });

    const size_t length = thisObject->length();

    JSValue callback = callFrame->argument(0);
    auto callData = JSC::getCallData(callback);
    if (callData.type == CallData::Type::None) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "TypedArray.prototype.reduce callback must be a function"_s);

    const bool hasInitialValue = callFrame->argumentCount() > 1;

    if (!hasInitialValue && !length) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "TypedArray.prototype.reduce of empty array with no initial value"_s);

    JSValue accumulator = hasInitialValue ? callFrame->uncheckedArgument(1) : jsUndefined();

    bool initialized = hasInitialValue;
    if (CachedCall::supports(callData)) [[likely]] {
        CachedCall cachedCall = CachedCall::create(globalObject, asObject(callback), callData, 4);
        RETURN_IF_EXCEPTION(scope, { });

        scope.release();
        typedArrayViewForEachImpl<ForEachDirection::Forward>(globalObject, vm, thisObject, length, [&](JSValue element, size_t index, auto) -> IterationStatus {
            if (!initialized) {
                accumulator = element;
                initialized  = true;
                return IterationStatus::Continue;
            }

            accumulator = cachedCall.callWithArguments(globalObject, jsUndefined(), accumulator, element, jsNumber(index), thisObject);
            return IterationStatus::Continue;
        });
        return JSValue::encode(accumulator);
    }

    scope.release();

    typedArrayViewForEachImpl<ForEachDirection::Forward>(globalObject, vm, thisObject, length, [&](JSValue element, size_t index, auto) -> IterationStatus {
        auto scope = DECLARE_THROW_SCOPE(vm);

        if (!initialized) {
            accumulator = element;
            initialized  = true;
            return IterationStatus::Continue;
        }

        auto args = WTF::toArray<EncodedJSValue>({
            JSValue::encode(accumulator),
            JSValue::encode(element),
            JSValue::encode(jsNumber(index)),
            JSValue::encode(thisObject),
        });

        scope.release();
        accumulator = call(globalObject, callback, callData, jsUndefined(), ArgList { args.data(), args.size() });
        return IterationStatus::Continue;
    });

    return JSValue::encode(accumulator);
}

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewProtoFuncReduceRight(VM& vm, JSGlobalObject* globalObject, CallFrame* callFrame)
{
    // https://tc39.es/ecma262/#sec-%typedarray%.prototype.reduceright
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* thisObject = uncheckedDowncast<ViewClass>(callFrame->thisValue());
    validateTypedArray(globalObject, thisObject);
    RETURN_IF_EXCEPTION(scope, { });

    const size_t length = thisObject->length();

    JSValue callback = callFrame->argument(0);
    auto callData = JSC::getCallData(callback);
    if (callData.type == CallData::Type::None) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "TypedArray.prototype.reduceRight callback must be a function"_s);

    const bool hasInitialValue = callFrame->argumentCount() > 1;

    if (!hasInitialValue && !length) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "TypedArray.prototype.reduceRight of empty array with no initial value"_s);

    JSValue accumulator = hasInitialValue ? callFrame->uncheckedArgument(1) : jsUndefined();

    bool initialized = hasInitialValue;
    if (CachedCall::supports(callData)) [[likely]] {
        CachedCall cachedCall = CachedCall::create(globalObject, asObject(callback), callData, 4);
        RETURN_IF_EXCEPTION(scope, { });

        scope.release();
        typedArrayViewForEachImpl<ForEachDirection::Backward>(globalObject, vm, thisObject, length, [&](JSValue element, size_t index, auto) -> IterationStatus {
            if (!initialized) {
                accumulator = element;
                initialized  = true;
                return IterationStatus::Continue;
            }

            accumulator = cachedCall.callWithArguments(globalObject, jsUndefined(), accumulator, element, jsNumber(index), thisObject);
            return IterationStatus::Continue;
        });

        return JSValue::encode(accumulator);
    }

    scope.release();

    typedArrayViewForEachImpl<ForEachDirection::Backward>(globalObject, vm, thisObject, length, [&](JSValue element, size_t index, auto) -> IterationStatus {
        auto scope = DECLARE_THROW_SCOPE(vm);

        if (!initialized) {
            accumulator = element;
            initialized  = true;
            return IterationStatus::Continue;
        }

        auto args = WTF::toArray<EncodedJSValue>({
            JSValue::encode(accumulator),
            JSValue::encode(element),
            JSValue::encode(jsNumber(index)),
            JSValue::encode(thisObject),
        });

        scope.release();
        accumulator = call(globalObject, callback, callData, jsUndefined(), ArgList { args.data(), args.size() });
        return IterationStatus::Continue;
    });

    return JSValue::encode(accumulator);
}

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewProtoFuncReverse(VM& vm, JSGlobalObject* globalObject, CallFrame* callFrame)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    // 22.2.3.21
    ViewClass* thisObject = uncheckedDowncast<ViewClass>(callFrame->thisValue());
    validateTypedArray(globalObject, thisObject);
    RETURN_IF_EXCEPTION(scope, { });

    typename ViewClass::ElementType* array = thisObject->typedVector();
    std::reverse(array, array + thisObject->length());

    return JSValue::encode(thisObject);
}

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewProtoFuncToReversed(VM& vm, JSGlobalObject* globalObject, CallFrame* callFrame)
{
    // https://tc39.es/proposal-change-array-by-copy/#sec-%typedarray%.prototype.toReversed

    auto scope = DECLARE_THROW_SCOPE(vm);

    ViewClass* thisObject = uncheckedDowncast<ViewClass>(callFrame->thisValue());
    validateTypedArray(globalObject, thisObject);
    RETURN_IF_EXCEPTION(scope, { });

    // Snapshot the span at this time, as SABs may grow (but never shrink) in parallel.
    auto originalSpan = const_cast<const ViewClass*>(thisObject)->typedSpan();
    size_t length = originalSpan.size();

    bool isResizableOrGrowableShared = false;
    Structure* structure = globalObject->typedArrayStructure(ViewClass::TypedArrayStorageType, isResizableOrGrowableShared);
    ViewClass* result = ViewClass::createUninitialized(globalObject, structure, length);
    RETURN_IF_EXCEPTION(scope, { });

    auto to = result->typedSpan();
    ASSERT(to.size() == length);

    WTF::copyElements(to, originalSpan);
    std::ranges::reverse(to);

    return JSValue::encode(result);
}

template<typename ViewClass>
static inline EncodedJSValue genericTypedArrayViewProtoFuncSortImpl(VM& vm, JSGlobalObject* globalObject, ViewClass* thisObject, JSValue comparatorValue, typename ViewClass::IsVisibleToScript isVisibleToScript)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    // https://tc39.es/ecma262/#sec-%typedarray%.prototype.sort
    if (comparatorValue.isUndefined()) {
        auto sortResult = thisObject->sort(isVisibleToScript);
        if (sortResult != ViewClass::SortResult::Success) [[unlikely]] {
            if (sortResult == ViewClass::SortResult::Failed)
                return throwVMTypeError(globalObject, scope, typedArrayBufferHasBeenDetachedErrorMessage);

            ASSERT(sortResult == ViewClass::SortResult::OutOfMemory);
            throwOutOfMemoryError(globalObject, scope);
            return { };
        }
        return JSValue::encode(thisObject);
    }

    auto callData = JSC::getCallDataInline(comparatorValue);

    auto originalSpan = thisObject->typedSpan();
    size_t length = originalSpan.size();

    if (length < 2)
        return JSValue::encode(thisObject);

    Vector<typename ViewClass::ElementType, 256> vector;
    auto totalSize = CheckedSize { length } * 2U;
    if (totalSize.hasOverflowed() || !vector.tryGrow(totalSize.value())) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return { };
    }

    auto src = vector.mutableSpan().first(length);
    auto workingSet = vector.mutableSpan().subspan(length);
    ASSERT(workingSet.size() == length);
    ASSERT(originalSpan.size() == length);
    WTF::copyElements(src, spanConstCast<const typename ViewClass::ElementType>(originalSpan));

    auto result = src;

    if (CachedCall::supports(callData)) [[likely]] {
        CachedCall cachedCall = CachedCall::create(globalObject, asObject(comparatorValue), callData, 2);
        RETURN_IF_EXCEPTION(scope, { });
        result = arrayStableSort<MergeStrategy::Simple>(vm, src, workingSet, [&](auto left, auto right) ALWAYS_INLINE_LAMBDA {
            auto scope = DECLARE_THROW_SCOPE(vm);

            JSValue leftValue = ViewClass::Adaptor::toJSValue(globalObject, left);
            RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, false);
            JSValue rightValue = ViewClass::Adaptor::toJSValue(globalObject, right);
            RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, false);

            JSValue jsResult = cachedCall.callWithArguments(globalObject, jsUndefined(), leftValue, rightValue);
            RETURN_IF_EXCEPTION_WITH_TRAPS_DEFERRED(scope, false);

            RELEASE_AND_RETURN(scope, coerceComparatorResultToBoolean(globalObject, jsResult));
        });
        RETURN_IF_EXCEPTION(scope, { });
    } else {
        result = arrayStableSort<MergeStrategy::Simple>(vm, src, workingSet, [&](auto left, auto right) ALWAYS_INLINE_LAMBDA {
            auto scope = DECLARE_THROW_SCOPE(vm);

            JSValue leftValue = ViewClass::Adaptor::toJSValue(globalObject, left);
            RETURN_IF_EXCEPTION(scope, false);
            JSValue rightValue = ViewClass::Adaptor::toJSValue(globalObject, right);
            RETURN_IF_EXCEPTION(scope, false);

            auto args = WTF::toArray<EncodedJSValue>({
                JSValue::encode(leftValue),
                JSValue::encode(rightValue),
            });

            JSValue jsResult = call(globalObject, comparatorValue, callData, jsUndefined(), ArgList { args.data(), args.size() });
            RETURN_IF_EXCEPTION(scope, false);
            RELEASE_AND_RETURN(scope, coerceComparatorResultToBoolean(globalObject, jsResult));
        });
        RETURN_IF_EXCEPTION(scope, { });
    }

    if (thisObject->isDetached()) [[unlikely]]
        return JSValue::encode(thisObject);

    // The comparator may trigger FastTypedArray -> WastefulTypedArray transition via .buffer access,
    // which relocates the backing store. Do not reuse originalSpan here.
    size_t copyLength = std::min<size_t>(thisObject->length(), result.size());
    WTF::copyElements(thisObject->typedSpan().first(copyLength), spanConstCast<const typename ViewClass::ElementType>(result.first(copyLength)));

    return JSValue::encode(thisObject);
}

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewProtoFuncSort(VM& vm, JSGlobalObject* globalObject, CallFrame* callFrame)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue comparatorValue = callFrame->argument(0);
    if (!comparatorValue.isUndefined() && !comparatorValue.isCallable()) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "TypedArray.prototype.sort requires the comparator argument to be a function or undefined"_s);

    // https://tc39.es/ecma262/#sec-%typedarray%.prototype.sort
    ViewClass* thisObject = uncheckedDowncast<ViewClass>(callFrame->thisValue());
    validateTypedArray(globalObject, thisObject);
    RETURN_IF_EXCEPTION(scope, { });

    RELEASE_AND_RETURN(scope, genericTypedArrayViewProtoFuncSortImpl(vm, globalObject, thisObject, comparatorValue, ViewClass::IsVisibleToScript::Yes));
}

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewProtoFuncToSorted(VM& vm, JSGlobalObject* globalObject, CallFrame* callFrame)
{
    // https://tc39.es/proposal-change-array-by-copy/#sec-%typedarray%.prototype.toSorted

    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue comparatorValue = callFrame->argument(0);
    if (!comparatorValue.isUndefined() && !comparatorValue.isCallable()) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "TypedArray.prototype.toSorted requires the comparator argument to be a function or undefined"_s);

    ViewClass* thisObject = uncheckedDowncast<ViewClass>(callFrame->thisValue());
    validateTypedArray(globalObject, thisObject);
    RETURN_IF_EXCEPTION(scope, { });

    // Snapshot the span at this time, as SABs may grow (but never shrink) in parallel.
    auto originalSpan = const_cast<const ViewClass*>(thisObject)->typedSpan();
    size_t length = originalSpan.size();

    bool isResizableOrGrowableShared = false;
    Structure* structure = globalObject->typedArrayStructure(ViewClass::TypedArrayStorageType, isResizableOrGrowableShared);
    ViewClass* result = ViewClass::createUninitialized(globalObject, structure, length);
    RETURN_IF_EXCEPTION(scope, { });

    auto to = result->typedSpan();

    WTF::copyElements(to, originalSpan);

    RELEASE_AND_RETURN(scope, genericTypedArrayViewProtoFuncSortImpl(vm, globalObject, result, comparatorValue, ViewClass::IsVisibleToScript::No));
}

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewPrivateFuncFromFast(VM& vm, JSGlobalObject* globalObject, CallFrame* callFrame)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue arrayLike = callFrame->uncheckedArgument(1);
    JSArrayBufferView* items = dynamicDowncast<JSArrayBufferView>(arrayLike);
    if (!items) {
        // Converting Double or Int32 to BigInt throws an error.
        if constexpr (ViewClass::TypedArrayStorageType == TypeBigInt64 || ViewClass::TypedArrayStorageType == TypeBigUint64)
            return JSValue::encode(jsUndefined());

        // TypedArray.from(Array) case.
        JSArray* array = dynamicDowncast<JSArray>(arrayLike);
        if (!array)
            return JSValue::encode(jsUndefined());

        if (!isJSArray(array))
            return JSValue::encode(jsUndefined());

        if (!array->isIteratorProtocolFastAndNonObservable())
            return JSValue::encode(jsUndefined());

        IndexingType indexingType = array->indexingType() & IndexingShapeMask;
        if (indexingType != Int32Shape && indexingType != DoubleShape)
            return JSValue::encode(jsUndefined());

        size_t length = array->length();

        bool isResizableOrGrowableShared = false;
        Structure* structure = globalObject->typedArrayStructure(ViewClass::TypedArrayStorageType, isResizableOrGrowableShared);
        ViewClass* result = ViewClass::createUninitialized(globalObject, structure, length);
        RETURN_IF_EXCEPTION(scope, { });

        if (indexingType == Int32Shape) {
            result->copyFromInt32ShapeArray(0, array, 0, length);
            return JSValue::encode(result);
        }

        ASSERT(indexingType == DoubleShape);
        result->copyFromDoubleShapeArray(0, array, 0, length);
        return JSValue::encode(result);
    }

    if (!items->isIteratorProtocolFastAndNonObservable())
        return JSValue::encode(jsUndefined());

    IdempotentArrayBufferByteLengthGetter<std::memory_order_seq_cst> getter;
    auto lengthValue = integerIndexedObjectLength(items, getter);
    if (!lengthValue) [[unlikely]]
        return throwVMTypeError(globalObject, scope, typedArrayBufferHasBeenDetachedErrorMessage);
    size_t length = lengthValue.value();

    bool isResizableOrGrowableShared = false;
    Structure* structure = globalObject->typedArrayStructure(ViewClass::TypedArrayStorageType, isResizableOrGrowableShared);
    ViewClass* result = ViewClass::createUninitialized(globalObject, structure, length);
    RETURN_IF_EXCEPTION(scope, { });

    scope.release();
    result->setFromTypedArray(globalObject, 0, items, 0, length, CopyType::Unobservable);
    return JSValue::encode(result);
}

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewProtoFuncSlice(VM& vm, JSGlobalObject* globalObject, CallFrame* callFrame)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    // 22.2.3.26

    ViewClass* thisObject = uncheckedDowncast<ViewClass>(callFrame->thisValue());
    validateTypedArray(globalObject, thisObject);
    RETURN_IF_EXCEPTION(scope, { });

    size_t thisLength = 0;
    {
        IdempotentArrayBufferByteLengthGetter<std::memory_order_seq_cst> getter;
        auto lengthValue = integerIndexedObjectLength(thisObject, getter);
        if (!lengthValue) [[unlikely]]
            return throwVMTypeError(globalObject, scope, typedArrayBufferHasBeenDetachedErrorMessage);
        thisLength = lengthValue.value();
    }

    size_t begin = argumentClampedIndexFromStartOrEnd(globalObject, callFrame->argument(0), thisLength);
    RETURN_IF_EXCEPTION(scope, { });
    size_t end = argumentClampedIndexFromStartOrEnd(globalObject, callFrame->argument(1), thisLength, thisLength);
    RETURN_IF_EXCEPTION(scope, { });

    // Clamp end to begin.
    end = std::max(begin, end);

    ASSERT(end >= begin);
    size_t length = end - begin;

    JSArrayBufferView* result = speciesConstruct(globalObject, thisObject, [&]() {
        bool isResizableOrGrowableShared = false;
        Structure* structure = globalObject->typedArrayStructure(ViewClass::TypedArrayStorageType, isResizableOrGrowableShared);

        // If the source TypedArray is resizable, length can be changed.
        // In that case, it is possible that we will have some holes which is not initialized to the zero values.
        // We use initialized TypedArray if source TypedArray is resizable.
        // Note that regardless of the source TypedArray's resizability, resulted TypedArray should be unresizable.
        if (thisObject->isResizableOrGrowableShared()) [[unlikely]]
            return ViewClass::create(globalObject, structure, length);

        return ViewClass::createUninitialized(globalObject, structure, length);
    }, [&](auto& args) {
        args[0] = JSValue::encode(jsNumber(length));
        return 1;
    }, length);
    RETURN_IF_EXCEPTION(scope, { });

    // We return early here since we don't allocate a backing store if length is 0 and memmove does not like nullptrs
    if (!length)
        return JSValue::encode(result);

    {
        IdempotentArrayBufferByteLengthGetter<std::memory_order_seq_cst> getter;
        auto updatedLength = integerIndexedObjectLength(thisObject, getter);
        if (!updatedLength) [[unlikely]]
            return throwVMTypeError(globalObject, scope, typedArrayBufferHasBeenDetachedErrorMessage);
        end = std::min(updatedLength.value(), end);
    }

    // It is possible that |begin| becomes larger than |end| at this point. In this case, we do nothing.
    if (begin >= end)
        return JSValue::encode(result);

    ASSERT(end > begin);
    // This length is always smaller than the previous length.
    length = end - begin;
    ASSERT(result->length() >= length);

    switch (result->type()) {
    case Int8ArrayType:
        scope.release();
        uncheckedDowncast<JSInt8Array>(result)->setFromTypedArray(globalObject, 0, thisObject, begin, length, CopyType::LeftToRight);
        return JSValue::encode(result);
    case Int16ArrayType:
        scope.release();
        uncheckedDowncast<JSInt16Array>(result)->setFromTypedArray(globalObject, 0, thisObject, begin, length, CopyType::LeftToRight);
        return JSValue::encode(result);
    case Int32ArrayType:
        scope.release();
        uncheckedDowncast<JSInt32Array>(result)->setFromTypedArray(globalObject, 0, thisObject, begin, length, CopyType::LeftToRight);
        return JSValue::encode(result);
    case Uint8ArrayType:
        scope.release();
        uncheckedDowncast<JSUint8Array>(result)->setFromTypedArray(globalObject, 0, thisObject, begin, length, CopyType::LeftToRight);
        return JSValue::encode(result);
    case Uint8ClampedArrayType:
        scope.release();
        uncheckedDowncast<JSUint8ClampedArray>(result)->setFromTypedArray(globalObject, 0, thisObject, begin, length, CopyType::LeftToRight);
        return JSValue::encode(result);
    case Uint16ArrayType:
        scope.release();
        uncheckedDowncast<JSUint16Array>(result)->setFromTypedArray(globalObject, 0, thisObject, begin, length, CopyType::LeftToRight);
        return JSValue::encode(result);
    case Uint32ArrayType:
        scope.release();
        uncheckedDowncast<JSUint32Array>(result)->setFromTypedArray(globalObject, 0, thisObject, begin, length, CopyType::LeftToRight);
        return JSValue::encode(result);
    case Float16ArrayType:
        scope.release();
        uncheckedDowncast<JSFloat16Array>(result)->setFromTypedArray(globalObject, 0, thisObject, begin, length, CopyType::LeftToRight);
        return JSValue::encode(result);
    case Float32ArrayType:
        scope.release();
        uncheckedDowncast<JSFloat32Array>(result)->setFromTypedArray(globalObject, 0, thisObject, begin, length, CopyType::LeftToRight);
        return JSValue::encode(result);
    case Float64ArrayType:
        scope.release();
        uncheckedDowncast<JSFloat64Array>(result)->setFromTypedArray(globalObject, 0, thisObject, begin, length, CopyType::LeftToRight);
        return JSValue::encode(result);
    case BigInt64ArrayType:
        scope.release();
        uncheckedDowncast<JSBigInt64Array>(result)->setFromTypedArray(globalObject, 0, thisObject, begin, length, CopyType::LeftToRight);
        return JSValue::encode(result);
    case BigUint64ArrayType:
        scope.release();
        uncheckedDowncast<JSBigUint64Array>(result)->setFromTypedArray(globalObject, 0, thisObject, begin, length, CopyType::LeftToRight);
        return JSValue::encode(result);
    default:
        RELEASE_ASSERT_NOT_REACHED();
    }
}

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewProtoFuncSubarray(VM& vm, JSGlobalObject* globalObject, CallFrame* callFrame)
{
    // https://tc39.es/ecma262/#sec-%typedarray%.prototype.subarray

    auto scope = DECLARE_THROW_SCOPE(vm);

    ViewClass* thisObject = uncheckedDowncast<ViewClass>(callFrame->thisValue());

    size_t thisLength = thisObject->length();
    size_t srcByteOffset = thisObject->byteOffsetRaw();

    JSValue start = callFrame->argument(0);
    if (!start.isInt32()) [[unlikely]] {
        start = jsNumber(start.toIntegerOrInfinity(globalObject));
        RETURN_IF_EXCEPTION(scope, { });
    }

    JSValue finish = callFrame->argument(1);
    if (!finish.isUndefined()) {
        if (!finish.isInt32()) [[unlikely]] {
            finish = jsNumber(finish.toIntegerOrInfinity(globalObject));
            RETURN_IF_EXCEPTION(scope, { });
        }
    }

    ASSERT(start.isNumber());
    ASSERT(finish.isUndefined() || finish.isNumber());
    size_t begin = argumentClampedIndexFromStartOrEnd(globalObject, start, thisLength);
    RETURN_IF_EXCEPTION(scope, { });

    std::optional<size_t> count;
    if (!(thisObject->isAutoLength() && finish.isUndefined())) {
        size_t end = argumentClampedIndexFromStartOrEnd(globalObject, finish, thisLength, thisLength);
        RETURN_IF_EXCEPTION(scope, { });

        // Clamp end to begin.
        end = std::max(begin, end);

        ASSERT(end >= begin);
        count = end - begin;
    }

    RefPtr<ArrayBuffer> arrayBuffer = thisObject->possiblySharedBuffer();
    if (!arrayBuffer) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return { };
    }

    size_t newByteOffset = srcByteOffset + begin * ViewClass::elementSize;

    scope.release();
    return JSValue::encode(speciesConstruct(globalObject, thisObject, [&]() {
        Structure* structure = globalObject->typedArrayStructure(ViewClass::TypedArrayStorageType, arrayBuffer->isResizableOrGrowableShared());
        return ViewClass::create(globalObject, structure, WTF::move(arrayBuffer), newByteOffset, count);
    }, [&](auto& args) {
        args[0] = JSValue::encode(vm.m_typedArrayController->toJS(globalObject, thisObject->realm(), *arrayBuffer));
        args[1] = JSValue::encode(jsNumber(newByteOffset));
        if (!count)
            return 2;
        args[2] = JSValue::encode(jsNumber(count.value()));
        return 3;
    }, std::nullopt));
}

template<typename ViewClass>
static inline void validateIntegerIndex(JSGlobalObject* globalObject, ViewClass* thisObject, double index)
{
    // https://tc39.es/proposal-resizablearraybuffer/#sec-isvalidintegerindex
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());

    if (!isInteger(index)) [[unlikely]] {
        throwVMRangeError(globalObject, scope, "index should be integer"_s);
        return;
    }
    if (!index && std::signbit(index)) [[unlikely]] {
        throwVMRangeError(globalObject, scope, "index should not be negative zero"_s);
        return;
    }

    IdempotentArrayBufferByteLengthGetter<std::memory_order_relaxed> getter;
    auto length = integerIndexedObjectLength(thisObject, getter);
    if (!length || index < 0 || index >= length.value()) [[unlikely]] {
        throwVMRangeError(globalObject, scope, "index is out of range"_s);
        return;
    }
}

template<typename ViewClass>
inline EncodedJSValue genericTypedArrayViewProtoFuncWith(VM& vm, JSGlobalObject* globalObject, CallFrame* callFrame)
{
    // https://tc39.es/proposal-change-array-by-copy/#sec-%typedarray%.prototype.with

    auto scope = DECLARE_THROW_SCOPE(vm);

    ViewClass* thisObject = uncheckedDowncast<ViewClass>(callFrame->thisValue());
    IdempotentArrayBufferByteLengthGetter<std::memory_order_seq_cst> getter;
    auto length = integerIndexedObjectLength(thisObject, getter);
    if (!length) [[unlikely]]
        return throwVMTypeError(globalObject, scope, typedArrayBufferHasBeenDetachedErrorMessage);

    size_t thisLength = length.value();

    double relativeIndex = callFrame->argument(0).toIntegerOrInfinity(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    double actualIndex = 0;
    if (relativeIndex >= 0)
        actualIndex = relativeIndex;
    else
        actualIndex = thisLength + relativeIndex;

    typename ViewClass::ElementType nativeValue = ViewClass::toAdaptorNativeFromValue(globalObject, callFrame->argument(1));
    RETURN_IF_EXCEPTION(scope, { });

    validateIntegerIndex(globalObject, thisObject, actualIndex);
    RETURN_IF_EXCEPTION(scope, { });
    ASSERT(!thisObject->isDetached());
    size_t replaceIndex = static_cast<size_t>(actualIndex);

    bool isResizableOrGrowableShared = false;
    Structure* structure = globalObject->typedArrayStructure(ViewClass::TypedArrayStorageType, isResizableOrGrowableShared);
    ViewClass* result = ViewClass::createUninitialized(globalObject, structure, thisLength);
    RETURN_IF_EXCEPTION(scope, { });

    // Snapshot the span at this time, as SABs may grow (but never shrink) in parallel.
    auto maybeUpdatedSpan = const_cast<const ViewClass*>(thisObject)->typedSpan();
    if (thisLength != maybeUpdatedSpan.size()) [[unlikely]] {
        // If TypedArray is shrunk, remaining part will be filled with NativeValue(undefined).
        // But BigInt64Array / BigUint64Array throws a TypeError since undefined cannot be converted to BigInt.
        if constexpr (ViewClass::Adaptor::isBigInt) {
            if (thisLength > maybeUpdatedSpan.size()) [[unlikely]]
                return throwVMTypeError(globalObject, scope, "Cannot convert undefined to BigInt"_s);
        }

        for (size_t index = 0; index < thisLength; ++index) {
            typename ViewClass::ElementType fromValue = 0;
            if constexpr (ViewClass::Adaptor::isFloat)
                fromValue = PNaN;
            if (index == replaceIndex)
                fromValue = nativeValue;
            else if (thisObject->canGetIndexQuickly(index))
                fromValue = thisObject->getIndexQuicklyAsNativeValue(index);
            result->setIndexQuicklyToNativeValue(index, fromValue);
        }
    } else {
        auto to = result->typedSpan();
        WTF::copyElements(to, maybeUpdatedSpan);
        to[replaceIndex] = nativeValue;
    }

    return JSValue::encode(result);
}

} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
