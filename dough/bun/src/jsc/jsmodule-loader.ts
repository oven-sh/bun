"use on demand";
import type { JSObject } from "../../../bun/rust/script.ts";
import { JsError, ThrownJsError } from "../bun-core/global.ts";
import type { CoreString } from "../bun-core/string/index.ts";
import {
  JSC__JSModuleLoader__loadAndEvaluateModule,
  JSC__JSModuleLoader__resolveAndLoadAndEvaluateModule,
  JSModuleLoader__import,
} from "../model/runtime/test-runner.ts";

/** `JSC.loadAndEvaluateModule`, which takes a key: what is resolved already. */
export function jsModuleLoaderLoadAndEvaluateModule(key: CoreString): JSObject | null {
  return JSC__JSModuleLoader__loadAndEvaluateModule(key);
}

/**
 * `JSModuleLoader::resolve` with no importer, then `load_and_evaluate_module`
 * of the key. `null`, with the exception pending, if it does not resolve either.
 */
export function jsModuleLoaderResolveAndLoadAndEvaluateModule(moduleName: CoreString): JSObject | null {
  return JSC__JSModuleLoader__resolveAndLoadAndEvaluateModule(moduleName);
}

export function jsModuleLoaderImport(moduleName: CoreString): JSObject {
  const jsModuleLoaderImport2 = JSModuleLoader__import(moduleName);
  if (jsModuleLoaderImport2 === null) throw new ThrownJsError(JsError.Thrown);
  return jsModuleLoaderImport2;
}
