/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTCompactTable.h"

#if ENABLE(AOT)

#include "AOTCellFormat.h"
#include "AOTGrowingText.h"
#include "AOTImage.h"
#include "AOTInliningAcrossFiles.h"
#include "AOTInstance.h"
#include "AOTLimits.h"
#include "AOTOperationData.h"
#include "AOTOperationScope.h"
#include "AOTProgramStrings.h"
#include "AOTRuntimeFunctions.h"
#include "AOTRuntimeTable.h"
#include "AOTSchemaRuntimeOperations.h"
#include "AOTState.h"
#include "AOTTableInImage.h"
#include "AOTVector.h"
#include "DeferGCInlines.h"
#include "DeferTermination.h"
#include "HashMapHelper.h"
#include "JSBigInt.h"
#include "JSCInlines.h"
#include "JSMapInlines.h"
#include "JSSetInlines.h"
#include "JSWeakMapInlines.h"
#include "JSWeakSet.h"
#include "TopExceptionScope.h"
#include "WeakMapImplInlines.h"
#include <algorithm>
#include <array>
#include <charconv>
#include <wtf/MathExtras.h>
#include <wtf/PageBlock.h>
#include <wtf/text/StringHasherInlines.h>
#if OS(LINUX)
#include <errno.h>
#include <sys/mman.h>
#endif

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC { namespace AOT {

const ClassInfo CompactTable::s_info = { "CompactTable"_s, nullptr, nullptr, nullptr, CREATE_METHOD_TABLE(CompactTable) };

static_assert(CompactTable::offsetOfAliveCount() == CompactTable::offsetOfUsed() + 4 && CompactTable::offsetOfIndexBits() == CompactTable::offsetOfCapacity() + 4);
static_assert(CompactTable::offsetOfKeysShift() == CompactTable::offsetOfCapacity() + 5 && CompactTable::offsetOfValueWidth() == CompactTable::offsetOfCapacity() + 6 && CompactTable::offsetOfStatus() == CompactTable::offsetOfCapacity() + 7);
static_assert(OBJECT_OFFSETOF(JSOrderedHashTable<MapTraits>, m_storage) == OBJECT_OFFSETOF(JSOrderedHashTable<SetTraits>, m_storage));

static constexpr std::array growthPlanValueWidths { CompactTable::Width::None, CompactTable::Width::Narrow, CompactTable::Width::Wide };

static WriteBarrier<JSCell>& storageOf(JSObject* owner)
{
    return static_cast<JSOrderedHashTable<MapTraits>*>(owner)->m_storage;
}

Structure* CompactTable::createStructure(VM& vm)
{
    return Structure::create(vm, nullptr, jsNull(), TypeInfo(CellType, StructureFlags), info());
}

Structure* CompactTable::structureOf(VM& vm)
{
    return vm.aotState().runtimeTable->compactTableStructure();
}

CompactTable* CompactTable::tableOf(JSObject* owner)
{
    JSCell* storage = storageOf(owner).get();
    RELEASE_ASSERT(!storage || static_cast<JSOrderedHashTable<MapTraits>*>(owner)->hasCompactStorage());
    return uncheckedDowncast<CompactTable>(storage);
}

uint32_t& CompactTable::deletedPrefixOf(JSObject* owner)
{
    return static_cast<JSOrderedHashTable<MapTraits>*>(owner)->m_deletedPrefix;
}

void CompactTable::setStorage(VM& vm, JSObject* owner, JSCell* storage)
{
    storageOf(owner).set(vm, owner, storage);
    deletedPrefixOf(owner) = 0;
}

unsigned CompactTable::indexBitsFor(uint32_t capacity)
{
    static_assert((static_cast<uint64_t>(1) << 28) * 3 >= static_cast<uint64_t>(maxCapacity) * 4 && keysShiftFor(28, maxCapacity) <= 30);
    if (capacity <= maxCapacityWithTags)
        return 0;
    unsigned bits = 4;
    while ((static_cast<uint64_t>(1) << bits) * 3 < static_cast<uint64_t>(capacity) * 4)
        ++bits;
    return bits;
}

uint32_t CompactTable::capacityFor(uint32_t minCapacity, Width key, Width value)
{
    constexpr uint32_t greatestKept = 64;
    if (minCapacity > greatestKept)
        return findCapacityFor(minCapacity, key, value);
    static const auto kept = [] {
        std::array<uint8_t, 6 * (greatestKept / 2 + 1)> result { };
        size_t place = 0;
        for (Width keyWidth : { Width::Narrow, Width::Wide }) {
            for (Width valueWidth : growthPlanValueWidths) {
                for (uint32_t entries = 0; entries <= greatestKept; entries += 2) {
                    uint32_t capacity = findCapacityFor(entries, keyWidth, valueWidth);
                    RELEASE_ASSERT(capacity <= std::numeric_limits<uint8_t>::max());
                    result[place++] = static_cast<uint8_t>(capacity);
                }
            }
        }
        return result;
    }();
    size_t widths = (key == Width::Wide ? 3 : 0) + static_cast<size_t>(value) / static_cast<size_t>(Width::Narrow);
    return kept[widths * (greatestKept / 2 + 1) + (minCapacity + 1) / 2];
}

uint32_t CompactTable::findCapacityFor(uint32_t minCapacity, Width key, Width value)
{
    uint32_t capacity = roundUpToMultipleOf<2>(std::max<uint32_t>(minCapacity, 2));
    size_t size = MarkedSpace::optimalSizeFor(allocationSize(capacity, key, value));
    while (capacity < maxCapacity && allocationSize(capacity + 2, key, value) <= size)
        capacity += 2;
    return capacity;
}

uint32_t CompactTable::capacityAfterGrowth(uint32_t alive, uint32_t used)
{
    uint64_t deleted = used - alive;
    uint64_t count = alive;
    return std::min<uint64_t>(deleted >= used / 2 ? count + 1 : count < 64 ? count + count / 2 + 1 : count * 2, maxCapacity);
}

static constexpr unsigned firstGrowthPlanFor(CompactTable::Width value)
{
    return static_cast<unsigned>(value) / static_cast<unsigned>(CompactTable::Width::Narrow) * CompactTable::growthPlansPerValueWidth;
}

auto CompactTable::makeGrowthPlans() -> GrowthPlans
{
    static_assert(growthPlanValueWidths.size() * growthPlansPerValueWidth == growthPlansPerKeyWidth);
    GrowthPlans result { };
    for (Width key : { Width::Narrow, Width::Wide }) {
        for (Width width : growthPlanValueWidths) {
            for (uint32_t column = 0; column < growthPlansPerValueWidth; ++column) {
                uint32_t capacity = capacityFor(capacityAfterGrowth(column * 2, column * 2), key, width);
                uint64_t indexBits = indexBitsFor(capacity);
                uint64_t keysShiftAndFlags = keysShiftFor(indexBits, capacity) | (key == Width::Wide ? keysAreWide : 0);
                uint64_t sizeStep = MarkedSpace::sizeClassToIndex(allocationSize(capacity, key, width));
                RELEASE_ASSERT(capacity <= maxCapacityWithShortSlots && sizeStep < 1u << (64 - sizeStepShiftOfGrowthPlan) && allocationSize(capacity, key, width) <= MarkedSpace::largeCutoff);
                unsigned firstOfKeyWidth = key == Width::Wide ? growthPlansPerKeyWidth : 0;
                result[firstOfKeyWidth + firstGrowthPlanFor(width) + column] = capacity | indexBits << 32 | keysShiftAndFlags << 40 | static_cast<uint64_t>(width) << 48 | sizeStep << sizeStepShiftOfGrowthPlan;
            }
        }
    }
    return result;
}

const uint64_t* CompactTable::growthPlans()
{
    static const GrowthPlans plans = makeGrowthPlans();
    return plans.data();
}

size_t CompactTable::offsetOfKeys(uint32_t capacity)
{
    return offsetOfIndex() + (static_cast<size_t>(2) << keysShiftFor(indexBitsFor(capacity), capacity));
}

size_t CompactTable::allocationSize(uint32_t capacity, Width key, Width value)
{
    return offsetOfKeys(capacity) + static_cast<size_t>(capacity) * (static_cast<size_t>(key) + static_cast<size_t>(value));
}

CompactTable* CompactTable::tryCreate(JSGlobalObject* globalObject, Width key, Width value, uint32_t minCapacity)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    RELEASE_ASSERT(key == Width::Narrow || key == Width::Wide);
    if (minCapacity > maxCapacity) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }
    uint32_t capacity = capacityFor(minCapacity, key, value);
    size_t size = MarkedSpace::optimalSizeFor(allocationSize(capacity, key, value));
    void* cell = tryAllocateCell<CompactTable>(vm, size);
    if (!cell) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }

    CompactTable* table = new (NotNull, cell) CompactTable(vm, structureOf(vm));
    table->m_capacity = capacity;
    table->m_indexBits = markedIndexBits(indexBitsFor(capacity));
    table->m_keysShiftAndFlags = keysShiftFor(table->indexBits(), capacity) | (key == Width::Wide ? keysAreWide : 0);
    table->m_valueWidth = value;
    size_t keys = table->offsetOfKeys();
    if (table->slotKind() == SlotKind::Tag)
        *table->at<uint64_t>(offsetOfIndex()) = 0;
    else
        zeroSpan(std::span { table->at<uint8_t>(offsetOfIndex()), keys - offsetOfIndex() });
    zeroSpan(std::span { table->at<uint8_t>(keys), size - keys });
    table->finishCreation(vm);
    return table;
}

void CompactTable::ensureInitialTableAllocators(VM& vm)
{
    for (Width key : { Width::Narrow, Width::Wide }) {
        for (Width value : growthPlanValueWidths)
            for (uint32_t capacity : { initialCapacity, maxCapacityWithTags })
                vm.heap.compactTableSpace().allocatorFor(initialSize(key, value, capacity), AllocatorForMode::EnsureAllocator);
    }
}

bool CompactTable::canHold(VM& vm, Width width, JSValue value)
{
    if (width != Width::Narrow || !value || value.isUndefinedOrNull() || value.isBoolean())
        return true;
    return value.isCell() && vm.heap.cage().contains(value.asCell()) && !(std::bit_cast<uintptr_t>(value.asCell()) & (MarkedBlock::atomSize - 1));
}

CompactTable* CompactTable::tryCreateForFirstEntry(JSGlobalObject* globalObject, JSObject* owner, bool hasValues, JSValue key, JSValue value)
{
    uint32_t capacity = std::max(initialCapacity, std::exchange(deletedPrefixOf(owner), 0));
    if (capacity > initialCapacity && capacity < maxCapacityWithTags)
        capacity = maxCapacityWithTags;
    VM& vm = globalObject->vm();
    bool useWideReferences = vm.aotState().image->header().options.useWideReferences();
    auto widthOf = [&](JSValue held) {
        return useWideReferences ? Width::Wide : widthFor(vm, held);
    };
    return tryCreate(globalObject, widthOf(normalizeMapKey(key)), hasValues ? widthOf(value) : Width::None, capacity);
}

CompactTable::Width CompactTable::widthFor(VM& vm, JSValue value)
{
    return canHold(vm, Width::Narrow, value) ? Width::Narrow : Width::Wide;
}

JSValue CompactTable::keyAt(uint32_t entry) const
{
    RELEASE_ASSERT(entry < used());
    if (isInImage())
        return stateOfTableInImage().strings->constant(vm(), tableInImage().stringConstants()[entry]);
    return uncheckedKeyAt(entry);
}

uint32_t CompactTable::encodeNarrow(JSValue value) const
{
    return value && value.isCell() ? MarkedBlockCage::encode(cageBaseOf(this), value.asCell()) : static_cast<uint32_t>(JSValue::encode(value));
}

void CompactTable::setKey(uint32_t entry, JSValue key)
{
    if (keyWidth() == Width::Wide)
        at<EncodedJSValue>(offsetOfKeys())[entry] = JSValue::encode(key);
    else
        at<uint32_t>(offsetOfKeys())[entry] = encodeNarrow(key);
}

void CompactTable::setValue(uint32_t entry, JSValue value)
{
    setValueInline(entry, value);
}

void CompactTable::setValueInline(uint32_t entry, JSValue value)
{
    switch (m_valueWidth) {
    case Width::None:
        return;
    case Width::Wide:
        at<EncodedJSValue>(offsetOfValues())[entry] = JSValue::encode(value);
        return;
    case Width::Narrow:
        at<uint32_t>(offsetOfValues())[entry] = encodeNarrow(value);
        return;
    }
}

unsigned CompactTable::hashOfStoredKey(JSValue key)
{
    if (key.isString())
        return asString(key)->tryGetValueImpl()->hash();
    if (key.isHeapBigInt())
        return jsMapHash(key.asHeapBigInt()) & hashMask;
    return hashOfKeyBits(JSValue::encode(key));
}

uint32_t CompactTable::nextSlotWithTag(const uint8_t* tags, unsigned indexBits, uint8_t tag, uint32_t homeSlot, uint32_t previous)
{
    uint32_t mask = (1u << indexBits) - 1;
    uint32_t first = (previous == noSlot ? homeSlot : previous) & ~(slotsPerGroup - 1);
    unsigned skipped = previous == noSlot ? 0 : (previous & (slotsPerGroup - 1)) + 1;
    while (true) {
        uint64_t eightTags = WTF::unalignedLoad<uint64_t>(tags + first);
        uint64_t flags = slotsWithTagAmong(eightTags, tag);
        flags = skipped == slotsPerGroup ? 0 : flags >> (skipped * 8) << (skipped * 8);
        for (; flags; flags &= flags - 1) {
            uint32_t slot = first + WTF::ctz(flags) / 8;
            if (slot != homeSlot)
                return slot;
        }
        if (freeSlotsAmong(eightTags))
            return noSlot;
        first = (first + slotsPerGroup) & mask;
        skipped = 0;
    }
}

uint32_t CompactTable::findFreeSlotBehindHome(const uint8_t* tags, unsigned indexBits, uint32_t homeSlot)
{
    uint32_t mask = (1u << indexBits) - 1;
    for (uint32_t first = homeSlot & ~(slotsPerGroup - 1);; first = (first + slotsPerGroup) & mask) {
        if (uint64_t free = freeSlotsAmong(WTF::unalignedLoad<uint64_t>(tags + first)))
            return first + WTF::ctz(free) / 8;
    }
}

void CompactTable::insertIntoIndex(SlotKind kind, uint8_t* index, unsigned indexBits, uint32_t entry, unsigned hash)
{
    withSlotKind(kind, [&](auto constantKind) ALWAYS_INLINE_LAMBDA {
        insertIntoIndex<constantKind()>(index, indexBits, entry, hash);
    });
}

void CompactTable::addToIndex(uint32_t entry, unsigned hash)
{
    if (slotKind() == SlotKind::Tag)
        insertIntoIndex<SlotKind::Tag>(at<uint8_t>(offsetOfIndex()), 0, entry, hash);
    else
        insertIntoIndex(slotKind(), at<uint8_t>(offsetOfIndex()), indexBits(), entry, hash);
}

void CompactTable::removeFromIndex(uint32_t entry, unsigned hash)
{
    SlotKind kind = slotKind();
    if (kind == SlotKind::Tag)
        return;
    uint8_t* tags = at<uint8_t>(offsetOfIndex());
    unsigned indexBits = this->indexBits();
    uint32_t homeSlot = probeStartFor(indexBits, hash);
    uint8_t tag = tagOfSlot(hash);
    auto isSlotOfEntry = [&](uint32_t slot) { return hasTag(tags[slot], tag) && entryAt(kind, tags, indexBits, slot) == entry; };
    uint32_t slot = homeSlot;
    if (!isSlotOfEntry(slot)) {
        do {
            slot = nextSlotWithTag(tags, indexBits, tag, homeSlot, slot == homeSlot ? noSlot : slot);
            RELEASE_ASSERT(slot != noSlot);
        } while (!isSlotOfEntry(slot));
    }
    if (canFreeSlot(tags, slot))
        tags[slot] = 0;
}

uint32_t CompactTable::numberOfTakenSlots() const
{
    RELEASE_ASSERT(!isInImage() && slotKind() != SlotKind::Tag);
    return static_cast<uint32_t>(std::ranges::count_if(std::span { at<uint8_t>(offsetOfIndex()), static_cast<size_t>(1) << indexBits() }, [](uint8_t tag) { return !!tag; }));
}

template<CompactTable::SlotKind kind>
NEVER_INLINE void CompactTable::fillLargeTableIndex(uint8_t* index, unsigned indexBits, uint32_t count)
{
    constexpr uint32_t distance = 8;
    uintptr_t base = cageBaseOf(this);
    const uint32_t* keys = at<uint32_t>(offsetOfKeys());
    uint8_t* entries = index + (static_cast<size_t>(1) << indexBits);
    std::array<const StringImpl*, distance> texts;
    std::array<unsigned, distance> hashes;
    auto prefetchCell = [&](uint32_t entry) ALWAYS_INLINE_LAMBDA {
        __builtin_prefetch(MarkedBlockCage::decode(base, keys[entry]));
    };
    auto prefetchText = [&](uint32_t entry) ALWAYS_INLINE_LAMBDA {
        const StringImpl* text = stringKeyOrNull(base, keys[entry]);
        __builtin_prefetch(text);
        texts[entry % distance] = text;
    };
    auto prefetchSlot = [&](uint32_t entry) ALWAYS_INLINE_LAMBDA {
        const StringImpl* text = texts[entry % distance];
        unsigned hash = text ? text->existingHash() : hashOfStoredKey(uncheckedKeyAt(entry));
        hashes[entry % distance] = hash;
        uint32_t slot = probeStartFor(indexBits, hash);
        __builtin_prefetch(index + slot, 1);
        __builtin_prefetch(entries + static_cast<size_t>(slot) * SlotFormat<kind>::entryBytes, 1);
    };
    auto insert = [&](uint32_t entry) ALWAYS_INLINE_LAMBDA {
        insertIntoIndex<kind>(index, indexBits, entry, hashes[entry % distance]);
    };
    RELEASE_ASSERT(count >= 3 * distance);
    for (uint32_t entry = 0; entry < 3 * distance; ++entry)
        prefetchCell(entry);
    for (uint32_t entry = 0; entry < distance; ++entry)
        prefetchText(entry);
    for (uint32_t entry = 0; entry < distance; ++entry) {
        prefetchSlot(entry);
        prefetchText(entry + distance);
    }
    uint32_t entry = 0;
    for (; entry < count - 3 * distance; ++entry) {
        prefetchCell(entry + 3 * distance);
        insert(entry);
        prefetchSlot(entry + distance);
        prefetchText(entry + 2 * distance);
    }
    for (; entry < count; ++entry) {
        insert(entry);
        if (entry + distance < count)
            prefetchSlot(entry + distance);
        if (entry + 2 * distance < count)
            prefetchText(entry + 2 * distance);
    }
}

void CompactTable::fillIndex(uint32_t count)
{
    uint8_t* index = at<uint8_t>(offsetOfIndex());
    unsigned indexBits = this->indexBits();
    withSlotKind(slotKind(), [&](auto kind) ALWAYS_INLINE_LAMBDA {
        if constexpr (kind() == SlotKind::Long) {
            if (hasNarrowKeys() && count >= minLargeTableEntries)
                return fillLargeTableIndex<kind()>(index, indexBits, count);
        }
        for (uint32_t entry = 0; entry < count; ++entry)
            insertIntoIndex<kind()>(index, indexBits, entry, hashOfStoredKey(uncheckedKeyAt(entry)));
    });
}

template<typename KeyWord, typename Word>
static uint32_t copyColumnOfAliveEntries(const KeyWord* keys, uint32_t used, const Word* from, Word* to)
{
    uint32_t count = 0;
    for (uint32_t entry = 0; entry < used; ++entry) {
        if (keys[entry])
            to[count++] = from[entry];
    }
    return count;
}

uint32_t CompactTable::copyAliveEntriesTo(CompactTable& copy) const
{
    auto copyColumns = [&]<typename KeyWord>(const KeyWord* keys) {
        switch (m_valueWidth) {
        case Width::None:
            break;
        case Width::Narrow:
            copyColumnOfAliveEntries(keys, m_used, at<uint32_t>(offsetOfValues()), copy.at<uint32_t>(copy.offsetOfValues()));
            break;
        case Width::Wide:
            copyColumnOfAliveEntries(keys, m_used, at<EncodedJSValue>(offsetOfValues()), copy.at<EncodedJSValue>(copy.offsetOfValues()));
            break;
        }
        return copyColumnOfAliveEntries(keys, m_used, keys, copy.at<KeyWord>(copy.offsetOfKeys()));
    };
    if (keyWidth() == Width::Wide)
        return copyColumns(at<EncodedJSValue>(offsetOfKeys()));
    return copyColumns(at<uint32_t>(offsetOfKeys()));
}

void CompactTable::append(VM& vm, JSValue key, unsigned hash, JSValue value)
{
    RELEASE_ASSERT(m_used < m_capacity);
    uint32_t entry = m_used;
    setKey(entry, key);
    setValue(entry, value);
    addToIndex(entry, hash);
    WTF::storeStoreFence();
    m_used = entry + 1;
    ++m_alive;
    vm.writeBarrier(this);
}

template<typename KeyWord, typename Word>
static void moveColumnOfAliveEntries(const KeyWord* keys, uint32_t used, Word* column)
{
    copyColumnOfAliveEntries(keys, used, column, column);
}

bool CompactTable::tryCompactInPlace(VM& vm, JSObject* owner)
{
    ASSERT(isLive() && !isInImage() && !(m_keysShiftAndFlags & wasWalked));
    if (m_alive < m_capacity / 4 || capacityAfterGrowth(m_alive, m_used) > m_capacity)
        return false;
    ++vm.aotState().movesOfEntriesInCollections;
    {
        Locker locker { cellLock() };
        auto moveColumns = [&]<typename KeyWord>(KeyWord* keys) {
            switch (m_valueWidth) {
            case Width::None:
                break;
            case Width::Narrow:
                moveColumnOfAliveEntries(keys, m_used, at<uint32_t>(offsetOfValues()));
                break;
            case Width::Wide:
                moveColumnOfAliveEntries(keys, m_used, at<EncodedJSValue>(offsetOfValues()));
                break;
            }
            moveColumnOfAliveEntries(keys, m_used, keys);
        };
        if (keyWidth() == Width::Wide)
            moveColumns(at<EncodedJSValue>(offsetOfKeys()));
        else
            moveColumns(at<uint32_t>(offsetOfKeys()));
        if (slotKind() == SlotKind::Tag)
            *at<uint64_t>(offsetOfIndex()) = 0;
        else
            zeroSpan(std::span { at<uint8_t>(offsetOfIndex()), offsetOfKeys() - offsetOfIndex() });
        m_used = m_alive;
        fillIndex(m_used);
    }
    deletedPrefixOf(owner) = 0;
    vm.writeBarrier(this);
    return true;
}

CompactTable* CompactTable::tryCopyWithWidths(JSGlobalObject* globalObject, Width key, Width value, std::optional<uint32_t> capacity) const
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (m_alive >= maxCapacity) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }
    RELEASE_ASSERT(!capacity || *capacity > m_alive);
    CompactTable* copy = tryCreate(globalObject, key, value, capacity.value_or(capacityAfterGrowth(m_alive, m_used)));
    RETURN_IF_EXCEPTION(scope, nullptr);
    uint32_t count = 0;
    bool keepsWidths = key == keyWidth() && value == m_valueWidth;
    if (!deleted() && keepsWidths) {
        count = m_used;
        memcpy(copy->at<uint8_t>(copy->offsetOfKeys()), at<uint8_t>(offsetOfKeys()), count * static_cast<size_t>(key));
        memcpy(copy->at<uint8_t>(copy->offsetOfValues()), at<uint8_t>(offsetOfValues()), count * static_cast<size_t>(value));
    } else if (keepsWidths)
        count = copyAliveEntriesTo(*copy);
    else {
        for (uint32_t entry = 0; entry < m_used; ++entry) {
            JSValue entryKey = uncheckedKeyAt(entry);
            if (!entryKey)
                continue;
            copy->setKey(count, entryKey);
            copy->setValue(count, valueAt(entry));
            ++count;
        }
    }
    if (!deleted() && slotKind() == copy->slotKind() && m_indexBits == copy->m_indexBits)
        memcpy(copy->at<uint8_t>(offsetOfIndex()), at<uint8_t>(offsetOfIndex()), offsetOfKeys() - offsetOfIndex());
    else
        copy->fillIndex(count);
    WTF::storeStoreFence();
    copy->m_used = count;
    copy->m_alive = count;
    vm.writeBarrier(copy);
    return copy;
}

CompactTable* CompactTable::tryCopy(JSGlobalObject* globalObject) const
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (isInImage())
        return createInImage(vm, stateOfTableInImage(), tableInImage());
    size_t used = allocationSize(m_capacity, keyWidth(), m_valueWidth);
    size_t size = MarkedSpace::optimalSizeFor(used);
    void* cell = tryAllocateCell<CompactTable>(vm, size);
    if (!cell) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }
    CompactTable* copy = new (NotNull, cell) CompactTable(vm, structure());
    copy->m_capacity = m_capacity;
    copy->m_indexBits = m_indexBits;
    copy->m_keysShiftAndFlags = m_keysShiftAndFlags & ~wasWalked;
    copy->m_valueWidth = m_valueWidth;
    memcpy(copy->at<uint8_t>(offsetOfIndex()), at<uint8_t>(offsetOfIndex()), used - offsetOfIndex());
    zeroSpan(std::span { copy->at<uint8_t>(used), size - used });
    copy->finishCreation(vm);
    WTF::storeStoreFence();
    copy->m_used = m_used;
    copy->m_alive = m_alive;
    vm.writeBarrier(copy);
    return copy;
}

void CompactTable::becomeObsolete(VM& vm, Status status, JSCell* next)
{
    RELEASE_ASSERT(isLive() && status != Status::Live);
    ++vm.aotState().movesOfEntriesInCollections;
    {
        Locker locker { cellLock() };
        uint32_t count = 0;
        if (status == Status::Replaced && deleted()) {
            for (uint32_t entry = 0; entry < m_used; ++entry) {
                if (!uncheckedKeyAt(entry))
                    at<uint32_t>(offsetOfIndex())[count++] = entry;
            }
        }
        if (status == Status::Replaced)
            uncheckedDowncast<CompactTable>(next)->m_keysShiftAndFlags |= m_keysShiftAndFlags & wasWalked;
        m_status = status;
        *at<JSCell*>(offsetOfUsed()) = next;
        m_capacity = count;
        giveBackPagesBehind(offsetOfIndex() + count * sizeof(uint32_t));
    }
    vm.writeBarrier(this);
}

void CompactTable::giveBackPagesBehind(size_t offset)
{
#if OS(LINUX)
    if (!isPreciseAllocation())
        return;
    uintptr_t start = roundUpToMultipleOf(pageSize(), std::bit_cast<uintptr_t>(this) + offset);
    uintptr_t end = (std::bit_cast<uintptr_t>(this) + cellSize()) & ~(pageSize() - 1);
    if (start >= end || end - start < minBytesToGiveBack)
        return;
    while (madvise(std::bit_cast<void*>(start), end - start, MADV_DONTNEED) == -1 && errno == EAGAIN) { }
#else
    UNUSED_PARAM(offset);
#endif
}

void CompactTable::skipObsoleteSuccessors()
{
    uint32_t room = static_cast<uint32_t>((cellSize() - offsetOfIndex()) / sizeof(uint32_t));
    Vector<uint32_t, 32> merged;
    if (m_keysShiftAndFlags & keysAreInImage)
        return;
    while (m_status == Status::Replaced) {
        WTF::loadLoadFence();
        auto* next = uncheckedDowncast<CompactTable>(successor());
        if (!next)
            return;
        Locker locker { next->cellLock() };
        if (next->m_status == Status::Live)
            return;
        WTF::loadLoadFence();
        if (!next->successor())
            return;
        if (next->m_status == Status::Cleared) {
            m_status = Status::Cleared;
            numberOfDeletedEntries() = 0;
            successor() = next->successor();
            return;
        }
        std::span<const uint32_t> own { deletedEntries(), numberOfDeletedEntries() };
        std::span<const uint32_t> later { next->deletedEntries(), next->numberOfDeletedEntries() };
        if (own.size() == room || later.empty()) {
            successor() = next->successor();
            continue;
        }
        merged.shrink(0);
        size_t passed = 0;
        for (uint32_t entryOfNext : later) {
            uint64_t entry = static_cast<uint64_t>(entryOfNext) + passed;
            for (; passed < own.size() && own[passed] <= entry; ++passed, ++entry)
                merged.append(own[passed]);
            if (entry >= room)
                break;
            merged.append(static_cast<uint32_t>(entry));
        }
        merged.append(own.subspan(passed));
        RELEASE_ASSERT(merged.size() <= room);
        memcpySpan(std::span { deletedEntries(), merged.size() }, merged.span());
        numberOfDeletedEntries() = static_cast<uint32_t>(merged.size());
        successor() = next->successor();
    }
}

CompactTable* CompactTable::copyWithAbsentKey(VM& vm, JSValue key, unsigned hash, JSValue value) const
{
    uint32_t count = m_used;
    Width keyWidth = this->keyWidth();
    Width valueWidth = m_valueWidth;
    bool hasWideKeys = keyWidth == Width::Wide;
    uint64_t plan = growthPlansFor(keyWidth)[firstGrowthPlanFor(valueWidth) + count / 2];
    uint32_t capacity = static_cast<uint32_t>(plan);
    unsigned indexBits = static_cast<uint8_t>(plan >> 32);
    uint8_t keysShift = keysShiftFor(indexBits, capacity);
    size_t keys = offsetOfIndex() + (static_cast<size_t>(2) << keysShift);
    size_t size = MarkedSpace::optimalSizeFor(keys + capacity * (static_cast<size_t>(keyWidth) + static_cast<size_t>(valueWidth)));
    CompactTable* larger = new (NotNull, allocateCell<CompactTable>(vm, size)) CompactTable(vm, structure());
    larger->m_capacity = capacity;
    larger->m_indexBits = indexBits;
    larger->m_keysShiftAndFlags = keysShift | (hasWideKeys ? keysAreWide : 0);
    larger->m_valueWidth = valueWidth;
    static constexpr size_t maxInlineWords = 8;
    auto copyWords = [](uint64_t*& to, const uint64_t* from, size_t words) ALWAYS_INLINE_LAMBDA {
        if (words > maxInlineWords) {
            memcpy(to, from, words * sizeof(uint64_t));
            to += words;
            return;
        }
        for (size_t i = 0; i < words; ++i) {
            *to++ = from[i];
            WTF::compilerFence();
        }
    };
    auto zeroWords = [](uint64_t*& to, size_t words) ALWAYS_INLINE_LAMBDA {
        if (words > maxInlineWords) {
            memset(to, 0, words * sizeof(uint64_t));
            to += words;
            return;
        }
        for (size_t i = 0; i < words; ++i) {
            *to++ = 0;
            WTF::compilerFence();
        }
    };
    const uint64_t* from = at<uint64_t>(offsetOfKeys());
    uint64_t* to = larger->at<uint64_t>(offsetOfIndex());
    bool keepsSlots = indexBits && indexBits == m_indexBits;
    if (keepsSlots)
        copyWords(to, at<uint64_t>(offsetOfIndex()), (keys - offsetOfIndex()) / sizeof(uint64_t));
    else if (indexBits)
        zeroWords(to, (keys - offsetOfIndex()) / sizeof(uint64_t));
    else
        *to++ = *at<uint64_t>(offsetOfIndex()) | static_cast<uint64_t>(hash >> tagShiftOfTags) << (count * 8);
    const uint64_t* largerKeys = to;
    size_t wordsOfKeys = count * static_cast<size_t>(keyWidth) / sizeof(uint64_t);
    copyWords(to, from, wordsOfKeys);
    zeroWords(to, (capacity - count) * static_cast<size_t>(keyWidth) / sizeof(uint64_t));
    copyWords(to, from + wordsOfKeys, count * static_cast<size_t>(valueWidth) / sizeof(uint64_t));
    zeroWords(to, larger->at<uint64_t>(size) - to);
    larger->finishCreation(vm);
    larger->setKey(count, key);
    larger->setValue(count, value);
    if (indexBits) {
        uint8_t* index = larger->at<uint8_t>(offsetOfIndex());
        for (uint32_t entry = keepsSlots ? count : 0; entry < count; ++entry) {
            JSValue stored = hasWideKeys ? JSValue::decode(largerKeys[entry]) : decodeNarrow(reinterpret_cast<const uint32_t*>(largerKeys)[entry]);
            insertIntoIndex<SlotKind::Short>(index, indexBits, entry, hashOfStoredKey(stored));
        }
        insertIntoIndex<SlotKind::Short>(index, indexBits, count, hash);
    }
    WTF::storeStoreFence();
    larger->m_used = count + 1;
    larger->m_alive = count + 1;
    vm.writeBarrier(larger);
    return larger;
}

static ALWAYS_INLINE bool narrowColumnHolds(JSValue value)
{
    static_assert((MarkedBlock::atomSize - 1) & PreciseAllocation::halfAlignment);
    uint64_t bits = JSValue::encode(value);
    return value.isCell() ? !(bits & (MarkedBlock::atomSize - 1)) : bits < minCell32;
}

ALWAYS_INLINE_INTO_OTHER_FILES std::optional<unsigned> CompactTable::hashIfAbsent(JSValue key) const
{
    if (key.isString()) {
        if (tryFindQuickly(asString(key)).result != QuickLookup::Absent)
            return std::nullopt;
        return asString(key)->tryGetValueImpl()->existingHash();
    }
    if (!hasNarrowKeys() || !narrowColumnHolds(key) || key.isHeapBigInt())
        return std::nullopt;
    unsigned hash = hashOfKeyBits(JSValue::encode(key));
    uint32_t narrowKey = encodeNarrow(key);
    const uint32_t* keys = at<uint32_t>(offsetOfKeys());
    auto found = findWithHash(hash, [&](uint32_t entry) ALWAYS_INLINE_LAMBDA {
        return keys[entry] == narrowKey;
    });
    return found ? std::nullopt : std::optional(hash);
}

std::optional<unsigned> CompactTable::hashIfNumberAbsent(JSValue key) const
{
    if (keyWidth() != Width::Wide)
        return std::nullopt;
    EncodedJSValue word = JSValue::encode(key);
    const EncodedJSValue* keys = at<EncodedJSValue>(offsetOfKeys());
    unsigned hash = hashOfKeyBits(word);
    auto found = findWithHash(hash, [&](uint32_t entry) ALWAYS_INLINE_LAMBDA {
        return keys[entry] == word;
    });
    return found ? std::nullopt : std::optional(hash);
}

template<CompactTable::SlotKind kind>
ALWAYS_INLINE bool CompactTable::addNumber(VM& vm, JSValue key, JSValue value)
{
    EncodedJSValue word = JSValue::encode(key);
    EncodedJSValue* keys = at<EncodedJSValue>(offsetOfKeys());
    unsigned hash = hashOfKeyBits(word);
    std::optional<uint32_t> found = probeIndex<kind>(at<uint8_t>(offsetOfIndex()), kind == SlotKind::Tag ? 0 : indexBits(), m_used, hash, [&](uint32_t entry) ALWAYS_INLINE_LAMBDA {
        return keys[entry] == word;
    });
    if (!found && m_used == m_capacity)
        return false;
    uint32_t entry = found.value_or(m_used);
    setValueInline(entry, value);
    if (!found) {
        keys[entry] = word;
        addToIndex(entry, hash);
        WTF::storeStoreFence();
        m_used = entry + 1;
        ++m_alive;
    }
    vm.writeBarrier(this);
    return true;
}

ALWAYS_INLINE bool CompactTable::tryAddNumberQuickly(VM& vm, JSValue key, JSValue value)
{
    ASSERT(key.isNumber());
    if (!isLive() || isInImage() || keyWidth() != Width::Wide || !canHold(vm, m_valueWidth, value))
        return false;
    return withSlotKind(slotKind(), [&](auto kind) ALWAYS_INLINE_LAMBDA {
        return addNumber<kind()>(vm, key, value);
    });
}

bool CompactTable::tryAddCellToWideKeys(VM& vm, JSValue key, JSValue value)
{
    if (!key.isCell() || key.isHeapBigInt() || !isLive() || isInImage() || keyWidth() != Width::Wide || !canHold(vm, m_valueWidth, value))
        return false;
    EncodedJSValue word = JSValue::encode(key);
    const EncodedJSValue* keys = at<EncodedJSValue>(offsetOfKeys());
    unsigned hash = hashOfKeyBits(word);
    const StringImpl* impl = nullptr;
    if (key.isString()) {
        impl = asString(key)->tryGetValueImpl();
        if (!impl)
            return false;
        hash = impl->hash();
    }
    std::optional<uint32_t> found = findWithHash(hash, [&](uint32_t entry) ALWAYS_INLINE_LAMBDA {
        if (keys[entry] == word)
            return true;
        JSValue candidate = JSValue::decode(keys[entry]);
        const StringImpl* other = impl && candidate && candidate.isString() ? asString(candidate)->tryGetValueImpl() : nullptr;
        return other && (other == impl || (other->existingHash() == hash && equal(*other, *impl)));
    });
    if (!found && m_used == m_capacity)
        return false;
    if (found) {
        setValue(*found, value);
        vm.writeBarrier(this);
    } else
        append(vm, key, hash, value);
    return true;
}

ALWAYS_INLINE_INTO_OTHER_FILES bool CompactTable::tryAddQuickly(JSGlobalObject* globalObject, JSValue key, JSValue value)
{
    if (!hasNarrowKeys() || !key.isCell() || !narrowColumnHolds(key) || (m_valueWidth == Width::Narrow && !narrowColumnHolds(value)))
        return false;
    VM& vm = globalObject->vm();
    uintptr_t base = cageBaseOf(this);
    uint32_t narrowKey = MarkedBlockCage::encode(base, key.asCell());
    uint32_t* keys = at<uint32_t>(offsetOfKeys());
    unsigned hash;
    std::optional<uint32_t> found;
    if (key.isString()) {
        const StringImpl* impl = asString(key)->tryGetValueImpl();
        if (!impl)
            return false;
        hash = impl->hash();
        found = findWithHash(hash, [&](uint32_t entry) ALWAYS_INLINE_LAMBDA {
            uint32_t candidate = keys[entry];
            if (candidate == narrowKey)
                return true;
            const StringImpl* other = stringKeyOrNull(base, candidate);
            return other && (other == impl || (other->existingHash() == hash && equal(other, impl)));
        });
    } else {
        if (key.isHeapBigInt())
            return false;
        hash = hashOfKeyBits(JSValue::encode(key));
        found = findWithHash(hash, [&](uint32_t entry) ALWAYS_INLINE_LAMBDA {
            return keys[entry] == narrowKey;
        });
    }
    if (!found && m_used == m_capacity)
        return false;
    uint32_t entry = found.value_or(m_used);
    switch (m_valueWidth) {
    case Width::None:
        break;
    case Width::Narrow:
        at<uint32_t>(offsetOfValues())[entry] = value.isCell() ? MarkedBlockCage::encode(base, value.asCell()) : static_cast<uint32_t>(JSValue::encode(value));
        break;
    case Width::Wide:
        at<EncodedJSValue>(offsetOfValues())[entry] = JSValue::encode(value);
        break;
    }
    if (!found) {
        keys[entry] = narrowKey;
        addToIndex(entry, hash);
        WTF::storeStoreFence();
        m_used = entry + 1;
        ++m_alive;
    }
    vm.writeBarrier(this);
    return true;
}

static ALWAYS_INLINE bool tryShareCharactersOfEqual(JSRopeString* piece, StringImpl& equal)
{
    if (piece->is8Bit() && !equal.is8Bit())
        return false;
    piece->resolveBySharing(equal);
    return true;
}

ALWAYS_INLINE bool CompactTable::resolveSubstringAndTryAdd(VM& vm, JSRopeString* key, JSValue value)
{
    StringImpl& base = *key->substringBase()->tryGetValueImpl();
    unsigned offset = key->substringOffset();
    unsigned length = key->length();
    static constexpr unsigned maxLengthOfCopiedKey = 12;
    bool holdsEntry = narrowColumnHolds(key) && (m_valueWidth != Width::Narrow || narrowColumnHolds(value));
    auto resolveAndAdd = [&]<typename CharacterType>(std::span<const CharacterType> characters) ALWAYS_INLINE_LAMBDA {
        unsigned hash = StringHasher::computeHashAndMaskTop8Bits(characters);
        Lookup lookup = tryFindCharactersQuickly(characters, hash);
        if (lookup.result == QuickLookup::Found && tryShareCharactersOfEqual(key, *asString(uncheckedKeyAt(lookup.entry))->tryGetValueImpl())) {
            if (!holdsEntry)
                return false;
            setValueInline(lookup.entry, value);
            vm.writeBarrier(this);
            return true;
        }
        RefPtr<StringImpl> copy;
        if constexpr (std::is_same_v<CharacterType, Latin1Character>) {
            if (length && length < base.length() && length <= maxLengthOfCopiedKey)
                copy = StringImpl::tryCreate(characters, hash);
        }
        if (copy)
            key->resolveTo(vm, copy.releaseNonNull());
        else if (length == base.length()) {
            base.hash();
            key->resolveBySharing(base);
        } else
            key->resolveBySharing(StringImpl::createSubstringSharingImpl(base, offset, length, hash).get());
        if (lookup.result != QuickLookup::Absent || !holdsEntry || m_used == m_capacity)
            return false;
        uint32_t entry = m_used;
        at<uint32_t>(offsetOfKeys())[entry] = MarkedBlockCage::encode(cageBaseOf(this), key);
        setValueInline(entry, value);
        addToIndex(entry, hash);
        WTF::storeStoreFence();
        m_used = entry + 1;
        ++m_alive;
        vm.writeBarrier(this);
        return true;
    };
    return base.is8Bit() ? resolveAndAdd(base.span8().subspan(offset, length)) : resolveAndAdd(base.span16().subspan(offset, length));
}

static NEVER_INLINE bool tryAddNumber(CompactTable* table, VM& vm, JSValue key, JSValue value)
{
    return table->tryAddNumberQuickly(vm, key, value);
}

bool CompactTable::add(JSGlobalObject* globalObject, JSObject* owner, JSValue key, JSValue value)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    key = normalizeMapKey(key);
    CompactTable* table = tableOf(owner);
    if (table->isInImage()) {
        table = tryMoveToHeap(globalObject, owner);
        RETURN_IF_EXCEPTION(scope, false);
    }
    if (key.isString() && asString(key)->isRope()) {
        if (asString(key)->isSubstring()) {
            if (table->resolveSubstringAndTryAdd(vm, uncheckedDowncast<JSRopeString>(asString(key)), value))
                return true;
        } else if (Instance* instance = Instance::of(globalObject); !instance || !tryResolveLongText(*instance, asString(key))) {
            asString(key)->value(globalObject);
            RETURN_IF_EXCEPTION(scope, false);
        }
    }
    auto replaceWith = [&](CompactTable* replacement) {
        table->becomeObsolete(vm, Status::Replaced, replacement);
        setStorage(vm, owner, replacement);
        table = replacement;
    };

    auto tryAddWithoutSearch = [&] {
        if (table->tryAddQuickly(globalObject, key, value))
            return true;
        if (key.isNumber() && tryAddNumber(table, vm, key, value))
            return true;
        uint32_t count = table->m_used;
        if (count != table->m_capacity || count != table->m_alive || count >= maxCountWithGrowthPlan || !canHold(vm, table->m_valueWidth, value))
            return false;
        if (!key.isNumber() && (table->keyWidth() == Width::Wide || !canHold(vm, Width::Narrow, key)))
            return false;
        std::optional<unsigned> hash = key.isNumber() ? table->hashIfNumberAbsent(key) : table->hashIfAbsent(key);
        if (!hash)
            return false;
        CompactTable* larger = table->copyWithAbsentKey(vm, key, *hash, value);
        replaceWith(larger);
        return true;
    };
    if (tryAddWithoutSearch())
        return true;

    auto entry = table->find(globalObject, key);
    RETURN_IF_EXCEPTION(scope, false);
    if (entry) {
        if (!canHold(vm, table->m_valueWidth, value)) [[unlikely]] {
            uint32_t deletedBefore = 0;
            for (uint32_t i = 0; i < *entry; ++i)
                deletedBefore += !table->uncheckedKeyAt(i);
            CompactTable* wider = table->tryCopyWithWidths(globalObject, table->keyWidth(), Width::Wide, table->m_used < table->m_capacity ? std::optional { table->m_capacity } : std::nullopt);
            RETURN_IF_EXCEPTION(scope, false);
            replaceWith(wider);
            *entry -= deletedBefore;
        }
        table->setValue(*entry, value);
        vm.writeBarrier(table);
        return true;
    }

    unsigned hash = hashOfStoredKey(key);
    Width keyWidth = canHold(vm, table->keyWidth(), key) ? table->keyWidth() : Width::Wide;
    Width valueWidth = canHold(vm, table->m_valueWidth, value) ? table->m_valueWidth : Width::Wide;
    const bool keepsWidths = keyWidth == table->keyWidth() && valueWidth == table->m_valueWidth;
    if (!keepsWidths || (table->m_used == table->m_capacity && (!table->deleted() || table->m_keysShiftAndFlags & wasWalked || !table->tryCompactInPlace(vm, owner)))) {
        CompactTable* replacement = table->tryCopyWithWidths(globalObject, keyWidth, valueWidth, table->m_used < table->m_capacity ? std::optional { table->m_capacity } : std::nullopt);
        RETURN_IF_EXCEPTION(scope, false);
        replaceWith(replacement);
    }
    table->append(vm, key, hash, value);
    return true;
}

void CompactTable::reserveForAdditions(JSGlobalObject* globalObject, JSObject* owner, uint64_t remaining, uint64_t finished, uint64_t sizeAtEntry)
{
    VM& vm = globalObject->vm();
    if (storageOf(owner) && !static_cast<JSOrderedHashTable<MapTraits>*>(owner)->hasCompactStorage())
        return;
    CompactTable* table = tableOf(owner);
    if (table && table->isInImage())
        return;
    if (finished && (static_cast<int64_t>(remaining) < 0 || static_cast<int64_t>(finished) < 0))
        return;
    remaining = std::min<uint64_t>(remaining, maxCapacity);
    uint64_t alive = table ? table->m_alive : 0;
    uint64_t capacity;
    if (!finished) {
        capacity = std::min(alive + remaining, std::max<uint64_t>(alive, minUsedToShrink) * largestStepInLoop);
        uint32_t capacityWithoutReservation = table ? std::max(table->m_capacity, capacityAfterGrowth(table->m_alive + (table->m_capacity - table->m_used), table->m_capacity)) : initialCapacity;
        if (capacity > maxCapacity || capacity <= capacityWithoutReservation)
            return;
    } else {
        if (!table || table->m_used < table->m_capacity)
            return;
        uint64_t added = alive > sizeAtEntry ? alive - sizeAtEntry : 0;
        bool everyAdditionAddedAnEntry = added >= finished;
        uint64_t remainingTimesAdded = remaining * added;
        uint64_t expected = remainingTimesAdded / finished + !!(remainingTimesAdded % finished);
        capacity = std::min(alive + expected, alive * largestStepInLoop);
        if (!expected || capacity > maxCapacity || (!everyAdditionAddedAnEntry && capacity <= capacityAfterGrowth(table->m_alive, table->m_used)))
            return;
    }

    if (!table) {
        deletedPrefixOf(owner) = static_cast<uint32_t>(capacity);
        return;
    }
    DeferTerminationForAWhile deferTermination(vm);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    CompactTable* replacement = table->tryCopyWithWidths(globalObject, table->keyWidth(), table->m_valueWidth, static_cast<uint32_t>(capacity));
    if (scope.exception()) [[unlikely]] {
        scope.clearException();
        return;
    }
    table->becomeObsolete(vm, Status::Replaced, replacement);
    setStorage(vm, owner, replacement);
}

ALWAYS_INLINE void CompactTable::removeEntry(VM& vm, uint32_t entry)
{
    removeFromIndex(entry, hashOfStoredKey(uncheckedKeyAt(entry)));
    setKey(entry, JSValue());
    setValue(entry, JSValue());
    --m_alive;
    ++vm.aotState().movesOfEntriesInCollections;
}

bool CompactTable::tryRemoveEntry(JSObject* owner, uint32_t entry)
{
    if (isInImage() || isMostlyDeleted(m_alive - 1, m_used))
        return false;
    removeEntry(owner->vm(), entry);
    return true;
}

bool CompactTable::remove(JSGlobalObject* globalObject, JSObject* owner, JSValue key)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    CompactTable* table = tableOf(owner);
    auto entry = table->find(globalObject, normalizeMapKey(key));
    RETURN_IF_EXCEPTION(scope, false);
    if (!entry)
        return false;
    if (table->isInImage()) {
        table = tryMoveToHeap(globalObject, owner);
        RETURN_IF_EXCEPTION(scope, false);
    }
    table->removeEntry(vm, *entry);
    if (isMostlyDeleted(table->m_alive, table->m_used))
        shrink(globalObject, owner);
    return true;
}

void CompactTable::shrink(JSGlobalObject* globalObject, JSObject* owner)
{
    VM& vm = globalObject->vm();
    CompactTable* table = tableOf(owner);
    DeferTerminationForAWhile deferTermination(vm);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    CompactTable* replacement = table->tryCopyWithWidths(globalObject, table->keyWidth(), table->m_valueWidth, std::max(table->m_alive * 2, initialCapacity));
    if (scope.exception()) [[unlikely]] {
        scope.clearException();
        return;
    }
    table->becomeObsolete(vm, Status::Replaced, replacement);
    setStorage(vm, owner, replacement);
}

void CompactTable::removeAllEntries()
{
    ASSERT(isLive());
    ++vm().aotState().movesOfEntriesInCollections;
    Locker locker { cellLock() };
    m_used = 0;
    m_alive = 0;
    if (slotKind() == SlotKind::Tag) {
        *at<uint64_t>(offsetOfIndex()) = 0;
        return;
    }
    zeroSpan(std::span { at<uint8_t>(offsetOfIndex()), offsetOfKeys() - offsetOfIndex() });
}

bool CompactTable::tryClearInPlace(JSObject* owner)
{
    CompactTable* table = tableOf(owner);
    if (!table || table->m_keysShiftAndFlags & wasWalked || table->m_capacity > maxCapacityEmptiedByClear)
        return false;
    table->removeAllEntries();
    deletedPrefixOf(owner) = 0;
    return true;
}

void CompactTable::clear(JSGlobalObject* globalObject, JSObject* owner)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    CompactTable* table = tableOf(owner);
    if (!table->m_used)
        return;
    if (tryClearInPlace(owner))
        return;
    if (table->m_capacity <= maxCapacityWithTags && table->m_used * 2 <= table->m_capacity) {
        // As in removeAllEntries().
        Locker locker { table->cellLock() };
        for (uint32_t entry = 0; entry < table->m_used; ++entry) {
            table->setKey(entry, JSValue());
            table->setValue(entry, JSValue());
        }
        table->m_alive = 0;
        ++vm.aotState().movesOfEntriesInCollections;
        return;
    }
    Width keyWidth = table->keyWidth();
    Width valueWidth = table->m_valueWidth;
    if (table->isInImage()) {
        keyWidth = vm.aotState().image->header().options.useWideReferences() ? Width::Wide : Width::Narrow;
        valueWidth = table->hasValues() ? keyWidth : Width::None;
    }
    JSCell* fresh = tryCreate(globalObject, keyWidth, valueWidth, initialCapacity);
    RETURN_IF_EXCEPTION(scope, void());
    table->becomeObsolete(vm, Status::Cleared, owner);
    setStorage(vm, owner, fresh);
}

template<typename Word>
static ALWAYS_INLINE uint32_t skipZeroWords(const Word* words, uint32_t position, uint32_t end)
{
    constexpr uint32_t wordsInStep = 4 * sizeof(uint64_t) / sizeof(Word);
    for (uint32_t looked = 0; looked < 4; ++looked, ++position) {
        if (position >= end || words[position])
            return position;
    }
    for (; end - position >= wordsInStep; position += wordsInStep) {
        const uint8_t* step = reinterpret_cast<const uint8_t*>(words + position);
        if (WTF::unalignedLoad<uint64_t>(step) | WTF::unalignedLoad<uint64_t>(step + 8) | WTF::unalignedLoad<uint64_t>(step + 16) | WTF::unalignedLoad<uint64_t>(step + 24))
            break;
    }
    while (position < end && !words[position])
        ++position;
    return position;
}

static ALWAYS_INLINE uint32_t skipDeletedEntries(const void* keys, bool keysAreWide, uint32_t entry, uint32_t used)
{
    return keysAreWide ? skipZeroWords(static_cast<const uint64_t*>(keys), entry, used) : skipZeroWords(static_cast<const uint32_t*>(keys), entry, used);
}

NEVER_INLINE uint32_t CompactTable::firstEntryBehindDeletedOnes(const void* keys, bool keysAreWide, uint32_t entry, uint32_t used)
{
    return skipDeletedEntries(keys, keysAreWide, entry, used);
}

NEVER_INLINE CompactStorage::Position CompactTable::nextBehindDeletedEntry(VM&, JSCell* storage, uint32_t entry)
{
    auto* table = uncheckedDowncast<CompactTable>(storage);
    ASSERT(table->isLive() && !table->isInImage() && !table->uncheckedKeyAt(entry));
    entry = skipDeletedEntries(table->at<uint8_t>(table->offsetOfKeys()), table->m_keysShiftAndFlags & keysAreWide, entry + 1, table->m_used);
    if (entry >= table->m_used)
        return { };
    table->m_keysShiftAndFlags |= wasWalked;
    return { table, entry, table->uncheckedKeyAt(entry), table->valueAt(entry) };
}

CompactStorage::Position CompactTable::next(VM& vm, JSCell* storage, uint32_t entry)
{
    for (;;) {
        if (!storage)
            return { };
        auto* table = uncheckedDowncast<CompactTable>(storage);
        switch (table->m_status) {
        case Status::Live: {
            if (entry >= table->m_used)
                return { };
            JSValue key = table->keyAt(entry);
            if (!key) [[unlikely]] {
                MUST_TAIL_CALL return nextBehindDeletedEntry(vm, storage, entry);
            }
            table->m_keysShiftAndFlags |= wasWalked;
            return { table, entry, key, table->valueAt(entry) };
        }
        case Status::Cleared:
        case Status::Replaced: {
            Locker locker { table->cellLock() };
            if (table->m_status == Status::Cleared) {
                storage = tableOf(asObject(table->successor()));
                entry = 0;
                break;
            }
            uint32_t deletedBefore = 0;
            while (deletedBefore < table->numberOfDeletedEntries() && table->deletedEntries()[deletedBefore] < entry)
                ++deletedBefore;
            entry -= deletedBefore;
            storage = table->successor();
            break;
        }
        }
    }
}

static ALWAYS_INLINE const StringImpl* stringImplOrNull(JSValue storedKey)
{
    return storedKey && storedKey.isString() ? asString(storedKey)->tryGetValueImpl() : nullptr;
}

template<typename CharacterType>
ALWAYS_INLINE std::optional<uint32_t> CompactTable::findCharacters(std::span<const CharacterType> characters) const
{
    unsigned hash = StringHasher::computeHashAndMaskTop8Bits(characters);
    if (Lookup lookup = tryFindCharactersQuickly(characters, hash); lookup.result != QuickLookup::Unknown)
        return lookup.result == QuickLookup::Found ? std::optional { lookup.entry } : std::nullopt;
    return findWithHash(hash, [&](uint32_t entry) ALWAYS_INLINE_LAMBDA {
        const StringImpl* impl = stringImplOrNull(uncheckedKeyAt(entry));
        return impl && impl->existingHash() == hash && equalsCharacters(*impl, characters);
    });
}

std::optional<uint32_t> CompactTable::find(JSGlobalObject* globalObject, JSValue key) const
{
    key = normalizeMapKey(key);
    if (key.isString())
        return findString(globalObject, asString(key));
    if (isInImage())
        return std::nullopt;
    return findOtherKey(globalObject, key);
}

template<typename CharacterType>
static std::optional<uint32_t> findCharactersInImage(const Image& image, const TableInImage& entries, std::span<const CharacterType> characters)
{
    return entries.find(image, StringView { characters }, StringHasher::computeHashAndMaskTop8Bits(characters));
}

std::optional<uint32_t> CompactTable::findInImage(JSGlobalObject* globalObject, JSString* key) const
{
    VM& vm = globalObject->vm();
    const TableInImage& entries = tableInImage();
    const Image& image = *vm.aotState().image;
    if (const StringImpl* impl = key->tryGetValueImpl()) [[likely]]
        return entries.find(image, StringView { *impl }, impl->hash());
    if (key->isSubstring()) {
        auto characters = key->view(globalObject);
        return characters->is8Bit() ? findCharactersInImage(image, entries, characters->span8()) : findCharactersInImage(image, entries, characters->span16());
    }
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto string = key->value(globalObject);
    RETURN_IF_EXCEPTION(scope, std::nullopt);
    const StringImpl& impl = *string->impl();
    return entries.find(image, StringView { impl }, impl.hash());
}

static bool keepsHashInsteadOfCharacters(const JSRopeString* substring, unsigned hash)
{
    static constexpr unsigned maxLengthHashedAgain = 48;
    return substring->length() <= maxLengthHashedAgain && !(substring->hashOfSubstring() & CompactTable::secondSubstringHit) && !canPassShapeTest(hash);
}

static void recordSubstringHit(const JSRopeString* substring)
{
    unsigned word = substring->hashOfSubstring();
    if (word)
        substring->setHashOfSubstring(word & CompactTable::firstSubstringHit ? CompactTable::secondSubstringHit : CompactTable::firstSubstringHit);
}

CompactTable::QuickLookup CompactTable::tryFindSubstringInImage(JSRopeString* key, StringView characters, unsigned hash, bool isMembershipTest, JSValue& value) const
{
    const TableInImage& entries = tableInImage();
    ProgramStrings& strings = *stateOfTableInImage().strings;
    std::optional<uint32_t> entry = entries.find(*vm().aotState().image, characters, hash);
    JSString* equal = entry ? strings.constantIfCreated(entries.stringConstants()[*entry]) : nullptr;
    const bool staysRope = keepsHashInsteadOfCharacters(key, hash) && (!entry || (isMembershipTest && equal));
    if (staysRope && entry)
        recordSubstringHit(key);
    if (!staysRope && (!equal || !tryShareCharactersOfEqual(key, *const_cast<StringImpl*>(equal->tryGetValueImpl()))))
        key->resolveBySharing(StringImpl::createSubstringSharingImpl(*const_cast<StringImpl*>(key->substringBase()->tryGetValueImpl()), key->substringOffset(), key->length(), hash).get());
    if (!entry)
        return QuickLookup::Absent;
    if (!equal)
        return QuickLookup::Unknown;
    if (!hasValues())
        return QuickLookup::Found;
    uint64_t word = entries.values()[*entry];
    switch (DataWord::kindOf(word)) {
    case DataWord::Kind::Immediate:
        value = JSValue::decode(static_cast<EncodedJSValue>(word));
        return QuickLookup::Found;
    case DataWord::Kind::StringConstant:
        value = strings.constantIfCreated(DataWord::operandOf(word));
        return value ? QuickLookup::Found : QuickLookup::Unknown;
    case DataWord::Kind::BigIntConstant:
    case DataWord::Kind::Node:
        return QuickLookup::Unknown;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

ALWAYS_INLINE_INTO_OTHER_FILES std::optional<uint32_t> CompactTable::findInline(std::span<const Latin1Character> characters) const
{
    if (isInImage())
        return findCharactersInImage(*vm().aotState().image, tableInImage(), characters);
    return findCharacters(characters);
}

std::optional<uint32_t> CompactTable::find(std::span<const Latin1Character> characters) const
{
    return findInline(characters);
}

CompactTable* CompactTable::createInImage(VM& vm, State& state, const TableInImage& entries)
{
    CompactTable* table = new (NotNull, allocateCell<CompactTable>(vm, offsetOfIndex() + 2 * sizeof(void*))) CompactTable(vm, structureOf(vm));
    table->m_used = entries.count;
    table->m_alive = entries.count;
    table->m_capacity = entries.capacity | capacityIsInImage;
    table->m_indexBits = entries.indexBits | indexIsHuge;
    table->m_keysShiftAndFlags = entries.keysShift | keysAreInImage;
    table->m_valueWidth = entries.hasValues ? Width::Wide : Width::None;
    *table->at<const TableInImage*>(offsetOfIndex()) = &entries;
    *table->at<State*>(offsetOfIndex() + sizeof(void*)) = &state;
    table->finishCreation(vm);
    return table;
}

JSValue CompactTable::valueInImage(uint32_t entry) const
{
    const TableInImage& entries = tableInImage();
    return entries.hasValues ? constantOfDataWord(stateOfTableInImage(), entries.values()[entry]) : JSValue();
}

JSSet* CompactTable::createSetInImage(JSGlobalObject* globalObject, State& state, const TableInImage& entries)
{
    VM& vm = globalObject->vm();
    JSSet* set = JSSet::create(vm, globalObject->setStructure());
    setStorage(vm, set, createInImage(vm, state, entries));
    return set;
}

JSMap* CompactTable::createMapInImage(JSGlobalObject* globalObject, State& state, const TableInImage& entries)
{
    VM& vm = globalObject->vm();
    JSMap* map = JSMap::create(vm, globalObject->mapStructure());
    setStorage(vm, map, createInImage(vm, state, entries));
    return map;
}

CompactTable* CompactTable::tryMoveToHeap(JSGlobalObject* globalObject, JSObject* owner)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    CompactTable* table = tableOf(owner);
    RELEASE_ASSERT(table->isInImage());
    const TableInImage& entries = table->tableInImage();
    uint32_t count = table->m_used;
    DeferGCForAWhile deferGC(vm);
    Vector<JSValue, 64> keys(count, [&](size_t entry) {
        return table->keyAt(entry);
    });
    Vector<JSValue, 64> values(table->hasValues() ? count : 0, [&](size_t entry) {
        return table->valueInImage(entry);
    });
    auto widthOfColumn = [&](const Vector<JSValue, 64>& column) {
        bool isNarrow = !vm.aotState().image->header().options.useWideReferences() && std::ranges::all_of(column, [&](JSValue held) {
            return canHold(vm, Width::Narrow, held);
        });
        return isNarrow ? Width::Narrow : Width::Wide;
    };
    CompactTable* copy = tryCreate(globalObject, widthOfColumn(keys), table->hasValues() ? widthOfColumn(values) : Width::None, count);
    RETURN_IF_EXCEPTION(scope, nullptr);
    // The index of a table in the image says where its entries are, so it holds for a copy of the same size.
    bool takesIndex = copy->slotKind() == slotKindFor(entries.capacity) && copy->indexBits() == entries.indexBits;
    if (takesIndex) {
        size_t sizeOfIndex = static_cast<size_t>(2) << entries.keysShift;
        RELEASE_ASSERT(copy->offsetOfKeys() == offsetOfIndex() + sizeOfIndex);
        memcpy(copy->at<uint8_t>(offsetOfIndex()), entries.index(), sizeOfIndex);
    }
    for (uint32_t entry = 0; entry < count; ++entry) {
        copy->setKey(entry, keys[entry]);
        if (table->hasValues())
            copy->setValueInline(entry, values[entry]);
        // A search compares the hashes that its keys have, so each has to have one.
        unsigned hash = hashOfStoredKey(keys[entry]);
        if (!takesIndex)
            copy->addToIndex(entry, hash);
    }
    WTF::storeStoreFence();
    copy->m_used = count;
    copy->m_alive = count;
    vm.writeBarrier(copy);
    table->becomeObsolete(vm, Status::Replaced, copy);
    setStorage(vm, owner, copy);
    return copy;
}

std::optional<Vector<uint8_t>> TableInImage::tryEncode(std::span<const Key> keys, std::span<const uint64_t> values)
{
    RELEASE_ASSERT(values.empty() || values.size() == keys.size());
    if (keys.empty() || keys.size() > CompactTable::maxCapacityWithLongSlots)
        return std::nullopt;

    uint32_t count = static_cast<uint32_t>(keys.size());
    unsigned indexBits = CompactTable::indexBitsFor(count);
    RELEASE_ASSERT(indexBits <= CompactTable::hashBits);
    uint8_t keysShift = CompactTable::keysShiftFor(indexBits, count);
    size_t sizeOfIndex = static_cast<size_t>(2) << keysShift;
    Vector<uint8_t> bytes(FillWith { }, sizeof(TableInImage) + sizeOfIndex + count * 2 * sizeof(uint32_t) + values.size_bytes(), 0);

    auto& table = *reinterpret_cast<TableInImage*>(bytes.mutableSpan().data());
    table.count = count;
    table.alive = count;
    table.capacity = count;
    table.indexBits = static_cast<uint8_t>(indexBits);
    table.keysShift = keysShift;
    table.hasValues = !values.empty();
    auto* index = const_cast<uint8_t*>(table.index());
    auto* strings = const_cast<uint32_t*>(table.strings());
    auto* stringConstants = const_cast<uint32_t*>(table.stringConstants());
    for (uint32_t entry = 0; entry < count; ++entry) {
        RELEASE_ASSERT(keys[entry].hash && keys[entry].hash <= CompactTable::hashMask);
        CompactTable::insertIntoIndex(CompactTable::slotKindFor(count), index, indexBits, entry, keys[entry].hash);
        strings[entry] = keys[entry].string;
        stringConstants[entry] = keys[entry].stringConstant;
    }
    memcpySpan(asMutableByteSpan(bytes.mutableSpan()).last(values.size_bytes()), asBytes(values));
    return bytes;
}

std::optional<uint32_t> CompactTable::findString(JSGlobalObject* globalObject, JSString* key) const
{
    if (isInImage())
        return findInImage(globalObject, key);
    if (key->isSubstring()) {
        auto characters = key->view(globalObject);
        auto entry = characters->is8Bit() ? findCharacters(characters->span8()) : findCharacters(characters->span16());
        if (entry)
            tryShareCharactersOfEqual(uncheckedDowncast<JSRopeString>(key), *const_cast<StringImpl*>(asString(uncheckedKeyAt(*entry))->tryGetValueImpl()));
        return entry;
    }

    if (Lookup lookup = tryFindQuickly(key); lookup.result != QuickLookup::Unknown)
        return lookup.result == QuickLookup::Found ? std::optional { lookup.entry } : std::nullopt;
    if (const StringImpl* impl = key->tryGetValueImpl()) {
        unsigned hash = impl->hash();
        return findWithHash(hash, [&](uint32_t entry) ALWAYS_INLINE_LAMBDA {
            JSValue candidate = uncheckedKeyAt(entry);
            if (candidate == JSValue(key))
                return true;
            const StringImpl* other = stringImplOrNull(candidate);
            return other && (other == impl || (other->existingHash() == hash && equal(*other, *impl)));
        });
    }
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (Instance* instance = Instance::of(globalObject))
        tryResolveLongText(*instance, key);
    auto string = key->value(globalObject);
    RETURN_IF_EXCEPTION(scope, std::nullopt);
    const StringImpl* impl = string->impl();
    unsigned hash = impl->hash();
    return findWithHash(hash, [&](uint32_t entry) {
        const StringImpl* other = stringImplOrNull(uncheckedKeyAt(entry));
        return other && (other == impl || (other->hash() == hash && equal(other, impl)));
    });
}

std::optional<uint32_t> CompactTable::findOtherKey(JSGlobalObject*, JSValue normalizedKey) const
{
    ASSERT(normalizedKey && !normalizedKey.isString());
    if (normalizedKey.isNumber() && keyWidth() == Width::Narrow)
        return std::nullopt;
    JSBigInt* bigInt = normalizedKey.isHeapBigInt() ? normalizedKey.asHeapBigInt() : nullptr;
    return findWithHash(hashOfStoredKey(normalizedKey), [&](uint32_t entry) {
        JSValue candidate = uncheckedKeyAt(entry);
        if (candidate == normalizedKey)
            return true;
        return bigInt && candidate && candidate.isHeapBigInt() && JSBigInt::equals(candidate.asHeapBigInt(), bigInt);
    });
}

auto CompactTable::tryFindNumberOrObject(JSValue key) const -> Lookup
{
    ASSERT(key.isNumber() || key.isObject());
    if (!isLive() || isInImage()) [[unlikely]]
        return { };
    std::optional<uint32_t> entry = findOtherKey(nullptr, normalizeMapKey(key));
    return entry ? Lookup { QuickLookup::Found, *entry } : Lookup { QuickLookup::Absent, 0 };
}

ALWAYS_INLINE bool CompactTable::hasStoredKey(JSValue key) const
{
    if (key.isString()) {
        const StringImpl* impl = asString(key)->tryGetValueImpl();
        unsigned hash = impl->existingHash();
        return findWithHash(hash, [&](uint32_t entry) ALWAYS_INLINE_LAMBDA {
            const StringImpl* other = stringImplOrNull(uncheckedKeyAt(entry));
            return other && (other == impl || (other->existingHash() == hash && equal(other, impl)));
        }).has_value();
    }
    if (key.isHeapBigInt())
        return findOtherKey(nullptr, key).has_value();
    unsigned hash = hashOfKeyBits(JSValue::encode(key));
    if (keyWidth() == Width::Wide) {
        EncodedJSValue word = JSValue::encode(key);
        const EncodedJSValue* keys = at<EncodedJSValue>(offsetOfKeys());
        return findWithHash(hash, [&](uint32_t entry) ALWAYS_INLINE_LAMBDA {
            return keys[entry] == word;
        }).has_value();
    }
    if (!canHold(vm(), Width::Narrow, key))
        return false;
    uint32_t word = encodeNarrow(key);
    const uint32_t* keys = at<uint32_t>(offsetOfKeys());
    return findWithHash(hash, [&](uint32_t entry) ALWAYS_INLINE_LAMBDA {
        return keys[entry] == word;
    }).has_value();
}

bool CompactTable::canCompareKeys(JSSet* set, JSSet* other)
{
    auto isInHeap = [](JSSet* asked) {
        return asked->hasCompactStorage() && !tableOf(asked)->isInImage();
    };
    return isInHeap(set) && isInHeap(other);
}

bool CompactTable::hasAllKeys(JSSet* set, JSSet* other, KeyPresence presence)
{
    const CompactTable& table = *tableOf(set);
    const CompactTable& otherTable = *tableOf(other);
    for (uint32_t entry = 0; entry < table.m_used; ++entry) {
        JSValue key = table.uncheckedKeyAt(entry);
        if (key && otherTable.hasStoredKey(key) != (presence == KeyPresence::Present))
            return false;
    }
    return true;
}

CompactTable::Entries CompactTable::selectEntries(const CompactTable& other, KeyPresence presence) const
{
    Entries entries;
    for (uint32_t entry = 0; entry < m_used; ++entry) {
        JSValue key = uncheckedKeyAt(entry);
        if (key && other.hasStoredKey(key) == (presence == KeyPresence::Present))
            entries.append(entry);
    }
    return entries;
}

JSSet* CompactTable::tryCreateSetOfEntries(JSGlobalObject* globalObject, const CompactTable& first, std::span<const uint32_t> entriesOfFirst, const CompactTable& second, std::span<const uint32_t> entriesOfSecond)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSSet* set = JSSet::create(vm, globalObject->setStructure());
    size_t count = entriesOfFirst.size() + entriesOfSecond.size();
    if (!count)
        return set;
    if (count > maxCapacity) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }
    bool isWide = (!entriesOfFirst.empty() && first.keyWidth() == Width::Wide) || (!entriesOfSecond.empty() && second.keyWidth() == Width::Wide);
    CompactTable* table = tryCreate(globalObject, isWide ? Width::Wide : Width::Narrow, Width::None, static_cast<uint32_t>(count));
    RETURN_IF_EXCEPTION(scope, nullptr);
    uint32_t used = 0;
    for (uint32_t entry : entriesOfFirst)
        table->setKey(used++, first.uncheckedKeyAt(entry));
    for (uint32_t entry : entriesOfSecond)
        table->setKey(used++, second.uncheckedKeyAt(entry));
    table->fillIndex(used);
    WTF::storeStoreFence();
    table->m_used = used;
    table->m_alive = used;
    vm.writeBarrier(table);
    setStorage(vm, set, table);
    return set;
}

JSSet* CompactTable::trySelectKeys(JSGlobalObject* globalObject, JSSet* set, JSSet* other, KeyPresence presence)
{
    const CompactTable& table = *tableOf(set);
    auto entries = table.selectEntries(*tableOf(other), presence);
    return tryCreateSetOfEntries(globalObject, table, entries.span(), table, { });
}

JSSet* CompactTable::trySubtractBothWays(JSGlobalObject* globalObject, JSSet* set, JSSet* other)
{
    const CompactTable& table = *tableOf(set);
    const CompactTable& otherTable = *tableOf(other);
    auto entries = table.selectEntries(otherTable, KeyPresence::Absent);
    auto entriesOfOther = otherTable.selectEntries(table, KeyPresence::Absent);
    return tryCreateSetOfEntries(globalObject, table, entries.span(), otherTable, entriesOfOther.span());
}

CompactTable::KeysCopied CompactTable::tryCopyKeys(JSCell* storage, std::span<EncodedJSValue> copies)
{
    auto* table = uncheckedDowncast<CompactTable>(storage);
    if (!table->isLive() || table->isInImage() || table->m_alive != copies.size())
        return KeysCopied::None;
    uint32_t used = table->m_used;
    if (used)
        table->m_keysShiftAndFlags |= wasWalked;
    EncodedJSValue* copy = copies.data();
    EncodedJSValue* const end = copy + copies.size();
    bool areInt32s = true;
    auto copyEach = [&](auto keyAt) ALWAYS_INLINE_LAMBDA {
        EncodedJSValue* next = copy;
        bool seenInt32sAlone = true;
        for (uint32_t entry = 0; entry < used; ++entry) {
            JSValue key = keyAt(entry);
            if (!key)
                continue;
            RELEASE_ASSERT(next != end);
            seenInt32sAlone &= key.isInt32();
            *next++ = JSValue::encode(key);
        }
        copy = next;
        areInt32s = seenInt32sAlone;
    };
    if (table->m_keysShiftAndFlags & keysAreWide)
        copyEach([keys = table->at<EncodedJSValue>(table->offsetOfKeys())](uint32_t entry) ALWAYS_INLINE_LAMBDA { return JSValue::decode(keys[entry]); });
    else
        copyEach([table, keys = table->at<uint32_t>(table->offsetOfKeys())](uint32_t entry) ALWAYS_INLINE_LAMBDA { return table->decodeNarrow(keys[entry]); });
    RELEASE_ASSERT(copy == end);
    return areInt32s ? KeysCopied::Int32s : KeysCopied::Values;
}

JSSet* CompactTable::tryUnite(JSGlobalObject* globalObject, JSSet* set, JSSet* other)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    const CompactTable& table = *tableOf(set);
    const CompactTable& otherTable = *tableOf(other);
    auto added = otherTable.selectEntries(table, KeyPresence::Absent);
    if (added.isEmpty())
        RELEASE_AND_RETURN(scope, set->clone(globalObject, vm, globalObject->setStructure()));
    uint64_t count = static_cast<uint64_t>(table.m_alive) + added.size();
    if (count > maxCapacity) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }
    Width width = table.keyWidth() == Width::Wide ? Width::Wide : otherTable.keyWidth();
    JSSet* result = JSSet::create(vm, globalObject->setStructure());
    CompactTable* copy = table.tryCopyWithWidths(globalObject, width, Width::None, static_cast<uint32_t>(count));
    RETURN_IF_EXCEPTION(scope, nullptr);
    for (uint32_t entry : added) {
        JSValue key = otherTable.uncheckedKeyAt(entry);
        copy->append(vm, key, hashOfStoredKey(key), JSValue());
    }
    setStorage(vm, result, copy);
    return result;
}

static ALWAYS_INLINE bool holdsSameText(uintptr_t cageBase, uint32_t narrowKey, const StringImpl* impl, unsigned hash)
{
    const StringImpl* other = uncheckedDowncast<JSString>(MarkedBlockCage::decode(cageBase, narrowKey))->tryGetValueImpl();
    return other == impl || (other->existingHash() == hash && equal(other, impl));
}

static ALWAYS_INLINE bool isResolvedString(JSValue value)
{
    return value && value.isString() && !asString(value)->isRope();
}

static NEVER_INLINE bool resolveIfRope(JSGlobalObject* globalObject, JSValue value)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    if (!value || !value.isString())
        return false;
    scope.release();
    asString(value)->value(globalObject);
    return true;
}

static NEVER_INLINE bool gatherDistinctStrings(JSGlobalObject* globalObject, uintptr_t cageBase, std::span<const WriteBarrier<Unknown>> strings, uint32_t* keys, uint64_t& tags, uint32_t& used)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    for (auto& string : strings) {
        JSValue value = string.get();
        if (!isResolvedString(value)) [[unlikely]] {
            bool isString = resolveIfRope(globalObject, value);
            RETURN_IF_EXCEPTION(scope, false);
            if (!isString)
                return false;
        }
        const StringImpl* impl = asString(value)->tryGetValueImpl();
        unsigned hash = impl->hash();
        bool isPresent = CompactTable::probeIndex<CompactTable::SlotKind::Tag>(reinterpret_cast<const uint8_t*>(&tags), 0, used, hash, [&](uint32_t entry) {
            return holdsSameText(cageBase, keys[entry], impl, hash);
        }).has_value();
        if (isPresent)
            continue;
        keys[used] = MarkedBlockCage::encode(cageBase, asString(value));
        tags |= static_cast<uint64_t>(hash >> CompactTable::tagShiftOfTags) << (used * 8);
        ++used;
    }
    return true;
}

template<CompactTable::SlotKind kind>
uint32_t CompactTable::fillWithHashedStrings(uintptr_t cageBase, std::span<const WriteBarrier<Unknown>> strings)
{
    uint8_t* index = at<uint8_t>(offsetOfIndex());
    uint32_t* keys = at<uint32_t>(offsetOfKeys());
    uint32_t used = 0;
    for (auto& string : strings) {
        JSString* key = asString(string.get());
        const StringImpl* impl = key->tryGetValueImpl();
        unsigned hash = impl->existingHash();
        bool isPresent = !!probeIndex<kind>(index, indexBits(), used, hash, [&](uint32_t entry) ALWAYS_INLINE_LAMBDA {
            return holdsSameText(cageBase, keys[entry], impl, hash);
        });
        if (isPresent)
            continue;
        insertIntoIndex<kind>(index, indexBits(), used, hash);
        keys[used++] = MarkedBlockCage::encode(cageBase, key);
    }
    return used;
}

JSSet* CompactTable::tryCreateSetOfStrings(JSGlobalObject* globalObject, std::span<const WriteBarrier<Unknown>> values)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    Instance& instance = *Instance::of(globalObject);
    const WriteBarrier<Unknown>* strings = values.data();
    size_t length = values.size();
    if (!length || length > maxCapacity || instance.options().useWideReferences()) [[unlikely]]
        return nullptr;
    uintptr_t cageBase = instance.cellCageBase;

    CompactTable* table;
    if (length <= maxCapacityWithTags) {
        std::array<uint32_t, maxCapacityWithTags> storage { };
        uint32_t* keys = storage.data();
        constexpr uint64_t onesInBytes = 0x0101010101010101ull;
        uint64_t tags = 0;
        uint64_t occupiedTagBits = 0;
        size_t i = 0;
        for (; i < length; ++i) {
            JSValue value = strings[i].get();
            if (!isResolvedString(value)) [[unlikely]] {
                bool isString = resolveIfRope(globalObject, value);
                RETURN_IF_EXCEPTION(scope, nullptr);
                if (!isString)
                    return nullptr;
            }
            const StringImpl* impl = asString(value)->tryGetValueImpl();
            if (!impl->hasHash()) [[unlikely]]
                break;
            uint64_t tag = impl->existingHash() >> tagShiftOfTags;
            uint64_t difference = tags ^ tag * onesInBytes;
            if ((difference - onesInBytes) & ~difference & occupiedTagBits) [[unlikely]]
                break;
            keys[i] = MarkedBlockCage::encode(cageBase, asString(value));
            tags |= tag << (i * 8);
            occupiedTagBits = occupiedTagBits << 8 | 0x80;
        }
        uint32_t used = i;
        if (i < length) [[unlikely]] {
            bool areStrings = gatherDistinctStrings(globalObject, cageBase, { strings + i, length - i }, keys, tags, used);
            RETURN_IF_EXCEPTION(scope, nullptr);
            if (!areStrings)
                return nullptr;
        }
        static_assert(initialCapacity * 2 == maxCapacityWithTags && sizeof(storage) == 4 * sizeof(uint64_t) && !(initialSize(Width::Narrow, Width::None) % MarkedSpace::sizeStep) && !(initialCapacity * sizeof(uint32_t) % MarkedSpace::sizeStep));
        bool isInitialSize = used <= initialCapacity;
        size_t size = isInitialSize ? initialSize(Width::Narrow, Width::None) : initialSize(Width::Narrow, Width::None) + initialCapacity * sizeof(uint32_t);
        table = new (NotNull, allocateCell<CompactTable>(vm, size)) CompactTable(vm, structureOf(vm));
        table->m_used = used;
        table->m_alive = used;
        table->m_capacity = isInitialSize ? initialCapacity : maxCapacityWithTags;
        table->m_keysShiftAndFlags = keysShiftWithTags;
        table->m_valueWidth = Width::None;
        *table->at<uint64_t>(offsetOfIndex()) = tags;
        memcpy(table->at<uint8_t>(offsetOfIndex() + maxCapacityWithTags), keys, initialCapacity * sizeof(uint32_t));
        if (!isInitialSize)
            memcpy(table->at<uint8_t>(offsetOfIndex() + maxCapacityWithTags + initialCapacity * sizeof(uint32_t)), keys + initialCapacity, initialCapacity * sizeof(uint32_t));
        table->finishCreation(vm);
    } else {
        for (size_t i = 0; i < length; ++i) {
            JSValue value = strings[i].get();
            if (!isResolvedString(value)) [[unlikely]] {
                bool isString = resolveIfRope(globalObject, value);
                RETURN_IF_EXCEPTION(scope, nullptr);
                if (!isString)
                    return nullptr;
            }
            asString(value)->tryGetValueImpl()->hash();
        }
        table = tryCreate(globalObject, Width::Narrow, Width::None, length);
        RETURN_IF_EXCEPTION(scope, nullptr);
        uint32_t used = withSlotKind(table->slotKind(), [&](auto kind) -> uint32_t {
            if constexpr (kind() == SlotKind::Tag)
                RELEASE_ASSERT_NOT_REACHED();
            else
                return table->fillWithHashedStrings<kind()>(cageBase, values);
        });
        WTF::storeStoreFence();
        table->m_used = used;
        table->m_alive = used;
    }
    JSSet* set = JSSet::create(vm, globalObject->setStructure());
    set->m_storage.setWithoutWriteBarrier(table);
    vm.mutatorFence();
    return set;
}

template<CompactTable::SlotKind kind>
uint32_t CompactTable::fillWithNumbers(std::span<const EncodedJSValue> numbers)
{
    uint8_t* index = at<uint8_t>(offsetOfIndex());
    EncodedJSValue* keys = at<EncodedJSValue>(offsetOfKeys());
    unsigned indexBits = this->indexBits();
    uint32_t used = 0;
    for (EncodedJSValue number : numbers) {
        unsigned hash = hashOfKeyBits(number);
        bool isPresent = probeIndex<kind>(index, indexBits, used, hash, [&](uint32_t entry) ALWAYS_INLINE_LAMBDA {
            return keys[entry] == number;
        }).has_value();
        if (isPresent)
            continue;
        keys[used] = number;
        insertIntoIndex<kind>(index, indexBits, used, hash);
        ++used;
    }
    return used;
}

static ALWAYS_INLINE bool isIdentity(JSValue value)
{
    return value && (value.isCell() ? value.isObject() || value.isSymbol() : value.isUndefinedOrNull() || value.isBoolean());
}

template<CompactTable::SlotKind kind>
uint32_t CompactTable::fillWithIdentities(uintptr_t cageBase, std::span<const WriteBarrier<Unknown>> identities)
{
    uint8_t* index = at<uint8_t>(offsetOfIndex());
    uint32_t* keys = at<uint32_t>(offsetOfKeys());
    unsigned indexBits = this->indexBits();
    uint32_t used = 0;
    for (auto& identity : identities) {
        JSValue value = identity.get();
        uint32_t key = value.isCell() ? MarkedBlockCage::encode(cageBase, value.asCell()) : static_cast<uint32_t>(JSValue::encode(value));
        unsigned hash = hashOfKeyBits(JSValue::encode(value));
        bool isPresent = probeIndex<kind>(index, indexBits, used, hash, [&](uint32_t entry) ALWAYS_INLINE_LAMBDA {
            return keys[entry] == key;
        }).has_value();
        if (isPresent)
            continue;
        keys[used] = key;
        insertIntoIndex<kind>(index, indexBits, used, hash);
        ++used;
    }
    return used;
}

JSSet* CompactTable::tryCreateSetOfIdentities(JSGlobalObject* globalObject, std::span<const WriteBarrier<Unknown>> values)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    Instance& instance = *Instance::of(globalObject);
    uint32_t length = values.size();
    if (values.size() > maxCapacity || instance.options().useWideReferences()) [[unlikely]]
        return nullptr;
    for (auto& value : values) {
        if (!isIdentity(value.get()) || !canHold(vm, Width::Narrow, value.get()))
            return nullptr;
    }
    CompactTable* table = tryCreate(globalObject, Width::Narrow, Width::None, length);
    RETURN_IF_EXCEPTION(scope, nullptr);
    uint32_t used = withSlotKind(table->slotKind(), [&](auto kind) {
        return table->fillWithIdentities<kind()>(instance.cellCageBase, values);
    });
    WTF::storeStoreFence();
    table->m_used = used;
    table->m_alive = used;
    if (length > maxCapacityWithShortSlots && used < length / 4) {
        table = table->tryCopyWithWidths(globalObject, Width::Narrow, Width::None, used + 1);
        RETURN_IF_EXCEPTION(scope, nullptr);
    }

    JSSet* set = JSSet::create(vm, globalObject->setStructure());
    set->m_storage.setWithoutWriteBarrier(table);
    vm.mutatorFence();
    return set;
}

JSSet* CompactTable::tryCreateSetOfNumbers(JSGlobalObject* globalObject, JSArray* list)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    const Butterfly* butterfly = list->butterfly();
    unsigned length = butterfly->publicLength();
    if (!length || length > maxCapacity) [[unlikely]]
        return nullptr;

    Vector<EncodedJSValue, 32, CrashOnOverflow, 16, ValuesMalloc> numbers(length);
    switch (list->indexingType() & IndexingShapeMask) {
    case Int32Shape:
        for (unsigned i = 0; i < length; ++i) {
            JSValue element = butterfly->contiguousInt32().at(list, i).get();
            if (!element) [[unlikely]]
                return nullptr;
            numbers[i] = JSValue::encode(element);
        }
        break;
    case DoubleShape:
        for (unsigned i = 0; i < length; ++i) {
            double element = butterfly->contiguousDouble().at(list, i);
            if (element != element) [[unlikely]]
                return nullptr;
            numbers[i] = JSValue::encode(normalizeMapKey(JSValue(JSValue::EncodeAsDouble, element)));
        }
        break;
    default:
        return nullptr;
    }

    CompactTable* table = tryCreate(globalObject, Width::Wide, Width::None, length);
    RETURN_IF_EXCEPTION(scope, nullptr);
    uint32_t used = withSlotKind(table->slotKind(), [&](auto kind) {
        return table->fillWithNumbers<kind()>(numbers.span());
    });
    WTF::storeStoreFence();
    table->m_used = used;
    table->m_alive = used;
    if (length > maxCapacityWithShortSlots && used < length / 4) {
        table = table->tryCopyWithWidths(globalObject, Width::Wide, Width::None, used + 1);
        RETURN_IF_EXCEPTION(scope, nullptr);
    }

    JSSet* set = JSSet::create(vm, globalObject->setStructure());
    set->m_storage.setWithoutWriteBarrier(table);
    vm.mutatorFence();
    return set;
}

static ALWAYS_INLINE const WriteBarrier<Unknown>* elementsOfOrdinaryPair(JSGlobalObject* globalObject, JSValue value)
{
    JSArray* pair = value && value.isCell() ? dynamicDowncast<JSArray>(value.asCell()) : nullptr;
    if (!pair || (pair->indexingType() & IndexingShapeMask) != ContiguousShape || pair->butterfly()->publicLength() < 2 || !globalObject->isOriginalArrayStructure(pair->structure()))
        return nullptr;
    const WriteBarrier<Unknown>* elements = pair->butterfly()->contiguous().data();
    return elements[0] && elements[1] ? elements : nullptr;
}

template<CompactTable::SlotKind kind>
uint32_t CompactTable::fillWithPairsOfHashedStrings(uintptr_t cageBase, std::span<const WriteBarrier<Unknown>> pairs)
{
    uint8_t* index = at<uint8_t>(offsetOfIndex());
    uint32_t* keys = at<uint32_t>(offsetOfKeys());
    bool hasNarrowValues = m_valueWidth == Width::Narrow;
    uint32_t* narrowValues = at<uint32_t>(offsetOfValues());
    EncodedJSValue* wideValues = at<EncodedJSValue>(offsetOfValues());
    unsigned indexBits = this->indexBits();
    uint32_t used = 0;
    for (auto& pair : pairs) {
        const WriteBarrier<Unknown>* elements = asArray(pair.get())->butterfly()->contiguous().data();
        JSString* key = asString(elements[0].get());
        const StringImpl* impl = key->tryGetValueImpl();
        unsigned hash = impl->existingHash();
        std::optional<uint32_t> entry = probeIndex<kind>(index, indexBits, used, hash, [&](uint32_t candidate) ALWAYS_INLINE_LAMBDA {
            return holdsSameText(cageBase, keys[candidate], impl, hash);
        });
        if (!entry) {
            entry = used++;
            keys[*entry] = MarkedBlockCage::encode(cageBase, key);
            insertIntoIndex<kind>(index, indexBits, *entry, hash);
        }
        JSValue value = elements[1].get();
        if (hasNarrowValues)
            narrowValues[*entry] = value.isCell() ? MarkedBlockCage::encode(cageBase, value.asCell()) : static_cast<uint32_t>(JSValue::encode(value));
        else
            wideValues[*entry] = JSValue::encode(value);
    }
    return used;
}

JSMap* CompactTable::tryCreateMapOfStringKeys(JSGlobalObject* globalObject, JSArray* list)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    Instance& instance = *Instance::of(globalObject);
    std::span<const WriteBarrier<Unknown>> pairs { list->butterfly()->contiguous().data(), list->butterfly()->publicLength() };
    if (pairs.empty() || pairs.size() > maxCapacity || instance.options().useWideReferences()) [[unlikely]]
        return nullptr;

    Width valueWidth = Width::Narrow;
    for (auto& pair : pairs) {
        const WriteBarrier<Unknown>* elements = elementsOfOrdinaryPair(globalObject, pair.get());
        if (!elements || !isResolvedString(elements[0].get()) || !narrowColumnHolds(elements[0].get()))
            return nullptr;
        asString(elements[0].get())->tryGetValueImpl()->hash();
        if (!narrowColumnHolds(elements[1].get()))
            valueWidth = Width::Wide;
    }

    CompactTable* table = tryCreate(globalObject, Width::Narrow, valueWidth, pairs.size());
    RETURN_IF_EXCEPTION(scope, nullptr);
    uintptr_t cageBase = instance.cellCageBase;
    uint32_t used = withSlotKind(table->slotKind(), [&](auto kind) {
        return table->fillWithPairsOfHashedStrings<kind()>(cageBase, pairs);
    });
    WTF::storeStoreFence();
    table->m_used = used;
    table->m_alive = used;
    ensureStillAliveHere(list);

    JSMap* map = JSMap::create(vm, globalObject->mapStructure());
    map->m_storage.setWithoutWriteBarrier(table);
    vm.mutatorFence();
    return map;
}

template<typename CharacterType>
static NEVER_INLINE CompactTable::Lookup tryFindPartsQuickly(VM& vm, CompactTable* table, JSRopeString* rope)
{
    using QuickLookup = CompactTable::QuickLookup;
    [[clang::uninitialized]] std::array<CharacterType, JSString::maxLengthForOnStackResolve> buffer;
    std::span<CharacterType> written = std::span { buffer }.first(rope->length());
    rope->JSString::resolveToBuffer(written);
    std::span<const CharacterType> text = written;
    unsigned hash = StringHasher::computeHashAndMaskTop8Bits(text);
    CompactTable::Lookup lookup = table->tryFindCharactersQuickly(text, hash);
    if (lookup.result == QuickLookup::Found) {
        if (tryShareCharactersOfEqual(rope, *asString(table->uncheckedKeyAt(lookup.entry))->tryGetValueImpl()))
            return lookup;
    }
    RefPtr<StringImpl> impl;
    if constexpr (std::is_same_v<CharacterType, Latin1Character>)
        impl = StringImpl::tryCreate(text, hash);
    else {
        std::span<char16_t> copy;
        impl = StringImpl::tryCreateUninitialized(text.size(), copy);
        if (impl)
            StringImpl::copyCharacters(copy, text);
    }
    if (impl) {
        size_t cost = impl->cost();
        rope->resolveBySharing(*impl);
        vm.heap.reportExtraMemoryAllocated(rope, cost);
    }
    return lookup;
}

static ALWAYS_INLINE CompactTable::Lookup tryFindRopeOfPartsQuickly(VM& vm, CompactTable* table, JSValue key)
{
    if (!table->answersByCharacters() || !key.isString() || !asString(key)->isRope() || asString(key)->isSubstring() || asString(key)->length() > JSString::maxLengthForOnStackResolve)
        return { };
    auto* rope = uncheckedDowncast<JSRopeString>(asString(key));
    return rope->is8Bit() ? tryFindPartsQuickly<Latin1Character>(vm, table, rope) : tryFindPartsQuickly<char16_t>(vm, table, rope);
}

static ALWAYS_INLINE CompactTable::QuickLookup tryFindSubstringQuickly(JSObject* collection, JSValue key, bool isMembershipTest, JSValue& value)
{
    using QuickLookup = CompactTable::QuickLookup;
    if (!key.isString() || !asString(key)->isSubstring())
        return QuickLookup::Unknown;
    CompactTable* table = CompactTable::tableOf(collection);
    if (!table)
        return QuickLookup::Absent;
    auto* rope = uncheckedDowncast<JSRopeString>(asString(key));
    size_t length = rope->length();
    size_t offset = rope->substringOffset();
    const StringImpl* baseImpl = rope->substringBase()->tryGetValueImpl();
    ASSERT(baseImpl);
    auto find = [&]<typename CharacterType>(std::span<const CharacterType> text) ALWAYS_INLINE_LAMBDA {
        unsigned hash = rope->hashOfSubstring() & CompactTable::hashMask;
        const bool isHashed = hash;
        if (!isHashed)
            hash = StringHasher::computeHashAndMaskTop8Bits(text);
        const bool keepsHash = keepsHashInsteadOfCharacters(rope, hash);
        if (keepsHash && !isHashed)
            rope->setHashOfSubstring(hash);
        if (table->isInImage())
            return table->tryFindSubstringInImage(rope, text, hash, isMembershipTest, value);
        auto lookup = table->tryFindCharactersQuickly(text, hash);
        if (lookup.result == QuickLookup::Found) {
            value = table->valueAt(lookup.entry);
            if (!isMembershipTest || !keepsHash)
                tryShareCharactersOfEqual(rope, *asString(table->uncheckedKeyAt(lookup.entry))->tryGetValueImpl());
            else
                recordSubstringHit(rope);
        } else if (lookup.result == QuickLookup::Absent && !keepsHash) {
            rope->resolveBySharing(StringImpl::createSubstringSharingImpl(const_cast<StringImpl&>(*baseImpl), offset, length, hash).get());
        }
        return lookup.result;
    };
    return baseImpl->is8Bit() ? find(baseImpl->span8().subspan(offset, length)) : find(baseImpl->span16().subspan(offset, length));
}

template<Entry entry>
static NEVER_INLINE OperationReturnType<EncodedJSValue> JIT_OPERATION_ATTRIBUTES findInCollectionGeneric(Instance* instance, JSCell* collection, EncodedJSValue lookupKey)
{
    AOT_OPERATION_BEGIN(instance, entry);
    CompactTable* table = CompactTable::tableOf(asObject(collection));
    std::optional<uint32_t> found;
    bool stubComparesCellOfKey = JSValue::decode(lookupKey).isString() && !asString(JSValue::decode(lookupKey))->isRope();
    if (table) {
        CompactTable::Lookup quick = tryFindRopeOfPartsQuickly(vm, table, JSValue::decode(lookupKey));
        if (quick.result == CompactTable::QuickLookup::Unknown)
            found = table->find(globalObject, JSValue::decode(lookupKey));
        else if (quick.result == CompactTable::QuickLookup::Found)
            found = quick.entry;
    }
    OPERATION_RETURN_IF_EXCEPTION(scope, encodedJSValue());
    if (found && stubComparesCellOfKey && table->isInImage()) {
        table->keyAt(*found);
        OPERATION_RETURN_IF_EXCEPTION(scope, encodedJSValue());
    }
    if constexpr (entry == Entry::operationAOTMapGet)
        OPERATION_RETURN(scope, JSValue::encode(found ? table->valueAt(*found) : jsUndefined()));
    else
        OPERATION_RETURN(scope, JSValue::encode(jsBoolean(!!found)));
}

static ALWAYS_INLINE std::optional<uint32_t> findBigInt(Instance* instance, CompactTable* table, JSValue key)
{
    return table ? table->find(instance->globalObject, key) : std::nullopt;
}

JSC_DEFINE_JIT_OPERATION(operationAOTMapGet, EncodedJSValue, (Instance* instance, JSCell* map, EncodedJSValue lookupKey))
{
    if (JSValue key = JSValue::decode(lookupKey); key.isHeapBigInt()) {
        CompactTable* table = CompactTable::tableOf(asObject(map));
        std::optional<uint32_t> found = findBigInt(instance, table, key);
        return { JSValue::encode(found ? table->valueAt(*found) : jsUndefined()), nullptr };
    }
    JSValue value;
    switch (tryFindSubstringQuickly(uncheckedDowncast<JSMap>(map), JSValue::decode(lookupKey), false, value)) {
    case CompactTable::QuickLookup::Found:
        return { JSValue::encode(value), nullptr };
    case CompactTable::QuickLookup::Absent:
        return { JSValue::encode(jsUndefined()), nullptr };
    case CompactTable::QuickLookup::Unknown:
        break;
    }
    [[clang::musttail]] return findInCollectionGeneric<Entry::operationAOTMapGet>(instance, map, lookupKey);
}

JSC_DEFINE_JIT_OPERATION(operationAOTMapHas, EncodedJSValue, (Instance* instance, JSCell* map, EncodedJSValue lookupKey))
{
    if (JSValue key = JSValue::decode(lookupKey); key.isHeapBigInt())
        return { JSValue::encode(jsBoolean(findBigInt(instance, CompactTable::tableOf(asObject(map)), key).has_value())), nullptr };
    JSValue value;
    if (auto lookup = tryFindSubstringQuickly(asObject(map), JSValue::decode(lookupKey), true, value); lookup != CompactTable::QuickLookup::Unknown)
        return { JSValue::encode(jsBoolean(lookup == CompactTable::QuickLookup::Found)), nullptr };
    [[clang::musttail]] return findInCollectionGeneric<Entry::operationAOTMapHas>(instance, map, lookupKey);
}

template<typename CharacterType>
ALWAYS_INLINE int64_t CompactTable::placeOfValueUnder(std::span<const CharacterType> characters) const
{
    if (!hasNarrowKeys() || m_valueWidth == Width::None)
        return placeInMapThatIsNotTold;
    unsigned hash = RapidHash::computeHashAndMaskTop8Bits<CharacterType>(characters);
    uintptr_t base = cageBaseOf(this);
    size_t offsetOfKeys = this->offsetOfKeys();
    const uint32_t* keys = at<uint32_t>(offsetOfKeys);
    auto matches = [&](uint32_t entry) ALWAYS_INLINE_LAMBDA {
        const StringImpl* impl = stringKeyOrNull(base, keys[entry]);
        return impl && impl->existingHash() == hash && equalsCharacters(*impl, characters);
    };
    std::optional<uint32_t> found = withSlotKind(slotKind(), [&](auto kind) ALWAYS_INLINE_LAMBDA {
        return probeIndex<kind()>(at<uint8_t>(offsetOfIndex()), indexBits(), m_used, hash, matches);
    });
    if (!found)
        return placeOfAbsentKeyInMap;
    size_t offsetOfValues = offsetOfKeys + static_cast<size_t>(m_capacity) * sizeof(uint32_t);
    if (m_valueWidth == Width::Wide)
        return static_cast<int64_t>(offsetOfValues + static_cast<size_t>(*found) * sizeof(EncodedJSValue));
    return static_cast<int64_t>(offsetOfValues + static_cast<size_t>(*found) * sizeof(uint32_t)) | placeInMapHoldsNarrowValue;
}

template<typename CharacterType>
static ALWAYS_INLINE int64_t findCharactersInMap(JSCell* map, const CharacterType* characters, uint32_t length)
{
    CompactTable* table = CompactTable::tableOf(asObject(map));
    return table ? table->placeOfValueUnder(std::span<const CharacterType> { characters, length }) : placeOfAbsentKeyInMap;
}

JSC_DEFINE_NOEXCEPT_JIT_OPERATION(operationAOTFindCharacters8InMap, int64_t, (JSCell* map, const Latin1Character* characters, uint32_t length))
{
    return findCharactersInMap(map, characters, length);
}

JSC_DEFINE_NOEXCEPT_JIT_OPERATION(operationAOTFindCharacters16InMap, int64_t, (JSCell* map, const char16_t* characters, uint32_t length))
{
    return findCharactersInMap(map, characters, length);
}

template<typename Collection>
static ALWAYS_INLINE void addToCollection(JSGlobalObject* globalObject, Collection* collection, JSValue key, JSValue value)
{
    if (key.isString() && asString(key)->isRope() && collection->hasCompactStorage()) {
        CompactTable::add(globalObject, collection, key, value);
        return;
    }
    collection->add(globalObject, key, value);
}

JSC_DEFINE_JIT_OPERATION(operationAOTMapSet, EncodedJSValue, (Instance* instance, JSCell* map, EncodedJSValue lookupKey, EncodedJSValue value))
{
    AOT_OPERATION_BEGIN(instance, Entry::operationAOTMapSet);
    instance->allocation.compactTableGrowthPlans = CompactTable::growthPlans();
    addToCollection(globalObject, uncheckedDowncast<JSMap>(map), JSValue::decode(lookupKey), JSValue::decode(value));
    OPERATION_RETURN(scope, JSValue::encode(map));
}

JSC_DEFINE_JIT_OPERATION(operationAOTSetAdd, EncodedJSValue, (Instance* instance, JSCell* set, EncodedJSValue lookupKey))
{
    AOT_OPERATION_BEGIN(instance, Entry::operationAOTSetAdd);
    instance->allocation.compactTableGrowthPlans = CompactTable::growthPlans();
    addToCollection(globalObject, uncheckedDowncast<JSSet>(set), JSValue::decode(lookupKey), { });
    OPERATION_RETURN(scope, JSValue::encode(set));
}

JSC_DEFINE_JIT_OPERATION(operationAOTWeakMapSet, EncodedJSValue, (Instance* instance, JSCell* map, JSCell* lookupKey, EncodedJSValue value))
{
    AOT_OPERATION_BEGIN(instance, Entry::operationAOTWeakMapSet);
    uncheckedDowncast<JSWeakMap>(map)->set(vm, lookupKey, JSValue::decode(value));
    OPERATION_RETURN(scope, JSValue::encode(map));
}

JSC_DEFINE_JIT_OPERATION(operationAOTWeakSetAdd, EncodedJSValue, (Instance* instance, JSCell* set, JSCell* lookupKey))
{
    AOT_OPERATION_BEGIN(instance, Entry::operationAOTWeakSetAdd);
    uncheckedDowncast<JSWeakSet>(set)->add(vm, lookupKey);
    OPERATION_RETURN(scope, JSValue::encode(set));
}

template<typename Visitor>
void CompactTable::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    Base::visitChildren(cell, visitor);
    visitFields(uncheckedDowncast<CompactTable>(cell), visitor);
}

DEFINE_VISIT_CHILDREN(CompactTable);

} } // namespace JSC::AOT

namespace JSC {
namespace AOT::CompactStorage {

JSCell* tryCreate(JSGlobalObject* globalObject, bool hasValues)
{
    using Width = CompactTable::Width;
    RELEASE_ASSERT(!Options::useJIT());
    VM& vm = globalObject->vm();
    Width width = vm.aotState().image->header().options.useWideReferences() ? Width::Wide : Width::Narrow;
    CompactTable::ensureInitialTableAllocators(vm);
    return CompactTable::tryCreate(globalObject, width, hasValues ? width : Width::None, CompactTable::initialCapacity);
}

JSCell* tryCreateForFirstEntry(JSGlobalObject* globalObject, JSObject* owner, bool hasValues, JSValue key, JSValue value)
{
    RELEASE_ASSERT(!Options::useJIT());
    if (CompactTable::deletedPrefixOf(owner) <= CompactTable::maxCapacityWithTags)
        CompactTable::ensureInitialTableAllocators(globalObject->vm());
    return CompactTable::tryCreateForFirstEntry(globalObject, owner, hasValues, key, value);
}

JSCell* copy(JSGlobalObject* globalObject, JSCell* storage)
{
    return uncheckedDowncast<CompactTable>(storage)->tryCopy(globalObject);
}

bool has(JSGlobalObject* globalObject, JSCell* storage, JSValue key)
{
    return uncheckedDowncast<CompactTable>(storage)->find(globalObject, key).has_value();
}

JSValue find(JSGlobalObject* globalObject, JSCell* storage, JSValue key)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* table = uncheckedDowncast<CompactTable>(storage);
    std::optional<uint32_t> entry = table->find(globalObject, key);
    RETURN_IF_EXCEPTION(scope, { });
    if (!entry)
        return { };
    return table->hasValues() ? table->valueAt(*entry) : table->keyAt(*entry);
}

static NEVER_INLINE bool tryAddCellToWideKeys(CompactTable* table, VM& vm, JSValue key, JSValue value)
{
    return table->tryAddCellToWideKeys(vm, key, value);
}

extern "C" EncodedJSValue SYSV_ABI llint_aot_collection_add(JSObject* collection, EncodedJSValue encodedKey, EncodedJSValue encodedValue)
{
    if (!static_cast<JSOrderedHashTable<MapTraits>*>(collection)->hasCompactStorage())
        return encodedJSValue();
    CompactTable* table = CompactTable::tableOf(collection);
    JSValue key = JSValue::decode(encodedKey);
    JSValue value = JSValue::decode(encodedValue);
    JSGlobalObject* globalObject = collection->realm();
    bool isAdded = key.isNumber() ? table->tryAddNumberQuickly(globalObject->vm(), normalizeMapKey(key), value)
        : table->answersByCharacters() ? table->tryAddQuickly(globalObject, key, value)
        : tryAddCellToWideKeys(table, globalObject->vm(), key, value);
    return isAdded ? JSValue::encode(collection) : encodedJSValue();
}

void add(JSGlobalObject* globalObject, JSObject* owner, JSCell* storage, JSValue key, JSValue value)
{
    VM& vm = globalObject->vm();
    ASSERT(CompactTable::tableOf(owner) == storage);
    auto* table = uncheckedDowncast<CompactTable>(storage);
    if (key.isNumber() ? table->tryAddNumberQuickly(vm, normalizeMapKey(key), value) : table->tryAddQuickly(globalObject, key, value) || table->tryAddCellToWideKeys(vm, key, value))
        return;
    auto scope = DECLARE_THROW_SCOPE(vm);
    bool isAdded = CompactTable::add(globalObject, owner, key, value);
    RETURN_IF_EXCEPTION(scope, void());
    RELEASE_ASSERT(isAdded);
}

bool remove(JSGlobalObject* globalObject, JSObject* owner, JSCell* storage, JSValue key)
{
    ASSERT_UNUSED(storage, CompactTable::tableOf(owner) == storage);
    return CompactTable::remove(globalObject, owner, key);
}

void clear(JSGlobalObject* globalObject, JSObject* owner, JSCell* storage)
{
    ASSERT_UNUSED(storage, CompactTable::tableOf(owner) == storage);
    CompactTable::clear(globalObject, owner);
}

uint32_t aliveEntryCount(JSCell* storage)
{
    return uncheckedDowncast<CompactTable>(storage)->size();
}

Position transitAndNext(VM& vm, JSCell* storage, uint32_t entry)
{
    return CompactTable::next(vm, storage, entry);
}

Position transitAndNext(VM& vm, JSObject* owner, JSCell* storage, uint32_t entry)
{
    uint32_t& deletedPrefix = CompactTable::deletedPrefixOf(owner);
    if (entry > deletedPrefix || storage != CompactTable::tableOf(owner))
        return CompactTable::next(vm, storage, entry);
    Position position = CompactTable::next(vm, storage, deletedPrefix);
    deletedPrefix = position.storage == storage ? position.entry : uncheckedDowncast<CompactTable>(storage)->used();
    return position;
}

void setIterationEntry(JSCell* storage, uint32_t entry)
{
    storage->vm().aotState().runtimeTable->setCompactTableIterationEntry(entry);
}

uint32_t iterationEntry(JSCell* storage)
{
    return storage->vm().aotState().runtimeTable->compactTableIterationEntry();
}

JSValue keyAt(JSCell* storage, uint32_t entry)
{
    return uncheckedDowncast<CompactTable>(storage)->keyAt(entry);
}

JSValue valueAt(JSCell* storage, uint32_t entry)
{
    return uncheckedDowncast<CompactTable>(storage)->valueAt(entry);
}

bool canCompareKeys(JSSet* set, JSSet* other)
{
    return CompactTable::canCompareKeys(set, other);
}

bool isSubset(JSSet* set, JSSet* other)
{
    return CompactTable::hasAllKeys(set, other, CompactTable::KeyPresence::Present);
}

bool isDisjoint(JSSet* set, JSSet* other)
{
    return CompactTable::hasAllKeys(set, other, CompactTable::KeyPresence::Absent);
}

JSSet* createIntersection(JSGlobalObject* globalObject, JSSet* set, JSSet* other)
{
    return CompactTable::trySelectKeys(globalObject, set, other, CompactTable::KeyPresence::Present);
}

JSSet* createDifference(JSGlobalObject* globalObject, JSSet* set, JSSet* other)
{
    return CompactTable::trySelectKeys(globalObject, set, other, CompactTable::KeyPresence::Absent);
}

JSSet* createUnion(JSGlobalObject* globalObject, JSSet* set, JSSet* other)
{
    return CompactTable::tryUnite(globalObject, set, other);
}

JSSet* createSymmetricDifference(JSGlobalObject* globalObject, JSSet* set, JSSet* other)
{
    return CompactTable::trySubtractBothWays(globalObject, set, other);
}

static ALWAYS_INLINE CompactTable::Lookup tryFindWithoutFrame(JSObject* collection, JSValue key)
{
    if (!static_cast<JSOrderedHashTable<MapTraits>*>(collection)->hasCompactStorage())
        return { };
    const CompactTable* table = CompactTable::tableOf(collection);
    return key.isString() ? table->tryFindQuickly(asString(key)) : table->tryFindNumberOrObject(key);
}

extern "C" EncodedJSValue SYSV_ABI llint_aot_map_get(JSObject* map, EncodedJSValue key)
{
    CompactTable::Lookup lookup = tryFindWithoutFrame(map, JSValue::decode(key));
    if (lookup.result == CompactTable::QuickLookup::Found)
        return JSValue::encode(CompactTable::tableOf(map)->valueAt(lookup.entry));
    return lookup.result == CompactTable::QuickLookup::Absent ? encodedJSUndefined() : encodedJSValue();
}

extern "C" EncodedJSValue SYSV_ABI llint_aot_collection_has(JSObject* collection, EncodedJSValue key)
{
    CompactTable::Lookup lookup = tryFindWithoutFrame(collection, JSValue::decode(key));
    return lookup.result == CompactTable::QuickLookup::Unknown ? encodedJSValue() : JSValue::encode(jsBoolean(lookup.result == CompactTable::QuickLookup::Found));
}

extern "C" EncodedJSValue SYSV_ABI llint_aot_remove_from_collection(JSObject* collection, EncodedJSValue key)
{
    CompactTable::Lookup lookup = tryFindWithoutFrame(collection, JSValue::decode(key));
    if (lookup.result == CompactTable::QuickLookup::Absent)
        return JSValue::encode(jsBoolean(false));
    bool isRemoved = lookup.result == CompactTable::QuickLookup::Found && CompactTable::tableOf(collection)->tryRemoveEntry(collection, lookup.entry);
    return isRemoved ? JSValue::encode(jsBoolean(true)) : encodedJSValue();
}

} // namespace AOT::CompactStorage
} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(AOT)
