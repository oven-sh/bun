#pragma once

#include "root.h"

namespace Bun {

// ErrorInstance::sanitizedNameString() and sanitizedMessageString(), which do not see the accessors of DOMException.prototype.
WTF::String sanitizedErrorName(JSC::JSGlobalObject*, JSC::ErrorInstance*);
WTF::String sanitizedErrorMessage(JSC::JSGlobalObject*, JSC::ErrorInstance*);

// What the engine does for the errors in its own subspace.
void reconcileStacksOfDOMExceptionsAtGCEnd(JSC::VM&, JSC::CollectionScope);

}
