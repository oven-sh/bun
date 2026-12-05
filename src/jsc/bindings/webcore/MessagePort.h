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

// MessagePort is a thin EventTarget wrapper over MessagePortPipe.
//
// The pipe owns the cross-thread queue and wakeup coalescing; this class
// owns the JS-facing state (started/closed/detached, listener bookkeeping,
// event-loop ref) and translates between pipe callbacks and DOM events.

#pragma once

#include "ActiveDOMObject.h"
#include "EventLoopKeepAlive.h"
#include "EventTarget.h"
#include "ExceptionOr.h"
#include "MessagePortPipe.h"
#include "MessageWithMessagePorts.h"
#include <wtf/WeakPtr.h>

namespace JSC {
class CallFrame;
class JSObject;
class JSValue;
}

namespace Bun {
enum class AsyncHooksEvent : uint8_t;
}

namespace Zig {
class GlobalObject;
}

namespace WebCore {

class WebCoreOpaqueRoot;

struct StructuredSerializeOptions;

DECLARE_ALLOCATOR_WITH_HEAP_IDENTIFIER(MessagePort);

class MessagePort final : public ActiveDOMObject, public EventTarget, public ThreadSafeRefCountedAndCanMakeThreadSafeWeakPtr<MessagePort> {
    WTF_MAKE_NONCOPYABLE(MessagePort);
    WTF_MAKE_TZONE_ALLOCATED(MessagePort);

public:
    static Ref<MessagePort> create(ScriptExecutionContext&, Ref<MessagePortPipe>&&, uint8_t side);
    virtual ~MessagePort();

    // ActiveDOMObject.
    void ref() const final { ThreadSafeRefCountedAndCanMakeThreadSafeWeakPtr::ref(); }
    void deref() const final { ThreadSafeRefCountedAndCanMakeThreadSafeWeakPtr::deref(); }
    USING_CAN_MAKE_WEAKPTR(EventTarget);

    ExceptionOr<void> postMessage(JSC::JSGlobalObject&, JSC::JSValue message, StructuredSerializeOptions&&);

    void start();
    bool hasMessageEventListener() const { return m_hasMessageEventListener; }
    // The worker's entry module finished evaluating: a start() requested before that takes effect now.
    void entrySettled();
    void close();
    // Called on the entangled peer when this side closes: dispatches a
    // 'close' event and releases the event-loop ref so the loop can idle.
    void peerClosed();
    void dispatchCloseEvent();

    // Transfer machinery.
    static ExceptionOr<Vector<TransferredMessagePort>> disentanglePorts(Vector<RefPtr<MessagePort>>&&);
    static Vector<RefPtr<MessagePort>> entanglePorts(ScriptExecutionContext&, Vector<TransferredMessagePort>&&);
    static Ref<MessagePort> entangle(ScriptExecutionContext&, TransferredMessagePort&&);
    TransferredMessagePort disentangle();

    bool started() const { return m_started; }
    bool isDetached() const { return m_isDetached; }

    // Called by the pipe on this port's context thread with one dequeued message.
    void dispatchOneMessage(ScriptExecutionContext&, MessageWithMessagePorts&&);

    // Only here for JSMessagePortCustom's GC optimization; always null.
    MessagePort* locallyEntangledPort() { return nullptr; }

    MessagePortPipe* pipe() const { return m_pipe.ptr(); }
    uint8_t side() const { return m_side; }

    // EventTarget.
    EventTargetInterface eventTargetInterface() const final { return MessagePortEventTargetInterfaceType; }
    ScriptExecutionContext* scriptExecutionContext() const final { return ActiveDOMObject::scriptExecutionContext(); }
    void refEventTarget() final { ref(); }
    void derefEventTarget() final { deref(); }
    void dispatchEvent(Event&) final;

    // node:worker_threads receiveMessageOnPort — synchronous single pop.
    // The message may legitimately be `undefined`/falsy, so emptiness is reported through hadMessage.
    JSValue tryTakeMessage(JSGlobalObject*, bool& hadMessage);

    // node:worker_threads moveMessagePortToContext
    void moveToVMContext(JSGlobalObject&, JSC::JSObject& wrapper, JSC::JSObject& receiver);

    void jsRef();
    void jsUnref();
    // Report the actual loop-ref state (matches Node's uv_has_ref), not the intent flag.
    bool jsHasRef() { return m_keepAlive.isActive() || m_hadRefWhenClosed; }
    JSC::JSValue emitAsyncHooksEvent(Zig::GlobalObject&, Bun::AsyncHooksEvent);

private:
    MessagePort(ScriptExecutionContext&, Ref<MessagePortPipe>&&, uint8_t side);

    bool addEventListener(const AtomString& eventType, Ref<EventListener>&&, const AddEventListenerOptions&) final;
    bool removeEventListener(const AtomString& eventType, EventListener&, const EventListenerOptions&) final;

    // ActiveDOMObject.
    void contextDestroyed() final;
    void stop() final { close(); }
    bool virtualHasPendingActivity() const final;

    // Deliver messages already queued when close() is called, before teardown.
    void flushQueuedMessagesBeforeClose();

    bool isEntangled() const { return !m_isDetached; }

    JSC::JSObject* receiverInVMContext(JSC::VM&);
    static JSValue deserializeInVMContext(Zig::GlobalObject&, JSC::JSObject& receiver, SerializedScriptValue&, Vector<RefPtr<MessagePort>>&&, JSC::MarkedArgumentBuffer& portsInContext);
    void dispatchInVMContext(Zig::GlobalObject&, Ref<SerializedScriptValue>&&, Vector<RefPtr<MessagePort>>&&);

public:
    // Checked by the transfer path so a closing-but-not-yet-detached port
    // (inside close()'s flush window) is rejected the same as a detached one.
    bool isClosing() const { return m_isClosing; }

private:
    // Held for the port's entire lifetime — never nulled — so that the GC
    // thread's hasPendingActivity() can dereference it without racing the
    // mutator. close()/disentangle() flip pipe-side state bits instead.
    const Ref<MessagePortPipe> m_pipe;
    const uint8_t m_side { 0 };

    bool m_started { false };
    bool m_isDetached { false };
    bool m_isClosing { false };
    // True while a 'message' handler is on the stack. close() called from inside one
    // must finish delivering the in-flight drain (node does); a close from anywhere
    // else drops whatever is still queued.
    bool m_isDispatching { false };
    bool m_closeEventDispatched { false };
    bool m_hasMessageEventListener { false };
    bool m_startDeferredUntilEntrySettled { false };
    bool m_isInVMContext { false };
    // Until 'close' is fired.
    bool m_hadRefWhenClosed { false };
    // Read from the GC thread: a port whose only listener is 'close' must survive
    // until that event is delivered, or the peer's close is lost to a collection.
    std::atomic<bool> m_hasCloseEventListener { false };

    // Whether .ref()/.unref() want this port to keep the loop alive.
    bool m_isRefd { true };
    Bun::EventLoopKeepAlive m_keepAlive;
    uint32_t m_messageEventCount { 0 };
    // From .ref() or .onmessage= to jsUnref(), so that peerClosed() finds the port after its wrapper is collected.
    RefPtr<MessagePort> m_protectedThis;

    static void onDidChangeListenerImpl(EventTarget& self, const AtomString& eventType, OnDidChangeListenerKind kind);
    // A peer on another thread closes at any moment. This side acts on it from peerClosed() on.
    bool heardThatPeerClosed() const { return m_closeEventDispatched && m_pipe->isOtherSideClosedByRequest(m_side); }
    void updateKeepAlive() { m_keepAlive.setActive(m_isRefd && (m_protectedThis || m_messageEventCount > 0)); }
};

WebCoreOpaqueRoot root(MessagePort*);

} // namespace WebCore
