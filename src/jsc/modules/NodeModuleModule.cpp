#include "root.h"
#include "headers-handwritten.h"
#include "NodeModuleModule.h"
#include "CodeGenerationFromStrings.h"
#include "BunCompiledModules.h"
#include "ModuleGraph.h"
#include "Path.h"
#include "WebCoreJSBuiltins.h"

#include <JavaScriptCore/EvalOrigin.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/VM.h>
#include <JavaScriptCore/JSString.h>
#include <JavaScriptCore/FunctionPrototype.h>
#include <JavaScriptCore/LazyPropertyInlines.h>
#include <JavaScriptCore/VMTrapsInlines.h>
#include <JavaScriptCore/CallData.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/JSBoundFunction.h>
#include <JavaScriptCore/JSModuleEnvironment.h>
#include <JavaScriptCore/JSModuleLoader.h>
#include <JavaScriptCore/JSModuleNamespaceObject.h>
#include <JavaScriptCore/ModuleRegistryEntry.h>
#include <JavaScriptCore/SyntheticModuleRecord.h>
#include <JavaScriptCore/IteratorOperations.h>
#include "JavaScriptCore/Completion.h"
#include "JavaScriptCore/JSNativeStdFunction.h"
#include <wtf/ScopedLambda.h>
#include "JSCommonJSExtensions.h"

#include "PathInlines.h"
#include "ZigGlobalObject.h"
#include "headers.h"
#include "ErrorCode.h"
#include "NodeValidator.h"
#include "VectorSizeLimit.h"
#include "BunString.h"

#include "GeneratedNodeModuleModule.h"
#include "BunProcess.h"
#include "ModuleHooks.h"
#include "NodeCommandLine.h"
#include "NodeRequireModule.h"
#include "isBuiltinModule.h"
#include <JavaScriptCore/JSModuleEnvironment.h>
#include <JavaScriptCore/JSModuleLoader.h>
#include <JavaScriptCore/JSModuleNamespaceObject.h>
#include <JavaScriptCore/ModuleRegistryEntry.h>
#include <JavaScriptCore/SyntheticModuleRecord.h>
#include <JavaScriptCore/JSBoundFunction.h>
#include "GeneratedResolverJsc.h"
#include "GeneratedSourcemap.h"

namespace Bun {

using namespace JSC;

JSC_DECLARE_HOST_FUNCTION(jsFunctionFindPath);
JSC_DECLARE_HOST_FUNCTION(jsFunctionIsBuiltinModule);
JSC_DECLARE_HOST_FUNCTION(jsFunctionNodeModuleCreateRequire);
JSC_DECLARE_HOST_FUNCTION(jsFunctionNodeModuleModuleConstructor);
JSC_DECLARE_HOST_FUNCTION(jsFunctionResolveFileName);
JSC_DECLARE_HOST_FUNCTION(jsFunctionResolveLookupPaths);
JSC_DECLARE_HOST_FUNCTION(jsFunctionWrap);

JSC_DECLARE_CUSTOM_GETTER(getterRequireFunction);
JSC_DECLARE_CUSTOM_SETTER(setterRequireFunction);

// This is a list of builtin module names that do not have the node prefix. It
// also includes Bun's builtin modules, as well as Bun's thirdparty overrides.
// The reason for overstuffing this list is so that uses that use these as the
// 'external' option to a bundler will properly exclude things like 'ws' which
// only work with Bun's native 'ws' implementation and not the JS one on NPM.
static constexpr ASCIILiteral builtinModuleNames[] = {
    "_http_agent"_s,
    "_http_client"_s,
    "_http_common"_s,
    "_http_incoming"_s,
    "_http_outgoing"_s,
    "_http_server"_s,
    "_stream_duplex"_s,
    "_stream_passthrough"_s,
    "_stream_readable"_s,
    "_stream_transform"_s,
    "_stream_wrap"_s,
    "_stream_writable"_s,
    "_tls_common"_s,
    "_tls_wrap"_s,
    "assert"_s,
    "assert/strict"_s,
    "async_hooks"_s,
    "buffer"_s,
    "bun:ffi"_s,
    "bun:jsc"_s,
    "bun:sqlite"_s,
    "bun:test"_s,
    "bun"_s,
    "child_process"_s,
    "cluster"_s,
    "console"_s,
    "constants"_s,
    "crypto"_s,
    "dgram"_s,
    "diagnostics_channel"_s,
    "dns"_s,
    "dns/promises"_s,
    "domain"_s,
    "events"_s,
    "fs"_s,
    "fs/promises"_s,
    "http"_s,
    "http2"_s,
    "https"_s,
    "inspector"_s,
    "inspector/promises"_s,
    "module"_s,
    "net"_s,
    "node:ffi"_s,
    "node:sea"_s,
    "node:sqlite"_s,
    "node:test"_s,
    "node:test/reporters"_s,
    "os"_s,
    "path"_s,
    "path/posix"_s,
    "path/win32"_s,
    "perf_hooks"_s,
    "process"_s,
    "punycode"_s,
    "querystring"_s,
    "readline"_s,
    "readline/promises"_s,
    "repl"_s,
    "stream"_s,
    "stream/consumers"_s,
    "stream/promises"_s,
    "stream/web"_s,
    "string_decoder"_s,
    "sys"_s,
    "timers"_s,
    "timers/promises"_s,
    "tls"_s,
    "trace_events"_s,
    "tty"_s,
    "undici"_s,
    "url"_s,
    "util"_s,
    "util/types"_s,
    "v8"_s,
    "vm"_s,
    "wasi"_s,
    "worker_threads"_s,
    "ws"_s,
    "zlib"_s,
};

template<std::size_t N, class T> consteval std::size_t countof(T (&)[N])
{
    return N;
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionNodeModuleModuleCall,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callFrame))
{
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionNodeModuleModuleConstructor,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callFrame))
{

    // In node, this is supposed to be the actual CommonJSModule constructor.
    // We are cutting a huge corner by not doing all that work.
    // This code is only to support babel.
    auto& vm = JSC::getVM(globalObject);
    JSString* idString = JSC::jsString(vm, WTF::String("."_s));

    JSString* dirname = jsEmptyString(vm);

    // TODO: handle when JSGlobalObject !== Zig::GlobalObject, such as in node:vm
    Structure* structure = static_cast<Zig::GlobalObject*>(globalObject)
                               ->CommonJSModuleObjectStructure();

    // TODO: handle ShadowRealm, node:vm, new.target, subclasses
    JSValue idValue = callFrame->argument(0);
    JSValue parentValue = callFrame->argument(1);

    auto scope = DECLARE_THROW_SCOPE(vm);
    if (idValue.isString()) {
        idString = idValue.toString(globalObject);
        RETURN_IF_EXCEPTION(scope, {});

        auto index = idString->tryGetValue()->reverseFind('/', idString->length());

        if (index != WTF::notFound) {
            dirname = JSC::jsSubstring(globalObject, idString, 0, index);
            RETURN_IF_EXCEPTION(scope, {});
        }
    }

    auto* out = Bun::JSCommonJSModule::create(vm, structure, idString, jsNull(),
        dirname, SourceCode());
    // A module made in a Bun.ModuleGraph's context is that graph's: what it requires and compiles
    // loads into the graph, over the graph's `globals`.
    out->setModuleGraph(vm, Bun::currentModuleGraph(defaultGlobalObject(globalObject)));

    if (!parentValue.isUndefined()) {
        out->putDirect(vm, JSC::Identifier::fromString(vm, "parent"_s), parentValue,
            0);
    }

    out->putDirect(vm, JSC::Identifier::fromString(vm, "exports"_s),
        JSC::constructEmptyObject(globalObject), 0);
    // It does not inherit from Module.prototype.
    out->putDirect(vm, WebCore::builtinNames(vm).requirePublicName(), globalObject->getDirect(vm, WebCore::builtinNames(vm).overridableRequirePrivateName()), PropertyAttribute::DontEnum | 0);

    return JSValue::encode(out);
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionIsBuiltinModule,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue moduleName = callFrame->argument(0);
    if (!moduleName.isString()) {
        return JSValue::encode(jsBoolean(false));
    }

    auto moduleStr = moduleName.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, JSValue::encode(jsBoolean(false)));

    return JSValue::encode(jsBoolean(Bun::isBuiltinModule(moduleStr)));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionWrap, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSString* code = callFrame->argument(0).toStringOrNull(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (!code) {
        return JSC::JSValue::encode(JSC::jsUndefined());
    }

    JSString* prefix = jsString(
        vm,
        String(
            "(function (exports, require, module, __filename, __dirname) { "_s));
    JSString* suffix = jsString(vm, String("\n});"_s));

    RELEASE_AND_RETURN(scope, JSValue::encode(jsString(globalObject, prefix, code, suffix)));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionNodeModuleCreateRequire,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (callFrame->argumentCount() < 1) {
        return Bun::throwError(globalObject, scope,
            Bun::ErrorCode::ERR_MISSING_ARGS,
            "createRequire() requires at least one argument"_s);
    }

    auto argument = callFrame->uncheckedArgument(0);
    auto val = argument.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});

    WTF::String parentURLForHooks;
    if (!isAbsolutePath(val)) {
        WTF::URL url(val);
        if (!url.isValid()) {
            ERR::INVALID_ARG_VALUE(scope, globalObject,
                "filename"_s, argument,
                "must be a file URL object, file URL string, or absolute path string"_s);
            RELEASE_AND_RETURN(scope, {});
        }
        if (!url.protocolIsFile()) {
            ERR::INVALID_ARG_VALUE(scope, globalObject,
                "filename"_s, argument,
                "must be a file URL object, file URL string, or absolute path string"_s);
            RELEASE_AND_RETURN(scope, {});
        }
        val = url.fileSystemPath();
        if (url.hasQuery() || url.hasFragmentIdentifier())
            parentURLForHooks = url.string();
    }

    bool trailingSlash = val.endsWith('/');
#if OS(WINDOWS)
    if (val.endsWith('\\')) {
        trailingSlash = true;
    }
#endif

    // https://github.com/nodejs/node/blob/2eff28fb7a93d3f672f80b582f664a7c701569fb/lib/internal/modules/cjs/loader.js#L1603-L1620
    if (trailingSlash) {
        JSValue joined = Bun::pathJoin(globalObject, jsString(vm, val), jsNontrivialString(vm, "noop.js"_s));
        RETURN_IF_EXCEPTION(scope, {});
        val = joined.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
    }

    // Called in a Bun.ModuleGraph's context: that graph's require().
    JSObject* require = Bun::JSCommonJSModule::createBoundRequireFunction(vm, globalObject, val, Bun::currentModuleGraph(defaultGlobalObject(globalObject)));
    if (Bun::hasCompiledModules()) [[unlikely]] {
        RETURN_IF_EXCEPTION(scope, {});
        Bun::didCreateRequire(vm, callFrame, require);
    }
    if (!parentURLForHooks.isNull()) [[unlikely]] {
        RETURN_IF_EXCEPTION(scope, {});
        asObject(uncheckedDowncast<JSBoundFunction>(require)->boundThis())->putDirect(vm, builtinNames(vm).urlPrivateName(), jsString(vm, parentURLForHooks));
    }
    RELEASE_AND_RETURN(scope, JSValue::encode(require));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionResolveFileName,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    switch (callFrame->argumentCount()) {
    case 0: {
        // not "requires" because "require" could be confusing
        JSC::throwTypeError(globalObject, scope, "Module._resolveFilename needs 2+ arguments (a string)"_s);
        return {};
    }
    default: {
        JSC::JSValue moduleName = callFrame->argument(0);
        JSC::JSValue fromValue = callFrame->argument(1);
        JSC::JSValue optionsValue = callFrame->argument(3); // 4th argument is options
        auto& names = builtinNames(vm);

        if (moduleName.isUndefinedOrNull()) {
            JSC::throwTypeError(globalObject, scope, "Module._resolveFilename expects a string"_s);
            return {};
        }

        // Extract filename string from fromValue
        // Follows pattern: typeof this === "string" ? this : (this?.filename ?? this?.id ?? "")
        if (!fromValue.isString()) {
            if (
                // fast path: it's a real CommonJS module object.
                auto* cjs = dynamicDowncast<Bun::JSCommonJSModule>(fromValue)) {
                fromValue = cjs->filename();
            } else if (fromValue.isObject()) {
                // slow path: userland code did something weird. Try filename first, then id
                auto* obj = fromValue.getObject();
                auto filenameValue = obj->getIfPropertyExists(globalObject, names.filenamePublicName());
                RETURN_IF_EXCEPTION(scope, {});

                if (filenameValue && filenameValue.isString()) {
                    fromValue = filenameValue;
                } else {
                    auto idValue = obj->getIfPropertyExists(globalObject, vm.propertyNames->id);
                    RETURN_IF_EXCEPTION(scope, {});

                    if (idValue && idValue.isString()) {
                        fromValue = idValue;
                    } else {
                        // Fallback to empty string if no valid filename or id
                        fromValue = jsEmptyString(vm);
                    }
                }
            } else {
                // Not a string, not an object - use empty string
                fromValue = jsEmptyString(vm);
            }
        }

        // Handle options.paths if provided
        JSC::JSValue pathsValue = JSC::jsUndefined();
        if (optionsValue.isObject()) {
            pathsValue = optionsValue.getObject()->get(globalObject, JSC::Identifier::fromString(vm, "paths"_s));
            RETURN_IF_EXCEPTION(scope, {});
        }

        JSC::EncodedJSValue result;

        // If paths are provided, use Bun__resolveSyncWithPaths
        if (!pathsValue.isUndefinedOrNull()) {
            // Node.js requires options.paths to be an array
            bool pathsIsArray = JSC::isArray(globalObject, pathsValue);
            RETURN_IF_EXCEPTION(scope, {});
            if (!pathsIsArray) {
                Bun::throwError(globalObject, scope,
                    Bun::ErrorCode::ERR_INVALID_ARG_TYPE,
                    "options.paths must be an array"_s);
                return {};
            }

            WTF::Vector<Bun::OwnedString> paths;

            // Iterate through the array using forEachInIterable
            forEachInIterable(globalObject, pathsValue, [&](JSC::VM&, JSC::JSGlobalObject* lexicalGlobalObject, JSC::JSValue item) {
                if (scope.exception())
                    return;

                WTF::String pathStr = item.toWTFString(lexicalGlobalObject);
                if (scope.exception())
                    return;

                if (!Bun::tryAppendWithinLimit(paths, Bun::toStringRef(WTF::move(pathStr)))) [[unlikely]]
                    throwOutOfMemoryError(lexicalGlobalObject, scope);
            });
            RETURN_IF_EXCEPTION(scope, {});

            result = Bun__resolveSyncWithPaths(globalObject, JSC::JSValue::encode(moduleName), JSValue::encode(fromValue), false, true, paths.begin(), paths.size());
            RETURN_IF_EXCEPTION(scope, {});

            if (!JSC::JSValue::decode(result).isString()) {
                JSC::throwException(globalObject, scope, JSC::JSValue::decode(result));
                return {};
            }

            return result;
        }

        // No paths provided, use regular resolution
        result = Bun__resolveSync(globalObject, JSC::JSValue::encode(moduleName), JSValue::encode(fromValue), false, true);
        RETURN_IF_EXCEPTION(scope, {});

        if (!JSC::JSValue::decode(result).isString()) {
            JSC::throwException(globalObject, scope, JSC::JSValue::decode(result));
            return {};
        }

        return result;
    }
    }
}

JSC_DEFINE_CUSTOM_GETTER(nodeModuleResolveFilename,
    (JSGlobalObject * lexicalGlobalObject,
        EncodedJSValue thisValue,
        PropertyName propertyName))
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    if (globalObject->hasOverriddenModuleResolveFilenameFunction) [[unlikely]] {
        return JSValue::encode(globalObject->m_moduleResolveFilenameOverride.get());
    }
    return JSValue::encode(
        globalObject->m_moduleResolveFilenameFunction.getInitializedOnMainThread(
            globalObject));
}

JSC_DEFINE_CUSTOM_SETTER(setNodeModuleResolveFilename,
    (JSGlobalObject * lexicalGlobalObject,
        EncodedJSValue thisValue, EncodedJSValue encodedValue,
        PropertyName propertyName))
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto value = JSValue::decode(encodedValue);
    bool isOriginal = false;
    if (value.isCallable()) {
        JSC::CallData callData = JSC::getCallData(value);

        if (callData.type == JSC::CallData::Type::Native) {
            if (callData.native.function.untaggedPtr() == &jsFunctionResolveFileName) {
                isOriginal = true;
            }
        }
    }

    auto scope = DECLARE_THROW_SCOPE(lexicalGlobalObject->vm());
    Bun::willChangeRequireOverride(globalObject, JSC::AOT::RequireOverride::ResolveFilename, !isOriginal);
    RETURN_IF_EXCEPTION(scope, false);

    if (isOriginal) {
        globalObject->hasOverriddenModuleResolveFilenameFunction = false;
        globalObject->m_moduleResolveFilenameOverride.clear();
    } else {
        globalObject->m_moduleResolveFilenameOverride.set(
            lexicalGlobalObject->vm(), globalObject, value);
        globalObject->hasOverriddenModuleResolveFilenameFunction = true;
    }

    return true;
}

PathResolveModule getParent(VM& vm, JSGlobalObject* global, JSValue maybe_parent)
{
    PathResolveModule value { nullptr, nullptr, false };

    if (!maybe_parent) {
        return value;
    }

    auto parent = maybe_parent.getObject();
    if (!parent) {
        return value;
    }

    auto scope = DECLARE_THROW_SCOPE(vm);
    const auto& builtinNames = Bun::builtinNames(vm);
    JSValue paths = parent->get(global, builtinNames.pathsPublicName());
    RETURN_IF_EXCEPTION(scope, value);
    if (paths.isCell()) {
        value.paths = dynamicDowncast<JSArray>(paths);
    }

    JSValue filename = parent->get(global, builtinNames.filenamePublicName());
    RETURN_IF_EXCEPTION(scope, value);
    if (filename.isString()) {
        value.filename = filename.toString(global);
    }
    if (auto* module = dynamicDowncast<JSCommonJSModule>(parent))
        value.dirname = module->m_dirname.get();
    RELEASE_AND_RETURN(scope, value);
}

// https://github.com/nodejs/node/blob/40ef9d541ed79470977f90eb445c291b95ab75a0/lib/internal/modules/cjs/loader.js#L895
JSC_DEFINE_HOST_FUNCTION(jsFunctionResolveLookupPaths,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    String request = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});

    // A builtin name is short, so a request whose UTF-8 form does not fit in a buffer is not one.
    if (auto utf8 = UTF8View::tryCreate(request)) {
        auto span = utf8->span();
        if (ModuleLoader__isBuiltin(span.data(), span.size())) {
            return JSC::JSValue::encode(JSC::jsNull());
        }
    }

    PathResolveModule parent = getParent(vm, globalObject, callFrame->argument(1));
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, JSC::JSValue::encode(resolveLookupPaths(globalObject, request, parent)));
}

extern "C" JSC::EncodedJSValue NodeModuleModule__globalPaths(JSGlobalObject*);

static JSValue withGlobalPaths(JSGlobalObject* globalObject, JSArray* paths)
{
    if (!Bun__pretendsToBeNode)
        return paths;
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSValue globalPaths = JSValue::decode(NodeModuleModule__globalPaths(globalObject));
    RETURN_IF_EXCEPTION(scope, {});
    for (unsigned i = 0; i < asArray(globalPaths)->length(); i++) {
        JSValue path = asArray(globalPaths)->getIndex(globalObject, i);
        RETURN_IF_EXCEPTION(scope, {});
        paths->putDirectIndex(globalObject, paths->length(), path);
        RETURN_IF_EXCEPTION(scope, {});
    }
    return paths;
}

// Whether `filename` is a file in `dirname` with a query like `?a/b` behind it.
static bool hasQueryWithSeparator(StringView filename, StringView dirname)
{
    const auto isSeparator = [](char16_t c) { return c == '/' || c == PLATFORM_SEP; };
    unsigned name = dirname.length() + 1;
    size_t query = filename.find('?', name);
    if (query == notFound || dirname.isEmpty() || !filename.startsWith(dirname) || !isSeparator(filename[name - 1]))
        return false;
    size_t separator = filename.find(isSeparator, name);
    return separator != notFound && separator > query;
}

JSC::JSValue resolveLookupPaths(JSC::JSGlobalObject* globalObject, String request, PathResolveModule parent)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    // Check for node modules paths.
    if (request.codeUnitAt(0) != '.' || (request.length() > 1 && request.codeUnitAt(1) != '.' && request.codeUnitAt(1) != '/' &&
#if OS(WINDOWS)
            request.codeUnitAt(1) != '\\'
#else
            true
#endif
            )) {
        if (parent.paths) {
            auto array = JSC::constructArray(globalObject, (ArrayAllocationProfile*)nullptr, nullptr, 0);
            RETURN_IF_EXCEPTION(scope, {});
            auto len = parent.paths->length();
            for (size_t i = 0; i < len; i++) {
                auto path = parent.paths->getIndex(globalObject, i);
                RETURN_IF_EXCEPTION(scope, {});
                array->push(globalObject, path);
                RETURN_IF_EXCEPTION(scope, {});
            }
            RELEASE_AND_RETURN(scope, withGlobalPaths(globalObject, array));
        } else if (parent.pathsArrayLazy && parent.filename) {
            auto filenameValue = parent.filename->value(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
            auto filename = Bun::toString(filenameValue);
            auto paths = JSValue::decode(Resolver__nodeModulePathsJSValue(&filename, globalObject, true));
            RETURN_IF_EXCEPTION(scope, {});
            RELEASE_AND_RETURN(scope, withGlobalPaths(globalObject, asArray(paths)));
        } else {
            auto array = JSC::constructEmptyArray(globalObject, nullptr, 0);
            RETURN_IF_EXCEPTION(scope, {});
            RELEASE_AND_RETURN(scope, withGlobalPaths(globalObject, array));
        }
    }

    JSValue dirname;
    if (parent.filename) {
        dirname = Bun::pathDirname(globalObject, parent.filename);
        RETURN_IF_EXCEPTION(scope, {});
        if (parent.dirname && parent.dirname->length() < asString(dirname)->length()) [[unlikely]] {
            String filename = parent.filename->value(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
            String folder = parent.dirname->value(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
            if (hasQueryWithSeparator(filename, folder))
                dirname = parent.dirname;
        }
    } else {
        dirname = jsString(vm, String("."_s));
    }

    JSValue values[] = { dirname };
    auto array = JSC::constructArray(globalObject, (ArrayAllocationProfile*)nullptr, values, 1);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, array);
}

extern "C" JSC::EncodedJSValue NodeModuleModule__findPath(JSGlobalObject*,
    const BunString*, JSArray*);

JSC_DEFINE_HOST_FUNCTION(jsFunctionFindPath, (JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue request_value = callFrame->argument(0);
    JSValue paths_value = callFrame->argument(1);

    String request = request_value.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    BunString request_bun_str = Bun::toString(request);

    JSArray* paths = paths_value.isCell() ? dynamicDowncast<JSArray>(paths_value) : nullptr;

    return NodeModuleModule__findPath(globalObject, &request_bun_str, paths);
}

// These two setters are only used if you directly hit
// `Module.prototype.require` or `module.require`. When accessing the cjs
// require argument, this is a bound version of `require`, which calls into the
// overridden one.
//
// This require function also intentionally does not have .resolve on it, nor
// does it have any of the other properties.
//
// Note: allowing require to be overridable at all is only needed for Next.js to
// work (they do Module.prototype.require = ...)

JSC_DEFINE_CUSTOM_GETTER(getterRequireFunction,
    (JSC::JSGlobalObject * globalObject,
        JSC::EncodedJSValue thisValue, JSC::PropertyName))
{
    return JSValue::encode(globalObject->getDirect(
        globalObject->vm(), WebCore::clientData(globalObject->vm())->builtinNames().overridableRequirePrivateName()));
}

JSC_DEFINE_CUSTOM_SETTER(setterRequireFunction,
    (JSC::JSGlobalObject * globalObject,
        JSC::EncodedJSValue thisValue,
        JSC::EncodedJSValue value,
        JSC::PropertyName propertyName))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    Bun::willChangeRequireOverride(globalObject, JSC::AOT::RequireOverride::RequireFunction, true);
    RETURN_IF_EXCEPTION(scope, false);
    globalObject->putDirect(globalObject->vm(),
        WebCore::clientData(globalObject->vm())
            ->builtinNames()
            .overridableRequirePrivateName(),
        JSValue::decode(value), 0);
    return true;
}

static JSValue getModuleCacheObject(VM& vm, JSObject* moduleObject)
{
    // See getBuiltinModulesObject for why this needs a top exception scope.
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    auto* globalObject = uncheckedDowncast<Zig::GlobalObject>(moduleObject->globalObject());
    JSValue cache = Bun::requireCacheOf(globalObject, Bun::testFileModuleGraph(globalObject), nullptr);
    // An executable compiled ahead of time whose code never names the cache lacks the function that makes it. Its own files are never listed, so the cache is empty.
    if (!cache && vm.hasCompiledCode() && scope.tryClearException())
        return JSC::constructEmptyObject(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    return cache;
}

static JSValue getModuleExtensionsObject(VM& vm, JSObject* moduleObject)
{
    return uncheckedDowncast<Zig::GlobalObject>(moduleObject->globalObject())
        ->lazyRequireExtensionsObject();
}

static JSValue getModuleDebugObject(VM& vm, JSObject* moduleObject)
{
    return JSC::constructEmptyObject(moduleObject->globalObject());
}

static JSValue getPathCacheObject(VM& vm, JSObject* moduleObject)
{
    auto* globalObject = defaultGlobalObject(moduleObject->globalObject());
    return JSC::constructEmptyObject(
        vm, globalObject->nullPrototypeObjectStructure());
}

__attribute__((minsize)) static JSValue getBuiltinModulesObject(VM& vm, JSObject* moduleObject)
{
    // reifyAllStaticProperties calls PropertyCallback builders without checking for exceptions, so check here.
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    MarkedArgumentBuffer args;
    args.ensureCapacity(countof(builtinModuleNames) + 7);

    for (unsigned i = 0; i < countof(builtinModuleNames); ++i) {
        if (builtinModuleNames[i] == "node:ffi"_s && !Bun__isBuiltinGateOpen(BuiltinGate::Ffi))
            continue;
        if (builtinModuleNames[i] == "node:sqlite"_s && !Bun__isBuiltinGateOpen(BuiltinGate::Sqlite))
            continue;
        args.append(JSC::jsOwnedString(vm, String(builtinModuleNames[i])));
    }
    if (Bun__isBuiltinGateOpen(BuiltinGate::Bench)) {
        args.append(JSC::jsOwnedString(vm, String("node:bench"_s)));
        args.append(JSC::jsOwnedString(vm, String("node:bench/reporters"_s)));
    }
    if (Bun__isBuiltinGateOpen(BuiltinGate::Dtls))
        args.append(JSC::jsNontrivialString(vm, "node:dtls"_s));
    if (Bun__pretendsToBeNode && Bun__isBuiltinGateOpen(BuiltinGate::Quic))
        args.append(JSC::jsNontrivialString(vm, "node:quic"_s));
    if (Bun__isBuiltinGateOpen(BuiltinGate::StreamIter)) {
        args.append(JSC::jsNontrivialString(vm, "stream/iter"_s));
        args.append(JSC::jsNontrivialString(vm, "zlib/iter"_s));
    }
    if (Bun__isBuiltinGateOpen(BuiltinGate::Vfs))
        args.append(JSC::jsNontrivialString(vm, "node:vfs"_s));

    auto* globalObject = defaultGlobalObject(moduleObject->globalObject());
    auto* builtinModules = JSC::constructArray(globalObject, static_cast<JSC::ArrayAllocationProfile*>(nullptr), JSC::ArgList(args));
    RETURN_IF_EXCEPTION(scope, {});
    return builtinModules;
}

static JSValue getConstantsObject(VM& vm, JSObject* moduleObject)
{
    auto* globalObject = defaultGlobalObject(moduleObject->globalObject());
    auto* compileCacheStatus = JSC::constructEmptyObject(
        vm, globalObject->nullPrototypeObjectStructure());
    compileCacheStatus->putDirect(vm, JSC::Identifier::fromString(vm, "FAILED"_s),
        JSC::jsNumber(0));
    compileCacheStatus->putDirect(
        vm, JSC::Identifier::fromString(vm, "ENABLED"_s), JSC::jsNumber(1));
    compileCacheStatus->putDirect(
        vm, JSC::Identifier::fromString(vm, "ALREADY_ENABLED"_s),
        JSC::jsNumber(2));
    compileCacheStatus->putDirect(
        vm, JSC::Identifier::fromString(vm, "DISABLED"_s), JSC::jsNumber(3));

    auto* constantsObject = JSC::constructEmptyObject(
        vm, globalObject->nullPrototypeObjectStructure());
    constantsObject->putDirect(
        vm, JSC::Identifier::fromString(vm, "compileCacheStatus"_s),
        compileCacheStatus);
    return constantsObject;
}

static JSValue getGlobalPathsObject(VM& vm, JSObject* moduleObject)
{
    // See getBuiltinModulesObject for why this needs a top exception scope.
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    JSValue globalPaths = JSValue::decode(NodeModuleModule__globalPaths(moduleObject->globalObject()));
    RETURN_IF_EXCEPTION(scope, {});
    return globalPaths;
}

// Like the _resolveFilename / runMain setters: writing back the default (e.g. copying Module's statics onto a
// subclass, as jest-runtime does) is not an override.
// A wrapper that is not the default is a string compiled around every CommonJS module.
static void setModuleWrapper(Zig::GlobalObject* global, JSC::ThrowScope& scope, String&& start, String&& end)
{
    bool isOverride = start != commonJSDefaultWrapperStart || end != commonJSDefaultWrapperEnd;
    // A compiled program that runs nothing but its own code compiles no module from text: the wrapper goes around nothing.
    if (isOverride && !Bun::isCodeGenerationDisallowedByCompiledProgram()) [[unlikely]] {
        THROW_AND_RETURN_IF_CODE_GENERATION_FROM_STRINGS_IS_STRICT(global, scope);
    }
    global->hasOverriddenModuleWrapper = isOverride;
    global->m_moduleWrapperStart = WTF::move(start);
    global->m_moduleWrapperEnd = WTF::move(end);
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionSetCJSWrapperItem, (JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSValue a = callFrame->argument(0);
    JSValue b = callFrame->argument(1);
    Zig::GlobalObject* global = defaultGlobalObject(globalObject);
    String aString = a.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    String bString = b.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    setModuleWrapper(global, scope, WTF::move(aString), WTF::move(bString));
    RETURN_IF_EXCEPTION(scope, {});
    return JSC::JSValue::encode(JSC::jsUndefined());
}

JSC_DEFINE_CUSTOM_GETTER(nodeModuleWrapper,
    (JSGlobalObject * global,
        EncodedJSValue thisValue,
        PropertyName propertyName))
{
    // This does not cache anything because it is assumed nobody reads it more than once.
    VM& vm = global->vm();
    JSC::JSFunction* cb = JSC::JSFunction::create(vm, global, WebCore::commonJSGetWrapperArrayProxyCodeGenerator(vm), global);
    JSC::CallData callData = JSC::getCallData(cb);

    JSC::MarkedArgumentBuffer args;
    args.append(JSFunction::create(
        vm, global, 1, "onMutate"_s,
        jsFunctionSetCJSWrapperItem, JSC::ImplementationVisibility::Public,
        JSC::NoIntrinsic));
    args.append(jsString(vm, String(commonJSDefaultWrapperStart)));
    args.append(jsString(vm, String(commonJSDefaultWrapperEnd)));

    auto scope = DECLARE_THROW_SCOPE(vm);
    NakedPtr<JSC::Exception> returnedException = nullptr;
    auto result = JSC::profiledCall(global, JSC::ProfilingReason::API, cb, callData, JSC::jsUndefined(), args, returnedException);
    if (returnedException) {
        // The builtin does not throw on its own; what comes back is a
        // termination (or stack exhaustion) that the getter's caller must see.
        JSC::throwException(global, scope, returnedException.get());
        return {};
    }
    ASSERT(result.isCell());
    return JSC::JSValue::encode(result);
}

JSC_DEFINE_CUSTOM_SETTER(setNodeModuleWrapper,
    (JSGlobalObject * lexicalGlobalObject,
        EncodedJSValue thisValue, EncodedJSValue encodedValue,
        PropertyName propertyName))
{
    auto v = JSValue::decode(encodedValue);
    if (!v.isObject()) return false;
    auto o = v.getObject();
    if (!o) return false;

    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);

    auto scope = DECLARE_THROW_SCOPE(lexicalGlobalObject->vm());
    auto a = o->getIndex(globalObject, 0);
    RETURN_IF_EXCEPTION(scope, false);
    auto b = o->getIndex(globalObject, 1);
    RETURN_IF_EXCEPTION(scope, false);
    auto astring = a.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, false);
    auto bstring = b.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, false);

    setModuleWrapper(globalObject, scope, WTF::move(astring), WTF::move(bstring));
    RETURN_IF_EXCEPTION(scope, false);
    return true;
}

static JSValue getModulePrototypeObject(VM& vm, JSObject* moduleObject)
{
    auto* globalObject = defaultGlobalObject(moduleObject->globalObject());
    auto prototype = constructEmptyObject(globalObject, globalObject->objectPrototype(), 2);

    prototype->putDirectCustomAccessor(
        vm, WebCore::clientData(vm)->builtinNames().requirePublicName(),
        JSC::CustomGetterSetter::create(vm, getterRequireFunction,
            setterRequireFunction),
        0);

    Bun::putDirectNamed(vm, prototype, "_compile"_s, globalObject->modulePrototypeUnderscoreCompileFunction());

    return prototype;
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionLoad, (JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callFrame))
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto& vm = JSC::getVM(globalObject);
    if (vm.hasCompiledCode()) [[unlikely]]
        return JSC::JSValue::encode(JSC::jsUndefined());
    // Not Module.prototype.require, which may have been replaced with a function that calls this one.
    auto* require = JSFunction::create(vm, globalObject, commonJSOverridableRequireCodeGenerator(vm), globalObject);
    return JSC::JSValue::encode(loadWithRelativeResolveCache(globalObject, require, callFrame->argument(0), callFrame->argument(1)));
}

extern "C" void Bun__VirtualMachine__setOverrideModuleRunMainPromise(void* bunVM, JSPromise* promise);
JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(jsFunctionRunMain, __attribute__((minsize)), (JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue main = callFrame->argument(0);
    if (main.isUndefined()) {
        JSValue argv = defaultGlobalObject(globalObject)->processObject()->get(globalObject, Identifier::fromString(vm, "argv"_s));
        RETURN_IF_EXCEPTION(scope, {});
        main = argv.get(globalObject, 1u);
        RETURN_IF_EXCEPTION(scope, {});
    }
    auto name = main.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});

    // JSC::loadAndEvaluateModule() takes a key.
    auto key = globalObject->moduleLoader()->resolve(globalObject, JSC::Identifier::fromString(vm, name), {}, nullptr, /* useImportMap */ true);
    RETURN_IF_EXCEPTION(scope, {});

    auto* promise = JSC::loadAndEvaluateModule(globalObject, key.string(), nullptr, nullptr);
    RETURN_IF_EXCEPTION(scope, {});
    Bun__VirtualMachine__setOverrideModuleRunMainPromise(defaultGlobalObject(globalObject)->bunVM(), promise);

    return JSC::JSValue::encode(JSC::jsUndefined());
}

JSC_DEFINE_CUSTOM_GETTER(moduleRunMain,
    (JSGlobalObject * lexicalGlobalObject,
        EncodedJSValue thisValue,
        PropertyName propertyName))
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);

    return JSValue::encode(
        globalObject->m_moduleRunMainFunction.getInitializedOnMainThread(
            globalObject));
}

extern "C" void Bun__VirtualMachine__setOverrideModuleRunMain(void* bunVM, bool isOriginal);
extern "C" JSC::EncodedJSValue NodeModuleModule__callOverriddenRunMain(Zig::GlobalObject* global, JSValue argv1)
{
    auto& vm = JSC::getVM(global);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue overrideHandler = global->m_moduleRunMainFunction.get(global);
    auto callData = JSC::getCallData(overrideHandler);
    if (callData.type == JSC::CallData::Type::None) {
        throwException(global, scope, createNotAFunctionError(global, overrideHandler));
        return {};
    }
    MarkedArgumentBuffer args;
    args.append(argv1);
    global->dropAsyncContextAtEventLoop();
    RELEASE_AND_RETURN(scope, JSC::JSValue::encode(JSC::profiledCall(global, JSC::ProfilingReason::API, overrideHandler, callData, global, args)));
}

JSC_DEFINE_CUSTOM_SETTER(setModuleRunMain,
    (JSGlobalObject * lexicalGlobalObject,
        EncodedJSValue thisValue, EncodedJSValue encodedValue,
        PropertyName propertyName))
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto value = JSValue::decode(encodedValue);
    if (value.isCell()) {
        bool isOriginal = false;
        if (value.isCallable()) {
            JSC::CallData callData = JSC::getCallData(value);
            if (callData.type == JSC::CallData::Type::Native) {
                if (callData.native.function.untaggedPtr() == &jsFunctionRunMain) {
                    isOriginal = true;
                }
            }
        }
        Bun__VirtualMachine__setOverrideModuleRunMain(globalObject->bunVM(), !isOriginal);
        globalObject->m_moduleRunMainFunction.set(
            lexicalGlobalObject->vm(), globalObject, value.asCell());
    }

    return true;
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionPreloadModules,
    (JSGlobalObject * globalObject,
        JSC::CallFrame* callFrame))
{
    return JSC::JSValue::encode(JSC::jsUndefined());
}

// Empty if the export stays as it is.
static JSValue changedBuiltinExport(JSGlobalObject* globalObject, JSObject* exports, const Identifier& name, JSValue current)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());

    PropertySlot slot(exports, PropertySlot::InternalMethodType::Get);
    bool isOwn = exports->methodTable()->getOwnPropertySlot(exports, globalObject, name, slot);
    RETURN_IF_EXCEPTION(scope, {});
    if (isOwn) {
        JSValue value = slot.getValue(globalObject, name);
        RETURN_IF_EXCEPTION(scope, {});
        if (value == current)
            return {};
        if (!value.isObject()) {
            // process.title is another string each time it is read.
            bool isSameValue = sameValue(globalObject, value, current);
            RETURN_IF_EXCEPTION(scope, {});
            return isSameValue ? JSValue() : value;
        }
        // Module.wrapper is another object each time it is read.
        if (slot.isCustom()) {
            JSValue again = slot.getValue(globalObject, name);
            RETURN_IF_EXCEPTION(scope, {});
            if (again != value)
                return {};
        }
        return value;
    }

    JSValue inherited = exports->get(globalObject, name);
    RETURN_IF_EXCEPTION(scope, {});
    if (inherited == current)
        return {};
    // exportObjectProperties() binds the methods that an object inherits. Other exports were the object's own.
    auto* bound = dynamicDowncast<JSBoundFunction>(current);
    if (!bound || bound->boundThis() != exports)
        return jsUndefined();
    if (inherited == bound->targetFunction())
        return {};
    if (!inherited.isCallable())
        return inherited;
    RELEASE_AND_RETURN(scope, bindInheritedMethod(globalObject, exports, name, asObject(inherited)));
}

JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(jsFunctionSyncBuiltinESMExports, __attribute__((minsize)),
    (JSGlobalObject * globalObject,
        JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    // The getters of a module can load other modules.
    MarkedArgumentBuffer records;
    auto* mocks = defaultGlobalObject(globalObject)->onLoadPlugins.virtualModules.get();
    for (auto& entry : testFileModuleLoader(defaultGlobalObject(globalObject))->moduleMap().values()) {
        auto* record = entry->record() ? dynamicDowncast<SyntheticModuleRecord>(entry->record()) : nullptr;
        if (!record || !record->moduleEnvironmentMayBeNull())
            continue;
        String key = record->moduleKey().string();
        if (!key.startsWith("node:"_s) || (mocks && (mocks->contains(key) || mocks->contains(key.substring("node:"_s.length())))))
            continue;
        records.append(record);
    }

    for (size_t i = 0; i < records.size(); i++) {
        auto* record = uncheckedDowncast<SyntheticModuleRecord>(records.at(i).asCell());
        auto* moduleNamespace = record->getModuleNamespace(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        JSValue defaultExport = moduleNamespace->get(globalObject, vm.propertyNames->defaultKeyword);
        RETURN_IF_EXCEPTION(scope, {});
        auto* exports = defaultExport.getObject();
        if (!exports)
            continue;

        auto* environment = record->moduleEnvironment();
        for (auto& exportEntry : record->exportEntries().values()) {
            const auto& name = exportEntry.exportName;
            if (name == vm.propertyNames->defaultKeyword)
                continue;
            SymbolTableEntry::Fast variable = environment->symbolTable()->get(name.impl());
            // An export that nothing has read yet is read off the object later.
            JSValue current = variable.isNull() ? JSValue() : environment->variableAt(variable.scopeOffset()).get();
            if (!current)
                continue;

            JSValue value = changedBuiltinExport(globalObject, exports, name, current);
            RETURN_IF_EXCEPTION(scope, {});
            if (!value)
                continue;
            moduleNamespace->overrideExportValue(globalObject, name, value);
            RETURN_IF_EXCEPTION(scope, {});
        }
    }
#if ENABLE(AOT)
    if (vm.hasCompiledCode()) {
        JSC::AOT::syncBuiltinExports(globalObject, [&](JSObject* exports, const Identifier& name, JSValue current) {
            return changedBuiltinExport(globalObject, exports, name, current);
        });
        RETURN_IF_EXCEPTION(scope, {});
    }
#endif
    return JSC::JSValue::encode(JSC::jsUndefined());
}

static JSC::EncodedJSValue throwNotAvailableAheadOfTime(JSGlobalObject* globalObject, ASCIILiteral name)
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    return Bun::throwError(globalObject, scope, Bun::ErrorCode::ERR_METHOD_NOT_IMPLEMENTED, makeString("module."_s, name, "() is not available in an executable compiled ahead of time"_s));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionFindPackageJSON, (JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    if (JSC::getVM(globalObject).hasCompiledCode()) [[unlikely]]
        return throwNotAvailableAheadOfTime(globalObject, "findPackageJSON"_s);
    return JSC::JSValue::encode(callInternalModuleExport(globalObject, InternalModuleRegistry::InternalModulesDefaults, "findPackageJSON"_s, ArgList(callFrame)));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionFindSourceMap, (JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callFrame))
{
    if (JSC::getVM(lexicalGlobalObject).hasCompiledCode()) [[unlikely]]
        return JSC::JSValue::encode(JSC::jsUndefined());
    return JSC::JSValue::encode(callInternalModuleExport(lexicalGlobalObject, InternalModuleRegistry::InternalSourceMapSourceMapCache, "findSourceMap"_s, ArgList(callFrame)));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionStripTypeScriptTypes, (JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    if (JSC::getVM(globalObject).hasCompiledCode()) [[unlikely]]
        return throwNotAvailableAheadOfTime(globalObject, "stripTypeScriptTypes"_s);
    return JSC::JSValue::encode(callInternalModuleExport(globalObject, InternalModuleRegistry::InternalModulesTypescript, "stripTypeScriptTypes"_s, ArgList(callFrame)));
}

extern "C" bool Bun__wasCommonJSModuleCollected(JSGlobalObject* lexicalGlobalObject, const BunString* filename)
{
    auto& modules = defaultGlobalObject(lexicalGlobalObject)->m_commonJSModulesWithSourceMapsEnabled;
    auto it = modules.find(filename->toWTFString());
    if (it == modules.end() || it->value.get())
        return false;
    modules.remove(it);
    return true;
}

// `{ ...payload }` with a copy of each array in it.
extern "C" JSC::EncodedJSValue Bun__cloneSourceMapPayload(JSGlobalObject* globalObject, JSC::EncodedJSValue encodedPayload)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* payload = asObject(JSValue::decode(encodedPayload));
    PropertyNameArrayBuilder names(vm, PropertyNameMode::StringsAndSymbols, PrivateSymbolMode::Exclude);
    payload->methodTable()->getOwnPropertyNames(payload, globalObject, names, DontEnumPropertiesMode::Exclude);
    RETURN_IF_EXCEPTION(scope, {});
    JSObject* clone = constructEmptyObject(globalObject);
    for (const auto& name : names) {
        JSValue value = payload->get(globalObject, name);
        RETURN_IF_EXCEPTION(scope, {});
        bool isList = !name.isSymbol() && isArray(globalObject, value);
        RETURN_IF_EXCEPTION(scope, {});
        if (isList) {
            MarkedArgumentBuffer items;
            forEachInArrayLike(globalObject, asObject(value), [&](JSValue item) {
                items.append(item);
                return true;
            });
            RETURN_IF_EXCEPTION(scope, {});
            if (items.hasOverflowed()) [[unlikely]] {
                throwOutOfMemoryError(globalObject, scope);
                return {};
            }
            value = constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), items);
            RETURN_IF_EXCEPTION(scope, {});
        }
        clone->putDirectMayBeIndex(globalObject, name, value);
        RETURN_IF_EXCEPTION(scope, {});
    }
    return JSValue::encode(clone);
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionRegister, (JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    if (!Bun__pretendsToBeNode)
        return JSC::JSValue::encode(JSC::jsUndefined());
    return JSC::JSValue::encode(callInternalModuleExport(globalObject, InternalModuleRegistry::InternalModulesHooks, "register"_s, ArgList(callFrame)));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionRegisterHooks, (JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    return JSC::JSValue::encode(callInternalModuleExport(globalObject, InternalModuleRegistry::InternalModulesHooks, "registerHooks"_s, ArgList(callFrame)));
}

JSC_DEFINE_CUSTOM_GETTER(nodeModuleStat, (JSGlobalObject * lexicalGlobalObject, EncodedJSValue, PropertyName))
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    if (!globalObject->m_moduleStat) {
        auto& vm = JSC::getVM(globalObject);
        globalObject->m_moduleStat.set(vm, globalObject, JSFunction::create(vm, globalObject, 1, "_stat"_s, Bun::Bindgen::Generated::NodeModuleModule::jsStat, ImplementationVisibility::Public));
    }
    return JSValue::encode(globalObject->m_moduleStat.get());
}

JSC_DEFINE_CUSTOM_SETTER(setNodeModuleStat, (JSGlobalObject * lexicalGlobalObject, EncodedJSValue, EncodedJSValue encodedValue, PropertyName))
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue value = JSValue::decode(encodedValue);
    if (value == globalObject->m_moduleStat.get())
        return true;
    globalObject->m_moduleStat.set(vm, globalObject, value);
    if (vm.hasCompiledCode()) [[unlikely]]
        return true;
    MarkedArgumentBuffer arguments;
    arguments.append(value);
    callInternalModuleExport(globalObject, InternalModuleRegistry::InternalModulesHooks, "didReplaceStat"_s, arguments);
    RETURN_IF_EXCEPTION(scope, false);
    return true;
}

extern "C" int32_t Bun__NodeCompileCache__enable(JSGlobalObject*, const BunString* dir, int32_t portable, int32_t readOnly, Bun::OwnedString* outDirectory, Bun::OwnedString* outMessage);
extern "C" BunString Bun__NodeCompileCache__getDir();
extern "C" void Bun__NodeCompileCache__flush();

JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(jsFunctionEnableCompileCache, __attribute__((minsize)),
    (JSGlobalObject * globalObject,
        JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    // Accepts `undefined`, a string, or `{ directory?, portable?, readOnly? }`.
    JSValue options = callFrame->argument(0);
    JSValue directoryValue = options;
    int32_t portable = -1; // -1 = unspecified, Rust falls back to the env var
    int32_t readOnly = -1;
    if (options.isObject() && !options.isCallable()) {
        auto* optionsObject = options.getObject();
        directoryValue = optionsObject->get(globalObject, JSC::Identifier::fromString(vm, "directory"_s));
        RETURN_IF_EXCEPTION(scope, {});
        JSValue portableValue = optionsObject->get(globalObject, JSC::Identifier::fromString(vm, "portable"_s));
        RETURN_IF_EXCEPTION(scope, {});
        if (!portableValue.isUndefined()) {
            portable = portableValue.toBoolean(globalObject) ? 1 : 0;
        }
        JSValue readOnlyValue = optionsObject->get(globalObject, JSC::Identifier::fromString(vm, "readOnly"_s));
        RETURN_IF_EXCEPTION(scope, {});
        if (!readOnlyValue.isUndefined()) {
            readOnly = readOnlyValue.toBoolean(globalObject) ? 1 : 0;
        }
    }

    WTF::String directory;
    if (!directoryValue.isUndefined()) {
        if (!directoryValue.isString()) {
            Bun::throwError(globalObject, scope, Bun::ErrorCode::ERR_INVALID_ARG_TYPE, "cacheDir should be a string"_s);
            return {};
        }
        directory = directoryValue.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
    }

    BunString directoryStr = Bun::toString(directory);
    Bun::OwnedString outDirectory;
    Bun::OwnedString outMessage;
    int32_t status = Bun__NodeCompileCache__enable(
        globalObject, directory.isNull() ? nullptr : &directoryStr, portable, readOnly, &outDirectory, &outMessage);
    RETURN_IF_EXCEPTION(scope, {});

    auto* result = JSC::constructEmptyObject(globalObject);
    Bun::putDirectNamed(vm, result, "status"_s, JSC::jsNumber(status));
    if (!outMessage.isEmpty()) {
        JSValue message = outMessage.transferToJS(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        Bun::putDirectNamed(vm, result, "message"_s, message);
    }
    if (!outDirectory.isEmpty()) {
        JSValue dir = outDirectory.transferToJS(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        Bun::putDirectNamed(vm, result, "directory"_s, dir);
    }
    RELEASE_AND_RETURN(scope, JSC::JSValue::encode(result));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionGetCompileCacheDir,
    (JSGlobalObject * globalObject,
        JSC::CallFrame* callFrame))
{
    auto dir = Bun::OwnedString::adopt(Bun__NodeCompileCache__getDir());
    if (dir.isEmpty()) {
        return JSC::JSValue::encode(JSC::jsUndefined());
    }
    return JSC::JSValue::encode(dir.transferToJS(globalObject));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionFlushCompileCache,
    (JSGlobalObject * globalObject,
        JSC::CallFrame* callFrame))
{
    Bun__NodeCompileCache__flush();
    return JSC::JSValue::encode(JSC::jsUndefined());
}

// As in Node.js, the answer is one frozen object until the switch is set again. The switch is the VM's, and `bun test` puts it back between files without a call here, so the object is kept with the switch it was made from.
JSC_DEFINE_HOST_FUNCTION(jsFunctionGetSourceMapsSupport,
    (JSGlobalObject * lexicalGlobalObject,
        JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);

    BunSourceMapsSupport support = Bun__VM__sourceMapsSupport(bunVM(globalObject));
    uint8_t bits = support.enabled | support.nodeModules << 1 | support.generatedCode << 2;
    if (auto* cached = globalObject->m_sourceMapsSupportObject.get(); cached && globalObject->m_sourceMapsSupportObjectBits == bits)
        return JSC::JSValue::encode(cached);

    auto* result = JSC::constructEmptyObject(vm, globalObject->nullPrototypeObjectStructure());
    Bun::putDirectNamed(vm, result, "enabled"_s, JSC::jsBoolean(support.enabled));
    Bun::putDirectNamed(vm, result, "nodeModules"_s, JSC::jsBoolean(support.nodeModules));
    Bun::putDirectNamed(vm, result, "generatedCode"_s, JSC::jsBoolean(support.generatedCode));
    JSC::objectConstructorFreeze(globalObject, result);
    RETURN_IF_EXCEPTION(scope, {});
    globalObject->m_sourceMapsSupportObject.set(vm, globalObject, result);
    globalObject->m_sourceMapsSupportObjectBits = bits;
    return JSC::JSValue::encode(result);
}

// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/source_map/source_map_cache.js#L72-L96
JSC_DEFINE_HOST_FUNCTION(jsFunctionSetSourceMapsSupport,
    (JSGlobalObject * globalObject,
        JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue enabled = callFrame->argument(0);
    V::validateBoolean(scope, globalObject, enabled, "enabled"_s);
    RETURN_IF_EXCEPTION(scope, {});
    BunSourceMapsSupport support = { enabled.asBoolean(), false, false };

    JSValue optionsValue = callFrame->argument(1);
    if (!optionsValue.isUndefined()) {
        V::validateObject(scope, globalObject, optionsValue, "options"_s);
        RETURN_IF_EXCEPTION(scope, {});
        JSObject* options = optionsValue.getObject();
        JSValue nodeModules = options->get(globalObject, Identifier::fromString(vm, "nodeModules"_s));
        RETURN_IF_EXCEPTION(scope, {});
        JSValue generatedCode = options->get(globalObject, Identifier::fromString(vm, "generatedCode"_s));
        RETURN_IF_EXCEPTION(scope, {});
        if (!nodeModules.isUndefined()) {
            V::validateBoolean(scope, globalObject, nodeModules, "options.nodeModules"_s);
            RETURN_IF_EXCEPTION(scope, {});
            support.nodeModules = nodeModules.asBoolean();
        }
        if (!generatedCode.isUndefined()) {
            V::validateBoolean(scope, globalObject, generatedCode, "options.generatedCode"_s);
            RETURN_IF_EXCEPTION(scope, {});
            support.generatedCode = generatedCode.asBoolean();
        }
    }

    Bun__VM__setSourceMapsSupport(bunVM(globalObject), support);
    JSC::invalidateEvalOriginCache(globalObject->vm());
    defaultGlobalObject(globalObject)->m_sourceMapsSupportObject.clear();
    return JSC::JSValue::encode(JSC::jsUndefined());
}

static JSValue getModuleObject(VM& vm, JSObject* moduleObject)
{
    return moduleObject;
}

/* Source for NodeModuleModule.lut.h
@begin nodeModuleObjectTable
_cache                  getModuleCacheObject              PropertyCallback
_debug                  getModuleDebugObject              PropertyCallback
_extensions             getModuleExtensionsObject         PropertyCallback
_findPath                jsFunctionFindPath               Function 3
_initPaths              JSBuiltin                         Function|Builtin 0
_load                   jsFunctionLoad                    Function 1
_nodeModulePaths        &Bun::Bindgen::Generated::ResolverJsc::jsNodeModulePaths Function 1
_pathCache              getPathCacheObject                PropertyCallback
_preloadModules         jsFunctionPreloadModules          Function 0
_resolveFilename        nodeModuleResolveFilename         CustomAccessor
_resolveLookupPaths     jsFunctionResolveLookupPaths      Function 2
_stat                   nodeModuleStat                    CustomAccessor
builtinModules          getBuiltinModulesObject           PropertyCallback
constants               getConstantsObject                PropertyCallback
createRequire           jsFunctionNodeModuleCreateRequire Function 1
enableCompileCache      jsFunctionEnableCompileCache      Function 1
findPackageJSON         jsFunctionFindPackageJSON         Function 1
findSourceMap           jsFunctionFindSourceMap           Function 1
flushCompileCache       jsFunctionFlushCompileCache       Function 0
getCompileCacheDir      jsFunctionGetCompileCacheDir      Function 0
getSourceMapsSupport    jsFunctionGetSourceMapsSupport    Function 0
globalPaths             getGlobalPathsObject              PropertyCallback
isBuiltin               jsFunctionIsBuiltinModule         Function 1
prototype               getModulePrototypeObject          DontEnum|DontDelete|PropertyCallback
register                jsFunctionRegister                Function 1
runMain                 moduleRunMain                        CustomAccessor
setSourceMapsSupport    jsFunctionSetSourceMapsSupport    Function 1
SourceMap               Bun::Bindgen::Generated::Sourcemap::getSourceMapConstructor PropertyCallback
stripTypeScriptTypes    jsFunctionStripTypeScriptTypes    Function 1
syncBuiltinESMExports   jsFunctionSyncBuiltinESMExports   Function 0
wrap                    jsFunctionWrap                    Function 1
wrapper                 nodeModuleWrapper                 CustomAccessor
Module                  getModuleObject                   PropertyCallback
@end
*/
#include "NodeModuleModule.lut.h"

class JSModuleConstructor : public JSC::InternalFunction {
    using Base = JSC::InternalFunction;

public:
    DECLARE_EXPORT_INFO;
    static constexpr JSC::DestructionMode needsDestruction = DoesNotNeedDestruction;
    static constexpr unsigned StructureFlags = Base::StructureFlags | HasStaticPropertyTable;

    static JSC::Structure* createStructure(JSC::VM& vm,
        JSC::JSGlobalObject* globalObject,
        JSC::JSValue prototype)
    {
        ASSERT(globalObject);
        return Bun::createClassStructure(vm, globalObject, prototype, JSC::TypeInfo(JSC::InternalFunctionType, StructureFlags), info());
    }

    template<typename CellType, JSC::SubspaceAccess>
    static JSC::GCClient::IsoSubspace* subspaceFor(JSC::VM& vm)
    {
        STATIC_ASSERT_ISO_SUBSPACE_SHARABLE(JSModuleConstructor, Base);
        return &vm.internalFunctionSpace();
    }

    static JSModuleConstructor* create(JSC::VM& vm,
        Zig::GlobalObject* globalObject)
    {
        auto* structure = createStructure(vm, globalObject, globalObject->functionPrototype());

        auto* moduleConstructor = new (NotNull, JSC::allocateCell<JSModuleConstructor>(vm))
            JSModuleConstructor(vm, structure);
        moduleConstructor->finishCreation(vm);
        return moduleConstructor;
    }

protected:
    JSModuleConstructor(JSC::VM& vm, JSC::Structure* structure)
        : Base(vm, structure, jsFunctionNodeModuleModuleCall,
              jsFunctionNodeModuleModuleConstructor)
    {
    }

    void finishCreation(JSC::VM& vm)
    {
        Base::finishCreation(vm, 1, "Module"_s,
            PropertyAdditionMode::WithoutStructureTransition);
        // Packages that find it transpile and wrap every module by themselves.
        if (Bun__pretendsToBeNode) [[unlikely]]
            putDirectNativeFunctionWithoutTransition(vm, globalObject(), Identifier::fromString(vm, "registerHooks"_s), 1, jsFunctionRegisterHooks, ImplementationVisibility::Public, NoIntrinsic, 0);
    }
};

const JSC::ClassInfo JSModuleConstructor::s_info = {
    "Module"_s, &Base::s_info, &nodeModuleObjectTable, nullptr,
    CREATE_METHOD_TABLE(JSModuleConstructor)
};

// Notices a store to `_load`. A setter would miss Object.defineProperty(), which sinon and shimmer use.
// A class of its own, as a compiled program cannot lock an object that overrides these.
class JSModuleConstructorAsNode final : public JSModuleConstructor {
    using Base = JSModuleConstructor;

public:
    DECLARE_INFO;
    static constexpr unsigned StructureFlags = Base::StructureFlags | OverridesPut;

    static JSModuleConstructor* create(JSC::VM& vm, Zig::GlobalObject* globalObject)
    {
        STATIC_ASSERT_ISO_SUBSPACE_SHARABLE(JSModuleConstructorAsNode, JSC::InternalFunction);
        auto* structure = Bun::createClassStructure(vm, globalObject, globalObject->functionPrototype(), JSC::TypeInfo(JSC::InternalFunctionType, StructureFlags), info());
        auto* moduleConstructor = new (NotNull, JSC::allocateCell<JSModuleConstructorAsNode>(vm)) JSModuleConstructorAsNode(vm, structure);
        moduleConstructor->finishCreation(vm);
        return moduleConstructor;
    }

    static bool put(JSCell* cell, JSGlobalObject* globalObject, PropertyName name, JSValue value, PutPropertySlot& slot)
    {
        auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
        willStore(asObject(cell), name);
        RETURN_IF_EXCEPTION(scope, false);
        RELEASE_AND_RETURN(scope, Base::put(cell, globalObject, name, value, slot));
    }

    static bool defineOwnProperty(JSObject* object, JSGlobalObject* globalObject, PropertyName name, const PropertyDescriptor& descriptor, bool shouldThrow)
    {
        auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
        willStore(object, name);
        RETURN_IF_EXCEPTION(scope, false);
        RELEASE_AND_RETURN(scope, Base::defineOwnProperty(object, globalObject, name, descriptor, shouldThrow));
    }

private:
    JSModuleConstructorAsNode(JSC::VM& vm, JSC::Structure* structure)
        : Base(vm, structure)
    {
    }

    static void willStore(JSObject* module, PropertyName name)
    {
        if (name != "_load"_s)
            return;
        MarkedArgumentBuffer arguments;
        arguments.append(module);
        callInternalModuleExport(module->globalObject(), InternalModuleRegistry::InternalModulesRequireModule, "willReplaceLoad"_s, arguments);
    }
};

const JSC::ClassInfo JSModuleConstructorAsNode::s_info = {
    "Module"_s, &Base::s_info, nullptr, nullptr,
    CREATE_METHOD_TABLE(JSModuleConstructorAsNode)
};

static JSC::Structure* createNodeModuleSourceMapEntryStructure(JSC::VM& vm, JSC::JSGlobalObject* globalObject)
{
    Structure* structure = globalObject->structureCache().emptyObjectStructureForPrototype(globalObject, globalObject->objectPrototype(), 6);
    PropertyOffset offset;

    structure = Structure::addPropertyTransition(vm, structure, Identifier::fromString(vm, "generatedLine"), 0, offset);
    RELEASE_ASSERT(offset == 0);
    structure = Structure::addPropertyTransition(vm, structure, Identifier::fromString(vm, "generatedColumn"), 0, offset);
    RELEASE_ASSERT(offset == 1);
    structure = Structure::addPropertyTransition(vm, structure, Identifier::fromString(vm, "originalSource"), 0, offset);
    RELEASE_ASSERT(offset == 2);
    structure = Structure::addPropertyTransition(vm, structure, Identifier::fromString(vm, "originalLine"), 0, offset);
    RELEASE_ASSERT(offset == 3);
    structure = Structure::addPropertyTransition(vm, structure, Identifier::fromString(vm, "originalColumn"), 0, offset);
    RELEASE_ASSERT(offset == 4);
    structure = Structure::addPropertyTransition(vm, structure, vm.propertyNames->name, 0, offset);
    RELEASE_ASSERT(offset == 5);

    return structure;
}

extern "C" JSC::EncodedJSValue Bun__createNodeModuleSourceMapEntryObject(
    JSC::JSGlobalObject* globalObject,
    JSC::EncodedJSValue encodedGeneratedLine,
    JSC::EncodedJSValue encodedGeneratedColumn,
    JSC::EncodedJSValue encodedOriginalSource,
    JSC::EncodedJSValue encodedOriginalLine,
    JSC::EncodedJSValue encodedOriginalColumn,
    JSC::EncodedJSValue encodedName)
{
    auto& vm = globalObject->vm();
    auto* zigGlobalObject = defaultGlobalObject(globalObject);
    JSObject* object = JSC::constructEmptyObject(vm, zigGlobalObject->m_nodeModuleSourceMapEntryStructure.getInitializedOnMainThread(zigGlobalObject));
    object->putDirectOffset(vm, 0, JSC::JSValue::decode(encodedGeneratedLine));
    object->putDirectOffset(vm, 1, JSC::JSValue::decode(encodedGeneratedColumn));
    object->putDirectOffset(vm, 2, JSC::JSValue::decode(encodedOriginalSource));
    object->putDirectOffset(vm, 3, JSC::JSValue::decode(encodedOriginalLine));
    object->putDirectOffset(vm, 4, JSC::JSValue::decode(encodedOriginalColumn));
    object->putDirectOffset(vm, 5, JSC::JSValue::decode(encodedName));
    return JSValue::encode(object);
}

static JSC::Structure* createNodeModuleSourceMapOriginStructure(JSC::VM& vm, JSC::JSGlobalObject* globalObject)
{
    Structure* structure = globalObject->structureCache().emptyObjectStructureForPrototype(globalObject, globalObject->objectPrototype(), 4);
    PropertyOffset offset;

    structure = Structure::addPropertyTransition(vm, structure, vm.propertyNames->name, 0, offset);
    RELEASE_ASSERT(offset == 0);
    structure = Structure::addPropertyTransition(vm, structure, Identifier::fromString(vm, "fileName"), 0, offset);
    RELEASE_ASSERT(offset == 1);
    structure = Structure::addPropertyTransition(vm, structure, Identifier::fromString(vm, "lineNumber"), 0, offset);
    RELEASE_ASSERT(offset == 2);
    structure = Structure::addPropertyTransition(vm, structure, Identifier::fromString(vm, "columnNumber"), 0, offset);
    RELEASE_ASSERT(offset == 3);

    return structure;
}

extern "C" JSC::EncodedJSValue Bun__createNodeModuleSourceMapOriginObject(
    JSC::JSGlobalObject* globalObject,
    JSC::EncodedJSValue encodedName,
    JSC::EncodedJSValue encodedSource,
    JSC::EncodedJSValue encodedLine,
    JSC::EncodedJSValue encodedColumn)
{
    auto& vm = globalObject->vm();
    auto* zigGlobalObject = defaultGlobalObject(globalObject);
    JSObject* object = JSC::constructEmptyObject(vm, zigGlobalObject->m_nodeModuleSourceMapOriginStructure.getInitializedOnMainThread(zigGlobalObject));
    object->putDirectOffset(vm, 0, JSC::JSValue::decode(encodedName));
    object->putDirectOffset(vm, 1, JSC::JSValue::decode(encodedSource));
    object->putDirectOffset(vm, 2, JSC::JSValue::decode(encodedLine));
    object->putDirectOffset(vm, 3, JSC::JSValue::decode(encodedColumn));
    return JSValue::encode(object);
}

void addNodeModuleConstructorProperties(JSC::VM& vm,
    Zig::GlobalObject* globalObject)
{
    globalObject->m_nodeModuleConstructor.initLater(
        [](const Zig::GlobalObject::Initializer<JSObject>& init) {
            auto create = Bun__pretendsToBeNode && !init.vm.hasCompiledCode() ? JSModuleConstructorAsNode::create : JSModuleConstructor::create;
            JSObject* moduleConstructor = create(
                init.vm, static_cast<Zig::GlobalObject*>(init.owner));
            init.set(moduleConstructor);
            if (init.vm.hasCompiledCode()) [[unlikely]]
                JSC::AOT::hostDidCreateNodeModule(init.owner, moduleConstructor);
        });

    globalObject->m_nodeModuleSourceMapEntryStructure.initLater(
        [](const Zig::GlobalObject::Initializer<Structure>& init) {
            init.set(createNodeModuleSourceMapEntryStructure(init.vm, init.owner));
        });
    globalObject->m_nodeModuleSourceMapOriginStructure.initLater(
        [](const Zig::GlobalObject::Initializer<Structure>& init) {
            init.set(createNodeModuleSourceMapOriginStructure(init.vm, init.owner));
        });

    globalObject->m_moduleRunMainFunction.initLater(
        [](const Zig::GlobalObject::Initializer<JSCell>& init) {
            JSFunction* runMainFunction = JSFunction::create(
                init.vm, init.owner, 2, "runMain"_s,
                jsFunctionRunMain, JSC::ImplementationVisibility::Public,
                JSC::NoIntrinsic);
            init.set(runMainFunction);
        });

    globalObject->m_moduleResolveFilenameFunction.initLater(
        [](const Zig::GlobalObject::Initializer<JSFunction>& init) {
            JSFunction* resolveFilenameFunction = JSFunction::create(
                init.vm, init.owner, 2, "_resolveFilename"_s,
                jsFunctionResolveFileName, JSC::ImplementationVisibility::Public,
                JSC::NoIntrinsic);
            init.set(resolveFilenameFunction);
        });

    globalObject->m_modulePrototypeUnderscoreCompileFunction.initLater(
        [](const Zig::GlobalObject::Initializer<JSFunction>& init) {
            JSFunction* resolveFilenameFunction = JSFunction::create(
                init.vm, init.owner, 2, "_compile"_s,
                functionJSCommonJSModule_compile, JSC::ImplementationVisibility::Public,
                JSC::NoIntrinsic);
            init.set(resolveFilenameFunction);
        });

    globalObject->m_commonJSRequireESMFromHijackedExtensionFunction.initLater(
        [](const Zig::GlobalObject::Initializer<JSFunction>& init) {
            JSC::JSFunction* requireESM = JSC::JSFunction::create(init.vm, init.owner, commonJSRequireESMFromHijackedExtensionCodeGenerator(init.vm), init.owner);
            init.set(requireESM);
        });

    globalObject->m_lazyRequireExtensionsObject.initLater(
        [](const Zig::GlobalObject::Initializer<Bun::JSCommonJSExtensions>& init) {
            JSC::VM& vm = init.vm;
            JSC::JSGlobalObject* globalObject = init.owner;

            init.set(JSCommonJSExtensions::create(vm, globalObject, JSCommonJSExtensions::createStructure(vm, globalObject, globalObject->nullPrototype())));
        });
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionIsModuleResolveFilenameSlowPathEnabled,
    (JSGlobalObject * globalObject,
        CallFrame* callframe))
{
    return JSValue::encode(
        jsBoolean(defaultGlobalObject(globalObject)
                ->hasOverriddenModuleResolveFilenameFunction));
}

// $cpp("NodeModuleModule.cpp", "createStreamIterEnabledFlag"): the write-once
// `--experimental-stream-iter` CLI bit, so builtins don't have to consult the
// user-mutable `process.execArgv`.
JSC::JSValue createStreamIterEnabledFlag(Zig::GlobalObject*)
{
    return JSC::jsBoolean(Bun__isBuiltinGateOpen(BuiltinGate::StreamIter));
}

} // namespace Bun

namespace Zig {
JSC::JSObject* generateNativeModule_NodeModule(JSC::JSGlobalObject* lexicalGlobalObject,
    JSC::Identifier moduleKey,
    Vector<JSC::Identifier, 4>& exportNames,
    JSC::MarkedArgumentBuffer& exportValues)
{
    Zig::GlobalObject* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto& vm = JSC::getVM(globalObject);
    auto* constructor = globalObject->m_nodeModuleConstructor.getInitializedOnMainThread(globalObject);

    // The exports are the static table's enumerable entries, not the constructor's own properties (`length`,
    // `name`, `prototype`, whatever user code assigned onto Module).
    PropertyNameArrayBuilder properties(vm, PropertyNameMode::Strings, PrivateSymbolMode::Exclude);
    for (const auto& entry : Bun::nodeModuleObjectTableValues) {
        if (entry.attributes() & PropertyAttribute::DontEnum)
            continue;
        properties.add(Identifier::fromString(vm, entry.m_key));
    }
    if (Bun__pretendsToBeNode) [[unlikely]]
        properties.add(Identifier::fromString(vm, "registerHooks"_s));

    return exportObjectProperties(globalObject, constructor, properties, exportNames, exportValues);
}

} // namespace Zig
