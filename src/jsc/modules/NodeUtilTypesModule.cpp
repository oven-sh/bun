#include "BunClientData.h"
#include "DenseArrayElements.h"
#include "GeneratedResolveMessage.h"
#include "GeneratedDOMURL.h"
#include "JSDOMWrapper.h"
#include "node/crypto/JSKeyObject.h"
#include <JavaScriptCore/DateInstance.h>
#include <JavaScriptCore/JSMapIterator.h>
#include <JavaScriptCore/BigIntObject.h>
#include <JavaScriptCore/BooleanObject.h>
#include <JavaScriptCore/JSWrapperObject.h>
#include <JavaScriptCore/NumberObject.h>
#include <JavaScriptCore/StringObject.h>
#include <JavaScriptCore/RegExpObject.h>
#include <JavaScriptCore/JSSetIterator.h>
#include <JavaScriptCore/ObjectPrototypeInlines.h>
#include <cmath>
#include "GeneratedEventTarget.h"
#include "JavaScriptCore/TopExceptionScope.h"
#include "_NativeModule.h"

#include "napi_external.h"
#include "GeneratedSubtleCrypto.h"
#include <JavaScriptCore/AOTHost.h>
#include <JavaScriptCore/AggregateError.h>
#include <JavaScriptCore/AsyncFunctionPrototype.h>
#include <JavaScriptCore/BigIntObject.h>
#include <JavaScriptCore/CallFrame.h>
#include <JavaScriptCore/CallFrameInlines.h>
#include <JavaScriptCore/ErrorPrototype.h>
#include <JavaScriptCore/GeneratorFunctionPrototype.h>
#include <JavaScriptCore/JSArrayBuffer.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/SymbolObject.h>
#include <wtf/HashMap.h>
#include "JSKeyObject.h"

#include "NodeUtilTypesModule.h"

using namespace JSC;

#define GET_FIRST_VALUE                           \
    if (callframe->argumentCount() < 1)           \
        return JSValue::encode(jsBoolean(false)); \
    JSValue value = callframe->uncheckedArgument(0);

#define GET_FIRST_CELL                               \
    if (callframe->argumentCount() < 1)              \
        return JSValue::encode(jsBoolean(false));    \
    JSValue value = callframe->uncheckedArgument(0); \
    if (!value.isCell())                             \
        return JSValue::encode(jsBoolean(false));    \
    JSCell* cell = value.asCell();

JSC_DEFINE_HOST_FUNCTION(jsFunctionIsExternal,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_VALUE
    return JSValue::encode(jsBoolean(value.inherits<Bun::NapiExternal>()));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsDate, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    return JSValue::encode(jsBoolean(cell->type() == JSDateType));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsArgumentsObject,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_VALUE
    if (!value.isCell())
        return JSValue::encode(jsBoolean(false));

    auto type = value.asCell()->type();
    switch (type) {
    case DirectArgumentsType:
    case ScopedArgumentsType:
    case ClonedArgumentsType:
        return JSValue::encode(jsBoolean(true));
    default:
        return JSValue::encode(jsBoolean(false));
    }

    __builtin_unreachable();
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsBigIntObject,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    return JSValue::encode(jsBoolean(cell->inherits<JSC::BigIntObject>()));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsBooleanObject,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_VALUE
    return JSValue::encode(
        jsBoolean(value.isCell() && value.asCell()->type() == BooleanObjectType));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsNumberObject,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_VALUE
    return JSValue::encode(
        jsBoolean(value.isCell() && value.asCell()->type() == NumberObjectType));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsStringObject,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_VALUE
    return JSValue::encode(jsBoolean(
        value.isCell() && (value.asCell()->type() == StringObjectType || value.asCell()->type() == DerivedStringObjectType)));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsSymbolObject,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    return JSValue::encode(jsBoolean(cell->inherits<JSC::SymbolObject>()));
}

// assert.partialDeepStrictEqual typed-array/ArrayBuffer branch (node's kPartial): expected's
// elements as an ordered-with-gaps subsequence of actual's, Object.is equality at storage width.
// https://github.com/nodejs/node/blob/main/lib/internal/util/comparisons.js
template<typename T, typename EqualFn>
static bool partialSequenceContains(std::span<const T> actual, std::span<const T> expected, EqualFn equal)
{
    if (expected.size() > actual.size())
        return false;
    size_t pos = 0;
    for (size_t i = 0; i < expected.size(); i++) {
        const size_t lastCandidate = actual.size() - expected.size() + i;
        while (pos <= lastCandidate && !equal(actual[pos], expected[i]))
            pos++;
        if (pos > lastCandidate)
            return false;
        pos++;
    }
    return true;
}

template<typename T>
static bool partialIntSequenceContains(std::span<const uint8_t> actual, std::span<const uint8_t> expected)
{
    return partialSequenceContains<T>(
        { reinterpret_cast<const T*>(actual.data()), actual.size() / sizeof(T) },
        { reinterpret_cast<const T*>(expected.data()), expected.size() / sizeof(T) },
        [](T a, T b) { return a == b; });
}

template<typename FloatT, typename BitsT>
static bool partialFloatSequenceContains(std::span<const uint8_t> actual, std::span<const uint8_t> expected)
{
    return partialSequenceContains<FloatT>(
        { reinterpret_cast<const FloatT*>(actual.data()), actual.size() / sizeof(FloatT) },
        { reinterpret_cast<const FloatT*>(expected.data()), expected.size() / sizeof(FloatT) },
        [](FloatT a, FloatT b) {
            if (std::isnan(a) || std::isnan(b))
                return std::isnan(a) && std::isnan(b);
            return std::bit_cast<BitsT>(a) == std::bit_cast<BitsT>(b);
        });
}

// Float16 handled at the bit level: NaN = exponent all-ones with a non-zero
// mantissa; everything else compares by exact bits (Object.is semantics).
static bool partialFloat16SequenceContains(std::span<const uint8_t> actual, std::span<const uint8_t> expected)
{
    auto isNaN16 = [](uint16_t bits) { return (bits & 0x7C00) == 0x7C00 && (bits & 0x03FF); };
    return partialSequenceContains<uint16_t>(
        { reinterpret_cast<const uint16_t*>(actual.data()), actual.size() / 2 },
        { reinterpret_cast<const uint16_t*>(expected.data()), expected.size() / 2 },
        [isNaN16](uint16_t a, uint16_t b) {
            if (isNaN16(a) || isNaN16(b))
                return isNaN16(a) && isNaN16(b);
            return a == b;
        });
}

enum class ByteSpanResult { Ok,
    NotABufferLike,
    Detached };

static ByteSpanResult byteSpanOf(JSC::JSValue value, std::span<const uint8_t>& out, JSC::TypedArrayType& type)
{
    JSCell* cell = value.isCell() ? value.asCell() : nullptr;
    if (!cell)
        return ByteSpanResult::NotABufferLike;
    if (auto* view = dynamicDowncast<JSC::JSArrayBufferView>(cell)) {
        if (view->isDetached())
            return ByteSpanResult::Detached;
        out = { static_cast<const uint8_t*>(view->vector()), view->byteLength() };
        type = JSC::typedArrayType(cell->type());
        return ByteSpanResult::Ok;
    }
    if (auto* buffer = dynamicDowncast<JSC::JSArrayBuffer>(cell)) {
        auto* impl = buffer->impl();
        if (!impl || impl->isDetached())
            return ByteSpanResult::Detached;
        out = { static_cast<const uint8_t*>(impl->data()), impl->byteLength() };
        type = JSC::TypedArrayType::NotTypedArray;
        return ByteSpanResult::Ok;
    }
    return ByteSpanResult::NotABufferLike;
}

// Ordered-with-gaps contents containment for same-kind typed arrays,
// DataViews, and ArrayBuffers. Throws node's detached-buffer TypeError.
static bool partialBufferContentsEquiv(JSC::JSGlobalObject* globalObject, JSC::ThrowScope& scope, JSC::JSValue actualValue, JSC::JSValue expectedValue)
{
    std::span<const uint8_t> actual, expected;
    JSC::TypedArrayType actualType = JSC::TypedArrayType::NotTypedArray;
    JSC::TypedArrayType expectedType = JSC::TypedArrayType::NotTypedArray;
    auto actualResult = byteSpanOf(actualValue, actual, actualType);
    auto expectedResult = byteSpanOf(expectedValue, expected, expectedType);
    if (actualResult == ByteSpanResult::Detached || expectedResult == ByteSpanResult::Detached) {
        // node reaches this branch via `new Uint8Array(detached)`, which
        // throws; keep the exact error contract.
        throwTypeError(globalObject, scope, "Cannot perform Construct on a detached ArrayBuffer"_s);
        return false;
    }
    if (actualResult != ByteSpanResult::Ok || expectedResult != ByteSpanResult::Ok || actualType != expectedType)
        return false;

    if (expected.empty() || spanHasPrefix(actual, expected))
        return true;

    bool result;
    switch (actualType) {
    case JSC::TypeInt8:
        result = partialIntSequenceContains<int8_t>(actual, expected);
        break;
    case JSC::TypeInt16:
        result = partialIntSequenceContains<int16_t>(actual, expected);
        break;
    case JSC::TypeInt32:
        result = partialIntSequenceContains<int32_t>(actual, expected);
        break;
    case JSC::TypeUint16:
        result = partialIntSequenceContains<uint16_t>(actual, expected);
        break;
    case JSC::TypeUint32:
        result = partialIntSequenceContains<uint32_t>(actual, expected);
        break;
    case JSC::TypeBigInt64:
        result = partialIntSequenceContains<int64_t>(actual, expected);
        break;
    case JSC::TypeBigUint64:
        result = partialIntSequenceContains<uint64_t>(actual, expected);
        break;
    case JSC::TypeFloat16:
        result = partialFloat16SequenceContains(actual, expected);
        break;
    case JSC::TypeFloat32:
        result = partialFloatSequenceContains<float, uint32_t>(actual, expected);
        break;
    case JSC::TypeFloat64:
        result = partialFloatSequenceContains<double, uint64_t>(actual, expected);
        break;
    default:
        // Uint8, Uint8Clamped, DataView, and raw ArrayBuffers: byte-wise.
        result = partialIntSequenceContains<uint8_t>(actual, expected);
        break;
    }
    return result;
}

// assert.partialDeepStrictEqual (node's kPartial mode), fully native. `expected` must be
// recursively contained in `actual`; cycles are accepted only when both sides revisit together.
// https://github.com/nodejs/node/blob/main/lib/internal/util/comparisons.js
namespace PartialDeepEqual {

struct CycleState {
    WTF::Vector<JSC::JSCell*, 8> actualSeen;
    WTF::Vector<JSC::JSCell*, 8> expectedSeen;
};

static bool compareBranch(JSC::JSGlobalObject*, JSC::MarkedArgumentBuffer&, CycleState&, JSC::ThrowScope&, JSValue actual, JSValue expected);

// Both-sides cycle guard: a cycle is accepted only when actual and expected
// each cycle back on their own side together.
template<typename Body>
static bool withCycleGuard(JSC::JSGlobalObject* globalObject, JSC::MarkedArgumentBuffer& gcBuffer, CycleState& cycles, JSC::ThrowScope& scope, JSValue actual, JSValue expected, Body body)
{
    JSC::JSCell* actualCell = actual.asCell();
    JSC::JSCell* expectedCell = expected.asCell();
    const bool hadActual = cycles.actualSeen.contains(actualCell);
    const bool hadExpected = cycles.expectedSeen.contains(expectedCell);
    if (hadActual && hadExpected)
        return true;
    if (hadActual || hadExpected)
        return false;
    cycles.actualSeen.append(actualCell);
    cycles.expectedSeen.append(expectedCell);
    const bool result = body(globalObject, gcBuffer, cycles, scope, actual, expected);
    cycles.actualSeen.removeLast();
    cycles.expectedSeen.removeLast();
    return result;
}

// JS `actual[key]` guarded by `ObjectPrototypePropertyIsEnumerable`: the
// property must be an own enumerable of `actual`, but the value read is an
// ordinary get, exactly like the JS implementation.
static bool ownEnumerableThenCompare(JSC::JSGlobalObject* globalObject, JSC::MarkedArgumentBuffer& gcBuffer, CycleState& cycles, JSC::ThrowScope& scope, JSC::JSObject* actualObject, JSC::JSObject* expectedObject, JSC::PropertyName propertyName)
{
    JSC::PropertySlot ownSlot(actualObject, JSC::PropertySlot::InternalMethodType::GetOwnProperty);
    bool owns = actualObject->methodTable()->getOwnPropertySlot(actualObject, globalObject, propertyName, ownSlot);
    RETURN_IF_EXCEPTION(scope, false);
    if (!owns || (ownSlot.attributes() & JSC::PropertyAttribute::DontEnum))
        return false;
    JSValue actualValue = actualObject->get(globalObject, propertyName);
    RETURN_IF_EXCEPTION(scope, false);
    JSValue expectedValue = expectedObject->get(globalObject, propertyName);
    RETURN_IF_EXCEPTION(scope, false);
    return compareBranch(globalObject, gcBuffer, cycles, scope, actualValue, expectedValue);
}

// Own enumerable string and symbol properties of `expected` only.
static bool objectSubset(JSC::JSGlobalObject* globalObject, JSC::MarkedArgumentBuffer& gcBuffer, CycleState& cycles, JSC::ThrowScope& scope, JSValue actual, JSValue expected)
{
    auto& vm = globalObject->vm();
    JSC::JSObject* actualObject = actual.getObject();
    JSC::JSObject* expectedObject = expected.getObject();
    if (!actualObject || !expectedObject)
        return false;
    JSC::PropertyNameArrayBuilder names(vm, JSC::PropertyNameMode::StringsAndSymbols, JSC::PrivateSymbolMode::Exclude);
    expectedObject->methodTable()->getOwnPropertyNames(expectedObject, globalObject, names, JSC::DontEnumPropertiesMode::Exclude);
    RETURN_IF_EXCEPTION(scope, false);
    for (size_t i = 0; i < names.size(); i++) {
        bool equal = ownEnumerableThenCompare(globalObject, gcBuffer, cycles, scope, actualObject, expectedObject, names[i]);
        RETURN_IF_EXCEPTION(scope, false);
        if (!equal)
            return false;
    }
    return true;
}

// Expected's own enumerable non-index string+symbol properties only — index keys are covered
// by the caller's subsequence/contents comparison (enforcing them here would break with-gaps).
static bool nonIndexObjectSubset(JSC::JSGlobalObject* globalObject, JSC::MarkedArgumentBuffer& gcBuffer, CycleState& cycles, JSC::ThrowScope& scope, JSValue actual, JSValue expected)
{
    auto& vm = globalObject->vm();
    JSC::JSObject* actualObject = actual.getObject();
    JSC::JSObject* expectedObject = expected.getObject();
    // getOwnNonIndexPropertyNames skips integer indexes at the source (no per-element Identifier
    // for typed arrays). Array/typed-array `length` is non-enumerable/prototype so neither appears.
    JSC::PropertyNameArrayBuilder names(vm, JSC::PropertyNameMode::StringsAndSymbols, JSC::PrivateSymbolMode::Exclude);
    if (expectedObject->isProxy()) [[unlikely]]
        expectedObject->methodTable()->getOwnPropertyNames(expectedObject, globalObject, names, JSC::DontEnumPropertiesMode::Exclude);
    else
        expectedObject->getOwnNonIndexPropertyNames(globalObject, names, JSC::DontEnumPropertiesMode::Exclude);
    RETURN_IF_EXCEPTION(scope, false);
    for (size_t i = 0; i < names.size(); i++) {
        if (JSC::parseIndex(names[i]))
            continue;
        bool equal = ownEnumerableThenCompare(globalObject, gcBuffer, cycles, scope, actualObject, expectedObject, names[i]);
        RETURN_IF_EXCEPTION(scope, false);
        if (!equal)
            return false;
    }
    return true;
}

// Empty for a hole.
static ALWAYS_INLINE JSValue getElementOrEmpty(JSC::JSGlobalObject* globalObject, JSC::ThrowScope& scope, JSC::JSObject* array, uint64_t index)
{
    if (JSValue element = Bun::tryGetElementQuickly(array, index)) [[likely]]
        return element;
    JSValue element = array->getIndex(globalObject, index);
    RETURN_IF_EXCEPTION(scope, {});
    if (!element.isUndefined() || index > MAX_ARRAY_INDEX)
        return element;
    bool isOwn = array->hasOwnProperty(globalObject, static_cast<unsigned>(index));
    RETURN_IF_EXCEPTION(scope, {});
    return isOwn ? element : JSValue();
}

static void collectRemainingElements(JSC::JSGlobalObject* globalObject, JSC::ThrowScope& scope, JSC::JSObject* array, uint64_t start, JSC::MarkedArgumentBuffer& elements)
{
    JSC::PropertyNameArrayBuilder names(globalObject->vm(), JSC::PropertyNameMode::Strings, JSC::PrivateSymbolMode::Exclude);
    array->methodTable()->getOwnPropertyNames(array, globalObject, names, JSC::DontEnumPropertiesMode::Exclude);
    RETURN_IF_EXCEPTION(scope, );
    for (const auto& name : names) {
        auto index = JSC::parseIndex(name);
        if (!index || *index < start)
            continue;
        JSValue element = array->getIndex(globalObject, *index);
        RETURN_IF_EXCEPTION(scope, );
        elements.append(element);
        if (elements.hasOverflowed()) [[unlikely]] {
            JSC::throwOutOfMemoryError(globalObject, scope);
            return;
        }
    }
}

// Holes are neither asked for nor offered.
static bool sparseArraySubsequence(JSC::JSGlobalObject* globalObject, JSC::MarkedArgumentBuffer& gcBuffer, CycleState& cycles, JSC::ThrowScope& scope, JSC::JSObject* actualObject, uint64_t actualStart, JSC::JSObject* expectedObject, uint64_t expectedStart)
{
    JSC::MarkedArgumentBuffer actual;
    collectRemainingElements(globalObject, scope, actualObject, actualStart, actual);
    RETURN_IF_EXCEPTION(scope, false);
    JSC::MarkedArgumentBuffer expected;
    collectRemainingElements(globalObject, scope, expectedObject, expectedStart, expected);
    RETURN_IF_EXCEPTION(scope, false);

    size_t actualPos = 0;
    for (size_t i = 0; i < expected.size(); i++) {
        bool matched = false;
        while (!matched) {
            if (actual.size() - actualPos < expected.size() - i)
                return false;
            matched = compareBranch(globalObject, gcBuffer, cycles, scope, actual.at(actualPos++), expected.at(i));
            RETURN_IF_EXCEPTION(scope, false);
        }
    }
    return nonIndexObjectSubset(globalObject, gcBuffer, cycles, scope, actualObject, expectedObject);
}

// Expected's elements as a subsequence of actual's, in order with gaps, then
// expected's own enumerable non-index properties.
static bool arraySubsequence(JSC::JSGlobalObject* globalObject, JSC::MarkedArgumentBuffer& gcBuffer, CycleState& cycles, JSC::ThrowScope& scope, JSValue actual, JSValue expected)
{
    JSC::JSObject* actualObject = actual.getObject();
    JSC::JSObject* expectedObject = expected.getObject();
    const uint64_t actualLength = static_cast<uint64_t>(JSC::toLength(globalObject, actualObject));
    RETURN_IF_EXCEPTION(scope, false);
    const uint64_t expectedLength = static_cast<uint64_t>(JSC::toLength(globalObject, expectedObject));
    RETURN_IF_EXCEPTION(scope, false);
    if (expectedLength > actualLength)
        return false;
    if (Bun::identicalPrefixLength(actualObject, expectedObject) == expectedLength)
        return nonIndexObjectSubset(globalObject, gcBuffer, cycles, scope, actual, expected);

    uint64_t actualPos = 0;
    for (uint64_t i = 0; i < expectedLength; i++) {
        const uint64_t lastCandidate = actualLength - expectedLength + i;
        JSValue expectedElement = getElementOrEmpty(globalObject, scope, expectedObject, i);
        RETURN_IF_EXCEPTION(scope, false);
        bool matched = false;
        while (actualPos <= lastCandidate) {
            JSValue actualElement = getElementOrEmpty(globalObject, scope, actualObject, actualPos);
            RETURN_IF_EXCEPTION(scope, false);
            if (!actualElement || !expectedElement)
                return sparseArraySubsequence(globalObject, gcBuffer, cycles, scope, actualObject, actualPos, expectedObject, i);
            bool equal = actualElement == expectedElement;
            if (!equal && !(actualElement.isInt32() && expectedElement.isInt32())) {
                equal = compareBranch(globalObject, gcBuffer, cycles, scope, actualElement, expectedElement);
                RETURN_IF_EXCEPTION(scope, false);
            }
            actualPos++;
            if (equal) {
                matched = true;
                break;
            }
        }
        if (!matched)
            return false;
    }

    return nonIndexObjectSubset(globalObject, gcBuffer, cycles, scope, actual, expected);
}

// The entries of actual that an entry of expected can still consume, in order.
class Candidates {
public:
    void append() { m_isUsed.append(false); }
    bool isUsed(size_t index) const { return m_isUsed[index]; }
    void use(size_t index)
    {
        m_isUsed[index] = true;
        while (m_firstUnused < m_isUsed.size() && m_isUsed[m_firstUnused])
            m_firstUnused++;
    }
    template<typename Matches> bool consumeFirstMatch(JSC::ThrowScope& scope, Matches matches)
    {
        for (size_t i = m_firstUnused; i < m_isUsed.size(); i++) {
            if (m_isUsed[i])
                continue;
            bool isMatch = matches(i);
            RETURN_IF_EXCEPTION(scope, false);
            if (isMatch) {
                use(i);
                return true;
            }
        }
        return false;
    }

private:
    WTF::Vector<bool, 16> m_isUsed;
    size_t m_firstUnused { 0 };
};

// Expected's entries as a subset of actual's: by identity of the key first, then object keys by partial deep equality.
static bool mapSubset(JSC::JSGlobalObject* globalObject, JSC::MarkedArgumentBuffer& gcBuffer, CycleState& cycles, JSC::ThrowScope& scope, JSValue actual, JSValue expected)
{
    auto& vm = globalObject->vm();
    JSC::JSMap* actualMap = uncheckedDowncast<JSC::JSMap>(actual.asCell());
    JSC::JSMap* expectedMap = uncheckedDowncast<JSC::JSMap>(expected.asCell());

    // Listed for the first object key.
    bool isListed = false;
    JSC::MarkedArgumentBuffer entries;
    Candidates candidates;
    JSValue key, value;
    auto expectedIter = JSC::JSMapIterator::create(vm, globalObject->mapIteratorStructure(), expectedMap, JSC::IterationKind::Entries);
    WTF::HashMap<JSC::JSCell*, size_t> indexByKey;
    while (expectedIter->nextKeyValue(globalObject, key, value)) {
        JSValue actualValue = actualMap->get(globalObject, key);
        RETURN_IF_EXCEPTION(scope, false);
        bool has = !actualValue.isUndefined() || actualMap->has(globalObject, key);
        RETURN_IF_EXCEPTION(scope, false);
        if (!key.isObject()) {
            bool equal = has && compareBranch(globalObject, gcBuffer, cycles, scope, actualValue, value);
            RETURN_IF_EXCEPTION(scope, false);
            if (!equal)
                return false;
            continue;
        }

        if (!std::exchange(isListed, true)) {
            JSValue actualKey, entryValue;
            auto actualIter = JSC::JSMapIterator::create(vm, globalObject->mapIteratorStructure(), actualMap, JSC::IterationKind::Entries);
            while (actualIter->nextKeyValue(globalObject, actualKey, entryValue)) {
                if (!actualKey.isObject())
                    continue;
                entries.append(actualKey);
                entries.append(entryValue);
                candidates.append();
            }
            if (entries.hasOverflowed()) [[unlikely]] {
                JSC::throwOutOfMemoryError(globalObject, scope);
                return false;
            }
        }
        if (has) {
            if (indexByKey.isEmpty()) {
                for (size_t i = 0; i < entries.size(); i += 2)
                    indexByKey.add(entries.at(i).asCell(), i / 2);
            }
            if (auto found = indexByKey.find(key.asCell()); found != indexByKey.end() && !candidates.isUsed(found->value)) {
                size_t index = found->value;
                bool equal = compareBranch(globalObject, gcBuffer, cycles, scope, actualValue, value);
                RETURN_IF_EXCEPTION(scope, false);
                if (equal) {
                    candidates.use(index);
                    continue;
                }
            }
        }
        bool matched = candidates.consumeFirstMatch(scope, [&](size_t i) {
            // Found to differ above.
            if (entries.at(i * 2) == key)
                return false;
            bool equal = compareBranch(globalObject, gcBuffer, cycles, scope, entries.at(i * 2), key);
            RETURN_IF_EXCEPTION(scope, false);
            return equal && compareBranch(globalObject, gcBuffer, cycles, scope, entries.at(i * 2 + 1), value);
        });
        RETURN_IF_EXCEPTION(scope, false);
        if (!matched)
            return false;
    }
    return true;
}

// Expected's items as a subset of actual's; item equality is the partial
// comparison itself — node matches object items with subset semantics
// (Set([{a:1,b:2}]) partially contains Set([{a:1}])).
static bool setSubset(JSC::JSGlobalObject* globalObject, JSC::MarkedArgumentBuffer& gcBuffer, CycleState& cycles, JSC::ThrowScope& scope, JSValue actual, JSValue expected)
{
    auto& vm = globalObject->vm();
    JSC::JSSet* actualSet = uncheckedDowncast<JSC::JSSet>(actual.asCell());
    JSC::JSSet* expectedSet = uncheckedDowncast<JSC::JSSet>(expected.asCell());

    JSC::MarkedArgumentBuffer expectedObjects;
    size_t commonLeadingObjectCount = 0;
    JSValue item;
    auto expectedIter = JSC::JSSetIterator::create(vm, globalObject->setIteratorStructure(), expectedSet, JSC::IterationKind::Keys);
    auto sameOrderIter = JSC::JSSetIterator::create(vm, globalObject->setIteratorStructure(), actualSet, JSC::IterationKind::Keys);
    bool isInSameOrder = true;
    while ((item = expectedIter->nextWithAdvance(vm))) {
        if (isInSameOrder && (isInSameOrder = sameOrderIter->nextWithAdvance(vm) == item)) {
            commonLeadingObjectCount += item.isObject();
            continue;
        }
        if (item.isObject()) {
            expectedObjects.append(item);
            if (expectedObjects.hasOverflowed()) [[unlikely]] {
                JSC::throwOutOfMemoryError(globalObject, scope);
                return false;
            }
            continue;
        }
        bool has = actualSet->has(globalObject, item);
        RETURN_IF_EXCEPTION(scope, false);
        if (!has)
            return false;
    }
    if (expectedObjects.isEmpty())
        return true;

    JSC::MarkedArgumentBuffer actualObjects;
    Candidates candidates;
    auto actualIter = JSC::JSSetIterator::create(vm, globalObject->setIteratorStructure(), actualSet, JSC::IterationKind::Keys);
    while (actualIter->next(globalObject, item)) {
        if (!item.isObject())
            continue;
        if (commonLeadingObjectCount) {
            commonLeadingObjectCount--;
            continue;
        }
        actualObjects.append(item);
        candidates.append();
    }
    if (actualObjects.hasOverflowed()) [[unlikely]] {
        JSC::throwOutOfMemoryError(globalObject, scope);
        return false;
    }
    for (size_t i = 0; i < expectedObjects.size(); i++) {
        bool matched = candidates.consumeFirstMatch(scope, [&](size_t candidate) {
            return compareBranch(globalObject, gcBuffer, cycles, scope, actualObjects.at(candidate), expectedObjects.at(i));
        });
        RETURN_IF_EXCEPTION(scope, false);
        if (!matched)
            return false;
    }
    return true;
}

// Errors compare name/message/errors leniently: `undefined` (or an empty
// expected message) on the expected side is ignored. An own `cause` on the
// expected error (even undefined) must exist on the actual error as well.
static bool errorSubset(JSC::JSGlobalObject* globalObject, JSC::MarkedArgumentBuffer& gcBuffer, CycleState& cycles, JSC::ThrowScope& scope, JSValue actual, JSValue expected)
{
    auto& vm = globalObject->vm();
    JSC::JSObject* actualObject = actual.getObject();
    JSC::JSObject* expectedObject = expected.getObject();

    const JSC::Identifier keys[3] = {
        JSC::Identifiers::messageAtom(),
        JSC::Identifiers::nameAtom(),
        JSC::Identifier::fromString(vm, "errors"_s),
    };
    // objectSubset() compares those.
    auto isEnumerated = [&](const JSC::Identifier& key) {
        JSC::PropertySlot slot(expectedObject, JSC::PropertySlot::InternalMethodType::GetOwnProperty);
        bool isOwn = expectedObject->methodTable()->getOwnPropertySlot(expectedObject, globalObject, key, slot);
        RETURN_IF_EXCEPTION(scope, false);
        return isOwn && !(slot.attributes() & JSC::PropertyAttribute::DontEnum);
    };
    for (const auto& key : keys) {
        bool isCompared = isEnumerated(key);
        RETURN_IF_EXCEPTION(scope, false);
        if (isCompared)
            continue;
        JSValue expectedValue = expectedObject->get(globalObject, key);
        RETURN_IF_EXCEPTION(scope, false);
        if (expectedValue.isUndefined())
            continue;
        if (key == JSC::Identifiers::messageAtom() && expectedValue.isString()) {
            auto* str = JSC::asString(expectedValue);
            if (!str->length())
                continue;
        }
        JSValue actualValue = actualObject->get(globalObject, key);
        RETURN_IF_EXCEPTION(scope, false);
        bool equal = compareBranch(globalObject, gcBuffer, cycles, scope, actualValue, expectedValue);
        RETURN_IF_EXCEPTION(scope, false);
        if (!equal)
            return false;
    }

    const JSC::Identifier causeIdentifier = JSC::Identifier::fromString(vm, "cause"_s);
    JSC::PropertySlot expectedCauseSlot(expectedObject, JSC::PropertySlot::InternalMethodType::GetOwnProperty);
    bool expectedHasCause = expectedObject->methodTable()->getOwnPropertySlot(expectedObject, globalObject, causeIdentifier, expectedCauseSlot);
    RETURN_IF_EXCEPTION(scope, false);
    if (expectedHasCause && (expectedCauseSlot.attributes() & JSC::PropertyAttribute::DontEnum)) {
        JSC::PropertySlot actualCauseSlot(actualObject, JSC::PropertySlot::InternalMethodType::GetOwnProperty);
        bool actualHasCause = actualObject->methodTable()->getOwnPropertySlot(actualObject, globalObject, causeIdentifier, actualCauseSlot);
        RETURN_IF_EXCEPTION(scope, false);
        if (!actualHasCause)
            return false;
        JSValue actualCause = actualObject->get(globalObject, causeIdentifier);
        RETURN_IF_EXCEPTION(scope, false);
        JSValue expectedCause = expectedObject->get(globalObject, causeIdentifier);
        RETURN_IF_EXCEPTION(scope, false);
        bool equal = expectedCause.isUndefined() || compareBranch(globalObject, gcBuffer, cycles, scope, actualCause, expectedCause);
        RETURN_IF_EXCEPTION(scope, false);
        if (!equal)
            return false;
    }
    return objectSubset(globalObject, gcBuffer, cycles, scope, actual, expected);
}

static JSC::JSWrapperObject* asBoxedPrimitive(JSValue value)
{
    if (!value.isCell())
        return nullptr;
    JSC::JSCell* cell = value.asCell();
    if (cell->inherits<JSC::NumberObject>() || cell->inherits<JSC::BooleanObject>()
        || cell->inherits<JSC::BigIntObject>() || cell->inherits<JSC::SymbolObject>()
        || cell->inherits<JSC::StringObject>())
        return uncheckedDowncast<JSC::JSWrapperObject>(cell);
    return nullptr;
}

// Container contents first, then own enumerable properties on the Map/Set
// object itself — node's partial mode checks both (subset semantics), like
// every other container arm.
static bool mapSubsetAndProps(JSC::JSGlobalObject* globalObject, JSC::MarkedArgumentBuffer& gcBuffer, CycleState& cycles, JSC::ThrowScope& scope, JSValue actual, JSValue expected)
{
    bool contents = mapSubset(globalObject, gcBuffer, cycles, scope, actual, expected);
    RETURN_IF_EXCEPTION(scope, false);
    if (!contents)
        return false;
    return objectSubset(globalObject, gcBuffer, cycles, scope, actual, expected);
}

static bool setSubsetAndProps(JSC::JSGlobalObject* globalObject, JSC::MarkedArgumentBuffer& gcBuffer, CycleState& cycles, JSC::ThrowScope& scope, JSValue actual, JSValue expected)
{
    bool contents = setSubset(globalObject, gcBuffer, cycles, scope, actual, expected);
    RETURN_IF_EXCEPTION(scope, false);
    if (!contents)
        return false;
    return objectSubset(globalObject, gcBuffer, cycles, scope, actual, expected);
}

static bool isSpecialValue(JSValue value)
{
    // `typeof x !== "object"`
    return !value.isObject() || value.isCallable();
}

static bool compareBranch(JSC::JSGlobalObject* globalObject, JSC::MarkedArgumentBuffer& gcBuffer, CycleState& cycles, JSC::ThrowScope& scope, JSValue actual, JSValue expected)
{
    auto& vm = globalObject->vm();
    if (!vm.isSafeToRecurse()) [[unlikely]] {
        JSC::throwStackOverflowError(globalObject, scope);
        return false;
    }

    bool referenceEqual = JSC::sameValueZero(globalObject, actual, expected);
    RETURN_IF_EXCEPTION(scope, false);
    if (referenceEqual) {
        // `actual === expected` except +0 vs -0, which Object.is rejects.
        if (actual.isNumber() && actual.asNumber() == 0)
            return std::signbit(actual.asNumber()) == std::signbit(expected.asNumber());
        return true;
    }

    if (isSpecialValue(actual) || isSpecialValue(expected))
        return false;

    const JSC::JSType actualType = actual.asCell()->type();
    const JSC::JSType expectedType = expected.asCell()->type();

    // Objects with different type tags are never partially equal. Views go by their type.
    if (!JSC::isTypedArrayTypeIncludingDataView(actualType)) {
        JSC::JSString* actualTag = JSC::objectPrototypeToString(globalObject, actual);
        RETURN_IF_EXCEPTION(scope, false);
        JSC::JSString* expectedTag = JSC::objectPrototypeToString(globalObject, expected);
        RETURN_IF_EXCEPTION(scope, false);
        bool tagsEqual = actualTag == expectedTag || actualTag->equal(globalObject, expectedTag);
        RETURN_IF_EXCEPTION(scope, false);
        if (!tagsEqual)
            return false;
        if (actualType == JSC::FinalObjectType && expectedType == JSC::FinalObjectType && actualTag == vm.smallStrings.objectObjectString()) [[likely]]
            return withCycleGuard(globalObject, gcBuffer, cycles, scope, actual, expected, objectSubset);
    }

    bool actualIsArray = JSC::isArray(globalObject, actual);
    RETURN_IF_EXCEPTION(scope, false);
    bool expectedIsArray = JSC::isArray(globalObject, expected);
    RETURN_IF_EXCEPTION(scope, false);
    if (actualIsArray != expectedIsArray)
        return false;
    if (actualIsArray)
        return withCycleGuard(globalObject, gcBuffer, cycles, scope, actual, expected, arraySubsequence);

    // Distinct weak collections and promises are never partially equal.
    if (actualType == JSC::JSWeakSetType || actualType == JSC::JSWeakMapType || actualType == JSC::JSPromiseType
        || expectedType == JSC::JSWeakSetType || expectedType == JSC::JSWeakMapType || expectedType == JSC::JSPromiseType)
        return false;

    if (actualType == JSC::JSMapType || expectedType == JSC::JSMapType) {
        if (actualType != expectedType || uncheckedDowncast<JSC::JSMap>(expected.asCell())->size() > uncheckedDowncast<JSC::JSMap>(actual.asCell())->size())
            return false;
        return withCycleGuard(globalObject, gcBuffer, cycles, scope, actual, expected, mapSubsetAndProps);
    }

    const bool actualIsView = JSC::isTypedArrayTypeIncludingDataView(actualType);
    const bool expectedIsView = JSC::isTypedArrayTypeIncludingDataView(expectedType);
    if (actualIsView || expectedIsView) {
        if (actualIsView != expectedIsView || actualType != expectedType)
            return false;
        auto* actualView = uncheckedDowncast<JSC::JSArrayBufferView>(actual.asCell());
        auto* expectedView = uncheckedDowncast<JSC::JSArrayBufferView>(expected.asCell());
        // node reads byteLength first, which throws for such a DataView and is 0 for such a typed array.
        if (actualType == JSC::DataViewType && (actualView->isOutOfBounds() || expectedView->isOutOfBounds())) [[unlikely]] {
            throwTypeError(globalObject, scope, "Cannot perform get DataView.prototype.byteLength on a detached or out-of-bounds ArrayBuffer"_s);
            return false;
        }
        bool contents = actualView->length() ? partialBufferContentsEquiv(globalObject, scope, actual, expected) : !expectedView->length();
        RETURN_IF_EXCEPTION(scope, false);
        if (!contents)
            return false;
        // node also matches expected's own enumerable non-index properties
        // on every view; index keys stay with the contents containment.
        return withCycleGuard(globalObject, gcBuffer, cycles, scope, actual, expected, nonIndexObjectSubset);
    }

    const bool actualIsBuffer = actualType == JSC::ArrayBufferType;
    const bool expectedIsBuffer = expectedType == JSC::ArrayBufferType;
    if (actualIsBuffer || expectedIsBuffer) {
        if (actualIsBuffer != expectedIsBuffer)
            return false;
        bool contents = partialBufferContentsEquiv(globalObject, scope, actual, expected);
        RETURN_IF_EXCEPTION(scope, false);
        if (!contents)
            return false;
        return withCycleGuard(globalObject, gcBuffer, cycles, scope, actual, expected, objectSubset);
    }

    const bool actualIsKeyObject = actual.isCell() && actual.asCell()->inherits<Bun::JSKeyObject>();
    const bool expectedIsKeyObject = expected.isCell() && expected.asCell()->inherits<Bun::JSKeyObject>();
    if (actualIsKeyObject || expectedIsKeyObject) {
        if (!actualIsKeyObject || !expectedIsKeyObject)
            return false;
        // KeyObject.prototype.equals, called like the JS implementation did.
        JSC::JSObject* actualObject = actual.getObject();
        JSValue equalsFunction = actualObject->get(globalObject, JSC::Identifier::fromString(vm, "equals"_s));
        RETURN_IF_EXCEPTION(scope, false);
        auto callData = JSC::getCallData(equalsFunction);
        if (callData.type == JSC::CallData::Type::None)
            return false;
        JSC::MarkedArgumentBuffer args;
        args.append(expected);
        JSValue result = JSC::call(globalObject, equalsFunction, callData, actual, args);
        RETURN_IF_EXCEPTION(scope, false);
        if (!result.toBoolean(globalObject))
            return false;
        return withCycleGuard(globalObject, gcBuffer, cycles, scope, actual, expected, objectSubset);
    }

    const bool actualIsCryptoKey = actual.isCell() && actual.asCell()->inherits<Bun::JSCryptoKey>();
    const bool expectedIsCryptoKey = expected.isCell() && expected.asCell()->inherits<Bun::JSCryptoKey>();
    if (actualIsCryptoKey || expectedIsCryptoKey) {
        if (!actualIsCryptoKey || !expectedIsCryptoKey)
            return false;
        auto& actualKey = *uncheckedDowncast<Bun::JSCryptoKey>(actual.asCell());
        auto& expectedKey = *uncheckedDowncast<Bun::JSCryptoKey>(expected.asCell());
        if (!Bun::KeyObject::cryptoKeysEqual(actualKey, expectedKey))
            return false;
        return withCycleGuard(globalObject, gcBuffer, cycles, scope, actual, expected, objectSubset);
    }

    const bool actualIsURL = actual.isCell() && actual.asCell()->inherits<Bun::Bindgen::Generated::JSURL>();
    const bool expectedIsURL = expected.isCell() && expected.asCell()->inherits<Bun::Bindgen::Generated::JSURL>();
    if (actualIsURL || expectedIsURL) {
        if (!actualIsURL || !expectedIsURL)
            return false;
        JSValue actualHref = uncheckedDowncast<Bun::Bindgen::Generated::JSURL>(actual.asCell())->href(globalObject);
        RETURN_IF_EXCEPTION(scope, false);
        JSValue expectedHref = uncheckedDowncast<Bun::Bindgen::Generated::JSURL>(expected.asCell())->href(globalObject);
        RETURN_IF_EXCEPTION(scope, false);
        bool isSameHref = JSValue::strictEqual(globalObject, actualHref, expectedHref);
        RETURN_IF_EXCEPTION(scope, false);
        if (!isSameHref)
            return false;
        return withCycleGuard(globalObject, gcBuffer, cycles, scope, actual, expected, objectSubset);
    }

    if (actualType == JSC::JSSetType || expectedType == JSC::JSSetType) {
        if (actualType != expectedType || uncheckedDowncast<JSC::JSSet>(expected.asCell())->size() > uncheckedDowncast<JSC::JSSet>(actual.asCell())->size())
            return false;
        return withCycleGuard(globalObject, gcBuffer, cycles, scope, actual, expected, setSubsetAndProps);
    }

    // Dates and RegExps: internal value compared strictly, own enumerable properties with subset
    // semantics (node's partial mode; straight strict compare would be prototype-sensitive).
    const bool actualIsDate = actualType == JSC::JSDateType;
    const bool expectedIsDate = expectedType == JSC::JSDateType;
    if (actualIsDate || expectedIsDate) {
        if (!actualIsDate || !expectedIsDate)
            return false;
        const double actualTime = uncheckedDowncast<JSC::DateInstance>(actual.asCell())->internalNumber();
        const double expectedTime = uncheckedDowncast<JSC::DateInstance>(expected.asCell())->internalNumber();
        if (actualTime != expectedTime && !(std::isnan(actualTime) && std::isnan(expectedTime)))
            return false;
        return withCycleGuard(globalObject, gcBuffer, cycles, scope, actual, expected, objectSubset);
    }

    const bool actualIsRegExp = actualType == JSC::RegExpObjectType;
    const bool expectedIsRegExp = expectedType == JSC::RegExpObjectType;
    if (actualIsRegExp || expectedIsRegExp) {
        if (!actualIsRegExp || !expectedIsRegExp)
            return false;
        auto* actualRegExp = uncheckedDowncast<JSC::RegExpObject>(actual.asCell());
        auto* expectedRegExp = uncheckedDowncast<JSC::RegExpObject>(expected.asCell());
        if (JSC::RegExp::escapedPattern(actualRegExp->regExp()->pattern()) != JSC::RegExp::escapedPattern(expectedRegExp->regExp()->pattern())
            || actualRegExp->regExp()->flags() != expectedRegExp->regExp()->flags())
            return false;
        // node also compares lastIndex strictly (comparisons.js isRegExp arm).
        bool lastIndexEqual = JSC::sameValue(globalObject, actualRegExp->getLastIndex(), expectedRegExp->getLastIndex());
        RETURN_IF_EXCEPTION(scope, false);
        if (!lastIndexEqual)
            return false;
        return withCycleGuard(globalObject, gcBuffer, cycles, scope, actual, expected, objectSubset);
    }

    // Boxed primitives: [[*Data]] compared via Object.is, then own props as a subset — node
    // unwraps the slot before the property walk. Concrete classes only (JSWrapperObject has no
    // discriminating ClassInfo, so a base-class downcast would match every object).
    auto* actualWrapper = asBoxedPrimitive(actual);
    auto* expectedWrapper = asBoxedPrimitive(expected);
    if (actualWrapper || expectedWrapper) {
        if (!actualWrapper || !expectedWrapper)
            return false;
        bool internalEqual = JSC::sameValue(globalObject, actualWrapper->internalValue(), expectedWrapper->internalValue());
        RETURN_IF_EXCEPTION(scope, false);
        if (!internalEqual)
            return false;
        return withCycleGuard(globalObject, gcBuffer, cycles, scope, actual, expected, objectSubset);
    }

    const bool actualIsError = actualType == JSC::ErrorInstanceType || JSC::JSObject::defaultHasInstance(globalObject, actual, globalObject->errorPrototype());
    RETURN_IF_EXCEPTION(scope, false);
    const bool expectedIsError = expectedType == JSC::ErrorInstanceType || JSC::JSObject::defaultHasInstance(globalObject, expected, globalObject->errorPrototype());
    RETURN_IF_EXCEPTION(scope, false);
    if (actualIsError || expectedIsError) {
        if (!actualIsError || !expectedIsError)
            return false;
        return withCycleGuard(globalObject, gcBuffer, cycles, scope, actual, expected, errorSubset);
    }

    return withCycleGuard(globalObject, gcBuffer, cycles, scope, actual, expected, objectSubset);
}

} // namespace PartialDeepEqual

JSC_DEFINE_HOST_FUNCTION(jsFunction_isPartialDeepStrictEqual,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSC::MarkedArgumentBuffer gcBuffer;
    PartialDeepEqual::CycleState cycles;
    bool result = PartialDeepEqual::compareBranch(globalObject, gcBuffer, cycles, scope, callframe->argument(0), callframe->argument(1));
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsBoolean(result));
}

extern "C" bool Bun__deepEqualsNodeLoose(JSC::EncodedJSValue a, JSC::EncodedJSValue b, JSC::JSGlobalObject* globalObject);

// assert.deepEqual: node's kLoose mode.
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsDeepEqual,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    bool result = Bun__deepEqualsNodeLoose(JSValue::encode(callframe->argument(0)), JSValue::encode(callframe->argument(1)), globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsBoolean(result));
}

extern "C" bool Bun__deepEqualsNodeStrict(JSC::EncodedJSValue a, JSC::EncodedJSValue b, JSC::JSGlobalObject* globalObject);
extern "C" bool Bun__deepEqualsNodeStrictSkipProto(JSC::EncodedJSValue a, JSC::EncodedJSValue b, JSC::JSGlobalObject* globalObject);

// util.isDeepStrictEqual / assert.deepStrictEqual: node semantics including the [[Prototype]]
// identity check Bun.deepEquals omits. argument(2) truthy = node's kStrictWithoutPrototypes.
// https://github.com/nodejs/node/blob/main/lib/internal/util/comparisons.js
JSC_DEFINE_HOST_FUNCTION(jsFunction_isDeepStrictEqual,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    bool skipPrototype = callframe->argument(2).toBoolean(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    bool result = skipPrototype
        ? Bun__deepEqualsNodeStrictSkipProto(JSValue::encode(callframe->argument(0)), JSValue::encode(callframe->argument(1)), globalObject)
        : Bun__deepEqualsNodeStrict(JSValue::encode(callframe->argument(0)), JSValue::encode(callframe->argument(1)), globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsBoolean(result));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionIsError,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_VALUE
    if (value.isCell()) {
        if (value.inherits<JSC::ErrorInstance>() || value.asCell()->type() == ErrorInstanceType)
            return JSValue::encode(jsBoolean(true));

        VM& vm = globalObject->vm();
        auto scope = DECLARE_THROW_SCOPE(vm);
        JSObject* object = value.toObject(globalObject);

        // node util.isError relies on toString
        // https://github.com/nodejs/node/blob/cf8c6994e0f764af02da4fa70bc5962142181bf3/doc/api/util.md#L2923
        // util.isError is deprecated and removed in node 23
        PropertySlot slot(object, PropertySlot::InternalMethodType::VMInquiry, &vm);
        bool has = object->getPropertySlot(globalObject, JSC::Identifiers::toStringTagSymbol(), slot);
        scope.assertNoException();
        slot.disallowVMEntry.reset();
        if (has) {
            if (slot.isValue()) {
                JSValue value = slot.getValue(globalObject, JSC::Identifiers::toStringTagSymbol());
                if (value.isString()) {
                    String tag { asString(value)->value(globalObject)->get() };
                    RETURN_IF_EXCEPTION(scope, {});
                    if (tag == "Error"_s)
                        return JSValue::encode(jsBoolean(true));
                }
            }
        }

        // May call a Proxy's getPrototypeOf trap.
        JSValue proto = object->getPrototype(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        if (proto.isCell() && (proto.inherits<JSC::ErrorInstance>() || proto.asCell()->type() == ErrorInstanceType || proto.inherits<JSC::ErrorPrototype>()))
            return JSValue::encode(jsBoolean(true));
    }

    return JSValue::encode(jsBoolean(false));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsNativeError,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_VALUE
    if (value.isCell()) {
        JSCell* cell = value.asCell();
        if (cell->type() == ErrorInstanceType)
            return JSValue::encode(jsBoolean(true));

        // Workaround for https://github.com/oven-sh/bun/issues/11780
        // They have code that does
        //      assert(util.types.isNativeError(resolveMessage))
        // FIXME: delete this once ResolveMessage and BuildMessage extend Error
        if (cell->inherits<Bun::Bindgen::Generated::JSResolveMessage>() || cell->inherits<Bun::Bindgen::Generated::JSBuildMessage>())
            return JSValue::encode(jsBoolean(true));
    }

    return JSValue::encode(jsBoolean(false));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsRegExp,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_VALUE
    return JSValue::encode(
        jsBoolean(value.isCell() && value.asCell()->type() == RegExpObjectType));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsAsyncFunction,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_VALUE

    auto* function = dynamicDowncast<JSFunction>(value);
#if ENABLE(AOT)
    if (value.isCell() && value.asCell()->vm().hasCompiledCode()) {
        auto declaredAs = JSC::AOT::declaredAs(value.asCell());
        if (declaredAs != JSC::AOT::DeclaredAs::NotCompiled)
            return JSValue::encode(jsBoolean(declaredAs == JSC::AOT::DeclaredAs::AsyncFunction || declaredAs == JSC::AOT::DeclaredAs::AsyncGeneratorFunction));
    }
#endif
    if (!function || function->isHostFunction())
        return JSValue::encode(jsBoolean(false));

    auto* executable = function->jsExecutable();
    if (!executable)
        return JSValue::encode(jsBoolean(false));

    if (executable->isAsyncGenerator()) {
        return JSValue::encode(jsBoolean(true));
    }

    auto proto = function->getPrototype(globalObject);
    if (!proto.isCell()) {
        return JSValue::encode(jsBoolean(false));
    }

    auto* protoCell = proto.asCell();
    return JSValue::encode(
        jsBoolean(protoCell->inherits<AsyncFunctionPrototype>()));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsGeneratorFunction,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_VALUE
    auto* function = dynamicDowncast<JSFunction>(value);
#if ENABLE(AOT)
    if (value.isCell() && value.asCell()->vm().hasCompiledCode()) {
        auto declaredAs = JSC::AOT::declaredAs(value.asCell());
        if (declaredAs != JSC::AOT::DeclaredAs::NotCompiled)
            return JSValue::encode(jsBoolean(declaredAs == JSC::AOT::DeclaredAs::GeneratorFunction || declaredAs == JSC::AOT::DeclaredAs::AsyncGeneratorFunction));
    }
#endif
    if (!function || function->isHostFunction())
        return JSValue::encode(jsBoolean(false));

    auto* executable = function->jsExecutable();
    if (!executable)
        return JSValue::encode(jsBoolean(false));

    return JSValue::encode(
        jsBoolean(executable->isGenerator() || executable->isAsyncGenerator()));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsGeneratorObject,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL

#if ENABLE(AOT)
    if (cell->vm().hasCompiledCode() && JSC::AOT::isGeneratorObject(cell))
        return JSValue::encode(jsBoolean(true));
#endif
    return JSValue::encode(jsBoolean(cell->type() == JSGeneratorType || cell->type() == JSAsyncGeneratorType));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsPromise,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    return JSValue::encode(jsBoolean(cell->type() == JSPromiseType));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsMap, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    return JSValue::encode(jsBoolean(cell->type() == JSMapType));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsSet, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    return JSValue::encode(jsBoolean(cell->type() == JSSetType));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsMapIterator,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    return JSValue::encode(jsBoolean(cell->type() == JSMapIteratorType));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsSetIterator,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    return JSValue::encode(jsBoolean(cell->type() == JSSetIteratorType));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsWeakMap,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    return JSValue::encode(jsBoolean(cell->type() == JSWeakMapType));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsWeakSet,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    return JSValue::encode(jsBoolean(cell->type() == JSWeakSetType));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsArrayBuffer,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    auto* arrayBuffer = dynamicDowncast<JSArrayBuffer>(cell);
    if (!arrayBuffer)
        return JSValue::encode(jsBoolean(false));
    return JSValue::encode(jsBoolean(!arrayBuffer->isShared()));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsDataView,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    return JSValue::encode(jsBoolean(cell->type() == DataViewType));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsSharedArrayBuffer,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    auto* arrayBuffer = dynamicDowncast<JSArrayBuffer>(cell);
    if (!arrayBuffer)
        return JSValue::encode(jsBoolean(false));
    return JSValue::encode(jsBoolean(arrayBuffer->isShared()));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsProxy, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    return JSValue::encode(jsBoolean(cell->type() == ProxyObjectType));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsModuleNamespaceObject,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL

#if ENABLE(AOT)
    if (cell->vm().hasCompiledCode() && JSC::AOT::isModuleNamespace(cell))
        return JSValue::encode(jsBoolean(true));
#endif
    return JSValue::encode(jsBoolean(cell->type() == ModuleNamespaceObjectType));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsAnyArrayBuffer,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    auto* arrayBuffer = dynamicDowncast<JSArrayBuffer>(cell);
    return JSValue::encode(jsBoolean(arrayBuffer != nullptr));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsBoxedPrimitive,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    switch (cell->type()) {
    case JSC::BooleanObjectType:
    case JSC::NumberObjectType:
    case JSC::StringObjectType:
    case JSC::DerivedStringObjectType:
        return JSValue::encode(jsBoolean(true));

    default:
        return JSValue::encode(jsBoolean(cell->inherits<JSC::SymbolObject>() || cell->inherits<JSC::BigIntObject>()));
    }
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsArrayBufferView,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    return JSValue::encode(
        jsBoolean(cell->type() >= Int8ArrayType && cell->type() <= DataViewType));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsTypedArray,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    return JSValue::encode(jsBoolean(cell->type() >= Int8ArrayType && cell->type() <= BigUint64ArrayType));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsUint8Array,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    return JSValue::encode(jsBoolean(cell->type() == Uint8ArrayType));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsUint8ClampedArray,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    return JSValue::encode(jsBoolean(cell->type() == Uint8ClampedArrayType));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsUint16Array,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    return JSValue::encode(jsBoolean(cell->type() == Uint16ArrayType));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsUint32Array,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    return JSValue::encode(jsBoolean(cell->type() == Uint32ArrayType));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsInt8Array,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    return JSValue::encode(jsBoolean(cell->type() == Int8ArrayType));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsInt16Array,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    return JSValue::encode(jsBoolean(cell->type() == Int16ArrayType));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsInt32Array,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    return JSValue::encode(jsBoolean(cell->type() == Int32ArrayType));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsFloat16Array,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    return JSValue::encode(jsBoolean(cell->type() == Float16ArrayType));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsFloat32Array,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    return JSValue::encode(jsBoolean(cell->type() == Float32ArrayType));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsFloat64Array,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    return JSValue::encode(jsBoolean(cell->type() == Float64ArrayType));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsBigInt64Array,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    return JSValue::encode(jsBoolean(cell->type() == BigInt64ArrayType));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsBigUint64Array,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    return JSValue::encode(jsBoolean(cell->type() == BigUint64ArrayType));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsKeyObject,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    return JSValue::encode(jsBoolean(cell->inherits<Bun::JSKeyObject>()));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsCryptoKey,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    return JSValue::encode(jsBoolean(cell->inherits<Bun::JSCryptoKey>()));
}
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsEventTarget,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    GET_FIRST_CELL
    return JSValue::encode(jsBoolean(cell->inherits<Bun::Bindgen::Generated::JSEventTarget>()));
}

namespace Zig {

// Hardcoded module "node:util/types"
DEFINE_NATIVE_MODULE_NOINLINE(NodeUtilTypes)
{
    INIT_NATIVE_MODULE(NodeUtilTypes, 44);

    putNativeFn(Identifier::fromString(vm, "isExternal"_s), jsFunctionIsExternal);
    putNativeFn(Identifier::fromString(vm, "isDate"_s), jsFunctionIsDate);
    putNativeFn(Identifier::fromString(vm, "isArgumentsObject"_s), jsFunctionIsArgumentsObject);
    putNativeFn(Identifier::fromString(vm, "isBigIntObject"_s), jsFunctionIsBigIntObject);
    putNativeFn(Identifier::fromString(vm, "isBooleanObject"_s), jsFunctionIsBooleanObject);
    putNativeFn(Identifier::fromString(vm, "isNumberObject"_s), jsFunctionIsNumberObject);
    putNativeFn(Identifier::fromString(vm, "isStringObject"_s), jsFunctionIsStringObject);
    putNativeFn(Identifier::fromString(vm, "isSymbolObject"_s), jsFunctionIsSymbolObject);
    putNativeFn(Identifier::fromString(vm, "isNativeError"_s), jsFunctionIsNativeError);
    putNativeFn(Identifier::fromString(vm, "isRegExp"_s), jsFunctionIsRegExp);
    putNativeFn(Identifier::fromString(vm, "isAsyncFunction"_s), jsFunctionIsAsyncFunction);
    putNativeFn(Identifier::fromString(vm, "isGeneratorFunction"_s), jsFunctionIsGeneratorFunction);
    putNativeFn(Identifier::fromString(vm, "isGeneratorObject"_s), jsFunctionIsGeneratorObject);
    putNativeFn(Identifier::fromString(vm, "isPromise"_s), jsFunctionIsPromise);
    putNativeFn(Identifier::fromString(vm, "isMap"_s), jsFunctionIsMap);
    putNativeFn(Identifier::fromString(vm, "isSet"_s), jsFunctionIsSet);
    putNativeFn(Identifier::fromString(vm, "isMapIterator"_s), jsFunctionIsMapIterator);
    putNativeFn(Identifier::fromString(vm, "isSetIterator"_s), jsFunctionIsSetIterator);
    putNativeFn(Identifier::fromString(vm, "isWeakMap"_s), jsFunctionIsWeakMap);
    putNativeFn(Identifier::fromString(vm, "isWeakSet"_s), jsFunctionIsWeakSet);
    putNativeFn(Identifier::fromString(vm, "isArrayBuffer"_s), jsFunctionIsArrayBuffer);
    putNativeFn(Identifier::fromString(vm, "isDataView"_s), jsFunctionIsDataView);
    putNativeFn(Identifier::fromString(vm, "isSharedArrayBuffer"_s), jsFunctionIsSharedArrayBuffer);
    putNativeFn(Identifier::fromString(vm, "isProxy"_s), jsFunctionIsProxy);
    putNativeFn(Identifier::fromString(vm, "isModuleNamespaceObject"_s), jsFunctionIsModuleNamespaceObject);
    putNativeFn(Identifier::fromString(vm, "isAnyArrayBuffer"_s), jsFunctionIsAnyArrayBuffer);
    putNativeFn(Identifier::fromString(vm, "isBoxedPrimitive"_s), jsFunctionIsBoxedPrimitive);
    putNativeFn(Identifier::fromString(vm, "isArrayBufferView"_s), jsFunctionIsArrayBufferView);
    putNativeFn(Identifier::fromString(vm, "isTypedArray"_s), jsFunctionIsTypedArray);
    putNativeFn(Identifier::fromString(vm, "isUint8Array"_s), jsFunctionIsUint8Array);
    putNativeFn(Identifier::fromString(vm, "isUint8ClampedArray"_s), jsFunctionIsUint8ClampedArray);
    putNativeFn(Identifier::fromString(vm, "isUint16Array"_s), jsFunctionIsUint16Array);
    putNativeFn(Identifier::fromString(vm, "isUint32Array"_s), jsFunctionIsUint32Array);
    putNativeFn(Identifier::fromString(vm, "isInt8Array"_s), jsFunctionIsInt8Array);
    putNativeFn(Identifier::fromString(vm, "isInt16Array"_s), jsFunctionIsInt16Array);
    putNativeFn(Identifier::fromString(vm, "isInt32Array"_s), jsFunctionIsInt32Array);
    putNativeFn(Identifier::fromString(vm, "isFloat16Array"_s), jsFunctionIsFloat16Array);
    putNativeFn(Identifier::fromString(vm, "isFloat32Array"_s), jsFunctionIsFloat32Array);
    putNativeFn(Identifier::fromString(vm, "isFloat64Array"_s), jsFunctionIsFloat64Array);
    putNativeFn(Identifier::fromString(vm, "isBigInt64Array"_s), jsFunctionIsBigInt64Array);
    putNativeFn(Identifier::fromString(vm, "isBigUint64Array"_s), jsFunctionIsBigUint64Array);
    putNativeFn(Identifier::fromString(vm, "isKeyObject"_s), jsFunctionIsKeyObject);
    putNativeFn(Identifier::fromString(vm, "isCryptoKey"_s), jsFunctionIsCryptoKey);
    putNativeFn(Identifier::fromString(vm, "isEventTarget"_s), jsFunctionIsEventTarget);

    RETURN_NATIVE_MODULE();
}

} // namespace Zig
