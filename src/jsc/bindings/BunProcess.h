#pragma once

#include "root.h"

#include "BunBuiltinNames.h"
#include "BunClientData.h"
#include "JSEventEmitter.h"
#include "OwnPropertyCache.h"
#include <array>
#include <wtf/Deque.h>

#if OS(WINDOWS)
#include <uv/version.h>
#endif

namespace Zig {
class GlobalObject;
}

namespace Bun {
struct HeldChannelValue {
    JSC::WriteBarrier<JSC::Unknown> value;
};
}

namespace WTF {
template<> struct AllocatorOfElements<Bun::HeldChannelValue> {
    using Type = ValuesMalloc;
};
}

namespace Bun {
using namespace JSC;

// Bytes. phys_footprint (Activity Monitor's number) on macOS, the resident set size elsewhere.
extern "C" int getRSS(size_t* rss);
extern "C" int getPeakRSS(size_t* peak);

#if OS(WINDOWS)
inline constexpr char reportedLibuvVersion[] = STRINGIZE_VALUE_OF(UV_VERSION_MAJOR) "." STRINGIZE_VALUE_OF(UV_VERSION_MINOR) "." STRINGIZE_VALUE_OF(UV_VERSION_PATCH);
#else
inline constexpr char reportedLibuvVersion[] = "1.52.1";
#endif

#if OS(WINDOWS)
// Mirrors CpuUsage in src/sys/windows_format/cpu_time.rs. Times are in microseconds.
struct CpuUsage {
    uint64_t user { 0 };
    uint64_t system { 0 };
};
static_assert(sizeof(CpuUsage) == 16);

// Return 0 or a libuv error code.
extern "C" int Bun__Process__getCpuUsage(CpuUsage*);
extern "C" int Bun__Process__getThreadCpuUsage(CpuUsage*);
#endif

struct ProcessReportSettings {
    String directory { emptyString() };
    String filename { emptyString() };
    String signal { "SIGUSR2"_s };
    bool compact { false };
    bool excludeNetwork { false };
    bool excludeEnv { false };
    bool reportOnFatalError { false };
    bool reportOnSignal { false };
    bool reportOnUncaughtException { false };
};

struct ProcessReportRequest {
    String event;
    String trigger {};
    String fileName {};
    // Empty: the report holds the current stack.
    JSValue error {};
    uint32_t threadId { 0 };
    bool isWorkerReport { false };
};

String diagnosticFilename(Zig::GlobalObject*, ASCIILiteral prefix, ASCIILiteral extension);
// Without a `globalObject`, as on a thread that owns none, it prints nothing.
[[noreturn]] void abortWithBacktraces(JSC::JSGlobalObject*);

// Replaces the name of a library that is embedded in the executable by that of a file the loader can open, and tells whether it did.
bool resolveEmbeddedLibrary(String& filename);
#if OS(LINUX)
// Null if the library may be loaded.
String glibcOnMuslError(const String& filename, const UTF8CString&);
#endif
[[noreturn]] void abortForHeapSizeLimit(Zig::GlobalObject*);
void putReportHeaderStart(VM&, Zig::GlobalObject*, JSObject* header, const ProcessReportRequest&);
void putReportCpuUsage(VM&, Zig::GlobalObject*, JSObject* usage, double userSeconds, double kernelSeconds);
JSValue constructReportJavaScriptStack(VM&, Zig::GlobalObject*, const ProcessReportRequest&);
JSValue constructReportJavaScriptHeap(VM&, Zig::GlobalObject*);
JSValue constructReportHandles(VM&, Zig::GlobalObject*, bool excludeNetwork);
JSValue constructReportWorkers(VM&, Zig::GlobalObject*, const ProcessReportRequest&);

class Process : public WebCore::JSEventEmitter {
    using Base = WebCore::JSEventEmitter;

    LazyProperty<Process, Structure> m_cpuUsageStructure;
    LazyProperty<Process, Structure> m_resourceUsageStructure;
    LazyProperty<Process, Structure> m_memoryUsageStructure;
    LazyProperty<Process, JSObject> m_bindingUV;
    LazyProperty<Process, JSObject> m_bindingNatives;
    // Function that looks up "emit" on "process" and calls it with the provided arguments
    // Only used by internal code via passing to queueNextTick
    LazyProperty<Process, JSFunction> m_emitHelperFunction;
    WriteBarrier<Unknown> m_uncaughtExceptionCaptureCallback;
    WriteBarrier<JSC::JSArray> m_auxiliaryCaptureCallbacks;
    WriteBarrier<Unknown> m_domainErrorHandler;
    WriteBarrier<Unknown> m_domainWouldHandleError;
    WriteBarrier<Unknown> m_domainRejectionHandler;
    JSC::Weak<JSC::Exception> m_lastCallbackException;
    JSC::Weak<JSC::JSCell> m_lastThrowAsyncContext;
    WriteBarrier<JSObject> m_nextTickFunction;
    // https://github.com/nodejs/node/blob/2eff28fb7a93d3f672f80b582f664a7c701569fb/lib/internal/bootstrap/switches/does_own_process_state.js#L113-L116
    WriteBarrier<JSString> m_cachedCwd;
    // Bun__cwdGeneration as of m_cachedCwd.
    uint32_t m_cachedCwdGeneration { 0 };
    OwnPropertyCache m_cwdProperty;
    // The JS warning printer (ProcessObjectInternals createOnWarning), built on the first warning.
    WriteBarrier<JSObject> m_onWarning;
    WriteBarrier<JSObject> m_reportSignalHandler;
    // A function of the library: it hands native code what it kept for a tick. No tick runs once the process exits.
    WriteBarrier<JSObject> m_runsWhenProcessExits;
    // By number. The async context that a signal's first listener was added in, if any signal has one.
    static constexpr size_t signalCount = 65;
    std::unique_ptr<std::array<WriteBarrier<Unknown>, signalCount>> m_asyncContextsOfSignals;
    // Pairs: a message, and the descriptor that came with it or undefined.
    WTF::Deque<HeldChannelValue> m_heldChannelMessages;
    bool m_holdsChannelEvents = false;
    bool m_heldDisconnect = false;
    // Pairs that found no 'message' listener: a message, and its handle or undefined. Node.js's kPendingMessages.
    WTF::Deque<HeldChannelValue> m_pendingMessages;
    // Held messages are flushed with the pending ones, but one a task. Counts those tasks and the one after them.
    size_t m_tasksLeftInFlush = 0;
    // Node.js may have had the messages of the next read pending when the listener was added.
    bool m_nextReadIsFlush = false;

    // process.stdout (0) and process.stderr (1) with the `write` each had when built, and the cached own slot.
    WriteBarrier<JSObject> m_stdioWriteStream[2];
    WriteBarrier<Unknown> m_pristineStdioWrite[2];
    WriteBarrier<Structure> m_stdioWriteStructure[2];
    PropertyOffset m_stdioWriteOffset[2] = { invalidOffset, invalidOffset };

    // The console, once its `_stdout` or `_stderr` holds a value that script can replace.
    WriteBarrier<JSObject> m_consoleWithStreams;

    void installDefaultWarningListener(JSC::VM&);
    JSValue resolveStdioWrite(JSC::VM&, unsigned slot);
    JSValue reifiedStdioProperty(JSC::VM&, unsigned slot);
    Identifier m_stdioNames[2];

public:
    // fd is 1 or 2. Called once per stream when the full JS stream is built.
    void setStdioWriteStream(JSC::VM&, int fd, JSObject* stream);
    // So that it does not count as a replacement when `console._stdout` holds it.
    void setLightStdioWriteStream(JSC::VM& vm, int fd, JSObject* stream) { m_stdioWriteStream[fd - 1].setMayBeNull(vm, this, stream); }
    // Whether the `write` of the stream for fd is no longer the one it was built with. Runs no user code.
    bool isStdioWriteReplaced(JSC::VM&, int fd);
    void watchConsoleStreams(JSC::VM&, JSObject* console);
    // What the console writes to: `console._stdout` or `console._stderr`, else the stream of the process.
    JSObject* stdioWriteStream(JSC::VM&, int fd);
    // Script has neither read nor replaced `process.stdout` (or `process.stderr`) and the streams of the console.
    bool isStdioStreamUntouched(JSC::VM&, int fd);
    // Whether what the console writes to fd itself lands where and when it would through `process.stdout` or `process.stderr`.
    bool isStdioStreamPristineAndIdle(JSC::VM&, int fd);
    WriteBarrier<Unknown> m_stdioSink[2];
    // The result of internal/console/global.
    WriteBarrier<JSObject> m_nodeConsoleMethods;
    bool m_nodeConsoleHasOpenGroup { false };
    Process(JSC::Structure* structure, WebCore::JSDOMGlobalObject& globalObject, Ref<WebCore::EventEmitter>&& impl)
        : Base(structure, globalObject, WTF::move(impl))
    {
    }

    DECLARE_EXPORT_INFO;
    bool m_hasUserCaptureCallback = false;
    ProcessReportSettings m_reportSettings;
    void listenForReportSignal(const String& signal);

    static void destroy(JSC::JSCell* cell)
    {
        static_cast<Process*>(cell)->Process::~Process();
    }

    ~Process();

    bool m_isExitCodeObservable = false;
    // Node's per-Environment EmitProcessEnvWarning one-shot for DEP0104.
    bool m_emitEnvNonstringWarning = true;
    // Re-entry guard for dispatchExitInternal. Per-Process (i.e. per-VM): a
    // function-local static would be shared across worker threads, so a
    // worker's exit would suppress the main thread's 'exit' event.
    bool m_isExiting = false;
    // DEP0111/DEP0119 latches. Node's deprecate() closures live in each
    // Environment's own JS, so every worker warns once itself.
    bool m_warnedProcessBinding = false;
    bool m_warnedErrname = false;

    static constexpr unsigned StructureFlags = Base::StructureFlags | HasStaticPropertyTable;

    JSValue constructNextTickFn(JSC::VM& vm, Zig::GlobalObject* globalObject);
    void queueNextTick(JSC::JSGlobalObject* globalObject, const ArgList& args);
    void queueNextTick(JSC::JSGlobalObject* globalObject, JSValue, JSValue);

    template<size_t NumArgs>
    void queueNextTick(JSC::JSGlobalObject* globalObject, JSValue func, const JSValue (&args)[NumArgs]);

    // Some Node.js events want to be emitted on the next tick rather than synchronously.
    // This is equivalent to `process.nextTick(() => process.emit(eventName, event))` from JavaScript.
    void emitOnNextTick(Zig::GlobalObject* globalObject, ASCIILiteral eventName, JSValue event);

    JSObject* ensureOnWarning(Zig::GlobalObject*);

    // Opens the IPC channel ahead of the program, unless a preload did. What arrives waits for the first listener (node:cluster's Worker adds one for 'message'), as if that had opened it.
    void openChannelToParent(Zig::GlobalObject*);
    bool holdMessage(JSValue message, JSValue fd);
    bool m_disconnectWasCalled = false;
    bool m_isDisconnectingForParent = false;
    bool holdDisconnect() { return m_heldDisconnect = m_holdsChannelEvents; }
    void releaseChannelEvents();
    void addPendingMessage(Zig::GlobalObject*, JSValue message, JSValue handle);
    void schedulePendingMessages(Zig::GlobalObject*);
    void flushPendingMessages(Zig::GlobalObject*);
    void dropPendingMessages();
    void willEmitMessage();

    void reallyExit(Zig::GlobalObject*, uint8_t exitCode);

    static JSValue emitWarningErrorInstance(JSC::JSGlobalObject* lexicalGlobalObject, JSValue errorInstance);
    static JSValue emitWarning(JSC::JSGlobalObject* lexicalGlobalObject, JSValue warning, JSValue type, JSValue code, JSValue ctor);

    JSValue asyncContextOfSignal(int signalNumber) const;
    void setAsyncContextOfSignal(VM&, int signalNumber, JSValue);

    JSString* cachedCwd(uint32_t generation) { return generation == m_cachedCwdGeneration ? m_cachedCwd.get() : nullptr; }
    void setCachedCwd(JSC::VM& vm, JSString* cwd, uint32_t generation)
    {
        m_cachedCwd.set(vm, this, cwd);
        m_cachedCwdGeneration = generation;
    }
    void clearCachedCwd() { m_cachedCwd.clear(); }

    // The own property `cwd`, or the empty value if it is absent or not reified yet.
    JSValue cwdProperty();
    bool isCwdReplaced();
    bool isEnvReplaced(Zig::GlobalObject*);

    JSValue getArgv(JSGlobalObject* globalObject);
    JSValue getExecArgv(JSGlobalObject* globalObject);

    static JSC::Structure* createStructure(JSC::VM& vm, JSC::JSGlobalObject* globalObject,
        JSC::JSValue prototype)
    {
        return Bun::createClassStructure(vm, globalObject, prototype, JSC::TypeInfo(JSC::ObjectType, StructureFlags), info());
    }

    static Process* create(WebCore::JSDOMGlobalObject& globalObject, JSC::Structure* structure)
    {
        auto emitter = WebCore::EventEmitter::create(*globalObject.scriptExecutionContext());
        Process* accessor = new (NotNull, JSC::allocateCell<Process>(globalObject.vm())) Process(structure, globalObject, WTF::move(emitter));
        accessor->finishCreation(globalObject.vm());
        return accessor;
    }

    DECLARE_VISIT_CHILDREN;

    template<typename, SubspaceAccess mode>
    static JSC::GCClient::IsoSubspace* subspaceFor(JSC::VM& vm)
    {
        if constexpr (mode == JSC::SubspaceAccess::Concurrently)
            return nullptr;
        return WebCore::subspaceForImpl<Process, WebCore::UseCustomHeapCellType::No>(vm, BUN_SUBSPACE_SLOTS(m_clientSubspaceForProcessObject, m_subspaceForProcessObject));
    }

    void finishCreation(JSC::VM& vm);

    inline void setUncaughtExceptionCaptureCallback(JSC::JSValue callback)
    {
        m_uncaughtExceptionCaptureCallback.set(vm(), this, callback);
    }

    JSC::JSArray* auxiliaryCaptureCallbacks() { return m_auxiliaryCaptureCallbacks.get(); }
    void setAuxiliaryCaptureCallbacks(JSC::JSArray* callbacks) { m_auxiliaryCaptureCallbacks.set(vm(), this, callbacks); }

    inline JSC::JSValue getUncaughtExceptionCaptureCallback()
    {
        return m_uncaughtExceptionCaptureCallback.get();
    }

    void recordThrowAsyncContext(JSC::Exception*, JSC::JSValue context);
    JSC::JSValue takeThrowAsyncContext(JSC::JSValue thrown);

    void setDomainHandlers(JSC::JSValue errorHandler, JSC::JSValue wouldHandleError, JSC::JSValue rejectionHandler)
    {
        m_domainErrorHandler.set(vm(), this, errorHandler);
        m_domainWouldHandleError.set(vm(), this, wouldHandleError);
        m_domainRejectionHandler.set(vm(), this, rejectionHandler);
    }
    JSC::JSValue getDomainErrorHandler() { return m_domainErrorHandler.get(); }
    JSC::JSValue getDomainWouldHandleError() { return m_domainWouldHandleError.get(); }
    JSC::JSValue getDomainRejectionHandler() { return m_domainRejectionHandler.get(); }

    inline void setRunsWhenProcessExits(JSC::JSObject* function)
    {
        m_runsWhenProcessExits.setMayBeNull(vm(), this, function);
    }

    inline JSC::JSObject* runsWhenProcessExits()
    {
        return m_runsWhenProcessExits.get();
    }

    inline Structure* cpuUsageStructure() { return m_cpuUsageStructure.getInitializedOnMainThread(this); }
    inline Structure* resourceUsageStructure() { return m_resourceUsageStructure.getInitializedOnMainThread(this); }
    inline Structure* memoryUsageStructure() { return m_memoryUsageStructure.getInitializedOnMainThread(this); }
    inline JSObject* bindingUV() { return m_bindingUV.getInitializedOnMainThread(this); }
    inline JSObject* bindingNatives() { return m_bindingNatives.getInitializedOnMainThread(this); }
};

JSC_DECLARE_HOST_FUNCTION(Process_functionDlopen);
JSC_DECLARE_HOST_FUNCTION(jsFunctionSetDomainErrorHandler);
JSC_DECLARE_HOST_FUNCTION(jsFunctionAbortsOnUncaughtException);
JSC_DECLARE_HOST_FUNCTION(jsFunctionGetWeakMapEntries);

// Routes its argument onto the uncaught-exception path. Used, via $newCppFunction, by the
// node-style callback shims in src/js.
JSC_DECLARE_HOST_FUNCTION(jsFunctionReportUncaughtException);

JSC_DECLARE_HOST_FUNCTION(jsFunctionIsStandardOutputStream);

// Its argument runs when the process or the worker starts to exit, in front of the 'exit' listeners and where none run. No program can list it.
JSC_DECLARE_HOST_FUNCTION(jsFunctionRunWhenProcessExits);

// node:events hands it EventEmitter.prototype, which goes above the native prototype of process.
JSC_DECLARE_HOST_FUNCTION(jsFunctionMakeProcessInheritFrom);

// `${process.env[name]}`. Null if the value is falsy. Undefined if process.env stands for the environment of the process.
JSC_DECLARE_HOST_FUNCTION(jsFunctionGetEnvOverride);

// process.cwd() as a JSString, cached on the process object until it changes.
JSC::JSValue getCachedCwd(JSC::JSGlobalObject*);

} // namespace Bun
