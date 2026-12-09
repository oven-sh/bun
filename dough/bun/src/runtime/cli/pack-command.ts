"use on demand";
import { Buf, concat, stripPrefix, stripPrefixBytes, stripSuffix, zeros } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesNear,
  bytesOf,
  endsWithText,
  isAsciiDigit,
  isSame,
  isText,
  kept,
  startsWithText,
} from "../../../rust/bytes.ts";
import { Hashing } from "../../../rust/calls.ts";
import { Ref, caught, failureOf, unfailing, unreachable } from "../../../rust/core.ts";
import { Formatter, displayed, formatted } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { usizeOf } from "../../../rust/integers.ts";
import { type Aim, aim, aimed, givenUp } from "../../../rust/pointers.ts";
import { takeLock } from "../../../rust/threads.ts";
import { Vec, mappedList, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { ch, i64, int, letters, rawEquals, u64, wrapU64 } from "dough";
import {
  ConfigureEnvOptions,
  Context as CliPublishCommandContext,
  PackageFilesKind,
  cliDupe,
  publishCommandFindWorkspaceReadme,
  publishCommandNormalizedPackage,
  publishCommandRefuseProvenance,
  publishCommandRefuseTag,
  runCommandConfigureEnvForRun,
  runCommandRunLifecycleScriptForeground,
} from "../../ahead.ts";
import { displayPath, openMemory } from "../../archive/index.ts";
import { type EArray, EObject, EString } from "../../ast/e.ts";
import { ThrownAstErrorError } from "../../ast/error.ts";
import { type ArrayIterator, DataKind, Expr, type Query, arrayIteratorNext } from "../../ast/expr.ts";
import type { Property } from "../../ast/g.ts";
import { type Indentation, Source, locDefault } from "../../ast/index.ts";
import { storeRefAsPtr } from "../../ast/nodes.ts";
import { encodeAlloc } from "../../base64/index.ts";
import { trim, trimLeft } from "../../bun-alloc/index.ts";
import {
  type SizeFormatter,
  bytesToHexLowerString,
  escapeControlChars as fmtEscapeControlChars,
  escapeControlCharsFmt_BStr,
  escapeControlCharsFmt_TarballNameFormatter2,
  integrity,
  size,
} from "../../bun-core/fmt.ts";
import { NodeId, Unit, addExitCallback, crash, handleOom, package_json_version_with_sha } from "../../bun-core/global.ts";
import {
  Destination,
  enableAnsiColorsStderr,
  err as outputErr,
  errGeneric,
  errSys,
  printTintedTo,
  printTo,
} from "../../bun-core/output.ts";
import { Progress } from "../../bun-core/progress.ts";
import {
  WHITESPACE_CHARS,
  contains,
  containsAny,
  containsChar,
  immutableCountChar,
  immutableIndexOfChar,
  immutableLastIndexOfChar,
  indexOf,
  indexOfCharUsize,
  order,
  split,
  splitOnceChar,
  trimLeadingChar,
  withoutPrefixIfPossibleComptime,
  withoutUtf8Bom,
} from "../../bun-core/string/immutable.ts";
import { CoreString, utf8BytesSlice } from "../../bun-core/string/index.ts";
import {
  type Fd,
  FileKind,
  MAX_PATH_BYTES,
  fdCwd,
  kindFromMode,
  newMutex_OptionTmpfileGenericPathHeapBackendU8StyleFalseFd,
  zBoxAsBytes,
  zBoxAsZstr,
  zBoxFromBytes,
  zBoxFromVecWithNul,
  zStrFromSliceWithNul,
  zStrLen,
  zStrToZbox,
} from "../../bun-core/util.ts";
import type { Transpiler } from "../../bundler/transpiler.ts";
import { Tarball, TarballEntry, type TarballEntryKind } from "../../codegen/generated-bindgen-bun-runtime.ts";
import { StringHashMap } from "../../collections/array-hash-map.ts";
import { sortSliceBy } from "../../collections/index-sort.ts";
import { vecLenU32, vecSlice, vecSliceMut } from "../../collections/vec-ext.ts";
import { OfBytes3 } from "../../common/manuals.ts";
import { dropTmpfileGenericPathHeapBackendU8StyleFalseFd } from "../../common/members.ts";
import { ThrownBindgenError, ThrownNameTooLong, ThrownPackageNameError, ThrownString } from "../../common/records.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import { ownDrop, ownIntoDataStore } from "../../common/traits.ts";
import { SystemErrno, ThrownSystemErrno } from "../../errno/linux-errno.ts";
import { Prepared } from "../../glob/index.ts";
import { match } from "../../glob/matcher.ts";
import {
  DEPENDENCY_GROUP_DEPENDENCIES,
  DEPENDENCY_GROUP_DEV,
  DEPENDENCY_GROUP_OPTIONAL,
  DEPENDENCY_GROUP_PEER,
  type DependencyGroup,
} from "../../install-types/resolver-hooks.ts";
import { isScopedPackageName, trimLiteral } from "../../install/dependency.ts";
import { aliasIsSafeInstallTarget } from "../../install/package-installer.ts";
import { envMut, logMut } from "../../install/package-manager.ts";
import {
  Access,
  LogLevel,
  type PublishTarget,
  ToPackDestinationOfOptions,
  ToPackFilenameOfOptions,
  doRunScripts,
  logLevelIsVerbose,
  logLevelShowProgress,
} from "../../install/package-manager/package-manager-options.ts";
import type { PackageManager } from "../../install/package-manager/process-dependency-list.ts";
import { WorkspaceManifests } from "../../install/package-manager/workspace-manifests.ts";
import { GetJSONOptions, GetResultKind, type MapEntry } from "../../install/package-manager/workspace-package-jsoncache.ts";
import {
  ErrorKind as JsPrinterErrorErrorKind,
  ThrownJsPrinterErrorError,
  equalsError,
  errorName as jsPrinterErrorErrorName,
} from "../../js-printer/error.ts";
import { BufferWriter, PrintJsonOptions, Writer as JsPrinterWriter, printJson } from "../../js-printer/index.ts";
import { jsHeapError } from "../../jsc/bindgen.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { BinaryHeap } from "../../model/alloc/collections/binary-heap.ts";
import { allocSliceCopy2 } from "../../model/alloc/mimalloc-arena.ts";
import { Successors } from "../../model/core/iter/sources/successors.ts";
import { errorWriter, flush } from "../../model/core/output.ts";
import { cloneUtf8 } from "../../model/core/string.ts";
import { fastRandom } from "../../model/core/util.ts";
import type { Stat } from "../../model/libc/unix/linux-like/linux.ts";
import { sha1Final, sha1Init, sha1Update, sha512Final, sha512Init, sha512Update } from "../../model/sha-hmac/sha/evp.ts";
import { borrow } from "../../model/sys/file.ts";
import type { ContextData } from "../../options-types/context.ts";
import { ThrownParsersErrorError } from "../../parsers/error.ts";
import { guessIndentation, parsePackageJsonUtf8 } from "../../parsers/json.ts";
import {
  FileSystem,
  NODE_MODULES_NEEDLE,
  basename,
  climbsOut as pathsClimbsOut,
  dirname,
  dirnameOrRoot,
  withoutTrailingSep,
} from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { climbsOut as pathsPortableClimbsOut, fromPortable, isAbsolute } from "../../paths/portable.ts";
import type { BackRef } from "../../ptr/index.ts";
import type { DirInfo as DirInfoDirInfo } from "../../resolver/dir-info.ts";
import { ThrownStrAndString } from "./records.ts";
import {
  ErrorKind as RuntimeErrorErrorKind,
  type RuntimeErrorError,
  ThrownRuntimeErrorError,
  errorErrNameName,
  errorFromSysErrorError,
  errorName as runtimeErrorErrorName,
} from "../error.ts";
import { SlicedString } from "../../semver/index.ts";
import { type VersionFormatterU64, VersionType } from "../../semver/version.ts";
import { Dir, OpenDirOptions } from "../../sys/dir.ts";
import { type SysErrorError, ThrownSysErrorError } from "../../sys/error.ts";
import { File as SysFileFile } from "../../sys/file.ts";
import {
  CREAT,
  CloseOnDrop,
  EXCL,
  type IteratorResult,
  NOFOLLOW,
  O_CLOEXEC,
  RDONLY,
  TRUNC,
  Tmpfile,
  WRONLY,
  W_OK,
  type WrappedIterator,
  access,
  convertedSpelling,
  fstat,
  fstatat,
  internalBitFlagsDefault,
  iterate,
  lstat,
  lstatat,
  openFile,
  openat,
  read as sysRead,
  rename,
  unlink,
} from "../../sys/index.ts";
import { type TarErrorError, ThrownTarErrorError, errorFmt } from "../../tar/error.ts";
import { EncoderMutFn } from "../../tar/gzip.ts";
import { Dialect } from "../../tar/reader.ts";
import { File as TarWriterFile, Writer as WriterWriter, namesForHost } from "../../tar/writer.ts";
import { errorErrNameName as installErrorErrNameName } from "../../install/error.ts";

const FOR_EACH_DEPENDENCY_TABLE: Lasting<DependencyGroup[]> = [
  DEPENDENCY_GROUP_DEPENDENCIES,
  DEPENDENCY_GROUP_DEV,
  DEPENDENCY_GROUP_PEER,
  DEPENDENCY_GROUP_OPTIONAL,
];

const PACK_TABLE: Lasting<Bytes[]> = [letters("prepublishOnly"), letters("prepack"), letters("prepare")];

const PACK_PREPACK_ETC: Lasting<Bytes[]> = [letters("prepack"), letters("prepare")];

const ROOT_DEFAULT_IGNORE_PATTERNS_TABLE: Lasting<Bytes[]> = [
  letters("package-lock.json"),
  letters("yarn.lock"),
  letters("pnpm-lock.yaml"),
  letters("bun.lockb"),
  letters("bun.lock"),
];

type PatternFlags = u8;

export class Context implements Value {
  constructor(
    readonly manager: PackageManager,
    readonly commandCtx: ContextData,
    readonly bundledDeps: Inline<Pinned<Vec<BundledDep>>>,
    public stats: Stats,
  ) {}

  static printSummary(stats: Stats, maybeShasum: Bytes | null, maybeIntegrity: Bytes | null, logLevel: LogLevel): void {
    if (logLevel !== LogLevel.Silent && (logLevel as LogLevel) !== LogLevel.Quiet) {
      const p = stats.totalFiles;
      printTintedTo(Destination.Stdout, c => `\n${c.r}${c.b}${c.blue}Total files${c.r}: ${p}\n`);
      if (maybeShasum !== null) {
        const p02 = bytesToHexLowerString(maybeShasum);
        printTintedTo(Destination.Stdout, c => `${c.b}${c.blue}Shasum${c.r}: ${p02}\n`);
      }
      if (maybeIntegrity !== null) {
        const p02 = integrity(maybeIntegrity, true);
        printTintedTo(Destination.Stdout, c => `${c.b}${c.blue}Integrity${c.r}: ${displayed(p02)}\n`);
      }
      const p02 = fmtSize(stats.unpackedSize);
      printTintedTo(Destination.Stdout, c => `${c.b}${c.blue}Unpacked size${c.r}: ${displayed(p02)}\n`);
      if (stats.packedSize > 0) {
        const p03 = fmtSize(stats.packedSize);
        printTintedTo(Destination.Stdout, c => `${c.b}${c.blue}Packed size${c.r}: ${displayed(p03)}\n`);
      }
      if (stats.bundledDeps > 0) {
        const p03 = stats.bundledDeps;
        printTintedTo(Destination.Stdout, c => `${c.b}${c.blue}Bundled deps${c.r}: ${p03}\n`);
      }
    }
  }

  static printTarballPath<U>(path: U, logLevel: LogLevel, fmt: (escapeControlChars: U, f: Formatter) => true | null): void {
    // Quiet/silent output must be only the tarball path so `$(bun pm pack --quiet)` works.
    if (logLevel !== LogLevel.Silent && (logLevel as LogLevel) !== LogLevel.Quiet) printTo(Destination.Stdout, "\n");
    printTo(Destination.Stdout, `${formatted(f => fmt(path, f))}\n`);
  }
}

export class Stats implements Value {
  constructor(
    readonly unpackedSize: usize,
    readonly totalFiles: usize,
    readonly packedSize: usize,
    readonly bundledDeps: usize,
  ) {}

  withTotalFiles(value: usize): Stats {
    "use inline";
    return new Stats(this.unpackedSize, /* totalFiles */ value, this.packedSize, this.bundledDeps);
  }

  withPackedSize(value: usize): Stats {
    "use inline";
    return new Stats(this.unpackedSize, this.totalFiles, /* packedSize */ value, this.bundledDeps);
  }

  withBundledDeps(value: usize): Stats {
    "use inline";
    return new Stats(this.unpackedSize, this.totalFiles, this.packedSize, /* bundledDeps */ value);
  }

  withUnpackedSize(value: usize): Stats {
    "use inline";
    return new Stats(/* unpackedSize */ value, this.totalFiles, this.packedSize, this.bundledDeps);
  }

  static default(): Stats {
    return new Stats(/* unpackedSize */ 0, /* totalFiles */ 0, /* packedSize */ 0, /* bundledDeps */ 0);
  }
}

function fmtSize(bytes: usize): SizeFormatter {
  return size(bytes, false);
}

export class BundledDep implements Value {
  constructor(readonly name: Bytes) {}
}

export function packCommandExecWithManager(ctx: ContextData, manager: PackageManager, originalCwd: Bytes): void {
  if (manager.options.logLevel !== LogLevel.Silent && (manager.options.logLevel as LogLevel) !== LogLevel.Quiet) {
    const p = package_json_version_with_sha;
    printTintedTo(Destination.Stdout, c => `${c.r}${c.b}bun pack ${c.r}${c.d}v${p}${c.r}\n`);
    flush();
  }
  const options = manager.options;
  if (options.packFilename.length !== 0 && options.packDestination.length !== 0) {
    errGeneric('cannot use both filename and destination at the same time with tarball: filename "{}" and destination "{}"', [
      asUtf8(withoutTrailingSep(options.packFilename)),
      asUtf8(withoutTrailingSep(options.packDestination)),
    ]);
    crash();
  }
  // The path is relative to `original_cwd`, and `PackageManager.init` has changed the
  // directory since.
  const all: Lasting<[string, Aim<Bytes>][]> = [
    ["filename", new ToPackFilenameOfOptions(options)],
    ["destination name", new ToPackDestinationOfOptions(options)],
  ];
  for (const [what, option] of all) {
    if (aimed<Bytes>(option).length === 0) continue;
    const spelling = convertedSpelling(aimed(option), fromPortable);
    const abs = pinned(GenericPath.resolve([originalCwd, cowDeref_U8s(spelling)]));
    // `--filename out/` names a directory, so writing the tarball to it has to fail.
    abs.copyTrailingSepFrom(aimed(option));
    const abs2 = caught((): Pinned<GenericPath<Pinned<HeapBackend>>> => abs.checkLen(), ThrownNameTooLong);
    if (!!(abs2 instanceof ThrownNameTooLong)) {
      errGeneric('archive {} too long: "{}"', [what, asUtf8(withoutTrailingSep(aimed<Bytes>(option)))]);
      crash();
    }
    aim<Bytes>(option, cliDupe(abs2.asSlice()));
  }
  const absPkgJson = zStrToZbox(zBoxAsZstr(manager.originalPackageJsonPath));
  const packCtx = pinned(new Context(manager, ctx, new Vec<BundledDep>(), Stats.default()));
  // just pack the current workspace
  const result = caught(() => pack(packCtx, zBoxAsZstr(absPkgJson), false), ThrownPackError);
  if (result instanceof ThrownPackError) {
    const err = result.error;
    // `pack` returns these only for a publish.
    switch (err) {
      case PackError.OutOfMemory:
        unreachable();
      case PackError.MissingPackageName:
      case PackError.MissingPackageVersion:
        errGeneric("package.json must have `name` and `version` fields", [""]);
        crash();
      case PackError.InvalidPackageName:
      case PackError.InvalidPackageVersion:
        errGeneric("package.json `name` and `version` fields must be non-empty strings", [""]);
        crash();
      default:
        unreachable();
    }
  }
}

export const enum PackError {
  OutOfMemory,
  MissingPackageName,
  InvalidPackageName,
  MissingPackageVersion,
  InvalidPackageVersion,
  RestrictedUnscopedPackage,
  PrivatePackage,
}

const ROOT_DEFAULT_IGNORE_PATTERNS: Lasting<Bytes[]> = ROOT_DEFAULT_IGNORE_PATTERNS_TABLE;

const DEFAULT_IGNORE_PATTERNS: Lasting<[Bytes, boolean][]> = [
  [letters(".*.swp"), true],
  [letters("._*"), true],
  [letters(".DS_Store"), true],
  [letters(".git"), false],
  [letters(".gitignore"), true],
  [letters(".hg"), true],
  [letters(".npmignore"), true],
  [letters(".npmrc"), false],
  [letters(".lock-wscript"), true],
  [letters(".svn"), true],
  [letters(".wafpickle-*"), true],
  [letters("CVS"), true],
  [letters("npm-debug.log"), true],
  [letters(".env.production"), true],
  [letters("bunfig.toml"), true],
  [letters(".bun-pack.*.tmp"), false],
];

/**
 * The start of the temporary tarball's filename. The rest comes from `FileSystem.tmpname`, which
 * starts with a `.` and, as called here, ends in `.tmp`.
 */
const UNFINISHED_TARBALL_PREFIX: Bytes = bytesOf(".bun-pack");

class PackListEntry implements Value {
  constructor(
    readonly subpath: Bytes,
    readonly size: usize,
  ) {}
}

export class PackQueueItem implements Value {
  constructor(readonly path: Bytes) {}

  le(other: PackQueueItem): boolean {
    "use inline";
    const order = this.partialCmp(other);
    return order !== null && order <= 0;
  }

  lt(other: PackQueueItem): boolean {
    "use inline";
    const order = this.partialCmp(other);
    return order !== null && order < 0;
  }

  cmp(other: PackQueueItem): int {
    "use inline";
    // Reversed, because `BinaryHeap` is a max-heap and the smallest path should pop first.
    return order(zBoxAsBytes(other.path), zBoxAsBytes(this.path));
  }

  partialCmp(other: PackQueueItem): int | null {
    return this.cmp(other);
  }
}

class PackQueue implements Value {
  constructor(
    readonly heap: Inline<Pinned<BinaryHeap<PackQueueItem, typeof OfPackQueueItem>>>,
    readonly seen: Inline<Pinned<StringHashMap<true, Vec<true>, typeof OfBytes3>>>,
  ) {}

  static default(): PackQueue {
    "use inline";
    return new PackQueue(BinaryHeap.default(), StringHashMap.default2(OfBytes3));
  }

  /** Drops a path that's already queued, so that no file is packed twice. */
  add(this: Pinned<PackQueue>, packQueueItem: PackQueueItem): void {
    "use inline";
    if (this.seen.getOrPutTrue(zBoxAsBytes(packQueueItem.path)).foundExisting) return;
    this.heap.push(packQueueItem);
  }

  count(this: Pinned<PackQueue>): usize {
    return this.heap.all.length;
  }

  removeOrNull(this: Pinned<PackQueue>): PackQueueItem | null {
    return this.heap.pop();
  }

  intoPaths(this: Pinned<PackQueue>): Vec<Bytes> {
    "use inline";
    const out = pinned(roomy<Bytes>(this.heap.all.length));
    for (let item = this.heap.pop(); item !== null; item = this.heap.pop()) out.push(item.path);
    return out.moved();
  }
}

/** (dir, dir_subpath, dir_depth) */
class DirInfo implements Value {
  constructor(
    readonly first: Pinned<Dir>,
    readonly second: Bytes,
    readonly third: usize,
  ) {}

  dropSelf(): void {
    this.first.drop();
  }
}

/**
 * (dir, dir_depth). The root (depth 1) belongs to the caller and stays open. The walk closes the
 * others.
 */
class WalkedDir implements Value {
  constructor(
    readonly first: Inline<Pinned<Dir>>,
    readonly second: usize,
  ) {}

  dropSelf(this: Pinned<WalkedDir>): void {
    this.dropDrop();
    this.first.drop();
  }

  dropDrop(this: Pinned<WalkedDir>): void {
    "use inline";
    if (this.second === 1) this.first.fd = fdCwd();
  }
}

function iterateIncludedProjectTree(
  packQueue: Pinned<PackQueue>,
  bins: Lasting<BinInfo[]>,
  includes: Lasting<Pattern[]>,
  excludes: Lasting<Pattern[]>,
  rootDir: Pinned<Dir>,
  rootPath: Bytes,
  logLevel: LogLevel,
): void {
  const dirs = pinned(vecOf([new DirInfo(Dir.fromFd(rootDir.fd), NOTHING, 1)]));
  try {
    const includedDirs = pinned(new Vec<DirInfo>());
    let includedDirsLives = true;
    try {
      // first find included dirs and files
      while (dirs.length > 0) {
        const dirInfo = dirs.pop();
        const dir = dirInfo.first;
        const dirSubpath = dirInfo.second;
        const dirDepth = dirInfo.third;
        const dir2 = pinned(new WalkedDir(dir.moved(), dirDepth));
        try {
          const dir = dir2.first;
          const dirIter = iterate(dir.fd);
          for (;;) {
            const entry = nextDirEntry(dirIter, dirSubpath);
            if (entry === null) break;
            if (entry.kind !== FileKind.File && (entry.kind as FileKind) !== FileKind.Directory) continue;
            const entryName = entry.name;
            const subpath = entrySubpath(dirSubpath, entryName);
            let included: boolean = false;
            let isUnconditionallyIncluded: boolean = false;
            if (dirDepth === 1) {
              if (isText(entryName, "package.json") || isText(entryName, "node_modules")) continue;
              if (entry.kind === FileKind.File && isUnconditionallyIncludedFile(entryName)) {
                included = true;
                isUnconditionallyIncluded = true;
              }
            }
            const unconditionallyExcluded = isUnconditionallyExcluded(entryName, dirDepth);
            if (unconditionallyExcluded !== null) {
              const [pattern, kind] = unconditionallyExcluded;
              printIgnored(logLevel, kind, pattern, zBoxAsZstr(subpath), entry.kind);
              continue;
            }
            if (!included) {
              for (const include of includes) {
                if ((include.flags & PATTERN_FLAGS_DIRS_ONLY) === PATTERN_FLAGS_DIRS_ONLY && entry.kind !== FileKind.Directory) continue;
                // `index.js` matches only at the root, `**/index.js` at any depth
                if (include.glob.matchCowArcConfiguredBytesBuf(zBoxAsBytes(subpath)).matches) included = true;
              }
            }
            // There may be a "narrowing" exclusion that excludes a subset
            // of files within an included directory/pattern.
            if (included && !isUnconditionallyIncluded && excludes.length !== 0) {
              for (const exclude of excludes) {
                if ((exclude.flags & PATTERN_FLAGS_DIRS_ONLY) === PATTERN_FLAGS_DIRS_ONLY && entry.kind !== FileKind.Directory) continue;
                const result = exclude.glob.matchCowArcConfiguredBytesBuf(zBoxAsBytes(subpath));
                if (result.negated && !result.matches) included = false;
              }
            }
            if (entry.kind === FileKind.File) {
              if (included && !isListedBin(bins, BinType.File, zBoxAsZstr(subpath))) packQueue.add(new PackQueueItem(subpath));
              continue;
            }
            if (isListedBin(bins, BinType.Dir, zBoxAsZstr(subpath))) continue;
            // TODO: do not traverse directories whose files a pattern all excludes (`!test/**`)
            const subdir = pinned(openSubdir(dir, entryName, zBoxAsZstr(subpath)));
            const subdir2: DirInfo = new DirInfo(subdir, kept(zBoxAsBytes(subpath)), dirDepth + 1);
            let subdir2Lives = true;
            try {
              if (included) {
                subdir2Lives = false;
                includedDirs.push(subdir2);
              } else {
                subdir2Lives = false;
                dirs.push(subdir2);
              }
            } finally {
              if (subdir2Lives) subdir2.dropSelf();
            }
          }
        } finally {
          dir2.dropSelf();
        }
      }
      // for each included dir, traverse its entries, exclude any with `negate_no_match`.
      includedDirsLives = false;
      for (const includedDirInfo of includedDirs.all()) {
        iterateProjectTree(packQueue, bins, excludes, includedDirInfo, [rootPath, 0], logLevel);
      }
      return;
    } finally {
      if (includedDirsLives) {
        for (const includedDir of includedDirs.all()) includedDir.dropSelf();
      }
    }
  } finally {
    for (const dir of dirs.all()) dir.dropSelf();
  }
}

function printIgnored(logLevel: LogLevel, kind: IgnorePatternsKind, pattern: Bytes, entrySubpath: Bytes, entryKind: FileKind): void {
  if (!logLevelIsVerbose(logLevel)) return;
  const p = FromFrom(kind);
  const p2 = pattern;
  const p3 = entrySubpath;
  const p4 = entryKind === FileKind.Directory ? "/" : "";
  printTintedTo(
    Destination.Stdout,
    c =>
      `${c.r}${c.blue}ignore${c.r} ${c.d}[${p}:${formatted(f => escapeControlCharsFmt_BStr(p2, f))}]${c.r} ${formatted(f => escapeControlCharsFmt_BStr(p3, f))}${p4}\n`,
  );
  flush();
}

/**
 * Returns true if `errno` means that nothing exists at the path. `ELOOP` comes from a cycle of
 * symlinks.
 */
function isAbsent(errno: SystemErrno): boolean {
  "use inline";
  if (errno === SystemErrno.ENOENT || errno === SystemErrno.ENOTDIR || errno === SystemErrno.ENAMETOOLONG || errno === SystemErrno.ELOOP)
    return true;
  return false;
}

const ITERABLE: OpenDirOptions = new OpenDirOptions(false);

function failOpenDir(err: RuntimeErrorError, subpath: Bytes): never {
  "use cold";
  outputErr(errorErrNameName(err), 'failed to open directory "{}" for packing', [asUtf8(subpath)]);
  crash();
}

/**
 * Opens a directory that the walk listed, so every failure is fatal. If it was replaced by a
 * symlink in the meantime, the symlink isn't followed.
 */
function openSubdir(dir: Pinned<Dir>, entryName: Bytes, entrySubpath: Bytes): Dir {
  // On Windows this would open the link itself instead of failing.
  const opts = new OpenDirOptions(true);
  let result: Pinned<Dir>;
  try {
    result = dir.openDir(entryName, opts);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    failOpenDir(errorFromSysErrorError(e.error), entrySubpath);
  }
  return result.moved();
}

/** Returns `null` if the directory doesn't exist. If it exists but can't be opened, that's fatal. */
function openDirIfPresent(rootDir: Pinned<Dir>, subpath: Bytes): Pinned<Dir> | null {
  const dir = caught(() => rootDir.openDir(subpath, ITERABLE), ThrownSysErrorError);
  if (!(dir instanceof ThrownSysErrorError)) return dir;
  if (dir instanceof ThrownSysErrorError) {
    const err = dir.error;
    if (isAbsent(err.getErrno())) return null;
  }
  if (!(dir instanceof ThrownSysErrorError)) unreachable();
  const err = dir.error;
  failOpenDir(errorFromSysErrorError(err), subpath);
}

/**
 * Calls `lstat` on file systems that don't report an entry's kind (FUSE, NFS, XFS with `ftype=0`),
 * so a symlink is still reported as a symlink.
 */
export function nextDirEntry(iter: Pinned<WrappedIterator>, dirSubpath: Bytes): Pinned<IteratorResult> | null {
  const dir = iter.dir;
  // The Windows iterator always knows the kind.
  const result = caught(() => iter.next(), ThrownSysErrorError);
  if (result instanceof ThrownSysErrorError) {
    if (result instanceof ThrownSysErrorError) {
      const err = result.error;
      if (err.getErrno() === SystemErrno.ENOENT) return null;
    }
    if (!(result instanceof ThrownSysErrorError)) unreachable();
    const err = result.error;
    failReadDir(err, dirSubpath);
  }
  const entry = result;
  if (entry === null) return null;
  if (entry.kind === FileKind.Unknown) {
    const result = caught((): Pinned<Stat> => lstatat(dir, entry.name), ThrownSysErrorError);
    if (!(result instanceof ThrownSysErrorError)) {
      const stat = pinned(result.copy());
      entry.kind = kindFromMode(stat.stMode);
    } else {
      if (!(result instanceof ThrownSysErrorError) || result.error.getErrno() !== SystemErrno.ENOENT) {
        if (!(result instanceof ThrownSysErrorError)) unreachable();
        const err = result.error;
        // Removed since it was listed. No walk packs an `Unknown`.
        failReadDir(err, dirSubpath);
      }
    }
  }
  return entry;
}

/** can only match directories (had an ending slash, also trimmed) */
const PATTERN_FLAGS_DIRS_ONLY: PatternFlags = 1 << 1;

/** true if the pattern starts with `!` */
const PATTERN_FLAGS_NEGATED: PatternFlags = 1 << 2;

/** beginning or middle slash (leading slash was trimmed) */
const PATTERN_FLAGS_REL_PATH: PatternFlags = 1 << 0;

function failReadDir(err: Pinned<SysErrorError>, dirSubpath: Bytes): never {
  "use cold";
  const dirSubpath2 = dirSubpath.length === 0 ? letters(".") : dirSubpath;
  errSys(err, 'failed to read directory "{}" for packing', [asUtf8(dirSubpath2)]);
  crash();
}

function entrySubpath(dirSubpath: Bytes, entryName: Bytes): Bytes {
  const sep = dirSubpath.length === 0 ? NOTHING : letters("/");
  return zBoxFromVecWithNul(concat(dirSubpath, sep, entryName, letters("\u0000")));
}

/** A package that is packed into one of the tarball's `node_modules` folders. */
class BundledPackage implements Value {
  constructor(
    /**
     * Its path in the tarball: `node_modules/a`, or `node_modules/a/node_modules/b` when `a` needs
     * its own copy of `b`.
     */
    readonly subpath: Bytes,
    /** The offset in `subpath` where the package's name starts. */
    readonly nameStart: usize,
    /** The folder on disk that its files are read from, with symlinks resolved. */
    readonly realPath: Bytes,
    /**
     * The index of the bundled package whose `node_modules` contains it. `null` means the
     * `node_modules` of the package being packed.
     */
    readonly parent: usize | null,
  ) {}
}

/** A file to archive at `path` in the tarball, with the contents of the file `source` on disk. */
class BundledFile implements Value {
  constructor(
    readonly path: Bytes,
    readonly source: Bytes,
    /**
     * If set, archived instead of the contents of `source`. It is a workspace's package.json,
     * edited the same way as for the workspace's own tarball.
     */
    readonly edited: Bytes | null,
  ) {}
}

class Bundle implements Value {
  constructor(
    readonly packages: Inline<Pinned<Vec<BundledPackage>>>,
    /** Maps a `BundledPackage.subpath` to the package's index in `packages`. */
    readonly placed: Inline<Pinned<StringHashMap<usize, Vec<usize>, typeof OfBytes3>>>,
    /**
     * Indexes of transitive dependencies that have a place in the tarball, but whose files and
     * dependencies have not been collected yet.
     */
    readonly pending: Inline<Pinned<Vec<usize>>>,
    readonly files: Inline<Pinned<Vec<BundledFile>>>,
    /**
     * The workspace root, or the folder of the package being packed if it is not in a workspace,
     * with symlinks resolved.
     */
    public projectPath: Bytes,
  ) {}

  static default(): Bundle {
    "use inline";
    return new Bundle(
      /* packages */ new Vec<BundledPackage>(),
      /* placed */ StringHashMap.default2(OfBytes3),
      /* pending */ new Vec<usize>(),
      /* files */ new Vec<BundledFile>(),
      /* projectPath */ NOTHING,
    );
  }

  subpathIn(this: Pinned<Bundle>, parent: usize | null, name: Bytes): Buf {
    "use inline";
    if (parent !== null) return concat(this.packages.room[parent].subpath, letters("/node_modules/"), name);
    return concat(letters("node_modules/"), name);
  }

  place(this: Pinned<Bundle>, parent: usize | null, name: Bytes, realPath: Bytes): usize {
    const subpath = pinned(this.subpathIn(parent, name));
    const index = this.packages.length;
    this.placed.putUsize(subpath.bytes(), index);
    this.packages.push(new BundledPackage(subpath.bytes(), subpath.length - name.length, realPath, parent));
    return index;
  }

  /**
   * The package that `require(name)` in the bundled package `from` resolves to once the tarball
   * is unpacked.
   */
  visibleFrom(this: Pinned<Bundle>, from: usize, name: Bytes): BundledPackage | null {
    let level: usize | null = from;
    for (;;) {
      const buffer = pinned(this.subpathIn(level, name));
      const index = this.placed.inner.get(buffer.bytes());
      if (index !== null) return this.packages.room[index];
      if (level === null) return null;
      level = this.packages.room[level].parent;
    }
  }
}

/**
 * The folder that `require(name)` resolves to from `from`, with symlinks resolved, and whether it
 * is in `from`'s own `node_modules`. The search does not go above `project`.
 */
function resolveInstalled(project: Bytes, from: Bytes, name: Bytes): [Bytes, boolean] | null {
  using realPathBuf = pinned(pathBufferPoolGet());
  const ancestors = (): Pinned<Successors<Bytes>> => new Successors<Bytes>(from, given => dirname(given));
  const iterator = ancestors();
  let found: Bytes | null = null;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (isSame(next, project)) {
      found = next;
      break;
    }
  }
  let bytes: Bytes | null;
  if (found !== null) {
    bytes = found;
  } else {
    const index = indexOf(from, NODE_MODULES_NEEDLE);
    bytes = index !== null ? from.subarray(0, index) : null;
  }
  const last = bytes ?? from;
  const iterator2 = ancestors();
  for (let dir = iterator2.iteratorNext(); dir !== null; dir = iterator2.iteratorNext()) {
    if (dir.length < last.length) break;
    if (isText(basename(dir), "node_modules")) continue;
    const self = pinned(GenericPath.join([dir, letters("node_modules"), name]));
    const candidate = self.asSlice();
    const rootDir = Dir.cwd();
    let dir2: Pinned<Dir> | null;
    try {
      dir2 = openDirIfPresent(rootDir, candidate);
    } finally {
      rootDir.drop();
    }
    if (dir2 === null) continue;
    using pinned2 = dir2;
    let realPath: Bytes;
    try {
      realPath = pinned2.getFdPath(realPathBuf.buf);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      failOpenDir(errorFromSysErrorError(e.error), candidate);
    }
    return [kept(realPath), dir.length === from.length];
  }
  return null;
}

/**
 * Returns the files of the bundled dependencies and of everything they depend on, sorted by their
 * path in the tarball.
 */
function iterateBundledDeps(
  bundledDeps: Pinned<Vec<BundledDep>>,
  packageJson: Expr,
  stats: Ref<Stats>,
  manager: PackageManager,
  workspaceManifests: Ref<WorkspaceManifests | null>,
  rootDir: Pinned<Dir>,
  logLevel: LogLevel,
): Vec<BundledFile> {
  const bundle = pinned(Bundle.default());
  if (bundledDeps.length === 0) return bundle.files.moved();
  using rootPathBuf = pinned(pathBufferPoolGet());
  let result: Bytes;
  try {
    result = rootDir.getFdPath(rootPathBuf.buf);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    failOpenDir(errorFromSysErrorError(e.error), letters("."));
  }
  const rootPath = result;
  const projectPath = FileSystem.instance().getTopLevelDir();
  const projectPathBuf = pinned(pathBufferPoolGet());
  let projectPathBufLives = true;
  try {
    let kept2: Pinned<Dir> | null = null;
    try {
      let bytes: Bytes;
      try {
        const made = Dir.cwd();
        kept2 = made;
        const openDir = made.openDir(projectPath, ITERABLE);
        const f = (projectDir: Pinned<Dir>): Bytes => {
          try {
            return kept(projectDir.getFdPath(projectPathBuf.buf));
          } finally {
            projectDir.drop();
          }
        };
        bytes = f(openDir);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        failOpenDir(errorFromSysErrorError(e.error), projectPath);
      }
      bundle.projectPath = bytes;
    } finally {
      if (kept2 !== null) kept2.drop();
    }
  } finally {
    if (projectPathBufLives) projectPathBuf.drop();
  }
  const isIn = (group: Bytes, name: Bytes): boolean => {
    const expr = packageJson.get(group);
    return expr !== null && expr.get(name) !== null;
  };
  // Place every listed dependency at the top level first, so that a dependency of one of them
  // cannot take the place of another.
  for (const dep of bundledDeps.taken().all()) {
    const bytes = aliasIsSafeInstallTarget(dep.name) ? resolveInstalled(bundle.projectPath, rootPath, dep.name) : undefined;
    const found = bytes !== undefined ? bytes : null;
    if (found === null) {
      // Like npm, skip a missing package that an install may omit: an optional dependency for
      // another platform, a peer, a devDependency, or a name in no dependency group.
      if (!isIn(letters("dependencies"), dep.name) || isIn(letters("optionalDependencies"), dep.name)) continue;
      // The tarball's package.json tells installers that this package is inside the tarball.
      errGeneric('bundled dependency "{}" is not installed', [asUtf8(dep.name)]);
      crash();
    }
    const realPath = found[0];
    const subpath = pinned(bundle.subpathIn(null, dep.name));
    if (!bundle.placed.inner.containsKeyBytes(subpath.bytes())) bundle.place(null, dep.name, realPath);
    bundledDeps.push(dep);
  }
  const add = (bundle: Pinned<Bundle>, index: usize): void => {
    stats.value = stats.value.withBundledDeps(stats.value.bundledDeps + 1);
    addBundledDep(bundle, index, manager, workspaceManifests, rootPath, logLevel);
  };
  const end = bundle.packages.length;
  for (let index = 0; index < end; index++) add(bundle, index);
  while (bundle.pending.length > 0) {
    const index = bundle.pending.pop();
    const package_ = bundle.packages.room[index];
    bundledDeps.push(new BundledDep(kept(package_.subpath.subarray(package_.nameStart))));
    add(bundle, index);
  }
  sortSliceBy(bundle.files.all(), (a, b) => order(zBoxAsBytes(a.path), zBoxAsBytes(b.path)));
  return bundle.files.moved();
}

/**
 * Adds the files of the bundled package `index` to `bundle.files`, and gives its dependencies a
 * place in the tarball.
 */
function addBundledDep(
  bundle: Pinned<Bundle>,
  index: usize,
  manager: PackageManager,
  manifests: Ref<WorkspaceManifests | null>,
  rootPath: Bytes,
  logLevel: LogLevel,
): void {
  const subpath = kept(bundle.packages.room[index].subpath);
  const realPath = kept(bundle.packages.room[index].realPath);
  let kept2: Pinned<Dir> | null = null;
  let dir2: Pinned<Dir>;
  try {
    try {
      const made = Dir.cwd();
      kept2 = made;
      dir2 = made.openDir(realPath, ITERABLE);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      failOpenDir(errorFromSysErrorError(e.error), realPath);
    }
  } finally {
    if (kept2 !== null) kept2.drop();
  }
  const dir = dir2;
  let xLives = true;
  try {
    const log = logMut(manager);
    let buf: Pinned<Buf> | ThrownSysErrorError;
    try {
      buf = SysFileFile.readFromFd(dir2.fd, letters("package.json"));
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      buf = e;
    }
    let source: Pinned<Source> | null;
    if (!(buf instanceof ThrownSysErrorError)) {
      source = Source.initPathStringOwned(letters("package.json"), buf);
    } else {
      done2: {
        if (buf instanceof ThrownSysErrorError) {
          const err = buf.error;
          if (isAbsent(err.getErrno()) || err.getErrno() === SystemErrno.EISDIR) {
            source = null;
            break done2;
          }
        }
        if (!(buf instanceof ThrownSysErrorError)) unreachable();
        const err = buf.error;
        errSys(err, 'failed to read package.json: "{}/package.json"', [asUtf8(subpath)]);
        crash();
      }
    }
    const source2 = source;
    const parse = (): Expr | null => {
      let expr: Expr | null;
      if (source2 !== null) {
        const packageJsonUtf8 = parsePackageJsonUtf8(source2, log);
        if (packageJsonUtf8 instanceof ThrownParsersErrorError) expr = null;
        else expr = packageJsonUtf8;
      } else {
        expr = null;
      }
      if (expr !== null) dropShadowedProperties(expr);
      return expr;
    };
    let json = parse();
    // A folder whose real path below the project has no `node_modules` component is a workspace
    // or a linked folder, not an installed copy. The walk for installed copies reads no ignore
    // file, so such a folder does not take it, whether or not its package.json loads.
    const belowProject = stripPrefixBytes(realPath, bundle.projectPath) ?? realPath;
    const isOwnPackage = !contains(belowProject, NODE_MODULES_NEEDLE);
    if (isOwnPackage && manifests.value === null) {
      if (json !== null && needsWorkspaceManifests(json)) {
        // Loading the workspace manifests resets the `Store` that holds `json`, so parse it again.
        manifests.value = WorkspaceManifests.load(manager);
        json = parse();
      }
    }
    if (json !== null) findDependenciesToBundle(bundle, index, json, rootPath);
    if (isOwnPackage) {
      xLives = false;
      addOwnPackage(bundle, subpath, realPath, dir2, source2 !== null && json !== null ? [source2, json] : null, manifests.value, logLevel);
      return;
    }
    xLives = false;
    const dirs = pinned(vecOf<DirInfo>([new DirInfo(dir2, kept(subpath), PACKAGE_DEPTH)]));
    try {
      // `isExcluded` only treats depth 1, the project root, specially. Any other depth works.
      while (dirs.length > 0) {
        const dirInfo = dirs.pop();
        const dir = dirInfo.first;
        const dirSubpath = dirInfo.second;
        const dirDepth = dirInfo.third;
        try {
          const iter = iterate(dir.fd);
          for (;;) {
            const entry = nextDirEntry(iter, dirSubpath);
            if (entry === null) break;
            if (entry.kind !== FileKind.File && (entry.kind as FileKind) !== FileKind.Directory) continue;
            const entryName = entry.name;
            const entrySubpath_ = entrySubpath(dirSubpath, entryName);
            if (dirDepth === PACKAGE_DEPTH && isText(entryName, "node_modules")) continue;
            const excluded = isExcluded(entry, zBoxAsZstr(entrySubpath_), dirDepth, [], null);
            if (excluded.kind === ExclusionKind.Excluded) {
              const pattern = excluded.first;
              const kind = excluded.second;
              printIgnored(logLevel, kind, pattern, zBoxAsZstr(entrySubpath_), entry.kind);
              continue;
            }
            if (entry.kind === FileKind.File) {
              const inPackage = zBoxAsBytes(entrySubpath_).subarray(subpath.length + 1);
              bundle.files.push(new BundledFile(entrySubpath_, entrySubpath(realPath, inPackage), null));
            } else {
              const subdir = pinned(openSubdir(dir, entryName, zBoxAsZstr(entrySubpath_)));
              dirs.push(new DirInfo(subdir, kept(zBoxAsBytes(entrySubpath_)), dirDepth + 1));
            }
          }
        } finally {
          dir.drop();
        }
      }
      return;
    } finally {
      for (const dir of dirs.all()) dir.dropSelf();
    }
  } finally {
    if (xLives) dir.drop();
  }
}

const PACKAGE_DEPTH: usize = 2;

/**
 * Adds the files of a bundled workspace or linked folder. Like in npm, a folder that has a
 * package.json entry is packed as a package, and a folder that has none as a directory.
 */
function addOwnPackage(
  bundle: Pinned<Bundle>,
  subpath: Bytes,
  realPath: Bytes,
  dir: Pinned<Dir>,
  manifest: [Pinned<Source>, Expr] | null,
  workspaceManifests: WorkspaceManifests | null,
  logLevel: LogLevel,
): void {
  let dirLives = true;
  try {
    const addFile = (file: Bytes, edited: Bytes | null): void => {
      bundle.files.push(new BundledFile(entrySubpath(subpath, file), entrySubpath(realPath, file), edited));
    };
    let json: Expr;
    if (manifest !== null) {
      const [source, manifestJson] = manifest;
      let edited: Bytes | null;
      if (needsWorkspaceManifests(manifestJson)) {
        const indentation = guessIndentation(cowDeref_U8s(source.contents));
        edited = editRootPackageJson(workspaceManifests, realPath, manifestJson, source, indentation);
      } else {
        edited = null;
      }
      addFile(letters("package.json"), edited);
      json = manifestJson;
    } else {
      const kind = binKindWithoutFollowingSymlinks(realPath, letters("package.json"));
      if (kind === FileKind.Unknown) {
        const files = pinned(PackQueue.default());
        // `isExcluded` removes `depth - 1` components from a path to anchor the patterns
        // of an ignore file.
        const depth = immutableCountChar(subpath, ch("/")) + 2;
        const bins: Lasting<BinInfo[]> = [];
        const filesExcludes: Lasting<Pattern[]> = [];
        dirLives = false;
        iterateProjectTree(files, bins, filesExcludes, new DirInfo(dir, kept(subpath), depth), [realPath, subpath.length], logLevel);
        for (const file of files.intoPaths().all()) addFile(zBoxAsBytes(file).subarray(subpath.length + 1), null);
        return;
      }
      // A package.json that does not parse is packed as it is.
      if ((kind as FileKind) === FileKind.File) addFile(letters("package.json"), null);
      json = Expr.init(EObject.default2(), locDefault(), ownIntoDataStore);
    }
    const published = publishedFiles(dir, realPath, json, logLevel)[0];
    for (const file of published.intoPaths().all()) addFile(zBoxAsBytes(file), null);
    return;
  } finally {
    if (dirLives) dir.drop();
  }
}

/**
 * Gives each dependency of the bundled package `index` a place in the tarball, chosen so that the
 * unpacked package resolves the same copy of the dependency as it does on disk.
 */
function findDependenciesToBundle(bundle: Pinned<Bundle>, index: usize, json: Expr, rootPath: Bytes): void {
  const all: Lasting<Bytes[]> = [letters("dependencies"), letters("optionalDependencies")];
  for (const dependencyGroup of all) {
    const expr = json.get(dependencyGroup);
    const data = expr !== null ? expr.data : null;
    if (!(data !== null && data.kind === DataKind.EObject)) continue;
    const dependencies = data.value;
    for (const dep of vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(dependencies)!.properties)) {
      const { key, value: x } = dep;
      if (!(key !== null && x !== null)) continue;
      const depName = key.asUtf8StringLiteral();
      if (depName === null) continue;
      // The key becomes a path below `node_modules`.
      if (!aliasIsSafeInstallTarget(depName)) continue;
      const from = bundle.packages.room[index].realPath;
      const installed = resolveInstalled(bundle.projectPath, from, depName);
      if (installed === null) continue;
      const [realPath, isNested] = installed;
      // A bundled workspace can depend on the package being packed. That one is not bundled.
      if (isSame(realPath, rootPath)) continue;
      const otherAtTheTop = (): boolean => {
        const installed = resolveInstalled(bundle.projectPath, rootPath, depName);
        return installed !== null && !isSame(installed[0], realPath);
      };
      // Nest it if it is nested on disk, or if hoisting it would change which copy the
      // package being packed resolves this name to.
      const visible = bundle.visibleFrom(index, depName);
      if (visible !== null && isSame(visible.realPath, realPath)) continue;
      const parent = visible !== null ? index : visible === null && (isNested || otherAtTheTop()) ? index : null;
      // In a dependency cycle through two versions of two packages, each copy needs the next
      // one nested inside it, which would never end.
      const iterator: Pinned<Successors<usize>> = new Successors<usize>(parent, given => bundle.packages.room[given].parent);
      let count = 0;
      for (let next: usize | null = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        if (!isSame(bundle.packages.room[next].realPath, realPath)) continue;
        count++;
      }
      if (count > 1) {
        errGeneric('bundled dependencies form a cycle: "{}"', [
          formatted(f => escapeControlCharsFmt_BStr(fmtEscapeControlChars(bundle.subpathIn(parent, depName).bytes()), f)),
        ]);
        crash();
      }
      const placed = bundle.place(parent, depName, realPath);
      bundle.pending.push(placed);
    }
  }
}

/**
 * `filesExcludes` is set when `rootDir` is a directory that is packed whole: one that `"files"`
 * includes, with the negated entries of `"files"`, or a bundled folder that has no package.json.
 */
function iterateProjectTree(
  packQueue: Pinned<PackQueue>,
  bins: Lasting<BinInfo[]>,
  filesExcludes: Lasting<Pattern[]> | null,
  rootDir: DirInfo,
  given: [Bytes, usize],
  logLevel: LogLevel,
): void {
  const [packagePath, packageSubpathLen] = given;
  let rootDirLives = true;
  try {
    const rootDepth = rootDir.third;
    const ignores = pinned(new Vec<IgnorePatterns>());
    if (filesExcludes !== null && filesExcludes.length !== 0) {
      // matching is done from the root directory
      ignores.push(
        new IgnorePatterns(
          mappedList<Pattern, Pattern>(filesExcludes, item => item.asPositive()).all(),
          IgnorePatternsKind.PackageJson,
          /* depth */ 1,
          /* hasRelPath */ false,
        ),
      );
    }
    rootDirLives = false;
    const dirs = pinned(vecOf<[DirInfo, [Bytes, IgnorePatternsKind] | null]>([[rootDir, null]]));
    try {
      // Depth-first, so that ignore patterns are pushed and popped instead of cloned.
      while (dirs.length > 0) {
        const dirInfo = dirs.pop();
        const dir = dirInfo[0].first;
        const dirSubpath = dirInfo[0].second;
        const dirDepth = dirInfo[0].third;
        const inherited = dirInfo[1];
        const dir2 = pinned(new WalkedDir(dir.moved(), dirDepth));
        try {
          const dir = dir2.first;
          while (ignores.length > 0 && ignores.room[ignores.length - 1].depth >= dirDepth) if (ignores.length > 0) ignores.pop();
          const patterns = IgnorePatterns.readFromDisk(dir, [packagePath, dirSubpath.subarray(packageSubpathLen)], dirDepth);
          if (patterns !== null) ignores.push(patterns);
          const dirIter = iterate(dir.fd);
          for (;;) {
            const entry = nextDirEntry(dirIter, dirSubpath);
            if (entry === null) break;
            if (entry.kind !== FileKind.File && (entry.kind as FileKind) !== FileKind.Directory) continue;
            const entryName = entry.name;
            const entrySubpath_ = entrySubpath(dirSubpath, entryName);
            if (dirDepth === 1) {
              // The root package.json and the bundled dependencies are handled separately.
              if ((isText(entryName, "package.json") && entry.kind === FileKind.File) || isText(entryName, "node_modules")) continue;
            } else if (
              filesExcludes !== null &&
              dirDepth === rootDepth &&
              entry.kind === FileKind.Directory &&
              isText(entryName, "node_modules")
            ) {
              continue;
            }
            const excluded = isExcluded(entry, zBoxAsZstr(entrySubpath_), dirDepth, ignores.all(), inherited);
            let entriesInherit: [Bytes, IgnorePatternsKind] | null;
            switch (excluded.kind) {
              case ExclusionKind.Included:
                entriesInherit = null;
                break;
              case ExclusionKind.WalkOnly: {
                const pattern = excluded.first;
                const kind = excluded.second;
                entriesInherit = [kept(pattern), kind];
                break;
              }
              case ExclusionKind.Excluded: {
                const pattern = excluded.first;
                const kind = excluded.second;
                printIgnored(logLevel, kind, pattern, zBoxAsZstr(entrySubpath_), entry.kind);
                continue;
              }
            }
            if (entry.kind === FileKind.File) {
              if (!isListedBin(bins, BinType.File, zBoxAsZstr(entrySubpath_))) packQueue.add(new PackQueueItem(entrySubpath_));
            } else if (!isListedBin(bins, BinType.Dir, zBoxAsZstr(entrySubpath_))) {
              const subdir = pinned(openSubdir(dir, entryName, zBoxAsZstr(entrySubpath_)));
              dirs.push([new DirInfo(subdir, kept(zBoxAsBytes(entrySubpath_)), dirDepth + 1), entriesInherit]);
            }
          }
        } finally {
          dir2.dropSelf();
        }
      }
      return;
    } finally {
      for (const dir of dirs.all()) dir[0].dropSelf();
    }
  } finally {
    if (rootDirLives) rootDir.dropSelf();
  }
}

/** JS truthiness of `private`, like npm's `if (manifest.private)` check. */
export function isPrivatePackage(json: Expr): boolean {
  const private_ = json.get(letters("private"));
  if (private_ === null) return false;
  const data = private_.data;
  switch (data.kind) {
    case DataKind.ENull:
    case DataKind.EUndefined:
      return false;
    case DataKind.EBoolean:
      return data.value;
    case DataKind.EBranchBoolean:
      return data.value;
    case DataKind.ENumber: {
      const n = data.value;
      return n !== 0 && rawEquals(n, n);
    }
    case DataKind.EString:
      return storeRefAsPtr<Pinned<EString>>(data.value)!.isPresent();
    default:
      return true;
  }
}

function getBundledDeps(json: Expr, field: string): Pinned<Vec<BundledDep>> | null {
  const bundledDeps = json.get(bytesNear(field));
  if (bundledDeps === null) return null;
  const data = bundledDeps.data;
  let names: Pinned<Vec<Expr>> | null;
  if (data.kind === DataKind.EArray) {
    const array = data.value;
    names = vecOf(vecSlice<Vec<Expr>, Expr>(storeRefAsPtr<EArray>(array)!.items).slice());
  } else if (data.kind === DataKind.EBoolean) {
    const all = data.value;
    const jsonLetters = json.get(letters("dependencies"));
    const data2 = jsonLetters !== null ? jsonLetters.data : null;
    if (data2 !== null && data2.kind === DataKind.EObject && all) {
      const dependencies = data2.value;
      const all2 = vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(dependencies)!.properties);
      const vec = pinned(new Vec<Expr>());
      for (const item of all2) {
        if (item.value === null) continue;
        const key = item.key;
        if (key === null) continue;
        vec.push(key);
      }
      names = vec;
    } else {
      names = new Vec<Expr>();
    }
  } else {
    names = null;
  }
  let deps: Pinned<Vec<BundledDep>> | null;
  if (names !== null) {
    const dep = (name: Expr): BundledDep | null => {
      const nameString = name.asString();
      if (nameString === null) return null;
      return new BundledDep(kept(nameString));
    };
    const all = names.all();
    const vec = pinned(new Vec<BundledDep>());
    const found = all.every(item => {
      const bundledDep = dep(item);
      if (bundledDep !== null) vec.push(bundledDep);
      return bundledDep !== null;
    });
    deps = found ? vec : null;
  } else {
    deps = null;
  }
  if (deps === null) {
    errGeneric("expected `{}` to be a boolean or an array of strings", [`${field}`]);
    crash();
  }
  return deps;
}

export const enum BinType {
  File,
  Dir,
}

class BinInfo implements Value {
  constructor(
    readonly path: Bytes,
    readonly ty: BinType,
  ) {}
}

function getPackageBins(json: Expr): Vec<BinInfo> {
  const bins = pinned(new Vec<BinInfo>());
  const add = (value: Expr, ty: BinType): void => {
    const value2 = value.asString();
    if (value2 === null) return;
    const path = binSubpath(value2, ty);
    if (path !== null) {
      bins.push(new BinInfo(path, ty));
      return;
    }
  };
  const bin = nonEmptyBin(json);
  if (bin !== null) {
    const data = bin.expr.data;
    if (data.kind === DataKind.EObject) {
      const binObj = data.value;
      for (const binProp of vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(binObj)!.properties)) {
        const binPropValue = binProp.value;
        if (binPropValue !== null) add(binPropValue, BinType.File);
      }
    } else {
      add(bin.expr, BinType.File);
    }
  } else {
    const jsonLetters = json.get(letters("directories"));
    const data = jsonLetters !== null ? jsonLetters.data : null;
    if (data !== null && data.kind === DataKind.EObject) {
      const directories = data.value;
      const bin2 = storeRefAsPtr<EObject>(directories)!.asProperty(letters("bin"));
      if (bin2 !== null) add(bin2.expr, BinType.Dir);
    }
  }
  return bins.moved();
}

/** Like npm, an empty `"bin"` (`""`, `{}`) counts as absent, so `"directories.bin"` applies. */
export function nonEmptyBin(json: Expr): Query | null {
  const bin = json.asProperty(letters("bin"));
  if (bin !== null) {
    const data = bin.expr.data;
    const holds =
      data.kind === DataKind.EString
        ? storeRefAsPtr<Pinned<EString>>(data.value)!.isPresent()
        : data.kind === DataKind.EObject
          ? vecLenU32(storeRefAsPtr<EObject>(data.value)!.properties) !== 0
          : true;
    return holds ? bin : null;
  }
  return null;
}

/** A path in package.json starts at the package's root. `..` stops there, unless it follows a leading `/`. */
export function pathInPackage(written: Bytes): Bytes {
  const belowRoot = fromPortable(trimLeft(written, letters("/\\")));
  const joined = pinned(GenericPath.join([letters("."), cowDeref_U8s(belowRoot)]));
  const path = pinned(GenericPath.fromU8(letters("/")));
  if (startsWithText(written, "/") && pathsClimbsOut(joined.asSlice())) path.extendFromSlice(withoutTrailingSep(joined.asSlice()));
  else path.pushInside(cowDeref_U8s(belowRoot));
  if (endsWithText(written, "/")) path.pushTrailingSepHeapBackend();
  const self = pinned(path.intoPortable());
  return zBoxFromBytes(self.asSlice().subarray(1));
}

export function binSubpath(value: Bytes, ty: BinType): Bytes | null {
  const normalized = zBoxAsZstr(pathInPackage(value));
  let subpath: Bytes;
  switch (ty) {
    case BinType.Dir:
      subpath = withoutTrailingSep(normalized);
      break;
    default:
      if (endsWithText(normalized, "/") || isText(normalized, "package.json")) return null;
      subpath = normalized;
      break;
  }
  const subpath2 = subpath;
  // Nothing can re-include `.git` and `.npmrc`. Passing depth 2 skips the rule for the root's
  // lockfiles.
  const neverPacked = (): boolean => {
    const iterator = split(subpath2, letters("/"));
    let found: boolean = false;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (isUnconditionallyExcluded(next, 2) !== null) {
        found = true;
        break;
      }
    }
    return found;
  };
  return !isPackageRootOrOutside(subpath2) && !neverPacked() ? zBoxFromBytes(subpath2) : null;
}

/** A NUL ends the path that the OS gets, so a path that has one counts as outside. */
export function isPackageRootOrOutside(p: Bytes): boolean {
  "use inline";
  return p.length === 0 || isAbsolute(p) || pathsPortableClimbsOut(p);
}

/** `Unknown` if `binPath` is missing or a parent component is not a real directory. */
export function binKindWithoutFollowingSymlinks(absWorkspacePath: Bytes, binPath: Bytes): FileKind {
  // A trailing slash would make `lstat` resolve a symlink to a directory.
  const binPath2 = withoutTrailingSep(binPath);
  const all: Lasting<usize[]> = [binPath2.length];
  const vec = pinned(new Vec<usize>());
  for (let item = 0; item < binPath2.length; item++) {
    if (binPath2[item] !== ch("/")) continue;
    vec.push(item);
  }
  vec.add(all);
  for (const end of vec.all()) {
    // Use the absolute path, because on Windows `lstatat` reports a reparse point as the kind
    // of its target.
    let stat: Pinned<Stat> | ThrownSysErrorError;
    try {
      const self = pinned(GenericPath.join([absWorkspacePath, binPath2.subarray(0, end)]));
      stat = lstat(self.asSlice());
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      stat = e;
    }
    if (stat instanceof ThrownSysErrorError) {
      if (stat instanceof ThrownSysErrorError) {
        const err = stat.error;
        if (isAbsent(err.getErrno())) break;
      }
      if (!(stat instanceof ThrownSysErrorError)) unreachable();
      const err = stat.error;
      failFile_SysErrorError(err, "stat", binPath2);
    }
    const kind = kindFromMode(stat.stMode);
    if (end === binPath2.length) return kind;
    if (kind !== FileKind.Directory) break;
  }
  return FileKind.Unknown;
}

/** `publishedFiles` has already queued the bins, so the walks skip them. */
function isListedBin(bins: Lasting<BinInfo[]>, ty: BinType, subpath: Bytes): boolean {
  "use inline";
  return bins.some(x => x.ty === ty && isSame(zBoxAsBytes(x.path), subpath));
}

function isPackageBin(bins: Lasting<BinInfo[]>, maybeBinPath: Bytes): boolean {
  const found = bins.some(item => {
    if (item.ty === BinType.File) return isSame(zBoxAsBytes(item.path), maybeBinPath);
    const rest = stripPrefixBytes(maybeBinPath, zBoxAsBytes(item.path));
    const name = rest !== null ? stripPrefix(rest, "/") : null;
    return name !== null && name.length !== 0 && !containsChar(name, ch("/"));
  });
  return found;
}

/**
 * Default ignores that nothing (including an explicit `"files"` entry) can
 * re-include: the root lockfiles and the `can_override == false` patterns.
 */
function isUnconditionallyExcluded(entryName: Bytes, dirDepth: usize): [Bytes, IgnorePatternsKind] | null {
  const rootOnly: Lasting<Bytes[]> = dirDepth === 1 ? ROOT_DEFAULT_IGNORE_PATTERNS : [];
  let found: Bytes | null = null;
  outer: {
    for (const item of rootOnly) {
      if (match(item, entryName).matches) {
        found = item;
        break outer;
      }
    }
    for (const item of DEFAULT_IGNORE_PATTERNS) {
      if (!!item[1]) continue;
      const glob = item[0];
      if (match(glob, entryName).matches) {
        found = glob;
        break outer;
      }
    }
  }
  return found !== null ? [found, IgnorePatternsKind.Default] : null;
}

const enum ExclusionKind {
  Included,
  Excluded,
  /**
   * An excluded directory that has a negated pattern below it. Unlike in npm, its entries stay
   * excluded.
   */
  WalkOnly,
}
type Exclusion =
  | { readonly kind: ExclusionKind.Included }
  | { readonly kind: ExclusionKind.Excluded; readonly first: Bytes; readonly second: IgnorePatternsKind }
  | { readonly kind: ExclusionKind.WalkOnly; readonly first: Bytes; readonly second: IgnorePatternsKind };

function isExcluded(
  entry: Pinned<IteratorResult>,
  entrySubpath: Bytes,
  dirDepth: usize,
  ignores: Lasting<IgnorePatterns[]>,
  inherited: [Bytes, IgnorePatternsKind] | null,
): Exclusion {
  const entryName = entry.name;
  if (dirDepth === 1) {
    // first, check files that can never be ignored. project root
    // directory only
    if (isUnconditionallyIncludedFile(entryName) || isSpecialFileOrVariant(entryName, letters("CHANGELOG"))) {
      return { kind: ExclusionKind.Included };
    }
  }
  const unconditionallyExcluded = isUnconditionallyExcluded(entryName, dirDepth);
  if (unconditionallyExcluded !== null) {
    const [pattern, kind] = unconditionallyExcluded;
    return { kind: ExclusionKind.Excluded, first: pattern, second: kind };
  }
  let ignored: boolean;
  let ignorePattern: Bytes;
  let ignoreKind: IgnorePatternsKind;
  if (inherited !== null) {
    const [pattern, kind] = inherited;
    ignored = true;
    ignorePattern = pattern;
    ignoreKind = kind;
  } else {
    ignored = false;
    ignorePattern = NOTHING;
    ignoreKind = IgnorePatternsKind.Npmignore;
  }
  let ignored2 = ignored;
  let ignorePattern2 = ignorePattern;
  let ignoreKind2 = ignoreKind;
  let walkOnly: boolean = false;
  // then check default ignore list. None of the defaults contain slashes
  // so just match against entry name
  for (const [pattern, canOverride] of DEFAULT_IGNORE_PATTERNS) {
    if (!canOverride) continue;
    if (match(pattern, entryName).matches) {
      ignored2 = true;
      ignorePattern2 = pattern;
      ignoreKind2 = IgnorePatternsKind.Default;
      // break. doesn't matter if more default patterns
      // match this path
      break;
    }
  }
  // lastly, check each .npmignore/.gitignore from root directory to
  // the current directory.
  for (const ignore of ignores) {
    let rel = entrySubpath;
    if (ignore.hasRelPath) {
      // trim parent directories up to the directory
      // containing this ignore file
      const end = ignore.depth;
      for (let i = 1; i < end; i++) {
        const sep = immutableIndexOfChar(rel, ch("/"));
        if (sep !== null) rel = rel.subarray(sep + 1);
      }
    }
    for (const pattern of ignore.list) {
      if ((pattern.flags & PATTERN_FLAGS_DIRS_ONLY) === PATTERN_FLAGS_DIRS_ONLY && entry.kind !== FileKind.Directory) continue;
      const matchPath = (pattern.flags & PATTERN_FLAGS_REL_PATH) === PATTERN_FLAGS_REL_PATH ? rel : entryName;
      const result = pattern.glob.matchCowArcConfiguredBytesBuf(matchPath);
      if (result.negated) {
        if (!result.matches) ignored2 = false;
        else if (ignored2 && entry.kind === FileKind.Directory && negationReachesBelow(pattern, rel)) walkOnly = true;
      } else if (result.matches) {
        ignored2 = true;
        walkOnly = false;
        ignorePattern2 = pattern.glob.getPatternCowArcConfiguredBytesBuf();
        ignoreKind2 = ignore.kind;
      }
    }
  }
  if (!ignored2) return { kind: ExclusionKind.Included };
  if (walkOnly) return { kind: ExclusionKind.WalkOnly, first: ignorePattern2, second: ignoreKind2 };
  return { kind: ExclusionKind.Excluded, first: ignorePattern2, second: ignoreKind2 };
}

/** Returns true if a negated pattern could match a path below the directory `dirRel`. */
function negationReachesBelow(pattern: Pattern, dirRel: Bytes): boolean {
  // Without a slash it un-ignores entries of the directories that are walked, and opens none.
  if ((pattern.flags & PATTERN_FLAGS_REL_PATH) !== PATTERN_FLAGS_REL_PATH) return false;
  const globSegments = split(pattern.glob.getPatternCowArcConfiguredBytesBuf().subarray(1), letters("/"));
  const iterator = split(dirRel, letters("/"));
  for (let dirName = iterator.iteratorNext(); dirName !== null; dirName = iterator.iteratorNext()) {
    const segment = globSegments.next();
    if (segment !== null && isText(segment, "**")) return true;
    if (!(segment !== null && match(segment, dirName).matches)) return false;
  }
  return globSegments.next() !== null;
}

/**
 * Everything `bun pm pack` would put in the tarball besides package.json: bins, then either the `files` list or
 * the whole tree minus ignores. Shared with `bun pm diff`, whose local side is "what would be published".
 * `rootPath` is the path `rootDir` was opened from.
 */
export function publishedFiles(
  rootDir: Pinned<Dir>,
  rootPath: Bytes,
  jsonRoot: Expr,
  logLevel: LogLevel,
): [Pinned<PackQueue>, Pinned<Vec<BinInfo>>] {
  const packQueue = pinned(PackQueue.default());
  const bins = pinned(getPackageBins(jsonRoot));
  for (const bin of bins.all()) {
    const kind = binKindWithoutFollowingSymlinks(rootPath, zBoxAsBytes(bin.path));
    const ty = bin.ty;
    if (ty === BinType.File && kind === FileKind.File) {
      packQueue.add(new PackQueueItem(zStrToZbox(zBoxAsZstr(bin.path))));
    } else if (ty === BinType.Dir && kind === FileKind.Directory) {
      const binDir = openDirIfPresent(rootDir, zBoxAsZstr(bin.path));
      if (binDir !== null) {
        const bins: Lasting<BinInfo[]> = [];
        iterateProjectTree(packQueue, bins, null, new DirInfo(binDir, kept(zBoxAsBytes(bin.path)), 2), [rootPath, 0], logLevel);
      }
    }
  }
  const files = jsonRoot.get(letters("files"));
  if (files === null) {
    iterateProjectTree(packQueue, bins.all(), null, new DirInfo(Dir.fromFd(rootDir.fd), NOTHING, 1), [rootPath, 0], logLevel);
    return [packQueue, bins];
  }
  const filesArray = files.asArray();
  if (filesArray === null) failFiles();
  let filesArray2 = filesArray;
  const includes = pinned(new Vec<Pattern>());
  const excludes = pinned(new Vec<Pattern>());
  for (;;) {
    const ref = new Ref<ArrayIterator>(filesArray2);
    const filesEntry = arrayIteratorNext(ref);
    filesArray2 = ref.value;
    if (filesEntry === null) break;
    const fileEntryStr = filesEntry.asString();
    if (fileEntryStr === null) failFiles();
    const parsed = Pattern.fromUtf8(zBoxAsZstr(pathInPackage(fileEntryStr)));
    if (parsed !== null && (parsed.flags & PATTERN_FLAGS_NEGATED) !== 0) excludes.push(parsed);
    else if (parsed !== null) includes.push(parsed);
  }
  iterateIncludedProjectTree(packQueue, bins.all(), includes.all(), excludes.all(), rootDir, rootPath, logLevel);
  return [packQueue, bins];
}

function failFiles(): never {
  "use cold";
  errGeneric("expected `files` to be an array of string values");
  crash();
}

/** Reads it through the manager's cache. Exits if it can't be read or parsed. */
export function packageJsonEntry(manager: PackageManager, absPackageJsonPath: Bytes): Pinned<MapEntry> {
  const log = logMut(manager);
  const err = manager.workspacePackageJsonCache.getWithPath(log, absPackageJsonPath, new GetJSONOptions(true, true));
  switch (err.kind) {
    case GetResultKind.ReadErr: {
      const err2 = err.value;
      outputErr(installErrorErrNameName(err2), "failed to read package.json: {}", [asUtf8(absPackageJsonPath)]);
      crash();
    }
    case GetResultKind.ParseErr: {
      const err2 = err.value;
      outputErr(installErrorErrNameName(err2), "failed to parse package.json: {}", [asUtf8(absPackageJsonPath)]);
      log.print(errorWriter());
      crash();
    }
    case GetResultKind.Entry: {
      const entry = err.value;
      dropShadowedProperties(entry.root);
      return entry;
    }
  }
}

/**
 * When an object has several properties with the same key, `JSON.parse` keeps the last one. This
 * removes the earlier ones in place, so that all readers of the package.json agree.
 */
export function dropShadowedProperties(json: Expr): void {
  const data = json.data;
  if (data.kind !== DataKind.EObject) return;
  const object = data.value;
  const seen = pinned(StringHashMap.default2<true, typeof OfBytes3>(OfBytes3));
  // Built from the last property to the first, so that `pop` returns the flags in property order.
  const all = vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(object)!.properties);
  const isLast = pinned(new Vec<boolean>());
  isLast.reserve(all.length);
  for (let i = all.length - 1; i >= 0; i--) {
    const property = all[i];
    const propertyKey = property.key;
    const key = propertyKey !== null ? propertyKey.asUtf8StringLiteral() : null;
    isLast.push(key === null || !handleOom(seen.getOrPutTrue(key)).foundExisting);
  }
  storeRefAsPtr<EObject>(object)!.properties.retain(given => {
    const x = isLast.length > 0 ? isLast.pop() : null;
    return x ?? true;
  });
  for (const property of vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(object)!.properties)) {
    const value = property.value;
    if (value !== null) dropShadowedProperties(value);
  }
}

/**
 * Applies the `publishConfig` of `package_json`, then rejects what `bun publish` cannot publish: a
 * provenance request, a restricted package without a scope, or a private package.
 */
function applyPublishConfig(manager: PackageManager, packageJson: Expr, packageName: Bytes): void {
  let isScoped: boolean;
  try {
    isScoped = isScopedPackageName(packageName);
  } catch (e) {
    if (!(e instanceof ThrownPackageNameError)) throw e;
    throw new ThrownPackError(PackError.InvalidPackageName);
  }
  manager.options.applyPublishConfig(packageJson, packageName);
  publishCommandRefuseProvenance(manager, packageJson);
  if (manager.options.publishConfig.access === Access.Restricted && !isScoped)
    throw new ThrownPackError(PackError.RestrictedUnscopedPackage);
  if (isPrivatePackage(packageJson)) throw new ThrownPackError(PackError.PrivatePackage);
}

/** Both become part of the tarball's filename. */
function packCommandNameAndVersion(packageJson: Expr): [Bytes, Bytes] {
  const field = (name: Bytes, missing: PackError, invalid: PackError): Bytes => {
    const expr = packageJson.get(name);
    if (expr === null) throw new ThrownPackError(missing);
    const value = expr.asStringCloned();
    if (value === null) throw new ThrownPackError(invalid);
    if (value.length === 0 || hasUnsafeTarballFilenamePart(value)) throw new ThrownPackError(invalid);
    return value;
  };
  return [
    field(letters("name"), PackError.MissingPackageName, PackError.InvalidPackageName),
    field(letters("version"), PackError.MissingPackageVersion, PackError.InvalidPackageVersion),
  ];
}

function failFile(err: RuntimeErrorError, action: string, path: Bytes): never {
  "use cold";
  outputErr(errorErrNameName(err), 'failed to {} file: "{}"', [action, asUtf8(path)]);
  crash();
}

function failFile_SysErrorError(err: Pinned<SysErrorError>, action: string, path: Bytes): never {
  "use cold";
  errSys(err, 'failed to {} file: "{}"', [action, asUtf8(path)]);
  crash();
}

/** `Some` exactly when `forPublish`. */
export function pack(ctx: Pinned<Context>, absPackageJsonPath: Bytes, forPublish: boolean): Pinned<CliPublishCommandContext> | null {
  "use noinline";
  const logLevel = ctx.manager.options.logLevel;
  let json = packageJsonEntry(ctx.manager, absPackageJsonPath);
  const andVersion = packCommandNameAndVersion(json.root);
  let packageName = andVersion[0];
  let packageVersion = andVersion[1];
  // The target from the command line and config files, before `publishConfig` is applied.
  const targetBefore: Pinned<PublishTarget> | null = forPublish ? ctx.manager.options.publishTarget(packageName) : null;
  if (forPublish) applyPublishConfig(ctx.manager, json.root, packageName);
  let result: [Transpiler, BackRef<Pinned<DirInfoDirInfo>, Pinned<DirInfoDirInfo>>] | ThrownRuntimeErrorError;
  try {
    const ref: Gc<Ref<Transpiler | null>> = new Ref<Transpiler | null>(null);
    result = runCommandConfigureEnvForRun(
      ctx.commandCtx,
      ref,
      envMut(ctx.manager),
      new ConfigureEnvOptions(ctx.manager.options.logLevel !== LogLevel.Silent, false),
    );
  } catch (e) {
    if (!(e instanceof ThrownRuntimeErrorError)) throw e;
    result = e;
  }
  if (result instanceof ThrownRuntimeErrorError) {
    const err = result.error;
    if (err.kind === RuntimeErrorErrorKind.Alloc) throw new ThrownPackError(PackError.OutOfMemory);
    errGeneric("failed to run pack scripts: {}\n", [`${runtimeErrorErrorName(err)}`]);
    crash();
  }
  const absWorkspacePath = withoutTrailingSep(dirnameOrRoot(absPackageJsonPath));
  const loader = envMut(ctx.manager);
  const scriptEnv = loader.map;
  scriptEnv.put(letters("npm_command"), letters("pack"));
  // `configure_env_for_run` described the workspace root's package.json, not the one packed.
  scriptEnv.put(letters("npm_package_json"), absPackageJsonPath);
  scriptEnv.put(letters("npm_package_name"), packageName);
  scriptEnv.put(letters("npm_package_version"), packageVersion);
  let ranScripts: boolean = false;
  let postpackScript: Bytes | null = null;
  let publishScript: Bytes | null = null;
  let postpublishScript: Bytes | null = null;
  if (doRunScripts(ctx.manager.options.do_)) {
    const scripts = json.root.get(letters("scripts"));
    if (scripts !== null) {
      if (scripts.data.kind === DataKind.EObject) {
        const script = (name: Bytes): Bytes | null => {
          const expr = scripts.get(name);
          return expr !== null ? expr.asString() : null;
        };
        const beforePack = forPublish ? PACK_TABLE : PACK_PREPACK_ETC;
        for (const name of beforePack) {
          const nameScript = script(name);
          if (nameScript !== null) {
            ranScripts = true;
            runLifecycleScript(ctx, nameScript, name, absWorkspacePath);
          }
        }
        const script2 = script(letters("postpack"));
        postpackScript = script2 !== null ? kept(script2) : null;
        if (forPublish) {
          const script2 = script(letters("publish"));
          publishScript = script2 !== null ? kept(script2) : null;
          const script3 = script(letters("postpublish"));
          postpublishScript = script3 !== null ? kept(script3) : null;
        }
      }
    }
  }
  // The scripts may have edited any package.json in the workspace, and the cache predates them.
  if (ranScripts) {
    ctx.manager.workspacePackageJsonCache.map.inner.clear();
    json = packageJsonEntry(ctx.manager, absPackageJsonPath);
    const [lhs, andVersionLhs] = packCommandNameAndVersion(json.root);
    packageName = lhs;
    packageVersion = andVersionLhs;
    if (targetBefore !== null) {
      ctx.manager.options.setPublishTarget(targetBefore);
      applyPublishConfig(ctx.manager, json.root, packageName);
    }
  }
  // This has to come after the scripts, because one of them may write the real version.
  if (forPublish) {
    const version = publishedVersion(packageVersion);
    if (version === null) throw new ThrownPackError(PackError.InvalidPackageVersion);
    packageVersion = version as Bytes;
    publishCommandRefuseTag(ctx.manager, packageVersion);
  }
  const bundledDeps = getBundledDeps(json.root, "bundledDependencies") ?? getBundledDeps(json.root, "bundleDependencies");
  ctx.bundledDeps.become(bundledDeps ?? pinned(new Vec<BundledDep>()));
  let workspaceManifests: WorkspaceManifests | null = needsWorkspaceManifests(json.root) ? WorkspaceManifests.load(ctx.manager) : null;
  if (workspaceManifests !== null) json = packageJsonEntry(ctx.manager, absPackageJsonPath);
  let kept2: Pinned<Dir> | null = null;
  let rootDir: Pinned<Dir>;
  try {
    let dir: Pinned<Dir> | ThrownSysErrorError;
    try {
      const made = Dir.cwd();
      kept2 = made;
      dir = made.openDir(absWorkspacePath, ITERABLE);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      dir = e;
    }
    if (!(dir instanceof ThrownSysErrorError)) {
      const d = dir as Pinned<Dir>;
      rootDir = d;
    } else {
      const err = dir.error;
      outputErr(errorErrNameName(errorFromSysErrorError(err)), "failed to open root directory: {}\n", [`${asUtf8(absWorkspacePath)}`]);
      crash();
    }
  } finally {
    if (kept2 !== null) kept2.drop();
  }
  using rootDir2: Pinned<Dir> = rootDir;
  // The registry gets the same `readme` / `readmeFilename` metadata that `npm publish` sends.
  const readmeInfo = forPublish ? publishCommandFindWorkspaceReadme(absWorkspacePath) : undefined;
  const workspaceReadme = readmeInfo !== undefined ? readmeInfo : null;
  const [packQueue, bins]: [Pinned<PackQueue>, Pinned<Vec<BinInfo>>] = publishedFiles(rootDir, absWorkspacePath, json.root, logLevel);
  const ref = new Ref<Stats>(ctx.stats);
  const ref2 = new Ref<WorkspaceManifests | null>(workspaceManifests);
  const bundledFiles = pinned(iterateBundledDeps(ctx.bundledDeps, json.root, ref, ctx.manager, ref2, rootDir, logLevel));
  ctx.stats = ref.value;
  workspaceManifests = ref2.value;
  // Loading added the other workspaces' package.json files to the cache `json` points into.
  // Bundling a workspace can load the manifests too, which resets the `Store`, so fetch the entry
  // again before copying it.
  json = packageJsonEntry(ctx.manager, absPackageJsonPath);
  // Edit a copy. The edits add `Store` nodes, and the next workspace of `bun publish -r` still
  // reads the cached tree.
  let root2: Expr | ThrownAstErrorError;
  try {
    root2 = json.root.deepClone();
  } catch (e) {
    if (!(e instanceof ThrownAstErrorError)) throw e;
    root2 = e;
  }
  let expr: Expr;
  try {
    if (root2 instanceof ThrownAstErrorError) throw root2;
    expr = root2;
  } catch (e) {
    if (!(e instanceof ThrownAstErrorError)) throw e;
    throw new ThrownPackError(PackError.OutOfMemory);
  }
  let root = expr;
  const editedPackageJson = editRootPackageJson(workspaceManifests, absWorkspacePath, root, json.source, json.indentation);
  // +1 for package.json
  ctx.stats = ctx.stats.withTotalFiles(packQueue.count() + bundledFiles.length + 1);
  const printsBareFilename = ctx.manager.options.packDestination.length === 0 && ctx.manager.options.packFilename.length === 0;
  const bareFilename = fmtTarballFilename(packageName, packageVersion, TarballNameStyle.Normalize);
  if (ctx.manager.options.dryRun) {
    // don't create the tarball, but run scripts if they exist
    printArchivedFilesAndPackages(ctx, rootDir, { kind: PackListOrQueueKind.Queue, value: packQueue });
    if (!forPublish) {
      if (printsBareFilename) {
        Context.printTarballPath(bareFilename, logLevel, escapeControlCharsFmt_TarballNameFormatter2);
      } else {
        const absTarballDest = tarballDestination(
          ctx.manager.options.packDestination,
          ctx.manager.options.packFilename,
          absWorkspacePath,
          bareFilename,
        )[0];
        Context.printTarballPath(absTarballDest.asSlice(), logLevel, escapeControlCharsFmt_BStr);
      }
    }
    Context.printSummary(ctx.stats, null, null, logLevel);
    if (postpackScript !== null) runLifecycleScript(ctx, postpackScript, letters("postpack"), absWorkspacePath);
    return forPublish
      ? new CliPublishCommandContext(
          kept(packageName),
          kept(packageVersion),
          /* tarballBytes */ OF_TEXT_TABLE,
          /* normalizedPkgInfo */ OF_TEXT_TABLE,
          publishScript,
          postpublishScript,
        )
      : null;
  }
  // default is 9
  // https://github.com/npm/cli/blob/ec105f400281a5bfd17885de1ea3d54d0c231b27/node_modules/pacote/lib/util/tar-create-options.js#L12
  const level = ctx.manager.options.packGzipLevel ?? letters("9");
  if (!(level.length === 1 && level[0] >= ch("0") && level[0] <= ch("9"))) {
    errGeneric("compression level must be between 0 and 9, received {}", [`${asUtf8(level)}`]);
    crash();
  }
  const digit = level[0];
  const compressionLevel: u8 = (digit - ch("0")) & 255;
  // `bun publish` uploads the bytes from memory. Only `bun pm pack` writes a file.
  let absTarballDest: Pinned<GenericPath<Pinned<HeapBackend>>> | null;
  if (forPublish) {
    absTarballDest = null;
  } else {
    const [absTarballDest2, absTarballDestDirEnd]: [Pinned<GenericPath<Pinned<HeapBackend>>>, usize] = tarballDestination(
      ctx.manager.options.packDestination,
      ctx.manager.options.packFilename,
      absWorkspacePath,
      bareFilename,
    );
    // create the directory if it doesn't exist
    let kept2: Pinned<Dir> | null = null;
    let x: true | ThrownSysErrorError;
    try {
      try {
        const made = Dir.cwd();
        kept2 = made;
        made.makePath(absTarballDest2.asSlice().subarray(0, absTarballDestDirEnd));
        x = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        x = e;
      }
    } finally {
      if (kept2 !== null) kept2.drop();
    }
    absTarballDest = absTarballDest2;
  }
  const absTarballDest2 = absTarballDest !== null ? absTarballDest.asSlice() : null;
  const isTypedFilename = ctx.manager.options.packFilename.length !== 0;
  let fd: [Fd, Bytes] | null;
  if (absTarballDest2 !== null) {
    const f = (dest: Bytes): [Fd, Bytes] | null => {
      const tarball = openTarball(dest, isTypedFilename);
      if (tarball === null) return null;
      return [tarball, dest];
    };
    fd = f(absTarballDest2);
  } else {
    fd = null;
  }
  const tarballFile = fd;
  const tarballBytes = pinned(new Buf());
  let packedSize: usize = 0;
  let sha1 = sha1Init();
  let sha512 = sha512Init();
  const writeTarball = (bytes: Bytes): void => {
    packedSize += bytes.length;
    const ref = new Ref<Hashing>(sha1);
    ref.value = sha1Update(ref.value, bytes);
    sha1 = ref.value;
    const ref2 = new Ref<Hashing>(sha512);
    ref2.value = sha512Update(ref2.value, bytes);
    sha512 = ref2.value;
    if (tarballFile === null) {
      tarballBytes.add(bytes);
      return;
    }
    const [fd, dest] = tarballFile;
    let result: true | ThrownSysErrorError;
    try {
      borrow(fd).writeAll(bytes);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      result = e;
    }
    if (result instanceof ThrownSysErrorError) {
      const err = result.error;
      failWriteTarball(err, dest);
    }
  };
  const result2 = EncoderMutFn.new(writeTarball, compressionLevel);
  let e: ThrownTarErrorError;
  if (result2 instanceof ThrownTarErrorError) {
    e = result2;
    archiveWriteFailed(e.error);
  }
  const writer = pinned(WriterWriter.new(result2, namesForHost()));
  // append removed items from `packQueue` with their file size
  const packList = pinned(new Vec<PackListEntry>());
  const readBuf2 = pinned(Buf.filled(0x80000, 0));
  const progress = Progress.default();
  const showProgress2 = logLevelShowProgress(logLevel);
  if (showProgress2) {
    progress.supportsAnsiEscapeCodes = enableAnsiColorsStderr();
    progress.start(NOTHING, ctx.stats.totalFiles);
    progress.root().unit = Unit.Files;
  }
  archivePackageJson(ctx, writer, rootDir, editedPackageJson);
  if (showProgress2) progress.completeOne(NodeId.Root);
  for (let item = packQueue.removeOrNull(); item !== null; item = packQueue.removeOrNull()) {
    const path = zBoxAsBytes(item.path);
    let file: Pinned<CloseOnDrop>;
    try {
      file = CloseOnDrop.new(openat(rootDir.fd, zBoxAsZstr(item.path), RDONLY, 0));
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      failFile_SysErrorError(e.error, "open", path);
    }
    try {
      let stat2: Pinned<Stat>;
      try {
        stat2 = fstat(borrow(file.value).handle);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        failFile_SysErrorError(e.error, "stat", path);
      }
      packList.push(new PackListEntry(zBoxFromBytes(path), usizeOf(wrapU64(stat2.stSize))));
      addArchiveEntry(ctx, borrow(file.value).handle, stat2, zBoxAsZstr(item.path), readBuf2.bytes(), writer, bins.all(), null);
      if (showProgress2) progress.completeOne(NodeId.Root);
    } finally {
      file.drop();
    }
  }
  for (const bundledFile of bundledFiles.all()) {
    const path = zBoxAsBytes(bundledFile.path);
    let kept2: Pinned<Dir> | null = null;
    let file2: Pinned<SysFileFile>;
    try {
      try {
        const made = Dir.cwd();
        kept2 = made;
        file2 = made.openFile(zBoxAsBytes(bundledFile.source), RDONLY, 0);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        failFile_SysErrorError(e.error, "open", path);
      }
    } finally {
      if (kept2 !== null) kept2.drop();
    }
    using file: Pinned<SysFileFile> = file2;
    let stat2: Pinned<Stat>;
    try {
      stat2 = file2.stat();
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      failFile_SysErrorError(e.error, "stat", path);
    }
    const edited = bundledFile.edited;
    addArchiveEntry(ctx, file2.handle, stat2, zBoxAsZstr(bundledFile.path), readBuf2.bytes(), writer, bins.all(), edited);
    if (showProgress2) progress.completeOne(NodeId.Root);
  }
  if (showProgress2) progress.end();
  // The archive ends right behind its two end-of-archive blocks, with no padding to a full record.
  let e2: ThrownTarErrorError;
  let bytes: ((a: Bytes) => void) | ThrownTarErrorError;
  tried2: {
    const finish = writer.finish(false);
    if (finish instanceof ThrownTarErrorError) {
      e2 = finish;
    } else {
      const finish2 = finish.finish();
      if (finish2 instanceof ThrownTarErrorError) {
        e2 = finish2;
      } else {
        bytes = finish2;
        break tried2;
      }
    }
    bytes = e2;
  }
  if (bytes instanceof ThrownTarErrorError) {
    const err = bytes.error;
    archiveWriteFailed(err);
  }
  const shasum = zeros(20);
  const ref3 = new Ref<Hashing>(sha1);
  ref3.value = sha1Final(ref3.value, shasum);
  sha1 = ref3.value;
  const integrity = zeros(64);
  const ref4 = new Ref<Hashing>(sha512);
  ref4.value = sha512Final(ref4.value, integrity);
  sha512 = ref4.value;
  ctx.stats = ctx.stats.withPackedSize(packedSize);
  if (tarballFile !== null) {
    const dest = tarballFile[1];
    finishTarball(dest, isTypedFilename);
  } else if (tarballFile === null && absTarballDest2 !== null) {
    writeTarballInPlace(absTarballDest2, tarballBytes.bytes(), isTypedFilename);
  }
  let normalizedPkgInfo: Bytes;
  if (forPublish) {
    const ref = new Ref<Expr>(root);
    const normalizedPackage2 = publishCommandNormalizedPackage(
      ctx.manager,
      { kind: PackageFilesKind.Folder, root: rootDir.fd, absPath: absWorkspacePath },
      packageName,
      packageVersion,
      ref,
      json.source,
      shasum,
      integrity,
      workspaceReadme,
    );
    root = ref.value;
    normalizedPkgInfo = normalizedPackage2;
  } else {
    normalizedPkgInfo = NOTHING;
  }
  printArchivedFilesAndPackages(ctx, rootDir, { kind: PackListOrQueueKind.List, first: packList, second: editedPackageJson.length });
  if (absTarballDest2 !== null) {
    if (printsBareFilename) Context.printTarballPath(bareFilename, logLevel, escapeControlCharsFmt_TarballNameFormatter2);
    else Context.printTarballPath(absTarballDest2, logLevel, escapeControlCharsFmt_BStr);
  }
  Context.printSummary(ctx.stats, shasum, integrity, logLevel);
  if (forPublish) flush();
  if (postpackScript !== null) {
    printTo(Destination.Stdout, "\n");
    runLifecycleScript(ctx, postpackScript, letters("postpack"), absWorkspacePath);
  }
  return forPublish
    ? new CliPublishCommandContext(
        kept(packageName),
        kept(packageVersion),
        tarballBytes.bytes(),
        normalizedPkgInfo,
        publishScript,
        postpublishScript,
      )
    : null;
}

function runLifecycleScript(ctx: Pinned<Context>, script: Bytes, name: Bytes, absWorkspacePath: Bytes): void {
  const result = failureOf(
    () =>
      runCommandRunLifecycleScriptForeground(
        ctx.commandCtx,
        script,
        name,
        absWorkspacePath,
        envMut(ctx.manager),
        ctx.manager.options.logLevel === LogLevel.Silent,
      ),
    ThrownRuntimeErrorError,
  );
  if (!(result instanceof ThrownRuntimeErrorError)) return;
  if (result instanceof ThrownRuntimeErrorError && result.error.kind === RuntimeErrorErrorKind.MissingShell) {
    errGeneric("failed to find shell executable to run {} script", [asUtf8(name)]);
    crash();
  }
  if (result instanceof ThrownRuntimeErrorError && result.error.kind === RuntimeErrorErrorKind.Alloc)
    throw new ThrownPackError(PackError.OutOfMemory);
  if (!(result instanceof ThrownRuntimeErrorError)) unreachable();
  const err: RuntimeErrorError = result.error;
  outputErr(errorErrNameName(err), "failed to run {} script", [asUtf8(name)]);
  crash();
}

/**
 * Returns true if a `name` or `version` could move the tarball's filename outside the destination
 * directory.
 */
function hasUnsafeTarballFilenamePart(value: Bytes): boolean {
  const iterator = split(value, letters("/"));
  let found: boolean = false;
  for (let component = iterator.iteratorNext(); component !== null; component = iterator.iteratorNext()) {
    if (isText(component, ".") || isText(component, "..")) {
      found = true;
      break;
    }
  }
  return found || containsAny(value, letters("\\:\u0000"));
}

/** `version` as the registry gets it (`v1.0.0` is `1.0.0`). `null` if it is not one complete semver version. */
export function publishedVersion(version: Bytes): Bytes | null {
  const parsed = VersionType.parseExact(SlicedString.init(version, version));
  if (parsed === null) return null;
  const printed = formatted(f => parsed.fmt(version).fmt(f));
  // A number that does not print as written has a leading zero or did not fit.
  const version2 = trim(version, WHITESPACE_CHARS);
  if (version2.length < printed.length) return null;
  const at = version2.length - printed.length;
  const prefix = version2.subarray(0, at);
  const version3 = version2.subarray(at);
  return isText(version3, printed) && !prefix.some(x => isAsciiDigit(x)) ? version3 : null;
}

/** Returns the tarball path and the length of the directory the caller creates (0 for `--filename`). */
function tarballDestination(
  packDestination: Bytes,
  packFilename: Bytes,
  absWorkspacePath: Bytes,
  tarballName: TarballNameFormatter,
): [Pinned<GenericPath<Pinned<HeapBackend>>>, usize] {
  if (packFilename.length !== 0) return [GenericPath.fromU8(packFilename), 0];
  const dest = pinned(GenericPath.resolve([absWorkspacePath, packDestination]));
  const dirLen = zStrLen(dest.asSlice());
  dest.pushFmt(displayed(tarballName));
  if (zStrLen(dest.asSlice()) >= MAX_PATH_BYTES) {
    const dir = withoutTrailingSep(dest.asSlice().subarray(0, dirLen));
    errGeneric('archive destination name too long: "{}/{}"', [asUtf8(dir), displayed(tarballName)]);
    crash();
  }
  return [dest, dirLen];
}

export function fmtTarballFilename(packageName: Bytes, packageVersion: Bytes, style: TarballNameStyle): TarballNameFormatter {
  return new TarballNameFormatter(packageName, packageVersion, style);
}

export const enum TarballNameStyle {
  Normalize,
  Raw,
}

export class TarballNameFormatter implements Value {
  constructor(
    readonly packageName: Bytes,
    readonly packageVersion: Bytes,
    readonly style: TarballNameStyle,
  ) {}

  fmt(f: Formatter): true | null {
    let name = this.packageName;
    if (this.style === TarballNameStyle.Normalize && name[0] === ch("@")) {
      name = name.subarray(1);
      const parts = splitOnceChar(name, ch("/"));
      if (parts !== null) {
        const [scope, unscoped] = parts;
        f.add(`${asUtf8(scope)}-`);
        name = unscoped;
      }
    }
    f.add(`${asUtf8(name)}-${asUtf8(this.packageVersion)}.tgz`);
    return true;
  }
}

/**
 * The temporary file that `openTarball` created. A failed pack can exit from many places, so an
 * exit callback removes the file.
 */
const UNFINISHED_TARBALL: Gc<Ref<Tmpfile<Pinned<GenericPath<Pinned<HeapBackend>>>, Fd> | null>> = new Ref<Tmpfile<
  Pinned<GenericPath<Pinned<HeapBackend>>>,
  Fd
> | null>(newMutex_OptionTmpfileGenericPathHeapBackendU8StyleFalseFd(null));

function removeUnfinishedTarball(): void {
  "use inline";
  takeLock();
  const old = UNFINISHED_TARBALL.value;
  if (old !== null) dropTmpfileGenericPathHeapBackendU8StyleFalseFd(old);
  UNFINISHED_TARBALL.value = null as Tmpfile<Pinned<GenericPath<Pinned<HeapBackend>>>, Fd> | null;
}

/**
 * Creates a temporary file next to the destination, which `finishTarball` renames over it. If
 * this returns `null`, the tarball stays in memory until `writeTarballInPlace` writes it.
 */
function openTarball(absTarballDest: Bytes, isTypedFilename: boolean): Fd | null {
  const result = caught(() => lstat(absTarballDest), ThrownSysErrorError);
  let mode: u32;
  if (result instanceof ThrownSysErrorError) {
    mode = 438;
  } else {
    const stat = pinned(result.copy());
    const kind = kindFromMode(stat.stMode);
    done2: {
      if (kind === FileKind.File) {
        const result = failureOf(() => access(absTarballDest, W_OK), ThrownSysErrorError);
        if (!(result instanceof ThrownSysErrorError)) {
          mode = stat.stMode & 0x1ff;
          break done2;
        }
      }
      if (kind === FileKind.SymLink && !isTypedFilename) {
        // A symlink at the name Bun chose for the tarball is replaced. A symlink that
        // `--filename` names is written through instead.
        mode = 438;
      } else {
        // Anything else, such as a FIFO, a device or a read-only file, is not replaced.
        return null;
      }
    }
  }
  const nameBuf = zeros(64);
  const name = unfailing(() => FileSystem.tmpname(letters("tmp"), nameBuf, fastRandom()), ThrownSystemErrno);
  const tmp = pinned(GenericPath.fromU8(absTarballDest));
  tmp.setBasename(UNFINISHED_TARBALL_PREFIX);
  tmp.extendFromSlice(name);
  let tmp2: Tmpfile<Pinned<GenericPath<Pinned<HeapBackend>>>, Fd> | null;
  try {
    tmp2 = Tmpfile.open(fdCwd(), tmp, WRONLY | CREAT | EXCL | O_CLOEXEC, mode);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    tmp2 = null;
  }
  if (tmp2 === null) return null;
  let tmp2Lives = true;
  try {
    const fd = borrow(tmp2.file.value).handle;
    tmp2Lives = false;
    takeLock();
    const old = UNFINISHED_TARBALL.value;
    if (old !== null) dropTmpfileGenericPathHeapBackendU8StyleFalseFd(old);
    UNFINISHED_TARBALL.value = tmp2;
    addExitCallback(removeUnfinishedTarball);
    return fd;
  } finally {
    if (tmp2Lives) dropTmpfileGenericPathHeapBackendU8StyleFalseFd(tmp2!);
  }
}

function finishTarball(absTarballDest: Bytes, isTypedFilename: boolean): void {
  takeLock();
  const tmp = UNFINISHED_TARBALL.value;
  UNFINISHED_TARBALL.value = null as Tmpfile<Pinned<GenericPath<Pinned<HeapBackend>>>, Fd> | null;
  if (tmp === null) return;
  // Windows cannot rename the file while it is open.
  const tmp3 = tmp.close(ownDrop);
  let tmp2Lives = true;
  try {
    let result: true | ThrownSysErrorError;
    try {
      const name = tmp3.name;
      rename((name !== null ? name.asSlice() : null)!, absTarballDest);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      result = e;
    }
    if (!(result instanceof ThrownSysErrorError)) {
      tmp2Lives = false;
      tmp3.keep(ownDrop);
      return;
    }
    // A file that is a mount point, or another user's file in a sticky directory, cannot be
    // replaced but can still be written to.
    let tarballBytes: Pinned<Buf> | ThrownSysErrorError;
    try {
      const name = tmp3.name;
      tarballBytes = SysFileFile.readFromFd(fdCwd(), (name !== null ? name.asSlice() : null)!);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      tarballBytes = e;
    }
    // What follows can exit.
    tmp2Lives = false;
    tmp3.drop();
    if (!(tarballBytes instanceof ThrownSysErrorError)) {
      writeTarballInPlace(absTarballDest, tarballBytes.bytes(), isTypedFilename);
      return;
    }
    const err = tarballBytes.error;
    failWriteTarball(err, absTarballDest);
  } finally {
    if (tmp2Lives) tmp3.drop();
  }
  unreachable();
}

function failWriteTarball(err: Pinned<SysErrorError>, absTarballDest: Bytes): never {
  "use cold";
  errSys(err, 'failed to write tarball "{}"', [asUtf8(absTarballDest)]);
  crash();
}

function writeTarballInPlace(absTarballDest: Bytes, tarballBytes: Bytes, isTypedFilename: boolean): void {
  const follow = isTypedFilename ? 0 : NOFOLLOW;
  let file: Pinned<SysFileFile>;
  try {
    file = SysFileFile.openat(fdCwd(), absTarballDest, WRONLY | CREAT | TRUNC | O_CLOEXEC | follow, 438);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    errSys(e.error, 'failed to open tarball file destination: "{}"', [asUtf8(absTarballDest)]);
    crash();
  }
  let resultLives = true;
  try {
    let result: true | ThrownSysErrorError;
    try {
      file.writeAll(tarballBytes);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      result = e;
    }
    if (result instanceof ThrownSysErrorError) {
      const err = result.error;
      // Windows cannot delete the file while it is open.
      resultLives = false;
      file.drop();
      // A `--filename` that is a symlink or a device is not ours to delete.
      const result2 = caught(() => lstat(absTarballDest), ThrownSysErrorError);
      if (!(result2 instanceof ThrownSysErrorError) && kindFromMode(result2.stMode) === FileKind.File) {
        failureOf(() => unlink(absTarballDest), ThrownSysErrorError);
      }
      failWriteTarball(err, absTarballDest);
    }
    return;
  } finally {
    if (resultLives) file.drop();
  }
}

function archiveWriteFailed(err: TarErrorError): never {
  "use cold";
  errGeneric("failed to write tarball: {}", [formatted(f => errorFmt(err, f))]);
  crash();
}

/** Returns how much was taken, which stops at the size in the entry's header. */
function writeArchiveData(writer: Pinned<WriterWriter<Pinned<EncoderMutFn>>>, data: Bytes): usize {
  const writerData = writer.data(data);
  let e: ThrownTarErrorError;
  if (writerData instanceof ThrownTarErrorError) {
    e = writerData;
    archiveWriteFailed(e.error);
  }
  return writerData;
}

function statPackageJson(rootDir: Pinned<Dir>): Stat {
  let result: Pinned<Stat>;
  try {
    result = fstatat(rootDir.fd, zStrFromSliceWithNul(letters("package.json\u0000")));
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    outputErr(errorErrNameName(errorFromSysErrorError(e.error)), "failed to stat package.json");
    crash();
  }
  return result.moved();
}

function archivePackageJson(
  ctx: Pinned<Context>,
  writer: Pinned<WriterWriter<Pinned<EncoderMutFn>>>,
  rootDir: Pinned<Dir>,
  editedPackageJson: Bytes,
): void {
  const stat = pinned(statPackageJson(rootDir));
  // '1985-10-26T08:15:00.000Z'
  // https://github.com/npm/cli/blob/ec105f400281a5bfd17885de1ea3d54d0c231b27/node_modules/pacote/lib/util/tar-create-options.js#L28
  let e: ThrownTarErrorError;
  const result = writer.header(
    new TarWriterFile(
      /* path */ letters("package/package.json"),
      /* size */ u64(editedPackageJson.length),
      /* perm */ stat.stMode,
      /* mtime */ 0x1dc09d84n,
    ),
  );
  if (result instanceof ThrownTarErrorError) {
    e = result;
    archiveWriteFailed(e.error);
  }
  const more = writeArchiveData(writer, editedPackageJson);
  ctx.stats = ctx.stats.withUnpackedSize(ctx.stats.unpackedSize + more);
}

function addArchiveEntry(
  ctx: Pinned<Context>,
  file: Fd,
  stat: Pinned<Stat>,
  filename: Bytes,
  readBuf2: Bytes,
  writer: Pinned<WriterWriter<Pinned<EncoderMutFn>>>,
  bins: Lasting<BinInfo[]>,
  edited: Bytes | null,
): void {
  const pathname = pinned(concat(letters("package/"), filename));
  let perm: u32 = stat.stMode;
  // https://github.com/npm/cli/blob/ec105f400281a5bfd17885de1ea3d54d0c231b27/node_modules/pacote/lib/util/tar-create-options.js#L20
  if (isPackageBin(bins, filename)) perm = (perm | 73) >>> 0;
  // '1985-10-26T08:15:00.000Z'
  // https://github.com/npm/cli/blob/ec105f400281a5bfd17885de1ea3d54d0c231b27/node_modules/pacote/lib/util/tar-create-options.js#L28
  let e: ThrownTarErrorError;
  const result = writer.header(
    new TarWriterFile(pathname.bytes(), edited !== null ? u64(edited.length) : wrapU64(stat.stSize), perm, /* mtime */ 0x1dc09d84n),
  );
  if (result instanceof ThrownTarErrorError) {
    e = result;
    archiveWriteFailed(e.error);
  }
  if (edited !== null) {
    const more = writeArchiveData(writer, edited);
    ctx.stats = ctx.stats.withUnpackedSize(ctx.stats.unpackedSize + more);
    return;
  }
  let written: usize = 0;
  for (;;) {
    const read2 = caught(() => sysRead(file, readBuf2), ThrownSysErrorError);
    if (!(read2 instanceof ThrownSysErrorError) && read2 === 0) break;
    if (read2 instanceof ThrownSysErrorError) {
      if (!(read2 instanceof ThrownSysErrorError)) unreachable();
      const err = read2.error;
      failFile(errorFromSysErrorError(err), "read", filename);
    }
    const read: usize = read2;
    // The size of each write reaches the compressor, so it is part of what keeps the bytes stable.
    const count = Math.trunc((read + 0x2000 - 1) / 0x2000);
    for (let i = 0; i < count; i++) {
      const chunk = readBuf2.subarray(i * 0x2000, Math.min(i * 0x2000 + 0x2000, read));
      const more = writeArchiveData(writer, chunk);
      written += more;
    }
  }
  ctx.stats = ctx.stats.withUnpackedSize(ctx.stats.unpackedSize + written);
  // The writer drops bytes past the size in the header, and pads an entry that is too short with
  // zeros, so a file that shrank has to be caught here.
  if (i64(written) < stat.stSize) {
    errGeneric('file shrank while packing: "{}"', [formatted(f => escapeControlCharsFmt_BStr(filename, f))]);
    crash();
  }
}

/** What replaces a `workspace:` or `catalog:` specifier in the tarball's package.json. */
export const enum SubstitutionKind {
  /**
   * For `workspace:^`, `workspace:~` and `workspace:*`: the workspace's current version with
   * that prefix.
   */
  WorkspaceVersion,
  /** `workspace:@acme/core@*` (alias), `workspace:../core`, or `workspace:1.x` on a workspace. */
  WorkspaceRangeOrDirectory,
  Catalog,
}
export type Substitution =
  | { readonly kind: SubstitutionKind.WorkspaceVersion; readonly value: string }
  | { readonly kind: SubstitutionKind.WorkspaceRangeOrDirectory; readonly value: Bytes }
  | { readonly kind: SubstitutionKind.Catalog; readonly value: Bytes };

export function substitutionForSpec(spec: Bytes): Substitution | null {
  const spec2 = trimLiteral(spec);
  const range = withoutPrefixIfPossibleComptime(spec2, letters("workspace:"));
  if (range !== null) {
    return range.length === 1 && range[0] === ch("^")
      ? { kind: SubstitutionKind.WorkspaceVersion, value: "^" }
      : range.length === 1 && range[0] === ch("~")
        ? { kind: SubstitutionKind.WorkspaceVersion, value: "~" }
        : range.length === 1 && range[0] === ch("*")
          ? { kind: SubstitutionKind.WorkspaceVersion, value: "" }
          : { kind: SubstitutionKind.WorkspaceRangeOrDirectory, value: range };
  }
  const catalogName = withoutPrefixIfPossibleComptime(spec2, letters("catalog:"));
  if (catalogName === null) return null;
  return { kind: SubstitutionKind.Catalog, value: trim(catalogName, WHITESPACE_CHARS) };
}

/** On failure, `Err` says which protocol couldn't be resolved and why. */
export function substitutionPublished(self: Substitution, manifests: WorkspaceManifests, packageDir: Bytes, dependencyName: Bytes): Buf {
  switch (self.kind) {
    case SubstitutionKind.WorkspaceVersion: {
      const prefix = self.value;
      const version = manifests.workspaceVersion(dependencyName);
      if (version !== null) {
        return Buf.ofText(`${prefix}${displayed(version)}`);
      }
      throw new ThrownStrAndString([
        "workspace",
        `"${asUtf8(manifests.rootPackageJsonPath)}" has no workspace named "${asUtf8(dependencyName)}", or its package.json has no version`,
      ]);
    }
    case SubstitutionKind.WorkspaceRangeOrDirectory: {
      const spec = self.value;
      let result: Pinned<Buf>;
      try {
        result = publishSpecForWorkspaceRangeOrDirectory(manifests, packageDir, dependencyName, spec);
      } catch (e) {
        if (!(e instanceof ThrownString)) throw e;
        throw new ThrownStrAndString(["workspace", e.error]);
      }
      return result.moved();
    }
    case SubstitutionKind.Catalog: {
      const catalogName = self.value;
      const spec = manifests.catalogVersion(catalogName, dependencyName);
      if (spec === null) throw new ThrownStrAndString(["catalog", "no matching catalog dependency"]);
      // As in `bun install`, a catalog entry may be a `workspace:` spec but not another
      // `catalog:` spec.
      const found = substitutionForSpec(spec);
      if (found === null) return Buf.of(spec);
      if (found !== null && found.kind === SubstitutionKind.Catalog)
        throw new ThrownStrAndString(["catalog", "catalog entry refers to another catalog"]);
      return substitutionPublished(found, manifests, packageDir, dependencyName);
    }
  }
}

/** Section order is the order errors get reported in. */
export function forEachDependency(packageJson: Expr, f: (a: Bytes, b: Pinned<Property>) => void): void {
  for (const group of FOR_EACH_DEPENDENCY_TABLE) {
    const section = packageJson.get(group.prop);
    if (section === null) continue;
    const data = section.data;
    if (data.kind !== DataKind.EObject) continue;
    const dependencies = data.value;
    for (const dependency of vecSliceMut(storeRefAsPtr<EObject>(dependencies)!.properties)) f(group.prop, dependency);
  }
}

/** Packages without such specs must pack whatever state the rest of the workspace is in. */
function needsWorkspaceManifests(packageJson: Expr): boolean {
  let needed: boolean = false;
  forEachDependency(packageJson, (given, dependency) => {
    const expr = dependency.value;
    const spec = expr !== null ? expr.asUtf8StringLiteral() : null;
    needed ||= (spec !== null ? substitutionForSpec(spec) : null) !== null;
  });
  return needed;
}

/**
 * The alias is checked first, like the installer does. A directory is checked before a range,
 * because only a directory has a version.
 */
function publishSpecForWorkspaceRangeOrDirectory(
  manifests: WorkspaceManifests,
  packageDir: Bytes,
  dependencyName: Bytes,
  spec: Bytes,
): Buf {
  const alias = splitWorkspaceAlias(spec);
  const bytes = alias !== null ? (manifests.hasWorkspace(alias[0]) ? alias : null) : null;
  if (bytes !== null) {
    const [workspaceName, range] = bytes;
    const range2 = trim(range, WHITESPACE_CHARS);
    // The installer links an empty range like `*`.
    const prefix: string | null =
      range2.length === 0 || (range2.length === 1 && range2[0] === ch("*"))
        ? ""
        : range2.length === 1 && range2[0] === ch("^")
          ? "^"
          : range2.length === 1 && range2[0] === ch("~")
            ? "~"
            : null;
    if (prefix === null) return publishWorkspace_BStr(dependencyName, workspaceName, range2);
    const version = manifests.workspaceVersion(workspaceName);
    if (version === null) {
      throw new ThrownString(`workspace "${asUtf8(workspaceName)}" has no version in package.json`);
    }
    return publishWorkspace(dependencyName, workspaceName, `${prefix}${displayed(version)}`);
  }
  const workspaceName = manifests.workspaceNameAtPath(packageDir, spec);
  if (workspaceName !== null) {
    const version = manifests.workspaceVersion(workspaceName);
    if (version === null) {
      throw new ThrownString(`workspace "${asUtf8(workspaceName)}" in "${asUtf8(spec)}" has no version in package.json`);
    }
    return publishWorkspace_VersionFormatterU64(dependencyName, workspaceName, version);
  }
  if (alias === null && manifests.hasWorkspace(dependencyName)) return Buf.of(spec);
  throw new ThrownString(
    `"${asUtf8(manifests.rootPackageJsonPath)}" has no workspace named "${asUtf8(alias !== null ? alias[0] : dependencyName)}" and no workspace in the directory "${asUtf8(spec)}"`,
  );
}

/** Splits `workspace:<name>@<range>`. `<name>` may be scoped, and `../@scope/pkg` is a directory. */
function splitWorkspaceAlias(spec: Bytes): [Bytes, Bytes] | null {
  const at = immutableLastIndexOfChar(spec, ch("@"));
  if (!(at !== null && at > 0)) return null;
  const name = spec.subarray(0, at);
  const range = spec.subarray(at + 1);
  const result = caught(() => isScopedPackageName(name), ThrownPackageNameError);
  const isPackageName =
    (!(result instanceof ThrownPackageNameError) && result) ||
    (!(result instanceof ThrownPackageNameError) && !result && !containsChar(name, ch("/")));
  return isPackageName ? [name, range] : null;
}

/** The version itself under the workspace's own name, otherwise the `npm:` alias pnpm publishes too. */
function publishWorkspace(dependencyName: Bytes, workspaceName: Bytes, version: string): Buf {
  "use inline";
  if (isSame(workspaceName, dependencyName)) return Buf.ofText(version);
  return Buf.ofText(`npm:${asUtf8(workspaceName)}@${version}`);
}

/** The version itself under the workspace's own name, otherwise the `npm:` alias pnpm publishes too. */
function publishWorkspace_BStr(dependencyName: Bytes, workspaceName: Bytes, version: Bytes): Buf {
  "use inline";
  if (isSame(workspaceName, dependencyName)) return Buf.ofText(asUtf8(version));
  return Buf.ofText(`npm:${asUtf8(workspaceName)}@${asUtf8(version)}`);
}

/** The version itself under the workspace's own name, otherwise the `npm:` alias pnpm publishes too. */
function publishWorkspace_VersionFormatterU64(dependencyName: Bytes, workspaceName: Bytes, version: Pinned<VersionFormatterU64>): Buf {
  if (isSame(workspaceName, dependencyName)) return Buf.ofText(displayed(version));
  return Buf.ofText(`npm:${asUtf8(workspaceName)}@${displayed(version)}`);
}

/**
 * Replaces the `workspace:` and `catalog:` specs in `root`, which was parsed from `source`, and
 * returns the printed JSON. `bun publish` sends the edited tree to the registry.
 */
function editRootPackageJson(
  workspaceManifests: WorkspaceManifests | null,
  packageDir: Bytes,
  root: Expr,
  source: Pinned<Source>,
  indentation: Indentation,
): Bytes {
  forEachDependency(root, (dependencyGroup, dependency) => {
    const { key: name, value: spec } = dependency;
    if (!(name !== null && spec !== null)) return;
    const utf8StringLiteral = spec.asUtf8StringLiteral();
    const substitution = utf8StringLiteral !== null ? substitutionForSpec(utf8StringLiteral) : null;
    if (substitution === null) return;
    const dependencyName = name.asUtf8StringLiteral();
    if (dependencyName === null) {
      errGeneric('expected string value for dependency name in "{}"', [asUtf8(dependencyGroup)]);
      crash();
    }
    const published = caught(
      (): Pinned<Buf> => substitutionPublished(substitution, workspaceManifests!, packageDir, dependencyName),
      ThrownStrAndString,
    );
    if (published instanceof ThrownStrAndString) {
      const what = published.error[0];
      const why = published.error[1];
      errGeneric('Failed to resolve {} version for "{}" in `{}` ({}).', [what, asUtf8(dependencyName), asUtf8(dependencyGroup), why]);
      crash();
    }
    let replacement: Bytes;
    // `E.EString.init` keeps a pointer to the bytes, so they go into the pack arena.
    replacement = allocSliceCopy2(published.bytes());
    dependency.value = Expr.init(pinned(EString.init(replacement)), locDefault(), ownIntoDataStore);
  });
  const bufferWriter = pinned(BufferWriter.init());
  const contents = source.contents;
  bufferWriter.buffer.list.reserve(cowDeref_U8s(contents).length + 1);
  bufferWriter.appendNewline = endsWithText(cowDeref_U8s(contents), "\n");
  const packageJsonWriter = pinned(JsPrinterWriter.init(bufferWriter));
  const result = printJson(packageJsonWriter, root, source, new PrintJsonOptions(indentation, null, false));
  if (result instanceof ThrownJsPrinterErrorError) {
    const err = result.error;
    // shouldn't be used
    if (equalsError(err, { kind: JsPrinterErrorErrorKind.Alloc })) givenUp();
    errGeneric("failed to print edited package.json: {}", [jsPrinterErrorErrorName(err)]);
    crash();
  }
  return kept(packageJsonWriter.ctx.writtenWithoutTrailingZero());
}

/**
 * A glob pattern used to ignore or include files in the project tree.
 * Might come from .npmignore, .gitignore, or `files` in package.json
 */
class Pattern implements Value {
  constructor(
    readonly glob: Prepared<Cow<Bytes, Pinned<Buf>>>,
    readonly flags: PatternFlags,
  ) {}

  static fromUtf8(pattern: Bytes): Pattern | null {
    let flags: PatternFlags = 0;
    // Any number of leading `!` counts as one.
    let remain = trimLeadingChar(pattern, ch("!"));
    if (remain.length !== pattern.length) flags |= PATTERN_FLAGS_NEGATED;
    else flags &= ~PATTERN_FLAGS_NEGATED & 255;
    const trimmed = stripSuffix(remain, "/");
    if (trimmed !== null) {
      flags |= PATTERN_FLAGS_DIRS_ONLY;
      remain = trimmed;
    }
    const trimmed2 = stripPrefix(remain, "/");
    if (trimmed2 !== null) {
      flags |= PATTERN_FLAGS_REL_PATH;
      remain = trimmed2;
    } else {
      const index = indexOfCharUsize(remain, ch("/"));
      if (index !== null && index !== remain.length - 1) flags |= PATTERN_FLAGS_REL_PATH;
    }
    if (remain.length === 0) return null;
    // In npm and git this `!` negates and the `(` is a plain character. Side by side they would start a group.
    const x = (flags & PATTERN_FLAGS_NEGATED) !== 0;
    const negation = x && startsWithText(remain, "(") ? letters("!\\") : x ? letters("!") : NOTHING;
    return new Pattern(Prepared.newCow({ kind: CowKind.Owned, value: pinned(concat(negation, remain)) }), flags);
  }

  /** Invert a negated pattern to a positive pattern */
  asPositive(): Pattern {
    // remove the leading `!`
    const all = this.glob.getPatternCowArcConfiguredBytesBuf();
    return new Pattern(Prepared.newCow({ kind: CowKind.Borrowed, value: all.subarray(1) }), this.flags & (~PATTERN_FLAGS_NEGATED & 255));
  }
}

class IgnorePatterns implements Value {
  constructor(
    readonly list: Lasting<Pattern[]>,
    readonly kind: IgnorePatternsKind,
    readonly depth: usize,
    /** At least one of the patterns has a leading or middle slash, so a relative path is needed. */
    readonly hasRelPath: boolean,
  ) {}

  /**
   * Fatal, because otherwise the tarball would include the files that were supposed to be
   * ignored.
   */
  static ignoreFileFail(given: [Bytes, Bytes], ignoreKind: IgnorePatternsKind, action: string, err: Pinned<SysErrorError>): never {
    const [root, belowRoot] = given;
    const name = FromFrom(ignoreKind);
    const path = pinned(GenericPath.fromParts([root, belowRoot, bytesNear(name)]));
    outputErr(errorErrNameName(errorFromSysErrorError(err)), 'failed to {} {} at: "{}"', [action, name, asUtf8(path.asSlice())]);
    crash();
  }

  /** Same as git's `trimTrailingSpaces` in dir.c. For example, `foo\ ` keeps its space. */
  static trimTrailingSpaces(line: Bytes): Bytes {
    let lastSpace: usize | null = null;
    let i: usize = 0;
    while (i < line.length) {
      const c = line[i];
      if (c === ch(" ")) {
        if (lastSpace === null) lastSpace = i;
      } else if (c === ch("\\")) {
        i++;
        if (i === line.length) return line;
        lastSpace = null;
      } else {
        lastSpace = null;
      }
      i++;
    }
    if (lastSpace !== null) return line.subarray(0, lastSpace);
    return line;
  }

  /** ignore files are always ignored, don't need to worry about opening or reading twice */
  static readFromDisk(dir: Pinned<Dir>, dirPath: [Bytes, Bytes], dirDepth: usize): IgnorePatterns | null {
    let opened: [Pinned<SysFileFile>, IgnorePatternsKind] | null = null as [Pinned<SysFileFile>, IgnorePatternsKind] | null;
    let openedLives = true;
    try {
      const all: Lasting<IgnorePatternsKind[]> = [IgnorePatternsKind.Npmignore, IgnorePatternsKind.Gitignore];
      for (const kind of all) {
        const file = caught(() => dir.openFile(bytesNear(FromFrom(kind)), RDONLY, 0), ThrownSysErrorError);
        if (!(file instanceof ThrownSysErrorError)) {
          if (openedLives) {
            if (opened !== null) opened[0].drop();
          }
          opened = [file, kind];
          openedLives = true;
          break;
        }
        if (file instanceof ThrownSysErrorError) {
          const err = file.error;
          if (err.getErrno() === SystemErrno.ENOENT) continue;
        }
        if (!(file instanceof ThrownSysErrorError)) unreachable();
        const err = file.error;
        IgnorePatterns.ignoreFileFail(dirPath, kind, "open", err);
      }
      openedLives = false;
      const file = opened;
      if (file === null) return null;
      const [ignoreFile, ignoreKind] = file;
      try {
        let contents: Pinned<Buf>;
        try {
          contents = ignoreFile.readToEnd();
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          IgnorePatterns.ignoreFileFail(dirPath, ignoreKind, "read", e.error);
        }
        const patterns = pinned(new Vec<Pattern>());
        let hasRelPath: boolean = false;
        const iterator = split(withoutUtf8Bom(contents.bytes()), letters("\n"));
        for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
          // comment
          if (startsWithText(line, "#")) continue;
          const line2 = stripSuffix(line, "\r") ?? line;
          const parsed = Pattern.fromUtf8(IgnorePatterns.trimTrailingSpaces(line2));
          if (parsed === null) continue;
          hasRelPath ||= (parsed.flags & PATTERN_FLAGS_REL_PATH) !== 0;
          patterns.push(parsed);
        }
        return patterns.length !== 0 ? new IgnorePatterns(/* list */ patterns.all(), ignoreKind, dirDepth, hasRelPath) : null;
      } finally {
        ignoreFile.drop();
      }
    } finally {
      if (openedLives) {
        if (opened !== null) opened[0].drop();
      }
    }
  }
}

function FromFrom(ignorePatternsKind: IgnorePatternsKind): string {
  "use inline";
  switch (ignorePatternsKind) {
    case IgnorePatternsKind.Default:
      return "default";
    case IgnorePatternsKind.Npmignore:
      return ".npmignore";
    case IgnorePatternsKind.Gitignore:
      return ".gitignore";
    default:
      return "package.json";
  }
}

const enum IgnorePatternsKind {
  Default,
  Npmignore,
  Gitignore,
  /** Exclusion pattern in "files" field within `package.json` */
  PackageJson,
}

const enum PackListOrQueueKind {
  /** A dry run read nothing, so the sizes come from `stat`. */
  Queue,
  /** The files that were archived, and the length of the edited package.json. */
  List,
}
type PackListOrQueue =
  | { readonly kind: PackListOrQueueKind.Queue; readonly value: Pinned<PackQueue> }
  | { readonly kind: PackListOrQueueKind.List; readonly first: Pinned<Vec<PackListEntry>>; readonly second: usize };

function printArchivedFilesAndPackages(ctx: Pinned<Context>, rootDir: Pinned<Dir>, packList: PackListOrQueue): void {
  if (ctx.manager.options.logLevel === LogLevel.Silent || (ctx.manager.options.logLevel as LogLevel) === LogLevel.Quiet) return;
  const printPacked = (size: usize, path: Bytes): void => {
    const p = fmtSize(size);
    const p2 = path;
    printTintedTo(
      Destination.Stdout,
      c => `${c.r}${c.b}${c.cyan}packed${c.r} ${displayed(p)} ${formatted(f => escapeControlCharsFmt_BStr(p2, f))}\n`,
    );
  };
  if (packList.kind === PackListOrQueueKind.Queue) {
    const packQueue = packList.value;
    const size = usizeOf(wrapU64(pinned(statPackageJson(rootDir)).stSize));
    ctx.stats = ctx.stats.withUnpackedSize(ctx.stats.unpackedSize + size);
    printTo(Destination.Stdout, "\n");
    printPacked(size, letters("package.json"));
    for (let item = packQueue.removeOrNull(); item !== null; item = packQueue.removeOrNull()) {
      const path = zBoxAsBytes(item.path);
      let stat2: Pinned<Stat>;
      try {
        stat2 = fstatat(rootDir.fd, zBoxAsZstr(item.path));
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        failFile(errorFromSysErrorError(e.error), "stat", path);
      }
      const size = usizeOf(wrapU64(stat2.stSize));
      ctx.stats = ctx.stats.withUnpackedSize(ctx.stats.unpackedSize + size);
      printPacked(size, path);
    }
  } else {
    const { first: packList2, second: packageJsonLen } = packList;
    printTo(Destination.Stdout, "\n");
    printPacked(packageJsonLen, letters("package.json"));
    for (const entry of packList2.all()) printPacked(entry.size, zBoxAsBytes(entry.subpath));
  }
  for (const dep of ctx.bundledDeps.all()) {
    const p = dep.name;
    printTintedTo(Destination.Stdout, c => `${c.r}${c.b}${c.green}bundled${c.r} ${formatted(f => escapeControlCharsFmt_BStr(p, f))}\n`);
  }
  flush();
}

/**
 * Some files are always packed, even if they are explicitly ignored or not
 * included in package.json "files".
 */
function isUnconditionallyIncludedFile(filename: Bytes): boolean {
  // THIS IS SPELLED DIFFERENTLY
  return (
    filename.length > 5 &&
    (stringsEql(filename, letters("package.json")) ||
      isSpecialFileOrVariant(filename, letters("LICENSE")) ||
      isSpecialFileOrVariant(filename, letters("LICENCE")) ||
      isSpecialFileOrVariant(filename, letters("README")))
  );
}

function stringsEql(a: Bytes, b: Bytes): boolean {
  return isSame(a, b);
}

/** `name` itself, or `name` with an extension. */
function isSpecialFileOrVariant(filename: Bytes, name: Bytes): boolean {
  "use inline";
  const at = name.length;
  if (at > filename.length) return false;
  const stem = filename.subarray(0, at);
  const extension = filename.subarray(at);
  return stringsEql(stem, name) && (extension.length === 0 || (extension.length > 1 && extension[0] === ch(".")));
}

function tarballEntryKind(kind: FileKind): TarballEntryKind {
  return kind as int;
}

export function readTarball(tarballPath: Bytes): Tarball {
  const tarballFile = caught((): Pinned<SysFileFile> => openFile(tarballPath, internalBitFlagsDefault()), ThrownSysErrorError);
  if (tarballFile instanceof ThrownSysErrorError) {
    const err = tarballFile.error;
    throw new ThrownBindgenError(
      jsHeapError(`failed to open tarball file "${asUtf8(tarballPath)}": ${runtimeErrorErrorName(errorFromSysErrorError(err))}`),
    );
  }
  let tarballFileLives = true;
  try {
    const tarball = caught((): Pinned<Buf> => tarballFile.readToEnd(), ThrownSysErrorError);
    if (tarball instanceof ThrownSysErrorError) {
      const err = tarball.error;
      throw new ThrownBindgenError(
        jsHeapError(`failed to read tarball contents "${asUtf8(tarballPath)}": ${runtimeErrorErrorName(errorFromSysErrorError(err))}`),
      );
    }
    tarballFileLives = false;
    tarballFile.drop();
    const sha1Digest = zeros(20);
    let sha1 = sha1Init();
    sha1 = sha1Update(sha1, tarball.bytes());
    sha1 = sha1Final(sha1, sha1Digest);
    const shasumStr = CoreString.createFormat(bytesToHexLowerString(sha1Digest));
    const sha512Digest = zeros(64);
    let sha512 = sha512Init();
    sha512 = sha512Update(sha512, tarball.bytes());
    sha512 = sha512Final(sha512, sha512Digest);
    const integrity = pinned(encodeAlloc(sha512Digest));
    const entries = pinned(new Vec<Pinned<TarballEntry>>());
    const memory = openMemory(tarball.bytes(), Dialect.General);
    let e: ThrownTarErrorError;
    if (memory instanceof ThrownTarErrorError) {
      e = memory;
      const formatter = new Formatter();
      errorFmt(e.error, formatter);
      throw new ThrownBindgenError(jsHeapError(`failed to read tarball: ${formatter.text}`));
    }
    const readBuf2 = pinned(new Buf());
    for (;;) {
      const nextEntry = memory.nextEntry();
      if (!(nextEntry instanceof ThrownTarErrorError) && nextEntry === null) break;
      if (!(!(nextEntry instanceof ThrownTarErrorError) && nextEntry !== null)) {
        if (!(nextEntry instanceof ThrownTarErrorError)) unreachable();
        const err = nextEntry.error;
        throw new ThrownBindgenError(jsHeapError(`failed to read archive header: ${formatted(f => errorFmt(err, f))}`));
      }
      const pathname = cloneUtf8(cowDeref_U8s(handleOom(displayPath(nextEntry))));
      const kind = nextEntry.kind();
      const size = usizeOf(wrapU64(nextEntry.size));
      const entry2 = pinned(new TarballEntry(pathname, tarballEntryKind(kind), nextEntry.perm(), /* contents */ null));
      if (kind === FileKind.File) {
        const data = memory.readData(size, readBuf2);
        if (data instanceof ThrownTarErrorError) {
          const err = data.error;
          const pathnameUtf8 = entry2.pathname.toUtf8();
          throw new ThrownBindgenError(
            jsHeapError(`failed to read archive entry "${asUtf8(utf8BytesSlice(pathnameUtf8))}": ${formatted(f => errorFmt(err, f))}`),
          );
        }
        entry2.contents = cloneUtf8(readBuf2.bytes());
        readBuf2.length = 0;
      }
      entries.push(entry2);
    }
    return new Tarball(entries, /* size */ tarball.length, shasumStr, integrity);
  } finally {
    if (tarballFileLives) tarballFile.drop();
  }
}

export class ThrownPackError {
  constructor(readonly error: PackError) {}
}

export class OfPackQueueItem {
  static lt(self: PackQueueItem, other: PackQueueItem): boolean {
    "use inline";
    return self.lt(other);
  }

  static le(self: PackQueueItem, other: PackQueueItem): boolean {
    "use inline";
    return self.le(other);
  }
}
