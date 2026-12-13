#include "root.h"

#include "headers-handwritten.h"
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSMapInlines.h>
#include <JavaScriptCore/JSMapIterator.h>
#include <JavaScriptCore/JSSetInlines.h>
#include <JavaScriptCore/JSSetIterator.h>

extern "C" bool JSC__JSString__ownsItsCharacters(JSC::JSString*);

namespace Bun {

using namespace JSC;

extern "C" EncodedJSValue JSC__JSSet__create(JSGlobalObject* globalObject) { return JSValue::encode(JSSet::create(globalObject->vm(), globalObject->setStructure())); }

template<typename Traits>
static NEVER_INLINE bool addEntriesOneByOne(JSGlobalObject* globalObject, JSOrderedHashTable<Traits>* table, std::span<const EncodedJSValue> entries)
{
    constexpr size_t stride = Traits::hasValueData ? 2 : 1;
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    for (; entries.size() >= stride; skip(entries, stride)) {
        table->add(globalObject, JSValue::decode(entries[0]), JSValue::decode(entries[stride - 1]));
        RETURN_IF_EXCEPTION(scope, false);
    }
    return true;
}

// The collector knows of `entries`.
template<typename Traits>
static bool addEntries(JSGlobalObject* globalObject, JSOrderedHashTable<Traits>* table, std::span<const EncodedJSValue> entries)
{
    using Helper = JSOrderedHashTableHelper<Traits>;
    constexpr size_t stride = Traits::hasValueData ? 2 : 1;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    size_t count = entries.size() / stride;
    if (!count || count > IndexingHeader::maximumLength / 8 || table->storage() || vm.hasCompiledCode())
        RELEASE_AND_RETURN(scope, addEntriesOneByOne(globalObject, table, entries));
    unsigned capacity = Helper::InitialCapacity;
    while (Helper::dataCapacity(capacity) < count)
        capacity *= 2;
    auto* storage = Helper::tryCreate(globalObject, 0, 0, capacity);
    RETURN_IF_EXCEPTION(scope, false);
    unsigned start = Helper::dataTableStartIndex(capacity);
    unsigned next = start;
    for (size_t i = 0; i < count; ++i) {
        JSValue key = normalizeMapKey(JSValue::decode(entries[i * stride]));
        unsigned hash = jsMapHash(globalObject, vm, key);
        RETURN_IF_EXCEPTION(scope, false);
        auto found = Helper::find(globalObject, *storage, key, hash);
        RETURN_IF_EXCEPTION(scope, false);
        if (!Helper::isValidTableIndex(found.entryKeyIndex)) [[likely]] {
            found.entryKeyIndex = std::exchange(next, next + Traits::EntrySize);
            Helper::addToChain(*storage, found.bucketIndex, found.entryKeyIndex);
            Helper::set(*storage, found.entryKeyIndex, key);
        }
        if constexpr (Traits::hasValueData)
            Helper::set(*storage, found.entryKeyIndex + 1, JSValue::decode(entries[i * stride + 1]));
    }
    Helper::set(*storage, Helper::aliveEntryCountIndex(), (next - start) / Traits::EntrySize);
    vm.writeBarrier(storage);
    table->m_storage.set(vm, table, storage);
    return true;
}

extern "C" bool JSC__JSMap__addAll(JSMap* map, JSGlobalObject* globalObject, const FfiSlice<EncodedJSValue>& keysAndValues) { return addEntries<MapTraits>(globalObject, map, keysAndValues.span()); }
extern "C" bool JSC__JSSet__addAll(JSSet* set, JSGlobalObject* globalObject, const FfiSlice<EncodedJSValue>& keys) { return addEntries<SetTraits>(globalObject, set, keys.span()); }

static bool isSharedByCopies(JSValue value)
{
    if (!value.isCell())
        return !value.isDouble() || !std::isnan(value.asDouble());
    if (value.isString())
        return JSC__JSString__ownsItsCharacters(asString(value));
    return value.isHeapBigInt();
}

// Empty unless the copy shares every key and value, and as if there were no memory.
template<typename Collection>
static EncodedJSValue tryCopy(JSGlobalObject* globalObject, Collection* source, Structure* structure)
{
#if ENABLE(AOT)
    if (!source->hasCompactStorage())
        return {};
    VM& vm = globalObject->vm();
    for (auto entry = AOT::CompactStorage::transitAndNext(vm, source->storage(), 0); entry.storage; entry = AOT::CompactStorage::transitAndNext(vm, entry.storage, entry.entry + 1)) {
        if (!isSharedByCopies(entry.key) || (entry.value && !isSharedByCopies(entry.value)))
            return {};
    }
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    JSObject* copy = source->clone(globalObject, vm, structure);
    if (scope.exception()) [[unlikely]] {
        (void)scope.tryClearException();
        return {};
    }
    return JSValue::encode(copy);
#else
    return {};
#endif
}

extern "C" EncodedJSValue JSC__JSMap__tryCopy(JSMap* map, JSGlobalObject* globalObject) { return tryCopy(globalObject, map, globalObject->mapStructure()); }
extern "C" EncodedJSValue JSC__JSSet__tryCopy(JSSet* set, JSGlobalObject* globalObject) { return tryCopy(globalObject, set, globalObject->setStructure()); }

extern "C" EncodedJSValue JSC__JSMap__entries(JSMap* map, JSGlobalObject* globalObject)
{
    return JSValue::encode(JSMapIterator::create(globalObject->vm(), globalObject->mapIteratorStructure(), map, IterationKind::Entries));
}

extern "C" EncodedJSValue JSC__JSMap__keys(JSMap* map, JSGlobalObject* globalObject)
{
    return JSValue::encode(JSMapIterator::create(globalObject->vm(), globalObject->mapIteratorStructure(), map, IterationKind::Keys));
}

extern "C" EncodedJSValue JSC__JSMap__values(JSMap* map, JSGlobalObject* globalObject)
{
    return JSValue::encode(JSMapIterator::create(globalObject->vm(), globalObject->mapIteratorStructure(), map, IterationKind::Values));
}

extern "C" EncodedJSValue JSC__JSSet__keys(JSSet* set, JSGlobalObject* globalObject)
{
    return JSValue::encode(JSSetIterator::create(globalObject->vm(), globalObject->setIteratorStructure(), set, IterationKind::Keys));
}

extern "C" EncodedJSValue JSC__JSMapOrSetIterator__next(JSObject* iterator, JSGlobalObject* globalObject, EncodedJSValue& value)
{
    if (auto* setIterator = dynamicDowncast<JSSetIterator>(iterator))
        return JSValue::encode(setIterator->nextWithAdvance(globalObject->vm()));
    auto entry = uncheckedDowncast<JSMapIterator>(iterator)->nextWithAdvance(globalObject->vm());
    value = JSValue::encode(entry.value);
    return JSValue::encode(entry.key);
}

// The entries that an iterator gets to next, where they are. Deleted ones are among them.
struct Upcoming {
    const EncodedJSValue* first;
    uint32_t firstEntry;
    uint32_t count;
    uint32_t stride;
    bool hasValues;
    EncodedJSValue deleted;
    JSCell* storage;
};

template<typename Traits, typename Iterator>
static void findUpcoming(VM& vm, Iterator* iterator, Upcoming& upcoming)
{
    using Helper = JSOrderedHashTableHelper<Traits>;
    JSCell* cell = iterator->tryGetStorage();
    if (!cell || Helper::isCompact(*cell) || cell == vm.orderedHashTableSentinel() || Helper::isObsolete(Helper::ordinary(*cell)))
        return;
    auto& storage = Helper::ordinary(*cell);
    unsigned first = Helper::entryDataStartIndex(Helper::dataTableStartIndex(Helper::capacity(storage)), iterator->entry());
    upcoming = {
        std::bit_cast<const EncodedJSValue*>(storage.toButterfly()->contiguous().data()) + first,
        iterator->entry(),
        Helper::usedCapacity(storage) - iterator->entry(),
        Traits::EntrySize,
        Traits::hasValueData,
        JSValue::encode(vm.orderedHashTableDeletedValue()),
        cell,
    };
}

extern "C" void JSC__JSMapOrSetIterator__upcoming(JSObject* iterator, JSGlobalObject* globalObject, Upcoming& upcoming)
{
    if (auto* setIterator = dynamicDowncast<JSSetIterator>(iterator))
        return findUpcoming<SetTraits>(globalObject->vm(), setIterator, upcoming);
    findUpcoming<MapTraits>(globalObject->vm(), uncheckedDowncast<JSMapIterator>(iterator), upcoming);
}

// To an entry that was upcoming in `storage`, or to the one after them.
extern "C" void JSC__JSMapOrSetIterator__moveTo(JSObject* iterator, JSGlobalObject* globalObject, JSCell* storage, uint32_t entry)
{
    auto move = [&](auto* iterator) {
        if (iterator->tryGetStorage() == storage)
            iterator->setEntry(globalObject->vm(), entry);
    };
    if (auto* setIterator = dynamicDowncast<JSSetIterator>(iterator))
        return move(setIterator);
    move(uncheckedDowncast<JSMapIterator>(iterator));
}

}
