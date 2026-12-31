#pragma once

#include "root.h"

#include "BunClientData.h"
#include "GeneratedDomContext.h"
#include "RejectedPromiseQueue.h"
#include "ZigGlobalObject.h"

// Does not return if another thread has called process.exit() and this is the main thread.
extern "C" void Bun__JSThreads__didStopRunningScript(void* bunVM);
extern "C" void Bun__JSThreads__reportDeferred(const void* scopedLambda, bool isOfReaction);
extern "C" bool Bun__JSThreads__isEnding(void* bunVM);
extern "C" bool Bun__JSThreads__takeTurnToExit(void* bunVM);
extern "C" void Bun__JSThreads__didNotExit(void* bunVM);
// The Thread has opened something that is closed when it ends, and that its event loop does not show.
extern "C" void Bun__JSThreads__willUseEventLoop();
extern "C" uint32_t Bun__JSThreads__currentSeat();
extern "C" bool Bun__JSThreads__isClosingSeat(uint32_t);
// In front of whatever depends on which thread the kernel takes this one to be.
extern "C" void Bun__JSThreads__keepCurrentThreadOnVM();
// Names the current Thread among those of its VM. Null if the VM has no others.
extern "C" const void* Bun__VmHandle__addressee(void* bunVM);
extern "C" void Bun__VmHandle__refKeepAliveOf(const BunVmHandleRef*, const void* addressee, int32_t delta);

namespace Bun {

// The timeout or the SIGINT of such a run of node:vm ends a wait.
inline constinit std::atomic<unsigned> numberOfInterruptibleRuns;

// For ThreadScheduler::tryRunElsewhere().
constexpr WTF::Seconds patienceWithBriefCall = WTF::Seconds::fromMilliseconds(5);

// The members of Zig::GlobalObject that a thread started by `new Thread` has its own of.
struct ThreadState {
    RefPtr<WebCore::ScriptExecutionContext> context;
    RejectedPromiseQueue rejectedPromises;
    // Stands in for the global object, whose lock every thread would be taking.
    JSC::JSCell* ownerOfRejectedPromises { nullptr };
    // For Bindgen::takeOwnership() of the cells of this heap, by any thread.
    std::atomic<JSC::JSWeakMap*> ownersOfCells { nullptr };
    // Only its VM adds to it.
    std::atomic<JSC::JSWeakMap*> excusedErrors { nullptr };
    // The ID of the last that this VM has added to owningThreads().
    uint64_t lastOwningThread { 0 };
    unsigned numberOfEventLoops { 0 };
    // Pointers, so that a program without these modules links none of their code.
    void (*setRunsOfNodeVMAside)(const ScopedLambda<void()>&) { nullptr };
    bool (*isInTransactionOfBunSQLite)(JSC::VM&) { nullptr };
    bool (*isInTransactionOfNodeSQLite)(JSC::VM&) { nullptr };
    // Made by bun:sqlite. Its destructor is virtual for the same reason.
    struct UsesOfSQLite {
        WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(UsesOfSQLite);
        virtual ~UsesOfSQLite() = default;
    };
    std::unique_ptr<UsesOfSQLite> usesOfSQLite;
    // Also where nothing tells which mutexes SQLite holds. A busy handler may then be unable to park.
    bool mayHaveSharedCacheOfSQLite { false };
    // By seat (js_threads/seats.rs). That of the current one is in `context`.
    Vector<RefPtr<WebCore::ScriptExecutionContext>> otherContexts;
};

ALWAYS_INLINE ThreadState* threadState(JSC::VM& vm)
{
    if (JSC::threadsEnabled()) [[unlikely]]
        return WebCore::clientData(vm)->threadState;
    return nullptr;
}

// Its keys are the Threads whose IDs built-in modules have stored as `$owningThread`. Only once a Thread has been started.
JSC::JSWeakMap* owningThreads(JSC::VM&);

// Outside compiled programs, Thread.restrict() gives an array DerivedArrayType.
ALWAYS_INLINE bool isJSArrayEvenIfRestricted(JSC::JSValue value)
{
    return JSC::isJSArray(value) || (value.isCell() && value.asCell()->type() == JSC::DerivedArrayType && JSC::isRestrictedToThread(value.asCell()));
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
