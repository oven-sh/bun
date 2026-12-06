// ** WARNING **
// This header is included in nearly every file.
// Be very cautious of sticking your #include in this file
// or adding anything into this file other than LazyClassStructure or LazyProperty
// ** WARNING **
// TODO: rename this to BunGlobalObject
#pragma once

#ifndef ZIG_GLOBAL_OBJECT
#define ZIG_GLOBAL_OBJECT

namespace JSC {
class Structure;
class Identifier;
class LazyClassStructure;
class ScriptFetcher;
class ScriptFetchParameters;
class WebAssemblyCompileOptions;
enum class JSPromiseRejectionOperation : unsigned;
} // namespace JSC

namespace WebCore {
class MessagePort;
class ScriptExecutionContext;
class DOMGuardedObject;
class EventLoopTask;
class DOMWrapperWorld;
class GlobalEventScope;
class EventTarget;
class Performance;
class JSBuiltinInternalFunctions;
} // namespace WebCore

namespace Bun {
class InternalModuleRegistry;
class HandleScopeImpl;
class JSNextTickQueue;
class Process;
class SecureContextCache;
class GCProfilerObserver;
class ParsedModules;

struct ModuleGraphState;
} // namespace Bun

namespace v8 {
namespace shim {
class GlobalInternals;
} // namespace shim
} // namespace v8

namespace node {
struct node_module;
} // namespace node

#include "root.h"
#include "headers-handwritten.h"
#include <JavaScriptCore/TopExceptionScope.h>
#include <JavaScriptCore/JSGlobalObject.h>
#include <JavaScriptCore/JSTypeInfo.h>
#include <JavaScriptCore/Structure.h>
#include "DOMConstructors.h"
#include "DOMStructureSlot.h"
#include "BunPlugin.h"
#include "JSMockFunction.h"
#include "InternalModuleRegistry.h"
#include "headers-handwritten.h"
#include "BunMarkdownTagStrings.h"
#include "BunGlobalScope.h"
#include "RejectedPromiseQueue.h"
#include "DiagnosticsHook.h"
#include <js_native_api.h>
#include <node_api.h>
#include "Bindgen/AdditionsToGlobalObject.h"
#include "NativeModuleList.h"
#include "Path.h"
#include "streams/JSStreamsRuntime.h"

namespace Bun {
class JSCommonJSExtensions;
class InternalModuleRegistry;
class JSMockModule;
class JSMockFunction;
}

namespace WebCore {
class GlobalEventScope;
class EventTarget;
}

extern "C" void Bun__reportError(JSC::JSGlobalObject*, JSC::EncodedJSValue);
extern "C" void Bun__reportUnhandledError(JSC::JSGlobalObject*, JSC::EncodedJSValue);

extern "C" bool Bun__VirtualMachine__isShuttingDown(void* /* BunVM */);

namespace Zig {

class JSCStackTrace;

using DOMGuardedObjectSet = HashSet<WebCore::DOMGuardedObject*>;

class GlobalObject : public Bun::GlobalScope {
    using Base = Bun::GlobalScope;

public:
    // Move this to the front for better cache locality.
    void* m_bunVM;

    bool isShuttingDown() const
    {
        return Bun__VirtualMachine__isShuttingDown(m_bunVM);
    }

    static const JSC::ClassInfo s_info;
    // The one write hook that is not JSGlobalObject's own, GlobalScope::setPrototype(), leaves the decision to JSGlobalObject's.
    static constexpr unsigned StructureFlags = Base::StructureFlags | JSC::WriteHooksHonorImmutableProperties;
    static const JSC::GlobalObjectMethodTable& globalObjectMethodTable();

    template<typename, JSC::SubspaceAccess mode>
    static JSC::GCClient::IsoSubspace* subspaceFor(JSC::VM& vm)
    {
        if constexpr (mode == JSC::SubspaceAccess::Concurrently)
            return nullptr;
        return subspaceForImpl(vm);
    }
    static JSC::GCClient::IsoSubspace* subspaceForImpl(JSC::VM& vm);

    ~GlobalObject();
    static void destroy(JSC::JSCell*);

    static constexpr const JSC::ClassInfo* info() { return &s_info; }

    static JSC::Structure* createStructure(JSC::VM& vm);

    // Make binding code generation easier.
    GlobalObject* globalObject() { return this; }

    GlobalObject(JSC::VM& vm, JSC::Structure* structure, const JSC::GlobalObjectMethodTable*);
    GlobalObject(JSC::VM& vm, JSC::Structure* structure, uint32_t, const JSC::GlobalObjectMethodTable*);

    DOMGuardedObjectSet& guardedObjects() WTF_REQUIRES_LOCK(m_gcLock) { return m_guardedObjects; }

    const DOMGuardedObjectSet& guardedObjects() const WTF_IGNORES_THREAD_SAFETY_ANALYSIS
    {
        ASSERT(!Thread::mayBeGCThread());
        return m_guardedObjects;
    }
    DOMGuardedObjectSet& guardedObjects(NoLockingNecessaryTag) WTF_IGNORES_THREAD_SAFETY_ANALYSIS
    {
        ASSERT(!vm().heap.mutatorShouldBeFenced());
        return m_guardedObjects;
    }

    static GlobalObject* create(JSC::VM& vm, JSC::Structure* structure);
    static GlobalObject* create(JSC::VM& vm, JSC::Structure* structure, uint32_t scriptExecutionContextId);
    static GlobalObject* create(JSC::VM& vm, JSC::Structure* structure, const JSC::GlobalObjectMethodTable* methodTable);
    static GlobalObject* create(JSC::VM& vm, JSC::Structure* structure, uint32_t scriptExecutionContextId, const JSC::GlobalObjectMethodTable* methodTable);

    JSC::Structure* domStructure(WebCore::DOMStructureSlot slot) const
    {
        ASSERT(!Thread::mayBeGCThread());
        return m_domStructures[static_cast<size_t>(slot)].get();
    }
    JSC::Structure* setDOMStructure(WebCore::DOMStructureSlot slot, JSC::Structure* structure)
    {
        ASSERT(!m_domStructures[static_cast<size_t>(slot)]);
        m_domStructures[static_cast<size_t>(slot)].set(vm(), this, structure);
        didCreateDOMStructure(structure);
        return structure;
    }
    void didCreateDOMStructure(JSC::Structure*);
    void didCreateDOMConstructor(JSC::JSObject*);
    const WebCore::DOMConstructors& constructors() const
    {
        ASSERT(!Thread::mayBeGCThread());
        return *m_constructors;
    }

    WebCore::DOMWrapperWorld& world() { return m_world.get(); }

    DECLARE_VISIT_CHILDREN;
    template<typename Visitor> void visitAdditionalChildrenInGCThread(Visitor&);
    template<typename Visitor> static void visitOutputConstraints(JSCell*, Visitor&);

    WebCore::ScriptExecutionContext* scriptExecutionContext() const;
    // The context that owns what the running script opens: that of the Bun.ModuleGraph whose
    // context it runs in, else this global's own.
    WebCore::ScriptExecutionContext* currentScriptExecutionContext();

    WebCore::DOMConstructors& constructors() { return *m_constructors; }

    Lock& gcLock() WTF_RETURNS_LOCK(m_gcLock) { return m_gcLock; }

    void clearDOMGuardedObjects();

    static void reportUncaughtExceptionAtEventLoop(JSGlobalObject*, JSC::Exception*);
#if !defined(BUN_DISABLE_SHADOW_REALM)
    static JSGlobalObject* deriveShadowRealmGlobalObject(JSGlobalObject* globalObject);
#endif
    static JSC::JSPromise* moduleLoaderImportModule(JSGlobalObject*, JSC::JSModuleLoader*, JSC::JSString* moduleNameValue, RefPtr<JSC::ScriptFetchParameters>, const JSC::SourceOrigin&, bool deferred);
    static JSC::Identifier moduleLoaderResolve(JSGlobalObject*, JSC::JSModuleLoader*, JSC::JSValue key, JSC::JSValue referrer, RefPtr<JSC::ScriptFetcher>, bool useImportMap);
    static JSC::JSPromise* moduleLoaderFetch(JSGlobalObject*, JSC::JSModuleLoader*, JSC::JSValue key, const WTF::String& referrer, RefPtr<JSC::ScriptFetchParameters>, RefPtr<JSC::ScriptFetcher>);
    static JSC::JSObject* moduleLoaderCreateImportMetaProperties(JSGlobalObject*, JSC::JSModuleLoader*, JSC::JSValue key, JSC::JSModuleRecord*, RefPtr<JSC::ScriptFetcher>);
    static JSC::JSValue moduleLoaderEvaluate(JSGlobalObject*, JSC::JSModuleLoader*, JSValue key, JSValue moduleRecordValue, RefPtr<JSC::ScriptFetcher>, JSValue sentValue, JSValue resumeMode);
#if ENABLE(WEBASSEMBLY)
    static void compileStreaming(JSGlobalObject*, JSC::JSPromise*, JSC::JSValue source, std::optional<JSC::WebAssemblyCompileOptions>&&);
    static void instantiateStreaming(JSGlobalObject*, JSC::JSPromise*, JSC::JSValue source, JSC::JSObject* importObject, std::optional<JSC::WebAssemblyCompileOptions>&&);
#endif

    static ScriptExecutionStatus scriptExecutionStatus(JSGlobalObject*, JSObject*);
    static void promiseRejectionTracker(JSGlobalObject*, JSC::JSPromise*, JSC::JSPromiseRejectionOperation);
    JSC::Structure* FFIFunctionStructure() const { return m_JSFFIFunctionStructure.getInitializedOnMainThread(this); }
    JSC::Structure* NapiClassStructure() const { return m_NapiClassStructure.getInitializedOnMainThread(this); }

    JSC::JSObject* KeyObject() const { return m_JSKeyObjectClassStructure.constructorInitializedOnMainThread(this); }
    JSC::JSValue KeyObjectPrototype() const { return m_JSKeyObjectClassStructure.prototypeInitializedOnMainThread(this); }

    JSC::JSObject* JSBufferConstructor() const { return m_JSBufferClassStructure.constructorInitializedOnMainThread(this); }
    JSC::JSValue JSBufferPrototype() const { return m_JSBufferClassStructure.prototypeInitializedOnMainThread(this); }
    JSC::Structure* JSBufferSubclassStructure() const { return m_JSBufferSubclassStructure.getInitializedOnMainThread(this); }
    JSC::Structure* JSResizableOrGrowableSharedBufferSubclassStructure() const { return m_JSResizableOrGrowableSharedBufferSubclassStructure.getInitializedOnMainThread(this); }

    JSC::Structure* JSStringDecoderStructure() const { return m_JSStringDecoderClassStructure.getInitializedOnMainThread(this); }
    JSC::JSObject* JSStringDecoder() const { return m_JSStringDecoderClassStructure.constructorInitializedOnMainThread(this); }
    JSC::JSValue JSStringDecoderPrototype() const { return m_JSStringDecoderClassStructure.prototypeInitializedOnMainThread(this); }

    JSC::JSObject* JSFFICStringConstructor() const { return m_JSFFICStringConstructor.getInitializedOnMainThread(this); }

    JSC::Structure* JSModuleGraphStructure() const { return m_JSModuleGraphClassStructure.getInitializedOnMainThread(this); }
    JSC::JSObject* JSModuleGraphConstructor() const { return m_JSModuleGraphClassStructure.constructorInitializedOnMainThread(this); }

    JSC::Structure* NodeVMScriptStructure() const { return m_NodeVMScriptClassStructure.getInitializedOnMainThread(this); }
    JSC::JSObject* NodeVMScript() const { return m_NodeVMScriptClassStructure.constructorInitializedOnMainThread(this); }
    JSC::JSValue NodeVMScriptPrototype() const { return m_NodeVMScriptClassStructure.prototypeInitializedOnMainThread(this); }

    JSC::Structure* NodeVMSourceTextModuleStructure() const { return m_NodeVMSourceTextModuleClassStructure.getInitializedOnMainThread(this); }
    JSC::JSObject* NodeVMSourceTextModule() const { return m_NodeVMSourceTextModuleClassStructure.constructorInitializedOnMainThread(this); }

    JSC::Structure* NodeVMSyntheticModuleStructure() const { return m_NodeVMSyntheticModuleClassStructure.getInitializedOnMainThread(this); }
    JSC::JSObject* NodeVMSyntheticModule() const { return m_NodeVMSyntheticModuleClassStructure.constructorInitializedOnMainThread(this); }

    WebCore::JSStreamsRuntime* streamsRuntime() { return &m_streamsRuntime; }
    JSC::JSMap* requireMap() const { return m_requireMap.getInitializedOnMainThread(this); }
    // The JSC module loader registry is no longer a JS Map. Use
    // moduleLoader()->registryEntry(key) / moduleMap() / removeEntry(key) /
    // clearAll() instead.

    JSC::Structure* callSiteStructure() const { return m_callSiteStructure.getInitializedOnMainThread(this); }

    JSC::Structure* utilInspectOptionsStructure() const { return m_utilInspectOptionsStructure.getInitializedOnMainThread(this); }
    // These two return nullptr with an exception pending if internal/util/inspect fails to load.
    JSC::JSFunction* utilInspectFunction();
    JSC::JSFunction* utilInspectStylizeColorFunction();
    JSC::JSFunction* utilInspectStylizeNoColorFunction() const { return m_utilInspectStylizeNoColorFunction.getInitializedOnMainThread(this); }

    JSC::JSFunction* wasmStreamingConsumeStreamFunction() const { return m_wasmStreamingConsumeStreamFunction.getInitializedOnMainThread(this); }

    JSObject* requireFunctionUnbound() const { return m_requireFunctionUnbound.getInitializedOnMainThread(this); }
    JSObject* requireResolveFunctionUnbound() const { return m_requireResolveFunctionUnbound.getInitializedOnMainThread(this); }
    Bun::InternalModuleRegistry* internalModuleRegistry() const { return m_internalModuleRegistry.getInitializedOnMainThread(this); }

    JSObject* processBindingBuffer() const { return m_processBindingBuffer.getInitializedOnMainThread(this); }
    JSObject* processBindingConstants() const { return m_processBindingConstants.getInitializedOnMainThread(this); }
    JSObject* processBindingFs() const { return m_processBindingFs.getInitializedOnMainThread(this); }
    JSObject* processBindingHTTPParser() const { return m_processBindingHTTPParser.getInitializedOnMainThread(this); }

    JSObject* lazyRequireCacheObject();
    Bun::JSCommonJSExtensions* lazyRequireExtensionsObject() const { return m_lazyRequireExtensionsObject.getInitializedOnMainThread(this); }
    JSC::JSFunction* modulePrototypeUnderscoreCompileFunction() const { return m_modulePrototypeUnderscoreCompileFunction.getInitializedOnMainThread(this); }
    JSC::JSFunction* requireESMFromHijackedExtension() const { return m_commonJSRequireESMFromHijackedExtensionFunction.getInitializedOnMainThread(this); }

    JSObject* lazyTestModuleObject() const { return m_lazyTestModuleObject.getInitializedOnMainThread(this); }
    Structure* CommonJSModuleObjectStructure() const { return m_commonJSModuleObjectStructure.getInitializedOnMainThread(this); }
    Structure* JSSocketAddressDTOStructure() const { return m_JSSocketAddressDTOStructure.getInitializedOnMainThread(this); }
    Structure* JSReactElementStructure() const { return m_JSReactElementStructure.getInitializedOnMainThread(this); }
    Structure* JSMarkdownListItemMetaStructure() const { return m_JSMarkdownListItemMetaStructure.getInitializedOnMainThread(this); }
    Structure* JSMarkdownListMetaStructure() const { return m_JSMarkdownListMetaStructure.getInitializedOnMainThread(this); }
    Structure* JSMarkdownCellMetaStructure() const { return m_JSMarkdownCellMetaStructure.getInitializedOnMainThread(this); }
    Structure* JSMarkdownLinkMetaStructure() const { return m_JSMarkdownLinkMetaStructure.getInitializedOnMainThread(this); }
    Structure* ImportMetaObjectStructure() const { return m_importMetaObjectStructure.getInitializedOnMainThread(this); }
    Structure* ImportMetaBakeObjectStructure() const { return m_importMetaBakeObjectStructure.getInitializedOnMainThread(this); }
    Structure* AsyncContextFrameStructure() const { return m_asyncBoundFunctionStructure.getInitializedOnMainThread(this); }

    JSWeakMap* vmModuleContextMap() const { return m_vmModuleContextMap.getInitializedOnMainThread(this); }

    // Made with the first Bun.ModuleGraph (ModuleGraph.cpp).
    bool hasModuleGraphs() const { return !!m_moduleGraphs; }
    // The shape of an async-context frame that names a Bun.ModuleGraph (ModuleGraph.cpp).
    JSC::Structure* moduleGraphFrameStructure() const { return m_moduleGraphFrameStructure.getInitializedOnMainThread(this); }

    Structure* NapiExternalStructure() const { return m_NapiExternalStructure.getInitializedOnMainThread(this); }
    Structure* NapiPrototypeStructure() const { return m_NapiPrototypeStructure.getInitializedOnMainThread(this); }
    Structure* HandleScopeImplStructure() const { return m_HandleScopeImplStructure.getInitializedOnMainThread(this); }
    Structure* NapiTypeTagStructure() const { return m_NapiTypeTagStructure.getInitializedOnMainThread(this); }
    Structure* NativePromiseContextStructure() const { return m_NativePromiseContextStructure.getInitializedOnMainThread(this); }

    Structure* JSSQLStatementStructure() const { return m_JSSQLStatementStructure.getInitializedOnMainThread(this); }
    Structure* JSSQLDatabaseStructure() const { return m_JSSQLDatabaseStructure.getInitializedOnMainThread(this); }

    v8::shim::GlobalInternals* V8GlobalInternals() const { return m_V8GlobalInternals.getInitializedOnMainThread(this); }

    bool hasProcessObject() const { return m_processObject.isInitialized(); }

    RefPtr<WebCore::Performance> performance();
    WebCore::Performance* existingPerformance() const { return m_performance.get(); }

    // VM teardown, in order: forbidExecution() (clear microtasks and module caches, forbid script,
    // request termination) -> prepareForDestruction() (fence cross-thread producers, stop every
    // ActiveDOMObject, strip listeners) -> the caller's own sweeps and child joins.
    void prepareForDestruction();
    void forbidExecution();

    Bun::Process* processObject() const { return m_processObject.getInitializedOnMainThread(this); }
    // Returns null with an exception pending if building it throws. A failure isn't cached.
    JSC::JSObject* processEnvObject();
    JSC::JSObject* bunObject() const { return m_bunObject.getInitializedOnMainThread(this); }

    uint8_t drainMicrotasks();
    // With no script on the stack, makes the event loop's async context current: at a checkpoint, and where the host begins a load.
    void resetAsyncContextAtEventLoop(JSC::VM&);

    bool hasRejectedPromises() const { return !m_aboutToBeNotifiedRejectedPromises.isEmpty(); }
    void handleRejectedPromises()
    {
        if (hasRejectedPromises()) [[unlikely]]
            reportRejectedPromises();
    }
    void reportRejectedPromises();
    uint32_t idOfRejectionBeingReported() const { return m_aboutToBeNotifiedRejectedPromises.idBeingReported(); }
    size_t holdRejectedPromises() { return m_aboutToBeNotifiedRejectedPromises.hold(this); }
    void releaseRejectedPromises(size_t mark) { m_aboutToBeNotifiedRejectedPromises.release(this, mark); }
    ALWAYS_INLINE void* bunVM() const { return m_bunVM; }
    bool isThreadLocalDefaultGlobalObject = false;

    JSObject* subtleCrypto() { return m_subtleCryptoObject.getInitializedOnMainThread(this); }

    WebCore::EventTarget& eventTarget();

    Ref<Bun::GlobalEventScope> globalEventScope;
    RefPtr<WebCore::MessagePort> m_nodeParentPort;
    bool m_nodeWorkerEntrySettled { false };

    void resetOnEachMicrotaskTick();

    // The function to hand to a promise for `handler`, one for each handler in a realm.
    JSFunction* thenable(SYSV_ABI EncodedJSValue (*handler)(JSC::JSGlobalObject* arg0, JSC::CallFrame* arg1));

    double INSPECT_MAX_BYTES = 50;
    bool isInsideErrorPrepareStackTraceCallback = false;
    // Set for an object of another realm, and for what a node:vm script threw once its `timeout` or `breakOnSigint` has ended.
    bool readsStackHeaderWithoutScript = false;

    template<typename T>
    using LazyPropertyOfGlobalObject = LazyProperty<JSGlobalObject, T>;

    // Filled from the front. A handler that finds it full gets a new function each time.
    using ThenablesArray = std::array<WriteBarrier<JSFunction>, 57>;
    // Native module default-export cache so require(id) === (await import(id)).default.
    // Visited via FOR_EACH_GLOBALOBJECT_GC_MEMBER's std::array<WriteBarrier> overload.
    using NativeModuleDefaultsArray = std::array<WriteBarrier<JSObject>, NativeModuleDefaultSlotCount>;
    WriteBarrier<JSObject>& nativeModuleDefaultObject(NativeModuleDefaultSlot slot)
    {
        return m_nativeModuleDefaults[static_cast<size_t>(slot)];
    }

    // Null while there are no module.registerHooks() or module.register() hooks.
    JSObject* moduleHooks() const { return m_moduleHooks.get(); }
    void setModuleHooks(JSObject* hooks)
    {
        m_moduleHooks.setMayBeNull(vm(), this, hooks);
        hasHadModuleHooks = true;
    }
    bool hasHadModuleHooks { false };
    bool isModuleHooksThread { false };
    bool isShadowRealmLikeNode { false };
    // process.moduleLoadList, once it has been read.
    JSC::Weak<JSC::JSArray> m_moduleLoadList;
    Bun::ParsedModules* parsedModules { nullptr };
    bool hasWarnedAboutModuleParent { false };
    uint16_t remainingChecksOfBufferConstructorCaller { 10000 };
    struct {
        RefPtr<JSC::ArrayBuffer> memory;
        size_t used { 0 };
    } alignedBufferPool;
    bool nextResolutionSkipsModuleHooks { false };
    // What `bun:main` imports. Only as `node`.
    String keyOfEntryPoint;

    using DiagnosticsHooksArray = std::array<WriteBarrier<JSObject>, static_cast<size_t>(Bun::DiagnosticsHook::Count)>;
    // Null while nobody is subscribed.
    JSObject* diagnosticsHook(Bun::DiagnosticsHook hook) const { return m_diagnosticsHooks[static_cast<size_t>(hook)].get(); }
    void setDiagnosticsHook(Bun::DiagnosticsHook hook, JSObject* function) { m_diagnosticsHooks[static_cast<size_t>(hook)].setMayBeNull(vm(), this, function); }

    // Macro for doing something with each member of GlobalObject that has to be visited by the
    // garbage collector. To use, define a macro taking three arguments (visibility, type, and
    // name), pass it to FOR_EACH_GLOBALOBJECT_GC_MEMBER, and then undefine your macro:
    //
    // #define DO_SOMETHING_WITH_EACH_MEMBER(visibility, T, name) ...
    // FOR_EACH_GLOBALOBJECT_GC_MEMBER(DO_SOMETHING_WITH_EACH_MEMBER)
    // #undef DO_SOMETHING_WITH_EACH_MEMBER
    //
    // To add a new member, write e.g.
    //
    // /* comment */                            \
    // V(private, WriteBarrier<Thing>, m_thing) \
    //
    // If you're adding a member in the middle of existing ones, make sure to put a backslash at the
    // end of every line you add (even empty lines). This escapes the newline character, allowing
    // the macro to span multiple lines. For comments you will need to use /* */ instead of //;
    // otherwise, the backslash will be commented out. clang-format will automatically insert spaces
    // so that all the backslashes are vertically aligned.
    //
    // The most common types for these properties are `LazyPropertyOfGlobalObject<T>`,
    // `WriteBarrier<T>`, and `LazyClassStructure`. To use a new type, you'll need to:
    //
    // - Make sure the type can be written with no commas in its name. This is because a type with
    //   commas will count as two macro parameters instead of one. You can add a `using` declaration
    //   like above to create an alias for a complex template type without a comma.
    // - Make sure `visitGlobalObjectMember` in `ZigGlobalObject.cpp` can handle your type.
    //   Currently it has overloads to handle:
    //
    //     - any class with a `visit` method (this covers LazyProperty and LazyClassStructure)
    //     - `WriteBarrier` of any type
    //     - `std::unique_ptr` to any class with a `visit` method
    //     - `std::array` of any number of `WriteBarrier`s of any type
    //
    //   Most members should be WriteBarriers. If your class is a container of GC-owned objects but
    //   is not itself GC-owned, you can typically just add a `visit` method. This is what's done by
    //   JSMockModule, for instance. But if you've done something very exotic you might need to add
    //   a new overload of `visitGlobalObjectMember` so it understands your type.

#define FOR_EACH_GLOBALOBJECT_GC_MEMBER(V)                                                                   \
    V(public, Bun::Bindgen::AdditionsToGlobalObject, m_bindgenAdditions)                                     \
                                                                                                             \
    /* TODO: these should use LazyProperty */                                                                \
                                                                                                             \
    V(public, LazyPropertyOfGlobalObject<JSFunction>, m_moduleResolveFilenameFunction)                       \
    /* The user-assigned Module._resolveFilename value; require() throws if it is not callable. */           \
    V(public, WriteBarrier<JSC::Unknown>, m_moduleResolveFilenameOverride)                                   \
    V(public, WriteBarrier<JSC::Unknown>, m_moduleStat)                                                      \
    V(public, LazyPropertyOfGlobalObject<JSCell>, m_moduleRunMainFunction)                                   \
    V(public, LazyPropertyOfGlobalObject<JSFunction>, m_modulePrototypeUnderscoreCompileFunction)            \
    V(public, LazyPropertyOfGlobalObject<JSFunction>, m_commonJSRequireESMFromHijackedExtensionFunction)     \
    V(public, LazyPropertyOfGlobalObject<JSObject>, m_nodeModuleConstructor)                                 \
    V(public, LazyPropertyOfGlobalObject<Structure>, m_nodeModuleSourceMapEntryStructure)                    \
    V(public, LazyPropertyOfGlobalObject<Structure>, m_nodeModuleSourceMapOriginStructure)                   \
                                                                                                             \
    V(public, WriteBarrier<Bun::JSNextTickQueue>, m_nextTickQueue)                                           \
                                                                                                             \
    /* WriteBarrier<Unknown> m_JSBunDebuggerValue; */                                                        \
    V(private, ThenablesArray, m_thenables)                                                                  \
    V(private, NativeModuleDefaultsArray, m_nativeModuleDefaults)                                            \
    V(private, DiagnosticsHooksArray, m_diagnosticsHooks)                                                    \
    V(private, WriteBarrier<JSObject>, m_moduleHooks)                                                        \
                                                                                                             \
    /* Error.prepareStackTrace */                                                                            \
    V(public, WriteBarrier<JSC::Unknown>, m_errorConstructorPrepareStackTraceValue)                          \
    /* What module.getSourceMapsSupport() answered last. */                                                  \
    V(public, WriteBarrier<JSObject>, m_sourceMapsSupportObject)                                             \
                                                                                                             \
    /* The innermost open handle scope (Node-API or V8), where new napi_values and V8 handles are */         \
    /* created. You must not pass any napi_values back to a NAPI function without putting them in the */     \
    /* handle scope, as the NAPI function may move them off the stack, and they would then be collected. */  \
    V(public, JSC::WriteBarrier<Bun::HandleScopeImpl>, m_currentHandleScopeImpl)                             \
                                                                                                             \
    /* Supports getEnvironmentData() and setEnvironmentData(), and is cloned into newly-created */           \
    /* Workers. Initialized in createNodeWorkerThreadsBinding. */                                            \
    V(private, WriteBarrier<JSMap>, m_nodeWorkerEnvironmentData)                                             \
    /* setupMainThreadPort's drain callback; run once by WebWorker__entrySettled */                          \
    /* after entry-module evaluation. Stored here (not on globalThis) so user code can't clobber it. */      \
    V(private, WriteBarrier<JSObject>, m_nodeWorkerEntryEvaluatedHook)                                       \
    /* node:worker_threads worker: { stdin?, stdout, stderr } MessagePorts from the parent Worker; */        \
    /* process.stdin/stdout/stderr are built over these lazily (BunProcess.cpp constructStd*). */            \
    V(private, WriteBarrier<JSObject>, m_nodeWorkerStdioPorts)                                               \
    V(public, WriteBarrier<JSObject>, m_nodeWorkerErrorReporter)                                             \
    V(public, WriteBarrier<Symbol>, m_dependentSignalsSymbol)                                                \
    V(private, LazyPropertyOfGlobalObject<Structure>, m_moduleGraphFrameStructure)                           \
                                                                                                             \
    /* The original, unmodified Error.prepareStackTrace. */                                                  \
    /* */                                                                                                    \
    /* We set a default value for this to mimic Node.js behavior It is a */                                  \
    /* separate from the user-facing value so that we can tell if the user */                                \
    /* really set it or if it's just the default value. */                                                   \
    V(public, LazyPropertyOfGlobalObject<JSC::JSFunction>, m_errorConstructorPrepareStackTraceInternalValue) \
                                                                                                             \
    V(private, LazyPropertyOfGlobalObject<JSObject>, m_nodeErrorCache)                                       \
                                                                                                             \
    /* Used by napi_type_tag_object to associate a 128-bit type ID with JS objects. */                       \
    /* Should only use JSCell* keys and NapiTypeTag values. */                                               \
    V(private, LazyPropertyOfGlobalObject<JSC::JSWeakMap>, m_napiTypeTags)                                   \
                                                                                                             \
    /* owner -> Map of the weak event listeners that it keeps alive (JSEventListener::retainByWeakOwner) */  \
    V(private, LazyPropertyOfGlobalObject<JSC::JSWeakMap>, m_weakEventListenerOwners)                        \
                                                                                                             \
    V(public, Bun::JSMockModule, mockModule)                                                                 \
                                                                                                             \
    V(public, WriteBarrier<JSObject>, m_processEnvObject)                                                    \
    V(public, Bun::PathModule, m_pathModule)                                                                 \
                                                                                                             \
    V(public, LazyPropertyOfGlobalObject<Structure>, m_JSS3FileStructure)                                    \
    V(public, LazyPropertyOfGlobalObject<Structure>, m_JSFileStructure)                                      \
    V(public, LazyPropertyOfGlobalObject<Structure>, m_S3ErrorStructure)                                     \
    /* Set when the realm makes its first error of the class: see SQLError.cpp. */                           \
    V(public, WriteBarrier<Structure>, m_mySQLErrorStructure)                                                \
    V(public, WriteBarrier<Structure>, m_postgresErrorStructure)                                             \
                                                                                                             \
    V(public, JSC::LazyClassStructure, m_JSStatsClassStructure)                                              \
    V(public, JSC::LazyClassStructure, m_JSStatsBigIntClassStructure)                                        \
    V(public, JSC::LazyClassStructure, m_JSStatFSClassStructure)                                             \
    V(public, JSC::LazyClassStructure, m_JSStatFSBigIntClassStructure)                                       \
    V(public, JSC::LazyClassStructure, m_JSDirentClassStructure)                                             \
                                                                                                             \
    V(private, std::unique_ptr<WebCore::JSBuiltinInternalFunctions>, m_builtinInternalFunctions)             \
    V(private, std::unique_ptr<WebCore::DOMConstructors>, m_constructors)                                    \
    V(private, Bun::MarkdownTagStrings, m_markdownTagStrings)                                                \
                                                                                                             \
    /* JSC's hashtable code-generator tries to access these properties, so we make them public. */           \
    /* However, we'd like it better if they could be protected. */                                           \
    V(private, LazyClassStructure, m_JSFFIFunctionStructure)                                                 \
                                                                                                             \
    V(private, LazyClassStructure, m_JSStringDecoderClassStructure)                                          \
    V(private, LazyClassStructure, m_JSModuleGraphClassStructure)                                            \
    V(private, LazyPropertyOfGlobalObject<JSObject>, m_JSFFICStringConstructor)                              \
    V(public, LazyClassStructure, m_JSDatabaseSyncClassStructure)                                            \
    V(public, LazyClassStructure, m_JSStatementSyncClassStructure)                                           \
    V(public, LazyClassStructure, m_JSStatementSyncIteratorClassStructure)                                   \
    V(public, LazyClassStructure, m_JSNodeSqliteSessionClassStructure)                                       \
    V(public, LazyClassStructure, m_JSNodeSqliteLimitsClassStructure)                                        \
    V(public, LazyClassStructure, m_JSNodeSqliteTagStoreClassStructure)                                      \
    V(public, LazyClassStructure, m_JSDynamicLibraryClassStructure)                                          \
    V(public, LazyPropertyOfGlobalObject<Structure>, m_nodeFFIFunctionStructure)                             \
    V(public, LazyPropertyOfGlobalObject<JSObject>, m_nodeFFILibrariesWithCallbacks)                         \
    V(private, LazyClassStructure, m_NapiClassStructure)                                                     \
    V(private, LazyClassStructure, m_callSiteStructure)                                                      \
    V(public, LazyClassStructure, m_JSBufferClassStructure)                                                  \
    V(public, LazyClassStructure, m_NodeVMScriptClassStructure)                                              \
    V(public, LazyClassStructure, m_NodeVMSourceTextModuleClassStructure)                                    \
    V(public, LazyClassStructure, m_NodeVMSyntheticModuleClassStructure)                                     \
    V(public, LazyClassStructure, m_JSX509CertificateClassStructure)                                         \
    V(public, LazyClassStructure, m_JSWebViewClassStructure)                                                 \
    V(public, LazyClassStructure, m_JSSignClassStructure)                                                    \
    V(public, LazyClassStructure, m_JSVerifyClassStructure)                                                  \
    V(public, LazyClassStructure, m_JSDiffieHellmanClassStructure)                                           \
    V(public, LazyClassStructure, m_JSDiffieHellmanGroupClassStructure)                                      \
    V(public, LazyClassStructure, m_JSHmacClassStructure)                                                    \
    V(public, LazyClassStructure, m_JSHashClassStructure)                                                    \
    V(public, LazyClassStructure, m_JSECDHClassStructure)                                                    \
    V(public, LazyClassStructure, m_JSCipherClassStructure)                                                  \
    V(public, LazyClassStructure, m_JSKeyObjectClassStructure)                                               \
    V(public, LazyClassStructure, m_JSSecretKeyObjectClassStructure)                                         \
    V(public, LazyPropertyOfGlobalObject<JSObject>, m_JSAsymmetricKeyObjectPrototype)                        \
    V(public, LazyClassStructure, m_JSPublicKeyObjectClassStructure)                                         \
    V(public, LazyClassStructure, m_JSPrivateKeyObjectClassStructure)                                        \
    V(public, LazyClassStructure, m_JSMIMEParamsClassStructure)                                              \
    V(public, LazyClassStructure, m_JSMIMETypeClassStructure)                                                \
                                                                                                             \
    V(public, LazyClassStructure, m_JSConnectionsListClassStructure)                                         \
    V(public, LazyClassStructure, m_JSV8SerializerClassStructure)                                            \
    V(public, LazyClassStructure, m_JSV8DeserializerClassStructure)                                          \
                                                                                                             \
    V(private, LazyPropertyOfGlobalObject<Structure>, m_jsonlParseResultStructure)                           \
    V(private, LazyPropertyOfGlobalObject<Structure>, m_pendingVirtualModuleResultStructure)                 \
    V(private, LazyPropertyOfGlobalObject<Structure>, m_JSSocketHandlersStructure)                           \
    V(private, LazyPropertyOfGlobalObject<JSFunction>, m_nativeMicrotaskTrampoline)                          \
    V(private, WriteBarrier<JSFunction>, m_utilInspectFunction)                                              \
    V(private, LazyPropertyOfGlobalObject<Structure>, m_utilInspectOptionsStructure)                         \
    V(private, WriteBarrier<JSFunction>, m_utilInspectStylizeColorFunction)                                  \
    V(private, LazyPropertyOfGlobalObject<JSFunction>, m_utilInspectStylizeNoColorFunction)                  \
    V(private, LazyPropertyOfGlobalObject<JSFunction>, m_wasmStreamingConsumeStreamFunction)                 \
    V(private, WebCore::JSStreamsRuntime, m_streamsRuntime)                                                  \
    V(private, LazyPropertyOfGlobalObject<JSMap>, m_requireMap)                                              \
    V(private, LazyPropertyOfGlobalObject<JSObject>, m_subtleCryptoObject)                                   \
    V(public, LazyPropertyOfGlobalObject<Structure>, m_JSBufferSubclassStructure)                            \
    V(private, LazyPropertyOfGlobalObject<Structure>, m_JSResizableOrGrowableSharedBufferSubclassStructure)  \
    V(private, LazyPropertyOfGlobalObject<JSWeakMap>, m_vmModuleContextMap)                                  \
    V(private, WriteBarrier<JSObject>, m_lazyRequireCacheObject)                                             \
    V(public, LazyPropertyOfGlobalObject<Bun::JSCommonJSExtensions>, m_lazyRequireExtensionsObject)          \
    V(private, LazyPropertyOfGlobalObject<JSObject>, m_lazyTestModuleObject)                                 \
    V(public, LazyPropertyOfGlobalObject<JSObject>, m_testMatcherUtilsObject)                                \
    /* Bun::LintHost, for the JavaScript plugins of `bun lint` */                                            \
    V(public, LazyPropertyOfGlobalObject<JSObject>, m_lintHost)                                              \
    V(private, LazyPropertyOfGlobalObject<Structure>, m_commonJSModuleObjectStructure)                       \
    V(private, LazyPropertyOfGlobalObject<Structure>, m_JSSocketAddressDTOStructure)                         \
    V(private, LazyPropertyOfGlobalObject<Structure>, m_JSReactElementStructure)                             \
    V(private, LazyPropertyOfGlobalObject<Structure>, m_JSMarkdownListItemMetaStructure)                     \
    V(private, LazyPropertyOfGlobalObject<Structure>, m_JSMarkdownListMetaStructure)                         \
    V(private, LazyPropertyOfGlobalObject<Structure>, m_JSMarkdownCellMetaStructure)                         \
    V(private, LazyPropertyOfGlobalObject<Structure>, m_JSMarkdownLinkMetaStructure)                         \
    V(private, LazyPropertyOfGlobalObject<Structure>, m_memoryFootprintStructure)                            \
    V(private, LazyPropertyOfGlobalObject<JSObject>, m_requireFunctionUnbound)                               \
    V(private, LazyPropertyOfGlobalObject<JSObject>, m_requireResolveFunctionUnbound)                        \
    V(private, LazyPropertyOfGlobalObject<Bun::InternalModuleRegistry>, m_internalModuleRegistry)            \
    V(private, LazyPropertyOfGlobalObject<JSObject>, m_processBindingBuffer)                                 \
    V(private, LazyPropertyOfGlobalObject<JSObject>, m_processBindingConstants)                              \
    V(private, LazyPropertyOfGlobalObject<JSObject>, m_processBindingFs)                                     \
    V(private, LazyPropertyOfGlobalObject<JSObject>, m_processBindingHTTPParser)                             \
    V(private, LazyPropertyOfGlobalObject<Structure>, m_importMetaObjectStructure)                           \
    V(private, LazyPropertyOfGlobalObject<Structure>, m_importMetaBakeObjectStructure)                       \
    V(private, LazyPropertyOfGlobalObject<Structure>, m_asyncBoundFunctionStructure)                         \
    V(public, LazyPropertyOfGlobalObject<JSC::JSObject>, m_JSDOMFileConstructor)                             \
    V(public, LazyPropertyOfGlobalObject<JSC::JSObject>, m_JSMIMEParamsConstructor)                          \
    V(public, LazyPropertyOfGlobalObject<JSC::JSObject>, m_JSMIMETypeConstructor)                            \
                                                                                                             \
    V(private, LazyPropertyOfGlobalObject<Structure>, m_NapiExternalStructure)                               \
    V(private, LazyPropertyOfGlobalObject<Structure>, m_NapiPrototypeStructure)                              \
    V(private, LazyPropertyOfGlobalObject<Structure>, m_HandleScopeImplStructure)                            \
    V(private, LazyPropertyOfGlobalObject<Structure>, m_NapiTypeTagStructure)                                \
    V(private, LazyPropertyOfGlobalObject<Structure>, m_NativePromiseContextStructure)                       \
                                                                                                             \
    V(private, LazyPropertyOfGlobalObject<Structure>, m_JSSQLStatementStructure)                             \
    V(private, LazyPropertyOfGlobalObject<Structure>, m_JSSQLDatabaseStructure)                              \
    V(private, LazyPropertyOfGlobalObject<v8::shim::GlobalInternals>, m_V8GlobalInternals)                   \
                                                                                                             \
    V(public, LazyPropertyOfGlobalObject<JSObject>, m_bunObject)                                             \
    V(public, LazyPropertyOfGlobalObject<JSObject>, m_cryptoObject)                                          \
    V(public, LazyPropertyOfGlobalObject<JSObject>, m_navigatorObject)                                       \
    V(public, LazyPropertyOfGlobalObject<JSObject>, m_performanceObject)                                     \
    V(public, LazyPropertyOfGlobalObject<Bun::Process>, m_processObject)                                     \
    V(public, LazyPropertyOfGlobalObject<CustomGetterSetter>, m_lazyStackCustomGetterSetter)                 \
    V(public, LazyPropertyOfGlobalObject<Structure>, m_ServerRouteListStructure)                             \
    V(public, LazyPropertyOfGlobalObject<Structure>, m_JSBunRequestStructure)                                \
    V(public, LazyPropertyOfGlobalObject<JSObject>, m_JSBunRequestParamsPrototype)                           \
                                                                                                             \
    V(public, LazyPropertyOfGlobalObject<JSObject>, m_bunStdin)                                              \
    V(public, LazyPropertyOfGlobalObject<JSObject>, m_bunStderr)                                             \
    V(public, LazyPropertyOfGlobalObject<JSObject>, m_bunStdout)                                             \
                                                                                                             \
    V(public, LazyPropertyOfGlobalObject<Structure>, m_JSNodeHTTPServerSocketStructure)                      \
    V(public, LazyPropertyOfGlobalObject<Symbol>, m_nodeVMDontContextify)                                    \
    V(public, LazyPropertyOfGlobalObject<Symbol>, m_nodeVMUseMainContextDefaultLoader)                       \
    V(public, LazyPropertyOfGlobalObject<JSFunction>, m_ipcSerializeFunction)                                \
    V(public, LazyPropertyOfGlobalObject<JSFunction>, m_ipcParseHandleFunction)                              \
    V(public, LazyPropertyOfGlobalObject<JSFunction>, m_ipcTagAdvancedBuffersFunction)                       \
    V(public, LazyPropertyOfGlobalObject<JSFunction>, m_ipcRestoreAdvancedBuffersFunction)

#define DECLARE_GLOBALOBJECT_GC_MEMBER(visibility, T, name) \
    visibility:                                             \
    T name;

    FOR_EACH_GLOBALOBJECT_GC_MEMBER(DECLARE_GLOBALOBJECT_GC_MEMBER)

#undef DECLARE_GLOBALOBJECT_GC_MEMBER

    // Ensure that everything below here has a consistent visibility instead of taking the
    // visibility of the last thing declared with FOR_EACH_GLOBALOBJECT_GC_MEMBER
public:
    // The switch that m_sourceMapsSupportObject was made from, as its three bits.
    uint8_t m_sourceMapsSupportObjectBits = 0;
    WTF::String m_moduleWrapperStart;
    WTF::String m_moduleWrapperEnd;

    // Store ALL napi module structs to defer calling nm_register_func until after dlopen completes
    // A single .node file can register multiple modules during static constructors
    WTF::Vector<napi_module> m_pendingNapiModules;

    // Store ALL V8 C++ module pointers to defer execution until after dlopen completes
    // A single .node file can register multiple V8 modules during static constructors
    WTF::Vector<node::node_module*> m_pendingV8Modules;

    JSObject* nodeErrorCache() const { return m_nodeErrorCache.getInitializedOnMainThread(this); }

    Structure* memoryFootprintStructure()
    {
        return m_memoryFootprintStructure.getInitializedOnMainThread(this);
    }

    JSFunction* nativeMicrotaskTrampoline() const { return m_nativeMicrotaskTrampoline.getInitializedOnMainThread(this); }

    String agentClusterID() const;
    static String defaultAgentClusterID();

    BunPlugin::OnLoad onLoadPlugins {};
    BunPlugin::OnResolve onResolvePlugins {};

    size_t reloadCount = 0;

    void reload();
    void clearModuleRegistry();

    JSC::Structure* jsonlParseResultStructure() { return m_jsonlParseResultStructure.get(this); }
    JSC::Structure* pendingVirtualModuleResultStructure() { return m_pendingVirtualModuleResultStructure.get(this); }
    JSC::Structure* JSSocketHandlersStructure() { return m_JSSocketHandlersStructure.get(this); }

    // We need to know if the napi module registered itself or we registered it.
    // To do that, we count the number of times we register a module.
    int napiModuleRegisterCallCount = 0;

    JSC::JSWeakMap* napiTypeTags() const { return m_napiTypeTags.getInitializedOnMainThread(this); }

    JSC::JSWeakMap* weakEventListenerOwners() const { return m_weakEventListenerOwners.getInitializedOnMainThread(this); }
    // events.defaultMaxListeners
    double defaultMaxEventTargetListeners { 10 };
    // Something was marked with markTransferMode() of internal/worker/js_transferable.
    bool hasJSTransferables { false };

    JSObject* cryptoObject() const { return m_cryptoObject.getInitializedOnMainThread(this); }
    JSObject* JSDOMFileConstructor() const { return m_JSDOMFileConstructor.getInitializedOnMainThread(this); }

    JSMap* nodeWorkerEnvironmentData() { return m_nodeWorkerEnvironmentData.get(); }
    JSObject* nodeWorkerStdioPorts() { return m_nodeWorkerStdioPorts.get(); }
    void setNodeWorkerStdioPorts(JSObject* ports);
    void setNodeWorkerEnvironmentData(JSMap* data);
    // node:worker_threads parentPort — the transferred MessagePort entangled with the parent
    // Worker's public port. Messages it dispatches are mirrored onto globalEventScope so the
    // Web Worker style (`self.onmessage` / global addEventListener) keeps working under a node Worker.
    void setNodeParentPort(WebCore::MessagePort*);
    WebCore::MessagePort* nodeParentPort() const { return m_nodeParentPort.get(); }
    // A node worker's parentPort delivers nothing until the entry module has evaluated (node's
    // ordering; a message must not run — or throw — while the entry that handles it is loading).
    bool nodeWorkerEntrySettled() const { return m_nodeWorkerEntrySettled; }
    void nodeWorkerEntryDidSettle();
    JSObject* nodeWorkerEntryEvaluatedHook() { return m_nodeWorkerEntryEvaluatedHook.get(); }
    void setNodeWorkerEntryEvaluatedHook(JSObject* hook);

    Bun::MarkdownTagStrings& markdownTagStrings() { return m_markdownTagStrings; }

    void finishCreation(JSC::VM&);

private:
    void addBuiltinGlobals(JSC::VM&);
    static JSC::JSPromise* importModuleWithLoader(GlobalObject*, JSC::JSModuleLoader*, JSC::JSString* moduleNameValue, RefPtr<JSC::ScriptFetchParameters>&&, const JSC::SourceOrigin&);

    friend class WebCore::JSBuiltinInternalFunctions;
    JSC::WriteBarrier<JSC::Structure> m_domStructures[static_cast<size_t>(WebCore::DOMStructureSlot::Count)];
    Lock m_gcLock;
    Ref<WebCore::DOMWrapperWorld> m_world;
    RefPtr<WebCore::Performance> m_performance { nullptr };

public:
    // De-optimization once `require("module")._resolveFilename` is written to
    bool hasOverriddenModuleResolveFilenameFunction = false;
    // De-optimization once `require("module").wrapper` or `require("module").wrap` is written to
    bool hasOverriddenModuleWrapper = false;
    // The text that each running hook of a module's `_compile` was given, innermost first. The module's own source map is for that text.
    struct TextGivenToCompileHook {
        JSC::JSCell* module;
        const WTF::String& text;
        const WTF::String& key;
        TextGivenToCompileHook* outer;
    };
    TextGivenToCompileHook* m_textGivenToCompileHook = nullptr;
    // By filename, the CommonJS modules that ran while source maps were enabled: findSourceMap() answers for as long as the module lives.
    WTF::HashMap<WTF::String, JSC::Weak<JSC::JSObject>> m_commonJSModulesWithSourceMapsEnabled;

    // node:crypto deprecation warnings are emitted at most once per realm, like Node, whose
    // flags live in per-realm module state (lib/internal/crypto/keys.js). They must not be
    // process-wide statics: each worker thread has its own realm and warns independently.
    bool hasWarnedCryptoKeyDeprecation = false;
    bool hasWarnedNonExtractableCryptoKeyDeprecation = false;

    // WeakGCMap<uint64_t, JSObject> — JS-level dedup of SecureContext by
    // config digest. WeakGCMap self-registers with the heap, so no
    // visitChildren wiring needed (and it must NOT keep its values alive).
    std::unique_ptr<Bun::SecureContextCache> m_secureContextCache;

    std::unique_ptr<Bun::ModuleGraphState> m_moduleGraphs;

    // What JSC had left to run when the ticks it ran between two microtasks were interrupted (JSNextTickQueue::wasInterrupted).
    RefPtr<JSC::MicrotaskQueue> m_microtasksBehindInterruptedTicks;

    // Backs node:v8's GCProfiler. Lazily created on first start(); its
    // destructor detaches from the heap so a worker that exits mid-profile
    // does not leave the observer registered.
    std::unique_ptr<Bun::GCProfilerObserver> m_gcProfilerObserver;

    WTF::Vector<WTF::Ref<NapiEnv>> m_napiEnvs;
    Ref<NapiEnv> makeNapiEnv(const napi_module&);
    napi_env makeNapiEnvForFFI();
    void adoptNapiEnvsForTestIsolation(GlobalObject* oldGlobal);

    // `bun test` only. ShadowRealm and node:vm realms created while this was the thread's global, so --isolate can retire them with it.
    WTF::Vector<JSC::Weak<JSC::JSGlobalObject>> m_derivedRealms;
    void addDerivedRealm(JSC::JSGlobalObject*);

private:
    DOMGuardedObjectSet m_guardedObjects WTF_GUARDED_BY_LOCK(m_gcLock);

    // Promises rejected while they had no handler, awaiting handleRejectedPromises()
    // after the microtask drain, each with whose rejection it is as decided when it
    // happened: a Bun.ModuleGraph, or null for the global object's own code.
    // Guarded by cellLock() (visited on the GC thread).
    Bun::RejectedPromiseQueue m_aboutToBeNotifiedRejectedPromises;

    // Last, so that its observers among the other members hear of its destruction before their own.
    const Ref<WebCore::ScriptExecutionContext> m_scriptExecutionContext;
};

class EvalGlobalObject : public GlobalObject {
public:
    static const JSC::GlobalObjectMethodTable& globalObjectMethodTable();
    static JSC::JSValue moduleLoaderEvaluate(JSGlobalObject*, JSC::JSModuleLoader*, JSC::JSValue, JSC::JSValue, RefPtr<JSC::ScriptFetcher>, JSC::JSValue, JSC::JSValue);

    EvalGlobalObject(JSC::VM& vm, JSC::Structure* structure)
        : GlobalObject(vm, structure, &globalObjectMethodTable())
    {
    }
};

// The global object of a `bun build --compile` executable (main thread and workers): module-loader hooks that know every
// embedded specifier is already its canonical `/$bunfs/` key and that the graph is fully present in memory.
class StandaloneGlobalObject : public GlobalObject {
public:
    static const JSC::GlobalObjectMethodTable& globalObjectMethodTable();
    static JSC::Identifier moduleLoaderResolve(JSGlobalObject*, JSC::JSModuleLoader*, JSC::JSValue key, JSC::JSValue referrer, RefPtr<JSC::ScriptFetcher>, bool);
    static JSC::JSPromise* moduleLoaderFetch(JSGlobalObject*, JSC::JSModuleLoader*, JSC::JSValue key, const WTF::String& referrer, RefPtr<JSC::ScriptFetchParameters>, RefPtr<JSC::ScriptFetcher>);
};

} // namespace Zig

namespace Bun {

ALWAYS_INLINE void* vm(Zig::GlobalObject* globalObject)
{
    return globalObject->bunVM();
}

ALWAYS_INLINE void* vm(JSC::VM& vm)
{
    return WebCore::clientData(vm)->bunVM;
}

ALWAYS_INLINE void* vm(JSC::JSGlobalObject* lexicalGlobalObject)
{
    return WebCore::clientData(lexicalGlobalObject->vm())->bunVM;
}

// A realm that `bun test --isolate` retired because its file finished
// (Zig__GlobalObject__retireForTestIsolation). Nothing enters its script again.
ALWAYS_INLINE bool isRetiredTestIsolationRealm(const JSC::JSGlobalObject* globalObject)
{
    return globalObject->microtaskRunnability() == JSC::QueuedTaskResult::Discard;
}

// Whether `value` is an object of such a realm; native code does not call into one.
ALWAYS_INLINE bool isFromRetiredTestIsolationRealm(JSC::JSValue value)
{
    JSC::JSObject* object = value.getObject();
    return object && isRetiredTestIsolationRealm(object->globalObject());
}

}

#ifndef RENAMED_JSDOM_GLOBAL_OBJECT
#define RENAMED_JSDOM_GLOBAL_OBJECT
namespace WebCore {
using JSDOMGlobalObject = Zig::GlobalObject;
}
#endif

// Do not use this directly.
namespace ___private___ {
extern "C" Zig::GlobalObject* Bun__getDefaultGlobalObject();
inline Zig::GlobalObject* getDefaultGlobalObject()
{
    return Bun__getDefaultGlobalObject();
}
}

// A subclass with its own ClassInfo, another kind of global object, or none.
Zig::GlobalObject* defaultGlobalObjectSlow(JSC::JSGlobalObject*);
inline Zig::GlobalObject* defaultGlobalObject(JSC::JSGlobalObject* lexicalGlobalObject)
{
    if (lexicalGlobalObject && lexicalGlobalObject->classInfo() == Zig::GlobalObject::info()) [[likely]]
        return uncheckedDowncast<Zig::GlobalObject>(lexicalGlobalObject);
    return defaultGlobalObjectSlow(lexicalGlobalObject);
}
inline Zig::GlobalObject* defaultGlobalObject()
{
    return ___private___::getDefaultGlobalObject();
}
// The VM's default global from any thread (the parameterless overload is the current thread's).
Zig::GlobalObject* defaultGlobalObject(JSC::VM&);

// The Structure a LazyClassStructure constructor allocates with for this newTarget. nullptr on exception.
JSC::Structure* structureForNewTarget(JSC::JSGlobalObject* lexicalGlobalObject, JSC::JSValue newTarget, JSC::LazyClassStructure Zig::GlobalObject::* classStructure);

inline void* bunVM(JSC::JSGlobalObject* lexicalGlobalObject)
{
    if (auto* globalObject = dynamicDowncast<Zig::GlobalObject>(lexicalGlobalObject)) {
        return globalObject->bunVM();
    }

    return WebCore::clientData(lexicalGlobalObject->vm())->bunVM;
}

inline void* bunVM(Zig::GlobalObject* globalObject)
{
    return globalObject->bunVM();
}

extern "C" JSC::EncodedJSValue ZigGlobalObject__readableStreamToText(Zig::GlobalObject* globalObject, JSC::EncodedJSValue readableStreamValue);
extern "C" JSC::EncodedJSValue ZigGlobalObject__readableStreamToArrayBuffer(Zig::GlobalObject* globalObject, JSC::EncodedJSValue readableStreamValue);
extern "C" JSC::EncodedJSValue ZigGlobalObject__readableStreamToBytes(Zig::GlobalObject* globalObject, JSC::EncodedJSValue readableStreamValue);
extern "C" JSC::EncodedJSValue ZigGlobalObject__readableStreamToJSON(Zig::GlobalObject* globalObject, JSC::EncodedJSValue readableStreamValue);

#endif
