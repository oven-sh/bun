/*
 * Copyright (C) 2015-2022 Apple Inc. All rights reserved.
 * Copyright (C) 2022 Jarred Sumner. All rights reserved.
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

// As in builtins/TypedArrayConstructor.js, but for the steps: iteratorStepValue() makes no answer for an iterator of the engine.

export function from(items /* [ , mapfn [ , thisArg ] ] */)
{
    "use strict";

    if (!$isConstructor(this))
        $throwTypeError("TypedArray.from requires |this| to be a constructor");

    var mapFn = $argument(1);
    var thisArg;
    if (mapFn !== undefined) {
        if (!$isCallable(mapFn))
            $throwTypeError("TypedArray.from requires that the second argument, when provided, be a function");

        thisArg = $argument(2);
    }

    var arrayLike = $toObject(items, "TypedArray.from requires an array-like object - not null or undefined");

    if (mapFn === undefined && ($isJSArray(arrayLike) || $isTypedArrayView(arrayLike))) {
        var fastResult = $typedArrayFromFast(this, arrayLike);
        if (fastResult)
            return fastResult;
    }

    var iteratorMethod = items.$$iterator;
    if (!$isUndefinedOrNull(iteratorMethod)) {
        if (!$isCallable(iteratorMethod))
            $throwTypeError("TypedArray.from requires that the property of the first argument, items[Symbol.iterator], when exists, be a function");

        // Where nobody sees the steps, native code lists the values.
        var accumulator: any;
        if ($isTypedArrayView(items) && iteratorMethod === $typedArrayProtoValues && !$isTypedArrayOutOfBounds(items)) {
            accumulator = [];
            var length = $typedArrayLength(items);
            for (var i = 0; i < length; ++i)
                $arrayPush(accumulator, items[i]);
        } else
            accumulator = $arrayFromFastWithoutMapFn($Array, items);
        if (accumulator === undefined) {
            accumulator = [];
            var iterator = iteratorMethod.$call(items);
            if (!$isObject(iterator))
                $throwTypeError("Iterator result interface is not an object.");
            var nextMethod = iterator.next;

            for (;;) {
                var next = $iteratorStepValue(nextMethod, iterator);
                if ($isCollectionIteratorClosedMark(next))
                    break;
                $arrayPush(accumulator, next);
            }
        }

        var count = accumulator.length;
        var result = new this(count);
        if ($typedArrayLength(result) < count)
            $throwTypeError("TypedArray.from constructed typed array of insufficient length");

        for (var k = 0; k < count; k++) {
            var value = accumulator[k];
            if (mapFn === undefined)
                result[k] = value;
            else
                result[k] = thisArg === undefined ? mapFn(value, k) : mapFn.$call(thisArg, value, k);
        }

        return result;
    }

    var arrayLikeLength = $toLength(arrayLike.length);

    var result = new this(arrayLikeLength);
    if ($typedArrayLength(result) < arrayLikeLength)
        $throwTypeError("TypedArray.from constructed typed array of insufficient length");

    var isView = $isTypedArrayView(arrayLike);
    for (var k = 0; k < arrayLikeLength; k++) {
        if (isView && ($isTypedArrayOutOfBounds(arrayLike) || k >= $typedArrayLength(arrayLike)))
            break;
        var value = arrayLike[k];
        if (mapFn === undefined)
            result[k] = value;
        else {
            var mapped = thisArg === undefined ? mapFn(value, k) : mapFn.$call(thisArg, value, k);
            if ($isTypedArrayView(result) && ($isTypedArrayOutOfBounds(result) || k >= $typedArrayLength(result)))
                break;
            result[k] = mapped;
        }
    }

    return result;
}
