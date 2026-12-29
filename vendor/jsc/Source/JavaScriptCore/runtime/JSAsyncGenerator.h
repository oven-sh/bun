/*
 * Copyright (C) 2019-2022 Apple Inc. All rights reserved.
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

#include "JSGenerator.h"
#include "JSInternalFieldObjectImpl.h"
#include <tuple>

namespace JSC {

class JSAsyncGenerator final : public JSInternalFieldObjectWithFrameSlotsImpl<9> {
public:
    using Base = JSInternalFieldObjectWithFrameSlotsImpl<9>;

    // JSC encoding of spec [[AsyncGeneratorState]]: suspended-start = Init; suspended-yield = positive
    // state with reason Yield; executing = Executing or positive+Await (suspended mid-await); draining-queue
    // = DrainingQueue; completed = Completed. https://tc39.es/ecma262/#sec-properties-of-asyncgenerator-instances
    enum class AsyncGeneratorState : int32_t {
        Completed = -1,
        Executing = -2,
        Init = 0,
        DrainingQueue = -3,
    };
    static_assert(static_cast<int32_t>(AsyncGeneratorState::Completed) == static_cast<int32_t>(JSGenerator::State::Completed));
    static_assert(static_cast<int32_t>(AsyncGeneratorState::Executing) == static_cast<int32_t>(JSGenerator::State::Executing));
    static_assert(static_cast<int32_t>(AsyncGeneratorState::Init) == static_cast<int32_t>(JSGenerator::State::Init));

    enum class AsyncGeneratorSuspendReason : int32_t {
        Await = 0,
        Yield = 1,
        // `yield*` delegation: the spec yields IteratorValue(innerResult) via AsyncGeneratorYield without an
        // enclosing Await (unlike plain `yield`, which is AsyncGeneratorYield(? Await(value))). This reason
        // tells the driver to deliver the value without awaiting it.
        YieldNoAwait = 2,
    };
    static constexpr int32_t reasonMask = 0x3;
    static constexpr int32_t reasonShift = 2;

    enum class AsyncGeneratorResumeMode : int32_t {
        Empty = -1,
        Normal = 0,
        Return = 1,
        Throw = 2
    };
    static_assert(static_cast<int32_t>(AsyncGeneratorResumeMode::Normal) == static_cast<int32_t>(JSGenerator::ResumeMode::NormalMode));
    static_assert(static_cast<int32_t>(AsyncGeneratorResumeMode::Return) == static_cast<int32_t>(JSGenerator::ResumeMode::ReturnMode));
    static_assert(static_cast<int32_t>(AsyncGeneratorResumeMode::Throw) == static_cast<int32_t>(JSGenerator::ResumeMode::ThrowMode));

    enum class Field : uint32_t {
        State = 0,
        Next,
        This,
        Queue,
        ResumeValue,
        ResumeMode,
        ResumePromise,
        CachedDriverResult,
        CachedDriverResultTarget,
    };
    static_assert(numberOfInternalFields == 9);
    static std::array<JSValue, numberOfInternalFields> initialValues()
    {
        return { {
            jsNumber(static_cast<int32_t>(AsyncGeneratorState::Init)),
            jsUndefined(),
            jsUndefined(),
            jsNull(),
            jsUndefined(),
            jsNumber(static_cast<int32_t>(AsyncGeneratorResumeMode::Empty)),
            jsUndefined(),
            jsUndefined(),
            jsUndefined(),
        } };
    }

    using Base::internalField;
    const WriteBarrier<Unknown>& internalField(Field field) const LIFETIME_BOUND { return Base::internalField(static_cast<uint32_t>(field)); }
    WriteBarrier<Unknown>& internalField(Field field) LIFETIME_BOUND { return Base::internalField(static_cast<uint32_t>(field)); }

    static JSAsyncGenerator* create(VM&, Structure*, unsigned numberOfFrameSlots);
    static JSAsyncGenerator* createWithInitialValues(VM&, Structure*, unsigned numberOfFrameSlots);
    static Structure* createStructure(VM&, JSGlobalObject*, JSValue);

    int32_t state() const
    {
        return internalField(Field::State).get().asInt32AsAnyInt();
    }

    void setState(int32_t state)
    {
        Base::internalField(static_cast<unsigned>(Field::State)).setWithoutWriteBarrier(jsNumber(state));
    }

    JSValue next() const
    {
        return Base::internalField(static_cast<unsigned>(Field::Next)).get();
    }

    JSValue thisValue() const
    {
        return Base::internalField(static_cast<unsigned>(Field::This)).get();
    }

    JSValue queue() const
    {
        return Base::internalField(static_cast<unsigned>(Field::Queue)).get();
    }

    void setQueue(VM& vm, JSValue value)
    {
        Base::internalField(static_cast<unsigned>(Field::Queue)).set(vm, this, value);
    }

    JSValue resumeValue() const
    {
        return Base::internalField(static_cast<unsigned>(Field::ResumeValue)).get();
    }

    void setResumeValue(VM& vm, JSValue value)
    {
        Base::internalField(static_cast<unsigned>(Field::ResumeValue)).set(vm, this, value);
    }

    int32_t resumeMode() const
    {
        return Base::internalField(static_cast<unsigned>(Field::ResumeMode)).get().asInt32AsAnyInt();
    }

    void setResumeMode(int32_t mode)
    {
        Base::internalField(static_cast<unsigned>(Field::ResumeMode)).setWithoutWriteBarrier(jsNumber(mode));
    }

    JSValue resumePromise() const
    {
        return Base::internalField(static_cast<unsigned>(Field::ResumePromise)).get();
    }

    void setResumePromise(VM& vm, JSValue value)
    {
        Base::internalField(static_cast<unsigned>(Field::ResumePromise)).set(vm, this, value);
    }

    JSValue cachedDriverResult() const
    {
        return Base::internalField(static_cast<unsigned>(Field::CachedDriverResult)).get();
    }

    void setCachedDriverResult(VM& vm, JSValue value)
    {
        Base::internalField(static_cast<unsigned>(Field::CachedDriverResult)).set(vm, this, value);
    }

    JSValue cachedDriverResultTarget() const
    {
        return Base::internalField(static_cast<unsigned>(Field::CachedDriverResultTarget)).get();
    }

    void setCachedDriverResultTarget(VM& vm, JSValue value)
    {
        Base::internalField(static_cast<unsigned>(Field::CachedDriverResultTarget)).set(vm, this, value);
    }

    bool isQueueEmpty() const
    {
        return resumeMode() == static_cast<int32_t>(AsyncGeneratorResumeMode::Empty);
    }

    // ~suspended-yield~: a positive state whose reason bits are Yield.
    static bool isSuspendedYieldState(int32_t state)
    {
        return state > 0 && (state & reasonMask) == static_cast<int32_t>(AsyncGeneratorSuspendReason::Yield);
    }

    static bool isExecutingState(int32_t state)
    {
        if (state == static_cast<int32_t>(AsyncGeneratorState::Executing))
            return true;
        if (state > 0 && (state & reasonMask) == static_cast<int32_t>(AsyncGeneratorSuspendReason::Await))
            return true;
        return false;
    }

    // A queued request settles one of two ways, distinguished by the settlement target's type:
    //   - a real .next()/.throw()/.return() carries its result JSPromise; or
    //   - a for-await driver carries its own generator/async-function driver (never a
    //     JSPromise), resumed directly via an AsyncGeneratorDriverResume microtask.
    void enqueue(VM&, JSValue value, int32_t resumeMode, JSObject* settlementTarget);
    JSObject* dequeue(VM&);

    DECLARE_EXPORT_INFO;

    DECLARE_VISIT_CHILDREN;

private:
    JSAsyncGenerator(VM&, Structure*, unsigned numberOfFrameSlots);
    void finishCreation(VM&);
};

JSValue asyncGeneratorNext(JSGlobalObject*, JSAsyncGenerator*, JSValue argument, MicrotaskCallCache*);

} // namespace JSC
