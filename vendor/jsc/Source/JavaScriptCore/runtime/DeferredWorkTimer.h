/*
 * Copyright (C) 2017-2023 Apple Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *    notice, this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. ``AS IS'' AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL APPLE INC. OR
 * CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 * EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
 * PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
 * PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
 * OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#pragma once

#include <JavaScriptCore/GCConductor.h>
#include <JavaScriptCore/JSRunLoopTimer.h>
#include <JavaScriptCore/WeakInlines.h>

#include <wtf/Deque.h>
#include <wtf/FixedVector.h>
#include <wtf/HashSet.h>
#include <wtf/RefPtr.h>
#include <wtf/ThreadSafeWeakPtr.h>
#include <wtf/Vector.h>

namespace JSC {

class VM;
class JSCell;
class JSObject;
class JSGlobalObject;

class DeferredWorkTimer final : public JSRunLoopTimer {
public:
    using Base = JSRunLoopTimer;

    enum class WorkType : uint8_t {
        ImminentlyScheduled,
        AtSomePoint,
    };

    class Ticket : public ThreadSafeRefCountedAndCanMakeThreadSafeWeakPtr<Ticket>  {
    private:
        WTF_MAKE_TZONE_ALLOCATED(Ticket);
        WTF_MAKE_NONCOPYABLE(Ticket);
    public:
        inline static Ref<Ticket> create(WorkType, JSObject* scriptExecutionOwner, Vector<JSCell*>&& dependencies);

        WorkType type() const { return m_type; }
        NODELETE inline VM& vm();
        JSObject* target();
        JS_EXPORT_PRIVATE bool isTargetObject();
        inline const FixedVector<JSCell*>& dependencies(bool mayBeCancelled = false) LIFETIME_BOUND;
        inline JSObject* scriptExecutionOwner();

        inline void cancel();
        // We should not modify dependencies unless it is legitimate to do so during the end of GC.
        inline void cancelAndClear();
        bool isCancelled() const { return m_isCancelled; }

    private:
        inline Ticket(WorkType, JSObject* scriptExecutionOwner, Vector<JSCell*>&& dependencies);

        WorkType m_type;
        FixedVector<JSCell*> m_dependencies;
        JSObject* m_scriptExecutionOwner { nullptr };
        bool m_isCancelled { false };
    };

    using WeakTicket = ThreadSafeWeakPtr<Ticket>;

    void doWork(VM&) final;

    // Tickets are strongly held by the timer and should be weakly held by the caller and global object.
    // This allows detached global objects, most commonly iframes / Workers, to cancel tickets without leaking memory.
    JS_EXPORT_PRIVATE WeakTicket addPendingWork(WorkType, VM&, JSObject* target, Vector<JSCell*>&& dependencies);
    void cancelPendingWork(VM&) WTF_REQUIRES_CAPABILITY(conductorWithWorldStoppedRole);

    NODELETE JS_EXPORT_PRIVATE bool hasAnyPendingWork() const;
    NODELETE JS_EXPORT_PRIVATE bool hasImminentlyScheduledWork() const;
    NODELETE bool hasPendingWork(Ticket&);
    bool hasDependencyInPendingWork(Ticket&, JSCell* dependency);
    bool cancelPendingWork(Ticket&);
    void cancelPendingWorkSafe(JSGlobalObject*);

    // If the script execution owner your ticket is associated with gets canceled
    // the Task will not be called and will be deallocated. So it's important
    // to make sure your memory ownership model won't leak memory when
    // this occurs. The easiest way is to make sure everything is either owned
    // by a GC'd value in dependencies or by the Task lambda.
    // The Ticket& passed into the task is valid for the duration of the call:
    // m_tasks holds a Ref<Ticket> until the task runs. Queue via
    // scheduleWorkSoonIfActive — the API internally promotes the WeakTicket
    // and drops the request if the ticket is gone or cancelled.
    using Task = Function<void(Ticket&)>;
    JS_EXPORT_PRIVATE bool scheduleWorkSoonIfActive(const WeakTicket&, Task&&);
    JS_EXPORT_PRIVATE void didResumeScriptExecutionOwner();

    void stopRunningTasks() { m_runTasks = false; }
    JS_EXPORT_PRIVATE void runRunLoop();

    static Ref<DeferredWorkTimer> create(VM& vm) { return adoptRef(*new DeferredWorkTimer(vm)); }

    WTF::Function<void(Ref<Ticket>&&, WorkType)> onAddPendingWork;
    WTF::Function<void(Ref<Ticket>&&, Task&&)> onScheduleWorkSoon;
    WTF::Function<void(Ticket&)> onCancelPendingWork;
private:
    JS_EXPORT_PRIVATE DeferredWorkTimer(VM&);

    Lock m_taskLock;
    bool m_runTasks { true };
    bool m_shouldStopRunLoopWhenAllTicketsFinish { false };
    bool m_currentlyRunningTask { false };
    Deque<std::tuple<Ref<Ticket>, Task>> m_tasks WTF_GUARDED_BY_LOCK(m_taskLock);
    HashSet<Ref<Ticket>> m_pendingTickets;
};

// target() reads m_dependencies, which cancelAndClear() can free concurrently.
// Safe only when: (1) holding m_taskLock, (2) inside a scheduleWorkSoonIfActive task lambda
// (ticket already removed from m_pendingTickets), or (3) GC End phase is prevented from running.
// Never call from a foreign VM's thread.
inline JSObject* DeferredWorkTimer::Ticket::target()
{
    ASSERT(!isCancelled() && isTargetObject());
    // This function can be triggered on the main thread with a GC end phase
    // and a sweeping state. So, jsCast is not wanted here.
    return std::bit_cast<JSObject*>(m_dependencies.last());
}

inline const FixedVector<JSCell*>& DeferredWorkTimer::Ticket::dependencies(bool mayBeCancelled)
{
    ASSERT_UNUSED(mayBeCancelled, mayBeCancelled || !isCancelled());
    return m_dependencies;
}

inline JSObject* DeferredWorkTimer::Ticket::scriptExecutionOwner()
{
    ASSERT(!isCancelled());
    return m_scriptExecutionOwner;
}

} // namespace JSC
