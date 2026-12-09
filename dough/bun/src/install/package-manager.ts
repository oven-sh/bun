"use on demand";
"use among threads";
import { Buf, concat, stripPrefixBytes, stripSuffixBytes } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isSame, isText, kept } from "../../rust/bytes.ts";
import { Ref, caught, failureOf, holdsFor, orNull, orderOf, unreachable } from "../../rust/core.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { maxI64 } from "../../rust/integers.ts";
import { ThrownUsize } from "../../rust/lists.ts";
import { type Aim, ToRef, aim, boxed } from "../../rust/pointers.ts";
import { Records } from "../../rust/records.ts";
import { Installing, beginOnce, endOnce, makeOnce, takeLock } from "../../rust/threads.ts";
import { Pulled, Vec, madeTimes, mappedList, only, pinned, reversePart, searchBy, vecOf } from "../../rust/vec.ts";
import { Ordered, Relaxed, addressOfBytes, addressOfElement, catchUp, ch, int, letters, u64, wrapU64 } from "dough";
import {
  Entry as FolderResolverEntry,
  FolderResolutionKind,
  PackageManager,
  Scripts as PackageScriptsScripts,
  ThrownBunfigErrorError,
  _folderResolverKey as Key,
  _folderResolverKind as Kind,
} from "../ahead.ts";
import { type ArrayJSON, type EString, JsonValueKind } from "../ast/e.ts";
import { DataKind } from "../ast/expr.ts";
import { DEFAULT_LOG_LEVEL, LOC_EMPTY, Level, type Loc, Log, type Msg, Source } from "../ast/index.ts";
import { storeRefAsPtr, storeRefGet2 } from "../ast/nodes.ts";
import { BUN_FEATURE_FLAG_FORCE_WINDOWS_JUNCTIONS, HOME, PWD, XDG_CONFIG_HOME } from "../bun-core/env-var.ts";
import { itoa } from "../bun-core/fmt.ts";
import { type NodeId, addExitCallback, alloc, crash as bunCoreGlobalCrash } from "../bun-core/global.ts";
import {
  Destination,
  argumentsIntoPrettyBufPrettyFmtInput,
  enableAnsiColorsStderr,
  enableColorFor,
  err as outputErr,
  errGeneric,
  errSys,
  pretty,
  printTintedTo,
  printTo,
} from "../bun-core/output.ts";
import { Node, Progress } from "../bun-core/progress.ts";
import { indexOf, splitAny } from "../bun-core/string/immutable.ts";
import {
  FD_INVALID,
  type Fd,
  ISVTX,
  IWGRP,
  IWOTH,
  S_PER_DAY,
  ZSTR_EMPTY,
  fdCwd,
  getThreadCount,
  newMutex,
  timestamp,
  zBoxAsBytes,
  zBoxAsZstr,
  zBoxFromBytes,
  zBoxIsEmpty,
  zStrFromSliceWithNul,
  zStrLen,
  zStrToZbox,
} from "../bun-core/util.ts";
import { hasSecurityScanner, loadConfig, loadGlobalBunfig, loadInstallSection, loadUserInstallSection } from "../bunfig/arguments.ts";
import {
  ArrayHashMap,
  AutoContext,
  BoxedSliceContext,
  StringArrayHashMap,
  StringContext,
  StringHashMap,
} from "../collections/array-hash-map.ts";
import { DynamicBitSet } from "../collections/bit-set.ts";
import {
  ArrayIdentityContext,
  ArrayIdentityContextU64,
  type IdentityContext,
  OfIdentityContextId,
  OfIdentityContextU64,
} from "../collections/identity-context.ts";
import { LinearFifo, LinearFifo2, MultiArrayList2, type MultiArrayListHeaderEntry } from "../collections/index.ts";
import { sortIndicesUnstable } from "../collections/index-sort.ts";
import {
  type AutoHashContext,
  HashMap as ZigHashMapHashMap,
  OfAutoHashContext21,
  OfAutoHashContext22,
  OfAutoHashContext28,
  OfAutoHashContext7,
} from "../collections/zig-hash-map.ts";
import { OfBytes3, OfQueuedRowss, OfU32s } from "../common/manuals.ts";
import { dropAsyncHTTP } from "../common/members.ts";
import { ThrownBoxU8s, ThrownNameTooLong } from "../common/records.ts";
import { isMainThread } from "../crash-handler/index.ts";
import { DirEntryKeys, DotEnvFileSuffix, HashTableValue, Loader } from "../dotenv/env-loader.ts";
import { ThrownDotenvErrorError } from "../dotenv/error.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import type { Method } from "../http-types/method.ts";
import { FetchRedirect } from "../http-types/mime-type.ts";
import { AsyncHTTP, MAX_SIMULTANEOUS_REQUESTS } from "../http/async-http.ts";
import { InitOpts } from "../http/httpthread.ts";
import { ProxySettings, RedirectCredentialsPolicy } from "../http/index.ts";
import { InitError } from "../http/init-error.ts";
import { NpmrcDiagnostics, loadNpmrcConfig, npmConfigBool } from "../ini/index.ts";
import { NodeLinker, type PnpmMatcher } from "../install-types/node-linker.ts";
import {
  ARCHITECTURE_CURRENT,
  type Dependency,
  DependencyGroup,
  DependencyVersionTag,
  ExternalSlice,
  Features,
  INVALID_PACKAGE_ID,
  LIBC_CURRENT,
  OPERATING_SYSTEM_CURRENT,
  type PreinstallState,
} from "../install-types/resolver-hooks.ts";
import { Parked, parkedWakeAll } from "./auto-installer.ts";
import { Bin } from "./bin.ts";
import type { Report } from "./dedupe.ts";
import {
  ErrorKind as InstallErrorErrorKind,
  type InstallErrorError,
  ThrownInstallErrorError,
  errorFromBunfigErrorError,
  errorFromDotenvErrorError,
  errorFromParsersErrorError,
  errorFromResolverErrorError,
  errorFromSysErrorError,
  errorFrom_391,
} from "./error.ts";
import {
  type ExtractData,
  type TaskCallbackContext,
  runCommandCreateFakeTemporaryNodeExecutable,
  runCommandSeedScriptEnv,
} from "./index.ts";
import {
  DependencyQueue,
  type Entry as InstallLockfileEntry,
  Lane,
  type LinkedMember,
  LinkedMembers,
  type LoadResult,
  LoadResultKind,
  Lockfile,
  type PatchedDep,
  type QueuedRows,
  Scratch,
  Scripts as LockfileScripts,
} from "./lockfile.ts";
import { Buffers } from "./lockfile/buffers.ts";
import { CatalogMap } from "./lockfile/catalog-map.ts";
import { OverrideMap, OwnerIndex, type ScopedOverride } from "./lockfile/override-map.ts";
import { DiffSummary, type DroppedRow, Package, UnitAsResolverContext, multiArrayListItemsResolution } from "./lockfile/package.ts";
import { type Applied, PackageExtensions, type Rule } from "./lockfile/package-extensions.ts";
import { Meta } from "./lockfile/package/meta.ts";
import type { List as PackageScriptsList } from "./lockfile/package/scripts.ts";
import {
  type Entry as PackageWorkspaceMapEntry,
  MissingWorkspaceKind,
  type NamesArray,
  NamesArrayKind,
  WorkspaceMap,
  packageJsonDir,
} from "./lockfile/package/workspace-map.ts";
import type { Tree } from "./lockfile/tree.ts";
import type { DedupeMapEntry, NetworkTask } from "./network-task.ts";
import { FolderCacheKey, Scope, type UrlAuth } from "./npm.ts";
import type { Id, Task as InstallPackageManagerTaskTask } from "./package-manager-task.ts";
import { type Add, State } from "./package-manager/add-catalog.ts";
import type { PendingWrite, WorkspaceTarget } from "./package-manager/add-remove-with-filter.ts";
import type { CommandLineArguments } from "./package-manager/command-line-arguments.ts";
import type { EditedPackageJson, MigratedPackageJson } from "./package-manager/package-json-write-back.ts";
import {
  NEW_PACKAGE_JSON,
  attemptToCreatePackageJsonAndOpen,
  getTemporaryDirectory,
} from "./package-manager/package-manager-directories.ts";
import type { Wanted } from "./package-manager/package-manager-enqueue.ts";
import { resolveBinDirsInPath } from "./package-manager/package-manager-lifecycle.ts";
import {
  ENABLE_MANIFEST_CACHE,
  LogLevel,
  OfflineMode as PackageManagerPackageManagerOptionsOfflineMode,
  Options,
  PatchFeaturesKind,
  PublishConfig,
  Z as PACKAGE_MANAGER_OPTIONS___Z,
  doDefault,
  enableDefault,
  expandHome,
  logLevelIsSilent,
  logLevelIsVerbose,
  openGlobalDir,
} from "./package-manager/package-manager-options.ts";
import { PendingCommit } from "./package-manager/patch-package.ts";
import { isBunxTree } from "./package-manager/run-tasks.ts";
import {
  GetJSONOptions,
  type MapEntry,
  WorkspacePackageJSONCache,
  getResultUnwrap,
} from "./package-manager/workspace-package-jsoncache.ts";
import { type LinkTargets, RootSelection, selectLockfileWorkspaces, warnUnmatched } from "./package-manager/workspace-selection.ts";
import { PackageManifestMap, type PackageManifestMapValue } from "./package-manifest-map.ts";
import type { PatchTask } from "./patch-install.ts";
import { List as InstallPostinstallOptimizerList, type PostinstallOptimizer } from "./postinstall-optimizer.ts";
import type { GitEnv } from "./repository.ts";
import { ResolutionType, TAG_Npm, TAG_Root, TAG_Workspace, TaggedValueKind } from "./resolution.ts";
import { RetryQueue } from "./retry-timer.ts";
import { intrusiveDefault } from "../io/index.ts";
import { cowDeref_U8s } from "../model/alloc/borrow.ts";
import { VecDeque } from "../model/alloc/collections/vec-deque.ts";
import { appendTo } from "../model/ast.ts";
import { exit } from "../model/core.ts";
import { newAtomicCell } from "../model/core/atomic-cell.ts";
import { Successors } from "../model/core/iter/sources/successors.ts";
import { errorWriter, flush } from "../model/core/output.ts";
import { asBytesWithNul, fastRandom, newSensitiveCString } from "../model/core/util.ts";
import { Places } from "../model/entry.ts";
import {
  EventLoopHandleKind,
  eventLoopHandleIterationNumber,
  eventLoopHandleJsCurrent,
  eventLoopHandleLeakMini,
  eventLoopHandleTick,
} from "../model/event-loop/any-event-loop.ts";
import { HashMap as MapHashMap } from "../model/hashbrown/map.ts";
import { init as httpHttpThreadInit } from "../model/http/http-thread.ts";
import { initEmpty } from "../model/install/lockfile-real.ts";
import type { Stat } from "../model/libc/unix/linux-like/linux.ts";
import { DirEntry } from "../model/resolver/fs-full.ts";
import { LazyLock } from "../model/std/sync/lazy-lock.ts";
import { borrow } from "../model/sys/dir.ts";
import { canResolveBeneath } from "../model/sys/linux-syscall.ts";
import { Batch } from "../model/threading/thread-pool.ts";
import { newUnboundedQueue } from "../model/threading/unbounded-queue.ts";
import { Loop } from "../model/uws-sys/loop-.ts";
import { usWakeupLoop } from "../model/uws-sys/loop-/c.ts";
import { Tag } from "../options-types/command-tag.ts";
import type { ContextData } from "../options-types/context.ts";
import { OfflineMode as OfflineModeOfflineMode } from "../options-types/offline-mode.ts";
import { BunInstall, type NpmRegistry, type NpmRegistryMap } from "../options-types/schema.ts";
import { ThrownParsersErrorError } from "../parsers/error.ts";
import { parsedJsonParsePackageJson, propertyValueLoc } from "../parsers/json.ts";
import {
  DELIMITER,
  FileSystem as PathsFileSystem,
  NODE_MODULES_NEEDLE,
  bunPathsStripPrefix,
  dirname,
  isAbsolute,
  isFullyQualified,
  withoutTrailingSep,
} from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import { pathBufferPoolGet } from "../paths/path-buffer-pool.ts";
import { fromPortable } from "../paths/portable.ts";
import { BackRef, newJsCell } from "../ptr/index.ts";
import { ErrorKind as ResolverErrorErrorKind, ThrownResolverErrorError } from "../resolver/error.ts";
import type { Entry as ResolverFsEntry } from "../resolver/fs.ts";
import {
  type EntriesOption,
  EntriesOptionKind,
  FileSystem as ResolverFileSystem,
  dirnameStoreAppend,
  entriesOptionTryEntries,
} from "../resolver/index.ts";
import { type ExternalString, type SemverStringString, StringPool, builderStringHash } from "../semver/index.ts";
import type { VersionType } from "../semver/version.ts";
import { waiterThreadPosixSetShouldUseWaiterThread } from "../spawn/process.ts";
import { Dir, OpenDirOptions } from "../sys/dir.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { File } from "../sys/file.ts";
import {
  CREAT,
  O_CLOEXEC,
  RDONLY,
  RDWR,
  TRUNC,
  WRONLY,
  chdir,
  existingSpelling,
  existsZ,
  fchdir,
  stat,
  typedSpelling,
  windowsSymlinkOptionsSetHasFailedToCreateSymlink,
} from "../sys/index.ts";
import { mutexGuardDrop } from "../threading/mutex.ts";
import type { Task as ThreadingThreadPoolTask } from "../threading/thread-pool.ts";
import { OwnedURL, type URL } from "../url/index.ts";

export function packageManagerCommandPrintHelp(): void {
  // the output of --help uses the following syntax highlighting
  // template: <b>Usage<r>: <b><green>bun <command><r> <cyan>[flags]<r> <blue>[arguments]<r>
  // use [foo] for multiple arguments or flags for foo.
  // use <bar> to emphasize 'bar'
  const introText = "\n<b>Usage<r>: <b><green>bun pm<r> <cyan>[flags]<r> <blue>[\\<command\\>]<r>\n\n  Run package manager utilities.\n";
  //bun.com/docs/cli/pm<r>.
  const outroText =
    "\n<b>Commands:<r>\n\n  <b><green>bun pm<r> <blue>scan<r>                 scan all packages in lockfile for security vulnerabilities\n  <b><green>bun pm<r> <blue>pack<r>                 create a tarball of the current workspace\n  <d>\xe2\x94\x9c<r> <cyan>--dry-run<r>                 do everything except for writing the tarball to disk\n  <d>\xe2\x94\x9c<r> <cyan>--destination<r>             the directory the tarball will be saved in\n  <d>\xe2\x94\x9c<r> <cyan>--filename<r>                the name of the tarball\n  <d>\xe2\x94\x9c<r> <cyan>--ignore-scripts<r>          don't run pre/postpack and prepare scripts\n  <d>\xe2\x94\x9c<r> <cyan>--gzip-level<r>              specify a custom compression level for gzip (0-9, default is 9)\n  <d>\xe2\x94\x94<r> <cyan>--quiet<r>                   only output the tarball filename\n  <b><green>bun pm<r> <blue>bin<r>                  print the path to bin folder\n  <d>\xe2\x94\x94<r> <cyan>-g<r>                        print the <b>global<r> path to bin folder\n  <b><green>bun pm<r> <blue>ls<r>                   list the tree of installed dependencies\n  <d>\xe2\x94\x9c<r> <cyan>names ...<r>                 list every installed package with one of these names\n  <d>\xe2\x94\x9c<r> <cyan>--all<r>                     list the entire tree of installed dependencies\n  <d>\xe2\x94\x9c<r> <cyan>--trusted<r>                 list only trusted dependencies\n  <d>\xe2\x94\x9c<r> <cyan>--prod<r>                    omit devDependencies\n  <d>\xe2\x94\x94<r> <cyan>-g<r>                        list the tree of <b>globally<r> installed dependencies\n  <b><green>bun pm<r> <blue>why<r> <d>\\<pkg\\><r>            show dependency tree explaining why a package is installed\n  <b><green>bun pm<r> <blue>diff<r> <d>[a] [b]<r>         show what changed between two versions of a package (or vs a folder/tarball)\n  <d>\xe2\x94\x9c<r> <d>bun pm diff react<r>            installed version \xe2\x86\x92 latest\n  <d>\xe2\x94\x9c<r> <d>bun pm diff react@18.2.0 19.0.0<r>\n  <d>\xe2\x94\x9c<r> <d>bun pm diff axios@1.6.0:lib 1.6.1<r>  only files under lib/ <d>(also<r> <d>:file.js<r><d>, or paths after the two sides)<r>\n  <d>\xe2\x94\x9c<r> <cyan>--stat<r>, <cyan>--name-only<r>       summarize instead of printing hunks\n  <d>\xe2\x94\x9c<r> <cyan>-U<r> <d>n<r>                      lines of context (default 3)\n  <d>\xe2\x94\x94<r> <cyan>--json<r>                    one JSON document (files, patch text, notes, totals)\n  <b><green>bun pm<r> <blue>licenses<r>             list installed packages grouped by license\n  <d>\xe2\x94\x9c<r> <cyan>--json<r>                    output as JSON\n  <d>\xe2\x94\x9c<r> <cyan>--prod<r>                    omit devDependencies\n  <d>\xe2\x94\x9c<r> <cyan>--dev<r>                     list only what devDependencies pull in\n  <d>\xe2\x94\x9c<r> <cyan>--long<r>                    also print author, description and homepage\n  <d>\xe2\x94\x94<r> <cyan>--filter<r> <d>\\<pattern\\><r>        list only the matching workspaces' dependencies\n  <b><green>bun pm<r> <blue>whoami<r>               print the current npm username\n  <b><green>bun pm<r> <blue>view<r> <d>name[@version] [property ...]<r>  view package metadata from the registry <d>(use `bun info` instead)<r>\n  <b><green>bun pm<r> <blue>version<r> <d>[increment]<r>  bump the version in package.json and create a git tag\n  <d>\xe2\x94\x94<r> <cyan>increment<r>                 patch, minor, major, prepatch, preminor, premajor, prerelease, from-git, or a specific version\n  <b><green>bun pm<r> <blue>pkg<r>                  manage data in package.json\n  <d>\xe2\x94\x9c<r> <cyan>get<r> <d>[key ...]<r>\n  <d>\xe2\x94\x9c<r> <cyan>set<r> <d>key=value ...<r>\n  <d>\xe2\x94\x9c<r> <cyan>delete<r> <d>key ...<r>\n  <d>\xe2\x94\x94<r> <cyan>fix<r>                       auto-correct common package.json errors\n  <b><green>bun pm<r> <blue>hash<r>                 generate & print the hash of the current lockfile\n  <b><green>bun pm<r> <blue>hash-string<r>          print the string used to hash the lockfile\n  <b><green>bun pm<r> <blue>hash-print<r>           print the hash stored in the current lockfile\n  <b><green>bun pm<r> <blue>cache<r>                print the path to the cache folder\n  <b><green>bun pm<r> <blue>cache rm<r>             clear the cache\n  <d>\xe2\x94\x94<r> <cyan>--dry-run<r>                 print what would be deleted without deleting anything\n  <b><green>bun pm<r> <blue>cache prune<r>          remove the packages that are older than 30 days\n  <d>\xe2\x94\x9c<r> <cyan>--max-age<r> <d>\\<days\\><r>          age threshold in days (default 30)\n  <d>\xe2\x94\x94<r> <cyan>--dry-run<r>                 print what would be removed without deleting anything\n  <b><green>bun pm<r> <blue>cache pack<r><d>|<r><blue>unpack<r> <d>file<r>  save / restore the cache entries this lockfile needs as one file (for CI caches)\n  <b><green>bun pm<r> <blue>fetch<r>                download all dependencies into the cache without installing\n  <b><green>bun pm<r> <blue>migrate<r>              migrate another package manager's lockfile without installing anything\n  <b><green>bun pm<r> <blue>untrusted<r>            print current untrusted dependencies with scripts\n  <b><green>bun pm<r> <blue>trust<r> <d>names ...<r>      run scripts for untrusted dependencies and add to `trustedDependencies`\n  <d>\xe2\x94\x9c<r>  <cyan>--all<r>                    trust all untrusted dependencies\n  <d>\xe2\x94\x94<r>  <cyan>--dry-run<r>                print the scripts that would run, without running them or saving\n  <b><green>bun pm<r> <blue>default-trusted<r>      print the default trusted dependencies list\n\nLearn more about these at <magenta>https://bun.com/docs/cli/pm<r>.\n";
  // help-text consts contain <tag> markup that must be tag-walked
  pretty(introText, argumentsIntoPrettyBufPrettyFmtInput);
  pretty(outroText, argumentsIntoPrettyBufPrettyFmtInput);
  flush();
}

/**
 * What a message in `PackageManager.heldMessages` is about. Only "the registry has no such
 * package" and "no such version" are held. A request that failed is reported right away.
 */
export const enum HeldAboutKind {
  /** The manifest has no version that this dependency accepts. */
  Row,
  /**
   * The registry has no such package. The dependencies that needed its manifest are in this
   * task's entry of `taskQueue`.
   */
  Task,
}
export type HeldAbout =
  { readonly kind: HeldAboutKind.Row; readonly value: u32 } | { readonly kind: HeldAboutKind.Task; readonly value: Id };

/**
 * A manifest request that ended without a manifest. The message is logged by the first dependency
 * that needs the manifest when it is resolved, not when the answer arrives: `LookAhead` requests
 * manifests on a guess, and a failure that no dependency runs into must not fail the install.
 */
export class ManifestFailure implements Value {
  constructor(
    /** The messages to log, stored as errors. */
    readonly msgs: Inline<Pinned<Vec<Msg>>>,
    /** The registry answered 404, so it has no package of this name. */
    public isMissing: boolean,
    /** True if no attempt got a response about the package. `failUpdateRequests` reads this. */
    public isUnanswered: boolean,
    /** An optional dependency that needs the manifest only logs a warning. */
    public sparesOptional: boolean,
    public reported: FailureReport,
  ) {}

  /**
   * Use this for a failure that was already reported elsewhere. A dependency that needs the
   * manifest then fails without logging anything.
   */
  static alreadyReported(): ManifestFailure {
    "use inline";
    return new ManifestFailure(
      new Vec<Msg>(),
      /* isMissing */ false,
      /* isUnanswered */ false,
      /* sparesOptional */ true,
      /* reported */ FailureReport.Errored,
    );
  }
}

/** How far along the messages of a `ManifestFailure` are in being reported. */
export const enum FailureReport {
  NotYet,
  /** In `heldMessages`, where `logHeld` decides between a warning and an error. */
  Held,
  Warned,
  Errored,
}

/**
 * While the dependency at the front of the queue waits for its manifest, nothing behind it can be
 * resolved, so nothing new would be requested either. To keep the network busy, `lookAhead`
 * guesses which versions the waiting dependencies will resolve to and requests the manifests that
 * those versions depend on. It only fills `PackageManager.manifests`, never the lockfile.
 */
export class LookAhead implements Value {
  constructor(
    /**
     * The packages that were looked at, by the hash of their name. One guess per package is
     * enough: its versions mostly depend on the same packages, and a second range mostly shares
     * the version that the first one picked.
     */
    readonly seen: Inline<Pinned<ZigHashMapHashMap<u64, true, IdentityContext<u64>, typeof OfIdentityContextU64>>>,
    /** The dependency to follow once a manifest arrives, by the task that fetches it. */
    readonly waiting: Inline<Pinned<ZigHashMapHashMap<Id, Wanted, IdentityContext<Id>, typeof OfIdentityContextId>>>,
    /** The manifest tasks that have finished since `requestAhead` last ran. */
    readonly arrived: Inline<Pinned<Vec<Id>>>,
    /**
     * The peer pass has started. The peers of a package that it adds wait in
     * `PackageManager.peerDependencies` for the queue to empty, but may ask for their manifests.
     */
    public inPeerPass: boolean,
    /** How many entries of `PackageManager.peerDependencies` `requestAhead` has looked at. */
    public deferredPeersSeen: usize,
  ) {}

  become(this: Pinned<LookAhead>, other: LookAhead): void {
    this.seen.become(other.seen);
    this.waiting.become(other.waiting);
    this.arrived.become(other.arrived);
    this.inPeerPass = other.inPeerPass;
    this.deferredPeersSeen = other.deferredPeersSeen;
  }

  static default(): LookAhead {
    "use inline";
    return new LookAhead(
      /* seen */ ZigHashMapHashMap.default2(OfIdentityContextU64),
      /* waiting */ ZigHashMapHashMap.default2(OfIdentityContextId),
      /* arrived */ new Vec<u64>(),
      /* inPeerPass */ false,
      /* deferredPeersSeen */ 0,
    );
  }
}

/**
 * A git, GitHub or tarball package that is downloaded and waits for its turn. See
 * `RemotePackages`.
 */
export class ArrivedPackage implements Value {
  constructor(
    readonly resolution: Inline<Pinned<ResolutionType<u64>>>,
    readonly data: Inline<Pinned<ExtractData>>,
  ) {}
}

/**
 * The git, GitHub and tarball packages. What such a package depends on is only known once it is
 * downloaded. If it were added to the lockfile on arrival, the place of its dependencies in the
 * queue would depend on how fast its server is. So each one is added when the queue is empty, in
 * the order of the dependencies that ask for them: `appendNextRemotePackage`.
 */
export class RemotePackages implements Value {
  constructor(
    /** Every task that a dependency on such a package has waited for. */
    readonly tasks: Inline<Pinned<Vec<Id>>>,
    /** The downloaded packages whose turn has not come, by the task that fetched them. */
    readonly arrived: Inline<Pinned<ZigHashMapHashMap<Id, Pinned<ArrivedPackage>, IdentityContext<Id>, typeof OfIdentityContextId>>>,
  ) {}

  become(this: Pinned<RemotePackages>, other: RemotePackages): void {
    this.tasks.become(other.tasks);
    this.arrived.become(other.arrived);
  }

  static default(): RemotePackages {
    "use inline";
    return new RemotePackages(new Vec<u64>(), ZigHashMapHashMap.default2(OfIdentityContextId));
  }
}

/** Which package `appendNextRemotePackage` may add. */
export const enum RemoteTurn {
  /** Only the package that the lowest waiting dependency needs. */
  InOrder,
  /**
   * No task is running, so a package that hasn't arrived never will. Add the lowest one that has
   * arrived.
   */
  NothingElseArrives,
}

const Z: Bytes = zStrFromSliceWithNul(letters(".npmrc\u0000"));

const DEFAULT_MAX_SIMULTANEOUS_REQUESTS_FOR_BUN_INSTALL: usize = 64;

const DEFAULT_MAX_SIMULTANEOUS_REQUESTS_FOR_BUN_INSTALL_FOR_PROXIES: usize = 64;

/** What other threads hand to the install thread. */
export class Inbox implements Value {
  readonly pendingTasksAt: Inline<Lasting<u32[]>, 1>;

  get pendingTasks(): u32 {
    return this.pendingTasksAt[0];
  }

  set pendingTasks(x: u32) {
    this.pendingTasksAt[0] = x;
  }

  readonly uwsLoopAt: Inline<Lasting<(Pinned<Loop> | null)[]>, 1>;

  get uwsLoop(): Pinned<Loop> | null {
    return this.uwsLoopAt[0];
  }

  set uwsLoop(x: Pinned<Loop> | null) {
    this.uwsLoopAt[0] = x;
  }

  readonly runtimeAutoInstallAt: Inline<Lasting<boolean[]>, 1>;

  get runtimeAutoInstall(): boolean {
    return this.runtimeAutoInstallAt[0];
  }

  set runtimeAutoInstall(x: boolean) {
    this.runtimeAutoInstallAt[0] = x;
  }

  constructor(
    readonly resolveTasks: Inline<Pinned<Vec<InstallPackageManagerTaskTask>>>,
    readonly networkTasks: Inline<Pinned<Vec<Pinned<NetworkTask>>>>,
    readonly patchTasks: Inline<Pinned<Vec<PatchTask>>>,
    pendingTasks: u32,
    /** Null unless the install thread is the main thread, whose loop is never freed. */
    uwsLoop: Pinned<Loop> | null,
    runtimeAutoInstall: boolean,
  ) {
    this.pendingTasksAt = [pendingTasks];
    this.uwsLoopAt = [uwsLoop];
    this.runtimeAutoInstallAt = [runtimeAutoInstall];
  }

  decrementPendingTasks(this: Pinned<Inbox>): void {
    const old = Relaxed.sub(this.pendingTasksAt, 0, 1);
  }

  wake(this: Pinned<Inbox>): void {
    "use inline";
    const uwsLoop = Ordered.load(this.uwsLoopAt, 0);
    if (uwsLoop !== null) usWakeupLoop(uwsLoop);
    if (Ordered.load(this.runtimeAutoInstallAt, 0)) parkedWakeAll();
  }
}

export const INBOX: Pinned<Inbox> = new Inbox(
  /* resolveTasks */ newUnboundedQueue<InstallPackageManagerTaskTask>(),
  newUnboundedQueue<Pinned<NetworkTask>>(),
  newUnboundedQueue<PatchTask>(),
  /* pendingTasks */ 0,
  /* uwsLoop */ null,
  /* runtimeAutoInstall */ false,
);

export const THREAD_POOL: Pinned<LazyLock<true, true | null, void>> = new LazyLock<true, true | null, void>(null, () => {
  getThreadCount();
  canResolveBeneath();
});

export class RootPackageId implements Value {
  constructor(public id: u32 | null) {}

  become(this: Pinned<RootPackageId>, other: RootPackageId): void {
    this.id = other.id;
  }

  static default(): RootPackageId {
    return new RootPackageId(null);
  }

  get(this: Pinned<RootPackageId>, lockfile: Lockfile, workspaceNameHash: u64 | null): u32 {
    "use inline";
    const id = this.id;
    if (id !== null) return id;
    const lockfileId = lockfile.getWorkspacePackageId(workspaceNameHash);
    this.id = lockfileId;
    return lockfileId;
  }
}

export function FromFrom(subcommand: Subcommand): string {
  switch (subcommand) {
    case Subcommand.Install:
      return "install";
    case Subcommand.Update:
      return "update";
    case Subcommand.Pm:
      return "pm";
    case Subcommand.Add:
      return "add";
    case Subcommand.Remove:
      return "remove";
    case Subcommand.Link:
      return "link";
    case Subcommand.Unlink:
      return "unlink";
    case Subcommand.Patch:
      return "patch";
    case Subcommand.PatchCommit:
      return "patch-commit";
    case Subcommand.Outdated:
      return "outdated";
    case Subcommand.Pack:
      return "pack";
    case Subcommand.Publish:
      return "publish";
    case Subcommand.Audit:
      return "audit";
    case Subcommand.Info:
      return "info";
    case Subcommand.Why:
      return "why";
    case Subcommand.Dedupe:
      return "dedupe";
    default:
      return "prune";
  }
}

/** Corresponds to possible commands from the CLI. */
export const enum Subcommand {
  Install,
  Update,
  Pm,
  Add,
  Remove,
  Link,
  Unlink,
  Patch,
  PatchCommit,
  Outdated,
  Pack,
  Publish,
  Audit,
  Info,
  Why,
  Dedupe,
  Prune,
}

export function subcommandCanGloballyInstallPackages(self: Subcommand): boolean {
  "use inline";
  if (self === Subcommand.Install || self === Subcommand.Update || self === Subcommand.Add) return true;
  return false;
}

export function subcommandSupportsWorkspaceFiltering(self: Subcommand): boolean {
  switch (self) {
    case Subcommand.Outdated:
    case Subcommand.Install:
    case Subcommand.Update:
    case Subcommand.Add:
    case Subcommand.Remove:
    case Subcommand.Prune:
    case Subcommand.Pm:
    case Subcommand.Publish:
      return true;
    default:
      return false;
  }
}

export function subcommandSupportsJsonOutput(self: Subcommand): boolean {
  "use inline";
  if (self === Subcommand.Audit || self === Subcommand.Pm || self === Subcommand.Info) return true;
  return false;
}

/**
 * A bare `bun link` registers the folder it runs in, so it stays there. `bun link <package>`
 * installs, like `bun add`.
 */
function subcommandShouldChdirToRoot(self: Subcommand, hasPackageArgs: boolean): boolean {
  return self !== Subcommand.Link || hasPackageArgs;
}

/** `init` opens package.json read-write for these so a read-only file fails before any work. */
function subcommandWritesPackageJson(self: Subcommand, hasPackageArgs: boolean): boolean {
  let holds: boolean;
  switch (self) {
    case Subcommand.Add:
    case Subcommand.Remove:
    case Subcommand.Update:
    case Subcommand.Patch:
    case Subcommand.PatchCommit:
      holds = true;
      break;
    default:
      holds = false;
  }
  return holds || ((self === Subcommand.Install || self === Subcommand.Link) && hasPackageArgs);
}

/** The resolved outcome of `--filter` for one install: the importer ids whose dependencies get installed. */
export class WorkspaceFilter implements Value {
  constructor(readonly workspaceIds: Lasting<u32[]>) {}

  static fromIds(ids: Pinned<Vec<u32>>): WorkspaceFilter {
    sortIndicesUnstable(ids.all(), (a, b) => orderOf(a, b));
    ids.dedup((x, y) => x === y);
    return new WorkspaceFilter(ids.all());
  }

  static isSelected(filters: Lasting<WorkspaceFilter[]>, pkgId: u32): boolean {
    "use inline";
    return filters.every(x => !(searchBy(x.workspaceIds, x2 => orderOf(x2, pkgId)) instanceof ThrownUsize));
  }

  /** Every workspace (root included) selected by `filterPatterns` (empty = all); warns about positive patterns that matched nothing. */
  static selectWorkspaces(lockfile: Lockfile, filterPatterns: Lasting<Bytes[]>, originalCwd: Bytes): Vec<u32> {
    "use inline";
    const selection = selectLockfileWorkspaces(lockfile, filterPatterns, originalCwd, RootSelection.Implicit);
    warnUnmatched(filterPatterns, selection.unmatchedPatterns.all());
    return selection.ids.moved();
  }
}

export class PackageUpdateInfo implements Value {
  constructor(
    public originalVersionLiteral: Bytes,
    public writtenBack: boolean,
    public originalVersionStringBuf: Bytes,
    public originalVersion: VersionType<u64> | null,
  ) {}

  become(this: Pinned<PackageUpdateInfo>, other: PackageUpdateInfo): void {
    this.originalVersionLiteral = other.originalVersionLiteral;
    this.writtenBack = other.writtenBack;
    this.originalVersionStringBuf = other.originalVersionStringBuf;
    this.originalVersion = other.originalVersion;
  }

  static default(): Pinned<PackageUpdateInfo> {
    return PackageUpdateInfo.default2();
  }

  static default2(): PackageUpdateInfo {
    return new PackageUpdateInfo(
      /* originalVersionLiteral */ NOTHING,
      /* writtenBack */ false,
      /* originalVersionStringBuf */ NOTHING,
      /* originalVersion */ null,
    );
  }

  /**
   * A name can be in several catalogs, with a different version in each. No package name
   * contains `@catalog:`, so the key is unambiguous.
   */
  static catalogRowKey(name: Bytes, catalogName: Bytes): Buf {
    return concat(name, letters("@catalog:"), catalogName);
  }

  /**
   * `version`'s tag strings point into `buf`, which is rebuilt when the lockfile is cleaned, so
   * this keeps its own copy of them.
   */
  setOriginalVersion(this: Pinned<PackageUpdateInfo>, version: VersionType<u64>, buf: Bytes): void {
    const buffer = pinned(Buf.filled(version.tag.pre.len() + version.tag.build.len(), 0));
    const tagBuf = buffer.bytes();
    this.originalVersion = version.cloneInto(buf, tagBuf, new Ref<usize>(0));
    this.originalVersionStringBuf = tagBuf;
  }
}

export class CatalogUpdateInfo implements Value {
  constructor(
    /** Catalog group name; empty for the default catalog. */
    public catalogName: Bytes,
    public depName: Bytes,
    public originalVersionLiteral: Bytes,
    /** Set by package_json_editor::resolve_catalog_literals; None leaves the entry as written. */
    public newVersionLiteral: Bytes | null,
  ) {}
}

export class UpdateTargetWorkspace implements Value {
  constructor(
    readonly isRoot: boolean,
    readonly nameHash: u64,
    readonly name: Bytes,
  ) {}

  /** Root is unique, so `isRoot` alone identifies it; members match by hash then name. */
  matches(isRoot: boolean, nameHash: u64, name: Bytes): boolean {
    "use inline";
    if (this.isRoot || isRoot) return this.isRoot && isRoot;
    return this.nameHash === nameHash && isSame(this.name, name);
  }
}

export const enum TrackInstalledBinKind {
  None,
  Pending,
  Basename,
}
export type TrackInstalledBin =
  | { readonly kind: TrackInstalledBinKind.None }
  | { readonly kind: TrackInstalledBinKind.Pending }
  | { readonly kind: TrackInstalledBinKind.Basename; readonly value: Bytes };

/**
 * Set once during
 * single-threaded CLI startup (`PackageManagerOptions::load`) and read on
 * both the main thread and ThreadPool workers thereafter — `AtomicBool` with
 * `Relaxed` is sufficient (no ordering against other state; the write
 * happens-before any worker spawn).
 */
const VERBOSE_INSTALL: Lasting<boolean[]> = only<boolean>(false);

/** Read as `PackageManager.verboseInstall()` throughout the install pipeline. */
export function verboseInstall(): boolean {
  return VERBOSE_INSTALL[0];
}

export function setVerboseInstall(v: boolean): void {
  VERBOSE_INSTALL[0] = v;
}

/**
 * Reborrow the externally-owned `Log`.
 *
 * `log` is `*mut Log` (not `&'a mut Log`) only because `PackageManager` is
 * a leaked `'static` singleton stored in a global; threading the borrow
 * lifetime through `static INSTANCE` is deferred (see field comment). The
 * `Log` itself outlives the manager — it's the CLI-scope log allocated in
 * `Command.init` before the manager exists.
 *
 * The returned lifetime is **decoupled** from `&self`: callers routinely
 * hold a borrow into `this.lockfile`/`this.options` while appending an
 * error, and the `Log` is a disjoint allocation. It is the caller's
 * responsibility not to alias the returned `&mut Log` (single-threaded by
 * construction — only the main install loop touches `log`).
 */
export function logMut(self: PackageManager): Log {
  return self.log!;
}

/**
 * Associated-fn spelling that forwards to the free `init` so callers
 * can write `PackageManager.init(ctx, cli, subcommand)`.
 */
export function init(
  ctx: ContextData,
  cli: Pinned<CommandLineArguments>,
  subcommand: Subcommand,
): [PackageManager, Bytes] | ThrownInstallErrorError {
  "use inline";
  const result = packageManagerRealInit(ctx, cli, subcommand);
  if (result instanceof ThrownInstallErrorError) return result;
  return result;
}

const TIME_PASSER_LAST_TIME: Lasting<u64[]> = only<u64>(0n);

const RAW_PTR: Lasting<(PackageManager | null)[]> = only<PackageManager | null>(null);

const INITIALIZED: Lasting<boolean[]> = only<boolean>(false);

const ENV_LOADER: Gc<Ref<Pinned<Loader> | null>> = new Ref<Pinned<Loader> | null>(newAtomicCell<Pinned<Loader> | null>(null));

/**
 * Process-lifetime storage for `http::httpThread::InitOpts.absCaFileName`.
 * `OnceLock` per PORTING.md §Forbidden — never `Box.leak` to mint `&'static`.
 */
const ABS_CA_FILE_NAME: Lasting<(Bytes | null)[]> = only<Bytes | null>(null);

/**
 * Process-lifetime storage for `http::httpThread::InitOpts.ca` C-strings
 * (never freed).
 */
const CA: Lasting<(Pinned<Vec<Bytes>> | null)[]> = only<Pinned<Vec<Bytes>> | null>(null);

export function clearCachedItemsDependingOnLockfileBuffer(self: PackageManager): void {
  self.rootPackageId.id = null;
}

/**
 * Reshaped for borrowck — `Lockfile.loadFromCwd` takes the manager as
 * a separate argument while the receiver borrows `this.lockfile`, which
 * is a self-referential split borrow. Encapsulated here so callers stay
 * in safe code.
 */
export function loadLockfileFromCwd<ATTEMPT_OTHER extends Exact<boolean>>(self: PackageManager, attemptOther: ATTEMPT_OTHER): LoadResult {
  "use inline";
  clearCachedItemsDependingOnLockfileBuffer(self);
  const pm: PackageManager | null = self;
  const lf: Lockfile | null = pm.lockfile;
  const log = pm.log;
  return lf.loadFromCwd(pm, log!, attemptOther);
}

/** `nothing` is the end of the error message for a missing lockfile, e.g. "nothing to update". */
export function loadLockfileFromCwdOrExit(self: PackageManager, nothing: string): void {
  const silent = self.options.logLevel === LogLevel.Silent;
  const cause = loadLockfileFromCwd(self, true);
  switch (cause.kind) {
    case LoadResultKind.Ok:
      return;
    case LoadResultKind.NotFound:
      if (!silent) {
        errGeneric("missing lockfile, {s}", [nothing]);
        printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} run 'bun install' first\n`);
        break;
      }
      break;
    case LoadResultKind.Err: {
      const cause2 = cause.value;
      if (!silent) {
        cause2.report(logMut(self));
        break;
      }
      break;
    }
  }
  exit(1);
}

export function crash(self: PackageManager): never {
  "use inline";
  if (self.options.logLevel !== LogLevel.Silent) logMut(self).print(errorWriter());
  bunCoreGlobalCrash();
}

export function hasEnoughTimePassedBetweenWaitingMessages(self: PackageManager): boolean {
  const iter = eventLoopHandleIterationNumber(self.eventLoop);
  if (TIME_PASSER_LAST_TIME[0] < iter) {
    TIME_PASSER_LAST_TIME[0] = iter;
    return true;
  }
  return false;
}

export function configureEnvForScripts(self: PackageManager): true | ThrownInstallErrorError {
  "use inline";
  if (!self.hasConfiguredEnvForScripts) {
    const result = configureEnvForScriptsRun(self);
    if (result instanceof ThrownInstallErrorError) return result;
    self.hasConfiguredEnvForScripts = true;
  }
  return true;
}

export function packageManagerHttpProxy(self: PackageManager, url: Pinned<URL>): Pinned<URL> | null {
  "use inline";
  // `envMut()` yields an unbounded `&'a Loader` (process-lifetime
  // singleton), so the returned `URL<'_>` borrows for `'static`.
  return envMut(self).getHttpProxyFor(url);
}

/**
 * The proxy settings in the environment. They are passed along with `httpProxy` so that a
 * redirect uses the proxy that applies to its own URL.
 */
export function proxySettings(self: PackageManager): Gc<Ref<ProxySettings>> | null {
  "use inline";
  return ProxySettings.fromEnv(packageManagerEnv(self));
}

export function tlsRejectUnauthorized(self: PackageManager): boolean {
  return packageManagerEnv(self).getTlsRejectUnauthorized();
}

/**
 * Auto-install blocks the JS thread while it waits for a response, so it gives up after 30
 * seconds of silence instead of the default five minutes.
 */
export function idleTimeoutSeconds(self: PackageManager): u32 | null {
  "use inline";
  return self.options.runtimeAutoInstall && packageManagerEnv(self).get(letters("BUN_CONFIG_HTTP_IDLE_TIMEOUT")) === null ? 30 : null;
}

/**
 * A blocking request, with the proxy and the certificate check the environment asks for.
 * Send it with `sendWithRetries`, unless the registry must not receive the request twice.
 */
export function registryRequest(
  self: PackageManager,
  method: Method,
  url: Pinned<URL>,
  headers: Pinned<MultiArrayListHeaderEntry>,
  headersBuf: Bytes,
  body: Bytes,
): AsyncHTTP {
  const httpProxy = packageManagerHttpProxy(self, url);
  const req = AsyncHTTP.initSync(method, url, headers, headersBuf, body, httpProxy, proxySettings(self), FetchRedirect.Follow);
  let reqLives = true;
  try {
    req.client.flags.rejectUnauthorized = tlsRejectUnauthorized(self);
    req.client.flags.redirectCredentials = RedirectCredentialsPolicy.HttpsUpgrade;
    reqLives = false;
    return req;
  } finally {
    if (reqLives) dropAsyncHTTP(req);
  }
}

/** Runs the mini loop, or blocks a JavaScript thread, until `isDone`. */
export function sleepUntil(self: PackageManager, isDone: (a: PackageManager) => boolean): void {
  flush();
  using parked = pinned(Parked.new());
  for (;;) {
    const wakes = parked.wakes();
    if (isDone(self)) return;
    if (self.eventLoop.kind === EventLoopHandleKind.Js) {
      parked.wait(wakes);
      continue;
    }
    // No task reads it. It lets `self` escape, because exit handlers write to the manager.
    eventLoopHandleTick(self.eventLoop, self);
  }
}

export function ensureTempNodeGypScript(self: PackageManager): true | ThrownInstallErrorError {
  "use inline";
  // The body is
  // already idempotent (early-returns when `nodeGypTempdirName` is
  // non-empty), so a simple `AtomicBool` ran-flag suffices.
  // NB: not `runOnce!` — body is fallible and the contract is
  // "2nd call = Ok(()) regardless of 1st outcome" (D006).
  if (Ordered.exchange(ENSURE_TEMP_NODE_GYP_SCRIPT_ONCE, 0, true)) return true;
  return ensureTempNodeGypScriptRun(self);
}

export function packageManagerEnv(self: PackageManager): Pinned<Loader> {
  "use inline";
  // `env` is set during init() and never None afterward; `BackRef.get`
  // encapsulates the deref under the back-reference invariant.
  return self.env!.get<Pinned<Loader>>();
}

/**
 * Reborrow the process-global env loader.
 *
 * Lifetime is decoupled from `&self` as in [`logMut`]: the loader is a leaked allocation
 * outside the manager (set once in `init()`), and callers interleave env
 * mutation with disjoint `&mut this.X` field writes.
 */
export function envMut(self: PackageManager): Pinned<Loader> {
  return self.env!.asPtr<Pinned<Loader>>()!;
}

function configureEnvForScriptsRun(this_: PackageManager): true | ThrownInstallErrorError {
  runCommandSeedScriptEnv(envMut(this_));
  // Overwritten like npm does: an outer `bun run` in another project may have left a stale value.
  envMut(this_).map.put(letters("npm_config_local_prefix"), ResolverFileSystem.get().topLevelDir());
  const initCwdEntry = pinned(envMut(this_).map.getOrPutWithoutValue(letters("INIT_CWD")));
  if (!initCwdEntry.foundExisting) {
    const all = withoutTrailingSep(ResolverFileSystem.get().topLevelDir());
    initCwdEntry.valuePtr.become(new HashTableValue(kept(all)));
  }
  // The resolver-tier
  // `FileSystem` mirrors `FileSystem` for `top_level_dir`.
  const pathsFs = PathsFileSystem.instance();
  envMut(this_).loadCcachePath(pathsFs);
  // Run node-gyp jobs in parallel.
  // https://github.com/nodejs/node-gyp/blob/7d883b5cf4c26e76065201f85b0be36d5ebdcc0e/lib/build.js#L150-L184
  const threadCount = getThreadCount();
  if (threadCount > 2) {
    const env = envMut(this_);
    if (!env.has(letters("JOBS"))) {
      const jobsStr = itoa<u16>(threadCount);
      env.map.putAllocValue(letters("JOBS"), jobsStr);
    }
  }
  const nodePath = envMut(this_).getNodePath(pathsFs);
  if (nodePath !== null) {
    const result = envMut(this_).loadNodeJsConfig(pathsFs, nodePath.asSlice());
    let e: ThrownDotenvErrorError;
    if (result instanceof ThrownDotenvErrorError) {
      e = result;
      return new ThrownInstallErrorError(errorFromDotenvErrorError(e.error));
    }
  } else {
    const currentPath = packageManagerEnv(this_).get(letters("PATH")) ?? NOTHING;
    const pathVar = pinned(new Buf(currentPath.length));
    pathVar.add(currentPath);
    let bunPath = NOTHING;
    let result: true | ThrownInstallErrorError;
    {
      const ref = new Ref<Bytes>(bunPath);
      const fakeTemporaryNodeExecutable = runCommandCreateFakeTemporaryNodeExecutable(pathVar, ref);
      bunPath = ref.value;
      result = fakeTemporaryNodeExecutable;
    }
    if (!(result instanceof ThrownInstallErrorError)) {
      envMut(this_).map.put(letters("PATH"), pathVar.bytes());
      const loadNodeJsConfig = envMut(this_).loadNodeJsConfig(pathsFs, bunPath);
      let e: ThrownDotenvErrorError;
      if (loadNodeJsConfig instanceof ThrownDotenvErrorError) {
        e = loadNodeJsConfig;
        return new ThrownInstallErrorError(errorFromDotenvErrorError(e.error));
      }
    }
  }
  resolveBinDirsInPath(envMut(this_));
  return true;
}

const ENSURE_TEMP_NODE_GYP_SCRIPT_ONCE: Lasting<boolean[]> = only<boolean>(false);

/** Kept until the process exits, because scripts find the shim through PATH. */
const NODE_GYP_TEMPDIR: Lasting<([i32, Bytes] | null)[]> = only<[i32, Bytes] | null>(null);

function removeNodeGypTempdir(): void {
  const isSet = NODE_GYP_TEMPDIR[0] !== null;
  catchUp();
  if (isSet) {
    const tempdir = NODE_GYP_TEMPDIR[0]![0];
    const name = NODE_GYP_TEMPDIR[0]![1];
    let result: true | ThrownSysErrorError;
    try {
      borrow(tempdir).deleteTree(name);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      result = e;
    }
  }
}

function ensureTempNodeGypScriptRun(manager: PackageManager): true | ThrownInstallErrorError {
  if (manager.nodeGypTempdirName.length !== 0) return true;
  const tempdir = getTemporaryDirectory(manager);
  using pathBuf = pinned(pathBufferPoolGet());
  let nodeGypTempdirName: Bytes;
  try {
    nodeGypTempdirName = ResolverFileSystem.tmpname(letters("node-gyp"), pathBuf.buf, fastRandom());
  } catch (e) {
    if (!(e instanceof ThrownResolverErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromResolverErrorError(e.error));
  }
  // used later for adding to path for scripts
  manager.nodeGypTempdirName = kept(nodeGypTempdirName);
  const d = caught(() => tempdir.handle.makeOpenPath(manager.nodeGypTempdirName, OpenDirOptions.default()), ThrownSysErrorError);
  if (d instanceof ThrownSysErrorError) {
    if (d instanceof ThrownSysErrorError) {
      if (d.error.getErrno() === SystemErrno.EEXIST) {
        printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: the temporary directory for node-gyp already exists\n`);
        // it should not exist
        bunCoreGlobalCrash();
      }
    }
    if (!(d instanceof ThrownSysErrorError)) unreachable();
    const p = d.error.getName();
    printTintedTo(
      Destination.Stderr,
      c => `${c.r}${c.red}error${c.r}: could not create the temporary directory for node-gyp: ${c.b}${c.red}${asUtf8(p)}${c.r}\n`,
    );
    bunCoreGlobalCrash();
  }
  using nodeGypTempdir2: Pinned<Dir> = d;
  const given: [Fd, Bytes] = [tempdir.handle.fd, kept(manager.nodeGypTempdirName)];
  let isSet = false;
  const turn = beginOnce(addressOfElement(NODE_GYP_TEMPDIR, 0));
  try {
    if (NODE_GYP_TEMPDIR[0] === null) {
      NODE_GYP_TEMPDIR[0] = given;
      isSet = true;
    }
  } finally {
    endOnce(turn);
  }
  if (!((isSet || new ThrownFdAndBoxU8s(given)) instanceof ThrownFdAndBoxU8s)) addExitCallback(removeNodeGypTempdir);
  // windows does not have an executable bit
  // `Dir` has no `createFile`; route through `File.openat` with
  // create-file flags (`O_WRONLY|O_CREAT|O_TRUNC`).
  const nodeGypFile = caught(
    (): Pinned<File> => File.openat(d.fd, bytesNear(FILE_NAME), WRONLY | CREAT | TRUNC | O_CLOEXEC, MODE),
    ThrownSysErrorError,
  );
  if (nodeGypFile instanceof ThrownSysErrorError) {
    const p = nodeGypFile.error.getName();
    printTintedTo(
      Destination.Stderr,
      c => `${c.r}${c.red}error${c.r}: could not create the temporary directory for node-gyp: ${c.b}${c.red}${asUtf8(p)}${c.r}\n`,
    );
    bunCoreGlobalCrash();
  }
  using nodeGypFile2: Pinned<File> = nodeGypFile;
  const result3 = failureOf(() => nodeGypFile.writeAll(bytesNear(CONTENT)), ThrownSysErrorError);
  if (result3 instanceof ThrownSysErrorError) {
    const all = result3.error.getName();
    const p = FILE_NAME as string;
    printTintedTo(
      Destination.Stderr,
      c => `${c.r}${c.red}error${c.r}: could not write the ${p} file: ${c.b}${c.red}${asUtf8(all)}${c.r}\n`,
    );
    bunCoreGlobalCrash();
  }
  // `bun x` removes the PATH entry that equals BUN_WHICH_IGNORE_CWD, so the two must be identical.
  const nodeGypAbsDir = pinned(GenericPath.fromParts([zBoxAsZstr(tempdir.path), manager.nodeGypTempdirName]));
  // Add our node-gyp tempdir to the path
  const existingPath: Bytes = packageManagerEnv(manager).get(letters("PATH")) ?? NOTHING;
  const pathVar = pinned(new Buf(existingPath.length + 1 + zStrLen(nodeGypAbsDir.asSlice())));
  pathVar.add(existingPath);
  if (existingPath.length !== 0 && existingPath[existingPath.length - 1] !== DELIMITER) pathVar.push(DELIMITER);
  pathVar.add(nodeGypAbsDir.asSlice());
  envMut(manager).map.put(letters("PATH"), pathVar.bytes());
  envMut(manager).map.putAllocKeyAndValue(letters("BUN_WHICH_IGNORE_CWD"), nodeGypAbsDir.asSlice());
  return true;
}

const FILE_NAME: string = "node-gyp";

const MODE: u32 = 493;

const CONTENT: string =
  '#!/bin/sh\nif [ "x$npm_config_node_gyp" = "x" ]; then\n  bun x --silent node-gyp $@\nelse\n  "$npm_config_node_gyp" $@\nfi\n';

function httpThreadOnInitError(err: InitError, opts: Pinned<InitOpts>): never {
  const absCaZ = opts.absCaFileName;
  switch (err) {
    case InitError.LoadCAFile: {
      const withDrive = pinned(GenericPath.fromU8(absCaZ));
      withDrive.addCurrentDrive();
      if (!existsZ(withDrive.asSlice())) errGeneric("could not find the CA file '{s}'", [asUtf8(absCaZ)]);
      else errGeneric("could not load the CA file '{s}': it can't be read, or it holds no valid PEM certificate", [asUtf8(absCaZ)]);
      break;
    }
    case InitError.InvalidCAFile:
      errGeneric("the CA file '{s}' holds no valid certificate", [asUtf8(absCaZ)]);
      break;
    case InitError.InvalidCA:
      errGeneric('the "ca" setting holds no valid certificate');
      break;
    case InitError.InvalidCRL:
      errGeneric("the certificate revocation list (CRL) is invalid");
      break;
    default:
      errGeneric("could not start the HTTP client thread");
      break;
  }
  bunCoreGlobalCrash();
}

function allocatePackageManager(
  options: Pinned<Options>,
  log: Log | null,
  rootDir: Pinned<DirEntry>,
  env: Pinned<Loader>,
  originalPackageJsonPath: Bytes,
  rootPackageJsonPath: Bytes,
  workspacePackageJsonCache: Pinned<WorkspacePackageJSONCache>,
  workspaceNameHash: u64 | null,
  subcommand: Subcommand,
  rootPackageJsonNameAtTimeOfInit: Bytes,
): PackageManager | null {
  // Uninitialized memory, abort-on-OOM.
  const p = boxed<PackageManager | null>(
    new PackageManager(
      /* rootDir */ new DirEntry(
        /* dir */ NOTHING,
        /* fd */ 0,
        /* generation */ 0,
        /* data */ new StringHashMap<Pinned<ResolverFsEntry>, Vec<Pinned<ResolverFsEntry>>, typeof OfBytes3>(
          new MapHashMap<Bytes, Pinned<ResolverFsEntry>, typeof OfBytes3>(
            Places.new(),
            /* keys */ new Vec<Bytes>(),
            /* values */ new Vec<Pinned<ResolverFsEntry>>(),
            /* ofK */ OfBytes3,
          ),
        ),
        /* waiting */ new Buf(),
        /* searches */ 0,
        /* listing */ 0,
      ),
      /* log */ null,
      /* timestampForManifestCacheControl */ 0,
      /* extractedCount */ 0,
      new DiffSummary(
        /* add */ 0,
        /* remove */ 0,
        /* firstChange */ null,
        new Records<DroppedRow>(),
        /* update */ 0,
        /* scriptOnlyUpdates */ 0,
        /* overridesChanged */ false,
        /* overriddenNames */ new Vec<u64>(),
        /* catalogsChanged */ false,
        /* packageExtensionsChanged */ false,
        /* removedExtensionRows */ new Vec<[u64, u64]>(),
        /* addedTrustedDependencies */ new ArrayHashMap<u32, Bytes, ArrayIdentityContext>(
          /* keys */ new Vec<u32>(),
          /* values */ new Vec<Bytes>(),
          /* hashes */ new Vec<u32>(),
          /* index */ null,
          /* ctx */ new ArrayIdentityContext(),
        ),
        /* removedTrustedDependencies */ false,
        /* patchedDependenciesChanged */ false,
        /* workspaceVersionsChanged */ false,
        /* prunedWorkspaces */ new Vec<u64>(),
        /* membersLeftOut */ new Vec<u32>(),
        /* secondEntries */ new Vec<u32>(),
      ),
      /* env */ null,
      new Progress(
        /* terminal */ null,
        /* supportsAnsiEscapeCodes */ false,
        /* nodes */ madeTimes<Pinned<Node>>(
          4,
          () => new Node(/* name */ new Uint8Array(128), /* nameLen */ 0, 0, /* estimatedTotalItems */ 0, /* completedItems */ 0),
        ).slice(),
        /* recentlyUpdatedChild */ null,
        /* timer */ null,
        /* prevRefreshTimestamp */ 0n,
        /* refreshRateNs */ 0n,
        /* done */ false,
        /* columnsWritten */ 0,
      ),
      /* downloadsNode */ null,
      /* scriptsNode */ null,
      { kind: TrackInstalledBinKind.None },
      /* toUpdate */ false,
      0,
      /* updateRequests */ [],
      /* updateRequestIndex */ new ZigHashMapHashMap<u64, u32, IdentityContext<u64>, typeof OfIdentityContextU64>(
        /* metadata */ new Buf(),
        /* slots */ new Vec<[u64, u32] | null>(),
        /* size */ 0,
        /* available */ 0,
        /* ofC */ OfIdentityContextU64,
      ),
      /* auditFixPins */ [],
      /* rootPackageJsonNameAtTimeOfInit */ NOTHING,
      new RootPackageId(null),
      /* workspaceRootNameHash */ 0n,
      /* workspaceRootVersion */ NOTHING,
      /* taskBatch */ new Batch(
        /* len */ 0,
        /* tasks */ new Vec<Pinned<ThreadingThreadPoolTask> | null>(),
        /* ahead */ new Vec<(a: Installing) => void>(),
        /* urgent */ new Vec<(a: Installing) => void>(),
      ),
      /* taskQueue */ new ZigHashMapHashMap<Id, Pinned<Vec<TaskCallbackContext>>, AutoHashContext, typeof OfAutoHashContext7>(
        /* metadata */ new Buf(),
        /* slots */ new Vec<[u64, Pinned<Vec<TaskCallbackContext>>] | null>(),
        /* size */ 0,
        /* available */ 0,
        /* ofC */ OfAutoHashContext7,
      ),
      /* manifests */ new PackageManifestMap(
        new ZigHashMapHashMap<u64, PackageManifestMapValue, IdentityContext<u64>, typeof OfIdentityContextU64>(
          /* metadata */ new Buf(),
          /* slots */ new Vec<[u64, PackageManifestMapValue] | null>(),
          /* size */ 0,
          /* available */ 0,
          /* ofC */ OfIdentityContextU64,
        ),
      ),
      /* folders */ new ZigHashMapHashMap<Key, FolderResolverEntry, AutoHashContext, typeof OfAutoHashContext28>(
        /* metadata */ new Buf(),
        /* slots */ new Vec<[Key, FolderResolverEntry] | null>(),
        /* size */ 0,
        /* available */ 0,
        /* ofC */ OfAutoHashContext28,
      ),
      /* gitRepositories */ new ZigHashMapHashMap<Id, true, AutoHashContext, typeof OfAutoHashContext7>(
        /* metadata */ new Buf(),
        /* slots */ new Vec<[u64, true] | null>(),
        /* size */ 0,
        /* available */ 0,
        /* ofC */ OfAutoHashContext7,
      ),
      /* gitCommits */ new ZigHashMapHashMap<Id, Pinned<Buf>, AutoHashContext, typeof OfAutoHashContext7>(
        /* metadata */ new Buf(),
        /* slots */ new Vec<[u64, Pinned<Buf>] | null>(),
        /* size */ 0,
        /* available */ 0,
        /* ofC */ OfAutoHashContext7,
      ),
      /* gitTasks */ new VecDeque<InstallPackageManagerTaskTask>(new Vec<InstallPackageManagerTaskTask>(), 0),
      /* runningGitTasks */ 0,
      /* gitEnv */ null,
      /* appendedTaskPackages */ new ZigHashMapHashMap<Id, u32, AutoHashContext, typeof OfAutoHashContext7>(
        /* metadata */ new Buf(),
        /* slots */ new Vec<[u64, u32] | null>(),
        /* size */ 0,
        /* available */ 0,
        /* ofC */ OfAutoHashContext7,
      ),
      /* networkDedupeMap */ new ZigHashMapHashMap<Id, DedupeMapEntry, IdentityContext<Id>, typeof OfIdentityContextId>(
        /* metadata */ new Buf(),
        /* slots */ new Vec<[u64, DedupeMapEntry] | null>(),
        /* size */ 0,
        /* available */ 0,
        /* ofC */ OfIdentityContextId,
      ),
      /* networkTarballBatch */ new Vec<AsyncHTTP>(),
      /* networkResolveBatch */ new Vec<AsyncHTTP>(),
      new LinearFifo2<Pinned<NetworkTask>, Lasting<(Pinned<NetworkTask> | null)[]>, 32>(
        /* buf */ madeTimes<Pinned<NetworkTask> | null>(32, (): Pinned<NetworkTask> | null => null).slice(),
        /* head */ 0,
        /* count */ 0,
        /* n */ 32,
      ),
      new RetryQueue(new Vec<[u64, Pinned<NetworkTask>]>(), false, 0),
      /* patchBatch */ new Batch(
        /* len */ 0,
        /* tasks */ new Vec<Pinned<ThreadingThreadPoolTask> | null>(),
        /* ahead */ new Vec<(a: Installing) => void>(),
        /* urgent */ new Vec<(a: Installing) => void>(),
      ),
      /* pendingPreCalcHashes */ 0,
      /* totalTasks */ 0,
      /* pendingLifecycleScriptTasks */ 0,
      /* finishedInstalling */ false,
      /* totalScripts */ 0,
      /* hasConfiguredEnvForScripts */ false,
      /* rootLifecycleScripts */ null,
      /* nodeGypTempdirName */ NOTHING,
      new Lockfile(
        /* format */ 0,
        /* textLockfileVersion */ 0,
        /* metaHash */ new Uint8Array(32),
        /* convertedRows */ null,
        /* packages */ new MultiArrayList2<Pinned<Package<u64>>, Vec<Pinned<ResolutionType<u64>>>>(
          /* name */ new Vec<[u64]>(),
          /* nameHash */ new Vec<u64>(),
          new Vec<Pinned<ResolutionType<u64>>>(),
          /* dependencies */ new Vec<ExternalSlice<Pinned<Dependency>>>(),
          /* resolutions */ new Vec<ExternalSlice<u32>>(),
          new Vec<Pinned<Meta>>(),
          new Vec<Bin>(),
          new Vec<PackageScriptsScripts>(),
          /* len */ 0,
        ),
        new Buffers(
          /* trees */ new Records<Tree>(),
          /* hoistedDependencies */ new Vec<u32>(),
          /* resolutions */ new Vec<u32>(),
          /* dependencies */ new Vec<Pinned<Dependency>>(),
          /* externStrings */ new Vec<ExternalString>(),
          /* stringBytes */ new Buf(),
        ),
        new ZigHashMapHashMap<u64, InstallLockfileEntry, IdentityContext<u64>, typeof OfIdentityContextU64>(
          /* metadata */ new Buf(),
          /* slots */ new Vec<[u64, InstallLockfileEntry] | null>(),
          /* size */ 0,
          /* available */ 0,
          /* ofC */ OfIdentityContextU64,
        ),
        new StringPool(
          new ZigHashMapHashMap<u64, SemverStringString, IdentityContext<u64>, typeof OfIdentityContextU64>(
            /* metadata */ new Buf(),
            /* slots */ new Vec<[u64, [u64]] | null>(),
            /* size */ 0,
            /* available */ 0,
            /* ofC */ OfIdentityContextU64,
          ),
        ),
        new Scratch(
          /* duplicateCheckerMap */ new ZigHashMapHashMap<u64, Loc, IdentityContext<u64>, typeof OfIdentityContextU64>(
            /* metadata */ new Buf(),
            /* slots */ new Vec<[u64, i32] | null>(),
            /* size */ 0,
            /* available */ 0,
            /* ofC */ OfIdentityContextU64,
          ),
          /* dependencyListQueue */ new DependencyQueue(
            /* commanded */ new Lane(
              new LinearFifo<QueuedRows, Lasting<QueuedRows[]>, typeof OfQueuedRowss>(
                /* buf */ [],
                /* head */ 0,
                /* count */ 0,
                /* ofB */ OfQueuedRowss,
              ),
              0,
              0,
            ),
            /* askedAs */ new ZigHashMapHashMap<u32, Pinned<Dependency>, AutoHashContext, typeof OfAutoHashContext21>(
              /* metadata */ new Buf(),
              /* slots */ new Vec<[u32, Pinned<Dependency>] | null>(),
              /* size */ 0,
              /* available */ 0,
              /* ofC */ OfAutoHashContext21,
            ),
            /* found */ new Lane(
              new LinearFifo<QueuedRows, Lasting<QueuedRows[]>, typeof OfQueuedRowss>(
                /* buf */ [],
                /* head */ 0,
                /* count */ 0,
                /* ofB */ OfQueuedRowss,
              ),
              0,
              0,
            ),
            /* waitsFor */ null,
          ),
          /* unplacedSubtree */ new DynamicBitSet(0, []),
          /* refreshing */ new DynamicBitSet(0, []),
        ),
        new LockfileScripts(
          /* preinstall */ new Vec<Bytes>(),
          /* install */ new Vec<Bytes>(),
          /* postinstall */ new Vec<Bytes>(),
          /* preprepare */ new Vec<Bytes>(),
          /* prepare */ new Vec<Bytes>(),
          /* postprepare */ new Vec<Bytes>(),
        ),
        /* workspacePaths */ new ArrayHashMap<u64, SemverStringString, ArrayIdentityContextU64>(
          /* keys */ new Vec<u64>(),
          /* values */ new Vec<[u64]>(),
          /* hashes */ new Vec<u32>(),
          /* index */ null,
          /* ctx */ new ArrayIdentityContextU64(),
        ),
        /* workspaceVersions */ new ArrayHashMap<u64, VersionType<u64>, ArrayIdentityContextU64>(
          /* keys */ new Vec<u64>(),
          /* values */ new Vec<VersionType<u64>>(),
          /* hashes */ new Vec<u32>(),
          /* index */ null,
          /* ctx */ new ArrayIdentityContextU64(),
        ),
        /* selfContainedWorkspaces */ new ArrayHashMap<u64, true, ArrayIdentityContextU64>(
          /* keys */ new Vec<u64>(),
          /* values */ new Vec<true>(),
          /* hashes */ new Vec<u32>(),
          /* index */ null,
          /* ctx */ new ArrayIdentityContextU64(),
        ),
        new LinkedMembers(
          new StringHashMap<LinkedMember, Vec<LinkedMember>, typeof OfBytes3>(
            new MapHashMap<Bytes, LinkedMember, typeof OfBytes3>(
              Places.new(),
              /* keys */ new Vec<Bytes>(),
              /* values */ new Vec<LinkedMember>(),
              /* ofK */ OfBytes3,
            ),
          ),
          new StringHashMap<true, Vec<true>, typeof OfBytes3>(
            new MapHashMap<Bytes, true, typeof OfBytes3>(
              Places.new(),
              /* keys */ new Vec<Bytes>(),
              /* values */ new Vec<true>(),
              /* ofK */ OfBytes3,
            ),
          ),
          NOTHING,
        ),
        /* trustedDependencies */ null,
        new ArrayHashMap<u64, PatchedDep, ArrayIdentityContextU64>(
          /* keys */ new Vec<u64>(),
          /* values */ new Vec<PatchedDep>(),
          /* hashes */ new Vec<u32>(),
          /* index */ null,
          /* ctx */ new ArrayIdentityContextU64(),
        ),
        /* overrides */ new OverrideMap(
          new ArrayHashMap<u64, Pinned<Dependency>>(
            /* keys */ new Vec<u64>(),
            /* values */ new Vec<Pinned<Dependency>>(),
            /* hashes */ new Vec<u32>(),
            /* index */ null,
            /* ctx */ new AutoContext(),
          ),
          new Records<ScopedOverride>(),
          /* scopedNames */ new ArrayHashMap<u64, true>(
            /* keys */ new Vec<u64>(),
            /* values */ new Vec<true>(),
            /* hashes */ new Vec<u32>(),
            /* index */ null,
            /* ctx */ new AutoContext(),
          ),
          new OwnerIndex(new Vec<u32>(), 0),
        ),
        /* catalogs */ new CatalogMap(
          new ArrayHashMap<SemverStringString, Pinned<Dependency>>(
            /* keys */ new Vec<[u64]>(),
            /* values */ new Vec<Pinned<Dependency>>(),
            /* hashes */ new Vec<u32>(),
            /* index */ null,
            /* ctx */ new AutoContext(),
          ),
          new ArrayHashMap<SemverStringString, Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>>(
            /* keys */ new Vec<[u64]>(),
            /* values */ new Vec<Pinned<ArrayHashMap<SemverStringString, Pinned<Dependency>>>>(),
            /* hashes */ new Vec<u32>(),
            /* index */ null,
            /* ctx */ new AutoContext(),
          ),
        ),
        new PackageExtensions(new Records<Rule>(), new Vec<Applied>()),
        /* savedConfigVersion */ null,
        /* loadedPackageCount */ 0,
        /* heldAtLoad */ new DynamicBitSet(0, []),
        /* exactPinned */ new DynamicBitSet(0, []),
        /* onlyBundled */ new DynamicBitSet(0, []),
      ),
      new Options(
        0,
        /* global */ false,
        /* globalBinDir */ 0,
        /* explicitGlobalDirectory */ NOTHING,
        /* binPath */ NOTHING,
        /* didOverrideDefaultScope */ false,
        /* registryFromCommandLine */ false,
        new Scope(
          /* name */ NOTHING,
          /* auth */ NOTHING,
          new OwnedURL(NOTHING),
          /* urlHash */ 0n,
          new FolderCacheKey(NOTHING, 0n, false),
          /* token */ NOTHING,
          /* user */ NOTHING,
          /* declaredInNpmrc */ false,
          /* urlAuthKey */ null,
        ),
        /* registries */ new ZigHashMapHashMap<u64, Pinned<Scope>, IdentityContext<u64>, typeof OfIdentityContextU64>(
          /* metadata */ new Buf(),
          /* slots */ new Vec<[u64, Pinned<Scope>] | null>(),
          /* size */ 0,
          /* available */ 0,
          /* ofC */ OfIdentityContextU64,
        ),
        new Records<UrlAuth>(),
        /* cacheDirectory */ NOTHING,
        /* enable */ 0,
        /* do_ */ 0,
        /* positionals */ [],
        /* update */ new DependencyGroup(NOTHING, NOTHING, 0),
        /* dryRun */ false,
        /* check_ */ false,
        /* linkWorkspacePackages */ false,
        /* remotePackageFeatures */ new Features(
          /* dependencies */ false,
          /* devDependencies */ false,
          /* isMain */ false,
          /* isWorkspace */ false,
          /* isFolder */ false,
          /* optionalDependencies */ false,
          /* peerDependencies */ false,
          /* trustedDependencies */ false,
          /* workspaces */ false,
          /* patchedDependencies */ false,
          /* checkForDuplicateDependencies */ false,
          /* uncheckedWorkspaceRanges */ false,
        ),
        /* localPackageFeatures */ new Features(
          /* dependencies */ false,
          /* devDependencies */ false,
          /* isMain */ false,
          /* isWorkspace */ false,
          /* isFolder */ false,
          /* optionalDependencies */ false,
          /* peerDependencies */ false,
          /* trustedDependencies */ false,
          /* workspaces */ false,
          /* patchedDependencies */ false,
          /* checkForDuplicateDependencies */ false,
          /* uncheckedWorkspaceRanges */ false,
        ),
        { kind: PatchFeaturesKind.Nothing },
        /* filterPatterns */ [],
        /* addCatalog */ null,
        /* packDestination */ NOTHING,
        /* packFilename */ NOTHING,
        /* packGzipLevel */ null,
        /* jsonOutput */ false,
        /* maxRetryCount */ 0,
        /* minSimultaneousRequests */ 0,
        /* maxConcurrentLifecycleScripts */ 0,
        new PublishConfig(
          /* access */ null,
          /* tag */ NOTHING,
          /* otp */ NOTHING,
          /* authType */ null,
          /* tolerateRepublish */ false,
          /* provenanceFlag */ null,
          /* provenanceNpmrc */ null,
        ),
        /* ca */ [],
        /* caFileName */ NOTHING,
        /* saveTextLockfile */ null,
        /* lockfileOnly */ false,
        /* runtimeAutoInstall */ false,
        /* gitTagVersion */ false,
        /* allowSameVersion */ false,
        /* preid */ NOTHING,
        /* message */ null,
        /* force */ false,
        /* topOnly */ false,
        /* depth */ null,
        0,
        /* publicHoistPattern */ null,
        /* hoistPattern */ null,
        /* hoist */ false,
        0,
        /* securityScanner */ null,
        /* minimumReleaseAgeMs */ null,
        /* minimumReleaseAgeExcludes */ null,
        /* cpu */ 0,
        /* os */ 0,
        /* libc */ 0,
        /* configVersion */ null,
      ),
      new Vec<PreinstallState>(),
      new InstallPostinstallOptimizerList(
        new ArrayHashMap<u64, PostinstallOptimizer, ArrayIdentityContextU64>(
          /* keys */ new Vec<u64>(),
          /* values */ new Vec<PostinstallOptimizer>(),
          /* hashes */ new Vec<u32>(),
          /* index */ null,
          /* ctx */ new ArrayIdentityContextU64(),
        ),
        false,
        false,
      ),
      /* globalLinkDir */ null,
      /* globalDir */ null,
      /* globalLinkDirPath */ NOTHING,
      /* peerDependencies */ new LinearFifo<u32, Lasting<u32[]>, typeof OfU32s>(
        /* buf */ [],
        /* head */ 0,
        /* count */ 0,
        /* ofB */ OfU32s,
      ),
      /* peerAskers */ null,
      /* localInRoot */ new Vec<u64>(),
      /* aliasRows */ new Vec<[u64, u32, u32]>(),
      /* patchedVersions */ null,
      /* knownNpmAliases */ new ZigHashMapHashMap<u64, Bytes, AutoHashContext, typeof OfAutoHashContext22>(
        /* metadata */ new Buf(),
        /* slots */ new Vec<[u64, Bytes] | null>(),
        /* size */ 0,
        /* available */ 0,
        /* ofC */ OfAutoHashContext22,
      ),
      { kind: EventLoopHandleKind.Js },
      /* trustedDepsToAddToPackageJson */ new Vec<Bytes>(),
      /* anyFailedToInstall */ false,
      /* originalPackageJsonPath */ NOTHING,
      /* rootPackageJsonPath */ NOTHING,
      /* workspaceNameHash */ null,
      new WorkspacePackageJSONCache(
        new StringHashMap<Pinned<MapEntry>, Records<MapEntry>, typeof OfBytes3>(
          new MapHashMap<Bytes, Pinned<MapEntry>, typeof OfBytes3, Records<MapEntry>>(
            Places.new(),
            /* keys */ new Vec<Bytes>(),
            /* values */ new Records<MapEntry>(),
            /* ofK */ OfBytes3,
          ),
        ),
      ),
      /* updatingPackages */ new StringArrayHashMap<Pinned<PackageUpdateInfo>>(
        new ArrayHashMap<Bytes, Pinned<PackageUpdateInfo>, BoxedSliceContext>(
          /* keys */ new Vec<Bytes>(),
          /* values */ new Vec<Pinned<PackageUpdateInfo>>(),
          /* hashes */ new Vec<u32>(),
          /* index */ null,
          /* ctx */ new BoxedSliceContext(new StringContext()),
        ),
        new StringContext(),
      ),
      /* updatingCatalogs */ new Vec<Pinned<CatalogUpdateInfo>>(),
      /* updateTargetWorkspaces */ null,
      /* namedUpdateReachable */ null,
      /* keptPatched */ new Vec<u32>(),
      /* keptPatchedText */ new Buf(),
      /* heldMessages */ null,
      new ZigHashMapHashMap<Id, Pinned<ManifestFailure>, IdentityContext<Id>, typeof OfIdentityContextId>(
        /* metadata */ new Buf(),
        /* slots */ new Vec<[u64, Pinned<ManifestFailure>] | null>(),
        /* size */ 0,
        /* available */ 0,
        /* ofC */ OfIdentityContextId,
      ),
      new LookAhead(
        /* seen */ new ZigHashMapHashMap<u64, true, IdentityContext<u64>, typeof OfIdentityContextU64>(
          /* metadata */ new Buf(),
          /* slots */ new Vec<[u64, true] | null>(),
          /* size */ 0,
          /* available */ 0,
          /* ofC */ OfIdentityContextU64,
        ),
        /* waiting */ new ZigHashMapHashMap<Id, Wanted, IdentityContext<Id>, typeof OfIdentityContextId>(
          /* metadata */ new Buf(),
          /* slots */ new Vec<[u64, Wanted] | null>(),
          /* size */ 0,
          /* available */ 0,
          /* ofC */ OfIdentityContextId,
        ),
        /* arrived */ new Vec<u64>(),
        /* inPeerPass */ false,
        /* deferredPeersSeen */ 0,
      ),
      new RemotePackages(
        new Vec<u64>(),
        new ZigHashMapHashMap<Id, Pinned<ArrivedPackage>, IdentityContext<Id>, typeof OfIdentityContextId>(
          /* metadata */ new Buf(),
          /* slots */ new Vec<[u64, Pinned<ArrivedPackage>] | null>(),
          /* size */ 0,
          /* available */ 0,
          /* ofC */ OfIdentityContextId,
        ),
      ),
      /* dedupeReport */ null,
      /* filteredLinkTargets */ null,
      /* pendingFilteredWrite */ null,
      new Vec<Pinned<EditedPackageJson>>(),
      /* wrotePackageJson */ false,
      new Vec<Pinned<MigratedPackageJson>>(),
      new State(
        /* enabled */ false,
        /* autoUse */ new Vec<u64>(),
        new Records<Add>(),
        /* rootEntries */ new Vec<[Bytes, Bytes]>(),
        /* members */ new Vec<WorkspaceTarget>(),
      ),
      /* patchedDependenciesToRemove */ new ArrayHashMap<u64, true>(
        /* keys */ new Vec<u64>(),
        /* values */ new Vec<true>(),
        /* hashes */ new Vec<u32>(),
        /* index */ null,
        /* ctx */ new AutoContext(),
      ),
      /* pendingPatchCommit */ new PendingCommit(null, null),
      /* activeLifecycleScripts */ null,
      /* lastReportedSlowLifecycleScriptAt */ 0n,
      /* cachedTickForSlowLifecycleScriptLogging */ 0n,
    ),
  ).value;
  Relaxed.store(RAW_PTR, 0, p);
  const runtimeAutoInstall = options.runtimeAutoInstall;
  Relaxed.store(INBOX.runtimeAutoInstallAt, 0, runtimeAutoInstall);
  if (isMainThread()) {
    const uwsLoop = Loop.get();
    Relaxed.store(INBOX.uwsLoopAt, 0, uwsLoop);
  }
  // remaining defaults:
  p!.options.become(options);
  p!.activeLifecycleScripts = intrusiveDefault();
  p!.networkTaskFifo.become(LinearFifo2.init32());
  p!.retryQueue.become(RetryQueue.default());
  p!.log = log;
  p!.rootDir = rootDir;
  p!.env = BackRef.newMut(env);
  p!.lockfile = Lockfile.default();
  p!.eventLoop = runtimeAutoInstall ? eventLoopHandleJsCurrent() : eventLoopHandleLeakMini();
  p!.originalPackageJsonPath = originalPackageJsonPath;
  p!.rootPackageJsonPath = rootPackageJsonPath;
  p!.workspacePackageJsonCache.become(workspacePackageJsonCache);
  p!.workspaceNameHash = workspaceNameHash;
  p!.subcommand = subcommand;
  p!.rootPackageJsonNameAtTimeOfInit = rootPackageJsonNameAtTimeOfInit;
  p!.timestampForManifestCacheControl = 0;
  p!.extractedCount = 0;
  p!.summary.become(DiffSummary.default());
  p!.progress.become(Progress.default());
  p!.downloadsNode = null as NodeId | null;
  p!.scriptsNode = null as NodeId | null;
  p!.trackInstalledBin = { kind: TrackInstalledBinKind.None } as TrackInstalledBin;
  p!.toUpdate = false;
  p!.updateRequests = [];
  p!.updateRequestIndex.become(
    ZigHashMapHashMap.default2<u64, u32, IdentityContext<u64>, typeof OfIdentityContextU64>(OfIdentityContextU64),
  );
  p!.auditFixPins = [];
  p!.rootPackageId.become(RootPackageId.default());
  p!.workspaceRootNameHash = 0n;
  p!.workspaceRootVersion = NOTHING;
  p!.taskBatch.become(Batch.default());
  p!.taskQueue.become(
    ZigHashMapHashMap.default2<Id, Pinned<Vec<TaskCallbackContext>>, AutoHashContext, typeof OfAutoHashContext7>(OfAutoHashContext7),
  );
  p!.manifests.become(PackageManifestMap.default());
  p!.folders.become(ZigHashMapHashMap.default2<Key, FolderResolverEntry, AutoHashContext, typeof OfAutoHashContext28>(OfAutoHashContext28));
  p!.gitRepositories.become(ZigHashMapHashMap.default2<Id, true, AutoHashContext, typeof OfAutoHashContext7>(OfAutoHashContext7));
  p!.gitCommits.become(ZigHashMapHashMap.default2<Id, Pinned<Buf>, AutoHashContext, typeof OfAutoHashContext7>(OfAutoHashContext7));
  p!.gitTasks.become(VecDeque.default<InstallPackageManagerTaskTask>());
  p!.runningGitTasksAt[0] = 0;
  p!.gitEnv = newJsCell<GitEnv | null>(null);
  p!.appendedTaskPackages.become(ZigHashMapHashMap.default2<Id, u32, AutoHashContext, typeof OfAutoHashContext7>(OfAutoHashContext7));
  p!.networkDedupeMap.become(
    ZigHashMapHashMap.default2<Id, DedupeMapEntry, IdentityContext<Id>, typeof OfIdentityContextId>(OfIdentityContextId),
  );
  p!.networkTarballBatch.become(new Vec<AsyncHTTP>());
  p!.networkResolveBatch.become(new Vec<AsyncHTTP>());
  p!.patchBatch.become(Batch.default());
  p!.pendingPreCalcHashesAt[0] = 0;
  p!.totalTasks = 0;
  p!.pendingLifecycleScriptTasksAt[0] = 0;
  p!.finishedInstallingAt[0] = false;
  p!.totalScripts = 0;
  p!.hasConfiguredEnvForScripts = false;
  p!.rootLifecycleScripts = null as Pinned<PackageScriptsList> | null;
  p!.nodeGypTempdirName = NOTHING;
  p!.preinstallState.become(new Vec<PreinstallState>());
  p!.postinstallOptimizer.become(InstallPostinstallOptimizerList.default());
  p!.globalLinkDir = null as Pinned<Dir> | null;
  p!.globalDir = null as Pinned<Dir> | null;
  p!.globalLinkDirPath = NOTHING;
  p!.peerDependencies.become(LinearFifo.init2<u32, typeof OfU32s, u32>(OfU32s));
  p!.peerAskers = null as Pinned<Vec<[u64, u32, u32, boolean]>> | null;
  p!.localInRoot.become(new Vec<u64>());
  p!.aliasRows.become(new Vec<[u64, u32, u32]>());
  p!.patchedVersions = null as Pinned<Vec<[u64, VersionType<u64>]>> | null;
  p!.knownNpmAliases.become(ZigHashMapHashMap.default2<u64, Bytes, AutoHashContext, typeof OfAutoHashContext22>(OfAutoHashContext22));
  p!.trustedDepsToAddToPackageJson.become(new Vec<Bytes>());
  p!.anyFailedToInstall = false;
  p!.updatingPackages.become(StringArrayHashMap.default2<Pinned<PackageUpdateInfo>>());
  p!.updatingCatalogs.become(new Vec<Pinned<CatalogUpdateInfo>>());
  p!.updateTargetWorkspaces = null as Lasting<UpdateTargetWorkspace[]> | null;
  p!.namedUpdateReachable = null as Pinned<DynamicBitSet> | null;
  p!.keptPatched.become(new Vec<u32>());
  p!.keptPatchedText.become(new Buf());
  p!.heldMessages = null as Pinned<Vec<[HeldAbout, Pinned<Vec<Msg>>]>> | null;
  p!.manifestFailures.become(
    ZigHashMapHashMap.default2<Id, Pinned<ManifestFailure>, IdentityContext<Id>, typeof OfIdentityContextId>(OfIdentityContextId),
  );
  p!.lookAhead.become(LookAhead.default());
  p!.remotePackages.become(RemotePackages.default());
  p!.dedupeReport = null as Report | null;
  p!.filteredLinkTargets = null as LinkTargets | null;
  p!.pendingFilteredWrite = null as Pinned<PendingWrite> | null;
  p!.editedPackageJsons.become(new Vec<Pinned<EditedPackageJson>>());
  p!.wrotePackageJson = false;
  p!.migratedPackageJsonMoves.become(new Vec<Pinned<MigratedPackageJson>>());
  p!.catalogAdd.become(State.default());
  p!.patchedDependenciesToRemove.become(ArrayHashMap.default2<u64, true, AutoContext, typeof AutoContext>(AutoContext));
  p!.pendingPatchCommit.become(PendingCommit.default());
  p!.lastReportedSlowLifecycleScriptAt = 0n;
  // In place: zeros only the 256 B occupancy bitset; no stack temporary, no memcpy.
  p!.cachedTickForSlowLifecycleScriptLogging = 0n;
  Relaxed.store(INITIALIZED, 0, true);
  addExitCallback(() => {});
  return p;
}

export function packageManagerRealGet(): PackageManager | null {
  "use inline";
  // `allocatePackageManager()` is the sole writer and runs on the main
  // thread before any caller of `get()`; Acquire pairs with its Release.
  return Ordered.load(RAW_PTR, 0);
}

function overlayBunfigInstall(install: Pinned<BunInstall>, bunfig: Pinned<BunInstall>): void {
  const {
    defaultRegistry,
    scoped,
    urlAuth,
    lockfilePath,
    saveLockfilePath,
    cacheDirectory,
    dryRun,
    force,
    saveDev,
    saveOptional,
    savePeer,
    saveLockfile,
    production,
    saveYarnLockfile,
    disableCache,
    disableManifestCache,
    globalDir,
    globalBinDir,
    frozenLockfile,
    exact,
    concurrentScripts,
    cafile,
    saveTextLockfile,
    ca,
    ignoreScripts,
    provenance,
    linkWorkspacePackages,
    nodeLinker,
    globalStore,
    securityScanner,
    minimumReleaseAgeMs,
    minimumReleaseAgeExcludes,
    publicHoistPattern,
    hoistPattern,
    hoist,
    offline,
  } = bunfig;
  if (defaultRegistry !== null) install.defaultRegistry = defaultRegistry as Pinned<NpmRegistry> | null;
  if (scoped !== null) {
    const existing = install.scoped;
    if (!(existing !== null && !existing.scopes.inner.isEmpty())) {
      install.scoped = scoped as Pinned<NpmRegistryMap> | null;
    } else {
      const all = scoped.scopes.inner.keys.all();
      const npmRegistrys = scoped.scopes.inner.values.all();
      const count = Math.min(all.length, npmRegistrys.length);
      for (let i = 0; i < count; i++) {
        const name = all[i];
        const registry = npmRegistrys[i];
        existing.scopes.insert(name, registry.clone());
      }
    }
  }
  install.urlAuth.add(urlAuth.all());
  // `ca` + `cafile` are one setting: bunfig replaces both or neither.
  if (ca !== null || cafile !== null) {
    install.ca = ca;
    install.cafile = cafile;
  }
  if (lockfilePath !== null) install.lockfilePath = lockfilePath;
  if (saveLockfilePath !== null) install.saveLockfilePath = saveLockfilePath;
  if (cacheDirectory !== null) install.cacheDirectory = cacheDirectory;
  if (dryRun !== null) install.dryRun = dryRun;
  if (force !== null) install.force = force;
  if (saveDev !== null) install.saveDev = saveDev;
  if (saveOptional !== null) install.saveOptional = saveOptional;
  if (savePeer !== null) install.savePeer = savePeer;
  if (saveLockfile !== null) install.saveLockfile = saveLockfile;
  if (production !== null) install.production = production;
  if (saveYarnLockfile !== null) install.saveYarnLockfile = saveYarnLockfile;
  if (disableCache !== null) install.disableCache = disableCache;
  if (disableManifestCache !== null) install.disableManifestCache = disableManifestCache;
  if (globalDir !== null) install.globalDir = globalDir;
  if (globalBinDir !== null) install.globalBinDir = globalBinDir;
  if (frozenLockfile !== null) install.frozenLockfile = frozenLockfile;
  if (exact !== null) install.exact = exact;
  if (concurrentScripts !== null) install.concurrentScripts = concurrentScripts;
  if (saveTextLockfile !== null) install.saveTextLockfile = saveTextLockfile;
  if (ignoreScripts !== null) install.ignoreScripts = ignoreScripts;
  if (provenance !== null) install.provenance = provenance;
  if (linkWorkspacePackages !== null) install.linkWorkspacePackages = linkWorkspacePackages;
  if (nodeLinker !== null) install.nodeLinker = nodeLinker;
  if (globalStore !== null) install.globalStore = globalStore;
  if (securityScanner !== null) install.securityScanner = securityScanner;
  if (minimumReleaseAgeMs !== null) install.minimumReleaseAgeMs = minimumReleaseAgeMs;
  if (minimumReleaseAgeExcludes !== null) install.minimumReleaseAgeExcludes = minimumReleaseAgeExcludes;
  if (publicHoistPattern !== null) install.publicHoistPattern = publicHoistPattern;
  if (hoistPattern !== null) install.hoistPattern = hoistPattern;
  if (hoist !== null) install.hoist = hoist;
  if (offline !== null) install.offline = offline;
}

function packageJsonIn(dir: Bytes): GenericPath<Pinned<HeapBackend>> {
  return GenericPath.fromParts([dir, letters("package.json")]);
}

/**
 * A relative `$NPM_CONFIG_USERCONFIG` is relative to `startDir`. A later file in `projectNpmrcs`
 * overrides an earlier one, and all of them override the user's own .npmrc.
 */
function loadNpmrcFiles(
  bunfig: Pinned<BunInstall>,
  env: Pinned<Loader>,
  startDir: Bytes,
  projectNpmrcs: Pulled<Bytes>,
  diagnostics: NpmrcDiagnostics,
): BunInstall {
  // npm's `userconfig` replaces both candidates below (actions/setup-node exports it).
  let userconfig: Bytes | null = null;
  for (const item of [letters("NPM_CONFIG_USERCONFIG"), letters("npm_config_userconfig")] as const) {
    const bytes = env.get(item);
    if (bytes !== null && bytes.length !== 0) {
      userconfig = bytes;
      break;
    }
  }
  // An empty or relative value is ignored, as it is when `.bunfig.toml` is looked up.
  const path = XDG_CONFIG_HOME.get();
  const configHome = path !== null ? existingSpelling(fdCwd(), path) : null;
  let userNpmrc: Pinned<GenericPath<Pinned<HeapBackend>>> | null;
  if (userconfig !== null) {
    const file = expandHome(userconfig);
    const file2 = typedSpelling(startDir, file, fromPortable);
    const path = pinned(GenericPath.resolve([startDir, cowDeref_U8s(file2)]));
    path.copyTrailingSepFrom(cowDeref_U8s(file2));
    userNpmrc = path;
  } else {
    // npm ignores XDG_CONFIG_HOME: `$XDG_CONFIG_HOME/.npmrc` counts only when that file exists.
    const f = (dir: Bytes | null): Pinned<GenericPath<Pinned<HeapBackend>>> | null => {
      if (!(dir !== null && isFullyQualified(dir))) return null;
      return GenericPath.resolve([dir, letters(".npmrc")]);
    };
    const genericPath = f(configHome !== null ? cowDeref_U8s(configHome) : null);
    const genericPath2 = genericPath !== null && existsZ(genericPath.asSlice()) ? genericPath : null;
    if (genericPath2 !== null) {
      userNpmrc = genericPath2;
    } else {
      const f2 = (dir: Bytes | null): Pinned<GenericPath<Pinned<HeapBackend>>> | null => {
        if (!(dir !== null && isFullyQualified(dir))) return null;
        return GenericPath.resolve([dir, letters(".npmrc")]);
      };
      userNpmrc = f2(HOME.get());
    }
  }
  const bytes = userNpmrc !== null ? userNpmrc.asSlice() : null;
  const bytess: Lasting<Bytes[]> = bytes !== null ? [bytes] : [];
  const paths = pinned(vecOf(bytess));
  while (!!projectNpmrcs.has()) {
    const path = projectNpmrcs.take();
    paths.push(path);
  }
  const install = BunInstall.default();
  loadNpmrcConfig(install, bunfig, env, diagnostics, paths.all());
  return install.moved();
}

/** Returns true if npm's `ignore-scripts` is set in the environment. It can only turn scripts off. */
function envIgnoresScripts(env: Pinned<Loader>): boolean {
  let found: boolean = false;
  for (const item of [letters("NPM_CONFIG_IGNORE_SCRIPTS"), letters("npm_config_ignore_scripts")] as const) {
    const value = env.get(item);
    if (value === null) continue;
    if (value.length !== 0 && npmConfigBool(value)) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * Returns true if the configuration makes `bun install` in `cwd`, the working directory, skip
 * lifecycle scripts even without `--ignore-scripts`. This is for `bun create`, which has no
 * `PackageManager`. It resets the AST store.
 */
export function configIgnoresScripts(ctx: ContextData, env: Pinned<Loader>, cwd: Bytes): boolean | ThrownInstallErrorError {
  const result = loadConfig(Tag.InstallCommand, null, ctx);
  let e: ThrownBunfigErrorError;
  if (result instanceof ThrownBunfigErrorError) {
    e = result;
    return new ThrownInstallErrorError(errorFromBunfigErrorError(e.error));
  }

  if (envIgnoresScripts(env)) return true;
  const noBunfig = BunInstall.default();
  const bunfig = ctx.install ?? noBunfig;
  const ignoreScripts = bunfig.ignoreScripts;
  if (ignoreScripts !== null) return ignoreScripts;
  const all: Lasting<Bytes[]> = [Z];
  const npmrc = pinned(loadNpmrcFiles(bunfig, env, cwd, new Pulled<Bytes>(all), NpmrcDiagnostics.Discard));
  return npmrc.ignoreScripts ?? false;
}

/**
 * Returns the cache directory set in the user's own `.bunfig.toml`, or else in their `.npmrc`.
 * Those are the files that the `bun add` spawned by `bunx` reads. This is for `bunx`, which has no
 * `PackageManager`.
 */
export function userCacheDirectory(env: Pinned<Loader>, cwd: Bytes): Bytes | null {
  let result: Pinned<BunInstall> | null | undefined;
  try {
    result = loadUserInstallSection();
  } catch (e) {
    if (!(e instanceof ThrownBoxU8s)) throw e;
    result = undefined;
  }
  const bunInstall = result !== undefined ? result : null;
  const bunfig = bunInstall ?? BunInstall.default();
  if (bunfig.cacheDirectory !== null) return bunfig.cacheDirectory;
  return pinned(loadNpmrcFiles(bunfig, env, cwd, new Pulled<Bytes>([]), NpmrcDiagnostics.Discard)).cacheDirectory;
}

/**
 * The upward directory walk that `init` does: first to the nearest `package.json`, then on to
 * the workspace root.
 */
class PackageJsonWalk implements Value {
  constructor(
    public cwd: Bytes,
    public nextDir: Bytes | null,
    /** `<dir>/package.json` for the directory that `next` returned last. */
    readonly path: Inline<Pinned<GenericPath<Pinned<HeapBackend>>>>,
  ) {}

  become(this: Pinned<PackageJsonWalk>, other: PackageJsonWalk): void {
    this.cwd = other.cwd;
    this.nextDir = other.nextDir;
    this.path.become(other.path);
  }

  static new(cwd: Bytes): PackageJsonWalk {
    return new PackageJsonWalk(cwd, cwd, GenericPath.new());
  }

  /** Returns the next directory and the result of opening its `package.json`. */
  next(this: Pinned<PackageJsonWalk>, flags: i32): [Bytes, Pinned<File> | ThrownSysErrorError] | null {
    for (;;) {
      const dir = this.nextDir;
      if (dir === null) return null;
      this.nextDir = directoryAbove(dir);
      this.path.setHeapBackend(dir);
      this.path.push(letters("package.json"));
      const opened = caught((): Pinned<File> => File.openat(fdCwd(), this.path.asSlice(), flags | O_CLOEXEC, 0), ThrownSysErrorError);
      let resultLives = true;
      try {
        if (
          !(opened instanceof ThrownSysErrorError && opened.error.getErrno() === SystemErrno.ENOENT) &&
          dir.length !== this.cwd.length &&
          isSharedDirectory(dir)
        ) {
          printTintedTo(
            Destination.Stderr,
            c =>
              `${c.yellow}warn${c.r}${c.d}:${c.r} ignoring package.json in ${c.b}${asUtf8(dir)}${c.r}: directory is writable by other users\n`,
          );
          flush();
          continue;
        }
        resultLives = false;
        return [dir, opened];
      } finally {
        if (resultLives) {
          if (!(opened instanceof ThrownSysErrorError)) opened.drop();
        }
      }
    }
  }
}

/** Every walk toward the root takes this step, so that what two of them yield can be compared. */
function directoryAbove(dir: Bytes): Bytes | null {
  "use inline";
  const path = dirname(dir);
  return path !== null ? withoutTrailingSep(path) : null;
}

/**
 * Continues `walk` above `childCwd` to find the workspace root that `childCwd` belongs to. Only
 * the first package.json with a `workspaces` field counts. If it lists `childCwd`, this returns
 * the root's directory, its open package.json and the hash of the workspace's name.
 *
 * `lastName` receives the `name` of the last package.json that was read. `members` receives every
 * workspace, read from disk. Without `members` no workspace is read and the returned hash is 0:
 * `childCwd` is then only matched against the patterns in `workspaces`.
 */
function findWorkspaceRoot(
  walk: Pinned<PackageJsonWalk>,
  childCwd: Bytes,
  log: Log,
  members: [Pinned<WorkspaceMap>, Pinned<WorkspacePackageJSONCache>] | null,
  lastName: Aim<Bytes> | null,
): [Bytes, Pinned<File>, u64] | null | ThrownInstallErrorError {
  const workspaceMap: [Pinned<WorkspaceMap>, Pinned<WorkspacePackageJSONCache>] | null = members !== null ? [members[0], members[1]] : null;
  const result = findWorkspaceRootAbove(walk, childCwd, log, workspaceMap, lastName);
  if (result instanceof ThrownInstallErrorError) return result;
  const found = result;
  let foundLives = true;
  try {
    if (found !== null) {
      foundLives = false;
      return found;
    }
    // A workspace can be a symlink to a folder outside the root. The root is then only found above
    // the path that the user typed to get here.
    const childCwd2 = pathAsTyped(childCwd);
    if (childCwd2 === null) return null;
    walk.become(PackageJsonWalk.new(childCwd2));
    walk.nextDir = directoryAbove(childCwd2);
    if (members !== null) {
      const names = members[0];
      names.become(WorkspaceMap.init());
    }
    const workspaceRootAbove = findWorkspaceRootAbove(walk, childCwd2, log, members, lastName);
    if (workspaceRootAbove instanceof ThrownInstallErrorError) return workspaceRootAbove;
    return workspaceRootAbove;
  } finally {
    if (foundLives) {
      if (found !== null) found[1].drop();
    }
  }
}

/**
 * Returns `dir` as `$PWD` spells it, which keeps the symlinks that the user went through. The
 * process must have started in `dir` or below it. Returns `null` if `$PWD` gives the same path, or
 * one that does not lead to `dir`.
 */
function pathAsTyped(dir: Bytes): Bytes | null {
  const startDir = PathsFileSystem.instance().initialTopLevelDir();
  const belowDir = stripPrefixBytes(withoutTrailingSep(startDir), dir);
  if (belowDir === null) return null;
  const pwd = PWD.get();
  if (pwd === null) return null;
  const typed = stripSuffixBytes(withoutTrailingSep(pwd), belowDir);
  if (typed === null) return null;
  if (isSame(typed, dir) || !(belowDir.length === 0 || belowDir[0] === ch("/")) || !isAbsolute(typed)) return null;
  const iterator = splitAny(cut(typed, 1), letters("/"));
  let found: boolean = false;
  for (let part = iterator.next(); part !== null; part = iterator.next()) {
    if (part.length === 0 || (part.length === 1 && part[0] === ch(".")) || isText(part, "..")) {
      found = true;
      break;
    }
  }
  if (found) return null;
  const there: Pinned<Stat> | null = orNull(() => stat(zBoxAsZstr(zBoxFromBytes(typed))), ThrownSysErrorError);
  if (there === null) return null;
  const here: Pinned<Stat> | null = orNull(() => stat(zBoxAsZstr(zBoxFromBytes(dir))), ThrownSysErrorError);
  if (here === null) return null;
  return there.stDev === here.stDev && there.stIno === here.stIno ? typed : null;
}

function findWorkspaceRootAbove(
  walk: Pinned<PackageJsonWalk>,
  childCwd: Bytes,
  log: Log,
  members: [Pinned<WorkspaceMap>, Pinned<WorkspacePackageJSONCache>] | null,
  lastName: Aim<Bytes> | null,
): [Bytes, Pinned<File>, u64] | null | ThrownInstallErrorError {
  // Finding the workspace root must not depend on its package.json being writable.
  for (let item = walk.next(RDONLY); item !== null; item = walk.next(RDONLY)) {
    const [parent, opened] = item;
    let openedLives = true;
    try {
      if (!!(opened instanceof ThrownSysErrorError)) continue;
      openedLives = false;
      let openedLives2 = true;
      try {
        let jsonStatSize: usize;
        try {
          jsonStatSize = opened.getEndPos();
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
        }
        const jsonBuf = pinned(Buf.filled(jsonStatSize + 64, 0));
        let jsonLen: usize;
        try {
          jsonLen = opened.preadAll(jsonBuf.bytes(), 0n);
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
        }
        // Keep the path that was opened. The real path of the file descriptor may be on another
        // drive or outside the project.
        const jsonSource = pinned(Source.initPathString(walk.path.asSlice(), cut(jsonBuf.room, 0, jsonLen)));
        const result = parsedJsonParsePackageJson(jsonSource, log);
        let e: ThrownParsersErrorError;
        if (result instanceof ThrownParsersErrorError) {
          e = result;
          return new ThrownInstallErrorError(errorFromParsersErrorError(e.error));
        }
        const json = result.root;
        if (lastName !== null) {
          const jsonLetters = json.get(letters("name"));
          if (jsonLetters !== null) {
            const data = jsonLetters.data;
            const name = data.kind === DataKind.EString ? storeRefAsPtr<Pinned<EString>>(data.value)!.data : null;
            if (name !== null) aim<Bytes>(lastName, kept(name));
          }
        }
        const prop = json.asProperty(letters("workspaces"));
        if (prop !== null) {
          const valueLoc = propertyValueLoc(cowDeref_U8s(jsonSource.contents), prop.loc) ?? prop.loc;
          const data = prop.expr.data;
          let names: NamesArray | null;
          if (data.kind === DataKind.EArrayJSON) {
            const arr = data.value;
            names = { kind: NamesArrayKind.Immutable, first: storeRefGet2<ArrayJSON>(arr), second: valueLoc };
          } else if (data.kind === DataKind.EObjectJSON) {
            const obj = data.value;
            const row =
              storeRefGet2(obj)
                .properties()
                .find(item => isText(item.key, "packages")) ?? null;
            if (row !== null) {
              const x = row.value;
              if (x.kind === JsonValueKind.Array) {
                const arr = x.value;
                const packagesLoc = propertyValueLoc(cowDeref_U8s(jsonSource.contents), row.keyLoc) ?? row.keyLoc;
                names = { kind: NamesArrayKind.Immutable, first: storeRefGet2<ArrayJSON>(arr), second: packagesLoc };
              } else {
                names = null;
              }
            } else {
              names = null;
            }
          } else {
            names = null;
          }
          if (names === null) break;
          const names2 = names as NamesArray;
          if (members === null) {
            if (WorkspaceMap.lists(names2, jsonSource, childCwd)) {
              openedLives2 = false;
              return [parent, opened, 0n];
            }
            break;
          }
          const [workspaceNames, workspacePackageJsonCache] = members;
          const log = Log.init();
          // An error here is about some other workspace. A command that needs that workspace
          // reports it later.
          workspaceNames.processNamesArray(workspacePackageJsonCache, log, names2, jsonSource, prop.loc, {
            kind: MissingWorkspaceKind.Skip,
          });
          const rootDir = packageJsonDir(jsonSource);
          const childPath = pinned(GenericPath.relative(rootDir, childCwd).intoPortable());
          const all = workspaceNames.keys();
          const values = workspaceNames.values();
          const count = Math.min(all.length, values.length);
          let bytes: [Bytes, Pinned<PackageWorkspaceMapEntry>] | null = null;
          for (let i = 0; i < count; i++) {
            const dir = all[i];
            const value = values[i];
            if (isSame(dir, childPath.asSlice())) {
              bytes = [dir, value];
              break;
            }
          }
          if (bytes !== null) {
            const entry = bytes[1];
            const nameHash = builderStringHash(entry.name);
            openedLives2 = false;
            return [parent, opened, nameHash];
          }
          break;
        }
      } finally {
        if (openedLives2) opened.drop();
      }
    } finally {
      if (openedLives) {
        if (!(opened instanceof ThrownSysErrorError)) opened.drop();
      }
    }
  }
  return null;
}

/**
 * Returns true if `dir` is sticky and group- or world-writable, like `/tmp`. Any local user can
 * create a `package.json` there.
 */
function isSharedDirectory(dir: Bytes): boolean {
  const result = caught(() => stat(zBoxAsZstr(zBoxFromBytes(dir))), ThrownSysErrorError);
  return !(
    !(result instanceof ThrownSysErrorError) && holdsFor(result.stMode, mode => (mode & ISVTX) === 0 || (mode & (IWGRP | IWOTH)) === 0)
  );
}

/**
 * Finds the project that `dir` is in, the way `init` does: the directory of the nearest
 * package.json, or the workspace root that this directory belongs to. A package.json that only
 * says how to read the files next to it, such as `{ "type": "commonjs" }`, belongs to the project
 * above it. If there is no project above, the topmost such directory is the project.
 *
 * Returns the project's directory, and the topmost directory of the project that is `dir` or a
 * parent of it. The two differ for a workspace that a symlink leads to.
 *
 * `unreadable` receives the path of a package.json that could be the project's but cannot be read
 * or parsed.
 */
function findProject(
  dir: Bytes,
  workspacePackageJsonCache: Pinned<WorkspacePackageJSONCache>,
  unreadable: Ref<Bytes | null>,
): [Bytes, Bytes] | null {
  const walk = pinned(PackageJsonWalk.new(dir));
  let project: Bytes | null = null as Bytes | null;
  let topmost: Bytes | null = null;
  // A package.json without a `name` cannot be a workspace, so no workspace root is looked for.
  let isNamed: boolean = false;
  for (let item = walk.next(RDONLY); item !== null; item = walk.next(RDONLY)) {
    const [dir, opened] = item;
    let openedLives = true;
    try {
      // A directory named package.json goes on to fail in the read below, on every platform: Unix
      // opens it, and Windows reports that it is a directory.
      let result: boolean;
      try {
        openedLives = false;
        if (opened instanceof ThrownSysErrorError) throw opened;
        opened.drop();
        result = false;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        const err = e.error;
        result = !err.isUnreadableFile(walk.path.asSlice()) && !err.isDirectory();
      }
      if (result) continue;
      const mapEntry = getResultUnwrap(workspacePackageJsonCache.getWithPath(Log.init(), walk.path.asSlice(), GetJSONOptions.default()));
      if (!(mapEntry instanceof ThrownInstallErrorError) && OF_A_PROJECT.some(x => mapEntry.root.get(x) !== null)) {
        project = dir;
        const name = mapEntry.root.get(letters("name"));
        isNamed =
          name !== null &&
          holdsFor(name.data, data => data.kind === DataKind.EString && storeRefAsPtr<Pinned<EString>>(data.value)!.data.length !== 0);
      } else {
        if (!(mapEntry instanceof ThrownInstallErrorError)) {
          topmost = dir;
          continue;
        }
        // This file could be the project's package.json.
        // This file could be the workspace root's package.json.
        unreadable.value = kept(walk.path.asSlice());
      }
      break;
    } finally {
      if (openedLives) {
        if (!(opened instanceof ThrownSysErrorError)) opened.drop();
      }
    }
  }
  const aboveDir = project ?? topmost;
  if (aboveDir === null) return null;
  if (project !== null && isNamed) {
    const rest = findWorkspaceRoot(walk, withoutTrailingSep(aboveDir), Log.init(), null, null);
    if (!(rest instanceof ThrownInstallErrorError) && rest !== null) {
      const root = rest[0];
      if (addressOfBytes(walk.cwd) !== addressOfBytes(dir)) {
        try {
          // The root was found above the path as the user typed it, so it is not a parent of
          // `dir`.
          return [root, aboveDir];
        } finally {
          rest[1].drop();
        }
      }
    }
    if (!(rest instanceof ThrownInstallErrorError) && rest !== null) {
      const root = rest[0];
      try {
        return [root, root];
      } finally {
        rest[1].drop();
      }
    }
    if (!(!(rest instanceof ThrownInstallErrorError) && rest === null)) unreadable.value = kept(walk.path.asSlice());
  }
  return [aboveDir, aboveDir];
}

const OF_A_PROJECT: Lasting<Bytes[]> = [
  letters("name"),
  letters("workspaces"),
  letters("dependencies"),
  letters("devDependencies"),
  letters("optionalDependencies"),
  letters("peerDependencies"),
];

/** `findProject` for `bunx`, which has no `PackageManager`. */
export function projectDirectory(cwd: Bytes): Bytes | null {
  const project = findProject(withoutTrailingSep(cwd), pinned(WorkspacePackageJSONCache.default()), new Ref<Bytes | null>(null));
  return project !== null ? project[0] : null;
}

/**
 * Returns `&'static mut PackageManager` — the process-singleton (held in
 * `holder::RAW_PTR`) is leaked for the process lifetime and `init()` is called
 * exactly once on the single CLI dispatch thread. Every
 * CLI command immediately reborrows the result as `&mut` for the command's
 * duration; centralising the deref here removes a dozen identical
 * `unsafe { &mut *ptr }` blocks at call sites.
 */
export function packageManagerRealInit(
  ctx: ContextData,
  cli: Pinned<CommandLineArguments>,
  subcommand: Subcommand,
): [PackageManager, Bytes] | ThrownInstallErrorError {
  // `.npmrc` is read below, before `Options.load` applies the log level.
  if (logLevelIsSilent(cli.logLevel)) DEFAULT_LOG_LEVEL.value = Level.Err as Level;
  let loaderPtr = ENV_LOADER.value;
  // A second `init()` runs with a different cwd, so it keeps what the first one read from the
  // `--env-file` paths.
  if (loaderPtr === null) {
    loaderPtr = alloc(Loader.init());
    ENV_LOADER.value = loaderPtr;
  }
  const env = loaderPtr!;
  // The `[Nms] ".env"` line is a timing trace, like the other `printElapsed` traces of install.
  env.quietLoadedFiles = !logLevelIsVerbose(cli.logLevel);
  if (cli.envFiles.length !== 0) {
    // Load these before the cwd changes, because their paths are relative to it.
    env.loadProcess();
    const result = env.load(new DirEntryKeys(new Vec<Bytes>()), cli.envFiles, DotEnvFileSuffix.Production, true);
    let e: ThrownDotenvErrorError;
    if (result instanceof ThrownDotenvErrorError) {
      e = result;
      return new ThrownInstallErrorError(errorFromDotenvErrorError(e.error));
    }
  }
  if (cli.global) {
    // `globalDir` is only read from the user's own bunfig or from the `--config` file.
    if (cli.config !== null) {
      const result = loadConfig(CONFIG_TAG, cli.config, ctx);
      let e: ThrownBunfigErrorError;
      if (result instanceof ThrownBunfigErrorError) {
        e = result;
        return new ThrownInstallErrorError(errorFromBunfigErrorError(e.error));
      }
    } else {
      loadGlobalBunfig(CONFIG_TAG, ctx);
    }
    // Non-consuming peek: `ctx.install` is
    // `Option<Box<BunInstall>>` borrowed via `&mut ContextData`; reborrow with
    // `as_deref()` so the boxed config remains in `ctx` for the
    // `getOrInsertWith` calls below (npmrc loading).
    let explicitGlobalDir = NOTHING;
    const opts = ctx.install;
    if (opts !== null) explicitGlobalDir = opts.globalDir ?? explicitGlobalDir;
    const globalDir = openGlobalDir(explicitGlobalDir);
    if (globalDir instanceof ThrownInstallErrorError) return globalDir;
    try {
      fchdir(globalDir);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
    }
  }
  // Registers the resolver-tier singleton
  // and seeds `top_level_dir` from `getcwd`.
  let fileSystem: Pinned<ResolverFileSystem> | null;
  try {
    fileSystem = ResolverFileSystem.init(null);
  } catch (e) {
    if (!(e instanceof ThrownResolverErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromResolverErrorError(e.error));
  }
  const fs = ResolverFileSystem.get();
  const originalCwdClone = kept(withoutTrailingSep(fs.topLevelDir()));
  let originalPackageJsonPath: Pinned<GenericPath<Pinned<HeapBackend>>> = packageJsonIn(originalCwdClone);
  const workspaceNames = pinned(WorkspaceMap.init());
  const workspacePackageJsonCache = pinned(new WorkspacePackageJSONCache(StringHashMap.default2_2()));
  let workspaceNameHash: u64 | null = null;
  const rootPackageJsonNameAtTimeOfInit: Gc<Ref<Bytes>> = new Ref<Bytes>(NOTHING);
  // Step 1. Find the nearest package.json directory
  //
  // We will walk up from the cwd, trying to find the nearest package.json file.
  let noProject: boolean = false;
  let rootPackageJsonFile: Pinned<File> | null;
  block: {
    let createdPackageJson: boolean = false;
    const walk = pinned(PackageJsonWalk.new(originalCwdClone));
    let thisCwd: Bytes;
    let childJson: Pinned<File> | null;
    block2: {
      // --dry-run and --no-save clear `Do.WRITE_PACKAGE_JSON` once the options load.
      const needWrite = subcommandWritesPackageJson(subcommand, cli.positionals.length > 1) && !cli.dryRun && !cli.noSave;
      for (;;) {
        const bytes = walk.next(needWrite ? RDWR : RDONLY);
        if (bytes === null) break;
        const [dir, opened] = bytes;
        let openedLives = true;
        try {
          // With `-g`, the project is the global directory. A package.json above it belongs
          // to some other project.
          if (cli.global) walk.nextDir = null as Bytes | null;
          if (!(opened instanceof ThrownSysErrorError)) {
            openedLives = false;
            let openedLives2 = true;
            try {
              thisCwd = withoutTrailingSep(dir);
              openedLives2 = false;
              childJson = opened;
              break block2;
            } finally {
              if (openedLives2) opened.drop();
            }
          }
          if (!(opened instanceof ThrownSysErrorError) || opened.error.getErrno() !== SystemErrno.ENOENT) {
            if (opened instanceof ThrownSysErrorError) {
              if (opened.error.getErrno() === SystemErrno.EACCES) {
                outputErr("EACCES", 'Permission denied while opening "{s}"', [asUtf8(walk.path.asSlice())]);
                if (needWrite) {
                  printTintedTo(
                    Destination.Stderr,
                    c => `${c.blue}note${c.r}${c.d}:${c.r} package.json must be writable to add packages\n`,
                  );
                } else if (enableColorFor(Destination.Stderr)) {
                  printTo(
                    Destination.Stderr,
                    `\u001b[34mnote\u001b[0m\u001b[2m:\u001b[0m package.json is missing read permissions, or is owned by another user\n`,
                  );
                } else {
                  printTo(Destination.Stderr, `note: package.json is missing read permissions, or is owned by another user\n`);
                }
                bunCoreGlobalCrash();
              }
            }
            if (!(opened instanceof ThrownSysErrorError)) unreachable();
            const e = opened.error;
            // `Output.err` accepts an error value directly.
            errSys(e, 'could not open "{s}"', [asUtf8(walk.path.asSlice())]);
            return new ThrownInstallErrorError(errorFromSysErrorError(e));
          }
        } finally {
          if (openedLives) {
            if (!(opened instanceof ThrownSysErrorError)) opened.drop();
          }
        }
      }
      if (
        cli.dryRun &&
        cli.filters.length === 0 &&
        (subcommand === Subcommand.Add || ((subcommand as Subcommand) === Subcommand.Install && cli.positionals.length > 1))
      ) {
        // The package.json that `bun add <package>` would create here is only kept in
        // memory.
        const result = workspacePackageJsonCache.insertUnwritten(Log.init(), originalPackageJsonPath.asSlice(), NEW_PACKAGE_JSON);
        if (result instanceof ThrownInstallErrorError) return result;
        thisCwd = originalCwdClone;
        noProject = true;
        childJson = null;
        break block2;
      }
      if (subcommand === Subcommand.Install) {
        if (cli.positionals.length > 1 && cli.filters.length === 0) {
          // this is `bun add <package>`.
          //
          // create the package.json instead of returning an error so that
          // `bun add <pkg>` works in an empty directory.
          thisCwd = originalCwdClone;
          createdPackageJson = true;
          const result = attemptToCreatePackageJsonAndOpen();
          if (result instanceof ThrownInstallErrorError) return result;
          childJson = result;
          break block2;
        }
      }
      if (cli.noProjectOk) {
        // Registry-only commands (`bun pm diff a b`) run fine from any folder: no root file, no workspaces.
        thisCwd = originalCwdClone;
        noProject = true;
        childJson = null;
        break block2;
      }
      return new ThrownInstallErrorError({ kind: InstallErrorErrorKind.MissingPackageJSON });
    }
    let x3Lives = true;
    try {
      originalPackageJsonPath = packageJsonIn(thisCwd);
      // Check if this is a workspace; if so, use root package
      if (subcommandShouldChdirToRoot(subcommand, cli.positionals.length > 1)) {
        // The directories above `bunx`'s tree are the user's cache and home, so it isn't a
        // workspace of anything there.
        const isBunxInstall = isBunxTree(thisCwd);
        if (!createdPackageJson && !noProject && !isBunxInstall) {
          const result = findWorkspaceRoot(
            walk,
            thisCwd,
            ctx.log!,
            [workspaceNames, workspacePackageJsonCache],
            subcommand === Subcommand.Pm ? new ToRef<Bytes>(rootPackageJsonNameAtTimeOfInit) : null,
          );
          if (result instanceof ThrownInstallErrorError) return result;
          if (result !== null) {
            const [parent, jsonFile, nameHash] = result;
            let jsonFileLives = true;
            try {
              // Intern via the resolver's DirnameStore so the slice is
              // process-lifetime (`setTopLevelDir` requires `'static`).
              fs.setTopLevelDir(dirnameStoreAppend(true, parent));
              workspaceNameHash = nameHash;
              // The root was found above the path as the user typed it. The root reads the
              // workspace's package.json under that path, so the same spelling is used here.
              if (addressOfBytes(walk.cwd) !== addressOfBytes(originalCwdClone)) originalPackageJsonPath = packageJsonIn(walk.cwd);
              jsonFileLives = false;
              rootPackageJsonFile = jsonFile;
              break block;
            } finally {
              if (jsonFileLives) jsonFile.drop();
            }
          }
        }
      }
      // Intern via DirnameStore so the slice is process-lifetime.
      fs.setTopLevelDir(dirnameStoreAppend(true, thisCwd));
      x3Lives = false;
      rootPackageJsonFile = childJson;
      break block;
    } finally {
      if (x3Lives) {
        if (childJson !== null) childJson.drop();
      }
    }
  }
  let x2Lives = true;
  try {
    const topLevelDirZ = zBoxFromBytes(fs.topLevelDir());
    try {
      chdir(zBoxAsZstr(topLevelDirZ));
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
    }
    // `loadConfig` was moved down into `bun_bunfig`
    // (MOVE_DOWN b0) so install can call it directly — no fn-pointer hook.
    if (!(cli.global && cli.config !== null)) {
      const config = loadConfig(CONFIG_TAG, cli.config, ctx);
      let e: ThrownBunfigErrorError;
      if (config instanceof ThrownBunfigErrorError) {
        e = config;
        return new ThrownInstallErrorError(errorFromBunfigErrorError(e.error));
      }
    }
    // Not from the fd's real path, so that relative paths never cross drives.
    let rootPackageJsonPath: Pinned<GenericPath<Pinned<HeapBackend>>>;
    try {
      rootPackageJsonPath = GenericPath.fromParts([fs.topLevelDir(), letters("package.json")]).checkLen();
    } catch (e) {
      if (!(e instanceof ThrownNameTooLong)) throw e;
      return new ThrownInstallErrorError(errorFrom_391());
    }
    const rootPackageJsonPath2 = zStrFromSliceWithNul(dirnameStoreAppend(true, asBytesWithNul(rootPackageJsonPath.asSlice())));
    // From here on, package.json is read by path, and written by path by the commands that write
    // it.
    x2Lives = false;
    if (rootPackageJsonFile !== null) rootPackageJsonFile.drop();
    const topLevelDir = fs.topLevelDir();
    // Returns the resolver's BSSMap-owned
    // `*EntriesOption` slot.
    let entriesOption: Pinned<DirEntry>;
    try {
      let entriesOption2: EntriesOption;
      try {
        entriesOption2 = ResolverFileSystem.instance().readDirectory(topLevelDir, 0, true);
      } catch (e) {
        if (!(e instanceof ThrownResolverErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromResolverErrorError(e.error));
      }
      entriesOption = entriesOptionTryEntries(entriesOption2);
    } catch (e) {
      if (!(e instanceof ThrownResolverErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromResolverErrorError(e.error));
    }
    env.loadProcess();
    // This is read before the project's `.env` files are loaded, so they cannot set it.
    const ignoresScripts = envIgnoresScripts(env);
    if (cli.envFiles.length === 0 && !cli.noEnvFile && !ctx.args.disableDefaultEnvFiles) {
      // `.data` must only be probed while `entriesMutex` is held.
      const entriesLock = ResolverFileSystem.get().fs.entriesMutex.lockGuard();
      let envProbeKeys: DirEntryKeys;
      try {
        const iterator = pinned(entriesOption.filled().data.inner.iter());
        const vec = pinned(new Vec<Bytes>());
        for (let next = iterator.next(); next !== null; next = iterator.next()) vec.push(kept(next[0]));
        envProbeKeys = new DirEntryKeys(vec);
      } finally {
        mutexGuardDrop(entriesLock);
      }
      // Follows `BUN_ENV` / `NODE_ENV` like `bun run`, but defaults to the production set.
      const nodeEnv = env.getNodeEnv();
      const suffix =
        nodeEnv !== null && isText(nodeEnv, "development")
          ? DotEnvFileSuffix.Development
          : nodeEnv !== null && isText(nodeEnv, "test")
            ? DotEnvFileSuffix.Test
            : DotEnvFileSuffix.Production;
      const result = env.load(envProbeKeys, [], suffix, false);
      let e: ThrownDotenvErrorError;
      if (result instanceof ThrownDotenvErrorError) {
        e = result;
        return new ThrownInstallErrorError(errorFromDotenvErrorError(e.error));
      }
    }
    // `bunx` sets these for this command alone. They are removed because lifecycle scripts and the
    // security scanner get a copy of this map.
    env.map.remove(letters("BUN_INTERNAL_BUNX_INSTALL"));
    env.map.remove(letters("BUN_INTERNAL_BUNX_HAS_COPY"));
    // npmrc < bunfig < CLI
    const old = ctx.install;
    ctx.install = null as Pinned<BunInstall> | null;
    const bunfigInstall = old !== null ? old : BunInstall.default();
    const npmrcLocal = pinned(GenericPath.resolve([topLevelDir, letters(".npmrc")]));
    const startDir = PathsFileSystem.instance().initialTopLevelDir();
    const bytess: Lasting<Bytes[]> = [npmrcLocal.asSlice()];
    const install = pinned(loadNpmrcFiles(bunfigInstall, env, startDir, new Pulled<Bytes>(bytess), NpmrcDiagnostics.Print));
    overlayBunfigInstall(install, bunfigInstall);
    if (ignoresScripts) install.ignoreScripts = true as boolean | null;
    ctx.install = install;
    const options = pinned(
      new Options(
        LogLevel.Default,
        cli.global,
        /* globalBinDir */ FD_INVALID,
        /* explicitGlobalDirectory */ NOTHING,
        /* binPath */ PACKAGE_MANAGER_OPTIONS___Z,
        /* didOverrideDefaultScope */ false,
        /* registryFromCommandLine */ false,
        Scope.default(),
        /* registries */ ZigHashMapHashMap.default2(OfIdentityContextU64),
        new Records<UrlAuth>(),
        /* cacheDirectory */ NOTHING,
        enableDefault(),
        doDefault(),
        /* positionals */ [],
        /* update */ DependencyGroup.default(),
        /* dryRun */ false,
        /* check_ */ false,
        /* linkWorkspacePackages */ true,
        /* remotePackageFeatures */ new Features(
          /* dependencies */ true,
          /* devDependencies */ false,
          /* isMain */ false,
          /* isWorkspace */ false,
          /* isFolder */ false,
          /* optionalDependencies */ true,
          /* peerDependencies */ true,
          /* trustedDependencies */ false,
          /* workspaces */ false,
          /* patchedDependencies */ false,
          /* checkForDuplicateDependencies */ false,
          /* uncheckedWorkspaceRanges */ false,
        ),
        /* localPackageFeatures */ new Features(
          /* dependencies */ true,
          /* devDependencies */ true,
          /* isMain */ false,
          /* isWorkspace */ false,
          /* isFolder */ false,
          /* optionalDependencies */ true,
          /* peerDependencies */ true,
          /* trustedDependencies */ false,
          /* workspaces */ true,
          /* patchedDependencies */ false,
          /* checkForDuplicateDependencies */ false,
          /* uncheckedWorkspaceRanges */ false,
        ),
        { kind: PatchFeaturesKind.Nothing },
        /* filterPatterns */ [],
        /* addCatalog */ null,
        /* packDestination */ NOTHING,
        /* packFilename */ NOTHING,
        /* packGzipLevel */ null,
        /* jsonOutput */ false,
        /* maxRetryCount */ 5,
        /* minSimultaneousRequests */ 4,
        /* maxConcurrentLifecycleScripts */ getThreadCount() * 2,
        PublishConfig.default(),
        /* ca */ [],
        /* caFileName */ NOTHING,
        /* saveTextLockfile */ null,
        /* lockfileOnly */ false,
        /* runtimeAutoInstall */ false,
        /* gitTagVersion */ true,
        /* allowSameVersion */ false,
        /* preid */ NOTHING,
        /* message */ null,
        /* force */ false,
        /* topOnly */ false,
        /* depth */ null,
        NodeLinker.Auto,
        /* publicHoistPattern */ null,
        /* hoistPattern */ null,
        /* hoist */ true,
        PackageManagerPackageManagerOptionsOfflineMode.Online,
        /* securityScanner */ null,
        /* minimumReleaseAgeMs */ null,
        /* minimumReleaseAgeExcludes */ null,
        /* cpu */ ARCHITECTURE_CURRENT,
        /* os */ OPERATING_SYSTEM_CURRENT,
        LIBC_CURRENT,
        /* configVersion */ null,
      ),
    );
    if (env.get(letters("BUN_INSTALL_VERBOSE")) !== null) setVerboseInstall(true);
    if (env.get(letters("BUN_FEATURE_FLAG_FORCE_WAITER_THREAD")) !== null) waiterThreadPosixSetShouldUseWaiterThread();
    if (BUN_FEATURE_FLAG_FORCE_WINDOWS_JUNCTIONS.get() ?? false) windowsSymlinkOptionsSetHasFailedToCreateSymlink(true);
    if (verboseInstall()) {
      printTo(Destination.Stderr, `Cache Dir: ${asUtf8(options.cacheDirectory)}\n`);
      flush();
    }
    // workspace_names.map.deinit()
    const managerPtr = allocatePackageManager(
      options,
      ctx.log,
      entriesOption,
      env,
      zStrToZbox(originalPackageJsonPath.asSlice()),
      rootPackageJsonPath2,
      workspacePackageJsonCache,
      workspaceNameHash,
      subcommand,
      rootPackageJsonNameAtTimeOfInit.value,
    );
    // So that uSockets timers / lifecycle subprocess waiters can find the mini event loop on tick.
    const manager = managerPtr!;
    // make sure folder packages can find the root package without creating a new one
    const normalized = pinned(GenericPath.join([rootPackageJsonPath2]).intoPortable());
    manager.folders.put(
      Key.new(Kind.Folder, normalized.asSlice()),
      new FolderResolverEntry(kept(normalized.asSlice()), { kind: FolderResolutionKind.PackageId, value: 0 }),
    );
    // `options.load` applies BUN_CONFIG_MAX_HTTP_REQUESTS on top of this default.
    const given = env.hasHttpProxy()
      ? DEFAULT_MAX_SIMULTANEOUS_REQUESTS_FOR_BUN_INSTALL_FOR_PROXIES
      : DEFAULT_MAX_SIMULTANEOUS_REQUESTS_FOR_BUN_INSTALL;
    MAX_SIMULTANEOUS_REQUESTS[0] = given;
    const result = manager.options.load(ctx.log!, env, cli, ctx.install, null, [null, null], subcommand);
    if (result instanceof ThrownInstallErrorError) return result;
    // `install.prefer = "offline"` in bunfig (also what `bun --prefer-offline` sets
    // for the runtime's auto-install) means prefer-offline for `bun install` too,
    // unless a flag already asked for more.
    if (
      manager.options.offline === PackageManagerPackageManagerOptionsOfflineMode.Online &&
      ctx.debug.offlineModeSetting === OfflineModeOfflineMode.Offline
    ) {
      manager.options.offline = PackageManagerPackageManagerOptionsOfflineMode.PreferOffline;
      // the manifest cache is the data source in this mode (see Options::load)
      manager.options.enable = manager.options.enable | ENABLE_MANIFEST_CACHE;
    }
    const networkConcurrency = cli.networkConcurrency;
    if (networkConcurrency !== null) {
      const given = Math.max(networkConcurrency, 1);
      MAX_SIMULTANEOUS_REQUESTS[0] = given;
    }
    const config = ctx.install;
    if (config !== null) {
      const p = config.publicHoistPattern;
      config.publicHoistPattern = null;
      if (p !== null) manager.options.publicHoistPattern = p as PnpmMatcher | null;
      const configP = config.hoistPattern;
      config.hoistPattern = null;
      if (configP !== null) manager.options.hoistPattern = configP as PnpmMatcher | null;
    }
    const absCaFileName = zBoxFromBytes(manager.options.caFileName);
    // The path is still relative if joining it to its directory did not fit in a path buffer.
    if (!zBoxIsEmpty(absCaFileName) && !isAbsolute(zBoxAsBytes(absCaFileName))) {
      errGeneric("could not find the CA file '{s}'", [asUtf8(zBoxAsBytes(absCaFileName))]);
      bunCoreGlobalCrash();
    }
    let bytess2: Lasting<Bytes[]>;
    if (manager.options.ca.length === 0) {
      bytess2 = [];
    } else {
      const ca = manager.options.ca;
      makeOnce(CA, 0, () => {
        return mappedList<Bytes, Bytes>(ca, item => newSensitiveCString(item));
      });
      bytess2 = CA[0]!.all();
    }
    // `InitOpts.abs_ca_file_name: &'static ZStr` — process-lifetime config
    // string. Park it in
    // `holder::ABS_CA_FILE_NAME: OnceLock<ZBox>` per PORTING.md §Forbidden
    // (never `Box.leak` to mint `&'static`). If it is already set
    // (hot-reload re-entry), the existing CA path stays.
    let absCaFileNameStatic: Bytes;
    if (zBoxIsEmpty(absCaFileName)) {
      absCaFileNameStatic = ZSTR_EMPTY;
    } else {
      makeOnce(ABS_CA_FILE_NAME, 0, () => absCaFileName);
      catchUp();
      absCaFileNameStatic = zBoxAsZstr(ABS_CA_FILE_NAME[0]!);
    }
    httpHttpThreadInit(new InitOpts(bytess2, absCaFileNameStatic, httpThreadOnInitError));
    let timestampForManifestCacheControl: u32;
    // env-var bytes are not guaranteed UTF-8; parse on bytes directly
    // @truncate
    timestampForManifestCacheControl = int(wrapU64(maxI64(timestamp(), 0n)) & 0xffffffffn);
    manager.timestampForManifestCacheControl = timestampForManifestCacheControl;
    return [manager, originalCwdClone];
  } finally {
    if (x2Lives) {
      if (rootPackageJsonFile !== null) rootPackageJsonFile.drop();
    }
  }
}

const CONFIG_TAG: Tag = Tag.InstallCommand;

export function initWithRuntime(
  log: Log,
  bunInstall: Pinned<BunInstall> | null,
  cli: Pinned<CommandLineArguments>,
  env: Pinned<Loader>,
  importerDir: Bytes,
): PackageManager | null | ThrownInstallErrorError {
  // NB: not `runOnce!` — the body is fallible (reading the root
  // directory hits ENOENT/EACCES at runtime when the cwd was deleted or is
  // unreadable), and the failure must be sticky: `holder::RAW_PTR` stays
  // null on failure, so later callers have to see the error instead of a
  // null singleton.
  makeOnce(ONCE, 0, () => {
    const result = initWithRuntimeOnce(log, bunInstall, cli, env, importerDir);
    if (result instanceof ThrownInstallErrorError) {
      const err = result.error;
      takeLock();
      INIT_ERROR.value = err;
    }
    return true;
  });
  catchUp();
  takeLock();
  const code = INIT_ERROR.value;
  if (code === null) return packageManagerRealGet();
  return new ThrownInstallErrorError(code);
}

const ONCE: Lasting<(true | null)[]> = only<true | null>(null);

const INIT_ERROR: Gc<Ref<InstallErrorError | null>> = new Ref<InstallErrorError | null>(newMutex<InstallErrorError | null>(null));

function initWithRuntimeOnce(
  log: Log,
  bunInstall: Pinned<BunInstall> | null,
  cli: Pinned<CommandLineArguments>,
  env: Pinned<Loader>,
  importerDir: Bytes,
): true | ThrownInstallErrorError {
  if (env.get(letters("BUN_INSTALL_VERBOSE")) !== null) setVerboseInstall(true);
  // Read the root directory BEFORE allocating the singleton. This is
  // user-reachable failure (the cwd may have been deleted out from under the
  // process, or be unreadable: ENOENT/EACCES/ENOTDIR), and bailing out here
  // leaves `holder::RAW_PTR` null rather than pointing at an uninitialized
  // manager. Returns the resolver's BSSMap-owned `*EntriesOption` slot.
  const topLevelDir = ResolverFileSystem.get().topLevelDir();
  let rootDir: Pinned<DirEntry>;
  try {
    let entriesOption: EntriesOption;
    try {
      entriesOption = ResolverFileSystem.instance().readDirectory(topLevelDir, 0, true);
    } catch (e) {
      if (!(e instanceof ThrownResolverErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromResolverErrorError(e.error));
    }
    rootDir = entriesOptionTryEntries(entriesOption);
  } catch (e) {
    if (!(e instanceof ThrownResolverErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromResolverErrorError(e.error));
  }
  // A file inside `node_modules` belongs to the project that installed the package.
  const separator = indexOf(importerDir, NODE_MODULES_NEEDLE);
  const importerDir2 = separator !== null ? cut(importerDir, 0, separator + 1) : importerDir;
  const importerDir3 = withoutTrailingSep(importerDir2);
  const workspacePackageJsonCache = pinned(WorkspacePackageJSONCache.default());
  let unreadable: Bytes | null = null;
  const ref = new Ref<Bytes | null>(unreadable);
  const project = findProject(importerDir3, workspacePackageJsonCache, ref);
  unreadable = ref.value;
  // The project's bunfig.toml, .npmrc and lockfile say where packages come from. Files above the
  // project are not read.
  const bytes = project !== null ? project : [importerDir3, importerDir3];
  const projectDir = bytes[0];
  const aboveImporter = bytes[1];
  // A bunfig.toml or .npmrc in a folder between the importer and the project is read too, and
  // overrides the ones above it.
  const iterator: Pinned<Successors<Bytes>> = new Successors<Bytes>(importerDir3, given => {
    const above = directoryAbove(given);
    return above !== null && !isSame(given, aboveImporter) ? above : null;
  });
  const settingsDirs = pinned(new Vec<Bytes>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) settingsDirs.push(next);
  if (!isSame(projectDir, aboveImporter)) settingsDirs.push(projectDir);
  reversePart(settingsDirs.room, 0, settingsDirs.length);
  // `bunInstall` was loaded from the directory the process started in. `top_level_dir` is not
  // used for that, because `process.chdir()` changes it.
  const startDir = PathsFileSystem.instance().initialTopLevelDir();
  // A folder nearer to the importing file overrides the ones above it, as for .npmrc. So the
  // folders below the start directory are kept apart: they override `bunInstall`. If the start
  // directory is not one of the project's folders, all of them do.
  const rootBunfig: Gc<Ref<Pinned<BunInstall> | null>> = new Ref<Pinned<BunInstall> | null>(null);
  const nearerBunfig: Gc<Ref<Pinned<BunInstall> | null>> = new Ref<Pinned<BunInstall> | null>(null);
  let merged = settingsDirs.all().some(x => {
    const rest = bunPathsStripPrefix(x, startDir);
    return rest !== null && isText(rest, "");
  })
    ? rootBunfig
    : nearerBunfig;
  for (const dir of settingsDirs.all()) {
    const rest = bunPathsStripPrefix(dir, startDir);
    if (rest !== null && isText(rest, "")) {
      merged = nearerBunfig;
      continue;
    }
    const nearer = caught(() => loadInstallSection(dir), ThrownBoxU8s);
    if (!(nearer instanceof ThrownBoxU8s) && nearer !== null) {
      const above = merged.value;
      if (above !== null) overlayBunfigInstall(above, nearer);
      else merged.value = nearer;
    } else if (!(!(nearer instanceof ThrownBoxU8s) && nearer === null)) {
      if (!(nearer instanceof ThrownBoxU8s)) unreachable();
      const path = nearer.error;
      unreadable = path;
    }
  }
  // This also finds a scanner in a folder between the two. `bun install` wouldn't read that file,
  // but when in doubt, the scanner counts.
  const hasScanner = caught(() => hasSecurityScanner(startDir, projectDir), ThrownBoxU8s);
  // A scanner only sees what `bun install` is about to install, so auto-install is refused.
  const bunInstalls: Lasting<(Pinned<BunInstall> | null)[]> = [bunInstall, rootBunfig.value, nearerBunfig.value];
  const found = bunInstalls.some(item => {
    if (item === null) return false;
    return item.securityScanner !== null;
  });
  let holds = found;
  if (!holds) {
    try {
      if (hasScanner instanceof ThrownBoxU8s) throw hasScanner;
      holds = hasScanner;
    } catch (e) {
      if (!(e instanceof ThrownBoxU8s)) throw e;
      const path = e.error;
      unreadable = path as Bytes | null;
      holds = false;
    }
  }
  if (holds) return new ThrownInstallErrorError(errorFromResolverErrorError({ kind: ResolverErrorErrorKind.SecurityScannerConfigured }));
  // The .npmrc in the start directory is read too, like the bunfig.toml there.
  const bytess: Lasting<Bytes[]> = [startDir];
  const settingsDirsBytess = settingsDirs.all();
  const npmrcs = pinned(new Vec<Pinned<GenericPath<Pinned<HeapBackend>>>>());
  for (const item of bytess) {
    if (
      !!settingsDirs.all().some(x => {
        const rest = bunPathsStripPrefix(x, startDir);
        return rest !== null && isText(rest, "");
      })
    ) {
      continue;
    }
    npmrcs.push(GenericPath.resolve([item, letters(".npmrc")]));
  }
  for (const item of settingsDirsBytess) npmrcs.push(GenericPath.resolve([item, letters(".npmrc")]));
  const noBunfig = BunInstall.default();
  const bunfig = bunInstall ?? noBunfig;
  const genericPaths = npmrcs.all();
  const npmrc = pinned(
    loadNpmrcFiles(
      bunfig,
      env,
      startDir,
      new Pulled<Bytes>(
        [],
        (function* (): Generator<Bytes> {
          for (const genericPath of genericPaths) yield genericPath.asSlice();
        })(),
      ),
      NpmrcDiagnostics.Discard,
    ),
  );
  // The file may say where packages come from or what checks them, so nothing is installed
  // without it.
  if (unreadable !== null) {
    log.addWarningFmt(null, LOC_EMPTY, `cannot read or parse "${asUtf8(unreadable)}"`);
    return new ThrownInstallErrorError(errorFromResolverErrorError({ kind: ResolverErrorErrorKind.UnreadableConfig }));
  }
  const options = pinned(
    new Options(
      LogLevel.Default,
      /* global */ false,
      /* globalBinDir */ FD_INVALID,
      /* explicitGlobalDirectory */ NOTHING,
      /* binPath */ PACKAGE_MANAGER_OPTIONS___Z,
      /* didOverrideDefaultScope */ false,
      /* registryFromCommandLine */ false,
      Scope.default(),
      /* registries */ ZigHashMapHashMap.default2(OfIdentityContextU64),
      new Records<UrlAuth>(),
      /* cacheDirectory */ NOTHING,
      enableDefault(),
      doDefault(),
      /* positionals */ [],
      /* update */ DependencyGroup.default(),
      /* dryRun */ false,
      /* check_ */ false,
      /* linkWorkspacePackages */ true,
      /* remotePackageFeatures */ new Features(
        /* dependencies */ true,
        /* devDependencies */ false,
        /* isMain */ false,
        /* isWorkspace */ false,
        /* isFolder */ false,
        /* optionalDependencies */ true,
        /* peerDependencies */ true,
        /* trustedDependencies */ false,
        /* workspaces */ false,
        /* patchedDependencies */ false,
        /* checkForDuplicateDependencies */ false,
        /* uncheckedWorkspaceRanges */ false,
      ),
      /* localPackageFeatures */ new Features(
        /* dependencies */ true,
        /* devDependencies */ true,
        /* isMain */ false,
        /* isWorkspace */ false,
        /* isFolder */ false,
        /* optionalDependencies */ true,
        /* peerDependencies */ true,
        /* trustedDependencies */ false,
        /* workspaces */ true,
        /* patchedDependencies */ false,
        /* checkForDuplicateDependencies */ false,
        /* uncheckedWorkspaceRanges */ false,
      ),
      { kind: PatchFeaturesKind.Nothing },
      /* filterPatterns */ [],
      /* addCatalog */ null,
      /* packDestination */ NOTHING,
      /* packFilename */ NOTHING,
      /* packGzipLevel */ null,
      /* jsonOutput */ false,
      /* maxRetryCount */ 5,
      /* minSimultaneousRequests */ 4,
      /* maxConcurrentLifecycleScripts */ getThreadCount() * 2,
      PublishConfig.default(),
      /* ca */ [],
      /* caFileName */ NOTHING,
      /* saveTextLockfile */ null,
      /* lockfileOnly */ false,
      /* runtimeAutoInstall */ true,
      /* gitTagVersion */ true,
      /* allowSameVersion */ false,
      /* preid */ NOTHING,
      /* message */ null,
      /* force */ false,
      /* topOnly */ false,
      /* depth */ null,
      NodeLinker.Auto,
      /* publicHoistPattern */ null,
      /* hoistPattern */ null,
      /* hoist */ true,
      PackageManagerPackageManagerOptionsOfflineMode.Online,
      /* securityScanner */ null,
      /* minimumReleaseAgeMs */ null,
      /* minimumReleaseAgeExcludes */ null,
      /* cpu */ ARCHITECTURE_CURRENT,
      /* os */ OPERATING_SYSTEM_CURRENT,
      LIBC_CURRENT,
      /* configVersion */ null,
    ),
  );
  const self = pinned(packageJsonIn(ResolverFileSystem.get().topLevelDir()));
  const managerPtr = allocatePackageManager(
    options,
    log,
    rootDir,
    env,
    zStrToZbox(self.asSlice()),
    ZSTR_EMPTY,
    workspacePackageJsonCache,
    null,
    Subcommand.Install,
    NOTHING,
  );
  const manager = managerPtr!;
  if (enableAnsiColorsStderr()) {
    manager.progress.become(Progress.default());
    manager.progress.supportsAnsiEscapeCodes = enableAnsiColorsStderr();
    manager.progress.start(NOTHING, 0);
  } else {
    manager.options.logLevel = LogLevel.DefaultNoProgress;
  }
  const result = manager.options.load(log, env, cli, bunInstall, npmrc, [rootBunfig.value, nearerBunfig.value], Subcommand.Install);
  if (result instanceof ThrownInstallErrorError) return result;
  // When using "bun install", we check for updates with a 300 second cache.
  // When using bun, we only do staleness checks once per day
  manager.timestampForManifestCacheControl = Math.max(int(wrapU64(maxI64(timestamp(), 0n)) & 0xffffffffn) - S_PER_DAY, 0);
  // Gate the disk load on the cached dir listing so the runtime auto-install
  // path doesn't open()/read() a lockfile that isn't there.
  // `loadFromDir` fills the lockfile in place, so `Ok` keeps the loaded
  // value as-is.
  // `Lockfile::load_from_dir(manager, …)` is a
  // self-aliasing receiver+argument pair Rust forbids. Split-borrow by
  // temporarily moving the boxed lockfile out so the `&mut PackageManager`
  // passed in does not alias the `&mut Lockfile` receiver.
  initEmpty(manager.lockfile);
  let entriesOption: EntriesOption | ThrownResolverErrorError;
  try {
    entriesOption = ResolverFileSystem.instance().readDirectory(projectDir, 0, false);
  } catch (e) {
    if (!(e instanceof ThrownResolverErrorError)) throw e;
    entriesOption = e;
  }
  if (!(entriesOption instanceof ThrownResolverErrorError) && entriesOption.kind === EntriesOptionKind.Entries) {
    const entries = entriesOption.value;
    // `.data` probes must hold `entriesMutex`.
    const entriesLock = ResolverFileSystem.get().fs.entriesMutex.lockGuard();
    let holds: boolean;
    try {
      holds = entries.hasComptimeQuery(letters("bun.lock")) || entries.hasComptimeQuery(letters("bun.lockb"));
    } finally {
      mutexGuardDrop(entriesLock);
    }
    if (holds) {
      const dir = caught(() => Dir.open(projectDir), ThrownSysErrorError);
      if (!(dir instanceof ThrownSysErrorError)) {
        try {
          const lockfile = manager.lockfile;
          manager.lockfile = Lockfile.default();
          if (lockfile.loadFromDir(dir.fd, projectDir, manager, log, false).kind !== LoadResultKind.Ok) initEmpty(lockfile);
          manager.lockfile = lockfile;
          // Workspace paths are relative to `rootDir`. A lockfile records them relative to its own
          // directory, and `parseWithJson` makes them relative to the working directory.
          if (manager.lockfile.packages.len > 0) {
            manager.rootDir = entries;
            // Auto-install ignores an override that points away from the registry, so it also drops
            // what such an override resolved to in the lockfile.
            const lockfile = manager.lockfile;
            const resolvedAs = multiArrayListItemsResolution(lockfile.packages);
            const dependencys = lockfile.buffers.dependencies.all();
            const all = lockfile.buffers.resolutions.all();
            const count = Math.min(dependencys.length, all.length);
            for (let i = 0; i < count; i++) {
              const row = dependencys[i];
              const tag = row.version.tag();
              if (tag === DependencyVersionTag.Npm || tag === DependencyVersionTag.DistTag) {
                const at = all[i];
                const holds =
                  at < resolvedAs.length &&
                  holdsFor(resolvedAs[at], it => !(it.tag === TAG_Npm || it.tag === TAG_Workspace || it.tag === TAG_Root));
                if (holds) all[i] = INVALID_PACKAGE_ID;
              }
            }
            return true;
          }
        } finally {
          dir.drop();
        }
      }
    }
  }
  if (project !== null && !(parseRuntimeRoot(manager, log, project[0]) instanceof ThrownInstallErrorError)) return true;
  initEmpty(manager.lockfile);
  pinned(
    manager.lockfile.appendPackage(
      new Package<u64>(
        /* name */ [0n],
        /* nameHash */ 0n,
        ResolutionType.init({ kind: TaggedValueKind.Root }),
        /* dependencies */ ExternalSlice.default2(),
        /* resolutions */ ExternalSlice.default2(),
        Meta.init(),
        Bin.default(),
        PackageScriptsScripts.default(),
      ),
    ),
  );
  return true;
}

/**
 * Without a lockfile, auto-install reads the project's package.json the way `bun install` does,
 * for its overrides, catalogs and workspaces. Each dependency is only resolved when it is
 * imported.
 */
function parseRuntimeRoot(manager: PackageManager, log: Log, rootDir: Bytes): true | ThrownInstallErrorError {
  const path = pinned(packageJsonIn(rootDir));
  // The messages in this log point into `source`.
  const parseLog = Log.init();
  // Cloned because the `workspaces` walk below may grow the cache holding this entry.
  const entry = getResultUnwrap(manager.workspacePackageJsonCache.getWithPath(parseLog, path.asSlice(), GetJSONOptions.default()));
  if (entry instanceof ThrownInstallErrorError) return entry;
  const source = pinned(entry.source.clone());
  const json = entry.root;
  const root = pinned(Package.default());
  const lockfile = manager.lockfile;
  manager.lockfile = Lockfile.default();
  const withJson = root.parseWithJson(
    lockfile,
    manager,
    parseLog,
    source,
    json,
    new UnitAsResolverContext(true),
    new Features(
      /* dependencies */ true,
      /* devDependencies */ true,
      /* isMain */ true,
      /* isWorkspace */ false,
      /* isFolder */ false,
      /* optionalDependencies */ true,
      /* peerDependencies */ true,
      /* trustedDependencies */ false,
      /* workspaces */ true,
      /* patchedDependencies */ false,
      /* checkForDuplicateDependencies */ false,
      /* uncheckedWorkspaceRanges */ false,
    ),
  );
  let e: ThrownInstallErrorError;
  let result: true | ThrownInstallErrorError;
  if (withJson instanceof ThrownInstallErrorError) {
    e = withJson;
    result = e;
  } else {
    pinned(lockfile.appendPackage(root));
    result = true;
  }
  manager.lockfile = lockfile;
  if (parseLog.errors > 0) appendTo(parseLog, log);
  if (result instanceof ThrownInstallErrorError) return result;
  return true;
}

class ThrownFdAndBoxU8s {
  constructor(readonly error: [i32, Bytes]) {}
}
