/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#pragma once

#if ENABLE(AOT)

#include "AOTCellFormat.h"
#include "AOTSlotRepresentation.h"
#include "JSCJSValue.h"
#include "JSObject.h"
#include "MarkedBlockCage.h"
#include "PropertyOffset.h"
#include "StructureID.h"
#include <algorithm>
#include <array>
#include <bit>
#include <limits>
#include <optional>
#include <span>
#include <wtf/MathExtras.h>
#include <wtf/StdLibExtras.h>
#include <wtf/text/UniquedStringImpl.h>

namespace JSC {

class JSCell;
class JSGlobalObject;
class LocalAllocator;

namespace AOT {

enum class SlotAccess : uint8_t { Read, Store, Define, Delete };
static constexpr unsigned numberOfSlotAccesses = 3;
inline constexpr std::array allSlotAccesses { SlotAccess::Read, SlotAccess::Store, SlotAccess::Define };
static_assert(allSlotAccesses.size() == numberOfSlotAccesses);
constexpr bool hasFrontCells(SlotAccess access) { return access != SlotAccess::Delete; }

constexpr SlotAccess accessFor(PutMode mode)
{
    switch (mode) {
    case PutMode::Strict:
    case PutMode::Sloppy:
        return SlotAccess::Store;
    case PutMode::Define:
        return SlotAccess::Define;
    }
    RELEASE_ASSERT_NOT_REACHED_UNDER_CONSTEXPR_CONTEXT();
}

enum class SlotPayload : uint8_t { None, Holder, WordIndex, Field, FieldAndHolder, ExtraProperty, ExtraPropertyAddition, Transition, Removal, OrderWords, CustomAccessor, Constant, Key };
enum class SlotLocation : uint8_t { None, WordIndex, HiddenWordOffset };
enum class SlotPresence : uint8_t { Unknown, Present, Absent, ReadsSlot };

enum class AbsentPattern : uint8_t { ZeroInEightBytes, ZeroInFourBytes, ZeroInOneByte, Int32, Integer, Double };

constexpr std::optional<AbsentPattern> absentPatternOf(SlotRepresentation representation)
{
    SlotTraits traits = traitsOf(representation);
    if (!traits.hasAbsent || representation == SlotRepresentation::DeferredClosure)
        return std::nullopt;
    if (!traits.absentBits) {
        if (traits.width == sizeof(uint64_t))
            return AbsentPattern::ZeroInEightBytes;
        if (traits.width == sizeof(uint32_t))
            return AbsentPattern::ZeroInFourBytes;
        return traits.width == sizeof(uint8_t) ? std::optional { AbsentPattern::ZeroInOneByte } : std::nullopt;
    }
    if (traits.width == sizeof(uint32_t) && traits.absentBits == static_cast<uint32_t>(absentInt32))
        return AbsentPattern::Int32;
    if (traits.width == sizeof(uint64_t) && traits.absentBits == static_cast<uint64_t>(absentInteger))
        return AbsentPattern::Integer;
    if (traits.width == sizeof(uint64_t) && traits.absentBits == absentDouble)
        return AbsentPattern::Double;
    return std::nullopt;
}

enum class SlotKindFlag : uint8_t {
    None = 0,
    AbsentIsUndefined = 1 << 3,
    GrowsStorage = 1 << 4,
    InheritsGetter = 1 << 5,
};

#define FOR_EACH_AOT_SLOT_KIND(v) \
    v(Empty, None, None, Unknown, None) \
    v(Value, Holder, WordIndex, Present, None) \
    v(FarValue, WordIndex, None, Present, None) \
    v(Absent, None, None, Absent, None) \
    v(Getter, Holder, WordIndex, Present, None) \
    v(Setter, Holder, WordIndex, Unknown, None) \
    v(CustomGetter, CustomAccessor, None, Unknown, None) \
    v(CustomSetter, CustomAccessor, None, Unknown, None) \
    v(Field, Field, HiddenWordOffset, ReadsSlot, AbsentIsUndefined) \
    v(FieldGetter, Field, HiddenWordOffset, ReadsSlot, AbsentIsUndefined) \
    v(FieldCreation, Field, HiddenWordOffset, Unknown, None) \
    v(FieldOrInherited, FieldAndHolder, WordIndex, Unknown, InheritsGetter) \
    v(FieldOrInheritedAccessor, FieldAndHolder, WordIndex, Unknown, None) \
    v(InheritedField, Holder, None, Unknown, None) \
    v(FieldOrInheritedField, FieldAndHolder, HiddenWordOffset, Unknown, None) \
    v(Variable, Field, HiddenWordOffset, Present, None) \
    v(ExtraProperty, ExtraProperty, HiddenWordOffset, Present, None) \
    v(ExtraGetter, ExtraProperty, HiddenWordOffset, Present, None) \
    v(ExtraSetter, ExtraProperty, HiddenWordOffset, Unknown, None) \
    v(ExtraPropertyAddition, ExtraPropertyAddition, HiddenWordOffset, Unknown, GrowsStorage) \
    v(Transition, Transition, WordIndex, Unknown, GrowsStorage) \
    v(ArrayLength, None, None, Present, None) \
    v(TypedArrayLength, None, None, Present, None) \
    v(StringLength, None, None, Present, None) \
    v(ClosureLength, None, None, Present, None) \
    v(ClosureName, None, None, Unknown, None) \
    v(Constant, Constant, None, Present, None) \
    v(Uncacheable, Key, None, Unknown, None) \
    v(Removal, Removal, WordIndex, Unknown, None) \
    v(ExtraPropertyRemoval, Removal, WordIndex, Unknown, None) \
    v(FieldRemoval, OrderWords, HiddenWordOffset, Unknown, None) \
    v(NothingToRemove, None, None, Unknown, None)

struct alignas(16) Slot {
    enum class Kind : uint8_t {
#define AOT_DECLARE_SLOT_KIND(name, payload, location, presence, kindFlag) name,
        FOR_EACH_AOT_SLOT_KIND(AOT_DECLARE_SLOT_KIND)
#undef AOT_DECLARE_SLOT_KIND
    };

    static constexpr Kind fieldOfGetter = Kind::FieldCreation;
    static constexpr Kind closureAddition = Kind::ClosureName;

    static constexpr uint8_t isOutOfLine = 1 << 0;
    static constexpr uint8_t dependsOnChain = 1 << 1;
    static constexpr uint8_t isOwn = 1 << 2;
    static constexpr uint8_t absentIsUndefined = static_cast<uint8_t>(SlotKindFlag::AbsentIsUndefined);
    static constexpr uint8_t growsStorage = static_cast<uint8_t>(SlotKindFlag::GrowsStorage);
    static constexpr uint8_t inheritsGetter = static_cast<uint8_t>(SlotKindFlag::InheritsGetter);
    static constexpr uint8_t storageHasIndexingHeader = 1 << 6;
    static constexpr uint8_t needsHandler = 1 << 7;
    static constexpr uint8_t inheritedIsOutOfLine = storageHasIndexingHeader;
    static constexpr uint8_t fieldTakesAnyValue = storageHasIndexingHeader;
    static constexpr uint8_t clearsPristineFlag = absentIsUndefined;
    static constexpr uint8_t copiesElements = inheritsGetter;
    static constexpr uint8_t undefinedNeedsNoStorage = absentIsUndefined;
    static constexpr uint8_t remembersOrder = growsStorage;
    static constexpr uint8_t emptySlotMayBeUndefined = growsStorage;
    static constexpr uint8_t leavesStateOfBirth = absentIsUndefined;
    static constexpr uint8_t readsByteOffset = isOutOfLine;
    static constexpr uint8_t isLastIndexOfRegExp = isOutOfLine;
    static constexpr uint8_t isInModuleInstance = isOutOfLine;
    static constexpr unsigned absentPatternShift = 4;
    static constexpr uint8_t absentPatternMask = 7;
    static constexpr uint8_t allFlags = UINT8_MAX;

    struct FieldPayload {
        SlotData slot;
        uint32_t type;
    };
    struct FieldAndHolderPayload {
        SlotData slot;
        uint32_t holder;
    };
    struct ExtraPropertyPayload {
        StructureID structureID;
        int32_t wordIndex;
    };
    struct ExtraPropertyAdditionPayload {
        StructureID newStructureID;
        int32_t wordIndex;
    };
    struct TransitionPayload {
        StructureID newStructureID;
        uint32_t newStorageCapacity;
    };
    struct RemovalPayload {
        StructureID newStructureID;
        uint32_t orderWord;
    };
    struct OrderWordsPayload {
        uint32_t before;
        uint32_t after;
    };
    struct CustomAccessorPayload {
        uint32_t index;
        uint32_t unused;
    };
    struct WordIndexPayload {
        int32_t wordIndex;
        uint32_t unused;
    };

    static constexpr SlotPayload payloadOf(Kind);
    static constexpr SlotLocation locationOf(Kind);
    static constexpr SlotPresence presenceOf(Kind);
    static constexpr uint8_t kindFlagOf(Kind);
    static constexpr uint8_t flagsFixedBy(Kind kind) { return kind == Kind::Empty || kind == Kind::Value || kind == Kind::Absent ? 0 : needsHandler; }

    static constexpr int32_t wordIndexFor(PropertyOffset offset)
    {
        if (isInlineOffset(offset))
            return static_cast<int32_t>(JSObject::offsetOfInlineStorage() / sizeof(EncodedJSValue)) + offset;
        return static_cast<int32_t>(offsetInButterfly(offset));
    }
    static constexpr PropertyOffset offsetFor(int32_t wordIndex)
    {
        if (wordIndex >= 0)
            return wordIndex - static_cast<int32_t>(JSObject::offsetOfInlineStorage() / sizeof(EncodedJSValue));
        return firstOutOfLineOffset - wordIndex - 2;
    }
    static constexpr bool fitsInLocation(int32_t wordIndex) { return wordIndex >= std::numeric_limits<int16_t>::min() && wordIndex <= std::numeric_limits<int16_t>::max(); }
    static constexpr uint32_t storageCapacityAfterAdding(int32_t wordIndex)
    {
        uint32_t size = static_cast<uint32_t>(-wordIndex - 1);
        return size <= initialOutOfLineCapacity ? initialOutOfLineCapacity : WTF::roundUpToPowerOfTwo(size);
    }

    static Slot create(StructureID structureID, Kind kind, uint8_t flags, uint16_t location)
    {
        Slot slot { };
        slot.structureID = structureID;
        slot.kind = kind;
        slot.flags = flags | flagsFixedBy(kind);
        slot.location = location;
        return slot;
    }
    static Slot createWithoutPayload(StructureID structureID, Kind kind, uint8_t flags)
    {
        ASSERT(payloadOf(kind) == SlotPayload::None || payloadOf(kind) == SlotPayload::Key);
        return create(structureID, kind, flags, 0);
    }
    static Slot createInStorage(StructureID, Kind, uint8_t flags, JSCell* holderOrNull, PropertyOffset);
    static Slot createField(StructureID structureID, Kind kind, uint8_t flags, SlotData slotData, uint32_t type, uint16_t extensionWordOffset)
    {
        ASSERT(payloadOf(kind) == SlotPayload::Field);
        Slot slot = create(structureID, kind, flags, extensionWordOffset);
        slot.field = { slotData, type };
        return slot;
    }
    static std::optional<Slot> tryCreateFieldAndHolder(StructureID, Kind, uint8_t flags, SlotData, JSCell* holder, PropertyOffset, uintptr_t cageBase);
    static Slot createInheritedField(StructureID structureID, uint8_t flags, JSCell* holder, int16_t location = 0)
    {
        ASSERT(holder && !(flags & (isOwn | isOutOfLine)));
        Slot slot = create(structureID, Kind::InheritedField, flags, static_cast<uint16_t>(location));
        slot.holder = holder;
        return slot;
    }
    static std::optional<Slot> tryCreateFieldOrInheritedField(StructureID, uint8_t flags, SlotData, JSCell* holder, uint16_t extensionWordOffset, uintptr_t cageBase);
    static Slot createExtraProperty(StructureID structureID, Kind kind, uint8_t flags, StructureID otherStructureID, PropertyOffset offset, uint16_t extraPropertiesWordOffset)
    {
        ASSERT(payloadOf(kind) == SlotPayload::ExtraProperty);
        Slot slot = create(structureID, kind, isInlineOffset(offset) ? flags : flags | isOutOfLine, extraPropertiesWordOffset);
        slot.extraProperty = { otherStructureID, wordIndexFor(offset) };
        return slot;
    }
    static Slot createExtraPropertyAddition(StructureID structureID, uint8_t flags, StructureID newStructureID, PropertyOffset offset, uint16_t extraPropertiesWordOffset)
    {
        Slot slot = create(structureID, Kind::ExtraPropertyAddition, isInlineOffset(offset) ? flags : flags | isOutOfLine, extraPropertiesWordOffset);
        slot.extraPropertyAddition = { newStructureID, wordIndexFor(offset) };
        return slot;
    }
    static std::optional<Slot> tryCreateTransition(StructureID, uint8_t flags, StructureID newStructureID, PropertyOffset, uint32_t newStorageCapacityOrZero);
    static std::optional<Slot> tryCreateRemoval(StructureID structureID, Kind kind, uint8_t flags, StructureID newStructureID, PropertyOffset offset, uint32_t orderWord)
    {
        ASSERT(payloadOf(kind) == SlotPayload::Removal);
        int32_t index = wordIndexFor(offset);
        if (!fitsInLocation(index))
            return std::nullopt;
        Slot slot = create(structureID, kind, isInlineOffset(offset) ? flags : flags | isOutOfLine, static_cast<uint16_t>(static_cast<int16_t>(index)));
        slot.removal = { newStructureID, orderWord };
        return slot;
    }
    static Slot createFieldRemoval(StructureID structureID, uint8_t flags, AbsentPattern pattern, uint16_t offsetInCell, uint32_t orderWordBefore, uint32_t orderWordAfter)
    {
        ASSERT(!(flags >> absentPatternShift));
        Slot slot = create(structureID, Kind::FieldRemoval, flags | static_cast<uint8_t>(pattern) << absentPatternShift, offsetInCell);
        slot.orderWords = { orderWordBefore, orderWordAfter };
        return slot;
    }
    static Slot createCustomAccessor(StructureID structureID, Kind kind, uint8_t flags, uint32_t index)
    {
        ASSERT(payloadOf(kind) == SlotPayload::CustomAccessor);
        Slot slot = create(structureID, kind, flags, 0);
        slot.customAccessor = { index, 0 };
        return slot;
    }
    static Slot createReportedReplacement(StructureID structureID, PropertyOffset offset)
    {
        int32_t index = wordIndexFor(offset);
        if (!fitsInLocation(index))
            return createWithoutPayload(structureID, Kind::Uncacheable, 0);
        return create(structureID, Kind::Uncacheable, isInlineOffset(offset) ? isOwn : isOwn | isOutOfLine, static_cast<uint16_t>(static_cast<int16_t>(index)));
    }
    static Slot createForProxies(StructureID structureID, JSCell* key, uint16_t columnOfName)
    {
        Slot slot = create(structureID, Kind::Uncacheable, 0, columnOfName);
        slot.holder = key;
        return slot;
    }
    static Slot createConstant(StructureID structureID, uint8_t flags, JSValue value)
    {
        Slot slot = create(structureID, Kind::Constant, flags, 0);
        slot.constant = JSValue::encode(value);
        return slot;
    }

    bool isEmpty() const { return kind == Kind::Empty; }
    bool isForProxies() const { return kind == Kind::Uncacheable && holder; }
    bool has(uint8_t flag) const { return flags & flag; }
    int32_t wordIndex() const
    {
        ASSERT(locationOf(kind) == SlotLocation::WordIndex);
        return static_cast<int16_t>(location);
    }
    PropertyOffset offsetInStorage() const { return offsetFor(kind == Kind::FarValue ? farValue.wordIndex : wordIndex()); }
    uint16_t hiddenWordOffset() const
    {
        ASSERT(locationOf(kind) == SlotLocation::HiddenWordOffset);
        return location;
    }
    uint64_t payloadBits() const { return std::bit_cast<std::array<uint64_t, 2>>(*this)[1]; }
    uint64_t headerBits() const { return std::bit_cast<std::array<uint64_t, 2>>(*this)[0]; }

    SlotData fieldSlot() const
    {
        static_assert(OBJECT_OFFSETOF(FieldPayload, slot) == OBJECT_OFFSETOF(FieldAndHolderPayload, slot));
        ASSERT(payloadOf(kind) == SlotPayload::Field || payloadOf(kind) == SlotPayload::FieldAndHolder);
        ASSERT(kind != Kind::FieldOrInheritedAccessor || !has(emptySlotMayBeUndefined));
        return field.slot;
    }
    bool namesOnlyLiveCells(const Invocable<bool(JSCell*)> auto& isMarked, uintptr_t cageBase) const;

    static constexpr ptrdiff_t offsetOfStructureID() { return OBJECT_OFFSETOF(Slot, structureID); }
    static constexpr ptrdiff_t offsetOfKind() { return OBJECT_OFFSETOF(Slot, kind); }
    static constexpr ptrdiff_t offsetOfFlags() { return OBJECT_OFFSETOF(Slot, flags); }
    static constexpr ptrdiff_t offsetOfLocation() { return OBJECT_OFFSETOF(Slot, location); }
    static constexpr ptrdiff_t offsetOfPayload() { return OBJECT_OFFSETOF(Slot, holder); }
    static constexpr ptrdiff_t offsetOfSecondPayloadWord() { return OBJECT_OFFSETOF(Slot, field.type); }
    static constexpr unsigned kindShiftInHeader = 32;
    static constexpr unsigned flagsShiftInHeader = 40;
    static constexpr unsigned locationShiftInHeader = 48;

    StructureID structureID;
    Kind kind;
    uint8_t flags;
    uint16_t location;
    union {
        JSCell* holder;
        WordIndexPayload farValue;
        FieldPayload field;
        FieldAndHolderPayload fieldAndHolder;
        ExtraPropertyPayload extraProperty;
        ExtraPropertyAdditionPayload extraPropertyAddition;
        TransitionPayload transition;
        RemovalPayload removal;
        OrderWordsPayload orderWords;
        CustomAccessorPayload customAccessor;
        EncodedJSValue constant;
    };
};

inline constexpr std::array allSlotKinds {
#define AOT_LIST_SLOT_KIND(name, payload, location, presence, kindFlag) Slot::Kind::name,
    FOR_EACH_AOT_SLOT_KIND(AOT_LIST_SLOT_KIND)
#undef AOT_LIST_SLOT_KIND
};
inline constexpr unsigned numberOfSlotKinds = allSlotKinds.size();
inline constexpr unsigned numberOfSlotKindsWithHandlers = static_cast<unsigned>(Slot::Kind::Uncacheable) + 1;
inline constexpr std::span slotKindsWithHandlers = std::span { allSlotKinds }.first<numberOfSlotKindsWithHandlers>();

struct SlotKindTraits {
    SlotPayload payload;
    SlotLocation location;
    SlotPresence presence;
    SlotKindFlag kindFlag;
};

inline constexpr SlotKindTraits slotKindTraits[] = {
#define AOT_SLOT_KIND_TRAITS(name, payload, location, presence, kindFlag) { SlotPayload::payload, SlotLocation::location, SlotPresence::presence, SlotKindFlag::kindFlag },
    FOR_EACH_AOT_SLOT_KIND(AOT_SLOT_KIND_TRAITS)
#undef AOT_SLOT_KIND_TRAITS
};

constexpr SlotKindTraits traitsOf(Slot::Kind kind)
{
    RELEASE_ASSERT_UNDER_CONSTEXPR_CONTEXT(static_cast<unsigned>(kind) < numberOfSlotKinds);
    return slotKindTraits[static_cast<unsigned>(kind)];
}

constexpr SlotPayload Slot::payloadOf(Kind kind) { return traitsOf(kind).payload; }
constexpr SlotLocation Slot::locationOf(Kind kind) { return traitsOf(kind).location; }
constexpr SlotPresence Slot::presenceOf(Kind kind) { return traitsOf(kind).presence; }
constexpr uint8_t Slot::kindFlagOf(Kind kind) { return static_cast<uint8_t>(traitsOf(kind).kindFlag); }

inline Slot Slot::createInStorage(StructureID structureID, Kind kind, uint8_t flags, JSCell* holderOrNull, PropertyOffset offset)
{
    ASSERT(payloadOf(kind) == SlotPayload::Holder && locationOf(kind) == SlotLocation::WordIndex);
    ASSERT(!!holderOrNull == !(flags & isOwn));
    int32_t index = wordIndexFor(offset);
    if (!isInlineOffset(offset))
        flags |= isOutOfLine;
    if (fitsInLocation(index)) [[likely]] {
        Slot slot = create(structureID, kind, flags, static_cast<uint16_t>(static_cast<int16_t>(index)));
        slot.holder = holderOrNull;
        return slot;
    }
    if (kind != Kind::Value || holderOrNull)
        return createWithoutPayload(structureID, Kind::Uncacheable, flags & dependsOnChain);
    Slot slot = create(structureID, Kind::FarValue, flags, 0);
    slot.farValue = { index, 0 };
    return slot;
}

inline std::optional<Slot> Slot::tryCreateFieldAndHolder(StructureID structureID, Kind kind, uint8_t flags, SlotData slotData, JSCell* holder, PropertyOffset offset, uintptr_t cageBase)
{
    ASSERT(payloadOf(kind) == SlotPayload::FieldAndHolder && locationOf(kind) == SlotLocation::WordIndex);
    int32_t index = wordIndexFor(offset);
    if (!fitsInLocation(index) || MarkedBlockCage::baseOf(holder) != cageBase)
        return std::nullopt;
    if (!isInlineOffset(offset))
        flags |= inheritedIsOutOfLine;
    Slot slot = create(structureID, kind, flags, static_cast<uint16_t>(static_cast<int16_t>(index)));
    slot.fieldAndHolder = { slotData, MarkedBlockCage::encode(cageBase, holder) };
    return slot;
}

inline std::optional<Slot> Slot::tryCreateFieldOrInheritedField(StructureID structureID, uint8_t flags, SlotData slotData, JSCell* holder, uint16_t extensionWordOffset, uintptr_t cageBase)
{
    if (MarkedBlockCage::baseOf(holder) != cageBase)
        return std::nullopt;
    Slot slot = create(structureID, Kind::FieldOrInheritedField, flags, extensionWordOffset);
    slot.fieldAndHolder = { slotData, MarkedBlockCage::encode(cageBase, holder) };
    return slot;
}

inline std::optional<Slot> Slot::tryCreateTransition(StructureID structureID, uint8_t flags, StructureID newStructureID, PropertyOffset offset, uint32_t newStorageCapacityOrZero)
{
    int32_t index = wordIndexFor(offset);
    if (!fitsInLocation(index))
        return std::nullopt;
    if (!isInlineOffset(offset))
        flags |= isOutOfLine;
    ASSERT(newStorageCapacityOrZero || !(flags & storageHasIndexingHeader));
    if (newStorageCapacityOrZero) {
        ASSERT(newStorageCapacityOrZero == storageCapacityAfterAdding(index));
        flags |= growsStorage;
    }
    if (flags & clearsPristineFlag)
        flags |= growsStorage | storageHasIndexingHeader;
    Slot slot = create(structureID, Kind::Transition, flags | isOwn, static_cast<uint16_t>(static_cast<int16_t>(index)));
    slot.transition = { newStructureID, newStorageCapacityOrZero };
    return slot;
}

bool isStructureIDMarked(StructureID id, const Invocable<bool(JSCell*)> auto& isMarked)
{
    return isMarked(std::bit_cast<JSCell*>(id.decode()));
}

bool Slot::namesOnlyLiveCells(const Invocable<bool(JSCell*)> auto& isMarked, uintptr_t cageBase) const
{
    if (kind == Kind::Empty)
        return true;
    if (structureID && !isStructureIDMarked(structureID, isMarked))
        return false;
    switch (payloadOf(kind)) {
    case SlotPayload::None:
    case SlotPayload::WordIndex:
    case SlotPayload::OrderWords:
    case SlotPayload::CustomAccessor:
        return true;
    case SlotPayload::Field:
        return kind != Kind::Variable || !field.type || isMarked(MarkedBlockCage::decode(cageBase, field.type));
    case SlotPayload::Holder:
    case SlotPayload::Key:
        return !holder || isMarked(holder);
    case SlotPayload::FieldAndHolder:
        return isMarked(MarkedBlockCage::decode(cageBase, fieldAndHolder.holder));
    case SlotPayload::ExtraProperty:
        return !extraProperty.structureID || isStructureIDMarked(extraProperty.structureID, isMarked);
    case SlotPayload::ExtraPropertyAddition:
        return isStructureIDMarked(extraPropertyAddition.newStructureID, isMarked);
    case SlotPayload::Transition:
        return isStructureIDMarked(transition.newStructureID, isMarked);
    case SlotPayload::Removal:
        return isStructureIDMarked(removal.newStructureID, isMarked);
    case SlotPayload::Constant: {
        JSValue value = JSValue::decode(constant);
        return !value.isCell() || isMarked(value.asCell());
    }
    }
    RELEASE_ASSERT_NOT_REACHED();
}

struct PackedSlot {
    static constexpr unsigned kindBits = 5;
    static constexpr uint8_t kindMask = (1 << kindBits) - 1;
    static constexpr uint8_t isOwn = 1 << kindBits;
    static constexpr uint8_t isOutOfLine = 2 << kindBits;
    static constexpr uint8_t kindFlag = 4 << kindBits;
    static constexpr uint8_t ownInlineValueBits = static_cast<uint8_t>(Slot::Kind::Value) | isOwn;
    static constexpr unsigned hiddenWordOffsetShift = 2;
    static constexpr uint16_t noName = 0;
    static constexpr uint32_t maxName = UINT16_MAX;

    static std::optional<PackedSlot> tryPack(const Slot&, uint16_t name, uintptr_t cageBase);
    Slot unpack(StructureID, uintptr_t cageBase, bool dependsOnChain) const;

    bool isEmpty() const { return name == noName; }
    uint8_t unbiasedKindAndFlags() const { return biasedKindAndFlags ^ ownInlineValueBits; }
    Slot::Kind kind() const { return static_cast<Slot::Kind>(unbiasedKindAndFlags() & kindMask); }
    bool canOutliveWhatItNames() const;
    static constexpr uint32_t upperHalfForOwnInlineValue(uint16_t name) { return static_cast<uint32_t>(name) << 16; }

    static constexpr ptrdiff_t offsetOfPayload() { return OBJECT_OFFSETOF(PackedSlot, payload); }
    static constexpr ptrdiff_t offsetOfLocation() { return OBJECT_OFFSETOF(PackedSlot, location); }
    static constexpr ptrdiff_t offsetOfBiasedKindAndFlags() { return OBJECT_OFFSETOF(PackedSlot, biasedKindAndFlags); }
    static constexpr ptrdiff_t offsetOfName() { return OBJECT_OFFSETOF(PackedSlot, name); }

    uint32_t payload;
    uint8_t location;
    uint8_t biasedKindAndFlags;
    uint16_t name;
};

inline std::optional<PackedSlot> PackedSlot::tryPack(const Slot& slot, uint16_t name, uintptr_t cageBase)
{
    ASSERT(name != noName);
    uint8_t carriedFlag = Slot::kindFlagOf(slot.kind);
    uint8_t slotFlags = slot.flags;
    if (slot.kind == Slot::Kind::Field && (slotFlags & (Slot::isOwn | Slot::absentIsUndefined | Slot::emptySlotMayBeUndefined)) == (Slot::isOwn | Slot::emptySlotMayBeUndefined))
        slotFlags = (slotFlags & ~(Slot::isOwn | Slot::emptySlotMayBeUndefined)) | Slot::absentIsUndefined;
    else if (slot.kind == Slot::Kind::Field && (slotFlags & (Slot::isOwn | Slot::absentIsUndefined)) == Slot::absentIsUndefined)
        return std::nullopt;
    if (slotFlags & ~(Slot::isOwn | Slot::isOutOfLine | Slot::dependsOnChain | Slot::needsHandler | carriedFlag))
        return std::nullopt;
    Slot::Kind kind = slot.kind;
    uint32_t payload = 0;
    uint8_t location = 0;
    auto packWordIndex = [&](int32_t wordIndex) {
        if (wordIndex < std::numeric_limits<int8_t>::min() || wordIndex > std::numeric_limits<int8_t>::max())
            return false;
        location = static_cast<uint8_t>(static_cast<int8_t>(wordIndex));
        return true;
    };
    auto packHiddenWordOffset = [&] {
        uint32_t offset = slot.hiddenWordOffset();
        if (offset & ((1 << hiddenWordOffsetShift) - 1) || offset >> hiddenWordOffsetShift > UINT8_MAX)
            return false;
        location = static_cast<uint8_t>(offset >> hiddenWordOffsetShift);
        return true;
    };
    switch (Slot::payloadOf(kind)) {
    case SlotPayload::None:
        break;
    case SlotPayload::Holder:
        if (!slot.holder)
            payload = static_cast<uint32_t>(slot.wordIndex());
        else {
            if (MarkedBlockCage::baseOf(slot.holder) != cageBase || (Slot::locationOf(kind) == SlotLocation::WordIndex && !packWordIndex(slot.wordIndex())))
                return std::nullopt;
            if (kind == Slot::Kind::InheritedField)
                packWordIndex(static_cast<int16_t>(slot.location));
            payload = MarkedBlockCage::encode(cageBase, slot.holder);
        }
        break;
    case SlotPayload::WordIndex:
        kind = Slot::Kind::Value;
        payload = static_cast<uint32_t>(slot.farValue.wordIndex);
        break;
    case SlotPayload::Field:
        if (slot.field.type || (Slot::locationOf(kind) == SlotLocation::HiddenWordOffset && !packHiddenWordOffset()))
            return std::nullopt;
        payload = slot.field.slot.encoded();
        break;
    case SlotPayload::ExtraProperty:
        if (slot.extraProperty.structureID || !packHiddenWordOffset())
            return std::nullopt;
        payload = static_cast<uint32_t>(slot.extraProperty.wordIndex);
        break;
    case SlotPayload::Transition:
        if (!packWordIndex(slot.wordIndex()))
            return std::nullopt;
        payload = slot.transition.newStructureID.bits();
        break;
    case SlotPayload::CustomAccessor:
        payload = slot.customAccessor.index;
        break;
    case SlotPayload::Key:
        if (slot.has(Slot::isOwn))
            return std::nullopt;
        if (!slot.holder)
            break;
        if (MarkedBlockCage::baseOf(slot.holder) != cageBase || (slot.location && slot.location != name))
            return std::nullopt;
        payload = MarkedBlockCage::encode(cageBase, slot.holder);
        break;
    case SlotPayload::FieldAndHolder:
    case SlotPayload::ExtraPropertyAddition:
    case SlotPayload::Removal:
    case SlotPayload::OrderWords:
    case SlotPayload::Constant:
        return std::nullopt;
    }
    uint8_t kindAndFlags = static_cast<uint8_t>(kind);
    if (slotFlags & Slot::isOwn)
        kindAndFlags |= isOwn;
    if (slotFlags & Slot::isOutOfLine)
        kindAndFlags |= isOutOfLine;
    if (carriedFlag && slotFlags & carriedFlag)
        kindAndFlags |= kindFlag;
    return PackedSlot { payload, location, static_cast<uint8_t>(kindAndFlags ^ ownInlineValueBits), name };
}

inline bool PackedSlot::canOutliveWhatItNames() const
{
    switch (Slot::payloadOf(kind())) {
    case SlotPayload::Holder:
        return !(unbiasedKindAndFlags() & isOwn);
    case SlotPayload::Transition:
    case SlotPayload::CustomAccessor:
        return true;
    case SlotPayload::Key:
        return payload;
    case SlotPayload::None:
    case SlotPayload::WordIndex:
    case SlotPayload::Field:
    case SlotPayload::ExtraProperty:
        return false;
    case SlotPayload::FieldAndHolder:
    case SlotPayload::ExtraPropertyAddition:
    case SlotPayload::Removal:
    case SlotPayload::OrderWords:
    case SlotPayload::Constant:
        break;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

inline Slot PackedSlot::unpack(StructureID structureID, uintptr_t cageBase, bool dependsOnChain) const
{
    if (isEmpty())
        return Slot { };
    uint8_t kindAndFlags = unbiasedKindAndFlags();
    Slot::Kind kind = this->kind();
    uint8_t flags = dependsOnChain ? Slot::dependsOnChain : 0;
    if (kindAndFlags & isOwn)
        flags |= Slot::isOwn;
    if (kindAndFlags & isOutOfLine)
        flags |= Slot::isOutOfLine;
    if (kindAndFlags & kindFlag)
        flags |= Slot::kindFlagOf(kind);
    if (kind == Slot::Kind::Field && (kindAndFlags & (isOwn | kindFlag)) == kindFlag)
        flags = (flags & ~Slot::absentIsUndefined) | Slot::isOwn | Slot::emptySlotMayBeUndefined;
    int32_t shortWordIndex = static_cast<int8_t>(location);
    uint16_t hiddenWordOffset = static_cast<uint16_t>(location << hiddenWordOffsetShift);
    switch (Slot::payloadOf(kind)) {
    case SlotPayload::Key:
        if (payload)
            return Slot::createForProxies(structureID, MarkedBlockCage::decode(cageBase, payload), name);
        [[fallthrough]];
    case SlotPayload::None:
        return Slot::create(structureID, kind, flags, 0);
    case SlotPayload::Holder: {
        if (kind == Slot::Kind::InheritedField)
            return Slot::createInheritedField(structureID, flags, MarkedBlockCage::decode(cageBase, payload), static_cast<int16_t>(shortWordIndex));
        if (flags & Slot::isOwn)
            return Slot::createInStorage(structureID, kind, flags & ~Slot::isOutOfLine, nullptr, Slot::offsetFor(static_cast<int32_t>(payload)));
        return Slot::createInStorage(structureID, kind, flags & ~Slot::isOutOfLine, MarkedBlockCage::decode(cageBase, payload), Slot::offsetFor(shortWordIndex));
    }
    case SlotPayload::Field:
        return Slot::createField(structureID, kind, flags, SlotData::decode(payload), 0, hiddenWordOffset);
    case SlotPayload::ExtraProperty:
        return Slot::createExtraProperty(structureID, kind, flags & ~Slot::isOutOfLine, StructureID(), Slot::offsetFor(static_cast<int32_t>(payload)), hiddenWordOffset);
    case SlotPayload::Transition:
        return *Slot::tryCreateTransition(structureID, flags & ~(Slot::isOutOfLine | Slot::growsStorage), std::bit_cast<StructureID>(payload), Slot::offsetFor(shortWordIndex), flags & Slot::growsStorage ? Slot::storageCapacityAfterAdding(shortWordIndex) : 0);
    case SlotPayload::CustomAccessor:
        return Slot::createCustomAccessor(structureID, kind, flags, payload);
    case SlotPayload::WordIndex:
    case SlotPayload::FieldAndHolder:
    case SlotPayload::ExtraPropertyAddition:
    case SlotPayload::Removal:
    case SlotPayload::OrderWords:
    case SlotPayload::Constant:
        break;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

struct SiteCacheState {
    static constexpr unsigned maxRefillCount = 5;
    static constexpr unsigned slotAddressShift = 3;
    static constexpr unsigned numberOfStates = 4096;
    static constexpr uint32_t offsetMask = (numberOfStates - 1) * 2;
    static constexpr unsigned missesOfEmptySitesPerSample = 32;
    static constexpr unsigned sampleStep = (UINT8_MAX + 1) / missesOfEmptySitesPerSample;
    static constexpr uint32_t offsetOfStateOf(uintptr_t key) { return static_cast<uint32_t>(key >> slotAddressShift) & offsetMask; }
    static constexpr uintptr_t keyOfPlaceOfAnswers(uint32_t place) { return static_cast<uintptr_t>(place) << (slotAddressShift + 1); }
    static constexpr uint16_t missesBeforeRefill(unsigned refillCount) { return static_cast<uint16_t>((4u << (2 * std::min(refillCount, maxRefillCount))) - 1); }

    uint16_t missesLeft;
};

enum class SiteUse : uint8_t { Read, Call, AbsenceAmongExtraProperties, ReadUnderNameOfField };
constexpr bool isRead(SiteUse use) { return use == SiteUse::Read || use == SiteUse::ReadUnderNameOfField; }
static constexpr uint32_t tablesAreFiledForSiteWithoutAnswers = 1u << 8;
static constexpr uint32_t stubOfSiteFollowsFurtherAnswers = 1u << 9;
static constexpr uint32_t visitorHitFurtherAnswer = 1u << 10;
static constexpr uint32_t stubJumpsToArmOfAnswer = 1u << 11;
static constexpr uint32_t stubAsksForPresence = 1u << 12;
static constexpr uint32_t stubReadsForOtherReceiver = 1u << 13;
static constexpr uint16_t indexOfSiteAnswersThatHoldNothing = 2;

struct alignas(16) SiteAnswers {
    enum class Form : uint8_t {
        OwnValueInStorage,
        ValueInStorageOfHolder,
        ValueInWordOfCage,
        OwnFieldInCell,
        ExtraValueInCell,
        GetterInStorageOfHolder,
        OwnValueInCell,
        ExtraValueInStorage,
        GetterInWordOfCage,
        OwnGetterInStorage,
        OwnGetterInCell,
        LengthOfTypedArray,
        OwnNarrowReferenceInCell,
        OwnInt32InCell,
        OwnFieldInExtension,
        Nothing = 15,
        ExtraGetterInCellAtCall = OwnValueInCell,
        ExtraGetterInStorageAtCall = LengthOfTypedArray,
    };
    static constexpr uint32_t formMask = 15;
    static constexpr unsigned indexShiftInOperandOfExtraValue = 8;
    static constexpr Form mostCommonForm(SiteUse use) { return use == SiteUse::Read ? Form::OwnValueInStorage : use == SiteUse::ReadUnderNameOfField ? Form::OwnFieldInCell : use == SiteUse::Call ? Form::ValueInStorageOfHolder : Form::Nothing; }
    static constexpr uint32_t bitsOf(SiteUse use, Form form) { return static_cast<uint32_t>(form) ^ static_cast<uint32_t>(mostCommonForm(use)); }
    static constexpr Form formOf(SiteUse use, uint32_t key) { return static_cast<Form>((key & formMask) ^ static_cast<uint32_t>(mostCommonForm(use))); }

    static constexpr uint32_t bitsOfEveryShapeWord = ~static_cast<uint32_t>(Number24::max);
    static constexpr uint32_t bitsThatKeyByShapeMayLack = 63u << 25;
    static constexpr bool looksLikeKeyByShape(uint32_t key)
    {
        uint32_t lacking = ~key & bitsOfEveryShapeWord;
        return !(lacking & ~bitsThatKeyByShapeMayLack) && !(lacking & (lacking - 1));
    }
    static constexpr uint32_t keyOfNoShape = compiledObjectShapeBit | (static_cast<uint32_t>(Form::Nothing) ^ static_cast<uint32_t>(Form::ValueInStorageOfHolder));

    struct Answer {
        bool isByShape() const { return looksLikeKeyByShape(key) || key == keyOfNoShape; }
        bool isByStructure() const { return key && !isByShape(); }
        StructureID structureID() const { return std::bit_cast<StructureID>(key & ~formMask); }
        friend bool operator==(const Answer&, const Answer&) = default;

        uint32_t key;
        uint32_t operand;
    };
    static Answer byShape(uint32_t shapeWord, uint32_t offsetInCell)
    {
        ASSERT(shapeWord & compiledObjectShapeBit);
        return { shapeWord, offsetInCell };
    }
    static constexpr uint32_t bitTurnedForFieldInExtension = 1u << 30;
    static std::optional<Answer> tryByShapeInExtension(uint32_t shapeWord, uint32_t offsetInExtension)
    {
        ASSERT(shapeWord & compiledObjectShapeBit);
        if (!(shapeWord & bitTurnedForFieldInExtension) || offsetInGranule(offsetInExtension))
            return std::nullopt;
        return Answer { shapeWord ^ bitTurnedForFieldInExtension, maxExtensionGranules - 1 - granuleOf(offsetInExtension) };
    }
    static std::optional<uint32_t> operandOfFieldInExtension(uint32_t offsetInExtension)
    {
        if (offsetInGranule(offsetInExtension))
            return std::nullopt;
        return maxExtensionGranules - 1 - granuleOf(offsetInExtension);
    }
    static constexpr uint32_t bitTurnedForInt32InCell = 1u << 29;
    static constexpr uint32_t bitTurnedForInt64InCell = 1u << 28;
    static constexpr uint32_t bitTurnedForDoubleInCell = 1u << 27;
    static constexpr uint32_t bitTurnedForNarrowReferenceInCell = 1u << 26;
    static constexpr uint32_t bitTurnedForEncodedByteInCell = 1u << 25;
    static constexpr uint32_t bitsTurnedForAnswersByShape = bitTurnedForFieldInExtension | bitTurnedForInt32InCell | bitTurnedForInt64InCell | bitTurnedForDoubleInCell | bitTurnedForNarrowReferenceInCell | bitTurnedForEncodedByteInCell;
    static_assert(Number24::max < bitTurnedForEncodedByteInCell && bitsTurnedForAnswersByShape == bitsThatKeyByShapeMayLack && (bitsOfEveryShapeWord & compiledObjectShapeBit) && !(bitsThatKeyByShapeMayLack & ~bitsOfEveryShapeWord));
    static constexpr uint32_t bitTurnedForSlotInCell(SlotRepresentation representation)
    {
        switch (representation) {
        case SlotRepresentation::OptionalInt32:
            return bitTurnedForInt32InCell;
        case SlotRepresentation::OptionalInt64:
            return bitTurnedForInt64InCell;
        case SlotRepresentation::OptionalDouble:
            return bitTurnedForDoubleInCell;
        case SlotRepresentation::Cell32:
        case SlotRepresentation::OptionalCell32:
            return bitTurnedForNarrowReferenceInCell;
        case SlotRepresentation::OptionalBoolean:
            return bitTurnedForEncodedByteInCell;
        default:
            return 0;
        }
    }
    static constexpr std::optional<Form> formByStructureOfSlotInCell(SlotRepresentation representation)
    {
        switch (bitTurnedForSlotInCell(representation)) {
        case bitTurnedForNarrowReferenceInCell:
            return Form::OwnNarrowReferenceInCell;
        case bitTurnedForInt32InCell:
            return Form::OwnInt32InCell;
        default:
            return std::nullopt;
        }
    }
    static std::optional<Answer> tryByShapeInTypedSlot(uint32_t shapeWord, SlotRepresentation representation, uint32_t offsetInCell)
    {
        ASSERT(shapeWord & compiledObjectShapeBit);
        uint32_t bit = bitTurnedForSlotInCell(representation);
        if (!(shapeWord & bit))
            return std::nullopt;
        return Answer { shapeWord ^ bit, offsetInCell };
    }
    static std::optional<Answer> tryByStructure(SiteUse use, StructureID structureID, Form form, uint32_t operand)
    {
        uint32_t bits = structureID.bits();
        if (!bits || bits & formMask || looksLikeKeyByShape(bits) || bits == (keyOfNoShape & ~formMask))
            return std::nullopt;
        return Answer { bits | bitsOf(use, form), operand };
    }
    static constexpr SiteAnswers forPlacesWithout() { return { { keyOfNoShape, 0 }, { 0, 0 } }; }
    static constexpr Answer withoutKey(SiteUse use, bool isFirst, uint32_t operand = 0) { return { isRead(use) && isFirst ? keyOfNoShape : 0, operand }; }
    bool holdsShape() const { return first.isByShape() && first.key != keyOfNoShape; }
    bool isEmpty() const { return (!first.key || first.key == keyOfNoShape) && !second.key; }

    Answer& newestByStructure(SiteUse use) { return isRead(use) ? second : first; }
    Answer& besideNewestByStructure(SiteUse use) { return isRead(use) ? first : second; }

    Answer first;
    Answer second;
};
static_assert(sizeof(SiteAnswers) == 16 && sizeof(SiteAnswers::Answer) == 8 && std::is_trivially_default_constructible_v<SiteAnswers>);

struct alignas(16) WideSiteAnswers {
    static constexpr unsigned numberOfFurtherAnswers = 2;
    static constexpr unsigned numberOfStructuresThatLackName = 4;
    static constexpr uint32_t structureLeavesFieldEmpty = 1;
    static_assert(structureLeavesFieldEmpty & SiteAnswers::formMask);
    static constexpr std::array formsOfFurtherAnswers { SiteAnswers::Form::ExtraValueInCell, SiteAnswers::Form::OwnFieldInCell, SiteAnswers::Form::OwnValueInCell, SiteAnswers::Form::ExtraValueInStorage, SiteAnswers::Form::ValueInWordOfCage, SiteAnswers::Form::Nothing, SiteAnswers::Form::OwnNarrowReferenceInCell, SiteAnswers::Form::OwnInt32InCell, SiteAnswers::Form::OwnFieldInExtension, SiteAnswers::Form::OwnValueInStorage };
    static constexpr std::array formsOfFurtherAnswersWithIndex { SiteAnswers::Form::ValueInStorageOfHolder, SiteAnswers::Form::GetterInStorageOfHolder };
    static constexpr bool canBeFurtherAnswer(SiteAnswers::Form form, int32_t indexInStorageOfHolder)
    {
        if (std::ranges::contains(formsOfFurtherAnswers, form))
            return true;
        return std::ranges::contains(formsOfFurtherAnswersWithIndex, form) && indexInStorageOfHolder && indexInStorageOfHolder > std::numeric_limits<int8_t>::min() && indexInStorageOfHolder <= std::numeric_limits<int8_t>::max();
    }

    bool namesNoStructure() const
    {
        auto isFree = [](uint32_t bits) {
            return !bits;
        };
        return !structureThatLeavesFieldOut && std::ranges::all_of(structuresThatLackName, isFree) && std::ranges::all_of(structuresOfFurtherAnswers, isFree);
    }
    void forgetStructures()
    {
        structuresOfFurtherAnswers.fill(0);
        structuresThatLackName.fill(0);
        forgetWhatStandsAbove();
    }
    void forgetWhatStandsAbove()
    {
        structureThatLeavesFieldOut = 0;
        holderOrWordAbove = 0;
        indexInStorageOfHolderAbove = 0;
    }

    SiteAnswers answers;
    std::array<uint32_t, numberOfFurtherAnswers> structuresOfFurtherAnswers;
    std::array<uint32_t, numberOfFurtherAnswers> operandsOfFurtherAnswers;
    std::array<uint32_t, numberOfStructuresThatLackName> structuresThatLackName;
    uint32_t structureThatLeavesFieldOut;
    uint32_t holderOrWordAbove;
    int32_t indexInStorageOfHolderAbove;
    struct FormOfFurtherAnswer {
        uint8_t bits;
        int8_t indexInStorageOfHolder;
    };
    std::array<FormOfFurtherAnswer, numberOfFurtherAnswers> formsOfFurtherAnswersHeld;
};
static_assert(sizeof(WideSiteAnswers) == 64 && !OBJECT_OFFSETOF(WideSiteAnswers, answers) && std::is_trivially_default_constructible_v<WideSiteAnswers>);
static_assert(SiteAnswers::keyOfNoShape == (compiledObjectShapeBit | SiteAnswers::bitsOf(SiteUse::Call, SiteAnswers::Form::Nothing)) && !SiteAnswers::looksLikeKeyByShape(SiteAnswers::keyOfNoShape));
static_assert(SiteAnswers::looksLikeKeyByShape(shapeWordOf(1)) && SiteAnswers::looksLikeKeyByShape(shapeWordOf(Number24::max)) && SiteAnswers::looksLikeKeyByShape(shapeWordOf(1) ^ SiteAnswers::bitTurnedForFieldInExtension) && SiteAnswers::looksLikeKeyByShape(shapeWordOf(Number24::max) ^ SiteAnswers::bitTurnedForEncodedByteInCell));
static_assert(!SiteAnswers::looksLikeKeyByShape(0x80000040u) && !SiteAnswers::looksLikeKeyByShape(0xc0000040u) && !SiteAnswers::looksLikeKeyByShape(0xf8000040u) && !SiteAnswers::looksLikeKeyByShape(0xfe000040u) && SiteAnswers::looksLikeKeyByShape(0xff000040u) && SiteAnswers::looksLikeKeyByShape(0xbf000040u));
static_assert(!SiteAnswers::bitsOf(SiteUse::Read, SiteAnswers::Form::OwnValueInStorage) && !SiteAnswers::bitsOf(SiteUse::ReadUnderNameOfField, SiteAnswers::Form::OwnFieldInCell) && !SiteAnswers::bitsOf(SiteUse::Call, SiteAnswers::Form::ValueInStorageOfHolder));
static_assert(SiteAnswers::formOf(SiteUse::Call, SiteAnswers::bitsOf(SiteUse::Call, SiteAnswers::Form::OwnValueInCell)) == SiteAnswers::Form::OwnValueInCell);

struct CustomAccessorRecord {
    void* function;
    JSObject* slotBase;
    JSGlobalObject* globalObject;
    uint32_t offsetOfCachedValue;
    uint32_t unused;
};

static_assert(static_cast<unsigned>(SlotAccess::Define) + 1 == numberOfSlotAccesses && static_cast<unsigned>(SlotAccess::Delete) == numberOfSlotAccesses);

static_assert(sizeof(Slot) == 16 && alignof(Slot) == 16);
static_assert(Slot::kindShiftInHeader == 8 * Slot::offsetOfKind());
static_assert(Slot::flagsShiftInHeader == 8 * Slot::offsetOfFlags());
static_assert(Slot::locationShiftInHeader == 8 * Slot::offsetOfLocation());
static_assert((Slot::isOwn | Slot::isOutOfLine | Slot::dependsOnChain | Slot::absentIsUndefined | Slot::growsStorage | Slot::inheritsGetter | Slot::storageHasIndexingHeader | Slot::needsHandler) == Slot::allFlags);
static_assert(Slot::isOwn > (Slot::isOutOfLine | Slot::dependsOnChain) && static_cast<int8_t>(Slot::needsHandler) < 0);
static_assert(!static_cast<unsigned>(Slot::Kind::Empty));
static_assert((static_cast<unsigned>(Slot::Kind::Field) | 1) == static_cast<unsigned>(Slot::Kind::FieldGetter) && !(static_cast<unsigned>(Slot::Kind::Field) & 1));
static_assert(numberOfSlotKinds <= 1u << PackedSlot::kindBits);
static_assert(std::is_aggregate_v<Slot> && std::is_trivially_copyable_v<Slot>);
static_assert(Slot::offsetFor(Slot::wordIndexFor(0)) == 0);
static_assert(Slot::offsetFor(Slot::wordIndexFor(firstOutOfLineOffset)) == firstOutOfLineOffset);
static_assert(Slot::wordIndexFor(firstOutOfLineOffset) == -2);
static_assert(Slot::storageCapacityAfterAdding(Slot::wordIndexFor(firstOutOfLineOffset)) == initialOutOfLineCapacity);
static_assert(Slot::storageCapacityAfterAdding(Slot::wordIndexFor(firstOutOfLineOffset + 4)) == 8);

static_assert(sizeof(PackedSlot) == 8 && std::is_trivially_copyable_v<PackedSlot>);

static_assert(sizeof(CustomAccessorRecord) == 32);

} } // namespace JSC::AOT

#endif // ENABLE(AOT)
