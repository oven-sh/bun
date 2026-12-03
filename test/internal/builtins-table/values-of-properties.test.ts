import { expect, test } from "bun:test";
import { isASAN } from "harness";
import { readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { crateOf } from "../../../scripts/build/codegen.ts";
import { loadFeatures } from "../../../scripts/build/trim/features.ts";
import { globAllSources } from "../../../scripts/glob-sources.ts";
import { builtinFunctionIds } from "../../../src/codegen/builtin-function-ids.ts";
import { buildEntries, ModelBuilder } from "../../../src/codegen/builtins/build-entries.ts";
import { buildModel } from "../../../src/codegen/builtins/build-model.ts";
import { undescribedProperties } from "../../../src/codegen/builtins/check-dependencies.ts";
import { collectHostFunctions, collectPreludeFunctions } from "../../../src/codegen/builtins/collect-host-functions.ts";
import { collectModules } from "../../../src/codegen/builtins/collect-modules.ts";
import { collectRuntimeFunctions } from "../../../src/codegen/builtins/collect-runtime-functions.ts";
import { collectSyntaxUses } from "../../../src/codegen/builtins/collect-syntax-uses.ts";
import {
  Problems,
  type Declaration,
  type MemberDeclaration,
  type SourcedDeclaration,
} from "../../../src/codegen/builtins/declarations.ts";
import { parseEngineDeclarations } from "../../../src/codegen/builtins/engine-declarations.ts";
import { engineDeclarationsName } from "../../../src/codegen/builtins/engine.ts";
import { collectHost } from "../../../src/codegen/builtins/index.ts";
import * as b from "../../../src/codegen/builtins/lib.ts";
import type { ModelBuiltin, ModelModule, TableModel } from "../../../src/codegen/builtins/model.ts";
import { compareBytes } from "../../../src/codegen/builtins/paths.ts";
import { engineFile } from "../../../src/codegen/engine-directory.ts";
import type { Schema } from "../../../vendor/WebKit/Source/JavaScriptCore/aot/ir/generator/load.ts";
import { engineDirectory, engineFiles as generated } from "./engine-files.ts";

// A file of the engine, like the core of the generator: src/codegen/builtins/index.ts loads it the same way.
const { loadSchema }: typeof import("../../../vendor/WebKit/Source/JavaScriptCore/aot/ir/generator/load.ts") =
  await import(engineFile("ir/generator/load.ts"));

const bunRoot = resolve(import.meta.dir, "..", "..", "..");
const path = "process.member";

const writtenIn = (file: string, declarations: readonly Declaration[]): SourcedDeclaration[] =>
  declarations.map(declaration => ({
    declaration,
    source: { file, line: null, origin: "Host", proof: "HandWritten" },
  }));

const madeByTable: SourcedDeclaration = {
  declaration: {
    declares: "Member",
    path,
    kind: "Function",
    isOwnPropertyOfInstances: false,
    isLazilyCreated: false,
    signatures: [],
    dispatches: [],
    constant: null,
    length: 1,
    columns: {},
  },
  source: { file: "BunProcess.cpp", line: 7, origin: "Host", proof: "Structure" },
};

function build(...rows: readonly SourcedDeclaration[]): ModelBuilder {
  const builder = new ModelBuilder({ schema: {} as Schema, engineFiles: [] });
  buildEntries(builder, [
    ...writtenIn("globals.ts", b.namespace("globalThis", {}, { isGlobalObject: true })),
    ...writtenIn("globals.ts", b.namespace("process", {})),
    ...rows,
  ]);
  return builder;
}

test("what native code makes as a function is a function, which a call calls", () => {
  const builder = build(madeByTable);
  expect(builder.problems.lines).toEqual([]);
  expect(builder.find(path)).toMatchObject({ kind: "Function", mutability: "ConstantUnlessWritten" });
});

test("nobody writes a property that holds anything over a function that native code makes", () => {
  expect(build(madeByTable, ...writtenIn("values.ts", b.static(path, b.property(b.any)))).problems.lines).toEqual([
    `values.ts: ${path} is written as a property that holds anything, and BunProcess.cpp makes a Function there: a read of it answers that object`,
  ]);
});

test("a property that says what it holds may stand over such a function", () => {
  const builder = build(madeByTable, ...writtenIn("values.ts", b.static(path, b.property(b.callable))));
  expect(builder.problems.lines).toEqual([]);
  expect(builder.find(path)?.kind).toBe("DataProperty");
});

// One collection serves the three cases that ask for the exports of a module.
let collected: { declarations: SourcedDeclaration[]; problems: readonly string[] } | undefined;

function exportsOf(specifier: string): Map<string, MemberDeclaration> {
  if (collected === undefined) {
    const problems = new Problems();
    collected = { declarations: collectModules(bunRoot, [], problems), problems: problems.lines };
  }
  expect(collected.problems).toEqual([]);
  const members = collected.declarations.flatMap(({ declaration }) =>
    declaration.declares === "Member" && declaration.path.startsWith(`${specifier}.`) ? [declaration] : [],
  );
  return new Map(members.map(member => [member.path.slice(specifier.length + 1), member]));
}

test("an export that putNativeFn() makes is a function", () => {
  const exports = exportsOf("bun:jsc");
  const properties = [...exports].filter(([, { kind }]) => kind !== "Function").map(([name]) => name);
  expect(properties).toEqual(["default"]);
  expect(exports.get("serialize")).toMatchObject({ kind: "Function", length: 1, signatures: [] });
});

test("an export out of a table of numbers is a number", () => {
  const exports = exportsOf("node:constants");
  expect(exports.get("O_RDONLY")).toMatchObject({
    kind: "DataProperty",
    signatures: [{ mode: "Get", result: b.f64.spec }],
  });
  expect(exports.get("defaultCipherList")).toMatchObject({ kind: "DataProperty", signatures: [] });
});

test("an export of a module written in JavaScript stays a name: its value is read off the code", () => {
  expect(exportsOf("node:v8").get("serialize")).toMatchObject({ kind: "DataProperty", signatures: [] });
});

const reads = (isAnything: boolean) => [{ mode: "Get", result: { type: { isAnything } } }];
const entry = (kind: string, holder: ModelBuiltin | null, isAnything: boolean) =>
  ({ kind, holder, overloads: reads(isAnything) }) as unknown as ModelBuiltin;

test("the count takes the properties of native code of which nothing is written, and no others", () => {
  const native = entry("Namespace", null, false);
  const source = entry("Namespace", null, false);
  const counted = entry("DataProperty", native, true);
  const builtins = [
    counted,
    entry("DataProperty", native, false),
    entry("Accessor", native, true),
    entry("DataProperty", source, true),
  ];
  const modules = [
    { hasSource: false, namespace: native },
    { hasSource: true, namespace: source },
  ] as ModelModule[];
  expect(undescribedProperties({ builtins, modules })).toEqual([counted]);
});

// The model that generate() in src/codegen/builtins/index.ts writes its code from: its collectors, in its order, with the options of a build without assertions.
// The count needs the model alone, so no code is written here. every-build-configuration.test.ts runs the whole generator with the same options.
async function modelOfThisTree(prebuiltGenerated: string): Promise<TableModel> {
  const schemas = globAllSources().bindgen;
  const problems = new Problems();
  const declarationsOfEngine = join(prebuiltGenerated, engineDeclarationsName);
  const engine = parseEngineDeclarations(readFileSync(declarationsOfEngine, "utf8"), declarationsOfEngine);
  const host = await collectHost(
    {
      bunRoot,
      javaScriptCore: null,
      prebuiltGenerated,
      target: "Linux",
      bindgenSources: schemas.map(schema => `${crateOf(schema)}=${schema}`).sort(compareBytes),
      typesOnly: schemas.filter(schema => schema.endsWith("_test.bind.ts")).map(schema => basename(schema)),
    },
    problems,
  );
  const declared = [...engine.declarations, ...host];
  const compilerFunctions = collectRuntimeFunctions(
    { javaScriptCore: null, declared, frontEndFunctions: collectPreludeFunctions(bunRoot) },
    problems,
  );
  const hostFunctions = collectHostFunctions(
    builtinFunctionIds(join(bunRoot, "src", "js", "builtins")),
    declared,
    problems,
  );
  expect(problems.lines).toEqual([]);
  return buildModel({
    declarations: [...declared, ...compilerFunctions, ...hostFunctions],
    schema: loadSchema(join(engineDirectory, "ir", "AOTSchema.def")),
    features: loadFeatures(bunRoot).features,
    engineFiles: engine.engineFiles,
    syntaxUses: collectSyntaxUses(bunRoot, engine.engineFiles),
  });
}

// It goes down with each property that somebody describes, and then so does this number. One that goes up is a property that a program reads as a value nobody knows.
const mostUndescribedProperties = 112;

test.skipIf(generated === undefined)(
  "no property that native code fills has been added without its value",
  async () => {
    const undescribed = undescribedProperties(await modelOfThisTree(generated!)).map(builtin => builtin.text);
    expect(undescribed.length, `nothing describes the value of:\n${undescribed.join("\n")}`).toBeLessThanOrEqual(
      mostUndescribedProperties,
    );
  },
  isASAN ? 300_000 : 120_000,
);
