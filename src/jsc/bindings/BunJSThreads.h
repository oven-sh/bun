#pragma once

#include "root.h"

#include "BunClientData.h"
#include "GeneratedDomContext.h"
#include "RejectedPromiseQueue.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/ThreadAPI.h>

// Does not return if another thread has called process.exit() and this is the main thread.
extern "C" void Bun__JSThreads__didStopRunningScript(void* bunVM);
extern "C" bool Bun__JSThreads__takeTurnToExit(void* bunVM);
extern "C" void Bun__JSThreads__didNotExit(void* bunVM);

namespace Bun {

// The members of Zig::GlobalObject that a thread started by `new Thread` has its own of.
struct ThreadState {
    RefPtr<WebCore::ScriptExecutionContext> context;
    RejectedPromiseQueue rejectedPromises;
    // Stands in for the global object, whose lock every thread would be taking.
    JSC::JSCell* ownerOfRejectedPromises { nullptr };
};

ALWAYS_INLINE ThreadState* threadState(JSC::VM& vm)
{
    if (JSC::threadsEnabled()) [[unlikely]]
        return WebCore::clientData(vm)->threadState;
    return nullptr;
}

// Waits while another thread of the realm is exiting, which ends with this one's termination: check for an exception.
class TurnToExit {
    WTF_MAKE_NONCOPYABLE(TurnToExit);

public:
    explicit TurnToExit(JSC::VM& vm)
        : m_bunVM(WebCore::clientData(vm)->bunVM)
        , m_didTake(JSC::threadsEnabled() && take(vm))
    {
    }

    ~TurnToExit()
    {
        if (m_didTake)
            Bun__JSThreads__didNotExit(m_bunVM);
    }

private:
    static bool take(JSC::VM&);

    void* m_bunVM;
    bool m_didTake;
};

enum class Hook : uint8_t { AsyncHook, ErrorListener, ExitListener, FetchChannel, ModuleGraph, RejectionHandled, StackTrace };
void warnOfSkippedHook(Hook);

// For a hook that is installed. True if this thread must not run it, because the build has seen none.
ALWAYS_INLINE bool skipsHook(JSC::VM& vm, Hook hook)
{
    if (!JSC::isThreadWithoutHooks(vm)) [[likely]]
        return false;
    warnOfSkippedHook(hook);
    return true;
}

// For one that the table of built-ins does not have, so that the build cannot lock what threads look for on it.
inline void lockPrototypeOfErrorsForThreads(JSC::VM& vm, JSC::JSObject* prototype)
{
    if (JSC::threadsEnabled() && JSC::threadsRunNoHooks()) [[unlikely]]
        prototype->makePropertiesImmutable(vm);
}

// The thread that made the realm calls the function in a task, or in process.exit() if that comes first.
using ReportFunction = void (*)(JSC::JSGlobalObject*, JSC::EncodedJSValue);
void reportToRootThread(JSC::VM&, JSC::JSValue, ReportFunction);
// The same with a copy of the failure. It is printed first, since that thread may never get to it.
void leaveFailureToRootThread(JSC::JSGlobalObject*, JSC::JSValue, ReportFunction);
bool hasListenerForUncaughtErrors(JSC::JSGlobalObject*);

// Gives the threads that this VM starts an event loop and the rest of Bun.
void hostThreadsOf(JSC::VM&);

} // namespace Bun
