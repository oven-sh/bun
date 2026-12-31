/*
 * Copyright (C) 2015-2021, 2026 Apple Inc. All rights reserved.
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

#include "config.h"
#include "JSModuleLoader.h"

#if ENABLE(AOT)
#include "AOTModuleRecord.h"
#endif
#include "ProgramExecutable.h"

#include "BuiltinNames.h"
#include "Completion.h"
#include "GlobalObjectMethodTable.h"
#include "JSCInlines.h"
#include "JSMicrotask.h"
#include "JSModuleNamespaceObject.h"
#include "JSModuleRecord.h"
#include "JSPromise.h"
#include "JSSourceCode.h"
#include "JSWebAssembly.h"
#include "Microtask.h"
#include "ModuleAnalyzer.h"
#include "ModuleGraphWalk.h"
#include "ModuleLoadingContext.h"
#include "ModuleRegistryEntry.h"
#include "Nodes.h"
#include "ObjectConstructor.h"
#include "Parser.h"
#include "ParserError.h"
#include "Symbol.h"
#include "SyntheticModuleRecord.h"
#include "TopExceptionScope.h"
#include "VMTrapsInlines.h"
#include "WeakInlines.h"
#include <wtf/Scope.h>
#include <wtf/SetForScope.h>
#include <wtf/text/MakeString.h>

namespace JSC {

namespace JSModuleLoaderInternal {
static constexpr unsigned maximumResolutionFailures = 128;
}

static Identifier jsValueToSpecifier(JSGlobalObject* globalObject, JSValue value)
{
    if (value.isSymbol())
        return Identifier::fromUid(uncheckedDowncast<Symbol>(value)->privateName());
    ASSERT(value.isString());
    return asString(value)->toIdentifier(globalObject);
}

bool JSModuleLoader::isFetchError(JSGlobalObject* globalObject, ErrorInstance* error)
{
    return error->hasOwnProperty(globalObject, Identifiers::moduleFetchFailureKindPrivateName());
}

// Web Platform Tests requires that import() promises reject with difference error object instances for fetch errors.
// It also requires that errors be cached. To satisfy both requirements, it's necessary to duplicate errors.
ErrorInstance* JSModuleLoader::duplicateTypeError(JSGlobalObject* globalObject, ErrorInstance* error)
{
    ASSERT(error);

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* copy = uncheckedDowncast<ErrorInstance>(createTypeErrorCopy(globalObject, error));
    RETURN_IF_EXCEPTION(scope, nullptr);

    auto copyField = [&](const Identifier& name) -> bool {
        if (JSValue value = error->getDirect(vm, name)) {
            copy->putDirect(vm, name, value);
            RETURN_IF_EXCEPTION(scope, false);
        }

        return true;
    };

    const BuiltinNames& names = BuiltinNames::singleton();

    if (!copyField(names.moduleFetchFailureKindPrivateName()))
        return nullptr;

    if (!copyField(names.moduleFailureModuleRecordPrivateName()))
        return nullptr;

    if (!copyField(names.moduleFailureModuleKeyPrivateName()))
        return nullptr;

    if (!copyField(names.moduleFailureModuleTypePrivateName()))
        return nullptr;

    if (!copyField(names.moduleFailureKindPrivateName()))
        return nullptr;

    return copy;
}

ErrorInstance* JSModuleLoader::duplicateError(JSGlobalObject* globalObject, ErrorInstance* error)
{
    ASSERT(error);

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (error->errorType() == ErrorType::TypeError)
        RELEASE_AND_RETURN(scope, JSModuleLoader::duplicateTypeError(globalObject, error));

    String message = error->sanitizedMessageString(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);

    ErrorInstance* out = ErrorInstance::create(globalObject, message.releaseImpl(), error->errorType(), { }, { }, { });
    RETURN_IF_EXCEPTION(scope, nullptr);

    auto copyField = [&](const Identifier& name) -> bool {
        if (JSValue value = error->getDirect(vm, name)) {
            out->putDirect(vm, name, value);
            RETURN_IF_EXCEPTION(scope, false);
        }
        return true;
    };

    const BuiltinNames& names = BuiltinNames::singleton();

    if (!copyField(names.moduleFetchFailureKindPrivateName()))
        return nullptr;

    if (!copyField(names.moduleFailureModuleRecordPrivateName()))
        return nullptr;

    if (!copyField(names.moduleFailureModuleKeyPrivateName()))
        return nullptr;

    if (!copyField(names.moduleFailureModuleTypePrivateName()))
        return nullptr;

    if (!copyField(names.moduleFailureKindPrivateName()))
        return nullptr;

    return out;
}

ErrorInstance* JSModuleLoader::maybeDuplicateFetchError(JSGlobalObject* globalObject, ErrorInstance* error)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (error->hasOwnProperty(globalObject, Identifiers::moduleFetchFailureKindPrivateName())) {
        error = JSModuleLoader::duplicateError(globalObject, error);
        RETURN_IF_EXCEPTION(scope, nullptr);
    }

    RELEASE_AND_RETURN(scope, error);
}

JSModuleLoader::ModuleFailure::ModuleFailure(AbstractModuleRecord* source, ScriptFetchParameters::Type type, Kind kind)
    : m_source(source)
    , m_key(source->moduleKey())
    , m_type(type)
    , m_kind(kind)
{
}

JSModuleLoader::ModuleFailure::ModuleFailure(Identifier key, ScriptFetchParameters::Type type, Kind kind)
    : m_source(nullptr)
    , m_key(WTF::move(key))
    , m_type(type)
    , m_kind(kind)
{
}

bool JSModuleLoader::ModuleFailure::isEvaluationError(const Identifier& expectedSpecifier, ScriptFetchParameters::Type expectedType) const
{
    return m_kind == ModuleFailure::Kind::Evaluation || (!m_key.isNull() && m_key != expectedSpecifier) || (m_type != ScriptFetchParameters::None && m_type != expectedType);
}

JSModuleLoader::ModuleFailure::operator bool() const
{
    return m_source != nullptr || !m_key.isNull() || m_type != ScriptFetchParameters::Type::None || m_kind != ModuleFailure::Kind::Unknown;
}

JSModuleLoader::ModuleFailure JSModuleLoader::getErrorInfo(JSGlobalObject* globalObject, ErrorInstance* error)
{
    VM& vm = globalObject->vm();
    JSModuleLoader::ModuleFailure failure;
    if (JSValue sourceValue = error->getDirect(vm, Identifiers::moduleFailureModuleRecordPrivateName()))
        failure.m_source = dynamicDowncast<AbstractModuleRecord>(sourceValue);
    if (JSValue keyValue = error->getDirect(vm, Identifiers::moduleFailureModuleKeyPrivateName()))
        failure.m_key = jsValueToSpecifier(globalObject, keyValue);
    if (JSValue typeValue = error->getDirect(vm, Identifiers::moduleFailureModuleTypePrivateName()))
        failure.m_type = static_cast<ScriptFetchParameters::Type>(typeValue.asInt32());
    if (JSValue kindValue = error->getDirect(vm, Identifiers::moduleFailureKindPrivateName()))
        failure.m_kind = static_cast<JSModuleLoader::ModuleFailure::Kind>(kindValue.asInt32());
    return failure;
}

void JSModuleLoader::attachErrorInfo(JSGlobalObject* globalObject, ErrorInstance* error, AbstractModuleRecord* source, const Identifier& key, ScriptFetchParameters::Type type, JSModuleLoader::ModuleFailure::Kind kind)
{
    VM& vm = globalObject->vm();
    if (source)
        error->putDirect(vm, Identifiers::moduleFailureModuleRecordPrivateName(), source);
    if (!key.isNull())
        error->putDirect(vm, Identifiers::moduleFailureModuleKeyPrivateName(), identifierToJSValue(vm, key));
    if (type != ScriptFetchParameters::Type::None)
        error->putDirect(vm, Identifiers::moduleFailureModuleTypePrivateName(), jsNumber(std::to_underlying(type)));
    if (kind != JSModuleLoader::ModuleFailure::Kind::Unknown)
        error->putDirect(vm, Identifiers::moduleFailureKindPrivateName(), jsNumber(std::to_underlying(kind)));
}

bool JSModuleLoader::attachErrorInfo(JSGlobalObject* globalObject, Exception* exception, AbstractModuleRecord* source, const Identifier& key, ScriptFetchParameters::Type type, ModuleFailure::Kind kind)
{
    if (auto* error = dynamicDowncast<ErrorInstance>(exception->value())) {
        attachErrorInfo(globalObject, error, source, key, type, kind);
        return true;
    }
    return false;
}

bool JSModuleLoader::attachErrorInfo(JSGlobalObject* globalObject, ThrowScope& scope, AbstractModuleRecord* source, const Identifier& key, ScriptFetchParameters::Type type, ModuleFailure::Kind kind)
{
    if (Exception* exception = scope.exception())
        return attachErrorInfo(globalObject, exception, source, key, type, kind);
    return false;
}

const ClassInfo JSModuleLoader::s_info = { "ModuleLoader"_s, nullptr, nullptr, nullptr, CREATE_METHOD_TABLE(JSModuleLoader) };

JSModuleLoader::JSModuleLoader(VM& vm, Structure* structure, JSScope* moduleScope)
    : JSCell(vm, structure)
    , m_moduleScope(moduleScope, WriteBarrierEarlyInit)
{
}

JSModuleLoader* JSModuleLoader::create(JSGlobalObject* globalObject, VM& vm, JSScope* moduleScope)
{
    return create(globalObject, vm, vm.moduleLoaderStructure.get(), moduleScope);
}

void JSModuleLoader::destroy(JSCell* cell)
{
    SUPPRESS_MEMORY_UNSAFE_CAST auto* thisObject = static_cast<JSModuleLoader*>(cell);
    thisObject->JSModuleLoader::~JSModuleLoader();
}

void JSModuleLoader::finishCreation(JSGlobalObject* globalObject, VM& vm)
{
    Base::finishCreation(vm);
    ASSERT(inherits(info()));
    // JSModuleRecord::getOrMakeExecutable and CodeCache rely on this shape.
    for (JSScope* scope = moduleScope(); scope != globalObject->globalLexicalEnvironment(); scope = scope->next())
        RELEASE_ASSERT(scope && scope->type() == LexicalEnvironmentType);
}

template<typename Visitor>
void JSModuleLoader::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    JSModuleLoader* thisObject = uncheckedDowncast<JSModuleLoader>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);
    visitor.append(thisObject->m_moduleScope);
#if USE(BUN_JSC_ADDITIONS)
    visitor.append(thisObject->m_asyncContext);
#endif
    Locker locker { thisObject->cellLock() };
    auto moduleMapValues = thisObject->m_moduleMap.values();
    visitor.append(moduleMapValues.begin(), moduleMapValues.end());
    for (auto& failure : thisObject->m_resolutionFailures.values())
        visitor.append(failure.error);
    for (auto& [key, loadedModule] : thisObject->m_loadedModules)
        visitor.append(loadedModule.m_module);
#if USE(BUN_JSC_ADDITIONS)
    visitor.append(thisObject->m_prelinkedRecords.begin(), thisObject->m_prelinkedRecords.end());
#endif
}

DEFINE_VISIT_CHILDREN(JSModuleLoader);

// ------------------------------ Functions --------------------------------

static String printableModuleKey(JSGlobalObject* globalObject, JSValue key)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    if (key.isString() || key.isSymbol()) {
        auto propertyName = key.toPropertyKey(globalObject);
        scope.assertNoExceptionExceptTermination(); // This is OK since this function is just for debugging purpose.
        return propertyName.impl();
    }
    return Identifiers::emptyIdentifier().impl();
}

JSArray* JSModuleLoader::dependencyKeysIfEvaluated(JSGlobalObject* globalObject, const String& key)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    Identifier ident = Identifier::fromString(vm, key);

    auto iter = m_moduleMap.find({ ident.impl(), ScriptFetchParameters::Type::JavaScript });

    if (iter == m_moduleMap.end())
        iter = m_moduleMap.find({ ident.impl(), ScriptFetchParameters::Type::WebAssembly });

    if (iter == m_moduleMap.end())
        RELEASE_AND_RETURN(scope, nullptr);

    ModuleRegistryEntry* entry = iter->value.get();
    AbstractModuleRecord* record = entry->record();

    if (record == nullptr)
        RELEASE_AND_RETURN(scope, nullptr);

    if (auto status = entry->status(); status != ModuleRegistryEntry::Status::Fetched && status != ModuleRegistryEntry::Status::EvaluationFailed)
        RELEASE_AND_RETURN(scope, nullptr);

    if (auto* cyclic = dynamicDowncast<CyclicModuleRecord>(record); cyclic && cyclic->status() != CyclicModuleRecord::Status::Evaluated)
        RELEASE_AND_RETURN(scope, nullptr);

    const Vector<AbstractModuleRecord::ModuleRequest>& requests = record->requestedModules();

    JSArray* array = constructEmptyArray(globalObject, nullptr, requests.size());
    RETURN_IF_EXCEPTION(scope, nullptr);

    for (unsigned index = 0; const AbstractModuleRecord::ModuleRequest& request : requests) {
        Identifier resolved = resolve(globalObject, request.m_specifier, ident, nullptr, /* useImportMap */ true);
        RETURN_IF_EXCEPTION(scope, nullptr);
        array->putDirectIndex(globalObject, index++, identifierToJSValue(vm, resolved));
        RETURN_IF_EXCEPTION(scope, nullptr);
    }

    RELEASE_AND_RETURN(scope, array);
}

void JSModuleLoader::provideFetch(JSGlobalObject* globalObject, const Identifier& key, ScriptFetchParameters::Type type, SourceCode&& sourceCode)
{
    ModuleRegistryEntry* entry = ensureRegistered(globalObject, key, type);
    if (entry->status() == ModuleRegistryEntry::Status::New)
        entry->provideFetch(globalObject, WTF::move(sourceCode)); // can throw
}

void JSModuleLoader::provideFetch(JSGlobalObject* globalObject, const Identifier& key, ScriptFetchParameters::Type type, JSValue moduleData)
{
    ModuleRegistryEntry* entry = ensureRegistered(globalObject, key, type);
    if (entry->status() == ModuleRegistryEntry::Status::New)
        entry->provideFetch(globalObject, moduleData); // can throw
}

#if USE(BUN_JSC_ADDITIONS)
// Settles the fetch promise of an entry whose asynchronous fetch is still in flight by running the embedder's fetch
// again while a synchronous load is active. fetchPromise was already pipeFrom()'d by the asynchronous path, which set
// isFirstResolvingFunctionCalledFlag, so this uses the unguarded fulfill/reject. The ModuleRegistryFetchSettled
// reaction on fetchPromise lands on the synchronous queue and drives the rest of the chain.
void JSModuleLoader::fetchSynchronously(JSGlobalObject* globalObject, JSPromise* fetchPromise, const Identifier& key, const String& referrer, RefPtr<ScriptFetchParameters>&& parameters, RefPtr<ScriptFetcher>&& scriptFetcher)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    ASSERT(vm.m_synchronousModuleQueue);
    ASSERT(fetchPromise->status() == JSPromise::Status::Pending);

    JSPromise* promise = nullptr;
#if ENABLE(AOT)
    // This repeats a fetch that the host already allowed, so a compiled module must resolve the same way it did the first time.
    if (vm.hasCompiledCode()) {
        BitVector savedHostRequests = AOT::ModuleRecord::willRefetchFromHost(globalObject);
        promise = fetch(globalObject, identifierToJSValue(vm, key), referrer, WTF::move(parameters), WTF::move(scriptFetcher));
        AOT::ModuleRecord::didRefetchFromHost(globalObject, savedHostRequests);
    } else
#endif
        promise = fetch(globalObject, identifierToJSValue(vm, key), referrer, WTF::move(parameters), WTF::move(scriptFetcher));
    RETURN_IF_EXCEPTION(scope, void());
    if (promise->status() == JSPromise::Status::Fulfilled)
        fetchPromise->fulfillPromise(vm, promise->result());
    else if (promise->status() == JSPromise::Status::Rejected)
        fetchPromise->rejectPromise(vm, promise->result());
}
#endif

JSPromise* JSModuleLoader::loadModule(JSGlobalObject* globalObject, const Identifier& specifier, RefPtr<ScriptFetchParameters> parameters, RefPtr<ScriptFetcher> scriptFetcher, OptionSet<ModuleLoadFlag> flags, int64_t referrerAsyncOrder, const String& referrer, AbstractModuleRecord* providedRecord, ModulePhase phase)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSPromise* promise = nullptr;

    ScriptFetchParameters::Type type = parameters ? parameters->type() : ScriptFetchParameters::Type::JavaScript;
#if USE(BUN_JSC_ADDITIONS)
    // Preserve the caller's ScriptFetchParameters (HostDefined data) into the loading context
    // before `parameters` is moved into fetch() below.
    RefPtr<ScriptFetchParameters> contextParameters = parameters ? parameters : ScriptFetchParameters::create(type);
#endif

    if (ModuleRegistryEntry* entry = getRegisteredMayBeNull(specifier, type)) {
#if USE(BUN_JSC_ADDITIONS)
        if (phase != ModulePhase::Source)
            entry->setIsRequestedAtSourcePhaseOnly(false);
#endif
        if (entry->fetchError())
            removeFailedFetchEntry(entry);
        else {
            // The source phase comes before linking and evaluation, so errors from these do not matter to it once the module has a record.
            if (phase == ModulePhase::Source && entry->record())
                RELEASE_AND_RETURN(scope, entry->ensureModulePromise(globalObject));

            JSValue error = entry->error(globalObject);
            RETURN_IF_EXCEPTION(scope, nullptr);
            if (error)
                return JSPromise::rejectedPromise(globalObject, error);

            if (entry->status() != ModuleRegistryEntry::Status::New) {
#if ENABLE(AOT)
                // A registry hit never reaches the host, so the AOT runtime checks access here.
                if (vm.hasCompiledCode() && !providedRecord && this == globalObject->moduleLoader() && (!entry->record() || dynamicDowncast<AOT::ModuleRecord>(entry->record()))) {
                    AOT::ModuleRecord::checkAccessOnRegistryHit(globalObject, specifier, referrer);
                    RETURN_IF_EXCEPTION(scope, nullptr);
                }
#endif
                promise = entry->ensureFetchPromise(globalObject);
#if USE(BUN_JSC_ADDITIONS)
                // require(esm) of a module whose fetch an import already started.
                if (vm.synchronousModuleQueue() && entry->status() == ModuleRegistryEntry::Status::Fetching && promise->status() == JSPromise::Status::Pending) {
                    fetchSynchronously(globalObject, promise, specifier, referrer, parameters.copyRef(), scriptFetcher.copyRef());
                    RETURN_IF_EXCEPTION(scope, nullptr);
                }
#endif
            }
        }
    }

    if (!promise && providedRecord) {
        promise = JSPromise::create(vm, globalObject->promiseStructure());
        promise->fulfill(vm, providedRecord);
    }
    if (!promise) {
        promise = fetch(globalObject, identifierToJSValue(vm, specifier), referrer, WTF::move(parameters), scriptFetcher);
        RETURN_IF_EXCEPTION(scope, nullptr);
    }

#if USE(BUN_JSC_ADDITIONS)
    AbstractModuleRecord::ModuleRequest request { specifier, WTF::move(contextParameters), phase };
#else
    AbstractModuleRecord::ModuleRequest request { specifier, ScriptFetchParameters::create(type), phase };
#endif
    auto* context = ModuleLoadingContext::create(vm, this, request, WTF::move(scriptFetcher), flags, referrerAsyncOrder);

    JSPromise* intermediatePromise = JSPromise::create(vm, globalObject->promiseStructure());
    intermediatePromise->markAsHandled();
    promise->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::ModuleLoadTopSettled, intermediatePromise, context);

    JSPromise* resultPromise = JSPromise::create(vm, globalObject->promiseStructure());
    resultPromise->markAsHandled();
    intermediatePromise->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::ModuleLoadTopRejected, resultPromise, context);

    return resultPromise;
}

JSPromise* JSModuleLoader::linkAndEvaluateModule(JSGlobalObject* globalObject, const Identifier& moduleKey, RefPtr<ScriptFetchParameters> parameters, RefPtr<ScriptFetcher> scriptFetcher)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    ScriptFetchParameters::Type type = parameters ? parameters->type() : ScriptFetchParameters::Type::JavaScript;
    ModuleRegistryEntry* entry = ensureRegistered(globalObject, moduleKey, type);
    RETURN_IF_EXCEPTION(scope, nullptr);

    AbstractModuleRecord* record = entry->record();
    ASSERT(record);

    JSValue error = entry->error(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);
    if (error) {
        scope.throwException(globalObject, error);
        return nullptr;
    }

    record->link(globalObject, WTF::move(scriptFetcher));
    if (Exception* exception = scope.exception()) {
        attachErrorInfo(globalObject, scope, record, entry->key(), entry->moduleType(), ModuleFailure::Kind::Instantiation);
        entry->setInstantiationError(globalObject, exception->value());
        if (auto* cyclic = dynamicDowncast<CyclicModuleRecord>(record))
            cyclic->setEvaluationError(vm, exception->value());
        return nullptr;
    }

    JSPromise* promise = record->evaluate(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);

    error = entry->error(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);
    if (error) {
        // At this point, the promise exists but won't be returned. However, it will be rejected later.
        // To prevent an unhandled promise rejection error, we have to explicitly mark the promise as handled.
        promise->markAsHandled();
        scope.throwException(globalObject, error);
        return nullptr;
    }

    return promise;
}

// The referrer of a module fetch is the referring script's base URL, i.e. its module key. An inline
// module's key is a Symbol: it has no URL of its own, so we return the empty string and let the host
// substitute its base URL. A null key means there is no referring script at all.
static String moduleReferrer(const Identifier& referrerKey)
{
    if (referrerKey.isSymbol())
        return emptyString();
    return referrerKey.string();
}

JSPromise* JSModuleLoader::requestImportModule(JSGlobalObject* globalObject, const Identifier& moduleName, const Identifier& referrer, RefPtr<ScriptFetchParameters> parameters, RefPtr<ScriptFetcher> scriptFetcher, ModulePhase phase, int64_t referrerAsyncOrder)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    Identifier resolved = resolve(globalObject, moduleName, referrer, scriptFetcher, /* useImportMap */ true);
    RETURN_IF_EXCEPTION(scope, nullptr);

    RELEASE_AND_RETURN(scope, requestImportModuleForKey(globalObject, resolved, referrer, WTF::move(parameters), WTF::move(scriptFetcher), phase, referrerAsyncOrder));
}

JSPromise* JSModuleLoader::requestImportModuleForKey(JSGlobalObject* globalObject, const Identifier& resolvedKey, const Identifier& referrer, RefPtr<ScriptFetchParameters> parameters, RefPtr<ScriptFetcher> scriptFetcher, ModulePhase phase, int64_t referrerAsyncOrder, AbstractModuleRecord* providedRecord, JSPromise* resultPromise)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    OptionSet<ModuleLoadFlag> flags { ModuleLoadFlag::Evaluate, ModuleLoadFlag::Dynamic };
    // Per "fetch an import() module script graph", the referring script's base URL is the fetch's referrer.
    JSPromise* promise = loadModule(globalObject, resolvedKey, WTF::move(parameters), WTF::move(scriptFetcher), flags, referrerAsyncOrder, moduleReferrer(referrer), providedRecord, phase);
    RETURN_IF_EXCEPTION(scope, nullptr);

    if (!resultPromise)
        resultPromise = JSPromise::create(vm, globalObject->promiseStructure());
    resultPromise->markAsHandled();
    promise->performPromiseThenWithInternalMicrotask(vm, phase == ModulePhase::Source ? InternalMicrotask::ImportModuleSource : InternalMicrotask::ImportModuleNamespace, resultPromise, jsUndefined());

    return resultPromise;
}

// https://html.spec.whatwg.org/multipage/webappapis.html#module-type-allowed
static bool moduleTypeIsAllowed(JSGlobalObject* globalObject, ScriptFetchParameters::Type type)
{
    switch (type) {
    case ScriptFetchParameters::JavaScript:
    case ScriptFetchParameters::WebAssembly:
    case ScriptFetchParameters::JSON:
    case ScriptFetchParameters::Text:
    case ScriptFetchParameters::None:
        return true;

    default:
        if (globalObject->globalObjectMethodTable()->moduleTypeIsAllowed)
            return globalObject->globalObjectMethodTable()->moduleTypeIsAllowed(type);

#if USE(BUN_JSC_ADDITIONS)
        // A HostDefined type is one the host said it handles (ScriptFetchParameters::parseType), so without a
        // moduleTypeIsAllowed hook the host's module loader decides, as it did before the hook existed.
        if (type == ScriptFetchParameters::HostDefined)
            return true;
#endif
        return false;
    };
}

// The error is the promise import() returns for a module type the environment does not allow.
std::expected<RefPtr<ScriptFetchParameters>, JSPromise*> JSModuleLoader::fetchParametersFromImportOptions(JSGlobalObject* globalObject, JSValue options)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto attributes = retrieveImportAttributesFromDynamicImportOptions(globalObject, options, { Identifiers::typeAtom().impl() });
    RETURN_IF_EXCEPTION(scope, makeUnexpected<JSPromise*>(nullptr));

    auto type = retrieveTypeImportAttribute(globalObject, attributes);
    RETURN_IF_EXCEPTION(scope, makeUnexpected<JSPromise*>(nullptr));

    if (type && !moduleTypeIsAllowed(globalObject, *type)) {
        auto* promise = JSPromise::create(vm, globalObject->promiseStructure());
        promise->reject(vm, createTypeError(globalObject, "Module type not supported by environment"_s));
        RELEASE_AND_RETURN(scope, makeUnexpected(promise));
    }

    RefPtr<ScriptFetchParameters> fetchParams;
    if (type) {
#if USE(BUN_JSC_ADDITIONS)
        if (type.value() == ScriptFetchParameters::Type::HostDefined)
            fetchParams = ScriptFetchParameters::create(attributes.get(Identifiers::typeAtom().impl()));
        else
#endif
            fetchParams = ScriptFetchParameters::create(type.value());
    }
#if USE(BUN_JSC_ADDITIONS)
    if (!attributes.isEmpty()) {
        // The attributes map is per-request state: never set it on a shared per-type instance.
        if (!fetchParams || fetchParams->type() != ScriptFetchParameters::Type::HostDefined)
            fetchParams = ScriptFetchParameters::createUnique(fetchParams ? fetchParams->type() : ScriptFetchParameters::Type::None);
        fetchParams->setAttributes(WTF::move(attributes));
    }
#endif
    return fetchParams;
}

JSPromise* JSModuleLoader::importModule(JSGlobalObject* globalObject, JSString* moduleName, JSValue parameters, const SourceOrigin& referrer, ModulePhase phase)
{
    dataLogLnIf(Options::dumpModuleLoadingState(), "Loader [import] ", printableModuleKey(globalObject, moduleName));

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto fetchParams = fetchParametersFromImportOptions(globalObject, parameters);
    RETURN_IF_EXCEPTION(scope, nullptr);
    if (!fetchParams)
        return fetchParams.error();

    if (globalObject->globalObjectMethodTable()->moduleLoaderImportModule)
        RELEASE_AND_RETURN(scope, globalObject->globalObjectMethodTable()->moduleLoaderImportModule(globalObject, this, moduleName, WTF::move(*fetchParams), referrer, phase));

    auto* promise = JSPromise::create(vm, globalObject->promiseStructure());
    auto moduleNameString = moduleName->value(globalObject);
    RETURN_IF_EXCEPTION(scope, promise->rejectWithCaughtException(vm, scope));

    scope.release();
    promise->reject(vm, createError(globalObject, makeString("Could not import the module '"_s, moduleNameString->get(), "'."_s).impl()));
    return promise;
}

Identifier JSModuleLoader::resolve(JSGlobalObject* globalObject, JSValue name, JSValue referrer, RefPtr<ScriptFetcher> scriptFetcher, bool useImportMap)
{
    dataLogLnIf(Options::dumpModuleLoadingState(), "Loader [resolve] ", printableModuleKey(globalObject, name));

    if (globalObject->globalObjectMethodTable()->moduleLoaderResolve)
        return globalObject->globalObjectMethodTable()->moduleLoaderResolve(globalObject, this, name, referrer, WTF::move(scriptFetcher), useImportMap);
    return name.toPropertyKey(globalObject);
}

Identifier JSModuleLoader::resolve(JSGlobalObject* globalObject, const Identifier& name, const Identifier& referrer, RefPtr<ScriptFetcher> scriptFetcher, bool useImportMap)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue nameValue = name.isSymbol() || name.isNull() ? jsUndefined() : jsString(vm, name.string().impl());
    RETURN_IF_EXCEPTION(scope, { });

    JSValue referrerValue = referrer.isSymbol() || referrer.isNull() ? jsUndefined() : jsString(vm, referrer.string().impl());
    RETURN_IF_EXCEPTION(scope, { });

    RELEASE_AND_RETURN(scope, resolve(globalObject, nameValue, referrerValue, WTF::move(scriptFetcher), useImportMap));
}

JSPromise* JSModuleLoader::fetch(JSGlobalObject* globalObject, JSValue key, const String& referrer, RefPtr<ScriptFetchParameters> parameters, RefPtr<ScriptFetcher> scriptFetcher)
{
    dataLogLnIf(Options::dumpModuleLoadingState(), "Loader [fetch] ", printableModuleKey(globalObject, key));

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    // https://html.spec.whatwg.org/multipage/webappapis.html#fetching-scripts:module-type-allowed
    // Assert: the result of running the module type allowed steps given moduleType and settingsObject is true.
    // Otherwise, we would not have reached this point because a failure would have been raised when inspecting
    // moduleRequest.[[Attributes]] in HostLoadImportedModule or fetch a single imported module script.
    if (parameters)
        ASSERT(moduleTypeIsAllowed(globalObject, parameters->type()));

    if (globalObject->globalObjectMethodTable()->moduleLoaderFetch)
        RELEASE_AND_RETURN(scope, globalObject->globalObjectMethodTable()->moduleLoaderFetch(globalObject, this, key, referrer, WTF::move(parameters), WTF::move(scriptFetcher)));

    auto* promise = JSPromise::create(vm, globalObject->promiseStructure());
    String moduleKey = key.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, promise->rejectWithCaughtException(vm, scope));

    scope.release();
    promise->reject(vm, createError(globalObject, makeString("Could not open the module '"_s, moduleKey, "'."_s).impl()));
    return promise;
}

JSObject* JSModuleLoader::createImportMetaProperties(JSGlobalObject* globalObject, JSValue key, JSModuleRecord* moduleRecord, RefPtr<ScriptFetcher> scriptFetcher)
{
    if (globalObject->globalObjectMethodTable()->moduleLoaderCreateImportMetaProperties)
        return globalObject->globalObjectMethodTable()->moduleLoaderCreateImportMetaProperties(globalObject, this, key, moduleRecord, WTF::move(scriptFetcher));
    return constructEmptyObject(globalObject->vm(), globalObject->nullPrototypeObjectStructure());
}

JSValue JSModuleLoader::evaluate(JSGlobalObject* globalObject, JSValue key, JSValue moduleRecordValue, RefPtr<ScriptFetcher> scriptFetcher, JSValue sentValue, JSValue resumeMode)
{
    dataLogLnIf(Options::dumpModuleLoadingState(), "Loader [evaluate] ", printableModuleKey(globalObject, key));

    if (globalObject->globalObjectMethodTable()->moduleLoaderEvaluate)
        return globalObject->globalObjectMethodTable()->moduleLoaderEvaluate(globalObject, this, key, moduleRecordValue, WTF::move(scriptFetcher), sentValue, resumeMode);

    return evaluateNonVirtual(globalObject, key, moduleRecordValue, nullptr, sentValue, resumeMode);
}

JSValue JSModuleLoader::evaluateNonVirtual(JSGlobalObject* globalObject, JSValue, JSValue moduleRecordValue, RefPtr<ScriptFetcher>, JSValue sentValue, JSValue resumeMode)
{
    if (auto* moduleRecord = dynamicDowncast<AbstractModuleRecord>(moduleRecordValue))
        return moduleRecord->evaluate(globalObject, sentValue, resumeMode);
    return jsUndefined();
}

JSModuleNamespaceObject* JSModuleLoader::getModuleNamespaceObject(JSGlobalObject* globalObject, JSValue moduleRecordValue)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* moduleRecord = dynamicDowncast<AbstractModuleRecord>(moduleRecordValue);
    if (!moduleRecord) {
        throwTypeError(globalObject, scope);
        return nullptr;
    }

    RELEASE_AND_RETURN(scope, moduleRecord->getModuleNamespace(globalObject));
}

AbstractModuleRecord* JSModuleLoader::getImportedModule(AbstractModuleRecord* referrer, const AbstractModuleRecord::ModuleRequest& request)
{
    // GetImportedModule(referrer, request)
    // https://tc39.es/ecma262/#sec-GetImportedModule

#if USE(BUN_JSC_ADDITIONS)
    if (AbstractModuleRecord* loaded = referrer->prelinkedRequestedModule(request))
        return loaded;
#endif
    // 1. Let records be a List consisting of each LoadedModuleRequest Record r of referrer.[[LoadedModules]] such that ModuleRequestsEqual(r, request) is true.
    auto iter = referrer->loadedModules().find(ModuleMapKey { request.m_specifier.impl(), request.type() });
    // 2. Assert: records has exactly one element, since LoadRequestedModules has completed successfully on referrer prior to invoking this abstract operation.
    RELEASE_ASSERT(iter != referrer->loadedModules().end());
    // 3. Let record be the sole element of records.
    // 4. Return record.[[Module]].
    return iter->value.m_module.get();
}

JSPromise* JSModuleLoader::hostLoadImportedModule(JSGlobalObject* globalObject, const ModuleReferrer& referrer, const ModuleRequest& moduleRequest, JSCell* payload, RefPtr<ScriptFetcher> scriptFetcher, bool useImportMap, JSPromise* deferredPromise)
{
    // HostLoadImportedModule(referrer, moduleRequest, loadState, payload)
    // https://html.spec.whatwg.org/multipage/webappapis.html#hostloadimportedmodule

    ASSERT(isModuleLoaderHostDefinedPayload(payload));

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    Identifier referrerKey;
    CyclicModuleRecord* record = referrer.getModule();

    if (record)
        referrerKey = record->moduleKey();

#if ENABLE(AOT)
    // Check the record's type, not its key: uncompiled code can be loaded under any key.
    bool hasUncompiledReferrer = vm.hasCompiledCode() && record && this == globalObject->moduleLoader() && !dynamicDowncast<AOT::ModuleRecord>(record);
    uint8_t savedHostRequestFlags = hasUncompiledReferrer ? AOT::ModuleRecord::willLoadForUncompiledReferrer(globalObject) : 0;
    auto restoreHostRequestFlags = makeScopeExit([&] {
        if (hasUncompiledReferrer)
            AOT::ModuleRecord::didLoadForUncompiledReferrer(globalObject, savedHostRequestFlags);
    });
#endif

    ModuleRegistryEntry* mapEntry = nullptr;
    const Identifier& specifier = moduleRequest.m_specifier;
    auto type = moduleRequest.type();

    // Step 14 calls for calling "fetch a single imported module script"
    // https://html.spec.whatwg.org/multipage/webappapis.html#fetch-a-single-imported-module-script
    // 3. If the result of running the module type allowed steps given moduleType and settingsObject is false,
    //    then run onComplete given null, and return.
    if (!moduleTypeIsAllowed(globalObject, type)) {
        JSPromise* promise = JSPromise::create(vm, globalObject->promiseStructure());

        auto error = createTypeError(globalObject, "Module type not supported by environment"_s);
        promise->reject(vm, error);

        scope.release();
        auto exception = Exception::create(vm, error);
        finishLoadingImportedModule(globalObject, referrer, moduleRequest, payload, exception, scriptFetcher);
        return promise;
    }

    ModuleMapKey moduleMapKey { specifier.impl(), type };

#if USE(BUN_JSC_ADDITIONS)
    // See loadModuleSync().
    bool isReloadingRoot = m_rootBeingReloaded && m_rootBeingReloaded == specifier.impl() && referrer.isRealm() && payload->inherits<ModuleGraphLoadingState>();
    if (isReloadingRoot)
        m_rootBeingReloaded = nullptr;
#endif

    // HostLoadImportedModule is required to be idempotent for the same
    // (referrer, moduleRequest) pair. referrer.[[LoadedModules]] is that cache;
    // FinishLoadingImportedModule populates it, and innerModuleLoading consults it,
    // but top-level loadModule (dynamic import) reaches here without checking.
    // Consult it now so we can skip the host resolve() hook for repeat imports.
    {
        auto& loadedModules = record ? record->loadedModules() : m_loadedModules;
#if USE(BUN_JSC_ADDITIONS)
        if (auto iter = loadedModules.find(moduleMapKey); iter != loadedModules.end() && !isReloadingRoot) {
#else
        if (auto iter = loadedModules.find(moduleMapKey); iter != loadedModules.end()) {
#endif
            AbstractModuleRecord* loaded = iter->value.m_module.get();
            ModuleRegistryEntry* loadedEntry = getRegisteredMayBeNull(loaded->moduleKey(), type);
            ASSERT(loadedEntry);
#if USE(BUN_JSC_ADDITIONS)
            ASSERT(loadedEntry->record());
#else
            ASSERT(loadedEntry->record() == loaded);
#endif
#if USE(BUN_JSC_ADDITIONS)
            JSPromise* loadedPromise = loadedEntry->loadedPromise(globalObject);
#else
            JSPromise* loadedPromise = loadedEntry->loadPromise();
#endif
            ASSERT(loadedPromise);
            finishLoadingImportedModule(globalObject, referrer, moduleRequest, payload, loaded, scriptFetcher);
            RETURN_IF_EXCEPTION(scope, nullptr);
            return loadedPromise;
        }
    }

    if (specifier.isSymbol())
        mapEntry = getRegisteredMayBeNull(specifier, type);

    ResolutionMapKey resolutionKey { referrerKey.impl(), specifier.impl() };

    if (auto iter = m_resolutionFailures.find(resolutionKey); iter != m_resolutionFailures.end()) {
        JSValue errorValue = iter->value.error.get();
        ASSERT(errorValue);
        JSPromise* promise = JSPromise::create(vm, globalObject->promiseStructure());
        promise->reject(vm, errorValue);
        // 9.1. If loadState is not undefined and loadState.[[ErrorToRethrow]] is null, set loadState.[[ErrorToRethrow]] to resolutionError.
        // (Unused.)
        // 9.2. Perform FinishLoadingImportedModule(referrer, moduleRequest, payload, ThrowCompletion(resolutionError)).
        finishLoadingImportedModule(globalObject, referrer, moduleRequest, payload, Exception::create(vm, errorValue), scriptFetcher);
        // 9.3. Return.
        RELEASE_AND_RETURN(scope, promise);
    }

    Identifier resolved;

    if (!mapEntry) {
#if USE(BUN_JSC_ADDITIONS)
        // Each module gets its own ModuleGraphLoadingState (see moduleLoadStep), and every state that reaches a record that's still
        // New would ask the host to resolve the same requests again. Cache the resolved key on the referrer until the load finishes.
        // After that it's in [[LoadedModules]], or the load failed and we ask the host again.
        auto* resolvedRequests = record && payload->inherits<ModuleGraphLoadingState>() ? &record->resolvedRequests() : nullptr;
        if (UniquedStringImpl* known = resolvedRequests ? resolvedRequests->get(moduleMapKey) : nullptr)
            resolved = Identifier::fromUid(vm, known);
        else {
#endif
        // 8. Let url be the result of resolving a module specifier given referencingScript and moduleRequest.[[Specifier]], catching any exceptions. If they throw an exception, let resolutionError be the thrown exception.
#if ENABLE(AOT)
        auto* compiledReferrer = record && !useImportMap ? AOT::compiledModule(vm, record) : nullptr;
        if (compiledReferrer && compiledReferrer->takeKeyOfCompiledRequest(specifier))
            resolved = specifier;
        else
#endif
        resolved = resolve(globalObject, specifier, referrerKey, scriptFetcher, useImportMap);
#if ENABLE(AOT)
        if (hasUncompiledReferrer && !scope.exception())
            AOT::ModuleRecord::checkAccessFromUncompiledReferrer(globalObject, resolved, referrerKey);
#endif
        // 9. If the previous step threw an exception, then:
        if (Exception* resolutionError = scope.exception()) {
            // A TerminationException is not a resolution failure: it can be neither cleared
            // (rejectWithCaughtException leaves it pending) nor cached, so let it propagate
            // instead of continuing into FinishLoadingImportedModule with it still set.
            if (vm.isTerminationException(resolutionError)) [[unlikely]]
                RELEASE_AND_RETURN(scope, nullptr);
            attachErrorInfo(globalObject, resolutionError, nullptr, specifier, moduleRequest.type(), ModuleFailure::Kind::Instantiation);
            // Cache the resolution error so subsequent calls for the same specifier return the same error object.
            JSValue errorValue = resolutionError->value();
            addResolutionFailure(vm, resolutionKey, errorValue);

            JSPromise* promise = JSPromise::create(vm, globalObject->promiseStructure());
            promise->rejectWithCaughtException(vm, scope);
            // 9.1. If loadState is not undefined and loadState.[[ErrorToRethrow]] is null, set loadState.[[ErrorToRethrow]] to resolutionError.
            // (Unused.)
            // 9.2. Perform FinishLoadingImportedModule(referrer, moduleRequest, payload, ThrowCompletion(resolutionError)).
            finishLoadingImportedModule(globalObject, referrer, moduleRequest, payload, Exception::create(vm, errorValue), scriptFetcher);
            // 9.3. Return.
            RELEASE_AND_RETURN(scope, promise);
        }
#if USE(BUN_JSC_ADDITIONS)
        if (resolvedRequests)
            resolvedRequests->add(moduleMapKey, resolved.impl());
        }
#endif

        moduleMapKey.first = resolved.impl();
#if ENABLE(AOT)
        if (m_realmWithLoadsWithoutCells) [[unlikely]] {
            addEntryIfLoadedWithoutCells(resolved);
            RETURN_IF_EXCEPTION(scope, nullptr);
        }
#endif

        if (auto iter = m_moduleMap.find(moduleMapKey); iter != m_moduleMap.end())
            mapEntry = iter->value.get();
    } else
        resolved = specifier;

#if USE(BUN_JSC_ADDITIONS)
    // A fetch that failed while only source phase imports asked for the module says nothing to a later request
    // (failLoadWithoutModuleSource()), so this request fetches the module again, as loadModule() does.
    if (mapEntry && mapEntry->isRequestedAtSourcePhaseOnly() && mapEntry->fetchError()) {
        removeFailedFetchEntry(mapEntry);
        mapEntry = nullptr;
    }
#endif

    if (mapEntry) {
#if USE(BUN_JSC_ADDITIONS)
        ASSERT(mapEntry->status() != ModuleRegistryEntry::Status::New || (!mapEntry->record() && !mapEntry->loadPromise()));
        if (moduleRequest.m_phase != ModulePhase::Source)
            mapEntry->setIsRequestedAtSourcePhaseOnly(false);
#else
        ASSERT(mapEntry->status() != ModuleRegistryEntry::Status::New);
#endif

        // Only fetching errors should be checked here, not instantiation or evaluation errors.
        // This allows fetch errors to propagate first because they're required to have priority.
        // To avoid a race condition, instantiation errors need to be checked later, not here.
        if (JSValue fetchError = mapEntry->fetchError()) {
            if (auto* errorInstance = dynamicDowncast<ErrorInstance>(fetchError)) {
                fetchError = JSModuleLoader::duplicateError(globalObject, errorInstance);
                RETURN_IF_EXCEPTION(scope, nullptr);
            }

            finishLoadingImportedModule(globalObject, referrer, moduleRequest, payload, Exception::create(vm, fetchError), scriptFetcher);
            RETURN_IF_EXCEPTION(scope, nullptr);
            return JSPromise::rejectedPromise(globalObject, fetchError);
        }

#if USE(BUN_JSC_ADDITIONS)
        if (vm.synchronousModuleQueue() && mapEntry->status() == ModuleRegistryEntry::Status::Fetching) {
            // require(esm) hit a dependency that the surrounding async graph
            // already started loading. Force the fetch+makeModule chain through
            // synchronously so this graph can complete without yielding; the
            // outer async path will see the entry as Fetched when it eventually
            // drains and short-circuit.
            JSPromise* fetchPromise = mapEntry->ensureFetchPromise(globalObject);
            JSPromise* modulePromise = mapEntry->ensureModulePromise(globalObject);
            if (modulePromise->status() == JSPromise::Status::Pending) {
                if (fetchPromise->status() == JSPromise::Status::Pending) {
#if ENABLE(AOT)
                    // A compiled module already has the record for each of its requests, so there is nothing to fetch.
                    auto* compiled = record && !moduleRequest.m_attributes ? AOT::compiledModule(vm, record) : nullptr;
                    AbstractModuleRecord* requested = compiled ? compiled->findRequestedRecord(resolved) : nullptr;
                    if (Exception* exception = scope.exception()) [[unlikely]] {
                        TRY_CLEAR_EXCEPTION(scope, nullptr);
                        fetchPromise->rejectPromise(vm, exception->value());
                    } else if (requested)
                        fetchPromise->fulfillPromise(vm, requested);
                    else
#endif
                        fetchSynchronously(globalObject, fetchPromise, resolved, moduleReferrer(referrerKey), RefPtr { moduleRequest.m_attributes }, scriptFetcher.copyRef());
                    RETURN_IF_EXCEPTION(scope, nullptr);
#if ENABLE(AOT)
                // AOT-compiled code may evaluate a CommonJS module before the loader reaches it. If that module threw, or is still evaluating while compiled code transfers this synchronous load to the loader, requeue its fetch-settled step (once per load) instead of running it now, as if the fetch were still pending. During a transfer the same applies to an ES module that has not started evaluating.
                } else if (bool shouldRequeueStep = false; vm.hasCompiledCode() && fetchPromise->status() == JSPromise::Status::Fulfilled && AOT::ModuleRecord::isBlockedOnModuleTransfer(globalObject, resolved, record ? AOT::compiledModule(vm, record) : nullptr, shouldRequeueStep)) {
                    if (shouldRequeueStep)
                        fetchPromise->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::ModuleRegistryFetchSettled, modulePromise, mapEntry);
                // Compiled code started evaluating this CommonJS module before this load reached it, and it is still evaluating. Its fetch-settled step is the one in progress, and that step ends when the module finishes.
                } else if (vm.hasCompiledCode() && AOT::ModuleRecord::isModuleBeingTransferred(globalObject, resolved)) {
#endif
                } else if (fetchPromise->status() == JSPromise::Status::Fulfilled) {
                    // fetchPromise already settled but its
                    // ModuleRegistryFetchSettled reaction is sitting on the
                    // *normal* microtask queue (it fired before we entered sync
                    // mode). Replay that step inline. The queued
                    // normal-microtask copy will see modulePromise already
                    // settled and bail in moduleRegistryFetchSettled's handler.
                    bool hasFailed = failLoadWithoutModuleSource(globalObject, mapEntry, fetchPromise->result(), modulePromise);
                    RETURN_IF_EXCEPTION(scope, nullptr);
                    if (!hasFailed) {
#if ENABLE(AOT)
                        SetForScope moduleBeingMadeInline(m_moduleBeingMadeInline, resolved.impl());
#endif
                        JSPromise* makePromise = makeModule(globalObject, resolved, fetchPromise->result());
                        RETURN_IF_EXCEPTION(scope, nullptr);
                        if (makePromise->status() == JSPromise::Status::Fulfilled) {
#if ENABLE(AOT)
                            // makeModule() ran the module, and a nested load stored its own record in the entry.
                            if (auto* compiled = mapEntry->record() ? dynamicDowncast<AOT::ModuleRecord>(makePromise->result()) : nullptr) {
                                compiled->didReplaceRecordInRegistry();
                                RETURN_IF_EXCEPTION(scope, nullptr);
                            }
#endif
                            // Making the record of a CommonJS module runs the module. A synchronous load that the module starts may come back to this entry and settle it.
                            if (modulePromise->status() == JSPromise::Status::Pending) {
                                mapEntry->fetchComplete(globalObject, uncheckedDowncast<AbstractModuleRecord>(makePromise->result()));
                                modulePromise->fulfillPromise(vm, makePromise->result());
                            } else
                                mapEntry->replaceRecord(globalObject, uncheckedDowncast<AbstractModuleRecord>(makePromise->result()));
                        } else if (makePromise->status() == JSPromise::Status::Rejected && modulePromise->status() == JSPromise::Status::Pending)
                            modulePromise->rejectPromise(vm, makePromise->result());
                    }
                }
                // The reactions above were diverted to the sync queue but
                // haven't *run* yet — they'll run when the caller's
                // drainSynchronousModuleQueue loop reaches them. The
                // loadPromise()/record() reads below therefore still see the
                // pre-advance state, so fall through to the modulePromise path
                // instead of returning the (still-Pending) cached loadPromise.
            }
        }
#endif

        // A source phase import needs the record of the module only, so it does not wait for a load of the requests of the module.
        bool isSourcePhase = moduleRequest.m_phase == ModulePhase::Source;
#if USE(BUN_JSC_ADDITIONS)
        JSPromise* promise = isReloadingRoot || isSourcePhase ? nullptr : mapEntry->loadedPromise(globalObject);
        if (promise && !deferredPromise && vm.hasCompiledCode() && vm.synchronousModuleQueue() && promise->status() == JSPromise::Status::Pending && mapEntry->status() == ModuleRegistryEntry::Status::EvaluationFailed && payload->inherits<ModuleGraphLoadingState>()) {
            // The step that rejects this promise may be queued where this synchronous load does not drain it.
            JSValue error = mapEntry->error(globalObject);
            RETURN_IF_EXCEPTION(scope, nullptr);
            if (CyclicModuleRecord* module = referrer.getModule())
                module->removeResolvedRequest(moduleRequest);
            JSPromise* rejected = JSPromise::create(vm, globalObject->promiseStructure());
            rejected->markAsHandled();
            rejected->reject(vm, error);
            return rejected;
        }
#else
        JSPromise* promise = isSourcePhase ? nullptr : mapEntry->loadPromise();
#endif
        if (promise && (!deferredPromise || mapEntry->record())) {
            if (mapEntry->record() && !deferredPromise) {
#if ENABLE(AOT)
                // A module that imports the entry point while the entry point's graph is loading is notified one loader step before the caller that loaded the program, so it gets its own load promise.
                if (auto* compiled = promise->status() == JSPromise::Status::Pending ? dynamicDowncast<AOT::ModuleRecord>(mapEntry->record()) : nullptr; compiled && compiled->takeMainPromiseSplit()) {
                    promise = JSPromise::create(vm, globalObject->promiseStructure());
                    promise->markAsHandled();
                    mapEntry->setLoadPromise(vm, promise);
                }
#endif
                finishLoadingImportedModule(globalObject, referrer, moduleRequest, payload, mapEntry->record(), scriptFetcher);
                RETURN_IF_EXCEPTION(scope, nullptr);
            } else {
                auto* context = ModuleLoadingContext::create(vm, this, ModuleLoadingContext::Step::Finish, referrer, moduleRequest, payload, mapEntry, scriptFetcher);
                JSPromise* resultPromise = deferredPromise ? deferredPromise : JSPromise::create(vm, globalObject->promiseStructure());
                resultPromise->markAsHandled();
                promise->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::ModuleLoadStep, resultPromise, context);
                promise = resultPromise;
            }

            return promise;
        }
    } else {
#if ENABLE(AOT)
        if (auto file = vm.hasCompiledCode() ? AOT::ModuleRecord::findEvaluatingCommonJSModule(globalObject, resolved) : std::nullopt) [[unlikely]]
            return AOT::ModuleRecord::deferRequest(globalObject, *file, ModuleLoadingContext::create(vm, this, ModuleLoadingContext::Step::Finish, referrer, moduleRequest, payload, nullptr, scriptFetcher), useImportMap);
#endif
        mapEntry = ModuleRegistryEntry::create(vm, this, resolved, type, scriptFetcher);
#if USE(BUN_JSC_ADDITIONS)
        mapEntry->setIsRequestedAtSourcePhaseOnly(moduleRequest.m_phase == ModulePhase::Source);
#endif
        Locker locker { cellLock() };
        m_moduleMap.add(moduleMapKey, WriteBarrier<ModuleRegistryEntry>(vm, this, mapEntry));
        didAddModuleMapEntry(type);
    }

    if (mapEntry->status() == ModuleRegistryEntry::Status::New) {
        JSPromise* promise = nullptr;
#if ENABLE(AOT)
        // A compiled module already knows the record of each compiled module it requests. This promise replaces the one the host would return.
        if (auto* compiled = record && !moduleRequest.m_attributes ? AOT::compiledModule(vm, record) : nullptr) {
            AbstractModuleRecord* requested = compiled->nextRequestedRecord(globalObject, resolved);
            if (scope.exception()) [[unlikely]] {
                promise = JSPromise::create(vm, globalObject->promiseStructure());
                promise->markAsHandled();
                promise->rejectWithCaughtException(vm, scope);
            } else if (requested) {
                promise = JSPromise::create(vm, globalObject->promiseStructure());
                if (!compiled->tryDeferFetchFulfillment(promise, requested))
                    promise->fulfill(vm, requested);
            }
        }
#endif
        // Per "fetch the descendants of a module script", the referrer is the referring module's base URL.
        if (!promise)
            promise = fetch(globalObject, identifierToJSValue(vm, resolved), moduleReferrer(referrerKey), moduleRequest.m_attributes, scriptFetcher);
        RETURN_IF_EXCEPTION(scope, nullptr);

        mapEntry->setStatus(ModuleRegistryEntry::Status::Fetching);
#if ENABLE(AOT)
        // An enclosing load already requested this module, so it is one step ahead of modules requested for the first time. AOT-compiled code may have run that enclosing load before the loader did, so the loader may have no entry that records the request.
        if (vm.hasCompiledCode() && vm.synchronousModuleQueue() && promise->status() == JSPromise::Status::Fulfilled && AOT::ModuleRecord::wasRequestedByEnclosingLoad(globalObject, resolved))
            mapEntry->ensureFetchPromise(globalObject)->fulfill(vm, promise->result());
        else
#endif
        mapEntry->ensureFetchPromise(globalObject)->pipeFrom(vm, promise);
    }
    JSPromise* modulePromise = mapEntry->ensureModulePromise(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);

    // https://tc39.es/proposal-source-phase-imports/#sec-InnerModuleLoading
    // A source phase import needs the record of the module only. The requests of the module are not loaded, so the module
    // does not get a load of its own (Step::Main): FinishLoadingImportedModule is called as soon as the module is parsed.
    // (A dynamic source phase import does not come here. It is handled by the ImportModuleSource microtask.)
    if (moduleRequest.m_phase == ModulePhase::Source) {
        ASSERT(record);
        if (mapEntry->record() && !deferredPromise) {
            finishLoadingImportedModule(globalObject, referrer, moduleRequest, payload, mapEntry->record(), scriptFetcher);
            RETURN_IF_EXCEPTION(scope, nullptr);
            return modulePromise;
        }

        auto* context = ModuleLoadingContext::create(vm, this, ModuleLoadingContext::Step::Finish, referrer, moduleRequest, payload, mapEntry, scriptFetcher);
        JSPromise* resultPromise = deferredPromise ? deferredPromise : JSPromise::create(vm, globalObject->promiseStructure());
        resultPromise->markAsHandled();
        modulePromise->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::ModuleLoadStep, resultPromise, context);
#if ENABLE(AOT)
        if (vm.hasCompiledCode()) {
            AOT::ModuleRecord::didRequestModule(globalObject, resolved, payload);
            RETURN_IF_EXCEPTION(scope, nullptr);
        }
#endif
        return resultPromise;
    }

    auto* context = ModuleLoadingContext::create(vm, this, ModuleLoadingContext::Step::Main, referrer, moduleRequest, payload, mapEntry, scriptFetcher);
    JSPromise* loadPromise = deferredPromise ? deferredPromise : JSPromise::create(vm, globalObject->promiseStructure());
    loadPromise->markAsHandled();

    modulePromise->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::ModuleLoadStep, loadPromise, context);

    if (!deferredPromise || !mapEntry->loadPromise()) {
#if ENABLE(AOT)
        // Modules that imported the entry point while its graph was loading wait for a promise that only settles as the promise in the entry, see above.
        JSPromise* replaced = vm.hasCompiledCode() ? mapEntry->loadPromise() : nullptr;
        if (replaced && replaced->status() == JSPromise::Status::Pending && mapEntry->record()) [[unlikely]] {
            if (auto* compiled = dynamicDowncast<AOT::ModuleRecord>(mapEntry->record()); compiled && compiled->takeSplitMainPromise())
                replaced->pipeFrom(vm, loadPromise);
        }
#endif
        mapEntry->setLoadPromise(vm, loadPromise);
    }

#if ENABLE(AOT)
    if (vm.hasCompiledCode()) {
        AOT::ModuleRecord::didRequestModule(globalObject, resolved, payload);
        RETURN_IF_EXCEPTION(scope, nullptr);
    }
#endif

    return loadPromise;
}

JSPromise* JSModuleLoader::loadModule(JSGlobalObject* globalObject, const ModuleReferrer& referrer, const ModuleRequest& moduleRequest, JSCell* payload, RefPtr<ScriptFetcher> scriptFetcher, OptionSet<ModuleLoadFlag> flags)
{
    ASSERT(isModuleLoaderHostDefinedPayload(payload));
    ASSERT(!flags.contains(ModuleLoadFlag::Dynamic));

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSPromise* promise = hostLoadImportedModule(globalObject, referrer, moduleRequest, payload, scriptFetcher, flags.contains(ModuleLoadFlag::UseImportMap));
    RETURN_IF_EXCEPTION(scope, nullptr);

    auto* context = ModuleLoadingContext::create(vm, this, moduleRequest, WTF::move(scriptFetcher), flags);
#if ENABLE(AOT)
    if (vm.hasCompiledCode())
        context->setPayload(vm, payload);
#endif
    JSPromise* resultPromise = JSPromise::create(vm, globalObject->promiseStructure());
    resultPromise->markAsHandled();

    promise->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::ModuleLoadLinkEvaluateSettled, resultPromise, context);
    resultPromise->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::ModuleLoadStoreError, nullptr, context);

    return resultPromise;
}

static void endModuleLoading(JSGlobalObject* globalObject, ModuleGraphLoadingState& state, AbstractModuleRecord* module)
{
    // 5. If state.[[PendingModulesCount]] = 0, then
    VM& vm = globalObject->vm();
    // 5.a. Set state.[[IsLoading]] to false.
    state.setIsLoading(false);
    // 5.b. For each Cyclic Module Record loaded of state.[[Visited]], do
#if ENABLE(AOT)
    // Modules that share a root state stay New until the whole load ends, so other loads keep visiting them.
    if (!state.hasRootState())
#endif
    state.iterateVisited([](CyclicModuleRecord* loaded) {
        // 5.b.i. If loaded.[[Status]] is NEW, set loaded.[[Status]] to UNLINKED.
        if (loaded->status() == CyclicModuleRecord::Status::New)
            loaded->setStatus(CyclicModuleRecord::Status::Unlinked);
    });
    // 5.c. Perform ! Call(state.[[PromiseCapability]].[[Resolve]], undefined, « undefined »).
    state.promise()->fulfill(vm, module);
#if ENABLE(AOT)
    if (vm.hasCompiledCode())
        AOT::ModuleRecord::didSettleLoad(globalObject, state);
#endif
}

void JSModuleLoader::innerModuleLoading(JSGlobalObject* globalObject, ModuleGraphLoadingState *state, AbstractModuleRecord* startModule)
{
    // InnerModuleLoading(state, module, loadType)
    // https://tc39.es/ecma262/#sec-InnerModuleLoading
    // https://tc39.es/proposal-source-phase-imports/#sec-InnerModuleLoading
    //
    // The spec phrases this recursively, with HostLoadImportedModule re-entering
    // via FinishLoadingImportedModule -> ContinueModuleLoading. That re-entry
    // happens once per import edge, but only one-per-module actually enters the
    // step-2 loop body — the rest hit the visited check, decrement the counter
    // and return. With dense `export * from` graphs (E >> V) the per-edge
    // function entry / throw-scope / dynamicDowncast dominates. We instead drain
    // a worklist on the state: ContinueModuleLoading enqueues, and the outermost
    // call drains. Same observable [[Visited]] / [[PendingModulesCount]].
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    walkModules(
        *state, startModule,
        [&](AbstractModuleRecord* module) {
            ModuleVisit visit = visitModule(globalObject, state, module);
            EXCEPTION_ASSERT(!!scope.exception() == (visit == ModuleVisit::Threw));
            return visit;
        },
        [&](AbstractModuleRecord* module) {
            scope.release();
            endModuleLoading(globalObject, *state, module);
        });
}

ModuleVisit JSModuleLoader::visitModule(JSGlobalObject* globalObject, ModuleGraphLoadingState* state, AbstractModuleRecord* module)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    // 1. Assert: state.[[IsLoading]] is true.
    ASSERT(state->isLoading());
    // 2. If module is a Cyclic Module Record, module.[[Status]] is NEW, and state.[[Visited]] does not contain module, then
    // (containsVisited first — it's the cheap pointer-hash check that fails
    //  fast for the common already-seen case before we pay for the dyncast.)
    if (state->containsVisited(module))
        return ModuleVisit::IsOver;
    auto* cyclic = dynamicDowncast<CyclicModuleRecord>(module);
#if ENABLE(AOT)
    if (state->hasRootState() && cyclic && cyclic->status() == CyclicModuleRecord::Status::New && !state->markVisitedInRootState(vm, cyclic)) {
        if (auto* compiled = dynamicDowncast<AOT::ModuleRecord>(cyclic)) {
            compiled->countLoaderStep();
            cyclic = nullptr;
        }
    }
#endif
    if (cyclic && cyclic->status() == CyclicModuleRecord::Status::New) {
        // 2.a. Append module to state.[[Visited]].
        state->appendVisited(vm, cyclic);
#if ENABLE(AOT)
        if (auto* compiled = AOT::compiledModule(vm, cyclic)) {
            compiled->willLoadRequests(*state);
            RETURN_IF_EXCEPTION(scope, ModuleVisit::Threw);
            // A CommonJS module that this module imports ran inside willLoadRequests() and already resumed this load.
            if (compiled->takeReentrantlyResumedLoad(*state))
                return state->isLoading() ? ModuleVisit::WasResumed : ModuleVisit::EndedLoad;
        }
#endif
        // 2.b. Let requestedModulesCount be the number of elements in module.[[RequestedModules]].
        size_t requestedModulesCount = module->requestedModules().size();
        // 2.c. Set state.[[PendingModulesCount]] to state.[[PendingModulesCount]] + requestedModulesCount.
        state->setPendingModulesCount(state->pendingModulesCount() + requestedModulesCount);
        // 2.d. For each ModuleRequest Record request of module.[[RequestedModules]], do
        for (unsigned index = 0; index < requestedModulesCount; ++index) {
            if (index >= module->requestedModules().size()) [[unlikely]] {
                state->setPendingModulesCount(state->pendingModulesCount() - (requestedModulesCount - index));
                break;
            }
            const AbstractModuleRecord::ModuleRequest request = module->requestedModules()[index];
            // 2.d.i. If AllImportAttributesSupported(request.[[Attributes]]) is false, then
            // 2.d.i.1. Let error be ThrowCompletion(a newly created SyntaxError object).
            // 2.d.i.2. Perform ContinueModuleLoading(state, error).
            // (Not possible.)
            // 2.d.ii. Else if module.[[LoadedModules]] contains a LoadedModuleRequest Record record such that ModuleRequestsEqual(record, request) is true, then
            AbstractModuleRecord* loaded = nullptr;
#if USE(BUN_JSC_ADDITIONS)
            loaded = module->prelinkedRequestedModule(index);
#endif
            if (!loaded) {
                if (auto iter = module->loadedModules().find(ModuleMapKey { request.m_specifier.impl(), request.type() }); iter != module->loadedModules().end())
                    loaded = iter->value.m_module.get();
            }
            if (loaded) {
                // 2.d.ii.1. If request.[[Phase]] is SOURCE, let innerLoadType be SINGLE; else let innerLoadType be RECURSIVE-LOAD.
                // 2.d.ii.2. Perform InnerModuleLoading(state, record.[[Module]], innerLoadType).
                // (A SINGLE load does not walk the requests of its module. Like a module that was visited, it only counts down.)
                if (request.m_phase == ModulePhase::Source || state->containsVisited(loaded))
                    state->setPendingModulesCount(state->pendingModulesCount() - 1);
                else
                    state->enqueueInnerLoad(loaded);
                if (!state->isLoading())
                    break;
                continue;
            }
            // 2.d.iii. Else,
            // 2.d.iii.1. Perform HostLoadImportedModule(module, request, state.[[HostDefined]], state).
            unsigned loadedModulesCountBefore = module->loadedModules().size();
            bool useImportMap = true;
#if ENABLE(AOT)
            auto* compiled = AOT::compiledModule(vm, cyclic);
            useImportMap = !compiled;
            uint8_t flagsBefore = compiled ? compiled->willLoadImportedModule(request.m_specifier) : 0;
#endif
            JSPromise* promise = hostLoadImportedModule(globalObject, cyclic, request, state, state->scriptFetcher(), useImportMap);
#if ENABLE(AOT)
            if (compiled)
                compiled->didLoadImportedModule(flagsBefore);
#endif
            if (scope.exception()) [[unlikely]]
                return ModuleVisit::Threw;
            // 2.d.iii.2. NOTE: HostLoadImportedModule will call FinishLoadingImportedModule, which re-enters the graph loading process through ContinueModuleLoading.
            //
            // If module.[[LoadedModules]] grew across the HostLoadImportedModule call, the requested
            // module was loaded synchronously, which means it was already loaded before. In that case
            // there is no need to attach a ModuleGraphLoadingError reaction, so we skip it.
            bool needsErrorReaction = module->loadedModules().size() == loadedModulesCountBefore;
#if ENABLE(AOT)
            // Creating the record of a CommonJS module evaluates it, and its require() may load other requests of this module meanwhile.
            if (vm.hasCompiledCode())
                needsErrorReaction = !module->loadedModules().contains(ModuleMapKey { request.m_specifier.impl(), request.type() });
#endif
            ASSERT(vm.hasCompiledCode() || module->loadedModules().size() <= loadedModulesCountBefore + 1);
            ASSERT(needsErrorReaction != module->loadedModules().contains(ModuleMapKey { request.m_specifier.impl(), request.type() }));
            if (needsErrorReaction)
                promise->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::ModuleGraphLoadingError, nullptr, state);
            // 2.d.iv. If state.[[IsLoading]] is false, return UNUSED.
            if (!state->isLoading())
                break;
        }
        if (!state->isLoading())
            return ModuleVisit::EndedLoad;
    }
    return ModuleVisit::IsOver;
}

void JSModuleLoader::finishLoadingImportedModule(JSGlobalObject* globalObject, const ModuleReferrer& referrer, const ModuleRequest& moduleRequest, JSCell* payload, ModuleCompletion result, RefPtr<ScriptFetcher> scriptFetcher)
{
    // FinishLoadingImportedModule(referrer, moduleRequest, payload, result)
    // https://tc39.es/ecma262/#sec-FinishLoadingImportedModule

    ASSERT(isModuleLoaderHostDefinedPayload(payload));

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

#if USE(BUN_JSC_ADDITIONS)
    if (CyclicModuleRecord* module = referrer.getModule())
        module->removeResolvedRequest(moduleRequest);
#endif

    // 1. If result is a normal completion, then
#if USE(BUN_JSC_ADDITIONS)
    // hostLoadImportedModule() relies on the realm's [[LoadedModules]] holding only what the registry holds. removeEntry()
    // and clearAll() take a module out of both, and a load of it that was in flight then must not put it back into one.
    auto isRegistered = [&](AbstractModuleRecord* record) {
        ModuleRegistryEntry* entry = getRegisteredMayBeNull(record->moduleKey(), moduleRequest.type());
        return entry && entry->record() == record;
    };
    if (auto* resultRecord = std::get_if<AbstractModuleRecord*>(&result); resultRecord && (!referrer.isRealm() || isRegistered(*resultRecord))) {
#else
    if (auto* resultRecord = std::get_if<AbstractModuleRecord*>(&result)) {
#endif
        JSCell* owner = nullptr;

        auto& loadedModules = [&] -> ModuleMap<AbstractModuleRecord::LoadedModuleRequest> & {
            if (CyclicModuleRecord* module = referrer.getModule()) {
                owner = module;
                return module->loadedModules();
            }
            ASSERT(referrer.isRealm());
            owner = this;
            return m_loadedModules;
        }();

        ASSERT(owner);

        // 1.a. If referrer.[[LoadedModules]] contains a LoadedModuleRequest Record record such that ModuleRequestsEqual(record, moduleRequest) is true, then
        if (auto iter = loadedModules.find(ModuleMapKey { moduleRequest.m_specifier.impl(), moduleRequest.type() }); iter != loadedModules.end()) {
            // 1.a.i. Assert: record.[[Module]] and result.[[Value]] are the same Module Record.
#if USE(BUN_JSC_ADDITIONS)
            // ModuleRegistryEntry::replaceRecord(): a CommonJS module may have a second record.
            ASSERT(iter->value.m_module.get() == *resultRecord || iter->value.m_module->moduleKey() == (*resultRecord)->moduleKey());
#else
            ASSERT(iter->value.m_module.get() == *resultRecord);
#endif
        // 1.b. Else,
        } else {
            // 1.b.i. Append the LoadedModuleRequest Record { [[Specifier]]: moduleRequest.[[Specifier]], [[Attributes]]: moduleRequest.[[Attributes]], [[Module]]: result.[[Value]] } to referrer.[[LoadedModules]].
            ModuleMapKey key { moduleRequest.m_specifier.impl(), moduleRequest.type() };
            Locker locker { owner->cellLock() };
            AbstractModuleRecord::LoadedModuleRequest value { vm, moduleRequest, *resultRecord, owner };
            loadedModules.add(WTF::move(key), WTF::move(value));
#if ENABLE(AOT)
            m_hasAliasedLoadedModules |= owner == this && moduleRequest.m_specifier.impl() != (*resultRecord)->moduleKey().impl();
#endif
        }
    }

    // 2. If payload is a GraphLoadingState Record, then
    if (auto* state = dynamicDowncast<ModuleGraphLoadingState>(payload)) {
        // 2.a. Perform ContinueModuleLoading(payload, moduleRequest.[[Phase]], result).
        continueModuleLoading(globalObject, state, moduleRequest.m_phase, result);
        RETURN_IF_EXCEPTION(scope, void());
    // 3. Else,
    } else {
        // 3.a. Perform ContinueDynamicImport(payload, moduleRequest.[[Phase]], result).
        // (Dynamic source phase imports do not come here. They are handled by the ImportModuleSource microtask.)
        ASSERT(moduleRequest.m_phase != ModulePhase::Source);
        auto* dynamicPayload = uncheckedDowncast<ModuleLoaderPayload>(payload);
        continueDynamicImport(globalObject, dynamicPayload, moduleRequest.m_phase, result, WTF::move(scriptFetcher));
        RETURN_IF_EXCEPTION(scope, void());
    }

    // 4. Return UNUSED.
    scope.release();
}

void JSModuleLoader::continueModuleLoading(JSGlobalObject* globalObject, ModuleGraphLoadingState *state, ModulePhase phase, ModuleCompletion moduleCompletion)
{
    // ContinueModuleLoading(state, phase, moduleCompletion)
    // https://tc39.es/ecma262/#sec-ContinueModuleLoading
    // https://tc39.es/proposal-source-phase-imports/#sec-ContinueModuleLoading

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    // 1. If state.[[IsLoading]] is false, return UNUSED.
    if (!state->isLoading())
        RELEASE_AND_RETURN(scope, void());
    // 2. If moduleCompletion is a normal completion, then
    if (auto* module = std::get_if<AbstractModuleRecord*>(&moduleCompletion)) {
#if ENABLE(AOT)
        if (state->isForLoadWithoutCells()) [[unlikely]]
            RELEASE_AND_RETURN(scope, AOT::ModuleRecord::didLoadRequest(globalObject, *state, *module));
#endif
        // 2.a. If phase is SOURCE, let loadType be SINGLE; else let loadType be RECURSIVE-LOAD.
        // 2.b. Perform InnerModuleLoading(state, moduleCompletion.[[Value]], loadType).
        // Per-edge fast path: most calls land here with a module that's already
        // visited (E >> V); skip the dyncast+enqueue and just decrement.
        // A SINGLE load does not walk the requests of its module either.
        if (phase != ModulePhase::Source && !state->containsVisited(*module))
            innerModuleLoading(globalObject, state, *module);
        else if (!state->takePendingModule())
            endModuleLoading(globalObject, *state, *module);
        RETURN_IF_EXCEPTION(scope, void());
    // 3. Else,
    } else {
#if ENABLE(AOT)
        if (vm.hasCompiledCode()) {
            state = AOT::ModuleRecord::stateOfFailedLoad(globalObject, *state);
            if (!state->isLoading())
                RELEASE_AND_RETURN(scope, void());
        }
#endif
        // 3.a. Set state.[[IsLoading]] to false.
        state->setIsLoading(false);
#if ENABLE(AOT)
        if (vm.hasCompiledCode()) {
            AOT::ModuleRecord::didFailToLoad(globalObject, *state);
            scope.assertNoExceptionExceptTermination();
        }
#endif
        // 3.b. Perform ! Call(state.[[PromiseCapability]].[[Reject]], undefined, « moduleCompletion.[[Value]] »).
        state->promise()->reject(vm, std::get<Exception*>(moduleCompletion)->value());
    }
    // 4. Return UNUSED.
    scope.release();
}

void JSModuleLoader::continueDynamicImport(JSGlobalObject* globalObject, ModuleLoaderPayload* payload, ModulePhase phase, ModuleCompletion completion, RefPtr<ScriptFetcher> scriptFetcher)
{
    // ContinueDynamicImport(promiseCapability, phase, moduleCompletion)
    // https://tc39.es/ecma262/#sec-ContinueDynamicImport

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSPromise* promise = payload->promise();

    // 1. If moduleCompletion is an abrupt completion, then
    if (Exception** exception = std::get_if<Exception*>(&completion)) {
        // 1.a. Perform ! Call(promiseCapability.[[Reject]], undefined, « moduleCompletion.[[Value]] »).
        promise->reject(vm, (*exception)->value());
        // 1.b. Return UNUSED.
        scope.assertNoException();
        return;
    }
    // 2. Let module be moduleCompletion.[[Value]].
    auto* module = std::get<AbstractModuleRecord*>(completion);
    // 3. Let loadPromise be module.LoadRequestedModules().
    JSPromise* loadPromise = loadRequestedModules(globalObject, module, WTF::move(scriptFetcher));
    RETURN_IF_EXCEPTION(scope, void());
    // 4-8. Link and evaluate using microtask dispatch instead of closures.
    ASSERT(payload->deferred() == (phase == ModulePhase::Defer));
    loadPromise->performPromiseThenWithInternalMicrotask(vm, phase == ModulePhase::Defer ? InternalMicrotask::DynamicImportDeferLoadSettled : InternalMicrotask::DynamicImportLoadSettled, module, payload);
    // 9. Return UNUSED.
    scope.release();
}

JSPromise* JSModuleLoader::loadRequestedModules(JSGlobalObject* globalObject, AbstractModuleRecord* module, RefPtr<ScriptFetcher> scriptFetcher, ModuleGraphLoadingState* parentState)
{
    // LoadRequestedModules([hostDefined])
    // https://tc39.es/ecma262/#sec-LoadRequestedModules

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    // 1. If hostDefined is not present, let hostDefined be empty.
    // 2. Let pc be ! NewPromiseCapability(%Promise%).
    JSPromise* pc = JSPromise::create(vm, globalObject->promiseStructure()); // This will eventually be resolved with an AbstractModuleRecord*.
    pc->markAsHandled();
    // 3. Let state be the GraphLoadingState Record { [[IsLoading]]: true, [[PendingModulesCount]]: 1, [[Visited]]: « », [[PromiseCapability]]: pc, [[HostDefined]]: hostDefined }.
    auto state = ModuleGraphLoadingState::create(vm, pc, WTF::move(scriptFetcher));
    RETURN_IF_EXCEPTION(scope, nullptr);
#if ENABLE(AOT)
    // A module that the loader loads step by step behaves like an uncompiled record: each state visits every record that is still New.
    if (auto* compiled = parentState ? dynamicDowncast<AOT::ModuleRecord>(module) : nullptr; compiled && !vm.synchronousModuleQueue() && !compiled->isLoadedByLoader())
        state->setRootState(vm, parentState);
#else
    UNUSED_PARAM(parentState);
#endif
    // 4. Perform InnerModuleLoading(state, module, RECURSIVE-LOAD).
    innerModuleLoading(globalObject, state, module);
#if ENABLE(AOT)
    if (scope.exception() && vm.hasCompiledCode()) [[unlikely]]
        AOT::ModuleRecord::didFailToLoad(globalObject, *state);
#endif
    RETURN_IF_EXCEPTION(scope, nullptr);
    // 5. Return pc.[[Promise]].
    return pc;
}

ModuleRegistryEntry* JSModuleLoader::ensureRegistered(JSGlobalObject* globalObject, const Identifier& key, ScriptFetchParameters::Type type)
{
    VM& vm = globalObject->vm();

#if ENABLE(AOT)
    if (m_realmWithLoadsWithoutCells) [[unlikely]]
        addEntryIfLoadedWithoutCells(key);
#endif
    ModuleMapKey moduleMapKey { key.impl(), type };

    if (auto iter = m_moduleMap.find(moduleMapKey); iter != m_moduleMap.end())
        return iter->value.get();

    ModuleRegistryEntry* entry = ModuleRegistryEntry::create(vm, this, key, type, nullptr);

    Locker locker { cellLock() };
    m_moduleMap.add(moduleMapKey, WriteBarrier<ModuleRegistryEntry>(vm, this, entry));
    didAddModuleMapEntry(type);

    return entry;
}

ModuleRegistryEntry* JSModuleLoader::getRegisteredMayBeNull(const Identifier& key, ScriptFetchParameters::Type type)
{
    if (auto iter = m_moduleMap.find({ key.impl(), type }); iter != m_moduleMap.end())
        return iter->value.get();
#if ENABLE(AOT)
    if (m_realmWithLoadsWithoutCells && type == ScriptFetchParameters::Type::JavaScript) [[unlikely]]
        return addEntryIfLoadedWithoutCells(key);
#endif
    return nullptr;
}

#if ENABLE(AOT)
ModuleRegistryEntry* JSModuleLoader::addEntryIfLoadedWithoutCells(const Identifier& key)
{
    AOT::ModuleRecord::giveCells(m_realmWithLoadsWithoutCells, key);
    return m_moduleMap.get({ key.impl(), ScriptFetchParameters::Type::JavaScript }).get();
}
#endif

#if USE(BUN_JSC_ADDITIONS)
void JSModuleLoader::setPrelinkedModuleGraph(Ref<PrelinkedModuleGraph>&& graph)
{
    ASSERT(Options::usePrelinkedModuleInfo());
    ASSERT(!m_prelinkedGraph || m_prelinkedGraph == graph.ptr());
    if (m_prelinkedGraph)
        return;
    Locker locker { cellLock() };
    m_prelinkedGraph = WTF::move(graph);
    m_prelinkedRecords.grow(m_prelinkedGraph->moduleCount());
}

void JSModuleLoader::setPrelinkedRecord(VM& vm, uint32_t moduleIndex, AbstractModuleRecord* record)
{
    RELEASE_ASSERT(m_prelinkedGraph && moduleIndex < m_prelinkedRecords.size(), moduleIndex, m_prelinkedRecords.size());
    ASSERT(record->isPrelinked() && record->prelinkedGraph() == m_prelinkedGraph && record->prelinkedIndex() == moduleIndex);
    ASSERT(!m_prelinkedRecords[moduleIndex] || m_prelinkedRecords[moduleIndex].get() == record);
    if (moduleIndex < m_prelinkedRecordRemoved.size() && m_prelinkedRecordRemoved.quickGet(moduleIndex)) [[unlikely]]
        return; // prelinkedRecordForResolution stays null for it; the record itself still works by its own edges
    m_prelinkedRecords[moduleIndex].set(vm, this, record);
}

void JSModuleLoader::didCreatePrelinkedRecord(AbstractModuleRecord* record)
{
    if (m_prelinkedImporters.size() == m_prelinkedImporters.capacity())
        m_prelinkedImporters.removeAllMatching([](auto& importer) { return !importer; });
    m_prelinkedImporters.append(Weak<AbstractModuleRecord>(record));
}

// A graph edge importer -> target is normally held only by this table (AbstractModuleRecord::prelinkedRequestedModule).
// Before a slot is cleared, put the edges that touch it into the records' own [[LoadedModules]], as they would be for
// ordinary records: the leaving record keeps its targets, and its importers keep it (their memoized import resolutions
// and later GetImportedModule calls name it).
void JSModuleLoader::pinPrelinkedEdges(uint32_t moduleIndex)
{
    AbstractModuleRecord* leaving = m_prelinkedRecords[moduleIndex].get();
    if (!leaving)
        return;
    pinPrelinkedEdgesOf(leaving, PrelinkedModuleGraph::noModule);
    for (auto& importer : m_prelinkedImporters) {
        if (importer && importer.get() != leaving)
            pinPrelinkedEdgesOf(importer.get(), moduleIndex);
    }
}

// importer's edges to onlyTarget (noModule: to every module) whose target is still in the table.
void JSModuleLoader::pinPrelinkedEdgesOf(AbstractModuleRecord* importer, uint32_t onlyTarget)
{
    if (!importer->isPrelinked() || importer->prelinkedGraph() != m_prelinkedGraph)
        return;
    bool isInTable = prelinkedRecord(importer->prelinkedIndex()) == importer;
    auto requests = m_prelinkedGraph->requests(importer->prelinkedModule());
    for (unsigned i = 0; i < requests.size(); ++i) {
        uint32_t target = requests[i].moduleIndex;
        if (target == PrelinkedModuleGraph::noModule || (onlyTarget != PrelinkedModuleGraph::noModule && target != onlyTarget))
            continue;
        const auto& request = importer->requestedModules()[i];
        if (!isInTable && importer->loadedModules().contains(ModuleMapKey { request.m_specifier.impl(), request.type() }))
            continue;
        if (AbstractModuleRecord* record = importer->prelinkedRecordForResolution(importer->globalObject(), target))
            importer->setImportedModule(importer->globalObject(), request, record);
    }
}

void JSModuleLoader::forgetPrelinkedRecord(uint32_t moduleIndex)
{
    RELEASE_ASSERT(moduleIndex < m_prelinkedRecords.size(), moduleIndex, m_prelinkedRecords.size());
    pinPrelinkedEdges(moduleIndex);
    m_prelinkedRecords[moduleIndex].clear();
    m_prelinkedRecordRemoved.ensureSize(m_prelinkedRecords.size());
    m_prelinkedRecordRemoved.quickSet(moduleIndex);
}

void JSModuleLoader::forgetPrelinkedRecordsWithKey(UniquedStringImpl* keyOrNullForAll)
{
    if (!keyOrNullForAll) {
        // Every slot leaves: pin each edge once, from its importer, while all the targets are still in the table.
        for (auto& importer : m_prelinkedImporters) {
            if (importer)
                pinPrelinkedEdgesOf(importer.get(), PrelinkedModuleGraph::noModule);
        }
    }
    for (unsigned i = 0; i < m_prelinkedRecords.size(); ++i) {
        auto& slot = m_prelinkedRecords[i];
        if (slot && (!keyOrNullForAll || slot->moduleKey().impl() == keyOrNullForAll)) {
            if (keyOrNullForAll)
                pinPrelinkedEdges(i);
            slot.clear();
            m_prelinkedRecordRemoved.ensureSize(m_prelinkedRecords.size());
            m_prelinkedRecordRemoved.quickSet(i);
        }
    }
}

int64_t JSModuleLoader::asyncEvaluationOrderForKey(const Identifier& key)
{
    if (key.isNull() || key.isEmpty())
        return -1;
    auto* entry = getRegisteredMayBeNull(key, ScriptFetchParameters::Type::JavaScript);
    if (!entry)
        return -1;
    auto* cyclic = dynamicDowncast<CyclicModuleRecord>(entry->record());
    if (!cyclic)
        return -1;
    auto order = cyclic->asyncEvaluationOrder();
    return order.hasOrder() ? order.order() : -1;
}
#endif

void JSModuleLoader::removeFailedFetchEntry(ModuleRegistryEntry* entry)
{
    // https://html.spec.whatwg.org/multipage/webappapis.html#fetch-a-single-module-script step 13.1.2.
    ASSERT(entry->status() == ModuleRegistryEntry::Status::FetchFailed);
    ModuleMapKey moduleMapKey { entry->key().impl(), entry->moduleType() };
    auto iter = m_moduleMap.find(moduleMapKey);
    if (iter == m_moduleMap.end() || iter->value.get() != entry)
        return;
    Locker locker { cellLock() };
    m_moduleMap.remove(iter);
    didRemoveModuleMapEntry(moduleMapKey.second);
}

#if ENABLE(AOT)
void JSModuleLoader::removeEntriesForRecord(AbstractModuleRecord* record)
{
    ModuleMapKey moduleMapKey { record->moduleKey().impl(), ScriptFetchParameters::Type::JavaScript };
    auto entry = m_moduleMap.find(moduleMapKey);
    bool hasEntry = entry != m_moduleMap.end() && entry->value->record() == record;
    auto loaded = m_loadedModules.find(moduleMapKey);
    bool isLoadedByRealm = loaded != m_loadedModules.end() && loaded->value.m_module.get() == record;
    if (!hasEntry && !isLoadedByRealm && !m_hasAliasedLoadedModules)
        return;
    Locker locker { cellLock() };
    if (hasEntry)
        m_moduleMap.remove(entry);
    if (m_hasAliasedLoadedModules) [[unlikely]]
        m_loadedModules.removeIf([&](auto& request) { return request.value.m_module.get() == record; });
    else if (isLoadedByRealm)
        m_loadedModules.remove(loaded);
}
#endif

void JSModuleLoader::addResolutionFailure(VM& vm, const ResolutionMapKey& key, JSValue error)
{
    Locker locker { cellLock() };
    if (m_resolutionFailures.size() >= JSModuleLoaderInternal::maximumResolutionFailures)
        m_resolutionFailures.remove(m_resolutionFailures.begin());
    m_resolutionFailures.add(key, ResolutionFailure { WriteBarrier<Unknown>(vm, this, error), key.first, key.second });
}

ProgramExecutable* JSModuleLoader::ModuleReferrer::getScript() const
{
    auto option = std::get_if<ProgramExecutable*>(this);
    return option ? *option : nullptr;
}

CyclicModuleRecord* JSModuleLoader::ModuleReferrer::getModule() const
{
    auto option = std::get_if<CyclicModuleRecord*>(this);
    return option ? *option : nullptr;
}

JSGlobalObject* JSModuleLoader::ModuleReferrer::getRealm() const
{
    auto option = std::get_if<JSGlobalObject*>(this);
    return option ? *option : nullptr;
}

bool JSModuleLoader::ModuleReferrer::isScript() const
{
    return std::holds_alternative<ProgramExecutable*>(*this);
}

bool JSModuleLoader::ModuleReferrer::isModule() const
{
    return std::holds_alternative<CyclicModuleRecord*>(*this);
}

bool JSModuleLoader::ModuleReferrer::isRealm() const
{
    return std::holds_alternative<JSGlobalObject*>(*this);
}

JSValue JSModuleLoader::ModuleReferrer::toJSValue() const
{
    if (auto executable = std::get_if<ProgramExecutable*>(this))
        return *executable;
    if (auto module = std::get_if<CyclicModuleRecord*>(this))
        return *module;
    ASSERT(isRealm());
    return std::get<JSGlobalObject*>(*this);
}

#if USE(BUN_JSC_ADDITIONS)
void JSModuleLoader::drainSynchronousModuleQueue(JSGlobalObject* globalObject)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* queue = vm.m_synchronousModuleQueue;
    ASSERT(queue);
    auto& tasks = queue->tasks;
    // FIFO drain. Tasks may append while we iterate, so index by position and
    // never shrink mid-loop. Clear afterwards so the next caller starts fresh.
    size_t i = 0;
    while (i < tasks.size()) {
        auto t = tasks[i++];
#if ENABLE(AOT)
        // A graph counts as loaded only after every CommonJS module it imports has finished evaluating, or a load has re-entered that module. Compiled code may settle such a module's entry before the module runs, so the runtime defers the step that links the graph until then.
        if (vm.hasCompiledCode() && AOT::ModuleRecord::tryDeferLinkStep(globalObject, t)) [[unlikely]]
            continue;
#endif
        runInternalMicrotask(globalObject, vm, t.task, t.payload, t.arg0, t.arg1, t.arg2, t.arg3);
        vm.didEnterVM = true;
        if (scope.exception()) [[unlikely]] {
            // The remaining entries are reactions that performPromiseThen…/
            // triggerPromiseReactions diverted off the global microtask queue.
            // Dropping them would leave their loadPromise/modulePromise pending
            // forever, so hand them back to the global queue (where they would
            // have gone without the synchronous diversion) before propagating
            // the exception. They run on the next normal microtask drain.
            while (i < tasks.size()) {
                auto rest = tasks[i++];
                globalObject->queueMicrotask(vm, rest.task, rest.payload, rest.arg0, rest.arg1, rest.arg2, rest.arg3);
            }
            tasks.shrink(0);
            return;
        }
    }
    tasks.shrink(0);
}

void JSModuleLoader::didLinkWithoutLazyExport(AbstractModuleRecord* importer, AbstractModuleRecord* exporter, const Identifier& name)
{
    size_t index = m_missingLazyExports.findIf([&](const MissingLazyExport& missing) {
        return missing.exporter.get() == exporter && missing.name == name;
    });
    if (index == notFound) {
        index = m_missingLazyExports.size();
        m_missingLazyExports.append({ Weak<AbstractModuleRecord>(exporter), name, { } });
    }
    auto& importers = m_missingLazyExports[index].importers;
    if (importers.size() == importers.capacity()) {
        HashSet<AbstractModuleRecord*> seen;
        importers.removeAllMatching([&](const Weak<AbstractModuleRecord>& known) {
            return !known || !seen.add(known.get()).isNewEntry;
        });
    }
    importers.append(Weak<AbstractModuleRecord>(importer));
}

// Forgets the exports that have their value by now, and those that no module imports any more.
bool JSModuleLoader::findMissingLazyExport()
{
    using LazyExportState = AbstractModuleRecord::LazyExportState;
    bool isMissing = false;
    m_missingLazyExports.removeAllMatching([&](const MissingLazyExport& missing) {
        AbstractModuleRecord* exporter = missing.exporter.get();
        if (!exporter || std::ranges::none_of(missing.importers, [](const Weak<AbstractModuleRecord>& importer) { return !!importer; }))
            return true;
        LazyExportState state = LazyExportState::HasValue;
        if (auto* synthetic = dynamicDowncast<SyntheticModuleRecord>(exporter))
            state = synthetic->stateOfLazyExport(missing.name);
#if ENABLE(AOT)
        else
            state = AOT::ModuleRecord::stateOfDeferredExport(exporter, missing.name);
#endif
        isMissing |= state == LazyExportState::HasNoValue;
        return state == LazyExportState::HasValue;
    });
    return isMissing;
}

// Modules that a require() has begun to evaluate and that it then was refused. What an import() has asked for isn't one of them.
static void markModulesOfRefusedRequire(VM& vm, AbstractModuleRecord* root, int64_t firstOrder)
{
    Vector<AbstractModuleRecord*, 8> work { root };
    while (!work.isEmpty()) {
        auto* module = dynamicDowncast<CyclicModuleRecord>(work.takeLast());
        if (!module || module->wasRequireRefused() || module->wasEvaluatedByImport() || module->status() != CyclicModuleRecord::Status::EvaluatingAsync)
            continue;
        auto order = module->asyncEvaluationOrder();
        if (!order.hasOrder() || order.order() < firstOrder)
            continue;
#if ENABLE(AOT)
        if (AOT::compiledModule(vm, module))
            continue; // Modules::markRefusedEvaluation()
#else
        UNUSED_PARAM(vm);
#endif
        module->setWasRequireRefused(true);
        for (const AbstractModuleRecord::ModuleRequest& request : module->requestedModules()) {
            if (AbstractModuleRecord* requested = module->prelinkedRequestedModule(request))
                work.append(requested);
            else if (auto loaded = module->loadedModules().find(ModuleMapKey { request.m_specifier.impl(), request.type() }); loaded != module->loadedModules().end())
                work.append(loaded->value.m_module.get());
        }
    }
}

JSPromise* JSModuleLoader::loadModuleSync(JSGlobalObject* globalObject, const Identifier& moduleName, RefPtr<ScriptFetchParameters>&& parameters, RefPtr<ScriptFetcher>&& scriptFetcher)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    VM::SynchronousModuleQueueScope queue(vm);

    int64_t firstOrder = vm.incrementModuleAsyncEvaluationCount();
    auto rootOfLoad = [&, type = parameters ? parameters->type() : ScriptFetchParameters::Type::JavaScript]() -> CyclicModuleRecord* {
        ModuleRegistryEntry* entry = getRegisteredMayBeNull(moduleName, type);
        return entry && entry->record() ? dynamicDowncast<CyclicModuleRecord>(entry->record()) : nullptr;
    };
    CyclicModuleRecord* rootBefore = rootOfLoad();
    unsigned evaluateCallsBefore = rootBefore ? rootBefore->numberOfEvaluateCalls() : 0;
    CyclicModuleRecord* refusedBefore = rootBefore && rootBefore->cycleRoot() && rootBefore->cycleRoot()->wasRequireRefused() ? rootBefore->cycleRoot() : nullptr;
    // The caller gets an error if the root is still evaluating. Other loads may have asked for the root while this one went on.
    auto noteRefusal = [&](JSPromise* promise, unsigned numberOfOwnLoads) {
        CyclicModuleRecord* root = promise->status() == JSPromise::Status::Pending ? rootOfLoad() : nullptr;
        if (!root || root->status() != CyclicModuleRecord::Status::EvaluatingAsync)
            return;
        unsigned evaluateCalls = root->numberOfEvaluateCalls() - (root == rootBefore ? evaluateCallsBefore : 0);
        if (evaluateCalls > numberOfOwnLoads)
            return;
        markModulesOfRefusedRequire(vm, root, firstOrder);
        if (refusedBefore && !refusedBefore->wasEvaluatedByImport())
            refusedBefore->setWasRequireRefused(true);
    };

    // The root is linked once the load promise in its entry settles. If another load created that promise and has already made the
    // record, the ModuleLoadStep that settles it is on the normal microtask queue or in the queue of an outer synchronous load.
    // This load drains neither.
    auto isBlockedOnAnotherLoad = [&, type = parameters ? parameters->type() : ScriptFetchParameters::Type::JavaScript] {
        ModuleRegistryEntry* entry = getRegisteredMayBeNull(moduleName, type);
        if (!entry || entry->status() != ModuleRegistryEntry::Status::Fetched || !entry->loadPromise() || entry->loadPromise()->status() != JSPromise::Status::Pending)
            return false;
        // An outer synchronous load that started the root's load also finishes it. Below a CommonJS module that the loader is running, the load may lead back to that module.
        if (!vm.hasCompiledCode())
            return !entry->wasLoadStartedSynchronously() && !m_modulesBeingMade;
#if ENABLE(AOT)
        // A graph that imports a CommonJS module that is still evaluating finishes loading when that module finishes.
        if (auto* compiled = dynamicDowncast<AOT::ModuleRecord>(entry->record()); compiled && compiled->importsEvaluatingCommonJSModule())
            return false;
        // It is not blocked if an import() inside an outer synchronous load started the root's load and the step that loads the root's own requests is queued there.
        for (auto* outer = entry->wasLoadStartedSynchronously() ? vm.m_synchronousModuleQueue->prev : nullptr; outer; outer = outer->prev) {
            for (const VM::SynchronousModuleTask& step : outer->tasks) {
                if (step.task != InternalMicrotask::ModuleLoadStep || uncheckedDowncast<JSPromise>(step.arg0)->status() != JSPromise::Status::Pending)
                    continue;
                auto* context = uncheckedDowncast<ModuleLoadingContext>(step.arg2);
                if (context->entry() == entry && !context->payload()->inherits<ModuleGraphLoadingState>())
                    return false;
            }
        }
#endif
        return true;
    };
    ModuleRegistryEntry* existingEntry = getRegisteredMayBeNull(moduleName, parameters ? parameters->type() : ScriptFetchParameters::Type::JavaScript);
    bool wasLoadAlreadyPending = existingEntry && existingEntry->loadPromise() && existingEntry->loadPromise()->status() == JSPromise::Status::Pending;
    JSPromise* result = loadModule(globalObject, moduleName, parameters.copyRef(), scriptFetcher.copyRef(), { ModuleLoadFlag::Evaluate });
    RETURN_IF_EXCEPTION(scope, result);
    drainSynchronousModuleQueue(globalObject);
    RETURN_IF_EXCEPTION(scope, result);
    if (result->status() != JSPromise::Status::Pending || !wasLoadAlreadyPending || !isBlockedOnAnotherLoad()) {
        noteRefusal(result, 1);
        return result;
    }
    // Load the root again. This time the load queues its own steps, starting from the module promise.
    // Otherwise require() throws where it runs between the loader steps of an import() of the same module, or between a mock factory and the loader steps of the import() that called the factory. See Bun's test/aot/parallel-test-runs/a-require-of-a-module-whose-load-an-import-has-begun.
    SetForScope rootBeingReloaded(m_rootBeingReloaded, moduleName.impl());
    result = loadModule(globalObject, moduleName, WTF::move(parameters), WTF::move(scriptFetcher), { ModuleLoadFlag::Evaluate });
    RETURN_IF_EXCEPTION(scope, result);

    drainSynchronousModuleQueue(globalObject);
    RETURN_IF_EXCEPTION(scope, result);
    noteRefusal(result, 2);
    return result;
}

extern "C" __attribute__((weak)) EncodedJSValue Bun__analyzeTranspiledModule(JSGlobalObject* globalObject, JSModuleLoader*, const Identifier& moduleKey, const SourceCode& sourceCode, JSPromise* promise)
{
    (void)moduleKey;
    (void)sourceCode;

    VM& vm = globalObject->vm();
    promise->reject(vm, createError(globalObject, makeString("Bun__analyzeTranspiledModule is not implemented"_s).impl()));
    return JSValue::encode(promise);
}

bool JSModuleLoader::failLoadWithoutModuleSource(JSGlobalObject* globalObject, ModuleRegistryEntry* entry, JSValue moduleData, JSPromise* modulePromise)
{
    auto* jsSourceCode = entry->isRequestedAtSourcePhaseOnly() ? dynamicDowncast<JSSourceCode>(moduleData) : nullptr;
    if (!jsSourceCode)
        return false;
    // makeModule() runs the generator of such a source, and the generator of a CommonJS module runs the module.
    SourceProvider* provider = jsSourceCode->sourceCode().provider();
    if (provider->sourceType() != SourceProviderSourceType::Synthetic || provider->moduleHasHostSource() || provider->moduleHasLiveExports())
        return false;
    auto* hostModuleSource = globalObject->globalObjectMethodTable()->moduleLoaderModuleSource;
    if (!hostModuleSource)
        return false;

    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    hostModuleSource(globalObject, this, entry->key(), nullptr);
    Exception* exception = scope.exception();
    if (!exception)
        return false;
    JSValue error = exception->value();
    TRY_CLEAR_EXCEPTION(scope, true);
    if (auto* errorInstance = dynamicDowncast<ErrorInstance>(error))
        attachErrorInfo(globalObject, errorInstance, nullptr, entry->key(), entry->moduleType(), ModuleFailure::Kind::Instantiation);
    entry->setFetchError(globalObject, error);
    modulePromise->reject(vm, error);
    return true;
}
#endif

JSPromise* JSModuleLoader::makeModule(JSGlobalObject* globalObject, const Identifier& moduleKey, JSValue moduleData)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
#if USE(BUN_JSC_ADDITIONS)
    // Making the record of a CommonJS module runs the module.
    SetForScope modulesBeingMade(m_modulesBeingMade, m_modulesBeingMade + 1);
#endif

    if (auto* record = dynamicDowncast<AbstractModuleRecord>(moduleData)) {
        JSPromise* promise = JSPromise::create(vm, globalObject->promiseStructure());
        promise->markAsHandled();
#if ENABLE(AOT)
        if (auto* compiled = dynamicDowncast<AOT::ModuleRecord>(record)) {
            record = compiled->recordToLoad(globalObject);
            RETURN_IF_EXCEPTION(scope, promise->rejectWithCaughtException(vm, scope));
            uncheckedDowncast<AOT::ModuleRecord>(record)->didLoad();
            RETURN_IF_EXCEPTION(scope, promise->rejectWithCaughtException(vm, scope));
        }
#endif
        scope.release();
        promise->fulfill(vm, record);
        return promise;
    }

    JSSourceCode* jsSourceCode = dynamicDowncast<JSSourceCode>(moduleData);
    if (!jsSourceCode) {
        JSPromise* promise = JSPromise::create(vm, globalObject->promiseStructure());
        promise->markAsHandled();
        auto* moduleRecord = SyntheticModuleRecord::tryCreateDefaultExportSyntheticModule(globalObject, this, moduleKey, moduleData, SourceProviderSourceType::CSS);
        RETURN_IF_EXCEPTION(scope, promise->rejectWithCaughtException(vm, scope));
        promise->fulfill(vm, moduleRecord);
        RELEASE_AND_RETURN(scope, promise);
    }

    const SourceCode& sourceCode = jsSourceCode->sourceCode();

    JSPromise* promise = JSPromise::create(vm, globalObject->promiseStructure());
    promise->markAsHandled();

    SourceProviderSourceType sourceType = sourceCode.provider()->sourceType();
#if USE(BUN_JSC_ADDITIONS)
    if (vm.runsOnlyStaticCode()) [[unlikely]] {
        // Earlier than ScriptExecutable::prepareForExecutionImpl: what a module imports is loaded and evaluated before the module is. Every type but these four is parsed as JavaScript below.
        bool isParsedAsJavaScript = sourceType != SourceProviderSourceType::WebAssembly && sourceType != SourceProviderSourceType::JSON && sourceType != SourceProviderSourceType::Text && sourceType != SourceProviderSourceType::Synthetic;
        if (isParsedAsJavaScript && sourceCode.provider()->provenance() != SourceProvenance::Static) {
            throwNonStaticCodeError(globalObject, scope);
            return promise->rejectWithCaughtException(vm, scope);
        }
    }

    bool hasLiveExports = sourceCode.provider()->moduleHasLiveExports();
    RELEASE_ASSERT(!hasLiveExports || sourceType == SourceProviderSourceType::Module || sourceType == SourceProviderSourceType::Synthetic);
#endif
    switch (sourceType) {
#if ENABLE(WEBASSEMBLY)
    case SourceProviderSourceType::WebAssembly:
        RELEASE_AND_RETURN(scope, uncheckedDowncast<JSPromise>(JSWebAssembly::instantiate(globalObject, promise, this, sourceCode.provider(), moduleKey, jsSourceCode)));
#endif

    // https://tc39.es/proposal-json-modules/#sec-parse-json-module
    case SourceProviderSourceType::JSON: {
        auto* moduleRecord = SyntheticModuleRecord::parseJSONModule(globalObject, this, moduleKey, SourceCode { sourceCode });
        attachErrorInfo(globalObject, scope, moduleRecord, moduleKey, ScriptFetchParameters::Type::JSON, ModuleFailure::Kind::Evaluation);
        RETURN_IF_EXCEPTION(scope, promise->rejectWithCaughtException(vm, scope));
        scope.release();
        promise->fulfill(vm, moduleRecord);
        return promise;
    }
    case SourceProviderSourceType::Text: {
        auto* moduleRecord = SyntheticModuleRecord::createTextModule(globalObject, this, moduleKey, SourceCode { sourceCode });
        attachErrorInfo(globalObject, scope, moduleRecord, moduleKey, ScriptFetchParameters::Type::Text, ModuleFailure::Kind::Evaluation);
        RETURN_IF_EXCEPTION(scope, promise->rejectWithCaughtException(vm, scope));
        scope.release();
        promise->fulfill(vm, moduleRecord);
        return promise;
    }

#if USE(BUN_JSC_ADDITIONS)
    case SourceProviderSourceType::Synthetic: {
        SyntheticSourceProvider* syntheticSourceProvider = reinterpret_cast<SyntheticSourceProvider*>(sourceCode.provider());
        bool hasHostModuleSource = syntheticSourceProvider->moduleHasHostSource();
        if (syntheticSourceProvider->isDeferred()) {
            RELEASE_ASSERT(!hasLiveExports);
            auto* moduleRecord = SyntheticModuleRecord::createWithDeferredGenerator(globalObject, this, moduleKey, Ref { *syntheticSourceProvider });
            if (hasHostModuleSource)
                moduleRecord->setHasHostModuleSource();
            scope.release();
            promise->fulfill(vm, moduleRecord);
            return promise;
        }

        MarkedArgumentBuffer args;
        Vector<Identifier, 4> exportNames;
        JSObject* lazyExportsSource = syntheticSourceProvider->generate(globalObject, moduleKey, exportNames, args);
        RETURN_IF_EXCEPTION(scope, (args.overflowCheckNotNeeded(), promise->rejectWithCaughtException(vm, scope)));
        if (args.hasOverflowed()) [[unlikely]] {
            throwOutOfMemoryError(globalObject, scope);
            return promise->rejectWithCaughtException(vm, scope);
        }

        auto lazyExports = hasLiveExports ? SyntheticModuleRecord::LazyExports::Live : SyntheticModuleRecord::LazyExports::ReadOnce;
        auto* moduleRecord = SyntheticModuleRecord::tryCreateWithExportNamesAndValues(globalObject, this, moduleKey, exportNames, args, lazyExportsSource, lazyExports);
        RETURN_IF_EXCEPTION(scope, promise->rejectWithCaughtException(vm, scope));
        if (hasHostModuleSource)
            moduleRecord->setHasHostModuleSource();

        scope.release();
        promise->fulfill(vm, moduleRecord);
        return promise;
    }
    case SourceProviderSourceType::BunTranspiledModule: {
        RELEASE_AND_RETURN(scope, uncheckedDowncast<JSPromise>(JSValue::decode(Bun__analyzeTranspiledModule(globalObject, this, moduleKey, sourceCode, promise))));
    }
#endif
    default:
        break;
    }

    ParserError error;
    std::unique_ptr<ModuleProgramNode> moduleProgramNode = parseRootNode<ModuleProgramNode>(
        vm, sourceCode, ImplementationVisibility::Public, JSParserBuiltinMode::NotBuiltin,
        StrictModeLexicallyScopedFeature, JSParserScriptMode::Module, SourceParseMode::ModuleAnalyzeMode, error);
    if (error.isValid()) {
        auto* errorObject = error.toErrorObject(globalObject, sourceCode);
        RETURN_IF_EXCEPTION(scope, promise->rejectWithCaughtException(vm, scope));
        auto* errorInstance = uncheckedDowncast<ErrorInstance>(errorObject);
        attachErrorInfo(globalObject, errorInstance, nullptr, moduleKey, ScriptFetchParameters::JavaScript, ModuleFailure::Kind::Evaluation);
        promise->reject(vm, errorInstance);
        RELEASE_AND_RETURN(scope, promise);
    }
    ASSERT(moduleProgramNode);

    ModuleAnalyzer moduleAnalyzer(globalObject, this, moduleKey, sourceCode, moduleProgramNode->features());
    RETURN_IF_EXCEPTION(scope, nullptr);

    auto result = moduleAnalyzer.analyze(*moduleProgramNode);
    if (!result) {
        auto [errorType, message] = WTF::move(result.error());
        auto* errorInstance = uncheckedDowncast<ErrorInstance>(createError(globalObject, errorType, message.impl()));
        attachErrorInfo(globalObject, errorInstance, nullptr, moduleKey, ScriptFetchParameters::JavaScript, ModuleFailure::Kind::Evaluation);
        promise->reject(vm, errorInstance);
        RELEASE_AND_RETURN(scope, promise);
    }

#if USE(BUN_JSC_ADDITIONS)
    size_t memoryCost = result.value()->sourceCode().memoryCost();
    vm.heap.reportExtraMemoryAllocated(result.value(), memoryCost);
    if (hasLiveExports) [[unlikely]]
        result.value()->setHasLiveExports();
#endif
    promise->fulfill(vm, result.value());
    RELEASE_AND_RETURN(scope, promise);
}

} // namespace JSC
