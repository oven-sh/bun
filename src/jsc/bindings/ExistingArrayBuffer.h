#pragma once

#include "root.h"

#include <JavaScriptCore/JSArrayBuffer.h>
#include <JavaScriptCore/JSArrayBufferViewInlines.h>

// Returns the ArrayBuffer that `value` already has, or null. Never materializes one.
ALWAYS_INLINE JSC::ArrayBuffer* existingArrayBuffer(JSC::JSValue value)
{
    if (auto* view = dynamicDowncast<JSC::JSArrayBufferView>(value))
        return view->hasArrayBuffer() ? view->possiblySharedBuffer() : nullptr;
    if (auto* jb = dynamicDowncast<JSC::JSArrayBuffer>(value))
        return jb->impl();
    return nullptr;
}
