#include "root.h"

#include "BunClientData.h"
#include "ErrorCode.h"
#include "InternalModuleRegistry.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/JSCInlines.h>

namespace Bun {

using namespace JSC;

// Unlike get(), it does not make the default one.
extern "C" [[ZIG_EXPORT(zero_is_throw)]] JSC::EncodedJSValue Bun__globalDispatcher(JSC::JSGlobalObject* globalObject, uint8_t version)
{
    auto& vm = getVM(globalObject);
    auto& name = WebCore::builtinNames(vm).globalDispatcherPublicName(version);
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!globalObject->isStructureExtensible() && DeclaredModuleLoad::canLoad(defaultGlobalObject(globalObject), InternalModuleRegistry::Field::InternalFetchDispatcher)) [[unlikely]] {
        JSValue fallbackOf = BUN_REQUIRE_INTERNAL_MODULE(defaultGlobalObject(globalObject), InternalFetchDispatcher, "%GlobalDispatchers%", "fallbackOf"_s);
        RETURN_IF_EXCEPTION(scope, {});
        auto argument = JSValue::encode(jsNumber(version));
        JSValue fallback = call(globalObject, fallbackOf, getCallData(fallbackOf), jsUndefined(), ArgList(&argument, 1));
        RETURN_IF_EXCEPTION(scope, {});
        if (fallback.isObject())
            return JSValue::encode(fallback);
    }
    unsigned attributes = 0;
    JSValue stored = globalObject->getDirect(vm, name, attributes);
    if (!(attributes & PropertyAttribute::AccessorOrCustomAccessorOrValue))
        return JSValue::encode(stored ? stored : jsUndefined());
    JSValue dispatcher = globalObject->get(globalObject, name);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(dispatcher);
}

extern "C" [[ZIG_EXPORT(zero_is_throw)]] JSC::EncodedJSValue Bun__requireRouteOfFetchDispatcher(JSC::JSGlobalObject* globalObject)
{
    if (!DeclaredModuleLoad::canLoad(defaultGlobalObject(globalObject), InternalModuleRegistry::Field::InternalFetchDispatcher)) [[unlikely]] {
        auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
        return throwError(globalObject, scope, ErrorCode::ERR_MODULE_NOT_FOUND, withAOTErrorNote("fetch() cannot call the global dispatcher: the code for it isn't in this executable. Write Symbol.for(\"undici.globalDispatcher.1\") somewhere in your program to keep it."_s));
    }
    return JSValue::encode(BUN_REQUIRE_INTERNAL_MODULE(defaultGlobalObject(globalObject), InternalFetchDispatcher, "%GlobalDispatchers%", "routeOf"_s));
}

extern "C" [[ZIG_EXPORT(zero_is_throw)]] JSC::EncodedJSValue Bun__requireCarryOfFetchDispatcher(JSC::JSGlobalObject* globalObject)
{
    return JSValue::encode(BUN_REQUIRE_INTERNAL_MODULE(defaultGlobalObject(globalObject), InternalFetchDispatcher, "%GlobalDispatchers%", "carry"_s));
}

} // namespace Bun
