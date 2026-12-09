"use on demand";
import { Buf, concat, orderOfBytes, stripPrefixBytes } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, endsWithText, isSame, isText, kept, startsWith, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, caught, failureOf, holdsFor, orNull, orderOf, unreachable } from "../../../../rust/core.ts";
import { displayed } from "../../../../rust/formatting.ts";
import { maxI64 } from "../../../../rust/integers.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { Vec, mappedList, pinned, reversePart, sortPart } from "../../../../rust/vec.ts";
import { ch, i64, letters, subarray, u64, wrapI64 } from "dough";
import type { TargetImageForm } from "../../../aot/engine/shared.ts";
import { engineResultEntryModuleIds, engineResultImageMutAndSymbols } from "../../../aot/interface/engine.ts";
import { bunAotLogPartOutsideStages, bunAotLogTimeOutsideStages } from "../../../aot/interface/linked.ts";
import { LOC_EMPTY, type Log, type Source } from "../../../ast/index.ts";
import { Loader } from "../../../ast/loader.ts";
import { CodeGenerationFromStrings } from "../../../bun-core/code-generation.ts";
import { BUN_DEBUG_TEST_UNTRIMMED_OUTFILE, BUN_JSC_LOGAOTPHASETIMES } from "../../../bun-core/env-var.ts";
import { ContentHash, quote } from "../../../bun-core/fmt.ts";
import { Destination, printTo } from "../../../bun-core/output.ts";
import { immutableLastIndexOfChar, indexOfCharUsize, split } from "../../../bun-core/string/immutable.ts";
import { type Fd, FileKind, ISLNK, ISREG, fdCwd, zBoxAsBytes, zBoxAsZstr, zBoxFromBytes } from "../../../bun-core/util.ts";
import { readDatabaseWithLog } from "../../../bundler/aot/database-log.ts";
import { type AotBuild, type AotBuildFailure, AotBuildRequest, ThrownAotBuildFailure, aotBuild } from "../../../bundler/aot/index.ts";
import type { AotEntryPoint } from "../../../bundler/aot/output.ts";
import { FileIdentity } from "../../../bundler/aot/paths.ts";
import type { FilesForFileSystem } from "../../../bundler/aot/services.ts";
import { Side } from "../../../bundler/bundle-v2.ts";
import { OutputKind, outputKindIsFileInStandaloneMode } from "../../../bundler/index.ts";
import { BakeExtra, OutputFile, ValueKind, valueAsSlice } from "../../../bundler/output-file.ts";
import { boxU8sCmp, vecExprFlagsDefault, vecU8CmpOrd } from "../../../common/answers.ts";
import { OfBuf } from "../../../common/manuals.ts";
import { ThrownString, ThrownUsizeAndUsize } from "../../../common/records.ts";
import { compute } from "../../../exe-format/build-id.ts";
import {
  type LeftOutOfBuild,
  ThrownIdentityError,
  findFileIdentity,
  leftOutOfBuildHasCodeFromStrings,
} from "../../../exe-format/identity.ts";
import { CowKind, cowDefault_739, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import {
  BTreeMap,
  Entry,
  Keys,
  Range as MapRange,
  firstNot,
  mapAfter,
  placeOf,
  placeOf_VecU8U8s,
  put,
} from "../../../model/alloc/collections/btree/map.ts";
import { BTreeSet, IntoIter, Range as SetRange } from "../../../model/alloc/collections/btree/set.ts";
import type { EngineModuleId } from "../../../model/aot-interface/engine/shared.ts";
import { bunAotUsedFeatures } from "../../../model/aot-interface/linked.ts";
import { Successors } from "../../../model/core/iter/sources/successors.ts";
import { type Bound, BoundKind } from "../../../model/core/ops/range.ts";
import { Split } from "../../../model/core/slice/iter.ts";
import { nanoTimestamp } from "../../../model/core/util/time.ts";
import type { Stat } from "../../../model/libc/unix/linux-like/linux.ts";
import { checkRequest } from "../../../model/runtime/cli/compile-command/build.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import { AotOptions } from "../../../options-types/aot-options.ts";
import { Format } from "../../../options-types/bundle-enums.ts";
import {
  basename,
  bunPathsComponents,
  bunPathsStripPrefix,
  dirname,
  dirnameOrRoot,
  isAbsolute,
  isSep as pathsIsSep,
  withoutLeadingDotSlash,
  withoutTrailingSep,
} from "../../../paths/index.ts";
import { GenericPath } from "../../../paths/path.ts";
import { pathBufferPoolGet } from "../../../paths/path-buffer-pool.ts";
import { toPortable, toPortableInPlace } from "../../../paths/portable.ts";
import { PathForFileSystemAlone, encodeFilesForFileSystemAlone, folderOf } from "../../../resolver/compiled-program.ts";
import type { PathAlias } from "../../../resolver/package-names.ts";
import { collectCompileAssets, compileOutfile, toEmbeddedName } from "../build-command.ts";
import {
  AssetErrorKind,
  type BundlerInputs,
  type CompileOutcome,
  CompileProductKind,
  type CompileRequest,
  ThrownAssetError,
} from "../compile-command.ts";
import { type CompileFailure, CompileFailureKind, ThrownCompileFailure } from "./failure.ts";
import { collectMetafile, collectReports, countModules, writeObfuscationMap } from "./reports.ts";
import { decideTrimming, planWithoutTrimFlag, trimmingPlan } from "./trimming.ts";
import { type WrittenProgram, writeProgramAlone, writeProgramOrExit, writesProgramAlone } from "../run-compiled.ts";
import { BUNDLED } from "../typescript-libs.ts";
import { LibsKind } from "../../../sema/driver/index.ts";
import {
  CompiledEntryPointInput,
  CompiledPackageNameInput,
  CompiledPathAliasInput,
  CompiledProgramInput,
} from "../../../standalone-graph/compiled-program.ts";
import { ErrorKind, ThrownStandaloneGraphErrorError } from "../../../standalone-graph/error.ts";
import { withExecutableImage_BoolFn } from "../../../standalone-graph/executable-file.ts";
import {
  ExecutableDetails,
  type ExecutableOutcome,
  ExecutableRequest,
  GraphRequest,
  toGraphBytes,
  withGraphSlices_WrittenProgramFn,
  writeExecutable,
} from "../../../standalone-graph/executable-request.ts";
import {
  CompileResultKind,
  FLAGS_DISABLE_AUTOLOAD_PACKAGE_JSON,
  FLAGS_DISABLE_AUTOLOAD_TSCONFIG,
  targetBasePublicPath,
} from "../../../standalone-graph/standalone-module-graph.ts";
import { ThrownSysErrorError } from "../../../sys/error.ts";
import { File } from "../../../sys/file.ts";
import { type IteratorResult, getcwdAlloc, iterate, lstat, openDirForIteration, realpath, stat as sysStat } from "../../../sys/index.ts";
import { type WalkerEntry, walk } from "../../../sys/walker-skippable.ts";
import type { TrimPlan, TrimSummary } from "../../../trim/model.ts";
import { writeLogLines, writeWarningLines } from "../../../trim/summary.ts";

class ProductInputs implements Value {
  constructor(
    public modulePrefix: Bytes,
    readonly outfile: Bytes | null,
    readonly plan: Pinned<TrimPlan> | null,
    /** `BUN_DEBUG_TEST_UNTRIMMED_OUTFILE`, and what that executable leaves out. */
    readonly untrimmed: [Bytes, Pinned<TrimPlan> | null] | null,
  ) {}
}

export function compileToExecutable(request: Pinned<CompileRequest>): Pinned<CompileOutcome> {
  "use noinline";
  bunAotLogTimeOutsideStages("before the build");
  const old = request.bundler;
  request.bundler = null;
  const bundler = old!;
  const target = checkRequest(request);
  // Code from disk finds what it imports as under `bun run`: by the package.json and tsconfig.json files that lie there.
  if (request.options.loadsCodeFromDisk) {
    const disabled = FLAGS_DISABLE_AUTOLOAD_PACKAGE_JSON | FLAGS_DISABLE_AUTOLOAD_TSCONFIG;
    request.executable.flags = (request.executable.flags & ~disabled) >>> 0;
  }
  const options = request.options;
  const modulePrefix = options.runsInPlace ? NOTHING : targetBasePublicPath(request.executable.target.os, letters("root/"));
  const compilerCalledAt = nanoTimestamp();
  const build = caught(() => buildProgram(request, bundler, target, modulePrefix), ThrownBoxAotBuildFailure);
  if (build instanceof ThrownBoxAotBuildFailure) {
    const failure = build.error;
    throw new ThrownCompileFailure({ kind: CompileFailureKind.Build, filesChecked: countModules(failure.value.statistics) });
  }
  bunAotLogPartOutsideStages("behind the engine: end of the build");
  const used = pinned(bunAotUsedFeatures(build.engine));
  // With =strict a Worker runs nothing but compiled code.
  used.startsWorkersFromUnseenCode =
    build.startsWorkersFromUnseenCode && options.codeGenerationFromStrings !== CodeGenerationFromStrings.Strict;
  used.canReachTestRunner ||= options.runsTests || options.loadsCodeFromDisk;
  const trimming = decideTrimming(request, used);
  const notEmpty = BUN_DEBUG_TEST_UNTRIMMED_OUTFILE.getNotEmpty();
  const untrimmedOutfile = notEmpty !== null && options.trim.removesUnused ? notEmpty : null;
  const untrimmed: [Bytes, Pinned<TrimPlan> | null] | null =
    untrimmedOutfile !== null ? [untrimmedOutfile, planWithoutTrimFlag(request, used)] : null;
  bunAotLogPartOutsideStages("behind the engine: used features, trimming");
  const outcome = collectReports(build, options, used, trimming, compilerCalledAt);
  bunAotLogPartOutsideStages("behind the engine: reports");
  const product = request.product;
  let outfile: Bytes | null | undefined;
  switch (product.kind) {
    case CompileProductKind.ReportsOnly:
      outfile = undefined;
      break;
    case CompileProductKind.Executable:
      if (options.writesNoExecutable) {
        outfile = undefined;
        break;
      }
      outfile = product.outfile;
      break;
    case CompileProductKind.GraphBytes:
    case CompileProductKind.UnnamedFile:
      outfile = null;
      break;
  }
  if (outfile !== undefined) {
    const outfile2 = outfile;
    if (outfile2 !== null) {
      checkEntryPointsAreKept(
        outfile2,
        request.entryPoints,
        mappedList<AotEntryPoint, Bytes>(build.entryPoints.all(), item => item.sourcePath.bytes()).all(),
      );
      if (build.isSourceReplaced) {
        throw new ThrownCompileFailure({ kind: CompileFailureKind.OverwritesSource, outfile: pinned(Buf.of(outfile2)) });
      }
    }
    const trimPlan = trimmingPlan(trimming);
    const bytes: [Bytes, Pinned<TrimPlan> | null] | null = untrimmed !== null ? [untrimmed[0], untrimmed[1]] : null;
    const product = pinned(new ProductInputs(modulePrefix, outfile2, trimPlan, /* untrimmed */ bytes));
    writeProduct(request, build, product, outcome);
    if (outfile2 !== null) bunAotLogPartOutsideStages("behind the engine: the file");
    outcome.metafile = outfile2 !== null ? collectMetafile(build, outfile2) : null;
    bunAotLogPartOutsideStages("behind the engine: metafile");
  }
  bunAotLogPartOutsideStages("behind the engine: drop the build");
  bunAotLogTimeOutsideStages("behind the engine");
  return outcome;
}

/**
 * Letter case and `./` spell one place in several ways, so the files themselves are compared. The executable replaces what
 * is at `outfile`: a link to an entry point is another place, unless it is the entry point as it was `written`.
 */
export function checkEntryPointsAreKept(outfile: Bytes, written: Lasting<Bytes[]>, sources: Lasting<Bytes[]>): void {
  const path = zBoxFromBytes(outfile);
  const result = caught(() => lstat(zBoxAsZstr(path)), ThrownSysErrorError);
  const result2 = caught(() => sysStat(zBoxAsZstr(path)), ThrownSysErrorError);
  if (!(!(result instanceof ThrownSysErrorError) && !(result2 instanceof ThrownSysErrorError))) return;
  const place = pinned(result.copy());
  const target = pinned(result2.copy());
  const targetIdentity = identify(target, () => realPath(outfile));
  let source: Bytes | null = null;
  for (;;) {
    const left = sources;
    if (left.length === 0) break;
    sources = subarray(left, 1);
    const path = left[0];
    const result = caught(() => sysStat(zBoxAsZstr(zBoxFromBytes(path))), ThrownSysErrorError);
    if (!(result instanceof ThrownSysErrorError) && identify(result, () => realPath(path)).isSameFile(targetIdentity)) {
      source = path;
      break;
    }
  }
  if (source === null) return;
  const islnk = ISLNK(place.stMode);
  let isOverwritten: boolean;
  if (!islnk) {
    // Of a file with several hard links, one is replaced and the others stay.
    let holds = target.stNlink === 1n;
    if (!holds) {
      const path = realPath(outfile);
      const buf = realPath(source);
      holds = path === null || buf === null ? path === null && buf === null : isSame(path.bytes(), buf.bytes());
    }
    isOverwritten = holds;
  } else {
    const link = identify(place, () => realPathOfLink(outfile));
    let holds: boolean = false;
    for (;;) {
      const left = written;
      if (left.length === 0) break;
      written = subarray(left, 1);
      const path = left[0];
      const result = caught(() => lstat(zBoxAsZstr(zBoxFromBytes(path))), ThrownSysErrorError);
      if (!(result instanceof ThrownSysErrorError) && identify(result, () => realPathOfLink(path)).isSameFile(link)) {
        holds = true;
        break;
      }
    }
    isOverwritten = holds;
  }
  if (isOverwritten) throw new ThrownCompileFailure({ kind: CompileFailureKind.OverwritesEntryPoint, outfile: pinned(Buf.of(outfile)) });
}

/** The regular file that writing `path` replaces. `null` for a symlink, which is replaced itself. */
function findReplacedFile(path: Bytes): Pinned<Buf> | null {
  const stat: Pinned<Stat> | null = orNull(() => lstat(zBoxAsZstr(zBoxFromBytes(path))), ThrownSysErrorError);
  if (stat === null) return null;
  const isReplaced = ISREG(stat.stMode);
  if (isReplaced) return realPath(path);
  return null;
}

function identify(stat: Pinned<Stat>, findPath: () => Pinned<Buf> | null): FileIdentity {
  return FileIdentity.new(stat.stDev, stat.stIno, findPath);
}

/** The path of the link itself. */
function realPathOfLink(path: Bytes): Pinned<Buf> | null {
  const pathDirname = dirname(path);
  const folder = pathDirname !== null && pathDirname.length !== 0 ? pathDirname : null;
  const folder2 = realPath(folder ?? letters("."));
  if (folder2 === null) return null;
  const self = pinned(GenericPath.fromParts([folder2.bytes(), basename(path)]));
  return Buf.of(self.asSlice());
}

function realPath(path: Bytes): Pinned<Buf> | null {
  const buffer = pinned(pathBufferPoolGet());
  try {
    const result: Bytes | null = orNull(() => realpath(zBoxAsZstr(zBoxFromBytes(path)), buffer.buf), ThrownSysErrorError);
    if (result === null) return null;
    return Buf.of(result);
  } finally {
    buffer.drop();
  }
}

function writeProduct(
  request: Pinned<CompileRequest>,
  build: Pinned<AotBuild>,
  product: Pinned<ProductInputs>,
  outcome: Pinned<CompileOutcome>,
): void {
  const options = request.options;
  const [assetsNamedAtRoot, filesForFileSystemAlone]: [Pinned<Buf>, Pinned<Buf>] = addAssets(
    request,
    product.outfile,
    build.rootDirectory.bytes(),
    build.filesForFileSystem,
    build.outputFiles,
  );
  const entryPoints = pinned(pairEntryPoints(build.entryPoints.all(), engineResultEntryModuleIds(build.engine), options.runsInPlace));
  // In place a file that is embedded keeps the path of its source, which names the entry point already.
  if (!options.runsInPlace) pairEmbeddedCopies(entryPoints, build.entryPoints.all(), build.outputFiles.all());
  const all = build.packageNames.all();
  const packageNames = pinned(new Vec<Pinned<CompiledPackageNameInput>>());
  packageNames.reserve(all.length);
  for (const item of all) {
    packageNames.push(
      new CompiledPackageNameInput(
        item.publicPath.bytes(),
        item.required,
        item.imported,
        item.hidesOtherPaths,
        item.isHiddenFromRequire,
        item.isHiddenFromImport,
      ),
    );
  }
  const pathAliass = build.pathAliases.all();
  const pathAliases = mappedList<PathAlias, CompiledPathAliasInput>(
    pathAliass,
    item => new CompiledPathAliasInput(item.folder.bytes(), item.key.bytes(), item.target.bytes(), item.isBaseUrl),
  );
  const knowsPlaces = options.loadsCodeFromDisk && !options.runsInPlace;
  const rootBelowWorkingDirectory = knowsPlaces ? findRootBelowWorkingDirectory(build.rootDirectory.bytes()) : null;
  const requestProduct = request.product;
  const rootFromExecutable =
    requestProduct.kind === CompileProductKind.Executable && knowsPlaces
      ? findRootFromExecutable(build.rootDirectory.bytes(), requestProduct.outfile)
      : null;
  const writesUnnamedFile = request.product.kind === CompileProductKind.UnnamedFile;
  const settings = request.executable;
  const [image, symbols] = engineResultImageMutAndSymbols(build.engine);
  // The program holds `__dirname` or the like, so it tells the folder itself, and asks for its own modules by paths below it.
  const flags = settings.flags;
  const runtimeOptions = settings.runtimeOptions;
  if (image === null) throw new ThrownCompileFailure(corruptedProgram());
  const rootBelowWorkingDirectory2 = rootBelowWorkingDirectory !== null ? rootBelowWorkingDirectory.bytes() : null;
  const rootFromExecutable2 = rootFromExecutable !== null ? rootFromExecutable.bytes() : null;
  const rootOnBuildMachine = build.holdsSourcePaths && !options.runsInPlace ? withoutTrailingSep(build.rootDirectory.bytes()) : null;
  const levelsAboveRoot = build.levelsAboveRoot >>> 0;
  const rootFoldersSpelled = options.runsInPlace ? NOTHING : build.rootFoldersSpelled.bytes();
  const allowsCodeFromDisk = options.loadsCodeFromDisk;
  const namesPlugin2 = build.namesPlugin;
  const preservesSourcePaths = options.runsInPlace;
  const graph = pinned(
    new GraphRequest(
      settings.target,
      build.outputFiles.all(),
      product.modulePrefix,
      Format.Esm,
      settings.execArgv,
      flags,
      runtimeOptions,
      new CompiledProgramInput(
        image,
        /* imageAlignment */ 8,
        entryPoints.all(),
        packageNames.all(),
        pathAliases.all(),
        rootBelowWorkingDirectory2,
        allowsCodeFromDisk,
        namesPlugin2,
        rootFoldersSpelled,
        rootFromExecutable2,
        rootOnBuildMachine,
        assetsNamedAtRoot.bytes(),
        build.refusedData.bytes(),
        build.loadersGivenToBuild.bytes(),
        filesForFileSystemAlone.bytes(),
        levelsAboveRoot,
        build.furtherPackageNames.all(),
        preservesSourcePaths,
        symbols,
      ),
    ),
  );
  const outfile = product.outfile;
  if (outfile === null) {
    if (writesUnnamedFile) {
      let written: WrittenProgram;
      try {
        written = withGraphSlices_WrittenProgramFn(graph, writeProgramOrExit);
      } catch (e) {
        if (!(e instanceof ThrownStandaloneGraphErrorError)) throw e;
        throw new ThrownCompileFailure({ kind: CompileFailureKind.Graph, value: e.error });
      }
      outcome.unnamedFile = written;
    }
    const unnamedFile = outcome.unnamedFile;
    const lengthOfFile = unnamedFile !== null ? unnamedFile.length : null;
    let length: usize;
    if (lengthOfFile !== null) {
      length = lengthOfFile;
    } else {
      let bytes: Pinned<Buf>;
      try {
        bytes = toGraphBytes(graph);
      } catch (e) {
        if (!(e instanceof ThrownStandaloneGraphErrorError)) throw e;
        throw new ThrownCompileFailure({ kind: CompileFailureKind.Graph, value: e.error });
      }
      outcome.graphBytes = bytes;
      length = outcome.graphBytes.length;
    }
    bunAotLogPartOutsideStages("behind the engine: the payload");
    if (BUN_JSC_LOGAOTPHASETIMES.get() === true) {
      printTo(Destination.Stderr, `AOT test build | program bytes ${length}\n`);
    }
    return;
  }
  // What is asked of the file itself wants the file.
  const asksForThisBunAsItIs =
    settings.target.isThisBun() &&
    settings.executablePath === null &&
    !options.trim.isEnabled() &&
    product.untrimmed === null &&
    !options.obfuscates &&
    !options.emitsSymbols;
  if (asksForThisBunAsItIs && writesProgramAlone()) {
    let bytes: Pinned<Buf>;
    try {
      bytes = toGraphBytes(graph);
    } catch (e) {
      if (!(e instanceof ThrownStandaloneGraphErrorError)) throw e;
      throw new ThrownCompileFailure({ kind: CompileFailureKind.Graph, value: e.error });
    }
    bunAotLogPartOutsideStages("behind the engine: the payload");
    const [directory, path] = executableLocation(settings.rootDir, outfile);
    const buildId = compute(bytes.bytes());
    try {
      writeProgramAlone(directory, path, bytes.bytes(), buildId);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownCompileFailure({ kind: CompileFailureKind.FileNotWritten, path: pinned(Buf.of(path)), error: e.error });
    }
    outcome.executable = new ExecutableDetails(null, u64(bytes.length), kept(buildId));
    build.outputFiles.truncate(1);
    const x = pinned(build.outputFiles.taken());
    outcome.outputFiles.become(x);
    return;
  }
  const env = settings.env!;
  const executableRequest = pinned(
    new ExecutableRequest(
      graph.moved(),
      settings.rootDir,
      outfile,
      env,
      settings.windows,
      settings.executablePath,
      /* trim */ product.plan,
    ),
  );
  let written: ExecutableOutcome;
  try {
    written = writeExecutable(executableRequest);
  } catch (e) {
    if (!(e instanceof ThrownStandaloneGraphErrorError)) throw e;
    throw new ThrownCompileFailure({ kind: CompileFailureKind.Graph, value: e.error });
  }
  const error = written.result;
  if (error.kind === CompileResultKind.Err) {
    const error2 = error.value;
    throw new ThrownCompileFailure({ kind: CompileFailureKind.Executable, value: error2 });
  }
  const untrimmed = product.untrimmed;
  if (untrimmed !== null) {
    const [untrimmedOutfile, plan] = untrimmed;
    executableRequest.outfile = untrimmedOutfile;
    executableRequest.trim = plan;
    let untrimmed2: ExecutableOutcome;
    try {
      untrimmed2 = writeExecutable(executableRequest);
    } catch (e) {
      if (!(e instanceof ThrownStandaloneGraphErrorError)) throw e;
      throw new ThrownCompileFailure({ kind: CompileFailureKind.Graph, value: e.error });
    }
    const error = untrimmed2.result;
    if (error.kind === CompileResultKind.Err) {
      const error2 = error.value;
      throw new ThrownCompileFailure({ kind: CompileFailureKind.Executable, value: error2 });
    }
  }
  if (options.obfuscates) {
    const [directory, path] = executableLocation(settings.rootDir, outfile);
    const details = written.details;
    const buildId = details !== null ? details.buildId : null;
    writeObfuscationMap(build, directory, path, buildId);
  }
  const details = written.details;
  // Nobody asked for what every executable leaves out, so the build says nothing about it.
  if (!options.trim.isEnabled() && details !== null) details.trimSummary = null as Pinned<TrimSummary> | null;
  if (details !== null) {
    const summary = details.trimSummary;
    if (summary !== null) {
      const writeLines = options.trim.logs ? writeLogLines : writeWarningLines;
      writeLines(summary, outcome.trimLogLines);
    }
  }
  outcome.executable = details;
  // The main entry point's file stands for the executable among the artifacts.
  build.outputFiles.truncate(1);
  const x = pinned(build.outputFiles.taken());
  outcome.outputFiles.become(x);
}

export function executableLocation(rootDir: Fd, outfile: Bytes): [Fd, Bytes] {
  return [rootDir, basename(outfile)];
}

function corruptedProgram(): CompileFailure {
  return { kind: CompileFailureKind.Graph, value: { kind: ErrorKind.CorruptedCompiledProgram } };
}

export class Target implements Value {
  constructor(
    readonly identity: Inline<Bytes, 16>,
    readonly imageForm: TargetImageForm | null,
    readonly leftOut: LeftOutOfBuild,
  ) {}
}

function buildProgram(
  request: Pinned<CompileRequest>,
  bundler: Pinned<BundlerInputs>,
  target: Pinned<Target>,
  modulePrefix: Bytes,
): Pinned<AotBuild> {
  const workingDirectory: Bytes | null = orNull(() => getcwdAlloc(), ThrownSysErrorError);
  const toAbsolute = (path: Bytes): Pinned<Buf> | null => {
    if (workingDirectory === null) return null;
    const folder = zBoxAsBytes(workingDirectory);
    const self = pinned(GenericPath.resolve([folder, path]));
    return Buf.of(self.asSlice());
  };
  const product = request.product;
  const outfile = product.kind === CompileProductKind.Executable ? toAbsolute(product.outfile) : null;
  const all: Lasting<Pinned<Buf>[]> = outfile !== null ? [outfile] : [];
  const bytess: Lasting<Bytes[]> = [request.executable.metafiles[0], request.executable.metafiles[1]];
  const codeGenerationFromStrings = leftOutOfBuildHasCodeFromStrings(target.leftOut)
    ? request.options.codeGenerationFromStrings
    : CodeGenerationFromStrings.Strict;
  const vec = pinned(new Vec<Pinned<Buf>>());
  for (const part of all) {
    const bufs: Lasting<Pinned<Buf>[]> = [concat(part.bytes(), letters(".map")), concat(part.bytes(), letters(".map.js"))];
    for (const buf of bufs) vec.push(buf);
  }
  for (const item of bytess) {
    if (item.length === 0) continue;
    const absolute = toAbsolute(item);
    if (absolute === null) continue;
    vec.push(absolute);
  }
  const base = pinned(request.options.clone());
  const options = pinned(
    new AotOptions(
      base.embedsFunctionSource,
      base.explain,
      base.trim.moved(),
      base.takesFirstTexts,
      base.emitsSymbols,
      base.omitsBuiltinModules,
      base.obfuscates,
      base.keepsNames,
      codeGenerationFromStrings,
      base.admitsInspector,
      base.featuresOfEmbeddedOptions.moved(),
      base.warnsOfRejections,
      base.loadsCodeFromDisk,
      base.isolatesCodeFromDisk,
      base.onlyTestsLoadCodeFromDisk,
      base.orderFiles.moved(),
      base.recordsOrder,
      /* otherProducts */ vec.moved(),
      base.writesNoExecutable,
      base.discardsFirstVisits,
      base.checkOrder,
      base.typeErrorsWarn,
      base.runsInPlace,
      base.missingTsconfigOverride,
      base.checksOnly,
      base.looksForTypeErrors,
      base.dependencyTypeErrors,
      base.runsTests,
      base.hasGlobalsOfVitest,
      base.countsExecutions,
      base.beforeRead,
      base.entryPointsRunAgain,
      base.typescriptDropsAbsentExports,
      base.runsInSeveralRealms,
      base.replacedByTests.moved(),
      base.preload,
      base.threadCount,
      base.platform,
      base.userDefinedNames.moved(),
      base.optionWords.moved(),
      base.hardeningNames.moved(),
      base.hardeningWords.moved(),
    ),
  );
  // Anything but an executable at that path is a file of the user's, which the program may name.
  const isExecutable = (path: Bytes): boolean => {
    const path2 = zBoxFromBytes(path);
    let holds: boolean;
    try {
      holds = withExecutableImage_BoolFn(zBoxAsZstr(path2), file => {
        const result = caught(() => findFileIdentity(file), ThrownIdentityError);
        return !(result instanceof ThrownIdentityError);
      });
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      holds = false;
    }
    return holds;
  };
  let outfile2: Pinned<Buf> | null;
  let otherFile: Pinned<Buf> | null;
  if (outfile !== null && isExecutable(outfile.bytes())) {
    outfile2 = outfile;
    otherFile = null;
  } else {
    outfile2 = null;
    otherFile = outfile;
  }
  const replacedFile = otherFile !== null ? findReplacedFile(otherFile.bytes()) : null;
  let built: Pinned<AotBuild> | ThrownAotBuildFailure;
  try {
    built = aotBuild(
      new AotBuildRequest(
        bundler.transpiler,
        request.entryPoints,
        request.executable.assets,
        options,
        target.identity.slice(),
        target.imageForm,
        modulePrefix,
        outfile2 !== null ? outfile2.bytes() : null,
        replacedFile !== null ? replacedFile.bytes() : null,
        request.log,
        bundler.eventLoop,
        bundler.workerPool,
        bundler.plugins,
        bundler.fileMap,
        /* typescriptLibs */ { kind: LibsKind.Bundled, value: BUNDLED },
      ),
    );
  } catch (e) {
    if (!(e instanceof ThrownAotBuildFailure)) throw e;
    built = e;
  }
  try {
    if (built instanceof ThrownAotBuildFailure) throw built;
    return built;
  } catch (e) {
    if (!(e instanceof ThrownAotBuildFailure)) throw e;
    const failure = e.error;
    const log = request.log!;
    if (!log.hasErrors()) log.addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, "the build failed");
    throw new ThrownBoxAotBuildFailure(boxed(failure));
  }
}

/** Returns `CompiledProgram.assetsNamedAtRoot` and `CompiledProgram.filesForFileSystemAlone`. */
function addAssets(
  request: Pinned<CompileRequest>,
  outfile: Bytes | null,
  rootDirectory: Bytes,
  filesForFileSystem: Pinned<FilesForFileSystem>,
  outputFiles: Pinned<Vec<Pinned<OutputFile>>>,
): [Pinned<Buf>, Pinned<Buf>] {
  const assets = request.executable.assets;
  if (request.options.runsInPlace) {
    const added = assets.length === 0 ? true : failureOf(() => addAssetsInPlace(assets, outputFiles), ThrownAssetError);
    try {
      if (added instanceof ThrownAssetError) throw added;
      return [new Buf(), new Buf()];
    } catch (e) {
      if (!(e instanceof ThrownAssetError)) throw e;
      throw new ThrownCompileFailure({ kind: CompileFailureKind.Assets, value: e.error });
    }
  }
  const entryName = outfile !== null ? compileOutfile(outfile) : NOTHING;
  const log = request.log!;
  const implicit = filesForFileSystem.implicitlyEmbedded.all();
  let namedAtRoot: Pinned<Buf>;
  let assetPaths: Pinned<Vec<Pinned<PathForFileSystemAlone>>>;
  if (assets.length === 0 && implicit.length === 0) {
    namedAtRoot = new Buf();
    assetPaths = new Vec<Pinned<PathForFileSystemAlone>>();
  } else {
    let result: [Pinned<Buf>, Pinned<Vec<Pinned<PathForFileSystemAlone>>>];
    try {
      result = addAssetsUnderRoot(assets, implicit, entryName, rootDirectory, outputFiles, log);
    } catch (e) {
      if (!(e instanceof ThrownAssetError)) throw e;
      throw new ThrownCompileFailure({ kind: CompileFailureKind.Assets, value: e.error });
    }
    namedAtRoot = result[0];
    assetPaths = result[1];
  }
  const fsOnlyPaths = pinned(addDataFilesUnderRoot(filesForFileSystem, entryName, rootDirectory, outputFiles));
  warnAboutSharedAssetNames(namedAtRoot.bytes(), outputFiles.all(), log);
  emitNotEmbeddedWarnings(filesForFileSystem, rootDirectory, fsOnlyPaths.all(), outputFiles.all(), log);
  fsOnlyPaths.add(assetPaths.all());
  setTimesOfFolders(fsOnlyPaths.all());
  return [namedAtRoot, encodeFilesForFileSystemAlone(fsOnlyPaths)];
}

/** The executable searches files below the root, then the folders of `namedAtRoot` (`CompiledProgram.assetsNamedAtRoot`) in order. The first match shadows the others. */
function warnAboutSharedAssetNames(namedAtRoot: Bytes, outputFiles: Lasting<Pinned<OutputFile>[]>, log: Log): void {
  // Each path has its layer: 0 for the root, then the folders in order.
  const pathsByName = pinned(BTreeMap.default<Pinned<Buf>, Pinned<Vec<[usize, Bytes]>>>());
  const folders = split(namedAtRoot, letters("\u0000"));
  let count = 0;
  for (let folder = folders.iteratorNext(); folder !== null; folder = folders.iteratorNext()) {
    if (folder.length === 0) continue;
    const i = count++;
    for (const file of outputFiles) {
      const path = withoutLeadingDotSlash(file.destPath);
      const below = stripPrefixBytes(path, folder);
      if (below !== null && below.length >= 1 && below[0] === ch("/")) {
        const name = pinned(concat(basename(folder), below));
        const result = placeOf<Pinned<Buf>>(pathsByName.keys.all(), name, vecU8CmpOrd);
        const paths = new Entry<Pinned<Buf>, Pinned<Vec<[usize, Bytes]>>>(pathsByName, result, name).orInsertWith(() => {
          return new Vec<[usize, Bytes]>();
        });
        paths.push([i + 1, path]);
      }
    }
  }
  const keys: Pinned<Keys<Pinned<Buf>, Pinned<Vec<[usize, Bytes]>>>> = new Keys<Pinned<Buf>, Pinned<Vec<[usize, Bytes]>>>(
    pathsByName.iter(),
  );
  const shared = pinned(new Vec<Pinned<Buf>>());
  for (;;) {
    const x = keys.inner.range.from[0];
    const keysX = keys.inner.range.to[0];
    const x2 = keys.inner.range.from[1];
    const x3 = keys.inner.range.to[1];
    if (!((orderOf(x, keysX) || orderOf(x2, x3)) < 0)) break;
    const [part, at] = keys.inner.range.from;
    keys.inner.range.from = mapAfter(keys.inner.range.keys, keys.inner.range.from);
    const bufs: [Pinned<Buf>, Pinned<Vec<[usize, Bytes]>>] | null = [
      keys.inner.range.keys[part].room[at],
      keys.inner.range.values[part].room[at],
    ];
    if (bufs === null) break;
    shared.push(bufs[0].clone());
  }
  for (const file of outputFiles) {
    const path = withoutLeadingDotSlash(file.destPath);
    if (!startsWithText(path, "../")) {
      const key = pinned(Buf.of(path));
      const result = placeOf<Pinned<Buf>>(pathsByName.keys.all(), key, vecU8CmpOrd);
      const paths = new Entry<Pinned<Buf>, Pinned<Vec<[usize, Bytes]>>>(pathsByName, result, key).orInsertWith(() => {
        return new Vec<[usize, Bytes]>();
      });
      paths.insert(0, [0, path]);
    }
  }
  for (const item of shared.all()) {
    const place = placeOf<Pinned<Buf>>(pathsByName.keys.all(), item, vecU8CmpOrd);
    const result = place instanceof ThrownUsizeAndUsize ? null : place;
    if (result === null) unreachable();
    const paths = pathsByName.values.room[result[0]].room[result[1]];
    if (paths.length <= 1) continue;
    const bytess = paths.all();
    const quoted = pinned(new Vec<string>());
    quoted.reserve(bytess.length);
    for (const item of bytess) quoted.push(displayed(quote(item[1])));
    const earlier = findEarlierEntry(pathsByName, item.bytes(), paths.room[0][0]);
    let resolution: string;
    if (earlier !== null) {
      const earlier2 = quote(earlier.bytes());
      resolution = `none of them: ${displayed(earlier2)} comes first`;
    } else {
      resolution = quoted.room[0];
    }
    log.addWarningFmt(
      null,
      LOC_EMPTY,
      `assets ${quoted.all().join(" and ")} share the path ${displayed(quote(item.bytes()))} in the executable. That path reads ${resolution}. Each asset is also at its own path`,
    );
  }
}

/** The path of the entry that shadows the file `name` of `layer`: a file of an earlier layer at an ancestor of `name`, or a folder of one at `name`. Mirrors `StandaloneModuleGraph.isUnshadowedByFolder`. */
function findEarlierEntry(
  pathsByName: Pinned<BTreeMap<Pinned<Buf>, Pinned<Vec<[usize, Bytes]>>>>,
  name: Bytes,
  layer: usize,
): Pinned<Buf> | null {
  const earlier = (paths: Pinned<Vec<[usize, Bytes]>>): Bytes | null => {
    const result = paths.all().find(item => item[0] < layer) ?? null;
    return result !== null ? result[1] : null;
  };
  const end = name.length;
  const all = pinned(new Vec<usize>());
  for (let item = 0; item < end; item++) {
    if (name[item] !== ch("/")) continue;
    all.push(item);
  }
  let left = all.all();
  let file: Bytes | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    const place = placeOf_VecU8U8s(pathsByName.keys.all(), name.subarray(0, item));
    const result = place instanceof ThrownUsizeAndUsize ? null : place;
    if (result === null) continue;
    const earlier2 = earlier(pathsByName.values.room[result[0]].room[result[1]]);
    if (earlier2 !== null) {
      file = earlier2;
      break;
    }
  }
  if (file !== null) return Buf.of(file);
  const start = pinned(concat(name, letters("/")));
  const from = pinned(start.clone());
  const bound: Bound<Pinned<Buf>> = { kind: BoundKind.Included, value: from } as Bound<Pinned<Buf>>;
  let from2: [usize, usize];
  switch (bound.kind) {
    case BoundKind.Included: {
      const it = bound.value;
      from2 = firstNot(pathsByName.keys.all(), k => orderOfBytes(k.bytes(), it.bytes()) < 0);
      break;
    }
    case BoundKind.Excluded: {
      const it = bound.value;
      from2 = firstNot(pathsByName.keys.all(), k => orderOfBytes(k.bytes(), it.bytes()) <= 0);
      break;
    }
    case BoundKind.Unbounded:
      from2 = [0, 0];
      break;
  }
  const bound2: Bound<Pinned<Buf>> = { kind: BoundKind.Unbounded } as Bound<Pinned<Buf>>;
  let to: [usize, usize];
  switch (bound2.kind) {
    case BoundKind.Included: {
      const it = bound2.value;
      to = firstNot(pathsByName.keys.all(), k => orderOfBytes(k.bytes(), it.bytes()) <= 0);
      break;
    }
    case BoundKind.Excluded: {
      const it = bound2.value;
      to = firstNot(pathsByName.keys.all(), k => orderOfBytes(k.bytes(), it.bytes()) < 0);
      break;
    }
    case BoundKind.Unbounded:
      to = [pathsByName.keys.length, 0];
      break;
  }
  const below = pinned(new MapRange<Pinned<Buf>, Pinned<Vec<[usize, Bytes]>>>(pathsByName.keys.all(), pathsByName.values.all(), from2, to));
  let buf: Pinned<Buf> | null = null;
  for (;;) {
    const x = below.from[0];
    const iteratorX = below.to[0];
    const x2 = below.from[1];
    const x3 = below.to[1];
    if (!((orderOf(x, iteratorX) || orderOf(x2, x3)) < 0)) break;
    const [part, at] = below.from;
    below.from = mapAfter(below.keys, below.from);
    const bufs: [Pinned<Buf>, Pinned<Vec<[usize, Bytes]>>] | null = [below.keys[part].room[at], below.values[part].room[at]];
    if (bufs === null) break;
    if (!startsWith(bufs[0].bytes(), start.bytes())) break;
    const f = ([held, paths]: [Pinned<Buf>, Pinned<Vec<[usize, Bytes]>>]): Pinned<Buf> | null => {
      const path = earlier(paths);
      if (path === null) return null;
      return Buf.of(path.subarray(0, path.length - (held.length - name.length)));
    };
    const bufsF = f(bufs);
    if (bufsF !== null) {
      buf = bufsF;
      break;
    }
  }
  return buf;
}

function emitNotEmbeddedWarnings(
  filesForFileSystem: Pinned<FilesForFileSystem>,
  rootDirectory: Bytes,
  fsOnlyPaths: Lasting<Pinned<PathForFileSystemAlone>[]>,
  outputFiles: Lasting<Pinned<OutputFile>[]>,
  log: Log,
): void {
  const root = toPortable(trimTrailingSeparators(rootDirectory));
  const isFile = (file: Pinned<OutputFile>): boolean => outputKindIsFileInStandaloneMode(file.outputKind);
  const all = pinned(new Vec<Bytes>());
  for (const fsOnlyPath of fsOnlyPaths) {
    if (fsOnlyPath.isFolder) continue;
    all.push(fsOnlyPath.pathBelowRoot.bytes());
  }
  for (const outputFile of outputFiles) {
    if (!isFile(outputFile)) continue;
    if (hasNoText(outputFile)) continue;
    all.push(withoutLeadingDotSlash(outputFile.destPath));
  }
  sortPart(all.room, 0, all.length, (x, y) => orderOfBytes(x, y));
  all.dedup((x, y) => isSame(x, y));
  const set = pinned(new BTreeSet<Bytes>(new Vec<Pinned<Vec<Bytes>>>(), all.length));
  for (const it of all.all()) {
    const end = set.all.length;
    put<Bytes>(set.all, [end, 0], it);
  }
  const bytess = filesForFileSystem.warningsIfNotEmbedded.all();
  for (const [path, warning] of bytess) {
    const spelled = toPortable(path);
    const all = cowDeref_U8s(spelled);
    const from = cowDeref_U8s(root).length + 1;
    if (!!(placeOf<Bytes>(set.all.all(), from <= all.length ? all.subarray(from) : NOTHING, boxU8sCmp) instanceof ThrownUsizeAndUsize)) {
      log.warnings = (log.warnings + 1) >>> 0;
      log.addMsg(warning.clone());
    }
  }
}

function holdsPathBelow(paths: Pinned<BTreeSet<Pinned<Buf>>>, folder: Bytes): boolean {
  const start = pinned(concat(folder, letters("/")));
  const from = pinned(start.clone());
  const bound: Bound<Pinned<Buf>> = { kind: BoundKind.Included, value: from } as Bound<Pinned<Buf>>;
  let from2: [usize, usize];
  switch (bound.kind) {
    case BoundKind.Included: {
      const it = bound.value;
      from2 = firstNot(paths.all.all(), k => orderOfBytes(k.bytes(), it.bytes()) < 0);
      break;
    }
    case BoundKind.Excluded: {
      const it = bound.value;
      from2 = firstNot(paths.all.all(), k => orderOfBytes(k.bytes(), it.bytes()) <= 0);
      break;
    }
    case BoundKind.Unbounded:
      from2 = [0, 0];
      break;
  }
  const bound2: Bound<Pinned<Buf>> = { kind: BoundKind.Unbounded } as Bound<Pinned<Buf>>;
  let to: [usize, usize];
  switch (bound2.kind) {
    case BoundKind.Included: {
      const it = bound2.value;
      to = firstNot(paths.all.all(), k => orderOfBytes(k.bytes(), it.bytes()) <= 0);
      break;
    }
    case BoundKind.Excluded: {
      const it = bound2.value;
      to = firstNot(paths.all.all(), k => orderOfBytes(k.bytes(), it.bytes()) < 0);
      break;
    }
    case BoundKind.Unbounded:
      to = [paths.all.length, 0];
      break;
  }
  const fromStart = pinned(new SetRange<Pinned<Buf>>(paths.all.all(), from2, to));
  const x = fromStart.from[0];
  const fromStartX = fromStart.to[0];
  const x2 = fromStart.from[1];
  const x3 = fromStart.to[1];
  let buf: Pinned<Buf> | null;
  if ((orderOf(x, fromStartX) || orderOf(x2, x3)) < 0) {
    const [part, at] = fromStart.from;
    fromStart.from = mapAfter(fromStart.all, fromStart.from);
    buf = fromStart.all[part].room[at];
  } else {
    buf = null;
  }
  return buf !== null && startsWith(buf.bytes(), start.bytes());
}

/** The files and the folders below `folder` on the disk of the build, by their paths from it. `null`: it cannot be listed, or holds what is neither. */
function listBelow(folder: Bytes): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] | null {
  const result: Fd | null = orNull(() => openDirForIteration(fdCwd(), folder), ThrownSysErrorError);
  if (result === null) return null;
  using directory = pinned(File.fromFd(result));
  using walker = walk(directory.handle, [], []);
  walker.resolveUnknownEntryTypes = true;
  const files = pinned(new Vec<Pinned<Buf>>());
  const folders = pinned(new Vec<Pinned<Buf>>());
  for (;;) {
    let walkerEntry: WalkerEntry | null | undefined;
    try {
      walkerEntry = walker.next();
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      walkerEntry = undefined;
    }
    if (walkerEntry === undefined) return null;
    if (walkerEntry === null) break;
    const path = pinned(Buf.of(walkerEntry.path));
    const kind = walkerEntry.kind;
    if (kind === FileKind.File) files.push(path);
    else if (kind === FileKind.Directory) folders.push(path);
    else return null;
  }
  return [files, folders];
}

/** The same for what lies in `folder` itself. */
function listIn(folder: Bytes): [Pinned<Vec<Pinned<Buf>>>, Pinned<Vec<Pinned<Buf>>>] | null {
  const result: Fd | null = orNull(() => openDirForIteration(fdCwd(), folder), ThrownSysErrorError);
  if (result === null) return null;
  using directory = pinned(File.fromFd(result));
  const entries = iterate(directory.handle);
  const files = pinned(new Vec<Pinned<Buf>>());
  const folders = pinned(new Vec<Pinned<Buf>>());
  for (;;) {
    let iteratorResult: Pinned<IteratorResult> | null | undefined;
    try {
      iteratorResult = entries.next();
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      iteratorResult = undefined;
    }
    if (iteratorResult === undefined) return null;
    if (iteratorResult === null) break;
    const name = pinned(Buf.of(iteratorResult.name));
    const kind = iteratorResult.kind;
    if (kind === FileKind.File) files.push(name);
    else if (kind === FileKind.Directory) folders.push(name);
    else return null;
  }
  return [files, folders];
}

function modifiedAt(path: Bytes): i64 | null {
  const stat: Pinned<Stat> | null = orNull(() => sysStat(zBoxAsZstr(zBoxFromBytes(path))), ThrownSysErrorError);
  if (stat === null) return null;
  const { stMtime: seconds, stMtimeNsec: nanoseconds } = stat;
  return wrapI64(wrapI64(seconds * 1000n) + nanoseconds / 0xf4240n);
}

/**
 * What `require()` finds by a path made at run time, `node:fs` lists, stats and opens under the same path.
 * A listing is whole or it is what it was: a folder gets these files only if the executable then holds all that lay in it when the program was built;
 * for a folder that only they would bring into sight that goes for all that lay below the highest such folder.
 */
function addDataFilesUnderRoot(
  filesForFileSystem: Pinned<FilesForFileSystem>,
  entryName: Bytes,
  rootDirectory: Bytes,
  outputFiles: Pinned<Vec<Pinned<OutputFile>>>,
): Vec<Pinned<PathForFileSystemAlone>> {
  const dataFiles = filesForFileSystem.dataFoundByPatterns;
  if (dataFiles.length === 0) return new Vec<Pinned<PathForFileSystemAlone>>();
  const root = toPortable(trimTrailingSeparators(rootDirectory));
  const all = filesForFileSystem.codeSeen.all();
  const vec = pinned(new Vec<Pinned<Buf>>());
  vec.reserve(all.length);
  for (const item of all) {
    const portable = toPortable(item);
    const buf: Pinned<Buf> = portable.kind === CowKind.Borrowed ? Buf.of(portable.value) : portable.value;
    vec.push(buf);
  }
  sortPart(vec.room, 0, vec.length, (x, y) => orderOfBytes(x.bytes(), y.bytes()));
  vec.dedup((x, y) => isSame(x.bytes(), y.bytes()));
  const set = pinned(new BTreeSet<Pinned<Buf>>(new Vec<Pinned<Vec<Pinned<Buf>>>>(), vec.length));
  for (const it of vec.all()) {
    const end = set.all.length;
    put<Pinned<Buf>>(set.all, [end, 0], it);
  }
  const withoutText = modulesWithoutText(outputFiles.all());
  const outputFiles2 = outputFiles.all();
  const all2 = pinned(new Vec<Pinned<Buf>>());
  for (const item of outputFiles2) {
    if (!(!hasNoText(item) && outputKindIsFileInStandaloneMode(item.outputKind))) continue;
    all2.push(Buf.of(withoutLeadingDotSlash(item.destPath)));
  }
  sortPart(all2.room, 0, all2.length, (x, y) => orderOfBytes(x.bytes(), y.bytes()));
  all2.dedup((x, y) => isSame(x.bytes(), y.bytes()));
  const set2 = pinned(new BTreeSet<Pinned<Buf>>(new Vec<Pinned<Vec<Pinned<Buf>>>>(), all2.length));
  for (const it of all2.all()) {
    const end = set2.all.length;
    put<Pinned<Buf>>(set2.all, [end, 0], it);
  }
  const belowRoot = (path: Bytes): Pinned<Buf> => {
    const from = cowDeref_U8s(root).length + 1;
    return Buf.of(from <= path.length ? path.subarray(from) : NOTHING);
  };
  const isInSight = (folder: Bytes): boolean =>
    folder.length === cowDeref_U8s(root).length || holdsPathBelow(set, folder) || holdsPathBelow(set2, belowRoot(folder).bytes());
  const folderOf2 = (path: Bytes): usize => path.length - basename(path).length - 1;
  // What an earlier build left where this one writes its executable is no file of the program.
  const zBox: Bytes | null = orNull(() => getcwdAlloc(), ThrownSysErrorError);
  let buf: Pinned<Buf> | null;
  if (zBox !== null) {
    const folder = zBoxAsBytes(zBox);
    const self = pinned(GenericPath.resolve([folder, entryName]).intoPortable());
    buf = Buf.of(self.asSlice());
  } else {
    buf = null;
  }
  const outfile = buf;
  const isOutfile = (path: Bytes): boolean => {
    const isWhole: boolean = outfile !== null && holdsFor(outfile.bytes(), outfile => isSame(path, outfile));
    return isWhole;
  };
  // `bun run` refuses a `.json` file without a byte in it, and the build reads it as an empty object.
  const isReadAsByBunRun = (file: Pinned<OutputFile>): boolean => file.size > 0 || !endsWithText(file.destPath, ".json");
  const data = pinned(BTreeMap.default<Pinned<Buf>, Pinned<OutputFile>>());
  for (const dataFile of dataFiles.all()) {
    const portable = toPortable(dataFile);
    const spelled: Pinned<Buf> = portable.kind === CowKind.Borrowed ? Buf.of(portable.value) : portable.value;
    const isBelowRoot =
      startsWith(spelled.bytes(), cowDeref_U8s(root)) &&
      holdsFor(cowDeref_U8s(root).length, at => at < spelled.length && spelled.room[at] === ch("/"));
    const underRoot = pathFromRoot(rootDirectory, letters("/"), dataFile);
    if (!isBelowRoot || underRoot === null || holdsFor(belowRoot(spelled.bytes()), buffer => !isSame(underRoot.bytes(), buffer.bytes())))
      continue;
    const files = pinned(new Vec<Pinned<OutputFile>>());
    const result = failureOf(() => collectCompileAssets([dataFile], NOTHING, files), ThrownString);
    if (result instanceof ThrownString) continue;
    const file: Pinned<OutputFile> | null = files.length > 0 ? files.pop() : null;
    if (file !== null && isReadAsByBunRun(file)) data.insert(spelled, file, vecU8CmpOrd);
  }
  const broughtIntoSight = pinned(BTreeMap.default<Pinned<Buf>, boolean>());
  const lengthOfTop = pinned(BTreeMap.default<Pinned<Buf>, usize>());
  const iterator: Pinned<Keys<Pinned<Buf>, Pinned<OutputFile>>> = new Keys<Pinned<Buf>, Pinned<OutputFile>>(data.iter());
  for (;;) {
    const x = iterator.inner.range.from[0];
    const iteratorX = iterator.inner.range.to[0];
    const x2 = iterator.inner.range.from[1];
    const x3 = iterator.inner.range.to[1];
    if (!((orderOf(x, iteratorX) || orderOf(x2, x3)) < 0)) break;
    const [part, at] = iterator.inner.range.from;
    iterator.inner.range.from = mapAfter(iterator.inner.range.keys, iterator.inner.range.from);
    const buf: [Pinned<Buf>, Pinned<OutputFile>] | null = [
      iterator.inner.range.keys[part].room[at],
      iterator.inner.range.values[part].room[at],
    ];
    if (buf === null) break;
    const spelled = buf[0];
    let highestOutOfSight: Bytes | null = null;
    let folder: Bytes = spelled.room.subarray(0, folderOf2(spelled.bytes()));
    while (!isInSight(folder)) {
      highestOutOfSight = folder;
      folder = folder.subarray(0, folderOf2(folder));
    }
    const folder2 = highestOutOfSight;
    if (folder2 === null) continue;
    lengthOfTop.insert_2(spelled.clone(), folder2.length, vecU8CmpOrd);
    if (!(placeOf_VecU8U8s(broughtIntoSight.keys.all(), folder2) instanceof ThrownUsizeAndUsize)) continue;
    const below = listBelow(folder2);
    let holds: boolean;
    if (below !== null) {
      const files = below[0];
      const folders = below[1];
      const withFiles = pinned(new BTreeSet<Pinned<Buf>>(new Vec<Pinned<Vec<Pinned<Buf>>>>(), 0));
      for (const file of files.all()) {
        let inner: Bytes = file.bytes();
        for (;;) {
          const end: usize | null = immutableLastIndexOfChar(inner, ch("/"));
          if (end === null) break;
          inner = inner.subarray(0, end);
          if (!withFiles.insert(Buf.of(inner), vecU8CmpOrd)) break;
        }
      }
      const isData = (file: Pinned<Buf>): boolean => {
        const path = pinned(concat(folder2, letters("/"), file.bytes()));
        return !(placeOf<Pinned<Buf>>(data.keys.all(), path, vecU8CmpOrd) instanceof ThrownUsizeAndUsize) || isOutfile(path.bytes());
      };
      holds =
        files.all().every(x => isData(x)) &&
        folders.all().every(item => !(placeOf<Pinned<Buf>>(withFiles.all.all(), item, vecU8CmpOrd) instanceof ThrownUsizeAndUsize));
    } else {
      holds = false;
    }
    const isWhole = holds;
    broughtIntoSight.insert(Buf.of(folder2), isWhole, vecU8CmpOrd);
  }
  const comesIntoSight = (folder: Bytes): boolean => {
    const place = placeOf_VecU8U8s(broughtIntoSight.keys.all(), folder);
    const result = place instanceof ThrownUsizeAndUsize ? null : place;
    const result2: [usize, usize] | null = result;
    return result2 !== null && broughtIntoSight.values.room[result2[0]].room[result2[1]] === true;
  };
  const isHeldWhole = pinned(BTreeMap.default<Pinned<Buf>, boolean>());
  const fsOnlyPaths = pinned(new Vec<Pinned<PathForFileSystemAlone>>());
  const firstName = (path: Bytes): usize => indexOfCharUsize(path, ch("/")) ?? path.length;
  const keys: Pinned<Keys<Pinned<Buf>, Pinned<OutputFile>>> = new Keys<Pinned<Buf>, Pinned<OutputFile>>(data.iter());
  const spelledPaths = pinned(new Vec<Pinned<Buf>>());
  for (;;) {
    const x = keys.inner.range.from[0];
    const keysX = keys.inner.range.to[0];
    const x2 = keys.inner.range.from[1];
    const x3 = keys.inner.range.to[1];
    if (!((orderOf(x, keysX) || orderOf(x2, x3)) < 0)) break;
    const [part, at] = keys.inner.range.from;
    keys.inner.range.from = mapAfter(keys.inner.range.keys, keys.inner.range.from);
    const buf: [Pinned<Buf>, Pinned<OutputFile>] | null = [keys.inner.range.keys[part].room[at], keys.inner.range.values[part].room[at]];
    if (buf === null) break;
    spelledPaths.push(buf[0].clone());
  }
  for (const spelled of spelledPaths.all()) {
    const underRoot = belowRoot(spelled.bytes());
    const entryNameBasename = basename(entryName);
    const holds =
      isSame(underRoot.room.subarray(0, firstName(underRoot.bytes())), entryNameBasename) ||
      !(placeOf<Pinned<Buf>>(set2.all.all(), underRoot, vecU8CmpOrd) instanceof ThrownUsizeAndUsize);
    if (holds) continue;
    const folder: Bytes = spelled.room.subarray(0, folderOf2(spelled.bytes()));
    const folderIsInSight = isInSight(folder);
    let isWhole: boolean;
    if (folderIsInSight) {
      const key = pinned(Buf.of(folder));
      const self = new Entry<Pinned<Buf>, boolean>(isHeldWhole, placeOf<Pinned<Buf>>(isHeldWhole.keys.all(), key, vecU8CmpOrd), key);
      const place = self.place;
      let part: usize;
      let at: usize;
      if (!(place instanceof ThrownUsizeAndUsize)) {
        part = place[0];
        at = place[1];
      } else {
        const place2 = place.error;
        const key = self.key;
        const list = listIn(folder);
        let holds: boolean;
        if (list !== null) {
          const files = list[0];
          const folders = list[1];
          const wholePath = (name: Pinned<Buf>): Pinned<Buf> => concat(folder, letters("/"), name.bytes());
          const isHeld = (name: Pinned<Buf>): boolean => {
            const path = wholePath(name);
            const place = placeOf<Pinned<Buf>>(data.keys.all(), path, vecU8CmpOrd);
            const holds =
              !(place instanceof ThrownUsizeAndUsize) ||
              isOutfile(path.bytes()) ||
              !(placeOf<Pinned<Buf>>(set.all.all(), path, vecU8CmpOrd) instanceof ThrownUsizeAndUsize);
            if (holds) return true;
            const value = belowRoot(path.bytes());
            return !(placeOf<Pinned<Buf>>(set2.all.all(), value, vecU8CmpOrd) instanceof ThrownUsizeAndUsize);
          };
          const isSeen = (name: Pinned<Buf>): boolean => {
            const path = wholePath(name);
            return isInSight(path.bytes()) || comesIntoSight(path.bytes());
          };
          holds = files.all().every(x => isHeld(x)) && folders.all().every(x => isSeen(x));
        } else {
          holds = false;
        }
        const add = self.map.add(place2, key, holds);
        part = add[0];
        at = add[1];
      }
      isWhole = self.map.values.room[part].room[at];
    } else {
      const place = placeOf<Pinned<Buf>>(lengthOfTop.keys.all(), spelled, vecU8CmpOrd);
      const result = place instanceof ThrownUsizeAndUsize ? null : place;
      const result2: [usize, usize] | null = result;
      isWhole = result2 !== null && comesIntoSight(spelled.room.subarray(0, lengthOfTop.values.room[result2[0]].room[result2[1]]));
    }
    const removeEntry = data.removeEntry(spelled);
    if (!(removeEntry !== null && isWhole)) continue;
    const file = removeEntry[1];
    fsOnlyPaths.push(
      new PathForFileSystemAlone(
        /* pathBelowRoot */ underRoot.clone(),
        modifiedAt(spelled.bytes()) ?? i64(0),
        /* isFolder */ false,
        /* isAsset */ false,
      ),
    );
    file.destPath = underRoot.bytes();
    addAsset(file, withoutText, outputFiles);
  }
  const folders = pinned(new BTreeSet<Pinned<Buf>>(new Vec<Pinned<Vec<Pinned<Buf>>>>(), 0));
  for (const file of fsOnlyPaths.all()) {
    const spelled = pinned(concat(cowDeref_U8s(root), letters("/"), file.pathBelowRoot.bytes()));
    const place = placeOf<Pinned<Buf>>(lengthOfTop.keys.all(), spelled, vecU8CmpOrd);
    const result = place instanceof ThrownUsizeAndUsize ? null : place;
    const result2: [usize, usize] | null = result;
    if (result2 === null) continue;
    const length = lengthOfTop.values.room[result2[0]].room[result2[1]];
    const leastLength = length - cowDeref_U8s(root).length - 1;
    const iterator: Pinned<Successors<Bytes>> = new Successors<Bytes>(folderOf(file.pathBelowRoot.bytes()), folderOf);
    for (let folder = iterator.iteratorNext(); folder !== null; folder = iterator.iteratorNext()) {
      if (!(folder.length >= leastLength)) break;
      if (!folders.insert(Buf.of(folder), vecU8CmpOrd)) break;
    }
  }
  const bufs = folders.all.all();
  const all3 = pinned(new Vec<Pinned<Buf>>());
  for (const part of bufs) {
    for (const item of part.all()) {
      all3.push(item);
    }
  }
  reversePart(all3.room, 0, all3.length);
  const intoIter: IntoIter<Pinned<Buf>> = new IntoIter<Pinned<Buf>>(all3);
  for (;;) {
    const next: Pinned<Buf> | null = intoIter.reversed.length > 0 ? intoIter.reversed.pop() : null;
    if (next === null) break;
    fsOnlyPaths.push(
      new PathForFileSystemAlone(/* pathBelowRoot */ next.moved(), /* modifiedAt */ 0n, /* isFolder */ true, /* isAsset */ false),
    );
  }
  return fsOnlyPaths.moved();
}

/** The file of a compiled module is empty: `require()` and `import()` find the code. */
function hasNoText(file: Pinned<OutputFile>): boolean {
  "use inline";
  return file.size === 0 && outputKindIsFileInStandaloneMode(file.outputKind);
}

function modulesWithoutText(outputFiles: Lasting<Pinned<OutputFile>[]>): Pinned<BTreeMap<Bytes, usize>> {
  const all = pinned(new Vec<[Bytes, usize]>());
  for (let item = 0; item < outputFiles.length; item++) {
    const file = outputFiles[item];
    if (!hasNoText(file)) continue;
    const path = withoutLeadingDotSlash(file.destPath);
    all.push([kept(path), item]);
  }
  sortPart(all.room, 0, all.length, (x, y) => orderOfBytes(x[0], y[0]));
  const map = pinned(new BTreeMap<Bytes, usize>(new Vec<Pinned<Vec<Bytes>>>(), new Vec<Pinned<Vec<usize>>>(), 0));
  const bytess = all.all();
  for (const [k, v] of bytess) map.insert_2(k, v, boxU8sCmp);
  return map;
}

/** An asset at the path of a compiled module gives the module's file its bytes, which `node:fs` and `Bun.file()` read, and its loader: the bytes are stored as they are, not as text that the executable runs. */
const LARGE_FILE_SIZE: usize = 10 * 0x400 * 0x400;

function addAsset(
  asset: Pinned<OutputFile>,
  modulesWithoutText: Pinned<BTreeMap<Bytes, usize>>,
  outputFiles: Pinned<Vec<Pinned<OutputFile>>>,
): usize {
  const removeEntryBytes = modulesWithoutText.removeEntryBytes(asset.destPath);
  if (removeEntryBytes !== null) {
    const index = removeEntryBytes[1];
    const module = outputFiles.room[index];
    module.loader = asset.loader;
    module.size = asset.size;
    module.sizeWithoutSourcemap = asset.sizeWithoutSourcemap;
    module.value = asset.value;
    return index;
  }
  outputFiles.push(asset);
  return outputFiles.length - 1;
}

const enum AssetOrigin {
  Explicit,
  Implicit,
}

/** `implicit` is `FilesForFileSystem.implicitlyEmbedded`. Such a file is embedded at its own path only and yields to whatever is already there. */
function addAssetsUnderRoot(
  assets: Lasting<Bytes[]>,
  implicit: Lasting<Bytes[]>,
  entryName: Bytes,
  rootDirectory: Bytes,
  outputFiles: Pinned<Vec<Pinned<OutputFile>>>,
  log: Log,
): [Pinned<Buf>, Pinned<Vec<Pinned<PathForFileSystemAlone>>>] {
  let workingDirectory: Bytes;
  try {
    workingDirectory = getcwdAlloc();
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownAssetError({ kind: AssetErrorKind.WorkingDirectoryUnreadable, value: e.error });
  }
  const withoutText = modulesWithoutText(outputFiles.all());
  const pathsOfFilesGiven = pinned(new Vec<Bytes>());
  const outsideFolders = pinned(new Vec<Bytes>());
  const paths = pinned(new Vec<Pinned<PathForFileSystemAlone>>());
  const all = outputFiles.all();
  const vec = pinned(new Vec<[Bytes, usize | null]>());
  for (let item = 0; item < all.length; item++) {
    const file = all[item];
    if (!(!hasNoText(file) && outputKindIsFileInStandaloneMode(file.outputKind))) continue;
    vec.push([kept(withoutLeadingDotSlash(file.destPath)), item]);
  }
  sortPart(vec.room, 0, vec.length, (x, y) => orderOfBytes(x[0], y[0]));
  const map = pinned(new BTreeMap<Bytes, usize | null>(new Vec<Pinned<Vec<Bytes>>>(), new Vec<Pinned<Vec<usize | null>>>(), 0));
  const bytess = vec.all();
  for (const [k, v] of bytess) {
    map.insertBytes(k, v);
  }
  const count = assets.length;
  const count2 = count + implicit.length;
  for (let i = 0; i < count2; i++) {
    const bytes: [Bytes, AssetOrigin] = i < count ? [assets[i], AssetOrigin.Explicit] : [implicit[i - count], AssetOrigin.Implicit];
    const asset = bytes[0];
    const origin = bytes[1];
    const isExplicit = origin === AssetOrigin.Explicit;
    const files = pinned(new Vec<Pinned<OutputFile>>());
    const collected = failureOf(() => collectCompileAssets([asset], NOTHING, files), ThrownString);
    if (collected instanceof ThrownString && !isExplicit) continue;
    try {
      if (collected instanceof ThrownString) throw collected;
    } catch (e) {
      if (!(e instanceof ThrownString)) throw e;
      throw new ThrownAssetError({ kind: AssetErrorKind.NotCollected, value: e.error });
    }
    const assetPath = withoutTrailingSep(asset);
    const assetName = pinned(toEmbeddedName(basename(assetPath)));
    const fromRoot = pathFromRoot(rootDirectory, zBoxAsBytes(workingDirectory), assetPath);
    const embeddedPath = fromRoot !== null ? fromRoot.bytes() : assetName.bytes();
    const firstNameLength = indexOfCharUsize(embeddedPath, ch("/")) ?? embeddedPath.length;
    const entryNameBasename = basename(entryName);
    const isAtEntryPoint = isSame(embeddedPath.subarray(0, firstNameLength), entryNameBasename);
    if (isAtEntryPoint && !isExplicit) continue;
    if (isAtEntryPoint) throw new ThrownAssetError({ kind: AssetErrorKind.EmbedsAtEntryPoint, asset: kept(asset) });
    // A folder outside the root directory was embedded under its base name before it kept its path.
    const folderGiven: Pinned<Buf> | null = fromRoot !== null ? graphPath(fromRoot.bytes(), NOTHING) : null;
    const isFolder = files.length !== 0 && files.all().every(x => !isSame(x.destPath, assetName.bytes()));
    if (folderGiven !== null && isFolder && startsWithText(folderGiven.bytes(), "../")) outsideFolders.push(folderGiven.bytes());
    for (const file of files.all()) {
      let file2 = file;
      const isFileGiven = isSame(file2.destPath, assetName.bytes());
      const pathBelowAsset = pinned(Buf.of(file2.destPath.subarray(Math.min(assetName.length, file2.destPath.length))));
      const pathOnDisk = pinned(concat(assetPath, pathBelowAsset.bytes()));
      const contents = valueAsSlice(file2.value);
      const contents2 = readDatabaseWithLog(pathOnDisk.bytes(), contents);
      if (contents2 !== null) file2 = assetOutputFile(Buf.of(file2.destPath), contents2);
      if (fromRoot !== null) {
        const pathInAsset = stripPrefixBytes(file2.destPath, assetName.bytes())!;
        const buffer = pinned(graphPath(fromRoot.bytes(), pathInAsset));
        file2.destPath = buffer.bytes();
      }
      if (!isExplicit && !(placeOf<Bytes>(map.keys.all(), file2.destPath, boxU8sCmp) instanceof ThrownUsizeAndUsize)) continue;
      if (!isExplicit && file2.size > LARGE_FILE_SIZE) {
        log.addWarningFmt(
          null,
          LOC_EMPTY,
          `the executable embeds ${displayed(quote(file2.destPath))}, which a package reads: ${0 + Math.trunc(file2.size / 0x100000)} MB`,
        );
      }
      if (isFileGiven && isExplicit) pathsOfFilesGiven.push(kept(file2.destPath));
      pushAssetPaths(file2.destPath, pathOnDisk.bytes(), isExplicit, paths);
      const earlier = map.insertBytes(kept(file2.destPath), null);
      if (earlier === undefined) {
        addAsset(file2, withoutText, outputFiles);
        continue;
      }
      // A native addon that a module has embedded stands at the path of its source already.
      const isSameFile = earlier !== null && isSame(valueAsSlice(outputFiles.room[earlier].value), valueAsSlice(file2.value));
      if (!isSameFile) throw new ThrownAssetError({ kind: AssetErrorKind.Collides, asset: kept(asset), path: file2.destPath });
    }
  }
  const namedAtRoot = pinned(findAssetsNamedAtRoot(pathsOfFilesGiven.all(), outsideFolders.all(), outputFiles.all()));
  return [namedAtRoot, paths];
}

/** Pushes the file at `pathBelowRoot` (`pathOnDisk` during the build) and the folders below the root that hold it. */
function pushAssetPaths(
  pathBelowRoot: Bytes,
  pathOnDisk: Bytes,
  isExplicit: boolean,
  paths: Pinned<Vec<Pinned<PathForFileSystemAlone>>>,
): void {
  const pathBelowRoot2 = withoutLeadingDotSlash(pathBelowRoot);
  const isAboveRoot = startsWithText(pathBelowRoot2, "../");
  // `Bun.embeddedFiles` lists only explicit assets.
  const x = pinned(Buf.of(pathBelowRoot2));
  const x2: i64 | null | undefined = !isAboveRoot ? modifiedAt(pathOnDisk) : undefined;
  const x3 = x2 !== undefined ? x2 : null;
  paths.push(
    new PathForFileSystemAlone(
      /* pathBelowRoot */ x.moved(),
      /* modifiedAt */ x3 ?? i64(0),
      /* isFolder */ false,
      /* isAsset */ isExplicit,
    ),
  );
  if (isAboveRoot) return;
  const iterator: Pinned<Successors<Bytes>> = new Successors<Bytes>(folderOf(pathBelowRoot2), folderOf);
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (next.length < 1) break;
    paths.push(
      new PathForFileSystemAlone(
        /* pathBelowRoot */
        Buf.of(next),
        /* modifiedAt */
        0n,
        /* isFolder */
        true,
        /* isAsset */
        true,
      ),
    );
  }
}

/** The time that the disk has for a folder also moves with files that are no part of the program. */
function setTimesOfFolders(paths: Lasting<Pinned<PathForFileSystemAlone>[]>): void {
  const newest = pinned(BTreeMap.default<Pinned<Buf>, i64>());
  for (const file of paths) {
    if (file.isFolder) continue;
    const iterator: Pinned<Successors<Bytes>> = new Successors<Bytes>(folderOf(file.pathBelowRoot.bytes()), folderOf);
    for (let folder = iterator.iteratorNext(); folder !== null; folder = iterator.iteratorNext()) {
      if (folder.length < 1) break;
      const key = pinned(Buf.of(folder));
      const result = placeOf<Pinned<Buf>>(newest.keys.all(), key, vecU8CmpOrd);
      const default_ = file.modifiedAt;
      const self = new Entry<Pinned<Buf>, i64>(newest, result, key);
      const place = self.place;
      let part: usize;
      let at: usize;
      if (!(place instanceof ThrownUsizeAndUsize)) {
        part = place[0];
        at = place[1];
      } else {
        const place2 = place.error;
        const add = self.map.add(place2, self.key, default_);
        part = add[0];
        at = add[1];
      }
      self.map.values.room[part].room[at] = maxI64(file.modifiedAt, self.map.values.room[part].room[at]);
    }
  }
  for (const folder of paths) {
    if (!folder.isFolder) continue;
    const place = placeOf<Pinned<Buf>>(newest.keys.all(), folder.pathBelowRoot, vecU8CmpOrd);
    const result = place instanceof ThrownUsizeAndUsize ? null : place;
    folder.modifiedAt = result !== null ? newest.values.room[result[0]].room[result[1]] : i64(0);
  }
}

/** Folders may share a base name: the executable tries each. */
function findAssetsNamedAtRoot(
  pathsOfFilesGiven: Lasting<Bytes[]>,
  outsideFolders: Lasting<Bytes[]>,
  outputFiles: Lasting<Pinned<OutputFile>[]>,
): Buf {
  const isTaken = (baseName: Bytes): boolean => {
    const found = outputFiles.some(item => {
      if (!outputKindIsFileInStandaloneMode(item.outputKind)) return false;
      const rest = stripPrefixBytes(withoutLeadingDotSlash(item.destPath), baseName);
      if (rest === null) return false;
      return rest.length === 0 || (rest.length >= 1 && rest[0] === ch("/"));
    });
    return found;
  };
  const isShared = (baseName: Bytes): boolean => {
    let count = 0;
    for (const item of pathsOfFilesGiven) {
      if (!isSame(basename(item), baseName)) continue;
      count++;
    }
    return count > 1;
  };
  // A folder below the root may have the same base name. Its files are tried first, as `bun run` does.
  const isRootFile = (baseName: Bytes): boolean => {
    const found = outputFiles.some(item => {
      if (!outputKindIsFileInStandaloneMode(item.outputKind)) return false;
      return isSame(withoutLeadingDotSlash(item.destPath), baseName);
    });
    return found;
  };
  const all = pinned(new Buf());
  for (const part of pathsOfFilesGiven) {
    const baseName = basename(part);
    if (!(!isShared(baseName) && !isTaken(baseName))) continue;
    const all2: Lasting<u8[]> = [0];
    for (const item of part) all.push(item);
    for (const item of all2) all.push(item);
  }
  for (const part of outsideFolders) {
    if (!!isRootFile(basename(part))) continue;
    const all2: Lasting<u8[]> = [0];
    for (const item of part) all.push(item);
    for (const item of all2) all.push(item);
  }
  return all.moved();
}

/** `null` if no relative path leads there, as on another Windows drive. */
function pathFromRoot(rootDirectory: Bytes, workingDirectory: Bytes, assetPath: Bytes): Pinned<Buf> | null {
  const writtenPath = pinned(GenericPath.resolve([workingDirectory, assetPath]));
  const writtenFolder: Bytes | null = dirname(writtenPath.asSlice());
  if (writtenFolder === null) return null;
  const realPathBuffer = pinned(pathBufferPoolGet());
  try {
    const realFolder: Bytes | null = orNull(
      () => realpath(zBoxAsZstr(zBoxFromBytes(writtenFolder)), realPathBuffer.buf),
      ThrownSysErrorError,
    );
    const foldersBelowRoot = (folder: Bytes): Pinned<Buf> | null => {
      const folders = bunPathsStripPrefix(folder, rootDirectory);
      if (folders === null) return null;
      if (folders.length === 0) return new Buf();
      return concat(folders, letters("/"));
    };
    const foldersAboveRoot = (folder: Bytes): Pinned<Buf> | null => {
      const relative = pinned(GenericPath.relative(rootDirectory, folder));
      return startsWithText(relative.asSlice(), "..") ? concat(relative.asSlice(), letters("/")) : null;
    };
    const buf = realFolder !== null ? foldersBelowRoot(realFolder) : null;
    const folders = buf ?? foldersBelowRoot(writtenFolder) ?? foldersAboveRoot(realFolder ?? writtenFolder);
    if (folders === null) return null;
    return concat(folders.bytes(), basename(writtenPath.asSlice()));
  } finally {
    realPathBuffer.drop();
  }
}

function addAssetsInPlace(assets: Lasting<Bytes[]>, outputFiles: Pinned<Vec<Pinned<OutputFile>>>): void {
  let workingDirectory: Bytes;
  try {
    workingDirectory = getcwdAlloc();
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownAssetError({ kind: AssetErrorKind.WorkingDirectoryUnreadable, value: e.error });
  }
  using realPathBuffer = pinned(pathBufferPoolGet());
  // What a module has embedded stands at the path of its source already.
  const all = outputFiles.all();
  const vec = pinned(new Vec<Bytes>());
  for (const item of all) {
    if (item.size <= 0) continue;
    vec.push(kept(item.destPath));
  }
  sortPart(vec.room, 0, vec.length, (x, y) => orderOfBytes(x, y));
  vec.dedup((x, y) => isSame(x, y));
  const set = pinned(new BTreeSet<Bytes>(new Vec<Pinned<Vec<Bytes>>>(), vec.length));
  for (const it of vec.all()) {
    const end = set.all.length;
    put<Bytes>(set.all, [end, 0], it);
  }
  const withoutText = modulesWithoutText(outputFiles.all());
  const added = pinned(BTreeMap.default<Bytes, usize>());
  for (const asset of assets) {
    const files = pinned(new Vec<Pinned<OutputFile>>());
    try {
      collectCompileAssets([asset], NOTHING, files);
    } catch (e) {
      if (!(e instanceof ThrownString)) throw e;
      throw new ThrownAssetError({ kind: AssetErrorKind.NotCollected, value: e.error });
    }
    const assetPath = withoutTrailingSep(asset);
    const assetName = pinned(toEmbeddedName(basename(assetPath)));
    const writtenPath = pinned(GenericPath.resolve([zBoxAsBytes(workingDirectory), assetPath]));
    let realPath: Bytes;
    try {
      realPath = realpath(writtenPath.asSlice(), realPathBuffer.buf);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownAssetError({ kind: AssetErrorKind.Unreadable, asset: kept(asset), error: e.error });
    }
    for (const file of files.all()) {
      const pathInAsset = stripPrefixBytes(file.destPath, assetName.bytes())!;
      const writtenDest = pinned(graphPath(writtenPath.asSlice(), pathInAsset));
      if (!(placeOf<Bytes>(set.all.all(), writtenDest.bytes(), boxU8sCmp) instanceof ThrownUsizeAndUsize)) continue;
      let atRealPath: Pinned<OutputFile> | null;
      if (!isSame(realPath, writtenPath.asSlice())) {
        const realDest = pinned(graphPath(realPath, pathInAsset));
        atRealPath = assetOutputFile(realDest, Buf.of(valueAsSlice(file.value)));
      } else {
        atRealPath = null;
      }
      file.destPath = writtenDest.bytes();
      const outputFiles2: Lasting<Pinned<OutputFile>[]> = atRealPath !== null ? [atRealPath] : [];
      const outputFiles3: Lasting<Pinned<OutputFile>[]> = [file];
      for (const file of outputFiles2) {
        const place = placeOf<Bytes>(added.keys.all(), file.destPath, boxU8sCmp);
        const result = place instanceof ThrownUsizeAndUsize ? null : place;
        if (result === null) {
          const path = kept(file.destPath);
          added.insert_2(path, addAsset(file, withoutText, outputFiles), boxU8sCmp);
          continue;
        }
        const earlier = added.values.room[result[0]].room[result[1]];
        if (!isSame(valueAsSlice(outputFiles.room[earlier].value), valueAsSlice(file.value))) {
          throw new ThrownAssetError({ kind: AssetErrorKind.Collides, asset: kept(asset), path: file.destPath });
        }
      }
      for (const file of outputFiles3) {
        const place = placeOf<Bytes>(added.keys.all(), file.destPath, boxU8sCmp);
        const result = place instanceof ThrownUsizeAndUsize ? null : place;
        if (result === null) {
          const path = kept(file.destPath);
          added.insert_2(path, addAsset(file, withoutText, outputFiles), boxU8sCmp);
          continue;
        }
        const earlier = added.values.room[result[0]].room[result[1]];
        if (!isSame(valueAsSlice(outputFiles.room[earlier].value), valueAsSlice(file.value))) {
          throw new ThrownAssetError({ kind: AssetErrorKind.Collides, asset: kept(asset), path: file.destPath });
        }
      }
    }
  }
}

/** Empty for `/`, so that what is below `path` starts one byte after its end. */
function trimTrailingSeparators(path: Bytes): Bytes {
  for (;;) {
    if (path.length < 1) break;
    const last = path[path.length - 1];
    const rest = path.subarray(0, path.length - 1);
    if (!pathsIsSep(last)) break;
    path = rest;
  }
  return path;
}

function graphPath(assetPath: Bytes, pathInAsset: Bytes): Buf {
  const path = pinned(toEmbeddedName(concat(assetPath, pathInAsset).bytes()));
  toPortableInPlace(path.bytes());
  return path.moved();
}

export function assetOutputFile(dest: Pinned<Buf>, bytes: Pinned<Buf>): Pinned<OutputFile> {
  return new OutputFile(
    Loader.File,
    Loader.File,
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
    dest.bytes(),
    Side.Client,
    /* entryPointIndex */ null,
    /* referencedCssChunks */ [],
    /* sourceIndex */ 0xffffffff,
    BakeExtra.default(),
    /* loadOrder */ 0xffffffff,
    /* loadsAtStartup */ false,
    /* prelinkedModuleIndex */ 0xffffffff,
    /* bytecodeEntryOffset */ 0,
  );
}

/**
 * Where the root directory of the build lies, seen from the working directory: below it, the same folder, or above it.
 * An executable that is shipped tells nobody the folders of the machine that built it, so a root that lies elsewhere is not written down.
 */
function findRootBelowWorkingDirectory(rootDirectory: Bytes): Pinned<Buf> | null {
  const workingDirectory: Bytes | null = orNull(() => getcwdAlloc(), ThrownSysErrorError);
  if (workingDirectory === null) return null;
  const root = pinned(GenericPath.relative(zBoxAsBytes(workingDirectory), rootDirectory));
  const names = pinned(bunPathsComponents(root.asSlice()));
  const bytes = names.next();
  const goesUp = bytes !== null && isText(bytes, "..");
  let holds = !goesUp;
  if (!holds) {
    let found: boolean = true;
    for (let next = names.next(); next !== null; next = names.next()) {
      if (!isText(next, "..")) {
        found = false;
        break;
      }
    }
    holds = found;
  }
  return holds ? Buf.of(root.asSlice()) : null;
}

/**
 * Where the root directory lies, seen from the folder of the executable: the folders of an installed program keep their places. Nothing is recorded
 * where the two have no folder in common but the root of the disk, or where the way there names more than two folders: that tells where the program was built.
 */
function findRootFromExecutable(rootDirectory: Bytes, outfile: Bytes): Pinned<Buf> | null {
  const workingDirectory: Bytes | null = orNull(() => getcwdAlloc(), ThrownSysErrorError);
  if (workingDirectory === null) return null;
  const outfile2 = pinned(GenericPath.resolve([zBoxAsBytes(workingDirectory), outfile]));
  const folder = dirnameOrRoot(outfile2.asSlice());
  const self = pinned(GenericPath.relative(folder, rootDirectory));
  const root = self.asSlice();
  if (isAbsolute(root)) return null;
  const isSep = (given: u8): boolean => pathsIsSep(given);
  const iterator: Pinned<Split<u8, Bytes>> = new Split<u8, Bytes>(root, isSep, false);
  let count = 0;
  for (let next = iterator.next_2(); next !== null; next = iterator.next_2()) {
    if (!isText(next, "..")) break;
    count++;
  }
  const split: Pinned<Split<u8, Bytes>> = new Split<u8, Bytes>(root, isSep, false);
  let count2 = 0;
  for (let next = split.next_2(); next !== null; next = split.next_2()) {
    if (next.length === 0) continue;
    count2++;
  }
  const names = count2 - count;
  const iterator2: Pinned<Split<u8, Bytes>> = new Split<u8, Bytes>(folder, isSep, false);
  let count3 = 0;
  for (let next = iterator2.next_2(); next !== null; next = iterator2.next_2()) {
    if (next.length === 0) continue;
    count3++;
  }
  return count < count3 && names <= 2 ? Buf.of(root) : null;
}

function pairEntryPoints(
  entryPoints: Lasting<AotEntryPoint[]>,
  moduleIds: Lasting<EngineModuleId[]>,
  runsInPlace: boolean,
): Vec<CompiledEntryPointInput> {
  if (entryPoints.length !== moduleIds.length) throw new ThrownCompileFailure(corruptedProgram());
  const count = Math.min(entryPoints.length, moduleIds.length);
  // An executable that is shipped tells nobody the folders of the machine that built it.
  const all = pinned(new Vec<CompiledEntryPointInput>());
  all.reserve(count);
  for (let i = 0; i < count; i++) {
    const entryPoint = entryPoints[i];
    const moduleId = moduleIds[i];
    all.push(
      new CompiledEntryPointInput(
        moduleId,
        runsInPlace ? entryPoint.sourcePath.bytes() : entryPoint.modulePath.bytes(),
        entryPoint.modulePath.bytes(),
      ),
    );
  }
  return all.moved();
}

/**
 * A file can be an entry point and be embedded with the `file` loader as well. Whoever starts the embedded copy by its
 * path, as a Worker does, gets the compiled program.
 */
function pairEmbeddedCopies(
  pairs: Pinned<Vec<CompiledEntryPointInput>>,
  entryPoints: Lasting<AotEntryPoint[]>,
  outputFiles: Lasting<Pinned<OutputFile>[]>,
): void {
  // Of the files with one path the executable holds the first, and a pair needs a file.
  const paths = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
  for (const copy_ of outputFiles) {
    const path = withoutLeadingDotSlash(copy_.destPath);
    const isFirst = paths.insert(Buf.of(path));
    const isHeld = copy_.value.kind === ValueKind.Buffer;
    const isCopy = copy_.entryPointIndex === null && copy_.outputKind === OutputKind.Asset;
    if (!isFirst || !isHeld || !isCopy) continue;
    const isSource = (entryPoint: AotEntryPoint): boolean => entryPoint.isSourceOf(copy_, false);
    const position = positionFrom(0, entryPoints.length, i => isSource(entryPoints[i]));
    if (position === null) continue;
    if (position >= pairs.length) throw new ThrownCompileFailure(corruptedProgram());
    const compiled = pairs.room[position];
    const compiledEntryPointInput: CompiledEntryPointInput = new CompiledEntryPointInput(
      compiled.moduleId,
      compiled.sourcePath,
      compiled.modulePath,
    );
    copy_.entryPointIndex = pairs.length;
    pairs.push(compiledEntryPointInput);
  }
}

class ThrownBoxAotBuildFailure {
  constructor(readonly error: Gc<Ref<AotBuildFailure>>) {}
}
