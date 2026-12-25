#pragma once

namespace WebCore {
class JSVMClientData;
}

#include <JavaScriptCore/DeferredWorkTimer.h>

namespace Bun {

class JSCTaskScheduler {
public:
    JSCTaskScheduler()
        : m_pendingTicketsKeepingEventLoopAlive()
        , m_pendingTicketsOther()
    {
    }

    static void onAddPendingWork(WebCore::JSVMClientData* clientData, Ref<JSC::DeferredWorkTimer::Ticket>&& ticket, JSC::DeferredWorkTimer::WorkType kind);
    static void onScheduleWorkSoon(WebCore::JSVMClientData* clientData, Ref<JSC::DeferredWorkTimer::Ticket>&& ticket, JSC::DeferredWorkTimer::Task&& task);
    static void onCancelPendingWork(WebCore::JSVMClientData* clientData, JSC::DeferredWorkTimer::Ticket& ticket);

    // After marking, before the sweep. Only its realm marks a ticket's cells, so the sweep frees
    // those of a realm that died. DeferredWorkTimer::cancelPendingWork(VM&) cancels such tickets
    // in the set it keeps, which is empty here: onAddPendingWork takes them.
    static void cancelWorkOfDeadRealms(WebCore::JSVMClientData* clientData, JSC::VM&);

    // Set once the owning VM's event loop has taken its last tick. After this,
    // onScheduleWorkSoon drops the task up front instead of posting it (~VM ->
    // WaiterListManager::unregister reaches it for every still-pending
    // Atomics.waitAsync ticket). An early-out, not a fence: a post that races
    // this is handled by the VM handle (released unrun by the teardown, or refused).
    void markShuttingDown()
    {
        Locker<Lock> holder { m_lock };
        m_isShuttingDown = true;
    }

    bool hasWorkNotKeepingEventLoopAlive()
    {
        Locker<Lock> holder { m_lock };
        return !m_pendingTicketsOther.isEmpty();
    }

    unsigned countWorkKeepingEventLoopAlive(const auto& matches)
    {
        Locker<Lock> holder { m_lock };
        unsigned count = 0;
        for (auto& ticket : m_pendingTicketsKeepingEventLoopAlive.keys())
            count += !ticket->isCancelled() && matches(ticket.get());
        return count;
    }

    // What was current when JSC registered the work.
    struct PendingWork {
        // The identifier of the Bun.ModuleGraph context whose script asked for the work, or 0 for
        // the realm's own: the completion of a stopped one is dropped.
        uint32_t graphContext { 0 };
        const void* addressee { nullptr };
    };

    // The only way out of the pending sets. Gives back the event loop ref that onAddPendingWork took.
    static std::optional<PendingWork> takePendingWork(WebCore::JSVMClientData*, JSC::DeferredWorkTimer::Ticket*);

private:
    Lock m_lock;
    bool m_isShuttingDown WTF_GUARDED_BY_LOCK(m_lock) { false };
    HashMap<Ref<JSC::DeferredWorkTimer::Ticket>, PendingWork> m_pendingTicketsKeepingEventLoopAlive;
    HashMap<Ref<JSC::DeferredWorkTimer::Ticket>, PendingWork> m_pendingTicketsOther;
};

}
