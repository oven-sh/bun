#pragma once

#include "root.h"
#include "InternalModuleRegistry.h"
#include "ModuleLoader.h"
#include <JavaScriptCore/AbstractModuleRecord.h>
#include <JavaScriptCore/ScriptFetchParameters.h>

// The native half of module.registerHooks() and module.register(). The other half is internal/modules/hooks.ts.
// The loader calls these only while GlobalObject::moduleHooks() is set.
namespace Bun {

// Each answers an empty value without an exception if the hooks leave the request to the loader.
JSValue resolveImportWithHooks(Zig::GlobalObject*, JSC::JSModuleLoader*, JSValue specifier, JSValue referrer);
// The key of the module, or the promise that import() returns.
JSValue resolveImportCallWithHooks(Zig::GlobalObject*, JSString* specifier, const WTF::String& referrer, JSC::ScriptFetchParameters*, JSC::ModulePhase);
JSValue resolveImportMetaWithHooks(Zig::GlobalObject*, const WTF::String& specifier, const WTF::String& parentURL);
JSValue resolveRequireWithHooks(Zig::GlobalObject*, JSC::CallFrame*);
// What getLoadResultCode() reads or, for an import that may wait, a promise for it.
JSValue loadImportWithHooks(Zig::GlobalObject*, JSString* key, JSC::ScriptFetchParameters*, bool mayWait);
JSValue loadRequireWithHooks(Zig::GlobalObject*, JSValue key, bool isExtension);
JSValue callSpecialRequireHook(Zig::GlobalObject*, JSValue require, JSValue filename);

// `result` keeps the text alive.
CodeString getLoadResultCode(Zig::GlobalObject*, JSValue result);

// Once node:worker_threads is loaded. Answers the function to call after the preloads of the thread.
JSValue setUpModuleHooksThread(Zig::GlobalObject*);

// { evaluateModule, evaluateScript }
JSValue createEvaluateSourceBinding(Zig::GlobalObject*);

// These load the module by DeclaredModuleLoad::requireNamedAtRunTime() and requireForCommandLine().
JSValue callInternalModuleExport(JSC::JSGlobalObject*, InternalModuleRegistry::Field, ASCIILiteral name, const JSC::ArgList&);
JSValue callCommandLineModuleExport(JSC::JSGlobalObject*, InternalModuleRegistry::Field, ASCIILiteral name, const JSC::ArgList&);

// What `import source` binds for a module that wrapWasmModule() made. Null for any other module.
JSObject* wrappedWasmModuleSource(Zig::GlobalObject*, const WTF::String& key, JSC::AbstractModuleRecord*);
// In the shape of what loadImportWithHooks() answers.
JSValue wrapWasmModule(Zig::GlobalObject*, JSString* key, JSValue source = JSC::jsUndefined());
void initializeWasmWrapperImportMeta(Zig::GlobalObject*, JSValue key, JSObject* importMeta, JSC::JSModuleRecord*);

JSC_DECLARE_HOST_FUNCTION(jsFunctionSetModuleHooks);
JSC_DECLARE_HOST_FUNCTION(jsFunctionAbandonImport);
JSC_DECLARE_HOST_FUNCTION(jsFunctionResolveImportWithoutHooks);
JSC_DECLARE_HOST_FUNCTION(jsFunctionResolveRequireWithoutHooks);
JSC_DECLARE_HOST_FUNCTION(jsFunctionImportModuleByKey);
JSC_DECLARE_HOST_FUNCTION(jsFunctionFetchModuleAfterLoadHooks);
JSC_DECLARE_HOST_FUNCTION(jsFunctionDefaultLoaderForPath);
JSC_DECLARE_HOST_FUNCTION(jsFunctionHasImportSuffix);
JSC_DECLARE_HOST_FUNCTION(jsFunctionGetPluginClaim);
JSC_DECLARE_HOST_FUNCTION(jsFunctionResolveImportWithOnResolve);
JSC_DECLARE_HOST_FUNCTION(jsFunctionResolverConditions);

} // namespace Bun
