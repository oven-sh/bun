/*
 * Copyright (C) 2019-2021 Apple Inc. All rights reserved.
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

#include "JSObject.h"

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {


// This is used for sharing interface and implementation. It should not have its own classInfo.
template<unsigned passedNumberOfInternalFields = 1>
class JSInternalFieldObjectImpl : public JSNonFinalObject {
public:
    friend class LLIntOffsetsExtractor;

    using Base = JSNonFinalObject;
    static constexpr unsigned numberOfInternalFields = passedNumberOfInternalFields;

    template<typename CellType, SubspaceAccess>
    static void subspaceFor(VM&)
    {
        RELEASE_ASSERT_NOT_REACHED();
    }

    static size_t allocationSize(Checked<size_t> inlineCapacity)
    {
        ASSERT_UNUSED(inlineCapacity, !inlineCapacity);
        return sizeof(JSInternalFieldObjectImpl);
    }

    const WriteBarrier<Unknown>& internalField(unsigned index) const LIFETIME_BOUND
    {
        ASSERT(index < numberOfInternalFields);
        return m_internalFields[index];
    }

    WriteBarrier<Unknown>& internalField(unsigned index) LIFETIME_BOUND
    {
        ASSERT(index < numberOfInternalFields);
        return m_internalFields[index];
    }

    static constexpr ptrdiff_t offsetOfInternalFields() { return OBJECT_OFFSETOF(JSInternalFieldObjectImpl, m_internalFields); }
    static constexpr ptrdiff_t offsetOfInternalField(unsigned index) { return OBJECT_OFFSETOF(JSInternalFieldObjectImpl, m_internalFields) + index * sizeof(WriteBarrier<Unknown>); }

    DECLARE_VISIT_CHILDREN;

protected:
    JSInternalFieldObjectImpl(VM& vm, Structure* structure)
        : Base(vm, structure)
    {
    }

    WriteBarrier<Unknown> m_internalFields[numberOfInternalFields] { };
};

// A generator object also holds the locals its suspended body keeps live, in trailing frame slots.
// The slot count occupies the field-sized word after the internal fields, so frame slot k is
// internal field firstFrameSlotIndex + k and the JITs can address it like any internal field.
template<unsigned passedNumberOfInternalFields>
class JSInternalFieldObjectWithFrameSlotsImpl : public JSInternalFieldObjectImpl<passedNumberOfInternalFields> {
public:
    using Base = JSInternalFieldObjectImpl<passedNumberOfInternalFields>;
    using Base::numberOfInternalFields;
    static constexpr unsigned firstFrameSlotIndex = numberOfInternalFields + 1;
    static constexpr bool hasFrameSlots = true;

    template<typename CellType, SubspaceAccess>
    static CompleteSubspace* subspaceFor(VM& vm)
    {
        static_assert(CellType::needsDestruction == DoesNotNeedDestruction);
        static_assert(sizeof(CellType) == sizeof(JSInternalFieldObjectWithFrameSlotsImpl), "Frame slots start right after the base class, so subclasses cannot add data members");
        return &vm.heap.cellSpace;
    }

    static size_t allocationSize(Checked<size_t> numberOfFrameSlots)
    {
        static_assert(sizeof(JSInternalFieldObjectWithFrameSlotsImpl) == Base::offsetOfInternalField(firstFrameSlotIndex));
        return sizeof(JSInternalFieldObjectWithFrameSlotsImpl) + numberOfFrameSlots * sizeof(WriteBarrier<Unknown>);
    }

    unsigned numberOfFrameSlots() const { return m_numberOfFrameSlots; }

    std::span<WriteBarrier<Unknown>> frameSlots()
    {
        return { std::bit_cast<WriteBarrier<Unknown>*>(std::bit_cast<char*>(this) + offsetOfFrameSlot(0)), m_numberOfFrameSlots };
    }

    static constexpr ptrdiff_t offsetOfNumberOfFrameSlots() { return OBJECT_OFFSETOF(JSInternalFieldObjectWithFrameSlotsImpl, m_numberOfFrameSlots); }
    static constexpr ptrdiff_t offsetOfFrameSlot(unsigned index) { return Base::offsetOfInternalField(firstFrameSlotIndex + index); }

    DECLARE_VISIT_CHILDREN;

protected:
    JSInternalFieldObjectWithFrameSlotsImpl(VM& vm, Structure* structure, unsigned numberOfFrameSlots)
        : Base(vm, structure)
        , m_numberOfFrameSlots(numberOfFrameSlots)
    {
    }

    void finishCreation(VM& vm)
    {
        Base::finishCreation(vm);
        for (auto& slot : frameSlots())
            slot.setWithoutWriteBarrier(jsUndefined());
    }

    uint32_t m_numberOfFrameSlots { 0 };
    uint32_t m_padding { 0 };
};

template<typename T>
concept HasFrameSlots = T::hasFrameSlots;

} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
