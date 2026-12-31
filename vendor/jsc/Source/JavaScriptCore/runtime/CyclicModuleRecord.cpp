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

#include "config.h"
#include "CyclicModuleRecord.h"

#if ENABLE(AOT)
#include "AOTModuleRecord.h"
#endif
#include "BuiltinNames.h"
#include "ExceptionHelpers.h"
#include "Interpreter.h"
#include "JSAsyncFunction.h"
#include "JSAsyncGeneratorFunction.h"
#include "JSCInlines.h"
#include "JSGeneratorFunction.h"
#include "JSModuleEnvironment.h"
#include "JSModuleLoader.h"
#include "JSModuleNamespaceObject.h"
#include "JSModuleRecord.h"
#include "JSPromise.h"
#include "ModuleProgramExecutable.h"
#include "ModuleRegistryEntry.h"
#include "SymbolTableInlines.h"
#if USE(BUN_JSC_ADDITIONS)
#include "SyntheticModuleRecord.h"
#include "TopExceptionScope.h"
#endif
#include "UnlinkedModuleProgramCodeBlock.h"
#include "WebAssemblyModuleRecord.h"
#include <wtf/Scope.h>
#include <wtf/text/MakeString.h>

namespace JSC {

const ClassInfo CyclicModuleRecord::s_info = { "CyclicModuleRecord"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(CyclicModuleRecord) };

CyclicModuleRecord::CyclicModuleRecord(VM& vm, Structure* structure, JSModuleLoader* moduleLoader, const Identifier& moduleKey, SourceProviderSourceType sourceType)
    : Base(vm, structure, moduleLoader, moduleKey, sourceType)
{
}

void CyclicModuleRecord::finishCreation(JSGlobalObject* globalObject, VM& vm)
{
    Base::finishCreation(globalObject, vm);
    ASSERT(inherits(info()));
}

template<typename Visitor>
void CyclicModuleRecord::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    CyclicModuleRecord* thisObject = uncheckedDowncast<CyclicModuleRecord>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);
    visitor.append(thisObject->m_evaluationError);
}

DEFINE_VISIT_CHILDREN(CyclicModuleRecord);

#if USE(BUN_JSC_ADDITIONS)
// Options::validatePrelinkedModuleInfo(): does the bundler's resolution agree with what ResolveExport just computed by name?
static bool validatePrelinkedResolution(PrelinkedModuleGraph& graph, PrelinkedModuleGraph::ResolutionKind kind, uint32_t resolvedModule, uint32_t resolvedLocalSid, const AbstractModuleRecord::Resolution& actual)
{
    using ResolutionKind = PrelinkedModuleGraph::ResolutionKind;
    using Resolution = AbstractModuleRecord::Resolution;
    auto sameModule = [&] {
        AbstractModuleRecord* byIndex = actual.moduleRecord ? actual.moduleRecord->moduleLoader()->prelinkedRecordForResolution(resolvedModule) : nullptr;
        return actual.moduleRecord && actual.moduleRecord->prelinkedGraph() == &graph && actual.moduleRecord->prelinkedIndex() == resolvedModule
            && (!byIndex || byIndex == actual.moduleRecord);
    };
    switch (kind) {
    case ResolutionKind::Unresolved:
        return true;
    case ResolutionKind::Binding:
        return actual.type == Resolution::Type::Resolved && sameModule() && actual.localName == graph.identifier(resolvedLocalSid);
    case ResolutionKind::Namespace:
        return actual.type == Resolution::Type::Resolved && sameModule() && actual.localName == Identifiers::starNamespacePrivateName();
    case ResolutionKind::NotFound:
        return actual.type == Resolution::Type::NotFound;
    case ResolutionKind::Ambiguous:
        return actual.type == Resolution::Type::Ambiguous;
    case ResolutionKind::Error:
        return actual.type == Resolution::Type::Error;
    }
    return false;
}
#endif

#if USE(BUN_JSC_ADDITIONS)
// initializeEnvironment() binds an import to the slot of the exporting environment, so a lazy export of a SyntheticModuleRecord
// has to have its value by then. See AbstractModuleRecord::readLazyExports().
void CyclicModuleRecord::readLazyExportsOfImports(JSGlobalObject* globalObject, std::span<const LinkPreparation::Request> requests, bool mayImportThroughOthers)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* jsModule = dynamicDowncast<JSModuleRecord>(this);
    if (!jsModule)
        return;

    // Where the getter of an export loads a module that leads back to the one that the getter is called for, that one is linked
    // with the export uninitialized: the value is what the getter is about to return.
    auto readLazyExport = [&](SyntheticModuleRecord* synthetic, const Identifier& name) {
        size_t numberOfReads = synthetic->numberOfReadsUnderWay(name);
        if (numberOfReads > 1 || (numberOfReads && LinkPreparation::isPreparedByLinkAround(this))) [[unlikely]] {
            m_wasLinkedWithoutLazyExport = true;
            moduleLoader()->didLinkWithoutLazyExport(this, synthetic, name);
            return;
        }
#if ENABLE(AOT)
        // InnerModuleLinking reads exports of built-in modules alone.
        if (status() == Status::Linking && synthetic->stateOfLazyExport(name) != LazyExportState::HasValue && !AOT::isReadByBuiltinCodeAlone(globalObject, synthetic->lazyExportsSource(), name)) [[unlikely]] {
            m_wasLinkedWithoutLazyExport = true;
            moduleLoader()->didLinkWithoutLazyExport(this, synthetic, name);
            return;
        }
#endif
        synthetic->materializeLazyExport(globalObject, name);
    };
    auto readExport = [&](AbstractModuleRecord* importedModule, const Identifier& importName) {
        if (auto* synthetic = dynamicDowncast<SyntheticModuleRecord>(importedModule)) {
            if (synthetic->hasLazyExports())
                readLazyExport(synthetic, importName);
            return;
        }
        if (!mayImportThroughOthers)
            return;
        Resolution resolution = importedModule->resolveExport(globalObject, importName);
        RETURN_IF_EXCEPTION(scope, void());
        if (resolution.type != Resolution::Type::Resolved || resolution.localName == Identifiers::starNamespacePrivateName())
            return;
        if (auto* synthetic = dynamicDowncast<SyntheticModuleRecord>(resolution.moduleRecord); synthetic && synthetic->hasLazyExports())
            readLazyExport(synthetic, resolution.localName);
        RETURN_IF_EXCEPTION(scope, void());
#if ENABLE(AOT)
        if (vm.hasCompiledCode()) {
            if ((AOT::ModuleRecord::isReadingDeferredExport(resolution) && LinkPreparation::isPreparedByLinkAround(this)) || (status() == Status::Linking && AOT::ModuleRecord::isDeferredExportReadByProgram(globalObject, resolution))) [[unlikely]] {
                m_wasLinkedWithoutLazyExport = true;
                moduleLoader()->didLinkWithoutLazyExport(this, resolution.moduleRecord, resolution.localName);
                return;
            }
            AOT::ModuleRecord::readDeferredExportForBinding(globalObject, resolution);
        }
#endif
    };

    // The getter of one import may load and link this module. Then every other import has been read too.
    const bool isLinked = status() != Status::Unlinked;
    if (isPrelinked()) {
        using ResolutionKind = PrelinkedModuleGraph::ResolutionKind;
        PrelinkedModuleGraph& graph = *prelinkedGraph();
        for (const auto& import : graph.imports(prelinkedModule())) {
            if (import.isNamespace() || import.resolution() == ResolutionKind::Binding || import.resolution() == ResolutionKind::Namespace)
                continue;
            AbstractModuleRecord* importedModule = prelinkedRequestedModule(import.request());
            RELEASE_ASSERT(importedModule, import.localSid, import.request());
            readExport(importedModule, graph.identifier(import.importNameSid));
            RETURN_IF_EXCEPTION(scope, void());
            if (!isLinked && status() != Status::Unlinked)
                return;
        }
        return;
    }
    for (const auto& [key, in] : importEntries()) {
        if (in.type != ImportEntryType::Single && in.type != ImportEntryType::SingleTypeScript)
            continue;
        AbstractModuleRecord* importedModule = nullptr;
        for (const auto& request : requests) {
            if (request.specifier == in.moduleRequest.impl() && request.type == in.moduleRequestType)
                importedModule = request.module;
        }
        if (!importedModule) {
            if (!requests.empty())
                continue;
            importedModule = hostResolveImportedModule(globalObject, in.moduleRequest, in.moduleRequestType);
            RETURN_IF_EXCEPTION(scope, void());
        }
        readExport(importedModule, in.importName);
        RETURN_IF_EXCEPTION(scope, void());
        if (!isLinked && status() != Status::Unlinked)
            return;
    }
}

#if ASSERT_ENABLED
// For a module whose body starts.
bool CyclicModuleRecord::hasLazyExportsOfImports(JSGlobalObject* globalObject)
{
    if (m_wasLinkedWithoutLazyExport || isPrelinked())
        return true;
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(globalObject->vm());
    for (const auto& [key, in] : importEntries()) {
        if (in.type != ImportEntryType::Single && in.type != ImportEntryType::SingleTypeScript)
            continue;
        AbstractModuleRecord* importedModule = hostResolveImportedModule(globalObject, in.moduleRequest, in.moduleRequestType);
        Resolution resolution = scope.exception() ? Resolution::error() : importedModule->resolveExport(globalObject, in.importName);
        if (scope.exception()) {
            if (!scope.clearExceptionExceptTermination())
                return true;
            continue;
        }
        if (resolution.type != Resolution::Type::Resolved)
            continue;
        LazyExportState state = LazyExportState::HasValue;
        if (auto* synthetic = dynamicDowncast<SyntheticModuleRecord>(resolution.moduleRecord))
            state = synthetic->stateOfLazyExport(resolution.localName);
#if ENABLE(AOT)
        else
            state = AOT::ModuleRecord::stateOfDeferredExport(resolution.moduleRecord, resolution.localName);
#endif
        if (state == LazyExportState::HasNoValue)
            return false;
    }
    return true;
}
#endif
#endif

void CyclicModuleRecord::initializeEnvironment(JSGlobalObject* globalObject, RefPtr<ScriptFetcher> scriptFetcher)
{
    // InitializeEnvironment
    // https://tc39.es/ecma262/#sec-source-text-module-record-initialize-environment

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (m_initialized)
        return;

    auto* jsModule = dynamicDowncast<JSModuleRecord>(this);
#if ENABLE(WEBASSEMBLY)
    auto* wasmModule = !jsModule ? uncheckedDowncast<WebAssemblyModuleRecord>(this) : nullptr;
#else
    ASSERT(jsModule);
#endif

    ModuleProgramExecutable* moduleProgramExecutable = nullptr;
    JSModuleEnvironment* env = nullptr;
#if ENABLE(AOT)
    // Compiled code has the environment of such a module. Only the requested names are checked here.
    const bool isCompiled = isCompiledOriginal();
    if (jsModule && !isCompiled && vm.hasCompiledCode())
        AOT::noteOriginalsRequestedBySource(globalObject, jsModule);
#else
    constexpr bool isCompiled = false;
#endif

#if USE(BUN_JSC_ADDITIONS)
    // A prelinked record's indirect exports were resolved by the bundler; only the ones it could not prove resolvable go
    // through ResolveExport (on the requested module, by name), which also produces the error below when that is the answer.
    const bool prelinked = jsModule && isPrelinked();
    if (prelinked) {
        PrelinkedModuleGraph& graph = *prelinkedGraph();
        for (const auto& e : graph.exports(prelinkedModule())) {
            if (e.kind() == PrelinkedModuleGraph::ExportKind::Local || e.isNamespaceReexport())
                continue;
            auto resolutionKind = e.resolution();
            if ((resolutionKind == PrelinkedModuleGraph::ResolutionKind::Binding || resolutionKind == PrelinkedModuleGraph::ResolutionKind::Namespace) && !Options::validatePrelinkedModuleInfo()) [[likely]]
                continue;
            Identifier exportName = graph.identifier(e.exportSid);
            std::optional<Resolution> resolution;
            if (!Options::validatePrelinkedModuleInfo()) {
                resolution = tryResolveExportPrelinked(globalObject, e);
                RETURN_IF_EXCEPTION(scope, void());
            }
            if (!resolution) {
                resolution = resolveExportByName(globalObject, exportName);
                RETURN_IF_EXCEPTION(scope, void());
            }
            switch (resolution->type) {
            case Resolution::Type::NotFound:
                if (m_isTypeScript)
                    break;
                throwSyntaxError(globalObject, scope, makeString("export '"_s, StringView(exportName.impl()), "' not found in '"_s, StringView(requestedModules()[e.request()].m_specifier.impl()), "'"_s).impl());
                return;
            case Resolution::Type::Ambiguous:
                throwSyntaxError(globalObject, scope, makeString("Cannot export '"_s, StringView(exportName.impl()), "' multiple times in '"_s, StringView(requestedModules()[e.request()].m_specifier.impl()), "'"_s).impl());
                return;
            case Resolution::Type::Error:
                throwSyntaxError(globalObject, scope, "export default cannot be used with export *"_s);
                return;
            case Resolution::Type::Resolved:
                if (Options::validatePrelinkedModuleInfo()) [[unlikely]]
                    RELEASE_ASSERT(validatePrelinkedResolution(graph, resolutionKind, e.resolvedModule, e.resolvedLocalSid, *resolution), e.exportSid, e.resolvedModule);
                break;
            }
        }
    } else
#endif
    // 1. For each ExportEntry Record e of module.[[IndirectExportEntries]], do
    for (const auto& [key, e] : exportEntries()) {
        if (e.type != ExportEntry::Type::Indirect)
            continue;
        // 1.a. Assert: e.[[ExportName]] is not null.
        ASSERT(!e.exportName.isNull());
        // 1.b. Let resolution be module.ResolveExport(e.[[ExportName]]).
        Resolution resolution = resolveExport(globalObject, e.exportName);
        RETURN_IF_EXCEPTION(scope, void());
        // 1.c. If resolution is either null or AMBIGUOUS, throw a SyntaxError exception.
        switch (resolution.type) {
        case Resolution::Type::NotFound:
#if USE(BUN_JSC_ADDITIONS)
            if (m_isTypeScript) break;
#if ENABLE(AOT)
            if (globalObject->aotInstance() && AOT::ModuleRecord::throwIfExportWasOmitted(globalObject, this, hostResolveImportedModule(globalObject, e.moduleName, e.moduleRequestType), e.importName))
                return;
#endif
            throwSyntaxError(globalObject, scope, makeString("export '"_s, StringView(e.exportName.impl()), "' not found in '"_s, StringView(e.moduleName.impl()), "'"_s).impl());
#else
            throwSyntaxError(globalObject, scope, makeString("Indirectly exported binding name '"_s, StringView(e.exportName.impl()), "' is not found."_s).impl());
#endif
            return;

        case Resolution::Type::Ambiguous:
#if USE(BUN_JSC_ADDITIONS)
            throwSyntaxError(globalObject, scope, makeString("Cannot export '"_s, StringView(e.exportName.impl()), "' multiple times in '"_s, StringView(e.moduleName.impl()), "'"_s).impl());
#else
            throwSyntaxError(globalObject, scope, makeString("Indirectly exported binding name '"_s, StringView(e.exportName.impl()), "' cannot be resolved due to ambiguous multiple bindings."_s).impl());
#endif
            return;

        case Resolution::Type::Error:
#if USE(BUN_JSC_ADDITIONS)
            throwSyntaxError(globalObject, scope, "export default cannot be used with export *"_s);
#else
            throwSyntaxError(globalObject, scope, "Indirectly exported binding name 'default' cannot be resolved by star export entries."_s);
#endif
            return;

        default:
            // 1.d. Assert: resolution is a ResolvedBinding Record.
            ASSERT(resolution.type == Resolution::Type::Resolved);
        }
    }
    // 2. Assert: All named exports from module are resolvable.
#if ASSERT_ENABLED
#if USE(BUN_JSC_ADDITIONS)
    if (!prelinked)
#endif
    for (const auto& [key, e] : exportEntries()) {
        if (e.type != ExportEntry::Type::Local || e.localName.isNull())
            continue;
        ASSERT(resolveExport(globalObject, e.exportName).type == Resolution::Type::Resolved);
        scope.assertNoExceptionExceptTermination();
    }
#endif
    // 3. Let realm be module.[[Realm]].
    // 4. Assert: realm is not undefined.
    SymbolTable* symbolTable = nullptr;
    if (jsModule && !isCompiled) {
        // 5. Let env be NewModuleEnvironment(realm.[[GlobalEnv]]).
        moduleProgramExecutable = jsModule->getOrMakeExecutable(globalObject);
        RETURN_IF_EXCEPTION(scope, void());
        symbolTable = moduleProgramExecutable->moduleEnvironmentSymbolTable();
        env = JSModuleEnvironment::create(vm, globalObject, moduleLoader()->moduleScope(), symbolTable, jsTDZValue(), this);
        RETURN_IF_EXCEPTION(scope, void());
        // 6. Set module.[[Environment]] to env.
        setModuleEnvironment(globalObject, env);
        RETURN_IF_EXCEPTION(scope, void());
    }

    auto cleanup = WTF::makeScopeExit([&] {
        if (!m_initialized)
            m_moduleEnvironment.clear();
    });

    // 7. For each ImportEntry Record in of module.[[ImportEntries]], do
    // Steps 7.b onward for one entry; the caller checks for an exception.
    auto linkImportEntry = [&](const ImportEntry& in, AbstractModuleRecord* importedModule) {
        // 7.b. If in.[[ImportName]] is NAMESPACE-OBJECT, then
        if (in.type == ImportEntryType::Namespace) {
            // 7.b.i. Let namespace be GetModuleNamespace(importedModule, in.[[Phase]]).
            JSObject* ns = importedModule->moduleNamespaceObject(globalObject, in.phase);
            RETURN_IF_EXCEPTION(scope, void());
            if (isCompiled)
                return;
            // 7.b.ii. Perform ! env.CreateImmutableBinding(in.[[LocalName]], true).
            // 7.b.iii. Perform ! env.InitializeBinding(in.[[LocalName]], namespace).
            bool putResult = false;
            symbolTablePutTouchWatchpointSet(env, globalObject, in.localName, ns, /* shouldThrowReadOnlyError */ false, /* ignoreReadOnlyErrors */ true, putResult);
            RETURN_IF_EXCEPTION(scope, void());
        // https://tc39.es/proposal-source-phase-imports/#sec-source-text-module-record-initialize-environment
        // Else if in.[[ImportName]] is SOURCE, then
        } else if (in.type == ImportEntryType::Source) {
            // Let moduleSourceObject be importedModule.[[ModuleSource]].
            JSObject* moduleSourceObject = importedModule->moduleSource(globalObject);
            RETURN_IF_EXCEPTION(scope, void());
            // If moduleSourceObject is EMPTY, throw a SyntaxError exception.
            if (!moduleSourceObject) {
                throwSyntaxError(globalObject, scope, makeString("Module '"_s, StringView(in.moduleRequest.impl()), "' does not have a source representation."_s).impl());
                return;
            }
            importedModule->materializeSourceEnvironment(globalObject);
            RETURN_IF_EXCEPTION(scope, void());
            if (isCompiled)
                return;
            // Perform ! env.CreateImmutableBinding(in.[[LocalName]], true).
            // Perform ! env.InitializeBinding(in.[[LocalName]], moduleSourceObject).
            bool putResult = false;
            symbolTablePutTouchWatchpointSet(env, globalObject, in.localName, moduleSourceObject, /* shouldThrowReadOnlyError */ false, /* ignoreReadOnlyErrors */ true, putResult);
            RETURN_IF_EXCEPTION(scope, void());
        // 7.c. Else,
        } else {
#if USE(BUN_JSC_ADDITIONS)
            ASSERT(in.type == ImportEntryType::Single || in.type == ImportEntryType::SingleTypeScript);
#else
            ASSERT(in.type == ImportEntryType::Single);
#endif
            // 7.c.i. Let resolution be importedModule.ResolveExport(in.[[ImportName]]).
            Resolution resolution = importedModule->resolveExport(globalObject, in.importName);
            RETURN_IF_EXCEPTION(scope, void());
            switch (resolution.type) {
            // 7.c.ii. If resolution is either null or AMBIGUOUS, throw a SyntaxError exception.
            case Resolution::Type::NotFound:
#if USE(BUN_JSC_ADDITIONS)
                if (in.type == ImportEntryType::SingleTypeScript)
                    break;
#if ENABLE(AOT)
                if (globalObject->aotInstance() && AOT::ModuleRecord::throwIfExportWasOmitted(globalObject, this, importedModule, in.importName))
                    return;
#endif
                if (!(in.localName.isNull() || in.localName.isPrivateName() || in.localName.isSymbol())) {
                    Resolution otherResolution = importedModule->resolveExport(globalObject, Identifiers::defaultAtom());
                    RETURN_IF_EXCEPTION(scope, void());
                    if (otherResolution.type == Resolution::Type::Resolved && otherResolution.localName == in.localName) {
                        throwSyntaxError(globalObject, scope, makeString("Export named '"_s, in.importName.string(), "' not found in module '"_s, importedModule->moduleKey().string(), "'. Did you mean to import default?"_s).impl());
                        return;
                    }
                }
                throwException(globalObject, scope, createExportNotFoundError(globalObject, in.importName.string(), importedModule->moduleKey().string()));
#else
                throwSyntaxError(globalObject, scope, makeString("Importing binding name '"_s, StringView(in.importName.impl()), "' is not found."_s).impl());
#endif
                return;

            case Resolution::Type::Ambiguous:
#if USE(BUN_JSC_ADDITIONS)
                throwException(globalObject, scope, createAmbiguousExportError(globalObject, in.importName.string(), importedModule->moduleKey().string()));
#else
                throwSyntaxError(globalObject, scope, makeString("Importing binding name '"_s, StringView(in.importName.impl()), "' cannot be resolved due to ambiguous multiple bindings."_s).impl());
#endif
                return;

            case Resolution::Type::Error:
#if USE(BUN_JSC_ADDITIONS)
                if (!(in.localName.isNull() || in.localName.isPrivateName() || in.localName.isSymbol())) {
                    Resolution otherResolution = importedModule->resolveExport(globalObject, in.localName);
                    RETURN_IF_EXCEPTION(scope, void());
                    if (otherResolution.type == Resolution::Type::Resolved) {
                        throwSyntaxError(globalObject, scope, makeString("module '"_s, importedModule->moduleKey().string(), "' does not have an export named 'default'. Did you mean '"_s, String(in.localName.impl()), "'?"_s).impl());
                        return;
                    }
                }
                throwException(globalObject, scope, createMissingDefaultExportError(globalObject, importedModule->moduleKey().string()));
#else
                throwSyntaxError(globalObject, scope, "Importing binding name 'default' cannot be resolved by star export entries."_s);
#endif
                return;

            case Resolution::Type::Resolved:
                // 7.c.iii. If resolution.[[BindingName]] is NAMESPACE, then
                if (Identifiers::starNamespacePrivateName() == resolution.localName) {
                    // 7.c.iii.1. Let namespace be GetModuleNamespace(resolution.[[Module]]).
                    JSObject* ns = resolution.moduleRecord->moduleNamespaceObject(globalObject); // Force module namespace object materialization.
                    RETURN_IF_EXCEPTION(scope, void());
                    if (isCompiled)
                        return;
                    // 7.c.iii.2. Perform ! env.CreateImmutableBinding(in.[[LocalName]], true).
                    // 7.c.iii.3. Perform ! env.InitializeBinding(in.[[LocalName]], namespace).
                    bool putResult = false;
                    symbolTablePutTouchWatchpointSet(env, globalObject, in.localName, ns, /* shouldThrowReadOnlyError */ false, /* ignoreReadOnlyErrors */ true, putResult);
                    RETURN_IF_EXCEPTION(scope, void());
                // 7.c.iv. Else,
                } else {
                    // 7.c.iv.1. Perform CreateImportBinding(env, in.[[LocalName]], resolution.[[Module]], resolution.[[BindingName]]).
                    // (Already handled through lazy resolution.)
#if ENABLE(AOT)
                    if (vm.hasCompiledCode() && importedModule->inherits<AOT::ModuleRecord>())
                        recordLinkedImport(in.localName.impl(), resolution);
#endif
                }
                break;
            }
        }
    };
    if (jsModule) {
#if USE(BUN_JSC_ADDITIONS)
        if (prelinked) {
            // The bundler resolved each import to (module, binding). A plain binding in another module of the graph is
            // CreateImportBinding, which costs nothing here (reads resolve lazily through resolveImport); namespace
            // objects still have to be created, and anything it could not resolve goes through 7.b-c by name.
            PrelinkedModuleGraph& graph = *prelinkedGraph();
            using ResolutionKind = PrelinkedModuleGraph::ResolutionKind;
            for (const auto& import : graph.imports(prelinkedModule())) {
                ResolutionKind resolutionKind = import.resolution();
                if (!import.isNamespace() && !Options::validatePrelinkedModuleInfo()) {
                    if (resolutionKind == ResolutionKind::Binding) [[likely]]
                        continue;
                    if (resolutionKind == ResolutionKind::NotFound && import.kind() == PrelinkedModuleGraph::ImportKind::SingleTypeScript)
                        continue;
                }
                // 7.a. Let importedModule be GetImportedModule(module, in.[[ModuleRequest]]).
                const ModuleRequest& request = requestedModules()[import.request()];
                AbstractModuleRecord* importedModule = prelinkedRequestedModule(import.request());
                RELEASE_ASSERT(importedModule, import.localSid, import.request());
                if (resolutionKind == ResolutionKind::Namespace && !Options::validatePrelinkedModuleInfo()) {
                    if (AbstractModuleRecord* target = prelinkedRecordForResolution(globalObject, import.resolvedModule)) [[likely]] {
                        JSModuleNamespaceObject* ns = target->getModuleNamespace(globalObject, import.kind() == PrelinkedModuleGraph::ImportKind::NamespaceDefer ? ModulePhase::Defer : ModulePhase::Evaluation);
                        RETURN_IF_EXCEPTION(scope, void());
                        bool putResult = false;
                        symbolTablePutTouchWatchpointSet(env, globalObject, graph.identifier(import.localSid), ns, /* shouldThrowReadOnlyError */ false, /* ignoreReadOnlyErrors */ true, putResult);
                        RETURN_IF_EXCEPTION(scope, void());
                        continue;
                    }
                }
                ImportEntryType type = ImportEntryType::Single;
                ModulePhase phase = ModulePhase::Evaluation;
                switch (import.kind()) {
                case PrelinkedModuleGraph::ImportKind::Single:
                    break;
                case PrelinkedModuleGraph::ImportKind::SingleTypeScript:
                    type = ImportEntryType::SingleTypeScript;
                    break;
                case PrelinkedModuleGraph::ImportKind::NamespaceDefer:
                    phase = ModulePhase::Defer;
                    [[fallthrough]];
                case PrelinkedModuleGraph::ImportKind::Namespace:
                    type = ImportEntryType::Namespace;
                    break;
                }
                ImportEntry in { type, phase, request.type(), request.m_specifier, graph.identifier(import.importNameSid), graph.identifier(import.localSid) };
                if (Options::validatePrelinkedModuleInfo() && type != ImportEntryType::Namespace) [[unlikely]] {
                    Resolution expected = importedModule->resolveExportByName(globalObject, in.importName);
                    RETURN_IF_EXCEPTION(scope, void());
                    RELEASE_ASSERT(validatePrelinkedResolution(graph, resolutionKind, import.resolvedModule, import.resolvedLocalSid, expected), import.localSid, import.resolvedModule, static_cast<unsigned>(expected.type));
                }
                linkImportEntry(in, importedModule);
                RETURN_IF_EXCEPTION(scope, void());
            }
        } else
#endif
        for (const auto& [key, in] : importEntries()) {
            // 7.a. Let importedModule be GetImportedModule(module, in.[[ModuleRequest]]).
            AbstractModuleRecord* importedModule = hostResolveImportedModule(globalObject, in.moduleRequest, in.moduleRequestType);
            RETURN_IF_EXCEPTION(scope, void());
#if CPU(ADDRESS64)
            // rdar://107531050: Speculative crash mitigation
            if (importedModule == std::bit_cast<AbstractModuleRecord*>(encodedJSUndefined())) [[unlikely]] {
                RELEASE_ASSERT(vm.exceptionForInspection(), vm.traps().maybeNeedHandling(), vm.exceptionForInspection(), importedModule);
                RELEASE_ASSERT(vm.traps().maybeNeedHandling(), vm.traps().maybeNeedHandling(), vm.exceptionForInspection(), importedModule);
                if (!vm.exceptionForInspection() || !vm.traps().maybeNeedHandling()) {
                    throwSyntaxError(globalObject, scope, makeString("Importing module '"_s, String(in.moduleRequest.impl()), "' is not found."_s).impl());
                    return;
                }
            }
#endif
            linkImportEntry(in, importedModule);
            RETURN_IF_EXCEPTION(scope, void());
        }
    }

    // 8. Let moduleContext be a new ECMAScript code execution context.
    // 9. Set the Function of moduleContext to null.
    // 10. Assert: module.[[Realm]] is not undefined.
    // 11. Set the Realm of moduleContext to module.[[Realm]].
    // 12. Set the ScriptOrModule of moduleContext to module.
    // 13. Set the VariableEnvironment of moduleContext to module.[[Environment]].
    // 14. Set the LexicalEnvironment of moduleContext to module.[[Environment]].
    // 15. Set the PrivateEnvironment of moduleContext to null.
    // 16. Set module.[[Context]] to moduleContext.
    // 17. Push moduleContext onto the execution context stack; moduleContext is now the running execution context.

    // (8 through 17 not implemented here; handled during module evaluation.)

#if ENABLE(WEBASSEMBLY)
    if (!jsModule) {
        ASSERT(wasmModule);
        if (!wasmModule->moduleEnvironmentMayBeNull()) {
            wasmModule->link(globalObject, scriptFetcher);
            JSModuleLoader::attachErrorInfo(globalObject, scope, wasmModule, wasmModule->moduleKey(), ScriptFetchParameters::WebAssembly, JSModuleLoader::ModuleFailure::Kind::Instantiation);
            RETURN_IF_EXCEPTION(scope, void());
        }
        env = wasmModule->moduleEnvironment();
        ASSERT(env);
        m_initialized = true;
        return;
    }
#else
    if (!jsModule)
        return;
#endif

#if ENABLE(AOT)
    if (isCompiled) {
        AOT::linkOriginal(globalObject, jsModule);
        RETURN_IF_EXCEPTION(scope, void());
        m_initialized = true;
        return;
    }
#endif

    // 18. Let code be module.[[ECMAScriptCode]].
    UnlinkedModuleProgramCodeBlock* unlinkedCodeBlock = moduleProgramExecutable->unlinkedCodeBlock();
    // 19. Let varDeclarations be the VarScopedDeclarations of code.
    // 20. Let declaredVarNames be a new empty List.
    // 21. For each element d of varDeclarations, do
    for (const auto& variable : unlinkedCodeBlock->variableDeclarations()) {
        // 21.a. For each element dn of the BoundNames of d, do
        // 21.a.i. If declaredVarNames does not contain dn, then
        // 21.a.i.1. Perform ! env.CreateMutableBinding(dn, false).
        // 21.a.i.2. Perform ! env.InitializeBinding(dn, undefined).
        // 21.a.i.3. Append dn to declaredVarNames.
        // Module environment contains the heap allocated "var", "function", "let", "const", and "class".
        // When creating the environment, we initialized all the slots with empty, it's ok for lexical values.
        // But for "var" and "function", we should initialize it with undefined. They are contained in the declared variables.
        SymbolTableEntry::Fast entry = symbolTable->get(protect(variable.key.get()).get());
        VarOffset offset = entry.varOffset();
        if (!offset.isStack()) {
            bool putResult = false;
            symbolTablePutTouchWatchpointSet(env, globalObject, Identifier::fromUid(vm, variable.key.get()), jsUndefined(), /* shouldThrowReadOnlyError */ false, /* ignoreReadOnlyErrors */ true, putResult);
            RETURN_IF_EXCEPTION(scope, void());
        }
    }

    // 22. Let lexDeclarations be the LexicallyScopedDeclarations of code.
    // 23. Let privateEnv be null.
    // 24. For each element d of lexDeclarations, do
    // The heap-allocated declarations come first (BytecodeGenerator); the stack-allocated rest is the module body's to
    // create, so do not look those up by name (the name may still be in the bytecode cache).
    size_t numberOfFunctions = Options::useLazyFunctionExecutables() ? unlinkedCodeBlock->numberOfHeapAllocatedFunctionDecls() : unlinkedCodeBlock->numberOfFunctionDecls();
    // The profilers want every function's range up front.
    bool leaveFunctionDeclarationsUninstantiated = Options::useLazyModuleFunctionDeclarations() && !vm.typeProfiler() && !vm.controlFlowProfiler();
    jsModule->setFunctionDeclarationSlots(vm, moduleProgramExecutable, unlinkedCodeBlock, leaveFunctionDeclarationsUninstantiated);
    if (leaveFunctionDeclarationsUninstantiated && jsModule->numberOfUninstantiatedFunctionDeclarations() == unlinkedCodeBlock->numberOfHeapAllocatedFunctionDecls())
        numberOfFunctions = 0;
    for (size_t i = 0; i < numberOfFunctions; ++i) {
        // 24.a. For each element dn of the BoundNames of d, do
        // 24.a.i. If IsConstantDeclaration of d is true, then
        // 24.a.i.1. Perform ! env.CreateImmutableBinding(dn, true).
        // 24.a.ii. Else,
        // 24.a.ii.1. Perform ! env.CreateMutableBinding(dn, false).
        UnlinkedFunctionExecutable* unlinkedFunctionExecutable = unlinkedCodeBlock->functionDecl(i);
        SymbolTableEntry::Fast entry = symbolTable->get(unlinkedFunctionExecutable->name().impl());
        VarOffset offset = entry.varOffset();
        ASSERT(!offset.isStack() || i >= unlinkedCodeBlock->numberOfHeapAllocatedFunctionDecls());
        if (!offset.isStack()) {
            ASSERT(!unlinkedFunctionExecutable->name().isEmpty());
            if (vm.typeProfiler() || vm.controlFlowProfiler()) {
                vm.functionHasExecutedCache()->insertUnexecutedRange(moduleProgramExecutable->sourceID(),
                    unlinkedFunctionExecutable->unlinkedFunctionStart(),
                    unlinkedFunctionExecutable->unlinkedFunctionEnd(),
                    unlinkedFunctionExecutable->parseMode());
            }
            // 24.a.iii. If d is either a FunctionDeclaration, a GeneratorDeclaration, an AsyncFunctionDeclaration, or an AsyncGeneratorDeclaration, then
            // 24.a.iii.1. Let fo be InstantiateFunctionObject of d with arguments env and privateEnv.
            FunctionExecutable* executable = moduleProgramExecutable->functionDeclaration(vm, globalObject, i);
            SourceParseMode parseMode = executable->parseMode();
            JSFunction* function = nullptr;
            if (isAsyncGeneratorWrapperParseMode(parseMode))
                function = JSAsyncGeneratorFunction::create(vm, globalObject, executable, env);
            else if (isGeneratorWrapperParseMode(parseMode))
                function = JSGeneratorFunction::create(vm, globalObject, executable, env);
            else if (isAsyncFunctionWrapperParseMode(parseMode))
                function = JSAsyncFunction::create(vm, globalObject, executable, env);
            else
                function = JSFunction::create(vm, globalObject, executable, env);
            RETURN_IF_EXCEPTION(scope, void());
            // 24.a.iii.2. Perform ! env.InitializeBinding(dn, fo).
            bool putResult = false;
            symbolTablePutTouchWatchpointSet(env, globalObject, unlinkedFunctionExecutable->name(), function, /* shouldThrowReadOnlyError */ false, /* ignoreReadOnlyErrors */ true, putResult);
            RETURN_IF_EXCEPTION(scope, void());
        }
    }

    if (jsModule->features() & ImportMetaFeature) {
        JSObject* metaProperties = moduleLoader()->createImportMetaProperties(globalObject, identifierToJSValue(vm, moduleKey()), jsModule, scriptFetcher);
        RETURN_IF_EXCEPTION(scope, void());
        bool putResult = false;
        symbolTablePutTouchWatchpointSet(env, globalObject, Identifiers::metaPrivateName(), metaProperties, /* shouldThrowReadOnlyError */ false, /* ignoreReadOnlyErrors */ true, putResult);
        RETURN_IF_EXCEPTION(scope, void());
    }

    // 25. Remove moduleContext from the execution context stack.
    // 26. Return UNUSED.
    m_initialized = true;
}

void CyclicModuleRecord::setEvaluationError(VM& vm, JSValue error)
{
    m_evaluationError.set(vm, this, error);
    // With an error the record never runs its body (again), whether the error is its own or came from a module it depends on.
    if (auto* jsModule = dynamicDowncast<JSModuleRecord>(this))
        jsModule->didFinishWithExecutable(vm);
#if ENABLE(AOT)
    if (isCompiledOriginal()) [[unlikely]]
        AOT::didFailOriginal(realm(), uncheckedDowncast<JSModuleRecord>(this));
#endif
}

void CyclicModuleRecord::finishLinking([[maybe_unused]] VM& vm, Status status)
{
    ASSERT(m_status == Status::Linking);
    ASSERT(status == Status::Linked || status == Status::Unlinked);
#if ENABLE(AOT)
    if (auto* compiled = vm.hasCompiledCode() ? dynamicDowncast<AOT::ModuleRecord>(this) : nullptr) {
        compiled->finishLinkingWithCycle(status);
        return;
    }
#endif
    setStatus(status);
}

void CyclicModuleRecord::link(JSGlobalObject* globalObject, RefPtr<ScriptFetcher> scriptFetcher)
{
    // Link()
    // https://tc39.es/ecma262/#sec-moduledeclarationlinking

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

#if ENABLE(AOT)
    // A module that was loaded inside a larger load stays New until that load ends, see innerModuleLoading(), but require() does not wait for it.
    if (status() == Status::New && AOT::compiledModule(vm, this))
        setStatus(Status::Unlinked);
#endif
    // 1. Assert: module.[[Status]] is one of UNLINKED, LINKED, EVALUATING-ASYNC, or EVALUATED.
#if USE(BUN_JSC_ADDITIONS)
    // A record that is evaluating may be linked and evaluated again where require() of an ES module re-enters it.
    ASSERT(status() == Status::Unlinked || status() == Status::Linked || status() == Status::Evaluating || status() == Status::EvaluatingAsync || status() == Status::Evaluated);
#else
    ASSERT(status() == Status::Unlinked || status() == Status::Linked || status() == Status::EvaluatingAsync || status() == Status::Evaluated);
#endif
    // 2. Let stack be a new empty List.
    Vector<CyclicModuleRecord*, 8> stack;
#if ENABLE(AOT)
    AOT::LinkScope linkScope(globalObject);
#endif
    // 3. Let result be Completion(InnerModuleLinking(module, stack, 0)).
    innerModuleLinking(globalObject, stack, 0, WTF::move(scriptFetcher));
    // 4. If result is an abrupt completion, then
    if (Exception* exception = scope.exception()) {
        // 4.a. For each Cyclic Module Record m of stack, do
        for (CyclicModuleRecord* m : stack) {
            // 4.a.i. Assert: m.[[Status]] is LINKING.
            ASSERT(m->status() == Status::Linking);
            // 4.a.ii. Set m.[[Status]] to UNLINKED.
            m->finishLinking(vm, Status::Unlinked);
        }
#if ENABLE(AOT)
        if (globalObject->aotInstance())
            AOT::ModuleRecord::didFailLink(globalObject);
#endif
        // 4.b. Assert: module.[[Status]] is UNLINKED.
        ASSERT(status() == Status::Unlinked);
        // 4.c. Return ? result.
        JSModuleLoader::attachErrorInfo(globalObject, exception, this, moduleKey(), moduleType(), JSModuleLoader::ModuleFailure::Kind::Instantiation);
        return;
    }
    // 5. Assert: module.[[Status]] is one of LINKED, EVALUATING-ASYNC, or EVALUATED.
#if USE(BUN_JSC_ADDITIONS)
    ASSERT(status() == Status::Linked || status() == Status::Evaluating || status() == Status::EvaluatingAsync || status() == Status::Evaluated);
#else
    ASSERT(status() == Status::Linked || status() == Status::EvaluatingAsync || status() == Status::Evaluated);
#endif
    // 6. Assert: stack is empty.
    ASSERT(stack.isEmpty());
    // 7. Return UNUSED.
}

#if USE(BUN_JSC_ADDITIONS)
JSPromise* CyclicModuleRecord::evaluate(JSGlobalObject* globalObject, int64_t referrerAsyncOrder, JSPromise* dynamicImportPromise)
#else
JSPromise* CyclicModuleRecord::evaluate(JSGlobalObject* globalObject)
#endif
{
    // https://tc39.es/ecma262/#sec-moduleevaluation

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    // 1. Assert: This call to Evaluate is not happening at the same time as another call to Evaluate within the surrounding agent.
    // FIXME: is this needed?
    // 2. Assert: module.[[Status]] is one of LINKED, EVALUATING-ASYNC, or EVALUATED.
#if USE(BUN_JSC_ADDITIONS)
    ASSERT(m_status == Status::Linked || m_status == Status::Evaluating || m_status == Status::EvaluatingAsync || m_status == Status::Evaluated);
#else
    ASSERT(m_status == Status::Linked || m_status == Status::EvaluatingAsync || m_status == Status::Evaluated);
#endif
    CyclicModuleRecord* module = this;
    // 3. If module.[[Status]] is either EVALUATING-ASYNC or EVALUATED, then
    if (m_status == Status::EvaluatingAsync || m_status == Status::Evaluated) {
        // 3.a. If module.[[CycleRoot]] is not EMPTY, then
        if (CyclicModuleRecord* root = m_cycleRoot.get()) {
            // 3.a.i. Set module to module.[[CycleRoot]].
            module = root;
        // 3.b. Else,
        } else {
            // 3.b.i. Assert: module.[[Status]] is EVALUATED and module.[[EvaluationError]] is a throw completion.
            ASSERT(m_status == Status::Evaluated);
            ASSERT(m_evaluationError);
        }
    }
#if USE(BUN_JSC_ADDITIONS)
    ++m_numberOfEvaluateCalls;
    module->m_wasRequireRefused = false;
    module->m_wasEvaluatedByImport |= !!dynamicImportPromise;
#endif
    // 4. If module.[[TopLevelCapability]] is not EMPTY, then
    if (JSPromise* promise = module->topLevelCapability()) {
        // 4.a. Return module.[[TopLevelCapability]].[[Promise]].
        RELEASE_AND_RETURN(scope, promise);
    }
    // 5. Let stack be a new empty List.
    Vector<AbstractModuleRecord*, 8> stack;
    // 6. Let capability be ! NewPromiseCapability(%Promise%).
    JSPromise* capability = JSPromise::create(vm, globalObject->promiseStructure());
    // 7. Set module.[[TopLevelCapability]] to capability.
    module->setTopLevelCapability(vm, capability);
    // 8. Let result be Completion(InnerModuleEvaluation(module, stack, 0)).
#if USE(BUN_JSC_ADDITIONS)
    module->innerModuleEvaluation(globalObject, stack, 0, referrerAsyncOrder, dynamicImportPromise);
#else
    module->innerModuleEvaluation(globalObject, stack, 0);
#endif
    // 9. If result is an abrupt completion, then
    if (Exception* exception = scope.exception()) {
#if ENABLE(AOT)
        if (vm.hasCompiledCode() && stack.isEmpty() && module->status() == Status::Linked && module->inherits<AOT::ModuleRecord>()) [[unlikely]] {
            module->clearTopLevelCapability();
            capability->rejectWithCaughtException(vm, scope);
            RELEASE_AND_RETURN(scope, capability);
        }
        if (auto* compiled = dynamicDowncast<AOT::ModuleRecord>(module))
            compiled->recordTerminationAfterEvaluation(vm, exception);
#endif
        JSModuleLoader::attachErrorInfo(globalObject, exception, module, moduleKey(), moduleType(), JSModuleLoader::ModuleFailure::Kind::Evaluation);
        // 9.a. For each Cyclic Module Record m of stack, do
        for (AbstractModuleRecord* abstractRecord : stack) {
            // 9.a.i. Assert: m.[[Status]] is EVALUATING.
            auto* cyclic = uncheckedDowncast<CyclicModuleRecord>(abstractRecord);
            ASSERT(cyclic->status() == Status::Evaluating);
            // 9.a.ii. Set m.[[Status]] to EVALUATED.
            cyclic->setStatus(Status::Evaluated);
            // 9.a.iii. Set m.[[EvaluationError]] to result.
            cyclic->setEvaluationError(vm, exception->value());
#if USE(BUN_JSC_ADDITIONS)
            // An import() from a module that require() loaded may wait for m too.
            if (JSPromise* waiting = cyclic == module ? nullptr : cyclic->topLevelCapability(); waiting && !vm.isTerminationException(exception)) [[unlikely]]
                waiting->reject(vm, exception->value());
#endif
#if ENABLE(AOT)
            if (auto* compiled = vm.hasCompiledCode() ? dynamicDowncast<AOT::ModuleRecord>(cyclic) : nullptr)
                compiled->didChangeStatus();
#endif
        }
        // 9.b. Assert: module.[[Status]] is EVALUATED.
        ASSERT(module->status() == Status::Evaluated);
        // 9.c. Assert: module.[[EvaluationError]] and result are the same Completion Record.
        ASSERT(module->evaluationError() == exception->value());
        // 9.d. Perform ! Call(capability.[[Reject]], undefined, « result.[[Value]] »).
        capability->rejectWithCaughtException(vm, scope);
    // 10. Else,
    } else {
        // 10.a. Assert: module.[[Status]] is either EVALUATING-ASYNC or EVALUATED.
#if USE(BUN_JSC_ADDITIONS)
        ASSERT(module->status() == Status::Evaluating || module->status() == Status::EvaluatingAsync || module->status() == Status::Evaluated);
#else
        ASSERT(module->status() == Status::EvaluatingAsync || module->status() == Status::Evaluated);
#endif
        // 10.b. Assert: module.[[EvaluationError]] is EMPTY.
        ASSERT(module->evaluationError() == nullptr);
        // 10.c. If module.[[Status]] is EVALUATED, then
        if (module->status() == Status::Evaluated) {
            // 10.c.i. Assert: module.[[AsyncEvaluationOrder]] is either UNSET or DONE.
            ASSERT(module->asyncEvaluationOrder().isUnset() || module->asyncEvaluationOrder().isDone());
            // 10.c.ii. NOTE: module.[[AsyncEvaluationOrder]] is DONE if and only if module had already been evaluated and that evaluation was asynchronous.
            // 10.c.iii. Perform ! Call(capability.[[Resolve]], undefined, « undefined »).
            capability->fulfill(vm, jsUndefined());
        }
        // 10.d. Assert: stack is empty.
        ASSERT(stack.isEmpty());
    }
    // 11. Return capability.[[Promise]].
    RELEASE_AND_RETURN(scope, capability);
}

void CyclicModuleRecord::execute(JSGlobalObject* globalObject, JSPromise* capability)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

#if ENABLE(AOT)
    if (auto* compiled = AOT::compiledModule(vm, this))
        RELEASE_AND_RETURN(scope, compiled->execute(globalObject, capability));
#endif
#if ENABLE(WEBASSEMBLY)
    if (auto* wasmModule = dynamicDowncast<WebAssemblyModuleRecord>(this)) {
        wasmModule->initializeImports(globalObject, nullptr, Wasm::CreationMode::FromModuleLoader);
        RETURN_IF_EXCEPTION(scope, void());
        wasmModule->initializeExports(globalObject);
        RETURN_IF_EXCEPTION(scope, void());
        JSValue result = wasmModule->evaluate(globalObject);
        if (capability) {
            if (Exception* exception = scope.exception()) {
                JSModuleLoader::attachErrorInfo(globalObject, exception, wasmModule, wasmModule->moduleKey(), ScriptFetchParameters::WebAssembly, JSModuleLoader::ModuleFailure::Kind::Evaluation);
                capability->rejectWithCaughtException(vm, scope);
            } else
                capability->fulfill(vm, result);
            return;
        }
        RELEASE_AND_RETURN(scope, void());
    }
#endif
    RELEASE_AND_RETURN(scope, uncheckedDowncast<JSModuleRecord>(this)->execute(globalObject, capability));
}

void CyclicModuleRecord::executeAsync(JSGlobalObject* globalObject)
{
    // ExecuteAsyncModule(module)
    // https://tc39.es/ecma262/#sec-execute-async-module

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    // 1. Assert: module.[[Status]] is either EVALUATING or EVALUATING-ASYNC.
    ASSERT(status() == Status::Evaluating || status() == Status::EvaluatingAsync);
    // 2. Assert: module.[[HasTLA]] is true.
    ASSERT(hasTLA());
#if ENABLE(AOT)
    if (auto* compiled = AOT::compiledModule(vm, this))
        RELEASE_AND_RETURN(scope, compiled->executeAsync(globalObject));
    if (isCompiledOriginal())
        RELEASE_AND_RETURN(scope, AOT::evaluateOriginalAsync(globalObject, uncheckedDowncast<JSModuleRecord>(this)));
#endif
    // 3. Let capability be ! NewPromiseCapability(%Promise%).
    JSPromise* promise = JSPromise::create(vm, globalObject->promiseStructure());
    // 4. Let fulfilledClosure be a new Abstract Closure with no parameters that captures module and performs the following steps when called:
    //     4.a. Perform AsyncModuleExecutionFulfilled(module).
    //     4.b. Return NormalCompletion(undefined).
    // 5. Let onFulfilled be CreateBuiltinFunction(fulfilledClosure, 0, "", « »).
    // Handled in JSMicrotask.cpp.
    // 6. Let rejectedClosure be a new Abstract Closure with parameters (error) that captures module and performs the following steps when called:
    //     6.a. Perform AsyncModuleExecutionRejected(module, error).
    //     6.b. Return NormalCompletion(undefined).
    // 7. Let onRejected be CreateBuiltinFunction(rejectedClosure, 0, "", « »).
    // Also handled in JSMicrotask.cpp.
    // 8. Perform PerformPromiseThen(capability.[[Promise]], onFulfilled, onRejected).
    promise->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::AsyncModuleExecutionDone, nullptr, this);
    // 9. Perform ! module.ExecuteModule(capability).
    execute(globalObject, promise);
    RETURN_IF_EXCEPTION(scope, void());
    // 10. Return UNUSED.
    RELEASE_AND_RETURN(scope, void());
}

static void gatherAvailableAncestors(CyclicModuleRecord* module, Vector<CyclicModuleRecord*, 8>& execList, size_t firstParent = 0)
{
    // GatherAvailableAncestors(module, execList)
    // https://tc39.es/ecma262/#sec-gather-available-ancestors
    //
    // We replace the spec's "execList does not contain m" membership test with
    // "m.[[PendingAsyncDependencies]] != 0" so the loop is O(N) instead of O(N^2).
    // Within a single gather call, the two are equivalent under the spec's invariants;
    // see commit message for the proof. The ASSERT below verifies this at runtime.
    //
    // The spec specifies this as a recursion, but we use a worklist loop to avoid
    // stack overflow crashes.

    Vector<CyclicModuleRecord*, 8> worklist;
    worklist.append(module);
    while (!worklist.isEmpty()) {
        CyclicModuleRecord* record = worklist.takeLast();
        // 1. For each Cyclic Module Record m of module.[[AsyncParentModules]], do
        for (const WriteBarrier<AbstractModuleRecord>& barrier : record->asyncParentModules().subspan(std::exchange(firstParent, 0))) {
            auto* m = uncheckedDowncast<CyclicModuleRecord>(barrier.get());
            // 1.a. If execList does not contain m and m.[[CycleRoot]].[[EvaluationError]] is empty, then
            // (Probable spec bug (https://github.com/tc39/ecma262/issues/3766). We need an additional check here that m.[[CycleRoot]] isn't empty.)
            ASSERT_IMPLIES(!m->cycleRoot(), m->evaluationError());
            CyclicModuleRecord* root = m->cycleRoot();
            if (!root || root->evaluationError() != nullptr)
                continue;
            auto pending = m->pendingAsyncDependencies();
            // Verify the invariant in debug: execList ∋ m  iff  pending == 0 (under cycleRoot OK).
            ASSERT(pending);
            ASSERT(execList.contains(m) == !*pending);
            if (!*pending)
                continue;
            // 1.a.i. Assert: m.[[Status]] is EVALUATING-ASYNC.
            ASSERT(m->status() == CyclicModuleRecord::Status::EvaluatingAsync);
            // 1.a.ii. Assert: m.[[EvaluationError]] is EMPTY.
            ASSERT(m->evaluationError() == nullptr);
            // 1.a.iii. Assert: m.[[AsyncEvaluationOrder]] is an integer.
            ASSERT(m->asyncEvaluationOrder().hasOrder());
            // 1.a.iv. Assert: m.[[PendingAsyncDependencies]] > 0. (Implied by *pending != 0 above.)
            // 1.a.v. Set m.[[PendingAsyncDependencies]] to m.[[PendingAsyncDependencies]] - 1.
            int newDependencies = *pending - 1;
            m->setPendingAsyncDependencies(newDependencies);
            // 1.a.vi. If m.[[PendingAsyncDependencies]] = 0, then
            if (!newDependencies) {
                // 1.a.vi.1. Append m to execList.
                execList.append(m);
                // 1.a.vi.2. If m.[[HasTLA]] is false, perform GatherAvailableAncestors(m, execList).
                if (!m->hasTLA())
                    worklist.append(m);
            }
        }
    }
    // 2. Return UNUSED.
}

#if USE(BUN_JSC_ADDITIONS)
// Modules began to wait for `module` while its body ran. Those that a refused require() has begun to evaluate, and that nobody else waits
// for, go back to LINKED, so that they run where they are loaded again. The others go on when `module` is done.
static void resetModulesOfRefusedRequires(JSGlobalObject* globalObject, CyclicModuleRecord* module, size_t firstParent)
{
    [[maybe_unused]] VM& vm = globalObject->vm();
    HashMap<CyclicModuleRecord*, Vector<CyclicModuleRecord*, 1>> dependenciesOf; // of those that wait, among themselves
    Vector<CyclicModuleRecord*, 8> waiting;
    auto addParents = [&](auto parents, CyclicModuleRecord* dependency) {
        for (const WriteBarrier<AbstractModuleRecord>& barrier : parents) {
            auto* parent = uncheckedDowncast<CyclicModuleRecord>(barrier.get());
            auto added = dependenciesOf.add(parent, Vector<CyclicModuleRecord*, 1>());
            if (added.isNewEntry)
                waiting.append(parent);
            if (dependency)
                added.iterator->value.append(dependency);
        }
    };
    addParents(module->asyncParentModules().subspan(firstParent), nullptr);
    for (size_t i = 0; i < waiting.size(); ++i)
        addParents(waiting[i]->asyncParentModules().span(), waiting[i]);

    auto wasRequireRefused = [&](CyclicModuleRecord* parent) {
        if (parent->status() != CyclicModuleRecord::Status::EvaluatingAsync || parent->wasEvaluatedByImport())
            return false;
#if ENABLE(AOT)
        if (vm.hasCompiledCode() && !AOT::compiledModule(vm, parent))
            return true;
#endif
        return parent->wasRequireRefused();
    };
    HashSet<CyclicModuleRecord*> wanted;
    Vector<CyclicModuleRecord*, 8> work;
    for (CyclicModuleRecord* parent : waiting) {
        if (!wasRequireRefused(parent) && wanted.add(parent).isNewEntry)
            work.append(parent);
    }
    while (!work.isEmpty()) {
        for (CyclicModuleRecord* dependency : dependenciesOf.get(work.takeLast())) {
            if (wanted.add(dependency).isNewEntry)
                work.append(dependency);
        }
    }

    HashMap<CyclicModuleRecord*, int> numberOfDependencies; // of those that go back
    for (CyclicModuleRecord* parent : waiting) {
        if (!wanted.contains(parent))
            numberOfDependencies.add(parent, 0);
    }
    if (numberOfDependencies.isEmpty())
        return;
    Vector<CyclicModuleRecord*, 8> dependencies;
    auto countParents = [&](CyclicModuleRecord* dependency, auto parents) {
        bool isWaitedFor = false;
        for (const WriteBarrier<AbstractModuleRecord>& barrier : parents) {
            if (auto parent = numberOfDependencies.find(uncheckedDowncast<CyclicModuleRecord>(barrier.get())); parent != numberOfDependencies.end()) {
                ++parent->value;
                isWaitedFor = true;
            }
        }
        if (isWaitedFor)
            dependencies.append(dependency);
    };
    countParents(module, module->asyncParentModules().subspan(firstParent));
    for (CyclicModuleRecord* dependency : waiting)
        countParents(dependency, dependency->asyncParentModules().span());
    auto isEveryDependencyFound = [&] {
        for (auto& [parent, count] : numberOfDependencies) {
            if (parent->pendingAsyncDependencies() != count)
                return false;
        }
        return true;
    };
    if (!isEveryDependencyFound()) {
        // They also wait for modules that have nothing to do with `module`, and only those know of it.
        HashSet<CyclicModuleRecord*> seen { module };
        for (CyclicModuleRecord* parent : waiting)
            seen.add(parent);
        auto look = [&](CyclicModuleRecord* dependency) {
            if (dependency && dependency->status() == CyclicModuleRecord::Status::EvaluatingAsync && seen.add(dependency).isNewEntry)
                countParents(dependency, dependency->asyncParentModules().span());
        };
        for (auto& entry : module->moduleLoader()->moduleMap().values())
            look(entry->record() ? dynamicDowncast<CyclicModuleRecord>(entry->record()) : nullptr);
#if ENABLE(AOT)
        for (CyclicModuleRecord* record : AOT::ModuleRecord::recordsOfProgram(globalObject))
            look(record);
#endif
        if (!isEveryDependencyFound())
            return;
    }

    for (CyclicModuleRecord* dependency : dependencies)
        dependency->removeAsyncParentModules(numberOfDependencies);
    for (CyclicModuleRecord* parent : numberOfDependencies.keys()) {
        parent->resetAsyncEvaluation();
        parent->setStatus(CyclicModuleRecord::Status::Linked);
        parent->setWasRequireRefused(false);
#if ENABLE(AOT)
        if (auto* compiled = AOT::compiledModule(vm, parent))
            compiled->didChangeStatus();
#endif
    }
}
#endif

void CyclicModuleRecord::asyncExecutionRejected(JSGlobalObject* globalObject, JSValue error)
{
    // AsyncModuleExecutionRejected(module, error)
    // https://tc39.es/ecma262/#sec-async-module-execution-rejected

    VM& vm = globalObject->vm();

    // The spec specifies this as a recursion, but we use a worklist loop to avoid
    // stack overflow crashes.
    Vector<CyclicModuleRecord*, 8> stack;
    stack.append(this);
    while (!stack.isEmpty()) {
        CyclicModuleRecord* module = stack.takeLast();
        // 1. If module.[[Status]] is EVALUATED, then
        if (module->status() == CyclicModuleRecord::Status::Evaluated) {
            // 1.a. Assert: module.[[EvaluationError]] is not EMPTY.
            ASSERT(module->evaluationError() != nullptr);
            // 1.b. Return UNUSED.
            continue;
        }
        // 2. Assert: module.[[Status]] is EVALUATING-ASYNC.
        ASSERT(module->status() == CyclicModuleRecord::Status::EvaluatingAsync);
        // 3. Assert: module.[[AsyncEvaluationOrder]] is an integer.
        ASSERT(module->asyncEvaluationOrder().hasOrder());
        // 4. Assert: module.[[EvaluationError]] is EMPTY.
        ASSERT(module->evaluationError() == nullptr);
        // 5. Set module.[[EvaluationError]] to ThrowCompletion(error).
        module->setEvaluationError(vm, error);
        // 6. Set module.[[Status]] to EVALUATED.
        module->setStatus(CyclicModuleRecord::Status::Evaluated);
        // 7. Set module.[[AsyncEvaluationOrder]] to DONE.
        module->setAsyncEvaluationOrder(AbstractModuleRecord::AsyncEvaluationOrder::done());
        // 8. NOTE: module.[[AsyncEvaluationOrder]] is set to DONE for symmetry with AsyncModuleExecutionFulfilled. In InnerModuleEvaluation, the value of a module's [[AsyncEvaluationOrder]] internal slot is unused when its [[EvaluationError]] internal slot is not EMPTY.
        // 9. If module.[[TopLevelCapability]] is not EMPTY, then
        if (auto* topLevel = module->topLevelCapability()) {
            // 9.a. Assert: module.[[CycleRoot]] and module are the same Module Record.
            ASSERT(module->cycleRoot() == module);
            // 9.b. Perform ! Call(module.[[TopLevelCapability]].[[Reject]], undefined, « error »).
            topLevel->reject(vm, error);
        }
        // 10. For each Cyclic Module Record m of module.[[AsyncParentModules]], do
        //     10.a. Perform AsyncModuleExecutionRejected(m, error).
        for (const WriteBarrier<AbstractModuleRecord>& m : module->asyncParentModules() | std::views::reverse)
            stack.append(uncheckedDowncast<CyclicModuleRecord>(m.get()));
    }
#if ENABLE(AOT)
    if (vm.hasCompiledCode())
        AOT::ModuleRecord::didFailModulesInJob(globalObject);
#endif
    // 11. Return UNUSED.
}

void CyclicModuleRecord::asyncExecutionFulfilled(JSGlobalObject* globalObject)
{
    // AsyncModuleExecutionFulfilled(module)
    // https://tc39.es/ecma262/#sec-async-module-execution-fulfilled

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    // 1. If module.[[Status]] is EVALUATED, then
    if (status() == CyclicModuleRecord::Status::Evaluated) {
        // 1.a. Assert: module.[[EvaluationError]] is not EMPTY.
        ASSERT(evaluationError() != nullptr);
        // 1.b. Return UNUSED.
        RELEASE_AND_RETURN(scope, void());
    }
    // 2. Assert: module.[[Status]] is EVALUATING-ASYNC.
    ASSERT(status() == CyclicModuleRecord::Status::EvaluatingAsync);
    // 3. Assert: module.[[AsyncEvaluationOrder]] is an integer.
    ASSERT(asyncEvaluationOrder().hasOrder());
    // 4. Assert: module.[[EvaluationError]] is EMPTY.
    ASSERT(evaluationError() == nullptr);
    // 5. Set module.[[AsyncEvaluationOrder]] to DONE.
    setAsyncEvaluationOrder(AbstractModuleRecord::AsyncEvaluationOrder::done());
    // 6. Set module.[[Status]] to EVALUATED.
    setStatus(CyclicModuleRecord::Status::Evaluated);
#if ENABLE(AOT)
    if (auto* compiled = vm.hasCompiledCode() ? dynamicDowncast<AOT::ModuleRecord>(this) : nullptr)
        compiled->didChangeStatus();
#endif
    // 7. If module.[[TopLevelCapability]] is not EMPTY, then
    if (auto* capability = topLevelCapability()) {
        // 7.a. Assert: module.[[CycleRoot]] and module are the same Module Record.
        ASSERT(cycleRoot() == this);
        // 7.b. Perform ! Call(module.[[TopLevelCapability]].[[Resolve]], undefined, « undefined »).
        capability->fulfill(vm, jsUndefined());
    }
    // 8. Let execList be a new empty List.
    // (Note: it's safe to use a Vector instead of a MarkedArgumentsBuffer here because all the contents are accessed through WriteBarriers starting at `this`.)
    Vector<CyclicModuleRecord*, 8> execList;
#if ENABLE(AOT)
    EnsureStillAliveScope keepAliveScope(this);
#endif
    // 9. Perform GatherAvailableAncestors(module, execList).
    gatherAvailableAncestors(this, execList);
    // 10. Assert: All elements of execList have their [[AsyncEvaluationOrder]] field set to an integer, [[PendingAsyncDependencies]] field set to 0, and [[EvaluationError]] field set to EMPTY.
#if ASSERT_ENABLED
    for (CyclicModuleRecord* element : execList) {
        ASSERT(element->asyncEvaluationOrder().hasOrder());
        ASSERT(element->pendingAsyncDependencies() && !*element->pendingAsyncDependencies());
        ASSERT(!element->evaluationError());
    }
#endif
    // 11. Let sortedExecList be a List whose elements are the elements of execList, sorted by their [[AsyncEvaluationOrder]] field in ascending order.
    std::ranges::sort(execList, [](CyclicModuleRecord* left, CyclicModuleRecord* right) {
        return left->asyncEvaluationOrder().order() < right->asyncEvaluationOrder().order();
    });
#if USE(BUN_JSC_ADDITIONS)
    // require(esm) in the body of one element evaluates modules while the list is being executed. One of them may start waiting for a later
    // element whose parents were already gathered, so the parents added since then are gathered after that element has run.
    Vector<size_t, 8> gatheredParents;
    auto noteGatheredParents = [&] {
        while (gatheredParents.size() < execList.size())
            gatheredParents.append(execList[gatheredParents.size()]->asyncParentModules().size());
    };
    noteGatheredParents();
#endif
    // 12. For each Cyclic Module Record m of sortedExecList, do
    for (size_t index = 0; index < execList.size(); ++index) {
        CyclicModuleRecord* m = execList[index];
        // 12.a. If m.[[Status]] is EVALUATED, then
        if (m->status() == CyclicModuleRecord::Status::Evaluated) {
            // 12.a.i. Assert: m.[[EvaluationError]] is not EMPTY.
            ASSERT(m->evaluationError() != nullptr);
        // 12.b. Else if m.[[HasTLA]] is true, then
        } else if (m->hasTLA()) {
            // 12.b.i. Perform ExecuteAsyncModule(m).
            m->executeAsync(globalObject);
            if (Exception* exception = scope.exception()) {
                JSValue error = exception->value();
                TRY_CLEAR_EXCEPTION(scope, void());
                m->asyncExecutionRejected(globalObject, error);
            }
        // 12.c. Else,
        } else {
            // 12.c.i. Let result be m.ExecuteModule().
            m->execute(globalObject);
            // 12.c.ii. If result is an abrupt completion, then
            if (Exception* exception = scope.exception()) {
                JSValue error = exception->value();
                TRY_CLEAR_EXCEPTION(scope, void());
                // 12.c.ii.1. Perform AsyncModuleExecutionRejected(m, result.[[Value]]).
                m->asyncExecutionRejected(globalObject, error);
            // 12.c.iii. Else,
            } else {
                // 12.c.iii.1. Set m.[[AsyncEvaluationOrder]] to DONE.
                m->setAsyncEvaluationOrder(AbstractModuleRecord::AsyncEvaluationOrder::done());
                // 12.c.iii.2. Set m.[[Status]] to EVALUATED.
                m->setStatus(CyclicModuleRecord::Status::Evaluated);
#if ENABLE(AOT)
                if (auto* compiled = vm.hasCompiledCode() ? dynamicDowncast<AOT::ModuleRecord>(m) : nullptr)
                    compiled->didChangeStatus();
#endif
                // 12.c.iii.3. If m.[[TopLevelCapability]] is not EMPTY, then
                if (auto* capability = m->topLevelCapability()) {
                    // 12.c.iii.3.a. Assert: m.[[CycleRoot]] and m are the same Module Record.
                    ASSERT(m->cycleRoot() == m);
                    // 12.c.iii.3.b. Perform ! Call(m.[[TopLevelCapability]].[[Resolve]], undefined, « undefined »).
                    capability->fulfill(vm, jsUndefined());
                }
#if USE(BUN_JSC_ADDITIONS)
                if (m->asyncParentModules().size() > gatheredParents[index]) [[unlikely]] {
                    resetModulesOfRefusedRequires(globalObject, m, gatheredParents[index]);
                    // They started after everything in the list, so they sort after it.
                    size_t sorted = execList.size();
                    gatherAvailableAncestors(m, execList, gatheredParents[index]);
                    std::ranges::sort(execList.mutableSpan().subspan(sorted), [](CyclicModuleRecord* left, CyclicModuleRecord* right) {
                        return left->asyncEvaluationOrder().order() < right->asyncEvaluationOrder().order();
                    });
                    noteGatheredParents();
                }
#endif
            }
        }
    }
#if ENABLE(AOT)
    if (vm.hasCompiledCode())
        RELEASE_AND_RETURN(scope, AOT::ModuleRecord::didEvaluateModulesInJob(globalObject));
#endif
    // 13. Return UNUSED.
}

} // namespace JSC
