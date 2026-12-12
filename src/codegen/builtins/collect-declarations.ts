// What Bun declares for the table of built-ins: by hand in host/, and by its schemas, its C++ and src/js.
import { basename, join } from "node:path";
import { globSources } from "../../../scripts/glob-sources.ts";
import { builtinFunctionIds } from "../builtin-function-ids.ts";
import { nativeCalls } from "../builtins-manifest-model.ts";
import { nativeCallListStamp } from "../generate-js2native.ts";
import { readOptions, writeOutputs } from "../generator.ts";
import { collectBindgen } from "./collect-bindgen.ts";
import { collectHostFunctions, collectPreludeFunctions } from "./collect-host-functions.ts";
import { collectModules, ownPropertiesFile } from "./collect-modules.ts";
import { collectNativeBindings, collectUsesOfBindingsForTests } from "./collect-native-bindings.ts";
import { collectBufferAccessors, collectNativeLoads } from "./collect-registrations.ts";
import { collectRuntimeFunctions } from "./collect-runtime-functions.ts";
import { collectStaticTables } from "./collect-static-tables.ts";
import { collectWebCoreTables } from "./collect-webcore-tables.ts";
import { leftOutOf, Problems, symbolsNaming, type SourcedDeclaration } from "./declarations.ts";
import type { EngineDeclarations } from "./engine-declarations.ts";
import { serialize, withLinesCounted } from "./handover.ts";
import { hostDeclarationFiles, loadDeclarationFiles } from "./load-declaration-files.ts";
import { engineFlags, engineOptionsOf, exitWithError, loadEngine, ownBunRoot } from "./options.ts";
import { collectOwnProperties } from "./own-properties.ts";
import { compareBytes } from "./paths.ts";
import type { BuiltinPath, FeatureUseSpec } from "./vocabulary.ts";

export interface HostOptions {
  bunRoot: string;
  bindgenSources: readonly string[];
  typesOnly: readonly string[];
}

export interface HostDeclarations {
  /** What follows the engine's. */
  declarations: SourcedDeclaration[];
  nativeCallListStamp: string;
}

const singleRoot = (root: string): { Engine: string; Host: string } => ({ Engine: root, Host: root });

function findPlacements(staticTableMembers: readonly SourcedDeclaration[]): Map<string, BuiltinPath> {
  const placements = new Map<string, BuiltinPath>();
  for (const { declaration } of staticTableMembers) {
    if (declaration.declares !== "Member") continue;
    for (const symbol of symbolsNaming(declaration)) {
      if (!placements.has(symbol)) placements.set(symbol, declaration.path);
    }
  }
  return placements;
}

function findFeatureUses(written: readonly SourcedDeclaration[]): Map<BuiltinPath, FeatureUseSpec[]> {
  const uses = new Map<BuiltinPath, FeatureUseSpec[]>();
  for (const { declaration } of written) {
    if (declaration.declares !== "Extension" || declaration.columns.usesFeature === undefined) continue;
    uses.set(declaration.path, [...(uses.get(declaration.path) ?? []), ...[declaration.columns.usesFeature].flat()]);
  }
  return uses;
}

const schemaFileNameOf = (bindgenSource: string): string =>
  basename(bindgenSource.slice(bindgenSource.indexOf("=") + 1));

async function collectHost(options: HostOptions, problems: Problems): Promise<SourcedDeclaration[]> {
  const { bunRoot } = options;
  const typesOnly = new Set(options.typesOnly);
  const written = await loadDeclarationFiles(hostDeclarationFiles(bunRoot), "Host", bunRoot);
  const schemasLeftOut = new Set(leftOutOf(written).flatMap(leftOut => leftOut.schemas));
  const isLeftOut = (schemaFileName: string): boolean => schemasLeftOut.has(schemaFileName);
  const sources = options.bindgenSources.filter(source => !isLeftOut(schemaFileNameOf(source)));
  const staticTableMembers = collectStaticTables(written, singleRoot(bunRoot), problems);
  // collectBindgen() asks which bindings src/js names, which this registers.
  const calls = nativeCalls(typesOnly);
  const usesOfBindingsForTests = collectUsesOfBindingsForTests(calls, isLeftOut, findFeatureUses(written));
  const writtenMembers = new Set(
    written.flatMap(({ declaration }) => (declaration.declares === "Member" ? [declaration.path] : [])),
  );
  const writtenClasses = new Map(
    written.flatMap(({ declaration }) =>
      declaration.declares === "Class" ? [[declaration.path, declaration.columns] as const] : [],
    ),
  );
  const schemas = await collectBindgen(
    bunRoot,
    sources,
    findPlacements(staticTableMembers),
    writtenMembers,
    findFeatureUses([...written, ...usesOfBindingsForTests]),
    problems,
    writtenClasses,
  );
  return [
    ...written,
    ...usesOfBindingsForTests,
    ...staticTableMembers,
    ...collectWebCoreTables(bunRoot, written, problems).declarations,
    ...collectModules(bunRoot, written, problems),
    ...collectOwnProperties(bunRoot, ownPropertiesFile, problems),
    ...collectNativeBindings(calls, isLeftOut, schemas.bindingsOfOtherValues, problems),
    ...collectBufferAccessors(bunRoot, problems),
    ...collectNativeLoads(bunRoot, globSources("nativeModuleLoadSites"), problems),
    ...schemas.declarations,
  ];
}

export async function collectDeclarations(
  options: HostOptions,
  engine: EngineDeclarations,
  problems: Problems,
): Promise<HostDeclarations> {
  const host = await collectHost(options, problems);
  const declared = [...engine.declarations, ...host];
  const hostFunctionIds = builtinFunctionIds(join(options.bunRoot, "src", "js", "builtins"));
  const compilerFunctions = collectRuntimeFunctions(
    { javaScriptCore: null, declared, frontEndFunctions: collectPreludeFunctions(options.bunRoot) },
    problems,
  );
  return {
    declarations: [...host, ...compilerFunctions, ...collectHostFunctions(hostFunctionIds, declared, problems)],
    nativeCallListStamp: nativeCallListStamp(),
  };
}

async function main(): Promise<void> {
  const { sources, typesOnly, output, ...flags } = readOptions({
    ...engineFlags,
    sources: "list",
    typesOnly: "list?",
    output: "path",
  });
  const problems = new Problems();
  const engine = await loadEngine(engineOptionsOf(flags), problems);
  const options = { bunRoot: ownBunRoot, bindgenSources: sources.sort(compareBytes), typesOnly };
  const found = await collectDeclarations(options, engine, problems);
  problems.throwIfAny();
  writeOutputs(new Map([[output, serialize({ ...found, declarations: withLinesCounted(found.declarations) })]]));
}

if (import.meta.main) main().catch(exitWithError);
