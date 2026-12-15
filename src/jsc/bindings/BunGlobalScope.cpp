
#include "root.h"
#include "ZigGlobalObject.h"
#include "BunGlobalScope.h"
#include "JavaScriptCore/VM.h"
#include "JavaScriptCore/VMGroup.h"
#include "JavaScriptCore/VMTraps.h"
#include "JavaScriptCore/VMTrapsInlines.h"
#include "JavaScriptCore/TypeError.h"
#include "BunClientData.h"

namespace Bun {

using namespace JSC;

bool GlobalScope::setPrototype(JSObject* object, JSGlobalObject* globalObject, JSValue prototype, bool shouldThrowIfCantSet)
{
    VM& vm = globalObject->vm();
    // Another thread could close a cycle between the check and the two stores.
    if (threadsEnabled() && !vm.group()->currentThreadHasStoppedOthers()) [[unlikely]] {
        bool didSet = false;
        vm.group()->runWithOtherThreadsStopped(vm, [&] { didSet = setPrototype(object, globalObject, prototype, shouldThrowIfCantSet); });
        return didSet;
    }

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
