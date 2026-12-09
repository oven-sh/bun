"use on demand";
import { Buf, concat, stripSuffix, zeros } from "../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesNear,
  bytesOf,
  endsWith,
  endsWithText,
  isSame,
  isText,
  kept,
  startsWith,
  startsWithText,
} from "../../rust/bytes.ts";
import { Ref, caught, failsWith, failureOf, isSomeAnd, unfailing, unreachable } from "../../rust/core.ts";
import { displayed, eqIgnoreAsciiCase } from "../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../rust/highway.ts";
import { type Aim, Ptr, ToItem, aim, aimed, boxed } from "../../rust/pointers.ts";
import { Vec, madeTimes, pinned, vecOf } from "../../rust/vec.ts";
import { bitOf, ch, letters, subarray, u64, wrapU64 } from "dough";
import { PARSE_TABLE_6, bunResolverInitPackageManager, bunResolverParseDependency } from "../ahead.ts";
import { type JsonTape, type PropertyJSON, jsonValueAsStr } from "../ast/e.ts";
import { ErrorKind as AstErrorErrorKind } from "../ast/error.ts";
import {
  ImportKind,
  Kind0,
  LOC_EMPTY,
  Level,
  Log,
  MetadataKind,
  Msg,
  RANGE_NONE,
  Range,
  Source,
  importKindIsCommonJs,
  importKindIsEntryPoint,
  importKindIsFromCss,
  kindShouldPrint,
  locDefault,
  rangeData,
} from "../ast/index.ts";
import { SideEffects as LoaderSideEffects } from "../ast/loader.ts";
import { Target, targetIsBun } from "../ast/target.ts";
import {
  type IndexType,
  ItemStatus,
  NOT_FOUND,
  Result as BunAllocResult,
  SEP,
  SEP_STR,
  UNASSIGNED,
  indexTypeIndex,
} from "../bun-alloc/index.ts";
import { boundedArrayAlignedAppend, boundedArrayAlignedDefault } from "../bun-core/bounded-array.ts";
import { ErrorTag, ThrownErrorError } from "../bun-core/error.ts";
import { DISABLE_AUTO_JS_TO_TS_IN_NODE_MODULES, STORE_FILE_DESCRIPTORS, TRACING, WATCH_DIRECTORIES } from "../bun-core/feature-flags.ts";
import { quote } from "../bun-core/fmt.ts";
import { SetForScope2, concatInto, intoRaw } from "../bun-core/global.ts";
import { replaceChar } from "../bun-core/index.ts";
import {
  contains,
  containsChar,
  immutableIndexOfChar,
  immutableLastIndexOfChar,
  indexOf,
  indexOfAny,
  isNpmPackageName,
  lastIndexOf,
} from "../bun-core/string/immutable.ts";
import { type CoreString, utf8BytesSlice } from "../bun-core/string/index.ts";
import { FD_INVALID, type Fd, MAX_PATH_BYTES, fdCwd, fdIsValid, zStrIsEmpty, zStrLen, zStrNulTerminate } from "../bun-core/util.ts";
import { ArrayHashMap, AutoContext, type StringArrayHashMap, StringHashMap } from "../collections/array-hash-map.ts";
import { OfBytes3 } from "../common/manuals.ts";
import { ThrownNameTooLong, ThrownOverflowError, ThrownParseDataURLError } from "../common/records.ts";
import { IS_TYPESCRIPT_PATH_TABLE, RESOLVE_PACKAGE_AMONG_TABLE, REWRITTEN_FILE_EXTENSIONS_TABLE } from "../common/tables.ts";
import type { Loader } from "../dotenv/env-loader.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import { Category } from "../http-types/mime-type.ts";
import {
  type AutoInstaller,
  BEHAVIOR_PROD,
  type Behavior,
  type Dependency,
  DependencyVersion,
  DependencyVersionTag,
  EnqueueResultKind,
  INVALID_PACKAGE_ID,
  PreinstallState,
  type Resolution as InstallTypesResolverHooksResolution,
} from "../install-types/resolver-hooks.ts";
import type { BSSMapInner } from "../model/alloc.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { __AssertStr } from "../model/const-format/pmr.ts";
import { topLevelDir as coreTopLevelDir } from "../model/core.ts";
import { BoundedArrayAligned } from "../model/core/bounded-array.ts";
import { Successors } from "../model/core/iter/sources/successors.ts";
import { Split } from "../model/core/slice/iter.ts";
import { init } from "../model/core/util.ts";
import { type Timer, timerRead, timerReset, timerStart } from "../model/perf/system-timer.ts";
import { isRemoved } from "../model/removable-features/state.ts";
import { leavesOutside } from "../model/resolver/compiled-program.ts";
import { slotPtrAt } from "../model/resolver/dir-info.ts";
import { DirEntry } from "../model/resolver/fs-full.ts";
import { bustDirCacheIn, resolveAndAutoInstall } from "../model/resolver/resolver.ts";
import { guard as scopeguardGuard } from "../model/scopeguard.ts";
import { LocalKey } from "../model/std/thread/local.ts";
import { BuiltInModuleKind, ModuleType } from "../options-types/bundle-enums.ts";
import { GlobalCache, globalCacheCanUse, globalCacheIsEnabled } from "../options-types/global-cache.ts";
import { isBunStandaloneFilePath } from "../options-types/index.ts";
import { FACTORY, FRAGMENT, ImportSource, MemberListKind, Pragma, Runtime } from "../options-types/jsx.ts";
import { OfflineMode } from "../options-types/offline-mode.ts";
import {
  NODE_MODULES_NEEDLE,
  ParentEqual,
  Path,
  ancestors,
  basename,
  bunPathsComponents,
  dirname as pathsDirname,
  extension,
  hasTrailingSep,
  isAbsolute,
  isFullyQualified,
  isPackagePath,
  isPackagePathNotAbsolute,
  isParentOrEqual,
  isSep,
  root,
  toNative,
  withoutLeadingSep,
  withoutTrailingSep,
} from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import { type HeapBackend, StackBackend } from "../paths/path-backend.ts";
import { fromPortableRooted } from "../paths/portable.ts";
import { BackRef } from "../ptr/index.ts";
import { Alias, exposeInternalsEnabled } from "../resolve-builtins/hardcoded-module.ts";
import {
  ExtensionSearch,
  HowNamed,
  type PackageLookup,
  PackageLookupKind,
  compareSourcePaths,
  isRelativeSpecifier,
} from "./compiled-program.ts";
import { DataURL } from "./data-url.ts";
import {
  DirInfo,
  FLAGS_HasNodeModules,
  FLAGS_InsideNodeModules,
  FLAGS_IsNodeModules,
  dirInfoRefFromRaw,
  dirInfoRefFromSlot,
  flagsSetPresent,
  hashMapInstance,
  putSlot,
} from "./dir-info.ts";
import {
  ErrorKind as ResolverErrorErrorKind,
  ThrownResolverErrorError,
  equalsError,
  errorFrom,
  errorFromSysErrorError,
  errorName,
  viaSysError,
} from "./error.ts";
import { type Entry, EntryKind, type EntryLookup, FilenameStoreAppender, dirEntryIsStaleFor, joinDirEntry } from "./fs.ts";
import {
  CacheSet,
  type EntriesOption,
  EntriesOptionKind,
  FileSystem,
  type RealFS,
  dirnameStoreAppendParts,
  dirnameStoreAppendSlice,
  dirnameStoreInstance,
  entriesMapGetOrPut,
  entriesMapInner,
  entriesMapMarkNotFound,
  entriesMapPut,
  entriesOptionDir,
  entriesOptionEntries,
  entriesOptionLookup,
  filenameStoreAppendSlice,
  filenameStoreInstance,
  fsReadFileAndClose,
  getValueOfEntriesOption,
} from "./index.ts";
import { map } from "./node-fallbacks.ts";
import { type BundleOptions, ExtOrder, Packages } from "./options.ts";
import {
  ESModule,
  type ExportsMap,
  IncludeDependencies,
  IncludeScripts,
  Package,
  PackageJSON,
  type Resolution as ResolverPackageJsonResolution,
  type SideEffects as ResolverPackageJsonSideEffects,
  SideEffectsKind,
  Status,
  sideEffectsHasSideEffects,
} from "./package-json.ts";
import {
  DebugLogs,
  DirEntryResolveQueueItem,
  ExternalKind,
  FlushMode,
  IndentedResolver,
  LoadResult,
  MatchResult,
  type MatchStatus,
  MatchStatusKind,
  PathPair,
  RESULT_FLAGS_IS_EXTERNAL,
  RESULT_FLAGS_IS_STANDALONE_MODULE,
  Result as ResolverResultResult,
  type ResultFlags,
  type ResultUnion,
  ResultUnionKind,
  internalBitFlagsDefault,
  matchStatusIsSuccess,
  resultFlagsEmitDecoratorMetadata,
  resultFlagsExperimentalDecorators,
  resultFlagsIsExternal,
  resultFlagsIsFromNodeModules,
  resultFlagsIsStandaloneModule,
  resultFlagsSetEmitDecoratorMetadata,
  resultFlagsSetExperimentalDecorators,
  resultFlagsSetExternalKind,
  resultFlagsSetIsFromNodeModules,
  resultFlagsSetUseDefineForClassFields,
} from "./result.ts";
import type { StandaloneModuleGraph } from "./standalone-module-graph.ts";
import { TSConfigJSON } from "./tsconfig-json.ts";
import { type SemverStringString, SlicedString, builderStringHash, stringInit, stringSlice } from "../semver/index.ts";
import { OpenDirOptions } from "../sys/dir.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import {
  DIRECTORY,
  O_CLOEXEC,
  RDONLY,
  close,
  directoryExistsAt,
  iterateDir,
  open,
  openDirForIteration,
  typedSpelling,
} from "../sys/index.ts";
import { GuardedBy, GuardedBy2 } from "../threading/guarded.ts";
import { Mutex, mutexGuardDrop } from "../threading/mutex.ts";
import { Feature, runBodyOfEither } from "../trim/removable-features/index.ts";
import type { WatcherImplWatcher } from "../watcher/watcher.ts";

let BUFS_HERE: PerThread<Pinned<LocalKey<Pinned<Bufs> | null>> | null> = null;

function BUFS(): Pinned<LocalKey<Pinned<Bufs> | null>> {
  return (BUFS_HERE ??= pinned(new LocalKey<Pinned<Bufs> | null>(__RUST_STD_INTERNAL_INIT())));
}

class ToExtensionOrderOfResolver extends Ptr<ExtOrder> {
  constructor(private readonly it: Resolver) {
    super();
  }

  get(): ExtOrder {
    return this.it.extensionOrder;
  }

  set(x: ExtOrder): void {
    this.it.extensionOrder = x;
  }
}

export class ToLogOfResolver extends Ptr<Log> {
  constructor(private readonly it: Resolver) {
    super();
  }

  get(): Log {
    return this.it.log;
  }

  set(x: Log): void {
    this.it.log = x;
  }
}

export class ToPreferModuleFieldOfResolver extends Ptr<boolean> {
  constructor(private readonly it: Resolver) {
    super();
  }

  get(): boolean {
    return this.it.preferModuleField;
  }

  set(x: boolean): void {
    this.it.preferModuleField = x;
  }
}

function __RUST_STD_INTERNAL_INIT(): Pinned<Bufs> | null {
  return null;
}

function pathContainsNodeModulesFolder(path: Bytes): boolean {
  return contains(path, NODE_MODULES_NEEDLE);
}

const CONCAT_STR: string = "node_modules/";

/**
 * `open(path, O_DIRECTORY|O_RDONLY|O_CLOEXEC[|O_NOFOLLOW])`.
 * `opts.iterate` is a no-op on POSIX (just an open mode hint).
 */
function openDirAbsoluteZ(path: Bytes, opts: OpenDirOptions): Fd {
  const nofollow = opts.noFollow ? 0x20000 : 0;
  return viaSysError(() => open(path, DIRECTORY | O_CLOEXEC | RDONLY | nofollow, 0));
}

function fdClose(self: Fd): void {
  "use inline";
  failureOf(() => close(self), ThrownSysErrorError);
}

const FD_ZERO: Fd = FD_INVALID;

const VALUES_MODULE_TYPE_FROM_EXT: [ModuleType, ModuleType, ModuleType, ModuleType] = [
  ModuleType.Esm,
  ModuleType.Esm,
  ModuleType.Cjs,
  ModuleType.Cjs,
];

function moduletypefromextGet(key: Bytes): ModuleType | null {
  "use inline";
  const all: Lasting<ModuleType[]> = [
    VALUES_MODULE_TYPE_FROM_EXT[0],
    VALUES_MODULE_TYPE_FROM_EXT[1],
    VALUES_MODULE_TYPE_FROM_EXT[2],
    VALUES_MODULE_TYPE_FROM_EXT[3],
  ];
  const at = moduletypefromextKeyIndex(key);
  return at < 4 ? all[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function moduletypefromextKeyIndex(key: Bytes): u32 {
  "use inline";
  if (key.length === 4) {
    if (isText(key, ".cjs")) return 2;
    if (isText(key, ".cts")) return 3;
    if (isText(key, ".mjs")) return 0;
    if (isText(key, ".mts")) return 1;
    return 0xffffffff;
  }
  return 0xffffffff;
}

/**
 * A temporary threadlocal buffer with a lifetime more than the current
 * function call.
 *
 * These used to be individual `threadlocal var x: bun.PathBuffer = undefined`
 * declarations. On Windows each `PathBuffer` is 96 KB (vs 4 KB on POSIX) and
 * PE/COFF has no TLS-BSS, so 25 of them here cost ~2.5 MB of raw zeros in
 * bun.exe and in every thread's TLS block. Grouping them behind a lazily
 * allocated pointer brings that down to 8 bytes. See `bun.ThreadlocalBuffers`.
 *
 * Experimenting with making this one struct instead of a bunch of different
 * threadlocal vars yielded no performance improvement on macOS when bundling
 * 10 copies of Three.js. Potentially revisit after https://github.com/oven-sh/bun/issues/2716
 */
class Bufs implements Value {
  constructor(
    readonly extensionPath: Inline<Pinned<GenericPath<Pinned<StackBackend<4096>>>>>,
    readonly tsconfigMatchFullBuf: Inline<Pinned<GenericPath<Pinned<StackBackend<4097>>>>>,
    readonly tsconfigMatchFullBuf3: Bytes,
    readonly esmSubpath: Inline<Bytes, 512>,
    readonly esmAbsolutePackagePath: Inline<Pinned<GenericPath<Pinned<StackBackend<4097>>>>>,
    readonly esmAbsolutePackagePathJoined: Inline<Pinned<GenericPath<Pinned<StackBackend<4097>>>>>,
    readonly dirEntryPathsToResolve: Lasting<(Pinned<DirEntryResolveQueueItem> | null)[]>,
    readonly openDirs: Inline<Lasting<i32[]>, 256>,
    readonly resolveWithoutRemapping: Inline<Pinned<GenericPath<Pinned<StackBackend<4097>>>>>,
    readonly index: Inline<Pinned<GenericPath<Pinned<StackBackend<4097>>>>>,
    readonly dirInfoUncachedFilename: Inline<Pinned<GenericPath<Pinned<StackBackend<4097>>>>>,
    readonly dirInfoUncachedPath: Bytes,
    readonly relativeAbsPath: Inline<Pinned<GenericPath<Pinned<StackBackend<4097>>>>>,
    readonly loadAsFileOrDirectoryViaTsconfigBasePath: Inline<Pinned<GenericPath<Pinned<StackBackend<4097>>>>>,
    readonly nodeModulesCheck: Inline<Pinned<GenericPath<Pinned<StackBackend<4097>>>>>,
    readonly fieldAbsPath: Inline<Pinned<GenericPath<Pinned<StackBackend<4097>>>>>,
    readonly tsconfigPathAbs: Inline<Pinned<GenericPath<Pinned<StackBackend<4097>>>>>,
    readonly remapPath: Inline<Pinned<GenericPath<Pinned<StackBackend<4097>>>>>,
    readonly loadAsFile: Inline<Pinned<GenericPath<Pinned<StackBackend<4096>>>>>,
    readonly remapPathTrailingSlash: Inline<Pinned<GenericPath<Pinned<StackBackend<4096>>>>>,
    readonly absToRel: Inline<Pinned<GenericPath<Pinned<StackBackend<4096>>>>>,
  ) {}
}

function bufsStorageGet(): Pinned<Bufs> | null {
  "use inline";
  const localkey = BUFS();
  return (localkey.value ??= boxed<Pinned<Bufs> | null>(
    new Bufs(
      /* extensionPath */ new GenericPath<Pinned<StackBackend<4096>>>(new StackBackend<4096>(zeros(4096)), 0),
      /* tsconfigMatchFullBuf */ new GenericPath<Pinned<StackBackend<4097>>>(new StackBackend<4097>(zeros(4097)), 0),
      /* tsconfigMatchFullBuf3 */ zeros(4096),
      /* esmSubpath */ new Uint8Array(512),
      /* esmAbsolutePackagePath */ new GenericPath<Pinned<StackBackend<4097>>>(new StackBackend<4097>(zeros(4097)), 0),
      /* esmAbsolutePackagePathJoined */ new GenericPath<Pinned<StackBackend<4097>>>(new StackBackend<4097>(zeros(4097)), 0),
      /* dirEntryPathsToResolve */ madeTimes<Pinned<DirEntryResolveQueueItem> | null>(256, () => null),
      /* openDirs */ new Array<i32>(256).fill(0),
      /* resolveWithoutRemapping */ new GenericPath<Pinned<StackBackend<4097>>>(new StackBackend<4097>(zeros(4097)), 0),
      /* index */ new GenericPath<Pinned<StackBackend<4097>>>(new StackBackend<4097>(zeros(4097)), 0),
      /* dirInfoUncachedFilename */ new GenericPath<Pinned<StackBackend<4097>>>(new StackBackend<4097>(zeros(4097)), 0),
      /* dirInfoUncachedPath */ zeros(4096),
      /* relativeAbsPath */ new GenericPath<Pinned<StackBackend<4097>>>(new StackBackend<4097>(zeros(4097)), 0),
      /* loadAsFileOrDirectoryViaTsconfigBasePath */ new GenericPath<Pinned<StackBackend<4097>>>(new StackBackend<4097>(zeros(4097)), 0),
      /* nodeModulesCheck */ new GenericPath<Pinned<StackBackend<4097>>>(new StackBackend<4097>(zeros(4097)), 0),
      /* fieldAbsPath */ new GenericPath<Pinned<StackBackend<4097>>>(new StackBackend<4097>(zeros(4097)), 0),
      /* tsconfigPathAbs */ new GenericPath<Pinned<StackBackend<4097>>>(new StackBackend<4097>(zeros(4097)), 0),
      /* remapPath */ new GenericPath<Pinned<StackBackend<4097>>>(new StackBackend<4097>(zeros(4097)), 0),
      /* loadAsFile */ new GenericPath<Pinned<StackBackend<4096>>>(new StackBackend<4096>(zeros(4096)), 0),
      /* remapPathTrailingSlash */ new GenericPath<Pinned<StackBackend<4096>>>(new StackBackend<4096>(zeros(4096)), 0),
      /* absToRel */ new GenericPath<Pinned<StackBackend<4096>>>(new StackBackend<4096>(zeros(4096)), 0),
    ),
  ).value);
}

/** `x/` is not tried with an extension. On Windows that takes `x\`. */
function endsWithSep(parts: Lasting<Bytes[]>): boolean {
  let last: Bytes | null = null;
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    if (part.length !== 0) {
      last = part;
      break;
    }
  }
  return last !== null && endsWith(last, RESOLVE_PACKAGE_AMONG_TABLE);
}

/** `Path.resolve`, but `x/` (`x\` on Windows) keeps its separator if only empty parts follow. */
export function resolveKeepingSep(parts: Lasting<Bytes[]>): GenericPath<Pinned<HeapBackend>> {
  "use inline";
  const path = pinned(GenericPath.resolve(parts));
  if (endsWithSep(parts)) path.pushTrailingSepHeapBackend();
  return path.moved();
}

/** `resolveKeepingSep` against the working directory. */
function absPathIn(
  path: Pinned<GenericPath<Pinned<StackBackend<4097>>>>,
  parts: Lasting<Bytes[]>,
): Pinned<GenericPath<Pinned<StackBackend<4097>>>> | null {
  path.clear_2();
  if (parts.length === 0) return null;
  if (!isFullyQualified(parts[0])) {
    if (failsWith(() => path.set(coreTopLevelDir()), ThrownNameTooLong)) return null;
  }
  if (failsWith(() => path.resolveInPlaceStackBackend(parts), ThrownNameTooLong)) return null;
  if (endsWithSep(parts)) {
    if (failsWith(() => path.pushTrailingSep(), ThrownNameTooLong)) return null;
  }
  return path;
}

function withSuffixIn(path: Pinned<GenericPath<Pinned<StackBackend<4096>>>>, name: Bytes, suffix: Bytes): Bytes | null {
  if (failsWith(() => path.set(name), ThrownNameTooLong)) return null;
  if (failsWith(() => path.extendFromSliceStackBackend(suffix), ThrownNameTooLong)) return null;
  return path.asSlice();
}

/** The path that `specifier` spells. As in Node, `import` takes a URL, where `\` is `/` after the name of the package, and `require` takes a path. */
export function pathOfSpecifier(specifier: Bytes, kind: ImportKind): Cow<Bytes, Pinned<Buf>> {
  if (importKindIsCommonJs(kind) || importKindIsEntryPoint(kind)) return { kind: CowKind.Borrowed, value: specifier };
  const portableRooted = fromPortableRooted(specifier);
  if (portableRooted.kind === CowKind.Owned) {
    const path = portableRooted.value;
    if (
      importKindIsFromCss(kind) ||
      startsWithText(specifier, "..\\") ||
      isSomeAnd(Package.parseName(specifier), name => !containsChar(name, ch("\\")))
    ) {
      return { kind: CowKind.Owned, value: path };
    }
  }
  return { kind: CowKind.Borrowed, value: specifier };
}

export const enum WrittenIn {
  Code,
  BrowserField,
  ImportsField,
}

/** What follows `node_modules/`. `a\b` is no package, so this is the only way to it. */
export function pathInNodeModules(specifier: Bytes, kind: ImportKind, writtenIn: WrittenIn): Cow<Bytes, Pinned<Buf>> {
  if (writtenIn !== WrittenIn.Code || !(importKindIsCommonJs(kind) || importKindIsEntryPoint(kind))) return fromPortableRooted(specifier);
  return { kind: CowKind.Borrowed, value: specifier };
}

/** TypeScript reads `\` as `/` in what it appends to `baseUrl` and `paths`. An entry point is not its to read. */
function pathForTsconfig(text: Bytes, asWritten: boolean): Cow<Bytes, Pinned<Buf>> {
  if (asWritten) return { kind: CowKind.Borrowed, value: text };
  return replaceChar(text, ch("\\"), ch("/"));
}

const RESOLVER_MUTEX: Pinned<Mutex> = Mutex.new();

const BIN_FOLDERS: Pinned<GuardedBy<Pinned<BoundedArrayAligned<Bytes, 128>>, never>> = GuardedBy.new<
  Pinned<BoundedArrayAligned<Bytes, 128>>,
  never
>(pinned(BoundedArrayAligned.new<Bytes, 128>(128)));

export class Resolver {
  constructor(
    readonly opts: Inline<Pinned<BundleOptions>>,
    public fs: Pinned<FileSystem> | null,
    public log: Log,
    /**
     * NOTE: saved/restored across nested resolves.
     * Stored as a `Copy` enum tag (no self-reference) and resolved on demand
     * via `extensionOrder` / `options::BundleOptions.extOrderSlice`.
     */
    public extensionOrder: ExtOrder,
    public timer: Timer,
    public careAboutBinFolder: boolean,
    public careAboutScripts: boolean,
    /**
     * Read the "browser" field in package.json files?
     * For Bun's runtime, we don't.
     */
    public careAboutBrowserField: boolean,
    public debugLogs: Pinned<DebugLogs> | null,
    public elapsed: u64,
    public watcher: Pinned<WatcherImplWatcher> | null,
    readonly caches: Inline<Pinned<CacheSet>>,
    public generation: u16,
    /**
     * Auto-install backend. `bunInstall::PackageManager` implements
     * `AutoInstaller`; the resolver only sees the trait object so it stays
     * below `bunInstall` in the dep graph. `null` until the auto-install
     * path is first reached: `getPackageManager` then initializes the
     * singleton through the link-time `__bun_resolver_init_package_manager`
     * factory and caches the pointer here. A failed init (e.g. unreadable
     * top-level directory) is returned as an error and leaves this `null`.
     */
    public packageManager: AutoInstaller | null,
    public envLoader: Pinned<Loader> | null,
    public storeFd: boolean,
    public standaloneModuleGraph: StandaloneModuleGraph | null,
    /** `Resolver.pass_over_outfile` */
    public outfileOfBuild: Bytes | null,
    public mutex: Pinned<Mutex>,
    /**
     * This cache maps a directory path to information about that directory and
     * all parent directories. When interacting with this structure, make sure
     * to validate your keys with `Resolver.assertValidCacheKey`
     */
    public dirCache: Pinned<BSSMapInner<Pinned<DirInfo>>> | null,
    /**
     * This is set to false for the runtime. The runtime should choose "main"
     * over "module" in package.json
     */
    public preferModuleField: boolean,
    /**
     * This is an array of paths to resolve against. Used for passing an
     * object '{ paths: string[] }' to `require` and `resolve`; This field
     * is overwritten while the resolution happens.
     *
     * When this is null, it is as if it is set to `&.{ path.dirname(referrer) }`.
     */
    public customDirPaths: Lasting<CoreString[]> | null,
    /** The importer is a file that the executable loaded from disk, so files on disk take precedence over compiled ones. */
    public resolvesForCodeFromDisk: boolean,
    /** Folders of packages that such importers requested by name: second instances of compiled packages. */
    readonly packagesOfCodeFromDisk: Inline<Pinned<Vec<Bytes>>>,
    /** Why "exports" or "imports" led to no file: the first time since this was last `null`. */
    public esmFailure: Status | null,
  ) {}

  become(other: Resolver): void {
    this.opts.become(other.opts);
    this.fs = other.fs;
    this.log = other.log;
    this.extensionOrder = other.extensionOrder;
    this.timer = other.timer;
    this.careAboutBinFolder = other.careAboutBinFolder;
    this.careAboutScripts = other.careAboutScripts;
    this.careAboutBrowserField = other.careAboutBrowserField;
    this.debugLogs = other.debugLogs;
    this.elapsed = other.elapsed;
    this.watcher = other.watcher;
    this.caches.become(other.caches);
    this.generation = other.generation;
    this.packageManager = other.packageManager;
    this.envLoader = other.envLoader;
    this.storeFd = other.storeFd;
    this.standaloneModuleGraph = other.standaloneModuleGraph;
    this.outfileOfBuild = other.outfileOfBuild;
    this.mutex = other.mutex;
    this.dirCache = other.dirCache;
    this.preferModuleField = other.preferModuleField;
    this.customDirPaths = other.customDirPaths;
    this.resolvesForCodeFromDisk = other.resolvesForCodeFromDisk;
    this.packagesOfCodeFromDisk.become(other.packagesOfCodeFromDisk);
    this.esmFailure = other.esmFailure;
  }

  moved(): Resolver {
    return new Resolver(
      this.opts.moved(),
      this.fs,
      this.log,
      this.extensionOrder,
      this.timer,
      this.careAboutBinFolder,
      this.careAboutScripts,
      this.careAboutBrowserField,
      this.debugLogs,
      this.elapsed,
      this.watcher,
      this.caches.moved(),
      this.generation,
      this.packageManager,
      this.envLoader,
      this.storeFd,
      this.standaloneModuleGraph,
      this.outfileOfBuild,
      this.mutex,
      this.dirCache,
      this.preferModuleField,
      this.customDirPaths,
      this.resolvesForCodeFromDisk,
      this.packagesOfCodeFromDisk.moved(),
      this.esmFailure,
    );
  }

  hasDebugLogsDebugLogs(): Pinned<DebugLogs> | null {
    return this.debugLogs;
  }

  /**
   * Per-worker constructor — replaces the bundler's prior bitwise
   * copy-from-`from` for the resolver
   * portion. Every `Copy` / raw-pointer field is copied from `from`; the
   * `watcher` is cloned, and the per-worker `caches` (which drop the
   * `Json` cache's `MimallocArena`) and `debugLogs`/`timer` are freshly
   * constructed so nothing the parent owns is aliased into the worker.
   *
   * `opts` and `log` are supplied by the caller (the worker projects a
   * fresh `BundleOptions` subset and arena-allocates its own `Log`).
   */
  static forWorker(from: Resolver, log: Log, opts: Pinned<BundleOptions>): Resolver {
    opts.tsconfigOverrideJson = from.opts.tsconfigOverrideJson;
    // `DebugLogs` owns Vecs — per-worker fresh.
    // Transient per-resolve scratch (only set for `require(..., {paths})`);
    // never carried across worker init.
    const fs = from.fs;
    const timer = unfailing(() => timerStart(), ThrownErrorError);
    return new Resolver(
      opts.moved(),
      fs,
      log,
      /* extensionOrder */ ExtOrder.DefaultDefault,
      timer,
      from.careAboutBinFolder,
      from.careAboutScripts,
      from.careAboutBrowserField,
      /* debugLogs */ null,
      /* elapsed */ 0n,
      from.watcher,
      CacheSet.init(),
      from.generation,
      from.packageManager,
      from.envLoader,
      from.storeFd,
      from.standaloneModuleGraph,
      from.outfileOfBuild,
      from.mutex,
      from.dirCache,
      from.preferModuleField,
      /* customDirPaths */ null,
      /* resolvesForCodeFromDisk */ false,
      /* packagesOfCodeFromDisk */ new Vec<Bytes>(),
      /* esmFailure */ null,
    );
  }

  /** Shared borrow of the inner `RealFS`. See `fsRef`. */
  rfsRef(): Pinned<RealFS> {
    return this.fs!.fs;
  }

  /**
   * Raw-pointer projection to the inner `RealFS` (`this.fs.fs`).
   *
   * NOTE (Stacked Borrows): derived directly from the raw `*mut
   * FileSystem` field via `addr_of_mut!` so the resulting `*mut RealFS`
   * carries SharedReadWrite provenance — later `fsRef()` (Shared) or
   * short-lived `&mut *self.fs()` retags do NOT invalidate it. Callers
   * re-borrow `&mut *self.rfs_ptr()` per use; do not bind a `&mut RealFS`
   * across another `fs()` deref.
   */
  rfsPtr(): Pinned<RealFS> | null {
    return this.fs!.fs;
  }

  /**
   * NOTE (Stacked Borrows): returns RAW `*mut` (see `fs()` note). BACKREF
   * — owner (Transpiler/BundleV2) outlives the Resolver; worker clones share
   * the same Log under the resolver mutex. Caller `unsafe { &mut *r.log() }`
   * at each use site; do not bind the projected `&mut Log` across another
   * `log()` deref.
   */
  getLog(): Log | null {
    return this.log;
  }

  /**
   * Temporarily redirect `this.log` to `log`, returning a guard that
   * restores the previous pointer on drop.
   *
   * Takes a raw `*mut Self` (not `&mut self`) so the stored slot pointer
   * carries SharedReadWrite provenance and stays valid under Stacked
   * Borrows when the caller subsequently reborrows the resolver
   * (`readDirInfo` etc.) before the guard drops.
   */
  static scopedLog(self_: Resolver | null, log: Log): ResolverLogScope {
    "use inline";
    const prev = self_!.log;
    self_!.log = log;
    return new ResolverLogScope(new ToLogOfResolver(self_!), prev);
  }

  /**
   * Shared-borrow of the resolver's `Log` for read-only inspection
   * (e.g. `log.level`). Preferred over `unsafe { &*self.log() }`.
   */
  logRef(): Log {
    return this.log;
  }

  /**
   * Unique-borrow of the resolver's `Log` for `add_*_fmt` / `addMsg`.
   *
   * Centralizes the per-site `unsafe { &mut *self.log() }` retag. `&mut
   * self` rules out two coexisting `&mut Log` from the SAME `Resolver`;
   * cross-clone aliasing (worker copies share the owner's `Log`) is
   * guarded by the resolver `mutex` — same invariant the open-coded sites
   * already relied on.
   *
   * Sites that need `&mut Log` while holding a disjoint `&mut this.<field>`
   * (`flushDebugLogs` ↔ `this.debugLogs`, `parseTsconfig` ↔
   * `self.caches.json`) cannot route through `&mut self` and continue to
   * narrow-retag via the raw `log()` accessor.
   */
  logMut(): Log {
    return this.log;
  }

  /**
   * Lazily initializing
   * `PackageManager.initWithRuntime` here directly would
   * be a `bun_resolver → bun_install` cycle, so the lazy init is
   * dispatched through `__bun_resolver_init_package_manager`, a factory that performs
   * `HTTPThread.init` + `PackageManager.initWithRuntime` and returns the
   * process-static singleton as a `dyn AutoInstaller`. Reached from
   * the auto-install path (`loadNodeModules` global-cache block) when
   * `usePackageManager` is `true`. Errs (without caching, but sticky
   * inside the factory) when the one-time init fails, e.g. the top-level
   * directory was deleted or is unreadable — callers surface that as a
   * resolve failure rather than panicking.
   */
  getPackageManager(): AutoInstaller | null {
    "use inline";
    const topLevelDir = this.fs!.topLevelDir();
    return resolverGetPackageManagerFor(this, topLevelDir);
  }

  /**
   * Safe accessor for the optional `AutoInstaller` back-reference.
   *
   * Single `unsafe` deref site for the `package_manager:
   * Option<NonNull<dyn AutoInstaller>>` field. The pointee is the
   * process-static `PackageManager` singleton (set via
   * `getPackageManager` /
   * `__bun_resolver_init_package_manager`), so it strictly outlives the
   * resolver. `&mut self` ensures the returned `&mut dyn AutoInstaller` is
   * the only live reference for its lifetime.
   */
  autoInstaller(): AutoInstaller | null {
    "use inline";
    const packageManager = this.packageManager;
    if (packageManager !== null) return packageManager;
    return null;
  }

  /** The project's package.json is parsed before the first bare import creates the manager. */
  parseDependency(
    name: SemverStringString,
    nameHash: u64,
    version: Bytes,
    sliced: SlicedString,
    log: Log | null,
    isProject: boolean,
  ): DependencyVersion | null {
    const pm = this.autoInstaller();
    if (pm !== null && isProject) return pm.parseDependency(name, nameHash, version, sliced, log);
    if (!(pm !== null && isProject) && isRemoved(Feature.Install)) return bunResolverParseDependency(name, nameHash, version, sliced, log);
    // `bun run --filter` (Tools) calls this too: the parser is removed only with both.
    return bunResolverParseDependency(name, nameHash, version, sliced, log);
  }

  /**
   * Safe read-only accessor for the optional `DotEnv::Loader` back-reference.
   *
   * Single `unsafe` deref site for the `envLoader: Option<NonNull<_>>`
   * field. The pointee is the Transpiler-owned loader (set from
   * `transpiler.env`) and strictly outlives the resolver. Only called once
   * resolution has begun (after `runEnvLoader()`), so no `&mut Loader` is
   * live concurrently — see the field comment for why this is *not* stored
   * as `Option<&'a Loader>`.
   */
  getEnvLoader(): Pinned<Loader> | null {
    return this.envLoader;
  }

  usePackageManager(): boolean {
    "use inline";
    // TODO: make this configurable. the rationale for disabling
    // auto-install in standalone mode is that such executable must either:
    //
    // - bundle the dependency itself. dynamic `require`/`import` could be
    //   changed to bundle potential dependencies specified in package.json
    //
    // - want to load the user's node_modules, which is what currently happens.
    //
    // auto install, as of writing, is also quite buggy and untested, it always
    // installs the latest version regardless of a user's package.json or specifier.
    // in addition to being not fully stable, it is completely unexpected to invoke
    // a package manager after bundling an executable. if enough people run into
    // this, we could implement point 1
    if (this.standaloneModuleGraph !== null || isRemoved(Feature.Install)) return false;
    return globalCacheIsEnabled(this.opts.globalCache);
  }

  static init1(log: Log, fs: Pinned<FileSystem> | null, opts: Pinned<BundleOptions>): Resolver {
    // resolver_Mutex_loaded check elided; static is const-inited in Rust.
    const careAboutBrowserField = opts.target === Target.Browser;
    // allocator dropped
    // Route through the per-monomorphization singleton so this field and
    // `DirInfo.getParent()` / `getEnclosingBrowserScope()` share storage.
    const dirCache = hashMapInstance();
    const init = pinned(CacheSet.init());
    const timer = unfailing(() => timerStart(), ThrownErrorError);
    return new Resolver(
      opts.moved(),
      fs,
      log,
      /* extensionOrder */ ExtOrder.DefaultDefault,
      timer,
      /* careAboutBinFolder */ false,
      /* careAboutScripts */ false,
      careAboutBrowserField,
      /* debugLogs */ null,
      /* elapsed */ 0n,
      /* watcher */ null,
      /* caches */ init.moved(),
      /* generation */ 0,
      /* packageManager */ null,
      /* envLoader */ null,
      /* storeFd */ false,
      /* standaloneModuleGraph */ null,
      /* outfileOfBuild */ null,
      RESOLVER_MUTEX,
      dirCache,
      /* preferModuleField */ true,
      /* customDirPaths */ null,
      /* resolvesForCodeFromDisk */ false,
      /* packagesOfCodeFromDisk */ new Vec<Bytes>(),
      /* esmFailure */ null,
    );
  }

  isExternalPattern(importPath: Bytes): boolean {
    if (this.opts.packages === Packages.External && isPackagePath(importPath)) return true;
    return this.matchesUserExternalPattern(importPath);
  }

  /**
   * True iff `importPath` matches a user-supplied `--external` wildcard
   * pattern. Does NOT consider `packages = external`; use
   * `isExternalPattern` for the combined check.
   */
  matchesUserExternalPattern(importPath: Bytes): boolean {
    for (const pattern of this.opts.external.patterns.all()) {
      if (
        importPath.length >= pattern.prefix.length + pattern.suffix.length &&
        startsWith(importPath, pattern.prefix) &&
        endsWith(importPath, pattern.suffix)
      )
        return true;
    }
    return false;
  }

  /**
   * Resolves `importPath` via the enclosing tsconfig's `paths`. Returns
   * the `MatchResult` iff a key matches AND the mapped target exists on
   * disk. Used to let path-aliased local files win over `packages=external`
   * without breaking catch-all `"*"` paths entries that only cover ambient
   * type stubs.
   */
  resolveViaTsconfigPaths(sourceDir: Bytes, importPath: Bytes, kind: ImportKind, out: Pinned<MatchResult>): MatchStatus {
    if (sourceDir.length === 0) return { kind: MatchStatusKind.NotFound };
    if (!isAbsolute(sourceDir)) return { kind: MatchStatusKind.NotFound };
    let result: BackRef<Pinned<DirInfo>, Pinned<DirInfo>> | null | undefined;
    try {
      result = this.dirInfoCached(sourceDir);
    } catch (e) {
      if (!(e instanceof ThrownResolverErrorError)) throw e;
      result = undefined;
    }
    const dirInfo = result !== undefined ? result : null;
    if (dirInfo === null) return { kind: MatchStatusKind.NotFound };
    const tsconfig = this.enclosingTsconfigJson(dirInfo.get<Pinned<DirInfo>>());
    if (tsconfig === null) return { kind: MatchStatusKind.NotFound };
    const tsConfigRef = tsconfig;
    const x = tsConfigRef.kind === TSConfigRefKind.OfDirectory ? tsConfigRef.value : tsConfigRef.value;
    if (x.paths.count() === 0) return { kind: MatchStatusKind.NotFound };
    const tsConfigRef2 = tsconfig;
    const x2 = tsConfigRef2.kind === TSConfigRefKind.OfDirectory ? tsConfigRef2.value : tsConfigRef2.value;
    return this.matchTsconfigPaths(x2, importPath, kind, importKindIsEntryPoint(kind), out);
  }

  /** The enclosing tsconfig's `paths` lead from `importPath` to a file on disk. */
  isNamedByTsconfig(sourceDir: Bytes, importPath: Bytes, kind: ImportKind): boolean {
    return matchStatusIsSuccess(this.resolveViaTsconfigPaths(sourceDir, importPath, kind, pinned(MatchResult.default())));
  }

  flushDebugLogs(flushMode: FlushMode): void {
    // NOTE: capture `log` before partially borrowing `this.debugLogs`
    // so the method call doesn't conflict with the field borrow (`log()`
    // derefs the raw `*mut Log` and is lifetime-decoupled from `&self`).
    const log = this.getLog()!;
    const debug = this.debugLogs;
    if (debug !== null) {
      // NOTE: only consume `what`/`notes` inside
      // the arm that actually emits, so the success-at-non-verbose path touches
      // nothing. `add_range_debug_with_notes`/`add_verbose_with_notes` take
      // `&'static [u8]`; bypass them and build the `Msg` directly so the Log owns
      // the `what` buffer via `Data.text: Cow.Owned` (no `Box.leak`, PORTING.md
      // §Forbidden). The `shouldPrint` gate mirrors the bypassed wrappers.
      if (flushMode === FlushMode.Fail) {
        if (kindShouldPrint(Kind0.Debug, log.level)) {
          const what = pinned(debug.what.taken());
          const notes = debug.notes.taken().all();
          const data = rangeData(null, new Range(locDefault(), 0), what);
          log.addMsg(new Msg(Kind0.Debug, data, { kind: MetadataKind.Build }, notes, /* redactSensitiveInformation */ false));
        }
      } else if (log.level <= 0) {
        if (kindShouldPrint(Kind0.Verbose, log.level)) {
          const what = pinned(debug.what.taken());
          const notes = debug.notes.taken().all();
          const data = rangeData(null, new Range(LOC_EMPTY, 0), what);
          log.addMsg(new Msg(Kind0.Verbose, data, { kind: MetadataKind.Build }, notes, /* redactSensitiveInformation */ false));
        }
      }
    }
  }

  /** The module of the executable that `specifier` names from `sourceDir`, found as `bun run` finds a file: as spelled, with each extension, then the main file or the index file of a directory. */
  resolveEmbeddedModule(sourceDir: Bytes, specifier: Bytes, kind: ImportKind): Bytes | null {
    const search = new ExtensionSearch(this.opts.extOrderSlice(this.extensionOrder), this.opts.extraCjsExtensions, (extension, path) =>
      rewrittenFileExtensions(extension, () => pathContainsNodeModulesFolder(path)),
    );
    const standaloneModuleGraph = this.standaloneModuleGraph;
    if (standaloneModuleGraph === null) return null;
    return standaloneModuleGraph.resolveModule(sourceDir, cowDeref_U8s(pathOfSpecifier(specifier, kind)), isRequire(kind), search);
  }

  /** The module of the executable that a bare `specifier` names from `sourceDir`: an entry point, by the name of its package. */
  resolveEmbeddedPackage(sourceDir: Bytes, specifier: Bytes, kind: ImportKind): PackageLookup {
    const search = new ExtensionSearch(this.opts.extOrderSlice(this.extensionOrder), this.opts.extraCjsExtensions, (extension, path) =>
      rewrittenFileExtensions(extension, () => pathContainsNodeModulesFolder(path)),
    );
    const graph = this.standaloneModuleGraph;
    if (graph === null) return { kind: PackageLookupKind.Unknown };
    return graph.resolvePackage(sourceDir, specifier, isRequire(kind), search);
  }

  /** What the executable holds under `importPath` for whoever looks from `sourceDir`. */
  lookInExecutable(sourceDir: Bytes, importPath: Bytes, kind: ImportKind): PackageLookup {
    const graph = this.standaloneModuleGraph;
    if (graph === null) return { kind: PackageLookupKind.Unknown };
    if (this.resolvesForCodeFromDisk && !isBunStandaloneFilePath(sourceDir) && !isBunStandaloneFilePath(importPath)) {
      return { kind: PackageLookupKind.Unknown };
    }
    const program = graph.compiledProgram();
    let followed: Bytes | null;
    if (program !== null) {
      const publicRoot = graph.basePublicPathWithDefaultSuffix();
      // A path that the program has from `__filename` is of the build machine.
      const knownToProgram = program.publicPathOfSource(publicRoot, sourceDir);
      followed = program.findNameThatBuildFollowed(
        publicRoot,
        knownToProgram !== null ? knownToProgram.bytes() : sourceDir,
        importPath,
        isRequire(kind),
      );
    } else {
      followed = null;
    }
    if (followed !== null && this.customDirPaths === null) return { kind: PackageLookupKind.Found, value: followed };
    const graphProgram = graph.compiledProgram();
    if (graphProgram !== null) {
      const publicRoot = graph.basePublicPathWithDefaultSuffix();
      if (leavesOutside(graphProgram, sourceDir, importPath) || graphProgram.looksForPackageFromDisk(publicRoot, sourceDir, importPath)) {
        return { kind: PackageLookupKind.Unknown };
      }
    }
    const fileName = this.resolveEmbeddedModule(sourceDir, importPath, kind);
    const found: PackageLookup =
      fileName !== null ? { kind: PackageLookupKind.Found, value: fileName } : this.resolveEmbeddedPackage(sourceDir, importPath, kind);
    if (found.kind === PackageLookupKind.Unknown && containsChar(importPath, ch("\\"))) {
      // The disk does not answer to `a\b` for what the executable holds as `a/b`. A compiled program does as `bun run`.
      const fileName = this.resolveEmbeddedModule(sourceDir, importPath, ImportKind.Dynamic);
      const converted: PackageLookup =
        fileName !== null
          ? { kind: PackageLookupKind.Found, value: fileName }
          : this.resolveEmbeddedPackage(sourceDir, importPath, ImportKind.Dynamic);
      if (converted.kind === PackageLookupKind.Found && graph.compiledProgram() !== null) return { kind: PackageLookupKind.Hidden };
      return converted;
    }
    return found;
  }

  /**
   * Whether an importer from disk gets `path` from disk although it is compiled: if it belongs to a package that such importers request by name.
   * Code from disk may not load any other compiled file.
   */
  findsSecondInstance(sourceDir: Bytes, importPath: Bytes, path: Bytes): boolean {
    if (!this.resolvesForCodeFromDisk) return false;
    const folder = installedPackageFolder(path);
    if (folder === null) return false;
    if (this.packagesOfCodeFromDisk.all().some(x => isSame(x, folder))) return true;
    const isOwnFile = startsWith(sourceDir, folder) || isSame(sourceDir, folder.subarray(0, folder.length - 1));
    if (isOwnFile || !isPackagePath(importPath)) return false;
    this.packagesOfCodeFromDisk.push(kept(folder));
    return true;
  }

  /**
   * `bun run` looks for a relative name beside the importer, and no folder on disk is known to stand for that of a file of the executable.
   * With `--aot-allow-code-from-disk` the build has written down where its root lay.
   */
  looksInExecutableAlone(sourceDir: Bytes, importPath: Bytes): boolean {
    "use inline";
    return this.customDirPaths === null && this.looksInExecutableAloneFrom(sourceDir, importPath);
  }

  /** The same for one folder, be it the importer's or one that `require.resolve(name, { paths })` was given. */
  looksInExecutableAloneFrom(sourceDir: Bytes, importPath: Bytes): boolean {
    const graph = this.standaloneModuleGraph;
    const program = graph !== null ? graph.compiledProgram() : null;
    return (
      program !== null &&
      !program.allowsCodeFromDisk &&
      isBunStandaloneFilePath(sourceDir) &&
      isRelativeSpecifier(importPath) &&
      !leavesOutside(program, sourceDir, importPath)
    );
  }

  /**
   * The same from one of the folders that `require.resolve(name, { paths })` was given, in a compiled program.
   * `null`: the executable says nothing, and the search goes on.
   */
  lookInExecutableFromGivenFolder(folder: Bytes, importPath: Bytes, kind: ImportKind): ResultUnion | null {
    const standaloneModuleGraph = this.standaloneModuleGraph;
    const isCompiled = standaloneModuleGraph !== null && standaloneModuleGraph.compiledProgram() !== null;
    if (!isCompiled) return null;
    const lookInExecutable = this.lookInExecutable(folder, importPath, kind);
    switch (lookInExecutable.kind) {
      case PackageLookupKind.Found: {
        const fileName = lookInExecutable.value;
        return { kind: ResultUnionKind.Success, value: Resolver.resultOfModuleInExecutable(fileName, kind) };
      }
      case PackageLookupKind.Hidden:
        return { kind: ResultUnionKind.NotFound };
      case PackageLookupKind.Unknown:
        return null;
    }
  }

  /** Where the disk is asked for what is looked for from `folder`. A folder of the executable stands for one on disk, as it does for a module that imports. */
  folderOnDiskOfGivenFolder(folder: Bytes): Cow<Bytes, Pinned<Buf>> {
    const standaloneModuleGraph = this.standaloneModuleGraph;
    const graph =
      standaloneModuleGraph !== null && standaloneModuleGraph.compiledProgram() !== null && isBunStandaloneFilePath(folder)
        ? standaloneModuleGraph
        : null;
    if (graph === null) return { kind: CowKind.Borrowed, value: folder };
    const rootOnDisk = graph.rootOnDisk();
    const base = rootOnDisk !== null ? rootOnDisk.bytes() : FileSystem.get().topLevelDir();
    // The deepest comes first. The root directory has no folder below the root.
    const folders = graph.directoriesOfImporter(folder, base);
    const all = folders.all();
    const bufs = folders.all();
    return { kind: CowKind.Owned, value: 0 < bufs.length ? bufs[0] : pinned(Buf.of(base)) };
  }

  static resultOfModuleInExecutable(fileName: Bytes, kind: ImportKind): ResolverResultResult {
    "use inline";
    return new ResolverResultResult(
      new PathPair(Path.init(fileName), null),
      /* jsx */ Pragma.default().moved(),
      /* packageJson */ null,
      LoaderSideEffects.HasSideEffects,
      ModuleType.Esm,
      /* dirnameFd */ FD_INVALID,
      /* fileFd */ FD_INVALID,
      RESULT_FLAGS_IS_STANDALONE_MODULE,
    );
  }

  /** The module of `CompiledProgram.resolveEntryPoint`. */
  resolveEmbeddedEntryPoint(specifier: Bytes): Bytes | null {
    const search = new ExtensionSearch(this.opts.extOrderSlice(this.extensionOrder), this.opts.extraCjsExtensions, (extension, path) =>
      rewrittenFileExtensions(extension, () => pathContainsNodeModulesFolder(path)),
    );
    const graph = this.standaloneModuleGraph;
    if (graph === null) return null;
    const publicRoot = graph.basePublicPathWithDefaultSuffix();
    const program = graph.compiledProgram();
    if (program === null) return null;
    const entryPoint = program.resolveEntryPoint(publicRoot, specifier, search);
    if (entryPoint === null) return null;
    return entryPoint.modulePath;
  }

  /** The module of `CompiledProgram.entryPointFromWorkingDirectory`. */
  resolveEmbeddedEntryPointFromWorkingDirectory(specifier: Bytes): Bytes | null {
    const graph = this.standaloneModuleGraph;
    if (graph === null) return null;
    const publicRoot = graph.basePublicPathWithDefaultSuffix();
    const program = graph.compiledProgram();
    if (program === null) return null;
    const entryPoint = program.entryPointFromWorkingDirectory(publicRoot, specifier);
    if (entryPoint === null) return null;
    return entryPoint.modulePath;
  }

  /** What an executable compiled in place holds under the path that `specifier` names from `sourceDir`: a compiled module, then a file that `--asset` gave it. */
  resolveAtSourcePath(sourceDir: Bytes, specifier: Bytes, kind: ImportKind): Bytes | null {
    const graph = this.standaloneModuleGraph;
    if (graph === null) return null;
    const program = graph.compiledProgram();
    if (!(program !== null && program.preservesSourcePaths)) return null;
    let isRelative: boolean;
    if (specifier.length >= 2 && specifier[0] === ch(".") && isSep(specifier[1])) {
      isRelative = true;
    } else {
      if (specifier.length >= 3 && specifier[0] === ch(".") && specifier[1] === ch(".") && isSep(specifier[2])) isRelative = true;
      else isRelative = false;
    }
    if (!isRelative && !isAbsolute(specifier)) return null;
    const specifier2 = cowDeref_U8s(pathOfSpecifier(specifier, kind));
    const self = pinned(resolveKeepingSep([sourceDir, specifier2]));
    const path = self.asSlice();
    const search = new ExtensionSearch(this.opts.extOrderSlice(this.extensionOrder), this.opts.extraCjsExtensions, (extension, path) =>
      rewrittenFileExtensions(extension, () => pathContainsNodeModulesFolder(path)),
    );
    const how = new HowNamed(Resolver.importPathNamesDirectory(specifier2), isRequire(kind));
    return program.resolveModuleAtSourcePath(path, how, search) ?? graph.fileAtSourcePath(path);
  }

  /** `extensionOrder` gets its value back on drop. */
  extensionOrderScope(): SetForScope2<ExtOrder> {
    "use inline";
    return SetForScope2.saving(this, this_ => new ToExtensionOrderOfResolver(this_)).moved();
  }

  resolveAndAutoInstall(sourceDir: Bytes, importPath: Bytes, kind: ImportKind, globalCache: GlobalCache): ResultUnion {
    // Only setting 'current_action' in debug mode because module resolution
    // is done very often, and has a very low crash rate.
    // Trap into an attached debugger.
    using scope = pinned(this.extensionOrderScope());
    const this_ = scope.target;
    let extOrder: ExtOrder;
    matched: {
      switch (kind) {
        case ImportKind.Url:
        case ImportKind.AtConditional:
        case ImportKind.At:
          extOrder = ExtOrder.Css;
          break matched;
        case ImportKind.EntryPointBuild:
        case ImportKind.EntryPointRun:
        case ImportKind.Stmt:
        case ImportKind.Dynamic:
          extOrder = ExtOrder.DefaultEsm;
          break matched;
      }
      if (this_.opts.extensionOrder.requiredByPackage.length !== 0 && pathContainsNodeModulesFolder(sourceDir)) {
        extOrder = ExtOrder.RequiredByPackage;
        break matched;
      }
      extOrder = ExtOrder.DefaultDefault;
    }
    this_.extensionOrder = extOrder as ExtOrder;
    if (TRACING) this_.timer = timerReset(this_.timer);
    // The tracing-elapsed accumulation fires on EVERY return path.
    const traced = pinned(
      scopeguardGuard<Resolver>(this_, this2 => {
        if (TRACING) {
          const more = timerRead(this2.timer);
          this2.elapsed = wrapU64(this2.elapsed + more);
          return;
        }
      }),
    );
    try {
      const this_ = traced.value;
      if (this_ === null) unreachable();
      if (this_.logRef().level === Level.Verbose) {
        // deinit → drop
        if (this_.debugLogs !== null) this_.debugLogs = null as Pinned<DebugLogs> | null;
        this_.debugLogs = DebugLogs.init();
      }
      if (importPath.length === 0) return { kind: ResultUnionKind.NotFound };
      if (this_.opts.markBuiltinsAsExternal) {
        if (
          startsWithText(importPath, "node:") ||
          startsWithText(importPath, "bun:") ||
          Alias.has(importPath, this_.opts.target, this_.opts.rewriteJestForTests) ||
          (startsWithText(importPath, "internal/") && exposeInternalsEnabled())
        ) {
          // Node's `--expose-internals`.
          return {
            kind: ResultUnionKind.Success,
            value: new ResolverResultResult(
              new PathPair(Path.init(importPath), null),
              /* jsx */ Pragma.default().moved(),
              /* packageJson */ null,
              LoaderSideEffects.NoSideEffectsPureData,
              ModuleType.Cjs,
              /* dirnameFd */ FD_INVALID,
              /* fileFd */ FD_INVALID,
              RESULT_FLAGS_IS_EXTERNAL,
            ),
          };
        }
      }
      // #29590: a tsconfig `paths` key can look bare (e.g. "@/*") and
      // otherwise collide with `packages=external + isPackagePath`. Try
      // the alias first, but only follow it when it actually resolves to
      // a file on disk — a catch-all `"*": ["./types/*"]` for ambient
      // .d.ts stubs must still let real bare imports stay external.
      if (
        !importKindIsEntryPoint(kind) &&
        this_.opts.packages === Packages.External &&
        isPackagePath(importPath) &&
        !this_.matchesUserExternalPattern(importPath)
      ) {
        const res = pinned(MatchResult.default());
        if (matchStatusIsSuccess(this_.resolveViaTsconfigPaths(sourceDir, importPath, kind, res))) {
          const debug = this_.debugLogs;
          if (debug !== null) debug.addNote(Buf.ofText('Resolved via tsconfig.json "paths" before applying packages=external'));
          failureOf(() => this_.flushDebugLogs(FlushMode.Success), ThrownResolverErrorError);
          return {
            kind: ResultUnionKind.Success,
            value: new ResolverResultResult(
              res.pathPair.moved(),
              this_.opts.jsx.clone(),
              res.packageJson,
              LoaderSideEffects.HasSideEffects,
              ModuleType.Unknown,
              res.dirnameFd,
              res.fileFd,
              internalBitFlagsDefault(),
            ),
          };
        }
      }
      // Certain types of URLs default to being external for convenience,
      // while these rules should not be applied to the entrypoint as it is never external (#12734)
      if (
        !importKindIsEntryPoint(kind) &&
        (this_.isExternalPattern(importPath) ||
          (importKindIsFromCss(kind) && startsWithText(importPath, "#")) ||
          startsWithText(importPath, "http://") ||
          startsWithText(importPath, "https://") ||
          startsWithText(importPath, "//"))
      ) {
        // "fill: url(#filter);"
        // "background: url(http://example.com/images/image.png);"
        // "background: url(https://example.com/images/image.png);"
        // "background: url(//example.com/images/image.png);"
        const debug = this_.debugLogs;
        if (debug !== null) debug.addNote(Buf.ofText("Marking this path as implicitly external"));
        failureOf(() => this_.flushDebugLogs(FlushMode.Success), ThrownResolverErrorError);
        return {
          kind: ResultUnionKind.Success,
          value: pinned(
            new ResolverResultResult(
              new PathPair(Path.init(importPath), null),
              /* jsx */ Pragma.default().moved(),
              /* packageJson */ null,
              LoaderSideEffects.HasSideEffects,
              !importKindIsFromCss(kind) ? ModuleType.Esm : ModuleType.Unknown,
              /* dirnameFd */ FD_INVALID,
              /* fileFd */ FD_INVALID,
              RESULT_FLAGS_IS_EXTERNAL,
            ),
          ),
        };
      }
      const result = caught(() => DataURL.parse(importPath), ThrownParseDataURLError);
      if (result instanceof ThrownParseDataURLError) {
        // Malformed data URL (e.g. "data:" with no comma). For url()
        // tokens pass it through as external like http:// above; for
        // JS imports the bundler surfaces a resolve error.
        if (importKindIsFromCss(kind)) {
          const debug = this_.debugLogs;
          if (debug !== null) debug.addNote(Buf.ofText('Marking malformed "dataurl" as external'));
          failureOf(() => this_.flushDebugLogs(FlushMode.Success), ThrownResolverErrorError);
          return {
            kind: ResultUnionKind.Success,
            value: new ResolverResultResult(
              new PathPair(Path.init(importPath), null),
              /* jsx */ Pragma.default().moved(),
              /* packageJson */ null,
              LoaderSideEffects.HasSideEffects,
              ModuleType.Unknown,
              /* dirnameFd */ FD_INVALID,
              /* fileFd */ FD_INVALID,
              RESULT_FLAGS_IS_EXTERNAL,
            ),
          };
        }
        return { kind: ResultUnionKind.Failure, value: { kind: ResolverErrorErrorKind.InvalidDataURL } };
      }
      if (result !== null) {
        const dataUrl = result;
        // "import 'data:text/javascript,console.log(123)';"
        // "@import 'data:text/css,body{background:white}';"
        const mime = dataUrl.decodeMimeType();
        const category = mime.category;
        if (category === Category.Javascript || category === Category.Css || category === Category.Json || category === Category.Text) {
          const debug = this_.debugLogs;
          if (debug !== null) debug.addNote(Buf.ofText('Putting this path in the "dataurl" namespace'));
          failureOf(() => this_.flushDebugLogs(FlushMode.Success), ThrownResolverErrorError);
          return {
            kind: ResultUnionKind.Success,
            value: new ResolverResultResult(
              new PathPair(Path.initWithNamespace(importPath, letters("dataurl")), null),
              /* jsx */ Pragma.default().moved(),
              /* packageJson */ null,
              LoaderSideEffects.HasSideEffects,
              ModuleType.Unknown,
              /* dirnameFd */ FD_INVALID,
              /* fileFd */ FD_INVALID,
              internalBitFlagsDefault(),
            ),
          };
        }
        // "background: url(data:image/png;base64,iVBORw0KGgo=);"
        const debug = this_.debugLogs;
        if (debug !== null) debug.addNote(Buf.ofText('Marking this "dataurl" as external'));
        failureOf(() => this_.flushDebugLogs(FlushMode.Success), ThrownResolverErrorError);
        return {
          kind: ResultUnionKind.Success,
          value: new ResolverResultResult(
            new PathPair(Path.initWithNamespace(importPath, letters("dataurl")), null),
            /* jsx */ Pragma.default().moved(),
            /* packageJson */ null,
            LoaderSideEffects.HasSideEffects,
            ModuleType.Unknown,
            /* dirnameFd */ FD_INVALID,
            /* fileFd */ FD_INVALID,
            RESULT_FLAGS_IS_EXTERNAL,
          ),
        };
      }
      // When using `bun build --compile`, module resolution is never
      // relative to our special /$bunfs/ directory.
      //
      // It's always relative to the current working directory of the project root.
      //
      // ...unless you pass a relative path that exists in the standalone module graph executable.
      let looksBesideSource: boolean = false;
      let sourceDirWithDrive: Pinned<GenericPath<Pinned<HeapBackend>>>;
      let importerDirectory: Pinned<Buf>;
      let sourceDirNormalized: Bytes;
      block: {
        const graph = this_.standaloneModuleGraph;
        if (graph !== null) {
          const specifierIsEmbeddedPath = isBunStandaloneFilePath(importPath);
          // `require.resolve("dep", { paths: [folder] })` says where to look from, and what the importer's own folder finds is another file:
          // resolve_without_symlinks() asks the executable from each of the folders in its turn. A whole path is looked for from nowhere.
          const looksFromGivenFolders = graph.compiledProgram() !== null && this_.customDirPaths !== null && !isAbsolute(importPath);
          const embedded: PackageLookup = looksFromGivenFolders
            ? { kind: PackageLookupKind.Unknown }
            : this_.lookInExecutable(sourceDir, importPath, kind);
          if (embedded.kind === PackageLookupKind.Hidden) return { kind: ResultUnionKind.NotFound };
          if (embedded.kind === PackageLookupKind.Found) {
            const fileName = embedded.value;
            return { kind: ResultUnionKind.Success, value: Resolver.resultOfModuleInExecutable(fileName, kind) };
          }
          if (specifierIsEmbeddedPath || isBunStandaloneFilePath(sourceDir)) {
            if (specifierIsEmbeddedPath || this_.looksInExecutableAlone(sourceDir, importPath)) return { kind: ResultUnionKind.NotFound };
            const topLevelDir2 = FileSystem.get().topLevelDir();
            const rootOnDisk = graph.rootOnDisk();
            const list = graph.directoriesOfImporter(sourceDir, rootOnDisk !== null ? rootOnDisk.bytes() : topLevelDir2);
            const directory = list.all().find(item => this_.readDirInfoIgnoreError(item.bytes()) !== null) ?? null;
            if (directory !== null) {
              importerDirectory = directory;
              looksBesideSource = true;
              sourceDirNormalized = importerDirectory.bytes();
              break block;
            }
            sourceDirNormalized = topLevelDir2;
            break block;
          }
        }
        // Fail now if there is no directory to resolve in. This can happen for
        // virtual modules (e.g. stdin) if a resolve directory is not specified.
        //
        // TODO: This is skipped for now because it is impossible to set a
        // resolveDir so we default to the top level directory instead (this
        // is backwards compat with Bun 1.0 behavior)
        // See https://github.com/oven-sh/bun/issues/8994 for more details.
        if (sourceDir.length === 0) {
          // if let Some(debug) = self.debug_logs.as_mut() {
          //     debug.add_note(b"Cannot resolve this path without a directory".to_vec());
          //     let _ = self.flush_debug_logs(FlushMode::Fail);
          // }
          // return ResultUnion::Failure(crate::Error::MissingResolveDir);
          sourceDirNormalized = FileSystem.get().topLevelDir();
          break block;
        }
        // This can also be hit if you use plugins with non-file namespaces,
        // or call the module resolver from javascript (Bun.resolveSync)
        // with a faulty parent specifier.
        if (!isAbsolute(sourceDir)) {
          // if let Some(debug) = self.debug_logs.as_mut() {
          //     debug.add_note(b"Cannot resolve this path without an absolute directory".to_vec());
          //     let _ = self.flush_debug_logs(FlushMode::Fail);
          // }
          // return ResultUnion::Failure(crate::Error::InvalidResolveDir);
          sourceDirNormalized = FileSystem.get().topLevelDir();
          break block;
        }
        if (isFullyQualified(sourceDir)) {
          sourceDirNormalized = sourceDir;
          break block;
        }
        sourceDirWithDrive = GenericPath.resolve([coreTopLevelDir(), sourceDir]);
        sourceDirNormalized = sourceDirWithDrive.asSlice();
      }
      // A path with a null byte cannot exist on the filesystem. Continuing
      // anyways would cause assertion failures.
      if (immutableIndexOfChar(importPath, 0) !== null) {
        failureOf(() => this_.flushDebugLogs(FlushMode.Fail), ThrownResolverErrorError);
        return { kind: ResultUnionKind.NotFound };
      }
      let resultUnion = this_.resolveWithoutSymlinks(sourceDirNormalized, importPath, kind, globalCache);
      // `bun build --compile` looks from the working directory. A package name has been walked up for, and what ended that walk stands.
      if (
        looksBesideSource &&
        resultUnion.kind === ResultUnionKind.NotFound &&
        isRelativeSpecifier(importPath) &&
        this_.customDirPaths === null
      ) {
        const topLevelDir2 = FileSystem.get().topLevelDir();
        resultUnion = this_.resolveWithoutSymlinks(topLevelDir2, importPath, kind, globalCache);
      }
      if (resultUnion.kind === ResultUnionKind.NotFound) {
        const path = this_.resolveAtSourcePath(sourceDirNormalized, importPath, kind);
        if (path !== null) {
          return {
            kind: ResultUnionKind.Success,
            value: new ResolverResultResult(
              new PathPair(Path.init(path), null),
              /* jsx */ Pragma.default().moved(),
              /* packageJson */ null,
              LoaderSideEffects.HasSideEffects,
              ModuleType.Unknown,
              /* dirnameFd */ FD_INVALID,
              /* fileFd */ FD_INVALID,
              internalBitFlagsDefault(),
            ),
          };
        }
      }
      // Fragments in URLs in CSS imports are technically expected to work
      if (resultUnion.kind === ResultUnionKind.NotFound && importKindIsFromCss(kind)) {
        // If resolution failed, try again with the URL query and/or hash removed
        const maybeSuffix = indexOfAny(importPath, letters("?#"));
        if (maybeSuffix !== null) {
          if (maybeSuffix >= 1) {
            const debug = this_.debugLogs;
            if (debug !== null) {
              debug.addNoteFmt(`Retrying resolution after removing the suffix ${asUtf8(importPath.subarray(maybeSuffix))}`);
            }
            const withoutSymlinks = this_.resolveWithoutSymlinks(
              sourceDirNormalized,
              importPath.subarray(0, maybeSuffix),
              kind,
              globalCache,
            );
            if (withoutSymlinks.kind !== ResultUnionKind.NotFound) resultUnion = withoutSymlinks as ResultUnion;
          }
        }
      }
      switch (resultUnion.kind) {
        case ResultUnionKind.Success: {
          const result = resultUnion.value;
          if (!isText(result.pathPair.primary.namespace, "node") && !resultFlagsIsStandaloneModule(result.flags)) {
            const result2 = failureOf(() => this_.finalizeResult(result, kind), ThrownResolverErrorError);
            if (result2 instanceof ThrownResolverErrorError) {
              const err = result2.error;
              return { kind: ResultUnionKind.Failure, value: err };
            }
            // The name of a package leads to a file on disk. Where that file was compiled, the module of the executable answers.
            const graph = this_.standaloneModuleGraph;
            let isLeftToDisk: boolean;
            if (graph !== null) {
              const publicRoot = graph.basePublicPathWithDefaultSuffix();
              isLeftToDisk = graph.compiledProgram()?.leavesPackageToDisk(publicRoot, sourceDir, importPath) === true;
            } else {
              isLeftToDisk = false;
            }
            const path = result.path();
            const found = path !== null ? path.text : null;
            const isSecondInstance = found !== null && this_.findsSecondInstance(sourceDir, importPath, found);
            const bytes = found !== null && !isLeftToDisk && !isSecondInstance ? this_.resolveEmbeddedModule(NOTHING, found, kind) : null;
            if (bytes !== null) {
              result.pathPair.become(new PathPair(Path.init(bytes), null));
              result.moduleType = ModuleType.Esm;
              result.flags |= RESULT_FLAGS_IS_STANDALONE_MODULE;
            }
          }
          failureOf(() => this_.flushDebugLogs(FlushMode.Success), ThrownResolverErrorError);
          // `debuglog!` self-gates on `debug_assertions`, the outer `if`
          // dead-strips the `resolved_text` computation in release too.
          return { kind: ResultUnionKind.Success, value: result };
        }
        case ResultUnionKind.Failure: {
          const e = resultUnion.value;
          failureOf(() => this_.flushDebugLogs(FlushMode.Fail), ThrownResolverErrorError);
          return { kind: ResultUnionKind.Failure, value: e };
        }
        case ResultUnionKind.NotFound:
          failureOf(() => this_.flushDebugLogs(FlushMode.Fail), ThrownResolverErrorError);
          return { kind: ResultUnionKind.NotFound };
      }
      unreachable();
    } finally {
      traced.drop_2();
    }
    unreachable();
  }

  resolve(sourceDir: Bytes, importPath: Bytes, kind: ImportKind): ResolverResultResult {
    const result = resolveAndAutoInstall(this, sourceDir, importPath, kind, GlobalCache.disable);
    switch (result.kind) {
      case ResultUnionKind.Success:
        return result.value.moved();
      case ResultUnionKind.NotFound:
        throw new ThrownResolverErrorError({ kind: ResolverErrorErrorKind.ModuleNotFound });
      case ResultUnionKind.Failure:
        throw new ThrownResolverErrorError(result.value);
    }
  }

  /**
   * Runs a resolution but also checking if a Bun Bake framework has an
   * override. This is used in one place in the bundler.
   */
  resolveWithFramework(sourceDir: Bytes, importPath: Bytes, kind: ImportKind): ResolverResultResult {
    const f = this.opts.framework;
    if (f !== null) {
      const mod_ = f.builtInModules.get(importPath);
      if (mod_ !== null) {
        // TYPE_ONLY(b0): BuiltInModule relocated bun_runtime::bake::framework → bun_options_types (T3)
        if (mod_.kind === BuiltInModuleKind.Code)
          return new ResolverResultResult(
            new PathPair(Path.initWithNamespace(importPath, letters("node")), null),
            /* jsx */ Pragma.default().moved(),
            /* packageJson */ null,
            LoaderSideEffects.NoSideEffectsPureData,
            ModuleType.Esm,
            /* dirnameFd */ FD_INVALID,
            /* fileFd */ FD_INVALID,
            internalBitFlagsDefault(),
          );
        const path = mod_.value;
        // NOTE: copy out `path` so the `&this.opts.framework` borrow
        // ends before `this.resolve(&mut self, ...)`.
        const top = this.fs!.topLevelDir();
        return this.resolve(top, path, ImportKind.EntryPointBuild);
      }
    }
    return this.resolve(sourceDir, importPath, kind);
  }

  finalizeResult(result: Pinned<ResolverResultResult>, kind: ImportKind): void {
    if (resultFlagsIsExternal(result.flags)) return;
    let moduleType = result.moduleType;
    let isPrimary: boolean = true;
    const all: Lasting<Pinned<Path>[]> = [result.pathPair.primary];
    const secondary = result.pathPair.secondary;
    const paths: Lasting<Pinned<Path>[]> = secondary !== null ? [secondary] : [];
    const count = 1 + paths.length;
    for (let i = 0; i < count; i++) {
      const path = i < 1 ? all[i] : paths[i - 1];
      if (path.isDisabled) continue;
      const name = path.getName();
      const primary = isPrimary;
      isPrimary = false;
      const dir = caught(() => this.readDirInfo(name.dir), ThrownResolverErrorError);
      if (!(!(dir instanceof ThrownResolverErrorError) && dir !== null)) continue;
      // Node reads "type" from the nearest package.json, named or not.
      if (primary && !importKindIsFromCss(kind) && moduleType === ModuleType.Unknown) {
        const pkg = dir.get<Pinned<DirInfo>>().packageJsonForModuleType;
        if (pkg !== null) moduleType = pkg.moduleType;
      }
      let needsSideEffects: boolean = true;
      const existing = result.packageJson;
      if (existing !== null) {
        // if we don't have it here, they might put it in a sideEfffects
        // map of the parent package.json
        // TODO: check if webpack also does this parent lookup
        const sideEffects = existing.sideEffects;
        needsSideEffects =
          sideEffects.kind === SideEffectsKind.Unspecified ||
          sideEffects.kind === SideEffectsKind.Glob ||
          sideEffects.kind === SideEffectsKind.Mixed;
        result.primarySideEffectsData = primarySideEffects(existing.sideEffects, path.text);
        if (existing.name.length === 0 || this.careAboutBinFolder) result.packageJson = null as Pinned<PackageJSON> | null;
      }
      result.packageJson = result.packageJson ?? dir.get<Pinned<DirInfo>>().enclosingPackageJson;
      if (needsSideEffects) {
        const packageJson = result.packageJson;
        if (packageJson !== null) result.primarySideEffectsData = primarySideEffects(packageJson.sideEffects, path.text);
      }
      const own = this.aotPackageConfig(path.text);
      if (own !== null) {
        result.jsx.become(
          own.mergeJsx(
            new Pragma(
              { kind: MemberListKind.Static, value: FACTORY },
              { kind: MemberListKind.Static, value: FRAGMENT },
              Runtime.Automatic,
              ImportSource.default().moved(),
              /* classicImportSource */ { kind: CowKind.Borrowed, value: letters("react") },
              /* packageName */ { kind: CowKind.Borrowed, value: letters("react") },
              result.jsx.development,
              /* parse */ true,
              /* sideEffects */ false,
            ),
          ),
        );
        const ref = new Ref<u8>(result.flags);
        ref.value = resultFlagsSetEmitDecoratorMetadata(ref.value, own.emitDecoratorMetadata);
        result.flags = ref.value;
        const ref2 = new Ref<u8>(result.flags);
        ref2.value = resultFlagsSetExperimentalDecorators(ref2.value, own.experimentalDecorators);
        result.flags = ref2.value;
        const ref3 = new Ref<u8>(result.flags);
        ref3.value = resultFlagsSetUseDefineForClassFields(ref3.value, own.useDefineForClassFields !== false);
        result.flags = ref3.value;
      } else {
        const tsconfig = this.enclosingTsconfigJson(dir.get<Pinned<DirInfo>>());
        if (tsconfig !== null) {
          const tsConfigRef = tsconfig;
          const x = tsConfigRef.kind === TSConfigRefKind.OfDirectory ? tsConfigRef.value : tsConfigRef.value;
          const old = pinned(result.jsx.moved());
          result.jsx.become(Pragma.default());
          result.jsx.become(x.mergeJsx(old));
          let decoratorMetadata = resultFlagsEmitDecoratorMetadata(result.flags);
          if (!decoratorMetadata) {
            const tsConfigRef = tsconfig;
            const x = tsConfigRef.kind === TSConfigRefKind.OfDirectory ? tsConfigRef.value : tsConfigRef.value;
            decoratorMetadata = x.emitDecoratorMetadata;
          }
          const ref = new Ref<u8>(result.flags);
          ref.value = resultFlagsSetEmitDecoratorMetadata(ref.value, decoratorMetadata);
          result.flags = ref.value;
          let decorators = resultFlagsExperimentalDecorators(result.flags);
          if (!decorators) {
            const tsConfigRef = tsconfig;
            const x = tsConfigRef.kind === TSConfigRefKind.OfDirectory ? tsConfigRef.value : tsConfigRef.value;
            decorators = x.experimentalDecorators;
          }
          const ref2 = new Ref<u8>(result.flags);
          ref2.value = resultFlagsSetExperimentalDecorators(ref2.value, decorators);
          result.flags = ref2.value;
          const tsConfigRef2 = tsconfig;
          const x2 = tsConfigRef2.kind === TSConfigRefKind.OfDirectory ? tsConfigRef2.value : tsConfigRef2.value;
          const v = x2.useDefineForClassFields;
          if (v !== null) {
            const ref = new Ref<u8>(result.flags);
            ref.value = resultFlagsSetUseDefineForClassFields(ref.value, v);
            result.flags = ref.value;
          }
        }
      }
      // Probe the listing in one `entriesMutex` critical section: a
      // concurrent resolver at a newer generation rewrites this `DirEntry`'s
      // map in place under that lock. The entry stays valid after
      // unlock (EntryStore-owned).
      const query = dir.get<Pinned<DirInfo>>().getEntry(this.generation, name.filename);
      if (query !== null) {
        const symlinkPath = query.entry.symlink(this.rfsRef(), this.storeFd);
        if (symlinkPath.length !== 0) {
          path.setRealpath(symlinkPath);
          if (!fdIsValid(result.fileFd)) result.fileFd = query.entry.getCache().fd;
          const debug = this.debugLogs;
          if (debug !== null) {
            debug.addNoteFmt(`Resolved symlink "${asUtf8(path.text)}" to "${asUtf8(symlinkPath)}"`);
          }
        } else if (dir.get<Pinned<DirInfo>>().absRealPath.length !== 0) {
          const realPath = joinDirEntry(dir.get<Pinned<DirInfo>>().absRealPath, query.entry.base());
          if (realPath !== null && zStrLen(realPath.asSlice()) < MAX_PATH_BYTES) {
            // When the directory is a symlink, we don't need to call getFdPath.
            // `open` needs room for the NUL.
            const storeFd = this.storeFd;
            if (!fdIsValid(query.entry.getCache().fd) && storeFd) {
              // I/O errors propagate so `resolveAndAutoInstall` can
              // return them as `Result.Union.failure` — never
              // panic on EACCES/EMFILE/ELOOP here.
              const file: Fd = viaSysError(() => open(realPath.asSlice(), RDONLY, 0));
              // Every cached-`Entry` rewrite takes the per-entry mutex.
              const entryGuard = query.entry.mutex.lockGuard();
              try {
                query.entry.setCacheFd(file);
              } finally {
                mutexGuardDrop(entryGuard);
              }
              FileSystem.setMaxFd(file);
            }
            // NOTE: snapshot `needToCloseFiles` so the guard does not borrow `self`.
            const needClose = this.fs!.fs.needToCloseFiles();
            const e = query.entry;
            const guard = pinned(
              scopeguardGuard<true>(true, given => {
                if (needClose) {
                  // Every cached-`Entry` rewrite takes the per-entry mutex.
                  const entryGuard = e.mutex.lockGuard();
                  try {
                    const fd = e.getCache().fd;
                    if (fdIsValid(fd)) {
                      fdClose(fd);
                      e.setCacheFd(FD_INVALID);
                      return;
                    }
                    return;
                  } finally {
                    mutexGuardDrop(entryGuard);
                  }
                }
              }),
            );
            try {
              filenameStoreInstance();
              const symlink = filenameStoreAppendSlice(true, realPath.asSlice());
              const debug = this.debugLogs;
              if (debug !== null) {
                debug.addNoteFmt(`Resolved symlink "${asUtf8(symlink)}" to "${asUtf8(path.text)}"`);
              }
              // Every cached-`Entry` rewrite takes the per-entry mutex.
              const entryGuard = query.entry.mutex.lockGuard();
              try {
                query.entry.setCacheSymlink(symlink);
              } finally {
                mutexGuardDrop(entryGuard);
              }
              if (!fdIsValid(result.fileFd) && storeFd) result.fileFd = query.entry.getCache().fd;
              path.setRealpath(symlink);
            } finally {
              guard.drop_5();
            }
          }
        }
      }
    }
    // The extension wins over a package.json "type".
    if (!importKindIsFromCss(kind)) {
      const fromExt = moduleTypeFromExt(result.pathPair.primary.getName().ext);
      if (fromExt !== null) moduleType = fromExt;
    }
    result.moduleType = moduleType;
  }

  resolveWithoutSymlinks(sourceDir: Bytes, inputImportPath: Bytes, kind: ImportKind, globalCache: GlobalCache): ResultUnion {
    let importPath = inputImportPath;
    // This implements the module resolution algorithm from node.js, which is
    // described here: https://nodejs.org/api/modules.html#modules_all_together
    // Return early if this is already an absolute path. In addition to asking
    // the file system whether this is an absolute path, we also explicitly check
    // whether it starts with a "/" and consider that an absolute path too. This
    // is because relative paths can technically start with a "/" on Windows
    // because it's not an absolute path on Windows. Then people might write code
    // with imports that start with a "/" that works fine on Windows only to
    // experience unexpected build failures later on other operating systems.
    // Treating these paths as absolute paths on all platforms means Windows
    // users will not be able to accidentally make use of these paths.
    if (isAbsolute(importPath)) {
      // Collapse relative directory specifiers if they exist. Extremely
      // loose check to avoid always doing this copy, but avoid spending
      // too much time on the check.
      if (indexOf(importPath, letters("..")) !== null) {
        const abs = absPathIn(bufsStorageGet()!.relativeAbsPath, [importPath]);
        if (abs === null) return { kind: ResultUnionKind.NotFound };
        if (Resolver.importPathNamesDirectory(importPath)) {
          const result = failureOf(() => abs.pushTrailingSep(), ThrownNameTooLong);
          if (result instanceof ThrownNameTooLong) return { kind: ResultUnionKind.NotFound };
        }
        importPath = abs.asSlice();
      }
      const debug = this.debugLogs;
      if (debug !== null) {
        debug.addNoteFmt(`The import "${asUtf8(importPath)}" is being treated as an absolute path`);
      }
      // First, check path overrides from the nearest enclosing TypeScript "tsconfig.json" file
      const result = caught(() => this.dirInfoCached(sourceDir), ThrownResolverErrorError);
      if (!(result instanceof ThrownResolverErrorError) && result !== null) {
        const dirInfo = result;
        const tsconfig = this.enclosingTsconfigJson(dirInfo.get<Pinned<DirInfo>>());
        if (tsconfig !== null) {
          const tsConfigRef = tsconfig;
          const x = tsConfigRef.kind === TSConfigRefKind.OfDirectory ? tsConfigRef.value : tsConfigRef.value;
          if (x.paths.count() > 0) {
            const res = pinned(MatchResult.default());
            const tsConfigRef = tsconfig;
            const tsConfigRefX = tsConfigRef.kind === TSConfigRefKind.OfDirectory ? tsConfigRef.value : tsConfigRef.value;
            if (matchStatusIsSuccess(this.matchTsconfigPaths(tsConfigRefX, importPath, kind, importKindIsEntryPoint(kind), res))) {
              // We don't set the directory fd here because it might remap an entirely different directory
              const pathPair = res.pathPair;
              const packageJson = res.packageJson;
              const { dirnameFd: x, fileFd: x2 } = res;
              const tsConfigRef = tsconfig;
              const x3 = tsConfigRef.kind === TSConfigRefKind.OfDirectory ? tsConfigRef.value : tsConfigRef.value;
              const jsx = pinned(x3.mergeJsx(this.opts.jsx.clone()));
              return {
                kind: ResultUnionKind.Success,
                value: new ResolverResultResult(
                  pathPair.moved(),
                  jsx.moved(),
                  packageJson,
                  LoaderSideEffects.HasSideEffects,
                  ModuleType.Unknown,
                  /* dirnameFd */ x,
                  /* fileFd */ x2,
                  internalBitFlagsDefault(),
                ),
              };
            }
          }
        }
      }
      if (!importKindIsEntryPoint(kind) && this.opts.external.absPaths.count() > 0 && this.opts.external.absPaths.contains(importPath)) {
        // If the string literal in the source text is an absolute path and has
        // been marked as an external module, mark it as *not* an absolute path.
        // That way we preserve the literal text in the output and don't generate
        // a relative path from the output directory to that path.
        const debug = this.debugLogs;
        if (debug !== null) {
          debug.addNoteFmt(`The path "${asUtf8(importPath)}" is marked as external by the user`);
        }
        return {
          kind: ResultUnionKind.Success,
          value: new ResolverResultResult(
            new PathPair(Path.init(importPath), null),
            /* jsx */ Pragma.default().moved(),
            /* packageJson */ null,
            LoaderSideEffects.HasSideEffects,
            ModuleType.Unknown,
            /* dirnameFd */ FD_INVALID,
            /* fileFd */ FD_INVALID,
            RESULT_FLAGS_IS_EXTERNAL,
          ),
        };
      }
      // Run node's resolution rules (e.g. adding ".js")
      if (!isFullyQualified(importPath)) {
        const withDrive = absPathIn(bufsStorageGet()!.nodeModulesCheck, [sourceDir, importPath]);
        if (withDrive !== null) {
          if (Resolver.importPathNamesDirectory(importPath)) {
            const result = failureOf(() => withDrive.pushTrailingSep(), ThrownNameTooLong);
            if (result instanceof ThrownNameTooLong) return { kind: ResultUnionKind.NotFound };
          }
          importPath = withDrive.asSlice();
        }
      }
      const entry = pinned(MatchResult.default());
      if (matchStatusIsSuccess(this.loadAsFileOrDirectory(importPath, kind, entry))) {
        return {
          kind: ResultUnionKind.Success,
          value: new ResolverResultResult(
            entry.pathPair.moved(),
            this.opts.jsx.clone(),
            entry.packageJson,
            LoaderSideEffects.HasSideEffects,
            ModuleType.Unknown,
            entry.dirnameFd,
            entry.fileFd,
            internalBitFlagsDefault(),
          ),
        };
      }
      return { kind: ResultUnionKind.NotFound };
    }
    // Check both relative and package paths for CSS URL tokens, with relative
    // paths taking precedence over package paths to match Webpack behavior.
    const isPackagePath_ = kind !== ImportKind.EntryPointRun && isPackagePathNotAbsolute(importPath);
    const checkRelative = !isPackagePath_ || importKindIsFromCss(kind);
    if (checkRelative) {
      // always from JavaScript
      const customPaths = this.customDirPaths;
      if (customPaths !== null) {
        // @branchHint(.unlikely)
        for (const customPath of customPaths) {
          const customUtf8 = customPath.toUtf8();
          // From each folder in its turn: the disk, as in an executable built without --aot, then what the executable holds there.
          // Where no folder on disk is known to stand for a folder of the executable, the disk is not asked: the working directory is none.
          if (!this.looksInExecutableAloneFrom(utf8BytesSlice(customUtf8), importPath)) {
            const onDisk = this.folderOnDiskOfGivenFolder(utf8BytesSlice(customUtf8));
            const res = this.checkRelativePath(cowDeref_U8s(onDisk), importPath, kind, globalCache);
            switch (res.kind) {
              case ResultUnionKind.Success: {
                const res2 = res.value;
                return { kind: ResultUnionKind.Success, value: res2 };
              }
              case ResultUnionKind.Failure: {
                const p = res.value;
                return { kind: ResultUnionKind.Failure, value: p };
              }
              case ResultUnionKind.NotFound:
                break;
            }
          }
          const answer = this.lookInExecutableFromGivenFolder(utf8BytesSlice(customUtf8), importPath, kind);
          if (answer !== null) return answer;
        }
        // bail out now since there isn't anywhere else to check
        return { kind: ResultUnionKind.NotFound };
      }
      const res = this.checkRelativePath(sourceDir, importPath, kind, globalCache);
      switch (res.kind) {
        case ResultUnionKind.Success: {
          const res2 = res.value;
          return { kind: ResultUnionKind.Success, value: res2 };
        }
        case ResultUnionKind.Failure: {
          const p = res.value;
          return { kind: ResultUnionKind.Failure, value: p };
        }
        case ResultUnionKind.NotFound:
          break;
      }
    }
    if (isPackagePath_) {
      if (this.opts.polyfillNodeGlobals) {
        const hadNodePrefix = startsWithText(importPath, "node:");
        const importPathWithoutNodePrefix = hadNodePrefix ? importPath.subarray(5) : importPath;
        // The importer's package.json "browser" map wins over the builtin
        // polyfill. The lookup uses the bare name so it matches the same
        // spellings the polyfill table below does.
        let browserMapOverridesBuiltin = this.careAboutBrowserField;
        if (browserMapOverridesBuiltin) {
          const info = caught(() => this.dirInfoCached(sourceDir), ThrownResolverErrorError);
          done3: {
            if (!(info instanceof ThrownResolverErrorError) && info !== null) {
              const scope = info.get<Pinned<DirInfo>>().getEnclosingBrowserScope();
              if (
                scope !== null &&
                this.checkBrowserMap(
                  scope.get<Pinned<DirInfo>>(),
                  cowDeref_U8s(pathOfSpecifier(importPathWithoutNodePrefix, kind)),
                  BrowserMapPathKind.PackagePath,
                ) !== null
              ) {
                browserMapOverridesBuiltin = true;
                break done3;
              }
            }
            browserMapOverridesBuiltin = false;
          }
        }
        if (browserMapOverridesBuiltin) {
          // check_package_path re-runs this lookup; give it the bare name.
          importPath = importPathWithoutNodePrefix;
        } else {
          const result = pinned(
            new ResolverResultResult(
              new PathPair(Path.empty(), null),
              /* jsx */ Pragma.default().moved(),
              /* packageJson */ null,
              LoaderSideEffects.HasSideEffects,
              ModuleType.Unknown,
              /* dirnameFd */ FD_INVALID,
              /* fileFd */ FD_INVALID,
              internalBitFlagsDefault(),
            ),
          );
          result.jsx.become(this.opts.jsx.clone());
          const fallbackModule = map().inner.get(importPathWithoutNodePrefix);
          if (fallbackModule !== null) {
            result.pathPair.primary.become(fallbackModule.path);
            result.moduleType = ModuleType.Cjs;
            result.packageJson = fallbackModule.packageJson;
            const ref = new Ref<u8>(result.flags);
            ref.value = resultFlagsSetIsFromNodeModules(ref.value, true);
            result.flags = ref.value;
            return { kind: ResultUnionKind.Success, value: result };
          }
          if (hadNodePrefix) {
            // Module resolution fails automatically for unknown node builtins
            if (!Alias.has(importPathWithoutNodePrefix, Target.Node, false)) return { kind: ResultUnionKind.NotFound };
            // Valid node:* modules becomes {} in the output
            result.pathPair.primary.namespace = letters("node");
            result.pathPair.primary.text = importPathWithoutNodePrefix;
            result.moduleType = ModuleType.Cjs;
            result.pathPair.primary.isDisabled = true;
            const ref = new Ref<u8>(result.flags);
            ref.value = resultFlagsSetIsFromNodeModules(ref.value, true);
            result.flags = ref.value;
            result.primarySideEffectsData = LoaderSideEffects.NoSideEffectsPureData;
            return { kind: ResultUnionKind.Success, value: result };
          }
          // Always mark "fs" as disabled, matching Webpack v4 behavior
          if (
            startsWithText(importPathWithoutNodePrefix, "fs") &&
            (importPathWithoutNodePrefix.length === 2 || importPathWithoutNodePrefix[2] === ch("/"))
          ) {
            result.pathPair.primary.namespace = letters("node");
            result.pathPair.primary.text = importPathWithoutNodePrefix;
            result.moduleType = ModuleType.Cjs;
            result.pathPair.primary.isDisabled = true;
            const ref = new Ref<u8>(result.flags);
            ref.value = resultFlagsSetIsFromNodeModules(ref.value, true);
            result.flags = ref.value;
            result.primarySideEffectsData = LoaderSideEffects.NoSideEffectsPureData;
            return { kind: ResultUnionKind.Success, value: result };
          }
        }
      }
      // Check for external packages first
      if (!importKindIsEntryPoint(kind) && this.opts.external.nodeModules.count() > 0 && !endsWithText(importPath, "/")) {
        // Imports like "process/" need to resolve to the filesystem, not a builtin
        let query = importPath;
        for (;;) {
          if (this.opts.external.nodeModules.contains(query)) {
            const debug = this.debugLogs;
            if (debug !== null) {
              debug.addNoteFmt(`The path "${asUtf8(query)}" was marked as external by the user`);
            }
            return {
              kind: ResultUnionKind.Success,
              value: new ResolverResultResult(
                new PathPair(Path.init(query), null),
                /* jsx */ Pragma.default().moved(),
                /* packageJson */ null,
                LoaderSideEffects.HasSideEffects,
                ModuleType.Unknown,
                /* dirnameFd */ FD_INVALID,
                /* fileFd */ FD_INVALID,
                RESULT_FLAGS_IS_EXTERNAL,
              ),
            };
          }
          // If the module "foo" has been marked as external, we also want to treat
          // paths into that module such as "foo/bar" as external too.
          const slash = immutableLastIndexOfChar(query, ch("/"));
          if (slash === null) break;
          query = query.subarray(0, slash);
        }
      }
      const customPaths = this.customDirPaths;
      if (customPaths !== null) {
        for (const customPath of customPaths) {
          const customUtf8 = customPath.toUtf8();
          // From each folder in its turn. From a folder on disk: the disk, as in an executable built without --aot, then what the executable
          // holds there. From a folder of the executable: the executable first, as for a file of it that imports.
          const given = utf8BytesSlice(customUtf8);
          const isOfExecutable = isBunStandaloneFilePath(given);
          if (isOfExecutable) {
            const answer = this.lookInExecutableFromGivenFolder(given, importPath, kind);
            if (answer !== null) return answer;
          }
          const onDisk = this.folderOnDiskOfGivenFolder(given);
          const res = this.checkPackagePath(cowDeref_U8s(onDisk), importPath, kind, globalCache);
          switch (res.kind) {
            case ResultUnionKind.Success: {
              const res2 = res.value;
              return { kind: ResultUnionKind.Success, value: res2 };
            }
            case ResultUnionKind.Failure: {
              const p = res.value;
              return { kind: ResultUnionKind.Failure, value: p };
            }
            case ResultUnionKind.NotFound:
              break;
          }
          if (!isOfExecutable) {
            const answer = this.lookInExecutableFromGivenFolder(given, importPath, kind);
            if (answer !== null) return answer;
          }
        }
      } else {
        const res = this.checkPackagePath(sourceDir, importPath, kind, globalCache);
        switch (res.kind) {
          case ResultUnionKind.Success: {
            const res2 = res.value;
            return { kind: ResultUnionKind.Success, value: res2 };
          }
          case ResultUnionKind.Failure: {
            const p = res.value;
            return { kind: ResultUnionKind.Failure, value: p };
          }
          case ResultUnionKind.NotFound:
            break;
        }
      }
    }
    return { kind: ResultUnionKind.NotFound };
  }

  /**
   * Whether an import specifier explicitly names a directory: a trailing
   * separator, `.`, `..`, or a path ending in `/.` or `/..`.
   */
  static importPathNamesDirectory(importPath: Bytes): boolean {
    if (importPath.length === 0) return false;
    const last = importPath[importPath.length - 1];
    if (isSep(last)) return true;
    const r = stripSuffix(importPath, "..");
    let rest: Bytes;
    if (r !== null) {
      rest = r;
    } else {
      const r = stripSuffix(importPath, ".");
      if (r !== null) rest = r;
      else return false;
    }
    return rest.length === 0 || hasTrailingSep(rest);
  }

  checkRelativePath(sourceDir: Bytes, importPath: Bytes, kind: ImportKind, globalCache: GlobalCache): ResultUnion {
    const importPath2 = cowDeref_U8s(pathOfSpecifier(importPath, kind));
    const joined = absPathIn(bufsStorageGet()!.relativeAbsPath, [sourceDir, importPath2]);
    if (joined === null) return { kind: ResultUnionKind.NotFound };
    const absPath = joined.asSlice();
    if (!importKindIsEntryPoint(kind) && this.opts.external.absPaths.count() > 0 && this.opts.external.absPaths.contains(absPath)) {
      // If the string literal in the source text is an absolute path and has
      // been marked as an external module, mark it as *not* an absolute path.
      // That way we preserve the literal text in the output and don't generate
      // a relative path from the output directory to that path.
      const debug = this.debugLogs;
      if (debug !== null) {
        debug.addNoteFmt(`The path "${asUtf8(absPath)}" is marked as external by the user`);
      }
      const result = unfailing(() => dirnameStoreAppendSlice(true, absPath), ThrownResolverErrorError);
      return {
        kind: ResultUnionKind.Success,
        value: new ResolverResultResult(
          new PathPair(Path.init(result), null),
          /* jsx */ Pragma.default().moved(),
          /* packageJson */ null,
          LoaderSideEffects.HasSideEffects,
          ModuleType.Unknown,
          /* dirnameFd */ FD_INVALID,
          /* fileFd */ FD_INVALID,
          RESULT_FLAGS_IS_EXTERNAL,
        ),
      };
    }
    // Check the "browser" map
    if (this.careAboutBrowserField) {
      // ".." segments can reach the filesystem root, which has no parent.
      const dirname = pathsDirname(absPath) ?? absPath;
      const importDirInfoOuter = caught(() => this.dirInfoCached(dirname), ThrownResolverErrorError);
      if (!(importDirInfoOuter instanceof ThrownResolverErrorError) && importDirInfoOuter !== null) {
        const importDirInfo = importDirInfoOuter.get<Pinned<DirInfo>>().getEnclosingBrowserScope();
        if (importDirInfo !== null) {
          const pkg = importDirInfo.get<Pinned<DirInfo>>().packageJson!;
          const remap = this.checkBrowserMap(importDirInfo.get<Pinned<DirInfo>>(), absPath, BrowserMapPathKind.AbsolutePath);
          if (remap !== null) {
            // Is the path disabled?
            if (remap.length === 0) {
              const path = pinned(Path.init(unfailing(() => dirnameStoreAppendSlice(true, absPath), ThrownResolverErrorError)));
              path.isDisabled = true;
              return {
                kind: ResultUnionKind.Success,
                value: new ResolverResultResult(
                  new PathPair(path.copy(), null),
                  /* jsx */ Pragma.default().moved(),
                  /* packageJson */ null,
                  LoaderSideEffects.HasSideEffects,
                  ModuleType.Unknown,
                  /* dirnameFd */ FD_INVALID,
                  /* fileFd */ FD_INVALID,
                  internalBitFlagsDefault(),
                ),
              };
            }
            const matchResult = pinned(MatchResult.default());
            if (
              matchStatusIsSuccess(
                this.resolveWithoutRemapping(importDirInfo, remap, kind, globalCache, WrittenIn.BrowserField, matchResult),
              )
            ) {
              let flags: ResultFlags = internalBitFlagsDefault();
              flags = resultFlagsSetExternalKind(
                flags,
                matchResult.isExternal ? ExternalKind.ExternalRewritePath : ExternalKind.NotExternal,
              );
              return {
                kind: ResultUnionKind.Success,
                value: new ResolverResultResult(
                  matchResult.pathPair.moved(),
                  this.opts.jsx.clone(),
                  /* packageJson */ pkg,
                  LoaderSideEffects.HasSideEffects,
                  matchResult.moduleType,
                  matchResult.dirnameFd,
                  /* fileFd */ FD_INVALID,
                  flags,
                ),
              };
            }
          }
        }
      }
    }
    using scope = pinned(this.extensionOrderScope());
    const this_ = scope.target;
    if (pathContainsNodeModulesFolder(absPath)) this_.extensionOrder = this_.opts.extensionOrder.kind(kind, true);
    // Re-append the separator the join stripped so "." resolves like "./".
    if (
      Resolver.importPathNamesDirectory(importPath2) &&
      failureOf(() => joined.pushTrailingSep(), ThrownNameTooLong) instanceof ThrownNameTooLong
    ) {
      return { kind: ResultUnionKind.NotFound };
    }
    const res = pinned(MatchResult.default());
    if (matchStatusIsSuccess(this_.loadAsFileOrDirectory(joined.asSlice(), kind, res))) {
      return {
        kind: ResultUnionKind.Success,
        value: new ResolverResultResult(
          res.pathPair.moved(),
          this_.opts.jsx.clone(),
          res.packageJson,
          LoaderSideEffects.HasSideEffects,
          ModuleType.Unknown,
          res.dirnameFd,
          /* fileFd */ FD_INVALID,
          internalBitFlagsDefault(),
        ),
      };
    }
    return { kind: ResultUnionKind.NotFound };
  }

  checkPackagePath(sourceDir: Bytes, unremappedImportPath: Bytes, kind: ImportKind, globalCache: GlobalCache): ResultUnion {
    let importPath = unremappedImportPath;
    const result = caught(() => this.dirInfoCached(sourceDir), ThrownResolverErrorError);
    if (result instanceof ThrownResolverErrorError) return { kind: ResultUnionKind.NotFound };
    let backRef: BackRef<Pinned<DirInfo>, Pinned<DirInfo>>;
    if (result !== null) {
      backRef = result;
    } else {
      block: {
        // It is possible to resolve with a source file that does not exist:
        // A. Bundler plugin refers to a non-existing `resolveDir`.
        // B. `createRequire()` is called with a path that does not exist. This was
        //    hit in Nuxt, specifically the `vite-node` dependency [1].
        //
        // Normally it would make sense to always bail here, but in the case of
        // resolving "hello" from "/project/nonexistent_dir/index.ts", resolution
        // should still query "/project/node_modules" and "/node_modules"
        //
        // For case B in Node.js, they use `_resolveLookupPaths` in
        // combination with `_nodeModulePaths` to collect a listing of
        // all possible parent `node_modules` [2]. Bun has a much smarter
        // approach that caches directory entries, but it (correctly) does
        // not cache non-existing directories. To successfully resolve this,
        // Bun finds the nearest existing directory, and uses that as the base
        // for `node_modules` resolution. Since that directory entry knows how
        // to resolve concrete node_modules, this iteration stops at the first
        // existing directory, regardless of what it is.
        //
        // The resulting `sourceDirInfo` cannot resolve relative files.
        //
        // [1]: https://github.com/oven-sh/bun/issues/16705
        // [2]: https://github.com/nodejs/node/blob/e346323109b49fa6b9a4705f4e3816fc3a30c151/lib/internal/modules/cjs/loader.js#L1934
        let closestDir = sourceDir;
        // `dirname` returns `null` once the entire directory tree
        // has been visited. `null` is theoretically impossible since
        // the drive root should always exist.
        for (;;) {
          const current = pathsDirname(closestDir);
          if (current === null) break;
          const dir = caught(() => this.dirInfoCached(current), ThrownResolverErrorError);
          if (dir instanceof ThrownResolverErrorError) return { kind: ResultUnionKind.NotFound };
          if (dir !== null) {
            backRef = dir;
            break block;
          }
          closestDir = current;
        }
        return { kind: ResultUnionKind.NotFound };
      }
    }
    let sourceDirInfo = backRef;
    let writtenIn = WrittenIn.Code;
    if (this.careAboutBrowserField) {
      // Support remapping one package path to another via the "browser" field
      const browserScope = sourceDirInfo.get<Pinned<DirInfo>>().getEnclosingBrowserScope();
      if (browserScope !== null) {
        const packageJson = browserScope.get<Pinned<DirInfo>>().packageJson;
        if (packageJson !== null) {
          const remapped = this.checkBrowserMap(
            browserScope.get<Pinned<DirInfo>>(),
            cowDeref_U8s(pathOfSpecifier(importPath, kind)),
            BrowserMapPathKind.PackagePath,
          );
          if (remapped !== null) {
            if (remapped.length === 0) {
              // "browser": {"module": false}
              // does the module exist in the filesystem?
              const nodeModule = pinned(MatchResult.default());
              if (matchStatusIsSuccess(this.loadNodeModules(importPath, kind, sourceDirInfo, globalCache, WrittenIn.Code, nodeModule))) {
                const pathPair = nodeModule.pathPair;
                pathPair.primary.isDisabled = true;
                const sec = pathPair.secondary;
                if (sec !== null) sec.isDisabled = true;
                return {
                  kind: ResultUnionKind.Success,
                  value: new ResolverResultResult(
                    pathPair.moved(),
                    this.opts.jsx.clone(),
                    packageJson,
                    LoaderSideEffects.HasSideEffects,
                    ModuleType.Unknown,
                    nodeModule.dirnameFd,
                    /* fileFd */ FD_INVALID,
                    internalBitFlagsDefault(),
                  ),
                };
              }
              // "browser": {"module": false}
              // the module doesn't exist and it's disabled
              // so we should just not try to load it
              const primary = pinned(Path.init(importPath));
              primary.isDisabled = true;
              return {
                kind: ResultUnionKind.Success,
                value: new ResolverResultResult(
                  new PathPair(primary.copy(), null),
                  this.opts.jsx.clone(),
                  /* packageJson */ null,
                  LoaderSideEffects.HasSideEffects,
                  ModuleType.Unknown,
                  /* dirnameFd */ FD_INVALID,
                  /* fileFd */ FD_INVALID,
                  internalBitFlagsDefault(),
                ),
              };
            }
            importPath = remapped;
            sourceDirInfo = browserScope;
            writtenIn = WrittenIn.BrowserField;
          }
        }
      }
    }
    const res = pinned(MatchResult.default());
    const withoutRemapping = this.resolveWithoutRemapping(sourceDirInfo, importPath, kind, globalCache, writtenIn, res);
    switch (withoutRemapping.kind) {
      case MatchStatusKind.Success: {
        const result = pinned(
          new ResolverResultResult(
            new PathPair(Path.empty(), null),
            this.opts.jsx.clone(),
            /* packageJson */ null,
            LoaderSideEffects.HasSideEffects,
            ModuleType.Unknown,
            /* dirnameFd */ FD_INVALID,
            /* fileFd */ FD_INVALID,
            internalBitFlagsDefault(),
          ),
        );
        result.pathPair.become(res.pathPair);
        result.dirnameFd = res.dirnameFd;
        result.fileFd = res.fileFd;
        result.packageJson = res.packageJson;
        result.flags = resultFlagsSetIsFromNodeModules(result.flags, resultFlagsIsFromNodeModules(result.flags) || res.isNodeModule);
        // Potentially rewrite the import path if it's external that
        // was remapped to a different path
        result.moduleType = res.moduleType;
        result.flags = resultFlagsSetExternalKind(
          result.flags,
          res.isExternal ? ExternalKind.ExternalRewritePath : ExternalKind.NotExternal,
        );
        if (result.pathPair.primary.isDisabled && result.pathPair.secondary === null) {
          return { kind: ResultUnionKind.Success, value: result };
        }
        if (res.packageJson !== null && this.careAboutBrowserField) {
          const d = res.dirInfo;
          let baseDirInfo: BackRef<Pinned<DirInfo>, Pinned<DirInfo>>;
          if (d !== null) {
            baseDirInfo = d;
          } else {
            const d = caught(() => this.readDirInfo(result.pathPair.primary.getName().dir), ThrownResolverErrorError);
            if (!(d instanceof ThrownResolverErrorError) && d !== null) baseDirInfo = d;
            else return { kind: ResultUnionKind.Success, value: result };
          }
          const browserScope = baseDirInfo.get<Pinned<DirInfo>>().getEnclosingBrowserScope();
          if (browserScope !== null) {
            const remap = this.checkBrowserMap(
              browserScope.get<Pinned<DirInfo>>(),
              result.pathPair.primary.text,
              BrowserMapPathKind.AbsolutePath,
            );
            if (remap !== null) {
              if (remap.length === 0) {
                result.pathPair.primary.isDisabled = true;
                result.pathPair.primary.become(Path.initWithNamespace(remap, letters("file")));
              } else {
                const remapped = pinned(MatchResult.default());
                if (
                  matchStatusIsSuccess(
                    this.resolveWithoutRemapping(browserScope, remap, kind, globalCache, WrittenIn.BrowserField, remapped),
                  )
                ) {
                  result.pathPair.become(remapped.pathPair);
                  result.dirnameFd = remapped.dirnameFd;
                  result.fileFd = remapped.fileFd;
                  result.packageJson = remapped.packageJson;
                  // Potentially rewrite the import path if it's external that
                  // was remapped to a different path
                  result.moduleType = remapped.moduleType;
                  result.flags = resultFlagsSetExternalKind(
                    result.flags,
                    remapped.isExternal ? ExternalKind.ExternalRewritePath : ExternalKind.NotExternal,
                  );
                  result.flags = resultFlagsSetIsFromNodeModules(
                    result.flags,
                    resultFlagsIsFromNodeModules(result.flags) || remapped.isNodeModule,
                  );
                  return { kind: ResultUnionKind.Success, value: result };
                }
              }
            }
          }
        }
        return { kind: ResultUnionKind.Success, value: result };
      }
      case MatchStatusKind.Failure: {
        const p = withoutRemapping.value;
        return { kind: ResultUnionKind.Failure, value: p };
      }
      case MatchStatusKind.NotFound:
        return { kind: ResultUnionKind.NotFound };
    }
  }

  /**
   * Directory cache keys must follow the following rules. If the rules are broken,
   * then there will be conflicting cache entries, and trying to bust the cache may not work.
   *
   * When an incorrect cache key is used, this assertion will trip; ignoring it allows
   * very very subtle cache invalidation issues to happen, which will cause modules to
   * mysteriously fail to resolve.
   *
   * The rules for this changed in https://github.com/oven-sh/bun/pull/9144 after multiple
   * cache issues were found on Windows. These issues extended to other platforms because
   * we never checked if the cache key was following the rules.
   *
   * CACHE KEY RULES:
   * A cache key must use native slashes, and must NOT end with a trailing slash.
   * But drive roots MUST have a trailing slash ('/' and 'C:\')
   * UNC paths, even if the root, must not have the trailing slash.
   *
   * The helper function bun_paths::without_trailing_sep can be used
   * to remove the trailing slash from a path
   */
  static assertValidCacheKey(path: Bytes): void {
    "use inline";
  }

  /** Bust the directory cache for the given path, which may end in a separator. */
  bustDirCache(path: Bytes): boolean {
    return bustDirCacheIn(this.fs!.fs, path);
  }

  /** `bustDirCache` without a resolver: both caches are process-wide. */
  static bustDirCacheIn(fs: Pinned<RealFS>, path: Bytes): boolean {
    const path2 = withoutTrailingSep(path);
    Resolver.assertValidCacheKey(path2);
    const firstBust = fs.bustEntriesCache(path2);
    const secondBust = hashMapInstance()!.remove(path2);
    return firstBust || secondBust;
  }

  /**
   * bust both the named file and a parent directory, because `./hello` can resolve
   * to `./hello.js` or `./hello/index.js`
   */
  bustDirCacheFromSpecifier(importSourceFile: Bytes, specifier: Bytes, kind: ImportKind): boolean {
    if (isAbsolute(specifier)) return this.bustDirCacheAndParent(specifier);
    if (!isAbsolute(importSourceFile) || !(startsWithText(specifier, "./") || startsWithText(specifier, "../"))) return false;
    const cow = pathOfSpecifier(specifier, kind);
    const joined = pinned(GenericPath.resolve([importSourceFile, letters(".."), cowDeref_U8s(cow)]));
    return this.bustDirCacheAndParent(joined.asSlice());
  }

  bustDirCacheAndParent(path: Bytes): boolean {
    const dir = pathsDirname(path);
    const a = dir !== null && this.bustDirCache(dir);
    const b = this.bustDirCache(path);
    return a || b;
  }

  loadNodeModules(
    importPath: Bytes,
    kind: ImportKind,
    dirInfo: BackRef<Pinned<DirInfo>, Pinned<DirInfo>>,
    globalCache: GlobalCache,
    writtenIn: WrittenIn,
    out: Pinned<MatchResult>,
  ): MatchStatus {
    let dirInfo2 = dirInfo;
    const debug = this.debugLogs;
    if (debug !== null) {
      debug.addNoteFmt(
        `Searching for ${asUtf8(importPath)} in "node_modules" directories starting from "${asUtf8(dirInfo2.get<Pinned<DirInfo>>().absPath)}"`,
      );
    }
    using indented = pinned(IndentedResolver.new(this));
    const this_ = indented.value;
    // First, check path overrides from the nearest enclosing TypeScript "tsconfig.json" file
    const tsconfig = this_.enclosingTsconfigJson(dirInfo2.get<Pinned<DirInfo>>());
    if (tsconfig !== null) {
      const asWritten = importKindIsEntryPoint(kind) && writtenIn === WrittenIn.Code;
      // Try path substitutions first
      const tsConfigRef = tsconfig;
      const x = tsConfigRef.kind === TSConfigRefKind.OfDirectory ? tsConfigRef.value : tsConfigRef.value;
      if (x.paths.count() > 0) {
        const tsConfigRef = tsconfig;
        const tsConfigRefX = tsConfigRef.kind === TSConfigRefKind.OfDirectory ? tsConfigRef.value : tsConfigRef.value;
        if (matchStatusIsSuccess(this_.matchTsconfigPaths(tsConfigRefX, importPath, kind, asWritten, out))) {
          return { kind: MatchStatusKind.Success };
        }
      }
      // Try looking up the path relative to the base URL
      const tsConfigRef2 = tsconfig;
      const x2 = tsConfigRef2.kind === TSConfigRefKind.OfDirectory ? tsConfigRef2.value : tsConfigRef2.value;
      if (x2.hasBaseUrl()) {
        const tsConfigRef = tsconfig;
        const x = tsConfigRef.kind === TSConfigRefKind.OfDirectory ? tsConfigRef.value : tsConfigRef.value;
        const base = x.baseUrl;
        const abs = absPathIn(bufsStorageGet()!.loadAsFileOrDirectoryViaTsconfigBasePath, [
          base,
          cowDeref_U8s(pathForTsconfig(importPath, asWritten)),
        ]);
        if (abs !== null) {
          if (matchStatusIsSuccess(this_.loadAsFileOrDirectory(abs.asSlice(), kind, out))) return { kind: MatchStatusKind.Success };
        }
      }
    }
    let isSelfReference: boolean = false;
    // Find the parent directory with the "package.json" file
    let dirInfoPackageJson: BackRef<Pinned<DirInfo>, Pinned<DirInfo>> | null = dirInfo2;
    for (;;) {
      if (dirInfoPackageJson === null) break;
      if (dirInfoPackageJson.get<Pinned<DirInfo>>().packageJson !== null) break;
      dirInfoPackageJson = dirInfoPackageJson.get<Pinned<DirInfo>>().getParent();
    }
    // Check for subpath imports: https://nodejs.org/api/packages.html#subpath-imports
    if (dirInfoPackageJson !== null) {
      const packageJson = dirInfoPackageJson.get<Pinned<DirInfo>>().packageJson!;
      if (startsWithText(importPath, "#") && writtenIn !== WrittenIn.ImportsField && packageJson.imports !== null)
        return this_.loadPackageImports(importPath, dirInfoPackageJson, kind, globalCache, out);
      // https://nodejs.org/api/packages.html#packages_self_referencing_a_package_using_its_name
      const packageName = Package.parseName(importPath);
      if (packageName !== null) {
        if (isSame(packageName, packageJson.name) && packageJson.exports !== null) {
          const debug = this_.debugLogs;
          if (debug !== null) {
            debug.addNoteFmt(`"${asUtf8(importPath)}" is a self-reference`);
          }
          dirInfo2 = dirInfoPackageJson;
          isSelfReference = true;
        }
      }
    }
    const esm_ = Package.parse(importPath, bufsStorageGet()!.esmSubpath);
    const asPath = cowDeref_U8s(pathInNodeModules(importPath, kind, writtenIn));
    const sourceDirInfo = dirInfo2;
    let anyNodeModulesFolder: boolean = false;
    const useNodeModuleResolver = globalCache !== GlobalCache.force;
    // Then check for the package in any enclosing "node_modules" directories
    // or in the package root directory if it's a self-reference
    if (useNodeModuleResolver) {
      for (;;) {
        // Skip directories that are themselves called "node_modules", since we
        // don't ever want to search for "node_modules/node_modules"
        block: {
          if (!(dirInfo2.get<Pinned<DirInfo>>().hasNodeModules() || isSelfReference)) break block;
          anyNodeModulesFolder = true;
          let absPath: Bytes;
          if (isSelfReference) {
            absPath = dirInfo2.get<Pinned<DirInfo>>().absPath;
          } else {
            const p = absPathIn(bufsStorageGet()!.nodeModulesCheck, [
              dirInfo2.get<Pinned<DirInfo>>().absPath,
              letters("node_modules"),
              asPath,
            ]);
            if (p !== null) absPath = p.asSlice();
            else break block;
          }
          const debug = this_.debugLogs;
          if (debug !== null) {
            debug.addNoteFmt(`Checking for a package in the directory "${asUtf8(absPath)}"`);
          }
          using scope = pinned(this_.extensionOrderScope());
          const scopeThis = scope.target;
          if (esm_ !== null) {
            // This join can fail even though `absPath` fit, because `<name>/..` normalizes to a shorter path.
            let absPackagePath: Bytes | null;
            if (isSelfReference) {
              absPackagePath = dirInfo2.get<Pinned<DirInfo>>().absPath;
            } else {
              const parts = dirInfo2.get<Pinned<DirInfo>>().absPath;
              const absPath = absPathIn(bufsStorageGet()!.esmAbsolutePackagePath, [parts, letters("node_modules"), esm_.name]);
              absPackagePath = absPath !== null ? absPath.asSlice() : null;
            }
            if (absPackagePath !== null) {
              const absPackagePath2 = absPackagePath;
              const pkgDirInfo = caught(() => scopeThis.dirInfoCached(absPackagePath2), ThrownResolverErrorError);
              if (!(pkgDirInfo instanceof ThrownResolverErrorError) && pkgDirInfo !== null) {
                scopeThis.extensionOrder =
                  kind === ImportKind.Url || kind === ImportKind.AtConditional || kind === ImportKind.At
                    ? ExtOrder.Css
                    : scopeThis.opts.extensionOrder.kind(kind, true);
                const packageJson = pkgDirInfo.get<Pinned<DirInfo>>().packageJson;
                if (packageJson !== null) {
                  const exportsMap = packageJson.exports;
                  if (exportsMap !== null) {
                    // The condition set is determined by the kind of import
                    // NOTE: keeping a single
                    // `ESModule` (which holds `&mut this.debugLogs`) alive across a
                    // `&mut self` call is aliased-&mut UB. Build a fresh short-lived
                    // `ESModule` per `resolve` call so its borrow ends before
                    // `this.handleEsmResolution` re-borrows `self`.
                    // Resolve against the path "/", then join it with the absolute
                    // directory path. This is done because ESM package resolution uses
                    // URLs while our path resolution uses file system paths. We don't
                    // want problems due to Windows paths, which are very unlike URL
                    // paths. We also want to avoid any "%" characters in the absolute
                    // directory path accidentally being interpreted as URL escapes.
                    const room = pinned(
                      new ESModule(
                        scopeThis.debugLogs,
                        kind === ImportKind.Require || kind === ImportKind.RequireResolve
                          ? scopeThis.opts.conditions.require
                          : kind === ImportKind.At || kind === ImportKind.AtConditional
                            ? scopeThis.opts.conditions.style
                            : scopeThis.opts.conditions.import_,
                        init(),
                      ),
                    );
                    const esmResolution = pinned(room.resolve(letters("/"), esm_.subpath, exportsMap.root));
                    // ESModule temporary dropped here; `self` is unborrowed.
                    if (
                      matchStatusIsSuccess(
                        scopeThis.handleEsmResolution(esmResolution, absPackagePath2, kind, packageJson, esm_.subpath, out),
                      )
                    ) {
                      out.isNodeModule = true;
                      return { kind: MatchStatusKind.Success };
                    }
                    // Some popular packages forget to include the extension in their
                    // exports map, so we try again without the extension.
                    //
                    // This is useful for browser-like environments
                    // where you want a file extension in the URL
                    // pathname by convention. Vite does this.
                    //
                    // React is an example of a package that doesn't include file extensions.
                    // {
                    //     "exports": {
                    //         ".": "./index.js",
                    //         "./jsx-runtime": "./jsx-runtime.js",
                    //     }
                    // }
                    //
                    // We limit this behavior just to ".js" files.
                    const extname = extension(esm_.subpath);
                    if (isText(extname, ".js") && esm_.subpath.length > 3) {
                      const room = pinned(
                        new ESModule(
                          scopeThis.debugLogs,
                          kind === ImportKind.Require || kind === ImportKind.RequireResolve
                            ? scopeThis.opts.conditions.require
                            : kind === ImportKind.At || kind === ImportKind.AtConditional
                              ? scopeThis.opts.conditions.style
                              : scopeThis.opts.conditions.import_,
                          init(),
                        ),
                      );
                      const esmResolution = pinned(
                        room.resolve(letters("/"), esm_.subpath.subarray(0, esm_.subpath.length - 3), exportsMap.root),
                      );
                      if (
                        matchStatusIsSuccess(
                          scopeThis.handleEsmResolution(esmResolution, absPackagePath2, kind, packageJson, esm_.subpath, out),
                        )
                      ) {
                        out.isNodeModule = true;
                        return { kind: MatchStatusKind.Success };
                      }
                    }
                    // if they hid "package.json" from "exports", still allow importing it.
                    if (isText(esm_.subpath, "./package.json")) {
                      // NOTE: PackageJSON.source.path is bun_paths::fs::Path<'static>; convert
                      // to the resolver's interned crate::fs::Path<'static> via its text.
                      // `Path.isNodeModule()` checks
                      // `lastIndexOf(name.dir, SEP++"node_modules"++SEP)`, i.e. a
                      // separator-bounded directory component on `name.dir` (not a
                      // bare substring of the full text). `bun_paths::fs::Path<'static>`
                      // doesn't carry that method, so re-derive via the resolver's
                      // `Path` (already done one line up for `pathPair.primary`).
                      const pathPair = pinned(new PathPair(Path.init(packageJson.source.path.text), null));
                      const dirnameFd = pkgDirInfo.get<Pinned<DirInfo>>().getFileDescriptor();
                      const isNodeModule = Path.init(packageJson.source.path.text).isNodeModule();
                      out.become(
                        new MatchResult(
                          pathPair.moved(),
                          dirnameFd,
                          /* fileFd */ FD_INVALID,
                          isNodeModule,
                          packageJson,
                          dirInfo2,
                          ModuleType.Unknown,
                          /* isExternal */ false,
                        ),
                      );
                      return { kind: MatchStatusKind.Success };
                    }
                    return { kind: MatchStatusKind.NotFound };
                  }
                }
              }
            }
          }
          if (matchStatusIsSuccess(scopeThis.loadAsFileOrDirectory(absPath, kind, out))) return { kind: MatchStatusKind.Success };
        }
        const p = dirInfo2.get<Pinned<DirInfo>>().getParent();
        if (p !== null) dirInfo2 = p;
        else break;
      }
      // The walk ended at a package in the global cache, which has no parent directory info.
      // Any `node_modules` seen on the way came in its tarball, so auto-install stays on.
      const packageJson = dirInfo2.get<Pinned<DirInfo>>().packageJson;
      if (packageJson !== null && packageJson.packageManagerPackageId !== INVALID_PACKAGE_ID) anyNodeModulesFolder = false;
    }
    // try resolve from `NODE_PATH`
    // https://nodejs.org/api/modules.html#loading-from-the-global-folders
    const envLoader = this_.getEnvLoader();
    const bytes = envLoader !== null ? envLoader.get(letters("NODE_PATH")) : null;
    const nodePath = bytes ?? NOTHING;
    if (nodePath.length !== 0) {
      const delim = ch(":");
      const iterator: Pinned<Split<u8, Bytes>> = new Split<u8, Bytes>(nodePath, given => given === delim, false);
      for (let path = iterator.next_2(); path !== null; path = iterator.next_2()) {
        if (path.length === 0) continue;
        const cwd = coreTopLevelDir();
        const path2 = typedSpelling(cwd, path, fromPortableRooted);
        const absPath = absPathIn(bufsStorageGet()!.nodeModulesCheck, [cowDeref_U8s(path2), asPath]);
        if (absPath === null) continue;
        const absPath2 = absPath.asSlice();
        const debug = this_.debugLogs;
        if (debug !== null) {
          debug.addNoteFmt(`Checking for a package in the NODE_PATH directory "${asUtf8(absPath2)}"`);
        }
        if (matchStatusIsSuccess(this_.loadAsFileOrDirectory(absPath2, kind, out))) return { kind: MatchStatusKind.Success };
      }
    }
    dirInfo2 = sourceDirInfo;
    // this is the magic!
    if (
      globalCacheCanUse(globalCache, anyNodeModulesFolder) &&
      this_.usePackageManager() &&
      esm_ !== null &&
      isNpmPackageName(esm_.name) &&
      !containsChar(asPath, ch("\\"))
    ) {
      // `require("a/b\\c")` misses what the project has under `a/b/c`.
      const esm = esm_.withAutoVersion();
      block: {
        // If the source directory doesn't have a node_modules directory, we can
        // check the global cache directory for a package.json file.
        //
        // NOTE (Stacked Borrows): `getPackageManager` returns the
        // `*mut dyn AutoInstaller` raw pointer; the body below re-borrows
        // `self` for `enqueueDependencyToResolve` / `debugLogs` /
        // `log()`. The PackageManager lives in a separate allocation, so
        // derive a raw pointer once and re-borrow per use — disjoint
        // from `self`'s storage.
        const manager = caught(
          () => resolverGetPackageManagerFor(this_, sourceDirInfo.get<Pinned<DirInfo>>().absPath),
          ThrownResolverErrorError,
        );
        if (manager instanceof ThrownResolverErrorError) {
          const err = manager.error;
          // One-time init reads the top-level directory, which
          // can fail at runtime (cwd deleted, EACCES, a dropped
          // network drive). Report it as a catchable resolve
          // error; the `Metadata.Resolve` msg carries the text
          // for `import.meta.resolveSync` & co.
          const topLevelDir2 = this_.fs!.topLevelDir();
          const offBecause: string | null =
            err.kind === ResolverErrorErrorKind.SecurityScannerConfigured
              ? "a security scanner is configured"
              : err.kind === ResolverErrorErrorKind.UnreadableConfig
                ? "a package.json or bunfig.toml cannot be read or parsed"
                : null;
          const log = this_.logMut();
          if (offBecause !== null) {
            const text = `Cannot find package "${asUtf8(importPath)}": auto-install is off because ${offBecause}. Run "bun install"`;
            log.addResolveError(null, RANGE_NONE, text, importPath, kind, { kind: AstErrorErrorKind.ModuleNotFound });
          } else {
            const text = `Cannot read directory "${asUtf8(topLevelDir2)}": ${errorName(err)} while resolving "${asUtf8(importPath)}"`;
            log.addResolveError(null, RANGE_NONE, text, importPath, kind, { kind: AstErrorErrorKind.ModuleNotFound });
          }
          return { kind: MatchStatusKind.Failure, value: err };
        }
        let dependencyVersion: DependencyVersion = DependencyVersion.default();
        let dependencyBehavior: Behavior = BEHAVIOR_PROD;
        let stringBuf: Bytes = esm.version;
        // The directory of the project's package.json that lists the package. A relative
        // path in the dependency's version, as in `file:../foo`, is resolved from here.
        let packageJsonDir: Bytes | null = null;
        let installedBuf: Pinned<Buf>;
        // const initial_pending_tasks = manager.pending_tasks;
        let x: u32;
        block2: {
          // A version in the import specifier takes priority over package.json and the
          // lockfile.
          let listingDir: BackRef<Pinned<DirInfo>, Pinned<DirInfo>> | null = esm_.version.length === 0 ? dirInfo2 : null;
          // Walk up from the source directory to the nearest package.json that lists the
          // package.
          for (;;) {
            if (listingDir === null) break;
            const packageJson = listingDir.get<Pinned<DirInfo>>().packageJsonForDependencies;
            if (packageJson === null) break;
            // check if this package.json was already added to the lockfile
            // and try to look up the dependency from there
            const resolveFromLockfile = packageJson.packageManagerPackageId !== INVALID_PACKAGE_ID;
            let dependenciesList: Lasting<Pinned<Dependency>[]>;
            if (resolveFromLockfile) {
              const dependencies = manager!.lockfilePackageDependencies(packageJson.packageManagerPackageId);
              // try to find this package name in the dependencies of the enclosing package
              stringBuf = manager!.lockfileStringBytes();
              dependenciesList = dependencies.get(manager!.lockfileDependenciesBuf());
            } else {
              // If you don't specify a version, default to the one chosen in your package.json
              stringBuf = cowDeref_U8s(packageJson.dependencies.sourceBuf);
              dependenciesList = packageJson.dependencies.map.getValues<Pinned<Dependency>, Vec<Pinned<Dependency>>, Pinned<Dependency>>();
            }
            for (let dependencyId = 0; dependencyId < dependenciesList.length; dependencyId++) {
              const dependency = dependenciesList[dependencyId];
              if (!isSame(stringSlice(dependency.name, stringBuf), esm.name)) continue;
              dependencyVersion = dependency.version.clone();
              dependencyBehavior = dependency.behavior;
              if (resolveFromLockfile) {
                const resolutions = manager!.lockfilePackageResolutions(packageJson.packageManagerPackageId);
                // found it!
                x = resolutions.get<u32>(manager!.lockfileResolutionsBuf())[dependencyId];
                break block2;
              }
              if (!packageJson.source.path.isNodeModule()) packageJsonDir = pathsDirname(packageJson.source.path.text);
              x = INVALID_PACKAGE_ID;
              break block2;
            }
            for (let i = 2 - 1; i >= 0; i--) {
              const group = PARSE_TABLE_6[i];
              const rows = packageJson.installedDependencyRows[i];
              const jsonTape = packageJson.jsonTape;
              const tape: Pinned<JsonTape> | null = jsonTape !== null && rows[0] < rows[1] ? jsonTape : null;
              const rows2: Lasting<PropertyJSON[]> = tape !== null ? tape.properties(rows) : [];
              for (let i2 = rows2.length - 1; i2 >= 0; i2--) {
                const row = rows2[i2];
                if (!isSame(row.key, esm.name)) continue;
                const f = (row: Pinned<PropertyJSON>): [Bytes, Behavior] | null => {
                  const str = jsonValueAsStr(row.value);
                  if (str === null) return null;
                  return [str, group.behavior];
                };
                const rowF = f(row);
                if (rowF === null) continue;
                if (resolveFromLockfile) continue;
                const [range, behavior] = rowF;
                const buf = pinned(concat(esm.name, range));
                const at = esm.name.length;
                const name = buf.room.subarray(0, at);
                const bufRange = buf.room.subarray(at, buf.length);
                const version = bunResolverParseDependency(
                  stringInit(buf.bytes(), name),
                  builderStringHash(name),
                  bufRange,
                  SlicedString.init(buf.bytes(), bufRange),
                  this_.logMut(),
                );
                if (version !== null) {
                  dependencyVersion = version;
                  dependencyBehavior = behavior;
                  installedBuf = buf;
                  stringBuf = installedBuf.bytes();
                  x = INVALID_PACKAGE_ID;
                  break block2;
                }
              }
            }
            const room = pinned(
              new Successors<BackRef<Pinned<DirInfo>, Pinned<DirInfo>>>(listingDir.get<Pinned<DirInfo>>().getParent(), up =>
                up.get<Pinned<DirInfo>>().getParent(),
              ),
            );
            let found: BackRef<Pinned<DirInfo>, Pinned<DirInfo>> | null = null;
            for (let up: BackRef<Pinned<DirInfo>, Pinned<DirInfo>> | null = room.iteratorNext(); up !== null; up = room.iteratorNext()) {
              const packageJsonForDependencies = up.get<Pinned<DirInfo>>().packageJsonForDependencies;
              if (packageJsonForDependencies === null || packageJsonForDependencies !== packageJson) {
                found = up;
                break;
              }
            }
            listingDir = found;
          }
          // If we get here, it means that the lockfile doesn't have this package at all.
          // we know nothing
          x = INVALID_PACKAGE_ID;
          break block2;
        }
        let resolvedPackageId: u32 = x;
        // Now, there are two possible states:
        // 1) We have resolved the package ID, either from the
        //    lockfile globally OR from the particular package.json
        //    dependencies list
        //
        // 2) We parsed the Dependency.Version but there is no
        //    existing resolved package ID
        // If its an exact version, we can just immediately look it up in the global cache and resolve from there
        // If the resolved package ID is _not_ invalid, we can just check
        // If this returns null, then it means we need to *resolve* the package
        // Even after resolution, we might still need to download the package
        // There are two steps here! Two steps!
        let packageDirInfo: BackRef<Pinned<DirInfo>, Pinned<DirInfo>> | null | ThrownResolverErrorError;
        block3: {
          // A workspace, a `file:` folder or a `link:` target is loaded from where it is
          // on disk, so there is nothing to resolve or download.
          if (resolvedPackageId === INVALID_PACKAGE_ID && esm_.version.length === 0) {
            const folder = manager!.projectFolder(esm.name, dependencyVersion, stringBuf, packageJsonDir);
            if (folder !== null) {
              const found = caught(() => this_.dirInfoCached(folder.asSlice()), ThrownResolverErrorError);
              if (!(!(found instanceof ThrownResolverErrorError) && found !== null)) {
                this_
                  .logMut()
                  .addErrorFmt<Pinned<Source> | null>(
                    null,
                    LOC_EMPTY,
                    `"${asUtf8(esm.name)}@${asUtf8(stringSlice(dependencyVersion.literal, stringBuf))}": folder "${asUtf8(folder.asSlice())}" does not exist`,
                  );
              }
              packageDirInfo = found;
              break block3;
            }
          }
          if (resolvedPackageId === INVALID_PACKAGE_ID) {
            if (dependencyVersion.tag() === DependencyVersionTag.Uninitialized) {
              const slicedString = SlicedString.init(esm.version, esm.version);
              stringBuf = esm.version;
              const v = manager!.parseDependency(stringInit(esm.name, esm.name), null, esm.version, slicedString, this_.logMut());
              if (v !== null) dependencyVersion = v;
              else break block;
            }
            const id = manager!.lockfileResolve(esm.name, dependencyVersion, stringBuf);
            if (id !== null) resolvedPackageId = id;
          }
          let resolution: Pinned<InstallTypesResolverHooksResolution>;
          if (resolvedPackageId !== INVALID_PACKAGE_ID) {
            resolution = manager!.lockfilePackageResolution(resolvedPackageId);
          } else {
            // unsupported or not found dependency, we might need to install it to the cache
            const ref = new Ref<u32>(resolvedPackageId);
            const res = this_.enqueueDependencyToResolve(packageJsonDir, esm, dependencyBehavior, ref, dependencyVersion, stringBuf);
            resolvedPackageId = ref.value;
            if (res !== null) {
              resolution = res;
            } else {
              // The registry has no such package or version, or the install failed.
              // The reason is already in the log.
              return { kind: MatchStatusKind.NotFound };
            }
          }
          let dirPathForResolution: Pinned<GenericPath<Pinned<HeapBackend>>> | ThrownErrorError;
          try {
            dirPathForResolution = manager!.pathForResolution(resolvedPackageId, resolution);
          } catch (e) {
            if (!(e instanceof ThrownErrorError)) throw e;
            dirPathForResolution = e;
          }
          if (dirPathForResolution instanceof ThrownErrorError) {
            const err = dirPathForResolution.error;
            // `pathForResolution` downloads a missing package itself. One that is
            // `Done` and still has no folder is disabled (not for this platform).
            if (err.kind === ErrorTag.FileNotFound && manager!.getPreinstallState(resolvedPackageId) === PreinstallState.Done) {
              // NOTE: `MatchResult.pathPair` is `Path<'static>`;
              // intern `importPath` so the disabled-module record
              // outlives this frame.
              let interned: Bytes;
              try {
                dirnameStoreInstance();
                interned = dirnameStoreAppendSlice(true, importPath);
              } catch (e) {
                if (!(e instanceof ThrownResolverErrorError)) throw e;
                unreachable();
              }
              const path = pinned(Path.init(interned));
              path.isDisabled = true;
              out.become(
                new MatchResult(
                  new PathPair(path.copy(), null),
                  /* dirnameFd */ FD_INVALID,
                  /* fileFd */ FD_INVALID,
                  /* isNodeModule */ false,
                  /* packageJson */ null,
                  /* dirInfo */ null,
                  ModuleType.Unknown,
                  /* isExternal */ false,
                ),
              );
              return { kind: MatchStatusKind.Success };
            }
            // The reason is already in the log.
            return { kind: MatchStatusKind.NotFound };
          }
          // The path is empty for a resolution that has no folder in the cache, such as a
          // git checkout. On Windows, opening "" would open the cwd.
          if (zStrIsEmpty(dirPathForResolution.asSlice())) return { kind: MatchStatusKind.NotFound };
          try {
            packageDirInfo = this_.dirInfoForResolution(dirPathForResolution.asSlice(), resolvedPackageId);
          } catch (e) {
            if (!(e instanceof ThrownResolverErrorError)) throw e;
            packageDirInfo = e;
          }
        }
        if (!(packageDirInfo instanceof ThrownResolverErrorError)) {
          const dirInfoToUse_ = packageDirInfo;
          if (dirInfoToUse_ !== null) {
            const absPackagePath = dirInfoToUse_.get<Pinned<DirInfo>>().absPath;
            const packageJson = dirInfoToUse_.get<Pinned<DirInfo>>().packageJson;
            if (packageJson !== null) {
              const exportsMap = packageJson.exports;
              if (exportsMap !== null) {
                // The condition set is determined by the kind of import
                // NOTE: reshaped for borrowck — see identical note above.
                // Resolve against the path "/", then join it with the absolute
                // directory path. This is done because ESM package resolution uses
                // URLs while our path resolution uses file system paths. We don't
                // want problems due to Windows paths, which are very unlike URL
                // paths. We also want to avoid any "%" characters in the absolute
                // directory path accidentally being interpreted as URL escapes.
                const room = pinned(
                  new ESModule(
                    this_.debugLogs,
                    kind === ImportKind.Require || kind === ImportKind.RequireResolve
                      ? this_.opts.conditions.require
                      : this_.opts.conditions.import_,
                    init(),
                  ),
                );
                const esmResolution = pinned(room.resolve(letters("/"), esm.subpath, exportsMap.root));
                if (matchStatusIsSuccess(this_.handleEsmResolution(esmResolution, absPackagePath, kind, packageJson, esm.subpath, out))) {
                  out.isNodeModule = true;
                  return { kind: MatchStatusKind.Success };
                }
                // Some popular packages forget to include the extension in their
                // exports map, so we try again without the extension.
                // (same comment as above)
                //
                // We limit this behavior just to ".js" files.
                const extname = extension(esm.subpath);
                if (isText(extname, ".js") && esm.subpath.length > 3) {
                  const room = pinned(
                    new ESModule(
                      this_.debugLogs,
                      kind === ImportKind.Require || kind === ImportKind.RequireResolve
                        ? this_.opts.conditions.require
                        : this_.opts.conditions.import_,
                      init(),
                    ),
                  );
                  const esmResolution = pinned(
                    room.resolve(letters("/"), esm.subpath.subarray(0, esm.subpath.length - 3), exportsMap.root),
                  );
                  if (matchStatusIsSuccess(this_.handleEsmResolution(esmResolution, absPackagePath, kind, packageJson, esm.subpath, out))) {
                    out.isNodeModule = true;
                    return { kind: MatchStatusKind.Success };
                  }
                }
                // if they hid "package.json" from "exports", still allow importing it.
                if (isText(esm.subpath, "./package.json")) {
                  const pathPair = pinned(new PathPair(Path.init(packageJson.source.path.text), null));
                  const dirnameFd = dirInfoToUse_.get<Pinned<DirInfo>>().getFileDescriptor();
                  const isNodeModule = packageJson.source.path.isNodeModule();
                  out.become(
                    new MatchResult(
                      pathPair.moved(),
                      dirnameFd,
                      /* fileFd */ FD_INVALID,
                      isNodeModule,
                      packageJson,
                      dirInfo2,
                      ModuleType.Unknown,
                      /* isExternal */ false,
                    ),
                  );
                  return { kind: MatchStatusKind.Success };
                }
                return { kind: MatchStatusKind.NotFound };
              }
            }
            const absPath = absPathIn(bufsStorageGet()!.nodeModulesCheck, [
              dirInfoToUse_.get<Pinned<DirInfo>>().absPath,
              cowDeref_U8s(pathInNodeModules(esm.subpath, kind, writtenIn)),
            ]);
            if (absPath === null) return { kind: MatchStatusKind.NotFound };
            const absPath2 = absPath.asSlice();
            const debug = this_.debugLogs;
            if (debug !== null) {
              debug.addNoteFmt(`Checking for a package in the directory "${asUtf8(absPath2)}"`);
            }
            if (matchStatusIsSuccess(this_.loadAsFileOrDirectory(absPath2, kind, out))) {
              out.isNodeModule = true;
              return { kind: MatchStatusKind.Success };
            }
          }
        } else {
          const err = packageDirInfo.error;
          return { kind: MatchStatusKind.Failure, value: err };
        }
      }
    }
    return { kind: MatchStatusKind.NotFound };
  }

  dirInfoForResolution(dirPathMaybeTrailSlash: Bytes, packageId: u32): BackRef<Pinned<DirInfo>, Pinned<DirInfo>> | null {
    const dirPath = withoutTrailingSep(dirPathMaybeTrailSlash);
    Resolver.assertValidCacheKey(dirPath);
    let dirCacheInfoResult = this.dirCache!.getOrPut(dirPath);
    if (dirCacheInfoResult.status === ItemStatus.Exists) {
      // we've already looked up this package before
      const slotPtr = slotPtrAt(dirCacheInfoResult.index);
      return slotPtr !== undefined ? dirInfoRefFromRaw(slotPtr) : null;
    }
    const rfs = this.rfsPtr();
    // Hold `entriesMutex` across the in-place `DirEntry` rewrite below and
    // the `dirInfoUncached` call, mirroring `dirInfoCachedMiss`: the
    // route loaders iterate the `DirEntry.data` map under this lock.
    const entriesUnlock = rfs!.entriesMutex.lockGuard();
    try {
      let cachedDirEntryResult: BunAllocResult = entriesMapGetOrPut(true, dirPath);
      // NOTE: always assigned by either the cached-hit arm or the
      // `needsIter` block below; null-init so rustc accepts the proof.
      let dirEntriesOption: Aim<EntriesOption> | null = null;
      let needsIter: boolean = true;
      let inPlace: Pinned<DirEntry> | null | undefined = undefined;
      const d = caught(() => openDirForIteration(fdCwd(), dirPath), ThrownSysErrorError);
      if (d instanceof ThrownSysErrorError) {
        const err = d.error;
        // TODO: handle this error better
        this.logMut().addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, `Unable to open directory: ${asUtf8(err.getName())}`);
        throw new ThrownResolverErrorError(errorFromSysErrorError(err));
      }
      const openDir: Fd = d;
      const index = cachedDirEntryResult.index;
      const self = entriesMapInner(true);
      if (!(index === NOT_FOUND || index === UNASSIGNED)) {
        const at = indexTypeIndex(index);
        const toItem: Aim<EntriesOption> | null = new ToItem<EntriesOption>(self.values, at);
        if (toItem !== null) {
          const cachedEntry = toItem as Aim<EntriesOption>;
          const entries = aimed<EntriesOption>(cachedEntry);
          if (entries.kind === EntriesOptionKind.Entries) {
            const entries2 = entries.value;
            if (!dirEntryIsStaleFor(entries2, this.generation)) {
              dirEntriesOption = cachedEntry;
              needsIter = false;
            } else {
              inPlace = entries2;
            }
          }
        }
      }
      if (needsIter) {
        const existing: Pinned<DirEntry> | null | undefined = inPlace;
        let bytes: Bytes;
        if (existing !== undefined) {
          bytes = existing.dir;
        } else {
          try {
            dirnameStoreInstance();
            bytes = dirnameStoreAppendSlice(true, dirPath);
          } catch (e) {
            if (!(e instanceof ThrownResolverErrorError)) throw e;
            unreachable();
          }
        }
        const newEntry = pinned(DirEntry.init(bytes, this.generation));
        // Pre-size `data` so the per-entry inserts below skip the
        // 1→2→4→…→N hashbrown rehash cascade from an empty table. 64
        // covers a typical node_modules package dir; larger dirs still
        // rehash from there (cheap relative to starting at 0).
        newEntry.filled().data.inner;
        const dirIterator = pinned(iterateDir(openDir));
        // Hoist the `FilenameStore` singleton resolve out of the per-entry loop
        // (see `DirEntry.addEntry` doc-comment) and reuse the appender state.
        const filenameStore = pinned(FilenameStoreAppender.new());
        for (;;) {
          const value = caught(() => dirIterator.next(), ThrownSysErrorError);
          if (!(!(value instanceof ThrownSysErrorError) && value !== null)) break;
          let entry: Pinned<Entry> | null;
          try {
            const existing: Pinned<DirEntry> | null | undefined = inPlace;
            entry = newEntry.addEntryWithStoreWhenAsked(existing !== undefined ? existing.filled().data : null, value, filenameStore);
          } catch (e) {
            if (!(e instanceof ThrownResolverErrorError)) throw e;
            unreachable();
          }
        }
        const existing2: Pinned<DirEntry> | null | undefined = inPlace;
        if (existing2 !== undefined) existing2.filled().data.inner.clear();
        if (this.storeFd) newEntry.fd = openDir;
        // NOTE: see `dirInfoCachedMaybeLog` — `DirEntry.data` holds a `NonNull`,
        // so a zeroed slot is UB; box `newEntry` directly for the fresh case.
        const p: Pinned<DirEntry> | null | undefined = inPlace;
        let dirEntriesPtr: Pinned<DirEntry> | null;
        if (p !== undefined) {
          p.become(newEntry);
          dirEntriesPtr = p;
        } else {
          dirEntriesPtr = intoRaw(newEntry);
        }
        let entriesOption: Aim<EntriesOption> | null;
        try {
          const ref = new Ref<BunAllocResult>(cachedDirEntryResult);
          try {
            entriesOption = entriesMapPut(true, ref, { kind: EntriesOptionKind.Entries, value: dirEntriesPtr! });
          } finally {
            cachedDirEntryResult = ref.value;
          }
        } catch (e) {
          if (!(e instanceof ThrownResolverErrorError)) throw e;
          unreachable();
        }
        dirEntriesOption = entriesOption;
      }
      // We must initialize it as empty so that the result index is correct.
      // This is important so that browser_scope has a valid index.
      let dirInfoPtr: Pinned<DirInfo> | null;
      try {
        const ref = new Ref<BunAllocResult>(dirCacheInfoResult);
        try {
          dirInfoPtr = putSlot(this.dirCache, ref, DirInfo.default());
        } finally {
          dirCacheInfoResult = ref.value;
        }
      } catch (e) {
        if (!(e instanceof ThrownResolverErrorError)) throw e;
        unreachable();
      }
      const dirEntriesDir = entriesOptionEntries(aimed(dirEntriesOption!)).dir;
      // already `*mut EntriesOption` — pass raw, no intermediate `&mut` retag
      // Packages in the global disk cache are top-level, we shouldn't try
      // to check for a parent package.json
      this.dirInfoUncached(
        dirInfoPtr,
        dirEntriesDir,
        dirEntriesOption,
        dirCacheInfoResult,
        cachedDirEntryResult.index,
        null,
        NOT_FOUND,
        openDir,
        packageId,
      );
      return dirInfoRefFromRaw(dirInfoPtr);
    } finally {
      mutexGuardDrop(entriesUnlock);
    }
  }

  enqueueDependencyToResolve(
    packageJsonDir: Bytes | null,
    esm: Package,
    behavior: Behavior,
    inputPackageId_: Ref<u32>,
    version: DependencyVersion,
    versionBuf: Bytes,
  ): Pinned<InstallTypesResolverHooksResolution> | null {
    const debug = this.debugLogs;
    if (debug !== null) {
      debug.addNoteFmt(`Enqueueing pending dependency "${asUtf8(esm.name)}@${asUtf8(esm.version)}"`);
    }
    const inputPackageId = inputPackageId_.value;
    // NOTE: see `managerPtr` note in `loadNodeModules` — split the
    // `&mut self` borrow by holding the PackageManager via raw pointer.
    // Init failure is unreachable in practice (`loadNodeModules`
    // initialized the manager before calling here), but propagate rather
    // than unwrap so the invariant isn't load-bearing for safety.
    let pmPtr: AutoInstaller | null | undefined;
    try {
      pmPtr = this.getPackageManager();
    } catch (e) {
      if (!(e instanceof ThrownResolverErrorError)) throw e;
      pmPtr = undefined;
    }
    if (pmPtr === undefined) return null;
    // we should never be trying to resolve a dependency that is already resolved
    if (inputPackageId === INVALID_PACKAGE_ID || inputPackageId === 0) {
      // All packages are enqueued to the root
      // because we download all the npm package dependencies
      const enqueueDependencyToRoot = pmPtr!.enqueueDependencyToRoot(esm.name, version, versionBuf, packageJsonDir, behavior);
      if (enqueueDependencyToRoot.kind === EnqueueResultKind.Resolution) {
        const { packageId, resolution } = enqueueDependencyToRoot;
        inputPackageId_.value = packageId;
        return resolution;
      }
      // NOTE: the non-root path is genuinely unimplemented; this is not a stub.
      return null;
    }
    unreachable();
  }

  handleEsmResolution(
    esmResolution: Pinned<ResolverPackageJsonResolution>,
    absPackagePath: Bytes,
    kind: ImportKind,
    packageJson: Pinned<PackageJSON>,
    packageSubpath: Bytes,
    out: Pinned<MatchResult>,
  ): MatchStatus {
    const status = this.loadEsmResolution(esmResolution, absPackagePath, kind, packageJson, packageSubpath, out);
    if (!matchStatusIsSuccess(status)) {
      if (this.esmFailure === null) this.esmFailure = esmResolution.status;
    }
    return status;
  }

  loadEsmResolution(
    esmResolution: Pinned<ResolverPackageJsonResolution>,
    absPackagePath: Bytes,
    kind: ImportKind,
    packageJson: Pinned<PackageJSON>,
    packageSubpath: Bytes,
    out: Pinned<MatchResult>,
  ): MatchStatus {
    const status = esmResolution.status;
    if (!(
      (status === Status.Inexact || status === Status.Exact || status === Status.ExactEndsWithStar) &&
      esmResolution.path.length !== 0 &&
      esmResolution.path[0] === SEP
    )) {
      return { kind: MatchStatusKind.NotFound };
    }
    const p = absPathIn(bufsStorageGet()!.esmAbsolutePackagePathJoined, [absPackagePath, withoutLeadingSep(esmResolution.path)]);
    if (p === null) {
      esmResolution.status = Status.ModuleNotFound;
      return { kind: MatchStatusKind.NotFound };
    }
    const absEsmPath = p.asSlice();
    const esmResolutionStatus = esmResolution.status;
    if (esmResolutionStatus === Status.Exact || esmResolutionStatus === Status.ExactEndsWithStar) {
      let result: BackRef<Pinned<DirInfo>, Pinned<DirInfo>> | null | undefined;
      try {
        result = this.dirInfoCached(pathsDirname(absEsmPath)!);
      } catch (e) {
        if (!(e instanceof ThrownResolverErrorError)) throw e;
        result = undefined;
      }
      const d = result !== undefined ? result : null;
      if (d === null) {
        esmResolution.status = Status.ModuleNotFound;
        return { kind: MatchStatusKind.NotFound };
      }
      const extensionOrder =
        kind === ImportKind.At || (kind as ImportKind) === ImportKind.AtConditional
          ? this.extensionOrder
          : this.opts.extensionOrder.kind(kind, d.get<Pinned<DirInfo>>().isInsideNodeModules());
      const base = basename(absEsmPath);
      // One `entriesMutex` critical section for the probe and the
      // listing fd: a concurrent resolver at a newer generation
      // rewrites the `DirEntry` in place under that lock. The entry
      // stays valid after unlock (EntryStore-owned).
      const entriesLock = this.rfsRef().entriesMutex.lockGuard();
      let lookedUp: [EntryLookup | null, Fd] | null;
      try {
        const entries = d.get<Pinned<DirInfo>>().getEntriesRefLocked(this.generation);
        lookedUp = entries !== null ? [entries.get(base), entries.fd] : null;
      } finally {
        mutexGuardDrop(entriesLock);
      }
      if (lookedUp === null) {
        esmResolution.status = Status.ModuleNotFound;
        return { kind: MatchStatusKind.NotFound };
      }
      const [entryLookup, dirnameFd] = lookedUp;
      const entryKind = entryLookup !== null ? entryLookup.entry.kind(this.rfsRef(), this.storeFd) : null;
      if (!(entryLookup !== null && entryKind !== EntryKind.Dangling)) {
        const endsWithStar = esmResolution.status === Status.ExactEndsWithStar;
        esmResolution.status = Status.ModuleNotFound;
        if (this.probeTargetExtensions(d, dirnameFd, packageJson, base, extensionOrder, endsWithStar, out)) {
          return { kind: MatchStatusKind.Success };
        }
        return { kind: MatchStatusKind.NotFound };
      }
      if (entryKind === EntryKind.Dir) {
        const endsWithStar = esmResolution.status === Status.ExactEndsWithStar;
        if (endsWithStar && this.probeTargetExtensions(d, dirnameFd, packageJson, base, extensionOrder, true, out)) {
          return { kind: MatchStatusKind.Success };
        }
        esmResolution.status = Status.UnsupportedDirectoryImport;
        // Try to have a friendly error message if people forget the "/index.js" suffix
        if (endsWithStar) {
          const dirInfoRef = caught(() => this.dirInfoCached(absEsmPath), ThrownResolverErrorError);
          if (!(dirInfoRef instanceof ThrownResolverErrorError) && dirInfoRef !== null) {
            for (const ext of this.opts.extOrderSlice(extensionOrder)) {
              const fileName = withSuffixIn(bufsStorageGet()!.loadAsFile, letters("index"), ext);
              if (fileName === null) continue;
              const indexQuery = dirInfoRef.get<Pinned<DirInfo>>().getEntry(this.generation, fileName);
              if (indexQuery !== null) {
                if (indexQuery.entry.kind(this.rfsRef(), this.storeFd) === EntryKind.File) {
                  const debug = this.debugLogs;
                  if (debug !== null) {
                    const ms = pinned(new Buf(1 + fileName.length));
                    ms.push(ch("/"));
                    ms.add(fileName);
                    const self = pinned(GenericPath.join([packageJson.name, packageSubpath]));
                    debug.addNoteFmt(`The import ${asUtf8(self.asSlice())} is missing the suffix ${asUtf8(ms.bytes())}`);
                  }
                  break;
                }
              }
            }
          }
        }
        return { kind: MatchStatusKind.NotFound };
      }
      const absoluteOutPath = entryLookup.entry.absPathOrFill(() => {
        return unfailing(() => dirnameStoreAppendSlice(true, absEsmPath), ThrownResolverErrorError);
      });
      const pkg = d.get<Pinned<DirInfo>>().packageJson;
      const moduleType = pkg !== null ? pkg.moduleType : ModuleType.Unknown;
      const pathPair = pinned(new PathPair(Path.initWithNamespace(absoluteOutPath, letters("file")), null));
      const fileFd = entryLookup.entry.getCache().fd;
      const resolvedDirInfoPackageJson = d.get<Pinned<DirInfo>>().packageJson ?? packageJson;
      out.become(
        new MatchResult(
          pathPair.moved(),
          dirnameFd,
          fileFd,
          /* isNodeModule */ true,
          resolvedDirInfoPackageJson,
          d,
          moduleType,
          /* isExternal */ false,
        ),
      );
      return { kind: MatchStatusKind.Success };
    }
    if (esmResolutionStatus === Status.Inexact) {
      // If this was resolved against an expansion key ending in a "/"
      // instead of a "*", we need to try CommonJS-style implicit
      // extension and/or directory detection.
      if (matchStatusIsSuccess(this.loadAsFileOrDirectory(absEsmPath, kind, out))) {
        out.isNodeModule = true;
        out.packageJson = out.packageJson ?? packageJson;
        return { kind: MatchStatusKind.Success };
      }
      esmResolution.status = Status.ModuleNotFound;
      return { kind: MatchStatusKind.NotFound };
    }
    unreachable();
  }

  /**
   * `exports`/`imports` target isn't a file: probe extensions like `loadAsFile` does.
   * `isWildcard` enables the extensionless probe (oven-sh/bun#29679). The
   * TypeScript rewrite (oven-sh/bun#10001) runs for every target, as in esbuild.
   *
   * Each probe goes through `DirInfo.getEntry` so the map walk happens
   * under `entriesMutex`; `dirnameFd` was captured under the caller's
   * critical section.
   */
  probeTargetExtensions(
    resolvedDirInfo: BackRef<Pinned<DirInfo>, Pinned<DirInfo>>,
    dirnameFd: Fd,
    packageJson: Pinned<PackageJSON>,
    base: Bytes,
    extensionOrder: ExtOrder,
    isWildcard: boolean,
    out: Pinned<MatchResult>,
  ): boolean {
    if (isWildcard && extension(base).length === 0) {
      for (const ext of this.opts.extOrderSlice(extensionOrder)) {
        const fileName = withSuffixIn(bufsStorageGet()!.loadAsFile, base, ext);
        if (fileName === null) continue;
        const extQuery = resolvedDirInfo.get<Pinned<DirInfo>>().getEntry(this.generation, fileName);
        if (extQuery !== null) {
          if (extQuery.entry.kind(this.rfsRef(), this.storeFd) === EntryKind.File) {
            const debug = this.debugLogs;
            if (debug !== null) {
              debug.addNoteFmt(`Resolved to "${asUtf8(fileName)}" by adding extension "${asUtf8(ext)}"`);
            }
            return this.buildWildcardMatch(resolvedDirInfo, dirnameFd, packageJson, extQuery, out);
          }
        }
      }
    }
    const lastDot = immutableLastIndexOfChar(base, ch("."));
    if (lastDot !== null) {
      const ext = base.subarray(lastDot);
      // `bun run --aot` finds `x.mts` for "./x.mjs" in a package too, like `bun build --compile --aot`.
      const tsExts = rewrittenFileExtensions(
        ext,
        () =>
          (resolvedDirInfo.get<Pinned<DirInfo>>().isNodeModules() || resolvedDirInfo.get<Pinned<DirInfo>>().isInsideNodeModules()) &&
          !this.opts.conditions.import_.containsKey(letters("aot")),
      );
      if (tsExts.length !== 0) {
        const segment = base.subarray(0, lastDot);
        for (const replacement of tsExts) {
          const fileName = withSuffixIn(bufsStorageGet()!.loadAsFile, segment, replacement);
          if (fileName === null) continue;
          const tsQuery = resolvedDirInfo.get<Pinned<DirInfo>>().getEntry(this.generation, fileName);
          if (tsQuery !== null) {
            if (tsQuery.entry.kind(this.rfsRef(), this.storeFd) === EntryKind.File) {
              const debug = this.debugLogs;
              if (debug !== null) {
                debug.addNoteFmt(`Rewrote "${asUtf8(base)}" to "${asUtf8(fileName)}"`);
              }
              return this.buildWildcardMatch(resolvedDirInfo, dirnameFd, packageJson, tsQuery, out);
            }
          }
        }
      }
    }
    return false;
  }

  buildWildcardMatch(
    resolvedDirInfo: BackRef<Pinned<DirInfo>, Pinned<DirInfo>>,
    dirnameFd: Fd,
    packageJson: Pinned<PackageJSON>,
    query: EntryLookup,
    out: Pinned<MatchResult>,
  ): boolean {
    const absPath = query.entry.absPathOrTryFillMaybeBytes(() => {
      let result: Bytes;
      try {
        const buildAbsPath = query.entry.buildAbsPath();
        if (buildAbsPath === null) return null;
        result = dirnameStoreAppendSlice(true, buildAbsPath.asSlice());
      } catch (e) {
        if (!(e instanceof ThrownResolverErrorError)) throw e;
        unreachable();
      }
      return result;
    });
    if (absPath === null) return false;
    const pkg = resolvedDirInfo.get<Pinned<DirInfo>>().packageJson;
    const moduleType = pkg !== null ? pkg.moduleType : ModuleType.Unknown;
    const pathPair = pinned(new PathPair(Path.initWithNamespace(absPath, letters("file")), null));
    const fileFd = query.entry.getCache().fd;
    const resolvedDirInfoPackageJson = resolvedDirInfo.get<Pinned<DirInfo>>().packageJson ?? packageJson;
    out.become(
      new MatchResult(
        pathPair.moved(),
        dirnameFd,
        fileFd,
        /* isNodeModule */ true,
        resolvedDirInfoPackageJson,
        resolvedDirInfo,
        moduleType,
        /* isExternal */ false,
      ),
    );
    return true;
  }

  resolveWithoutRemapping(
    sourceDirInfo: BackRef<Pinned<DirInfo>, Pinned<DirInfo>>,
    importPath: Bytes,
    kind: ImportKind,
    globalCache: GlobalCache,
    writtenIn: WrittenIn,
    out: Pinned<MatchResult>,
  ): MatchStatus {
    if (isPackagePath(importPath)) return this.loadNodeModules(importPath, kind, sourceDirInfo, globalCache, writtenIn, out);
    const resolved = absPathIn(bufsStorageGet()!.resolveWithoutRemapping, [sourceDirInfo.get<Pinned<DirInfo>>().absPath, importPath]);
    if (resolved === null) return { kind: MatchStatusKind.NotFound };
    return this.loadAsFileOrDirectory(resolved.asSlice(), kind, out);
  }

  parseTsconfig(file: Bytes, dirnameFd: Fd): Pinned<TSConfigJSON> | null {
    // Since tsconfig.json is cached permanently, in our DirEntries cache
    // we must use the global allocator
    const contents = pinned(fsReadFileAndClose(file, dirnameFd));
    // The file name needs to be persistent because it can have errors
    // and if those errors need to print the filename
    // then it will be undefined memory if we parse another tsconfig.json later
    const keyPath = unfailing(() => dirnameStoreAppendSlice(true, file), ThrownResolverErrorError);
    // `TSConfigJSON` owns copies of every field, so the bytes drop with `source`.
    const source = pinned(Source.initPathStringOwned(keyPath, contents));
    const fileDir = source.path.sourceDir();
    const r = TSConfigJSON.parse(this.getLog()!, source, this.caches.json);
    if (r === null) return null;
    if (r.hasBaseUrl()) {
      // this might leak
      if (!isAbsolute(r.baseUrl)) {
        // `baseUrl` can be longer than a path buffer. Joins against it are checked, so a long one never matches.
        const parts = coreTopLevelDir();
        const self = pinned(resolveKeepingSep([parts, fileDir, r.baseUrl]));
        r.baseUrl = kept(self.asSlice());
      }
    }
    if (r.paths.count() > 0 && (r.baseUrlForPaths.length === 0 || !isAbsolute(r.baseUrlForPaths))) {
      // this might leak
      const parts = coreTopLevelDir();
      const self = pinned(resolveKeepingSep([parts, fileDir, r.baseUrl]));
      r.baseUrlForPaths = kept(self.asSlice());
    }
    // NOTE: return the `Box` so the caller (`dirInfoUncached`) takes
    // ownership — intermediate configs in an extends-chain are dropped,
    // the final one is interned into the DirInfo cache.
    return r;
  }

  /** One of them may not exist. */
  static binDirs(): Vec<Bytes> {
    using made = BIN_FOLDERS.lock();
    return vecOf<Bytes>(made.unsynchronizedValue.constSlice().slice());
  }

  addBinDir(binPath: Bytes): void {
    const folders = BIN_FOLDERS.lock();
    try {
      if (!folders.unsynchronizedValue.constSlice().some(other => isSame(other, binPath))) {
        const stored = caught(() => dirnameStoreAppendSlice(true, binPath), ThrownResolverErrorError);
        if (!(stored instanceof ThrownResolverErrorError)) {
          failureOf(() => boundedArrayAlignedAppend<Bytes, 128>(folders.unsynchronizedValue, stored), ThrownOverflowError);
          return;
        }
      }
      return;
    } finally {
      folders.drop();
    }
  }

  parsePackageJson<ALLOW_DEPENDENCIES extends Exact<boolean>>(
    file: Bytes,
    dirnameFd: Fd,
    packageId: u32 | null,
    allowDependencies: ALLOW_DEPENDENCIES,
  ): Pinned<PackageJSON> | null {
    // NOTE: `IncludeDependencies` is a
    // const generic on `PackageJSON.parse`, `IncludeScripts` is runtime (it only
    // gates one branch).
    const includeScripts = this.careAboutScripts ? IncludeScripts.IncludeScripts : IncludeScripts.IgnoreScripts;
    const pkg = allowDependencies
      ? PackageJSON.parse(this, file, dirnameFd, packageId, includeScripts, IncludeDependencies.Local)
      : PackageJSON.parse(this, file, dirnameFd, packageId, includeScripts, IncludeDependencies.None);
    if (pkg === null) return null;
    return pkg;
  }

  dirInfoCached(path: Bytes): BackRef<Pinned<DirInfo>, Pinned<DirInfo>> | null {
    return this.dirInfoCachedMaybeLog(true, path);
  }

  readDirInfo(path: Bytes): BackRef<Pinned<DirInfo>, Pinned<DirInfo>> | null {
    return this.dirInfoCachedMaybeLog(false, path);
  }

  /** Like `readDirInfo`, but returns `null` instead of throwing an error. */
  readDirInfoIgnoreError(path: Bytes): BackRef<Pinned<DirInfo>, Pinned<DirInfo>> | null {
    "use inline";
    let result: BackRef<Pinned<DirInfo>, Pinned<DirInfo>> | null | undefined;
    try {
      result = this.dirInfoCachedMaybeLog(false, path);
    } catch (e) {
      if (!(e instanceof ThrownResolverErrorError)) throw e;
      result = undefined;
    }
    return result !== undefined ? result : null;
  }

  dirInfoCachedMaybeLog(enableLogging: boolean, rawInputPath: Bytes): BackRef<Pinned<DirInfo>, Pinned<DirInfo>> | null {
    // `this.mutex` is `&'static Mutex` (Copy) — bind it first so the guard
    // doesn't keep `self` borrowed across the body.
    const unlock = this.mutex.lockGuard();
    try {
      let inputPath = rawInputPath;
      if (isDotSlash(inputPath) || isText(inputPath, ".")) inputPath = this.fs!.topLevelDir();
      // A path longer than MAX_PATH_BYTES cannot name a real directory.
      // Bailing here also prevents overflowing `dirInfoUncachedPath`
      // below when called with user-controlled absolute import paths.
      if (inputPath.length >= MAX_PATH_BYTES) return null;
      // `PathName.init` leaves `.dir` empty when the separator is the
      // leading one (e.g. `/a.js`) or the path has no separator at all
      // (virtual/plugin specifiers). Callers like `finalizeResult` pass
      // that `.dir` straight through and already treat `null` as "skip",
      // so return it here instead of walking the cache with an empty key.
      // https://github.com/oven-sh/bun/issues/30429
      if (inputPath.length === 0) return null;
      // Filter out \\hello\, a UNC server path but without a share.
      // When there isn't a share name, such path is not considered to exist.
      // A non-absolute path has no DirInfo. Every caller already routes
      // `Ok(None)` into its fallback, so bail instead of panicking on a
      // path shape the caller produced.
      if (!isAbsolute(inputPath)) return null;
      const pathWithoutTrailingSlash = withoutTrailingSep(inputPath);
      Resolver.assertValidCacheKey(pathWithoutTrailingSlash);
      const topResult = this.dirCache!.getOrPut(pathWithoutTrailingSlash);
      if (topResult.status !== ItemStatus.Unknown) {
        const slot = this.dirCache!.atIndex(topResult.index);
        return slot !== null ? dirInfoRefFromSlot(slot) : null;
      }
      return this.dirInfoCachedMiss(enableLogging, inputPath, topResult);
    } finally {
      mutexGuardDrop(unlock);
    }
  }

  /**
   * Cold tail of [`dirInfoCachedMaybeLog`]: the directory walk +
   * `readdir` + `dirInfoUncached` fill that runs only on a cache miss.
   * Split out so the hot cache-hit path above doesn't pay the ~8.6 KB stack
   * frame (and the per-page stack-probe sequence) that the readdir
   * temporaries below force on every call.
   */
  dirInfoCachedMiss(enableLogging: boolean, inputPath: Bytes, topResult: BunAllocResult): BackRef<Pinned<DirInfo>, Pinned<DirInfo>> | null {
    "use cold";
    const dirInfoUncachedPathBuf = bufsStorageGet()!.dirInfoUncachedPath;
    let i: usize = 1;
    const queue = bufsStorageGet()!.dirEntryPathsToResolve;
    const inputPathLen = inputPath.length;
    dirInfoUncachedPathBuf.set(inputPath);
    // The slice spans one byte past the copied path so the NUL-splice/restore at
    // `inputPathLen` (queue index 0, processed last in the open-dir loop below)
    // writes through `path`'s own provenance. `inputPathLen < MAX_PATH_BYTES`
    // (checked in `dirInfoCachedMaybeLog`), so `input_path_len + 1` is
    // in-bounds of the `MAX_PATH_BYTES` buffer, which outlives this fn.
    const path = dirInfoUncachedPathBuf.subarray(0, inputPathLen + 1);
    queue[0] = new DirEntryResolveQueueItem(topResult, path.subarray(0, inputPathLen), /* safePath */ NOTHING, FD_INVALID);
    let topParent: BunAllocResult = new BunAllocResult(0n, NOT_FOUND, ItemStatus.NotFound);
    // NOTE: hold RealFS as a raw `*mut` so the entries-mutex/close-dirs
    // scopeguards can capture it by Copy without keeping a `this.rfsPtr()`
    // borrow live across the loop body (which calls `&mut self` methods).
    const rfs = this.rfsPtr();
    const entriesUnlock = rfs!.entriesMutex.lockGuard();
    try {
      const iterator = pinned(ancestors(path.subarray(0, inputPathLen)));
      let count = 0;
      for (let top = iterator.iteratorNext(); top !== null; top = iterator.iteratorNext()) {
        if (!(count++ >= 1)) continue;
        const result = this.dirCache!.getOrPut(top);
        if (result.status !== ItemStatus.Unknown) {
          topParent = result;
          break;
        }
        // Path has more uncached components than our fixed queue can hold.
        // This only happens for user-controlled absolute import paths with
        // hundreds of short components — no real directory is this deep.
        if (i >= 0x100) return null;
        queue[i] = new DirEntryResolveQueueItem(result, /* unsafePath */ top, /* safePath */ NOTHING, FD_INVALID);
        const slot = queue[i]!;
        const topEntry = entriesMapInner(true).get(top);
        if (topEntry !== null) {
          const entries = aimed<EntriesOption>(topEntry);
          if (entries.kind === EntriesOptionKind.Entries) {
            const entries2 = entries.value;
            slot.safePath = entries2.dir;
            slot.fd = entries2.fd;
          } else {
            if (isSame(top, root(top))) throw new ThrownResolverErrorError(getValueOfEntriesOption(aimed(topEntry)).canonicalError);
            break;
          }
        }
        i++;
      }
      let queueSliceLen: usize = i;
      let openDirCount: usize = 0;
      // When this function halts, any item not processed means it's not found.
      // NOTE: capture only what the cleanup needs by-value (store_fd) / by-Cell
      // (open_dir_count) so the guard doesn't pin `&mut self` across the loop
      // body. `needToCloseFiles()` is evaluated AT DROP TIME,
      // not snapshotted up-front — the loop body calls
      // `Fs.FileSystem.setMaxFd()` which can flip `needToCloseFiles()`
      // mid-walk. Reach the RealFS via the `&'static` singleton accessor
      // instead of capturing a raw `*mut RealFS` (the read is `&self`-only).
      const closeDirsStoreFd = this.storeFd;
      const guard = pinned(
        scopeguardGuard<true>(true, given => {
          const n = openDirCount;
          if (n > 0 && (!closeDirsStoreFd || FileSystem.get().fs.needToCloseFiles())) {
            const openDirs = subarray(bufsStorageGet()!.openDirs, 0, n);
            for (const openDir of openDirs) fdClose(openDir);
            return;
          }
        }),
      );
      try {
        // We want to walk in a straight line from the topmost directory to the desired directory
        // For each directory we visit, we get the entries, but not traverse into child directories
        // (unless those child directories are in the queue)
        // We go top-down instead of bottom-up to increase odds of reusing previously open file handles
        // "/home/jarred/Code/node_modules/react/cjs/react.development.js"
        //       ^
        // If we start there, we will traverse all of /home/jarred, including e.g. /home/jarred/Downloads
        // which is completely irrelevant.
        // After much experimentation...
        // - fts_open is not the fastest way to read directories. fts actually just uses readdir!!
        // - remember
        let safePath: Bytes | null = null;
        // Start at the top.
        while (queueSliceLen > 0) {
          const queueTop = pinned(queue[queueSliceLen - 1]!.clone());
          // Copy the `RawSlice` out so `.slice()` doesn't keep `queueTop` borrowed.
          const { unsafePath: qtUnsafePath, safePath: queueTopSafePath } = queueTop;
          queueSliceLen--;
          let openDir: Fd;
          if (fdIsValid(queueTop.fd)) {
            openDir = queueTop.fd;
          } else {
            // This saves us N copies of .toPosixPath
            // which was likely the perf gain from resolving directories relative to the parent directory, anyway.
            // `queue_top_unsafe_path.len()` is ≤ `inputPathLen` < `path.len()` for
            // every queue item, so this indexes in-bounds (the +1 sentinel slot for
            // queue index 0 — see the `path` construction above).
            const nulAt = qtUnsafePath.length;
            const prevChar = path[nulAt];
            const sentinel = zStrNulTerminate(path, nulAt);
            const openReq = caught(() => openDirAbsoluteZ(sentinel, new OpenDirOptions(false)), ThrownResolverErrorError);
            // Restore the byte we NUL-terminated above.
            // No early-return path exists between the write and here, so a guard is unnecessary.
            path[nulAt] = prevChar;
            if (!(openReq instanceof ThrownResolverErrorError)) {
              openDir = openReq;
            } else {
              const err = openReq.error;
              // Ignore "ENOTDIR" here so that calling "ReadDirectory" on a file behaves
              // as if there is nothing there at all instead of causing an error due to
              // the directory actually being a file. This is a workaround for situations
              // where people try to import from a path containing a file as a parent
              // directory. The "pnpm" package manager generates a faulty "NODE_PATH"
              // list which contains such paths and treating them as missing means we just
              // ignore them during path resolution.
              if (
                equalsError(err, { kind: ResolverErrorErrorKind.Sys, value: SystemErrno.ENOTDIR }) ||
                equalsError(err, { kind: ResolverErrorErrorKind.Sys, value: SystemErrno.EISDIR })
              )
                return null;
              // A permission-denied ancestor (sandboxed drive roots, x-only
              // shared dirs) is treated as opaque and empty, like the
              // ENOTDIR tolerance; the requested directory itself stays fatal.
              if (
                queueSliceLen > 0 &&
                ((err.kind === ResolverErrorErrorKind.Sys && err.value === SystemErrno.EPERM) ||
                  (err.kind === ResolverErrorErrorKind.Sys && err.value === SystemErrno.EACCES))
              ) {
                openDir = FD_INVALID;
              } else {
                const cachedDirEntryResult = unfailing(() => entriesMapGetOrPut(true, qtUnsafePath), ThrownResolverErrorError);
                // If we don't properly cache not found, then we repeatedly attempt to open the same directories,
                // which causes a perf trace that looks like this stupidity;
                //
                //   openat(dfd: CWD, filename: "node_modules/react", flags: RDONLY|DIRECTORY) = -1 ENOENT (No such file or directory)
                //   ...
                this.dirCache!.markNotFound(queueTop.result);
                entriesMapMarkNotFound(true, cachedDirEntryResult);
                if (!equalsError(err, { kind: ResolverErrorErrorKind.Sys, value: SystemErrno.ENOENT })) {
                  if (enableLogging) {
                    this.logMut().addErrorFmt<Pinned<Source> | null>(
                      null,
                      locDefault(),
                      `Cannot read directory "${asUtf8(qtUnsafePath)}": ${errorName(err)}`,
                    );
                  }
                }
                return null;
              }
            }
          }
          // `openDir` is INVALID for a permission-denied ancestor treated as
          // an opaque directory; there is nothing to track or close then.
          if (!fdIsValid(queueTop.fd) && fdIsValid(openDir)) {
            FileSystem.setMaxFd(openDir);
            // these objects mostly just wrap the file descriptor, so it's fine to keep it.
            bufsStorageGet()!.openDirs[openDirCount] = openDir;
            openDirCount += 1;
          }
          let dirPath: Bytes;
          if (queueTopSafePath.length !== 0) {
            dirPath = queueTopSafePath;
          } else {
            // ensure trailing slash
            if (safePath === null) {
              // Now that we've opened the topmost directory successfully, it's reasonable to store the slice.
              // `path` spans `input_path_len + 1` for the NUL-splice above; the
              // logical input is `path[..input_path_len]`.
              const input = path.subarray(0, inputPathLen);
              if (input[input.length - 1] !== SEP) safePath = dirnameStoreAppendParts(true, [input, bytesNear(SEP_STR)]);
              else safePath = dirnameStoreAppendSlice(true, input);
            }
            // Every path in the queue is a start of the input.
            const safePath2 = safePath!;
            let end: usize = qtUnsafePath.length;
            // Directories must always end in a trailing slash or else various bugs can occur.
            // This covers "what happens when the trailing"
            end += bitOf(safePath2.length > end && end > 0 && safePath2[end - 1] !== SEP && safePath2[end] === SEP);
            dirPath = safePath2.subarray(0, end);
          }
          let result: BunAllocResult;
          try {
            result = entriesMapGetOrPut(true, dirPath);
          } catch (e) {
            if (!(e instanceof ThrownResolverErrorError)) throw e;
            unreachable();
          }
          let cachedDirEntryResult = result as BunAllocResult;
          let dirEntriesOption: Aim<EntriesOption> | null = null;
          let needsIter: boolean = true;
          let inPlace: Pinned<DirEntry> | null | undefined = undefined;
          const index = cachedDirEntryResult.index;
          const self = entriesMapInner(true);
          if (!(index === NOT_FOUND || index === UNASSIGNED)) {
            const at = indexTypeIndex(index);
            const toItem: Aim<EntriesOption> | null = new ToItem<EntriesOption>(self.values, at);
            if (toItem !== null) {
              const cachedEntry = toItem as Aim<EntriesOption>;
              const entries = aimed<EntriesOption>(cachedEntry);
              if (entries.kind === EntriesOptionKind.Entries) {
                const entries2 = entries.value;
                if (!dirEntryIsStaleFor(entries2, this.generation)) {
                  dirEntriesOption = cachedEntry;
                  needsIter = false;
                } else {
                  inPlace = entries2;
                }
              }
            }
          }
          if (needsIter) {
            const existing: Pinned<DirEntry> | null | undefined = inPlace;
            let bytes: Bytes;
            if (existing !== undefined) {
              bytes = existing.dir;
            } else {
              try {
                dirnameStoreInstance();
                bytes = dirnameStoreAppendSlice(true, dirPath);
              } catch (e) {
                if (!(e instanceof ThrownResolverErrorError)) throw e;
                unreachable();
              }
            }
            const newEntry = pinned(DirEntry.init(bytes, this.generation));
            // Pre-size `data` so the per-entry inserts below skip the
            // 1→2→4→…→N hashbrown rehash cascade from an empty table. 64
            // covers a typical node_modules package dir; larger dirs
            // still rehash from there (cheap relative to starting at 0).
            newEntry.filled().data.inner;
            // A permission-denied ancestor has no fd to enumerate; its
            // entry set stays empty.
            if (fdIsValid(openDir)) {
              const dirIterator = pinned(iterateDir(openDir));
              // NOTE: `WrappedIterator.next` returns
              // `Result<Option<IteratorResult>>`, so use `?`-style break-on-error.
              // Hoist the `FilenameStore` singleton resolve out of the per-entry loop
              // (see `DirEntry.addEntry` doc-comment) and reuse the appender state.
              const filenameStore = pinned(FilenameStoreAppender.new());
              for (;;) {
                if (dirIterator.goesOn() && queueSliceLen > 0 && inPlace === undefined) {
                  newEntry.leaveUnread();
                  break;
                }
                const value = caught(() => dirIterator.next(), ThrownSysErrorError);
                if (!(!(value instanceof ThrownSysErrorError) && value !== null)) {
                  if (!(value instanceof ThrownSysErrorError) && value === null) break;
                  break;
                }
                let entry: Pinned<Entry> | null;
                try {
                  const existing: Pinned<DirEntry> | null | undefined = inPlace;
                  entry = newEntry.addEntryWithStoreWhenAsked(existing !== undefined ? existing.filled().data : null, value, filenameStore);
                } catch (e) {
                  if (!(e instanceof ThrownResolverErrorError)) throw e;
                  unreachable();
                }
              }
            }
            const existing2: Pinned<DirEntry> | null | undefined = inPlace;
            if (existing2 !== undefined) existing2.filled().data.inner.clear();
            newEntry.fd = this.storeFd ? openDir : FD_INVALID;
            // NOTE: `DirEntry.data` is a `HashMap`
            // (`NonNull` inside), so a zeroed slot is UB and `*ptr = new_entry` would drop it.
            // Box `newEntry` directly for the fresh case; assign-into only for `inPlace`.
            const p: Pinned<DirEntry> | null | undefined = inPlace;
            let dirEntriesPtr: Pinned<DirEntry> | null;
            if (p !== undefined) {
              p.become(newEntry);
              dirEntriesPtr = p;
            } else {
              dirEntriesPtr = intoRaw(newEntry);
            }
            // NOTE (Stacked Borrows): log BEFORE `entries.put` stores the
            // `&'static mut DirEntry` — a later read through the parent raw
            // pointer would pop that reference's Unique tag (the ordering
            // is unobservable).
            const ref = new Ref<BunAllocResult>(cachedDirEntryResult);
            let given: Aim<EntriesOption> | null;
            try {
              given = entriesMapPut(true, ref, { kind: EntriesOptionKind.Entries, value: dirEntriesPtr! });
            } finally {
              cachedDirEntryResult = ref.value;
            }
            dirEntriesOption = given;
          }
          // We must initialize it as empty so that the result index is correct.
          // This is important so that browser_scope has a valid index.
          const ref = new Ref<BunAllocResult>(queueTop.result);
          let given: Pinned<DirInfo> | null;
          try {
            given = putSlot(this.dirCache, ref, DirInfo.default());
          } finally {
            queueTop.result = ref.value;
          }
          const slotPtr = slotPtrAt(topParent.index);
          const parentDirPtr = slotPtr !== undefined ? dirInfoRefFromRaw(slotPtr) : null;
          this.dirInfoUncached(
            given,
            dirPath,
            dirEntriesOption,
            queueTop.result,
            cachedDirEntryResult.index,
            parentDirPtr,
            topParent.index,
            openDir,
            null,
          );
          topParent = queueTop.result;
          // Is the directory we're searching for actually a file?
          // (Unimplemented fast path: if this directory's entries already
          // contain the next queue entry's basename, the "directory" being
          // searched for is actually a file and resolution could bail early.)
          if (queueSliceLen === 0) return dirInfoRefFromRaw(given);
        }
        unreachable();
      } finally {
        guard.drop_5();
      }
      unreachable();
    } finally {
      mutexGuardDrop(entriesUnlock);
    }
    unreachable();
  }

  matchTsconfigPaths(
    tsconfig: Pinned<TSConfigJSON>,
    path: Bytes,
    kind: ImportKind,
    asWritten: boolean,
    out: Pinned<MatchResult>,
  ): MatchStatus {
    const debug = this.debugLogs;
    if (debug !== null) {
      debug.addNoteFmt(`Matching "${asUtf8(path)}" against "paths" in "${asUtf8(tsconfig.absPath)}"`);
    }
    const absBaseUrl = tsconfig.absBaseUrlForPaths();
    const debug2 = this.debugLogs;
    if (debug2 !== null) {
      debug2.addNoteFmt(`Using "${asUtf8(absBaseUrl)}" as "baseURL"`);
    }
    // Check for exact matches first
    // NOTE: ArrayHashMap has no `&self` (key,value) iterator; zip the
    // parallel `keys()`/`values()` slices (insertion order).
    const all = tsconfig.paths.getKeys();
    const values = tsconfig.paths.getValues<Pinned<Vec<Bytes>>, Vec<Pinned<Vec<Bytes>>>, Pinned<Vec<Bytes>>>();
    const count = Math.min(all.length, values.length);
    for (let i = 0; i < count; i++) {
      const key = all[i];
      const value = values[i];
      if (isSame(key, path)) {
        for (const originalPath of value.all()) {
          if (this.isTypeOnlyTsconfigPath(originalPath)) continue;
          let absoluteOriginalPath: Bytes = originalPath;
          if (!isAbsolute(absoluteOriginalPath)) {
            const p = absPathIn(bufsStorageGet()!.tsconfigPathAbs, [absBaseUrl, originalPath]);
            if (p !== null) absoluteOriginalPath = p.asSlice();
            else continue;
          }
          if (matchStatusIsSuccess(this.loadAsFileOrDirectory(absoluteOriginalPath, kind, out))) return { kind: MatchStatusKind.Success };
        }
      }
    }
    // If there is at least one match, only consider the one with the longest
    // prefix. This matches the behavior of the TypeScript compiler.
    const longestMatch = tsconfig.matchPathsWildcard(path);
    if (longestMatch !== null) {
      const debug = this.debugLogs;
      if (debug !== null) {
        debug.addNoteFmt(`Found a fuzzy match for "${asUtf8(longestMatch.prefix)}*${asUtf8(longestMatch.suffix)}" in "paths"`);
      }
      // Swap out the "*" in the original path for whatever the "*" matched
      const matchedText = path.subarray(longestMatch.prefix.length, path.length - longestMatch.suffix.length);
      const matchedText2 = cowDeref_U8s(pathForTsconfig(matchedText, asWritten));
      for (const originalPath of longestMatch.originalPaths) {
        if (this.isTypeOnlyTsconfigPath(originalPath)) continue;
        const substitutedBuf = bufsStorageGet()!.tsconfigMatchFullBuf3;
        // Build the substituted target path as a contiguous string. The
        // previous implementation split the target at '*' and rejoined
        // the pieces via the path joiner, which inserts a separator
        // between parts and so only worked when '*' sat on a segment
        // boundary. Substitute textually instead, then resolve once.
        const star = immutableIndexOfChar(originalPath, ch("*"));
        let substituted: Bytes;
        if (star !== null) {
          const before = originalPath.subarray(0, star);
          const after = originalPath.subarray(star + 1);
          const total = before.length + matchedText2.length + after.length;
          if (total > 4096) continue;
          concatInto(substitutedBuf, [before, matchedText2, after]);
          substituted = substitutedBuf.subarray(0, total);
        } else {
          substituted = originalPath;
        }
        // An absolute template (e.g. an expanded `${configDir}/src/*`)
        // is normalized on its own; a relative one joins `baseUrl` —
        // even when the substituted text happens to start with a
        // separator (key "~*" → target "*", import "~/util" →
        // matched_text "/util"), so strip leading separators first
        // since the joiner resets on a rooted part.
        const parts: [Bytes, Bytes] = isAbsolute(originalPath) ? [NOTHING, substituted] : [absBaseUrl, withoutLeadingSep(substituted)];
        const absoluteOriginalPath = absPathIn(bufsStorageGet()!.tsconfigMatchFullBuf, [parts[0], parts[1]]);
        if (absoluteOriginalPath === null) continue;
        if (matchStatusIsSuccess(this.loadAsFileOrDirectory(absoluteOriginalPath.asSlice(), kind, out))) {
          return { kind: MatchStatusKind.Success };
        }
      }
    }
    return { kind: MatchStatusKind.NotFound };
  }

  /**
   * A `paths` substitution written as a declaration file exists for type checking
   * only. Skip it, like esbuild's `matchTSConfigPaths` (which checks `.d.ts` only).
   * This looks at the tsconfig text, not the `*` expansion: `"@/*": ["./src/*"]`
   * must still resolve `import "@/env.d.ts"`.
   */
  isTypeOnlyTsconfigPath(substitution: Bytes): boolean {
    let ext: Bytes | null = null;
    for (const item of [DECLARATION_EXTS[0], DECLARATION_EXTS[1], DECLARATION_EXTS[2]] as const) {
      if (substitution.length >= item.length && eqIgnoreAsciiCase(substitution.subarray(substitution.length - item.length), item)) {
        ext = item;
        break;
      }
    }
    if (ext === null) return false;
    const debug = this.debugLogs;
    if (debug !== null) {
      debug.addNoteFmt(`Ignoring substitution "${asUtf8(substitution)}" because it ends in "${asUtf8(ext)}"`);
    }
    return true;
  }

  loadPackageImports(
    importPath: Bytes,
    dirInfo: BackRef<Pinned<DirInfo>, Pinned<DirInfo>>,
    kind: ImportKind,
    globalCache: GlobalCache,
    out: Pinned<MatchResult>,
  ): MatchStatus {
    const packageJson = dirInfo.get<Pinned<DirInfo>>().packageJson!;
    const debug = this.debugLogs;
    if (debug !== null) {
      debug.addNoteFmt(`Looking for ${asUtf8(importPath)} in "imports" map in ${asUtf8(packageJson.source.path.text)}`);
    }
    using indented = pinned(IndentedResolver.new(this));
    const this_ = indented.value;
    const importsMap = packageJson.imports!;
    if (importPath.length === 1 || startsWithText(importPath, "#/")) {
      const debug = this_.debugLogs;
      if (debug !== null) {
        debug.addNoteFmt(`The path "${asUtf8(importPath)}" must not equal "#" and must not start with "#/"`);
      }
      if (this_.esmFailure === null) this_.esmFailure = Status.InvalidModuleSpecifier as Status | null;
      return { kind: MatchStatusKind.NotFound };
    }
    // NOTE: keeping the `ESModule`'s borrow of `this.debugLogs` alive
    // across the subsequent `&mut self` calls would be aliased-&mut UB, so
    // the `ESModule` is constructed as a temporary whose
    // borrow of `this.debugLogs` ends as soon as `resolveImports` returns.
    const room = pinned(
      new ESModule(
        this_.debugLogs,
        kind === ImportKind.Require || kind === ImportKind.RequireResolve ? this_.opts.conditions.require : this_.opts.conditions.import_,
        init(),
      ),
    );
    const esmResolution = pinned(room.resolveImports(importPath, importsMap.root));
    if (esmResolution.status === Status.PackageResolve) {
      // https://github.com/oven-sh/bun/issues/4972
      // Resolve a subpath import to a Bun or Node.js builtin
      //
      // Code example:
      //
      //     import { readFileSync } from '#fs';
      //
      // package.json:
      //
      //     "imports": {
      //       "#fs": "node:fs"
      //     }
      //
      if (this_.opts.markBuiltinsAsExternal || targetIsBun(this_.opts.target)) {
        const alias = Alias.get(esmResolution.path, this_.opts.target, false);
        if (alias !== null) {
          out.become(
            new MatchResult(
              new PathPair(Path.init(alias.path), null),
              /* dirnameFd */ FD_INVALID,
              /* fileFd */ FD_INVALID,
              /* isNodeModule */ false,
              /* packageJson */ null,
              /* dirInfo */ null,
              ModuleType.Unknown,
              /* isExternal */ true,
            ),
          );
          return { kind: MatchStatusKind.Success };
        }
      }
      return this_.loadNodeModules(esmResolution.path, kind, dirInfo, globalCache, WrittenIn.ImportsField, out);
    }
    return this_.handleEsmResolution(esmResolution, packageJson.source.path.getName().dir, kind, packageJson, NOTHING, out);
  }

  checkBrowserMap<KIND extends Exact<BrowserMapPathKind>>(dirInfo: Pinned<DirInfo>, inputPath_: Bytes, kind: KIND): Bytes | null {
    const packageJson = dirInfo.packageJson;
    if (packageJson === null) return null;
    if (packageJson.browserMap.inner.count() === 0) return null;
    let inputPath = inputPath_;
    if (kind === BrowserMapPathKind.AbsolutePath) {
      const absPath = dirInfo.absPath;
      // Turn absolute paths into paths relative to the "browser" map location
      if (!startsWith(inputPath, absPath)) return null;
      inputPath = inputPath.subarray(absPath.length);
    }
    if (inputPath.length === 0 || (inputPath.length === 1 && (inputPath[0] === ch(".") || inputPath[0] === SEP))) return null;
    // Normalize the path so we can compare against it without getting confused by "./"
    const cleaned = pinned(GenericPath.new());
    cleaned.pushInside(inputPath);
    const cleaned2 = cleaned.asSlice();
    if (cleaned2.length === 1 && cleaned2[0] === ch(".")) return null;
    const checker = pinned(
      new BrowserMapPath(/* remapped */ NOTHING, cleaned2, inputPath, this.opts.extOrderSlice(this.extensionOrder), packageJson.browserMap),
    );
    if (checker.checkPath(inputPath)) return checker.remapped;
    // First try the import path as a package path
    if (isPackagePath(checker.inputPath)) {
      const dotRelative = withSuffixIn(bufsStorageGet()!.absToRel, letters("./"), checker.inputPath);
      if (dotRelative === null) return null;
      if ((kind as BrowserMapPathKind) === BrowserMapPathKind.AbsolutePath) {
        if (checker.checkPath(dotRelative)) return checker.remapped;
      } else {
        // Browserify allows a browser map entry of "./pkg" to override a package
        // path of "require('pkg')". This is weird, and arguably a bug. But we
        // replicate this bug for compatibility. However, Browserify only allows
        // this within the same package. It does not allow such an entry in a
        // parent package to override this in a child package. So this behavior
        // is disallowed if there is a "node_modules" folder in between the child
        // package and the parent package.
        const parent = dirInfo.getParent();
        const isInSamePackage = parent !== null ? !parent.get<Pinned<DirInfo>>().isNodeModules() : true;
        if (isInSamePackage && checker.checkPath(dotRelative)) return checker.remapped;
      }
    }
    // No bundler supports remapping ".", so we don't either
    // No bundler supports remapping ".", so we don't either
    return null;
  }

  loadFromMainField(
    path: Bytes,
    dirInfo: BackRef<Pinned<DirInfo>, Pinned<DirInfo>>,
    fieldRelPath: Bytes,
    field: Bytes,
    extensionOrder: ExtOrder,
    out: Pinned<MatchResult>,
  ): MatchStatus {
    // Is this a directory?
    const debug = this.debugLogs;
    if (debug !== null) {
      debug.addNoteFmt(`Found main field "${asUtf8(field)}" with path "${asUtf8(fieldRelPath)}"`);
    }
    using indented = pinned(IndentedResolver.new(this));
    const this_ = indented.value;
    // The field comes from package.json and can be any length.
    const fieldAbsPath = absPathIn(bufsStorageGet()!.fieldAbsPath, [path, fieldRelPath]);
    if (fieldAbsPath === null) return { kind: MatchStatusKind.NotFound };
    let fieldAbsPath2 = fieldAbsPath;
    if (this_.careAboutBrowserField) {
      // Potentially remap using the "browser" field
      const browserScope = dirInfo.get<Pinned<DirInfo>>().getEnclosingBrowserScope();
      if (browserScope !== null) {
        const browserJson = browserScope.get<Pinned<DirInfo>>().packageJson;
        if (browserJson !== null) {
          const remap = this_.checkBrowserMap(
            browserScope.get<Pinned<DirInfo>>(),
            fieldAbsPath2.asSlice(),
            BrowserMapPathKind.AbsolutePath,
          );
          if (remap !== null) {
            // Is the path disabled?
            if (remap.length === 0) {
              let result: Bytes;
              try {
                result = dirnameStoreAppendSlice(true, fieldAbsPath2.asSlice());
              } catch (e) {
                if (!(e instanceof ThrownResolverErrorError)) throw e;
                unreachable();
              }
              const path = pinned(Path.init(result));
              path.isDisabled = true;
              out.become(
                new MatchResult(
                  new PathPair(path.copy(), null),
                  /* dirnameFd */ FD_INVALID,
                  /* fileFd */ FD_INVALID,
                  /* isNodeModule */ false,
                  /* packageJson */ browserJson,
                  /* dirInfo */ null,
                  ModuleType.Unknown,
                  /* isExternal */ false,
                ),
              );
              return { kind: MatchStatusKind.Success };
            }
            // `remap` is relative to the package that owns the browser map.
            const remapped = absPathIn(bufsStorageGet()!.fieldAbsPath, [
              browserScope.get<Pinned<DirInfo>>().absPath,
              cowDeref_U8s(fromPortableRooted(remap)),
            ]);
            if (remapped !== null) fieldAbsPath2 = remapped;
            else return { kind: MatchStatusKind.NotFound };
          }
        }
      }
    }
    const fieldAbsPath3 = fieldAbsPath2.asSlice();
    // Is this a file?
    const result = this_.loadAsFile(fieldAbsPath3, extensionOrder);
    if (result !== null) {
      const packageJson = dirInfo.get<Pinned<DirInfo>>().packageJson;
      if (packageJson !== null) {
        out.become(
          new MatchResult(
            new PathPair(Path.init(result.path), null),
            result.dirnameFd,
            /* fileFd */ FD_INVALID,
            /* isNodeModule */ false,
            packageJson,
            /* dirInfo */ null,
            ModuleType.Unknown,
            /* isExternal */ false,
          ),
        );
        return { kind: MatchStatusKind.Success };
      }
      out.become(
        new MatchResult(
          new PathPair(Path.init(result.path), null),
          result.dirnameFd,
          /* fileFd */ FD_INVALID,
          /* isNodeModule */ false,
          /* packageJson */ null,
          /* dirInfo */ null,
          ModuleType.Unknown,
          /* isExternal */ false,
        ),
      );
      return { kind: MatchStatusKind.Success };
    }
    // Is it a directory with an index?
    let backRef: BackRef<Pinned<DirInfo>, Pinned<DirInfo>> | null | undefined;
    try {
      backRef = this_.dirInfoCached(fieldAbsPath3);
    } catch (e) {
      if (!(e instanceof ThrownResolverErrorError)) throw e;
      backRef = undefined;
    }
    const fieldDirInfo = backRef !== undefined ? backRef : null;
    if (fieldDirInfo === null) return { kind: MatchStatusKind.NotFound };
    return this_.loadAsIndexWithBrowserRemapping(fieldDirInfo, fieldAbsPath3, extensionOrder, out);
  }

  loadAsIndex(dirInfo: BackRef<Pinned<DirInfo>, Pinned<DirInfo>>, extensionOrder: ExtOrder, out: Pinned<MatchResult>): MatchStatus {
    // Try the "index" file with extensions
    // NOTE: index by `0..len` so each iteration takes a fresh short
    // borrow of `this.opts` that ends before `&mut self` is taken by
    // `loadIndexWithExtension` (matches `extraCjsExtensions` loop below).
    const n = this.opts.extOrderSlice(extensionOrder).length;
    for (let i = 0; i < n; i++) {
      // BACKREF: `RawSlice` detaches the `&this.opts` borrow so the loop
      // body can take `&mut self`. Backing `Box<[u8]>` is owned by
      // `this.opts` and never mutated while the resolver runs.
      const ext = this.opts.extOrderSlice(extensionOrder)[i];
      if (matchStatusIsSuccess(this.loadIndexWithExtension(dirInfo, ext, out))) return { kind: MatchStatusKind.Success };
    }
    // NOTE: index by `0..len` so each iteration takes a fresh short
    // borrow of `this.opts` that ends before `&mut self` is taken by
    // `loadIndexWithExtension` (avoids the forbidden lifetime-extension cast).
    const n2 = this.opts.extraCjsExtensions.length;
    for (let i = 0; i < n2; i++) {
      // BACKREF: see `RawSlice` note above — backing `Box<[u8]>` in
      // `extraCjsExtensions` is heap-stable for the resolver's life.
      const ext = this.opts.extraCjsExtensions[i];
      if (matchStatusIsSuccess(this.loadIndexWithExtension(dirInfo, ext, out))) return { kind: MatchStatusKind.Success };
    }
    return { kind: MatchStatusKind.NotFound };
  }

  loadIndexWithExtension(dirInfo: BackRef<Pinned<DirInfo>, Pinned<DirInfo>>, ext: Bytes, out: Pinned<MatchResult>): MatchStatus {
    const base = withSuffixIn(bufsStorageGet()!.extensionPath, letters("index"), ext);
    if (base === null) return { kind: MatchStatusKind.NotFound };
    // Lookup + listing fd in one critical section (see `DirInfo.getEntry`
    // for the rewrite this guards against); the fd gate matches
    // `DirInfo.getFileDescriptor`.
    const entriesLock = this.rfsRef().entriesMutex.lockGuard();
    let lookedUp: [EntryLookup | null, Fd] | null;
    try {
      const entries = dirInfo.get<Pinned<DirInfo>>().getEntriesRefLocked(this.generation);
      lookedUp = entries !== null ? [entries.get(base), STORE_FILE_DESCRIPTORS ? entries.fd : FD_INVALID] : null;
    } finally {
      mutexGuardDrop(entriesLock);
    }
    if (lookedUp !== null && lookedUp[0] !== null) {
      const lookup = lookedUp[0];
      const dirnameFd = lookedUp[1];
      if (lookup.entry.kind(this.rfsRef(), this.storeFd) === EntryKind.File) {
        const outBuf = lookup.entry.absPathOrTryFillMaybeBytes(() => {
          const parts = dirInfo.get<Pinned<DirInfo>>().absPath;
          const outBuf_ = absPathIn(bufsStorageGet()!.index, [parts, base]);
          if (outBuf_ === null) return null;
          return unfailing(() => dirnameStoreAppendSlice(true, outBuf_.asSlice()), ThrownResolverErrorError);
        });
        if (outBuf === null) return { kind: MatchStatusKind.NotFound };
        const debug = this.debugLogs;
        if (debug !== null) {
          debug.addNoteFmt(`Found file: "${asUtf8(outBuf)}"`);
        }
        const packageJson = dirInfo.get<Pinned<DirInfo>>().packageJson;
        if (packageJson !== null) {
          out.become(
            new MatchResult(
              new PathPair(Path.init(outBuf), null),
              dirnameFd,
              /* fileFd */ FD_INVALID,
              /* isNodeModule */ false,
              packageJson,
              /* dirInfo */ null,
              ModuleType.Unknown,
              /* isExternal */ false,
            ),
          );
          return { kind: MatchStatusKind.Success };
        }
        out.become(
          new MatchResult(
            new PathPair(Path.init(outBuf), null),
            dirnameFd,
            /* fileFd */ FD_INVALID,
            /* isNodeModule */ false,
            /* packageJson */ null,
            /* dirInfo */ null,
            ModuleType.Unknown,
            /* isExternal */ false,
          ),
        );
        return { kind: MatchStatusKind.Success };
      }
    }
    const debug = this.debugLogs;
    if (debug !== null) {
      debug.addNoteFmt(`Failed to find file: "${asUtf8(dirInfo.get<Pinned<DirInfo>>().absPath)}/${asUtf8(base)}"`);
    }
    return { kind: MatchStatusKind.NotFound };
  }

  loadAsIndexWithBrowserRemapping(
    dirInfo: BackRef<Pinned<DirInfo>, Pinned<DirInfo>>,
    path_: Bytes,
    extensionOrder: ExtOrder,
    out: Pinned<MatchResult>,
  ): MatchStatus {
    // In order for our path handling logic to be correct, it must end with a trailing slash.
    let path = path_;
    if (!hasTrailingSep(path)) {
      const withSep = bufsStorageGet()!.remapPathTrailingSlash;
      let result: true | ThrownNameTooLong;
      try {
        withSep.set(path);
        withSep.pushTrailingSep();
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownNameTooLong)) throw e;
        result = e;
      }
      if (result instanceof ThrownNameTooLong) return { kind: MatchStatusKind.NotFound };
      path = withSep.asSlice();
    }
    if (this.careAboutBrowserField) {
      const browserScope = dirInfo.get<Pinned<DirInfo>>().getEnclosingBrowserScope();
      if (browserScope !== null) {
        const browserJson = browserScope.get<Pinned<DirInfo>>().packageJson;
        if (browserJson !== null) {
          const indexPaths = path;
          const indexAbsPath = absPathIn(bufsStorageGet()!.remapPath, [indexPaths, FIELD_REL_PATH]);
          if (indexAbsPath === null) return { kind: MatchStatusKind.NotFound };
          const remap = this.checkBrowserMap(browserScope.get<Pinned<DirInfo>>(), indexAbsPath.asSlice(), BrowserMapPathKind.AbsolutePath);
          if (remap !== null) {
            // Is the path disabled?
            if (remap.length === 0) {
              const path = pinned(
                Path.init(unfailing(() => dirnameStoreAppendSlice(true, indexAbsPath.asSlice()), ThrownResolverErrorError)),
              );
              path.isDisabled = true;
              out.become(
                new MatchResult(
                  new PathPair(path.copy(), null),
                  /* dirnameFd */ FD_INVALID,
                  /* fileFd */ FD_INVALID,
                  /* isNodeModule */ false,
                  /* packageJson */ browserJson,
                  /* dirInfo */ null,
                  ModuleType.Unknown,
                  /* isExternal */ false,
                ),
              );
              return { kind: MatchStatusKind.Success };
            }
            // `remap` is relative to the browser scope, which may be an ancestor of `path`.
            const newPaths = browserScope.get<Pinned<DirInfo>>().absPath;
            const newPaths2 = cowDeref_U8s(fromPortableRooted(remap));
            const remappedAbs = absPathIn(bufsStorageGet()!.remapPath, [newPaths, newPaths2]);
            if (remappedAbs === null) return { kind: MatchStatusKind.NotFound };
            const remappedAbs2 = remappedAbs.asSlice();
            // Is this a file
            const fileResult = this.loadAsFile(remappedAbs2, extensionOrder);
            if (fileResult !== null) {
              out.become(
                new MatchResult(
                  new PathPair(Path.init(fileResult.path), null),
                  fileResult.dirnameFd,
                  /* fileFd */ FD_INVALID,
                  /* isNodeModule */ false,
                  /* packageJson */ null,
                  /* dirInfo */ null,
                  ModuleType.Unknown,
                  /* isExternal */ false,
                ),
              );
              return { kind: MatchStatusKind.Success };
            }
            // Is it a directory with an index?
            const newDir = caught(() => this.dirInfoCached(remappedAbs2), ThrownResolverErrorError);
            if (!(newDir instanceof ThrownResolverErrorError) && newDir !== null) {
              if (matchStatusIsSuccess(this.loadAsIndex(newDir, extensionOrder, out))) return { kind: MatchStatusKind.Success };
            }
            return { kind: MatchStatusKind.NotFound };
          }
        }
      }
    }
    return this.loadAsIndex(dirInfo, extensionOrder, out);
  }

  loadAsFileOrDirectory(path: Bytes, kind: ImportKind, out: Pinned<MatchResult>): MatchStatus {
    const extensionOrder = this.extensionOrder;
    // Is this a file?
    const file = this.loadAsFile(path, extensionOrder);
    if (file !== null) {
      // Determine the package folder by looking at the last node_modules/ folder in the path
      const nmSeg = bytesNear(new __AssertStr(CONCAT_STR).x);
      const lastNodeModulesFolder = lastIndexOf(file.path, nmSeg);
      if (lastNodeModulesFolder !== null) {
        const nodeModulesFolderOffset = lastNodeModulesFolder + nmSeg.length;
        // Determine the package name by looking at the next separator
        const packageNameLength = immutableIndexOfChar(file.path.subarray(nodeModulesFolderOffset), SEP);
        if (packageNameLength !== null) {
          const packageDirInfo = caught(
            () => this.dirInfoCached(file.path.subarray(0, nodeModulesFolderOffset + packageNameLength)),
            ThrownResolverErrorError,
          );
          if (!(packageDirInfo instanceof ThrownResolverErrorError) && packageDirInfo !== null) {
            const packageJson = packageDirInfo.get<Pinned<DirInfo>>().packageJson;
            if (packageJson !== null) {
              out.become(
                new MatchResult(
                  new PathPair(Path.init(file.path), null),
                  file.dirnameFd,
                  file.fileFd,
                  /* isNodeModule */ false,
                  packageJson,
                  /* dirInfo */ null,
                  ModuleType.Unknown,
                  /* isExternal */ false,
                ),
              );
              return { kind: MatchStatusKind.Success };
            }
          }
        }
      }
      out.become(
        new MatchResult(
          new PathPair(Path.init(file.path), null),
          file.dirnameFd,
          file.fileFd,
          /* isNodeModule */ false,
          /* packageJson */ null,
          /* dirInfo */ null,
          ModuleType.Unknown,
          /* isExternal */ false,
        ),
      );
      return { kind: MatchStatusKind.Success };
    }
    // Is this a directory?
    const debug = this.debugLogs;
    if (debug !== null) {
      debug.addNoteFmt(`Attempting to load "${asUtf8(path)}" as a directory`);
    }
    using indented = pinned(IndentedResolver.new(this));
    const this_ = indented.value;
    // NOTE: `DirInfoRef` (not `&mut`).
    // The callees fetch `getEnclosingBrowserScope()` which can resolve
    // back to this same BSSMap slot — holding a `&mut` here would alias.
    const d = caught(() => this_.dirInfoCached(path), ThrownResolverErrorError);
    if (!(!(d instanceof ThrownResolverErrorError) && d !== null)) {
      if (!(d instanceof ThrownResolverErrorError) && d === null) return { kind: MatchStatusKind.NotFound };
      if (!(d instanceof ThrownResolverErrorError)) unreachable();
      return { kind: MatchStatusKind.NotFound };
    }
    let packageJson: Pinned<PackageJSON> | null = null;
    // Try using the main field(s) from "package.json"
    const pkgJson = d.get<Pinned<DirInfo>>().packageJson;
    if (pkgJson !== null) {
      packageJson = pkgJson as Pinned<PackageJSON> | null;
      if (pkgJson.mainFields.inner.count() > 0) {
        const mainFieldValues = pkgJson.mainFields;
        // BACKREF: `RawSlice` detaches the `&this.opts.mainFields`
        // borrow so the loop body can take `&mut self`. Backing
        // `Box<[Box<[u8]>]>` heap buffer is owned by `this.opts` and
        // never mutated during resolve.
        const mainFieldKeys = this_.opts.mainFields;
        // The bundler projects "user did not pass --main-fields" as an
        // explicit bool because the owned `Box<[Box<[u8]>]>` can never
        // alias a static default to compare pointers against.
        const autoMain = this_.opts.mainFieldsIsDefault;
        const debug = this_.debugLogs;
        if (debug !== null) {
          debug.addNoteFmt(`Searching for main fields in "${asUtf8(pkgJson.source.path.text)}"`);
        }
        for (const key of mainFieldKeys) {
          const fieldRelPath = mainFieldValues.get(key);
          if (fieldRelPath === null) {
            const debug = this_.debugLogs;
            if (debug !== null) {
              debug.addNoteFmt(`Did not find main field "${asUtf8(key)}"`);
            }
            continue;
          }
          if (
            !matchStatusIsSuccess(
              this_.loadFromMainField(path, d, fieldRelPath, key, isText(key, "main") ? ExtOrder.MainField : extensionOrder, out),
            )
          )
            continue;
          // If the user did not manually configure a "main" field order, then
          // use a special per-module automatic algorithm to decide whether to
          // use "module" or "main" based on whether the package is imported
          // using "import" or "require".
          //
          // "jsnext:main" is the historical name for "module" (same semantics:
          // an ESM entry point) and is in the browser default main-field list,
          // so it needs the same fallback or `require("pkg")` on a package
          // that only has `jsnext:main` + `main` (e.g. moment) resolves to the
          // ESM file and hands back `{ default }` instead of the CJS export.
          if (autoMain && (isText(key, "module") || isText(key, "jsnext:main"))) {
            const autoMainResult = pinned(MatchResult.default());
            let autoMainFound: boolean = false;
            const mainRelPath = mainFieldValues.get(letters("main"));
            if (mainRelPath !== null) {
              if (mainRelPath.length !== 0) {
                // Some packages have a "module" field without a "main" field but
                // still have an implicit "index.js" file. In that case, treat that
                // as the value for "main".
                autoMainFound = matchStatusIsSuccess(
                  this_.loadFromMainField(path, d, mainRelPath, letters("main"), ExtOrder.MainField, autoMainResult),
                );
              }
            } else {
              autoMainFound = matchStatusIsSuccess(this_.loadAsIndexWithBrowserRemapping(d, path, ExtOrder.MainField, autoMainResult));
            }
            if (autoMainFound) {
              // If both the "main" and "module" fields exist, use "main" if the
              // path is for "require" and "module" if the path is for "import".
              // If we're using "module", return enough information to be able to
              // fall back to "main" later if something ended up using "require()"
              // with this same path. The goal of this code is to avoid having
              // both the "module" file and the "main" file in the bundle at the
              // same time.
              //
              // Additionally, if this is for the runtime, use the "main" field.
              // If it doesn't exist, the "module" field will be used.
              if (this_.preferModuleField && kind !== ImportKind.Require) {
                const debug = this_.debugLogs;
                if (debug !== null) {
                  debug.addNoteFmt(
                    `Resolved to "${asUtf8(out.pathPair.primary.text)}" using the "${asUtf8(key)}" field in "${asUtf8(pkgJson.source.path.text)}"`,
                  );
                  debug.addNoteFmt(`The fallback path in case of "require" is ${asUtf8(autoMainResult.pathPair.primary.text)}`);
                }
                const primary = pinned(out.pathPair.primary.moved());
                out.pathPair.primary.become(Path.empty());
                out.become(
                  new MatchResult(
                    new PathPair(primary.copy(), autoMainResult.pathPair.primary.copy()),
                    out.dirnameFd,
                    autoMainResult.fileFd,
                    /* isNodeModule */ false,
                    packageJson,
                    /* dirInfo */ null,
                    ModuleType.Unknown,
                    /* isExternal */ false,
                  ),
                );
                return { kind: MatchStatusKind.Success };
              }
              const debug = this_.debugLogs;
              if (debug !== null) {
                debug.addNoteFmt(
                  `Resolved to "${asUtf8(autoMainResult.pathPair.primary.text)}" using the "main" field in "${asUtf8(pkgJson.source.path.text)}"`,
                );
              }
              autoMainResult.packageJson = packageJson;
              out.become(autoMainResult);
              return { kind: MatchStatusKind.Success };
            }
          }
          out.packageJson = out.packageJson ?? packageJson;
          return { kind: MatchStatusKind.Success };
        }
      }
    }
    // Look for an "index" file with known extensions
    if (matchStatusIsSuccess(this_.loadAsIndexWithBrowserRemapping(d, path, extensionOrder, out))) {
      out.packageJson = out.packageJson ?? packageJson;
      return { kind: MatchStatusKind.Success };
    }
    return { kind: MatchStatusKind.NotFound };
  }

  loadAsFile(path: Bytes, extensionOrder: ExtOrder): LoadResult | null {
    const debug = this.debugLogs;
    if (debug !== null) {
      debug.addNoteFmt(`Attempting to load "${asUtf8(path)}" as a file`);
    }
    using indented = pinned(IndentedResolver.new(this));
    const this_ = indented.value;
    const dirPath = withoutTrailingSep(pathsDirname(path) ?? path);
    // PORT — `dirEntry` is a slot in the BSSMap singleton (ARENA, see
    // LIFETIMES.tsv); wrap in `BackRef` so later `&mut self` calls
    // (debug_logs / load_extension / dirname_store) don't trip borrowck
    // while each read goes through safe `BackRef: Deref` (pointee outlives
    // holder by ARENA invariant).
    let result: EntriesOption | ThrownResolverErrorError;
    try {
      result = this_.rfsPtr()!.readDirectory(dirPath, null, this_.generation, this_.storeFd);
    } catch (e) {
      if (!(e instanceof ThrownResolverErrorError)) throw e;
      result = e;
    }
    if (result instanceof ThrownResolverErrorError) return null;
    const dirEntry = BackRef.newEntriesOption(result);
    const err = dirEntry.getEntriesOption();
    if (err.kind === EntriesOptionKind.Err) {
      const err2 = err.value;
      const originalErr = err2.originalErr;
      if (!(
        (originalErr.kind === ResolverErrorErrorKind.Sys && originalErr.value === SystemErrno.ENOENT) ||
        (originalErr.kind === ResolverErrorErrorKind.Sys && originalErr.value === SystemErrno.ENOTDIR)
      )) {
        this_
          .logMut()
          .addErrorFmt<Pinned<Source> | null>(
            null,
            LOC_EMPTY,
            `Cannot read directory "${asUtf8(dirPath)}": ${errorName(err2.originalErr)}`,
          );
      }
      return null;
    }
    // The name of a share is not an entry of the share.
    const base = bunPathsComponents(path).nextBack() ?? NOTHING;
    // Try the plain path without any extensions
    const debug2 = this_.debugLogs;
    if (debug2 !== null) {
      debug2.addNoteFmt(`Checking for file "${asUtf8(base)}" `);
    }
    // Each probe of the listing goes through `EntriesOption.lookup`, a
    // single `entriesMutex` critical section (see its doc for the
    // in-place rewrite this guards against).
    const entryLookup = entriesOptionLookup(dirEntry.getEntriesOption(), base);
    const [plainQuery, plainDirnameFd] = entryLookup;
    if (plainQuery !== null) {
      if (plainQuery.entry.kind(this_.rfsRef(), this_.storeFd) === EntryKind.File) {
        const debug = this_.debugLogs;
        if (debug !== null) {
          debug.addNoteFmt(`Found file "${asUtf8(base)}" `);
        }
        const absPath = plainQuery.entry.absPathOrTryFillMaybeBytes(() => {
          let bytes: Bytes;
          try {
            const buildAbsPath = plainQuery.entry.buildAbsPath();
            if (buildAbsPath === null) return null;
            bytes = dirnameStoreAppendSlice(true, buildAbsPath.asSlice());
          } catch (e) {
            if (!(e instanceof ThrownResolverErrorError)) throw e;
            unreachable();
          }
          return bytes;
        });
        if (absPath === null) return null;
        // The listing ignores case, so the test is made on what it answers.
        const outfileOfBuild = this_.outfileOfBuild;
        const isOutfileOfBuild = outfileOfBuild !== null && compareSourcePaths(outfileOfBuild, absPath) === 0;
        if (!isOutfileOfBuild) return new LoadResult(absPath, plainDirnameFd, plainQuery.entry.getCache().fd);
      }
    }
    const candidate = bufsStorageGet()!.loadAsFile;
    // Try the path with extensions
    const result2 = failureOf(() => candidate.set(path), ThrownNameTooLong);
    if (result2 instanceof ThrownNameTooLong) return null;
    const baseStart = path.length - base.length;
    // NOTE: index by `0..len` so each iteration takes a fresh short
    // borrow of `this.opts` that ends before `&mut self` is taken by
    // `loadExtension` (matches `extraCjsExtensions` loop below).
    const n = this_.opts.extOrderSlice(extensionOrder).length;
    for (let i = 0; i < n; i++) {
      // BACKREF: `RawSlice` detaches the `&this.opts` borrow so the loop
      // body can take `&mut self`. Backing `Box<[u8]>` is owned by
      // `this.opts` and never mutated while the resolver runs.
      const ext = this_.opts.extOrderSlice(extensionOrder)[i];
      const result = this_.loadExtension(candidate, baseStart, ext, dirEntry);
      if (result !== null) return result;
    }
    // NOTE: index by `0..len` so each iteration takes a fresh short
    // borrow of `this.opts` that ends before `&mut self` is taken by
    // `loadExtension` (avoids the forbidden lifetime-extension cast).
    const n2 = this_.opts.extraCjsExtensions.length;
    for (let i = 0; i < n2; i++) {
      // BACKREF: see `RawSlice` note above — backing `Box<[u8]>` in
      // `extraCjsExtensions` is heap-stable for the resolver's life.
      const ext = this_.opts.extraCjsExtensions[i];
      const result = this_.loadExtension(candidate, baseStart, ext, dirEntry);
      if (result !== null) return result;
    }
    // TypeScript-specific behavior: try rewriting ".js" to ".ts".
    const lastDot = immutableLastIndexOfChar(base, ch("."));
    if (lastDot !== null) {
      const ext = base.subarray(lastDot);
      const exts = rewrittenFileExtensions(
        ext,
        () => pathContainsNodeModulesFolder(path) && !this_.opts.conditions.import_.containsKey(letters("aot")),
      );
      if (exts.length !== 0) {
        for (const extToReplace of exts) {
          candidate.truncate(baseStart);
          const result = failureOf(() => candidate.extendFromSliceStackBackend(base.subarray(0, lastDot)), ThrownNameTooLong);
          if (result instanceof ThrownNameTooLong) continue;
          const result2 = failureOf(() => candidate.extendFromSliceStackBackend(extToReplace), ThrownNameTooLong);
          if (result2 instanceof ThrownNameTooLong) continue;
          const fileName = candidate.asSlice().subarray(baseStart);
          const [tsQuery, tsDirnameFd] = entriesOptionLookup(dirEntry.getEntriesOption(), fileName);
          if (tsQuery !== null) {
            if (tsQuery.entry.kind(this_.rfsRef(), this_.storeFd) === EntryKind.File) {
              const debug = this_.debugLogs;
              if (debug !== null) {
                debug.addNoteFmt(`Rewrote to "${asUtf8(fileName)}" `);
              }
              return new LoadResult(
                tsQuery.entry.absPathOrFill(() => {
                  const path = pinned(GenericPath.fromU8(tsQuery.entry.dir));
                  path.push(fileName);
                  return unfailing(() => filenameStoreAppendSlice(true, path.asSlice()), ThrownResolverErrorError);
                }),
                tsDirnameFd,
                tsQuery.entry.getCache().fd,
              );
            }
          }
          const debug = this_.debugLogs;
          if (debug !== null) {
            debug.addNoteFmt(`Failed to rewrite "${asUtf8(base)}" `);
          }
        }
      }
    }
    const debug3 = this_.debugLogs;
    if (debug3 !== null) {
      debug3.addNoteFmt(`Failed to find "${asUtf8(path)}" `);
    }
    if (WATCH_DIRECTORIES) {
      // For existent directories which don't find a match
      // Start watching it automatically,
      const watcher = this_.watcher;
      if (watcher !== null) {
        const dir = entriesOptionDir(dirEntry.getEntriesOption());
        if (dir !== null) {
          runBodyOfEither(() => {
            watcher.onMaybeWatchDirectory(dir);
          });
        }
      }
    }
    return null;
  }

  loadExtension(
    path: Pinned<GenericPath<Pinned<StackBackend<4096>>>>,
    baseStart: usize,
    ext: Bytes,
    dirEntry: BackRef<EntriesOption, Aim<EntriesOption>>,
  ): LoadResult | null {
    const buffer = pinned(path.save());
    let bufferLives = true;
    try {
      if (failsWith(() => buffer.path.extendFromSliceStackBackend(ext), ThrownNameTooLong)) return null;
      const fileName = buffer.path.asSlice().subarray(baseStart);
      const debug = this.debugLogs;
      if (debug !== null) {
        debug.addNoteFmt(`Checking for file "${asUtf8(buffer.path.asSlice())}" `);
      }
      const [extQuery, dirnameFd] = entriesOptionLookup(dirEntry.getEntriesOption(), fileName);
      if (extQuery !== null) {
        if (extQuery.entry.kind(this.rfsRef(), this.storeFd) === EntryKind.File) {
          const debug = this.debugLogs;
          if (debug !== null) {
            debug.addNoteFmt(`Found file "${asUtf8(buffer.path.asSlice())}" `);
          }
          // now that we've found it, we allocate it.
          return new LoadResult(
            extQuery.entry.absPathOrFill(() => {
              return unfailing(() => dirnameStoreAppendSlice(true, buffer.path.asSlice()), ThrownResolverErrorError);
            }),
            dirnameFd,
            extQuery.entry.getCache().fd,
          );
        }
      }
      return null;
    } finally {
      if (bufferLives) buffer.drop_2();
    }
  }

  dirInfoUncached(
    info: Pinned<DirInfo> | null,
    path: Bytes,
    entries: Aim<EntriesOption> | null,
    result: BunAllocResult,
    dirEntryIndex: IndexType,
    parent: BackRef<Pinned<DirInfo>, Pinned<DirInfo>> | null,
    parentIndex: IndexType,
    fd: Fd,
    packageId: u32 | null,
  ): void {
    const dirEntries = BackRef.new(entriesOptionEntries(aimed(entries!)));
    const info2 = info!;
    // .abs_real_path = path,
    info2.become(
      new DirInfo(
        parentIndex,
        /* enclosingBrowserScope */ NOT_FOUND,
        /* packageJsonForBrowserField */ null,
        /* enclosingTsconfigJson */ null,
        /* enclosingPackageJson */ null,
        /* packageJsonForModuleType */ null,
        /* packageJsonForDependencies */ null,
        path,
        /* entries */ dirEntryIndex,
        /* packageJson */ null,
        /* tsconfigJson */ null,
        /* absRealPath */ NOTHING,
        /* flags */ 0,
      ),
    );
    // A "node_modules" directory isn't allowed to directly contain another "node_modules" directory
    const base = basename(path);
    info2.flags = flagsSetPresent(info2.flags, FLAGS_IsNodeModules, isText(base, "node_modules"));
    // if (entries != null) {
    if (!info2.isNodeModules()) {
      const entry = dirEntries.get<Pinned<DirEntry>>().glance(letters("node_modules"));
      if (entry !== null) {
        const ref = new Ref<u8>(info2.flags);
        ref.value = flagsSetPresent(ref.value, FLAGS_HasNodeModules, entry.entry.kind(this.rfsRef(), this.storeFd) === EntryKind.Dir);
        info2.flags = ref.value;
      }
    }
    if (this.careAboutBinFolder) {
      if (info2.hasNodeModules()) {
        const self = pinned(GenericPath.fromParts([path, letters("node_modules/.bin")]));
        this.addBinDir(self.asSlice());
      } else if (info2.isNodeModules() && dirEntries.get<Pinned<DirEntry>>().glance(letters(".bin")) !== null) {
        const self = pinned(GenericPath.fromParts([path, letters(".bin")]));
        this.addBinDir(self.asSlice());
      }
    }
    // }
    if (parent !== null) {
      // Propagate the browser scope into child directories
      info2.enclosingBrowserScope = parent.get<Pinned<DirInfo>>().enclosingBrowserScope;
      info2.packageJsonForBrowserField = parent.get<Pinned<DirInfo>>().packageJsonForBrowserField;
      info2.enclosingTsconfigJson = parent.get<Pinned<DirInfo>>().enclosingTsconfigJson;
      const parentPackageJson = parent.get<Pinned<DirInfo>>().packageJson;
      if (parentPackageJson !== null) {
        // https://github.com/oven-sh/bun/issues/229
        if (parentPackageJson.name.length !== 0 || this.careAboutBinFolder)
          info2.enclosingPackageJson = parentPackageJson as Pinned<PackageJSON> | null;
        if (parentPackageJson.listsDependencies()) info2.packageJsonForDependencies = parentPackageJson as Pinned<PackageJSON> | null;
      }
      const enclosingPackageJson = info2.enclosingPackageJson;
      const parentEnclosingPackageJson = parent.get<Pinned<DirInfo>>().enclosingPackageJson;
      info2.enclosingPackageJson = enclosingPackageJson ?? parentEnclosingPackageJson;
      const packageJsonForDependencies = info2.packageJsonForDependencies;
      const packageJsonForDependencies2 = parent.get<Pinned<DirInfo>>().packageJsonForDependencies;
      info2.packageJsonForDependencies = packageJsonForDependencies ?? packageJsonForDependencies2;
      // Make sure "absRealPath" is the real path of the directory (resolving any symlinks)
      if (!this.opts.preserveSymlinks) {
        // The only caller that reaches this with `parent` set
        // (`dirInfoCachedMiss`) already holds `entriesMutex`, and that
        // mutex is non-recursive, so go through the `_locked` accessor.
        const parentEntries = parent.get<Pinned<DirInfo>>().getEntriesRefLocked(this.generation);
        if (parentEntries !== null) {
          const lookup = parentEntries.glance(base);
          if (lookup !== null) {
            const entriesFd = dirEntries.get<Pinned<DirEntry>>().fd;
            if (fdIsValid(entriesFd) && !fdIsValid(lookup.entry.getCache().fd) && this.storeFd) {
              // Every cached-`Entry` rewrite takes the per-entry mutex.
              const entryGuard = lookup.entry.mutex.lockGuard();
              try {
                lookup.entry.setCacheFd(entriesFd);
              } finally {
                mutexGuardDrop(entryGuard);
              }
            }
            let symlink = lookup.entry.symlink(this.rfsRef(), this.storeFd);
            if (symlink.length !== 0) {
              const logs = this.debugLogs;
              if (logs !== null) {
                const buf = pinned(new Buf());
                buf.addText('Resolved symlink "');
                addAsUtf8(buf, path);
                buf.addShort(0x22206f742022n, 6);
                addAsUtf8(buf, symlink);
                buf.push(34);
                logs.addNote(buf);
              }
              info2.absRealPath = symlink;
            } else if (parent.get<Pinned<DirInfo>>().absRealPath.length !== 0) {
              const joined = joinDirEntry(parent.get<Pinned<DirInfo>>().absRealPath, base);
              if (joined !== null) {
                // this might leak a little i'm not sure
                symlink = unfailing(() => dirnameStoreAppendSlice(true, joined.asSlice()), ThrownResolverErrorError);
                const logs = this.debugLogs;
                if (logs !== null) {
                  const buf = pinned(new Buf());
                  buf.addText('Resolved symlink "');
                  addAsUtf8(buf, path);
                  buf.addShort(0x22206f742022n, 6);
                  addAsUtf8(buf, symlink);
                  buf.push(34);
                  logs.addNote(buf);
                }
                // Every cached-`Entry` rewrite takes the per-entry mutex.
                const entryGuard = lookup.entry.mutex.lockGuard();
                try {
                  lookup.entry.setCacheSymlink(symlink);
                } finally {
                  mutexGuardDrop(entryGuard);
                }
                info2.absRealPath = symlink;
              }
            }
          }
        }
      }
      if (parent.get<Pinned<DirInfo>>().isNodeModules() || parent.get<Pinned<DirInfo>>().isInsideNodeModules()) {
        const ref = new Ref<u8>(info2.flags);
        ref.value = flagsSetPresent(ref.value, FLAGS_InsideNodeModules, true);
        info2.flags = ref.value;
      }
    }
    // Record if this directory has a package.json file
    if (this.opts.loadPackageJson) {
      const lookup = dirEntries.get<Pinned<DirEntry>>().glance(letters("package.json"));
      if (lookup !== null) {
        if (lookup.entry.kind(this.rfsRef(), this.storeFd) === EntryKind.File) {
          // A package in the global cache has a `packageId`, and keeps it even if its
          // tarball shipped a `node_modules` folder.
          let packageJson: Pinned<PackageJSON> | null;
          if (this.usePackageManager() && (packageId !== null || !info2.hasNodeModules()) && !info2.isNodeModules()) {
            let packageJSON: Pinned<PackageJSON> | null | undefined;
            try {
              packageJSON = this.parsePackageJson(path, STORE_FILE_DESCRIPTORS ? fd : FD_INVALID, packageId, true);
            } catch (e) {
              if (!(e instanceof ThrownResolverErrorError)) throw e;
              packageJSON = undefined;
            }
            packageJson = packageJSON !== undefined ? packageJSON : null;
          } else {
            let packageJSON: Pinned<PackageJSON> | null | undefined;
            try {
              packageJSON = this.parsePackageJson(path, STORE_FILE_DESCRIPTORS ? fd : FD_INVALID, null, false);
            } catch (e) {
              if (!(e instanceof ThrownResolverErrorError)) throw e;
              packageJSON = undefined;
            }
            packageJson = packageJSON !== undefined ? packageJSON : null;
          }
          info2.packageJson = packageJson;
          const pkg = info2.packageJson;
          if (pkg !== null) {
            if (pkg.browserMap.inner.count() > 0) {
              info2.enclosingBrowserScope = result.index;
              info2.packageJsonForBrowserField = pkg as Pinned<PackageJSON> | null;
            }
            if (pkg.name.length !== 0 || this.careAboutBinFolder) info2.enclosingPackageJson = pkg as Pinned<PackageJSON> | null;
            if (pkg.listsDependencies()) info2.packageJsonForDependencies = pkg as Pinned<PackageJSON> | null;
            const logs = this.debugLogs;
            if (logs !== null) {
              logs.addNoteFmt(`Resolved package.json in "${asUtf8(path)}"`);
            }
          }
        }
      }
    }
    info2.packageJsonForModuleType = info2.packageJson ?? (parent !== null ? parent.get<Pinned<DirInfo>>().packageJsonForModuleType : null);
    // Record if this directory has a tsconfig.json or jsconfig.json file
    if (this.opts.loadTsconfigJson) {
      let tsconfigPath: Pinned<GenericPath<Pinned<StackBackend<4097>>>> | null = null;
      const lookup = dirEntries.get<Pinned<DirEntry>>().glance(letters("tsconfig.json"));
      if (lookup !== null) {
        if (lookup.entry.kind(this.rfsRef(), this.storeFd) === EntryKind.File)
          tsconfigPath = absPathIn(bufsStorageGet()!.dirInfoUncachedFilename, [path, letters("tsconfig.json")]);
      }
      if (tsconfigPath === null) {
        const lookup = dirEntries.get<Pinned<DirEntry>>().glance(letters("jsconfig.json"));
        if (lookup !== null) {
          if (lookup.entry.kind(this.rfsRef(), this.storeFd) === EntryKind.File)
            tsconfigPath = absPathIn(bufsStorageGet()!.dirInfoUncachedFilename, [path, letters("jsconfig.json")]);
        }
      }
      const tsconfigpath = tsconfigPath;
      if (tsconfigpath !== null) {
        const fd2 = STORE_FILE_DESCRIPTORS ? fd : FD_ZERO;
        // It is for the resolvers that read it. What is wrong with it is not an error of
        // one that reads another in its place.
        const ignored = Log.init();
        const log = this.log;
        if (this.opts.tsconfigOverride !== null) this.log = ignored;
        const loaded = caught(() => this.loadTsconfig(tsconfigpath.asSlice(), fd2), ThrownResolverErrorError);
        this.log = log;
        // A leaked Box, interned into DirInfo: it outlives the resolver.
        if (loaded instanceof ThrownResolverErrorError) throw loaded;
        info2.tsconfigJson = loaded !== null ? loaded : null;
        info2.enclosingTsconfigJson = info2.tsconfigJson;
      }
    }
  }

  /** The configuration file at `tsconfigpath`, with what it inherits from those that it extends. */
  loadTsconfig(tsconfigpath: Bytes, fd: Fd): Pinned<TSConfigJSON> | null {
    const result = caught(() => this.parseTsconfig(tsconfigpath, fd), ThrownResolverErrorError);
    let parsedTsconfig: Pinned<TSConfigJSON> | null;
    if (!(result instanceof ThrownResolverErrorError)) {
      parsedTsconfig = result;
    } else {
      const err = result.error;
      if (equalsError(err, { kind: ResolverErrorErrorKind.Sys, value: SystemErrno.ENOENT })) {
        this.logMut().addErrorFmt<Pinned<Source> | null>(null, LOC_EMPTY, `Cannot find tsconfig file ${displayed(quote(tsconfigpath))}`);
      } else if (
        err.kind !== ResolverErrorErrorKind.ParseErrorAlreadyLogged &&
        !equalsError(err, { kind: ResolverErrorErrorKind.Sys, value: SystemErrno.EISDIR })
      ) {
        this.logMut().addErrorFmt<Pinned<Source> | null>(
          null,
          LOC_EMPTY,
          `Cannot read file ${displayed(quote(tsconfigpath))}: ${errorName(err)}`,
        );
      }
      parsedTsconfig = null;
    }
    if (parsedTsconfig !== null) {
      let current = parsedTsconfig;
      // With `current`, a chain of up to 64 configs.
      const parentConfigs = boundedArrayAlignedDefault<Pinned<TSConfigJSON>, 63>(63);
      while (current.extends_.length !== 0) {
        const extended = pinned(resolveKeepingSep([current.absPath, letters(".."), current.extends_]));
        const result = caught(() => this.parseTsconfig(extended.asSlice(), FD_INVALID), ThrownResolverErrorError);
        if (result instanceof ThrownResolverErrorError) {
          const err = result.error;
          this.logMut().addDebugFmt(
            null,
            LOC_EMPTY,
            `${errorName(err)} loading tsconfig.json extends ${displayed(quote(extended.asSlice()))}`,
          );
          break;
        }
        const parentConfigMaybe = result;
        if (parentConfigMaybe !== null) {
          const parentConfig = parentConfigMaybe;
          try {
            const old = current;
            current = parentConfig;
            boundedArrayAlignedAppend(parentConfigs, old);
          } catch (e) {
            if (!(e instanceof ThrownOverflowError)) throw e;
            throw new ThrownResolverErrorError(errorFrom());
          }
        } else {
          break;
        }
      }
      const mergedConfig = current;
      // starting from the base config (end of the list)
      // successively apply the inheritable attributes to the next config
      for (let parentConfig = parentConfigs.pop(); parentConfig !== null; parentConfig = parentConfigs.pop()) {
        mergedConfig.emitDecoratorMetadata = mergedConfig.emitDecoratorMetadata || parentConfig.emitDecoratorMetadata;
        const v = parentConfig.useDefineForClassFields;
        if (v !== null) mergedConfig.useDefineForClassFields = v as boolean | null;
        if (parentConfig.baseUrl.length !== 0) {
          const old = parentConfig.baseUrl;
          parentConfig.baseUrl = NOTHING;
          mergedConfig.baseUrl = old;
        }
        mergedConfig.jsx.become(parentConfig.mergeJsx(mergedConfig.jsx.clone()));
        mergedConfig.jsxFlags = (mergedConfig.jsxFlags | parentConfig.jsxFlags) & 255;
        const value = parentConfig.preserveImportsNotUsedAsValues;
        if (value !== null) mergedConfig.preserveImportsNotUsedAsValues = value as boolean | null;
        // TypeScript replaces paths across extends (child overrides parent
        // entirely), so when a more-specific config defines paths, replace
        // rather than merge. base_url_for_paths is set whenever the paths
        // key is present in the JSON (even if empty), so it discriminates
        // "not defined" from "defined as {}" — the latter clears inherited
        // paths per TypeScript semantics.
        // paths were not moved to merged_config, so they're still owned
        // by parent_config. base_url_for_paths.len == 0 implies the map
        // is empty (it's only set when the `paths` key is present in the
        // JSON), so this is a no-op but documents the ownership.
        // (Drop handles parent_config.paths.)
        if (parentConfig.baseUrlForPaths.length !== 0) {
          // The previous merged_config.paths is being replaced;
          // dropping the map frees the values automatically, so the
          // PathsMap from the deeper config doesn't leak.
          const old = pinned(parentConfig.paths.moved());
          parentConfig.paths.become(ArrayHashMap.default2<Bytes, Pinned<Vec<Bytes>>, AutoContext, typeof AutoContext>(AutoContext));
          mergedConfig.paths.become(old);
          const oldBaseUrlForPaths = parentConfig.baseUrlForPaths;
          parentConfig.baseUrlForPaths = NOTHING;
          mergedConfig.baseUrlForPaths = oldBaseUrlForPaths;
        }
        // `destroy` logs what tsconfig-extends-leak.test.ts counts.
        TSConfigJSON.destroy(parentConfig);
      }
      return mergedConfig;
    }
    return null;
  }

  /**
   * `opts.tsconfigOverride`, which this resolver and its workers read in place of the
   * configuration file of every directory. It is not in `DirInfo`, which every resolver of the
   * process shares: the runtime, and every `Bun.build`. `null`: there is none.
   */
  tsconfigOverride(): Pinned<TSConfigJSON> | null | undefined {
    if (!this.opts.loadTsconfigJson) return undefined;
    const path = this.opts.tsconfigOverride;
    if (path === null) return undefined;
    if (this.opts.tsconfigOverrideJson === undefined) {
      const path2 = pinned(GenericPath.fromU8(path));
      // As for `tsc -p`, and for the type check.
      let result: boolean;
      try {
        result = directoryExistsAt(fdCwd(), path2.asSlice());
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = false;
      }
      if (result) path2.resolveInPlace([letters("tsconfig.json")]);
      let result2: Pinned<TSConfigJSON> | null | undefined;
      try {
        result2 = this.loadTsconfig(path2.asSlice(), FD_INVALID);
      } catch (e) {
        if (!(e instanceof ThrownResolverErrorError)) throw e;
        result2 = undefined;
      }
      const loaded = result2 !== undefined ? result2 : null;
      this.opts.tsconfigOverrideJson = loaded;
    }
    return this.opts.tsconfigOverrideJson;
  }

  /**
   * The `compilerOptions` that decide how the TypeScript file at `path` becomes JavaScript, if it is in a package with
   * the "aot" condition and this resolver reads that condition: those of the package's own `package.json`. No
   * `tsconfig.json` and no flag does, so the package answers alike in every program that installs it.
   * `null`: another file, or a file of the package that the program runs in.
   */
  aotPackageConfig(path: Bytes): Pinned<TSConfigJSON> | null {
    if (!isTypescriptPath(path) || !this.opts.conditions.import_.containsKey(letters("aot"))) return null;
    const directory = pathsDirname(path);
    if (directory === null) return null;
    const made = AOT_PACKAGE_CONFIGS.lock();
    let known: Pinned<TSConfigJSON> | null | undefined;
    try {
      const unsynchronizedValue: Pinned<
        StringHashMap<Pinned<TSConfigJSON> | null, Vec<Pinned<TSConfigJSON> | null>, typeof OfBytes3>
      > | null = made.unsynchronizedValue;
      if (unsynchronizedValue !== null) {
        const x = unsynchronizedValue.inner.getBytes(directory);
        known = x !== undefined ? x : undefined;
      } else {
        known = undefined;
      }
    } finally {
      made.drop();
    }
    if (known !== undefined) return known;
    // Not under the lock: this takes the resolver's own.
    const found = this.findAotPackageConfig(directory);
    using all = AOT_PACKAGE_CONFIGS.lock();
    if (all.unsynchronizedValue === null) all.unsynchronizedValue = StringHashMap.default2(OfBytes3);
    all.unsynchronizedValue.put<typeof OfBytes3>(directory, found);
    return found;
  }

  findAotPackageConfig(directory: Bytes): Pinned<TSConfigJSON> | null {
    const manifests = pinned(new Vec<Pinned<PackageJSON>>());
    let package_: [Bytes, boolean] | null = null;
    let next = this.readDirInfoIgnoreError(directory);
    for (;;) {
      if (!(next !== null && !next.get<Pinned<DirInfo>>().isNodeModules())) break;
      const manifest = next.get<Pinned<DirInfo>>().packageJson;
      if (manifest !== null) {
        manifests.push(manifest);
        let speaksForPackage = manifest.exports !== null;
        if (!speaksForPackage) {
          const all: Lasting<(ExportsMap | null)[]> = [manifest.exports, manifest.imports];
          const found = all.some(item => {
            if (item === null) return false;
            return item.namesCondition(letters("aot"));
          });
          speaksForPackage = found;
        }
        if (package_ === null && speaksForPackage) {
          const absPath = next.get<Pinned<DirInfo>>().absPath;
          const all: Lasting<(ExportsMap | null)[]> = [manifest.exports, manifest.imports];
          const found = all.some(item => {
            if (item === null) return false;
            return item.namesCondition(letters("aot"));
          });
          package_ = [absPath, found];
        }
      }
      next = next.get<Pinned<DirInfo>>().getParent();
    }
    if (package_ === null) return null;
    if (!package_[1]) return null;
    const packageDirectory = package_[0];
    const workingDirectory = this.fs!.topLevelDir();
    if (isParentOrEqual(packageDirectory, workingDirectory) !== ParentEqual.Unrelated) return null;
    const all = manifests.all();
    let stated: Pinned<TSConfigJSON> | null = null;
    for (const item of all) {
      const parsed = caught(() => this.parseTsconfig(item.source.path.text, FD_INVALID), ThrownResolverErrorError);
      let result: Pinned<TSConfigJSON> | null | undefined;
      try {
        if (parsed instanceof ThrownResolverErrorError) throw parsed;
        result = parsed;
      } catch (e) {
        if (!(e instanceof ThrownResolverErrorError)) throw e;
        result = undefined;
      }
      const x = result !== undefined ? result : null;
      if (x !== null && x.hasCompilerOptions) {
        stated = x;
        break;
      }
    }
    return stated ?? pinned(TSConfigJSON.default());
  }

  /** `DirInfo.enclosingTsconfigJson`, for this resolver. */
  enclosingTsconfigJson(dirInfo: Pinned<DirInfo>): TSConfigRef | null {
    const it = this.tsconfigOverride();
    if (it !== undefined) return it !== null ? { kind: TSConfigRefKind.Override, value: it } : null;
    const dirInfoEnclosingTsconfigJson = dirInfo.enclosingTsconfigJson;
    return dirInfoEnclosingTsconfigJson !== null ? { kind: TSConfigRefKind.OfDirectory, value: dirInfoEnclosingTsconfigJson } : null;
  }

  /** `DirInfo.tsconfigJson`, for this resolver. */
  tsconfigJson(dirInfo: Pinned<DirInfo>): TSConfigRef | null {
    const it = this.tsconfigOverride();
    if (it !== undefined) return it !== null ? { kind: TSConfigRefKind.Override, value: it } : null;
    const dirInfoTsconfigJson = dirInfo.tsconfigJson;
    return dirInfoTsconfigJson !== null ? { kind: TSConfigRefKind.OfDirectory, value: dirInfoTsconfigJson } : null;
  }
}

/**
 * RAII guard returned by `Resolver.scopedLog`. Restores the previous
 * `Resolver.log` pointer on drop.
 */
class ResolverLogScope implements Value {
  unused: u8 = 0;

  constructor(
    readonly slot: Aim<Log> | null,
    readonly prev: Log,
  ) {}

  drop(this: Pinned<ResolverLogScope>): void {
    "use inline";
    const to = this.slot!;
    aim<Log>(to, this.prev);
  }

  [Symbol.dispose](this: Pinned<ResolverLogScope>): void {
    "use inline";
    this.drop();
  }
}

/**
 * The package manager is created once per process, by the first call. It uses the registries,
 * credentials and lockfile of the project of `importerDir`, the importing file's directory.
 */
function resolverGetPackageManagerFor(self: Resolver, importerDir: Bytes): AutoInstaller | null {
  "use tool";
  "use alone";
  const pm = self.packageManager;
  if (pm !== null) return pm;
  const env = self.envLoader!;
  const pm2: AutoInstaller = bunResolverInitPackageManager(
    self.log,
    self.opts.install,
    env,
    self.opts.installPreference === OfflineMode.Offline,
    importerDir,
  );
  self.packageManager = pm2;
  return pm2;
}

const DECLARATION_EXTS: [Bytes, Bytes, Bytes] = [letters(".d.ts"), letters(".d.mts"), letters(".d.cts")];

const FIELD_REL_PATH: Bytes = bytesOf("index");

/**
 * `Resolver.aotPackageConfig` by directory. Empty without the "aot" condition. Like `DirInfo`, it belongs to no
 * resolver: the runtime transpiles on other threads with copies of one.
 */
const AOT_PACKAGE_CONFIGS: Pinned<
  GuardedBy2<Pinned<StringHashMap<Pinned<TSConfigJSON> | null, Vec<Pinned<TSConfigJSON> | null>, typeof OfBytes3>> | null>
> = GuardedBy2.new<Pinned<StringHashMap<Pinned<TSConfigJSON> | null, Vec<Pinned<TSConfigJSON> | null>, typeof OfBytes3>> | null>(null);

function isTypescriptPath(path: Bytes): boolean {
  return IS_TYPESCRIPT_PATH_TABLE.some(x => endsWith(path, x));
}

/** The configuration file that applies in a directory. */
export const enum TSConfigRefKind {
  /** `DirInfo` keeps it for as long as the process lasts. */
  OfDirectory,
  /** `Resolver.tsconfigOverride` */
  Override,
}
export type TSConfigRef =
  | { readonly kind: TSConfigRefKind.OfDirectory; readonly value: Pinned<TSConfigJSON> }
  | { readonly kind: TSConfigRefKind.Override; readonly value: Pinned<TSConfigJSON> };

const enum BrowserMapPathKind {
  PackagePath,
  AbsolutePath,
}

class BrowserMapPath implements Value {
  constructor(
    public remapped: Bytes,
    readonly cleaned: Bytes,
    readonly inputPath: Bytes,
    readonly extensionOrder: Lasting<Bytes[]>,
    readonly map: Pinned<StringArrayHashMap<Bytes>>,
  ) {}

  /**
   * On a match only `this.remapped` is updated; the matched candidate may
   * borrow threadlocal scratch buffers and must never be stored back into
   * the checker.
   */
  checkPath(this: Pinned<BrowserMapPath>, pathToCheck: Bytes): boolean {
    // Check for equality, then try adding implicit extensions
    if (this.checkExact(cowDeref_U8s(toNative(pathToCheck))) || this.checkExtensions(this.cleaned)) return true;
    // If that failed, try assuming this is a directory and looking for an "index" file
    const indexPath = pinned(GenericPath.join([pathToCheck, letters("index")]));
    return this.checkExact(indexPath.asSlice()) || this.checkExtensions(indexPath.asSlice());
  }

  checkExact(this: Pinned<BrowserMapPath>, path: Bytes): boolean {
    "use inline";
    const remapped = this.map.get(path);
    if (remapped !== null) this.remapped = remapped;
    return remapped !== null;
  }

  checkExtensions(this: Pinned<BrowserMapPath>, path: Bytes): boolean {
    return this.extensionOrder.some(x => {
      const it = withSuffixIn(bufsStorageGet()!.extensionPath, path, x);
      return it !== null && this.checkExact(it);
    });
  }
}

function primarySideEffects(sideEffects: ResolverPackageJsonSideEffects, path: Bytes): LoaderSideEffects {
  "use inline";
  if (sideEffectsHasSideEffects(sideEffects, path)) return LoaderSideEffects.HasSideEffects;
  if (sideEffects.kind === SideEffectsKind.False) return LoaderSideEffects.NoSideEffectsPackageJson;
  return LoaderSideEffects.NoSideEffectsPackageJsonArray;
}

function isDotSlash(path: Bytes): boolean {
  "use inline";
  if (path.length === 2 && path[0] === ch(".")) {
    const sep = path[1];
    if (isSep(sep)) return true;
  }
  return false;
}

/** `.mjs`/`.mts` are ESM, `.cjs`/`.cts` are CommonJS, anything else is `null`. */
export function moduleTypeFromExt(ext: Bytes): ModuleType | null {
  return moduletypefromextGet(ext);
}

function isRequire(kind: ImportKind): boolean {
  "use inline";
  if (kind === ImportKind.Require || kind === ImportKind.RequireResolve) return true;
  return false;
}

/** The package folder in node_modules that contains `path`, with a trailing separator. */
function installedPackageFolder(path: Bytes): Bytes | null {
  const needle = NODE_MODULES_NEEDLE;
  const lastIndex = lastIndexOf(path, needle);
  if (lastIndex === null) return null;
  const start = lastIndex + needle.length;
  const isScoped = start < path.length && path[start] === ch("@");
  const count = path.length - start;
  let found: [usize, u8] | null = null;
  let count2 = 0;
  for (let item = 0; item < count; item++) {
    const byte = path[start + item];
    if (!isSep(byte)) continue;
    if (!(count2++ >= bitOf(isScoped))) continue;
    found = [item, byte];
    break;
  }
  if (found === null) return null;
  const end = found[0];
  return path.subarray(0, start + end + 1);
}

/**
 * TypeScript matches `./foo.js` with `./foo.ts` (microsoft/TypeScript#4595). This
 * is esbuild's `rewrittenFileExtensions` table plus Bun's `.js` → `.mts`
 * (oven-sh/bun#12580). `insideNodeModules` gates only `.mjs` and `.cjs`:
 * `DISABLE_AUTO_JS_TO_TS_IN_NODE_MODULES` never applied to `.js`/`.jsx`.
 */
export function rewrittenFileExtensions(ext: Bytes, insideNodeModules: () => boolean): Lasting<Bytes[]> {
  // tsc tries `.ts` before `.tsx` even for a `.jsx` import.
  if (isText(ext, ".js") || isText(ext, ".jsx")) return REWRITTEN_FILE_EXTENSIONS_TABLE;
  if ((isText(ext, ".mjs") || isText(ext, ".cjs")) && DISABLE_AUTO_JS_TO_TS_IN_NODE_MODULES && insideNodeModules()) return [];
  if (isText(ext, ".mjs")) return [letters(".mts")];
  if (isText(ext, ".cjs")) return [letters(".cts")];
  return [];
}
