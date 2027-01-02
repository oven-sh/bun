#include "ErrorCode.h"
#include "root.h"
#include "headers.h"

#include "ImportMetaObject.h"
#include "NodeCommandLine.h"
#include "NodeRequireModule.h"
#include "ModuleHooks.h"
#include "ZigGlobalObject.h"
#include "ExtendedDOMClientIsoSubspaces.h"
#include "ExtendedDOMIsoSubspaces.h"
#include "IDLTypes.h"
// #include "JSBlob.h"
#include "JSDOMBinding.h"
#include "JSDOMConvertBase.h"
#include "JSDOMConvertInterface.h"
#include "JSDOMConvertStrings.h"
#include "JSDOMExceptionHandling.h"
#include "JSDOMGlobalObject.h"
#include "JSDOMGlobalObjectInlines.h"
#include "JSDOMOperation.h"
#include "JSDOMWrapperCache.h"
#include "GeneratedDomContext.h"
#include "WebCoreJSClientData.h"
#include <JavaScriptCore/FrameTracers.h>
#include <JavaScriptCore/FunctionPrototype.h>
#include <JavaScriptCore/HeapAnalyzer.h>
#include <JavaScriptCore/CallData.h>

#include <JavaScriptCore/JSDestructibleObjectHeapCellType.h>
#include <JavaScriptCore/SlotVisitorMacros.h>
#include <JavaScriptCore/SubspaceInlines.h>
#include <wtf/GetPtr.h>
#include <wtf/PointerPreparations.h>
#include <wtf/URL.h>
#include <JavaScriptCore/BuiltinNames.h>
#include <JavaScriptCore/JSMap.h>
#include <JavaScriptCore/JSMapInlines.h>

#include "JSBufferEncodingType.h"
#include <JavaScriptCore/JSBase.h>

#include "GeneratedDOMURL.h"
#include <JavaScriptCore/JSNativeStdFunction.h>
#include <JavaScriptCore/LazyProperty.h>
#include <JavaScriptCore/LazyPropertyInlines.h>
#include <JavaScriptCore/VMTrapsInlines.h>
#include <wtf/Scope.h>
#include "BunCompiledModules.h"
#include "CodeGenerationFromStrings.h"
#include "JSCommonJSModule.h"
#include "ModuleGraph.h"
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/ProxyObject.h>
#include "PathInlines.h"
#include "wtf/text/StringView.h"

#include "isBuiltinModule.h"
#include "VectorSizeLimit.h"
#include "WebCoreJSBuiltins.h"
#include "GeneratedGlobalScope.h"

extern "C" bool isBunTest;

namespace Bun {
JSC::JSObject* createImportMetaEnvForTests(Zig::GlobalObject*);
}

namespace Zig {
using namespace JSC;
using namespace WebCore;

ImportMetaObject* ImportMetaObject::create(JSC::VM& vm, JSC::JSGlobalObject* globalObject, JSC::Structure* structure, const WTF::String& url)
{
    ImportMetaObject* ptr = new (NotNull, JSC::allocateCell<ImportMetaObject>(vm)) ImportMetaObject(vm, structure, url);
    ptr->finishCreation(vm);
    return ptr;
}

ImportMetaObject* ImportMetaObject::create(JSC::JSGlobalObject* globalObject, const WTF::String& url)
{
    VM& vm = globalObject->vm();
    Zig::GlobalObject* zigGlobalObject = uncheckedDowncast<Zig::GlobalObject>(globalObject);
    bool isBake = url.startsWith("bake:"_s);

    // Get the appropriate structure
    Structure* structure = isBake
        ? zigGlobalObject->ImportMetaBakeObjectStructure()
        : zigGlobalObject->ImportMetaObjectStructure();

    return create(vm, globalObject, structure, url);
}

ImportMetaObject* ImportMetaObject::create(JSC::JSGlobalObject* globalObject, JSValue specifierOrURL)
{
    if (auto* url = dynamicDowncast<Bun::Bindgen::Generated::JSURL>(specifierOrURL)) {
        auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
        JSValue href = url->href(globalObject);
        RETURN_IF_EXCEPTION(scope, nullptr);
        WTF::String string = href.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, nullptr);
        RELEASE_AND_RETURN(scope, create(globalObject, string));
    }

    WTF::String specifier = specifierOrURL.toWTFString(globalObject);
    ASSERT(specifier);
    return ImportMetaObject::createFromSpecifier(globalObject, specifier);
}

static bool isURLFromModuleHooks(Zig::GlobalObject* globalObject, const String& key)
{
    if (!globalObject->hasHadModuleHooks || isAbsolutePath(key) || !URL(key.impl()).isValid())
        return false;
    auto& plugins = globalObject->onLoadPlugins;
    return !plugins.group(key.left(key.find(':'))) && !(plugins.hasVirtualModules() && plugins.virtualModules->contains(key));
}

ImportMetaObject* ImportMetaObject::createFromSpecifier(JSC::JSGlobalObject* globalObject, const String& specifier)
{
    if (specifier.startsWith("data:"_s) || isURLFromModuleHooks(defaultGlobalObject(globalObject), specifier)) [[unlikely]]
        return create(globalObject, specifier);
    if (specifier.startsWith("blob:"_s) && Bun::Bindgen::Generated::JSGlobalScope::isExperimentalWebWorker(globalObject)) [[unlikely]]
        return create(globalObject, specifier);

    auto index = specifier.find('?');
    URL url;
    if (index != notFound) {
        StringView view = specifier;
        url = URL::fileURLWithFileSystemPath(view.substring(0, index));
        auto fragment = view.find('#', index);
        if (fragment != index + 1)
            url.setQuery(view.left(std::min<size_t>(fragment, view.length())).substring(index + 1));
        if (fragment != notFound)
            url.setFragmentIdentifier(view.substring(fragment + 1));
    } else {
        url = URL::fileURLWithFileSystemPath(specifier);
    }
    return create(globalObject, Bun__pretendsToBeNode ? Bun::nodeStyleModuleURL(url.string()) : url.string());
}

extern "C" JSC::EncodedJSValue functionImportMeta__resolveSync(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame)
{
    auto* globalObject = uncheckedDowncast<Zig::GlobalObject>(lexicalGlobalObject);
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());

    JSValue thisValue = callFrame->thisValue();
    JSC::JSValue moduleName = callFrame->argument(0);
    JSC::JSValue fromValue = callFrame->argument(1);

    if (moduleName.isUndefinedOrNull()) {
        JSC::throwTypeError(globalObject, scope, "expects a string"_s);
        scope.release();
        return {};
    }

    JSC::EncodedJSValue from = JSC::JSValue::encode(JSC::jsUndefined());
    bool isESM = true;

    if (callFrame->argumentCount() > 1) {

        if (callFrame->argumentCount() > 2) {
            JSC::JSValue isESMValue = callFrame->argument(2);
            if (isESMValue.isBoolean()) {
                isESM = isESMValue.toBoolean(globalObject);
            }
        }

        if (!fromValue.isUndefinedOrNull() && fromValue.isObject()) {

            auto pathsObject = fromValue.getObject()->getIfPropertyExists(globalObject, builtinNames(vm).pathsPublicName());
            RETURN_IF_EXCEPTION(scope, {});
            if (pathsObject) {
                if (pathsObject.isCell() && pathsObject.asCell()->type() == JSC::JSType::ArrayType) {
                    auto pathsArray = uncheckedDowncast<JSC::JSArray>(pathsObject);
                    if (pathsArray->length() > 0) {
                        fromValue = pathsArray->getIndex(globalObject, 0);
                        RETURN_IF_EXCEPTION(scope, {});
                    }
                }
            }

        } else if (fromValue.isBoolean()) {
            isESM = fromValue.toBoolean(globalObject);
            fromValue = JSC::jsUndefined();
        }

        if (fromValue.isString()) {
            from = JSC::JSValue::encode(fromValue);
        } else if (thisValue.isString()) {
            from = JSC::JSValue::encode(thisValue);
        }

    } else if (thisValue.isString()) {
        from = JSC::JSValue::encode(thisValue);
    } else {
        JSC::JSObject* thisObject = dynamicDowncast<JSC::JSObject>(thisValue);
        if (!thisObject) [[unlikely]] {
            JSC::throwTypeError(globalObject, scope, "import.meta.resolveSync must be bound to an import.meta object"_s);
            return {};
        }

        auto clientData = WebCore::clientData(vm);
        JSValue pathProperty = thisObject->getIfPropertyExists(globalObject, clientData->builtinNames().pathPublicName());
        RETURN_IF_EXCEPTION(scope, {});

        if (pathProperty && pathProperty.isString())
            from = JSC::JSValue::encode(pathProperty);
    }

    if (globalObject->onLoadPlugins.hasVirtualModules()) {
        if (moduleName.isString()) {
            WTF::String moduleString = moduleName.toWTFString(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
            WTF::String fromString = JSValue::decode(from).toWTFString(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
            if (auto resolvedString = globalObject->onLoadPlugins.resolveVirtualModule(moduleString, fromString)) {
                if (moduleString == resolvedString.value())
                    return JSC::JSValue::encode(moduleName);
                return JSC::JSValue::encode(jsString(vm, resolvedString.value().impl()));
            }
        }
    }

    auto result = Bun__resolveSync(globalObject, JSC::JSValue::encode(moduleName), from, isESM, false);
    RETURN_IF_EXCEPTION(scope, {});

    if (!JSC::JSValue::decode(result).isString()) {
        JSC::throwException(globalObject, scope, JSC::JSValue::decode(result));
        return {};
    }

    scope.release();
    return result;
}

extern "C" JSC::EncodedJSValue ResolveMessage__createModuleNotFound(JSC::JSGlobalObject*, const BunString* specifier, const BunString* referrer, bool isForRequire);

// require() hands a native addon to process.dlopen without asking the module loader, and it answers a module that has run from its cache.
static void throwIfResolvedFileIsRefused(JSC::JSGlobalObject* globalObject, JSC::JSValue resolvedPath, JSC::JSValue written, JSC::JSValue from)
{
    if (!Bun::hasCompiledModules()) [[likely]]
        return;
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    WTF::String resolved = resolvedPath.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, );
    if (auto module = Bun::compiledModuleForPath(resolved)) {
        if (Bun::isModuleRefusedByName(resolved)) [[unlikely]] {
            JSC::throwException(globalObject, scope, Bun::createCodeGenerationFromStringsError(globalObject));
            return;
        }
        WTF::String requesterPath = from.isString() ? from.toWTFString(globalObject) : WTF::String();
        RETURN_IF_EXCEPTION(scope, );
        // The asker chooses the words of the refusal alone.
        JSC::AOT::ModuleRequesterScope requesterScope(globalObject, Bun::requesterForImporter(requesterPath));
        if (Bun::runsCompiledModules() || isAbsolutePath(resolved) || Bun::isBuiltinModule(resolved) || !written.isString()) {
            scope.release();
            JSC::AOT::checkModuleAccess(globalObject, *module);
            return;
        }
        // Only a plugin of the build gives this module a name, so `bun build --compile` finds nothing under it.
        {
            auto catchScope = DECLARE_TOP_EXCEPTION_SCOPE(JSC::getVM(globalObject));
            JSC::AOT::checkModuleAccess(globalObject, *module);
            if (!catchScope.exception() || !catchScope.clearExceptionExceptTermination())
                return;
        }
        WTF::String specifier { asString(written)->value(globalObject)->get() };
        RETURN_IF_EXCEPTION(scope, );
        BunString specifierString = Bun::toString(specifier);
        BunString referrer = Bun::toString(requesterPath);
        JSC::throwException(globalObject, scope, JSC::JSValue::decode(ResolveMessage__createModuleNotFound(globalObject, &specifierString, &referrer, true)));
        return;
    }
    // Module._resolveFilename() answers with where the file lay when the program was built.
    WTF::String known = Bun::pathInExecutable(resolved);
    WTF::String specifier = written.isString() ? written.toWTFString(globalObject) : resolved;
    RETURN_IF_EXCEPTION(scope, );
    WTF::String importer = from.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, );
    Bun::throwIfOnlyTyped(defaultGlobalObject(globalObject), known.isNull() ? resolved : known, specifier, importer, true);
    RETURN_IF_EXCEPTION(scope, );
    size_t query = resolved.find('?');
    StringView path = query == notFound ? StringView(resolved) : StringView(resolved).left(static_cast<unsigned>(query));
    if (!path.endsWith(".node"_s) || Bun::letsTestRunLoadAddon(globalObject, resolved) || Bun::isFileInExecutable(resolved))
        return;
    if (JSValue error = Bun::errorIfCodeOutsideImageIsRefused(globalObject, Bun::ErrorCode::MODULE_NOT_FOUND, resolved))
        JSC::throwException(globalObject, scope, error);
}

extern "C" void ResolveMessage__setRequirers(JSC::EncodedJSValue error, const BunString* paths, size_t length);

static void completeRequireStack(JSValue error, JSValue requirer)
{
    auto* module = dynamicDowncast<Bun::JSCommonJSModule>(requirer);
    if (!module)
        return;
    JSC::SuspendExceptionScope suspended(module->vm());
    auto filenames = module->parentFilenames();
    auto paths = filenames.map([](auto& filename) { return Bun::toString(filename); });
    ResolveMessage__setRequirers(JSValue::encode(error), paths.begin(), paths.size());
}

static JSC::EncodedJSValue resolveForRequire(Zig::GlobalObject* globalObject, JSString* request, JSValue from, JSValue parentModule)
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    auto* requirer = dynamicDowncast<Bun::JSCommonJSModule>(parentModule);
    bool dependsOnFilesAlone = requirer && from.isString() && !globalObject->moduleHooks() && !Bun::hasCompiledModules()
        && globalObject->onResolvePlugins.isEmpty() && globalObject->onLoadPlugins.isEmpty();
    if (dependsOnFilesAlone) {
        auto* key = requirer->findRepeatedRequest(globalObject, request, asString(from));
        RETURN_IF_EXCEPTION(scope, {});
        if (key)
            return JSValue::encode(key);
    }

    JSValue key = JSValue::decode(Bun__resolveSync(globalObject, JSValue::encode(request), JSValue::encode(from), false, false));
    RETURN_IF_EXCEPTION(scope, {});
    if (dependsOnFilesAlone && key.isString()) {
        requirer->didResolveRequest(globalObject, request, asString(from), asString(key));
        RETURN_IF_EXCEPTION(scope, {});
    }
    return JSValue::encode(key);
}

// What require() loads for `key`: a package or the factory of a mock can get the original of a mocked module.
static JSC::EncodedJSValue keyToRequire(Zig::GlobalObject* globalObject, JSC::JSString* key, JSValue from)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    bool hasVirtualModules = globalObject->onLoadPlugins.hasVirtualModules();
    bool isMockRunning = !globalObject->onLoadPlugins.runningModuleMocks.isEmpty();
    if (!hasVirtualModules && !isMockRunning) [[likely]]
        return JSC::JSValue::encode(key);
    String resolved { key->value(globalObject)->get() };
    RETURN_IF_EXCEPTION(scope, {});
    String requirer = from.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    String given = hasVirtualModules ? Bun::packageImportKey(globalObject, resolved, requirer, false) : resolved;
    if (isMockRunning)
        given = Bun::keyOfImportWhileModuleMocksRun(globalObject, given, requirer, false);
    return JSC::JSValue::encode(given == resolved ? key : jsString(vm, given.impl()));
}

extern "C" JSC::EncodedJSValue functionImportMeta__resolveSyncPrivate(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* globalObject = dynamicDowncast<Zig::GlobalObject>(lexicalGlobalObject);

    if (globalObject->moduleHooks() && !std::exchange(globalObject->nextResolutionSkipsModuleHooks, false)) [[unlikely]] {
        JSValue resolved = Bun::resolveRequireWithHooks(globalObject, callFrame);
        RETURN_IF_EXCEPTION(scope, {});
        if (resolved)
            return JSValue::encode(resolved);
    }

    JSC::JSValue moduleName = callFrame->argument(0);
    JSValue from = callFrame->argument(1);
    bool isESM = callFrame->argument(2).isTrue();
    bool isRequireDotResolve = callFrame->argument(3).isTrue();
    JSValue userPathList = callFrame->argument(4);
    JSValue parentModule = callFrame->argument(5);
    JSValue resolveFilenameOptions = callFrame->argument(6);

    // require() / require.resolve() from a disposed Bun.ModuleGraph's module throws.
    if (auto* requirer = dynamicDowncast<Bun::JSCommonJSModule>(parentModule)) {
        Bun::throwIfModuleGraphDisposed(lexicalGlobalObject, scope, requirer->moduleGraph());
        RETURN_IF_EXCEPTION(scope, {});
    }

    if (!isRequireDotResolve) {
        Bun::willRequire(lexicalGlobalObject, moduleName);
        RETURN_IF_EXCEPTION(scope, {});
    }

    std::optional<bool> previousResolution;
    if (Bun::hasCompiledModules()) [[unlikely]]
        previousResolution = Bun::willResolveName(lexicalGlobalObject, parentModule);
    auto restoreResolution = makeScopeExit([&] {
        if (previousResolution) [[unlikely]]
            Bun::didResolveName(lexicalGlobalObject, *previousResolution);
    });

    if (globalObject->onLoadPlugins.hasVirtualModules()) {
        if (moduleName.isString()) {
            WTF::String moduleString = moduleName.toWTFString(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
            WTF::String fromString = from.toWTFString(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
            if (auto resolvedString = globalObject->onLoadPlugins.resolveVirtualModule(moduleString, fromString)) {
                if (!isRequireDotResolve)
                    resolvedString = Bun::packageImportKey(globalObject, resolvedString.value(), fromString, false);
                if (!isRequireDotResolve && !globalObject->onLoadPlugins.runningModuleMocks.isEmpty()) [[unlikely]]
                    return JSC::JSValue::encode(jsString(vm, Bun::keyOfImportWhileModuleMocksRun(globalObject, resolvedString.value(), fromString, false).releaseImpl()));
                if (moduleString == resolvedString.value())
                    return JSC::JSValue::encode(moduleName);
                return JSC::JSValue::encode(jsString(vm, resolvedString.value().impl()));
            }
        }
    }

    if (!isESM) {
        if (globalObject) [[likely]] {
            if (globalObject->hasOverriddenModuleResolveFilenameFunction) [[unlikely]] {
                JSValue overrideHandler = globalObject->m_moduleResolveFilenameOverride.get();
                JSC::CallData overrideCallData = JSC::getCallData(overrideHandler);
                if (overrideCallData.type == JSC::CallData::Type::None) [[unlikely]] {
                    return JSC::throwVMTypeError(lexicalGlobalObject, scope, "Module._resolveFilename is not a function"_s);
                }

                MarkedArgumentBuffer args;
                args.append(moduleName);
                args.append(parentModule);
                args.append(jsBoolean(false));
                args.append(resolveFilenameOptions);

                JSValue thisValue = globalObject->m_nodeModuleConstructor.getInitializedOnMainThread(globalObject);
                JSValue result = JSC::profiledCall(lexicalGlobalObject, ProfilingReason::API, overrideHandler, overrideCallData, thisValue, args);
                RETURN_IF_EXCEPTION(scope, {});
                if (!isRequireDotResolve) {
                    JSString* string = result.toString(globalObject);
                    RETURN_IF_EXCEPTION(scope, {});
                    auto str = string->value(globalObject);
                    RETURN_IF_EXCEPTION(scope, {});
                    // The override bypasses the resolver, which is what normally rejects null bytes.
                    if (WTF::contains(str, '\0')) [[unlikely]] {
                        Bun::ERR::INVALID_ARG_VALUE(scope, globalObject, "path"_s, string, "must be a string, Uint8Array, or URL without null bytes"_s);
                        return {};
                    }
                    WTF::String prefixed = Bun::isUnprefixedNodeBuiltin(str->get());
                    if (!prefixed.isNull())
                        RELEASE_AND_RETURN(scope, keyToRequire(globalObject, jsString(vm, prefixed.impl()), from));
                    // In an ahead-of-time executable Module._resolveFilename() answers, as require.resolve() does, with where the file lay when the program was built.
                    if (Bun::hasCompiledModules()) [[unlikely]] {
                        if (WTF::String known = Bun::pathInExecutable(str->get()); !known.isNull() && Bun::compiledModuleForPath(known))
                            string = jsString(vm, known.impl());
                    }
                    throwIfResolvedFileIsRefused(lexicalGlobalObject, string, moduleName, from);
                    RETURN_IF_EXCEPTION(scope, {});
                    RELEASE_AND_RETURN(scope, keyToRequire(globalObject, string, from));
                }
                return JSC::JSValue::encode(result);
            }
        }

        // node resolves builtin ids before validating `paths`, so `require.resolve("node:fs",
        // { paths: [0] })` must not throw. Only real builtins bypass; "node:nope" still validates.
        // https://github.com/nodejs/node/blob/main/lib/internal/modules/cjs/loader.js
        if (!userPathList.isUndefinedOrNull() && moduleName.isString()) {
            WTF::String builtinCheckStr = moduleName.toWTFString(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
            if (Bun::isBuiltinModule(builtinCheckStr))
                userPathList = jsUndefined();
        }

        if (!userPathList.isUndefinedOrNull()) {
            if (JSArray* userPathListArray = dynamicDowncast<JSArray>(userPathList)) {
                if (!moduleName.isString()) {
                    Bun::ERR::INVALID_ARG_TYPE(scope, globalObject, "request"_s, "string"_s, moduleName);
                    scope.release();
                    return {};
                }

                WTF::Vector<Bun::OwnedString> paths;
                for (size_t i = 0; i < userPathListArray->length(); ++i) {
                    JSValue path = userPathListArray->getIndex(globalObject, i);
                    RETURN_IF_EXCEPTION(scope, {});
                    if (!path.isString())
                        return Bun::ERR::INVALID_ARG_TYPE(scope, globalObject, makeString("paths["_s, i, "]"_s), "string"_s, path);
                    WTF::String pathStr = path.toWTFString(globalObject);
                    RETURN_IF_EXCEPTION(scope, {});
                    if (!Bun::tryAppendWithinLimit(paths, Bun::toStringRef(WTF::move(pathStr)))) [[unlikely]] {
                        throwOutOfMemoryError(globalObject, scope);
                        return {};
                    }
                }

                auto result = Bun__resolveSyncWithPaths(lexicalGlobalObject, JSC::JSValue::encode(moduleName), JSValue::encode(from), isESM, isRequireDotResolve, paths.begin(), paths.size());
                RETURN_IF_EXCEPTION(scope, {});

                if (!JSC::JSValue::decode(result).isString()) {
                    JSC::throwException(lexicalGlobalObject, scope, JSC::JSValue::decode(result));
                    return {};
                }

                if (!isRequireDotResolve) {
                    throwIfResolvedFileIsRefused(lexicalGlobalObject, JSC::JSValue::decode(result), moduleName, from);
                    RETURN_IF_EXCEPTION(scope, {});
                }

                return result;
            } else {
                Bun::ERR::INVALID_ARG_VALUE(scope, globalObject, "options.paths"_s, userPathList);
                scope.release();
                return {};
            }
        }
    }

    if (!moduleName.isString()) {
        Bun::ERR::INVALID_ARG_TYPE(scope, globalObject, isRequireDotResolve ? "request"_s : "id"_s, "string"_s, moduleName);
        scope.release();
        return {};
    }

    auto result = isESM || isRequireDotResolve
        ? Bun__resolveSync(lexicalGlobalObject, JSC::JSValue::encode(moduleName), JSValue::encode(from), isESM, isRequireDotResolve)
        : resolveForRequire(globalObject, asString(moduleName), from, parentModule);
    if (auto* exception = scope.exception()) [[unlikely]] {
        completeRequireStack(exception->value(), parentModule);
        return {};
    }

    if (!JSC::JSValue::decode(result).isString()) {
        JSC::throwException(lexicalGlobalObject, scope, JSC::JSValue::decode(result));
        return {};
    }

    if (!isESM && !isRequireDotResolve) {
        throwIfResolvedFileIsRefused(lexicalGlobalObject, JSC::JSValue::decode(result), moduleName, from);
        RETURN_IF_EXCEPTION(scope, {});
    }

    if (!isRequireDotResolve)
        RELEASE_AND_RETURN(scope, keyToRequire(globalObject, asString(JSC::JSValue::decode(result)), from));

    scope.release();
    return result;
}

extern "C" bool Bun__resolveWithOnResolve(ErrorableString* result, JSC::JSGlobalObject* global, const BunString* specifier, const BunString* from, Bun::OwnedString* query, bool loads);
extern "C" void Bun__importMetaResolve(ErrorableString* result, JSC::JSGlobalObject* global, const BunString* specifier, const BunString* from, Bun::OwnedString* query);

// The resolver only cuts off "file://", which leaves escapes, and a slash ahead of a drive letter.
static String importerForResolver(const String& parent)
{
    if (!parent.startsWith("file:///"_s))
        return parent;
#if !OS(WINDOWS)
    if (!parent.contains('%'))
        return parent;
#endif
    WTF::URL url(parent.impl());
    if (url.path().containsIgnoringASCIICase("%2f"_s) || url.path().containsIgnoringASCIICase("%5c"_s))
        return parent;
    String path = url.fileSystemPath();
    return isAbsolutePath(path) ? path : parent;
}

JSC_DEFINE_HOST_FUNCTION(functionImportMeta__resolve,
    (JSC::JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callFrame))
{
    auto* globalObject = uncheckedDowncast<Zig::GlobalObject>(lexicalGlobalObject);
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());

    auto thisValue = callFrame->thisValue();
    auto specifierValue = callFrame->argument(0);
    // 1. Set specifier to ? ToString(specifier).
    WTF::String specifier = specifierValue.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});

    // Node.js allows a second argument for parent
    JSValue from = {};

    if (callFrame->argumentCount() >= 2) {
        JSValue fromValue = callFrame->uncheckedArgument(1);

        if (!fromValue.isUndefinedOrNull() && fromValue.isObject()) {
            auto pathsObject = fromValue.getObject()->getIfPropertyExists(globalObject, builtinNames(vm).pathsPublicName());
            RETURN_IF_EXCEPTION(scope, {});
            if (pathsObject) {
                if (pathsObject.isCell() && pathsObject.asCell()->type() == JSC::JSType::ArrayType) {
                    auto* pathsArray = uncheckedDowncast<JSC::JSArray>(pathsObject);
                    if (pathsArray->length() > 0) {
                        fromValue = pathsArray->getIndex(globalObject, 0);
                        RETURN_IF_EXCEPTION(scope, {});
                    }
                }
            }
        }

        if (fromValue.isString()) {
            from = fromValue;
        } else if (auto* url = dynamicDowncast<Bun::Bindgen::Generated::JSURL>(fromValue)) {
            from = url->href(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
        }
    }

    if (!from) {
        auto* thisObject = dynamicDowncast<JSC::JSObject>(thisValue);
        if (!thisObject) [[unlikely]] {
            JSC::throwTypeError(globalObject, scope, "import.meta.resolve must be bound to an import.meta object"_s);
            RELEASE_AND_RETURN(scope, JSC::JSValue::encode(JSC::JSValue {}));
        }

        auto clientData = WebCore::clientData(vm);
        JSValue pathProperty = thisObject->getIfPropertyExists(globalObject, clientData->builtinNames().pathPublicName());
        RETURN_IF_EXCEPTION(scope, {});

        if (pathProperty && pathProperty.isString()) [[likely]] {
            from = pathProperty;
        } else {
            JSC::throwTypeError(globalObject, scope, "import.meta.resolve must be bound to an import.meta object"_s);
            RELEASE_AND_RETURN(scope, JSC::JSValue::encode(JSC::JSValue {}));
        }
    }
    ASSERT(from);

    // from.toWTFString() *should* always be the fast case, since above we check that it's a string.
    WTF::String fromWTFString = from.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});

    if (globalObject->moduleHooks()) [[unlikely]] {
        auto* importMeta = callFrame->argumentCount() < 2 ? dynamicDowncast<ImportMetaObject>(thisValue) : nullptr;
        String parentURL = importMeta ? importMeta->url : isAbsolutePath(fromWTFString) ? WTF::URL::fileURLWithFileSystemPath(fromWTFString).string()
                                                                                        : fromWTFString;
        JSValue resolved = Bun::resolveImportMetaWithHooks(globalObject, specifier, parentURL);
        RETURN_IF_EXCEPTION(scope, {});
        if (resolved)
            return JSValue::encode(resolved);
    }

    if (auto* importMeta = Bun__pretendsToBeNode ? dynamicDowncast<ImportMetaObject>(thisValue) : nullptr; importMeta && globalObject->onResolvePlugins.isEmpty() && !globalObject->onLoadPlugins.hasVirtualModules()) [[unlikely]] {
        JSValue resolved = Bun::resolveImportMetaAsNode(globalObject, specifier, importMeta->url, callFrame->argument(1));
        RETURN_IF_EXCEPTION(scope, {});
        if (resolved.isString())
            return JSValue::encode(resolved);
    }

    auto a = Bun::toString(specifier);
    auto b = Bun::toString(fromWTFString);
    ErrorableString result;
    Bun::OwnedString query;

    // Try to resolve it to a relative file path. This path is not meant to throw module resolution errors.
    if (specifier.startsWith("./"_s) || specifier.startsWith("../"_s) || specifier.startsWith("/"_s) || specifier.startsWith("file://"_s)
        || (Bun__pretendsToBeNode && (specifier == "."_s || specifier == ".."_s))
#if OS(WINDOWS)
        || specifier.startsWith(".\\"_s) || specifier.startsWith("..\\"_s) || specifier.startsWith("\\"_s)
#endif
    ) {
        bool isAnswered = false;
        if (!globalObject->onResolvePlugins.fileNamespace.filters.isEmpty()) [[unlikely]] {
            isAnswered = Bun__resolveWithOnResolve(&result, globalObject, &a, &b, &query, false);
            RETURN_IF_EXCEPTION(scope, {});
        }

        if (!isAnswered) {
            auto fromURL = fromWTFString.startsWith("file://"_s) ? WTF::URL(fromWTFString.impl()) : WTF::URL::fileURLWithFileSystemPath(fromWTFString);
            if (!fromURL.isValid()) {
                JSC::throwTypeError(globalObject, scope, "`parent` is not a valid Filepath / URL"_s);
                RELEASE_AND_RETURN(scope, JSC::JSValue::encode(JSC::JSValue {}));
            }

            WTF::URL url(fromURL, specifier.impl());
            RELEASE_AND_RETURN(scope, JSValue::encode(jsString(vm, url.string())));
        }
    } else {
        // In Node.js, `node:doesnotexist` resolves to `node:doesnotexist`
        if (specifier.startsWith("node:"_s) || specifier.startsWith("bun:"_s)) [[unlikely]] {
            return JSValue::encode(jsString(vm, specifier.impl()));
        }

        // Run it through the module resolver, errors at this point are actual errors.
        String importer = importerForResolver(fromWTFString);
        auto importerString = Bun::toString(importer);
        Bun__importMetaResolve(&result, globalObject, &a, &importerString, &query);
        RETURN_IF_EXCEPTION(scope, {});

        // `npm:foo` resolves to itself in Node.js. This comes last because a tsconfig alias can have that shape.
        if (!result.success && Bun__pretendsToBeNode && globalObject->onResolvePlugins.isEmpty() && !isAbsolutePath(specifier)) {
            if (WTF::URL url(specifier.impl()); url.isValid())
                return JSValue::encode(jsString(vm, url.string()));
        }
    }

    if (!result.success) {
        JSC::throwException(globalObject, scope, JSValue::decode(result.result.err));
        return {};
    }

    auto resultString = result.result.value.transferToWTFString();
    auto queryString = query.transferToWTFString();
    if (isAbsolutePath(resultString)) {
        // file path -> url
        resultString = WTF::URL::fileURLWithFileSystemPath(resultString).string();
    }
    RELEASE_AND_RETURN(scope, JSValue::encode(jsString(vm, (queryString.isEmpty() ? resultString : makeString(resultString, queryString)).releaseImpl())));
}

JSC_DEFINE_CUSTOM_GETTER(jsImportMetaObjectGetter_url, (JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue, PropertyName propertyName))
{
    ImportMetaObject* thisObject = dynamicDowncast<ImportMetaObject>(JSValue::decode(thisValue));
    if (!thisObject) [[unlikely]]
        return JSValue::encode(jsUndefined());

    return JSValue::encode(thisObject->urlProperty.getInitializedOnMainThread(thisObject));
}

JSC_DEFINE_CUSTOM_GETTER(jsImportMetaObjectGetter_dir, (JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue, PropertyName propertyName))
{
    ImportMetaObject* thisObject = dynamicDowncast<ImportMetaObject>(JSValue::decode(thisValue));
    if (!thisObject) [[unlikely]]
        return JSValue::encode(jsUndefined());

    return JSValue::encode(thisObject->dirProperty.getInitializedOnMainThread(thisObject));
}

JSC_DEFINE_CUSTOM_GETTER(jsImportMetaObjectGetter_file, (JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue, PropertyName propertyName))
{
    ImportMetaObject* thisObject = dynamicDowncast<ImportMetaObject>(JSValue::decode(thisValue));
    if (!thisObject) [[unlikely]]
        return JSValue::encode(jsUndefined());

    return JSValue::encode(thisObject->fileProperty.getInitializedOnMainThread(thisObject));
}

JSC_DEFINE_CUSTOM_GETTER(jsImportMetaObjectGetter_path, (JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue, PropertyName propertyName))
{
    ImportMetaObject* thisObject = dynamicDowncast<ImportMetaObject>(JSValue::decode(thisValue));
    if (!thisObject) [[unlikely]]
        return JSValue::encode(jsUndefined());

    return JSValue::encode(thisObject->pathProperty.getInitializedOnMainThread(thisObject));
}

JSC_DEFINE_CUSTOM_GETTER(jsImportMetaObjectGetter_require, (JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue, PropertyName propertyName))
{
    ImportMetaObject* thisObject = dynamicDowncast<ImportMetaObject>(JSValue::decode(thisValue));
    if (!thisObject) [[unlikely]]
        return JSValue::encode(jsUndefined());

    auto* nullable = thisObject->requireProperty.getInitializedOnMainThread(thisObject);
    return JSValue::encode(nullable ? nullable : jsUndefined());
}

// https://github.com/oven-sh/bun/issues/11754#issuecomment-2452626172
// This setter exists mainly to support various libraries doing weird things wrapping the require function.
JSC_DEFINE_CUSTOM_SETTER(jsImportMetaObjectSetter_require, (JSGlobalObject * jsGlobalObject, JSC::EncodedJSValue thisValue, JSC::EncodedJSValue encodedValue, PropertyName propertyName))
{
    ImportMetaObject* thisObject = dynamicDowncast<ImportMetaObject>(JSValue::decode(thisValue));
    if (!thisObject) [[unlikely]]
        return false;

    JSValue value = JSValue::decode(encodedValue);
    if (!value.isCell()) {
        // TODO:
        return true;
    }

    thisObject->requireProperty.set(thisObject->vm(), thisObject, value.asCell());
    return true;
}

JSC_DEFINE_HOST_FUNCTION(functionImportMeta__resolveBound, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    callFrame->setThisValue(callFrame->jsCallee()->getDirect(vm, builtinNames(vm).importerPrivateName()));
    return functionImportMeta__resolve(globalObject, callFrame);
}

// Each module has its own function, so that `const { resolve } = import.meta` works.
JSC_DEFINE_CUSTOM_GETTER(jsImportMetaObjectGetter_resolve, (JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue, PropertyName))
{
    auto& vm = JSC::getVM(globalObject);
    JSValue receiver = JSValue::decode(thisValue);
    while (auto* proxy = dynamicDowncast<ProxyObject>(receiver))
        receiver = proxy->target();
    ImportMetaObject* thisObject = dynamicDowncast<ImportMetaObject>(receiver);
    if (!thisObject) [[unlikely]]
        return JSValue::encode(JSFunction::create(vm, defaultGlobalObject(globalObject), 0, "resolve"_s, functionImportMeta__resolve, ImplementationVisibility::Public));

    if (!thisObject->resolveFunction) {
        auto* function = JSFunction::create(vm, thisObject->globalObject(), 0, "resolve"_s, functionImportMeta__resolveBound, ImplementationVisibility::Public);
        function->putDirect(vm, builtinNames(vm).importerPrivateName(), thisObject);
        thisObject->resolveFunction.set(vm, thisObject, function);
    }
    return JSValue::encode(thisObject->resolveFunction.get());
}

JSC_DEFINE_CUSTOM_SETTER(jsImportMetaObjectSetter_resolve, (JSGlobalObject * globalObject, JSC::EncodedJSValue thisValue, JSC::EncodedJSValue value, PropertyName propertyName))
{
    JSObject* thisObject = JSValue::decode(thisValue).getObject();
    return thisObject && thisObject->createDataProperty(globalObject, propertyName, JSValue::decode(value), true);
}

// Registered as a CustomValue, so `thisValue` is the prototype that holds the property, not `import.meta`.
JSC_DEFINE_CUSTOM_GETTER(jsImportMetaObjectGetter_env, (JSGlobalObject * jsGlobalObject, JSC::EncodedJSValue thisValue, PropertyName propertyName))
{
    auto* globalObject = uncheckedDowncast<Zig::GlobalObject>(jsGlobalObject);
    if (!isBunTest) [[likely]] {
        auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
        JSObject* env = globalObject->processEnvObject();
        RETURN_IF_EXCEPTION(scope, {});
        return JSValue::encode(env);
    }

    JSObject* env = Bun::createImportMetaEnvForTests(globalObject);
    asObject(JSValue::decode(thisValue))->putDirect(JSC::getVM(globalObject), propertyName, env, PropertyAttribute::ReadOnly | PropertyAttribute::DontDelete);
    return JSValue::encode(env);
}

extern "C" JSC::EncodedJSValue SYSV_ABI BunObject_getter_main(JSC::JSGlobalObject*);

JSC_DEFINE_CUSTOM_GETTER(jsImportMetaObjectGetter_main, (JSGlobalObject * lexicalGlobalObject, JSC::EncodedJSValue thisValue, PropertyName propertyName))
{
    ImportMetaObject* thisObject = dynamicDowncast<ImportMetaObject>(JSValue::decode(thisValue));
    if (!thisObject) [[unlikely]]
        return JSValue::encode(jsUndefined());

    // Only Zig::GlobalObject creates ImportMetaObject structures (see createStructure). Its Bun.main and thread
    // are the ones that matter, no matter which realm reads the property.
    auto* globalObject = uncheckedDowncast<Zig::GlobalObject>(thisObject->globalObject());
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (Bun::JSModuleGraph* graph = thisObject->moduleGraph()) {
        JSValue mainPath = graph->mainPath();
        if (!mainPath.isString())
            return JSValue::encode(jsBoolean(false));
        // The graph's main is a registry key: the path, and the query if there is one.
        WTF::URL url(thisObject->url.impl());
        auto mainKey = asString(mainPath)->value(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
#if OS(WINDOWS)
        if (Bun::hasCompiledModules()) [[unlikely]] {
            auto key = makeString(url.fileSystemPath(), url.queryWithLeadingQuestionMark());
            return JSValue::encode(jsBoolean(url.protocolIsFile() && WTF::equal(makeStringByReplacingAll(mainKey->get(), '/', '\\'), makeStringByReplacingAll(key, '/', '\\').impl())));
        }
#endif
        return JSValue::encode(jsBoolean(url.protocolIsFile() && WTF::equal(mainKey->get(), makeString(url.fileSystemPath(), url.queryWithLeadingQuestionMark()).impl())));
    }

    if (Bun__pretendsToBeNode && thisObject->url.endsWith("/[eval1]"_s))
        return JSValue::encode(jsBoolean(true));
    // In an executable, `require.main === module` in a CommonJS file reads this property, and the file that a Worker starts with is the main module of its thread.
    if (!globalObject->scriptExecutionContext()->isMainThread() && !Bun__pretendsToBeNode && !(Bun::hasCompiledModules() && JSC::AOT::entryPointIsCommonJS(globalObject)))
        return JSValue::encode(jsBoolean(false));
    JSValue bunMain = JSValue::decode(BunObject_getter_main(globalObject));
    RETURN_IF_EXCEPTION(scope, {});
    JSValue path = thisObject->pathProperty.getInitializedOnMainThread(thisObject);
    bool isMain = JSValue::strictEqual(globalObject, path, bunMain);
    RETURN_IF_EXCEPTION(scope, {});
    if (!isMain && Bun__pretendsToBeNode && bunMain.isString() && thisObject->url.startsWith("data:"_s)) [[unlikely]] {
        auto name = asString(bunMain)->value(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        isMain = WTF::equal(name->get(), thisObject->url.impl());
    }
    // The name of a text that a Worker starts from is no path. createFromSpecifier() makes a path of it for this object.
    if (!isMain && Bun::hasCompiledModules() && bunMain.isString()) [[unlikely]] {
        auto name = asString(bunMain)->value(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        isMain = WTF::equal(URL::fileURLWithFileSystemPath(name.data).string(), thisObject->url.impl());
        // `Bun.main = require.resolve("./other.cjs")` stores where the file lay when the program was built.
        if (String known = isMain ? String() : Bun::pathInExecutable(name->get()); !known.isNull())
            isMain = WTF::equal(URL::fileURLWithFileSystemPath(known).string(), thisObject->url.impl());
    }

    return JSValue::encode(jsBoolean(isMain));
}

static const HashTableValue ImportMetaObjectPrototypeValues[] = {
    { "dir"_s, static_cast<unsigned>(JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::CustomAccessor | PropertyAttribute::DontDelete), NoIntrinsic, { HashTableValue::GetterSetterType, jsImportMetaObjectGetter_dir, 0 } },
    { "dirname"_s, static_cast<unsigned>(JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::CustomAccessor | PropertyAttribute::DontDelete), NoIntrinsic, { HashTableValue::GetterSetterType, jsImportMetaObjectGetter_dir, 0 } },
    { "env"_s, static_cast<unsigned>(JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::CustomValue | PropertyAttribute::DontDelete), NoIntrinsic, { HashTableValue::GetterSetterType, jsImportMetaObjectGetter_env, 0 } },
    { "file"_s, static_cast<unsigned>(JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::CustomAccessor | PropertyAttribute::DontDelete), NoIntrinsic, { HashTableValue::GetterSetterType, jsImportMetaObjectGetter_file, 0 } },
    { "filename"_s, static_cast<unsigned>(JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::CustomAccessor | PropertyAttribute::DontDelete), NoIntrinsic, { HashTableValue::GetterSetterType, jsImportMetaObjectGetter_path, 0 } },
    { "main"_s, static_cast<unsigned>(JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::CustomAccessor | PropertyAttribute::DontDelete), NoIntrinsic, { HashTableValue::GetterSetterType, jsImportMetaObjectGetter_main, 0 } },
    { "path"_s, static_cast<unsigned>(JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::CustomAccessor | PropertyAttribute::DontDelete), NoIntrinsic, { HashTableValue::GetterSetterType, jsImportMetaObjectGetter_path, 0 } },
    { "require"_s, static_cast<unsigned>(JSC::PropertyAttribute::CustomAccessor | PropertyAttribute::DontDelete), NoIntrinsic, { HashTableValue::GetterSetterType, jsImportMetaObjectGetter_require, jsImportMetaObjectSetter_require } },
    { "resolve"_s, static_cast<unsigned>(JSC::PropertyAttribute::CustomAccessor | PropertyAttribute::DontDelete), NoIntrinsic, { HashTableValue::GetterSetterType, jsImportMetaObjectGetter_resolve, jsImportMetaObjectSetter_resolve } },
    { "resolveSync"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function | PropertyAttribute::DontDelete), NoIntrinsic, { HashTableValue::NativeFunctionType, functionImportMeta__resolveSync, 0 } },
    { "url"_s, static_cast<unsigned>(JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::CustomAccessor | PropertyAttribute::DontDelete), NoIntrinsic, { HashTableValue::GetterSetterType, jsImportMetaObjectGetter_url, 0 } },
};

static const HashTableValue ImportMetaObjectBakePrototypeValues[] = {
    { "bakeBuiltin"_s, static_cast<unsigned>(JSC::PropertyAttribute::Builtin | PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly), NoIntrinsic, { HashTableValue::BuiltinGeneratorType, commonJSRequireESMCodeGenerator, 0 } },
    { "dir"_s, static_cast<unsigned>(JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::CustomAccessor | PropertyAttribute::DontDelete), NoIntrinsic, { HashTableValue::GetterSetterType, jsImportMetaObjectGetter_dir, 0 } },
    { "dirname"_s, static_cast<unsigned>(JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::CustomAccessor | PropertyAttribute::DontDelete), NoIntrinsic, { HashTableValue::GetterSetterType, jsImportMetaObjectGetter_dir, 0 } },
    { "env"_s, static_cast<unsigned>(JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::CustomValue | PropertyAttribute::DontDelete), NoIntrinsic, { HashTableValue::GetterSetterType, jsImportMetaObjectGetter_env, 0 } },
    { "file"_s, static_cast<unsigned>(JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::CustomAccessor | PropertyAttribute::DontDelete), NoIntrinsic, { HashTableValue::GetterSetterType, jsImportMetaObjectGetter_file, 0 } },
    { "filename"_s, static_cast<unsigned>(JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::CustomAccessor | PropertyAttribute::DontDelete), NoIntrinsic, { HashTableValue::GetterSetterType, jsImportMetaObjectGetter_path, 0 } },
    { "main"_s, static_cast<unsigned>(JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::CustomAccessor | PropertyAttribute::DontDelete), NoIntrinsic, { HashTableValue::GetterSetterType, jsImportMetaObjectGetter_main, 0 } },
    { "path"_s, static_cast<unsigned>(JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::CustomAccessor | PropertyAttribute::DontDelete), NoIntrinsic, { HashTableValue::GetterSetterType, jsImportMetaObjectGetter_path, 0 } },
    { "require"_s, static_cast<unsigned>(JSC::PropertyAttribute::CustomAccessor | PropertyAttribute::DontDelete), NoIntrinsic, { HashTableValue::GetterSetterType, jsImportMetaObjectGetter_require, jsImportMetaObjectSetter_require } },
    { "resolve"_s, static_cast<unsigned>(JSC::PropertyAttribute::CustomAccessor | PropertyAttribute::DontDelete), NoIntrinsic, { HashTableValue::GetterSetterType, jsImportMetaObjectGetter_resolve, jsImportMetaObjectSetter_resolve } },
    { "resolveSync"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function | PropertyAttribute::DontDelete), NoIntrinsic, { HashTableValue::NativeFunctionType, functionImportMeta__resolveSync, 0 } },
    { "url"_s, static_cast<unsigned>(JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::CustomAccessor | PropertyAttribute::DontDelete), NoIntrinsic, { HashTableValue::GetterSetterType, jsImportMetaObjectGetter_url, 0 } },
};

class ImportMetaObjectPrototype : public JSC::JSNonFinalObject {
public:
    DECLARE_INFO;
    using Base = JSC::JSNonFinalObject;

    static Structure* createStructure(JSC::VM& vm, JSC::JSGlobalObject* globalObject)
    {
        return Structure::create(vm, globalObject, globalObject->objectPrototype(), TypeInfo(ObjectType, StructureFlags), info());
    }

    static ImportMetaObjectPrototype* create(JSC::VM& vm, JSC::Structure* structure, bool isBake = false)
    {
        ImportMetaObjectPrototype* prototype = new (NotNull, Bun::allocatePlainObjectCell(vm, sizeof(ImportMetaObjectPrototype))) ImportMetaObjectPrototype(vm, structure);
        prototype->finishCreation(vm, isBake);
        return prototype;
    }

    template<typename CellType, JSC::SubspaceAccess>
    static JSC::GCClient::IsoSubspace* subspaceFor(JSC::VM& vm)
    {
        STATIC_ASSERT_ISO_SUBSPACE_SHARABLE(ImportMetaObjectPrototype, Base);
        return &vm.plainObjectSpace();
    }

    void finishCreation(JSC::VM& vm, bool isBake)
    {
        Base::finishCreation(vm);

        // Use the appropriate prototype values based on whether this is a bake import meta object
        if (isBake) {
            Bun::reifyStaticPropertyTable(vm, ImportMetaObject::info(), ImportMetaObjectBakePrototypeValues, *this);
        } else {
            Bun::reifyStaticPropertyTable(vm, ImportMetaObject::info(), ImportMetaObjectPrototypeValues, *this);
        }
        Bun::putToStringTagWithoutTransition(vm, this, info());
    }

    ImportMetaObjectPrototype(JSC::VM& vm, JSC::Structure* structure)
        : Base(vm, structure)
    {
    }
};

const ClassInfo ImportMetaObjectPrototype::s_info = {
    "ImportMeta"_s,

    &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(ImportMetaObjectPrototype)
};

JSC::Structure* ImportMetaObject::createStructure(JSC::VM& vm, JSC::JSGlobalObject* globalObject, bool isBake)
{
    ImportMetaObjectPrototype* prototype = ImportMetaObjectPrototype::create(vm,
        ImportMetaObjectPrototype::createStructure(vm, globalObject),
        isBake);

    return Bun::createClassStructure(vm, globalObject, prototype, JSC::TypeInfo(ObjectType, StructureFlags), ImportMetaObject::info());
}

void ImportMetaObject::finishCreation(VM& vm)
{
    Base::finishCreation(vm);
    ASSERT(inherits(info()));

    this->requireProperty.initLater([](const JSC::LazyProperty<JSC::JSObject, JSC::JSCell>::Initializer& init) {
        auto scope = DECLARE_THROW_SCOPE(init.vm);
        ImportMetaObject* meta = uncheckedDowncast<ImportMetaObject>(init.owner);

        WTF::URL url = isAbsolutePath(meta->url) ? WTF::URL::fileURLWithFileSystemPath(meta->url) : WTF::URL(meta->url.impl());
        WTF::String path;

        if (url.isValid()) {
            if (url.protocolIsFile()) {
                path = url.fileSystemPath();
            } else {
                path = url.path().toString();
            }
        } else {
            path = meta->url;
        }

        auto* object = Bun::JSCommonJSModule::createBoundRequireFunction(init.vm, meta->globalObject(), path, meta->moduleGraph());
        RETURN_IF_EXCEPTION(scope, );
        ASSERT(object);
        if (meta->isOfCompiledModule)
            Bun::didCreateRequireOfCompiledModule(object);
        init.set(uncheckedDowncast<JSFunction>(object));
    });
    this->urlProperty.initLater([](const JSC::LazyProperty<JSC::JSObject, JSC::JSString>::Initializer& init) {
        ImportMetaObject* meta = uncheckedDowncast<ImportMetaObject>(init.owner);
        init.set(jsString(init.vm, meta->url.impl()));
    });
    this->dirProperty.initLater([](const JSC::LazyProperty<JSC::JSObject, JSC::JSString>::Initializer& init) {
        ImportMetaObject* meta = uncheckedDowncast<ImportMetaObject>(init.owner);

        WTF::URL url(meta->url.impl());
        WTF::String dirname;

        if (url.protocolIsFile()) {
            dirname = url.fileSystemPath();
        } else {
            dirname = url.path().toString();
        }

        if (dirname.endsWith(PLATFORM_SEP_s)) {
            dirname = dirname.substring(0, dirname.length() - 1);
        } else if (dirname.contains(PLATFORM_SEP)) {
            dirname = dirname.substring(0, dirname.reverseFind(PLATFORM_SEP));
        }

        init.set(jsString(init.vm, dirname.impl()));
    });
    this->fileProperty.initLater([](const JSC::LazyProperty<JSC::JSObject, JSC::JSString>::Initializer& init) {
        ImportMetaObject* meta = uncheckedDowncast<ImportMetaObject>(init.owner);

        WTF::URL url(meta->url.impl());
        WTF::String path;

        if (url.protocolIsFile()) {
            path = url.fileSystemPath();
        } else {
            path = url.path().toString();
        }

        WTF::String filename;
        if (path.endsWith(PLATFORM_SEP_s)) {
            filename = path.substring(path.reverseFind(PLATFORM_SEP, path.length() - 2) + 1);
        } else {
            filename = path.substring(path.reverseFind(PLATFORM_SEP) + 1);
        }

        init.set(jsString(init.vm, filename.impl()));
    });
    this->pathProperty.initLater([](const JSC::LazyProperty<JSC::JSObject, JSC::JSString>::Initializer& init) {
        ImportMetaObject* meta = uncheckedDowncast<ImportMetaObject>(init.owner);

        WTF::URL url(meta->url.impl());
        if (url.protocolIsFile()) {
            init.set(jsString(init.vm, url.fileSystemPath()));
        } else {
            init.set(jsString(init.vm, url.path()));
        }
    });
}

void ImportMetaObject::setModuleGraph(JSC::VM& vm, Bun::JSModuleGraph* graph)
{
    m_moduleGraph.setMayBeNull(vm, this, graph);
}

template<typename Visitor>
void ImportMetaObject::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    ImportMetaObject* fn = uncheckedDowncast<ImportMetaObject>(cell);
    ASSERT_GC_OBJECT_INHERITS(fn, info());
    Base::visitChildren(fn, visitor);

    visitor.append(fn->m_moduleGraph);
    visitor.append(fn->resolveFunction);
    fn->requireProperty.visit(visitor);
    fn->urlProperty.visit(visitor);
    fn->dirProperty.visit(visitor);
    fn->fileProperty.visit(visitor);
    fn->pathProperty.visit(visitor);
}

DEFINE_VISIT_CHILDREN(ImportMetaObject);

void ImportMetaObject::analyzeHeap(JSCell* cell, HeapAnalyzer& analyzer)
{
    Base::analyzeHeap(cell, analyzer);
}

JSValue ImportMetaObject::getPrototype(JSObject* object, JSC::JSGlobalObject* globalObject)
{
    ASSERT(object->inherits(info()));
    return jsNull();
}

const JSC::ClassInfo ImportMetaObject::s_info = { "ImportMeta"_s, &Base::s_info, nullptr, nullptr,
    CREATE_METHOD_TABLE(ImportMetaObject) };
}
