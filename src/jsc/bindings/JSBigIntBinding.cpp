#include "root.h"
#include "helpers.h"

#include <JavaScriptCore/JSBigInt.h>
#include <wtf/UnalignedAccess.h>

using namespace JSC;
using namespace Bun;

extern "C" int8_t JSC__JSBigInt__orderDouble(JSBigInt* bigInt, double num)
{
    ASSERT(!std::isnan(num));
    JSBigInt::ComparisonResult result = JSBigInt::compareToDouble(bigInt, num);

    switch (result) {
    case JSBigInt::ComparisonResult::Equal:
        return 0;
    case JSBigInt::ComparisonResult::GreaterThan:
        return 1;
    case JSBigInt::ComparisonResult::LessThan:
        return -1;
    case JSBigInt::ComparisonResult::Undefined:
        UNREACHABLE();
    }
}

extern "C" int8_t JSC__JSBigInt__orderUint64(JSBigInt* bigInt, uint64_t num)
{
    JSBigInt::ComparisonResult result = JSBigInt::compare(bigInt, num);

    switch (result) {
    case JSBigInt::ComparisonResult::Equal:
        return 0;
    case JSBigInt::ComparisonResult::GreaterThan:
        return 1;
    case JSBigInt::ComparisonResult::LessThan:
        return -1;
    case JSBigInt::ComparisonResult::Undefined:
        UNREACHABLE();
    }
}

extern "C" int8_t JSC__JSBigInt__orderInt64(JSBigInt* bigInt, int64_t num)
{
    JSBigInt::ComparisonResult result = JSBigInt::compare(bigInt, num);

    switch (result) {
    case JSBigInt::ComparisonResult::Equal:
        return 0;
    case JSBigInt::ComparisonResult::GreaterThan:
        return 1;
    case JSBigInt::ComparisonResult::LessThan:
        return -1;
    case JSBigInt::ComparisonResult::Undefined:
        UNREACHABLE();
    }
}

extern "C" int64_t JSC__JSBigInt__toInt64(JSBigInt* bigInt)
{
    return JSBigInt::toBigInt64(bigInt);
}

extern "C" BunString JSC__JSBigInt__toString(JSBigInt* bigInt, JSGlobalObject* globalObject)
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    String result = bigInt->toString(globalObject, 10);
    RETURN_IF_EXCEPTION(scope, {});

    return toStringRef(result).leak();
}

static_assert(sizeof(JSBigInt::Digit) == sizeof(uint64_t));

extern "C" bool JSC__JSBigInt__sign(JSBigInt* value) { return value->sign(); }
extern "C" uint32_t JSC__JSBigInt__length(JSBigInt* value) { return value->length(); }

extern "C" uint64_t JSC__JSBigInt__digit(JSBigInt* value, uint32_t index)
{
    RELEASE_ASSERT(index < value->length());
    return value->digit(index);
}

extern "C" EncodedJSValue JSC__JSBigInt__tryCreateFromDigits(JSGlobalObject* globalObject, bool sign, const FfiSlice<uint8_t>& digits)
{
    auto digit = [&](size_t index) { return WTF::unalignedLoad<JSBigInt::Digit>(digits.ptr + index * sizeof(JSBigInt::Digit)); };
    size_t length = digits.len / sizeof(JSBigInt::Digit);
    JSBigInt::Digit last = 0;
    while (length && !(last = digit(length - 1)))
        --length;
    if (!length)
        return JSValue::encode(JSBigInt::tryCreateZero(globalObject->vm()));
    JSBigInt* result = JSBigInt::tryCreateWithLength(globalObject->vm(), clampTo<unsigned>(length));
    if (!result) [[unlikely]]
        return {};
    for (size_t i = 0; i < length - 1; ++i)
        result->setDigit(i, digit(i));
    result->setDigit(length - 1, last);
    result->setSign(sign);
    return JSValue::encode(result);
}
