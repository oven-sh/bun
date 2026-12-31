/*
 * Copyright (C) 2013-2019 Apple Inc. All rights reserved.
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

#pragma once

#include "JSFunction.h"

namespace JSC {

class JSPromise;
class JSPromiseCombinatorsGlobalContext;
class JSPromisePrototype;
class GetterSetter;

class JSPromiseConstructor : public JSFunction {
public:
    using Base = JSFunction;
    static constexpr unsigned StructureFlags = Base::StructureFlags | HasStaticPropertyTable;

    static JSPromiseConstructor* create(VM&, Structure*, JSPromisePrototype*);
    static Structure* createStructure(VM&, JSGlobalObject*, JSValue);

    DECLARE_INFO;

protected:
    JSPromiseConstructor(VM&, FunctionExecutable*, JSGlobalObject*, Structure*);
    JSPromiseConstructor(VM&, NativeExecutable*, JSGlobalObject*, Structure*);
    void finishCreation(VM&, JSPromisePrototype*);

#if USE(BUN_JSC_ADDITIONS)
private:
    void addOwnInternalSlots(VM&, JSGlobalObject*);
#endif
};
static_assert(sizeof(JSPromiseConstructor) == sizeof(JSFunction), "Allocate JSPromiseConstructor in JSFunction IsoSubspace");

JSC_DECLARE_HOST_FUNCTION(promiseAllFulfillFunction);
JSC_DECLARE_HOST_FUNCTION(promiseAllSlowFulfillFunction);
JSC_DECLARE_HOST_FUNCTION(promiseAllSettledFulfillFunction);
JSC_DECLARE_HOST_FUNCTION(promiseAllSettledRejectFunction);
JSC_DECLARE_HOST_FUNCTION(promiseAllSettledSlowFulfillFunction);
JSC_DECLARE_HOST_FUNCTION(promiseAllSettledSlowRejectFunction);
JSC_DECLARE_HOST_FUNCTION(promiseAnyRejectFunction);
JSC_DECLARE_HOST_FUNCTION(promiseAnySlowRejectFunction);

#if ENABLE(AOT)
JS_EXPORT_PRIVATE JSPromise* promiseAllOfElements(JSGlobalObject*, std::span<const EncodedJSValue>, uint32_t directCalls);
#endif

Structure* createPromiseAllSettledFulfilledResultStructure(VM&, JSGlobalObject&);
Structure* createPromiseAllSettledRejectedResultStructure(VM&, JSGlobalObject&);
JSObject* createPromiseAllSettledFulfilledResult(JSGlobalObject*, JSValue);
JSObject* createPromiseAllSettledRejectedResult(JSGlobalObject*, JSValue);
void resolvePromiseCombinator(JSGlobalObject*, JSPromiseCombinatorsGlobalContext*);

} // namespace JSC
