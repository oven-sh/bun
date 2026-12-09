"use on demand";
import { type Bytes, NOTHING, isText } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { Ptr } from "../../rust/pointers.ts";
import { Searcher } from "../../rust/texts.ts";
import { Vec, only } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import { Ordered, Relaxed, letters, u64 } from "dough";
import type { Log } from "../ast/index.ts";
import { ENABLE_LOGS } from "../bun-core/env.ts";
import { SIGNAL_CODE_DEFAULT, type SignalCode } from "../bun-core/global.ts";
import { ArrayHashMap, AutoContext } from "../collections/array-hash-map.ts";
import { DotEnvBehavior } from "../dotenv/env-loader.ts";
import type { AotOptions } from "./aot-options.ts";
import { type BundlePackage, Format, WindowsOptions } from "./bundle-enums.ts";
import { CodeCoverageOptions } from "./code-coverage-options.ts";
import { CompileTarget } from "./compile-target.ts";
import { GlobalCache } from "./global-cache.ts";
import type { OfflineMode } from "./offline-mode.ts";
import { type BunInstall, TransformOptions } from "./schema.ts";
import { TrimRequest } from "./trim.ts";

export class ToAssetNamingOfBundlerOptions extends Ptr<Bytes> {
  constructor(private readonly it: Pinned<BundlerOptions>) {
    super();
  }

  get(): Bytes {
    return this.it.assetNaming;
  }

  set(x: Bytes): void {
    this.it.assetNaming = x;
  }
}

export class ToChunkNamingOfBundlerOptions extends Ptr<Bytes> {
  constructor(private readonly it: Pinned<BundlerOptions>) {
    super();
  }

  get(): Bytes {
    return this.it.chunkNaming;
  }

  set(x: Bytes): void {
    this.it.chunkNaming = x;
  }
}

export class ToEntryNamingOfBundlerOptions extends Ptr<Bytes> {
  constructor(private readonly it: Pinned<BundlerOptions>) {
    super();
  }

  get(): Bytes {
    return this.it.entryNaming;
  }

  set(x: Bytes): void {
    this.it.entryNaming = x;
  }
}

export class ContextData {
  constructor(
    public startTime: Wide,
    readonly args: Inline<Pinned<TransformOptions>>,
    /**
     * Raw pointer (not `&mut`) so `Default` works and so the
     * process-global `CONTEXT_DATA` static can be zero-initialized before
     * `createContextData()` writes the real `&mut Log` into it.
     */
    public log: Log | null,
    readonly positionals: Inline<Pinned<Vec<Bytes>>>,
    readonly passthrough: Inline<Pinned<Vec<Bytes>>>,
    public install: Pinned<BunInstall> | null,
    readonly debug: Inline<Pinned<DebugOptions>>,
    readonly testOptions: Inline<Pinned<TestOptions>>,
    readonly bundlerOptions: Inline<Pinned<BundlerOptions>>,
    readonly runtimeOptions: Inline<Pinned<RuntimeOptions>>,
    readonly filters: Inline<Pinned<Vec<Bytes>>>,
    public workspaces: boolean,
    public ifPresent: boolean,
    public parallel: boolean,
    public sequential: boolean,
    public noExitOnError: boolean,
    readonly preloads: Inline<Pinned<Vec<Bytes>>>,
    public hasLoadedGlobalConfig: boolean,
    /** Where the process started, if a relative `--cwd` changed its directory. Parsing the same arguments again gives the same result only from here. */
    public originalCwd: Bytes | null,
  ) {}

  static default(): ContextData {
    "use inline";
    return new ContextData(
      /* startTime */ new Wide(0n, 0n),
      /* args */ TransformOptions.default().moved(),
      /* log */ null,
      /* positionals */ new Vec<Bytes>(),
      /* passthrough */ new Vec<Bytes>(),
      /* install */ null,
      DebugOptions.default().moved(),
      TestOptions.default().moved(),
      BundlerOptions.default().moved(),
      RuntimeOptions.default().moved(),
      /* filters */ new Vec<Bytes>(),
      /* workspaces */ false,
      /* ifPresent */ false,
      /* parallel */ false,
      /* sequential */ false,
      /* noExitOnError */ false,
      /* preloads */ new Vec<Bytes>(),
      /* hasLoadedGlobalConfig */ false,
      /* originalCwd */ null,
    );
  }

  /**
   * Deref the process-lifetime `*mut Log` set in `createContextData()`.
   *
   * Takes `&mut self` (not `&self`) so the borrow checker ties the returned
   * `&mut Log` to an exclusive borrow of the `ContextData` — a
   * `&self -> &mut Log` accessor would let two
   * live `&mut Log` overlap (UB). Note this is *necessary but not
   * sufficient*: the same `*Log` is borrowed (not owned) from the CLI
   * caller and is also fanned out to and stored by the transpiler/bundler
   * options, the install pipeline (migration,
   * `PackageManagerOptions`), JSON parsing,
   * etc. Exclusive `self` does NOT exclude those
   * aliases — see `# Safety` for the full precondition.
   */
  getLog(): Log {
    return this.log!;
  }

  /**
   * Mutable accessor for the process-lifetime CLI `Log`.
   *
   * `this.log` is the `*mut bun_ast::Log` written exactly once by
   * `createContextData()` during single-threaded CLI startup, pointing at
   * the static `Cli.LOG_` storage. Other subsystems that copy the same
   * `*mut Log` (transpiler, install) reborrow it via their own raw-pointer
   * accessors. Centralizing the deref here removes ~20 identical
   * `unsafe { &mut *ctx.log }` blocks at call sites.
   *
   * Takes `&self` (not `&mut self`) because several CLI entry points hold
   * `&Context<'_>` (= `&&mut ContextData`) and a `&mut self` receiver could
   * not prove exclusivity over the `Log` anyway — the pointer is aliased
   * outside `ContextData` (see `Transpiler.logMut`,
   * `PackageManager.logMut`). Note that a `&self` receiver provides **no**
   * static guarantee against interleaving two `logMut()` results — shared
   * borrows do not exclude one another — hence this function is `unsafe`.
   *
   * # Panics
   * If `this.log` is null (i.e. `createContextData()` has not run).
   */
  logMut(): Log {
    "use inline";
    if (this.log === null) unreachable();
    return this.log;
  }

  /**
   * Shared-ref counterpart of `logMut` for read-only inspection
   * (`hasErrors()`, `print()`).
   */
  logRef(): Log {
    "use inline";
    if (this.log === null) unreachable();
    return this.log;
  }
}

export class BundlerOptions implements Value {
  constructor(
    public outdir: Bytes,
    public outfile: Bytes,
    public metafile: Bytes,
    public metafileMd: Bytes,
    public rootDir: Bytes,
    public publicPath: Bytes,
    public entryNaming: Bytes,
    public chunkNaming: Bytes,
    public assetNaming: Bytes,
    public reactFastRefresh: boolean,
    /** `--check`: type check the entry points and what they import, and do not bundle if there are errors. */
    public check_: boolean,
    public dts: boolean,
    public library: boolean,
    /** `bun compile`: the executable never takes the place of an entry point. */
    public keepsEntryPoints: boolean,
    public reactCompiler: boolean,
    public codeSplitting: boolean,
    public splitRequire: boolean,
    public transformOnly: boolean,
    public inlineEntrypointImportMetaMain: boolean,
    public minifySyntax: boolean,
    public minifyWhitespace: boolean,
    public minifyIdentifiers: boolean,
    public keepNames: boolean,
    public ignoreDceAnnotations: boolean,
    public emitDceAnnotations: boolean,
    public deprecatedNamespaceObjectSetters: boolean,
    public outputFormat: Format,
    public bytecode: boolean,
    public bytecodeDepth: u32,
    public optimizeBytecode: boolean,
    /** `--bytecode-order`: payload order files, most important first. */
    readonly bytecodeOrder: Inline<Pinned<Vec<Bytes>>>,
    public banner: Bytes,
    public footer: Bytes,
    public cssChunking: boolean,
    /** `null`: the target's default (`defaultMinChunkSize`). */
    public minChunkSize: u64 | null,
    public modulePreload: boolean,
    public bake: boolean,
    public bakeDebugDumpServer: boolean,
    public bakeDebugDisableMinify: boolean,
    public production: boolean,
    public envBehavior: DotEnvBehavior,
    public envPrefix: Bytes,
    public elideLines: usize | null,
    public compile: boolean,
    readonly compileTarget: Inline<Pinned<CompileTarget>>,
    public compileExecArgv: Bytes | null,
    public compileAutoloadDotenv: boolean,
    public compileAutoloadBunfig: boolean,
    public compileAutoloadTsconfig: boolean,
    public compileAutoloadPackageJson: boolean,
    public compileExecutablePath: Bytes | null,
    /** `--compile-jit-policy`: JSC tier-up threshold scale baked into the executable (1 = normal). */
    public compileJitPolicy: f32,
    readonly compileAssets: Inline<Pinned<Vec<Bytes>>>,
    /** `bun compile`, `--compile --aot`. `null`: the program is bundled, not compiled ahead of time. */
    public aot: Pinned<AotOptions> | null,
    /** `--trim` of a build that is not compiled ahead of time. With `aot` the request is `AotOptions.trim`, and this one is the default. */
    readonly trim: Inline<Pinned<TrimRequest>>,
    readonly windows: Inline<Pinned<WindowsOptions>>,
    public allowUnresolved: Pinned<Vec<Bytes>> | null,
  ) {}

  moved(): BundlerOptions {
    return new BundlerOptions(
      this.outdir,
      this.outfile,
      this.metafile,
      this.metafileMd,
      this.rootDir,
      this.publicPath,
      this.entryNaming,
      this.chunkNaming,
      this.assetNaming,
      this.reactFastRefresh,
      this.check_,
      this.dts,
      this.library,
      this.keepsEntryPoints,
      this.reactCompiler,
      this.codeSplitting,
      this.splitRequire,
      this.transformOnly,
      this.inlineEntrypointImportMetaMain,
      this.minifySyntax,
      this.minifyWhitespace,
      this.minifyIdentifiers,
      this.keepNames,
      this.ignoreDceAnnotations,
      this.emitDceAnnotations,
      this.deprecatedNamespaceObjectSetters,
      this.outputFormat,
      this.bytecode,
      this.bytecodeDepth,
      this.optimizeBytecode,
      this.bytecodeOrder.moved(),
      this.banner,
      this.footer,
      this.cssChunking,
      this.minChunkSize,
      this.modulePreload,
      this.bake,
      this.bakeDebugDumpServer,
      this.bakeDebugDisableMinify,
      this.production,
      this.envBehavior,
      this.envPrefix,
      this.elideLines,
      this.compile,
      this.compileTarget.copy(),
      this.compileExecArgv,
      this.compileAutoloadDotenv,
      this.compileAutoloadBunfig,
      this.compileAutoloadTsconfig,
      this.compileAutoloadPackageJson,
      this.compileExecutablePath,
      this.compileJitPolicy,
      this.compileAssets.moved(),
      this.aot,
      this.trim.moved(),
      this.windows.moved(),
      this.allowUnresolved,
    );
  }

  static default(): Pinned<BundlerOptions> {
    "use inline";
    return new BundlerOptions(
      /* outdir */ NOTHING,
      /* outfile */ NOTHING,
      /* metafile */ NOTHING,
      /* metafileMd */ NOTHING,
      /* rootDir */ NOTHING,
      /* publicPath */ NOTHING,
      /* entryNaming */ letters("[dir]/[name].[ext]"),
      /* chunkNaming */ letters("./[name]-[hash].[ext]"),
      /* assetNaming */ letters("./[name]-[hash].[ext]"),
      /* reactFastRefresh */ false,
      /* check_ */ false,
      /* dts */ false,
      /* library */ false,
      /* keepsEntryPoints */ false,
      /* reactCompiler */ false,
      /* codeSplitting */ false,
      /* splitRequire */ true,
      /* transformOnly */ false,
      /* inlineEntrypointImportMetaMain */ false,
      /* minifySyntax */ false,
      /* minifyWhitespace */ false,
      /* minifyIdentifiers */ false,
      /* keepNames */ false,
      /* ignoreDceAnnotations */ false,
      /* emitDceAnnotations */ true,
      /* deprecatedNamespaceObjectSetters */ true,
      Format.Esm,
      /* bytecode */ false,
      /* bytecodeDepth */ 0xffffffff,
      /* optimizeBytecode */ true,
      /* bytecodeOrder */ new Vec<Bytes>(),
      /* banner */ NOTHING,
      /* footer */ NOTHING,
      /* cssChunking */ false,
      /* minChunkSize */ null,
      /* modulePreload */ true,
      /* bake */ false,
      /* bakeDebugDumpServer */ false,
      /* bakeDebugDisableMinify */ false,
      /* production */ false,
      DotEnvBehavior.disable,
      /* envPrefix */ NOTHING,
      /* elideLines */ null,
      /* compile */ false,
      CompileTarget.default().moved(),
      /* compileExecArgv */ null,
      /* compileAutoloadDotenv */ true,
      /* compileAutoloadBunfig */ true,
      /* compileAutoloadTsconfig */ false,
      /* compileAutoloadPackageJson */ false,
      /* compileExecutablePath */ null,
      /* compileJitPolicy */ Math.fround(1),
      /* compileAssets */ new Vec<Bytes>(),
      /* aot */ null,
      TrimRequest.default().moved(),
      WindowsOptions.default().moved(),
      /* allowUnresolved */ null,
    );
  }
}

const GLOBAL_CLI_CTX: Lasting<(ContextData | null)[]> = only<ContextData | null>(null);

/**
 * Publish the process-global CLI context. Called once from
 * `createContextData` during single-threaded
 * startup.
 */
export function setGlobal(ctx: ContextData | null): void {
  Relaxed.store(GLOBAL_CLI_CTX, 0, ctx);
}

/**
 * Raw pointer to the process-global CLI context (null before
 * `setGlobal`). Higher-tier crates that need a `&mut` view should go
 * through this single source of truth rather than keeping a parallel static.
 */
export function globalPtr(): ContextData | null {
  return Ordered.load(GLOBAL_CLI_CTX, 0);
}

/**
 * Read-only handle to the process-global CLI context, or `null` if the CLI
 * has not been initialized (embedder/tests). Prefer this over
 * `Command.get` from crates below `bun_runtime`.
 */
export function tryGet(): ContextData | null {
  "use inline";
  const p = Ordered.load(GLOBAL_CLI_CTX, 0);
  return p;
}

export class DebugOptions implements Value {
  constructor(
    public silent: boolean,
    public hotReload: HotReload,
    /**
     * `--watch-kill-signal`: signal whose JS handlers run before a `--watch`
     * reload (node delivers this signal to its watched child; default SIGTERM).
     */
    public watchKillSignal: SignalCode,
    /**
     * `--watch-kill-signal` and `--no-clear-screen` as given. `cli::applyWatchModeFlags`
     * applies them once the watch mode is final, which `bun bake` decides after the arguments
     * of `bun` are parsed.
     */
    public watchKillSignalArg: Bytes | null,
    public noClearScreen: boolean,
    /** `--watch` was given. `hotReload` alone does not tell: `--hot` with `--check` is `Watch` too. */
    public watchFlag: boolean,
    public globalCache: GlobalCache,
    public offlineModeSetting: OfflineMode | null,
    public runInBun: boolean,
    public loadedBunfig: boolean,
    /** Disables using bun.shell.Interpreter for `bun run`, instead spawning cmd.exe */
    public useSystemShell: boolean,
    public macros: MacroOptions,
    readonly packageBundleMap: Inline<Pinned<ArrayHashMap<Bytes, BundlePackage>>>,
    public testDirectory: Bytes,
  ) {}

  moved(): DebugOptions {
    return new DebugOptions(
      this.silent,
      this.hotReload,
      this.watchKillSignal,
      this.watchKillSignalArg,
      this.noClearScreen,
      this.watchFlag,
      this.globalCache,
      this.offlineModeSetting,
      this.runInBun,
      this.loadedBunfig,
      this.useSystemShell,
      this.macros,
      this.packageBundleMap.moved(),
      this.testDirectory,
    );
  }

  static default(): Pinned<DebugOptions> {
    "use inline";
    return new DebugOptions(
      /* silent */ false,
      HotReload.None,
      /* watchKillSignal */ SIGNAL_CODE_DEFAULT,
      /* watchKillSignalArg */ null,
      /* noClearScreen */ false,
      /* watchFlag */ false,
      GlobalCache.auto,
      /* offlineModeSetting */ null,
      /* runInBun */ false,
      /* loadedBunfig */ false,
      /* useSystemShell */ true,
      /* macros */ { kind: MacroOptionsKind.Unspecified },
      /* packageBundleMap */ ArrayHashMap.default2<Bytes, BundlePackage, AutoContext, typeof AutoContext>(AutoContext),
      /* testDirectory */ NOTHING,
    );
  }
}

export const enum MacroOptionsKind {
  Unspecified,
  Disable,
  Map,
}
export type MacroOptions =
  | { readonly kind: MacroOptionsKind.Unspecified }
  | { readonly kind: MacroOptionsKind.Disable }
  | { readonly kind: MacroOptionsKind.Map; readonly value: Pinned<ArrayHashMap<Bytes, Pinned<ArrayHashMap<Bytes, Bytes>>>> };

export const enum HotReload {
  None,
  Hot,
  Watch,
}

/** Which files `bun test` compiles with the React Compiler. Test files, preloads and `node_modules` are never compiled. */
export class ReactCompilerScope implements Value {
  constructor(
    /** Folders or globs, relative to the working directory. Empty means every file. */
    readonly include: Inline<Pinned<Vec<Bytes>>>,
    readonly exclude: Inline<Pinned<Vec<Bytes>>>,
  ) {}

  static default(): Pinned<ReactCompilerScope> {
    "use inline";
    return new ReactCompilerScope(new Vec<Bytes>(), new Vec<Bytes>());
  }
}

/** `[test]` and `vi.setConfig()` options, in the order Vitest applies them before each test. */
export const RESETS_BEFORE_EACH_TEST: [string, string, string, string, string] = [
  "restoreMocks",
  "mockReset",
  "clearMocks",
  "unstubEnvs",
  "unstubGlobals",
];

export class TestOptions implements Value {
  constructor(
    public defaultTimeoutMs: u32,
    public updateSnapshots: boolean,
    public repeatCount: u32,
    public retry: u32,
    public runTodo: boolean,
    public only: boolean,
    public passWithNoTests: boolean,
    public concurrent: boolean,
    public randomize: boolean,
    public seed: u32 | null,
    public concurrentTestGlob: Pinned<Vec<Bytes>> | null,
    public bail: u32,
    readonly coverage: Inline<Pinned<CodeCoverageOptions>>,
    readonly pathIgnorePatterns: Inline<Pinned<Vec<Bytes>>>,
    public pathIgnorePatternsFromCli: boolean,
    public testFilterPattern: Bytes | null,
    public testFilterRegex: Searcher | null,
    public maxConcurrency: u32,
    readonly resetsBeforeEachTest: Inline<Lasting<(boolean | null)[]>, 5>,
    /** The absolute path of the file that `--config` names. The workers of `--parallel` read it instead of `./bunfig.toml`. */
    public configFile: Bytes | null,
    /**
     * `bun test --isolate`: run each test file in a fresh global object on
     * the same VM, force-closing leaked handles between files.
     */
    public isolate: boolean,
    /** `--isolate=modules`: all files share one global object, and each gets its own `Bun.ModuleGraph`. */
    public isolateModules: boolean,
    /**
     * `bun test --parallel[=N]`: run test files across N worker
     * processes. 0 means not requested. Implies `isolate` in workers.
     */
    public parallel: u32,
    /**
     * `bun test --parallel-delay=MS`: how long the first worker must be
     * busy before spawning the rest. None = use the built-in default.
     */
    public parallelDelayMs: u32 | null,
    /**
     * Internal: this process is a `--parallel` worker. Files arrive over
     * fd 3, results are written back over fd 3; no discovery, no header.
     */
    public testWorker: boolean,
    /**
     * `bun test --changed[=<since>]`. When set, only test files whose
     * module graph reaches a file changed according to git are run.
     * None = flag not passed. "" = compare against uncommitted changes.
     * Otherwise the value is a git ref (commit, branch, tag) to diff
     * against.
     */
    public changed: Bytes | null,
    /**
     * `bun test --shard=M/N`. When set, test files are sorted by path
     * and only every Nth file (starting from M-1) is run. index is
     * 1-based; both are validated at parse time so `1 <= index <= count`.
     */
    public shard: Shard | null,
    /** `bun test --timings=<path>...`: per-file durations (ms), merged across files; the first is where `--update-timings` writes. */
    readonly timingsFiles: Inline<Pinned<Vec<Bytes>>>,
    /** `bun test --update-timings`: merge this run's measured per-file durations into `timings_file`. */
    public updateTimings: boolean,
    /** `--environment` or `[test] environment`. A file's `@vitest-environment` / `@jest-environment` comment overrides it. */
    public environment: TestEnvironment | null,
    public globals: TestGlobals | null,
    /** `--react-compiler` or `[test] reactCompiler`. */
    public reactCompiler: Pinned<ReactCompilerScope> | null,
    readonly reporters: Inline<Pinned<Reporters>>,
    public reporterOutfile: Bytes | null,
  ) {}

  moved(): TestOptions {
    return new TestOptions(
      this.defaultTimeoutMs,
      this.updateSnapshots,
      this.repeatCount,
      this.retry,
      this.runTodo,
      this.only,
      this.passWithNoTests,
      this.concurrent,
      this.randomize,
      this.seed,
      this.concurrentTestGlob,
      this.bail,
      this.coverage.moved(),
      this.pathIgnorePatterns.moved(),
      this.pathIgnorePatternsFromCli,
      this.testFilterPattern,
      this.testFilterRegex,
      this.maxConcurrency,
      this.resetsBeforeEachTest.slice(),
      this.configFile,
      this.isolate,
      this.isolateModules,
      this.parallel,
      this.parallelDelayMs,
      this.testWorker,
      this.changed,
      this.shard,
      this.timingsFiles.moved(),
      this.updateTimings,
      this.environment,
      this.globals,
      this.reactCompiler,
      this.reporters.copy(),
      this.reporterOutfile,
    );
  }

  static default(): Pinned<TestOptions> {
    "use inline";
    // 5 seconds
    // Under ASAN every spawned `bun` child is several-× heavier in
    // RSS and ~2× slower to start, so `describe.concurrent` test
    // files that spawn one child per test (e.g. process-stdio,
    // multi-run) hit 20 live children at once and OOM the CI box.
    // Cap the default to 5 there; the `--max-concurrency` flag still
    // overrides explicitly.
    return new TestOptions(
      /* defaultTimeoutMs */ 5000,
      /* updateSnapshots */ false,
      /* repeatCount */ 0,
      /* retry */ 0,
      /* runTodo */ false,
      /* only */ false,
      /* passWithNoTests */ false,
      /* concurrent */ false,
      /* randomize */ false,
      /* seed */ null,
      /* concurrentTestGlob */ null,
      /* bail */ 0,
      CodeCoverageOptions.default().moved(),
      /* pathIgnorePatterns */ new Vec<Bytes>(),
      /* pathIgnorePatternsFromCli */ false,
      /* testFilterPattern */ null,
      /* testFilterRegex */ null,
      /* maxConcurrency */ ENABLE_LOGS ? 5 : 20,
      /* resetsBeforeEachTest */ [null, null, null, null, null],
      /* configFile */ null,
      /* isolate */ false,
      /* isolateModules */ false,
      /* parallel */ 0,
      /* parallelDelayMs */ null,
      /* testWorker */ false,
      /* changed */ null,
      /* shard */ null,
      /* timingsFiles */ new Vec<Bytes>(),
      /* updateTimings */ false,
      /* environment */ null,
      /* globals */ null,
      /* reactCompiler */ null,
      Reporters.default().moved(),
      /* reporterOutfile */ null,
    );
  }
}

export class Shard implements Value {
  constructor(
    readonly index: u32,
    readonly count: u32,
  ) {}
}

export const enum TestEnvironment {
  Node,
  Jsdom,
  HappyDom,
}

export function testEnvironmentFromName(name: Bytes): TestEnvironment | null {
  "use inline";
  if (isText(name, "node")) return TestEnvironment.Node;
  if (isText(name, "jsdom")) return TestEnvironment.Jsdom;
  if (isText(name, "happy-dom")) return TestEnvironment.HappyDom;
  return null;
}

export function testEnvironmentName(self: TestEnvironment): string {
  "use inline";
  switch (self) {
    case TestEnvironment.Node:
      return "node";
    case TestEnvironment.Jsdom:
      return "jsdom";
    default:
      return "happy-dom";
  }
}

/** The module a file's `test`, `expect` and other globals come from. */
export const enum TestGlobals {
  /** "bun:test", except in a file that imports "vitest". */
  Bun,
  Vitest,
}

export function testGlobalsFromName(name: Bytes): TestGlobals | null {
  "use inline";
  if (isText(name, "bun")) return TestGlobals.Bun;
  if (isText(name, "vitest")) return TestGlobals.Vitest;
  return null;
}

export function testGlobalsName(self: TestGlobals): string {
  "use inline";
  if (self === TestGlobals.Bun) return "bun";
  return "vitest";
}

class Reporters implements Value {
  constructor(
    public dots: boolean,
    public onlyFailures: boolean,
    public junit: boolean,
    public junitSuites: JunitSuites | null,
  ) {}

  moved(): Reporters {
    return new Reporters(this.dots, this.onlyFailures, this.junit, this.junitSuites);
  }

  copy(): Reporters {
    return new Reporters(this.dots, this.onlyFailures, this.junit, this.junitSuites);
  }

  static default(): Pinned<Reporters> {
    return new Reporters(/* dots */ false, /* onlyFailures */ false, /* junit */ false, /* junitSuites */ null);
  }
}

export const enum JunitSuites {
  /** A `describe` block is a `<testsuite>` inside the file's `<testsuite>`. */
  Nested,
  /** A `describe` block is a prefix on its `<testcase>` names. */
  Flat,
}

export function junitSuitesFromName(name: Bytes): JunitSuites | null {
  "use inline";
  if (isText(name, "nested")) return JunitSuites.Nested;
  if (isText(name, "flat")) return JunitSuites.Flat;
  return null;
}

export const enum DebuggerKind {
  Unspecified,
  Enable,
}
export type Debugger = { readonly kind: DebuggerKind.Unspecified } | { readonly kind: DebuggerKind.Enable };

export function debuggerDefault(): Debugger {
  return { kind: DebuggerKind.Unspecified };
}

export class RuntimeOptions implements Value {
  constructor(
    public smol: boolean,
    /** `--check`: type check what is about to be run, and do not run it if there are errors. */
    public check_: boolean,
    public debugger_: Debugger,
    public ifPresent: boolean,
    readonly eval_: Inline<Pinned<Eval>>,
    readonly preconnect: Inline<Pinned<Vec<Bytes>>>,
    public experimentalHttp2Fetch: boolean,
    public experimentalHttp3Fetch: boolean,
    public dnsResultOrder: Bytes,
    /**
     * `--interactive` starts the Node.js-compatible REPL (node:repl), like
     * `node --interactive`. (`-i` is taken by `--install=fallback`.)
     */
    public interactive: boolean,
    public preserveSymlinksMain: boolean,
    public consoleDepth: u16 | null,
    public cronTitle: Bytes,
    public cronPeriod: Bytes,
    readonly cpuProf: Inline<Pinned<CpuProf>>,
    readonly heapProf: Inline<Pinned<HeapProf>>,
  ) {}

  moved(): RuntimeOptions {
    return new RuntimeOptions(
      this.smol,
      this.check_,
      this.debugger_,
      this.ifPresent,
      this.eval_.moved(),
      this.preconnect.moved(),
      this.experimentalHttp2Fetch,
      this.experimentalHttp3Fetch,
      this.dnsResultOrder,
      this.interactive,
      this.preserveSymlinksMain,
      this.consoleDepth,
      this.cronTitle,
      this.cronPeriod,
      this.cpuProf.moved(),
      this.heapProf.moved(),
    );
  }

  static default(): Pinned<RuntimeOptions> {
    "use inline";
    return new RuntimeOptions(
      /* smol */ false,
      /* check_ */ false,
      { kind: DebuggerKind.Unspecified },
      /* ifPresent */ false,
      Eval.default().moved(),
      /* preconnect */ new Vec<Bytes>(),
      /* experimentalHttp2Fetch */ false,
      /* experimentalHttp3Fetch */ false,
      /* dnsResultOrder */ letters("verbatim"),
      /* interactive */ false,
      /* preserveSymlinksMain */ false,
      /* consoleDepth */ null,
      /* cronTitle */ NOTHING,
      /* cronPeriod */ NOTHING,
      CpuProf.default().moved(),
      HeapProf.default().moved(),
    );
  }
}

class Eval implements Value {
  constructor(
    public script: Bytes,
    public evalAndPrint: boolean,
    /**
     * Under `--interactive`, `script` holds the node:repl bootstrap; this
     * holds the user's actual `-e` bytes so `process._eval` reports them
     * (or `undefined` when empty). `null` = not `--interactive`.
     */
    public interactiveScript: Bytes | null,
    /** `bun lint` or `bun fmt` started this process to read a configuration that its own tool reads in Node.js. */
    public readsConfiguration: boolean,
  ) {}

  moved(): Eval {
    return new Eval(this.script, this.evalAndPrint, this.interactiveScript, this.readsConfiguration);
  }

  static default(): Pinned<Eval> {
    return new Eval(/* script */ NOTHING, /* evalAndPrint */ false, /* interactiveScript */ null, /* readsConfiguration */ false);
  }
}

class CpuProf implements Value {
  constructor(
    public enabled: boolean,
    public dir: Bytes,
    public interval: u32,
    public mdFormat: boolean,
    public jsonFormat: boolean,
  ) {}

  moved(): CpuProf {
    return new CpuProf(this.enabled, this.dir, this.interval, this.mdFormat, this.jsonFormat);
  }

  static default(): Pinned<CpuProf> {
    return new CpuProf(/* enabled */ false, /* dir */ NOTHING, /* interval */ 1000, /* mdFormat */ false, /* jsonFormat */ false);
  }
}

class HeapProf implements Value {
  constructor(
    public enabled: boolean,
    public textFormat: boolean,
    public dir: Bytes,
  ) {}

  moved(): HeapProf {
    return new HeapProf(this.enabled, this.textFormat, this.dir);
  }

  static default(): Pinned<HeapProf> {
    return new HeapProf(false, false, NOTHING);
  }
}
