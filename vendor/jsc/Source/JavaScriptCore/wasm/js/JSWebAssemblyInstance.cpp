/*
 * Copyright (C) 2016-2024 Apple Inc. All rights reserved.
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
#include "JSWebAssemblyInstance.h"

#if ENABLE(WEBASSEMBLY)

#include "AOTRemovableFeature.h"
#include "AOTRuntimeReporter.h"
#include "AbstractModuleRecord.h"
#include "JSCInlines.h"
#include "JSModuleNamespaceObject.h"
#include "JSWebAssemblyArrayInlines.h"
#include "JSWebAssemblyCompileError.h"
#include "JSWebAssemblyHelpers.h"
#include "JSWebAssemblyLinkError.h"
#include "JSWebAssemblyMemory.h"
#include "JSWebAssemblyModule.h"
#include "JSWebAssemblyStruct.h"
#include "JSWebAssemblyTag.h"
#include "WasmCodeInImage.h"
#include "Register.h"
#include "VMTrapsInlines.h"
#include "WasmBaselineData.h"
#include "WasmConstExprGenerator.h"
#include "WasmDebugServer.h"
#include "WasmModuleInformation.h"
#include "WasmTag.h"
#include "WasmTypeDefinitionInlines.h"
#include "WebAssemblyBuiltin.h"
#include "WebAssemblyFunctionBase.h"
#include "WebAssemblyModuleRecord.h"
#include "WebAssemblyWrapperFunction.h"
#include <wtf/CheckedArithmetic.h>
#include <wtf/StdLibExtras.h>
#include <wtf/text/MakeString.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

using Wasm::CalleeGroup;
using Wasm::CompilationMode;
using Wasm::CreationMode;
using Wasm::Element;
using Wasm::Global;
using Wasm::GlobalInformation;
using Wasm::Memory;
using Wasm::ModuleInformation;
using Wasm::RTTKind;
using Wasm::Table;
using Wasm::Tag;
using Wasm::Type;
using Wasm::TypeIndex;
using Wasm::TypeInformation;
using Wasm::FunctionSpaceIndex;
using Wasm::isRefType;

const ClassInfo JSWebAssemblyInstance::s_info = { "WebAssembly.Instance"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSWebAssemblyInstance) };

Structure* JSWebAssemblyInstance::createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
{
    return Structure::create(vm, globalObject, prototype, TypeInfo(WebAssemblyInstanceType, StructureFlags), info());
}

JSWebAssemblyInstance::JSWebAssemblyInstance(VM& vm, Structure* structure, JSWebAssemblyModule* module, WebAssemblyModuleRecord* moduleRecord, RefPtr<SourceProvider>&& sourceProvider)
    : Base(vm, structure)
    , m_vm(&vm)
    , m_jsModule(module, WriteBarrierEarlyInit)
    , m_moduleRecord(moduleRecord, WriteBarrierEarlyInit)
    , m_memories(cachedMemoryBaseSizePairCount(module->module().moduleInformation()))
    , m_wasmMemories(cachedMemoryBaseSizePairCount(module->module().moduleInformation()))
    , m_tables(module->module().moduleInformation().tableCount())
    , m_module(module->module())
    , m_moduleInformation(module->moduleInformation())
    , m_sourceProvider(sourceProvider)
    , m_globalsToMark(m_moduleInformation->globalCount())
    , m_globalsToBinding(m_moduleInformation->globalCount())
    , m_numImportFunctions(m_moduleInformation->importFunctionCount())
    , m_passiveElements(m_moduleInformation->elementCount())
    , m_passiveDataSegments(m_moduleInformation->dataSegmentsCount())
    , m_tags(m_moduleInformation->exceptionIndexSpaceSize())
{
    for (unsigned i = 0; i < m_numImportFunctions; ++i)
        new (importFunctionInfo(i)) WasmOrJSImportableFunctionCallLinkInfo();

    zeroSpan(cachedMemoryBaseSizePairs());

    for (unsigned i = 0; i < m_moduleInformation->memoryCount(); ++i) {
        if (m_moduleInformation->memory(i).isMemory64())
            m_memoryIsMemory64Bits.set(i);
    }

    m_globals = globals().data();
    memset(reinterpret_cast<uint8_t*>(globals().data()), 0, globals().size_bytes());
    for (unsigned i = 0; i < m_moduleInformation->globals.size(); ++i) {
        const GlobalInformation& global = m_moduleInformation->globals[i];
        if (global.bindingMode == GlobalInformation::BindingMode::Portable) {
            // This is kept alive by JSWebAssemblyInstance -> JSWebAssemblyGlobal -> binding.
            m_globalsToBinding.set(i);
        } else if (isRefType(global.type)) {
            // This is kept alive by JSWebAssemblyInstance -> binding.
            m_globalsToMark.set(i);
        }
    }

    memset(reinterpret_cast<uint8_t*>(tables().data()), 0, tables().size_bytes());
    for (unsigned elementIndex = 0; elementIndex < m_moduleInformation->elementCount(); ++elementIndex) {
        const auto& element = m_moduleInformation->elements[elementIndex];
        if (element.isPassive())
            m_passiveElements.quickSet(elementIndex);
    }

    for (unsigned dataSegmentIndex = 0; dataSegmentIndex < m_moduleInformation->dataSegmentsCount(); ++dataSegmentIndex) {
        if (m_moduleInformation->data[dataSegmentIndex].isPassive())
            m_passiveDataSegments.quickSet(dataSegmentIndex);
    }

    memset(reinterpret_cast<uint8_t*>(baselineDatas().data()), 0, baselineDatas().size_bytes());
    zeroSpan(asMutableByteSpan(functionWrappers()));
    if (m_moduleInformation->hasGCObjectTypes()) {
        memset(reinterpret_cast<uint8_t*>(gcObjectStructureIDs().data()), 0, gcObjectStructureIDs().size_bytes());
        CompleteSubspace* subspace = JSWebAssemblyArray::subspaceFor<JSWebAssemblyArray, SubspaceAccess::OnMainThread>(vm);
        CompleteSubspace* structSubspace = JSWebAssemblyStruct::subspaceFor<JSWebAssemblyStruct, SubspaceAccess::OnMainThread>(vm);
        RELEASE_ASSERT(subspace == structSubspace);
        subspace->prepareAllAllocators();
        memcpySpan(allocators(), subspace->allocatorsForSizeSteps());
    }
}

void JSWebAssemblyInstance::finishCreation(VM& vm)
{
    Base::finishCreation(vm);
    ASSERT(inherits(info()));

    // FIXME: We should only generate these structures if the module uses GC objects.
    for (unsigned i = 0; i < m_moduleInformation->typeCount(); ++i) {
        Wasm::TypeSignatureIndex typeSignatureIndex(i);
        Ref rtt = m_moduleInformation->rtt(typeSignatureIndex);
        if (rtt->kind() == RTTKind::Array)
            gcObjectStructureID(i).set(vm, this, JSWebAssemblyArray::createStructure(vm, WTF::move(rtt)));
        else if (rtt->kind() == RTTKind::Struct)
            gcObjectStructureID(i).set(vm, this, JSWebAssemblyStruct::createStructure(vm, WTF::move(rtt)));
    }

    m_vm->traps().registerMirror(m_stackMirror);

    // Now, JSWebAssemblyInstance is fully initialized. Expose it to the concurrent compiler.
    m_anchor = m_module->registerAnchor(this);
}

JSWebAssemblyInstance::~JSWebAssemblyInstance()
{
    if (m_anchor) {
        m_anchor->tearDown();
        m_anchor = nullptr;
    }

    m_vm->traps().unregisterMirror(m_stackMirror);
    clearJSCallICs(*m_vm);

    for (auto& slot : importFunctionInfos())
        std::destroy_at(&slot);

    for (auto& slot : tables())
        std::destroy_at(&slot);

    for (auto& slot : baselineDatas())
        std::destroy_at(&slot);
}

NEVER_INLINE void JSWebAssemblyInstance::destroy(JSCell* cell)
{
    JSC_REMOVABLE_DEFINITION(WebAssembly, &JSWebAssemblyInstance::destroy);
    JSC_REMOVABLE_DEFINITION(WebAssembly, &JSWebAssemblyInstance::destroy);
    static_cast<JSWebAssemblyInstance*>(cell)->JSWebAssemblyInstance::~JSWebAssemblyInstance();
}

template<typename Visitor>
void JSWebAssemblyInstance::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    JSC_REMOVABLE_DEFINITION(WebAssembly, static_cast<void (*)(JSCell*, Visitor&)>(&JSWebAssemblyInstance::visitChildren));
    auto* thisObject = uncheckedDowncast<JSWebAssemblyInstance>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());

    Base::visitChildren(thisObject, visitor);
    visitor.append(thisObject->m_jsModule);
    visitor.append(thisObject->m_moduleRecord);
    for (auto& memory : thisObject->m_memories)
        visitor.append(memory);
    for (auto& table : thisObject->m_tables)
        visitor.append(table);
    for (unsigned i = 0; i < thisObject->numImportFunctions(); ++i)
        visitor.append(thisObject->importFunction(i));

    for (size_t i : thisObject->globalsToBinding()) {
        Global* binding = thisObject->getGlobalBinding(i);
        if (binding)
            visitor.appendUnbarriered(binding->owner());
    }
    for (size_t i : thisObject->globalsToMark())
        visitor.appendUnbarriered(JSValue::decode(thisObject->loadI64Global(i)));

    const auto& moduleInformation = thisObject->moduleInformation();
    if (moduleInformation.hasGCObjectTypes()) {
        for (unsigned i = 0; i < moduleInformation.typeCount(); ++i)
            visitor.append(thisObject->gcObjectStructureID(i));
    }

    for (auto& wrapper : thisObject->functionWrappers())
        visitor.append(wrapper);
    Locker locker { cell->cellLock() };
    for (auto& entry : thisObject->m_constantExpressionValues)
        visitor.append(entry.value);
    for (auto& entry : thisObject->m_tagWrappers)
        visitor.append(entry.value);
    for (auto& entry : thisObject->m_importedGlobalWrappers)
        visitor.append(entry.value);
}

DEFINE_VISIT_CHILDREN(JSWebAssemblyInstance);

void JSWebAssemblyInstance::initializeImports(JSGlobalObject* globalObject, JSObject* importObject, CreationMode creationMode)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    m_moduleRecord->prepareLink(vm, this);
    if (creationMode == CreationMode::FromJS) {
        m_moduleRecord->link(globalObject, nullptr);
        RETURN_IF_EXCEPTION(scope, void());
        m_moduleRecord->initializeImports(globalObject, importObject, creationMode);
        RETURN_IF_EXCEPTION(scope, void());
    }
}

void JSWebAssemblyInstance::finalizeCreation(VM& vm, JSGlobalObject* globalObject, Ref<CalleeGroup>&& wasmCalleeGroup, CreationMode creationMode)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (!wasmCalleeGroup->runnable()) {
        throwException(globalObject, scope, createJSWebAssemblyLinkError(globalObject, vm, wasmCalleeGroup->errorMessage()));
        return;
    }

    // When memory is imported, we will initialize all memory modes with the initial IPInt compilation
    // results, so that later when memory imports become available, the appropriate CalleeGroup can be used.
    // If IPInt is disabled, we instead defer compilation to module evaluation.
    // If the code is already compiled, e.g. the module was already instantiated before, we do not re-initialize.
    if (module().moduleInformation().hasMemoryImport())
        module().copyInitialCalleeGroupToAllMemoryModes(memory0Mode());


    RELEASE_ASSERT(wasmCalleeGroup->isSafeToRun(memory0Mode()));

    for (unsigned importFunctionNum = 0; importFunctionNum < numImportFunctions(); ++importFunctionNum) {
        auto functionSpaceIndex = FunctionSpaceIndex(importFunctionNum);
        auto* info = importFunctionInfo(importFunctionNum);
        if (!info->boxedCallee || info->isJS()) {
            // the import is a JS function
            CodePtr<WasmEntryPtrTag> stubInImage = wasmCalleeGroup->javaScriptImportStubInImage(functionSpaceIndex);
            info->importFunctionStub = stubInImage ? stubInImage : module().importFunctionStub(functionSpaceIndex);
            auto callLinkInfo = makeUnique<DataOnlyCallLinkInfo>();
            callLinkInfo->initialize(vm, nullptr, CallLinkInfo::CallType::Call, CodeOrigin { });
            WTF::storeStoreFence(); // CallLinkInfo is visited by concurrent GC already, thus, when we add it, we must ensure that it is fully initialized.
            info->callLinkInfo = WTF::move(callLinkInfo);
            vm.writeBarrier(this); // Materialized CallLinkInfo and we need rescan of JSWebAssemblyInstance.
        } else {
            // the import is a Wasm function or a builtin
            auto calleeBits = info->boxedCallee;
            if (calleeBits.isNativeCallee()) {
                auto* callee = uncheckedDowncast<Wasm::Callee>(calleeBits.asNativeCallee());
                // if the callee is a builtin, info->importFunctionStub has already been set
                if (callee->compilationMode() != CompilationMode::WasmBuiltinMode)
                    info->importFunctionStub = wasmCalleeGroup->wasmToWasmExitStub(functionSpaceIndex);
            }
        }
    }

    if (creationMode == CreationMode::FromJS) {
        m_moduleRecord->initializeExports(globalObject);
        RETURN_IF_EXCEPTION(scope, void());

        JSValue startResult = m_moduleRecord->evaluate(globalObject);
        UNUSED_PARAM(startResult);
        RETURN_IF_EXCEPTION(scope, void());
    }
}

void JSWebAssemblyInstance::adoptCalleeGroup(const CalleeGroup& calleeGroup)
{
    m_imageCodePointers = calleeGroup.imageCodePointers();
#if ENABLE(AOT)
    if (vm().hasCompiledCode()) [[unlikely]] {
        AOT::countEvent(vm(), m_imageCodePointers ? AOT::RuntimeCounterID::WasmInstancesUsingImageCode : AOT::RuntimeCounterID::WasmInstancesInterpreted);
#if ENABLE(WEBASSEMBLY_OMGJIT)
        if (m_imageCodePointers && Wasm::CodeInImage::flavorFor(module().moduleInformation(), calleeGroup.mode()) == Wasm::ImageCodeFlavor::Checking)
            AOT::countEvent(vm(), AOT::RuntimeCounterID::WasmInstancesUsingCheckingCode);
#endif
    }
#endif
    module().createInterpreterMetadataIfNeeded(calleeGroup);
}

Identifier JSWebAssemblyInstance::createPrivateModuleKey()
{
    return Identifier::fromUid(PrivateName(PrivateName::Description, "WebAssemblyInstance"_s));
}

size_t JSWebAssemblyInstance::allocationSize(const Wasm::ModuleInformation& info)
{
    return offsetOfFunctionWrapper(info, info.functionIndexSpaceSize());
}


JSWebAssemblyInstance* JSWebAssemblyInstance::tryCreate(VM& vm, Structure* instanceStructure, JSGlobalObject* globalObject, JSModuleLoader* moduleLoader, const Identifier& moduleKey, JSWebAssemblyModule* jsModule, JSObject* importObject, CreationMode creationMode, RefPtr<SourceProvider>&& provider)
{
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    const ModuleInformation& moduleInformation = jsModule->moduleInformation();

    auto exception = [&] (JSObject* error) {
        throwException(globalObject, throwScope, error);
        return nullptr;
    };

    // Disabled by CSP: https://w3c.github.io/webappsec-csp/#can-compile-wasm-bytes
    if (!globalObject->webAssemblyEnabled())
        return exception(createJSWebAssemblyCompileError(globalObject, vm, globalObject->webAssemblyDisabledErrorMessage()));

    WebAssemblyModuleRecord* moduleRecord = WebAssemblyModuleRecord::create(globalObject, vm, globalObject->webAssemblyModuleRecordStructure(), moduleLoader, moduleKey, moduleInformation);
    RETURN_IF_EXCEPTION(throwScope, nullptr);

    // FIXME: These objects could be pretty big we should try to throw OOM here.
    void* cell = tryAllocateCell<JSWebAssemblyInstance>(vm, allocationSize(moduleInformation));
    if (!cell) {
        throwOutOfMemoryError(globalObject, throwScope);
        return nullptr;
    }

    auto* jsInstance = new (NotNull, cell) JSWebAssemblyInstance(vm, instanceStructure, jsModule, moduleRecord, WTF::move(provider));
    jsInstance->finishCreation(vm);
    RETURN_IF_EXCEPTION(throwScope, nullptr);

    if (creationMode == CreationMode::FromJS) {
        // If the list of module.imports is not empty and Type(importObject) is not Object, a TypeError is thrown.
        if (moduleInformation.imports.size() && !importObject)
            return exception(createTypeError(globalObject, "can't make WebAssembly.Instance because there is no imports Object and the WebAssembly.Module requires imports"_s));
    }

    auto isReservedESMName = [](const Wasm::Name& name) {
        return startsWith(name.span(), "wasm:"_s) || startsWith(name.span(), "wasm-js:"_s);
    };
    const bool fromModuleLoader = creationMode == CreationMode::FromModuleLoader;

    // For each import i in module.imports:
    {
        const auto importNames = jsModule->importNames(vm);
        IdentifierSet specifiers;
        for (size_t importIndex = 0; importIndex < moduleInformation.imports.size(); ++importIndex) {
            const auto& import = moduleInformation.imports[importIndex];
            const auto& moduleName = importNames[importIndex].module;
            const auto& fieldName = importNames[importIndex].field;
            bool skipRequestedModule = false;
            if (fromModuleLoader) {
                const bool isStringConstantImport = moduleInformation.importedStringConstantsEquals(import.module);
                bool isBuiltinImport = false;
                if (!isStringConstantImport && moduleInformation.builtinSetsInclude(import.module)) {
                    if (const auto* builtinSet = WebAssemblyBuiltinRegistry::singleton().findByQualifiedName(makeString(import.module)))
                        isBuiltinImport = builtinSet->findBuiltin(makeString(import.field));
                }
                if (!isStringConstantImport && !isBuiltinImport) {
                    if (startsWith(import.module.span(), "wasm-js:"_s))
                        return exception(createJSWebAssemblyLinkError(globalObject, vm, makeString("Import module '"_s, StringView(moduleName.impl()), "' is reserved"_s)));
                    if (isReservedESMName(import.field))
                        return exception(createJSWebAssemblyLinkError(globalObject, vm, makeString("Import name '"_s, StringView(fieldName.impl()), "' is reserved"_s)));
                } else
                    skipRequestedModule = true;
            }
            if (!skipRequestedModule) {
                auto result = specifiers.add(moduleName.impl());
                if (result.isNewEntry)
                    moduleRecord->appendRequestedModule(moduleName, nullptr);
            }
            moduleRecord->addImportEntry(WebAssemblyModuleRecord::ImportEntry {
                WebAssemblyModuleRecord::ImportEntryType::Single,
                ModulePhase::Evaluation,
                ScriptFetchParameters::Type::JavaScript,
                moduleName,
                fieldName,
                Identifier::fromUid(PrivateName(PrivateName::Description, "WebAssemblyImportName"_s)),
            });
        }
        ASSERT(moduleRecord->importEntries().size() == moduleInformation.imports.size());
    }

    if (fromModuleLoader) {
        for (auto& exp : moduleInformation.exports) {
            if (isReservedESMName(exp.field))
                return exception(createJSWebAssemblyLinkError(globalObject, vm, makeString("Export name '"_s, makeString(exp.field), "' is reserved"_s)));
        }
    }

    for (unsigned i = 0; i < moduleInformation.memoryCount(); i++) {
        const auto& mem = moduleInformation.memory(i);
        if (!mem.isImport()) {
            // We create a memory when it's a memory definition.
            auto* jsMemory = JSWebAssemblyMemory::create(vm, globalObject->webAssemblyMemoryStructure());

            RefPtr<Memory> memory = Memory::tryCreate(vm, mem.initial(), mem.maximum(), mem.isShared() ? MemorySharingMode::Shared : MemorySharingMode::Default, mem.addressType(), std::nullopt,
                [&vm, jsMemory](Memory::GrowSuccess, PageCount oldPageCount, PageCount newPageCount) {
                    jsMemory->growSuccessCallback(vm, oldPageCount, newPageCount);
                }
            );
            if (!memory)
                return exception(createOutOfMemoryError(globalObject));

            jsMemory->adopt(memory.releaseNonNull());
            jsInstance->setMemory(vm, i, jsMemory);
            RETURN_IF_EXCEPTION(throwScope, nullptr);
        }
    }

    // If there are no memories, there must be a dummy memory.
    // If there is at least 1 memory but there are imports, it will crash if there is no dummy memory.
    // Trying to access memory 0 will crash if memoryCount is 0.
    if (!moduleInformation.memoryCount() || !jsInstance->memory(0)) {
        // Make sure we have a dummy memory, so that wasm -> wasm thunks avoid checking for a nullptr Memory when trying to set pinned registers.
        // When there is a memory import, this will be replaced later in the module record import initialization.
        auto* jsMemory = JSWebAssemblyMemory::create(vm, globalObject->webAssemblyMemoryStructure());
        jsMemory->adopt(Memory::create());
        jsInstance->setDummyMemory(vm, jsMemory);
        RETURN_IF_EXCEPTION(throwScope, nullptr);
    }


#if ENABLE(WEBASSEMBLY_DEBUGGER)
    // Register with debugger after memory and anchor are fully initialized.
    if (Options::enableWasmDebugger()) [[unlikely]]
        Wasm::DebugServer::singleton().trackInstance(jsInstance);
#endif

    return jsInstance;
}

NEVER_INLINE void JSWebAssemblyInstance::clearJSCallICs(VM& vm)
{
    JSC_REMOVABLE_DEFINITION(WebAssembly, &JSWebAssemblyInstance::clearJSCallICs);
    for (unsigned index = 0; index < numImportFunctions(); ++index) {
        auto* info = importFunctionInfo(index);
        if (auto* callLinkInfo = info->callLinkInfo.get())
            callLinkInfo->unlinkOrUpgrade(vm, nullptr, nullptr);
    }
}

void JSWebAssemblyInstance::reconcileWeakReferencesAtGCEnd(VM& vm, CollectionScope)
{
    for (unsigned index = 0; index < numImportFunctions(); ++index) {
        auto* info = importFunctionInfo(index);
        if (auto* callLinkInfo = info->callLinkInfo.get())
            callLinkInfo->reconcileWeakReferencesAtGCEnd(vm);
    }
}

void JSWebAssemblyInstance::setGlobal(unsigned i, JSValue value)
{
    Global::Value& slot = m_globals[i];
    if (m_globalsToBinding.get(i)) {
        Global* global = getGlobalBinding(i);
        if (!global)
            return;
        global->valuePointer()->m_externref.set(vm(), global->owner(), value);
        return;
    }
    slot.m_externref.set(vm(), this, value);
}

JSValue JSWebAssemblyInstance::getFunctionWrapper(unsigned i) const
{
    ASSERT(i < functionWrappers().size());
    JSValue value = functionWrappers()[i].get();
    return value ? value : jsNull();
}

void JSWebAssemblyInstance::setFunctionWrapper(unsigned i, JSValue value)
{
    ASSERT(i < functionWrappers().size());
    ASSERT(value.isCallable());
    ASSERT(!functionWrappers()[i].get());
    functionWrappers()[i].set(vm(), this, value);
    ASSERT(getFunctionWrapper(i) == value);
}

void JSWebAssemblyInstance::setTagWrapper(VM& vm, unsigned index, JSWebAssemblyTag* tag)
{
    ASSERT(tag);
    Locker locker { cellLock() };
    ASSERT(!m_tagWrappers.contains(index));
    m_tagWrappers.set(index, WriteBarrier<JSWebAssemblyTag>(vm, this, tag));
}

JSWebAssemblyTag* JSWebAssemblyInstance::tagWrapper(unsigned index) const
{
    Locker locker { cellLock() };
    auto iterator = m_tagWrappers.find(index);
    if (iterator == m_tagWrappers.end())
        return nullptr;
    return iterator->value.get();
}

void JSWebAssemblyInstance::setImportedGlobalWrapper(VM& vm, unsigned index, JSWebAssemblyGlobal* global)
{
    ASSERT(global);
    Locker locker { cellLock() };
    m_importedGlobalWrappers.set(index, WriteBarrier<JSWebAssemblyGlobal>(vm, this, global));
}

JSWebAssemblyGlobal* JSWebAssemblyInstance::importedGlobalWrapper(unsigned index) const
{
    Locker locker { cellLock() };
    auto iterator = m_importedGlobalWrappers.find(index);
    if (iterator == m_importedGlobalWrappers.end())
        return nullptr;
    return iterator->value.get();
}

JSValue JSWebAssemblyInstance::ensureFunctionWrapper(FunctionSpaceIndex functionIndexSpace)
{
    JSValue wrapper = getFunctionWrapper(functionIndexSpace);
    if (!wrapper.isNull())
        return wrapper;

    JSGlobalObject* globalObject = this->realm();
    VM& vm = globalObject->vm();

    if (isImportFunction(functionIndexSpace)) {
        JSObject* functionImport = getImportFunctionObject(functionIndexSpace, globalObject);
        if (isWebAssemblyHostFunction(functionImport))
            wrapper = functionImport;
        else {
            Ref rtt = m_module->rttFromFunctionIndexSpace(functionIndexSpace);
            wrapper = WebAssemblyWrapperFunction::create(vm, globalObject, globalObject->webAssemblyWrapperFunctionStructure(), functionImport, functionIndexSpace, this, WTF::move(rtt));
        }
    } else {
        Wasm::CalleeGroup* calleeGroup = this->calleeGroup();
        auto wasmCallee = calleeGroup->wasmCalleeFromFunctionIndexSpace(functionIndexSpace);
        ASSERT(wasmCallee);
        Ref rtt = m_module->rttFromFunctionIndexSpace(functionIndexSpace);
        WebAssemblyFunction* function = WebAssemblyFunction::create(vm, globalObject, globalObject->webAssemblyFunctionStructure(), rtt->argumentCount(), makeString(functionIndexSpace.rawIndex()), this, *wasmCallee, calleeGroup->entrypointFromFunctionIndexSpace(functionIndexSpace), WTF::move(rtt));
        wrapper = function;
    }

    ASSERT(wrapper.isCallable());
    setFunctionWrapper(functionIndexSpace, wrapper);
    return wrapper;
}

Table* JSWebAssemblyInstance::table(unsigned i)
{
    return tables()[i].get();
}

void JSWebAssemblyInstance::tableCopy(uint32_t dstOffset, uint32_t srcOffset, uint32_t length, uint32_t dstTableIndex, uint32_t srcTableIndex)
{
    auto span = tables();
    Table* dstTable = span[dstTableIndex].get();
    Table* srcTable = span[srcTableIndex].get();
    RELEASE_ASSERT(dstTable->type() == srcTable->type());

    auto forEachTableElement = [&](auto fn) {
        if (dstTable == srcTable && dstOffset == srcOffset)
            return;
        if (dstOffset > srcOffset) {
            for (uint32_t index = length; index--;)
                fn(dstTable, srcTable, dstOffset + index, srcOffset + index);
            return;
        }
        for (uint32_t index = 0; index < length; ++index)
            fn(dstTable, srcTable, dstOffset + index, srcOffset + index);
    };

    if (dstTable->isExternrefTable()) {
        forEachTableElement([](Table* dstTable, Table* srcTable, uint32_t dstIndex, uint32_t srcIndex) {
            dstTable->copy(srcTable, dstIndex, srcIndex);
        });
        return;
    }

    forEachTableElement([](Table* dstTable, Table* srcTable, uint32_t dstIndex, uint32_t srcIndex) {
        dstTable->asFuncrefTable()->copyFunction(srcTable->asFuncrefTable(), dstIndex, srcIndex);
    });
}

void JSWebAssemblyInstance::elemDrop(uint32_t elementIndex)
{
    m_passiveElements.quickClear(elementIndex);
}

bool JSWebAssemblyInstance::memoryInit(uint64_t dstAddress, uint32_t srcAddress, uint32_t length, uint32_t dataSegmentIndex, uint8_t memoryIndex)
{
    RELEASE_ASSERT(dataSegmentIndex < module().moduleInformation().dataSegmentsCount());

    if (sumOverflows<uint32_t>(srcAddress, length))
        return false;

    Wasm::Segment segment = module().moduleInformation().data[dataSegmentIndex];
    const uint32_t segmentSizeInBytes = m_passiveDataSegments.quickGet(dataSegmentIndex) ? segment.bytes.size() : 0U;
    if (srcAddress + length > segmentSizeInBytes)
        return false;

    const uint8_t* segmentData = !length ? nullptr : segment.bytes.subspan(srcAddress).data();

    ASSERT(memoryIndex < m_moduleInformation->memoryCount());
    return memory(memoryIndex)->memory().init(dstAddress, segmentData, length);
}

void JSWebAssemblyInstance::dataDrop(uint32_t dataSegmentIndex)
{
    m_passiveDataSegments.quickClear(dataSegmentIndex);
}

const Element* JSWebAssemblyInstance::elementAt(unsigned index) const
{
    RELEASE_ASSERT(index < m_moduleInformation->elementCount());

    if (m_passiveElements.quickGet(index))
        return &m_moduleInformation->elements[index];
    return nullptr;
}

void JSWebAssemblyInstance::initElementSegment(uint32_t tableIndex, const Element& segment, uint32_t dstOffset, uint32_t srcOffset, uint32_t length)
{
    RELEASE_ASSERT(length <= segment.length());

    JSWebAssemblyTable* jsTable = this->jsTable(tableIndex);

    for (uint32_t index = 0; index < length; ++index) {
        const auto srcIndex = srcOffset + index;
        const auto dstIndex = dstOffset + index;
        const auto initType = segment.initTypes[srcIndex];
        const auto initialBitsOrIndex = segment.initialBitsOrIndices[srcIndex];

        if (initType == Element::InitializationType::FromRefNull) {
            jsTable->clear(dstIndex);
            continue;
        }

        if (initType == Element::InitializationType::FromRefFunc) {
            // FIXME: This essentially means we're exporting an import.
            // We need a story here. We need to create a WebAssemblyFunction
            // for the import.
            // https://bugs.webkit.org/show_bug.cgi?id=165510
            auto functionIndex = Wasm::FunctionSpaceIndex(initialBitsOrIndex);
            if (!isImportFunction(functionIndex)) {
                // Install wasm-side metadata only; the JS wrapper is materialized
                // on demand from table.get. Imports stay eager because their
                // callees do not carry a recoverable FunctionSpaceIndex.
                auto* funcRefTable = jsTable->table()->asFuncrefTable();
                ASSERT(funcRefTable);
                funcRefTable->setLazy(dstIndex, this, functionIndex);
                continue;
            }
            JSValue wrapper = ensureFunctionWrapper(functionIndex);
            ASSERT(wrapper.isCallable());
            jsTable->set(dstIndex, wrapper);
            continue;
        }

        JSValue initValue;
        if (initType == Element::InitializationType::FromGlobal)
            initValue = JSValue::decode(loadI64Global(initialBitsOrIndex));
        else {
            ASSERT(initType == Element::InitializationType::FromExtendedExpression);
            uint64_t result;
            bool success = ensureConstantExpressionValue(initialBitsOrIndex, segment.elementType, result);
            // FIXME: https://bugs.webkit.org/show_bug.cgi?id=264454
            // Currently this should never fail, as the parse phase already validated it.
            RELEASE_ASSERT(success);
            initValue = JSValue::decode(result);
        }

#if ASSERT_ENABLED
        if (jsTable->table()->isFuncrefTable()) {
            // Validation should guarantee that the table is for funcs, and the value is a func as well.
            if (initValue.isObject())
                ASSERT(is<WebAssemblyFunctionBase>(asObject(initValue)));
            else
                ASSERT(initValue.isNull());
        } else
            ASSERT(jsTable->table()->isExternrefTable());
#endif
        jsTable->set(dstIndex, initValue);
    }
}

bool JSWebAssemblyInstance::copyDataSegment(JSWebAssemblyArray* array, uint32_t segmentIndex, uint32_t offset, uint32_t lengthInBytes, uint8_t* values)
{
    // Fail if the data segment index is out of bounds
    RELEASE_ASSERT(segmentIndex < module().moduleInformation().dataSegmentsCount());
    // Otherwise, get the `segmentIndex`th data segment
    Wasm::Segment segment = module().moduleInformation().data[segmentIndex];
    const uint32_t segmentSizeInBytes = m_passiveDataSegments.quickGet(segmentIndex) ? segment.bytes.size() : 0U;

    // Caller checks that the (offset + lengthInBytes) calculation doesn't overflow
    if ((offset + lengthInBytes) > segmentSizeInBytes) {
        // The segment access would overflow; the caller must handle this error.
        return false;
    }
    // If size is 0, do nothing
    if (!lengthInBytes)
        return true;
    // Cast the data segment to a pointer
    const uint8_t* segmentData = segment.bytes.subspan(offset).data();

    // Copy the data from the segment into the out param vector
    if (array->elementsAreRefTypes()) {
        gcSafeMemcpy(std::bit_cast<uint64_t*>(values), std::bit_cast<const uint64_t*>(segmentData), lengthInBytes);
        m_vm->writeBarrier(array);
    } else
        memcpy(values, segmentData, lengthInBytes);

    return true;
}

void JSWebAssemblyInstance::copyElementSegment(JSWebAssemblyArray* array, const Element& segment, uint32_t srcOffset, uint32_t length, uint64_t* values)
{
    // Caller should have already checked that the (offset + length) calculation doesn't overflow int32,
    // and that the (offset + length) doesn't overflow the element segment
    ASSERT(!sumOverflows<uint32_t>(srcOffset, length));
    ASSERT((srcOffset + length) <= segment.length());

    auto set = [&](size_t index, uint64_t value) {
        values[index] = value;
        if (array->elementsAreRefTypes())
            m_vm->writeBarrier(array);
    };

    for (uint32_t i = 0; i < length; i++) {
        uint32_t srcIndex = srcOffset + i;
        const auto initType = segment.initTypes[srcIndex];
        const auto initialBitsOrIndex = segment.initialBitsOrIndices[srcIndex];

        // Represent the null function as the null JS value
        if (initType == Element::InitializationType::FromRefNull) {
            set(i, static_cast<uint64_t>(JSValue::encode(jsNull())));
            continue;
        }

        if (initType == Element::InitializationType::FromRefFunc) {
            uint32_t functionIndex = static_cast<uint32_t>(initialBitsOrIndex);

            JSValue value = ensureFunctionWrapper(FunctionSpaceIndex(functionIndex));
            ASSERT(value.isCallable());
            set(i, static_cast<uint64_t>(JSValue::encode(value)));
            continue;
        }

        if (initType == Element::InitializationType::FromGlobal) {
            set(i, loadI64Global(initialBitsOrIndex));
            continue;
        }

        ASSERT(initType == Element::InitializationType::FromExtendedExpression);
        uint64_t result;
        bool success = ensureConstantExpressionValue(initialBitsOrIndex, segment.elementType, result);
        // FIXME: https://bugs.webkit.org/show_bug.cgi?id=264454
        // Currently this should never fail, as the parse phase already validated it.
        RELEASE_ASSERT(success);
        set(i, result);
    }
}

std::expected<uint64_t, String> JSWebAssemblyInstance::evaluateConstantExpression(uint64_t constantExpressionIndex)
{
    const auto& constantExpression = m_moduleInformation->constantExpressions[constantExpressionIndex];
    return evaluateExtendedConstExpr(constantExpression, this, m_moduleInformation.get());
}

bool JSWebAssemblyInstance::ensureConstantExpressionValue(uint64_t constantExpressionIndex, Type expectedType, uint64_t& result)
{
    // The memo is scanned by the GC as a JSValue, so only reference-typed results may go in it.
    ASSERT_UNUSED(expectedType, isRefType(expectedType));

    if (auto found = m_constantExpressionValues.getOptional(constantExpressionIndex)) {
        result = JSValue::encode(found.value().get());
        return true;
    }

    auto evalResult = evaluateConstantExpression(constantExpressionIndex);
    if (!evalResult.has_value()) [[unlikely]]
        return false;
    result = evalResult.value();

    Locker locker { cellLock() };
    m_constantExpressionValues.set(constantExpressionIndex, WriteBarrier<Unknown>(vm(), this, JSValue::decode(result)));
    return true;
}

void JSWebAssemblyInstance::tableInit(uint32_t dstOffset, uint32_t srcOffset, uint32_t length, uint32_t elementIndex, uint32_t tableIndex)
{
    RELEASE_ASSERT(elementIndex < m_moduleInformation->elementCount());
    RELEASE_ASSERT(tableIndex < m_moduleInformation->tableCount());

    const Element* elementSegment = elementAt(elementIndex);
    RELEASE_ASSERT(elementSegment);
    RELEASE_ASSERT(elementSegment->isPassive());
    initElementSegment(tableIndex, *elementSegment, dstOffset, srcOffset, length);
}

void JSWebAssemblyInstance::setTable(unsigned i, Ref<Table>&& table)
{
    ASSERT(!this->table(i));
    // table0 has special handling for optimization.
    bool update = false;
    if (!i) {
        if (auto* funcTable = table->asFuncrefTable()) {
            funcTable->registerInstance(*this);
            update = true;
        }
    }
    tables()[i] = WTF::move(table);
    if (update)
        updateCachedTable0();
}

void JSWebAssemblyInstance::updateCachedTable0()
{
    RefPtr table0 = this->table(0);
    ASSERT(table0);
    RefPtr funcTable = table0->asFuncrefTable();
    ASSERT(funcTable);
    m_cachedTable0Buffer = funcTable->functions();
    m_cachedTable0Length = funcTable->length();
}

void JSWebAssemblyInstance::linkGlobal(unsigned i, Ref<Global>&& global)
{
    m_globals[i].m_pointer = global->valuePointer();
    m_linkedGlobals.set(i, WTF::move(global));
}

void JSWebAssemblyInstance::setTag(unsigned index, Ref<const Tag>&& tag)
{
    m_tags[index] = WTF::move(tag);
}

Wasm::BaselineData& JSWebAssemblyInstance::ensureBaselineData(Wasm::FunctionCodeIndex index)
{
    auto& slot = baselineData(index);
    if (!slot) [[unlikely]] {
        auto result = Wasm::BaselineData::create(m_module->ipintCallees().at(index.rawIndex()));
        WTF::storeStoreFence(); // Fully initialize BaselineData before exposing it to the concurrent compiler.
        slot = WTF::move(result);
    }
    return *slot;
}

JSObject* JSWebAssemblyInstance::getImportFunctionObject(unsigned importFunctionIndex, JSGlobalObject* globalObject)
{
    JSObject* fun = importFunction(importFunctionIndex).get();
    if (!fun) [[unlikely]] {
        // No fun means the import is a Wasm builtin, and we should use its jsWrapper().
        // The boxed callee in callLinkInfo is a WasmBuiltinCallee with a pointer to the builtin.
        auto* callLinkInfo = importFunctionInfo(importFunctionIndex);
        auto* callee = uncheckedDowncast<Wasm::WasmBuiltinCallee>(uncheckedDowncast<Wasm::Callee>(callLinkInfo->boxedCallee.asNativeCallee()));
        ASSERT(callee->compilationMode() == Wasm::CompilationMode::WasmBuiltinMode);
        const WebAssemblyBuiltin* builtin = callee->builtin();
        fun = builtin->jsWrapper(globalObject);
    }
    return fun;
}

} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(WEBASSEMBLY)
