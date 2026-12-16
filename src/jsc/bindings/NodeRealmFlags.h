#pragma once

#include "root.h"

extern "C" bool Bun__Node__ExperimentalShadowRealm;

namespace Zig {
class GlobalObject;
}

namespace Bun {

void applyDisableProtoFlag(JSC::JSGlobalObject*);

// --experimental-shadow-realm: neither the globals nor the built-in modules that can do I/O.
void applyNodeShadowRealmRestrictions(Zig::GlobalObject*);
void throwIfNotAllowedInShadowRealm(Zig::GlobalObject*, const WTF::String& specifier, JSC::JSValue referrer);

} // namespace Bun
