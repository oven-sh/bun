/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTModules.h"

#if ENABLE(AOT)

#include "AOTHeapCacheRegistry.h"
#include "AOTInstance.h"
#include "AOTModuleNamespace.h"
#include "AOTState.h"
#include "AOTVMState.h"
#include "JSCInlines.h"
#include "JSModuleLoader.h"
#include "JSModuleNamespaceObject.h"
#include "ModuleRegistryEntry.h"
#include "TopExceptionScope.h"
#include <ranges>
#include <wtf/Scope.h>

namespace JSC { namespace AOT {

ModuleID Modules::moduleLoadedBy(const ModuleRequestData& request) const
{
    return moduleLoadedUnder(request.targetModule());
}

ModuleID Modules::moduleLoadedUnder(ModuleID target) const
{
    if (!data(target).isUncompiledCode()) [[likely]]
        return target;
    const LoadedModule* loaded = loadedIfExists(target);
    std::optional<ModuleID> found = loaded && !loaded->keyOfLatestLoad.isNull() ? findByKey(loaded->keyOfLatestLoad) : std::nullopt;
    return found ? moduleWithExportsOf(fileOf(*found)) : target;
}

bool Modules::wasLoadedWhenMockWasMade(ModuleID module)
{
    if (!m_modulesWithDeferredMock.get(module.index()))
        return wasLoadedWithImporter(module);
    m_modulesWithDeferredMock.clear(module.index());
    return m_modulesLoadedBeforeMockThatWaited.get(module.index());
}

bool Modules::forgetLoadThatFailed(ModuleID file)
{
    resetPackageFailureIfNeeded(file);
    if (!data(file).runsAgainAfterThrow())
        return false;
    bool hasFailed = false;
    for (ModuleID each : { moduleWithExportsOf(file), file }) {
        ModuleRecord* record = m_records.get(each);
        if (!record || !record->evaluationError())
            continue;
        hasFailed = true;
        loader()->removeEntry(moduleKey(each));
        takeOutRecord(each);
        setStoredStatus(each, StoredModuleStatus::Linked);
    }
    if (!hasFailed)
        return false;
    discardFailedEvaluation(file);
    Vector<Identifier, 4> failedWithIt;
    for (auto& [key, entry] : loader()->moduleMap()) {
        if (entry->status() >= ModuleRegistryEntry::Status::FetchFailed)
            failedWithIt.append(Identifier::fromUid(*m_instance.vm, key.first));
    }
    for (const Identifier& key : failedWithIt)
        loader()->removeEntry(key);
    return true;
}

bool Modules::importsModuleWithPendingMock(ModuleID root)
{
    BitVector isSeen(m_table.size());
    Vector<ModuleID, 16> toVisit { root };
    while (!toVisit.isEmpty()) {
        ModuleID importer = toVisit.takeLast();
        if (isSeen.quickSet(importer.index()))
            continue;
        for (const ModuleRequestData& request : m_table.imports(importer)) {
            ModuleID imported = moduleLoadedBy(request);
            if (m_modulesWithPendingMock.get(m_table.moduleBehindFacade(imported).value_or(imported).index()))
                return true;
            toVisit.append(imported);
        }
    }
    return false;
}

bool Modules::isImportedByGraphUnderEvaluation(ModuleID module, bool forIntactOriginal)
{
    auto isUnevaluated = [&](ModuleID each) {
        ModuleStatus current = status(each);
        return current == ModuleStatus::Unlinked || current == ModuleStatus::Linked;
    };
    bool shouldCountFailedImporters = !m_modulesWithResetFailure.get(module.index());
    BitVector isReached(m_table.size());
    Vector<ModuleID, 16> importers;
    forEachUnsettledModule([&](ModuleID importer, ModuleStatus current) {
        if (current == ModuleStatus::Evaluating || current == ModuleStatus::EvaluatingAsync || (shouldCountFailedImporters && current == ModuleStatus::Failed && !failureByAbsentExport(importer) && !((forIntactOriginal || !isOfPackage(module)) && wasReleasedByLoader(importer))))
            importers.append(importer);
    });
    for (size_t index : m_modulesOnceMockedAfterFailure) {
        if (wasMockedAfterFailure(ModuleID(index)) && !wasReleasedByLoader(ModuleID(index)))
            importers.append(ModuleID(index));
    }
    while (!importers.isEmpty()) {
        ModuleID importer = importers.takeLast();
        if (isReached.quickSet(importer.index()))
            continue;
        for (const ModuleRequestData& request : m_table.imports(importer)) {
            if (request.isHoisted || request.isDeferred)
                continue;
            ModuleID imported = moduleLoadedBy(request);
            if (isLinkedToReleasedInstance(importer, imported))
                continue;
            if (imported == module && (!forIntactOriginal || status(importer) != ModuleStatus::Failed))
                return true;
            if (imported != module && isUnevaluated(imported) && (!forIntactOriginal || (!isMocked(imported) && !m_modulesWithPendingMock.get(imported.index()))))
                importers.append(imported);
        }
    }
    return false;
}

const Vector<ModuleID>& Modules::modulesWithDeferredRequest() const
{
    if (!m_modulesWithDeferredRequest) {
        m_modulesWithDeferredRequest.emplace();
        for (unsigned index = 0; index < m_table.size(); ++index) {
            if (data(ModuleID(index)).hasDeferredRequest())
                m_modulesWithDeferredRequest->append(ModuleID(index));
        }
    }
    return *m_modulesWithDeferredRequest;
}

bool Modules::isLinkedByDeferredImport(ModuleID module) const
{
    auto isUnevaluated = [&](ModuleID each) {
        return status(each) <= ModuleStatus::Linked && !isMocked(each) && !m_modulesWithPendingMock.get(each.index());
    };
    BitVector isReached(m_table.size());
    Vector<ModuleID, 16> linked;
    auto visit = [&](ModuleID importer, const ModuleRequestData& request) {
        ModuleID imported = moduleLoadedBy(request);
        if (!request.isHoisted && !request.isRequire && isUnevaluated(imported) && !isLinkedToReleasedInstance(importer, imported) && !isReached.quickSet(imported.index()))
            linked.append(imported);
    };
    for (ModuleID importer : modulesWithDeferredRequest()) {
        if (status(importer) <= ModuleStatus::Linked)
            continue;
        for (const ModuleRequestData& request : m_table.imports(importer)) {
            if (request.isDeferred)
                visit(importer, request);
        }
    }
    while (!linked.isEmpty()) {
        ModuleID importer = linked.takeLast();
        for (const ModuleRequestData& request : m_table.imports(importer))
            visit(importer, request);
    }
    return isReached.quickGet(module.index());
}

std::optional<ModuleFailureID> Modules::failureByAbsentExport(ModuleID module) const
{
    if (!m_errorsOfExportsThatBuildFoundAbsent || status(module) != ModuleStatus::Failed)
        return std::nullopt;
    ModuleRecord* record = m_records.get(module);
    JSValue error = record ? record->evaluationError() : JSValue();
    for (unsigned index = 0; error && index < m_failuresByExportsThatBuildFoundAbsent.size(); ++index) {
        if (m_errorsOfExportsThatBuildFoundAbsent->getDirectIndex(m_instance.globalObject, index) == error)
            return m_failuresByExportsThatBuildFoundAbsent[index];
    }
    return std::nullopt;
}

std::optional<ModuleID> Modules::findUnlinkableModule(ModuleID root) const
{
    if (std::optional<ModuleFailureID> id = failureByAbsentExport(root))
        return m_table.failure(*id).referrerModule();
    auto failure = m_linkFailures.find(root);
    return failure == m_linkFailures.end() ? std::nullopt : std::optional(failure->value);
}

bool Modules::wasLinkedAheadOfFailure(ModuleID root, ModuleID module) const
{
    std::optional<ModuleID> referrer = findUnlinkableModule(root);
    if (!referrer)
        return false;
    struct Step {
        ModuleID importer;
        size_t nextRequest;
        uint32_t place;
        uint32_t earliestPlaceReached;
    };
    HashMap<uint32_t, uint32_t, IntHash<uint32_t>, WTF::UnsignedWithZeroKeyHashTraits<uint32_t>> places;
    BitVector waitsForHeadOfRing(m_table.size());
    Vector<ModuleID, 16> filesThatWait { root };
    Vector<Step, 16> way { { root, 0, 0, 0 } };
    places.add(root.index(), 0);
    waitsForHeadOfRing.quickSet(root.index());
    while (!way.isEmpty()) {
        Step& step = way.last();
        auto requests = m_table.requests(step.importer);
        if (step.nextRequest == requests.size() || isMocked(step.importer)) {
            if (step.importer == *referrer)
                return false;
            Step done = way.takeLast();
            if (done.earliestPlaceReached == done.place) {
                for (bool isHead = false; !isHead;) {
                    ModuleID linked = filesThatWait.takeLast();
                    waitsForHeadOfRing.quickClear(linked.index());
                    if (linked == module)
                        return true;
                    isHead = linked == done.importer;
                }
            }
            if (!way.isEmpty())
                way.last().earliestPlaceReached = std::min(way.last().earliestPlaceReached, done.earliestPlaceReached);
            continue;
        }
        const ModuleRequestData& request = requests[step.nextRequest++];
        if (request.isHoisted || request.isDeferred)
            continue;
        ModuleID imported = moduleLoadedBy(request);
        uint32_t place = places.size();
        if (auto entered = places.add(imported.index(), place); !entered.isNewEntry) {
            if (waitsForHeadOfRing.quickGet(imported.index()))
                step.earliestPlaceReached = std::min(step.earliestPlaceReached, entered.iterator->value);
            continue;
        }
        waitsForHeadOfRing.quickSet(imported.index());
        filesThatWait.append(imported);
        way.append({ imported, 0, place, place });
    }
    return false;
}

bool Modules::wasRegisteredByFailedLoad(ModuleID module) const
{
    if (!hasLinkFailures() || !data(module).isESModuleOfProgram())
        return false;
    if (status(module) == ModuleStatus::Failed)
        return !!failureByAbsentExport(module);
    if (status(module) > ModuleStatus::Linked)
        return false;
    bool wasPulledIn = false;
    for (uint32_t index = 0; index < m_table.size(); ++index) {
        ModuleID root(index);
        if (!findUnlinkableModule(root) || !modulesInLoadGraph(root).get(module.index()))
            continue;
        if (wasLinkedAheadOfFailure(root, module))
            return false;
        wasPulledIn = true;
    }
    return wasPulledIn;
}

bool Modules::wasFetchedByFailedLoad(ModuleID module) const
{
    if (!hasLinkFailures()) [[likely]]
        return false;
    for (uint32_t index = 0; index < m_table.size(); ++index) {
        ModuleID root(index);
        if (root != module && findUnlinkableModule(root) && modulesInLoadGraph(root).get(module.index()))
            return true;
    }
    return false;
}

bool Modules::wasLinkedBeforeLinkFailure(ModuleID module) const
{
    if (!hasLinkFailures())
        return false;
    for (uint32_t index = 0; index < m_table.size(); ++index) {
        ModuleID root(index);
        if (findUnlinkableModule(root) && modulesInLoadGraph(root).get(module.index()) && wasLinkedAheadOfFailure(root, module))
            return true;
    }
    return false;
}

bool Modules::isLinkedForPendingImporter(ModuleID module, std::optional<ModuleID> asking) const
{
    if (!hasLinkFailures() || status(module) > ModuleStatus::Linked || !wasLinkedBeforeLinkFailure(module))
        return false;
    for (uint32_t index = 0; index < m_table.size(); ++index) {
        ModuleID importer(index);
        if (importer == module || importer == asking || !data(importer).isESModuleOfProgram() || data(importer).isFacade() || status(importer) > ModuleStatus::Linked || isOfPackage(importer))
            continue;
        bool importsModule = std::ranges::any_of(m_table.imports(importer), [&](const ModuleRequestData& request) {
            return !request.isHoisted && moduleLoadedBy(request) == module;
        });
        if (importsModule && wasLinkedBeforeLinkFailure(importer))
            return true;
    }
    return false;
}

bool Modules::hasImporterLinkedBeforeFailure(ModuleID module)
{
    tryLinkFailedLoads();
    if (!activeMock(module) && !m_linkedInstances.get(module.index()))
        return false;
    listImportersAndRequirers();
    bool isPackage = isOfPackage(module);
    bool onlyByFailedLoads = isGraphRunning();
    return std::ranges::any_of(m_importersByStatement[module.index()], [&](uint32_t importer) {
        if (isPackage && isOfPackage(ModuleID(importer)))
            return false;
        if (onlyByFailedLoads && !m_linkedByFailedLoads.get(importer))
            return false;
        if (status(ModuleID(importer)) > ModuleStatus::Linked || !isLinkedToCurrentEntry(ModuleID(importer), module).value_or(false))
            return false;
        return data(ModuleID(importer)).needsEvaluation() || m_linkedByFailedLoads.get(importer) || (wasLinkedByFailedGraph(ModuleID(importer), false) && !wasReachedByFailedGraph(ModuleID(importer)));
    });
}

bool Modules::wasLinkedByFailedGraph(ModuleID module, bool byEarlierTestFile)
{
    return data(module).isESModuleOfProgram() && !data(module).isFacade() && status(module) <= ModuleStatus::Linked && !hasRun(module) && !didCaptureExports(module) && (!byEarlierTestFile || !wasLoadedByTestFile(module)) && isImportedByFailedRoot(module, byEarlierTestFile);
}

bool Modules::failedWithImportInEarlierTestFile(ModuleID module)
{
    if (!isFailedESModule(module) || isMocked(module) || activeMock(module) || m_loadedInPreload.get(module.index()) || wasLoadedByTestFile(module))
        return false;
    for (size_t index : staticImportClosure(module, MockTraversal::Continue)) {
        if (ModuleID imported(index); imported != module && isFailedESModule(imported) && !isMocked(imported))
            return true;
    }
    return false;
}

bool Modules::wasReachedByFailedGraph(ModuleID module) const
{
    for (uint32_t index = 0; index < m_table.size(); ++index) {
        ModuleID root(index);
        if (root == module || status(root) != ModuleStatus::Failed || !importsStatically(root, module))
            continue;
        for (size_t each : staticImportClosure(root, MockTraversal::Stop)) {
            ModuleID failed(each);
            if (status(failed) != ModuleStatus::Failed)
                continue;
            bool hasThrown = std::ranges::none_of(m_table.imports(failed), [&](const ModuleRequestData& request) {
                return status(request.targetModule()) == ModuleStatus::Failed;
            });
            if (hasThrown && findModulesLinkedBefore(root, failed).get(module.index()))
                return true;
        }
    }
    return false;
}

bool Modules::isImportedByFailedRoot(ModuleID module, bool ofEarlierTestFile) const
{
    Vector<ModuleID, 16> failed;
    forEachUnsettledModule([&](ModuleID root, ModuleStatus current) {
        if (root != module && current == ModuleStatus::Failed)
            failed.append(root);
    });
    return failed.containsIf([&](ModuleID root) {
        return !failureByAbsentExport(root) && !wasReleasedByLoader(root) && (!ofEarlierTestFile || !wasLoadedByTestFile(root)) && importsStatically(root, module);
    });
}

void Modules::resetChecksOfNames()
{
    if (!m_checksOfNames) {
        m_checksOfNames = Vector<ModuleID>();
        for (const ModuleRequestData& request : m_table.allRequests()) {
            const ModuleData& target = data(request.targetModule());
            if (request.isHoisted && target.kind == ModuleKind::SourceText && !target.isFacade())
                m_checksOfNames->append(request.targetModule());
        }
    }
    for (ModuleID check : *m_checksOfNames) {
        if (status(check) != ModuleStatus::Evaluated)
            continue;
        startLoadingModulesIndividually();
        takeOutRecord(check);
        setStoredStatus(check, StoredModuleStatus::Unlinked);
    }
}

void Modules::forgetLoadsRefusedByCheckOfNames(ModuleID mocked)
{
    if (!wasRegisteredByFailedLoad(mocked))
        return;
    for (uint32_t index = 0; index < m_table.size(); ++index) {
        ModuleID root(index);
        if (status(root) != ModuleStatus::Failed)
            continue;
        for (const ModuleRequestData& request : m_table.requests(root)) {
            ModuleID check = request.targetModule();
            if (!request.isHoisted || data(check).kind != ModuleKind::SourceText || status(check) != ModuleStatus::Failed)
                continue;
            for (ModuleID refused : { check, root }) {
                loader()->removeEntry(moduleKey(refused));
                takeOutRecord(refused);
                setStoredStatus(refused, StoredModuleStatus::Unlinked);
            }
        }
    }
    for (ModuleID root : m_linkFailures.keys()) {
        if (!hasInstances(root) || status(root) > ModuleStatus::Linked || isMocked(root))
            continue;
        startLoadingModulesIndividually();
        loader()->removeEntry(moduleKey(root));
        takeOutRecord(root);
        setStoredStatus(root, StoredModuleStatus::Unlinked);
        m_linkedInstances.clear(root.index());
        didChangeLinkState();
        forgetLoad(root);
    }
    forgetFailuresOfExportsThatBuildFoundAbsent();
}

void Modules::forgetFailuresOfExportsThatBuildFoundAbsent()
{
    m_linkFailures.clear();
    JSObject* kept = std::exchange(m_errorsOfExportsThatBuildFoundAbsent, nullptr);
    if (!kept)
        return;
    HashSet<JSCell*> errorsOfAbsentExports;
    for (unsigned index = std::exchange(m_failuresByExportsThatBuildFoundAbsent, { }).size(); index--;)
        errorsOfAbsentExports.add(kept->getDirectIndex(m_instance.globalObject, index).asCell());
    startLoadingModulesIndividually();
    for (uint32_t index = 0; index < m_table.size(); ++index) {
        ModuleID refused(index);
        if (status(refused) != ModuleStatus::Failed)
            continue;
        ModuleRecord* record = m_records.get(refused);
        JSValue error = record ? record->evaluationError() : JSValue();
        if (!error || !error.isCell() || !errorsOfAbsentExports.contains(error.asCell()))
            continue;
        loader()->removeEntry(moduleKey(refused));
        takeOutRecord(refused);
        setStoredStatus(refused, StoredModuleStatus::Unlinked);
        m_modulesLoadedBesideGroups.clear(refused.index());
    }
    ensureStillAliveHere(kept);
}

bool Modules::isFetchedByRunningTestFile(ModuleID module) const
{
    auto isFetchedBy = [&](ModuleID root) {
        return isStartedByHost(root) && status(root) <= ModuleStatus::Linked && std::ranges::any_of(m_table.imports(root), [&](const ModuleRequestData& request) {
            return !request.isHoisted && !request.isRequire && moduleLoadedBy(request) == module;
        });
    };
    if (m_rootWhoseFilesRun && isFetchedBy(*m_rootWhoseFilesRun))
        return true;
    for (const EagerLoad* files = m_innermostEagerLoad; files; files = files->outer) {
        if (!files->loadQueue && isFetchedBy(files->root))
            return true;
    }
    return false;
}

// The CommonJS files of a graph run in front of it. By then the loader of `bun test` has linked what the test file imports, and those files' imports.
Vector<String, 2> Modules::importersFetchedByRunningTestFile(ModuleID module) const
{
    Vector<String, 2> importers;
    auto isUnevaluated = [&](ModuleID each) { return data(each).isESModuleOfProgram() && status(each) <= ModuleStatus::Linked; };
    if (!isUnevaluated(module) || data(module).isFacade() || isMocked(module))
        return importers;
    auto importsModule = [&](ModuleID importer) {
        return std::ranges::any_of(m_table.imports(importer), [&](const ModuleRequestData& request) {
            return !request.isHoisted && !request.isRequire && !request.isDeferred && moduleLoadedBy(request) == module;
        });
    };
    auto append = [&](ModuleID importer) {
        if (importsModule(importer) && isUnevaluated(importer) && m_table.hasFilePath(importer))
            importers.appendIfNotContains(m_table.fullPath(importer));
    };
    auto appendImportersIn = [&](ModuleID root) {
        if (!isStartedByHost(root) || !isUnevaluated(root) || !importsModule(root))
            return;
        append(root);
        for (const ModuleRequestData& request : m_table.imports(root)) {
            if (!request.isHoisted && !request.isRequire && !request.isDeferred)
                append(moduleLoadedBy(request));
        }
    };
    if (m_rootWhoseFilesRun)
        appendImportersIn(*m_rootWhoseFilesRun);
    for (const EagerLoad* files = m_innermostEagerLoad; files; files = files->outer) {
        if (!files->loadQueue)
            appendImportersIn(files->root);
    }
    return importers;
}

template<typename Function>
BitVector Modules::staticImportClosure(std::span<const ModuleID> roots, MockTraversal atMock, const Function& didReadImport) const
{
    BitVector reached(m_table.size());
    Vector<ModuleID, 32> work;
    work.append(roots);
    while (!work.isEmpty()) {
        ModuleID module = work.takeLast();
        if (reached.quickSet(module.index()) || (atMock == MockTraversal::Stop && isMocked(module)))
            continue;
        for (const ModuleRequestData& request : m_table.requests(module)) {
            ModuleID target = moduleLoadedBy(request);
            bool isFollowed = !isLinkedToReleasedInstance(module, target);
            didReadImport(module, request, target, isFollowed);
            if (isFollowed)
                work.append(target);
        }
    }
    return reached;
}

void Modules::listGraphOfWaitingLoads(std::span<const ModuleID> roots) const
{
    constexpr uint32_t none = GraphOfWaitingLoads::none;
    m_graphOfWaitingLoads.emplace();
    GraphOfWaitingLoads& graph = *m_graphOfWaitingLoads;
    graph.roots.append(roots);
    graph.numberOfModules = m_table.size();
    graph.lastImportOf = Vector<uint32_t>(FillWith { }, m_table.size(), none);
    graph.lastStatementThatImports = Vector<uint32_t>(FillWith { }, m_table.size(), none);
    graph.modules = staticImportClosure(roots, MockTraversal::Stop, [&](ModuleID importer, const ModuleRequestData& request, ModuleID target, bool isFollowed) {
        uint32_t index = graph.imports.size();
        uint32_t nextOfSameTarget = isFollowed ? std::exchange(graph.lastImportOf[target.index()], index) : none;
        uint32_t nextOfSameFile = !request.isHoisted && !request.isRequire && !request.isDeferred ? std::exchange(graph.lastStatementThatImports[fileOf(target).index()], index) : none;
        graph.imports.append({ importer, target, nextOfSameTarget, nextOfSameFile, isFollowed });
        graph.isOfCompiledCode &= !data(target).isUncompiledCode() && !data(request.targetModule()).isUncompiledCode();
    });
    graph.modulesWithImports.ensureSize(m_table.size());
    for (size_t index : graph.modules) {
        ModuleID module(index);
        graph.isOfCompiledCode &= !data(module).isUncompiledCode();
        if (!m_table.requests(module).empty())
            graph.modulesWithImports.quickSet(index);
        if (data(module).isESModuleOfProgram())
            graph.modulesOfProgram.append(module);
    }
    graph.mocksWithImports = mocksAmong(graph.modulesWithImports);
}

BitVector Modules::mocksAmong(const BitVector& modules) const
{
    BitVector mocks = m_mocks ? m_mocks->modules : BitVector();
    mocks.filter(modules);
    return mocks;
}

// Whatever the walk asked has the same answer now, so it would come the same way.
bool Modules::isGraphOfWaitingLoadsUpToDate(std::span<const ModuleID> roots) const
{
    if (!m_graphOfWaitingLoads)
        return false;
    const GraphOfWaitingLoads& graph = *m_graphOfWaitingLoads;
    if (!graph.isOfCompiledCode || graph.numberOfModules != m_table.size() || !std::ranges::equal(graph.roots, roots) || graph.mocksWithImports != mocksAmong(graph.modulesWithImports))
        return false;
    return std::ranges::all_of(graph.imports, [&](const GraphOfWaitingLoads::Import& import) {
        return isLinkedToReleasedInstance(import.importer, import.target) != import.isFollowed;
    });
}

// What leads to a mock that a load waits for, and to a module that runs now, is found from below.
const BitVector& Modules::modulesOfLoadsThatWait(size_t numberOfRootsCallingFactories, std::span<const ModuleID> awaitedMocks) const
{
    GraphOfWaitingLoads& graph = *m_graphOfWaitingLoads;
    Vector<ModuleID, 4> awaited;
    for (ModuleID mocked : awaitedMocks) {
        if (graph.modules.quickGet(mocked.index()))
            awaited.append(mocked);
    }
    // A module of a load that runs now is ahead of the module to be mocked: that load waits for no factory anymore.
    Vector<ModuleID, 4> running;
    for (ModuleID module : graph.modulesOfProgram) {
        if (status(module) == ModuleStatus::Evaluating)
            running.append(module);
    }
    if (graph.areLoadsKnown && graph.numberOfRootsCallingFactories == numberOfRootsCallingFactories && graph.awaited == awaited && graph.running == running)
        return graph.loaded;
    auto modulesLeadingTo = [&](const Vector<ModuleID, 4>& modules) {
        Vector<ModuleID, 32> work;
        work.appendVector(modules);
        BitVector leading(m_table.size());
        while (!work.isEmpty()) {
            ModuleID module = work.takeLast();
            if (leading.quickSet(module.index()))
                continue;
            for (uint32_t index = graph.lastImportOf[module.index()]; index != GraphOfWaitingLoads::none; index = graph.imports[index].nextOfSameTarget)
                work.append(graph.imports[index].importer);
        }
        return leading;
    };
    BitVector waiting = modulesLeadingTo(awaited);
    BitVector overtaken = modulesLeadingTo(running);
    Vector<ModuleID, 8> waitingRoots;
    for (size_t i = 0; i < graph.roots.size(); ++i) {
        ModuleID root = graph.roots[i];
        if ((i < numberOfRootsCallingFactories || waiting.quickGet(root.index())) && !overtaken.quickGet(root.index()))
            waitingRoots.append(root);
    }
    graph.loaded = waitingRoots.size() == graph.roots.size() ? graph.modules : staticImportClosure(waitingRoots.span(), MockTraversal::Stop, [](ModuleID, const ModuleRequestData&, ModuleID, bool) { });
    graph.numberOfRootsCallingFactories = numberOfRootsCallingFactories;
    graph.awaited = WTF::move(awaited);
    graph.running = WTF::move(running);
    graph.areLoadsKnown = true;
    return graph.loaded;
}

// The loader of `bun test` has fetched the whole graph of a load when it calls the factories below it, and has run its CommonJS files.
Vector<String, 2> Modules::importersInLoadsThatWaitForFactories(ModuleID mocked) const
{
    ModuleID file = fileOf(mocked);
    bool hasYetToRun = data(file).isESModuleOfProgram() && status(file) <= ModuleStatus::Linked;
    Vector<ModuleID, 8> roots;
    for (ModuleID root : m_rootsWhoseFactoriesAreCalled)
        roots.append(root);
    size_t numberOfRootsCallingFactories = roots.size();
    // The mock whose factory a load waited for may have ended, or a later one stands: `bun test` loads anew what it fetched.
    Vector<ModuleID, 8> awaitedMocks;
    if (hasYetToRun && m_mocks && (!m_factoryBlockedImportRoots.isEmpty() || !m_factoryBlockedFetches.isEmpty())) {
        for (size_t index : m_mocks->modules) {
            if (!activeMock(ModuleID(index)) && pendingFactoryCallID(ModuleID(index)))
                awaitedMocks.append(ModuleID(index));
        }
    }
    if (!hasYetToRun || !awaitedMocks.isEmpty()) {
        for (ModuleID root : m_factoryBlockedImportRoots)
            roots.append(root);
        for (auto& [root, factory] : m_factoryBlockedFetches) {
            if (factory->status() == JSPromise::Status::Pending)
                roots.append(root);
        }
    }
    if (roots.isEmpty()) {
        m_graphOfWaitingLoads = std::nullopt;
        return { };
    }
    if (!isGraphOfWaitingLoadsUpToDate(roots.span()))
        listGraphOfWaitingLoads(roots.span());
    const GraphOfWaitingLoads& graph = *m_graphOfWaitingLoads;
    Vector<ModuleID, 4> importers;
    for (uint32_t index = graph.lastStatementThatImports[file.index()]; index != GraphOfWaitingLoads::none; index = graph.imports[index].nextOfSameFile) {
        ModuleID importer = graph.imports[index].importer;
        if (importers.isEmpty() || importers.last() != importer)
            importers.append(importer);
    }
    importers.removeAllMatching([&](ModuleID importer) {
        return !data(importer).isESModuleOfProgram() || data(importer).isFacade() || isMocked(importer) || status(importer) > ModuleStatus::Linked || !m_table.hasFilePath(importer);
    });
    if (importers.isEmpty())
        return { };
    if (hasYetToRun) {
        const BitVector& loaded = modulesOfLoadsThatWait(numberOfRootsCallingFactories, awaitedMocks.span());
        importers.removeAllMatching([&](ModuleID importer) {
            return !loaded.quickGet(importer.index());
        });
    }
    std::ranges::sort(importers, { }, [](ModuleID importer) { return importer.index(); });
    Vector<String, 2> paths;
    for (ModuleID importer : importers)
        paths.append(m_table.fullPath(importer));
    return paths;
}

bool Modules::evaluateLinkedModuleBeforeMock(ModuleID module, bool keepsOriginalIntact)
{
    auto scope = DECLARE_THROW_SCOPE(*m_instance.vm);
    m_moduleWhoseBodyMockCallRan = std::nullopt;
    forgetLoadsRefusedByCheckOfNames(module);
    auto isUnevaluated = [&](ModuleID each) {
        ModuleStatus current = status(each);
        return current == ModuleStatus::Unlinked || current == ModuleStatus::Linked;
    };
    m_moduleThatRanBeforeMockCall = isUnevaluated(module) ? std::nullopt : std::optional(module);
    if (data(module).kind == ModuleKind::Data && !data(module).isOfLibrary() && isUnevaluated(module) && !isMocked(module) && !m_modulesWithPendingMock.get(module.index()) && (isFetchedByRunningTestFile(module) || isImportedByGraphUnderEvaluation(module, keepsOriginalIntact) || !importersInLoadsThatWaitForFactories(module).isEmpty())) {
        scope.release();
        evaluateSynchronously(module, SynchronousEvaluationReason::Require);
        return false;
    }
    if (data(module).kind == ModuleKind::CommonJs && !data(module).isOfLibrary() && isUnevaluated(module) && !isMocked(module) && !m_modulesWithPendingMock.get(module.index())) {
        ModuleID exporting = moduleWithExportsOf(module);
        m_filesMockedWhileBeingLoaded.set(module.index(), exporting != module && isUnevaluated(exporting) && isInLoadThatRunsCommonJSModule(exporting));
        if (exporting != module && isUnevaluated(exporting) && isRequestedBesideCommonJSModule(module)) {
            evaluateSynchronously(exporting, SynchronousEvaluationReason::Require);
            // The load throws it.
            if (scope.exception()) [[unlikely]]
                (void)scope.tryClearException();
            return false;
        }
    }
    if (!data(module).isESModuleOfProgram() || data(module).isFacade() || !isUnevaluated(module) || isMocked(module) || m_modulesWithPendingMock.get(module.index()))
        return false;
    bool endsBeforeLink = m_table.hasLoadFailures() && loadFailure(module);
    auto waitsForFactories = [&] {
        for (size_t index : staticImportClosure(module, MockTraversal::Continue)) {
            if (ModuleID below(index); isMockPending(fileOf(below)) || (isMocked(below) && !activeMock(below)))
                return true;
        }
        return false;
    };
    bool isInSweptGraph = m_rootWhoseLoadIsSwept && m_rootWhoseLoadIsSwept != module && staticImportClosure(*m_rootWhoseLoadIsSwept, MockTraversal::Stop).get(module.index()) && !waitsForFactories();
    if (endsBeforeLink || (!isInSweptGraph && !isImportedByGraphUnderEvaluation(module, keepsOriginalIntact) && (keepsOriginalIntact || (!isLinkedByDeferredImport(module) && !wasLinkedBeforeLinkFailure(module) && !hasImporterLinkedBeforeFailure(module) && !(isLinkedAndUnevaluated(module) && m_linkedByFailedLoads.get(module.index()))))))
        return !hasRun(module) && !didCaptureExports(module);
    BitVector isSeen(m_table.size());
    Vector<ModuleID, 16> toVisit { module };
    while (!toVisit.isEmpty()) {
        ModuleID importer = toVisit.takeLast();
        if (isSeen.quickSet(importer.index()))
            continue;
        for (const ModuleRequestData& request : m_table.imports(importer)) {
            if (request.isDeferred)
                continue;
            if (status(moduleLoadedBy(request)) == ModuleStatus::Evaluating)
                return false;
            if (isUnevaluated(moduleLoadedBy(request)))
                toVisit.append(moduleLoadedBy(request));
        }
    }
    JSPromise* evaluation = evaluate(module, std::nullopt, nullptr);
    RETURN_IF_EXCEPTION(scope, false);
    if (evaluation->status() == JSPromise::Status::Rejected) {
        evaluation->markAsHandled();
        throwException(m_instance.globalObject, scope, evaluation->result());
        return false;
    }
    m_moduleWhoseBodyMockCallRan = module;
    return false;
}

JSPromise* Modules::pendingEvaluation(ModuleID module, bool hasAlreadyWaited)
{
    if (!data(module).isESModuleOfProgram() || data(module).isFacade())
        return nullptr;
    for (const DetachedLoad& left : m_detachedLoads) {
        if (left.isForOriginal && left.required == module && left.wait->status() == JSPromise::Status::Pending)
            return left.wait.get();
    }
    if (status(module) == ModuleStatus::EvaluatingAsync) {
        JSPromise* evaluation = evaluate(module, std::nullopt, nullptr, nullptr, true);
        return evaluation && evaluation->status() == JSPromise::Status::Pending ? behindStepsOfImportThatWaitsFor(evaluation, module) : nullptr;
    }
    if (hasAlreadyWaited || status(module) != ModuleStatus::Linked || !isImportedByGraphUnderEvaluation(module))
        return nullptr;
    constexpr unsigned jobsThatLoaderTakesToAnswerWithModuleThatItHolds = 6;
    VM& vm = *m_instance.vm;
    JSGlobalObject* realm = m_instance.globalObject;
    JSPromise* turn = JSPromise::resolvedPromise(realm, jsUndefined());
    for (unsigned job = 0; job < jobsThatLoaderTakesToAnswerWithModuleThatItHolds; ++job) {
        JSPromise* next = JSPromise::create(vm, realm->promiseStructure());
        turn->performPromiseThen(vm, realm, jsUndefined(), jsUndefined(), next);
        turn = next;
    }
    return turn;
}

JSPromise* Modules::pendingEvaluationInGraph(ModuleID file)
{
    auto scope = DECLARE_THROW_SCOPE(*m_instance.vm);
    BitVector isSeen(m_table.size());
    Vector<ModuleID, 16> toVisit { file };
    while (!toVisit.isEmpty()) {
        ModuleID importer = toVisit.takeLast();
        if (isSeen.quickSet(importer.index()))
            continue;
        for (const ModuleRequestData& request : m_table.imports(importer)) {
            if (request.isDeferred)
                continue;
            ModuleID imported = moduleLoadedBy(request);
            JSPromise* evaluation = pendingEvaluation(imported, true);
            RETURN_IF_EXCEPTION(scope, nullptr);
            if (evaluation)
                return evaluation;
            toVisit.append(imported);
        }
    }
    return nullptr;
}

bool Modules::tryEvaluateESModuleBeforeMock(ModuleID module)
{
    auto scope = DECLARE_THROW_SCOPE(*m_instance.vm);
    if (!data(module).isESModuleOfProgram() || data(module).isFacade() || hasStartedLoading(module) || isEvicted(module))
        return false;
    VisitedModuleRecords seen;
    bool isReady = readyForSyncExecution(module, seen);
    RETURN_IF_EXCEPTION(scope, false);
    if (!isReady)
        return false;
    forgetMockThatWaits(module);
    RETURN_IF_EXCEPTION(scope, false);
    SetForScope shouldContinuePastPendingFactories(m_shouldContinuePastPendingFactories, true);
    evaluateSynchronously(module, SynchronousEvaluationReason::Require);
    RETURN_IF_EXCEPTION(scope, false);
    return true;
}

bool Modules::tryStartAsyncOriginal(ModuleID module)
{
    auto scope = DECLARE_THROW_SCOPE(*m_instance.vm);
    if (!hasInstances(module) || hasStartedLoading(module) || isEvicted(module))
        return false;
    forgetMockThatWaits(module);
    RETURN_IF_EXCEPTION(scope, false);
    SetForScope shouldContinuePastPendingFactories(m_shouldContinuePastPendingFactories, true);
    evaluateSynchronously(module, SynchronousEvaluationReason::Require);
    if (scope.exception() && !scope.tryClearException()) [[unlikely]]
        return false;
    return true;
}

bool Modules::startDetachedOriginalLoad(ModuleID module)
{
    auto scope = DECLARE_THROW_SCOPE(*m_instance.vm);
    if (!isStillBlockedOnFactories(module))
        return false;
    startDetachedLoad(module, true);
    RETURN_IF_EXCEPTION(scope, false);
    return m_detachedLoads.containsIf([&](const DetachedLoad& left) { return left.isForOriginal && left.required == module; });
}

JSObject* Modules::evaluateOriginalUnderMock(ModuleID module)
{
    auto scope = DECLARE_THROW_SCOPE(*m_instance.vm);
    if ((!data(module).isESModuleOfProgram() && data(module).kind != ModuleKind::Data) || data(module).isFacade() || !isMocked(module) || hasIntactOriginal(module) || isEvicted(module))
        return nullptr;
    if (!wasOriginalEvaluated(module)) {
        if (hasStartedLoading(module) && !hasOnlyBeenLinked(module))
            return nullptr;
    }
    if (!wasOriginalEvaluated(module) && !tryRestoreCompiledOriginalUnderMock(module)) {
        bool awaitsFetch = importsUnloadedCode(module);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (awaitsFetch)
            return nullptr;
        VisitedModuleRecords seen;
        bool isReady = readyForSyncExecution(module, seen);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (!isReady)
            return nullptr;
        didRemoveMock(module);
        bool wasMockPending = m_modulesWithPendingMock.get(module.index());
        m_modulesWithPendingMock.clear(module.index());
        {
            SetForScope moduleEvaluatedAsOriginal(m_moduleEvaluatedAsOriginal, module);
            evaluateSynchronously(module, SynchronousEvaluationReason::Require);
        }
        m_modulesWithPendingMock.set(module.index(), wasMockPending);
        willMock(module);
        if (status(module) == ModuleStatus::Evaluated || status(module) == ModuleStatus::Failed)
            didEvaluateOriginalUnderMock(module);
        m_failedInstancesBesideMocks.set(module.index(), !!scope.exception());
        if (scope.exception()) [[unlikely]] {
            setAsideErrorOfModuleThatRanBesideMock(module);
            return nullptr;
        }
    }
    JSValue own = requireOriginalUnderMock(module);
    RETURN_IF_EXCEPTION(scope, nullptr);
    return own ? own.getObject() : nullptr;
}

void Modules::evaluateCommonJSModuleBeforeMock(ModuleID module)
{
    auto scope = DECLARE_THROW_SCOPE(*m_instance.vm);
    forgetMockThatWaits(module);
    RETURN_IF_EXCEPTION(scope, void());
    m_modulesEvaluatedBeforeMock.set(module.index());
    scope.release();
    require(module, ModuleID(), RequiredBy::Program);
}

bool Modules::isLoaderInMiddleOfGraph() const
{
    for (auto& entry : loader()->moduleMap().values()) {
        switch (entry->status()) {
        case ModuleRegistryEntry::Status::New:
        case ModuleRegistryEntry::Status::Fetching:
            return true;
        case ModuleRegistryEntry::Status::Fetched:
            if (auto* record = dynamicDowncast<CyclicModuleRecord>(entry->record()); record && record->status() != CyclicModuleRecord::Status::Evaluated)
                return true;
            break;
        case ModuleRegistryEntry::Status::FetchFailed:
        case ModuleRegistryEntry::Status::InstantiationFailed:
        case ModuleRegistryEntry::Status::EvaluationFailed:
            break;
        }
    }
    return false;
}

bool Modules::isImportedByModuleThatRequireAnswered(ModuleID imported) const
{
    const StatementImporters& importers = importersOfEveryImport();
    BitVector seen(m_table.size());
    seen.quickSet(imported.index());
    Vector<ModuleID, 16> work { imported };
    auto isAnsweredImporter = [&](uint32_t index) {
        if (seen.quickSet(index))
            return false;
        work.append(ModuleID(index));
        const LoadedModule* loaded = loadedIfExists(ModuleID(index));
        return loaded && loaded->requiredValue;
    };
    while (!work.isEmpty()) {
        ModuleID module = work.takeLast();
        if (moduleLoadedUnder(module) == module && std::ranges::any_of(importers.of(module), isAnsweredImporter))
            return true;
        for (ModuleID target : uncompiledModules()) {
            if (target != module && moduleLoadedUnder(target) == module && std::ranges::any_of(importers.of(target), isAnsweredImporter))
                return true;
        }
    }
    return false;
}

void Modules::noteCallOfMock(ModuleID fileOrModule, bool keepsActiveMock)
{
    MomentMockWasLaid call = momentOfNow();
    call.hadNamespace = !!namespaceIfCreated(moduleWithExportsOf(fileOrModule), ModulePhase::Evaluation);
    call.keepsActiveMock = keepsActiveMock;
    auto earlier = m_pendingMockCalls.find(fileOrModule);
    call.liesOverPendingMock = earlier != m_pendingMockCalls.end() && (earlier->value.liesOverPendingMock || earlier->value.isInPreload != call.isInPreload || earlier->value.momentOfTestFile != call.momentOfTestFile);
    call.wasStoredDuringImport = isAwaitedByImport(fileOrModule) || !m_importsAwaitingFirstStep.isEmpty() || (earlier != m_pendingMockCalls.end() && earlier->value.wasStoredDuringImport);
    if (call.wasStoredDuringImport)
        noteCompiledOriginal(fileOrModule, OriginalRun::MockedDuringImport);
    forEachUnsettledModule([&](ModuleID module, ModuleStatus current) {
        call.wasStoredByImportedFile |= current == ModuleStatus::Evaluating && !data(module).isEntryPoint();
    });
    m_pendingMockCalls.set(fileOrModule, call);
}

void Modules::tellIfMockedBelowImport(ModuleID file, std::optional<ModuleID> caller)
{
    bool isLoaded = status(file) > ModuleStatus::Unlinked;
    bool isOver = !m_loadsInFlight.isEmpty() && status(file) == ModuleStatus::Evaluated && !isMocked(file) && !activeMock(file);
    bool isBesideHostImport = !(m_hostImportCalls.isEmpty() && m_importsInFlight.isEmpty()) && (isLoaded || isMocked(file)) && !isGraphRunning();
    bool ranDuringOwnFetch = status(file) == ModuleStatus::Evaluated && !isMocked(file) && !activeMock(file) && m_batchedFetches.containsCallOf(file);
    bool isOriginalAwaited = needsOriginalBeforeFactory(file) && data(moduleWithExportsOf(file)).isImportedByModule() && m_importsAwaitingSource.containsIf([&](const ImportAwaitingSource& waiting) { return waiting.isMockImport && fileOf(waiting.module) == file; });
    if ((!isOver && !isBesideHostImport && !ranDuringOwnFetch && !isOriginalAwaited) || !host().didRunOriginal) [[likely]]
        return;
    auto leadsToFile = [&](ModuleID root) {
        bool found = false;
        BitVector seen(m_table.size());
        Vector<ModuleID, 16> work { root };
        while (!work.isEmpty()) {
            ModuleID module = work.takeLast();
            if (seen.quickSet(module.index()))
                continue;
            if (caller && fileOf(module) == fileOf(*caller))
                return false;
            found |= fileOf(module) == file;
            for (const ModuleRequestData& request : m_table.requests(module)) {
                if (!request.isHoisted)
                    work.append(moduleLoadedBy(request));
            }
        }
        return found;
    };
    auto isBelowImport = [&] {
        for (LoadInFlight& load : m_loadsInFlight) {
            if (isOver && load.promise->status() == JSPromise::Status::Pending && leadsToFile(load.root))
                return true;
        }
        for (auto& [module, promise] : m_hostImportCalls) {
            if (isBesideHostImport && promise->status() == JSPromise::Status::Pending && leadsToFile(module))
                return true;
        }
        for (auto& [promise, import] : m_importsInFlight) {
            if (isBesideHostImport && promise->status() == JSPromise::Status::Pending && leadsToFile(import.module))
                return true;
        }
        return false;
    };
    if (ranDuringOwnFetch || isOriginalAwaited || isBelowImport())
        host().didRunOriginal(m_instance.globalObject, m_table.fullPath(file), OriginalRun::MockedDuringImport);
}

void Modules::noteHostImportCall(ModuleID module, JSPromise* promise)
{
    if (promise->status() != JSPromise::Status::Pending)
        return;
    if (m_hostImportCalls.size() >= m_hostImportCallLimit) {
        m_hostImportCalls.removeAllMatching([](const auto& call) { return call.second->status() != JSPromise::Status::Pending; });
        m_hostImportCallLimit = std::max<size_t>(minimumHostImportCallLimit, 2 * m_hostImportCalls.size());
    }
    m_hostImportCalls.append({ module, Strong<JSPromise>(*m_instance.vm, promise) });
}

void Modules::tellIfFactoryImportsAbsentExport(ModuleID requested)
{
    if (!host().didRunOriginal || status(requested) > ModuleStatus::Linked)
        return;
    for (size_t index : modulesInRequireGraph(requested)) {
        bool importsAbsentExport = m_table.importsAbsentExport(ModuleID(index));
        for (const ModuleRequestData& request : m_table.imports(ModuleID(index))) {
            ModuleID mocked = moduleLoadedBy(request);
            if (m_modulesWithRunningFactory.get(mocked.index()) && m_table.hasFilePath(mocked) && (importsAbsentExport || m_table.exports(mocked).empty()))
                host().didRunOriginal(m_instance.globalObject, m_table.fullPath(mocked), OriginalRun::RunsAmongLoads);
        }
    }
}

void Modules::forgetCallOfMock(ModuleID fileOrModule)
{
    m_evictedActiveMocks.clear(fileOrModule.index());
    m_pendingMockCalls.remove(fileOrModule);
}

void Modules::deferMock(ModuleID module, FactoryFailurePolicy failurePolicy, bool isFromPreload)
{
    m_unseenMocks.clear(fileOf(module).index());
    finishLoadsAwaitingLoader(module);
    keepMockForPendingImports(module, MockChange::Replaced);
    noteDeedOnMockUnderCallsOfImport(module, DeedOnMock::LaysAnother);
    bool wasEvaluatedBeforeTestFile = data(module).kind == ModuleKind::CommonJs && wasLoadedBeforeTestFile(module) && !wasLoadedByTestFile(moduleWithExportsOf(module));
    bool isOriginalOutsideRegistry = hasInstances(module) && m_originalsEvaluatedUnderMock.get(module.index()) && !m_modulesWhoseFactoryWasCalled.get(module.index());
    if ((m_modulesWithDeferredMock.get(module.index()) || wasEvaluatedBeforeTestFile) && !isOriginalOutsideRegistry && !activeMock(module) && !isPatchedByMock(module))
        releaseImportersOf(module, isOfPackage(module) && hasIntactOriginal(module) ? ReleasedImporters::AllButThoseThatThisTestFileLinkedToModule : ReleasedImporters::All);
    if (hasDeferredFetchOf(fileOf(module)))
        m_filesToEvictOnceFetched.set(fileOf(module).index());
    if (m_delayedImportTargets.contains(module))
        m_mockEntriesToEvict.set(module.index());
    m_modulesWithPendingMock.set(module.index());
    m_modulesWhoseFactoryWasCalled.clear(module.index());
    m_missingMockFailures.removeAllMatching([&](const auto& load) { return fileOf(load.first) == fileOf(module); });
    m_failuresOfFactories.removeAllMatching([&](const FailureOfFactory& failure) { return failure.mocked == module; });
    m_mocksRetriedAfterFailure.set(module.index(), failurePolicy == FactoryFailurePolicy::RetryFactory);
    clearLoadErrorsForMock(module);
    if (data(module).kind == ModuleKind::CommonJs)
        ensureRecord(module);
    if (data(module).isOfLibrary())
        willMockLibraryModule(module);
    if (!data(module).isOfLibrary() && m_table.hasFilePath(module)) {
        m_modulesWithDeferredMock.set(module.index());
        m_modulesLoadedBeforeMockThatWaited.set(module.index(), wasLoadedWithImporter(module));
        willMock(module);
        auto noted = m_pendingMockCalls.find(module);
        noteCallOfMock(module, noted != m_pendingMockCalls.end() && noted->value.keepsActiveMock);
        m_pendingMockCalls.find(module)->value.isInPreload |= isFromPreload;
    }
    noteImportersOfMockedForm(module);
}

void Modules::noteImportersOfMockedForm(ModuleID form)
{
    if (!m_table.mayHaveAttributeVariants() || data(form).kind != ModuleKind::Data) [[likely]]
        return;
    std::optional<Vector<uint32_t>>& forms = m_instance.vm->aotState().modulesWithQuery;
    if (!forms)
        forms = m_table.modulesWithQuery();
    if (!forms->contains(form.index()))
        return;
    listImportersAndRequirers();
    for (ModuleID each : { form, moduleWithExportsOf(form) }) {
        for (uint32_t index : m_importersByStatement[each.index()]) {
            ModuleID importer(index);
            if (status(importer) > ModuleStatus::Linked && !m_loadedInPreload.get(index) && !activeMock(importer))
                m_momentsOfImportersOfMockedForms.set(importer, m_momentsOfLoads.isEmpty() ? 0 : m_momentsOfLoads[index]);
        }
    }
}

void Modules::tellOfKeptImportersOfMockedForms(ModuleID root)
{
    BitVector reached = staticImportClosure(root, MockTraversal::Stop);
    reached.set(root.index());
    m_momentsOfImportersOfMockedForms.removeIf([&](const auto& noted) {
        ModuleID importer = noted.key;
        bool wasLoadedAnew = !m_momentsOfLoads.isEmpty() && m_momentsOfLoads[importer.index()] != noted.value;
        if (wasLoadedAnew)
            return true;
        if (!reached.get(importer.index()))
            return false;
        tellThatFileDidNotRunAgain(importer);
        return true;
    });
}

void Modules::keepActiveMockUntilPatch(ModuleID fileOrModule, ActiveMockUse use)
{
    auto call = m_pendingMockCalls.find(fileOrModule);
    if (call != m_pendingMockCalls.end())
        call->value.activeMockUse = use;
}

ActiveMockUse Modules::activeMockUse(ModuleID module) const
{
    auto call = m_pendingMockCalls.find(fileOf(module));
    return call != m_pendingMockCalls.end() ? call->value.activeMockUse : ActiveMockUse::None;
}

void Modules::removeUnusedLingeringMocksSlow(ModuleID requested)
{
    if (m_hasImportsBlockedOnFactories || !m_modulesWithRunningFactory.isEmpty() || m_loadsInFlight.numberBeingLoaded())
        return;
    auto leadsToMockThatStands = [&](ModuleID root) {
        BitVector reached = modulesInLoadGraph(root);
        reached.filter(m_modulesWithLingeringMock);
        return !reached.isEmpty();
    };
    for (const DetachedLoad& left : m_detachedLoads) {
        bool joinsLoad = requested && !m_modulesWithLingeringMock.get(fileOf(requested).index()) && !m_modulesWithLingeringMock.get(requested.index()) && modulesInLoadGraph(left.required).get(requested.index());
        if (left.wait->status() == JSPromise::Status::Pending && leadsToMockThatStands(left.required) && !(requested && !joinsLoad && leadsToMockThatStands(requested)))
            return;
    }
    for (ModuleID root : m_factoryBlockedImportRoots) {
        if (leadsToMockThatStands(root))
            return;
    }
    if (m_batchedFetches.containsCallIf([&](const BatchedFetch& call) { return leadsToMockThatStands(call.module); }))
        return;
    for (const QueuedFetch& text : m_queuedFetches) {
        if (leadsToMockThatStands(text.module))
            return;
    }
    for (size_t queued : m_modulesOfQueuedImports) {
        if (leadsToMockThatStands(ModuleID(queued)))
            return;
    }
    removeLingeringMocks();
}

void Modules::removeLingeringMocks()
{
    auto scope = DECLARE_THROW_SCOPE(*m_instance.vm);
    SetForScope isRemovingLingeringMocks(m_isRemovingLingeringMocks, true);
    m_hasImportsBlockedOnFactories = false;
    while (!m_modulesWithLingeringMock.isEmpty()) {
        removeLingeringMock(ModuleID(*m_modulesWithLingeringMock.begin()));
        RETURN_IF_EXCEPTION(scope, void());
    }
}

void Modules::removeLingeringMock(ModuleID module)
{
    auto scope = DECLARE_THROW_SCOPE(*m_instance.vm);
    SetForScope isRemovingLingeringMocks(m_isRemovingLingeringMocks, true);
    m_modulesWithLingeringMock.clear(module.index());
    bool anotherWaits = m_modulesWithPendingMock.get(module.index());
    bool asksAgain = m_mocksRetriedAfterFailure.get(module.index());
    bool wasInstalledOnPreloadMock = !m_modulesWhoseEndPutOffBringsNoMockOfPreloadBack.get(module.index());
    m_modulesWhoseEndPutOffBringsNoMockOfPreloadBack.clear(module.index());
    AOT::didRemoveMock(m_instance.globalObject, module, RetainedOriginalPolicy::DiscardWithMock, wasInstalledOnPreloadMock, m_originalsRestoredAtUnmock.get(module.index()));
    scope.exception();
    if (anotherWaits)
        deferMock(module, asksAgain ? FactoryFailurePolicy::RetryFactory : FactoryFailurePolicy::CacheError);
}

JSValue Modules::takeErrorOfFactoryThatFailedWhileCallWasHeldForItsText(ModuleID asked)
{
    if (!m_resumingCallSequenceNumber)
        return { };
    for (const FailureOfFactory& failure : m_failuresOfFactories) {
        if (failure.moment <= *m_resumingCallSequenceNumber || fileOf(failure.mocked) != fileOf(asked))
            continue;
        m_resumingCallSequenceNumber = std::nullopt;
        m_importsAwaitingSource.removeFirstMatching([&](const ImportAwaitingSource& each) { return each.module == asked; });
        return failure.error.get();
    }
    return { };
}

void Modules::recordFactoryFailure(ModuleID mocked, JSValue error)
{
    if (isSomeCallHeldForItsText())
        m_failuresOfFactories.append(FailureOfFactory { mocked, Strong<Unknown>(*m_instance.vm, error), momentOfNow().moment, { } });
}

JSValue Modules::errorOfFactoryThatFailedWhileCallWaited(ModuleID root, uint32_t momentCallBeganToWait) const
{
    for (const FailureOfFactory& failure : m_failuresOfFactories) {
        if (failure.moment > momentCallBeganToWait && failure.rootsAwaitingOriginal.contains(root))
            return failure.error.get();
    }
    return { };
}

void Modules::didResumeAfterFactories(ModuleID root)
{
    didResumeAfterFactories();
    auto numberOf = [&](const Vector<ModuleID, 2>& roots) { return std::ranges::count(roots, root); };
    if (numberOf(m_rootsOfImportsThatHaveGoneOn) < numberOf(m_factoryBlockedImportRoots))
        m_rootsOfImportsThatHaveGoneOn.append(root);
}

void Modules::didSettleImportBehindFactories(ModuleID root)
{
    auto scope = DECLARE_THROW_SCOPE(*m_instance.vm);
    m_factoryBlockedImportRoots.removeFirst(root);
    m_factoryBlockedImports.removeAllMatching([](const auto& call) { return call.promise->status() != JSPromise::Status::Pending; });
    if (m_factoryBlockedImportRoots.isEmpty() && !isSomeCallHeldForItsText())
        m_failuresOfFactories.clear();
    if (!m_modulesMockedInsideLoads.isEmpty()) [[unlikely]] {
        evictFailuresOfSettledLoad(root);
        if (m_factoryBlockedImportRoots.isEmpty() && !m_innermostFactoryCaller)
            m_modulesMockedInsideLoads.clearAll();
    }
    if (!m_rootsOfImportsThatHaveGoneOn.removeFirst(root) || m_modulesWithLingeringMock.isEmpty() || m_loadsInFlight.numberBeingLoaded())
        return;
    BitVector taken = modulesInLoadGraph(root);
    taken.filter(m_modulesWithLingeringMock);
    for (ModuleID other : m_rootsOfImportsThatHaveGoneOn)
        taken.exclude(modulesInLoadGraph(other));
    m_batchedFetches.forEachCall([&](const BatchedFetch& call) {
        taken.exclude(modulesInLoadGraph(call.module));
    });
    for (const QueuedFetch& text : m_queuedFetches)
        taken.exclude(modulesInLoadGraph(text.module));
    for (size_t queued : m_modulesOfQueuedImports)
        taken.exclude(modulesInLoadGraph(ModuleID(queued)));
    for (size_t module : taken) {
        removeLingeringMock(ModuleID(module));
        RETURN_IF_EXCEPTION(scope, void());
    }
}

bool Modules::leadsToModuleMockedInsideLoad(ModuleID root) const
{
    BitVector mocked = staticImportClosure(root, MockTraversal::Continue);
    mocked.filter(m_modulesMockedInsideLoads);
    return !mocked.isEmpty();
}

void Modules::evictFailuresOfSettledLoad(ModuleID root)
{
    if (!mockLoadError(root) || !leadsToModuleMockedInsideLoad(root))
        return;
    clearMockLoadErrors();
}

bool Modules::isResolvedForInFlightLoads(ModuleID mocked) const
{
    return !m_factoryBlockedImportRoots.containsIf([&](ModuleID root) {
        if (fileOf(root) == fileOf(mocked))
            return !namespaceIfCreated(root, ModulePhase::Evaluation);
        return status(root) < ModuleStatus::EvaluatingAsync && modulesInLoadGraph(root).get(mocked.index());
    });
}

void Modules::forgetMockThatWaits(ModuleID module)
{
    clearPendingMockState(module);
    auto wasAskedForByLoadThatFailed = [&] {
        for (size_t kept : m_modulesWithMockLoadError) {
            for (const ModuleRequestData& request : m_table.imports(ModuleID(kept))) {
                if (!request.isHoisted && !request.isDeferred && fileOf(moduleLoadedBy(request)) == fileOf(module))
                    return true;
            }
        }
        return false;
    };
    if (m_modulesWithPendingMock.clear(module.index()) && !activeMock(module) && !m_mocksWhoseEntryProgramDeleted.get(module.index()) && wasAskedForByLoadThatFailed()) [[unlikely]]
        clearMockLoadErrors();
    releaseNamespaceBeforeMock(module);
    if (!m_modulesWithDeferredMock.get(module.index()))
        return;
    m_modulesWithDeferredMock.clear(module.index());
    m_modulesLoadedBeforeMockThatWaited.clear(module.index());
    didRemoveMock(module);
}

bool Modules::runPendingMockSlow(ModuleID module)
{
    auto scope = DECLARE_THROW_SCOPE(*m_instance.vm);
    MockDoor door(this, module, "runMock"_s);
    if (isMockLingering(module)) {
        removeLingeringMock(module);
        RETURN_IF_EXCEPTION(scope, false);
    }
    m_modulesWithPendingMock.clear(module.index());
    m_modulesWhoseFactoryWasCalled.set(module.index());
    m_failuresOfFactories.removeAllMatching([&](const FailureOfFactory& failure) { return failure.mocked == module; });
    bool ranAlready = m_modulesWithRunningFactory.set(module.index());
    SetForScope factoryCallImportTarget(m_factoryCallImportTarget, m_currentImportTarget);
    if (m_currentImportTarget && !m_importsAwaitingFirstStep.isEmpty()) [[unlikely]]
        advanceMockedImportsThrough(m_lastMockedImportSerial);
    bool factoryHasNotSettled = host().runMock(m_instance.globalObject, module);
    if (!ranAlready)
        m_modulesWithRunningFactory.clear(module.index());
    if (Exception* exception = scope.exception()) [[unlikely]] {
        retainFactoryLoadedImporters(module, FactoryOutcome::Threw);
        m_modulesWithPendingMock.set(module.index());
        m_loaderMayHoldLoadsThatFactoryEnded = true;
        Vector<ModuleID, 2> rootsAwaitingOriginal;
        for (const ImportersEnteredAboveMock& above : m_importersEnteredAboveMocks) {
            if (fileOf(above.mocked) == fileOf(module) && above.original && above.mockHasFactory)
                rootsAwaitingOriginal.append(above.root);
        }
        if ((!rootsAwaitingOriginal.isEmpty() || hasInFlightMockImport(module)) && !isCurrentRequireTarget(module) && !m_instance.vm->isTerminationException(exception))
            m_failuresOfFactories.append(FailureOfFactory { module, Strong<Unknown>(*m_instance.vm, exception->value()), momentOfNow().moment, WTF::move(rootsAwaitingOriginal) });
        if (m_importsMadeByOwnFactory.contains(module) && !m_instance.vm->isTerminationException(exception)) {
            m_modulesWithCachedMockError.set(module.index());
            ensureLoaded(module).cachedMockError.set(*this, exception->value());
        }
        return false;
    }
    if (!factoryHasNotSettled)
        m_importsMadeByOwnFactory.removeAll(module);
    return factoryHasNotSettled;
}

void Modules::keepErrorOfLoad(ModuleID root, JSValue error, const ScopedLambda<bool(ModuleID)>& endedLoad)
{
    HashMap<ModuleID, Vector<ModuleID, 2>> importers;
    BitVector seen(m_table.size());
    BitVector ended(m_table.size());
    seen.quickSet(root.index());
    Vector<ModuleID, 32> work { root };
    while (!work.isEmpty()) {
        ModuleID module = work.takeLast();
        if (endedLoad(module)) {
            ended.quickSet(module.index());
            continue;
        }
        if (isMocked(module) || (module != root && hasStartedLoading(module)))
            continue;
        for (const ModuleRequestData& request : m_table.imports(module)) {
            if (request.isHoisted)
                continue;
            importers.add(moduleLoadedBy(request), Vector<ModuleID, 2>()).iterator->value.append(module);
            if (!seen.quickSet(moduleLoadedBy(request).index()))
                work.append(moduleLoadedBy(request));
        }
    }
    BitVector above(m_table.size());
    for (size_t module : ended)
        work.append(ModuleID(module));
    while (!work.isEmpty()) {
        ModuleID imported = work.takeLast();
        auto found = importers.find(imported);
        if (found == importers.end())
            continue;
        for (ModuleID importer : found->value) {
            if (above.quickSet(importer.index()))
                continue;
            work.append(importer);
            if (m_modulesWithMockLoadError.set(importer.index()))
                continue;
            ensureLoaded(importer).cachedLoadError.set(*this, error);
        }
    }
}

void Modules::noteImportFailedUnderMock(ModuleID root, JSValue error)
{
    if (status(root) >= ModuleStatus::Evaluating || m_modulesWithMockLoadError.get(root.index()))
        return;
    m_rootsOfImportsThatFailedUnderMocks.set(root.index());
    ensureLoaded(root).errorOfImportThatFailedUnderMock.set(*this, error);
    ensureLoaded(root).momentImportFailedUnderMock = momentOfNow().moment;
}

bool Modules::hasFailedUnderMockThatStands(ModuleID root)
{
    if (!m_rootsOfImportsThatFailedUnderMocks.get(root.index())) [[likely]]
        return false;
    uint32_t momentOfFailure = ensureLoaded(root).momentImportFailedUnderMock;
    auto wasMockedBeforeFailure = [&](ModuleID mocked) {
        for (const auto* moments : { &m_pendingMockCalls, &m_activeMockCalls }) {
            if (auto made = moments->find(mocked); made != moments->end() && made->value.moment < momentOfFailure)
                return true;
        }
        return false;
    };
    BitVector seen(m_table.size());
    Vector<ModuleID, 16> work { root };
    while (!work.isEmpty()) {
        ModuleID module = work.takeLast();
        if ((isMocked(module) || hasPendingMock(fileOf(module))) && (wasMockedBeforeFailure(module) || wasMockedBeforeFailure(fileOf(module))))
            return true;
        for (const ModuleRequestData& request : m_table.imports(module)) {
            if (!request.isHoisted && !seen.quickSet(moduleLoadedBy(request).index()))
                work.append(moduleLoadedBy(request));
        }
    }
    return false;
}

void Modules::letRootsOfFailedImportsGoWithWhatIsReset()
{
    for (size_t root : m_rootsOfImportsThatFailedUnderMocks)
        ensureLoaded(ModuleID(root)).momentImportFailedUnderMock = 0;
}

void Modules::forgetImportFailedUnderMock(ModuleID root)
{
    if (m_rootsOfImportsThatFailedUnderMocks.clear(root.index()))
        ensureLoaded(root).errorOfImportThatFailedUnderMock.set(*this, JSValue());
}

void Modules::settleFailedImportsUnder(ModuleID mocked, FailedImports failedImports)
{
    if (failedImports == FailedImports::MakeUnevictable && (m_mocksRetriedAfterFailure.get(mocked.index()) || m_mocksRetriedAfterFailure.get(fileOf(mocked).index())))
        return;
    if (failedImports == FailedImports::MakeUnevictable) {
        clearCachedMockError(mocked);
        m_mocksWhoseEntryProgramDeleted.set(mocked.index());
        didChangeLinkState();
        for (ModuleID module : evictableFailedLoads([&](ModuleID each) { return fileOf(each) == fileOf(mocked); }))
            m_modulesWithUnevictableFailure.set(module.index());
    }
    if (m_rootsOfImportsThatFailedUnderMocks.isEmpty()) [[likely]]
        return;
    m_filesAboveNoEvictedFile.clearAll();
    ModuleID file = fileOf(mocked);
    BitVector roots = m_rootsOfImportsThatFailedUnderMocks;
    for (size_t index : roots) {
        ModuleID root(index);
        BitVector keptBefore = m_modulesWithMockLoadError;
        JSValue error = ensureLoaded(root).errorOfImportThatFailedUnderMock.get();
        keepErrorOfLoad(root, error, [&](ModuleID each) { return fileOf(each) == file; });
        BitVector kept = m_modulesWithMockLoadError;
        kept.exclude(keptBefore);
        if (kept.isEmpty())
            continue;
        m_rootsOfImportsThatFailedUnderMocks.clear(index);
        ensureLoaded(root).errorOfImportThatFailedUnderMock.set(*this, JSValue());
        if (failedImports == FailedImports::MakeUnevictable) {
            m_modulesWithUnevictableFailure.merge(kept);
            continue;
        }
        for (size_t module : kept)
            clearMockLoadError(ModuleID(module));
    }
}

void Modules::didFailMockImportRoot(ModuleID mocked)
{
    bool hasImporterErrors = !evictableFailedLoads([&](ModuleID each) { return fileOf(each) == fileOf(mocked); }).isEmpty();
    if (hasImporterErrors || !m_modulesWithCachedMockError.get(mocked.index()))
        settleFailedImportsUnder(mocked, FailedImports::MakeUnevictable);
}

void Modules::clearMockLoadError(ModuleID module)
{
    m_modulesWithUnevictableFailure.clear(module.index());
    if (m_modulesWithMockLoadError.clear(module.index()))
        ensureLoaded(module).cachedLoadError.set(*this, JSValue());
    clearCachedMockError(module);
}

void Modules::clearCachedMockError(ModuleID module)
{
    if (m_modulesWithCachedMockError.clear(module.index())) [[unlikely]]
        ensureLoaded(module).cachedMockError.set(*this, JSValue());
}

bool Modules::hidesFailureOfLoad(ModuleID mocked, ModuleID root)
{
    bool comesToMock = false;
    BitVector reached(m_table.size());
    Vector<ModuleID, 16> work { root };
    while (!work.isEmpty()) {
        ModuleID module = work.takeLast();
        if (reached.quickSet(module.index()))
            continue;
        comesToMock |= module == mocked;
        if (module == mocked || isMocked(module))
            continue;
        if (m_failedLoadModules.get(module.index()))
            return false;
        for (const ModuleRequestData& request : m_table.requests(module))
            work.append(moduleLoadedBy(request));
    }
    BitVector hidden = staticImportClosure(mocked, MockTraversal::Continue);
    hidden.filter(m_failedLoadModules);
    return comesToMock && !hidden.isEmpty();
}

void Modules::forgetFailedLoadsAt(ModuleID mocked)
{
    if (m_failedLoadModules.isEmpty()) [[likely]]
        return;
    Vector<std::pair<ModuleID, Identifier>, 4> failed;
    for (auto& entry : loader()->moduleMap().values()) {
        std::optional<ModuleID> root = findByKey(entry->key());
        if (!root)
            continue;
        ModuleRecord* record = m_records.get(*root);
        bool hasFailed = entry->status() >= ModuleRegistryEntry::Status::FetchFailed || failureByAbsentExport(*root) || (record && record->hasUnresolvableRequest());
        if (hasFailed && hidesFailureOfLoad(mocked, *root))
            failed.append({ *root, entry->key() });
    }
    if (failed.isEmpty())
        return;
    startLoadingModulesIndividually();
    for (auto& [root, key] : failed) {
        loader()->removeEntry(key);
        if (!m_records.contains(root) || status(root) == ModuleStatus::Evaluating)
            continue;
        takeOutRecord(root);
        setStoredStatus(root, StoredModuleStatus::Unlinked);
        m_linkedInstances.clear(root.index());
        forgetLoad(root);
    }
}

void Modules::clearLoadErrorsForMock(ModuleID mocked)
{
    if ((m_innermostFactoryCaller || !m_factoryBlockedImportRoots.isEmpty()) && status(mocked) <= ModuleStatus::Linked && !activeMock(mocked)) [[unlikely]]
        m_modulesMockedInsideLoads.set(mocked.index());
    forgetFailedLoadsAt(mocked);
    if (m_modulesWithCachedMockError.get(mocked.index())) [[unlikely]]
        clearMockLoadErrors();
    clearCachedMockError(mocked);
    dropErrorsOfLoadsThatCameTo([&](ModuleID module) { return module == mocked; });
    if (!m_loaderMayHoldLoadsThatFactoryEnded || m_modulesWithRunningFactory.get(mocked.index()) || isLoaderInMiddleOfGraph()) [[likely]]
        return;
    m_loaderMayHoldLoadsThatFactoryEnded = false;
    takeFailedLoadsOutOfLoader([&](ModuleID module) { return module == mocked; });
}

void Modules::takeFailedLoadsOutOfLoader(const ScopedLambda<bool(ModuleID)>& isMocked)
{
    Vector<Identifier, 4> failed;
    for (auto& entry : loader()->moduleMap().values()) {
        if (entry->status() < ModuleRegistryEntry::Status::FetchFailed)
            continue;
        std::optional<ModuleID> root = findByKey(entry->key());
        if (!root) {
            m_loaderMayHoldLoadsThatFactoryEnded = true;
            continue;
        }
        bool cameToMock = false;
        BitVector seen(m_table.size());
        Vector<ModuleID, 16> work { *root };
        while (!work.isEmpty() && !cameToMock) {
            ModuleID module = work.takeLast();
            cameToMock = isMocked(module);
            for (const ModuleRequestData& request : m_table.imports(module)) {
                if (!request.isHoisted && !seen.quickSet(moduleLoadedBy(request).index()))
                    work.append(moduleLoadedBy(request));
            }
        }
        if (cameToMock)
            failed.append(entry->key());
        else
            m_loaderMayHoldLoadsThatFactoryEnded = true;
    }
    for (const Identifier& key : failed)
        loader()->removeEntry(key);
}

Vector<ModuleID, 8> Modules::evictableFailedLoads(const ScopedLambda<bool(ModuleID)>& isMocked)
{
    Vector<ModuleID, 8> above;
    for (size_t kept : m_modulesWithMockLoadError) {
        if (m_modulesWithUnevictableFailure.get(kept))
            continue;
        BitVector seen(m_table.size());
        Vector<ModuleID, 16> work { ModuleID(kept) };
        while (!work.isEmpty()) {
            ModuleID module = work.takeLast();
            if (isMocked(module)) {
                above.append(ModuleID(kept));
                break;
            }
            for (const ModuleRequestData& request : m_table.imports(module)) {
                if (!request.isHoisted && !seen.quickSet(moduleLoadedBy(request).index()))
                    work.append(moduleLoadedBy(request));
            }
        }
    }
    return above;
}

void Modules::dropErrorsOfLoadsThatCameTo(const ScopedLambda<bool(ModuleID)>& isMocked)
{
    for (ModuleID module : evictableFailedLoads(isMocked))
        clearMockLoadError(module);
}

void Modules::discardDetachedLoadErrorsReaching(ModuleID module)
{
    for (DetachedLoad& left : m_detachedLoads) {
        if (left.keepsError && staticImportClosure(left.required, MockTraversal::Stop).get(module.index()))
            left.keepsError = false;
    }
}

bool Modules::hasPermanentFailureInPackage(ModuleID root)
{
    if (status(root) != ModuleStatus::Failed)
        return false;
    for (size_t below : staticImportClosure(root, MockTraversal::Stop)) {
        if (below != root.index() && (m_modulesWithResetFailure.get(below) || hasFailedWithoutMock(ModuleID(below))))
            return true;
    }
    return false;
}

bool Modules::hasPermanentFailureInProject(ModuleID root)
{
    if (status(root) != ModuleStatus::Failed || failureByAbsentExport(root) || !wasLoadedByTestFile(root) || wasReleasedByLoader(root))
        return false;
    for (size_t below : staticImportClosure(root, MockTraversal::Stop)) {
        if (below != root.index() && status(ModuleID(below)) == ModuleStatus::Failed && isFailedESModule(ModuleID(below)) && !isMocked(ModuleID(below)) && !m_modulesWithPendingMock.get(below))
            return true;
    }
    return false;
}

void Modules::clearMockLoadErrors()
{
    BitVector kept = m_modulesWithMockLoadError;
    kept.merge(m_modulesWithCachedMockError);
    for (size_t module : kept)
        clearMockLoadError(ModuleID(module));
    BitVector roots = m_rootsOfImportsThatFailedUnderMocks;
    for (size_t root : roots)
        forgetImportFailedUnderMock(ModuleID(root));
}

bool Modules::isFetchedForImportStatement(ModuleID module) const
{
    ModuleRecord* record = m_records.get(module);
    ModuleRegistryEntry* entry = loader()->registryEntry(record ? record->moduleKey() : Identifier::fromString(*m_instance.vm, m_table.fullPath(module)));
    return entry && entry->status() == ModuleRegistryEntry::Status::New;
}

bool Modules::runMocksInFetchedGraphSlow(ModuleID module)
{
    auto scope = DECLARE_THROW_SCOPE(*m_instance.vm);
    MockDoor door(this, module, "the loader fetches it"_s);
    if (m_originalBeingEvaluated == module) [[unlikely]]
        return false;
    evaluateModulesOwedBelow(module);
    RETURN_IF_EXCEPTION(scope, false);
    auto noteRequest = [&] {
        if (data(module).isESModuleOfProgram() && wasActiveMockEntryRemoved(module))
            noteImportUnderMockInPlace(module);
    };
    if (m_modulesWithPendingMock.isEmpty()) [[likely]] {
        noteRequest();
        return false;
    }
    bool isAskedForByImportCall = m_instance.vm->aotState().importFrameInLoader;
    if (isAskedForByImportCall)
        clearCachedMockError(module);
    m_mocksWhoseFactoriesRanInsideTheirFetch.set(module.index(), m_modulesWithPendingMock.get(module.index()));
    SetForScope moduleBeingFetched(m_moduleBeingFetched, loadOfFetch(module));
    bool wasFetchedForStatement = m_statementFetchesDelayedByTick.get(module.index());
    m_statementFetchesDelayedByTick.clear(module.index());
    LoadRootKind kind = wasFetchedForStatement || (!isAskedForByImportCall && isFetchedForImportStatement(module)) ? LoadRootKind::ImportStatement : LoadRootKind::StartsLoad;
    std::optional<ModuleID> importerOfStatement;
    auto fetch = m_fetchesForStatements.find(module);
    if (fetch != m_fetchesForStatements.end()) {
        ModuleRegistryEntry* importer = loader()->registryEntry(moduleKey(fetch->value.importer));
        if (importer && importer->loadPromise() && importer->loadPromise()->status() == JSPromise::Status::Rejected) [[unlikely]] {
            loader()->removeEntry(moduleKey(module));
            return false;
        }
    }
    if (fetch != m_fetchesForStatements.end() && status(fetch->value.importer) <= ModuleStatus::Linked && (kind == LoadRootKind::ImportStatement || fetch->value.walksInFrontOfMocks)) {
        ModuleID importer = fetch->value.importer;
        bool haveRun = fetch->value.walksInFrontOfMocks || evaluateStatementsInFrontOf(importer, module);
        RETURN_IF_EXCEPTION(scope, false);
        if (haveRun) {
            kind = LoadRootKind::StatementOfCompiledFile;
            importerOfStatement = importer;
            if (auto walked = m_fetchesForStatements.find(module); walked != m_fetchesForStatements.end())
                walked->value.walksInFrontOfMocks = true;
        }
    }
    SetForScope importerOfWalkedStatement(m_importerOfWalkedStatement, importerOfStatement);
    bool hasCalledWaitingFactory = runMocksInGraph(module, kind);
    RETURN_IF_EXCEPTION(scope, false);
    if (!hasCalledWaitingFactory)
        noteRequest();
    return hasCalledWaitingFactory;
}

void Modules::noteImporterOfFetch(ModuleID module, ModuleID importer)
{
    if (importer && status(importer) <= ModuleStatus::Linked)
        m_fetchesForStatements.set(module, FetchForStatement { importer });
    else
        m_fetchesForStatements.remove(module);
}

bool Modules::importsAbsentNameThroughLoader(ModuleID importer)
{
    auto scope = DECLARE_THROW_SCOPE(*m_instance.vm);
    for (const RequiredNameData& requiredName : m_table.requiredNames(importer)) {
        if (!data(requiredName.exporterModule()).isUncompiledCode())
            continue;
        const Identifier& key = resolvedKey(requiredName.exporterModule());
        RETURN_IF_EXCEPTION(scope, false);
        std::optional<ModuleID> exporter = m_table.findByPath(key.string());
        if (exporter && data(*exporter).isESModuleOfProgram() && data(*exporter).hasExportTable() && !data(*exporter).hasDynamicStarExport() && !isMocked(*exporter) && !m_table.findExport(*exporter, requiredName.name))
            return true;
    }
    return false;
}

std::optional<ModuleID> Modules::fileOfStatement(const ModuleRequestData& request)
{
    auto scope = DECLARE_THROW_SCOPE(*m_instance.vm);
    std::optional<ModuleID> imported = request.targetModule();
    if (data(*imported).isUncompiledCode()) {
        const Identifier& key = resolvedKey(*imported);
        RETURN_IF_EXCEPTION(scope, std::nullopt);
        imported = m_table.findByPath(key.string());
    }
    if (!imported)
        return ModuleID();
    return isFileOfProgram(fileOf(*imported)) ? std::optional(fileOf(*imported)) : std::nullopt;
}

bool Modules::mayEvaluateInFrontOfMocks(ModuleID file)
{
    auto scope = DECLARE_THROW_SCOPE(*m_instance.vm);
    if (status(file) > ModuleStatus::Linked || !data(file).isESModuleOfProgram() || !data(file).isSynchronous() || isEvicted(file))
        return false;
    bool importsUnloaded = importsUnloadedCode(file);
    RETURN_IF_EXCEPTION(scope, false);
    if (importsUnloaded)
        return false;
    for (size_t index : modulesInLoadGraph(file)) {
        ModuleID below = fileOf(ModuleID(index));
        if (m_modulesWithPendingMock.get(index) || isMockPending(below) || pendingFactoryCallID(below) || status(ModuleID(index)) == ModuleStatus::EvaluatingAsync)
            return false;
    }
    return true;
}

bool Modules::evaluateStatementsInFrontOf(ModuleID importer, ModuleID module)
{
    auto scope = DECLARE_THROW_SCOPE(*m_instance.vm);
    BitVector reached = modulesInLoadGraph(module);
    reached.filter(m_modulesWithPendingMock);
    bool leadsToOriginal = false;
    for (size_t mocked : reached) {
        auto waiting = m_pendingMockCalls.find(ModuleID(mocked));
        bool wasLaidInPreload = waiting != m_pendingMockCalls.end() && waiting->value.isInPreload;
        auto isRequiring = [&] {
            return m_table.hasFilePath(ModuleID(mocked)) && host().isRequiringMock && host().isRequiringMock(m_instance.globalObject, m_table.fullPath(ModuleID(mocked)));
        };
        leadsToOriginal |= wasLaidInPreload && data(ModuleID(mocked)).isESModuleOfProgram() && !isOfPackage(ModuleID(mocked)) && needsOriginalBeforeFactory(ModuleID(mocked)) && !isRequiring();
    }
    if (!leadsToOriginal)
        return false;
    Vector<ModuleID, 8> inFront;
    bool isFound = false;
    for (const ModuleRequestData& request : m_table.imports(importer)) {
        if (request.isHoisted || request.isDeferred)
            continue;
        std::optional<ModuleID> file = fileOfStatement(request);
        RETURN_IF_EXCEPTION(scope, false);
        isFound = file && *file == fileOf(module);
        if (isFound)
            break;
        if (file)
            inFront.append(*file);
    }
    bool failsToLink = !isFound || m_table.importsAbsentExport(importer) || importsAbsentNameThroughLoader(importer);
    RETURN_IF_EXCEPTION(scope, false);
    if (failsToLink)
        return false;
    for (ModuleID file : inFront) {
        if (file && status(file) == ModuleStatus::Evaluated)
            continue;
        bool mayRun = file && mayEvaluateInFrontOfMocks(file);
        RETURN_IF_EXCEPTION(scope, false);
        if (!mayRun)
            return false;
        if (isMocked(file))
            continue;
        JSPromise* evaluation = evaluate(file, std::nullopt, nullptr, nullptr);
        RETURN_IF_EXCEPTION(scope, false);
        evaluation->markAsHandled();
        if (status(file) == ModuleStatus::Failed)
            return false;
    }
    return true;
}

void Modules::evaluateStatementsBehind(ModuleID importer, ModuleID module)
{
    auto scope = DECLARE_THROW_SCOPE(*m_instance.vm);
    bool isFound = false;
    for (const ModuleRequestData& request : m_table.imports(importer)) {
        if (request.isHoisted || request.isDeferred)
            continue;
        std::optional<ModuleID> file = fileOfStatement(request);
        RETURN_IF_EXCEPTION(scope, void());
        if (!file)
            continue;
        if (!std::exchange(isFound, isFound || *file == fileOf(module)))
            continue;
        if (!*file || isEvicted(*file) || (data(*file).isESModuleOfProgram() && !data(*file).isSynchronous()))
            return;
        bool hasFailed = !isMocked(*file) && status(*file) == ModuleStatus::Failed;
        bool runsOriginal = needsOriginalBeforeFactory(*file) && status(*file) != ModuleStatus::Evaluated && !wasOriginalEvaluated(*file);
        if (hasFailed || runsOriginal)
            return;
        bool importsUnloaded = importsUnloadedCode(*file);
        RETURN_IF_EXCEPTION(scope, void());
        if (importsUnloaded)
            return;
        bool mayRun = !isMocked(*file) && mayEvaluateInFrontOfMocks(*file);
        RETURN_IF_EXCEPTION(scope, void());
        if (!mayRun)
            continue;
        JSPromise* evaluation = evaluate(*file, std::nullopt, nullptr, nullptr);
        RETURN_IF_EXCEPTION(scope, void());
        evaluation->markAsHandled();
        if (status(*file) == ModuleStatus::Failed)
            return;
    }
}

void Modules::willFetchAfterTick(ModuleID module)
{
    m_statementFetchesDelayedByTick.set(module.index(), !m_instance.vm->aotState().importFrameInLoader && isFetchedForImportStatement(module));
}

bool Modules::didMockFailForImportStatement(ModuleID module)
{
    return m_modulesWithPendingMock.get(module.index()) && isFetchedForImportStatement(module);
}

void Modules::reinstallBodyMocks(ModuleID module)
{
    if (!hasMocksToReinstall() || !host().reinstallMocks)
        return;
    host().reinstallMocks(m_instance.globalObject, [&](ModuleID each) {
        return each == module;
    });
}

bool Modules::hasMocksToReinstall() const
{
    return !m_modulesNeedingMockReinstall.isEmpty();
}

BitVector Modules::staticImportClosure(ModuleID root, MockTraversal atMock) const
{
    return staticImportClosure(singleElementSpan(root), atMock, [](ModuleID, const ModuleRequestData&, ModuleID, bool) { });
}

bool Modules::leadsToOneOf(const BitVector& targets, ModuleID root, MockTraversal atMock, GraphsThatLeadToNone& known) const
{
    BitVector reached = known.modules;
    reached.filter(targets);
    BitVector endedMocks = known.mocksAtEnds;
    if (m_mocks)
        endedMocks.exclude(m_mocks->modules);
    if (!reached.isEmpty() || !endedMocks.isEmpty())
        known = { };
    reached = known.modules;
    reached.ensureSize(m_table.size());
    BitVector mocksAtEnds = known.mocksAtEnds;
    bool mayKeep = !data(root).isUncompiledCode();
    Vector<ModuleID, 32> work { root };
    while (!work.isEmpty()) {
        ModuleID module = work.takeLast();
        if (targets.get(module.index()))
            return true;
        if (reached.quickSet(module.index()))
            continue;
        if (atMock == MockTraversal::Stop && isMocked(module)) {
            mocksAtEnds.set(module.index());
            continue;
        }
        for (const ModuleRequestData& request : m_table.requests(module)) {
            ModuleID target = moduleLoadedBy(request);
            bool isFollowed = !isLinkedToReleasedInstance(module, target);
            mayKeep &= isFollowed && !data(request.targetModule()).isUncompiledCode();
            if (isFollowed)
                work.append(target);
        }
    }
    if (mayKeep)
        known = { WTF::move(reached), WTF::move(mocksAtEnds) };
    return false;
}

bool Modules::importsStatically(ModuleID importer, ModuleID imported) const
{
    return staticImportClosure(importer, MockTraversal::Continue).quickGet(imported.index());
}

static bool importsItselfByStatementsInTestRunFactories(const ModuleTable& table, ModuleID module)
{
    BitVector seen(table.size());
    Vector<ModuleID, 32> work { module };
    while (!work.isEmpty()) {
        for (const ModuleRequestData& request : table.imports(work.takeLast())) {
            if (request.isHoisted)
                continue;
            if (request.targetModule() == module)
                return true;
            if (!seen.quickSet(request.target()))
                work.append(request.targetModule());
        }
    }
    return false;
}

void Modules::deferMockAfterAsyncFailure(ModuleID module)
{
    leaveImportersAbove(module);
    m_modulesWithPendingMock.set(module.index());
    if (m_importsMadeByOwnFactory.removeAll(module) && !importsItselfByStatementsInTestRunFactories(m_table, module))
        m_originalsDueUnderMock.set(module.index());
}

bool Modules::isOriginalDelegatedToHost(ModuleID mocked, const BitVector& held, const BitVector& isOnPath)
{
    bool isOtherFile = data(mocked).mayRunAsOriginal() || isDataFile(mocked);
    if ((!data(mocked).isESModuleOfProgram() && !isOtherFile) || data(mocked).isFacade() || !host().evaluateOriginalBeforeFactory)
        return true;
    BitVector seen(m_table.size());
    seen.quickSet(mocked.index());
    Vector<ModuleID, 16> work { mocked };
    while (!work.isEmpty()) {
        for (uint32_t number : m_table.evaluationRequests(work.takeLast())) {
            ModuleID imported(number);
            if (isOnPath.quickGet(number) || imported == mocked)
                continue;
            if (held.quickGet(number))
                return true;
            if (hasPendingMock(fileOf(imported)) || m_modulesWithPendingMock.get(imported.index())) {
                if (!needsOriginalBeforeFactory(imported) || !host().hasSynchronousFactory || !host().hasSynchronousFactory(m_instance.globalObject, m_table.fullPath(fileOf(imported)), data(imported).isSynchronous() && !importsStatically(imported, mocked)))
                    return true;
                continue;
            }
            if (!seen.quickSet(number) && status(imported) <= ModuleStatus::Linked && !isMocked(imported))
                work.append(imported);
        }
    }
    return false;
}

Identifier Modules::actualKey(ModuleID file)
{
    return Identifier::fromString(*m_instance.vm, makeString(m_table.fullPath(file), "?actual"_s));
}

JSObject* Modules::actualKeyNamespace(ModuleID mocked)
{
    ModuleRegistryEntry* entry = loader()->registryEntry(actualKey(mocked));
    auto* record = entry && entry->record() ? dynamicDowncast<CyclicModuleRecord>(entry->record()) : nullptr;
    if (!record || record->status() != CyclicModuleRecord::Status::Evaluated || record->evaluationError())
        return nullptr;
    return record->moduleNamespaceObject(m_instance.globalObject);
}

JSValue Modules::requireOriginalInRegistry(ModuleID file)
{
    VM& vm = *m_instance.vm;
    JSGlobalObject* realm = m_instance.globalObject;
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* original = actualKeyNamespace(file);
    RETURN_IF_EXCEPTION(scope, { });
    auto* compiled = original ? dynamicDowncast<ModuleNamespace>(original) : nullptr;
    if (!compiled)
        return original ? JSValue(original) : JSValue();
    if (data(file).isESModuleOfProgram()) {
        JSValue answer = whatRequireMakesOfNamespace(compiled);
        RETURN_IF_EXCEPTION(scope, { });
        if (!compiled->hasExport(vm.propertyNames->__esModule.impl()))
            compiled->setESModuleMarker(true);
        return answer;
    }
    if (data(file).kind == ModuleKind::CommonJs) {
        JSValue exports = exportsBeforeMock(file);
        RETURN_IF_EXCEPTION(scope, { });
        if (exports)
            return exports;
        JSValue esModule = compiled->get(realm, vm.propertyNames->__esModule);
        RETURN_IF_EXCEPTION(scope, { });
        if (esModule.toBoolean(realm))
            return compiled;
    }
    RELEASE_AND_RETURN(scope, compiled->get(realm, vm.propertyNames->defaultKeyword));
}

bool Modules::hasLoaderSettledOriginalOf(ModuleID mocked)
{
    ModuleRegistryEntry* entry = loader()->registryEntry(actualKey(mocked));
    auto* record = entry && entry->record() ? dynamicDowncast<CyclicModuleRecord>(entry->record()) : nullptr;
    return record && record->status() == CyclicModuleRecord::Status::Evaluated;
}

void Modules::pruneActualKeyLoads()
{
    m_pendingActualKeyLoads.removeAllMatching([&](const auto& copy) {
        if (copy.second->status() != JSPromise::Status::Pending)
            return true;
        ModuleRegistryEntry* entry = loader()->registryEntry(actualKey(copy.first));
        auto* record = entry && entry->record() ? dynamicDowncast<CyclicModuleRecord>(entry->record()) : nullptr;
        return record && record->status() >= CyclicModuleRecord::Status::Evaluating;
    });
}

void Modules::didFinishTests()
{
    m_didFinishTests = true;
    for (ModuleID root : m_factoryBlockedImportRoots)
        m_factoryBlockedRootsSnapshot.set(root.index());
    for (const ImportAwaitingSource& each : m_importsAwaitingSource) {
        if (each.isMockImport)
            m_mockImportTargetsSnapshot.set(fileOf(each.module).index());
    }
    for (const auto& held : std::exchange(m_factoryBlockedFetches, { })) {
        if (held.second->status() == JSPromise::Status::Pending)
            m_modulesWithAbandonedFactory.set(held.first.index());
    }
}

bool Modules::isBlockedOnAbandonedFactory(ModuleID file) const
{
    if (m_modulesWithAbandonedFactory.isEmpty()) [[likely]]
        return false;
    BitVector reached = modulesInLoadGraph(file, LoadGraphMode::IgnoreMocks);
    reached.quickClear(file.index());
    reached.filter(m_modulesWithAbandonedFactory);
    return !reached.isEmpty();
}

bool Modules::hasOriginalGraphStartedEvaluating(ModuleID file)
{
    for (size_t reached : modulesInLoadGraph(file, LoadGraphMode::IgnoreMocks)) {
        if (ModuleStatus own = status(ModuleID(reached)); own == ModuleStatus::Evaluating || own == ModuleStatus::EvaluatingAsync)
            return true;
        ModuleRegistryEntry* entry = loader()->registryEntry(actualKey(fileOf(ModuleID(reached))));
        auto* record = entry && entry->record() ? dynamicDowncast<CyclicModuleRecord>(entry->record()) : nullptr;
        if (!record || record->status() < CyclicModuleRecord::Status::Evaluating)
            continue;
        if (ModuleID(reached) == file || record->status() <= CyclicModuleRecord::Status::EvaluatingAsync)
            return true;
    }
    return false;
}

bool Modules::hasLateImportAwaitingSource()
{
    return m_didFinishTests && m_factoryBlockedImportRoots.containsIf([&](ModuleID root) {
        ModuleID file = fileOf(root);
        if (!m_mockImportTargetsSnapshot.get(file.index()) || m_factoryBlockedRootsSnapshot.get(root.index()) || wasOriginalEvaluated(file) || isBlockedOnAbandonedFactory(file))
            return false;
        return !hasOriginalGraphStartedEvaluating(file);
    });
}

bool Modules::hasUnstartedActualKeyLoad()
{
    pruneActualKeyLoads();
    return m_pendingActualKeyLoads.containsIf([&](const auto& copy) { return !isBlockedOnAbandonedFactory(copy.first) && !hasOriginalGraphStartedEvaluating(copy.first); });
}

bool Modules::displacesRequiredMock(ModuleID mocked)
{
    ModuleID file = fileOf(mocked);
    if (!activeMock(file) || !hasInstances(file) || wasOriginalEvaluatedUnderMock(file))
        return false;
    auto settlesSynchronously = [&](bool isOriginalSynchronous) {
        return host().hasSynchronousFactory && host().hasSynchronousFactory(m_instance.globalObject, m_table.fullPath(file), isOriginalSynchronous);
    };
    if (settlesSynchronously(true) != settlesSynchronously(false))
        return false;
    if (ensureLoaded(moduleWithExportsOf(file)).nextRequestReloadsActiveMock)
        return true;
    auto waiting = m_pendingMockCalls.find(file);
    return waiting != m_pendingMockCalls.end() && waiting->value.keepsActiveMock && ensureLoaded(file).isKeptByRequire && !ensureLoaded(moduleWithExportsOf(file)).wasImportedUnderActiveMock;
}

auto Modules::runOriginalInSweep(ModuleID mocked) -> OriginalInSweep
{
    VM& vm = *m_instance.vm;
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (JSValue thrownByBody = errorOfModuleThatRanBesideMock(mocked)) [[unlikely]] {
        if (wasDisplacedAfterFailure(mocked))
            return OriginalInSweep::DelegatedToHost;
        throwException(m_instance.globalObject, scope, thrownByBody);
        return OriginalInSweep::Failed;
    }
    if (wasOriginalEvaluated(mocked) || (hasStartedLoading(mocked) && !displacesRequiredMock(mocked))) {
        if (!host().isSpy || !host().isSpy(m_instance.globalObject, m_table.fullPath(fileOf(mocked)))) [[likely]]
            return OriginalInSweep::Evaluated;
        bool hasNotSettled = runPendingMock(mocked);
        RETURN_IF_EXCEPTION(scope, OriginalInSweep::Failed);
        if (!hasNotSettled)
            leaveImportersAbove(mocked);
        return OriginalInSweep::Evaluated;
    }
    bool hasFactory = false;
    JSPromise* evaluation;
    {
        SetForScope originalBeingEvaluated(m_originalBeingEvaluated, mocked);
        evaluation = host().evaluateOriginalBeforeFactory(m_instance.globalObject, mocked, hasFactory);
    }
    for (ImportersEnteredAboveMock& each : m_importersEnteredAboveMocks) {
        if (each.mocked == mocked)
            endPassing(each);
    }
    RETURN_IF_EXCEPTION(scope, OriginalInSweep::Failed);
    if (!evaluation)
        return OriginalInSweep::DelegatedToHost;
    evaluation->markAsHandled();
    if (evaluation->status() == JSPromise::Status::Rejected) {
        throwException(m_instance.globalObject, scope, evaluation->result());
        return OriginalInSweep::Failed;
    }
    if (!hasFactory && evaluation->status() == JSPromise::Status::Fulfilled) {
        bool hasNotSettled = runPendingMock(mocked);
        RETURN_IF_EXCEPTION(scope, OriginalInSweep::Failed);
        if (!hasNotSettled)
            leaveImportersAbove(mocked);
        return OriginalInSweep::Evaluated;
    }
    for (ImportersEnteredAboveMock& each : m_importersEnteredAboveMocks) {
        if (each.mocked == mocked)
            each.original = Strong<JSPromise>(vm, evaluation);
        if (each.mocked == mocked)
            each.mockHasFactory = hasFactory;
    }
    return OriginalInSweep::Evaluated;
}

Vector<ModuleID, 4> Modules::commonJSOriginalsInGraph(ModuleID root)
{
    Vector<ModuleID, 4> originals;
    BitVector seen(m_table.size());
    seen.quickSet(root.index());
    Deque<ModuleID> requested;
    requested.append(root);
    while (!requested.isEmpty()) {
        ModuleID importer = requested.takeFirst();
        ModuleID file = fileOf(importer);
        if (data(file).mayRunAsOriginal() && needsOriginalBeforeFactory(file)) {
            if (!originals.contains(file))
                originals.append(file);
            continue;
        }
        if (isMocked(importer) || status(importer) > ModuleStatus::Linked || !data(importer).isESModuleOfProgram())
            continue;
        for (const ModuleRequestData& request : m_table.requests(importer)) {
            if (!request.isRequire && !request.isHoisted && !seen.quickSet(request.target()))
                requested.append(request.targetModule());
        }
    }
    return originals;
}

bool Modules::sweepAheadOfFactories(ModuleID root)
{
    auto scope = DECLARE_THROW_SCOPE(*m_instance.vm);
    struct Entered {
        ModuleID module;
        ModuleNumbers requests;
        size_t next { 0 };
        Vector<ModuleID, 4> finished { };
        bool isHeld { false };
    };
    SetForScope rootWhoseLoadIsSwept(m_rootWhoseLoadIsSwept, root);
    SetForScope importDepths(m_importDepthsInSweep, Vector<uint32_t>());
    if (std::exchange(m_lastSweptRoot, root) != root)
        m_modulesPendingAfterSweep.clearAll();
    auto leavesImportersWhenSweepEnds = makeScopeExit([&] {
        leaveImportersWhere([&](const ImportersEnteredAboveMock& above) { return above.isLeftWhenSweepEnds; });
    });
    SetForScope currentImportTarget(m_currentImportTarget, ModuleID());
    SetForScope currentImportWaitState(m_currentImportWaitState, JSValue());
    SetForScope moduleThatProgramImportsNow(m_moduleThatProgramImportsNow, std::nullopt);
    SetForScope moduleBeingFetched(m_moduleBeingFetched, std::nullopt);
    BitVector seen(m_table.size());
    BitVector held(m_table.size());
    BitVector isOnPath(m_table.size());
    seen.quickSet(root.index());
    isOnPath.quickSet(root.index());
    Vector<Entered, 16> path { Entered { root, m_table.evaluationRequests(root) } };

    BitVector notedMocks;
    BitVector mocksWithOriginal;
    bool areMocksListed = false;
    bool knowWhatIsHeld = false;
    auto didRunCode = [&] {
        areMocksListed = false;
        knowWhatIsHeld = false;
    };
    auto listMocks = [&] {
        if (std::exchange(areMocksListed, true))
            return;
        notedMocks.clearAll();
        mocksWithOriginal.clearAll();
        for (const ImportersEnteredAboveMock& above : m_importersEnteredAboveMocks) {
            if (above.root == root)
                notedMocks.set(above.mocked.index());
            if (above.original)
                mocksWithOriginal.set(above.mocked.index());
        }
    };
    auto evaluateNow = [&](ModuleID module) {
        if (status(module) <= ModuleStatus::Linked) {
            didRunCode();
            JSPromise* evaluation = evaluate(module, std::nullopt, nullptr, nullptr);
            RETURN_IF_EXCEPTION(scope, false);
            evaluation->markAsHandled();
            if (status(module) == ModuleStatus::EvaluatingAsync)
                m_modulesPendingAfterSweep.set(module.index());
        }
        return status(module) != ModuleStatus::Failed;
    };
    auto holdPath = [&] {
        for (Entered& each : path) {
            each.isHeld = true;
            knowWhatIsHeld &= held.quickSet(each.module.index());
        }
        if (!std::exchange(knowWhatIsHeld, true)) {
            for (ImportersEnteredAboveMock& above : m_importersEnteredAboveMocks) {
                if (above.root == root)
                    above.entered.merge(held);
            }
        }
        for (size_t index = 0; index < path.size(); ++index) {
            for (ModuleID finished : std::exchange(path[index].finished, { })) {
                bool hasRun = evaluateNow(finished);
                RETURN_IF_EXCEPTION(scope, false);
                if (!hasRun)
                    return false;
            }
        }
        return true;
    };
    auto releasePath = [&](BitVector&& heldBefore) {
        held = WTF::move(heldBefore);
        knowWhatIsHeld = false;
        for (Entered& each : path) {
            each.isHeld = held.quickGet(each.module.index());
            if (each.isHeld)
                continue;
            for (ImportersEnteredAboveMock& above : m_importersEnteredAboveMocks) {
                if (above.root != root)
                    continue;
                above.entered.quickClear(each.module.index());
                if (above.passed.quickClear(each.module.index()) && status(each.module) == ModuleStatus::Evaluating)
                    setStatus(each.module, ModuleStatus::Linked);
            }
        }
    };
    auto fail = [&] {
        leaveImportersWhere([&](const ImportersEnteredAboveMock& above) { return above.root == root; });
        return false;
    };
    bool hasPassedMock = false;
    auto endsBehindMockThatWasPassed = [&](std::optional<ModuleID> mockNotReached) {
        if (!hasPassedMock || (scope.exception() && !scope.tryClearException()))
            return false;
        if (mockNotReached)
            leaveImportersWhere([&](const ImportersEnteredAboveMock& above) { return above.root == root && above.mocked == *mockNotReached; });
        return true;
    };
    auto noteMock = [&](ModuleID mocked) {
        listMocks();
        if (notedMocks.set(mocked.index()))
            return false;
        knowWhatIsHeld = false;
        size_t ofAnotherLoad = m_importersEnteredAboveMocks.findIf([&](const ImportersEnteredAboveMock& above) { return above.mocked == mocked && above.original; });
        Strong<JSPromise> original = ofAnotherLoad == notFound ? Strong<JSPromise>() : m_importersEnteredAboveMocks[ofAnotherLoad].original;
        m_importersEnteredAboveMocks.append({ mocked, root, BitVector(m_table.size()), BitVector(m_table.size()), WTF::move(original) });
        m_importersEnteredAboveMocks.last().mockHasFactory = ofAnotherLoad != notFound && m_importersEnteredAboveMocks[ofAnotherLoad].mockHasFactory;
        return true;
    };

    auto mockedModule = [&](ModuleID requested) {
        ModuleID file = fileOf(requested);
        return data(file).mayRunAsOriginal() && needsOriginalBeforeFactory(file) ? file : requested;
    };
    if (ModuleID mocked = mockedModule(root); needsOriginalBeforeFactory(mocked)) {
        if (isOriginalDelegatedToHost(mocked, held, isOnPath) || !noteMock(mocked))
            return true;
        OriginalInSweep original = runOriginalInSweep(mocked);
        EXCEPTION_ASSERT(!scope.exception() || original == OriginalInSweep::Failed);
        return original == OriginalInSweep::Failed ? fail() : true;
    }
    for (ModuleID mocked : commonJSOriginalsInGraph(root)) {
        if (isOriginalDelegatedToHost(mocked, held, isOnPath) || !noteMock(mocked))
            continue;
        didRunCode();
        OriginalInSweep original = runOriginalInSweep(mocked);
        EXCEPTION_ASSERT(!scope.exception() || original == OriginalInSweep::Failed);
        if (original == OriginalInSweep::Failed)
            return fail();
    }
    while (!path.isEmpty()) {
        if (path.last().next == path.last().requests.size()) {
            Entered finished = path.takeLast();
            isOnPath.quickClear(finished.module.index());
            if (path.isEmpty() || finished.isHeld)
                continue;
            if (!path.last().isHeld) {
                path.last().finished.append(finished.module);
                continue;
            }
            bool hasRun = evaluateNow(finished.module);
            if (scope.exception())
                return fail();
            if (!hasRun)
                break;
            continue;
        }
        ModuleID imported(path.last().requests[path.last().next++]);
        if ((hasPassedMock || data(path.last().module).isLoadedByLoader()) && data(imported).isESModuleOfProgram() && !data(imported).isFacade() && m_table.fullPath(imported).startsWith('#'))
            continue;
        ModuleID mocked = mockedModule(imported);
        if (data(mocked).isFacade() && needsOriginalBeforeFactory(fileOf(mocked)))
            break;
        bool isSeen = seen.quickSet(imported.index());
        if (needsOriginalBeforeFactory(mocked)) {
            noteMock(mocked);
            BitVector heldBefore = held;
            bool hasRun = holdPath();
            if (scope.exception())
                return fail();
            if (!hasRun) {
                if (endsBehindMockThatWasPassed(mocked))
                    break;
                return fail();
            }
            if (!needsOriginalBeforeFactory(mocked)) {
                fail();
                RELEASE_AND_RETURN(scope, sweepAheadOfFactories(root));
            }
            if (isOriginalDelegatedToHost(mocked, held, isOnPath))
                break;
            listMocks();
            OriginalInSweep original = OriginalInSweep::Evaluated;
            if (!mocksWithOriginal.get(mocked.index())) {
                didRunCode();
                original = runOriginalInSweep(mocked);
            }
            EXCEPTION_ASSERT(!scope.exception() || original == OriginalInSweep::Failed);
            if (original == OriginalInSweep::DelegatedToHost)
                break;
            if (original == OriginalInSweep::Failed) {
                if (endsBehindMockThatWasPassed(mocked))
                    break;
                return fail();
            }
            hasPassedMock = true;
            if (!hasPendingMock(fileOf(mocked)) && !m_modulesWithPendingMock.get(mocked.index()) && !m_modulesWithRunningFactory.get(mocked.index()))
                releasePath(WTF::move(heldBefore));
            continue;
        }
        if (isSeen) {
            if (!held.quickGet(imported.index()) || isOnPath.quickGet(imported.index()))
                continue;
            bool hasRun = holdPath();
            if (scope.exception())
                return fail();
            if (!hasRun) {
                if (endsBehindMockThatWasPassed(std::nullopt))
                    break;
                return fail();
            }
            continue;
        }
        if (status(imported) == ModuleStatus::Failed) {
            if (path.last().isHeld)
                break;
            path.last().finished.append(imported);
            continue;
        }
        if (data(imported).isUncompiledCode() && status(imported) <= ModuleStatus::Linked) {
            bool hasRun = holdPath();
            if (scope.exception())
                return fail();
            if (!hasRun) {
                if (endsBehindMockThatWasPassed(std::nullopt))
                    break;
                return fail();
            }
            continue;
        }
        if (isMocked(imported) || status(imported) > ModuleStatus::Linked || !data(imported).isESModuleOfProgram())
            continue;
        isOnPath.quickSet(imported.index());
        path.append(Entered { imported, m_table.evaluationRequests(imported) });
    }
    for (ImportersEnteredAboveMock& above : m_importersEnteredAboveMocks)
        endPassing(above);
    return true;
}

bool Modules::loadWaitsForOriginalBelow(ModuleID root) const
{
    return m_importersEnteredAboveMocks.containsIf([&](const ImportersEnteredAboveMock& above) {
        return above.root == root && above.original && (!above.loadHasWaitedForOriginal || above.original->status() == JSPromise::Status::Pending);
    });
}

JSPromise* Modules::originalThatLoadWaitsForBelow(ModuleID root)
{
    JSPromise* original = nullptr;
    for (ImportersEnteredAboveMock& above : m_importersEnteredAboveMocks) {
        if (above.root != root || !above.original)
            continue;
        bool isUnderWay = above.original->status() == JSPromise::Status::Pending;
        if ((isUnderWay || !above.loadHasWaitedForOriginal) && (!original || isUnderWay))
            original = above.original.get();
        above.loadHasWaitedForOriginal = true;
    }
    return original;
}

void Modules::evaluateImportersBehindModuleThatHasRun(ModuleID module, BitVector& seen)
{
    if (m_importersEnteredAboveMocks.isEmpty() || m_evaluatesImportersBehindModulesThatHaveRun || m_rootWhoseLoadIsSwept) [[likely]]
        return;
    auto scope = DECLARE_THROW_SCOPE(*m_instance.vm);
    SetForScope evaluatesImporters(m_evaluatesImportersBehindModulesThatHaveRun, true);
    BitVector importers(m_table.size());
    for (ImportersEnteredAboveMock& above : m_importersEnteredAboveMocks) {
        endPassing(above);
        importers.merge(above.entered);
    }
    seen.ensureSize(m_table.size());
    Vector<ModuleID, 16> work { module };
    while (!work.isEmpty()) {
        ModuleID next = work.takeLast();
        if (seen.quickSet(next.index()) || isMocked(next))
            continue;
        if (status(next) > ModuleStatus::Linked) {
            ModuleNumbers requests = m_table.evaluationRequests(next);
            for (size_t index = requests.size(); index--;)
                work.append(ModuleID(requests[index]));
            continue;
        }
        if (!importers.quickGet(next.index()))
            continue;
        JSPromise* evaluation = evaluate(next, std::nullopt, nullptr, nullptr);
        RETURN_IF_EXCEPTION(scope, void());
        evaluation->markAsHandled();
    }
}

void Modules::evaluateImportersBehindModuleThatHasRun(ModuleID module, ModuleID root, const ModuleEvaluationStack& stack, BitVector& seen)
{
    bool passesImporters = m_importersEnteredAboveMocks.containsIf([&](const ImportersEnteredAboveMock& above) {
        return isWalkOfOriginal(above.mocked, root, stack);
    });
    if (!passesImporters)
        evaluateImportersBehindModuleThatHasRun(module, seen);
}

const Vector<uint32_t>& Modules::importDepthsInSweep()
{
    if (!m_importDepthsInSweep.isEmpty())
        return m_importDepthsInSweep;
    m_importDepthsInSweep.fill(0, m_table.size());
    BitVector seen(m_table.size());
    seen.quickSet(m_rootWhoseLoadIsSwept->index());
    Vector<ModuleID, 16> level { *m_rootWhoseLoadIsSwept };
    for (uint32_t depth = 1; !level.isEmpty(); ++depth) {
        Vector<ModuleID, 16> next;
        for (ModuleID importer : level) {
            if (isMocked(importer) || isCommonJSModuleOrFacade(importer))
                continue;
            for (const ModuleRequestData& request : m_table.requests(importer)) {
                if (request.isRequire || request.isHoisted)
                    continue;
                if (uint32_t& known = m_importDepthsInSweep[fileOf(request.targetModule()).index()]; !known)
                    known = depth;
                if (!seen.quickSet(request.target()))
                    next.append(request.targetModule());
            }
        }
        level = WTF::move(next);
    }
    return m_importDepthsInSweep;
}

bool Modules::isOriginalLoadedBySweep(ModuleID mocked)
{
    const Vector<uint32_t>& depths = importDepthsInSweep();
    uint32_t depth = depths[fileOf(mocked).index()];
    if (!depth || !m_commonJSModuleBeforeFactories)
        return depth;
    uint32_t depthOfRequirer = depths[fileOf(*m_commonJSModuleBeforeFactories).index()];
    return !depthOfRequirer || depth <= depthOfRequirer + 1;
}

// The loader of `bun test` runs a CommonJS module once it is fetched. What the load has requested by then is loaded as the original.
bool Modules::isRequestedBesideCommonJSModule(ModuleID module)
{
    if (m_moduleThatRanBeforeMockCall == module)
        return false;
    ModuleID file = fileOf(module);
    for (EagerLoad* load = m_innermostEagerLoad; load; load = load->outer) {
        if (requestsBeforeRunningCommonJSModule(*load).containsIf([&](const RequestOfLoad& request) { return request.file == file; }))
            return true;
    }
    return false;
}

bool Modules::isInLoadThatRunsCommonJSModule(ModuleID module)
{
    for (EagerLoad* load = m_innermostEagerLoad; load; load = load->outer) {
        if (isUnevaluatedESModule(load->root) && evaluatingModuleOrFacade(*load) && staticImportClosure(load->root, MockTraversal::Stop).get(module.index()))
            return true;
    }
    return false;
}

// Importers that were linked to the file before it was mocked read the variables of its facade, which never runs.
void Modules::giveMockToLinkedImporters(ModuleID file, JSValue exports, bool keepsEarlierMockForImporters)
{
    JSObject* object = exports ? exports.getObject() : nullptr;
    bool isFirstMock = m_filesMockedWhileBeingLoaded.clear(file.index());
    if (!isFirstMock && !m_filesWhoseMockLinkedImportersRead.get(file.index()))
        return;
    if (isFirstMock)
        m_filesWhoseLinkedImportersKeepMock.clear(file.index());
    else if (keepsEarlierMockForImporters)
        m_filesWhoseLinkedImportersKeepMock.set(file.index());
    if (!object || m_filesWhoseLinkedImportersKeepMock.get(file.index()))
        return;
    VM& vm = *m_instance.vm;
    JSGlobalObject* realm = m_instance.globalObject;
    auto scope = DECLARE_THROW_SCOPE(vm);
    m_filesWhoseMockLinkedImportersRead.set(file.index());
    ModuleID exporting = moduleWithExportsOf(file);
    PropertyNameArrayBuilder names(vm, PropertyNameMode::Strings, PrivateSymbolMode::Exclude);
    object->methodTable()->getOwnPropertyNames(object, realm, names, DontEnumPropertiesMode::Exclude);
    RETURN_IF_EXCEPTION(scope, void());
    for (const Identifier& name : names) {
        JSValue value = object->get(realm, name);
        RETURN_IF_EXCEPTION(scope, void());
        tryReplaceExport(exporting, name.impl(), value);
        RETURN_IF_EXCEPTION(scope, void());
    }
}

bool Modules::isUnevaluatedESModule(ModuleID module)
{
    return data(module).isESModuleOfProgram() && status(module) < ModuleStatus::Evaluating;
}

// In the order in which the loader makes them.
auto Modules::requestsBeforeRunningCommonJSModule(const EagerLoad& load) -> Vector<RequestOfLoad>
{
    std::optional<ModuleID> running = evaluatingModuleOrFacade(load);
    if (!running || !isUnevaluatedESModule(load.root))
        return { };
    ModuleID runningFile = fileOf(*running);
    BitVector seen(m_table.size());
    seen.quickSet(fileOf(load.root).index());
    Vector<ModuleID, 16> fetched { load.root };
    Vector<RequestOfLoad> made;
    for (size_t index = 0; index < fetched.size() && fetched[index] != runningFile; ++index) {
        ModuleID importer = fetched[index];
        if (index && (!isLoadedWithRequests(importer) || (m_mocks && m_mocks->modules.quickGet(importer.index()))))
            continue;
        for (const ModuleRequestData& request : m_table.requests(importer)) {
            if (request.isHoisted || request.isRequire)
                continue;
            ModuleID file = fileOf(request.targetModule());
            made.append({ importer, file });
            if (!seen.quickSet(file.index()))
                fetched.append(file);
        }
    }
    return made;
}

Vector<String, 2> Modules::importersLoadedWithRunningCommonJSModule(ModuleID module)
{
    ModuleID file = fileOf(module);
    Vector<String, 2> paths;
    for (EagerLoad* load = m_innermostEagerLoad; load; load = load->outer) {
        for (const RequestOfLoad& request : requestsBeforeRunningCommonJSModule(*load)) {
            if (request.file != file || !m_table.hasFilePath(request.importer) || status(request.importer) >= ModuleStatus::Evaluating)
                continue;
            if (String path = m_table.fullPath(request.importer); !path.isEmpty() && !paths.contains(path))
                paths.append(path);
        }
    }
    return paths;
}

bool Modules::onlyRequirersBypassMock(ModuleID mocked)
{
    listImportersAndRequirers();
    bool allRequirersBypassMock = !m_requirers[mocked.index()].containsIf([&](uint32_t requirer) {
        return !isMockBypassedFor(mocked, ModuleID(requirer), LoadKind::Require);
    });
    return allRequirersBypassMock && !m_importersByStatement[mocked.index()].containsIf([&](uint32_t importer) {
        return isMockBypassedFor(mocked, ModuleID(importer), LoadKind::Import);
    });
}

void Modules::rejectRequireInSweep(ModuleID target, ModuleID referrer)
{
    if (!m_rootWhoseLoadIsSwept || !m_modulesWithPendingMock.get(target.index()) || !isMockedByFactoryThatTakesOriginal(target))
        return;
    if (data(target).isESModuleOfProgram() && isMockBypassedFor(target, referrer, LoadKind::Require)) {
        auto laid = m_pendingMockCalls.find(target);
        bool liesOverAnother = activeMock(target) || (laid != m_pendingMockCalls.end() && laid->value.liesOverPendingMock);
        if (!liesOverAnother && !m_filesWithRejectedRequire.get(fileOf(target).index()) && onlyRequirersBypassMock(target))
            return;
    }
    if (data(target).isESModuleOfProgram() ? wasOriginalEvaluated(target) : !data(target).mayRunAsOriginal() || m_filesWithCompiledOriginal.get(fileOf(target).index()))
        return;
    // The require map has a CommonJS module that has run.
    if (!data(target).isESModuleOfProgram() && !isEvicted(target) && hasRun(fileOf(target)))
        return;
    if (!isOriginalLoadedBySweep(target) || !host().shouldBypassMock || !host().shouldBypassMock(m_instance.globalObject, m_table.fullPath(target), String(), false))
        return;
    m_filesWithRejectedRequire.set(fileOf(target).index());
    auto scope = DECLARE_THROW_SCOPE(*m_instance.vm);
    throwException(m_instance.globalObject, scope, host().createAsyncModuleRequiredError(m_instance.globalObject, m_table.fullPath(target)));
}

std::optional<bool> Modules::evaluateCommonJSModulesBeforeFactories(ModuleID root)
{
    auto scope = DECLARE_THROW_SCOPE(*m_instance.vm);
    SetForScope currentImportTarget(m_currentImportTarget, ModuleID());
    SetForScope currentImportWaitState(m_currentImportWaitState, JSValue());
    SetForScope moduleThatProgramImportsNow(m_moduleThatProgramImportsNow, std::nullopt);
    SetForScope moduleBeingFetched(m_moduleBeingFetched, std::nullopt);
    SetForScope rootWhoseLoadIsSwept(m_rootWhoseLoadIsSwept, root);
    SetForScope importDepths(m_importDepthsInSweep, Vector<uint32_t>());
    MocksInGraph mocks = mocksInGraph(root);
    bool hasRun = false;
    for (const ModuleRequestData& request : m_table.requests(root)) {
        ModuleID imported = request.targetModule();
        if (!request.isHoisted || request.isRequire || !isCommonJSModuleOrFacade(imported) || isMocked(fileOf(imported)) || mocks.hides(imported))
            continue;
        if (status(imported) > ModuleStatus::Linked)
            continue;
        hasRun = true;
        SetForScope commonJSModule(m_commonJSModuleBeforeFactories, imported);
        JSPromise* evaluation = evaluate(imported, std::nullopt, nullptr, nullptr);
        RETURN_IF_EXCEPTION(scope, std::nullopt);
        evaluation->markAsHandled();
        if (status(imported) == ModuleStatus::Failed)
            return std::nullopt;
    }
    return hasRun;
}

void Modules::evaluatePrecedingCommonJSModules(std::span<const ModuleID> files)
{
    auto scope = DECLARE_THROW_SCOPE(*m_instance.vm);
    SetForScope currentImportTarget(m_currentImportTarget, ModuleID());
    SetForScope currentImportWaitState(m_currentImportWaitState, JSValue());
    SetForScope moduleThatProgramImportsNow(m_moduleThatProgramImportsNow, std::nullopt);
    SetForScope moduleBeingFetched(m_moduleBeingFetched, std::nullopt);
    for (ModuleID file : files) {
        if (status(file) > ModuleStatus::Linked || isMocked(fileOf(file)))
            continue;
        JSPromise* evaluation = evaluate(file, std::nullopt, nullptr, nullptr);
        RETURN_IF_EXCEPTION(scope, void());
        evaluation->markAsHandled();
        if (status(file) == ModuleStatus::Failed)
            return;
    }
}

bool Modules::isDeferredByCurrentSweep(ModuleID module) const
{
    return m_rootWhoseLoadIsSwept && m_importersEnteredAboveMocks.containsIf([&](const ImportersEnteredAboveMock& above) {
        return above.root == m_rootWhoseLoadIsSwept && above.entered.quickGet(module.index());
    });
}

bool Modules::isWalkOfOriginal(ModuleID mocked, ModuleID root, const ModuleEvaluationStack& stack) const
{
    if (root == mocked)
        return true;
    return stack.containsIf([&](AbstractModuleRecord* record) {
        return originalNamedBy(record->moduleKey()) == mocked;
    });
}

bool Modules::passImporterEnteredAboveMock(ModuleID module, ModuleID root, const ModuleEvaluationStack& stack)
{
    if (m_importersEnteredAboveMocks.isEmpty() || status(module) != ModuleStatus::Linked) [[likely]]
        return false;
    for (ImportersEnteredAboveMock& above : m_importersEnteredAboveMocks) {
        bool isMockOfOriginalUnderWay = module == above.mocked && m_originalBeingEvaluated == module;
        if (!isMockOfOriginalUnderWay && (!above.entered.quickGet(module.index()) || (above.root != m_rootWhoseLoadIsSwept && !isWalkOfOriginal(above.mocked, root, stack))))
            continue;
        above.passed.quickSet(module.index());
        setStatus(module, ModuleStatus::Evaluating);
        if (ModuleRecord* record = recordIfExists(module))
            record->setEvaluationStack(nullptr);
        return true;
    }
    return false;
}

void Modules::endPassing(ImportersEnteredAboveMock& above)
{
    for (size_t importer : above.passed) {
        if (status(ModuleID(importer)) == ModuleStatus::Evaluating)
            setStatus(ModuleID(importer), ModuleStatus::Linked);
    }
    above.passed.clearAll();
}

template<typename Matches>
void Modules::leaveImportersWhere(const Matches& matches)
{
    m_importersEnteredAboveMocks.removeAllMatching([&](ImportersEnteredAboveMock& above) {
        if (!matches(above))
            return false;
        endPassing(above);
        return true;
    });
}

void Modules::leaveImportersAbove(ModuleID mocked)
{
    if (m_importersEnteredAboveMocks.isEmpty()) [[likely]]
        return;
    leaveImportersWhere([&](ImportersEnteredAboveMock& above) {
        if (above.mocked != mocked)
            return false;
        above.isLeftWhenSweepEnds = above.root == m_rootWhoseLoadIsSwept;
        return !above.isLeftWhenSweepEnds;
    });
}

void Modules::didBeginWalkOnEmptyStack(ModuleID root)
{
    if (m_importersEnteredAboveMocks.isEmpty()) [[likely]]
        return;
    leaveImportersWhere([&](const ImportersEnteredAboveMock& above) { return above.root == root; });
    for (ImportersEnteredAboveMock& above : m_importersEnteredAboveMocks)
        endPassing(above);
}

bool Modules::isUnmockedInDetachedLoad(ModuleID root, ModuleID module) const
{
    return m_detachedLoads.containsIf([&](const DetachedLoad& left) {
        return left.required == root && left.wait->status() == JSPromise::Status::Pending && left.unmockedModules.get(module.index());
    });
}

bool Modules::isFetchedByPendingFactoryCall(ModuleID root, ModuleID mocked) const
{
    if (m_resumingDetachedLoad != root || !host().isFactoryCallPending || (m_modulesBeingRetried && m_modulesBeingRetried->get(mocked.index())))
        return false;
    return m_detachedLoads.containsIf([&](const DetachedLoad& left) {
        return left.required == root && left.wait->status() == JSPromise::Status::Pending && left.awaitedFactoryCalls.containsIf([&](const auto& call) {
            return call.first == mocked && host().isFactoryCallPending(m_instance.globalObject, call.second);
        });
    });
}

const BitVector& Modules::modulesRequestedBefore(FactoryCaller& caller)
{
    if (caller.requested)
        return *caller.requested;
    caller.requested.emplace(m_table.size());
    BitVector& requested = *caller.requested;
    Vector<ModuleID, 32> work { caller.root };
    for (size_t next = 0; next < work.size() && !requested.get(caller.mocked.index()); ++next) {
        ModuleID importer = work[next];
        if ((next && isMocked(importer)) || hasRun(importer))
            continue;
        for (const ModuleRequestData& request : m_table.imports(importer)) {
            ModuleID target = moduleLoadedBy(request);
            if (!request.isDeferred && !requested.quickSet(target.index()))
                work.append(target);
        }
    }
    return requested;
}

bool Modules::wasRequestedByFactoryCaller(ModuleID mocked)
{
    for (FactoryCaller* caller = m_innermostFactoryCaller; caller; caller = caller->outer) {
        if (caller->root != mocked && caller->mocked != mocked && modulesRequestedBefore(*caller).get(mocked.index()))
            return true;
    }
    return false;
}

bool Modules::awaitsGeneratedModule(ModuleID mocked)
{
    bool isAwaited = m_instance.vm->aotState().requireRunsMocks && wasRequestedByFactoryCaller(mocked);
    m_awaitedGeneratedModules.set(mocked.index(), isAwaited);
    return isAwaited;
}

bool Modules::isHeldByDetachedLoad(ModuleID mocked) const
{
    if (!host().isFactoryCallPending)
        return false;
    return m_detachedLoads.containsIf([&](const DetachedLoad& left) {
        return left.wait->status() == JSPromise::Status::Pending && !left.modulesToRetry.get(mocked.index()) && left.awaitedFactoryCalls.containsIf([&](const auto& call) {
            return call.first == mocked && !host().isFactoryCallPending(m_instance.globalObject, call.second);
        });
    });
}

Modules::UnresolvableRequest Modules::findUnresolvableRequestInGraph(ModuleID root, bool isRootOriginal)
{
    if (m_table.modulesOfUncompiledCode().empty()) [[likely]]
        return { };
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(*m_instance.vm);
    BitVector seen(m_table.size());
    Vector<ModuleID, 16> work { root };
    Vector<ModuleID, 4> originals;
    bool isBelowOriginal = isRootOriginal;
    while (!work.isEmpty() || !originals.isEmpty()) {
        bool isOriginal = work.isEmpty();
        isBelowOriginal |= isOriginal;
        ModuleID module = isOriginal ? originals.takeLast() : work.takeLast();
        if (!isOriginal && seen.quickSet(module.index()))
            continue;
        if (data(module).isUncompiledCode()) {
            resolvedKey(module);
            if (!scope.exception()) [[likely]]
                continue;
            static_cast<void>(scope.tryClearException());
            return { module, isBelowOriginal };
        }
        if (!data(module).isESModuleOfProgram() || status(module) > ModuleStatus::Linked)
            continue;
        if (!isOriginal && module != root && isMocked(module)) {
            if (needsOriginalBeforeFactory(module))
                originals.append(module);
            continue;
        }
        for (const ModuleRequestData& request : m_table.imports(module)) {
            if (!request.isHoisted && !request.isDeferred)
                work.append(moduleLoadedBy(request));
        }
    }
    return { };
}

bool Modules::runMocksInGraphSlow(ModuleID root, LoadRootKind rootOfLoad)
{
    VM& vm = *m_instance.vm;
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!m_linksOfLoadsThatMayFail.isEmpty()) [[unlikely]]
        meetLinksOfLoadsThatMayFail(root);
    bool isRequireBlocked = false;
    auto bringsBackWhereLoadFails = makeScopeExit([&] {
        if (scope.exception()) [[unlikely]]
            bringBackLinksOfLoadThatFailed(root);
    });
    {
        LinksBeforeLoad before;
        before.outer = m_linksBeforeLoadInFlight;
        SetForScope keepsLinksBefore(m_linksBeforeLoadInFlight, &before);
        if (hasMocksToReinstall() || !m_modulesOwedToImportersThatRan.isEmpty() || !m_modulesWithRemovedMock.isEmpty() || !m_modulesReleasedByLoader.isEmpty() || !m_importersRetainedAboveMock.isEmpty()) [[unlikely]] {
            SetForScope isDueModuleBlocked(m_isDueModuleBlocked, false);
            evaluateModulesOwedBelow(root);
            isRequireBlocked = m_isDueModuleBlocked && vm.aotState().requireRunsMocks;
            if (Exception* exception = scope.exception()) [[unlikely]] {
                bringBackLinks(before, LinksOfLoad::AreForgotten);
                if (!vm.isTerminationException(exception))
                    keepErrorOfLoad(root, exception->value(), [&](ModuleID each) { return isMocked(fileOf(each)) && m_modulesWithCachedMockError.get(fileOf(each).index()); });
                return false;
            }
        }
        if (!m_removedMocksInUse.isEmpty()) [[unlikely]]
            linkAnewWhoeverReadsEndedMockBelow(root);
        if (!m_modulesLoadedAnewWhoseNamesAreOwed.isEmpty()) [[unlikely]] {
            checkRequiredNamesOfModulesLoadedAnewBelow(root);
            if (scope.exception()) [[unlikely]] {
                bringBackLinks(before, LinksOfLoad::AreMetByLaterLoads);
                return false;
            }
        }
        if (!before.moments.isEmpty()) [[unlikely]] {
            LinksOfLoadThatMayFail* links = linksOfLoadWalkedFor(root);
            if (!links) {
                m_linksOfLoadsThatMayFail.append(LinksOfLoadThatMayFail { root, { }, { { root, status(root) == ModuleStatus::Evaluated } } });
                links = &m_linksOfLoadsThatMayFail.last();
            }
            links->before.moments.appendVector(before.moments);
            links->before.modulesReleasedByLoader.merge(before.modulesReleasedByLoader);
            links->before.importersOfMockThatEnded.merge(before.importersOfMockThatEnded);
        }
        if (!m_linksOfLoadsThatMayFail.isEmpty()) [[unlikely]]
            meetLinksOfLoadsThatMayFail(root);
    }
    if (m_modulesWithPendingMock.isEmpty()) [[likely]]
        return isRequireBlocked;
    m_rootsWhoseFactoriesAreCalled.append(root);
    auto callsNoMore = makeScopeExit([&] {
        m_rootsWhoseFactoriesAreCalled.removeLast();
    });
    MocksInGraph mocks = mocksInGraph(root);
    bool mayComeToOne = !m_mocks || m_modulesWithPendingMock.get(root.index());
    if (!mayComeToOne) {
        BitVector pendingWithoutMock = m_modulesWithPendingMock;
        pendingWithoutMock.exclude(m_mocks->modules);
        mayComeToOne = !pendingWithoutMock.isEmpty();
        if (!mayComeToOne && !mocks.hidesEveryOtherMock()) {
            for (size_t module : m_modulesWithPendingMock) {
                if (!mocks.hides(ModuleID(module))) {
                    mayComeToOne = true;
                    break;
                }
            }
        }
    }
    if (!mayComeToOne)
        return isRequireBlocked;
    std::optional<ModuleID> fileOfRoot = m_table.moduleBehindFacade(root);
    bool walksInFrontOfMocks = rootOfLoad != LoadRootKind::ImportStatement && m_modulesWithRunningFactory.isEmpty() && !m_evaluatesSynchronously && !m_rootWhoseLoadIsSwept && !vm.aotState().requireRunsMocks && !vm.synchronousModuleQueue();
    bool isRequired = vm.aotState().requireRunsMocks && m_currentRequireTarget == root;
    std::optional<UnresolvableRequest> unresolvable;
    bool hasCalledOrdinaryFactories = !walksInFrontOfMocks;
    bool hasPutMockAside = false;
    bool hasEvaluatedCommonJSModules = false;
    bool hasPendingFactory = isRequireBlocked;
    BitVector reached(m_table.size());
    BitVector calledAfterMocksBelow(m_table.size());
    bool isBreadthFirst = isRequired || m_evaluatesSynchronously;
    struct FailedRequest {
        ModuleID mocked;
        bool isRetried;
        JSValue error;
    };
    std::optional<FailedRequest> failedRequest;
    struct Request {
        ModuleID module;
        ModuleID importer;
        uint32_t depth { 0 };
    };
    Deque<Request, 32> work;
    Vector<std::pair<ModuleID, uint32_t>, 4> precedingCommonJSModules;
    auto addRequest = [&](ModuleID requested, ModuleID requester, ModuleID importerOfRequester, uint32_t depth) {
        if (isBreadthFirst && data(requester).isFacade())
            work.prepend(Request { requested, importerOfRequester, depth });
        else
            work.append({ requested, requester, depth + 1 });
    };
    work.append({ root, ModuleID() });
    while (!work.isEmpty() || std::exchange(hasPutMockAside, false)) {
        if (work.isEmpty()) {
            hasCalledOrdinaryFactories = true;
            reached.clearAll();
            calledAfterMocksBelow.clearAll();
            work.append({ root, ModuleID() });
        }
        auto [module, importer, depth] = isBreadthFirst ? work.takeFirst() : work.takeLast();
        if (reached.quickSet(module.index()) || (!isRequired && isDeferredByCurrentSweep(module)) || m_originalBeingEvaluated == module)
            continue;
        bool isImportedByStatement = (module != root && module != fileOfRoot) || rootOfLoad != LoadRootKind::StartsLoad;
        JSValue kept = mockLoadError(module);
        if (!kept && isImportedByStatement && m_modulesWithCachedMockError.get(module.index()))
            kept = loadedIfExists(module)->cachedMockError.get();
        bool isRequestedByOwnFactory = !kept && !isImportedByStatement && m_moduleThatProgramImportsNow != module && m_modulesWithCachedMockError.get(module.index()) && m_importsMadeByOwnFactory.removeFirst(module);
        if (isRequestedByOwnFactory && importsItselfByStatementsInTestRunFactories(m_table, module)) [[unlikely]]
            kept = loadedIfExists(module)->cachedMockError.get();
        else if (isRequestedByOwnFactory) [[unlikely]]
            m_originalsDueUnderMock.set(module.index());
        if (kept) [[unlikely]] {
            keepErrorOfLoad(root, kept, [&](ModuleID each) { return fileOf(each) == fileOf(module); });
            throwException(m_instance.globalObject, scope, kept);
            return false;
        }
        bool isLeftToHost = isEvicted(fileOf(root)) && hasPendingMockAfterReset(module);
        bool keepsActiveMock = !isRequired && !vm.aotState().requireRunsMocks && !m_evaluatesSynchronously && activeMockUse(module) >= (isImportedByStatement ? ActiveMockUse::ByStatements : ActiveMockUse::ByImports);
        bool runsMock = m_modulesWithPendingMock.get(module.index()) && !keepsActiveMock && !isLeftToHost && !isMockLingering(module) && (isImportedByStatement || !m_originalsDueUnderMock.get(module.index())) && (m_isResumingFactoryChainImport || !isUnmockedInDetachedLoad(root, module)) && !isFetchedByPendingFactoryCall(root, module);
        bool isPutAside = runsMock && isImportedByStatement && m_mocksRetriedAfterFailure.get(module.index());
        if (isPutAside) {
            if (!unresolvable)
                unresolvable = findUnresolvableRequestInGraph(root, rootOfLoad != LoadRootKind::StartsLoad && isMocked(root));
            bool endsBeforeLink = unresolvable->module && !(isBreadthFirst && unresolvable->isBelowOriginal);
            isPutAside = !hasCalledOrdinaryFactories || endsBeforeLink;
            hasPutMockAside |= isPutAside && !endsBeforeLink;
        }
        if (runsMock && !isPutAside && !isBreadthFirst && m_mocksRetriedAfterFailure.get(module.index()) && !calledAfterMocksBelow.quickSet(module.index())) {
            // `bun test` loads the original before it calls a factory that asks for it, so the factories of what is mocked below the original have been called.
            // Not through a module that this walk has come to: `bun test` is loading it already.
            BitVector below(m_table.size());
            Vector<ModuleID, 16> originalsToWalk { module };
            while (!originalsToWalk.isEmpty()) {
                ModuleID next = originalsToWalk.takeLast();
                for (const ModuleRequestData& request : m_table.imports(next)) {
                    ModuleID imported = moduleLoadedBy(request);
                    if (request.isHoisted || request.isDeferred || imported == module || isLinkedToReleasedInstance(next, imported) || reached.quickGet(imported.index()) || below.quickSet(imported.index()) || isMocked(imported))
                        continue;
                    originalsToWalk.append(imported);
                }
            }
            below.filter(importClosureOfOriginal(module));
            Vector<ModuleID, 2> mocksBelow;
            for (size_t mocked : m_modulesWithPendingMock) {
                if (below.get(mocked) && m_mocksRetriedAfterFailure.get(mocked) && !reached.quickGet(mocked) && !calledAfterMocksBelow.quickGet(mocked))
                    mocksBelow.append(ModuleID(mocked));
            }
            if (!mocksBelow.isEmpty() && !hasCalledOrdinaryFactories) {
                calledAfterMocksBelow.quickClear(module.index());
                isPutAside = true;
                hasPutMockAside = true;
            } else if (!mocksBelow.isEmpty()) {
                reached.quickClear(module.index());
                work.append({ module, importer, depth });
                for (ModuleID mocked : mocksBelow)
                    work.append({ mocked, module, depth + 1 });
                continue;
            }
        }
        if (runsMock && !isPutAside) {
            if (walksInFrontOfMocks && isImportedByStatement && !hasEvaluatedCommonJSModules) [[unlikely]] {
                hasEvaluatedCommonJSModules = true;
                std::optional<bool> hasRun = evaluateCommonJSModulesBeforeFactories(root);
                RETURN_IF_EXCEPTION(scope, false);
                if (!hasRun) {
                    if (needsOriginalBeforeFactory(module)) {
                        runOriginalInSweep(module);
                        if (scope.exception() && !scope.tryClearException()) [[unlikely]]
                            return false;
                    }
                    return false;
                }
                if (*hasRun) {
                    reached.clearAll();
                    calledAfterMocksBelow.clearAll();
                    work.clear();
                    work.append({ root, ModuleID() });
                    continue;
                }
            }
            if (walksInFrontOfMocks && m_mocksRetriedAfterFailure.get(module.index())) {
                bool hasRun = sweepAheadOfFactories(root);
                RETURN_IF_EXCEPTION(scope, false);
                if (!hasRun)
                    return false;
                if (loadWaitsForOriginalBelow(root))
                    return true;
                if (!m_modulesWithPendingMock.get(module.index())) {
                    reached.quickClear(module.index());
                    work.append({ module, importer, depth });
                    continue;
                }
            }
            if (m_rootWhoseLoadIsSwept && m_rootWhoseLoadIsSwept != root && module == root && m_mocksRetriedAfterFailure.get(module.index()) && needsOriginalBeforeFactory(module)) [[unlikely]] {
                runOriginalInSweep(module);
                RETURN_IF_EXCEPTION(scope, false);
                if (!m_modulesWithPendingMock.get(module.index()))
                    continue;
            }
            if (rootOfLoad == LoadRootKind::StatementOfCompiledFile && m_importerOfWalkedStatement && (m_importersEnteredAboveMocks.containsIf([&](const ImportersEnteredAboveMock& above) { return above.mocked == module && above.mockHasFactory; }) || (module == root && m_mocksRetriedAfterFailure.get(module.index()) && wasOriginalEvaluated(module)))) {
                evaluateStatementsBehind(*std::exchange(m_importerOfWalkedStatement, std::nullopt), root);
                RETURN_IF_EXCEPTION(scope, false);
                if (!m_modulesWithPendingMock.get(module.index()))
                    continue;
            }
            m_originalsRunForStatements.set(fileOf(module).index(), rootOfLoad == LoadRootKind::StatementOfCompiledFile && data(module).isESModuleOfProgram() && needsOriginalBeforeFactory(module));
            m_mocksCalledAgain.set(module.index(), m_mocksCalledInTestFile.set(module.index()));
            FactoryCaller caller { root, module, m_innermostFactoryCaller };
            bool isCalledByRequire = vm.aotState().requireRunsMocks || m_evaluatesSynchronously;
            if (!precedingCommonJSModules.isEmpty() && precedingCommonJSModules.first().second < depth) {
                Vector<ModuleID, 4> inFront;
                precedingCommonJSModules.removeAllMatching([&](const auto& each) {
                    if (each.second >= depth)
                        return false;
                    inFront.append(each.first);
                    return true;
                });
                evaluatePrecedingCommonJSModules(inFront);
                RETURN_IF_EXCEPTION(scope, false);
                if (!m_modulesWithPendingMock.get(module.index()))
                    continue;
            }
            if (!isCalledByRequire) [[likely]]
                didCallFactoryOfLoad(fileOf(module));
            SetForScope innermostFactoryCaller(m_innermostFactoryCaller, isCalledByRequire ? m_innermostFactoryCaller : &caller);
            SetForScope loadCallingFactory(m_loadCallingFactory, module != root && module != fileOfRoot ? std::optional(root) : std::nullopt);
            bool factoryHasNotSettled = runPendingMock(module);
            if (m_mocksImportedByFactories.clear(module.index()) && !factoryHasNotSettled && !scope.exception()) [[unlikely]]
                host().didRunOriginal(m_instance.globalObject, m_table.fullPath(module), OriginalRun::RunsAmongLoads);
            if (!factoryHasNotSettled)
                leaveImportersAbove(module);
            if (Exception* exception = scope.exception()) [[unlikely]] {
                if (vm.isTerminationException(exception))
                    return false;
                bool isRetried = m_mocksRetriedAfterFailure.get(module.index());
                if (isImportedByStatement && !isRetried) {
                    m_modulesWithCachedMockError.set(module.index());
                    ensureLoaded(module).cachedMockError.set(*this, exception->value());
                }
                if (isBreadthFirst) {
                    if (!failedRequest)
                        failedRequest = FailedRequest { module, isRetried, exception->value() };
                    if (!scope.tryClearException())
                        return false;
                    work.removeAllMatching([&](const Request& request) { return request.importer == importer; });
                    continue;
                }
                if (!isRetried)
                    keepErrorOfLoad(root, exception->value(), [&](ModuleID each) { return fileOf(each) == fileOf(module); });
                return false;
            }
            if (factoryHasNotSettled) {
                if (!m_shouldContinuePastPendingFactories)
                    return true;
                hasPendingFactory = true;
            }
        }
        if (isMocked(module) && !isPutAside && (module != root || !mocks.loadsRootOriginal()))
            continue;
        if (isRequired && module != root && data(module).isFacade() && data(root).kind == ModuleKind::SourceText && isCommonJSModuleOrFacade(module) && !mocks.hides(module) && status(module) <= ModuleStatus::Linked)
            precedingCommonJSModules.append({ module, depth });
        auto requests = m_table.requests(module);
        for (size_t index = 0; index < requests.size(); ++index) {
            const ModuleRequestData& request = requests[isBreadthFirst ? index : requests.size() - 1 - index];
            if (!request.isHoisted && (!request.isRequire || data(module).isFacade()) && leadsToWhatIsImported(moduleLoadedBy(request), module) && !(m_modulesWithPendingMock.get(request.target()) && isEvaluatedWithOriginal(module, request.targetModule())) && !keepsMockThatStandsWhileAnotherWaits(moduleLoadedBy(request), module) && (data(module).isFacade() || !isLinkedToRetainedMock(fileOf(moduleLoadedBy(request)), module)))
                addRequest(moduleLoadedBy(request), module, importer, depth);
        }
    }
    if (unresolvable && unresolvable->module && unresolvable->isBelowOriginal && !isBreadthFirst) [[unlikely]] {
        resolvedKey(*unresolvable->module);
        return false;
    }
    if (failedRequest) [[unlikely]] {
        if (!failedRequest->isRetried)
            keepErrorOfLoad(root, failedRequest->error, [&](ModuleID each) { return fileOf(each) == fileOf(failedRequest->mocked); });
        throwException(m_instance.globalObject, scope, failedRequest->error);
        return false;
    }
    return hasPendingFactory;
}

bool Modules::leadsToWhatIsImported(ModuleID imported, ModuleID importer) const
{
    if (isLinkedToReleasedInstance(importer, imported)) [[unlikely]]
        return false;
    if (seesMockOf(imported, importer)) [[likely]]
        return true;
    ModuleID file = fileOf(imported);
    return !isMocked(file) && !activeMock(file) && !m_modulesWithPendingMock.get(file.index()) && keepsOriginalAfterRemoval(file, importer);
}

BitVector Modules::modulesInLoadGraph(ModuleID root, LoadGraphMode graphMode) const
{
    BitVector reached(m_table.size());
    bool loadsRootOriginal = graphMode != LoadGraphMode::RespectMocks || mocksInGraph(root).loadsRootOriginal();
    Vector<ModuleID, 32> work { root };
    while (!work.isEmpty()) {
        ModuleID next = work.takeLast();
        if (reached.quickSet(next.index()) || (graphMode != LoadGraphMode::IgnoreMocks && isMocked(next) && !needsOriginalBeforeFactory(next) && (next != root || !loadsRootOriginal)))
            continue;
        for (const ModuleRequestData& request : m_table.requests(next)) {
            if (!request.isHoisted && leadsToWhatIsImported(moduleLoadedBy(request), next))
                work.append(moduleLoadedBy(request));
        }
    }
    return reached;
}

BitVector Modules::modulesInRequireGraph(ModuleID root) const
{
    BitVector reached(m_table.size());
    Vector<ModuleID, 32> work { root };
    while (!work.isEmpty()) {
        ModuleID next = work.takeLast();
        if (reached.quickSet(next.index()) || isMocked(next) || hasStartedLoading(next))
            continue;
        for (const ModuleRequestData& request : m_table.requests(next)) {
            if (!request.isHoisted && !request.isRequire)
                work.append(moduleLoadedBy(request));
        }
    }
    return reached;
}

std::optional<ModuleID> Modules::loadOfFetch(ModuleID fetched)
{
    ModuleID file = fileOf(fetched);
    bool isOrWillBeMocked = isMocked(fetched) || isMocked(file) || m_modulesWithPendingMock.get(fetched.index()) || m_modulesWithPendingMock.get(file.index());
    return isOrWillBeMocked ? std::nullopt : std::optional(file);
}

JSPromise* Modules::pendingFactoryForFetch(ModuleID fetched, JSValue& state)
{
    SetForScope moduleBeingFetched(m_moduleBeingFetched, loadOfFetch(fetched));
    return pendingFactoryInGraph(fetched, PendingFactoryRequester::Loader, state);
}

bool Modules::tellHostOfRequire(ModuleID required)
{
    if (!m_hasBegunTestFile) [[likely]]
        return false;
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(*m_instance.vm);
    JSValue state;
    JSPromise* factory = pendingFactoryInGraph(required, PendingFactoryRequester::Require, state);
    scope.assertNoExceptionExceptTermination();
    return factory;
}

JSPromise* Modules::pendingFactoryInGraph(ModuleID root, PendingFactoryRequester askedBy, JSValue& state)
{
    if (JSPromise* original = originalThatLoadWaitsForBelow(root)) [[unlikely]]
        return original;
    if (!host().nextPendingFactory)
        return nullptr;
    std::optional<BitVector> reached;
    JSPromise* factory = host().nextPendingFactory(m_instance.globalObject, [&](ModuleID module) {
        if (!reached)
            reached = askedBy == PendingFactoryRequester::Require ? modulesInRequireGraph(root) : modulesInLoadGraph(root);
        return reached->quickGet(module.index());
    }, askedBy, state);
    if (factory && askedBy == PendingFactoryRequester::Loader && !m_didFinishTests) [[unlikely]] {
        m_factoryBlockedFetches.removeAllMatching([](const auto& held) { return held.second->status() != JSPromise::Status::Pending; });
        m_factoryBlockedFetches.append({ root, Strong<JSPromise>(*m_instance.vm, factory) });
    }
    return factory;
}

void evaluateCommonJSModuleBeforeMock(JSGlobalObject* realm, ModuleID module)
{
    Modules* modules = modulesOf(realm);
    if (!modules)
        return;
    MockDoor door(modules, module, "evaluateCommonJSModuleBeforeMock"_s);
    modules->evaluateCommonJSModuleBeforeMock(module);
}

AbstractModuleRecord* originalModuleRecord(JSGlobalObject* realm, ModuleID module)
{
    Modules* modules = modulesOf(realm);
    if (!modules || !modules->wasOriginalEvaluated(module))
        return nullptr;
    ModuleRecord* record = modules->ensureDisplacedRecord(module);
    record->setKeepsToModule();
    return record;
}

JSObject* evaluateOriginalUnderMock(JSGlobalObject* realm, ModuleID module)
{
    Modules* modules = modulesOf(realm);
    if (!modules)
        return nullptr;
    MockDoor door(modules, module, "evaluateOriginalUnderMock"_s);
    return modules->evaluateOriginalUnderMock(module);
}

bool startDetachedOriginalLoad(JSGlobalObject* realm, ModuleID module)
{
    Modules* modules = modulesOf(realm);
    return modules && modules->startDetachedOriginalLoad(module);
}

bool wasOriginalEvaluated(JSGlobalObject* realm, ModuleID module)
{
    Modules* modules = modulesOf(realm);
    return modules && modules->wasOriginalEvaluated(module);
}

bool tryStartAsyncOriginal(JSGlobalObject* realm, ModuleID module)
{
    Modules* modules = modulesOf(realm);
    MockDoor door(modules, module, "tryStartAsyncOriginal"_s);
    return modules && modules->tryStartAsyncOriginal(module);
}

void restoreOriginalForRequire(JSGlobalObject* realm, ModuleID module)
{
    if (Modules* modules = modulesOf(realm))
        modules->restoreOriginalForRequire(module);
}

bool isOriginalEvaluatedOutsideRegistry(JSGlobalObject* realm, ModuleID module)
{
    Modules* modules = modulesOf(realm);
    return modules && modules->hasInstances(module) && modules->wasOriginalEvaluatedUnderMock(module) && modules->status(module) == ModuleStatus::Evaluated;
}

bool tryEvaluateESModuleBeforeMock(JSGlobalObject* realm, ModuleID module)
{
    Modules* modules = modulesOf(realm);
    MockDoor door(modules, module, "tryEvaluateESModuleBeforeMock"_s);
    return modules && modules->tryEvaluateESModuleBeforeMock(module);
}

JSPromise* pendingEvaluation(JSGlobalObject* realm, ModuleID module, bool hasAlreadyWaited)
{
    Modules* modules = modulesOf(realm);
    return modules ? modules->pendingEvaluation(module, hasAlreadyWaited) : nullptr;
}

JSPromise* pendingEvaluationInGraph(JSGlobalObject* realm, ModuleID file)
{
    Modules* modules = modulesOf(realm);
    return modules ? modules->pendingEvaluationInGraph(file) : nullptr;
}

bool isRequestedBesideCommonJSModule(JSGlobalObject* realm, ModuleID module)
{
    Modules* modules = modulesOf(realm);
    return modules && modules->isRequestedBesideCommonJSModule(module);
}

Vector<String, 2> importersLoadedWithRunningCommonJSModule(JSGlobalObject* realm, ModuleID module)
{
    Modules* modules = modulesOf(realm);
    return modules ? modules->importersLoadedWithRunningCommonJSModule(module) : Vector<String, 2> { };
}

bool evaluateLinkedModuleBeforeMock(JSGlobalObject* realm, ModuleID module, bool displacesEarlierMock, bool displacesModule, bool keepsOriginalIntact)
{
    Modules* modules = modulesOf(realm);
    MockDoor door(modules, module, "the mock call"_s);
    if (!modules)
        return false;
    modules->tryLinkFailedLoads();
    auto scope = DECLARE_THROW_SCOPE(realm->vm());
    if (modules->isMockLingering(module) && !modules->isHeldByDetachedLoad(module))
        modules->removeLingeringMocks();
    RETURN_IF_EXCEPTION(scope, false);
    modules->removeUnusedLingeringMocks();
    RETURN_IF_EXCEPTION(scope, false);
    if (displacesModule ? !modules->hasInstances(module) : !modules->hasFailedWithoutMock(module))
        modules->forgetLoadThatFailed(module);
    modules->countMocksAnewBehindLoad(module);
    modules->noteCallOfMock(module);
    modules->noteWhetherFileHasThrownWhereMockIsMade(module, displacesEarlierMock, displacesModule);
    modules->clearLoadErrorsForMock(module);
    RELEASE_AND_RETURN(scope, modules->evaluateLinkedModuleBeforeMock(module, keepsOriginalIntact));
}

void markMockLingering(JSGlobalObject* realm, ModuleID module)
{
    Modules* modules = modulesOf(realm);
    MockDoor door(modules, module, "the mock is gone behind its factory"_s);
    if (modules && modules->activeMock(module))
        modules->markMockLingering(module);
}

bool isMockLingering(JSGlobalObject* realm, ModuleID module)
{
    Modules* modules = modulesOf(realm);
    return modules && modules->isMockLingering(module);
}

bool isRequestedByDetachedLoad(JSGlobalObject* realm, ModuleID mocked)
{
    Modules* modules = modulesOf(realm);
    return modules && modules->isRequestedByDetachedLoad(mocked);
}

void Modules::retryMockInDetachedLoads(ModuleID mocked)
{
    for (DetachedLoad& left : m_detachedLoads) {
        if (left.awaitedFactoryCalls.containsIf([&](const auto& call) { return call.first == mocked; }))
            left.modulesToRetry.set(mocked.index());
    }
}

void retryMockInDetachedLoads(JSGlobalObject* realm, ModuleID mocked)
{
    if (Modules* modules = modulesOf(realm))
        modules->retryMockInDetachedLoads(mocked);
}

uint64_t Modules::factoryCallOfResumedLoad(ModuleID mocked) const
{
    if (!m_resumingDetachedLoad)
        return 0;
    for (const DetachedLoad& left : m_detachedLoads) {
        if (left.required != *m_resumingDetachedLoad || left.wait->status() != JSPromise::Status::Pending)
            continue;
        for (auto& [awaited, call] : left.awaitedFactoryCalls) {
            if (awaited == mocked)
                return call;
        }
    }
    return 0;
}

uint64_t factoryCallOfResumedLoad(JSGlobalObject* realm, ModuleID mocked)
{
    Modules* modules = modulesOf(realm);
    return modules ? modules->factoryCallOfResumedLoad(mocked) : 0;
}

bool needsRetryInDetachedLoad(JSGlobalObject* realm, ModuleID mocked)
{
    Modules* modules = modulesOf(realm);
    return modules && modules->needsRetryInDetachedLoad(mocked);
}

bool hasDelayedImport(JSGlobalObject* realm, ModuleID module)
{
    Modules* modules = modulesOf(realm);
    return modules && modules->hasDelayedImport(module);
}

void removeUnusedLingeringMocks(JSGlobalObject* realm)
{
    if (Modules* modules = modulesOf(realm))
        modules->removeUnusedLingeringMocks();
}

void clearMockLoadErrors(JSGlobalObject* realm)
{
    if (Modules* modules = modulesOf(realm))
        modules->clearEvictableFailures();
}

void finishLoadsAwaitingLoader(JSGlobalObject* realm)
{
    if (Modules* modules = modulesOf(realm))
        modules->finishLoadsAwaitingLoader(std::nullopt);
}

void discardDetachedLoadErrors(JSGlobalObject* realm)
{
    if (Modules* modules = modulesOf(realm))
        modules->discardDetachedLoadErrors();
}

void retainFactoryLoadedImporters(JSGlobalObject* realm, ModuleID mocked)
{
    if (Modules* modules = modulesOf(realm))
        modules->retainFactoryLoadedImporters(mocked, Modules::FactoryOutcome::Settled);
}

void deferMockAfterAsyncFailure(JSGlobalObject* realm, ModuleID module)
{
    Modules* modules = modulesOf(realm);
    MockDoor door(modules, module, "the factory failed behind an await"_s);
    if (modules)
        modules->deferMockAfterAsyncFailure(module);
}

bool importsStatically(JSGlobalObject* realm, ModuleID importer, ModuleID imported)
{
    Modules* modules = modulesOf(realm);
    return modules && modules->importsStatically(importer, imported);
}

bool wasRunByPreloadHook(JSGlobalObject* realm, ModuleID file)
{
    Modules* modules = modulesOf(realm);
    return modules && modules->wasRunByPreloadHook(file);
}

bool wasLoadedByPreloadHook(JSGlobalObject* realm, ModuleID module)
{
    Modules* modules = modulesOf(realm);
    return modules && modules->wasLoadedByPreloadHook(module);
}

bool isImportedByStatement(JSGlobalObject* realm, ModuleID module)
{
    Modules* modules = modulesOf(realm);
    return modules && modules->isImportedByStatement(module);
}

void setNeedsMockReinstall(JSGlobalObject* realm, ModuleID module, bool waits)
{
    Modules* modules = modulesOf(realm);
    MockDoor door(modules, module, waits ? "the mocks of its body wait for the next load"_s : "the mocks of its body are laid again"_s);
    if (modules)
        modules->setNeedsMockReinstall(module, waits);
}

JSPromise* pendingFactoryInGraph(JSGlobalObject* realm, ModuleID module, JSValue& state)
{
    Modules* modules = modulesOf(realm);
    return modules ? modules->pendingFactoryForFetch(module, state) : nullptr;
}

void noteImporterOfFetch(JSGlobalObject* realm, ModuleID module, ModuleID importer)
{
    if (Modules* modules = modulesOf(realm))
        modules->noteImporterOfFetch(module, importer);
}

void willFetchAfterTick(JSGlobalObject* realm, ModuleID module)
{
    if (Modules* modules = modulesOf(realm))
        modules->willFetchAfterTick(module);
}

void didResumeFetchAfterFactory(JSGlobalObject* realm)
{
    if (Modules* modules = modulesOf(realm))
        modules->didResumeAfterFactories();
}

bool didMockFailForImportStatement(JSGlobalObject* realm, ModuleID module)
{
    Modules* modules = modulesOf(realm);
    return modules && modules->didMockFailForImportStatement(module);
}

} } // namespace JSC::AOT

#endif // ENABLE(AOT)
