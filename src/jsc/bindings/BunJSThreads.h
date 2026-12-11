#pragma once

#include "root.h"

#include "BunClientData.h"
#include "GeneratedDomContext.h"
#include "RejectedPromiseQueue.h"
#include "ZigGlobalObject.h"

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
        , m_didTake(JSC::threadsEnabled() && Bun__JSThreads__takeTurnToExit(m_bunVM))
    {
    }

    ~TurnToExit()
    {
        if (m_didTake)
            Bun__JSThreads__didNotExit(m_bunVM);
    }

private:
    void* m_bunVM;
    bool m_didTake;
};

// Gives the threads that this VM starts an event loop and the rest of Bun.
void hostThreadsOf(JSC::VM&);

} // namespace Bun
