/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"

#if ENABLE(AOT)

#include "AOTArrayAllocationProfile.h"
#include "AOTAtomListTable.h"
#include "AOTCheckedSpan.h"
#include "AOTCompactTable.h"
#include "AOTConvention.h"
#include "AOTInstance.h"
#include "AOTObject.h"
#include "AOTObjectModel.h"
#include "AOTObjectVisiting.h"
#include "AOTOperationArguments.h"
#include "AOTOperationScope.h"
#include "AOTProgramIdentifiers.h"
#include "AOTProgramStatics.h"
#include "AOTProgramStrings.h"
#include "AOTRuntimeFunctions.h"
#include "AOTRuntimeTable.h"
#include "AOTSchemaRuntimeOperations.h"
#include "AOTState.h"
#include "AOTTableInImage.h"
#include "AOTUnwinding.h"
#include "AOTVector.h"
#include "ButterflyInlines.h"
#include "CommonSlowPaths.h"
#include "CompleteSubspaceInlines.h"
#include "DeferGCInlines.h"
#include "JSArrayInlines.h"
#include "JSCInlines.h"
#include "JSCellButterfly.h"
#include "JSMapInlines.h"
#include "JSSetInlines.h"
#include "FreeListInlines.h"
#include "LocalAllocatorInlines.h"
#include "ObjectConstructor.h"
#include "ObjectInitializationScope.h"
#include <bit>
#include <optional>
#include <span>

namespace JSC { namespace AOT {

struct Builder {
    JSGlobalObject* realm;
    VM& vm;
    State& state;
    std::span<const uint64_t> data;
    bool dataIsOutsideHeap { JSCellButterfly::isOutsideHeap(std::bit_cast<const Butterfly*>(data.data())) };
    uint32_t allocationOfReferences { UINT32_MAX };
    const uint32_t* references { nullptr };
    uint32_t nodeWithOwnStorage { UINT32_MAX };
    std::optional<MarkedArgumentBuffer> rootsIfNeeded { };

    bool usesWideReferences() const { return state.instance.options().useWideReferences(); }
    MarkedArgumentBuffer& roots()
    {
        if (!rootsIfNeeded)
            rootsIfNeeded.emplace();
        return *rootsIfNeeded;
    }
};

struct ArrayNode {
    bool holdsRawDoubles() const { return indexingType == ArrayWithDouble; }
    Butterfly* storage() const { return std::bit_cast<Butterfly*>(words.data()); }

    IndexingType indexingType;
    bool isStorage;
    std::span<const uint64_t> words;
};

static JSObject* buildNode(Builder&, uint32_t first);

ALWAYS_INLINE static ArrayNode arrayNodeAt(const uint64_t* node, DataNodeHeader header)
{
    return { static_cast<IndexingType>(header.operand & DataNodeHeader::indexingTypeMask), !!(header.operand & DataNodeHeader::isStorage), std::span { node + DataNodeHeader::wordsBeforeElements, header.count } };
}

static ArrayNode arrayNodeAt(std::span<const uint64_t> data, uint32_t first)
{
    RELEASE_ASSERT(first >= DataNodeHeader::firstNode);
    DataNodeHeader header = DataNodeHeader::decode(data[first]);
    RELEASE_ASSERT(header.kind() == DataNodeHeader::Kind::Array);
    return { static_cast<IndexingType>(header.operand & DataNodeHeader::indexingTypeMask), !!(header.operand & DataNodeHeader::isStorage), data.subspan(first + DataNodeHeader::wordsBeforeElements, header.count) };
}

ALWAYS_INLINE static JSArray* createArrayCell(Builder& builder, uint64_t header, Butterfly* butterfly)
{
    static_assert(sizeof(JSArray) == 2 * sizeof(uint64_t) && JSObject::butterflyOffset() == sizeof(uint64_t));
    ASSERT(header);
    auto* allocator = static_cast<LocalAllocator*>(builder.state.instance.prefix().arrayAllocator);
    auto* words = static_cast<uint64_t*>(allocator->allocate(builder.vm.heap, sizeof(JSArray), nullptr, AllocationFailureMode::Assert));
    words[0] = header;
    words[1] = std::bit_cast<uint64_t>(butterfly);
    return reinterpret_cast<JSArray*>(words);
}

static uint64_t headerOfCopyOnWriteArray(const Instance& instance, IndexingType indexingType)
{
    return *reinterpret_cast<const uint64_t*>(reinterpret_cast<const uint8_t*>(&instance) + Instance::offsetOfNewCopyOnWriteArrayHeader(indexingType));
}

ALWAYS_INLINE static JSArray* tryCreateArrayAroundStorage(Builder& builder, const ArrayNode& node)
{
    if (!node.isStorage || !builder.dataIsOutsideHeap)
        return nullptr;
    uint64_t header = headerOfCopyOnWriteArray(builder.state.instance, node.indexingType);
    return header ? createArrayCell(builder, header, node.storage()) : nullptr;
}

ALWAYS_INLINE static Butterfly* tryCreateEmptyButterfly(VM& vm, IndexingType indexingType, unsigned vectorLength)
{
    void* memory = vm.auxiliarySpace().allocate(vm, Butterfly::totalSize(0, 0, true, vectorLength * sizeof(EncodedJSValue)), nullptr, AllocationFailureMode::ReturnNull);
    if (!memory) [[unlikely]]
        return nullptr;
    Butterfly* butterfly = Butterfly::fromBase(memory, 0, 0);
    butterfly->setVectorLength(vectorLength);
    butterfly->setPublicLength(0);
    if (hasDouble(indexingType)) {
        for (unsigned index = 0; index < vectorLength; ++index)
            butterfly->contiguousDouble().data()[index] = PNaN;
    } else
        zeroSpan(unsafeMakeSpan(reinterpret_cast<uint64_t*>(butterfly->contiguous().data()), vectorLength));
    return butterfly;
}

static NEVER_INLINE JSArray* tryCreateEmptyArrayWithStructure(VM& vm, Structure* structure)
{
    if (hasAnyArrayStorage(structure->indexingType()))
        return nullptr;
    unsigned vectorLength = Butterfly::optimalContiguousVectorLength(structure, 0);
    Butterfly* butterfly = tryCreateEmptyButterfly(vm, structure->indexingType(), vectorLength);
    return butterfly ? JSArray::createWithButterfly(vm, nullptr, structure, butterfly) : nullptr;
}

static uint64_t headerOfNewArray(const Instance& instance, IndexingType indexingType)
{
    return *reinterpret_cast<const uint64_t*>(reinterpret_cast<const uint8_t*>(&instance) + Instance::offsetOfNewArrayHeader(indexingType));
}

ALWAYS_INLINE static JSArray* tryCreateEmptyArrayWithStorage(Builder& builder, IndexingType indexingType)
{
    static constexpr unsigned vectorLength = arrayLiteralVectorLength(0);
    static constexpr size_t wordsBeforeElements = sizeOfArrayWithStorage(0) / sizeof(uint64_t);
    static_assert(sizeOfArrayWithStorage(0) == sizeof(JSArray) + sizeof(IndexingHeader));
    Instance& instance = builder.state.instance;
    uint64_t header = headerOfNewArray(instance, indexingType);
    if (!header || instance.shortArrays.lacksAllocatorFor(vectorLength)) [[unlikely]]
        return nullptr;
    auto* allocator = static_cast<LocalAllocator*>(instance.shortArrays.allocators[ShortArrayWords::indexOfAllocator(vectorLength)]);
    auto* words = static_cast<uint64_t*>(allocator->allocate(builder.vm.heap, sizeOfArrayWithStorage(vectorLength), nullptr, AllocationFailureMode::ReturnNull));
    if (!words) [[unlikely]]
        return nullptr;
    words[0] = header;
    words[1] = std::bit_cast<uint64_t>(words + wordsBeforeElements);
    words[2] = static_cast<uint64_t>(vectorLength) << 32;
    uint64_t hole = hasDouble(indexingType) ? std::bit_cast<uint64_t>(PNaN) : static_cast<uint64_t>(JSValue::encode(JSValue()));
    for (unsigned index = 0; index < vectorLength; ++index)
        words[wordsBeforeElements + index] = hole;
    return reinterpret_cast<JSArray*>(words);
}

static NEVER_INLINE void findAllocatorOfEmptyArrays(Builder& builder)
{
    static constexpr unsigned vectorLength = arrayLiteralVectorLength(0);
    if (!builder.vm.heap.arrayWithStorageSpace().allocatorFor(sizeOfArrayWithStorage(vectorLength), AllocatorForMode::EnsureAllocator))
        return;
    builder.state.instance.findMissingShortArrayAllocator(vectorLength);
}

static JSArray* tryCreateEmptyArray(Builder& builder, IndexingType indexingType)
{
    uint64_t header = headerOfNewArray(builder.state.instance, indexingType);
    if (header && builder.state.instance.shortArrays.lacksAllocatorFor(arrayLiteralVectorLength(0))) [[unlikely]]
        findAllocatorOfEmptyArrays(builder);
    if (JSArray* array = tryCreateEmptyArrayWithStorage(builder, indexingType))
        return array;
    if (!header) [[unlikely]]
        return tryCreateEmptyArrayWithStructure(builder.vm, builder.realm->arrayStructureForIndexingTypeDuringAllocation(indexingType));
    Butterfly* butterfly = tryCreateEmptyButterfly(builder.vm, indexingType, Butterfly::optimalContiguousVectorLength(static_cast<size_t>(0), 0));
    return butterfly ? createArrayCell(builder, header, butterfly) : nullptr;
}

static JSValue numberOrHole(uint64_t bits)
{
    double number = std::bit_cast<double>(bits);
    if (number != number)
        return { };
    return jsNumber(number);
}

JSValue constantOfDataWord(State& state, uint64_t word)
{
    switch (DataWord::kindOf(word)) {
    case DataWord::Kind::Immediate:
        return JSValue::decode(static_cast<EncodedJSValue>(word));
    case DataWord::Kind::StringConstant:
        return state.strings->constant(*state.instance.vm, DataWord::operandOf(word));
    case DataWord::Kind::BigIntConstant:
        return state.strings->bigIntConstant(state.instance.globalObject, DataWord::operandOf(word));
    case DataWord::Kind::Node:
        break;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

ALWAYS_INLINE static uint32_t narrowStringConstant(Builder& builder, uint32_t number)
{
    Instance& instance = builder.state.instance;
    if (uint32_t word = instance.stringCell(number).get()) [[likely]]
        return word;
    return MarkedBlockCage::encode(instance.cellCageBase, builder.state.strings->constant(builder.vm, number));
}

ALWAYS_INLINE static JSValue buildValue(Builder& builder, uint64_t word)
{
    switch (DataWord::kindOf(word)) {
    case DataWord::Kind::Node:
        return buildNode(builder, DataWord::operandOf(word));
    case DataWord::Kind::StringConstant:
        if (!builder.usesWideReferences()) [[likely]]
            return MarkedBlockCage::decode(builder.state.instance.cellCageBase, narrowStringConstant(builder, DataWord::operandOf(word)));
        break;
    case DataWord::Kind::Immediate:
    case DataWord::Kind::BigIntConstant:
        break;
    }
    return constantOfDataWord(builder.state, word);
}

static JSValue buildElement(Builder& builder, const ArrayNode& node, uint32_t index)
{
    uint64_t word = node.words[index];
    JSValue element = node.holdsRawDoubles() ? numberOrHole(word) : buildValue(builder, word);
    return element ? element : jsUndefined();
}

static void appendValues(Builder& builder, std::span<const uint64_t> words)
{
    auto scope = DECLARE_THROW_SCOPE(builder.vm);
    for (uint64_t word : words) {
        JSValue value = buildValue(builder, word);
        RETURN_IF_EXCEPTION(scope, void());
        builder.roots().append(value);
    }
    if (builder.roots().hasOverflowed()) [[unlikely]]
        throwOutOfMemoryError(builder.realm, scope);
}

ALWAYS_INLINE static JSArray* tryBuildEmptyArray(Builder& builder, uint32_t first)
{
    RELEASE_ASSERT(first < builder.data.size());
    DataNodeHeader header = DataNodeHeader::decode(builder.data[first]);
    if (header.kind() != DataNodeHeader::Kind::Array || header.count || header.operand & DataNodeHeader::isStorage || first == builder.nodeWithOwnStorage)
        return nullptr;
    return tryCreateEmptyArrayWithStorage(builder, static_cast<IndexingType>(header.operand & DataNodeHeader::indexingTypeMask));
}

ALWAYS_INLINE static const uint32_t* referencesOfAllocation(Builder& builder, uint32_t allocation)
{
    if (builder.allocationOfReferences != allocation) [[unlikely]] {
        const ProgramTables& tables = builder.state.tables;
        builder.references = inlineReferenceTableOf(tables.layoutForShape(tables.allocations().shapeOf(allocation))).data();
        builder.allocationOfReferences = allocation;
    }
    return builder.references;
}

ALWAYS_INLINE static uint64_t* allocateObjectCell(Builder& builder, uint32_t allocation)
{
    StructureTable& structures = builder.state.objects->structures;
    const AllocationSiteRecord* record = builder.state.instance.objects.allocationSite(allocation);
    if (!record || !record->header) [[unlikely]]
        return reinterpret_cast<uint64_t*>(structures.allocateAsCompiledCodeDoes(builder.vm, allocation));
    uint64_t header = record->header;
    uint64_t orderAndShapeWords = record->orderAndShapeWords;
    FreeList& freeList = *reinterpret_cast<FreeList*>(static_cast<uint8_t*>(record->allocator) + LocalAllocator::offsetOfFreeList());
    auto* words = reinterpret_cast<uint64_t*>(freeList.allocateWithCellSize([&]() -> HeapCell* {
        return structures.allocateAsCompiledCodeDoes(builder.vm, allocation);
    }, freeList.cellSize()));
    words[0] = header;
    words[1] = orderAndShapeWords;
    return words;
}

ALWAYS_INLINE static JSObject* buildObjectFromBody(Builder& builder, const uint64_t* node, DataNodeHeader header)
{
    VM& vm = builder.vm;
    auto scope = DECLARE_THROW_SCOPE(vm);
    const uint32_t* counts = referencesOfAllocation(builder, header.operand);
    uint64_t* words = allocateObjectCell(builder, header.operand);
    uint32_t count = header.count;
    const uint64_t* source = node + 1;
    uint64_t* target = words + offsetOfFirstField / sizeof(uint64_t);
    for (size_t pairs = count / 2; pairs; --pairs) {
        uint64_t first = *source++;
        uint64_t second = *source++;
        *target++ = first;
        *target++ = second;
    }
    if (count % 2)
        *target = *source;
    if (counts) {
        uint8_t* fields = reinterpret_cast<uint8_t*>(words);
        auto abandon = [&] {
            zeroSpan(std::span { fields + offsetOfFirstField, count * sizeof(uint64_t) });
            return nullptr;
        };
        const uint32_t* next = counts + numberOfInlineReferenceCounts;
        for (const uint32_t* end = next + counts[0] + counts[1]; next != end; ++next) {
            uint64_t& word = *reinterpret_cast<uint64_t*>(fields + *next);
            if (DataWord::kindOf(word) == DataWord::Kind::Immediate)
                continue;
            JSValue value = buildValue(builder, word);
            EXCEPTION_ASSERT(!!scope.exception() == !value);
            if (!value) [[unlikely]]
                return abandon();
            word = JSValue::encode(value);
        }
        for (const uint32_t* end = next + counts[2]; next != end; ++next) {
            uint32_t& word = *reinterpret_cast<uint32_t*>(fields + *next);
            if (NarrowDataWord::isFinal(word))
                continue;
            if (NarrowDataWord::kindOf(word) == DataWord::Kind::StringConstant) {
                word = narrowStringConstant(builder, NarrowDataWord::operandOf(word));
                continue;
            }
            if (NarrowDataWord::kindOf(word) == DataWord::Kind::Node) {
                if (JSArray* array = tryBuildEmptyArray(builder, NarrowDataWord::operandOf(word))) {
                    word = MarkedBlockCage::encode(builder.state.instance.cellCageBase, array);
                    continue;
                }
            }
            JSValue value = buildValue(builder, NarrowDataWord::widen(word));
            EXCEPTION_ASSERT(!!scope.exception() == !value);
            if (!value) [[unlikely]]
                return abandon();
            word = MarkedBlockCage::encode(builder.state.instance.cellCageBase, value.asCell());
        }
    }
    Object* object = reinterpret_cast<Object*>(words);
    return object;
}

static JSArray* tryBuildArrayOfValues(Builder& builder, const ArrayNode& node)
{
    VM& vm = builder.vm;
    auto scope = DECLARE_THROW_SCOPE(vm);
    uint64_t header = builder.state.instance.prefix().newArrayWithContiguousHeader;
    uint32_t count = static_cast<uint32_t>(node.words.size());
    if (node.indexingType != ArrayWithContiguous || !header || !count || count >= MAX_STORAGE_VECTOR_LENGTH)
        return nullptr;
    uint32_t vectorLength = count | 1;
    void* memory = vm.auxiliarySpace().allocate(vm, Butterfly::totalSize(0, 0, true, vectorLength * sizeof(EncodedJSValue)), nullptr, AllocationFailureMode::ReturnNull);
    if (!memory) [[unlikely]]
        return nullptr;
    Butterfly* butterfly = Butterfly::fromBase(memory, 0, 0);
    butterfly->setVectorLength(vectorLength);
    butterfly->setPublicLength(count);
    auto* elements = reinterpret_cast<uint64_t*>(butterfly->contiguous().data());
    elements[vectorLength - 1] = JSValue::encode(JSValue());
    const uint64_t* words = node.words.data();
    for (uint32_t index = 0; index < count; ++index) {
        uint64_t word = words[index];
        if (DataWord::kindOf(word) != DataWord::Kind::Immediate) {
            const uint64_t* row = DataWord::kindOf(word) == DataWord::Kind::Node ? builder.data.data() + DataWord::operandOf(word) : nullptr;
            if (row && DataNodeHeader::decode(*row).kind() == DataNodeHeader::Kind::ObjectBody)
                word = JSValue::encode(buildObjectFromBody(builder, row, DataNodeHeader::decode(*row)));
            else
                word = JSValue::encode(buildValue(builder, word));
            EXCEPTION_ASSERT(!!scope.exception() == !word);
            if (!word) [[unlikely]]
                return nullptr;
        }
        elements[index] = word;
    }
    return createArrayCell(builder, header, butterfly);
}

static JSCellButterfly* tryCreateStorageOfWords(VM& vm, State& state, const ArrayNode& node)
{
    uint32_t count = static_cast<uint32_t>(node.words.size());
    if (node.indexingType != ArrayWithContiguous || count < AtomListTable::minWordsInConstantList || count > AtomListTable::maxWords)
        return nullptr;
    bool holdsWordsAlone = std::ranges::all_of(node.words, [](uint64_t word) {
        return DataWord::kindOf(word) == DataWord::Kind::StringConstant;
    });
    JSCellButterfly* storage = holdsWordsAlone ? JSCellButterfly::tryCreate(vm, CopyOnWriteArrayWithContiguous, count + AtomListTable::sizeInElements) : nullptr;
    if (!storage)
        return nullptr;
    EnsureStillAliveScope storageScope(storage);
    storage->toButterfly()->setPublicLength(count);
    storage->toButterfly()->setVectorLength(count);
    for (uint32_t index = 0; index < count; ++index)
        storage->setIndex(vm, index, constantOfDataWord(state, node.words[index]));
    fillAtomListTable(storage, count);
    return storage;
}

static NEVER_INLINE JSArray* buildArrayAsRealmDoes(Builder& builder, const ArrayNode& node)
{
    VM& vm = builder.vm;
    auto scope = DECLARE_THROW_SCOPE(vm);
    uint32_t count = static_cast<uint32_t>(node.words.size());
    size_t firstRoot = builder.roots().size();
    bool wordsAreInt32s = node.isStorage && node.indexingType == ArrayWithInt32;
    if (!node.holdsRawDoubles() && !wordsAreInt32s) {
        appendValues(builder, node.words);
        RETURN_IF_EXCEPTION(scope, nullptr);
    }

    ObjectInitializationScope initializationScope(vm);
    JSArray* array = JSArray::tryCreateUninitializedRestricted(initializationScope, nullptr, builder.realm->arrayStructureForIndexingTypeDuringAllocation(node.indexingType), count);
    if (!array) {
        throwOutOfMemoryError(builder.realm, scope);
        return nullptr;
    }
    IndexingType createdType = array->indexingType();
    if (hasDouble(createdType)) {
        ASSERT(node.holdsRawDoubles());
        memcpySpan(unsafeMakeSpan(array->butterfly()->contiguousDouble().data(), count), spanReinterpretCast<const double>(node.words));
        return array;
    }
    if (wordsAreInt32s && hasInt32(createdType)) {
        memcpySpan(unsafeMakeSpan(reinterpret_cast<uint64_t*>(array->butterfly()->contiguousInt32().data()), count), node.words);
        return array;
    }
    uint32_t numberOfHoles = 0;
    for (uint32_t index = 0; index < count; ++index) {
        JSValue element = node.holdsRawDoubles() ? numberOrHole(node.words[index]) : wordsAreInt32s ? JSValue::decode(node.words[index]) : builder.roots().at(firstRoot + index);
        numberOfHoles += !element;
        array->initializeIndex(initializationScope, index, element, createdType);
    }
    if (hasAnyArrayStorage(createdType))
        array->butterfly()->arrayStorage()->m_numValuesInVector -= numberOfHoles;
    builder.roots().shrink(firstRoot);
    return array;
}

struct OtherMembersNode {
    std::span<const uint64_t> values;
    std::span<const uint32_t> identifierNumbers;
};

static OtherMembersNode membersOfNodeAt(std::span<const uint64_t> data, uint32_t first, DataNodeHeader::Kind kind)
{
    DataNodeHeader header = DataNodeHeader::decode(data[first]);
    RELEASE_ASSERT(header.kind() == kind);
    std::span<const uint64_t> words = data.subspan(first + 1, DataNodeHeader::numberOfWords(header.kind(), header.count) - 1);
    return { words.first(header.count), spanReinterpretCast<const uint32_t>(words.subspan(header.count)).first(header.count) };
}

static void defineOtherMembers(Builder& builder, Object& object, std::span<const uint32_t> identifierNumbers, size_t firstRoot)
{
    VM& vm = builder.vm;
    auto scope = DECLARE_THROW_SCOPE(vm);
    Instance* instance = &builder.state.instance;
    Vector<UniquedStringImpl*, 16> names(identifierNumbers.size(), [&](size_t index) {
        return identifierAt(instance, identifierNumbers[index]).impl();
    });
    Vector<EncodedJSValue, 16, CrashOnOverflow, 16, ValuesMalloc> values(identifierNumbers.size(), [&](size_t index) {
        return JSValue::encode(builder.roots().at(firstRoot + index));
    });
    bool someNameHasField = std::ranges::any_of(names, [&](UniquedStringImpl* name) {
        return object.fieldNamed(builder.state, name);
    });
    if (!someNameHasField && object.tryCreateExtraPropertiesOfNewObject(vm, names.span(), values.span()))
        return;
    for (size_t i = 0; i < names.size(); ++i) {
        PutPropertySlot slot(&object, true);
        defineDataProperty(instance, &object, names[i], JSValue::decode(values[i]), slot);
        RETURN_IF_EXCEPTION(scope, void());
    }
}

static NEVER_INLINE JSObject* buildObject(Builder& builder, uint32_t first)
{
    VM& vm = builder.vm;
    auto scope = DECLARE_THROW_SCOPE(vm);
    DataNodeHeader header = DataNodeHeader::decode(builder.data[first]);
    uint32_t count = header.count;
    std::span<const uint64_t> words = builder.data.subspan(first + 1, DataNodeHeader::numberOfWords(header.kind(), count) - 1);
    std::span<const uint16_t> fieldIndices = spanReinterpretCast<const uint16_t>(words.subspan(count)).first(count);
    OtherMembersNode otherMembers;
    if (header.kind() == DataNodeHeader::Kind::ObjectWithOtherMembers) {
        RELEASE_ASSERT(DataWord::kindOf(words.back()) == DataWord::Kind::Node);
        otherMembers = membersOfNodeAt(builder.data, DataWord::operandOf(words.back()), DataNodeHeader::Kind::OtherMembers);
    }

    size_t firstRoot = builder.roots().size();
    appendValues(builder, words.first(count));
    RETURN_IF_EXCEPTION(scope, nullptr);
    appendValues(builder, otherMembers.values);
    RETURN_IF_EXCEPTION(scope, nullptr);

    ObjectModel& objects = *builder.state.objects;
    RELEASE_ASSERT(objects.layouts.hasLayoutForShape(objects.layouts.allocation(header.operand).shape));
    Object* object = uncheckedDowncast<Object>(objects.structures.allocate(vm, header.operand));
    std::span<const FieldData> fields = object->layout().fields();
    for (uint32_t index = 0; index < count; ++index) {
        bool isStored = object->store(vm, checkedAt(fields, fieldIndices[index]), AcceptedValue::provenAtBuildTime(builder.roots().at(firstRoot + index)));
        RELEASE_ASSERT(isStored);
    }
    if (!otherMembers.values.empty()) {
        defineOtherMembers(builder, *object, otherMembers.identifierNumbers, firstRoot + count);
        RETURN_IF_EXCEPTION(scope, nullptr);
    }
    builder.roots().shrink(firstRoot);
    return object;
}

static NEVER_INLINE JSObject* buildOrdinaryObject(Builder& builder, uint32_t first)
{
    VM& vm = builder.vm;
    auto scope = DECLARE_THROW_SCOPE(vm);
    OtherMembersNode members = membersOfNodeAt(builder.data, first, DataNodeHeader::Kind::OrdinaryObject);
    int count = static_cast<int>(members.values.size());
    if (!count)
        return constructEmptyObject(vm, builder.realm->objectStructureForObjectConstructor());

    ProgramIdentifiers& identifiers = identifiersOf(builder.state.instance);
    Vector<UniquedStringImpl*, 16> names(count, [&](size_t index) {
        return identifiers.uid(members.identifierNumbers[index]);
    });
    Structure* structure = Structure::createForOneObject(vm, builder.realm->objectStructureForObjectConstructor(), names.span());

    int inlineCapacity = structure->inlineCapacity();
    Butterfly* butterfly = structure->outOfLineCapacity() ? Butterfly::create(vm, nullptr, 0, structure->outOfLineCapacity(), false, IndexingHeader(), 0) : nullptr;
    for (int index = inlineCapacity; index < count; ++index) {
        JSValue value = buildValue(builder, members.values[index]);
        RETURN_IF_EXCEPTION(scope, nullptr);
        butterfly->propertyStorage()[offsetInOutOfLineStorage(offsetForPropertyNumber(index, inlineCapacity))].setWithoutWriteBarrier(value);
    }
    std::array<JSValue, JSFinalObject::maxInlineCapacity> inlineValues;
    int inlineCount = std::min(count, inlineCapacity);
    for (int index = 0; index < inlineCount; ++index) {
        inlineValues[index] = buildValue(builder, members.values[index]);
        RETURN_IF_EXCEPTION(scope, nullptr);
    }
    JSFinalObject* object = JSFinalObject::createWithButterfly(vm, structure, butterfly);
    for (int index = 0; index < inlineCount; ++index)
        object->putDirectOffset(vm, offsetForPropertyNumber(index, inlineCapacity), inlineValues[index]);
    return object;
}

static NEVER_INLINE JSObject* buildNodeSlow(Builder& builder, uint32_t first)
{
    VM& vm = builder.vm;
    auto scope = DECLARE_THROW_SCOPE(vm);
    const uint64_t* node = builder.data.data() + first;
    DataNodeHeader header = DataNodeHeader::decode(*node);
    if (!vm.isSafeToRecurse()) [[unlikely]] {
        throwStackOverflowError(builder.realm, scope);
        return nullptr;
    }
    switch (header.kind()) {
    case DataNodeHeader::Kind::Array: {
        ArrayNode array = arrayNodeAt(node, header);
        if (uint64_t headerOfCell = first == builder.nodeWithOwnStorage ? 0 : headerOfCopyOnWriteArray(builder.state.instance, array.indexingType)) {
            if (JSCellButterfly* storage = tryCreateStorageOfWords(vm, builder.state, array))
                return createArrayCell(builder, headerOfCell, storage->toButterfly());
        }
        JSArray* created = tryBuildArrayOfValues(builder, array);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (created)
            return created;
        RELEASE_AND_RETURN(scope, buildArrayAsRealmDoes(builder, array));
    }
    case DataNodeHeader::Kind::Object:
    case DataNodeHeader::Kind::ObjectWithOtherMembers:
        RELEASE_AND_RETURN(scope, buildObject(builder, first));
    case DataNodeHeader::Kind::ObjectBody:
        RELEASE_AND_RETURN(scope, buildObjectFromBody(builder, node, header));
    case DataNodeHeader::Kind::OrdinaryObject:
        RELEASE_AND_RETURN(scope, buildOrdinaryObject(builder, first));
    case DataNodeHeader::Kind::OtherMembers:
        break;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

static JSObject* buildNode(Builder& builder, uint32_t first)
{
    RELEASE_ASSERT(first < builder.data.size());
    const uint64_t* node = builder.data.data() + first;
    DataNodeHeader header = DataNodeHeader::decode(*node);
    if (header.kind() == DataNodeHeader::Kind::Array && first != builder.nodeWithOwnStorage) {
        ArrayNode array = arrayNodeAt(node, header);
        if (JSArray* created = tryCreateArrayAroundStorage(builder, array))
            return created;
        if (!header.count) {
            if (JSArray* created = tryCreateEmptyArray(builder, array.indexingType))
                return created;
        }
    }
    return buildNodeSlow(builder, first);
}

ALWAYS_INLINE static JSObject* buildRoot(Builder& builder, uint32_t first)
{
    RELEASE_ASSERT(first < builder.data.size());
    const uint64_t* node = builder.data.data() + first;
    DataNodeHeader header = DataNodeHeader::decode(*node);
    return header.kind() == DataNodeHeader::Kind::ObjectBody ? buildObjectFromBody(builder, node, header) : buildNode(builder, first);
}

static JSCellButterfly* tryCreateSharedStorage(JSGlobalObject* realm, State& state, const ArrayNode& node)
{
    VM& vm = realm->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (JSCellButterfly* storage = tryCreateStorageOfWords(vm, state, node))
        return storage;
    uint32_t count = static_cast<uint32_t>(node.words.size());
    JSCellButterfly* storage = JSCellButterfly::tryCreate(vm, node.indexingType | CopyOnWrite, count);
    if (!storage) {
        throwOutOfMemoryError(realm, scope);
        return nullptr;
    }
    for (uint32_t index = 0; index < count; ++index) {
        uint64_t word = node.words[index];
        storage->setIndex(vm, index, node.holdsRawDoubles() ? jsDoubleNumber(std::bit_cast<double>(word)) : constantOfDataWord(state, word));
    }
    return storage;
}

JSObject* tryBuildData(JSGlobalObject* realm, State& state, const DataRequest& request)
{
    VM& vm = realm->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (request.sharedStorageOffset == DataRequest::noSharedStorage || request.sharedStorageOffset == DataRequest::rootHasOwnStorage) {
        DeferGC deferGC(vm);
        Builder builder { realm, vm, state, state.tables.data() };
        if (request.sharedStorageOffset == DataRequest::rootHasOwnStorage)
            builder.nodeWithOwnStorage = request.root;
        JSObject* root = buildRoot(builder, request.root);
        vm.mutatorFence();
        RELEASE_AND_RETURN(scope, root);
    }

    if (DataNodeHeader::decode(state.tables.data()[request.root]).kind() != DataNodeHeader::Kind::Array) {
        if (JSObject* shared = state.statics->at<JSObject*>(request.sharedStorageOffset))
            return shared;
        DeferGC deferGC(vm);
        Builder builder { realm, vm, state, state.tables.data() };
        JSObject* shared = buildNode(builder, request.root);
        RETURN_IF_EXCEPTION(scope, nullptr);
        vm.mutatorFence();
        state.statics->setCell(request.sharedStorageOffset, shared);
        return shared;
    }

    JSCellButterfly* shared = state.statics->at<JSCellButterfly*>(request.sharedStorageOffset);
    if (!shared) {
        shared = tryCreateSharedStorage(realm, state, arrayNodeAt(state.tables.data(), request.root));
        RETURN_IF_EXCEPTION(scope, nullptr);
        vm.mutatorFence();
        state.statics->setCell(request.sharedStorageOffset, shared);
    }
    return CommonSlowPaths::allocateNewArrayBuffer(vm, realm->arrayStructureForIndexingTypeDuringAllocation(shared->indexingMode()), shared);
}

ALWAYS_INLINE static CompactTable::Width widthOfColumnForData(const Builder& builder, JSValue first)
{
    return builder.usesWideReferences() || first.isNumber() ? CompactTable::Width::Wide : CompactTable::Width::Narrow;
}

template<typename Collection>
static void createTableWithRoomForData(Builder& builder, Collection* collection, size_t numberOfEntries, CompactTable::Width keyWidth, CompactTable::Width valueWidth)
{
    auto scope = DECLARE_THROW_SCOPE(builder.vm);
    CompactTable* table = CompactTable::tryCreate(builder.realm, keyWidth, valueWidth, static_cast<uint32_t>(std::min<size_t>(numberOfEntries, CompactTable::maxCapacity)));
    RETURN_IF_EXCEPTION(scope, void());
    collection->m_storage.set(builder.vm, collection, table);
}

JSSet* tryBuildSet(JSGlobalObject* realm, State& state, const CollectionDataRequest& request)
{
    VM& vm = realm->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (request.tableInImage)
        return CompactTable::createSetInImage(realm, state, *state.tables.at<TableInImage>(request.tableInImage));

    DeferGC deferGC(vm);
    Builder builder { realm, vm, state, state.tables.data() };
    ArrayNode keys = arrayNodeAt(builder.data, request.elements);
    JSSet* set = JSSet::create(vm, realm->setStructure());
    for (uint32_t index = 0; index < keys.words.size(); ++index) {
        JSValue key = buildElement(builder, keys, index);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (!set->storage()) {
            createTableWithRoomForData(builder, set, keys.words.size(), widthOfColumnForData(builder, key), CompactTable::Width::None);
            RETURN_IF_EXCEPTION(scope, nullptr);
        }
        set->add(realm, key);
        RETURN_IF_EXCEPTION(scope, nullptr);
    }
    return set;
}

JSMap* tryBuildMap(JSGlobalObject* realm, State& state, const CollectionDataRequest& request)
{
    VM& vm = realm->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (request.tableInImage)
        return CompactTable::createMapInImage(realm, state, *state.tables.at<TableInImage>(request.tableInImage));

    DeferGC deferGC(vm);
    Builder builder { realm, vm, state, state.tables.data() };
    ArrayNode entries = arrayNodeAt(builder.data, request.elements);
    RELEASE_ASSERT(!entries.holdsRawDoubles());
    JSMap* map = JSMap::create(vm, realm->mapStructure());
    for (uint64_t word : entries.words) {
        RELEASE_ASSERT(DataWord::kindOf(word) == DataWord::Kind::Node);
        ArrayNode entry = arrayNodeAt(builder.data, DataWord::operandOf(word));
        RELEASE_ASSERT(entry.words.size() == 2);
        JSValue key = buildElement(builder, entry, 0);
        RETURN_IF_EXCEPTION(scope, nullptr);
        JSValue value = buildElement(builder, entry, 1);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (!map->storage()) {
            createTableWithRoomForData(builder, map, entries.words.size(), widthOfColumnForData(builder, key), widthOfColumnForData(builder, value));
            RETURN_IF_EXCEPTION(scope, nullptr);
        }
        map->set(realm, key, value);
        RETURN_IF_EXCEPTION(scope, nullptr);
    }
    return map;
}

JSC_DEFINE_JIT_OPERATION(operationAOTNewFromData, JSCell*, (Instance* instance, uint32_t request))
{
    AOT_OPERATION_BEGIN(instance, Entry::operationAOTNewFromData);
    OPERATION_RETURN(scope, tryBuildData(globalObject, *instance->state, requestAt<DataRequest>(instance, request)));
}

JSC_DEFINE_JIT_OPERATION(operationAOTNewSetFromData, JSCell*, (Instance* instance, uint32_t request))
{
    AOT_OPERATION_BEGIN(instance, Entry::operationAOTNewSetFromData);
    OPERATION_RETURN(scope, tryBuildSet(globalObject, *instance->state, requestAt<CollectionDataRequest>(instance, request)));
}

JSC_DEFINE_JIT_OPERATION(operationAOTNewMapFromData, JSCell*, (Instance* instance, uint32_t request))
{
    AOT_OPERATION_BEGIN(instance, Entry::operationAOTNewMapFromData);
    OPERATION_RETURN(scope, tryBuildMap(globalObject, *instance->state, requestAt<CollectionDataRequest>(instance, request)));
}

} } // namespace JSC::AOT

#endif // ENABLE(AOT)
