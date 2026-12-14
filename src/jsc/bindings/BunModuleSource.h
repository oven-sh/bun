#pragma once

#include "root.h"

namespace JSC {
class AbstractModuleRecord;
class JSModuleLoader;
}

namespace Bun {

// GlobalObjectMethodTable::moduleLoaderModuleSource: the module source object of `record`, for
// `import source x from` and `import.source()`. Only the module of a WebAssembly file has one.
JSC::JSObject* moduleLoaderModuleSource(JSC::JSGlobalObject*, JSC::JSModuleLoader*, JSC::AbstractModuleRecord*);

} // namespace Bun
