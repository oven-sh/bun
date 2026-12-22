/*
 * Copyright (C) 2015 Yusuke Suzuki <utatane.tea@gmail.com>.
 * Copyright (C) 2016 Apple Inc. All rights reserved.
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

// Every path ends at the one `return { value, done }`. With a second place that makes the result object, the result of
// an inlined next() is a Phi of two objects, and object allocation sinking keeps an object that flows into a Phi: each
// step of a for-of then allocates its result. That is so once the second place has run, and before that in a loop that
// optimized code enters by OSR, where the DFG does not prune a place that has not run.
//
// This is one function so that the FTL inlines a step at one level. Its bytecode cost is 168, and the FTL inlines a
// call up to maximumFunctionForCallInlineCandidateBytecodeCostForFTL, 170. Without the inlining,
// JSTests/stress/array-iterator-next-result-is-not-allocated-in-ftl.js fails.
function next()
{
    "use strict";

    if (!@isArrayIterator(this))
        @throwTypeError("%ArrayIteratorPrototype%.next requires that |this| be an Array Iterator instance");

    var done = true;
    var value;

    var index = @getArrayIteratorInternalField(this, @arrayIteratorFieldIndex);
    if (index !== -1) {
        var array = @getArrayIteratorInternalField(this, @arrayIteratorFieldIteratedObject);
        // @typedArrayLength throws a TypeError for a typed array that is detached or out of bounds.
        var length = @isTypedArrayView(array) ? @typedArrayLength(array) : @toLength(array.length);
        if (index < length) {
            if (@getArrayIteratorInternalField(this, @arrayIteratorFieldIndex) !== -1)
                @putArrayIteratorInternalField(this, @arrayIteratorFieldIndex, index + 1);
            done = false;
            var kind = @getArrayIteratorInternalField(this, @arrayIteratorFieldKind);
            if (kind === @iterationKindKey)
                value = index;
            else {
                value = array[index];
                if (kind === @iterationKindEntries)
                    value = [index, value];
            }
        } else
            @putArrayIteratorInternalField(this, @arrayIteratorFieldIndex, -1);
    }

    return { value, done };
}
