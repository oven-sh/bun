// Makes the table of built-ins, which takes seconds. So a build reads the sources, which change all day, in steps of
// their own (collect-declarations.ts, collect-syntax-uses.ts, check-native-calls.ts), and this runs when they found
// something else. It must not import them then: what they load reads the sources. By itself it does all of it.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BuildError } from "../../../scripts/build/error.ts";
import { serializeBuiltinUses } from "../../../scripts/build/trim/builtin-uses.ts";
import { loadFeatures } from "../../../scripts/build/trim/features.ts";
import type { FeatureModel } from "../../../scripts/build/trim/types.ts";
import type { Schema } from "../../../vendor/WebKit/Source/JavaScriptCore/aot/ir/generator/load.ts";
import type { EngineFunctions } from "../builtins-manifest-model.ts";
import { engineDirectory, engineFile } from "../engine-directory.ts";
import { fail, readOptions, writeOutputs } from "../generator.ts";
import { tableEntryRecord } from "../removable-entry-points.ts";
import { buildModel } from "./build-model.ts";
import type { SyntaxUses } from "./build-syntax.ts";
import { describeUndescribedResults, summarizeUndescribedResults } from "./check-dependencies.ts";
import type { HostDeclarations, HostOptions } from "./collect-declarations.ts";
import { GeneratorError, Problems } from "./declarations.ts";
import type { TableDump } from "./dump.ts";
import { emitHostBindings } from "./emit-cpp-bindings.ts";
import { dumpOf } from "./emit-dump.ts";
import { emitRustIds } from "./emit-rust-ids.ts";
import { emitRustParsers } from "./emit-rust-parsers.ts";
import { emitRustSyntax } from "./emit-rust-syntax.ts";
import { emitRustTable } from "./emit-rust-table.ts";
import { builtinUsesOf } from "./emit-uses.ts";
import { serializeEngineDeclarations, type EngineDeclarations } from "./engine-declarations.ts";
import { arraysHeader, emitEngineCode, engineDeclarationsName, engineFeaturesOf, type EngineCode } from "./engine.ts";
import { deserialize } from "./handover.ts";
import { overloadFlags, type TableModel } from "./model.ts";
import { engineFlags, engineOptionsOf, exitWithError, loadEngine, ownBunRoot, type EngineOptions } from "./options.ts";
import { compareBytes } from "./paths.ts";
import { targetPlatforms, type TargetPlatform } from "./vocabulary.ts";

const { loadSchema }: typeof import("../../../vendor/WebKit/Source/JavaScriptCore/aot/ir/generator/load.ts") =
  await import(engineFile("ir/generator/load.ts"));

export interface GenerateOptions extends EngineOptions, HostOptions {
  target: TargetPlatform;
}

interface Found extends HostDeclarations {
  syntaxUses: SyntaxUses;
}

export interface GeneratedFiles {
  /** What the engine is compiled with. Only the engine's declarations decide what is in it, so a prebuilt WebKit has the same. */
  engine: Map<string, string>;
  /** The table, as WebKit's own build compiles it into its programs. */
  table: Map<string, string>;
  codegen: Map<string, string>;
  dump: TableDump;
  undescribedResultsSummary: string;
}

interface EmittedCode extends EngineCode {
  codegen: Map<string, string>;
}

interface EmitterInput {
  model: TableModel;
  schema: Schema;
  features: FeatureModel;
  nativeCallListStamp: string;
}

// Bun compiles the table beside its own sources, where a header of the engine is a header of a framework.
function spellIncludesForHost(text: string): string {
  return text
    .replace('#include "config.h"', '#include "root.h"')
    .replace(/^#include "(\w+\.h)"$/gm, (include, header) =>
      header === arraysHeader || header === "root.h" ? include : `#include <JavaScriptCore/${header}>`,
    );
}

function emitCode({ model, schema, features, nativeCallListStamp }: EmitterInput): EmittedCode {
  const { engine, table } = emitEngineCode(model, schema, features.features);
  return {
    engine,
    table,
    codegen: new Map([
      ...Array.from(table, ([name, text]): [string, string] => [name, spellIncludesForHost(text)]),
      [
        "BunAOTHostBindings.cpp",
        emitHostBindings(model, (...record) => tableEntryRecord(features, ...record), nativeCallListStamp),
      ],
      ["aot_builtin_ids.rs", emitRustIds(model, schema)],
      ["aot_builtin_syntax.rs", emitRustSyntax(model)],
      ["aot_builtin_table.rs", emitRustTable(model) + emitRustParsers(model)],
    ]),
  };
}

function engineFunctionsOf(model: TableModel): EngineFunctions {
  const fileNames = new Set(model.engineFiles.map(({ name }) => name));
  return {
    files: [...model.engineFiles],
    functions: model.functions
      .map(({ id, file, name, exportName }) => ({ id, file: `${file}.ts`, name, exportName }))
      .filter(({ file }) => fileNames.has(file)),
  };
}

// The engine numbers its features. src/trim/features/engine.def says what Bun's link has to know about each.
function checkEngineFeatures(engine: EngineDeclarations, features: FeatureModel): void {
  const declared = engineFeaturesOf(engine.declarations);
  const described = features.features
    .filter(feature => feature.isEngine)
    .sort((left, right) => left.index - right.index);
  const problems = new Problems();
  for (let index = 0; index < Math.max(declared.length, described.length); index++) {
    const [ofEngine, ofBun] = [declared[index]?.name ?? "nothing", described[index]?.name ?? "nothing"];
    if (ofEngine === ofBun && described[index].index === index) continue;
    problems.add(
      null,
      `feature ${index} of the engine is ${ofEngine} in WebKit's aot/builtins/features.builtins.ts and ${ofBun} in src/trim/features/engine.def`,
    );
  }
  problems.throwIfAny();
}

async function readSources(options: GenerateOptions, engine: EngineDeclarations, problems: Problems): Promise<Found> {
  const { checkNativeCallsIn } = await import("./check-native-calls.ts");
  const { collectDeclarations } = await import("./collect-declarations.ts");
  const { collectSyntaxUses } = await import("./collect-syntax-uses.ts");
  await checkNativeCallsIn(options.bunRoot, problems);
  const host = await collectDeclarations(options, engine, problems);
  return { ...host, syntaxUses: collectSyntaxUses(options.bunRoot, engine.engineFiles) };
}

// `compile.trim.remove` removes what the program calls, and then the function object throws. Compiled code enters a direct entry
// without a look at what was removed. A method without a guard of its own goes with its class, of which no instance is made.
function describeCallsRemovableByName(model: TableModel, features: FeatureModel): void {
  const named = new Set(features.trimFeatures.flatMap(name => name.features));
  for (const overload of model.overloads) {
    const { builtin, code, effects, flags } = overload;
    if (builtin.origin !== "Host" || code.implementation.how !== "HostCall") continue;
    if (!builtin.attachments.featureUses.some(use => use.isGuard && named.has(use.feature))) continue;
    overload.code = { ...code, directEntry: null };
    if (effects.capability === "none") overload.effects = { ...effects, capability: "heap" };
    overload.flags = overloadFlags.filter(
      flag => flag === "Throws" || (flag !== "OnlyPropagatesErrors" && flags.includes(flag)),
    );
  }
}

export async function generate(options: GenerateOptions, handedOver?: Found): Promise<GeneratedFiles> {
  const problems = new Problems();
  const engine = await loadEngine(options, problems);
  const found = handedOver ?? (await readSources(options, engine, problems));
  problems.throwIfAny();

  const schema = loadSchema(join(engineDirectory, "ir", "AOTSchema.def"));
  const features = loadFeatures(options.bunRoot);
  checkEngineFeatures(engine, features);
  const model = buildModel({
    declarations: [...engine.declarations, ...found.declarations],
    schema,
    features: features.features,
    engineFiles: engine.engineFiles,
    syntaxUses: found.syntaxUses,
  });
  // The compiler rehearses modules in a realm of the engine alone, on a thread that has no global object of Bun.
  for (const builtinClass of model.classes) {
    if (builtinClass.origin !== "Host" || builtinClass.prototypeCppExpression === null) continue;
    builtinClass.prototypeCppExpression = `globalObject ? ${builtinClass.prototypeCppExpression} : nullptr`;
  }
  describeCallsRemovableByName(model, features);

  const {
    engine: engineCode,
    table,
    codegen,
  } = emitCode({
    model,
    schema,
    features,
    nativeCallListStamp: found.nativeCallListStamp,
  });
  const dump = dumpOf(model);
  engineCode.set(engineDeclarationsName, serializeEngineDeclarations(engine));
  codegen.set("builtin-uses.json", serializeBuiltinUses(builtinUsesOf(model, options.target)));
  codegen.set("aot_builtin_table.json", `${JSON.stringify(dump)}\n`);
  codegen.set("aot_engine_functions.json", `${JSON.stringify(engineFunctionsOf(model))}\n`);
  codegen.set("aot_builtin_undescribed_results.txt", describeUndescribedResults(model));
  return { engine: engineCode, table, codegen, dump, undescribedResultsSummary: summarizeUndescribedResults(model) };
}

const normalizedTextOf = (text: string): string => text.replaceAll("\r\n", "\n").trim();

const longestLineShown = 160;
const shownLineOf = (line: string | undefined): string =>
  line === undefined
    ? "nothing"
    : `\`${line.length > longestLineShown ? `${line.slice(0, longestLineShown)} ..` : line}\``;

function describeFirstDifference(found: string, written: string): string {
  const foundLines = found.split("\n");
  const writtenLines = written.split("\n");
  const different = writtenLines.findIndex((line, index) => line !== foundLines[index]);
  const index = different === -1 ? writtenLines.length : different;
  return `line ${index + 1} is ${shownLineOf(foundLines[index])}, and this tree writes ${shownLineOf(writtenLines[index])}`;
}

const remedyForPrebuilt =
  "this WebKit was compiled with another list of the built-ins that its own code names than the one this tree declares: " +
  "a change to an entry that the engine declares or that aot/builtins/host-roles.builtins.ts lists needs a build of WebKit. " +
  "Build with --webkit=local, or pin a release of WebKit that was built from this tree's declarations";

function checkFilesAreCurrent(directory: string, files: ReadonlyMap<string, string>, remedy: string): void {
  const problems = new Problems();
  for (const [name, text] of files) {
    const file = join(directory, name);
    if (!existsSync(file)) {
      problems.add(null, `${file} is missing`);
      continue;
    }
    const found = normalizedTextOf(readFileSync(file, "utf8"));
    const written = normalizedTextOf(text);
    if (found !== written) problems.add(null, `${file}: ${describeFirstDifference(found, written)}`);
  }
  if (problems.isEmpty) return;
  problems.add(null, remedy);
  problems.throwIfAny();
}

async function main(): Promise<void> {
  const flags = readOptions({
    ...engineFlags,
    codegenPath: "path",
    target: "text",
    /** `<crate>=<a.bind.ts>` */
    sources: "list",
    /** `<b.bind.ts>` */
    typesOnly: "list?",
    /** Where the files go that the engine is compiled with, when this build compiles the engine. */
    engineOut: "path?",
    /** What collect-declarations.ts and collect-syntax-uses.ts wrote. */
    declarations: "path?",
    syntaxUses: "path?",
    /** Write nothing. */
    check: "flag",
  });
  const target = targetPlatforms.find(platform => platform === flags.target);
  if (target === undefined) fail(new BuildError(`--target is one of ${targetPlatforms.join(", ")}`));
  if ((flags.declarations === undefined) !== (flags.syntaxUses === undefined)) {
    fail(new BuildError("--declarations and --syntax-uses go together"));
  }
  if (flags.engineOut !== undefined && flags.javascriptcore === undefined) {
    fail(new BuildError("--engine-out is for the engine of --javascriptcore"));
  }
  const options: GenerateOptions = {
    ...engineOptionsOf(flags),
    bunRoot: ownBunRoot,
    target,
    bindgenSources: flags.sources.sort(compareBytes),
    typesOnly: flags.typesOnly,
  };

  const read = (file: string) => deserialize(readFileSync(file, "utf8"));
  const handedOver =
    flags.declarations !== undefined && flags.syntaxUses !== undefined
      ? { ...(read(flags.declarations) as HostDeclarations), syntaxUses: read(flags.syntaxUses) as SyntaxUses }
      : undefined;
  const { engine, codegen, undescribedResultsSummary } = await generate(options, handedOver).catch(async error => {
    // What was handed over does not have the lines that a message names.
    if (handedOver === undefined || !(error instanceof GeneratorError)) throw error;
    await generate(options);
    throw new GeneratorError(
      `${error.message}\nThe sources do not have this problem, so the lines above are not theirs.`,
    );
  });

  if (options.prebuiltGenerated !== null) checkFilesAreCurrent(options.prebuiltGenerated, engine, remedyForPrebuilt);
  if (flags.check || process.env.VERBOSE) console.error(`builtins table: ${undescribedResultsSummary}`);
  if (flags.check) return;
  const inside = (directory: string, files: Map<string, string>) =>
    Array.from(files, ([name, text]): [string, string] => [join(directory, name), text]);
  writeOutputs(
    new Map([
      ...(flags.engineOut === undefined ? [] : inside(flags.engineOut, engine)),
      ...inside(flags.codegenPath, codegen),
    ]),
  );
}

if (import.meta.main) main().catch(exitWithError);
