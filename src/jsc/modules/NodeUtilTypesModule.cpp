#include "BunClientData.h"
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
#include "webcrypto/JSCryptoKey.h"
#include "webcrypto/JSJsonWebKey.h"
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

extern "C" bool JSC__JSValue__strictDeepEquals(JSC::EncodedJSValue, JSC::EncodedJSValue, JSC::JSGlobalObject*);

// assert.partialDeepStrictEqual (node's kPartial mode), fully native. `expected` must be
// recursively contained in `actual`; a cycle is decided by a second run under node's memos (compareAgain).
// https://github.com/nodejs/node/blob/main/lib/internal/util/comparisons.js
namespace PartialDeepEqual {

// The state of handleCycles: https://github.com/nodejs/node/blob/v26.12.1/lib/internal/util/comparisons.js#L536-L591
struct Memos {
    explicit Memos(JSC::MarkedArgumentBuffer& kept)
        : kept(kept)
    {
    }

    // node's names. `a` is null until the first pair arrives.
    JSC::JSCell* a { nullptr };
    JSC::JSCell* b { nullptr };
    JSC::JSCell* c { nullptr };
    JSC::JSCell* d { nullptr };
    bool deep { false };
    bool hasSet { false };
    WTF::HashSet<JSC::JSCell*> set;
    // Roots what stays in `set` when its comparison is over.
    JSC::MarkedArgumentBuffer& kept;
};

// What a pair under the cycle guard compares: node's `iterationType`, and which own keys of `expected` count.
enum class Arm : uint8_t {
    Keys,
    NonIndexKeys,
    Array,
    Map,
    Set,
};

// Why a run gave up.
enum class End : uint8_t {
    None,
    PairRepeats,
    NoStack,
};

// Above the soft limit, where operand code gets a RangeError: a comparison that cannot end must give up before that.
static void* stackEndOfFirstRun(JSC::VM& vm)
{
#if ASAN_ENABLED
    static constexpr size_t headroom = 384 * KB;
#else
    static constexpr size_t headroom = 128 * KB;
#endif
    return static_cast<char*>(vm.softStackLimit()) + headroom;
}

struct CycleState {
    explicit CycleState(JSC::VM& vm)
        : stackEnd(stackEndOfFirstRun(vm))
    {
        open.fill(vm, 16, [](JSValue*) {});
    }

    // Two values for each pair that the run is inside of. A run without memos has them in `open`: `actual`, `expected`.
    JSC::MarkedVector<JSValue, 16> open;
    size_t openValues { 0 };
    // Errors whose fields are under comparison: their pairs are not open yet.
    size_t openErrors { 0 };
    // The end of the stack of the run. endsAtStackEnd says what happens there.
    void* stackEnd;
    bool throwsAtStackEnd { false };
    End ended { End::None };
    // A run under node's memos.
    std::optional<Memos> memos;
    // The levels of the first run where its stack ended.
    size_t levelsWhereStackEnded { std::numeric_limits<size_t>::max() };
};

using Comparison = bool(JSC::JSGlobalObject*, JSC::MarkedArgumentBuffer&, CycleState&, JSC::ThrowScope&, JSValue actual, JSValue expected);
static Comparison compareBranch, objectSubset, nonIndexObjectSubset, arraySubsequence, mapSubsetAndProps, setSubsetAndProps;

static Comparison* bodyOf(Arm arm)
{
    switch (arm) {
    case Arm::Keys:
        return objectSubset;
    case Arm::NonIndexKeys:
        return nonIndexObjectSubset;
    case Arm::Array:
        return arraySubsequence;
    case Arm::Map:
        return mapSubsetAndProps;
    case Arm::Set:
        return setSubsetAndProps;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

// A call from the lower half of the stack: a first run that does not fit there says nothing about the comparison.
static bool isCalledDeep(JSC::VM& vm)
{
    const auto* top = static_cast<const char*>(vm.stackPointerAtVMEntry());
    const auto* end = static_cast<const char*>(stackEndOfFirstRun(vm));
    const auto* call = reinterpret_cast<const char*>(vm.topCallFrame);
    return call < end + (top - end) / 2;
}

// How deep a run is: each pair and each Error that it is inside of takes stack.
static size_t levelsOf(const CycleState& cycles)
{
    return cycles.openValues / 2 + cycles.openErrors;
}

// Out of line, like the other helpers here: their locals stay out of the frames that are under every nested pair.
static NEVER_INLINE bool endsAtStackEnd(JSC::JSGlobalObject* globalObject, CycleState& cycles, JSC::ThrowScope& scope)
{
    auto& vm = globalObject->vm();
    if (!cycles.throwsAtStackEnd && isCalledDeep(vm)) {
        cycles.stackEnd = vm.stackLimit();
        cycles.throwsAtStackEnd = true;
    }
    if (!cycles.throwsAtStackEnd) {
        if (!cycles.memos)
            cycles.levelsWhereStackEnded = levelsOf(cycles);
        cycles.ended = End::NoStack;
        return true;
    }
    if (vm.isSafeToRecurse())
        return false;
    JSC::throwStackOverflowError(globalObject, scope);
    return true;
}

// node's keyCheck: https://github.com/nodejs/node/blob/v26.12.1/lib/internal/util/comparisons.js#L523-L528
static bool hasNoKeyOrEntry(JSC::JSGlobalObject* globalObject, JSC::ThrowScope& scope, JSC::JSObject* expected, Arm arm)
{
    if (arm == Arm::Map && uncheckedDowncast<JSC::JSMap>(expected)->size())
        return false;
    if (arm == Arm::Set && uncheckedDowncast<JSC::JSSet>(expected)->size())
        return false;
    auto& vm = globalObject->vm();
    const bool indexKeysCount = arm != Arm::Array && arm != Arm::NonIndexKeys;

    // An object whose keys are those of its structure and of a plain vector of elements: the first key answers.
    JSC::Structure* structure = expected->structure();
    const JSC::IndexingType indexingType = structure->indexingType();
    const bool plainKeys = !structure->typeInfo().overridesAnyFormOfGetOwnPropertyNames() && !structure->hasNonReifiedStaticProperties()
        && (!indexKeysCount || !JSC::hasAnyArrayStorage(indexingType));
    if (plainKeys) {
        if (indexKeysCount && JSC::hasIndexedProperties(indexingType)) {
            for (unsigned i = 0, length = expected->getArrayLength(); i < length; i++) {
                if (expected->canGetIndexQuickly(i))
                    return false;
            }
        }
        bool found = false;
        structure->forEachProperty(vm, [&](const JSC::PropertyTableEntry& entry) -> bool {
            if ((entry.attributes() & JSC::PropertyAttribute::DontEnum) || JSC::PropertyName(entry.key()).isPrivateName())
                return true;
            found = true;
            return false;
        });
        return !found;
    }

    JSC::PropertyNameArrayBuilder names(vm, JSC::PropertyNameMode::StringsAndSymbols, JSC::PrivateSymbolMode::Exclude);
    if (indexKeysCount)
        expected->methodTable()->getOwnPropertyNames(expected, globalObject, names, JSC::DontEnumPropertiesMode::Exclude);
    else
        expected->getOwnNonIndexPropertyNames(globalObject, names, JSC::DontEnumPropertiesMode::Exclude);
    RETURN_IF_EXCEPTION(scope, false);
    return !names.size();
}

// handleCycles up to objEquiv: https://github.com/nodejs/node/blob/v26.12.1/lib/internal/util/comparisons.js#L536-L583
static NEVER_INLINE std::optional<bool> enterMemos(JSC::JSGlobalObject* globalObject, CycleState& cycles, JSC::ThrowScope& scope, JSValue actual, JSValue expected, Arm arm)
{
    Memos& memos = *cycles.memos;
    JSC::JSCell* actualCell = actual.asCell();
    JSC::JSCell* expectedCell = expected.asCell();
    // Memos that get as deep as the run whose stack ended have not ended a cycle: that comparison is only deep.
    if (levelsOf(cycles) + 1 >= cycles.levelsWhereStackEnded) [[unlikely]] {
        cycles.ended = End::NoStack;
        return false;
    }
    if (!memos.a) {
        memos.a = actualCell;
        memos.b = expectedCell;
        return std::nullopt;
    }

    // What handleCycles is about to do with the pair.
    enum class Next : uint8_t {
        Remember,
        AnswerTrue,
        AnswerFalse,
        MakeSet,
    };
    Next next;
    if (memos.hasSet) {
        const bool hasActual = memos.set.contains(actualCell);
        const bool hasExpected = memos.set.contains(expectedCell);
        next = hasActual && hasExpected ? Next::AnswerTrue : hasActual || hasExpected ? Next::AnswerFalse
                                                                                      : Next::Remember;
    } else if (memos.deep)
        next = Next::MakeSet;
    else if (memos.a == actualCell)
        next = memos.b == expectedCell ? Next::AnswerTrue : Next::AnswerFalse;
    else
        next = memos.b == expectedCell ? Next::AnswerFalse : Next::Remember;

    // Answers that node gives ahead of handleCycles (L293-L298, L523-L528); a remembered pair gets them from its comparison.
    if (next != Next::Remember) {
        bool hasElements = false;
        if (arm == Arm::Array) {
            const uint64_t actualLength = static_cast<uint64_t>(JSC::toLength(globalObject, actual.getObject()));
            RETURN_IF_EXCEPTION(scope, false);
            const uint64_t expectedLength = static_cast<uint64_t>(JSC::toLength(globalObject, expected.getObject()));
            RETURN_IF_EXCEPTION(scope, false);
            if (expectedLength > actualLength)
                return false;
            hasElements = expectedLength;
        }
        if (!hasElements && next != Next::AnswerTrue) {
            const bool nothingToCompare = hasNoKeyOrEntry(globalObject, scope, expected.getObject(), arm);
            RETURN_IF_EXCEPTION(scope, false);
            if (nothingToCompare)
                return true;
        }
    }

    if (!memos.hasSet) {
        if (!memos.deep) {
            if (memos.a == actualCell)
                return memos.b == expectedCell;
            if (memos.b == expectedCell)
                return false;
            memos.c = actualCell;
            memos.d = expectedCell;
            memos.deep = true;
            return std::nullopt;
        }
        memos.hasSet = true;
        memos.set.add(memos.a);
        memos.set.add(memos.b);
        memos.set.add(memos.c);
        memos.set.add(memos.d);
    }
    const bool actualIsNew = memos.set.add(actualCell).isNewEntry;
    const bool expectedIsNew = memos.set.add(expectedCell).isNewEntry;
    if (actualIsNew && expectedIsNew)
        return std::nullopt;
    // node leaves the new one in its Set (L578-L583). Rooted, so that its address cannot become another object's.
    if (actualIsNew != expectedIsNew)
        memos.kept.append(actualIsNew ? actual : expected);
    return !actualIsNew && !expectedIsNew;
}

// handleCycles after objEquiv: https://github.com/nodejs/node/blob/v26.12.1/lib/internal/util/comparisons.js#L561-L588
static NEVER_INLINE void leaveMemos(CycleState& cycles, JSC::JSCell* actualCell, JSC::JSCell* expectedCell)
{
    Memos& memos = *cycles.memos;
    cycles.openValues -= 2;
    memos.deep = false;
    if (memos.hasSet) {
        memos.set.remove(actualCell);
        memos.set.remove(expectedCell);
    }
}

static NEVER_INLINE bool withMemos(JSC::JSGlobalObject* globalObject, JSC::MarkedArgumentBuffer& gcBuffer, CycleState& cycles, JSC::ThrowScope& scope, JSValue actual, JSValue expected, Arm arm)
{
    if (const std::optional<bool> answer = enterMemos(globalObject, cycles, scope, actual, expected, arm))
        return *answer;
    cycles.openValues += 2;
    const bool result = bodyOf(arm)(globalObject, cycles.memos->kept, cycles, scope, actual, expected);
    leaveMemos(cycles, actual.asCell(), expected.asCell());
    return result;
}

static bool withOpenPair(JSC::JSGlobalObject*, JSC::MarkedArgumentBuffer&, CycleState&, JSC::ThrowScope&, JSValue actual, JSValue expected, Arm);

static NEVER_INLINE bool withOpenPairInMoreSlots(JSC::JSGlobalObject* globalObject, JSC::MarkedArgumentBuffer& gcBuffer, CycleState& cycles, JSC::ThrowScope& scope, JSValue actual, JSValue expected, Arm arm)
{
    for (size_t more = cycles.open.size(); more; more--)
        cycles.open.append(JSValue());
    return withOpenPair(globalObject, gcBuffer, cycles, scope, actual, expected, arm);
}

// No cycle verdict: the run gives up where a pair is inside its own comparison, and compareAgain goes on from there.
static NEVER_INLINE bool withOpenPair(JSC::JSGlobalObject* globalObject, JSC::MarkedArgumentBuffer& gcBuffer, CycleState& cycles, JSC::ThrowScope& scope, JSValue actual, JSValue expected, Arm arm)
{
    const auto slots = cycles.open.mutableSpan();
    const size_t openValues = cycles.openValues;
    if (openValues + 2 > slots.size()) [[unlikely]]
        return withOpenPairInMoreSlots(globalObject, gcBuffer, cycles, scope, actual, expected, arm);
    const auto open = slots.first(openValues);
    for (size_t i = 0; i + 1 < open.size(); i += 2) {
        if (open[i] == actual && open[i + 1] == expected) {
            cycles.ended = End::PairRepeats;
            return false;
        }
    }
    slots[openValues] = actual;
    slots[openValues + 1] = expected;
    cycles.openValues = openValues + 2;
    const bool result = bodyOf(arm)(globalObject, gcBuffer, cycles, scope, actual, expected);
    cycles.openValues -= 2;
    return result;
}

static ALWAYS_INLINE bool withCycleGuard(JSC::JSGlobalObject* globalObject, JSC::MarkedArgumentBuffer& gcBuffer, CycleState& cycles, JSC::ThrowScope& scope, JSValue actual, JSValue expected, Arm arm)
{
    if (cycles.memos) [[unlikely]]
        return withMemos(globalObject, gcBuffer, cycles, scope, actual, expected, arm);
    return withOpenPair(globalObject, gcBuffer, cycles, scope, actual, expected, arm);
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
    expectedObject->getOwnNonIndexPropertyNames(globalObject, names, JSC::DontEnumPropertiesMode::Exclude);
    RETURN_IF_EXCEPTION(scope, false);
    for (size_t i = 0; i < names.size(); i++) {
        bool equal = ownEnumerableThenCompare(globalObject, gcBuffer, cycles, scope, actualObject, expectedObject, names[i]);
        RETURN_IF_EXCEPTION(scope, false);
        if (!equal)
            return false;
    }
    return true;
}

// No own named key: nothing to compare, and no operand code to run.
static ALWAYS_INLINE bool structureHasNoProperty(JSC::Structure* structure)
{
    return structure->maxOffset() == JSC::invalidOffset && !structure->hasNonReifiedStaticProperties();
}

// Expected's own non-index keys first, as in node's objEquiv, then its elements as a subsequence of actual's, with gaps.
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

    // A JSArray has `length`, which is not enumerable, beside the properties of its structure.
    const JSC::JSType expectedType = expectedObject->type();
    const bool hasNoNamedKey = (expectedType == JSC::ArrayType || expectedType == JSC::DerivedArrayType) && structureHasNoProperty(expectedObject->structure());
    if (!hasNoNamedKey) [[unlikely]] {
        bool namedEqual = nonIndexObjectSubset(globalObject, gcBuffer, cycles, scope, actual, expected);
        RETURN_IF_EXCEPTION(scope, false);
        if (!namedEqual)
            return false;
    }

    uint64_t actualPos = 0;
    for (uint64_t i = 0; i < expectedLength; i++) {
        const uint64_t lastCandidate = actualLength - expectedLength + i;
        JSValue expectedElement = expectedObject->getIndex(globalObject, i);
        RETURN_IF_EXCEPTION(scope, false);
        bool matched = false;
        while (actualPos <= lastCandidate) {
            JSValue actualElement = actualObject->getIndex(globalObject, actualPos);
            RETURN_IF_EXCEPTION(scope, false);
            bool equal = compareBranch(globalObject, gcBuffer, cycles, scope, actualElement, expectedElement);
            RETURN_IF_EXCEPTION(scope, false);
            actualPos++;
            if (equal) {
                matched = true;
                break;
            }
            if (cycles.ended != End::None)
                return false;
        }
        if (!matched)
            return false;
    }

    return true;
}

// Expected's entries as a subset of actual's: identity keys fast-path with
// index reservation so no actual entry is consumed twice; object keys match
// by partial deep equality.
static bool mapSubset(JSC::JSGlobalObject* globalObject, JSC::MarkedArgumentBuffer& gcBuffer, CycleState& cycles, JSC::ThrowScope& scope, JSValue actual, JSValue expected)
{
    auto& vm = globalObject->vm();
    JSC::JSMap* actualMap = uncheckedDowncast<JSC::JSMap>(actual.asCell());
    JSC::JSMap* expectedMap = uncheckedDowncast<JSC::JSMap>(expected.asCell());

    // Materialized lazily, rooted in gcBuffer (keys then values, pairwise).
    bool materialized = false;
    size_t entriesStart = 0;
    size_t entryCount = 0;
    WTF::Vector<bool, 8> usedIndices;
    JSC::MarkedArgumentBuffer usedIdentityKeys;

    auto materialize = [&]() -> bool {
        if (materialized)
            return true;
        materialized = true;
        entriesStart = gcBuffer.size();
        auto iter = JSC::JSMapIterator::create(vm, globalObject->mapIteratorStructure(), actualMap, JSC::IterationKind::Entries);
        if (scope.exception()) [[unlikely]]
            return false;
        JSValue key, value;
        while (iter->nextKeyValue(globalObject, key, value)) {
            gcBuffer.append(key);
            gcBuffer.append(value);
            entryCount++;
        }
        usedIndices.fill(false, entryCount);
        return true;
    };

    auto identityKeyUsed = [&](JSValue key) -> bool {
        for (size_t i = 0; i < usedIdentityKeys.size(); i++) {
            bool same = JSC::sameValue(globalObject, usedIdentityKeys.at(i), key);
            // sameValue can resolve ropes and throw; plain check because the macro can't live
            // inside a lambda — callers RETURN_IF_EXCEPTION right after this returns.
            if (scope.exception()) [[unlikely]]
                return false;
            if (same)
                return true;
        }
        return false;
    };

    auto expectedIter = JSC::JSMapIterator::create(vm, globalObject->mapIteratorStructure(), expectedMap, JSC::IterationKind::Entries);
    RETURN_IF_EXCEPTION(scope, false);
    JSValue expectedKey, expectedValue;
    while (expectedIter->nextKeyValue(globalObject, expectedKey, expectedValue)) {
        bool consumed = false;
        bool identityEntryDiffers = false;
        bool identityPresent = actualMap->has(globalObject, expectedKey);
        RETURN_IF_EXCEPTION(scope, false);
        bool expectedKeyAlreadyUsed = identityKeyUsed(expectedKey);
        // sameValue can resolve rope strings and throw; the lambda cannot
        // hold the check macro, so check at every call site.
        RETURN_IF_EXCEPTION(scope, false);
        if (identityPresent && !expectedKeyAlreadyUsed) {
            // Reserve the identity entry's index so the deep-matching loop
            // below cannot consume it twice.
            size_t identityIndex = SIZE_MAX;
            if (materialized) {
                for (size_t i = 0; i < entryCount; i++) {
                    bool same = JSC::sameValueZero(globalObject, gcBuffer.at(entriesStart + i * 2), expectedKey);
                    // Same rope-resolution hazard as identityKeyUsed: bail
                    // before the next VM-entering call, not after the loop.
                    RETURN_IF_EXCEPTION(scope, false);
                    if (same) {
                        identityIndex = i;
                        break;
                    }
                }
            }
            if (identityIndex == SIZE_MAX || !usedIndices[identityIndex]) {
                JSValue actualValue = actualMap->get(globalObject, expectedKey);
                RETURN_IF_EXCEPTION(scope, false);
                bool equal = compareBranch(globalObject, gcBuffer, cycles, scope, actualValue, expectedValue);
                RETURN_IF_EXCEPTION(scope, false);
                if (equal) {
                    usedIdentityKeys.append(expectedKey);
                    if (identityIndex != SIZE_MAX)
                        usedIndices[identityIndex] = true;
                    consumed = true;
                } else {
                    identityEntryDiffers = true;
                }
            }
        }
        if (consumed)
            continue;
        if (cycles.ended != End::None)
            return false;
        if (!expectedKey.isObject())
            return false;
        if (!materialize())
            return false;
        RETURN_IF_EXCEPTION(scope, false);
        bool matched = false;
        for (size_t i = 0; i < entryCount; i++) {
            if (usedIndices[i])
                continue;
            JSValue candidateKey = gcBuffer.at(entriesStart + i * 2);
            // The lookup above compared the value of this entry with `expectedValue`.
            if (identityEntryDiffers && candidateKey == expectedKey)
                continue;
            bool candidateIsUsedIdentity = identityKeyUsed(candidateKey);
            RETURN_IF_EXCEPTION(scope, false);
            if (candidateIsUsedIdentity)
                continue;
            bool keyEqual = compareBranch(globalObject, gcBuffer, cycles, scope, candidateKey, expectedKey);
            RETURN_IF_EXCEPTION(scope, false);
            if (!keyEqual) {
                if (cycles.ended != End::None)
                    return false;
                continue;
            }
            bool valueEqual = compareBranch(globalObject, gcBuffer, cycles, scope, gcBuffer.at(entriesStart + i * 2 + 1), expectedValue);
            RETURN_IF_EXCEPTION(scope, false);
            if (valueEqual) {
                usedIndices[i] = true;
                matched = true;
                break;
            }
            if (cycles.ended != End::None)
                return false;
        }
        if (!matched)
            return false;
    }
    return true;
}

// node looks every item of `expected` up in `actual` before it compares one: https://github.com/nodejs/node/blob/v26.12.1/lib/internal/util/comparisons.js#L757-L785
static NEVER_INLINE bool lookUpItems(JSC::JSGlobalObject* globalObject, JSC::ThrowScope& scope, JSC::JSSet* actualSet, JSC::JSSet* expectedSet, JSC::MarkedArgumentBuffer& gcBuffer, size_t itemsStart, WTF::Vector<bool, 8>& usedIndices)
{
    const size_t itemCount = usedIndices.size();
    // In a Set of fewer than three, node lets an earlier item of `expected` take an object that both Sets hold: https://github.com/nodejs/node/blob/v26.12.1/lib/internal/util/comparisons.js#L739-L755
    const bool keepsItself = actualSet->size() >= 3;
    // The Sets most often hold the objects that both hold in one order: the search for the next one begins after the last one.
    size_t next = 0;
    auto iter = JSC::JSSetIterator::create(globalObject->vm(), globalObject->setIteratorStructure(), expectedSet, JSC::IterationKind::Keys);
    RETURN_IF_EXCEPTION(scope, false);
    JSValue expectedItem;
    while (iter->next(globalObject, expectedItem)) {
        bool shared = actualSet->has(globalObject, expectedItem);
        RETURN_IF_EXCEPTION(scope, false);
        // Only the value itself is equal to a value that is not an object.
        if (!expectedItem.isObject() || expectedItem.isCallable()) {
            if (!shared)
                return false;
            continue;
        }
        size_t place = itemCount;
        for (size_t tried = 0; shared && tried < itemCount; tried++) {
            const size_t candidate = next + tried < itemCount ? next + tried : next + tried - itemCount;
            if (gcBuffer.at(itemsStart + candidate) == expectedItem) {
                place = candidate;
                next = candidate + 1;
                break;
            }
        }
        if (place < itemCount) {
            if (keepsItself) {
                usedIndices[place] = true;
                continue;
            }
            // It goes on as the place of that item of `actual`: matchWithItself takes the item, if it is free then.
            expectedItem = JSC::jsNumber(static_cast<uint32_t>(place));
        }
        gcBuffer.append(expectedItem);
    }
    return true;
}

// `expectedItem` is a place from lookUpItems, and on return the object there.
static NEVER_INLINE bool matchWithItself(JSC::MarkedArgumentBuffer& gcBuffer, size_t itemsStart, WTF::Vector<bool, 8>& usedIndices, JSValue& expectedItem)
{
    const size_t place = expectedItem.asInt32();
    expectedItem = gcBuffer.at(itemsStart + place);
    if (usedIndices[place])
        return false;
    usedIndices[place] = true;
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

    const size_t itemsStart = gcBuffer.size();
    size_t itemCount = 0;
    {
        auto iter = JSC::JSSetIterator::create(vm, globalObject->setIteratorStructure(), actualSet, JSC::IterationKind::Keys);
        RETURN_IF_EXCEPTION(scope, false);
        JSValue item;
        while (iter->next(globalObject, item)) {
            // Only an object is compared with an object of `expected`: lookUpItems finds every other value.
            if (!item.isObject())
                continue;
            gcBuffer.append(item);
            itemCount++;
        }
    }
    WTF::Vector<bool, 8> usedIndices;
    usedIndices.fill(false, itemCount);

    // Every lookup comes before the first comparison, which can run a getter that changes a Set.
    bool allLookedUp = lookUpItems(globalObject, scope, actualSet, expectedSet, gcBuffer, itemsStart, usedIndices);
    RETURN_IF_EXCEPTION(scope, false);
    if (!allLookedUp)
        return false;
    const size_t askedEnd = gcBuffer.size();
    for (size_t asked = itemsStart + itemCount; asked < askedEnd; asked++) {
        JSValue expectedItem = gcBuffer.at(asked);
        bool matched = expectedItem.isInt32() && matchWithItself(gcBuffer, itemsStart, usedIndices, expectedItem);
        for (size_t i = 0; !matched && i < itemCount; i++) {
            if (usedIndices[i])
                continue;
            bool equal = compareBranch(globalObject, gcBuffer, cycles, scope, gcBuffer.at(itemsStart + i), expectedItem);
            RETURN_IF_EXCEPTION(scope, false);
            if (equal) {
                usedIndices[i] = true;
                matched = true;
                break;
            }
            if (cycles.ended != End::None)
                return false;
        }
        if (!matched)
            return false;
    }
    return true;
}

// node's isEnumerableOrIdentical: https://github.com/nodejs/node/blob/v26.12.1/lib/internal/util/comparisons.js#L231-L235
static NEVER_INLINE bool errorFieldToCompare(JSC::JSGlobalObject* globalObject, JSC::ThrowScope& scope, JSC::JSObject* actualObject, JSC::JSObject* expectedObject, const JSC::Identifier& key, JSValue& actualValue, JSValue& expectedValue)
{
    JSC::PropertySlot expectedSlot(expectedObject, JSC::PropertySlot::InternalMethodType::Get);
    bool expectedHasKey = expectedObject->getNonIndexPropertySlot(globalObject, key, expectedSlot);
    RETURN_IF_EXCEPTION(scope, false);
    if (!expectedHasKey)
        return false;
    // objectSubset compares a key that `expected` owns as an enumerable property.
    if (expectedSlot.slotBase() == expectedObject && !(expectedSlot.attributes() & JSC::PropertyAttribute::DontEnum))
        return false;
    expectedValue = expectedSlot.getValue(globalObject, key);
    RETURN_IF_EXCEPTION(scope, false);
    if (expectedValue.isUndefined())
        return false;
    if (key == globalObject->vm().propertyNames->message && expectedValue.isString() && !JSC::asString(expectedValue)->length())
        return false;
    actualValue = actualObject->get(globalObject, key);
    RETURN_IF_EXCEPTION(scope, false);
    return true;
}

// An own `cause` of `expected`, even an undefined one, must be an own property of `actual` as well.
static NEVER_INLINE bool ownCauseIsOnBoth(JSC::JSGlobalObject* globalObject, JSC::ThrowScope& scope, JSC::JSObject* actualObject, JSC::JSObject* expectedObject)
{
    auto& vm = globalObject->vm();
    bool expectedHasCause = expectedObject->hasOwnProperty(globalObject, vm.propertyNames->cause);
    RETURN_IF_EXCEPTION(scope, false);
    if (!expectedHasCause)
        return true;
    bool actualHasCause = actualObject->hasOwnProperty(globalObject, vm.propertyNames->cause);
    RETURN_IF_EXCEPTION(scope, false);
    return actualHasCause;
}

// node's Error arm for kPartial: https://github.com/nodejs/node/blob/v26.12.1/lib/internal/util/comparisons.js#L391-L404
static bool errorFieldsEqual(JSC::JSGlobalObject* globalObject, JSC::MarkedArgumentBuffer& gcBuffer, CycleState& cycles, JSC::ThrowScope& scope, JSValue actual, JSValue expected)
{
    auto& vm = globalObject->vm();
    JSC::JSObject* actualObject = actual.getObject();
    JSC::JSObject* expectedObject = expected.getObject();

    // node has no memos until a pair reaches handleCycles: until then each of the four fields gets memos of its own.
    const bool memosOfItsOwn = cycles.memos && !cycles.memos->a;
    const JSC::Identifier* const keys[] = { &vm.propertyNames->message, &vm.propertyNames->name, &vm.propertyNames->cause, &vm.propertyNames->errors };
    for (const auto* key : keys) {
        JSValue actualValue;
        JSValue expectedValue;
        bool toCompare = errorFieldToCompare(globalObject, scope, actualObject, expectedObject, *key, actualValue, expectedValue);
        RETURN_IF_EXCEPTION(scope, false);
        if (toCompare) {
            bool equal = compareBranch(globalObject, gcBuffer, cycles, scope, actualValue, expectedValue);
            RETURN_IF_EXCEPTION(scope, false);
            if (!equal)
                return false;
        }
        if (memosOfItsOwn)
            cycles.memos.emplace(gcBuffer);
    }

    return ownCauseIsOnBoth(globalObject, scope, actualObject, expectedObject);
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

static ALWAYS_INLINE bool collectionHasNoOwnProperty(JSValue collection)
{
    JSC::Structure* structure = collection.asCell()->structure();
    return structureHasNoProperty(structure) && !JSC::hasIndexedProperties(structure->indexingType()) && !structure->typeInfo().overridesAnyFormOfGetOwnPropertyNames();
}

// Own enumerable properties of the Map/Set object first, as in node's objEquiv, then its contents: both as subsets.
static bool mapSubsetAndProps(JSC::JSGlobalObject* globalObject, JSC::MarkedArgumentBuffer& gcBuffer, CycleState& cycles, JSC::ThrowScope& scope, JSValue actual, JSValue expected)
{
    if (!collectionHasNoOwnProperty(expected)) [[unlikely]] {
        bool props = objectSubset(globalObject, gcBuffer, cycles, scope, actual, expected);
        RETURN_IF_EXCEPTION(scope, false);
        if (!props)
            return false;
    }
    return mapSubset(globalObject, gcBuffer, cycles, scope, actual, expected);
}

static bool setSubsetAndProps(JSC::JSGlobalObject* globalObject, JSC::MarkedArgumentBuffer& gcBuffer, CycleState& cycles, JSC::ThrowScope& scope, JSValue actual, JSValue expected)
{
    if (!collectionHasNoOwnProperty(expected)) [[unlikely]] {
        bool props = objectSubset(globalObject, gcBuffer, cycles, scope, actual, expected);
        RETURN_IF_EXCEPTION(scope, false);
        if (!props)
            return false;
    }
    return setSubset(globalObject, gcBuffer, cycles, scope, actual, expected);
}

static bool isSpecialValue(JSValue value)
{
    // `typeof x !== "object"`: primitives, null, and callables are decided
    // by full strict deep equality. Every specific type (Error, Date, RegExp,
    // boxed primitives, ...) has already been handled by its own arm above.
    return !value.isObject() || value.isCallable();
}

static bool compareBranch(JSC::JSGlobalObject* globalObject, JSC::MarkedArgumentBuffer& gcBuffer, CycleState& cycles, JSC::ThrowScope& scope, JSValue actual, JSValue expected)
{
    auto& vm = globalObject->vm();
    if (currentStackPointer() < cycles.stackEnd) [[unlikely]] {
        if (endsAtStackEnd(globalObject, cycles, scope))
            return false;
    }

    bool referenceEqual = JSC::sameValueZero(globalObject, actual, expected);
    RETURN_IF_EXCEPTION(scope, false);
    if (referenceEqual) {
        // `actual === expected` except +0 vs -0, which Object.is rejects.
        if (actual.isNumber() && actual.asNumber() == 0)
            return std::signbit(actual.asNumber()) == std::signbit(expected.asNumber());
        // sameValueZero also accepts NaN === NaN, which the JS fast path
        // (===) rejected — but every NaN pair falls through to isSpecial →
        // strict deepEquals, which accepts it, so accepting here matches.
        return true;
    }

    const JSC::JSType actualType = actual.isCell() ? actual.asCell()->type() : JSC::JSType(0);
    const JSC::JSType expectedType = expected.isCell() ? expected.asCell()->type() : JSC::JSType(0);

    // Distinct weak collections and promises are never partially equal.
    if (actualType == JSC::JSWeakSetType || actualType == JSC::JSWeakMapType || actualType == JSC::JSPromiseType
        || expectedType == JSC::JSWeakSetType || expectedType == JSC::JSWeakMapType || expectedType == JSC::JSPromiseType)
        return false;

    if (actualType == JSC::JSMapType && expectedType == JSC::JSMapType) {
        if (uncheckedDowncast<JSC::JSMap>(expected.asCell())->size() > uncheckedDowncast<JSC::JSMap>(actual.asCell())->size())
            return false;
        return withCycleGuard(globalObject, gcBuffer, cycles, scope, actual, expected, Arm::Map);
    }

    const bool actualIsView = actual.isCell() && JSC::isTypedArrayTypeIncludingDataView(actualType);
    const bool expectedIsView = expected.isCell() && JSC::isTypedArrayTypeIncludingDataView(expectedType);
    if (actualIsView || expectedIsView) {
        if (actualIsView != expectedIsView || actualType != expectedType)
            return false;
        bool contents = partialBufferContentsEquiv(globalObject, scope, actual, expected);
        RETURN_IF_EXCEPTION(scope, false);
        if (!contents)
            return false;
        if (actualType == JSC::DataViewType)
            return withCycleGuard(globalObject, gcBuffer, cycles, scope, actual, expected, Arm::Keys);
        // node also matches expected's own enumerable non-index properties
        // on typed arrays; index keys stay with the contents containment.
        return withCycleGuard(globalObject, gcBuffer, cycles, scope, actual, expected, Arm::NonIndexKeys);
    }

    const bool actualIsBuffer = actualType == JSC::ArrayBufferType;
    const bool expectedIsBuffer = expectedType == JSC::ArrayBufferType;
    if (actualIsBuffer || expectedIsBuffer) {
        if (actualIsBuffer != expectedIsBuffer)
            return false;
        JSC::JSString* actualTag = JSC::objectPrototypeToString(globalObject, actual);
        RETURN_IF_EXCEPTION(scope, false);
        JSC::JSString* expectedTag = JSC::objectPrototypeToString(globalObject, expected);
        RETURN_IF_EXCEPTION(scope, false);
        bool tagsEqual = actualTag->equal(globalObject, expectedTag);
        RETURN_IF_EXCEPTION(scope, false);
        if (!tagsEqual)
            return false;
        bool contents = partialBufferContentsEquiv(globalObject, scope, actual, expected);
        RETURN_IF_EXCEPTION(scope, false);
        if (!contents)
            return false;
        return withCycleGuard(globalObject, gcBuffer, cycles, scope, actual, expected, Arm::Keys);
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
        return withCycleGuard(globalObject, gcBuffer, cycles, scope, actual, expected, Arm::Keys);
    }

    const bool actualIsCryptoKey = actual.isCell() && actual.asCell()->inherits<WebCore::JSCryptoKey>();
    const bool expectedIsCryptoKey = expected.isCell() && expected.asCell()->inherits<WebCore::JSCryptoKey>();
    if (actualIsCryptoKey || expectedIsCryptoKey) {
        if (!actualIsCryptoKey || !expectedIsCryptoKey)
            return false;
        auto& actualKey = uncheckedDowncast<WebCore::JSCryptoKey>(actual.asCell())->wrapped();
        auto& expectedKey = uncheckedDowncast<WebCore::JSCryptoKey>(expected.asCell())->wrapped();
        if (!Bun::KeyObject::cryptoKeysEqual(actualKey, expectedKey))
            return false;
        return withCycleGuard(globalObject, gcBuffer, cycles, scope, actual, expected, Arm::Keys);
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
        return withCycleGuard(globalObject, gcBuffer, cycles, scope, actual, expected, Arm::Keys);
    }

    const bool actualIsError = actual.isCell() && actual.asCell()->inherits<JSC::ErrorInstance>();
    const bool expectedIsError = expected.isCell() && expected.asCell()->inherits<JSC::ErrorInstance>();
    if (actualIsError || expectedIsError) {
        if (!actualIsError || !expectedIsError)
            return false;
        cycles.openErrors++;
        bool fieldsEqual = errorFieldsEqual(globalObject, gcBuffer, cycles, scope, actual, expected);
        cycles.openErrors--;
        RETURN_IF_EXCEPTION(scope, false);
        if (!fieldsEqual)
            return false;
        return withCycleGuard(globalObject, gcBuffer, cycles, scope, actual, expected, Arm::Keys);
    }

    if (actualType == JSC::JSSetType && expectedType == JSC::JSSetType) {
        if (uncheckedDowncast<JSC::JSSet>(expected.asCell())->size() > uncheckedDowncast<JSC::JSSet>(actual.asCell())->size())
            return false;
        return withCycleGuard(globalObject, gcBuffer, cycles, scope, actual, expected, Arm::Set);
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
        return withCycleGuard(globalObject, gcBuffer, cycles, scope, actual, expected, Arm::Keys);
    }

    const bool actualIsRegExp = actualType == JSC::RegExpObjectType;
    const bool expectedIsRegExp = expectedType == JSC::RegExpObjectType;
    if (actualIsRegExp || expectedIsRegExp) {
        if (!actualIsRegExp || !expectedIsRegExp)
            return false;
        auto* actualRegExp = uncheckedDowncast<JSC::RegExpObject>(actual.asCell());
        auto* expectedRegExp = uncheckedDowncast<JSC::RegExpObject>(expected.asCell());
        if (actualRegExp->regExp()->pattern() != expectedRegExp->regExp()->pattern()
            || actualRegExp->regExp()->flags() != expectedRegExp->regExp()->flags())
            return false;
        // node also compares lastIndex strictly (comparisons.js isRegExp arm).
        bool lastIndexEqual = JSC::sameValue(globalObject, actualRegExp->getLastIndex(), expectedRegExp->getLastIndex());
        RETURN_IF_EXCEPTION(scope, false);
        if (!lastIndexEqual)
            return false;
        return withCycleGuard(globalObject, gcBuffer, cycles, scope, actual, expected, Arm::Keys);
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
        return withCycleGuard(globalObject, gcBuffer, cycles, scope, actual, expected, Arm::Keys);
    }

    bool actualIsArray = JSC::isArray(globalObject, actual);
    RETURN_IF_EXCEPTION(scope, false);
    bool expectedIsArray = JSC::isArray(globalObject, expected);
    RETURN_IF_EXCEPTION(scope, false);
    if (actualIsArray != expectedIsArray)
        return false;
    if (actualIsArray)
        return withCycleGuard(globalObject, gcBuffer, cycles, scope, actual, expected, Arm::Array);

    // At least one side is a primitive, null, or callable: full strict deep
    // equality decides.
    if (isSpecialValue(actual) || isSpecialValue(expected)) {
        bool equal = JSC__JSValue__strictDeepEquals(JSValue::encode(actual), JSValue::encode(expected), globalObject);
        RETURN_IF_EXCEPTION(scope, false);
        return equal;
    }

    // Objects with different type tags are never partially equal.
    JSC::JSString* actualTag = JSC::objectPrototypeToString(globalObject, actual);
    RETURN_IF_EXCEPTION(scope, false);
    JSC::JSString* expectedTag = JSC::objectPrototypeToString(globalObject, expected);
    RETURN_IF_EXCEPTION(scope, false);
    bool tagsEqual = actualTag->equal(globalObject, expectedTag);
    RETURN_IF_EXCEPTION(scope, false);
    if (!tagsEqual)
        return false;

    return withCycleGuard(globalObject, gcBuffer, cycles, scope, actual, expected, Arm::Keys);
}

// node's detectCycles (L1061-L1070), per call: node keeps handleCycles on for the realm after a throw, bun does not.
static NEVER_INLINE bool compareAgain(JSC::JSGlobalObject* globalObject, JSC::MarkedArgumentBuffer& gcBuffer, CycleState& cycles, JSC::ThrowScope& scope, JSValue actual, JSValue expected)
{
    auto& vm = globalObject->vm();
    if (cycles.ended == End::NoStack) {
        // The memos end a comparison that cannot end. levelsWhereStackEnded keeps them from one that is only deep.
        cycles.ended = End::None;
        cycles.memos.emplace(gcBuffer);
        bool result = compareBranch(globalObject, gcBuffer, cycles, scope, actual, expected);
        RETURN_IF_EXCEPTION(scope, false);
        if (cycles.ended == End::None)
            return result;
        // Only deep: without memos again, with all of the stack.
        cycles.ended = End::None;
        cycles.memos.reset();
        cycles.stackEnd = vm.stackLimit();
        cycles.throwsAtStackEnd = true;
        result = compareBranch(globalObject, gcBuffer, cycles, scope, actual, expected);
        RETURN_IF_EXCEPTION(scope, false);
        if (cycles.ended == End::None)
            return result;
    }
    // A pair is inside its own comparison: node's second run.
    cycles.ended = End::None;
    cycles.stackEnd = vm.stackLimit();
    cycles.throwsAtStackEnd = true;
    cycles.levelsWhereStackEnded = std::numeric_limits<size_t>::max();
    cycles.memos.emplace(gcBuffer);
    return compareBranch(globalObject, gcBuffer, cycles, scope, actual, expected);
}

} // namespace PartialDeepEqual

JSC_DEFINE_HOST_FUNCTION(jsFunctionPartialDeepStrictEqual,
    (JSC::JSGlobalObject * globalObject,
        JSC::CallFrame* callframe))
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    // isCalledDeep takes vm.topCallFrame for the place of this call.
    ASSERT(vm.topCallFrame == callframe);
    JSC::MarkedArgumentBuffer gcBuffer;
    PartialDeepEqual::CycleState cycles { vm };
    bool result = PartialDeepEqual::compareBranch(globalObject, gcBuffer, cycles, scope, callframe->argument(0), callframe->argument(1));
    RETURN_IF_EXCEPTION(scope, {});
    if (cycles.ended != PartialDeepEqual::End::None) [[unlikely]] {
        result = PartialDeepEqual::compareAgain(globalObject, gcBuffer, cycles, scope, callframe->argument(0), callframe->argument(1));
        RETURN_IF_EXCEPTION(scope, {});
    }
    // A value that did not fit in gcBuffer was left out of the comparison: neither answer is right.
    if (gcBuffer.hasOverflowed()) [[unlikely]] {
        JSC::throwOutOfMemoryError(globalObject, scope);
        return {};
    }
    return JSValue::encode(jsBoolean(result));
}

extern "C" bool Bun__deepEqualsNodeStrict(JSC::EncodedJSValue a, JSC::EncodedJSValue b, JSC::JSGlobalObject* globalObject);
extern "C" bool Bun__deepEqualsNodeStrictSkipProto(JSC::EncodedJSValue a, JSC::EncodedJSValue b, JSC::JSGlobalObject* globalObject);

// util.isDeepStrictEqual / assert.deepStrictEqual: node semantics including the [[Prototype]]
// identity check Bun.deepEquals omits. argument(2) truthy = node's kStrictWithoutPrototypes.
// https://github.com/nodejs/node/blob/main/lib/internal/util/comparisons.js
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsDeepStrictEqual,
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
        bool has = object->getPropertySlot(globalObject, vm.propertyNames->toStringTagSymbol, slot);
        scope.assertNoException();
        slot.disallowVMEntry.reset();
        if (has) {
            if (slot.isValue()) {
                JSValue value = slot.getValue(globalObject, vm.propertyNames->toStringTagSymbol);
                if (value.isString()) {
                    String tag = asString(value)->value(globalObject);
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
    return JSValue::encode(jsBoolean(cell->inherits<WebCore::JSCryptoKey>()));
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
