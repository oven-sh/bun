#include "root.h"

#include "AsyncStackTrace.h"

#include "BunClientData.h"
#include "ErrorStackFrame.h"

#include <JavaScriptCore/CodeBlock.h>
#include <JavaScriptCore/ErrorInstance.h>
#include <JavaScriptCore/FunctionCodeBlock.h>
#include <JavaScriptCore/FunctionExecutable.h>
#include <JavaScriptCore/InternalFieldTuple.h>
#include <JavaScriptCore/Interpreter.h>
#include <JavaScriptCore/JSAsyncFunctionGenerator.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSPromiseReaction.h>
#if ENABLE(WEBASSEMBLY)
#include <JavaScriptCore/JSWebAssemblyStreamingContext.h>
#endif
#include <JavaScriptCore/Options.h>
#include <JavaScriptCore/StackFrame.h>
#include <JavaScriptCore/UnlinkedCodeBlock.h>
#include <wtf/SmallSet.h>

using namespace JSC;

// A finally() reaction has no cell: its context is a record, and the record's promise() is the promise finally() returned.
// A WebAssembly streaming reaction has none either: its context holds the promise compileStreaming() returned.
static JSC::JSPromise* promiseInReactionContext(JSC::JSValue context)
{
    if (!context || !context.isCell())
        return nullptr;
    if (auto* record = dynamicDowncast<JSC::JSSlimPromiseReaction>(context.asCell())) {
        JSC::JSValue promise = record->promise();
        return promise && promise.isCell() ? dynamicDowncast<JSC::JSPromise>(promise.asCell()) : nullptr;
    }
#if ENABLE(WEBASSEMBLY)
    if (auto* streaming = dynamicDowncast<JSC::JSWebAssemblyStreamingContext>(context.asCell()))
        return streaming->promise();
#endif
    return nullptr;
}

// collectAsyncStackFramesFromPromise for a process with compiled code: what awaits a promise is a JSAsyncFunctionGenerator or a suspended compiled async function, and the engine answers for both.
static NEVER_INLINE void collectAsyncStackFramesFromPromiseWithCompiledCode(JSC::VM& vm, JSC::JSCell* owner, JSC::JSPromise* promise, WTF::Vector<JSC::StackFrame>& results, size_t maxStackSize)
{
    JSC::AssertNoGC assertNoGC;

    auto dynamicCastValue = []<typename T>(JSC::JSValue v, T** out) -> bool {
        if (!v || !v.isCell())
            return false;
        *out = dynamicDowncast<T>(v.asCell());
        return *out != nullptr;
    };

    auto unwrapAsyncFunctionFromContext = [&](JSC::JSValue context) -> JSC::JSCell* {
        JSC::InternalFieldTuple* tuple = nullptr;
        if (dynamicCastValue(context, &tuple))
            context = tuple->getInternalField(0);
        return JSC::Interpreter::asyncFunctionIn(context);
    };

    auto getAwaitingAsyncFunction = [&](JSC::JSPromise* p) -> JSC::JSCell* {
        for (unsigned hops = 0; p && hops < 32; hops++) {
            if (p->status() != JSC::JSPromise::Status::Pending)
                return nullptr;
            switch (p->inlineReactionKind()) {
            case JSC::JSPromise::InlineReactionKind::InternalMicrotask: {
                if (auto* asyncFunction = unwrapAsyncFunctionFromContext(p->inlineReactionContext()))
                    return asyncFunction;
                if (auto* next = JSC::JSPromise::asyncStackTracePromiseForReactionCell(p->payloadCell())) {
                    p = next;
                    continue;
                }
                if (auto* next = promiseInReactionContext(p->inlineReactionContext())) {
                    p = next;
                    continue;
                }
                return nullptr;
            }
            case JSC::JSPromise::InlineReactionKind::FulfillHandler:
            case JSC::JSPromise::InlineReactionKind::RejectHandler: {
                p = p->inlineHandlerResultPromise();
                continue;
            }
            case JSC::JSPromise::InlineReactionKind::None:
                break;
            }
            auto* reaction = dynamicDowncast<JSC::JSPromiseReaction>(p->payloadCell());
            if (!reaction)
                return nullptr;
            JSC::JSValue context = JSC::JSPromiseReaction::tryGetContext(reaction);
            if (auto* asyncFunction = unwrapAsyncFunctionFromContext(context))
                return asyncFunction;
            JSC::JSValue settled = reaction->promise();
            p = settled && settled.isCell() ? JSC::JSPromise::asyncStackTracePromiseForReactionCell(settled.asCell()) : nullptr;
            if (!p)
                p = promiseInReactionContext(context);
            if (!p)
                return nullptr;
        }
        return nullptr;
    };

    WTF::SmallSet<JSC::JSCell*> visited;
    JSC::JSCell* asyncFunction = getAwaitingAsyncFunction(promise);
    while (asyncFunction && results.size() < maxStackSize && visited.add(asyncFunction).isNewEntry) {
        JSC::Interpreter::appendAsyncStackFrame(vm, owner, results, asyncFunction);
        asyncFunction = JSC::Interpreter::appendDirectAsyncCallers(vm, owner, results, asyncFunction, maxStackSize);
        if (!asyncFunction)
            break;
        JSC::JSPromise* returnPromise = JSC::Interpreter::asyncFunctionPromise(asyncFunction);
        if (!returnPromise)
            break;
        asyncFunction = getAwaitingAsyncFunction(returnPromise);
    }
    if (results.size() > maxStackSize)
        results.shrink(maxStackSize);
}

// Walk a promise's reaction chain to find the async generators awaiting it,
// and collect them as async StackFrames. Used when an error is created from
// native code at the top of the event loop (e.g. run_from_js_thread in node_fs.rs)
// where there's no JS call stack, but the promise being rejected has an await
// chain that tells us where the user's code is.
//
// It follows await, then()/catch()/finally(), `return promise`, Promise.race,
// Promise.all/allSettled/any and WebAssembly streaming. A combinator adds no frame of
// its own. It stops at a Promise subclass, at an element that a combinator takes on its
// slow path, and at a thenable that passes its resolving functions to then(). It ends
// where what awaits is not an async function: a module at its top level, an async generator.
static void collectAsyncStackFramesFromPromise(JSC::VM& vm, JSC::JSCell* owner, JSC::JSPromise* promise, WTF::Vector<JSC::StackFrame>& results, size_t maxStackSize)
{
    if (!JSC::Options::useAsyncStackTrace() || !promise)
        return;

    if (vm.hasCompiledCode()) [[unlikely]] {
        collectAsyncStackFramesFromPromiseWithCompiledCode(vm, owner, promise, results, maxStackSize);
        return;
    }

    JSC::AssertNoGC assertNoGC;

    auto dynamicCastValue = []<typename T>(JSC::JSValue v, T** out) -> bool {
        if (!v || !v.isCell())
            return false;
        *out = dynamicDowncast<T>(v.asCell());
        return *out != nullptr;
    };

    auto unwrapGeneratorFromContext = [&](JSC::JSValue context) -> JSC::JSAsyncFunctionGenerator* {
        JSC::InternalFieldTuple* tuple = nullptr;
        if (dynamicCastValue(context, &tuple))
            context = tuple->getInternalField(0);
        JSC::JSAsyncFunctionGenerator* generator = nullptr;
        dynamicCastValue(context, &generator);
        return generator;
    };

    // Walk reaction->context → generator. If context is not a generator (e.g.
    // thenable-chain from `return promise` without await inside an async
    // function), follow reaction->promise() to the next promise in the chain.
    // Cap hops to avoid pathological chains.
    //
    // The pending reaction can be stored two ways:
    //  - Inline in the JSPromise itself (the common single-await / single-then
    //    fast path). InternalMicrotask carries the await generator context in
    //    m_slot; FulfillHandler/RejectHandler carry the result promise in
    //    payloadCell() and the handler in m_slot.
    //  - As a heap-allocated JSPromiseReaction list once a second handler is
    //    attached, headed at payloadCell().
    auto getAwaitingGenerator = [&](JSC::JSPromise* p) -> JSC::JSAsyncFunctionGenerator* {
        for (unsigned hops = 0; p && hops < 32; hops++) {
            if (p->status() != JSC::JSPromise::Status::Pending)
                return nullptr;
            switch (p->inlineReactionKind()) {
            case JSC::JSPromise::InlineReactionKind::InternalMicrotask: {
                if (auto* generator = unwrapGeneratorFromContext(p->inlineReactionContext()))
                    return generator;
                // No generator in the context. For the resolve-with-promise fast
                // path (`return promise` without await inside an async function),
                // the reaction's cell payload is the outer promise being resolved —
                // follow it to the next promise in the chain.
                if (auto* next = dynamicDowncast<JSC::JSPromise>(p->payloadCell())) {
                    p = next;
                    continue;
                }
                // An element of Promise.all/allSettled/any has the context of the combinator there, which holds the promise that the combinator returned.
                if (auto* next = JSC::JSPromise::asyncStackTracePromiseForReactionCell(p->payloadCell())) {
                    p = next;
                    continue;
                }
                if (auto* next = promiseInReactionContext(p->inlineReactionContext())) {
                    p = next;
                    continue;
                }
                return nullptr;
            }
            case JSC::JSPromise::InlineReactionKind::FulfillHandler:
            case JSC::JSPromise::InlineReactionKind::RejectHandler: {
                p = p->inlineHandlerResultPromise();
                continue;
            }
            case JSC::JSPromise::InlineReactionKind::None:
                break;
            }
            auto* reaction = dynamicDowncast<JSC::JSPromiseReaction>(p->payloadCell());
            if (!reaction)
                return nullptr;
            JSC::JSValue context = JSC::JSPromiseReaction::tryGetContext(reaction);
            if (auto* generator = unwrapGeneratorFromContext(context))
                return generator;
            // No generator in context — follow the thenable chain to the
            // promise this reaction resolves/rejects.
            JSC::JSValue settled = reaction->promise();
            if (!dynamicCastValue(settled, &p)) {
                p = settled && settled.isCell() ? JSC::JSPromise::asyncStackTracePromiseForReactionCell(settled.asCell()) : nullptr;
                if (!p)
                    p = promiseInReactionContext(context);
                if (!p)
                    return nullptr;
            }
        }
        return nullptr;
    };

    auto appendFrame = [&](JSC::JSAsyncFunctionGenerator* generator) {
        JSC::JSFunction* asyncFunction = nullptr;
        if (!dynamicCastValue(generator->next(), &asyncFunction))
            return;
        if (asyncFunction->isHostOrPrivateBuiltinFunction())
            return;
        JSC::FunctionExecutable* executable = asyncFunction->jsExecutable();
        if (!executable)
            return;
        if (JSC::CodeBlock* codeBlock = executable->codeBlockForCall()) {
            JSC::BytecodeIndex bytecodeIndex = Bun::bytecodeIndexOfSuspension(codeBlock, generator->internalField(JSC::JSAsyncFunctionGenerator::Field::State).get());
            results.append(JSC::StackFrame(vm, owner, asyncFunction, codeBlock, bytecodeIndex, /* isAsyncFrame */ true));
        } else {
            results.append(JSC::StackFrame(vm, owner, asyncFunction, /* isAsyncFrame */ true));
        }
    };

    WTF::SmallSet<JSC::JSCell*> visited;
    JSC::JSAsyncFunctionGenerator* gen = getAwaitingGenerator(promise);
    while (gen && results.size() < maxStackSize && visited.add(gen).isNewEntry) {
        appendFrame(gen);
        JSC::JSPromise* returnPromise = nullptr;
        if (!dynamicCastValue(gen->context(), &returnPromise))
            break;
        gen = getAwaitingGenerator(returnPromise);
    }
}

static bool setAsyncStackFrames(JSC::JSGlobalObject* globalObject, JSC::ErrorInstance* instance, JSC::JSPromise* promise)
{
    auto& vm = JSC::getVM(globalObject);
    size_t limit = globalObject->stackTraceLimit().value_or(10);
    if (!limit)
        return false;

    WTF::Vector<JSC::StackFrame> frames;
    collectAsyncStackFramesFromPromise(vm, instance, promise, frames, limit);
    if (frames.isEmpty())
        return false;

    instance->setStackFrames(vm, WTF::move(frames));
    return true;
}

JSC::BytecodeIndex Bun::bytecodeIndexOfSuspension(JSC::CodeBlock* codeBlock, JSC::JSValue stateValue)
{
    if (!stateValue.isInt32())
        return JSC::BytecodeIndex(0);
    int32_t state = stateValue.asInt32();
    size_t numberOfJumpTables = codeBlock->numberOfUnlinkedSwitchJumpTables();
    if (state <= 0 || !numberOfJumpTables)
        return JSC::BytecodeIndex(0);
    return JSC::BytecodeIndex(codeBlock->unlinkedSwitchJumpTable(numberOfJumpTables - 1).offsetForValue(state));
}

extern "C" void Bun__attachAsyncStackFromPromise(JSC::JSGlobalObject* globalObject, JSC::EncodedJSValue errorValue, JSC::JSPromise* promise)
{
    auto* instance = dynamicDowncast<JSC::ErrorInstance>(JSC::JSValue::decode(errorValue));
    if (!instance || !promise)
        return;

    // Don't overwrite an existing stack trace. User-provided errors (e.g. via
    // StreamError.JSValue or Body.ValueError.JSValue) may already have a
    // meaningful synchronous stack from where they were created. Also skip if
    // .stack was already accessed — setStackFrames after materialization
    // would desync m_stackTrace from the cached property.
    if (instance->hasMaterializedErrorInfo())
        return;
    if (auto* existing = instance->stackTrace(); existing && existing->containsIf([](auto& frame) { return frame.hasLineAndColumnInfo() || frame.isWasmFrame(); }))
        return;

    setAsyncStackFrames(globalObject, instance, promise);
}

extern "C" bool Bun__preferAsyncStackFromPromise(JSC::JSGlobalObject* globalObject, JSC::EncodedJSValue errorValue, JSC::JSPromise* promise)
{
    auto* instance = dynamicDowncast<JSC::ErrorInstance>(JSC::JSValue::decode(errorValue));
    return instance && !instance->hasMaterializedErrorInfo() && setAsyncStackFrames(globalObject, instance, promise);
}
