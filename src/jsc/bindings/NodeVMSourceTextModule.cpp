#include "NodeVMScriptFetcher.h"
#include "NodeVMSourceTextModule.h"
#include "CodeGenerationFromStrings.h"
#include "NodeVMSyntheticModule.h"

#include "ErrorCode.h"
#include "FormatStackTraceForJS.h"
#include "JSDOMExceptionHandling.h"

#include "wtf/HashSet.h"
#include "wtf/Scope.h"

#include "JavaScriptCore/BuiltinNames.h"
#include "JavaScriptCore/CodeCache.h"
#include "JavaScriptCore/JSModuleEnvironment.h"
#include "JavaScriptCore/JSModuleRecord.h"
#include "JavaScriptCore/JSPromise.h"
#include "JavaScriptCore/JSSourceCode.h"
#include "JavaScriptCore/ModuleAnalyzer.h"
#include "JavaScriptCore/ModuleProgramExecutable.h"
#include "JavaScriptCore/Parser.h"
#include "JavaScriptCore/SourceCodeKey.h"
#include "SharedNative.h"

namespace Bun {
using namespace NodeVM;

NodeVMSourceTextModule* NodeVMSourceTextModule::create(VM& vm, JSGlobalObject* globalObject, ArgList args)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    THROW_AND_RETURN_IF_CODE_GENERATION_FROM_STRINGS_IS_STRICT(globalObject, scope, nullptr);

    JSValue identifierValue = args.at(0);
    if (!identifierValue.isString()) {
        throwArgumentTypeError(*globalObject, scope, 0, "identifier"_s, "Module"_s, "Module"_s, "string"_s);
        return nullptr;
    }

    JSValue contextValue = args.at(1);
    if (contextValue.isUndefined()) {
        contextValue = globalObject;
    } else if (!contextValue.isObject()) {
        throwArgumentTypeError(*globalObject, scope, 1, "context"_s, "Module"_s, "Module"_s, "object"_s);
        return nullptr;
    }

    JSValue sourceTextValue = args.at(2);
    if (!sourceTextValue.isString()) {
        throwArgumentTypeError(*globalObject, scope, 2, "sourceText"_s, "Module"_s, "Module"_s, "string"_s);
        return nullptr;
    }

    JSValue lineOffsetValue = args.at(3);
    if (!lineOffsetValue.isUInt32AsAnyInt()) {
        throwArgumentTypeError(*globalObject, scope, 3, "lineOffset"_s, "Module"_s, "Module"_s, "number"_s);
        return nullptr;
    }

    JSValue columnOffsetValue = args.at(4);
    if (!columnOffsetValue.isUInt32AsAnyInt()) {
        throwArgumentTypeError(*globalObject, scope, 4, "columnOffset"_s, "Module"_s, "Module"_s, "number"_s);
        return nullptr;
    }

    JSValue cachedDataValue = args.at(5);
    WTF::Vector<uint8_t> cachedData;
    if (!cachedDataValue.isUndefined() && !extractCachedData(cachedDataValue, cachedData)) {
        Bun::ERR::INVALID_ARG_INSTANCE(scope, globalObject, "options.cachedData"_s, "Buffer, TypedArray, or DataView"_s, cachedDataValue);
        return nullptr;
    }

    JSValue initializeImportMeta = args.at(6);
    if (!initializeImportMeta.isUndefined() && !initializeImportMeta.isCallable()) {
        throwArgumentTypeError(*globalObject, scope, 6, "options.initializeImportMeta"_s, "Module"_s, "Module"_s, "function"_s);
        return nullptr;
    }

    JSValue moduleWrapper = args.at(7);
    if (!moduleWrapper.isUndefined() && !moduleWrapper.isObject()) {
        throwArgumentTypeError(*globalObject, scope, 7, "moduleWrapper"_s, "Module"_s, "Module"_s, "object"_s);
        return nullptr;
    }

    JSValue dynamicImportCallback = args.at(8);
    if (!dynamicImportCallback.isUndefined() && !dynamicImportCallback.isCallable()) {
        throwArgumentTypeError(*globalObject, scope, 8, "dynamicImportCallback"_s, "Module"_s, "Module"_s, "function"_s);
        return nullptr;
    }

    uint32_t lineOffset = lineOffsetValue.toUInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);
    uint32_t columnOffset = columnOffsetValue.toUInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);

    RefPtr fetcher(NodeVMScriptFetcher::create(vm, dynamicImportCallback, moduleWrapper));

    SourceOrigin sourceOrigin { {}, *fetcher };

    WTF::String sourceText = sourceTextValue.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);

    TextPosition startPosition = providerStartPosition(
        clampOffsetForSource(OrdinalNumber::fromZeroBasedInt(lineOffset), sourceText.length()),
        clampOffsetForSource(OrdinalNumber::fromZeroBasedInt(columnOffset), sourceText.length()));

    Ref<StringSourceProvider> sourceProvider = StringSourceProvider::create(WTF::move(sourceText), sourceOrigin, String {}, SourceTaintedOrigin::Untainted, startPosition, SourceProviderSourceType::Module);

    SourceCode sourceCode(WTF::move(sourceProvider));

    auto* zigGlobalObject = defaultGlobalObject(globalObject);
    WTF::String identifier = identifierValue.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);
    NodeVMSourceTextModule* ptr = new (NotNull, allocateCell<NodeVMSourceTextModule>(vm)) NodeVMSourceTextModule(
        vm, zigGlobalObject->NodeVMSourceTextModuleStructure(), WTF::move(identifier), contextValue,
        WTF::move(sourceCode), moduleWrapper, initializeImportMeta);
    ptr->finishCreation(vm);

    // Like Node, reject an empty cachedData.
    if (cachedDataValue.isUndefined()) {
        return ptr;
    }

    JSGlobalObject* realm = ptr->moduleRealm(globalObject);
    RETURN_IF_EXCEPTION(scope, {});

    // A syntax error wins over rejected cachedData, as in Node.
    ModuleProgramExecutable* executable = ModuleProgramExecutable::tryCreate(realm, ptr->sourceCode());
    if (auto* exception = scope.exception()) [[unlikely]] {
        ensureErrorHasStack(vm, exception->value());
        return nullptr;
    }
    if (!executable) {
        throwSyntaxError(globalObject, scope, "Failed to create cached executable"_s);
        return nullptr;
    }

    // Decoding checks the format and the source key. Linking would need
    // the module's JSModuleEnvironment, which does not exist yet.
    if (RefPtr<CachedBytecode> cachedBytecode = unwrapCachedData(cachedData.span())) {
        LexicallyScopedFeatures lexicallyScopedFeatures = StrictModeLexicallyScopedFeature;
        SourceCodeKey key(ptr->sourceCode(), {}, SourceCodeType::ModuleType, lexicallyScopedFeatures, JSParserScriptMode::Module, DerivedContextType::None, EvalContextType::None, false, {}, std::nullopt);
        if (decodeCodeBlock<UnlinkedModuleProgramCodeBlock>(vm, key, cachedBytecode.releaseNonNull()))
            return ptr;
    }

    throwError(globalObject, scope, ErrorCode::ERR_VM_MODULE_CACHED_DATA_REJECTED, "cachedData buffer was rejected"_s);
    return nullptr;
}

void NodeVMSourceTextModule::destroy(JSCell* cell)
{
    static_cast<NodeVMSourceTextModule*>(cell)->NodeVMSourceTextModule::~NodeVMSourceTextModule();
}

JSModuleRecord* NodeVMSourceTextModule::analyzeSourceText(JSGlobalObject* globalObject, std::unique_ptr<ModuleProgramNode>& node)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSGlobalObject* realm = moduleRealm(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);

    ParserError parserError;

    node = parseRootNode<ModuleProgramNode>(vm, m_sourceCode,
        ImplementationVisibility::Public,
        JSParserBuiltinMode::NotBuiltin,
        StrictModeLexicallyScopedFeature,
        JSParserScriptMode::Module,
        SourceParseMode::ModuleAnalyzeMode,
        parserError);

    if (parserError.isValid()) {
        JSObject* error = parserError.toErrorObject(realm, m_sourceCode);
        ensureErrorHasStack(vm, error);
        throwException(globalObject, scope, error);
        return nullptr;
    }

    ModuleAnalyzer analyzer(globalObject, realm->moduleLoader(), Identifier::fromString(vm, m_identifier), m_sourceCode, AllFeatures);

    RETURN_IF_EXCEPTION(scope, nullptr);
    ASSERT(node != nullptr);

    auto result = analyzer.analyze(*node);
    if (!result) {
        auto [type, message] = result.error();
        throwError(globalObject, scope, ErrorCode::ERR_VM_MODULE_LINK_FAILURE, message);
        return nullptr;
    }
    return *result;
}

JSValue NodeVMSourceTextModule::createModuleRecord(JSGlobalObject* globalObject)
{
    if (m_moduleRequestsArray) {
        return m_moduleRequestsArray.get();
    }

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    std::unique_ptr<ModuleProgramNode> node;
    JSModuleRecord* moduleRecord = analyzeSourceText(globalObject, node);
    RETURN_IF_EXCEPTION(scope, {});

    m_moduleRecord.set(vm, this, moduleRecord);
    m_hasTopLevelAwait = node->features() & AwaitFeature;
    m_moduleRequests.clear();

    const auto& requests = moduleRecord->requestedModules();

    JSArray* requestsArray = constructEmptyArray(globalObject, nullptr, requests.size());
    RETURN_IF_EXCEPTION(scope, {});

    if (requests.isEmpty()) {
        m_moduleRequestsArray.set(vm, this, requestsArray);
        return requestsArray;
    }

    const auto& builtinNames = WebCore::clientData(vm)->builtinNames();
    const Identifier& specifierIdentifier = builtinNames.specifierPublicName();
    const Identifier& attributesIdentifier = builtinNames.attributesPublicName();
    const Identifier& hostDefinedImportTypeIdentifier = builtinNames.hostDefinedImportTypePublicName();

    // JSC dedupes the requests of each phase by specifier and type and keeps the first declaration's, so a declaration's position isn't its request's index.
    std::array<ModuleMap<ImportAttributesListNode*>, static_cast<unsigned>(JSC::ModulePhase::Source) + 1> attributesLists;
    for (StatementNode* statement = node->statements()->firstStatement(); statement; statement = statement->next()) {
        if (!statement->isModuleDeclarationNode() || !static_cast<ModuleDeclarationNode*>(statement)->isImportDeclarationNode())
            continue;
        auto* importDeclaration = static_cast<ImportDeclarationNode*>(statement);
        ImportAttributesListNode* attributesList = importDeclaration->attributesList();
        auto type = ScriptFetchParameters::Type::JavaScript;
        if (attributesList) {
            for (auto [key, value] : attributesList->attributes()) {
                if (key == JSC::Identifiers::typeAtom().impl())
                    type = ScriptFetchParameters::parseType(value).value_or(type);
            }
        }
        // The node keeps its phase to itself. Each binding of a declaration has that phase, and a declaration without bindings is an evaluation phase import.
        auto phase = JSC::ModulePhase::Evaluation;
        if (const auto& specifiers = importDeclaration->specifierList()->specifiers(); !specifiers.isEmpty()) {
            if (auto importEntry = moduleRecord->tryGetImportEntry(specifiers.first()->localName()))
                phase = importEntry->phase;
        }
        attributesLists[static_cast<unsigned>(phase)].add(ModuleMapKey { importDeclaration->moduleName()->moduleName(), type }, attributesList);
    }

    for (unsigned i = 0; i < requests.size(); ++i) {
        const auto& request = requests[i];

        JSString* specifierValue = JSC::jsString(vm, request.m_specifier.string().impl());

        JSObject* requestObject = constructEmptyObject(globalObject, globalObject->objectPrototype(), 3);
        requestObject->putDirect(vm, specifierIdentifier, specifierValue);

        WTF::String attributesTypeString = "unknown"_str;

        WTF::HashMap<WTF::String, WTF::String> attributeMap;
        JSObject* attributesObject = constructEmptyObject(globalObject);

        if (request.m_attributes) {
            JSValue attributesType {};
            switch (request.m_attributes->type()) {
                using AttributeType = decltype(request.m_attributes->type());
                using enum AttributeType;
            case None:
                attributesTypeString = "none"_str;
                attributesType = JSC::jsString(vm, attributesTypeString.impl());
                break;
            case JavaScript:
                attributesTypeString = "javascript"_str;
                attributesType = JSC::jsString(vm, attributesTypeString.impl());
                break;
            case WebAssembly:
                attributesTypeString = "webassembly"_str;
                attributesType = JSC::jsString(vm, attributesTypeString.impl());
                break;
            case JSON:
                attributesTypeString = "json"_str;
                attributesType = JSC::jsString(vm, attributesTypeString.impl());
                break;
            default:
                attributesType = JSC::jsNumber(static_cast<uint8_t>(request.m_attributes->type()));
                break;
            }

            attributeMap.set("type"_s, WTF::move(attributesTypeString));
            Bun::putDirectNamed(vm, attributesObject, "type"_s, attributesType);

            if (const String& hostDefinedImportType = request.m_attributes->hostDefinedImportType(); !hostDefinedImportType.isEmpty()) {
                attributesObject->putDirect(vm, hostDefinedImportTypeIdentifier, JSC::jsString(vm, hostDefinedImportType.impl()));
                attributeMap.set("hostDefinedImportType"_s, hostDefinedImportType);
            }
        }

        if (ImportAttributesListNode* attributesList = attributesLists[static_cast<unsigned>(request.m_phase)].get(ModuleMapKey { request.m_specifier.impl(), request.m_attributes ? request.m_attributes->type() : ScriptFetchParameters::Type::JavaScript })) {
            for (auto [key, value] : attributesList->attributes()) {
                attributeMap.set(String(key), String(value));
                attributesObject->putDirectMayBeIndex(globalObject, Identifier::fromUid(vm, key), JSC::jsString(vm, String(value).releaseImpl()));
                RETURN_IF_EXCEPTION(scope, {});
            }
        }

        requestObject->putDirect(vm, attributesIdentifier, attributesObject);
        Bun::putDirectNamed(vm, requestObject, "phase"_s, JSC::jsNontrivialString(vm, importPhaseName(request.m_phase)));
        addModuleRequest({ request.m_specifier.string(), WTF::move(attributeMap), request.m_phase });
        requestsArray->putDirectIndex(globalObject, i, requestObject);
        RETURN_IF_EXCEPTION(scope, {});
    }

    m_moduleRequestsArray.set(vm, this, requestsArray);
    return requestsArray;
}

void NodeVMSourceTextModule::ensureModuleRecord(JSGlobalObject* globalObject)
{
    if (!m_moduleRecord) {
        createModuleRecord(globalObject);
    }
}

AbstractModuleRecord* NodeVMSourceTextModule::moduleRecord(JSGlobalObject* globalObject)
{
    ensureModuleRecord(globalObject);
    return m_moduleRecord.get();
}

// How Node names what a request asks for: the specifier, and the attributes that select the module.
static void appendModuleCacheKey(MessageBuilder& message, const AbstractModuleRecord::ModuleRequest& request)
{
    message.append("ModuleCacheKey(\""_s, request.m_specifier.string(), "\""_s);
    switch (request.type()) {
    case ScriptFetchParameters::Type::JSON:
        message.append(", {type: json}"_s);
        break;
    case ScriptFetchParameters::Type::WebAssembly:
        message.append(", {type: webassembly}"_s);
        break;
    case ScriptFetchParameters::Type::HostDefined:
        message.append(", {type: "_s, request.m_attributes->hostDefinedImportType(), "}"_s);
        break;
    default:
        break;
    }
    message.append(")"_s);
}

JSValue NodeVMSourceTextModule::link(JSGlobalObject* globalObject, JSArray* specifiers, JSArray* moduleNatives, JSValue scriptFetcher)
{
    const unsigned length = specifiers->getArrayLength();

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (length != moduleNatives->getArrayLength()) {
        Bun::ERR::INVALID_ARG_VALUE(scope, globalObject, "moduleNatives"_s, moduleNatives, "must have the same length as \"specifiers\""_str);
        return {};
    }

    if (m_status != Status::Unlinked) {
        throwError(globalObject, scope, ErrorCode::ERR_VM_MODULE_STATUS, "Module must be unlinked before linking"_s);
        return {};
    }

    JSModuleRecord* record = m_moduleRecord.get();

    // The Link() of an importer already linked this record. It keeps the modules it linked with, as in Node.
    if (record->status() >= JSC::CyclicModuleRecord::Status::Linked) {
        m_linkCalled = true;
        return jsUndefined();
    }

    if (length != 0) {
        const auto& requested = record->requestedModules();

        // As in Node, a source phase request and the other requests of its specifier and type are given the same module; without one they are not compared, and the module that is given last is linked.
        constexpr unsigned noRequest = std::numeric_limits<unsigned>::max();
        JSC::ModuleMap<unsigned> firstRequestOf;
        for (unsigned i = 0; i < length && i < requested.size(); i++) {
            if (requested[i].m_phase == JSC::ModulePhase::Source)
                firstRequestOf.add(JSC::ModuleMapKey { requested[i].m_specifier.impl(), requested[i].type() }, noRequest);
        }
        for (unsigned i = 0; !firstRequestOf.isEmpty() && i < length && i < requested.size(); i++) {
            auto entry = firstRequestOf.find(JSC::ModuleMapKey { requested[i].m_specifier.impl(), requested[i].type() });
            if (entry == firstRequestOf.end())
                continue;
            unsigned first = entry->value;
            if (first == noRequest) {
                entry->value = i;
                continue;
            }
            JSValue moduleNativeValue = moduleNatives->getDirectIndex(globalObject, i);
            RETURN_IF_EXCEPTION(scope, {});
            JSValue firstModuleNativeValue = moduleNatives->getDirectIndex(globalObject, first);
            RETURN_IF_EXCEPTION(scope, {});
            if (moduleNativeValue != firstModuleNativeValue) {
                // The specifier comes from the module's source, so from JS.
                MessageBuilder message;
                message.append("Module request '"_s);
                appendModuleCacheKey(message, requested[i]);
                message.append("' at index "_s, i, " must be linked to the same module requested at index "_s, first);
                throwError(globalObject, scope, ErrorCode::ERR_MODULE_LINK_MISMATCH, message);
                return {};
            }
        }

        for (unsigned i = 0; i < length; i++) {
            JSValue specifierValue = specifiers->getDirectIndex(globalObject, i);
            RETURN_IF_EXCEPTION(scope, {});
            JSValue moduleNativeValue = moduleNatives->getDirectIndex(globalObject, i);
            RETURN_IF_EXCEPTION(scope, {});

            // getDirectIndex returns an empty JSValue for holes; empty passes
            // isCell() with a null cell, so it must be rejected before any use.
            if (specifierValue.isEmpty() || !specifierValue.isString()) {
                Bun::ERR::INVALID_ARG_TYPE(scope, globalObject, "specifiers"_str, "Array<string>"_str, specifierValue.isEmpty() ? jsUndefined() : specifierValue);
                return {};
            }

            WTF::String specifier = specifierValue.toWTFString(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
            NodeVMModule* moduleNative = moduleNativeValue.isEmpty() ? nullptr : dynamicDowncast<NodeVMModule>(moduleNativeValue);
            if (!moduleNative) {
                Bun::ERR::INVALID_THIS(scope, globalObject, "Module"_s);
                return {};
            }
            if (Bun::throwIfOfAnotherThread(globalObject, moduleNative)) [[unlikely]]
                return {};
            AbstractModuleRecord* resolvedRecord = moduleNative->moduleRecord(globalObject);
            RETURN_IF_EXCEPTION(scope, {});

            // innerModuleLinking asserts every visited cyclic record is past
            // Status::New. Records produced by node:vm never go through the
            // loader's continueModuleLoading (which is what flips New ->
            // Unlinked for the whole graph), so do it for each dependency as
            // we wire it in.
            bool isSourcePhase = i < requested.size() && requested[i].m_phase == JSC::ModulePhase::Source;
            if (auto* cyclic = isSourcePhase ? nullptr : dynamicDowncast<JSC::CyclicModuleRecord>(resolvedRecord); cyclic && cyclic->status() == JSC::CyclicModuleRecord::Status::New)
                cyclic->setStatus(JSC::CyclicModuleRecord::Status::Unlinked);

            // specifiers/moduleNatives were built from requestedModules() in
            // [kLink], so the indices line up — pass the original ModuleRequest
            // (specifier + attributes) so a `with { type: "json" }` /
            // HostDefined import ends up in the right (specifier, type) bucket
            // for innerModuleLinking's typed lookup.
            if (i < requested.size()) [[likely]]
                record->setImportedModule(globalObject, requested[i], resolvedRecord);
            else
                record->setImportedModule(globalObject, JSC::AbstractModuleRecord::ModuleRequest { Identifier::fromString(vm, specifier), nullptr, JSC::ModulePhase::Evaluation }, resolvedRecord);
            RETURN_IF_EXCEPTION(scope, {});
            {
                // NodeVMModule::visitChildrenImpl iterates m_resolveCache.values()
                // on the GC thread under cellLock(); take the same lock here so a
                // set()-triggered rehash can't free the bucket array mid-iteration.
                WTF::Locker locker { cellLock() };
                m_resolveCache.set(WTF::move(specifier), WriteBarrier<JSObject> { vm, this, moduleNative });
            }
            RETURN_IF_EXCEPTION(scope, {});
        }
    }

    // CyclicModuleRecord::link asserts every visited record is past
    // Status::New. Records built directly here never go through the loader's
    // continueModuleLoading (which is what flips New -> Unlinked for the
    // graph), so move this one off New manually. The actual record->link()
    // call is deferred to instantiate(): we are inside a recursive [kLink]
    // walk and the parent's loadedModules are not populated yet, so calling
    // innerModuleLinking now would walk into a record whose loadedModules()
    // are still empty (cyclic case).
    if (record->status() == JSC::CyclicModuleRecord::Status::New)
        record->setStatus(JSC::CyclicModuleRecord::Status::Unlinked);

    UNUSED_PARAM(scriptFetcher);
    m_linkCalled = true;
    // Status stays Unlinked: matching Node, only instantiate() flips a
    // SourceTextModule to "linked" (linkRequests() alone must leave the
    // module unlinked, and a failed instantiate() must remain retryable).
    return jsUndefined();
}

// JSC's record->link() walks the whole dependency graph via innerModuleLinking,
// which calls JSModuleLoader::getImportedModule() for every request of every
// reachable record and asserts the request is present in that record's
// loadedModules() (populated by setImportedModule() during link()). When a
// module is linked *and evaluated* from inside the linker callback of a cyclic
// graph, instantiate() can run while a dependency is still mid-link(): its
// loadedModules() is empty, so getImportedModule() would dereference end() —
// an assert in debug, a segfault in release. Pre-walk the graph the same way
// and throw a catchable ERR_VM_MODULE_LINK_FAILURE (matching Node) instead.
//
// The walk is iterative (an explicit worklist) rather than recursive: a deep
// linear import chain has graph depth proportional to its length, and we must
// not add an unguarded native recursion that would overflow the stack before
// record->link()'s own isSafeToRecurse() guard throws a catchable RangeError.
static bool isModuleGraphLinked(AbstractModuleRecord* root, String& missingSpecifier)
{
    WTF::HashSet<AbstractModuleRecord*> visited;
    WTF::Vector<AbstractModuleRecord*, 16> worklist;
    worklist.append(root);

    while (!worklist.isEmpty()) {
        AbstractModuleRecord* record = worklist.takeLast();
        if (!visited.add(record).isNewEntry)
            continue;

        const auto& loaded = record->loadedModules();
        for (const auto& request : record->requestedModules()) {
            // Link() reads the record of a source phase import for its module source, and does not walk into it.
            bool isWalked = request.m_phase != JSC::ModulePhase::Source;
            if (AbstractModuleRecord* dependency = record->prelinkedRequestedModule(request)) {
                if (isWalked)
                    worklist.append(dependency);
                continue;
            }
            auto iter = loaded.find(JSC::ModuleMapKey { request.m_specifier.impl(), request.type() });
            if (iter == loaded.end()) {
                missingSpecifier = request.m_specifier.string();
                return false;
            }
            if (AbstractModuleRecord* dependency = iter->value.m_module.get(); dependency && isWalked)
                worklist.append(dependency);
        }
    }

    return true;
}

// A failed Link() leaves environments, namespace objects and resolved exports on the records that did not link, all
// made for the modules those records had. link() can give such a module other modules, as in Node, so each of them
// starts over with a new record.
void NodeVMSourceTextModule::replaceUnlinkedRecords(JSGlobalObject* globalObject)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    WTF::HashMap<AbstractModuleRecord*, NodeVMSourceTextModule*> modules;
    WTF::Vector<NodeVMSourceTextModule*, 16> worklist;
    worklist.append(this);
    while (!worklist.isEmpty()) {
        NodeVMSourceTextModule* module = worklist.takeLast();
        JSModuleRecord* record = module->m_moduleRecord.get();
        if (!record || record->status() != JSC::CyclicModuleRecord::Status::Unlinked || !modules.add(record, module).isNewEntry)
            continue;
        // Link() does not walk into the module of a source phase import, so it left nothing on that record.
        for (const auto& request : record->requestedModulesToLink()) {
            auto dependency = module->m_resolveCache.find(request.m_specifier.string());
            if (dependency == module->m_resolveCache.end())
                continue;
            if (auto* dependencyModule = dynamicDowncast<NodeVMSourceTextModule>(dependency->value.get()))
                worklist.append(dependencyModule);
        }
    }

    MarkedArgumentBuffer replacedRecords;
    for (auto& [replaced, module] : modules) {
        replacedRecords.append(replaced);
        if (replacedRecords.hasOverflowed()) [[unlikely]] {
            throwOutOfMemoryError(globalObject, scope);
            return;
        }
        std::unique_ptr<ModuleProgramNode> node;
        JSModuleRecord* record = module->analyzeSourceText(globalObject, node);
        RETURN_IF_EXCEPTION(scope, );
        record->setStatus(JSC::CyclicModuleRecord::Status::Unlinked);
        module->m_moduleRecord.set(vm, module, record);
    }

    for (auto& [replaced, module] : modules) {
        for (const auto& request : replaced->loadedModules().values()) {
            AbstractModuleRecord* imported = request.m_module.get();
            if (!imported)
                continue;
            if (NodeVMSourceTextModule* importedModule = modules.get(imported))
                imported = importedModule->m_moduleRecord.get();
            module->m_moduleRecord->setImportedModule(globalObject, request, imported);
            RETURN_IF_EXCEPTION(scope, );
        }
    }
}

JSValue NodeVMSourceTextModule::instantiate(JSGlobalObject* globalObject)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSModuleRecord* record = m_moduleRecord.get();
    if (!record)
        return jsUndefined();

    if (!m_linkCalled) {
        throwError(globalObject, scope, ErrorCode::ERR_VM_MODULE_LINK_FAILURE, "module is not linked"_s);
        return {};
    }

    JSGlobalObject* callerGlobalObject = globalObject;
    NodeVMGlobalObject* nodeVmGlobalObject = getGlobalObjectFromContext(globalObject, m_context.get(), false);
    RETURN_IF_EXCEPTION(scope, {});
    if (nodeVmGlobalObject)
        globalObject = nodeVmGlobalObject;

    String missingSpecifier;
    if (!isModuleGraphLinked(record, missingSpecifier)) {
        // The specifier comes from the module's source, so from JS.
        MessageBuilder message;
        message.append("request for '"_s, missingSpecifier, "' is not in cache"_s);
        throwError(globalObject, scope, ErrorCode::ERR_VM_MODULE_LINK_FAILURE, message);
        return {};
    }

    // A record that never went through link() (e.g. a module with no
    // dependencies instantiated directly) is still Status::New; record->link
    // asserts the record is past New, and only the loader's
    // continueModuleLoading would normally flip it.
    if (record->status() == JSC::CyclicModuleRecord::Status::New)
        record->setStatus(JSC::CyclicModuleRecord::Status::Unlinked);

    record->link(globalObject, nullptr);
    if (JSC::Exception* exception = scope.exception()) [[unlikely]] {
        if (!scope.tryClearException())
            return {};
        replaceUnlinkedRecords(callerGlobalObject);
        RETURN_IF_EXCEPTION(scope, {});
        ensureErrorHasStack(vm, exception->value());
        scope.throwException(globalObject, exception);
        return {};
    }

    status(Status::Linked);
    propagateLinked();
    return jsUndefined();
}

RefPtr<CachedBytecode> NodeVMSourceTextModule::bytecode(JSGlobalObject* globalObject)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (!m_bytecode) {
        m_bytecode = getBytecode(globalObject, SourceCodeType::ModuleType, m_sourceCode);
        if (!m_bytecode) {
            throwSyntaxError(globalObject, scope, "Failed to create cached data"_s);
            return nullptr;
        }
    }

    return m_bytecode;
}

JSUint8Array* NodeVMSourceTextModule::cachedData(JSGlobalObject* globalObject)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (!m_cachedBytecodeBuffer) {
        RefPtr<CachedBytecode> cachedBytecode = bytecode(globalObject);
        RETURN_IF_EXCEPTION(scope, nullptr);
        // getBytecode can return null without throwing (serialization failure).
        if (!cachedBytecode) [[unlikely]] {
            throwVMError(globalObject, scope, "createCachedData failed"_s);
            return nullptr;
        }
        JSUint8Array* buffer = createCachedDataBuffer(globalObject, cachedBytecode->span());
        RETURN_IF_EXCEPTION(scope, nullptr);
        m_cachedBytecodeBuffer.set(vm, this, buffer);
    }

    return m_cachedBytecodeBuffer.get();
}

void NodeVMSourceTextModule::initializeImportMeta(JSGlobalObject* globalObject)
{
    if (!m_initializeImportMeta || !m_initializeImportMeta.get().isCallable()) {
        return;
    }

    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSModuleEnvironment* moduleEnvironment = m_moduleRecord->moduleEnvironmentMayBeNull();
    ASSERT(moduleEnvironment != nullptr);

    JSValue metaValue = moduleEnvironment->get(globalObject, JSC::Identifiers::metaPrivateName());
    scope.assertNoExceptionExceptTermination();
    RETURN_IF_EXCEPTION(scope, );
    if (!metaValue || !metaValue.isObject()) {
        return;
    }

    CallData callData = JSC::getCallData(m_initializeImportMeta.get());

    MarkedArgumentBuffer args;
    args.append(metaValue);
    args.append(m_moduleWrapper.get());

    scope.release();
    JSC::call(globalObject, m_initializeImportMeta.get(), callData, jsUndefined(), args);
}

JSObject* NodeVMSourceTextModule::createPrototype(VM& vm, JSGlobalObject* globalObject)
{
    return NodeVMModulePrototype::create(vm, NodeVMModulePrototype::createStructure(vm, globalObject, globalObject->objectPrototype()));
}

template<typename Visitor>
void NodeVMSourceTextModule::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    auto* vmModule = uncheckedDowncast<NodeVMSourceTextModule>(cell);
    ASSERT_GC_OBJECT_INHERITS(vmModule, info());
    Base::visitChildren(vmModule, visitor);

    visitor.append(vmModule->m_moduleRecord);
    visitor.append(vmModule->m_moduleRequestsArray);
    visitor.append(vmModule->m_cachedBytecodeBuffer);
    visitor.append(vmModule->m_initializeImportMeta);
    NodeVMScriptFetcher::visitSource(visitor, vmModule->m_sourceCode);
}

DEFINE_VISIT_CHILDREN(NodeVMSourceTextModule);

const JSC::ClassInfo NodeVMSourceTextModule::s_info = { "NodeVMSourceTextModule"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(NodeVMSourceTextModule) };

} // namespace Bun
