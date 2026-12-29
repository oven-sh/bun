/*
 * Copyright (C) 2025 Apple Inc. All rights reserved.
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

#include "JSCell.h"
#include "VM.h"

namespace JSC {

enum class PromiseCombinatorMode : uint8_t {
    Iterable,
    Keyed,
};

class JSPromiseCombinatorsGlobalContext final : public JSCell {
public:
    using Base = JSCell;

    DECLARE_EXPORT_INFO;
    DECLARE_VISIT_CHILDREN;

    template<typename CellType, SubspaceAccess mode>
    static GCClient::IsoSubspace* subspaceFor(VM& vm)
    {
        return vm.promiseCombinatorsGlobalContextSpace<mode>();
    }

    static Structure* createStructure(VM&, JSGlobalObject*, JSValue);

    static JSPromiseCombinatorsGlobalContext* create(VM&, JSValue promise, JSValue values, uint32_t remainingElementsCount, PromiseCombinatorMode);

    JSValue promise() const { return m_promise.get(); }
    JSValue values() const { return m_values.get(); }
    uint32_t remainingElementsCount() const { return m_remainingElementsCount; }
    PromiseCombinatorMode mode() const { return m_mode; }

    void setPromise(VM& vm, JSValue promise) { m_promise.set(vm, this, promise); }
    void setValues(VM& vm, JSValue values) { m_values.set(vm, this, values); }
    void setRemainingElementsCount(uint32_t remainingElementsCount) { m_remainingElementsCount = remainingElementsCount; }

    static constexpr ptrdiff_t offsetOfPromise() { return OBJECT_OFFSETOF(JSPromiseCombinatorsGlobalContext, m_promise); }
    static constexpr ptrdiff_t offsetOfValues() { return OBJECT_OFFSETOF(JSPromiseCombinatorsGlobalContext, m_values); }
    static constexpr ptrdiff_t offsetOfRemainingElementsCount() { return OBJECT_OFFSETOF(JSPromiseCombinatorsGlobalContext, m_remainingElementsCount); }
    static constexpr ptrdiff_t offsetOfMode() { return OBJECT_OFFSETOF(JSPromiseCombinatorsGlobalContext, m_mode); }

private:
    JSPromiseCombinatorsGlobalContext(VM& vm, Structure* structure, JSValue promise, JSValue values, uint32_t remainingElementsCount, PromiseCombinatorMode mode)
        : Base(vm, structure)
        , m_promise(promise, WriteBarrierEarlyInit)
        , m_values(values, WriteBarrierEarlyInit)
        , m_remainingElementsCount(remainingElementsCount)
        , m_mode(mode)
    {
    }

    WriteBarrier<Unknown> m_promise;
    WriteBarrier<Unknown> m_values;
    uint32_t m_remainingElementsCount;
    PromiseCombinatorMode m_mode;
};

STATIC_ASSERT_IS_TRIVIALLY_DESTRUCTIBLE(JSPromiseCombinatorsGlobalContext);
static_assert(sizeof(JSPromiseCombinatorsGlobalContext) <= 32);

} // namespace JSC
