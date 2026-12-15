#include "ObjectModule.h"

#include "../bindings/BunCompiledModules.h"
#include "../bindings/JSCommonJSModule.h"
#include "../bindings/ModuleGraph.h"
#include <JavaScriptCore/InternalFieldTuple.h>
#include <JavaScriptCore/JSMapInlines.h>
#include <JavaScriptCore/JSSourceCode.h>
#include <JavaScriptCore/WeakHandleOwner.h>
#include <JavaScriptCore/WeakInlines.h>
#include <wtf/NeverDestroyed.h>

namespace Zig {

class SyntheticSourceOwner final : public JSC::WeakHandleOwner {
public:
    bool isReachableFromOpaqueRoots(JSC::Handle<JSC::Unknown>, void* sourceCode, JSC::AbstractSlotVisitor& visitor, ASCIILiteral* reason) final
    {
        if (reason) [[unlikely]]
            *reason = "JSSourceCode is alive"_s;
        return visitor.isMarked(sourceCode);
    }
};

static SyntheticSourceOwner& syntheticSourceOwner()
{
    static NeverDestroyed<SyntheticSourceOwner> owner;
    return owner.get();
}

// `generator` is called as a SyntheticModuleGenerator is, with the key of the module after the global object.
template<typename Generator>
static JSC::JSSourceCode* createSourceCode(JSC::VM& vm, JSC::JSValue source, Generator generator, const WTF::String& moduleKey, bool hasLiveExports)
{
    JSC::EnsureStillAliveScope stillAlive(source);

    auto handle = makeUniqueRefWithoutFastMallocCheck<JSC::Weak<JSC::JSCell>>();
    JSC::Weak<JSC::JSCell>& weak = handle.get();
    Ref provider = JSC::SyntheticSourceProvider::createWithLazyExports(
        [source, generator = WTF::move(generator), handle = WTF::move(handle)](JSC::JSGlobalObject* globalObject, JSC::Identifier moduleKey, Vector<JSC::Identifier, 4>& exportNames, JSC::MarkedArgumentBuffer& exportValues) -> JSC::JSObject* {
            RELEASE_ASSERT(!source.isCell() || handle->get() == source.asCell());
            return generator(source, globalObject, moduleKey, exportNames, exportValues);
        },
        JSC::SourceOrigin(), moduleKey);
    if (hasLiveExports)
        provider->setModuleHasLiveExports();

    auto* sourceCode = JSC::JSSourceCode::create(vm, JSC::SourceCode(WTF::move(provider)));
    // `sourceCode` is the provider's only owner, so its destructor destroys this Weak before the cell's memory is reused.
    // That wouldn't hold for createDeferred(): SyntheticModuleRecord keeps that provider.
    if (source.isCell())
        weak = JSC::Weak<JSC::JSCell>(source.asCell(), &syntheticSourceOwner(), sourceCode);
    return sourceCode;
}

JSC::JSSourceCode* createSyntheticSourceCode(JSC::VM& vm, JSC::JSValue source, SyntheticModuleGenerator generator, const WTF::String& moduleKey, bool hasLiveExports)
{
    return createSourceCode(
        vm, source, [generator](JSC::JSValue source, JSC::JSGlobalObject* globalObject, const JSC::Identifier&, Vector<JSC::Identifier, 4>& exportNames, JSC::MarkedArgumentBuffer& exportValues) -> JSC::JSObject* {
            return generator(source, globalObject, exportNames, exportValues);
        },
        moduleKey, hasLiveExports);
}

JSC::JSSourceCode* createObjectModuleSourceCode(JSC::VM& vm, JSC::JSObject* object, const WTF::String& moduleKey)
{
    return createSyntheticSourceCode(vm, object, [](JSC::JSValue source, JSC::JSGlobalObject* lexicalGlobalObject, Vector<JSC::Identifier, 4>& exportNames, JSC::MarkedArgumentBuffer& exportValues) -> JSC::JSObject* {
        auto& vm = JSC::getVM(lexicalGlobalObject);
        auto throwScope = DECLARE_THROW_SCOPE(vm);
        GlobalObject* globalObject = defaultGlobalObject(lexicalGlobalObject);
        JSC::JSObject* object = source.getObject();

        PropertyNameArrayBuilder properties(vm, PropertyNameMode::Strings,
            PrivateSymbolMode::Exclude);
        object->methodTable()->getOwnPropertyNames(object, globalObject, properties, DontEnumPropertiesMode::Exclude);
        RETURN_IF_EXCEPTION(throwScope, nullptr);

        for (auto& entry : properties.releaseData()->propertyNameVector()) {
            JSValue value = object->get(globalObject, entry);
            RETURN_IF_EXCEPTION(throwScope, nullptr);
            exportNames.append(entry);
            exportValues.append(value);
        }
        return nullptr; }, moduleKey);
}

static JSC::JSObject* generateDefaultExport(JSC::JSValue value, JSC::JSGlobalObject* globalObject, Vector<JSC::Identifier, 4>& exportNames, JSC::MarkedArgumentBuffer& exportValues)
{
    auto& vm = JSC::getVM(globalObject);
    exportNames.append(vm.propertyNames->defaultKeyword);
    exportValues.append(value);
    exportNames.append(vm.propertyNames->__esModule);
    exportValues.append(jsBoolean(true));
    return nullptr;
}

// `parsed` is what the loader has made of the file for the import. `required` is what require() has made of the same file,
// or empty: the default export in place of `parsed` then.
static JSC::JSObject* generateDataModule(JSC::JSValue parsed, JSC::JSValue required, NamedExports namedExports, JSC::JSGlobalObject* globalObject, Vector<JSC::Identifier, 4>& exportNames, JSC::MarkedArgumentBuffer& exportValues)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue value = required ? required : parsed;
    // JSON can become strings, null, numbers, booleans so we must handle "export default 123"
    if (namedExports == NamedExports::No || !parsed.isObject() || JSC::isJSArray(parsed))
        RELEASE_AND_RETURN(scope, generateDefaultExport(value, globalObject, exportNames, exportValues));

    JSC::JSObject* object = parsed.getObject();
    PropertyNameArrayBuilder properties(vm, PropertyNameMode::Strings,
        PrivateSymbolMode::Exclude);
    object->getPropertyNames(globalObject, properties, DontEnumPropertiesMode::Exclude);
    RETURN_IF_EXCEPTION(scope, nullptr);

    exportNames.append(vm.propertyNames->defaultKeyword);
    exportValues.append(value);

    for (auto& entry : properties) {
        if (entry == vm.propertyNames->defaultKeyword) {
            continue;
        }

        exportNames.append(entry);

        JSValue member = object->get(globalObject, entry);
        RETURN_IF_EXCEPTION(scope, nullptr);
        // The names hold what the file says, as if the import had come first.
        if (required && required.isObject() && member.isObject()) [[unlikely]] {
            JSValue handedOut = required.get(globalObject, entry);
            RETURN_IF_EXCEPTION(scope, nullptr);
            if (handedOut.isObject())
                member = handedOut;
        }
        exportValues.append(member);
    }
    return nullptr;
}

// Whether a compiled program may hold the file that `graph` loads: it keeps what require() has made of its files itself, and not in a require map.
static bool mayBeHeldByCompiledProgram(Bun::JSModuleGraph* graph)
{
    return !graph && Bun::hasCompiledModules();
}

// What require() has made of the file under `key` with the loader that the path of the file names, if `requireMap` has it,
// or if the compiled program has it.
static JSValue requiredValueOfFile(GlobalObject* globalObject, Bun::JSModuleGraph* graph, JSC::JSValue key, const WTF::String& moduleKey)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue entry = Bun::requireMapOf(globalObject, graph)->get(globalObject, key);
    RETURN_IF_EXCEPTION(scope, {});
    auto* module = dynamicDowncast<Bun::JSCommonJSModule>(entry);
    if (module && module->hasEvaluated && module->holdsValueOfFile)
        RELEASE_AND_RETURN(scope, module->exportsObject());
    if (mayBeHeldByCompiledProgram(graph)) [[unlikely]]
        RELEASE_AND_RETURN(scope, Bun::valueOfCompiledFileThatRequireMade(globalObject, moduleKey));
    return {};
}

// Makes the exports of the module of a file of data whose default export is what require() of the file returns.
struct DataModuleGenerator {
    // The Bun.ModuleGraph whose loader has fetched the file, or null for the global object's.
    JSC::Weak<Bun::JSModuleGraph> graph;
    // JSVMClientData::valuesOfFilesRequired() at the fetch.
    uint32_t valuesOfFilesRequired;
    NamedExports namedExports;
    // The source is both values, of the loader and of require(): the fetch has found the second.
    bool hasRequiredValue { false };

    JSC::JSObject* operator()(JSC::JSValue source, JSC::JSGlobalObject* lexicalGlobalObject, const JSC::Identifier& moduleKey, Vector<JSC::Identifier, 4>& exportNames, JSC::MarkedArgumentBuffer& exportValues) const
    {
        auto& vm = JSC::getVM(lexicalGlobalObject);
        auto scope = DECLARE_THROW_SCOPE(vm);
        JSValue parsed = source;
        JSValue required;
        if (hasRequiredValue) {
            auto* values = uncheckedDowncast<JSC::InternalFieldTuple>(source);
            parsed = values->getInternalField(0);
            required = values->getInternalField(1);
        }
        // A require() of a file of data has ended since the fetch. It may have been of this file.
        if (WebCore::clientData(vm)->valuesOfFilesRequired() != valuesOfFilesRequired || mayBeHeldByCompiledProgram(graph.get())) [[unlikely]] {
            GlobalObject* globalObject = defaultGlobalObject(lexicalGlobalObject);
            JSValue requiredSince = requiredValueOfFile(globalObject, graph.get(), JSC::identifierToJSValue(vm, moduleKey), moduleKey.string());
            RETURN_IF_EXCEPTION(scope, nullptr);
            if (requiredSince)
                required = requiredSince;
        }
        RELEASE_AND_RETURN(scope, generateDataModule(parsed, required, namedExports, lexicalGlobalObject, exportNames, exportValues));
    }
};

JSC::JSSourceCode* createDataModuleSourceCode(GlobalObject* globalObject, JSC::JSValue value, NamedExports namedExports, RequireReturns requireReturns, Bun::JSModuleGraph* graph, JSC::JSString* key, const WTF::String& moduleKey)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (requireReturns == RequireReturns::Namespace) {
        if (namedExports == NamedExports::No)
            return createJSValueExportDefaultObjectSourceCode(vm, value, moduleKey);
        return createSyntheticSourceCode(vm, value, [](JSC::JSValue source, JSC::JSGlobalObject* globalObject, Vector<JSC::Identifier, 4>& exportNames, JSC::MarkedArgumentBuffer& exportValues) -> JSC::JSObject* { return generateDataModule(source, {}, NamedExports::OfObject, globalObject, exportNames, exportValues); }, moduleKey);
    }

    DataModuleGenerator generator { JSC::Weak<Bun::JSModuleGraph>(graph), WebCore::clientData(vm)->valuesOfFilesRequired(), namedExports };
    JSValue source = value;
    if (generator.valuesOfFilesRequired || mayBeHeldByCompiledProgram(graph)) [[unlikely]] {
        JSValue required = requiredValueOfFile(globalObject, graph, key, moduleKey);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (required) {
            source = JSC::InternalFieldTuple::create(vm, globalObject->internalFieldTupleStructure(), value, required);
            generator.hasRequiredValue = true;
        }
    }
    auto* sourceCode = createSourceCode(vm, source, WTF::move(generator), moduleKey, false);
    sourceCode->sourceCode().provider()->setModuleIsValue();
    return sourceCode;
}

JSC::JSSourceCode* createJSValueExportDefaultObjectSourceCode(JSC::VM& vm, JSC::JSValue value, const WTF::String& moduleKey)
{
    return createSyntheticSourceCode(vm, value, generateDefaultExport, moduleKey);
}

JSC::JSSourceCode* createJSValueExportDefaultOnlySourceCode(GlobalObject* globalObject, JSC::JSValue value, WTF::String&& sourceURL)
{
    return createSyntheticSourceCode(globalObject->vm(), value, [](JSC::JSValue source, JSC::JSGlobalObject* globalObject, Vector<JSC::Identifier, 4>& exportNames, JSC::MarkedArgumentBuffer& exportValues) -> JSC::JSObject* {
        exportNames.append(JSC::getVM(globalObject).propertyNames->defaultKeyword);
        exportValues.append(source);
        return nullptr; }, sourceURL);
}
} // namespace Zig
