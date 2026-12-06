#include "root.h"
#include "BunInjectedScriptHost.h"

#include "GeneratedResolveMessage.h"
#include "DOMException.h"

#include "JSDOMException.h"
#include "JSEnvironmentVariableMap.h"
#include "JSEventListener.h"
#include "JSEventTarget.h"
#include "JSWorker.h"
#include <JavaScriptCore/ObjectConstructor.h>

#include "JSFetchHeaders.h"
#include "JSURLSearchParams.h"
#include "JSDOMFormData.h"
#include <JavaScriptCore/JSCallbackObject.h>
#include "JSCookie.h"
#include "JSCookieMap.h"

namespace Bun {

using namespace JSC;
using namespace WebCore;

JSValue BunInjectedScriptHost::subtype(JSGlobalObject* exec, JSValue value)
{
    VM& vm = exec->vm();

    if (
        value.inherits<JSDOMException>() || value.inherits<Bindgen::Generated::JSResolveMessage>() || value.inherits<Bindgen::Generated::JSBuildMessage>())
        return jsNontrivialString(vm, "error"_s);

    return jsUndefined();
}

static JSObject* constructInternalProperty(VM& vm, JSGlobalObject* exec, const String& name, JSValue value)
{
    auto* object = constructEmptyObject(exec);
    object->putDirect(vm, vm.propertyNames->name, jsString(vm, name));
    Bun::putDirectNamed(vm, object, "value"_s, value);
    return object;
}

static JSObject* constructInternalProperty(VM& vm, JSGlobalObject* exec, const Identifier& name, JSValue value)
{
    auto* object = constructEmptyObject(exec);
    object->putDirect(vm, vm.propertyNames->name, JSC::identifierToJSValue(vm, name));
    Bun::putDirectNamed(vm, object, "value"_s, value);
    return object;
}

static JSObject* objectForEventTargetListeners(VM& vm, JSGlobalObject* exec, EventTarget* eventTarget)
{
    auto* scriptExecutionContext = eventTarget->scriptExecutionContext();
    if (!scriptExecutionContext)
        return nullptr;
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSObject* listeners = nullptr;

    for (auto& eventType : eventTarget->eventTypes()) {
        unsigned listenersForEventIndex = 0;
        auto* listenersForEvent = constructEmptyArray(exec, nullptr);
        RETURN_IF_EXCEPTION(scope, {});

        for (auto& eventListener : eventTarget->eventListeners(eventType)) {
            if (!is<JSEventListener>(eventListener->callback()))
                continue;

            auto& jsListener = downcast<JSEventListener>(eventListener->callback());
            // if (jsListener.isolatedWorld() != &currentWorld(*exec))
            //     continue;

            auto* jsFunction = jsListener.ensureJSFunction(*scriptExecutionContext);
            if (!jsFunction)
                continue;

            auto* propertiesForListener = constructEmptyObject(exec);
            RETURN_IF_EXCEPTION(scope, {});
            Bun::putDirectNamed(vm, propertiesForListener, "callback"_s, jsFunction);
            Bun::putDirectNamed(vm, propertiesForListener, "capture"_s, jsBoolean(eventListener->useCapture()));
            Bun::putDirectNamed(vm, propertiesForListener, "passive"_s, jsBoolean(eventListener->isPassive()));
            Bun::putDirectNamed(vm, propertiesForListener, "once"_s, jsBoolean(eventListener->isOnce()));
            listenersForEvent->putDirectIndex(exec, listenersForEventIndex++, propertiesForListener);
            RETURN_IF_EXCEPTION(scope, {});
        }

        if (listenersForEventIndex) {
            if (!listeners) {
                listeners = constructEmptyObject(exec);
                RETURN_IF_EXCEPTION(scope, {});
            }
            listeners->putDirect(vm, Identifier::fromString(vm, eventType), listenersForEvent);
        }
    }

    return listeners;
}

static JSValue constructDataProperties(VM& vm, JSGlobalObject* exec, JSArray* array, JSValue value)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (!value.isObject())
        return value;

    auto* object = asObject(value);
    PropertyNameArrayBuilder propertyNames(vm, PropertyNameMode::Strings, PrivateSymbolMode::Exclude);
    // Own names: the snapshot has the program's Object.prototype, whose enumerable names are not its entries.
    object->methodTable()->getOwnPropertyNames(object, exec, propertyNames, DontEnumPropertiesMode::Exclude);
    RETURN_IF_EXCEPTION(scope, {});
    unsigned i = 0;

    for (auto& propertyName : propertyNames) {
        // Not getDirect(): it is empty for an index-like name such as the header "0", which is in indexed storage.
        JSValue propertyValue = object->get(exec, propertyName);
        RETURN_IF_EXCEPTION(scope, {});

        array->putDirectIndex(exec, i++, constructInternalProperty(vm, exec, propertyName, propertyValue));
        RETURN_IF_EXCEPTION(scope, {});
    }

    RELEASE_AND_RETURN(scope, array);
}

JSValue BunInjectedScriptHost::getInternalProperties(VM& vm, JSGlobalObject* exec, JSC::JSValue value)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (auto* worker = JSWorker::toWrapped(vm, value)) {
        unsigned index = 0;
        auto* array = constructEmptyArray(exec, nullptr);
        RETURN_IF_EXCEPTION(scope, {});

        String name = worker->name();
        if (!name.isEmpty()) {
            array->putDirectIndex(exec, index++, constructInternalProperty(vm, exec, "name"_s, jsString(vm, WTF::move(name))));
            RETURN_IF_EXCEPTION(scope, {});
        }

        array->putDirectIndex(exec, index++, constructInternalProperty(vm, exec, "terminated"_s, jsBoolean(worker->wasTerminated())));
        RETURN_IF_EXCEPTION(scope, {});

        auto* listeners = objectForEventTargetListeners(vm, exec, worker);
        RETURN_IF_EXCEPTION(scope, {});
        if (listeners)
            array->putDirectIndex(exec, index++, constructInternalProperty(vm, exec, "listeners"_s, listeners));

        RETURN_IF_EXCEPTION(scope, {});
        return array;
    }

    if (value.isCell()) {
        JSC::JSCell* cell = value.asCell();
        JSC::JSType type = cell->type();

#if OS(WINDOWS)
        if (type == ProxyObjectType && isProcessEnv(exec, asObject(cell))) {
            auto* env = asObject(cell);
            PropertyNameArrayBuilder names(vm, PropertyNameMode::Strings, PrivateSymbolMode::Exclude);
            env->methodTable()->getOwnPropertyNames(env, exec, names, DontEnumPropertiesMode::Exclude);
            RETURN_IF_EXCEPTION(scope, {});
            auto* copy = constructEmptyObject(exec);
            for (const auto& name : names) {
                JSValue variable = env->get(exec, name);
                RETURN_IF_EXCEPTION(scope, {});
                copy->putDirectMayBeIndex(exec, name, variable);
                RETURN_IF_EXCEPTION(scope, {});
            }
            auto* array = constructEmptyArray(exec, nullptr);
            RETURN_IF_EXCEPTION(scope, {});
            array->putDirectIndex(exec, 0, constructInternalProperty(vm, exec, "environment"_s, copy));
            RETURN_IF_EXCEPTION(scope, {});
            return array;
        }
#endif

        if (type == JSDOMWrapperType) {
            if (auto* headers = dynamicDowncast<JSFetchHeaders>(value)) {
                auto* array = constructEmptyArray(exec, nullptr);
                RETURN_IF_EXCEPTION(scope, {});
                JSValue internalProperties = WebCore::getInternalProperties(vm, exec, headers);
                RETURN_IF_EXCEPTION(scope, {});
                constructDataProperties(vm, exec, array, internalProperties);
                RETURN_IF_EXCEPTION(scope, {});
                return array;
            }

            if (auto* formData = dynamicDowncast<JSDOMFormData>(value)) {
                auto* array = constructEmptyArray(exec, nullptr);
                RETURN_IF_EXCEPTION(scope, {});
                JSValue internalProperties = WebCore::getInternalProperties(vm, exec, formData);
                RETURN_IF_EXCEPTION(scope, {});
                constructDataProperties(vm, exec, array, internalProperties);
                RETURN_IF_EXCEPTION(scope, {});
                return array;
            }

        } else if (type == JSAsJSONType) {
            if (auto* params = dynamicDowncast<JSURLSearchParams>(value)) {
                auto* array = constructEmptyArray(exec, nullptr);
                RETURN_IF_EXCEPTION(scope, {});
                JSValue internalProperties = WebCore::getInternalProperties(vm, exec, params);
                RETURN_IF_EXCEPTION(scope, {});
                constructDataProperties(vm, exec, array, internalProperties);
                RETURN_IF_EXCEPTION(scope, {});
                return array;
            }

            if (auto* cookie = dynamicDowncast<JSCookie>(value)) {
                auto* array = constructEmptyArray(exec, nullptr);
                RETURN_IF_EXCEPTION(scope, {});
                JSValue internalProperties = WebCore::getInternalProperties(vm, exec, cookie);
                RETURN_IF_EXCEPTION(scope, {});
                constructDataProperties(vm, exec, array, internalProperties);
                RETURN_IF_EXCEPTION(scope, {});
                return array;
            }

            if (auto* cookieMap = dynamicDowncast<JSCookieMap>(value)) {
                auto* array = constructEmptyArray(exec, nullptr);
                RETURN_IF_EXCEPTION(scope, {});
                JSValue internalProperties = WebCore::getInternalProperties(vm, exec, cookieMap);
                RETURN_IF_EXCEPTION(scope, {});
                constructDataProperties(vm, exec, array, internalProperties);
                RETURN_IF_EXCEPTION(scope, {});
                return array;
            }
        }
    }

    if (auto* eventTarget = JSEventTarget::toWrapped(vm, value)) {
        unsigned index = 0;
        auto* array = constructEmptyArray(exec, nullptr);
        RETURN_IF_EXCEPTION(scope, {});

        auto* listeners = objectForEventTargetListeners(vm, exec, eventTarget);
        RETURN_IF_EXCEPTION(scope, {});
        if (listeners) {
            array->putDirectIndex(exec, index++, constructInternalProperty(vm, exec, "listeners"_s, listeners));
            RETURN_IF_EXCEPTION(scope, {});
        }

        return array;
    }

    return {};
}

}
