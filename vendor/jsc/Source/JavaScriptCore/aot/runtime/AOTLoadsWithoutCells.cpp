/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTLoadsWithoutCells.h"

#if ENABLE(AOT)

#include "AOTInstance.h"
#include "AOTModuleMicrotasks.h"
#include "AOTModules.h"
#include "AOTRuntimeReporter.h"
#include "AOTState.h"
#include "AOTVMState.h"
#include "JSCInlines.h"
#include "JSMicrotask.h"
#include "JSModuleLoader.h"
#include "MicrotaskQueueInlines.h"
#include "ModuleGraphLoadingState.h"
#include "ModuleLoadingContext.h"
#include "ModuleRegistryEntry.h"
#include "StrongInlines.h"
#include "VMInlines.h"
#include <algorithm>
#include <wtf/SetForScope.h>
#include <wtf/TZoneMallocInlines.h>

namespace JSC { namespace AOT {

WTF_MAKE_TZONE_ALLOCATED_IMPL(LoadsWithoutCells);

void LoadsWithoutCells::walk(uint32_t number, ModuleID start)
{
    auto scope = DECLARE_THROW_SCOPE(*m_modules.m_instance.vm);
    walkModules(
        m_loads[number], start,
        [&](ModuleID module) {
            ModuleVisit result = visit(number, module);
            EXCEPTION_ASSERT(!!scope.exception() == (result == ModuleVisit::Threw));
            return result;
        },
        [&](ModuleID) {
            scope.release();
            endLoad(number);
        });
}

LoadsWithoutCells::LoadsWithoutCells(Modules& modules)
    : m_modules(modules)
{
    if (unsigned seed = Options::moduleLoadingRandomSeed()) [[unlikely]]
        m_random = WeakRandom(seed);
}

LoadsWithoutCells::~LoadsWithoutCells() = default;

// A load that failed leaves steps of other modules behind, which outlive the promise of the import.
bool LoadsWithoutCells::isDone() const
{
    if (m_stepsUnderWay || !m_batches.isEmpty())
        return false;
    for (size_t index = 0; index < m_loads.size(); ++index) {
        const Load& load = m_loads[index];
        if (!load.isOver && (!load.state() || load.state()->isLoading()))
            return false;
    }
    for (size_t index = 0; index < m_loaded.size(); ++index) {
        const LoadedModule& loaded = m_loaded[index];
        if (loaded.queued || !loaded.isFetched)
            return false;
    }
    return true;
}

void LoadsWithoutCells::forgetLoadsIfDone()
{
    if (m_loads.isEmpty() || !isDone())
        return;
    // A later import() of a module that has not run finds in the registry that it is loaded.
    Vector<std::pair<ModuleID, bool>> notRun;
    for (const LoadedModule& loaded : m_loaded) {
        if (!loaded.hasCells() && m_modules.status(loaded.module) != ModuleStatus::Evaluated)
            notRun.append({ loaded.module, loaded.isUnlinked });
    }
    if (notRun.size() == m_loaded.size())
        clearLoads();
    else {
        clear();
        for (auto [module, isUnlinked] : notRun)
            add(module).isUnlinked = isUnlinked;
    }
    for (LoadedModule& loaded : m_loaded) {
        loaded.isFetched = true;
        loaded.hasRecord = true;
        loaded.isLoaded = true;
        loaded.requests = { };
        loaded.firstLaterImporter = 0;
        loaded.lastLaterImporter = 0;
    }
    if (isEmpty())
        m_modules.loader()->setRealmWithLoadsWithoutCells(nullptr);
}

void LoadsWithoutCells::clear()
{
    clearLoads();
    m_loaded.clear();
    m_numbers.clear();
}

void LoadsWithoutCells::clearLoads()
{
    m_firstLoad += m_loads.size();
    m_graphs.clear();
    m_loads.clear();
    m_requests.clear();
    m_laterImporters.clear();
    m_requestsOfRecords.clear();
    m_batches.clear();
    m_isLeftToLoader = false;
}

auto LoadsWithoutCells::add(ModuleID module) -> LoadedModule&
{
    if (m_numbers.isEmpty())
        m_numbers.fill(0, m_modules.m_table.size());
    LoadedModule& loaded = m_loaded.alloc();
    loaded.module = module;
    loaded.number = m_loaded.size() - 1;
    m_numbers[module.index()] = m_loaded.size();
    return loaded;
}

bool LoadsWithoutCells::mayLoadWithoutCells() const
{
    Modules& modules = m_modules;
    VM& vm = *modules.m_instance.vm;
    if (modules.isTestRun() || vm.synchronousModuleQueue())
        return false;
    if (modules.m_mocks || modules.m_activeMockCount || !modules.m_modulesWithPendingMock.isEmpty() || !modules.m_evictedFiles.isEmpty())
        return false;
    if (modules.m_table.hasSourceStamps())
        return false;
    return !modules.host().hasResolvePlugins || !modules.host().hasResolvePlugins(modules.m_instance.globalObject);
}

bool LoadsWithoutCells::isLoadedWithoutCells(ModuleID module)
{
    const ModuleData& moduleData = m_modules.data(module);
    if (!m_modules.isLoadedWithRequests(module) || m_modules.isCommonJSModuleOrFacade(module) || moduleData.isLoadedByLoader() || moduleData.reachesUncompiledCode())
        return false;
    if (m_modules.loadFailure(module)) [[unlikely]]
        return false;
    return std::ranges::none_of(m_modules.m_table.imports(module), [](const ModuleRequestData& request) {
        return request.isDeferred;
    });
}

// The loader finishes a request of a module that its registry holds the record of at once.
bool LoadsWithoutCells::doesLoaderHaveRecord(ModuleID module)
{
    ModuleRecord* record = m_modules.recordIfExists(module);
    if (!record || m_modules.isEntryPointOfRealm(module) || m_modules.m_instance.vm->synchronousModuleQueue())
        return false;
    ModuleRegistryEntry* entry = m_modules.loader()->moduleMap().get({ record->moduleKey().impl(), ScriptFetchParameters::Type::JavaScript }).get();
    return entry && entry->record() == record && !entry->fetchError();
}

LoadsWithoutCells::LoadedModule* LoadsWithoutCells::find(ModuleID module) const
{
    return contains(module) ? const_cast<LoadedModule*>(&m_loaded[m_numbers[module.index()] - 1]) : nullptr;
}

auto LoadsWithoutCells::requestsOf(ModuleID module) const -> Requests
{
    if (LoadedModule* loaded = find(module))
        return loaded->requests;
    return m_requestsOfRecords.isEmpty() ? Requests { } : m_requestsOfRecords.get(module);
}

// Like requestedModules() of a record that the loader has walked.
bool LoadsWithoutCells::hasRequests(ModuleID module) const
{
    return requestsOf(module).count;
}

bool LoadsWithoutCells::isNewWithoutRecord(ModuleID module) const
{
    LoadedModule* loaded = find(module);
    return loaded && !loaded->isUnlinked && m_modules.storedStatus(module) == StoredModuleStatus::Unlinked;
}

bool LoadsWithoutCells::isUnlinkedWithoutRecord(ModuleID module) const
{
    LoadedModule* loaded = find(module);
    return loaded && loaded->isUnlinked && m_modules.storedStatus(module) == StoredModuleStatus::Unlinked;
}

uint32_t LoadsWithoutCells::graphOf(ModuleGraphLoadingState& state)
{
    ModuleGraphLoadingState* root = state.rootState() ? state.rootState() : &state;
    size_t known = m_graphs.findIf([&](const auto& graph) { return graph->root.get() == root; });
    if (known != notFound)
        return known;
    auto graph = makeUnique<Graph>();
    graph->root.set(*m_modules.m_instance.vm, root);
    m_graphs.append(WTF::move(graph));
    return m_graphs.size() - 1;
}

uint32_t LoadsWithoutCells::addLoad(ModuleID module, uint32_t graph)
{
    Load& load = m_loads.alloc();
    load.module = module;
    load.graph = graph;
    load.pending = 1;
    load.mayQueueEnd = false;
    return m_loads.size() - 1;
}

bool LoadsWithoutCells::tryLoadRequests(ModuleID module, ModuleRecord* record, ModuleGraphLoadingState& state)
{
    if (m_isAskingLoader || m_isLeftToLoader || !mayLoadWithoutCells() || !isLoadedWithoutCells(module)) {
        if (!hasRequests(module))
            return false;
        Requests requests = requestsOf(module);
        for (uint32_t place = requests.first; place < requests.first + requests.count; ++place) {
            ModuleID target = m_requests[place];
            Identifier key = m_modules.keyOfRequest(target);
            record->appendRequestedModule(key, nullptr, ModulePhase::Evaluation);
            record->didRequestCompiledModule(key, target);
        }
        return true;
    }
    uint32_t graph = graphOf(state);
    uint32_t number = addLoad(module, graph);
    Load& load = m_loads[number];
    load.ensureCells().state.set(*m_modules.m_instance.vm, &state);
    load.cells->record.set(*m_modules.m_instance.vm, record);
    load.isEnteredByLoader = true;
    load.appendVisited(module);
    m_graphs[graph]->visited.set(module.index());
    SetForScope stepsUnderWay(m_stepsUnderWay, m_stepsUnderWay + 1);
    auto scope = DECLARE_THROW_SCOPE(*m_modules.m_instance.vm);
    walk(number, module);
    RETURN_IF_EXCEPTION(scope, true);
    if (load.isOver)
        return true;
    load.mayQueueEnd = true;
    state.setPendingModulesCount(state.pendingModulesCount() + 1);
    return true;
}

ModuleVisit LoadsWithoutCells::visit(uint32_t number, ModuleID module)
{
    VM& vm = *m_modules.m_instance.vm;
    auto scope = DECLARE_THROW_SCOPE(vm);
    Load& load = m_loads[number];
    LoadedModule* loaded = find(module);
    bool isOnWayOfLoad = !m_modules.m_levelsOfLoads.isEmpty() && m_modules.m_levelsOfLoads.contains(module);
    if (loaded && isOnWayOfLoad)
        giveCells(*loaded);
    StoredModuleStatus stored = m_modules.storedStatus(module);
    ModuleRecord* record = stored == StoredModuleStatus::InRecord ? m_modules.recordIfExists(module) : nullptr;
    bool isLoadedByLoader = false;
    if (!std::exchange(load.isEnteredByLoader, false)) {
        bool isNew = record ? record->status() == CyclicModuleRecord::Status::New : loaded && !loaded->isUnlinked && stored == StoredModuleStatus::Unlinked;
        if (!isNew || load.containsVisited(module))
            return ModuleVisit::IsOver;
        Graph& graph = *m_graphs[load.graph];
        bool wasVisited = graph.visited.set(module.index());
        if (record) {
            wasVisited |= graph.root->containsVisited(record);
            if (!wasVisited)
                graph.root->appendVisited(vm, record);
        }
        // What nested loads have visited, the load at the root of the graph has visited.
        if (wasVisited && load.state() && load.state() == graph.root.get())
            return ModuleVisit::IsOver;
        bool isWithoutRequests = record && !m_modules.isLoadedWithRequests(module) && record->requestedModules().isEmpty();
        isLoadedByLoader = record && !isWithoutRequests && !hasRequests(module) && (!loaded || isOnWayOfLoad || !record->requestedModules().isEmpty());
        if (wasVisited || !isLoadedByLoader)
            m_modules.countLoaderStep();
        if (wasVisited)
            return ModuleVisit::IsOver;
        load.appendVisited(module);
        if (!isLoadedByLoader)
            countEvent(vm, RuntimeCounterID::RecordsForStatesOfLoads);
        if (isWithoutRequests)
            return ModuleVisit::IsOver;
    }

    if (isLoadedByLoader) {
        {
            SetForScope isAskingLoader(m_isAskingLoader, true);
            record->willLoadRequests(*payloadOf(number));
        }
        RETURN_IF_EXCEPTION(scope, ModuleVisit::Threw);
        auto requests = record->requestedModules();
        load.pending += requests.size();
        for (const AbstractModuleRecord::ModuleRequest& request : requests) {
            requestFromLoader(number, *record, request);
            RETURN_IF_EXCEPTION(scope, ModuleVisit::Threw);
        }
        return ModuleVisit::IsOver;
    }

    Requests requests = loaded ? loaded->requests : requestsOf(module);
    if (!requests.count) {
        requests = walkRequests(module);
        RETURN_IF_EXCEPTION(scope, ModuleVisit::Threw);
        if (loaded)
            loaded->requests = requests;
        else if (requests.count)
            m_requestsOfRecords.set(module, requests);
    }
    load.pending += requests.count;
    for (uint32_t place = requests.first; place < requests.first + requests.count; ++place) {
        request(number, module, m_requests[place]);
        RETURN_IF_EXCEPTION(scope, ModuleVisit::Threw);
    }
    return ModuleVisit::IsOver;
}

auto LoadsWithoutCells::walkRequests(ModuleID module) -> Requests
{
    VM& vm = *m_modules.m_instance.vm;
    auto scope = DECLARE_THROW_SCOPE(vm);
    countEvent(vm, RuntimeCounterID::CompiledModulesWalkedByLoader);
    Requests requests { static_cast<uint32_t>(m_requests.size()), 0 };
    bool comesInOrderOfRequests = false;
    for (const ModuleRequestData& request : m_modules.m_table.imports(module)) {
        if (request.isHoisted)
            continue;
        ModuleID target = request.targetModule();
        bool isLoadedHere = contains(target) && m_modules.storedStatus(target) == StoredModuleStatus::Unlinked;
        if (!isLoadedHere) {
            if (m_modules.wasLoadedWithEarlierGraph(target))
                continue;
            if (m_modules.isCommonJSModuleOrFacade(target)) {
                m_modules.noteRequestOfCommonJSFile(target, comesInOrderOfRequests);
                RETURN_IF_EXCEPTION(scope, { });
            } else if (m_modules.data(target).kind != ModuleKind::Data && !m_modules.isFileOfProgram(target) && !m_modules.isBuiltinModuleNewToLoader(target))
                continue;
        }
        if (std::ranges::find(m_requests.subspan(requests.first), target) == m_requests.subspan(requests.first).end())
            m_requests.append(target);
    }
    requests.count = m_requests.size() - requests.first;
    return requests;
}

void LoadsWithoutCells::request(uint32_t number, ModuleID importer, ModuleID target)
{
    if (LoadedModule* loaded = find(target)) {
        if (!loaded->hasCells()) {
            if (loaded->hasRecord)
                return continueLoad(number, target);
            appendLaterImporter(*loaded, { number, importer });
            return;
        }
        if (doesLoaderHaveRecord(target))
            return continueLoad(number, target);
        return requestFromLoader(number, importer, target);
    }
    if (m_modules.recordIfExists(target)) {
        if (doesLoaderHaveRecord(target))
            return continueLoad(number, target);
        return requestFromLoader(number, importer, target);
    }
    if (m_isLeftToLoader || m_modules.m_instance.vm->synchronousModuleQueue() || m_modules.m_levelsOfLoads.contains(target) || !m_modules.isNotLoaded(target) || !isLoadedWithoutCells(target))
        return requestFromLoader(number, importer, target);

    m_modules.noteThatGraphBegins(target);
    if (isEmpty())
        m_modules.loader()->setRealmWithLoadsWithoutCells(m_modules.m_instance.globalObject);
    LoadedModule& loaded = add(target);
    loaded.importer = { number, importer };
    if (!m_modules.tryDeferFetchWithoutCells(target, importer))
        queue(loaded, Step::PipeFetch);
    m_modules.countLoaderStep();
}

void LoadsWithoutCells::requestFromLoader(uint32_t number, ModuleRecord& record, const AbstractModuleRecord::ModuleRequest& request)
{
    VM& vm = *m_modules.m_instance.vm;
    auto scope = DECLARE_THROW_SCOPE(vm);
    // The registry may have dropped the module since: a CommonJS file that throws leaves it.
    if (auto loaded = record.loadedModules().find(ModuleMapKey { request.m_specifier.impl(), request.type() }); loaded != record.loadedModules().end()) {
        if (auto* target = dynamicDowncast<ModuleRecord>(loaded->value.m_module.get()))
            RELEASE_AND_RETURN(scope, continueLoad(number, target->module()));
    }
    ModuleGraphLoadingState* payload = payloadOf(number);
    uint8_t flagsBefore = record.willLoadImportedModule(request.m_specifier);
    JSPromise* promise = m_modules.loader()->hostLoadImportedModule(m_modules.m_instance.globalObject, static_cast<CyclicModuleRecord*>(&record), request, payload, nullptr, false);
    record.didLoadImportedModule(flagsBefore);
    RETURN_IF_EXCEPTION(scope, void());
    if (!record.loadedModules().contains(ModuleMapKey { request.m_specifier.impl(), request.type() }))
        promise->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::ModuleGraphLoadingError, nullptr, payload);
}

void LoadsWithoutCells::requestFromLoader(uint32_t number, ModuleID importer, ModuleID target)
{
    ModuleRecord* record = recordOf(importer);
    Identifier key = m_modules.keyOfRequest(target);
    record->didRequestCompiledModule(key, target);
    requestFromLoader(number, *record, { key, nullptr, ModulePhase::Evaluation });
}

void LoadsWithoutCells::continueLoad(uint32_t number, ModuleID target)
{
    Load& load = m_loads[number];
    if (load.isOver || (load.state() && !load.state()->isLoading()))
        return;
    if (!isVisited(load, target))
        walk(number, target);
    else if (!load.takePendingModule())
        endLoad(number);
}

// visit(), of a module that no load has to go through any more.
bool LoadsWithoutCells::isVisited(const Load& load, ModuleID module)
{
    if (load.containsVisited(module))
        return true;
    if (load.isVisiting || !m_modules.m_levelsOfLoads.isEmpty())
        return false;
    LoadedModule* loaded = find(module);
    if (!loaded || loaded->hasCells())
        return false;
    StoredModuleStatus stored = m_modules.storedStatus(module);
    if (stored == StoredModuleStatus::InRecord)
        return false;
    if (loaded->isUnlinked || stored != StoredModuleStatus::Unlinked)
        return true;
    const Graph& graph = *m_graphs[load.graph];
    if (!graph.visited.get(module.index()))
        return false;
    if (!load.state() || load.state() != graph.root.get())
        m_modules.countLoaderStep();
    return true;
}

void LoadsWithoutCells::endLoad(uint32_t number)
{
    Load& load = m_loads[number];
    load.isOver = true;
    if (!load.mayQueueEnd)
        return;
    if (ModuleGraphLoadingState* state = load.state())
        m_modules.loader()->continueModuleLoading(m_modules.m_instance.globalObject, state, ModulePhase::Evaluation, static_cast<AbstractModuleRecord*>(load.cells->record.get()));
    else
        queue(*find(load.module), Step::Finish);
}

void LoadsWithoutCells::finish(LoadedModule& loaded)
{
    auto scope = DECLARE_THROW_SCOPE(*m_modules.m_instance.vm);
    continueLoad(loaded.importer.load, loaded.module);
    RETURN_IF_EXCEPTION(scope, void());
    loaded.isLoaded = true;
    Vector<QueuedStep, 8> steps;
    takeLaterImporters(loaded, [&](const Importer& importer) {
        steps.append({ Step::FinishForLaterImporter, importer.load, loaded.module });
    });
    if (!steps.isEmpty())
        queueSteps(steps.span());
}

void LoadsWithoutCells::appendLaterImporter(LoadedModule& loaded, Importer importer)
{
    m_laterImporters.append({ importer });
    uint32_t place = m_laterImporters.size();
    if (uint32_t last = std::exchange(loaded.lastLaterImporter, place))
        m_laterImporters[last - 1].next = place;
    else
        loaded.firstLaterImporter = place;
}

ALWAYS_INLINE void LoadsWithoutCells::takeLaterImporters(LoadedModule& loaded, NOESCAPE const auto& functor)
{
    loaded.lastLaterImporter = 0;
    for (uint32_t place = std::exchange(loaded.firstLaterImporter, 0); place;) {
        LaterImporter later = m_laterImporters[place - 1];
        functor(later.importer);
        place = later.next;
    }
}

void LoadsWithoutCells::queue(LoadedModule& loaded, Step step)
{
    loaded.queued = step;
    queueStep({ step, loaded.number, loaded.module });
}

void LoadsWithoutCells::queueSteps(std::span<const QueuedStep> steps)
{
    VM& vm = *m_modules.m_instance.vm;
    JSGlobalObject* realm = m_modules.m_instance.globalObject;
    auto* synchronousQueue = vm.synchronousModuleQueue();
    // A load that runs files counts the jobs in the queue, until it hands the graph over.
    bool needsOneJobPerStep = synchronousQueue || (m_modules.m_innermostEagerLoad && !(m_modules.m_moduleBeingTransferred && m_modules.m_innermostEagerLoad->transferredModule));
    bool mayJoinBatch = !m_batches.isEmpty() && !needsOneJobPerStep;
    if (mayJoinBatch && realm->microtaskQueue().endsWith(InternalMicrotask::CompiledModuleLoadStep, jsNumber(m_batches.last().number))) {
        m_batches.last().steps.append(steps);
        return;
    }
    if (steps.size() > 1 && needsOneJobPerStep) [[unlikely]] {
        for (const QueuedStep& step : steps)
            queueStep(step);
        return;
    }
    auto number = static_cast<int32_t>(m_numberOfNextBatch++);
    m_batches.append(Batch { number, Vector<QueuedStep>(steps) });
    if (synchronousQueue) [[unlikely]]
        vm.m_synchronousModuleQueue->tasks.append({ InternalMicrotask::CompiledModuleLoadStep, 0, jsNumber(number), jsUndefined(), jsUndefined() });
    else
        realm->queueMicrotask(vm, InternalMicrotask::CompiledModuleLoadStep, 0, jsNumber(number), jsUndefined(), jsUndefined());
}

bool LoadsWithoutCells::hasFetchToPipe(int32_t number) const
{
    for (const Batch& batch : m_batches) {
        if (batch.number == number)
            return batch.steps.containsIf([](const QueuedStep& step) { return step.step == Step::PipeFetch; });
    }
    return false;
}

void LoadsWithoutCells::runSteps(int32_t number)
{
    VM& vm = *m_modules.m_instance.vm;
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto isIt = [&](const Batch& batch) {
        return batch.number == number;
    };
    if (!m_batches.containsIf(isIt))
        return;
    SetForScope stepsUnderWay(m_stepsUnderWay, m_stepsUnderWay + 1);
    Batch batch = m_batches.takeFirst(isIt);
    for (size_t place = 0; place < batch.steps.size(); ++place) {
        if (size_t count = advanceFetches(batch.steps.mutableSpan().subspan(place))) {
            queueSteps(batch.steps.subspan(place, count));
            place += count - 1;
        } else
            runStep(batch.steps[place]);
        // As the queue does between two jobs. Steps that Modules::runStepsOfLoaderInFrontOf() runs stand inside a file that is running.
        bool isBetweenJobs = place + 1 < batch.steps.size() && !m_modules.m_moduleBeingTransferred;
        if (isBetweenJobs && !scope.exception() && vm.isMicrotaskTickCallbackRequested()) [[unlikely]]
            vm.callMicrotaskTickCallback();
        if (scope.exception()) [[unlikely]] {
            for (const QueuedStep& step : batch.steps.subspan(place + 1))
                queueStep(step);
            return;
        }
    }
}

// Nothing but the step that follows comes of the first steps of a module without cells.
size_t LoadsWithoutCells::advanceFetches(std::span<QueuedStep> steps)
{
    if (m_random) [[unlikely]]
        return 0;
    size_t count = 0;
    for (QueuedStep& queued : steps) {
        if (queued.step >= Step::LoadRequests)
            break;
        LoadedModule& loaded = m_loaded[queued.number];
        if (loaded.hasCells())
            break;
        if (queued.step == Step::PipeFetch)
            loaded.isFetched = true;
        else if (queued.step == Step::StoreRecord)
            loaded.hasRecord = true;
        queued.step = static_cast<Step>(static_cast<uint8_t>(queued.step) + 1);
        loaded.queued = queued.step;
        ++count;
    }
    return count;
}

void LoadsWithoutCells::runStep(const QueuedStep& queued)
{
    if (queued.step == Step::FinishForLaterImporter)
        return continueLoad(queued.number, queued.module);
    LoadedModule& loaded = m_loaded[queued.number];
    if (m_random) [[unlikely]]
        giveCellsAtRandom(loaded);
    if (queued.step == Step::LoadRequests && !m_modules.m_levelsOfLoads.isEmpty() && m_modules.m_levelsOfLoads.contains(loaded.module))
        giveCells(loaded);
    loaded.queued = std::nullopt;
    if (loaded.hasCells())
        return runStepOfLoader(loaded, queued.step);
    switch (queued.step) {
    case Step::PipeFetch:
        loaded.isFetched = true;
        return queue(loaded, Step::SettleFetch);
    case Step::SettleFetch:
        return queue(loaded, Step::StoreRecord);
    case Step::StoreRecord:
        loaded.hasRecord = true;
        return queue(loaded, Step::LoadRequests);
    case Step::LoadRequests: {
        uint32_t own = addLoad(loaded.module, m_loads[loaded.importer.load].graph);
        loaded.load = own;
        auto scope = DECLARE_THROW_SCOPE(*m_modules.m_instance.vm);
        walk(own, loaded.module);
        RETURN_IF_EXCEPTION(scope, void());
        m_loads[own].mayQueueEnd = true;
        if (m_loads[own].isOver)
            queue(loaded, Step::Finish);
        return;
    }
    case Step::Finish:
        return finish(loaded);
    case Step::FinishForLaterImporter:
        break;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

void LoadsWithoutCells::didFetch(ModuleID module)
{
    if (LoadedModule* loaded = find(module))
        queue(*loaded, Step::PipeFetch);
}

void LoadsWithoutCells::didLoadRequest(ModuleGraphLoadingState& payload, AbstractModuleRecord* record)
{
    SetForScope stepsUnderWay(m_stepsUnderWay, m_stepsUnderWay + 1);
    uint64_t number = payload.loadWithoutCells();
    if (number >= m_firstLoad)
        continueLoad(number - m_firstLoad, uncheckedDowncast<ModuleRecord>(record)->module());
}

void LoadsWithoutCells::didEndLoad(const ModuleGraphLoadingState& state)
{
    for (const auto& graph : m_graphs) {
        if (graph->root.get() != &state)
            continue;
        for (LoadedModule& loaded : m_loaded) {
            if (!graph->visited.get(loaded.module.index()))
                continue;
            loaded.isUnlinked = true;
            if (ModuleRecord* record = m_modules.recordIfExists(loaded.module); record && record->status() == CyclicModuleRecord::Status::New)
                record->setStatus(CyclicModuleRecord::Status::Unlinked);
        }
    }
}

ModuleRecord* LoadsWithoutCells::recordOf(ModuleID module)
{
    // Making the record of a module that a load without cells came to runs no code, see isLoadedWithoutCells().
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(*m_modules.m_instance.vm);
    SetForScope isWalkingRequests(m_modules.m_isWalkingRequests, true);
    ModuleRecord* record = m_modules.exposeRecord(module, Modules::RecordHolder::Loader);
    scope.assertNoExceptionExceptTermination();
    return record;
}

void LoadsWithoutCells::didMakeRecord(ModuleID module, ModuleRecord& record)
{
    LoadedModule* loaded = find(module);
    if (!loaded || record.status() != CyclicModuleRecord::Status::New)
        return;
    record.setIsRequestedByWalkedModule();
    if (loaded->isUnlinked)
        record.setStatus(CyclicModuleRecord::Status::Unlinked);
    for (const auto& graph : m_graphs) {
        if (graph->visited.get(module.index()) && !graph->root->containsVisited(&record))
            graph->root->appendVisited(*m_modules.m_instance.vm, &record);
    }
}

static JSPromise* createHandledPromise(VM& vm, JSGlobalObject* realm)
{
    JSPromise* promise = JSPromise::create(vm, realm->promiseStructure());
    promise->markAsHandled();
    return promise;
}

ModuleGraphLoadingState* LoadsWithoutCells::payloadOf(uint32_t number)
{
    CellsOfLoad& cells = m_loads[number].ensureCells();
    if (!cells.payload) {
        VM& vm = *m_modules.m_instance.vm;
        auto* payload = ModuleGraphLoadingState::create(vm, createHandledPromise(vm, m_modules.m_instance.globalObject), nullptr);
        payload->setRootState(vm, m_graphs[m_loads[number].graph]->root.get());
        payload->setLoadWithoutCells(m_firstLoad + number);
        cells.payload.set(vm, payload);
    }
    return cells.payload.get();
}

ModuleGraphLoadingState* LoadsWithoutCells::giveCellsToAll(ModuleGraphLoadingState& payload)
{
    m_isLeftToLoader = true;
    for (size_t index = 0; index < m_loaded.size(); ++index)
        giveCells(m_loaded[index]);
    uint64_t number = payload.loadWithoutCells();
    ModuleGraphLoadingState* state = nullptr;
    if (number >= m_firstLoad) {
        const Load& load = m_loads[number - m_firstLoad];
        state = load.state();
        for (ModuleID module : load.visited) {
            if (ModuleRecord* record = state ? m_modules.recordIfExists(module) : nullptr; record && !state->containsVisited(record))
                state->appendVisited(*m_modules.m_instance.vm, record);
        }
    }
    return state ? state : &payload;
}

void LoadsWithoutCells::giveCells(const Identifier& key)
{
    std::optional<ModuleID> module = m_modules.findByKey(key);
    if (LoadedModule* loaded = module ? find(*module) : nullptr)
        giveCells(*loaded);
}

void LoadsWithoutCells::giveCellsAtRandom(LoadedModule& loaded)
{
    if (!m_random->getUint32(4))
        giveCells(loaded);
    if (!m_random->getUint32(16))
        giveCells(m_loaded[m_random->getUint32(m_loaded.size())]);
    if (m_random->getUint32(256))
        return;
    m_isLeftToLoader = true;
    for (size_t index = 0; index < m_loaded.size(); ++index)
        giveCells(m_loaded[index]);
}

void LoadsWithoutCells::giveCells(LoadedModule& loaded)
{
    if (loaded.hasCells())
        return;
    loaded.cells = makeUnique<CellsOfModule>();
    VM& vm = *m_modules.m_instance.vm;
    JSGlobalObject* realm = m_modules.m_instance.globalObject;
    JSModuleLoader* loader = m_modules.loader();

    ModuleRecord* record = recordOf(loaded.module);
    ModuleRegistryEntry* entry = loader->ensureRegistered(realm, record->moduleKey(), ScriptFetchParameters::Type::JavaScript);
    loaded.cells->record.set(vm, record);
    loaded.cells->entry.set(vm, entry);
    entry->setStatus(ModuleRegistryEntry::Status::Fetching);
    JSPromise* fetched = entry->ensureFetchPromise(realm);
    JSPromise* modulePromise;
    if (!loaded.isFetched)
        modulePromise = entry->ensureModulePromise(realm);
    else {
        fetched->fulfill(vm, record);
        modulePromise = createHandledPromise(vm, realm);
        entry->setModulePromise(vm, modulePromise);
    }
    loaded.cells->modulePromise.set(vm, modulePromise);
    if (loaded.hasRecord) {
        entry->fetchComplete(realm, record);
        modulePromise->fulfill(vm, record);
    }
    JSPromise* loadPromise = createHandledPromise(vm, realm);
    loaded.cells->loadPromise.set(vm, loadPromise);
    entry->setLoadPromise(vm, loadPromise);
    if (loaded.isLoaded) {
        loadPromise->fulfill(vm, record);
        return;
    }

    auto createContext = [&](const Importer& importer, ModuleLoadingContext::Step step) {
        AbstractModuleRecord::ModuleRequest request { record->moduleKey(), nullptr, ModulePhase::Evaluation };
        return ModuleLoadingContext::create(vm, loader, step, static_cast<CyclicModuleRecord*>(recordOf(importer.module)), request, payloadOf(importer.load), entry, nullptr);
    };
    ModuleLoadingContext* context = createContext(loaded.importer, ModuleLoadingContext::Step::Main);
    loaded.cells->context.set(vm, context);
    if (!loaded.hasRecord)
        modulePromise->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::ModuleLoadStep, loadPromise, context);
    else if (loaded.queued != Step::LoadRequests) {
        context->module(vm, record);
        context->setStep(ModuleLoadingContext::Step::Requested);
        if (!loaded.queued) {
            Load& load = m_loads[*loaded.load];
            JSPromise* requested = createHandledPromise(vm, realm);
            auto* state = ModuleGraphLoadingState::create(vm, requested, nullptr);
            state->setRootState(vm, m_graphs[load.graph]->root.get());
            state->appendVisited(vm, record);
            load.ensureCells().state.set(vm, state);
            load.cells->record.set(vm, record);
            requested->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::ModuleLoadStep, loadPromise, context);
        }
    }
    loadPromise->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::ModuleGraphLoadingError, nullptr, payloadOf(loaded.importer.load));
    takeLaterImporters(loaded, [&](const Importer& importer) {
        JSPromise* result = createHandledPromise(vm, realm);
        loadPromise->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::ModuleLoadStep, result, createContext(importer, ModuleLoadingContext::Step::Finish));
        result->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::ModuleGraphLoadingError, nullptr, payloadOf(importer.load));
    });
}

// The job was queued for the module when it had no cells.
void LoadsWithoutCells::runStepOfLoader(LoadedModule& loaded, Step step)
{
    VM& vm = *m_modules.m_instance.vm;
    JSGlobalObject* realm = m_modules.m_instance.globalObject;
    ModuleRecord* record = loaded.cells->record.get();
    if (step == Step::PipeFetch) {
        if (JSPromise* fetched = loaded.cells->entry->ensureFetchPromise(realm); fetched->status() == JSPromise::Status::Pending)
            fetched->fulfill(vm, record);
        return;
    }
    InternalMicrotask job = InternalMicrotask::ModuleLoadStep;
    JSValue settled = loaded.cells->loadPromise.get();
    JSValue context = loaded.cells->context.get();
    if (step == Step::SettleFetch || step == Step::StoreRecord) {
        job = step == Step::SettleFetch ? InternalMicrotask::ModuleRegistryFetchSettled : InternalMicrotask::ModuleRegistryModuleSettled;
        settled = loaded.cells->modulePromise.get();
        context = loaded.cells->entry.get();
    }
    runInternalMicrotask(realm, vm, job, static_cast<uint8_t>(JSPromise::Status::Fulfilled), settled, record, context, JSValue());
}

void runCompiledModuleLoadStep(JSGlobalObject* realm, JSValue batch)
{
    if (Modules* modules = modulesOf(realm))
        modules->loadsWithoutCells().runSteps(batch.asInt32());
}

} } // namespace JSC::AOT

#endif // ENABLE(AOT)
