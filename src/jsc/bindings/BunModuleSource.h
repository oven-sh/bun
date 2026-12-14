#pragma once

#include "root.h"

namespace JSC {
class AbstractModuleRecord;
class Identifier;
class JSModuleLoader;
}

namespace Bun {

// GlobalObjectMethodTable::moduleLoaderModuleSource, for `import source` and `import.source()`: only the module of a WebAssembly file has a module source.
JSC::JSObject* moduleLoaderModuleSource(JSC::JSGlobalObject*, JSC::JSModuleLoader*, const JSC::Identifier& moduleKey, JSC::AbstractModuleRecord*);

} // namespace Bun
