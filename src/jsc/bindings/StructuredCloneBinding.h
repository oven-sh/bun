#pragma once

#include "root.h"

namespace Bun {

JSC_DECLARE_HOST_FUNCTION(jsFunctionMarkTransferMode);
JSC_DECLARE_HOST_FUNCTION(jsFunctionSetSidesOfTransferredTransformStream);

}

// Each throws, and the result is empty then. `structuredClone(value)`, but what can only be shared or transferred fails.
extern "C" JSC::EncodedJSValue Bun__StructuredClone__copy(JSC::JSGlobalObject*, JSC::EncodedJSValue);
// A Buffer.
extern "C" JSC::EncodedJSValue Bun__StructuredClone__serializeForAnotherProcess(JSC::JSGlobalObject*, JSC::EncodedJSValue);
extern "C" JSC::EncodedJSValue Bun__StructuredClone__deserializeFromAnotherProcess(JSC::JSGlobalObject*, const uint8_t* bytes, size_t length);
