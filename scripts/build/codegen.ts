/**
 * Code generation.
 *
 * A generator is a script that reads its options with `readOptions()` and hands every file it makes to
 * `writeOutputs()` (src/codegen/generator.ts). Its step is one `generate()`, which says what a step has to declare.
 */

import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { root as sourcesRoot, type Sources } from "../glob-sources.ts";
import { builtinUsesJson, emitAotCodegen, type EngineSources } from "./aot.ts";
import { generateBuildOptionsRs } from "./buildOptionsRs.ts";
import { webkitVersionName, type CodegenFields } from "./config.ts";
import { BuildError, assert } from "./error.ts";
import type { Graph } from "./graph.ts";
import { generateJsonByteClass } from "./jsonByteClass.ts";
import { quote, quoteArgs, slash } from "./shell.ts";
import { generateXmlByteClass } from "./xmlByteClass.ts";

// The individual emit functions take these four params. Bundled to keep
// signatures short.
export interface Ctx {
  n: Graph;
  cfg: CodegenFields;
  sources: Sources;
  o: CodegenOutputs;
  /** The JavaScriptCore this graph builds against (deps/webkit.ts webkitEngineSources). Undefined: the graph has none (`mode: "codegen"`). */
  engine?: EngineSources | undefined;
}

/**
 * Read a package.json and return the node_modules/<dep> entries it installs.
 * Used as outputs of `bun install` — if any are missing, install re-runs.
 * The entry itself, not a file inside it: the build creates the parent directory
 * of every declared output before running the edge, and a pre-created
 * node_modules/<dep>/ directory is exactly what makes bun's isolated linker
 * skip the symlink it would have put there.
 */
function readPackageDeps(pkgDir: string): string[] {
  const pkgPath = resolve(pkgDir, "package.json");
  let pkg: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  try {
    pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as typeof pkg;
  } catch (cause) {
    throw new BuildError(`Could not parse package.json`, { file: pkgPath, cause });
  }
  const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
  const nodeModules = resolve(pkgDir, "node_modules");
  return Object.keys(deps).map(name => resolve(nodeModules, name));
}

// ───────────────────────────────────────────────────────────────────────────
// Rule registration
// ───────────────────────────────────────────────────────────────────────────

/** What `process.platform` and `process.arch` are in the Bun that is being built. */
export function codegenTarget(cfg: CodegenFields): { platform: string; arch: string } {
  const platform =
    cfg.abi === "android"
      ? "android"
      : cfg.os === "darwin"
        ? "darwin"
        : cfg.os === "windows"
          ? "win32"
          : cfg.os === "freebsd"
            ? "freebsd"
            : "linux";
  const arch = cfg.x64 ? "x64" : "arm64";
  return { platform, arch };
}

/** The arguments that make the command of a rule with `reportsReads`. */
export function reportingReads(cfg: Pick<CodegenFields, "host">, runtime: "bun" | "node"): string {
  const script = resolve(import.meta.dirname, "report-reads.ts");
  // A URL, or node takes `C:` for a scheme.
  return shJoin(cfg, [runtime === "node" ? `--import=${pathToFileURL(script).href}` : `--preload=${script}`]);
}

export function registerCodegenRules(n: Graph, cfg: CodegenFields): void {
  // Shell syntax: HOST platform, not target; these rules run on the host.
  const hostWin = cfg.host.os === "windows";
  const q = (p: string) => quote(p, hostWin);
  const bun = q(cfg.bun);
  const esbuild = q(cfg.esbuild);

  // `codegen` runs the script with cfg.jsRuntime, the runtime that runs
  // configure (node in CI, bun for `bun bd`). So its scripts must run
  // under both. `codegen_bun` is for the scripts that still need bun.
  const generator = { description: "gen $desc", cwd: "$cwd", reportsReads: true };
  const runtime = process.versions.bun === undefined ? "node" : "bun";
  n.rule("codegen", { command: `${cfg.jsRuntime} ${reportingReads(cfg, runtime)} $args`, ...generator });
  n.rule("codegen_bun", { command: `${bun} ${reportingReads(cfg, "bun")} $args`, ...generator });

  // npm's launcher on Windows is a batch file, which only cmd runs.
  n.rule("esbuild", {
    command: cfg.esbuild.endsWith(".cmd") ? `cmd /c "${esbuild} $args"` : `${esbuild} $args`,
    description: "esbuild $desc",
    cwd: "$cwd",
  });

  // bun install. Inputs: package.json + bun.lock. Outputs: a stamp, since
  // what an install changes is somewhere under node_modules/, plus each
  // node_modules/<dep> entry as IMPLICIT outputs (so deleting node_modules/
  // correctly retriggers install).
  //
  // CMake only tracked package.json as input; we add bun.lock so lockfile
  // version bumps actually reinstall.
  n.rule("bun_install", {
    command: `${bun} install --frozen-lockfile --no-summary`,
    description: "install $dir",
    cwd: "$dir",
    stamp: true,
    // bun install can be memory-hungry and grabs a lockfile; serialize.
    pool: "bun_install",
  });
  n.pool("bun_install", 1);

  // `--package-manager=npm` installs each package.json with `npm ci`.
  // npm-ci.ts writes package-lock.json from bun.lock for the duration of the
  // install and deletes it after. `npm ci` replaces node_modules, so a tree
  // that `bun install` wrote does not get in the way.
  if (cfg.npm !== undefined) {
    n.rule("npm_install", {
      command: `${cfg.jsRuntime} ${q(resolve(cfg.cwd, "scripts", "build", "npm-ci.ts"))} ${q(cfg.npm)} .`,
      description: "npm install $dir",
      cwd: "$dir",
      stamp: true,
      pool: "bun_install",
    });
  }
}

// ───────────────────────────────────────────────────────────────────────────
// Codegen step emitters
// ───────────────────────────────────────────────────────────────────────────

/**
 * All codegen outputs, grouped by consumer. Downstream phases (cpp compile,
 * rust build, link) add the appropriate group to their implicit inputs.
 */
export interface CodegenOutputs {
  /** All codegen outputs — use for phony target `codegen`. */
  all: string[];

  /**
   * The generated TypeScript a typecheck needs: phony target `generated-types`. The type declarations
   * `src/js/builtins.d.ts` references, in cfg.typesDir, and `src/runtime/bake/generated.ts`. Made from
   * source alone, so every profile's graph declares the same files (like a dep's `vendor/<name>/.ref`).
   */
  generatedTypes: string[];

  /**
   * Outputs a Rust crate reads (`include!`, `include_bytes!`), or needs to exist. The crates' edges are ordered
   * after all of them (rust.ts); which crate recompiles when one changes comes from rustc's dep-info.
   */
  rustInputs: string[];

  /** Generated .cpp files. Compiled alongside handwritten C++ in bun.ts. */
  cppSources: string[];

  /** Those of `cppSources` that are the table of built-ins. JavaScriptCore names its symbols, so WebKit's own programs link the objects too. */
  builtinTableSources: string[];

  /**
   * Generated headers that are #included by hand-written .cpp files.
   * The PCH order-depends on all of these, and cxx waits on PCH — so
   * they're guaranteed to exist before any compile. Depfile tracking
   * handles subsequent changes.
   */
  cppHeaders: string[];

  /**
   * ALL cpp-relevant codegen outputs — the union of cppHeaders and
   * cppSources. cxx compilation order-depends on THIS (not `all`): cxx
   * doesn't need bake.*.js, runtime.out.js, or any other rust-side embedded
   * outputs: those are inputs of the Rust crates, not of any C++ object.
   */
  cppAll: string[];

  /**
   * The InternalModuleRegistryConstants.S path — compiled via cc() in bun.ts
   * and linked alongside the C++ objects. Carries the concatenated JS module
   * sources as a `.incbin` of the sibling `.bin`.
   */
  internalModulesAsm: string;
  /** The `.incbin`'d blob — implicit input to the `.S` compile edge. */
  internalModulesBin: string;

  /** What src/builtin_sources/archive.S `.incbin`s. Undefined in a graph without an engine. */
  builtinSourcesArchive?: string;

  /** The bundled text of src/runtime.bun.js. */
  bundledHelpers: string;

  /**
   * Stamp output from `bun install` at repo root.
   * The esbuild tool and the cppbind lezer parser live here. Any
   * step that uses esbuild (or imports node_modules deps at configure
   * time) depends on this.
   */
  rootInstall: string;
}

/**
 * Emit all codegen steps. Returns grouped outputs for downstream wiring.
 *
 * Call after registerCodegenRules().
 */
export function emitCodegen(n: Graph, cfg: CodegenFields, sources: Sources, engine?: EngineSources): CodegenOutputs {
  // ─── Root install (provides esbuild + lezer-cpp for cppbind) ───
  const rootInstall = emitPackageInstall(n, cfg, cfg.cwd);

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
    rootInstall,
  };

  const ctx: Ctx = { n, cfg, sources, o, engine };

  // Configure-time write (not an edge — it's a constant manifest like
  // depVersionsHeader). bun_core `include!`s it, and bun_core/build.rs emits the
  // matching `rerun-if-changed`.
  const buildOptionsRs = generateBuildOptionsRs(n, cfg);
  o.all.push(buildOptionsRs);
  o.rustInputs.push(buildOptionsRs);

  // Same shape: the JSON byte-classification tables, consumed by both the
  // Highway kernel (.h) and the Rust scalar indexer (.rs).
  const jsonByteClass = generateJsonByteClass(n, cfg);
  o.all.push(jsonByteClass.h, jsonByteClass.rs);
  o.rustInputs.push(jsonByteClass.rs);
  o.cppHeaders.push(jsonByteClass.h);
  const xmlByteClass = generateXmlByteClass(n, cfg);
  o.all.push(xmlByteClass.h, xmlByteClass.rs);
  o.rustInputs.push(xmlByteClass.rs);
  o.cppHeaders.push(xmlByteClass.h);

  emitAotCodegen(ctx);
  emitBunError(ctx);
  emitStringMaps(ctx);
  emitRuntimeJs(ctx);
  emitNodeFallbacks(ctx);
  emitErrorCode(ctx);
  emitStaticTierSources(ctx);
  emitHostExports(ctx);
  emitCppBind(ctx);
  emitJsModules(ctx);
  emitBake(ctx);
  emitBindgen(ctx);
  emitObjectLuts(ctx);
  emitLintDocs(ctx);
  emitCompressedEmbeds(ctx);

  n.phony("codegen", o.all);
  n.phony("generated-types", o.generatedTypes);

  // Assemble cppAll — the cxx-relevant subset. See field docstring.
  o.cppAll = [...new Set([...o.cppHeaders, ...o.cppSources])];

  return o;
}

// ───────────────────────────────────────────────────────────────────────────
// Helpers
// ───────────────────────────────────────────────────────────────────────────

/**
 * Emit the install step for a package directory, with `cfg.packageManager`. Returns the stamp file
 * path — use it as an implicit input on anything that needs node_modules/.
 *
 * The stamp is the explicit output; each node_modules/<dep> entry is an
 * implicit output (so deleting node_modules/ correctly retriggers install).
 */
function emitPackageInstall(n: Graph, cfg: CodegenFields, pkgDir: string): string {
  const rule = cfg.packageManager === "npm" ? "npm_install" : "bun_install";
  const depPackageJsons = readPackageDeps(pkgDir);
  assert(depPackageJsons.length > 0, `package.json has no dependencies: ${pkgDir}/package.json`);

  const pkgJson = resolve(pkgDir, "package.json");
  const lockfile = resolve(pkgDir, "bun.lock");
  // bun.lock is optional (some packages might not have one yet), but if it
  // exists it MUST be an input — lockfile bumps reinstall.
  const inputs = [pkgJson];
  try {
    readFileSync(lockfile); // exists check
    inputs.push(lockfile);
  } catch {
    // no lockfile, that's fine
  }

  // Stamp lives in the build dir, not the package dir — keeps the source
  // tree clean and makes `rm -rf build/` fully reset install state.
  // Uniqueify by hashing the package dir path (multiple installs possible).
  const stampName = pkgDir.replace(/[^A-Za-z0-9]+/g, "_");
  const stamp = resolve(cfg.buildDir, "stamps", `install_${stampName}.stamp`);

  n.build({
    outputs: [stamp],
    implicitOutputs: depPackageJsons,
    rule,
    inputs,
    implicitInputs: rule === "npm_install" ? [resolve(cfg.cwd, "scripts", "build", "npm-ci.ts")] : [],
    vars: { dir: pkgDir },
  });

  return stamp;
}

interface Step {
  /** From the root of the repository. */
  script: string;
  /** It uses more of bun than node has. */
  needsBun?: true;
  desc: string;
  /** All of them: the script fails if it makes other files than these. */
  outputs: string[];
  /**
   * What another step writes, and the globs of what the script looks through, so that a new file is seen. A file that
   * it imports or reads by name is found out as it runs (report-reads.ts), unless a child process does the reading.
   */
  inputs?: string[];
  /** As `readOptions()` has them in the script. */
  options: Record<string, string | string[] | boolean | undefined>;
  paths?: string[];
  validations?: string[];
}

export function generate({ n, cfg, o }: Pick<Ctx, "n" | "cfg" | "o">, step: Step): void {
  const script = resolve(cfg.cwd, step.script);
  const flags = Object.entries(step.options).flatMap(([key, value]) => {
    const flag = `--${key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`;
    if (value === undefined || value === false || (value !== true && value.length === 0)) return [];
    return value === true ? flag : `${flag}=${[value].flat().join(",")}`;
  });
  const declared = n.file(
    resolve(cfg.buildDir, "generators", `${n.rel(step.outputs[0]!).replace(/[^A-Za-z0-9]+/g, "_")}.outputs`),
    step.outputs.map(output => `${output}\n`).join(""),
  );
  n.build({
    outputs: step.outputs,
    rule: step.needsBun ? "codegen_bun" : "codegen",
    inputs: [script, ...(step.paths ?? []), ...(step.inputs ?? [])],
    implicitInputs: [declared],
    validations: step.validations ?? [],
    env: { BUN_BUILD_OUTPUTS: declared },
    vars: { cwd: cfg.cwd, desc: step.desc, args: shJoin(cfg, [script, ...flags, ...(step.paths ?? [])]) },
  });
  o.all.push(...step.outputs);
}

/** What bun's bundler goes by for the files in `directory`. It reads them out of sight of report-reads.ts. */
function tsconfigs(cfg: CodegenFields, directory: string): string[] {
  return [resolve(directory, "tsconfig.json"), resolve(cfg.cwd, "tsconfig.base.json")];
}

/** The `.cpp` files, as a file that changes when one comes or goes. */
function cxxSourcesFile({ n, cfg, sources }: Ctx): string {
  return n.file(
    resolve(cfg.codegenDir, "cxx-sources.txt"),
    sources.cxx.map(p => `${slash(relative(sourcesRoot, p))}\n`).join(""),
  );
}

/** What a script needs to guard what `--trim` can remove. Without an engine nothing compiles the C++ it generates. */
function guards({ cfg, engine }: Ctx) {
  if (engine === undefined) return { inputs: [], options: {} };
  const builtinUses = builtinUsesJson(cfg);
  return { inputs: [builtinUses], options: { engineDirectory: engine.directory, builtinUses } };
}

/**
 * Quote args for a codegen rule command string, the way the HOST reads one.
 */
export function shJoin(cfg: Pick<CodegenFields, "host">, args: string[]): string {
  return quoteArgs(args, cfg.host.os === "windows");
}

// ───────────────────────────────────────────────────────────────────────────
// Individual step emitters
// ───────────────────────────────────────────────────────────────────────────

function emitBunError({ n, cfg, sources, o }: Ctx): void {
  const sourceDir = resolve(cfg.cwd, "packages", "bun-error");
  const installStamp = emitPackageInstall(n, cfg, sourceDir);

  const outDir = resolve(cfg.codegenDir, "bun-error");
  const outputs = [resolve(outDir, "index.js"), resolve(outDir, "bun-error.css")];

  n.build({
    outputs,
    rule: "esbuild",
    inputs: sources.bunError,
    // Install stamp as implicit — changing preact version re-bundles.
    // Root install as well (esbuild tool lives there).
    implicitInputs: [installStamp, o.rootInstall],
    vars: {
      cwd: sourceDir,
      desc: "bun-error",
      args: shJoin(cfg, [
        "index.tsx",
        "bun-error.css",
        `--outdir=${outDir}`,
        `--define:process.env.NODE_ENV="production"`,
        "--minify",
        "--bundle",
        "--platform=browser",
        "--format=esm",
        "--log-level=warning",
      ]),
    },
  });

  o.all.push(...outputs);
  o.rustInputs.push(...outputs);
}

/**
 * zstd-compressed twins of assets that Bun never executes or parses itself —
 * the shell completion scripts and the JS/CSS bundles that are only ever
 * shipped to a browser (dev-server client runtime, error overlay, error page).
 * Release builds embed these via `bun_zstd::embed_compressed!` and inflate on
 * first use instead of carrying the plain text in `.rodata`. Anything that runs
 * inside Bun (builtin modules, bake.server.js, FFI headers, …) stays as-is,
 * except text that only `bun lint`, `bun fmt`, `bun check` and a build with
 * `--aot` read.
 * Output: `<codegenDir>/compressed/<name>.zst`.
 */
function emitCompressedEmbeds(ctx: Ctx): void {
  const { cfg, o } = ctx;
  const assets: { inputs: string[]; name: string }[] = [
    // Repo files, named by repo-relative path.
    ...[
      "completions/bun.bash",
      "completions/bun.zsh",
      "completions/bun.fish",
      "src/runtime/bake/bun-framework-react/client.tsx",
      "src/runtime/bake/bun-bake-react/client.tsx",
      "src/lint/linter/config/oxlint_fields.txt",
      "src/lint/linter/config/presets.txt",
      "src/lint/linter/deprecated.txt",
      "src/lint/linter/schema/schemas.txt",
      "src/lint/oxlint_help.txt",
      "src/lint/oxlint_messages.txt",
      "src/lint/plugins/n/data_names.txt",
      "src/lint/plugins/n/es_syntax_names.txt",
      "src/sema/messages.txt",
      "src/lint/js_plugin/worker/eslint_patch.js",
      "src/aot/prelude/array-search.ts",
      "src/aot/prelude/array-sort.ts",
      "src/aot/prelude/decorators.ts",
      "src/aot/prelude/import-phases.ts",
      "src/aot/prelude/iterator-consumers.ts",
      "src/aot/prelude/rejected-imports.ts",
      "src/aot/prelude/test-files.ts",
      "src/aot/prelude/written-lists.ts",
    ].map(rel => ({ inputs: [resolve(cfg.cwd, rel)], name: rel })),
    // Codegen outputs (browser bundles, lint rule docs), named `codegen/<path in codegenDir>`.
    ...[
      "bake.client.js",
      "bake.error.js",
      "bun-error/index.js",
      "bun-error/bun-error.css",
      "node-fallbacks/react-refresh.js",
      LINT_DOCS,
    ].map(rel => ({ inputs: [resolve(cfg.codegenDir, rel)], name: `codegen/${rel}` })),
    // Files that are read together share a frame. The Rust side relies on the order.
    {
      name: "lint/plugin-host.js",
      inputs: ["paths.js", "ast.js", "scope.js", "processor.js", "eslint.js", "prettier.js", "main.js"].map(file =>
        resolve(cfg.cwd, "src/lint/js_plugin/worker", file),
      ),
    },
    {
      name: "lint/config-scripts.js",
      inputs: [
        "evaluate-start.js",
        "evaluate-describe.js",
        "evaluate-stand-ins.js",
        "evaluate-eslint.js",
        "evaluate-eslintrc.js",
        "fmt/evaluate-prettier.js",
        "fmt/tailwind.js",
      ].map(file => resolve(cfg.cwd, "src/lint/driver", file)),
    },
  ];
  for (const { inputs, name } of assets) {
    const output = resolve(cfg.codegenDir, "compressed", `${name}.zst`);
    generate(ctx, {
      script: "src/codegen/compress-embed.ts",
      desc: `compressed/${name}.zst`,
      outputs: [output],
      options: { output },
      paths: inputs,
    });
    // Debug reads the originals at runtime; only release embeds these.
    o.rustInputs.push(output);
  }
}

/** The text that `bun lint --rules` and `bun lint --explain` print. Written to `codegenDir`. */
const LINT_DOCS = "lint-rule-pages.txt";

function emitLintDocs(ctx: Ctx): void {
  const { cfg, sources, o } = ctx;
  const output = resolve(cfg.codegenDir, LINT_DOCS);
  generate(ctx, {
    script: "src/codegen/generate-lint-docs.ts",
    desc: LINT_DOCS,
    outputs: [output],
    inputs: sources.lintRuleDocs,
    options: { rules: resolve(cfg.cwd, "docs", "lint", "rules"), output },
  });
  o.rustInputs.push(output);
}

function emitRuntimeJs({ n, cfg, o }: Ctx): void {
  const src = resolve(cfg.cwd, "src", "runtime.bun.js");
  const out = o.bundledHelpers;

  n.build({
    outputs: [out],
    rule: "esbuild",
    inputs: [src],
    // runtime.bun.js re-exports it.
    implicitInputs: [resolve(cfg.cwd, "src", "runtime.js"), o.rootInstall],
    vars: {
      cwd: cfg.cwd,
      desc: "runtime.out.js",
      args: shJoin(cfg, [
        src,
        `--outfile=${out}`,
        `--define:process.env.NODE_ENV="production"`,
        "--target=esnext",
        "--bundle",
        "--format=esm",
        "--platform=node",
        "--minify",
        "--external:/bun:*",
        "--log-level=warning",
      ]),
    },
  });

  o.all.push(out);
  o.rustInputs.push(out);
}

function emitNodeFallbacks(ctx: Ctx): void {
  const { n, cfg, sources, o } = ctx;
  const sourceDir = resolve(cfg.cwd, "src", "node-fallbacks");
  const installStamp = emitPackageInstall(n, cfg, sourceDir);

  const outDir = resolve(cfg.codegenDir, "node-fallbacks");
  // Two outputs per source: the bundled `.js` (read at runtime by debug
  // builds) and its zstd-compressed `.js.zst` twin (embedded by release
  // builds — see src/resolver/node_fallbacks.rs).
  const jsOutputs = sources.nodeFallbacks.map(s => resolve(outDir, basename(s)));
  const outputs = [...jsOutputs, ...jsOutputs.map(o => `${o}.zst`), resolve(outDir, "react-refresh.js")];

  generate(ctx, {
    script: "src/node-fallbacks/build-fallbacks.ts",
    needsBun: true,
    desc: "node-fallbacks/*.js",
    outputs,
    inputs: [installStamp, resolve(sourceDir, "tsconfig.json")],
    options: { outputPath: outDir },
    paths: sources.nodeFallbacks,
  });

  o.rustInputs.push(...outputs);
}

/**
 * `*.string-map.ts` → length-bucketed lookup fns (`generate-string-map.ts`).
 * Output lands **in-tree** as `<dir>/<stem>.generated.rs` (checked in) so
 * plain `cargo check` / rust-analyzer work without `BUN_CODEGEN_DIR` or a
 * per-crate `build.rs`. The `.string-map.ts` is the source of truth; the
 * `.generated.rs` is a deterministic artifact. A stale checked-in copy is
 * regenerated and pushed back to the PR by the autofix workflow
 * (.github/workflows/format.yml runs `codegen:string-maps` with the
 * formatters); `bun run codegen:verify` is the local equivalent.
 */
function emitStringMaps(ctx: Ctx): void {
  for (const input of ctx.sources.stringMaps) {
    // `src/js_parser/defines_table.string-map.ts` → `src/js_parser/defines_table.generated.rs`
    const stem = basename(input, ".string-map.ts");
    const output = resolve(dirname(input), `${stem}.generated.rs`);
    generate(ctx, {
      script: "src/codegen/generate-string-map.ts",
      desc: `string-map ${stem}`,
      outputs: [output],
      inputs: [input],
      options: { input, output },
    });
    ctx.o.rustInputs.push(output);
  }
}

function emitErrorCode(ctx: Ctx): void {
  const { cfg, o } = ctx;
  const headers = [resolve(cfg.codegenDir, "ErrorCode+List.h"), resolve(cfg.codegenDir, "ErrorCode+Data.h")];
  const rust = resolve(cfg.codegenDir, "ErrorCode.generated.rs");
  const types = resolve(cfg.typesDir, "ErrorCode.d.ts");

  generate(ctx, {
    script: "src/codegen/generate-node-errors.ts",
    desc: "ErrorCode+*.h",
    outputs: [...headers, rust, types],
    options: { codegenPath: cfg.codegenDir, typesPath: cfg.typesDir },
  });

  o.generatedTypes.push(types);
  o.rustInputs.push(rust);
  o.cppHeaders.push(...headers);
}

function emitStaticTierSources(ctx: Ctx): void {
  const { n, cfg, sources, o } = ctx;
  const output = resolve(cfg.codegenDir, "StaticTierSources.h");
  const list = n.file(resolve(cfg.buildDir, "generators", "static-tier-sources.txt"), sources.staticTier.join("\n"));

  generate(ctx, {
    script: "src/codegen/generate-static-tier-sources.ts",
    desc: "StaticTierSources.h",
    outputs: [output],
    inputs: [list, ...sources.staticTier],
    options: { output, list },
  });

  o.cppHeaders.push(output);
}

function emitHostExports(ctx: Ctx): void {
  const { cfg, sources, o } = ctx;
  const output = resolve(cfg.codegenDir, "generated_host_exports.rs");
  const scanned = ["runtime", "jsc", "http_jsc"].map(crate => resolve(cfg.cwd, "src", crate) + sep);

  generate(ctx, {
    script: "src/codegen/generate-host-exports.ts",
    desc: "generated_host_exports.rs",
    outputs: [output],
    inputs: sources.rust.filter(path => path.endsWith(".rs") && scanned.some(dir => path.startsWith(dir))),
    options: { output },
  });

  o.rustInputs.push(output);
}

function emitCppBind(ctx: Ctx): void {
  const { cfg, o } = ctx;
  const output = resolve(cfg.codegenDir, "cpp.rs");
  // The files to look through for [[ZIG_EXPORT]].
  const list = cxxSourcesFile(ctx);

  generate(ctx, {
    script: "src/codegen/cppbind.ts",
    desc: "cpp.rs (cppbind)",
    outputs: [output],
    // The install has @lezer/cpp.
    inputs: [list, o.rootInstall],
    options: { sources: list, output },
  });

  o.rustInputs.push(output);
}

function emitJsModules(ctx: Ctx): void {
  const { cfg, sources, o } = ctx;
  const inCodegenDir = (names: string[]) => names.map(name => resolve(cfg.codegenDir, name));
  const cpp = resolve(cfg.codegenDir, "WebCoreJSBuiltins.cpp");
  const headers = inCodegenDir([
    "BuiltinModuleKeys.h",
    "BunBuiltinNames+extras.h",
    "GeneratedJS2Native.h",
    "InternalModuleRegistry+createInternalModuleById.h",
    "InternalModuleRegistry+enum.h",
    "InternalModuleRegistry+numberOfModules.h",
    "InternalModuleRegistryConstants.h",
    "JSClasses+enum.h",
    "NativeModuleImpl.h",
    "SyntheticModuleType.h",
    "WebCoreJSBuiltins.h",
  ]);
  const jsDir = resolve(sourcesRoot, "src", "js");
  const js = sources.js.map(path => slash(relative(jsDir, path))).filter(path => !path.endsWith(".d.ts"));
  const rust = inCodegenDir([
    "generated_builtin_module_key_index.rs",
    "generated_resolved_source_tag.rs",
    ...js.filter(path => /^eval\/[^/]*\.ts$/.test(path)),
  ]);
  // What a debug build loads (BUN_DYNAMIC_JS_LOAD_PATH). internal-module-registry-scanner.ts says what is a module.
  const modulesPath = resolve(cfg.buildDir, "js");
  const modules = new Set(
    js
      .map(path => path.replace(/^ahead-of-time\//, ""))
      .filter(path => /^(bun|node|thirdparty|internal)\//.test(path) || path === "internal-for-testing.ts")
      .map(path => resolve(modulesPath, path.replace(/\.ts$/, ".js"))),
  );
  const types = [resolve(cfg.typesDir, "generated.d.ts"), resolve(cfg.typesDir, "WebCoreJSBuiltins.d.ts")];
  const guarded = guards(ctx);

  generate(ctx, {
    script: "src/codegen/bundle-modules.ts",
    needsBun: true,
    desc: "JS modules (bundle-modules)",
    outputs: [cpp, ...headers, ...rust, o.internalModulesAsm, o.internalModulesBin, ...modules, ...types],
    inputs: [
      ...sources.js,
      ...sources.aotPrelude,
      ...tsconfigs(cfg, jsDir),
      // WebCoreJSBuiltins.d.ts has their names.
      cxxSourcesFile(ctx),
      ...guarded.inputs,
    ],
    options: {
      debug: cfg.debug,
      ...codegenTarget(cfg),
      codegenPath: cfg.codegenDir,
      typesPath: cfg.typesDir,
      modulesPath,
      typesOnly: typesOnlySchemas(cfg, sources),
      webkitVersion: webkitVersionName(cfg.webkitVersion),
      ...guarded.options,
    },
  });

  o.generatedTypes.push(...types);
  o.rustInputs.push(...rust);
  o.cppSources.push(cpp);
  o.cppHeaders.push(...headers);
}

/** Exported for test/internal/build-codegen-declared-outputs.test.ts. */
export function emitBake(ctx: Ctx): void {
  const { cfg, sources, o } = ctx;
  const bake = resolve(cfg.cwd, "src", "runtime", "bake");

  // Beside the sources that import it. It is the same in every profile, like the declarations in cfg.typesDir.
  const protocol = resolve(bake, "generated.ts");
  generate(ctx, {
    script: "src/codegen/bake-protocol.ts",
    desc: "bake/generated.ts",
    outputs: [protocol],
    options: { input: resolve(bake, "dev_server", "protocol.rs"), output: protocol },
  });
  o.generatedTypes.push(protocol);

  const outputs = ["client", "server", "error"].map(runtime => resolve(cfg.codegenDir, `bake.${runtime}.js`));
  generate(ctx, {
    script: "src/codegen/bake-codegen.ts",
    needsBun: true,
    desc: "bake.{client,server,error}.js",
    outputs,
    inputs: [protocol, ...sources.bakeRuntime, ...tsconfigs(cfg, bake), resolve(bake, "package.json")],
    options: { sources: bake, codegenPath: cfg.codegenDir, debug: cfg.debug },
  });
  // Debug reads these at runtime; release embeds them.
  o.rustInputs.push(...outputs);
}

/** A `*_test.bind.ts` binds what exists for tests. Only a build where Rust has `debug_assertions` has it, and none ships. */
function isCompiled(cfg: CodegenFields, src: string): boolean {
  return cfg.debug || cfg.assertions || !src.endsWith("_test.bind.ts");
}

export function typesOnlySchemas(cfg: CodegenFields, sources: Sources): string[] {
  return sources.bindgen.filter(src => !isCompiled(cfg, src)).map(src => basename(src));
}

/** Exported for test/internal/build-codegen-declared-outputs.test.ts. */
export function emitBindgen(ctx: Ctx): void {
  const { cfg, sources, o } = ctx;
  const crates = new Map(sources.bindgen.map(src => [src, crateOf(src)]));
  const compiled = sources.bindgen.filter(src => isCompiled(cfg, src));

  // What bindgen.ts writes follows from the names and places of its inputs alone.
  const outputNames = compiled.map(src => `Generated${pascalCase(basename(src, ".bind.ts"))}`);
  outputNames.forEach((name, i) => {
    const first = outputNames.indexOf(name);
    if (first !== i) throw new BuildError(`${compiled[first]} and ${compiled[i]} both generate ${name}.h`);
  });
  const cpp = outputNames.map(name => resolve(cfg.codegenDir, `${name}.cpp`));
  const headers = [
    ...outputNames.map(name => resolve(cfg.codegenDir, `${name}.h`)),
    resolve(cfg.codegenDir, "GeneratedBindings+Tables.h"),
    resolve(cfg.codegenDir, "GeneratedBindings+Counts.h"),
    resolve(cfg.codegenDir, "GeneratedBindings+Classes.h"),
  ];
  const rust = [...new Set(compiled.map(src => crates.get(src)))].map(crate =>
    resolve(cfg.codegenDir, `generated_bindgen_${crate}.rs`),
  );
  const types = resolve(cfg.typesDir, "Bindgen.d.ts");

  const guarded = guards(ctx);

  generate(ctx, {
    script: "src/codegen/bindgen.ts",
    desc: ".bind.ts → Generated*.{cpp,h}, generated_bindgen_*.rs",
    outputs: [...cpp, ...headers, ...rust, types],
    inputs: guarded.inputs,
    options: {
      // Every schema: build/types is shared by every profile, so Bindgen.d.ts describes them all.
      sources: sources.bindgen.map(src => `${crates.get(src)}=${src}`),
      typesOnly: typesOnlySchemas(cfg, sources),
      codegenPath: cfg.codegenDir,
      typesPath: cfg.typesDir,
      ...guarded.options,
    },
  });

  o.generatedTypes.push(types);
  o.rustInputs.push(...rust);
  o.cppSources.push(...cpp);
  o.cppHeaders.push(...headers);
}

/** `node_os` → `NodeOs`. A copy of `pascalCase()` in src/codegen/bindgen-lib-internal.ts, which node warns about importing here (MODULE_TYPELESS_PACKAGE_JSON). build-codegen-declared-outputs.test.ts holds the two together. */
function pascalCase(s: string): string {
  return s
    .split(/[^A-Za-z0-9]+/)
    .filter(part => part.length > 0)
    .map(part => part[0]!.toUpperCase() + part.slice(1))
    .join("");
}

/** The Cargo package whose directory contains `file`. */
export function crateOf(file: string): string {
  for (let dir = dirname(file); dir !== dirname(dir); dir = dirname(dir)) {
    const manifest = resolve(dir, "Cargo.toml");
    if (!existsSync(manifest)) continue;
    const name = /^\s*name\s*=\s*"([^"]+)"/m.exec(readFileSync(manifest, "utf8"));
    if (name) return name[1]!;
  }
  throw new BuildError(`${file} is not inside a Cargo package`);
}

/** The `@begin XXXTable ... @end` blocks of a source file → JSC HashTableValue arrays. */
function emitObjectLuts(ctx: Ctx): void {
  const { cfg, o } = ctx;
  for (const source of [
    "bindings/BunObject.cpp",
    "bindings/ZigGlobalObject.lut.txt",
    "bindings/JSBuffer.cpp",
    "bindings/BunProcess.cpp",
    "bindings/ProcessBindingBuffer.cpp",
    "bindings/ProcessBindingConstants.cpp",
    "bindings/ProcessBindingFs.cpp",
    "bindings/ProcessBindingNatives.cpp",
    "bindings/ProcessBindingHTTPParser.cpp",
    "modules/NodeModuleModule.cpp",
  ]) {
    const input = resolve(cfg.cwd, "src", "jsc", source);
    const output = resolve(cfg.codegenDir, basename(source).replace(/\..*/, ".lut.h"));
    generate(ctx, {
      script: "src/codegen/create-hash-table.ts",
      desc: basename(output),
      outputs: [output],
      inputs: [input],
      options: { input, output, platform: codegenTarget(cfg).platform },
    });
    o.cppHeaders.push(output);
  }
}
