#include "root.h"

#include "ZigGlobalObject.h"
#include "Undici.h"
#include "WebCoreJSBuiltins.h"
#include <JavaScriptCore/AOTBuiltinModules.h>

namespace Bun {

using namespace JSC;

// Every copy of undici takes its default dispatcher from these two symbols, and stores one of its own where it finds none.
bool getOwnSymbolSlot(Zig::GlobalObject* globalObject, JSGlobalObject* lexicalGlobalObject, PropertyName propertyName, PropertySlot& slot)
{
    if (GlobalScope::getOwnPropertySlot(globalObject, lexicalGlobalObject, propertyName, slot))
        return true;
    auto* symbol = static_cast<WTF::SymbolImpl*>(propertyName.uid());
    if (!symbol->symbolRegistry() || !(WTF::equal(symbol, "undici.globalDispatcher.1"_s) || WTF::equal(symbol, "undici.globalDispatcher.2"_s)))
        return false;
    // Not for defineProperty() or an assignment, which bring their own.
    if (slot.internalMethodType() != PropertySlot::InternalMethodType::Get && slot.internalMethodType() != PropertySlot::InternalMethodType::HasProperty)
        return false;
    if (!globalObject->isStructureExtensible())
        return false;

    auto& vm = getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* getDefault = JSFunction::create(vm, globalObject, WebCore::globalDispatcherGetDefaultCodeGenerator(vm), globalObject);
    JSValue dispatcher = AOT::isFunctionDisallowed(getDefault) ? jsUndefined() : call(globalObject, getDefault, getCallData(getDefault), jsUndefined(), ArgList());
    RETURN_IF_EXCEPTION(scope, false);
    if (globalObject->isStructureExtensible() && !globalObject->getDirect(vm, propertyName))
        globalObject->putDirect(vm, propertyName, dispatcher, static_cast<unsigned>(PropertyAttribute::DontEnum));
    RELEASE_AND_RETURN(scope, GlobalScope::getOwnPropertySlot(globalObject, lexicalGlobalObject, propertyName, slot));
}

}
