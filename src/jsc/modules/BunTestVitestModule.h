
#include "BunCompiledModules.h"
#include "BunPlugin.h"
#include "ImportMetaObject.h"
#include "ModuleGraph.h"
#include <JavaScriptCore/JSNativeStdFunction.h>

extern "C" JSC::EncodedJSValue Bun__Jest__vitestModuleObject(Zig::GlobalObject*);
extern "C" BunString Bun__VM__fileThatFindsChai(void* bunVM);

namespace Zig {
static JSC::EncodedJSValue readExportOfChai(Zig::GlobalObject* globalObject, const String& testFile, const JSC::Identifier& name)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    BunString from = Bun::toString(testFile);
    JSValue resolved = JSValue::decode(Bun__resolveSyncWithSourceIfExists(globalObject, JSValue::encode(jsNontrivialString(vm, "chai"_s)), &from, true));
    RETURN_IF_EXCEPTION(scope, {});
    if (resolved.isUndefined())
        return JSValue::encode(jsUndefined());
#if ENABLE(AOT)
    Bun::willRequire(globalObject, resolved);
    RETURN_IF_EXCEPTION(scope, {});
#endif
    String key = resolved.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    // The value is read once for all files, so it can't be the mock of one of them.
    JSValue chai = Bun::requireActualModule(globalObject, testFile, key);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, JSValue::encode(chai.get(globalObject, name)));
}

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

    String testFile = Bun__VM__fileThatFindsChai(globalObject->bunVM()).transferToWTFString();
    if (testFile.isEmpty())
        return nullptr;

    // Most files never use chai, so it loads when one of these names is read.
    auto* exportsOfChai = JSC::constructEmptyObject(vm, globalObject->nullPrototypeObjectStructure());
    for (auto text : { "assert"_s, "should"_s }) {
        auto name = JSC::Identifier::fromString(vm, text);
        // A preload may have put its own on the module object.
        if (exportNames.contains(name))
            continue;
        // Not a custom accessor: compiled code reads those in the middle of a link, where no module can load.
        auto* getter = JSC::JSNativeStdFunction::create(vm, globalObject, 0, text, [testFile, name](JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame*) {
            auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
            auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
            auto value = readExportOfChai(globalObject, testFile, name);
            // An import of the name reports why chai didn't load. Code that only lists the exports of "vitest" doesn't fail on it.
            if (scope.exception() && !Bun::testFileModuleLoader(globalObject)->innermostLinkPreparation() && scope.tryClearException())
                return JSValue::encode(jsUndefined());
            RELEASE_AND_RETURN(scope, value);
        });
        exportsOfChai->putDirectAccessor(globalObject, name, JSC::GetterSetter::create(vm, globalObject, getter, nullptr), JSC::PropertyAttribute::Accessor | 0);
        exportNames.append(name);
        exportValues.append(JSValue());
    }
    return exportsOfChai;
}

} // namespace Zig
