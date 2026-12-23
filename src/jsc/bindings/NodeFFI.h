#pragma once

#include "root.h"
#include <JavaScriptCore/LazyClassStructure.h>

namespace Zig {
class GlobalObject;
}

namespace Bun {

// internalBinding("ffi")
JSC::JSValue createNodeFFIBinding(Zig::GlobalObject*);
void setupJSDynamicLibraryClassStructure(JSC::LazyClassStructure::Initializer&);
JSC::Structure* createNodeFFIFunctionStructure(JSC::VM&, JSC::JSGlobalObject*);

} // namespace Bun
