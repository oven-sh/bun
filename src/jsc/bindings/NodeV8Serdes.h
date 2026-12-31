#pragma once

#include "root.h"

#include <JavaScriptCore/LazyClassStructure.h>

namespace Zig {
class GlobalObject;
}

namespace Bun {

void setupV8SerializerClassStructure(JSC::LazyClassStructure::Initializer&);
void setupV8DeserializerClassStructure(JSC::LazyClassStructure::Initializer&);
JSC::JSValue createV8SerdesBinding(Zig::GlobalObject*);

// `serialization: "advanced"` of node:child_process. What is serialized has its length in front.
JSC::JSValue serializeForChannel(Zig::GlobalObject*, JSC::JSValue message, bool isPeerBun, bool* holdsSecret);
// Zeroes `bytes`, a Uint8Array, if there can be a key in it.
JSC::JSValue deserializeFromChannel(Zig::GlobalObject*, JSC::JSValue bytes);

} // namespace Bun
