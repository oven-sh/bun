#include "root.h"

#include "BunClientData.h"
#include "GeneratedEventTarget.h"
#include <JavaScriptCore/CustomGetterSetter.h>
#include <JavaScriptCore/ObjectConstructor.h>

namespace Bun::Bindgen::Generated {

using namespace JSC;

extern "C" SYSV_ABI EncodedJSValue Bun__EventTarget__weakHandlerSymbol(JSGlobalObject* globalObject)
{
    auto& vm = getVM(globalObject);
    return JSValue::encode(Symbol::create(vm, static_cast<SymbolImpl&>(*WebCore::builtinNames(vm).kWeakHandlerPrivateName().impl())));
}

static SymbolImpl::StaticSymbolImpl dependentSignalsSymbol { "kDependantSignals"_s };

JSC_DEFINE_CUSTOM_GETTER(jsAbortSignalGetter_dependentSignals, (JSGlobalObject * globalObject, EncodedJSValue thisValue, PropertyName))
{
    auto& vm = getVM(globalObject);
    auto* signal = dynamicDowncast<JSAbortSignal>(JSValue::decode(thisValue));
    if (!signal)
        return JSValue::encode(jsUndefined());
    auto* view = constructEmptyObject(globalObject, globalObject->objectPrototype(), 1);
    view->putDirect(vm, JSC::Identifiers::sizeAtom(), jsNumber(signal->countDependents()));
    return JSValue::encode(view);
}

void JSAbortSignal::exposeDependents(JSGlobalObject* globalObject)
{
    auto& vm = getVM(globalObject);
    if (vm.hasCompiledCode() || !isStructureExtensible())
        return;
    PropertyName name { &static_cast<SymbolImpl&>(dependentSignalsSymbol) };
    if (!getDirect(vm, name))
        putDirectCustomAccessor(vm, name, CustomGetterSetter::create(vm, jsAbortSignalGetter_dependentSignals, nullptr), PropertyAttribute::DontEnum | PropertyAttribute::ReadOnly | PropertyAttribute::CustomAccessor);
}

}
