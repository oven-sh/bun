/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#pragma once

#if ENABLE(AOT)

#include "AOTRecordTypes.h"
#include "AOTVector.h"
#include "CyclicModuleRecord.h"
#include "VM.h"
#include <wtf/BitVector.h>
#include <wtf/HashSet.h>
#include <wtf/OrderedHashSet.h>

namespace JSC {

class JSModuleRecord;
class ModuleGraphLoadingState;
class ModuleLoadingContext;

namespace AOT {

class Modules;
struct Instance;

using ModuleEvaluationStack = WTF::Vector<AbstractModuleRecord*, 8>;
using ModuleLinkingStack = WTF::Vector<CyclicModuleRecord*, 8>;
using StarExportTargets = WTF::Vector<AbstractModuleRecord*, 8>;
using VisitedModuleRecords = HashSet<AbstractModuleRecord*>;

// Around each link that has a stack of its own: the modules that wait on the stack of a link around it are not this link's.
class LinkScope {
    WTF_MAKE_NONCOPYABLE(LinkScope);
    WTF_FORBID_HEAP_ALLOCATION;
public:
    explicit LinkScope(JSGlobalObject*);
    ~LinkScope();

private:
    Modules* m_modules;
    unsigned m_count { 0 };
    unsigned m_lowestIndex { 0 };
    bool m_wasLinking { false };
    bool m_wasListed { false };
};

// Whether the member of an object that a built-in module exports is as that module has made it: a value, or a getter of its own.
bool isReadByBuiltinCodeAlone(JSGlobalObject*, JSObject* source, PropertyName);

class ModuleRecord final : public CyclicModuleRecord {
public:
    using Base = CyclicModuleRecord;

    static constexpr unsigned StructureFlags = Base::StructureFlags | StructureIsImmortal;
    static constexpr DestructionMode needsDestruction = NeedsDestruction;
    static void destroy(JSCell*);

    template<typename CellType, SubspaceAccess mode>
    static GCClient::IsoSubspace* subspaceFor(VM& vm)
    {
        return vm.aotModuleRecordSpace<mode>();
    }

    static Structure* createStructure(VM&, JSGlobalObject*, JSValue prototype);
    static ModuleRecord* create(Instance&, Structure*, JSModuleLoader*, const Identifier& moduleKey, ModuleID);

    DECLARE_EXPORT_INFO;
    DECLARE_VISIT_CHILDREN;

    ModuleID module() const { return m_module; }
    bool isMocked() const;
    JSGlobalObject* instanceRealm() const;
    bool isOf(const Instance& instance) const { return &m_instance == &instance; }

    bool isOnStack(const ModuleEvaluationStack& stack) const { return m_evaluationStack == &stack; }
    void setEvaluationStack(const ModuleEvaluationStack* stack) { m_evaluationStack = stack; }

    bool ownsStatus() const { return m_ownsStatus; }
    void setOwnsStatus() { m_ownsStatus = true; }
    void clearOwnsStatus() { m_ownsStatus = false; }

    bool isRetained() const { return m_isRetained || m_isHeldByLoader; }
    void retain() { m_isRetained = true; }
    using AbstractModuleRecord::forgetCachedResolutions;
    void forgetRequests()
    {
        AbstractModuleRecord::forgetRequests();
        m_compiledRequests.clear();
        m_nextCompiledRequest = 0;
        m_nextKeyOfCompiledRequest = 0;
    }
    void setIsHeldByLoader(bool isHeldByLoader) { m_isHeldByLoader = isHeldByLoader; }

    unsigned innerModuleEvaluation(JSGlobalObject*, ModuleEvaluationStack&, unsigned index, int64_t referrerAsyncOrder, JSPromise* dynamicImportPromise);
    void recordTerminationAfterEvaluation(VM&, Exception*);
    void setEvaluationError(VM&, JSValue);
    void didChangeStatus();
    void finishLinkingWithCycle(Status);
    void generateDeferredSyntheticModules(JSGlobalObject*, LinkPreparation&);
    void readDeferredExportsOfImports(const LinkPreparation&);
    static bool linksWithOtherModules(JSGlobalObject*, AbstractModuleRecord* root);
    bool linksWithOtherModules() const;
    static bool finishLoadIfAllModulesAreThere(JSGlobalObject*, AbstractModuleRecord* root);
    static void listImporters(JSGlobalObject*, AbstractModuleRecord* root, LinkPreparation&);
    static void readDeferredExportsOfImporter(JSGlobalObject*, uint32_t module);
    static void willLinkListedModules(JSGlobalObject*);
#if ASSERT_ENABLED
    static bool isLinkListed(JSGlobalObject*);
#endif
    static bool isDeferredExportReadByProgram(JSGlobalObject*, const Resolution&);
    static bool isReadingDeferredExport(const Resolution&);
    static LazyExportState stateOfDeferredExport(AbstractModuleRecord*, const Identifier& name);
    void willLoadRequests(ModuleGraphLoadingState&);
    void countLoaderStep();
    void setMomentFetched(uint32_t moment) { m_momentFetched = moment; }
    void setMayMeetNewMocks() { m_mayMeetNewMocks = true; }
    void didResumeLoadReentrantly(ModuleGraphLoadingState& load) { m_reentrantlyResumedLoad = &load; }
    bool takeReentrantlyResumedLoad(ModuleGraphLoadingState& load)
    {
        if (m_reentrantlyResumedLoad != &load)
            return false;
        m_reentrantlyResumedLoad = nullptr;
        return true;
    }
    void setWasReleasedDuringFetch(bool isFetchedByOwnFactory)
    {
        m_wasReleasedDuringFetch = true;
        m_isFetchedByOwnFactory = isFetchedByOwnFactory;
    }
    JSPromise* sourceAfterRelease(JSGlobalObject*);
    AbstractModuleRecord* recordToLoad(JSGlobalObject*);
    void didLoad();
    static void didFailToLoad(JSGlobalObject*, const ModuleGraphLoadingState&);
    void didReplaceRecordInRegistry();
    bool isFileYetToBeEvaluated();
    void setIsMadeAndNotStored(bool);
    bool takeIsMadeAndNotStored();
    void setThrewInUnsettledMakeStep(bool threw) { m_threwInUnsettledMakeStep = threw; }
    bool threwInUnsettledMakeStep() const { return m_threwInUnsettledMakeStep; }
    bool isFailedFile();
    static void didRejectMakeStep(JSGlobalObject*, const Identifier& key);
    static std::optional<ModuleID> findEvaluatingCommonJSModule(JSGlobalObject*, const Identifier& key);
    static bool isModuleBeingTransferred(JSGlobalObject*, const Identifier& key);
    static bool tryDeferLinkStep(JSGlobalObject*, const VM::SynchronousModuleTask&);
    static bool wasRequestedByEnclosingLoad(JSGlobalObject*, const Identifier& key);
    static bool isBlockedOnModuleTransfer(JSGlobalObject*, const Identifier& key, ModuleRecord* importer, bool& shouldRequeueStep);
    static JSPromise* deferRequest(JSGlobalObject*, ModuleID file, ModuleLoadingContext*, bool useImportMap);
    static void didRequestModule(JSGlobalObject*, const Identifier& key, JSCell* payload);
    static void didSettleLoad(JSGlobalObject*, const ModuleGraphLoadingState&);
    static void didLoadRequest(JSGlobalObject*, ModuleGraphLoadingState&, AbstractModuleRecord*);
    static ModuleGraphLoadingState* stateOfFailedLoad(JSGlobalObject*, ModuleGraphLoadingState&);
    static void giveCells(JSGlobalObject*, const Identifier& key);
    static void didFailToMakeModule(JSGlobalObject*, const Identifier& key);
    static void didDiscardModuleError(JSGlobalObject*, const Identifier& key);
    void willBeLoadedByImport();
    bool takeMainModuleLoadStep();
    bool hasWalkedRequests();
    bool isLoadedByLoader();
    bool importsEvaluatingCommonJSModule();
    bool takeMainPromiseSplit();
    bool takeSplitMainPromise();
    JSPromise* evaluateMainModule(JSPromise* evaluation);
    static void didEvaluateModulesInJob(JSGlobalObject*);
    static Vector<CyclicModuleRecord*> recordsOfProgram(JSGlobalObject*);
    static void didFailModulesInJob(JSGlobalObject*);
    static void didFailLink(JSGlobalObject*);
    void setExtraLoadSteps(uint32_t steps) { m_extraLoadSteps = steps; }
    bool takeExtraLoadStep() { return m_extraLoadSteps && m_extraLoadSteps--; }
    bool tryDeferForEarlierImports(JSCell* payload, bool isDeferred);
    void adoptStatusIfNeeded();
    bool isEvaluatingCommonJSModule();
    bool keepsToModule() const { return m_keepsToModule; }
    bool takesNamesFromModuleItself();
    void setKeepsToModule(bool keepsToModule = true) { m_keepsToModule = keepsToModule; }
    void bindModuleInstance(VM& vm, JSCell* instance) { m_moduleInstance.set(vm, this, instance); }
    bool belongsToReleasedInstance() const { return !!m_moduleInstance; }
    bool isOfReleasedFile() const;
    JSCell* moduleInstance() const { return m_moduleInstance.get(); }
    void setRunsWhenLoaded() { m_runsWhenLoaded = true; }
    bool runsWhenLoaded() const { return m_runsWhenLoaded; }
    void setRunsInItsTurn() { m_runsInItsTurn = true; }
    bool takeRunsInItsTurn() { return std::exchange(m_runsInItsTurn, false); }
    bool markStepQueued(uint32_t synchronousLoad) { return std::exchange(m_synchronousLoadWithQueuedStep, synchronousLoad) != synchronousLoad; }
    bool isRequestedByWalkedModule() const { return m_isRequestedByWalkedModule; }
    void setIsRequestedByWalkedModule() { m_isRequestedByWalkedModule = true; }
    void setHasUnresolvableRequest() { m_hasUnresolvableRequest = true; }
    bool hasUnresolvableRequest() const { return m_hasUnresolvableRequest; }
    uint8_t willLoadImportedModule(const Identifier& key);
    static BitVector willRefetchFromHost(JSGlobalObject*);
    static void didRefetchFromHost(JSGlobalObject*, const BitVector& savedHostRequests);
    void didLoadImportedModule(uint8_t flagsBefore);
    static uint8_t willLoadForUncompiledReferrer(JSGlobalObject*);
    static void didLoadForUncompiledReferrer(JSGlobalObject*, uint8_t flagsBefore);
    static void checkAccessFromUncompiledReferrer(JSGlobalObject*, const Identifier& key, const Identifier& requesterKey);
    static void checkAccessOnRegistryHit(JSGlobalObject*, const Identifier& key, const String& requesterPath);
    bool takeKeyOfCompiledRequest(const Identifier& key);
    AbstractModuleRecord* nextRequestedRecord(JSGlobalObject*, const Identifier& key);
    AbstractModuleRecord* findRequestedRecord(const Identifier& key);
    bool tryDeferFetchFulfillment(JSPromise* fetched, AbstractModuleRecord* requested);
    void didRequestCompiledModule(const Identifier& key, ModuleID module) { m_compiledRequests.append({ key.impl(), module }); }
    unsigned innerModuleLinking(JSGlobalObject*, ModuleLinkingStack&, unsigned index, RefPtr<ScriptFetcher>);
    void execute(JSGlobalObject*, JSPromise* capability = nullptr);
    void executeAsync(JSGlobalObject*);

    struct Statement {
        AbstractModuleRecord* target { nullptr };
        Identifier importName;
        ModuleRecord* reexporter { nullptr };
        bool isStarExportEntry { false };
        bool claimsWhatStarsFind { false };
    };
    Resolution resolveOwnExport(JSGlobalObject*, const Identifier& exportName, StarExportTargets&, ModuleRecord* reexporter, Statement&);
    Resolution claimAsOwn(const Identifier& exportName);
    struct Asker {
        ModuleRecord* record;
        UniquedStringImpl* name;
    };
    bool originalShows(JSGlobalObject*, const Identifier& exportName, std::span<const Asker>);
    bool originalShows(JSGlobalObject*, const Identifier& exportName, std::span<ModuleRecord* const> askersOfSameName);
    bool isNamedByEndedMockInFrontOfItsStar(JSGlobalObject*, const Identifier& exportName, unsigned index);
    bool resolvesPerReexporter() const;
    bool hasRemovedMockInUse() const;
    bool hasAnyActiveMock() const;
    bool mayOutlive(AbstractModuleRecord*) const;
    const Resolution* storedResolution(UniquedStringImpl* exportName);
    void storeResolution(UniquedStringImpl* exportName, const Resolution&);
    bool isReplacedByMock() const;
    bool wasPatchedBeforeImport() const;
    void collectExportedNames(JSGlobalObject*, WTF::Vector<Identifier>&, StarExportTargets&);
    JSValue readExport(JSGlobalObject*, const Identifier& exportName, std::optional<unsigned> exportIndex);
    JSValue readExportIfInitialized(const Identifier& exportName, JSValue ifDeferred);
    JSValue readDeferredExport(const Identifier& exportName);
    static void readDeferredExportForBinding(JSGlobalObject*, const Resolution&);
    JSObject* moduleNamespaceObject(JSGlobalObject*, ModulePhase);
    static bool isSameBinding(const Resolution&, const Resolution&);
    static bool throwIfExportWasOmitted(JSGlobalObject*, AbstractModuleRecord* importer, AbstractModuleRecord* exporter, const Identifier& name);

    void gatherAsynchronousTransitiveDependencies(OrderedHashSet<AbstractModuleRecord*>& result, VisitedModuleRecords& seen);
    bool readyForSyncExecution(VisitedModuleRecords& seen);

private:
    ModuleRecord(Instance&, Structure*, JSModuleLoader*, const Identifier& moduleKey, ModuleID);
    Modules& modules() const;
    void appendDynamicStarTargets(StarExportTargets&);
    void appendDynamicStarTargets(const Identifier& exportName, StarExportTargets&);
    bool appendStarsThatMayProvide(const Identifier& exportName, unsigned index, StarExportTargets&);
    AbstractModuleRecord* recordBehindStar(ModuleID);

    Instance& m_instance;
    ModuleID m_module;
    const ModuleEvaluationStack* m_evaluationStack { nullptr };
    Vector<UniquedStringImpl*, 2> m_resolveSet;
    Vector<std::pair<UniquedStringImpl*, ModuleID>, 2> m_compiledRequests;
    unsigned m_nextCompiledRequest { 0 };
    unsigned m_nextKeyOfCompiledRequest { 0 };
    ModuleGraphLoadingState* m_reentrantlyResumedLoad { nullptr };
    uint32_t m_extraLoadSteps { 0 };
    std::optional<uint32_t> m_momentFetched;
    bool m_wasReleasedDuringFetch { false };
    bool m_isFetchedByOwnFactory { false };
    bool m_mayMeetNewMocks { false };
    bool m_ownsStatus { false };
    bool m_isRetained { false };
    bool m_isHeldByLoader { false };
    bool m_runsWhenLoaded { false };
    bool m_runsInItsTurn { false };
    uint32_t m_synchronousLoadWithQueuedStep { std::numeric_limits<uint32_t>::max() };
    bool m_isRequestedByWalkedModule { false };
    bool m_hasUnresolvableRequest { false };
    bool m_keepsToModule { false };
    bool m_isMadeAndNotStored { false };
    bool m_threwInUnsettledMakeStep { false };
    WriteBarrier<JSCell> m_moduleInstance;
};

template<typename T>
ALWAYS_INLINE ModuleRecord* compiledModule(const VM& vm, T module)
{
    return vm.hasCompiledCode() ? dynamicDowncast<ModuleRecord>(module) : nullptr;
}

void tryBindOriginal(JSGlobalObject*, JSModuleRecord*);
void noteOriginalsRequestedBySource(JSGlobalObject*, JSModuleRecord* importer);
void linkOriginal(JSGlobalObject*, JSModuleRecord*);
JSValue evaluateOriginal(JSGlobalObject*, JSModuleRecord*);
void evaluateOriginalAsync(JSGlobalObject*, JSModuleRecord*);
void didFailOriginal(JSGlobalObject*, JSModuleRecord*);

} } // namespace JSC::AOT

#endif // ENABLE(AOT)
