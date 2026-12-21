#pragma once

#include "root.h"

#include "BunBuiltinNames.h"
#include "BunClientData.h"
#include "JSEventEmitter.h"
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
inline constexpr char reportedLibuvVersion[] = "1.48.0";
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
    WriteBarrier<JSObject> m_nextTickFunction;
    // https://github.com/nodejs/node/blob/2eff28fb7a93d3f672f80b582f664a7c701569fb/lib/internal/bootstrap/switches/does_own_process_state.js#L113-L116
    WriteBarrier<JSString> m_cachedCwd;
    // The JS warning printer (ProcessObjectInternals createOnWarning), built on the first warning.
    WriteBarrier<JSObject> m_onWarning;
    // A function of the library: it hands native code what it kept for a tick. No tick runs once the process exits.
    WriteBarrier<JSObject> m_runsWhenProcessExits;
    // By number. The async context that a signal's first listener was added in, if any signal has one.
    static constexpr size_t signalCount = 65;
    std::unique_ptr<std::array<WriteBarrier<Unknown>, signalCount>> m_asyncContextsOfSignals;
    // Pairs: a message, and the descriptor that came with it or undefined.
    WTF::Deque<HeldChannelValue> m_heldChannelMessages;
    bool m_holdsChannelEvents = false;
    bool m_heldDisconnect = false;

    void installDefaultWarningListener(JSC::VM&);

public:
    Process(JSC::Structure* structure, WebCore::JSDOMGlobalObject& globalObject, Ref<WebCore::EventEmitter>&& impl)
        : Base(structure, globalObject, WTF::move(impl))
    {
    }

    DECLARE_EXPORT_INFO;
    bool m_reportOnUncaughtException = false;

    static void destroy(JSC::JSCell* cell)
    {
        static_cast<Process*>(cell)->Process::~Process();
    }

    ~Process();

    bool m_isExitCodeObservable = false;
    bool m_sourceMapsEnabled = false;
    // Node's per-Environment EmitProcessEnvWarning one-shot for DEP0104.
    bool m_emitEnvNonstringWarning = true;
    // Re-entry guard for dispatchExitInternal. Per-Process (i.e. per-VM): a
    // function-local static would be shared across worker threads, so a
    // worker's exit would suppress the main thread's 'exit' event.
    bool m_isExiting = false;
    // By process.exit(). What an 'exit' listener leaves in process.exitCode is the code then, and 0 if it resets it.
    bool m_hasCalledExit = false;
    // Otherwise it exits with this code if a listener resets process.exitCode, like Node.js.
    uint8_t m_exitCodeBeforeListeners = 0;
    size_t m_errorsBeforeListeners = 0;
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
    void openChannelOfClusterWorker(Zig::GlobalObject*);
    bool holdMessage(JSValue message, JSValue fd);
    bool holdDisconnect() { return m_heldDisconnect = m_holdsChannelEvents; }
    void releaseChannelEvents();

    static JSValue emitWarningErrorInstance(JSC::JSGlobalObject* lexicalGlobalObject, JSValue errorInstance);
    static JSValue emitWarning(JSC::JSGlobalObject* lexicalGlobalObject, JSValue warning, JSValue type, JSValue code, JSValue ctor);

    JSValue asyncContextOfSignal(int signalNumber) const;
    void setAsyncContextOfSignal(VM&, int signalNumber, JSValue);

    JSString* cachedCwd() { return m_cachedCwd.get(); }
    void setCachedCwd(JSC::VM& vm, JSString* cwd) { m_cachedCwd.set(vm, this, cwd); }
    void clearCachedCwd() { m_cachedCwd.clear(); }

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

    inline JSC::JSValue getUncaughtExceptionCaptureCallback()
    {
        return m_uncaughtExceptionCaptureCallback.get();
    }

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

// Routes its argument onto the uncaught-exception path. Used, via $newCppFunction, by the
// node-style callback shims in src/js.
JSC_DECLARE_HOST_FUNCTION(jsFunctionReportUncaughtException);

JSC_DECLARE_HOST_FUNCTION(jsFunctionIsStandardOutputStream);

// Its argument runs when the process or the worker starts to exit, in front of the 'exit' listeners and where none run. No program can list it.
JSC_DECLARE_HOST_FUNCTION(jsFunctionRunWhenProcessExits);

// node:events hands it EventEmitter.prototype, which goes above the native prototype of process.
JSC_DECLARE_HOST_FUNCTION(jsFunctionMakeProcessInheritFrom);

// process.cwd() as a JSString, cached on the process object until it changes.
JSC::JSValue getCachedCwd(JSC::JSGlobalObject*);

} // namespace Bun
