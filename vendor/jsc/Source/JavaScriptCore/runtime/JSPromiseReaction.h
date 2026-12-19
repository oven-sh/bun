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

#include "JSInternalFieldObjectImpl.h"
#include "Microtask.h"
#include <wtf/CompactPointerTuple.h>

namespace JSC {
class JSPromiseReaction;
}
WTF_ALLOW_COMPACT_POINTERS_TO_INCOMPLETE_TYPE(JSC::JSPromiseReaction);

namespace JSC {

class JSPromiseReaction : public JSCell {
public:
    using Base = JSCell;

    DECLARE_EXPORT_INFO;
    DECLARE_VISIT_CHILDREN;

    template<typename Visitor>
    ALWAYS_INLINE static void visitFields(JSPromiseReaction* thisObject, Visitor& visitor)
    {
        visitor.append(thisObject->m_promise);
        visitor.appendUnbarriered(thisObject->m_next.pointer());
    }

    JSValue promise() const { return m_promise.get(); }
    JSPromiseReaction* next() const LIFETIME_BOUND { return m_next.pointer(); }
    InternalMicrotask internalMicrotask() const { return static_cast<InternalMicrotask>(m_next.type()); }

    void setPromise(VM& vm, JSValue value) { m_promise.set(vm, this, value); }
    void setNext(VM& vm, JSPromiseReaction* value)
    {
        m_next.setPointer(value);
        vm.writeBarrier(this, value);
    }

    static JSValue tryGetContext(JSValue reactionsValue);

    static constexpr ptrdiff_t offsetOfPromise() { return OBJECT_OFFSETOF(JSPromiseReaction, m_promise); }
    static constexpr ptrdiff_t offsetOfNext() { return OBJECT_OFFSETOF(JSPromiseReaction, m_next); }

protected:
    JSPromiseReaction(VM& vm, Structure* structure, JSValue promise, JSPromiseReaction* next, uint8_t payload)
        : Base(vm, structure)
        , m_promise(promise, WriteBarrierEarlyInit)
        , m_next(next, payload)
    {
    }

    WriteBarrier<Unknown> m_promise;
    CompactPointerTuple<JSPromiseReaction*, uint8_t> m_next;
};

class JSSlimPromiseReaction final : public JSPromiseReaction {
public:
    using Base = JSPromiseReaction;

    DECLARE_EXPORT_INFO;
    DECLARE_VISIT_CHILDREN;

    template<typename Visitor>
    ALWAYS_INLINE static void visitFields(JSSlimPromiseReaction* thisObject, Visitor& visitor)
    {
        visitor.append(thisObject->m_handlerOrContext);
    }

    template<typename CellType, SubspaceAccess mode>
    static GCClient::IsoSubspace* subspaceFor(VM& vm)
    {
        return vm.slimPromiseReactionSpace<mode>();
    }

    static Structure* createStructure(VM&, JSGlobalObject*, JSValue);

    static JSSlimPromiseReaction* create(VM&, JSValue promise, JSValue handler, bool isFulfill, JSPromiseReaction* next);
    static JSSlimPromiseReaction* create(VM&, JSValue promise, InternalMicrotask, JSValue context, JSPromiseReaction* next);
#if USE(BUN_JSC_ADDITIONS)
    // An internal-microtask reaction whose task takes no cell argument keeps its
    // captured async context (see AsyncContextSwapScope) in the otherwise-unused
    // promise slot.
    static JSSlimPromiseReaction* createWithAsyncContext(VM&, JSValue asyncContext, InternalMicrotask, JSValue context, JSPromiseReaction* next);
    bool promiseSlotIsAsyncContext() const { return internalMicrotask() != InternalMicrotask::None && perCellBit(); }
#endif

    static JSSlimPromiseReaction* createAsyncGeneratorRequest(VM&, JSValue settlementTarget, JSValue value, uint8_t resumeMode, JSPromiseReaction* next);
    uint8_t asyncGeneratorResumeMode() const { return m_next.type(); }

    bool isFulfillHandler() const { ASSERT(internalMicrotask() == InternalMicrotask::None); return perCellBit(); }

    JSValue handlerOrContext() const { return m_handlerOrContext.get(); }
    void setHandlerOrContext(VM& vm, JSValue value) { m_handlerOrContext.set(vm, this, value); }

private:
    JSSlimPromiseReaction(VM& vm, Structure* structure, JSValue promise, JSValue handlerOrContext, JSPromiseReaction* next, uint8_t payload, bool isFulfill)
        : Base(vm, structure, promise, next, payload)
        , m_handlerOrContext(handlerOrContext, WriteBarrierEarlyInit)
    {
        if (isFulfill)
            setPerCellBit(true);
    }

    WriteBarrier<Unknown> m_handlerOrContext;
};

class JSFullPromiseReaction final : public JSPromiseReaction {
public:
    using Base = JSPromiseReaction;

    DECLARE_EXPORT_INFO;
    DECLARE_VISIT_CHILDREN;

    template<typename Visitor>
    ALWAYS_INLINE static void visitFields(JSFullPromiseReaction* thisObject, Visitor& visitor)
    {
        visitor.append(thisObject->m_onFulfilled);
        visitor.append(thisObject->m_onRejected);
        visitor.append(thisObject->m_context);
    }

    template<typename CellType, SubspaceAccess mode>
    static GCClient::IsoSubspace* subspaceFor(VM& vm)
    {
        return vm.fullPromiseReactionSpace<mode>();
    }

    static Structure* createStructure(VM&, JSGlobalObject*, JSValue);

    static JSFullPromiseReaction* create(VM&, JSValue promise, JSValue onFulfilled, JSValue onRejected, JSValue context, JSPromiseReaction* next);
#if USE(BUN_JSC_ADDITIONS)
    // m_context is the async context captured by performPromiseThen (see
    // AsyncContextSwapScope) rather than an embedder-supplied handler context.
    static JSFullPromiseReaction* createWithAsyncContext(VM&, JSValue promise, JSValue onFulfilled, JSValue onRejected, JSValue asyncContext, JSPromiseReaction* next);
    bool contextIsAsyncContext() const { return perCellBit(); }
#endif

    static constexpr ptrdiff_t offsetOfOnFulfilled() { return OBJECT_OFFSETOF(JSFullPromiseReaction, m_onFulfilled); }
    static constexpr ptrdiff_t offsetOfOnRejected() { return OBJECT_OFFSETOF(JSFullPromiseReaction, m_onRejected); }
    static constexpr ptrdiff_t offsetOfContext() { return OBJECT_OFFSETOF(JSFullPromiseReaction, m_context); }

    JSValue onFulfilled() const { return m_onFulfilled.get(); }
    JSValue onRejected() const { return m_onRejected.get(); }
    JSValue context() const { return m_context.get(); }

    void setOnFulfilled(VM& vm, JSValue value) { m_onFulfilled.set(vm, this, value); }
    void setOnRejected(VM& vm, JSValue value) { m_onRejected.set(vm, this, value); }
    void setContext(VM& vm, JSValue value) { m_context.set(vm, this, value); }


private:
    JSFullPromiseReaction(VM& vm, Structure* structure, JSValue promise, JSValue onFulfilled, JSValue onRejected, JSValue context, JSPromiseReaction* next)
        : Base(vm, structure, promise, next, static_cast<uint8_t>(InternalMicrotask::None))
        , m_onFulfilled(onFulfilled, WriteBarrierEarlyInit)
        , m_onRejected(onRejected, WriteBarrierEarlyInit)
        , m_context(context, WriteBarrierEarlyInit)
    {
    }

    WriteBarrier<Unknown> m_onFulfilled;
    WriteBarrier<Unknown> m_onRejected;
    WriteBarrier<Unknown> m_context;
};

STATIC_ASSERT_IS_TRIVIALLY_DESTRUCTIBLE(JSSlimPromiseReaction);
STATIC_ASSERT_IS_TRIVIALLY_DESTRUCTIBLE(JSFullPromiseReaction);

} // namespace JSC
