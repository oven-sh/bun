/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#pragma once

#if ENABLE(AOT)

#include "AOTCellFormat.h"
#include "AOTCompiledStructure.h"
#include "AOTLayoutData.h"
#include "AOTObjectVisiting.h"
#include "AOTPropertyList.h"
#include "AOTPropertyWalk.h"
#include "AOTSlotAccess.h"
#include "JSObject.h"
#include <algorithm>
#include <wtf/OptionSet.h>
#include <wtf/ScopedLambda.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

class HeapAnalyzer;
class JSArray;
class JSCellButterfly;
class JSPropertyNameEnumerator;

namespace AOT {

class Extension;
class RuntimeLayoutTable;
struct Instance;
struct State;

enum class SlotExitReason : uint8_t { Delete, Redefinition, StoreOfOtherType };

using PropertyWalk::isCompiledObject;

class AcceptedValue {
public:
    static AcceptedValue provenAtBuildTime(JSValue value) { return AcceptedValue(value); }

    JSValue value() const { return m_value; }

private:
    friend class RuntimeLayoutTable;

    explicit AcceptedValue(JSValue value)
        : m_value(value)
    {
    }

    JSValue m_value;
};

class ExtraKeyCounter {
public:
    explicit ExtraKeyCounter(uint32_t numberOfFields)
        : m_numberOfFields(numberOfFields)
    {
    }

    uint32_t count() const { return m_count; }

    void add(uint16_t entry)
    {
        ASSERT(entry >= m_numberOfFields && entry <= maxKeyOrderEntry);
        uint32_t count = m_countOfFullEntries + entry - m_numberOfFields + 1;
        if (entry == maxKeyOrderEntry)
            m_countOfFullEntries = count;
        m_count = std::max(m_count, count);
    }

    void addAll(std::span<const uint16_t> entries)
    {
        uint16_t largest = 0;
        for (uint16_t entry : entries)
            largest = std::max(largest, entry);
        if (largest < m_numberOfFields)
            return;
        if (largest < maxKeyOrderEntry) {
            add(largest);
            return;
        }
        for (uint16_t entry : entries) {
            if (entry >= m_numberOfFields)
                add(entry);
        }
    }

    void appendEntriesCountingTo(uint32_t count, auto& entries)
    {
        while (m_count < count) {
            uint16_t entry = static_cast<uint16_t>(std::min<uint64_t>(static_cast<uint64_t>(m_numberOfFields) + count - m_countOfFullEntries - 1, maxKeyOrderEntry));
            entries.append(entry);
            add(entry);
        }
    }

private:
    uint32_t m_numberOfFields;
    uint32_t m_countOfFullEntries { 0 };
    uint32_t m_count { 0 };
};

inline bool CompiledStructure::hasSpareWord() const { return m_extraPropertiesSlot.offset && !m_layout->hasExtraPropertiesSlot; }

class Object final : public JSObject {
public:
    using Base = JSObject;
    static constexpr unsigned StructureFlags = Base::StructureFlags | OverridesGetOwnPropertySlot | OverridesGetOwnPropertyNames | OverridesPut | OverridesIsExtensible | InterceptsGetOwnPropertySlotByIndexEvenWhenLengthIsNotZero | ProhibitsPropertyCaching | GetOwnPropertySlotIsImpureForPropertyAbsence;
    static constexpr DestructionMode needsDestruction = DoesNotNeedDestruction;

    template<typename CellType, SubspaceAccess>
    static CompleteSubspace* subspaceFor(VM& vm) { return &vm.cellSpace(); }

    DECLARE_INFO;
    DECLARE_VISIT_CHILDREN;
    template<typename Visitor> ALWAYS_INLINE static void visitFields(Object*, const CompiledStructure&, Visitor&);
    static size_t estimatedSize(JSCell*, VM&);
    static void analyzeHeap(JSCell*, HeapAnalyzer&);

    static CompiledStructure* createStructure(VM&, const CompiledStructure::ObjectParameters&);
    static Object* create(VM&, Structure*, const LayoutData&, size_t size, uint32_t orderWord);

    const CompiledStructure& compiledStructure() const { return *uncheckedDowncast<CompiledStructure>(structure()); }
    const LayoutData& layout() const { return compiledStructure().layout(); }
    Instance& instance() const;
    State& state() const;
    bool isInFrame() const { return static_cast<uint8_t>(cellState()) == frameCellState; }
    VM& vm() const;

    template<typename T> T& at(uint32_t offset) const { return *reinterpret_cast<T*>(reinterpret_cast<uint8_t*>(const_cast<Object*>(this)) + offset); }
    uint32_t orderWord() const { return at<uint32_t>(offsetOfOrderWord); }
    uint32_t shapeWordWithMark() const { return at<uint32_t>(offsetOfShapeWord); }
    uint64_t orderAndShapeWordsWithMark() const { return static_cast<uint64_t>(shapeWordWithMark()) << 32 | orderWord(); }
    uint32_t shapeWord() const { return shapeWordWithoutMark(shapeWordWithMark()); }
    uint32_t shape() const { return shapeOf(shapeWord()); }
    uint64_t orderAndShapeWords() const { return static_cast<uint64_t>(shapeWord()) << 32 | orderWord(); }
    bool bearsMark() const { return perCellBit() || !(shapeWordWithMark() & shapeWordIsUnmarked); }
    bool isMarkedByPrototype() const { return (inlineTypeFlags() & IsPristine) && layout().marksOtherPrototypes; }
    void setIsInBirth(bool isInBirth) { at<uint32_t>(offsetOfShapeWord) = (isInBirth || isMarkedByPrototype()) && mayBearMark() ? shapeWordWithMark() & ~shapeWordIsUnmarked : shapeWord(); }
    void setVariantOfStructure(VM& vm, Structure* structure)
    {
        JSCell::setStructure(vm, structure);
        if (isMarkedByPrototype()) [[unlikely]]
            setIsInBirth(true);
    }
    void setBearsMark(bool bearsMark)
    {
        setPerCellBit(bearsMark);
        setIsInBirth(bearsMark);
    }
    bool hasFlagsInOrderWord() const { return orderWord() & ~orderAndCountMask; }
    bool isFrozen() const { return orderWord() & orderWordIsFrozen; }
    bool isSealed() const { return orderWord() & orderWordIsSealed; }
    bool isNotExtensible() const { return orderWord() & orderWordIsNotExtensible; }
    bool hasExtraProperties() const { return orderWord() & orderWordHasExtraProperties; }
    bool hasOutOfLineKeyOrder() const { return isOrderStoredOutOfLine(orderWord()); }
    bool hasKeyOrderOfItsOwn() const { return hasOutOfLineKeyOrder() && compiledStructure().hasKeyOrderOfOneObject(); }
    void setOrderAndCount(uint32_t orderAndCount) { at<uint32_t>(offsetOfOrderWord) = (orderWord() & ~orderAndCountMask) | orderAndCount; }
    unsigned attributesOfPublicFields() const
    {
        uint32_t word = orderWord();
        if (word & orderWordIsFrozen) [[unlikely]]
            return PropertyAttribute::ReadOnly | PropertyAttribute::DontDelete;
        return static_cast<unsigned>(word & orderWordIsSealed ? PropertyAttribute::DontDelete : PropertyAttribute::None);
    }
    unsigned attributesOf(const FieldData& field) const
    {
        if (field.isPrivate())
            return static_cast<unsigned>(PropertyAttribute::None);
        unsigned attributes = field.attributes() | attributesOfPublicFields();
        return field.isAccessor() ? attributes & ~PropertyAttribute::ReadOnly : attributes;
    }

    inline const FieldData* fieldNamed(State&, PropertyName) const;
    uint16_t indexOf(const FieldData& field) const { return layout().indexOf(field); }
    void* slotOf(const FieldData&) const;
    bool isInSlot(const FieldData&) const;
    JSValue read(const FieldData&) const;
    JSValue readInline(const FieldData&) const;
    template<typename Functor> auto readInlineUnboxed(const FieldData&, const Functor&) const;
    bool tryStore(VM&, const FieldData&, JSValue);
    bool tryInitialize(VM&, const FieldData&, JSValue);
    bool store(VM&, const FieldData&, AcceptedValue);
    void clear(const FieldData&);

    Extension* extension() const;
    void setExtension(VM&, Extension*);
    void ensureStorageFor(VM&, const FieldData&);
    void ensureExtensionGranules(VM&, uint64_t granuleBits);
    void ensureExtensionGranules(VM&, uint64_t granuleBits, bool collectorMayVisit);

    JSValue materializeDeferredClosure(VM&, const FieldData&);
    void materializeDeferredClosures(VM&);

    struct LeavingProperty {
        JSValue valueOrAccessor;
        unsigned attributes { 0 };
    };
    void moveFieldToExtraProperties(VM&, const FieldData&, LeavingProperty, SlotExitReason);
    void reserveFieldOverwrittenAfterSpread(VM&, const FieldData&);
    bool tryRepeat(VM&, const FieldExit&, JSValue);
    bool tryRepeat(VM&, const FieldReturn&, JSValue);
    bool tryRepeat(VM&, const AddedExtraProperty&, JSValue);
    bool tryRepeat(VM&, const DefinedField&, JSValue);
    bool tryDefineAsOnTheLastObject(VM&, PropertyName, const PropertyDescriptor&);
    bool tryRepeatAccessorDefinition(VM&, JSGlobalObject*, const FieldData*, PropertyName, const PropertyDescriptor&);
    bool tryRepeatAccessorDefinition(VM&, JSGlobalObject*, const FieldData*, PropertyName, JSObject* getterOrNull, JSObject* setterOrNull, unsigned attributes);
    bool tryMoveFieldBackToSlot(VM&, const FieldData&);
    enum class HowFieldComesBack : bool { AsItIs, Redefined };
    bool tryMoveFieldBackToSlot(VM&, const FieldData&, LeavingProperty, HowFieldComesBack);
    void didMoveEveryFieldBackToSlot();
    void deleteField(VM&, const FieldData&);
    bool hasEveryFieldOfBirth() const;
    bool lacksFieldOfBirth() const;
    bool holdsEveryFieldHeldFilled() const;
    bool mayBearMark() const;
    JS_EXPORT_PRIVATE void tryFinishBirth();
    bool hasAccessorAmongExtraProperties() const;

    enum class Integrity : uint8_t { NotExtensible, Sealed, Frozen };
    void setIntegrity(JSGlobalObject*, Integrity);
    bool tryFreezeFields(VM&);
    bool testIntegrity(VM&, Integrity) const;
    void setPrototypeKeepingShape(VM&, JSValue prototype);
    void setPrototypeAtCreation(VM&, JSValue prototype);

    static bool putWithKnownField(JSCell*, JSGlobalObject*, PropertyName, JSValue, PutPropertySlot&, const FieldData*, bool chainLetsStoresPass = false);
    JSValue getDirectFromNativeCode(VM&, PropertyName, unsigned* attributes);
    bool putDirectFromNativeCode(VM&, PropertyName, JSValue, unsigned attributes);
    bool storeDirectFromNativeCode(VM&, PropertyName, JSValue);
    bool tryDefineAbsentProperty(VM&, const FieldData*, PropertyName, JSValue valueOrAccessor, unsigned attributes);
    struct ExtraPropertyFound {
        enum class Kind : uint8_t { Absent, MayBeRedefinedInEveryWay, Other };
        Kind kind;
        LeavingProperty property;
    };
    ExtraPropertyFound findExtraProperty(VM&, PropertyName) const;
    enum class MemoryOfAddedNames : bool { IsAsked, WasAskedInVain };
    bool tryAddAbsentExtraProperty(VM&, PropertyName, JSValue valueOrAccessor, unsigned attributes, MemoryOfAddedNames = MemoryOfAddedNames::IsAsked);
    void replaceExtraProperty(VM&, PropertyName, LeavingProperty);
    LeavingProperty findConfigurableFieldOutsideSlot(VM&, const FieldData&) const;
    void replaceFieldOutsideSlot(VM&, const FieldData&, PropertyName, LeavingProperty);
    bool tryDefineAbsentGetterInSlot(VM&, JSGlobalObject*, UniquedStringImpl* name, JSObject* getter, unsigned attributes);
    bool tryDefineAbsentGetterInSlot(VM&, JSGlobalObject*, const FieldData&, UniquedStringImpl* name, JSObject* getter, unsigned attributes);
    struct NamedAccessor {
        UniquedStringImpl* name { nullptr };
        JSObject* function { nullptr };
    };
    bool tryDefineAccessorsOfLiteral(VM&, JSGlobalObject*, std::span<const NamedAccessor>, uint32_t getters, uint32_t enumerable);
    static bool getOwnPropertySlot(JSObject*, JSGlobalObject*, PropertyName, PropertySlot&);
    static bool getOwnPropertySlotSlow(JSObject*, JSGlobalObject*, PropertyName, PropertySlot&);
    static bool getOwnPropertySlotWithoutExtraProperties(JSObject*, JSGlobalObject*, PropertyName, PropertySlot&);
    static bool getOwnPropertySlotByIndex(JSObject*, JSGlobalObject*, unsigned, PropertySlot&);
    static void getOwnPropertyNames(JSObject*, JSGlobalObject*, PropertyNameArrayBuilder&, DontEnumPropertiesMode);
    static bool put(JSCell*, JSGlobalObject*, PropertyName, JSValue, PutPropertySlot&);
    static bool putByIndex(JSCell*, JSGlobalObject*, unsigned, JSValue, bool shouldThrow);
    static bool deleteProperty(JSCell*, JSGlobalObject*, PropertyName, DeletePropertySlot&);
    static bool deletePropertyByIndex(JSCell*, JSGlobalObject*, unsigned);
    static bool defineOwnProperty(JSObject*, JSGlobalObject*, PropertyName, const PropertyDescriptor&, bool shouldThrow);
    static bool preventExtensions(JSObject*, JSGlobalObject*);
    static bool isExtensible(JSObject*, JSGlobalObject*);
    static bool setPrototype(JSObject*, JSGlobalObject*, JSValue, bool shouldThrowIfCantSet);

    JSObject* extraProperties() const { return hasExtraProperties() ? extraPropertiesSlow() : nullptr; }
    JSObject* extraPropertiesSlow() const;
    JSObject* ensureExtraProperties(VM&);
    void adoptExtraProperties(VM&, JSObject* filled);
    void setExtraProperties(VM&, JSObject*, CompiledStructure* withExtraProperties);
    // The names in order, and the value of each. Two arrays, as they come from different allocators.
    static JSObject* createExtraProperties(JSGlobalObject* realm, std::span<UniquedStringImpl* const> names, std::span<const EncodedJSValue> values);
    bool tryCreateExtraPropertiesOfNewObject(VM&, std::span<UniquedStringImpl* const> names, std::span<const EncodedJSValue> values);
    void didChangeExtraProperties(VM&);
    bool tryNameHeldStructure(VM&);
    void ensureStructureForExtraProperties(VM&);
    void finishFillingExtraProperties(VM&);
    void prepareToListKeys(VM&);
    static bool ensureStructureForExtraPropertiesIfNeeded(VM&, JSCell*);
    enum class ExtraPropertyStore : uint8_t { NotHandled, Replaced, Added };
    enum class ExtraPropertyStoreFlag : uint8_t {
        IsKnownNotToBeField = 1,
        IsDefinition = 2,
        NamesExtraPropertiesStructure = 4,
        IsKnownToBeAbsent = 8,
        IsMadeAtRunTime = 16,
        BeginsDictionary = 32,
    };
    struct ExtraPropertyStoreResult {
        ExtraPropertyStore kind { ExtraPropertyStore::NotHandled };
        PropertyOffset offset { invalidOffset };
    };
    ExtraPropertyStoreResult tryStoreExtraProperty(VM&, PropertyName, JSValue, OptionSet<ExtraPropertyStoreFlag>);
    void willAddExtraProperty(VM&, PropertyName, bool isSpelledByProgram = true);
    [[nodiscard]] bool mayAddExtraProperty(VM&, PropertyName, bool isSpelledByProgram = true);

    std::span<const uint16_t> keyOrder(State&) const;
    void forEachKeyInOrder(State& state, const Invocable<void(uint16_t)> auto& functor) const
    {
        for (uint16_t key : keyOrder(state))
            functor(key);
    }
    static size_t forEachPositionedKey(std::span<const uint16_t> entries, uint32_t numberOfFields, size_t numberOfExtraKeys, const Invocable<void(uint16_t)> auto& fieldFunctor, const Invocable<void(size_t)> auto& extraKeyFunctor)
    {
        size_t nextExtraKey = 0;
        ExtraKeyCounter positioned(numberOfFields);
        for (uint16_t entry : entries) {
            if (entry < numberOfFields) {
                fieldFunctor(entry);
                continue;
            }
            positioned.add(entry);
            for (size_t end = std::min<size_t>(positioned.count(), numberOfExtraKeys); nextExtraKey < end; ++nextExtraKey)
                extraKeyFunctor(nextExtraKey);
        }
        return nextExtraKey;
    }
    void forEachFieldInKeyOrder(State&, const Invocable<void(uint16_t)> auto&) const;
    bool isInKeyOrder(State&, const FieldData&) const;
    std::optional<uint32_t> numberOfExtraKeysByStructure() const;
    void willCreateField(State&, const FieldData&);
    void didCreateField(State&, const FieldData&, bool withStorage = true);
    bool tryRepeatCreationAtSlot(State&, uint32_t slotKey);
    void rememberCreationAtSlot(State&, StructureID before, uint32_t orderAndCountBefore, uint32_t slotKey) const;
    void setKeyOrder(VM&, State&, std::span<const uint16_t> keys);
    bool trySetNumberedKeyOrder(VM&, State&, std::span<const uint16_t> keys);
    struct PlaceOfExtraKey {
        std::optional<uint32_t> ordinal;
        std::optional<uint32_t> indexAmongNamedKeys;
        UniquedStringImpl* extraKeyInFront { nullptr };
        bool orderCountsExtraKeys { false };
    };
    PlaceOfExtraKey placeOfExtraKey(PropertyName);
    bool keyOrderCountsExtraKeys() const;
    void didRemoveExtraKey(VM&, State&, const PlaceOfExtraKey&);
    void forgetPlacesOfPositionedKeys(State&);
    void takeKeyOrderOfItsOwn(VM&, State&);
    bool tryLeaveKeyOrderOfItsOwn(VM&, State&);

    bool tryCopyFieldsOf(VM&, const Object& source);
    static Object* tryCreateCopyOfFields(VM&, const Object& source);
    bool tryDefineFields(VM&, std::span<UniquedStringImpl* const> names, std::span<const EncodedJSValue> valuesOrAccessors, std::span<const unsigned> attributes = { });

    enum class SymbolKeys : bool { Skip, Include };
    bool forEachFieldAsProperty(const ScopedLambda<bool(UniquedStringImpl&, JSValue)>&, SymbolKeys = SymbolKeys::Skip) const;
    std::optional<std::span<const FieldAsProperty>> fieldsInKeyOrder() const;
    JSValue readListedField(const FieldAsProperty&) const;
    JSValue readPropertyListEntry(const PropertyListEntry&, JSObject* extraProperties) const;
    JSCellButterfly* keysWithExtraProperties(VM&) const;
    JSArray* tryCreateKeysArrayWithExtraProperties(JSGlobalObject*) const;
    JSCellButterfly* keys(VM&, KeyListKind = KeyListKind::Strings) const;
    JSCellButterfly* enumerableKeys(VM&) const;
    JSPropertyNameEnumerator* propertyNameEnumerator(JSGlobalObject*);
    static JSPropertyNameEnumerator* enumeratorOfFinalObject(JSGlobalObject*, JSObject*);
    static bool areEnumeratedNamesFixed(JSGlobalObject*, JSObject*, const JSPropertyNameEnumerator*);
    bool keysDependOnlyOnStructureAndOrderWord() const;

    static bool structureGuaranteesAbsence(Structure*, UniquedStringImpl*);

private:
    Object(VM& vm, Structure* structure)
        : Base(vm, structure)
    {
    }

    bool store(VM&, const FieldData&, JSValue);
    void willStoreMarker(const FieldData&);
    void copyFieldsOfSameLayout(VM&, const Object& source);
    bool tryCopyWordsOfSameLayout(VM&, const Object& source);
    static Object* createCopyOfWords(VM&, const Object& source, Structure*);
    static Object* tryCreateCopyOfFieldsAndExtraProperties(VM&, const Object& source);
    std::optional<std::span<const FieldAsProperty>> fieldsInKeyOrderSlow() const;
    void removeExtraKeyFromOrder(VM&, State&, uint32_t ordinal);
    void didRemoveCountedExtraKey(State&);
    bool tryListFieldBehindNamedKey(State&, const FieldData&);
};
static_assert(sizeof(Object) == offsetOfOrderWord);

JSObject* extraPropertiesIfCreated(const Object&);

class Extension {
public:
    static Extension* create(VM&, uint64_t granuleBits);

    uint64_t granuleBits() const { return m_granuleBits; }
    bool holds(uint32_t offset) const { return m_granuleBits & granuleBitOf(offset); }
    void* slot(uint32_t offset)
    {
        ASSERT(holds(offset));
        return reinterpret_cast<uint8_t*>(granules() + std::popcount(m_granuleBits & (granuleBitOf(offset) - 1))) + offsetInGranule(offset);
    }
    void* slotOrNull(uint32_t offset) { return holds(offset) ? slot(offset) : nullptr; }
    uint64_t* granules() { return reinterpret_cast<uint64_t*>(this) + offsetOfFirstExtensionSlot / sizeof(uint64_t); }
    size_t sizeInBytes() const { return offsetOfFirstExtensionSlot + std::popcount(m_granuleBits) * extensionGranuleSize; }

    bool tryAppend(uint64_t granuleBits);
    bool tryInsert(uint64_t granuleBits);

    static constexpr ptrdiff_t offsetOfGranuleBits() { return OBJECT_OFFSETOF(Extension, m_granuleBits); }

private:
    uint64_t m_granuleBits;
};
static_assert(static_cast<uint32_t>(Extension::offsetOfGranuleBits()) == offsetOfExtensionGranuleBits && sizeof(Extension) == offsetOfFirstExtensionSlot);

ALWAYS_INLINE Object* compiledObjectOrNull(JSValue value)
{
    if (!value || !value.isCell() || !isCompiledObject(value.asCell()))
        return nullptr;
    return uncheckedDowncast<Object>(value.asCell());
}

ALWAYS_INLINE Object* compiledObjectOrNull(const JSCell* cell)
{
    if (!cell || !isCompiledObject(cell))
        return nullptr;
    return uncheckedDowncast<Object>(const_cast<JSCell*>(cell));
}

inline Extension* Object::extension() const
{
    std::optional<SlotData> slot = compiledStructure().extensionSlot();
    if (!slot)
        return nullptr;
    return reinterpret_cast<Extension*>(const_cast<uint8_t*>(extensionStorageOrNull(this, *slot)));
}

template<typename Functor>
ALWAYS_INLINE auto Object::readInlineUnboxed(const FieldData& field, const Functor& functor) const
{
    if (field.isOutOfLine()) [[unlikely]]
        return functor(read(field));
    switch (field.slot.representation()) {
    case SlotRepresentation::Cell32:
    case SlotRepresentation::OptionalCell32: {
        uint32_t word = at<uint32_t>(field.slot.offset);
        if (word <= undefinedCell32)
            return functor(JSValue::decode(word));
        if (isInFrame()) [[unlikely]]
            return functor(read(field));
        return functor(JSValue(decodeCell32(this, word)));
    }
    case SlotRepresentation::OptionalInt32:
        if (int32_t word = at<int32_t>(field.slot.offset); word >= minInlineInt32) [[likely]]
            return functor(word);
        return functor(read(field));
    case SlotRepresentation::Boolean:
        return functor(static_cast<bool>(at<uint8_t>(field.slot.offset)));
    case SlotRepresentation::Cell:
    case SlotRepresentation::JSValue:
        return functor(JSValue::decode(at<EncodedJSValue>(field.slot.offset)));
    case SlotRepresentation::Int32:
        if (int32_t word = at<int32_t>(field.slot.offset); word != absentInt32) [[likely]]
            return functor(word);
        return functor(read(field));
    case SlotRepresentation::Double:
        return functor(at<double>(field.slot.offset));
    case SlotRepresentation::Uint8:
        return functor(static_cast<int32_t>(at<uint8_t>(field.slot.offset)));
    case SlotRepresentation::Int8:
        return functor(static_cast<int32_t>(at<int8_t>(field.slot.offset)));
    case SlotRepresentation::Uint16:
        return functor(static_cast<int32_t>(at<uint16_t>(field.slot.offset)));
    case SlotRepresentation::Int16:
        return functor(static_cast<int32_t>(at<int16_t>(field.slot.offset)));
    case SlotRepresentation::Uint32:
        return functor(jsNumber(at<uint32_t>(field.slot.offset)));
    case SlotRepresentation::OptionalBoolean:
        return functor(JSValue::decode(at<uint8_t>(field.slot.offset)));
    case SlotRepresentation::Int64:
    case SlotRepresentation::Float:
    case SlotRepresentation::OptionalInt64:
    case SlotRepresentation::OptionalDouble:
    case SlotRepresentation::DeferredClosure:
        return functor(read(field));
    }
    RELEASE_ASSERT_NOT_REACHED();
}

inline constexpr auto boxValueOfSlot = [](auto value) ALWAYS_INLINE_LAMBDA -> JSValue {
    using Unboxed = decltype(value);
    if constexpr (std::same_as<Unboxed, bool>)
        return jsBoolean(value);
    else if constexpr (std::same_as<Unboxed, double>)
        return jsNumber(withoutPayload(value));
    else if constexpr (std::same_as<Unboxed, int32_t>)
        return jsNumber(value);
    else
        return value;
};

ALWAYS_INLINE JSValue Object::readInline(const FieldData& field) const
{
    return readInlineUnboxed(field, boxValueOfSlot);
}

ALWAYS_INLINE std::optional<std::span<const FieldAsProperty>> Object::fieldsInKeyOrder() const
{
    static_assert(CompiledStructure::ListedFields::noOrderWord & orderWordIntegrityBits);
    const CompiledStructure::ListedFields& listed = compiledStructure().listedFields();
    if ((orderWord() & ~orderWordIntegrityBits) == listed.orderAndCount) [[likely]]
        return std::span { listed.fields, listed.size };
    return fieldsInKeyOrderSlow();
}

ALWAYS_INLINE JSValue Object::readListedField(const FieldAsProperty& property) const
{
    JSValue value = readInline(*property.field);
    if (!value) [[unlikely]]
        return read(*property.field);
    return value;
}

void Object::forEachFieldInKeyOrder(State& state, const Invocable<void(uint16_t)> auto& functor) const
{
    uint32_t numberOfFields = layout().numberOfFields;
    for (uint16_t entry : keyOrder(state)) {
        if (entry < numberOfFields)
            functor(entry);
    }
}

template<typename Visitor>
ALWAYS_INLINE void Object::visitFields(Object* object, const CompiledStructure& structure, Visitor& visitor)
{
    const LayoutData& layout = structure.layout();
    visitReferences(object, layout, layout.hasExtension(), visitor);
    if (object->hasExtraProperties() && structure.hasSpareWord()) [[unlikely]]
        visitReferenceAt(object, *structure.extraPropertiesSlot(), visitor);
}

} } // namespace JSC::AOT

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(AOT)
