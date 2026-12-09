"use on demand";
"use among threads";
import { Buf, listed } from "../../../rust/buf.ts";
import { type Bytes, isSame, kept, startsWithText } from "../../../rust/bytes.ts";
import { caught, orNull, unreachable } from "../../../rust/core.ts";
import { Formatter } from "../../../rust/formatting.ts";
import { usizeOfInt } from "../../../rust/integers.ts";
import { pinned } from "../../../rust/vec.ts";
import { ch, letters, u64 } from "dough";
import { ListedDependencies, OnlyDependenciesAsResolverContext } from "../../ahead.ts";
import type { Expr } from "../../ast/expr.ts";
import { Log, Source } from "../../ast/index.ts";
import { SEP } from "../../bun-alloc/index.ts";
import { QuotedFormatter } from "../../bun-core/fmt.ts";
import { startsWithChar } from "../../bun-core/string/immutable.ts";
import { fdCwd } from "../../bun-core/util.ts";
import { objectPoolGet } from "../../collections/pool.ts";
import { autoHashContextCtxEql__folderResolverKey, autoHashContextCtxHash__folderResolverKey } from "../../collections/zig-hash-map.ts";
import { OfU642 } from "../../common/manuals.ts";
import { ThrownNameTooLong } from "../../common/records.ts";
import { ownEql2, ownHash3 } from "../../common/traits.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import {
  type DependencyVersion,
  DependencyVersionTag,
  FEATURES_FOLDER,
  FEATURES_LINK,
  FEATURES_WORKSPACE,
  type Features,
} from "../../install-types/resolver-hooks.ts";
import { fallbackPackageName, isLinkPath, linkPathForLockfile } from "../dependency.ts";
import { ErrorKind, type InstallErrorError, ThrownInstallErrorError, errorFromSysErrorError } from "../error.ts";
import type { Lockfile, StringBuilder } from "../lockfile.ts";
import { Package, ResolverContext, ResolverContextIsVoid, diffKeepResolutions } from "../lockfile/package.ts";
import { dropPoolGuardMutableString } from "../members.ts";
import { logMut } from "../package-manager.ts";
import type { PackageManager } from "../package-manager/process-dependency-list.ts";
import { GetJSONOptions, type MapEntry, getResultUnwrap } from "../package-manager/workspace-package-jsoncache.ts";
import { ResolutionType, TAG_Folder, TAG_Symlink, TAG_Workspace, type Tag, type TaggedValue, TaggedValueKind } from "../resolution.ts";
import { type Cow, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import type { Stat } from "../../model/libc/unix/linux-like/linux.ts";
import { dirnameOrRoot, isAbsolute } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { toPortableInPlace } from "../../paths/portable.ts";
import { FileSystem } from "../../resolver/index.ts";
import { type SemverStringString, builderStringHash } from "../../semver/index.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { RDONLY, SizeHint, directoryExistsAt, stat as sysStat } from "../../sys/index.ts";
import { type OneShotHasher, hash } from "../../wyhash/index.ts";

const FMT_TABLE_5: Bytes = listed([ch("."), SEP]);

export class NewResolverAsResolverContext extends ResolverContext {
  constructor(readonly it: Pinned<NewResolver>) {
    super();
  }

  isVoid(): boolean {
    return ResolverContextIsVoid<Pinned<NewResolver>>(this.it);
  }

  checkBundledDependencies(): boolean {
    return this.it.checkBundledDependencies();
  }

  resolve(a: Pinned<StringBuilder>, b: Expr): Pinned<ResolutionType<u64>> | ThrownInstallErrorError {
    const result = this.it.resolve(a, b);
    if (result instanceof ThrownInstallErrorError) return result;
    return result;
  }

  fallbackName(): Pinned<Buf> | null {
    return this.it.fallbackName();
  }
}

export const enum FolderResolutionKind {
  PackageId,
  Err,
  NewPackageId,
}
export type FolderResolution =
  | { readonly kind: FolderResolutionKind.PackageId; readonly value: u32 }
  | { readonly kind: FolderResolutionKind.Err; readonly value: InstallErrorError }
  | { readonly kind: FolderResolutionKind.NewPackageId; readonly value: u32 };

export class PackageWorkspaceSearchPathFormatter implements Value {
  constructor(
    readonly manager: PackageManager,
    readonly workspace: Bytes,
  ) {}

  fmt(f: Formatter): true | null {
    const lockfile = this.manager.lockfile;
    const lockfileString = lockfile.workspacePaths.get_2(builderStringHash(this.workspace), ownHash3, ownEql2);
    const searchPath = lockfileString !== null ? lockfile.str(lockfileString) : this.workspace;
    const paths = normalizePackageJsonPath({ kind: GlobalOrRelativeKind.Relative, value: DependencyVersionTag.Workspace }, searchPath);
    let rel: Bytes;
    if (paths !== null) {
      const pathsRel = paths.rel;
      if (!startsWithChar(pathsRel.asSlice(), ch(".")) && !isAbsolute(pathsRel.asSlice())) pathsRel.prepend(FMT_TABLE_5);
      rel = pathsRel.asSlice();
    } else {
      // It's too long to be a path, so show it as written.
      rel = searchPath;
    }
    const quoted = new QuotedFormatter(rel);
    return quoted.fmt2(f);
  }
}

function kindHash(self: Kind, state: Pinned<OneShotHasher>): void {
  "use inline";
  state.writeUsize(usizeOfInt(self));
}

/** One directory resolves to a different package (`Features`, `Resolution`) per kind. */
export const enum Kind {
  /** `file:` dependencies and workspace members (and the root seeded by `PackageManager.init`). */
  Folder,
  /** `link:` targets (`Resolution.Symlink`, dependencies not installed). */
  Link,
}

export class Key implements Value {
  constructor(
    readonly kind: Kind,
    /** The hash of the normalized absolute `package.json` path that's kept in `Entry.absPath`. */
    readonly absHash: u64,
  ) {}

  eq(other: Key): boolean {
    return this.equals(other);
  }

  equals(y: Key): boolean {
    return this.kind === y.kind && this.absHash === y.absHash;
  }

  hash(state: Pinned<OneShotHasher>): void {
    kindHash(this.kind, state);
    state.writeU64(this.absHash);
  }

  static new(kind: Kind, normalizedAbsPath: Bytes): Key {
    return new Key(kind, hash(normalizedAbsPath));
  }
}

/**
 * Value stored in the folder-resolution map: the resolution plus the
 * normalized absolute `package.json` path `Key.absHash` was computed from.
 * Lookups compare the path, since a different path whose hash collides must
 * not reuse this resolution.
 */
export class Entry implements Value {
  constructor(
    readonly absPath: Bytes,
    readonly resolution: FolderResolution,
  ) {}

  withResolution(value: FolderResolution): Entry {
    "use inline";
    return new Entry(this.absPath, value);
  }
}

export class NewResolver implements Value {
  constructor(
    /** `Folder`, `Symlink` or `Workspace` */
    public tag: Tag,
    readonly folderPath: Bytes,
  ) {}

  checkBundledDependencies(this: Pinned<NewResolver>): boolean {
    "use inline";
    if (this.tag === TAG_Folder || this.tag === TAG_Symlink) return true;
    return false;
  }

  resolve(this: Pinned<NewResolver>, builder: Pinned<StringBuilder>, json: Expr): Pinned<ResolutionType<u64>> | ThrownInstallErrorError {
    const appended = builder.append<SemverStringString, typeof OfU642>(this.folderPath, OfU642);
    let taggedValue: TaggedValue;
    if (this.tag === TAG_Folder) taggedValue = { kind: TaggedValueKind.Folder, value: appended };
    else if (this.tag === TAG_Symlink) taggedValue = { kind: TaggedValueKind.Symlink, value: appended };
    else if (this.tag === TAG_Workspace) taggedValue = { kind: TaggedValueKind.Workspace, value: appended };
    else unreachable();
    return ResolutionType.init(taggedValue);
  }

  fallbackName(this: Pinned<NewResolver>): Pinned<Buf> | null {
    "use inline";
    // Workspace members were registered under their package.json name by `WorkspaceMap`.
    if (this.tag === TAG_Workspace) return null;
    return Buf.of(fallbackPackageName(this.folderPath));
  }
}

class Paths implements Value {
  constructor(
    /** The absolute path of the `package.json`. */
    readonly abs: Inline<Pinned<GenericPath<Pinned<HeapBackend>>>>,
    /** The folder, relative to the project root. */
    readonly rel: Inline<Pinned<GenericPath<Pinned<HeapBackend>>>>,
  ) {}
}

/** Returns `null` when the `package.json` path is too long. */
function normalizePackageJsonPath(globalOrRelative: GlobalOrRelative, nonNormalizedPath: Bytes): Pinned<Paths> | null {
  const topLevelDir = FileSystem.get().topLevelDir();
  const base = globalOrRelative.kind === GlobalOrRelativeKind.Global ? globalOrRelative.value : topLevelDir;
  const abs = pinned(GenericPath.resolve([base, nonNormalizedPath]));
  const rel = pinned(GenericPath.relative(topLevelDir, abs.asSlice()));
  abs.push(letters("package.json"));
  const abs2: Pinned<GenericPath<Pinned<HeapBackend>>> | null = orNull(() => abs.checkLen(), ThrownNameTooLong);
  if (abs2 === null) return null;
  return new Paths(abs2.moved(), rel.moved());
}

/** A `file:` folder is copied, and `/` or `C:\` would take the whole file system. */
function isRootAboveProject(folder: Bytes): boolean {
  const project = FileSystem.get().topLevelDir();
  const abs = pinned(GenericPath.resolve([project, folder]));
  const isShare = startsWithText(abs.asSlice(), "\\\\");
  if (!(abs.dirname() === null && !isShare)) return false;
  const self = pinned(GenericPath.relative(project, abs.asSlice()));
  return startsWithText(self.asSlice(), "..");
}

/** For a lockfile row that starts at the project, which is `.`. On Windows a repository can be the root of a drive. */
export function isWholeFileSystem(folder: Bytes): boolean {
  if (folder.length === 0 || (folder.length === 1 && folder[0] === ch("."))) return false;
  let result: Pinned<Stat> | null;
  try {
    const self = pinned(GenericPath.fromU8(folder));
    result = sysStat(self.asSlice());
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    result = null;
  }
  if (result !== null) {
    const stat = result;
    let x: [u64, u64] | null;
    x = [stat.stDev, stat.stIno];
    if (x !== null) {
      let stat: Pinned<Stat> | null;
      try {
        const self = pinned(GenericPath.fromU8(letters("/")));
        stat = sysStat(self.asSlice());
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        stat = null;
      }
      const x2: [u64, u64] | null = stat !== null ? [stat.stDev, stat.stIno] : null;
      return x2 !== null && x2[0] === x[0] && x2[1] === x[1];
    }
  }
  return false;
}

function readPackageJsonFromDisk(
  manager: PackageManager,
  abs: Bytes,
  version: DependencyVersion,
  features: Features,
  resolver: Pinned<NewResolver>,
): Pinned<Package<u64>> | ThrownInstallErrorError {
  const body = pinned(objectPoolGet());
  try {
    const package_ = pinned(Package.default());
    // Borrow splitting: `manager.lockfile`, `manager`, and `manager.log` are
    // needed simultaneously; borrowck rejects the overlap on `&mut self`,
    // so split via raw pointer once here. `lockfile` and `log` are disjoint
    // fields of `PackageManager`, and `parse{,_with_json}` only reaches
    // `manager` through the `pm` argument. Through `pm` it never derefs `log`,
    // and it derefs `lockfile` only under `Features.workspaces`, which none
    // of the `features` that `getOrPut` passes has.
    //
    // `logMut()` reads the BACKREF `self.log: *mut Log` and returns the
    // disjoint CLI `Log` allocation (lifetime decoupled from `&self`); call it
    // safely *before* establishing `managerPtr` so `log` is derived from a
    // separate allocation and is unaffected by the `&mut *manager_ptr`
    // reborrows below.
    const log = logMut(manager);
    const managerPtr: PackageManager | null = manager;
    if (resolver.tag === TAG_Workspace) {
      const json = getResultUnwrap(managerPtr.workspacePackageJsonCache.getWithPath(log, abs, GetJSONOptions.default()));
      if (json instanceof ThrownInstallErrorError) return json;
      // `Expr` is `Copy`; take a raw pointer to `source` so the borrow on
      // `workspacePackageJsonCache` ends before `&mut *manager_ptr` is
      // formed for `parseWithJson`.
      const root = json.root;
      const source: Pinned<Source> | null = json.source;
      const lockfile: Lockfile | null = managerPtr.lockfile;
      const withJson = package_.parseWithJson(
        lockfile,
        managerPtr,
        log,
        source,
        root,
        new NewResolverAsResolverContext(resolver),
        features,
      );
      if (withJson instanceof ThrownInstallErrorError) return withJson;
    } else {
      body.node.value!.data.reset();
      const result = caught((): Pinned<File> => File.openat(fdCwd(), abs, RDONLY, 0), ThrownSysErrorError);
      if (!(result instanceof ThrownSysErrorError)) {
        using file = result;
        let x: usize;
        try {
          x = file.readToEndWithArrayList(body.node.value!.data.list, SizeHint.ProbablySmall);
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
        }
      } else {
        done3: {
          if (result instanceof ThrownSysErrorError) {
            const err = result.error;
            if (resolver.tag === TAG_Symlink && isLinkPath(resolver.folderPath)) {
              const errno = err.getErrno();
              if (errno === SystemErrno.ENOENT || errno === SystemErrno.ENOTDIR) {
                // Like in Yarn, the directory of a `link:<path>` doesn't need a package.json.
                const dir = pinned(GenericPath.fromU8(dirnameOrRoot(abs)));
                let holds: boolean;
                try {
                  holds = directoryExistsAt(fdCwd(), dir.asSlice());
                } catch (e) {
                  if (!(e instanceof ThrownSysErrorError)) throw e;
                  holds = false;
                }
                if (!holds) return new ThrownInstallErrorError({ kind: ErrorKind.Sys, value: SystemErrno.ENOENT });
                body.node.value!.data.list.addShort(0x7d7bn, 2);
                break done3;
              }
            }
          }
          if (!(result instanceof ThrownSysErrorError)) unreachable();
          const err = result.error;
          return new ThrownInstallErrorError(errorFromSysErrorError(err));
        }
      }
      const source = pinned(Source.initPathString(abs, body.node.value!.data.list.bytes()));
      const lockfile: Lockfile | null = managerPtr.lockfile;
      const parse = package_.parse_2(lockfile, managerPtr, log, source, resolver, features);
      if (parse instanceof ThrownInstallErrorError) return parse;
    }
    const existingId = manager.lockfile.getPackageId(package_.nameHash, version, package_.resolution);
    if (existingId !== null) {
      package_.meta.id = existingId;
      diffKeepResolutions(manager, existingId, package_);
      manager.lockfile.packages.name.room[existingId] = package_.name;
      manager.lockfile.packages.nameHash.room[existingId] = package_.nameHash;
      manager.lockfile.packages.resolution.room[existingId] = package_.resolution.copy();
      manager.lockfile.packages.dependencies.room[existingId] = package_.dependencies;
      manager.lockfile.packages.resolutions.room[existingId] = package_.resolutions;
      manager.lockfile.packages.meta.room[existingId] = package_.meta.copy();
      manager.lockfile.packages.bin.room[existingId] = package_.bin;
      manager.lockfile.packages.scripts.room[existingId] = package_.scripts;
      return new Package<u64>(
        manager.lockfile.packages.name.room[existingId],
        manager.lockfile.packages.nameHash.room[existingId],
        manager.lockfile.packages.resolution.room[existingId].copy(),
        manager.lockfile.packages.dependencies.room[existingId],
        manager.lockfile.packages.resolutions.room[existingId],
        manager.lockfile.packages.meta.room[existingId].copy(),
        manager.lockfile.packages.bin.room[existingId],
        manager.lockfile.packages.scripts.room[existingId],
      ).copy();
    }
    return manager.lockfile.appendPackage(package_);
  } finally {
    dropPoolGuardMutableString(body);
  }
}

export const enum GlobalOrRelativeKind {
  Global,
  Relative,
}
export type GlobalOrRelative =
  | { readonly kind: GlobalOrRelativeKind.Global; readonly value: Bytes }
  | { readonly kind: GlobalOrRelativeKind.Relative; readonly value: DependencyVersionTag };

/**
 * Reads the dependencies in the package.json of a `file:` or `workspace:` folder. This doesn't
 * resolve the folder. Errors in the file are reported when the folder is resolved.
 */
export function listedDependencies(
  tag: DependencyVersionTag,
  nonNormalizedPath: Bytes,
  manager: PackageManager,
): Pinned<ListedDependencies> | null {
  const paths = normalizePackageJsonPath({ kind: GlobalOrRelativeKind.Relative, value: tag }, nonNormalizedPath);
  if (paths === null) return null;
  const log = Log.init();
  // `bun add` in a workspace edits the copy in this cache before it writes the file.
  let e: ThrownInstallErrorError;
  const result2 = getResultUnwrap(manager.workspacePackageJsonCache.getWithPath(log, paths.abs.asSlice(), GetJSONOptions.default()));
  let entry: Pinned<MapEntry> | null;
  if (result2 instanceof ThrownInstallErrorError) {
    e = result2;
    entry = null;
  } else {
    entry = result2;
  }
  if (entry === null) return null;
  const source = pinned(entry.source.clone());
  const json = entry.root;
  const listed = pinned(ListedDependencies.default());
  // These features register no `npm:` alias, which would change how other rows are resolved.
  const parsed = listed.package_.parseWithJson(
    listed.lockfile,
    manager,
    log,
    source,
    json,
    new OnlyDependenciesAsResolverContext(),
    FEATURES_FOLDER,
  );
  const result3 = parsed instanceof ThrownInstallErrorError ? null : true;
  return result3 !== null ? listed : null;
}

export function getOrPut(
  globalOrRelative: GlobalOrRelative,
  version: DependencyVersion,
  nonNormalizedPath: Bytes,
  manager: PackageManager,
): FolderResolution {
  const paths = normalizePackageJsonPath(globalOrRelative, nonNormalizedPath);
  if (paths === null) return { kind: FolderResolutionKind.Err, value: { kind: ErrorKind.Sys, value: SystemErrno.ENAMETOOLONG } };
  // replace before getting hash
  toPortableInPlace(paths.abs.asMutSlice());
  toPortableInPlace(paths.rel.asMutSlice());
  const abs = paths.abs.asSlice();
  const rel = paths.rel.asSlice();
  // Must agree with the resolver picked for each variant below.
  const kind =
    globalOrRelative.kind === GlobalOrRelativeKind.Global ||
    (globalOrRelative.kind === GlobalOrRelativeKind.Relative && globalOrRelative.value === DependencyVersionTag.Symlink)
      ? Kind.Link
      : Kind.Folder;
  const key = Key.new(kind, abs);
  // Check first, compute, then insert, because read_package_json_from_disk
  // needs &mut manager. Compare the stored path, not just its hash: a
  // different path whose hash collides must not reuse this resolution. On a
  // collision, resolve fresh without caching so the first path's entry stays.
  const existing = manager.folders.get(key, autoHashContextCtxHash__folderResolverKey, autoHashContextCtxEql__folderResolverKey);
  if (existing !== null && isSame(existing.absPath, abs)) return existing.resolution;
  const hashCollision = existing !== null;
  let linkPath: Cow<Bytes, Pinned<Buf>>;
  let tag: u8;
  let folderPath: Bytes;
  let features: Features;
  matched: {
    switch (globalOrRelative.kind) {
      case GlobalOrRelativeKind.Global:
        tag = TAG_Symlink;
        folderPath = nonNormalizedPath;
        features = FEATURES_LINK;
        break;
      case GlobalOrRelativeKind.Relative:
        switch (globalOrRelative.value) {
          case DependencyVersionTag.Symlink:
            linkPath = linkPathForLockfile(rel);
            tag = TAG_Symlink;
            folderPath = cowDeref_U8s(linkPath);
            features = FEATURES_LINK;
            break matched;
          case DependencyVersionTag.Folder:
            if (isRootAboveProject(rel)) return { kind: FolderResolutionKind.Err, value: { kind: ErrorKind.MissingPackageJSON } };
            tag = TAG_Folder;
            folderPath = rel;
            features = FEATURES_FOLDER;
            break matched;
          case DependencyVersionTag.Workspace:
            tag = TAG_Workspace;
            folderPath = rel;
            features = FEATURES_WORKSPACE;
            break matched;
          default:
            unreachable();
        }
        unreachable();
    }
  }
  const resolver = pinned(new NewResolver(tag, folderPath));
  const result = readPackageJsonFromDisk(manager, abs, version, features, resolver);
  let stored: FolderResolution;
  let returned: FolderResolution;
  if (!(result instanceof ThrownInstallErrorError)) {
    const package_ = pinned(result.copy());
    stored = { kind: FolderResolutionKind.PackageId, value: package_.meta.id };
    returned = { kind: FolderResolutionKind.NewPackageId, value: package_.meta.id };
  } else if (
    result instanceof ThrownInstallErrorError &&
    result.error.kind === ErrorKind.Sys &&
    result.error.value === SystemErrno.ENOENT
  ) {
    stored = { kind: FolderResolutionKind.Err, value: { kind: ErrorKind.MissingPackageJSON } };
    returned = { kind: FolderResolutionKind.Err, value: { kind: ErrorKind.MissingPackageJSON } };
  } else {
    if (!(result instanceof ThrownInstallErrorError)) unreachable();
    const err = result.error;
    stored = { kind: FolderResolutionKind.Err, value: err };
    returned = { kind: FolderResolutionKind.Err, value: err };
  }
  if (!hashCollision) manager.folders.insert(key, new Entry(kept(abs), stored));
  return returned;
}
