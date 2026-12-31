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

// src/aot/prelude/import-phases.ts
JSC_DECLARE_HOST_FUNCTION(jsFunctionLoadModuleSource);
JSC_DECLARE_HOST_FUNCTION(jsFunctionThrowWithoutModuleSource);
JSC_DECLARE_HOST_FUNCTION(jsFunctionImportSourceByName);
JSC_DECLARE_HOST_FUNCTION(jsFunctionImportDeferredByName);

} // namespace Bun
