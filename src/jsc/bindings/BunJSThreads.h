#pragma once

#include "root.h"

#include "BunClientData.h"
#include "GeneratedDomContext.h"
#include "RejectedPromiseQueue.h"
#include "ZigGlobalObject.h"

// Does not return if another thread has called process.exit() and this is the main thread.
extern "C" void Bun__JSThreads__didStopRunningScript(void* bunVM);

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
    return JSC::threadsEnabled() ? WebCore::clientData(vm)->threadState : nullptr;
}

// Gives the threads that this VM starts an event loop and the rest of Bun.
void hostThreadsOf(JSC::VM&);

} // namespace Bun
