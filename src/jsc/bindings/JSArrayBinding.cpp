#include "root.h"

#include "headers-handwritten.h"
#include <JavaScriptCore/ButterflyInlines.h>
#include <JavaScriptCore/IndexingTypeInlines.h>
#include <JavaScriptCore/JSArrayInlines.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <wtf/UnalignedAccess.h>

namespace Bun {

using namespace JSC;

extern "C" uint32_t JSC__JSArray__length(JSArray* array) { return array->length(); }
extern "C" uint32_t JSC__JSArray__vectorLength(JSArray* array) { return array->getVectorLength(); }
extern "C" bool JSC__JSArray__holdsNumbers(JSArray* array) { return hasInt32(array->indexingType()) || hasDouble(array->indexingType()); }
extern "C" bool JSC__JSArray__isContiguous(JSArray* array) { return hasContiguous(array->indexingType()); }

extern "C" bool JSC__JSArray__isIteratedUnobservably(JSArray* array) { return array->isIteratorProtocolFastAndNonObservable(); }
extern "C" bool JSC__JSArray__freeze(JSArray* array, JSGlobalObject* globalObject) { return objectConstructorFreeze(globalObject, array); }

enum class VectorKind : uint8_t {
    Other,
    Int32,
    Double,
    Contiguous,
};

extern "C" VectorKind JSC__JSArray__vector(JSArray* array, FfiSlice<uint64_t>& elements)
{
    IndexingType type = array->indexingType();
    if (!hasInt32(type) && !hasDouble(type) && !hasContiguous(type))
        return VectorKind::Other;
    elements = { std::bit_cast<const uint64_t*>(array->butterfly()->contiguous().data()), array->length() };
    return hasContiguous(type) ? VectorKind::Contiguous : hasInt32(type) ? VectorKind::Int32
                                                                         : VectorKind::Double;
}

// Null if there is no memory, or if arrays of this realm have no such storage. `fill` writes `length` elements.
template<typename Fill>
static ALWAYS_INLINE JSArray* tryCreateArray(JSGlobalObject* globalObject, IndexingType type, size_t length, const Fill& fill)
{
    VM& vm = globalObject->vm();
    Structure* structure = globalObject->arrayStructureForIndexingTypeDuringAllocation(type);
    if (structure->indexingType() != type || length > MAX_STORAGE_VECTOR_LENGTH) [[unlikely]]
        return nullptr;
    ASSERT(!structure->outOfLineCapacity());
    unsigned vectorLength = Butterfly::optimalContiguousVectorLength(static_cast<size_t>(0), length);
    void* memory = vm.auxiliarySpace().allocate(vm, Butterfly::totalSize(0, 0, true, vectorLength * sizeof(EncodedJSValue)), nullptr, AllocationFailureMode::ReturnNull);
    if (!memory) [[unlikely]]
        return nullptr;
    Butterfly* butterfly = Butterfly::fromBase(memory, 0, 0);
    butterfly->setVectorLength(vectorLength);
    butterfly->setPublicLength(length);
    fill(std::span { std::bit_cast<uint64_t*>(butterfly->contiguous().data()), length });
    Butterfly::clearRange(type, butterfly, length, vectorLength);
    return JSArray::createWithButterfly(vm, nullptr, structure, butterfly);
}

static NEVER_INLINE EncodedJSValue throwOutOfMemoryForArray(JSGlobalObject* globalObject)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    throwOutOfMemoryError(globalObject, scope);
    return {};
}

// `likeFirstElement` is empty if there is none.
extern "C" EncodedJSValue JSC__JSArray__createWithHoles(JSGlobalObject* globalObject, uint32_t length, EncodedJSValue likeFirstElement, bool isSparse)
{
    IndexingType type = ArrayWithUndecided;
    if (isSparse || length >= MIN_ARRAY_STORAGE_CONSTRUCTION_LENGTH) [[unlikely]]
        type = ArrayWithArrayStorage;
    else if (likeFirstElement)
        type = IsArray | indexingTypeForValue(JSValue::decode(likeFirstElement));
    JSArray* array = JSArray::tryCreate(globalObject->vm(), globalObject->arrayStructureForIndexingTypeDuringAllocation(type), length);
    return array ? JSValue::encode(array) : throwOutOfMemoryForArray(globalObject);
}

extern "C" bool JSC__JSArray__tryPutInContiguousVector(JSArray* array, JSGlobalObject* globalObject, uint32_t index, EncodedJSValue value)
{
    if (array->indexingMode() != ArrayWithContiguous || index >= array->butterfly()->publicLength())
        return false;
    array->butterfly()->contiguous().atUnsafe(index).set(globalObject->vm(), array, JSValue::decode(value));
    return true;
}

extern "C" bool JSC__JSArray__tryPutInInt32Vector(JSArray* array, uint32_t index, int32_t value)
{
    if (array->indexingMode() != ArrayWithInt32 || index >= array->butterfly()->publicLength())
        return false;
    array->butterfly()->contiguous().atUnsafe(index).setWithoutWriteBarrier(jsNumber(value));
    return true;
}

extern "C" bool JSC__JSArray__tryPutInDoubleVector(JSArray* array, uint32_t index, double value)
{
    if (array->indexingMode() != ArrayWithDouble || index >= array->butterfly()->publicLength() || value != value)
        return false;
    array->butterfly()->contiguousDouble().atUnsafe(index) = value;
    return true;
}

extern "C" void JSC__JSArray__lengthenWithHoles(JSArray* array, JSGlobalObject* globalObject, uint32_t length)
{
    if (length <= array->length())
        return;
    ArrayStorage* storage = array->ensureArrayStorage(globalObject->vm());
    RELEASE_ASSERT(storage);
    storage->setLength(length);
}

extern "C" bool JSC__JSArray__putDirectIndex(JSArray* array, JSGlobalObject* globalObject, uint32_t index, EncodedJSValue value)
{
    RELEASE_ASSERT(index <= MAX_ARRAY_INDEX);
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    array->putDirectIndex(globalObject, index, JSValue::decode(value));
    return !scope.exception();
}

extern "C" EncodedJSValue JSC__JSArray__tryCreateOfInt32(JSGlobalObject* globalObject, const FfiSlice<uint8_t>& numbers)
{
    return JSValue::encode(tryCreateArray(globalObject, ArrayWithInt32, numbers.len / sizeof(int32_t), [&](std::span<uint64_t> elements) {
        for (size_t i = 0; i < elements.size(); ++i)
            elements[i] = JSValue::encode(jsNumber(WTF::unalignedLoad<int32_t>(numbers.ptr + i * sizeof(int32_t))));
    }));
}

// A NaN is a hole.
extern "C" EncodedJSValue JSC__JSArray__tryCreateOfDoubles(JSGlobalObject* globalObject, const FfiSlice<uint8_t>& numbers)
{
    return JSValue::encode(tryCreateArray(globalObject, ArrayWithDouble, numbers.len / sizeof(double), [&](std::span<uint64_t> elements) {
        memcpySpan(asWritableBytes(elements), asBytes(numbers.span().first(elements.size_bytes())));
        auto doubles = spanReinterpretCast<double>(elements);
        bool hasNaN = false;
        for (size_t i = 0, half = doubles.size() / 2; i < doubles.size() - half; ++i)
            hasNaN |= std::isunordered(doubles[i], doubles[i + half]);
        if (hasNaN)
            std::ranges::transform(doubles, doubles.begin(), purifyNaN);
    }));
}

// What is not the encoding of a number, a boolean, null or a hole becomes undefined. There is only one NaN.
extern "C" EncodedJSValue JSC__JSArray__tryCreateOfImmediates(JSGlobalObject* globalObject, const FfiSlice<uint8_t>& values)
{
    return JSValue::encode(tryCreateArray(globalObject, ArrayWithContiguous, values.len / sizeof(uint64_t), [&](std::span<uint64_t> elements) {
        for (size_t i = 0; i < elements.size(); ++i) {
            uint64_t bits = WTF::unalignedLoad<uint64_t>(values.ptr + i * sizeof(uint64_t));
            double number = std::bit_cast<double>(bits - JSValue::DoubleEncodeOffset);
            bool isValid = (bits >> 32 == static_cast<uint64_t>(JSValue::NumberTag) >> 32) | (number == number) | !bits | (bits == JSValue::ValueNull) | ((bits | 1) == JSValue::ValueTrue);
            elements[i] = isValid ? bits : bits & JSValue::NumberTag ? JSValue::encode(jsNaN())
                                                                     : JSValue::ValueUndefined;
        }
    }));
}

extern "C" EncodedJSValue Bun__JSArray__tryCopyWithoutHoles(EncodedJSValue value, JSGlobalObject* globalObject)
{
    if (!isJSArray(JSValue::decode(value)))
        return {};
    JSArray* source = asArray(JSValue::decode(value));
    CellLocker locker { source };
    if (!hasContiguous(source->indexingType()) || !source->canDoFastIndexedAccess())
        return {};
    return JSValue::encode(tryCreateArray(globalObject, source->indexingType(), source->length(), [&](std::span<uint64_t> elements) {
        for (size_t i = 0; i < elements.size(); ++i) {
            JSValue element = source->butterfly()->contiguous().at(source, i).get();
            elements[i] = JSValue::encode(element ? element : jsUndefined());
        }
    }));
}

static ALWAYS_INLINE EncodedJSValue tryCopyArray(JSArray* source, JSGlobalObject* globalObject)
{
    CellLocker locker { source };
    if (hasAnyArrayStorage(source->indexingType()) || !hasIndexedProperties(source->indexingType()))
        return {};
    return JSValue::encode(tryCreateArray(globalObject, source->indexingType(), source->length(), [&](std::span<uint64_t> elements) {
        if (hasUndecided(source->indexingType()))
            zeroSpan(elements);
        else
            memcpySpan(elements, std::span { std::bit_cast<const uint64_t*>(source->butterfly()->contiguous().data()), elements.size() });
    }));
}

extern "C" EncodedJSValue JSC__JSArray__tryCopy(JSArray* source, JSGlobalObject* globalObject)
{
    return JSC_CALL_WITH_COPY_FOR_THREADS(tryCopyArray, source, globalObject);
}

}
