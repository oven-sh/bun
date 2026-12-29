/*
 * Copyright (C) 2016-2021 Apple Inc. All rights reserved.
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
#include "JSWebAssembly.h"

#if ENABLE(WEBASSEMBLY)

#include "AOTRemovableFeature.h"
#include "AuxiliaryBarrierInlines.h"
#include "DeferredWorkTimer.h"
#include "Exception.h"
#include "ExceptionHelpers.h"
#include "GlobalObjectMethodTable.h"
#include "JSArrayBufferViewInlines.h"
#include "JSGlobalObjectInlines.h"
#include "JSModuleNamespaceObject.h"
#include "JSModuleLoader.h"
#include "JSObjectInlines.h"
#include "JSPromise.h"
#include "JSWebAssemblyCompileError.h"
#include "JSWebAssemblyHelpers.h"
#include "JSWebAssemblyInstance.h"
#include "JSWebAssemblyLinkError.h"
#include "JSWebAssemblyModule.h"
#include "JSWebAssemblyStreamingContextInlines.h"
#include "JSWebAssemblyTag.h"
#include "ObjectConstructor.h"
#include "Options.h"
#include "StrongInlines.h"
#include "StructureCreateInlines.h"
#include "ThrowScope.h"
#include "TopExceptionScope.h"
#include "WasmModuleInformation.h"
#include "WebAssemblyBuiltin.h"
#include "WebAssemblyCompileOptions.h"
#include "WebAssemblyModuleRecord.h"
#include "WebAssemblyPromising.h"
#include <wtf/text/MakeString.h>

namespace JSC {

STATIC_ASSERT_IS_TRIVIALLY_DESTRUCTIBLE(JSWebAssembly);

// Uses UNUSED_FUNCTION because some constructors, e.g., for Arrays are currently not exposed.
#define DEFINE_CALLBACK_FOR_CONSTRUCTOR(capitalName, lowerName, properName, instanceType, jsName, prototypeBase, featureFlag) \
static UNUSED_FUNCTION JSValue create##capitalName(VM&, JSObject* object) \
{ \
    JSWebAssembly* webAssembly = uncheckedDowncast<JSWebAssembly>(object); \
    JSGlobalObject* globalObject = webAssembly->realm(); \
    return globalObject->properName##Constructor(); \
}

FOR_EACH_WEBASSEMBLY_CONSTRUCTOR_TYPE(DEFINE_CALLBACK_FOR_CONSTRUCTOR)

#undef DEFINE_CALLBACK_FOR_CONSTRUCTOR

static JSC_DECLARE_HOST_FUNCTION(webAssemblyCompileFunc);
static JSC_DECLARE_HOST_FUNCTION(webAssemblyCompileStreamingFunc);
static JSC_DECLARE_HOST_FUNCTION(webAssemblyInstantiateFunc);
static JSC_DECLARE_HOST_FUNCTION(webAssemblyInstantiateStreamingFunc);
static JSC_DECLARE_HOST_FUNCTION(webAssemblyPromisingFunc);
static JSC_DECLARE_HOST_FUNCTION(webAssemblyValidateFunc);
static JSC_DECLARE_HOST_FUNCTION(webAssemblyGetterJSTag);

}

#include "JSWebAssembly.lut.h"

namespace JSC {

const ClassInfo JSWebAssembly::s_info = { "WebAssembly"_s, &Base::s_info, &webAssemblyTable, nullptr, CREATE_METHOD_TABLE(JSWebAssembly) };

/* Source for JSWebAssembly.lut.h
@begin webAssemblyTable
  CompileError    createWebAssemblyCompileError  DontEnum|PropertyCallback
  Exception       createWebAssemblyException     DontEnum|PropertyCallback
  Global          createWebAssemblyGlobal        DontEnum|PropertyCallback
  Instance        createWebAssemblyInstance      DontEnum|PropertyCallback
  LinkError       createWebAssemblyLinkError     DontEnum|PropertyCallback
  Memory          createWebAssemblyMemory        DontEnum|PropertyCallback
  Module          createWebAssemblyModule        DontEnum|PropertyCallback
  RuntimeError    createWebAssemblyRuntimeError  DontEnum|PropertyCallback
  Table           createWebAssemblyTable         DontEnum|PropertyCallback
  Tag             createWebAssemblyTag           DontEnum|PropertyCallback
  compile         webAssemblyCompileFunc         Function 1
  instantiate     webAssemblyInstantiateFunc     Function 1
  validate        webAssemblyValidateFunc        Function 1
@end
*/

JSWebAssembly* JSWebAssembly::create(VM& vm, JSGlobalObject* globalObject, Structure* structure)
{
    auto* object = new (NotNull, allocateCell<JSWebAssembly>(vm)) JSWebAssembly(vm, structure);
    object->finishCreation(vm, globalObject);
    return object;
}

Structure* JSWebAssembly::createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
{
    return Structure::create(vm, globalObject, prototype, TypeInfo(ObjectType, StructureFlags), info());
}

void JSWebAssembly::finishCreation(VM& vm, JSGlobalObject* globalObject)
{
    Base::finishCreation(vm);
    ASSERT(inherits(info()));
    JSC_TO_STRING_TAG_WITHOUT_TRANSITION();
    if (globalObject->globalObjectMethodTable()->compileStreaming)
        JSC_NATIVE_FUNCTION_WITHOUT_TRANSITION(Identifiers::compileStreamingAtom(), webAssemblyCompileStreamingFunc, static_cast<unsigned>(PropertyAttribute::None), 1, ImplementationVisibility::Public);
    if (globalObject->globalObjectMethodTable()->instantiateStreaming)
        JSC_NATIVE_FUNCTION_WITHOUT_TRANSITION(Identifiers::instantiateStreamingAtom(), webAssemblyInstantiateStreamingFunc, static_cast<unsigned>(PropertyAttribute::None), 1, ImplementationVisibility::Public);
    JSC_NATIVE_GETTER_WITHOUT_TRANSITION(Identifiers::JSTagAtom(), webAssemblyGetterJSTag, PropertyAttribute::ReadOnly);
    if (Options::useJSPI()) {
        JSC_NATIVE_FUNCTION_WITHOUT_TRANSITION(Identifiers::promisingAtom(), webAssemblyPromisingFunc, static_cast<unsigned>(PropertyAttribute::None), 0, ImplementationVisibility::Public);
        putDirectWithoutTransition(vm, Identifiers::SuspendingAtom(), globalObject->webAssemblySuspendingConstructor(), static_cast<unsigned>(PropertyAttribute::DontEnum));
        putDirectWithoutTransition(vm, Identifiers::SuspendErrorAtom(), globalObject->webAssemblySuspendErrorConstructor(), static_cast<unsigned>(PropertyAttribute::DontEnum));
    }
}

JSWebAssembly::JSWebAssembly(VM& vm, Structure* structure)
    : JSNonFinalObject(vm, structure)
{
}

JSC_DEFINE_HOST_FUNCTION(webAssemblyCompileFunc, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (!globalObject->webAssemblyEnabled()) [[unlikely]] {
        auto error = createJSWebAssemblyCompileError(globalObject, vm, globalObject->webAssemblyDisabledErrorMessage());
        RELEASE_AND_RETURN(scope, JSValue::encode(JSPromise::rejectedPromise(globalObject, error)));
    }

    auto* promise = JSPromise::create(vm, globalObject->promiseStructure());
    RETURN_IF_EXCEPTION(scope, { });

    Vector<uint8_t> source = createSourceBufferFromValue(vm, globalObject, callFrame->argument(0));
    RETURN_IF_EXCEPTION(scope, JSValue::encode(promise->rejectWithCaughtException(vm, scope)));

    JSObject* compileOptionsObject = nullptr;
    if (WebAssemblyCompileOptions::isAnyOptionEnabled()) {
        JSValue compileOptionsArgument = callFrame->argument(1);
        compileOptionsObject = compileOptionsArgument.getObject();
        if (!compileOptionsArgument.isUndefined() && !compileOptionsObject) [[unlikely]] {
            auto error = createTypeError(globalObject, "second argument to WebAssembly.compile must be undefined or an Object"_s, defaultSourceAppender, runtimeTypeForValue(compileOptionsArgument));
            RELEASE_AND_RETURN(scope, JSValue::encode(JSPromise::rejectedPromise(globalObject, error)));
        }
    }
    auto compileOptions = WebAssemblyCompileOptions::tryCreate(globalObject, compileOptionsObject);
    RETURN_IF_EXCEPTION(scope, JSValue::encode(promise->rejectWithCaughtException(vm, scope)));

    scope.release();
    JSWebAssembly::webAssemblyModuleValidateAsync(globalObject, promise, WTF::move(source), WTF::move(compileOptions));
    return JSValue::encode(promise);
}

void JSWebAssembly::webAssemblyModuleValidateAsync(JSGlobalObject* globalObject, JSPromise* promise, Vector<uint8_t>&& source, std::optional<WebAssemblyCompileOptions>&& compileOptions)
{
    VM& vm = globalObject->vm();

    Vector<JSCell*> dependencies;
    dependencies.append(globalObject);

    auto validationMode = WebAssemblyCompileOptions::validationMode(compileOptions);
    auto weakTicket = protect(vm.deferredWorkTimer)->addPendingWork(DeferredWorkTimer::WorkType::ImminentlyScheduled, vm, promise, WTF::move(dependencies));
    Wasm::Module::validateAsync(vm, WTF::move(source), validationMode, createSharedTask<Wasm::Module::CallbackType>([weakTicket = WTF::move(weakTicket), compileOptions = WTF::move(compileOptions), &vm](Wasm::Module::ValidationResult&& result) mutable {
        protect(vm.deferredWorkTimer)->scheduleWorkSoonIfActive(weakTicket, [result = WTF::move(result), compileOptions = WTF::move(compileOptions), &vm](DeferredWorkTimer::Ticket& ticket) mutable {
            auto* promise = uncheckedDowncast<JSPromise>(ticket.target());
            auto* globalObject = uncheckedDowncast<JSGlobalObject>(ticket.dependencies()[0]);
            auto scope = DECLARE_THROW_SCOPE(vm);

            if (!result.has_value()) [[unlikely]] {
                throwException(globalObject, scope, createJSWebAssemblyCompileError(globalObject, vm, result.error()));
                promise->rejectWithCaughtException(vm, scope);
                return;
            }
            if (compileOptions) {
                auto errorMessage = compileOptions->validateBuiltinsAndImportedStrings(result.value());
                if (errorMessage.has_value()) {
                    throwException(globalObject, scope, createJSWebAssemblyCompileError(globalObject, vm, errorMessage.value()));
                    promise->rejectWithCaughtException(vm, scope);
                    return;
                }
                result.value()->applyCompileOptions(compileOptions.value());
            }

            JSValue module = JSWebAssemblyModule::create(vm, globalObject->webAssemblyModuleStructure(), WTF::move(result.value()));

            scope.release();
            promise->resolve(globalObject, vm, module);
        });
    }));
}

enum class Resolve { WithInstance, WithModuleRecord, WithModuleAndInstance };
static void instantiate(VM& vm, JSGlobalObject* globalObject, JSPromise* promise, JSModuleLoader* moduleLoader, JSWebAssemblyModule* module, JSObject* importObject, RefPtr<SourceProvider>&& provider, const Identifier& moduleKey, Resolve resolveKind, Wasm::CreationMode creationMode, bool alwaysAsync)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    // In order to avoid potentially recompiling a module. We first gather all the import/memory information prior to compiling code.
    // When called via the module loader, the memory is not available yet at this step, so we skip initializing the memory here.
    JSWebAssemblyInstance* instance = JSWebAssemblyInstance::tryCreate(vm, globalObject->webAssemblyInstanceStructure(), globalObject, moduleLoader, moduleKey, module, importObject, creationMode, WTF::move(provider));
    if (scope.exception()) [[unlikely]] {
        promise->rejectWithCaughtException(vm, scope);
        return;
    }

    instance->initializeImports(globalObject, importObject, creationMode);
    if (scope.exception()) [[unlikely]] {
        promise->rejectWithCaughtException(vm, scope);
        return;
    }

    Vector<JSCell*> dependencies;
    // The instance keeps the module alive.
    dependencies.append(promise);

    scope.release();
    auto weakTicket = vm.deferredWorkTimer->addPendingWork(DeferredWorkTimer::WorkType::ImminentlyScheduled, vm, instance, WTF::move(dependencies));
    // Note: This completion task may or may not get called immediately.
    module->module().compileAsync(vm, instance->memory0Mode(), createSharedTask<Wasm::CalleeGroup::CallbackType>([weakTicket = WTF::move(weakTicket), module, resolveKind, creationMode, &vm, alwaysAsync] (Ref<Wasm::CalleeGroup>&& calleeGroup, bool isAsync) mutable {
        auto callback = [module, resolveKind, creationMode, &vm, calleeGroup = WTF::move(calleeGroup)](DeferredWorkTimer::Ticket& ticket) mutable {
            auto* instance = uncheckedDowncast<JSWebAssemblyInstance>(ticket.target());
            auto* promise = uncheckedDowncast<JSPromise>(ticket.dependencies()[0]);
            auto scope = DECLARE_THROW_SCOPE(vm);
            JSGlobalObject* globalObject = instance->realm();
            instance->finalizeCreation(vm, globalObject, WTF::move(calleeGroup), creationMode);
            if (scope.exception()) [[unlikely]] {
                promise->rejectWithCaughtException(vm, scope);
                return;
            }

            scope.release();
            switch (resolveKind) {
            case Resolve::WithInstance: {
                promise->resolve(globalObject, vm, instance);
                break;
            }
            case Resolve::WithModuleRecord: {
                auto* moduleRecord = instance->moduleRecord();
                if (Options::dumpModuleRecord()) [[unlikely]]
                    moduleRecord->dump();
                promise->resolve(globalObject, vm, moduleRecord);
                break;
            }
            case Resolve::WithModuleAndInstance: {
                JSObject* result = constructEmptyObject(globalObject);
                result->putDirect(vm, Identifiers::moduleAtom(), module);
                result->putDirect(vm, Identifiers::instanceAtom(), instance);
                promise->resolve(globalObject, vm, result);
                break;
            }
            }
        };

        if (alwaysAsync || isAsync) {
            vm.deferredWorkTimer->scheduleWorkSoonIfActive(weakTicket, WTF::move(callback));
            return;
        }
        // Sync path: the callback recovers target/dependencies from the ticket, so it must run
        // while the ticket is still active. Cancel afterwards so doWork's sweep removes it.
        RefPtr ticket = weakTicket.get();
        if (!ticket || ticket->isCancelled())
            return;
        callback(*ticket);
        vm.deferredWorkTimer->cancelPendingWork(*ticket);
    }));
}

static std::optional<WebAssemblyCompileOptions> compileOptionsOfModuleLoader()
{
    if (Options::useWasmJSStringBuiltins())
        return WebAssemblyCompileOptions::esmIntegrationDefaults();
    return std::nullopt;
}

// The WebAssembly.Module of a validated module, or an exception. For the module loader a reserved name is a LinkError, as
// in JSWebAssemblyInstance::tryCreate(): https://webassembly.github.io/esm-integration/js-api/#parse-a-webassembly-module
static JSWebAssemblyModule* createModuleFromValidation(JSGlobalObject* globalObject, Wasm::Module::ValidationResult&& result, const std::optional<WebAssemblyCompileOptions>& compileOptions, Wasm::CreationMode creationMode, const String& moduleName)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto throwCompileError = [&](const String& message) -> JSWebAssemblyModule* {
        String named = moduleName.isNull() ? message : tryMakeString(moduleName, ": "_s, message);
        if (!moduleName.isNull() && named.isNull()) [[unlikely]]
            throwOutOfMemoryError(globalObject, scope);
        else
            throwException(globalObject, scope, createJSWebAssemblyCompileError(globalObject, vm, named));
        return nullptr;
    };

    if (!result.has_value()) [[unlikely]]
        return throwCompileError(result.error());
    if (compileOptions) {
        auto errorMessage = compileOptions->validateBuiltinsAndImportedStrings(result.value());
        if (errorMessage.has_value())
            return throwCompileError(errorMessage.value());
        result.value()->applyCompileOptions(compileOptions.value());
    }

    if (creationMode == Wasm::CreationMode::FromModuleLoader) {
        // JSWebAssemblyInstance::tryCreate() reports this before a reserved name.
        if (!globalObject->webAssemblyEnabled())
            return throwCompileError(globalObject->webAssemblyDisabledErrorMessage());
        const Wasm::ModuleInformation& moduleInformation = result.value()->moduleInformation();
        auto isReserved = [](const AtomString& name) {
            return name.startsWith("wasm:"_s) || name.startsWith("wasm-js:"_s);
        };
        auto throwReserved = [&](ASCIILiteral kind, const AtomString& name) -> JSWebAssemblyModule* {
            throwException(globalObject, scope, createJSWebAssemblyLinkError(globalObject, vm, makeString(kind, " '"_s, name, "' is reserved"_s)));
            return nullptr;
        };
        for (const auto& import : moduleInformation.imports) {
            // The compile options answer an import of a string constant or of a builtin, and it requests no module.
            bool isAnswered = moduleInformation.importedStringConstantsEquals(import.module);
            if (!isAnswered && moduleInformation.builtinSetsInclude(import.module)) {
                if (const auto* builtinSet = WebAssemblyBuiltinRegistry::singleton().findByQualifiedName(import.module))
                    isAnswered = builtinSet->findBuiltin(import.field);
            }
            if (isAnswered)
                continue;
            if (import.module.startsWith("wasm-js:"_s))
                return throwReserved("Import module"_s, import.module);
            if (isReserved(import.field))
                return throwReserved("Import name"_s, import.field);
        }
        for (const auto& exp : moduleInformation.exports) {
            if (isReserved(exp.field))
                return throwReserved("Export name"_s, exp.field);
        }
    }

    RELEASE_AND_RETURN(scope, JSWebAssemblyModule::create(vm, globalObject->webAssemblyModuleStructure(), WTF::move(result.value())));
}

static void compileAndInstantiate(VM& vm, JSGlobalObject* globalObject, JSPromise* promise, JSModuleLoader* moduleLoader, const Identifier& moduleKey, JSValue buffer, JSObject* importObject, RefPtr<SourceProvider>&& sourceProvider, std::optional<WebAssemblyCompileOptions>&& compileOptions, Resolve resolveKind, Wasm::CreationMode creationMode)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    Vector<uint8_t> source = createSourceBufferFromValue(vm, globalObject, buffer);
    if (scope.exception()) [[unlikely]] {
        promise->rejectWithCaughtException(vm, scope);
        return;
    }

    JSCell* moduleKeyCell = identifierToJSValue(vm, moduleKey).asCell();
    Vector<JSCell*> dependencies;
    if (importObject)
        dependencies.append(importObject);
    dependencies.append(moduleKeyCell);
    dependencies.append(moduleLoader);
    auto weakTicket = vm.deferredWorkTimer->addPendingWork(DeferredWorkTimer::WorkType::ImminentlyScheduled, vm, promise, WTF::move(dependencies));
    String sourceURL;
    if (creationMode == Wasm::CreationMode::FromModuleLoader && sourceProvider)
        sourceURL = sourceProvider->sourceOrigin().url().string();
    auto validationMode = WebAssemblyCompileOptions::validationMode(compileOptions);
    Wasm::Module::validateAsync(vm, WTF::move(source), WTF::move(sourceURL), validationMode, createSharedTask<Wasm::Module::CallbackType>([weakTicket = WTF::move(weakTicket), importObject, sourceProvider = WTF::move(sourceProvider), compileOptions = WTF::move(compileOptions), resolveKind, creationMode, &vm](Wasm::Module::ValidationResult&& result) mutable {
        vm.deferredWorkTimer->scheduleWorkSoonIfActive(weakTicket, [importObject, sourceProvider = WTF::move(sourceProvider), compileOptions = WTF::move(compileOptions), result = WTF::move(result), resolveKind, creationMode, &vm](DeferredWorkTimer::Ticket& ticket) mutable {
            auto* promise = uncheckedDowncast<JSPromise>(ticket.target());
            auto& deps = ticket.dependencies();
            JSCell* moduleKeyCell = deps[deps.size() - 3];
            auto* loader = uncheckedDowncast<JSModuleLoader>(deps[deps.size() - 2]);
            auto* globalObject = promise->realm();
            auto scope = DECLARE_THROW_SCOPE(vm);

            JSWebAssemblyModule* module = createModuleFromValidation(globalObject, WTF::move(result), compileOptions, creationMode, { });
            if (scope.exception()) [[unlikely]] {
                promise->rejectWithCaughtException(vm, scope);
                return;
            }

            const Identifier moduleKey = JSValue(moduleKeyCell).toPropertyKey(globalObject);
            if (scope.exception()) [[unlikely]] {
                promise->rejectWithCaughtException(vm, scope);
                return;
            }

            instantiate(vm, globalObject, promise, loader, module, importObject, WTF::move(sourceProvider), moduleKey, resolveKind, creationMode, /* alwaysAsync */ false);
            if (scope.exception()) [[unlikely]] {
                promise->rejectWithCaughtException(vm, scope);
                return;
            }
        });
    }));
}

NEVER_INLINE JSValue JSWebAssembly::instantiate(JSGlobalObject* globalObject, JSPromise* promise, JSModuleLoader* moduleLoader, RefPtr<SourceProvider>&& sourceProvider, const Identifier& moduleKey, JSValue argument)
{
    JSC_REMOVABLE_DEFINITION(WebAssembly, &JSWebAssembly::instantiate);
    VM& vm = globalObject->vm();
    compileAndInstantiate(vm, globalObject, promise, moduleLoader, moduleKey, argument, nullptr, WTF::move(sourceProvider), compileOptionsOfModuleLoader(), Resolve::WithModuleRecord, Wasm::CreationMode::FromModuleLoader);
    return promise;
}

JSWebAssemblyModule* JSWebAssembly::createModuleForModuleLoader(JSGlobalObject* globalObject, std::span<const uint8_t> bytes, const String& moduleName)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    // The debugger reads the bytes of a module later, so for it the module keeps a copy of them.
    Vector<uint8_t> copy;
    if (Options::enableWasmDebugger() && !copy.tryAppend(bytes)) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }
    auto compileOptions = compileOptionsOfModuleLoader();
    auto validationMode = WebAssemblyCompileOptions::validationMode(compileOptions);
    auto result = Options::enableWasmDebugger() ? Wasm::Module::validateSync(vm, WTF::move(copy), validationMode) : Wasm::Module::validateSync(vm, bytes, validationMode);
    RELEASE_AND_RETURN(scope, createModuleFromValidation(globalObject, WTF::move(result), compileOptions, Wasm::CreationMode::FromModuleLoader, moduleName));
}

void JSWebAssembly::instantiateForStreaming(VM& vm, JSGlobalObject* globalObject, JSPromise* promise, JSWebAssemblyModule* module, JSObject* importObject, RefPtr<SourceProvider>&& sourceProvider)
{
    JSC::instantiate(vm, globalObject, promise, globalObject->moduleLoader(), module, importObject, WTF::move(sourceProvider), JSWebAssemblyInstance::createPrivateModuleKey(), Resolve::WithModuleAndInstance, Wasm::CreationMode::FromJS, /* alwaysAsync */ true);
}

JSC_DEFINE_HOST_FUNCTION(webAssemblyInstantiateFunc, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (!globalObject->webAssemblyEnabled()) [[unlikely]] {
        auto error = createJSWebAssemblyCompileError(globalObject, vm, globalObject->webAssemblyDisabledErrorMessage());
        RELEASE_AND_RETURN(scope, JSValue::encode(JSPromise::rejectedPromise(globalObject, error)));
    }

    auto [taintedness, url] = sourceTaintednessFromStack(vm, callFrame);
    RefPtr<SourceProvider> provider = StringSourceProvider::create("[wasm code]"_s, SourceOrigin(url), String(), taintedness, TextPosition(), SourceProviderSourceType::Program);

    auto* promise = JSPromise::create(vm, globalObject->promiseStructure());
    JSValue importArgument = callFrame->argument(1);
    JSObject* importObject = importArgument.getObject();
    if (!importArgument.isUndefined() && !importObject) [[unlikely]]
        RELEASE_AND_RETURN(scope, JSValue::encode(JSPromise::rejectedPromise(globalObject, createTypeError(globalObject, "second argument to WebAssembly.instantiate must be undefined or an Object"_s, defaultSourceAppender, runtimeTypeForValue(importArgument)))));

    JSObject* compileOptionsObject = nullptr;
    if (WebAssemblyCompileOptions::isAnyOptionEnabled()) {
        JSValue compileOptionsArgument = callFrame->argument(2);
        compileOptionsObject = compileOptionsArgument.getObject();
        if (!compileOptionsArgument.isUndefined() && !compileOptionsObject) [[unlikely]] {
            auto error = createTypeError(globalObject, "third argument to WebAssembly.instantiate must be undefined or an Object"_s, defaultSourceAppender, runtimeTypeForValue(compileOptionsArgument));
            RELEASE_AND_RETURN(scope, JSValue::encode(JSPromise::rejectedPromise(globalObject, error)));
        }
    }

    JSValue firstArgument = callFrame->argument(0);
    if (firstArgument.inherits<JSWebAssemblyModule>())
        instantiate(vm, globalObject, promise, globalObject->moduleLoader(), uncheckedDowncast<JSWebAssemblyModule>(firstArgument), importObject, WTF::move(provider), JSWebAssemblyInstance::createPrivateModuleKey(), Resolve::WithInstance, Wasm::CreationMode::FromJS, /* alwaysAsync */ true);
    else {
        auto compileOptions = WebAssemblyCompileOptions::tryCreate(globalObject, compileOptionsObject);
        RETURN_IF_EXCEPTION(scope, JSValue::encode(promise->rejectWithCaughtException(vm, scope)));
        compileAndInstantiate(vm, globalObject, promise, globalObject->moduleLoader(), JSWebAssemblyInstance::createPrivateModuleKey(), firstArgument, importObject, WTF::move(provider), WTF::move(compileOptions), Resolve::WithModuleAndInstance, Wasm::CreationMode::FromJS);
    }
    RELEASE_AND_RETURN(scope, JSValue::encode(promise));
}

JSC_DEFINE_HOST_FUNCTION(webAssemblyPromisingFunc, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue arg = callFrame->argument(0);

    auto* wrapped = dynamicDowncast<WebAssemblyFunctionBase>(arg);
    if (!wrapped) [[unlikely]]
        return JSValue::encode(throwTypeError(globalObject, scope, "Argument 0 must be a WebAssembly exported function"_s));

    auto* wrapper = createWebAssemblyPromisingFunction(vm, globalObject, wrapped);
    RELEASE_AND_RETURN(scope, JSValue::encode(wrapper));
}

/**
 * namespace WebAssembly {
 *     boolean validate(BufferSource bytes, optional WebAssemblyCompileOptions options);
 * }
 *
 * See https://webassembly.github.io/js-string-builtins/js-api/#dom-webassembly-validate
 */
JSC_DEFINE_HOST_FUNCTION(webAssemblyValidateFunc, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    // FIXME: We might want to throw an OOM exception here if we detect that something will OOM.
    // https://bugs.webkit.org/show_bug.cgi?id=166015
    Vector<uint8_t> source = createSourceBufferFromValue(vm, globalObject, callFrame->argument(0));
    RETURN_IF_EXCEPTION(scope, encodedJSValue());

    std::optional<WebAssemblyCompileOptions> compileOptions;
    if (WebAssemblyCompileOptions::isAnyOptionEnabled()) {
        JSValue compileOptionsArgument = callFrame->argument(1);
        JSObject* compileOptionsObject = compileOptionsArgument.getObject();
        if (!compileOptionsArgument.isUndefined() && !compileOptionsObject) [[unlikely]] {
            auto error = createTypeError(globalObject, "second argument to WebAssembly.validate must be undefined or an Object"_s, defaultSourceAppender, runtimeTypeForValue(compileOptionsArgument));
            return JSValue::encode(throwException(globalObject, scope, error));
        }
        compileOptions = WebAssemblyCompileOptions::tryCreate(globalObject, compileOptionsObject);
        RETURN_IF_EXCEPTION(scope, { });
    }

    auto validationResult = Wasm::Module::validateSync(vm, WTF::move(source), Wasm::ValidationMode::Eager);
    bool success = validationResult.has_value();
    if (success && compileOptions) {
        auto errorMessage = compileOptions->validateBuiltinsAndImportedStrings(validationResult.value());
        success = !errorMessage.has_value();
    }

    return JSValue::encode(jsBoolean(success));
}

/**
 * namespace WebAssembly {
 *     Promise<Module> compileStreaming(Response source, optional WebAssemblyCompileOptions options);
 *     Promise<Module> compileStreaming(Promise<Response> source, optional WebAssemblyCompileOptions options);
 * }
 *
 * See https://webassembly.github.io/spec/web-api/index.html#dom-webassembly-compilestreaming
 */
JSC_DEFINE_HOST_FUNCTION(webAssemblyCompileStreamingFunc, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (!globalObject->webAssemblyEnabled()) [[unlikely]] {
        auto error = createJSWebAssemblyCompileError(globalObject, vm, globalObject->webAssemblyDisabledErrorMessage());
        RELEASE_AND_RETURN(scope, JSValue::encode(JSPromise::rejectedPromise(globalObject, error)));
    }

    auto* promise = JSPromise::create(vm, globalObject->promiseStructure());

    std::optional<WebAssemblyCompileOptions> compileOptions;
    if (WebAssemblyCompileOptions::isAnyOptionEnabled()) {
        JSValue compileOptionsArgument = callFrame->argument(1);
        JSObject* compileOptionsObject = compileOptionsArgument.getObject();
        if (!compileOptionsArgument.isUndefined() && !compileOptionsObject) [[unlikely]] {
            promise->reject(vm, createTypeError(globalObject, "second argument to WebAssembly.compileStreaming must be undefined or an Object"_s, defaultSourceAppender, runtimeTypeForValue(compileOptionsArgument)));
            RELEASE_AND_RETURN(scope, JSValue::encode(promise));
        }
        compileOptions = WebAssemblyCompileOptions::tryCreate(globalObject, compileOptionsObject);
        if (scope.exception()) [[unlikely]]
            RELEASE_AND_RETURN(scope, JSValue::encode(promise->rejectWithCaughtException(vm, scope)));
    }

    auto* context = JSWebAssemblyStreamingContext::create(vm, promise, nullptr, WTF::move(compileOptions));

    JSPromise* sourcePromise = JSPromise::resolvedPromise(globalObject, callFrame->argument(0));
    RETURN_IF_EXCEPTION(scope, JSValue::encode(promise->rejectWithCaughtException(vm, scope)));

    sourcePromise->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::WebAssemblyCompileStreaming, nullptr, context);
    return JSValue::encode(promise);
}

/**
 * namespace WebAssembly {
 *     Promise<WebAssemblyInstantiatedSource> instantiateStreaming(Response source, optional object importObject, optional WebAssemblyCompileOptions options);
 *     Promise<WebAssemblyInstantiatedSource> instantiateStreaming(Promise<Response> source, optional object importObject, optional WebAssemblyCompileOptions options);
 * }
 *
 * See https://webassembly.github.io/spec/web-api/index.html#dom-webassembly-instantiatestreaming
 */
JSC_DEFINE_HOST_FUNCTION(webAssemblyInstantiateStreamingFunc, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (!globalObject->webAssemblyEnabled()) [[unlikely]] {
        auto error = createJSWebAssemblyCompileError(globalObject, vm, globalObject->webAssemblyDisabledErrorMessage());
        RELEASE_AND_RETURN(scope, JSValue::encode(JSPromise::rejectedPromise(globalObject, error)));
    }

    auto* promise = JSPromise::create(vm, globalObject->promiseStructure());

    JSValue importArgument = callFrame->argument(1);
    JSObject* importObject = importArgument.getObject();
    if (!importArgument.isUndefined() && !importObject) [[unlikely]] {
        promise->reject(vm, createTypeError(globalObject, "second argument to WebAssembly.instantiateStreaming must be undefined or an Object"_s, defaultSourceAppender, runtimeTypeForValue(importArgument)));
        RELEASE_AND_RETURN(scope, JSValue::encode(promise));
    }

    std::optional<WebAssemblyCompileOptions> compileOptions;
    if (WebAssemblyCompileOptions::isAnyOptionEnabled()) {
        JSValue compileOptionsArgument = callFrame->argument(2);
        JSObject* compileOptionsObject = compileOptionsArgument.getObject();
        if (!compileOptionsArgument.isUndefined() && !compileOptionsObject) [[unlikely]] {
            promise->reject(vm, createTypeError(globalObject, "third argument to WebAssembly.instantiateStreaming must be undefined or an Object"_s, defaultSourceAppender, runtimeTypeForValue(compileOptionsArgument)));
            RELEASE_AND_RETURN(scope, JSValue::encode(promise));
        }
        compileOptions = WebAssemblyCompileOptions::tryCreate(globalObject, compileOptionsObject);
        if (scope.exception()) [[unlikely]]
            RELEASE_AND_RETURN(scope, JSValue::encode(promise->rejectWithCaughtException(vm, scope)));
    }

    auto* context = JSWebAssemblyStreamingContext::create(vm, promise, importObject, WTF::move(compileOptions));

    JSPromise* sourcePromise = JSPromise::resolvedPromise(globalObject, callFrame->argument(0));
    RETURN_IF_EXCEPTION(scope, JSValue::encode(promise->rejectWithCaughtException(vm, scope)));

    sourcePromise->performPromiseThenWithInternalMicrotask(vm, InternalMicrotask::WebAssemblyInstantiateStreaming, nullptr, context);
    return JSValue::encode(promise);
}

JSC_DEFINE_HOST_FUNCTION(webAssemblyGetterJSTag, (JSGlobalObject* globalObject, CallFrame*))
{
    // https://webassembly.github.io/exception-handling/js-api/#dom-webassembly-jstag
    return JSValue::encode(globalObject->webAssemblyJSTag());
}

} // namespace JSC

#endif // ENABLE(WEBASSEMBLY)
