/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#pragma once

#if ENABLE(AOT)

#include "AOTModuleTable.h"
#include "AOTVector.h"
#include "AbstractModuleRecord.h"
#include "ModuleGraphWalk.h"
#include "Strong.h"
#include <wtf/BitVector.h>
#include <wtf/Deque.h>
#include <wtf/HashMap.h>
#include <wtf/HashSet.h>
#include <wtf/SegmentedVector.h>
#include <wtf/TZoneMalloc.h>
#include <wtf/WeakRandom.h>

namespace JSC {

class JSPromise;
class ModuleGraphLoadingState;
class ModuleLoadingContext;
class ModuleRegistryEntry;

namespace AOT {

class ModuleRecord;
class Modules;

// The module loader goes step by step through a graph that another load is already going through. Here it does so without a record, a registry
// entry and promises for each module: a step is the same job in the same queue, so it runs when the loader's would. A module gets its cells when
// somebody else asks for it, and from then on its jobs run the loader's own steps.
class LoadsWithoutCells {
    WTF_MAKE_NONCOPYABLE(LoadsWithoutCells);
    WTF_MAKE_TZONE_ALLOCATED(LoadsWithoutCells);
public:
    explicit LoadsWithoutCells(Modules&);
    ~LoadsWithoutCells();

    bool isEmpty() const { return m_loaded.isEmpty(); }
    bool contains(ModuleID module) const { return module.index() < m_numbers.size() && m_numbers[module.index()]; }
    bool hasRequests(ModuleID) const;
    bool isNewWithoutRecord(ModuleID) const;
    bool isUnlinkedWithoutRecord(ModuleID) const;
    void forgetLoadsIfDone();
    void clear();

    bool tryLoadRequests(ModuleID, ModuleRecord*, ModuleGraphLoadingState&);
    void runSteps(int32_t batch);
    bool hasFetchToPipe(int32_t batch) const;
    void didFetch(ModuleID);
    void didLoadRequest(ModuleGraphLoadingState& payload, AbstractModuleRecord*);
    ModuleGraphLoadingState* giveCellsToAll(ModuleGraphLoadingState& payload);
    void giveCells(const Identifier& key);
    void didEndLoad(const ModuleGraphLoadingState&);
    void didMakeRecord(ModuleID, ModuleRecord&);

private:
    enum class Step : uint8_t { PipeFetch, SettleFetch, StoreRecord, LoadRequests, Finish, FinishForLaterImporter };

    // The steps that stand next to each other in the queue of jobs are one job.
    struct QueuedStep {
        Step step;
        uint32_t number;
        ModuleID module;
    };
    struct Batch {
        int32_t number { 0 };
        Vector<QueuedStep> steps;
    };

    struct Graph {
        WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(Graph);

        Strong<ModuleGraphLoadingState> root;
        BitVector visited;
    };

    // What the loader keeps in a ModuleGraphLoadingState.
    struct CellsOfLoad {
        WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(CellsOfLoad);

        Strong<ModuleGraphLoadingState> state;
        Strong<ModuleRecord> record;
        Strong<ModuleGraphLoadingState> payload;
    };
    struct Load {
        CellsOfLoad& ensureCells()
        {
            if (!cells)
                cells = makeUnique<CellsOfLoad>();
            return *cells;
        }
        ModuleGraphLoadingState* state() const { return cells ? cells->state.get() : nullptr; }

        void enqueueInnerLoad(ModuleID module) { toVisit.append(module); }
        ModuleID takeInnerLoad() { return toVisit.isEmpty() ? ModuleID() : toVisit.takeLast(); }
        bool drainingInnerLoad() const { return isVisiting; }
        void setDrainingInnerLoad(bool draining) { isVisiting = draining; }
        bool containsVisited(ModuleID module) const { return manyVisited ? manyVisited->contains(module) : visited.contains(module); }
        void appendVisited(ModuleID module)
        {
            visited.append(module);
            if (manyVisited)
                manyVisited->add(module);
            else if (visited.size() > 16) [[unlikely]] {
                manyVisited = makeUnique<HashSet<ModuleID>>();
                for (ModuleID each : visited)
                    manyVisited->add(each);
            }
        }
        unsigned takePendingModule() { return --pending; }

        ModuleID module;
        uint32_t graph { 0 };
        uint32_t pending { 0 };
        bool isVisiting { false };
        bool isOver { false };
        bool mayQueueEnd { true };
        bool isEnteredByLoader { false };
        Vector<ModuleID, 1> visited;
        Vector<ModuleID, 2> toVisit;
        std::unique_ptr<HashSet<ModuleID>> manyVisited;
        std::unique_ptr<CellsOfLoad> cells;
    };

    // A module's requests are those of its first walk, also for a load that comes to it after some of them have run.
    struct Requests {
        uint32_t first { 0 };
        uint32_t count { 0 };
    };

    struct Importer {
        uint32_t load { 0 };
        ModuleID module;
    };

    // What the loader keeps in a ModuleRegistryEntry.
    struct CellsOfModule {
        WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(CellsOfModule);

        Strong<ModuleRecord> record;
        Strong<ModuleRegistryEntry> entry;
        Strong<ModuleLoadingContext> context;
        Strong<JSPromise> modulePromise;
        Strong<JSPromise> loadPromise;
    };
    struct LaterImporter {
        Importer importer;
        uint32_t next { 0 };
    };

    struct LoadedModule {
        bool hasCells() const { return !!cells; }

        ModuleID module;
        uint32_t number { 0 };
        Importer importer;
        Requests requests;
        std::optional<uint32_t> load;
        std::optional<Step> queued;
        bool isFetched { false };
        bool hasRecord { false };
        bool isLoaded { false };
        bool isUnlinked { false };
        uint32_t firstLaterImporter { 0 }; // Places in m_laterImporters, from 1.
        uint32_t lastLaterImporter { 0 };
        std::unique_ptr<CellsOfModule> cells;
    };

    bool isDone() const;
    void clearLoads();
    bool mayLoadWithoutCells() const;
    bool isLoadedWithoutCells(ModuleID);
    bool doesLoaderHaveRecord(ModuleID);
    uint32_t graphOf(ModuleGraphLoadingState&);
    uint32_t addLoad(ModuleID, uint32_t graph);
    LoadedModule* find(ModuleID) const;
    LoadedModule& add(ModuleID);
    Requests walkRequests(ModuleID);
    ModuleVisit visit(uint32_t load, ModuleID);
    void request(uint32_t load, ModuleID importer, ModuleID target);
    void requestFromLoader(uint32_t load, ModuleID importer, ModuleID target);
    void requestFromLoader(uint32_t load, ModuleRecord& importer, const AbstractModuleRecord::ModuleRequest&);
    void walk(uint32_t load, ModuleID start);
    void continueLoad(uint32_t load, ModuleID target);
    void endLoad(uint32_t load);
    void finish(LoadedModule&);
    void queue(LoadedModule&, Step);
    void queueStep(const QueuedStep& step) { queueSteps({ &step, 1 }); }
    void queueSteps(std::span<const QueuedStep>);
    size_t advanceFetches(std::span<QueuedStep>);
    bool isVisited(const Load&, ModuleID);
    void appendLaterImporter(LoadedModule&, Importer);
    void takeLaterImporters(LoadedModule&, NOESCAPE const auto&);
    void runStep(const QueuedStep&);
    Requests requestsOf(ModuleID) const;
    void giveCells(LoadedModule&);
    void runStepOfLoader(LoadedModule&, Step);
    ModuleRecord* recordOf(ModuleID);
    ModuleGraphLoadingState* payloadOf(uint32_t load);
    void giveCellsAtRandom(LoadedModule&);

    Modules& m_modules;
    Vector<std::unique_ptr<Graph>, 1> m_graphs;
    SegmentedVector<Load, 32> m_loads;
    SegmentedVector<LoadedModule, 32> m_loaded;
    Vector<uint32_t> m_numbers; // By module: its place in m_loaded, from 1.
    Vector<ModuleID> m_requests;
    Vector<LaterImporter> m_laterImporters;
    HashMap<ModuleID, Requests> m_requestsOfRecords;
    Deque<Batch, 2> m_batches;
    uint32_t m_numberOfNextBatch { 0 };
    uint64_t m_firstLoad { 0 };
    unsigned m_stepsUnderWay { 0 };
    bool m_isAskingLoader { false };
    bool m_isLeftToLoader { false };
    std::optional<WeakRandom> m_random;
};

} // namespace AOT
} // namespace JSC

#endif // ENABLE(AOT)
