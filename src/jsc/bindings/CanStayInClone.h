#pragma once

#include "root.h"
#include <JavaScriptCore/JSCInlines.h>

namespace Bun {

// Neither a rope nor a part of another string.
inline bool ownsItsCharacters(const JSC::JSString* string)
{
    const WTF::StringImpl* impl = string->tryGetValueImpl();
    return impl && !impl->isSubString();
}

// Whether a structured clone of what holds `value` has the same. can_stay() in structured_clone/copier.rs is this too.
inline bool canStayInClone(JSC::JSValue value)
{
    if (value.isString())
        return ownsItsCharacters(asString(value));
    if (value.isCell())
        return value.isHeapBigInt();
    constexpr uint64_t highBitsOfNegativeNaN = 0xFFFA;
    return static_cast<uint64_t>(JSC::JSValue::encode(value)) >> 48 != highBitsOfNegativeNaN;
}

} // namespace Bun
