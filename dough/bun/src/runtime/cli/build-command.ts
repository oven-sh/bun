"use on demand";
import { Buf, repeated } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, endsWithText, isSame, isText, kept, startsWithText } from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, caught, failureOf, orderOf, unreachable } from "../../../rust/core.ts";
import { Formatter, displayed } from "../../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../../rust/highway.ts";
import { maxI64, usizeOf } from "../../../rust/integers.ts";
import { Pulled, Vec, mappedList, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { bitOf, ch, i64, letters, subarray, u64, wrapI64, wrapU64 } from "dough";
import type { Log } from "../../ast/index.ts";
import { Loader as LoaderLoader } from "../../ast/loader.ts";
import { ReactCompilerMode } from "../../ast/runtime.ts";
import { targetIsServerSide } from "../../ast/target.ts";
import { OperatingSystem } from "../../bun-core/env.ts";
import { ThrownErrorError } from "../../bun-core/error.ts";
import {
  ContentHash,
  count as bunCoreFmtCount,
  i64DigitCount,
  quote,
  size,
  sizeFormatterOptionsDefault,
  u64DigitCount,
} from "../../bun-core/fmt.ts";
import { resultUnwrapOrOom } from "../../bun-core/global.ts";
import {
  Destination,
  enableAnsiColorsStdout,
  enableColorFor,
  err as outputErr,
  errGeneric,
  errSys,
  printElapsedStdoutTrim,
  printErrorln,
  printTintedTo,
  printTo,
  strIntoPrettyBuf,
} from "../../bun-core/output.ts";
import { containsChar, hasSuffixComptime, immutableConcat, trimPrefix } from "../../bun-core/string/immutable.ts";
import {
  type Fd,
  FileKind,
  ISDIR,
  ISREG,
  NS_PER_MS,
  fdCwd,
  splatByteAll_IoWriterCellU8s,
  writerWriteFmt,
  zBoxAsZstr,
} from "../../bun-core/util.ts";
import { type BuildResult, BundleV2, type DependenciesScanner, Side } from "../../bundler/bundle-v2.ts";
import { ThrownBundlerErrorError, errorErrNameName, errorName as bundlerErrorErrorName } from "../../bundler/error.ts";
import { OutputKind, outputKindIsFileInStandaloneMode } from "../../bundler/index.ts";
import { generateMarkdown } from "../../bundler/linker-context/metafile-builder.ts";
import {
  CompileMode,
  type CompileTargetBuiltins,
  CompileTargetBuiltinsKind,
  ImportPathFormat,
  SourceMapOption,
  TypeChecked,
  defaultRootDir,
  sourceMapOptionFromApi,
} from "../../bundler/options.ts";
import { BakeExtra, OutputFile, type OutputFileValue, ValueKind } from "../../bundler/output-file.ts";
import { Transpiler } from "../../bundler/transpiler.ts";
import { StringArrayHashMap } from "../../collections/array-hash-map.ts";
import { vecExprFlagsDefault } from "../../common/answers.ts";
import { dropWalker } from "../../common/members.ts";
import { ThrownString } from "../../common/records.ts";
import type { Loader as DotenvEnvLoaderLoader } from "../../dotenv/env-loader.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import { match } from "../../glob/matcher.ts";
import { type AllowUnresolved, AllowUnresolvedKind, Features, allowUnresolvedFromStrings } from "../../js-parser/parser.ts";
import { enableHotModuleReloadingForBundler } from "../../jsc/hot-reloader.ts";
import { type Cow, CowKind, cowDefault_739, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { alloc } from "../../model/alloc/mimalloc-arena.ts";
import { exit } from "../../model/core.ts";
import { errorWriter, flush, writerBuffered } from "../../model/core/output.ts";
import type { Writer } from "../../model/core/util/io.ts";
import { nanoTimestamp } from "../../model/core/util/time.ts";
import { type AnyEventLoop, anyEventLoopInit } from "../../model/event-loop/any-event-loop.ts";
import type { Stat } from "../../model/libc/unix/linux-like/linux.ts";
import { exitOrWatch } from "../../model/runtime/cli/build-command.ts";
import { toExecutable } from "../../model/standalone-graph.ts";
import type { AotOptions } from "../../options-types/aot-options.ts";
import { Format } from "../../options-types/bundle-enums.ts";
import type { CompileTarget } from "../../options-types/compile-target.ts";
import { type ContextData, HotReload, MacroOptionsKind } from "../../options-types/context.ts";
import { PackagesMode, SourceMapMode, StringMap, TARGET_Browser, TARGET_Bun } from "../../options-types/schema.ts";
import type { TrimRequest } from "../../options-types/trim.ts";
import { basename, dirname, extension, isSep, withoutLeadingDotSlash, withoutTrailingSep } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { FileSystem } from "../../resolver/index.ts";
import { buildCommand } from "../bake/production/index.ts";
import { checkForBuildCommand } from "./check-command.ts";
import { checkAndEmitDeclarations, takeDeclarationFiles } from "./check-command/declarations.ts";
import { warnAboutSkippedTypedFiles } from "./check-command/typed-files.ts";
import { RequestOrigin } from "./compile-command.ts";
import { checkEntryPointsAreKept } from "./compile-command/build.ts";
import { compileCommandExec } from "./compile-command/command.ts";
import { CompileFailureKind, ThrownCompileFailure } from "./compile-command/failure.ts";
import { configureLibrary } from "./compile-command/library.ts";
import { ThrownOutsideRootDirectory, addDeclarationFiles, isDeclarationFile } from "./compile-command/library/declarations.ts";
import { addPackageFiles } from "./compile-command/library/package-files.ts";
import { TypedOutputs, addTypedFiles, isTypedFile } from "./compile-command/library/typed-files.ts";
import { exitWithFailure, writeTrimmedSize } from "./compile-command/printing.ts";
import { planTrimming, trimSettingsOf } from "./compile-command/trimming.ts";
import { startTime } from "./index.ts";
import { ThrownRuntimeErrorError, errorFromErrorError, fromError, viaBundlerError, viaError } from "../error.ts";
import type { Json } from "../../sema/json.ts";
import { ThrownStandaloneGraphErrorError, errorName as standaloneGraphErrorErrorName } from "../../standalone-graph/error.ts";
import { ExecutableAdditions, ExecutableDetails } from "../../standalone-graph/executable-request.ts";
import {
  type CompileResult,
  CompileResultKind,
  FLAGS_DISABLE_AUTOLOAD_BUNFIG,
  FLAGS_DISABLE_AUTOLOAD_PACKAGE_JSON,
  FLAGS_DISABLE_AUTOLOAD_TSCONFIG,
  FLAGS_DISABLE_DEFAULT_ENV_FILES,
  type Flags,
  ThrownCompileError,
  compileErrorSlice,
  targetBasePublicPath,
  targetBuiltins,
  targetExecutable,
} from "../../standalone-graph/standalone-module-graph.ts";
import { Dir, OpenDirOptions } from "../../sys/dir.ts";
import { SysErrorError, ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import {
  CREAT,
  PathOrFileDescriptorKind,
  TAG_open,
  TRUNC,
  WRONLY,
  WriteFileArgs,
  WriteFileDataKind,
  directoryExistsAt,
  getFdPath,
  openDirAt,
  openDirForIteration,
  stat,
  writeFile,
} from "../../sys/index.ts";
import { type Walker, type WalkerEntry, walk } from "../../sys/walker-skippable.ts";
import { type TrimPlan, UnseenCodeCause, UsedFeatures } from "../../trim/model.ts";
import { writeLogLines, writeWarningLines } from "../../trim/summary.ts";
import type { OwnedWatcher } from "../../watcher/watcher.ts";

/**
 * `startTime` accessor — the
 * single backing `OnceLock` lives in `bun_core` (written once in `Cli.start`).
 */
function cliStartTime(): Wide {
  "use inline";
  return startTime();
}

export function hasOnlyHtmlEntryPoints(entryPoints: Lasting<Bytes[]>): boolean {
  "use inline";
  return entryPoints.length !== 0 && entryPoints.every(x => endsWithText(x, ".html"));
}

/**
 * `bun build` subcommand entry point.
 *
 * Marked `#[cold]` + `#[inline(never)]` so the linker keeps this large
 * body out of the hot run of `.text` that the cold-start arg-parse /
 * dispatch working set lives in. `bun .` (the default `run` command)
 * never reaches here, so paging this in on startup is pure waste; this
 * finishes what `perf(clap): mark cold-command param tables cold` started
 * (those moved the tables, not the bodies).
 */
export function buildCommandExec(ctx: ContextData, fetcher: Pinned<DependenciesScanner> | null): void {
  "use tool";
  const log = ctx.log;
  const logRef = log!;
  const userRequestedBrowserTarget = ctx.args.target !== null && ctx.args.target === TARGET_Browser;
  // set this early so that externals are set up correctly and define is right
  if (ctx.bundlerOptions.compile || ctx.bundlerOptions.bytecode) ctx.args.target = TARGET_Bun;
  if (ctx.bundlerOptions.bake) {
    buildCommand(ctx);
    return;
  }
  if (fetcher !== null) {
    ctx.args.packages = PackagesMode.External as PackagesMode | null;
    ctx.bundlerOptions.compile = false;
  }
  if (ctx.bundlerOptions.library) configureLibrary(ctx);
  if (ctx.bundlerOptions.compile && ctx.bundlerOptions.aot !== null) {
    if (!(userRequestedBrowserTarget && hasOnlyHtmlEntryPoints(ctx.args.entryPoints.all()))) {
      compileCommandExec(ctx);
      return;
    }
    ctx.bundlerOptions.aot = null as Pinned<AotOptions> | null;
  }
  const compileTarget = ctx.bundlerOptions.compileTarget;
  if (ctx.bundlerOptions.compile) {
    const compileDefineKeys = compileTarget.defineKeys();
    const compileDefineValues = compileTarget.defineValues();
    const define = ctx.args.define;
    if (define !== null) {
      const keys = pinned(roomy<Bytes>(3 + define.keys.length));
      for (const item of [compileDefineKeys[0], compileDefineKeys[1], compileDefineKeys[2]] as const) keys.push(kept(item));
      keys.add(define.keys.all());
      define.keys.length = 0;
      const values = pinned(roomy<Bytes>(3 + define.values.length));
      for (const item of [compileDefineValues[0], compileDefineValues[1], compileDefineValues[2]] as const) values.push(kept(item));
      values.add(define.values.all());
      define.values.length = 0;
      define.keys.become(keys);
      define.values.become(values);
    } else {
      const vec = pinned(new Vec<Bytes>());
      vec.reserve(3);
      for (const item of [compileDefineKeys[0], compileDefineKeys[1], compileDefineKeys[2]] as const) vec.push(kept(item));
      const flags = pinned(new Vec<Bytes>());
      flags.reserve(3);
      for (const item of [compileDefineValues[0], compileDefineValues[1], compileDefineValues[2]] as const) flags.push(kept(item));
      ctx.args.define = new StringMap(vec.moved(), flags.moved());
    }
  }
  // Note: `Transpiler.init` now takes an arena. Process-lifetime —
  // `exec` never returns until process exit (`exitOrWatch` diverges),
  // so use the shared CLI arena instead of allocating a fresh one.
  // In the arena: `exec` diverges, so it is never dropped.
  const via$runtimeErrorErrorFromBundlerErrorError$ThrownBundlerErrorError2: Transpiler = viaBundlerError(() =>
    Transpiler.init(log, ctx.args.clone(), undefined),
  );
  const thisTranspiler = alloc(via$runtimeErrorErrorFromBundlerErrorError$ThrownBundlerErrorError2);
  if (fetcher !== null) {
    thisTranspiler.options.entryPoints = fetcher.entryPoints.map(x => kept(x));
    // resolver.opts is a distinct subset type; entry_points / IMRE live
    // only on the bundler-side options struct (resolver never reads them).
    thisTranspiler.options.ignoreModuleResolutionErrors = true;
  }
  if (ctx.bundlerOptions.dts && (ctx.bundlerOptions.outdir.length === 0 || ctx.bundlerOptions.compile)) {
    errGeneric("--dts requires --outdir, and cannot be used with --compile");
    exit(1);
  }
  // Note: clone the first entry point so `outfile` can borrow owned
  // storage instead of `this_transpiler.options.entry_points[0]`, which
  // would otherwise hold an immutable borrow of `thisTranspiler` across
  // later `&mut self` calls (`configureDefines`, `generateFromCli`).
  const firstEntryPoint = thisTranspiler.options.entryPoints.length > 0 ? kept(thisTranspiler.options.entryPoints[0]) : NOTHING;
  // The .aot.ts file is the bundle with the types of its sources put back, by way of its source map.
  const hasTypescriptEntryPoint = thisTranspiler.options.entryPoints.some(x => {
    const extension2 = extension(x);
    return !(isText(extension2, ".js") || isText(extension2, ".mjs") || isText(extension2, ".cjs") || isText(extension2, ".jsx"));
  });
  const options = ctx.bundlerOptions;
  const unsupported: [[boolean, string], [boolean, string], [boolean, string], [boolean, string]] = [
    [options.minifyIdentifiers, "--minify-identifiers"],
    [options.outputFormat !== Format.Esm, "--format other than esm"],
    [options.transformOnly, "--no-bundle"],
    [ctx.args.sourceMap === SourceMapMode.Inline, "--sourcemap=inline"],
  ];
  const isAskedFor = options.dts && hasTypescriptEntryPoint;
  const all: Lasting<[boolean, string][]> = [unsupported[0], unsupported[1], unsupported[2], unsupported[3]];
  let left = all;
  let found: [boolean, string] | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    if (!(item[0] && isAskedFor)) continue;
    found = item;
    break;
  }
  const result = found;
  const skipsTypedFilesFor = result !== null ? result[1] : null;
  const writesTypedFiles = ctx.bundlerOptions.dts && hasTypescriptEntryPoint && skipsTypedFilesFor === null;
  const typeCheck: ((a: Pinned<TypeChecked>, b: Log) => boolean) | null = ctx.bundlerOptions.dts
    ? checkAndEmitDeclarations
    : ctx.bundlerOptions.check_
      ? checkForBuildCommand
      : null;
  if (typeCheck !== null && ctx.bundlerOptions.transformOnly) {
    // Nothing is bundled, so nothing has been resolved or read.
    const entryPoints = thisTranspiler.options.entryPoints;
    const topLevelDir = FileSystem.get().topLevelDir();
    const tsconfigOverride = ctx.args.tsconfigOverride;
    const checked = pinned(
      new TypeChecked(
        /* cwd */ topLevelDir,
        tsconfigOverride !== null ? tsconfigOverride : null,
        ctx.args.conditions.all(),
        thisTranspiler.options.loaders,
        new Pulled<Bytes>(
          [],
          (function* (): Generator<Bytes> {
            for (const entryPoint of entryPoints) yield entryPoint;
          })(),
        ),
        /* sources */ new Pulled<[Bytes, Bytes, LoaderLoader]>([]),
      ),
    );
    if (!typeCheck(checked, logRef)) {
      if (logRef.print(errorWriter()) === null) throw new ThrownRuntimeErrorError(fromError());
      flush();
      exitOrWatch(1, ctx.debug.hotReload === HotReload.Watch);
    }
  } else {
    thisTranspiler.options.typeCheck = typeCheck;
  }
  thisTranspiler.options.sourceMap = sourceMapOptionFromApi(ctx.args.sourceMap);
  const dropsSourceMaps = writesTypedFiles && thisTranspiler.options.sourceMap === SourceMapOption.None;
  if (dropsSourceMaps) thisTranspiler.options.sourceMap = SourceMapOption.External as SourceMapOption;
  thisTranspiler.options.compileMode = ctx.bundlerOptions.compile ? CompileMode.Executable : CompileMode.None;
  if (
    thisTranspiler.options.sourceMap === SourceMapOption.External &&
    ctx.bundlerOptions.outdir.length === 0 &&
    !ctx.bundlerOptions.compile
  ) {
    printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} cannot use an external source map without --outdir\n`);
    exit(1);
  }
  let outfile = ctx.bundlerOptions.outfile;
  const outputToStdout = !ctx.bundlerOptions.compile && outfile.length === 0 && ctx.bundlerOptions.outdir.length === 0;
  thisTranspiler.options.supportsMultipleOutputs = !(outputToStdout || outfile.length !== 0);
  thisTranspiler.options.publicPath = kept(ctx.bundlerOptions.publicPath);
  thisTranspiler.options.entryNaming = kept(ctx.bundlerOptions.entryNaming);
  thisTranspiler.options.chunkNaming = kept(ctx.bundlerOptions.chunkNaming);
  thisTranspiler.options.assetNaming = kept(ctx.bundlerOptions.assetNaming);
  thisTranspiler.options.reactFastRefresh = ctx.bundlerOptions.reactFastRefresh;
  thisTranspiler.options.reactCompiler = ctx.bundlerOptions.reactCompiler
    ? targetIsServerSide(thisTranspiler.options.target)
      ? ReactCompilerMode.Ssr
      : ReactCompilerMode.Client
    : ReactCompilerMode.Disabled;
  thisTranspiler.options.inlineEntrypointImportMetaMain = ctx.bundlerOptions.inlineEntrypointImportMetaMain;
  thisTranspiler.options.codeSplitting = ctx.bundlerOptions.codeSplitting;
  thisTranspiler.options.splitRequire = ctx.bundlerOptions.splitRequire;
  thisTranspiler.options.minifySyntax = ctx.bundlerOptions.minifySyntax;
  thisTranspiler.options.isLibrary = ctx.bundlerOptions.dts as boolean;
  thisTranspiler.options.minifyWhitespace = ctx.bundlerOptions.minifyWhitespace;
  thisTranspiler.options.minifyIdentifiers = ctx.bundlerOptions.minifyIdentifiers;
  thisTranspiler.options.keepNames = ctx.bundlerOptions.keepNames;
  thisTranspiler.options.emitDceAnnotations = ctx.bundlerOptions.emitDceAnnotations;
  thisTranspiler.options.deprecatedNamespaceObjectSetters = ctx.bundlerOptions.deprecatedNamespaceObjectSetters;
  thisTranspiler.options.ignoreDceAnnotations = ctx.bundlerOptions.ignoreDceAnnotations;
  thisTranspiler.options.banner = { kind: CowKind.Owned, value: pinned(Buf.of(kept(ctx.bundlerOptions.banner))) } as Cow<
    Bytes,
    Pinned<Buf>
  >;
  thisTranspiler.options.footer = { kind: CowKind.Owned, value: pinned(Buf.of(kept(ctx.bundlerOptions.footer))) } as Cow<
    Bytes,
    Pinned<Buf>
  >;
  const list = pinned(vecOf<Bytes>(ctx.args.drop.all().map(x => kept(x))));
  thisTranspiler.options.drop = list.all();
  const flags = mappedList<Bytes, Bytes>(ctx.args.featureFlags.all(), item => item);
  thisTranspiler.options.bundlerFeatureFlags = Features.initBundlerFeatureFlags(flags.all());
  const a = ctx.bundlerOptions.allowUnresolved;
  const allowUnresolved: AllowUnresolved =
    a !== null
      ? allowUnresolvedFromStrings(vecOf<Bytes>(a.all().map(x => kept(x))).all(), (p, s) => match(p, s).matches)
      : { kind: AllowUnresolvedKind.All };
  thisTranspiler.options.allowUnresolved = allowUnresolved as AllowUnresolved;
  thisTranspiler.options.cssChunking = ctx.bundlerOptions.cssChunking;
  thisTranspiler.options.minChunkSize = ctx.bundlerOptions.minChunkSize;
  thisTranspiler.options.modulePreload = ctx.bundlerOptions.modulePreload;
  thisTranspiler.options.metafile = ctx.bundlerOptions.metafile.length !== 0 || ctx.bundlerOptions.metafileMd.length !== 0;
  thisTranspiler.options.outputDir = kept(ctx.bundlerOptions.outdir);
  thisTranspiler.options.outputFormat = ctx.bundlerOptions.outputFormat;
  if (ctx.bundlerOptions.outputFormat === Format.InternalBakeDev) thisTranspiler.options.treeShaking = false;
  thisTranspiler.options.bytecode = ctx.bundlerOptions.bytecode;
  thisTranspiler.options.bytecodeDepth = ctx.bundlerOptions.bytecodeDepth;
  thisTranspiler.options.optimizeBytecode = ctx.bundlerOptions.optimizeBytecode;
  thisTranspiler.options.bytecodeOrder.become(vecOf(ctx.bundlerOptions.bytecodeOrder.all().map(x => kept(x))));
  let wasRenamedFromIndex: boolean = false;
  if (ctx.bundlerOptions.compile as boolean) {
    if (ctx.bundlerOptions.transformOnly as boolean) {
      printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} --compile does not support --no-bundle\n`);
      exit(1);
    }
    // Check if all entrypoints are HTML files for standalone HTML mode
    let hasAllHtmlEntrypoints: boolean;
    block: {
      if (thisTranspiler.options.entryPoints.length === 0) {
        hasAllHtmlEntrypoints = false;
        break block;
      }
      for (const entryPoint of thisTranspiler.options.entryPoints) {
        if (!hasSuffixComptime(entryPoint, letters(".html"))) {
          hasAllHtmlEntrypoints = false;
          break block;
        }
      }
      hasAllHtmlEntrypoints = true;
    }
    if (userRequestedBrowserTarget && hasAllHtmlEntrypoints) {
      // --compile --target=browser with all HTML entrypoints: produce self-contained HTML
      ctx.args.target = TARGET_Browser;
      if (ctx.bundlerOptions.codeSplitting) {
        printTintedTo(
          Destination.Stderr,
          c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} cannot use --compile --target browser with --splitting\n`,
        );
        exit(1);
      }
      if (ctx.bundlerOptions.compileAssets.length !== 0) {
        printTintedTo(
          Destination.Stderr,
          c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} cannot use --compile --target browser with --asset\n`,
        );
        exit(1);
      }
      // This is not a bun executable compile - clear compile flags
      thisTranspiler.options.compileMode = CompileMode.StandaloneHtml;
      ctx.bundlerOptions.compile = false;
      if (ctx.bundlerOptions.outdir.length === 0 && outfile.length === 0) outfile = basename(firstEntryPoint);
      thisTranspiler.options.supportsMultipleOutputs = ctx.bundlerOptions.outdir.length !== 0;
    } else {
      // Standard --compile: produce standalone bun executable
      if (ctx.bundlerOptions.outdir.length !== 0) {
        printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} cannot use --compile with --outdir\n`);
        exit(1);
      }
      // When compiling to an executable, only `external` sourcemaps
      // work, as the runtime does not look at the source map
      // comment. After validating the user's choice, secretly
      // override it. (Standalone HTML builds keep the user's choice
      // because browsers do read the comment.)
      if ((thisTranspiler.options.sourceMap as SourceMapOption) !== SourceMapOption.None)
        thisTranspiler.options.sourceMap = SourceMapOption.External;
      const basePublicPath = targetBasePublicPath(compileTarget.os, letters("root/"));
      thisTranspiler.options.publicPath = kept(basePublicPath);
      if (outfile.length === 0) {
        outfile = basename(firstEntryPoint);
        const ext = extension(outfile);
        if (ext.length !== 0) outfile = outfile.subarray(0, outfile.length - ext.length);
        if (isText(outfile, "index")) {
          outfile = basename(dirname(firstEntryPoint) ?? letters("index"));
          wasRenamedFromIndex = !isText(outfile, "index");
        }
        if (isText(outfile, "bun")) outfile = basename(dirname(firstEntryPoint) ?? letters("bun"));
      }
      // If argv[0] is "bun" or "bunx", we don't check if the binary is standalone
      if (isText(outfile, "bun") || isText(outfile, "bunx")) {
        printTintedTo(
          Destination.Stderr,
          c =>
            `${c.r}${c.red}error${c.r}${c.d}:${c.r} cannot use --compile with an output file named 'bun' because bun won't realize it's a standalone executable. Please choose a different name for --outfile\n`,
        );
        exit(1);
      }
      thisTranspiler.options.compileEntryPointName = kept(basename(compileOutfile(outfile)));
    }
  }
  if (ctx.bundlerOptions.transformOnly as boolean) {
    // Check if any entry point is an HTML file
    for (const entryPoint of thisTranspiler.options.entryPoints) {
      if (hasSuffixComptime(entryPoint, letters(".html"))) {
        printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} HTML imports are only supported when bundling\n`);
        exit(1);
      }
    }
  }
  if (ctx.bundlerOptions.outdir.length === 0 && !ctx.bundlerOptions.compile && fetcher === null) {
    if (thisTranspiler.options.entryPoints.length > 1) {
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} Must use ${c.b}--outdir${c.r} when specifying more than one entry point.\n`,
      );
      exit(1);
    }
    if (thisTranspiler.options.codeSplitting) {
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} Must use ${c.b}--outdir${c.r} when code splitting is enabled\n`,
      );
      exit(1);
    }
  }
  const srcRootDirBuf = pinned(pathBufferPoolGet());
  try {
    let srcRootDir: Bytes;
    block: {
      const path: Bytes =
        ctx.bundlerOptions.rootDir.length !== 0 ? ctx.bundlerOptions.rootDir : defaultRootDir(thisTranspiler.options.entryPoints);
      // `Dir` is the owning RAII
      // handle; its Drop closes the fd when this block ends.
      const result = caught((): Fd => openDirAt(fdCwd(), path), ThrownSysErrorError);
      if (result instanceof ThrownSysErrorError) {
        const err = result.error;
        const p = quote(path);
        const p1 = err.getName();
        printTintedTo(
          Destination.Stderr,
          c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} could not open the root directory ${displayed(p)}: ${asUtf8(p1)}\n`,
        );
        exit(1);
      }
      const d = result as i32;
      const dir: Pinned<Dir> = new Dir(d);
      try {
        const result = caught((): Bytes => getFdPath(dir.fd, srcRootDirBuf.buf), ThrownSysErrorError);
        if (!(result instanceof ThrownSysErrorError)) {
          srcRootDir = result;
        } else {
          const err = result.error;
          const p = quote(path);
          const p1 = err.getName();
          printTintedTo(
            Destination.Stderr,
            c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} could not resolve the root directory ${displayed(p)}: ${asUtf8(p1)}\n`,
          );
          exit(1);
        }
        break block;
      } finally {
        dir.drop();
      }
    }
    thisTranspiler.options.rootDir = kept(srcRootDir);
    thisTranspiler.options.codeSplitting = ctx.bundlerOptions.codeSplitting;
    thisTranspiler.options.transformOnly = ctx.bundlerOptions.transformOnly;
    thisTranspiler.options.env.behavior = ctx.bundlerOptions.envBehavior;
    thisTranspiler.options.env.prefix = kept(ctx.bundlerOptions.envPrefix);
    if (ctx.bundlerOptions.production) thisTranspiler.env!.map.put(letters("NODE_ENV"), letters("production"));
    viaBundlerError(() => thisTranspiler.configureDefines());
    thisTranspiler.configureLinker();
    if (ctx.bundlerOptions.compile) thisTranspiler.options.targetOfC.become(ctx.bundlerOptions.compileTarget);
    // After configure_defines(): downloading the target reads proxy/TLS settings from the loaded env.
    let compileTargetBuiltins: CompileTargetBuiltins;
    if (
      ctx.bundlerOptions.compile &&
      ctx.bundlerOptions.bytecode &&
      (!ctx.bundlerOptions.compileTarget.isDefault() || ctx.bundlerOptions.compileExecutablePath !== null)
    ) {
      let section: Bytes | null | ThrownCompileError;
      try {
        const compileExecutablePath = ctx.bundlerOptions.compileExecutablePath;
        section = targetBuiltins(
          ctx.bundlerOptions.compileTarget,
          thisTranspiler.env!,
          compileExecutablePath !== null ? compileExecutablePath : null,
        );
      } catch (e) {
        if (!(e instanceof ThrownCompileError)) throw e;
        section = e;
      }
      if (!(section instanceof ThrownCompileError) && section !== null) {
        compileTargetBuiltins = { kind: CompileTargetBuiltinsKind.Target, value: section };
      } else if (!(section instanceof ThrownCompileError) && section === null) {
        compileTargetBuiltins = { kind: CompileTargetBuiltinsKind.None };
      } else {
        if (!(section instanceof ThrownCompileError)) unreachable();
        const err = section.error;
        printErrorln(asUtf8(compileErrorSlice(err)));
        exit(1);
      }
    } else {
      compileTargetBuiltins = { kind: CompileTargetBuiltinsKind.Host };
    }
    thisTranspiler.options.compileTargetBuiltins = compileTargetBuiltins;
    if (!thisTranspiler.options.production) thisTranspiler.options.conditions.appendSlice([letters("development")]);
    // Note: `resolver.opts` is the canonical
    // `BundleOptions` subset, distinct from the
    // bundler-side `BundleOptions<'a>`; re-project the mutated options.
    thisTranspiler.syncResolverOpts();
    thisTranspiler.resolver.envLoader = thisTranspiler.env;
    // Allow tsconfig.json overriding, but always set it to false if --production is passed.
    if (ctx.bundlerOptions.production || ctx.bundlerOptions.library) {
      thisTranspiler.options.jsx.development = false;
      thisTranspiler.resolver.opts.jsx.development = false;
    }
    const macros = ctx.debug.macros;
    switch (macros.kind) {
      case MacroOptionsKind.Disable:
        thisTranspiler.options.noMacros = true;
        break;
      case MacroOptionsKind.Map: {
        const macros2 = macros.value;
        // Note: `MacroOptions.Map` carries the
        // `MacroMap` redeclaration; the
        // bundler-side `options.macroRemap` is the resolver crate's
        // `StringArrayHashMap` shape. Re-key into that shape here.
        const remap = pinned(StringArrayHashMap.default2<Pinned<StringArrayHashMap<Bytes>>>());
        const bytess = macros2.keys.all();
        const arrayHashMaps = macros2.values.all();
        const count = Math.min(bytess.length, arrayHashMaps.length);
        for (let i = 0; i < count; i++) {
          const pkg = bytess[i];
          const imports = arrayHashMaps[i];
          const inner = pinned(StringArrayHashMap.default2<Bytes>());
          const importsBytess = imports.keys.all();
          const bytess2 = imports.values.all();
          const count2 = Math.min(importsBytess.length, bytess2.length);
          for (let i2 = 0; i2 < count2; i2++) {
            const name = importsBytess[i2];
            const path = bytess2[i2];
            inner.insert(name, kept(path));
          }
          remap.insert(pkg, inner);
        }
        thisTranspiler.options.macroRemap.become(remap);
        break;
      }
      case MacroOptionsKind.Unspecified:
        break;
    }
    let reachableFileCount: usize = 0;
    let minifyDuration: u64 = 0n;
    let inputCodeLength: u64 = 0n;
    // Note: `BundleV2.generateFromCli` takes `&'a mut Transpiler<'a>`,
    // which (with `'a = 'static` from the leaked arena) borrows
    // `thisTranspiler` for the rest of its life. Snapshot every options
    // field read after that point so the borrow checker is satisfied.
    const optOutputDir = kept(thisTranspiler.options.outputDir);
    const optLoaders = resultUnwrapOrOom<Pinned<StringArrayHashMap<LoaderLoader>>>(thisTranspiler.options.loaders.clone());
    const {
      minifyIdentifiers: optMinifyIdentifiers,
      minifyWhitespace: optMinifyWhitespace,
      minifySyntax: optMinifySyntax,
    } = thisTranspiler.options;
    const optPublicPath = kept(thisTranspiler.options.publicPath);
    const optOutputFormat = thisTranspiler.options.outputFormat;
    const optSourceMap = thisTranspiler.options.sourceMap;
    const optTransformOnly = thisTranspiler.options.transformOnly;
    const envPtr = thisTranspiler.env;
    let watcherKept: Pinned<OwnedWatcher> | null = null as Pinned<OwnedWatcher> | null;
    let watcher: Pinned<OwnedWatcher>;
    try {
      let outputFiles2: Pinned<Vec<Pinned<OutputFile>>>;
      if (ctx.bundlerOptions.transformOnly) {
        thisTranspiler.options.importPathFormat = ImportPathFormat.Relative;
        thisTranspiler.options.allowRuntime = false;
        // TODO: refactor this .transform function
        const result = viaBundlerError(() => thisTranspiler.transform(ctx.log, ctx.args.clone()));
        if (logRef.hasErrors()) {
          if (logRef.print(errorWriter()) === null) throw new ThrownRuntimeErrorError(fromError());
          if (result.errors.length !== 0 || result.outputFiles.length === 0) {
            flush();
            exitOrWatch(1, ctx.debug.hotReload === HotReload.Watch);
          }
        }
        outputFiles2 = vecOf(result.outputFiles);
      } else {
        // resolver.opts.entry_naming — field does not exist on the
        // resolver subset; bundler-side `entryNaming` is sufficient.
        if (ctx.bundlerOptions.outdir.length === 0 && outfile.length !== 0 && !ctx.bundlerOptions.compile) {
          thisTranspiler.options.entryNaming = immutableConcat([letters("./"), basename(outfile)]);
          const dir = dirname(outfile);
          if (dir !== null) ctx.bundlerOptions.outdir = kept(dir);
        }
        // Stack-owned Mini event loop so its tasks/concurrent_tasks queues
        // drop at scope exit; the arena bulk-free skips Drop. Outlives the
        // BACKREF passed to `generateFromCli`.
        const eventLoop: Gc<Ref<AnyEventLoop>> = new Ref<AnyEventLoop>(anyEventLoopInit());
        if (ctx.debug.hotReload === HotReload.Watch) {
          const next = enableHotModuleReloadingForBundler(thisTranspiler);
          if (watcherKept !== null) watcherKept.drop();
          watcher = next;
          watcherKept = watcher;
        }
        let buildResult: Pinned<BuildResult> | ThrownBundlerErrorError;
        try {
          const ref = new Ref<usize>(reachableFileCount);
          const ref2 = new Ref<u64>(minifyDuration);
          const ref3 = new Ref<u64>(inputCodeLength);
          try {
            buildResult = BundleV2.generateFromCli(thisTranspiler, eventLoop, ref, ref2, ref3, fetcher);
          } finally {
            reachableFileCount = ref.value;
            minifyDuration = ref2.value;
            inputCodeLength = ref3.value;
          }
        } catch (e) {
          if (!(e instanceof ThrownBundlerErrorError)) throw e;
          buildResult = e;
        }
        if (buildResult instanceof ThrownBundlerErrorError) {
          const err = buildResult.error;
          if (logRef.msgs.length !== 0) {
            if (logRef.print(errorWriter()) === null) throw new ThrownRuntimeErrorError(fromError());
          } else {
            viaError(() => writerWriteFmt(errorWriter(), `error: ${bundlerErrorErrorName(err)}`));
          }
          flush();
          exitOrWatch(1, ctx.debug.hotReload === HotReload.Watch);
        }
        // Write metafile if requested
        const metafileJson = buildResult.metafile;
        if (metafileJson !== null) {
          if (ctx.bundlerOptions.metafile.length !== 0) {
            // Use makeOpen which auto-creates parent directories on failure
            const result = caught(
              (): Pinned<File> => File.makeOpen(ctx.bundlerOptions.metafile, WRONLY | CREAT | TRUNC, 436),
              ThrownSysErrorError,
            );
            if (result instanceof ThrownSysErrorError) {
              const err = result.error;
              errSys(err, "could not open metafile {}", [displayed(quote(ctx.bundlerOptions.metafile))]);
              exitOrWatch(1, ctx.debug.hotReload === HotReload.Watch);
            }
            const file = result;
            let fileLives = true;
            try {
              const result = failureOf(() => file.writeAll(metafileJson), ThrownSysErrorError);
              if (!!(result instanceof ThrownSysErrorError)) {
                const err = result.error;
                errSys(err, "could not write metafile {}", [displayed(quote(ctx.bundlerOptions.metafile))]);
                exitOrWatch(1, ctx.debug.hotReload === HotReload.Watch);
              }
              fileLives = false;
              file.drop();
            } finally {
              if (fileLives) file.drop();
            }
          }
          // Write markdown metafile if requested
          if (ctx.bundlerOptions.metafileMd.length !== 0) {
            const result = caught((): Bytes => generateMarkdown(metafileJson), ThrownBundlerErrorError);
            let metafileMd: Bytes | null;
            if (!(result instanceof ThrownBundlerErrorError)) {
              const md = result;
              metafileMd = md;
            } else {
              const err = result.error;
              const p = bundlerErrorErrorName(err);
              printTintedTo(Destination.Stderr, c => `${c.yellow}warn${c.r}${c.d}:${c.r} Failed to generate markdown metafile: ${p}\n`);
              flush();
              metafileMd = null;
            }
            // md_content dropped at scope exit
            if (metafileMd !== null) {
              const mdContent = metafileMd;
              const result = caught(
                (): Pinned<File> => File.makeOpen(ctx.bundlerOptions.metafileMd, WRONLY | CREAT | TRUNC, 436),
                ThrownSysErrorError,
              );
              if (result instanceof ThrownSysErrorError) {
                const err = result.error;
                errSys(err, "could not open metafile-md {}", [displayed(quote(ctx.bundlerOptions.metafileMd))]);
                exitOrWatch(1, ctx.debug.hotReload === HotReload.Watch);
              }
              const file = result;
              let fileLives = true;
              try {
                const result = failureOf(() => file.writeAll(mdContent), ThrownSysErrorError);
                if (!!(result instanceof ThrownSysErrorError)) {
                  const err = result.error;
                  errSys(err, "could not write metafile-md {}", [displayed(quote(ctx.bundlerOptions.metafileMd))]);
                  exitOrWatch(1, ctx.debug.hotReload === HotReload.Watch);
                }
                fileLives = false;
                file.drop();
              } finally {
                if (fileLives) file.drop();
              }
            }
          }
        }
        outputFiles2 = buildResult.outputFiles.moved();
      }
      if (ctx.bundlerOptions.compile && ctx.bundlerOptions.compileAssets.length !== 0) {
        let result: true | ThrownString;
        try {
          collectCompileAssets(ctx.bundlerOptions.compileAssets.all(), compileOutfile(outfile), outputFiles2);
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownString)) throw e;
          result = e;
        }
        if (result instanceof ThrownString) {
          const msg = result.error;
          errGeneric("{}", [msg]);
          exitOrWatch(1, ctx.debug.hotReload === HotReload.Watch);
        }
      }
      if (ctx.bundlerOptions.dts) {
        let result: true | ThrownOutsideRootDirectory;
        try {
          addDeclarationFiles(takeDeclarationFiles(), srcRootDir, !ctx.bundlerOptions.transformOnly, outputFiles2);
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownOutsideRootDirectory)) throw e;
          result = e;
        }
        if (result instanceof ThrownOutsideRootDirectory) {
          const error = result.error;
          const message = pinned(new Buf());
          error.writeMessage(message);
          errGeneric("{}", [asUtf8(message.bytes())]);
          exitOrWatch(1, ctx.debug.hotReload === HotReload.Watch);
        }
        if (skipsTypedFilesFor !== null) warnAboutSkippedTypedFiles(skipsTypedFilesFor, logRef);
      }
      let compilerOptions: Pinned<Vec<[Pinned<Buf>, Json]>> = new Vec<[Pinned<Buf>, Json]>();
      if (writesTypedFiles) {
        const workingDirectory = FileSystem.get().topLevelDir();
        const tsconfigOverride = ctx.args.tsconfigOverride;
        const request = pinned(
          new TypedOutputs(
            workingDirectory,
            ctx.bundlerOptions.outdir,
            tsconfigOverride !== null ? tsconfigOverride : null,
            ctx.args.conditions.all(),
            optLoaders,
            dropsSourceMaps,
            /* writesPackageJson */ ctx.bundlerOptions.library,
          ),
        );
        compilerOptions = addTypedFiles(request, logRef, outputFiles2);
      }
      if (ctx.bundlerOptions.library) addPackageFiles(ctx, srcRootDir, compilerOptions, logRef, outputFiles2);
      const outputFiles = outputFiles2.all();
      const bundledEnd = nanoTimestamp();
      let hadErr: boolean = false;
      block3: {
        // Output::flush() runs at end of this block; see explicit calls below
        let writer: Pinned<Writer> = writerBuffered();
        let outputDir: Bytes = optOutputDir;
        // --outdir is not supported with --compile
        // but you can still use --outfile
        // in which case, we should set the output dir to the dirname of the outfile
        // https://github.com/oven-sh/bun/issues/8697
        const willBeOneFile = ctx.bundlerOptions.compile || (outputFiles.length === 1 && outputFiles[0].value.kind === ValueKind.Buffer);
        if (outputDir.length === 0 && outfile.length !== 0 && willBeOneFile) {
          outputDir = dirname(outfile) ?? letters(".");
          // With --compile, the bundler already named the entry point's chunk after the outfile.
          if (!ctx.bundlerOptions.compile) {
            const next = kept(basename(outfile));
            outputFiles[0].destPath = next;
          }
        }
        if (!ctx.bundlerOptions.compile && outfile.length === 0 && outputFiles.length === 1 && ctx.bundlerOptions.outdir.length === 0) {
          // if --no-bundle is passed, it won't have an output dir
          const x = outputFiles[0].value;
          if (x.kind === ValueKind.Buffer) {
            const bytes = x.bytes;
            try {
              writer.writeAll(bytes);
            } catch (e) {
              if (!(e instanceof ThrownErrorError)) throw e;
              throw new ThrownRuntimeErrorError(errorFromErrorError(e.error));
            }
          }
          flush();
          break block3;
        }
        let rootPath: Bytes = outputDir;
        if (rootPath.length === 0 && ctx.args.entryPoints.length === 1) rootPath = dirname(ctx.args.entryPoints.room[0]) ?? letters(".");
        let rootDir: Pinned<Dir>;
        if (rootPath.length === 0 || isText(rootPath, ".")) {
          rootDir = Dir.cwd();
        } else {
          let kept2: Pinned<Dir> | null = null as Pinned<Dir> | null;
          try {
            let dir: Pinned<Dir> | ThrownSysErrorError;
            try {
              const made = Dir.cwd();
              kept2 = made;
              dir = made.makeOpenPath(rootPath, OpenDirOptions.default());
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              dir = e;
            }
            if (!(dir instanceof ThrownSysErrorError)) {
              rootDir = dir;
            } else {
              const err = dir.error;
              errSys(err, "could not open output directory {}", [displayed(quote(rootPath))]);
              exitOrWatch(1, ctx.debug.hotReload === HotReload.Watch);
            }
          } finally {
            if (kept2 !== null) kept2.drop();
          }
        }
        try {
          let maxPathLen: usize = 0;
          let sizePadding: usize = 0;
          const isNarrow = summaryIgnoresDotSlash(outputFiles);
          for (const f of outputFiles) {
            const padding = 2 + bitOf(startsWithText(f.destPath, "./") && !isNarrow);
            maxPathLen = Math.max(maxPathLen, trimPrefix(f.destPath, letters("./")).length + padding);
            sizePadding = Math.max(sizePadding, bunCoreFmtCount(displayed(size(f.size, sizeFormatterOptionsDefault()))));
          }
          if (ctx.bundlerOptions.compile) {
            printSummary(
              bundledEnd,
              minifyDuration,
              optMinifyIdentifiers || optMinifyWhitespace || optMinifySyntax,
              usizeOf(inputCodeLength),
              reachableFileCount,
              outputFiles,
            );
            flush();
            const isCrossCompile = !compileTarget.isDefault();
            outfile = compileOutfile(outfile);
            let outfileOwned: Pinned<Buf>;
            if (compileTarget.os === OperatingSystem.Windows && !hasSuffixComptime(outfile, letters(".exe"))) {
              outfileOwned = new Buf();
              addAsUtf8(outfileOwned, outfile);
              outfileOwned.addShort(0x6578652en, 4);
              outfile = outfileOwned.bytes();
            } else if (wasRenamedFromIndex && !isText(outfile, "index")) {
              // If we're going to fail due to EISDIR, we should instead pick a different name.
              const path = pinned(GenericPath.fromU8(outfile));
              let holds: boolean;
              try {
                holds = directoryExistsAt(rootDir.fd, path.asSlice());
              } catch (e) {
                if (!(e instanceof ThrownSysErrorError)) throw e;
                holds = false;
              }
              if (holds) outfile = letters("index");
            }
            if (ctx.bundlerOptions.keepsEntryPoints) {
              const isEntryPoint = (file: Pinned<OutputFile>): boolean => file.outputKind === OutputKind.EntryPoint;
              const bytess = ctx.args.entryPoints.all();
              let checked: true | ThrownCompileFailure;
              try {
                const list = mappedList<Bytes, Bytes>(bytess, item => item);
                const vec = pinned(new Vec<Bytes>());
                for (const outputFile of outputFiles) {
                  if (!isEntryPoint(outputFile)) continue;
                  vec.push(cowDeref_U8s(outputFile.srcPath));
                }
                checkEntryPointsAreKept(outfile, list.all(), vec.all());
                checked = true;
              } catch (e) {
                if (!(e instanceof ThrownCompileFailure)) throw e;
                checked = e;
              }
              if (checked instanceof ThrownCompileFailure) {
                const failure = checked.error;
                exitWithFailure(logRef, RequestOrigin.CompileCommand, compileTarget, failure);
              }
            }
            let flags: Flags = 0;
            if (!ctx.bundlerOptions.compileAutoloadDotenv) flags = (flags | FLAGS_DISABLE_DEFAULT_ENV_FILES) >>> 0;
            if (!ctx.bundlerOptions.compileAutoloadBunfig) flags = (flags | FLAGS_DISABLE_AUTOLOAD_BUNFIG) >>> 0;
            if (!ctx.bundlerOptions.compileAutoloadTsconfig) flags = (flags | FLAGS_DISABLE_AUTOLOAD_TSCONFIG) >>> 0;
            if (!ctx.bundlerOptions.compileAutoloadPackageJson) flags = (flags | FLAGS_DISABLE_AUTOLOAD_PACKAGE_JSON) >>> 0;
            let plan: Pinned<TrimPlan> | null | ThrownCompileFailure;
            try {
              const compileExecutablePath = ctx.bundlerOptions.compileExecutablePath;
              const compileExecArgv = ctx.bundlerOptions.compileExecArgv;
              plan = planBundleTrimming(
                compileTarget,
                outputFiles,
                envPtr!,
                compileExecutablePath !== null ? compileExecutablePath : null,
                compileExecArgv !== null ? compileExecArgv : NOTHING,
                flags,
                ctx.bundlerOptions.trim,
              );
            } catch (e) {
              if (!(e instanceof ThrownCompileFailure)) throw e;
              plan = e;
            }
            if (plan instanceof ThrownCompileFailure) {
              const failure = plan.error;
              exitWithFailure(logRef, RequestOrigin.BuildFlag, compileTarget, failure);
            }
            const additions = pinned(new ExecutableAdditions(null, plan, ExecutableDetails.default().moved()));
            let compileResult: CompileResult | ThrownStandaloneGraphErrorError;
            try {
              const compileExecArgv = ctx.bundlerOptions.compileExecArgv;
              const compileExecutablePath = ctx.bundlerOptions.compileExecutablePath;
              compileResult = toExecutable(
                compileTarget,
                outputFiles,
                rootDir.fd,
                optPublicPath,
                outfile,
                envPtr!,
                optOutputFormat,
                ctx.bundlerOptions.windows,
                compileExecArgv !== null ? compileExecArgv : NOTHING,
                compileExecutablePath !== null ? compileExecutablePath : null,
                flags,
                ctx.bundlerOptions.compileJitPolicy,
                additions,
              );
            } catch (e) {
              if (!(e instanceof ThrownStandaloneGraphErrorError)) throw e;
              compileResult = e;
            }
            if (compileResult instanceof ThrownStandaloneGraphErrorError) {
              const err = compileResult.error;
              printErrorln(`failed to create executable: ${standaloneGraphErrorErrorName(err)}`);
              exit(1);
            }
            const r = compileResult;
            if (r.kind === CompileResultKind.Err) {
              const err2 = r.value;
              printErrorln(asUtf8(compileErrorSlice(err2)));
              exit(1);
            }
            // Write external sourcemap files next to the compiled executable.
            // With --splitting, there can be multiple .map files (one per chunk).
            if (optSourceMap === SourceMapOption.External) {
              for (const f of outputFiles) {
                if (f.outputKind === OutputKind.Sourcemap && f.value.kind === ValueKind.Buffer) {
                  const x = f.value as OutputFileValue;
                  if (x.kind !== ValueKind.Buffer) continue;
                  const bytes = x.bytes;
                  if (bytes.length === 0) continue;
                  let mapBasenameOwned: Pinned<Buf>;
                  // Use the sourcemap's own dest_path basename if available,
                  // otherwise fall back to {outfile}.map
                  let mapBasename: Bytes;
                  if (f.destPath.length !== 0) {
                    mapBasename = basename(f.destPath);
                  } else {
                    const exeBase = basename(outfile);
                    mapBasenameOwned = new Buf();
                    if (compileTarget.os === OperatingSystem.Windows && !hasSuffixComptime(exeBase, letters(".exe"))) {
                      addAsUtf8(mapBasenameOwned, exeBase);
                      mapBasenameOwned.addShort(0x70616d2e6578652en, 8);
                    } else {
                      addAsUtf8(mapBasenameOwned, exeBase);
                      mapBasenameOwned.addShort(0x70616d2en, 4);
                    }
                    mapBasename = mapBasenameOwned.bytes();
                  }
                  // root_dir already points to the outfile's parent directory,
                  // so use map_basename (not a path with directory components)
                  // to avoid writing to a doubled directory path.
                  let result: usize | ThrownSysErrorError;
                  try {
                    result = writeFile(
                      new WriteFileArgs(
                        { kind: WriteFileDataKind.Buffer, buffer: bytes },
                        /* dirfd */ rootDir.fd,
                        { kind: PathOrFileDescriptorKind.Path, value: mapBasename },
                        /* mode */ 438,
                      ),
                    );
                  } catch (e) {
                    if (!(e instanceof ThrownSysErrorError)) throw e;
                    result = e;
                  }
                  if (result instanceof ThrownSysErrorError) {
                    const err2 = result.error;
                    errSys(err2, "failed to write sourcemap file '{}'", [asUtf8(mapBasename)]);
                    hadErr = true;
                  }
                }
              }
            }
            const compiledElapsed: i64 = wrapI64(nanoTimestamp().sub(bundledEnd).low) / wrapI64(NS_PER_MS);
            const compiledElapsedDigitCount = Math.max(4 - i64DigitCount(maxI64(compiledElapsed, 0n)), 0);
            const paddingBuf = repeated(ch(" "), 16);
            const padding_ = paddingBuf.subarray(0, compiledElapsedDigitCount);
            printTo(Destination.Stdout, asUtf8(padding_));
            printElapsedStdoutTrim(Number(compiledElapsed));
            const trimmedSize = pinned(new Buf());
            writeTrimmedSize(additions.details, trimmedSize);
            const p2 = compileTarget.os === OperatingSystem.Windows && !hasSuffixComptime(outfile, letters(".exe")) ? ".exe" : "";
            const p02 = outfile;
            const trimmedSizeP = trimmedSize.bytes();
            printTintedTo(
              Destination.Stdout,
              c => ` ${c.green}compile${c.r}  ${c.b}${c.blue}${asUtf8(p02)}${p2}${c.r}${asUtf8(trimmedSizeP)}`,
            );
            if (isCrossCompile) {
              printTintedTo(Destination.Stdout, c => ` ${c.r}${c.d}${displayed(compileTarget)}${c.r}\n`);
            } else if (enableColorFor(Destination.Stdout)) {
              printTo(Destination.Stdout, "\n");
            } else {
              printTo(Destination.Stdout, "\n");
            }
            flush();
            for (const line of collectTrimLogLines(additions.details, ctx.bundlerOptions.trim).all()) printErrorln(asUtf8(line.bytes()));
            flush();
            break block3;
          }
          if (logRef.errors === 0) {
            if (optTransformOnly) {
              const p = nanoTimestamp().sub(cliStartTime()).sdiv(new Wide(0xf4240n, 0n));
              printTintedTo(Destination.Stdout, c => `${c.green}Transpiled file in ${p.signedText()}ms${c.r}\n`);
            } else {
              const p = reachableFileCount;
              const p2 = reachableFileCount === 1 ? "" : "s";
              const p3 = nanoTimestamp().sub(cliStartTime()).sdiv(new Wide(0xf4240n, 0n));
              printTintedTo(Destination.Stdout, c => `${c.green}Bundled ${p} module${p2} in ${p3.signedText()}ms${c.r}\n`);
            }
            printTo(Destination.Stdout, `\n`);
            flush();
          }
          for (const f of outputFiles) {
            sizePadding = Math.max(sizePadding, bunCoreFmtCount(displayed(size(f.size, sizeFormatterOptionsDefault()))));
          }
          for (const f of outputFiles) {
            let result: true | ThrownBundlerErrorError;
            try {
              f.writeToDisk(rootDir.fd);
              result = true;
            } catch (e) {
              if (!(e instanceof ThrownBundlerErrorError)) throw e;
              result = e;
            }
            if (result instanceof ThrownBundlerErrorError) {
              const err = result.error;
              outputErr(errorErrNameName(err), "failed to write file '{}'", [displayed(quote(f.destPath))]);
              hadErr = true;
              continue;
            }
            const relPath = trimPrefix(f.destPath, letters("./"));
            // Print summary
            const paddingCount = Math.max(2, Math.max(relPath.length, maxPathLen) - relPath.length);
            try {
              const ref = new Ref<Pinned<Writer>>(writer);
              try {
                splatByteAll_IoWriterCellU8s(ref, ch(" "), 2);
              } finally {
                writer = ref.value;
              }
            } catch (e) {
              if (!(e instanceof ThrownErrorError)) throw e;
              throw new ThrownRuntimeErrorError(errorFromErrorError(e.error));
            }
            if (enableAnsiColorsStdout()) {
              try {
                const outputKind = f.outputKind;
                let input: string;
                switch (outputKind) {
                  case OutputKind.EntryPoint:
                    input = "<blue>";
                    break;
                  case OutputKind.Chunk:
                    input = "<cyan>";
                    break;
                  case OutputKind.Asset:
                    if (isDeclarationFile(f)) {
                      input = "<d>";
                      break;
                    }
                    if (isTypedFile(f)) {
                      input = "<d>";
                      break;
                    }
                    input = "<magenta>";
                    break;
                  case OutputKind.Sourcemap:
                  case OutputKind.Bytecode:
                  case OutputKind.ModuleInfo:
                  case OutputKind.BuiltinBytecode:
                  case OutputKind.BytecodeStringTable:
                  case OutputKind.BytecodePayload:
                  case OutputKind.ModuleInfoStringTable:
                  case OutputKind.PrelinkedModuleGraph:
                    input = "<d>";
                    break;
                  default:
                    input = "<green>";
                    break;
                }
                writer.writeAll(strIntoPrettyBuf(input, true).bytes());
              } catch (e) {
                if (!(e instanceof ThrownErrorError)) throw e;
                throw new ThrownRuntimeErrorError(errorFromErrorError(e.error));
              }
            }
            try {
              writer.writeAll(relPath);
            } catch (e) {
              if (!(e instanceof ThrownErrorError)) throw e;
              throw new ThrownRuntimeErrorError(errorFromErrorError(e.error));
            }
            if (enableAnsiColorsStdout()) {
              // highlight big files
              const outputKind = f.outputKind;
              const warnThreshold =
                outputKind === OutputKind.EntryPoint || outputKind === OutputKind.Chunk
                  ? 0x20000
                  : outputKind === OutputKind.Asset
                    ? 0x1000000
                    : USIZE_MAX;
              if (f.size > warnThreshold) {
                try {
                  writer.writeAll(strIntoPrettyBuf("<yellow>", true).bytes());
                } catch (e) {
                  if (!(e instanceof ThrownErrorError)) throw e;
                  throw new ThrownRuntimeErrorError(errorFromErrorError(e.error));
                }
              } else {
                try {
                  writer.writeAll(letters("\u001b[0m"));
                } catch (e) {
                  if (!(e instanceof ThrownErrorError)) throw e;
                  throw new ThrownRuntimeErrorError(errorFromErrorError(e.error));
                }
              }
            }
            try {
              const ref = new Ref<Pinned<Writer>>(writer);
              try {
                splatByteAll_IoWriterCellU8s(ref, ch(" "), paddingCount);
              } finally {
                writer = ref.value;
              }
            } catch (e) {
              if (!(e instanceof ThrownErrorError)) throw e;
              throw new ThrownRuntimeErrorError(errorFromErrorError(e.error));
            }
            try {
              writerWriteFmt(writer, `${displayed(size(f.size, sizeFormatterOptionsDefault()))}  `);
            } catch (e) {
              if (!(e instanceof ThrownErrorError)) throw e;
              throw new ThrownRuntimeErrorError(errorFromErrorError(e.error));
            }
            try {
              const formatter = new Formatter();
              size(f.size, sizeFormatterOptionsDefault()).fmt(formatter);
              const ref = new Ref<Pinned<Writer>>(writer);
              try {
                splatByteAll_IoWriterCellU8s(ref, ch(" "), sizePadding - bunCoreFmtCount(formatter.text));
              } finally {
                writer = ref.value;
              }
            } catch (e) {
              if (!(e instanceof ThrownErrorError)) throw e;
              throw new ThrownRuntimeErrorError(errorFromErrorError(e.error));
            }
            if (enableAnsiColorsStdout()) {
              try {
                writer.writeAll(letters("\u001b[2m"));
              } catch (e) {
                if (!(e instanceof ThrownErrorError)) throw e;
                throw new ThrownRuntimeErrorError(errorFromErrorError(e.error));
              }
            }
            try {
              const outputKind = f.outputKind;
              let x: string;
              switch (outputKind) {
                case OutputKind.EntryPoint:
                  x = "entry point";
                  break;
                case OutputKind.Chunk:
                  x = "chunk";
                  break;
                case OutputKind.Asset:
                  if (isDeclarationFile(f)) {
                    x = "declaration";
                    break;
                  }
                  if (isTypedFile(f)) {
                    x = "aot source";
                    break;
                  }
                  x = "asset";
                  break;
                case OutputKind.Sourcemap:
                  x = "source map";
                  break;
                case OutputKind.Bytecode:
                  x = "bytecode";
                  break;
                case OutputKind.ModuleInfo:
                  x = "module info";
                  break;
                case OutputKind.BuiltinBytecode:
                  x = "builtin bytecode";
                  break;
                case OutputKind.BytecodeStringTable:
                  x = "bytecode strings";
                  break;
                case OutputKind.BytecodePayload:
                  x = "bytecode payload";
                  break;
                case OutputKind.ModuleInfoStringTable:
                  x = "module info strings";
                  break;
                case OutputKind.PrelinkedModuleGraph:
                  x = "module graph";
                  break;
                case OutputKind.MetafileJson:
                  x = "metafile json";
                  break;
                default:
                  x = "metafile markdown";
                  break;
              }
              writerWriteFmt(writer, `(${x})`);
            } catch (e) {
              if (!(e instanceof ThrownErrorError)) throw e;
              throw new ThrownRuntimeErrorError(errorFromErrorError(e.error));
            }
            if (enableAnsiColorsStdout()) {
              try {
                writer.writeAll(letters("\u001b[0m"));
              } catch (e) {
                if (!(e instanceof ThrownErrorError)) throw e;
                throw new ThrownRuntimeErrorError(errorFromErrorError(e.error));
              }
            }
            try {
              writer.writeAll(letters("\n"));
            } catch (e) {
              if (!(e instanceof ThrownErrorError)) throw e;
              throw new ThrownRuntimeErrorError(errorFromErrorError(e.error));
            }
          }
          printTo(Destination.Stdout, `\n`);
          flush();
        } finally {
          rootDir.drop();
        }
      }
      if (logRef.print(errorWriter()) === null) throw new ThrownRuntimeErrorError(fromError());
      exitOrWatch(hadErr ? 1 : 0, ctx.debug.hotReload === HotReload.Watch);
    } finally {
      if (watcherKept !== null) watcherKept.drop();
    }
    unreachable();
  } finally {
    srcRootDirBuf.drop();
  }
  unreachable();
}

/** Otherwise the column of names is one wider. */
function summaryIgnoresDotSlash(outputs: Lasting<Pinned<OutputFile>[]>): boolean {
  const paths = (): Lasting<Bytes[]> => {
    const all = pinned(new Vec<Bytes>());
    all.reserve(outputs.length);
    for (const output of outputs) all.push(output.destPath);
    return all.all();
  };
  if (outputs.length <= 8) {
    const ref: Gc<Ref<Lasting<Bytes[]>>> = new Ref<Lasting<Bytes[]>>(paths());
    let found: boolean = true;
    for (;;) {
      const left = ref.value;
      if (left.length === 0) break;
      ref.value = subarray(left, 1);
      if (!startsWithText(left[0], "./")) {
        found = false;
        break;
      }
    }
    return found;
  }
  const first = outputs[0].destPath;
  let index: usize = 0;
  const left = paths();
  let best: usize | null = null;
  let top: usize | null = null;
  for (const item of left) {
    const item2 = item.length;
    if (top === null || orderOf(item2, top) < 0) {
      best = item2;
      top = item2;
    }
  }
  const shortest = best ?? 0;
  const left2 = paths();
  let holds: boolean = false;
  for (let i = 1; i < left2.length; i++) {
    const other = left2[i];
    while (index + 1 < shortest && first[index] === other[index]) index++;
    if (index > 0 && isSep(first[index])) {
      holds = true;
      break;
    }
  }
  return holds;
}

export function compileOutfile(outfile: Bytes): Bytes {
  "use inline";
  if (outfile.length === 0 || isText(outfile, ".") || isText(outfile, "..") || isText(outfile, "../")) return letters("index");
  return outfile;
}

function printSummary(
  bundledEnd: Wide,
  minifyDuration: u64,
  minified: boolean,
  inputCodeLength: usize,
  reachableFileCount: usize,
  outputFiles: Lasting<Pinned<OutputFile>[]>,
): void {
  const paddingBuf = repeated(ch(" "), 16);
  const bundleUntilNow: i64 = wrapI64(bundledEnd.sub(cliStartTime()).low) / wrapI64(NS_PER_MS);
  let bundleElapsed: i64;
  if (minified) {
    const x = minifyDuration & 0x7fffffffffffffffn;
    bundleElapsed = wrapI64(bundleUntilNow - wrapI64(x));
  } else {
    bundleElapsed = bundleUntilNow;
  }
  const minifiedDigitCount = Math.max(4 - u64DigitCount(minifyDuration), 0);
  if (minified) {
    const p = paddingBuf.subarray(0, minifiedDigitCount);
    if (enableColorFor(Destination.Stdout)) printTo(Destination.Stdout, asUtf8(p));
    else printTo(Destination.Stdout, asUtf8(p));
    printElapsedStdoutTrim(Number(minifyDuration));
    let totalSize: u64 = 0n;
    for (const f of outputFiles) if (f.loader === LoaderLoader.Js) totalSize = wrapU64(totalSize + u64(f.sizeWithoutSourcemap));
    // this isn't an exact size
    // we may inject sourcemaps or comments or import paths
    const delta = wrapI64(new Wide(u64(inputCodeLength), 0n).sub(new Wide(totalSize, 0n)).low);
    if (delta > 0x400n) {
      const p03 = size(usizeOf(wrapU64(delta)), sizeFormatterOptionsDefault());
      if (enableColorFor(Destination.Stdout)) {
        const formatter = new Formatter();
        p03.fmt(formatter);
        printTo(Destination.Stdout, `  \u001b[32mminify\u001b[0m  -${formatter.text} \u001b[2m(estimate)\u001b[0m\n`);
      } else {
        const formatter = new Formatter();
        p03.fmt(formatter);
        printTo(Destination.Stdout, `  minify  -${formatter.text} (estimate)\n`);
      }
    } else if (-delta > 0x400n) {
      const p03 = size(usizeOf(wrapU64(-delta)), sizeFormatterOptionsDefault());
      if (enableColorFor(Destination.Stdout)) {
        const formatter = new Formatter();
        p03.fmt(formatter);
        printTo(Destination.Stdout, `  \u001b[1mminify\u001b[0m   +${formatter.text} \u001b[2m(estimate)\u001b[0m\n`);
      } else {
        const formatter = new Formatter();
        p03.fmt(formatter);
        printTo(Destination.Stdout, `  minify   +${formatter.text} (estimate)\n`);
      }
    } else if (enableColorFor(Destination.Stdout)) {
      printTo(Destination.Stdout, `  \u001b[1mminify\u001b[0m\n`);
    } else {
      printTo(Destination.Stdout, `  minify\n`);
    }
  }
  const bundleElapsedDigitCount = Math.max(4 - i64DigitCount(maxI64(bundleElapsed, 0n)), 0);
  const p = paddingBuf.subarray(0, bundleElapsedDigitCount);
  if (enableColorFor(Destination.Stdout)) printTo(Destination.Stdout, asUtf8(p));
  else printTo(Destination.Stdout, asUtf8(p));
  printElapsedStdoutTrim(Number(bundleElapsed));
  if (enableColorFor(Destination.Stdout)) {
    printTo(Destination.Stdout, `  \u001b[32mbundle\u001b[0m  ${reachableFileCount} modules\n`);
  } else {
    printTo(Destination.Stdout, `  bundle  ${reachableFileCount} modules\n`);
  }
}

/** Names are stored as valid UTF-8, so two names that differ only in invalid bytes collide. */
export function toEmbeddedName(name: Bytes): Buf {
  return Buf.ofText(asUtf8(name));
}

export function collectCompileAssets(assets: Lasting<Bytes[]>, outfile: Bytes, out: Pinned<Vec<Pinned<OutputFile>>>): void {
  const fail = (err: Pinned<SysErrorError>): void => {
    throw new ThrownString(`failed to read asset ${displayed(quote(err.path))}: ${displayed(err)}`);
  };
  const entryName = basename(outfile);
  const seen = pinned(StringArrayHashMap.default2<true>());
  for (const f of out.all()) {
    if (!outputKindIsFileInStandaloneMode(f.outputKind)) continue;
    seen.putTrue(withoutLeadingDotSlash(f.destPath), true);
  }
  const push = (out: Pinned<Vec<Pinned<OutputFile>>>, asset: Bytes, dest: Pinned<Buf>, bytes: Pinned<Buf>): void => {
    const dest2 = pinned(toEmbeddedName(dest.bytes()));
    if (seen.containsKey(dest2.bytes())) {
      throw new ThrownString(`asset ${displayed(quote(asset))} collides with another embedded file at ${displayed(quote(dest2.bytes()))}`);
    }
    seen.putTrue(dest2.bytes(), true);
    out.push(
      new OutputFile(
        LoaderLoader.File,
        LoaderLoader.File,
        /* srcPath */ cowDefault_739<Bytes, Pinned<Buf>>(vecExprFlagsDefault),
        { kind: ValueKind.Buffer, bytes: bytes.bytes() },
        /* size */ bytes.length,
        /* sizeWithoutSourcemap */ bytes.length,
        ContentHash.short(0n),
        /* isExecutable */ false,
        /* sourceMapIndex */ 0xffffffff,
        /* bytecodeIndex */ 0xffffffff,
        /* moduleInfoIndex */ 0xffffffff,
        OutputKind.Asset,
        dest2.bytes(),
        Side.Client,
        /* entryPointIndex */ null,
        /* referencedCssChunks */ [],
        /* sourceIndex */ 0xffffffff,
        BakeExtra.default(),
        /* loadOrder */ 0xffffffff,
        /* loadsAtStartup */ false,
        /* prelinkedModuleIndex */ 0xffffffff,
        /* bytecodeEntryOffset */ 0,
      ),
    );
  };
  const cwd = fdCwd();
  for (const asset of assets) {
    const assetTrimmed = withoutTrailingSep(asset);
    const base = basename(assetTrimmed);
    if (base.length === 0 || isText(base, ".") || isText(base, "..")) {
      fail(SysErrorError.fromCode(SystemErrno.EINVAL, TAG_open).withPath(asset));
      return;
    }
    if (isSame(base, entryName)) {
      throw new ThrownString(`asset ${displayed(quote(asset))} would embed at the same path as the entry point; use a different outfile`);
    }
    if (containsChar(assetTrimmed, 0)) {
      fail(SysErrorError.fromCode(SystemErrno.ENAMETOOLONG, TAG_open).withPath(asset));
      return;
    }
    let result: Pinned<Stat> | ThrownSysErrorError;
    try {
      const self = pinned(GenericPath.fromU8(assetTrimmed));
      result = stat(self.asSlice());
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      result = e;
    }
    if (result instanceof ThrownSysErrorError) {
      fail(result.error.withPath(asset));
      return;
    }
    const st = result;
    if (ISDIR(st.stMode)) {
      const result = caught(() => openDirForIteration(cwd, assetTrimmed), ThrownSysErrorError);
      if (result instanceof ThrownSysErrorError) {
        fail(result.error.withPath(asset));
        return;
      }
      const d = result as i32;
      const dir: Pinned<File> = File.fromFd(d);
      using dir2: Pinned<File> = dir;
      const w = walk(dir.handle, [], []);
      let wLives = true;
      let walker: Pinned<Walker>;
      try {
        wLives = false;
        walker = w;
      } finally {
        if (wLives) dropWalker(w);
      }
      using walker2: Pinned<Walker> = walker;
      walker.resolveUnknownEntryTypes = true;
      for (;;) {
        let walkerEntry: WalkerEntry | null | ThrownSysErrorError;
        try {
          walkerEntry = walker.next();
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          walkerEntry = e;
        }
        if (!(!(walkerEntry instanceof ThrownSysErrorError) && walkerEntry !== null)) {
          if (!(walkerEntry instanceof ThrownSysErrorError) && walkerEntry === null) break;
          if (!(walkerEntry instanceof ThrownSysErrorError)) unreachable();
          fail(walkerEntry.error.withPath(asset));
          return;
        }
        const entry = walkerEntry;
        if (entry.kind !== FileKind.File) continue;
        const rel = pinned(Buf.of(entry.path));
        const b = caught((): Pinned<Buf> => File.readFromFd(entry.dir, entry.basename), ThrownSysErrorError);
        if (b instanceof ThrownSysErrorError) {
          fail(b.error.withPath(entry.path));
          return;
        }
        const dest = pinned(new Buf(base.length + 1 + rel.length));
        dest.add(base);
        dest.push(ch("/"));
        dest.add(rel.bytes());
        push(out, asset, dest, b);
      }
    } else if (ISREG(st.stMode)) {
      const b = caught((): Pinned<Buf> => File.readFromFd(cwd, assetTrimmed), ThrownSysErrorError);
      if (b instanceof ThrownSysErrorError) {
        fail(b.error.withPath(asset));
        return;
      }
      push(out, asset, pinned(Buf.of(base)), b);
    } else {
      throw new ThrownString(`asset ${displayed(quote(asset))} is not a regular file or directory`);
    }
  }
}

/** What `--trim` removes from an executable whose program is bundled and not compiled. */
export function planBundleTrimming(
  target: Pinned<CompileTarget>,
  outputFiles: Lasting<Pinned<OutputFile>[]>,
  env: Pinned<DotenvEnvLoaderLoader>,
  executablePath: Bytes | null,
  execArgv: Bytes,
  flags: Flags,
  trim: Pinned<TrimRequest>,
): Pinned<TrimPlan> | null {
  if (!trim.isEnabled()) return null;
  const embedsSourceMaps = outputFiles.some(x => x.outputKind === OutputKind.Sourcemap);
  const settings = trimSettingsOf(flags, execArgv, embedsSourceMaps);
  const used = UsedFeatures.withCause(UnseenCodeCause.ProgramNotCompiled);
  let template: Bytes;
  try {
    template = targetExecutable(target, env, executablePath);
  } catch (e) {
    if (!(e instanceof ThrownCompileError)) throw e;
    throw new ThrownCompileFailure({ kind: CompileFailureKind.Executable, value: e.error });
  }
  return planTrimming(used, settings, trim, zBoxAsZstr(template));
}

export function collectTrimLogLines(executable: Pinned<ExecutableDetails>, trim: Pinned<TrimRequest>): Vec<Pinned<Buf>> {
  "use inline";
  const lines = pinned(new Vec<Pinned<Buf>>());
  const summary = executable.trimSummary;
  if (summary !== null) {
    const writeLines = trim.logs ? writeLogLines : writeWarningLines;
    writeLines(summary, lines);
  }
  return lines.moved();
}
