"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripPrefix } from "../../rust/buf.ts";
import { type Bytes, bytesNear, bytesOf, cut, isSame, isText, kept, startsWithText } from "../../rust/bytes.ts";
import { Ref, caught, failureOf, holdsFor, isSomeAnd, orNull, orderOf, unreachable } from "../../rust/core.ts";
import { displayed, formatted, orderOfOptions } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { ThrownUsize, anyFrom, positionFrom } from "../../rust/lists.ts";
import { Records } from "../../rust/records.ts";
import { Vec, filled, pinned, roomy, searchBy, sortPart, vecOf } from "../../rust/vec.ts";
import { bitOf, ch, letters, subarray, u64 } from "dough";
import { ThrownRuntimeErrorError } from "../ahead.ts";
import { Log, Source } from "../ast/index.ts";
import { type FormatUTF8, PathFormatOptions, PathSep, escapeControlCharsFmt_BStr, fmtPath } from "../bun-core/fmt.ts";
import { handleOom, handleOom2, startTime } from "../bun-core/global.ts";
import {
  Destination,
  enableColorFor,
  err as outputErr,
  errGeneric,
  errSys,
  printStartEndStdout,
  printTintedTo,
  printTo,
} from "../bun-core/output.ts";
import {
  containsChar,
  immutableConcat,
  immutableLastIndexOfChar,
  indexOfAny,
  indexOfCharUsize,
  splitOnceChar,
} from "../bun-core/string/immutable.ts";
import { type Fd, FileKind, argv, argvIntoIter, kindFromMode, zBoxAsZstr, zBoxFromBytes } from "../bun-core/util.ts";
import { DynamicBitSet } from "../collections/bit-set.ts";
import { sortVecUnstableBy } from "../collections/index-sort.ts";
import { OF_TEXT_TABLE } from "../common/tables.ts";
import { ownEql2, ownHash3 } from "../common/traits.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import { NodeLinker } from "../install-types/node-linker.ts";
import { Features, behaviorIsBundled, behaviorIsPeer, behaviorIsPlaced } from "../install-types/resolver-hooks.ts";
import { LinkOrder, Linker, linkFreeBins } from "./bin.ts";
import { isLinkPath } from "./dependency.ts";
import { ThrownInstallErrorError, errorErrNameName, errorName, installErrorErrorFromAllocError } from "./error.ts";
import { bundlesDependencies } from "./git-runner.ts";
import { invalid_package_id } from "./index.ts";
import { buildWholeStore } from "./isolated-install.ts";
import { Installer } from "./isolated-install/installer.ts";
import {
  type Store,
  fmtStoreKey,
  fmtStorePath,
  multiArrayListEntryColumnsItemsDependencies,
  multiArrayListItemsHoisted,
  multiArrayListItemsNestedFolder,
  multiArrayListItemsNodeId,
  multiArrayListItemsPkgId,
  newIdFrom,
  newIdGet,
} from "./isolated-install/store.ts";
import { LinkedMembers, LoadResultKind, Lockfile, loadResultNodeLinker, printLogErrors } from "./lockfile.ts";
import {
  DiffSummary,
  Package,
  UnitAsResolverContext,
  diffGenerate,
  multiArrayListItemsDependencies,
  multiArrayListItemsName,
  multiArrayListItemsNameHash,
  multiArrayListItemsResolution,
} from "./lockfile/package.ts";
import { Linked, Options, packages, packagesFrom } from "./lockfile/reachable.ts";
import {
  BuilderMethod,
  INVALID_ID,
  Layout as LockfileTreeLayout,
  ROOT_DEP_ID,
  type Tree,
  TreeIteratorNodeModules,
  folderKeys,
  isFilteredDependencyOrWorkspace,
  placeKey,
} from "./lockfile/tree.ts";
import { dropStagingLock } from "./members.ts";
import { MOVED_ASIDE_PREFIX, STAGING_PATH_PREFIX, StagingLock } from "./package-install.ts";
import { Subcommand, type WorkspaceFilter, crash, loadLockfileFromCwd, logMut } from "./package-manager.ts";
import {
  ThrownDirectoryError,
  cachedGithubFolderName,
  cachedNpmPackageFolderName,
  tryGetCacheDirectory,
  tryGlobalLinkDir,
} from "./package-manager/package-manager-directories.ts";
import { ENABLE_FROZEN_LOCKFILE, LogLevel } from "./package-manager/package-manager-options.ts";
import { ThrownFolderLookupError, isolatedStoreFolders, packageForFolder } from "./package-manager/patch-package.ts";
import type { PackageManager } from "./package-manager/process-dependency-list.ts";
import { GetJSONOptions, getResultUnwrap } from "./package-manager/workspace-package-jsoncache.ts";
import { RootSelection, selectLockfileWorkspaces, unmatchedMessage, warnUnmatched } from "./package-manager/workspace-selection.ts";
import { ThrownSubtreeError } from "./records.ts";
import {
  TAG_Folder,
  TAG_Git,
  TAG_Github,
  TAG_LocalTarball,
  TAG_Npm,
  TAG_RemoteTarball,
  TAG_Root,
  TAG_Symlink,
  TAG_Workspace,
  type Tag,
} from "./resolution.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { exit } from "../model/core.ts";
import { flush } from "../model/core/output.ts";
import { nanoTimestamp } from "../model/core/util/time.ts";
import type { Stat } from "../model/libc/unix/linux-like/linux.ts";
import { parse } from "../model/parsers/json.ts";
import { waitGroupWait } from "../model/threading/wait-group.ts";
import { go } from "../model/threading/work-pool.ts";
import { ThrownParsersErrorError } from "../parsers/error.ts";
import { PackageJSONVersionChecker } from "../parsers/json.ts";
import { ancestors, basename, bunPathsComponents, bunPathsStripPrefix, dirname, withoutTrailingSep } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import { pathBufferPoolGet } from "../paths/path-buffer-pool.ts";
import type { Blocked } from "../runtime/cli/pm-trusted-command.ts";
import { builderStringHash, stringSlice } from "../semver/index.ts";
import { Dir, rmdirat } from "../sys/dir.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { File } from "../sys/file.ts";
import {
  type IteratorResult,
  NOFOLLOW,
  O_CLOEXEC,
  RDONLY,
  directoryExistsAt,
  fstatat,
  iterateDir,
  lstat,
  lstatat,
  lstatat_Dir,
  readlink,
  readlinkat,
  unlinkat,
  unlinkat_Dir,
} from "../sys/index.ts";

const STORE_DIR: Bytes = bytesOf("node_modules/.bun");

const ROOT_DIR: Bytes = bytesOf("node_modules");

const enum Layout {
  Hoisted,
  Isolated,
}

const enum FolderKindTag {
  NodeModules,
  Scope,
  Store,
}
type FolderKind =
  | { readonly kind: FolderKindTag.NodeModules }
  | { readonly kind: FolderKindTag.Scope; readonly parent: usize }
  | { readonly kind: FolderKindTag.Store };

class Folder implements Value {
  constructor(
    readonly path: Bytes,
    readonly kind: FolderKind,
    readonly dir: Pinned<Dir> | null,
    readonly direct: Pinned<Vec<Bytes>> | null,
    readonly touched: boolean,
  ) {}

  withDirect(value: Pinned<Vec<Bytes>> | null): Folder {
    "use inline";
    return new Folder(this.path, this.kind, this.dir, /* direct */ value, this.touched);
  }

  withTouched(value: boolean): Folder {
    "use inline";
    return new Folder(this.path, this.kind, this.dir, this.direct, /* touched */ value);
  }

  withDir(value: Pinned<Dir> | null): Folder {
    "use inline";
    return new Folder(this.path, this.kind, /* dir */ value, this.direct, this.touched);
  }

  dropSelf(): void {
    const dir = this.dir;
    if (dir !== null) dir.drop();
  }
}

class Entry implements Value {
  constructor(
    readonly dir: Pinned<Dir>,
    readonly alias: Bytes,
    readonly name: Bytes,
    readonly kind: FileKind,
  ) {}
}

class Removal implements Value {
  constructor(
    readonly folder: usize,
    readonly name: Bytes,
    readonly kind: FileKind,
    readonly alias: Bytes,
    readonly version: Bytes | null,
  ) {}

  withVersion(value: Bytes | null): Removal {
    "use inline";
    return new Removal(this.folder, this.name, this.kind, this.alias, /* version */ value);
  }
}

class Plan implements Value {
  constructor(
    readonly folders: Inline<Pinned<Vec<Folder>>>,
    readonly removals: Inline<Pinned<Vec<Removal>>>,
    public checked: usize,
    /**
     * True if no install is running, so any `StagingPath` or `OldModules` folder was left behind
     * by an install that was killed.
     */
    readonly leftovers: boolean,
    /**
     * The folders that `openWorkspaceFolder` refused to open. If there are any, the plan isn't
     * executed.
     */
    readonly linkedFolders: Inline<Pinned<Vec<Bytes>>>,
    /**
     * bun.lock used to place a package in one of `linkedFolders` and no longer does, so a stale
     * copy may still be there.
     */
    public leftLinkedFolder: boolean,
    /** The store that an isolated install with this run's options would create. */
    public store: Store | null,
  ) {}

  dropSelf(this: Pinned<Plan>): void {
    for (const folder of this.folders.all()) folder.dropSelf();
  }

  static default(): Plan {
    "use inline";
    return new Plan(
      new Vec<Folder>(),
      /* removals */ new Vec<Removal>(),
      /* checked */ 0,
      /* leftovers */ false,
      /* linkedFolders */ new Vec<Bytes>(),
      /* leftLinkedFolder */ false,
      /* store */ null,
    );
  }

  sortedLinkedFolders(this: Pinned<Plan>): Lasting<Bytes[]> {
    "use inline";
    sortNames(this.linkedFolders);
    this.linkedFolders.dedup((x, y) => isSame(x, y));
    return this.linkedFolders.all();
  }

  pushFolder(this: Pinned<Plan>, path: Bytes, kind: FolderKind): usize {
    this.folders.push(new Folder(kept(path), kind, /* dir */ null, /* direct */ null, /* touched */ false));
    return this.folders.length - 1;
  }

  remove(this: Pinned<Plan>, folder: usize, name: Bytes, kind: FileKind): void {
    const kind2 = this.folders.room[folder].kind;
    let alias: Bytes;
    let version: Bytes | null;
    switch (kind2.kind) {
      case FolderKindTag.NodeModules:
        alias = kept(name);
        version = null;
        break;
      case FolderKindTag.Scope:
        alias = joinAlias(this.scopeName(folder, kind2.parent), name);
        version = null;
        break;
      case FolderKindTag.Store: {
        const parts = splitStoreKey(name);
        alias = parts[0];
        version = parts[1];
        break;
      }
    }
    this.removals.push(new Removal(folder, kept(name), kind, alias, version));
    this.folders.room[folder] = this.folders.room[folder].withTouched(true);
    const kind3 = this.folders.room[folder].kind;
    if (kind3.kind === FolderKindTag.Scope) {
      const parent = kind3.parent;
      this.folders.room[parent] = this.folders.room[parent].withTouched(true);
    }
  }

  scopeName(this: Pinned<Plan>, scope: usize, parent: usize): Bytes {
    "use inline";
    return cut(this.folders.room[scope].path, this.folders.room[parent].path.length + 1);
  }

  path(this: Pinned<Plan>, removal: Removal): Bytes {
    "use inline";
    return join(this.folders.room[removal.folder].path, removal.name);
  }

  location(this: Pinned<Plan>, removal: Removal): Bytes {
    const folder = this.folders.room[removal.folder];
    const kind = folder.kind;
    let path: Bytes;
    switch (kind.kind) {
      case FolderKindTag.NodeModules:
        path = folder.path;
        break;
      case FolderKindTag.Scope: {
        const parent = kind.parent;
        path = this.folders.room[parent].path;
        break;
      }
      case FolderKindTag.Store:
        return OF_TEXT_TABLE;
    }
    if (isSame(path, ROOT_DIR)) return OF_TEXT_TABLE;
    return path;
  }

  resolveVersions(this: Pinned<Plan>): void {
    const end = this.removals.length;
    for (let i = 0; i < end; i++) {
      if (this.removals.room[i].version !== null) continue;
      const removal = this.removals.room[i];
      let result: Pinned<Dir> | ThrownSysErrorError;
      try {
        result = this.dir(removal.folder).openAt(removal.name);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
      if (!!(result instanceof ThrownSysErrorError)) continue;
      using package_ = result;
      const packageJson = installedPackageJson(package_);
      if (packageJson !== null && packageJson[1] !== null) {
        const version = packageJson[1];
        this.removals.room[i] = this.removals.room[i].withVersion(version.bytes());
      }
    }
  }

  sortRows(this: Pinned<Plan>): void {
    const removals = pinned(this.removals.taken());
    sortVecUnstableBy(
      removals,
      (a, b) =>
        orderOfBytes(a.alias, b.alias) ||
        orderOfBytes(this.location(a), this.location(b)) ||
        orderOfOptions(a.version, b.version, (x, y) => orderOfBytes(x, y)),
    );
    this.removals.become(removals);
  }

  printRow(this: Pinned<Plan>, removal: Removal): void {
    const p = removal.alias;
    printTintedTo(Destination.Stdout, c => `${c.r}${c.red}-${c.r} ${formatted(f => escapeControlCharsFmt_BStr(p, f))}`);
    const version = removal.version;
    if (version !== null) {
      const p02 = version;
      printTintedTo(Destination.Stdout, c => `${c.d}@${formatted(f => escapeControlCharsFmt_BStr(p02, f))}${c.r}`);
    }
    const location = this.location(removal);
    if (location.length !== 0) {
      const p02 = location;
      printTintedTo(Destination.Stdout, c => ` ${c.d}(${formatted(f => escapeControlCharsFmt_BStr(p02, f))})${c.r}`);
    }
    printTo(Destination.Stdout, "\n");
  }

  retain(this: Pinned<Plan>, folder: usize, dir: Pinned<Dir>): void {
    "use inline";
    let dirLives = true;
    try {
      if (this.folders.room[folder].touched) {
        dirLives = false;
        this.folders.room[folder] = this.folders.room[folder].withDir(dir);
        return;
      }
      return;
    } finally {
      if (dirLives) dir.drop();
    }
  }

  dir(this: Pinned<Plan>, folder: usize): Pinned<Dir> {
    return this.folders.room[folder].dir!;
  }
}

/**
 * Formats `path` for a message. On Windows a path can mix separators, because bun.lock stores a
 * workspace's path with `/` and `join` adds the platform's separator.
 */
function nativePath(path: Bytes): FormatUTF8 {
  return fmtPath(path, new PathFormatOptions(PathSep.Auto, false));
}

/** `@scope/name` keeps its `/`, as in the paths of the lockfile's trees, which these are compared with. */
function join(dir: Bytes, name: Bytes): Bytes {
  const path = pinned(GenericPath.fromU8(dir));
  path.pushTrailingSepHeapBackend();
  path.extendFromSlice(name);
  return kept(path.asSlice());
}

function joinAlias(scope: Bytes, name: Bytes): Bytes {
  return immutableConcat([scope, letters("/"), name]);
}

function splitStoreKey(key: Bytes): [Bytes, Bytes | null] {
  const index = indexOfCharUsize(cut(key, Math.min(key.length, 1)), ch("@"));
  if (index === null) return [kept(key), null];
  const at = index + 1;
  const name = cut(key, 0, at);
  const version = cut(key, at + 1);
  const plus = indexOfCharUsize(name, ch("+"));
  const alias = plus !== null && name.length > 0 && name[0] === ch("@") ? joinAlias(cut(name, 0, plus), cut(name, plus + 1)) : kept(name);
  return [alias, kept(version)];
}

export function sortNames(names: Pinned<Vec<Bytes>>): void {
  sortVecUnstableBy(names, (a, b) => orderOfBytes(a, b));
}

function contains(sorted: Lasting<Bytes[]>, name: Bytes): boolean {
  "use inline";
  return !(searchBy(sorted, bytes => orderOfBytes(bytes, name)) instanceof ThrownUsize);
}

function plural(n: usize): string {
  "use inline";
  if (n === 1) return "";
  return "s";
}

function printElapsed(): void {
  printStartEndStdout(startTime(), nanoTimestamp());
  printTo(Destination.Stdout, "\n");
  flush();
}

export function prune(manager: PackageManager, originalCwd: Bytes): true | ThrownInstallErrorError {
  const quiet = manager.options.logLevel === LogLevel.Silent;
  const dryRun = manager.options.dryRun;
  const load = loadLockfileFromCwd(manager, false);
  let linker: NodeLinker;
  switch (load.kind) {
    case LoadResultKind.Ok:
      linker = loadResultNodeLinker(load, manager.lockfile, manager.options.nodeLinker);
      break;
    case LoadResultKind.NotFound:
      if (!quiet) {
        errGeneric("missing lockfile, nothing to prune");
        printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} run 'bun install' first\n`);
      }
      exit(1);
    case LoadResultKind.Err: {
      const cause = load.value;
      if (!quiet) {
        errGeneric("failed to load lockfile: {s}", [errorName(cause.value)]);
        printLogErrors(logMut(manager));
      }
      exit(1);
    }
  }
  manager.options.enable = manager.options.enable | ENABLE_FROZEN_LOCKFILE;
  const result = exitUnlessLockfileMatchesPackageJson(manager, "prune");
  if (result instanceof ThrownInstallErrorError) return result;
  manager.summary.become(result);
  const nodeModules = caught(() => Dir.open(ROOT_DIR), ThrownSysErrorError);
  if (nodeModules instanceof ThrownSysErrorError) {
    if (nodeModules instanceof ThrownSysErrorError) {
      const err = nodeModules.error;
      if (err.getErrno() === SystemErrno.ENOENT) {
        if (!quiet) {
          flush();
          printTintedTo(Destination.Stdout, c => `${c.r}${c.green}Done${c.r}! No node_modules folder ${c.d}(nothing to prune)${c.r} `);
          printElapsed();
        }
        return true;
      }
    }
    if (!(nodeModules instanceof ThrownSysErrorError)) unreachable();
    const err = nodeModules.error;
    if (!quiet) errSys(err, "failed to open node_modules");
    exit(1);
  }
  let nodeModulesLives = true;
  try {
    const configured = linker === NodeLinker.Isolated ? Layout.Isolated : Layout.Hoisted;
    const layout = detectLayout(manager, nodeModules, configured);
    nodeModulesLives = false;
    nodeModules.drop();
    const workspaceNames = pinned(collectWorkspaceNames(manager));
    const selection = selectImporters(manager, originalCwd);
    const stagingLock = StagingLock.acquire();
    try {
      const plan = pinned(
        new Plan(
          new Vec<Folder>(),
          /* removals */ new Vec<Removal>(),
          /* checked */ 0,
          /* leftovers */ !stagingLock.isBusy,
          /* linkedFolders */ new Vec<Bytes>(),
          /* leftLinkedFolder */ false,
          /* store */ null,
        ),
      );
      try {
        // The root `node_modules` is checked even if `--filter` excludes the root package, because the
        // store is inside it.
        const gone = openWorkspaceFolder(ROOT_DIR, plan.linkedFolders);
        if (gone !== null) gone.drop();
        if (layout === Layout.Hoisted) planHoisted(manager, workspaceNames.all(), selection, plan);
        else planIsolated(manager, workspaceNames.all(), selection, plan);
        if (plan.linkedFolders.length !== 0) {
          if (!quiet) {
            for (const folder of plan.sortedLinkedFolders()) {
              errGeneric("cannot prune symlink {}", [formatted(f => nativePath(folder).fmt2(f))]);
            }
            printTintedTo(
              Destination.Stderr,
              c => `${c.blue}note${c.r}${c.d}:${c.r} to prune this project, remove the link and run 'bun install'\n`,
            );
          }
          exit(1);
        }
        flush();
        const n = plan.removals.length;
        const checked = plan.checked;
        if (n === 0) {
          if (!quiet) {
            const all = plan.folders.all();
            let count = 0;
            for (const item of all) {
              const kind = item.kind;
              if (!(kind.kind === FolderKindTag.NodeModules || kind.kind === FolderKindTag.Store)) continue;
              count++;
            }
            const p = plural(checked);
            const p2 = plural(count);
            if (enableColorFor(Destination.Stdout)) {
              printTo(
                Destination.Stdout,
                `\u001b[0m\u001b[32mDone\u001b[0m! Checked \u001b[32m${checked} installed package${p}\u001b[0m across ${count} folder${p2} \u001b[2m(nothing to prune)\u001b[0m `,
              );
            } else {
              printTo(Destination.Stdout, `Done! Checked ${checked} installed package${p} across ${count} folder${p2} (nothing to prune) `);
            }
            printElapsed();
          }
          return true;
        }
        if (!quiet) {
          plan.resolveVersions();
          plan.sortRows();
        }
        if (dryRun) {
          if (!quiet) {
            for (const removal of plan.removals.all()) plan.printRow(removal);
            const p = plural(n);
            const p2 = plural(checked);
            printTintedTo(
              Destination.Stdout,
              c => `${c.r}${c.b}${n}${c.r} package${p} can be removed ${c.d}(checked ${checked} installed package${p2})${c.r} `,
            );
            printElapsed();
            printApplyHint();
          }
          exit(bitOf(manager.options.check_));
        }
        const failed = execute(plan, quiet);
        const lostBins = pinned(housekeeping(plan, layout, manager));
        handOverNames(plan, lostBins.all(), layout, manager);
        if (!quiet) {
          flush();
          const removed = n - failed;
          const p = plural(removed);
          printTintedTo(Destination.Stdout, c => `${c.r}${c.b}${removed}${c.r} package${p} removed`);
          if (failed > 0) {
            printTintedTo(Destination.Stdout, c => `, ${c.red}${failed} failed${c.r}`);
          }
          const p12 = plural(checked);
          printTintedTo(Destination.Stdout, c => ` ${c.d}(checked ${checked} installed package${p12})${c.r} `);
          printElapsed();
        }
        if (failed > 0) exit(1);
        return true;
      } finally {
        plan.dropSelf();
      }
    } finally {
      dropStagingLock(stagingLock);
    }
  } finally {
    if (nodeModulesLives) nodeModules.drop();
  }
  unreachable();
}

function storeHasEntries(): boolean {
  const result = caught(() => Dir.open(STORE_DIR), ThrownSysErrorError);
  if (!!(result instanceof ThrownSysErrorError)) return false;
  using store = result;
  return readEntries(store)
    .all()
    .some(([name]) => {
      return splitStoreKey(name)[1] !== null;
    });
  unreachable();
}

function extracted(tag: Tag): boolean {
  "use inline";
  if (tag === TAG_Npm || tag === TAG_LocalTarball || tag === TAG_RemoteTarball || tag === TAG_Git || tag === TAG_Github) return true;
  return false;
}

/** Which linkers the entries of the importer folders (root and workspace `node_modules`) come from. */
class LayoutEvidence implements Value {
  constructor(
    /** Sorted dependency names that resolve to an extracted package. */
    readonly extractedAliases: Inline<Pinned<Vec<Bytes>>>,
    public hoisted: boolean,
    public isolated: boolean,
  ) {}

  static init(lockfile: Lockfile): LayoutEvidence {
    const buf = lockfile.buffers.stringBytes.bytes();
    const deps = lockfile.buffers.dependencies.all();
    const resolutions = lockfile.buffers.resolutions.all();
    const pkgRes = multiArrayListItemsResolution(lockfile.packages);
    const count = Math.min(deps.length, resolutions.length);
    const extractedAliases = pinned(new Vec<Bytes>());
    for (let i = 0; i < count; i++) {
      const dep = deps[i];
      const pkgId = resolutions[i];
      if (!(pkgId < pkgRes.length && extracted(pkgRes[pkgId].tag))) continue;
      extractedAliases.push(stringSlice(dep.name, buf));
    }
    sortVecUnstableBy(extractedAliases, (a, b) => orderOfBytes(a, b));
    extractedAliases.dedup((x, y) => isSame(x, y));
    return new LayoutEvidence(extractedAliases.moved(), false, false);
  }

  mixed(this: Pinned<LayoutEvidence>): boolean {
    return this.hoisted && this.isolated;
  }

  scan(this: Pinned<LayoutEvidence>, dir: Pinned<Dir>): void {
    const alias = pinned(new Buf());
    const all = readEntries(dir).all();
    for (const [name, kind] of all) {
      if (this.mixed()) return;
      if (name.length > 0 && name[0] === ch("@") && kind === FileKind.Directory) {
        const result = caught(() => dir.openAt(name), ThrownSysErrorError);
        if (!!(result instanceof ThrownSysErrorError)) continue;
        using scopeDir = result;
        const entries = readEntries(scopeDir).all();
        for (const [inner, innerKind] of entries) {
          alias.length = 0;
          alias.add(name);
          alias.push(ch("/"));
          alias.add(inner);
          this.vote(scopeDir, alias.bytes(), inner, innerKind);
        }
        continue;
      }
      this.vote(dir, name, name, kind);
    }
  }

  vote(this: Pinned<LayoutEvidence>, dir: Pinned<Dir>, alias: Bytes, name: Bytes, kind: FileKind): void {
    if (kind === FileKind.Directory && !(searchBy(this.extractedAliases.all(), x => orderOfBytes(x, alias)) instanceof ThrownUsize)) {
      this.hoisted = true;
      return;
    }
    if (kind === FileKind.SymLink && storeLinkTarget(dir, name) !== null && !isDangling(dir, name)) this.isolated = true;
  }
}

/** `configured` only decides when the folders hold both layouts. */
function detectLayout(manager: PackageManager, nodeModules: Pinned<Dir>, configured: Layout): Layout {
  const lockfile = manager.lockfile;
  const evidence = pinned(LayoutEvidence.init(lockfile));
  evidence.scan(nodeModules);
  const end = lockfile.packages.len;
  for (let pkgId = 0; pkgId < end; pkgId++) {
    if (evidence.mixed()) break;
    if (isPrunedWorkspace(manager, pkgId)) continue;
    const folder = workspaceNodeModules(lockfile, pkgId >>> 0);
    if (folder === null) continue;
    const dir = openWorkspaceFolder(folder, pinned(new Vec<Bytes>()));
    if (dir !== null) {
      using dir2: Pinned<Dir> = dir;
      evidence.scan(dir);
    }
  }
  if (evidence.isolated && !evidence.hoisted) return Layout.Isolated;
  if (!evidence.isolated && evidence.hoisted) return Layout.Hoisted;
  if (evidence.isolated && evidence.hoisted) return configured;
  if (!evidence.isolated && !evidence.hoisted && storeHasEntries()) return Layout.Isolated;
  return Layout.Hoisted;
}

function printApplyHint(): void {
  printTintedTo(Destination.Stdout, c => `  ${c.cyan}bun prune`);
  const iterator = argvIntoIter(argv());
  let count = 0;
  let skips = true;
  for (let arg = iterator.next(); arg !== null; arg = iterator.next()) {
    if (skips && !isText(arg, "prune")) continue;
    skips = false;
    if (!(count++ >= 1)) continue;
    if (startsWithText(arg, "--dry-run") || startsWithText(arg, "--check")) continue;
    printTo(Destination.Stdout, ` ${asUtf8(arg)}`);
  }
  printTintedTo(Destination.Stdout, c => `${c.r}\n`);
  flush();
}

function isPrunedWorkspace(manager: PackageManager, pkgId: usize): boolean {
  const pruned = manager.summary.prunedWorkspaces;
  // A registry package can share the name of a pruned workspace.
  if (!(pruned.length !== 0 && multiArrayListItemsResolution(manager.lockfile.packages)[pkgId].tag === TAG_Workspace)) return false;
  const x = multiArrayListItemsNameHash(manager.lockfile.packages)[pkgId];
  return pruned.all().includes(x);
}

function collectWorkspaceNames(manager: PackageManager): Vec<Bytes> {
  const lockfile = manager.lockfile;
  const buf = lockfile.buffers.stringBytes.bytes();
  const names = multiArrayListItemsName(lockfile.packages);
  const pkgRes = multiArrayListItemsResolution(lockfile.packages);
  const out = pinned(new Vec<Bytes>());
  for (let pkgId = 0; pkgId < pkgRes.length; pkgId++) {
    const res = pkgRes[pkgId];
    if (!(res.tag === TAG_Workspace && !isPrunedWorkspace(manager, pkgId))) continue;
    out.push(kept(stringSlice(names[pkgId], buf)));
  }
  sortNames(out);
  out.dedup((x, y) => isSame(x, y));
  return out.moved();
}

export function exitUnlessLockfileMatchesPackageJson(
  manager: PackageManager,
  nothingTo: string,
): Pinned<DiffSummary> | ThrownInstallErrorError {
  const root = manager.lockfile.rootPackage();
  if (root === null) return DiffSummary.default();
  const quiet = manager.options.logLevel === LogLevel.Silent;
  const log = logMut(manager);
  const path = manager.rootPackageJsonPath;
  const entry = getResultUnwrap(manager.workspacePackageJsonCache.getWithPath(log, path, GetJSONOptions.default()));
  if (entry instanceof ThrownInstallErrorError) {
    const err = entry.error;
    if (!quiet) {
      printLogErrors(log);
      outputErr(errorErrNameName(err), "failed to read {s}", [asUtf8(path)]);
    }
    exit(1);
  }
  const source = entry.source.clone();
  const json = entry.root;
  const toLockfile = Lockfile.default();
  const toRoot = pinned(Package.default());
  const pm: PackageManager | null = manager;
  const parsed: true | ThrownInstallErrorError = toRoot.parseWithJson(
    toLockfile,
    pm,
    log,
    source,
    json,
    new UnitAsResolverContext(true),
    Features.main(),
  );
  let summary: Pinned<DiffSummary> | ThrownInstallErrorError;
  if (!(parsed instanceof ThrownInstallErrorError)) {
    const mapping = pinned(vecOf(filled<u32>(toRoot.dependencies.len, invalid_package_id)));
    const fromLockfile: Lockfile | null = pm.lockfile;
    summary = diffGenerate(pm, log, fromLockfile, toLockfile, root, toRoot, false, mapping.all());
  } else {
    const err = parsed.error;
    summary = new ThrownInstallErrorError(err);
  }
  if (summary instanceof ThrownInstallErrorError) {
    const err = summary.error;
    if (!quiet) printLogErrors(log);
    return new ThrownInstallErrorError(err);
  }
  // The lockfile does not store the set. Take it from the manifests, as an install does.
  manager.lockfile.selfContainedWorkspaces.clearRetainingCapacity();
  for (const key of toLockfile.selfContainedWorkspaces.getKeys()) {
    manager.lockfile.selfContainedWorkspaces.putTrue(key, true, ownHash3, ownEql2);
  }
  const old = pinned(toLockfile.linkedMembers.moved());
  toLockfile.linkedMembers.become(LinkedMembers.default());
  manager.lockfile.linkedMembers.become(old);
  if (summary.changesDependencies()) {
    if (!quiet) {
      errGeneric("bun.lock does not match package.json, nothing to {s}", [nothingTo]);
      printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} run 'bun install' first\n`);
    }
    exit(1);
  }
  return summary;
}

class Selection implements Value {
  constructor(
    readonly selected: Pinned<DynamicBitSet>,
    readonly protectedAliases: Pinned<Vec<Bytes>>,
  ) {}
}

function selectImporters(manager: PackageManager, originalCwd: Bytes): Selection | null {
  if (manager.options.filterPatterns.length === 0) return null;
  const lockfile = manager.lockfile;
  const patterns = manager.options.filterPatterns;
  const quiet = manager.options.logLevel === LogLevel.Silent;
  const workspaces = selectLockfileWorkspaces(lockfile, patterns, originalCwd, RootSelection.Implicit);
  if (workspaces.ids.length === 0) {
    if (!quiet) errGeneric("{}", [asUtf8(unmatchedMessage(patterns).bytes())]);
    exit(1);
  }
  if (!quiet) warnUnmatched(patterns, workspaces.unmatchedPatterns.all());
  const ids = workspaces.ids;
  const buf = lockfile.buffers.stringBytes.bytes();
  const deps = lockfile.buffers.dependencies.all();
  const resolutions = lockfile.buffers.resolutions.all();
  const pkgRes = multiArrayListItemsResolution(lockfile.packages);
  const depSlices = multiArrayListItemsDependencies(lockfile.packages);
  const selected = handleOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(pkgRes.length));
  for (const id of ids.all()) if (id < pkgRes.length) selected.set(id);
  const visited = handleOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(pkgRes.length));
  const protectedAliases = pinned(new Vec<Bytes>());
  const worklist = pinned(new Vec<u32>());
  const end = pkgRes.length;
  for (let importer = 0; importer < end; importer++) {
    const holds = selected.isSet(importer) || holdsFor(pkgRes[importer].tag, tag => !(tag === TAG_Root || tag === TAG_Workspace));
    if (holds || isPrunedWorkspace(manager, importer)) continue;
    visited.set(importer);
    worklist.push(importer);
    while (worklist.length > 0) {
      const pkgId = worklist.pop();
      const slice = depSlices[pkgId];
      const from = slice.off;
      const end = slice.end();
      for (let depId = from; depId < end; depId++) {
        const target = resolutions[depId];
        const valid = target !== invalid_package_id && target < pkgRes.length;
        if (valid) {
          const tag = pkgRes[target].tag;
          if ((tag === TAG_Root || tag === TAG_Workspace) && isPrunedWorkspace(manager, target)) continue;
        }
        protectedAliases.push(kept(stringSlice(deps[depId].name, buf)));
        if (!valid) continue;
        if (visited.isSet(target)) continue;
        visited.set(target);
        const tag = pkgRes[target].tag;
        if (!(tag === TAG_Root || tag === TAG_Workspace)) worklist.push(target);
      }
    }
  }
  sortNames(protectedAliases);
  protectedAliases.dedup((x, y) => isSame(x, y));
  return new Selection(selected, protectedAliases);
}

function installFeatures(manager: PackageManager): [Features, Features] {
  return [manager.options.localPackageFeatures, manager.options.remotePackageFeatures];
}

/** Every dependency type an install can lay out, whatever `--production` / `--omit` say for this run. */
function fullInstallFeatures(given: [Features, Features]): [Features, Features] {
  const local: Gc<Ref<Features>> = new Ref<Features>(given[0]);
  const remote: Gc<Ref<Features>> = new Ref<Features>(given[1]);
  local.value = local.value.withDevDependencies(true);
  const all: Lasting<Gc<Ref<Features>>[]> = [local, remote];
  for (let i = 0; i < all.length; i++) {
    const features = all[i];
    features.value = features.value.withOptionalDependencies(true);
    features.value = features.value.withPeerDependencies(true);
  }
  return [local.value, remote.value];
}

function withInstallFeatures(manager: PackageManager, given: [Features, Features], f: (a: PackageManager) => Store): Store {
  const [local, remote] = given;
  const saved = installFeatures(manager);
  manager.options.localPackageFeatures = local;
  manager.options.remotePackageFeatures = remote;
  const result = f(manager);
  const [lhs, savedLhs] = saved;
  manager.options.localPackageFeatures = lhs;
  manager.options.remotePackageFeatures = savedLhs;
  return result;
}

/**
 * The tree the lockfile saves (`Lockfile.resolve`), held while `manager.lockfile` carries the install tree.
 * Hoisting can change what a peer resolves to, so what the dependencies resolve to is held too.
 */
class SavedTree implements Value {
  constructor(
    readonly trees: Pinned<Records<Tree>>,
    readonly hoistedDependencies: Pinned<Vec<u32>>,
    readonly resolutions: Pinned<Vec<u32>>,
  ) {}
}

/**
 * Replaces the tree in `manager.lockfile` with the one that an install of every workspace uses
 * (see `Lockfile.filter`), and returns the old tree. `allRows` also keeps what this run skips.
 */
function hoistInstallTree(manager: PackageManager, allRows: boolean): SavedTree {
  return hoistTree(manager, allRows, true, [], LockfileTreeLayout.Locked);
}

function hoistTree(
  manager: PackageManager,
  allRows: boolean,
  installRootDependencies: boolean,
  workspaceFilters: Lasting<WorkspaceFilter[]>,
  layout: LockfileTreeLayout,
): SavedTree {
  const saved = new SavedTree(
    pinned(manager.lockfile.buffers.trees.taken()),
    pinned(manager.lockfile.buffers.hoistedDependencies.taken()),
    manager.lockfile.buffers.resolutions.clone(),
  );
  const pm: PackageManager | null = manager;
  const lf: Lockfile | null = pm.lockfile;
  const log = pm.log;
  const options: PackageManager | null = !allRows ? pm : null;
  const result = caught(
    () => lf.hoist(log!, options, installRootDependencies, workspaceFilters, null, layout, BuilderMethod.Filter),
    ThrownSubtreeError,
  );
  if (!(result instanceof ThrownSubtreeError)) return saved;
  restoreTree(manager.lockfile, saved);
  throw new ThrownSubtreeError(true);
}

function restoreTree(lockfile: Lockfile, saved: SavedTree): void {
  "use inline";
  lockfile.buffers.trees.become(saved.trees);
  lockfile.buffers.hoistedDependencies.become(saved.hoistedDependencies);
  lockfile.buffers.resolutions.become(saved.resolutions);
}

/**
 * Runs `f` while `manager.lockfile` holds the install tree with every row (see
 * `hoistInstallTree`), then puts the saved tree back.
 */
export function withInstallTree(
  manager: PackageManager,
  f: (a: PackageManager) => void,
): true | ThrownRuntimeErrorError | ThrownInstallErrorError {
  let saved: SavedTree;
  try {
    saved = hoistInstallTree(manager, true);
  } catch (e) {
    if (!(e instanceof ThrownSubtreeError)) throw e;
    return new ThrownInstallErrorError(installErrorErrorFromAllocError());
  }
  const result = failureOf(() => f(manager), ThrownRuntimeErrorError);
  restoreTree(manager.lockfile, saved);
  return result;
}

/**
 * Runs `f` while `manager.lockfile` holds the install tree with every row (see
 * `hoistInstallTree`), then puts the saved tree back.
 */
export function withInstallTree_ResultVecBlockedRuntimeErrorErrorFn(
  manager: PackageManager,
  f: (a: PackageManager) => Pinned<Vec<Pinned<Blocked>>>,
): Pinned<Vec<Pinned<Blocked>>> | ThrownRuntimeErrorError | ThrownInstallErrorError {
  let saved: SavedTree;
  try {
    saved = hoistInstallTree(manager, true);
  } catch (e) {
    if (!(e instanceof ThrownSubtreeError)) throw e;
    return new ThrownInstallErrorError(installErrorErrorFromAllocError());
  }
  const result = caught(() => f(manager), ThrownRuntimeErrorError);
  restoreTree(manager.lockfile, saved);
  return result;
}

/** Sorted. Only what this install places: the lockfile also has the dependency types it skips. */
export function topLevelNames(manager: PackageManager): Pinned<Vec<Bytes>> | null {
  const saved: SavedTree | null = orNull(() => hoistInstallTree(manager, false), ThrownSubtreeError);
  if (saved === null) return null;
  const buffers = manager.lockfile.buffers;
  const deps = buffers.dependencies.all();
  const buf = buffers.stringBytes.bytes();
  const all: Lasting<Pinned<Tree>[]> = buffers.trees.length > 0 ? [buffers.trees.room[0]] : [];
  const names = pinned(new Vec<Bytes>());
  for (const part of all) {
    for (const hoistedDependency of part.dependencies.get<u32>(buffers.hoistedDependencies.all())) {
      names.push(kept(stringSlice(deps[hoistedDependency].name, buf)));
    }
  }
  sortNames(names);
  restoreTree(manager.lockfile, saved);
  return names;
}

class TreeFolder implements Value {
  constructor(
    readonly path: [u32, u32],
    readonly expected: [u32, u32],
  ) {}
}

class HoistedTree implements Value {
  constructor(
    readonly lockfile: Lockfile,
    readonly trees: Lasting<Tree[]>,
    readonly folders: Inline<Pinned<Vec<TreeFolder>>>,
    readonly paths: Inline<Pinned<Buf>>,
    readonly expected: Inline<Pinned<Vec<[Bytes, u32]>>>,
    readonly quiet: boolean,
    public keptMismatched: boolean,
    readonly checked: Inline<Pinned<DynamicBitSet>>,
    readonly matched: Inline<Pinned<DynamicBitSet>>,
    readonly missing: Inline<Pinned<DynamicBitSet>>,
  ) {}

  /** With `quiet`, `removable` prints no warning when it keeps an entry. */
  static init(lockfile: Lockfile, quiet: boolean): HoistedTree {
    const trees = lockfile.buffers.trees.all();
    const deps = lockfile.buffers.dependencies.all();
    const resolutions = lockfile.buffers.resolutions.all();
    const buf = lockfile.buffers.stringBytes.bytes();
    const folders = pinned(roomy<TreeFolder>(trees.length));
    const treeFolder = (): TreeFolder => new TreeFolder([0, 0], [0, 0]);
    folders.resizeWith(trees.length, treeFolder);
    const paths = pinned(new Buf());
    const expected = pinned(roomy<[Bytes, u32]>(lockfile.buffers.hoistedDependencies.length));
    const scratch = pinned(new Vec<[Bytes, u32]>());
    const it = pinned(TreeIteratorNodeModules.init(lockfile));
    for (let folder = it.next(null); folder !== null; folder = it.next(null)) {
      const pathStart = paths.length;
      paths.add(folder.relativePath);
      scratch.length = 0;
      for (const dependency of folder.dependencies) scratch.push([stringSlice(deps[dependency].name, buf), resolutions[dependency]]);
      sortVecUnstableBy(scratch, (a, b) => {
        const x = a[1];
        const x2 = b[1];
        return orderOfBytes(a[0], b[0]) || orderOf(x, x2);
      });
      const start = expected.length;
      for (const item of scratch.all()) {
        if (expected.length === start || !isSame(expected.room[expected.length - 1][0], item[0])) expected.push(item);
      }
      folders.room[folder.treeId] = new TreeFolder([pathStart >>> 0, paths.length >>> 0], [start, expected.length]);
    }
    const checked = handleOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(expected.length));
    const matched = handleOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(expected.length));
    const missing = handleOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(expected.length));
    return new HoistedTree(
      lockfile,
      trees,
      folders.moved(),
      paths.moved(),
      expected.moved(),
      quiet,
      /* keptMismatched */ false,
      checked.moved(),
      matched.moved(),
      missing.moved(),
    );
  }

  path(this: Pinned<HoistedTree>, treeId: usize): Bytes {
    "use inline";
    const range = this.folders.room[treeId].path;
    return cut(this.paths.room, range[0], range[1]);
  }

  withExpected(this: Pinned<HoistedTree>, treeId: usize): Lasting<[Bytes, u32][]> {
    "use inline";
    const range = this.folders.room[treeId].expected;
    return subarray(this.expected.room, range[0], range[1]);
  }

  expectedIn(this: Pinned<HoistedTree>, treeId: u32, alias: Bytes): usize | null {
    if (treeId >= this.folders.length) return null;
    const range = this.folders.room[treeId].expected;
    const expected = subarray(this.expected.room, range[0], range[1]);
    const result = searchBy(expected, ([name]) => {
      return orderOfBytes(name, alias);
    });
    return !(result instanceof ThrownUsize) ? range[0] + result : null;
  }

  expectedFrom(this: Pinned<HoistedTree>, from: u32, alias: Bytes): [u32, usize] | null {
    "use inline";
    let id: u32 = from;
    while (id < this.trees.length) {
      const idx = this.expectedIn(id, alias);
      if (idx !== null) return [id, idx];
      id = this.trees[id].parent;
    }
    return null;
  }

  removable(this: Pinned<HoistedTree>, from: u32, alias: Bytes, entryFolder: Bytes): boolean {
    const expectedFrom = this.expectedFrom(from, alias);
    if (expectedFrom === null) return true;
    const [id, idx] = expectedFrom;
    const [alias2, pkgId] = this.expected.room[idx];
    const installed = this.verifiedInstalled(id, idx, alias2, pkgId);
    if (installed === Installed.Matches) return true;
    this.keptMismatched = true;
    if (!this.quiet) {
      const why = (installed as Installed) === Installed.Missing ? "is missing" : "is not the version bun.lock expects";
      const p = join(this.path(id), alias2);
      const p2 = join(entryFolder, alias2);
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.yellow}warn${c.r}${c.d}:${c.r} ${formatted(f => escapeControlCharsFmt_BStr(p, f))} ${why}; keeping ${formatted(f => escapeControlCharsFmt_BStr(p2, f))}\n`,
      );
      flush();
    }
    return false;
  }

  collapsedIntoAncestor(this: Pinned<HoistedTree>, from: u32, alias: Bytes): boolean {
    const expectedFrom = this.expectedFrom(from, alias);
    if (expectedFrom === null) return false;
    const idx = expectedFrom[1];
    const [alias2, pkgId] = this.expected.room[idx];
    return this.verifiedInstalled(expectedFrom[0], idx, alias2, pkgId) === Installed.Matches;
  }

  isInstalled(this: Pinned<HoistedTree>, treeId: u32, alias: Bytes): boolean {
    const idx = this.expectedIn(treeId, alias);
    if (idx === null) return false;
    const pkgId = this.expected.room[idx][1];
    return this.verifiedInstalled(treeId, idx, alias, pkgId) === Installed.Matches;
  }

  /**
   * Returns false if one of the packages that contain `treeId`'s folder isn't the version the
   * tree expects there. Its contents were then installed for a different version.
   */
  ownersInstalled(this: Pinned<HoistedTree>, treeId: u32): boolean {
    const lockfile = this.lockfile;
    const deps = lockfile.buffers.dependencies.all();
    const buf = lockfile.buffers.stringBytes.bytes();
    while (treeId !== 0 && workspaceNodeModules(lockfile, treeOwner(lockfile, treeId)) === null) {
      const tree = this.trees[treeId];
      if (!this.isInstalled(tree.parent, tree.folderName(deps, buf))) return false;
      treeId = tree.parent;
    }
    return true;
  }

  verifiedInstalled(this: Pinned<HoistedTree>, treeId: u32, idx: usize, alias: Bytes, pkgId: u32): Installed {
    if (this.checked.isSet(idx)) {
      if (this.matched.isSet(idx)) return Installed.Matches;
      if (this.missing.isSet(idx)) return Installed.Missing;
      return Installed.Mismatch;
    }
    const installed = this.installed(treeId, alias, pkgId);
    this.checked.set(idx);
    switch (installed) {
      case Installed.Matches:
        this.matched.set(idx);
        break;
      case Installed.Missing:
        this.missing.set(idx);
        break;
      default:
        break;
    }
    return installed;
  }

  installed(this: Pinned<HoistedTree>, treeId: u32, alias: Bytes, pkgId: u32): Installed {
    const buf = this.lockfile.buffers.stringBytes.bytes();
    const all = multiArrayListItemsResolution(this.lockfile.packages);
    if (pkgId >= all.length) return Installed.Mismatch;
    const res = all[pkgId];
    const room = pinned(new Vec<Bytes>());
    const folder = openTreeFolder(this.lockfile, treeId, room);
    if (folder === null) return Installed.Missing;
    using folder2: Pinned<Dir> = folder;
    const kind = entryKindOf(folder, alias);
    if (kind === FileKind.Unknown) return Installed.Missing;
    if (res.tag === TAG_Symlink || res.tag === TAG_Workspace) {
      if ((kind as FileKind) === FileKind.SymLink) return Installed.Matches;
      return Installed.Mismatch;
    }
    if (res.tag === TAG_Folder && (kind as FileKind) === FileKind.SymLink) return Installed.Matches;
    // A link counts as what it points at, as in `PackageInstall.verify`.
    const fileKind = kind as FileKind;
    if (fileKind === FileKind.SymLink && isDangling(folder, alias)) return Installed.Missing;
    const package_: Pinned<Dir> | null =
      fileKind === FileKind.SymLink ? orNull(() => folder.openAt(alias), ThrownSysErrorError) : descend(folder, alias);
    const package2 = package_;
    let packageLives = true;
    try {
      if (package_ === null) return Installed.Mismatch;
      packageLives = false;
      try {
        const expectedName = stringSlice(multiArrayListItemsName(this.lockfile.packages)[pkgId], buf);
        if (res.tag === TAG_Npm) {
          const packageJson = installedPackageJson(package_);
          if (!(packageJson !== null && packageJson[1] !== null)) return Installed.Mismatch;
          const name = packageJson[0];
          const version = packageJson[1];
          const expected = formatted(f => res.npm().version.fmt(buf).fmt(f));
          if (isSame(name.bytes(), expectedName) && isSame(withoutBuild(version.bytes()), withoutBuild(bytesNear(expected))))
            return Installed.Matches;
        } else if (res.tag === TAG_Git || res.tag === TAG_Github) {
          const result = caught((): Pinned<Buf> => File.readFromFd(package_.fd, letters(".bun-tag")), ThrownSysErrorError);
          if (!(result instanceof ThrownSysErrorError) && isSame(result.bytes(), stringSlice(res.repository().resolved, buf)))
            return Installed.Matches;
        } else if (res.tag === TAG_Folder || res.tag === TAG_LocalTarball || res.tag === TAG_RemoteTarball) {
          const packageJson = installedPackageJson(package_);
          if (packageJson !== null && isSame(packageJson[0].bytes(), expectedName)) return Installed.Matches;
        }
        return Installed.Mismatch;
      } finally {
        package_.drop();
      }
    } finally {
      if (packageLives) {
        if (package2 !== null) package2.drop();
      }
    }
    unreachable();
  }
}

const enum Installed {
  Matches,
  Missing,
  Mismatch,
}

function installedPackageJson(package_: Pinned<Dir>): [Pinned<Buf>, Pinned<Buf> | null] | null {
  const bytes: Pinned<Buf> | null = orNull(() => File.readFromFd(package_.fd, letters("package.json")), ThrownSysErrorError);
  if (bytes === null) return null;
  const source = pinned(Source.initPathStringOwned(letters("package.json"), bytes));
  const log = Log.init();
  const checker = PackageJSONVersionChecker.init(source, log);
  if (parse(checker) instanceof ThrownParsersErrorError || checker.hasErrors() || !checker.hasFoundName) return null;
  const version: Pinned<Buf> | null = checker.hasFoundVersion ? Buf.of(checker.foundVersion()) : null;
  return [Buf.of(checker.foundName()), version];
}

function withoutBuild(version: Bytes): Bytes {
  "use inline";
  return cut(version, 0, immutableLastIndexOfChar(version, ch("+")) ?? version.length);
}

function planHoisted(manager: PackageManager, workspaceNames: Lasting<Bytes[]>, selection: Selection | null, plan: Pinned<Plan>): void {
  const rootProtected: Lasting<Bytes[]> = selection !== null ? selection.protectedAliases.all() : [];
  const keepWorkspaces = (entry: Entry): boolean => contains(workspaceNames, entry.alias) || contains(rootProtected, entry.alias);
  if (manager.lockfile.packages.len === 0) {
    const dir = caught(() => Dir.open(letters("node_modules")), ThrownSysErrorError);
    if (!(dir instanceof ThrownSysErrorError)) scanFolder(dir, letters("node_modules"), false, keepWorkspaces, plan);
    return;
  }
  if (caught(() => hoistInstallTree(manager, false), ThrownSubtreeError) instanceof ThrownSubtreeError) crash(manager);
  const quiet = manager.options.logLevel === LogLevel.Silent;
  const lockfile = manager.lockfile;
  const hoisted = pinned(HoistedTree.init(lockfile, quiet));
  const buf = lockfile.buffers.stringBytes.bytes();
  const deps = lockfile.buffers.dependencies.all();
  const trees = lockfile.buffers.trees.all();
  const pkgRes = multiArrayListItemsResolution(lockfile.packages);
  // Skips trees with no rows left. Also skips the tree of an unlinked workspace, because its
  // folder is inside the workspace and not under `node_modules/<name>`.
  const rows = lockfile.buffers.hoistedDependencies.all();
  const nestedTrees = pinned(new Vec<[u32, Bytes]>());
  for (let i = 1; i < trees.length; i++) {
    const t = trees[i];
    if (!(t.dependencies.len > 0 && !t.isUnlinkedMember(trees, rows, deps))) continue;
    nestedTrees.push([t.parent, t.folderName(deps, buf)]);
  }
  sortVecUnstableBy(nestedTrees, (a, b) => {
    return orderOf(a[0], b[0]) || orderOfBytes(a[1], b[1]);
  });
  const treeImporter = selection !== null ? pinned(treeImporters(lockfile)) : pinned(new Vec<u32>());
  // bun.lock doesn't always mark bundled dependencies, so also check the installed package.json.
  // Packages that bundle dependencies and also have their own tree, as (parent tree, folder
  // name). Trees are ordered parent first.
  const bundlingPackages = pinned(new Vec<[u32, Bytes]>());
  // Those packages' trees, and every tree nested under them.
  const skippedTrees = pinned(new Vec<u32>());
  const visited = handleOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(pkgRes.length));
  const end = hoisted.folders.length;
  for (let treeIdx = 0; treeIdx < end; treeIdx++) {
    const folderPath = hoisted.path(treeIdx);
    if (folderPath.length === 0) continue;
    if (treeIdx !== 0) {
      const tree = trees[treeIdx];
      const parent = tree.parent;
      let includes = skippedTrees.all().includes(parent);
      if (!includes) {
        const parent = tree.parent;
        const folderName = tree.folderName(deps, buf);
        includes = bundlingPackages.all().some(other => other[0] === parent && isSame(other[1], folderName));
      }
      if (includes) {
        skippedTrees.push(treeIdx);
        continue;
      }
    }
    const importer = treeIdx < treeImporter.length ? treeImporter.room[treeIdx] : 0;
    if (selection !== null && importer !== 0 && !selection.selected.isSet(importer)) continue;
    const protected_: Lasting<Bytes[]> = importer === 0 ? rootProtected : [];
    const owner = treeOwner(lockfile, treeIdx);
    if (owner !== invalid_package_id && owner < pkgRes.length) {
      visited.set(owner);
      const tag = pkgRes[owner].tag;
      if (tag !== TAG_Root && tag !== TAG_Workspace && hasBundledDeps(lockfile, owner)) continue;
    }
    const expected = hoisted.withExpected(treeIdx);
    const dir = openTreeFolder(lockfile, treeIdx, plan.linkedFolders);
    if (dir === null) continue;
    let dirLives = true;
    try {
      for (const [alias, pkgId] of expected) {
        if (pkgId >= pkgRes.length || !extracted(pkgRes[pkgId].tag) || hasBundledDeps(lockfile, pkgId)) continue;
        const package_ = descend(dir, alias);
        if (package_ === null) continue;
        using package2: Pinned<Dir> = package_;
        if (
          !(
            searchBy(nestedTrees.all(), x => {
              return orderOf(x[0], treeIdx) || orderOfBytes(x[1], alias);
            }) instanceof ThrownUsize
          )
        ) {
          if (bundlesDependencies(package_)) bundlingPackages.push([treeIdx, alias]);
          continue;
        }
        const nested = openRealSubdir(package_, letters("node_modules"));
        if (nested === null) continue;
        let nestedLives = true;
        try {
          if (bundlesDependencies(package_)) continue;
          const nestedPath = join(join(folderPath, alias), letters("node_modules"));
          nestedLives = false;
          scanFolder(
            nested,
            nestedPath,
            false,
            entry =>
              contains(protected_, entry.alias) ||
              !hoisted.isInstalled(treeIdx, alias) ||
              !hoisted.ownersInstalled(treeIdx) ||
              !hoisted.removable(treeIdx, entry.alias, nestedPath),
            plan,
          );
        } finally {
          if (nestedLives) nested.drop();
        }
      }
      const parent = trees[treeIdx].parent;
      // A workspace's name is only kept in the root `node_modules`. In a nested one,
      // a package from the registry can have the same name.
      dirLives = false;
      scanFolder(
        dir,
        folderPath,
        false,
        entry =>
          !(
            searchBy(expected, ([name]) => {
              return orderOfBytes(name, entry.alias);
            }) instanceof ThrownUsize
          ) ||
          (treeIdx === 0 && contains(workspaceNames, entry.alias)) ||
          contains(protected_, entry.alias) ||
          !hoisted.ownersInstalled(treeIdx) ||
          !hoisted.removable(parent, entry.alias, folderPath),
        plan,
      );
    } finally {
      if (dirLives) dir.drop();
    }
  }
  if (!visited.isSet(0)) {
    const dir = caught(() => Dir.open(letters("node_modules")), ThrownSysErrorError);
    if (!(dir instanceof ThrownSysErrorError)) scanFolder(dir, letters("node_modules"), false, keepWorkspaces, plan);
  }
  const pkgResEnd = pkgRes.length;
  for (let pkgId = 0; pkgId < pkgResEnd; pkgId++) {
    const folderPath = workspaceNodeModules(lockfile, pkgId);
    if (folderPath === null) continue;
    if (visited.isSet(pkgId) || (selection !== null && !selection.selected.isSet(pkgId)) || isPrunedWorkspace(manager, pkgId)) continue;
    const dir = openWorkspaceFolder(folderPath, plan.linkedFolders);
    if (dir !== null) scanFolder(dir, folderPath, false, entry => !hoisted.removable(0, entry.alias, folderPath), plan);
  }
  if (hoisted.keptMismatched && !quiet) {
    printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} run 'bun install' first\n`);
  }
}

function treeOwner(lockfile: Lockfile, treeIdx: usize): u32 {
  "use inline";
  const depId = lockfile.buffers.trees.room[treeIdx].dependencyId;
  if (depId === ROOT_DEP_ID) return 0;
  return lockfile.buffers.resolutions.room[depId];
}

function isMemberTree(lockfile: Lockfile, treeIdx: usize): boolean {
  const all = multiArrayListItemsResolution(lockfile.packages);
  const at = treeOwner(lockfile, treeIdx);
  return at < all.length && all[at].tag === TAG_Workspace;
}

function treeImporters(lockfile: Lockfile): Vec<u32> {
  const trees = lockfile.buffers.trees.all();
  const pkgRes = multiArrayListItemsResolution(lockfile.packages);
  const importers = pinned(roomy<u32>(trees.length));
  const end = trees.length;
  for (let treeIdx = 0; treeIdx < end; treeIdx++) {
    const owner = treeOwner(lockfile, treeIdx);
    let importer: u32;
    if (treeIdx === 0) {
      importer = 0;
    } else if (owner < pkgRes.length && pkgRes[owner].tag === TAG_Workspace) {
      importer = owner;
    } else {
      const at = trees[treeIdx].parent;
      importer = at < importers.length ? importers.room[at] : 0;
    }
    importers.push(importer);
  }
  return importers.moved();
}

function hasBundledDeps(lockfile: Lockfile, pkgId: u32): boolean {
  if (pkgId >= lockfile.packages.len) return false;
  const deps = lockfile.buffers.dependencies.all();
  const slice = multiArrayListItemsDependencies(lockfile.packages)[pkgId];
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([slice.off, slice.end()]);
  const from = ref.value[0];
  const end = ref.value[1];
  return anyFrom(from, end, i => behaviorIsBundled(deps[i].behavior));
}

/**
 * Removes the packages that `before` placed and that aren't in the install tree for any dependency
 * type or platform.
 */
export function removeCollapsedCopies(manager: PackageManager, before: Lockfile): void {
  const saved = caught(() => hoistInstallTree(manager, true), ThrownSubtreeError);
  if (!!(saved instanceof ThrownSubtreeError)) return;
  planAndRemoveCollapsedCopies(manager, before);
  restoreTree(manager.lockfile, saved);
}

function planAndRemoveCollapsedCopies(manager: PackageManager, before: Lockfile): void {
  const after = manager.lockfile;
  const workspaceNames = pinned(collectWorkspaceNames(manager));
  if (before.buffers.trees.length === 0 && workspaceNames.length === 0) return;
  const quiet = manager.options.logLevel === LogLevel.Silent;
  const old = pinned(HoistedTree.init(before, true));
  const new_ = pinned(HoistedTree.init(after, quiet));
  const targets = manager.filteredLinkTargets;
  const selected: Pinned<Vec<u32>> | null = targets !== null ? targets.packageIds(before) : null;
  const importers: Pinned<Vec<u32>> | null = selected !== null ? treeImporters(before) : null;
  const oldPaths = pinned(treePaths(old));
  const newPaths = pinned(treePaths(new_));
  const oldDeps = before.buffers.dependencies.all();
  const oldBuf = before.buffers.stringBytes.bytes();
  // Match workspaces by folder, because a workspace can be renamed.
  const end = old.folders.length;
  const oldMemberFolders = pinned(new Vec<[Bytes, usize]>());
  for (let treeIdx = 0; treeIdx < end; treeIdx++) {
    if (!(old.trees[treeIdx].parent === 0 && isMemberTree(before, treeIdx))) continue;
    const f = (oldIdx: usize): [Bytes, usize] | null => {
      const folder = workspaceNodeModules(before, treeOwner(before, oldIdx));
      if (folder === null) return null;
      return [folder, oldIdx];
    };
    const treeIdxF = f(treeIdx);
    if (treeIdxF === null) continue;
    oldMemberFolders.push(treeIdxF);
  }
  const afterEnd = after.packages.len;
  const memberFolders = pinned(new Vec<Bytes>());
  for (let item = 0; item < afterEnd; item++) {
    const nodeModules = workspaceNodeModules(after, item >>> 0);
    if (nodeModules === null) continue;
    memberFolders.push(nodeModules);
  }
  const end2 = new_.folders.length;
  const newMemberFolders = pinned(new Vec<[Bytes, usize]>());
  for (let treeIdx = 0; treeIdx < end2; treeIdx++) {
    if (!(new_.trees[treeIdx].parent === 0 && isMemberTree(after, treeIdx))) continue;
    const f = (newIdx: usize): [Bytes, usize] | null => {
      const folder = workspaceNodeModules(after, treeOwner(after, newIdx));
      if (folder === null) return null;
      return [folder, newIdx];
    };
    const treeIdxF = f(treeIdx);
    if (treeIdxF === null) continue;
    newMemberFolders.push(treeIdxF);
  }
  const plan = pinned(Plan.default());
  let planLives = true;
  try {
    const end = old.folders.length;
    for (let oldIdx = 0; oldIdx < end; oldIdx++) {
      const oldPath = old.path(oldIdx);
      if (oldPath.length === 0) continue;
      const oldTree = old.trees[oldIdx];
      // The loop below handles each workspace's own `node_modules`.
      if (oldTree.parent === 0) {
        let holds = contains(workspaceNames.all(), oldTree.folderName(oldDeps, oldBuf));
        if (!holds) {
          holds = oldMemberFolders.all().some(([folder, tree]) => {
            return tree === oldIdx && memberFolders.all().some(other => isSame(other, folder));
          });
        }
        if (holds) continue;
      }
      // Skip the trees of a workspace that lost its link in the root `node_modules`. Their old
      // paths now belong to the package that took the workspace's name.
      let top: usize = oldIdx;
      while (top !== 0 && old.trees[top].parent !== 0) top = old.trees[top].parent;
      if (isMemberTree(before, top)) {
        const treeIdx = treeAt(newPaths.all(), old.path(top));
        if (treeIdx !== null && !isMemberTree(after, treeIdx)) continue;
      }
      if (selected !== null && importers !== null) {
        const key = importers.room[oldIdx];
        if (searchBy(selected.all(), x => orderOf(x, key)) instanceof ThrownUsize) continue;
      }
      const bytess = oldMemberFolders.all();
      let found: [Bytes, usize] | null = null;
      for (const item of bytess) {
        if (item[1] === top) {
          found = item;
          break;
        }
      }
      let renamedTop: Bytes | null = null;
      if (found !== null) {
        const folder = found[0];
        if (memberFolders.all().some(other => isSame(other, folder))) {
          const bytes = newMemberFolders.all().find(item => isSame(item[0], folder)) ?? null;
          if (bytes !== null) {
            const newTop = bytes[1];
            const path = new_.path(newTop);
            renamedTop = !isSame(path, old.path(top)) ? path : null;
          } else {
            // The workspace has no nested packages anymore. The loop below removes the
            // old ones.
            continue;
          }
        }
      }
      const oldExpected = old.withExpected(oldIdx);
      const cow: Cow<Bytes, Pinned<Buf>> = renamedTop !== null
        ? { kind: CowKind.Owned, value: pinned(concat(renamedTop, cut(old.path(oldIdx), old.path(top).length))) }
        : { kind: CowKind.Borrowed, value: old.path(oldIdx) };
      const surviving = treeAt(newPaths.all(), cowDeref_U8s(cow));
      // A workspace's name is only kept in the root `node_modules`. In a nested one, a package
      // from the registry can have the same name.
      if (
        oldExpected.every(([alias]) => {
          return (
            (surviving !== null && new_.expectedIn(surviving, alias) !== null) || (oldIdx === 0 && contains(workspaceNames.all(), alias))
          );
        })
      ) {
        continue;
      }
      let resolveFrom: u32;
      if (surviving !== null) {
        resolveFrom = new_.trees[surviving].parent;
      } else if (surviving === null && oldIdx === 0) {
        // The root has no dependencies left, so `new` has no tree for it.
        resolveFrom = INVALID_ID;
      } else {
        const oldIdx2 = old.trees[oldIdx].parent;
        const cow: Cow<Bytes, Pinned<Buf>> = renamedTop !== null
          ? { kind: CowKind.Owned, value: pinned(concat(renamedTop, cut(old.path(oldIdx2), old.path(top).length))) }
          : { kind: CowKind.Borrowed, value: old.path(oldIdx2) };
        const parentId = treeAt(newPaths.all(), cowDeref_U8s(cow));
        if (parentId !== null) resolveFrom = parentId;
        else continue;
      }
      let owner: u32 | null;
      if (surviving !== null) {
        owner = treeOwner(after, surviving);
      } else if (surviving === null && oldIdx === 0) {
        owner = 0;
      } else {
        // `new` leaves out bundled dependencies, so a folder with nothing else has no tree.
        const expectedIn = new_.expectedIn(resolveFrom, oldTree.folderName(oldDeps, oldBuf));
        owner = expectedIn !== null ? new_.expected.room[expectedIn][1] : null;
      }
      // If the owning package changed, the install replaced its folder, including what `before`
      // placed inside it. Whatever is in there now came with the new tarball.
      const oldOwner = treeOwner(before, oldIdx);
      let holds: boolean = oldIdx !== 0 && oldOwner < before.packages.len;
      if (holds) {
        if (owner !== null) {
          holds =
            multiArrayListItemsNameHash(before.packages)[oldOwner] !== multiArrayListItemsNameHash(after.packages)[owner] ||
            !multiArrayListItemsResolution(before.packages)[oldOwner].eql(
              multiArrayListItemsResolution(after.packages)[owner],
              oldBuf,
              after.buffers.stringBytes.bytes(),
            );
        } else {
          holds = false;
        }
      }
      if (holds) continue;
      // A tarball ships folders at any depth below the package that bundles.
      let ships: boolean = owner !== null && hasBundledDeps(after, owner);
      const chains: [[Lockfile, Lasting<Tree[]>, usize], [Lockfile, Lasting<Tree[]>, usize]] = [
        [after, new_.trees, resolveFrom],
        [before, old.trees, oldIdx],
      ];
      for (const item of [chains[0], chains[1]] as const) {
        const [lockfile, trees] = item;
        let ancestor: usize = item[2];
        while (!ships && ancestor !== 0 && ancestor < trees.length) {
          ships = hasBundledDeps(lockfile, treeOwner(lockfile, ancestor));
          ancestor = trees[ancestor].parent;
        }
      }
      if (ships) continue;
      const links = plan.linkedFolders.length;
      const dir = openTreeFolder(before, oldIdx, plan.linkedFolders);
      if (dir === null) {
        plan.leftLinkedFolder ||= plan.linkedFolders.length > links;
        continue;
      }
      let dirLives = true;
      try {
        const folderIdx = plan.pushFolder(oldPath, { kind: FolderKindTag.NodeModules });
        for (const [alias] of oldExpected) {
          if ((surviving !== null && new_.expectedIn(surviving, alias) !== null) || (oldIdx === 0 && contains(workspaceNames.all(), alias)))
            continue;
          const parts = splitOnceChar(alias, ch("/"));
          let scoped: [Pinned<Dir>, usize, Bytes] | null = null;
          if (parts !== null) {
            const [scope, name] = parts;
            if (alias.length > 0 && alias[0] === ch("@")) {
              const scopeDir = openRealSubdir(dir, scope);
              if (scopeDir === null) continue;
              let scopeDirLives = true;
              try {
                const scopePath = join(oldPath, scope);
                const scopeIdx = plan.pushFolder(scopePath, { kind: FolderKindTag.Scope, parent: folderIdx });
                scopeDirLives = false;
                scoped = [scopeDir, scopeIdx, name];
              } finally {
                if (scopeDirLives) scopeDir.drop();
              }
            }
          }
          let scopedLives = true;
          try {
            let parentDir: Pinned<Dir>;
            let targetIdx: usize;
            let name: Bytes;
            if (scoped !== null) {
              const [scopeDir, scopeIdx, scopedName] = scoped;
              parentDir = scopeDir;
              targetIdx = scopeIdx;
              name = scopedName;
            } else {
              parentDir = dir;
              targetIdx = folderIdx;
              name = alias;
            }
            const kind = lstatKind(parentDir, name);
            if (kind !== FileKind.Directory && (kind as FileKind) !== FileKind.SymLink) continue;
            plan.checked++;
            if (new_.removable(resolveFrom, alias, oldPath)) plan.remove(targetIdx, name, kind);
            if (scoped !== null) {
              const [scopeDir, scopeIdx] = scoped;
              scopedLives = false;
              plan.retain(scopeIdx, scopeDir);
            }
          } finally {
            if (scopedLives) {
              if (scoped !== null) scoped[0].drop();
            }
          }
        }
        dirLives = false;
        plan.retain(folderIdx, dir);
      } finally {
        if (dirLives) dir.drop();
      }
    }
    const subcommand = manager.subcommand;
    const removesOtherEntries = subcommand === Subcommand.Dedupe || subcommand === Subcommand.Audit || subcommand === Subcommand.Update;
    // No bun.lock records whether Bun installed the other entries in a workspace's `node_modules`.
    const selectedAfter: Pinned<Vec<u32>> | null = targets !== null ? targets.packageIds(after) : null;
    const buf = after.buffers.stringBytes.bytes();
    const pkgNames = multiArrayListItemsName(after.packages);
    const selfContained = pinned(after.selfContainedWorkspaceIds());
    const afterEnd = after.packages.len;
    for (let pkgId = 0; pkgId < afterEnd; pkgId++) {
      const folderPath = workspaceNodeModules(after, pkgId >>> 0);
      if (folderPath === null) continue;
      let prunedWorkspace: boolean = isPrunedWorkspace(manager, pkgId);
      if (!prunedWorkspace) {
        if (selectedAfter !== null) {
          const key = pkgId >>> 0;
          prunedWorkspace = searchBy(selectedAfter.all(), x => orderOf(x, key)) instanceof ThrownUsize;
        } else {
          prunedWorkspace = false;
        }
      }
      if (prunedWorkspace || hasBundledDeps(after, pkgId >>> 0)) continue;
      const treePath = join(join(letters("node_modules"), stringSlice(pkgNames[pkgId], buf)), letters("node_modules"));
      // A tree path under a workspace starts with the workspace's name, e.g.
      // `node_modules/two/node_modules/y/node_modules`. If it was renamed, swap in the new name.
      // The tree of an unlinked workspace is at `folderPath`, and `treePath` then belongs to
      // the package that took the workspace's name.
      const found =
        oldMemberFolders.all().find(([folder]) => {
          return isSame(folder, folderPath);
        }) ?? null;
      let oldTree: usize | null;
      if (found !== null) {
        oldTree = found[1];
      } else {
        const paths = oldPaths.all();
        const tree = treeAt(paths, folderPath);
        let x: u32 | null;
        if (tree !== null) {
          x = tree;
        } else {
          const treeIdx = treeAt(paths, treePath);
          x = treeIdx !== null && isMemberTree(old.lockfile, treeIdx) ? treeIdx : null;
        }
        oldTree = x;
      }
      const bytess: Lasting<[Bytes, u32][]> = oldTree !== null ? old.withExpected(oldTree) : [];
      const oldRows = bytess;
      const paths = newPaths.all();
      const tree = treeAt(paths, folderPath);
      let x: u32 | null;
      if (tree !== null) {
        x = tree;
      } else {
        const treeIdx = treeAt(paths, treePath);
        x = treeIdx !== null && isMemberTree(new_.lockfile, treeIdx) ? treeIdx : null;
      }
      const surviving = x;
      const allStay = oldRows.every(([alias]) => {
        return surviving !== null && new_.expectedIn(surviving, alias) !== null;
      });
      // The tree saved in bun.lock has no hoisting barriers. So `old` has most dependencies of a
      // self-contained workspace at the root, but they were installed in its own `node_modules`.
      const x2 = pkgId >>> 0;
      let x3: usize | null | undefined;
      if (selfContained.all().includes(x2)) {
        const nameHash = multiArrayListItemsNameHash(after.packages)[pkgId];
        const itemsNameHash2 = multiArrayListItemsNameHash(before.packages);
        const resolution = multiArrayListItemsResolution(before.packages);
        const count = Math.min(itemsNameHash2.length, resolution.length);
        x3 = positionFrom(0, count, i => itemsNameHash2[i] === nameHash && resolution[i].tag === TAG_Workspace);
      } else {
        x3 = undefined;
      }
      const id = x3 !== undefined ? x3 : null;
      let dynamicBitSet: Pinned<DynamicBitSet> | null;
      if (id !== null) {
        const roots = pinned(vecOf<u32>([id >>> 0]));
        // `before` already has the dependencies of the workspace's new package.json, so the
        // ones that were dropped from it are added here.
        for (const droppedRow of manager.summary.droppedRows.all()) {
          if ((droppedRow.owner as usize) !== id) continue;
          roots.push(droppedRow.package_);
        }
        const options = Options.all(id >>> 0);
        const resolutions = before.buffers.resolutions.all();
        dynamicBitSet = packagesFrom(before, resolutions, roots.all(), true, options);
      } else {
        dynamicBitSet = null;
      }
      const reached = dynamicBitSet;
      if (!removesOtherEntries && allStay && reached === null) continue;
      const links = plan.linkedFolders.length;
      const dir = openWorkspaceFolder(folderPath, plan.linkedFolders);
      if (dir === null) {
        plan.leftLinkedFolder ||= !allStay && plan.linkedFolders.length > links;
        continue;
      }
      scanFolder(
        dir,
        folderPath,
        false,
        entry => {
          const alias = entry.alias;
          if (surviving !== null && new_.expectedIn(surviving, alias) !== null) return true;
          let wasRow = !(
            searchBy(oldRows, ([name]) => {
              return orderOfBytes(name, entry.alias);
            }) instanceof ThrownUsize
          );
          if (!wasRow) {
            wasRow =
              reached !== null &&
              isSomeAnd(old.expectedIn(0, entry.alias), expectedIn =>
                holdsFor(old.expected.room[expectedIn][1], id => reached.isSetAllowOutOfBound(id, false)),
              );
          }
          if (wasRow) return !new_.removable(0, entry.alias, folderPath);
          // Other package managers link sibling workspaces into this folder, so an entry
          // with the name of a workspace is kept.
          return !removesOtherEntries || contains(workspaceNames.all(), entry.alias) || !new_.collapsedIntoAncestor(0, entry.alias);
        },
        plan,
      );
    }
    planLives = false;
    removePlanned(plan, Layout.Hoisted, manager);
    return;
  } finally {
    if (planLives) plan.dropSelf();
  }
}

/**
 * When a run skipped dependencies, Bun 1.4.3 and earlier installed nested copies in folders that
 * have no key in bun.lock. This removes them, because they hide the package further up the tree.
 * Keeps any folder that may have come from the owning package's tarball.
 */
export function removeCopiesOfTheOlderLayout(
  manager: PackageManager,
  installRootDependencies: boolean,
  workspaceFilters: Lasting<WorkspaceFilter[]>,
  places: Pinned<Vec<[u64, u32]>>,
): void {
  const cache = caught(() => tryGetCacheDirectory(manager), ThrownDirectoryError);
  if (!!(cache instanceof ThrownDirectoryError)) return;
  sortPart(places.room, 0, places.length, (x, y) => {
    return orderOf(x[0], y[0]);
  });
  const saved = caught(
    () => hoistTree(manager, false, installRootDependencies, workspaceFilters, LockfileTreeLayout.Older),
    ThrownSubtreeError,
  );
  if (!(saved instanceof ThrownSubtreeError)) {
    removeFromOlderPlaces(manager, places.all(), cache.handle.fd);
    restoreTree(manager.lockfile, saved);
  }
}

/**
 * Returns true if `node_modules/<alias>` may have shipped inside the package's own tarball, so it
 * must not be deleted. The caller handles bundled dependencies.
 */
function tarballMayContain(manager: PackageManager, cache: Fd, pkgId: u32, alias: Bytes): boolean {
  const lockfile = manager.lockfile;
  const res = multiArrayListItemsResolution(lockfile.packages)[pkgId];
  using buf = pinned(pathBufferPoolGet());
  // Apart from bundled dependencies, Bun doesn't install the `node_modules` folder of a
  // workspace, a `file:` folder or a git checkout.
  if (res.tag === TAG_Workspace || res.tag === TAG_Folder || res.tag === TAG_Git) return false;
  let entry: Bytes;
  if (res.tag === TAG_Npm) {
    const name = multiArrayListItemsName(lockfile.packages)[pkgId];
    entry = cachedNpmPackageFolderName(manager, buf.buf, stringSlice(name, lockfile.buffers.stringBytes.bytes()), res.npm().version, null);
  } else if (res.tag === TAG_Github) {
    entry = cachedGithubFolderName(manager, buf.buf, res.github(), null);
  } else {
    // A tarball dependency can contain anything.
    return true;
  }
  // An installed package is never downloaded again, so a missing cache entry won't come back.
  // Treat it as not having the folder.
  const folder = zBoxFromBytes(join(join(entry, letters("node_modules")), alias));
  try {
    return directoryExistsAt(cache, zBoxAsZstr(folder));
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    return true;
  }
}

/** The path of a tree's `node_modules`, relative to the project root. */
function treePath(lockfile: Lockfile, treeId: usize): Bytes {
  if (treeId === 0) return kept(ROOT_DIR);
  const folder = workspaceNodeModules(lockfile, treeOwner(lockfile, treeId));
  if (folder !== null) return folder;
  const tree = lockfile.buffers.trees.room[treeId];
  const name = tree.folderName(lockfile.buffers.dependencies.all(), lockfile.buffers.stringBytes.bytes());
  return join(join(treePath(lockfile, tree.parent), name), ROOT_DIR);
}

/**
 * `manager.lockfile` must hold the tree of the older layout. `places` is the
 * `tree::Builder.places` of the current layout, sorted by key.
 */
function removeFromOlderPlaces(manager: PackageManager, places: Lasting<[u64, u32][]>, cache: Fd): void {
  const lockfile = manager.lockfile;
  const trees = lockfile.buffers.trees.all();
  const rows = lockfile.buffers.hoistedDependencies.all();
  const deps = lockfile.buffers.dependencies.all();
  const folders = pinned(folderKeys(trees, deps));
  const plan = pinned(Plan.default());
  let planLives = true;
  try {
    for (let i = 1; i < trees.length; i++) {
      const older = trees[i];
      const all = older.dependencies.get<u32>(rows);
      const onlyOlder = pinned(new Vec<u64>());
      for (const item of all) {
        const nameHash2 = deps[item].nameHash;
        const place = placeKey(folders.room[i], nameHash2);
        const found = searchBy(places, x => {
          return orderOf(x[0], place);
        });
        const result = found instanceof ThrownUsize ? null : found;
        if (result !== null) continue;
        onlyOlder.push(nameHash2);
      }
      if (onlyOlder.length === 0) continue;
      // If the current layout has another package or nothing where this tree's owner is, the
      // owner is a leftover too. Only other leftovers load it, so its dependencies stay.
      const owner = treeOwner(lockfile, i);
      if (!isMemberTree(lockfile, i)) {
        const place = folders.room[i];
        const found = searchBy(places, x => {
          return orderOf(x[0], place);
        });
        const result = found instanceof ThrownUsize ? null : found;
        if (!(result !== null && places[result][1] === owner)) continue;
      }
      // A package with bundled dependencies can ship folders at any depth, so skip every tree
      // inside one.
      let above: usize = i;
      while (above !== 0 && !hasBundledDeps(lockfile, treeOwner(lockfile, above))) above = trees[above].parent;
      if (above !== 0) continue;
      const path = treePath(lockfile, i);
      const dir = openTreeFolder(lockfile, older.id, plan.linkedFolders);
      if (dir === null) continue;
      scanFolder(
        dir,
        path,
        false,
        entry => {
          const nameHash = builderStringHash(entry.alias);
          return (
            entry.kind !== FileKind.Directory ||
            !onlyOlder.all().includes(nameHash) ||
            tarballMayContain(manager, cache, owner, entry.alias)
          );
        },
        plan,
      );
    }
    planLives = false;
    removePlanned(plan, Layout.Hoisted, manager);
    return;
  } finally {
    if (planLives) plan.dropSelf();
  }
}

function removePlanned(plan: Pinned<Plan>, layout: Layout, manager: PackageManager): void {
  try {
    if (plan.linkedFolders.length !== 0) {
      if ((plan.removals.length !== 0 || plan.leftLinkedFolder) && manager.options.logLevel !== LogLevel.Silent) {
        for (const folder of plan.sortedLinkedFolders()) {
          const p = nativePath(folder);
          printTintedTo(Destination.Stderr, c => `${c.yellow}warn${c.r}${c.d}:${c.r} cannot prune symlink ${formatted(f => p.fmt2(f))}\n`);
          flush();
        }
        printTintedTo(
          Destination.Stderr,
          c => `${c.blue}note${c.r}${c.d}:${c.r} remove the link and run 'bun install', then 'bun prune'\n`,
        );
      }
      return;
    }
    execute(plan, true);
    pinned(housekeeping(plan, layout, manager));
    return;
  } finally {
    plan.dropSelf();
  }
}

/**
 * Returns true if the symlink `entry` points to where the isolated linker links the package
 * `pkgId`.
 */
function linksPackage(manager: PackageManager, lockfile: Lockfile, pkgId: u32, entry: Entry): boolean {
  const all = multiArrayListItemsResolution(lockfile.packages);
  if (pkgId >= all.length) return false;
  const res = all[pkgId];
  const buf = lockfile.buffers.stringBytes.bytes();
  let target: Bytes;
  if (res.tag === TAG_Root) {
    target = letters(".");
  } else if (res.tag === TAG_Workspace) {
    target = kept(stringSlice(res.workspace(), buf));
  } else if (res.tag === TAG_Symlink) {
    const path = stringSlice(res.symlink(), buf);
    if (isLinkPath(path)) target = kept(path);
    else target = join(manager.globalLinkDirPath, path);
  } else {
    const found = storeLinkTarget(entry.dir, entry.name);
    if (found === null) return false;
    const name = multiArrayListItemsName(lockfile.packages)[pkgId];
    const key = displayed(fmtStoreKey(name, res, buf));
    // An entry's name can end in `+<hash>`, for its peers or for a tarball's integrity.
    if (!isText(found, key) && !isText(withoutBuild(found), key)) return false;
    target = join(join(join(STORE_DIR, found), letters("node_modules")), stringSlice(name, buf));
  }
  const result: Pinned<Stat> | null = orNull(() => fstatat(entry.dir.fd, zBoxAsZstr(zBoxFromBytes(entry.name))), ThrownSysErrorError);
  const made = Dir.cwd();
  let stat2: [Pinned<Stat> | null, Pinned<Stat> | null];
  try {
    let stat3: Pinned<Stat> | null;
    try {
      stat3 = fstatat(made.fd, zBoxAsZstr(zBoxFromBytes(target)));
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      stat3 = null;
    }
    stat2 = [result, stat3];
  } finally {
    made.drop();
  }
  if (!(stat2[0] !== null && stat2[1] !== null)) return false;
  const link = pinned(stat2[0].copy());
  const target2 = pinned(stat2[1].copy());
  return link.stIno === target2.stIno && link.stDev === target2.stDev;
}

/**
 * The isolated linker only visits the names in the new lockfile, so this removes the symlink of
 * each dependency that was dropped from a `package.json` or from `packageExtensions`.
 */
export function unlinkDroppedDependencies(manager: PackageManager, before: Lockfile): void {
  if (manager.summary.remove === 0 && manager.summary.removedExtensionRows.length === 0) return;
  const oldResolutions = multiArrayListItemsResolution(before.packages);
  // Sets `globalLinkDirPath`, the folder that a `link:<name>` dependency points into.
  if (
    manager.summary.droppedRows.all().some(x => {
      const at = x.package_;
      return at < oldResolutions.length && oldResolutions[at].tag === TAG_Symlink;
    })
  ) {
    caught(() => tryGlobalLinkDir(manager), ThrownDirectoryError);
  }
  const { droppedRows: dropped, removedExtensionRows: removedRows } = manager.summary;
  const after = manager.lockfile;
  const deps = after.buffers.dependencies.all();
  const pkgRows = multiArrayListItemsDependencies(after.packages);
  const oldBuf = before.buffers.stringBytes.bytes();
  const plan = pinned(Plan.default());
  let planLives = true;
  try {
    // The root `node_modules` is checked even if only workspaces dropped a dependency, because the
    // store is inside it.
    const gone = openWorkspaceFolder(ROOT_DIR, plan.linkedFolders);
    if (gone !== null) gone.drop();
    const droppedRows = dropped.all();
    for (let i = 0; i < droppedRows.length; i++) {
      const owner = droppedRows[i].owner;
      if (anyFrom(0, i, i2 => dropped.room[i2].owner === owner)) continue;
      const folderPath = workspaceNodeModules(before, owner) ?? kept(ROOT_DIR);
      const dir = openWorkspaceFolder(folderPath, plan.linkedFolders);
      if (dir === null) continue;
      scanFolder(
        dir,
        folderPath,
        false,
        entry => {
          const hash = builderStringHash(entry.alias);
          const holds =
            entry.kind !== FileKind.SymLink ||
            (publicHoistMatches(manager, entry.alias) && deps.some(x => x.nameHash === hash)) ||
            !dropped
              .all()
              .some(
                x =>
                  x.owner === owner && isSame(stringSlice(x.name, oldBuf), entry.alias) && linksPackage(manager, before, x.package_, entry),
              );
          return holds;
        },
        plan,
      );
    }
    const storeDir = openWorkspaceFolder(STORE_DIR, plan.linkedFolders);
    if (storeDir !== null) {
      using storeDir2: Pinned<Dir> = storeDir;
      // Every package in the store can load what is linked in this folder. A link whose name is
      // not the name of any dependency in the lockfile is stale.
      const hidden = openRealSubdir(storeDir, letters("node_modules"));
      if (hidden !== null) {
        let hiddenLives = true;
        try {
          const names = pinned(new Vec<u64>());
          names.reserve(deps.length);
          for (const dep of deps) names.push(dep.nameHash);
          sortPart(names.room, 0, names.length, (x, y) => orderOf(x, y));
          hiddenLives = false;
          scanFolder(
            hidden,
            join(STORE_DIR, letters("node_modules")),
            false,
            entry => {
              const hash = builderStringHash(entry.alias);
              return entry.kind !== FileKind.SymLink || !(searchBy(names.all(), x => orderOf(x, hash)) instanceof ThrownUsize);
            },
            plan,
          );
        } finally {
          if (hiddenLives) hidden.drop();
        }
      }
      if (removedRows.length !== 0) {
        const store = handleOom<Store>(buildWholeStore(manager, after));
        const nodePkgIds = multiArrayListItemsPkgId(store.nodes);
        const name = pinned(new Buf());
        const nodeId = multiArrayListItemsNodeId(store.entries);
        for (let entryIdx = 0; entryIdx < nodeId.length; entryIdx++) {
          const nodeId2 = nodeId[entryIdx];
          const pkgId = nodePkgIds[newIdGet(nodeId2)];
          if (multiArrayListItemsResolution(after.packages)[pkgId].tag !== TAG_Npm) continue;
          const package_ = after.packageExtensionKey(pkgId);
          if (!removedRows.all().some(x => x[0] === package_)) continue;
          const entryId = newIdFrom(entryIdx >>> 0);
          name.length = 0;
          name.addText(displayed(fmtStorePath(entryId, store, after)));
          // Skip entries that are symlinks into the global store. In the global store, a
          // package with different dependencies gets a different entry.
          const realSubdir = openRealSubdir(storeDir, name.bytes());
          if (realSubdir === null) continue;
          const f = (entry: Pinned<Dir>): Pinned<Dir> | null => {
            try {
              return openRealSubdir(entry, letters("node_modules"));
            } finally {
              entry.drop();
            }
          };
          const realSubdirF = f(realSubdir);
          if (realSubdirF === null) continue;
          let dirLives = true;
          try {
            const folderPath = join(join(STORE_DIR, name.bytes()), letters("node_modules"));
            const rows = pkgRows[pkgId].get(deps);
            dirLives = false;
            scanFolder(
              realSubdirF,
              folderPath,
              false,
              entry => {
                const hash = builderStringHash(entry.alias);
                return (
                  entry.kind !== FileKind.SymLink ||
                  !removedRows.all().some(other => other[0] === package_ && other[1] === hash) ||
                  rows.some(x => x.nameHash === hash)
                );
              },
              plan,
            );
          } finally {
            if (dirLives) realSubdirF.drop();
          }
        }
      }
    }
    planLives = false;
    removePlanned(plan, Layout.Isolated, manager);
    return;
  } finally {
    if (planLives) plan.dropSelf();
  }
}

function treePaths(hoisted: Pinned<HoistedTree>): Vec<[Bytes, u32]> {
  const end = hoisted.folders.length;
  const paths = pinned(new Vec<[Bytes, u32]>());
  for (let item = 0; item < end; item++) {
    if (hoisted.path(item).length === 0) continue;
    paths.push([hoisted.path(item), item >>> 0]);
  }
  sortVecUnstableBy(paths, (a, b) => orderOfBytes(a[0], b[0]));
  return paths.moved();
}

function treeAt(paths: Lasting<[Bytes, u32][]>, path: Bytes): u32 | null {
  "use inline";
  const result = searchBy(paths, ([p]) => {
    return orderOfBytes(p, path);
  });
  return !(result instanceof ThrownUsize) ? paths[result][1] : null;
}

function openTreeFolder(lockfile: Lockfile, treeId: u32, linkedFolders: Pinned<Vec<Bytes>>): Pinned<Dir> | null {
  const trees = lockfile.buffers.trees.all();
  const deps = lockfile.buffers.dependencies.all();
  const buf = lockfile.buffers.stringBytes.bytes();
  const chain = pinned(new Vec<u32>());
  let id: u32 = treeId;
  while (id !== 0 && id < trees.length) {
    chain.push(id);
    id = trees[id].parent;
  }
  const workspaceFolder = openWorkspaceFolder(ROOT_DIR, linkedFolders);
  if (workspaceFolder === null) return null;
  let dir = workspaceFolder;
  let dirLives = true;
  try {
    while (chain.length > 0) {
      const id = chain.pop();
      // `node_modules/<workspace>` is a link `bun link` may point anywhere; the tree lives in the workspace folder.
      const folder = workspaceNodeModules(lockfile, treeOwner(lockfile, id));
      if (folder !== null) {
        const workspaceFolder = openWorkspaceFolder(folder, linkedFolders);
        if (workspaceFolder === null) return null;
        if (dirLives) dir.drop();
        dir = workspaceFolder;
        dirLives = true;
        continue;
      }
      const package_2 = descend(dir, trees[id].folderName(deps, buf));
      if (package_2 === null) return null;
      using package_: Pinned<Dir> = package_2;
      const realSubdir = openRealSubdir(package_2, letters("node_modules"));
      if (realSubdir === null) return null;
      if (dirLives) dir.drop();
      dir = realSubdir;
      dirLives = true;
    }
    dirLives = false;
    return dir;
  } finally {
    if (dirLives) dir.drop();
  }
}

function workspaceNodeModules(lockfile: Lockfile, pkgId: u32): Bytes | null {
  const all = multiArrayListItemsResolution(lockfile.packages);
  if (pkgId >= all.length) return null;
  const res = all[pkgId];
  if (res.tag !== TAG_Workspace) return null;
  const buf = lockfile.buffers.stringBytes.bytes();
  const path = withoutTrailingSep(stringSlice(res.workspace(), buf));
  if (path.length === 0 || lockfile.isMemberOutside(pkgId)) return null;
  return join(path, letters("node_modules"));
}

/**
 * Anything that removes entries from the store or from a `node_modules` must open the folder with
 * this function. It never follows a symlink, and adds it to `linkedFolders` instead.
 */
function openWorkspaceFolder(folder: Bytes, linkedFolders: Pinned<Vec<Bytes>>): Pinned<Dir> | null {
  const st: Pinned<Stat> | null = orNull(() => lstat(zBoxAsZstr(zBoxFromBytes(folder))), ThrownSysErrorError);
  if (st === null) return null;
  const kind = kindFromMode(st.stMode);
  if (kind === FileKind.Directory) {
    let kept2: Pinned<Dir> | null = null;
    try {
      try {
        const made = Dir.cwd();
        kept2 = made;
        return made.openAtWith(folder, RDONLY | O_CLOEXEC | NOFOLLOW);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        return null;
      }
    } finally {
      if (kept2 !== null) kept2.drop();
    }
  }
  if (kind === FileKind.SymLink) {
    linkedFolders.push(kept(folder));
    return null;
  }
  return null;
}

/**
 * A `node_modules` of the project or of a workspace that is itself a symlink. The linkers install
 * through it but never clear the folder behind it, which may hold things that Bun did not create.
 *
 * A workspace's `node_modules` is only checked right before something is written to or removed
 * from it.
 */
export class LinkedNodeModules implements Value {
  constructor(
    readonly absPath: Bytes,
    /** Empty if the symlink is dangling, and always empty on Windows. */
    readonly realPath: Bytes,
  ) {}

  /** Returns whether `node_modules` is a symlink, or `null` if nothing exists at that path. */
  static isAt(nodeModules: Bytes): boolean | null {
    const st: Pinned<Stat> | null = orNull(() => lstat(nodeModules), ThrownSysErrorError);
    if (st === null) return null;
    return kindFromMode(st.stMode) === FileKind.SymLink;
  }

  /** `node_modules` must be an absolute path. */
  static at(nodeModules: Bytes): LinkedNodeModules | null {
    "use inline";
    if (LinkedNodeModules.isAt(nodeModules) !== true) return null;
    const realPath = LinkedMembers.realPathOf(nodeModules);
    const absPath = kept(nodeModules);
    return new LinkedNodeModules(absPath, realPath);
  }

  /**
   * Returns true if the absolute `path` is at or inside this `node_modules`, and then rewrites
   * it to start with the real target, which is where a relative symlink is resolved from.
   *
   * On Windows `path` is not rewritten, because a relative link resolves differently behind a
   * junction than behind a symlink. A link out of this `node_modules` gets an absolute target.
   */
  resolve(path: Pinned<GenericPath<Pinned<HeapBackend>>>): boolean {
    const below = bunPathsStripPrefix(path.asSlice(), this.absPath);
    if (below === null) return false;
    if (this.realPath.length !== 0) path.become(GenericPath.fromParts([this.realPath, below]));
    return true;
  }

  /**
   * `folders` are the symlinked `node_modules` folders, relative to the project root, that a
   * switch to the other linker would have cleared if they were real directories.
   */
  static warnNotCleared(logLevel: LogLevel, folders: Lasting<Bytes[]>): void {
    if (logLevel === LogLevel.Silent || folders.length === 0) return;
    for (const folder of folders) {
      const p = nativePath(folder);
      printTintedTo(
        Destination.Stderr,
        c => `${c.yellow}warn${c.r}${c.d}:${c.r} cannot clear symlink ${formatted(f => p.fmt2(f))}, packages from another linker remain\n`,
      );
      flush();
    }
    printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} remove the link and run 'bun install'\n`);
  }
}

export function descend(dir: Pinned<Dir>, alias: Bytes): Pinned<Dir> | null {
  const split = splitOnceChar(alias, ch("/"));
  let scope: Bytes | null;
  let name: Bytes;
  if (split !== null && alias.length > 0 && alias[0] === ch("@")) {
    scope = split[0];
    name = split[1];
  } else {
    scope = null;
    name = alias;
  }
  let scopeDir: Pinned<Dir> | null;
  if (scope !== null) {
    const realSubdir = openRealSubdir(dir, scope);
    if (realSubdir === null) return null;
    scopeDir = realSubdir;
  } else {
    scopeDir = null;
  }
  try {
    return openRealSubdir(scopeDir ?? dir, name);
  } finally {
    if (scopeDir !== null) scopeDir.drop();
  }
}

function entryKindOf(dir: Pinned<Dir>, alias: Bytes): FileKind {
  const parts = splitOnceChar(alias, ch("/"));
  if (parts !== null) {
    const [scope, name] = parts;
    if (alias.length > 0 && alias[0] === ch("@")) {
      const scopeDir = openRealSubdir(dir, scope);
      if (scopeDir !== null) {
        using scopeDir2: Pinned<Dir> = scopeDir;
        return lstatKind(scopeDir, name);
      }
      return FileKind.Unknown;
    }
  }
  return lstatKind(dir, alias);
}

function openRealSubdir(dir: Pinned<Dir>, name: Bytes): Pinned<Dir> | null {
  if (lstatKind(dir, name) !== FileKind.Directory) return null;
  return orNull(() => dir.openAtWith(name, RDONLY | O_CLOEXEC | NOFOLLOW), ThrownSysErrorError);
}

function lstatKind(dir: Pinned<Dir>, name: Bytes): FileKind {
  const result = caught((): Pinned<Stat> => lstatat(dir.fd, zBoxAsZstr(zBoxFromBytes(name))), ThrownSysErrorError);
  if (!(result instanceof ThrownSysErrorError)) {
    const st = pinned(result.copy());
    return kindFromMode(st.stMode);
  }
  return FileKind.Unknown;
}

export function entryKind(dir: Pinned<Dir>, name: Bytes, kind: FileKind): FileKind {
  "use inline";
  if (kind !== FileKind.Unknown) return kind;
  return lstatKind(dir, name);
}

function readEntries(dir: Pinned<Dir>): Vec<[Bytes, FileKind]> {
  return readEntriesAndLeftovers(dir, false);
}

/**
 * Returns true if `name` is a temporary name that an interrupted install can leave behind: a
 * `StagingPath`, an `OldModules`, or something that `moveAside` renamed.
 */
export function isLeftover(name: Bytes): boolean {
  "use inline";
  return startsWithText(name, STAGING_PATH_PREFIX) || startsWithText(name, OLD_MODULES_PREFIX) || startsWithText(name, MOVED_ASIDE_PREFIX);
}

/** Skips names that start with a dot. `leftovers` keeps the ones that `isLeftover` matches. */
function readEntriesAndLeftovers(dir: Pinned<Dir>, leftovers: boolean): Vec<[Bytes, FileKind]> {
  const out = pinned(new Vec<[Bytes, FileKind]>());
  const iter = pinned(iterateDir(dir.fd));
  for (;;) {
    const entry = caught(() => iter.next(), ThrownSysErrorError);
    if (!(!(entry instanceof ThrownSysErrorError) && entry !== null)) break;
    const name = entry.name;
    if (name.length > 0 && name[0] === ch(".") && !(leftovers && isLeftover(name))) continue;
    const kind = entryKind(dir, name, entry.kind);
    if (kind === FileKind.Directory || (kind as FileKind) === FileKind.SymLink) out.push([kept(name), kind]);
  }
  return out.moved();
}

function scanFolder(dir: Pinned<Dir>, folderPath: Bytes, touched: boolean, keep: (a: Entry) => boolean, plan: Pinned<Plan>): usize {
  let dirLives = true;
  try {
    const folderIdx = plan.pushFolder(folderPath, { kind: FolderKindTag.NodeModules });
    plan.folders.room[folderIdx] = plan.folders.room[folderIdx].withTouched(touched);
    const alias = pinned(new Buf());
    const all = readEntriesAndLeftovers(dir, plan.leftovers).all();
    for (const [name, kind] of all) {
      if (name.length > 0 && name[0] === ch(".")) {
        plan.remove(folderIdx, name, kind);
        continue;
      }
      if (name.length > 0 && name[0] === ch("@") && kind === FileKind.Directory) {
        const scopeDir = caught(() => dir.openAt(name), ThrownSysErrorError);
        if (!!(scopeDir instanceof ThrownSysErrorError)) continue;
        let scopeDirLives = true;
        try {
          const scopePath = join(folderPath, name);
          const scopeIdx = plan.pushFolder(scopePath, { kind: FolderKindTag.Scope, parent: folderIdx });
          const entriesAndLeftovers = readEntriesAndLeftovers(scopeDir, plan.leftovers).all();
          for (const [inner, innerKind] of entriesAndLeftovers) {
            if (inner.length > 0 && inner[0] === ch(".")) {
              plan.remove(scopeIdx, inner, innerKind);
              continue;
            }
            alias.length = 0;
            alias.add(name);
            alias.push(ch("/"));
            alias.add(inner);
            const entry: Entry = new Entry(scopeDir, alias.bytes(), /* name */ inner, innerKind);
            plan.checked++;
            if (!keep(entry)) plan.remove(scopeIdx, inner, innerKind);
          }
          scopeDirLives = false;
          plan.retain(scopeIdx, scopeDir);
          continue;
        } finally {
          if (scopeDirLives) scopeDir.drop();
        }
      }
      const entry: Entry = new Entry(dir, /* alias */ name, name, kind);
      plan.checked++;
      if (!keep(entry)) plan.remove(folderIdx, name, kind);
    }
    dirLives = false;
    plan.retain(folderIdx, dir);
    return folderIdx;
  } finally {
    if (dirLives) dir.drop();
  }
}

function importerRoots(manager: PackageManager, keep: (a: usize) => boolean): Vec<u32> {
  const pkgRes = multiArrayListItemsResolution(manager.lockfile.packages);
  const end = pkgRes.length;
  const all = pinned(new Vec<u32>());
  for (let pkgId = 0; pkgId < end; pkgId++) {
    if (!((pkgId === 0 || pkgRes[pkgId].tag === TAG_Workspace) && !isPrunedWorkspace(manager, pkgId) && keep(pkgId))) continue;
    all.push(pkgId >>> 0);
  }
  return all.moved();
}

function wantedPackages(manager: PackageManager, selection: Selection | null): DynamicBitSet {
  const lockfile = manager.lockfile;
  const resolutions = lockfile.buffers.resolutions.all();
  const options = Options.install(manager);
  let wanted: Pinned<DynamicBitSet>;
  if (manager.summary.prunedWorkspaces.length === 0) {
    wanted = packages(lockfile, resolutions, options);
  } else {
    const roots = pinned(importerRoots(manager, given => true));
    wanted = packagesFrom(lockfile, resolutions, roots.all(), false, options);
  }
  if (selection !== null) {
    const unselected = pinned(importerRoots(manager, id => !selection.selected.isSet(id)));
    if (unselected.length !== 0) {
      const full = pinned(
        new Options(
          options.root,
          /* dev */ true,
          /* optional */ true,
          /* peer */ true,
          /* optionalPeer */ true,
          options.bundled,
          options.platform,
        ),
      );
      const protected_ = pinned(packagesFrom(lockfile, resolutions, unselected.all(), false, full));
      wanted.setUnion(protected_);
    }
  }
  return wanted.moved();
}

function buildStoreWith(manager: PackageManager, features: [Features, Features]): Store {
  "use inline";
  return withInstallFeatures(manager, features, manager => handleOom(buildWholeStore(manager, manager.lockfile)));
}

function pushStoreEntryNames(lockfile: Lockfile, store: Store, wanted: Pinned<DynamicBitSet>, names: Pinned<Vec<Bytes>>): void {
  const pkgRes = multiArrayListItemsResolution(lockfile.packages);
  const nodePkgIds = multiArrayListItemsPkgId(store.nodes);
  const entryNestedFolder = multiArrayListItemsNestedFolder(store.entries);
  names.reserve(store.entries.len);
  const name = pinned(new Buf());
  const all = multiArrayListItemsNodeId(store.entries);
  for (let entryIdx = 0; entryIdx < all.length; entryIdx++) {
    const nodeId = all[entryIdx];
    const pkgId = nodePkgIds[newIdGet(nodeId)];
    const tag = pkgRes[pkgId].tag;
    if (tag === TAG_Root || tag === TAG_Workspace || entryNestedFolder[entryIdx] || !wanted.isSet(pkgId)) continue;
    name.length = 0;
    name.addText(displayed(fmtStorePath(newIdFrom(entryIdx >>> 0), store, lockfile)));
    names.push(kept(name.bytes()));
  }
}

function storeEntryNames(manager: PackageManager, wanted: Pinned<DynamicBitSet>): [Pinned<Vec<Bytes>>, Store | null] {
  if (manager.lockfile.packages.len === 0) return [new Vec<Bytes>(), null];
  const own = installFeatures(manager);
  const full = fullInstallFeatures(own);
  const names = pinned(new Vec<Bytes>());
  let ownStore: Store | null = null;
  const all: Lasting<([Features, Features] | null)[]> = [full, !(own[0].equals(full[0]) && own[1].equals(full[1])) ? own : null];
  for (const features of all) {
    if (features === null) continue;
    const store = buildStoreWith(manager, features);
    pushStoreEntryNames(manager.lockfile, store, wanted, names);
    ownStore = store;
  }
  sortNames(names);
  names.dedup((x, y) => isSame(x, y));
  return [names, ownStore];
}

function directAliases(manager: PackageManager, pkgId: u32, linked: Pinned<Linked>): Vec<Bytes> {
  const lockfile = manager.lockfile;
  const buf = lockfile.buffers.stringBytes.bytes();
  const deps = lockfile.buffers.dependencies.all();
  const resolutions = lockfile.buffers.resolutions.all();
  const dependencyLists = multiArrayListItemsDependencies(lockfile.packages);
  const slice = dependencyLists[pkgId];
  const direct = pinned(new Vec<Bytes>());
  const from = slice.off;
  const end = slice.end();
  for (let depId = from; depId < end; depId++) {
    // `buildStore` links a peer that `--omit=peer` leaves out when an ancestor provides it.
    const dep = deps[depId];
    const isOmittedPeer = behaviorIsPeer(dep.behavior) && !behaviorIsPlaced(dep.behavior, manager.options.localPackageFeatures);
    let isLinked: boolean;
    if (isOmittedPeer) {
      const all: Lasting<u32[]> = [pkgId, 0];
      isLinked = all.some(x => {
        const rows = dependencyLists[x];
        const ref: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([rows.off, rows.end()]);
        const refFrom = ref.value[0];
        const end = ref.value[1];
        return anyFrom(
          refFrom,
          end,
          i =>
            deps[i].nameHash === dep.nameHash &&
            !behaviorIsPeer(deps[i].behavior) &&
            !isFilteredDependencyOrWorkspace(i, x, [], true, manager, lockfile, resolutions, linked),
        );
      });
    } else {
      isLinked = !isFilteredDependencyOrWorkspace(depId, pkgId, [], true, manager, lockfile, resolutions, linked);
    }
    if (!isLinked) continue;
    const target = resolutions[depId];
    if (target === invalid_package_id || target >= lockfile.packages.len) continue;
    direct.push(kept(stringSlice(deps[depId].name, buf)));
  }
  sortNames(direct);
  direct.dedup((x, y) => isSame(x, y));
  return direct.moved();
}

function publicHoistMatches(manager: PackageManager, alias: Bytes): boolean {
  "use inline";
  const publicHoistPattern = manager.options.publicHoistPattern;
  return publicHoistPattern !== null && publicHoistPattern.isMatch(alias);
}

function planIsolated(manager: PackageManager, workspaceNames: Lasting<Bytes[]>, selection: Selection | null, plan: Pinned<Plan>): void {
  const wanted = pinned(wantedPackages(manager, selection));
  const [names, store] = storeEntryNames(manager, wanted);
  plan.store = store;
  const removedStore = pinned(new Vec<Bytes>());
  const store2 = openWorkspaceFolder(STORE_DIR, plan.linkedFolders);
  if (store2 !== null) {
    const store = store2;
    let store2Lives = true;
    try {
      const storeIdx = plan.pushFolder(STORE_DIR, { kind: FolderKindTag.Store });
      const all = readEntries(store2).all();
      for (const [name, kind] of all) {
        if (isText(name, "node_modules")) continue;
        plan.checked++;
        if (contains(names.all(), name)) {
          planStoreEntryLeftovers(store2, name, plan);
          continue;
        }
        plan.remove(storeIdx, name, kind);
        removedStore.push(name);
      }
      store2Lives = false;
      plan.retain(storeIdx, store2);
    } finally {
      if (store2Lives) store.drop();
    }
  }
  sortNames(removedStore);
  const storeTouched = removedStore.length !== 0;
  const lockfile = manager.lockfile;
  const pkgRes = multiArrayListItemsResolution(lockfile.packages);
  const linked = pinned(Linked.default());
  const end = lockfile.packages.len;
  for (let pkgId = 0; pkgId < end; pkgId++) {
    const tag = pkgRes[pkgId].tag;
    let folderPath: Bytes;
    if (tag === TAG_Root && pkgId === 0) {
      folderPath = letters("node_modules");
    } else {
      const folderPath2 = workspaceNodeModules(lockfile, pkgId >>> 0);
      if (folderPath2 !== null) folderPath = folderPath2;
      else continue;
    }
    if (selection !== null && !selection.selected.isSet(pkgId)) continue;
    if (isPrunedWorkspace(manager, pkgId)) continue;
    let dir: Pinned<Dir> | null;
    if (pkgId === 0) {
      try {
        dir = Dir.open(folderPath);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        dir = null;
      }
    } else {
      dir = openWorkspaceFolder(folderPath, plan.linkedFolders);
    }
    const dir2 = dir;
    const dir3 = dir2;
    let dir2Lives = true;
    try {
      if (dir2 === null) continue;
      const dir = dir2;
      dir2Lives = false;
      let dir4Lives = true;
      try {
        const direct = pinned(directAliases(manager, pkgId >>> 0, linked));
        dir4Lives = false;
        const folderIdx = scanFolder(
          dir,
          folderPath,
          storeTouched,
          entry => {
            const holds =
              contains(direct.all(), entry.alias) ||
              (entry.kind !== FileKind.SymLink && contains(workspaceNames, entry.alias)) ||
              publicHoistMatches(manager, entry.alias) ||
              (entry.kind === FileKind.SymLink &&
                isSomeAnd(storeLinkTarget(entry.dir, entry.name), storeLinkTarget2 => contains(removedStore.all(), storeLinkTarget2)));
            return holds || isPatchCopy(manager, entry);
          },
          plan,
        );
        plan.folders.room[folderIdx] = plan.folders.room[folderIdx].withDirect(direct);
      } finally {
        if (dir4Lives) dir.drop();
      }
    } finally {
      if (dir2Lives) {
        if (dir3 !== null) dir3.drop();
      }
    }
  }
}

/**
 * Returns true if `entry` is a copy that `bun patch` made for editing, which `bun patch --commit`
 * removes. Such a copy only exists for a package whose store entry is a symlink into the global
 * store.
 */
function isPatchCopy(manager: PackageManager, entry: Entry): boolean {
  if (entry.kind !== FileKind.Directory) return false;
  const result: Pinned<Dir> | null = orNull(() => entry.dir.openAt(entry.name), ThrownSysErrorError);
  let buf: [Pinned<Buf>, Pinned<Buf> | null] | null;
  if (result !== null) {
    const f = (package_: Pinned<Dir>): [Pinned<Buf>, Pinned<Buf> | null] | null => {
      try {
        return installedPackageJson(package_);
      } finally {
        package_.drop();
      }
    };
    buf = f(result);
  } else {
    buf = null;
  }
  if (!(buf !== null && buf[1] !== null)) return false;
  const name = buf[0];
  const version = buf[1];
  const lockfile = manager.lockfile;
  const nameHash = builderStringHash(name.bytes());
  const lockfilePackageForFolder = packageForFolder(lockfile, nameHash, version.bytes());
  return (
    !(lockfilePackageForFolder instanceof ThrownFolderLookupError) &&
    pinned(isolatedStoreFolders(manager, lockfile, lockfilePackageForFolder.meta.id, 0)).length === 0
  );
}

function hasLeftovers(dir: Pinned<Dir>): boolean {
  const all = readEntriesAndLeftovers(dir, true).all();
  let found: boolean = false;
  for (const [name, kind] of all) {
    let holds: boolean;
    if (name.length > 0 && name[0] === ch(".")) {
      holds = true;
    } else if (name.length > 0 && name[0] === ch("@") && kind === FileKind.Directory) {
      const result = caught(() => dir.openAt(name), ThrownSysErrorError);
      if (!(result instanceof ThrownSysErrorError)) {
        const f = (scope: Pinned<Dir>): boolean => {
          try {
            return readEntriesAndLeftovers(scope, true)
              .all()
              .some(([inner]) => {
                return inner.length > 0 && inner[0] === ch(".");
              });
          } finally {
            scope.drop();
          }
          unreachable();
        };
        holds = f(result);
      } else {
        holds = false;
      }
    } else {
      holds = false;
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

/** Removes staging paths that a killed install left next to the package of a store entry we keep. */
function planStoreEntryLeftovers(store: Pinned<Dir>, entry: Bytes, plan: Pinned<Plan>): void {
  if (!plan.leftovers) return;
  const nodeModules = join(entry, letters("node_modules"));
  // `scanFolder` keeps every folder open until the plan runs, so only scan entries that need it.
  const result = caught(() => store.openAt(nodeModules), ThrownSysErrorError);
  if (result instanceof ThrownSysErrorError) return;
  const f = (dir: Pinned<Dir>): boolean => {
    try {
      return hasLeftovers(dir);
    } finally {
      dir.drop();
    }
  };
  if (!f(result)) return;
  // A second handle, because the first one has been read to the end.
  const dir = caught(() => store.openAt(nodeModules), ThrownSysErrorError);
  if (!(dir instanceof ThrownSysErrorError)) {
    const checked = plan.checked;
    scanFolder(dir, join(STORE_DIR, nodeModules), false, given => true, plan);
    plan.checked = checked;
  }
}

function storeLinkTarget(dir: Pinned<Dir>, name: Bytes): Bytes | null {
  const z = zBoxFromBytes(name);
  const buf = pinned(pathBufferPoolGet());
  try {
    const len: usize | null = orNull(() => readlinkat(dir.fd, zBoxAsZstr(z), buf.buf), ThrownSysErrorError);
    if (len === null) return null;
    const components = pinned(bunPathsComponents(cut(buf.buf, 0, len)));
    for (let component = components.next(); component !== null; component = components.next()) {
      if (isText(component, ".bun")) {
        const self_ = components.next();
        const bytes = self_ !== null && containsChar(self_, ch("@")) ? self_ : null;
        return bytes !== null ? kept(bytes) : null;
      }
    }
    return null;
  } finally {
    buf.drop();
  }
}

function removeLink(dir: Pinned<Dir>, name: Bytes): void {
  const z = zBoxFromBytes(name);
  const result = failureOf(() => unlinkat(dir.fd, zBoxAsZstr(z)), ThrownSysErrorError);
  if (result instanceof ThrownSysErrorError) throw result;
}

/**
 * `path` is a directory that the installer creates itself, so a symlink at that path came with the
 * project.
 */
export function removePlantedLink(dir: Pinned<Dir>, path: Bytes): void {
  const stat2 = caught((): Pinned<Stat> => lstatat_Dir(dir, path), ThrownSysErrorError);
  const remove = (): void => {
    unlinkat_Dir(dir, path);
  };
  // `lstatat` reports a junction as a directory. On Windows, every caller passes a `path` that's
  // relative to the cwd.
  if (!(stat2 instanceof ThrownSysErrorError)) {
    const st = pinned(stat2.copy());
    if (kindFromMode(st.stMode) === FileKind.SymLink) {
      // Below a plain file there is no link either.
      remove();
      return;
    }
  }
  if (stat2 instanceof ThrownSysErrorError) {
    const err = stat2.error;
    const errno = err.getErrno();
    if (!(errno === SystemErrno.ENOENT || errno === SystemErrno.ENOTDIR)) throw new ThrownSysErrorError(err);
  }
}

/** For each component of `path` (absolute, or from the cwd) after `path[..real_len]`. */
export function removePlantedLinks(path: Bytes, realLen: usize): void {
  const separators = letters("/");
  while (realLen < path.length) {
    const rest = cut(path, realLen + 1);
    const more = 1 + (indexOfAny(rest, separators) ?? rest.length);
    realLen += more;
    using dir = Dir.cwd();
    const self = pinned(GenericPath.fromU8(cut(path, 0, realLen)));
    removePlantedLink(dir, self.asSlice());
  }
}

function execute(plan: Pinned<Plan>, quiet: boolean): usize {
  let failed: usize = 0;
  const removedFrom = handleOom<Pinned<DynamicBitSet>>(DynamicBitSet.initEmpty(plan.folders.length));
  for (const removal of plan.removals.all()) {
    const dir = plan.dir(removal.folder);
    const kind = removal.kind;
    let result: true | ThrownSysErrorError;
    if (kind === FileKind.SymLink) {
      const result2 = failureOf(() => removeLink(dir, removal.name), ThrownSysErrorError);
      result = result2;
    } else {
      const result2 = failureOf(() => dir.deleteTree(removal.name), ThrownSysErrorError);
      result = result2;
    }
    if (!!(result instanceof ThrownSysErrorError)) {
      if (!(result instanceof ThrownSysErrorError) || result.error.getErrno() !== SystemErrno.ENOENT) {
        if (!(result instanceof ThrownSysErrorError)) unreachable();
        const err = result.error;
        errGeneric("failed to remove {}: {} <d>({})<r>", [
          formatted(f => escapeControlCharsFmt_BStr(plan.path(removal), f)),
          asUtf8(err.getName()),
          asUtf8(err.msg() ?? letters("unknown error")),
        ]);
        failed++;
        continue;
      }
    }
    if (!quiet) plan.printRow(removal);
    removedFrom.set(removal.folder);
  }
  const folders = plan.folders.all();
  for (let idx = 0; idx < folders.length; idx++) {
    const folder = folders[idx];
    const kind = folder.kind;
    if (kind.kind !== FolderKindTag.Scope) continue;
    const parent = kind.parent;
    if (!removedFrom.isSet(idx)) continue;
    rmdir(plan.dir(parent), plan.scopeName(idx, parent));
  }
  return failed;
}

function rmdir(dir: Pinned<Dir>, name: Bytes): void {
  const z = zBoxFromBytes(name);
  failureOf(() => rmdirat(dir.fd, zBoxAsZstr(z)), ThrownSysErrorError);
}

function isDangling(dir: Pinned<Dir>, name: Bytes): boolean {
  const z = zBoxFromBytes(name);
  const result = caught(() => fstatat(dir.fd, zBoxAsZstr(z)), ThrownSysErrorError);
  if (!(result instanceof ThrownSysErrorError)) return false;
  const err = result.error;
  const errno = err.getErrno();
  if (errno === SystemErrno.ENOENT || errno === SystemErrno.ENOTDIR) return true;
  return false;
}

/** Returns whether a link was removed. */
function unlinkLinks(dir: Pinned<Dir>, shouldUnlink: (a: Pinned<Dir>, b: Bytes, c: Bytes) => boolean): boolean {
  const alias = pinned(new Buf());
  let unlinked: boolean = false;
  const all = readEntries(dir).all();
  for (const [name, kind] of all) {
    if (kind === FileKind.SymLink) {
      if (shouldUnlink(dir, name, name)) {
        const result = failureOf(() => removeLink(dir, name), ThrownSysErrorError);
        unlinked ||= !(result instanceof ThrownSysErrorError);
      }
    } else if (kind === FileKind.Directory && name.length > 0 && name[0] === ch("@")) {
      const result = caught(() => dir.openAt(name), ThrownSysErrorError);
      if (!!(result instanceof ThrownSysErrorError)) continue;
      const scopeDir = result;
      let scopeDirLives = true;
      try {
        let unlinkedFromScope: boolean = false;
        const entries = readEntries(scopeDir).all();
        for (const [inner, innerKind] of entries) {
          if (innerKind !== FileKind.SymLink) continue;
          alias.length = 0;
          alias.add(name);
          alias.push(ch("/"));
          alias.add(inner);
          if (shouldUnlink(scopeDir, alias.bytes(), inner)) {
            const result = failureOf(() => removeLink(scopeDir, inner), ThrownSysErrorError);
            unlinkedFromScope ||= !(result instanceof ThrownSysErrorError);
          }
        }
        scopeDirLives = false;
        scopeDir.drop();
        if (unlinkedFromScope) rmdir(dir, name);
        unlinked ||= unlinkedFromScope;
      } finally {
        if (scopeDirLives) scopeDir.drop();
      }
    }
  }
  return unlinked;
}

/**
 * Removes the links in `node_modules/.bun/node_modules` that an earlier install created for names
 * that `hoistPattern` no longer matches.
 */
export function unlinkUnhoisted(manager: PackageManager): void {
  const pattern = manager.options.hoistPattern;
  if (pattern === null) return;
  const result = caught(() => Dir.open(join(STORE_DIR, letters("node_modules"))), ThrownSysErrorError);
  if (!(result instanceof ThrownSysErrorError)) {
    using hidden = result;
    unlinkLinks(hidden, (given, alias, given2) => !pattern.isMatch(alias));
  }
}

function unlinkRemovedDependencies(store: Pinned<Dir>): void {
  const all = readEntries(store).all();
  for (const [entry, kind] of all) {
    if (kind !== FileKind.Directory || isText(entry, "node_modules")) continue;
    const realSubdir = openRealSubdir(store, entry);
    if (realSubdir === null) continue;
    const f = (entryDir: Pinned<Dir>): Pinned<Dir> | null => {
      try {
        return openRealSubdir(entryDir, letters("node_modules"));
      } finally {
        entryDir.drop();
      }
    };
    const dir = f(realSubdir);
    if (dir === null) continue;
    using nodeModules = dir;
    unlinkLinks(nodeModules, (dir, given, name) => isDangling(dir, name));
    // A dependency with the package's own name is linked inside the package.
    const package_ = splitStoreKey(entry)[0];
    const packageDir = descend(nodeModules, package_);
    if (packageDir === null) continue;
    using packageDir2: Pinned<Dir> = packageDir;
    const nested = openRealSubdir(packageDir, letters("node_modules"));
    if (nested === null) continue;
    let nestedLives = true;
    try {
      const unlinked = unlinkLinks(nested, (dir, alias, name) => isSame(alias, package_) && isDangling(dir, name));
      nestedLives = false;
      nested.drop();
      if (unlinked) rmdir(packageDir, letters("node_modules"));
    } finally {
      if (nestedLives) nested.drop();
    }
  }
}

/**
 * Removes the links in `node_modules/.bin` (on Windows the shim pairs) whose target is gone.
 * A dangling link is kept while its package is still installed, because the package's build step
 * creates the file. Returns true if a link was removed.
 */
export function pruneBins(nodeModules: Pinned<Dir>): boolean {
  const realSubdir = openRealSubdir(nodeModules, letters(".bin"));
  if (realSubdir === null) return false;
  const f = (bin: Pinned<Dir>): boolean => {
    try {
      return removeDanglingBins(bin, nodeModules, null);
    } finally {
      bin.drop();
    }
  };
  return f(realSubdir);
}

/**
 * Returns true if the package that should contain `path` exists. `path` is relative to
 * `node_modules`. The package's folder comes after the last `node_modules` component of `path`,
 * because it can be in a store entry.
 */
function leadsIntoPackage(nodeModules: Pinned<Dir>, path: Bytes): boolean {
  const iterator = pinned(ancestors(path));
  const folders = pinned(new Vec<Bytes>());
  let count = 0;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (!(count++ >= 1)) continue;
    if (isText(basename(next), "node_modules")) break;
    folders.push(next);
  }
  folders.length > 0 && startsWithText(basename(folders.room[folders.length - 1]), "@") ? (() => folders.pop())() : null;
  return folders.length > 0 && !isDangling(nodeModules, folders.room[folders.length - 1]);
}

/**
 * The folder also has files that Bun didn't create, so only links into `globalNodeModules` are
 * removed.
 */
export function pruneGlobalBins(binPath: Bytes, globalNodeModules: Bytes): void {
  const binPathDirname = dirname(binPath);
  const dir: Pinned<Dir> | null = binPathDirname !== null ? orNull(() => Dir.open(binPathDirname), ThrownSysErrorError) : null;
  if (dir === null) return;
  try {
    const result = caught(() => dir.openAt(basename(binPath)), ThrownSysErrorError);
    if (!(result instanceof ThrownSysErrorError)) {
      using bin = result;
      removeDanglingBins(bin, dir, [binPath, globalNodeModules]);
      return;
    }
    return;
  } finally {
    dir.drop();
  }
}

function removeDanglingBins(bin: Pinned<Dir>, parent: Pinned<Dir>, global: [Bytes, Bytes] | null): boolean {
  const link = pinned(pathBufferPoolGet());
  try {
    const dangling = pinned(new Vec<Bytes>());
    const iter = pinned(iterateDir(bin.fd));
    for (;;) {
      const result = caught(() => iter.next(), ThrownSysErrorError);
      if (!(!(result instanceof ThrownSysErrorError) && result !== null)) break;
      const entry = result;
      const name = entry.name;
      if (entryKind(bin, name, entry.kind) !== FileKind.SymLink || !isDangling(bin, name)) continue;
      if (global !== null) {
        const [binPath, globalNodeModules] = global;
        const dest = zBoxFromBytes(join(binPath, name));
        const result = caught(() => readlink(zBoxAsZstr(dest), link.buf), ThrownSysErrorError);
        if (result instanceof ThrownSysErrorError) continue;
        const len = result as usize;
        if (!Linker.linkLeadsInto(zBoxAsZstr(dest), cut(link.buf, 0, len), globalNodeModules)) continue;
      } else {
        const result = caught(() => readlinkat(bin.fd, entry.name, link.buf), ThrownSysErrorError);
        if (!(result instanceof ThrownSysErrorError)) {
          const len = result as usize;
          const path = stripPrefix(cut(link.buf, 0, len), "../");
          if (path !== null && leadsIntoPackage(parent, path)) continue;
        }
      }
      dangling.push(kept(name));
    }
    let removed: boolean = false;
    for (const name of dangling.all()) {
      const result = failureOf(() => removeLink(bin, name), ThrownSysErrorError);
      removed ||= !(result instanceof ThrownSysErrorError);
    }
    return removed;
  } finally {
    link.drop();
  }
}

/**
 * `dest` is a copy of the folder `src` without its `node_modules`. Entries in a folder that can't
 * be listed are kept.
 */
export function removeEntriesMissingFrom(src: Pinned<Dir>, dest: Pinned<Dir>): void {
  const srcEntries = list(src);
  if (srcEntries === null) return;
  const destEntries = list(dest);
  if (destEntries === null) return;
  const all = srcEntries.all();
  const names = pinned(new Vec<Bytes>());
  names.reserve(all.length);
  for (const item of all) names.push(item[0]);
  sortNames(names);
  const flags = RDONLY | O_CLOEXEC | NOFOLLOW;
  const bytess = destEntries.all();
  for (const [name, kind] of bytess) {
    if (isText(name, "node_modules")) continue;
    const destKind = entryKind(dest, name, kind);
    // Every symlink is removed, because `layFolderLinks` recreates them.
    if (destKind === FileKind.SymLink || !contains(names.all(), name)) {
      failureOf(() => dest.deleteTree(name), ThrownSysErrorError);
    } else if ((destKind as FileKind) === FileKind.Directory) {
      const result = caught(() => src.openAtWith(name, flags), ThrownSysErrorError);
      const result2 = caught(() => dest.openAtWith(name, flags), ThrownSysErrorError);
      if (!(result instanceof ThrownSysErrorError) && !(result2 instanceof ThrownSysErrorError)) {
        try {
          try {
            removeEntriesMissingFrom(result, result2);
          } finally {
            result2.drop();
          }
        } finally {
          result.drop();
        }
      }
    }
  }
}

function list(dir: Pinned<Dir>): Pinned<Vec<[Bytes, FileKind]>> | null {
  const entries = pinned(new Vec<[Bytes, FileKind]>());
  const iter = pinned(iterateDir(dir.fd));
  for (;;) {
    let entry: Pinned<IteratorResult> | null | undefined;
    try {
      entry = iter.next();
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      entry = undefined;
    }
    if (entry === undefined) return null;
    if (entry === null) break;
    entries.push([kept(entry.name), entry.kind]);
  }
  return entries;
}

/** Returns the indexes in `Plan.folders` of the folders that had a link removed from their `.bin`. */
function housekeeping(plan: Pinned<Plan>, layout: Layout, manager: PackageManager): Vec<usize> {
  const lostBins = pinned(new Vec<usize>());
  const all = plan.folders.all();
  for (let idx = 0; idx < all.length; idx++) {
    const folder = all[idx];
    if (!folder.touched) continue;
    switch (folder.kind.kind) {
      case FolderKindTag.Scope:
        break;
      case FolderKindTag.Store: {
        if (layout !== Layout.Isolated) continue;
        const hidden = openRealSubdir(plan.dir(idx), letters("node_modules"));
        if (hidden !== null) {
          using hidden2: Pinned<Dir> = hidden;
          unlinkLinks(hidden, (dir, given, name) => isDangling(dir, name));
        }
        // The planner already read `plan.dir(idx)` to its end.
        const result = caught(() => Dir.open(folder.path), ThrownSysErrorError);
        if (!(result instanceof ThrownSysErrorError)) {
          using store = result;
          unlinkRemovedDependencies(store);
        }
        break;
      }
      case FolderKindTag.NodeModules: {
        const direct = folder.direct;
        if (layout === Layout.Isolated && direct !== null) {
          const result = caught(() => Dir.open(folder.path), ThrownSysErrorError);
          if (!(result instanceof ThrownSysErrorError)) {
            using dir = result;
            unlinkLinks(dir, (dir2, alias, name) => {
              if (contains(direct.all(), alias)) return false;
              if (publicHoistMatches(manager, alias)) return isDangling(dir2, name);
              return true;
            });
          }
        }
        if (pruneBins(plan.dir(idx))) lostBins.push(idx);
        break;
      }
    }
  }
  return lostBins.moved();
}

/**
 * A removed package may have owned names in `.bin` and in `node_modules/.bun/node_modules`.
 * Relinks those names to the packages that an install with this run's options would link them to.
 */
function handOverNames(plan: Pinned<Plan>, lostBins: Lasting<usize[]>, layout: Layout, manager: PackageManager): void {
  const lockfile = manager.lockfile;
  const buf = lockfile.buffers.stringBytes.bytes();
  const deps = lockfile.buffers.dependencies.all();
  const pkgRes = multiArrayListItemsResolution(lockfile.packages);
  if (layout === Layout.Hoisted) {
    if (lostBins.length === 0) return;
    const hoisted = pinned(HoistedTree.init(lockfile, true));
    const direct = handleOom<Pinned<DynamicBitSet>>(LinkOrder.directPackages(lockfile));
    const end = hoisted.folders.length;
    for (let treeId = 0; treeId < end; treeId++) {
      const path = hoisted.path(treeId);
      if (!lostBins.some(x => isSame(plan.folders.room[x].path, path))) continue;
      const all = hoisted.withExpected(treeId);
      const placed = pinned(new Vec<[LinkOrder, u32]>());
      for (const item of all) {
        const pkgId = item[1];
        if (pkgId >= pkgRes.length) continue;
        const pkgId2 = item[1];
        const tag = pkgRes[pkgId2].tag;
        placed.push([LinkOrder.new(direct.isSet(pkgId2), tag, item[0]), pkgId2]);
      }
      sortVecUnstableBy(placed, (a, b) => {
        const x = a[1];
        const x2 = b[1];
        return a[0].cmp(b[0]) || orderOf(x, x2);
      });
      const linkOrders = placed.all();
      const placed2 = pinned(new Vec<[Bytes, u32]>());
      placed2.reserve(linkOrders.length);
      for (const [order, pkgId] of linkOrders) placed2.push([order.dependencyName, pkgId]);
      linkFreeBins(lockfile, path, null, placed2.all());
    }
    return;
  }
  const store = plan.store;
  if (store === null) return;
  const all = multiArrayListEntryColumnsItemsDependencies(store.entries);
  for (let index = 0; index < all.length; index++) {
    const entryDeps = all[index];
    if (lostBins.length === 0) break;
    // A workspace can have several store entries, but only one of them has its dependencies.
    if (entryDeps.slice().length === 0) continue;
    const importer = store.ids(newIdFrom(index >>> 0)).pkgId;
    const path2 = workspaceNodeModules(lockfile, importer);
    let path: Bytes;
    if (path2 !== null) path = path2;
    else if (path2 === null && index === 0) path = kept(ROOT_DIR);
    else continue;
    if (!lostBins.some(x => isSame(plan.folders.room[x].path, path))) continue;
    const rows = multiArrayListItemsDependencies(lockfile.packages)[importer];
    const dependenciesItems = entryDeps.slice();
    const placed = pinned(new Vec<[LinkOrder, u32]>());
    placed.reserve(dependenciesItems.length);
    for (const dependenciesItem of dependenciesItems) {
      const row = deps[dependenciesItem.depId];
      const pkgId = store.ids(dependenciesItem.entryId).pkgId;
      const isDirect = rows.contains(dependenciesItem.depId) && LinkOrder.declares(row.behavior);
      const tag = pkgRes[pkgId].tag;
      placed.push([LinkOrder.new(isDirect, tag, stringSlice(row.name, buf)), pkgId]);
    }
    sortVecUnstableBy(placed, (a, b) => {
      const x = a[1];
      const x2 = b[1];
      return a[0].cmp(b[0]) || orderOf(x, x2);
    });
    const linkOrders = placed.all();
    const placed2 = pinned(new Vec<[Bytes, u32]>());
    placed2.reserve(linkOrders.length);
    for (const [order, pkgId] of linkOrders) placed2.push([order.dependencyName, pkgId]);
    linkFreeBins(lockfile, path, null, placed2.all());
  }
  if (!plan.folders.all().some(x => x.touched && x.kind.kind === FolderKindTag.Store)) return;
  const storeDir = openWorkspaceFolder(STORE_DIR, pinned(new Vec<Bytes>()));
  if (storeDir === null) return;
  using storeDir2: Pinned<Dir> = storeDir;
  const hidden = openRealSubdir(storeDir, letters("node_modules"));
  if (hidden === null) return;
  using hidden2: Pinned<Dir> = hidden;
  const taken = pinned(new Vec<Bytes>());
  const entries = readEntries(hidden).all();
  for (const [entry, kind] of entries) {
    if (kind !== FileKind.Directory || !(entry.length > 0 && entry[0] === ch("@"))) {
      taken.push(entry);
    } else {
      const result = caught(() => hidden.openAt(entry), ThrownSysErrorError);
      if (!(result instanceof ThrownSysErrorError)) {
        using scopeDir = result;
        const names = pinned(readEntries(scopeDir));
        const bytess = names.all();
        for (const [name] of bytess) taken.push(joinAlias(entry, name));
      }
    }
  }
  sortNames(taken);
  const hoisted = multiArrayListItemsHoisted(store.entries);
  const dependenciesItems = store.hiddenHoistKeys.all();
  const package_ = pinned(GenericPath.new());
  for (let i = 0; i < hoisted.length; i++) {
    const hoisted2 = hoisted[i];
    if (!hoisted2) continue;
    const entryId = newIdFrom(i >>> 0);
    const depId = store.ids(entryId).depId;
    const pkgId = store.ids(entryId).pkgId;
    const name = stringSlice(deps[depId].name, buf);
    if (!extracted(pkgRes[pkgId].tag) || contains(taken.all(), name)) continue;
    package_.clear();
    const storePath = fmtStorePath(entryId, store, lockfile);
    package_.writeFmt(`${displayed(storePath)}/node_modules`);
    package_.push(stringSlice(multiArrayListItemsName(lockfile.packages)[pkgId], buf));
    // An entry's folder name depends on its peers, which depend on the options of the install
    // that created it, so this run's name for the entry may not exist on disk.
    if (!isDangling(storeDir, package_.asSlice())) {
      caught(() => Installer.linkHiddenName(store, lockfile, entryId, name, false), ThrownSysErrorError);
    }
  }
  for (const dependenciesItem of dependenciesItems) {
    const { entryId, depId } = dependenciesItem;
    const pkgId = store.ids(entryId).pkgId;
    const name = stringSlice(deps[depId].name, buf);
    if (!extracted(pkgRes[pkgId].tag) || contains(taken.all(), name)) continue;
    package_.clear();
    const storePath = fmtStorePath(entryId, store, lockfile);
    package_.writeFmt(`${displayed(storePath)}/node_modules`);
    package_.push(stringSlice(multiArrayListItemsName(lockfile.packages)[pkgId], buf));
    if (!isDangling(storeDir, package_.asSlice())) {
      caught(() => Installer.linkHiddenName(store, lockfile, entryId, name, false), ThrownSysErrorError);
    }
  }
}

/** Dropping it waits for the deletion to end. */
export class OldModulesRemoval implements Value {
  unused: u8 = 0;

  drop(this: Pinned<OldModulesRemoval>): void {
    "use inline";
    waitGroupWait();
  }

  [Symbol.dispose](this: Pinned<OldModulesRemoval>): void {
    "use inline";
    this.drop();
  }
}

export const OLD_MODULES_PREFIX: string = ".old_modules-";

/**
 * Deletes it on another thread. Anything that can't be deleted stays until the next `bun
 * prune`.
 */
export function oldModulesRemove(self: Bytes): OldModulesRemoval {
  go([kept(self), true], ([name]) => {
    const dir = caught(() => Dir.open(ROOT_DIR), ThrownSysErrorError);
    if (!(dir instanceof ThrownSysErrorError)) {
      try {
        failureOf(() => dir.deleteTree(name), ThrownSysErrorError);
        return;
      } finally {
        dir.drop();
      }
    }
  });
  handleOom2(true);
  return new OldModulesRemoval();
}
