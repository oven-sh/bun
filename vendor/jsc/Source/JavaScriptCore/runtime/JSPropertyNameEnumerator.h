/*
 * Copyright (C) 2014-2022 Apple Inc. All rights reserved.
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
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS ``AS IS''
 * AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
 * THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS
 * BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
 * CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
 * SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
 * INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
 * CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
 * ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
 * THE POSSIBILITY OF SUCH DAMAGE.
 */

#pragma once

#include "ExceptionHelpers.h"
#include "JSCast.h"
#include "Operations.h"
#include "PropertyNameArray.h"
#include "ResourceExhaustion.h"
#include "StructureChain.h"

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

class JSPropertyNameEnumerator final : public JSCell {
public:
    using Base = JSCell;
    static constexpr unsigned StructureFlags = Base::StructureFlags | StructureIsImmortal;

    enum Flag : uint8_t {
        InitMode = 0,
        // The JITs test IndexedMode | GenericMode together; adjacent bits make that mask an arm64 logical immediate.
        IndexedMode = 1 << 0,
        GenericMode = 1 << 1,
        OwnStructureMode = 1 << 2,
        // Profiling Only
        HasSeenOwnStructureModeStructureMismatch = 1 << 3,
    };

    static constexpr uint8_t enumerationModeMask = (OwnStructureMode << 1) - 1;

    template<typename CellType, SubspaceAccess mode>
    static GCClient::IsoSubspace* subspaceFor(VM& vm)
    {
        return &vm.propertyNameEnumeratorSpace();
    }

    static JSPropertyNameEnumerator* tryCreate(VM&, Structure*, uint32_t, uint32_t, PropertyNameArrayBuilder&&, uint32_t cachedOrderWord = 0, uint32_t cachedOrderWordMask = 0, uint32_t numberOwnProperties = 0, std::span<const uint32_t> offsetsOfValues = { });
    static JSPropertyNameEnumerator* create(VM& vm, Structure* structure, uint32_t indexedLength, uint32_t numberStructureProperties, PropertyNameArrayBuilder&& propertyNames, uint32_t cachedOrderWord = 0, uint32_t cachedOrderWordMask = 0)
    {
        auto* result = tryCreate(vm, structure, indexedLength, numberStructureProperties, WTF::move(propertyNames), cachedOrderWord, cachedOrderWordMask);
        RELEASE_ASSERT_RESOURCE_AVAILABLE(result, MemoryExhaustion, "Crash intentionally because memory is exhausted.");
        return result;
    }

    inline static Structure* createStructure(VM&, JSGlobalObject*, JSValue);

    DECLARE_EXPORT_INFO;

    JSString* propertyNameAtIndex(uint32_t index)
    {
        if (index >= sizeOfPropertyNames())
            return nullptr;
        return m_propertyNames.get()[index].get();
    }

    StructureID cachedStructureIDForNames() const { return m_cachedStructureIDForNames.value(); }
    StructureID cachedStructureIDForNamesAndOffsets() const { return m_cachedStructureIDForNamesAndOffsets.value(); }
    uint32_t indexedLength() const { return m_indexedLength; }
    uint32_t endStructurePropertyIndex() const { return m_endStructurePropertyIndex; }
    // The names below it are the base's own for as long as isCurrentFor(base).
    // The index of a name below endStructurePropertyIndex() is also the offset of its property only in a base that has cachedStructureIDForNamesAndOffsets(), which no compiled object has.
    uint32_t endOwnPropertyIndex() const { return m_endOwnPropertyIndex; }
    // EnumeratorGetByVal may load the values of the names below it.
    uint32_t endLoadablePropertyIndex() const { return m_endLoadablePropertyIndex; }
    uint32_t endGenericPropertyIndex() const { return m_endGenericPropertyIndex; }
    uint32_t cachedInlineCapacity() const { return m_cachedInlineCapacity; }
    uint32_t sizeOfPropertyNames() const { return endGenericPropertyIndex(); }
    uint32_t flags() const { return m_flags; }
    static constexpr ptrdiff_t cachedStructureIDForNamesOffset() { return OBJECT_OFFSETOF(JSPropertyNameEnumerator, m_cachedStructureIDForNames); }
    static constexpr ptrdiff_t cachedStructureIDForNamesAndOffsetsOffset() { return OBJECT_OFFSETOF(JSPropertyNameEnumerator, m_cachedStructureIDForNamesAndOffsets); }
    static constexpr ptrdiff_t indexedLengthOffset() { return OBJECT_OFFSETOF(JSPropertyNameEnumerator, m_indexedLength); }
    static constexpr ptrdiff_t endStructurePropertyIndexOffset() { return OBJECT_OFFSETOF(JSPropertyNameEnumerator, m_endStructurePropertyIndex); }
    static constexpr ptrdiff_t endOwnPropertyIndexOffset() { return OBJECT_OFFSETOF(JSPropertyNameEnumerator, m_endOwnPropertyIndex); }
    static constexpr ptrdiff_t endLoadablePropertyIndexOffset() { return OBJECT_OFFSETOF(JSPropertyNameEnumerator, m_endLoadablePropertyIndex); }
    static constexpr ptrdiff_t endGenericPropertyIndexOffset() { return OBJECT_OFFSETOF(JSPropertyNameEnumerator, m_endGenericPropertyIndex); }
    static constexpr ptrdiff_t cachedInlineCapacityOffset() { return OBJECT_OFFSETOF(JSPropertyNameEnumerator, m_cachedInlineCapacity); }
    static constexpr ptrdiff_t flagsOffset() { return OBJECT_OFFSETOF(JSPropertyNameEnumerator, m_flags); }
    static constexpr ptrdiff_t cachedOrderWordOffset() { return OBJECT_OFFSETOF(JSPropertyNameEnumerator, m_cachedOrderWord); }
    static constexpr ptrdiff_t cachedOrderWordMaskOffset() { return OBJECT_OFFSETOF(JSPropertyNameEnumerator, m_cachedOrderWordMask); }
    static constexpr ptrdiff_t cachedPropertyNamesVectorOffset()
    {
        return OBJECT_OFFSETOF(JSPropertyNameEnumerator, m_propertyNames);
    }

    // One Structure of a compiled object covers several key orders. The word after the cell header tells them apart.
    bool describesOrdinaryObject() const { return !m_cachedOrderWordMask; }
    bool isCurrentFor(JSObject* base) const
    {
        if (base->structureID() != cachedStructureIDForNames())
            return false;
        return describesOrdinaryObject() || (*std::bit_cast<const uint32_t*>(std::bit_cast<const char*>(base) + sizeof(JSCell)) & m_cachedOrderWordMask) == m_cachedOrderWord;
    }

    JSString* computeNext(JSGlobalObject*, JSObject* base, uint32_t& currentIndex, Flag&, bool shouldAllocateIndexedNameString = true);

    DECLARE_VISIT_CHILDREN;

private:
    friend class LLIntOffsetsExtractor;

    JSPropertyNameEnumerator(VM&, Structure*, uint32_t, uint32_t, WriteBarrier<JSString>*, unsigned, uint32_t cachedOrderWord, uint32_t cachedOrderWordMask, uint32_t numberOwnProperties);
    void finishCreation(VM&, RefPtr<PropertyNameArray>&&);

    // JSPropertyNameEnumerator is immutable data structure, which allows VM to cache the empty one.
    // After instantiating JSPropertyNameEnumerator, we must not change any fields.
    // Where the names of a compiled object's enumerator can be loaded, a uint32_t for each name stands behind the names: the offset in the cell of the JSValue under it, or 0.
    AuxiliaryBarrier<WriteBarrier<JSString>*> m_propertyNames;
    // An object with this structure has m_propertyNames[0, m_endStructurePropertyIndex) as its own enumerable properties.
    WriteBarrierStructureID m_cachedStructureIDForNames;
    // In addition to the above, m_propertyNames[i] is a data property stored in the i-th property slot, so we can load and store it without using the name.
    // This is the same as m_cachedStructureIDForNames, or null if the structure does not guarantee it (e.g. it has a symbol, non-enumerable, deleted, or accessor property).
    WriteBarrierStructureID m_cachedStructureIDForNamesAndOffsets;
    uint32_t m_indexedLength;
    uint32_t m_endStructurePropertyIndex;
    uint32_t m_endGenericPropertyIndex;
    uint32_t m_cachedInlineCapacity;
    uint32_t m_flags { 0 };
    uint32_t m_cachedOrderWord;
    uint32_t m_cachedOrderWordMask;
    uint32_t m_endOwnPropertyIndex;
    uint32_t m_endLoadablePropertyIndex;
};

void getEnumerablePropertyNames(JSGlobalObject*, JSObject*, PropertyNameArrayBuilder&, uint32_t& indexedLength, uint32_t& structurePropertyCount, uint32_t* ownPropertyCount = nullptr);

inline JSPropertyNameEnumerator* propertyNameEnumerator(JSGlobalObject*, JSObject* base);

using EnumeratorMetadata = std::underlying_type_t<JSPropertyNameEnumerator::Flag>;

} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
