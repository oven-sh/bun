#include "ModuleHooks.h"
#include "NodeCommandLine.h"

#include "BunString.h"
#include "ErrorCode.h"
#include "ImportMetaObject.h"
#include "InternalModuleRegistry.h"
#include "PathInlines.h"
#include "ZigGlobalObject.h"
#include "helpers.h"
#include <JavaScriptCore/AbstractModuleRecord.h>
#include <JavaScriptCore/Completion.h>
#include <JavaScriptCore/JSModuleLoader.h>
#include <JavaScriptCore/JSSourceCode.h>
#include <JavaScriptCore/JSModuleNamespaceObject.h>
#include <JavaScriptCore/JSModuleRecord.h>
#include <JavaScriptCore/ModuleProgramCodeBlock.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/ModuleRegistryEntry.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <wtf/Scope.h>
#include <wtf/SetForScope.h>

extern "C" bool Bun__NODE_NO_WARNINGS();
extern "C" bool Bun__Node__ProcessNoWarnings;
extern "C" void Bun__VM__didAbandonImport(void* bunVM);
extern "C" void Bun__VM__setHasModuleHooks(void* bunVM, bool);
extern "C" void* Bun__VM__replaceResolverConditions(void* bunVM, const BunString* conditions, size_t length);
extern "C" void Bun__VM__restoreResolverConditions(void* bunVM, void* previous);
extern "C" JSC::EncodedJSValue Bun__VM__resolverConditions(JSC::JSGlobalObject*);
extern "C" uint8_t Bun__defaultLoaderForPath(JSC::JSGlobalObject*, const BunString* path, bool isRequire);
extern "C" bool Bun__hasImportSuffix(JSC::JSGlobalObject*, const BunString* key);
extern "C" int32_t Bun__onLoadNamespaceLength(const BunString* key);
extern "C" bool Bun__hasOnLoad(Zig::GlobalObject*, const BunString* namespaceString, const BunString* path);
extern "C" bool Bun__resolveWithOnResolve(ErrorableString* result, JSC::JSGlobalObject* global, const BunString* specifier, const BunString* from, Bun::OwnedString* query, bool loads);

namespace Bun {

using namespace JSC;

static JSValue callMember(JSGlobalObject* globalObject, JSValue object, ASCIILiteral name, const ArgList& args)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue function = object.get(globalObject, Identifier::fromString(vm, name));
    RETURN_IF_EXCEPTION(scope, {});
    JSValue result = call(globalObject, function, getCallData(function), jsUndefined(), args);
    RETURN_IF_EXCEPTION(scope, {});
    return result;
}

static JSValue callHook(Zig::GlobalObject* globalObject, ASCIILiteral name, const ArgList& args)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSValue result = callMember(globalObject, globalObject->moduleHooks(), name, args);
    RETURN_IF_EXCEPTION(scope, {});
    return result.isUndefined() ? JSValue() : result;
}

JSValue callInternalModuleExport(JSGlobalObject* lexicalGlobalObject, InternalModuleRegistry::Field module, ASCIILiteral name, const ArgList& args)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSValue exports = DeclaredModuleLoad::requireNamedAtRunTime(globalObject, module, ErrorCode::MODULE_NOT_FOUND);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, callMember(globalObject, exports, name, args));
}

JSValue callCommandLineModuleExport(JSGlobalObject* lexicalGlobalObject, InternalModuleRegistry::Field module, ASCIILiteral name, const ArgList& args)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSValue exports = DeclaredModuleLoad::requireForCommandLine(globalObject, module);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, callMember(globalObject, exports, name, args));
}

JSValue setUpModuleHooksThread(Zig::GlobalObject* globalObject)
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* exports = asObject(globalObject->internalModuleRegistry()->internalField(InternalModuleRegistry::NodeWorkerThreads).get());
    auto workerDataName = Identifier::fromString(vm, "workerData"_s);
    MarkedArgumentBuffer args;
    args.append(exports->get(globalObject, workerDataName));
    RETURN_IF_EXCEPTION(scope, {});
    exports->putDirect(vm, workerDataName, jsNull());
    exports->putDirect(vm, Identifier::fromString(vm, "parentPort"_s), jsNull());
    exports->putDirect(vm, Identifier::fromString(vm, "isInternalThread"_s), jsBoolean(true));
    globalObject->isModuleHooksThread = true;
    RELEASE_AND_RETURN(scope, callInternalModuleExport(globalObject, InternalModuleRegistry::InternalModulesHooksThread, "setUpThread"_s, args));
}

// (key, source, url): `source` is run as it is written.
JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(jsFunctionEvaluateModuleSource, __attribute__((minsize)), (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    String key = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    auto identifier = Identifier::fromString(vm, key);
    auto* loader = globalObject->moduleLoader();
    if (!callFrame->argument(1).isUndefined()) {
        String source = callFrame->argument(1).toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        String href = callFrame->argument(2).isString() ? callFrame->argument(2).toWTFString(globalObject) : String();
        RETURN_IF_EXCEPTION(scope, {});
        WTF::URL url = !href.isNull() ? WTF::URL(href.impl()) : key.startsWith("data:"_s) ? WTF::URL(key.impl())
                                                                                          : WTF::URL::fileURLWithFileSystemPath(key);
        auto* code = JSSourceCode::create(vm, makeSource(source, SourceOrigin(url), SourceTaintedOrigin::Untainted, key, TextPosition(), SourceProviderSourceType::Module));
        loader->provideFetch(globalObject, identifier, ScriptFetchParameters::Type::JavaScript, code);
        RETURN_IF_EXCEPTION(scope, {});
    }
    RELEASE_AND_RETURN(scope, JSValue::encode(loader->requestImportModuleForKey(globalObject, identifier, Identifier(), nullptr, nullptr)));
}

// (source, url)
JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(jsFunctionEvaluateClassicScript, __attribute__((minsize)), (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    String source = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    String url = callFrame->argument(1).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    NakedPtr<JSC::Exception> exception;
    JSC::evaluate(globalObject, makeSource(source, SourceOrigin(WTF::URL(url.impl())), SourceTaintedOrigin::Untainted, url), JSValue(), exception);
    RETURN_IF_EXCEPTION(scope, {});
    if (exception)
        throwException(globalObject, scope, exception.get());
    return JSValue::encode(jsUndefined());
}

JSValue createEvaluateSourceBinding(Zig::GlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    auto* binding = constructEmptyObject(globalObject, globalObject->objectPrototype(), 2);
    auto add = [&](ASCIILiteral name, NativeFunction function) {
        binding->putDirect(vm, Identifier::fromString(vm, name), JSFunction::create(vm, globalObject, 2, name, function, ImplementationVisibility::Private));
    };
    add("evaluateModule"_s, jsFunctionEvaluateModuleSource);
    add("evaluateScript"_s, jsFunctionEvaluateClassicScript);
    return binding;
}

JSObject* wrappedWasmModuleSource(Zig::GlobalObject* globalObject, const String& key, AbstractModuleRecord* record)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    MarkedArgumentBuffer args;
    args.append(jsString(vm, key.impl()));
    if (auto* wrapper = dynamicDowncast<JSModuleRecord>(record); wrapper && wrapper->status() >= CyclicModuleRecord::Status::Evaluating) {
        auto* moduleNamespace = wrapper->getModuleNamespace(globalObject);
        RETURN_IF_EXCEPTION(scope, nullptr);
        args.append(moduleNamespace);
    }
    JSValue source = callInternalModuleExport(globalObject, InternalModuleRegistry::InternalModulesEsmSourcePhase, "loadModuleSourceObject"_s, args);
    RETURN_IF_EXCEPTION(scope, nullptr);
    return source.getObject();
}

static bool mayBeWasm(StringView key)
{
    if (key.startsWith("data:"_s))
        return key.substring(5).startsWith("application/wasm"_s);
    if (!isAbsolutePath(key.toStringWithoutCopying()))
        return false;
    key = key.left(key.find('?'));
    size_t dot = key.reverseFind('.');
    return key.endsWith(".wasm"_s) || dot == notFound || key.find(PLATFORM_SEP, dot) != notFound;
}

__attribute__((minsize)) NEVER_INLINE JSValue wrapWasmModule(Zig::GlobalObject* globalObject, JSString* key, JSValue source)
{
    BUN_REMOVABLE_DEFINITION(Tools, wrapWasmModule);
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    if (source.isUndefined()) {
        auto view = key->view(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        if (!mayBeWasm(view)) [[likely]]
            return {};
    }
    MarkedArgumentBuffer args;
    args.append(key);
    args.append(source);
    JSValue result = callInternalModuleExport(globalObject, InternalModuleRegistry::InternalModulesEsmSourcePhase, "wrapWasmModule"_s, args);
    RETURN_IF_EXCEPTION(scope, {});
    return result.isUndefined() ? JSValue() : result;
}

void initializeWasmWrapperImportMeta(Zig::GlobalObject* globalObject, JSValue key, JSObject* importMeta, JSModuleRecord* record)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSValue sourcePhase = globalObject->internalModuleRegistry()->internalField(InternalModuleRegistry::InternalModulesEsmSourcePhase).get();
    if (!sourcePhase || !sourcePhase.isObject()) [[likely]]
        return;
    auto* moduleNamespace = record->getModuleNamespace(globalObject);
    RETURN_IF_EXCEPTION(scope, );
    MarkedArgumentBuffer args;
    args.append(key);
    args.append(importMeta);
    args.append(moduleNamespace);
    scope.release();
    callMember(globalObject, asObject(sourcePhase), "initializeImportMeta"_s, args);
}

extern "C" EncodedJSValue Bun__resolveWithPackageMap(JSGlobalObject* lexicalGlobalObject, EncodedJSValue map, const BunString* specifier, EncodedJSValue referrer, bool isESM)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSValue resolve = DeclaredModuleLoad::requireNamedAtRunTime(globalObject, InternalModuleRegistry::InternalModulesPackageMap, ErrorCode::MODULE_NOT_FOUND);
    RETURN_IF_EXCEPTION(scope, {});
    MarkedArgumentBuffer args;
    args.append(JSValue::decode(map));
    args.append(jsString(globalObject->vm(), specifier->toWTFString().impl()));
    args.append(JSValue::decode(referrer));
    args.append(jsBoolean(isESM));
    JSValue path = call(globalObject, resolve, getCallData(resolve), jsUndefined(), args);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(path);
}

static JSObject* attributesToJS(JSGlobalObject* globalObject, ScriptFetchParameters* parameters)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* attributes = constructEmptyObject(vm, globalObject->nullPrototypeObjectStructure());
    if (!parameters)
        return attributes;
    for (auto& entry : parameters->attributes()) {
        attributes->putDirectMayBeIndex(globalObject, Identifier::fromUid(vm, entry.key.get()), jsString(vm, entry.value.impl()));
        RETURN_IF_EXCEPTION(scope, nullptr);
    }
    switch (parameters->type()) {
    case ScriptFetchParameters::Type::HostDefined:
        attributes->putDirect(vm, JSC::Identifiers::typeAtom(), jsString(vm, parameters->hostDefinedImportType().impl()));
        break;
    case ScriptFetchParameters::Type::JSON:
        attributes->putDirect(vm, JSC::Identifiers::typeAtom(), jsNontrivialString(vm, "json"_s));
        break;
    case ScriptFetchParameters::Type::WebAssembly:
        attributes->putDirect(vm, JSC::Identifiers::typeAtom(), jsNontrivialString(vm, "webassembly"_s));
        break;
    default:
        break;
    }
    return attributes;
}

NEVER_INLINE JSValue resolveImportWithHooks(Zig::GlobalObject* globalObject, JSModuleLoader* loader, JSValue specifier, JSValue referrer)
{
    BUN_REMOVABLE_DEFINITION(NodeModuleHooks, resolveImportWithHooks);
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    // The engine does not hand over the attributes of the request that it resolves.
    RefPtr<ScriptFetchParameters> parameters;
    if (specifier.isString() && referrer && referrer.isString()) {
        auto referrerKey = asString(referrer)->toIdentifier(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        auto specifierKey = asString(specifier)->toIdentifier(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        auto* entry = loader->registryEntry(referrerKey);
        if (auto* record = entry ? entry->record() : nullptr) {
            for (auto& request : record->requestedModules()) {
                if (request.m_specifier != specifierKey)
                    continue;
                parameters = request.m_attributes;
                ModuleMapKey key { specifierKey.impl(), request.type() };
                if (!record->resolvedRequests().contains(key) && !record->loadedModules().contains(key))
                    break;
            }
        }
    }

    JSObject* attributes = attributesToJS(globalObject, parameters.get());
    RETURN_IF_EXCEPTION(scope, {});
    MarkedArgumentBuffer args;
    args.append(specifier);
    args.append(referrer && referrer.isString() ? referrer : jsEmptyString(vm));
    args.append(attributes);
    args.append(jsBoolean(!vm.synchronousModuleQueue()));
    RELEASE_AND_RETURN(scope, callHook(globalObject, "resolveImport"_s, args));
}

NEVER_INLINE JSValue resolveImportCallWithHooks(Zig::GlobalObject* globalObject, JSString* specifier, const String& referrer, ScriptFetchParameters* parameters, ModulePhase phase)
{
    BUN_REMOVABLE_DEFINITION(NodeModuleHooks, resolveImportCallWithHooks);
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSObject* attributes = attributesToJS(globalObject, parameters);
    RETURN_IF_EXCEPTION(scope, {});
    MarkedArgumentBuffer args;
    args.append(specifier);
    args.append(jsString(globalObject->vm(), referrer.impl()));
    args.append(attributes);
    args.append(jsNumber(static_cast<int>(phase)));
    RELEASE_AND_RETURN(scope, callHook(globalObject, "resolveImportCall"_s, args));
}

NEVER_INLINE JSValue resolveImportMetaWithHooks(Zig::GlobalObject* globalObject, const String& specifier, const String& parentURL)
{
    BUN_REMOVABLE_DEFINITION(NodeModuleHooks, resolveImportMetaWithHooks);
    MarkedArgumentBuffer args;
    args.append(jsString(globalObject->vm(), specifier.impl()));
    args.append(jsString(globalObject->vm(), parentURL.impl()));
    return callHook(globalObject, "resolveImportMeta"_s, args);
}

NEVER_INLINE JSValue resolveRequireWithHooks(Zig::GlobalObject* globalObject, CallFrame* callFrame)
{
    BUN_REMOVABLE_DEFINITION(NodeModuleHooks, resolveRequireWithHooks);
    return callHook(globalObject, "resolveRequire"_s, ArgList(callFrame));
}

NEVER_INLINE JSValue loadImportWithHooks(Zig::GlobalObject* globalObject, JSString* key, ScriptFetchParameters* parameters, bool mayWait)
{
    BUN_REMOVABLE_DEFINITION(NodeModuleHooks, loadImportWithHooks);
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSObject* attributes = attributesToJS(globalObject, parameters);
    RETURN_IF_EXCEPTION(scope, {});
    MarkedArgumentBuffer args;
    args.append(key);
    args.append(attributes);
    args.append(jsBoolean(mayWait));
    RELEASE_AND_RETURN(scope, callHook(globalObject, "loadImport"_s, args));
}

NEVER_INLINE JSValue loadRequireWithHooks(Zig::GlobalObject* globalObject, JSValue key, bool isExtension)
{
    BUN_REMOVABLE_DEFINITION(NodeModuleHooks, loadRequireWithHooks);
    MarkedArgumentBuffer args;
    args.append(key);
    args.append(jsBoolean(isExtension));
    return callHook(globalObject, "loadRequire"_s, args);
}

NEVER_INLINE JSValue callSpecialRequireHook(Zig::GlobalObject* globalObject, JSValue require, JSValue filename)
{
    BUN_REMOVABLE_DEFINITION(NodeModuleHooks, callSpecialRequireHook);
    MarkedArgumentBuffer args;
    args.append(require);
    args.append(filename);
    return callHook(globalObject, "specialRequire"_s, args);
}

CodeString getLoadResultCode(Zig::GlobalObject* globalObject, JSValue result)
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* object = asObject(result);
    JSValue text = object->getDirect(vm, JSC::Identifiers::sourceAtom());
    if (!text.isString()) [[unlikely]] {
        throwTypeError(globalObject, scope, "The source of the module must be a string"_s);
        return {};
    }
    auto source = asString(text)->view(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    return {
        .string = Zig::toEncodedSlice(source.data),
        .value = source.owner,
        .loader = static_cast<BunLoaderType>(object->getDirect(vm, Identifier::fromString(vm, "loader"_s)).asInt32()),
        .moduleType = static_cast<uint8_t>(object->getDirect(vm, Identifier::fromString(vm, "moduleType"_s)).asInt32()),
        .isFromModuleHooks = true,
    };
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionSetModuleHooks, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    JSObject* hooks = callFrame->argument(0).getObject();
    globalObject->setModuleHooks(hooks);
    Bun__VM__setHasModuleHooks(globalObject->bunVM(), !!hooks);
    return JSValue::encode(jsUndefined());
}

// Answers a promise that never settles.
JSC_DEFINE_HOST_FUNCTION(jsFunctionAbandonImport, (JSGlobalObject * lexicalGlobalObject, CallFrame*))
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    Bun__VM__didAbandonImport(globalObject->bunVM());
    return JSValue::encode(JSPromise::create(globalObject->vm(), globalObject->promiseStructure()));
}

extern "C" [[ZIG_EXPORT(nothrow)]] NEVER_INLINE __attribute__((minsize)) void Bun__warnAboutUnsettledTopLevelAwaits(Zig::GlobalObject* globalObject)
{
    BUN_REMOVABLE_DEFINITION(NodeModuleHooks, Bun__warnAboutUnsettledTopLevelAwaits);
    BUN_REMOVABLE_DEFINITION(Tools, Bun__warnAboutUnsettledTopLevelAwaits);
    if (Bun__NODE_NO_WARNINGS() || Bun__Node__ProcessNoWarnings)
        return;
    auto& vm = globalObject->vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    MarkedArgumentBuffer suspended;
    for (auto& [key, entry] : globalObject->moduleLoader()->moduleMap()) {
        auto* record = dynamicDowncast<JSModuleRecord>(entry->record());
        if (record && record->status() == CyclicModuleRecord::Status::EvaluatingAsync && record->hasTLA() && !record->pendingAsyncDependencies().value_or(0))
            suspended.append(record);
    }
    suspended.overflowCheckNotNeeded();
    for (size_t i = 0; i < suspended.size(); i++) {
        auto* record = uncheckedDowncast<JSModuleRecord>(suspended.at(i));
        auto* executable = record->getOrMakeExecutable(globalObject);
        CLEAR_IF_EXCEPTION(scope);
        String key = record->moduleKey().string();
        String url = isAbsolutePath(key) ? URL::fileURLWithFileSystemPath(key).string() : key;
        String text = makeString(url, '\n');

        // The last jump table of a generator maps its state to where it resumes.
        auto* codeBlock = executable ? executable->codeBlock() : nullptr;
        JSValue state = record->internalField(AbstractModuleRecord::Field::State).get();
        if (codeBlock && state.isInt32() && codeBlock->numberOfUnlinkedSwitchJumpTables()) {
            int32_t offset = codeBlock->unlinkedSwitchJumpTable(codeBlock->numberOfUnlinkedSwitchJumpTables() - 1).offsetForValue(state.asInt32());
            auto position = codeBlock->lineColumnForBytecodeIndex(BytecodeIndex(offset));
            ZigStackFrame frame;
            frame.position.line_zero_based = position.line - 1;
            frame.position.column_zero_based = position.column - 1;
            frame.source_url = Bun::toStringRef(key);
            Bun__remapStackFramePositions(globalObject->bunVM(), &frame, 1, BunPositionSpace::Loaded);
            text = Bun__pretendsToBeNode ? formatUnsettledAwait(globalObject, key, frame.position.line().oneBasedInt(), frame.position.column().oneBasedInt()) : String();
            CLEAR_IF_EXCEPTION(scope);
            if (text.isNull())
                text = makeString(url, ':', frame.position.line().oneBasedInt(), '\n');
        }
        String warning = makeString("Warning: Detected unsettled top-level await at "_s, text);
        if (auto utf8 = UTF8View::tryCreate(warning))
            fwrite(utf8->span().data(), 1, utf8->span().size(), stderr);
    }
}

template<typename Resolve>
static EncodedJSValue resolveWithConditions(Zig::GlobalObject* globalObject, JSValue conditionsValue, const Resolve& resolve)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    SetForScope skipsHooks(globalObject->nextResolutionSkipsModuleHooks, true);
    auto* array = dynamicDowncast<JSArray>(conditionsValue);
    if (!array)
        RELEASE_AND_RETURN(scope, resolve());

    Vector<String> strings;
    Vector<BunString> conditions;
    for (unsigned i = 0; i < array->length(); i++) {
        JSValue condition = array->getIndex(globalObject, i);
        RETURN_IF_EXCEPTION(scope, {});
        if (!condition.isString())
            continue;
        strings.append(asString(condition)->value(globalObject)->get());
        RETURN_IF_EXCEPTION(scope, {});
        conditions.append(Bun::toString(strings.last()));
    }
    void* previous = Bun__VM__replaceResolverConditions(globalObject->bunVM(), conditions.span().data(), conditions.size());
    auto restore = makeScopeExit([&] { Bun__VM__restoreResolverConditions(globalObject->bunVM(), previous); });
    RELEASE_AND_RETURN(scope, resolve());
}

// (specifier, referrer, conditions, isImportCall)
JSC_DEFINE_HOST_FUNCTION(jsFunctionResolveImportWithoutHooks, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    return resolveWithConditions(globalObject, callFrame->argument(2), [&]() -> EncodedJSValue {
        auto& vm = globalObject->vm();
        auto scope = DECLARE_THROW_SCOPE(vm);
        bool isImportCall = callFrame->argument(3).isTrue();
        globalObject->onLoadPlugins.isResolvingImportCall = isImportCall && globalObject->onLoadPlugins.hasVirtualModules();
        globalObject->onResolvePlugins.isResolvingImportCall = isImportCall;
        Identifier key = Zig::GlobalObject::moduleLoaderResolve(globalObject, globalObject->moduleLoader(), callFrame->argument(0), callFrame->argument(1), nullptr, true);
        RETURN_IF_EXCEPTION(scope, {});
        return JSValue::encode(jsString(vm, key.string().impl()));
    });
}

// The arguments of $resolveSync(), and then the conditions.
JSC_DEFINE_HOST_FUNCTION(jsFunctionResolveRequireWithoutHooks, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    return resolveWithConditions(globalObject, callFrame->argument(7), [&] {
        return functionImportMeta__resolveSyncPrivate(globalObject, callFrame);
    });
}

// (key, attributes, the phase that resolveImportCallWithHooks() passed)
JSC_DEFINE_HOST_FUNCTION(jsFunctionImportModuleByKey, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSString* keyJS = callFrame->argument(0).toString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    auto key = keyJS->toIdentifier(globalObject);
    RETURN_IF_EXCEPTION(scope, {});

    JSValue typeValue;
    if (JSObject* attributes = callFrame->argument(1).getObject()) {
        PropertySlot slot(attributes, PropertySlot::InternalMethodType::GetOwnProperty);
        bool hasType = attributes->methodTable()->getOwnPropertySlot(attributes, globalObject, JSC::Identifiers::typeAtom(), slot);
        RETURN_IF_EXCEPTION(scope, {});
        if (hasType) {
            typeValue = slot.getValue(globalObject, JSC::Identifiers::typeAtom());
            RETURN_IF_EXCEPTION(scope, {});
        }
    }

    RefPtr<ScriptFetchParameters> parameters;
    if (typeValue) {
        String typeName = typeValue.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        if (auto type = ScriptFetchParameters::parseType(typeName))
            parameters = *type == ScriptFetchParameters::Type::HostDefined ? ScriptFetchParameters::create(typeName) : ScriptFetchParameters::create(*type);
    }
    auto phase = callFrame->argument(2).isInt32() ? static_cast<ModulePhase>(callFrame->argument(2).asInt32()) : ModulePhase::Evaluation;
    RELEASE_AND_RETURN(scope, JSValue::encode(globalObject->moduleLoader()->requestImportModuleForKey(globalObject, key, Identifier(), WTF::move(parameters), nullptr, phase)));
}

// (key, type attribute, what loadImportWithHooks() has waited for)
JSC_DEFINE_HOST_FUNCTION(jsFunctionFetchModuleAfterLoadHooks, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSString* keyJS = callFrame->argument(0).toString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    String keyString = keyJS->value(globalObject)->get();
    RETURN_IF_EXCEPTION(scope, {});
    String typeString;
    if (callFrame->argument(1).isString()) {
        typeString = asString(callFrame->argument(1))->value(globalObject)->get();
        RETURN_IF_EXCEPTION(scope, {});
    }
    BunString key = Bun::toString(keyString);
    BunString type = Bun::toString(typeString);
    BunString referrer = Bun::toString(JSC::Identifiers::undefinedAtom().string());
    ErrorableResolvedSource res;
    JSValue loaded = callFrame->argument(2);
    RELEASE_AND_RETURN(scope, JSValue::encode(fetchESMSourceCodeAsync(globalObject, nullptr, keyJS, &res, &key, &referrer, typeString.isEmpty() ? nullptr : &type, loaded.isUndefined() ? JSValue() : loaded)));
}

// (path, isRequire)
JSC_DEFINE_HOST_FUNCTION(jsFunctionDefaultLoaderForPath, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    String path = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    BunString pathString = Bun::toString(path);
    return JSValue::encode(jsNumber(Bun__defaultLoaderForPath(defaultGlobalObject(globalObject), &pathString, callFrame->argument(1).isTrue())));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionHasImportSuffix, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    String key = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    BunString keyString = Bun::toString(key);
    return JSValue::encode(jsBoolean(Bun__hasImportSuffix(defaultGlobalObject(globalObject), &keyString)));
}

// (key, referrer). `PluginClaim` of internal/modules/defaults.
JSC_DEFINE_HOST_FUNCTION(jsFunctionGetPluginClaim, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    enum Claim : int32_t { None,
        MatchesPath,
        Owns };
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    auto& plugins = globalObject->onLoadPlugins;
    if (!plugins.hasVirtualModules() && plugins.isEmpty())
        return JSValue::encode(jsNumber(None));
    String key = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    String referrer = callFrame->argument(1).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (plugins.hasVirtualModules() && (plugins.virtualModules->contains(key) || (isAbsolutePath(referrer) && plugins.resolveVirtualModule(key, referrer))))
        return JSValue::encode(jsNumber(Owns));

    BunString keyString = Bun::toString(key);
    int32_t namespaceLength = Bun__onLoadNamespaceLength(&keyString);
    if (namespaceLength < 0)
        return JSValue::encode(jsNumber(None));
    String keyNamespace = key.left(namespaceLength);
    String path = namespaceLength ? key.substring(namespaceLength + 1) : key;
    BunString namespaceString = Bun::toString(keyNamespace);
    BunString pathString = Bun::toString(path);
    bool hasOnLoad = Bun__hasOnLoad(globalObject, namespaceLength ? &namespaceString : nullptr, &pathString);
    RETURN_IF_EXCEPTION(scope, {});
    if (!hasOnLoad)
        return JSValue::encode(jsNumber(None));
    return JSValue::encode(jsNumber(namespaceLength ? Owns : MatchesPath));
}

// (specifier, referrer, isImportCall)
JSC_DEFINE_HOST_FUNCTION(jsFunctionResolveImportWithOnResolve, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (globalObject->onResolvePlugins.isEmpty())
        return JSValue::encode(jsUndefined());
    String specifier = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    String referrer = callFrame->argument(1).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});

    ErrorableString result;
    Bun::OwnedString query;
    BunString specifierString = Bun::toString(specifier);
    BunString referrerString = Bun::toString(referrer);
    SetForScope importStatement(globalObject->onResolvePlugins.isResolvingImportStatement, !callFrame->argument(2).isTrue());
    bool isAnswered = Bun__resolveWithOnResolve(&result, globalObject, &specifierString, &referrerString, &query, true);
    RETURN_IF_EXCEPTION(scope, {});
    if (!isAnswered)
        return JSValue::encode(jsUndefined());
    if (!result.success) {
        throwException(globalObject, scope, JSValue::decode(result.result.err));
        return {};
    }
    return JSValue::encode(jsString(vm, makeString(result.result.value.transferToWTFString(), query.transferToWTFString()).releaseImpl()));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionResolverConditions, (JSGlobalObject * globalObject, CallFrame*))
{
    return Bun__VM__resolverConditions(defaultGlobalObject(globalObject));
}

} // namespace Bun
