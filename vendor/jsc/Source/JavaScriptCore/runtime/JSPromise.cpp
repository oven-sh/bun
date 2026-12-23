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

#include "config.h"
#include "JSPromise.h"

#include "AOTAsyncResumption.h"
#include "AOTPropertyWalk.h"

#include "BuiltinNames.h"
#include "CodeBlock.h"
#include "DeferredWorkTimer.h"
#include "ErrorInstance.h"
#include "ErrorInstanceInlines.h"
#include "FunctionCodeBlock.h"
#include "FunctionExecutable.h"
#include "GlobalObjectMethodTable.h"
#include "JSAsyncFunctionGenerator.h"
#include "JSCInlines.h"
#include "JSFunction.h"
#include "JSFunctionWithFields.h"
#include "JSMicrotask.h"
#if ENABLE(AOT)
#include "AOTReactionChain.h"
#endif
#include "JSPromiseCombinatorsContext.h"
#include "JSPromiseCombinatorsGlobalContext.h"
#include "JSPromiseConstructor.h"
#include "JSPromisePrototype.h"
#include "JSPromiseReaction.h"
#include "Microtask.h"
#include "MicrotaskQueueInlines.h"
#include "ObjectConstructor.h"
#include "TopExceptionScope.h"
#include "VMInlines.h"
#if USE(BUN_JSC_ADDITIONS)
#include "AsyncContextSwapScope.h"
#endif
#include <wtf/HashSet.h>
#include <wtf/Vector.h>

namespace JSC {

const ClassInfo JSPromise::s_info = { "Promise"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSPromise) };

#if USE(BUN_JSC_ADDITIONS)
static ALWAYS_INLINE bool runsInSynchronousModuleQueue(VM& vm, InternalMicrotask task, JSValue context)
{
    if (!vm.synchronousModuleQueue()) [[likely]]
        return false;
#if ENABLE(AOT)
    if (task == InternalMicrotask::CompiledAsyncFunctionResume)
        return AOT::isSuspendedModuleBody(vm, context);
#else
    UNUSED_PARAM(context);
#endif
    return isModuleLoaderInternalMicrotask(task);
}
#endif

JSPromise* JSPromise::create(VM& vm, Structure* structure)
{
    JSPromise* promise = new (NotNull, allocateCell<JSPromise>(vm)) JSPromise(vm, structure);
    promise->finishCreation(vm);
    return promise;
}

JSPromise* JSPromise::createWithInitialValues(VM& vm, Structure* structure)
{
    return create(vm, structure);
}

Structure* JSPromise::createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
{
    return Structure::create(vm, globalObject, prototype, TypeInfo(JSPromiseType, StructureFlags), info());
}

JSPromise::JSPromise(VM& vm, Structure* structure)
    : Base(vm, structure)
{
}

template<typename Visitor>
void JSPromise::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    auto* thisObject = uncheckedDowncast<JSPromise>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);
    visitFields(thisObject, visitor);
}

DEFINE_VISIT_CHILDREN(JSPromise);

JSValue JSPromise::createNewPromiseCapability(JSGlobalObject* globalObject, JSValue constructor)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto [promise, resolve, reject] = newPromiseCapability(globalObject, constructor);
    RETURN_IF_EXCEPTION(scope, { });
    return createPromiseCapability(vm, globalObject, promise, resolve, reject);
}

JSValue JSPromise::createPromiseCapability(VM& vm, JSGlobalObject* globalObject, JSObject* promise, JSObject* resolve, JSObject* reject)
{
    auto* capability = constructEmptyObject(vm, globalObject->promiseCapabilityObjectStructure());
    capability->putDirectOffset(vm, promiseCapabilityResolvePropertyOffset, resolve);
    capability->putDirectOffset(vm, promiseCapabilityRejectPropertyOffset, reject);
    capability->putDirectOffset(vm, promiseCapabilityPromisePropertyOffset, promise);
    return capability;
}

std::tuple<JSObject*, JSObject*, JSObject*> JSPromise::newPromiseCapability(JSGlobalObject* globalObject, JSValue constructor)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (constructor == globalObject->promiseConstructor()) {
        auto* promise = JSPromise::create(vm, globalObject->promiseStructure());
        auto [resolve, reject] = promise->createFirstResolvingFunctions(vm, globalObject);
        return { promise, resolve, reject };
    }

    auto* executor = JSFunctionWithFields::create(vm, globalObject, vm.promiseCapabilityExecutorExecutable());
    executor->setField(vm, JSFunctionWithFields::Field::ExecutorResolve, jsUndefined());
    executor->setField(vm, JSFunctionWithFields::Field::ExecutorReject, jsUndefined());

    auto args = WTF::toArray<EncodedJSValue>({
        JSValue::encode(executor),
    });
    JSObject* newObject = construct(globalObject, constructor, ArgList { args.data(), args.size() }, "argument is not a constructor"_s);
    RETURN_IF_EXCEPTION(scope, { });

    JSValue resolve = executor->getField(JSFunctionWithFields::Field::ExecutorResolve);
    JSValue reject = executor->getField(JSFunctionWithFields::Field::ExecutorReject);
    if (!resolve.isCallable()) [[unlikely]] {
        throwTypeError(globalObject, scope, "executor did not take a resolve function"_s);
        return { };
    }

    if (!reject.isCallable()) [[unlikely]] {
        throwTypeError(globalObject, scope, "executor did not take a reject function"_s);
        return { };
    }

    return { newObject, asObject(resolve), asObject(reject) };
}

JSPromise::DeferredData JSPromise::createDeferredData(JSGlobalObject* globalObject, JSPromiseConstructor* promiseConstructor)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto [ promiseCapability, resolveCapability, rejectCapability ] = newPromiseCapability(globalObject, promiseConstructor);
    RETURN_IF_EXCEPTION(scope, { });
    auto* promise = dynamicDowncast<JSPromise>(promiseCapability);
    auto* resolve = dynamicDowncast<JSFunction>(resolveCapability);
    auto* reject  = dynamicDowncast<JSFunction>(rejectCapability);
    if (promise && resolve && reject)
        return DeferredData { promise, resolve, reject };

    throwTypeError(globalObject, scope, "constructor is producing a bad value"_s);
    return { };
}

JSPromise* JSPromise::resolvedPromise(JSGlobalObject* globalObject, JSValue value)
{
    return uncheckedDowncast<JSPromise>(promiseResolve(globalObject, globalObject->promiseConstructor(), value));
}

JSPromise* JSPromise::rejectedPromise(JSGlobalObject* globalObject, JSValue value)
{
    VM& vm = globalObject->vm();
    JSPromise* promise = JSPromise::create(vm, globalObject->promiseStructure());
    promise->reject(vm, value);
    return promise;
}

JSPromise* JSPromise::rejectedPromiseWithCaughtException(JSGlobalObject* globalObject, ThrowScope& scope)
{
    Exception* exception = scope.exception();
    ASSERT(exception);
    TRY_CLEAR_EXCEPTION(scope, nullptr);
    scope.release();
    return rejectedPromise(globalObject, exception->value());
}

void JSPromise::resolve(JSGlobalObject* globalObject, VM& vm, JSValue value)
{
    ASSERT(!value.inherits<Exception>());
    if (!isFirstResolvingFunctionCalled()) {
        setFlags(flags() | isFirstResolvingFunctionCalledFlag);
        resolvePromise(globalObject, vm, value);
    }
}

void JSPromise::reject(VM& vm, JSValue value)
{
    ASSERT(!value.inherits<Exception>());
    if (!isFirstResolvingFunctionCalled()) {
        setFlags(flags() | isFirstResolvingFunctionCalledFlag);
        rejectPromise(vm, value);
    }
}

void JSPromise::fulfill(VM& vm, JSValue value)
{
    ASSERT(!value.inherits<Exception>());
    if (!isFirstResolvingFunctionCalled()) {
        setFlags(flags() | isFirstResolvingFunctionCalledFlag);
        fulfillPromise(vm, value);
    }
}

void JSPromise::pipeFrom(VM& vm, JSPromise* from)
{
    if (isFirstResolvingFunctionCalled())
        return;
    setFlags(flags() | isFirstResolvingFunctionCalledFlag);

    from->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::PromiseFulfillWithoutHandlerJob, this, jsUndefined());
}

void JSPromise::performPromiseThenExported(VM& vm, JSGlobalObject* globalObject, JSValue onFulfilled, JSValue onRejected, JSValue promiseOrCapability)
{
    return performPromiseThen(vm, globalObject, onFulfilled, onRejected, promiseOrCapability);
}

void JSPromise::rejectAsHandled(VM& vm, JSValue value)
{
    // Setting isHandledFlag before calling reject since this removes round-trip between JSC and PromiseRejectionTracker, and it does not show an user-observable behavior.
    if (!isFirstResolvingFunctionCalled()) {
        markAsHandled();
        reject(vm, value);
    }
}

void JSPromise::reject(VM& vm, Exception* reason)
{
    reject(vm, reason->value());
}

void JSPromise::rejectAsHandled(VM& vm, Exception* reason)
{
    rejectAsHandled(vm, reason->value());
}

JSPromise* JSPromise::rejectWithCaughtException(VM& vm, ThrowScope& scope)
{
    Exception* exception = scope.exception();
    ASSERT(exception);
    TRY_CLEAR_EXCEPTION(scope, nullptr);
    scope.release();
    reject(vm, exception->value());
    return this;
}

void JSPromise::setInlineMicrotaskReaction(VM& vm, InternalMicrotask task, JSCell* cell, JSValue context, uint16_t extraFlags)
{
    ASSERT(status() == Status::Pending);
    ASSERT(inlineReactionKind() == InlineReactionKind::None);
    ASSERT(!payloadCell());
    ASSERT(task != InternalMicrotask::None);
    // The inline reaction always implies markAsHandled; fold both into one flag update.
    uint16_t newFlags = flags()
        | isHandledFlag
        | extraFlags
        | (static_cast<uint16_t>(InlineReactionKind::InternalMicrotask) << inlineReactionKindShift)
        | (static_cast<uint16_t>(task) << inlineReactionMicrotaskShift);
    setSlot(vm, context);
    setPackedCell(vm, newFlags, cell);
}

void JSPromise::setInlineHandlerReaction(VM& vm, InlineReactionKind kind, JSPromise* resultPromise, JSValue handler)
{
    ASSERT(status() == Status::Pending);
    ASSERT(inlineReactionKind() == InlineReactionKind::None);
    ASSERT(!payloadCell());
    ASSERT(kind == InlineReactionKind::FulfillHandler || kind == InlineReactionKind::RejectHandler);
    ASSERT(resultPromise);
    uint16_t newFlags = flags()
        | isHandledFlag
        | (static_cast<uint16_t>(kind) << inlineReactionKindShift);
    setSlot(vm, handler);
    setPackedCell(vm, newFlags, resultPromise);
}

JSPromiseReaction* JSPromise::spillInlineReaction(VM& vm)
{
    auto kind = inlineReactionKind();
    ASSERT(kind != InlineReactionKind::None);
    JSSlimPromiseReaction* reaction = nullptr;
    switch (kind) {
    case InlineReactionKind::InternalMicrotask: {
        InternalMicrotask task = inlineReactionMicrotask();
        JSValue context = m_slot.get();
        JSCell* cell = payloadCell();
#if USE(BUN_JSC_ADDITIONS)
        if (inlineReactionCarriesAsyncContext()) {
            reaction = JSSlimPromiseReaction::createWithAsyncContext(vm, cell, task, context, nullptr);
            break;
        }
#endif
        reaction = JSSlimPromiseReaction::create(vm, cell ? JSValue(cell) : jsUndefined(), task, context, nullptr);
        break;
    }
    case InlineReactionKind::FulfillHandler:
    case InlineReactionKind::RejectHandler: {
        JSPromise* resultPromise = uncheckedDowncast<JSPromise>(payloadCell());
        JSValue handler = m_slot.get();
        bool isFulfill = kind == InlineReactionKind::FulfillHandler;
        reaction = JSSlimPromiseReaction::create(vm, resultPromise, handler, isFulfill, nullptr);
        break;
    }
    case InlineReactionKind::None:
        RELEASE_ASSERT_NOT_REACHED();
    }
    clearSlot();
    uint16_t newFlags = flags() & ~(inlineReactionKindMask | inlineReactionMicrotaskMask | inlineReactionAsyncContextFlag);
    setPackedCell(vm, newFlags, reaction);
    return reaction;
}

JSPromiseReaction* JSPromise::reactionHead(VM& vm)
{
    ASSERT(status() == Status::Pending);
    if (inlineReactionKind() != InlineReactionKind::None) [[unlikely]]
        return spillInlineReaction(vm);
    return uncheckedDowncast<JSPromiseReaction>(payloadCell());
}

JSValue JSPromise::asyncStackTraceContext() const
{
    if (status() != Status::Pending)
        return { };
    switch (inlineReactionKind()) {
    case InlineReactionKind::None: {
        auto* head = uncheckedDowncast<JSPromiseReaction>(payloadCell());
        return head ? JSPromiseReaction::tryGetContext(head) : JSValue();
    }
    case InlineReactionKind::InternalMicrotask: {
        if (promiseReactionPacksGlobalContextAndIndex(inlineReactionMicrotask())) {
            ASSERT(payloadCell());
            return JSValue(payloadCell());
        }
        return m_slot.get();
    }
    case InlineReactionKind::FulfillHandler:
    case InlineReactionKind::RejectHandler:
        return { };
    }
    return { };
}

#if USE(BUN_JSC_ADDITIONS)
JSPromise* JSPromise::promiseForReactionCell(JSCell* cell)
{
    if (!cell)
        return nullptr;
    if (auto* promise = dynamicDowncast<JSPromise>(cell))
        return promise;
#if ENABLE(AOT)
    if (auto* chain = dynamicDowncast<AOT::ReactionChain>(cell))
        return chain->promise();
#endif
    return nullptr;
}

void JSPromise::forEachPendingReaction(const ScopedLambda<bool(InternalMicrotask, JSValue, JSValue)>& callback) const
{
    ASSERT(status() == Status::Pending);
    switch (inlineReactionKind()) {
    case InlineReactionKind::None: {
        for (auto* reaction = uncheckedDowncast<JSPromiseReaction>(payloadCell()); reaction; reaction = reaction->next()) {
            JSValue contextOrHandler;
            JSValue promise = reaction->promise();
            if (auto* slim = dynamicDowncast<JSSlimPromiseReaction>(reaction)) {
                contextOrHandler = slim->handlerOrContext();
                if (slim->promiseSlotIsAsyncContext())
                    promise = jsUndefined();
            } else
                contextOrHandler = uncheckedDowncast<JSFullPromiseReaction>(reaction)->context();
            if (!callback(reaction->internalMicrotask(), promise, contextOrHandler))
                return;
        }
        return;
    }
    case InlineReactionKind::InternalMicrotask: {
        JSCell* cell = inlineReactionCarriesAsyncContext() ? nullptr : payloadCell();
        callback(inlineReactionMicrotask(), cell ? JSValue(cell) : jsUndefined(), m_slot.get());
        return;
    }
    case InlineReactionKind::FulfillHandler:
    case InlineReactionKind::RejectHandler:
        callback(InternalMicrotask::None, JSValue(inlineHandlerResultPromise()), m_slot.get());
        return;
    }
}
#endif

bool JSPromise::hasUnhandledRejectionChain() const
{
    Vector<const JSPromise*, 8> promisesToVisit { this };
    HashSet<const JSPromise*> visitedPromises;

    auto visit = [&](InternalMicrotask task, JSValue target, JSValue context) {
        if (task == InternalMicrotask::PromiseAllResolveJob || task == InternalMicrotask::PromiseAnyResolveJob) {
            auto* globalContext = dynamicDowncast<JSPromiseCombinatorsGlobalContext>(target);
            if (!globalContext)
                return;
            if (task == InternalMicrotask::PromiseAnyResolveJob && globalContext->remainingElementsCount() != 1)
                return;
            target = globalContext->promise();
        } else if (task == InternalMicrotask::PromiseFinallyReactionJob || task == InternalMicrotask::PromiseFinallyAwaitJob) {
            // Bun: promiseProtoFuncFinally() registers PromiseFinallyReactionJob without a target. The result promise is in the context.
            auto* reaction = dynamicDowncast<JSSlimPromiseReaction>(context);
            if (!reaction)
                return;
            target = reaction->promise();
        }

        if (task == InternalMicrotask::PromiseResolveWithoutHandlerJob || task == InternalMicrotask::PromiseFulfillWithoutHandlerJob || task == InternalMicrotask::PromiseRaceResolveJob || task == InternalMicrotask::PromiseAllResolveJob || task == InternalMicrotask::PromiseAnyResolveJob || task == InternalMicrotask::PromiseFinallyReactionJob || task == InternalMicrotask::PromiseFinallyAwaitJob) {
            if (auto* resultPromise = dynamicDowncast<JSPromise>(target))
                promisesToVisit.append(resultPromise);
            return;
        }

        if (task != InternalMicrotask::AsyncFunctionResume)
            return;

        auto* generator = dynamicDowncast<JSAsyncFunctionGenerator>(context);
        if (!generator)
            return;

        auto* function = dynamicDowncast<JSFunction>(generator->next());
        if (!function || function->isHostOrBuiltinFunction())
            return;

        auto* codeBlock = function->jsExecutable()->baselineCodeBlockFor(CodeSpecializationKind::CodeForCall);
        if (!codeBlock)
            return;

        auto bytecodeIndex = generator->resumeBytecodeIndex(*codeBlock);
        if (!bytecodeIndex || codeBlock->handlerForIndex(bytecodeIndex->offset(), RequiredHandler::CatchHandler))
            return;

        if (auto* resultPromise = dynamicDowncast<JSPromise>(generator->context()))
            promisesToVisit.append(resultPromise);
    };

    while (!promisesToVisit.isEmpty()) {
        const auto* promise = promisesToVisit.takeLast();
        if (!visitedPromises.add(promise).isNewEntry)
            continue;

        if (promise->status() != Status::Pending)
            continue;

        // FIXME: A pending thenable job can adopt this promise before the rejection
        // becomes observable even though its reaction has not been installed yet.
        if (!promise->isHandled())
            return true;

        switch (promise->inlineReactionKind()) {
        case InlineReactionKind::FulfillHandler:
            promisesToVisit.append(promise->inlineHandlerResultPromise());
            break;

        case InlineReactionKind::RejectHandler:
            break;

        case InlineReactionKind::InternalMicrotask: {
            JSCell* target = promise->payloadCell();
#if USE(BUN_JSC_ADDITIONS)
            // The payload of a task that takes no cell is the async context that the reaction captured.
            if (promise->inlineReactionCarriesAsyncContext())
                target = nullptr;
#endif
            visit(promise->inlineReactionMicrotask(), target ? JSValue(target) : jsUndefined(), promise->m_slot.get());
            // FIXME: Handle custom Promise reactions.
            break;
        }

        case InlineReactionKind::None:
            for (auto* reaction = uncheckedDowncast<JSPromiseReaction>(promise->payloadCell()); reaction; reaction = reaction->next()) {
                if (auto* fullReaction = dynamicDowncast<JSFullPromiseReaction>(reaction)) {
                    if (fullReaction->onRejected().isCallable())
                        continue;
                } else {
                    auto* slimReaction = uncheckedDowncast<JSSlimPromiseReaction>(reaction);
                    auto task = slimReaction->internalMicrotask();
                    if (task == InternalMicrotask::None) {
                        if (!slimReaction->isFulfillHandler())
                            continue;
                    } else {
                        JSValue target = reaction->promise();
#if USE(BUN_JSC_ADDITIONS)
                        // The promise slot of a task that takes no cell holds the async context that the reaction captured.
                        if (slimReaction->promiseSlotIsAsyncContext())
                            target = jsUndefined();
#endif
                        visit(task, target, slimReaction->handlerOrContext());
                        continue;
                    }
                }

                if (auto* resultPromise = dynamicDowncast<JSPromise>(reaction->promise()))
                    promisesToVisit.append(resultPromise);
            }
            break;
        }
    }
    return false;
}

void JSPromise::performPromiseThen(VM& vm, JSGlobalObject* globalObject, JSValue onFulfilled, JSValue onRejected, JSValue promiseOrCapability)
{
    bool fulfilledCallable = onFulfilled.isCallable();
    bool rejectedCallable = onRejected.isCallable();

#if USE(BUN_JSC_ADDITIONS)
    // The handler must run under the async context active now (AsyncContextSwapScope).
    JSValue asyncContext = AsyncContextSwapScope::current(vm, globalObject);
    bool hasAsyncContext = !asyncContext.isUndefined();
    uint8_t payloadFlags = hasAsyncContext ? promiseReactionJobAsyncContextFlag : 0;
#endif

    switch (status()) {
    case JSPromise::Status::Pending: {
        bool onlyFulfill = fulfilledCallable && !rejectedCallable;
        bool onlyReject = !fulfilledCallable && rejectedCallable;
#if USE(BUN_JSC_ADDITIONS)
        // Inline reactions have no slot for an async context, so fall through to
        // the heap-allocated JSFullPromiseReaction path when one is captured.
        if (!hasAsyncContext && inlineReactionKind() == InlineReactionKind::None && !payloadCell()) {
#else
        if (inlineReactionKind() == InlineReactionKind::None && !payloadCell()) {
#endif
            if ((onlyFulfill || onlyReject) && promiseOrCapability.inherits<JSPromise>()) [[likely]] {
                auto* resultPromise = uncheckedDowncast<JSPromise>(promiseOrCapability);
                setInlineHandlerReaction(vm, onlyFulfill ? InlineReactionKind::FulfillHandler : InlineReactionKind::RejectHandler, resultPromise, onlyFulfill ? onFulfilled : onRejected);
                break;
            }
        }
        JSPromiseReaction* existing = reactionHead(vm);
        JSPromiseReaction* reaction;
#if USE(BUN_JSC_ADDITIONS)
        if (hasAsyncContext) {
            // Normalize non-callable sides to jsUndefined() so dispatch can use a
            // tag check instead of isCallable().
            reaction = JSFullPromiseReaction::createWithAsyncContext(vm, promiseOrCapability,
                fulfilledCallable ? onFulfilled : jsUndefined(),
                rejectedCallable ? onRejected : jsUndefined(),
                asyncContext, existing);
        } else
#endif
        if (onlyFulfill)
            reaction = JSSlimPromiseReaction::create(vm, promiseOrCapability, onFulfilled, true, existing);
        else if (onlyReject)
            reaction = JSSlimPromiseReaction::create(vm, promiseOrCapability, onRejected, false, existing);
        else if (fulfilledCallable) {
            ASSERT(rejectedCallable);
            reaction = JSFullPromiseReaction::create(vm, promiseOrCapability, onFulfilled, onRejected, jsUndefined(), existing);
        } else
            reaction = JSSlimPromiseReaction::create(vm, promiseOrCapability, InternalMicrotask::PromiseResolveWithoutHandlerJob, jsUndefined(), existing);
        setPackedCell(vm, flags() | isHandledFlag, reaction);
        break;
    }
    case JSPromise::Status::Rejected: {
        JSValue settled = settlementValue();
        if (!isHandled())
            globalObject->globalObjectMethodTable()->promiseRejectionTracker(globalObject, this, JSPromiseRejectionOperation::Handle);
        if (rejectedCallable)
#if USE(BUN_JSC_ADDITIONS)
            globalObject->queueMicrotask(vm, InternalMicrotask::PromiseReactionJob, static_cast<uint8_t>(Status::Rejected) | payloadFlags, promiseOrCapability, onRejected, settled, asyncContext);
#else
            globalObject->queueMicrotask(vm, InternalMicrotask::PromiseReactionJob, static_cast<uint8_t>(Status::Rejected), promiseOrCapability, onRejected, settled);
#endif
        else
            globalObject->queueMicrotask(vm, InternalMicrotask::PromiseResolveWithoutHandlerJob, static_cast<uint8_t>(Status::Rejected), promiseOrCapability, settled, jsUndefined());
        markAsHandled();
        break;
    }
    case JSPromise::Status::Fulfilled: {
        JSValue settled = settlementValue();
        if (fulfilledCallable)
#if USE(BUN_JSC_ADDITIONS)
            globalObject->queueMicrotask(vm, InternalMicrotask::PromiseReactionJob, static_cast<uint8_t>(Status::Fulfilled) | payloadFlags, promiseOrCapability, onFulfilled, settled, asyncContext);
#else
            globalObject->queueMicrotask(vm, InternalMicrotask::PromiseReactionJob, static_cast<uint8_t>(Status::Fulfilled), promiseOrCapability, onFulfilled, settled);
#endif
        else
            globalObject->queueMicrotask(vm, InternalMicrotask::PromiseResolveWithoutHandlerJob, static_cast<uint8_t>(Status::Fulfilled), promiseOrCapability, settled, jsUndefined());
        break;
    }
    }
}

#if USE(BUN_JSC_ADDITIONS)
void JSPromise::performPromiseThenWithContext(VM& vm, JSGlobalObject* globalObject, JSValue onFulfilled, JSValue onRejected, JSValue promiseOrCapability, JSValue userContext)
{
    bool fulfilledCallable = onFulfilled.isCallable();
    bool rejectedCallable = onRejected.isCallable();

    // PromiseReactionJob unwraps an InternalFieldTuple context as [userContext,
    // asyncContext], so pair the two when an async context is captured - and also
    // when userContext is itself an InternalFieldTuple (e.g. the ReadableStream
    // async iterator's), which would otherwise be mistaken for that pair.
    JSValue context = userContext;
    JSValue asyncContext = AsyncContextSwapScope::current(vm, globalObject);
    if (!asyncContext.isUndefined() || userContext.inherits<InternalFieldTuple>())
        context = InternalFieldTuple::create(vm, globalObject->internalFieldTupleStructure(), userContext, asyncContext);

    switch (status()) {
    case JSPromise::Status::Pending: {
        JSPromiseReaction* existing = reactionHead(vm);
        auto* reaction = JSFullPromiseReaction::create(vm, promiseOrCapability,
            fulfilledCallable ? onFulfilled : jsUndefined(),
            rejectedCallable ? onRejected : jsUndefined(),
            context, existing);
        setPackedCell(vm, flags() | isHandledFlag, reaction);
        break;
    }
    case JSPromise::Status::Rejected: {
        JSValue settled = settlementValue();
        if (!isHandled())
            globalObject->globalObjectMethodTable()->promiseRejectionTracker(globalObject, this, JSPromiseRejectionOperation::Handle);
        if (rejectedCallable)
            globalObject->queueMicrotask(vm, InternalMicrotask::PromiseReactionJob, static_cast<uint8_t>(Status::Rejected), promiseOrCapability, onRejected, settled, context);
        else
            globalObject->queueMicrotask(vm, InternalMicrotask::PromiseResolveWithoutHandlerJob, static_cast<uint8_t>(Status::Rejected), promiseOrCapability, settled, jsUndefined());
        markAsHandled();
        break;
    }
    case JSPromise::Status::Fulfilled: {
        JSValue settled = settlementValue();
        if (fulfilledCallable)
            globalObject->queueMicrotask(vm, InternalMicrotask::PromiseReactionJob, static_cast<uint8_t>(Status::Fulfilled), promiseOrCapability, onFulfilled, settled, context);
        else
            globalObject->queueMicrotask(vm, InternalMicrotask::PromiseResolveWithoutHandlerJob, static_cast<uint8_t>(Status::Fulfilled), promiseOrCapability, settled, jsUndefined());
        break;
    }
    }
}
#endif

#if USE(BUN_JSC_ADDITIONS)
void JSPromise::performPromiseThenWithInternalMicrotask(VM& vm, InternalMicrotask task, JSCell* cell, JSValue context, JSValue asyncContext)
{
    // Only the tasks that take no cell argument (the await family) capture an
    // async context; it travels in the slots the cell would use.
    bool hasAsyncContext = !asyncContext.isEmpty() && !asyncContext.isUndefined();
    RELEASE_ASSERT(!(hasAsyncContext && cell));
#else
void JSPromise::performPromiseThenWithInternalMicrotask(VM& vm, InternalMicrotask task, JSCell* cell, JSValue context)
{
#endif
    JSValue cellValue = cell ? JSValue(cell) : jsUndefined();
    switch (status()) {
    case JSPromise::Status::Pending: {
        if (inlineReactionKind() == InlineReactionKind::None && !payloadCell()) [[likely]] {
#if USE(BUN_JSC_ADDITIONS)
            if (hasAsyncContext) {
                if (asyncContext.isCell()) [[likely]] {
                    setInlineMicrotaskReaction(vm, task, asyncContext.asCell(), context, inlineReactionAsyncContextFlag);
                    break;
                }
                // A non-cell context does not fit the payload cell; take a slim reaction.
            } else
#endif
            {
                setInlineMicrotaskReaction(vm, task, cell, context);
                break;
            }
        }
        JSPromiseReaction* existing = reactionHead(vm);
#if USE(BUN_JSC_ADDITIONS)
        if (hasAsyncContext) {
            auto* reaction = JSSlimPromiseReaction::createWithAsyncContext(vm, asyncContext, task, context, existing);
            setPackedCell(vm, flags() | isHandledFlag, reaction);
            break;
        }
#endif
        auto* reaction = JSSlimPromiseReaction::create(vm, cellValue, task, context, existing);
        setPackedCell(vm, flags() | isHandledFlag, reaction);
        break;
    }
    case JSPromise::Status::Rejected: {
        JSGlobalObject* globalObject = realm();
        JSValue settled = settlementValue();
        if (!isHandled())
            globalObject->globalObjectMethodTable()->promiseRejectionTracker(globalObject, this, JSPromiseRejectionOperation::Handle);
#if USE(BUN_JSC_ADDITIONS)
        if (runsInSynchronousModuleQueue(vm, task, context)) [[unlikely]] {
            markAsHandled();
            vm.m_synchronousModuleQueue->tasks.append({ task, static_cast<uint8_t>(Status::Rejected), cellValue, settled, context, asyncContext });
            break;
        }
        globalObject->queueMicrotask(vm, task, static_cast<uint8_t>(Status::Rejected), cellValue, settled, context, asyncContext);
#else
        globalObject->queueMicrotask(vm, task, static_cast<uint8_t>(Status::Rejected), cellValue, settled, context);
#endif
        markAsHandled();
        break;
    }
    case JSPromise::Status::Fulfilled: {
        JSGlobalObject* globalObject = realm();
        JSValue settled = settlementValue();
#if USE(BUN_JSC_ADDITIONS)
        if (runsInSynchronousModuleQueue(vm, task, context)) [[unlikely]] {
            vm.m_synchronousModuleQueue->tasks.append({ task, static_cast<uint8_t>(Status::Fulfilled), cellValue, settled, context, asyncContext });
            break;
        }
        globalObject->queueMicrotask(vm, task, static_cast<uint8_t>(Status::Fulfilled), cellValue, settled, context, asyncContext);
#else
        globalObject->queueMicrotask(vm, task, static_cast<uint8_t>(Status::Fulfilled), cellValue, settled, context);
#endif
        break;
    }
    }
}

#if ENABLE(AOT)
static NEVER_INLINE bool isDefinitelyNonThenableWithCompiledCode(JSObject* object, JSGlobalObject* globalObject, Structure* structure, Structure::DefinitelyNonThenableState state)
{
    // Only a Structure that lists its objects' extra properties can prove that none of them is named "then".
    if (structure->isCompiledStructure() && AOT::PropertyWalk::ensureExtraPropertiesStructure(globalObject->vm(), object))
        return isDefinitelyNonThenable(object, globalObject);

    UniquedStringImpl* then = globalObject->vm().propertyNames->then.impl();
    if (state == Structure::DefinitelyNonThenableState::NotComputed && structure->isCompiledStructure() && structure->realm() == globalObject) {
        switch (AOT::PropertyWalk::hasPropertyOnChain(structure, then)) {
        case AOT::PropertyWalk::Presence::Absent:
            structure->setDefinitelyNonThenableState(Structure::DefinitelyNonThenableState::NonThenable);
            return true;
        case AOT::PropertyWalk::Presence::Present:
            structure->setDefinitelyNonThenableState(Structure::DefinitelyNonThenableState::MaybeThenable);
            return false;
        case AOT::PropertyWalk::Presence::Unknown:
            break;
        }
    }

    bool result = true;
    bool dependsOnObjectState = false;
    bool isChainFixed = true;
    auto* current = structure;
    JSObject* holder = object;
    while (current) {
        bool mayHideProperty = current->typeInfo().getOwnPropertySlotIsImpureForPropertyAbsence();
        if (mayHideProperty) {
            auto presence = AOT::PropertyWalk::hasOwnProperty(holder, then);
            mayHideProperty = presence != AOT::PropertyWalk::Presence::Absent;
            dependsOnObjectState |= presence != AOT::PropertyWalk::Presence::Unknown;
        }
        if (current->hasSpecialProperties()
            || mayHideProperty
            || current->typeInfo().overridesGetPrototype()
            || !current->hasMonoProto()) {
            result = false;
            break;
        }
        bool cannotGainThen = current->hasImmutablePrototype() && (!current->isStructureExtensible() || current->isImmutablePropertyForReader(then));
        if (holder != object && !cannotGainThen && holder != structure->realm()->objectPrototype())
            isChainFixed = false;
        holder = current->storedPrototypeObject();
        current = holder ? holder->structure() : nullptr;
    }

    if (state == Structure::DefinitelyNonThenableState::NotComputed && !structure->isDictionary()) [[unlikely]] {
        // A `true` result is cacheable only when no object above this one can gain `then`:
        // each either has immutable properties or is Object.prototype, whose `then`
        // absence promiseThenWatchpointSet watches.
        if (dependsOnObjectState)
            structure->setDefinitelyNonThenableState(Structure::DefinitelyNonThenableState::Uncacheable);
        else if (!result)
            structure->setDefinitelyNonThenableState(Structure::DefinitelyNonThenableState::MaybeThenable);
        else if (isChainFixed)
            structure->setDefinitelyNonThenableState(Structure::DefinitelyNonThenableState::NonThenable);
        else
            structure->setDefinitelyNonThenableState(Structure::DefinitelyNonThenableState::Uncacheable);
    }
    return result;
}
#endif

bool isDefinitelyNonThenable(JSObject* object, JSGlobalObject* globalObject)
{
    if (!globalObject->promiseThenWatchpointSet().isStillValid()) [[unlikely]]
        return false;

    auto* structure = object->structure();
    auto state = structure->definitelyNonThenableState();
    if (state == Structure::DefinitelyNonThenableState::NonThenable && structure->realm() == globalObject)
        return true;
    if (state == Structure::DefinitelyNonThenableState::MaybeThenable)
        return false;
#if ENABLE(AOT)
    if (globalObject->vm().hasCompiledCode()) [[unlikely]]
        return isDefinitelyNonThenableWithCompiledCode(object, globalObject, structure, state);
#endif

    bool result = true;
    auto* current = structure;
    while (current) {
        if (current->hasSpecialProperties()
            || current->typeInfo().getOwnPropertySlotIsImpureForPropertyAbsence()
            || current->typeInfo().overridesGetPrototype()
            || !current->hasMonoProto()) {
            result = false;
            break;
        }
        current = current->storedPrototypeStructure();
    }

    // Dictionary structures are mutated in place when properties are added or removed,
    // so the cached state could become stale (e.g. caching NonThenable, then adding `then`).
    // Give up caching entirely for them; the per-call walk above remains correct because
    // `hasSpecialProperties` is updated in place even for dictionaries.
    if (state == Structure::DefinitelyNonThenableState::NotComputed && !structure->isDictionary()) [[unlikely]] {
        if (!result) {
            // Always safe: a stale `false` only loses the optimization, never miscompiles.
            structure->setDefinitelyNonThenableState(Structure::DefinitelyNonThenableState::MaybeThenable);
        } else {
            // A `true` result is cacheable only when the entire prototype chain stays
            // under the protection of promiseThenWatchpointSet, which watches `then`
            // absence on Object.prototype. That limits the cacheable chain to [self]
            // (null proto) or [self, Object.prototype]. Mark anything else Uncacheable
            // so subsequent calls skip this check and go straight to the walk.
            JSValue proto = structure->storedPrototype();
            if (!proto.isObject() || asObject(proto) == structure->realm()->objectPrototype())
                structure->setDefinitelyNonThenableState(Structure::DefinitelyNonThenableState::NonThenable);
            else
                structure->setDefinitelyNonThenableState(Structure::DefinitelyNonThenableState::Uncacheable);
        }
    }
    return result;
}

ALWAYS_INLINE void JSPromise::settleInlineInternalMicrotask(VM& vm, JSGlobalObject* globalObject, Status newStatus, JSValue argument, uint16_t flagsSnapshot)
{
    ASSERT((flagsSnapshot & inlineReactionKindMask) == (static_cast<uint16_t>(InlineReactionKind::InternalMicrotask) << inlineReactionKindShift));
    ASSERT(flagsSnapshot & isHandledFlag);
    InternalMicrotask task = static_cast<InternalMicrotask>((flagsSnapshot & inlineReactionMicrotaskMask) >> inlineReactionMicrotaskShift);
    JSValue context = m_slot.get();
    JSCell* cell = payloadCell();
    JSValue cellValue = cell ? JSValue(cell) : jsUndefined();
#if USE(BUN_JSC_ADDITIONS)
    JSValue asyncContext;
    if (flagsSnapshot & inlineReactionAsyncContextFlag) {
        asyncContext = cellValue;
        cellValue = jsUndefined();
    }
    uint16_t settledFlags = (flagsSnapshot & ~(inlineReactionKindMask | inlineReactionMicrotaskMask | inlineReactionAsyncContextFlag)) | static_cast<uint16_t>(newStatus);
#else
    uint16_t settledFlags = (flagsSnapshot & ~(inlineReactionKindMask | inlineReactionMicrotaskMask)) | static_cast<uint16_t>(newStatus);
#endif
    setSlot(vm, argument);
    setPackedCell(vm, settledFlags, nullptr);
#if USE(BUN_JSC_ADDITIONS)
    if (runsInSynchronousModuleQueue(vm, task, context)) [[unlikely]] {
        vm.m_synchronousModuleQueue->tasks.append({ task, static_cast<uint8_t>(newStatus), cellValue, argument, context, asyncContext });
        return;
    }
    globalObject->queueMicrotask(vm, task, static_cast<uint8_t>(newStatus), cellValue, argument, context, asyncContext);
#else
    globalObject->queueMicrotask(vm, task, static_cast<uint8_t>(newStatus), cellValue, argument, context);
#endif
}

#if ENABLE(AOT)
std::optional<JSPromise::InlineJob> JSPromise::tryFulfillTakingInlineJob(VM& vm, JSValue argument)
{
    uint16_t currentFlags = flags();
    if ((currentFlags & (stateMask | isFirstResolvingFunctionCalledFlag)) || (currentFlags & inlineReactionKindMask) != (static_cast<uint16_t>(InlineReactionKind::InternalMicrotask) << inlineReactionKindShift))
        return std::nullopt;
    JSCell* cell = payloadCell();
    if (cell && !(currentFlags & inlineReactionAsyncContextFlag))
        return std::nullopt;
    InlineJob job { static_cast<InternalMicrotask>((currentFlags & inlineReactionMicrotaskMask) >> inlineReactionMicrotaskShift), m_slot.get(), cell ? JSValue(cell) : jsUndefined() };
    setSlot(vm, argument);
    setPackedCell(vm, (currentFlags & ~(inlineReactionKindMask | inlineReactionMicrotaskMask | inlineReactionAsyncContextFlag)) | isFirstResolvingFunctionCalledFlag | static_cast<uint16_t>(Status::Fulfilled), nullptr);
    return job;
}
#endif

ALWAYS_INLINE void JSPromise::settleInlineHandler(VM& vm, JSGlobalObject* globalObject, Status newStatus, JSValue argument, uint16_t flagsSnapshot)
{
    ASSERT(flagsSnapshot & isHandledFlag);
    InlineReactionKind kind = static_cast<InlineReactionKind>((flagsSnapshot & inlineReactionKindMask) >> inlineReactionKindShift);
    ASSERT(kind == InlineReactionKind::FulfillHandler || kind == InlineReactionKind::RejectHandler);
    bool settledIsFulfilled = newStatus == Status::Fulfilled;
    bool handlerIsFulfill = kind == InlineReactionKind::FulfillHandler;
    JSPromise* resultPromise = uncheckedDowncast<JSPromise>(payloadCell());
    JSValue handler = m_slot.get();
    uint16_t settledFlags = (flagsSnapshot & ~(inlineReactionKindMask | inlineReactionMicrotaskMask)) | static_cast<uint16_t>(newStatus);
    setSlot(vm, argument);
    setPackedCell(vm, settledFlags, nullptr);
    if (settledIsFulfilled == handlerIsFulfill)
        globalObject->queueMicrotask(vm, InternalMicrotask::PromiseReactionJob, static_cast<uint8_t>(newStatus), resultPromise, handler, argument);
    else
        globalObject->queueMicrotask(vm, InternalMicrotask::PromiseResolveWithoutHandlerJob, static_cast<uint8_t>(newStatus), resultPromise, argument, jsUndefined());
}

void JSPromise::rejectPromise(VM& vm, JSValue argument)
{
    ASSERT(status() == Status::Pending);
    JSGlobalObject* globalObject = realm();
    uint16_t currentFlags = flags();
    auto kind = static_cast<InlineReactionKind>((currentFlags & inlineReactionKindMask) >> inlineReactionKindShift);
    switch (kind) {
    case InlineReactionKind::InternalMicrotask:
        return settleInlineInternalMicrotask(vm, globalObject, Status::Rejected, argument, currentFlags);

    case InlineReactionKind::FulfillHandler:
    case InlineReactionKind::RejectHandler:
        return settleInlineHandler(vm, globalObject, Status::Rejected, argument, currentFlags);

    case InlineReactionKind::None: {
        JSPromiseReaction* reactions = uncheckedDowncast<JSPromiseReaction>(payloadCell());
        uint16_t settledFlags = currentFlags | static_cast<uint16_t>(Status::Rejected);
        setSlot(vm, argument);
        setPackedCell(vm, settledFlags, nullptr);

        if (!isHandled())
            globalObject->globalObjectMethodTable()->promiseRejectionTracker(globalObject, this, JSPromiseRejectionOperation::Reject);

        if (!reactions)
            return;
        triggerPromiseReactions(vm, globalObject, Status::Rejected, reactions, argument);
        return;
    }
    }
}

// Storing a non-cell needs no write barrier, so splitting on that keeps the common path free of calls, removing stack frame.
void JSPromise::fulfillPromise(VM& vm, JSValue argument)
{
    if (argument.isCell()) [[unlikely]]
        return fulfillPromiseWithCell(vm, argument.asCell());
    fulfillPromiseImpl(vm, argument);
}

NEVER_INLINE void JSPromise::fulfillPromiseWithCell(VM& vm, JSCell* argument)
{
    fulfillPromiseImpl(vm, argument);
}

ALWAYS_INLINE void JSPromise::fulfillPromiseImpl(VM& vm, JSValue argument)
{
    ASSERT(status() == Status::Pending);
    JSGlobalObject* globalObject = realm();
    uint16_t currentFlags = flags();
    auto kind = static_cast<InlineReactionKind>((currentFlags & inlineReactionKindMask) >> inlineReactionKindShift);
    switch (kind) {
    case InlineReactionKind::InternalMicrotask:
        return settleInlineInternalMicrotask(vm, globalObject, Status::Fulfilled, argument, currentFlags);

    case InlineReactionKind::FulfillHandler:
    case InlineReactionKind::RejectHandler:
        return settleInlineHandler(vm, globalObject, Status::Fulfilled, argument, currentFlags);

    case InlineReactionKind::None: {
        JSPromiseReaction* reactions = uncheckedDowncast<JSPromiseReaction>(payloadCell());
        uint16_t settledFlags = currentFlags | static_cast<uint16_t>(Status::Fulfilled);
        setSlot(vm, argument);
        setPackedCell(vm, settledFlags, nullptr);

        if (!reactions)
            return;
        triggerPromiseReactions(vm, globalObject, Status::Fulfilled, reactions, argument);
        return;
    }
    }
}

void JSPromise::resolvePromise(JSGlobalObject* globalObject, VM& vm, JSValue resolution)
{
    if (resolution == this) [[unlikely]] {
        Structure* errorStructure = globalObject->errorStructure(ErrorType::TypeError);
        auto* error = ErrorInstance::create(vm, errorStructure, "Cannot resolve a promise with itself"_s, jsUndefined(), nullptr, TypeNothing, ErrorType::TypeError, false);
        return rejectPromise(vm, error);
    }

    if (!resolution.isObject())
        return fulfillPromise(vm, resolution);

    auto* resolutionObject = asObject(resolution);
    if (resolutionObject->inherits<JSPromise>()) {
        auto* promise = uncheckedDowncast<JSPromise>(resolutionObject);
        if (promise->isThenFastAndNonObservable()) {
#if USE(BUN_JSC_ADDITIONS)
            return promise->realm()->queueMicrotask(vm, InternalMicrotask::PromiseResolveThenableJobFast, 0, resolutionObject, this, AsyncContextSwapScope::current(vm, globalObject));
#else
            return promise->realm()->queueMicrotask(vm, InternalMicrotask::PromiseResolveThenableJobFast, 0, resolutionObject, this, jsUndefined());
#endif
        }
    }

    if (isDefinitelyNonThenable(resolutionObject, globalObject))
        return fulfillPromise(vm, resolution);

    JSValue then;
    JSValue error;
    {
        auto catchScope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        then = resolutionObject->get(globalObject, vm.propertyNames->then);
        if (catchScope.exception()) [[unlikely]] {
            error = catchScope.exception()->value();
            if (!catchScope.clearExceptionExceptTermination()) [[unlikely]]
                return;
        }
    }
    if (error) [[unlikely]]
        return rejectPromise(vm, error);

    if (!then.isCallable()) [[likely]]
        return fulfillPromise(vm, resolutionObject);

    // |globalObject| can be the realm of a thenable, whose microtask queue and async context need not be this promise's.
#if USE(BUN_JSC_ADDITIONS)
    return realm()->queueMicrotask(vm, InternalMicrotask::PromiseResolveThenableJob, 0, resolutionObject, then, this, AsyncContextSwapScope::current(vm, realm()));
#else
    return realm()->queueMicrotask(vm, InternalMicrotask::PromiseResolveThenableJob, 0, resolutionObject, then, this);
#endif
}

JSC_DEFINE_HOST_FUNCTION(promiseResolvingFunctionResolve, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();

    auto* callee = uncheckedDowncast<JSFunctionWithFields>(callFrame->jsCallee());
    auto* other = dynamicDowncast<JSFunctionWithFields>(callee->getField(JSFunctionWithFields::Field::ResolvingOther));
    if (!other) [[unlikely]]
        return JSValue::encode(jsUndefined());

    callee->setField(vm, JSFunctionWithFields::Field::ResolvingOther, jsNull());
    other->setField(vm, JSFunctionWithFields::Field::ResolvingOther, jsNull());

    auto* promise = uncheckedDowncast<JSPromise>(callee->getField(JSFunctionWithFields::Field::ResolvingPromise));
    JSValue argument = callFrame->argument(0);

    promise->resolvePromise(globalObject, vm, argument);
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(promiseResolvingFunctionReject, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();

    auto* callee = uncheckedDowncast<JSFunctionWithFields>(callFrame->jsCallee());
    auto* other = dynamicDowncast<JSFunctionWithFields>(callee->getField(JSFunctionWithFields::Field::ResolvingOther));
    if (!other) [[unlikely]]
        return JSValue::encode(jsUndefined());

    callee->setField(vm, JSFunctionWithFields::Field::ResolvingOther, jsNull());
    other->setField(vm, JSFunctionWithFields::Field::ResolvingOther, jsNull());

    auto* promise = uncheckedDowncast<JSPromise>(callee->getField(JSFunctionWithFields::Field::ResolvingPromise));
    JSValue argument = callFrame->argument(0);

    promise->rejectPromise(vm, argument);
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(promiseFirstResolvingFunctionResolve, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto* callee = uncheckedDowncast<JSFunctionWithFields>(callFrame->jsCallee());
    auto* promise = uncheckedDowncast<JSPromise>(callee->getField(JSFunctionWithFields::Field::FirstResolvingPromise));
    JSValue argument = callFrame->argument(0);

    promise->resolve(globalObject, globalObject->vm(), argument);
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(promiseFirstResolvingFunctionReject, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    auto* callee = uncheckedDowncast<JSFunctionWithFields>(callFrame->jsCallee());
    auto* promise = uncheckedDowncast<JSPromise>(callee->getField(JSFunctionWithFields::Field::FirstResolvingPromise));
    JSValue argument = callFrame->argument(0);

    promise->reject(globalObject->vm(), argument);
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(promiseResolvingFunctionResolveWithInternalMicrotask, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();

    auto* callee = uncheckedDowncast<JSFunctionWithFields>(callFrame->jsCallee());
    auto* other = dynamicDowncast<JSFunctionWithFields>(callee->getField(JSFunctionWithFields::Field::ResolvingWithInternalMicrotaskOther));
    if (!other) [[unlikely]]
        return JSValue::encode(jsUndefined());

    callee->setField(vm, JSFunctionWithFields::Field::ResolvingWithInternalMicrotaskOther, jsNull());
    other->setField(vm, JSFunctionWithFields::Field::ResolvingWithInternalMicrotaskOther, jsNull());

    auto* contextCell = uncheckedDowncast<JSSlimPromiseReaction>(callee->getField(JSFunctionWithFields::Field::ResolvingWithInternalMicrotaskContext));
    JSValue argument = callFrame->argument(0);
#if USE(BUN_JSC_ADDITIONS)
    JSPromise::resolveWithInternalMicrotask(globalObject, vm, argument, contextCell->internalMicrotask(), contextCell->handlerOrContext(), contextCell->promiseSlotIsAsyncContext() ? contextCell->promise() : JSValue());
#else
    JSPromise::resolveWithInternalMicrotask(globalObject, vm, argument, contextCell->internalMicrotask(), contextCell->handlerOrContext());
#endif
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(promiseResolvingFunctionRejectWithInternalMicrotask, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();

    auto* callee = uncheckedDowncast<JSFunctionWithFields>(callFrame->jsCallee());
    auto* other = dynamicDowncast<JSFunctionWithFields>(callee->getField(JSFunctionWithFields::Field::ResolvingWithInternalMicrotaskOther));
    if (!other) [[unlikely]]
        return JSValue::encode(jsUndefined());

    callee->setField(vm, JSFunctionWithFields::Field::ResolvingWithInternalMicrotaskOther, jsNull());
    other->setField(vm, JSFunctionWithFields::Field::ResolvingWithInternalMicrotaskOther, jsNull());

    auto* contextCell = uncheckedDowncast<JSSlimPromiseReaction>(callee->getField(JSFunctionWithFields::Field::ResolvingWithInternalMicrotaskContext));
    JSValue argument = callFrame->argument(0);
#if USE(BUN_JSC_ADDITIONS)
    JSPromise::rejectWithInternalMicrotask(vm, globalObject, argument, contextCell->internalMicrotask(), contextCell->handlerOrContext(), contextCell->promiseSlotIsAsyncContext() ? contextCell->promise() : JSValue());
#else
    JSPromise::rejectWithInternalMicrotask(vm, globalObject, argument, contextCell->internalMicrotask(), contextCell->handlerOrContext());
#endif
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(promiseCapabilityExecutor, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* callee = uncheckedDowncast<JSFunctionWithFields>(callFrame->jsCallee());
    JSValue resolve = callee->getField(JSFunctionWithFields::Field::ExecutorResolve);
    if (!resolve.isUndefined()) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "resolve function is already set"_s);

    JSValue reject = callee->getField(JSFunctionWithFields::Field::ExecutorReject);
    if (!reject.isUndefined()) [[unlikely]]
        return throwVMTypeError(globalObject, scope, "reject function is already set"_s);

    callee->setField(vm, JSFunctionWithFields::Field::ExecutorResolve, callFrame->argument(0));
    callee->setField(vm, JSFunctionWithFields::Field::ExecutorReject, callFrame->argument(1));

    return JSValue::encode(jsUndefined());
}

std::tuple<JSFunction*, JSFunction*> JSPromise::createResolvingFunctions(VM& vm, JSGlobalObject* globalObject)
{
    auto* resolve = JSFunctionWithFields::create(vm, globalObject, vm.promiseResolvingFunctionResolveExecutable());
    auto* reject = JSFunctionWithFields::create(vm, globalObject, vm.promiseResolvingFunctionRejectExecutable());

    resolve->setField(vm, JSFunctionWithFields::Field::ResolvingPromise, this);
    resolve->setField(vm, JSFunctionWithFields::Field::ResolvingOther, reject);

    reject->setField(vm, JSFunctionWithFields::Field::ResolvingPromise, this);
    reject->setField(vm, JSFunctionWithFields::Field::ResolvingOther, resolve);

    return std::tuple { resolve, reject };
}

JSFunction* JSPromise::createFirstResolveFunction(VM& vm, JSGlobalObject* globalObject)
{
    auto* resolve = JSFunctionWithFields::create(vm, globalObject, vm.promiseFirstResolvingFunctionResolveExecutable());
    resolve->setField(vm, JSFunctionWithFields::Field::FirstResolvingPromise, this);
    return resolve;
}

JSFunction* JSPromise::createFirstRejectFunction(VM& vm, JSGlobalObject* globalObject)
{
    auto* reject = JSFunctionWithFields::create(vm, globalObject, vm.promiseFirstResolvingFunctionRejectExecutable());
    reject->setField(vm, JSFunctionWithFields::Field::FirstResolvingPromise, this);
    return reject;
}

std::tuple<JSFunction*, JSFunction*> JSPromise::createFirstResolvingFunctions(VM& vm, JSGlobalObject* globalObject)
{
    return std::tuple { createFirstResolveFunction(vm, globalObject), createFirstRejectFunction(vm, globalObject) };
}

#if USE(BUN_JSC_ADDITIONS)
std::tuple<JSFunction*, JSFunction*> JSPromise::createResolvingFunctionsWithInternalMicrotask(VM& vm, JSGlobalObject* globalObject, InternalMicrotask task, JSValue context, JSValue asyncContext)
{
    auto* resolve = JSFunctionWithFields::create(vm, globalObject, vm.promiseResolvingFunctionResolveWithInternalMicrotaskExecutable());
    auto* reject = JSFunctionWithFields::create(vm, globalObject, vm.promiseResolvingFunctionRejectWithInternalMicrotaskExecutable());

    auto* contextCell = !asyncContext.isEmpty() && !asyncContext.isUndefined()
        ? JSSlimPromiseReaction::createWithAsyncContext(vm, asyncContext, task, context, /* next */ nullptr)
        : JSSlimPromiseReaction::create(vm, jsUndefined(), task, context, /* next */ nullptr);
#else
std::tuple<JSFunction*, JSFunction*> JSPromise::createResolvingFunctionsWithInternalMicrotask(VM& vm, JSGlobalObject* globalObject, InternalMicrotask task, JSValue context)
{
    auto* resolve = JSFunctionWithFields::create(vm, globalObject, vm.promiseResolvingFunctionResolveWithInternalMicrotaskExecutable());
    auto* reject = JSFunctionWithFields::create(vm, globalObject, vm.promiseResolvingFunctionRejectWithInternalMicrotaskExecutable());

    auto* contextCell = JSSlimPromiseReaction::create(vm, jsUndefined(), task, context, /* next */ nullptr);
#endif

    resolve->setField(vm, JSFunctionWithFields::Field::ResolvingWithInternalMicrotaskContext, contextCell);
    resolve->setField(vm, JSFunctionWithFields::Field::ResolvingWithInternalMicrotaskOther, reject);

    reject->setField(vm, JSFunctionWithFields::Field::ResolvingWithInternalMicrotaskContext, contextCell);
    reject->setField(vm, JSFunctionWithFields::Field::ResolvingWithInternalMicrotaskOther, resolve);

    return std::tuple { resolve, reject };
}

void JSPromise::triggerPromiseReactions(VM& vm, JSGlobalObject* globalObject, Status status, JSPromiseReaction* head, JSValue argument)
{
    bool isResolved = status == JSPromise::Status::Fulfilled;

    auto queue = [&](JSPromiseReaction* reaction) ALWAYS_INLINE_LAMBDA {
        JSValue promise = reaction->promise();
        InternalMicrotask task = InternalMicrotask::PromiseReactionJob;
        JSValue handler;
        JSValue arg = argument;

        switch (reaction->type()) {
        case JSSlimPromiseReactionType: {
            auto* slimReaction = uncheckedDowncast<JSSlimPromiseReaction>(reaction);
            if (auto internalTask = slimReaction->internalMicrotask(); internalTask != InternalMicrotask::None) {
                task = internalTask;
                handler = argument;
                arg = slimReaction->handlerOrContext();
#if USE(BUN_JSC_ADDITIONS)
                if (slimReaction->promiseSlotIsAsyncContext()) {
                    // `promise` is the captured async context; the task takes no cell.
                    if (runsInSynchronousModuleQueue(vm, task, arg)) [[unlikely]] {
                        vm.m_synchronousModuleQueue->tasks.append({ task, static_cast<uint8_t>(status), jsUndefined(), handler, arg, promise });
                        return;
                    }
                    globalObject->queueMicrotask(vm, task, static_cast<uint8_t>(status), jsUndefined(), handler, arg, promise);
                    return;
                }
                if (runsInSynchronousModuleQueue(vm, task, arg)) [[unlikely]] {
                    vm.m_synchronousModuleQueue->tasks.append({ task, static_cast<uint8_t>(status), promise, handler, arg });
                    return;
                }
#endif
            } else if (slimReaction->isFulfillHandler() == isResolved)
                handler = slimReaction->handlerOrContext();
            else {
                task = InternalMicrotask::PromiseResolveWithoutHandlerJob;
                handler = argument;
                arg = jsUndefined();
            }
            break;
        }
        case JSFullPromiseReactionType: {
            auto* fullReaction = uncheckedDowncast<JSFullPromiseReaction>(reaction);
            handler = isResolved ? fullReaction->onFulfilled() : fullReaction->onRejected();
#if USE(BUN_JSC_ADDITIONS)
            // performPromiseThen normalizes non-callable sides to jsUndefined() when storing
            // an async context in a full reaction; cheap tag check instead of isCallable().
            if (handler.isUndefined()) {
                task = InternalMicrotask::PromiseResolveWithoutHandlerJob;
                handler = argument;
                arg = jsUndefined();
                break;
            }
            JSValue context = fullReaction->context();
            if (fullReaction->contextIsAsyncContext()) {
                globalObject->queueMicrotask(vm, task, static_cast<uint8_t>(status) | promiseReactionJobAsyncContextFlag, promise, handler, arg, context);
                return;
            }
            if (!context.isUndefinedOrNull()) {
                globalObject->queueMicrotask(vm, task, static_cast<uint8_t>(status), promise, handler, arg, context);
                return;
            }
#else
            ASSERT(fullReaction->context().isUndefinedOrNull());
#endif
            break;
        }
        default:
            RELEASE_ASSERT_NOT_REACHED();
        }


        globalObject->queueMicrotask(vm, task, static_cast<uint8_t>(status), promise, handler, arg);
    };

    ASSERT(head);
    if (!head->next()) [[likely]] {
        queue(head);
        return;
    }

    // Reverse the order of singly-linked-list.
    JSPromiseReaction* previous = nullptr;
    {
        auto* current = head;
        while (current) {
            auto* next = current->next();
            current->setNext(vm, previous);
            previous = current;
            current = next;
        }
    }
    head = previous;

    auto* current = head;
    do {
        auto* next = WTF::opaque(current->next());
        queue(current);
        current = next;
    } while (current);
}

void JSPromise::resolveWithInternalMicrotaskForAsyncAwait(JSGlobalObject* globalObject, VM& vm, JSValue resolution, InternalMicrotask task, JSValue context)
{
#if USE(BUN_JSC_ADDITIONS)
    // The continuation resumes under the async context active at the await.
    JSValue asyncContext = AsyncContextSwapScope::current(vm, globalObject);
#define BUN_ASYNC_CONTEXT , asyncContext
#else
#define BUN_ASYNC_CONTEXT
#endif

    if (resolution.inherits<JSPromise>()) {
        auto* promise = uncheckedDowncast<JSPromise>(resolution);
        if (promise->realm() == globalObject && promiseSpeciesWatchpointIsValid(vm, promise)) [[likely]]
            return promise->performPromiseThenWithInternalMicrotask(vm, task, nullptr, context BUN_ASYNC_CONTEXT);

        JSValue constructor;
        JSValue error;
        {
            auto catchScope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
            constructor = promise->get(globalObject, vm.propertyNames->constructor);
            if (catchScope.exception()) [[unlikely]] {
                error = catchScope.exception()->value();
                if (!catchScope.clearExceptionExceptTermination()) [[unlikely]]
                    return;
            }
        }
        if (error) [[unlikely]] {
            runInternalMicrotask(globalObject, vm, task, static_cast<uint8_t>(JSPromise::Status::Rejected), jsUndefined(), error, context BUN_ASYNC_CONTEXT);
            vm.didEnterVM = true;
            return;
        }

        if (constructor == globalObject->promiseConstructor())
            return promise->performPromiseThenWithInternalMicrotask(vm, task, nullptr, context BUN_ASYNC_CONTEXT);
    }

    resolveWithInternalMicrotask(globalObject, vm, resolution, task, context BUN_ASYNC_CONTEXT);

#undef BUN_ASYNC_CONTEXT
}

#if USE(BUN_JSC_ADDITIONS)
void JSPromise::resolveWithInternalMicrotask(JSGlobalObject* globalObject, VM& vm, JSValue resolution, InternalMicrotask task, JSValue context, JSValue asyncContext)
{
#define BUN_ASYNC_CONTEXT , asyncContext
#else
void JSPromise::resolveWithInternalMicrotask(JSGlobalObject* globalObject, VM& vm, JSValue resolution, InternalMicrotask task, JSValue context)
{
    JSValue asyncContext = jsUndefined();
#define BUN_ASYNC_CONTEXT
#endif
    if (!resolution.isObject())
        return fulfillWithInternalMicrotask(vm, globalObject, resolution, task, context BUN_ASYNC_CONTEXT);

    auto* resolutionObject = asObject(resolution);
    if (resolutionObject->inherits<JSPromise>()) {
        auto* promise = uncheckedDowncast<JSPromise>(resolutionObject);
        if (promise->realm() == globalObject && promise->isThenFastAndNonObservable())
            return globalObject->queueMicrotask(vm, InternalMicrotask::PromiseResolveThenableJobWithInternalMicrotaskFast, static_cast<uint8_t>(task), resolutionObject, context, asyncContext);
    }

    if (isDefinitelyNonThenable(resolutionObject, globalObject))
        return fulfillWithInternalMicrotask(vm, globalObject, resolution, task, context BUN_ASYNC_CONTEXT);

    JSValue then;
    JSValue error;
    {
        auto catchScope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        then = resolutionObject->get(globalObject, vm.propertyNames->then);
        if (catchScope.exception()) [[unlikely]] {
            error = catchScope.exception()->value();
            if (!catchScope.clearExceptionExceptTermination()) [[unlikely]]
                return;
        }
    }
    if (error) [[unlikely]]
        return rejectWithInternalMicrotask(vm, globalObject, error, task, context BUN_ASYNC_CONTEXT);

    if (!then.isCallable()) [[likely]]
        return fulfillWithInternalMicrotask(vm, globalObject, resolution, task, context BUN_ASYNC_CONTEXT);

#if USE(BUN_JSC_ADDITIONS)
    return globalObject->queueMicrotask(vm, InternalMicrotask::PromiseResolveThenableJobWithInternalMicrotask, static_cast<uint8_t>(task), resolutionObject, then, context, asyncContext);
#else
    return globalObject->queueMicrotask(vm, InternalMicrotask::PromiseResolveThenableJobWithInternalMicrotask, static_cast<uint8_t>(task), resolutionObject, then, context);
#endif
#undef BUN_ASYNC_CONTEXT
}

#if USE(BUN_JSC_ADDITIONS)
void JSPromise::rejectWithInternalMicrotask(VM& vm, JSGlobalObject* globalObject, JSValue argument, InternalMicrotask task, JSValue context, JSValue asyncContext)
{
    globalObject->queueMicrotask(vm, task, static_cast<uint8_t>(Status::Rejected), jsUndefined(), argument, context, asyncContext);
}

void JSPromise::fulfillWithInternalMicrotask(VM& vm, JSGlobalObject* globalObject, JSValue argument, InternalMicrotask task, JSValue context, JSValue asyncContext)
{
    globalObject->queueMicrotask(vm, task, static_cast<uint8_t>(Status::Fulfilled), jsUndefined(), argument, context, asyncContext);
}
#else
void JSPromise::rejectWithInternalMicrotask(VM& vm, JSGlobalObject* globalObject, JSValue argument, InternalMicrotask task, JSValue context)
{
    globalObject->queueMicrotask(vm, task, static_cast<uint8_t>(Status::Rejected), jsUndefined(), argument, context);
}

void JSPromise::fulfillWithInternalMicrotask(VM& vm, JSGlobalObject* globalObject, JSValue argument, InternalMicrotask task, JSValue context)
{
    globalObject->queueMicrotask(vm, task, static_cast<uint8_t>(Status::Fulfilled), jsUndefined(), argument, context);
}
#endif

bool JSPromise::isThenFastAndNonObservable()
{
    JSGlobalObject* globalObject = this->realm();
    Structure* structure = this->structure();
    if (!globalObject->promiseThenWatchpointSet().isStillValid()) [[unlikely]]
        return false;

    if (structure == globalObject->promiseStructure())
        return true;

    if (getPrototypeDirect() != globalObject->promisePrototype())
        return false;

    VM& vm = globalObject->vm();
    if (getDirectOffset(vm, vm.propertyNames->then) != invalidOffset)
        return false;

    return true;
}

JSObject* promiseSpeciesConstructor(JSGlobalObject* globalObject, JSObject* thisObject)
{
    VM& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (auto* promise = dynamicDowncast<JSPromise>(thisObject)) [[likely]] {
        if (promise->realm() == globalObject && promiseSpeciesWatchpointIsValid(vm, promise)) [[likely]]
            return globalObject->promiseConstructor();
    }

    JSValue constructor = thisObject->get(globalObject, vm.propertyNames->constructor);
    RETURN_IF_EXCEPTION(scope, { });

    if (constructor.isUndefined())
        return globalObject->promiseConstructor();

    if (!constructor.isObject()) [[unlikely]] {
        throwTypeError(globalObject, scope, "|this|.constructor is not an Object or undefined"_s);
        return { };
    }

    constructor = asObject(constructor)->get(globalObject, vm.propertyNames->speciesSymbol);
    RETURN_IF_EXCEPTION(scope, { });

    if (constructor.isUndefinedOrNull())
        return globalObject->promiseConstructor();

    if (constructor.isConstructor()) [[likely]]
        return asObject(constructor);

    throwTypeError(globalObject, scope, "|this|.constructor[Symbol.species] is not a constructor"_s);
    return { };
}

Structure* createPromiseCapabilityObjectStructure(VM& vm, JSGlobalObject& globalObject)
{
    Structure* structure = globalObject.structureCache().emptyObjectStructureForPrototype(&globalObject, globalObject.objectPrototype(), JSFinalObject::defaultInlineCapacity);
    PropertyOffset offset;
    structure = Structure::addPropertyTransition(vm, structure, vm.propertyNames->resolve, 0, offset);
    RELEASE_ASSERT(offset == promiseCapabilityResolvePropertyOffset);
    structure = Structure::addPropertyTransition(vm, structure, vm.propertyNames->reject, 0, offset);
    RELEASE_ASSERT(offset == promiseCapabilityRejectPropertyOffset);
    structure = Structure::addPropertyTransition(vm, structure, vm.propertyNames->promise, 0, offset);
    RELEASE_ASSERT(offset == promiseCapabilityPromisePropertyOffset);
    return structure;
}

JSObject* JSPromise::then(JSGlobalObject* globalObject, JSValue onFulfilled, JSValue onRejected)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSObject* resultPromise;
    JSValue resultPromiseCapability;
    if (realm() == globalObject && promiseSpeciesWatchpointIsValid(vm, this)) [[likely]] {
        resultPromise = JSPromise::create(vm, globalObject->promiseStructure());
        resultPromiseCapability = resultPromise;
    } else {
        auto* constructor = promiseSpeciesConstructor(globalObject, this);
        RETURN_IF_EXCEPTION(scope, { });

        auto [promise, resolve, reject] = JSPromise::newPromiseCapability(globalObject, constructor);
        RETURN_IF_EXCEPTION(scope, { });

        resultPromise = promise;
        resultPromiseCapability = JSPromise::createPromiseCapability(vm, globalObject, promise, resolve, reject);
    }

    scope.release();
    performPromiseThen(vm, globalObject, onFulfilled, onRejected, resultPromiseCapability);
    return resultPromise;
}

JSObject* JSPromise::promiseResolve(JSGlobalObject* globalObject, JSObject* constructor, JSValue argument)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (argument.inherits<JSPromise>()) {
        auto* promise = uncheckedDowncast<JSPromise>(argument);
        if (promiseSpeciesWatchpointIsValid(vm, promise)) [[likely]] {
            if (constructor == promise->realm()->promiseConstructor())
                return promise;
        } else {
            auto property = promise->get(globalObject, vm.propertyNames->constructor);
            RETURN_IF_EXCEPTION(scope, { });

            if (property == constructor)
                return promise;
        }
    }

    if (constructor == globalObject->promiseConstructor()) [[likely]] {
        JSPromise* promise = JSPromise::create(vm, globalObject->promiseStructure());
        scope.release();
        promise->resolve(globalObject, vm, argument);
        return promise;
    }

    auto [promise, resolve, reject] = newPromiseCapability(globalObject, constructor);
    RETURN_IF_EXCEPTION(scope, { });

    auto arguments = WTF::toArray<EncodedJSValue>({
        JSValue::encode(argument),
    });
    scope.release();
    call(globalObject, resolve, jsUndefined(), ArgList { arguments.data(), arguments.size() }, "resolve is not a function"_s);
    return promise;
}

JSObject* JSPromise::promiseReject(JSGlobalObject* globalObject, JSObject* constructor, JSValue argument)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (constructor == globalObject->promiseConstructor()) [[likely]] {
        JSPromise* promise = JSPromise::create(vm, globalObject->promiseStructure());
        promise->reject(vm, argument);
        return promise;
    }

    auto [promise, resolve, reject] = newPromiseCapability(globalObject, constructor);
    RETURN_IF_EXCEPTION(scope, { });

    auto arguments = WTF::toArray<EncodedJSValue>({
        JSValue::encode(argument),
    });
    scope.release();
    call(globalObject, reject, jsUndefined(), ArgList { arguments.data(), arguments.size() }, "reject is not a function"_s);
    return promise;
}

} // namespace JSC
