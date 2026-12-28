
#include "root.h"
#include "ZigGlobalObject.h"
#include "BunGlobalScope.h"
#include "JavaScriptCore/VM.h"
#include "JavaScriptCore/VMTraps.h"
#include "JavaScriptCore/VMTrapsInlines.h"
#include "JavaScriptCore/TypeError.h"
#include "BunClientData.h"
#include "FormatStackTraceForJS.h"

namespace Bun {

using namespace JSC;

void GlobalScope::finishCreation(VM& vm)
{
    Base::finishCreation(vm);
    // Replaces JavaScriptCore's Error.captureStackTrace. Here, not in a subclass, so that every realm runs the same function, a node:vm context included.
    errorConstructor()->putDirectNativeFunction(vm, this, vm.propertyNames->captureStackTrace, 2, errorConstructorFuncCaptureStackTrace, ImplementationVisibility::Public, NoIntrinsic, PropertyAttribute::DontEnum | 0);
}

bool GlobalScope::setPrototype(JSObject* object, JSGlobalObject* globalObject, JSValue prototype, bool shouldThrowIfCantSet)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* proxy = uncheckedDowncast<GlobalScope>(object)->globalThis();

    if (proxy->getPrototypeDirect() == prototype)
        return true;

    // A prototype chain holds the global's proxy, which the cycle check in JSObject doesn't compare with.
    for (JSValue next = prototype; next.isObject() && asObject(next)->type() != ProxyObjectType; next = asObject(next)->getPrototypeDirect()) {
        if (next == proxy && object->isStructureExtensible())
            return typeError(globalObject, scope, shouldThrowIfCantSet, "cyclic __proto__ value"_s);
    }

    bool didSet = Base::setPrototype(object, globalObject, prototype, shouldThrowIfCantSet);
    RETURN_IF_EXCEPTION(scope, false);
    // The cycle check of any other object walks through the proxy's own prototype.
    if (didSet)
        proxy->setPrototypeDirect(vm, prototype);
    return didSet;
}

const JSC::ClassInfo GlobalScope::s_info = { "GlobalScope"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(GlobalScope) };

}
