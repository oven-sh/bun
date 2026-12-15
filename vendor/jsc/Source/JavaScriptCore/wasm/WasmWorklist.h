/*
 * Copyright (C) 2017-2025 Apple Inc. All rights reserved.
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

#include <wtf/Platform.h>

#if ENABLE(WEBASSEMBLY)

#include "HelperThreadPool.h"
#include <wtf/Condition.h>
#include <wtf/FixedVector.h>
#include <wtf/Lock.h>
#include <wtf/PrintStream.h>
#include <wtf/PriorityQueue.h>
#include <wtf/TZoneMalloc.h>

namespace JSC {

class VM;

namespace Wasm {

class Plan;

class Worklist final : public HelperThreadClient {
    WTF_MAKE_TZONE_ALLOCATED(Worklist);
public:
    Worklist();
    ~Worklist();

    JS_EXPORT_PRIVATE void enqueue(Ref<Plan>);
    void stopAllPlansForContext(VM&);

    JS_EXPORT_PRIVATE void completePlanSynchronously(Plan&);
    // Bun: for the thread that has finished a plan itself (Module::completeSync). Only a thread of the pool takes a plan out
    // of the queue, and none may come while the pool has no thread for this worklist: the plan and its module stay until then.
    void removeCompletedPlan(Plan&);

    // The queue serves its greatest element, so a greater Priority is more urgent.
    enum class Priority {
        Preparation,
        Compilation,
        Synchronous
    };

    void dump(PrintStream&) const;

private:
    typedef uint64_t Ticket;
    Ticket nextTicket() { return m_lastGrantedTicket++; }

    struct QueueElement {
        Priority priority;
        Ticket ticket;
        RefPtr<Plan> plan;

        NODELETE void setToNextPriority();
    };

    struct WorkerSlot {
        // Only modified while holding m_lock.
        QueueElement element;
        Condition synchronize;
    };

    bool dequeuePlan(const AbstractLocker&, WorkerSlot&);
    void runOnSlot(WorkerSlot&);

    TaskResult runOneTask() final;
    void publishDemand(const AbstractLocker&);

    struct QueueElementIsLowerPriority {
        NODELETE bool operator()(const QueueElement& left, const QueueElement& right) const
        {
            // Within one Priority, the earliest ticket is served first.
            if (left.priority == right.priority)
                return left.ticket > right.ticket;

            return left.priority < right.priority;
        }
    };

    FixedVector<WorkerSlot> m_slots;
    Lock m_lock;
    // Technically, this could overflow but that's unlikely. Even if it did, we will just compile things of the same
    // Priority in the wrong order, which isn't wrong, just suboptimal.
    Ticket m_lastGrantedTicket { 0 };
    PriorityQueue<QueueElement, QueueElementIsLowerPriority, 10> m_queue;
};

NODELETE Worklist* existingWorklistOrNull();
JS_EXPORT_PRIVATE Worklist& ensureWorklist();

} } // namespace JSC::Wasm

#endif // ENABLE(WEBASSEMBLY)
