/**
 * The build steps of the ahead-of-time compiler (scripts/build/aot.ts: the removable features, the IR schema, the table
 * of built-ins, the archive of Bun's own sources) have to declare every file that their scripts write, as the bindgen
 * step does: test/internal/build-codegen-declared-outputs.test.ts says why. Their inputs are checked too: one generated
 * file orders each step behind the step it depends on.
 *
 * A graph has an engine (a checkout of JavaScriptCore that it compiles, or a prebuilt one) or none: without one only the
 * removable features are generated.
 */
import { describe, expect, test } from "bun:test";
import { bunExe, bunRun, tempDir } from "harness";
import { readdirSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";

import {
  builtinTableRust,
  builtinUsesJson,
  emitAotCodegen,
  emitAotSchema,
  emitBuiltinSources,
  emitBuiltinsTable,
  emitRemovableFeatures,
  engineFunctionsJson,
  removableFeaturesJson,
  schemaHashHeader,
  schemaRustFiles,
  type EngineSources,
} from "../../scripts/build/aot.ts";
import { registerCodegenRules, type CodegenOutputs } from "../../scripts/build/codegen.ts";
import { resolveConfig, type Config, type Toolchain } from "../../scripts/build/config.ts";
import { Graph } from "../../scripts/build/graph.ts";
import { quote } from "../../scripts/build/shell.ts";
import type { Sources } from "../../scripts/glob-sources.ts";

/** A fully-populated fake toolchain. */
function mockToolchain(): Toolchain {
  return {
    cc: "/fake/llvm/bin/clang",
    cxx: "/fake/llvm/bin/clang++",
    hostCc: undefined,
    hostCxx: undefined,
    clangVersion: "23.1.1",
    clangResourceDir: "/fake/llvm/lib/clang/23",
    ar: "/fake/llvm/bin/llvm-ar",
    ld: "/fake/llvm/bin/ld.lld",
    ld64Lld: "/fake/llvm/bin/ld64.lld",
    rustLlvmVersion: "23.1.1",
    rustSysroot: undefined,
    rustHostTriple: undefined,
    strip: "/fake/bin/strip",
    llvmStrip: "/fake/llvm/bin/llvm-strip",
    nm: "/fake/llvm/bin/llvm-nm",
    readobj: "/fake/llvm/bin/llvm-readobj",
    objdump: "/fake/llvm/bin/llvm-objdump",
    cxxfilt: "/fake/llvm/bin/llvm-cxxfilt",
    dsymutil: "/fake/llvm/bin/dsymutil",
    bun: bunExe(),
    // A shell command prefix, quoted like the one configure makes.
    jsRuntime: quote(bunExe(), process.platform === "win32"),
    esbuild: "/fake/bin/esbuild",
    ccache: undefined,
    cmake: "/fake/bin/cmake",
    cargo: undefined,
    cargoHome: undefined,
    rustupHome: undefined,
    msvcLinker: undefined,
    rc: undefined,
    nasm: undefined,
  };
}

interface Configured {
  cfg: Config;
  n: Graph;
  o: CodegenOutputs;
}

/**
 * A linux-x64 debug target in `buildDir` (resolves on every host once told where
 * its sysroot is; the path is only recorded), with the rules the codegen
 * emitters reference registered and the empty output groups emitCodegen hands
 * them. Nothing is written to `buildDir`.
 */
function configure(buildDir: string): Configured {
  const cfg = resolveConfig(
    { os: "linux", arch: "x64", abi: "gnu", buildType: "Debug", buildDir, linuxSysroot: buildDir },
    mockToolchain(),
  );
  const n = new Graph({ buildDir });
  registerCodegenRules(n, cfg);
  const o: CodegenOutputs = {
    all: [],
    generatedTypes: [],
    rustInputs: [],
    cppSources: [],
    builtinTableSources: [],
    cppHeaders: [],
    cppAll: [],
    internalModulesAsm: resolve(cfg.codegenDir, "InternalModuleRegistryConstants.S"),
    internalModulesBin: resolve(cfg.codegenDir, "InternalModuleRegistryConstants.bin"),
    bundledHelpers: resolve(cfg.codegenDir, "runtime.out.js"),
    rootInstall: resolve(buildDir, "stamps", "install.stamp"),
  };
  return { cfg, n, o };
}

/** Just the lists the emitter under test reads; it never looks at the rest of `Sources`. */
function sourceLists(lists: Partial<Sources>): Sources {
  return lists as Sources;
}

/** The outputs of the edge in `n` that produces `output`, from the build directory, sorted. */
function edgeOutputs(n: Graph, output: string): string[] {
  const edge = n.target(output);
  return [...edge.outputs, ...edge.implicitOutputs].map(path => n.rel(path)).sort();
}

/** The inputs of that edge, explicit, implicit and order-only alike. */
function edgeInputs(n: Graph, output: string): string[] {
  const edge = n.target(output);
  return [...edge.inputs, ...edge.implicitInputs, ...edge.orderOnlyInputs].map(path => n.rel(path));
}

/** What follows the runtime in the command of that edge. */
function edgeArgs(n: Graph, output: string): string {
  return n.target(output).vars.args;
}

/** `names` in the codegen dir, from the build directory, sorted. */
function inCodegenDir({ cfg, n }: Configured, names: string[]): string[] {
  return names.map(name => n.rel(resolve(cfg.codegenDir, name))).sort();
}

/** `paths` normalized, sorted. */
function normalized(paths: string[]): string[] {
  return paths.map(p => resolve(p)).sort();
}

// The tests below that run a generator script run it under the build being tested; a debug build takes a few seconds to
// load one, more than the 5s default allows for.
const generatorTimeout = 60_000;

/** Only recorded in the graph: no emitter reads the files. */
function engineAt(javaScriptCore: string | undefined): EngineSources {
  return {
    version: "fake",
    javaScriptCore,
    schema: "/fake/engine/aot/ir/AOTSchema.def",
    schemaGenerator: "/fake/engine/aot/ir/generator/index.ts",
    schemaInputs: [
      "/fake/engine/aot/ir/AOTSchema.def",
      "/fake/engine/aot/ir/schema/limits.def",
      "/fake/engine/aot/ir/generator/index.ts",
    ],
    schemaGeneratedDirectory: javaScriptCore === undefined ? undefined : "/fake/build/DerivedSources/aot",
    schemaOutputs: javaScriptCore === undefined ? [] : ["/fake/build/DerivedSources/aot/AOTSchemaOperations.h"],
    directory: "/fake/engine/aot",
    builtinsGeneratedDirectory: "/fake/engine/aot/builtins/generated",
    builtinTableInputs: ["/fake/engine/aot/builtins/array.def"],
    builtinTableOutputs: ["/fake/engine/aot/builtins/generated/AOTBuiltinTableBuiltins.cpp"],
    builtinsLeftOut: [],
  };
}
const checkout = engineAt("/fake/engine");
const prebuilt = engineAt(undefined);

/** Every list that the steps read, empty. */
function noSources(lists: Partial<Sources> = {}): Sources {
  return sourceLists({
    removableFeatures: [],
    builtinsTableDeclarations: [],
    bindgen: [],
    js: [],
    bunTypes: [],
    aotPrelude: [],
    nativeModuleLoadSites: [],
    nativeCallSites: [],
    ...lists,
  });
}

describe("emitRemovableFeatures", () => {
  test("declares the Rust file, the header and the JSON file on one edge", () => {
    using dir = tempDir("build-aot-removable-features", {});
    const { cfg, n, o } = configure(String(dir));
    const script = resolve(cfg.cwd, "src", "codegen", "generate-removable-features.ts");
    const definitions = resolve(cfg.cwd, "src", "trim", "features", "engine.def");

    emitRemovableFeatures({ n, cfg, sources: noSources({ removableFeatures: [definitions] }), o });

    const rust = resolve(cfg.codegenDir, "removable_features.rs");
    const header = resolve(cfg.codegenDir, "BunRemovableFeatures.h");
    const json = resolve(cfg.codegenDir, "removable-features.json");
    expect(removableFeaturesJson(cfg)).toBe(json);
    expect(edgeOutputs(n, json)).toEqual([rust, header, json].map(p => n.rel(p)).sort());
    expect(o.rustInputs).toEqual([rust]);
    expect(o.cppHeaders).toEqual([header]);
    expect(o.cppSources).toEqual([]);
    expect(normalized(o.all)).toEqual(normalized([rust, header, json]));

    const inputs = edgeInputs(n, json);
    expect(inputs).toContain(n.rel(definitions));
    expect(inputs.filter(input => input === n.rel(script))).toHaveLength(1);
  });

  test.concurrent(
    "declares exactly the files generate-removable-features.ts writes",
    async () => {
      using dir = tempDir("build-aot-removable-features-generate", {});
      const c = configure(String(dir));
      const { cfg, n, o } = c;

      emitRemovableFeatures({ n, cfg, sources: noSources(), o });

      const script = resolve(cfg.cwd, "src", "codegen", "generate-removable-features.ts");
      expect(await bunRun(["run", script, `--root=${cfg.cwd}`, `--codegen-path=${cfg.codegenDir}`])).toSpawn("");

      expect(edgeOutputs(n, removableFeaturesJson(cfg))).toEqual(inCodegenDir(c, readdirSync(cfg.codegenDir)));
    },
    generatorTimeout,
  );
});

describe("emitAotSchema", () => {
  test("with a checkout of the engine it declares the engine's generated files and Bun's on one edge", () => {
    using dir = tempDir("build-aot-schema", {});
    const { cfg, n, o } = configure(String(dir));

    emitAotSchema({ n, cfg, sources: noSources(), o, engine: checkout });

    const rust = schemaRustFiles(cfg);
    const outputs = [...checkout.schemaOutputs, ...rust, schemaHashHeader(cfg)];
    const edge = n.target(rust[0]);
    expect(edge.rule).toBe("codegen_bun");
    expect(normalized(edge.outputs)).toEqual(normalized(outputs));
    expect(normalized(o.all)).toEqual(normalized(outputs));
    expect(normalized(o.rustInputs)).toEqual(normalized(rust));
    expect(o.cppHeaders).toEqual([schemaHashHeader(cfg)]);
    expect(edgeInputs(n, rust[0])).toEqual(expect.arrayContaining(checkout.schemaInputs.map(p => n.rel(p))));
    expect(edgeArgs(n, rust[0])).toContain(checkout.schemaGenerator);
    expect(edgeArgs(n, rust[0])).toContain(`--engine-out ${checkout.schemaGeneratedDirectory}`);
  });

  test("with a prebuilt engine it writes Bun's half alone, by the generator and from the schema of the tarball", () => {
    using dir = tempDir("build-aot-schema-prebuilt", {});
    const { cfg, n, o } = configure(String(dir));

    emitAotSchema({ n, cfg, sources: noSources(), o, engine: prebuilt });

    const rust = schemaRustFiles(cfg);
    const outputs = [...rust, schemaHashHeader(cfg)];
    expect(n.target(rust[0]).rule).toBe("codegen_bun");
    expect(normalized(n.target(rust[0]).outputs)).toEqual(normalized(outputs));
    expect(normalized(o.all)).toEqual(normalized(outputs));
    expect(normalized(o.rustInputs)).toEqual(normalized(rust));
    expect(edgeInputs(n, rust[0])).toEqual(expect.arrayContaining(prebuilt.schemaInputs.map(p => n.rel(p))));
    expect(edgeArgs(n, rust[0])).toContain(prebuilt.schemaGenerator);
    expect(edgeArgs(n, rust[0])).not.toContain("--engine-out");
  });
});

describe("emitBuiltinsTable", () => {
  const namesInCodegenDir = [
    "aot_builtin_ids.rs",
    "aot_builtin_table.rs",
    "aot_builtin_syntax.rs",
    "BunAOTHostBindings.cpp",
    "AOTBuiltinTableArrays.h",
    "AOTBuiltinTableAttachments.cpp",
    "AOTBuiltinTableBuiltins.cpp",
    "AOTBuiltinTableNames.cpp",
    "AOTBuiltinTableOverloads.cpp",
    "AOTBuiltinTableTypes.cpp",
    "builtin-uses.json",
    "aot_builtin_table.json",
    "aot_builtin_undescribed_results.txt",
    "aot_engine_functions.json",
  ];

  test("declares the three Rust tables, the C++ files, the four data files and the engine's files on one edge", () => {
    using dir = tempDir("build-aot-builtins-table", {});
    const { cfg, n, o } = configure(String(dir));
    const script = resolve(cfg.cwd, "src", "codegen", "builtins", "index.ts");

    emitBuiltinsTable({ n, cfg, sources: noSources(), o, engine: checkout });

    const inDir = namesInCodegenDir.map(name => resolve(cfg.codegenDir, name));
    const cpp = resolve(cfg.codegenDir, "BunAOTHostBindings.cpp");
    expect(
      [builtinTableRust(cfg), builtinUsesJson(cfg), engineFunctionsJson(cfg)].filter(p => !inDir.includes(p)),
    ).toEqual([]);
    expect(normalized(n.target(cpp).outputs)).toEqual(normalized([...inDir, ...checkout.builtinTableOutputs]));
    expect(normalized(o.rustInputs)).toEqual(normalized(inDir.filter(p => p.endsWith(".rs"))));
    const table = inDir.filter(p => /AOTBuiltinTable\w+\.cpp$/.test(p));
    expect(o.cppSources).toEqual([cpp, ...table]);
    expect(o.builtinTableSources).toEqual(table);
    expect(o.cppHeaders).toEqual([resolve(cfg.codegenDir, "AOTBuiltinTableArrays.h")]);

    const inputs = edgeInputs(n, cpp);
    expect(inputs).toEqual(
      expect.arrayContaining([...checkout.schemaInputs, ...checkout.builtinTableInputs].map(p => n.rel(p))),
    );
    expect(inputs.filter(input => input === n.rel(script))).toHaveLength(1);
    expect(edgeArgs(n, cpp)).toContain(`--javascriptcore=${checkout.javaScriptCore}`);
    expect(edgeArgs(n, cpp)).not.toContain("--prebuilt-generated");
  });

  test("the sources are inputs of the steps that read them, and the table waits for none that reads Rust", () => {
    using dir = tempDir("build-aot-builtins-table-steps", {});
    const { cfg, n, o } = configure(String(dir));
    const [js, cpp, rust] = ["a.ts", "a.cpp", "a.rs"].map(name => resolve(cfg.cwd, "src", name));
    const sources = noSources({ js: [js], nativeModuleLoadSites: [cpp], nativeCallSites: [rust] });

    emitBuiltinsTable({ n, cfg, sources, o, engine: checkout });

    const readersOf = (file: string) =>
      n.edges.filter(edge => edge.inputs.includes(file)).map(edge => basename(edge.outputs[0]));
    expect({ js: readersOf(js), cpp: readersOf(cpp), rust: readersOf(rust) }).toEqual({
      js: ["aot_host_declarations.json", "aot_syntax_uses.json"],
      cpp: ["aot_host_declarations.json", "aot_native_calls.checked"],
      rust: ["aot_native_calls.checked"],
    });
    const table = n.target(builtinTableRust(cfg));
    expect(table.inputs.filter(file => dirname(file) === cfg.codegenDir).map(file => basename(file))).toEqual([
      "aot_host_declarations.json",
      "aot_syntax_uses.json",
    ]);
    expect(table.validations.map(file => basename(file))).toEqual(["aot_native_calls.checked"]);
  });

  test("with a prebuilt engine it is told where that engine's generated files lie", () => {
    using dir = tempDir("build-aot-builtins-table-prebuilt", {});
    const { cfg, n, o } = configure(String(dir));

    emitBuiltinsTable({
      n,
      cfg,
      sources: noSources(),
      o,
      engine: prebuilt,
    });

    const args = edgeArgs(n, builtinTableRust(cfg));
    expect(args).toContain(`--prebuilt-generated=${prebuilt.builtinsGeneratedDirectory}`);
    expect(args).not.toContain("--javascriptcore=");
  });
});

describe("emitBuiltinSources", () => {
  test("declares the manifest and the archive, and runs behind the table of built-ins", () => {
    using dir = tempDir("build-aot-builtin-sources", {});
    const { cfg, n, o } = configure(String(dir));

    const declarations = resolve(cfg.cwd, "packages", "bun-types", "new", "index.d.ts");
    emitBuiltinSources({ n, cfg, sources: noSources({ bunTypes: [declarations] }), o, engine: checkout });

    const manifest = resolve(cfg.codegenDir, "builtins.manifest");
    const archive = resolve(cfg.codegenDir, "builtin_sources.bin");
    expect(edgeOutputs(n, archive)).toEqual([manifest, archive].map(p => n.rel(p)).sort());
    expect(normalized(o.all)).toEqual(normalized([manifest, archive]));
    expect(o.builtinSourcesArchive).toBe(archive);
    // A file that the table's step writes: this step runs behind it.
    expect(edgeInputs(n, archive)).toContain(n.rel(engineFunctionsJson(cfg)));
    expect(edgeArgs(n, archive)).toContain(`--engine-functions=${engineFunctionsJson(cfg)}`);
    // Its directory may be one that the last run took nothing from.
    expect(edgeInputs(n, archive)).toContain(n.rel(declarations));
    // Files that the steps of src/js and of src/runtime.bun.js write.
    expect(edgeInputs(n, archive)).toEqual(
      expect.arrayContaining([o.internalModulesBin, o.bundledHelpers].map(p => n.rel(p))),
    );
    expect(edgeArgs(n, archive)).toContain(`--evaluated-modules=${o.internalModulesBin}`);
    expect(edgeArgs(n, archive)).toContain(`--bundled-helpers=${o.bundledHelpers}`);
  });
});

describe("emitAotCodegen", () => {
  test("without an engine it generates the removable features and nothing else", () => {
    using dir = tempDir("build-aot-codegen-no-engine", {});
    const { cfg, n, o } = configure(String(dir));

    emitAotCodegen({ n, cfg, sources: noSources(), o });

    expect(normalized(o.all)).toEqual(
      normalized(
        ["removable_features.rs", "BunRemovableFeatures.h", "removable-features.json"].map(name =>
          resolve(cfg.codegenDir, name),
        ),
      ),
    );
  });

  test("with an engine the removable features come first, and no file is declared twice", () => {
    using dir = tempDir("build-aot-codegen", {});
    const { cfg, n, o } = configure(String(dir));

    emitAotCodegen({ n, cfg, sources: noSources(), o, engine: checkout });

    const steps = n.edges.filter(edge => edge.rule === "codegen_bun");
    expect(steps[0].outputs).toContain(removableFeaturesJson(cfg));
    expect(o.all.filter((path, index) => o.all.indexOf(path) !== index)).toEqual([]);
    for (const path of [
      builtinTableRust(cfg),
      resolve(cfg.codegenDir, "builtin_sources.bin"),
      ...checkout.schemaOutputs,
    ])
      expect(o.all).toContain(path);
  });

  test.each([
    ["emitAotSchema", emitAotSchema],
    ["emitBuiltinsTable", emitBuiltinsTable],
    ["emitBuiltinSources", emitBuiltinSources],
  ] as const)("%s throws without an engine", (name, emit) => {
    using dir = tempDir("build-aot-codegen-needs-an-engine", {});
    const { cfg, n, o } = configure(String(dir));

    expect(() => emit({ n, cfg, sources: noSources(), o })).toThrow(`${name} needs an engine`);
    expect(o.all).toEqual([]);
  });
});
