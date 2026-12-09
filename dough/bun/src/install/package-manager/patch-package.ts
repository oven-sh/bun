"use on demand";
"use among threads";
import { Buf, concat, oneByte, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, endsWithText, isSame, isText, kept, startsWithText } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, holdsFor, orNull, unreachable } from "../../../rust/core.ts";
import { Formatter, displayed, formatted, isAsciiControl } from "../../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../../rust/highway.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { ToRef } from "../../../rust/pointers.ts";
import { Pulled, Vec, filled, mappedList, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { ch, letters, u64 } from "dough";
import { scriptsGetList } from "../../ahead.ts";
import type { EString } from "../../ast/e.ts";
import { DataKind, type Expr } from "../../ast/expr.ts";
import { Log, Source, toSource } from "../../ast/index.ts";
import { storeRefAsPtr } from "../../ast/nodes.ts";
import { PATH } from "../../bun-core/env-var.ts";
import {
  PathSep,
  escapeControlCharsFmt,
  escapeControlCharsFmt_BStr,
  escapeControlCharsFmt_RedactedBStr,
  escapeControlCharsMultilineFmt,
  forTerminal,
  quote,
  redactedFmt,
  redactedFmt_BStr,
} from "../../bun-core/fmt.ts";
import { crash, handleOom, handleOom2 } from "../../bun-core/global.ts";
import { Destination, enableColorFor, errGeneric, errSys, printTintedTo, printTo } from "../../bun-core/output.ts";
import { contains, hasPrefix, split, startsWithChar } from "../../bun-core/string/immutable.ts";
import {
  type Fd,
  FileKind,
  ISREG,
  MAX_PATH_BYTES,
  ZSTR_EMPTY,
  fdCwd,
  zBoxAsBytes,
  zBoxAsZstr,
  zBoxFromBytes,
  zStrToZbox,
} from "../../bun-core/util.ts";
import type { DynamicBitSet } from "../../collections/bit-set.ts";
import { identityContextCtxEql_U64, identityContextCtxHash_U64 } from "../../collections/identity-context.ts";
import { dropFileCopier, dropTmpfileZStrDir } from "../../common/members.ts";
import { ThrownSysErrorErrorAndTmpfileZStrDir, ThrownVecU8 } from "../../common/records.ts";
import { ownDrop, ownEql2, ownHash3 } from "../../common/traits.ts";
import { SystemErrno, ThrownSystemErrno } from "../../errno/linux-errno.ts";
import { NodeLinker } from "../../install-types/node-linker.ts";
import { behaviorIsBundled } from "../../install-types/resolver-hooks.ts";
import { Linker, Tag, binTargetEscapesPackageDir } from "../bin.ts";
import { dependencySplitNameAndMaybeVersion, withoutBuildTag } from "../dependency.ts";
import { ThrownInstallErrorError, errorFromSysErrorError, errorFromSystemErrno, errorName as installErrorErrorName } from "../error.ts";
import { bun_hash_tag } from "../index.ts";
import { buildWholeStore } from "../isolated-install.ts";
import { FileCopier } from "../isolated-install/file-copier.ts";
import { removeLink } from "../isolated-install/installer.ts";
import {
  type Store,
  fmtStorePath,
  multiArrayListEntryColumnsItemsDependencies,
  multiArrayListItemsNodeId,
  multiArrayListItemsPkgId,
  newIdFrom,
  newIdGet,
  newIdTryGet,
} from "../isolated-install/store.ts";
import { LoadResultKind, LoadStep, Lockfile, entryAsSlice, loadResultNodeLinker } from "../lockfile.ts";
import { Package, multiArrayListItemsName, multiArrayListItemsNameHash, multiArrayListItemsResolution } from "../lockfile/package.ts";
import type { List, Scripts } from "../lockfile/package/scripts.ts";
import { Options, packages } from "../lockfile/reachable.ts";
import { TreeIteratorNodeModules } from "../lockfile/tree.ts";
import { STAGING_PATH_PREFIX, renameStagingIntoPlace } from "../package-install.ts";
import { aliasIsSafeInstallTarget } from "../package-installer.ts";
import { logMut } from "../package-manager.ts";
import { editPatchedDependencies, removeEntry } from "./package-jsoneditor.ts";
import { computeCacheDirAndSubpath, getTemporaryDirectory, isPackageInCacheAt } from "./package-manager-directories.ts";
import { DO_WRITE_PACKAGE_JSON, LogLevel, PatchFeaturesKind, doRunScripts, enableFailEarly } from "./package-manager-options.ts";
import { downloadPinnedPackages } from "./populate-package-cache.ts";
import type { PackageManager } from "./process-dependency-list.ts";
import { type Callback, PatchTask, callbackApplyMut, hashPatch, parsePatchSource } from "../patch-install.ts";
import { entryKind } from "../prune.ts";
import { ThrownSysErrorErrorAndStr } from "../records.ts";
import {
  type ResolutionType,
  TAG_Folder,
  TAG_Npm,
  TAG_Root,
  TAG_Symlink,
  TAG_Workspace,
  appendWithoutUrlCredentials,
  tagCanEnqueueInstallTask,
} from "../resolution.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { exit } from "../../model/core.ts";
import { errorWriter, flush } from "../../model/core/output.ts";
import { fastRandom } from "../../model/core/util.ts";
import { borrow as sysDirBorrow } from "../../model/sys/dir.ts";
import { borrow as sysFileBorrow } from "../../model/sys/file.ts";
import { ThrownParsersErrorError, errorName as parsersErrorErrorName } from "../../parsers/error.ts";
import { parsedJsonParsePackageJson } from "../../parsers/json.ts";
import {
  ApplyErrorKind,
  ThrownApplyError,
  ThrownPatchErrorError,
  applyErrorFmt,
  errorName as patchErrorErrorName,
} from "../../patch/error.ts";
import { diffPostProcess, gitDiffPreprocessPaths, spawnGitDiff } from "../../patch/index.ts";
import {
  FileSystem as PathsFileSystem,
  ParentEqual,
  basename,
  dirname,
  dirnameOrRoot,
  isAbsolute,
  isParentOrEqual,
  withoutTrailingSep,
} from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { toPortable, toPortableInPlace } from "../../paths/portable.ts";
import { FileSystem as ResolverFileSystem } from "../../resolver/index.ts";
import { type SemverStringString, builderStringHash, stringSlice } from "../../semver/index.ts";
import { ThrownSpawnErrorError, errorName as spawnErrorErrorName } from "../../spawn/error.ts";
import { Dir, OpenDirOptions, fdMakeOpenPath, fdMakePath, rmdirat } from "../../sys/dir.ts";
import { SysErrorError, ThrownSysErrorError } from "../../sys/error.ts";
import { fdDeleteTree } from "../../sys/fd.ts";
import {
  CREAT,
  ExistsAtType,
  RDWR,
  RemoveOnDrop,
  TAG_mkdir,
  TRUNC,
  Tmpfile,
  directoryExistsAt,
  existingSpelling,
  exists as sysExists,
  existsAtType,
  existsZ,
  getFdPath,
  getcwdZ,
  iterateDir,
  lstat,
  mkdirRecursive,
  readlink,
  realpath,
  renameat,
  rmdir,
  symlink,
  unlink,
} from "../../sys/index.ts";
import { which } from "../../which/index.ts";

function stringHash(s: Bytes): u64 {
  return builderStringHash(s);
}

/** Writes the version half of a `name@version` patch key into `label`, clearing it first. */
function printResolutionLabel(label: Pinned<Buf>, resolution: Pinned<ResolutionType<u64>>, stringBuf: Bytes): Bytes {
  "use inline";
  label.length = 0;
  label.addText(formatted(f => resolution.fmt(stringBuf, PathSep.Posix).fmt(f)));
  return label.bytes();
}

/** Returns the `name@version` key that `patchedDependencies` uses for the package. */
function patchKeyOf(lockfile: Lockfile, pkg: Pinned<Package<u64>>): Buf {
  const stringBuf = lockfile.buffers.stringBytes.bytes();
  const key = pinned(new Buf());
  const formatter = new Formatter();
  pkg.resolution.fmt(stringBuf, PathSep.Posix).fmt(formatter);
  addAsUtf8(key, stringSlice(pkg.name, stringBuf));
  key.push(64);
  key.addText(formatter.text);
  return key.moved();
}

export class PatchCommitResult implements Value {
  constructor(
    readonly patchKey: Bytes,
    readonly patchfilePath: Bytes,
    readonly notInWorkspaceRoot: boolean,
    /**
     * The folder has no edits left, so this commit removes the package's existing patch.
     * `patchfilePath` is then the path of that patch as recorded in the lockfile.
     */
    readonly removesPatch: boolean,
  ) {}

  editPackageJson(manager: PackageManager, packageJson: Ref<Expr>): void {
    "use inline";
    if (this.removesPatch) {
      removeEntry(packageJson, letters("patchedDependencies"), this.patchKey);
      return;
    }
    editPatchedDependencies(manager, packageJson, this.patchKey, this.patchfilePath);
  }

  /**
   * Deletes the file of a removed patch. Call this once package.json and the lockfile no longer
   * refer to the file for this package.
   */
  deleteRemovedPatch(manager: PackageManager): void {
    if (!this.removesPatch || (manager.options.do_ & DO_WRITE_PACKAGE_JSON) !== DO_WRITE_PACKAGE_JSON) return;
    const path = pinned(GenericPath.fromU8(cowDeref_U8s(existingSpelling(fdCwd(), this.patchfilePath))));
    const lockfile = manager.lockfile;
    const real: Pinned<Buf> | null = orNull(() => resolveLinks(path.asSlice()), ThrownSysErrorError);
    const ownKey = stringHash(this.patchKey);
    let isShared: boolean = real !== null;
    if (isShared) {
      const all = lockfile.patchedDependencies.keys.all();
      const patchedDeps = lockfile.patchedDependencies.values.all();
      const count = Math.min(all.length, patchedDeps.length);
      let found: boolean = false;
      for (let i = 0; i < count; i++) {
        const other = existingSpelling(fdCwd(), lockfile.str(patchedDeps[i].path));
        if (all[i] !== ownKey) {
          const buf: Pinned<Buf> | null = orNull(() => resolveLinks(cowDeref_U8s(other)), ThrownSysErrorError);
          if (buf === null || real === null ? buf === null && real === null : isSame(buf.bytes(), real.bytes())) {
            found = true;
            break;
          }
        }
      }
      isShared = found;
    }
    let outcome: string;
    let why: string;
    if (isShared) {
      outcome = "kept";
      why = ", used by another package";
    } else {
      if (
        isFileOfTheProject(path.asSlice()) &&
        holdsFor(
          failureOf(() => unlink(path.asSlice()), ThrownSysErrorError),
          result => !(result instanceof ThrownSysErrorError),
        )
      ) {
        outcome = "deleted";
        why = "";
      } else {
        outcome = "did not delete";
        why = "";
      }
    }
    const p = forTerminal(this.patchKey);
    const p2 = this.patchfilePath;
    if (enableColorFor(Destination.Stdout)) {
      printTo(
        Destination.Stdout,
        `\nRemoved the patch for \u001b[1m${formatted(f => escapeControlCharsFmt_RedactedBStr(p, f))}\u001b[0m (${outcome} ${formatted(f => escapeControlCharsFmt_BStr(p2, f))}${why})\n`,
      );
    } else {
      printTo(
        Destination.Stdout,
        `\nRemoved the patch for ${formatted(f => escapeControlCharsFmt_RedactedBStr(p, f))} (${outcome} ${formatted(f => escapeControlCharsFmt_BStr(p2, f))}${why})\n`,
      );
    }
  }
}

/**
 * The file system changes of `bun patch --commit`. They are deferred until its install has passed
 * every check that can abort it.
 */
export class PendingCommit implements Value {
  constructor(
    public newPatch: NewPatch | null,
    /** A folder to delete so that the install creates the package there again. */
    public staleFolder: Pinned<Buf> | null,
  ) {}

  become(this: Pinned<PendingCommit>, other: PendingCommit): void {
    this.newPatch = other.newPatch;
    this.staleFolder = other.staleFolder;
  }

  static default(): PendingCommit {
    return new PendingCommit(null, null);
  }

  /**
   * The hash of the pending patch. An install hashes the patch files before it runs its checks,
   * when this one is not on disk yet.
   */
  patchHash(this: Pinned<PendingCommit>, nameAndVersionHash: u64): u64 | null {
    "use inline";
    const patch = this.newPatch;
    return patch !== null && patch.nameAndVersionHash === nameAndVersionHash ? hashPatch(patch.contents.bytes()) : null;
  }
}

class NewPatch implements Value {
  constructor(
    readonly nameAndVersionHash: u64,
    readonly path: Bytes,
    readonly contents: Pinned<Buf>,
  ) {}
}

/** Writes the pending patch file, if there is one, and returns its path. */
export function writePendingPatch(manager: PackageManager): Bytes | null | ThrownInstallErrorError {
  const patch = manager.pendingPatchCommit.newPatch;
  manager.pendingPatchCommit.newPatch = null;
  if (patch === null) return null;
  const patchesDir = dirnameOrRoot(zBoxAsBytes(patch.path));
  const result = failureOf(() => mkdirRecursive(patchesDir), ThrownSysErrorError);
  if (result instanceof ThrownSysErrorError) {
    errSys(result.error, "failed to make patches dir {f}", [displayed(quote(patchesDir))]);
    crash();
  }
  // write the patch contents to temp file then rename
  const tmpnameBuf = zeros(1024);
  let tempfileName: Bytes;
  try {
    tempfileName = PathsFileSystem.tmpname(letters("tmp"), tmpnameBuf, fastRandom());
  } catch (e) {
    if (!(e instanceof ThrownSystemErrno)) throw e;
    return new ThrownInstallErrorError(errorFromSystemErrno(e.error));
  }
  const tmpdir = getTemporaryDirectory(manager).handle;
  const flags = RDWR | CREAT | TRUNC;
  let moved: true | ThrownSysErrorErrorAndStr;
  try {
    let tmpfile: Tmpfile<Bytes, Pinned<Dir>>;
    try {
      const openDir = Tmpfile.openDir(tmpdir, tempfileName, flags, 436);
      const f = (tmp: Tmpfile<Bytes, Pinned<Dir>>): Tmpfile<Bytes, Pinned<Dir>> => {
        let tmpLives = true;
        try {
          sysFileBorrow(tmp.file.value).writeAll(patch.contents.bytes());
          tmpLives = false;
          return tmp;
        } finally {
          if (tmpLives) dropTmpfileZStrDir(tmp);
        }
      };
      tmpfile = f(openDir);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownSysErrorErrorAndStr([e.error, "failed to write patch to temp file"]);
    }
    const f = (tmp: Tmpfile<Bytes, Pinned<Dir>>): void => {
      let tmpLives = true;
      try {
        try {
          tmpLives = false;
          tmp.finishAt(fdCwd(), zBoxAsZstr(patch.path));
        } catch (e) {
          if (!(e instanceof ThrownSysErrorErrorAndTmpfileZStrDir)) throw e;
          const f = (given: [Pinned<SysErrorError>, Tmpfile<Bytes, Pinned<Dir>>]): [Pinned<SysErrorError>, string] => {
            const e = given[0];
            try {
              return [e, "failed renaming patch file to patches dir"];
            } finally {
              dropTmpfileZStrDir(given[1]);
            }
          };
          throw new ThrownSysErrorErrorAndStr(f(e.error));
        }
        return;
      } finally {
        if (tmpLives) dropTmpfileZStrDir(tmp);
      }
    };
    f(tmpfile);
    moved = true;
  } catch (e) {
    if (!(e instanceof ThrownSysErrorErrorAndStr)) throw e;
    moved = e;
  }
  if (moved instanceof ThrownSysErrorErrorAndStr) {
    const e = moved.error[0];
    const what = moved.error[1];
    errSys(e, what);
    crash();
  }
  return patch.path;
}

/**
 * Called right before the linker runs. The patch file has been written by then, so the edits in
 * the folder are not lost.
 */
export function removeStaleFolder(manager: PackageManager): void {
  const folder = manager.pendingPatchCommit.staleFolder;
  manager.pendingPatchCommit.staleFolder = null;
  if (folder !== null) failureOf(() => fdDeleteTree(fdCwd(), folder.bytes()), ThrownSysErrorError);
}

/**
 * Returns true if `path`, which comes from the repository's lockfile, is a regular file in the
 * project. A path that leaves the project through `..`, an absolute path or a symlink doesn't
 * qualify.
 */
function isFileOfTheProject(path: Bytes): boolean {
  if (binTargetEscapesPackageDir(path)) return false;
  const result = caught(() => lstat(path), ThrownSysErrorError);
  const project = caught((): Pinned<Buf> => resolveLinks(letters(".")), ThrownSysErrorError);
  const real = caught((): Pinned<Buf> => resolveLinks(path), ThrownSysErrorError);
  if (!(!(result instanceof ThrownSysErrorError) && !(project instanceof ThrownSysErrorError) && !(real instanceof ThrownSysErrorError)))
    return false;
  const stat = pinned(result.copy());
  return ISREG(stat.stMode) && isParentOrEqual(project.bytes(), real.bytes()) === ParentEqual.Parent;
}

/** The package that the argument of `bun patch` or `bun patch --commit` refers to. */
class Target implements Value {
  constructor(
    readonly pkg: Inline<Pinned<Package<u64>>>,
    /**
     * The folder as the user wrote it: relative to the project root unless it's absolute, with
     * symlinks unresolved.
     */
    readonly folder: Inline<Pinned<Buf>>,
    /** The package's other folders in the isolated store. It has one per set of resolved peers. */
    readonly otherFolders: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly notInWorkspaceRoot: boolean,
  ) {}
}

function resolveTarget(manager: PackageManager, lockfile: Lockfile, command: string): Target {
  const argument = manager.options.positionals[1];
  const workspaceNameHash = manager.workspaceNameHash;
  const workspacePackageId = manager.rootPackageId.get(lockfile, workspaceNameHash);
  // Every package except the ones that only ship inside another package's tarball.
  const base = Options.all(0);
  const installed = pinned(
    packages(
      lockfile,
      lockfile.buffers.resolutions.all(),
      new Options(base.root, base.dev, base.optional, base.peer, base.optionalPeer, /* bundled */ false, base.platform),
    ),
  );
  // The Windows-backslash arm intentionally uses `hasPrefix`, the posix arm `contains`.
  const isPath = contains(argument, letters("node_modules/"));
  let pkg: Pinned<Package<u64>>;
  let folder: Pinned<Buf>;
  let otherFolders: Pinned<Vec<Pinned<Buf>>>;
  if (isPath) {
    const folder2 = pinned(pathArgumentFromRoot(lockfile, workspacePackageId, argument));
    const [name, version]: [Pinned<Buf>, Pinned<Buf>] = readNameAndVersion(manager, folder2.bytes());
    const pkg2 = packageForFolder(lockfile, stringHash(name.bytes()), version.bytes());
    if (pkg2 instanceof ThrownFolderLookupError) {
      const err = pkg2.error;
      folderLookupError(err, command, folder2.bytes(), name.bytes(), version.bytes());
    }
    if (!installed.isSet(pkg2.meta.id)) crashBundled(name.bytes());
    pkg = pkg2.copy();
    folder = folder2;
    otherFolders = new Vec<Pinned<Buf>>();
  } else {
    const [pkgId, hoistedFolder]: [u32, Pinned<Buf>] = pkgInfoForNameAndVersion(lockfile, installed, argument);
    const [folder2, otherFolders2]: [Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>] = installedModuleFolder(
      manager,
      lockfile,
      pkgId,
      workspacePackageId,
      hoistedFolder,
    );
    const pkg2 = pinned(
      new Package<u64>(
        lockfile.packages.name.room[pkgId],
        lockfile.packages.nameHash.room[pkgId],
        lockfile.packages.resolution.room[pkgId].copy(),
        lockfile.packages.dependencies.room[pkgId],
        lockfile.packages.resolutions.room[pkgId],
        lockfile.packages.meta.room[pkgId].copy(),
        lockfile.packages.bin.room[pkgId],
        lockfile.packages.scripts.room[pkgId],
      ).copy(),
    );
    pkg = pkg2.copy();
    folder = folder2;
    otherFolders = otherFolders2;
  }
  if (!tagCanEnqueueInstallTask(pkg.resolution.tag)) {
    const p =
      pkg.resolution.tag === TAG_Folder ? "file: folder" : pkg.resolution.tag === TAG_Symlink ? "link: dependency" : "workspace package";
    const lockfileP = lockfile.str(pkg.name);
    printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: refusing to patch ${p} ${c.b}"${asUtf8(lockfileP)}"${c.r}\n`);
    printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} edit the folder directly\n`);
    crash();
  }
  toPortableInPlace(folder.bytes());
  return new Target(pkg.copy(), folder.moved(), otherFolders.moved(), /* notInWorkspaceRoot */ workspacePackageId !== 0);
}

function crashBundled(name: Bytes): never {
  printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: refusing to patch bundled dependency ${c.b}"${asUtf8(name)}"${c.r}\n`);
  printTintedTo(
    Destination.Stderr,
    c => `${c.blue}note${c.r}${c.d}:${c.r} patch the package that bundles it, and edit it in that package's node_modules\n`,
  );
  crash();
}

/**
 * A relative path from the user is relative to where the command was run, but the process has
 * since changed to the project root.
 */
function pathArgumentFromRoot(lockfile: Lockfile, workspacePackageId: u32, argument: Bytes): Buf {
  if (workspacePackageId !== 0 && !isAbsolute(argument)) {
    const workspace = multiArrayListItemsResolution(lockfile.packages)[workspacePackageId].workspace();
    const self = pinned(GenericPath.join([lockfile.str(workspace), argument]).intoPortable());
    const fromRoot = pinned(Buf.of(self.asSlice()));
    // The hoisted linker may have put the package in the root's node_modules only.
    if (sysExists(fromRoot.bytes()) || !sysExists(argument)) return fromRoot.moved();
  }
  return Buf.of(argument);
}

function readNameAndVersion(manager: PackageManager, folder: Bytes): [Pinned<Buf>, Pinned<Buf>] {
  const self = pinned(GenericPath.join([folder, letters("package.json")]));
  const packageJsonPath = self.asSlice();
  const s = caught((): Pinned<Source> => toSource(packageJsonPath, false), ThrownSysErrorError);
  if (s instanceof ThrownSysErrorError) {
    errSys(s.error, "failed to read {f}", [displayed(quote(packageJsonPath))]);
    crash();
  }
  const log = logMut(manager);
  const packageJson = parsedJsonParsePackageJson(s, log);
  if (packageJson instanceof ThrownParsersErrorError) {
    const err = packageJson.error;
    log.print(errorWriter());
    const p = parsersErrorErrorName(err);
    const p2 = s.path.prettyDir();
    printTintedTo(Destination.Stderr, c => `${c.r}${c.red}${p}${c.r} parsing package.json in ${c.b}"${asUtf8(p2)}"${c.r}\n`);
    crash();
  }
  const p = packageJson;
  const parsed = p;
  const stringProperty = (property: string): Pinned<Buf> => {
    const v = parsed.root.get(bytesNear(property));
    if (v !== null) {
      const data = v.data;
      if (data.kind === DataKind.EString) return Buf.of(storeRefAsPtr<Pinned<EString>>(data.value)!.data);
    }
    const p = s.path.text;
    printTintedTo(
      Destination.Stderr,
      c => `${c.r}${c.red}error${c.r}: invalid package.json, missing or invalid property "${property}": ${asUtf8(p)}${c.r}\n`,
    );
    crash();
  };
  return [stringProperty("name"), stringProperty("version")];
}

const enum FolderLookupError {
  NotInLockfile,
  /** The name matches git, tarball or folder packages, whose labels aren't versions. */
  NeedsLabel,
}

/**
 * Only an npm package's label is a version. A non-npm package only matches if it's the only
 * package with that name.
 */
export function packageForFolder(lockfile: Lockfile, nameHash: u64, version: Bytes): Pinned<Package<u64>> | ThrownFolderLookupError {
  const entry = lockfile.packageIndex.get(nameHash, identityContextCtxHash_U64, identityContextCtxEql_U64);
  if (entry === null) return new ThrownFolderLookupError(FolderLookupError.NotInLockfile);
  const strbuf = lockfile.buffers.stringBytes.bytes();
  const resolutionLabel = pinned(new Buf());
  let hasNpm: boolean = false;
  let hasOther: boolean = false;
  for (const id of entryAsSlice(entry)) {
    const pkg = pinned(
      new Package<u64>(
        lockfile.packages.name.room[id],
        lockfile.packages.nameHash.room[id],
        lockfile.packages.resolution.room[id].copy(),
        lockfile.packages.dependencies.room[id],
        lockfile.packages.resolutions.room[id],
        lockfile.packages.meta.room[id].copy(),
        lockfile.packages.bin.room[id],
        lockfile.packages.scripts.room[id],
      ).copy(),
    );
    if (pkg.resolution.tag !== TAG_Npm) {
      hasOther = true;
      continue;
    }
    hasNpm = true;
    const label = printResolutionLabel(resolutionLabel, pkg.resolution, strbuf);
    if (isSame(withoutBuildTag(label), withoutBuildTag(version))) return pkg.copy();
  }
  const x = entryAsSlice(entry);
  if (!hasNpm && hasOther && x.length === 1) {
    const id = x[0];
    return new Package<u64>(
      lockfile.packages.name.room[id],
      lockfile.packages.nameHash.room[id],
      lockfile.packages.resolution.room[id].copy(),
      lockfile.packages.dependencies.room[id],
      lockfile.packages.resolutions.room[id],
      lockfile.packages.meta.room[id].copy(),
      lockfile.packages.bin.room[id],
      lockfile.packages.scripts.room[id],
    ).copy();
  }
  if (hasOther) return new ThrownFolderLookupError(FolderLookupError.NeedsLabel);
  return new ThrownFolderLookupError(FolderLookupError.NotInLockfile);
}

function folderLookupError(err: FolderLookupError, command: string, folder: Bytes, name: Bytes, version: Bytes): never {
  if (err === FolderLookupError.NotInLockfile) {
    printTintedTo(
      Destination.Stderr,
      c =>
        `${c.r}${c.red}error${c.r}: cannot patch ${c.b}${asUtf8(folder)}${c.r}: ${c.b}${formatted(f => escapeControlCharsFmt_BStr(name, f))}@${formatted(f => escapeControlCharsFmt_BStr(version, f))}${c.r} not in lockfile\n`,
    );
    printTintedTo(
      Destination.Stderr,
      c =>
        `${c.blue}note${c.r}${c.d}:${c.r} if the edits changed "version" in its package.json, run ${c.b}${command} ${formatted(f => escapeControlCharsFmt_BStr(name, f))}@<version in the lockfile>${c.r} instead\n`,
    );
  } else {
    const p4 = name;
    printTintedTo(
      Destination.Stderr,
      c =>
        `${c.r}${c.red}error${c.r}: cannot patch ${c.b}${asUtf8(folder)}${c.r}: no npm package ${c.b}${formatted(f => escapeControlCharsFmt_BStr(name, f))}@${formatted(f => escapeControlCharsFmt_BStr(version, f))}${c.r} in lockfile. Other packages named ${c.b}${formatted(f => escapeControlCharsFmt_BStr(p4, f))}${c.r} have a git, tarball or folder label: run ${c.b}${command} <dependency>@<label>${c.r}\n`,
    );
  }
  crash();
}

/**
 * - Arg is the dir containing the package with changes OR name and version
 * - Get the patch file contents by running git diff on the temp dir and the original package dir
 * - Update "patchedDependencies" in package.json
 * - Run install to install newly patched pkg
 * - Once the install's checks have passed, it writes $PATCHES_DIR/$PKG_NAME_AND_VERSION.patch
 *
 * This function itself changes nothing in the project, because the install may still abort.
 */
export function doPatchCommit(manager: PackageManager, logLevel: LogLevel): PatchCommitResult | null | ThrownInstallErrorError {
  const lockfile = Lockfile.default();
  const log = logMut(manager);
  const loadResult = lockfile.loadFromCwd(manager, log, true);
  const linker = loadResultNodeLinker(loadResult, lockfile, manager.options.nodeLinker);
  switch (loadResult.kind) {
    case LoadResultKind.NotFound:
      errGeneric("Cannot find lockfile. Install packages with `<cyan>bun install<r>` before patching them.");
      crash();
    case LoadResultKind.Err: {
      const cause = loadResult.value;
      if (logLevel !== LogLevel.Silent) {
        const step = cause.step;
        let x: string;
        switch (step) {
          case LoadStep.OpenFile:
            x = "opening";
            break;
          case LoadStep.ParseFile:
            x = "parsing";
            break;
          case LoadStep.ReadFile:
            x = "reading";
            break;
          default:
            x = "migrating";
            break;
        }
        const p = installErrorErrorName(cause.value);
        if (enableColorFor(Destination.Stderr)) {
          printTo(Destination.Stderr, `\u001b[0m\u001b[31merror\u001b[0m ${x} lockfile:\u001b[0m ${p}\n\u001b[0m`);
        } else {
          printTo(Destination.Stderr, `error ${x} lockfile: ${p}\n`);
        }
        if (enableFailEarly(manager.options.enable)) {
          printTintedTo(Destination.Stderr, c => `${c.b}${c.red}failed to load lockfile${c.r}\n`);
        } else if (enableColorFor(Destination.Stderr)) {
          printTo(Destination.Stderr, "\u001b[1m\u001b[31mignoring lockfile\u001b[0m\n");
        } else {
          printTo(Destination.Stderr, "ignoring lockfile\n");
        }
        flush();
      }
      crash();
    }
    case LoadResultKind.Ok:
      break;
  }
  const target = pinned(resolveTarget(manager, lockfile, "bun patch --commit"));
  const pkg = pinned(target.pkg.copy());
  // `computeCacheDirAndSubpath` resolves `pkg.resolution`'s strings against `manager.lockfile`.
  manager.lockfile = lockfile;
  downloadIfNotCached(manager, pkg);
  const name = pinned(Buf.of(manager.lockfile.str(pkg.name)));
  const patchKey = pinned(patchKeyOf(manager.lockfile, pkg));
  using folderPathBuf = pinned(pathBufferPoolGet());
  const cacheResult = computeCacheDirAndSubpath(manager, name.bytes(), pkg.resolution, pkg.meta.integrity, folderPathBuf.buf, null);
  const { cacheDir, cacheDirSubpath } = cacheResult;
  const cachePath = pinned(cacheDirPath(cacheDir));
  const self = pinned(GenericPath.join([cachePath.bytes(), cacheDirSubpath]).intoPortable());
  const oldFolder = pinned(Buf.of(self.asSlice()));
  const newFolder = pinned(realFolder(manager.lockfile, cachePath.bytes(), target.folder.bytes(), false));
  makeBinsExecutable(manager.lockfile, pkg, cachePath.bytes(), cacheDirSubpath, newFolder.bytes());
  const patchfileContents = diffAgainstCache(oldFolder.bytes(), newFolder.bytes());
  if (patchfileContents === null) crash();
  if (patchfileContents.length === 0) {
    // Undoing every edit and committing is how a user removes a patch.
    const patched = manager.lockfile.patchedDependencies;
    const registered = patched.get_2(stringHash(patchKey.bytes()), ownHash3, ownEql2);
    if (registered !== null) {
      const patchfilePath = kept(manager.lockfile.str(registered.path));
      if (manager.options.dryRun) {
        const p = forTerminal(patchKey.bytes());
        const p2 = patchfilePath;
        printTintedTo(
          Destination.Stdout,
          c =>
            `${c.r}${c.d}dry run:${c.r} would remove the patch for ${c.b}${formatted(f => escapeControlCharsFmt_RedactedBStr(p, f))}${c.r} (${formatted(f => escapeControlCharsFmt_BStr(p2, f))})\n`,
        );
        flush();
        exit(0);
      }
      manager.pendingPatchCommit.staleFolder = copyAtLinkPosition(linker, newFolder);
      return new PatchCommitResult(patchKey.bytes(), patchfilePath, target.notInWorkspaceRoot, /* removesPatch */ true);
    }
    const p = oldFolder.bytes();
    const targetP = target.folder.bytes();
    printTintedTo(
      Destination.Stdout,
      c => `\n${c.r}No changes detected, comparing ${c.red}${asUtf8(p)}${c.r} to ${c.green}${asUtf8(targetP)}${c.r}\n`,
    );
    // Running `bun patch` from another directory prepares the folder that the workspace there
    // loads.
    if (target.otherFolders.length !== 0) {
      const p02 = name.bytes();
      printTintedTo(Destination.Stdout, c => `\n${c.b}${asUtf8(p02)}${c.r} has more than one folder. To commit another one, run:\n\n`);
    }
    for (const folder of target.otherFolders.all()) {
      const p02 = folder.bytes();
      printTintedTo(Destination.Stdout, c => `  ${c.cyan}bun patch --commit '${asUtf8(p02)}'${c.r}\n`);
    }
    flush();
    // The copy has no edits to keep, and it lacks the files that the package's scripts create.
    // Delete it so that the install creates the package again and runs its scripts.
    if (!manager.options.dryRun && hasTrustedScripts(manager, pkg, name.bytes(), newFolder.bytes()))
      manager.pendingPatchCommit.staleFolder = newFolder;
    return null;
  }
  // A "Binary files ... differ" line does not contain the change itself, so an install would skip
  // it with a warning.
  const iterator = split(patchfileContents.bytes(), letters("\n"));
  const all = pinned(new Vec<Bytes>());
  for (let line = iterator.iteratorNext(); line !== null; line = iterator.iteratorNext()) {
    if (!(startsWithText(line, "Binary files ") && endsWithText(line, " differ"))) continue;
    all.push(line);
  }
  const binaryFiles = all.all();
  if (binaryFiles.length > 0) {
    const p = target.folder.bytes();
    printTintedTo(
      Destination.Stderr,
      c => `${c.r}${c.red}error${c.r}: patches cannot contain binary file changes. found in ${c.b}${asUtf8(p)}${c.r}:\n`,
    );
    for (const line of binaryFiles) {
      printTo(Destination.Stderr, `  ${formatted(f => escapeControlCharsFmt_BStr(line, f))}\n`);
    }
    printTintedTo(Destination.Stderr, c => `${c.blue}note${c.r}${c.d}:${c.r} undo the changes to these files, then commit again\n`);
    crash();
  }
  // The file name is printed and committed to the repository, so a URL in the key loses its
  // credentials, as it does in the name of a store folder.
  const patchFilename = pinned(new Buf());
  appendWithoutUrlCredentials(patchFilename, patchKey.bytes());
  patchFilename.addShort(0x68637461702en, 6);
  const filename = pinned(escapePatchFilename(patchFilename.bytes()));
  // Try the patch before writing anything. A patch that does not apply would make every later
  // install fail.
  if (
    !patchApplies(
      cacheDir,
      cachePath.bytes(),
      cacheDirSubpath,
      newFolder.bytes(),
      Source.initPathString(filename.bytes(), patchfileContents.bytes()),
    )
  ) {
    const p = target.folder.bytes();
    printTintedTo(
      Destination.Stderr,
      c => `${c.blue}note${c.r}${c.d}:${c.r} no changes made to ${c.b}${asUtf8(p)}${c.r}, package.json or the lockfile\n`,
    );
    crash();
  }
  // Reaching `doPatchCommit` implies `Subcommand.PatchCommit`, which always
  // sets `patch_features = .commit` in `Options.load`.
  const patchFeatures = manager.options.patchFeatures;
  if (patchFeatures.kind !== PatchFeaturesKind.Commit) unreachable();
  const typedPatchesDir = patchFeatures.patchesDir;
  if (typedPatchesDir.length >= MAX_PATH_BYTES) {
    errSys(SysErrorError.fromCode(SystemErrno.ENAMETOOLONG, TAG_mkdir), "failed to make patches dir {f}", [
      displayed(quote(typedPatchesDir)),
    ]);
    crash();
  }
  // package.json is shared with other machines, so an absolute path to a directory inside the
  // project is written relative to the project root.
  let patchesDir: Pinned<GenericPath<Pinned<HeapBackend>>> = GenericPath.fromU8(typedPatchesDir).intoPortable();
  const project = toPortable(ResolverFileSystem.get().topLevelDir());
  if (isParentOrEqual(cowDeref_U8s(project), patchesDir.asSlice()) !== ParentEqual.Unrelated)
    patchesDir = GenericPath.relative(cowDeref_U8s(project), patchesDir.asSlice());
  const self2 = pinned(GenericPath.join([patchesDir.asSlice(), filename.bytes()]).intoPortable());
  const pathInPatchesDir = zStrToZbox(self2.asSlice());
  if (manager.options.dryRun) {
    const p = zBoxAsBytes(pathInPatchesDir);
    const p2 = forTerminal(patchKey.bytes());
    printTintedTo(
      Destination.Stdout,
      c =>
        `${c.r}${c.d}dry run:${c.r} would write ${formatted(f => escapeControlCharsFmt_BStr(p, f))} and add ${c.b}${formatted(f => escapeControlCharsFmt_RedactedBStr(p2, f))}${c.r} to patchedDependencies\n`,
    );
    flush();
    exit(0);
  }
  const patchfilePath = kept(zBoxAsBytes(pathInPatchesDir));
  manager.pendingPatchCommit.become(
    new PendingCommit(
      new NewPatch(stringHash(patchKey.bytes()), pathInPatchesDir, patchfileContents),
      copyAtLinkPosition(linker, newFolder),
    ),
  );
  return new PatchCommitResult(patchKey.bytes(), patchfilePath, target.notInWorkspaceRoot, /* removesPatch */ false);
}

/**
 * Returns `folder` if it is a copy that `bun patch` made where the isolated linker puts a symlink.
 * An install does not replace such a copy, so it has to be deleted first.
 */
function copyAtLinkPosition(linker: NodeLinker, folder: Pinned<Buf>): Pinned<Buf> | null {
  "use inline";
  return linker === NodeLinker.Isolated && isLinkPosition(folder.bytes()) ? folder : null;
}

/**
 * Applies the patch to a scratch copy of the package, the way an install would. On failure, prints
 * an error and returns `false`.
 */
function patchApplies(cacheDir: Fd, cachePath: Bytes, cacheDirSubpath: Bytes, folder: Bytes, patch: Pinned<Source>): boolean {
  const log = Log.init();
  const patchfile = parsePatchSource(patch, log);
  log.print(errorWriter());
  // An install only warns about the sections it skips, because older versions of Bun wrote patch
  // files that have them. A new patch must not have any.
  if (!(patchfile !== null && patchfile.skipped.length === 0)) return false;
  using scratch = RemoveOnDrop.new<Pinned<GenericPath<Pinned<HeapBackend>>>, Fd>(fdCwd(), tempSibling(folder), true);
  let result: true | ThrownInstallErrorError;
  {
    const scratchName = scratch.name;
    result = copyCacheEntry(cacheDir, cachePath, cacheDirSubpath, (scratchName !== null ? scratchName.asSlice() : null)!);
  }
  if (result instanceof ThrownInstallErrorError) {
    const p = installErrorErrorName(result.error);
    printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: failed to copy package to test the patch: ${p}\n`);
    return false;
  }
  let kept: Pinned<Dir> | null = null;
  let applied: true | ThrownApplyError;
  try {
    try {
      let dir: Pinned<Dir>;
      try {
        const made = Dir.cwd();
        kept = made;
        const scratchName = scratch.name;
        dir = made.openDir((scratchName !== null ? scratchName.asSlice() : null)!, OpenDirOptions.default());
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownApplyError({ kind: ApplyErrorKind.Sys, value: e.error });
      }
      const f = (dir: Pinned<Dir>): void => {
        try {
          patchfile.withApply(dir.fd);
          return;
        } finally {
          dir.drop();
        }
      };
      f(dir);
      applied = true;
    } catch (e) {
      if (!(e instanceof ThrownApplyError)) throw e;
      applied = e;
    }
  } finally {
    if (kept !== null) kept.drop();
  }
  if (applied instanceof ThrownApplyError) {
    const e = applied.error;
    printTintedTo(
      Destination.Stderr,
      c => `${c.r}${c.red}error${c.r}: failed to apply the patch file: ${formatted(f => applyErrorFmt(e, f))}\n`,
    );
    return false;
  }
  return true;
}

/**
 * Returns `null` after printing an error. Calling `Global.crash()` in here would skip
 * `HiddenFromDiff`'s drop.
 */
function diffAgainstCache(oldFolder: Bytes, newFolder: Bytes): Pinned<Buf> | null {
  const cwdbuf = pinned(pathBufferPoolGet());
  try {
    const fd = caught(() => getcwdZ(cwdbuf.buf), ThrownSysErrorError);
    if (fd instanceof ThrownSysErrorError) {
      const e = fd.error;
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}: could not get the path of the current directory: ${displayed(e)}${c.r}\n`,
      );
      return null;
    }
    const git = which(PATH.get() ?? NOTHING, fd, letters("git"));
    if (git === null) {
      printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: git must be installed to use \`bun patch --commit\` ${c.r}\n`);
      return null;
    }
    const hidden = caught((): Pinned<HiddenFromDiff> => HiddenFromDiff.new(oldFolder, newFolder), ThrownSysErrorError);
    if (hidden instanceof ThrownSysErrorError) {
      errSys(hidden.error, "failed to prepare <b>{s}<r> for the diff", [asUtf8(newFolder)]);
      return null;
    }
    try {
      using symlinksDir = RemoveOnDrop.new<Pinned<GenericPath<Pinned<HeapBackend>>>, Fd>(
        fdCwd(),
        tempPathIn(letters("node_modules")),
        true,
      );
      // The `./` that `fromCwd` adds puts a `/./` in the folder prefixes that are stripped from the
      // diff afterwards, which no path inside the package can match.
      let old: Pinned<Buf> | ThrownSysErrorError;
      try {
        const symlinksDirName = symlinksDir.name;
        old = gitDiffPath(fd, oldFolder, (symlinksDirName !== null ? symlinksDirName.asSlice() : null)!, letters("old"));
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        old = e;
      }
      let new_: Pinned<Buf> | ThrownSysErrorError;
      try {
        const symlinksDirName = symlinksDir.name;
        new_ = gitDiffPath(fd, newFolder, (symlinksDirName !== null ? symlinksDirName.asSlice() : null)!, letters("new"));
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        new_ = e;
      }
      if (!(!(old instanceof ThrownSysErrorError) && !(new_ instanceof ThrownSysErrorError))) {
        if (!(old instanceof ThrownSysErrorError || new_ instanceof ThrownSysErrorError)) unreachable();
        errSys(
          old instanceof ThrownSysErrorError ? old.error : new_ instanceof ThrownSysErrorError ? new_.error : unreachable(),
          "failed to create the diff",
        );
        return null;
      }
      const paths = gitDiffPreprocessPaths(old.bytes(), new_.bytes());
      const spawned = caught(() => spawnGitDiff(paths[0].bytes(), paths[1].bytes(), fd, git.asSlice()), ThrownSpawnErrorError);
      if (spawned instanceof ThrownSpawnErrorError) {
        const p = spawnErrorErrorName(spawned.error);
        printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: failed to create the diff: ${p}${c.r}\n`);
        return null;
      }
      if (spawned instanceof ThrownSysErrorError) {
        if (!(spawned instanceof ThrownSysErrorError)) unreachable();
        const e = spawned.error;
        printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: failed to create the diff: ${displayed(e)}${c.r}\n`);
        return null;
      }
      const postProcess = diffPostProcess(spawned, paths[0].bytes(), paths[1].bytes());
      if (postProcess instanceof ThrownPatchErrorError) {
        const p = patchErrorErrorName(postProcess.error);
        printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: failed to create the diff: ${p}${c.r}\n`);
        return null;
      }
      if (!(postProcess instanceof ThrownVecU8)) return postProcess;
      if (!(postProcess instanceof ThrownVecU8)) unreachable();
      const stderr = postProcess.error;
      if (stderr.length > 0x100) {
        const more = stderr.length - 0x100;
        stderr.truncate(0x100);
        stderr.addShort(0x28202e2e2en, 5);
        stderr.addDigits(more);
        stderr.addText(" more bytes)");
      }
      const p = stderr.bytes();
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}: failed to create the diff: ${formatted(f => escapeControlCharsMultilineFmt(p, f))}${c.r}\n`,
      );
      return null;
    } finally {
      hidden.dropSelf();
    }
  } finally {
    cwdbuf.drop();
  }
  unreachable();
}

const ITERATE: OpenDirOptions = new OpenDirOptions(false);

/**
 * `git diff --no-index` doesn't accept a pathspec, so everything in the folder that isn't part of
 * the package is moved next to it until this is dropped.
 */
class HiddenFromDiff implements Value {
  constructor(
    readonly folder: Inline<Pinned<Dir>>,
    readonly stash: Inline<Pinned<Dir>>,
    readonly stashPath: Inline<Pinned<GenericPath<Pinned<HeapBackend>>>>,
  ) {}

  moved(): HiddenFromDiff {
    return new HiddenFromDiff(this.folder.moved(), this.stash.moved(), this.stashPath.moved());
  }

  dropSelf(this: Pinned<HiddenFromDiff>): void {
    this.dropDrop();
    this.folder.drop();
    this.stash.drop();
  }

  static new(cacheEntry: Bytes, folderPath: Bytes): HiddenFromDiff {
    const made = Dir.cwd();
    let folder: Pinned<Dir>;
    try {
      folder = made.openDir(folderPath, ITERATE);
    } finally {
      made.drop();
    }
    let xLives = true;
    try {
      const stashPath = pinned(tempSibling(folderPath));
      fdMakePath(fdCwd(), stashPath.asSlice());
      xLives = false;
      const cwd2 = Dir.cwd();
      let hidden: Pinned<HiddenFromDiff>;
      try {
        hidden = new HiddenFromDiff(folder.moved(), cwd2.openDir(stashPath.asSlice(), ITERATE).moved(), stashPath.moved());
      } finally {
        cwd2.drop();
      }
      let x2Lives = true;
      try {
        hidden.hide(cacheEntry);
        x2Lives = false;
        return hidden.moved();
      } finally {
        if (x2Lives) hidden.dropSelf();
      }
    } finally {
      if (xLives) folder.drop();
    }
  }

  hide(this: Pinned<HiddenFromDiff>, cacheEntry: Bytes): void {
    // bun.lock does not record the hash, so the names come from the folder.
    const iter = pinned(iterateDir(this.folder.fd));
    for (let entry = iter.next(); entry !== null; entry = iter.next()) {
      if (entry.kind !== FileKind.Directory && hasPrefix(entry.name, bun_hash_tag)) {
        const name = entry.name;
        renameat<Fd, Fd>(this.folder.fd, name, this.stash.fd, name);
      }
    }
    const result = caught(() => this.folder.openDir(letters("node_modules"), ITERATE), ThrownSysErrorError);
    if (!!(result instanceof ThrownSysErrorError)) return;
    using nested = result;
    // The bundled dependencies, which are part of the package.
    let kept: Pinned<Dir> | null = null;
    let bundled: Pinned<Dir> | null;
    try {
      let dir: Pinned<Dir> | ThrownSysErrorError;
      try {
        const made = Dir.cwd();
        kept = made;
        const self = pinned(GenericPath.join([cacheEntry, letters("node_modules")]));
        dir = made.openDir(self.asSlice(), OpenDirOptions.default());
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        dir = e;
      }
      if (!(dir instanceof ThrownSysErrorError)) {
        bundled = dir;
      } else {
        if (dir instanceof ThrownSysErrorError && dir.error.getErrno() === SystemErrno.ENOENT) {
          bundled = null;
        } else {
          if (!(dir instanceof ThrownSysErrorError)) unreachable();
          throw new ThrownSysErrorError(dir.error);
        }
      }
    } finally {
      if (kept !== null) kept.drop();
    }
    try {
      using stash = this.stash.makeOpenPath(letters("node_modules"), OpenDirOptions.default());
      moveEntriesAbsentFrom(nested, bundled, stash, true);
      return;
    } finally {
      if (bundled !== null) bundled.drop();
    }
    unreachable();
  }

  restore(this: Pinned<HiddenFromDiff>): void {
    const result = caught(() => this.stash.openDir(letters("node_modules"), ITERATE), ThrownSysErrorError);
    if (!(result instanceof ThrownSysErrorError)) {
      using stash = result;
      using nested = this.folder.makeOpenPath(letters("node_modules"), OpenDirOptions.default());
      moveEntriesAbsentFrom(stash, nested, nested, true);
    }
    moveEntriesAbsentFrom(this.stash, this.folder, this.folder, false);
  }

  dropDrop(this: Pinned<HiddenFromDiff>): void {
    const result = failureOf(() => this.restore(), ThrownSysErrorError);
    if (!(result instanceof ThrownSysErrorError)) {
      failureOf(() => fdDeleteTree(fdCwd(), this.stashPath.asSlice()), ThrownSysErrorError);
      return;
    }
    const e = result.error;
    const p = this.stashPath.asSlice();
    printTintedTo(
      Destination.Stderr,
      c => `${c.yellow}warn${c.r}${c.d}:${c.r} failed to move ${asUtf8(p)} back into package folder: ${displayed(e)}\n`,
    );
    flush();
  }
}

/** `@scope` and `.bin` contain entries from several packages, so they're merged one level down. */
function isPackageGroup(name: Bytes): boolean {
  "use inline";
  return startsWithChar(name, ch("@")) || isText(name, ".bin");
}

/**
 * Moves the entries of `from` that aren't in `reference` into `to`. With `null`, moves all of
 * them.
 */
function moveEntriesAbsentFrom(from: Pinned<Dir>, reference: Pinned<Dir> | null, to: Pinned<Dir>, mergeGroups: boolean): void {
  const iter = pinned(iterateDir(from.fd));
  for (let entry = iter.next(); entry !== null; entry = iter.next()) {
    const name = entry.name;
    if (reference === null) {
      renameat<Fd, Fd>(from.fd, name, to.fd, name);
      continue;
    }
    const result = caught(() => existsAtType(reference.fd, name), ThrownSysErrorError);
    if (result instanceof ThrownSysErrorError && result.error.getErrno() === SystemErrno.ENOENT) {
      renameat<Fd, Fd>(from.fd, name, to.fd, name);
    } else {
      if (result instanceof ThrownSysErrorError) throw new ThrownSysErrorError(result.error);
      if (result === ExistsAtType.Directory && mergeGroups && isPackageGroup(name)) {
        using fromGroup = from.openDir(name, ITERATE);
        using referenceGroup = reference.openDir(name, OpenDirOptions.default());
        using toGroup = to.makeOpenPath(name, OpenDirOptions.default());
        moveEntriesAbsentFrom(fromGroup, referenceGroup, toGroup, false);
      }
    }
  }
}

/**
 * The characters `:?*"<>|` are reserved on NTFS. They're escaped on every OS, so that `patches/`
 * can be checked out on Windows.
 */
function escapePatchFilename(name: Bytes): Buf {
  const escaped = pinned(new Buf(name.length));
  for (const c of name) {
    let replacement: Bytes;
    switch (c) {
      case ch("/"):
        replacement = letters("%2F");
        break;
      case ch("\\"):
        replacement = letters("%5c");
        break;
      case ch(" "):
        replacement = letters("%20");
        break;
      case 10:
        replacement = letters("%0A");
        break;
      case 13:
        replacement = letters("%0D");
        break;
      case 9:
        replacement = letters("%09");
        break;
      case ch(":"):
        replacement = letters("%3A");
        break;
      case ch("?"):
        replacement = letters("%3F");
        break;
      case ch("*"):
        replacement = letters("%2A");
        break;
      case ch('"'):
        replacement = letters("%22");
        break;
      case ch("<"):
        replacement = letters("%3C");
        break;
      case ch(">"):
        replacement = letters("%3E");
        break;
      case ch("|"):
        replacement = letters("%7C");
        break;
      default:
        replacement = oneByte(c);
    }
    escaped.add(replacement);
  }
  return escaped.moved();
}

/**
 * 1. Arg is either:
 *   - name and possibly version (e.g. "is-even" or "is-even@1.0.0")
 *   - path to package in node_modules
 * 2. Calculate cache dir for package
 * 3. Overwrite the input package with the one from the cache (cuz it could be hardlinked)
 * 4. Print to user
 */
export function preparePatch(manager: PackageManager): true | ThrownInstallErrorError {
  // Moved out so that `resolveTarget` can borrow it next to `&mut PackageManager`.
  const lockfile = manager.lockfile;
  manager.lockfile = Lockfile.default();
  const target = pinned(resolveTarget(manager, lockfile, "bun patch"));
  manager.lockfile = lockfile;
  const pkg = pinned(target.pkg.copy());
  const pkgName = pinned(Buf.of(manager.lockfile.str(pkg.name)));
  if (manager.options.dryRun) {
    const p = target.folder.bytes();
    const pkgNameP = pkgName.bytes();
    printTintedTo(
      Destination.Stdout,
      c => `\n${c.r}${c.d}dry run:${c.r} would replace ${asUtf8(p)} with a copy of ${c.b}${asUtf8(pkgNameP)}${c.r} to edit\n`,
    );
    return true;
  }
  // A package that is patched already starts from its patched copy.
  const patchKeyHash = stringHash(patchKeyOf(manager.lockfile, pkg).bytes());
  const patchedDep = manager.lockfile.patchedDependencies.get_2(patchKeyHash, ownHash3, ownEql2);
  const existingPatchfileHash = patchedDep !== null ? patchedDep.patchfileHash() : null;
  downloadIfNotCached(manager, pkg);
  if (existingPatchfileHash !== null) {
    const result = applyPatchIfNotCached(manager, pkg.meta.id, existingPatchfileHash, patchKeyHash);
    if (result instanceof ThrownInstallErrorError) return result;
  }
  using folderPathBuf = pinned(pathBufferPoolGet());
  const cacheResult = computeCacheDirAndSubpath(
    manager,
    pkgName.bytes(),
    pkg.resolution,
    pkg.meta.integrity,
    folderPathBuf.buf,
    existingPatchfileHash,
  );
  const cachePath = pinned(cacheDirPath(cacheResult.cacheDir));
  const folder = pinned(realFolder(manager.lockfile, cachePath.bytes(), target.folder.bytes(), true));
  // The folder is only missing for a package in the global store that no package.json in the
  // project depends on directly.
  const isLoaded = sysExists(folder.bytes());
  makeBinsExecutable(manager.lockfile, pkg, cachePath.bytes(), cacheResult.cacheDirSubpath, folder.bytes());
  // The package may be installed using the hard link method,
  // meaning that changes to the folder will also change the package in the cache.
  //
  // So we will overwrite the folder by directly copying the package in cache into it
  const result = replaceWithCacheCopy(cacheResult.cacheDir, cachePath.bytes(), cacheResult.cacheDirSubpath, folder.bytes());
  if (result instanceof ThrownInstallErrorError) {
    const p = installErrorErrorName(result.error);
    printTintedTo(
      Destination.Stderr,
      c => `${c.r}${c.red}error${c.r}: could not overwrite the package folder in node_modules: ${p}\n${c.r}`,
    );
    crash();
  }
  let shownFolder: Bytes;
  if (target.notInWorkspaceRoot) {
    const self = pinned(GenericPath.join([ResolverFileSystem.get().topLevelDir(), target.folder.bytes()]).intoPortable());
    shownFolder = self.asSlice();
  } else {
    shownFolder = target.folder.bytes();
  }
  const p = pkgName.bytes();
  const p2 = shownFolder;
  printTintedTo(
    Destination.Stdout,
    c => `\nTo patch ${c.b}${asUtf8(p)}${c.r}, edit the following folder:\n\n  ${c.cyan}${asUtf8(p2)}${c.r}\n`,
  );
  const p02 = shownFolder;
  printTintedTo(
    Destination.Stdout,
    c => `\nOnce you're done with your changes, run:\n\n  ${c.cyan}bun patch --commit '${asUtf8(p02)}'${c.r}\n`,
  );
  if (!isLoaded) {
    const p03 = pkgName.bytes();
    printTintedTo(
      Destination.Stdout,
      c =>
        `\nDependents of ${c.b}${asUtf8(p03)}${c.r} load it from the global store and will not see changes until ${c.cyan}bun patch --commit${c.r}.\n`,
    );
  }
  if (hasTrustedScripts(manager, pkg, pkgName.bytes(), folder.bytes())) {
    const p03 = pkgName.bytes();
    printTintedTo(
      Destination.Stdout,
      c => `\nInstall scripts of ${c.b}${asUtf8(p03)}${c.r} have not run on this copy. They run on ${c.cyan}bun patch --commit${c.r}.\n`,
    );
  }
  return true;
}

/**
 * Returns true if an install runs lifecycle scripts for this package. The files they created are
 * lost when `bun patch` replaces the folder with a copy from the cache.
 */
function hasTrustedScripts(manager: PackageManager, pkg: Pinned<Package<u64>>, name: Bytes, folder: Bytes): boolean {
  if (!doRunScripts(manager.options.do_) || !manager.lockfile.hasTrustedDependency(manager.options, name, name, pkg.resolution))
    return false;
  // bun.lock does not record a dependency's scripts, so they are read from its package.json.
  const scripts: Gc<Ref<Scripts>> = new Ref<Scripts>(pkg.scripts);
  let list: Pinned<List> | null | ThrownInstallErrorError;
  const room = Log.init();
  list = scriptsGetList(new ToRef<Scripts>(scripts), room, folder, name, pkg.resolution, true);
  if (!(list instanceof ThrownInstallErrorError) && list !== null) {
    if (list.total > 0) return true;
  }
  return false;
}

/**
 * A package can be installed but no longer cached, for example after `bun pm cache rm` or on a CI
 * that only preserves node_modules.
 */
function downloadIfNotCached(manager: PackageManager, pkg: Pinned<Package<u64>>): void {
  const name = pinned(Buf.of(manager.lockfile.str(pkg.name)));
  const folderPathBuf = pinned(pathBufferPoolGet());
  let holds: boolean;
  try {
    const entry = computeCacheDirAndSubpath(manager, name.bytes(), pkg.resolution, pkg.meta.integrity, folderPathBuf.buf, null);
    holds = isPackageInCacheAt(entry.cacheDir, entry.cacheDirSubpath, pkg.resolution.tag);
  } finally {
    folderPathBuf.drop();
  }
  if (holds) return;
  let pinnedPackages = downloadPinnedPackages(manager, pkg.meta.id, false) instanceof ThrownInstallErrorError;
  if (!pinnedPackages) {
    const folderPathBuf2 = pinned(pathBufferPoolGet());
    let holds: boolean;
    try {
      const entry = computeCacheDirAndSubpath(manager, name.bytes(), pkg.resolution, pkg.meta.integrity, folderPathBuf2.buf, null);
      holds = isPackageInCacheAt(entry.cacheDir, entry.cacheDirSubpath, pkg.resolution.tag);
    } finally {
      folderPathBuf2.drop();
    }
    pinnedPackages = !holds;
  }
  if (pinnedPackages) {
    logMut(manager).print(errorWriter());
    const p = name.bytes();
    printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: ${c.b}${asUtf8(p)}${c.r} not in cache, re-download failed\n`);
    crash();
  }
}

/**
 * Makes the package's `bin` targets executable in its cache entry. An install does that in
 * node_modules, which only reaches the cache entry if the files are hardlinks.
 */
function makeBinsExecutable(lockfile: Lockfile, pkg: Pinned<Package<u64>>, cachePath: Bytes, cacheDirSubpath: Bytes, folder: Bytes): void {
  if (pkg.bin.tag === Tag.None) return;
  // `bin::Linker` sets the mode of the files it links to. The links themselves are not needed, so
  // they go in a temporary folder.
  using links = RemoveOnDrop.new<Pinned<GenericPath<Pinned<HeapBackend>>>, Fd>(fdCwd(), tempSibling(folder), true);
  const name = links.name;
  const room = pinned(
    new Linker(
      pkg.bin,
      /* targetNodeModulesPath */ cachePath,
      /* targetPackageName */ cacheDirSubpath,
      /* seen */ null,
      /* nodeModulesPath */ (name !== null ? name.asSlice() : null)!,
      /* packageName */ cacheDirSubpath,
      /* globalBinPath */ ZSTR_EMPTY,
      /* stringBuf */ lockfile.buffers.stringBytes.bytes(),
      /* externStringBuf */ lockfile.buffers.externStrings.all(),
      /* isBehindLink */ false,
      /* err */ null,
      /* skippedDueToMissingBin */ false,
    ),
  );
  room.link(false);
}

/**
 * The patched package's cache entry can be missing, because an install that finds the patched
 * package in node_modules does not create the entry again.
 */
function applyPatchIfNotCached(manager: PackageManager, pkgId: u32, patchfileHash: u64, patchKeyHash: u64): true | ThrownInstallErrorError {
  const task = PatchTask.newApplyPatchHash(manager, pkgId, patchfileHash, patchKeyHash);
  const ref = new Ref<Callback>(task.callback);
  const apply = callbackApplyMut(ref);
  task.callback = ref.value;
  const patchedEntry = zBoxAsZstr(apply.cacheDirSubpath);
  let holds: boolean;
  try {
    holds = directoryExistsAt(apply.cacheDir, patchedEntry);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    holds = false;
  }
  if (holds) return true;
  task.getApply();
  handleOom2(true);
  const runFromMainThread = task.runFromMainThread(manager, manager.options.logLevel);
  if (runFromMainThread instanceof ThrownInstallErrorError) return runFromMainThread;
  const ref2 = new Ref<Callback>(task.callback);
  const mut = callbackApplyMut(ref2);
  task.callback = ref2.value;
  if (mut.logger.hasErrors()) crash();
  return true;
}

function cacheDirPath(cacheDir: Fd): Buf {
  const buf = pinned(pathBufferPoolGet());
  try {
    const path = caught(() => getFdPath(cacheDir, buf.buf), ThrownSysErrorError);
    if (!(path instanceof ThrownSysErrorError)) return Buf.of(path);
    errSys(path.error, "failed to read from cache");
    crash();
  } finally {
    buf.drop();
  }
  unreachable();
}

/**
 * Returns `path` with every symlink resolved. The part that doesn't exist yet is appended
 * unchanged.
 */
function resolveLinks(path: Bytes): Buf {
  const path2 = withoutTrailingSep(path);
  const buf = pinned(pathBufferPoolGet());
  try {
    let existing = path2;
    for (;;) {
      const existingZ = zBoxFromBytes(existing.length === 0 ? letters(".") : existing);
      const real = caught(() => realpath(zBoxAsZstr(existingZ), buf.buf), ThrownSysErrorError);
      if (!(real instanceof ThrownSysErrorError)) {
        const self = pinned(GenericPath.join([real, cut(path2, existing.length)]));
        return Buf.of(self.asSlice());
      }
      if (real instanceof ThrownSysErrorError) {
        const e = real.error;
        if (e.getErrno() === SystemErrno.ENOENT) {
          const parent = dirnameOrRoot(existing);
          if (parent.length === existing.length) throw new ThrownSysErrorError(e);
          existing = parent;
          continue;
        }
      }
      if (!(real instanceof ThrownSysErrorError)) unreachable();
      throw new ThrownSysErrorError(real.error);
    }
  } finally {
    buf.drop();
  }
}

/** Returns true if `real`, which has its symlinks resolved, is inside the shared global store. */
function isInGlobalStore(cachePath: Bytes, real: Bytes): boolean {
  return isParentOrEqual(cachePath, real) !== ParentEqual.Unrelated;
}

/**
 * Returns the part of `folder` before its first `node_modules`. A `..` can lead out of one again,
 * so it is applied first.
 */
function outermostPackage(folder: Bytes): Buf {
  const self = pinned(GenericPath.join([folder]).intoPortable());
  const folder2 = self.asSlice();
  let start: usize = 0;
  const iterator = split(folder2, letters("/"));
  for (let name = iterator.iteratorNext(); name !== null; name = iterator.iteratorNext()) {
    if (isText(name, "node_modules")) return Buf.of(cut(folder2, 0, start));
    start += name.length + 1;
  }
  return Buf.of(folder2);
}

/**
 * Returns true if `real`, which has its symlinks resolved, is inside `subfolder` of the package
 * that `folder` starts in, of the root or of a workspace.
 */
function isInProject(lockfile: Lockfile, folder: Bytes, subfolder: Bytes, real: Bytes): boolean {
  const all = lockfile.workspacePaths.getValues<[u64], Vec<SemverStringString>, [u64]>();
  const buffer = pinned(outermostPackage(folder));
  const bytess: Lasting<Bytes[]> = [buffer.bytes(), NOTHING];
  let found: boolean = false;
  outer: {
    for (const item of bytess) {
      let result: Pinned<Buf> | ThrownSysErrorError;
      try {
        const self = pinned(GenericPath.join([item, subfolder]));
        result = resolveLinks(self.asSlice());
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
      if (!(result instanceof ThrownSysErrorError) && isParentOrEqual(result.bytes(), real) === ParentEqual.Parent) {
        found = true;
        break outer;
      }
    }
    for (const item of all) {
      const package_ = lockfile.str(item);
      let result: Pinned<Buf> | ThrownSysErrorError;
      try {
        const self = pinned(GenericPath.join([package_, subfolder]));
        result = resolveLinks(self.asSlice());
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
      if (!(result instanceof ThrownSysErrorError) && isParentOrEqual(result.bytes(), real) === ParentEqual.Parent) {
        found = true;
        break outer;
      }
    }
  }
  return found;
}

/**
 * Returns `folder` with symlinks resolved. If an install doesn't manage that folder (the target of
 * a `bun link`) or it's inside the shared global store, and `replacesFolder` is set, returns the
 * last symlink on the way instead, which `bun patch` replaces with a copy.
 */
function realFolder(lockfile: Lockfile, cachePath: Bytes, folder: Bytes, replacesFolder: boolean): Buf {
  const real = caught((): Pinned<Buf> => resolveLinks(folder), ThrownSysErrorError);
  if (real instanceof ThrownSysErrorError) {
    errSys(real.error, "failed to resolve <b>{s}<r>", [asUtf8(folder)]);
    crash();
  }
  const path = dirname(folder) ?? NOTHING;
  const real2 = caught((): Pinned<Buf> => resolveLinks(path), ThrownSysErrorError);
  if (real2 instanceof ThrownSysErrorError) {
    errSys(real2.error, "failed to resolve <b>{s}<r>", [asUtf8(folder)]);
    crash();
  }
  const link = pinned(GenericPath.join([real2.bytes(), basename(folder)]));
  // The only link that an install puts in a package's place leads into the isolated store.
  const installedIn = isLink(link.asSlice()) ? letters("node_modules/.bun") : letters("node_modules");
  const real3 = real.bytes();
  if (!isInGlobalStore(cachePath, real3) && isInProject(lockfile, folder, installedIn, real3)) return real.moved();
  const linkReal = link.asSlice();
  const isOwnLink = !isInGlobalStore(cachePath, linkReal) && isInProject(lockfile, folder, letters("node_modules"), linkReal);
  if (replacesFolder && isOwnLink) return Buf.of(link.asSlice());
  if (!isInGlobalStore(cachePath, real.bytes())) {
    const realP = real.bytes();
    printTintedTo(
      Destination.Stderr,
      c =>
        `${c.r}${c.red}error${c.r}: refusing to patch ${c.b}${asUtf8(folder)}${c.r}: resolves to ${c.b}${asUtf8(realP)}${c.r}, which ${c.cyan}bun install${c.r} does not manage\n`,
    );
    if (isOwnLink) {
      printTintedTo(
        Destination.Stderr,
        c => `${c.blue}note${c.r}${c.d}:${c.r} run ${c.cyan}bun patch${c.r} on the package first to create an editable copy\n`,
      );
    } else if (enableColorFor(Destination.Stderr)) {
      printTo(
        Destination.Stderr,
        `\u001b[34mnote\u001b[0m\u001b[2m:\u001b[0m remove the symlink that leads there, run \u001b[36mbun install\u001b[0m and patch the package again\n`,
      );
    } else {
      printTo(Destination.Stderr, `note: remove the symlink that leads there, run bun install and patch the package again\n`);
    }
    crash();
  }
  printTintedTo(
    Destination.Stderr,
    c => `${c.r}${c.red}error${c.r}: refusing to patch ${c.b}${asUtf8(folder)}${c.r}: resolves into the shared global store\n`,
  );
  if (replacesFolder) {
    printTintedTo(
      Destination.Stderr,
      c =>
        `${c.blue}note${c.r}${c.d}:${c.r} set ${c.b}globalStore = false${c.r} under ${c.b}[install]${c.r} in bunfig.toml, run ${c.cyan}bun install${c.r} and patch the package again\n`,
    );
  } else if (enableColorFor(Destination.Stderr)) {
    printTo(
      Destination.Stderr,
      `\u001b[34mnote\u001b[0m\u001b[2m:\u001b[0m run \u001b[36mbun patch\u001b[0m on the package first to create an editable copy\n`,
    );
  } else {
    printTo(Destination.Stderr, `note: run bun patch on the package first to create an editable copy\n`);
  }
  crash();
}

function isLink(path: Bytes): boolean {
  const buf = pinned(pathBufferPoolGet());
  try {
    return !(caught(() => readlink(zBoxAsZstr(zBoxFromBytes(path)), buf.buf), ThrownSysErrorError) instanceof ThrownSysErrorError);
  } finally {
    buf.drop();
  }
}

/**
 * Returns true if `folder`, with symlinks resolved, is an entry of a project's `node_modules`
 * outside `node_modules/.bun`.
 */
function isLinkPosition(folder: Bytes): boolean {
  const store = caught((): Pinned<Buf> => resolveLinks(letters("node_modules/.bun")), ThrownSysErrorError);
  if (!!(store instanceof ThrownSysErrorError)) return false;
  const project = dirnameOrRoot(dirnameOrRoot(store.bytes()));
  let nodeModules = dirnameOrRoot(folder);
  if (startsWithChar(basename(nodeModules), ch("@"))) nodeModules = dirnameOrRoot(nodeModules);
  return (
    isText(basename(nodeModules), "node_modules") &&
    isParentOrEqual(project, folder) === ParentEqual.Parent &&
    isParentOrEqual(store.bytes(), folder) === ParentEqual.Unrelated
  );
}

/**
 * Uses the same naming as an install's staging folder, so that `bun prune` removes it if a crash
 * leaves it behind.
 */
function tempPathIn(dir: Bytes): GenericPath<Pinned<HeapBackend>> {
  "use inline";
  const path = pinned(GenericPath.fromU8(dir));
  const how = Formatter.with(1761607712, 16, null);
  path.pushFmt(`${STAGING_PATH_PREFIX}${how.number(fastRandom().toString(16), "0x")}`);
  return path.moved();
}

function tempSibling(folder: Bytes): GenericPath<Pinned<HeapBackend>> {
  return tempPathIn(dirname(folder) ?? NOTHING);
}

/** `folder` is never left half-written: the copy is created next to it and then renamed into place. */
function replaceWithCacheCopy(cacheDir: Fd, cachePath: Bytes, cacheDirSubpath: Bytes, folder: Bytes): true | ThrownInstallErrorError {
  const cwd = fdCwd();
  const staging = RemoveOnDrop.new<Pinned<GenericPath<Pinned<HeapBackend>>>, Fd>(cwd, tempSibling(folder), true);
  let stagingLives = true;
  try {
    const name = staging.name;
    const result = copyCacheEntry(cacheDir, cachePath, cacheDirSubpath, (name !== null ? name.asSlice() : null)!);
    if (result instanceof ThrownInstallErrorError) return result;
    const oldPath = pinned(tempSibling(folder));
    const folderZ = zBoxFromBytes(folder);
    const result2 = failureOf(() => moveAside(zBoxAsZstr(folderZ), oldPath.asSlice()), ThrownSysErrorError);
    let hasOld: boolean;
    if (!(result2 instanceof ThrownSysErrorError)) {
      hasOld = true;
    } else {
      if (result2 instanceof ThrownSysErrorError && result2.error.getErrno() === SystemErrno.ENOENT) {
        hasOld = false;
      } else {
        if (!(result2 instanceof ThrownSysErrorError)) unreachable();
        return new ThrownInstallErrorError(errorFromSysErrorError(result2.error));
      }
    }
    // `oldPath` is only marked for deletion now. After a failed `moveAside` it can hold entries
    // that could not be moved back.
    const old = RemoveOnDrop.new<Pinned<GenericPath<Pinned<HeapBackend>>>, Fd>(cwd, oldPath, true);
    let oldLives = true;
    try {
      let result: true | ThrownSysErrorError;
      try {
        const name = staging.name;
        renameStagingIntoPlace(cwd, (name !== null ? name.asSlice() : null)!, zBoxAsZstr(folderZ));
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
      if (result instanceof ThrownSysErrorError) {
        const e = result.error;
        if (hasOld) {
          let result: true | ThrownSysErrorError;
          try {
            const name = old.name;
            moveAside((name !== null ? name.asSlice() : null)!, zBoxAsZstr(folderZ));
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            result = e;
          }
          if (result instanceof ThrownSysErrorError) {
            const restoreErr = result.error;
            oldLives = false;
            const self = old.keep(ownDrop);
            const p = self.asSlice();
            printTintedTo(
              Destination.Stderr,
              c =>
                `${c.yellow}warn${c.r}${c.d}:${c.r} failed to restore previous package folder (now at ${asUtf8(p)}): ${displayed(restoreErr)}\n`,
            );
            flush();
          }
        }
        return new ThrownInstallErrorError(errorFromSysErrorError(e));
      }
      stagingLives = false;
      staging.keep(ownDrop);
      if (hasOld) {
        // If the old folder was a symlink, its target is not the project's to change, so only the
        // symlink itself is removed.
        const name = old.name;
        if (isLink((name !== null ? name.asSlice() : null)!)) {
          let result: true | ThrownSysErrorError;
          try {
            const name = old.name;
            linkStoreSiblings(cachePath, (name !== null ? name.asSlice() : null)!, folder);
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            result = e;
          }
          if (result instanceof ThrownSysErrorError) {
            const e = result.error;
            printTintedTo(
              Destination.Stderr,
              c => `${c.yellow}warn${c.r}${c.d}:${c.r} failed to link package dependencies into ${asUtf8(folder)}: ${displayed(e)}\n`,
            );
            flush();
          }
          let result2: true | ThrownSysErrorError;
          try {
            const name = old.name;
            removeLink((name !== null ? name.asSlice() : null)!);
            result2 = true;
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            result2 = e;
          }
        } else {
          let result: true | ThrownSysErrorError;
          try {
            const name = old.name;
            keepNestedPackages((name !== null ? name.asSlice() : null)!, folder);
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            result = e;
          }
          if (result instanceof ThrownSysErrorError) {
            const e = result.error;
            printTintedTo(
              Destination.Stderr,
              c =>
                `${c.yellow}warn${c.r}${c.d}:${c.r} failed to keep packages under ${asUtf8(folder)}, run bun install to restore them: ${displayed(e)}\n`,
            );
            flush();
          }
        }
      }
      return true;
    } finally {
      if (oldLives) old.drop();
    }
  } finally {
    if (stagingLives) staging.drop();
  }
}

/**
 * Renames `folder` to `aside`. If that is refused (an open file on Windows, a lower overlayfs
 * layer in Docker), the entries are moved one by one, and moved back if that fails.
 */
function moveAside(folder: Bytes, aside: Bytes): void {
  const cwd = Dir.cwd();
  let cwdLives = true;
  try {
    const result = failureOf(() => renameat<Fd, Fd>(cwd.fd, folder, cwd.fd, aside), ThrownSysErrorError);
    if (!(result instanceof ThrownSysErrorError)) return;
    const refused = result.error;
    // If `folder` is a symlink, its target is not the project's to change, so nothing is moved out
    // of it.
    if (refused.getErrno() === SystemErrno.ENOENT || isLink(folder)) throw new ThrownSysErrorError(refused);
    try {
      let kept: Pinned<Dir> | null = null;
      let kept2: Pinned<Dir> | null = null;
      try {
        const made = cwd.openDir(folder, ITERATE);
        kept = made;
        const to = cwd.makeOpenPath(aside, OpenDirOptions.default());
        kept2 = to;
        moveEntries(made, to);
      } finally {
        if (kept2 !== null) kept2.drop();
        if (kept !== null) kept.drop();
      }
      rmdir(folder);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      let result: true | ThrownSysErrorError;
      try {
        let kept: Pinned<Dir> | null = null;
        let kept2: Pinned<Dir> | null = null;
        try {
          const made = cwd.openDir(aside, ITERATE);
          kept = made;
          const to = cwd.makeOpenPath(folder, OpenDirOptions.default());
          kept2 = to;
          moveEntries(made, to);
        } finally {
          if (kept2 !== null) kept2.drop();
          if (kept !== null) kept.drop();
        }
        rmdir(aside);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
      if (result instanceof ThrownSysErrorError) {
        const e = result.error;
        if (e.getErrno() !== SystemErrno.ENOENT) {
          printTintedTo(
            Destination.Stderr,
            c => `${c.yellow}warn${c.r}${c.d}:${c.r} failed to restore package folder (rest is at ${asUtf8(aside)}): ${displayed(e)}\n`,
          );
          flush();
        }
      }
      throw new ThrownSysErrorError(e.error);
    }
    return;
  } finally {
    if (cwdLives) cwd.drop();
  }
}

/** Moves every entry of `from` into `to`, descending into a subfolder that cannot be renamed. */
function moveEntries(from: Pinned<Dir>, to: Pinned<Dir>): void {
  const iter = pinned(iterateDir(from.fd));
  for (let entry = iter.next(); entry !== null; entry = iter.next()) {
    const name = entry.name;
    const result = failureOf(() => renameat<Fd, Fd>(from.fd, name, to.fd, name), ThrownSysErrorError);
    if (!(result instanceof ThrownSysErrorError)) continue;
    const refused = result.error;
    const kind = entryKind(from, name, entry.kind);
    if (kind !== FileKind.Directory) throw new ThrownSysErrorError(refused);
    let kept: Pinned<Dir> | null = null;
    let kept2: Pinned<Dir> | null = null;
    try {
      const made = from.openDir(name, ITERATE);
      kept = made;
      const openPath = to.makeOpenPath(name, OpenDirOptions.default());
      kept2 = openPath;
      moveEntries(made, openPath);
    } finally {
      if (kept2 !== null) kept2.drop();
      if (kept !== null) kept.drop();
    }
    rmdirat(from.fd, name);
  }
}

/**
 * In the global store, the symlinks to a package's dependencies are siblings of the package. The
 * copy in `folder` gets them in its own node_modules, where `--commit` keeps them out of the diff.
 * A `link` that leads elsewhere has unrelated folders next to its target.
 */
function linkStoreSiblings(cachePath: Bytes, link: Bytes, folder: Bytes): void {
  const package_ = pinned(resolveLinks(link));
  if (!isInGlobalStore(cachePath, package_.bytes())) return;
  let siblings = dirnameOrRoot(package_.bytes());
  if (startsWithChar(basename(siblings), ch("@"))) siblings = dirnameOrRoot(siblings);
  const self = pinned(GenericPath.join([folder, letters("node_modules")]));
  linkEntries(siblings, self.asSlice(), package_.bytes());
}

/**
 * Creates a symlink in `to` for each entry of `from` other than `except`. The entries of an
 * `@scope` folder are linked one by one.
 */
function linkEntries(from: Bytes, to: Bytes, except: Bytes): void {
  const made = Dir.cwd();
  let dir2: Pinned<Dir>;
  try {
    dir2 = made.openDir(from, ITERATE);
  } finally {
    made.drop();
  }
  using dir: Pinned<Dir> = dir2;
  const iter = pinned(iterateDir(dir2.fd));
  for (let entry = iter.next(); entry !== null; entry = iter.next()) {
    const name = entry.name;
    const target = pinned(GenericPath.join([from, name]));
    const link = pinned(GenericPath.join([to, name]));
    if (isSame(target.asSlice(), except)) continue;
    if (entry.kind === FileKind.Directory && startsWithChar(name, ch("@"))) {
      linkEntries(target.asSlice(), link.asSlice(), except);
      continue;
    }
    fdMakePath(fdCwd(), to);
    const linked = failureOf(() => symlink(target.asSlice(), link.asSlice()), ThrownSysErrorError);
    // A dependency that the package bundles already exists and wins, as in the store.
    if (linked instanceof ThrownSysErrorError) {
      const e = linked.error;
      if (e.getErrno() !== SystemErrno.EEXIST) throw new ThrownSysErrorError(e);
    }
  }
}

/**
 * On POSIX, returns `path` relative to `cwd` with a leading `./`, because the project's own path
 * can contain a `\` or a `"` there. On Windows, returns `path` unchanged.
 */
function fromCwd(cwd: Bytes, path: Bytes): Buf {
  const self = pinned(GenericPath.relative(cwd, path));
  return concat(letters("./"), self.asSlice());
}

/** Goes through a new symlink if git would quote the path, which then couldn't be stripped from the diff. */
function gitDiffPath(cwd: Bytes, folder: Bytes, symlinksDir: Bytes, linkName: Bytes): Buf {
  const path = pinned(fromCwd(cwd, folder));
  if (!path.bytes().some(x => x === 92 || x === 34 || isAsciiControl(x))) return path.moved();
  const link = pinned(GenericPath.fromParts([symlinksDir, linkName]));
  fdMakePath(fdCwd(), symlinksDir);
  const self = pinned(GenericPath.fromU8(folder));
  symlink(self.asSlice(), link.asSlice());
  return concat(letters("./"), link.asSlice(), letters("/."));
}

/**
 * Copies the whole cache entry to `to`. Nothing is skipped, because `--commit` records any file
 * that the cache entry has and the copy lacks as deleted.
 */
function copyCacheEntry(cacheDir: Fd, cachePath: Bytes, cacheDirSubpath: Bytes, to: Bytes): true | ThrownInstallErrorError {
  // Open the cache entry before changing anything, because it may no longer exist.
  let cachedPackageFolder2: Pinned<Dir>;
  try {
    cachedPackageFolder2 = sysDirBorrow(cacheDir).openDir(cacheDirSubpath, ITERATE);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
  }
  using cachedPackageFolder: Pinned<Dir> = cachedPackageFolder2;
  // `fromParts` writes native separators.
  const destSubpath = pinned(GenericPath.fromParts([to]));
  const srcPath = pinned(GenericPath.fromParts([cachePath, cacheDirSubpath]));
  let kept: Pinned<FileCopier> | null = null;
  try {
    try {
      const made = pinned(FileCopier.init(cachedPackageFolder2.fd, srcPath, destSubpath, []));
      kept = made;
      made.copy();
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
    }
  } finally {
    if (kept !== null) dropFileCopier(kept);
  }
  return true;
}

/** The cache entry does not have the packages that the hoisted linker nested under the old folder. */
function keepNestedPackages(old: Bytes, folder: Bytes): void {
  let kept: Pinned<Dir> | null = null;
  let from: Pinned<Dir>;
  try {
    let dir: Pinned<Dir> | ThrownSysErrorError;
    try {
      const made = Dir.cwd();
      kept = made;
      const self = pinned(GenericPath.join([old, letters("node_modules")]));
      dir = made.openDir(self.asSlice(), ITERATE);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      dir = e;
    }
    if (!(dir instanceof ThrownSysErrorError)) {
      from = dir;
    } else {
      if (dir instanceof ThrownSysErrorError) {
        if (dir.error.getErrno() === SystemErrno.ENOENT) return;
      }
      if (!(dir instanceof ThrownSysErrorError)) unreachable();
      throw new ThrownSysErrorError(dir.error);
    }
  } finally {
    if (kept !== null) kept.drop();
  }
  using from2: Pinned<Dir> = from;
  const fd = fdCwd();
  const self = pinned(GenericPath.join([folder, letters("node_modules")]));
  using to = fdMakeOpenPath(fd, self.asSlice());
  moveEntriesAbsentFrom(from, to, to, true);
}

/** The isolated linker puts nothing at the hoisted path of a package that the root does not link. */
function installedModuleFolder(
  manager: PackageManager,
  lockfile: Lockfile,
  pkgId: u32,
  workspacePackageId: u32,
  hoistedFolder: Pinned<Buf>,
): [Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>] {
  const exists = sysExists(hoistedFolder.bytes());
  if (exists && !isLink(hoistedFolder.bytes())) return [hoistedFolder, new Vec<Pinned<Buf>>()];
  const storeFolders = pinned(isolatedStoreFolders(manager, lockfile, pkgId, workspacePackageId));
  // A `publicHoistPattern` link can lead to another version than the hoisted tree has.
  if (exists) {
    const real: Pinned<Buf> | null = orNull(() => resolveLinks(hoistedFolder.bytes()), ThrownSysErrorError);
    const found = storeFolders.all().some(item => {
      const buf: Pinned<Buf> | null = orNull(() => resolveLinks(item.bytes()), ThrownSysErrorError);
      return buf === null || real === null ? buf === null && real === null : isSame(buf.bytes(), real.bytes());
    });
    if (found) return [hoistedFolder, new Vec<Pinned<Buf>>()];
  }
  const storeFolders2 = new Pulled<Pinned<Buf>>(vecOf<Pinned<Buf>>(storeFolders.all()).all());
  const folder = storeFolders2.has() ? storeFolders2.take() : null;
  if (folder !== null) {
    const vec = pinned(new Vec<Pinned<Buf>>());
    while (!!storeFolders2.has()) vec.push(storeFolders2.take());
    return [folder, vec];
  }
  return [hoistedFolder, new Vec<Pinned<Buf>>()];
}

/**
 * Returns the package's store entries. It has one per set of resolved peers. The ones that the
 * current workspace loads come first.
 */
export function isolatedStoreFolders(manager: PackageManager, lockfile: Lockfile, pkgId: u32, workspacePackageId: u32): Vec<Pinned<Buf>> {
  const store = handleOom<Store>(buildWholeStore(manager, lockfile));
  const name = lockfile.str(multiArrayListItemsName(lockfile.packages)[pkgId]);
  const resolutions = multiArrayListItemsResolution(lockfile.packages);
  const entryDependencies = multiArrayListEntryColumnsItemsDependencies(store.entries);
  const nodePkgIds = multiArrayListItemsPkgId(store.nodes);
  const entryPkgs = mappedList<u32, u32>(multiArrayListItemsNodeId(store.entries), item => nodePkgIds[newIdGet(item)]);
  const seen = pinned(vecOf(filled(entryPkgs.length, false)));
  // Walk breadth-first from the current package, then add the entries that it doesn't load.
  const queue = pinned(roomy<usize>(entryPkgs.length));
  const all = entryPkgs.all();
  const start = positionFrom(0, all.length, i => all[i] === workspacePackageId);
  if (start !== null) {
    const pkg = entryPkgs.room[start];
    const tag = resolutions[pkg].tag;
    const samePackage = tag === TAG_Root || tag === TAG_Workspace;
    const entries: [usize, usize] = samePackage ? [0, entryPkgs.length] : [start, start + 1];
    const [from, end] = entries;
    for (let entry = from; entry < end; entry++) {
      if (entryPkgs.room[entry] === pkg) {
        const old = seen.room[entry];
        seen.room[entry] = true;
        if (!old) queue.push(entry);
      }
    }
  }
  let next: usize = 0;
  for (;;) {
    if (next >= queue.length) break;
    const entry = queue.room[next];
    next++;
    for (const dependency of entryDependencies[entry].slice()) {
      const dependencyEntry = newIdTryGet(dependency.entryId);
      if (dependencyEntry !== null) {
        const pkg = entryPkgs.room[dependencyEntry];
        const tag = resolutions[pkg].tag;
        const samePackage = tag === TAG_Root || tag === TAG_Workspace;
        // Only one of a workspace's entries has its dependencies. A `workspace:` range links to a
        // different one.
        const entries: [usize, usize] = samePackage ? [0, entryPkgs.length] : [dependencyEntry, dependencyEntry + 1];
        const [from, end] = entries;
        for (let entry = from; entry < end; entry++) {
          if (entryPkgs.room[entry] === pkg) {
            const old = seen.room[entry];
            seen.room[entry] = true;
            if (!old) queue.push(entry);
          }
        }
      }
    }
  }
  const end = entryPkgs.length;
  for (let item = 0; item < end; item++) {
    if (!!seen.room[item]) continue;
    queue.push(item);
  }
  const queueAll = queue.all();
  const vec = pinned(new Vec<Pinned<Buf>>());
  for (const item of queueAll) {
    if (entryPkgs.room[item] !== pkgId) continue;
    const f = (entry: usize): Pinned<Buf> | null => {
      const folder = pinned(GenericPath.new());
      folder.writeFmt(`node_modules/.bun/${displayed(fmtStorePath(newIdFrom(entry >>> 0), store, lockfile))}`);
      // It's a link into the global store, so the project has no folder for the package.
      if (isLink(folder.asSlice())) return null;
      folder.push(letters("node_modules"));
      folder.push(name);
      if (existsZ(folder.asSlice())) {
        const self = pinned(folder.intoPortable());
        return Buf.of(self.asSlice());
      }
      return null;
    };
    const buf = f(item);
    if (buf === null) continue;
    vec.push(buf);
  }
  return vec.moved();
}

/**
 * Returns the package that `name` or `name@version` refers to, and its folder in a hoisted
 * node_modules.
 */
function pkgInfoForNameAndVersion(lockfile: Lockfile, installed: Pinned<DynamicBitSet>, pkgMaybeVersionToPatch: Bytes): [u32, Pinned<Buf>] {
  const [name, version] = dependencySplitNameAndMaybeVersion(pkgMaybeVersionToPatch);
  const nameHash = stringHash(name);
  const strbuf = lockfile.buffers.stringBytes.bytes();
  const dependencies = lockfile.buffers.dependencies.all();
  const resolutions = lockfile.buffers.resolutions.all();
  const pkgNameHashes = multiArrayListItemsNameHash(lockfile.packages);
  const pkgResolutions = multiArrayListItemsResolution(lockfile.packages);
  let pairs: Pinned<Vec<[u32, u32]>> = roomy<[u32, u32]>(8);
  const aliased = pinned(new Vec<[u32, u32]>());
  let isBundled2: boolean = false;
  const resolutionLabel = pinned(new Buf());
  const count = Math.min(dependencies.length, resolutions.length);
  for (let depId = 0; depId < count; depId++) {
    const dep = dependencies[depId];
    const pkgId = resolutions[depId];
    // `invalid_package_id` and any other id past the end: the dependency did not resolve.
    if (pkgId >= pkgNameHashes.length) continue;
    const pkgNameHash = pkgNameHashes[pkgId];
    let matches: Pinned<Vec<[u32, u32]>>;
    if (dep.nameHash === nameHash) matches = pairs;
    else if (pkgNameHash === nameHash) matches = aliased;
    else continue;
    if (version !== null) {
      const resolution = pkgResolutions[pkgId];
      const label = printResolutionLabel(resolutionLabel, resolution, strbuf);
      // Also accept the redacted label, which is what the list of versions below prints for
      // the user to copy.
      if (
        !isSame(label, version) &&
        !isText(
          version,
          formatted(f => redactedFmt_BStr(label, f)),
        )
      )
        continue;
    }
    if (behaviorIsBundled(dep.behavior) || !installed.isSet(pkgId)) {
      isBundled2 = true;
      continue;
    }
    matches.push([depId >>> 0, pkgId]);
  }
  // Not a union: an alias of another version must not make a dependency's name ambiguous.
  if (pairs.length === 0) pairs = aliased;
  if (pairs.length === 0) {
    if (isBundled2) crashBundled(pkgMaybeVersionToPatch);
    const p = forTerminal(pkgMaybeVersionToPatch);
    printTintedTo(
      Destination.Stderr,
      c => `\n${c.r}${c.red}error${c.r}: package ${c.b}${formatted(f => escapeControlCharsFmt_RedactedBStr(p, f))}${c.r} not found${c.r}\n`,
    );
    crash();
  }
  // Several dependents of the same package are fine. If they resolve to different packages, the
  // user has to give a version.
  if (version === null && pairs.all().some(x => x[1] !== pairs.room[0][1])) {
    const p = name;
    printTintedTo(
      Destination.Stderr,
      c =>
        `\n${c.r}${c.red}error${c.r}: Found multiple versions of ${c.b}${asUtf8(p)}${c.r}, please specify a precise version from the following list:${c.r}\n`,
    );
    const printed = pinned(new Vec<u32>());
    const all = pairs.all();
    for (const [, pkgId] of all) {
      if (printed.all().includes(pkgId)) continue;
      printed.push(pkgId);
      const p02 = lockfile.str(multiArrayListItemsName(lockfile.packages)[pkgId]);
      const p = forTerminal(pkgResolutions[pkgId].fmt(strbuf, PathSep.Posix));
      printTintedTo(
        Destination.Stderr,
        c => `  ${asUtf8(p02)}@${c.blue}${formatted(f => escapeControlCharsFmt(p, f, redactedFmt))}${c.r}\n`,
      );
    }
    crash();
  }
  // The package may be hoisted, so this takes the first dependent whose node_modules has it.
  const iterator = pinned(TreeIteratorNodeModules.init(lockfile));
  let buf: [[u32, u32], Pinned<Buf>];
  for (;;) {
    const nodeModules = iterator.next(null);
    if (nodeModules === null) {
      const p = forTerminal(pkgMaybeVersionToPatch);
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.r}${c.red}error${c.r}: could not find the folder for ${c.b}${formatted(f => escapeControlCharsFmt_RedactedBStr(p, f))}${c.r} in node_modules${c.r}\n${c.r}`,
      );
      crash();
    }
    const id =
      pairs.all().find(([x]) => {
        return nodeModules.dependencies.includes(x);
      }) ?? null;
    if (id !== null) {
      buf = [id, Buf.of(nodeModules.relativePath)];
      break;
    }
  }
  const depId = buf[0][0];
  const pkgId = buf[0][1];
  const nodeModules = buf[1];
  // An alias is installed under the dependency's name, which becomes a path.
  const folderName = stringSlice(dependencies[depId].name, strbuf);
  if (!aliasIsSafeInstallTarget(folderName)) {
    const p = quote(folderName);
    printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: refusing to patch dependency with unsafe name ${displayed(p)}\n`);
    crash();
  }
  const self = pinned(GenericPath.join([nodeModules.bytes(), folderName]));
  return [pkgId, Buf.of(self.asSlice())];
}

export class ThrownFolderLookupError implements Value {
  constructor(readonly error: FolderLookupError) {}
}
