/*
 * Copyright (C) 2008 Apple Inc. All Rights Reserved.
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
 *
 */

#include "config.h"
#include "MessagePort.h"
#include "NodeAsyncHooks.h"
#include <wtf/Scope.h>
#include <wtf/SetForScope.h>
#include <JavaScriptCore/JSArrayBuffer.h>

#include "EventNames.h"
#include "GlobalEventScope.h"
#include "JSDOMExceptionHandling.h"
#include "JSMessagePort.h"
#include "MessageEvent.h"
#include "MessagePortPipe.h"
#include "MessageWithMessagePorts.h"
#include "StructuredSerializeOptions.h"
#include "WebCoreOpaqueRoot.h"
#include <wtf/TZoneMallocInlines.h>

extern "C" void Bun__Process__emitWarning(Zig::GlobalObject*, JSC::EncodedJSValue warning, JSC::EncodedJSValue type, JSC::EncodedJSValue code, JSC::EncodedJSValue ctor);

namespace WebCore {

WTF_MAKE_TZONE_ALLOCATED_IMPL(MessagePort);

Ref<MessagePort> MessagePort::create(ScriptExecutionContext& context, Ref<MessagePortPipe>&& pipe, uint8_t side)
{
    auto messagePort = adoptRef(*new MessagePort(context, WTF::move(pipe), side));
    messagePort->suspendIfNeeded();
    return messagePort;
}

MessagePort::MessagePort(ScriptExecutionContext& context, Ref<MessagePortPipe>&& pipe, uint8_t side)
    : ActiveDOMObject(&context)
    , m_pipe(WTF::move(pipe))
    , m_side(side)
{
    // The WeakPtrFactory must be initialized on the owning thread.
    EventTarget::initializeWeakPtrFactory();
    // Any port with a 'message' listener refs the event loop (matching node: a
    // listening port keeps its thread alive until closed or unref'd); otherwise a
    // buffered message could be lost if its listener is added late.
    onDidChangeListener = &MessagePort::onDidChangeListenerImpl;
}

MessagePort::~MessagePort()
{
    if (!m_isDetached)
        m_pipe->close(m_side, MessagePortPipe::CloseKind::Collected);
}

ExceptionOr<void> MessagePort::postMessage(JSC::JSGlobalObject& state, JSC::JSValue messageValue, StructuredSerializeOptions&& options)
{
    // Own a function-level scope: SerializedScriptValue::create() below leaves a
    // simulated throw on asan/debug that must be consumed before any nested scope.
    auto& vm = state.vm();
    auto warnScope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    // Reject a bad port in the transfer list before serialization, so the post
    // aborts before any ArrayBuffer in the list is detached (transfer is atomic).
    // Node checks each entry in order: source port first, then detached.
    for (auto& transferable : options.transfer) {
        JSObject* obj = transferable.get();
        if (auto* jsPort = toJSMessagePort(vm, *obj)) {
            if (&jsPort->wrapped() == this)
                return Exception { DataCloneError, "Transfer list contains source port"_s };
            if (jsPort->wrapped().isDetached() || jsPort->wrapped().isClosing())
                return Exception { DataCloneError, "MessagePort in transfer list is already detached"_s };
        } else if (!obj->inherits<JSC::JSArrayBuffer>() && !isJSTransferable(state, *obj)) {
            return Exception { DataCloneError, "Found invalid value in transferList."_s };
        }
    }

    Vector<RefPtr<MessagePort>> ports;
    auto messageData = SerializedScriptValue::create(state, messageValue, WTF::move(options.transfer), ports, SerializationForStorage::No, SerializationContext::WorkerPostMessage);
    if (messageData.hasException()) {
        // Satisfy the exception-check verifier for create()'s simulated throw
        // WITHOUT clearing the pending exception (propagateException needs it).
        (void)warnScope.exception();
        return messageData.releaseException();
    }
    RETURN_IF_EXCEPTION(warnScope, {});

    // create() already detached the buffers, so (as in node) a message dropped below still consumes the listed ports.
    Vector<TransferredMessagePort> transferredPorts;
    bool targetsEntangledPeer = false;
    if (!ports.isEmpty()) {
        // Posting a port's own entangled peer targets the message at itself.
        // (The source port itself was rejected before serialization above.)
        for (auto& port : ports) {
            if (port->pipe() == m_pipe.ptr()) {
                targetsEntangledPeer = true;
                break;
            }
        }
        auto disentangled = MessagePort::disentanglePorts(WTF::move(ports));
        if (disentangled.hasException())
            return disentangled.releaseException();
        transferredPorts = disentangled.releaseReturnValue();
    }

    if (!isEntangled())
        return {};

    if (targetsEntangledPeer) {
        // Node warns and loses the channel instead of throwing; close() stops the dead channel from reffing the loop.
        Bun__Process__emitWarning(defaultGlobalObject(&state),
            JSC::JSValue::encode(JSC::jsString(vm, String("The target port was posted to itself, and the communication channel was lost"_s))),
            JSC::JSValue::encode(JSC::jsString(vm, String("Warning"_s))),
            JSC::JSValue::encode(JSC::jsUndefined()),
            JSC::JSValue::encode(JSC::jsUndefined()));
        CLEAR_IF_EXCEPTION(warnScope);
        close();
        RETURN_IF_EXCEPTION(warnScope, Exception { ExistingExceptionError });
        return {};
    }

    m_pipe->send(m_side, MessageWithMessagePorts { messageData.releaseReturnValue(), WTF::move(transferredPorts) });
    return {};
}

void MessagePort::entrySettled()
{
    if (!std::exchange(m_startDeferredUntilEntrySettled, false))
        return;
    start();
}

void MessagePort::start()
{
    if (m_started || !isEntangled())
        return;
    // A node worker's parentPort delivers nothing until the entry module has evaluated; keep the
    // request and let entrySettled() perform it. Messages stay buffered in the pipe meanwhile.
    if (auto* context = scriptExecutionContext()) {
        if (auto* jsGlobal = context->globalObject()) {
            auto* globalObject = defaultGlobalObject(jsGlobal);
            if (globalObject->nodeParentPort() == this && !globalObject->nodeWorkerEntrySettled()) {
                m_startDeferredUntilEntrySettled = true;
                return;
            }
        }
    }
    m_started = true;

    auto* context = scriptExecutionContext();
    ASSERT(context);
    // From the pipe's point of view "attached" means "ready to have drains
    // scheduled on my behalf" — that is exactly what start() promises.
    m_pipe->attach(m_side, *context, ThreadSafeWeakPtr<MessagePort> { *this });
}

void MessagePort::flushQueuedMessagesBeforeClose()
{
    auto* context = scriptExecutionContext();
    if (!context || !context->globalObject())
        return;
    auto* globalObject = defaultGlobalObject(context->globalObject());
    // Only deliver while JS can run; otherwise the queue is left for
    // m_pipe->close() to drop (it unwinds nested port chains iteratively).
    if (Zig::GlobalObject::scriptExecutionStatus(globalObject, globalObject) != ScriptExecutionStatus::Running)
        return;

    // Cap iterations (whatever was queued, at least 1000) so a 'message' handler
    // re-injecting into this closing port (via its entangled peer) can't starve the loop.
    size_t limit = std::max<size_t>(MessagePortPipe::queuedCount(m_pipe->state(m_side)), 1000);
    for (size_t i = 0; i < limit; ++i) {
        // A handler (or a microtask it queued) may have transferred this port; the
        // remaining inbox now belongs to the new owner. drainAndDispatch()'s
        // per-iteration ctxId/port re-check guards the same case.
        if (m_isDetached)
            break;
        auto message = m_pipe->takeOne(m_side);
        if (!message)
            break;
        dispatchOneMessage(*context, WTF::move(*message));
        if (globalObject->drainMicrotasks())
            break; // termination pending
    }
}

void MessagePort::close()
{
    if (m_isDetached || m_isClosing)
        return;
    m_isClosing = true;

    // Only an in-flight drain finishes: node keeps delivering the rest of the batch
    // when a 'message' handler calls close(), but drops everything still queued when
    // close() runs outside a dispatch. Reentrant close() is short-circuited by
    // m_isClosing; later sends are rejected by the pipe's Closed check.
    if (m_isDispatching)
        flushQueuedMessagesBeforeClose();

    m_isDetached = true;

    m_hadRefWhenClosed = jsHasRef();
    jsUnref();

    // m_pipe is held for the port's whole lifetime (the GC thread reads
    // it in hasPendingActivity()); marking our side Closed is sufficient.
    // Last, so that the peer hears 'close' after this port.
    auto closePipe = makeScopeExit([&] {
        m_pipe->close(m_side, MessagePortPipe::CloseKind::Explicit);
    });

    // Defer 'close' to a task (node fires it at uv close-callback timing, i.e.
    // after sync code and microtasks), so a listener added after close() still
    // observes it and close(cb) interleaves with other listeners.
    if (isContextStopped()) {
        removeAllEventListeners();
        return;
    }
    queueTaskKeepingObjectAlive(*this, TaskSource::PostedMessageQueue, [](MessagePort& port) {
        port.dispatchCloseEvent();
        port.removeAllEventListeners();
    });
}

void MessagePort::dispatchCloseEvent()
{
    if (m_closeEventDispatched)
        return;
    m_closeEventDispatched = true;
    m_hadRefWhenClosed = false;
    auto* context = scriptExecutionContext();
    if (!context || !context->globalObject())
        return;
    auto* globalObject = defaultGlobalObject(context->globalObject());
    // Bypass the m_isDetached guard in MessagePort::dispatchEvent — the deferred
    // close task runs after m_isDetached is set.
    if (Zig::GlobalObject::scriptExecutionStatus(globalObject, globalObject) == ScriptExecutionStatus::Running)
        EventTarget::dispatchEvent(Event::create(eventNames().closeEvent, Event::CanBubble::No, Event::IsCancelable::No));
    emitAsyncHooksEvent(*globalObject, Bun::AsyncHooksEvent::MessagePortDestroy);
}

JSValue MessagePort::emitAsyncHooksEvent(Zig::GlobalObject& globalObject, Bun::AsyncHooksEvent event)
{
    if (!globalObject.diagnosticsHook(Bun::DiagnosticsHook::AsyncHooks) || globalObject.vm().hasCompiledCode()) [[likely]]
        return {};
    return Bun::emitAsyncHooksEventSlow(&globalObject, event, toJS(&globalObject, &globalObject, *this));
}

void MessagePort::peerClosed()
{
    if (m_isDetached)
        return;
    auto* context = scriptExecutionContext();
    if (!context || !context->globalObject())
        return;
    Ref protectedThis { *this };
    // Deliver whatever the peer sent before it closed, then fire 'close'. Node orders
    // them that way, and registerCloseContext()'s retroactive notify can land before any
    // drain is scheduled -- e.g. on('close') registered before on('message').
    if (m_started && hasMessageEventListener())
        flushQueuedMessagesBeforeClose();
    // Fire 'close' (guarded against a double dispatch) and release this side's loop refs
    // so the loop can idle, matching node.
    jsUnref();
    dispatchCloseEvent();
    jsUnref();
}

TransferredMessagePort MessagePort::disentangle()
{
    ASSERT(isEntangled());

    removeAllEventListeners();
    m_hasMessageEventListener = false;

    // This object is inert from here: the receiving side gets a fresh MessagePort. The caller holds a RefPtr.
    jsUnref();

    // Hand the pipe endpoint to its next owner. Messages that arrive while
    // in transit buffer in the pipe; the receiving context's entangle()
    // re-attaches and flushes them. We keep our own ref to the pipe so the
    // GC thread can always dereference it — our side is detached, so all
    // further operations on it are no-ops.
    m_pipe->detach(m_side);
    m_isDetached = true;
    m_started = false;

    // We can't receive any messages or generate any events after this, so remove ourselves from the list of active ports.
    if (auto* context = scriptExecutionContext()) {
        if (context->globalObject())
            emitAsyncHooksEvent(*defaultGlobalObject(context->globalObject()), Bun::AsyncHooksEvent::MessagePortDestroy);
        context->willDestroyActiveDOMObject(*this);
        context->willDestroyDestructionObserver(*this);
    }
    observeContext(nullptr);

    return TransferredMessagePort { m_pipe.copyRef(), m_side };
}

Ref<MessagePort> MessagePort::entangle(ScriptExecutionContext& context, TransferredMessagePort&& transferred)
{
    ASSERT(transferred.pipe);
    auto port = MessagePort::create(context, transferred.pipe.releaseNonNull(), transferred.side);
    return port;
}

void MessagePort::dispatchOneMessage(ScriptExecutionContext& context, MessageWithMessagePorts&& message)
{
    if (m_isDetached || !context.globalObject())
        return;

    SetForScope dispatching { m_isDispatching, true };

    auto* globalObject = defaultGlobalObject(context.globalObject());
    Ref vm = globalObject->vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);

    if (Zig::GlobalObject::scriptExecutionStatus(globalObject, globalObject) != ScriptExecutionStatus::Running)
        return;

    auto ports = MessagePort::entanglePorts(context, WTF::move(message.transferredPorts));
    if (scope.exception()) [[unlikely]] {
        RELEASE_ASSERT(vm->hasPendingTerminationException());
        return;
    }

    if (m_isInVMContext) [[unlikely]] {
        dispatchInVMContext(*globalObject, message.message.releaseNonNull(), WTF::move(ports));
        if (auto* exception = scope.exception(); exception && scope.tryClearException())
            reportException(globalObject, exception);
        return;
    }

    // https://html.spec.whatwg.org/multipage/web-messaging.html#message-port-post-message-steps (7.3): if
    // deserializing throws, catch it and fire messageerror instead.
    auto event = MessageEvent::create(*context.jsGlobalObject(), message.message.releaseNonNull(), {}, {}, {}, WTF::move(ports));
    if (scope.exception()) [[unlikely]] {
        if (vm->hasPendingTerminationException())
            return;
        JSValue error = scope.exception()->value();
        scope.clearException();
        auto errorEvent = MessageEvent::create(eventNames().messageerrorEvent, MessageEvent::Init { {}, error }, MessageEvent::IsTrusted::Yes);
        errorEvent->setNodeValue(error);
        dispatchEvent(errorEvent);
        errorEvent->setNodeValue({});
        ensureStillAliveHere(error);
        return;
    }
    for (auto& port : event->event->ports())
        port->emitAsyncHooksEvent(*globalObject, Bun::AsyncHooksEvent::MessagePortInit);
    JSValue asyncId = emitAsyncHooksEvent(*globalObject, Bun::AsyncHooksEvent::MessagePortBefore);
    event->event->setNodeValue(event->event->cachedData().getValue());
    dispatchEvent(event->event);
    event->event->setNodeValue({});
    if (asyncId && asyncId.isNumber()) [[unlikely]]
        Bun::emitAsyncHooksEvent(globalObject, Bun::AsyncHooksEvent::SignalAfter, asyncId);
}

void MessagePort::moveToVMContext(JSGlobalObject& globalObject, JSObject& wrapper, JSObject& receiver)
{
    wrapper.putDirect(globalObject.vm(), builtinNames(globalObject.vm()).transferModePrivateName(), &receiver, PropertyAttribute::DontEnum | 0);
    m_isInVMContext = true;
    if (auto* context = scriptExecutionContext(); context && isEntangled())
        m_pipe->registerCloseContext(m_side, *context, ThreadSafeWeakPtr<MessagePort> { *this });
}

// `receiver` is what moveToVMContext() was given: { wrap(port), emit(port, didFail, data, ...ports) }, functions of the context.
static JSValue callReceiverInVMContext(JSGlobalObject& globalObject, JSObject& receiver, ASCIILiteral name, const ArgList& args)
{
    return JSC::call(&globalObject, receiver.getDirect(globalObject.vm(), Identifier::fromString(globalObject.vm(), name)), jsUndefined(), args, "not a function"_s);
}

JSObject* MessagePort::receiverInVMContext(VM& vm)
{
    auto* object = wrapper();
    JSValue receiver = object ? object->getDirect(vm, builtinNames(vm).transferModePrivateName()) : JSValue();
    return receiver ? receiver.getObject() : nullptr;
}

JSValue MessagePort::deserializeInVMContext(Zig::GlobalObject& globalObject, JSObject& receiver, SerializedScriptValue& message, Vector<RefPtr<MessagePort>>&& ports, MarkedArgumentBuffer& portsInContext)
{
    auto& vm = globalObject.vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    for (auto& port : ports) {
        MarkedArgumentBuffer args;
        args.append(toJS(&globalObject, &globalObject, *port));
        RETURN_IF_EXCEPTION(scope, {});
        portsInContext.appendWithCrashOnOverflow(callReceiverInVMContext(globalObject, receiver, "wrap"_s, args));
        RETURN_IF_EXCEPTION(scope, {});
    }
    auto* context = asObject(receiver.getDirect(vm, Identifier::fromString(vm, "wrap"_s)))->realm();
    RELEASE_AND_RETURN(scope, message.deserializeInVMContext(*context, portsInContext));
}

NEVER_INLINE void MessagePort::dispatchInVMContext(Zig::GlobalObject& globalObject, Ref<SerializedScriptValue>&& message, Vector<RefPtr<MessagePort>>&& ports)
{
    BUN_REMOVABLE_DEFINITION(MessageChannel, &MessagePort::dispatchInVMContext);
    auto& vm = globalObject.vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* receiver = receiverInVMContext(vm);
    if (!receiver)
        return;

    MarkedArgumentBuffer portsInContext;
    // What the message owns is released before the listener runs.
    JSValue data = deserializeInVMContext(globalObject, *receiver, Ref { WTF::move(message) }.get(), WTF::move(ports), portsInContext);
    bool didFail = false;
    if (auto* exception = scope.exception()) [[unlikely]] {
        if (!scope.tryClearException())
            return;
        data = exception->value();
        didFail = true;
    }

    MarkedArgumentBuffer args;
    args.append(wrapper());
    args.append(jsBoolean(didFail));
    args.append(data);
    for (size_t i = 0; !didFail && i < portsInContext.size(); ++i)
        args.appendWithCrashOnOverflow(portsInContext.at(i));
    scope.release();
    callReceiverInVMContext(globalObject, *receiver, "emit"_s, args);
}

JSValue MessagePort::tryTakeMessage(JSGlobalObject* lexicalGlobalObject, bool& hadMessage)
{
    hadMessage = false;
    if (!isEntangled())
        return jsUndefined();

    auto* context = scriptExecutionContext();
    if (!context)
        return jsUndefined();

    auto message = m_pipe->takeOne(m_side);
    if (!message)
        return jsUndefined();

    hadMessage = true;
    auto ports = MessagePort::entanglePorts(*context, WTF::move(message->transferredPorts));
    if (auto* receiver = m_isInVMContext ? receiverInVMContext(lexicalGlobalObject->vm()) : nullptr) [[unlikely]] {
        MarkedArgumentBuffer portsInContext;
        return deserializeInVMContext(*defaultGlobalObject(lexicalGlobalObject), *receiver, *message->message, WTF::move(ports), portsInContext);
    }
    return message->message.releaseNonNull()->deserialize(*lexicalGlobalObject, lexicalGlobalObject, WTF::move(ports), SerializationErrorMode::Throwing);
}

void MessagePort::dispatchEvent(Event& event)
{
    if (m_isDetached)
        return;
    EventTarget::dispatchEvent(event);
}

void MessagePort::contextDestroyed()
{
    ASSERT(scriptExecutionContext());

    // close() can drop the last reference if no stop phase ran first, e.g. for a collected ShadowRealm.
    Ref protectedThis { *this };
    close();
    ActiveDOMObject::contextDestroyed();
}

bool MessagePort::virtualHasPendingActivity() const
{
    // Called from the GC thread concurrently with the mutator; must be
    // lockless. m_pipe is a Ref<> held for the port's whole lifetime, so
    // the dereference is always safe; state() and isOtherSideOpen() are
    // atomic loads. The plain bool reads can observe stale values but
    // cannot crash — at worst the wrapper is collected one cycle early
    // or late, which is the same tolerance as before this refactor.
    if (!scriptExecutionContext() || m_isDetached)
        return false;
    // A 'close' listener must outlive a GC until the event lands: notifyPeerClosed()
    // holds only a weak ref back here. This does pin both ends of an idle channel until
    // the context dies; node retains more — it never collects an entangled port at all.
    if (m_hasCloseEventListener.load(std::memory_order_acquire) && !m_closeEventDispatched)
        return true;
    // The port's own listeners only: a parentPort delivering to `self.onmessage` (the global-scope
    // count hasMessageEventListener() adds) is rooted by the worker global for the worker's life, and
    // this GC-thread path stays a single plain-bool read.
    if (!m_hasMessageEventListener)
        return false;

    // Keep alive while a drain task is pending or mid-dispatch. drainAndDispatch
    // pops each message (queued -> 0) before invoking listeners, so the in-hand
    // message is invisible to the queued count; without this bit a concurrent GC
    // running inside that window (queue empty, peer already closed) severs the
    // wrapper weak and the dispatch hits a dead JSEventListener wrapper (debug
    // ASSERT m_wrapper). DrainScheduled is set from schedule until the inbox is
    // observed empty, covering every dispatch.
    uint64_t s = m_pipe->state(m_side);
    if (s & MessagePortPipe::DrainScheduled)
        return true;

    // Keep alive if the peer is still open and could send more, or messages are
    // already queued for us. Order matters: the peer's last send() happens before
    // its close() (both release-stores from the same thread), so a GC that
    // observes the peer Closed is guaranteed to see that send in our inbox when
    // it loads our state *afterwards*. Reading our inbox first races: a 0-queued
    // load taken before the send, combined with a Closed load taken after the
    // close, collects the wrapper while a message is in flight.
    if (m_pipe->isOtherSideOpen(m_side))
        return true;
    return MessagePortPipe::queuedCount(m_pipe->state(m_side)) > 0;
}

ExceptionOr<Vector<TransferredMessagePort>> MessagePort::disentanglePorts(Vector<RefPtr<MessagePort>>&& ports)
{
    if (ports.isEmpty())
        return Vector<TransferredMessagePort> {};

    HashSet<MessagePort*> seen;
    for (auto& port : ports) {
        if (!port || !port->isEntangled() || port->isClosing() || !seen.add(port.get()).isNewEntry)
            return Exception { DataCloneError };
    }

    return WTF::map(ports, [](auto& port) {
        return port->disentangle();
    });
}

Vector<RefPtr<MessagePort>> MessagePort::entanglePorts(ScriptExecutionContext& context, Vector<TransferredMessagePort>&& transferred)
{
    if (transferred.isEmpty())
        return {};

    return WTF::map(WTF::move(transferred), [&](TransferredMessagePort&& port) -> RefPtr<MessagePort> {
        return MessagePort::entangle(context, WTF::move(port));
    });
}

void MessagePort::onDidChangeListenerImpl(EventTarget& self, const AtomString& eventType, OnDidChangeListenerKind kind)
{
    if (eventType != eventNames().messageEvent)
        return;

    auto& port = static_cast<MessagePort&>(self);
    switch (kind) {
    case Add:
        if (!port.m_messageEventCount++ && port.isEntangled() && !port.heardThatPeerClosed())
            port.m_isRefd = true;
        break;
    case Remove:
        if (port.m_messageEventCount > 0)
            port.m_messageEventCount--;
        break;
    case Clear:
        port.m_messageEventCount = 0;
        break;
    }
    port.updateKeepAlive();
}

bool MessagePort::addEventListener(const AtomString& eventType, Ref<EventListener>&& listener, const AddEventListenerOptions& options)
{
    if (eventType == eventNames().messageEvent) {
        start();
        m_hasMessageEventListener = true;
        // start() no-ops after the first call; re-attach so a listener re-added after a
        // pause re-schedules the drain for messages buffered meanwhile.
        if (m_started && isEntangled()) {
            if (auto* context = scriptExecutionContext())
                m_pipe->attach(m_side, *context, ThreadSafeWeakPtr<MessagePort> { *this });
        }
    } else if (eventType == eventNames().closeEvent) {
        m_hasCloseEventListener.store(true, std::memory_order_release);
        if (isEntangled()) {
            // Record our context with the pipe so the peer's close() can deliver a
            // 'close' event even if we never started (no 'message' listener).
            if (auto* context = scriptExecutionContext())
                m_pipe->registerCloseContext(m_side, *context, ThreadSafeWeakPtr<MessagePort> { *this });
        }
    }
    return EventTarget::addEventListener(eventType, WTF::move(listener), options);
}

bool MessagePort::removeEventListener(const AtomString& eventType, EventListener& listener, const EventListenerOptions& options)
{
    auto result = EventTarget::removeEventListener(eventType, listener, options);
    if (!hasEventListeners(eventNames().messageEvent))
        m_hasMessageEventListener = false;
    if (!hasEventListeners(eventNames().closeEvent))
        m_hasCloseEventListener.store(false, std::memory_order_release);
    return result;
}

WebCoreOpaqueRoot root(MessagePort* port)
{
    return WebCoreOpaqueRoot { port };
}

void MessagePort::jsRef()
{
    // A closed or transferred-away port can never receive messages again, so
    // taking a self-ref (and an event-loop ref) here would only leak:
    // close()/disentangle() have already run and nothing will ever release a
    // ref taken afterwards. Same once peerClosed() has run: it already
    // ran jsUnref(), and nothing releases a ref re-taken after it, so `.ref()`
    // or a late `onmessage =` would pin the loop forever. Node no-ops both.
    // Only an explicit peer close counts: node never closes a channel because a
    // port was collected, so keying on Closed alone made this GC-dependent.
    if (!isEntangled() || heardThatPeerClosed())
        return;

    m_isRefd = true;
    if (!m_protectedThis)
        m_protectedThis = this;
    // So that peerClosed() runs and releases this ref.
    if (auto* context = scriptExecutionContext())
        m_pipe->registerCloseContext(m_side, *context, ThreadSafeWeakPtr<MessagePort> { *this });
    updateKeepAlive();
}

void MessagePort::jsUnref()
{
    // Also for its listeners: an always-listening port (a postMessageToThread control port) would pin the loop forever.
    m_isRefd = false;
    updateKeepAlive();
    m_protectedThis = nullptr;
}

} // namespace WebCore
