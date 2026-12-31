/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTObjectCreationEmitter.h"

#if ENABLE(AOT)

#include "AOTConstantEmitter.h"
#include "AOTSlotAccessEmitter.h"
#include "AOTVector.h"
#include <bit>

namespace JSC { namespace AOT { namespace Typed {

static constexpr size_t widthOfAccessorMasks = 32;

static uint32_t descriptorBitsOf(OptionSet<PropertyDescriptorFlags> flags)
{
    PropertyDescriptorBits bits { };
    bits.hasValue = flags.contains(PropertyDescriptorFlags::HasValue);
    bits.hasWritable = flags.contains(PropertyDescriptorFlags::HasWritable);
    bits.isWritable = flags.contains(PropertyDescriptorFlags::IsWritable);
    bits.hasEnumerable = flags.contains(PropertyDescriptorFlags::HasEnumerable);
    bits.isEnumerable = flags.contains(PropertyDescriptorFlags::IsEnumerable);
    bits.hasConfigurable = flags.contains(PropertyDescriptorFlags::HasConfigurable);
    bits.isConfigurable = flags.contains(PropertyDescriptorFlags::IsConfigurable);
    bits.hasGet = flags.contains(PropertyDescriptorFlags::HasGet);
    bits.hasSet = flags.contains(PropertyDescriptorFlags::HasSet);
    bits.isOfPropertyMap = flags.contains(PropertyDescriptorFlags::IsOfPropertyMap);
    return std::bit_cast<uint32_t>(bits);
}

void ObjectCreationEmitter::generateDefineOwnProperty(const ValueContext& value)
{
    ValueID objectID = value->objectOperand();
    ValueID definedValueID = value->valueOperand();
    ValueID getterID = value->getterOperand();
    ValueID setterID = value->setterOperand();
    OptionSet<PropertyDescriptorFlags> flags = value->descriptorFlags();
    RELEASE_ASSERT(flags.contains(PropertyDescriptorFlags::HasValue) == !!definedValueID);
    RELEASE_ASSERT(flags.contains(PropertyDescriptorFlags::HasGet) == !!getterID);
    RELEASE_ASSERT(flags.contains(PropertyDescriptorFlags::HasSet) == !!setterID);
    RELEASE_ASSERT(!definedValueID || !getterID);

    Boxed object = in<Boxed>(objectID);
    if (const CodeGenerator::TableOfAccessors* table = generator().findTableOfAccessors(value.id())) {
        uint32_t request = m_mentions.request(RequestKind::AccessorsInSlots, table->keysAndFunctions.span());
        CellPointer cell = unboxCell(object);
        uint32_t orderWord = table->orderWord ? *table->orderWord : value->orderWordAfter()->value();
        uint32_t expectedOrderWord = table->orderWord ? table->expectedOrderWord : orderWord;
        callVoidOperation(value, RuntimeOperation::DefineAccessorsInSlots, { cell, numberOf(request), word32(static_cast<int32_t>(expectedOrderWord)), word32(static_cast<int32_t>(orderWord)) });
        if (!table->orderWord)
            storeField(cell, m_heaps.AOTObject_orderWord, word32(static_cast<int32_t>(orderWord)));
        if (!typeOf(value.id()).isNever())
            defineNarrowed(value, object);
        return;
    }
    auto defineByRunTime = [&] {
        Boxed key = in<Boxed>(value->computedKeyOperand());
        Boxed valueOrGetter = inOptional<Boxed>(definedValueID ? definedValueID : getterID).value_or(undefined());
        Boxed setter = inOptional<Boxed>(setterID).value_or(undefined());
        callVoidOperation(value, RuntimeOperation::DefineOwnProperty, { object, key, valueOrGetter, setter, word32(static_cast<int32_t>(descriptorBitsOf(flags))) });
    };
    SlotAccessEmitter::CreationByDefinition creation;
    if (typeOf(objectID).isObject())
        creation = emitter<SlotAccessEmitter>().tryCreateFieldByDefinition(value, unboxCell(object));
    if (!creation.isEmitted)
        defineByRunTime();
    else if (creation.leftToRunTime) {
        LBasicBlock done = newBlock();
        m_out.jump(done);
        m_out.appendTo(creation.leftToRunTime);
        defineByRunTime();
        m_out.jump(done);
        m_out.appendTo(done);
    }
    if (!typeOf(value.id()).isNever())
        defineNarrowed(value, object);
}

void ObjectCreationEmitter::generateDefineAccessors(const ValueContext& value)
{
    static_assert(!OBJECT_OFFSETOF(DefinedAccessor, key) && OBJECT_OFFSETOF(DefinedAccessor, function) == sizeof(EncodedJSValue) && sizeof(DefinedAccessor) == 2 * sizeof(EncodedJSValue));
    std::span<const PropertyKeyID> keys = value->keys();
    std::span<const ValueID> functions = value->functionsOperands();
    size_t count = keys.size();
    RELEASE_ASSERT(functions.size() == count && count <= widthOfAccessorMasks);

    CellPointer object = in<CellPointer>(value->objectOperand());
    if (generator().definitionMakesAccessors(value.id(), value.block())) {
        Vector<uint32_t, 16> keysAndFunctions;
        for (size_t i = 0; i < count; ++i) {
            keysAndFunctions.append(keys[i].index());
            keysAndFunctions.append(AccessorMentioned { operationAt(functions[i]).function(), !!(value->getterMask() >> i & 1) }.encoded());
        }
        uint32_t request = m_mentions.request(RequestKind::AccessorsOfLiteral, keysAndFunctions.span());
        callVoidOperation(value, RuntimeOperation::DefineAccessorsOfLiteral, { boxCell(object), numberOf(request) });
        return;
    }
    ConstantEmitter& constants = emitter<ConstantEmitter>();
    Vector<Boxed, 16> keysAndFunctions;
    for (size_t i = 0; i < count; ++i) {
        keysAndFunctions.append(boxCell(constants.keyConstant(value, keys[i])));
        keysAndFunctions.append(boxCell(in<CellPointer>(functions[i])));
    }
    Pointer buffer = argumentBuffer(keysAndFunctions.span());
    Word32 getters = word32(static_cast<int32_t>(value->getterMask()));
    Word32 enumerable = word32(static_cast<int32_t>(value->enumerableMask()));
    callVoidOperation(value, RuntimeOperation::DefineAccessors, { object, word32(static_cast<int32_t>(count)), getters, enumerable, buffer });
}

} } } // namespace JSC::AOT::Typed

#endif // ENABLE(AOT)
