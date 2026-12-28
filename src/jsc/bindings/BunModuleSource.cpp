#include "root.h"

#include "BunModuleSource.h"

#include "BunCompiledModules.h"
#include "ErrorCode.h"
#include "PathInlines.h"
#include "headers-handwritten.h"

#include <JavaScriptCore/AbstractModuleRecord.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSModuleLoader.h>
#include <JavaScriptCore/JSWebAssembly.h>
#include <JavaScriptCore/JSWebAssemblyModule.h>
#include <JavaScriptCore/ModuleRegistryEntry.h>
#include <JavaScriptCore/ModuleThreads.h>
#include <JavaScriptCore/WasmCapabilities.h>
#include <wtf/URL.h>

// jsc_hooks.rs. Gives the bytes of the file that `moduleKey` names to Bun__createWebAssemblyModuleFromBytes and returns its WebAssembly.Module. Empty when it has thrown.
extern "C" JSC::EncodedJSValue Bun__webAssemblyModuleSourceOfFile(JSC::JSGlobalObject*, const BunString* moduleKey);

namespace Bun {

using namespace JSC;

#if ENABLE(WEBASSEMBLY)

// The WebAssembly.Module that the module loader makes of the bytes of the file at `path`, which a CompileError names. Empty when it has thrown.
extern "C" EncodedJSValue Bun__createWebAssemblyModuleFromBytes(JSGlobalObject* globalObject, const uint8_t* bytes, size_t length, const BunString* path)
{
    return JSValue::encode(JSWebAssembly::createModuleForModuleLoader(globalObject, std::span { bytes, length }, path->toWTFString()));
}

#else

// No module has a module source, so nothing asks for one.
extern "C" EncodedJSValue Bun__createWebAssemblyModuleFromBytes(JSGlobalObject*, const uint8_t*, size_t, const BunString*) { RELEASE_ASSERT_NOT_REACHED(); }

#endif

// Whether the registry of the loader has the record, or the loader asks before it makes one. The record of a node:vm module is in no registry.
static bool isModuleOfLoader(JSModuleLoader* loader, const Identifier& key, AbstractModuleRecord* record)
{
    if (!record)
        return true;
    for (auto& [mapKey, entry] : loader->moduleMap()) {
        if (mapKey.first == key.impl() && entry && entry->recordOfAnyThread() == record)
            return true;
    }
    return false;
}

// The text of `import.meta.url` in a module that the loader made of a file (ImportMetaObject::createFromSpecifier).
static String urlOfModuleKey(const String& key)
{
    auto index = key.find('?');
    if (index == notFound)
        return URL::fileURLWithFileSystemPath(key).string();
    URL url = URL::fileURLWithFileSystemPath(StringView(key).left(index));
    url.setQuery(StringView(key).substring(index + 1));
    return url.string();
}

static JSObject* loadModuleSourceSynchronously(JSGlobalObject* globalObject, const Identifier& key, const Identifier& referrer, RefPtr<ScriptFetchParameters>&& parameters)
{
    ModuleLocker moduleLocker;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSModuleLoader* loader = globalObject->moduleLoader();
    auto type = parameters ? parameters->type() : ScriptFetchParameters::Type::JavaScript;

    VM::SynchronousModuleQueueScope queue(vm);
    JSPromise* promise = loader->loadModule(globalObject, key, WTF::move(parameters), nullptr, { ModuleLoadFlag::Dynamic }, -1, referrer.string(), nullptr, ModulePhase::Source);
    RETURN_IF_EXCEPTION(scope, nullptr);
    JSModuleLoader::drainSynchronousModuleQueue(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);

    // An import() has fetched the module, and its step that makes the record is in a queue that this load does not drain.
    if (auto* entry = promise->status() == JSPromise::Status::Pending ? loader->getRegisteredMayBeNull(key, type) : nullptr) {
        entry->ensureFetchPromise(globalObject)->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::ModuleRegistryFetchSettled, entry->ensureModulePromise(globalObject), entry);
        JSModuleLoader::drainSynchronousModuleQueue(globalObject);
        RETURN_IF_EXCEPTION(scope, nullptr);
    }

    switch (promise->status()) {
    case JSPromise::Status::Fulfilled:
        RELEASE_AND_RETURN(scope, downcast<AbstractModuleRecord>(promise->result())->moduleSource(globalObject));
    case JSPromise::Status::Rejected:
        throwException(globalObject, scope, promise->result());
        return nullptr;
    case JSPromise::Status::Pending:
        // Another thread that made the record has the remaining steps of this load in its queue.
        if (auto* entry = threadsEnabled() ? loader->getRegisteredMayBeNull(key, type) : nullptr; entry && entry->recordOfAnyThread()) [[unlikely]]
            RELEASE_AND_RETURN(scope, entry->recordOfAnyThread()->moduleSource(globalObject));
        // Only a plugin or a mock loads asynchronously, and neither has a module source.
        RELEASE_AND_RETURN(scope, moduleLoaderModuleSource(globalObject, loader, key, nullptr));
    }
    RELEASE_ASSERT_NOT_REACHED();
}

#if ENABLE(WEBASSEMBLY)

static std::optional<AOT::ModuleID> compiledWebAssemblyFile(JSGlobalObject* globalObject, AbstractModuleRecord* record)
{
    auto module = hasCompiledModules() ? AOT::compiledModuleForRecord(globalObject, record) : std::nullopt;
    return module && AOT::isDataFile(*module) && AOT::modulePath(*module).endsWith(".wasm"_s) ? module : std::nullopt;
}

// An executable holds the bytes under another path, which is the default export of the module.
static JSObject* moduleSourceOfEmbeddedFile(JSGlobalObject* globalObject, AOT::ModuleID module)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    AOT::evaluateModuleSynchronously(globalObject, module);
    RETURN_IF_EXCEPTION(scope, nullptr);
    JSObject* exports = AOT::moduleNamespace(globalObject, module);
    RETURN_IF_EXCEPTION(scope, nullptr);
    JSValue path = exports->get(globalObject, JSC::Identifiers::defaultAtom());
    RETURN_IF_EXCEPTION(scope, nullptr);
    Identifier key = path.toPropertyKey(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);
    RELEASE_AND_RETURN(scope, loadModuleSourceSynchronously(globalObject, key, key, nullptr));
}

#endif

JSObject* moduleLoaderModuleSource(JSGlobalObject* globalObject, JSModuleLoader* loader, const Identifier& key, AbstractModuleRecord* record)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

#if ENABLE(WEBASSEMBLY)
    // Only the module of a WebAssembly file has a module source, and only where a WebAssembly.Module can be made.
    if (record && Wasm::isSupported() && globalObject->webAssemblyEnabled()) {
        auto compiled = compiledWebAssemblyFile(globalObject, record);
        if (compiled && !runsCompiledModules() && !isFileInExecutable(key.string()))
            RELEASE_AND_RETURN(scope, moduleSourceOfEmbeddedFile(globalObject, *compiled));
        if (compiled || record->hasHostModuleSource()) {
            BunString moduleKey = Bun::toString(key.string().string());
            JSValue source = JSValue::decode(Bun__webAssemblyModuleSourceOfFile(globalObject, &moduleKey));
            RETURN_IF_EXCEPTION(scope, nullptr);
            return source.getObject();
        }
    }
#endif
    // Node.js prints the URL of a module of its loader and the identifier of a node:vm module as it is. A Symbol key reads as its description.
    bool isFileOfLoader = !key.isSymbol() && isAbsolutePath(key.string()) && isModuleOfLoader(loader, key, record);
    // WTF::URL aborts on a text that does not fit in a String, and percent-encoding makes a text up to nine times as long.
    bool fitsInURL = key.length() <= (String::MaxLength - 8) / 9;
    MessageBuilder message;
    message.append("Source phase import object is not defined for module '"_s);
    if (isFileOfLoader && fitsInURL)
        message.append(urlOfModuleKey(key.string()));
    else
        message.append(StringView(key.impl()));
    message.append('\'');
    throwException(globalObject, scope, createErrorInRealm(globalObject, ErrorCode::ERR_SOURCE_PHASE_NOT_DEFINED, message.tryToString()));
    return nullptr;
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionLoadModuleSource, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    Identifier specifier = callFrame->argument(0).toPropertyKey(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    auto parameters = JSModuleLoader::fetchParametersFromImportOptions(globalObject, callFrame->argument(1));
    RETURN_IF_EXCEPTION(scope, {});
    if (!parameters) {
        parameters.error()->markAsHandled();
        return throwVMError(globalObject, scope, parameters.error()->result());
    }
    Identifier referrer = callFrame->argument(2).toPropertyKey(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    Identifier key = globalObject->moduleLoader()->resolve(globalObject, specifier, referrer, nullptr, /* useImportMap */ true);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, JSValue::encode(loadModuleSourceSynchronously(globalObject, key, referrer, WTF::move(*parameters))));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionThrowWithoutModuleSource, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    Identifier key = callFrame->argument(0).toPropertyKey(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, JSValue::encode(moduleLoaderModuleSource(globalObject, globalObject->moduleLoader(), key, nullptr)));
}

// As JSC::globalFuncImportModule, with the path of the referrer as the third argument.
static EncodedJSValue importByNameAtPhase(JSGlobalObject* globalObject, CallFrame* callFrame, ModulePhase phase)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    String referrer = callFrame->argument(2).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    JSString* specifier = callFrame->argument(0).toString(globalObject);
    RETURN_IF_EXCEPTION(scope, JSValue::encode(JSPromise::rejectedPromiseWithCaughtException(globalObject, scope)));
    SourceOrigin origin { isAbsolutePath(referrer) ? URL { urlOfModuleKey(referrer).releaseImpl() } : URL {} };
    JSPromise* imported = globalObject->moduleLoader()->importModule(globalObject, specifier, callFrame->argument(1), origin, phase);
    RETURN_IF_EXCEPTION(scope, JSValue::encode(JSPromise::rejectedPromiseWithCaughtException(globalObject, scope)));

    // The promise of the loader is marked as handled.
    JSPromise* promise = JSPromise::create(vm, globalObject->promiseStructure());
    scope.release();
    promise->resolve(globalObject, vm, imported);
    return JSValue::encode(promise);
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionImportSourceByName, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    return importByNameAtPhase(globalObject, callFrame, ModulePhase::Source);
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionImportDeferredByName, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    return importByNameAtPhase(globalObject, callFrame, ModulePhase::Defer);
}

} // namespace Bun
