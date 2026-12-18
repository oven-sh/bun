#include "root.h"

#include "ZigGlobalObject.h"
#include "BunDebugger.h"
#include "NodeAsyncHooks.h"
#include <wtf/Scope.h>
#include "CodeGenerationFromStrings.h"
#include "BunModuleRegistry.h"
#include "BuiltinModuleKeys.h"
#include "IsolatedModuleCache.h"
#include "GCPerformanceEntries.h"
#include "helpers.h"
#include "JavaScriptCore/AOTHost.h"
#include "JavaScriptCore/ArgList.h"
#include "JavaScriptCore/EvalOrigin.h"
#include "JavaScriptCore/JSCellButterfly.h"
#include "wtf/text/Base64.h"
#include "JavaScriptCore/BuiltinNames.h"
#include "JavaScriptCore/CallData.h"
#include "JavaScriptCore/TopExceptionScope.h"
#include "JavaScriptCore/ClassInfo.h"
#include "JavaScriptCore/CodeBlock.h"
#include "JavaScriptCore/CodeCache.h"
#include "JavaScriptCore/Completion.h"
#include "JavaScriptCore/DeferredWorkTimer.h"
#include "JavaScriptCore/Error.h"
#include "JavaScriptCore/ErrorInstance.h"
#include "JavaScriptCore/Exception.h"
#include "JavaScriptCore/ExceptionScope.h"
#include "JavaScriptCore/FunctionConstructor.h"
#include "JavaScriptCore/FunctionPrototype.h"
#include "JavaScriptCore/GetterSetter.h"
#include "JavaScriptCore/GlobalObjectMethodTable.h"
#include "JavaScriptCore/Heap.h"
#include "JavaScriptCore/HelperThreadPool.h"
#include "JavaScriptCore/MarkedBlockCage.h"
#include "JavaScriptCore/DeferGCInlines.h"
#include "JavaScriptCore/Identifier.h"
#include "JavaScriptCore/InitializeThreading.h"
#include "JavaScriptCore/InternalFieldTuple.h"
#include "JavaScriptCore/InternalFunction.h"
#include "JavaScriptCore/IntlObject.h"
#include "JavaScriptCore/JSArray.h"
#include "JavaScriptCore/JSCast.h"
#include "JavaScriptCore/JSCJSValue.h"
#include "JavaScriptCore/JSFunctionInlines.h"
#include "JavaScriptCore/JSPromise.h"
#include "JavaScriptCore/JSLock.h"
#include "JavaScriptCore/JSMap.h"
#include "JavaScriptCore/JSSetInlines.h"
#include "JavaScriptCore/JSMicrotask.h"
#include "JavaScriptCore/MicrotaskQueue.h"
#include "JavaScriptCore/JSModuleLoader.h"
#include "JavaScriptCore/CyclicModuleRecord.h"
#include "JavaScriptCore/ModuleRegistryEntry.h"
#include "JavaScriptCore/JSModuleNamespaceObject.h"
#include "JavaScriptCore/JSModuleNamespaceObjectInlines.h"
#include "JavaScriptCore/JSModuleRecord.h"
#include <wtf/BitVector.h>
#include "JavaScriptCore/JSNativeStdFunction.h"
#include "JavaScriptCore/JSIteratorPrototype.h"
#include "JavaScriptCore/JSObject.h"
#include "JavaScriptCore/JSObjectInlines.h"
#include "JavaScriptCore/JSPromise.h"
#include "JavaScriptCore/JSSourceCode.h"
#include "JavaScriptCore/JSString.h"
#include "JavaScriptCore/JSWeakMap.h"
#include "JavaScriptCore/LazyClassStructure.h"
#include "JavaScriptCore/LazyClassStructureInlines.h"
#include "JavaScriptCore/ObjectConstructor.h"
#include "JavaScriptCore/JSBasePrivate.h"
#include "JavaScriptCore/ScriptExecutable.h"
#include "JavaScriptCore/ScriptFetchParameters.h"
#include "JavaScriptCore/SourceOrigin.h"
#include "JavaScriptCore/StackFrame.h"
#include "JavaScriptCore/StackVisitor.h"
#include "JavaScriptCore/VM.h"
#include "AsyncContextFrame.h"
#include "BunClientData.h"
#include "BunHeapSampler.h"
#include "bun_malloc.h"
#include "BunObject.h"
#include "GeneratedBlob.h"
#include "GeneratedBunObject.h"
#include "GeneratedCrypto.h"
#include "GeneratedHtmlRewriter.h"
#include "GeneratedPrompt.h"
#include "GeneratedResolveMessage.h"
#include "GeneratedResponse.h"
#include "GeneratedTextDecoder.h"
#include "GeneratedURLPattern.h"
#include "BunModuleSource.h"
#include "BunPlugin.h"
#include "BunProcess.h"
#include "PathInlines.h"
#include "BunSecureContextCache.h"
#include "NodeV8.h"
#include "NodeV8Serdes.h"
#include "GeneratedGlobalScope.h"
#include "GeneratedPerformance.h"
#include "GeneratedMessagePort.h"
#include "GeneratedStructuredClone.h"
#include "GeneratedWebSocket.h"
#include "GeneratedWorker.h"
#include "CallSite.h"
#include "CallSitePrototype.h"
#include "FormatStackTraceForJS.h"
#include "AsyncStackTrace.h"
#include "JavaScriptCore/ModuleProgramCodeBlock.h"
#include "JavaScriptCore/ModuleProgramExecutable.h"
#include "JSCommonJSModule.h"
#include "JSCommonJSExtensions.h"
#include <JavaScriptCore/ConsoleClient.h>
#include "DOMWrapperWorld-class.h"
#include "ErrorStackTrace.h"
#include "IDLTypes.h"
#include "ImportMetaObject.h"
#include <wtf/SetForScope.h>
#include "JS2Native.h"
#include "streams/JSCompressionStream.h"
#include "streams/JSDecompressionStream.h"
#include "JSBuffer.h"
#include "streams/JSByteLengthQueuingStrategy.h"
#include "JSCommonJSExtensions.h"
#include "streams/JSCountQueuingStrategy.h"
#include "JSDOMConvertBase.h"
#include "JSDOMConvertUnion.h"
#include "GeneratedDOMException.h"
#include "GeneratedEvent.h"
#include "GeneratedEventTarget.h"
#include "JSDOMGuardedObject.h"
#include "JSDOMFile.h"
#include "GeneratedFormData.h"
#include "JSDOMOperation.h"
#include "GeneratedDOMURL.h"
#include "JSEnvironmentVariableMap.h"
#include "JSEventEmitter.h"
#include "GeneratedFetchHeaders.h"
#include "JSFFIFunction.h"
#include "JSFFICString.h"
#include "JSNextTickQueue.h"
#include "JSSocketHandlers.h"
#include "streams/JSReadableByteStreamController.h"
#include "streams/JSReadableStream.h"
#include "streams/JSReadableStreamBYOBReader.h"
#include "streams/JSStreamsRuntime.h"
#include "streams/JSReadableStreamBYOBRequest.h"
#include "streams/JSReadableStreamDefaultController.h"
#include "streams/JSReadableStreamDefaultReader.h"
#include "JSSocketAddressDTO.h"
#include "JSReactElement.h"
#include "BunMarkdownMeta.h"
#include "JSSQLStatement.h"
#include "sqlite/NodeSqlite.h"
#include "JSStringDecoder.h"
#include "ModuleGraph.h"
#include "PathInlines.h"
#include "NodeAsyncHooks.h"
#include "GeneratedTextEncoder.h"
#include "streams/JSTextEncoderStream.h"
#include "streams/JSTextDecoderStream.h"
#include "streams/JSTransformStream.h"
#include "streams/JSTransformStreamDefaultController.h"
#include "JSWasmStreamingCompiler.h"
#include <JavaScriptCore/WebAssemblyCompileOptions.h>
#include "streams/JSWritableStream.h"
#include "streams/JSWritableStreamDefaultController.h"
#include "streams/JSWritableStreamDefaultWriter.h"
#include "libusockets.h"
#include "ModuleLoader.h"
#include "NodeCommandLine.h"
#include "ProcessTimeout.h"
#include "TraceSigint.h"
#include "ModuleHooks.h"
#include "../modules/ObjectModule.h"
#include "NodeRealmFlags.h"
#include "NodeRequireModule.h"
#include "BunCompiledModules.h"
#include "DLHandleMap.h"
#include "napi_external.h"
#include "napi_handle_scope.h"
#include "napi_type_tag.h"
#include "NativePromiseContext.h"
#include "napi.h"
#include "NodeHTTP.h"
#include "NodeDiagnosticsChannel.h"
#include "NodeVM.h"
#include "ProcessBindingConstants.h"
#include "ProcessBindingTTYWrap.h"
#include "streams/BunStreamConsumers.h"
#include "streams/WebStreamsInternals.h"
#include "WebCoreJSBuiltins.h"
#include "webcrypto/JSCryptoKey.h"
#include "webcrypto/JSSubtleCrypto.h"
#include "ZigSourceProvider.h"
#include "UtilInspect.h"
#include "Base64Helpers.h"
#include "wtf/text/OrdinalNumber.h"
#include "ErrorCode.h"
#include "v8/shim/GlobalInternals.h"
#include "EventLoopTask.h"
#include "SharedEnvStore.h"
#include "NodeModuleModule.h"
#include <JavaScriptCore/JSCBytecodeCacheVersion.h>
#include "JSX509Certificate.h"
#include "JSSign.h"
#include "JSVerify.h"
#include "JSHmac.h"
#include "JSHash.h"
#include "JSDiffieHellman.h"
#include "JSDiffieHellmanGroup.h"
#include "JSECDH.h"
#include "JSCipher.h"
#include "JSKeyObject.h"
#include "JSSecretKeyObject.h"
#include "JSAsymmetricKeyObjectPrototype.h"
#include "JSPublicKeyObject.h"
#include "JSPrivateKeyObject.h"
#include "JSS3File.h"
#include "S3Error.h"
#include "ProcessBindingBuffer.h"
#include "NodeFFI.h"
#include "NodeValidator.h"
#include "ProcessBindingFs.h"
#include "ProcessBindingHTTPParser.h"
#include "node/NodeTimers.h"
#include "JSConnectionsList.h"
#include <exception>
#include <mutex>

#if ENABLE(REMOTE_INSPECTOR)
#include "JavaScriptCore/RemoteInspectorServer.h"
#endif

#include "NodeFSStatBinding.h"
#include "NodeFSStatFSBinding.h"
#include "NodeDirent.h"
#include "../../runtime/webview/JSWebView.h"

#if !OS(WINDOWS)
#include <dlfcn.h>
#endif

#include <wtf/NumberOfCores.h>

using namespace Bun;

JSC_DECLARE_HOST_FUNCTION(jsFunctionMakeAbortError);

using JSGlobalObject = JSC::JSGlobalObject;
using Exception = JSC::Exception;
using JSValue = JSC::JSValue;
using JSString = JSC::JSString;
using JSModuleLoader = JSC::JSModuleLoader;
using JSModuleRecord = JSC::JSModuleRecord;
using Identifier = JSC::Identifier;
using SourceOrigin = JSC::SourceOrigin;
using JSObject = JSC::JSObject;
using JSNonFinalObject = JSC::JSNonFinalObject;
namespace JSCastingHelpers = JSC::JSCastingHelpers;
// #include <iostream>

Structure* createMemoryFootprintStructure(JSC::VM& vm, JSC::JSGlobalObject* globalObject);

#ifndef BUN_WEBKIT_VERSION
#ifndef ASSERT_ENABLED
#warning "BUN_WEBKIT_VERSION is not defined. WebKit's cmakeconfig.h is supposed to define that. If you're building a release build locally, ignore this warning. If you're seeing this warning in CI, please file an issue."
#endif

#define WEBKIT_BYTECODE_CACHE_HASH_KEY __TIMESTAMP__
#else
#define WEBKIT_BYTECODE_CACHE_HASH_KEY BUN_WEBKIT_VERSION
#endif
static consteval unsigned getWebKitBytecodeCacheVersion()
{
    return WTF::SuperFastHash::computeHash(WEBKIT_BYTECODE_CACHE_HASH_KEY);
}
#undef WEBKIT_BYTECODE_CACHE_HASH_KEY

// Declare fuzzilli function registration from FuzzilliREPRL.cpp
#ifdef FUZZILLI_ENABLED
extern "C" void Bun__REPRL__registerFuzzilliFunctions(Zig::GlobalObject*);
#endif

#if OS(WINDOWS) && (CPU(X86_64) || CPU(ARM64))
#include <JavaScriptCore/ExecutableAllocator.h>
extern "C" long Bun__crashHandlerFromJSCFrame(void*, void*, void*, void*);
#endif

// bun_icu_default_locale.cpp
extern "C" void Bun__ensureICUDefaultLocale();
extern "C" void Bun__useLocaleOfEnvironment();

namespace Bun {
// LintHost.cpp
JSC::JSObject* createLintHost(JSC::VM&, JSC::JSGlobalObject*);
// LintNodes.cpp
void noteImportCallForLint(Zig::GlobalObject*);
}

// BunAOTRuntime.cpp
namespace Bun {
void initializeCellCage();
void requireCellCage(JSC::VM&);
void leaveCellCage();
void willCreateVM();
void saveBackEndOptionDefaults();
void discardBackEndOptionsOfEnvironment();
}

extern "C" [[noreturn]] void Bun__outOfMemory();
extern "C" void* Bun__getVM();
extern "C" void WebWorker__endForExhaustedHeap(void* bunVM);
extern "C" bool Bun__Node__Jitless;
extern "C" bool Bun__Node__ProcessTimeout;

static bool locksBuiltinsWithoutImage;

extern "C" void Bun__VirtualMachine__setSamplingProfilerDirectory(void* bunVM, const BunString* directory);

// The value of BUN_JSC_samplingProfilerPath. It isn't passed to JSC::Options, so VM::VM doesn't register JSC's atexit
// reporter, which crashes if fopen fails. VirtualMachine::write_profiles writes the report instead.
static const char8_t* s_samplingProfilerDirectory = nullptr;

#if defined(BUN_LOCKED_ENVIRONMENT)
// Sizes, the collector's pace, and switches that only take something away.
static bool isOptionThatCompiledCodeTakesFromEnvironment(const char* assignment)
{
    static constexpr ASCIILiteral names[] = {
        "codeBlockAgingLeaseMultiplier"_s,
        "crashIfInterpreterIsUsed"_s,
        "criticalGCMemoryThreshold"_s,
        "forceRAMSize"_s,
        "gcMaxHeapSize"_s,
        "heapGrowthMaxIncrease"_s,
        "heapGrowthSteepnessFactor"_s,
        "jitMemoryReservationSize"_s,
        "largeHeapSize"_s,
        "mediumHeapSize"_s,
        "numberOfGCMarkers"_s,
        "smallHeapSize"_s,
        "structureHeapSizeInKB"_s,
        "useConcurrentGC"_s,
        "useConcurrentJIT"_s,
        "useWasm"_s,
    };
    return std::ranges::any_of(names, [&](ASCIILiteral name) {
        return !strncmp(assignment, name.characters(), name.length()) && assignment[name.length()] == '=';
    });
}

// compiled_program.rs exits with the name of such an entry of the environment before JSCInitialize.
extern "C" bool Bun__isOptionThatCompiledCodeDoesNotTake(const char* entry)
{
    return !strncmp(entry, "BUN_JSC_", 8) && !isOptionThatCompiledCodeTakesFromEnvironment(entry + 8);
}
#endif

static_assert(!JSC::HelperThreadPool::countsEnteredVMs, "Bun's JavaScriptCore keeps no count of entered VMs: see HelperThreadPool.h");

extern "C" void JSCInitialize(const char* envp[], size_t envc, void (*onCrash)(FfiSlice<char>), bool evalMode, bool oneShotStartup, bool shortLivedGlobals, bool runsCompiledCode, bool locksBuiltins, bool isCompiler)
{
    static std::once_flag jsc_init_flag;
    // NOLINTBEGIN
    std::call_once(jsc_init_flag, [evalMode, oneShotStartup, shortLivedGlobals, runsCompiledCode, locksBuiltins, isCompiler, envp, envc, onCrash]() {
        locksBuiltinsWithoutImage = locksBuiltins;
        if (locksBuiltins)
            JSC::AOT::lockBuiltinsWithoutImage();
#if OS(DARWIN) || defined(BUN_SYSTEM_ICU)
        Bun__ensureICUDefaultLocale();
#endif
        JSC::Config::enableRestrictedOptions();
        // JSC options come from BUN_JSC_* (applied in the callback below), not JSC_*.
        JSC::Config::disableEnvironmentOptions();

        std::set_terminate([]() { Zig__GlobalObject__onCrash(); });
        WTF::initializeMainThread();
#if !OS(WINDOWS)
        if (Bun__pretendsToBeNode)
            Bun__useLocaleOfEnvironment();
#endif

        // Use JSC::initialize with a callback to set Options during initialization.
        // The callback runs BEFORE IPInt::initialize() so we can configure WASM options early.
        // Under ASAN+Linux, JSC's notifyOptionsChanged() already disables
        // useWasmFaultSignalHandler/FastMemory when ASAN_OPTIONS lacks
        // allow_user_segv_handler=1, so we don't force it off here.
#if OS(DARWIN)
        // Left unknown, the engine takes SharedArrayBuffer away together with the JIT.
        if (runsCompiledCode || Bun__Node__Jitless)
            JSC::Options::machExceptionHandlerSandboxPolicy = JSC::Options::SandboxPolicy::Allow;
#endif
        JSC::MarkedBlockCage::setExhaustionHandler(Bun__outOfMemory);
#if OS(LINUX)
        JSC::MarkedBlockCage::setCommitsOnDemand(!mi_os_has_overcommit());
#endif
        JSC::MarkedBlockCage::setLastReserveHandler([](JSC::VM&) { WebWorker__endForExhaustedHeap(Bun__getVM()); });
        JSC::initialize([&] {
#if defined(BUN_DISABLE_WEBASSEMBLY)
            JSC::Options::useWasm() = false;
#else
            JSC::Options::useWasm() = true;
#endif
            JSC::Options::useJIT() = true;
            JSC::Options::useBBQJIT() = true;
            JSC::Options::useConcurrentJIT() = true;
            // JSC::Options::useSigillCrashAnalyzer() = true;
            JSC::Options::useSourceProviderCache() = true;
            // JSC::Options::useUnlinkedCodeBlockJettisoning() = false;
            // JSModuleLoader is now a JSCell (not a JSObject) so exposing it as
            // the global `Loader` would let user code dereference a non-object
            // and trip JSValue::synthesizePrototype's isSymbol() debug assert.
            JSC::Options::exposeInternalModuleLoader() = false;
            JSC::Options::alwaysUseSharedArrayBuffer() = true;
            JSC::Options::useJITCage() = false;
#if defined(BUN_DISABLE_SHADOW_REALM)
            JSC::Options::useShadowRealm() = false;
#else
            JSC::Options::useShadowRealm() = true;
#endif
            JSC::Options::useV8DateParser() = true;
            if (Bun__pretendsToBeNode || Bun__Node__ProcessTimeout) [[unlikely]]
                JSC::Options::useWasmLoopPolling() = true;
            if (Bun__pretendsToBeNode && !runsCompiledCode) [[unlikely]] {
                JSC::Options::useTailCalls() = false;
                JSC::Options::useV8ErrorMessages() = true;
                JSC::Options::useV8StackTraces() = true;
                JSC::Options::keepModuleVariablesAcrossAwait() = true;
            }
            JSC::Options::evalMode() = evalMode;
            JSC::Options::heapGrowthSteepnessFactor() = 1.0;
            JSC::Options::heapGrowthMaxIncrease() = 2.0;
            // JSC's allocation-budgeted pacing is now the primary eden driver; engage it sooner (GarbageCollectionController.rs).
            JSC::Options::largeHeapSize() = 8 * 1024 * 1024;
            JSC::Options::useAsyncStackTrace() = true;
            JSC::Options::useAwaitDictionary() = true;
            JSC::Options::useExplicitResourceManagement() = true;
            JSC::Options::useImportDefer() = true;
            JSC::Options::useSourcePhaseImports() = true;
            if (Bun__Node__Jitless && !runsCompiledCode) [[unlikely]] {
                JSC::Options::useJIT() = false;
                JSC::Options::useWasm() = false;
            }
            JSC::Options::useTemporal() = true;
            JSC::Options::useAOT() = runsCompiledCode;
            // Upstream enabled Wasm Memory64 by default (0d0080ea539d); keep
            // it off in Bun while upstream stabilises it.
            // BUN_JSC_useWasmMemory64=1 re-enables it for opt-in testing.
            JSC::Options::useWasmMemory64() = false;
            // Node.js defaults Error.stackTraceLimit to 10.
            JSC::Options::defaultErrorStackTraceLimit() = DEFAULT_ERROR_STACK_TRACE_LIMIT;
            // As in Node, where V8's --js-nonextensible-applies-to-private is off: a frozen object takes a private name. BUN_JSC_useNonExtensibleAppliesToPrivate=1 turns the rule on, but not in a compiled executable.
            JSC::Options::useNonExtensibleAppliesToPrivate() = false;
#if OS(WINDOWS)
            // oven-sh/WebKit#553 starts the MarkedBlock warm-up helper thread from
            // the allocation slow path once the heap has ramped; on Windows that
            // hangs the sampling profiler (@datadog/pprof, test/integration/datadog-pprof).
            // BUN_JSC_useWarmUpMarkedBlocks=1 re-enables it.
            JSC::Options::useWarmUpMarkedBlocks() = false;
#endif
            JSC::dangerouslyOverrideJSCBytecodeCacheVersion(getWebKitBytecodeCacheVersion());

#ifdef BUN_DEBUG
            JSC::Options::showPrivateScriptsInStackTraces() = true;
#endif

            if (oneShotStartup) {
                // `bun -e` and `bun --print` exit before a helper thread of JSC would pay for its start.
                JSC::Options::useConcurrentJIT() = false;
                JSC::Options::numberOfGCMarkers() = 1;
            }

            // `bun test --isolate`: FTL code dies with each file's global, so only tier up code hot enough to pay that back within one file.
            if (shortLivedGlobals) {
                JSC::Options::thresholdForFTLOptimizeAfterWarmUp() = 1000000;
            }

            // The front end and the engine are Bun's own, so a build does not verify the program between them. Bun's tests do.
            JSC::Options::verifyAOTProgram() = false;
            Bun::saveBackEndOptionDefaults();
            if (envc > 0) [[likely]] {
                auto envc_copy = envc;
                while (envc_copy--) {
                    const char* env = (const char*)envp[envc_copy];
                    // need to check for \0 so we might as well make this single pass
                    // strlen would check the end of the string
                    if (!(env[0] == 'B' && env[1] == 'U' && env[2] == 'N' && env[3] == '_' && env[4] == 'J' && env[5] == 'S' && env[6] == 'C' && env[7] == '_')) [[likely]] {
                        if (env[0] == 'B' && env[1] == 'U' && env[2] == 'N' && env[3] == '_' && env[4] == 'F' && !strncmp(env + 5, "EATURE_FLAG_INTERNAL_FOR_TESTING=", 33)) [[unlikely]] {
#if defined(BUN_LOCKED_ENVIRONMENT)
                            if (runsCompiledCode)
                                continue;
#endif
                            JSC::Options::verifyAOTProgram() = true;
                        }
                        continue;
                    }

#if defined(BUN_LOCKED_ENVIRONMENT)
                    if (runsCompiledCode && !isOptionThatCompiledCodeTakesFromEnvironment(env + 8)) [[unlikely]]
                        onCrash({ env, strcspn(env, "=") });
#endif
                    if (!JSC::Options::setOption(env + 8)) [[unlikely]] {
                        onCrash({ env, strlen(env) });
                    }
                }
            }
            if (const char8_t* directory = JSC::Options::samplingProfilerPath()) {
                s_samplingProfilerDirectory = directory;
                JSC::Options::samplingProfilerPath() = nullptr;
            }
            // After the loop: the environment does not change the code a release build of Bun compiles ahead of time.
            if (isCompiler)
                Bun::discardBackEndOptionsOfEnvironment();
            // $vm, which an engine built with assertions has, evaluates strings and makes global objects
            // that are not Bun's, where eval is on. After the loop: BUN_JSC_useDollarVM does not bring it back.
            if (Bun::codeGenerationFromStrings() != Bun::CodeGenerationFromStrings::Allowed) [[unlikely]]
                JSC::Options::useDollarVM() = false;
            // The boundary of "=strict": see JSC::SourceProvenance.
            if (Bun::isCodeGenerationFromStringsStrict()) [[unlikely]]
                JSC::Options::disallowNonStaticCode() = true;
            if (Bun::isCodeGenerationStrictOnlyBesideCompiledProgram()) [[unlikely]]
                JSC::Options::disallowNonStaticCodeOnlyWithCompiledCode() = true;
            if (JSC::isFeatureRemoved(JSC::RemovableFeature::Interpreter)) [[unlikely]] {
                JSC::Options::functionOverrides() = nullptr;
                JSC::Options::validateBytecode() = false;
            }
            if (JSC::isFeatureRemoved(Bun::Feature::Tools)) [[unlikely]] {
                JSC::Options::useV8ErrorMessages() = false;
                JSC::Options::useV8StackTraces() = false;
            }
#if defined(BUN_DISABLE_WEBASSEMBLY)
            // After the loop: BUN_JSC_useWasm=1 does not bring it back, and BUN_JSC_useWasm=0 stays a valid name.
            JSC::Options::useWasm() = false;
#endif
#if defined(BUN_DISABLE_SHADOW_REALM)
            // After the loop: BUN_JSC_useShadowRealm=1 does not bring it back.
            JSC::Options::useShadowRealm() = false;
#endif
            if (runsCompiledCode || locksBuiltins || JSC::isFeatureRemoved(JSC::RemovableFeature::ShadowRealm))
                JSC::Options::useShadowRealm() = false;
            // This is the only assertOptionsAreCoherent() rule that BUN_JSC_* can break, and that assertion aborts.
            if (JSC::Options::useWasm() && !JSC::Options::useWasmIPInt() && !(JSC::Options::useBBQJIT() && JSC::Options::useJIT())) [[unlikely]] {
                constexpr auto message = "BUN_JSC_useWasmIPInt=0 (needs useJIT and useBBQJIT, or BUN_JSC_useWasm=0)"_s;
                onCrash({ message.characters(), message.length() });
            }
            JSC::Options::assertOptionsAreCoherent();
        }); // end JSC::initialize lambda
        g_jscConfig.shellTimeoutCheckCallback = [](JSC::VM& vm) {
            Bun::interruptForHeapSizeLimit(vm);
            Bun::handleTracedSigint(vm);
            JSC::callRemovable<Bun::Feature::NodeOptions, JSC::RemovedFeatureStub::ReturnDefault, Bun::handleProcessTimeoutIfExpired>(vm);
            JSC::callRemovable<Bun::Feature::Inspector, JSC::RemovedFeatureStub::ReturnDefault, Bun::interruptForInspectorMessages>(vm);
        };
        if (runsCompiledCode)
            Bun::initializeCellCage();

#if OS(WINDOWS) && (CPU(X86_64) || CPU(ARM64))
        // JSC::initialize() registered unwind info + a language-specific SEH
        // handler for the JIT pool. Route that handler to the crash reporter
        // so a hardware fault under a JIT frame is reported deterministically
        // at the JSC boundary. LLInt is not yet covered (needs build-time
        // offlineasm .seh_* emission).
        JSC::setJITExceptionHandlerWin(&Bun__crashHandlerFromJSCFrame);
#endif
    }); // end std::call_once lambda

    // NOLINTEND
}

// As in JSCInitialize.
static void letEnvironmentDecideAboutJIT(const char* envp[], size_t envc)
{
    for (size_t i = 0; i < envc; i++) {
        auto variable = WTF::StringView::fromLatin1(envp[i]);
        for (auto prefix : { "BUN_JSC_useConcurrentJIT="_s, "BUN_JSC_thresholdFor"_s }) {
            if (variable.startsWithIgnoringASCIICase(prefix))
                JSC::Options::setOption(envp[i] + 8, false);
        }
    }
}

// As many VMs as cores, each busy on its own thread: there is no core left for threads that compile beside them. With 16 VMs on
// 16 cores these took 10 % more time and 2.3 times the memory.
// After JSCInitialize and before the first VM: nothing reads the option before it, and its constructor freezes the options.
extern "C" void JSC__useOptionsForVMPerThread(const char* envp[], size_t envc, bool areShortLived)
{
    RELEASE_ASSERT(!g_jscConfig.isPermanentlyFrozen());
    JSC::Options::useConcurrentJIT() = false;
    // Each VM compiles the same functions again, and waits for it.
    JSC::Options::thresholdForOptimizeAfterWarmUp() *= areShortLived ? 32 : 4;
    JSC::Options::thresholdForOptimizeAfterLongWarmUp() *= areShortLived ? 32 : 4;
    JSC::Options::thresholdForOptimizeSoon() *= areShortLived ? 32 : 4;
    JSC::Options::thresholdForFTLOptimizeAfterWarmUp() *= areShortLived ? 300 : 30;
    JSC::Options::thresholdForFTLOptimizeSoon() *= areShortLived ? 300 : 30;
    letEnvironmentDecideAboutJIT(envp, envc);
}

// The last tier takes tens of megabytes to compile rules that are done before it pays. When to call it: as above.
extern "C" void JSC__useOptionsForFewLintVMs(const char* envp[], size_t envc)
{
    RELEASE_ASSERT(!g_jscConfig.isPermanentlyFrozen());
    JSC::Options::thresholdForFTLOptimizeAfterWarmUp() *= 8;
    JSC::Options::thresholdForFTLOptimizeSoon() *= 8;
    letEnvironmentDecideAboutJIT(envp, envc);
}

// A configuration runs once, and most of it is done before compiled code would pay. When to call it: as above.
extern "C" void JSC__useOptionsForConfiguration(const char* envp[], size_t envc)
{
    RELEASE_ASSERT(!g_jscConfig.isPermanentlyFrozen());
    JSC::Options::thresholdForJITAfterWarmUp() *= 4;
    JSC::Options::thresholdForJITSoon() *= 4;
    JSC::Options::thresholdForOptimizeAfterWarmUp() *= 10;
    JSC::Options::thresholdForOptimizeAfterLongWarmUp() *= 10;
    JSC::Options::thresholdForOptimizeSoon() *= 10;
    letEnvironmentDecideAboutJIT(envp, envc);
}

extern "C" void* Bun__getVM();

extern "C" void Bun__setDefaultGlobalObject(Zig::GlobalObject* globalObject);
// The thread-local default (what defaultGlobalObject() returns on this thread) and the VM's (what defaultGlobalObject(VM&)
// returns on any thread) change together.
static void setDefaultGlobalObject(JSC::VM& vm, Zig::GlobalObject* globalObject)
{
    Bun__setDefaultGlobalObject(globalObject);
    WebCore::clientData(vm)->defaultGlobalObject = globalObject;
}

// Declare the native functions for LazyProperty initializers
extern "C" JSC::EncodedJSValue BunObject__createBunStdin(JSC::JSGlobalObject*);
extern "C" JSC::EncodedJSValue BunObject__createBunStderr(JSC::JSGlobalObject*);
extern "C" JSC::EncodedJSValue BunObject__createBunStdout(JSC::JSGlobalObject*);

namespace Bun {
bool waitsForMicrotasksThatBeganWithoutAsyncContextTracking();
void didFinishMicrotaskThatMayHaveBegunWithoutAsyncContextTracking(JSC::VM&, Zig::GlobalObject*);
void updateOnEachMicrotaskTick(JSC::VM&);
void drainNextTickQueueAfterMicrotask(JSC::VM&);
}

static thread_local bool newNextTickQueueWaitsForMicrotaskToEnd;

// Runs after every microtask while it is installed. JSC calls it once per request, and a request ends as its call begins: one is made before it is installed, and here when it stays.
static void checkIfNextTickWasCalledDuringMicrotask(JSC::VM& vm)
{
    auto* globalObject = defaultGlobalObject();
    Bun::didFinishMicrotaskThatMayHaveBegunWithoutAsyncContextTracking(vm, globalObject);
    bool drainsNextTickQueue = std::exchange(newNextTickQueueWaitsForMicrotaskToEnd, false);
    if (!Bun::waitsForMicrotasksThatBeganWithoutAsyncContextTracking())
        globalObject->resetOnEachMicrotaskTick();
    else
        vm.requestMicrotaskTickCallback();
    if (!drainsNextTickQueue)
        return;
    auto queue = globalObject->m_nextTickQueue.get();
    if (!queue)
        return;
    queue->drain(vm, globalObject);
#if ENABLE(AOT)
    if (queue->wasInterrupted) [[unlikely]] {
        globalObject->m_microtasksAfterInterruptedTicks = MicrotaskQueue::create(vm);
        vm.defaultMicrotaskQueue().moveTasksAfter(0, *globalObject->m_microtasksAfterInterruptedTicks);
    }
#endif
}

static void installMicrotaskTickCallback(JSC::VM& vm)
{
    vm.requestMicrotaskTickCallback();
    vm.setMicrotaskTickCallback(&checkIfNextTickWasCalledDuringMicrotask);
}

void Bun::updateOnEachMicrotaskTick(JSC::VM& vm)
{
    if (newNextTickQueueWaitsForMicrotaskToEnd || waitsForMicrotasksThatBeganWithoutAsyncContextTracking())
        installMicrotaskTickCallback(vm);
    else
        vm.setMicrotaskTickCallback(nullptr);
}

GlobalObject* GlobalObject::create(JSC::VM& vm, JSC::Structure* structure)
{
    GlobalObject* ptr = new (NotNull, JSC::allocateCell<GlobalObject>(vm)) GlobalObject(vm, structure, &globalObjectMethodTable());
    ptr->finishCreation(vm);
    return ptr;
}

GlobalObject* GlobalObject::create(JSC::VM& vm, JSC::Structure* structure, uint32_t scriptExecutionContextId)
{
    GlobalObject* ptr = new (NotNull, JSC::allocateCell<GlobalObject>(vm)) GlobalObject(vm, structure, scriptExecutionContextId, &globalObjectMethodTable());
    ptr->finishCreation(vm);
    return ptr;
}

GlobalObject* GlobalObject::create(JSC::VM& vm, JSC::Structure* structure, const JSC::GlobalObjectMethodTable* methodTable)
{
    GlobalObject* ptr = new (NotNull, JSC::allocateCell<GlobalObject>(vm)) GlobalObject(vm, structure, methodTable);
    ptr->finishCreation(vm);
    return ptr;
}

GlobalObject* GlobalObject::create(JSC::VM& vm, JSC::Structure* structure, uint32_t scriptExecutionContextId, const JSC::GlobalObjectMethodTable* methodTable)
{
    GlobalObject* ptr = new (NotNull, JSC::allocateCell<GlobalObject>(vm)) GlobalObject(vm, structure, scriptExecutionContextId, methodTable);
    ptr->finishCreation(vm);
    return ptr;
}

JSC::Structure* GlobalObject::createStructure(JSC::VM& vm)
{
    auto* structure = JSC::Structure::create(vm, nullptr, jsNull(), JSC::TypeInfo(JSC::GlobalObjectType, StructureFlags & ~IsImmutablePrototypeExoticObject), info());
    structure->setTransitionWatchpointIsLikelyToBeFired(true);
    return structure;
}

void Zig::GlobalObject::resetOnEachMicrotaskTick()
{
    this->vm().setMicrotaskTickCallback(nullptr);
}

void Bun::drainNextTickQueueAfterMicrotask(JSC::VM& vm)
{
    newNextTickQueueWaitsForMicrotaskToEnd = true;
    installMicrotaskTickCallback(vm);
}

extern "C" void Bun__didCreateNextTickQueue(JSC::VM* vm)
{
    if (!Bun__pretendsToBeNode)
        Bun::drainNextTickQueueAfterMicrotask(*vm);
}

extern "C" size_t Bun__reported_memory_size;

// executionContextId: -1 for main thread
// executionContextId: maxInt32 for macros
// executionContextId: >-1 for workers
extern "C" bool Bun__hasStandaloneModuleGraph();

NEVER_INLINE Zig::GlobalObject* defaultGlobalObjectSlow(JSC::JSGlobalObject* lexicalGlobalObject)
{
    if (auto* globalObject = dynamicDowncast<Zig::GlobalObject>(lexicalGlobalObject))
        return globalObject;
    return defaultGlobalObject();
}

Zig::GlobalObject* defaultGlobalObject(JSC::VM& vm)
{
    if (auto* clientData = WebCore::clientData(vm); clientData && clientData->defaultGlobalObject)
        return static_cast<Zig::GlobalObject*>(clientData->defaultGlobalObject);
    return defaultGlobalObject();
}

static constexpr int32_t contextOfMacros = std::numeric_limits<int32_t>::max();

const JSC::GlobalObjectMethodTable& methodTableOfProgram(int32_t executionContextId)
{
    if (Bun__hasStandaloneModuleGraph())
        return Zig::StandaloneGlobalObject::globalObjectMethodTable();
    if (locksBuiltinsWithoutImage && executionContextId != contextOfMacros) [[unlikely]] {
        static const JSC::GlobalObjectMethodTable table = [] {
            JSC::GlobalObjectMethodTable table = Zig::GlobalObject::globalObjectMethodTable();
            table.moduleHost = &Bun::compiledModuleHost;
            return table;
        }();
        return table;
    }
    return Zig::GlobalObject::globalObjectMethodTable();
}

extern "C" JSC::JSGlobalObject* Zig__GlobalObject__create(int32_t executionContextId, bool miniMode, bool evalMode, WorkerKind workerKind)
{
    auto heapSize = miniMode ? JSC::HeapType::Small : JSC::HeapType::Large;
    Bun::willCreateVM();
    RefPtr<JSC::VM> vmPtr = JSC::VM::tryCreate(heapSize);
    if (!vmPtr) [[unlikely]] {
        BUN_PANIC("Failed to allocate JavaScriptCore Virtual Machine. Did your computer run out of memory? Or maybe you compiled Bun with a mismatching libc++ version or compiler?");
    }
    vmPtr->refSuppressingSaferCPPChecking();
    JSC::VM& vm = *vmPtr;
    // This must happen before JSVMClientData::create
    vm.heap.acquireAccess();
    JSC::JSLockHolder locker(vm);
    {
        const char* disable_stop_if_necessary_timer = getenv("BUN_DISABLE_STOP_IF_NECESSARY_TIMER");
        // Keep stopIfNecessaryTimer enabled by default when either:
        // - `--smol` is passed
        // - The machine has less than 4GB of RAM
        bool shouldDisableStopIfNecessaryTimer = !miniMode;

        if (disable_stop_if_necessary_timer) {
            const char value = disable_stop_if_necessary_timer[0];
            if (value == '0') {
                shouldDisableStopIfNecessaryTimer = false;
            } else if (value == '1') {
                shouldDisableStopIfNecessaryTimer = true;
            }
        }

        if (shouldDisableStopIfNecessaryTimer) {
            vm.heap.disableStopIfNecessaryTimer();
        }

        // This is used to tell us in the crash reporter how much RSS the system has.
        //
        // JSC already calls this inside JSC::VM::tryCreate and it's cached
        // internally, so there's little cost to calling this multiple times.
        Bun__reported_memory_size = WTF::ramSize();
    }

    // Every JS VM's RunLoop should use Bun's RunLoop implementation
    ASSERT(vmPtr->runLoop().kind() == WTF::RunLoop::Kind::Bun);

    WebCore::JSVMClientData::create(&vm, Bun__getVM(), workerKind);

    const auto createGlobalObject = [&]() -> Zig::GlobalObject* {
        if (executionContextId == contextOfMacros || executionContextId > 1) [[unlikely]] {
            auto* structure = Zig::GlobalObject::createStructure(vm);
            if (!structure) [[unlikely]] {
                return nullptr;
            }
            return Zig::GlobalObject::create(
                vm,
                structure,
                static_cast<ScriptExecutionContextIdentifier>(executionContextId),
                &methodTableOfProgram(executionContextId));
        } else if (evalMode) {
            auto* structure = Zig::EvalGlobalObject::createStructure(vm);
            if (!structure) [[unlikely]] {
                return nullptr;
            }
            return Zig::EvalGlobalObject::create(
                vm,
                structure,
                &Zig::EvalGlobalObject::globalObjectMethodTable());

        } else {
            auto* structure = Zig::GlobalObject::createStructure(vm);
            if (!structure) [[unlikely]] {
                return nullptr;
            }
            return Zig::GlobalObject::create(vm, structure, &methodTableOfProgram(executionContextId));
        }
    };

    Bun::requireCellCage(vm);
    auto* globalObject = createGlobalObject();
    if (!globalObject) [[unlikely]] {
        BUN_PANIC("Failed to allocate JavaScript global object. Did your computer run out of memory?");
    }

    globalObject->isThreadLocalDefaultGlobalObject = true;
    setDefaultGlobalObject(vm, globalObject);
    JSC::gcProtect(globalObject);

    // BUN_JSC_useSamplingProfiler makes every VM sample, so every VM needs the report directory.
    if (s_samplingProfilerDirectory) {
        auto directory = WTF::String::fromUTF8(unsafeSpan(s_samplingProfilerDirectory));
        if (!directory.isEmpty()) {
            auto directoryString = Bun::toString(directory);
            Bun__VirtualMachine__setSamplingProfilerDirectory(Bun__getVM(), &directoryString);
        }
    }

#ifdef FUZZILLI_ENABLED
    Bun__REPRL__registerFuzzilliFunctions(static_cast<Zig::GlobalObject*>(globalObject));
#endif

    vm.setOnComputeErrorInfo(computeErrorInfoWrapperToString);
    vm.setOnComputeErrorInfoJSValue(computeErrorInfoWrapperToJSValue);
    vm.setComputeLineColumnWithSourcemap(computeLineColumnWithSourcemap);
    if (JSC::Options::useV8StackTraces()) [[unlikely]]
        vm.setOnAppendStackTrace(Zig::appendTimerDispatchFrame);

    // Ensure that the TerminationException singleton is constructed. Workers need this so
    // that we can request their termination from another thread. For the main thread, we
    // can delay this until we are actually requesting termination (until and unless we ever
    // do need to request termination from another thread).
    //
    // Execution is forbidden by the exit path (GlobalObject::forbidExecution), not by any
    // TerminationException: node:vm {timeout} and breakOnSigint terminate transiently and the
    // worker keeps running afterwards.
    if (workerKind != WorkerKind::None)
        vm.ensureTerminationException();

    return globalObject;
}

// Create a fresh Zig::GlobalObject on the *same* JSC::VM as `oldGlobal`, then unprotect
// the old one so GC can reclaim its module graph. Used by `bun test --isolate` to give
// each test file a clean global without paying for a new JSC::VM.
extern "C" JSC::JSGlobalObject* Zig__GlobalObject__createForTestIsolation(Zig::GlobalObject* oldGlobal)
{
    JSC::VM& vm = oldGlobal->vm();
    JSC::JSLockHolder locker(vm);

    // `JSGlobalObject::finishCreation` → `init()` performs hundreds of allocations
    // before every lazy/write-barrier member of the Bun subclass has been wired up.
    // Unlike the initial VM global (created before any user code can run and
    // therefore before any concurrent GC is in flight), this one is created while
    // the previous global's graph is live and the heap is warm, so the concurrent
    // marker is far more likely to pick the half-initialized object off the stack
    // and walk it. Deferring GC across the swap keeps the marker from observing the
    // new global (or the mid-swap pair) until both are in a consistent state; the
    // deferred collection fires on scope exit, by which point the new global is
    // gcProtect()'d and the old one is cleanly unprotected.
    JSC::DeferGC deferGC(vm);

    // The old global's workers, ports, channels and sockets were stopped by the runtime
    // (Zig__GlobalObject__stopActiveDOMObjectsForTestIsolation) before its sweeps and before this.
    auto* oldContext = oldGlobal->scriptExecutionContext();
    ASSERT(oldContext->isStopped());

    // The new global must inherit the old one's ScriptExecutionContext identifier so that
    // `Bun.isMainThread` (identifier == 1) and cross-thread task dispatch keep working.
    // Move the old context to a fresh identifier first to free the slot.
    const auto inheritedId = oldContext->giveUpIdentifier();

    auto* structure = Zig::GlobalObject::createStructure(vm);
    if (!structure) [[unlikely]] {
        BUN_PANIC("Failed to allocate global object structure for test isolation");
    }
    auto* globalObject = Zig::GlobalObject::create(vm, structure, inheritedId, &methodTableOfProgram(inheritedId));
    if (!globalObject) [[unlikely]] {
        BUN_PANIC("Failed to allocate global object for test isolation");
    }

    globalObject->isThreadLocalDefaultGlobalObject = true;
    setDefaultGlobalObject(vm, globalObject);
    JSC::gcProtect(globalObject);

    // NapiEnv holds a raw Zig::GlobalObject*; deferred napi finalizers for
    // the old global's objects run on the next event-loop tick — after this
    // function returns and the old global is collectable — and would write
    // into the dead cell via NapiHandleScope::open. Point those envs at the
    // new global and adopt the refs before unprotecting the old one.
    globalObject->adoptNapiEnvsForTestIsolation(oldGlobal);

    // If the thread had
    // joined a worker_threads SHARE_ENV tree, carry it over (store + the
    // write-through process.env) so it doesn't silently leave the tree.
    if (oldGlobal->m_sharedEnvStore) {
        globalObject->m_sharedEnvStore = oldGlobal->m_sharedEnvStore;
        globalObject->m_processEnvObject.set(vm, globalObject, Bun::createSharedEnvironmentVariablesMap(globalObject).getObject());
    }

    // The plugin registries hold Strong<> roots into the old realm; owned by the global itself,
    // they would keep it (and everything it loaded) alive for the rest of the run.
    oldGlobal->onLoadPlugins.clear();
    oldGlobal->onResolvePlugins.clear();
    // If JSC's CodeCache holds fewer entries than a file loads modules, each file evicts what the next one needs.
    // Capped because an entry keeps 20 to 100 KB of unlinked and Baseline code alive.
    size_t loadedModules = oldGlobal->moduleLoader()->moduleMap().size() + oldGlobal->requireMap()->size();
    if (size_t entries = std::min<size_t>(2 * loadedModules, 16384); entries > vm.codeCache()->workingSetMaxEntries())
        vm.codeCache()->setWorkingSetMaxEntries(entries);
    // Drop the finished file's module registry and require.cache now rather than whenever the
    // old global happens to die. JSC's CodeCache and Bun's RuntimeTranspilerCache are VM/process
    // scoped and survive.
    {
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        oldGlobal->clearModuleRegistry();
        scope.assertNoExceptionExceptTermination();
    }
    oldGlobal->isThreadLocalDefaultGlobalObject = false;
    JSC::gcUnprotect(oldGlobal);

    return globalObject;
}

static bool isModuleEvaluated(JSC::AbstractModuleRecord* record)
{
    if (!record)
        return false;
    if (auto* cyclic = dynamicDowncast<JSC::CyclicModuleRecord>(record))
        return cyclic->status() == JSC::CyclicModuleRecord::Status::Evaluated && !cyclic->evaluationError();
    // SyntheticModuleRecord is "evaluated" once linked (it has an environment).
    return record->moduleEnvironmentMayBeNull() != nullptr;
}

// A non-TLA record that is mid-evaluation: require() re-entered it from
// inside its own evaluation (a require cycle). Its namespace is live —
// hoisted functions callable, bindings not yet initialized in TDZ — the same
// as a static import in that cycle would see.
static bool isModuleEvaluatingSync(JSC::AbstractModuleRecord* record)
{
    auto* cyclic = dynamicDowncast<JSC::CyclicModuleRecord>(record);
    return cyclic && cyclic->status() == JSC::CyclicModuleRecord::Status::Evaluating && !cyclic->hasTLA() && !cyclic->evaluationError();
}

static bool isModuleEvaluating(JSC::AbstractModuleRecord* record)
{
    auto* cyclic = dynamicDowncast<JSC::CyclicModuleRecord>(record);
    return cyclic && cyclic->status() == JSC::CyclicModuleRecord::Status::Evaluating;
}

// Whether a CommonJS file that is running is the module itself or below it. The loader has no record for such a file until its code has ended, so no load that needs the file ends before.
static bool leadsToRunningCommonJSFile(Zig::GlobalObject* globalObject, JSC::JSModuleLoader* loader, const JSC::Identifier& rootKey, JSC::ScriptFetchParameters::Type rootType)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    Vector<JSC::CyclicModuleRecord*, 8> modules;
    HashSet<JSC::CyclicModuleRecord*> visited;
    const auto visitRecord = [&](JSC::AbstractModuleRecord* record) {
        // A module is New until everything below it is loaded.
        auto* module = dynamicDowncast<JSC::CyclicModuleRecord>(record);
        if (module && module->status() == JSC::CyclicModuleRecord::Status::New && visited.add(module).isNewEntry)
            modules.append(module);
    };
    const auto isRunningOrVisit = [&](const JSC::Identifier& key, JSC::ScriptFetchParameters::Type type) {
        auto* entry = loader->getRegisteredMayBeNull(key, type);
        if (!entry)
            return false;
        if (!entry->record())
            return Bun::isRunningAsCommonJS(globalObject, loader, key);
        visitRecord(entry->record());
        return false;
    };

    bool isRunning = isRunningOrVisit(rootKey, rootType);
    RETURN_IF_EXCEPTION(scope, false);
    while (!isRunning && !modules.isEmpty()) {
        auto* module = modules.takeLast();
        for (const auto& request : module->requestedModules()) {
            JSC::ModuleMapKey mapKey { request.m_specifier.impl(), request.type() };
            if (auto loaded = module->loadedModules().find(mapKey); loaded != module->loadedModules().end()) {
                visitRecord(loaded->value.m_module.get());
                continue;
            }
            auto* resolved = module->resolvedRequests().get(mapKey);
            if (!resolved)
                continue;
            isRunning = isRunningOrVisit(JSC::Identifier::fromUid(vm, resolved), request.type());
            RETURN_IF_EXCEPTION(scope, false);
            if (isRunning)
                break;
        }
    }
    return isRunning;
}

// No load of this entry is in flight: it evaluated (maybe with an error) or its load failed.
static bool isModuleLoadSettled(JSC::ModuleRegistryEntry* entry)
{
    switch (entry->status()) {
    case JSC::ModuleRegistryEntry::Status::New:
    case JSC::ModuleRegistryEntry::Status::Fetching:
        return false;
    case JSC::ModuleRegistryEntry::Status::FetchFailed:
    case JSC::ModuleRegistryEntry::Status::InstantiationFailed:
    case JSC::ModuleRegistryEntry::Status::EvaluationFailed:
        return true;
    case JSC::ModuleRegistryEntry::Status::Fetched:
        break;
    }
    auto* record = entry->record();
    if (!record)
        return false;
    auto* cyclic = dynamicDowncast<JSC::CyclicModuleRecord>(record);
    // Only source phase imports have asked for it, so the record stays as it was made. A load through its importer leaves requests on the record.
    if (entry->isRequestedAtSourcePhaseOnly() && (!cyclic || (cyclic->status() == JSC::CyclicModuleRecord::Status::New && cyclic->resolvedRequests().isEmpty() && cyclic->loadedModules().isEmpty())))
        return true;
    if (cyclic)
        return cyclic->status() == JSC::CyclicModuleRecord::Status::Evaluated;
    return record->moduleEnvironmentMayBeNull() != nullptr;
}

// Suspended on an `await` of its own, not on a module that it imports.
static bool isSuspendedOnOwnAwait(JSC::CyclicModuleRecord* record)
{
    return record->status() == JSC::CyclicModuleRecord::Status::EvaluatingAsync && record->hasTLA() && !record->pendingAsyncDependencies().value_or(0);
}

// Lets the next importer load them again. Returns "\nnote: " lines naming the modules the others were stuck on.
extern "C" [[ZIG_EXPORT(nothrow)]] __attribute__((minsize)) BunString Bun__evictUnfinishedModules(Zig::GlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    auto* loader = Bun::testFileModuleLoader(globalObject);

    Vector<JSC::Identifier> unfinished;
    Vector<std::pair<int64_t, String>> awaiting;
    Vector<String> fetching;
    Bun::forEachModuleRegistrySpecifier(loader, [&](UniquedStringImpl* specifier, JSC::ModuleRegistryEntry* entry) {
        if (isModuleLoadSettled(entry))
            return;
        auto key = JSC::Identifier::fromUid(vm, specifier);
        auto* cyclic = dynamicDowncast<JSC::CyclicModuleRecord>(entry->record());
        if (!entry->record())
            fetching.append(key.string());
        else if (cyclic && isSuspendedOnOwnAwait(cyclic)) {
            int64_t order = loader->asyncEvaluationOrderForKey(key);
            size_t index = awaiting.size();
            while (index && awaiting[index - 1].first > order)
                --index;
            awaiting.insert(index, std::pair { order, key.string() });
        }
        unfinished.append(WTF::move(key));
    });
#if ENABLE(AOT)
    // A compiled module that another imports by a statement is in no registry.
    if (Bun::hasCompiledModules()) {
        JSC::AOT::forEachTLASuspendedModule(globalObject, [&](int64_t order, const String& specifier) {
            if (awaiting.containsIf([&](auto& entry) { return entry.second == specifier; }))
                return;
            size_t index = awaiting.size();
            while (index && awaiting[index - 1].first > order)
                --index;
            awaiting.insert(index, std::pair { order, specifier });
        });
        const auto& plugins = globalObject->onLoadPlugins;
        for (const auto& factory : plugins.compiledMockFactories.span().subspan(plugins.stashedFactoryCount)) {
            // The loader fetches nothing for an import() of the mocked module itself.
            if (!factory.isAwaitedByImporter || factory.patched->status() != JSC::JSPromise::Status::Pending)
                continue;
            String path = JSC::AOT::moduleFilePath(JSC::AOT::ModuleID(factory.module));
            if (!fetching.contains(path))
                fetching.append(path);
        }
    }
#endif
    for (auto& key : unfinished)
        loader->removeEntry(key);

    // Some of them were queued in modulesToEvictOnceLoaded, so flush that now.
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    Bun::evictModulesThatHaveLoaded(globalObject);
    if (scope.exception()) [[unlikely]]
        (void)scope.tryClearException();

    std::sort(fetching.begin(), fetching.end(), WTF::codePointCompareLessThan);

    constexpr size_t maxNotes = 5;
    size_t count = 0;
    StringBuilder notes;
    for (auto& [order, specifier] : awaiting) {
        if (count++ < maxNotes) {
            notes.append("\nnote: unsettled top-level await in "_s);
            notes.appendQuotedJSONString(specifier);
        }
    }
    for (auto& specifier : fetching) {
        if (count++ < maxNotes) {
            notes.append("\nnote: an onLoad() plugin or a mock.module() factory never settled for "_s);
            notes.appendQuotedJSONString(specifier);
        }
    }
    if (count > maxNotes)
        notes.append("\nnote: and "_s, count - maxNotes, " more"_s);
    return Bun::toStringRef(notes.toString()).leak();
}

static bool isAwaitKeywordAt(WTF::StringView source, unsigned offset)
{
    static constexpr auto keyword = "await"_s;
    auto isIdentifierPart = [](char16_t character) {
        return isASCIIAlphanumeric(character) || character == '_' || character == '$' || !isASCII(character);
    };
    if (offset + keyword.length() > source.length() || source.substring(offset, keyword.length()) != WTF::StringView(keyword))
        return false;
    if (offset && isIdentifierPart(source[offset - 1]))
        return false;
    return offset + keyword.length() == source.length() || !isIdentifierPart(source[offset + keyword.length()]);
}

// The resume point in front of `resume` in the body: where the await before this one went on.
static unsigned resumePointBefore(JSC::CodeBlock* codeBlock, unsigned resume)
{
    unsigned previous = 0;
    const auto& table = codeBlock->unlinkedSwitchJumpTable(codeBlock->numberOfUnlinkedSwitchJumpTables() - 1);
    if (table.isList())
        return previous;
    for (int32_t offset : table.m_branchOffsets) {
        if (offset > 0 && static_cast<unsigned>(offset) < resume)
            previous = std::max(previous, static_cast<unsigned>(offset));
    }
    return previous;
}

// Where the `await` that `record` is suspended on stands in its source, after source maps. False when that cannot be told (a record without bytecode or without source text, an await that no rule below finds), which leaves `url` as it was.
static bool positionOfAwait(JSC::JSGlobalObject* globalObject, JSC::CyclicModuleRecord* record, JSC::LineColumn& lineColumn, WTF::String& url)
{
    auto* moduleRecord = dynamicDowncast<JSC::JSModuleRecord>(record);
    if (!moduleRecord)
        return false;
    // A suspended body still has the executable that it resumes in, so nothing is made here.
    auto* executable = moduleRecord->getOrMakeExecutable(globalObject);
    JSC::CodeBlock* codeBlock = executable ? executable->codeBlock() : nullptr;
    if (!codeBlock)
        return false;
    auto resume = Bun::bytecodeIndexOfSuspension(codeBlock, moduleRecord->internalField(JSC::AbstractModuleRecord::Field::State).get());
    if (!resume.offset() || resume.offset() >= codeBlock->instructions().size())
        return false;

    // No position is recorded for an `await`. The last expression that recorded one before the body suspended tells where the keyword is in the text that was compiled.
    auto* provider = codeBlock->source().provider();
    WTF::StringView source = provider->source();
    auto expression = codeBlock->expressionInfoForBytecodeIndex(resume);
    unsigned start = expression.divot - expression.startOffset;
    unsigned end = expression.divot + expression.endOffset;
    if (expression.startOffset > expression.divot || end > source.length())
        return false;

    std::optional<unsigned> keyword;
    // The operand of this await, or a part of it: the keyword stands in front of it on its line (`await f()`, `for await (const x of f())`).
    if (expression.instPC >= resumePointBefore(codeBlock, resume.offset())) {
        for (unsigned i = start; i-- && source[i] != '\n';) {
            if (isAwaitKeywordAt(source, i)) {
                keyword = i;
                break;
            }
        }
    }
    // An operand that records nothing (`await promise`): the keyword is what follows the expression that ran before it.
    if (!keyword) {
        unsigned next = end;
        while (next < source.length() && (isASCIIWhitespace(source[next]) || source[next] == ';' || source[next] == ')' || source[next] == ','))
            next++;
        if (!isAwaitKeywordAt(source, next))
            return false;
        keyword = next;
    }

    lineColumn = { 1, 1 };
    for (unsigned i = 0; i < *keyword; i++) {
        if (source[i] == '\n') {
            lineColumn.line++;
            lineColumn.column = 1;
        } else
            lineColumn.column++;
    }
    Bun::computeLineColumnWithSourcemap(globalObject->vm(), provider, lineColumn, url);
    return true;
}

// Whether a checkpoint has something to run: a scheduled tick, a queued microtask, or a rejection that is still to be reported.
extern "C" [[ZIG_EXPORT(nothrow)]] bool Bun__hasJobsForCheckpoint(Zig::GlobalObject* globalObject)
{
    auto* nextTickQueue = globalObject->m_nextTickQueue.get();
    return (nextTickQueue && !nextTickQueue->isEmpty()) || !globalObject->vm().defaultMicrotaskQueue().isEmpty() || globalObject->hasRejectedPromisesToReport();
}

// Calls `callback` for each module that is suspended on a top-level await, with the file and the place of the `await`: line 0 if the place is unknown.
extern "C" __attribute__((minsize)) void Bun__forEachSuspendedTopLevelAwait(Zig::GlobalObject* globalObject, void* context, void (*callback)(void* context, const BunString* url, int32_t line, int32_t column))
{
    struct Suspended {
        int64_t order;
        String specifier;
        JSC::CyclicModuleRecord* record;
    };
    Vector<Suspended> modules;
    auto* loader = globalObject->moduleLoader();
    Bun::forEachModuleRegistrySpecifier(loader, [&](UniquedStringImpl* specifier, JSC::ModuleRegistryEntry* entry) {
        auto* record = dynamicDowncast<JSC::CyclicModuleRecord>(entry->record());
        if (record && isSuspendedOnOwnAwait(record))
            modules.append({ loader->asyncEvaluationOrderForKey(JSC::Identifier::fromUid(getVM(globalObject), specifier)), String(specifier), record });
    });
#if ENABLE(AOT)
    if (Bun::hasCompiledModules()) {
        JSC::AOT::forEachTLASuspendedModule(globalObject, [&](int64_t order, const String& specifier) {
            if (!modules.containsIf([&](auto& module) { return module.specifier == specifier; }))
                modules.append({ order, specifier, nullptr });
        });
    }
#endif
    std::stable_sort(modules.begin(), modules.end(), [](auto& a, auto& b) { return a.order < b.order; });
    for (auto& module : modules) {
        String url = module.specifier;
        JSC::LineColumn lineColumn {};
        if (!module.record || !positionOfAwait(globalObject, module.record, lineColumn, url))
            lineColumn = {};
        BunString bunURL = Bun::toString(url);
        callback(context, &bunURL, static_cast<int32_t>(lineColumn.line), static_cast<int32_t>(lineColumn.column));
    }
}

// The loader whose registry require.cache / require() of `requirer` (a CommonJS module, or
// undefined) reads: its Bun.ModuleGraph's — null once that is disposed — or else the running test file's.
static JSC::JSModuleLoader* moduleLoaderOfRequirer(JSC::JSGlobalObject* globalObject, JSValue requirer)
{
    auto* module = dynamicDowncast<Bun::JSCommonJSModule>(requirer);
    if (auto* graph = module ? module->moduleGraph() : nullptr)
        return graph->disposed() ? nullptr : graph->loader();
    return Bun::testFileModuleLoader(defaultGlobalObject(globalObject));
}

// The files of a compiled program are modules of the realm. A Bun.ModuleGraph has modules of its own, and its require.cache shows those alone.
static bool seesCompiledModules(JSC::JSGlobalObject* globalObject, JSValue requirer)
{
    return Bun::hasCompiledModules() && moduleLoaderOfRequirer(globalObject, requirer) == globalObject->moduleLoader();
}

static bool isShownInRequireCache(JSC::AbstractModuleRecord* record)
{
    return !Bun__pretendsToBeNode || !record->inherits<JSC::JSModuleRecord>();
}

// A key that is not an atom already names no module, and does not become one.
static JSC::AbstractModuleRecord* evaluatedModuleRecord(JSC::JSGlobalObject* globalObject, JSValue keyValue, JSValue requirer)
{
    if (!keyValue.isString())
        return nullptr;
    auto atom = asString(keyValue)->toExistingAtomString(globalObject);
    if (!atom.data)
        return nullptr;
    auto* loader = moduleLoaderOfRequirer(globalObject, requirer);
    if (!loader)
        return nullptr;
    auto* entry = loader->registryEntry(JSC::Identifier::fromUid(globalObject->vm(), atom.data));
    return entry && isModuleEvaluated(entry->record()) ? entry->record() : nullptr;
}

JSC_DEFINE_HOST_FUNCTION(functionEsmNamespaceForCjs, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* record = evaluatedModuleRecord(globalObject, callFrame->argument(0), callFrame->argument(1));
    RETURN_IF_EXCEPTION(scope, {});
    if (!record || !isShownInRequireCache(record))
        return JSValue::encode(jsUndefined());
    if (Bun::isRecordOfCompiledModule(record)) [[unlikely]] {
        WTF::String key = asString(callFrame->argument(0))->value(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        JSValue compiled = Bun::loadCompiledModuleNamespace(defaultGlobalObject(globalObject), key);
        RETURN_IF_EXCEPTION(scope, {});
        return JSValue::encode(compiled ? compiled : jsUndefined());
    }
    auto* ns = record->getModuleNamespace(globalObject, false);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(ns);
}

JSC_DEFINE_HOST_FUNCTION(functionEsmRegistryHasEvaluated, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* record = evaluatedModuleRecord(globalObject, callFrame->argument(0), callFrame->argument(1));
    RETURN_IF_EXCEPTION(scope, {});
    if (!record && callFrame->argument(0).isString() && seesCompiledModules(globalObject, callFrame->argument(1))) {
        WTF::String key = asString(callFrame->argument(0))->value(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        return JSValue::encode(jsBoolean(Bun::isEvaluatedCompiledFile(defaultGlobalObject(globalObject), key)));
    }
    return JSValue::encode(jsBoolean(record && isShownInRequireCache(record)));
}

JSC_DEFINE_HOST_FUNCTION(functionEsmRegistryDelete, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    WebCore::clientData(vm)->requireCacheDeletions++;
    JSValue keyValue = callFrame->argument(0);
    if (!keyValue.isString())
        return JSValue::encode(jsBoolean(false));
    auto key = JSC::Identifier::fromString(vm, asString(keyValue)->value(globalObject));
    RETURN_IF_EXCEPTION(scope, {});
    auto* moduleLoader = moduleLoaderOfRequirer(globalObject, callFrame->argument(1));
    if (!moduleLoader)
        return JSValue::encode(jsBoolean(false));
    // A module whose load is in flight is not in require.cache and is not evicted.
    for (auto& [mapKey, entry] : moduleLoader->moduleMap()) {
        if (mapKey.first == key.impl() && entry && !isModuleLoadSettled(entry.get()))
            return JSValue::encode(jsBoolean(false));
    }
    return JSValue::encode(jsBoolean(moduleLoader->removeEntry(key))); // takes the loader's cellLock itself
}

JSC_DEFINE_HOST_FUNCTION(functionRequireCacheWillSet, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue keyValue = callFrame->argument(0);
    if (!keyValue.isString() || !seesCompiledModules(globalObject, callFrame->argument(2)))
        return JSValue::encode(jsUndefined());
    WTF::String key = asString(keyValue)->value(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    Bun::willSetRequireCacheEntry(uncheckedDowncast<Zig::GlobalObject>(globalObject), key, callFrame->argument(1));
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionRequireCacheDidDelete, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    JSValue keyValue = callFrame->argument(0);
    if (!keyValue.isString() || !seesCompiledModules(globalObject, callFrame->argument(1)))
        return JSValue::encode(jsUndefined());
    WTF::String key = asString(keyValue)->value(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    Bun::didDeleteRequireCacheEntry(uncheckedDowncast<Zig::GlobalObject>(globalObject), key);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionRequireCacheCompiledEntry, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    JSValue keyValue = callFrame->argument(0);
    if (!keyValue.isString() || !seesCompiledModules(globalObject, callFrame->argument(1)))
        return JSValue::encode(jsUndefined());
    WTF::String key = asString(keyValue)->value(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (callFrame->argument(2).isTrue())
        return JSValue::encode(jsBoolean(Bun::isLibraryModuleInRequireCache(defaultGlobalObject(globalObject), key)));
    JSValue entry = Bun::compiledRequireCacheEntry(defaultGlobalObject(globalObject), key);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(entry ? entry : jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionIsHiddenFromRequireCache, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    if (!Bun::hasCompiledModules()) [[likely]]
        return JSValue::encode(jsBoolean(false));
    // A file can come back from the disk there: the cache shows it, as plain's does.
    if (Bun::requireCacheListsCompiledFiles())
        return JSValue::encode(jsBoolean(false));
    if (!callFrame->argumentCount())
        return JSValue::encode(jsBoolean(true));
    JSValue keyValue = callFrame->uncheckedArgument(0);
    if (!keyValue.isString())
        return JSValue::encode(jsBoolean(false));
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    WTF::String key = asString(keyValue)->value(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    std::optional<bool> isHidden = Bun::isHiddenFromRequireCache(key);
    return JSValue::encode(isHidden ? jsBoolean(*isHidden) : jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionEsmRegistryEvaluatedKeys, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSC::MarkedArgumentBuffer keys;
    HashSet<String> seen;
    auto add = [&](const String& key) {
        if (seen.add(key).isNewEntry)
            keys.append(jsString(vm, key));
    };
    if (auto* loader = moduleLoaderOfRequirer(globalObject, callFrame->argument(0))) {
        Bun::forEachModuleRegistrySpecifier(loader, [&](UniquedStringImpl* specifier, JSC::ModuleRegistryEntry* entry) {
            if (isModuleEvaluated(entry->record()) && !Bun::isRecordOfCompiledFile(entry->record()) && isShownInRequireCache(entry->record()))
                add(String { specifier });
        });
    }
    if (seesCompiledModules(globalObject, callFrame->argument(0))) {
        Bun::forEachEvaluatedCompiledFile(defaultGlobalObject(globalObject), [&](const String& path) {
            add(path);
        });
    }
    if (keys.hasOverflowed()) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return {};
    }
    auto* array = JSC::constructArray(globalObject, static_cast<JSC::ArrayAllocationProfile*>(nullptr), keys);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(array);
}

// Whether evaluating the loaded graph of this module ends without waiting: no module of it awaits, none is being linked or evaluated, and no CommonJS file of it is still running.
static bool canEvaluateGraphSynchronously(Zig::GlobalObject* globalObject, JSC::JSModuleLoader* loader, JSC::AbstractModuleRecord* root)
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    using Status = JSC::CyclicModuleRecord::Status;
    Vector<JSC::AbstractModuleRecord*, 8> modules { root };
    HashSet<JSC::AbstractModuleRecord*> visited;
    while (!modules.isEmpty()) {
        auto* record = modules.takeLast();
        if (!visited.add(record).isNewEntry)
            continue;
        auto* module = dynamicDowncast<JSC::CyclicModuleRecord>(record);
        if (!module) {
            bool isRunning = Bun::isRunningAsCommonJS(globalObject, loader, record->moduleKey());
            RETURN_IF_EXCEPTION(scope, false);
            if (isRunning)
                return false;
            continue;
        }
        if (module->status() == Status::Evaluated)
            continue;
        if ((module->status() != Status::Unlinked && module->status() != Status::Linked) || module->hasTLA())
            return false;
        for (const auto& request : module->requestedModules()) {
            if (request.m_phase != JSC::ModulePhase::Source)
                modules.append(JSC::JSModuleLoader::getImportedModule(module, request));
        }
    }
    return true;
}

// Loads, links and evaluates a module that another load has fetched but not finished. The steps of that load wait in a queue that runs only after the caller.
// Returns null if the module cannot be evaluated now.
static JSC::JSPromise* finishLoadOfModule(Zig::GlobalObject* globalObject, JSC::JSModuleLoader* loader, JSC::AbstractModuleRecord* record)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    using Status = JSC::CyclicModuleRecord::Status;
    auto* module = dynamicDowncast<JSC::CyclicModuleRecord>(record);
    if (!module || Bun::isRecordOfCompiledModule(module) || (module->status() != Status::New && module->status() != Status::Unlinked && module->status() != Status::Linked))
        return nullptr;
    // What stands before the module in its graph has not run yet.
    bool leadsBack = leadsToRunningCommonJSFile(globalObject, loader, module->moduleKey(), module->moduleType());
    RETURN_IF_EXCEPTION(scope, nullptr);
    if (leadsBack)
        return nullptr;

    JSC::VM::SynchronousModuleQueueScope queue(vm);
    JSC::JSPromise* loading = loader->loadRequestedModules(globalObject, record, nullptr);
    RETURN_IF_EXCEPTION(scope, nullptr);
    JSC::JSModuleLoader::drainSynchronousModuleQueue(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);
    if (loading->status() == JSC::JSPromise::Status::Rejected)
        return loading;
    if (loading->status() == JSC::JSPromise::Status::Pending)
        return nullptr;
    bool canEvaluate = canEvaluateGraphSynchronously(globalObject, loader, record);
    RETURN_IF_EXCEPTION(scope, nullptr);
    if (!canEvaluate)
        return nullptr;

    record->link(globalObject, nullptr);
    RETURN_IF_EXCEPTION(scope, nullptr);
    JSC::JSPromise* evaluating = record->evaluate(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);
    JSC::JSModuleLoader::drainSynchronousModuleQueue(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);
    return evaluating;
}

JSC_DEFINE_HOST_FUNCTION(functionEsmLoadSync, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callFrame))
{
    Zig::GlobalObject* globalObject = uncheckedDowncast<Zig::GlobalObject>(lexicalGlobalObject);
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue keyValue = callFrame->argument(0);
    auto keyString = keyValue.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    auto key = JSC::Identifier::fromString(vm, keyString);

    // The loader the requirer's require() binds ES modules to (CommonJS.ts requireESM).
    auto* requirer = dynamicDowncast<Bun::JSCommonJSModule>(callFrame->argument(1));
    JSC::JSModuleLoader* loader = Bun::moduleLoaderOf(globalObject, scope, requirer ? requirer->moduleGraph() : nullptr);
    RETURN_IF_EXCEPTION(scope, {});
    if (loader == globalObject->moduleLoader()) {
        JSValue compiled = Bun::loadCompiledModuleNamespace(globalObject, keyString);
        RETURN_IF_EXCEPTION(scope, {});
        if (compiled)
            return JSValue::encode(compiled);
    }
    std::optional<Bun::ParsedModules> parsedModules;
    if (Bun::checksRequiredESModules()) [[unlikely]] {
        Bun::willRequireESModule(globalObject, loader, key, requirer, parsedModules.emplace(globalObject));
        RETURN_IF_EXCEPTION(scope, {});
    }
    auto* entryBefore = loader->registryEntry(key);
    if (auto* entry = entryBefore) {
        if (isModuleEvaluated(entry->record()) || isModuleEvaluatingSync(entry->record())) {
            // A mock answers for a module of native code that compiled code has imported: the entry is the image's, and so is its namespace object.
            if (Bun::isRecordOfCompiledModule(entry->record())) [[unlikely]]
                RELEASE_AND_RETURN(scope, JSValue::encode(entry->record()->moduleNamespaceObject(globalObject)));
            auto* ns = entry->record()->getModuleNamespace(globalObject, false);
            RETURN_IF_EXCEPTION(scope, {});
            return JSValue::encode(ns);
        }
        // Any other Evaluating record (one with top-level await) must not
        // reach loadModuleSync: Link() and Evaluate() reject that status.
        if (isModuleEvaluating(entry->record()))
            return JSValue::encode(throwException(globalObject, scope, Bun::createAsyncModuleRequiredError(globalObject, keyString)));
    }

    JSPromise* promise = loader->loadModuleSync(globalObject, key, nullptr, nullptr);
    RETURN_IF_EXCEPTION(scope, {});

    // Loading what is missing fetches modules again, which would call an onLoad() callback, a mock factory or a load hook once more.
    bool runsCodeToFetch = globalObject->onLoadPlugins.hasVirtualModules() || !globalObject->onLoadPlugins.isEmpty() || globalObject->moduleHooks();
    if (promise->status() == JSPromise::Status::Pending && entryBefore && !runsCodeToFetch) {
        if (auto* entry = loader->registryEntry(key)) {
            JSPromise* finished = finishLoadOfModule(globalObject, loader, entry->record());
            RETURN_IF_EXCEPTION(scope, {});
            if (finished) {
                promise->markAsHandled();
                promise = finished;
            }
        }
    }

    switch (promise->status()) {
    case JSPromise::Status::Fulfilled:
        break;
    case JSPromise::Status::Rejected: {
        promise->markAsHandled();
        JSValue error = promise->result();
        Bun::evictModulesThatHaveLoaded(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        if (Bun__pretendsToBeNode && error.inherits<ErrorInstance>()) [[unlikely]] {
            Bun::explainMissingCommonJSGlobal(globalObject, uncheckedDowncast<ErrorInstance>(error));
            RETURN_IF_EXCEPTION(scope, {});
            // If nothing catches it, the source line to print is in the module, and not this require().
            scope.throwException(globalObject, JSC::Exception::create(vm, error, JSC::Exception::StackCaptureAction::DoNotCaptureStack));
            return {};
        }
        scope.throwException(globalObject, error);
        return {};
    }
    case JSPromise::Status::Pending: {
        promise->markAsHandled();
        // The load promise stays Pending when this module shares an SCC with an
        // outer module that is still Evaluating (e.g. ESM entry → CJS shim →
        // require(esm) → imports something the entry already loaded). For a
        // non-TLA record whose status is exactly Evaluating, the body already
        // ran synchronously; only the status flip waits on the SCC root. Treat
        // that as success — the namespace is fully populated.
        //
        // Explicitly exclude EvaluatingAsync: a record reaches that state when
        // it OR any dependency has top-level await, in which case bindings can
        // still be in TDZ and we must throw the "async module" error instead
        // of returning a half-initialized namespace.
        if (auto* entry = loader->registryEntry(key)) {
            auto* record = entry->record();
            if (isModuleEvaluatingSync(record))
                break;
            if (auto* cyclic = dynamicDowncast<JSC::CyclicModuleRecord>(record)) {
                if (cyclic->status() == JSC::CyclicModuleRecord::Status::Evaluated && !cyclic->hasTLA() && !cyclic->evaluationError())
                    break;
            }
        }
        // Only drop the entry we created. If the entry already existed (an
        // outer import() is mid-load, or the module is EvaluatingAsync from a
        // prior import), removing it would force a second evaluation and a
        // second namespace object once that outer load completes.
        if (!entryBefore)
            loader->removeEntry(key); // takes the loader's cellLock itself
        return JSValue::encode(throwException(globalObject, scope, Bun::createAsyncModuleRequiredError(globalObject, keyString)));
    }
    }

    // Evaluation may have evicted the entry (vi.resetModules()), so fall back to the one from before.
    auto* entry = loader->registryEntry(key);
    if (!entry)
        entry = entryBefore;
    if (!entry || !entry->record()) [[unlikely]]
        return throwVMTypeError(globalObject, scope, makeString("require() failed to evaluate module \""_s, keyString, "\". This is an internal consistentency error."_s));

    // The loadModule promise resolved, so the entire graph linked + evaluated
    // synchronously. We deliberately do NOT gate on CyclicModuleRecord::status()
    // here: when require(esm) is called from inside an outer ESM graph that is
    // itself mid-evaluation (a CJS shim imported by an ESM entry), the inner
    // record's body has already run but its status only flips to Evaluated once
    // the SCC root (the outer module we're currently inside) settles. Returning
    // the namespace in that state matches the old loader's behaviour and Node's
    // require(esm) cycle semantics. evaluationError() still surfaces a real
    // throw from the module body.
    auto* record = entry->record();
    if (auto* cyclic = dynamicDowncast<JSC::CyclicModuleRecord>(record)) {
        if (JSValue err = cyclic->evaluationError()) {
            scope.throwException(globalObject, err);
            return {};
        }
    }

    if (Bun::isRecordOfCompiledModule(record)) [[unlikely]]
        RELEASE_AND_RETURN(scope, JSValue::encode(record->moduleNamespaceObject(globalObject)));
    auto* ns = record->getModuleNamespace(globalObject, false);
    RETURN_IF_EXCEPTION(scope, {});
    Bun::evictModulesThatHaveLoaded(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(ns);
}

#define WEBCORE_GENERATED_CONSTRUCTOR_GETTER(ConstructorName)                                                                                                            \
    JSValue ConstructorName##ConstructorCallback(VM& vm, JSObject* lexicalGlobalObject)                                                                                  \
    {                                                                                                                                                                    \
        return WebCore::JS##ConstructorName::getConstructor(vm, uncheckedDowncast<Zig::GlobalObject>(lexicalGlobalObject));                                              \
    }                                                                                                                                                                    \
    JSC_DEFINE_CUSTOM_GETTER(ConstructorName##_getter,                                                                                                                   \
        (JSC::JSGlobalObject * lexicalGlobalObject, JSC::EncodedJSValue thisValue,                                                                                       \
            JSC::PropertyName))                                                                                                                                          \
    {                                                                                                                                                                    \
        return JSC::JSValue::encode(WebCore::JS##ConstructorName::getConstructor(lexicalGlobalObject->vm(), uncheckedDowncast<Zig::GlobalObject>(lexicalGlobalObject))); \
    }

namespace Zig {

using namespace WebCore;

#if !defined(BUN_DISABLE_SHADOW_REALM)
JSGlobalObject* GlobalObject::deriveShadowRealmGlobalObject(JSGlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    // Same reasoning as Zig__GlobalObject__createForTestIsolation: keep the
    // concurrent marker from walking the new global while finishCreation/init
    // is still populating it.
    JSC::DeferGC deferGC(vm);
    const JSC::GlobalObjectMethodTable* methodTable = &Zig::GlobalObject::globalObjectMethodTable();
    if (vm.hasCompiledCode() && Bun::compiledProgramRunsInSeveralRealmsAtOnce()) [[unlikely]]
        methodTable = globalObject->globalObjectMethodTable();
    Zig::GlobalObject* shadow = Zig::GlobalObject::create(
        vm,
        Zig::GlobalObject::createStructure(vm),
        ScriptExecutionContext::generateIdentifier(),
        methodTable);
    defaultGlobalObject(vm)->addDerivedRealm(shadow);
    if (Bun__Node__ExperimentalShadowRealm) [[unlikely]]
        Bun::applyNodeShadowRealmRestrictions(shadow);

    return shadow;
}
#endif

extern "C" int Bun__VM__scriptExecutionStatus(void*);
JSC::ScriptExecutionStatus Zig::GlobalObject::scriptExecutionStatus(JSC::JSGlobalObject* globalObject, JSC::JSObject*)
{
    // A finished file's realm is stopped while the VM runs on, as a detached document's is.
    if (Bun::isRetiredTestIsolationRealm(globalObject))
        return JSC::ScriptExecutionStatus::Stopped;
    switch (Bun__VM__scriptExecutionStatus(uncheckedDowncast<Zig::GlobalObject>(globalObject)->bunVM())) {
    case 0:
        return JSC::ScriptExecutionStatus::Running;
    case 1:
        return JSC::ScriptExecutionStatus::Suspended;
    case 2:
        return JSC::ScriptExecutionStatus::Stopped;
    default: {
        RELEASE_ASSERT_NOT_REACHED();
    }
    }
}

void unsafeEvalNoop(JSGlobalObject*, const WTF::String&) {}

static JSValue requireBuiltinModule(JSGlobalObject* globalObject, uint32_t id)
{
    ASSERT(id < BUN_INTERNAL_MODULE_COUNT);
    return DeclaredModuleLoad::requireNamedAtRunTime(uncheckedDowncast<GlobalObject>(globalObject), static_cast<InternalModuleRegistry::Field>(id), ErrorCode::ERR_MODULE_NOT_FOUND);
}

const JSC::GlobalObjectMethodTable& GlobalObject::globalObjectMethodTable()
{
    static const JSC::GlobalObjectMethodTable table = {
        &supportsRichSourceInfo,
        &shouldInterruptScript,
        &javaScriptRuntimeFlags,
        nullptr, // &shouldInterruptScriptBeforeTimeout,
        nullptr, // moduleTypeIsAllowed
        &moduleLoaderImportModule, // moduleLoaderImportModule
        &moduleLoaderResolve, // moduleLoaderResolve
        &moduleLoaderFetch, // moduleLoaderFetch
        &moduleLoaderCreateImportMetaProperties, // moduleLoaderCreateImportMetaProperties
        &moduleLoaderEvaluate, // moduleLoaderEvaluate
        &promiseRejectionTracker, // promiseRejectionTracker
        &reportUncaughtExceptionAtEventLoop,
        &currentScriptExecutionOwner,
        &scriptExecutionStatus,
        &unsafeEvalNoop, // reportViolationForUnsafeEval
        nullptr, // defaultLanguage
#if ENABLE(WEBASSEMBLY)
        &compileStreaming,
        &instantiateStreaming,
#else
        nullptr, // compileStreaming
        nullptr, // instantiateStreaming
#endif
#if defined(BUN_DISABLE_SHADOW_REALM)
        nullptr, // deriveShadowRealmGlobalObject
#else
        &deriveShadowRealmGlobalObject,
#endif
        &codeForEval, // codeForEval
        &canCompileStrings, // canCompileStrings
        &trustedScriptStructure, // trustedScriptStructure
        &requireBuiltinModule,
        &JS2Native::nativeBinding,
        nullptr, // moduleHost
        &Bun::moduleLoaderModuleSource,
    };
    return table;
}

const JSC::GlobalObjectMethodTable& EvalGlobalObject::globalObjectMethodTable()
{
    static const JSC::GlobalObjectMethodTable table = {
        &supportsRichSourceInfo,
        &shouldInterruptScript,
        &javaScriptRuntimeFlags,
        nullptr, // &shouldInterruptScriptBeforeTimeout,
        nullptr, // moduleTypeIsAllowed
        &moduleLoaderImportModule, // moduleLoaderImportModule
        &moduleLoaderResolve, // moduleLoaderResolve
        &moduleLoaderFetch, // moduleLoaderFetch
        &moduleLoaderCreateImportMetaProperties, // moduleLoaderCreateImportMetaProperties
        &moduleLoaderEvaluate, // moduleLoaderEvaluate
        &promiseRejectionTracker, // promiseRejectionTracker
        &reportUncaughtExceptionAtEventLoop,
        &currentScriptExecutionOwner,
        &scriptExecutionStatus,
        &unsafeEvalNoop, // reportViolationForUnsafeEval
        nullptr, // defaultLanguage
#if ENABLE(WEBASSEMBLY)
        &compileStreaming,
        &instantiateStreaming,
#else
        nullptr, // compileStreaming
        nullptr, // instantiateStreaming
#endif
#if defined(BUN_DISABLE_SHADOW_REALM)
        nullptr, // deriveShadowRealmGlobalObject
#else
        &deriveShadowRealmGlobalObject,
#endif
        &codeForEval, // codeForEval
        &canCompileStrings, // canCompileStrings
        &trustedScriptStructure, // trustedScriptStructure
        &requireBuiltinModule,
        &JS2Native::nativeBinding,
        nullptr, // moduleHost
        &Bun::moduleLoaderModuleSource,
    };
    return table;
}

const JSC::GlobalObjectMethodTable& StandaloneGlobalObject::globalObjectMethodTable()
{
    static const JSC::GlobalObjectMethodTable table = {
        &supportsRichSourceInfo,
        &shouldInterruptScript,
        &javaScriptRuntimeFlags,
        nullptr, // &shouldInterruptScriptBeforeTimeout,
        nullptr, // moduleTypeIsAllowed
        &moduleLoaderImportModule, // moduleLoaderImportModule
        &StandaloneGlobalObject::moduleLoaderResolve,
        &StandaloneGlobalObject::moduleLoaderFetch,
        &moduleLoaderCreateImportMetaProperties, // moduleLoaderCreateImportMetaProperties
        &moduleLoaderEvaluate, // moduleLoaderEvaluate
        &promiseRejectionTracker, // promiseRejectionTracker
        &reportUncaughtExceptionAtEventLoop,
        &currentScriptExecutionOwner,
        &scriptExecutionStatus,
        &unsafeEvalNoop, // reportViolationForUnsafeEval
        nullptr, // defaultLanguage
#if ENABLE(WEBASSEMBLY)
        &compileStreaming,
        &instantiateStreaming,
#else
        nullptr, // compileStreaming
        nullptr, // instantiateStreaming
#endif
#if defined(BUN_DISABLE_SHADOW_REALM)
        nullptr, // deriveShadowRealmGlobalObject
#else
        &deriveShadowRealmGlobalObject,
#endif
        &codeForEval, // codeForEval
        &canCompileStrings, // canCompileStrings
        &trustedScriptStructure, // trustedScriptStructure
        &requireBuiltinModule,
        &JS2Native::nativeBinding,
        &Bun::compiledModuleHost,
        &Bun::moduleLoaderModuleSource,
    };
    return table;
}

GlobalObject::GlobalObject(JSC::VM& vm, JSC::Structure* structure, const JSC::GlobalObjectMethodTable* methodTable)
    : Base(vm, structure, methodTable)
    , m_bunVM(Bun__getVM())
    , m_constructors(makeUnique<WebCore::DOMConstructors>())
    , m_world(static_cast<JSVMClientData*>(vm.clientData)->normalWorld())
    , m_builtinInternalFunctions(makeUnique<WebCore::JSBuiltinInternalFunctions>(vm))
    , m_scriptExecutionContext(WebCore::ScriptExecutionContext::createForRealm(this, 1))
{
    mockModule = Bun::JSMockModule::create(this);
}

GlobalObject::GlobalObject(JSC::VM& vm, JSC::Structure* structure, WebCore::ScriptExecutionContextIdentifier contextId, const JSC::GlobalObjectMethodTable* methodTable)
    : Base(vm, structure, methodTable)
    , m_bunVM(Bun__getVM())
    , m_constructors(makeUnique<WebCore::DOMConstructors>())
    , m_world(static_cast<JSVMClientData*>(vm.clientData)->normalWorld())
    , m_builtinInternalFunctions(makeUnique<WebCore::JSBuiltinInternalFunctions>(vm))
    , m_scriptExecutionContext(WebCore::ScriptExecutionContext::createForRealm(this, contextId))
{
    mockModule = Bun::JSMockModule::create(this);
}

GlobalObject::~GlobalObject()
{
    m_scriptExecutionContext->globalObjectDestroyed();
}

void GlobalObject::destroy(JSCell* cell)
{
    static_cast<GlobalObject*>(cell)->GlobalObject::~GlobalObject();
}

WebCore::ScriptExecutionContext* GlobalObject::scriptExecutionContext() const
{
    return m_scriptExecutionContext.ptr();
}

WebCore::ScriptExecutionContext* GlobalObject::currentScriptExecutionContext()
{
    if (m_moduleGraphs) [[unlikely]] {
        if (auto* graph = Bun::currentModuleGraph(this))
            return &graph->context();
    }
    return m_scriptExecutionContext.ptr();
}

void GlobalObject::reportUncaughtExceptionAtEventLoop(JSGlobalObject* globalObject,
    JSC::Exception* exception)
{
    Bun__reportUnhandledError(globalObject, JSValue::encode(exception));
}

extern "C" void Bun__handleHandledPromise(Zig::GlobalObject* JSGlobalObject, JSC::JSPromise* promise);

void GlobalObject::promiseRejectionTracker(JSGlobalObject* obj, JSC::JSPromise* promise,
    JSC::JSPromiseRejectionOperation operation)
{
    auto* globalObj = static_cast<GlobalObject*>(obj);
    // Only the thread's default realm runs handleRejectedPromises(). Rejections in a retired test file's realm are dropped with it.
    if (!globalObj->isThreadLocalDefaultGlobalObject && !Bun::isRetiredTestIsolationRealm(globalObj)) [[unlikely]]
        globalObj = defaultGlobalObject(obj->vm());

    switch (operation) {
    case JSPromiseRejectionOperation::Reject:
        // Whose rejection this is (a Bun.ModuleGraph's or the global object's) is
        // decided now, in the context it is rejected in, and travels with it.
        globalObj->m_aboutToBeNotifiedRejectedPromises.append(obj->vm(), globalObj, promise, Bun::moduleGraphRejecting(globalObj), globalObj->m_asyncContextData->getInternalField(0));
        break;
    case JSPromiseRejectionOperation::Handle:
        // Reported as unhandled before it got this handler: queue the rejectionHandled event.
        if (globalObj->m_aboutToBeNotifiedRejectedPromises.didHandle(globalObj, promise))
            Bun__handleHandledPromise(globalObj, promise);
        break;
    }
}

JSC_DEFINE_CUSTOM_GETTER(errorConstructorPrepareStackTraceGetter,
    (JSC::JSGlobalObject * lexicalGlobalObject, JSC::EncodedJSValue thisValue,
        JSC::PropertyName))
{
    Zig::GlobalObject* thisObject = uncheckedDowncast<Zig::GlobalObject>(lexicalGlobalObject);
    if (thisObject->m_errorConstructorPrepareStackTraceValue) {
        return JSValue::encode(thisObject->m_errorConstructorPrepareStackTraceValue.get());
    }

    return JSValue::encode(thisObject->m_errorConstructorPrepareStackTraceInternalValue.get(thisObject));
}

JSC_DEFINE_CUSTOM_SETTER(errorConstructorPrepareStackTraceSetter,
    (JSC::JSGlobalObject * lexicalGlobalObject, JSC::EncodedJSValue thisValue,
        JSC::EncodedJSValue encodedValue, JSC::PropertyName property))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    Zig::GlobalObject* thisObject = uncheckedDowncast<Zig::GlobalObject>(lexicalGlobalObject);
    JSValue value = JSValue::decode(encodedValue);
    if (value == thisObject->m_errorConstructorPrepareStackTraceInternalValue.get(thisObject)) {
        thisObject->m_errorConstructorPrepareStackTraceValue.clear();
    } else {
        thisObject->m_errorConstructorPrepareStackTraceValue.set(vm, thisObject, value);
    }
    JSC::invalidateEvalOriginCache(vm);

    return true;
}

#pragma mark - Globals

// onmessage/onerror are CustomValue properties, so JSC invokes these callbacks
// with the property receiver as thisValue, which is not necessarily the global
// object: the global of `vm.createContext(globalThis)` as a Reflect.set receiver.
static Zig::GlobalObject* globalObjectForEventHandler(JSC::JSGlobalObject* lexicalGlobalObject, JSC::EncodedJSValue thisValue)
{
    if (auto* globalObject = dynamicDowncast<Zig::GlobalObject>(JSValue::decode(thisValue)))
        return globalObject;
    return defaultGlobalObject(lexicalGlobalObject);
}

using Bun::Bindgen::Generated::JSGlobalScope;

JSC_DEFINE_CUSTOM_GETTER(globalOnMessage, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::EncodedJSValue thisValue, JSC::PropertyName))
{
    return JSValue::encode(JSGlobalScope::onmessage(globalObjectForEventHandler(lexicalGlobalObject, thisValue)));
}

JSC_DEFINE_CUSTOM_GETTER(globalOnError, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::EncodedJSValue thisValue, JSC::PropertyName))
{
    return JSValue::encode(JSGlobalScope::onerror(globalObjectForEventHandler(lexicalGlobalObject, thisValue)));
}

JSC_DEFINE_CUSTOM_SETTER(setGlobalOnMessage, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::EncodedJSValue thisValue, JSC::EncodedJSValue value, JSC::PropertyName))
{
    JSGlobalScope::setOnmessage(globalObjectForEventHandler(lexicalGlobalObject, thisValue), JSValue::decode(value));
    return true;
}

JSC_DEFINE_CUSTOM_SETTER(setGlobalOnError, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::EncodedJSValue thisValue, JSC::EncodedJSValue value, JSC::PropertyName))
{
    JSGlobalScope::setOnerror(globalObjectForEventHandler(lexicalGlobalObject, thisValue), JSValue::decode(value));
    return true;
}

extern "C" EncodedJSValue Zig__GlobalObject__performanceObject(JSGlobalObject* lexicalGlobalObject)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    return JSValue::encode(globalObject->m_performanceObject.getInitializedOnMainThread(globalObject));
}

extern "C" EncodedJSValue Zig__GlobalObject__globalScope(JSGlobalObject* globalObject) { return JSValue::encode(defaultGlobalObject(globalObject)->m_globalScope.get()); }

extern "C" void Zig__GlobalObject__setGlobalScope(JSGlobalObject* lexicalGlobalObject, JSObject* globalScope)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    globalObject->m_globalScope.set(globalObject->vm(), globalObject, globalScope);
}

extern "C" Zig::GlobalObject* Zig__GlobalObject__fromReceiver(JSGlobalObject* lexicalGlobalObject, EncodedJSValue encodedReceiver)
{
    JSValue receiver = JSValue::decode(encodedReceiver).toThis(lexicalGlobalObject, ECMAMode::strict());
    if (receiver.isUndefinedOrNull())
        return dynamicDowncast<Zig::GlobalObject>(lexicalGlobalObject);
    auto* proxy = dynamicDowncast<JSGlobalProxy>(receiver);
    return proxy && proxy->target() ? dynamicDowncast<Zig::GlobalObject>(proxy->target()) : nullptr;
}

extern "C" Zig::GlobalObject* Zig__GlobalObject__fromValue(EncodedJSValue value) { return dynamicDowncast<Zig::GlobalObject>(JSValue::decode(value)); }

extern "C" void JSC__AOT__noteGlobalObjectStoodInForReceiverOfEvents(JSGlobalObject* globalObject)
{
    if (globalObject->vm().hasCompiledCode()) [[unlikely]]
        AOT::noteGlobalObjectStoodInForReceiverOfEvents(globalObject);
}

extern "C" EncodedJSValue Zig__GlobalObject__utilInspectFunction(JSGlobalObject* globalObject) { return JSValue::encode(defaultGlobalObject(globalObject)->utilInspectFunction()); }

JSC_DEFINE_CUSTOM_GETTER(AbortSignal_getter,
    (JSC::JSGlobalObject * lexicalGlobalObject, JSC::EncodedJSValue thisValue,
        JSC::PropertyName))
{
    return JSC::JSValue::encode(Bun::Bindgen::Generated::JSAbortSignal::getConstructor(lexicalGlobalObject->vm(), lexicalGlobalObject));
}

// This macro defines the getter needed for ZigGlobalObject.lut.h
// "<ClassName>ConstructorCallback" is a PropertyCallback
// it also defines "<ClassName>_getter" which is the getter for a JSC::CustomGetterSetter
WEBCORE_GENERATED_CONSTRUCTOR_GETTER(ByteLengthQueuingStrategy)
WEBCORE_GENERATED_CONSTRUCTOR_GETTER(CompressionStream);
WEBCORE_GENERATED_CONSTRUCTOR_GETTER(CountQueuingStrategy)
WEBCORE_GENERATED_CONSTRUCTOR_GETTER(CryptoKey);
WEBCORE_GENERATED_CONSTRUCTOR_GETTER(DecompressionStream);
WEBCORE_GENERATED_CONSTRUCTOR_GETTER(ReadableByteStreamController)
WEBCORE_GENERATED_CONSTRUCTOR_GETTER(ReadableStream)
WEBCORE_GENERATED_CONSTRUCTOR_GETTER(ReadableStreamBYOBReader)
WEBCORE_GENERATED_CONSTRUCTOR_GETTER(ReadableStreamBYOBRequest)
WEBCORE_GENERATED_CONSTRUCTOR_GETTER(ReadableStreamDefaultController)
WEBCORE_GENERATED_CONSTRUCTOR_GETTER(ReadableStreamDefaultReader)
WEBCORE_GENERATED_CONSTRUCTOR_GETTER(SubtleCrypto);
WEBCORE_GENERATED_CONSTRUCTOR_GETTER(TextEncoderStream);
WEBCORE_GENERATED_CONSTRUCTOR_GETTER(TextDecoderStream);
WEBCORE_GENERATED_CONSTRUCTOR_GETTER(TransformStream)
WEBCORE_GENERATED_CONSTRUCTOR_GETTER(TransformStreamDefaultController)
WEBCORE_GENERATED_CONSTRUCTOR_GETTER(WritableStream);
WEBCORE_GENERATED_CONSTRUCTOR_GETTER(WritableStreamDefaultController);
WEBCORE_GENERATED_CONSTRUCTOR_GETTER(WritableStreamDefaultWriter);

JSC_DEFINE_HOST_FUNCTION(functionGetSelf,
    (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    return JSValue::encode(globalObject->globalThis());
}

JSC_DEFINE_HOST_FUNCTION(functionSetSelf,
    (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    JSC::JSValue value = callFrame->argument(0);
    // Chrome DevTools:
    //   > Object.getOwnPropertyDescriptor(globalThis, "self")
    //   < {enumerable: true, configurable: true, get: ƒ, set: ƒ}
    //   > globalThis.self = 123
    //   < 123
    //   > Object.getOwnPropertyDescriptor(globalThis, "self")
    //   < {value: 123, writable: true, enumerable: true, configurable: true}
    // A compiled program whose build saw nothing that replaces `self` has locked the name, and putDirect() of a locked name does nothing and says nothing.
    // The definition does the same to a name that is not locked, and throws what `globalThis.self = 123` throws for one that is.
    if (Bun::hasCompiledModules()) [[unlikely]] {
        auto scope = DECLARE_THROW_SCOPE(vm);
        globalObject->methodTable()->defineOwnProperty(globalObject, globalObject, WebCore::builtinNames(vm).selfPublicName(), JSC::PropertyDescriptor(value, 0), true);
        RETURN_IF_EXCEPTION(scope, {});
        return JSValue::encode(value);
    }
    globalObject->putDirect(vm, WebCore::builtinNames(vm).selfPublicName(), value, 0);
    return JSValue::encode(value);
}

JSC_DEFINE_HOST_FUNCTION(functionQueueMicrotask,
    (JSC::JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue callback = callFrame->argument(0);
    V::validateFunction(scope, lexicalGlobalObject, callback, "callback"_s);
    RETURN_IF_EXCEPTION(scope, {});

    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    if (JSValue tracked = Bun::emitAsyncHooksEvent(globalObject, Bun::AsyncHooksEvent::Microtask, callback)) [[unlikely]]
        callback = tracked;
    RETURN_IF_EXCEPTION(scope, {});
    JSC::JSValue asyncContext = globalObject->m_asyncContextData.get()->getInternalField(0);
#if ASSERT_ENABLED
    ASSERT_WITH_MESSAGE(!callback.isEmpty(), "Invalid microtask callback");
#endif

    if (asyncContext.isEmpty()) {
        asyncContext = JSC::jsUndefined();
    }

    // BunPerformMicrotaskJob: callback, asyncContext
    JSC::QueuedTask task { nullptr, JSC::InternalMicrotask::BunPerformMicrotaskJob, 0, globalObject, callback, asyncContext };
    globalObject->vm().queueMicrotask(WTF::move(task));

    return JSC::JSValue::encode(JSC::jsUndefined());
}

using MicrotaskCallback = void (*)(void*);

JSC_DEFINE_HOST_FUNCTION(functionNativeMicrotaskTrampoline,
    (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    // Do not use JSCell* here because the GC will try to visit it.
    double cellPtr = callFrame->uncheckedArgument(0).asNumber();
    double callbackPtr = callFrame->uncheckedArgument(1).asNumber();

    void* cell = reinterpret_cast<void*>(std::bit_cast<uintptr_t>(cellPtr));
    auto* callback = reinterpret_cast<MicrotaskCallback>(std::bit_cast<uintptr_t>(callbackPtr));
    callback(cell);
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionBTOA,
    (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto throwScope = DECLARE_THROW_SCOPE(globalObject->vm());

    if (callFrame->argumentCount() == 0) {
        JSC::throwTypeError(globalObject, throwScope, "btoa requires 1 argument (a string)"_s);
        return {};
    }

    JSValue arg0 = callFrame->uncheckedArgument(0);
    WTF::String encodedString = arg0.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(throwScope, JSC::JSValue::encode(JSC::JSValue {}));

    if (encodedString.isEmpty()) {
        return JSC::JSValue::encode(JSC::jsEmptyString(vm));
    }

    if (!encodedString.containsOnlyLatin1()) {
        auto exception = createDOMException(globalObject, InvalidCharacterError);
        RETURN_IF_EXCEPTION(throwScope, {});
        throwException(globalObject, throwScope, exception);
        return {};
    }

    // Reminder: btoa() is for Byte Strings
    // Specifically: latin1 byte strings
    // That means even though this looks like the wrong thing to do,
    // we should be converting to latin1, not utf8.
    if (!encodedString.is8Bit()) {
        std::span<Latin1Character> ptr;
        unsigned length = encodedString.length();
        auto dest = WTF::String::tryCreateUninitialized(length, ptr);
        if (dest.isNull()) [[unlikely]] {
            throwOutOfMemoryError(globalObject, throwScope);
            return {};
        }
        WTF::StringImpl::copyCharacters(ptr, encodedString.span16());
        encodedString = WTF::move(dest);
    }

    unsigned length = encodedString.length();
    RELEASE_AND_RETURN(
        throwScope,
        Bun__encoding__toString(
            byteCast<uint8_t>(encodedString.span8().data()),
            length,
            globalObject,
            static_cast<uint8_t>(WebCore::BufferEncodingType::base64)));
}

JSC_DEFINE_HOST_FUNCTION(functionATOB,
    (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto throwScope = DECLARE_THROW_SCOPE(globalObject->vm());

    if (callFrame->argumentCount() == 0) {
        JSC::throwTypeError(globalObject, throwScope, "atob requires 1 argument (a string)"_s);
        return {};
    }

    WTF::String encodedString = callFrame->uncheckedArgument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(throwScope, JSC::JSValue::encode(JSC::JSValue {}));

    auto result = Bun::Base64::atob(encodedString);
    if (result.hasException()) {
        auto exception = createDOMException(*globalObject, result.releaseException());
        RETURN_IF_EXCEPTION(throwScope, {});
        throwException(globalObject, throwScope, exception);
        return {};
    }

    RELEASE_AND_RETURN(throwScope, JSValue::encode(jsString(vm, result.releaseReturnValue())));
}

JSC_DEFINE_HOST_FUNCTION(functionReportError,
    (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    switch (callFrame->argumentCount()) {
    case 0: {
        return JSC::JSValue::encode(JSC::jsUndefined());
    }
    default: {
        Bun__reportError(globalObject, JSC::JSValue::encode(callFrame->argument(0)));
    }
    }

    return JSC::JSValue::encode(JSC::jsUndefined());
}

extern "C" JSC::EncodedJSValue ArrayBuffer__fromSharedMemfd(int64_t fd, JSC::JSGlobalObject* globalObject, size_t byteOffset, size_t byteLength, size_t totalLength, JSC::JSType type)
{

// Windows doesn't have mmap
// This code should pretty much only be called on Linux.
#if !OS(WINDOWS)
    // Empty makes the caller fall back to the copying path, which throws for this length.
    if (byteLength > MAX_ARRAY_BUFFER_SIZE) [[unlikely]] {
        return JSC::JSValue::encode(JSC::JSValue {});
    }

    auto ptr = mmap(nullptr, totalLength, PROT_READ | PROT_WRITE, MAP_PRIVATE, fd, 0);

    if (ptr == MAP_FAILED) {
        return JSC::JSValue::encode(JSC::JSValue {});
    }

    auto buffer = ArrayBuffer::createFromBytes({ reinterpret_cast<const uint8_t*>(reinterpret_cast<char*>(ptr) + byteOffset), byteLength }, createSharedTask<void(void*)>([ptr, totalLength](void* p) {
        munmap(ptr, totalLength);
    }));

    if (type == JSC::Uint8ArrayType) {
        auto uint8array = JSC::JSUint8Array::create(globalObject, globalObject->m_typedArrayUint8.get(globalObject), WTF::move(buffer), 0, byteLength);
        return JSValue::encode(uint8array);
    }

    if (type == JSC::ArrayBufferType) {

        Structure* structure = globalObject->arrayBufferStructure(JSC::ArrayBufferSharingMode::Default);

        if (!structure) [[unlikely]] {
            return JSC::JSValue::encode(JSC::JSValue {});
        }

        return JSValue::encode(JSC::JSArrayBuffer::create(globalObject->vm(), structure, WTF::move(buffer)));
    } else {
        RELEASE_ASSERT_NOT_REACHED();
    }
#else
    return JSC::JSValue::encode(JSC::JSValue {});
#endif
}

extern "C" [[ZIG_EXPORT(zero_is_throw)]] JSC::EncodedJSValue Bun__createArrayBufferForCopy(JSC::JSGlobalObject* globalObject, [[ZIG_NONNULL]] const void* ptr, size_t len)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    auto arrayBuffer = JSC::ArrayBuffer::tryCreateUninitialized(len, 1);

    if (!arrayBuffer) [[unlikely]] {
        JSC::throwOutOfMemoryError(globalObject, scope);
        return {};
    }

    if (len > 0)
        memcpy(arrayBuffer->data(), ptr, len);

    RELEASE_AND_RETURN(scope, JSValue::encode(JSC::JSArrayBuffer::create(globalObject->vm(), globalObject->arrayBufferStructure(JSC::ArrayBufferSharingMode::Default), WTF::move(arrayBuffer))));
}

extern "C" JSC::EncodedJSValue Bun__allocUint8ArrayForCopy(JSC::JSGlobalObject* globalObject, size_t len, void** ptr)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());

    JSC::JSUint8Array* array = JSC::JSUint8Array::createUninitialized(globalObject, globalObject->m_typedArrayUint8.get(globalObject), len);
    RETURN_IF_EXCEPTION(scope, {});

    *ptr = array->vector();

    return JSValue::encode(array);
}

extern "C" JSC::EncodedJSValue Bun__allocArrayBufferForCopy(JSC::JSGlobalObject* lexicalGlobalObject, size_t len, void** ptr)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);

    auto* subclassStructure = globalObject->JSBufferSubclassStructure();
    auto buf = JSC::JSUint8Array::createUninitialized(lexicalGlobalObject, subclassStructure, len);
    RETURN_IF_EXCEPTION(scope, {});

    *ptr = buf->vector();

    return JSValue::encode(buf);
}

extern "C" [[ZIG_EXPORT(zero_is_throw)]] JSC::EncodedJSValue Bun__createUint8ArrayForCopy(JSC::JSGlobalObject* globalObject, [[ZIG_NONNULL]] const void* ptr, size_t len, bool isBuffer)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* subclassStructure = isBuffer ? static_cast<Zig::GlobalObject*>(globalObject)->JSBufferSubclassStructure() : globalObject->typedArrayStructureWithTypedArrayType<TypeUint8>();
    JSC::JSUint8Array* array = JSC::JSUint8Array::createUninitialized(globalObject, subclassStructure, len);
    RETURN_IF_EXCEPTION(scope, {});

    if (len > 0)
        memcpy(array->vector(), ptr, len);

    RELEASE_AND_RETURN(scope, JSValue::encode(array));
}

extern "C" JSC::EncodedJSValue Bun__makeArrayBufferWithBytesNoCopy(JSC::JSGlobalObject* globalObject, const void* ptr, size_t len, JSTypedArrayBytesDeallocator deallocator, void* deallocatorContext)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (Bun::rejectBytesNoCopyAboveArrayBufferLimit(globalObject, scope, ptr, len, deallocator, deallocatorContext)) [[unlikely]]
        return {};

    auto buffer = ArrayBuffer::createFromBytesInPlace({ static_cast<const uint8_t*>(ptr), len }, Bun::destructorForBytesNoCopy(deallocator, deallocatorContext));

    JSArrayBuffer* jsBuffer = JSArrayBuffer::create(vm, globalObject->arrayBufferStructure(ArrayBufferSharingMode::Default), WTF::move(buffer));
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsBuffer);
}

extern "C" JSC::EncodedJSValue Bun__makeTypedArrayWithBytesNoCopy(JSC::JSGlobalObject* globalObject, TypedArrayType ty, const void* ptr, size_t len, JSTypedArrayBytesDeallocator deallocator, void* deallocatorContext)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (Bun::rejectBytesNoCopyAboveArrayBufferLimit(globalObject, scope, ptr, len, deallocator, deallocatorContext)) [[unlikely]]
        return {};

    auto buffer_ = ArrayBuffer::createFromBytesInPlace({ static_cast<const uint8_t*>(ptr), len }, Bun::destructorForBytesNoCopy(deallocator, deallocatorContext));
    RefPtr<ArrayBuffer>&& buffer = WTF::move(buffer_);
    if (!buffer) {
        throwOutOfMemoryError(globalObject, scope);
        return {};
    }

    unsigned elementByteSize = elementSize(ty);
    size_t offset = 0;
    size_t length = len / elementByteSize;
    bool isResizableOrGrowableShared = buffer->isResizableOrGrowableShared();

    switch (ty) {
#define JSC_TYPED_ARRAY_FACTORY(type) \
    case Type##type:                  \
        RELEASE_AND_RETURN(scope, JSValue::encode(JS##type##Array::create(globalObject, globalObject->typedArrayStructure(Type##type, isResizableOrGrowableShared), WTF::move(buffer), offset, length)));
#undef JSC_TYPED_ARRAY_CHECK
        FOR_EACH_TYPED_ARRAY_TYPE_EXCLUDING_DATA_VIEW(JSC_TYPED_ARRAY_FACTORY)
    case NotTypedArray:
    case TypeDataView:
        ASSERT_NOT_REACHED();
    }

    return {};
}

extern "C" JSC::EncodedJSValue Bun__createTypedArrayForCopy(JSC::JSGlobalObject* globalObject, TypedArrayType ty, const void* ptr, size_t byteLength)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    RefPtr<ArrayBuffer> buffer = ArrayBuffer::tryCreateUninitialized(byteLength, 1);
    if (!buffer) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return {};
    }
    if (byteLength > 0 && ptr != nullptr)
        memcpy(buffer->data(), ptr, byteLength);

    unsigned elementByteSize = elementSize(ty);
    size_t offset = 0;
    size_t length = byteLength / elementByteSize;
    bool isResizableOrGrowableShared = buffer->isResizableOrGrowableShared();

    switch (ty) {
#define JSC_TYPED_ARRAY_COPY_FACTORY(type) \
    case Type##type:                       \
        RELEASE_AND_RETURN(scope, JSValue::encode(JS##type##Array::create(globalObject, globalObject->typedArrayStructure(Type##type, isResizableOrGrowableShared), WTF::move(buffer), offset, length)));
        FOR_EACH_TYPED_ARRAY_TYPE_EXCLUDING_DATA_VIEW(JSC_TYPED_ARRAY_COPY_FACTORY)
#undef JSC_TYPED_ARRAY_COPY_FACTORY
    case NotTypedArray:
    case TypeDataView:
        ASSERT_NOT_REACHED();
    }

    return {};
}

JSC_DECLARE_HOST_FUNCTION(functionCreateUninitializedArrayBuffer);
JSC_DEFINE_HOST_FUNCTION(functionCreateUninitializedArrayBuffer,
    (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    size_t len = static_cast<size_t>(JSC__JSValue__toInt64(JSC::JSValue::encode(callFrame->argument(0))));
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    auto arrayBuffer = JSC::ArrayBuffer::tryCreateUninitialized(len, 1);

    if (!arrayBuffer) [[unlikely]] {
        JSC::throwOutOfMemoryError(globalObject, scope);
        return {};
    }

    RELEASE_AND_RETURN(scope, JSValue::encode(JSC::JSArrayBuffer::create(globalObject->vm(), globalObject->arrayBufferStructure(JSC::ArrayBufferSharingMode::Default), WTF::move(arrayBuffer))));
}

static JSValue CryptoConstructorCallback(VM& vm, JSObject* globalObject)
{
    // Making the instance puts `subtle` on the prototype.
    uncheckedDowncast<Zig::GlobalObject>(globalObject)->cryptoObject();
    return Bun::Bindgen::Generated::Crypto::getCryptoConstructor(vm, globalObject);
}

JSC_DEFINE_CUSTOM_GETTER(getterSubtleCrypto, (JSGlobalObject * lexicalGlobalObject, EncodedJSValue thisValue, PropertyName attributeName))
{
    // Node brand-checks the receiver: Crypto.prototype.subtle on anything but
    // the crypto global throws ERR_INVALID_THIS. Resolve through
    // defaultGlobalObject so vm-context lexical globals still find the singleton.
    auto* global = defaultGlobalObject(lexicalGlobalObject);
    if (JSValue::decode(thisValue) != global->cryptoObject()) [[unlikely]] {
        auto& vm = JSC::getVM(lexicalGlobalObject);
        auto scope = DECLARE_THROW_SCOPE(vm);
        return Bun::throwError(lexicalGlobalObject, scope, Bun::ErrorCode::ERR_INVALID_THIS, "Value of \"this\" must be of type Crypto"_s);
    }
    return JSValue::encode(global->subtleCrypto());
}

extern "C" JSC::EncodedJSValue ExpectMatcherUtils_createSigleton(JSC::JSGlobalObject* lexicalGlobalObject);

// Do nothing. Node.js has no setter.
// This makes libraries polyfilling `globalThis.crypto.subtle` not throw.
JSC_DEFINE_CUSTOM_SETTER(setterSubtleCrypto,
    (JSC::JSGlobalObject*, JSC::EncodedJSValue,
        JSC::EncodedJSValue, JSC::PropertyName))
{
    return true;
}

JSC_DEFINE_HOST_FUNCTION(functionNavigatorGetUserAgent, (JSC::JSGlobalObject * globalObject, JSC::CallFrame*))
{
    auto& vm = JSC::getVM(globalObject);
    return JSValue::encode(JSC::jsString(vm, WTF::String::fromUTF8(Bun__userAgent)));
}

JSC_DEFINE_HOST_FUNCTION(functionNavigatorGetPlatform, (JSC::JSGlobalObject * globalObject, JSC::CallFrame*))
{
    auto& vm = JSC::getVM(globalObject);
// https://developer.mozilla.org/en-US/docs/Web/API/Navigator/platform
// https://github.com/oven-sh/bun/issues/4588
#if OS(DARWIN)
    return JSValue::encode(JSC::jsString(vm, String("MacIntel"_s)));
#elif OS(WINDOWS)
    return JSValue::encode(JSC::jsString(vm, String("Win32"_s)));
#elif OS(LINUX)
    return JSValue::encode(JSC::jsString(vm, String("Linux x86_64"_s)));
#elif OS(FREEBSD)
#if CPU(ARM64)
    return JSValue::encode(JSC::jsString(vm, String("FreeBSD arm64"_s)));
#else
    return JSValue::encode(JSC::jsString(vm, String("FreeBSD amd64"_s)));
#endif
#else
    return JSValue::encode(JSC::jsEmptyString(vm));
#endif
}

JSC_DEFINE_HOST_FUNCTION(functionNavigatorGetLanguage, (JSC::JSGlobalObject * globalObject, JSC::CallFrame*))
{
    return JSValue::encode(jsString(JSC::getVM(globalObject), JSC::defaultLocale(globalObject)));
}

JSC_DEFINE_HOST_FUNCTION(functionNavigatorGetLocks, (JSC::JSGlobalObject * globalObject, JSC::CallFrame*))
{
    return JSValue::encode(BUN_REQUIRE_INTERNAL_MODULE(defaultGlobalObject(globalObject), InternalLocks, "navigator.locks", "locks"_s));
}

JSC_DEFINE_HOST_FUNCTION(functionNavigatorGetHardwareConcurrency, (JSC::JSGlobalObject*, JSC::CallFrame*))
{
    return JSValue::encode(JSC::jsNumber(WTF::numberOfProcessorCores()));
}

JSC_DECLARE_HOST_FUNCTION(makeGetterTypeErrorForBuiltins);
JSC_DECLARE_HOST_FUNCTION(makeDOMExceptionForBuiltins);
JSC_DECLARE_HOST_FUNCTION(jsBunPeekPromiseStatus);
JSC_DECLARE_HOST_FUNCTION(jsBunPeekPromiseSettledValue);
JSC_DECLARE_HOST_FUNCTION(jsBunPokePromiseAsHandled);
JSC_DECLARE_HOST_FUNCTION(jsWebStreamClosedPromise);
JSC_DECLARE_HOST_FUNCTION(jsWebStreamControllerError);

JSC_DEFINE_HOST_FUNCTION(makeGetterTypeErrorForBuiltins, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    ASSERT(callFrame);
    ASSERT(callFrame->argumentCount() == 2);
    VM& vm = globalObject->vm();
    DeferTermination deferScope(vm);
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto interfaceName = callFrame->uncheckedArgument(0).getString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    auto attributeName = callFrame->uncheckedArgument(1).getString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});

    auto error = static_cast<ErrorInstance*>(createTypeError(globalObject, JSC::makeDOMAttributeGetterTypeErrorMessage(interfaceName, attributeName)));
    error->setNativeGetterTypeError();
    return JSValue::encode(error);
}

JSC_DEFINE_HOST_FUNCTION(makeDOMExceptionForBuiltins, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    ASSERT(callFrame);
    ASSERT(callFrame->argumentCount() == 2);

    auto& vm = JSC::getVM(globalObject);
    DeferTermination deferScope(vm);
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto codeValue = callFrame->uncheckedArgument(0).getString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});

    auto message = callFrame->uncheckedArgument(1).getString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});

    ExceptionCode code { TypeError };
    if (codeValue == "AbortError"_s)
        code = AbortError;
    auto value = createDOMException(globalObject, code, message);

    EXCEPTION_ASSERT(!scope.exception() || vm.hasPendingTerminationException());

    return JSValue::encode(value);
}

// JSPromise lost its JSInternalFieldObjectImpl<2> layout in WebKit, so the
// @getPromiseInternalField/@putPromiseInternalField bytecode intrinsics that
// our builtins relied on no longer exist. These helpers expose the equivalent
// reads/writes through the new CompactPointerTuple/m_slot representation.

static inline JSC::JSPromise* peekPromiseArgument(CallFrame* callFrame)
{
    ASSERT(callFrame->argumentCount() == 1);
    JSValue arg = callFrame->uncheckedArgument(0);
    if (!arg.inherits<JSC::JSPromise>()) [[unlikely]]
        return nullptr;
    return static_cast<JSC::JSPromise*>(arg.asCell());
}

JSC_DEFINE_HOST_FUNCTION(jsBunPeekPromiseStatus, (JSGlobalObject*, CallFrame* callFrame))
{
    auto* promise = peekPromiseArgument(callFrame);
    if (!promise) [[unlikely]]
        return JSValue::encode(jsNumber(0));
    return JSValue::encode(jsNumber(static_cast<unsigned>(promise->status())));
}

JSC_DEFINE_HOST_FUNCTION(jsBunPeekPromiseSettledValue, (JSGlobalObject*, CallFrame* callFrame))
{
    auto* promise = peekPromiseArgument(callFrame);
    if (!promise || promise->status() == JSC::JSPromise::Status::Pending) [[unlikely]]
        return JSValue::encode(jsUndefined());
    return JSValue::encode(promise->result());
}

JSC_DEFINE_HOST_FUNCTION(jsBunPokePromiseAsHandled, (JSGlobalObject*, CallFrame* callFrame))
{
    if (auto* promise = peekPromiseArgument(callFrame))
        promise->markAsHandled();
    return JSValue::encode(jsUndefined());
}

// node:stream's finished() needs a promise that settles when a WHATWG stream reaches a terminal
// state, without locking it. Callers in internal/streams/end-of-stream.ts gate on
// isReadableStream()/isWritableStream() first, so the argument is always one of the two.
JSC_DEFINE_HOST_FUNCTION(jsWebStreamClosedPromise, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    JSValue streamValue = callFrame->argument(0);
    if (auto* readable = dynamicDowncast<WebCore::JSReadableStream>(streamValue))
        return JSValue::encode(Bun::WebStreams::webStreamClosedPromise(globalObject, readable));
    if (auto* writable = dynamicDowncast<WebCore::JSWritableStream>(streamValue))
        return JSValue::encode(Bun::WebStreams::webStreamClosedPromise(globalObject, writable));

    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    return JSValue::encode(throwTypeError(globalObject, scope, "Expected a ReadableStream or WritableStream"_s));
}

// node:stream's addAbortSignal() errors a WHATWG stream when the signal fires. Its isWebStream()
// gate also admits TransformStream, which has no controller to error — node throws there too (it
// never sets kControllerErrorFunction on one), so the throw below is reachable, not dead code.
JSC_DEFINE_HOST_FUNCTION(jsWebStreamControllerError, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    JSValue streamValue = callFrame->argument(0);
    JSValue error = callFrame->argument(1);
    if (auto* readable = dynamicDowncast<WebCore::JSReadableStream>(streamValue)) {
        Bun::WebStreams::webStreamControllerError(globalObject, readable, error);
        RETURN_IF_EXCEPTION(scope, {});
        return JSValue::encode(jsUndefined());
    }
    if (auto* writable = dynamicDowncast<WebCore::JSWritableStream>(streamValue)) {
        Bun::WebStreams::webStreamControllerError(globalObject, writable, error);
        RETURN_IF_EXCEPTION(scope, {});
        return JSValue::encode(jsUndefined());
    }
    return JSValue::encode(throwTypeError(globalObject, scope, "Expected a ReadableStream or WritableStream"_s));
}

extern "C" JSC::EncodedJSValue Bun__Jest__createTestModuleObject(JSC::JSGlobalObject*);
extern "C" JSC::EncodedJSValue Bun__Jest__testModuleObject(Zig::GlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSC::JSObject* object = globalObject->lazyTestModuleObject();
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(object);
}

extern "C" JSC::EncodedJSValue Bun__Jest__createVitestModuleObject(JSC::JSGlobalObject*);
extern "C" JSC::EncodedJSValue Bun__Jest__vitestModuleObject(Zig::GlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto& cached = globalObject->nativeModuleDefaultObject(NativeModuleDefaultSlot::BunTestVitest);
    if (!cached) {
        JSValue created = JSValue::decode(Bun__Jest__createVitestModuleObject(globalObject));
        RETURN_IF_EXCEPTION(scope, {});
        cached.set(vm, globalObject, created.getObject());
    }
    return JSValue::encode(cached.get());
}

extern "C" napi_env ZigGlobalObject__makeNapiEnvForFFI(Zig::GlobalObject* globalObject)
{
    return globalObject->makeNapiEnvForFFI();
}

extern "C" JSC::EncodedJSValue CryptoObject__create(JSGlobalObject*);
JSC_DEFINE_CUSTOM_GETTER(moduleNamespacePrototypeGetESModuleMarker, (JSGlobalObject * globalObject, JSC::EncodedJSValue encodedThisValue, PropertyName))
{
    JSValue thisValue = JSValue::decode(encodedThisValue);
    if (thisValue.isCell() && globalObject->vm().hasCompiledCode() && JSC::AOT::isModuleNamespace(thisValue.asCell()))
        return JSC::JSValue::encode(JSC::AOT::hasESModuleMarker(thisValue.asCell()) ? jsBoolean(true) : jsUndefined());
    JSModuleNamespaceObject* moduleNamespaceObject = dynamicDowncast<JSModuleNamespaceObject>(thisValue);
    if (!moduleNamespaceObject || moduleNamespaceObject->m_hasESModuleMarker != WTF::TriState::True) {
        return JSC::JSValue::encode(jsUndefined());
    }

    return JSC::JSValue::encode(jsBoolean(true));
}

JSC_DEFINE_CUSTOM_SETTER(moduleNamespacePrototypeSetESModuleMarker, (JSGlobalObject * globalObject, JSC::EncodedJSValue encodedThisValue, JSC::EncodedJSValue encodedValue, PropertyName))
{
    auto& vm = JSC::getVM(globalObject);
    JSValue thisValue = JSValue::decode(encodedThisValue);
    if (thisValue.isCell() && vm.hasCompiledCode() && JSC::AOT::isModuleNamespace(thisValue.asCell())) {
        JSC::AOT::setESModuleMarker(thisValue.asCell(), JSValue::decode(encodedValue).toBoolean(globalObject));
        return true;
    }
    JSModuleNamespaceObject* moduleNamespaceObject = dynamicDowncast<JSModuleNamespaceObject>(thisValue);
    if (!moduleNamespaceObject) {
        return false;
    }
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue value = JSValue::decode(encodedValue);
    WTF::TriState triState = value.toBoolean(globalObject) ? WTF::TriState::True : WTF::TriState::False;
    moduleNamespaceObject->m_hasESModuleMarker = triState;
    return true;
}

namespace {

template<typename T> struct LazyPropertyInit {
    size_t offset;
    void (*init)(const typename LazyProperty<JSGlobalObject, T>::Initializer&);
};

struct LazyClassStructureInit {
    size_t offset;
    void (*init)(LazyClassStructure::Initializer&);
};

// The table entry for the lazy member at `member`. The owner a caller passed to
// `get()` is normally the GlobalObject holding the member, but some sites pass
// another realm's global and reach the holder via `defaultGlobalObject()`, so
// try both.
template<const auto& table>
const auto& lazyTableEntry(const void* member, JSGlobalObject* owner)
{
    for (JSGlobalObject* candidate : { owner, static_cast<JSGlobalObject*>(defaultGlobalObject(owner)) }) {
        if (auto* holder = dynamicDowncast<GlobalObject>(candidate)) {
            size_t offset = reinterpret_cast<const uint8_t*>(member) - reinterpret_cast<const uint8_t*>(holder);
            if (offset < sizeof(GlobalObject)) {
                for (auto& entry : table) {
                    if (entry.offset == offset)
                        return entry;
                }
            }
        }
    }
    RELEASE_ASSERT_NOT_REACHED_WITH_MESSAGE("lazy GlobalObject member initialised through an unrelated global object");
}

// One `LazyProperty::callFunc` instantiation per table instead of one per
// member: the shared initializer finds its entry by the member's offset.
template<typename T, const auto& table>
void initLazyProperties(GlobalObject* globalObject)
{
    for (auto& entry : table) {
        auto& property = *reinterpret_cast<LazyProperty<JSGlobalObject, T>*>(reinterpret_cast<uint8_t*>(globalObject) + entry.offset);
        property.initLater([](const typename LazyProperty<JSGlobalObject, T>::Initializer& init) {
            lazyTableEntry<table>(&init.property, init.owner).init(init);
        });
    }
}

template<const auto& table>
void initLazyClassStructures(GlobalObject* globalObject)
{
    for (auto& entry : table) {
        auto& classStructure = *reinterpret_cast<LazyClassStructure*>(reinterpret_cast<uint8_t*>(globalObject) + entry.offset);
        classStructure.initLater([](LazyClassStructure::Initializer& init) {
            lazyTableEntry<table>(&init.classStructure, init.global).init(init);
        });
    }
}

// BUN_BEGIN_REMOVABLE_ENTRY_POINT(.., Abort, void) for a body that several features enter: --trim removes it once all of them are removed.
template<JSC::RemovableFeature firstFeature, JSC::RemovableFeature... otherFeatures, typename Body>
ALWAYS_INLINE void runBodySharedByFeatures(Body&& body)
{
    using EntryPoint = JSC::RemovableBody<firstFeature, JSC::RemovedFeatureStub::Abort, void, std::remove_reference_t<Body>>;
    JSC::recordRemovableEntryPoint<firstFeature, JSC::RemovedFeatureStub::Abort, &EntryPoint::run>();
    (JSC::recordRemovableEntryPoint<otherFeatures, JSC::RemovedFeatureStub::Abort, &EntryPoint::run>(), ...);
    EntryPoint::run(body);
}

} // namespace

#if ENABLE(AOT)
extern "C" void Bun__buildId(uint8_t out[16]);

static String buildIDAsUUID()
{
    uint8_t bytes[16];
    Bun__buildId(bytes);
    std::array<Latin1Character, 36> text;
    size_t length = 0;
    for (size_t i = 0; i < 16; ++i) {
        if (i == 4 || i == 6 || i == 8 || i == 10)
            text[length++] = '-';
        uint8_t byte = bytes[i];
        text[length++] = "0123456789abcdef"[byte >> 4];
        text[length++] = "0123456789abcdef"[byte & 15];
    }
    return String(std::span<const Latin1Character> { text });
}

// `_debugIds` and `_sentryDebugIds`: error reporting SDKs read them to find the source map of a file. A key is a stack trace
// whose first frame names the file, and its value is the debug ID in the map.
JSC_DEFINE_CUSTOM_GETTER(getDebugIDs, (JSGlobalObject * globalObject, EncodedJSValue thisValue, PropertyName property))
{
    auto& vm = JSC::getVM(globalObject);
    JSObject* debugIDs = constructEmptyObject(globalObject);
    debugIDs->putDirect(vm, Identifier::fromString(vm, makeString("Error\n    at "_s, Zig::externalSourceMapDisplayPath(), ":1:1"_s)), jsString(vm, buildIDAsUUID()));
    if (JSObject* holder = JSValue::decode(thisValue).getObject())
        holder->putDirect(vm, property, debugIDs, PropertyAttribute::DontEnum | 0);
    return JSValue::encode(debugIDs);
}
#endif

void GlobalObject::finishCreation(VM& vm)
{
    Base::finishCreation(vm);
    ASSERT(inherits(info()));

    setConsoleClient(WebCore::clientData(vm)->consoleClient());
    WebCore::clientData(vm)->didCreateGlobalObject(this);

    if (Bun::codeGenerationFromStrings() != Bun::CodeGenerationFromStrings::Allowed) [[unlikely]]
        setEvalEnabled(false, Bun::codeGenerationFromStringsDisallowedMessage());
    if (Bun::isCodeGenerationDisallowedByFlags()) [[unlikely]]
        JSC::AOT::disallowEvaluation(this);

    Bun::applyDisableProtoFlag(this);
    Bun::rememberUnusedDefaultDateFormats(*this);

    m_bindgenAdditions.initialize();
    m_markdownTagStrings.initialize();

    static const LazyClassStructureInit lazyClassStructureInits[] = {
        { OBJECT_OFFSETOF(GlobalObject, m_JSDirentClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(FsStats, Abort, void)
             Bun::initJSDirentClassStructure(init);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSX509CertificateClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(X509, Abort, void)
             setupX509CertificateClassStructure(init);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSWebViewClassStructure), [](LazyClassStructure::Initializer& init) {
             Bun::setupJSWebViewClassStructure(init);
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSSignClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(NodeCrypto, Abort, void)
             setupJSSignClassStructure(init);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSVerifyClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(NodeCrypto, Abort, void)
             setupJSVerifyClassStructure(init);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSDiffieHellmanClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(NodeCrypto, Abort, void)
             Bun::setupDiffieHellmanClassStructure(init);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSDiffieHellmanGroupClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(NodeCrypto, Abort, void)
             Bun::setupDiffieHellmanGroupClassStructure(init);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSECDHClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(NodeCrypto, Abort, void)
             Bun::setupECDHClassStructure(init);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSHmacClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(NodeCrypto, Abort, void)
             setupJSHmacClassStructure(init);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSHashClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(NodeCrypto, Abort, void)
             setupJSHashClassStructure(init);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSCipherClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(NodeCrypto, Abort, void)
             setupCipherClassStructure(init);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSKeyObjectClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(X509, Abort, void)
             setupKeyObjectClassStructure(init);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSSecretKeyObjectClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(X509, Abort, void)
             setupSecretKeyObjectClassStructure(init);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSPublicKeyObjectClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(X509, Abort, void)
             setupPublicKeyObjectClassStructure(init);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSPrivateKeyObjectClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(X509, Abort, void)
             setupPrivateKeyObjectClassStructure(init);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSConnectionsListClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(HttpParser, Abort, void)
             setupConnectionsListClassStructure(init);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSV8SerializerClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(StructuredClone, Abort, void)
             Bun::setupV8SerializerClassStructure(init);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSV8DeserializerClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(StructuredClone, Abort, void)
             Bun::setupV8DeserializerClassStructure(init);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSStatsClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(FsStats, Abort, void)
             Bun::initJSStatsClassStructure(init);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSStatsBigIntClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(FsStats, Abort, void)
             Bun::initJSBigIntStatsClassStructure(init);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSStatFSClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(FsStats, Abort, void)
             Bun::initJSStatFSClassStructure(init);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSStatFSBigIntClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(FsStats, Abort, void)
             Bun::initJSBigIntStatFSClassStructure(init);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_NapiClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(NativeAddons, Abort, void)
             init.setStructure(Zig::NapiClass::createStructure(init.vm, init.global, init.global->functionPrototype()));
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSBufferClassStructure), [](LazyClassStructure::Initializer& init) {
             auto* prototype = WebCore::createBufferPrototype(init.vm, init.global);
             auto* structure = WebCore::createBufferStructure(init.vm, init.global, JSValue(prototype));
             auto* constructor = WebCore::createBufferConstructor(init.vm, init.global, prototype);
             init.setPrototype(prototype);
             init.setStructure(structure);
             init.setConstructor(constructor);
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_callSiteStructure), [](LazyClassStructure::Initializer& init) {
             auto* prototype = CallSitePrototype::create(init.vm, CallSitePrototype::createStructure(init.vm, init.global, init.global->objectPrototype()), init.global);
             auto* structure = CallSite::createStructure(init.vm, init.global, prototype);
             init.setPrototype(prototype);
             init.setStructure(structure);
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSModuleGraphClassStructure), [](LazyClassStructure::Initializer& init) {
             Bun::initJSModuleGraphClassStructure(init);
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSStringDecoderClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(StringDecoder, Abort, void)
             auto* prototype = JSStringDecoderPrototype::create(
                 init.vm, init.global, JSStringDecoderPrototype::createStructure(init.vm, init.global, init.global->objectPrototype()));
             auto* structure = JSStringDecoder::createStructure(init.vm, init.global, prototype);
             auto* constructor = JSStringDecoderConstructor::create(
                 init.vm, init.global, JSStringDecoderConstructor::createStructure(init.vm, init.global, init.global->functionPrototype()), prototype);
             init.setPrototype(prototype);
             init.setStructure(structure);
             init.setConstructor(constructor);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSDatabaseSyncClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(Sqlite, Abort, void)
             auto* prototype = Bun::JSDatabaseSyncPrototype::create(
                 init.vm, init.global, Bun::JSDatabaseSyncPrototype::createStructure(init.vm, init.global, init.global->objectPrototype()));
             auto* structure = Bun::JSDatabaseSync::createStructure(init.vm, init.global, prototype);
             auto* constructor = Bun::JSDatabaseSyncConstructor::create(
                 init.vm, init.global, Bun::JSDatabaseSyncConstructor::createStructure(init.vm, init.global, init.global->functionPrototype()), prototype);
             init.setPrototype(prototype);
             init.setStructure(structure);
             init.setConstructor(constructor);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSStatementSyncClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(Sqlite, Abort, void)
             auto* prototype = Bun::JSStatementSyncPrototype::create(
                 init.vm, init.global, Bun::JSStatementSyncPrototype::createStructure(init.vm, init.global, init.global->objectPrototype()));
             auto* structure = Bun::JSStatementSync::createStructure(init.vm, init.global, prototype);
             auto* constructor = Bun::JSStatementSyncConstructor::create(
                 init.vm, init.global, Bun::JSStatementSyncConstructor::createStructure(init.vm, init.global, init.global->functionPrototype()), prototype);
             init.setPrototype(prototype);
             init.setStructure(structure);
             init.setConstructor(constructor);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSStatementSyncIteratorClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(Sqlite, Abort, void)
             // Prototype chain: instance → iterator prototype → %IteratorPrototype%
             // so for-of / spread / Iterator helpers all work out of the box.
             auto* prototype = Bun::JSStatementSyncIteratorPrototype::create(
                 init.vm, init.global, Bun::JSStatementSyncIteratorPrototype::createStructure(init.vm, init.global, init.global->iteratorPrototype()));
             auto* structure = Bun::JSStatementSyncIterator::createStructure(init.vm, init.global, prototype);
             init.setPrototype(prototype);
             init.setStructure(structure);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSNodeSqliteSessionClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(Sqlite, Abort, void)
             auto* prototype = Bun::JSNodeSqliteSessionPrototype::create(
                 init.vm, init.global, Bun::JSNodeSqliteSessionPrototype::createStructure(init.vm, init.global, init.global->objectPrototype()));
             auto* structure = Bun::JSNodeSqliteSession::createStructure(init.vm, init.global, prototype);
             auto* constructor = Bun::JSNodeSqliteSessionConstructor::create(
                 init.vm, init.global, Bun::JSNodeSqliteSessionConstructor::createStructure(init.vm, init.global, init.global->functionPrototype()), prototype);
             init.setPrototype(prototype);
             init.setStructure(structure);
             init.setConstructor(constructor);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSNodeSqliteLimitsClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(Sqlite, Abort, void)
             // Node's DatabaseSyncLimits is a V8 ObjectTemplate: instances get a
             // per-template prototype whose own [[Prototype]] is Object.prototype.
             // Match the observable chain (limits → {} → Object.prototype).
             auto* prototype = JSC::constructEmptyObject(init.global, init.global->objectPrototype());
             auto* structure = Bun::JSNodeSqliteLimits::createStructure(init.vm, init.global, prototype);
             init.setPrototype(prototype);
             init.setStructure(structure);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSNodeSqliteTagStoreClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(Sqlite, Abort, void)
             auto* prototype = Bun::JSNodeSqliteTagStorePrototype::create(
                 init.vm, init.global, Bun::JSNodeSqliteTagStorePrototype::createStructure(init.vm, init.global, init.global->objectPrototype()));
             auto* structure = Bun::JSNodeSqliteTagStore::createStructure(init.vm, init.global, prototype);
             auto* constructor = Bun::JSNodeSqliteTagStoreConstructor::create(
                 init.vm, init.global, Bun::JSNodeSqliteTagStoreConstructor::createStructure(init.vm, init.global, init.global->functionPrototype()), prototype);
             init.setPrototype(prototype);
             init.setStructure(structure);
             init.setConstructor(constructor);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
#if !defined(BUN_DISABLE_FFI)
        { OBJECT_OFFSETOF(GlobalObject, m_JSDynamicLibraryClassStructure), [](LazyClassStructure::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(Ffi, Abort, void)
             Bun::setupJSDynamicLibraryClassStructure(init);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
#endif
        { OBJECT_OFFSETOF(GlobalObject, m_JSFFIFunctionStructure), [](LazyClassStructure::Initializer& init) {
             init.setStructure(Zig::JSFFIFunction::createStructure(init.vm, init.global, init.global->functionPrototype()));
         } },
    };

    static const LazyPropertyInit<Structure> lazyStructureInits[] = {
#if !defined(BUN_DISABLE_FFI)
        { OBJECT_OFFSETOF(GlobalObject, m_nodeFFIFunctionStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(Ffi, Abort, void)
             init.set(Bun::createNodeFFIFunctionStructure(init.vm, init.owner));
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
#endif
        { OBJECT_OFFSETOF(GlobalObject, m_JSNodeHTTPServerSocketStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(NodeHttp, Abort, void)
             init.set(Bun::createNodeHTTPServerSocketStructure(init.vm, init.owner));
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSFileStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             auto* structure = Bun::JSFile::createStructure(init.owner);
             init.set(structure);
             if (init.vm.hasCompiledCode()) [[unlikely]]
                 JSC::AOT::hostDidCreateStructure(init.owner, structure);
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSS3FileStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(S3Client, Abort, void)
             auto* structure = Bun::createJSS3FileStructure(init.vm, init.owner);
             init.set(structure);
             if (init.vm.hasCompiledCode()) [[unlikely]]
                 JSC::AOT::hostDidCreateStructure(init.owner, structure);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_S3ErrorStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(S3Client, Abort, void)
             init.set(Bun::createS3ErrorStructure(init.vm, init.owner));
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_commonJSModuleObjectStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             init.set(Bun::createCommonJSModuleStructure(static_cast<Zig::GlobalObject*>(init.owner)));
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSSocketAddressDTOStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             init.set(Bun::JSSocketAddressDTO::createStructure(init.vm, init.owner));
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSReactElementStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(Markdown, Abort, void)
             init.set(Bun::JSReactElement::createStructure(init.vm, init.owner));
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSMarkdownListItemMetaStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(Markdown, Abort, void)
             init.set(Bun::MarkdownMeta::createListItemMetaStructure(init.vm, init.owner));
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSMarkdownListMetaStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(Markdown, Abort, void)
             init.set(Bun::MarkdownMeta::createListMetaStructure(init.vm, init.owner));
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSMarkdownCellMetaStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(Markdown, Abort, void)
             init.set(Bun::MarkdownMeta::createCellMetaStructure(init.vm, init.owner));
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSMarkdownLinkMetaStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(Markdown, Abort, void)
             init.set(Bun::MarkdownMeta::createLinkMetaStructure(init.vm, init.owner));
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSSQLStatementStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(Sqlite, Abort, void)
             init.set(WebCore::createJSSQLStatementStructure(init.owner));
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSSQLDatabaseStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(Sqlite, Abort, void)
             init.set(WebCore::createJSSQLDatabaseStructure(init.owner));
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_memoryFootprintStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(BunJsc, Abort, void)
             init.set(
                 createMemoryFootprintStructure(
                     init.vm, static_cast<Zig::GlobalObject*>(init.owner)));
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_moduleNamespaceObjectStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             JSObject* moduleNamespacePrototype = JSC::constructEmptyObject(init.vm, init.owner->nullPrototypeObjectStructure());
             moduleNamespacePrototype->putDirectCustomAccessor(init.vm, init.vm.propertyNames->__esModule, CustomGetterSetter::create(init.vm, moduleNamespacePrototypeGetESModuleMarker, moduleNamespacePrototypeSetESModuleMarker), PropertyAttribute::DontEnum | PropertyAttribute::DontDelete | PropertyAttribute::CustomAccessor | 0);
             init.set(JSModuleNamespaceObject::createStructure(init.vm, init.owner, moduleNamespacePrototype));
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSBufferSubclassStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             auto scope = DECLARE_TOP_EXCEPTION_SCOPE(init.vm);
             auto* globalObject = static_cast<Zig::GlobalObject*>(init.owner);
             auto* baseStructure = globalObject->typedArrayStructureWithTypedArrayType<JSC::TypeUint8>();
             JSC::Structure* subclassStructure = JSC::InternalFunction::createSubclassStructure(globalObject, globalObject->JSBufferConstructor(), baseStructure);
             scope.assertNoExceptionExceptTermination();
             init.set(subclassStructure);
             if (init.vm.hasCompiledCode()) [[unlikely]]
                 JSC::AOT::hostDidCreateStructure(init.owner, subclassStructure);
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSResizableOrGrowableSharedBufferSubclassStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             auto scope = DECLARE_TOP_EXCEPTION_SCOPE(init.vm);
             auto* globalObject = static_cast<Zig::GlobalObject*>(init.owner);
             auto* baseStructure = globalObject->resizableOrGrowableSharedTypedArrayStructureWithTypedArrayType<JSC::TypeUint8>();
             JSC::Structure* subclassStructure = JSC::InternalFunction::createSubclassStructure(globalObject, globalObject->JSBufferConstructor(), baseStructure);
             scope.assertNoExceptionExceptTermination();
             init.set(subclassStructure);
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_utilInspectOptionsStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             init.set(Bun::createUtilInspectOptionsStructure(init.vm, init.owner));
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_jsonlParseResultStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(Jsonl, Abort, void)
             // { values, read, done, error } — 4 properties at fixed offsets for fast allocation
             Structure* structure = init.owner->structureCache().emptyObjectStructureForPrototype(init.owner, init.owner->objectPrototype(), 4);
             PropertyOffset offset;
             structure = Structure::addPropertyTransition(init.vm, structure, Identifier::fromString(init.vm, "values"_s), 0, offset);
             RELEASE_ASSERT(offset == 0);
             structure = Structure::addPropertyTransition(init.vm, structure, Identifier::fromString(init.vm, "read"_s), 0, offset);
             RELEASE_ASSERT(offset == 1);
             structure = Structure::addPropertyTransition(init.vm, structure, Identifier::fromString(init.vm, "done"_s), 0, offset);
             RELEASE_ASSERT(offset == 2);
             structure = Structure::addPropertyTransition(init.vm, structure, Identifier::fromString(init.vm, "error"_s), 0, offset);
             RELEASE_ASSERT(offset == 3);
             init.set(structure);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_pendingVirtualModuleResultStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             init.set(Bun::PendingVirtualModuleResult::createStructure(init.vm, init.owner, init.owner->objectPrototype()));
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSSocketHandlersStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             init.set(Bun::JSSocketHandlers::createStructure(init.vm, init.owner, JSC::jsNull()));
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_NapiExternalStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             init.set(Bun::NapiExternal::createStructure(init.vm, init.owner, jsNull()));
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_NapiPrototypeStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(NativeAddons, Abort, void)
             init.set(
                 Bun::NapiPrototype::createStructure(init.vm, init.owner, init.owner->objectPrototype()));
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_HandleScopeImplStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(NativeAddons, Abort, void)
             init.set(Bun::HandleScopeImpl::createStructure(init.vm, init.owner));
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_NapiTypeTagStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(NativeAddons, Abort, void)
             init.set(Bun::NapiTypeTag::createStructure(init.vm, init.owner));
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_NativePromiseContextStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             // One feature for each kind of context the cell holds (NativePromiseContext::Tag).
             runBodySharedByFeatures<Bun::Feature::Serve, Bun::Feature::HtmlRewriter, Bun::Feature::S3Client, Bun::Feature::Bundler>([&]() ALWAYS_INLINE_LAMBDA {
                 init.set(Bun::NativePromiseContext::createStructure(init.vm, init.owner));
             });
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_importMetaObjectStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             init.set(Zig::ImportMetaObject::createStructure(init.vm, init.owner));
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_importMetaBakeObjectStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             init.set(Zig::ImportMetaObject::createStructure(init.vm, init.owner, true));
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_asyncBoundFunctionStructure), [](const LazyProperty<JSGlobalObject, Structure>::Initializer& init) {
             init.set(AsyncContextFrame::createStructure(init.vm, init.owner));
         } },
    };

    static const LazyPropertyInit<JSObject> lazyObjectInits[] = {
        { OBJECT_OFFSETOF(GlobalObject, m_nodeFFILibrariesWithCallbacks), [](const LazyProperty<JSGlobalObject, JSObject>::Initializer& init) {
             init.set(JSC::JSSet::create(init.vm, init.owner->setStructure()));
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSAsymmetricKeyObjectPrototype), [](const LazyProperty<JSGlobalObject, JSObject>::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(X509, Abort, void)
             setupAsymmetricKeyObjectPrototype(init);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSDOMFileConstructor), [](const LazyProperty<JSGlobalObject, JSObject>::Initializer& init) {
             JSObject* fileConstructor = Bun::createJSDOMFileConstructor(init.vm, init.owner);
             init.set(fileConstructor);
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_cryptoObject), [](const LazyProperty<JSGlobalObject, JSObject>::Initializer& init) {
             JSC::JSGlobalObject* globalObject = init.owner;
             JSObject* crypto = JSValue::decode(CryptoObject__create(globalObject)).getObject();
             // Node defines `subtle` on Crypto.prototype with a brand check, not on
             // the instance; the getter above enforces the brand.
             JSObject* prototype = crypto->getPrototypeDirect().getObject();
             // A program compiled ahead of time counts `subtle` among what the prototype has, and may have made it immutable before this first read of `crypto`.
             AllowLazyMaterializationOfImmutableProperties allowMaterialization(init.vm);
             prototype->putDirectCustomAccessor(
                 init.vm,
                 Identifier::fromString(init.vm, "subtle"_s),
                 JSC::CustomGetterSetter::create(init.vm, getterSubtleCrypto, Bun__pretendsToBeNode ? nullptr : setterSubtleCrypto),
                 PropertyAttribute::CustomAccessor | (Bun__pretendsToBeNode ? PropertyAttribute::ReadOnly : PropertyAttribute::None));

             init.set(crypto);
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_lazyTestModuleObject), [](const LazyProperty<JSGlobalObject, JSObject>::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(Test, Abort, void)
             JSC::JSGlobalObject* globalObject = init.owner;

             JSValue result = JSValue::decode(Bun__Jest__createTestModuleObject(globalObject));
             JSObject* object = result.isEmpty() ? nullptr : result.getObject();
             if (!object) [[unlikely]] {
                 // Creation failed and left an exception pending; cache a plain
                 // object so the LazyProperty stays valid instead of crashing on
                 // an empty JSValue.
                 object = JSC::constructEmptyObject(globalObject);
             }
             init.set(object);
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_testMatcherUtilsObject), [](const LazyProperty<JSGlobalObject, JSObject>::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(Test, Abort, void)
             JSValue result = JSValue::decode(ExpectMatcherUtils_createSigleton(init.owner));
             init.set(result.toObject(init.owner));
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_lintHost), [](const LazyProperty<JSGlobalObject, JSObject>::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(Lint, Abort, void)
             init.set(Bun::createLintHost(init.vm, init.owner));
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_nodeErrorCache), [](const LazyProperty<JSGlobalObject, JSObject>::Initializer& init) {
             auto* structure = ErrorCodeCache::createStructure(
                 init.vm,
                 init.owner);

             init.set(ErrorCodeCache::create(init.vm, structure));
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_navigatorObject), [](const LazyProperty<JSGlobalObject, JSObject>::Initializer& init) {
             JSC::JSGlobalObject* globalObject = init.owner;
             unsigned accessorAttributes = PropertyAttribute::Accessor | 0;

             JSC::JSObject* obj = JSC::constructEmptyObject(globalObject, globalObject->objectPrototype(), 6);

             obj->putDirectNativeIntrinsicGetter(init.vm, globalObject, JSC::Identifier::fromString(init.vm, "userAgent"_s), functionNavigatorGetUserAgent, JSC::NoIntrinsic, accessorAttributes);
             obj->putDirectNativeIntrinsicGetter(init.vm, globalObject, JSC::Identifier::fromString(init.vm, "platform"_s), functionNavigatorGetPlatform, JSC::NoIntrinsic, accessorAttributes);
             obj->putDirectNativeIntrinsicGetter(init.vm, globalObject, JSC::Identifier::fromString(init.vm, "hardwareConcurrency"_s), functionNavigatorGetHardwareConcurrency, JSC::NoIntrinsic, accessorAttributes);
             if (Bun__pretendsToBeNode) [[unlikely]]
                 obj->putDirectNativeIntrinsicGetter(init.vm, globalObject, JSC::Identifier::fromString(init.vm, "language"_s), functionNavigatorGetLanguage, JSC::NoIntrinsic, accessorAttributes);
             obj->putDirectNativeIntrinsicGetter(init.vm, globalObject, JSC::Identifier::fromString(init.vm, "locks"_s), functionNavigatorGetLocks, JSC::NoIntrinsic, accessorAttributes);

             obj->putDirect(init.vm, init.vm.propertyNames->toStringTagSymbol,
                 jsNontrivialString(init.vm, "Navigator"_s), PropertyAttribute::DontEnum | PropertyAttribute::ReadOnly);

             init.set(obj);
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_bunObject), [](const LazyProperty<JSGlobalObject, JSObject>::Initializer& init) {
             JSObject* bunObject = Bun::createBunObject(init.vm, init.owner);
             init.set(bunObject);
             // As for `process` below: require("bun") comes to the object without the name.
             if (init.vm.hasCompiledCode()) [[unlikely]]
                 JSC::AOT::hostDidCreateGlobalMember(init.owner, JSC::Identifier::fromString(init.vm, "Bun"_s).impl(), bunObject);
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_subtleCryptoObject), [](const LazyProperty<JSGlobalObject, JSObject>::Initializer& init) {
             auto& global = *static_cast<Zig::GlobalObject*>(init.owner);
             init.set(toJSNewlyCreated(init.owner, &global, SubtleCrypto::create(global.scriptExecutionContext())).getObject());
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_performanceObject), [](const LazyProperty<JSGlobalObject, JSObject>::Initializer& init) {
             init.set(asObject(Bun::Bindgen::Generated::JSPerformance::createForRealm(init.owner)));
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_requireFunctionUnbound), [](const LazyProperty<JSGlobalObject, JSObject>::Initializer& init) {
             init.set(
                 JSFunction::create(
                     init.vm,
                     init.owner,
                     commonJSRequireCodeGenerator(init.vm),
                     init.owner->globalScope(),
                     JSFunction::createStructure(init.vm, init.owner, RequireFunctionPrototype::create(init.owner))));
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_requireResolveFunctionUnbound), [](const LazyProperty<JSGlobalObject, JSObject>::Initializer& init) {
             init.set(
                 JSFunction::create(
                     init.vm,
                     init.owner,
                     commonJSRequireResolveCodeGenerator(init.vm),
                     init.owner->globalScope(),
                     JSFunction::createStructure(init.vm, init.owner, RequireResolveFunctionPrototype::create(init.owner))));
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_processBindingBuffer), [](const LazyProperty<JSGlobalObject, JSObject>::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(ProcessBinding, Abort, void)
             init.set(
                 ProcessBindingBuffer::create(
                     init.vm,
                     ProcessBindingBuffer::createStructure(init.vm, init.owner)));
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_processBindingConstants), [](const LazyProperty<JSGlobalObject, JSObject>::Initializer& init) {
             init.set(
                 ProcessBindingConstants::create(
                     init.vm,
                     ProcessBindingConstants::createStructure(init.vm, init.owner)));
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_processBindingFs), [](const LazyProperty<JSGlobalObject, JSObject>::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(ProcessBinding, Abort, void)
             init.set(
                 ProcessBindingFs::create(
                     init.vm,
                     ProcessBindingFs::createStructure(init.vm, init.owner)));
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_processBindingHTTPParser), [](const LazyProperty<JSGlobalObject, JSObject>::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(ProcessBinding, Abort, void)
             init.set(
                 ProcessBindingHTTPParser::create(
                     init.vm,
                     ProcessBindingHTTPParser::createStructure(init.vm, init.owner)));
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_JSFFICStringConstructor), [](const LazyProperty<JSGlobalObject, JSObject>::Initializer& init) {
             init.set(Bun::JSFFICStringConstructor::create(init.vm, init.owner));
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_bunStdin), [](const LazyProperty<JSGlobalObject, JSObject>::Initializer& init) {
             init.set(JSC::JSValue::decode(BunObject__createBunStdin(init.owner)).getObject());
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_bunStderr), [](const LazyProperty<JSGlobalObject, JSObject>::Initializer& init) {
             init.set(JSC::JSValue::decode(BunObject__createBunStderr(init.owner)).getObject());
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_bunStdout), [](const LazyProperty<JSGlobalObject, JSObject>::Initializer& init) {
             init.set(JSC::JSValue::decode(BunObject__createBunStdout(init.owner)).getObject());
         } },
    };

    static const LazyPropertyInit<JSFunction> lazyFunctionInits[] = {
        { OBJECT_OFFSETOF(GlobalObject, m_errorConstructorPrepareStackTraceInternalValue), [](const LazyProperty<JSGlobalObject, JSFunction>::Initializer& init) {
             init.set(JSFunction::create(init.vm, init.owner, 2, "ErrorPrepareStackTrace"_s, jsFunctionDefaultErrorPrepareStackTrace, ImplementationVisibility::Public));
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_utilInspectStylizeNoColorFunction), [](const LazyProperty<JSGlobalObject, JSFunction>::Initializer& init) {
             init.set(JSC::JSFunction::create(init.vm, init.owner, utilInspectStylizeWithNoColorCodeGenerator(init.vm), init.owner));
         } },
#if ENABLE(WEBASSEMBLY)
        { OBJECT_OFFSETOF(GlobalObject, m_wasmStreamingConsumeStreamFunction), [](const LazyProperty<JSGlobalObject, JSFunction>::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(WebAssembly, Abort, void)
             init.set(JSC::JSFunction::create(init.vm, init.owner, wasmStreamingConsumeStreamCodeGenerator(init.vm), init.owner));
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
#endif
        { OBJECT_OFFSETOF(GlobalObject, m_nativeMicrotaskTrampoline), [](const LazyProperty<JSGlobalObject, JSFunction>::Initializer& init) {
             init.set(JSFunction::create(init.vm, init.owner, 2, ""_s, functionNativeMicrotaskTrampoline, ImplementationVisibility::Private));
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_ipcParseHandleFunction), [](const LazyProperty<JSGlobalObject, JSFunction>::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(Ipc, Abort, void)
             init.set(JSC::JSFunction::create(init.vm, init.owner, WebCore::ipcParseHandleCodeGenerator(init.vm), init.owner));
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_ipcSerializeFunction), [](const LazyProperty<JSGlobalObject, JSFunction>::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(Ipc, Abort, void)
             init.set(JSC::JSFunction::create(init.vm, init.owner, WebCore::ipcSerializeCodeGenerator(init.vm), init.owner));
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_ipcTagAdvancedBuffersFunction), [](const LazyProperty<JSGlobalObject, JSFunction>::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(Ipc, Abort, void)
             init.set(JSC::JSFunction::create(init.vm, init.owner, WebCore::ipcTagAdvancedBuffersCodeGenerator(init.vm), init.owner));
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
        { OBJECT_OFFSETOF(GlobalObject, m_ipcRestoreAdvancedBuffersFunction), [](const LazyProperty<JSGlobalObject, JSFunction>::Initializer& init) {
             BUN_BEGIN_REMOVABLE_ENTRY_POINT(Ipc, Abort, void)
             init.set(JSC::JSFunction::create(init.vm, init.owner, WebCore::ipcRestoreAdvancedBuffersCodeGenerator(init.vm), init.owner));
             BUN_END_REMOVABLE_ENTRY_POINT
         } },
    };

    Bun::addNodeModuleConstructorProperties(vm, this);
    initLazyClassStructures<lazyClassStructureInits>(this);
    initLazyProperties<Structure, lazyStructureInits>(this);
    initLazyProperties<JSObject, lazyObjectInits>(this);
    initLazyProperties<JSFunction, lazyFunctionInits>(this);

    m_lazyStackCustomGetterSetter.initLater(
        [](const Initializer<CustomGetterSetter>& init) {
            init.set(CustomGetterSetter::create(init.vm, errorInstanceLazyStackCustomGetter, errorInstanceLazyStackCustomSetter));
        });

    m_V8GlobalInternals.initLater(
        [](const JSC::LazyProperty<JSC::JSGlobalObject, v8::shim::GlobalInternals>::Initializer& init) {
            BUN_BEGIN_REMOVABLE_ENTRY_POINT(NativeAddons, Abort, void)
            init.set(
                v8::shim::GlobalInternals::create(
                    init.vm,
                    v8::shim::GlobalInternals::createStructure(init.vm, init.owner),
                    dynamicDowncast<Zig::GlobalObject>(init.owner)));
            BUN_END_REMOVABLE_ENTRY_POINT
        });

    // Change prototype from null to object for synthetic modules.

    m_vmModuleContextMap.initLater(
        [](const Initializer<JSWeakMap>& init) {
            init.set(JSWeakMap::create(init.vm, init.owner->weakMapStructure()));
        });
    m_moduleGraphFrameStructure.initLater(
        [](const Initializer<Structure>& init) {
            init.set(Bun::createModuleGraphFrameStructure(init.vm, init.owner));
        });

    m_napiTypeTags.initLater([](const JSC::LazyProperty<JSC::JSGlobalObject, JSC::JSWeakMap>::Initializer& init) {
        init.set(JSC::JSWeakMap::create(init.vm, init.owner->weakMapStructure()));
    });

    m_processObject.initLater(
        [](const JSC::LazyProperty<JSC::JSGlobalObject, Bun::Process>::Initializer& init) {
            auto* globalObject = defaultGlobalObject(init.owner);

            auto* process = Bun::Process::create(
                *globalObject, Bun::Process::createStructure(init.vm, init.owner, WebCore::JSEventEmitter::prototype(init.vm, *globalObject)));

            init.set(process);
            // The global object adds its `process` at the first read of the name. A program may come to the object without it: import process from "node:process".
            if (init.vm.hasCompiledCode()) [[unlikely]]
                JSC::AOT::hostDidCreateGlobalMember(init.owner, JSC::Identifier::fromString(init.vm, "process"_s).impl(), process);
        });

    m_streamsRuntime.initialize(this);

    m_requireMap.initLater(
        [](const JSC::LazyProperty<JSC::JSGlobalObject, JSC::JSMap>::Initializer& init) {
            auto* map = JSC::JSMap::create(init.vm, init.owner->mapStructure());
            init.set(map);
        });

    m_internalModuleRegistry.initLater(
        [](const JSC::LazyProperty<JSC::JSGlobalObject, Bun::InternalModuleRegistry>::Initializer& init) {
            init.set(
                InternalModuleRegistry::create(
                    init.vm,
                    InternalModuleRegistry::createStructure(init.vm, init.owner)));
        });

    // Initialize LazyProperties for stdin/stderr/stdout

    configureNodeVM(vm, this);

#if ENABLE(REMOTE_INSPECTOR)
    setInspectable(false);
#endif

    addBuiltinGlobals(vm);
    // hostDidCreateRealm() runs lazy property builders, which ask for the thread's default global object. The first one of a thread is recorded by its creator only after this returns.
    if (!defaultGlobalObject())
        setDefaultGlobalObject(vm, this);
    JSC::AOT::hostDidCreateRealm(this);

#if ENABLE(AOT)
    if (Zig::hasExternalSourceMap()) [[unlikely]] {
        auto* debugIDs = JSC::CustomGetterSetter::create(vm, getDebugIDs, nullptr);
        putDirectCustomAccessor(vm, JSC::Identifier::fromString(vm, "_debugIds"_s), debugIDs, PropertyAttribute::DontEnum | PropertyAttribute::CustomValue);
        putDirectCustomAccessor(vm, JSC::Identifier::fromString(vm, "_sentryDebugIds"_s), debugIDs, PropertyAttribute::DontEnum | PropertyAttribute::CustomValue);
    }
#endif

    ASSERT(classInfo());
}

void GlobalObject::didCreateDOMConstructor(JSC::JSObject* constructor)
{
    if (vm().hasCompiledCode()) [[unlikely]]
        JSC::AOT::hostDidCreateConstructor(this, constructor);
}

void GlobalObject::didCreateDOMStructure(JSC::Structure* structure)
{
    if (vm().hasCompiledCode()) [[unlikely]]
        JSC::AOT::hostDidCreateStructure(this, structure);
}

// `console.Console` or `import { Console } from 'console';`
JSC_DEFINE_CUSTOM_GETTER(getConsoleConstructor, (JSGlobalObject * globalObject, EncodedJSValue thisValue, PropertyName property))
{
    auto& vm = JSC::getVM(globalObject);
    auto console = JSValue::decode(thisValue).getObject();
    JSC::JSFunction* createConsoleConstructor = JSC::JSFunction::create(vm, globalObject, consoleObjectCreateConsoleConstructorCodeGenerator(vm), globalObject);
    JSC::MarkedArgumentBuffer args;
    args.append(console);
    JSC::CallData callData = JSC::getCallData(createConsoleConstructor);
    NakedPtr<JSC::Exception> returnedException = nullptr;
    auto result = JSC::profiledCall(globalObject, ProfilingReason::API, createConsoleConstructor, callData, console, args, returnedException);
    if (returnedException) {
        auto scope = DECLARE_THROW_SCOPE(vm);
        throwException(globalObject, scope, returnedException.get());
        return {};
    }
    // A program compiled ahead of time may have made the member immutable.
    AllowLazyMaterializationOfImmutableProperties allowMaterialization(vm);
    console->putDirect(vm, property, result, 0);
    return JSValue::encode(result);
}

// `console._stdout` is equal to `process.stdout`
JSC_DEFINE_CUSTOM_GETTER(getConsoleStdout, (JSGlobalObject * globalObject, EncodedJSValue thisValue, PropertyName property))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto console = JSValue::decode(thisValue).getObject();
    auto global = uncheckedDowncast<Zig::GlobalObject>(globalObject);

    // instead of calling the constructor builtin, go through the process.stdout getter to ensure it's only created once.
    auto stdoutValue = global->processObject()->get(globalObject, Identifier::fromString(vm, "stdout"_s));
    RETURN_IF_EXCEPTION(scope, {});

    AllowLazyMaterializationOfImmutableProperties allowMaterialization(vm);
    console->putDirect(vm, property, stdoutValue, PropertyAttribute::DontEnum | 0);
    global->processObject()->watchConsoleStreams(vm, console);
    return JSValue::encode(stdoutValue);
}

// `console._stderr` is equal to `process.stderr`
JSC_DEFINE_CUSTOM_GETTER(getConsoleStderr, (JSGlobalObject * globalObject, EncodedJSValue thisValue, PropertyName property))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto console = JSValue::decode(thisValue).getObject();
    auto global = uncheckedDowncast<Zig::GlobalObject>(globalObject);

    // instead of calling the constructor builtin, go through the process.stdout getter to ensure it's only created once.
    auto stderrValue = global->processObject()->get(globalObject, Identifier::fromString(vm, "stderr"_s));
    RETURN_IF_EXCEPTION(scope, {});

    AllowLazyMaterializationOfImmutableProperties allowMaterialization(vm);
    console->putDirect(vm, property, stderrValue, PropertyAttribute::DontEnum | 0);
    global->processObject()->watchConsoleStreams(vm, console);
    return JSValue::encode(stderrValue);
}

JSC_DEFINE_CUSTOM_SETTER(setConsoleStream, (JSGlobalObject * globalObject, EncodedJSValue thisValue, EncodedJSValue value, PropertyName property))
{
    auto& vm = JSC::getVM(globalObject);
    auto* console = JSValue::decode(thisValue).getObject();
    if (!console)
        return false;
    console->putDirect(vm, property, JSValue::decode(value), PropertyAttribute::DontEnum | 0);
    uncheckedDowncast<Zig::GlobalObject>(globalObject)->processObject()->watchConsoleStreams(vm, console);
    return true;
}

// The CommonJS `require()` machinery (`@requireESM`, `@loadEsmIntoCjs`,
// `@internalRequire`) is only ever reached from inside CommonJS modules. A
// process whose entry point is ESM (the common case for short scripts) never
// touches it, so parsing/compiling these builtins during global object setup is
// pure startup overhead. Register lazy custom-value getters instead: the first
// `@`-reference from builtin code materializes the function and replaces the
// accessor with the plain builtin function for subsequent fast access.
//
// Note: these private names are only consumed via `op_get_from_scope` from
// builtin JS (`$requireESM`, `$loadEsmIntoCjs`, `$internalRequire`), never via
// `getDirect`, so a custom accessor is a transparent substitute. (`@create*ReadableStream`
// next to these *do* have `getDirect` callers and must stay eager.)
#define BUN_DEFINE_LAZY_GLOBAL_BUILTIN_GETTER(getterName, codeGenerator, attributes)                                           \
    JSC_DEFINE_CUSTOM_GETTER(getterName, (JSGlobalObject * lexicalGlobalObject, EncodedJSValue, PropertyName name))            \
    {                                                                                                                          \
        auto& vm = JSC::getVM(lexicalGlobalObject);                                                                            \
        auto* globalObject = uncheckedDowncast<Zig::GlobalObject>(lexicalGlobalObject);                                        \
        JSC::JSFunction* fn = globalObject->putDirectBuiltinFunction(vm, globalObject, name, codeGenerator(vm), (attributes)); \
        return JSValue::encode(fn);                                                                                            \
    }
BUN_DEFINE_LAZY_GLOBAL_BUILTIN_GETTER(getRequireESMBuiltin, commonJSRequireESMCodeGenerator, PropertyAttribute::Builtin | PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly)
BUN_DEFINE_LAZY_GLOBAL_BUILTIN_GETTER(getLoadEsmIntoCjsBuiltin, commonJSLoadEsmIntoCjsCodeGenerator, PropertyAttribute::Builtin | PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly)
BUN_DEFINE_LAZY_GLOBAL_BUILTIN_GETTER(getInternalRequireBuiltin, commonJSInternalRequireCodeGenerator, PropertyAttribute::Builtin | PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly)
#undef BUN_DEFINE_LAZY_GLOBAL_BUILTIN_GETTER

JSC_DEFINE_HOST_FUNCTION(jsFunctionToClass, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    // Mimick the behavior of class Foo {} for a regular JSFunction.
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto target = callFrame->argument(0).toObject(globalObject);
    RETURN_IF_EXCEPTION(scope, encodedJSValue());
    auto name = callFrame->argument(1);
    JSObject* base = callFrame->argument(2).getObject();
    JSObject* prototypeBase = nullptr;

    if (!base) {
        base = globalObject->functionPrototype();
    } else {
        auto proto = base->getIfPropertyExists(globalObject, vm.propertyNames->prototype);
        RETURN_IF_EXCEPTION(scope, encodedJSValue());
        if (proto) {
            if (auto protoObject = proto.getObject()) {
                prototypeBase = protoObject;
            }
        } else {
            JSC::throwTypeError(globalObject, scope, "Base class must have a prototype property"_s);
            return encodedJSValue();
        }
    }

    JSObject* prototype = prototypeBase ? JSC::constructEmptyObject(globalObject, prototypeBase) : JSC::constructEmptyObject(globalObject);
    RETURN_IF_EXCEPTION(scope, encodedJSValue());

    prototype->didBecomePrototype(vm);
    prototype->putDirect(vm, vm.propertyNames->constructor, target, PropertyAttribute::DontEnum | 0);

#if ENABLE(AOT)
    if (target->vm().hasCompiledCode() && JSC::AOT::CompiledCallee::isCompiledCallee(target)) {
        target->methodTable()->setPrototype(target, globalObject, base, true);
        RETURN_IF_EXCEPTION(scope, {});
        JSC::AOT::CompiledCallee::setPrototypeProperty(vm, target, prototype, PropertyAttribute::DontEnum | 0);
        // The first read of name replaces what the putDirect below stores (JSFunction::reifyName): by the function's own name, with these attributes.
        String ownName = JSC::AOT::CompiledCallee::name(target);
        JSC::AOT::CompiledCallee::setNameProperty(globalObject, target, jsString(vm, ownName), PropertyAttribute::ReadOnly | PropertyAttribute::DontEnum);
        RETURN_IF_EXCEPTION(scope, {});
        return JSValue::encode(jsUndefined());
    }
#endif
    target->setPrototypeDirect(vm, base);
    target->putDirect(vm, vm.propertyNames->prototype, prototype, PropertyAttribute::DontEnum | 0);
    target->putDirect(vm, vm.propertyNames->name, name, PropertyAttribute::DontEnum | 0);

    return JSValue::encode(jsUndefined());
}

enum class JSClassID : int32_t {
#include "JSClasses+enum.h"
};

JSC_DEFINE_HOST_FUNCTION(jsFunctionInherits, (JSGlobalObject*, CallFrame* callFrame))
{
    JSValue value = callFrame->argument(1);
    switch (static_cast<JSClassID>(callFrame->uncheckedArgument(0).asInt32())) {
    case JSClassID::Blob:
        return JSValue::encode(jsBoolean(value.inherits<Bun::Bindgen::Generated::JSBlob>()));
    case JSClassID::ReadableStream:
        return JSValue::encode(jsBoolean(value.inherits<JSReadableStream>()));
    case JSClassID::WritableStream:
        return JSValue::encode(jsBoolean(value.inherits<JSWritableStream>()));
    case JSClassID::TransformStream:
        return JSValue::encode(jsBoolean(value.inherits<JSTransformStream>()));
    case JSClassID::ArrayBuffer:
        return JSValue::encode(jsBoolean(value.inherits<JSArrayBuffer>()));
    case JSClassID::TextDecoder:
        return JSValue::encode(jsBoolean(value.inherits<Bun::Bindgen::Generated::JSTextDecoder>()));
    case JSClassID::AbortController:
        return JSValue::encode(jsBoolean(value.inherits<Bun::Bindgen::Generated::JSAbortController>()));
    case JSClassID::AbortSignal:
        return JSValue::encode(jsBoolean(value.inherits<Bun::Bindgen::Generated::JSAbortSignal>()));
    case JSClassID::Event:
        return JSValue::encode(jsBoolean(value.inherits<Bun::Bindgen::Generated::JSEvent>()));
    case JSClassID::URL:
        return JSValue::encode(jsBoolean(value.inherits<Bun::Bindgen::Generated::JSURL>()));
    }
    RELEASE_ASSERT_NOT_REACHED();
}

JSC::JSFunction* GlobalObject::utilInspectFunction()
{
    if (auto* inspect = m_utilInspectFunction.get())
        return inspect;

    auto& vm = this->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue inspectValue = BUN_REQUIRE_INTERNAL_MODULE(this, InternalUtilInspect, "Startup", "inspect"_s);
    RETURN_IF_EXCEPTION(scope, nullptr);
    auto* inspect = dynamicDowncast<JSFunction>(inspectValue);
    if (!inspect) [[unlikely]] {
        throwTypeError(this, scope, "util.inspect is not a function"_s);
        return nullptr;
    }
    m_utilInspectFunction.set(vm, this, inspect);
    return inspect;
}

JSC::JSFunction* GlobalObject::utilInspectStylizeColorFunction()
{
    if (auto* stylize = m_utilInspectStylizeColorFunction.get())
        return stylize;

    auto& vm = this->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSFunction* inspect = utilInspectFunction();
    RETURN_IF_EXCEPTION(scope, nullptr);

    JSC::MarkedArgumentBuffer args;
    args.append(inspect);
    JSFunction* getStylize = JSFunction::create(vm, this, utilInspectGetStylizeWithColorCodeGenerator(vm), this);
    JSValue result = JSC::profiledCall(this, ProfilingReason::API, getStylize, JSC::getCallData(getStylize), jsNull(), args);
    RETURN_IF_EXCEPTION(scope, nullptr);
    auto* stylize = uncheckedDowncast<JSFunction>(result);
    m_utilInspectStylizeColorFunction.set(vm, this, stylize);
    return stylize;
}

JSC::JSObject* GlobalObject::lazyRequireCacheObject()
{
    if (JSObject* cache = m_lazyRequireCacheObject.get())
        return cache;

    auto& vm = this->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue result = Bun::createRequireCacheObject(this, requireMap());
    RETURN_IF_EXCEPTION(scope, nullptr);
    JSObject* cache = asObject(result);
    m_lazyRequireCacheObject.set(vm, this, cache);
    return cache;
}

JSC::JSObject* GlobalObject::processEnvObject()
{
    if (JSObject* env = m_processEnvObject.get())
        return env;

    auto& vm = this->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* env = Bun::createEnvironmentVariablesMap(this);
    RETURN_IF_EXCEPTION(scope, nullptr);
    // The Windows builtin can run user code that reads process.env and builds it first.
    if (JSObject* existing = m_processEnvObject.get())
        return existing;
    m_processEnvObject.set(vm, this, env);
    return env;
}

JSC::GCClient::IsoSubspace* GlobalObject::subspaceForImpl(JSC::VM& vm)
{
    return WebCore::subspaceForImpl<GlobalObject, WebCore::UseCustomHeapCellType::Yes>(vm, BUN_SUBSPACE_SLOTS(m_clientSubspaceForWorkerGlobalScope, m_subspaceForWorkerGlobalScope));
}

JSValue GlobalObject_getGlobalThis(VM& vm, JSObject* globalObject)
{
    return uncheckedDowncast<Zig::GlobalObject>(globalObject)->globalThis();
}

// `@natives`. Builtins in src/js read Blob, URL, ... (nativeGlobals in src/codegen/replacements.ts) from here, since user code can patch globalThis.
class NativeGlobals final : public JSC::JSNonFinalObject {
public:
    using Base = JSC::JSNonFinalObject;
    static constexpr unsigned StructureFlags = Base::StructureFlags | JSC::OverridesGetOwnPropertySlot | JSC::GetOwnPropertySlotIsImpureForPropertyAbsence;

    DECLARE_INFO;

    template<typename CellType, JSC::SubspaceAccess>
    static JSC::GCClient::IsoSubspace* subspaceFor(JSC::VM& vm)
    {
        STATIC_ASSERT_ISO_SUBSPACE_SHARABLE(NativeGlobals, Base);
        return &vm.plainObjectSpace();
    }

    static NativeGlobals* create(JSC::VM& vm, JSC::JSGlobalObject* globalObject)
    {
        auto* structure = JSC::Structure::create(vm, globalObject, jsNull(), JSC::TypeInfo(JSC::ObjectType, StructureFlags), info());
        auto* object = new (NotNull, JSC::allocateCell<NativeGlobals>(vm)) NativeGlobals(vm, structure);
        object->finishCreation(vm);
        // Otherwise each lazy putDirect makes a new Structure, per global object, and deopts code compiled against the last one.
        object->convertToDictionary(vm);
        return object;
    }

    static bool getOwnPropertySlot(JSC::JSObject*, JSC::JSGlobalObject*, JSC::PropertyName, JSC::PropertySlot&);

private:
    NativeGlobals(JSC::VM& vm, JSC::Structure* structure)
        : Base(vm, structure)
    {
    }
};

// Private native functions, all `DontDelete | ReadOnly`.
struct PrivateFunction {
    WebCore::BunBuiltinNames::Name name;
    uint8_t length;
    JSC::EncodedJSValue(JSC_HOST_CALL_ATTRIBUTES* function)(JSC::JSGlobalObject*, JSC::CallFrame*);
};
static constexpr PrivateFunction privateFunctionsWithoutName[] = {
    { WebCore::BunBuiltinNames::Name::k_makeGetterTypeError, 2, makeGetterTypeErrorForBuiltins },
    { WebCore::BunBuiltinNames::Name::k_makeDOMException, 2, makeDOMExceptionForBuiltins },
    { WebCore::BunBuiltinNames::Name::k_peekPromiseStatus, 1, jsBunPeekPromiseStatus },
    { WebCore::BunBuiltinNames::Name::k_peekPromiseSettledValue, 1, jsBunPeekPromiseSettledValue },
    { WebCore::BunBuiltinNames::Name::k_pokePromiseAsHandled, 1, jsBunPokePromiseAsHandled },
    { WebCore::BunBuiltinNames::Name::k_webStreamClosedPromise, 1, jsWebStreamClosedPromise },
    { WebCore::BunBuiltinNames::Name::k_webStreamControllerError, 2, jsWebStreamControllerError },
    { WebCore::BunBuiltinNames::Name::k_esmNamespaceForCjs, 2, functionEsmNamespaceForCjs },
    { WebCore::BunBuiltinNames::Name::k_esmRegistryDelete, 2, functionEsmRegistryDelete },
    { WebCore::BunBuiltinNames::Name::k_esmRegistryEvaluatedKeys, 1, functionEsmRegistryEvaluatedKeys },
    { WebCore::BunBuiltinNames::Name::k_esmRegistryHasEvaluated, 2, functionEsmRegistryHasEvaluated },
    { WebCore::BunBuiltinNames::Name::k_requireCacheWillSet, 3, functionRequireCacheWillSet },
    { WebCore::BunBuiltinNames::Name::k_isHiddenFromRequireCache, 1, functionIsHiddenFromRequireCache },
    { WebCore::BunBuiltinNames::Name::k_requireCacheDidDelete, 2, functionRequireCacheDidDelete },
    { WebCore::BunBuiltinNames::Name::k_requireCacheCompiledEntry, 2, functionRequireCacheCompiledEntry },
    { WebCore::BunBuiltinNames::Name::k_esmLoadSync, 2, functionEsmLoadSync },
    { WebCore::BunBuiltinNames::Name::k_makeErrorWithCode, 2, jsFunctionMakeErrorWithCode },
    { WebCore::BunBuiltinNames::Name::k_toClass, 1, jsFunctionToClass },
    { WebCore::BunBuiltinNames::Name::k_inherits, 1, jsFunctionInherits },
    { WebCore::BunBuiltinNames::Name::k_makeAbortError, 1, jsFunctionMakeAbortError },
};

// putDirectNativeFunction names these "anonymous". A stack taken while a module loads has the frame of requireCommonJS or requireNativeModule.
static constexpr PrivateFunction anonymousPrivateFunctions[] = {
    { WebCore::BunBuiltinNames::Name::k_createUninitializedArrayBuffer, 1, functionCreateUninitializedArrayBuffer },
    { WebCore::BunBuiltinNames::Name::k_resolveSync, 1, functionImportMeta__resolveSyncPrivate },
    { WebCore::BunBuiltinNames::Name::k_createInternalModuleById, 1, InternalModuleRegistry::jsCreateInternalModuleById },
    { WebCore::BunBuiltinNames::Name::k_requireCommonJS, 5, Bun::jsFunctionRequireCommonJS },
    { WebCore::BunBuiltinNames::Name::k_requireNativeModule, 1, Bun::jsFunctionRequireNativeModule },
    { WebCore::BunBuiltinNames::Name::k_createCommonJSModule, 2, Bun::jsFunctionCreateCommonJSModule },
    { WebCore::BunBuiltinNames::Name::k_evaluateCommonJSModule, 2, Bun::jsFunctionEvaluateCommonJSModule },
    { WebCore::BunBuiltinNames::Name::k_evictIsolationSourceProviderCache, 1, jsFunctionEvictIsolationSourceProviderCache },
};

static JSC::EncodedJSValue materializePrivateGlobal(JSC::JSGlobalObject* globalObject, JSC::PropertyName name, JSC::JSValue value)
{
    auto& vm = JSC::getVM(globalObject);
    AllowLazyMaterializationOfImmutableProperties allowMaterialization(vm);
    globalObject->putDirect(vm, name, value, PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly);
    return JSValue::encode(value);
}

JSC_DEFINE_CUSTOM_GETTER(getPrivateFunction, (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue, JSC::PropertyName name))
{
    auto& vm = JSC::getVM(globalObject);
    auto& builtinNames = WebCore::builtinNames(vm);
    for (auto& entry : privateFunctionsWithoutName) {
        if (builtinNames.privateName(entry.name).impl() == name.uid())
            return materializePrivateGlobal(globalObject, name, JSFunction::create(vm, globalObject, entry.length, String(), entry.function, ImplementationVisibility::Public));
    }
    for (auto& entry : anonymousPrivateFunctions) {
        if (builtinNames.privateName(entry.name).impl() == name.uid())
            return materializePrivateGlobal(globalObject, name, JSFunction::create(vm, globalObject, entry.length, vm.propertyNames->anonymous.string(), entry.function, ImplementationVisibility::Public));
    }
    RELEASE_ASSERT_NOT_REACHED();
}

JSC_DEFINE_CUSTOM_GETTER(getPrivateArrayBuffer, (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue, JSC::PropertyName name))
{
    return materializePrivateGlobal(globalObject, name, globalObject->arrayBufferConstructor());
}

JSC_DEFINE_CUSTOM_GETTER(getPrivateBuffer, (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue, JSC::PropertyName name))
{
    return materializePrivateGlobal(globalObject, name, uncheckedDowncast<Zig::GlobalObject>(globalObject)->JSBufferConstructor());
}

JSC_DEFINE_CUSTOM_GETTER(getPrivateRequireMap, (JSC::JSGlobalObject * globalObject, JSC::EncodedJSValue, JSC::PropertyName name))
{
    return materializePrivateGlobal(globalObject, name, uncheckedDowncast<Zig::GlobalObject>(globalObject)->requireMap());
}

void GlobalObject::addBuiltinGlobals(JSC::VM& vm)
{
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    m_builtinInternalFunctions->initialize(*this);

    auto clientData = WebCore::clientData(vm);
    auto& builtinNames = WebCore::builtinNames(vm);

    // ----- Private/Static Properties -----

    // Compiled code reads these by name, and few programs read any. So each gets its value at the first read, from an accessor below, which
    // such a read finds first. The variable stays, because the variables decide in which order the names of the global object are listed.
    bool isInterpreterRemoved = JSC::isFeatureRemoved(JSC::RemovableFeature::Interpreter);
    Vector<GlobalPropertyInfo, 32> staticGlobals;
    staticGlobals.append(GlobalPropertyInfo { builtinNames.lazyPrivateName(),
        JSC::JSFunction::create(vm, this, 0, "@lazy"_s, JS2Native::jsDollarLazy, ImplementationVisibility::Public),
        PropertyAttribute::ReadOnly | PropertyAttribute::DontEnum | PropertyAttribute::DontDelete | 0 });
    for (auto& entry : privateFunctionsWithoutName)
        staticGlobals.append(GlobalPropertyInfo(builtinNames.privateName(entry.name), isInterpreterRemoved ? jsUndefined() : JSFunction::create(vm, this, entry.length, String(), entry.function, ImplementationVisibility::Public), PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly));
    staticGlobals.append(GlobalPropertyInfo(vm.propertyNames->builtinNames().ArrayBufferPrivateName(), isInterpreterRemoved ? jsUndefined() : arrayBufferConstructor(), PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly));
    staticGlobals.append(GlobalPropertyInfo(builtinNames.internalModuleRegistryPrivateName(), this->internalModuleRegistry(), PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly));
    staticGlobals.append(GlobalPropertyInfo(builtinNames.processBindingConstantsPrivateName(), this->processBindingConstants(), PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly));
    staticGlobals.append(GlobalPropertyInfo(builtinNames.requireMapPrivateName(), isInterpreterRemoved ? jsUndefined() : this->requireMap(), PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly | 0));
    staticGlobals.append(GlobalPropertyInfo(builtinNames.nativesPrivateName(), NativeGlobals::create(vm, this), PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly));
    addStaticGlobals(staticGlobals.mutableSpan());

    // TODO: most/all of these private properties can be made as static globals.
    // i've noticed doing it as is will work somewhat but getDirect() wont be able to find them

    putDirectBuiltinFunction(vm, this, builtinNames.createFIFOPrivateName(), fifoCreateFIFOCodeGenerator(vm), PropertyAttribute::Builtin | PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly);
    // These three are CommonJS-only and never reached on an ESM startup path; install
    // lazy getters so their source isn't parsed during global object construction.
    // (See getRequireESMBuiltin / getLoadEsmIntoCjsBuiltin / getInternalRequireBuiltin above.)
    putDirectCustomAccessor(vm, builtinNames.requireESMPrivateName(), JSC::CustomGetterSetter::create(vm, getRequireESMBuiltin, nullptr), PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly | PropertyAttribute::CustomValue);
    putDirectCustomAccessor(vm, builtinNames.loadEsmIntoCjsPrivateName(), JSC::CustomGetterSetter::create(vm, getLoadEsmIntoCjsBuiltin, nullptr), PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly | PropertyAttribute::CustomValue);
    putDirectCustomAccessor(vm, builtinNames.internalRequirePrivateName(), JSC::CustomGetterSetter::create(vm, getInternalRequireBuiltin, nullptr), PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly | PropertyAttribute::CustomValue);

    putDirectBuiltinFunction(vm, this, builtinNames.overridableRequirePrivateName(), commonJSOverridableRequireCodeGenerator(vm), 0);

    if (isInterpreterRemoved) {
        constexpr unsigned attributes = PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly | PropertyAttribute::CustomValue;
        auto* functionGetter = JSC::CustomGetterSetter::create(vm, getPrivateFunction, nullptr);
        for (auto& entry : privateFunctionsWithoutName)
            putDirectCustomAccessor(vm, builtinNames.privateName(entry.name), functionGetter, attributes);
        for (auto& entry : anonymousPrivateFunctions)
            putDirectCustomAccessor(vm, builtinNames.privateName(entry.name), functionGetter, attributes);
        putDirectCustomAccessor(vm, vm.propertyNames->builtinNames().ArrayBufferPrivateName(), JSC::CustomGetterSetter::create(vm, getPrivateArrayBuffer, nullptr), attributes);
        putDirectCustomAccessor(vm, builtinNames.requireMapPrivateName(), JSC::CustomGetterSetter::create(vm, getPrivateRequireMap, nullptr), attributes);
    } else {
        for (auto& entry : anonymousPrivateFunctions)
            putDirectNativeFunction(vm, this, builtinNames.privateName(entry.name), entry.length, entry.function, ImplementationVisibility::Public, NoIntrinsic, PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly);
    }

    putDirectCustomAccessor(vm, static_cast<JSVMClientData*>(vm.clientData)->builtinNames().BufferPrivateName(), JSC::CustomGetterSetter::create(vm, getPrivateBuffer, nullptr), PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly | PropertyAttribute::CustomValue);
    putDirectCustomAccessor(vm, builtinNames.TransformStreamPrivateName(), CustomGetterSetter::create(vm, TransformStream_getter, nullptr), attributesForStructure(static_cast<unsigned>(PropertyAttribute::DontEnum)) | PropertyAttribute::CustomValue);
    putDirectCustomAccessor(vm, builtinNames.TransformStreamDefaultControllerPrivateName(), CustomGetterSetter::create(vm, TransformStreamDefaultController_getter, nullptr), attributesForStructure(static_cast<unsigned>(PropertyAttribute::DontEnum)) | PropertyAttribute::CustomValue);
    putDirectCustomAccessor(vm, builtinNames.ReadableByteStreamControllerPrivateName(), CustomGetterSetter::create(vm, ReadableByteStreamController_getter, nullptr), attributesForStructure(PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly) | PropertyAttribute::CustomValue);
    putDirectCustomAccessor(vm, builtinNames.ReadableStreamPrivateName(), CustomGetterSetter::create(vm, ReadableStream_getter, nullptr), attributesForStructure(PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly) | PropertyAttribute::CustomValue);
    putDirectCustomAccessor(vm, builtinNames.ReadableStreamBYOBReaderPrivateName(), CustomGetterSetter::create(vm, ReadableStreamBYOBReader_getter, nullptr), attributesForStructure(PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly) | PropertyAttribute::CustomValue);
    putDirectCustomAccessor(vm, builtinNames.ReadableStreamBYOBRequestPrivateName(), CustomGetterSetter::create(vm, ReadableStreamBYOBRequest_getter, nullptr), attributesForStructure(PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly) | PropertyAttribute::CustomValue);
    putDirectCustomAccessor(vm, builtinNames.ReadableStreamDefaultControllerPrivateName(), CustomGetterSetter::create(vm, ReadableStreamDefaultController_getter, nullptr), attributesForStructure(PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly) | PropertyAttribute::CustomValue);
    putDirectCustomAccessor(vm, builtinNames.ReadableStreamDefaultReaderPrivateName(), CustomGetterSetter::create(vm, ReadableStreamDefaultReader_getter, nullptr), attributesForStructure(PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly) | PropertyAttribute::CustomValue);
    putDirectCustomAccessor(vm, builtinNames.WritableStreamPrivateName(), CustomGetterSetter::create(vm, WritableStream_getter, nullptr), attributesForStructure(PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly) | PropertyAttribute::CustomValue);
    putDirectCustomAccessor(vm, builtinNames.WritableStreamDefaultControllerPrivateName(), CustomGetterSetter::create(vm, WritableStreamDefaultController_getter, nullptr), attributesForStructure(PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly) | PropertyAttribute::CustomValue);
    putDirectCustomAccessor(vm, builtinNames.WritableStreamDefaultWriterPrivateName(), CustomGetterSetter::create(vm, WritableStreamDefaultWriter_getter, nullptr), attributesForStructure(PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly) | PropertyAttribute::CustomValue);
    putDirectCustomAccessor(vm, builtinNames.AbortSignalPrivateName(), CustomGetterSetter::create(vm, AbortSignal_getter, nullptr), PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly | PropertyAttribute::CustomValue);

    // ----- Public Properties -----

    // a direct accessor (uses js functions for get and set) cannot be on the lookup table. i think.
    putDirectAccessor(
        this,
        builtinNames.selfPublicName(),
        JSC::GetterSetter::create(
            vm,
            this,
            JSFunction::create(vm, this, 0, "get"_s, functionGetSelf, ImplementationVisibility::Public),
            JSFunction::create(vm, this, 0, "set"_s, functionSetSelf, ImplementationVisibility::Public)),
        PropertyAttribute::Accessor | 0);

    // TODO: this should be usable on the lookup table. it crashed las time i tried it
    putDirectCustomAccessor(vm, JSC::Identifier::fromString(vm, "onmessage"_s), JSC::CustomGetterSetter::create(vm, globalOnMessage, setGlobalOnMessage), 0);
    putDirectCustomAccessor(vm, JSC::Identifier::fromString(vm, "onerror"_s), JSC::CustomGetterSetter::create(vm, globalOnError, setGlobalOnError), 0);

    // ----- Extensions to Built-in objects -----

    JSC::JSObject* errorConstructor = this->errorConstructor();
    errorConstructor->putDirectNativeFunction(vm, this, JSC::Identifier::fromString(vm, "captureStackTrace"_s), 2, errorConstructorFuncCaptureStackTrace, ImplementationVisibility::Public, JSC::NoIntrinsic, PropertyAttribute::DontEnum | 0);
    errorConstructor->putDirectNativeFunction(vm, this, JSC::Identifier::fromString(vm, "appendStackTrace"_s), 2, errorConstructorFuncAppendStackTrace, ImplementationVisibility::Private, JSC::NoIntrinsic, PropertyAttribute::DontEnum | 0);
    errorConstructor->putDirectCustomAccessor(vm, JSC::Identifier::fromString(vm, "prepareStackTrace"_s), JSC::CustomGetterSetter::create(vm, errorConstructorPrepareStackTraceGetter, errorConstructorPrepareStackTraceSetter), PropertyAttribute::DontEnum | PropertyAttribute::CustomValue);

    JSC::JSObject* consoleObject = this->get(this, JSC::Identifier::fromString(vm, "console"_s)).getObject();
    scope.assertNoExceptionExceptTermination();
    RETURN_IF_EXCEPTION(scope, );
    consoleObject->putDirectBuiltinFunction(vm, this, vm.propertyNames->asyncIteratorSymbol, consoleObjectAsyncIteratorCodeGenerator(vm), PropertyAttribute::Builtin | 0);
    consoleObject->putDirectBuiltinFunction(vm, this, clientData->builtinNames().writePublicName(), consoleObjectWriteCodeGenerator(vm), PropertyAttribute::Builtin | 0);
    consoleObject->putDirectCustomAccessor(vm, Identifier::fromString(vm, "Console"_s), CustomGetterSetter::create(vm, getConsoleConstructor, nullptr), PropertyAttribute::CustomValue | 0);
    consoleObject->putDirectCustomAccessor(vm, Identifier::fromString(vm, "_stdout"_s), CustomGetterSetter::create(vm, getConsoleStdout, setConsoleStream), PropertyAttribute::DontEnum | PropertyAttribute::CustomValue | 0);
    consoleObject->putDirectCustomAccessor(vm, Identifier::fromString(vm, "_stderr"_s), CustomGetterSetter::create(vm, getConsoleStderr, setConsoleStream), PropertyAttribute::DontEnum | PropertyAttribute::CustomValue | 0);
    if (Bun__pretendsToBeNode) {
        Bun::installNodeConsoleMethods(this, consoleObject);
        RETURN_IF_EXCEPTION(scope, );
    }
    // A test's console in Jest and Vitest has none. Where there is one, React's development build reads into the props of what it renders.
    if (isBunTest) {
        consoleObject->deleteProperty(this, Identifier::fromString(vm, "timeStamp"_s));
        RETURN_IF_EXCEPTION(scope, );
    }
}

// ===================== start conditional builtin globals =====================
// These functions register globals based on runtime conditions (e.g. CLI flags,
// environment variables, etc.). See `add_conditional_globals()` in
// src/runtime/cli/run_command.rs for where these are called.

/// `globalThis.gc()` is an alias for `Bun.gc(true)`
/// Note that `vm` is a `VirtualMachine*`
extern "C" size_t Bun__gc(void* vm, bool sync);
JSC_DEFINE_HOST_FUNCTION(functionJsGc,
    (JSC::JSGlobalObject * global, JSC::CallFrame* callFrame))
{
    Zig::GlobalObject* globalObject = defaultGlobalObject(global);
    auto& vm = JSC::getVM(global);
    auto scope = DECLARE_THROW_SCOPE(vm);

    // As in V8, an argument that is not an object of options asks for a minor collection.
    JSValue options = callFrame->argument(0);
    bool isMinor = callFrame->argumentCount() && !options.isObject();
    bool isAsync = false;
    if (options.isObject()) {
        auto option = [&](const Identifier& name) -> String {
            JSValue value = options.get(global, name);
            RETURN_IF_EXCEPTION(scope, {});
            return value.isString() ? value.toWTFString(global) : String();
        };
        String type = option(vm.propertyNames->type);
        RETURN_IF_EXCEPTION(scope, {});
        String execution = option(Identifier::fromString(vm, "execution"_s));
        RETURN_IF_EXCEPTION(scope, {});
        String flavor = option(Identifier::fromString(vm, "flavor"_s));
        RETURN_IF_EXCEPTION(scope, {});
        isAsync = execution == "async"_s;
        bool hasOptions = type == "minor"_s || type == "major"_s || type == "major-snapshot"_s || isAsync || execution == "sync"_s || flavor == "regular"_s || flavor == "last-resort"_s;
        isMinor = type == "minor"_s || !hasOptions;
    }

    void* bunVM = globalObject->bunVM();
    auto collect = [&vm, bunVM, isMinor] {
        if (isMinor) {
            SetForScope forced(WebCore::clientData(vm)->forcedCollection, CollectionScope::Eden);
            vm.heap.collectSync(CollectionScope::Eden);
        } else
            Bun__gc(bunVM, true);
    };
    if (!isAsync) {
        collect();
        return JSValue::encode(jsUndefined());
    }
    auto* promise = JSPromise::create(vm, global->promiseStructure());
    globalObject->scriptExecutionContext()->postTask([collect, promise = JSC::Strong<JSPromise>(vm, promise)](ScriptExecutionContext& context) {
        collect();
        promise.get()->fulfill(context.globalObject()->vm(), jsUndefined());
    });
    return JSValue::encode(promise);
}

extern "C" [[ZIG_EXPORT(nothrow)]] void JSC__JSGlobalObject__addGc(JSC::JSGlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    globalObject->putDirectNativeFunction(vm, globalObject, JSC::Identifier::fromString(vm, "gc"_s), 0, functionJsGc, ImplementationVisibility::Public, JSC::NoIntrinsic, PropertyAttribute::DontEnum | 0);
}

extern "C" [[ZIG_EXPORT(nothrow)]] double JSC__JSGlobalObject__jsDateNow(JSC::JSGlobalObject* globalObject)
{
    return globalObject->jsDateNow();
}

// ====================== end conditional builtin globals ======================

void GlobalObject::dropAsyncContextAtEventLoop()
{
    auto& vm = this->vm();
    if (!vm.entryScope)
        m_asyncContextData.get()->putInternalField(vm, 0, m_moduleGraphs ? Bun::moduleGraphAsyncContextAtEventLoop(this) : jsUndefined());
}

extern "C" void Bun__leaveCallbackAsyncContext(GlobalObject* globalObject)
{
    globalObject->dropAsyncContextAtEventLoop();
}

uint8_t GlobalObject::drainMicrotasks()
{
    auto& vm = this->vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);

    // A stopped VM has no checkpoint to run: whether or not its termination is still pending here (the
    // landing frame may already have taken it), nothing queued may execute any more.
    if (WebCore::clientData(vm)->isStoppingOrStopped(vm)) [[unlikely]] {
        Bun__VM__takeTerminationOutsideScript(this);
        return 1;
    }

    if (auto* exception = scope.exception()) [[unlikely]] {
        if (vm.isTerminationException(exception)) [[unlikely]] {
            Bun__VM__takeTerminationOutsideScript(this);
            return 1;
        }

#if ASSERT_ENABLED
        (void)scope.tryClearException();
        // We should not have an exception here.
        // But it's an easy mistake to make.
        // Let's log it so that we can debug this.
        Bun__reportError(this, JSValue::encode(exception));

        // And re-throw it to preserve the production behavior.
        auto throwScope = DECLARE_THROW_SCOPE(vm);
        throwScope.throwException(this, exception);
        throwScope.release();
#endif
    }
    scope.assertNoExceptionExceptTermination();

    // A checkpoint with no script on the stack ends an event loop callback: an
    // AsyncLocalStorage frame it installed with enterWith() must not leak into
    // the next one (everything queued runs under the frame it captured).
    dropAsyncContextAtEventLoop();
    if (!vm.entryScope)
        Bun::forgetAsyncContextOfLoadedFile();

    // The result of the checkpoint when an exception ends it.
    auto endedByException = [&]() -> std::optional<uint8_t> {
        auto* exception = scope.exception();
        if (!exception)
            return std::nullopt;
        if (vm.isTerminationException(exception)) {
            Bun__VM__takeTerminationOutsideScript(this);
            return 1;
        }
        (void)scope.tryClearException();
        this->reportUncaughtExceptionAtEventLoop(this, exception);
        return 0;
    };

    // Scheduled ticks run first, and processTicksAndRejections runs the microtasks after them.
    auto* nextTickQueue = this->m_nextTickQueue.get();
    if (nextTickQueue && nextTickQueue->wasInterrupted) [[unlikely]] {
        nextTickQueue->wasInterrupted = false;
#if ENABLE(AOT)
        if (auto waiting = std::exchange(m_microtasksAfterInterruptedTicks, nullptr)) {
            vm.defaultMicrotaskQueue().moveTasksAfter(0, *waiting);
            waiting->moveTasksAfter(0, vm.defaultMicrotaskQueue());
        }
#endif
    }
    if (nextTickQueue && !nextTickQueue->isEmpty()) {
        nextTickQueue->drain(vm, this);
        if (auto result = endedByException())
            return *result;
        if (nextTickQueue->wasInterrupted) [[unlikely]]
            return 0;
    }

    vm.drainMicrotasks();
    if (auto result = endedByException())
        return *result;

    // A microtask can schedule a tick, and it can create the queue.
    nextTickQueue = this->m_nextTickQueue.get();
    if (nextTickQueue && !nextTickQueue->isEmpty() && !nextTickQueue->wasInterrupted) {
        nextTickQueue->drain(vm, this);
        if (auto result = endedByException())
            return *result;
    }

    return 0;
}

// The Rust event loop's entry to drainMicrotasks() (`EventLoop::exit()` and the
// drains between queued items): 0 drained, 1 the VM is terminating.
//
// One case is answered here instead: a Rust frame can be leaving through
// `exit()` with a (non-termination) exception pending that the dispatcher above
// it will take and report. For drainMicrotasks() an exception pending on entry
// is a caller bug (its C++ callers are top-level loops); for this caller it only
// means "not a checkpoint yet" - so say so (2) without draining or reporting,
// and the fold checkpoints once it has taken the exception.
//
// 3: see JSNextTickQueue::wasInterrupted.
extern "C" uint8_t JSC__JSGlobalObject__drainMicrotasks(Zig::GlobalObject* globalObject)
{
    auto& vm = globalObject->vm();
    auto* pending = vm.exceptionForInspection();
    if (pending && !vm.isTerminationException(pending)) [[unlikely]]
        return 2;
    if (uint8_t result = globalObject->drainMicrotasks())
        return result;
    auto* nextTickQueue = globalObject->m_nextTickQueue.get();
    return nextTickQueue && nextTickQueue->wasInterrupted ? 3 : 0;
}

template<class Visitor, class T> static void visitGlobalObjectMember(Visitor& visitor, T& anything)
{
    anything.visit(visitor);
}

// Member kinds whose visit is layout-generic: every LazyProperty<JSGlobalObject, T>
// is one tagged pointer word and every WriteBarrier<T> to a cell is one JSCell*,
// whatever T is, so a (byte offset, kind) pair is enough to visit them.
enum class GlobalObjectGCMemberKind : uint8_t {
    Other,
    LazyProperty,
    LazyClassStructure,
    WriteBarrierCell,
    WriteBarrierValue,
};
template<typename T> static constexpr GlobalObjectGCMemberKind globalObjectGCMemberKind = GlobalObjectGCMemberKind::Other;
template<typename T> static constexpr GlobalObjectGCMemberKind globalObjectGCMemberKind<LazyProperty<JSGlobalObject, T>> = GlobalObjectGCMemberKind::LazyProperty;
template<> constexpr GlobalObjectGCMemberKind globalObjectGCMemberKind<LazyClassStructure> = GlobalObjectGCMemberKind::LazyClassStructure;
template<typename T> static constexpr GlobalObjectGCMemberKind globalObjectGCMemberKind<WriteBarrier<T>> = GlobalObjectGCMemberKind::WriteBarrierCell;
template<> constexpr GlobalObjectGCMemberKind globalObjectGCMemberKind<WriteBarrier<Unknown>> = GlobalObjectGCMemberKind::WriteBarrierValue;

struct GlobalObjectGCMember {
    unsigned offset;
    GlobalObjectGCMemberKind kind;
};

template<class Visitor>
static NEVER_INLINE void visitGlobalObjectTableMembers(GlobalObject* thisObject, Visitor& visitor, std::span<const GlobalObjectGCMember> members)
{
    auto* base = reinterpret_cast<uint8_t*>(thisObject);
    for (auto& member : members) {
        void* slot = base + member.offset;
        switch (member.kind) {
        case GlobalObjectGCMemberKind::LazyProperty:
            static_cast<LazyProperty<JSGlobalObject, JSCell>*>(slot)->visit(visitor);
            break;
        case GlobalObjectGCMemberKind::LazyClassStructure:
            static_cast<LazyClassStructure*>(slot)->visit(visitor);
            break;
        case GlobalObjectGCMemberKind::WriteBarrierCell:
            visitor.append(*static_cast<WriteBarrier<JSCell>*>(slot));
            break;
        case GlobalObjectGCMemberKind::WriteBarrierValue:
            visitor.append(*static_cast<WriteBarrier<Unknown>*>(slot));
            break;
        case GlobalObjectGCMemberKind::Other:
            break;
        }
    }
}

template<class Visitor, class T> static void visitGlobalObjectMember(Visitor& visitor, WriteBarrier<T>& barrier)
{
    visitor.append(barrier);
}

template<class Visitor, class T> static void visitGlobalObjectMember(Visitor& visitor, std::unique_ptr<T>& ptr)
{
    // The two unique_ptr members (m_builtinInternalFunctions, m_constructors) are
    // populated in the constructor initializer list, so in steady state this is
    // never null. The guard exists because the concurrent marker can visit a
    // Zig::GlobalObject picked up via conservative stack scan while its own
    // IsoSubspace slot is being recycled from a previously-destroyed global whose
    // unique_ptr members were reset to null by ~unique_ptr(); until placement-new
    // re-initializes them there is a brief window where the pointer reads as null.
    if (ptr) [[likely]]
        ptr->visit(visitor);
}

template<class Visitor, class T, size_t n> static void visitGlobalObjectMember(Visitor& visitor, std::array<WriteBarrier<T>, n>& barriers)
{
    visitor.append(barriers.begin(), barriers.end());
}

template<typename Visitor>
void GlobalObject::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    GlobalObject* thisObject = uncheckedDowncast<GlobalObject>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);

    for (auto& structure : thisObject->m_domStructures)
        visitor.append(structure);

    {
        // The GC thread has to grab the GC lock even though it is not mutating the containers.
        Locker locker { thisObject->m_gcLock };

        for (auto& guarded : thisObject->m_guardedObjects)
            guarded->visitAggregate(visitor);
    }

    // The LazyProperty / LazyClassStructure / WriteBarrier members (the vast
    // majority) are visited from an offset table by one loop; the handful of
    // other member types keep an explicit call.
    static constexpr GlobalObjectGCMember gcMembers[] = {
#define GLOBALOBJECT_GC_MEMBER_ENTRY(visibility, T, name) \
    { OBJECT_OFFSETOF(GlobalObject, name), globalObjectGCMemberKind<T> },
        FOR_EACH_GLOBALOBJECT_GC_MEMBER(GLOBALOBJECT_GC_MEMBER_ENTRY)
#undef GLOBALOBJECT_GC_MEMBER_ENTRY
    };
    visitGlobalObjectTableMembers(thisObject, visitor, gcMembers);
#define VISIT_GLOBALOBJECT_GC_MEMBER(visibility, T, name)                         \
    if constexpr (globalObjectGCMemberKind<T> == GlobalObjectGCMemberKind::Other) \
        visitGlobalObjectMember(visitor, thisObject->name);
    FOR_EACH_GLOBALOBJECT_GC_MEMBER(VISIT_GLOBALOBJECT_GC_MEMBER)
#undef VISIT_GLOBALOBJECT_GC_MEMBER

    thisObject->visitAdditionalChildrenInGCThread<Visitor>(visitor);
}

extern "C" bool JSGlobalObject__setTimeZone(JSC::JSGlobalObject* globalObject, const EncodedSlice* timeZone)
{
    auto& vm = JSC::getVM(globalObject);

    if (JSC::callRemovable<JSC::RemovableFeature::Date, JSC::RemovedFeatureStub::ReturnDefault, WTF::setTimeZoneOverride>(Zig::toString(*timeZone))) {
        Bun::resetDateCachesAfterTimeZoneChange(vm);
        return true;
    }

    return false;
}

extern "C" void JSGlobalObject__clearTerminationException(JSC::JSGlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    // Clear the request for the termination exception to be thrown
    vm.clearHasTerminationRequest();
    // In case it actually has been thrown, clear the exception itself as well.
    // tryClearException() refuses to clear termination exceptions, so use
    // TopExceptionScope::clearException() which clears unconditionally —
    // this function's whole purpose is to clear that specific exception so
    // execution can resume (e.g. for process.on('exit') after terminate()).
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    if (scope.exception() && vm.isTerminationException(scope.exception())) {
        scope.clearException();
    }
}

extern "C" void Bun__performTask(Zig::GlobalObject* globalObject, WebCore::EventLoopTask* task)
{
    std::unique_ptr<WebCore::EventLoopTask> { task }->performTask(*globalObject->scriptExecutionContext());
}

extern "C" void Bun__deleteEventLoopTask(WebCore::EventLoopTask* task)
{
    // Free without running. Destroys the captured WTF::Function (and any
    // Ref<> it holds) so queued cross-thread tasks don't pin their owner
    // past VM teardown.
    delete task;
}

extern "C" void Bun__handleRejectedPromise(Zig::GlobalObject* JSGlobalObject, JSC::JSPromise* promise, JSC::EncodedJSValue rejectionOwner);

extern "C" void Bun__didHandleRejectedPromises(Zig::GlobalObject*);

NEVER_INLINE void GlobalObject::reportRejectedPromises()
{
    JSC::VM& virtual_machine = vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(virtual_machine);
    unsigned roundsLeft = 64;
    do {
        // Move the whole list out under one cellLock, then iterate linearly —
        // the same pattern JSC's VM::didExhaustMicrotaskQueue and WebCore's
        // RejectedPromiseTracker use.
        JSC::MarkedArgumentBuffer promises;
        JSC::MarkedArgumentBuffer rejectionOwners;
        JSC::MarkedArgumentBuffer asyncContexts;
        WTF::Vector<uint32_t> ids;
        m_aboutToBeNotifiedRejectedPromises.drainTo(this, promises, rejectionOwners, asyncContexts, ids);
        RELEASE_ASSERT(!promises.hasOverflowed() && !rejectionOwners.hasOverflowed() && !asyncContexts.hasOverflowed());
        for (size_t i = 0, size = promises.size(); i < size; ++i) {
            auto* promise = static_cast<JSC::JSPromise*>(promises.at(i).asCell());
            if (promise->isHandled())
                continue;
            // From here on a handler on this promise is late: promiseRejectionTracker(Handle) owes it 'rejectionHandled'.
            m_aboutToBeNotifiedRejectedPromises.markReported(this, promise, ids[i]);

            // As in Node.js, 'unhandledRejection' runs in the context that the promise was rejected in.
            JSValue asyncContext = asyncContexts.at(i);
            if (m_moduleGraphs && !asyncContext.isUndefined()) [[unlikely]]
                asyncContext = Bun::asyncContextWithoutModuleGraphs(this, asyncContext);
            auto restoresAsyncContext = WTF::makeScopeExit([&, outer = m_asyncContextData->getInternalField(0)] { m_asyncContextData->putInternalField(virtual_machine, 0, outer); });
            AsyncContextScope rejectionContextScope(this, asyncContext);
            JSValue didEnterPromiseScope = Bun::emitAsyncHooksEvent(this, Bun::AsyncHooksEvent::RejectionBefore, promise);
            Bun__handleRejectedPromise(this, promise, JSValue::encode(rejectionOwners.at(i)));
            if (didEnterPromiseScope && didEnterPromiseScope.isTrue() && !scope.exception()) [[unlikely]]
                Bun::emitAsyncHooksEvent(this, Bun::AsyncHooksEvent::RejectionAfter, promise);
            if (auto ex = scope.exception()) {
                if (virtual_machine.isTerminationException(ex)) [[unlikely]]
                    return;
                (void)scope.tryClearException();
                this->reportUncaughtExceptionAtEventLoop(this, ex);
            }
        }
        Bun__didHandleRejectedPromises(this);
        if (scope.exception()) [[unlikely]]
            return;
        // An unhandledRejection handler may itself reject a promise; loop
        // until the list stays empty, or leave the rest to the next turn of the event loop.
    } while (!m_aboutToBeNotifiedRejectedPromises.isEmpty() && --roundsLeft);
    // So that there is a next turn.
    if (!roundsLeft) [[unlikely]]
        scriptExecutionContext()->postTaskAfterYield([](WebCore::ScriptExecutionContext&) {});
}

DEFINE_VISIT_CHILDREN(GlobalObject);

template<typename Visitor>
void GlobalObject::visitAdditionalChildrenInGCThread(Visitor& visitor)
{
    GlobalObject* thisObject = this;
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());

    thisObject->m_aboutToBeNotifiedRejectedPromises.visit(thisObject, visitor);
    Locker locker { thisObject->cellLock() };
    for (auto& kept : thisObject->onLoadPlugins.answersForImports.values())
        visitor.append(kept.answer);
}

DEFINE_VISIT_ADDITIONAL_CHILDREN_IN_GC_THREAD(GlobalObject);

template<typename Visitor>
void GlobalObject::visitOutputConstraints(JSCell* cell, Visitor& visitor)
{
    auto* thisObject = uncheckedDowncast<GlobalObject>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitOutputConstraints(thisObject, visitor);
    thisObject->visitAdditionalChildrenInGCThread(visitor);
}

template void GlobalObject::visitOutputConstraints(JSCell*, AbstractSlotVisitor&);
template void GlobalObject::visitOutputConstraints(JSCell*, SlotVisitor&);

// void GlobalObject::destroy(JSCell* cell)
// {
//     uncheckedDowncast<Zig::GlobalObject>(cell)->Zig::GlobalObject::~Zig::GlobalObject();
// }

// template<typename Visitor>
// void GlobalObject::visitChildrenImpl(JSCell* cell, Visitor& visitor)
// {
//     Zig::GlobalObject* thisObject = uncheckedDowncast<Zig::GlobalObject>(cell);
//     ASSERT_GC_OBJECT_INHERITS(thisObject, info());
//     Base::visitChildren(thisObject, visitor);

//     {
//         // The GC thread has to grab the GC lock even though it is not mutating the containers.
//         Locker locker { thisObject->m_gcLock };

//         for (auto& structure : thisObject->m_structures.values())
//             visitor.append(structure);

//         for (auto& guarded : thisObject->m_guardedObjects)
//             guarded->visitAggregate(visitor);
//     }

//     for (auto& constructor : thisObject->constructors().array())
//         visitor.append(constructor);

//     thisObject->m_builtinInternalFunctions.visit(visitor);
// }

// DEFINE_VISIT_CHILDREN(Zig::GlobalObject);

void GlobalObject::clearModuleRegistry()
{
    this->moduleLoader()->clearAll(); // takes the loader's cellLock itself (visitChildren iterates the maps under it)
    this->requireMap()->clear(this);
}

void GlobalObject::reload()
{
    auto& vm = this->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    this->clearModuleRegistry();
    RETURN_IF_EXCEPTION(scope, );

    // If we run the GC every time, we will never get the SourceProvider cache hit.
    // So we run the GC every other time.
    if ((this->reloadCount++ + 1) % 2 == 0) {
        this->vm().heap.collectSync();
    }
}

extern "C" [[ZIG_EXPORT(check_slow)]] void JSC__JSGlobalObject__reload(JSC::JSGlobalObject* arg0)
{
    Zig::GlobalObject* globalObject = static_cast<Zig::GlobalObject*>(arg0);
    globalObject->reload();
}

extern "C" void JSC__JSGlobalObject__queueMicrotaskCallback(Zig::GlobalObject* globalObject, void* ptr, MicrotaskCallback callback)
{
    JSFunction* function = globalObject->nativeMicrotaskTrampoline();

#if ASSERT_ENABLED
    ASSERT_WITH_MESSAGE(function, "Invalid microtask function");
    ASSERT_WITH_MESSAGE(ptr, "Invalid microtask context");
    ASSERT_WITH_MESSAGE(callback, "Invalid microtask callback");
#endif

    // Do not use JSCell* here because the GC will try to visit it.
    // Use BunInvokeJobWithArguments to pass the two arguments (ptr and callback) to the trampoline function
    JSC::QueuedTask task { nullptr, JSC::InternalMicrotask::BunInvokeJobWithArguments, 0, globalObject, function, JSValue(std::bit_cast<double>(reinterpret_cast<uintptr_t>(ptr))), JSValue(std::bit_cast<double>(reinterpret_cast<uintptr_t>(callback))) };
    globalObject->vm().queueMicrotask(WTF::move(task));
}

extern "C" const Latin1Character* Bun__standaloneModuleKey(const Latin1Character*, size_t, size_t* outLength);
extern "C" bool Bun__standaloneModuleHasModuleInfo(const Latin1Character*, size_t);
extern "C" bool Bun__hasStandaloneModuleGraph();
extern "C" int ModuleLoader__builtinAliasIndex(const Latin1Character*, size_t);
extern "C" bool Bun__hasPlugins(Zig::GlobalObject*);
extern "C" void Bun__willFetch(void* bunVM, uint32_t graph, const BunString* importer);
extern "C" void Bun__didFetch(void* bunVM);
extern "C" void Bun__didFetchImport(void* bunVM, const BunString* key);
extern "C" void Bun__willImport(void* bunVM, uint32_t graph, const BunString* key, const BunString* importer);

extern "C" void Bun__VM__didResolveEntryPoint(void*, const BunString* key);

static uint32_t identifierOf(Bun::JSModuleGraph* graph)
{
    return graph ? graph->context().identifier() : 0;
}

// The files that `bun test --aot` and `bun run --aot` compile are on disk, where each can change.
static bool isInExecutable(const WTF::String& path)
{
    return Bun::isFileInExecutable(path) || (!Bun::runsCompiledModules() && Bun::isCompiledModule(path));
}

JSC::Identifier GlobalObject::moduleLoaderResolve(JSGlobalObject* jsGlobalObject,
    JSModuleLoader* loader, JSValue key,
    JSValue referrer, RefPtr<JSC::ScriptFetcher>, bool useImportMap)
{
    Zig::GlobalObject* globalObject = static_cast<Zig::GlobalObject*>(jsGlobalObject);
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (globalObject->moduleHooks() && useImportMap && !std::exchange(globalObject->nextResolutionSkipsModuleHooks, false)) [[unlikely]] {
        JSValue resolved = Bun::resolveImportWithHooks(globalObject, loader, key, referrer);
        RETURN_IF_EXCEPTION(scope, {});
        if (resolved) {
            Identifier hookedKey = resolved.toPropertyKey(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
            if (referrer && referrer.isString() && loader) {
                String importer = referrer.toWTFString(globalObject);
                RETURN_IF_EXCEPTION(scope, {});
                auto keyBun = Bun::toString(hookedKey.string().string());
                auto importerBun = Bun::toString(importer);
                Bun__willImport(globalObject->bunVM(), identifierOf(Bun::moduleGraphOfLoader(globalObject, loader)), &keyBun, &importerBun);
            }
            return hookedKey;
        }
    }
    const bool isImportCall = std::exchange(globalObject->onLoadPlugins.isResolvingImportCall, false) || (vm.hasCompiledCode() && globalObject->onLoadPlugins.hasVirtualModules() && JSC::AOT::isResolvingImportCall(vm));

    bool isImportStatement = !std::exchange(globalObject->onResolvePlugins.isResolvingImportCall, false);
#if ENABLE(AOT)
    if (vm.hasCompiledCode() && JSC::AOT::isResolvingImportCall(vm))
        isImportStatement = false;
#endif

    // JSC asks this way about the key of a top-level load (JSModuleLoader::loadModule), which is resolved already.
    if (!useImportMap)
        RELEASE_AND_RETURN(scope, key.toPropertyKey(globalObject));

    WTF::String keyString;
    [[maybe_unused]] bool isPathFromURL = false;
    WTF::String queryOfFileURL;
    if (key.isString()) {
        auto moduleName = uncheckedDowncast<JSString>(key)->value(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        if (globalObject->isNodeShadowRealm) [[unlikely]] {
            Bun::throwIfNotAllowedInShadowRealm(globalObject, moduleName, referrer);
            RETURN_IF_EXCEPTION(scope, {});
        }
        if (!globalObject->onLoadPlugins.hasVirtualModules() && globalObject->onResolvePlugins.isEmpty()) {
            Latin1CString narrowed;
            std::span<const Latin1Character> chars;
            if (moduleName->is8Bit())
                chars = moduleName->span8();
            else if (moduleName->containsOnlyLatin1()) {
                narrowed = moduleName->latin1();
                chars = narrowed.span();
            }
            if (chars.data()) {
                if (int index = ModuleLoader__builtinAliasIndex(chars.data(), chars.size()); index >= 0)
                    return Identifier::fromString(vm, Bun::builtinModuleKeys[index]);
            }
        }
        if (moduleName->startsWith("file://"_s)) {
            auto url = WTF::URL(moduleName);
#if OS(WINDOWS)
            bool isLocalFileURL = url.isValid() && !url.isEmpty();
#else
            bool isLocalFileURL = url.isValid() && !url.isEmpty() && url.host().isEmpty();
#endif
            // Left as a URL, it gets Node's error from the resolver.
            if (Bun__pretendsToBeNode && url.path().contains('%') && (url.path().containsIgnoringASCIICase("%2f"_s) || url.path().containsIgnoringASCIICase("%5c"_s))) [[unlikely]]
                isLocalFileURL = false;
            if (isLocalFileURL) {
                keyString = url.fileSystemPath();
                if (!keyString.isNull() && !(url.query().isEmpty() && url.fragmentIdentifier().isEmpty()))
                    queryOfFileURL = Bun::fileURLToModuleKey(url).substring(keyString.length());
                isPathFromURL = true;
            } else {
                keyString = moduleName;
            }
#if OS(WINDOWS)
        } else if (moduleName->length() > 3 && moduleName.data[0] == '/' && moduleName.data[2] == ':' && isASCIIAlpha(moduleName.data[1]) && moduleName.data[3] == '/') {
            // The pathname of a file: URL.
            keyString = Bun::fileURLToModuleKey(WTF::URL(makeString("file://"_s, moduleName.data)));
            isPathFromURL = true;
#endif
        } else {
            keyString = moduleName;
        }
    } else {
        keyString = key.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
    }
    WTF::String referrerString;
    if (referrer && referrer.isString()) {
        referrerString = referrer.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        // Compiled code asks with the name of its module. A text that a Worker starts from and that is interpreted asks with the path that import.meta has there.
        if (Bun::hasCompiledModules() && (referrerString.startsWith("data:"_s) || referrerString.startsWith("blob:"_s))) [[unlikely]]
            referrerString = makeString('/', referrerString);
    }

    // Not implied by hasVirtualModules(), since a factory keeps running after Bun.plugin.clearAll() removes every mock.
    bool moduleMocksRun = !globalObject->onLoadPlugins.runningModuleMocks.isEmpty();
    if (!isImportCall && !keyString.isEmpty() && !keyString[0] && Bun::moduleMockImportsByKey(globalObject, referrerString)) [[unlikely]]
        return Identifier::fromString(vm, moduleMocksRun ? Bun::keyOfImportWhileModuleMocksRun(globalObject, keyString.substring(1), referrerString, true) : keyString.substring(1));
    WTF::String resolved;
    bool hasModuleMocks = globalObject->onLoadPlugins.hasVirtualModules();
    if (hasModuleMocks) {
        if (auto resolvedString = globalObject->onLoadPlugins.resolveVirtualModule(queryOfFileURL.isNull() ? keyString : makeString(keyString, queryOfFileURL), referrerString))
            resolved = resolvedString.value();
    } else {
        ASSERT(!globalObject->onLoadPlugins.mustDoExpensiveRelativeLookup);
    }

    if (resolved.isNull()) {
        ErrorableString res;
        BunString keyZ = Bun::toString(keyString);
        BunString referrerZ = Bun::toString(referrerString);
        Bun::OwnedString queryZ;
        SetForScope importStatement(globalObject->onResolvePlugins.isResolvingImportStatement, isImportStatement);
        Zig__GlobalObject__resolve(&res, globalObject, &keyZ, &referrerZ, &queryZ);
        RETURN_IF_EXCEPTION(scope, {});
        if (!res.success) {
#if OS(WINDOWS)
            // Node.js reads the drive as the scheme of a URL.
            if (Bun__pretendsToBeNode && !isPathFromURL && !referrerString.isEmpty() && referrerString != "bun:main"_s && keyString.length() > 2 && keyString[1] == ':' && isAbsolutePath(keyString) && isASCIIAlpha(keyString[0])) {
                throwError(globalObject, scope, Bun::ErrorCode::ERR_UNSUPPORTED_ESM_URL_SCHEME, makeString("Only URLs with a scheme in: file, data, and node are supported by the default ESM loader. On Windows, absolute paths must be valid file:// URLs. Received protocol '"_s, toASCIILower(keyString[0]), ":'"_s));
                return {};
            }
#endif
            throwException(scope, res.result.err, globalObject);
            return {};
        }
        resolved = res.result.value.transferToWTFString();
        auto query = queryZ.transferToWTFString();

        const auto keysOfFileURLs = [&]() -> auto& { return Bun::keysOfFileURLsOf(globalObject, Bun::moduleGraphOfLoader(globalObject, loader)); };
        const auto isInRegistry = [&] { return !!loader->registryEntry(Identifier::fromString(vm, resolved)); };
        if (!query.isEmpty()) {
            resolved = makeString(resolved, query);
            // The registry has no entry yet for a module that is being fetched.
            if (auto& keys = keysOfFileURLs(); !keys.isEmpty() && loader) [[unlikely]] {
                auto found = keys.find(resolved);
                if (found != keys.end() && found->value.hasRun && !isInRegistry())
                    keys.remove(found);
            }
        } else if (!queryOfFileURL.isNull() && isAbsolutePath(resolved) && !isInExecutable(resolved) && !Bun::isCompiledCommonJSModule(resolved)) {
            unsigned pathLength = resolved.length();
            resolved = makeString(resolved, queryOfFileURL);
            if (loader && !isInRegistry())
                keysOfFileURLs().set(resolved, BunPlugin::OnLoad::KeyOfFileURL { .pathLength = pathLength });
        }
    }
    if (Bun__pretendsToBeNode && !hasModuleMocks && globalObject->onLoadPlugins.isEmpty() && (resolved.startsWith("http://"_s) || resolved.startsWith("https://"_s))) [[unlikely]] {
        throwError(globalObject, scope, Bun::ErrorCode::ERR_UNSUPPORTED_ESM_URL_SCHEME, makeString("Only URLs with a scheme in: file and data are supported by the default ESM loader. Received protocol '"_s, StringView(resolved).left(resolved.find(':') + 1), '\''));
        return {};
    }
    if (hasModuleMocks) [[unlikely]]
        resolved = Bun::packageImportKey(globalObject, resolved, referrerString, true);
    if (moduleMocksRun) [[unlikely]]
        resolved = Bun::keyOfImportWhileModuleMocksRun(globalObject, resolved, referrerString, true);
    if (Bun__pretendsToBeNode && referrerString == "bun:main"_s) [[unlikely]] {
        globalObject->entryPointKey = resolved;
        BunString entryPoint = Bun::toString(resolved);
        Bun__VM__didResolveEntryPoint(globalObject->bunVM(), &entryPoint);
    }
    Identifier resolvedKey = Identifier::fromString(vm, resolved);
    if (hasModuleMocks) [[unlikely]] {
        Bun::evictModuleThatNothingFetches(globalObject, resolvedKey);
        RETURN_IF_EXCEPTION(scope, {});
    }
    // Only module mocks need these, and only the end of a test file is sure to clear them.
    if (isImportCall && globalObject->m_lazyTestModuleObject.isInitialized()) [[unlikely]] {
        globalObject->onLoadPlugins.keyOfImportCall = resolved;
        if (globalObject->onLoadPlugins.loadRoots.add(resolved).isNewEntry)
            globalObject->onLoadPlugins.hasNewLoad = true;
    }
    if (Bun::hasCompiledModules()) [[unlikely]] {
        Bun::willResolveImport(globalObject, resolved, referrer);
        RETURN_IF_EXCEPTION(scope, {});
#if ENABLE(AOT)
        if (JSC::AOT::isResolvingImportCallWithoutAttributes(vm)) {
            Bun::throwIfOnlyTyped(globalObject, resolved, keyString, referrerString, false);
            RETURN_IF_EXCEPTION(scope, {});
        }
#endif
    }
    if (isImportStatement && loader) {
        auto keyBun = Bun::toString(resolved);
        auto referrerBun = Bun::toString(referrerString);
        Bun__willImport(globalObject->bunVM(), identifierOf(Bun::moduleGraphOfLoader(globalObject, loader)), &keyBun, &referrerBun);
    }
    return resolvedKey;
}

JSC::Identifier StandaloneGlobalObject::moduleLoaderResolve(JSGlobalObject* globalObject, JSModuleLoader* loader, JSValue key, JSValue referrer, RefPtr<JSC::ScriptFetcher> fetcher, bool useImportMap)
{
    // Embedded modules import each other by their final `/$bunfs/` key; hand it straight back (unless a plugin could claim it).
    auto* zigGlobalObject = static_cast<Zig::GlobalObject*>(globalObject);
    if (key.isString() && !zigGlobalObject->onLoadPlugins.hasVirtualModules() && !Bun__hasPlugins(zigGlobalObject)) {
        auto* string = uncheckedDowncast<JSString>(key);
        if (!string->isRope()) {
            auto view = string->tryGetValue();
            if (view->is8Bit()) {
                auto span = view->span8();
                size_t canonicalLength = 0;
                if (const Latin1Character* canonical = Bun__standaloneModuleKey(span.data(), span.size(), &canonicalLength)) {
                    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
                    // The graph's spelling is the printed specifier's on POSIX; on Windows it fixes the separator form.
                    bool isCanonical = canonicalLength == span.size() && !memcmp(canonical, span.data(), canonicalLength);
                    Identifier resolved = isCanonical ? Identifier::fromString(globalObject->vm(), string->tryGetValue()) : Identifier::fromString(globalObject->vm(), String({ canonical, canonicalLength }));
                    if (Bun::hasCompiledModules()) [[unlikely]] {
                        Bun::willResolveImport(zigGlobalObject, resolved.string(), referrer);
                        RETURN_IF_EXCEPTION(scope, {});
                    }
                    return resolved;
                }
            }
        }
    }
    return GlobalObject::moduleLoaderResolve(globalObject, loader, key, referrer, WTF::move(fetcher), useImportMap);
}

JSC::JSPromise* GlobalObject::importModuleWithLoader(Zig::GlobalObject* globalObject,
    JSModuleLoader* loader,
    JSString* moduleNameValue,
    RefPtr<JSC::ScriptFetchParameters>&& parameters,
    const SourceOrigin& sourceOrigin,
    JSC::ModulePhase phase)
{
    VM& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    // import() from code of a disposed Bun.ModuleGraph does not load into the graph's (dropped)
    // registry. Called by the host (a function of the graph it still holds) it rejects. Run by the
    // disposed graph itself (something it had queued) it stays pending, like everything such a
    // graph starts: a loop that retries a rejection at once never yields to the event loop.
    if (auto* context = defaultGlobalObject(globalObject)->currentScriptExecutionContext(); context->isForModuleGraph() && context->isStopped()) {
        if (auto* graph = Bun::moduleGraphOfLoader(globalObject, loader); graph && graph->disposed())
            return JSC::JSPromise::create(vm, globalObject->promiseStructure());
    }
    Bun::throwIfModuleGraphDisposed(globalObject, scope, Bun::moduleGraphOfLoader(globalObject, loader));
    if (scope.exception()) [[unlikely]]
        return JSC::JSPromise::rejectedPromiseWithCaughtException(globalObject, scope);

    WTF::String moduleName = moduleNameValue->value(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);

    auto sourceURL = sourceOrigin.url();
    // importValue() names its caller, which is in another realm.
    if (globalObject->isNodeShadowRealm && sourceURL.protocolIsFile() && !loader->registryEntry(JSC::Identifier::fromString(vm, Bun::fileURLToModuleKey(sourceURL)))) [[unlikely]]
        sourceURL = {};
    String sourceOriginStringHolder;
    int64_t referrerAsyncOrder = -1;
    if (sourceURL.isEmpty()) {
        sourceOriginStringHolder = String("."_s);
    } else if (sourceURL.protocolIsFile()) {
        sourceOriginStringHolder = sourceURL.fileSystemPath();
        auto query = sourceURL.queryWithLeadingQuestionMark();
        auto referrerKey = query.isEmpty()
            ? JSC::Identifier::fromString(vm, sourceOriginStringHolder)
            : JSC::Identifier::fromString(vm, makeString(sourceOriginStringHolder, query));
        referrerAsyncOrder = loader->asyncEvaluationOrderForKey(referrerKey);
    } else if (sourceURL.protocol() == "builtin"_s) {
        ASSERT(sourceURL.string().startsWith("builtin://"_s));
        sourceOriginStringHolder = sourceURL.string().substringSharingImpl(10 /* builtin:// */);
    } else {
        sourceOriginStringHolder = sourceURL.path().toString();
    }

    auto referrer = JSC::Identifier::fromString(vm, sourceOriginStringHolder);
    JSC::Identifier key;
    if (globalObject->moduleHooks()) [[unlikely]] {
        String referrerKey = sourceURL.protocolIsFile() ? makeString(sourceOriginStringHolder, sourceURL.queryWithLeadingQuestionMark()) : sourceOriginStringHolder;
#if OS(WINDOWS)
        // The key of the module is a URL, which fileSystemPath() has spelled like a path. keyToURL() takes it as POSIX has it.
        if (sourceURL.protocolIsFile() && !isAbsolutePath(sourceOriginStringHolder))
            referrerKey = makeString('/', makeStringByReplacingAll(sourceOriginStringHolder, '\\', '/'), sourceURL.queryWithLeadingQuestionMark());
#endif
        JSValue resolved = Bun::resolveImportCallWithHooks(globalObject, moduleNameValue, referrerKey, parameters.get(), phase);
        if (scope.exception()) [[unlikely]]
            return JSC::JSPromise::rejectedPromiseWithCaughtException(globalObject, scope);
        if (auto* imported = resolved ? dynamicDowncast<JSC::JSPromise>(resolved) : nullptr)
            return imported;
        if (resolved)
            key = asString(resolved)->toIdentifier(globalObject);
        else
            globalObject->nextResolutionSkipsModuleHooks = true;
        RETURN_IF_EXCEPTION(scope, nullptr);
    }
    if (key.isNull()) [[likely]] {
        globalObject->onLoadPlugins.isResolvingImportCall = globalObject->onLoadPlugins.hasVirtualModules();
        globalObject->onResolvePlugins.isResolvingImportCall = true;
        key = loader->resolve(globalObject, JSC::Identifier::fromString(vm, moduleName), referrer, nullptr, /* useImportMap */ true);
        globalObject->onResolvePlugins.isResolvingImportCall = false;
        globalObject->nextResolutionSkipsModuleHooks = false;
    }
    if (scope.exception()) [[unlikely]]
        return JSC::JSPromise::rejectedPromiseWithCaughtException(globalObject, scope);

    // The loader runs a compiled CommonJS module to make its record.
    if (phase == JSC::ModulePhase::Source && Bun::hasCompiledModules()) [[unlikely]] {
        if (auto module = Bun::compiledModuleForPath(key.string()); module && !JSC::AOT::isDataFile(*module)) {
            Bun::moduleLoaderModuleSource(globalObject, loader, key, nullptr);
            RETURN_IF_EXCEPTION(scope, JSC::JSPromise::rejectedPromiseWithCaughtException(globalObject, scope));
        }
    }

    // The members of a module that the program names only here may not be compiled.
    if (phase == JSC::ModulePhase::Defer && !Bun::moduleGraphOfLoader(globalObject, loader)) [[unlikely]] {
        Bun::willRequire(globalObject, moduleNameValue, JSC::AOT::LoadKind::Import);
        if (scope.exception()) [[unlikely]]
            return JSC::JSPromise::rejectedPromiseWithCaughtException(globalObject, scope);
    }

    // A compiled module is imported without the loader, and that import has no phase.
    if (Bun::hasCompiledModules() && !Bun::moduleGraphOfLoader(globalObject, loader) && phase == JSC::ModulePhase::Evaluation) [[unlikely]] {
        Bun::willRequire(globalObject, moduleNameValue, JSC::AOT::LoadKind::Import);
        if (scope.exception()) [[unlikely]]
            return JSC::JSPromise::rejectedPromiseWithCaughtException(globalObject, scope);
        JSC::AOT::ModuleRequesterScope requesterScope(globalObject, Bun::requesterForUncompiledImportCall(sourceOriginStringHolder));
        JSC::JSPromise* imported = Bun::importCompiledModule(globalObject, key.string(), parameters.get(), referrerAsyncOrder);
        if (scope.exception()) [[unlikely]]
            return JSC::JSPromise::rejectedPromiseWithCaughtException(globalObject, scope);
#if ENABLE(AOT)
        if (imported && globalObject->m_lazyTestModuleObject.isInitialized()) [[unlikely]] {
            Bun::didStartDynamicImport(globalObject, imported, std::exchange(globalObject->onLoadPlugins.keyOfImportCall, {}));
            RETURN_IF_EXCEPTION(scope, nullptr);
        }
#endif
        if (imported)
            return imported;
    }

    auto result = loader->requestImportModuleForKey(globalObject, key, referrer, WTF::move(parameters), nullptr, phase, referrerAsyncOrder);
    if (scope.exception()) [[unlikely]] {
        return JSC::JSPromise::rejectedPromiseWithCaughtException(globalObject, scope);
    }

    ASSERT(result);
    if (globalObject->m_lazyTestModuleObject.isInitialized()) [[unlikely]] {
        Bun::didStartDynamicImport(globalObject, result, std::exchange(globalObject->onLoadPlugins.keyOfImportCall, {}));
        RETURN_IF_EXCEPTION(scope, nullptr);
    }
    return result;
}

// `promise.then(eval)`
static NEVER_INLINE bool isCallerEvalCode(VM& vm)
{
    BUN_REMOVABLE_DEFINITION(Tools, isCallerEvalCode);
    bool result = false;
    StackVisitor::visit(vm.topCallFrame, vm, [&](StackVisitor& visitor) {
        auto* codeBlock = visitor->codeBlock();
        if (!codeBlock)
            return IterationStatus::Continue;
        result = codeBlock->codeType() == EvalCode;
        return IterationStatus::Done;
    });
    return result;
}

JSC::JSPromise* GlobalObject::moduleLoaderImportModule(JSGlobalObject* jsGlobalObject,
    JSModuleLoader* loader,
    JSString* moduleNameValue,
    RefPtr<JSC::ScriptFetchParameters> parameters,
    const SourceOrigin& sourceOrigin,
    JSC::ModulePhase phase)
{
    auto* globalObject = static_cast<Zig::GlobalObject*>(jsGlobalObject);

    VM& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    Bun::noteImportCallForLint(globalObject);

    {
        JSC::JSPromise* result = NodeVM::importModule(globalObject, moduleNameValue, parameters, sourceOrigin, phase);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (result) {
            return result;
        }
    }

    if (Bun__pretendsToBeNode && sourceOrigin.isNull() && isCallerEvalCode(vm)) [[unlikely]]
        return JSC::JSPromise::rejectedPromise(globalObject, Bun::createError(globalObject, Bun::ErrorCode::ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING, "A dynamic import callback was not specified."_s));

    if (JSObject* hook = globalObject->diagnosticsHook(Bun::DiagnosticsHook::ModuleImport)) [[unlikely]] {
        RELEASE_AND_RETURN(scope, Bun::traceImportCall(globalObject, hook, moduleNameValue, sourceOrigin, [&] {
            return importModuleWithLoader(globalObject, loader, moduleNameValue, WTF::move(parameters), sourceOrigin, phase);
        }));
    }
    RELEASE_AND_RETURN(scope, importModuleWithLoader(globalObject, loader, moduleNameValue, WTF::move(parameters), sourceOrigin, phase));
}

static JSC::JSPromise* rejectedInternalPromise(JSC::JSGlobalObject* globalObject, JSC::JSValue value)
{
    auto& vm = JSC::getVM(globalObject);
    JSPromise* promise = JSPromise::create(vm, globalObject->promiseStructure());
    promise->rejectAsHandled(vm, value);
    return promise;
}

static JSC::JSPromise* resolvedInternalPromise(JSC::JSGlobalObject* globalObject, JSC::JSValue value)
{
    auto& vm = JSC::getVM(globalObject);
    JSPromise* promise = JSPromise::create(vm, globalObject->promiseStructure());
    promise->fulfill(vm, value);
    return promise;
}

JSC::JSPromise* GlobalObject::moduleLoaderFetch(JSGlobalObject* globalObject,
    JSModuleLoader* loader, JSValue key, const WTF::String& referrer,
    RefPtr<JSC::ScriptFetchParameters> parameters, RefPtr<JSC::ScriptFetcher>)
{
    auto& vm = JSC::getVM(globalObject);

    auto scope = DECLARE_THROW_SCOPE(vm);

    auto moduleKeyJS = key.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    WTF::String moduleKey = moduleKeyJS->value(globalObject);
    if (scope.exception()) [[unlikely]]
        return rejectedInternalPromise(globalObject, scope.exception()->value());

    bool hasModuleHooks = static_cast<Zig::GlobalObject*>(globalObject)->moduleHooks();
    if (moduleKey.endsWith(".node"_s) && !hasModuleHooks) {
        return rejectedInternalPromise(globalObject, createTypeError(globalObject, "To load Node-API modules, use require() or process.dlopen instead of import."_s));
    }

    if (Bun::hasCompiledModules() && !Bun::moduleGraphOfLoader(globalObject, loader)) [[unlikely]] {
        // The loader keeps parameters of the type alone for an import() without attributes, and fetches with them where a require() takes over a load in flight.
        bool hasImportAttributes = parameters && (parameters->type() != ScriptFetchParameters::Type::JavaScript || !parameters->attributes().isEmpty());
        JSC::AOT::ModuleRequesterScope requesterScope(globalObject, Bun::requesterForImporter(referrer));
        JSC::JSPromise* compiled = Bun::compiledModuleSource(static_cast<Zig::GlobalObject*>(globalObject), moduleKey, hasImportAttributes ? parameters.get() : nullptr, referrer);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (compiled)
            return compiled;
    }

    auto moduleKeyBun = Bun::toString(moduleKey);
    auto& sourceString = vm.propertyNames->undefinedKeyword.string();
    auto typeAttributeString = String();

    if (parameters) {
        if (parameters->type() == ScriptFetchParameters::Type::HostDefined) {
            typeAttributeString = parameters->hostDefinedImportType();
        } else if (parameters->type() == ScriptFetchParameters::Type::JSON) {
            typeAttributeString = "json"_s;
        } else if (parameters->type() == ScriptFetchParameters::Type::WebAssembly) {
            typeAttributeString = "webassembly"_s;
        }
    }

    auto source = Bun::toString(sourceString);
    auto typeAttribute = Bun::toString(typeAttributeString);
    ErrorableResolvedSource res;

    using EntryStatus = JSC::ModuleRegistryEntry::Status;
    const auto isBeingFetched = [&](JSC::ModuleRegistryEntry* entry) {
        return !entry->record() && entry->ensureFetchPromise(globalObject)->status() == JSC::JSPromise::Status::Pending;
    };

    // An onLoad() callback or mock factory run by this fetch can require() a module that imports this one and re-enter the fetch.
    // JSC treats a New entry as never requested, so mark it Fetching first.
    auto& plugins = static_cast<Zig::GlobalObject*>(globalObject)->onLoadPlugins;
    bool runsScript = plugins.hasVirtualModules() || !plugins.isEmpty() || hasModuleHooks;
    JSC::ModuleRegistryEntry* entry = loader->getRegisteredMayBeNull(JSC::Identifier::fromString(vm, moduleKey), parameters ? parameters->type() : ScriptFetchParameters::Type::JavaScript);
    bool isFirstFetch = entry && entry->status() == EntryStatus::New;
    if (auto* parsedModules = static_cast<Zig::GlobalObject*>(globalObject)->parsedModules; parsedModules && isFirstFetch && entry->moduleType() == ScriptFetchParameters::Type::JavaScript) [[unlikely]] {
        if (auto* record = parsedModules->take(loader, moduleKey))
            return resolvedInternalPromise(globalObject, record);
    }
    if (isFirstFetch && runsScript) {
        entry->setStatus(EntryStatus::Fetching);
        Bun::forgetAnswerForImport(defaultGlobalObject(globalObject), Bun::moduleGraphOfLoader(globalObject, loader), moduleKey);
    }

    // Throw instead of returning a rejected promise, which would settle the entry's fetch promise for every load waiting on it.
    // After a throw JSC leaves the entry New and each later importer would refetch, so the first fetch records the error on the entry.
    const auto didThrow = [&]() -> JSC::JSPromise* {
        if (!isFirstFetch || entry->status() != (runsScript ? EntryStatus::Fetching : EntryStatus::New) || !isBeingFetched(entry))
            return nullptr;
        entry->setStatus(EntryStatus::New);
        JSC::Exception* exception = scope.exception();
        if (scope.tryClearException()) {
            entry->setFetchError(globalObject, exception->value());
            scope.throwException(globalObject, exception);
        }
        return nullptr;
    };

    // JSC settles the entry's fetch promise with any settled promise returned here, even if a re-entrant fetch already did.
    // In that case return a promise that never settles. Otherwise put the status back to New, which is what JSC expects.
    const auto unlessFetchedMeanwhile = [&](JSC::JSPromise* promise) -> JSC::JSPromise* {
        if (!runsScript || !entry)
            return promise;
        if (isBeingFetched(entry)) {
            if (isFirstFetch && entry->status() == EntryStatus::Fetching)
                entry->setStatus(EntryStatus::New);
            return promise;
        }
        return promise->status() == JSC::JSPromise::Status::Pending ? promise : JSC::JSPromise::create(vm, globalObject->promiseStructure());
    };

    JSValue loadHooksResult;
    if (hasModuleHooks) [[unlikely]] {
        loadHooksResult = Bun::loadImportWithHooks(static_cast<Zig::GlobalObject*>(globalObject), moduleKeyJS, parameters.get(), !vm.synchronousModuleQueue());
        if (scope.exception()) [[unlikely]]
            return didThrow();
        if (auto* promise = loadHooksResult ? dynamicDowncast<JSC::JSPromise>(loadHooksResult) : nullptr)
            return unlessFetchedMeanwhile(promise);
        if (!loadHooksResult && moduleKey.endsWith(".node"_s))
            return unlessFetchedMeanwhile(rejectedInternalPromise(globalObject, createTypeError(globalObject, "To load Node-API modules, use require() or process.dlopen instead of import."_s)));
    }

    if (Bun__pretendsToBeNode && !loadHooksResult && typeAttributeString.isEmpty()) [[unlikely]] {
        if (!runsScript && moduleKey.startsWith("data:"_s)) {
            Bun::throwIfUnknownDataURLFormat(static_cast<Zig::GlobalObject*>(globalObject), moduleKey);
            if (scope.exception()) [[unlikely]]
                return didThrow();
        }
        loadHooksResult = Bun::wrapWasmModule(static_cast<Zig::GlobalObject*>(globalObject), moduleKeyJS);
        if (scope.exception()) [[unlikely]]
            return didThrow();
    }

    // require(esm) needs the entire dependency graph to load without yielding
    // to microtasks. The async fetch path goes through the transpiler thread
    // pool; route to the synchronous fetch instead so the returned promise is
    // already fulfilled and the loader keeps draining its private queue (see
    // JSModuleLoader::loadModuleSync / VM::m_synchronousModuleQueue).
    Bun::JSModuleGraph* graph = Bun::moduleGraphOfLoader(globalObject, loader);
    if (vm.synchronousModuleQueue()) {
        JSValue result = Bun::fetchESMSourceCodeSync(
            static_cast<Zig::GlobalObject*>(globalObject),
            graph,
            moduleKeyJS,
            &res,
            &moduleKeyBun,
            &source,
            typeAttributeString.isEmpty() ? nullptr : &typeAttribute,
            loadHooksResult);
        if (scope.exception()) [[unlikely]]
            return didThrow();
        if (auto* promise = dynamicDowncast<JSC::JSPromise>(result))
            return unlessFetchedMeanwhile(promise);
        if (result && result.inherits<JSC::JSSourceCode>())
            return unlessFetchedMeanwhile(resolvedInternalPromise(globalObject, result));
        return unlessFetchedMeanwhile(rejectedInternalPromise(globalObject, result ? result : JSC::jsUndefined()));
    }

    // JSC registers what an import statement asks for before it fetches it, and not what import() asks for.
    auto* bunVM = static_cast<Zig::GlobalObject*>(globalObject)->bunVM();
    auto importer = Bun::toString(referrer);
    Bun__willFetch(bunVM, identifierOf(graph), isFirstFetch ? &importer : nullptr);
    JSValue result = Bun::fetchESMSourceCodeAsync(
        static_cast<Zig::GlobalObject*>(globalObject),
        graph,
        moduleKeyJS,
        &res,
        &moduleKeyBun,
        &source,
        typeAttributeString.isEmpty() ? nullptr : &typeAttribute,
        loadHooksResult);
    if (isFirstFetch) {
        auto* fetched = result && !Bun::hasCompiledModules() ? dynamicDowncast<JSC::JSPromise>(result) : nullptr;
        auto* code = fetched && fetched->status() == JSC::JSPromise::Status::Fulfilled ? dynamicDowncast<JSC::JSSourceCode>(fetched->result()) : nullptr;
        auto type = code ? code->sourceCode().provider()->sourceType() : JSC::SourceProviderSourceType::Synthetic;
        if (type == JSC::SourceProviderSourceType::Module || type == JSC::SourceProviderSourceType::BunTranspiledModule)
            Bun__didFetchImport(bunVM, &moduleKeyBun);
    }
    Bun__didFetch(bunVM);

    if (scope.exception()) [[unlikely]]
        return didThrow();
    ASSERT(result);
    if (auto* promise = dynamicDowncast<JSC::JSPromise>(result)) {
        // JSC doesn't add a registry entry for the module passed to import() until this settles.
        if (!entry && plugins.loadRoots.contains(moduleKey) && !plugins.moduleMocksBeingLoaded.contains(moduleKey))
            plugins.loadRootFetches.set(moduleKey, JSC::Strong<JSC::JSObject> { vm, promise });
        return unlessFetchedMeanwhile(promise);
    }
    return unlessFetchedMeanwhile(rejectedInternalPromise(globalObject, result));
}

extern "C" JSModuleRecord* zig__ModuleInfoDeserialized__toJSModuleRecord(JSGlobalObject*, VM&, JSModuleLoader*, const Identifier&, const SourceCode&, bun_ModuleInfoDeserialized*);

// Synchronous fetch through Bun's loader (embedded modules are bytecode-backed and builtins are in-process, so neither
// needs the transpiler thread).
static JSSourceCode* fetchSourceSync(Zig::GlobalObject* globalObject, JSModuleLoader* loader, const Identifier& key)
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    ErrorableResolvedSource res;
    auto keyBun = Bun::toString(key.string());
    auto source = Bun::toString(vm.propertyNames->undefinedKeyword.string());
    JSValue result = Bun::fetchESMSourceCodeSync(globalObject, Bun::moduleGraphOfLoader(globalObject, loader), jsString(vm, key.string()), &res, &keyBun, &source, nullptr);
    RETURN_IF_EXCEPTION(scope, nullptr);
    return result ? dynamicDowncast<JSSourceCode>(result) : nullptr;
}

// The module_info-carrying provider of an embedded ES module, or null (CommonJS wrappers, JSON, etc. take the normal path).
static Zig::SourceProvider* transpiledModuleProvider(JSSourceCode* jsSourceCode)
{
    auto* provider = jsSourceCode->sourceCode().provider();
    if (!provider || provider->sourceType() != JSC::SourceProviderSourceType::BunTranspiledModule)
        return nullptr;
    auto* zigProvider = static_cast<Zig::SourceProvider*>(provider);
    return zigProvider->m_moduleInfo ? zigProvider : nullptr;
}

static void releaseModuleInfo(Zig::GlobalObject* globalObject, JSSourceCode* jsSourceCode)
{
    auto* provider = transpiledModuleProvider(jsSourceCode);
    // Same ownership rule as Bun__analyzeTranspiledModule: a provider shared across globals keeps its module_info.
    if (provider && !Bun::IsolatedModuleCache::canUse(globalObject->vm(), globalObject->bunVM())) {
        provider->m_moduleInfo = nullptr;
    }
}

extern "C" uint32_t Bun__standalonePrelinkedModuleIndex(const Latin1Character*, size_t);
extern "C" const Latin1Character* Bun__standalonePrelinkedModuleName(uint32_t moduleIndex, size_t* outLength);

// The VM's PrelinkedModuleGraph when the executable has one and `key` is one of its modules; sets `moduleIndex`.
static PrelinkedModuleGraph* prelinkedGraphFor(Zig::GlobalObject* globalObject, const String& key, uint32_t& moduleIndex)
{
    if (!key.is8Bit())
        return nullptr;
    PrelinkedModuleGraph* graph = WebCore::clientData(globalObject->vm())->prelinkedModuleGraph(globalObject->vm());
    if (!graph)
        return nullptr;
    moduleIndex = Bun__standalonePrelinkedModuleIndex(key.span8().data(), key.length());
    return moduleIndex < graph->moduleCount() ? graph : nullptr;
}

// The registry key of graph module `moduleIndex`: the key the bundle's importers spell (already an atom of the shared
// string table), unless the embedded file's canonical name differs (separator form on Windows), in which case that.
static Identifier prelinkedModuleKey(VM& vm, PrelinkedModuleGraph& graph, uint32_t moduleIndex)
{
    Identifier key = graph.identifier(graph.module(moduleIndex).keySid);
    size_t length = 0;
    const Latin1Character* canonical = Bun__standalonePrelinkedModuleName(moduleIndex, &length);
    RELEASE_ASSERT(canonical, moduleIndex);
    std::span<const Latin1Character> name { canonical, length };
    if (equal(StringView(key.string()), name)) [[likely]]
        return key;
    return Identifier::fromString(vm, String(name));
}

// For the by-name registration path (collectStandaloneClosure): the record of an embedded ES module the loader can
// build without parsing, from its serialized module_info or, for a module of the pre-resolved graph, with its entries
// copied out of the graph (that path wires [[LoadedModules]] by specifier, not by index). Null for anything else
// (CommonJS wrappers, JSON, ... take JSC's normal path).
static JSModuleRecord* createEmbeddedModuleRecord(Zig::GlobalObject* globalObject, JSModuleLoader* loader, const Identifier& key, JSSourceCode* source)
{
    VM& vm = globalObject->vm();
    if (auto* provider = transpiledModuleProvider(source))
        return zig__ModuleInfoDeserialized__toJSModuleRecord(globalObject, vm, loader, key, source->sourceCode(), provider->m_moduleInfo.get());
    uint32_t moduleIndex = PrelinkedModuleGraph::noModule;
    PrelinkedModuleGraph* graph = prelinkedGraphFor(globalObject, key.string(), moduleIndex);
    if (!graph || source->sourceCode().provider()->sourceType() != JSC::SourceProviderSourceType::BunTranspiledModule)
        return nullptr;
    JSModuleRecord* record = JSModuleRecord::createPrelinked(globalObject, vm, globalObject->moduleRecordStructure(), loader, key, source->sourceCode(), *graph, moduleIndex);
    if (record->isPrelinked())
        record->convertPrelinkedToEager();
    return record;
}

static bool isLoadedForPrelinking(AbstractModuleRecord* record)
{
    auto* cyclic = dynamicDowncast<CyclicModuleRecord>(record);
    return !cyclic || cyclic->status() != CyclicModuleRecord::Status::New;
}

// Options::usePrelinkedModuleInfo(): `root` is a freshly created, registered prelinked record. Create and register (as
// fetched) every graph module statically reachable from it that the registry does not have yet, by module index -- no
// resolve, no registry lookup per edge -- and wire each record's requested modules by index. Builtins the bundle imports
// are made synchronously and wired the same way. When that covers every edge of the new subgraph, the records are what
// a finished LoadRequestedModules leaves (Status::Unlinked, entries loaded), so JSC's graph walk over them is O(1);
// otherwise they stay New and JSC's walk fetches just the edges left unwired (a typed import, an external file, a module
// some other load has in flight).
static void registerPrelinkedSubgraph(Zig::GlobalObject* globalObject, JSModuleLoader* loader, PrelinkedModuleGraph& graph, JSModuleRecord* root, ModuleRegistryEntry* rootEntry)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    ASSERT(Options::usePrelinkedModuleInfo() && root->isPrelinked() && root->prelinkedGraph() == &graph);

    Vector<AbstractModuleRecord*, 64> created { root };
    Vector<ModuleRegistryEntry*, 64> createdEntries { rootEntry }; // null for a root the caller's pipeline registers
    BitVector createdIndices;
    createdIndices.ensureSize(graph.moduleCount());
    createdIndices.quickSet(root->prelinkedIndex());
    Vector<AbstractModuleRecord*, 16> builtinRecords; // by builtin alias index: the loaded record, once looked up (all are registered, hence GC-reachable)
    bool complete = true;

    for (size_t n = 0; n < created.size(); ++n) {
        AbstractModuleRecord* record = created[n];
        auto requests = graph.requests(graph.module(record->prelinkedIndex()));
        for (unsigned i = 0; i < requests.size(); ++i) {
            if (record->prelinkedRequestedModule(i))
                continue;
            const auto& request = requests[i];
            AbstractModuleRecord* target = nullptr;
            if (request.moduleIndex != PrelinkedModuleGraph::noModule) {
                target = loader->prelinkedRecord(request.moduleIndex);
                if (target) {
                    if (!createdIndices.quickGet(request.moduleIndex) && !isLoadedForPrelinking(target))
                        complete = false; // registered by an earlier, incomplete batch JSC is still loading
                } else {
                    Identifier key = prelinkedModuleKey(vm, graph, request.moduleIndex);
                    // Typed probe: graph modules and builtins are registered as JavaScript (here); a same-key entry of
                    // another type (`with { type: "text" }`) is a different module and gets a JavaScript sibling.
                    if (auto* entry = loader->getRegisteredMayBeNull(key, ScriptFetchParameters::Type::JavaScript)) {
                        // Registered some other way (before the graph was set up, or re-imported after a registry delete).
                        if (!entry->record() || !isLoadedForPrelinking(entry->record())) {
                            complete = false;
                            continue;
                        }
                        target = entry->record();
                    } else {
                        JSSourceCode* source = fetchSourceSync(globalObject, loader, key);
                        RETURN_IF_EXCEPTION(scope, void());
                        if (!source || source->sourceCode().provider()->sourceType() != JSC::SourceProviderSourceType::BunTranspiledModule) [[unlikely]] {
                            complete = false;
                            continue;
                        }
                        JSModuleRecord* dependency = JSModuleRecord::createPrelinked(globalObject, vm, globalObject->moduleRecordStructure(), loader, key, source->sourceCode(), graph, request.moduleIndex);
                        entry = loader->ensureRegistered(globalObject, key, ScriptFetchParameters::Type::JavaScript);
                        RETURN_IF_EXCEPTION(scope, void());
                        entry->provideModule(vm, dependency);
                        loader->setPrelinkedRecord(vm, request.moduleIndex, dependency);
                        created.append(dependency);
                        createdEntries.append(entry);
                        createdIndices.quickSet(request.moduleIndex);
                        target = dependency;
                    }
                }
            } else if (request.fetchKind() == PrelinkedModuleGraph::FetchKind::None || request.fetchKind() == PrelinkedModuleGraph::FetchKind::JavaScript) {
                // Outside the graph: one of Bun's builtin modules (made synchronously here), or something JSC has to load.
                const String& specifier = record->requestedModules()[i].m_specifier.string();
                int alias = specifier.is8Bit() ? ModuleLoader__builtinAliasIndex(specifier.span8().data(), specifier.length()) : -1;
                if (alias < 0) {
                    complete = false;
                    continue;
                }
                if (static_cast<unsigned>(alias) < builtinRecords.size() && builtinRecords[alias]) {
                    record->setImportedModule(globalObject, record->requestedModules()[i], builtinRecords[alias]);
                    RETURN_IF_EXCEPTION(scope, void());
                    continue;
                }
                Identifier key = Identifier::fromString(vm, Bun::builtinModuleKeys[alias]);
                if (auto* entry = loader->getRegisteredMayBeNull(key, ScriptFetchParameters::Type::JavaScript)) {
                    if (!entry->record() || !isLoadedForPrelinking(entry->record())) {
                        complete = false;
                        continue;
                    }
                    target = entry->record();
                } else {
                    JSSourceCode* source = fetchSourceSync(globalObject, loader, key);
                    RETURN_IF_EXCEPTION(scope, void());
                    if (!source || source->sourceCode().provider()->sourceType() != JSC::SourceProviderSourceType::Synthetic) {
                        complete = false;
                        continue;
                    }
                    JSPromise* made = loader->makeModule(globalObject, key, source);
                    RETURN_IF_EXCEPTION(scope, void());
                    auto* builtin = made && made->status() == JSPromise::Status::Fulfilled ? dynamicDowncast<AbstractModuleRecord>(made->result()) : nullptr;
                    if (!builtin) {
                        complete = false;
                        continue;
                    }
                    entry = loader->ensureRegistered(globalObject, key, ScriptFetchParameters::Type::JavaScript);
                    RETURN_IF_EXCEPTION(scope, void());
                    entry->provideModule(vm, builtin);
                    entry->markLoaded(); // a synthetic record requests nothing
                    target = builtin;
                }
                while (builtinRecords.size() <= static_cast<unsigned>(alias))
                    builtinRecords.append(nullptr);
                builtinRecords[alias] = target;
            } else {
                complete = false; // a typed import: JSC's pipeline makes that record
                continue;
            }
            // A graph module in the loader's index table is found by index; anything else goes through [[LoadedModules]].
            if (request.moduleIndex == PrelinkedModuleGraph::noModule || loader->prelinkedRecord(request.moduleIndex) != target) {
                record->setImportedModule(globalObject, record->requestedModules()[i], target);
                RETURN_IF_EXCEPTION(scope, void());
            }
        }
    }

    if (!complete)
        return;
    for (AbstractModuleRecord* record : created)
        uncheckedDowncast<CyclicModuleRecord>(record)->setStatus(CyclicModuleRecord::Status::Unlinked);
    for (ModuleRegistryEntry* entry : createdEntries) {
        if (entry)
            entry->markLoaded();
    }
}

// makeModule for a graph module JSC fetched through its own pipeline (a static edge from a module outside the graph):
// the record is prelinked all the same, and its subgraph registered by index.
extern "C" JSModuleRecord* Bun__createPrelinkedModuleRecordForPipeline(Zig::GlobalObject* globalObject, JSModuleLoader* loader, const Identifier& key, const SourceCode& sourceCode)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    uint32_t moduleIndex = PrelinkedModuleGraph::noModule;
    PrelinkedModuleGraph* graph = prelinkedGraphFor(globalObject, key.string(), moduleIndex);
    if (!graph)
        return nullptr;
    JSModuleRecord* record = JSModuleRecord::createPrelinked(globalObject, vm, globalObject->moduleRecordStructure(), loader, key, sourceCode, *graph, moduleIndex);
    if (!record->isPrelinked())
        return record; // Options::usePrelinkedModuleInfo() is off: an ordinary record
    if (loader->prelinkedModuleGraph() && loader->prelinkedModuleGraph() != graph)
        return record;
    loader->setPrelinkedModuleGraph(*graph);
    if (AbstractModuleRecord* existing = loader->prelinkedRecord(moduleIndex); existing && existing != record) {
        // The same key registered twice (a registry delete + re-import): index resolution into it is off from here on.
        loader->forgetPrelinkedRecord(moduleIndex);
        return record;
    }
    loader->setPrelinkedRecord(vm, moduleIndex, record);
    // Only source phase imports have asked for this module, and they load none of its imports. JSC's walk loads those when another import asks.
    if (auto* entry = loader->getRegisteredMayBeNull(key, ScriptFetchParameters::Type::JavaScript); entry && entry->isRequestedAtSourcePhaseOnly())
        return record;
    registerPrelinkedSubgraph(globalObject, loader, *graph, record, nullptr);
    RETURN_IF_EXCEPTION(scope, nullptr);
    return record;
}

namespace {
struct ClosureModule {
    Identifier key;
    JSSourceCode* source { nullptr };
    AbstractModuleRecord* record { nullptr };
    Vector<Identifier> resolvedRequests; // registry key per requestedModules() entry, filled when the closure is complete
};
struct StandaloneClosure {
    Vector<ClosureModule, 64> modules; // modules[0] is the root
    HashMap<RefPtr<UniquedStringImpl>, AbstractModuleRecord*, IdentifierRepHash> records; // every key an edge can point at
    bool complete { true };
};
}

// Build (without registering) the module record of every module statically reachable from the root: embedded ES modules
// from their serialized module_info, Bun's builtin modules through the loader's synchronous fetch + makeModule. Nothing
// here runs user code. Anything else reachable (a CommonJS file, a typed import, a module some other load has in
// flight) marks the closure incomplete and is left entirely to JSC's normal pipeline.
static void collectStandaloneClosure(Zig::GlobalObject* globalObject, JSModuleLoader* loader, StandaloneClosure& closure, MarkedArgumentBuffer& keepAlive)
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    closure.records.add(closure.modules[0].key.impl(), closure.modules[0].record);
    for (size_t index = 0; index < closure.modules.size(); ++index) {
        auto& requests = closure.modules[index].record->requestedModules();
        Vector<Identifier> resolved(requests.size(), [](size_t) { return Identifier(); });
        for (size_t i = 0; i < requests.size(); ++i) {
            auto& request = requests[i];
            if (request.m_attributes && request.m_attributes->type() != ScriptFetchParameters::Type::JavaScript) {
                closure.complete = false;
                continue;
            }
            // A source phase import loads none of the imports of its module. JSC's pipeline makes that record: it knows which modules no other import asked for.
            if (request.m_phase == JSC::ModulePhase::Source) {
                closure.complete = false;
                continue;
            }
            // Embedded modules import each other by final key, so most edges dedup without a resolve.
            Identifier key = request.m_specifier;
            if (!closure.records.contains(key.impl())) {
                key = StandaloneGlobalObject::moduleLoaderResolve(globalObject, loader, identifierToJSValue(vm, request.m_specifier), identifierToJSValue(vm, closure.modules[index].key), nullptr, /* useImportMap */ true);
                RETURN_IF_EXCEPTION(scope, void());
            }
            resolved[i] = key;
            if (closure.records.contains(key.impl()))
                continue;
            if (auto* entry = loader->registryEntry(key)) {
                // Usable as a loaded dependency only if the loader already finished loading that module's own subgraph.
                if (entry->record() && entry->isLoaded())
                    closure.records.add(key.impl(), entry->record());
                else
                    closure.complete = false;
                continue;
            }

            bool embedded = key.string().is8Bit() && Bun__standaloneModuleHasModuleInfo(key.string().span8().data(), key.length());
            bool builtin = !embedded && key.string().is8Bit() && ModuleLoader__builtinAliasIndex(key.string().span8().data(), key.length()) >= 0;
            if (!embedded && !builtin) {
                closure.complete = false;
                continue;
            }
            JSSourceCode* source = fetchSourceSync(globalObject, loader, key);
            RETURN_IF_EXCEPTION(scope, void());
            if (!source) {
                closure.complete = false;
                continue;
            }
            keepAlive.append(source);
            if (keepAlive.hasOverflowed()) [[unlikely]] {
                closure.complete = false;
                return;
            }

            AbstractModuleRecord* record = nullptr;
            if (embedded) {
                record = createEmbeddedModuleRecord(globalObject, loader, key, source);
                RETURN_IF_EXCEPTION(scope, void());
            } else if (builtin && source->sourceCode().provider()->sourceType() == JSC::SourceProviderSourceType::Synthetic) {
                JSPromise* made = loader->makeModule(globalObject, key, source);
                RETURN_IF_EXCEPTION(scope, void());
                if (made && made->status() == JSPromise::Status::Fulfilled)
                    record = dynamicDowncast<AbstractModuleRecord>(made->result());
            }
            if (!record) {
                closure.complete = false;
                continue;
            }
            keepAlive.append(record);
            if (keepAlive.hasOverflowed()) [[unlikely]] {
                closure.complete = false;
                return;
            }
            closure.records.add(key.impl(), record);
            closure.modules.append({ key, source, record, {} });
        }
        closure.modules[index].resolvedRequests = WTF::move(resolved);
    }
}

// Register the collected modules as fetched. When the closure is complete, every module any of them can reach is in it,
// so they are marked loaded outright — [[LoadedModules]] filled and the entry marked loaded — and JSC's graph walk finishes
// without a HostLoadImportedModule call or microtask per edge. Otherwise they are left the way JSC's own
// fetch -> makeModule chain leaves them and JSC runs one load step per module to finish the job.
static void registerStandaloneClosure(Zig::GlobalObject* globalObject, JSModuleLoader* loader, StandaloneClosure& closure)
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    for (auto& m : closure.modules) {
        auto* entry = loader->ensureRegistered(globalObject, m.key, ScriptFetchParameters::Type::JavaScript);
        RETURN_IF_EXCEPTION(scope, void());
        RELEASE_ASSERT(!entry->record()); // nothing between collect and register can register one of these keys
        entry->provideModule(vm, m.record);
        releaseModuleInfo(globalObject, m.source);
    }
    if (!closure.complete)
        return;
    for (auto& m : closure.modules) {
        auto& requests = m.record->requestedModules();
        for (size_t i = 0; i < requests.size(); ++i) {
            AbstractModuleRecord* target = closure.records.get(m.resolvedRequests[i].impl());
            RELEASE_ASSERT(target);
            m.record->setImportedModule(globalObject, requests[i], target);
            RETURN_IF_EXCEPTION(scope, void());
        }
    }
    for (auto& m : closure.modules)
        loader->registryEntry(m.key)->markLoaded();
}

JSC::JSPromise* StandaloneGlobalObject::moduleLoaderFetch(JSGlobalObject* jsGlobalObject, JSModuleLoader* loader, JSValue key, const WTF::String& referrer, RefPtr<JSC::ScriptFetchParameters> parameters, RefPtr<JSC::ScriptFetcher> fetcher)
{
    auto* globalObject = static_cast<Zig::GlobalObject*>(jsGlobalObject);
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    bool plainJS = !parameters || parameters->type() == ScriptFetchParameters::Type::JavaScript;
    if (!plainJS || globalObject->onLoadPlugins.hasVirtualModules() || Bun__hasPlugins(globalObject))
        RELEASE_AND_RETURN(scope, GlobalObject::moduleLoaderFetch(jsGlobalObject, loader, key, referrer, WTF::move(parameters), WTF::move(fetcher)));

    JSString* keyJS = key.toString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    String keyString = keyJS->value(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (!keyString.is8Bit() || keyString.endsWith(".node"_s) || !Bun__standaloneModuleHasModuleInfo(keyString.span8().data(), keyString.length()))
        RELEASE_AND_RETURN(scope, GlobalObject::moduleLoaderFetch(jsGlobalObject, loader, key, referrer, WTF::move(parameters), WTF::move(fetcher)));

    Identifier rootKey = Identifier::fromString(vm, keyString);
    JSSourceCode* rootSource = fetchSourceSync(globalObject, loader, rootKey);
    RETURN_IF_EXCEPTION(scope, rejectedInternalPromise(globalObject, scope.exception()->value()));
    if (!rootSource)
        RELEASE_AND_RETURN(scope, GlobalObject::moduleLoaderFetch(jsGlobalObject, loader, key, referrer, WTF::move(parameters), WTF::move(fetcher)));

    uint32_t rootIndex = PrelinkedModuleGraph::noModule;
    if (PrelinkedModuleGraph* graph = Options::usePrelinkedModuleInfo() ? prelinkedGraphFor(globalObject, keyString, rootIndex) : nullptr) {
        if (!loader->prelinkedModuleGraph() || loader->prelinkedModuleGraph() == graph) {
            loader->setPrelinkedModuleGraph(*graph);
            // When HostLoadImportedModule already created the root's entry it drives fetch -> makeModule itself once this
            // hook returns; makeModule (Bun__analyzeTranspiledModule) then builds the root prelinked and registers its subgraph.
            if (!loader->getRegisteredMayBeNull(rootKey, ScriptFetchParameters::Type::JavaScript) && !loader->prelinkedRecord(rootIndex) && rootSource->sourceCode().provider()->sourceType() == JSC::SourceProviderSourceType::BunTranspiledModule) {
                JSModuleRecord* rootRecord = JSModuleRecord::createPrelinked(globalObject, vm, globalObject->moduleRecordStructure(), loader, rootKey, rootSource->sourceCode(), *graph, rootIndex);
                auto* rootEntry = loader->ensureRegistered(globalObject, rootKey, ScriptFetchParameters::Type::JavaScript);
                RETURN_IF_EXCEPTION(scope, rejectedInternalPromise(globalObject, scope.exception()->value()));
                rootEntry->provideModule(vm, rootRecord);
                loader->setPrelinkedRecord(vm, rootIndex, rootRecord);
                registerPrelinkedSubgraph(globalObject, loader, *graph, rootRecord, rootEntry);
                RETURN_IF_EXCEPTION(scope, rejectedInternalPromise(globalObject, scope.exception()->value()));
            }
            RELEASE_AND_RETURN(scope, resolvedInternalPromise(globalObject, rootSource));
        }
    }

    MarkedArgumentBuffer keepAlive;
    keepAlive.append(rootSource);
    JSModuleRecord* rootRecord = createEmbeddedModuleRecord(globalObject, loader, rootKey, rootSource);
    RETURN_IF_EXCEPTION(scope, rejectedInternalPromise(globalObject, scope.exception()->value()));
    if (!rootRecord)
        RELEASE_AND_RETURN(scope, resolvedInternalPromise(globalObject, rootSource));
    keepAlive.append(rootRecord);
    if (keepAlive.hasOverflowed()) [[unlikely]]
        RELEASE_AND_RETURN(scope, resolvedInternalPromise(globalObject, rootSource));

    StandaloneClosure closure;
    closure.modules.append({ rootKey, rootSource, rootRecord, {} });
    collectStandaloneClosure(globalObject, loader, closure, keepAlive);
    RETURN_IF_EXCEPTION(scope, rejectedInternalPromise(globalObject, scope.exception()->value()));
    // When HostLoadImportedModule already created the root's entry it sets the root's status and loadPromise itself
    // once this hook returns, so the root (and therefore anything that can reach it) cannot be marked loaded here.
    if (loader->registryEntry(rootKey))
        closure.complete = false;
    if (!closure.complete) {
        // The root goes through the caller's own fetch -> makeModule pipeline (which reads its module_info again); only
        // the dependencies are registered ahead.
        closure.modules.removeAt(0);
    }
    registerStandaloneClosure(globalObject, loader, closure);
    RETURN_IF_EXCEPTION(scope, rejectedInternalPromise(globalObject, scope.exception()->value()));
    RELEASE_AND_RETURN(scope, resolvedInternalPromise(globalObject, rootSource));
}

JSC::JSObject* GlobalObject::moduleLoaderCreateImportMetaProperties(JSGlobalObject* globalObject,
    JSModuleLoader* loader,
    JSValue key,
    JSModuleRecord* record,
    RefPtr<JSC::ScriptFetcher>)
{
    auto* importMeta = Zig::ImportMetaObject::create(globalObject, key);
    if (!importMeta) [[unlikely]]
        return nullptr;
    importMeta->setModuleGraph(globalObject->vm(), Bun::moduleGraphOfLoader(globalObject, loader));
    // A module that the loader holds has a record. Only the engine asks without one, for a module of the executable.
    importMeta->isOfCompiledModule = !record && Bun::hasCompiledModules();
    // It is synchronous, and would have to wait for hooks that run on this thread.
    if (static_cast<Zig::GlobalObject*>(globalObject)->isModuleHooksThread) [[unlikely]]
        importMeta->putDirect(globalObject->vm(), globalObject->vm().propertyNames->resolve, jsUndefined(), PropertyAttribute::DontEnum | 0);
    if (Bun__pretendsToBeNode && record) [[unlikely]] {
        auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
        Bun::initializeWasmWrapperImportMeta(static_cast<Zig::GlobalObject*>(globalObject), key, importMeta, record);
        RETURN_IF_EXCEPTION(scope, nullptr);
    }
    return importMeta;
}

extern "C" bool Bun__VM__entryEvaluationStarted(void*);
extern "C" BunString Bun__VM__entryRootKey(void*);
extern "C" void Bun__VM__noteEntryEvaluationStarted(void*);
extern "C" bool Bun__isMainThreadVM();

// A module body is about to run. That means "the entry's graph is linked and executing" only if it is
// part of the entry root's own evaluation — the root's record is Evaluating (or beyond) from the moment
// linkAndEvaluateModule() enters it, and its dependencies run inside that (post-order). A module that
// evaluates before then is some other root: a preload's un-awaited import() finishing while the entry is
// still fetching.
static bool isEntryEvaluating(Zig::GlobalObject* globalObject, JSModuleLoader* moduleLoader)
{
    BunString rootKey = Bun__VM__entryRootKey(globalObject->bunVM());
    auto* entry = moduleLoader->registryEntry(JSC::Identifier::fromString(globalObject->vm(), rootKey.toWTFString(BunString::ZeroCopy)));
    if (!entry)
        return false;
    auto* cyclic = dynamicDowncast<JSC::CyclicModuleRecord>(entry->record());
    return cyclic && cyclic->status() >= JSC::CyclicModuleRecord::Status::Evaluating;
}

extern "C" EncodedJSValue Bun__entryPointError(Zig::GlobalObject* globalObject, const BunString* main)
{
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(globalObject->vm());
    auto* entry = globalObject->moduleLoader()->registryEntry(JSC::Identifier::fromString(globalObject->vm(), globalObject->entryPointKey.isNull() ? main->toWTFString() : globalObject->entryPointKey));
    JSValue error = entry && !entry->fetchError() ? entry->error(globalObject) : JSValue();
    scope.assertNoExceptionExceptTermination();
    globalObject->vm().defaultMicrotaskQueue().allOf([&](const JSC::QueuedTask& task) {
        bool settles = entry && ((task.job() == InternalMicrotask::ModuleRegistryModuleSettled && task.arguments()[2] == entry) || (task.job() == InternalMicrotask::AsyncModuleExecutionDone && task.arguments()[2] == entry->record()));
        if (settles && static_cast<JSPromise::Status>(task.payload()) == JSPromise::Status::Rejected)
            error = task.arguments()[1];
        return !error;
    });
    return JSValue::encode(error);
}

extern "C" bool Bun__isEntryEvaluating(Zig::GlobalObject* globalObject)
{
    return isEntryEvaluating(globalObject, globalObject->moduleLoader());
}

static void noteModuleEvaluation(Zig::GlobalObject* globalObject, JSModuleLoader* moduleLoader)
{
    void* bunVM = globalObject->bunVM();
    if (Bun__VM__entryEvaluationStarted(bunVM) || !isEntryEvaluating(globalObject, moduleLoader))
        return;
    Bun__VM__noteEntryEvaluationStarted(bunVM);
    if (Bun__isMainThreadVM())
        globalObject->processObject()->openChannelToParent(globalObject);
}

// The body of a compiled module starts without moduleLoaderEvaluate(), so a starting Worker asks after each turn of its event loop.
extern "C" void Bun__noteEntryEvaluation(Zig::GlobalObject* globalObject)
{
    noteModuleEvaluation(globalObject, globalObject->moduleLoader());
}

JSC::JSValue GlobalObject::moduleLoaderEvaluate(JSGlobalObject* lexicalGlobalObject,
    JSModuleLoader* moduleLoader, JSValue key,
    JSValue moduleRecordValue, RefPtr<JSC::ScriptFetcher> scriptFetcher,
    JSValue sentValue, JSValue resumeMode)
{
    // Nothing evaluates in a disposed Bun.ModuleGraph (a late top-level-await
    // completion, a deferred namespace touched later): its modules throw instead.
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(lexicalGlobalObject));
    auto* graph = Bun::moduleGraphOfLoader(lexicalGlobalObject, moduleLoader);
    Bun::throwIfModuleGraphDisposed(lexicalGlobalObject, scope, graph);
    RETURN_IF_EXCEPTION(scope, {});
    noteModuleEvaluation(defaultGlobalObject(lexicalGlobalObject), moduleLoader);
    if (!Bun::answersForImportsOf(defaultGlobalObject(lexicalGlobalObject), graph).isEmpty() && key.isString()) [[unlikely]] {
        WTF::String keyString = asString(key)->value(lexicalGlobalObject);
        RETURN_IF_EXCEPTION(scope, {});
        Bun::forgetAnswerOfEvaluatedModule(defaultGlobalObject(lexicalGlobalObject), graph, keyString);
    }
    Bun::FileOfLoaderScope fileOfLoader(defaultGlobalObject(lexicalGlobalObject), graph);
    if (Bun::mayPauseOnNextModule.load(std::memory_order_relaxed)) [[unlikely]]
        JSC::callRemovable<Bun::Feature::Inspector, JSC::RemovedFeatureStub::ReturnDefault, Bun::inspectorWillEvaluateModule>(lexicalGlobalObject, moduleRecordValue);
    RELEASE_AND_RETURN(scope, moduleLoader->evaluateNonVirtual(lexicalGlobalObject, key, moduleRecordValue, WTF::move(scriptFetcher), sentValue, resumeMode));
}

extern "C" bool Bun__VM__specifierIsEvalEntryPoint(void*, EncodedJSValue);
extern "C" void Bun__VM__setEntryPointEvalResultESM(void*, EncodedJSValue);

JSC::JSValue EvalGlobalObject::moduleLoaderEvaluate(JSGlobalObject* lexicalGlobalObject,
    JSModuleLoader* moduleLoader, JSValue key,
    JSValue moduleRecordValue, RefPtr<JSC::ScriptFetcher> scriptFetcher,
    JSValue sentValue, JSValue resumeMode)
{
    Zig::GlobalObject* globalObject = uncheckedDowncast<Zig::GlobalObject>(lexicalGlobalObject);
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    // As in GlobalObject::moduleLoaderEvaluate: nothing evaluates in a disposed Bun.ModuleGraph.
    auto* graph = Bun::moduleGraphOfLoader(lexicalGlobalObject, moduleLoader);
    Bun::throwIfModuleGraphDisposed(lexicalGlobalObject, scope, graph);
    RETURN_IF_EXCEPTION(scope, {});
    noteModuleEvaluation(globalObject, moduleLoader);
    Bun::FileOfLoaderScope fileOfLoader(globalObject, graph);
    JSC::JSValue result = moduleLoader->evaluateNonVirtual(lexicalGlobalObject, key, moduleRecordValue,
        WTF::move(scriptFetcher), sentValue, resumeMode);
    // The new C++ loader propagates the module body's throw out of
    // evaluateNonVirtual; the old JS-side ModuleLoader.js swallowed it before
    // dispatching here. Don't call back into native code (which opens an
    // ExceptionValidationScope) with an exception still pending.
    RETURN_IF_EXCEPTION(scope, result);

    if (Bun__VM__specifierIsEvalEntryPoint(globalObject->bunVM(), JSValue::encode(key))) {
        // For a module with top-level `await`, JSC compiles the body as a
        // generator and the first call into evaluate() yields the awaited
        // value — NOT the module's final completion value. If we captured
        // that yielded value here, `bun -p '(await 1) + 1'` would print `1`
        // instead of `2`. The resume path (asyncModuleExecutionResume in
        // WebKit) calls module->evaluate() directly and bypasses this hook,
        // so we can't rely on a later call to overwrite the captured value.
        //
        // Instead, when the module yielded, capture the async capability's
        // promise. Its resolution value is the module's final completion
        // value; the --print loop in run_command.rs already unwraps promises
        // via asAnyPromise + Bun__onResolveEntryPointResult.
        JSC::JSValue valueToStore = result;
        if (auto* moduleRecord = dynamicDowncast<JSC::AbstractModuleRecord>(moduleRecordValue)) {
            JSC::JSValue state = moduleRecord->internalField(JSC::AbstractModuleRecord::Field::State).get();
            bool moduleYielded = state.isNumber() && state.asNumber() != static_cast<int32_t>(JSC::JSGenerator::State::Executing);
            if (moduleYielded) {
                if (auto* capability = moduleRecord->asyncCapability())
                    valueToStore = capability;
            }
        }
        Bun__VM__setEntryPointEvalResultESM(globalObject->bunVM(), JSValue::encode(valueToStore));
    }

    return result;
}

#if ENABLE(WEBASSEMBLY)
extern "C" JSC::EncodedJSValue Zig__GlobalObject__getBodyStreamOrBytesForWasmStreaming(JSGlobalObject*, EncodedJSValue response, JSC::Wasm::StreamingCompiler* compiler);

extern "C" void JSC__Wasm__StreamingCompiler__addBytes(JSC::Wasm::StreamingCompiler* compiler, FfiSlice<uint8_t> bytes)
{
    compiler->addBytes(bytes.span());
}

static NEVER_INLINE void handleResponseOnStreamingAction(JSGlobalObject* lexicalGlobalObject, JSC::JSPromise* promise, JSC::JSValue source, JSC::Wasm::CompilerMode mode, JSC::JSObject* importObject, std::optional<JSC::WebAssemblyCompileOptions>&& compileOptions)
{
    BUN_REMOVABLE_DEFINITION(WebAssembly, handleResponseOnStreamingAction);
    auto globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSC::JSLockHolder locker(vm);

    auto sourceCode = makeSource("[wasm code]"_s, SourceOrigin(), SourceTaintedOrigin::Untainted);
    auto compiler = JSC::Wasm::StreamingCompiler::create(vm, mode, globalObject, promise, importObject, WTF::move(compileOptions), sourceCode);

    // The streaming hook used to return a freshly created promise; the caller
    // (webAssemblyCompileStreamingFunc) was a host function that propagated
    // any pending exception into a rejected promise. Now the caller passes the
    // already-allocated outer promise in and is itself an internal microtask
    // (webAssemblyCompileStreaming in JSMicrotask.cpp) that does NOT catch the
    // exception. If this callback throws, the outer promise is never settled
    // and the awaiting test hangs. Convert any thrown exception into a
    // rejection here.

    auto readableStreamMaybe = JSC::JSValue::decode(Zig__GlobalObject__getBodyStreamOrBytesForWasmStreaming(
        globalObject, JSC::JSValue::encode(source), compiler.ptr()));

    if (scope.exception()) [[unlikely]] {
        promise->rejectWithCaughtException(vm, scope);
        return;
    }

    // We were able to get the slice synchronously.
    if (readableStreamMaybe.isNull()) {
        WebCore::finalizeWasmStreaming(globalObject, compiler, promise);
        if (scope.exception()) [[unlikely]]
            promise->rejectWithCaughtException(vm, scope);
        return;
    }

    auto wrapper = WebCore::toJSNewlyCreated(globalObject, globalObject, WTF::move(compiler));
    auto builtin = globalObject->wasmStreamingConsumeStreamFunction();
    auto callData = JSC::getCallData(builtin);
    MarkedArgumentBuffer arguments;

    arguments.append(readableStreamMaybe);
    arguments.append(promise);
    JSC::call(globalObject, builtin, callData, wrapper, arguments);
    if (scope.exception()) [[unlikely]]
        promise->rejectWithCaughtException(vm, scope);
}

void GlobalObject::compileStreaming(JSGlobalObject* globalObject, JSC::JSPromise* promise, JSC::JSValue source, std::optional<JSC::WebAssemblyCompileOptions>&& compileOptions)
{
    handleResponseOnStreamingAction(globalObject, promise, source, JSC::Wasm::CompilerMode::Validation, nullptr, WTF::move(compileOptions));
}

void GlobalObject::instantiateStreaming(JSGlobalObject* globalObject, JSC::JSPromise* promise, JSC::JSValue source, JSC::JSObject* importObject, std::optional<JSC::WebAssemblyCompileOptions>&& compileOptions)
{
    handleResponseOnStreamingAction(globalObject, promise, source, JSC::Wasm::CompilerMode::FullCompile, importObject, WTF::move(compileOptions));
}
#endif // ENABLE(WEBASSEMBLY)

JSFunction* GlobalObject::thenable(Zig::FFIFunction handler)
{
    auto& vm = this->vm();
    JSC::TaggedNativeFunction nativeFunction = JSC::toTagged(handler);
    for (auto& slot : m_thenables) {
        JSFunction* function = slot.get();
        if (!function) {
            function = JSC::JSFunction::create(vm, this, 2, String(), handler, ImplementationVisibility::Public);
            slot.set(vm, this, function);
            return function;
        }
        if (function->nativeFunction() == nativeFunction)
            return function;
    }
    return JSC::JSFunction::create(vm, this, 2, String(), handler, ImplementationVisibility::Public);
}

Ref<NapiEnv> GlobalObject::makeNapiEnv(const napi_module& mod)
{
    m_napiEnvs.append(NapiEnv::create(this, mod));
    return m_napiEnvs.last();
}

napi_env GlobalObject::makeNapiEnvForFFI()
{
    auto out = makeNapiEnv(napi_module {
        .nm_version = 9,
        .nm_flags = 0,
        .nm_filename = "ffi://",
        .nm_register_func = nullptr,
        .nm_modname = "[ffi]",
        .nm_priv = nullptr,
        .reserved = {},
    });
    return &out.leakRef();
}

// `bun test --isolate`: the old global is about to be gcUnprotect()'d and
// collected, but its NapiEnvs may outlive it — GC-enqueued NapiFinalizerTasks
// hold Ref<NapiEnv> and run on the event loop while loading the *next* file.
// NapiEnv::m_globalObject is a raw pointer; Finalizer.run opens a
// NapiHandleScope through it, which writes m_currentHandleScopeImpl on the
// dead old global and trips `ASSERT(isMarked(cell))` in
// Heap::addToRememberedSet (release: the concurrent marker later visits it and
// segfaults at offset 0x68/0xD0). Retarget every env to the new global and
// take ownership of the refs so ~GlobalObject on the old one doesn't drop
// them — the envs stay valid for late finalizers and for the process-exit
// cleanup hooks in rare_data.cleanup_hooks (which hold raw NapiEnv* in .ctx).
void GlobalObject::adoptNapiEnvsForTestIsolation(GlobalObject* oldGlobal)
{
    if (oldGlobal->m_napiEnvs.isEmpty())
        return;
    for (auto& env : oldGlobal->m_napiEnvs)
        env->retargetGlobalObject(this);
    // Ref<NapiEnv> is move-only; the rvalue appendVector overload moves each
    // element out, and we make the source explicitly empty afterwards so
    // ~GlobalObject on the old cell is a no-op here.
    m_napiEnvs.appendVector(std::exchange(oldGlobal->m_napiEnvs, {}));
}

extern "C" void Bun__InspectorConnection__disconnectAllOnExit(Zig::GlobalObject*);
extern "C" void Bun__InspectorConnection__retireForTestIsolation(Zig::GlobalObject*);

void GlobalObject::prepareForDestruction()
{
    auto& vm = this->vm();
    auto* context = m_scriptExecutionContext.ptr();

    // Whatever was queued before exit began does not resurrect during teardown: process.exit()
    // runs 'exit' handlers and nothing after them (Node), and a worker's stop phase dispatches
    // close events, not stale microtasks. Anything the stop phase itself queues drains with it.
    vm.defaultMicrotaskQueue().clear();
    if (auto* nextTickQueue = m_nextTickQueue.get())
        nextTickQueue->discard(vm);

    // Tell cross-thread posters not to bother from here (what still lands is queued and released
    // unrun by the teardown, or refused once the VM handle closes). DeferredWorkTimer is fenced
    // separately because finalizers during the final collection and ~VM both reach scheduleWorkSoon().
    context->markTerminating();
    WebCore::clientData(vm)->deferredWorkTimer.markShuttingDown();
    // The collections of the teardown are no 'gc' performance entries.
    if (auto gcPerformanceEntries = std::exchange(WebCore::clientData(vm)->gcPerformanceEntries, nullptr))
        gcPerformanceEntries->stop();

    // WorkerOrWorkletGlobalScope::prepareForDestruction(): stop every active object (workers are
    // asked to terminate, ports/channels/sockets close without dispatching) and strip listeners,
    // while script can still run.
    context->prepareForDestruction(this);
}

void GlobalObject::clearDOMGuardedObjects()
{
    // No lock: clear() takes the GC lock itself when it removes the entry (JSDOMGlobalObject).
    auto guardedObjectsCopy = m_guardedObjects;
    for (auto& guarded : guardedObjectsCopy)
        guarded->clear();
}

void GlobalObject::forbidExecution()
{
    auto& vm = this->vm();

    // MicrotaskQueue references Heap.
    vm.defaultMicrotaskQueue().clear();

    // Drop the module registry and require() cache so module-level bindings become unreachable
    // for the final collection (their ExternalStringImpl deallocators must run before ~VM).
    {
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        this->clearModuleRegistry();
        scope.clearException();
    }

    // WorkerOrWorkletScriptController::forbidExecution() + scheduleExecutionTermination(): no script
    // past this point. executionForbidden is what the native→JS boundary (Bun__JSValue__call,
    // event listeners via isJSExecutionForbidden) and JSC's microtask drain consult; the
    // termination request unwinds anything JSC enters internally, which needs the exception
    // object to exist (a main-thread VM never materialized it before this).
    JSC::DeferGCForAWhile deferGC(vm);
    vm.ensureTerminationException();
    vm.setExecutionForbidden();
    vm.setHasTerminationRequest();
}

extern "C" void Bun__GlobalObject__clearExceptionsForExit(Zig::GlobalObject* globalObject)
{
    // Whatever unwound script to reach the exit sequence — the stop trap (a termination
    // request/exception) or an ordinary exception thrown across process.exit() — is spent;
    // the native teardown that follows must not trip over it (Node's EmitProcessExit runs
    // under a TryCatch for the same reason).
    auto& vm = globalObject->vm();
    vm.clearHasTerminationRequest();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    if (scope.exception())
        scope.clearException();
}

static void destroyVM(JSC::VM& vm)
{
    auto identifier = vm.identifier();
    // Its sources hold JSC::Weak handles, and the heap would drop it behind their blocks.
    Bun::stopSamplingHeap(vm);
    Bun::leaveCellCage();
    vm.heap.collectNow(JSC::Sync, JSC::CollectionScope::Full);
    // Every JSLockHolder still on the native stack (process.exit() from inside a JS callback,
    // the worker thread's manual API lock) holds a RefPtr<VM> that will never destruct because
    // this path does not return through them; release on their behalf so ~VM — and with it
    // Heap::lastChanceToFinalize — actually runs here.
    for (uint32_t n = vm.refCount(); n > 1; --n)
        vm.derefSuppressingSaferCPPChecking();
    vm.derefSuppressingSaferCPPChecking();
    Bun::DLHandleMap::singleton().vmDestroyed(identifier);
}

extern "C" void Zig__GlobalObject__prepareForDestruction(Zig::GlobalObject* globalObject)
{
    globalObject->prepareForDestruction();
}

extern "C" void Zig__GlobalObject__forbidExecution(Zig::GlobalObject* globalObject)
{
    globalObject->forbidExecution();
}

void GlobalObject::addDerivedRealm(JSC::JSGlobalObject* realm)
{
    if (!isBunTest)
        return;
    if (m_derivedRealms.size() == m_derivedRealms.capacity())
        m_derivedRealms.removeAllMatching([](auto& derived) { return !derived; });
    m_derivedRealms.append(JSC::Weak<JSC::JSGlobalObject>(realm));
}

static void stopActiveDOMObjectsOfDerivedRealms(Zig::GlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    for (size_t i = 0; i < globalObject->m_derivedRealms.size(); ++i) {
        JSC::Strong<JSC::JSGlobalObject> derived(vm, globalObject->m_derivedRealms[i].get());
        if (auto* shadowRealm = dynamicDowncast<Zig::GlobalObject>(derived.get()))
            shadowRealm->scriptExecutionContext()->prepareForDestruction(shadowRealm);
    }
}

static void retireDerivedRealms(Zig::GlobalObject* globalObject)
{
    auto* gcPerformanceEntries = WebCore::clientData(globalObject->vm())->gcPerformanceEntries.get();
    for (auto& derived : std::exchange(globalObject->m_derivedRealms, {})) {
        if (!derived)
            continue;
        derived->setMicrotaskRunnability(JSC::QueuedTaskResult::Discard);
        // Nothing disconnects the 'gc' observers of a retired realm.
        if (gcPerformanceEntries)
            gcPerformanceEntries->setListener(derived.get(), nullptr);
    }
}

// `bun test --isolate`: the file that just finished is being retired on a live VM. Its contexts'
// workers, ports, channels and sockets are stopped before anything else of the file is swept.
extern "C" void Zig__GlobalObject__stopActiveDOMObjectsForTestIsolation(Zig::GlobalObject* globalObject)
{
    Bun::retireWebViewsForTestIsolation(globalObject);
    globalObject->scriptExecutionContext()->prepareForDestruction(globalObject);
    stopActiveDOMObjectsOfDerivedRealms(globalObject);
}

// `bun test --isolate`: JSC drops microtasks queued against the finished file's realm from here on
// (as WebCore does for a stopped document), and the realm reports ScriptExecutionStatus::Stopped so
// its deferred work (FinalizationRegistry cleanup, wasm completions) is dropped too. Work the file
// left in flight cannot resume its script.
extern "C" void Zig__GlobalObject__retireForTestIsolation(Zig::GlobalObject* globalObject)
{
    globalObject->setMicrotaskRunnability(JSC::QueuedTaskResult::Discard);
    Bun__InspectorConnection__retireForTestIsolation(globalObject);
    // Again, to catch realms that close handlers created since the first pass.
    stopActiveDOMObjectsOfDerivedRealms(globalObject);
    retireDerivedRealms(globalObject);
    // As for a derived realm. What the finished file collected is also not for the observers of the next file.
    if (auto* gcPerformanceEntries = WebCore::clientData(globalObject->vm())->gcPerformanceEntries.get()) {
        gcPerformanceEntries->setListener(globalObject, nullptr);
        gcPerformanceEntries->discardRecords();
    }
}

// `bun test --isolate=modules`: the global object is kept, but realms the finished file created from it are retired.
extern "C" void Zig__GlobalObject__retireDerivedRealmsForTestIsolation(Zig::GlobalObject* globalObject)
{
    Bun::retireWebViewsForTestIsolation(globalObject);
    stopActiveDOMObjectsOfDerivedRealms(globalObject);
    retireDerivedRealms(globalObject);
    // The global object stays, and so does its listener. What the finished file collected is not for the observers of the next file.
    if (auto* gcPerformanceEntries = WebCore::clientData(globalObject->vm())->gcPerformanceEntries.get())
        gcPerformanceEntries->discardRecords();
}

extern "C" bool Bun__JSValue__isFromRetiredTestIsolationRealm(JSC::EncodedJSValue encodedValue)
{
    return Bun::isFromRetiredTestIsolationRealm(JSC::JSValue::decode(encodedValue));
}

extern "C" void Zig__GlobalObject__destructOnExit(Zig::GlobalObject* globalObject)
{
    BUN_BEGIN_REMOVABLE_ENTRY_POINT(Worker, Abort, void)
    auto& vm = JSC::getVM(globalObject);
    ASSERT(globalObject->scriptExecutionContext()->isStopped());
    vm.entryScope = nullptr;
    Ref context = *globalObject->scriptExecutionContext();
    Ref<WTF::RunLoop> runLoop = vm.runLoop();

    Bun__InspectorConnection__disconnectAllOnExit(globalObject);
    // Deferred promises (DOMGuardedObject) hold JSC::Weak handles, which are cleared with the heap
    // alive — WebCore's ~WorkerOrWorkletScriptController does the same right before its VM goes.
    globalObject->clearDOMGuardedObjects();
    gcUnprotect(globalObject);
    globalObject = nullptr;

    destroyVM(vm);
    runLoop->threadWillExit();
    // `context` is released here, after ~VM, instead of from inside a GC destructor.
    BUN_END_REMOVABLE_ENTRY_POINT
}

// As Node runs its worker bootstrap before user code.
extern "C" JSC::EncodedJSValue Bun__loadNodeWorkerThreadsModule(JSC::JSGlobalObject* lexicalGlobalObject, bool isModuleHooksThread)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    BUN_LOAD_INTERNAL_MODULE(globalObject, NodeWorkerThreads, "native:Bindgen:Worker.bind.ts:nodeWorkerConstructor");
    RETURN_IF_EXCEPTION(scope, {});
    if (!isModuleHooksThread) [[likely]]
        return JSValue::encode(jsUndefined());
    RELEASE_AND_RETURN(scope, JSValue::encode(Bun::setUpModuleHooksThread(globalObject)));
}

extern "C" bool Bun__Node__hasExperimentalWebWorker(JSC::JSGlobalObject*);

// Empty without --experimental-web-worker.
extern "C" JSC::EncodedJSValue Bun__constructExperimentalWebWorker(JSC::JSGlobalObject* globalObject, JSC::CallFrame* callFrame)
{
    if (globalObject->vm().hasCompiledCode() || JSC::isFeatureRemoved(Bun::Feature::Tools) || !Bun__Node__hasExperimentalWebWorker(defaultGlobalObject(globalObject))) [[likely]]
        return {};
    MarkedArgumentBuffer arguments;
    for (JSValue argument : { callFrame->newTarget(), callFrame->argument(0), callFrame->argument(1) })
        arguments.append(argument);
    return JSValue::encode(Bun::callInternalModuleExport(globalObject, Bun::InternalModuleRegistry::InternalWorkerWeb, "construct"_s, arguments));
}

extern "C" void WebWorker__teardownJSCVM(Zig::GlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    ASSERT(globalObject->scriptExecutionContext()->isStopped());
    Ref context = *globalObject->scriptExecutionContext();

    Bun__InspectorConnection__disconnectAllOnExit(globalObject);
    vm.deleteAllCode(JSC::DeleteAllCodeEffort::PreventCollectionAndDeleteAllCode);
    // See Zig__GlobalObject__destructOnExit.
    globalObject->clearDOMGuardedObjects();
    gcUnprotect(globalObject);
    globalObject = nullptr;

    destroyVM(vm);
}

#include "ZigGlobalObject.lut.h"

const JSC::ClassInfo GlobalObject::s_info = { "GlobalObject"_s, &Base::s_info, &bunGlobalObjectTable, nullptr,
    CREATE_METHOD_TABLE(GlobalObject) };

const JSC::ClassInfo NativeGlobals::s_info = { "NativeGlobals"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(NativeGlobals) };

bool NativeGlobals::getOwnPropertySlot(JSC::JSObject* object, JSC::JSGlobalObject* lexicalGlobalObject, JSC::PropertyName propertyName, JSC::PropertySlot& slot)
{
    if (Base::getOwnPropertySlot(object, lexicalGlobalObject, propertyName, slot))
        return true;

    const JSC::HashTableValue* entry = bunGlobalObjectTable.entry(propertyName);
    if (!entry)
        return false;

    auto& vm = JSC::getVM(lexicalGlobalObject);
    JSC::JSGlobalObject* globalObject = object->globalObject();
    char* fields = std::bit_cast<char*>(globalObject);
    JSValue value;
    if (entry->attributes() & PropertyAttribute::CellProperty)
        value = std::bit_cast<JSC::LazyCellProperty*>(fields + entry->lazyCellPropertyOffset())->get(globalObject);
    else if (entry->attributes() & PropertyAttribute::ClassStructure)
        value = std::bit_cast<JSC::LazyClassStructure*>(fields + entry->lazyClassStructureOffset())->constructor(globalObject);
    else if (entry->attributes() & PropertyAttribute::PropertyCallback)
        value = entry->lazyPropertyCallback()(vm, globalObject);
    else if (entry->attributes() & PropertyAttribute::Function)
        value = JSC::JSFunction::create(vm, globalObject, entry->functionLength(), String(propertyName.publicName()), entry->function(), JSC::ImplementationVisibility::Public, entry->intrinsic());
    if (!value)
        return false;

    object->putDirect(vm, propertyName, value, PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly);
    return Base::getOwnPropertySlot(object, lexicalGlobalObject, propertyName, slot);
}

} // namespace Zig

JSC::Structure* structureForNewTarget(JSC::JSGlobalObject* lexicalGlobalObject, JSC::JSValue newTarget, JSC::LazyClassStructure Zig::GlobalObject::* classStructure)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    if ((globalObject->*classStructure).constructor(globalObject) == newTarget) [[likely]]
        return (globalObject->*classStructure).get(globalObject);

    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    // The realm of newTarget can be a node:vm context, which is not a Zig::GlobalObject.
    auto* newTargetGlobalObject = defaultGlobalObject(JSC::getFunctionRealm(lexicalGlobalObject, newTarget.getObject()));
    RETURN_IF_EXCEPTION(scope, nullptr);
    RELEASE_AND_RETURN(scope, JSC::InternalFunction::createSubclassStructure(lexicalGlobalObject, newTarget.getObject(), (newTargetGlobalObject->*classStructure).get(newTargetGlobalObject)));
}
