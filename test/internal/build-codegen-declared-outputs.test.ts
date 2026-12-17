/**
 * A step in scripts/build/codegen.ts has to declare every file its script writes. A file that no edge declares is not
 * written again when it goes missing, and a depfile that names it does not lead the build to the step that writes it.
 * src/codegen/generator.ts holds a script to its step.
 */
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, bunRun, tempDir } from "harness";
import { cpSync, readdirSync, readFileSync, statSync, symlinkSync, utimesSync } from "node:fs";
import { join, resolve } from "node:path";

import {
  emitBake,
  emitBindgen,
  generate,
  registerCodegenRules,
  type CodegenOutputs,
} from "../../scripts/build/codegen.ts";
import { resolveConfig, type Config, type Toolchain } from "../../scripts/build/config.ts";
import { Graph } from "../../scripts/build/graph.ts";
import { quote } from "../../scripts/build/shell.ts";
import type { Sources } from "../../scripts/glob-sources.ts";
import { builtinFunctionFiles } from "../../src/codegen/builtin-function-ids.ts";
import { bundleEach } from "../../src/codegen/bundle-each.ts";
import { errorIn, readdirRecursive } from "../../src/codegen/helpers.ts";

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
    cppHeaders: [],
    cppAll: [],
    builtinTableSources: [],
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

/** `names` in the codegen dir, from the build directory, sorted. */
function inCodegenDir({ cfg, n }: Configured, names: string[]): string[] {
  return names.map(name => n.rel(resolve(cfg.codegenDir, name))).sort();
}

/** `paths` normalized, sorted. */
function normalized(paths: string[]): string[] {
  return paths.map(p => resolve(p)).sort();
}

/**
 * Every .bind.ts under src/: the pattern glob-sources.ts expands for
 * emitBindgen (through node:fs globSync, which is too slow under a debug
 * build to run its whole pattern set here).
 */
function repoBindFiles(cfg: Config): string[] {
  return Array.from(new Bun.Glob("src/**/*.bind.ts").scanSync({ cwd: cfg.cwd }), p => resolve(cfg.cwd, p)).sort();
}

// The tests below that run a generator script run it under the build being
// tested; a debug build takes a few seconds to load one, more than the 5s
// default allows for.
const generatorTimeout = 60_000;

describe("emitBindgen", () => {
  test("declares a .cpp and a .h per .bind.ts, the tables, a .rs per crate and the .d.ts, on one edge", () => {
    using dir = tempDir("build-codegen-bindgen", {});
    const c = configure(String(dir));
    const { cfg, n, o } = c;
    const bindgen = [
      resolve(cfg.cwd, "src", "runtime", "node", "node_os.bind.ts"),
      resolve(cfg.cwd, "src", "jsc", "fmt_jsc.bind.ts"),
    ];

    emitBindgen({ n, cfg, sources: sourceLists({ bindgen }), o });

    const inDir = (name: string) => resolve(cfg.codegenDir, name);
    const cpp = ["GeneratedFmtJsc.cpp", "GeneratedNodeOs.cpp"].map(inDir);
    const headers = [
      "GeneratedBindings+Classes.h",
      "GeneratedBindings+Counts.h",
      "GeneratedBindings+Tables.h",
      "GeneratedFmtJsc.h",
      "GeneratedNodeOs.h",
    ].map(inDir);
    const rust = ["generated_bindgen_bun_jsc.rs", "generated_bindgen_bun_runtime.rs"].map(inDir);
    const types = resolve(cfg.typesDir, "Bindgen.d.ts");
    expect(edgeOutputs(n, cpp[0])).toEqual([...cpp, ...headers, ...rust, types].map(p => n.rel(p)).sort());
    expect(normalized(o.cppSources)).toEqual(cpp);
    expect(normalized(o.cppHeaders)).toEqual(headers);
    expect(normalized(o.rustInputs)).toEqual(rust);
    expect(o.generatedTypes).toEqual([types]);
    expect(normalized(o.all)).toEqual(normalized([...cpp, ...headers, ...rust, types]));
  });

  test.concurrent(
    "declares exactly the files bindgen.ts writes for the repo's .bind.ts files",
    async () => {
      using dir = tempDir("build-codegen-bindgen-generate", {});
      const c = configure(String(dir));
      const { cfg, n, o } = c;
      const bindgen = repoBindFiles(cfg);
      expect(bindgen).not.toBeEmpty();

      emitBindgen({ n, cfg, sources: sourceLists({ bindgen }), o });

      const script = resolve(cfg.cwd, "src", "codegen", "bindgen.ts");
      const typesDir = resolve(String(dir), "types");
      const schemas = n.edges.flatMap(edge => edge.vars.args.match(/--(sources|types-only)=[^\s'"]*/g) ?? []);
      expect(
        await bunRun([
          "run",
          script,
          ...new Set(schemas),
          `--codegen-path=${cfg.codegenDir}`,
          `--types-path=${typesDir}`,
        ]),
      ).toSpawn("");

      const written = readdirSync(cfg.codegenDir).sort();
      const declared = edgeOutputs(n, resolve(cfg.codegenDir, "GeneratedBindings+Tables.h"));
      expect(declared.filter(p => p !== n.rel(resolve(cfg.typesDir, "Bindgen.d.ts")))).toEqual(
        inCodegenDir(c, written),
      );
      expect(readdirSync(typesDir)).toEqual(["Bindgen.d.ts"]);
    },
    generatorTimeout,
  );
});

async function run(cwd: string, args: string[], env: Record<string, string> = {}) {
  await using proc = Bun.spawn({ cmd: [bunExe(), ...args], cwd, env: { ...bunEnv, ...env }, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const codegen = resolve(import.meta.dirname, "..", "..", "src", "codegen");
const generator = JSON.stringify(join(codegen, "generator.ts"));

describe.concurrent("generator.ts", () => {
  const options = `import { readOptions } from ${generator};
    console.log(JSON.stringify(readOptions({ outDir: "path", extra: "path?", name: "text", names: "list?", debug: "flag", files: "paths" })));`;
  const usage =
    "  hint: usage: a.ts --out-dir=<path> [--extra=<path>] --name=<text> [--names=<list>] [--debug] [<files>…]\n";

  test("reads what generate() passes", async () => {
    using dir = tempDir("build-generator-options", { "a.ts": options });
    const { cfg, n, o } = configure(String(dir));
    const given = { outDir: "out", extra: undefined, name: "a=b", names: ["c", "d"], debug: true };
    generate({ n, cfg, o }, { script: "a.ts", desc: "", outputs: ["out"], options: given, paths: ["e"] });
    const { args } = n.edges[0].vars;
    const { stdout } = await run(String(dir), args.slice(args.indexOf("a.ts")).replaceAll(/['"]/g, "").split(" "));
    expect(JSON.parse(stdout)).toEqual({ ...given, outDir: join(String(dir), "out"), files: [join(String(dir), "e")] });
  });

  test("makes paths absolute and has a value for what is left out", async () => {
    using dir = tempDir("build-generator-defaults", { "a.ts": options });
    const { stdout } = await run(String(dir), ["a.ts", "--out-dir=out", "--name=a"]);
    expect(JSON.parse(stdout)).toEqual({
      outDir: join(String(dir), "out"),
      name: "a",
      names: [],
      debug: false,
      files: [],
    });
  });

  test("refuses a missing option and an unknown one", async () => {
    using dir = tempDir("build-generator-usage", { "a.ts": options });
    const [missing, unknown] = await Promise.all([
      run(String(dir), ["a.ts", "--out-dir=out"]),
      run(String(dir), ["a.ts", "--out-dir=out", "--name=a", "--other"]),
    ]);
    expect(missing).toEqual({ stdout: "", stderr: `error: --name=<text> is missing\n${usage}`, exitCode: 1 });
    expect(unknown.stderr).toStartWith("error: Unknown option '--other'");
    expect(unknown.exitCode).toBe(1);
  });

  test("prints all of a long error", async () => {
    using dir = tempDir("build-generator-long-error", {
      "a.ts": `import { fail } from ${generator};
        fail({ format: () => Buffer.alloc(2_000_000, "line\\n").toString() + "last\\n" });`,
    });
    const { stderr, exitCode } = await run(String(dir), ["a.ts"]);
    expect([stderr.length, stderr.slice(-10)]).toEqual([2_000_005, "line\nlast\n"]);
    expect(exitCode).toBe(1);
  });

  const writes = `import { writeOutputs } from ${generator};
    const at = name => require("node:path").join(import.meta.dirname, "out", name);
    writeOutputs(new Map([[at("same"), "\\r\\na\\r\\nb\\n\\n"], [at("other"), "c"], [at("deep/bytes"), Buffer.from(" d ")]]));`;

  test("writes what differs", async () => {
    using dir = tempDir("build-generator-writes", { "a.ts": writes, "out/same": "a\nb\n", "out/other": "" });
    const at = (name: string) => join(String(dir), "out", name);
    utimesSync(at("same"), 1, 1);
    expect(await run(String(dir), ["a.ts"])).toEqual({ stdout: "", stderr: "", exitCode: 0 });
    expect(statSync(at("same")).mtimeMs).toBe(1000);
    expect([readFileSync(at("other"), "utf8"), readFileSync(at("deep/bytes"), "utf8")]).toEqual(["c\n", " d "]);
    expect(readdirSync(at("")).sort()).toEqual(["deep", "other", "same"]);
  });

  test("writes nothing unless the step declares these files", async () => {
    using dir = tempDir("build-generator-declared", { "a.ts": writes });
    const { cfg, n, o } = configure(String(dir));
    const at = (name: string) => join(String(dir), "out", name);
    const outputs = [at("same"), at("deep/bytes"), at("never")];
    generate({ n, cfg, o }, { script: join(String(dir), "a.ts"), desc: "", outputs, options: {} });
    n.writeFiles();
    expect(await run(String(dir), ["a.ts"], n.edges[0].env)).toEqual({
      stdout: "",
      stderr:
        "error: a.ts and the build disagree about its outputs\n" +
        `  not declared: ${at("other")}\n` +
        `  not generated: ${at("never")}\n` +
        "  hint: The step is in scripts/build/codegen.ts or scripts/build/aot.ts\n",
      exitCode: 1,
    });
    expect(readdirSync(String(dir)).sort()).toEqual(["a.ts", "generators"]);
  });
});

test("what an editor leaves in src/js is no built-in, as the steps do not know of it", () => {
  using dir = tempDir("build-hidden-files", {
    "node/a.ts": "",
    "node/.#a.ts": "",
    "node/.history/a.ts": "",
    "builtins/C.ts": "",
    "builtins/._C.ts": "",
    "ahead-of-time/builtins/.#D.ts": "",
  });
  expect(readdirRecursive(join(String(dir), "node"))).toEqual([join(String(dir), "node", "a.ts")]);
  expect([...builtinFunctionFiles(join(String(dir), "builtins")).keys()]).toEqual(["C.ts"]);
});

test.each([
  ["a;\nlet = = 1;", ["error: Unexpected =", "at src/js/a.ts:2:7"]],
  ["a;\n1 = 2;\nb;\n3 = 4;", ["at src/js/a.ts:2:1", "at src/js/a.ts:4:1"]],
])("errorIn() says what is wrong with %j, and where", (text, parts) => {
  let message = "";
  try {
    new Bun.Transpiler({ loader: "ts" }).transformSync(text);
  } catch (thrown) {
    message = errorIn("src/js/a.ts", thrown).format();
  }
  expect(parts.filter(part => !message.includes(part))).toEqual([]);
});

describe("bundleEach", () => {
  test("takes the text it is given, whether or not there is such a file", async () => {
    using dir = tempDir("build-bundle-each", { "a/same.ts": "disk();", "b/same.js": "disk();" });
    const names = ["a/same.ts", "b/same.js", "nowhere/same.ts", "c.d.e.ts"];
    const texts = new Map(names.map((name, i) => [name, `call(${i} as number, VALUE);`]));
    const bundled = await bundleEach(String(dir), texts, { define: { VALUE: "true" } });
    expect(Array.from(bundled, ([name, text]) => [name, text.replace(/^\/\/.*\n/, "")])).toEqual(
      names.map((name, i) => [name, `call(${i}, true);\n`]),
    );
  });

  test("puts no text into another", async () => {
    using dir = tempDir("build-bundle-each-import", {});
    const texts = new Map([
      ["a.ts", `import { b } from "./b.ts"; b();`],
      ["b.ts", `export function b() {}`],
    ]);
    await expect(bundleEach(String(dir), texts, {})).rejects.toThrow("a built-in cannot import");
  });

  test("refuses syntax that needs a helper of the bundler", async () => {
    using dir = tempDir("build-bundle-each-helper", {});
    const texts = new Map([["a.ts", `call(class { @decorator method() {} });`]]);
    await expect(bundleEach(String(dir), texts, {})).rejects.toThrow("needs a helper of the bundler");
  });
});

describe.concurrent("bake", () => {
  test("the runtimes are bundled after generated.ts is there, and the types need no bundle", () => {
    using dir = tempDir("build-bake-steps", {});
    const { cfg, n, o } = configure(String(dir));
    emitBake({ n, cfg, sources: sourceLists({ bakeRuntime: [] }), o });
    const protocol = resolve(cfg.cwd, "src", "runtime", "bake", "generated.ts");
    expect(n.target(protocol).outputs).toEqual([protocol]);
    expect(n.target(resolve(cfg.codegenDir, "bake.client.js")).inputs).toContain(protocol);
    expect(o.generatedTypes).toEqual([protocol]);
  });

  async function bake(files: Record<string, string>, options = ["--sources=src"]) {
    using dir = tempDir("build-bake", {
      "src/client/overlay.css": "a{color:red}",
      "src/hmr-runtime-client.ts": "console.log(config, OVERLAY_CSS);",
      "src/hmr-runtime-server.ts": "server_exports = { config };",
      "src/hmr-runtime-error.ts": "console.log(OVERLAY_CSS);",
      "out/.keep": "",
      ...files,
    });
    const sources = () => readdirSync(join(String(dir), "src"), { recursive: true }).sort();
    const before = sources();
    symlinkSync(join(String(dir), "src"), join(String(dir), "link"), "junction");
    // A file that comes and goes changes it.
    utimesSync(join(String(dir), "src"), 1, 1);
    const ran = await run(String(dir), [join(codegen, "bake-codegen.ts"), ...options, "--codegen-path=out"]);
    expect(sources()).toEqual(before);
    expect(statSync(join(String(dir), "src")).mtimeMs).toBe(1000);
    const written = readdirSync(join(String(dir), "out")).filter(name => name !== ".keep");
    const read = (name: string) => readFileSync(join(String(dir), "out", name), "utf8");
    return { ...ran, written: Object.fromEntries(written.map(name => [name, read(name)])) };
  }

  test("leaves the sources alone, and the escapes of the stylesheet", async () => {
    const css = String.raw`.w-1\/2{width:50%}.sm\:b:after{content:"\\"}`;
    const { stderr, exitCode, written } = await bake({ "src/client/overlay.css": css });
    expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(Object.keys(written).sort()).toEqual(["bake.client.js", "bake.error.js", "bake.server.js"]);
    let logged = "";
    new Function("console", written["bake.error.js"])({ log: (text: string) => (logged = text) });
    expect(logged.trim()).toBe(css);
  });

  test("writes the same by another name of the directory", async () => {
    const [direct, linked] = await Promise.all([
      bake({}, ["--sources=src", "--debug"]),
      bake({}, ["--sources=link", "--debug"]),
    ]);
    expect(linked).toEqual(direct);
    expect(direct.exitCode).toBe(0);
  });

  test("a debug build of each runtime defines DEBUG", async () => {
    // A checkout that was not built has no generated.ts.
    using copy = tempDir("build-bake-sources", {});
    for (const path of ["tsconfig.base.json", "src/runtime.js", "src/runtime.bun.js", "src/runtime/bake"]) {
      cpSync(join(codegen, "../..", path), join(String(copy), path), { recursive: true });
    }
    const sources = join(String(copy), "src/runtime/bake");
    const protocol = [join(codegen, "bake-protocol.ts"), "--input=dev_server/protocol.rs", "--output=generated.ts"];
    expect(await run(sources, protocol)).toMatchObject({ stderr: "", exitCode: 0 });

    const { stderr, exitCode, written } = await bake({}, [`--sources=${sources}`, "--debug"]);
    expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
    expect(Object.values(written).map(code => code.includes("globalThis.DEBUG ="))).toEqual([true, true, true]);
  });

  test("refuses a runtime that became a module", async () => {
    const { stderr, exitCode, written } = await bake({ "src/hmr-runtime-server.ts": "module.exports = 1;" });
    expect(stderr).toContain("but it exports default");
    expect({ exitCode, written }).toEqual({ exitCode: 1, written: {} });
  });

  test("prints each error once, with the runtimes that have it", async () => {
    const { stderr, exitCode } = await bake({
      "src/shared.ts": `import "./missing-shared";`,
      "src/hmr-runtime-client.ts": `import "./shared";`,
      "src/hmr-runtime-error.ts": `import "./shared";`,
      "src/hmr-runtime-server.ts": `import "./missing-server";`,
    });
    expect(stderr.split("\n").filter(line => /^(While|error:)/.test(line))).toEqual([
      "While bundling the client and error runtime of Bake:",
      `error: Could not resolve: "./missing-shared"`,
      "While bundling the server runtime of Bake:",
      `error: Could not resolve: "./missing-server"`,
    ]);
    expect(exitCode).toBe(1);
  });
});
