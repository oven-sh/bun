// What the steps that make the table of built-ins have in common. index.ts says which those are.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { BuildError } from "../../../scripts/build/error.ts";
import { engineFile } from "../engine-directory.ts";
import { fail } from "../generator.ts";
import { GeneratorError, type Problems } from "./declarations.ts";
import { parseEngineDeclarations, type EngineDeclarations } from "./engine-declarations.ts";
import { collectEngine, engineDeclarationsName } from "./engine.ts";

const {
  SchemaError,
  SchemaErrors,
}: typeof import("../../../vendor/WebKit/Source/JavaScriptCore/aot/ir/generator/source.ts") = await import(
  engineFile("ir/generator/source.ts")
);

export const ownBunRoot = resolve(import.meta.dirname, "..", "..", "..");

export interface EngineOptions {
  javaScriptCore: string | null;
  prebuiltGenerated: string | null;
  /** What the checkout of JavaScriptCore is compiled without. */
  leftOut?: readonly string[];
}

export const engineFlags = {
  /** Source/JavaScriptCore, or else: */
  javascriptcore: "path?",
  /** What a prebuilt WebKit was compiled with. */
  prebuiltGenerated: "path?",
  /** engine-directory.ts reads it. */
  engineDirectory: "path?",
  leftOut: "list?",
} as const;

export function engineOptionsOf(flags: {
  javascriptcore: string | undefined;
  prebuiltGenerated: string | undefined;
  leftOut: string[];
}): EngineOptions {
  const { javascriptcore: javaScriptCore = null, prebuiltGenerated = null, leftOut } = flags;
  if ((javaScriptCore === null) === (prebuiltGenerated === null)) {
    fail(new BuildError("one of --javascriptcore and --prebuilt-generated says where the engine is"));
  }
  return { javaScriptCore, prebuiltGenerated, leftOut };
}

export async function loadEngine(options: EngineOptions, problems: Problems): Promise<EngineDeclarations> {
  if (options.javaScriptCore !== null) return collectEngine(options.javaScriptCore, problems, options.leftOut);
  if (options.prebuiltGenerated === null) {
    throw new GeneratorError("the table needs a JavaScriptCore checkout or what a prebuilt WebKit was compiled with");
  }
  const file = join(options.prebuiltGenerated, engineDeclarationsName);
  return parseEngineDeclarations(readFileSync(file, "utf8"), file);
}

export function exitWithError(error: unknown): never {
  if (error instanceof BuildError) fail(error);
  if (error instanceof GeneratorError || error instanceof SchemaError || error instanceof SchemaErrors) {
    fail(new BuildError(error.message));
  }
  throw error;
}
