/**
 * Configure: resolve config → make the build graph.
 */

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { isBuildkite } from "../buildkite.ts";
import { type Sources, globAllSources } from "../glob-sources.ts";
import { type BunOutput, bunExeName, emitBun, shouldStrip } from "./bun.ts";
import { generateCargoConfig } from "./cargo-config.ts";
import { emitCodegen, registerCodegenRules } from "./codegen.ts";
import {
  type CodegenConfig,
  type Config,
  type JsToolchain,
  type Mode,
  type OS,
  type PackageManager,
  type PartialConfig,
  type Toolchain,
  detectHost,
  findRepoRoot,
  formatConfig,
  linkNdkRuntimesIntoClang,
  resolveCodegenConfig,
  resolveConfig,
} from "./config.ts";
import { BuildError, describeError } from "./error.ts";
import { orderFilePath, usesOrderFile } from "./flags.ts";
import { Graph } from "./graph.ts";
import { ensureMacosSdk } from "./macos-sdk.ts";
import { getProfile } from "./profiles.ts";
import { registerAllRules } from "./rules.ts";
import { quote } from "./shell.ts";
import {
  checkImageTools,
  findBun,
  findCargo,
  findMsvcLinker,
  findNpm,
  findSystemTool,
  resolveLlvmToolchain,
  toolIdentities,
} from "./tools.ts";
import { ensureWindowsSysroot } from "./winsysroot.ts";
import { checkWorkarounds } from "./workarounds.ts";

/** The JavaScript tools: what the code generators run with, and all that `mode: "codegen"` looks for. */
export function resolveJsToolchain(packageManager: PackageManager = "bun"): JsToolchain {
  const host = detectHost();
  const repoRoot = findRepoRoot();

  // esbuild — comes from the root install. Path is deterministic.
  // If not present, the first codegen build will fail with a clear error
  // (and the build itself runs the install first via the root install
  // stamp, so this path will exist by the time esbuild rules fire).
  // On Windows, bun writes `.bin/esbuild.exe` and npm writes `.bin/esbuild.cmd`.
  const windowsBin = packageManager === "npm" ? "esbuild.cmd" : "esbuild.exe";
  const esbuild = resolve(repoRoot, "node_modules", ".bin", host.os === "windows" ? windowsBin : "esbuild");

  const bun = findBun(host.os);
  const npm = packageManager === "npm" ? findNpm() : undefined;

  // jsRuntime: shell-ready prefix for running .ts subprocesses. Propagate
  // whatever's running us — if node, the strip-types flag comes along; if
  // bun, it's just the path. process.versions.bun distinguishes (undefined
  // in node). Pre-quoted so rule commands can splice it directly.
  //
  // The codegen scripts are ES modules under the root package.json, which
  // has no "type" field. Node detects the module syntax and prints
  // MODULE_TYPELESS_PACKAGE_JSON once per process, so the flag hides it.
  //
  // A codegen script that a module can also import runs its command line
  // only when import.meta.main is true. Node 24.2 added import.meta.main.
  // Before that it is undefined, and the script would write nothing. CI
  // installs Node 26 (scripts/build/ci-images/spec.ts), so the minimum is 25.
  if (process.versions.bun === undefined) {
    const major = Number(process.versions.node.split(".")[0]);
    if (major < 25) {
      throw new BuildError(`Node ${process.versions.node} cannot run the codegen scripts`, {
        hint: "Install Node 25 or later, or run the build with bun.",
      });
    }
  }
  const q = (p: string) => quote(p, host.os === "windows");
  const jsRuntime =
    process.versions.bun !== undefined
      ? q(process.execPath)
      : `${q(process.execPath)} --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON`;

  return { bun, npm, jsRuntime, esbuild };
}

/**
 * Full toolchain discovery. Returns absolute paths to all required tools.
 *
 * `targetOs` (defaults to the host) decides which tool family is resolved —
 * a windows target needs the MSVC-style drivers (clang-cl, llvm-lib,
 * lld-link, llvm-rc) even from a linux/macOS host.
 *
 * Throws BuildError with a hint if a required tool is missing. Optional
 * tools (ccache, cmake) become `undefined`, and so does cargo, which rust.ts asks for.
 */
export function resolveToolchain(targetOs?: OS, packageManager: PackageManager = "bun"): Toolchain {
  const host = detectHost();
  const llvm = resolveLlvmToolchain(host.os, host.arch, targetOs ?? host.os);

  const rust = findCargo(host.os);

  // Windows: MSVC link.exe path (to prevent Git Bash's /usr/bin/link
  // shadowing). Only needed when cargo builds with the msvc target.
  const msvcLinker = host.os === "windows" ? findMsvcLinker(host.arch) : undefined;

  return {
    ...llvm,
    ...resolveJsToolchain(packageManager),
    cmake: findSystemTool("cmake"),
    cargo: rust?.cargo,
    cargoHome: rust?.cargoHome,
    rustupHome: rust?.rustupHome,
    msvcLinker,
  };
}

export interface ConfigureResult {
  graph: Graph;
  output: BunOutput;
  /** The graph again, for what the files it follows from now hold (`Graph.followsFrom`). */
  again(): Graph;
  /** Env vars to run the graph's commands with. */
  env: Record<string, string>;
  /** Final executable name (e.g. "bun-debug"). For status messages. */
  exe: string;
}

/** What the user asked for, *before* profile expansion. */
export interface ConfigureInput {
  /** Profile name to resolve via getProfile(). */
  profile: string;
  /** Explicit CLI overrides layered on top of the profile. */
  overrides?: PartialConfig;
}

/**
 * ccache environment to set for compile commands. Points ccache into
 * cfg.cacheDir (machine-shared locally, per-build in CI — see resolveConfig).
 */
function ccacheEnv(cfg: Config): Record<string, string> {
  if (cfg.ccache === undefined) return {};
  const env: Record<string, string> = {
    CCACHE_DIR: resolve(cfg.cacheDir, "ccache"),
    // basedir + nohashdir: relativize paths in cache keys so the same
    // source at different checkout locations shares cache entries.
    CCACHE_BASEDIR: cfg.cwd,
    CCACHE_NOHASHDIR: "1",
    // Copy-on-write for cache entries — near-free on btrfs/APFS/ReFS.
    CCACHE_FILECLONE: "1",
    CCACHE_PCH_EXTERNAL_CHECKSUM: "1",
    CCACHE_STATSLOG: resolve(cfg.buildDir, "ccache.log"),
  };
  if (!cfg.ci) {
    env.CCACHE_MAXSIZE = "100G";
    // Sloppiness: ignore differences that don't affect output. pch_defines:
    // PCH can change without the includer's -D list changing. time_macros:
    // __TIME__ differs every build. random_seed: -frandom-seed=0 is in our
    // flags but ccache doesn't know that. clang_index_store: clangd state.
    env.CCACHE_SLOPPINESS = "pch_defines,time_macros,locale,random_seed,clang_index_store,gcno_cwd";
  }
  return env;
}

/** Expand profile → PartialConfig. Overrides win. */
function partialOf(input: ConfigureInput): PartialConfig {
  return { ...getProfile(input.profile), ...input.overrides };
}

/** The mode an input asks for. `codegen` is configured by configureCodegen(), `full` by configure(). */
export function modeOf(input: ConfigureInput): Mode {
  const mode = partialOf(input).mode ?? "full";
  if (mode !== "full" && mode !== "codegen") {
    throw new BuildError(`Unknown mode: "${mode}"`, { hint: "Modes: full, codegen" });
  }
  return mode;
}

/** The Config an input stands for. Writes and fetches nothing: for configure, and for what only needs to find a build directory. */
export function configOf(input: ConfigureInput): { cfg: Config; toolchain: Toolchain } {
  const partial = partialOf(input);
  const toolchain = resolveToolchain(partial.os, partial.packageManager);
  return { cfg: resolveConfig(partial, toolchain), toolchain };
}

/** configOf() for `mode: "codegen"`: looks for the JavaScript tools only. */
export function codegenConfigOf(input: ConfigureInput): CodegenConfig {
  const partial = partialOf(input);
  return resolveCodegenConfig(partial, resolveJsToolchain(partial.packageManager));
}

/** BUN_BUILD_TRACE=1 prints how far into configure each step ended. */
function tracer(): (label: string) => void {
  if (process.env.BUN_BUILD_TRACE !== "1") return () => {};
  return label => process.stderr.write(`  ${label}: ${Math.round(performance.now())}ms\n`);
}

/**
 * configure() for `mode: "codegen"`: a graph of the code generators alone, whose default target is `codegen`.
 * Looks for bun and the root install's esbuild, and for no compiler, linker, cmake or cargo; writes no
 * `.cargo/config.toml` and fetches no SDK or sysroot. It has a build directory of its own (`build/debug-codegen`);
 * the type declarations go to `cfg.typesDir`, which every build directory shares. The steps that read the engine's
 * files (aot.ts: the IR schema, the table of built-ins, the archive of Bun's own sources) are not in this graph.
 */
export function configureCodegen(cfg: CodegenConfig): Graph {
  const mark = tracer();
  const sources = globAllSources();
  mark("globAllSources");

  const n = new Graph({ buildDir: cfg.buildDir });
  registerCodegenRules(n, cfg);
  emitCodegen(n, cfg, sources);
  mark("emitCodegen");
  n.default(["codegen"]);
  return n;
}

/** Put in place what the toolchain reads and no edge writes. Returns the configuration to build with. */
export async function provision(cfg: Config): Promise<Config> {
  // CI fetches a missing MSVC CRT + Windows SDK splat into the per-build cache; local builds require a provisioned
  // one (the fetch would be a surprise multi-GB download) and only get the case-alias fixup + completeness check.
  if (cfg.windows && cfg.host.os !== "windows") await ensureWindowsSysroot(cfg);

  if (cfg.androidNdkRuntimeDir !== undefined) {
    linkNdkRuntimesIntoClang(cfg.cc, cfg.androidNdkRuntimeDir, cfg.crossTarget!);
  }

  try {
    await ensureMacosSdk(cfg);
  } catch (error) {
    if (cfg.osxInstalledSysroot === undefined) throw error;
    process.stderr.write(
      `${describeError(error)}\nnote: building with ${cfg.osxInstalledSysroot}. The link warns about SDK versions. ` +
        `MACOS_SDK_PATH=<that path> stops the attempts.\n`,
    );
    return { ...cfg, osxSysroot: cfg.osxInstalledSysroot };
  }
  return cfg;
}

/** What `configOf()` resolved, checked and turned into the graph. It writes nothing: `Graph.writeFiles()` does. */
export function configure(cfg: Config, toolchain: Toolchain): ConfigureResult {
  const mark = tracer();
  mark("resolveConfig");

  // Not cfg.ci or cfg.buildkite: those are what a ci-* profile asks for, and a
  // developer can build one (`bun run build:ci`) on a machine that is no image.
  if (isBuildkite) {
    checkImageTools(toolchain);
  }

  checkWorkarounds(cfg);

  const identities = toolIdentities(cfg);
  mark("toolIdentities");

  // Glob all source lists — one pass, consistent filesystem snapshot.
  const sources = globAllSources();
  mark("globAllSources");

  const emit = () => emitGraph(cfg, sources, identities, mark);
  return { ...emit(), again: () => emit().graph, env: ccacheEnv(cfg), exe: exeOf(cfg) };
}

/** For a build that compiles the engine. One that unpacks it runs none of its generators. */
export function checkEngineGenerators(tools: string[]): void {
  for (const tool of tools) {
    if (findSystemTool(tool) === undefined) {
      throw new BuildError(`${tool} not found in PATH`, {
        hint: "This build compiles JavaScriptCore, whose code generators need it",
      });
    }
  }
}

const exeOf = (cfg: Config): string => bunExeName(cfg) + (shouldStrip(cfg) ? " → bun (stripped)" : "");

/** The files that change when the options do, or what is compiled and how. */
export const summaryFiles = (cfg: Config) => ({
  options: resolve(cfg.buildDir, ".configured"),
  compileCommands: resolve(cfg.buildDir, "compile_commands.json"),
});

function emitGraph(
  cfg: Config,
  sources: Sources,
  identities: ReturnType<typeof toolIdentities>,
  mark: (label: string) => void,
): Pick<ConfigureResult, "graph" | "output"> {
  const n = new Graph({ buildDir: cfg.buildDir });
  registerAllRules(n, cfg);
  for (const identity of identities) n.file(...identity);
  // The per-target `linker = ` (the discovered clang++ from `tools.ts`), so a contributor running `cargo`
  // directly / rust-analyzer use the same toolchain our build does.
  generateCargoConfig(n, cfg);
  const output = emitBun(n, cfg, sources);
  mark("emitBun");

  // Default targets: the `bun` phony (or stripped file); the smoke test
  // rides along as a validation of the link.
  // Release builds produce both bun-profile and stripped bun; `bun` is the
  // stripped one. Debug produces bun-debug; `bun` is a phony pointing at it.
  // dsym: darwin release only — pulled into defaults since nothing else
  // builds it (no other node depends on it, and unlike cmake's POST_BUILD it doesn't
  // auto-trigger).
  const targets = [output.strippedExe !== undefined ? n.rel(output.strippedExe) : "bun"];
  if (output.dsym !== undefined) targets.push(n.rel(output.dsym));
  // No lane runs the tests for Android or FreeBSD, and each program is another link of the whole engine.
  if (cfg.ci && !cfg.freebsd && cfg.abi !== "android") {
    targets.push("engine-test-programs", ...(cfg.vendoredJsc ? ["testFFI"] : []));
  }
  if (cfg.ci && cfg.vendoredJsc) targets.push("engine-manifest.json");
  n.default(targets);

  // Seed an empty symbol ordering file so the link flag always points at
  // something. Every linker treats an empty file as a no-op, which is the
  // unordered link; `bun run orderfile` overwrites it and the build relinks
  // (linkDepends lists it). Never clobber an existing one — that would throw
  // away the file CI just inherited.
  if (usesOrderFile(cfg) && !existsSync(orderFilePath(cfg))) {
    n.file(orderFilePath(cfg), "# no order file yet — an empty file is a no-op for the linker\n");
  }

  n.file(summaryFiles(cfg).options, stripVTControlCharacters(formatConfig(cfg, exeOf(cfg))));
  n.file(summaryFiles(cfg).compileCommands, n.compileCommandsJson());
  mark("compileCommands");

  return { graph: n, output };
}
