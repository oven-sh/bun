#pragma once

#include "root.h"
#include <JavaScriptCore/JSArray.h>

namespace Bun {

// JSObject::tryGetIndexQuickly(), without a call for the storage that most arrays have.
ALWAYS_INLINE JSC::JSValue tryGetElementQuickly(JSC::JSObject* object, uint64_t index)
{
    auto type = object->indexingType();
    if ((JSC::hasContiguous(type) || JSC::hasInt32(type)) && index < object->butterfly()->publicLength()) [[likely]]
        return object->butterfly()->contiguous().at(object, index).get();
    return object->tryGetIndexQuickly(index);
}

// Below this index, both arrays have the same values and the same holes. The rest may be the same too. Runs no JavaScript.
inline size_t identicalPrefixLength(JSC::JSObject* a, JSC::JSObject* b)
{
    auto holdsValues = [](JSC::JSObject* array) { return JSC::hasContiguous(array->indexingType()) || JSC::hasInt32(array->indexingType()); };
    bool areStoredAlike = (holdsValues(a) && holdsValues(b)) || (JSC::hasDouble(a->indexingType()) && JSC::hasDouble(b->indexingType()));
    if (!areStoredAlike || !JSC::isJSArray(a) || !JSC::isJSArray(b))
        return 0;
    // A hole reads as what the prototype has at its index.
    if (a->getPrototypeDirect() != b->getPrototypeDirect())
        return 0;

    static_assert(sizeof(double) == sizeof(JSC::JSValue));
    auto* left = a->butterfly()->indexingPayload<double>();
    auto* right = b->butterfly()->indexingPayload<double>();
    size_t end = std::min(a->butterfly()->publicLength(), b->butterfly()->publicLength());
    size_t length = 0;
    while (length < end && !memcmp(left + length, right + length, sizeof(double)))
        length++;
    return length;
}

} // namespace Bun
