/*
 * Copyright (C) 2015-2022, 2026 Apple Inc. All rights reserved.
 * Copyright (C) 2016 Yusuke Suzuki <utatane.tea@gmail.com>.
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

#include "AbstractModuleRecord.h"
#include "ErrorType.h"
#include "JSObject.h"
#include "ModuleGraphLoadingState.h"
#include "ModuleLoaderPayload.h"
#include "ModuleMap.h"
#include "Weak.h"
#include <wtf/BitVector.h>
#include <wtf/OptionSet.h>

namespace JSC {

class ErrorInstance;
class JSPromise;
class JSModuleNamespaceObject;
class JSModuleRecord;
class JSSourceCode;
class ModuleRegistryEntry;
class SourceOrigin;

enum class ModuleLoadFlag : uint8_t {
    Evaluate = 1 << 0,
    Dynamic = 1 << 1,
    UseImportMap = 1 << 2,
};

enum class ModuleVisit : uint8_t;

class JSModuleLoader final : public JSCell {
public:
    using Base = JSCell;
    static constexpr unsigned StructureFlags = Base::StructureFlags | StructureIsImmortal;

    static constexpr DestructionMode needsDestruction = NeedsDestruction;
    static void destroy(JSCell*);

    template<typename CellType, SubspaceAccess mode>
    static GCClient::IsoSubspace* subspaceFor(VM& vm)
    {
        return vm.moduleLoaderSpace<mode>();
    }

    enum Status {
        Fetch = 1,
        Instantiate,
        Satisfy,
        Link,
        Ready,
    };

    // moduleScope: the scope the environments of this loader's modules are created
    // in; the global lexical environment, or lexical environments ending in it.
    static JSModuleLoader* create(JSGlobalObject* globalObject, VM& vm, Structure* structure, JSScope* moduleScope)
    {
        JSModuleLoader* object = new (NotNull, allocateCell<JSModuleLoader>(vm)) JSModuleLoader(vm, structure, moduleScope);
        object->finishCreation(globalObject, vm);
        return object;
    }

    JS_EXPORT_PRIVATE static JSModuleLoader* create(JSGlobalObject*, VM&, JSScope* moduleScope);

    JSScope* moduleScope() const { return m_moduleScope.get(); }
#if USE(BUN_JSC_ADDITIONS)
    // Whether an import of any module can end at a lazy export, or only one of the module that has it.
    bool hasReexportedLazyExports() const { return m_hasReexportedLazyExports; }
    void setHasReexportedLazyExports() { m_hasReexportedLazyExports = true; }
    // Whether a lazy export that a module imports still has no value.
    bool someModuleLacksLazyExport() { return !m_missingLazyExports.isEmpty() && findMissingLazyExport(); }
    void didLinkWithoutLazyExport(AbstractModuleRecord* importer, AbstractModuleRecord* exporter, const Identifier& name);
    AbstractModuleRecord::LinkPreparation* innermostLinkPreparation() const { return m_innermostLinkPreparation; }
    void setInnermostLinkPreparation(AbstractModuleRecord::LinkPreparation* preparation) { m_innermostLinkPreparation = preparation; }
#endif

#if USE(BUN_JSC_ADDITIONS)
    // The async context (JSGlobalObject::m_asyncContextData field 0) the top-level code of
    // this loader's modules runs in, its top-level await continuations included. Empty
    // (the default): whatever is current when a module is executed.
    JSValue asyncContext() const { return m_asyncContext.get(); }
    void setAsyncContext(VM& vm, JSValue asyncContext) { m_asyncContext.set(vm, this, asyncContext); }
#endif

    DECLARE_INFO;

    inline static Structure* createStructure(VM&, JSGlobalObject*, JSValue);

    // APIs to control the module loader.
    void provideFetch(JSGlobalObject*, const Identifier& key, ScriptFetchParameters::Type, SourceCode&&);
    void provideFetch(JSGlobalObject*, const Identifier& key, ScriptFetchParameters::Type, JSValue);
    JSPromise* loadModule(JSGlobalObject*, const Identifier& moduleName, RefPtr<ScriptFetchParameters>, RefPtr<ScriptFetcher>, OptionSet<ModuleLoadFlag>, int64_t referrerAsyncOrder = -1, const String& referrer = { }, AbstractModuleRecord* providedRecord = nullptr, ModulePhase = ModulePhase::Evaluation);
    JSPromise* linkAndEvaluateModule(JSGlobalObject*, const Identifier& moduleKey, RefPtr<ScriptFetchParameters>, RefPtr<ScriptFetcher>);
    JSPromise* requestImportModule(JSGlobalObject*, const Identifier& moduleName, const Identifier& referrer, RefPtr<ScriptFetchParameters>, RefPtr<ScriptFetcher>, ModulePhase = ModulePhase::Evaluation, int64_t referrerAsyncOrder = -1);
    JS_EXPORT_PRIVATE JSPromise* requestImportModuleForKey(JSGlobalObject*, const Identifier& resolvedKey, const Identifier& referrer, RefPtr<ScriptFetchParameters>, RefPtr<ScriptFetcher>, ModulePhase = ModulePhase::Evaluation, int64_t referrerAsyncOrder = -1, AbstractModuleRecord* providedRecord = nullptr, JSPromise* resultPromise = nullptr);
#if USE(BUN_JSC_ADDITIONS)
    JS_EXPORT_PRIVATE int64_t asyncEvaluationOrderForKey(const Identifier& key);
#endif

    // Platform dependent hooked APIs.
    JSPromise* importModule(JSGlobalObject*, JSString* moduleName, JSValue parameters, const SourceOrigin& referrer, ModulePhase = ModulePhase::Evaluation);
    static std::expected<RefPtr<ScriptFetchParameters>, JSPromise*> fetchParametersFromImportOptions(JSGlobalObject*, JSValue options);
    Identifier resolve(JSGlobalObject*, JSValue name, JSValue referrer, RefPtr<ScriptFetcher>, bool useImportMap);
    Identifier resolve(JSGlobalObject*, const Identifier& name, const Identifier& referrer, RefPtr<ScriptFetcher>, bool useImportMap);
    JSPromise* fetch(JSGlobalObject*, JSValue key, const String& referrer, RefPtr<ScriptFetchParameters>, RefPtr<ScriptFetcher>);
    JSObject* createImportMetaProperties(JSGlobalObject*, JSValue key, JSModuleRecord*, RefPtr<ScriptFetcher>);

    // Additional platform dependent hooked APIs.
    JSValue evaluate(JSGlobalObject*, JSValue key, JSValue moduleRecord, RefPtr<ScriptFetcher>, JSValue sentValue, JSValue resumeMode);
    JSValue evaluateNonVirtual(JSGlobalObject*, JSValue key, JSValue moduleRecord, RefPtr<ScriptFetcher>, JSValue sentValue, JSValue resumeMode);

    // Utility functions.
    JSModuleNamespaceObject* getModuleNamespaceObject(JSGlobalObject*, JSValue moduleRecord);
    JSArray* dependencyKeysIfEvaluated(JSGlobalObject*, const String& key);

    DECLARE_VISIT_CHILDREN;

    static AbstractModuleRecord* getImportedModule(AbstractModuleRecord* referrer, const AbstractModuleRecord::ModuleRequest&);

    // Options correspond to Script Records, Cyclic Module Records and Realm Records, in that order.
    struct ModuleReferrer : Variant<ProgramExecutable*, CyclicModuleRecord*, JSGlobalObject*> {
        using Variant<ProgramExecutable*, CyclicModuleRecord*, JSGlobalObject*>::Variant;
        ProgramExecutable* getScript() const;
        CyclicModuleRecord* getModule() const;
        JSGlobalObject* getRealm() const;
        bool isScript() const;
        bool isModule() const;
        bool isRealm() const;
        JSValue toJSValue() const;
    };

    struct ModuleFailure {
        enum class Kind {
            Unknown,
            Instantiation,
            Evaluation,
        };

        ModuleFailure() = default;
        ModuleFailure(AbstractModuleRecord*, ScriptFetchParameters::Type, Kind);
        ModuleFailure(Identifier, ScriptFetchParameters::Type, Kind);

        bool isEvaluationError(const Identifier& expectedSpecifier, ScriptFetchParameters::Type expectedType) const;

        operator bool() const;

        AbstractModuleRecord* m_source { nullptr };
        Identifier m_key;
        ScriptFetchParameters::Type m_type { ScriptFetchParameters::Type::None };
        Kind m_kind { Kind::Unknown };
    };

    using ModuleRequest = AbstractModuleRecord::ModuleRequest;
    using ModuleCompletion = Variant<AbstractModuleRecord*, Exception*>;

    void innerModuleLoading(JSGlobalObject*, ModuleGraphLoadingState*, AbstractModuleRecord*);
    ModuleVisit visitModule(JSGlobalObject*, ModuleGraphLoadingState*, AbstractModuleRecord*);
    // payload is opaque to callers and is either a ModuleGraphLoadingState* (graph load) or a ModuleLoaderPayload* (top-level dynamic import).
    void finishLoadingImportedModule(JSGlobalObject*, const ModuleReferrer&, const ModuleRequest&, JSCell* payload, ModuleCompletion result, RefPtr<ScriptFetcher>);

    JSPromise* hostLoadImportedModule(JSGlobalObject*, const ModuleReferrer&, const ModuleRequest&, JSCell* payload, RefPtr<ScriptFetcher>, bool useImportMap, JSPromise* deferredPromise = nullptr);
    JSPromise* loadModule(JSGlobalObject*, const ModuleReferrer&, const ModuleRequest&, JSCell* payload, RefPtr<ScriptFetcher>, OptionSet<ModuleLoadFlag>);
    void continueModuleLoading(JSGlobalObject*, ModuleGraphLoadingState*, ModulePhase, ModuleCompletion result);
    void continueDynamicImport(JSGlobalObject*, ModuleLoaderPayload*, ModulePhase, ModuleCompletion, RefPtr<ScriptFetcher>);
    JSPromise* loadRequestedModules(JSGlobalObject*, AbstractModuleRecord*, RefPtr<ScriptFetcher>, ModuleGraphLoadingState* parentState = nullptr);

    // If moduleData is a JSSourceCode, then it's a JavaScript/WebAssembly/JSON/text source code,
    // and JSC is responsible for turning it into a usable module. Otherwise, the host has already
    // turned it into a module, and JSC should take that as the module's default export value.
    // An AbstractModuleRecord is the module itself.
    JSPromise* makeModule(JSGlobalObject*, const Identifier& moduleKey, JSValue moduleData);
#if USE(BUN_JSC_ADDITIONS)
    // Called before makeModule(). If only source phase imports ask for the module and the host has no module source for
    // it, the load fails with the error of the host as a fetch fails, and no record is made. Returns true if it failed.
    bool failLoadWithoutModuleSource(JSGlobalObject*, ModuleRegistryEntry*, JSValue moduleData, JSPromise* modulePromise);
    void fetchSynchronously(JSGlobalObject*, JSPromise* fetchPromise, const Identifier& key, const String& referrer, RefPtr<ScriptFetchParameters>&&, RefPtr<ScriptFetcher>&&);
#endif

    static ErrorInstance* duplicateTypeError(JSGlobalObject*, ErrorInstance*);
    static ErrorInstance* duplicateError(JSGlobalObject*, ErrorInstance*);
    static ErrorInstance* maybeDuplicateFetchError(JSGlobalObject*, ErrorInstance*);
    static ModuleFailure getErrorInfo(JSGlobalObject*, ErrorInstance*);
    static bool isFetchError(JSGlobalObject*, ErrorInstance*);
    static bool attachErrorInfo(JSGlobalObject*, Exception*, AbstractModuleRecord* source, const Identifier& key, ScriptFetchParameters::Type, ModuleFailure::Kind);
    static bool attachErrorInfo(JSGlobalObject*, ThrowScope&, AbstractModuleRecord* source, const Identifier& key, ScriptFetchParameters::Type, ModuleFailure::Kind);
    static void attachErrorInfo(JSGlobalObject*, ErrorInstance*, AbstractModuleRecord* source, const Identifier& key, ScriptFetchParameters::Type, ModuleFailure::Kind);

    ModuleRegistryEntry* ensureRegistered(JSGlobalObject*, const Identifier& key, ScriptFetchParameters::Type);

#if USE(BUN_JSC_ADDITIONS)
    ModuleRegistryEntry* registryEntry(const Identifier& key)
    {
        // Bun's old JS loader keyed the registry by specifier alone. Almost
        // every entry uses the JavaScript type, so try that O(1) bucket first
        // before falling back to a full scan for json/HostDefined variants.
        auto* impl = key.impl();
        if (auto entry = m_moduleMap.get({ impl, ScriptFetchParameters::Type::JavaScript }))
            return entry.get();
#if ENABLE(AOT)
        if (m_realmWithLoadsWithoutCells) [[unlikely]] {
            if (auto* entry = addEntryIfLoadedWithoutCells(key))
                return entry;
        }
#endif
        if (!m_nonJavaScriptEntryCount) [[likely]]
            return nullptr; // a miss is common (require(esm), "is it registered yet?")
        using Type = ScriptFetchParameters::Type;
        static_assert(static_cast<unsigned>(Type::CSS) == 6, "every Type but JavaScript is listed below");
        for (Type type : { Type::HostDefined, Type::JSON, Type::Text, Type::WebAssembly, Type::CSS, Type::None }) {
            if (auto entry = m_moduleMap.get({ impl, type }))
                return entry.get();
        }
        return nullptr;
    }
    const ModuleMap<WriteBarrier<ModuleRegistryEntry>>& moduleMap() const { return m_moduleMap; }
    bool removeEntry(const Identifier& key)
    {
        // Bun's registry is conceptually flat (one entry per specifier), so
        // delete every (specifier, type) variant — text/json/HostDefined etc.
        auto* impl = key.impl();
        Locker locker { cellLock() }; // visitChildren iterates these
        forgetPrelinkedRecordsWithKey(impl);
        // Keyed by the specifier that was asked for, which resolve() may have turned into another key.
        m_loadedModules.removeIf([&](auto& entry) { return entry.key.first == impl || entry.value.m_module->moduleKey().impl() == impl; });
        m_resolutionFailures.removeIf([&](auto& entry) { return entry.key.first == impl || entry.key.second == impl; });
        return m_moduleMap.removeIf([&](auto& entry) {
            if (entry.key.first != impl)
                return false;
            didRemoveModuleMapEntry(entry.key.second);
            return true;
        });
    }
    void clearAll()
    {
        Locker locker { cellLock() };
        forgetPrelinkedRecordsWithKey(nullptr);
        m_loadedModules.clear();
        m_moduleMap.clear();
        m_nonJavaScriptEntryCount = 0;
        m_resolutionFailures.clear();
    }
    JS_EXPORT_PRIVATE JSPromise* loadModuleSync(JSGlobalObject*, const Identifier& moduleName, RefPtr<ScriptFetchParameters>&&, RefPtr<ScriptFetcher>&&);
#if ENABLE(AOT)
    bool isMakingModuleInline(const Identifier& key) const { return m_moduleBeingMadeInline && m_moduleBeingMadeInline == key.impl(); }
    bool hasResolutionFailure(const ResolutionMapKey& key) const { return m_resolutionFailures.contains(key); }
    void setRealmWithLoadsWithoutCells(JSGlobalObject* realm) { m_realmWithLoadsWithoutCells = realm; }
    JS_EXPORT_PRIVATE ModuleRegistryEntry* addEntryIfLoadedWithoutCells(const Identifier& key);
#endif
    JS_EXPORT_PRIVATE static void drainSynchronousModuleQueue(JSGlobalObject*);

    // Options::usePrelinkedModuleInfo(): the embedder's pre-resolved graph for this realm and the record it registered
    // for each of its modules (null until that module is fetched). Prelinked records resolve their pre-resolved
    // import bindings' module indices through this table.
    PrelinkedModuleGraph* prelinkedModuleGraph() const { return m_prelinkedGraph.get(); }
    JS_EXPORT_PRIVATE void setPrelinkedModuleGraph(Ref<PrelinkedModuleGraph>&&);
    AbstractModuleRecord* prelinkedRecord(uint32_t moduleIndex) const
    {
        return moduleIndex < m_prelinkedRecords.size() ? m_prelinkedRecords[moduleIndex].get() : nullptr;
    }
    JS_EXPORT_PRIVATE void setPrelinkedRecord(VM&, uint32_t moduleIndex, AbstractModuleRecord*);
    // A second record now exists for that module's key: clear the slot and resolve bindings into it by name from now on.
    JS_EXPORT_PRIVATE void forgetPrelinkedRecord(uint32_t moduleIndex);
    void didCreatePrelinkedRecord(AbstractModuleRecord*);
    void pinPrelinkedEdges(uint32_t moduleIndex);
    // prelinkedRecord(), or null once that module's registry entry has ever been deleted: from then on the index may name
    // a record other than the one an importer's own (retained) graph edges lead to, so bindings into it resolve by name.
    AbstractModuleRecord* prelinkedRecordForResolution(uint32_t moduleIndex) const
    {
        if (moduleIndex < m_prelinkedRecordRemoved.size() && m_prelinkedRecordRemoved.quickGet(moduleIndex)) [[unlikely]]
            return nullptr;
        return prelinkedRecord(moduleIndex);
    }
#endif

    // https://html.spec.whatwg.org/multipage/webappapis.html#fetch-a-single-module-script step 13.1.2.
    void removeFailedFetchEntry(ModuleRegistryEntry*);
#if ENABLE(AOT)
    void removeEntriesForRecord(AbstractModuleRecord*);
#endif

    ModuleRegistryEntry* getRegisteredMayBeNull(const Identifier& key, ScriptFetchParameters::Type);

    void addResolutionFailure(VM&, const ResolutionMapKey&, JSValue error);

private:
    JSModuleLoader(VM&, Structure*, JSScope* moduleScope);
    void finishCreation(JSGlobalObject*, VM&);

#if USE(BUN_JSC_ADDITIONS)
    void forgetPrelinkedRecordsWithKey(UniquedStringImpl* keyOrNullForAll);
    void pinPrelinkedEdgesOf(AbstractModuleRecord* importer, uint32_t onlyTarget);

    RefPtr<PrelinkedModuleGraph> m_prelinkedGraph;
    Vector<WriteBarrier<AbstractModuleRecord>> m_prelinkedRecords; // visited under cellLock()
    Vector<Weak<AbstractModuleRecord>> m_prelinkedImporters;
    BitVector m_prelinkedRecordRemoved; // empty until the first removal
    unsigned m_nonJavaScriptEntryCount { 0 }; // m_moduleMap entries whose type is not JavaScript, for registryEntry()'s by-specifier fallback
#endif
    void didAddModuleMapEntry(ScriptFetchParameters::Type type)
    {
#if USE(BUN_JSC_ADDITIONS)
        m_nonJavaScriptEntryCount += type != ScriptFetchParameters::Type::JavaScript;
#else
        UNUSED_PARAM(type);
#endif
    }
    void didRemoveModuleMapEntry(ScriptFetchParameters::Type type)
    {
#if USE(BUN_JSC_ADDITIONS)
        ASSERT(type == ScriptFetchParameters::Type::JavaScript || m_nonJavaScriptEntryCount);
        m_nonJavaScriptEntryCount -= type != ScriptFetchParameters::Type::JavaScript;
#else
        UNUSED_PARAM(type);
#endif
    }

    // Corresponds to RealmRecord.[[LoadedModules]].
    ModuleMap<AbstractModuleRecord::LoadedModuleRequest> m_loadedModules;
#if USE(BUN_JSC_ADDITIONS)
    UniquedStringImpl* m_rootBeingReloaded { nullptr };
    unsigned m_modulesBeingMade { 0 };
    bool m_hasReexportedLazyExports { false };
    struct MissingLazyExport {
        Weak<AbstractModuleRecord> exporter;
        Identifier name;
        Vector<Weak<AbstractModuleRecord>, 1> importers;
    };
    bool findMissingLazyExport();
    Vector<MissingLazyExport> m_missingLazyExports; // some may have their value by now
    AbstractModuleRecord::LinkPreparation* m_innermostLinkPreparation { nullptr };
#endif
#if ENABLE(AOT)
    bool m_hasAliasedLoadedModules { false };
    JSGlobalObject* m_realmWithLoadsWithoutCells { nullptr };
    UniquedStringImpl* m_moduleBeingMadeInline { nullptr };
#endif

    WriteBarrier<JSScope> m_moduleScope;
#if USE(BUN_JSC_ADDITIONS)
    WriteBarrier<Unknown> m_asyncContext;
#endif
    ModuleMap<WriteBarrier<ModuleRegistryEntry>> m_moduleMap;

    struct ResolutionFailure {
        WriteBarrier<Unknown> error;
        RefPtr<UniquedStringImpl> referrer;
        RefPtr<UniquedStringImpl> specifier;
    };
    ResolutionMap<ResolutionFailure> m_resolutionFailures;
};

// Validates the host-defined payload threaded through HostLoadImportedModule / FinishLoadingImportedModule.
// Spec's `payload ∈ { GraphLoadingState Record, PromiseCapability Record }` is encoded in JSC as
// either ModuleGraphLoadingState* (graph load) or ModuleLoaderPayload* (top-level dynamic import).
inline bool isModuleLoaderHostDefinedPayload(JSCell* cell)
{
    return cell->inherits<ModuleGraphLoadingState>() || cell->inherits<ModuleLoaderPayload>();
}

} // namespace JSC
