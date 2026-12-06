

#include "root.h"

#include "JavaScriptCore/JSGlobalObject.h"
#include "JavaScriptCore/ArgList.h"
#include "JavaScriptCore/JSGlobalObjectInlines.h"
#include "JSEventTarget.h"
#include "JavaScriptCore/JSArray.h"
#include "wtf/text/MakeString.h"
#include "../ErrorCode.h"

#include "AddEventListenerOptions.h"
#include "Event.h"
#include "EventNames.h"
#include "EventPath.h"
#include "JSDOMConvertStrings.h"
#include "JSEvent.h"
#include "JSEventListener.h"
#include "JSEventTargetCustom.h"
#include <JavaScriptCore/ObjectConstructor.h>
#include <wtf/Scope.h>

namespace Bun {

using namespace JSC;
using namespace WebCore;
JSC_DEFINE_HOST_FUNCTION(jsFunctionNodeEventsGetEventListeners, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    if (callFrame->argumentCount() < 2) {
        throwTypeError(globalObject, throwScope, "getEventListeners needs 2 arguments"_s);
        return {};
    }

    JSValue thisValue = callFrame->argument(0);
    auto* thisObject = dynamicDowncast<JSEventTarget>(thisValue);
    auto eventType = callFrame->argument(1).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(throwScope, {});

    if (!thisObject) [[unlikely]] {
        return Bun::ERR::INVALID_ARG_INSTANCE(throwScope, globalObject, "emitter"_s, "EventEmitter or EventTarget"_s, thisValue);
    }

    MarkedArgumentBuffer values;
    auto& listeners = thisObject->wrapped().eventListeners(WTF::makeAtomString(eventType));
    for (auto& listener : listeners) {
        auto* function = listener->callback().jsFunction();
        if (function) {
            values.append(function);
        }
    }

    RELEASE_AND_RETURN(throwScope, JSValue::encode(constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), values)));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionEventTargetGetMaxListeners, (JSGlobalObject*, CallFrame* callFrame))
{
    auto* target = dynamicDowncast<JSEventTarget>(callFrame->argument(0));
    return JSValue::encode(target ? jsNumber(target->wrapped().maxListeners()) : jsUndefined());
}

// Without a target it sets the default.
JSC_DEFINE_HOST_FUNCTION(jsFunctionEventTargetSetMaxListeners, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    JSValue maxListeners = callFrame->argument(1);
    if (!maxListeners.isNumber())
        return JSValue::encode(jsUndefined());
    if (auto* target = dynamicDowncast<JSEventTarget>(callFrame->argument(0)))
        target->wrapped().setMaxListeners(maxListeners.asNumber());
    else if (callFrame->argument(0).isUndefined())
        defaultGlobalObject(globalObject)->defaultMaxEventTargetListeners = maxListeners.asNumber();
    return JSValue::encode(jsUndefined());
}

// (signal, listener): calls the listener as if `abort` were being dispatched on the signal.
JSC_DEFINE_HOST_FUNCTION(jsFunctionCallAbortListener, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto event = Event::create(eventNames().abortEvent, Event::CanBubble::No, Event::IsCancelable::No);
    std::optional<EventPath> path;
    if (auto* signal = dynamicDowncast<JSEventTarget>(callFrame->argument(0))) {
        path.emplace(signal->wrapped());
        event->setTarget(&signal->wrapped());
        event->setCurrentTarget(&signal->wrapped());
        event->setEventPhase(Event::AT_TARGET);
        event->setEventPath(*path);
    }
    auto reset = makeScopeExit([&] { event->resetAfterDispatch(); });
    MarkedArgumentBuffer args;
    args.append(toJS(lexicalGlobalObject, defaultGlobalObject(lexicalGlobalObject), event.get()));
    RETURN_IF_EXCEPTION(scope, {});
    JSC::call(lexicalGlobalObject, callFrame->argument(1), jsUndefined(), args, "listener is not a function"_s);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsUndefined());
}

// (target, type, listener, once)
JSC_DEFINE_HOST_FUNCTION(jsFunctionAddNodeStyleListener, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto target = jsEventTargetCast(vm, callFrame->argument(0));
    auto* function = callFrame->argument(2).getObject();
    if (target.isNull() || !function)
        return JSValue::encode(jsUndefined());
    auto type = convert<IDLAtomStringAdaptor<IDLDOMString>>(*globalObject, callFrame->argument(1));
    RETURN_IF_EXCEPTION(scope, {});
    auto listener = JSEventListener::create(*function, target, false, worldForDOMObject(target));
    listener->setIsNodeStyle();
    target.wrapped().addEventListener(type, WTF::move(listener), AddEventListenerOptions { false, std::nullopt, callFrame->argument(3).isTrue() });
    vm.writeBarrier(&static_cast<JSObject&>(target), function);
    warnIfMaxListenersExceeded(*globalObject, target, target.wrapped(), type);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsUndefined());
}

// (target, event, nodeValue)
JSC_DEFINE_HOST_FUNCTION(jsFunctionHybridDispatch, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    auto* target = dynamicDowncast<JSEventTarget>(callFrame->argument(0));
    auto* event = dynamicDowncast<JSEvent>(callFrame->argument(1));
    if (!target || !event || event->wrapped().isBeingDispatched() || !target->wrapped().scriptExecutionContext())
        return JSValue::encode(jsUndefined());
    event->wrapped().setNodeValue(callFrame->argument(2));
    target->wrapped().dispatchEvent(event->wrapped());
    event->wrapped().setNodeValue({});
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionEventTargetEventNames, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    MarkedArgumentBuffer names;
    if (auto* target = dynamicDowncast<JSEventTarget>(callFrame->argument(0))) {
        for (auto& type : target->wrapped().eventTypes())
            names.append(jsString(vm, type));
    }
    RELEASE_AND_RETURN(scope, JSValue::encode(constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), names)));
}

// (target, type: string)
JSC_DEFINE_HOST_FUNCTION(jsFunctionEventTargetRemoveAllListeners, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    auto* target = dynamicDowncast<JSEventTarget>(callFrame->argument(0));
    if (!target)
        return JSValue::encode(jsUndefined());
    auto type = convert<IDLAtomStringAdaptor<IDLDOMString>>(*globalObject, callFrame->argument(1));
    RETURN_IF_EXCEPTION(scope, {});
    target->wrapped().removeAllEventListeners(type);
    return JSValue::encode(jsUndefined());
}

JSValue createNodeEventTargetBinding(Zig::GlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    auto* binding = constructEmptyObject(globalObject, globalObject->objectPrototype(), 5);
    auto put = [&](ASCIILiteral name, unsigned length, NativeFunction function) {
        binding->putDirectNativeFunction(vm, globalObject, Identifier::fromString(vm, name), length, function, ImplementationVisibility::Public, NoIntrinsic, 0);
    };
    put("addNodeStyleListener"_s, 4, jsFunctionAddNodeStyleListener);
    put("hybridDispatch"_s, 3, jsFunctionHybridDispatch);
    put("eventNames"_s, 1, jsFunctionEventTargetEventNames);
    put("removeAllListeners"_s, 2, jsFunctionEventTargetRemoveAllListeners);
    binding->putDirect(vm, Identifier::fromString(vm, "kWeakHandler"_s), Symbol::create(vm, static_cast<SymbolImpl&>(*builtinNames(vm).kWeakHandlerPrivateName().impl())));
    return binding;
}

}
