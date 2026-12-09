/*
 * Copyright (C) 2008-2017 Apple Inc. All rights reserved.
 * Copyright (C) 2009 Google Inc. All Rights Reserved.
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

#include "config.h"
#include "Worker.h"
#include "ModuleHooks.h"

#include "InternalModuleRegistry.h"
#include "ErrorCode.h"
#include "ErrorEvent.h"
#include "Event.h"
#include "EventNames.h"
#include "StructuredSerializeOptions.h"
#include <JavaScriptCore/Completion.h>
#include <JavaScriptCore/IteratorOperations.h>
#include <JavaScriptCore/ScriptCallStack.h>
#include <wtf/TZoneMallocInlines.h>
#include <wtf/Scope.h>
#include "SerializedScriptValue.h"
#include "ScriptExecutionContext.h"
#include <JavaScriptCore/JSMap.h>
#include <JavaScriptCore/JSModuleLoader.h>
#include <JavaScriptCore/JSSourceCode.h>
#include "MessageEvent.h"
#include "GlobalEventScope.h"
#include "CloseEvent.h"
#include "JSDOMConvertObject.h"
#include "JSDOMConvertSequences.h"
#include "JSMessagePort.h"
#include "JSMessageChannel.h"
#include "JSWorker.h"
#include "MessagePortPipe.h"
#include "JSBroadcastChannel.h"
#include "JSStructuredSerializeOptions.h"
#include "BunClientData.h"

namespace WebCore {

WTF_MAKE_TZONE_ALLOCATED_IMPL(Worker);

Worker::Worker(ScriptExecutionContext& context, WorkerOptions&& options)
    : ActiveDOMObject(&context)
    , m_name(options.name)
    , m_contextProxy(WorkerMessagingProxy::create(*this, context, WTF::move(options)))
{
}

ExceptionOr<Ref<Worker>> Worker::create(ScriptExecutionContext& context, const String& urlInit, WorkerOptions&& options)
{
    ASSERT(context.isContextThread());

    String url = urlInit;
    if (url.startsWith("file://"_s)) {
        WTF::URL urlObject { url };
        if (!urlObject.isValid())
            return Exception { TypeError, makeString("Invalid file URL: \""_s, urlInit, '"') };
        url = urlObject.fileSystemPath();
    }

    auto worker = adoptRef(*new Worker(context, WTF::move(options)));
    worker->suspendIfNeeded();

    auto started = worker->m_contextProxy->startWorkerGlobalScope(url);
    if (started.hasException())
        return started.releaseException();
    return worker;
}

Ref<Worker> Worker::createWithoutScript(ScriptExecutionContext& context, String&& message)
{
    auto worker = adoptRef(*new Worker(context, {}));
    worker->suspendIfNeeded();
    worker->m_contextProxy->closeWithoutWorkerGlobalScope();
    queueTaskKeepingObjectAlive(worker.get(), TaskSource::DOMManipulation, [message = WTF::move(message)](Worker& worker) {
        ErrorEvent::Init init;
        init.message = message;
        init.cancelable = true;
        worker.EventTargetWithInlineData::dispatchEvent(ErrorEvent::create(eventNames().errorEvent, init, EventIsTrusted::Yes));
    });
    return worker;
}

Worker::~Worker()
{
    m_contextProxy->workerObjectDestroyed();
}

// As in WebCore and Node: a message for a worker that has terminated is serialized (transfer
// side effects still happen) and then dropped by the proxy; it is not an error.
ExceptionOr<void> Worker::postMessage(JSC::JSGlobalObject& state, JSC::JSValue messageValue, StructuredSerializeOptions&& options)
{
    Vector<RefPtr<MessagePort>> ports;
    auto serialized = SerializedScriptValue::create(state, messageValue, WTF::move(options.transfer), ports, SerializationForStorage::No, SerializationContext::WorkerPostMessage);
    if (serialized.hasException())
        return serialized.releaseException();

    auto disentangledPorts = MessagePort::disentanglePorts(WTF::move(ports));
    if (disentangledPorts.hasException())
        return disentangledPorts.releaseException();

    m_contextProxy->postMessageToWorkerGlobalScope(MessageWithMessagePorts { serialized.releaseReturnValue(), disentangledPorts.releaseReturnValue() });
    return {};
}

void Worker::terminate()
{
    m_wasTerminated = true;
    m_contextProxy->terminateWorkerGlobalScope();
}

void Worker::stop()
{
    terminate();
}

bool Worker::virtualHasPendingActivity() const
{
    return m_contextProxy->hasPendingActivity();
}

void Worker::setKeepAlive(bool keepAlive)
{
    m_contextProxy->setKeepAlive(keepAlive);
}

void Worker::dispatchEvent(Event& event)
{
    if (m_wasTerminated || !m_contextProxy->hasPendingActivity())
        return;
    EventTargetWithInlineData::dispatchEvent(event);
}

void Worker::dispatchCloseEvent(Event& event)
{
    EventTargetWithInlineData::dispatchEvent(event);
}

// ---- Worker-thread side: hooks the native thread object calls, and the script-facing functions that
//      run inside a worker (parentPort.postMessage, workerData, receiveMessageOnPort, ...).

// The proxy of the worker whose global scope runs on `bunVM`'s thread, or null on the main thread.
extern "C" WorkerMessagingProxy* WebWorker__getMessagingProxy(void* bunVM);

// The entry module just finished (or failed) its top-level evaluation. Flush the worker_threads
// hub's deferred cross-thread deliveries: node's bootstrap runs the synchronous CJS main before any
// port delivery, so a routed message must not observe "no listeners" while the entry that registers
// them is still loading. Runs on every post-evaluation path so a buffered postMessageToThread never
// leaves its sender's Atomics.waitAsync unresolved.
extern "C" void WebWorker__entrySettled(Zig::GlobalObject* globalObject)
{
    // parentPort starts delivering now (whatever the parent posted meanwhile is buffered in the pipe).
    globalObject->nodeWorkerEntryDidSettle();
    auto* hook = globalObject->nodeWorkerEntryEvaluatedHook();
    if (!hook)
        return;
    globalObject->setNodeWorkerEntryEvaluatedHook(nullptr);
    auto& vm = JSC::getVM(globalObject);
    // On failure paths (entry threw / TLA rejected) an exception may already be pending; the hook
    // can't observe it and shutdown reports it either way.
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    CLEAR_IF_EXCEPTION(scope);
    if (vm.hasPendingTerminationException())
        return;
    JSC::MarkedArgumentBuffer args;
    JSC::call(globalObject, hook, args, "entryEvaluated hook"_s);
    CLEAR_IF_EXCEPTION(scope);
}

extern "C" void WebWorker__workerThreadStarted(WorkerMessagingProxy* proxy)
{
    proxy->workerThreadStarted();
}

extern "C" void WebWorker__workerGlobalScopeStarted(WorkerMessagingProxy* proxy, Zig::GlobalObject* globalObject)
{
    WebWorker__entrySettled(globalObject);
    proxy->workerGlobalScopeStarted(*globalObject);
}

extern "C" void WebWorker__workerGlobalScopeDestroyed(WorkerMessagingProxy* proxy, int32_t exitCode, bool stoppedByParent)
{
    for (int fd : std::exchange(proxy->unmanagedFds, {}))
        Bun__closeTransferredDescriptor(fd, false);
    proxy->workerGlobalScopeDestroyed(exitCode, stoppedByParent);
}

extern "C" void WebWorker__parentContextWillDestroy(WorkerMessagingProxy* proxy)
{
    proxy->parentContextWillDestroy();
}

extern "C" void WebWorker__postOutOfMemoryError(WorkerMessagingProxy* proxy)
{
    proxy->postThreadErrorToWorkerObject(WorkerMessagingProxy::ThreadError::OutOfMemory);
}

extern "C" void WebWorker__postHeapSizeLimitError(WorkerMessagingProxy* proxy)
{
    proxy->postThreadErrorToWorkerObject(WorkerMessagingProxy::ThreadError::HeapSizeLimit);
}

extern "C" bool WebWorker__fetchesItsScript(WorkerMessagingProxy* proxy)
{
    return !proxy->options().webWorkerURL.isNull();
}

String webWorkerURLOfThread(Zig::GlobalObject* globalObject)
{
    auto* proxy = WebWorker__getMessagingProxy(globalObject->bunVM());
    return proxy ? proxy->options().webWorkerURL.isolatedCopy() : String();
}

extern "C" BunString Bun__scriptOfURL(JSC::JSGlobalObject*, const BunString* url, bool allowsBlobWithoutType);

String scriptOfURL(Zig::GlobalObject* globalObject, const String& url, bool allowsBlobWithoutType)
{
    BunString borrowed = Bun::toString(url);
    auto script = Bun::OwnedString::adopt(Bun__scriptOfURL(globalObject, &borrowed, allowsBlobWithoutType));
    if (script.isDead())
        return {};
    String text = script.transferToWTFString();
    return text.isNull() ? emptyString() : text;
}

extern "C" double WebWorker__stackSizeInMegabytes(WorkerMessagingProxy* proxy)
{
    return proxy->options().resourceLimits.stackSize;
}

extern "C" void WebWorker__postFailedToStartError(WorkerMessagingProxy* proxy)
{
    proxy->postThreadErrorToWorkerObject(WorkerMessagingProxy::ThreadError::FailedToStart);
}

extern "C" void WebWorker__postInitFailedError(WorkerMessagingProxy* proxy, Bun::OwnedString reason)
{
    proxy->postThreadErrorToWorkerObject(WorkerMessagingProxy::ThreadError::InitFailed, reason.transferToWTFString());
}

// An uncaught error inside the worker: dispatch 'error' on the worker's own global scope, then report
// it to the Worker object.
extern "C" void WebWorker__dispatchError(Zig::GlobalObject* globalObject, WorkerMessagingProxy* proxy, Bun::OwnedString message, JSC::EncodedJSValue errorValue)
{
    JSC::JSValue error = JSC::JSValue::decode(errorValue);
    String messageStr = message.transferToWTFString();
    ErrorEvent::Init init;
    init.message = messageStr;
    init.error = error;
    init.cancelable = false;
    init.bubbles = false;
    globalObject->globalEventScope->dispatchEvent(ErrorEvent::create(eventNames().errorEvent, init, EventIsTrusted::Yes));
    proxy->postErrorToWorkerObject(*globalObject, messageStr, error);
}

// Leaves no exception but a termination.
extern "C" bool WebWorker__reportErrorLikeNode(Zig::GlobalObject* globalObject, JSC::EncodedJSValue error)
{
    auto* reporter = globalObject->m_nodeWorkerErrorReporter.get();
    if (!reporter)
        return false;
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    MarkedArgumentBuffer args;
    args.append(JSValue::decode(error));
    JSC::call(globalObject, reporter, JSC::getCallData(reporter), jsUndefined(), args);
    if (!scope.exception())
        return true;
    (void)scope.tryClearException();
    return false;
}

JSC_DECLARE_HOST_FUNCTION(jsFunctionSetParentPort);
JSC_DECLARE_HOST_FUNCTION(jsFunctionSetNodeWorkerStdioPorts);

JSC_DEFINE_HOST_FUNCTION(jsReceiveMessageOnPort, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (callFrame->argumentCount() < 1) {
        throwTypeError(lexicalGlobalObject, scope, "receiveMessageOnPort needs 1 argument"_s);
        return {};
    }

    auto port = callFrame->argument(0);

    if (!port.isObject()) {
        return Bun::throwError(lexicalGlobalObject, scope, Bun::ErrorCode::ERR_INVALID_ARG_TYPE, "The \"port\" argument must be a MessagePort instance"_s);
    }

    if (auto* messagePort = toJSMessagePort(vm, *asObject(port))) {
        // node: `undefined` when the queue is empty, otherwise `{ message }` — built
        // here so a posted `undefined`/falsy value is distinguishable from "empty".
        bool hadMessage = false;
        JSValue message = messagePort->wrapped().tryTakeMessage(lexicalGlobalObject, hadMessage);
        RETURN_IF_EXCEPTION(scope, {});
        if (!hadMessage)
            return JSC::JSValue::encode(jsUndefined());
        auto* result = JSC::constructEmptyObject(lexicalGlobalObject, lexicalGlobalObject->objectPrototype(), 1);
        Bun::putDirectNamed(vm, result, "message"_s, message);
        return JSC::JSValue::encode(result);
    } else if (auto* channel = dynamicDowncast<JSBroadcastChannel>(port)) {
        auto serialized = channel->wrapped().takeMessage();
        if (!serialized)
            return JSC::JSValue::encode(jsUndefined());
        JSValue message = serialized->deserialize(*lexicalGlobalObject, lexicalGlobalObject, SerializationErrorMode::Throwing);
        RETURN_IF_EXCEPTION(scope, {});
        auto* result = JSC::constructEmptyObject(lexicalGlobalObject, lexicalGlobalObject->objectPrototype(), 1);
        Bun::putDirectNamed(vm, result, "message"_s, message);
        return JSC::JSValue::encode(result);
    }

    return Bun::throwError(lexicalGlobalObject, scope, Bun::ErrorCode::ERR_INVALID_ARG_TYPE, "The \"port\" argument must be a MessagePort instance"_s);
}

JSC_DEFINE_HOST_FUNCTION(jsMessagePortIsActive, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto port = callFrame->argument(0);
    if (auto* messagePort = dynamicDowncast<JSMessagePort>(port)) {
        auto& wrapped = messagePort->wrapped();
        bool active = (wrapped.isDetached() == false) && wrapped.pipe()->isOtherSideOpen(wrapped.side());
        return JSC::JSValue::encode(jsBoolean(active));
    }
    return JSC::JSValue::encode(jsBoolean(false));
}

// Primitives are a documented no-op for both.
JSC_DEFINE_HOST_FUNCTION(jsFunctionMarkAsUncloneable, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    if (auto* object = callFrame->argument(0).getObject())
        markAsUncloneable(lexicalGlobalObject->vm(), *object);
    return JSC::JSValue::encode(JSC::jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionMarkAsUntransferable, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    if (auto* object = callFrame->argument(0).getObject())
        markAsUntransferable(lexicalGlobalObject->vm(), *object);
    return JSC::JSValue::encode(JSC::jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionIsMarkedAsUntransferable, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto& vm = lexicalGlobalObject->vm();
    auto* object = callFrame->argument(0).getObject();
    return JSC::JSValue::encode(jsBoolean(object && !!object->getDirect(vm, builtinNames(vm).isUntransferablePrivateName())));
}

// Detaches the port and answers the one that takes its place, or undefined if it is closed.
JSC_DEFINE_HOST_FUNCTION(jsFunctionTransferMessagePort, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto* object = callFrame->argument(0).getObject();
    auto* port = object ? toJSMessagePort(lexicalGlobalObject->vm(), *object) : nullptr;
    if (!port || port->wrapped().isDetached() || port->wrapped().isClosing())
        return JSC::JSValue::encode(JSC::jsUndefined());
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    Ref transferred = MessagePort::entangle(*globalObject->currentScriptExecutionContext(), port->protectedWrapped()->disentangle());
    return JSC::JSValue::encode(toJS(globalObject, globalObject, transferred.get()));
}

// (port, receiver)
JSC_DEFINE_HOST_FUNCTION(jsFunctionMoveMessagePortToVMContext, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto* port = dynamicDowncast<JSMessagePort>(callFrame->argument(0));
    auto* receiver = callFrame->argument(1).getObject();
    if (port && receiver)
        port->wrapped().moveToVMContext(*lexicalGlobalObject, *port, *receiver);
    return JSC::JSValue::encode(JSC::jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionSetEntryEvaluatedHook, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callFrame))
{
    if (auto* hook = callFrame->argument(0).getObject())
        defaultGlobalObject(lexicalGlobalObject)->setNodeWorkerEntryEvaluatedHook(hook);
    return JSC::JSValue::encode(jsUndefined());
}

__attribute__((minsize)) JSValue createNodeWorkerThreadsBinding(Zig::GlobalObject* globalObject)
{
    VM& vm = globalObject->vm();

    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSValue workerData = jsNull();
    JSValue threadId = jsNumber(0);
    JSValue threadName = jsEmptyString(vm);
    JSMap* environmentData = nullptr;

    auto* proxy = WebWorker__getMessagingProxy(globalObject->bunVM());
    if (proxy) {
        auto& options = proxy->options();
        RefPtr<WebCore::SerializedScriptValue> serialized = WTF::move(options.workerDataAndEnvironmentData);
        // `workerDataAndEnvironmentData` is moved-from on the first call. If
        // this binding is created twice (lazy-init re-entry), `serialized` is
        // null and `->deserialize` would UB → garbage → SIGTRAP at the
        // uncheckedDowncast below (#53748 darwin). Guard both: skip the
        // deserialize on second call (workerData stays jsUndefined), and use a
        // checked cast so a non-Array deserialize result doesn't trap.
        if (serialized) {
            auto ports = MessagePort::entanglePorts(*globalObject->scriptExecutionContext(), WTF::move(options.dataMessagePorts));
            JSValue deserialized = serialized->deserialize(*globalObject, globalObject, WTF::move(ports));
            RETURN_IF_EXCEPTION(scope, {});
            // Should always be set to an Array of length 2 in the constructor in JSWorker.cpp
            if (auto* pair = dynamicDowncast<JSArray>(deserialized)) {
                ASSERT(pair->length() == 2);
                ASSERT(pair->canGetIndexQuickly(0u));
                ASSERT(pair->canGetIndexQuickly(1u));
                workerData = pair->getIndexQuickly(0);
                RETURN_IF_EXCEPTION(scope, {});
                auto environmentDataValue = pair->getIndexQuickly(1);
                // it might not be a Map if the parent had not set up environmentData yet
                environmentData = environmentDataValue ? dynamicDowncast<JSMap>(environmentDataValue) : nullptr;
                RETURN_IF_EXCEPTION(scope, {});
            } else {
                ASSERT_NOT_REACHED_WITH_MESSAGE("createNodeWorkerThreadsBinding: deserialized is not JSArray");
            }
        }

        // Main thread starts at 1
        threadId = jsNumber(proxy->workerContextIdentifier() - 1);
        // isolatedCopy: this JSString lives in the worker heap; it must own a
        // worker-local impl so its GC deref never races m_options.name's
        // (non-atomic) refcount on the parent thread.
        threadName = jsString(vm, options.name.isolatedCopy());
    }
    if (!environmentData) {
        environmentData = JSMap::create(vm, globalObject->mapStructure());
        RETURN_IF_EXCEPTION(scope, {});
    }
    ASSERT(environmentData);
    globalObject->setNodeWorkerEnvironmentData(environmentData);

    bool isNodeWorker = proxy && proxy->options().kind == WorkerOptions::Kind::Node;

    JSObject* array = constructEmptyArray(globalObject, nullptr, 17);
    RETURN_IF_EXCEPTION(scope, {});
    array->putDirectIndex(globalObject, 0, workerData);
    RETURN_IF_EXCEPTION(scope, {});
    array->putDirectIndex(globalObject, 1, threadId);
    RETURN_IF_EXCEPTION(scope, {});
    array->putDirectIndex(globalObject, 2, JSFunction::create(vm, globalObject, 1, "receiveMessageOnPort"_s, jsReceiveMessageOnPort, ImplementationVisibility::Public, NoIntrinsic));
    RETURN_IF_EXCEPTION(scope, {});
    array->putDirectIndex(globalObject, 3, environmentData);
    RETURN_IF_EXCEPTION(scope, {});
    array->putDirectIndex(globalObject, 4, threadName);
    RETURN_IF_EXCEPTION(scope, {});
    array->putDirectIndex(globalObject, 5, JSFunction::create(vm, globalObject, 1, "isMessagePortActive"_s, jsMessagePortIsActive, ImplementationVisibility::Public, NoIntrinsic));
    RETURN_IF_EXCEPTION(scope, {});
    array->putDirectIndex(globalObject, 6, JSFunction::create(vm, globalObject, 1, "markAsUntransferable"_s, jsFunctionMarkAsUntransferable, ImplementationVisibility::Public, NoIntrinsic));
    RETURN_IF_EXCEPTION(scope, {});
    array->putDirectIndex(globalObject, 7, JSFunction::create(vm, globalObject, 1, "isMarkedAsUntransferable"_s, jsFunctionIsMarkedAsUntransferable, ImplementationVisibility::Public, NoIntrinsic));
    RETURN_IF_EXCEPTION(scope, {});
    array->putDirectIndex(globalObject, 8, JSFunction::create(vm, globalObject, 1, "markAsUncloneable"_s, jsFunctionMarkAsUncloneable, ImplementationVisibility::Public, NoIntrinsic));
    RETURN_IF_EXCEPTION(scope, {});
    array->putDirectIndex(globalObject, 9, JSFunction::create(vm, globalObject, 1, "setEntryEvaluatedHook"_s, jsFunctionSetEntryEvaluatedHook, ImplementationVisibility::Public, NoIntrinsic));
    RETURN_IF_EXCEPTION(scope, {});
    array->putDirectIndex(globalObject, 10, jsBoolean(isNodeWorker));
    RETURN_IF_EXCEPTION(scope, {});
    array->putDirectIndex(globalObject, 11, JSFunction::create(vm, globalObject, 1, "setParentPort"_s, jsFunctionSetParentPort, ImplementationVisibility::Public, NoIntrinsic));
    RETURN_IF_EXCEPTION(scope, {});
    array->putDirectIndex(globalObject, 12, JSFunction::create(vm, globalObject, 1, "setStdioPorts"_s, jsFunctionSetNodeWorkerStdioPorts, ImplementationVisibility::Public, NoIntrinsic));
    RETURN_IF_EXCEPTION(scope, {});
    // The intrinsic constructors, so worker_threads keeps working when user code
    // replaces globalThis.MessagePort etc. before the module loads (#40268).
    array->putDirectIndex(globalObject, 13, JSMessagePort::getConstructor(vm, globalObject));
    RETURN_IF_EXCEPTION(scope, {});
    array->putDirectIndex(globalObject, 14, JSMessageChannel::getConstructor(vm, globalObject));
    RETURN_IF_EXCEPTION(scope, {});
    array->putDirectIndex(globalObject, 15, JSBroadcastChannel::getConstructor(vm, globalObject));
    RETURN_IF_EXCEPTION(scope, {});
    array->putDirectIndex(globalObject, 16, JSWorker::getConstructor(vm, globalObject));
    RETURN_IF_EXCEPTION(scope, {});
    return array;
}

JSValue createNodeWorkerConstructor(Zig::GlobalObject* globalObject)
{
    return JSWorker::getConstructor(globalObject->vm(), globalObject);
}

// worker_threads (worker side): { stdin?, stdout, stderr } ports from the parent Worker.
// process.stdin/stdout/stderr are created over them on first access (BunProcess.cpp).
JSC_DEFINE_HOST_FUNCTION(jsFunctionSetNodeWorkerStdioPorts, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    if (auto* ports = callFrame->argument(0).getObject())
        defaultGlobalObject(lexicalGlobalObject)->setNodeWorkerStdioPorts(ports);
    return JSValue::encode(jsUndefined());
}

// A node:worker_threads worker loads node:worker_threads before preloads and the entry
// point (it rebinds process stdio and registers parentPort / the postMessageToThread
// port), as Node runs its worker bootstrap before user code. Throws like require() would.
extern "C" void Bun__Worker__loadNodeWorkerThreadsModule(Zig::GlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    BUN_LOAD_INTERNAL_MODULE(globalObject, NodeWorkerThreads, "native:Cpp:Worker.cpp:createNodeWorkerConstructor");
    RETURN_IF_EXCEPTION(scope, );
    if (!WebWorker__getMessagingProxy(globalObject->bunVM())->options().isModuleHooksThread) [[likely]]
        return;

    JSObject* exports = asObject(globalObject->internalModuleRegistry()->internalField(Bun::InternalModuleRegistry::NodeWorkerThreads).get());
    auto workerDataName = Identifier::fromString(vm, "workerData"_s);
    JSValue workerData = exports->get(globalObject, workerDataName);
    RETURN_IF_EXCEPTION(scope, );
    exports->putDirect(vm, workerDataName, jsNull());
    exports->putDirect(vm, Identifier::fromString(vm, "parentPort"_s), jsNull());
    exports->putDirect(vm, Identifier::fromString(vm, "isInternalThread"_s), jsBoolean(true));
    JSValue start = Bun::setUpModuleHooksThread(globalObject, workerData);
    RETURN_IF_EXCEPTION(scope, );
    globalObject->setNodeWorkerEntryEvaluatedHook(asObject(start));
}

extern "C" void WebWorker__configureNodeEntryPoint(void* bunVM, bool isBuiltin, const BunString* preloads, size_t preloadsLength);

// (isBuiltin, preloads, reportError)
JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(jsFunctionConfigureNodeWorker, __attribute__((minsize)), (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    Vector<String> preloads;
    forEachInIterable(globalObject, callFrame->argument(1), [&](VM& vm, JSGlobalObject* globalObject, JSValue value) {
        auto scope = DECLARE_THROW_SCOPE(vm);
        String preload = value.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, );
        preloads.append(WTF::move(preload));
    });
    RETURN_IF_EXCEPTION(scope, {});
    auto borrowed = WTF::map(preloads, [](auto& preload) { return Bun::toString(preload); });
    WebWorker__configureNodeEntryPoint(globalObject->bunVM(), callFrame->argument(0).isTrue(), borrowed.begin(), borrowed.size());
    globalObject->m_nodeWorkerErrorReporter.set(vm, globalObject, asObject(callFrame->argument(2)));
    return JSValue::encode(jsUndefined());
}

// (key, source, url): `source` is run as it is written.
JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(jsFunctionEvaluateModuleSource, __attribute__((minsize)), (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    String key = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    auto identifier = Identifier::fromString(vm, key);
    auto* loader = globalObject->moduleLoader();
    if (!callFrame->argument(1).isUndefined()) {
        String source = callFrame->argument(1).toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        String href = callFrame->argument(2).isString() ? callFrame->argument(2).toWTFString(globalObject) : String();
        RETURN_IF_EXCEPTION(scope, {});
        WTF::URL url = !href.isNull() ? WTF::URL(href) : key.startsWith("data:"_s) ? WTF::URL(key)
                                                                                   : WTF::URL::fileURLWithFileSystemPath(key);
        auto* code = JSSourceCode::create(vm, makeSource(source, SourceOrigin(url), SourceTaintedOrigin::Untainted, key, TextPosition(), SourceProviderSourceType::Module));
        loader->provideFetch(globalObject, identifier, ScriptFetchParameters::Type::JavaScript, code);
        RETURN_IF_EXCEPTION(scope, {});
    }
    RELEASE_AND_RETURN(scope, JSValue::encode(loader->requestImportModuleForKey(globalObject, identifier, Identifier(), nullptr, nullptr)));
}

// (source, url)
JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(jsFunctionEvaluateClassicScript, __attribute__((minsize)), (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    String source = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    String url = callFrame->argument(1).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    NakedPtr<JSC::Exception> exception;
    JSC::evaluate(globalObject, makeSource(source, SourceOrigin(WTF::URL(url)), SourceTaintedOrigin::Untainted, url), JSValue(), exception);
    RETURN_IF_EXCEPTION(scope, {});
    if (exception)
        throwException(globalObject, scope, exception.get());
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionScriptOfURL, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    String url = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    String script = scriptOfURL(defaultGlobalObject(globalObject), url, false);
    return JSValue::encode(script.isNull() ? jsUndefined() : jsString(vm, script));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionAddUnmanagedFd, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto* proxy = WebWorker__getMessagingProxy(defaultGlobalObject(globalObject)->bunVM());
    return JSValue::encode(jsBoolean(proxy->unmanagedFds.add(callFrame->argument(0).asInt32AsAnyInt()).isNewEntry));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionRemoveUnmanagedFd, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto* proxy = WebWorker__getMessagingProxy(defaultGlobalObject(globalObject)->bunVM());
    return JSValue::encode(jsBoolean(proxy->unmanagedFds.remove(callFrame->argument(0).asInt32AsAnyInt())));
}

extern "C" void WebWorker__forgetUnmanagedFd(WorkerMessagingProxy* proxy, int fd)
{
    if (!proxy->unmanagedFds.isEmpty() && fd >= 0)
        proxy->unmanagedFds.remove(fd);
}

JSValue createNodeWorkerBootstrapBinding(Zig::GlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    auto* binding = constructEmptyObject(globalObject, globalObject->objectPrototype(), 6);
    auto add = [&](ASCIILiteral name, unsigned length, NativeFunction function) {
        binding->putDirect(vm, Identifier::fromString(vm, name), JSFunction::create(vm, globalObject, length, name, function, ImplementationVisibility::Private));
    };
    add("configure"_s, 3, jsFunctionConfigureNodeWorker);
    add("evaluateModule"_s, 2, jsFunctionEvaluateModuleSource);
    add("evaluateScript"_s, 2, jsFunctionEvaluateClassicScript);
    add("scriptOfURL"_s, 1, jsFunctionScriptOfURL);
    add("addUnmanagedFd"_s, 1, jsFunctionAddUnmanagedFd);
    add("removeUnmanagedFd"_s, 1, jsFunctionRemoveUnmanagedFd);
    return binding;
}

// worker_threads (worker side): register the transferred port as this thread's parentPort.
JSC_DEFINE_HOST_FUNCTION(jsFunctionSetParentPort, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto* port = dynamicDowncast<JSMessagePort>(callFrame->argument(0));
    if (!port)
        return JSValue::encode(jsUndefined());
    globalObject->setNodeParentPort(&port->wrapped());
    return JSValue::encode(jsUndefined());
}

// Converted before the message is serialized, so an invalid transfer list throws without detaching anything.
Vector<JSC::Strong<JSC::JSObject>> convertTransferOrOptions(JSGlobalObject& globalObject, JSValue value)
{
    auto& vm = JSC::getVM(&globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (value.isUndefinedOrNull())
        return {};
    if (auto* object = value.getObject()) {
        JSValue method = iteratorMethod(&globalObject, object);
        RETURN_IF_EXCEPTION(scope, {});
        if (!method.isUndefined())
            RELEASE_AND_RETURN(scope, Converter<IDLSequence<IDLObject>>::convert(globalObject, object, method));
    }
    auto options = convertDictionary<StructuredSerializeOptions>(globalObject, value);
    RETURN_IF_EXCEPTION(scope, {});
    return WTF::move(options.transfer);
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionPostMessage,
    (JSC::JSGlobalObject * leixcalGlobalObject, JSC::CallFrame* callFrame))
{
    JSC::VM& vm = leixcalGlobalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    Zig::GlobalObject* globalObject = dynamicDowncast<Zig::GlobalObject>(leixcalGlobalObject);
    if (!globalObject) [[unlikely]]
        return JSValue::encode(jsUndefined());

    auto* proxy = WebWorker__getMessagingProxy(globalObject->bunVM());
    if (!proxy)
        return JSValue::encode(jsUndefined());

    JSC::JSValue value = callFrame->argument(0);
    auto transferList = convertTransferOrOptions(*globalObject, callFrame->argument(1));
    RETURN_IF_EXCEPTION(scope, {});

    Vector<RefPtr<MessagePort>> ports;
    ExceptionOr<Ref<SerializedScriptValue>> serialized = SerializedScriptValue::create(*globalObject, value, WTF::move(transferList), ports, SerializationForStorage::No, SerializationContext::WorkerPostMessage);
    RETURN_IF_EXCEPTION(scope, {});
    if (serialized.hasException()) {
        WebCore::propagateException(*globalObject, scope, serialized.releaseException());
        RELEASE_AND_RETURN(scope, {});
    }
    RETURN_IF_EXCEPTION(scope, {});

    ExceptionOr<Vector<TransferredMessagePort>> disentangledPorts = MessagePort::disentanglePorts(WTF::move(ports));
    if (disentangledPorts.hasException()) {
        WebCore::propagateException(*globalObject, scope, disentangledPorts.releaseException());
        RELEASE_AND_RETURN(scope, {});
    }
    RETURN_IF_EXCEPTION(scope, {});

    proxy->postMessageToWorkerObject(MessageWithMessagePorts { serialized.releaseReturnValue(), disentangledPorts.releaseReturnValue() });

    return JSValue::encode(jsUndefined());
}

} // namespace WebCore
