/*
 * Copyright (C) 1999 Lars Knoll (knoll@kde.org)
 *           (C) 1999 Antti Koivisto (koivisto@kde.org)
 *           (C) 2001 Dirk Mueller (mueller@kde.org)
 * Copyright (C) 2004-2021 Apple Inc. All rights reserved.
 * Copyright (C) 2006 Alexey Proskuryakov (ap@webkit.org)
 *           (C) 2007, 2008 Nikolas Zimmermann <zimmermann@kde.org>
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
#include "Event.h"
#include "EventPath.h"

#include "EventTarget.h"

#include "AddEventListenerOptions.h"
#include "DOMWrapperWorld.h"
#include "EventNames.h"
#include "EventTargetConcrete.h"
#include "JSErrorHandler.h"
#include "JSEventListener.h"
#include <wtf/TZoneMallocInlines.h>
#include <wtf/MainThread.h>
#include <wtf/NeverDestroyed.h>
#include <wtf/Ref.h>
#include <wtf/SetForScope.h>
#include <wtf/StdLibExtras.h>
#include <wtf/Vector.h>
#include "ErrorCode.h"
#include "ZigGlobalObject.h"

namespace WebCore {

WTF_MAKE_TZONE_ALLOCATED_IMPL(EventTarget);

Ref<EventTarget> EventTarget::create(ScriptExecutionContext& context)
{
    return EventTargetConcrete::create(context);
}

EventTarget::~EventTarget()
{
    // The WeakPtrImpl (and its EventTargetData) can outlive this object.
    if (auto* data = this->eventTargetData())
        data->clear();
}

bool EventTarget::addEventListener(const AtomString& eventType, Ref<EventListener>&& listener, const AddEventListenerOptions& options)
{
#if ASSERT_ENABLED
    listener->checkValidityForEventTarget(*this);
#endif

    if (options.signal && options.signal->aborted())
        return false;

    auto passive = options.passive;

    // if (!passive.has_value() && Quirks::shouldMakeEventListenerPassive(*this, eventType, listener.get()))
    //     passive = true;

    auto* registeredListener = ensureEventTargetData().eventListenerMap.add(eventType, listener.copyRef(), { options.capture, passive.value_or(false), options.once, options.resistStopPropagation });
    if (!registeredListener)
        return false;

    if (options.weakOwner) [[unlikely]] {
        if (auto* context = scriptExecutionContext(); context && is<JSEventListener>(listener.get())) {
            downcast<JSEventListener>(listener.get()).retainByWeakOwner(*defaultGlobalObject(context->globalObject()), *options.weakOwner);
            ensureEventTargetData().hasWeakListeners = true;
        }
    }

    if (options.signal) {
        uint32_t algorithmIdentifier = options.signal->addAlgorithm([weakThis = WeakPtr { *this }, eventType, listener = WeakPtr { listener }, capture = options.capture](JSC::JSValue) {
            if (weakThis && listener)
                Ref { *weakThis }->removeEventListener(eventType, *listener, capture);
        });
        // Remember which abort algorithm belongs to this listener so that
        // removeEventListener / once:true / removeAllEventListeners can
        // drop it from the signal via RegisteredEventListener::markAsRemoved().
        registeredListener->setAbortSignal(WeakPtr { *options.signal }, algorithmIdentifier);
    }

    // if (listenerCreatedFromScript)
    //     InspectorInstrumentation::didAddEventListener(*this, eventType, listener.get(), options.capture);

    // if (eventNames().isWheelEventType(eventType))
    // invalidateEventListenerRegions();

    eventListenersDidChange();
    if (this->onDidChangeListener) [[unlikely]] {
        this->onDidChangeListener(*this, eventType, OnDidChangeListenerKind::Add);
    }
    return true;
}

void EventTarget::addEventListenerForBindings(const AtomString& eventType, RefPtr<EventListener>&& listener, AddEventListenerOptionsOrBoolean&& variant)
{
    if (!listener)
        return;

    auto visitor = WTF::makeVisitor([&](const AddEventListenerOptions& options) { addEventListener(eventType, listener.releaseNonNull(), options); }, [&](bool capture) { addEventListener(eventType, listener.releaseNonNull(), capture); });

    std::visit(visitor, variant);
}

void EventTarget::removeEventListenerForBindings(const AtomString& eventType, RefPtr<EventListener>&& listener, EventListenerOptionsOrBoolean&& variant)
{
    if (!listener)
        return;

    auto visitor = WTF::makeVisitor([&](const EventListenerOptions& options) { removeEventListener(eventType, *listener, options); }, [&](bool capture) { removeEventListener(eventType, *listener, capture); });

    std::visit(visitor, variant);
}

bool EventTarget::removeEventListener(const AtomString& eventType, EventListener& listener, const EventListenerOptions& options)
{
    auto* data = eventTargetData();
    if (!data)
        return false;

    if (data->hasWeakListeners) [[unlikely]] {
        auto* context = scriptExecutionContext();
        auto* listeners = data->eventListenerMap.find(eventType);
        if (context && context->globalObject() && listeners) {
            for (auto& registered : *listeners) {
                if (registered->callback() == listener && registered->useCapture() == options.capture) {
                    if (registered->callback().isWeak())
                        Ref { downcast<JSEventListener>(registered->callback()) }->releaseFromWeakOwner(*defaultGlobalObject(context->globalObject()));
                    break;
                }
            }
        }
    }

    // InspectorInstrumentation::willRemoveEventListener(*this, eventType, listener, options.capture);

    if (data->eventListenerMap.remove(eventType, listener, options.capture)) {
        if (eventNames().isWheelEventType(eventType))
            invalidateEventListenerRegions();

        if (this->onDidChangeListener) [[unlikely]] {
            this->onDidChangeListener(*this, eventType, OnDidChangeListenerKind::Remove);
        }
        eventListenersDidChange();
        return true;
    }
    return false;
}

template<typename JSMaybeErrorEventListener>
void EventTarget::setAttributeEventListener(const AtomString& eventType, JSC::JSValue listener, JSC::JSObject& jsEventTarget)
{
    auto& isolatedWorld = worldForDOMObject(jsEventTarget);
    auto* existingListener = attributeEventListener(eventType, isolatedWorld);
    if (!listener.isObject()) {
        if (existingListener)
            removeEventListener(eventType, *existingListener, false);
    } else if (existingListener) {
        // bool capture = false;

        // InspectorInstrumentation::willRemoveEventListener(*this, eventType, *existingListener, capture);
        existingListener->replaceJSFunctionForAttributeListener(asObject(listener), &jsEventTarget);
        // InspectorInstrumentation::didAddEventListener(*this, eventType, *existingListener, capture);
    } else
        addEventListener(eventType, JSMaybeErrorEventListener::create(*asObject(listener), jsEventTarget, true, isolatedWorld), {});
}

template void EventTarget::setAttributeEventListener<JSErrorHandler>(const AtomString& eventType, JSC::JSValue listener, JSC::JSObject& jsEventTarget);
template void EventTarget::setAttributeEventListener<JSEventListener>(const AtomString& eventType, JSC::JSValue listener, JSC::JSObject& jsEventTarget);

JSEventListener* EventTarget::attributeEventListener(const AtomString& eventType, DOMWrapperWorld& isolatedWorld)
{
    for (auto& eventListener : eventListeners(eventType)) {
        auto& listener = eventListener->callback();
        if (listener.type() != EventListener::JSEventListenerType)
            continue;

        auto& jsListener = downcast<JSEventListener>(listener);
        if (jsListener.isAttribute() && jsListener.isolatedWorld() == &isolatedWorld)
            return &jsListener;
    }

    return nullptr;
}

bool EventTarget::hasActiveEventListeners(const AtomString& eventType) const
{
    auto* data = eventTargetData();
    return data && data->eventListenerMap.containsActive(eventType);
}

bool EventTarget::hasStrongEventListeners(const AtomString& eventType) const
{
    auto* data = eventTargetData();
    auto* listeners = data ? data->eventListenerMap.find(eventType) : nullptr;
    if (!listeners)
        return false;
    return !data->hasWeakListeners || listeners->containsIf([](auto& registered) { return !registered->callback().isWeak(); });
}

void EventTarget::removeCollectedEventListeners(const AtomString& eventType)
{
    auto* listeners = eventTargetData()->eventListenerMap.find(eventType);
    if (!listeners)
        return;
    for (auto& registered : EventListenerVector { *listeners }) {
        if (registered->callback().isWeak() && !registered->callback().jsFunction())
            removeEventListener(eventType, registered->callback(), registered->useCapture());
    }
}

void EventTarget::removeAllEventListeners(const AtomString& eventType)
{
    for (auto& registered : EventListenerVector { eventListeners(eventType) })
        removeEventListener(eventType, registered->callback(), registered->useCapture());
}

double EventTarget::maxListeners()
{
    auto& data = ensureEventTargetData();
    if (!data.maxListeners) {
        auto* context = scriptExecutionContext();
        bool hasNoLimit = eventTargetInterface() == AbortSignalEventTargetInterfaceType || eventTargetInterface() == DOMWindowEventTargetInterfaceType || !context || !context->globalObject();
        data.maxListeners = hasNoLimit ? 0 : defaultGlobalObject(context->globalObject())->defaultMaxEventTargetListeners;
    }
    return *data.maxListeners;
}

void EventTarget::setMaxListeners(double maxListeners)
{
    auto& data = ensureEventTargetData();
    data.maxListeners = maxListeners;
    data.warnedOfMaxListeners = false;
}

std::optional<size_t> EventTarget::takeExceededMaxListeners(const AtomString& eventType)
{
    auto* data = eventTargetData();
    if (!data || data->warnedOfMaxListeners)
        return std::nullopt;
    double max = maxListeners();
    if (max <= 0)
        return std::nullopt;
    size_t count = eventListeners(eventType).size();
    if (count <= max)
        return std::nullopt;
    data->warnedOfMaxListeners = true;
    return count;
}

ExceptionOr<bool> EventTarget::dispatchEventForBindings(Event& event)
{
    if (!event.isInitialized())
        return Exception { InvalidStateError };

    if (event.isBeingDispatched()) {
        return Exception { EVENT_RECURSION, makeString("The event \""_s, event.type(), "\" is already being dispatched"_s) };
    }

    if (!scriptExecutionContext())
        return false;

    event.setUntrusted();

    dispatchEvent(event);
    return event.legacyReturnValue();
}

void EventTarget::dispatchEvent(Event& event)
{
    // FIXME: We should always use EventDispatcher.
    ASSERT(event.isInitialized());
    ASSERT(!event.isBeingDispatched());

    EventPath eventPath(*this);
    event.setTarget(this);
    event.setCurrentTarget(this);
    event.setEventPhase(Event::AT_TARGET);
    event.setEventPath(eventPath);
    fireEventListeners(event, EventInvokePhase::Capturing);
    fireEventListeners(event, EventInvokePhase::Bubbling);
    event.resetAfterDispatch();
}

void EventTarget::uncaughtExceptionInEventHandler()
{
}

// https://dom.spec.whatwg.org/#concept-event-listener-invoke
void EventTarget::fireEventListeners(Event& event, EventInvokePhase phase)
{
    ASSERT(event.isInitialized());

    auto* data = eventTargetData();
    if (!data)
        return;
    // The context the target was made in is gone (a Bun.ModuleGraph's that was collected while the
    // host still held the target): its listeners go unheard.
    if (!scriptExecutionContext())
        return;

    SetForScope firingEventListenersScope(data->isFiringEventListeners, true);

    if (auto* listenersVector = data->eventListenerMap.find(event.type()))
        innerInvokeEventListeners(event, *listenersVector, phase);
}

// Intentionally creates a copy of the listeners vector to avoid event listeners added after this point from being run.
// Note that removal still has an effect due to the removed field in RegisteredEventListener.
// https://dom.spec.whatwg.org/#concept-event-listener-inner-invoke
void EventTarget::innerInvokeEventListeners(Event& event, EventListenerVector listeners, EventInvokePhase phase)
{
    Ref<EventTarget> protectedThis(*this);
    ASSERT(!listeners.isEmpty());
    ASSERT(scriptExecutionContext());

    // A Bun.ModuleGraph's context is freed with the graph, which a listener can bring about.
    Ref<ScriptExecutionContext> context(*scriptExecutionContext());

    for (auto& registeredListener : listeners) {
        if (registeredListener->wasRemoved()) [[unlikely]]
            continue;

        if (phase == EventInvokePhase::Capturing && !registeredListener->useCapture())
            continue;
        if (phase == EventInvokePhase::Bubbling && registeredListener->useCapture())
            continue;

        // if (InspectorInstrumentation::isEventListenerDisabled(*this, event.type(), registeredListener->callback(), registeredListener->useCapture()))
        //     continue;

        // If stopImmediatePropagation has been called, skip the remaining listeners. Listeners
        // registered with resistStopPropagation still run: they are how internal modules attach
        // teardown that unrelated code sharing the event target must not be able to suppress.
        if (event.immediatePropagationStopped() && !registeredListener->resistsStopPropagation())
            continue;

        // Make sure the JS wrapper and function stay alive until the end of this scope. Otherwise,
        // event listeners with 'once' flag may get collected as soon as they get unregistered below,
        // before we call the js function.
        JSC::EnsureStillAliveScope wrapperProtector(registeredListener->callback().wrapper());
        JSC::EnsureStillAliveScope jsFunctionProtector(registeredListener->callback().jsFunction());

        // Do this before invocation to avoid reentrancy issues.
        if (registeredListener->isOnce())
            removeEventListener(event.type(), registeredListener->callback(), registeredListener->useCapture());

        if (registeredListener->isPassive())
            event.setInPassiveListener(true);

#if ASSERT_ENABLED
        registeredListener->callback().checkValidityForEventTarget(*this);
#endif

        // InspectorInstrumentation::willHandleEvent(context, event, *registeredListener);
        registeredListener->callback().handleEvent(context, event);
        // InspectorInstrumentation::didHandleEvent(context, event, *registeredListener);

        if (registeredListener->isPassive())
            event.setInPassiveListener(false);
    }

    // if (contextIsDocument)
    //     InspectorInstrumentation::didDispatchEvent(downcast<Document>(context), event);
}

Vector<AtomString> EventTarget::eventTypes()
{
    auto* data = eventTargetData();
    if (!data)
        return {};
    if (data->hasWeakListeners) [[unlikely]] {
        for (auto& eventType : data->eventListenerMap.eventTypes())
            removeCollectedEventListeners(eventType);
    }
    return data->eventListenerMap.eventTypes();
}

const EventListenerVector& EventTarget::eventListeners(const AtomString& eventType)
{
    auto* data = eventTargetData();
    if (data && data->hasWeakListeners) [[unlikely]]
        removeCollectedEventListeners(eventType);
    auto* listenerVector = data ? data->eventListenerMap.find(eventType) : nullptr;
    static NeverDestroyed<EventListenerVector> emptyVector;
    return listenerVector ? *listenerVector : emptyVector.get();
}

void EventTarget::removeAllEventListeners()
{
    // auto& threadData = threadGlobalData();
    // RELEASE_ASSERT(!threadData.isInRemoveAllEventListeners());

    // threadData.setIsInRemoveAllEventListeners(true);

    auto* data = eventTargetData();
    if (data && !data->eventListenerMap.isEmpty()) {
        // if (data->eventListenerMap.contains(eventNames().wheelEvent) || data->eventListenerMap.contains(eventNames().mousewheelEvent))
        // invalidateEventListenerRegions();

        if (this->onDidChangeListener) [[unlikely]] {
            for (auto& eventType : data->eventListenerMap.eventTypes()) {
                this->onDidChangeListener(*this, eventType, OnDidChangeListenerKind::Clear);
            }
        }
        data->eventListenerMap.clear();
        eventListenersDidChange();
    }

    // threadData.setIsInRemoveAllEventListeners(false);
}

void EventTarget::invalidateEventListenerRegions()
{
}

} // namespace WebCore
