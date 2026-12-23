// The file is the engine's: Source/JavaScriptCore/aot/builtins/generator/build-syntax.ts. This one hands on what it exports.
import { engineFile } from "../engine-directory.ts";

export type * from "../../../vendor/jsc/Source/JavaScriptCore/aot/builtins/generator/build-syntax.ts";

const engineModule: typeof import("../../../vendor/jsc/Source/JavaScriptCore/aot/builtins/generator/build-syntax.ts") =
  await import(engineFile("builtins/generator/build-syntax.ts"));

export const { buildSyntax } = engineModule;
