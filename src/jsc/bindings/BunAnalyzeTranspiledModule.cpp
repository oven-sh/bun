#include "root.h"

#include "JavaScriptCore/JSPromise.h"
#include "JavaScriptCore/JSModuleRecord.h"
#include "JavaScriptCore/GlobalObjectMethodTable.h"
#include "JavaScriptCore/Nodes.h"
#include "JavaScriptCore/Parser.h"
#include "JavaScriptCore/ParserError.h"
#include "JavaScriptCore/SyntheticModuleRecord.h"
#include <wtf/text/MakeString.h>
#include "BunClientData.h"
#include "JavaScriptCore/JSGlobalObject.h"
#include "JavaScriptCore/ExceptionScope.h"
#include "JavaScriptCore/CachedTypes.h"
#include "ZigSourceProvider.h"
#include "ZigGlobalObject.h"
#include "headers-handwritten.h"
#include "IsolatedModuleCache.h"
#include "JSCommonJSModule.h"

// ref: JSModuleLoader.cpp
// ref: ModuleAnalyzer.cpp
// ref: JSModuleRecord.cpp
// ref: NodesAnalyzeModule.cpp, search ::analyzeModule

#include "JavaScriptCore/ModuleAnalyzer.h"
#include "JavaScriptCore/ErrorType.h"

namespace JSC {

String dumpRecordInfo(JSModuleRecord* moduleRecord);

extern "C" const Identifier* JSC__VM__starPrivateName(VM& vm, bool isDefault)
{
    return isDefault ? &vm.propertyNames->starDefaultPrivateName : &vm.propertyNames->starNamespacePrivateName;
}

extern "C" JSModuleRecord* zig__ModuleInfoDeserialized__toJSModuleRecord(JSGlobalObject* globalObject, VM& vm, JSModuleLoader*, const Identifier& module_key, const SourceCode& source_code, bun_ModuleInfoDeserialized* module_info);
extern "C" void zig__renderDiff(const char* expected_ptr, size_t expected_len, const char* received_ptr, size_t received_len);

static_assert(sizeof(Identifier) == sizeof(void*), "analyze_jsc.rs indexes arrays of Identifier");

// AtomStringImpl::add copies the characters; the record they came from is freed once the JSModuleRecord is built.
extern "C" const Identifier* JSC__Identifier__setFromChars(Identifier& identifier, VM& vm, const uint8_t* chars, size_t len, bool is8Bit)
{
    ASSERT(is8Bit || !(reinterpret_cast<uintptr_t>(chars) % alignof(char16_t)));
    RefPtr<AtomStringImpl> atom = is8Bit
        ? AtomStringImpl::add(std::span { reinterpret_cast<const Latin1Character*>(chars), len })
        : AtomStringImpl::add(std::span { reinterpret_cast<const char16_t*>(chars), len / sizeof(char16_t) });
    identifier = Identifier::fromUid(vm, atom.get());
    return &identifier;
}
extern "C" const Identifier* JSC__Identifier__nonNull(const Identifier& identifier)
{
    return identifier.isNull() ? nullptr : &identifier;
}
// A module-info slot (EncoderStringTable::slotFor) resolves like the bytecode's own string slots: one atom for both.
extern "C" const Identifier* JSC__Identifier__setFromSlot(Identifier& identifier, VM& vm, uint32_t slot)
{
    auto* table = WebCore::clientData(vm)->decoderStringTable();
    if (!table)
        return nullptr;
    RefPtr<AtomStringImpl> atom = table->atomForSlot(vm, slot);
    if (!atom)
        return nullptr;
    identifier = Identifier::fromUid(vm, atom.get());
    return &identifier;
}

// Slots for the executable's shared module-info string table (`count`
// strings): null until first use, then kept for every later module.
extern "C" Identifier* Bun__VM__sharedModuleInfoIdentifiers(VM& vm, size_t count)
{
    auto& identifiers = WebCore::clientData(vm)->sharedModuleInfoIdentifiers;
    if (identifiers.size() < count)
        identifiers.grow(count);
    return identifiers.mutableSpan().data();
}
// `count` null slots for a record that carries its own strings, freed by
// JSC__IdentifierArray__destroy once the JSModuleRecord is built.
extern "C" Identifier* JSC__IdentifierArray__create(size_t count)
{
    static_assert(VectorTraits<Identifier>::canInitializeWithMemset);
    return static_cast<Identifier*>(WTF::StorageMalloc::zeroedMalloc(count * sizeof(Identifier)));
}
extern "C" void JSC__IdentifierArray__destroy(Identifier* identifiers, size_t count)
{
    for (size_t i = 0; i < count; ++i)
        identifiers[i].~Identifier();
    WTF::fastFree(identifiers);
}

extern "C" JSModuleRecord* JSC_JSModuleRecord__create(JSGlobalObject* globalObject, VM& vm, JSModuleLoader* moduleLoader, const Identifier* moduleKey, const SourceCode& sourceCode, bool hasImportMeta, bool isTypescript, bool hasTLA, uint32_t requestedModuleCount, uint32_t importCount, uint32_t exportCount)
{
    JSModuleRecord* result = JSModuleRecord::create(globalObject, vm, globalObject->moduleRecordStructure(), moduleLoader, *moduleKey, sourceCode, hasImportMeta ? ImportMetaFeature : 0);
    result->reserveCapacity(requestedModuleCount, importCount, exportCount);
    result->m_isTypeScript = isTypescript;
    result->setHasTLA(hasTLA);
    return result;
}

extern "C" void JSC_JSModuleRecord__addIndirectExport(JSModuleRecord* moduleRecord, const Identifier& exportName, const Identifier& importName, const Identifier& moduleName, uint8_t moduleRequestType)
{
    moduleRecord->addExportEntry(JSModuleRecord::ExportEntry::createIndirect(exportName, importName, moduleName, static_cast<JSC::ScriptFetchParameters::Type>(moduleRequestType)));
}
extern "C" void JSC_JSModuleRecord__addLocalExport(JSModuleRecord* moduleRecord, const Identifier& exportName, const Identifier& localName)
{
    moduleRecord->addExportEntry(JSModuleRecord::ExportEntry::createLocal(exportName, localName));
}
extern "C" void JSC_JSModuleRecord__addNamespaceExport(JSModuleRecord* moduleRecord, const Identifier& exportName, const Identifier& moduleName, uint8_t moduleRequestType)
{
    moduleRecord->addExportEntry(JSModuleRecord::ExportEntry::createNamespace(exportName, moduleName, static_cast<JSC::ScriptFetchParameters::Type>(moduleRequestType)));
}
extern "C" void JSC_JSModuleRecord__addStarExport(JSModuleRecord* moduleRecord, const Identifier& moduleName, uint8_t moduleRequestType)
{
    moduleRecord->addStarExportEntry(moduleName, static_cast<JSC::ScriptFetchParameters::Type>(moduleRequestType));
}
// `export { x }` where `x` is the binding of `import source x from "moduleName"`.
extern "C" void JSC_JSModuleRecord__addSourceExport(JSModuleRecord* moduleRecord, const Identifier& exportName, const Identifier& moduleName, uint8_t moduleRequestType)
{
    moduleRecord->addExportEntry(JSModuleRecord::ExportEntry::createSource(exportName, moduleName, static_cast<JSC::ScriptFetchParameters::Type>(moduleRequestType)));
}

// analyze_jsc.rs passes a phase as bun_ast::ImportPhase, a u8 with these numbers.
static_assert(sizeof(ModulePhase) == sizeof(uint8_t), "ModulePhase drift vs bun_ast::ImportPhase");
static_assert(static_cast<uint8_t>(ModulePhase::Evaluation) == 0, "ModulePhase drift vs bun_ast::ImportPhase");
static_assert(static_cast<uint8_t>(ModulePhase::Defer) == 1, "ModulePhase drift vs bun_ast::ImportPhase");
static_assert(static_cast<uint8_t>(ModulePhase::Source) == 2, "ModulePhase drift vs bun_ast::ImportPhase");

extern "C" void JSC_JSModuleRecord__addRequestedModuleNullAttributesPtr(JSModuleRecord* moduleRecord, const Identifier& moduleName, ModulePhase phase)
{
    RefPtr<ScriptFetchParameters> attributes = RefPtr<ScriptFetchParameters> {};
    moduleRecord->appendRequestedModule(moduleName, std::move(attributes), phase);
}
extern "C" void JSC_JSModuleRecord__addRequestedModuleJavaScript(JSModuleRecord* moduleRecord, const Identifier& moduleName, ModulePhase phase)
{
    Ref<ScriptFetchParameters> attributes = ScriptFetchParameters::create(ScriptFetchParameters::Type::JavaScript);
    moduleRecord->appendRequestedModule(moduleName, std::move(attributes), phase);
}
extern "C" void JSC_JSModuleRecord__addRequestedModuleWebAssembly(JSModuleRecord* moduleRecord, const Identifier& moduleName, ModulePhase phase)
{
    Ref<ScriptFetchParameters> attributes = ScriptFetchParameters::create(ScriptFetchParameters::Type::WebAssembly);
    moduleRecord->appendRequestedModule(moduleName, std::move(attributes), phase);
}
extern "C" void JSC_JSModuleRecord__addRequestedModuleJSON(JSModuleRecord* moduleRecord, const Identifier& moduleName, ModulePhase phase)
{
    Ref<ScriptFetchParameters> attributes = ScriptFetchParameters::create(ScriptFetchParameters::Type::JSON);
    moduleRecord->appendRequestedModule(moduleName, std::move(attributes), phase);
}
extern "C" void JSC_JSModuleRecord__addRequestedModuleHostDefined(JSModuleRecord* moduleRecord, const Identifier& moduleName, const Identifier& hostDefinedImportType, ModulePhase phase)
{
    Ref<ScriptFetchParameters> attributes = ScriptFetchParameters::create(hostDefinedImportType.string());
    moduleRecord->appendRequestedModule(moduleName, std::move(attributes), phase);
}

static_assert(static_cast<uint8_t>(JSC::ScriptFetchParameters::Type::JavaScript) == 1, "ScriptFetchParameters::Type tag drift vs to_script_fetch_parameters_type()");
static_assert(static_cast<uint8_t>(JSC::ScriptFetchParameters::Type::WebAssembly) == 2, "ScriptFetchParameters::Type tag drift vs to_script_fetch_parameters_type()");
static_assert(static_cast<uint8_t>(JSC::ScriptFetchParameters::Type::JSON) == 3, "ScriptFetchParameters::Type tag drift vs to_script_fetch_parameters_type()");
static_assert(static_cast<uint8_t>(JSC::ScriptFetchParameters::Type::Text) == 4, "ScriptFetchParameters::Type tag drift vs to_script_fetch_parameters_type()");
static_assert(static_cast<uint8_t>(JSC::ScriptFetchParameters::Type::HostDefined) == 5, "ScriptFetchParameters::Type tag drift vs to_script_fetch_parameters_type()");

extern "C" void JSC_JSModuleRecord__addImportEntrySingle(JSModuleRecord* moduleRecord, const Identifier& importName, const Identifier& localName, const Identifier& moduleName, uint8_t moduleRequestType)
{
    moduleRecord->addImportEntry(JSModuleRecord::ImportEntry {
        .type = JSModuleRecord::ImportEntryType::Single,
        .moduleRequestType = static_cast<JSC::ScriptFetchParameters::Type>(moduleRequestType),
        .moduleRequest = moduleName,
        .importName = importName,
        .localName = localName,
    });
}
extern "C" void JSC_JSModuleRecord__addImportEntrySingleTypeScript(JSModuleRecord* moduleRecord, const Identifier& importName, const Identifier& localName, const Identifier& moduleName, uint8_t moduleRequestType)
{
    moduleRecord->addImportEntry(JSModuleRecord::ImportEntry {
        .type = JSModuleRecord::ImportEntryType::SingleTypeScript,
        .moduleRequestType = static_cast<JSC::ScriptFetchParameters::Type>(moduleRequestType),
        .moduleRequest = moduleName,
        .importName = importName,
        .localName = localName,
    });
}
extern "C" void JSC_JSModuleRecord__addImportEntryNamespace(JSModuleRecord* moduleRecord, const Identifier& localName, const Identifier& moduleName, uint8_t moduleRequestType)
{
    moduleRecord->addImportEntry(JSModuleRecord::ImportEntry {
        .type = JSModuleRecord::ImportEntryType::Namespace,
        .moduleRequestType = static_cast<JSC::ScriptFetchParameters::Type>(moduleRequestType),
        .moduleRequest = moduleName,
        .importName = moduleRecord->vm().propertyNames->starNamespacePrivateName,
        .localName = localName,
    });
}
extern "C" void JSC_JSModuleRecord__addImportEntryNamespaceDefer(JSModuleRecord* moduleRecord, const Identifier& localName, const Identifier& moduleName, uint8_t moduleRequestType)
{
    moduleRecord->addImportEntry(JSModuleRecord::ImportEntry {
        .type = JSModuleRecord::ImportEntryType::Namespace,
        .phase = ModulePhase::Defer,
        .moduleRequestType = static_cast<JSC::ScriptFetchParameters::Type>(moduleRequestType),
        .moduleRequest = moduleName,
        .importName = moduleRecord->vm().propertyNames->starNamespacePrivateName,
        .localName = localName,
    });
}
// `import source localName from "moduleName"`.
extern "C" void JSC_JSModuleRecord__addImportEntrySource(JSModuleRecord* moduleRecord, const Identifier& localName, const Identifier& moduleName, uint8_t moduleRequestType)
{
    moduleRecord->addImportEntry(JSModuleRecord::ImportEntry {
        .type = JSModuleRecord::ImportEntryType::Source,
        .phase = ModulePhase::Source,
        .moduleRequestType = static_cast<JSC::ScriptFetchParameters::Type>(moduleRequestType),
        .moduleRequest = moduleName,
        .importName = moduleRecord->vm().propertyNames->starSourcePrivateName,
        .localName = localName,
    });
}

extern "C" JSModuleRecord* Bun__createPrelinkedModuleRecordForPipeline(Zig::GlobalObject*, JSModuleLoader*, const Identifier& key, const SourceCode&);

static EncodedJSValue fallbackParse(JSGlobalObject* globalObject, JSModuleLoader*, const Identifier& moduleKey, const SourceCode& sourceCode, JSPromise* promise, JSModuleRecord* resultValue = nullptr);

// False too if the text has an error. The file may have been written anew since the require().
static bool exportsAndImportsNothing(JSGlobalObject* globalObject, JSModuleLoader* moduleLoader, const Identifier& moduleKey, const SourceCode& sourceCode)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    ParserError error;
    std::unique_ptr<ModuleProgramNode> moduleProgramNode = parseRootNode<ModuleProgramNode>(
        vm, sourceCode, ImplementationVisibility::Public, JSParserBuiltinMode::NotBuiltin,
        StrictModeLexicallyScopedFeature, JSParserScriptMode::Module, SourceParseMode::ModuleAnalyzeMode, error);
    if (error.isValid())
        return false;
    ModuleAnalyzer moduleAnalyzer(globalObject, moduleLoader, moduleKey, sourceCode, moduleProgramNode->features());
    RETURN_IF_EXCEPTION(scope, false);
    auto result = moduleAnalyzer.analyze(*moduleProgramNode);
    if (!result)
        return false;
    JSModuleRecord* record = result.value();
    return !record->hasTLA() && record->requestedModules().isEmpty() && record->exportEntries().isEmpty() && record->starExportEntries().isEmpty();
}

extern "C" EncodedJSValue Bun__analyzeTranspiledModule(JSGlobalObject* globalObject, JSModuleLoader* moduleLoader, const Identifier& moduleKey, const SourceCode& sourceCode, JSPromise* promise)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto rejectWithError = [&](JSValue error) {
        promise->reject(vm, error);
        return promise;
    };

    bool hasRun = Bun::hasRunAsCommonJS(uncheckedDowncast<Zig::GlobalObject>(globalObject), moduleLoader, moduleKey);
    RETURN_IF_EXCEPTION(scope, JSValue::encode(promise->rejectWithCaughtException(vm, scope)));
    if (hasRun) [[unlikely]] {
        bool hasNothingElse = exportsAndImportsNothing(globalObject, moduleLoader, moduleKey, sourceCode);
        RETURN_IF_EXCEPTION(scope, JSValue::encode(promise->rejectWithCaughtException(vm, scope)));
        if (hasNothingElse) {
            SourceCode empty = makeSource(emptyString(), sourceCode.provider()->sourceOrigin(), SourceTaintedOrigin::Untainted, String { sourceCode.provider()->sourceURL() }, TextPosition(), SourceProviderSourceType::Module, SourceProvenance::Static);
            RELEASE_AND_RETURN(scope, fallbackParse(globalObject, moduleLoader, moduleKey, empty, promise));
        }
    }

    auto provider = static_cast<Zig::SourceProvider*>(sourceCode.provider());
    Zig::willRunModuleText(uncheckedDowncast<Zig::GlobalObject>(globalObject), *provider);

    if (provider->m_moduleInfo == nullptr) {
        // A module of the executable's pre-resolved graph carries no module_info of its own: the graph is its record.
        JSModuleRecord* prelinked = Bun__createPrelinkedModuleRecordForPipeline(uncheckedDowncast<Zig::GlobalObject>(globalObject), moduleLoader, moduleKey, sourceCode);
        RETURN_IF_EXCEPTION(scope, JSValue::encode(promise->rejectWithCaughtException(vm, scope)));
        if (prelinked) {
            promise->resolve(globalObject, vm, prelinked);
            RELEASE_AND_RETURN(scope, JSValue::encode(promise));
        }
        // Neither: analyze the source text.
        RELEASE_AND_RETURN(scope, fallbackParse(globalObject, moduleLoader, moduleKey, sourceCode, promise));
    }

    auto moduleRecord = zig__ModuleInfoDeserialized__toJSModuleRecord(globalObject, vm, moduleLoader, moduleKey, sourceCode, provider->m_moduleInfo.get());
    // Under --isolate the same SourceProvider is reused across globals via the
    // IsolatedModuleCache, so module_info must remain alive on the provider;
    // ~SourceProvider frees it. Otherwise, free now.
    if (!Bun::IsolatedModuleCache::canUse(vm, uncheckedDowncast<Zig::GlobalObject>(globalObject)->bunVM())) {
        provider->m_moduleInfo = nullptr;
    }
    if (moduleRecord == nullptr) {
        RELEASE_AND_RETURN(scope, JSValue::encode(rejectWithError(createError(globalObject, WTF::String::fromLatin1("parseFromSourceCode failed")))));
    }

#if BUN_DEBUG
    RELEASE_AND_RETURN(scope, fallbackParse(globalObject, moduleLoader, moduleKey, sourceCode, promise, moduleRecord));
#else
    promise->resolve(globalObject, vm, moduleRecord);
    RELEASE_AND_RETURN(scope, JSValue::encode(promise));
#endif
}
static EncodedJSValue fallbackParse(JSGlobalObject* globalObject, JSModuleLoader* moduleLoader, const Identifier& moduleKey, const SourceCode& sourceCode, JSPromise* promise, JSModuleRecord* resultValue)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto rejectWithError = [&](JSValue error) {
        promise->reject(vm, error);
        return promise;
    };

    ParserError error;
    std::unique_ptr<ModuleProgramNode> moduleProgramNode = parseRootNode<ModuleProgramNode>(
        vm, sourceCode, ImplementationVisibility::Public, JSParserBuiltinMode::NotBuiltin,
        StrictModeLexicallyScopedFeature, JSParserScriptMode::Module, SourceParseMode::ModuleAnalyzeMode, error);
    // As JSModuleLoader::makeModule() does for a module that is parsed there.
    auto rejectWithErrorOfModule = [&](JSValue error) {
        if (auto* instance = dynamicDowncast<ErrorInstance>(error))
            JSModuleLoader::attachErrorInfo(globalObject, instance, nullptr, moduleKey, ScriptFetchParameters::JavaScript, JSModuleLoader::ModuleFailure::Kind::Evaluation);
        return rejectWithError(error);
    };
    if (error.isValid())
        RELEASE_AND_RETURN(scope, JSValue::encode(rejectWithErrorOfModule(error.toErrorObject(globalObject, sourceCode))));
    ASSERT(moduleProgramNode);

    ModuleAnalyzer moduleAnalyzer(globalObject, moduleLoader, moduleKey, sourceCode, moduleProgramNode->features());
    RETURN_IF_EXCEPTION(scope, JSValue::encode(promise->rejectWithCaughtException(vm, scope)));

    auto result = moduleAnalyzer.analyze(*moduleProgramNode);
    if (!result) {
        auto [errorType, message] = std::move(result.error());
        RELEASE_AND_RETURN(scope, JSValue::encode(rejectWithErrorOfModule(createError(globalObject, errorType, message))));
    }

    JSModuleRecord* moduleRecord = result.value();
    if (!resultValue)
        vm.heap.reportExtraMemoryAllocated(moduleRecord, moduleRecord->sourceCode().memoryCost());

    if (resultValue != nullptr) {
        auto actual = dumpRecordInfo(resultValue);
        auto expected = dumpRecordInfo(moduleRecord);
        if (actual != expected) {
            dataLog("\n\n\n\n\n\n\x1b[95mBEGIN analyzeTranspiledModule\x1b(B\x1b[m\n  --- module key ---\n", makeUTF8CString(moduleKey.string()), "\n  --- code ---\n\n", sourceCode.toUTF8(), "\n");
            dataLog("  ------", "\n");
            dataLog("  BunAnalyzeTranspiledModule:", "\n");

            auto expectedUTF8 = makeUTF8CString(expected);
            auto actualUTF8 = makeUTF8CString(actual);
            auto expectedBytes = byteCast<char>(expectedUTF8.span());
            auto actualBytes = byteCast<char>(actualUTF8.span());
            zig__renderDiff(expectedBytes.data(), expectedBytes.size(), actualBytes.data(), actualBytes.size());

            RELEASE_AND_RETURN(scope, JSValue::encode(rejectWithError(createError(globalObject, WTF::String::fromLatin1("Imports different between parseFromSourceCode and fallbackParse")))));
        }
    }

    scope.release();
    promise->resolve(globalObject, vm, resultValue == nullptr ? moduleRecord : resultValue);
    return JSValue::encode(promise);
}

static const char* modulePhaseName(ModulePhase phase)
{
    switch (phase) {
    case ModulePhase::Evaluation:
    case ModulePhase::Statement:
        return "evaluation";
    case ModulePhase::Defer:
        return "defer";
    case ModulePhase::Source:
        return "source";
    }
    RELEASE_ASSERT_NOT_REACHED();
}

String dumpRecordInfo(JSModuleRecord* moduleRecord)
{
    WTF::StringPrintStream stream;

    stream.print("  features: (not accessible)\n");

    stream.print("\nAnalyzing ModuleRecord key(", moduleRecord->moduleKey().impl(), ")\n");

    stream.print("    Dependencies: ", moduleRecord->requestedModules().size(), " modules\n");
    {
        Vector<String> sortedDeps;
        for (const auto& request : moduleRecord->requestedModules()) {
            WTF::StringPrintStream line;
            if (request.m_attributes == nullptr)
                line.print("      module(", request.m_specifier, ")");
            else
                line.print("      module(", request.m_specifier, "),attributes(", (uint8_t)request.m_attributes->type(), ", ", request.m_attributes->hostDefinedImportType(), ")");
            line.print(",phase(", modulePhaseName(request.m_phase), ")\n");
            sortedDeps.append(line.toString());
        }
        std::sort(sortedDeps.begin(), sortedDeps.end(), [](const String& a, const String& b) {
            return codePointCompare(a, b) < 0;
        });
        for (const auto& dep : sortedDeps)
            stream.print(dep);
    }

    stream.print("    Import: ", moduleRecord->importEntries().size(), " entries\n");
    {
        Vector<String> sortedImports;
        for (const auto& pair : moduleRecord->importEntries()) {
            WTF::StringPrintStream line;
            auto& importEntry = pair.value;
            line.print("      import(", importEntry.importName, "), local(", importEntry.localName, "), module(", importEntry.moduleRequest, "), type(", (uint8_t)importEntry.moduleRequestType, "), phase(", modulePhaseName(importEntry.phase), ")");
            // Only a Source entry says what it is: a Single entry that ModuleInfo made SingleTypeScript is a Single entry for JSC's analyzer.
            if (importEntry.type == AbstractModuleRecord::ImportEntryType::Source)
                line.print(" [Source]");
            line.print("\n");
            sortedImports.append(line.toString());
        }
        std::sort(sortedImports.begin(), sortedImports.end(), [](const String& a, const String& b) {
            return codePointCompare(a, b) < 0;
        });
        for (const auto& imp : sortedImports)
            stream.print(imp);
    }

    stream.print("    Export: ", moduleRecord->exportEntries().size(), " entries\n");
    Vector<String> sortedEntries;
    for (const auto& pair : moduleRecord->exportEntries()) {
        WTF::StringPrintStream line;
        auto& exportEntry = pair.value;
        switch (exportEntry.type) {
        case AbstractModuleRecord::ExportEntry::Type::Local:
            line.print("      [Local] ", "export(", exportEntry.exportName, "), local(", exportEntry.localName, ")\n");
            break;

        case AbstractModuleRecord::ExportEntry::Type::Indirect:
            line.print("      [Indirect] ", "export(", exportEntry.exportName, "), import(", exportEntry.importName, "), module(", exportEntry.moduleName, "), type(", (uint8_t)exportEntry.moduleRequestType, ")\n");
            break;

        case AbstractModuleRecord::ExportEntry::Type::Namespace:
            line.print("      [Namespace] ", "export(", exportEntry.exportName, "), module(", exportEntry.moduleName, "), type(", (uint8_t)exportEntry.moduleRequestType, ")\n");
            break;

        case AbstractModuleRecord::ExportEntry::Type::Source:
            line.print("      [Source] ", "export(", exportEntry.exportName, "), module(", exportEntry.moduleName, "), type(", (uint8_t)exportEntry.moduleRequestType, ")\n");
            break;
        }
        sortedEntries.append(line.toString());
    }
    std::sort(sortedEntries.begin(), sortedEntries.end(), [](const String& a, const String& b) {
        return codePointCompare(a, b) < 0;
    });
    for (const auto& entry : sortedEntries)
        stream.print(entry);

    {
        Vector<String> sortedStarExports;
        for (const auto& [moduleName, moduleRequestType] : moduleRecord->starExportEntries()) {
            WTF::StringPrintStream line;
            line.print("      [Star] module(", moduleName.get(), "), type(", (uint8_t)moduleRequestType, ")\n");
            sortedStarExports.append(line.toString());
        }
        std::sort(sortedStarExports.begin(), sortedStarExports.end(), [](const String& a, const String& b) {
            return codePointCompare(a, b) < 0;
        });
        for (const auto& entry : sortedStarExports)
            stream.print(entry);
    }

    stream.print("  -> done\n");

    return stream.toString();
}

}
