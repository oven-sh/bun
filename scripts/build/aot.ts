import { resolve } from "node:path";
import { codegenTarget, crateOf, generate, shJoin, typesOnlySchemas, type Ctx } from "./codegen.ts";
import type { CodegenFields } from "./config.ts";
import { assert } from "./error.ts";

export interface EngineSources {
  /** `process.versions.webkit`, and what bytecode is keyed on. Every edit to the engine changes it. */
  version: string;
  /** `Source/JavaScriptCore` of the checkout this graph compiles. Undefined when it links a prebuilt WebKit. */
  javaScriptCore: string | undefined;
  /** `Source/JavaScriptCore/aot`, of the checkout or of the prebuilt WebKit. The generators are files of it. */
  directory: string;
  schema: string;
  /** `aot/ir/generator/index.ts`. The engine has it, so that its own cmake build and this one run the same. */
  schemaGenerator: string;
  /** The schema's files and the generator's. */
  schemaInputs: string[];
  /** Where the C++ half goes. Undefined when the graph links a prebuilt WebKit, which was compiled with its own. */
  schemaGeneratedDirectory: string | undefined;
  schemaOutputs: string[];
  builtinsGeneratedDirectory: string;
  builtinTableInputs: string[];
  builtinTableOutputs: string[];
  /** The globals that the checkout is compiled without. The table has no entry at one or under it. */
  builtinsLeftOut: string[];
}

export type BuiltinTableTarget = "Darwin" | "Linux" | "Windows" | "FreeBSD" | "Android";

export function builtinTableTarget(cfg: Pick<CodegenFields, "os" | "abi">): BuiltinTableTarget {
  if (cfg.abi === "android") return "Android";
  switch (cfg.os) {
    case "darwin":
      return "Darwin";
    case "windows":
      return "Windows";
    case "freebsd":
      return "FreeBSD";
    case "linux":
      return "Linux";
  }
}

type CodegenDirectory = Pick<CodegenFields, "codegenDir">;

export function removableFeaturesJson(cfg: CodegenDirectory): string {
  return resolve(cfg.codegenDir, "removable-features.json");
}

export function builtinUsesJson(cfg: CodegenDirectory): string {
  return resolve(cfg.codegenDir, "builtin-uses.json");
}

export function builtinTableRust(cfg: CodegenDirectory): string {
  return resolve(cfg.codegenDir, "aot_builtin_table.rs");
}

export function engineFunctionsJson(cfg: CodegenDirectory): string {
  return resolve(cfg.codegenDir, "aot_engine_functions.json");
}

/** One file for each crate that includes generated code. No change to the schema moves a name: a prebuilt engine is fetched after this graph is written. */
export function schemaRustFiles(cfg: CodegenDirectory): string[] {
  return ["aot_schema.rs", "aot_schema_builtins.rs", "aot_schema_interface.rs"].map(name =>
    resolve(cfg.codegenDir, name),
  );
}

export function schemaHashHeader(cfg: CodegenDirectory): string {
  return resolve(cfg.codegenDir, "AOTSchemaHash.h");
}

export function trimDirectory(cfg: Pick<CodegenFields, "cwd">): string {
  return resolve(cfg.cwd, "scripts", "build", "trim");
}

export function trimScript(cfg: Pick<CodegenFields, "cwd">, name: string): string {
  return resolve(trimDirectory(cfg), name);
}

export function emitRemovableFeatures(ctx: Ctx): void {
  const { cfg, sources, o } = ctx;
  const rust = resolve(cfg.codegenDir, "removable_features.rs");
  const header = resolve(cfg.codegenDir, "BunRemovableFeatures.h");

  generate(ctx, {
    script: "src/codegen/generate-removable-features.ts",
    needsBun: true,
    desc: "removable features",
    outputs: [rust, header, removableFeaturesJson(cfg)],
    inputs: sources.removableFeatures,
    options: { root: cfg.cwd, codegenPath: cfg.codegenDir },
  });

  o.rustInputs.push(rust);
  o.cppHeaders.push(header);
}

export function emitAotSchema({ n, cfg, o, engine }: Ctx): void {
  assert(engine !== undefined, "emitAotSchema needs an engine");
  const rust = schemaRustFiles(cfg);
  const header = schemaHashHeader(cfg);
  const outputs = [...engine.schemaOutputs, ...rust, header];
  n.build({
    outputs,
    rule: "codegen_bun",
    inputs: engine.schemaInputs,
    vars: {
      cwd: cfg.cwd,
      desc: "AOTSchema.def",
      args: shJoin(cfg, [
        "run",
        engine.schemaGenerator,
        "--schema",
        engine.schema,
        "--rust-out",
        cfg.codegenDir,
        ...(engine.schemaGeneratedDirectory === undefined ? [] : ["--engine-out", engine.schemaGeneratedDirectory]),
      ]),
    },
  });
  o.all.push(...outputs);
  o.rustInputs.push(...rust);
  o.cppHeaders.push(header);
}

/** src/codegen/builtins/index.ts says why it is four steps. */
export function emitBuiltinsTable(ctx: Ctx): void {
  const { cfg, sources, o, engine } = ctx;
  assert(engine !== undefined, "emitBuiltinsTable needs an engine");
  const engineInputs = [...engine.schemaInputs, ...engine.builtinTableInputs];
  const engineOptions = {
    engineDirectory: engine.directory,
    javascriptcore: engine.javaScriptCore,
    prebuiltGenerated: engine.javaScriptCore === undefined ? engine.builtinsGeneratedDirectory : undefined,
    leftOut: engine.builtinsLeftOut,
  };
  const schemaOptions = {
    sources: sources.bindgen.map(src => `${crateOf(src)}=${src}`),
    typesOnly: typesOnlySchemas(cfg, sources),
  };

  const declarations = resolve(cfg.codegenDir, "aot_host_declarations.json");
  generate(ctx, {
    script: "src/codegen/builtins/collect-declarations.ts",
    needsBun: true,
    desc: "declarations of built-ins",
    outputs: [declarations],
    inputs: [
      ...engineInputs,
      ...sources.builtinsTableDeclarations,
      ...sources.js,
      ...sources.aotPrelude,
      ...sources.nativeModuleLoadSites,
    ],
    options: { ...engineOptions, ...schemaOptions, output: declarations },
  });

  const syntaxUses = resolve(cfg.codegenDir, "aot_syntax_uses.json");
  generate(ctx, {
    script: "src/codegen/builtins/collect-syntax-uses.ts",
    needsBun: true,
    desc: "uses of intrinsics",
    outputs: [syntaxUses],
    // The install has typescript.
    inputs: [...engineInputs, ...sources.js, ...sources.aotPrelude, o.rootInstall],
    options: { ...engineOptions, output: syntaxUses },
  });

  const stamp = resolve(cfg.codegenDir, "aot_native_calls.checked");
  generate(ctx, {
    script: "src/codegen/builtins/check-native-calls.ts",
    needsBun: true,
    desc: "check of native calls into src/js",
    outputs: [stamp],
    inputs: [
      ...engineInputs,
      ...sources.builtinsTableDeclarations,
      ...sources.nativeModuleLoadSites,
      ...sources.nativeCallSites,
    ],
    options: { engineDirectory: engine.directory, stamp },
  });

  const rust = [
    resolve(cfg.codegenDir, "aot_builtin_ids.rs"),
    builtinTableRust(cfg),
    resolve(cfg.codegenDir, "aot_builtin_syntax.rs"),
  ];
  const cpp = resolve(cfg.codegenDir, "BunAOTHostBindings.cpp");
  const tableHeader = resolve(cfg.codegenDir, "AOTBuiltinTableArrays.h");
  const table = ["Attachments", "Builtins", "Names", "Overloads", "Types"].map(part =>
    resolve(cfg.codegenDir, `AOTBuiltinTable${part}.cpp`),
  );
  const data = [
    builtinUsesJson(cfg),
    resolve(cfg.codegenDir, "aot_builtin_table.json"),
    resolve(cfg.codegenDir, "aot_builtin_undescribed_results.txt"),
    engineFunctionsJson(cfg),
  ];

  generate(ctx, {
    script: "src/codegen/builtins/index.ts",
    needsBun: true,
    desc: "the table of built-ins",
    outputs: [...rust, cpp, tableHeader, ...table, ...data, ...engine.builtinTableOutputs],
    // The install is for what it runs to explain a failure.
    inputs: [declarations, syntaxUses, ...engineInputs, ...sources.removableFeatures, o.rootInstall],
    validations: [stamp],
    options: {
      ...engineOptions,
      ...schemaOptions,
      codegenPath: cfg.codegenDir,
      target: builtinTableTarget(cfg),
      engineOut: engine.javaScriptCore === undefined ? undefined : engine.builtinsGeneratedDirectory,
      declarations,
      syntaxUses,
    },
  });

  o.rustInputs.push(...rust);
  o.cppSources.push(cpp, ...table);
  o.builtinTableSources.push(...table);
  o.cppHeaders.push(tableHeader);
}

export function emitBuiltinSources(ctx: Ctx): void {
  const { cfg, sources, o, engine } = ctx;
  assert(engine !== undefined, "emitBuiltinSources needs an engine");
  const manifest = resolve(cfg.codegenDir, "builtins.manifest");
  const archive = resolve(cfg.codegenDir, "builtin_sources.bin");
  const generated = {
    engineFunctions: engineFunctionsJson(cfg),
    bundledHelpers: o.bundledHelpers,
    evaluatedModules: o.internalModulesBin,
  };

  generate(ctx, {
    script: "src/codegen/builtins-manifest.ts",
    needsBun: true,
    desc: "builtin_sources.bin",
    outputs: [manifest, archive],
    // The install has typescript and the types of node.
    inputs: [...sources.js, ...sources.bunTypes, ...Object.values(generated), o.rootInstall],
    options: { manifest, archive, ...codegenTarget(cfg), ...generated, engineDirectory: engine.directory },
  });

  o.builtinSourcesArchive = archive;
}

/** Scheduling ties go by emission order. */
export function emitAotCodegen(ctx: Ctx): void {
  emitRemovableFeatures(ctx);
  if (ctx.engine === undefined) return;
  emitAotSchema(ctx);
  emitBuiltinsTable(ctx);
  emitBuiltinSources(ctx);
}
