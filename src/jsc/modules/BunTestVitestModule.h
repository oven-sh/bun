
#include "BunCompiledModules.h"
#include "BunPlugin.h"
#include <JavaScriptCore/JSNativeStdFunction.h>

extern "C" JSC::EncodedJSValue Bun__Jest__vitestModuleObject(Zig::GlobalObject*);
extern "C" BunString Bun__VM__pathOfChai(void* bunVM);

namespace Zig {
// `import "vitest"` resolves to this under `bun test`. Not inlined for the same reason as generateNativeModule_BunTest().
NEVER_INLINE JSC::JSObject* generateNativeModule_BunTestVitest(
    JSC::JSGlobalObject* lexicalGlobalObject,
    JSC::Identifier moduleKey,
    Vector<JSC::Identifier, 4>& exportNames,
    JSC::MarkedArgumentBuffer& exportValues)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto globalObject = uncheckedDowncast<Zig::GlobalObject>(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue object = JSValue::decode(Bun__Jest__vitestModuleObject(globalObject));
    RETURN_IF_EXCEPTION(scope, nullptr);
    exportTestModuleObject(lexicalGlobalObject, object.getObject(), exportNames, exportValues);
    RETURN_IF_EXCEPTION(scope, nullptr);

    String chai = Bun__VM__pathOfChai(globalObject->bunVM()).transferToWTFString();
    if (chai.isEmpty())
        return nullptr;

    // Most files never use chai, so it loads when one of these names is read. As in Vitest, a mock of chai doesn't replace them.
    auto* exportsOfChai = JSC::constructEmptyObject(vm, globalObject->nullPrototypeObjectStructure());
    for (auto text : { "assert"_s, "should"_s }) {
        auto name = JSC::Identifier::fromString(vm, text);
        // A preload may have put its own on the module object.
        if (exportNames.contains(name))
            continue;
        // Not a custom accessor: compiled code reads those in the middle of a link, where no module can load.
        auto* getter = JSC::JSNativeStdFunction::create(vm, globalObject, 0, text, [chai, name](JSC::JSGlobalObject* globalObject, JSC::CallFrame*) {
            auto& vm = JSC::getVM(globalObject);
            auto scope = DECLARE_THROW_SCOPE(vm);
#if ENABLE(AOT)
            Bun::willRequire(globalObject, jsString(vm, chai));
            RETURN_IF_EXCEPTION(scope, JSC::EncodedJSValue());
#endif
            JSValue exports = Bun::requireActualModule(defaultGlobalObject(globalObject), chai, chai);
            RETURN_IF_EXCEPTION(scope, JSC::EncodedJSValue());
            RELEASE_AND_RETURN(scope, JSValue::encode(exports.get(globalObject, name)));
        });
        exportsOfChai->putDirectAccessor(globalObject, name, JSC::GetterSetter::create(vm, globalObject, getter, nullptr), JSC::PropertyAttribute::Accessor | 0);
        exportNames.append(name);
        exportValues.append(JSValue());
    }
    return exportsOfChai;
}

} // namespace Zig
