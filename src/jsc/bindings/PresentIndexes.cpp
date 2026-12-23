#include "root.h"

#include <JavaScriptCore/ArrayStorage.h>
#include <JavaScriptCore/JSArray.h>
#include <JavaScriptCore/SparseArrayValueMap.h>

namespace Bun {
using namespace JSC;

extern "C" uint64_t Bun__JSArray__nextPresentIndex(JSC::EncodedJSValue, uint32_t start);

// The indexes in `from..end` that the sparse map of `array` holds, ascending. Runs no JS.
static Vector<uint32_t> presentSparseIndexes(JSArray* array, uint32_t from, uint32_t end, bool includeNonEnumerable)
{
    Vector<uint32_t> indexes;
    if (!hasAnyArrayStorage(array->indexingType()))
        return indexes;
    SparseArrayValueMap* map = array->butterfly()->arrayStorage()->m_sparseMap.get();
    if (!map)
        return indexes;
    indexes.reserveInitialCapacity(map->size());
    for (const auto& entry : *map) {
        if (entry.index() >= from && entry.index() < end && (includeNonEnumerable || !(entry.attributes() & PropertyAttribute::DontEnum)))
            indexes.append(entry.index());
    }
    std::ranges::sort(indexes);
    return indexes;
}

// One call for each element that the array holds, in index order, until `callback` returns false. What `callback` runs can change the array: `length` is read once, no pointer into the storage is kept across a call, and an index that is gone when the walk gets to it is skipped. JSObject::forEachOwnElement allows neither that nor a getter at an index.
extern "C" void Bun__JSArray__forEachPresentElement(JSC::EncodedJSValue encodedArray, JSC::JSGlobalObject* globalObject, bool includeNonEnumerable, void* ctx, bool (*callback)(void* ctx, uint32_t index, JSC::EncodedJSValue element))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSArray* array = uncheckedDowncast<JSArray>(JSValue::decode(encodedArray).asCell());
    const uint32_t length = array->length();

    uint32_t index = 0;
    while (index < length) {
        JSValue element = array->tryGetIndexQuickly(index);
        if (!element) {
            uint64_t next = Bun__JSArray__nextPresentIndex(encodedArray, index);
            if (next >= length)
                return;
            // Held, but not in the vector: this index and each one after it are in the sparse map.
            if (next == index)
                break;
            index = static_cast<uint32_t>(next);
            continue;
        }
        bool more = callback(ctx, index, JSValue::encode(element));
        RETURN_IF_EXCEPTION(scope, );
        if (!more)
            return;
        ++index;
    }

    for (uint32_t sparseIndex : presentSparseIndexes(array, index, length, includeNonEnumerable)) {
        JSValue element = array->getDirectIndex(globalObject, sparseIndex);
        RETURN_IF_EXCEPTION(scope, );
        if (!element)
            continue;
        bool more = callback(ctx, sparseIndex, JSValue::encode(element));
        RETURN_IF_EXCEPTION(scope, );
        if (!more)
            return;
    }
}

}
