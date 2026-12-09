"use on demand";
"use among threads";
import { Buf, bytesOf64, concat, repeated, zeros } from "../../rust/buf.ts";
import { type Bytes, bytesNear, bytesOf, cut, isSame, isText, kept, startsWith } from "../../rust/bytes.ts";
import { Ref, USIZE_MAX, caught, failureOf, orNull, unreachable } from "../../rust/core.ts";
import { Formatter, displayed, formatted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import type { Aim } from "../../rust/pointers.ts";
import { Records } from "../../rust/records.ts";
import { beginOnce, endOnce, loadWord, swapWord } from "../../rust/threads.ts";
import { Vec, isSameList, pinned } from "../../rust/vec.ts";
import { Atomic, addressOfElement, ch, int, letters, u64 } from "dough";
import { Log, Source } from "../ast/index.ts";
import { PathFormatOptions, bufPrintZ, escapeControlCharsFmt_BStr, fmtOsPath } from "../bun-core/fmt.ts";
import { appendWith_U8ResultUsizeSysErrorErrorFn } from "../bun-core/index.ts";
import { Destination, printTintedTo } from "../bun-core/output.ts";
import { containsChar, immutableLastIndexOfChar, lastIndexOf } from "../bun-core/string/immutable.ts";
import type { MutableString } from "../bun-core/string/mutable-string.ts";
import {
  type Fd,
  FileKind,
  fdCwd,
  kindFromMode,
  zBoxAsBytes,
  zBoxAsZstr,
  zBoxFromBytes,
  zBoxFromVec,
  zStrFromSliceWithNul,
  zStrIsEmpty,
  zStrSubstring,
} from "../bun-core/util.ts";
import { ArrayHashMap, AutoContext } from "../collections/array-hash-map.ts";
import type { DynamicBitSet } from "../collections/bit-set.ts";
import { objectPoolGet } from "../collections/pool.ts";
import { dropWalker } from "../common/members.ts";
import { ownDrop_3 } from "../common/traits.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import { ThrownStr } from "../format/markdown/ast.ts";
import { type Dependency, type ExternalSlice, PreinstallState, behaviorIsBundled } from "../install-types/resolver-hooks.ts";
import { pathClimbsOut } from "./bin.ts";
import { ThrownRenameError, renameRetryRename } from "./cache-publish.ts";
import { ErrorKind, type InstallErrorError, ThrownInstallErrorError, equalsError, errorFromSysErrorError, errorName } from "./error.ts";
import { buntaghashbufMake } from "./index.ts";
import type { Integrity } from "./integrity.ts";
import { LinkedMembers, type Lockfile } from "./lockfile.ts";
import { multiArrayListItemsDependencies, multiArrayListItemsResolution } from "./lockfile/package.ts";
import { dropPoolGuardMutableString } from "./members.ts";
import type { NodeModulesFolder } from "./package-installer.ts";
import { type CacheDirectory, isPackageInCacheAt } from "./package-manager/package-manager-directories.ts";
import { getPreinstallState, setPreinstallState } from "./package-manager/package-manager-lifecycle.ts";
import type { PackageManager } from "./package-manager/process-dependency-list.ts";
import { entryKind, removePlantedLink, sortNames } from "./prune.ts";
import {
  type ResolutionType,
  TAG_Folder,
  TAG_Git,
  TAG_Github,
  TAG_LocalTarball,
  TAG_RemoteTarball,
  TAG_Root,
  TAG_Symlink,
  TAG_Workspace,
  type Tag,
} from "./resolution.ts";
import { hexBytesFmt } from "../model/core/fmt.ts";
import { fastRandom } from "../model/core/util.ts";
import { installWithHardlink, verifyPackageJsonNameAndVersion } from "../model/install/package-install.ts";
import type { Stat } from "../model/libc/unix/linux-like/linux.ts";
import { parse } from "../model/parsers/json.ts";
import { borrow as sysDirBorrow } from "../model/sys/dir.ts";
import { borrow as sysFileBorrow } from "../model/sys/file.ts";
import { bunThreadingAfterTasks } from "../model/threading.ts";
import { ThrownParsersErrorError } from "../parsers/error.ts";
import { PackageJSONVersionChecker } from "../parsers/json.ts";
import { bunPathsComponents, bunPathsStripPrefix, dirname, isAbsolute } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import { pathBufferPoolGet } from "../paths/path-buffer-pool.ts";
import { hasDotDot } from "../paths/portable.ts";
import { type SemverStringString, stringLen, stringSlice } from "../semver/index.ts";
import { type LinuxCopyFileState, copyFileWithState, linuxCopyFileStateDefault } from "../sys/copy-file.ts";
import { CreateFlags, Dir, OpenDirOptions } from "../sys/dir.ts";
import { type SysErrorError, ThrownSysErrorError } from "../sys/error.ts";
import { File } from "../sys/file.ts";
import {
  CREAT,
  CloseOnDrop,
  DIRECTORY,
  EXCL,
  FileLockMode,
  type IteratorResult,
  NOFOLLOW,
  O_CLOEXEC,
  PATH,
  RDONLY,
  RemoveOnDrop,
  WRONLY,
  copyFile,
  directoryExistsAt,
  fchmod,
  flock,
  fstat,
  fstatat,
  fstatat_Dir,
  getFdPath,
  getFdPathZ,
  iterateDir,
  linkat,
  makeOpenPath,
  makePath,
  mkdirat_Dir,
  openDirAt,
  openat,
  readBuf,
  readlinkat_Dir,
  realpath,
  renameat,
  stat,
  symlinkat,
  symlinkat_Dir,
  unlinkat,
  unlinkat_Dir,
} from "../sys/index.ts";
import { type Walker, type WalkerEntry, walkOwned } from "../sys/walker-skippable.ts";
import { hashWithSeed } from "../wyhash/index.ts";

export const enum Method {
  Clonefile,
  /** Slower than clonefile */
  ClonefileEachDir,
  /**
   * On macOS, slow.
   * On Linux, fast.
   */
  Hardlink,
  /**
   * Slowest if single-threaded
   * Note that copyfile does technically support recursion
   * But I suspect it is slower in practice than manually doing it because:
   * - it adds syscalls
   * - it runs in userspace
   * - it reads each dir twice incase the first pass modifies it
   */
  Copyfile,
  /**
   * Creates one symlink per file. Used for `--backend=symlink` and for a package that depends on
   * itself (`file:.`).
   */
  Symlink,
}

const VALUES_METHOD_MAP: [Method, Method, Method, Method, Method] = [
  Method.Clonefile,
  Method.ClonefileEachDir,
  Method.Hardlink,
  Method.Copyfile,
  Method.Symlink,
];

const GET_TABLE_2: Lasting<Method[]> = [
  VALUES_METHOD_MAP[0],
  VALUES_METHOD_MAP[1],
  VALUES_METHOD_MAP[2],
  VALUES_METHOD_MAP[3],
  VALUES_METHOD_MAP[4],
];

export class PackageInstall implements Value {
  constructor(
    /**
     * Borrowed view of the cache directory fd. The owner is either
     * the `CacheDirectory`, the cwd sentinel, or a
     * short-lived `Dir` held by the caller — `PackageInstall` never closes it.
     */
    public cacheDir: Fd,
    public cacheDirPath: Bytes,
    public cacheDirSubpath: Bytes,
    readonly destinationDirSubpath: Bytes,
    readonly packageName: SemverStringString,
    readonly packageVersion: Bytes,
    readonly patch: Patch | null,
    readonly nodeModules: Pinned<NodeModulesFolder>,
    readonly lockfile: Lockfile,
  ) {}

  /**
   * Read accessor for the `SUPPORTED_METHOD` global. Associated fn so
   * cross-module callers keep the `PackageInstall.supportedMethod()` call shape.
   */
  static supportedMethod(): Method {
    "use inline";
    return methodFromU8(int(loadWord(SUPPORTED_METHOD) & 255n));
  }

  verifyPatchHash(this: Pinned<PackageInstall>, patch: Patch, rootNodeModulesDir: Pinned<Dir>): boolean {
    // hash from the .patch file, to be checked against bun tag
    const buf = zeros(26);
    const bunhashtag = buntaghashbufMake(buf, patch);
    const self = pinned(GenericPath.fromParts([this.destinationDirSubpath, bunhashtag]));
    const patchTagPath = self.asSlice();
    const result = this.nodeModules.openDir(rootNodeModulesDir);
    if (!!(result instanceof ThrownInstallErrorError)) return false;
    const destinationDir = result;
    try {
      const result = caught(() => fstatat_Dir(destinationDir, patchTagPath), ThrownSysErrorError);
      if (result instanceof ThrownSysErrorError) return false;
      return true;
    } finally {
      destinationDir.drop();
    }
  }

  verifyBunTag(this: Pinned<PackageInstall>, matches: (a: Bytes) => boolean, rootNodeModulesDir: Pinned<Dir>): boolean {
    const bunTagPath = pinned(GenericPath.fromParts([this.destinationDirSubpath, BUN_TAG]));
    const bunTagFile = this.nodeModules.readSmallFile(rootNodeModulesDir, bunTagPath.asSlice());
    if (!!(bunTagFile instanceof ThrownInstallErrorError)) return false;
    return matches(bunTagFile.bytes.bytes());
  }

  verify(
    this: Pinned<PackageInstall>,
    resolution: Pinned<ResolutionType<u64>>,
    integrity: Pinned<Integrity>,
    skipsVerify: boolean,
    rootNodeModulesDir: Pinned<Dir>,
  ): boolean {
    let verified: boolean;
    if (resolution.tag === TAG_Git || resolution.tag === TAG_Github) {
      const lockfile = this.lockfile;
      const resolved = stringSlice(resolution.repository().resolved, lockfile.buffers.stringBytes.bytes());
      verified = this.verifyBunTag(tag => isSame(resolved, tag), rootNodeModulesDir);
    } else if (resolution.tag === TAG_LocalTarball || resolution.tag === TAG_RemoteTarball) {
      verified = this.verifyBunTag(tag => tarballTagMatches(tag, integrity, skipsVerify), rootNodeModulesDir);
    } else if (resolution.tag === TAG_Root) {
      verified = this.verifyDirectoryExists(rootNodeModulesDir);
    } else if (resolution.tag === TAG_Symlink || resolution.tag === TAG_Workspace) {
      verified = this.verifyLink(rootNodeModulesDir);
    } else if (resolution.tag === TAG_Folder) {
      const treeId = this.nodeModules.treeId;
      if (this.lockfile.isWorkspaceTreeId(treeId) || this.lockfile.isFolderTreeId(treeId)) {
        verified = this.verifyFolder();
      } else {
        // Inside an installed package, and replaced together with it.
        verified = this.verifyDirectoryExists(rootNodeModulesDir);
      }
    } else {
      verified = verifyPackageJsonNameAndVersion(this, rootNodeModulesDir);
    }
    return verified && (this.patch === null || this.verifyPatchHash(this.patch, rootNodeModulesDir));
  }

  verifyDirectoryExists(this: Pinned<PackageInstall>, rootNodeModulesDir: Pinned<Dir>): boolean {
    return this.nodeModules.directoryExistsAt(rootNodeModulesDir, this.destinationDirSubpath);
  }

  /** `node_modules/<alias>` leads to the directory `installFromLink` links it to. */
  verifyLink(this: Pinned<PackageInstall>, rootNodeModulesDir: Pinned<Dir>): boolean {
    const linked = this.nodeModules.stat(rootNodeModulesDir, this.destinationDirSubpath);
    if (linked === null) return false;
    const target = caught(() => fstatat(this.cacheDir, this.cacheDirSubpath), ThrownSysErrorError);
    if (target instanceof ThrownSysErrorError) return false;
    return target.stIno === linked.stIno && target.stDev === linked.stDev;
  }

  /**
   * A folder's contents can change while its lockfile entry stays the same, so this compares the
   * folder itself.
   */
  verifyFolder(this: Pinned<PackageInstall>): boolean {
    const result = caught(() => Dir.open(this.nodeModules.path.bytes()), ThrownSysErrorError);
    if (!!(result instanceof ThrownSysErrorError)) return false;
    using nodeModules = result;
    const dir = openDir(nodeModules.fd, this.destinationDirSubpath);
    const held: [Pinned<Dir> | ThrownInstallErrorError, Pinned<Dir> | ThrownInstallErrorError] = [
      dir,
      openDir(this.cacheDir, this.cacheDirSubpath),
    ];
    let held2PartLives = true;
    let held2PartLives2 = true;
    try {
      if (!(!(held[0] instanceof ThrownInstallErrorError) && !(held[1] instanceof ThrownInstallErrorError))) return false;
      const dest = held[0];
      const src = held[1];
      held2PartLives = false;
      held2PartLives2 = false;
      try {
        try {
          return isLinkedFolder(src, dest);
        } finally {
          src.drop();
        }
      } finally {
        dest.drop();
      }
    } finally {
      if (held2PartLives) {
        const gone = held[0];
        if (!(gone instanceof ThrownInstallErrorError)) gone.drop();
      }
      if (held2PartLives2) {
        const gone = held[1];
        if (!(gone instanceof ThrownInstallErrorError)) gone.drop();
      }
    }
    unreachable();
  }

  readInstalledPackageJson(
    this: Pinned<PackageInstall>,
    rootNodeModulesDir: Pinned<Dir>,
    mutable: Pinned<MutableString>,
    untilEof: boolean,
  ): Bytes | null {
    mutable.reset();
    const packageJsonPath = pinned(GenericPath.fromParts([this.destinationDirSubpath, letters("package.json")]));
    const openFile = this.nodeModules.openFile(rootNodeModulesDir, packageJsonPath.asSlice());
    const packageJsonFile = openFile instanceof ThrownInstallErrorError ? null : openFile;
    if (packageJsonFile === null) return null;
    let packageJsonFileLives = true;
    try {
      // Heuristic: most package.jsons will be less than 2048 bytes.
      for (;;) {
        if (mutable.list.room.length - mutable.list.length < 0x400) mutable.growBy(0x1000);
        const read: usize | null = orNull(
          () => appendWith_U8ResultUsizeSysErrorErrorFn(mutable.list, USIZE_MAX, spare => readBuf(packageJsonFile.handle, spare)),
          ThrownSysErrorError,
        );
        if (read === null) return null;
        if (read === 0 || (!untilEof && mutable.list.length < mutable.list.room.length)) break;
      }
      return mutable.list.bytes();
    } finally {
      if (packageJsonFileLives) packageJsonFile.drop();
    }
  }

  verifyPackageJsonNameAndVersion(this: Pinned<PackageInstall>, rootNodeModulesDir: Pinned<Dir>): boolean {
    "use inline";
    // The first attempt treats a short read as the end of the file, which saves a `read` call.
    // A few file systems return short reads earlier and truncate the JSON, so retry until EOF.
    return this.verifyInstalledPackageJson(rootNodeModulesDir, false) ?? this.verifyInstalledPackageJson(rootNodeModulesDir, true) ?? false;
  }

  /** Returns `null` if the bytes that were read are not a complete JSON document. */
  verifyInstalledPackageJson(this: Pinned<PackageInstall>, rootNodeModulesDir: Pinned<Dir>, untilEof: boolean): boolean | null {
    const bodyPool = pinned(objectPoolGet());
    try {
      const mutable = bodyPool.node.value!.data;
      // Read the file
      // Return false on any error.
      // Don't keep it open while we're parsing the JSON.
      // The longer the file stays open, the more likely it causes issues for
      // other processes on Windows.
      const contents = this.readInstalledPackageJson(rootNodeModulesDir, mutable, untilEof);
      if (contents === null) return false;
      const source = pinned(Source.initPathStringString("package.json", contents));
      // If it's not long enough to have {"name": "foo", "version": "1.2.0"}, there's no way it's valid
      const minimum = 24 + stringLen(this.packageName) + this.packageVersion.length;
      if (source.getContents().length < minimum) return null;
      const log = Log.init();
      const packageJsonChecker = PackageJSONVersionChecker.init(source, log);
      if (parse(packageJsonChecker) instanceof ThrownParsersErrorError || packageJsonChecker.hasErrors()) return null;
      if (!packageJsonChecker.hasFoundName || !packageJsonChecker.hasFoundVersion) return false;
      const foundVersion = packageJsonChecker.foundVersion();
      // exclude build tags from comparsion
      // https://github.com/oven-sh/bun/issues/13563
      const foundVersionEnd = immutableLastIndexOfChar(foundVersion, ch("+")) ?? foundVersion.length;
      const expectedVersionEnd = immutableLastIndexOfChar(this.packageVersion, ch("+")) ?? this.packageVersion.length;
      // Check if the version matches
      if (!isSame(cut(foundVersion, 0, foundVersionEnd), cut(this.packageVersion, 0, expectedVersionEnd))) {
        let offset: usize;
        block: {
          // ASCII only.
          const end = foundVersion.length;
          for (let c = 0; c < end; c++) {
            switch (foundVersion[c]) {
              case ch(" "):
              case 9:
              case 10:
              case 13:
              case 11:
              case 12:
              case ch("v"):
              case ch("="):
                break;
              default:
                // newlines & whitespace
                // version separators
                offset = c;
                break block;
            }
          }
          // If we didn't find any of these characters, there's no point in checking the version again.
          // it will never match.
          return false;
        }
        if (!isSame(cut(foundVersion, offset), this.packageVersion)) return false;
      }
      // lastly, check the name.
      return isSame(packageJsonChecker.foundName(), stringSlice(this.packageName, this.lockfile.buffers.stringBytes.bytes()));
    } finally {
      dropPoolGuardMutableString(bodyPool);
    }
  }

  static isDanglingSymlink(path: Bytes): boolean {
    const made = caught((): Pinned<File> => File.open(path, PATH, 0), ThrownSysErrorError);
    try {
      return made instanceof ThrownSysErrorError;
    } finally {
      if (!(made instanceof ThrownSysErrorError)) made.drop();
    }
  }

  installFromLink(this: Pinned<PackageInstall>, skipDelete: boolean, destinationDir: Pinned<Dir>, totalTasks: Aim<u32>): InstallResult {
    "use inline";
    // If this fails, we don't care.
    // we'll catch it the next error
    if (!skipDelete && !isText(this.destinationDirSubpath, ".")) {
      const gone = moveAside(destinationDir, this.destinationDirSubpath, fastRandom());
      if (gone !== null) gone.drop_5();
    }
    return this.linkInto(destinationDir);
  }

  linkInto(this: Pinned<PackageInstall>, destinationDir: Pinned<Dir>): InstallResult {
    const destPath = this.destinationDirSubpath;
    // `null` when there is no directory component.
    const subdir = dirname(destPath);
    // cache_dir_subpath in here is actually the full path to the symlink pointing to the linked package
    const symlinkedPath = this.cacheDirSubpath;
    const toBuf = pinned(pathBufferPoolGet());
    try {
      // `symlinkedPath` is always a package *directory*; `O.DIRECTORY`
      // routes to `open_dir_at_windows_nt_path`, then `getFdPath`
      // resolves via `GetFinalPathNameByHandleW`.
      const result = caught(() => openat(this.cacheDir, symlinkedPath, RDONLY | DIRECTORY, 0), ThrownSysErrorError);
      if (result instanceof ThrownSysErrorError) {
        const err = result.error;
        const errno = err.getErrno();
        let error: InstallErrorError;
        switch (errno) {
          case SystemErrno.ENOENT:
            // Open the target relative to cache_dir, then resolve its canonical path.
            // Returning a borrow of `toBuf` from an `FnMut` closure is rejected by
            // borrowck, so inline the open/getFdPath/close.
            // `Error.into()` would yield raw errno tags (`ENOENT`/`EACCES`),
            // so map the openat errno to the named error tag to preserve the
            // user-visible error tag
            // (test/cli/install/bun-link.test.ts asserts on `FileNotFound:`).
            error = { kind: ErrorKind.FileNotFound };
            break;
          case SystemErrno.EACCES:
            error = { kind: ErrorKind.AccessDenied };
            break;
          case SystemErrno.ENOTDIR:
            error = { kind: ErrorKind.NotDir };
            break;
          case SystemErrno.ENAMETOOLONG:
            error = { kind: ErrorKind.NameTooLong };
            break;
          case SystemErrno.ELOOP:
            error = { kind: ErrorKind.SymLinkLoop };
            break;
          case SystemErrno.ENOMEM:
            error = { kind: ErrorKind.SystemResources };
            break;
          default:
            error = errorFromSysErrorError(err);
        }
        return installResultFail(error, Step.LinkingDependency);
      }
      const fd = result as i32;
      const dir: Pinned<File> = File.fromFd(fd);
      let toPath: Bytes;
      try {
        const s = caught(() => getFdPath(dir.handle, toBuf.buf), ThrownSysErrorError);
        if (!(s instanceof ThrownSysErrorError)) {
          toPath = s;
        } else {
          const err = s.error;
          const errno = err.getErrno();
          let error: InstallErrorError;
          switch (errno) {
            case SystemErrno.ENOENT:
              error = { kind: ErrorKind.FileNotFound };
              break;
            case SystemErrno.EACCES:
              error = { kind: ErrorKind.AccessDenied };
              break;
            case SystemErrno.ENOTDIR:
              error = { kind: ErrorKind.NotDir };
              break;
            case SystemErrno.ENAMETOOLONG:
              error = { kind: ErrorKind.NameTooLong };
              break;
            case SystemErrno.ELOOP:
              error = { kind: ErrorKind.SymLinkLoop };
              break;
            case SystemErrno.ENOMEM:
              error = { kind: ErrorKind.SystemResources };
              break;
            default:
              error = errorFromSysErrorError(err);
          }
          return installResultFail(error, Step.LinkingDependency);
        }
      } finally {
        dir.drop();
      }
      // When we're linking on Windows, we want to avoid keeping the source directory handle open
      // https://github.com/npm/cli/blob/162c82e845d410ede643466f9f8af78a312296cc/workspaces/arborist/lib/arborist/reify.js#L738
      // https://github.com/npm/cli/commit/0e58e6f6b8f0cd62294642a502c17561aaf46553
      let ownedDestDir: Pinned<Dir> | null;
      if (subdir !== null) {
        const d = caught(() => makeOpenPath(destinationDir, subdir, OpenDirOptions.default()), ThrownSysErrorError);
        if (!(d instanceof ThrownSysErrorError)) {
          ownedDestDir = d;
        } else {
          const err = d.error;
          return installResultFail(errorFromSysErrorError(err), Step.LinkingDependency);
        }
      } else {
        ownedDestDir = null;
      }
      try {
        const destDir = ownedDestDir ?? destinationDir;
        const dest = zStrSubstring(destPath, subdir !== null ? subdir.length + 1 : 0);
        const destBuf = pinned(pathBufferPoolGet());
        try {
          const destDirPath = caught(() => getFdPath(destDir.fd, destBuf.buf), ThrownSysErrorError);
          if (destDirPath instanceof ThrownSysErrorError) {
            const err = destDirPath.error;
            return installResultFail(errorFromSysErrorError(err), Step.LinkingDependency);
          }
          const self = pinned(GenericPath.relative(destDirPath, toPath));
          const target = self.asSlice();
          let result2: true | ThrownSysErrorError;
          try {
            try {
              symlinkat(target, destDir.fd, dest);
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              const err = e.error;
              // A workspace's own node_modules outlives a wiped root node_modules.
              if (err.getErrno() !== SystemErrno.EEXIST) throw new ThrownSysErrorError(err);
              failureOf(() => unlinkat(destDir.fd, dest), ThrownSysErrorError);
              symlinkat(target, destDir.fd, dest);
            }
            result2 = true;
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            result2 = e;
          }
          if (result2 instanceof ThrownSysErrorError) {
            const err = result2.error;
            return installResultFail(errorFromSysErrorError(err), Step.LinkingDependency);
          }
        } finally {
          destBuf.drop();
        }
      } finally {
        if (ownedDestDir !== null) ownedDestDir.drop();
      }
      if (PackageInstall.isDanglingSymlink(symlinkedPath)) {
        return installResultFail({ kind: ErrorKind.DanglingSymlink }, Step.LinkingDependency);
      }
      return { kind: InstallResultKind.Success };
    } finally {
      toBuf.drop();
    }
  }

  getInstallMethod(this: Pinned<PackageInstall>): Method {
    if (isText(this.cacheDirSubpath, ".")) return Method.Symlink;
    return PackageInstall.supportedMethod();
  }

  packageMissingFromCache(this: Pinned<PackageInstall>, manager: PackageManager, packageId: u32, resolutionTag: Tag): boolean {
    // A tarball has no cache entry name until extraction records its integrity.
    const preinstallState = getPreinstallState(manager, packageId);
    if (zStrIsEmpty(this.cacheDirSubpath)) return true;
    if (preinstallState === PreinstallState.Done) return false;
    let nonPatched: Bytes;
    let entry: Bytes;
    if (this.patch === null) {
      entry = this.cacheDirSubpath;
    } else {
      const lastIndex = lastIndexOf(this.cacheDirSubpath, letters("_patch_hash="));
      if (lastIndex === null) unreachable();
      nonPatched = zBoxFromBytes(cut(this.cacheDirSubpath, 0, lastIndex));
      entry = zBoxAsZstr(nonPatched);
    }
    const exists = isPackageInCacheAt(this.cacheDir, entry, resolutionTag);
    if (exists) setPreinstallState(manager, packageId, PreinstallState.Done);
    return !exists;
  }

  patchedPackageMissingFromCache(this: Pinned<PackageInstall>, manager: PackageManager, packageId: u32): boolean {
    "use inline";
    let exists: boolean;
    try {
      exists = directoryExistsAt(this.cacheDir, this.cacheDirSubpath);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      exists = false;
    }
    if (exists) setPreinstallState(manager, packageId, PreinstallState.Done);
    return !exists;
  }

  install(
    this: Pinned<PackageInstall>,
    stagingMode: Staging,
    skipDelete: boolean,
    destinationDir: Pinned<Dir>,
    method_: Method,
    resolutionTag: Tag,
    totalTasks: Aim<u32>,
  ): InstallResult {
    // If this fails, we don't care.
    // we'll catch it the next error
    if (!skipDelete && !isText(this.destinationDirSubpath, ".")) {
      const gone = moveAside(destinationDir, this.destinationDirSubpath, fastRandom());
      if (gone !== null) gone.drop_5();
    }
    const room = pinned(new PackageFiles(this.cacheDir, this.cacheDirPath, this.cacheDirSubpath, this.destinationDirSubpath));
    return installResultReport(room.install(stagingMode, skipDelete, destinationDir, method_, resolutionTag, this));
  }

  /** See `Lockfile.bundled_by_folder`. Relative links: a staging directory is renamed. */
  linkBundledInto(this: Pinned<PackageInstall>, destinationDir: Pinned<Dir>): void {
    "use cold";
    const lockfile = this.lockfile;
    const buf = lockfile.buffers.stringBytes.bytes();
    const all = multiArrayListItemsResolution(lockfile.packages);
    const dependencies = multiArrayListItemsDependencies(lockfile.packages);
    const count = Math.min(all.length, dependencies.length);
    let found: [Pinned<ResolutionType<u64>>, ExternalSlice<Pinned<Dependency>>] | null = null;
    for (let i = 0; i < count; i++) {
      const resolution = all[i];
      const dependency = dependencies[i];
      if (resolution.tag === TAG_Folder && isSame(stringSlice(resolution.folder(), buf), this.cacheDirSubpath)) {
        found = [resolution, dependency];
        break;
      }
    }
    const dependencys: Lasting<Pinned<Dependency>[]> = found !== null ? found[1].get(lockfile.buffers.dependencies.all()) : [];
    for (const bundled of dependencys) {
      const name = stringSlice(bundled.name, buf);
      if (!(behaviorIsBundled(bundled.behavior) && !hasDotDot(name) && !containsChar(name, 0))) continue;
      const iterator = pinned(bunPathsComponents(name));
      let holds: boolean = false;
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        if (!isText(next, ".")) {
          holds = true;
          break;
        }
      }
      if (!holds) continue;
      const name2 = stringSlice(bundled.name, lockfile.buffers.stringBytes.bytes());
      const src = pinned(GenericPath.fromParts([this.cacheDirSubpath, letters("node_modules"), name2]));
      const dest = pinned(GenericPath.fromParts([this.destinationDirSubpath, letters("node_modules"), name2]));
      // An error means the folder doesn't have it, like a tarball that lacks a bundled dependency.
      const room = pinned(
        new PackageInstall(
          this.cacheDir,
          this.cacheDirPath,
          /* cacheDirSubpath */ src.asSlice(),
          dest.asSlice(),
          this.packageName,
          this.packageVersion,
          this.patch,
          this.nodeModules,
          this.lockfile,
        ),
      );
      room.linkInto(destinationDir);
    }
  }
}

/** The file work of a `PackageInstall`. No lockfile and no manager, so any thread can do it. */
export class PackageFiles implements Value {
  constructor(
    public cacheDir: Fd,
    readonly cacheDirPath: Bytes,
    readonly cacheDirSubpath: Bytes,
    readonly destinationDirSubpath: Bytes,
  ) {}

  sourcePath(this: Pinned<PackageFiles>): GenericPath<Pinned<HeapBackend>> {
    "use inline";
    return GenericPath.resolveAsOs(this.cacheDirPath, this.cacheDirSubpath);
  }

  initInstallDir(this: Pinned<PackageFiles>, destinationDir: Pinned<Dir>, method: Method, skipDirs: Lasting<Bytes[]>): InstallDirState {
    const destpath = this.destinationDirSubpath;
    const result = openDir(this.cacheDir, this.cacheDirSubpath);
    if (result instanceof ThrownInstallErrorError) {
      const err = result.error;
      throw new ThrownBoxPackageInstallFailure(Failure.boxed(err, Step.OpeningCacheDir));
    }
    const d = result;
    const cachedPackageDir = d;
    const walker = walkOwned(cachedPackageDir, [], skipDirs);
    let walkerLives = true;
    try {
      walker.resolveUnknownEntryTypes = true;
      const d = caught((): Pinned<Dir> => makeOpenRealDir(destinationDir, destpath), ThrownSysErrorError);
      if (d instanceof ThrownSysErrorError) {
        const err = d.error;
        throw new ThrownBoxPackageInstallFailure(Failure.boxed(errorFromSysErrorError(err), Step.OpeningDestDir));
      }
      // Like `makeOpenRealDir`, replace a symlink at the destination, never follow it.
      walkerLives = false;
      return new InstallDirState(walker.moved(), d.moved());
    } finally {
      if (walkerLives) dropWalker(walker);
    }
  }

  installWithCopyfile(this: Pinned<PackageFiles>, destinationDir: Pinned<Dir>, skipDirs: Lasting<Bytes[]>): InstallResult {
    const result = caught(
      (): Pinned<InstallDirState> => this.initInstallDir(destinationDir, Method.Copyfile, skipDirs),
      ThrownBoxPackageInstallFailure,
    );
    if (result instanceof ThrownBoxPackageInstallFailure) {
      const failure = result.error;
      return { kind: InstallResultKind.Failure, value: failure };
    }
    const state = result;
    try {
      const failedFile = pinned(new Buf());
      // `dest` can be a hardlink of `src`, which CopyFileW cannot overwrite.
      const result = installWithCopyfileCopy(state.subdir, state.walker, failedFile);
      if (result instanceof ThrownInstallErrorError) {
        const err = result.error;
        const failure = Failure.boxed(err, Step.CopyingFiles);
        failure.file.become(failedFile);
        return { kind: InstallResultKind.Failure, value: failure };
      }
      return { kind: InstallResultKind.Success };
    } finally {
      state.dropSelf();
    }
  }

  installWithHardlink(
    this: Pinned<PackageFiles>,
    destDir: Pinned<Dir>,
    skipDirs: Lasting<Bytes[]>,
  ): InstallResult | ThrownInstallErrorError {
    const result = caught(
      (): Pinned<InstallDirState> => this.initInstallDir(destDir, Method.Hardlink, skipDirs),
      ThrownBoxPackageInstallFailure,
    );
    if (result instanceof ThrownBoxPackageInstallFailure) {
      const failure = result.error;
      return { kind: InstallResultKind.Failure, value: failure };
    }
    const state = result;
    try {
      const result = installWithHardlinkCopy(state);
      if (!(result instanceof ThrownInstallErrorError)) return { kind: InstallResultKind.Success };
      if (result instanceof ThrownInstallErrorError && result.error.kind === ErrorKind.NotSameFileSystem) {
        const err: InstallErrorError = result.error;
        // `linkFilesInto` falls back to copyfile for this error.
        return new ThrownInstallErrorError(err);
      }
      if (!(result instanceof ThrownInstallErrorError)) unreachable();
      const err: InstallErrorError = result.error;
      return installResultFail(err, Step.CopyingFiles);
    } finally {
      state.dropSelf();
    }
  }

  installWithSymlink(
    this: Pinned<PackageFiles>,
    destDir: Pinned<Dir>,
    skipDirs: Lasting<Bytes[]>,
  ): InstallResult | ThrownInstallErrorError {
    const result = caught(
      (): Pinned<InstallDirState> => this.initInstallDir(destDir, Method.Symlink, skipDirs),
      ThrownBoxPackageInstallFailure,
    );
    if (result instanceof ThrownBoxPackageInstallFailure) {
      const failure = result.error;
      return { kind: InstallResultKind.Failure, value: failure };
    }
    const state = result;
    try {
      let result: true | ThrownInstallErrorError;
      {
        const room = pinned(this.sourcePath());
        result = installWithSymlinkCopy(state.subdir, state.walker, room);
      }
      if (!(result instanceof ThrownInstallErrorError)) return { kind: InstallResultKind.Success };
      const err = result.error;
      return installResultFail(err, Step.CopyingFiles);
    } finally {
      state.dropSelf();
    }
  }

  /**
   * Creates an empty `staging` folder. With `Staging.Locked`, an install that was killed may
   * have left one behind.
   */
  static makeStagingDir(destinationDir: Pinned<Dir>, staging: Bytes, method: Method, skipDelete: boolean): void {
    // `initInstallDir` creates it, and no other install uses this name.
    // clonefile has to make it itself.
    const result = failureOf(() => mkdirat_Dir(destinationDir, staging, 493), ThrownSysErrorError);
    if (result instanceof ThrownSysErrorError && result.error.getErrno() === SystemErrno.EEXIST) {
      destinationDir.deleteTree(staging);
    } else {
      done2: {
        if (result instanceof ThrownSysErrorError) {
          const err = result.error;
          if (err.getErrno() === SystemErrno.ENOENT) {
            const slash = immutableLastIndexOfChar(staging, ch("/"));
            if (slash === null) throw new ThrownSysErrorError(err);
            destinationDir.makePath(cut(staging, 0, slash));
            break done2;
          }
        }
        if (result instanceof ThrownSysErrorError) throw result;
        return;
      }
    }
    mkdirat_Dir(destinationDir, staging, 493);
  }

  /** `owner` provides the lockfile. It's `null` on a thread pool thread. */
  install(
    this: Pinned<PackageFiles>,
    stagingMode: Staging,
    skipDelete: boolean,
    destinationDir: Pinned<Dir>,
    method_: Method,
    resolutionTag: Tag,
    owner: Pinned<PackageInstall> | null,
  ): InstallResult {
    const dest = this.destinationDirSubpath;
    using stagingBuf = pinned(pathBufferPoolGet());
    if (stagingMode.kind !== StagingKind.Off) {
      const staging = bufPrintZ(stagingBuf.buf, displayed(new StagingPath(dest, stagingMode)));
      if (staging !== null) {
        if (
          !(
            failureOf(() => PackageFiles.makeStagingDir(destinationDir, staging, method_, skipDelete), ThrownSysErrorError) instanceof
            ThrownSysErrorError
          )
        ) {
          const staging2 = RemoveOnDrop.new<Bytes, Pinned<Dir>>(destinationDir, staging, true);
          let staging2Lives = true;
          try {
            const destinationDirSubpath = staging2.name;
            if (destinationDirSubpath === null) unreachable();
            const staged = new PackageFiles(this.cacheDir, this.cacheDirPath, this.cacheDirSubpath, destinationDirSubpath).installInto(
              destinationDir,
              method_,
              resolutionTag,
              owner,
            );
            if (staged.kind === InstallResultKind.Failure) return staged;
            let result: true | ThrownSysErrorError;
            try {
              const dir = destinationDir.fd;
              const staging = staging2.name;
              if (staging === null) unreachable();
              renameStagingIntoPlace(dir, staging, dest);
              result = true;
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              result = e;
            }
            if (!(result instanceof ThrownSysErrorError)) {
              staging2Lives = false;
              staging2.keep(ownDrop_3);
              return { kind: InstallResultKind.Success };
            }
          } finally {
            if (staging2Lives) staging2.drop_3();
          }
        }
      }
    }
    // No staging (`Staging.Off`, `dest` is occupied, the rename is refused): link in place.
    return this.installInto(destinationDir, method_, resolutionTag, owner);
  }

  installInto(
    this: Pinned<PackageFiles>,
    destinationDir: Pinned<Dir>,
    method_: Method,
    resolutionTag: Tag,
    owner: Pinned<PackageInstall> | null,
  ): InstallResult {
    const result = this.linkFilesInto(destinationDir, method_, resolutionTag);
    if (resolutionTag === TAG_Folder && result.kind === InstallResultKind.Success && owner !== null)
      new PackageInstall(
        owner.cacheDir,
        owner.cacheDirPath,
        owner.cacheDirSubpath,
        this.destinationDirSubpath,
        owner.packageName,
        owner.packageVersion,
        owner.patch,
        owner.nodeModules,
        owner.lockfile,
      ).linkBundledInto(destinationDir);
    return result;
  }

  linkFilesInto(this: Pinned<PackageFiles>, destinationDir: Pinned<Dir>, method_: Method, resolutionTag: Tag): InstallResult {
    // A folder is hardlinked instead of cloned, so that edits to it show up in the copy. It
    // also may not be on the same file system as the cache.
    const isFolder = resolutionTag === TAG_Folder;
    const skipDirs: Lasting<Bytes[]> = isFolder ? [Z] : [];
    const method = isFolder && method_ === Method.Clonefile ? Method.Hardlink : method_;
    let result: InstallResult | ThrownInstallErrorError;
    switch (method) {
      case Method.Clonefile:
      case Method.ClonefileEachDir:
        result = { kind: InstallResultKind.Success };
        break;
      case Method.Hardlink:
        result = installWithHardlink(this, destinationDir, skipDirs);
        break;
      case Method.Symlink:
        result = this.installWithSymlink(destinationDir, skipDirs);
        break;
      default:
        // TODO: linux io_uring
        result = this.installWithCopyfile(destinationDir, skipDirs);
        break;
    }
    if (!(result instanceof ThrownInstallErrorError)) return result;
    if (
      result instanceof ThrownInstallErrorError &&
      (result.error.kind === ErrorKind.NotSupported || result.error.kind === ErrorKind.NotSameFileSystem)
    ) {
      if (!isFolder) int(swapWord(SUPPORTED_METHOD, u64(3)) & 255n);
      return this.installWithCopyfile(destinationDir, skipDirs);
    }
    if (result instanceof ThrownInstallErrorError && result.error.kind === ErrorKind.Sys && result.error.value === SystemErrno.ENOENT) {
      const err: InstallErrorError = result.error;
      return installResultFail(err, Step.OpeningCacheDir);
    }
    if (!(result instanceof ThrownInstallErrorError)) unreachable();
    const err: InstallErrorError = result.error;
    return installResultFail(err, Step.CopyingFiles);
  }
}

export type Patch = u64;

const OUT: Bytes = kept(letters("node_modules\u0000"));

export class Summary implements Value {
  constructor(
    public fail: u32,
    public success: u32,
    public skipped: u32,
    public successfullyInstalled: Pinned<DynamicBitSet> | null,
    /**
     * Package name hash -> number of scripts skipped.
     * Multiple versions of the same package might add to the count, and each version
     * might have a different number of scripts
     */
    readonly packagesWithBlockedScripts: Inline<Pinned<ArrayHashMap<u32, usize>>>,
    /** Set when this install replaced the tree of the other linker. */
    public oldModules: Bytes | null,
    /** Set by the hoisted linker only. A copy of `tree::Builder.places`. */
    readonly places: Inline<Pinned<Vec<[u64, u32]>>>,
    readonly offlineMisses: Inline<Pinned<OfflineMisses>>,
  ) {}

  moved(): Summary {
    return new Summary(
      this.fail,
      this.success,
      this.skipped,
      this.successfullyInstalled,
      this.packagesWithBlockedScripts.moved(),
      this.oldModules,
      this.places.moved(),
      this.offlineMisses.moved(),
    );
  }

  become(this: Pinned<Summary>, other: Summary): void {
    this.fail = other.fail;
    this.success = other.success;
    this.skipped = other.skipped;
    this.successfullyInstalled = other.successfullyInstalled;
    this.packagesWithBlockedScripts.become(other.packagesWithBlockedScripts);
    this.oldModules = other.oldModules;
    this.places.become(other.places);
    this.offlineMisses.become(other.offlineMisses);
  }

  static default(): Summary {
    "use inline";
    return new Summary(
      /* fail */ 0,
      /* success */ 0,
      /* skipped */ 0,
      /* successfullyInstalled */ null,
      /* packagesWithBlockedScripts */ ArrayHashMap.default2<u32, usize, AutoContext, typeof AutoContext>(AutoContext),
      /* oldModules */ null,
      /* places */ new Vec<[u64, u32]>(),
      OfflineMisses.default(),
    );
  }
}

const Z: Bytes = zStrFromSliceWithNul(OUT);

/**
 * Only used with `--offline`. Has one entry per folder. `reportOfflineMisses` decides which ones
 * are errors.
 */
export class OfflineMisses implements Value {
  constructor(
    /** Packages that are neither installed nor in the cache. */
    readonly missing: Inline<Pinned<Vec<u32>>>,
    /** Already installed. */
    readonly inPlace: Inline<Pinned<Vec<u32>>>,
  ) {}

  moved(): OfflineMisses {
    return new OfflineMisses(this.missing.moved(), this.inPlace.moved());
  }

  become(this: Pinned<OfflineMisses>, other: OfflineMisses): void {
    this.missing.become(other.missing);
    this.inPlace.become(other.inPlace);
  }

  static default(): OfflineMisses {
    "use inline";
    return new OfflineMisses(new Vec<u32>(), new Vec<u32>());
  }

  push(this: Pinned<OfflineMisses>, packageId: u32): void {
    this.missing.push(packageId);
  }
}

export function methodmapGet(packageInstallComptimeStringMapMETHODMAP: true, key: Bytes): Method | null {
  const at = methodmapKeyIndex(key);
  return at < 5 ? GET_TABLE_2[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function methodmapKeyIndex(key: Bytes): u32 {
  "use inline";
  switch (key.length) {
    case 7:
      if (isText(key, "symlink")) return 4;
      return 0xffffffff;
    case 8:
      if (isText(key, "copyfile")) return 3;
      if (isText(key, "hardlink")) return 2;
      return 0xffffffff;
    case 9:
      if (isText(key, "clonefile")) return 0;
      return 0xffffffff;
    case 18:
      if (isText(key, "clonefile_each_dir")) return 1;
      return 0xffffffff;
    default:
      return 0xffffffff;
  }
}

/**
 * Decode the `AtomicU8` repr back into a `Method`. Stored via
 * `Method::* as u8` so the value is always a valid discriminant.
 */
export function methodFromU8(n: u8): Method {
  "use inline";
  // Was @enumFromInt; cold atomic-load decode so the panic branch is fine.
  switch (n) {
    case 0:
      return Method.Clonefile;
    case 1:
      return Method.ClonefileEachDir;
    case 2:
      return Method.Hardlink;
    case 3:
      return Method.Copyfile;
    case 4:
      return Method.Symlink;
    default:
      unreachable();
  }
}

export function methodIsSupported(self: Method): boolean {
  "use inline";
  switch (self) {
    case Method.Clonefile:
    case Method.ClonefileEachDir:
      return false;
    case Method.Hardlink:
    case Method.Copyfile:
      return true;
    default:
      return true;
  }
}

class Failure implements Value {
  constructor(
    readonly err: InstallErrorError,
    readonly step: Step,
    /** The file the copyfile backend stopped at, for `InstallResult.report`. */
    readonly file: Inline<Pinned<Buf>>,
  ) {}

  static boxed(err: InstallErrorError, step: Step): Pinned<Failure> {
    return new Failure(err, step, new Buf());
  }

  isPackageMissingFromCache(this: Pinned<Failure>): boolean {
    "use inline";
    return (
      (equalsError(this.err, { kind: ErrorKind.Sys, value: SystemErrno.ENOENT }) || this.err.kind === ErrorKind.FileNotFound) &&
      this.step === Step.OpeningCacheDir
    );
  }
}

export const enum InstallResultKind {
  Success,
  Failure,
}
export type InstallResult =
  { readonly kind: InstallResultKind.Success } | { readonly kind: InstallResultKind.Failure; readonly value: Pinned<Failure> };

export function installResultFail(err: InstallErrorError, step: Step): InstallResult {
  return { kind: InstallResultKind.Failure, value: Failure.boxed(err, step) };
}

/**
 * Prints the details that a backend recorded in addition to the error itself. The backend may
 * have run on a thread pool thread.
 */
export function installResultReport(self: InstallResult): InstallResult {
  if (self.kind === InstallResultKind.Failure) {
    const failure = self.value;
    if (failure.file.length !== 0) {
      const p = errorName(failure.err);
      const failureP = failure.file.bytes();
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}: could not copy ${formatted(f => escapeControlCharsFmt_BStr(failureP, f))}: ${p}\n`,
      );
    }
  }
  return self;
}

export const enum Step {
  OpeningCacheDir,
  OpeningDestDir,
  CopyingFiles,
  LinkingDependency,
}

/** "error: failed {s} for package" */
export function stepName(self: Step): Bytes {
  "use inline";
  switch (self) {
    case Step.CopyingFiles:
      return letters("copying files from cache to destination");
    case Step.OpeningCacheDir:
      return letters("opening cache/package/version dir");
    case Step.OpeningDestDir:
      return letters("opening node_modules/package dir");
    default:
      return letters("linking dependency/workspace to node_modules");
  }
}

/**
 * Controls whether an install links packages through a `StagingPath`, and how it names those
 * folders.
 */
export const enum StagingKind {
  Off,
  /**
   * This install holds the project's lock. It uses fixed names, which the next install cleans
   * up.
   */
  Locked,
  /**
   * This install doesn't hold the lock, so it uses unique names derived from this seed. If it's
   * killed, its leftovers stay until `bun prune`.
   */
  Unlocked,
}
export type Staging =
  { readonly kind: StagingKind.Off } | { readonly kind: StagingKind.Locked } | { readonly kind: StagingKind.Unlocked; readonly value: u64 };

/** A `flock` on the root `node_modules`. It also covers the workspaces' `node_modules`. */
export class StagingLock implements Value {
  constructor(
    readonly mode: Staging,
    /**
     * True if another install holds the lock. If this is false and the install is `Unlocked`,
     * directories can't be locked here (Windows, NFS).
     */
    readonly isBusy: boolean,
    readonly _nodeModules: Pinned<Dir> | null,
  ) {}

  /** Never waits. The cwd is the project's root. */
  static acquire(): StagingLock {
    const nodeModules: Pinned<Dir> | null = orNull(() => Dir.open(letters("node_modules")), ThrownSysErrorError);
    let resultLives = true;
    try {
      const locked: boolean | null =
        nodeModules !== null ? orNull(() => flock(nodeModules.fd, FileLockMode.Exclusive, true), ThrownSysErrorError) : null;
      const mode: Staging = locked === true ? { kind: StagingKind.Locked } : { kind: StagingKind.Unlocked, value: fastRandom() };
      const isBusy = locked === false;
      resultLives = false;
      return new StagingLock(mode, isBusy, nodeModules);
    } finally {
      if (resultLives) {
        if (nodeModules !== null) nodeModules.drop();
      }
    }
  }
}

/** The sibling `.bun-tmp-<hash>` a package is linked in before it is renamed onto its real path. */
export class StagingPath implements Value {
  constructor(
    readonly first: Bytes,
    readonly second: Staging,
  ) {}

  fmt(f: Formatter): true | null {
    const second = this.second;
    const seed = second.kind === StagingKind.Unlocked ? second.value : 0n;
    const lastIndex = immutableLastIndexOfChar(this.first, ch("/"));
    const nameStart = lastIndex !== null ? lastIndex + 1 : 0;
    // Use a hash, because the name itself may already be NAME_MAX bytes long.
    const scope = cut(this.first, 0, nameStart);
    const how = Formatter.with(1761607712, 16, null);
    f.add(`${asUtf8(scope)}${STAGING_PATH_PREFIX}${how.number(hashWithSeed(seed, this.first).toString(16), "0x")}`);
    return true;
  }
}

export const STAGING_PATH_PREFIX: string = ".bun-tmp-";

/** Renames a fully linked `StagingPath` (relative to `dir`) onto `dest`, which has to be free. */
export function renameStagingIntoPlace(dir: Fd, staging: Bytes, dest: Bytes): void {
  try {
    renameRetryRename(dir, staging, dir, dest);
  } catch (e) {
    if (!(e instanceof ThrownRenameError)) throw e;
    throw new ThrownSysErrorError(e.error.err);
  }
}

export const SUPPORTED_METHOD = new Atomic(u64(2));

/**
 * What `initInstallDir` opens for one package install. `walker` owns the
 * cache directory it walks.
 */
class InstallDirState implements Value {
  constructor(
    readonly walker: Inline<Pinned<Walker>>,
    readonly subdir: Inline<Pinned<Dir>>,
  ) {}

  dropSelf(this: Pinned<InstallDirState>): void {
    dropWalker(this.walker);
    this.subdir.drop();
  }
}

/** Open a directory handle relative to `dir`. */
export function openDir(dir: Fd, subpath: Bytes): Pinned<Dir> | ThrownInstallErrorError {
  try {
    return Dir.fromFd(openDirAt(dir, subpath));
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
  }
}

/** Like `Dir.makeOpenPath`, but doesn't follow a symlink at the last component. */
export function makeOpenRealDir(base: Pinned<Dir>, subPath: Bytes): Dir {
  const result = caught(() => base.openAtWith(subPath, RDONLY | O_CLOEXEC | NOFOLLOW), ThrownSysErrorError);
  if (!(result instanceof ThrownSysErrorError) || result.error.getErrno() !== SystemErrno.ENOENT) {
    done2: {
      if (result instanceof ThrownSysErrorError) {
        const err = result.error;
        const errno = err.getErrno();
        if (errno === SystemErrno.ENOTDIR || errno === SystemErrno.ELOOP) {
          // Linux and macOS return these errors for a symlink.
          removePlantedLink(base, subPath);
          break done2;
        }
      }
      if (result instanceof ThrownSysErrorError) throw result;
      return result.moved();
    }
  }
  base.makePath(subPath);
  return base.openAtWith(subPath, RDONLY | O_CLOEXEC | NOFOLLOW).moved();
}

/**
 * Returns true if `dest` is still a hardlinked copy of `src`, which means both have the same entry
 * names and inodes. `rel` is the path of `src` inside the `file:` folder.
 */
function isHardlinkedCopy(root: Pinned<FolderRoot>, rel: Pinned<Buf>, src: Pinned<Dir>, dest: Pinned<Dir>): boolean {
  // Lists each entry name followed by its inode number, or 0 for a directory. `folder` is `Some`
  // when `dir` is in the source folder and `null` when it is in the copy.
  const srcEntries = list(src, [root, rel]);
  const destEntries = list(dest, null);
  if (!(srcEntries !== null && destEntries !== null)) return false;
  if (!isSameList(srcEntries.all(), destEntries.all(), (x, y) => isSame(x, y))) return false;
  const all = srcEntries.all();
  let found: boolean = true;
  for (const item of all) {
    const at = item.length - INO_LEN;
    const name = cut(item, 0, at);
    const ino = cut(item, at);
    let holds: boolean;
    if (!isSame(ino, zeros(8))) {
      holds = true;
    } else {
      const flags = RDONLY | O_CLOEXEC | NOFOLLOW;
      const result = caught(() => src.openAtWith(name, flags), ThrownSysErrorError);
      const result2 = caught(() => dest.openAtWith(name, flags), ThrownSysErrorError);
      if (!(result instanceof ThrownSysErrorError) && !(result2 instanceof ThrownSysErrorError)) {
        try {
          try {
            const dirLen = rel.length;
            rel.add(name);
            rel.push(ch("/"));
            const same = isHardlinkedCopy(root, rel, result, result2);
            rel.truncate(dirLen);
            holds = same;
          } finally {
            result2.drop();
          }
        } finally {
          result.drop();
        }
      } else {
        const rest: [Pinned<Dir> | ThrownSysErrorError, Pinned<Dir> | ThrownSysErrorError] = [result, result2];
        try {
          holds = false;
        } finally {
          const x = rest[0];
          if (!(x instanceof ThrownSysErrorError)) x.drop();
          const restX = rest[1];
          if (!(restX instanceof ThrownSysErrorError)) restX.drop();
        }
      }
    }
    if (!holds) {
      found = false;
      break;
    }
  }
  return found;
}

const INO_LEN: usize = 8;

function list(dir: Pinned<Dir>, folder: [Pinned<FolderRoot>, Pinned<Buf>] | null): Pinned<Vec<Bytes>> | null {
  const entries = pinned(new Vec<Bytes>());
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
    const name = entry.name;
    const kind = entryKind(dir, name, entry.kind);
    let ino: u64;
    switch (kind) {
      case FileKind.File:
        ino = entry.ino;
        break;
      case FileKind.Directory:
        if (isText(name, "node_modules")) continue;
        ino = 0n;
        break;
      case FileKind.Unknown:
        return null;
      case FileKind.SymLink:
        if (!isText(name, "node_modules")) {
          // For a symlink in the source folder, list what `layFolderLinks` creates for it
          // in the copy, because that is what the copy is expected to contain.
          let link: FolderLink;
          if (folder !== null) {
            const [root, rel] = folder;
            const root2 = root.get();
            if (root2 === null) return null;
            const dirLen = rel.length;
            rel.add(name);
            const link2 = folderLinkOf(root2, rel.bytes(), dirLen, dir);
            rel.truncate(dirLen);
            link = link2;
          } else {
            const dirLink = readLink(dir, name);
            if (dirLink === null) return null;
            link = { kind: FolderLinkKind.Link, value: dirLink };
          }
          const folderLink = link;
          switch (folderLink.kind) {
            case FolderLinkKind.Link: {
              const text = folderLink.value;
              const link = pinned(concat(name, letters("/"), text, repeated(255, 8)));
              entries.push(link.bytes());
              continue;
            }
            case FolderLinkKind.File: {
              const target = pinned(folderLink.second.copy());
              ino = target.stIno;
              break;
            }
            case FolderLinkKind.LeftOut:
              // The backends skip these.
              continue;
          }
          break;
        }
        continue;
      default:
        continue;
    }
    const buffer = pinned(concat(name, bytesOf64(ino)));
    entries.push(buffer.bytes());
  }
  sortNames(entries);
  return entries;
}

export function isLinkedFolder(src: Pinned<Dir>, dest: Pinned<Dir>): boolean {
  const result = caught(() => fstat(dest.fd), ThrownSysErrorError);
  const result2 = caught(() => fstat(src.fd), ThrownSysErrorError);
  if (!(!(result instanceof ThrownSysErrorError) && !(result2 instanceof ThrownSysErrorError))) return false;
  const destStat = pinned(result.copy());
  const srcStat = pinned(result2.copy());
  // Inode numbers are only comparable on the same device. If both are the same directory, `dest`
  // is a link to the folder, not a copy of it.
  return (
    destStat.stDev === srcStat.stDev &&
    destStat.stIno !== srcStat.stIno &&
    isHardlinkedCopy(pinned(new FolderRoot(src, null)), pinned(new Buf()), src, dest)
  );
}

/**
 * Real paths to compare a symlink's resolved target against. `top_level_dir` cannot be used for
 * this because it may contain symlinks itself.
 */
class RealPaths implements Value {
  constructor(
    readonly folder: Bytes,
    readonly project: Bytes,
  ) {}
}

/**
 * The `RealPaths` of a `file:` folder. They are resolved when the first symlink is found, because
 * most folders have no symlinks.
 */
class FolderRoot implements Value {
  constructor(
    public first: Pinned<Dir>,
    public second: RealPaths | null,
  ) {}

  get(this: Pinned<FolderRoot>): RealPaths | null {
    if (this.second === null) {
      const fdPath = pinned(pathBufferPoolGet());
      try {
        const real = pinned(pathBufferPoolGet());
        try {
          const fdPath2: Bytes | null = orNull(() => getFdPathZ(this.first.fd, fdPath.buf), ThrownSysErrorError);
          if (fdPath2 === null) return null;
          const orNull2: Bytes | null = orNull(() => realpath(fdPath2, real.buf), ThrownSysErrorError);
          if (orNull2 === null) return null;
          const folder = kept(orNull2);
          const project = LinkedMembers.realPathOf(letters("."));
          if (project.length === 0) return null;
          this.second = new RealPaths(folder, project);
        } finally {
          real.drop();
        }
      } finally {
        fdPath.drop();
      }
    }
    return this.second;
  }
}

/**
 * Recreates the symlinks of `folder` in `dest`, its installed copy, because the install backends
 * skip them. Only call this for a folder that the user named. Returns a warning per omitted link.
 */
export function layFolderLinks(folder: Bytes, dest: Pinned<Dir>): Vec<Bytes> {
  const leftOut = pinned(new Vec<Bytes>());
  const result = caught(() => Dir.open(folder), ThrownSysErrorError);
  if (!(result instanceof ThrownSysErrorError)) {
    using src = result;
    const root = pinned(new FolderRoot(src, null));
    layLinksBelow(root, pinned(new Buf()), src, dest, leftOut);
  }
  sortNames(leftOut);
  const all = leftOut.all();
  for (let i = 0; i < all.length; i++) {
    const buffer = pinned(concat(letters("skipping link "), folder, letters("/"), all[i]));
    all[i] = buffer.bytes();
  }
  return leftOut.moved();
}

/** `rel` is the path of `src` inside the folder. It is either empty or ends with a slash. */
function layLinksBelow(root: Pinned<FolderRoot>, rel: Pinned<Buf>, src: Pinned<Dir>, dest: Pinned<Dir>, leftOut: Pinned<Vec<Bytes>>): void {
  const flags = RDONLY | O_CLOEXEC | NOFOLLOW;
  const dirLen = rel.length;
  const iter = pinned(iterateDir(src.fd));
  for (;;) {
    const result = caught(() => iter.next(), ThrownSysErrorError);
    if (!(!(result instanceof ThrownSysErrorError) && result !== null)) break;
    const entry = result;
    const name = entry.name;
    if (isText(name, "node_modules")) continue;
    rel.truncate(dirLen);
    rel.add(name);
    const kind = entryKind(src, name, entry.kind);
    if (kind === FileKind.Directory) {
      const result = caught(() => src.openAtWith(name, flags), ThrownSysErrorError);
      const result2 = caught(() => dest.openAtWith(name, flags), ThrownSysErrorError);
      const held: [Pinned<Dir> | ThrownSysErrorError, Pinned<Dir> | ThrownSysErrorError] = [result, result2];
      let held2PartLives = true;
      let held2PartLives2 = true;
      try {
        if (!(held[0] instanceof ThrownSysErrorError) && !(held[1] instanceof ThrownSysErrorError)) {
          const src = held[0];
          const dest = held[1];
          held2PartLives = false;
          held2PartLives2 = false;
          try {
            try {
              rel.push(ch("/"));
              layLinksBelow(root, rel, src, dest, leftOut);
            } finally {
              dest.drop();
            }
          } finally {
            src.drop();
          }
        }
      } finally {
        if (held2PartLives) {
          const gone = held[0];
          if (!(gone instanceof ThrownSysErrorError)) gone.drop();
        }
        if (held2PartLives2) {
          const gone = held[1];
          if (!(gone instanceof ThrownSysErrorError)) gone.drop();
        }
      }
    } else if (kind === FileKind.SymLink) {
      const root2 = root.get();
      if (root2 !== null) {
        const result = failureOf(() => layLink(root2, rel.bytes(), dirLen, src, dest), ThrownStr);
        if (result instanceof ThrownStr) {
          const why = result.error;
          const all = pinned(new Buf());
          const bytess: Lasting<Bytes[]> = [rel.bytes(), letters(": "), bytesNear(why)];
          for (const item of bytess) all.add(item);
          leftOut.push(all.bytes());
        }
      }
    }
  }
  rel.truncate(dirLen);
}

/**
 * Returns the part of `real` that follows the directory `root`, or `null` if `real` is not inside
 * `root`. Both must be real paths.
 */
function pathBelow(root: Bytes, real: Bytes): Bytes | null {
  "use inline";
  // `stripPrefix` ignores case on Windows, but real paths have to match exactly.
  const rest = bunPathsStripPrefix(real, root);
  return rest !== null && startsWith(real, root) ? rest : null;
}

function readLink(dir: Pinned<Dir>, name: Bytes): Bytes | null {
  const text = pinned(pathBufferPoolGet());
  let textLives = true;
  try {
    const len: usize | null = orNull(() => readlinkat_Dir(dir, zBoxAsZstr(zBoxFromBytes(name)), text.buf), ThrownSysErrorError);
    if (len === null) return null;
    return len < 4096 ? kept(cut(text.buf, 0, len)) : null;
  } finally {
    if (textLives) text.drop();
  }
}

/**
 * What a symlink in a `file:` folder becomes in the installed copy. A symlink in the copy never
 * points outside the copy, and a file is only copied from the folder or the project.
 */
const enum FolderLinkKind {
  /** A symlink with this target text. */
  Link,
  /** A hardlink to the file at this real path, or a copy of it. */
  File,
  LeftOut,
}
type FolderLink =
  | { readonly kind: FolderLinkKind.Link; readonly value: Bytes }
  | { readonly kind: FolderLinkKind.File; readonly first: Bytes; readonly second: Pinned<Stat> }
  | { readonly kind: FolderLinkKind.LeftOut; readonly value: string };

/**
 * Decides what the symlink at `rel` in the folder becomes in the copy. `src` is the symlink's
 * parent directory, and `rel[dir_len..]` is its name there.
 */
function folderLinkOf(paths: RealPaths, rel: Bytes, dirLen: usize, src: Pinned<Dir>): FolderLink {
  const root = paths.folder;
  using realBuf = pinned(pathBufferPoolGet());
  let real: Bytes | ThrownSysErrorError;
  try {
    const self = pinned(GenericPath.fromParts([root, rel]));
    real = realpath(self.asSlice(), realBuf.buf);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    real = e;
  }
  if (!!(real instanceof ThrownSysErrorError)) return NOWHERE();
  const realZ = zBoxFromBytes(real);
  const result2 = caught(() => stat(zBoxAsZstr(realZ)), ThrownSysErrorError);
  if (!!(result2 instanceof ThrownSysErrorError)) return NOWHERE();
  const target = pinned(result2.copy());
  // The install backends skip `node_modules`, so a target inside one is not in the copy.
  // Windows keeps no link, so nothing has to be there.
  const rest = pathBelow(root, real);
  let inFolder: boolean;
  if (rest !== null) {
    const iterator = pinned(bunPathsComponents(rest));
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (isText(next, "node_modules")) {
        found = true;
        break;
      }
    }
    inFolder = !found;
  } else {
    inFolder = false;
  }
  // A symlink is kept only if both its resolved target and its literal text stay in the
  // folder. The text alone is not enough, because it can pass through another symlink.
  if (inFolder) {
    const text = readLink(src, cut(rel, dirLen));
    if (text !== null && !isAbsolute(text) && !pathClimbsOut(concat(cut(rel, 0, dirLen), text).bytes())) {
      return { kind: FolderLinkKind.Link, value: text };
    }
  }
  if (kindFromMode(target.stMode) !== FileKind.File) {
    return { kind: FolderLinkKind.LeftOut, value: "directory links must be relative and stay inside the folder" };
  }
  // A project at `/` (common in containers) must not make every file count as inside it.
  const inProject = !isText(paths.project, "/") && pathBelow(paths.project, real) !== null;
  if (!inFolder && !inProject) return { kind: FolderLinkKind.LeftOut, value: "target is outside the project" };
  return { kind: FolderLinkKind.File, first: realZ, second: target.copy() };
}

function NOWHERE(): FolderLink {
  return { kind: FolderLinkKind.LeftOut, value: "target does not exist" };
}

function layLink(root: RealPaths, rel: Bytes, dirLen: usize, src: Pinned<Dir>, dest: Pinned<Dir>): void {
  const name = zBoxFromBytes(cut(rel, dirLen));
  failureOf(() => dest.deleteTree(zBoxAsBytes(name)), ThrownSysErrorError);
  const folderLink = folderLinkOf(root, rel, dirLen, src);
  switch (folderLink.kind) {
    case FolderLinkKind.Link: {
      const text = folderLink.value;
      try {
        symlinkat_Dir(zBoxAsZstr(zBoxFromBytes(text)), dest, zBoxAsZstr(name));
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownStr("failed to create link");
      }
      return;
    }
    case FolderLinkKind.File: {
      const real = folderLink.first;
      const target = pinned(folderLink.second.copy());
      const result = failureOf(() => linkat(fdCwd(), zBoxAsZstr(real), dest, zBoxAsZstr(name)), ThrownSysErrorError);
      if (!(result instanceof ThrownSysErrorError)) return;
      try {
        const open = pinned(File.open(zBoxAsZstr(real), RDONLY | O_CLOEXEC, 0));
        const f = (from: Pinned<File>): void => {
          try {
            const to = dest.createFileZ(zBoxAsZstr(name), CreateFlags.default());
            try {
              failureOf(() => fchmod(to.handle, target.stMode), ThrownSysErrorError);
              copyFile(from.handle, to.handle);
              return;
            } finally {
              to.drop();
            }
          } finally {
            from.drop();
          }
        };
        f(open);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownStr("failed to copy target");
      }
      return;
    }
    case FolderLinkKind.LeftOut: {
      const why = folderLink.value;
      throw new ThrownStr(why);
    }
  }
}

export class LinkJob implements Value {
  readonly resultAt: Inline<Lasting<(InstallResult | null)[]>, 1>;

  get result(): InstallResult | null {
    return this.resultAt[0];
  }

  set result(x: InstallResult | null) {
    this.resultAt[0] = x;
  }

  constructor(
    /** A package that is nested in two places has its dependencies, with the same ids, in two trees. */
    public treeId: u32,
    public dependencyId: u32,
    /** The `node_modules` to install into. The creator of the batch keeps it open. */
    public treeDir: Fd,
    public cache: CacheDirectory,
    public cacheDirSubpath: Bytes,
    public destinationDirSubpath: Bytes,
    /** See `PackageInstaller.copyTrees`. */
    public copy_: boolean,
    public skipDelete: boolean,
    /**
     * Generated on the main thread, because `fastRandom` returns the same numbers on every
     * thread.
     */
    public random: u64,
    public resolutionTag: Tag,
    result: InstallResult | null,
  ) {
    this.resultAt = [result];
  }

  moved(): LinkJob {
    return new LinkJob(
      this.treeId,
      this.dependencyId,
      this.treeDir,
      this.cache,
      this.cacheDirSubpath,
      this.destinationDirSubpath,
      this.copy_,
      this.skipDelete,
      this.random,
      this.resolutionTag,
      this.result,
    );
  }

  become(this: Pinned<LinkJob>, other: LinkJob): void {
    this.treeId = other.treeId;
    this.dependencyId = other.dependencyId;
    this.treeDir = other.treeDir;
    this.cache = other.cache;
    this.cacheDirSubpath = other.cacheDirSubpath;
    this.destinationDirSubpath = other.destinationDirSubpath;
    this.copy_ = other.copy_;
    this.skipDelete = other.skipDelete;
    this.random = other.random;
    this.resolutionTag = other.resolutionTag;
    this.result = other.result;
  }
}

/**
 * Jobs that are linked in parallel. No destination equals or contains another one, and nothing
 * exists at any of them.
 */
export class LinkBatch implements Value {
  constructor(
    readonly jobs: Inline<Pinned<Records<LinkJob>>>,
    readonly staging: Staging,
  ) {}

  link(this: Pinned<LinkBatch>, job: Pinned<LinkJob>): void {
    const method = job.copy_ ? Method.Copyfile : PackageInstall.supportedMethod();
    // Move the old package aside right before linking, so it's only missing for as long as
    // linking takes.
    const treeDir = sysDirBorrow(job.treeDir);
    const old = job.skipDelete ? null : moveAside(treeDir, zBoxAsZstr(job.destinationDirSubpath), job.random);
    try {
      const room = pinned(
        new PackageFiles(
          job.cache.handle.fd,
          zBoxAsZstr(job.cache.path),
          zBoxAsZstr(job.cacheDirSubpath),
          zBoxAsZstr(job.destinationDirSubpath),
        ),
      );
      const result = room.install(this.staging, job.skipDelete, treeDir, method, job.resolutionTag, null);
      bunThreadingAfterTasks(() => {
        let isSet = false;
        const turn = beginOnce(addressOfElement(job.resultAt, 0));
        try {
          if (job.resultAt[0] === null) {
            job.resultAt[0] = result;
            isSet = true;
          }
        } finally {
          endOnce(turn);
        }
      });
      return;
    } finally {
      if (old !== null) old.drop_5();
    }
  }
}

/** Contains a git package's commit or a tarball's integrity. Both linkers read it. */
export const BUN_TAG: Bytes = bytesOf(".bun-tag");

/** Returns true if an installed tarball's `.bun-tag` matches the integrity in bun.lock. */
export function tarballTagMatches(tag: Bytes, integrity: Pinned<Integrity>, skipsVerify: boolean): boolean {
  "use inline";
  // A copy installed with `--no-verify` has an empty tag.
  return isSame(integrity.sri(zeros(95)), tag) || (skipsVerify && tag.length === 0);
}

function copyFailed(err: InstallErrorError, path: Bytes, file: Pinned<Buf>): InstallErrorError {
  "use cold";
  file.addText(displayed(fmtOsPath(path, PathFormatOptions.default())));
  return err;
}

function installWithCopyfileCopy(
  destinationDir_: Pinned<Dir>,
  walker: Pinned<Walker>,
  failedFile: Pinned<Buf>,
): true | ThrownInstallErrorError {
  let copyFileState: LinuxCopyFileState = linuxCopyFileStateDefault();
  for (;;) {
    let walkerEntry: WalkerEntry | null;
    try {
      walkerEntry = walker.next();
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
    }
    if (walkerEntry === null) break;
    if (walkerEntry.kind !== FileKind.File) continue;
    let inFile2: Pinned<CloseOnDrop>;
    try {
      inFile2 = CloseOnDrop.new(openat(walkerEntry.dir, walkerEntry.basename, RDONLY, 0));
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
    }
    using inFile: Pinned<CloseOnDrop> = inFile2;
    let result: Pinned<CloseOnDrop> | ThrownSysErrorError;
    try {
      const path = walkerEntry.path;
      const result2 = caught(
        (): Pinned<CloseOnDrop> => CloseOnDrop.new(openat(destinationDir_.fd, path, WRONLY | CREAT | EXCL, 438)),
        ThrownSysErrorError,
      );
      if (result2 instanceof ThrownSysErrorError && result2.error.getErrno() === SystemErrno.EEXIST) {
        failureOf(() => unlinkat_Dir(destinationDir_, path), ThrownSysErrorError);
        result = CloseOnDrop.new(openat(destinationDir_.fd, path, WRONLY | CREAT | EXCL, 438));
      } else {
        if (result2 instanceof ThrownSysErrorError) throw result2;
        result = result2;
      }
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      result = e;
    }
    let outfile: Pinned<CloseOnDrop>;
    if (!(result instanceof ThrownSysErrorError)) {
      outfile = result;
    } else {
      const entryDirname = dirname(walkerEntry.path);
      if (entryDirname !== null) failureOf(() => makePath(destinationDir_, entryDirname), ThrownSysErrorError);
      try {
        const path = walkerEntry.path;
        // The file can be a hardlink of `inFile`, and O_TRUNC would empty both.
        const result = caught(
          (): Pinned<CloseOnDrop> => CloseOnDrop.new(openat(destinationDir_.fd, path, WRONLY | CREAT | EXCL, 438)),
          ThrownSysErrorError,
        );
        if (result instanceof ThrownSysErrorError && result.error.getErrno() === SystemErrno.EEXIST) {
          failureOf(() => unlinkat_Dir(destinationDir_, path), ThrownSysErrorError);
          outfile = CloseOnDrop.new(openat(destinationDir_.fd, path, WRONLY | CREAT | EXCL, 438));
        } else {
          if (result instanceof ThrownSysErrorError) throw result;
          outfile = result;
        }
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        const err = e.error;
        return new ThrownInstallErrorError(copyFailed(errorFromSysErrorError(err), walkerEntry.path, failedFile));
      }
    }
    using outfile2: Pinned<CloseOnDrop> = outfile;
    let stat2: Pinned<Stat>;
    try {
      stat2 = sysFileBorrow(inFile2.value).stat();
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
    }
    // Best effort: filesystems without permission bits reject fchmod.
    let result2: true | ThrownSysErrorError;
    try {
      fchmod(sysFileBorrow(outfile.value).handle, stat2.stMode);
      result2 = true;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      result2 = e;
    }
    try {
      const ref = new Ref<u8>(copyFileState);
      try {
        copyFileWithState(sysFileBorrow(inFile2.value).handle, sysFileBorrow(outfile.value).handle, ref);
      } finally {
        copyFileState = ref.value;
      }
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      const err = e.error;
      return new ThrownInstallErrorError(copyFailed(errorFromSysErrorError(err), walkerEntry.path, failedFile));
    }
  }
  return true;
}

function installWithHardlinkCopy(state: Pinned<InstallDirState>): true | ThrownInstallErrorError {
  const { subdir: destinationDir, walker } = state;
  for (;;) {
    let walkerEntry: WalkerEntry | null;
    try {
      walkerEntry = walker.next();
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
    }
    if (walkerEntry === null) break;
    const entry = walkerEntry;
    const kind = entry.kind;
    if (kind === FileKind.Directory) {
      try {
        makePath(destinationDir, entry.path);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
      }
    } else if (kind === FileKind.File) {
      // EACCES/EPERM: FUSE (e.g. Android SDCARD) does not support hardlinks
      const result = failureOf(() => linkat<Fd>(entry.dir, entry.basename, destinationDir.fd, entry.path), ThrownSysErrorError);
      if (result instanceof ThrownSysErrorError) {
        const err = result.error;
        if (err.getErrno() === SystemErrno.EEXIST) {
          failureOf(() => unlinkat_Dir(destinationDir, entry.path), ThrownSysErrorError);
          try {
            linkat<Fd>(entry.dir, entry.basename, destinationDir.fd, entry.path);
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            return new ThrownInstallErrorError(mapLinkatErr(e.error));
          }
        } else {
          return new ThrownInstallErrorError(mapLinkatErr(err));
        }
      }
    }
  }
  return true;
}

function mapLinkatErr(err: Pinned<SysErrorError>): InstallErrorError {
  const errno = err.getErrno();
  if (errno === SystemErrno.EXDEV || errno === SystemErrno.EACCES || errno === SystemErrno.EPERM || errno === SystemErrno.ENOTSUP) {
    return { kind: ErrorKind.NotSameFileSystem };
  }
  return errorFromSysErrorError(err);
}

function installWithSymlinkCopy(
  destinationDir: Pinned<Dir>,
  walker: Pinned<Walker>,
  sourceDir: Pinned<GenericPath<Pinned<HeapBackend>>>,
): true | ThrownInstallErrorError {
  for (;;) {
    let walkerEntry: WalkerEntry | null;
    try {
      walkerEntry = walker.next();
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
    }
    if (walkerEntry === null) break;
    const entry = walkerEntry;
    const kind = entry.kind;
    if (kind === FileKind.Directory) {
      try {
        makePath(destinationDir, entry.path);
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
      }
    } else if (kind === FileKind.File) {
      using made = pinned(sourceDir.pushScoped(entry.path));
      const target = made.path.asSlice();
      const result = failureOf(() => symlinkat(target, destinationDir.fd, entry.path), ThrownSysErrorError);
      if (result instanceof ThrownSysErrorError) {
        const err = result.error;
        if (err.getErrno() !== SystemErrno.EEXIST) return new ThrownInstallErrorError(errorFromSysErrorError(err));
        failureOf(() => unlinkat_Dir(destinationDir, entry.path), ThrownSysErrorError);
        try {
          symlinkat(target, destinationDir.fd, entry.path);
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
        }
      }
    }
  }
  return true;
}

/**
 * The prefix of the names that `moveAside` creates. If Bun is killed, these folders stay until
 * `bun prune`.
 */
export const MOVED_ASIDE_PREFIX: string = ".old-";

/**
 * Renames `subpath`, if it exists, to a name in `destinationDir` that's derived from `random`.
 * Can run on any thread.
 */
export function moveAside(destinationDir: Pinned<Dir>, subpath: Bytes, random: u64): Pinned<RemoveOnDrop<Bytes, Pinned<Dir>>> | null {
  const old = zBoxFromVec(Buf.ofText(`${MOVED_ASIDE_PREFIX}${formatted(f => hexBytesFmt(bytesOf64(random), f, false))}`));
  const result = failureOf(() => renameat<Fd, Fd>(destinationDir.fd, subpath, destinationDir.fd, zBoxAsZstr(old)), ThrownSysErrorError);
  if (!(result instanceof ThrownSysErrorError)) return RemoveOnDrop.new<Bytes, Pinned<Dir>>(destinationDir, old, true);
  if (result instanceof ThrownSysErrorError) {
    const err = result.error;
    if (err.getErrno() === SystemErrno.EXDEV) {
      // overlayfs can't rename a directory from a lower layer. Delete it instead, so the new
      // files don't mix with the old ones.
      failureOf(() => destinationDir.deleteTree(subpath), ThrownSysErrorError);
      // Either it doesn't exist or it has to stay. For example, the contents of a mount point
      // (EBUSY) aren't Bun's to delete.
      return null;
    }
  }
  return null;
}

class ThrownBoxPackageInstallFailure {
  constructor(readonly error: Pinned<Failure>) {}
}
