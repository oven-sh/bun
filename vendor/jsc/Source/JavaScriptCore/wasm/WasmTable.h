/*
 * Copyright (C) 2017-2024 Apple Inc. All rights reserved.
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

#include <JavaScriptCore/SlotVisitorMacros.h>
#include <JavaScriptCore/WasmAddressType.h>
#include <JavaScriptCore/WasmCallee.h>
#include <JavaScriptCore/WasmFormat.h>
#include <JavaScriptCore/WasmLimits.h>
#include <JavaScriptCore/WriteBarrier.h>
#include <wtf/MallocPtr.h>
#include <wtf/Ref.h>
#include <wtf/TZoneMalloc.h>
#include <wtf/ThreadSafeRefCounted.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

class JSWebAssemblyTable;
class WebAssemblyFunctionBase;

namespace Wasm {

class FuncRefTable;

class Table : public ThreadSafeRefCounted<Table> {
    WTF_MAKE_NONCOPYABLE(Table);
    WTF_MAKE_TZONE_ALLOCATED(Table);
public:
    static RefPtr<Table> tryCreate(VM&, uint64_t initial, std::optional<uint64_t> maximum, TableElementType, Type, Wasm::AddressType);

    JS_EXPORT_PRIVATE ~Table() = default;

    std::optional<uint64_t> maximum() const { return m_maximum; }
    uint32_t length() const { return m_length; }

    static constexpr ptrdiff_t offsetOfLength() { return OBJECT_OFFSETOF(Table, m_length); }

    NODELETE static uint32_t allocatedLength(uint32_t length);

    JSWebAssemblyTable* owner() const { return m_owner; }
    void setOwner(JSWebAssemblyTable* owner)
    {
        ASSERT(!m_owner);
        ASSERT(owner);
        m_owner = owner;
    }

    TableElementType type() const { return m_type; }
    bool isExternrefTable() const { return m_type == TableElementType::Externref; }
    bool isFuncrefTable() const { return m_type == TableElementType::Funcref; }
    Type wasmType() const { return m_wasmType; }
    Wasm::AddressType addressType() const { return m_addressType; }
    NODELETE FuncRefTable* asFuncrefTable();

    static bool isValidLength(uint64_t length) { return length <= maxTableEntries; }

    void clear(uint32_t);
    void set(uint32_t, JSValue);
    void fill(VM&, JSValue);
    JSValue get(uint32_t);

    std::optional<uint32_t> grow(uint64_t delta, JSValue defaultValue);
    void copy(Table* srcTable, uint32_t dstIndex, uint32_t srcIndex);

    DECLARE_VISIT_AGGREGATE;

    void operator delete(Table*, std::destroying_delete_t);

protected:
    Table(uint32_t initial, std::optional<uint64_t> maximum, Type, Wasm::AddressType, TableElementType = TableElementType::Externref);

    template<typename Visitor> constexpr decltype(auto) visitDerived(Visitor&&);
    template<typename Visitor> constexpr decltype(auto) visitDerived(Visitor&&) const;

    NODELETE void setLength(uint32_t);

    bool isFixedSized() const { return m_isFixedSized; }

    uint32_t m_length;
    NO_UNIQUE_ADDRESS const std::optional<uint64_t> m_maximum;
    const TableElementType m_type;
    Type m_wasmType;
    // For concrete (RTT-bearing) heap types, retain the canonical RTT so the
    // pointer embedded in m_wasmType does not dangle.
    const RefPtr<const RTT> m_wasmTypeRTT;
    bool m_isFixedSized { false };
    Wasm::AddressType m_addressType;
    JSWebAssemblyTable* m_owner;
};

class ExternOrAnyRefTable final : public Table {
    WTF_MAKE_TZONE_ALLOCATED(ExternOrAnyRefTable);
public:
    friend class Table;

    void clear(uint32_t);
    void set(uint32_t, JSValue);
    void fill(VM&, JSValue);
    JSValue get(uint32_t index) const { return m_jsValues.get()[index].get(); }

    static constexpr ptrdiff_t offsetOfJSValues() { return OBJECT_OFFSETOF(ExternOrAnyRefTable, m_jsValues); }

private:
    ExternOrAnyRefTable(uint32_t initial, std::optional<uint64_t> maximum, Type wasmType, Wasm::AddressType);

    MallocPtr<WriteBarrier<Unknown>, ValuesMalloc> m_jsValues;
};

class FuncRefTable final : public Table {
    WTF_MAKE_TZONE_ALLOCATED(FuncRefTable);
public:
    friend class Table;

    using JSWebAssemblyInstanceWeakCGSet = WeakGCSet<JSWebAssemblyInstance>;
    using Function = WasmToWasmImportableFunction;

    JS_EXPORT_PRIVATE ~FuncRefTable();

    void setFunction(uint32_t, WebAssemblyFunctionBase*);
    void setLazy(uint32_t, JSWebAssemblyInstance* targetInstance, FunctionSpaceIndex);
    NODELETE const Function& function(uint32_t) const;
    void copyFunction(FuncRefTable* srcTable, uint32_t dstIndex, uint32_t srcIndex);

    static constexpr ptrdiff_t offsetOfFunctions() { return OBJECT_OFFSETOF(FuncRefTable, m_importableFunctions); }
    static constexpr ptrdiff_t offsetOfWrappers() { return OBJECT_OFFSETOF(FuncRefTable, m_wrappers); }
    static constexpr ptrdiff_t offsetOfTail() { return WTF::roundUpToMultipleOf<alignof(Function)>(sizeof(FuncRefTable)); }
    static constexpr ptrdiff_t offsetOfFunctionsForFixedSizedTable() { return offsetOfTail(); }

    Function* functions()
    {
        if (isFixedSized())
            return std::bit_cast<Function*>(std::bit_cast<uint8_t*>(this) + offsetOfFunctionsForFixedSizedTable());
        return m_importableFunctions.get();
    }

    static size_t allocationSize(uint32_t size)
    {
        return offsetOfTail() + sizeof(Function) * size;
    }

    void clear(uint32_t);
    void set(uint32_t, JSValue);
    void fill(VM&, JSValue);
    WebAssemblyFunctionBase* get(uint32_t index);

    void registerInstance(JSWebAssemblyInstance&);

private:
    FuncRefTable(VM&, uint32_t initial, std::optional<uint64_t> maximum, Type wasmType, Wasm::AddressType);

    Function* tailPointer() { return std::bit_cast<Function*>(std::bit_cast<uint8_t*>(this) + offsetOfTail()); }

    static Ref<FuncRefTable> createFixedSized(VM&, uint32_t size, Type wasmType, Wasm::AddressType);

    MallocPtr<Function, VMMalloc> m_importableFunctions;
    // FIXME: It seems like we should be able to recover this from the Wasm::Callee + instance but there might be problems for JS
    // wrapped functions. WasmToJSCallee's are currently a singleton, which would have to change.
    MallocPtr<WriteBarrier<WebAssemblyFunctionBase>, VMMalloc> m_wrappers;
    JSWebAssemblyInstanceWeakCGSet m_instances;
};

static_assert(sizeof(FuncRefTable::Function) == sizeof(void*) * 4);

} } // namespace JSC::Wasm

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(WEBASSEMBLY)
