/*
 * Copyright (C) 2016-2025 Apple Inc. All rights reserved.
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

#include <wtf/Platform.h>

#if ENABLE(WEBASSEMBLY)

#include "AOTRemovableFeature.h"
#include "CallLinkInfo.h"
#include "JSDestructibleObject.h"
#include "JSWebAssemblyGlobal.h"
#include "JSWebAssemblyMemory.h"
#include "JSWebAssemblyTable.h"
#include "StackManager.h"
#include "WasmCalleeGroup.h"
#include "WasmCreationMode.h"
#include "WasmFormat.h"
#include "WasmGlobal.h"
#include "WasmInstanceAnchor.h"
#include "WasmLimits.h"
#include "WasmMemory.h"
#include "WasmModule.h"
#include "WasmModuleInformation.h"
#include "WasmTable.h"
#include "WebAssemblyBuiltin.h"
#include "WebAssemblyFunction.h"
#include "WebAssemblyGCStructure.h"
#include "WriteBarrier.h"
#include <wtf/BitSet.h>
#include <wtf/BitVector.h>
#include <wtf/FixedVector.h>
#include <wtf/Ref.h>
#include <wtf/RefPtr.h>
#include <wtf/ThreadSafeWeakPtr.h>

#if ENABLE(WEBASSEMBLY_DEBUGGER)
#include <JavaScriptCore/WasmVirtualAddress.h>
#endif

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

class JSModuleLoader;
class JSModuleNamespaceObject;
class JSWebAssemblyArray;
class JSWebAssemblyModule;
class JSWebAssemblyTag;
class WebAssemblyModuleRecord;

namespace Wasm {

class BaselineData;

}

// The layout of a JSWebAssemblyInstance is
//     { struct JSWebAssemblyInstance }[ WasmMemoryBaseAndSize ][ WriteBarrierStructureID ][ Global::Value ][ WasmOrJSImportableFunctionCallLinkInfo ][ Wasm::Table* ][ Wasm::BaselineData* ][ Allocator ][ WriteBarrier<Unknown> function wrappers ]
// in a compound TrailingArray-like format.
class JSWebAssemblyInstance final : public JSNonFinalObject {
    friend class LLIntOffsetsExtractor;
    using WasmOrJSImportableFunctionCallLinkInfo = Wasm::WasmOrJSImportableFunctionCallLinkInfo;

public:
    using Base = JSNonFinalObject;
    static constexpr DestructionMode needsDestruction = NeedsDestruction;
    static void destroy(JSCell*);

    template<typename CellType, SubspaceAccess mode>
    static GCClient::PreciseSubspace* subspaceFor(VM& vm)
    {
        return vm.webAssemblyInstanceSpace<mode>();
    }

    static Identifier createPrivateModuleKey();

    static JSWebAssemblyInstance* tryCreate(VM&, Structure*, JSGlobalObject*, JSModuleLoader*, const Identifier& moduleKey, JSWebAssemblyModule*, JSObject* importObject, Wasm::CreationMode, RefPtr<SourceProvider>&&);
    static Structure* createStructure(VM&, JSGlobalObject*, JSValue);

    DECLARE_EXPORT_INFO;

    DECLARE_VISIT_CHILDREN;

    void initializeImports(JSGlobalObject*, JSObject* importObject, Wasm::CreationMode);
    void finalizeCreation(VM&, JSGlobalObject*, Ref<Wasm::CalleeGroup>&&, Wasm::CreationMode);
    void adoptCalleeGroup(const Wasm::CalleeGroup&);
    void* const* imageCodePointers() const { return m_imageCodePointers; }

    WebAssemblyModuleRecord* moduleRecord() LIFETIME_BOUND { return m_moduleRecord.get(); }

    JSWebAssemblyMemory* memory(unsigned i) const { return m_memories[i].get(); }

    void updateCachedMemoryBaseSizePair(unsigned i)
    {
        cachedMemoryBaseSizePairs()[i] = {
            m_memories[i]->basePointer(),
            m_memories[i]->mappedCapacity()
        };
    }

    void setMemory(VM& vm, unsigned i, JSWebAssemblyMemory* value)
    {
        if (!i)
            RELEASE_ASSERT(!m_wasmMemory);

        m_memories[i].set(vm, this, value);
        m_wasmMemories[i] = value->memory();
        if (!i)
            m_wasmMemory = m_wasmMemories[i];

        value->memory().registerInstance(*this);
        {
            Locker locker { value->memory().handle().lock() };
            cachedMemoryBaseSizePairs()[i] = { m_wasmMemories[i]->basePointer(), m_wasmMemories[i]->mappedCapacity() };
            if (!i) {
                WTF::storeStoreFence();
                m_cachedMemory0Size = m_wasmMemories[i]->size();
            }
        }
    }

    // FIXME: is setDummyMemory necessary at all?
    void setDummyMemory(VM& vm, JSWebAssemblyMemory* value)
    {
        // Do not set m_wasmMemory.
        RELEASE_ASSERT(!m_wasmMemory);

        // If there are any imported memories, they will be filled in later
        // If there are zero memories then there will be space for a dummy memory (handled in constructor)

        m_memories[0].set(vm, this, value);
        updateCachedMemoryBaseSizePair(0);
    }

    MemoryMode memory0Mode() const { return memory(0)->memory().mode(); }

    // FIXME: should we add a field for cached memory size? bounds checking size here is mappedCapacity
    struct WasmMemoryBaseAndSize {
        void* base;
        size_t size;
    };

    JSWebAssemblyTable* jsTable(unsigned i) { return m_tables[i].get(); }
    void setTable(VM& vm, uint32_t index, JSWebAssemblyTable* value)
    {
        ASSERT(index < m_tables.size());
        ASSERT(!table(index));
        m_tables[index].set(vm, this, value);
        setTable(index, *value->table());
    }

    void linkGlobal(VM& vm, uint32_t index, JSWebAssemblyGlobal* value)
    {
        ASSERT(value == value->global()->owner());
        linkGlobal(index, *value->global());
        vm.writeBarrier(this, value);
    }

    void setTagWrapper(VM&, unsigned index, JSWebAssemblyTag*);
    JSWebAssemblyTag* tagWrapper(unsigned index) const;
    void setImportedGlobalWrapper(VM&, unsigned index, JSWebAssemblyGlobal*);
    JSWebAssemblyGlobal* importedGlobalWrapper(unsigned index) const;

    JSWebAssemblyModule* jsModule() const LIFETIME_BOUND { return m_jsModule.get(); }
    const Wasm::ModuleInformation& moduleInformation() const LIFETIME_BOUND { return m_moduleInformation.get(); }

    void clearJSCallICs(VM&);
    void reconcileWeakReferencesAtGCEnd(VM&, CollectionScope);

    static constexpr ptrdiff_t offsetOfJSModule() { return OBJECT_OFFSETOF(JSWebAssemblyInstance, m_jsModule); }
    static constexpr ptrdiff_t offsetOfVM() { return OBJECT_OFFSETOF(JSWebAssemblyInstance, m_vm); }
    static constexpr ptrdiff_t offsetOfImageCodePointers() { return OBJECT_OFFSETOF(JSWebAssemblyInstance, m_imageCodePointers); }
    static constexpr ptrdiff_t offsetOfModuleRecord() { return OBJECT_OFFSETOF(JSWebAssemblyInstance, m_moduleRecord); }

    static constexpr ptrdiff_t offsetOfSoftStackLimit() { return OBJECT_OFFSETOF(JSWebAssemblyInstance, m_stackMirror) + StackManager::Mirror::offsetOfSoftStackLimit(); }

    Wasm::Module& module() const LIFETIME_BOUND { return m_module.get(); }
    SourceProvider* sourceProvider() const { return m_sourceProvider.get(); }
    SourceTaintedness taintedness() const { return m_sourceProvider->taintedness(); }
    URL sourceURL() const { return m_sourceProvider->sourceOrigin().url(); }
    Wasm::CalleeGroup* calleeGroup() const { return module().calleeGroupFor(memory0Mode()); }
    Wasm::Table* table(unsigned);
    void setTable(unsigned, Ref<Wasm::Table>&&);
    const Wasm::Element* elementAt(unsigned) const;

    // FIXME: Make this take a span.
    void initElementSegment(uint32_t tableIndex, const Wasm::Element& segment, uint32_t dstOffset, uint32_t srcOffset, uint32_t length);
    bool copyDataSegment(JSWebAssemblyArray*, uint32_t segmentIndex, uint32_t offset, uint32_t lengthInBytes, uint8_t* values);
    void copyElementSegment(JSWebAssemblyArray*, const Wasm::Element& segment, uint32_t srcOffset, uint32_t length, uint64_t* values);

    std::expected<uint64_t, String> evaluateConstantExpression(uint64_t constantExpressionIndex);

    bool isImportFunction(uint32_t functionIndex) const
    {
        return functionIndex < calleeGroup()->functionImportCount();
    }

    void tableInit(uint32_t dstOffset, uint32_t srcOffset, uint32_t length, uint32_t elementIndex, uint32_t tableIndex);

    void tableCopy(uint32_t dstOffset, uint32_t srcOffset, uint32_t length, uint32_t dstTableIndex, uint32_t srcTableIndex);

    void elemDrop(uint32_t elementIndex);

    bool memoryInit(uint64_t dstAddress, uint32_t srcAddress, uint32_t length, uint32_t dataSegmentIndex, uint8_t memoryIndex);

    void dataDrop(uint32_t dataSegmentIndex);

    void updateCachedMemories()
    {
        for (unsigned i = 0; i < m_wasmMemories.size(); ++i) {
            if (!m_wasmMemories[i])
                continue;
            cachedMemoryBaseSizePairs()[i] = { m_wasmMemories[i]->basePointer(), m_wasmMemories[i]->mappedCapacity() };
            if (!i)
                m_cachedMemory0Size = m_wasmMemories[i]->size();
        }
    }

    NEVER_INLINE void updateMatchingCachedMemoriesConcurrently(const SharedArrayBufferContents& grownMemory)
    {
        JSC_REMOVABLE_DEFINITION(WebAssembly, &JSWebAssemblyInstance::updateMatchingCachedMemoriesConcurrently);
        for (unsigned i = 0; i < m_wasmMemories.size(); ++i) {
            if (!m_wasmMemories[i] || m_wasmMemories[i]->shared() != &grownMemory)
                continue;
            cachedMemoryBaseSizePairs()[i] = { m_wasmMemories[i]->basePointer(), m_wasmMemories[i]->mappedCapacity() };
            if (!i)
                m_cachedMemory0Size = m_wasmMemories[i]->size();
        }
    }

    uint32_t cachedTable0Length() const { return m_cachedTable0Length; }
    Wasm::FuncRefTable::Function* cachedTable0Buffer() const { return m_cachedTable0Buffer; }

    void updateCachedTable0();

    int32_t loadI32Global(unsigned i) const
    {
        Wasm::Global::Value* slot = m_globals + i;
        if (m_globalsToBinding.get(i)) {
            slot = slot->m_pointer;
            if (!slot)
                return 0;
        }
        return slot->m_primitive;
    }
    int64_t loadI64Global(unsigned i) const
    {
        Wasm::Global::Value* slot = m_globals + i;
        if (m_globalsToBinding.get(i)) {
            slot = slot->m_pointer;
            if (!slot)
                return 0;
        }
        return slot->m_primitive;
    }
    void setGlobal(unsigned i, int64_t bits)
    {
        Wasm::Global::Value* slot = m_globals + i;
        if (m_globalsToBinding.get(i)) {
            slot = slot->m_pointer;
            if (!slot)
                return;
        }
        slot->m_primitive = bits;
    }

    v128_t loadV128Global(unsigned i) const
    {
        Wasm::Global::Value* slot = m_globals + i;
        if (m_globalsToBinding.get(i)) {
            slot = slot->m_pointer;
            if (!slot)
                return { };
        }
        return slot->m_vector;
    }
    void setGlobal(unsigned i, v128_t bits)
    {
        Wasm::Global::Value* slot = m_globals + i;
        if (m_globalsToBinding.get(i)) {
            slot = slot->m_pointer;
            if (!slot)
                return;
        }
        slot->m_vector = bits;
    }
    void setGlobal(unsigned, JSValue);
    void linkGlobal(unsigned, Ref<Wasm::Global>&&);
    const BitVector& globalsToMark() LIFETIME_BOUND { return m_globalsToMark; }
    const BitVector& globalsToBinding() LIFETIME_BOUND { return m_globalsToBinding; }
    JSValue getFunctionWrapper(unsigned) const;
    void setFunctionWrapper(unsigned, JSValue);
    JSValue ensureFunctionWrapper(Wasm::FunctionSpaceIndex);
    void setBuiltinCalleeBits(uint32_t builtinID, CalleeBits calleeBits) { m_builtinCalleeBits[builtinID] = calleeBits; }

    Wasm::Global* getGlobalBinding(unsigned i)
    {
        ASSERT(m_globalsToBinding.get(i));
        Wasm::Global::Value* pointer = m_globals[i].m_pointer;
        if (!pointer)
            return nullptr;
        return &Wasm::Global::fromBinding(*pointer);
    }

    static constexpr ptrdiff_t offsetOfCachedTable0Buffer() { return OBJECT_OFFSETOF(JSWebAssemblyInstance, m_cachedTable0Buffer); }
    static constexpr ptrdiff_t offsetOfCachedTable0Length() { return OBJECT_OFFSETOF(JSWebAssemblyInstance, m_cachedTable0Length); }
    static constexpr ptrdiff_t offsetOfBuiltinCalleeBits() { return OBJECT_OFFSETOF(JSWebAssemblyInstance, m_builtinCalleeBits); }
    using MemoryIsMemory64BitSet = WTF::BitSet<Wasm::maxMemories>;
#if CPU(REGISTER64)
    static_assert(sizeof(MemoryIsMemory64BitSet::WordType) == sizeof(uint64_t));
    static_assert(sizeof(MemoryIsMemory64BitSet) == sizeof(uint64_t) * ((Wasm::maxMemories + 63) / 64));
#endif
    static constexpr ptrdiff_t offsetOfMemoryIsMemory64Bits() { return OBJECT_OFFSETOF(JSWebAssemblyInstance, m_memoryIsMemory64Bits); }
    static constexpr ptrdiff_t offsetOfCachedMemory0Size() { return OBJECT_OFFSETOF(JSWebAssemblyInstance, m_cachedMemory0Size); }

    // Tail accessors.
    static_assert(sizeof(WasmMemoryBaseAndSize) == WTF::roundUpToMultipleOf<sizeof(uint64_t)>(sizeof(WasmMemoryBaseAndSize)), "We rely on this for the alignment to be correct");
    static constexpr ptrdiff_t offsetOfCachedMemoryBaseSizePair(unsigned index)
    {
        return roundUpToMultipleOf<alignof(WasmMemoryBaseAndSize)>(sizeof(JSWebAssemblyInstance)) + sizeof(WasmMemoryBaseAndSize) * index;
    }

    // Every entry into wasm loads the pinned base and bounds-checking registers from pair 0
    // without first asking whether the module declares a memory, so the slot has to exist even
    // when it only ever holds the dummy memory.
    static unsigned cachedMemoryBaseSizePairCount(const Wasm::ModuleInformation& info)
    {
        return std::max(1U, info.memoryCount());
    }

    // Type checks and global accesses are the most frequent instance loads in Wasm code, so their slots
    // come first, where a load's immediate offset can reach them.
    static ptrdiff_t offsetOfGCObjectStructureID(const Wasm::ModuleInformation& info, unsigned index)
    {
        return roundUpToMultipleOf<alignof(WriteBarrierStructureID)>(offsetOfCachedMemoryBaseSizePair(cachedMemoryBaseSizePairCount(info))) + sizeof(WriteBarrierStructureID) * index;
    }

    static unsigned gcObjectStructureIDCount(const Wasm::ModuleInformation& info)
    {
        return info.hasGCObjectTypes() ? info.typeCount() : 0;
    }

    static ptrdiff_t offsetOfGlobal(const Wasm::ModuleInformation& info, unsigned index)
    {
        return roundUpToMultipleOf<alignof(Wasm::Global::Value)>(offsetOfGCObjectStructureID(info, gcObjectStructureIDCount(info))) + sizeof(Wasm::Global::Value) * index;
    }

    static ptrdiff_t offsetOfImportFunctionInfo(const Wasm::ModuleInformation& info, unsigned index)
    {
        return WTF::roundUpToMultipleOf<alignof(WasmOrJSImportableFunctionCallLinkInfo)>(offsetOfGlobal(info, info.globalCount())) + sizeof(WasmOrJSImportableFunctionCallLinkInfo) * index;
    }

    static ptrdiff_t offsetOfTable(const Wasm::ModuleInformation& info, unsigned index)
    {
        return roundUpToMultipleOf<alignof(RefPtr<Wasm::Table>)>(offsetOfImportFunctionInfo(info, info.importFunctionCount())) + sizeof(RefPtr<Wasm::Table>) * index;
    }

    static ptrdiff_t offsetOfBaselineData(const Wasm::ModuleInformation& info, unsigned index)
    {
        return roundUpToMultipleOf<alignof(RefPtr<Wasm::BaselineData>)>(offsetOfTable(info, info.tableCount())) + sizeof(RefPtr<Wasm::BaselineData>) * index;
    }

    static ptrdiff_t offsetOfAllocatorForGCObject(const Wasm::ModuleInformation& info, unsigned index)
    {
        return roundUpToMultipleOf<alignof(Allocator)>(offsetOfBaselineData(info, info.internalFunctionCount())) + sizeof(Allocator) * index;
    }

    static ptrdiff_t offsetOfFunctionWrapper(const Wasm::ModuleInformation& info, unsigned index)
    {
        ptrdiff_t base = info.hasGCObjectTypes()
            ? offsetOfAllocatorForGCObject(info, MarkedSpace::numSizeClasses)
            : offsetOfBaselineData(info, info.internalFunctionCount());
        return roundUpToMultipleOf<alignof(WriteBarrier<Unknown>)>(base) + sizeof(WriteBarrier<Unknown>) * index;
    }

    static size_t offsetOfTargetInstance(const Wasm::ModuleInformation& info, size_t importFunctionNum) { return offsetOfImportFunctionInfo(info, importFunctionNum) + OBJECT_OFFSETOF(Wasm::WasmOrJSImportableFunctionCallLinkInfo, targetInstance); }
    static size_t offsetOfBoxedCallee(const Wasm::ModuleInformation& info, size_t importFunctionNum) { return offsetOfImportFunctionInfo(info, importFunctionNum) + OBJECT_OFFSETOF(Wasm::WasmOrJSImportableFunctionCallLinkInfo, boxedCallee); }
    static size_t offsetOfImportFunctionStub(const Wasm::ModuleInformation& info, size_t importFunctionNum) { return offsetOfImportFunctionInfo(info, importFunctionNum) + OBJECT_OFFSETOF(WasmOrJSImportableFunctionCallLinkInfo, importFunctionStub); }
    static size_t offsetOfImportFunction(const Wasm::ModuleInformation& info, size_t importFunctionNum) { return offsetOfImportFunctionInfo(info, importFunctionNum) + OBJECT_OFFSETOF(WasmOrJSImportableFunctionCallLinkInfo, importFunction); }
    static size_t offsetOfCallLinkInfo(const Wasm::ModuleInformation& info, size_t importFunctionNum) { return offsetOfImportFunctionInfo(info, importFunctionNum) + WasmOrJSImportableFunctionCallLinkInfo::offsetOfCallLinkInfo(); }

    std::span<WasmMemoryBaseAndSize> cachedMemoryBaseSizePairs()
    {
        return std::span { std::bit_cast<WasmMemoryBaseAndSize*>(std::bit_cast<uint8_t*>(this) + offsetOfCachedMemoryBaseSizePair(0)), cachedMemoryBaseSizePairCount(m_moduleInformation) };
    }

    std::span<WasmOrJSImportableFunctionCallLinkInfo> importFunctionInfos()
    {
        return std::span { std::bit_cast<WasmOrJSImportableFunctionCallLinkInfo*>(std::bit_cast<uint8_t*>(this) + offsetOfImportFunctionInfo(m_moduleInformation, 0)), m_moduleInformation->importFunctionCount() };
    }

    std::span<RefPtr<Wasm::Table>> tables()
    {
        return std::span { std::bit_cast<RefPtr<Wasm::Table>*>(std::bit_cast<uint8_t*>(this) + offsetOfTable(m_moduleInformation, 0)), m_moduleInformation->tableCount() };
    }

    std::span<Wasm::Global::Value> globals()
    {
        return std::span { std::bit_cast<Wasm::Global::Value*>(std::bit_cast<uint8_t*>(this) + offsetOfGlobal(m_moduleInformation, 0)), m_moduleInformation->globalCount() };
    }

    std::span<RefPtr<Wasm::BaselineData>> baselineDatas()
    {
        return std::span { std::bit_cast<RefPtr<Wasm::BaselineData>*>(std::bit_cast<uint8_t*>(this) + offsetOfBaselineData(m_moduleInformation, 0)), m_moduleInformation->internalFunctionCount() };
    }

    std::span<WriteBarrierStructureID> gcObjectStructureIDs()
    {
        return std::span { std::bit_cast<WriteBarrierStructureID*>(std::bit_cast<uint8_t*>(this) + offsetOfGCObjectStructureID(m_moduleInformation, 0)), gcObjectStructureIDCount(m_moduleInformation) };
    }

    std::span<Allocator, MarkedSpace::numSizeClasses> allocators()
    {
        return unsafeMakeSpan<Allocator, MarkedSpace::numSizeClasses>(std::bit_cast<Allocator*>(std::bit_cast<uint8_t*>(this) + offsetOfAllocatorForGCObject(m_moduleInformation, 0)), MarkedSpace::numSizeClasses);
    }

    std::span<WriteBarrier<Unknown>> functionWrappers()
    {
        return std::span { std::bit_cast<WriteBarrier<Unknown>*>(std::bit_cast<uint8_t*>(this) + offsetOfFunctionWrapper(m_moduleInformation, 0)), m_moduleInformation->functionIndexSpaceSize() };
    }

    std::span<const WriteBarrier<Unknown>> functionWrappers() const
    {
        return std::span { std::bit_cast<const WriteBarrier<Unknown>*>(std::bit_cast<const uint8_t*>(this) + offsetOfFunctionWrapper(m_moduleInformation, 0)), m_moduleInformation->functionIndexSpaceSize() };
    }

    unsigned numImportFunctions() const { return m_numImportFunctions; }
    WasmOrJSImportableFunctionCallLinkInfo* importFunctionInfo(size_t importFunctionNum)
    {
        return &importFunctionInfos()[importFunctionNum];
    }
    WriteBarrier<JSObject>& importFunction(unsigned importFunctionNum) { return importFunctionInfo(importFunctionNum)->importFunction; }

    JSObject* getImportFunctionObject(unsigned importFunctionIndex, JSGlobalObject*);

    RefPtr<Wasm::BaselineData>& baselineData(Wasm::FunctionCodeIndex index)
    {
        return baselineDatas()[index];
    }
    Wasm::BaselineData& ensureBaselineData(Wasm::FunctionCodeIndex);

    WriteBarrierStructureID& gcObjectStructureID(unsigned index) { return gcObjectStructureIDs()[index]; }

    WebAssemblyGCStructure* gcObjectStructure(unsigned typeIndex) { return uncheckedDowncast<WebAssemblyGCStructure>(gcObjectStructureID(typeIndex).get()); }

    Allocator& allocatorForGCObject(unsigned index) { ASSERT(moduleInformation().hasGCObjectTypes()); return allocators()[index]; }

    const Wasm::Tag& tag(unsigned i) const { return *m_tags[i]; }
    void setTag(unsigned, Ref<const Wasm::Tag>&&);

    void* softStackLimit() const LIFETIME_BOUND { return m_stackMirror.softStackLimit(); }

    void setFaultPC(Wasm::ExceptionType exception, void* pc)
    {
        m_exception = exception;
        m_faultPC = pc;
    }
    Wasm::ExceptionType exception() const { return m_exception; }
    void* faultPC() const { return m_faultPC; }

#if ENABLE(WEBASSEMBLY_DEBUGGER)
    void setDebugId(uint32_t id) { m_debugId = id; }
    uint32_t debugId() const { return m_debugId; }
#endif

    RefPtr<Wasm::InstanceAnchor> anchor() const { return m_anchor; }

private:
    JSWebAssemblyInstance(VM&, Structure*, JSWebAssemblyModule*, WebAssemblyModuleRecord*, RefPtr<SourceProvider>&&);
    ~JSWebAssemblyInstance();
    void finishCreation(VM&);

    static size_t allocationSize(const Wasm::ModuleInformation&);
    bool ensureConstantExpressionValue(uint64_t constantExpressionIndex, Wasm::Type, uint64_t&);

    VM* const m_vm;
    WriteBarrier<JSWebAssemblyModule> m_jsModule;
    WriteBarrier<WebAssemblyModuleRecord> m_moduleRecord;
    FixedVector<WriteBarrier<JSWebAssemblyMemory>> m_memories;
    FixedVector<RefPtr<Wasm::Memory>> m_wasmMemories;
    FixedVector<WriteBarrier<JSWebAssemblyTable>> m_tables;
    StackManager::Mirror m_stackMirror;
    Wasm::FuncRefTable::Function* m_cachedTable0Buffer { nullptr };
    uint32_t m_cachedTable0Length { 0 };
    const Ref<Wasm::Module> m_module;
    const Ref<const Wasm::ModuleInformation> m_moduleInformation;
    RefPtr<Wasm::InstanceAnchor> m_anchor;
    const RefPtr<SourceProvider> m_sourceProvider;
    MemoryIsMemory64BitSet m_memoryIsMemory64Bits;
    uint64_t m_cachedMemory0Size { 0 }; // memory.size for memory 0, handled specially to avoid performance regressions

    RefPtr<Wasm::Memory> m_wasmMemory;
    Wasm::Global::Value* m_globals { nullptr };

    using ConstantExpressionValueMap = HashMap<uint64_t, WriteBarrier<Unknown>>;
    ConstantExpressionValueMap m_constantExpressionValues;
    BitVector m_globalsToMark;
    BitVector m_globalsToBinding;
    unsigned m_numImportFunctions { 0 };
    HashMap<uint32_t, Ref<Wasm::Global>> m_linkedGlobals;
    using TagWrapperMap = HashMap<uint32_t, WriteBarrier<JSWebAssemblyTag>>;
    TagWrapperMap m_tagWrappers;
    using GlobalWrapperMap = HashMap<uint32_t, WriteBarrier<JSWebAssemblyGlobal>>;
    GlobalWrapperMap m_importedGlobalWrappers;
    BitVector m_passiveElements;
    BitVector m_passiveDataSegments;
    FixedVector<RefPtr<const Wasm::Tag>> m_tags;
    void* m_faultPC { nullptr };
    void* const* m_imageCodePointers { nullptr };
    // Used by builtin trampolines to quickly fetch callee bits to store in the call frame.
    // The actual callees are owned by builtins. Populated by WebAssemblyModuleRecord::initializeImports().
    CalleeBits m_builtinCalleeBits[WASM_BUILTIN_COUNT];
    Wasm::ExceptionType m_exception { Wasm::ExceptionType::Termination };
#if ENABLE(WEBASSEMBLY_DEBUGGER)
    uint32_t m_debugId { Wasm::VirtualAddress::INVALID_ID };
#endif
};

} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(WEBASSEMBLY)
