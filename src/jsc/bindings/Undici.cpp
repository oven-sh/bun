#include "Algo/Tuple.h"
#include "root.h"

#include "GeneratedDOMURL.h"
#include "GeneratedEvent.h"
#include "GeneratedEventTarget.h"
#include "JSDOMGlobalObjectInlines.h"
#include "ZigGlobalObject.h"

#include "GeneratedResponse.h"
#include "GeneratedFetchHeaders.h"
#include "GeneratedFormData.h"
#include "JavaScriptCore/ObjectConstructor.h"

#include "helpers.h"
#include "BunClientData.h"

#include "JavaScriptCore/AggregateError.h"
#include "JavaScriptCore/JSFunction.h"
#include "JSDOMFile.h"
#include "GeneratedWebSocket.h"
#include "GeneratedMessagePort.h"
#include <tuple>

namespace Bun {

using namespace JSC;
using namespace WebCore;

// Ensure overriding globals doesn't impact usages.
JSC::JSValue createUndiciInternalBinding(Zig::GlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto fields = std::make_tuple(
        Bun::Bindgen::constructorForClass<Bun::Bindgen::Generated::JSResponse>(globalObject),
        Bun::Bindgen::constructorForClass<Bun::Bindgen::Generated::JSRequest>(globalObject),
        Bun::Bindgen::Generated::JSHeaders::getConstructor(vm, globalObject),
        Bun::Bindgen::Generated::JSFormData::getConstructor(vm, globalObject),
        globalObject->JSDOMFileConstructor(),
        Bun::Bindgen::Generated::JSURL::getConstructor(vm, globalObject),
        Bindgen::Generated::JSAbortSignal::getConstructor(vm, globalObject),
        Bun::Bindgen::Generated::JSURLSearchParams::getConstructor(vm, globalObject),
        Bindgen::Generated::JSWebSocket::getConstructor(vm, globalObject),
        Bindgen::Generated::JSCloseEvent::getConstructor(vm, globalObject),
        Bindgen::Generated::JSErrorEvent::getConstructor(vm, globalObject),
        Bindgen::Generated::JSMessageEvent::getConstructor(vm, globalObject));

    auto* obj = constructEmptyObject(globalObject, globalObject->objectPrototype(),
        std::tuple_size_v<decltype(fields)>);

    bool hasException = false;
    Bun::Algo::Tuple::forEachIndexed(std::move(fields), [&](std::size_t index, auto&& field) {
        if (hasException)
            return;
        obj->putDirectIndex(globalObject, index, field);
        hasException = !!scope.exception();
    });
    RETURN_IF_EXCEPTION(scope, {});

    return obj;
}

}
