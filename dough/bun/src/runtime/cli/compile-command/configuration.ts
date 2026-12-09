"use on demand";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, endsWithText, isSame, isText, kept } from "../../../../rust/bytes.ts";
import { caught, unreachable } from "../../../../rust/core.ts";
import { displayed } from "../../../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../../../rust/highway.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { Vec, mappedList, pinned, roomy, vecOf } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { writeNoteRow } from "../../../aot/report/build-rows.ts";
import { ImportKind, Log } from "../../../ast/index.ts";
import { ReactCompilerMode } from "../../../ast/runtime.ts";
import { targetIsServerSide } from "../../../ast/target.ts";
import { OperatingSystem } from "../../../bun-core/env.ts";
import { ThrownErrorError } from "../../../bun-core/error.ts";
import { quote } from "../../../bun-core/fmt.ts";
import { Destination, enableAnsiColorsStderr, errGeneric, errSys, printTintedTo } from "../../../bun-core/output.ts";
import { containsChar, hasSuffixComptime } from "../../../bun-core/string/immutable.ts";
import { type Fd, fdCwd } from "../../../bun-core/util.ts";
import { expandEntryPoints, expandEntryPoints_VecU8 } from "../../../bundler/aot/options.ts";
import {
  CompileMode,
  type CompileTargetBuiltins,
  CompileTargetBuiltinsKind,
  SourceMapOption,
  sourceMapOptionFromApi,
} from "../../../bundler/options.ts";
import { Transpiler } from "../../../bundler/transpiler.ts";
import { StringArrayHashMap } from "../../../collections/array-hash-map.ts";
import { match } from "../../../glob/matcher.ts";
import { type AllowUnresolved, AllowUnresolvedKind, Features, allowUnresolvedFromStrings } from "../../../js-parser/parser.ts";
import { type Cow, CowKind } from "../../../model/alloc/borrow.ts";
import { alloc, allocSliceCopy2 } from "../../../model/alloc/mimalloc-arena.ts";
import { exit } from "../../../model/core.ts";
import { errorWriter, flush } from "../../../model/core/output.ts";
import type { AnyEventLoop } from "../../../model/event-loop/any-event-loop.ts";
import { Format } from "../../../options-types/bundle-enums.ts";
import type { CompileTarget } from "../../../options-types/compile-target.ts";
import { type ContextData, MacroOptionsKind } from "../../../options-types/context.ts";
import { Loader, LoaderMap, StringMap } from "../../../options-types/schema.ts";
import { basename, dirname, extension, isAbsolute, withoutTrailingSep } from "../../../paths/index.ts";
import { GenericPath } from "../../../paths/path.ts";
import { pathBufferPoolGet } from "../../../paths/path-buffer-pool.ts";
import { ThrownResolverErrorError } from "../../../resolver/error.ts";
import { FileSystem } from "../../../resolver/index.ts";
import type { Result } from "../../../resolver/result.ts";
import { compileOutfile } from "../build-command.ts";
import { BundlerInputs, type CompileProduct, CompileRequest, ExecutableSettings, type RequestOrigin } from "../compile-command.ts";
import {
  type EntryPointError,
  NamedEntryPointKind,
  ThrownEntryPointError,
  entryPointErrorWriteMessage,
  findDefaultEntryPoint,
  findNamedEntryPoint,
  findPackageName,
  isScriptWithoutExtension,
} from "./entry-points.ts";
import { filesInMemory } from "../run-compiled.ts";
import { reactCompilerFilter } from "../test-command.ts";
import { viaBundlerError } from "../../error.ts";
import {
  FLAGS_DISABLE_AUTOLOAD_BUNFIG,
  FLAGS_DISABLE_AUTOLOAD_PACKAGE_JSON,
  FLAGS_DISABLE_AUTOLOAD_TSCONFIG,
  FLAGS_DISABLE_DEFAULT_ENV_FILES,
  type Flags,
  targetBasePublicPath,
} from "../../../standalone-graph/standalone-module-graph.ts";
import { Dir, OpenDirOptions } from "../../../sys/dir.ts";
import { ThrownSysErrorError } from "../../../sys/error.ts";
import { directoryExistsAt, exists, getFdPath, openDirAt } from "../../../sys/index.ts";

export const DEFAULT_LIBRARY_OUTDIR: Bytes = bytesOf("dist");

class Configuration implements Value {
  constructor(
    readonly transpiler: Transpiler,
    readonly outfile: Bytes,
    readonly wasRenamedFromIndex: boolean,
  ) {}
}

export class OutputLocation implements Value {
  constructor(
    readonly rootDir: Pinned<Dir>,
    readonly outfile: Pinned<Buf>,
  ) {}
}

class ExecutableName implements Value {
  constructor(
    readonly outfile: Bytes,
    readonly wasRenamedFromIndex: boolean,
  ) {}
}

export function useDefaultEntryPoint(ctx: ContextData): void {
  if (ctx.args.entryPoints.length !== 0) return;
  const workingDirectory2 = ctx.args.absoluteWorkingDir;
  if (workingDirectory2 === null) unreachable();
  const result = caught(() => findDefaultEntryPoint(workingDirectory2), ThrownEntryPointError);
  if (!(result instanceof ThrownEntryPointError)) {
    ctx.args.entryPoints.become(vecOf([result.path]));
    if (ctx.bundlerOptions.outfile.length === 0) {
      ctx.bundlerOptions.outfile = result.executableName;
      return;
    }
    return;
  }
  const error = result.error;
  exitWithError(error);
}

/** `bun compile rollup` compiles the file that `bun run rollup` runs. */
export function useInstalledExecutable(ctx: ContextData): void {
  if (ctx.args.entryPoints.length === 0) return;
  const written = ctx.args.entryPoints.room[0];
  const workingDirectory2 = ctx.args.absoluteWorkingDir;
  if (workingDirectory2 === null) unreachable();
  const result = caught(() => findNamedEntryPoint(workingDirectory2, written), ThrownEntryPointError);
  if (!(result instanceof ThrownEntryPointError) && result.kind === NamedEntryPointKind.AsWritten) return;
  if (!(result instanceof ThrownEntryPointError) && result.kind === NamedEntryPointKind.Library) {
    noteLibraryEntryPoint(written, result.executableNames.all());
    return;
  }
  if (!(result instanceof ThrownEntryPointError) && result.kind === NamedEntryPointKind.SourceFile) {
    const path = result.value;
    ctx.args.entryPoints.room[0] = path;
    return;
  }
  if (!(result instanceof ThrownEntryPointError) && result.kind === NamedEntryPointKind.Executable) {
    const found = result.value;
    noteInstalledExecutable(workingDirectory2, written, found.path);
    ctx.args.entryPoints.room[0] = found.path;
    if (ctx.bundlerOptions.outfile.length === 0) {
      ctx.bundlerOptions.outfile = found.executableName;
      return;
    }
    return;
  }
  if (!(result instanceof ThrownEntryPointError)) unreachable();
  const error = result.error;
  exitWithError(error);
}

export function loadScriptAsCode(ctx: ContextData): void {
  "use cold";
  const workingDirectory2 = ctx.args.absoluteWorkingDir;
  if (workingDirectory2 === null) unreachable();
  const isScript = ctx.args.entryPoints.length > 0 && isScriptWithoutExtension(workingDirectory2, ctx.args.entryPoints.room[0]);
  if (!isScript) return;
  // What `--loader=:tsx` does. `bun run` and `--aot` read such an entry point as TSX too.
  if (ctx.args.loaders === null) ctx.args.loaders = LoaderMap.default();
  const loaders = ctx.args.loaders;
  if (!loaders.extensions.all().some(x => x.length === 0)) {
    loaders.extensions.push(NOTHING);
    loaders.loaders.push(Loader.tsx);
  }
}

function noteLibraryEntryPoint(packageName: Bytes, executableNames: Lasting<Pinned<Buf>[]>): void {
  "use cold";
  if (executableNames.length === 0) {
    printTintedTo(
      Destination.Stderr,
      c =>
        `${c.blue}note${c.r}${c.d}:${c.r} ${asUtf8(packageName)} has no "bin" in its package.json, so this compiles the library that import "${asUtf8(packageName)}" loads\n`,
    );
    return;
  }
  const all = pinned(new Buf());
  let isFirst = true;
  for (const executableName of executableNames) {
    if (!isFirst) all.addShort(0x202cn, 2);
    isFirst = false;
    all.add(executableName.bytes());
  }
  const p = all.bytes();
  printTintedTo(
    Destination.Stderr,
    c =>
      `${c.blue}note${c.r}${c.d}:${c.r} ${asUtf8(packageName)} has no "bin" of that name in its package.json, so this compiles the library that import "${asUtf8(packageName)}" loads. Its "bin" has: ${asUtf8(p)}\n`,
  );
}

function noteInstalledExecutable(workingDirectory: Bytes, name: Bytes, path: Bytes): void {
  "use cold";
  const shownPath = pinned(GenericPath.relative(workingDirectory, path));
  const line = pinned(concat(name, letters(" is "), shownPath.asSlice()));
  const packageName = findPackageName(path);
  if (packageName !== null) {
    line.addText(", from the package ");
    line.add(packageName.bytes());
  }
  const row = pinned(new Buf());
  const hasColors = enableAnsiColorsStderr();
  writeNoteRow("note", [line], hasColors, row);
  let result: true | ThrownErrorError;
  try {
    errorWriter().writeAll(row.bytes());
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    result = e;
  }
  flush();
}

function exitWithError(error: EntryPointError): never {
  "use cold";
  const message = pinned(new Buf());
  entryPointErrorWriteMessage(error, message);
  exitWithoutEntryPoint("bun compile", "", message.bytes());
}

export function exitWithoutEntryPoint(command: string, flags: string, message: Bytes): never {
  "use cold";
  errGeneric("{}", [asUtf8(message)]);
  printTintedTo(
    Destination.Stderr,
    c =>
      `\nUsage:\n  ${c.d}$${c.r} ${c.b}${c.green}${command}${c.r}${flags} <entrypoint> ${c.cyan}[...flags]${c.r}\n\nTo see full documentation:\n  ${c.d}$${c.r} ${c.b}${c.green}${command}${c.r} --help\n`,
  );
  flush();
  exit(1);
}

function addTargetDefines(ctx: ContextData): void {
  const compileTarget = ctx.bundlerOptions.compileTarget;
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
    return;
  }
  const vec = pinned(new Vec<Bytes>());
  vec.reserve(3);
  for (const item of [compileDefineKeys[0], compileDefineKeys[1], compileDefineKeys[2]] as const) vec.push(kept(item));
  const vec2 = pinned(new Vec<Bytes>());
  vec2.reserve(3);
  for (const item of [compileDefineValues[0], compileDefineValues[1], compileDefineValues[2]] as const) vec2.push(kept(item));
  ctx.args.define = new StringMap(vec.moved(), vec2.moved());
}

export function configure(ctx: ContextData): Configuration {
  const aot = ctx.bundlerOptions.aot;
  if (aot !== null) {
    const userDefines = ctx.args.define;
    aot.userDefinedNames.become(userDefines !== null ? pinned(vecOf(userDefines.keys.all().map(x => kept(x)))) : pinned(new Vec<Bytes>()));
  }
  // A test may redefine `process.platform` to take the path of another platform.
  const aot2 = ctx.bundlerOptions.aot;
  if (!(aot2 !== null && aot2.runsTests)) addTargetDefines(ctx);
  const aot3 = ctx.bundlerOptions.aot;
  if (aot3 !== null && aot3.runsInPlace) {
    const path = ctx.args.tsconfigOverride;
    if (path !== null && !exists(path)) {
      const old = ctx.args.tsconfigOverride;
      ctx.args.tsconfigOverride = null;
      aot3.missingTsconfigOverride = old;
    }
  }
  const aot4 = ctx.bundlerOptions.aot;
  const readsNoConfiguration = aot4 !== null && aot4.missingTsconfigOverride !== null;
  const via$runtimeErrorErrorFromBundlerErrorError$ThrownBundlerErrorError2: Transpiler = viaBundlerError(() =>
    Transpiler.init(ctx.log, ctx.args.clone(), undefined),
  );
  const thisTranspiler = alloc<Transpiler>(via$runtimeErrorErrorFromBundlerErrorError$ThrownBundlerErrorError2);
  if (readsNoConfiguration) {
    thisTranspiler.options.loadTsconfigJson = false;
    thisTranspiler.resolver.opts.loadTsconfigJson = false;
  }
  findPreloadsWithBackslash(ctx, thisTranspiler);
  expandEntryPatterns(thisTranspiler);
  addAddonsAmongAssets(ctx, thisTranspiler);
  const firstEntryPoint = thisTranspiler.options.entryPoints.length > 0 ? kept(thisTranspiler.options.entryPoints[0]) : NOTHING;
  applyBundlerOptions(ctx, thisTranspiler);
  const name = nameExecutable(ctx, thisTranspiler, firstEntryPoint);
  resolveRootDirectory(ctx, thisTranspiler);
  finish(ctx, thisTranspiler);
  return new Configuration(thisTranspiler, name.outfile, name.wasRenamedFromIndex);
}

/** A preload is named like an import, where `\` is `/`. In an entry point it is not. */
function findPreloadsWithBackslash(ctx: ContextData, thisTranspiler: Transpiler): void {
  const all = thisTranspiler.options.entryPoints;
  for (let i = 0; i < all.length; i++) {
    if (!containsChar(all[i], ch("\\"))) continue;
    const item = all[i];
    if (!ctx.preloads.all().some(other => isSame(other, item))) continue;
    const directory = FileSystem.get().topLevelDir();
    const resolver = thisTranspiler.resolver;
    let result: Pinned<Result> | ThrownResolverErrorError;
    try {
      result = resolver.resolve(directory, all[i], ImportKind.Stmt);
    } catch (e) {
      if (!(e instanceof ThrownResolverErrorError)) throw e;
      result = e;
    }
    if (!(result instanceof ThrownResolverErrorError) && isAbsolute(result.pathPair.primary.text))
      all[i] = kept(result.pathPair.primary.text);
  }
}

function expandEntryPatterns(thisTranspiler: Transpiler): void {
  // After a failure the patterns stay as written: the build expands them again and reports it.
  const unreported = Log.init();
  const expanded = expandEntryPoints(thisTranspiler.options.entryPoints, FileSystem.get().topLevelDir(), filesInMemory(), unreported);
  if (expanded !== null) {
    const all = expanded.all();
    const vec = pinned(new Vec<Bytes>());
    vec.reserve(all.length);
    for (const item of all) vec.push(item.bytes());
    thisTranspiler.options.entryPoints = vec.all();
  }
}

/** A native addon among the assets is a further entry point. */
function addAddonsAmongAssets(ctx: ContextData, thisTranspiler: Transpiler): void {
  const workingDirectory = FileSystem.get().topLevelDir();
  const unreported = Log.init();
  const addons = pinned(new Vec<Pinned<Buf>>());
  for (const asset of ctx.bundlerOptions.compileAssets.all()) {
    const asset2 = withoutTrailingSep(asset);
    if (endsWithText(asset2, ".node")) {
      addons.push(Buf.of(asset2));
      continue;
    }
    const inFolder = pinned(concat(asset2, letters("/**/*.node")));
    addons.add((expandEntryPoints_VecU8([inFolder], workingDirectory, null, unreported) ?? pinned(new Vec<Pinned<Buf>>())).all());
  }
  if (addons.length === 0) return;
  const entryPoints = thisTranspiler.options.entryPoints;
  const bufs = addons.all();
  const all = pinned(new Vec<Pinned<Buf>>());
  for (const entryPoint of entryPoints) all.push(Buf.of(entryPoint));
  all.add(bufs);
  const inMemory = filesInMemory();
  const distinct = expandEntryPoints_VecU8(all.all(), workingDirectory, inMemory, unreported);
  if (distinct !== null) {
    const bufs = distinct.all();
    const vec = pinned(new Vec<Bytes>());
    vec.reserve(bufs.length);
    for (const buf of bufs) vec.push(buf.bytes());
    thisTranspiler.options.entryPoints = vec.all();
  }
}

function applyBundlerOptions(ctx: ContextData, thisTranspiler: Transpiler): void {
  thisTranspiler.options.sourceMap = sourceMapOptionFromApi(ctx.args.sourceMap);
  thisTranspiler.options.compileMode = CompileMode.Executable;
  const outfile = ctx.bundlerOptions.outfile;
  thisTranspiler.options.supportsMultipleOutputs = outfile.length === 0;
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
  // `bun test --aot` compiles the components that `bun test` compiles, the same way.
  const aot = ctx.bundlerOptions.aot;
  const runsTests = aot !== null && aot.runsTests;
  const scope = ctx.testOptions.reactCompiler;
  if (scope !== null && runsTests) {
    thisTranspiler.options.reactCompiler = ReactCompilerMode.Client;
    thisTranspiler.options.reactCompilerFilter = reactCompilerFilter(scope, FileSystem.get().topLevelDir());
  }
  thisTranspiler.options.inlineEntrypointImportMetaMain = ctx.bundlerOptions.inlineEntrypointImportMetaMain;
  thisTranspiler.options.codeSplitting = ctx.bundlerOptions.codeSplitting;
  thisTranspiler.options.splitRequire = ctx.bundlerOptions.splitRequire;
  thisTranspiler.options.minifySyntax = ctx.bundlerOptions.minifySyntax;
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
  const list = pinned(vecOf(ctx.args.drop.all().map(x => kept(x))));
  thisTranspiler.options.drop = list.all();
  const flags = mappedList<Bytes, Bytes>(ctx.args.featureFlags.all(), item => item);
  thisTranspiler.options.bundlerFeatureFlags = Features.initBundlerFeatureFlags(flags.all());
  const a = ctx.bundlerOptions.allowUnresolved;
  const allowUnresolved: AllowUnresolved =
    a !== null
      ? allowUnresolvedFromStrings(vecOf(a.all().map(x => kept(x))).all(), (p, s) => match(p, s).matches)
      : { kind: AllowUnresolvedKind.All };
  thisTranspiler.options.allowUnresolved = allowUnresolved;
  thisTranspiler.options.cssChunking = ctx.bundlerOptions.cssChunking;
  thisTranspiler.options.minChunkSize = ctx.bundlerOptions.minChunkSize;
  thisTranspiler.options.modulePreload = ctx.bundlerOptions.modulePreload;
  thisTranspiler.options.metafile = ctx.bundlerOptions.metafile.length !== 0 || ctx.bundlerOptions.metafileMd.length !== 0;
  thisTranspiler.options.outputDir = kept(ctx.bundlerOptions.outdir);
  thisTranspiler.options.outputFormat = ctx.bundlerOptions.outputFormat;
  if (ctx.bundlerOptions.outputFormat === Format.InternalBakeDev) thisTranspiler.options.treeShaking = false;
  thisTranspiler.options.bytecode = false;
}

function nameExecutable(ctx: ContextData, thisTranspiler: Transpiler, firstEntryPoint: Bytes): ExecutableName {
  const compileTarget = ctx.bundlerOptions.compileTarget;
  let outfile = ctx.bundlerOptions.outfile;
  let wasRenamedFromIndex: boolean = false;
  if (ctx.bundlerOptions.transformOnly) {
    printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} --compile does not support --no-bundle\n`);
    exit(1);
  }
  if (ctx.bundlerOptions.outdir.length !== 0) {
    printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} cannot use --compile with --outdir\n`);
    exit(1);
  }
  // The runtime does not read the source map comment, so every kind of map becomes `external`.
  if (thisTranspiler.options.sourceMap !== SourceMapOption.None) thisTranspiler.options.sourceMap = SourceMapOption.External;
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
  if (isText(outfile, "bun") || isText(outfile, "bunx")) {
    printTintedTo(
      Destination.Stderr,
      c =>
        `${c.r}${c.red}error${c.r}${c.d}:${c.r} cannot use --compile with an output file named 'bun' because bun won't realize it's a standalone executable. Please choose a different name for --outfile\n`,
    );
    exit(1);
  }
  thisTranspiler.options.compileEntryPointName = kept(basename(compileOutfile(outfile)));
  return new ExecutableName(kept(outfile), wasRenamedFromIndex);
}

function resolveRootDirectory(ctx: ContextData, thisTranspiler: Transpiler): void {
  const path = ctx.bundlerOptions.rootDir;
  if (path.length === 0) {
    // The build derives it from the entry points, once their patterns are expanded.
    thisTranspiler.options.rootDir = NOTHING;
    return;
  }
  const result = caught(() => openDirAt(fdCwd(), path), ThrownSysErrorError);
  if (result instanceof ThrownSysErrorError) {
    const err = result.error;
    const p = quote(path);
    const errP = err.getName();
    printTintedTo(
      Destination.Stderr,
      c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} could not open the root directory ${displayed(p)}: ${asUtf8(errP)}\n`,
    );
    exit(1);
  }
  const d = result as i32;
  const dir: Pinned<Dir> = new Dir(d);
  using dir2: Pinned<Dir> = dir;
  const srcRootDirBuf = pinned(pathBufferPoolGet());
  try {
    const srcRootDir = caught(() => getFdPath(dir.fd, srcRootDirBuf.buf), ThrownSysErrorError);
    if (srcRootDir instanceof ThrownSysErrorError) {
      const err = srcRootDir.error;
      const p = quote(path);
      const errP = err.getName();
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}${c.d}:${c.r} could not resolve the root directory ${displayed(p)}: ${asUtf8(errP)}\n`,
      );
      exit(1);
    }
    thisTranspiler.options.rootDir = kept(srcRootDir);
    return;
  } finally {
    srcRootDirBuf.drop();
  }
}

function finish(ctx: ContextData, thisTranspiler: Transpiler): void {
  thisTranspiler.options.codeSplitting = ctx.bundlerOptions.codeSplitting;
  thisTranspiler.options.env.behavior = ctx.bundlerOptions.envBehavior;
  thisTranspiler.options.env.prefix = kept(ctx.bundlerOptions.envPrefix);
  if (ctx.bundlerOptions.production) thisTranspiler.env!.map.put(letters("NODE_ENV"), letters("production"));
  viaBundlerError(() => thisTranspiler.configureDefines());
  thisTranspiler.configureLinker();
  thisTranspiler.options.compileTargetBuiltins = { kind: CompileTargetBuiltinsKind.Host } as CompileTargetBuiltins;
  if (!thisTranspiler.options.production) thisTranspiler.options.conditions.appendSlice([letters("development")]);
  thisTranspiler.syncResolverOpts();
  thisTranspiler.resolver.envLoader = thisTranspiler.env;
  const aot = ctx.bundlerOptions.aot;
  if (aot !== null && aot.runsInPlace) {
    const value = thisTranspiler.env!.get(letters("NODE_PRESERVE_SYMLINKS"));
    const preservesSymlinks = value !== null ? isText(value, "1") : ctx.args.preserveSymlinks === true;
    thisTranspiler.resolver.opts.preserveSymlinks = preservesSymlinks;
  }
  if (ctx.bundlerOptions.production) {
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
      const remap = pinned(StringArrayHashMap.default2<Pinned<StringArrayHashMap<Bytes>>>());
      const all = macros2.keys.all();
      const arrayHashMaps = macros2.values.all();
      const count = Math.min(all.length, arrayHashMaps.length);
      for (let i = 0; i < count; i++) {
        const pkg = all[i];
        const imports = arrayHashMaps[i];
        const inner = pinned(StringArrayHashMap.default2<Bytes>());
        const bytess = imports.keys.all();
        const importsBytess = imports.values.all();
        const count2 = Math.min(bytess.length, importsBytess.length);
        for (let i2 = 0; i2 < count2; i2++) {
          const name = bytess[i2];
          const path = importsBytess[i2];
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
}

export function requestFromContext(
  ctx: ContextData,
  configuration: Configuration,
  eventLoop: AnyEventLoop,
  product: CompileProduct,
  rootDir: Fd,
  origin: RequestOrigin,
): Pinned<CompileRequest> {
  const transpiler = configuration.transpiler;
  const entryPoints = mappedList<Bytes, Bytes>(transpiler.options.entryPoints, item => allocSliceCopy2(item)).all();
  const embedsSourceMaps = transpiler.options.sourceMap !== SourceMapOption.None;
  const env = transpiler.env;
  const bundler = pinned(
    new BundlerInputs(transpiler, boxed(eventLoop), /* workerPool */ null, /* plugins */ null, /* fileMap */ filesInMemory()),
  );
  const executablePath = ctx.bundlerOptions.compileExecutablePath;
  const execArgv = ctx.bundlerOptions.compileExecArgv ?? NOTHING;
  let flags: Flags = 0;
  if (!ctx.bundlerOptions.compileAutoloadDotenv) flags = (flags | FLAGS_DISABLE_DEFAULT_ENV_FILES) >>> 0;
  if (!ctx.bundlerOptions.compileAutoloadBunfig) flags = (flags | FLAGS_DISABLE_AUTOLOAD_BUNFIG) >>> 0;
  if (!ctx.bundlerOptions.compileAutoloadTsconfig) flags = (flags | FLAGS_DISABLE_AUTOLOAD_TSCONFIG) >>> 0;
  // An executable compiled in place looks on the disk for a name that is put together at run time, as `bun run` does: by the package.json of the package.
  const aot = ctx.bundlerOptions.aot;
  const runsInPlace = aot !== null && aot.runsInPlace;
  if (!ctx.bundlerOptions.compileAutoloadPackageJson && !runsInPlace) flags = (flags | FLAGS_DISABLE_AUTOLOAD_PACKAGE_JSON) >>> 0;
  return new CompileRequest(
    origin,
    product,
    ctx.bundlerOptions.aot!,
    entryPoints,
    bundler,
    new ExecutableSettings(
      ctx.bundlerOptions.compileTarget,
      executablePath,
      rootDir,
      env,
      ctx.bundlerOptions.windows,
      execArgv,
      flags,
      /* runtimeOptions */ ctx.bundlerOptions.compileJitPolicy,
      ctx.bundlerOptions.compileAssets.all(),
      [ctx.bundlerOptions.metafile, ctx.bundlerOptions.metafileMd],
      embedsSourceMaps,
    ),
    ctx.log,
  );
}

export function outputLocation(target: Pinned<CompileTarget>, outfile: Bytes, wasRenamedFromIndex: boolean): OutputLocation {
  let outputDir = NOTHING;
  if (outfile.length !== 0) outputDir = dirname(outfile) ?? letters(".");
  let rootDir: Pinned<Dir>;
  if (outputDir.length === 0 || isText(outputDir, ".")) {
    rootDir = Dir.cwd();
  } else {
    let kept: Pinned<Dir> | null = null;
    try {
      let d: Pinned<Dir> | ThrownSysErrorError;
      try {
        const made = Dir.cwd();
        kept = made;
        d = made.makeOpenPath(outputDir, OpenDirOptions.default());
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        d = e;
      }
      if (!(d instanceof ThrownSysErrorError)) {
        rootDir = d;
      } else {
        const err = d.error;
        errSys(err, "could not open output directory {}", [displayed(quote(outputDir))]);
        exit(1);
      }
    } finally {
      if (kept !== null) kept.drop();
    }
  }
  let rootDirLives = true;
  try {
    let outfile2 = compileOutfile(outfile);
    let outfileOwned: Pinned<Buf>;
    if (target.os === OperatingSystem.Windows && !hasSuffixComptime(outfile2, letters(".exe"))) {
      outfileOwned = new Buf();
      addAsUtf8(outfileOwned, outfile2);
      outfileOwned.addShort(0x6578652en, 4);
      outfile2 = outfileOwned.bytes();
    } else if (wasRenamedFromIndex && !isText(outfile2, "index")) {
      // A directory of that name would fail the write with EISDIR.
      const path = pinned(GenericPath.fromU8(outfile2));
      let result: boolean;
      try {
        result = directoryExistsAt(rootDir.fd, path.asSlice());
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = false;
      }
      if (result) outfile2 = letters("index");
    }
    const x = pinned(Buf.of(outfile2));
    rootDirLives = false;
    return new OutputLocation(rootDir, x);
  } finally {
    if (rootDirLives) rootDir.drop();
  }
}
