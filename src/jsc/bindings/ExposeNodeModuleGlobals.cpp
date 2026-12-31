// clang-format off
#include "root.h"
#include "ModuleLoader.h"
#include "headers-handwritten.h"
#include "PathInlines.h"
#include "JSCommonJSModule.h"

#include <JavaScriptCore/JSBoundFunction.h>
#include <JavaScriptCore/PropertySlot.h>
#include <JavaScriptCore/TopExceptionScope.h>
#include <JavaScriptCore/JSMap.h>
#include <JavaScriptCore/JSString.h>
#include <JavaScriptCore/SourceCode.h>

#include "ZigGlobalObject.h"
#include "InternalModuleRegistry.h"
#include "NodeCommandLine.h"

#pragma push_macro("assert")
#undef assert

#define FOREACH_EXPOSED_BUILTIN_IMR(v)     \
    v(ffi,                    Bun::InternalModuleRegistry::BunFFI) \
    v(assert,                 Bun::InternalModuleRegistry::NodeAssert) \
    v(async_hooks,            Bun::InternalModuleRegistry::NodeAsyncHooks) \
    v(child_process,          Bun::InternalModuleRegistry::NodeChildProcess) \
    v(cluster,                Bun::InternalModuleRegistry::NodeCluster) \
    v(dgram,                  Bun::InternalModuleRegistry::NodeDgram) \
    v(diagnostics_channel,    Bun::InternalModuleRegistry::NodeDiagnosticsChannel) \
    v(dns,                    Bun::InternalModuleRegistry::NodeDNS) \
    v(domain,                 Bun::InternalModuleRegistry::NodeDomain) \
    v(events,                 Bun::InternalModuleRegistry::NodeEvents) \
    v(fs,                     Bun::InternalModuleRegistry::NodeFS) \
    v(http,                   Bun::InternalModuleRegistry::NodeHttp) \
    v(http2,                  Bun::InternalModuleRegistry::NodeHttp2) \
    v(https,                  Bun::InternalModuleRegistry::NodeHttps) \
    v(inspector,              Bun::InternalModuleRegistry::NodeInspector) \
    v(net,                    Bun::InternalModuleRegistry::NodeNet) \
    v(os,                     Bun::InternalModuleRegistry::NodeOS) \
    v(path,                   Bun::InternalModuleRegistry::NodePath) \
    v(perf_hooks,             Bun::InternalModuleRegistry::NodePerfHooks) \
    v(punycode,               Bun::InternalModuleRegistry::NodePunycode) \
    v(querystring,            Bun::InternalModuleRegistry::NodeQuerystring) \
    v(readline,               Bun::InternalModuleRegistry::NodeReadline) \
    v(repl,                   Bun::InternalModuleRegistry::NodeRepl) \
    v(stream,                 Bun::InternalModuleRegistry::NodeStream) \
    v(sys,                    Bun::InternalModuleRegistry::NodeUtil) \
    v(timers,                 Bun::InternalModuleRegistry::NodeTimers) \
    v(tls,                    Bun::InternalModuleRegistry::NodeTLS) \
    v(trace_events,           Bun::InternalModuleRegistry::NodeTraceEvents) \
    v(tty,                    Bun::InternalModuleRegistry::NodeTty) \
    v(url,                    Bun::InternalModuleRegistry::NodeUrl) \
    v(util,                   Bun::InternalModuleRegistry::NodeUtil) \
    v(v8,                     Bun::InternalModuleRegistry::NodeV8) \
    v(vm,                     Bun::InternalModuleRegistry::NodeVM) \
    v(wasi,                   Bun::InternalModuleRegistry::NodeWasi) \
    v(sqlite,                 Bun::InternalModuleRegistry::BunSqlite) \
    v(worker_threads,         Bun::InternalModuleRegistry::NodeWorkerThreads) \
    v(zlib,                   Bun::InternalModuleRegistry::NodeZlib) \
    v(constants,              Bun::InternalModuleRegistry::NodeConstants) \
    v(string_decoder,         Bun::InternalModuleRegistry::NodeStringDecoder) \
    v(buffer,                 Bun::InternalModuleRegistry::NodeBuffer) \
    v(jsc,                    Bun::InternalModuleRegistry::BunJSC) \

namespace ExposeNodeModuleGlobalGetters {

#define DECL_GETTER(id, field) \
    JSC_DEFINE_CUSTOM_GETTER(id, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::EncodedJSValue thisValue, JSC::PropertyName)) \
    { \
        Zig::GlobalObject* thisObject = defaultGlobalObject(lexicalGlobalObject); \
        return JSC::JSValue::encode(Bun::DeclaredModuleLoad::requireForCommandLine(thisObject, field)); \
    }
FOREACH_EXPOSED_BUILTIN_IMR(DECL_GETTER)
#undef DECL_GETTER    

JSC_DECLARE_CUSTOM_SETTER(replaceModuleGlobal);
JSC_DEFINE_CUSTOM_SETTER(replaceModuleGlobal, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::EncodedJSValue thisValue, JSC::EncodedJSValue value, JSC::PropertyName name))
{
    auto* object = JSC::JSValue::decode(thisValue).getObject();
    return object && object->createDataProperty(lexicalGlobalObject, name, JSC::JSValue::decode(value), false);
}

JSC_DECLARE_CUSTOM_GETTER(webStorageGlobal);
JSC_DEFINE_CUSTOM_GETTER(webStorageGlobal, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::EncodedJSValue, JSC::PropertyName name))
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(lexicalGlobalObject));
    auto exports = Bun::DeclaredModuleLoad::requireForCommandLine(defaultGlobalObject(lexicalGlobalObject), Bun::InternalModuleRegistry::InternalWebstorage);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, JSC::JSValue::encode(exports.get(lexicalGlobalObject, name)));
}

} // namespace ExposeNodeModuleGlobalGetters

extern "C" [[ZIG_EXPORT(nothrow)]] void Bun__exposeWebStorage(Zig::GlobalObject* globalObject, bool hasLocalStorageFile)
{
    auto& vm = JSC::getVM(globalObject);
    auto expose = [&](ASCIILiteral name, bool isEnumerable) {
        auto identifier = JSC::Identifier::fromString(vm, name);
        if (globalObject->getDirect(vm, identifier))
            return;
        globalObject->putDirectCustomAccessor(vm, identifier,
            JSC::CustomGetterSetter::create(vm, ExposeNodeModuleGlobalGetters::webStorageGlobal, ExposeNodeModuleGlobalGetters::replaceModuleGlobal),
            JSC::PropertyAttribute::CustomAccessor | (isEnumerable ? JSC::PropertyAttribute::None : JSC::PropertyAttribute::DontEnum));
    };
    expose("Storage"_s, false);
    expose("localStorage"_s, hasLocalStorageFile);
    expose("sessionStorage"_s, true);
}

extern "C" [[ZIG_EXPORT(nothrow)]] void Bun__ExposeNodeModuleGlobals(Zig::GlobalObject* globalObject)
{

    auto& vm = JSC::getVM(globalObject);
    struct Entry {
        ASCIILiteral name;
        JSC::EncodedJSValue (JIT_OPERATION_ATTRIBUTES* getter)(JSC::JSGlobalObject*, JSC::EncodedJSValue, JSC::PropertyName);
        bool isBunOnly;
    };
#define EXPOSED_BUILTIN_ENTRY(id, field) { #id##_s, ExposeNodeModuleGlobalGetters::id, std::string_view(#field).contains("Registry::Bun") },
    static const Entry entries[] = { FOREACH_EXPOSED_BUILTIN_IMR(EXPOSED_BUILTIN_ENTRY) };
#undef EXPOSED_BUILTIN_ENTRY
    // Accessors, as in Node.js: who lists, describes or seals the globals loads no module.
    for (auto& entry : entries) {
        if (Bun__pretendsToBeNode ? entry.isBunOnly : entry.name == "repl"_s)
            continue;
        globalObject->putDirectCustomAccessor(
            vm,
            JSC::Identifier::fromString(vm, entry.name),
            JSC::CustomGetterSetter::create(vm, entry.getter, ExposeNodeModuleGlobalGetters::replaceModuleGlobal),
            JSC::PropertyAttribute::CustomAccessor | JSC::PropertyAttribute::DontEnum);
    }
}

// Evaluate `internal/process/pre_execution` before any user code runs.
// Called from VirtualMachine::reload_entry_point when argv carries a
// Node.js `--trace-*` flag. The registry caches the module, so repeat calls
// (hot reload, workers) are cheap.
extern "C" [[ZIG_EXPORT(nothrow)]] void Bun__preExecutionBootstrap(Zig::GlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    Bun::DeclaredModuleLoad::requireForCommandLine(globalObject, Bun::InternalModuleRegistry::InternalProcessPreExecution);
    if (auto* exception = scope.exception()) [[unlikely]] {
        CLEAR_IF_EXCEPTION(scope);
        Bun__reportUnhandledError(globalObject, JSC::JSValue::encode(exception));
    }
}

// Mounts what `--vfs-load` names. Answers the path of the entry point in there, or undefined.
extern "C" [[ZIG_EXPORT(zero_is_throw)]] JSC::EncodedJSValue Bun__finishVfsMounts(Zig::GlobalObject* globalObject)
{
    return JSC::JSValue::encode(Bun::DeclaredModuleLoad::requireForCommandLine(globalObject, Bun::InternalModuleRegistry::InternalVfsLoad));
}

extern "C" [[ZIG_EXPORT(nothrow)]] NEVER_INLINE void Bun__freezeIntrinsics(Zig::GlobalObject* globalObject)
{
    BUN_REMOVABLE_DEFINITION(Tools, Bun__freezeIntrinsics);
    BUN_REMOVABLE_DEFINITION(RuntimeTranspiler, Bun__freezeIntrinsics);
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    Bun::DeclaredModuleLoad::requireForCommandLine(globalObject, Bun::InternalModuleRegistry::InternalFreezeIntrinsics);
    if (auto* exception = scope.exception()) [[unlikely]] {
        CLEAR_IF_EXCEPTION(scope);
        Bun__reportUnhandledError(globalObject, JSC::JSValue::encode(exception));
    }
}

extern "C" JSC::EncodedJSValue Bun__Process__getExecArgv(JSC::JSGlobalObject*);

// What `internal/process/pre_execution` does with `--stack-trace-limit`, word for word, for an executable that cannot load that module.
extern "C" [[ZIG_EXPORT(nothrow)]] void Bun__applyStackTraceLimitOption(Zig::GlobalObject* globalObject)
{
    using namespace JSC;
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    auto apply = [&] {
        auto* execArgv = dynamicDowncast<JSArray>(JSValue::decode(Bun__Process__getExecArgv(globalObject)));
        RETURN_IF_EXCEPTION(scope, );
        if (!execArgv)
            return;

        constexpr ASCIILiteral optionWithValue = "--stack-trace-limit="_s;
        WTF::String limitText;
        unsigned length = execArgv->length();
        auto wordAt = [&](unsigned index) -> WTF::String {
            JSValue word = execArgv->getIndex(globalObject, index);
            RETURN_IF_EXCEPTION(scope, { });
            return word.toWTFString(globalObject);
        };
        for (unsigned index = 0; index < length; index++) {
            WTF::String word = wordAt(index);
            RETURN_IF_EXCEPTION(scope, );
            if (word == "--trace-event-categories"_s || word == "--trace-event-file-pattern"_s) {
                index++;
                continue;
            }
            if (word == "--stack-trace-limit"_s) {
                if (index + 1 < length) {
                    limitText = wordAt(++index);
                    RETURN_IF_EXCEPTION(scope, );
                }
                continue;
            }
            if (word.startsWith(optionWithValue))
                limitText = word.substring(optionWithValue.length());
        }
        if (limitText.isNull())
            return;

        double limit = jsToNumber(limitText);
        if (!std::isfinite(limit))
            return;
        JSValue errorConstructor = globalObject->get(globalObject, Identifier::fromString(vm, "Error"_s));
        RETURN_IF_EXCEPTION(scope, );
        if (auto* object = errorConstructor.getObject()) {
            PutPropertySlot slot(object, true);
            object->methodTable()->put(object, globalObject, JSC::Identifiers::stackTraceLimitAtom(), jsNumber(limit), slot);
        }
    };
    apply();
    if (auto* exception = scope.exception()) [[unlikely]] {
        CLEAR_IF_EXCEPTION(scope);
        Bun__reportUnhandledError(globalObject, JSValue::encode(exception));
    }
}

// Set up require(), module, __filename, __dirname on globalThis for the REPL.
// Creates a CommonJS module object rooted at the given directory so require() resolves correctly.
extern "C" [[ZIG_EXPORT(check_slow)]] void Bun__REPL__setupGlobalRequire(
    Zig::GlobalObject* globalObject,
    [[ZIG_NONNULL]] const unsigned char* cwdPtr,
    size_t cwdLen)
{
    using namespace JSC;
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto cwdStr = WTF::String::fromUTF8(std::span { cwdPtr, cwdLen });
    auto* filename = jsString(vm, makeString(cwdStr, PLATFORM_SEP_s, "[repl]"_s).releaseImpl());
    auto* dirname = jsString(vm, cwdStr.impl());

    auto* moduleObject = Bun::JSCommonJSModule::create(vm,
        globalObject->CommonJSModuleObjectStructure(),
        filename, filename, dirname, SourceCode());
    moduleObject->hasEvaluated = true;

    auto* resolveFunction = JSBoundFunction::create(vm, globalObject,
        globalObject->requireResolveFunctionUnbound(), moduleObject,
        ArgList(), 1, Bun::commonStrings(vm).resolveString(),
        makeSource("resolve"_s, SourceOrigin(), SourceTaintedOrigin::Untainted));
    RETURN_IF_EXCEPTION(scope, );

    auto* requireFunction = JSBoundFunction::create(vm, globalObject,
        globalObject->requireFunctionUnbound(), moduleObject,
        ArgList(), 1, Bun::commonStrings(vm).requireString(),
        makeSource("require"_s, SourceOrigin(), SourceTaintedOrigin::Untainted));
    RETURN_IF_EXCEPTION(scope, );

    requireFunction->putDirect(vm, JSC::Identifiers::resolveAtom(), resolveFunction, 0);
    moduleObject->putDirect(vm, WebCore::clientData(vm)->builtinNames().requirePublicName(), requireFunction, 0);

    globalObject->putDirect(vm, WebCore::builtinNames(vm).requirePublicName(), requireFunction, 0);
    Bun::putDirectNamed(vm, globalObject, "module"_s, moduleObject);
    Bun::putDirectNamed(vm, globalObject, "__filename"_s, filename);
    Bun::putDirectNamed(vm, globalObject, "__dirname"_s, dirname);
}

#pragma pop_macro("assert")
