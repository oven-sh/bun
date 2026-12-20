// The file is the engine's: Source/JavaScriptCore/aot/builtins/generator/emit-cpp-features.ts. This one hands on what it exports.
import { engineFile } from "../engine-directory.ts";

export type * from "../../../vendor/WebKit/Source/JavaScriptCore/aot/builtins/generator/emit-cpp-features.ts";

const engineModule: typeof import("../../../vendor/WebKit/Source/JavaScriptCore/aot/builtins/generator/emit-cpp-features.ts") =
  await import(engineFile("builtins/generator/emit-cpp-features.ts"));

export const { symbolsOf, unguardedFunctionsOf } = engineModule;
