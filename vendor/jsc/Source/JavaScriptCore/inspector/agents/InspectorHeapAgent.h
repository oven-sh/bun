/*
 * Copyright (C) 2015-2023 Apple Inc. All rights reserved.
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

#include "HeapObserver.h"
#include "HeapSnapshotBuilder.h"
#include "InspectorAgentBase.h"
#include "InspectorBackendDispatchers.h"
#include "InspectorFrontendDispatchers.h"
#include <wtf/BitVector.h>
#include <wtf/CheckedRef.h>
#include <wtf/Forward.h>
#include <wtf/HashMap.h>
#include <wtf/Noncopyable.h>
#include <wtf/Seconds.h>
#include <wtf/TZoneMalloc.h>
#include <wtf/WeakRef.h>

namespace JSC {
class JSGlobalObject;
struct HeapSnapshotNode;
}

namespace Inspector {

class InjectedScriptManager;
class InspectorEnvironment;

class JS_EXPORT_PRIVATE InspectorHeapAgent : public InspectorAgentBase, public HeapBackendDispatcherHandler, public JSC::HeapObserver, public JSC::HeapSnapshotBuilder::Client {
    WTF_MAKE_NONCOPYABLE(InspectorHeapAgent);
    WTF_MAKE_TZONE_ALLOCATED(InspectorHeapAgent);
    WTF_OVERRIDE_DELETE_FOR_CHECKED_PTR(InspectorHeapAgent);
public:
    OVERRIDE_ABSTRACT_CAN_MAKE_CHECKEDPTR(CanMakeCheckedPtr);

    InspectorHeapAgent(AgentContext&);
    ~InspectorHeapAgent() override;

    // InspectorAgentBase
    void didCreateFrontendAndBackend() override;
    void willDestroyFrontendAndBackend(DisconnectReason) override;

    // HeapBackendDispatcherHandler
    Protocol::ErrorStringOr<void> enable() override;
    Protocol::ErrorStringOr<void> disable() override;
    Protocol::ErrorStringOr<void> gc() final;
    Protocol::ErrorStringOr<std::tuple<double, Protocol::Heap::HeapSnapshotData>> snapshot() final;
    Protocol::ErrorStringOr<void> startTracking() final;
    Protocol::ErrorStringOr<void> stopTracking() final;
    Protocol::ErrorStringOr<std::tuple<String, RefPtr<Protocol::Debugger::FunctionDetails>, RefPtr<Protocol::Runtime::ObjectPreview>>> getPreview(int heapObjectId) final;
    Protocol::ErrorStringOr<Ref<Protocol::Runtime::RemoteObject>> getRemoteObject(int heapObjectId, const String& objectGroup) final;

    // JSC::HeapObserver
    void willGarbageCollect() final;
    void didGarbageCollect(JSC::CollectionScope) final;

    // JSC::HeapSnapshotBuilder::Client
    NodeInclusion heapSnapshotBuilderNodeInclusion(const JSC::HeapSnapshotBuilder&, const JSC::HeapSnapshotNode&) final;
    void heapSnapshotBuilderDidIncludeReachableNode(const JSC::HeapSnapshotBuilder&, const JSC::HeapSnapshotNode&) final;

protected:
    // Stops this agent from using its VM's snapshot chain, and clears the chain if no other agent uses it.
    void clearHeapSnapshots();

    virtual void dispatchGarbageCollectedEvent(Protocol::Heap::GarbageCollection::Type, Seconds startTime, Seconds endTime);

    InspectorEnvironment& environment() const;

    // Whether this agent's snapshots and heap object lookups include the cells of the given realm.
    virtual bool includesGlobalObject(JSC::JSGlobalObject&) const;

    // Whether snapshots include a cell of no realm, such as a string, only once a cell of an included realm, or such a
    // cell that an earlier snapshot included, reaches it.
    virtual bool includesCellsOfNoRealmOnlyIfReachable() const { return false; }

    // Whether this agent reports garbage collections and takes snapshots. An agent that doesn't can still be enabled.
    virtual bool reportsHeap() const { return true; }

    // Whether an injected script can describe the objects of the given realm. Injecting fails fatally if the realm
    // cannot access what its globalThis currently stands for.
    virtual bool canCreateInjectedScript(JSC::JSGlobalObject&) const { return true; }

    // Whether this agent may answer a snapshot request with a build that another agent of its VM just made, if the heap
    // has not changed since, instead of running its own full garbage collection. Only agents on the main thread may
    // allow it, because a shared build expires through a task on the main RunLoop. A build is only kept for sharing
    // while another such agent of the VM has a frontend.
    virtual bool canShareSnapshotBuilds() const { return false; }

private:
    bool includesNode(const JSC::HeapSnapshotNode&) const;
    std::optional<JSC::HeapSnapshotNode> nodeForHeapObjectIdentifier(Protocol::ErrorString&, unsigned heapObjectIdentifier);

    const CheckedRef<InjectedScriptManager> m_injectedScriptManager;
    const UniqueRef<HeapFrontendDispatcher> m_frontendDispatcher;
    const Ref<HeapBackendDispatcher> m_backendDispatcher;
    WeakRef<InspectorEnvironment> m_environment;

    bool m_enabled { false };
    bool m_tracking { false };
    bool m_usesSnapshots { false };
    bool m_isBuildSharingAgent { false };
    Seconds m_gcStartTime { Seconds::nan() };

    // The shared build that this agent last serialized, so that it never serializes one build twice.
    uint64_t m_lastSharedSnapshotBuildIdentifier { 0 };

    // Filled while serializing a snapshot, which asks about every cell of the VM's snapshots.
    HashMap<JSC::JSGlobalObject*, bool> m_includedGlobalObjectsForSerialization;

    // Keep including these in later snapshots, since the frontend treats a cell that is missing from one as collected.
    BitVector m_includedNodeIdentifiersOfNoRealm;
};

} // namespace Inspector
