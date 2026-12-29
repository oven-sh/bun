#include "NodeRequireModule.h"

#include "BunProcess.h"
#include "ErrorCode.h"
#include "GeneratedDOMURL.h"
#include "JSCommonJSModule.h"
#include "ModuleGraph.h"
#include "ModuleHooks.h"
#include "PathInlines.h"
#include "ZigGlobalObject.h"
#include "headers.h"
#include <JavaScriptCore/JSMapInlines.h>
#include <JavaScriptCore/JSModuleLoader.h>
#include <JavaScriptCore/JSModuleRecord.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/JSSourceCode.h>
#include <JavaScriptCore/ModuleRegistryEntry.h>
#include <JavaScriptCore/StrongInlines.h>

extern "C" bool Bun__Node__PrintRequiredTLA;
extern "C" bool Bun__Node__ProcessPendingDeprecation;

namespace Bun {

using namespace JSC;
using Status = CyclicModuleRecord::Status;

static String moduleFilename(JSCommonJSModule* module)
{
    auto* filename = module ? dynamicDowncast<JSString>(module->filename()) : nullptr;
    return filename ? filename->tryGetValue()->get() : nullptr;
}

static void callHelper(Zig::GlobalObject* globalObject, ASCIILiteral name, const ArgList& args)
{
    callInternalModuleExport(globalObject, InternalModuleRegistry::InternalModulesRequireModule, name, args);
}

static void throwRequiredInCycle(Zig::GlobalObject* globalObject, ThrowScope& scope, const String& filename, const String& parentFilename)
{
    String from = parentFilename.isEmpty() ? String() : makeString(" (from "_s, parentFilename, ')');
    throwError(globalObject, scope, ErrorCode::ERR_REQUIRE_CYCLE_MODULE, makeString("Cannot require() ES Module "_s, filename, " in a cycle."_s, from, " A cycle involving require(esm) is not allowed to maintain invariants mandated by the ECMAScript specification. Try making at least part of the dependency in the graph lazily loaded."_s));
}

ParsedModules::ParsedModules(Zig::GlobalObject* globalObject)
    : m_globalObject(globalObject)
    , m_outer(std::exchange(globalObject->parsedModules, this))
{
}

ParsedModules::~ParsedModules()
{
    m_globalObject->parsedModules = m_outer;
}

void ParsedModules::add(JSModuleLoader* loader, const String& key, JSModuleRecord* record)
{
    m_loader = loader;
    m_records.set(key, Strong<JSModuleRecord> { m_globalObject->vm(), record });
}

JSModuleRecord* ParsedModules::find(JSModuleLoader* loader, const String& key) const
{
    for (auto* modules = this; modules; modules = modules->m_outer) {
        if (modules->m_loader != loader)
            continue;
        if (auto found = modules->m_records.find(key); found != modules->m_records.end())
            return found->value.get();
    }
    return nullptr;
}

JSModuleRecord* ParsedModules::take(JSModuleLoader* loader, const String& key)
{
    for (auto* modules = this; modules; modules = modules->m_outer) {
        if (modules->m_loader != loader)
            continue;
        if (auto record = modules->m_records.take(key))
            return record.get();
    }
    return nullptr;
}

// Parses the ES modules of a graph, and runs nothing.
// Bun runs an imported CommonJS module while its importers load, and Node.js while they evaluate.
// So a module that is loading, and that leads to a CommonJS module that is running, is evaluating for Node.js.
struct GraphWalk {
    Zig::GlobalObject* globalObject;
    JSModuleLoader* loader;
    JSMap* requireMap;
    MarkedArgumentBuffer& asyncModules;
    ParsedModules& parsedModules;
    HashSet<AbstractModuleRecord*> seen {};
    // Loading the graph runs nothing, and nobody else is loading it.
    bool canLoad { true };

    static bool isLoading(ModuleRegistryEntry* entry, JSModuleRecord* record)
    {
        return entry && record->status() < Status::Linked && entry->loadPromise() && entry->loadPromise()->status() == JSPromise::Status::Pending;
    }

    JSModuleRecord* parse(const Identifier& key, const String& referrer)
    {
        auto& vm = globalObject->vm();
        auto scope = DECLARE_THROW_SCOPE(vm);
        if (auto* parsed = parsedModules.find(loader, key.string()))
            return parsed;
        VM::SynchronousModuleQueueScope queue(vm);
        JSPromise* promise = loader->fetch(globalObject, jsString(vm, key.string().impl()), referrer, nullptr, nullptr);
        RETURN_IF_EXCEPTION(scope, nullptr);
        promise->markAsHandled();
        auto* source = promise->status() == JSPromise::Status::Fulfilled ? dynamicDowncast<JSSourceCode>(promise->result()) : nullptr;
        if (!source || !source->sourceCode().provider()->isModuleType())
            return nullptr;
        promise = loader->makeModule(globalObject, key, source);
        RETURN_IF_EXCEPTION(scope, nullptr);
        JSModuleLoader::drainSynchronousModuleQueue(globalObject);
        RETURN_IF_EXCEPTION(scope, nullptr);
        auto* record = promise->status() == JSPromise::Status::Fulfilled ? dynamicDowncast<JSModuleRecord>(promise->result()) : nullptr;
        if (record)
            parsedModules.add(loader, key.string(), record);
        return record;
    }

    // Returns the error message for a cycle. Other failures are reported by the load that follows.
    String visit(JSModuleRecord* record, const String& pendingCycleMessage)
    {
        auto& vm = globalObject->vm();
        auto scope = DECLARE_THROW_SCOPE(vm);
        if (!seen.add(record).isNewEntry || !vm.isSafeToRecurse())
            return {};
        String importer = record->moduleKey().string();
        if (record->hasTLA())
            asyncModules.append(jsString(vm, importer.impl()));
        if (asyncModules.hasOverflowed()) [[unlikely]] {
            throwOutOfMemoryError(globalObject, scope);
            return {};
        }
        bool hasRun = record->status() > Status::Evaluating;

        for (auto& request : record->requestedModulesToLink()) {
            if (request.type() != ScriptFetchParameters::Type::JavaScript)
                continue;
            auto message = [&](ASCIILiteral kind) {
                return makeString("Cannot import "_s, kind, request.m_specifier.string(), " in a cycle. (from "_s, importer, ')');
            };
            Identifier key;
            if (auto loaded = record->loadedModules().find(ModuleMapKey { request.m_specifier.impl(), request.type() }); loaded != record->loadedModules().end())
                key = loaded->value.m_module->moduleKey();
            else if (requireModuleMode() != RequireModule::LikeNode && globalObject->moduleHooks()) {
                // Hooks would be asked twice.
                canLoad = false;
                continue;
            } else {
                key = loader->resolve(globalObject, request.m_specifier, record->moduleKey(), nullptr, /* useImportMap */ true);
                if (scope.exception()) [[unlikely]] {
                    if (!scope.tryClearException())
                        return {};
                    canLoad = false;
                    continue;
                }
            }

            String requireKey = key.string();
            auto& keysOfFileURLs = keysOfFileURLsOf(globalObject, moduleGraphOfLoader(globalObject, loader));
            if (auto found = keysOfFileURLs.find(requireKey); found != keysOfFileURLs.end())
                requireKey = requireKey.left(found->value.pathLength);
            JSValue required = JSValue::decode(JSC__JSMap__get(requireMap, globalObject, JSValue::encode(jsString(vm, requireKey.impl()))));
            RETURN_IF_EXCEPTION(scope, {});
            if (auto* commonJS = dynamicDowncast<JSCommonJSModule>(required); commonJS && commonJS->isExecuting && !hasRun)
                return pendingCycleMessage.isNull() ? message("CommonJS Module "_s) : pendingCycleMessage;

            auto* entry = loader->registryEntry(key);
            auto* dependency = entry ? dynamicDowncast<JSModuleRecord>(entry->record()) : nullptr;
            if (!entry && required.isUndefined()) {
                dependency = parse(key, importer);
                if (scope.exception() && !scope.tryClearException()) [[unlikely]]
                    return {};
            }
            canLoad &= dependency && !isLoading(entry, dependency);
            if (!dependency)
                continue;
            if (dependency->status() == Status::Evaluating && !hasRun)
                return message("Module "_s);
            String found = visit(dependency, pendingCycleMessage.isNull() && isLoading(entry, dependency) ? message("Module "_s) : pendingCycleMessage);
            RETURN_IF_EXCEPTION(scope, {});
            if (!found.isNull())
                return found;
        }
        return {};
    }
};

// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/modules/esm/loader.js#L300-L440
static void checkGraph(Zig::GlobalObject* globalObject, JSModuleLoader* loader, const Identifier& key, JSCommonJSModule* requirer, ParsedModules& parsedModules)
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* entry = loader->registryEntry(key);
    auto* root = entry ? dynamicDowncast<JSModuleRecord>(entry->record()) : nullptr;
    if (!root)
        return;

    MarkedArgumentBuffer asyncModules;
    JSModuleGraph* graph = requirer ? requirer->moduleGraph() : nullptr;
    GraphWalk walk { globalObject, loader, graph ? graph->requireMap() : globalObject->requireMap(), asyncModules, parsedModules };
    String cycle = walk.visit(root, {});
    RETURN_IF_EXCEPTION(scope, );

    if (!asyncModules.isEmpty()) {
        // What fails to link is reported first.
        if (walk.canLoad && cycle.isNull() && root->status() < Status::Linked && !GraphWalk::isLoading(entry, root)) {
            VM::SynchronousModuleQueueScope queue(vm);
            JSPromise* loaded = loader->loadModule(globalObject, key, nullptr, nullptr, { ModuleLoadFlag::Synchronous });
            RETURN_IF_EXCEPTION(scope, );
            loaded->markAsHandled();
            JSModuleLoader::drainSynchronousModuleQueue(globalObject);
            RETURN_IF_EXCEPTION(scope, );
            if (loaded->status() == JSPromise::Status::Fulfilled) {
                // CyclicModuleRecord::link() does not read the lazy exports that the graph imports.
                root->AbstractModuleRecord::link(globalObject, nullptr);
                RETURN_IF_EXCEPTION(scope, );
            }
        }
        MarkedArgumentBuffer paths;
        if (requirer) {
            paths.append(jsString(vm, moduleFilename(requirer).impl()));
            for (auto& path : requirer->parentFilenames())
                paths.append(jsString(vm, path.impl()));
        }
        if (paths.hasOverflowed()) [[unlikely]] {
            throwOutOfMemoryError(globalObject, scope);
            return;
        }
        auto* requireStack = constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), paths);
        RETURN_IF_EXCEPTION(scope, );
        auto* keys = constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), asyncModules);
        RETURN_IF_EXCEPTION(scope, );
        MarkedArgumentBuffer args;
        args.append(jsString(vm, key.string().impl()));
        args.append(requireStack);
        args.append(Bun__Node__PrintRequiredTLA ? JSValue(keys) : jsUndefined());
        RELEASE_AND_RETURN(scope, callHelper(globalObject, "throwAsyncModule"_s, args));
    }
    if (requireModuleMode() != RequireModule::LikeNode)
        return;
    if (root->status() == Status::Evaluating || (!cycle.isNull() && GraphWalk::isLoading(entry, root)))
        return throwRequiredInCycle(globalObject, scope, key.string(), moduleFilename(requirer));
    if (!cycle.isNull())
        throwError(globalObject, scope, ErrorCode::ERR_REQUIRE_CYCLE_MODULE, cycle);
}

NEVER_INLINE void willRequireESModule(Zig::GlobalObject* globalObject, JSModuleLoader* loader, const Identifier& key, JSCommonJSModule* requirer, ParsedModules& parsedModules)
{
    BUN_REMOVABLE_DEFINITION(Tools, willRequireESModule);
    BUN_REMOVABLE_DEFINITION(RuntimeTranspiler, willRequireESModule);
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    MarkedArgumentBuffer args;
    args.append(jsString(vm, key.string().impl()));
    args.append(jsString(vm, moduleFilename(requirer).impl()));
    args.append(jsBoolean(Bun__Node__TraceRequireModule == 2));
    bool mayNeedToBeCommonJS = requireModuleMode() == RequireModule::Disabled
        ? key.string().endsWith(".js"_s) || key.string().endsWith(".cjs"_s)
        : requireModuleMode() == RequireModule::LikeNode && key.string().endsWith(".cjs"_s);
    if (Bun__pretendsToBeNode && mayNeedToBeCommonJS && loadsTextFromDisk(globalObject)) {
        MarkedArgumentBuffer checkArgs;
        checkArgs.append(args.at(0));
        checkArgs.append(createCheckSyntax(globalObject));
        callHelper(globalObject, "throwIfInvalidCommonJS"_s, checkArgs);
        RETURN_IF_EXCEPTION(scope, );
    }
    if (requireModuleMode() == RequireModule::Disabled)
        RELEASE_AND_RETURN(scope, callHelper(globalObject, "throwRequireESMIfJavaScript"_s, args));
    if (Bun__Node__TraceRequireModule) {
        callHelper(globalObject, "trace"_s, args);
        RETURN_IF_EXCEPTION(scope, );
    }
    if (requireModuleMode() == RequireModule::LikeNode || Bun__pretendsToBeNode)
        RELEASE_AND_RETURN(scope, checkGraph(globalObject, loader, key, requirer, parsedModules));
}

extern "C" bool Bun__hasChangedRequireExtensions(JSGlobalObject*);

NEVER_INLINE void willRequireWithESMDisabled(Zig::GlobalObject* globalObject, const String& key, const String& referrer)
{
    BUN_REMOVABLE_DEFINITION(Tools, willRequireWithESMDisabled);
    BUN_REMOVABLE_DEFINITION(RuntimeTranspiler, willRequireWithESMDisabled);
    if (!key.endsWith(".js"_s) || globalObject->vm().hasCompiledCode() || globalObject->moduleHooks() || Bun__hasChangedRequireExtensions(globalObject))
        return;
    MarkedArgumentBuffer args;
    args.append(jsString(globalObject->vm(), key.impl()));
    args.append(jsString(globalObject->vm(), referrer.impl()));
    callHelper(globalObject, "throwIfInESMPackage"_s, args);
}

NEVER_INLINE JSValue shareImportedJSONWithRequire(Zig::GlobalObject* globalObject, JSModuleGraph* graph, const String& key, JSValue parsed)
{
    BUN_REMOVABLE_DEFINITION(Tools, shareImportedJSONWithRequire);
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (graph || !isAbsolutePath(key) || !key.endsWith(".json"_s))
        return parsed;
    auto* keyValue = jsString(vm, key.impl());
    JSValue cached = JSValue::decode(JSC__JSMap__get(globalObject->requireMap(), globalObject, JSValue::encode(keyValue)));
    RETURN_IF_EXCEPTION(scope, {});
    if (auto* module = dynamicDowncast<JSCommonJSModule>(cached))
        RELEASE_AND_RETURN(scope, module->hasEvaluated && !module->holdsDataOfTypedRequire ? module->exportsObject() : parsed);
    auto* module = JSCommonJSModule::create(globalObject, keyValue, parsed, true, jsUndefined());
    RETURN_IF_EXCEPTION(scope, {});
    JSC__JSMap__set(globalObject->requireMap(), globalObject, JSValue::encode(keyValue), JSValue::encode(module));
    RETURN_IF_EXCEPTION(scope, {});
    return parsed;
}

NEVER_INLINE void didFindESModuleInRequireCache(Zig::GlobalObject* globalObject, JSCommonJSModule* module)
{
    BUN_REMOVABLE_DEFINITION(Tools, didFindESModuleInRequireCache);
    BUN_REMOVABLE_DEFINITION(RuntimeTranspiler, didFindESModuleInRequireCache);
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* loader = moduleLoaderOf(globalObject, scope, module->moduleGraph());
    RETURN_IF_EXCEPTION(scope, );
    String filename = moduleFilename(module);
    auto* entry = loader->registryEntry(Identifier::fromString(vm, filename));
    if (auto* record = entry ? dynamicDowncast<JSModuleRecord>(entry->record()) : nullptr; record && record->status() != Status::Evaluated)
        throwRequiredInCycle(globalObject, scope, filename, moduleFilename(module->m_parent.get()));
}

void emitModuleParentDeprecationWarning(Zig::GlobalObject* globalObject)
{
    if (!Bun__Node__ProcessPendingDeprecation || globalObject->vm().hasCompiledCode() || std::exchange(globalObject->hasWarnedAboutModuleParent, true)) [[likely]]
        return;
    callHelper(globalObject, "warnAboutModuleParent"_s, ArgList());
}

extern "C" [[ZIG_EXPORT(check_slow)]] void Bun__warnAboutInvalidMain(JSC::JSGlobalObject* lexicalGlobalObject, const BunString* packageJSONPath, const BunString* main)
{
    auto& vm = lexicalGlobalObject->vm();
    if (!Bun__pretendsToBeNode || vm.hasCompiledCode())
        return;
    MarkedArgumentBuffer args;
    args.append(jsString(vm, packageJSONPath->toWTFString().impl()));
    args.append(jsString(vm, main->toWTFString().impl()));
    callHelper(defaultGlobalObject(lexicalGlobalObject), "warnAboutInvalidMain"_s, args);
}

extern "C" [[ZIG_EXPORT(check_slow)]] void Bun__warnAboutGuessedMain(JSC::JSGlobalObject* lexicalGlobalObject, const BunString* packageJSONPath, const BunString* main, const BunString* path, const BunString* importer)
{
    auto& vm = lexicalGlobalObject->vm();
    if (vm.hasCompiledCode())
        return;
    MarkedArgumentBuffer args;
    for (auto* string : { packageJSONPath, main, path, importer })
        args.append(jsString(vm, string->toWTFString().releaseImpl()));
    callHelper(defaultGlobalObject(lexicalGlobalObject), "warnAboutGuessedMain"_s, args);
}

extern "C" [[ZIG_EXPORT(check_slow)]] void Bun__warnAboutDoubleSlash(JSC::JSGlobalObject* lexicalGlobalObject, const BunString* message)
{
    auto& vm = lexicalGlobalObject->vm();
    if (vm.hasCompiledCode())
        return;
    MarkedArgumentBuffer args;
    args.append(jsString(vm, message->toWTFString().releaseImpl()));
    callHelper(defaultGlobalObject(lexicalGlobalObject), "warnAboutDoubleSlash"_s, args);
}

void explainMissingCommonJSGlobal(Zig::GlobalObject* globalObject, ErrorInstance* error)
{
    if (error->errorType() != ErrorType::ReferenceError || globalObject->vm().hasCompiledCode())
        return;
    MarkedArgumentBuffer args;
    args.append(error);
    callHelper(globalObject, "explainMissingCommonJSGlobal"_s, args);
}

void throwIfUnknownDataURLFormat(Zig::GlobalObject* globalObject, const String& url)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    String mime = url.left(std::min(url.find(','), url.find(';'))).substring(5).trim(isASCIIWhitespace<char16_t>);
    // More than Node.js knows: Bun also runs TypeScript and JSX.
    for (auto suffix : { "javascript"_s, "ecmascript"_s, "typescript"_s, "script-jsx"_s, "/jsx"_s, "/tsx"_s, "/json"_s, "/wasm"_s }) {
        if (mime.endsWithIgnoringASCIICase(suffix))
            return;
    }
    throwError(globalObject, scope, ErrorCode::ERR_UNKNOWN_MODULE_FORMAT, makeString("Unknown module format: "_s, mime.contains('/') ? mime : String("null"_s), " for URL "_s, url));
}

// A `URL` without a subclass or properties of its own, for which fileURLToPath() cannot throw.
static bool isPlainFileURL(Zig::GlobalObject* globalObject, JSValue value)
{
    using Bindgen::Generated::JSURL;
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* url = dynamicDowncast<JSURL>(value);
    if (!url || url->structure()->didTransition() || url->getPrototypeDirect() != JSURL::prototype(vm, *globalObject))
        return false;
    JSValue hrefValue = url->href(globalObject);
    RETURN_IF_EXCEPTION(scope, false);
    String href = hrefValue.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, false);
#if OS(WINDOWS)
    constexpr unsigned drive = "file:///"_s.length();
    if (href.length() < drive + 2 || !isASCIIAlpha(href[drive]) || href[drive + 1] != ':')
        return false;
#endif
    return href.startsWith("file:///"_s) && !href.contains('%');
}

JSValue resolveImportMetaAsNode(Zig::GlobalObject* globalObject, const String& specifier, const String& url, JSValue parent)
{
    auto& vm = globalObject->vm();
    if (vm.hasCompiledCode())
        return jsUndefined();
    bool isFromFile = parent.isUndefined() ? !url.startsWith("data:"_s) : parent.isString() && StringView(asString(parent)->tryGetValue()->get()).startsWith("file:///"_s);
    if (isFromFile && (specifier.startsWith("file:///"_s) || specifier.startsWith("./"_s) || specifier.startsWith("../"_s) || (!specifier.contains(parent.isUndefined() ? "://"_s : ":"_s) && !specifier.endsWith('/'))))
        return jsUndefined();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (parent.isUndefined() && specifier.startsWith("http"_s) && url.startsWith("file:"_s)) {
        // URL.parse() also checks the labels of a punycode host.
        if (URL parsed(specifier.impl()); parsed.isValid() && parsed.protocolIsInHTTPFamily() && !parsed.host().contains("xn--"_s))
            return jsString(vm, parsed.string());
    } else if (!specifier.startsWith('.') && !specifier.contains(':') && !specifier.endsWith('/')) {
        bool isFromFileURL = isPlainFileURL(globalObject, parent);
        RETURN_IF_EXCEPTION(scope, {});
        if (isFromFileURL)
            return jsUndefined();
    }
    MarkedArgumentBuffer args;
    args.append(jsString(vm, specifier.impl()));
    args.append(jsString(vm, url.impl()));
    args.append(parent);
    RELEASE_AND_RETURN(scope, callInternalModuleExport(globalObject, InternalModuleRegistry::InternalModulesRequireModule, "resolveImportMeta"_s, args));
}

JSValue loadWithRelativeResolveCache(Zig::GlobalObject* globalObject, JSValue require, JSValue request, JSValue parent)
{
    MarkedArgumentBuffer args;
    args.append(require);
    args.append(request);
    args.append(parent);
    return callInternalModuleExport(globalObject, InternalModuleRegistry::InternalModulesRequireModule, "load"_s, args);
}

URL prepareVMDefaultLoaderImport(Zig::GlobalObject* globalObject, const URL& referrer)
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (vm.hasCompiledCode()) {
        static thread_local bool hasWarned = false;
        if (!std::exchange(hasWarned, true)) {
            Process::emitWarning(globalObject, jsString(vm, String("vm.USE_MAIN_CONTEXT_DEFAULT_LOADER is an experimental feature and might change at any time"_s).releaseImpl()), jsString(vm, String("ExperimentalWarning"_s).releaseImpl()), jsUndefined(), jsUndefined());
            RETURN_IF_EXCEPTION(scope, {});
        }
        return referrer;
    }
    MarkedArgumentBuffer args;
    args.append(jsString(vm, referrer.string()));
    JSValue result = callInternalModuleExport(globalObject, InternalModuleRegistry::InternalModulesRequireModule, "prepareVMDefaultLoaderImport"_s, args);
    RETURN_IF_EXCEPTION(scope, {});
    String url = result.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    return URL { url.impl() };
}

// Does not call an `exports` getter: that runs once per require(), in the caller that returns its value.
static JSObject* exportsDataProperty(VM& vm, JSCommonJSModule* module)
{
    JSValue exports = module->getDirect(vm, WebCore::builtinNames(vm).exportsPublicName());
    return exports && !exports.isGetterSetter() && !exports.isCustomGetterSetter() ? exports.getObject() : nullptr;
}

NEVER_INLINE void didRequireInCycle(Zig::GlobalObject* globalObject, JSCommonJSModule* module)
{
    BUN_REMOVABLE_DEFINITION(Tools, didRequireInCycle);
    JSObject* exports = exportsDataProperty(globalObject->vm(), module);
    if (!exports || exports->type() == ProxyObjectType || exports->getPrototypeDirect() != globalObject->objectPrototype())
        return;
    module->wasRequiredInCycle = true;
    MarkedArgumentBuffer args;
    args.append(exports);
    callInternalModuleExport(globalObject, InternalModuleRegistry::InternalModulesCircularRequire, "installCircularRequireWarning"_s, args);
}

NEVER_INLINE void didLoadModuleInCycle(Zig::GlobalObject* globalObject, JSCommonJSModule* module)
{
    BUN_REMOVABLE_DEFINITION(Tools, didLoadModuleInCycle);
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    module->wasRequiredInCycle = false;
    JSObject* exports = exportsDataProperty(globalObject->vm(), module);
    if (!exports)
        return;
    MarkedArgumentBuffer args;
    args.append(exports);
    JSValue warns = callInternalModuleExport(globalObject, InternalModuleRegistry::InternalModulesCircularRequire, "hasCircularRequireWarning"_s, args);
    RETURN_IF_EXCEPTION(scope, );
    // The module may have frozen its exports meanwhile.
    if (warns.isTrue())
        exports->setPrototypeDirect(globalObject->vm(), globalObject->objectPrototype());
}

} // namespace Bun
