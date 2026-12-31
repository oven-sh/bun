/*
 * Copyright (C) 2026 Apple Inc. All rights reserved.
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

#include "CyclicModuleRecord.h"
#include "JSCell.h"
#include "JSPromise.h"
#include <wtf/RefPtr.h>

namespace JSC {

class ScriptFetcher;

// Table 45
// https://tc39.es/ecma262/#graphloadingstate-record
class ModuleGraphLoadingState final : public JSCell {
    friend class LLIntOffsetsExtractor;
public:
    using Base = JSCell;
    static constexpr unsigned StructureFlags = Base::StructureFlags | StructureIsImmortal;

    DECLARE_EXPORT_INFO;
    DECLARE_VISIT_CHILDREN;

    static constexpr DestructionMode needsDestruction = NeedsDestruction;
    static void destroy(JSCell*);

    template<typename CellType, SubspaceAccess mode>
    static GCClient::IsoSubspace* subspaceFor(VM& vm)
    {
        return vm.moduleGraphLoadingStateSpace<mode>();
    }

    inline static Structure* createStructure(VM&, JSGlobalObject*, JSValue);
    static ModuleGraphLoadingState* create(VM&, JSPromise*, RefPtr<ScriptFetcher>);

    JSPromise* promise() const { return m_promise.get(); }
    unsigned pendingModulesCount() const { return m_pendingModulesCount; }
    bool isLoading() const { return m_isLoading; }
    ScriptFetcher* scriptFetcher() const { return m_scriptFetcher.get(); }

    void setPendingModulesCount(unsigned count) { m_pendingModulesCount = count; }
    void setIsLoading(bool loading) { m_isLoading = loading; }

    void appendVisited(VM&, CyclicModuleRecord*);
#if ENABLE(AOT)
    // Removes the most recent entry for this module.
    void removeVisited(CyclicModuleRecord* cyclic)
    {
        if (m_rootState)
            m_rootState->removeVisited(cyclic);
        Locker locker { cellLock() };
        bool wasVisited = m_visited.removeLastMatching([&](const auto& visited) { return visited.get() == cyclic; });
        ASSERT_UNUSED(wasVisited, wasVisited);
        m_visitedSet.remove(cyclic);
    }

    // moduleLoadStep() gives each module its own state, and each state visits every record that is still New. On a cycle that is the whole cycle.
    // When a graph load requests a compiled record, the record's state points to the load's root state, so each compiled record is visited once per load, by the first state that reaches it.
    // Every record such a state visits, compiled or not, is also added to the root state's [[Visited]] list.
    void setRootState(VM& vm, ModuleGraphLoadingState* parentState) { m_rootState.set(vm, this, parentState->m_rootState ? parentState->m_rootState.get() : parentState); }
    bool hasRootState() const { return !!m_rootState; }
    ModuleGraphLoadingState* rootState() const { return m_rootState.get(); }
    // A request that the loader answers for a load of AOT::LoadsWithoutCells.
    bool isForLoadWithoutCells() const { return !!m_loadWithoutCells; }
    uint64_t loadWithoutCells() const { return *m_loadWithoutCells; }
    void setLoadWithoutCells(uint64_t number) { m_loadWithoutCells = number; }
    // Returns true if no other state of this load has visited the record yet, and marks it visited.
    bool markVisitedInRootState(VM& vm, CyclicModuleRecord* cyclic)
    {
        if (m_rootState->containsVisited(cyclic))
            return false;
        m_rootState->appendVisited(vm, cyclic);
        return true;
    }
#endif
    bool containsVisited(const AbstractModuleRecord* record) const { return m_visitedSet.contains(record); }
    void iterateVisited(NOESCAPE const auto& function) const
    {
        for (const auto& barrier : m_visited)
            function(barrier.get());
    }

    // innerModuleLoading() drains this queue iteratively instead of recursing
    // through hostLoadImportedModule -> continueModuleLoading. Entries are only
    // present while a drain is on the stack and are otherwise reachable via the
    // module registry / referrer.loadedModules, so raw pointers need no GC visit.
    void enqueueInnerLoad(AbstractModuleRecord* record) { m_innerLoadQueue.append(record); }
    AbstractModuleRecord* takeInnerLoad() { return m_innerLoadQueue.isEmpty() ? nullptr : m_innerLoadQueue.takeLast(); }
    bool drainingInnerLoad() const { return m_drainingInnerLoad; }
    void setDrainingInnerLoad(bool draining) { m_drainingInnerLoad = draining; }
    unsigned takePendingModule() { return --m_pendingModulesCount; }

    // Combined-promise AND-join state used by top-level loadModule (mirrors ModuleLoaderPayload's same-named fields).
    bool decrementRemaining()
    {
        ASSERT(m_remainingFulfillments > 0);
        return !--m_remainingFulfillments;
    }
    JSValue fulfillment() const { return m_fulfillment.get(); }
    void setFulfillment(VM& vm, JSValue value) { m_fulfillment.set(vm, this, value); }


private:
    ModuleGraphLoadingState(VM&, Structure*, JSPromise*, RefPtr<ScriptFetcher>);

    void finishCreation(VM&);

    // [[PromiseCapability]]
    WriteBarrier<JSPromise> m_promise;
    // [[Visited]]
    Vector<WriteBarrier<CyclicModuleRecord>, 8> m_visited;
    // Contains the same contents as m_visited, so no write barriers needed. Typed
    // as AbstractModuleRecord* so the hot containsVisited() check can run before
    // dynamicDowncast on the per-edge fast path.
    HashSet<const AbstractModuleRecord*> m_visitedSet;
    Vector<AbstractModuleRecord*, 8> m_innerLoadQueue;
#if ENABLE(AOT)
    WriteBarrier<ModuleGraphLoadingState> m_rootState;
    std::optional<uint64_t> m_loadWithoutCells;
#endif
    // Slot used only at top-level loadModule to AND-join loadPromise and statePromise into combinedPromise.
    WriteBarrier<Unknown> m_fulfillment;
    // [[PendingModulesCount]]
    unsigned m_pendingModulesCount { 1 };
    uint8_t m_remainingFulfillments { 2 };
    // [[IsLoading]]
    bool m_isLoading { true };
    bool m_drainingInnerLoad { false };
    // [[HostDefined]]
    const RefPtr<ScriptFetcher> m_scriptFetcher;
};

} // namespace JSC
