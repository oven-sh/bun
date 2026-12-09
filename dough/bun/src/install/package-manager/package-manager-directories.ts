"use on demand";
"use among threads";
import { Buf, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, bytesOf, cut, endsWithText, isSame, isText, kept, startsWithText } from "../../../rust/bytes.ts";
import { caught, failureOf, orNull, unfailing, unreachable } from "../../../rust/core.ts";
import { Formatter, formatted } from "../../../rust/formatting.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { beginOnce, endOnce } from "../../../rust/threads.ts";
import { only, pinned } from "../../../rust/vec.ts";
import { addressOfElement, catchUp, ch, letters, u64 } from "dough";
import { LOC_EMPTY, type Source } from "../../ast/index.ts";
import { BUN_DISABLE_SLOW_FILESYSTEM_WARNING, HOME, XDG_CACHE_HOME } from "../../bun-core/env-var.ts";
import {
  PathSep,
  bytesToHexLower,
  escapeControlCharsFmt_RedactedResolutionFormatterU642,
  forTerminal,
  itoa,
  rawFmt,
  u64HexFixed,
  u64HexVarLower,
} from "../../bun-core/fmt.ts";
import { crash, handleOom } from "../../bun-core/global.ts";
import { timerRead, timerStart } from "../../bun-core/index.ts";
import {
  Destination,
  enableAnsiColorsStderr,
  enableColorFor,
  err as outputErr,
  errGeneric,
  errSys,
  printTintedTo,
  printTo,
} from "../../bun-core/output.ts";
import { Progress } from "../../bun-core/progress.ts";
import { containsChar, copyZ } from "../../bun-core/string/immutable.ts";
import {
  type Fd,
  FileKind,
  NS_PER_MS,
  ZSTR_EMPTY,
  fdCwd,
  fdFmt,
  fdIsValid,
  zBoxAsBytes,
  zBoxAsZstr,
  zBoxFromVec,
  zStrFromSliceWithNul,
  zStrIsEmpty,
  zStrNulTerminate,
  zStrToZbox,
} from "../../bun-core/util.ts";
import { dropTmpfileZStrFd, put32 } from "../../common/members.ts";
import { ThrownNameTooLong } from "../../common/records.ts";
import { ownDrop_4 } from "../../common/traits.ts";
import type { Loader } from "../../dotenv/env-loader.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import type { Dependency, Repository } from "../../install-types/resolver-hooks.ts";
import { isLinkPath } from "../dependency.ts";
import { ErrorKind, type InstallErrorError, ThrownInstallErrorError, errorFromSysErrorError, errorFrom_391, errorName } from "../error.ts";
import { type Integrity, tagIsSupported, tagName } from "../integrity.ts";
import {
  type LoadResult,
  LoadResultKind,
  type Lockfile,
  LockfileFormat,
  loadResultLoadedFromBinaryLockfile,
  print_VecU8,
  replaceInCwd,
} from "../lockfile.ts";
import {
  multiArrayListItemsMeta,
  multiArrayListItemsMetaMut,
  multiArrayListItemsName,
  multiArrayListItemsResolution,
} from "../lockfile/package.ts";
import type { FolderCacheKey, Scope } from "../npm.ts";
import { Subcommand, envMut, logMut, verboseInstall as installPackageManagerVerboseInstall } from "../package-manager.ts";
import {
  DO_VERIFY_INTEGRITY,
  ENABLE_CACHE,
  LogLevel,
  OfflineMode,
  directoryFromEnv,
  doSaveLockfile,
  enableForceInstall,
  enableManifestCache,
  enableManifestCacheControl,
  logLevelShowProgress,
  openGlobalBinDir,
  openGlobalDir,
} from "./package-manager-options.ts";
import { scopeForPackageName } from "./package-manager-resolution.ts";
import type { PackageManager } from "./process-dependency-list.ts";
import { progressStringsSave } from "./progress-strings.ts";
import { DiskCacheCtx } from "../package-manifest-map.ts";
import {
  type ResolutionType,
  TAG_Folder,
  TAG_Git,
  TAG_Github,
  TAG_LocalTarball,
  TAG_Npm,
  TAG_RemoteTarball,
  TAG_Symlink,
  TAG_Workspace,
  type Tag,
} from "../resolution.ts";
import { exit } from "../../model/core.ts";
import { flush } from "../../model/core/output.ts";
import { asBytesWithNul, fastRandom } from "../../model/core/util.ts";
import { update } from "../../model/wyhash.ts";
import type { ContextData } from "../../options-types/context.ts";
import { withoutTrailingSep } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { pathBufferPoolGet } from "../../paths/path-buffer-pool.ts";
import { ThrownResolverErrorError } from "../../resolver/error.ts";
import { FileSystem, dirnameStoreAppend } from "../../resolver/index.ts";
import { resolveKeepingSep } from "../../resolver/resolver.ts";
import { stringIsEmpty, stringSlice } from "../../semver/index.ts";
import type { VersionType } from "../../semver/version.ts";
import { CreateFlags, Dir, OpenDirOptions } from "../../sys/dir.ts";
import { SysErrorError, ThrownSysErrorError } from "../../sys/error.ts";
import type { File } from "../../sys/file.ts";
import {
  CREAT,
  TAG_open,
  TRUNC,
  Tmpfile,
  WRONLY,
  directoryExistsAt,
  existsAt,
  getFdPath,
  getFdPathZ,
  makeOpenPath,
  unlinkat,
} from "../../sys/index.ts";
import { Wyhash11 } from "../../wyhash/index.ts";
import { directoryErrorFmt as aheadTsDirectoryErrorFmt } from "../../ahead.ts";

export function packageManagerGetCacheDirectory(self: PackageManager): CacheDirectory {
  return getCacheDirectory(self);
}

/**
 * Snapshot the four `PackageManager` scalars
 * `PackageManifestMap.byNameHashAllowExpired`'s disk-fallback path
 * reads. Captured by value so the loop body can hold `&mut this.manifests`
 * alongside `&this.lockfile` / `&this.options` without aliasing the whole
 * `&mut self` (which would be Stacked-Borrows UB).
 *
 * The cache directory is opened lazily here only when
 * `options.enable.manifestCache` is set (the only branch that reads it).
 */
export function manifestDiskCacheCtx(self: PackageManager): DiskCacheCtx {
  "use inline";
  const enableManifestCache2 = enableManifestCache(self.options.enable);
  return new DiskCacheCtx(
    enableManifestCache2,
    enableManifestCacheControl(self.options.enable),
    enableManifestCache2 ? getCacheDirectory(self).handle.fd : null,
    self.timestampForManifestCacheControl,
    /* acceptExpired */ self.options.offline !== OfflineMode.Online,
  );
}

export function packageManagerGetTemporaryDirectory(self: PackageManager): TemporaryDirectory {
  "use inline";
  return getTemporaryDirectory(self);
}

/** `null` means that the manifest is used without being saved. */
export function manifestCacheTemporaryDirectory(self: PackageManager): TemporaryDirectory | null {
  "use inline";
  if (!enableManifestCache(self.options.enable)) return null;
  return orNull(() => tryGetTemporaryDirectory(self), ThrownDirectoryError);
}

const GET_TEMPORARY_DIRECTORY_RUN_OUT: Bytes = kept(letters(".tmp\u0000"));

const GET_TEMPORARY_DIRECTORY_RUN_OUT_1: Bytes = kept(letters(".tmp\u0000"));

const SAVE_LOCKFILE_OUT: Bytes = kept(letters("bun.lock\u0000"));

const SAVE_LOCKFILE_OUT_1: Bytes = kept(letters("bun.lockb\u0000"));

const SAVE_LOCKFILE_OUT_2: Bytes = kept(letters("bun.lockb\u0000"));

/**
 * Prints `why` and exits. Auto-install only logs `why`, and the import that needed the
 * directory then throws it.
 */
export function exitOrLog(self: PackageManager, why: DirectoryError): void {
  if (!self.options.runtimeAutoInstall) {
    errGeneric("{}", [formatted(f => aheadTsDirectoryErrorFmt(why, f))]);
    exit(1);
  }
  logMut(self).addErrorFmt<Pinned<Source> | null>(
    null,
    LOC_EMPTY,
    formatted(f => directoryErrorFmt(why, f)),
  );
}

const GET_TEMPORARY_DIRECTORY_RUN_Z: Bytes = zStrFromSliceWithNul(GET_TEMPORARY_DIRECTORY_RUN_OUT);

const GET_TEMPORARY_DIRECTORY_RUN_Z_1: Bytes = zStrFromSliceWithNul(GET_TEMPORARY_DIRECTORY_RUN_OUT_1);

const SAVE_LOCKFILE_Z: Bytes = zStrFromSliceWithNul(SAVE_LOCKFILE_OUT);

const SAVE_LOCKFILE_Z_1: Bytes = zStrFromSliceWithNul(SAVE_LOCKFILE_OUT_1);

const SAVE_LOCKFILE_Z_2: Bytes = zStrFromSliceWithNul(SAVE_LOCKFILE_OUT_2);

export function directoryErrorFmt(self: DirectoryError, formatter: Formatter): true | null {
  switch (self.kind) {
    case DirectoryErrorKind.OpenCache: {
      const v = self.value;
      formatter.add(`cannot write files: ${formatted(f => rawFmt(v.getName(), f))}`);
      return true;
    }
    case DirectoryErrorKind.OpenTemporary: {
      const v = self.value;
      formatter.add(`cannot access tempdir: ${formatted(f => rawFmt(v.getName(), f))}`);
      return true;
    }
    case DirectoryErrorKind.ProbeTemporary: {
      const v = self.value;
      formatter.add(`${formatted(f => rawFmt(v.getName(), f))} accessing temporary directory. set $BUN_TMPDIR or $BUN_INSTALL`);
      return true;
    }
    case DirectoryErrorKind.WriteCache: {
      const { cache, err } = self;
      formatter.add(
        `cannot write files to cache directory "${formatted(f => rawFmt(cache, f))}": ${formatted(f => rawFmt(err.getName(), f))}`,
      );
      return true;
    }
    case DirectoryErrorKind.NoGlobal:
      formatter.add("failed to find a global directory for package caching and global link directories");
      return true;
    case DirectoryErrorKind.OpenGlobal:
      formatter.add(`${errorName(self.value)}: failed to open global directory`);
      return true;
    case DirectoryErrorKind.OpenGlobalLink: {
      const { globalDir, err } = self;
      formatter.add(
        `${formatted(f => rawFmt(err.getName(), f))}: failed to open global link dir node_modules at '${formatted(f => fdFmt(globalDir, f))}'`,
      );
      return true;
    }
    case DirectoryErrorKind.GlobalLinkPath: {
      const v = self.value;
      formatter.add(`${formatted(f => rawFmt(v.getName(), f))}: failed to get full path of global directory`);
      return true;
    }
  }
}

/**
 * Why a directory that the package manager needs could not be opened. `Display` gives the
 * message that the user sees.
 */
export const enum DirectoryErrorKind {
  OpenCache,
  OpenTemporary,
  ProbeTemporary,
  WriteCache,
  NoGlobal,
  OpenGlobal,
  OpenGlobalLink,
  GlobalLinkPath,
}
export type DirectoryError =
  | { readonly kind: DirectoryErrorKind.OpenCache; readonly value: Pinned<SysErrorError> }
  | { readonly kind: DirectoryErrorKind.OpenTemporary; readonly value: Pinned<SysErrorError> }
  | { readonly kind: DirectoryErrorKind.ProbeTemporary; readonly value: Pinned<SysErrorError> }
  | { readonly kind: DirectoryErrorKind.WriteCache; readonly cache: Bytes; readonly err: Pinned<SysErrorError> }
  | { readonly kind: DirectoryErrorKind.NoGlobal }
  | { readonly kind: DirectoryErrorKind.OpenGlobal; readonly value: InstallErrorError }
  | { readonly kind: DirectoryErrorKind.OpenGlobalLink; readonly globalDir: Fd; readonly err: Pinned<SysErrorError> }
  | { readonly kind: DirectoryErrorKind.GlobalLinkPath; readonly value: Pinned<SysErrorError> };

export class CacheDirectory implements Value {
  constructor(
    readonly handle: Pinned<Dir>,
    readonly path: Bytes,
  ) {}
}

const CACHE_DIRECTORY: Lasting<(CacheDirectory | null)[]> = only<CacheDirectory | null>(null);

export function getCacheDirectory(this_: PackageManager): CacheDirectory {
  try {
    return tryGetCacheDirectory(this_);
  } catch (e) {
    if (!(e instanceof ThrownDirectoryError)) throw e;
    errGeneric("{}", [formatted(f => aheadTsDirectoryErrorFmt(e.error, f))]);
    crash();
  }
}

/**
 * Like `getCacheDirectory`, but returns the error instead of crashing. Auto-install calls this
 * first, because `getCacheDirectory` cannot fail once the directory is open.
 */
export function tryGetCacheDirectory(this_: PackageManager): CacheDirectory {
  "use inline";
  const isSet = CACHE_DIRECTORY[0] !== null;
  catchUp();
  if (isSet) {
    const cache = CACHE_DIRECTORY[0]!;
    return cache;
  }
  try {
    return ensureCacheDirectory(this_);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownDirectoryError({ kind: DirectoryErrorKind.OpenCache, value: e.error });
  }
}

/** Any thread. */
export function cacheDirectoryIfOpen(): CacheDirectory | null {
  "use inline";
  const isSet = CACHE_DIRECTORY[0] !== null;
  catchUp();
  return isSet ? CACHE_DIRECTORY[0]! : null;
}

export function getTemporaryDirectory(this_: PackageManager): TemporaryDirectory {
  "use inline";
  try {
    return tryGetTemporaryDirectory(this_);
  } catch (e) {
    if (!(e instanceof ThrownDirectoryError)) throw e;
    errGeneric("{}", [formatted(f => aheadTsDirectoryErrorFmt(e.error, f))]);
    crash();
  }
}

/**
 * Like `getTemporaryDirectory`, but returns the error instead of crashing. A failure is not
 * cached, so the next call tries again.
 */
export function tryGetTemporaryDirectory(this_: PackageManager): TemporaryDirectory {
  // Split get/set so the closure doesn't need to capture `this`.
  const isSet = GET_TEMPORARY_DIRECTORY_ONCE[0] !== null;
  catchUp();
  if (isSet) {
    const td = GET_TEMPORARY_DIRECTORY_ONCE[0]!;
    return td;
  }
  const td = getTemporaryDirectoryRun(this_);
  let isSet2 = false;
  const turn = beginOnce(addressOfElement(GET_TEMPORARY_DIRECTORY_ONCE, 0));
  try {
    if (GET_TEMPORARY_DIRECTORY_ONCE[0] === null) {
      GET_TEMPORARY_DIRECTORY_ONCE[0] = td;
      isSet2 = true;
    }
  } finally {
    endOnce(turn);
  }
  const gone = isSet2 || new ThrownTemporaryDirectory(td);
  if (gone instanceof ThrownTemporaryDirectory) gone.error.dropSelf();
  const isSet3 = GET_TEMPORARY_DIRECTORY_ONCE[0] !== null;
  catchUp();
  if (!isSet3) unreachable();
  return GET_TEMPORARY_DIRECTORY_ONCE[0]!;
}

export class TemporaryDirectory implements Value {
  constructor(
    readonly handle: Pinned<Dir>,
    readonly path: Bytes,
    /** On the same filesystem as `handle`. */
    readonly cache: CacheDirectory,
  ) {}

  dropSelf(): void {
    this.handle.drop();
  }
}

const GET_TEMPORARY_DIRECTORY_ONCE: Lasting<(TemporaryDirectory | null)[]> = only<TemporaryDirectory | null>(null);

function getTemporaryDirectoryRun(manager: PackageManager): TemporaryDirectory {
  const cache = tryGetCacheDirectory(manager);
  const cacheDirectory = cache.handle;
  // The chosen tempdir must be on the same filesystem as the cache directory
  // This makes renameat() work
  const tempDirName = FileSystem.getDefaultTempDir();
  let path: Pinned<GenericPath<Pinned<HeapBackend>>> = GenericPath.resolveAsOs(FileSystem.get().topLevelDir(), tempDirName);
  let triedDotTmp: boolean = false;
  // An empty name would resolve to the project directory.
  let rest: Pinned<Dir> | ThrownSysErrorError | null;
  if (tempDirName.length !== 0) {
    try {
      using made = Dir.cwd();
      rest = made.makeOpenPath(path.asSlice(), OpenDirOptions.default());
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      rest = e;
    }
  } else {
    rest = null;
  }
  let dir: Pinned<Dir>;
  if (rest !== null && !(rest instanceof ThrownSysErrorError)) {
    dir = rest;
  } else {
    const rest2 = rest as Pinned<Dir> | ThrownSysErrorError | null;
    try {
      triedDotTmp = true;
      const d = caught(() => makeOpenPath(cacheDirectory, GET_TEMPORARY_DIRECTORY_RUN_Z, OpenDirOptions.default()), ThrownSysErrorError);
      if (!(d instanceof ThrownSysErrorError)) {
        dir = d;
      } else {
        const err = d.error;
        throw new ThrownDirectoryError({ kind: DirectoryErrorKind.OpenTemporary, value: err });
      }
    } finally {
      if (rest2 !== null) {
        if (!(rest2 instanceof ThrownSysErrorError)) rest2.drop();
      }
    }
  }
  let tempdir: Pinned<Dir> = dir;
  let tempdirLives = true;
  try {
    const tmpbuf = pinned(pathBufferPoolGet());
    try {
      const tmpname = unfailing(() => FileSystem.tmpname(letters("hm"), tmpbuf.buf, fastRandom()), ThrownResolverErrorError);
      const timer =
        manager.options.logLevel !== LogLevel.Silent && !(BUN_DISABLE_SLOW_FILESYSTEM_WARNING.get() ?? false) ? timerStart() : null;
      for (;;) {
        const flags = WRONLY | CREAT | TRUNC;
        let tmpfile: Tmpfile<Bytes, Fd> | ThrownSysErrorError;
        try {
          tmpfile = Tmpfile.open_4(tempdir.fd, tmpname, flags, 438);
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          tmpfile = e;
        }
        if (tmpfile instanceof ThrownSysErrorError) {
          const err = tmpfile.error;
          if (!triedDotTmp) {
            triedDotTmp = true;
            const d = caught(
              () => makeOpenPath(cacheDirectory, GET_TEMPORARY_DIRECTORY_RUN_Z_1, OpenDirOptions.default()),
              ThrownSysErrorError,
            );
            if (d instanceof ThrownSysErrorError) {
              const err = d.error;
              throw new ThrownDirectoryError({ kind: DirectoryErrorKind.OpenTemporary, value: err });
            }
            if (tempdirLives) tempdir.drop();
            tempdir = d;
            tempdirLives = true;
            if (verboseInstall()) {
              const p = err.getName();
              printTintedTo(
                Destination.Stderr,
                c => `${c.r}${c.yellow}warn${c.r}: cannot access tempdir: ${formatted(f => rawFmt(p, f))}, using fallback\n`,
              );
            }
            continue;
          }
          throw new ThrownDirectoryError({ kind: DirectoryErrorKind.ProbeTemporary, value: err });
        }
        const probe2 = tmpfile;
        let probeLives = true;
        try {
          let result: true | ThrownSysErrorError;
          try {
            probeLives = false;
            tmpfile.close(ownDrop_4).renameTo_2(cacheDirectory, tmpname);
            result = true;
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            result = e;
          }
          if (!!(result instanceof ThrownSysErrorError)) {
            const err = result.error;
            if (!triedDotTmp) {
              triedDotTmp = true;
              const d = caught(() => cacheDirectory.makeOpenPath(letters(".tmp"), OpenDirOptions.default()), ThrownSysErrorError);
              if (d instanceof ThrownSysErrorError) {
                const err = d.error;
                throw new ThrownDirectoryError({ kind: DirectoryErrorKind.WriteCache, cache: kept(zBoxAsBytes(cache.path)), err });
              }
              if (tempdirLives) tempdir.drop();
              tempdir = d;
              tempdirLives = true;
              if (verboseInstall()) {
                const p = err.getName();
                printTintedTo(
                  Destination.Stderr,
                  c => `${c.r}${c.d}info${c.r}: cannot move files from tempdir: ${formatted(f => rawFmt(p, f))}, using fallback\n`,
                );
              }
              continue;
            }
            throw new ThrownDirectoryError({ kind: DirectoryErrorKind.ProbeTemporary, value: err });
          }
          failureOf(() => cacheDirectory.deleteFileZ(tmpname), ThrownSysErrorError);
          break;
        } finally {
          if (probeLives) dropTmpfileZStrFd(probe2);
        }
      }
      if (timer !== null) {
        const elapsed = timerRead(timer);
        if (elapsed > NS_PER_MS * 100n) {
          const p = withoutTrailingSep(zBoxAsZstr(cache.path));
          printTintedTo(
            Destination.Stderr,
            c =>
              `${c.r}${c.yellow}warn${c.r}: Slow filesystem detected. If ${formatted(f => rawFmt(p, f))} is a network drive, consider setting $BUN_INSTALL_CACHE_DIR to a local folder.\n`,
          );
        }
      }
      if (triedDotTmp) path = GenericPath.join([zBoxAsZstr(cache.path), letters(".tmp")]);
      tempdirLives = false;
      return new TemporaryDirectory(tempdir, zStrToZbox(path.asSlice()), cache);
    } finally {
      tmpbuf.drop();
    }
  } finally {
    if (tempdirLives) tempdir.drop();
  }
}

function ensureCacheDirectory(this_: PackageManager): CacheDirectory {
  "use cold";
  if ((this_.options.enable & ENABLE_CACHE) === ENABLE_CACHE) {
    const configured = this_.options.cacheDirectory;
    let kept: Pinned<Dir> | null = null;
    try {
      const result = caught(() => fetchCacheDirectoryPath(envMut(this_), configured), ThrownSysErrorError);
      if (!(result instanceof ThrownSysErrorError)) {
        const path = result.path;
        let dir: Pinned<Dir> | ThrownSysErrorError;
        try {
          const made = Dir.cwd();
          kept = made;
          dir = made.makeOpenPath(path.bytes(), OpenDirOptions.default());
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          dir = e;
        }
        if (!(dir instanceof ThrownSysErrorError)) {
          const handle = dir;
          let handleLives = true;
          try {
            const path2 = zBoxFromVec(path);
            if (CACHE_DIRECTORY[0] === null) {
              const turn = beginOnce(addressOfElement(CACHE_DIRECTORY, 0));
              try {
                if (CACHE_DIRECTORY[0] === null) {
                  CACHE_DIRECTORY[0] = null;
                  handleLives = false;
                  CACHE_DIRECTORY[0] = new CacheDirectory(handle, path2);
                }
              } finally {
                endOnce(turn);
              }
            }
            catchUp();
            return CACHE_DIRECTORY[0]!;
          } finally {
            if (handleLives) handle.drop();
          }
        }
      }
    } finally {
      if (kept !== null) kept.drop();
    }
    this_.options.enable = this_.options.enable & (~ENABLE_CACHE & 0xffff);
  }
  const made = Dir.cwd();
  let handle: Pinned<Dir>;
  try {
    handle = made.makeOpenPath(letters("node_modules/.cache"), OpenDirOptions.default());
  } finally {
    made.drop();
  }
  let xLives = true;
  try {
    const self = pinned(GenericPath.resolve([FileSystem.get().topLevelDir(), letters("node_modules/.cache")]));
    const path = zStrToZbox(self.asSlice());
    if (CACHE_DIRECTORY[0] === null) {
      const turn = beginOnce(addressOfElement(CACHE_DIRECTORY, 0));
      try {
        if (CACHE_DIRECTORY[0] === null) {
          CACHE_DIRECTORY[0] = null;
          xLives = false;
          CACHE_DIRECTORY[0] = new CacheDirectory(handle, path);
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    return CACHE_DIRECTORY[0]!;
  } finally {
    if (xLives) handle.drop();
  }
}

export class CacheDir implements Value {
  constructor(
    readonly path: Pinned<Buf>,
    /**
     * True if no cache directory is configured, so `path` is below the working directory, whoever
     * owns that.
     */
    readonly isCwdFallback: boolean,
  ) {}
}

/** Node.js refuses to import a module whose real path has a `\` in a name. */
export function nodeCanImportFrom(dir: Bytes): boolean {
  "use inline";
  return !containsChar(dir, ch("\\"));
}

/** An empty variable counts as unset, because it would resolve to the project directory. */
export function fetchCacheDirectoryPath(env: Pinned<Loader>, configured: Bytes | null): CacheDir {
  const envLetters = env.get(letters("BUN_INSTALL_CACHE_DIR"));
  const fromEnv = envLetters !== null && envLetters.length !== 0 ? directoryFromEnv(envLetters) : null;
  const letters2 = env.get(letters("BUN_INSTALL"));
  const bunInstall = letters2 !== null && letters2.length !== 0 ? directoryFromEnv(letters2) : null;
  const notEmpty = XDG_CACHE_HOME.getNotEmpty() ?? HOME.getNotEmpty();
  const home = notEmpty !== null ? directoryFromEnv(notEmpty) : null;
  let dir: Bytes;
  let subdir: Bytes;
  if (fromEnv !== null) {
    dir = fromEnv;
    subdir = NOTHING;
  } else if (configured !== null && configured.length !== 0) {
    dir = configured;
    subdir = NOTHING;
  } else if (bunInstall !== null) {
    dir = bunInstall;
    subdir = letters("install/cache/");
  } else if (home !== null) {
    dir = home;
    subdir = letters(".bun/install/cache/");
  } else {
    dir = CWD_FALLBACK;
    subdir = NOTHING;
  }
  const parts = FileSystem.get().topLevelDir();
  let abs: Pinned<GenericPath<Pinned<HeapBackend>>> | ThrownNameTooLong;
  try {
    abs = resolveKeepingSep([parts, dir, subdir]).checkLen();
  } catch (e) {
    if (!(e instanceof ThrownNameTooLong)) throw e;
    abs = e;
  }
  if (!!(abs instanceof ThrownNameTooLong))
    throw new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.ENAMETOOLONG, TAG_open).withPath(dir));
  return new CacheDir(Buf.of(abs.asSlice()), isSame(dir, CWD_FALLBACK));
}

const CWD_FALLBACK: Bytes = bytesOf("node_modules/.bun-cache");

/**
 * What kind of entry something in the cache root is, going by its name. Each variant lists the
 * code that writes it.
 */
export const enum CacheEntryKind {
  /** `<name>@<version>...`, `@G@...`, `@GH@...`, `@T@...` (the printers below). */
  Package,
  /** `@<scope>`. Contains the scoped `Package` and `Index` entries. */
  Scope,
  /** `<name>/<version>...` symlinks to `Package` directories (`ExtractTarball.extract`). */
  Index,
  /** `links/`, `<hex>.git`, `@t@` (`RuntimeTranspilerCache`), `.<tmp>` staging, non-directories. */
  Other,
}

export function cacheEntryKindFromName(name: Bytes, kind: FileKind, inScope: boolean): CacheEntryKind {
  if (kind !== FileKind.Directory || name.length === 0 || name[0] === ch(".")) return CacheEntryKind.Other;
  if (name[0] === ch("@")) {
    if (inScope || startsWithText(name, "@t@")) return CacheEntryKind.Other;
    if (containsChar(cut(name, 1), ch("@"))) return CacheEntryKind.Package;
    return CacheEntryKind.Scope;
  }
  if (containsChar(name, ch("@"))) return CacheEntryKind.Package;
  if (isText(name, "links") || endsWithText(name, ".git")) return CacheEntryKind.Other;
  return CacheEntryKind.Index;
}

/**
 * Append-only cursor over a caller-owned `&mut [u8]`. All writers are
 * infallible: the destination is always a `PathBuffer` (`MAX_PATH_BYTES`,
 * asserted ≥ 1024 elsewhere) and the longest possible payload here —
 * `name@u64.u64.u64-16hex+16HEX@@@<ver>_patch_hash=16hex\0` plus an
 * `@@host__16hex` scope suffix — is bounded well under that. Debug builds
 * keep the bounds check; release elides it so no panic-format code is
 * reachable from this module.
 */
class ByteCursor implements Value {
  constructor(
    public buf: Bytes,
    public at: usize,
  ) {}

  static new(buf: Bytes): ByteCursor {
    return new ByteCursor(buf, 0);
  }

  put(this: Pinned<ByteCursor>, bytes: Bytes): void {
    "use inline";
    const end = this.at + bytes.length;
    // `buf` is a `PathBuffer`-sized slice; the maximum formatted length
    // (see type doc) cannot exceed it. Safe slice indexing replaces the
    // raw `as_mut_ptr().add()` write — the bounds check is statically
    // unreachable and LLVM elides it after inlining the fixed-size callers.
    this.buf.set(bytes, this.at);
    this.at = end;
  }

  putByte(this: Pinned<ByteCursor>, b: u8): void {
    "use inline";
    this.buf[this.at] = b;
    this.at++;
  }

  /**
   * `{}` for `u64` — decimal, no padding. Semver components are tiny in
   * practice (1–3 digits) so the 20-byte scratch + reverse-fill beats any
   * table lookup for code size.
   */
  putU64Dec(this: Pinned<ByteCursor>, n: u64): void {
    "use inline";
    this.put(itoa(n));
  }

  /** `{:016x}` / `{:016X}` — fixed 16-nibble u64. */
  putU64Hex16<LOWER extends Exact<boolean>>(this: Pinned<ByteCursor>, v: u64, lower: LOWER): void {
    "use inline";
    this.put(u64HexFixed(v, lower));
  }

  /** `{:x}` — variable-width lower-hex (no leading zeros). */
  putU64HexVar(this: Pinned<ByteCursor>, n: u64): void {
    "use inline";
    const tmp = zeros(16);
    this.put(u64HexVarLower(tmp, n));
  }

  /** Two lower-hex digits per byte. */
  putHexBytes(this: Pinned<ByteCursor>, bytes: Bytes): void {
    "use inline";
    const end = this.at + bytes.length * 2;
    bytesToHexLower(bytes, cut(this.buf, this.at, end));
    this.at = end;
  }

  /** `@@@{d}` when set. */
  putCacheVersion(this: Pinned<ByteCursor>, v: usize | null): void {
    "use inline";
    if (v !== null) {
      this.put(letters("@@@"));
      this.putU64Dec(u64(v));
    }
  }

  /** `_patch_hash={x}` when set. */
  putPatchHash(this: Pinned<ByteCursor>, hash: u64 | null): void {
    "use inline";
    if (hash !== null) {
      this.put(letters("_patch_hash="));
      this.putU64HexVar(hash);
    }
  }

  /** NUL-terminate and hand back the borrowed `ZStr`. */
  finishZ(this: Pinned<ByteCursor>): Bytes {
    "use inline";
    const at = this.at;
    return zStrNulTerminate(this.buf, at);
  }
}

const ATTEMPT_TO_CREATE_PACKAGE_JSON_AND_OPEN_Z: Bytes = zStrFromSliceWithNul(letters("package.json\u0000"));

export function cachedGitFolderNamePrint(buf: Bytes, resolved: Bytes, patchHash: u64 | null): Bytes {
  const w = pinned(ByteCursor.new(buf));
  w.put(letters("@G@"));
  w.put(resolved);
  w.putPatchHash(patchHash);
  return w.finishZ();
}

export function cachedGitFolderName(this_: PackageManager, buf: Bytes, repository: Repository, patchHash: u64 | null): Bytes {
  return cachedGitFolderNamePrint(buf, this_.lockfile.str(repository.resolved), patchHash);
}

export function cachedGitFolderNamePrintAuto(this_: PackageManager, buf: Bytes, repository: Repository, patchHash: u64 | null): Bytes {
  if (!stringIsEmpty(repository.resolved)) return cachedGitFolderName(this_, buf, repository, patchHash);
  if (!stringIsEmpty(repository.repo) && !stringIsEmpty(repository.committish)) {
    const stringBuf = this_.lockfile.buffers.stringBytes.bytes();
    const w = pinned(ByteCursor.new(buf));
    w.put(letters("@G@"));
    w.put(stringSlice(repository.committish, stringBuf));
    w.putCacheVersion(CACHE_VERSION_CURRENT);
    w.putPatchHash(patchHash);
    return w.finishZ();
  }
  return ZSTR_EMPTY;
}

export function cachedGithubFolderNamePrint(buf: Bytes, resolved: Bytes, patchHash: u64 | null): Bytes {
  const w = pinned(ByteCursor.new(buf));
  w.put(letters("@GH@"));
  w.put(resolved);
  w.putCacheVersion(CACHE_VERSION_CURRENT);
  w.putPatchHash(patchHash);
  return w.finishZ();
}

export function cachedGithubFolderName(this_: PackageManager, buf: Bytes, repository: Repository, patchHash: u64 | null): Bytes {
  return cachedGithubFolderNamePrint(buf, this_.lockfile.str(repository.resolved), patchHash);
}

export function cachedGithubFolderNamePrintAuto(this_: PackageManager, buf: Bytes, repository: Repository, patchHash: u64 | null): Bytes {
  if (!stringIsEmpty(repository.resolved)) return cachedGithubFolderName(this_, buf, repository, patchHash);
  if (!stringIsEmpty(repository.owner) && !stringIsEmpty(repository.repo) && !stringIsEmpty(repository.committish))
    return cachedGithubFolderNamePrintGuess(buf, this_.lockfile.buffers.stringBytes.bytes(), repository, patchHash);
  return ZSTR_EMPTY;
}

export function cachedNpmPackageFolderName(
  this_: PackageManager,
  buf: Bytes,
  name: Bytes,
  version: VersionType<u64>,
  patchHash: u64 | null,
): Bytes {
  "use inline";
  const registry = folderCacheKey(this_, scopeForPackageName(this_, name));
  return cachedNpmPackageFolderNamePrint(buf, name, version, registry, patchHash);
}

/** `null` for the default registry. */
export function folderCacheKey(this_: PackageManager, scope: Pinned<Scope>): FolderCacheKey | null {
  "use inline";
  return scope.name.length !== 0 || this_.options.didOverrideDefaultScope ? scope.folderCacheKey : null;
}

export function cachedNpmPackageFolderNamePrint(
  buf: Bytes,
  name: Bytes,
  version: VersionType<u64>,
  registry: FolderCacheKey | null,
  patchHash: u64 | null,
): Bytes {
  if (registry === null) return cachedNpmPackageFolderPrintBasename(buf, name, version, patchHash, true);
  const spannedLen = cachedNpmPackageFolderPrintBasename(buf, name, version, null, false).length;
  const w = pinned(new ByteCursor(buf, spannedLen));
  const available = w.buf.length - spannedLen;
  const visibleLen = registry.hostname.length > 32 || available < 64 ? Math.min(registry.hostname.length, 12) : registry.hostname.length;
  w.put(letters("@@"));
  w.put(cut(registry.hostname, 0, visibleLen));
  if (visibleLen < registry.hostname.length || !registry.isHostOnly) {
    w.put(letters("__"));
    w.putU64Hex16(registry.hrefHash, true);
  }
  w.putCacheVersion(CACHE_VERSION_CURRENT);
  w.putPatchHash(patchHash);
  return w.finishZ();
}

function cachedGithubFolderNamePrintGuess(buf: Bytes, stringBuf: Bytes, repository: Repository, patchHash: u64 | null): Bytes {
  const w = pinned(ByteCursor.new(buf));
  w.put(letters("@GH@"));
  w.put(stringSlice(repository.owner, stringBuf));
  w.putByte(ch("-"));
  w.put(stringSlice(repository.repo, stringBuf));
  w.putByte(ch("-"));
  w.put(stringSlice(repository.committish, stringBuf));
  w.putCacheVersion(CACHE_VERSION_CURRENT);
  w.putPatchHash(patchHash);
  return w.finishZ();
}

function cachedNpmPackageFolderPrintBasename(
  buf: Bytes,
  name: Bytes,
  version: VersionType<u64>,
  patchHash: u64 | null,
  includeCacheVersion: boolean,
): Bytes {
  const cacheVer = includeCacheVersion ? CACHE_VERSION_CURRENT : null;
  const w = pinned(ByteCursor.new(buf));
  w.put(name);
  w.putByte(ch("@"));
  w.putU64Dec(version.major);
  w.putByte(ch("."));
  w.putU64Dec(version.minor);
  w.putByte(ch("."));
  w.putU64Dec(version.patch);
  if (version.tag.hasPre()) {
    w.putByte(ch("-"));
    w.putU64Hex16(version.tag.pre.hash, true);
  }
  if (version.tag.hasBuild()) {
    w.putByte(ch("+"));
    w.putU64Hex16(version.tag.build.hash, false);
  }
  w.putCacheVersion(cacheVer);
  w.putPatchHash(patchHash);
  return w.finishZ();
}

/**
 * Prints `@T@sha512-<first 16 digest bytes as hex>@@@1`. The name uses the digest because a path
 * or URL can serve different bytes tomorrow.
 */
export function cachedTarballFolderNamePrint(
  buf: Bytes,
  integrity: Pinned<Integrity>,
  skipsVerify: boolean,
  tag: Tag,
  url: Bytes,
  patchHash: u64 | null,
): Bytes {
  const w = pinned(ByteCursor.new(buf));
  w.put(letters("@T@"));
  const algorithm = tagName(integrity.tag);
  if (algorithm !== null && !skipsVerify) {
    // Unverified bytes never get a cache entry named after the lockfile's hash.
    const digest = integrity.getSlice();
    w.put(bytesNear(algorithm));
    w.putByte(ch("-"));
    w.putHexBytes(cut(digest, 0, Math.min(digest.length, 16)));
  } else {
    // `--no-verify`, or a row that has no integrity and gets none (`pinsTarballs`).
    const hasher = Wyhash11.init(0n);
    if (tag === TAG_LocalTarball) update(hasher, FileSystem.get().topLevelDir());
    update(hasher, url);
    update(hasher, integrity.getSlice());
    w.putU64Hex16(hasher.final(), true);
  }
  w.putCacheVersion(CACHE_VERSION_CURRENT);
  w.putPatchHash(patchHash);
  return w.finishZ();
}

/**
 * Returns an empty name, which callers treat as a cache miss, for a dependency that only gets its
 * integrity during this run.
 */
export function cachedTarballFolderName(
  this_: PackageManager,
  buf: Bytes,
  integrity: Pinned<Integrity>,
  resolution: Pinned<ResolutionType<u64>>,
  patchHash: u64 | null,
): Bytes {
  if (!tagIsSupported(integrity.tag) && pinsTarballs(this_)) return ZSTR_EMPTY;
  const url = resolution.tag === TAG_LocalTarball ? resolution.localTarball() : resolution.remoteTarball();
  const url2 = this_.lockfile.str(url);
  const tag = resolution.tag;
  // Verified bytes are good for every install, so `--no-verify` prefers them. A patched entry is made from its base.
  let verify = skipsVerify(this_, tag);
  if (verify) {
    const cache = cacheDirectoryIfOpen();
    let holds: boolean;
    if (cache !== null) {
      const base = cachedTarballFolderNamePrint(buf, integrity, false, tag, url2, null);
      holds = isPackageInCacheAt(cache.handle.fd, base, tag);
    } else {
      holds = false;
    }
    verify = !holds;
  }
  return cachedTarballFolderNamePrint(buf, integrity, verify, tag, url2, patchHash);
}

/**
 * Returns true if what this run reads from a `file:` path or URL can become the integrity in
 * bun.lock.
 */
export function pinsTarballs(self: PackageManager): boolean {
  "use inline";
  return doSaveLockfile(self.options.do_) && self.options.offline !== OfflineMode.Offline;
}

/** `--no-verify` skips the hash check of a download, never of a `file:` tarball. */
export function skipsVerify(self: PackageManager, tag: Tag): boolean {
  "use inline";
  return tag !== TAG_LocalTarball && (self.options.do_ & DO_VERIFY_INTEGRITY) !== DO_VERIFY_INTEGRITY;
}

/**
 * `namedHere` means the names on the command line refer to the package.json that `dependency`
 * is in.
 */
export function repinsTarball(self: PackageManager, dependency: Pinned<Dependency>, stringBuf: Bytes, namedHere: boolean): boolean {
  const holds =
    pinsTarballs(self) &&
    (enableForceInstall(self.options.enable) ||
      (self.updateRequests.length === 0 ? self.toUpdate : namedHere && self.updateRequests.some(x => x.matches(dependency, stringBuf))));
  return holds;
}

export function lockedTarball(self: PackageManager, resolution: Pinned<ResolutionType<u64>>): u32 | null {
  const buf = self.lockfile.buffers.stringBytes.bytes();
  const all = multiArrayListItemsResolution(self.lockfile.packages);
  const position = positionFrom(0, all.length, i => all[i].eql(resolution, buf, buf));
  return position !== null ? position >>> 0 : null;
}

export function isFolderInCache(this_: PackageManager, folderPath: Bytes): boolean {
  "use inline";
  try {
    return directoryExistsAt(getCacheDirectory(this_).handle.fd, folderPath);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    return false;
  }
}

/** npm and tarball folders must contain `package.json`, git checkouts the `.bun-tag` written last. */
export function isPackageInCacheAt(cacheDir: Fd, folderPath: Bytes, tag: Tag): boolean {
  let marker: Bytes;
  if (tag === TAG_Npm || tag === TAG_LocalTarball || tag === TAG_RemoteTarball) {
    marker = letters("package.json");
  } else if (tag === TAG_Git) {
    marker = letters(".bun-tag");
  } else {
    try {
      return directoryExistsAt(cacheDir, folderPath);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      return false;
    }
  }
  const self = pinned(GenericPath.fromParts([folderPath, marker]));
  return existsAt(cacheDir, self.asSlice());
}

export function isPackageInCache(this_: PackageManager, folderPath: Bytes, tag: Tag): boolean {
  return isPackageInCacheAt(getCacheDirectory(this_).handle.fd, folderPath, tag);
}

export function setupGlobalDir(manager: PackageManager, ctx: ContextData): true | ThrownInstallErrorError {
  // `bun pm -g fetch` gets here from both the `bun pm` dispatcher and `installWithManager`.
  if (fdIsValid(manager.options.globalBinDir)) return true;
  const globalBinDir = openGlobalBinDir(ctx.install);
  if (globalBinDir instanceof ThrownInstallErrorError) return globalBinDir;
  manager.options.globalBinDir = globalBinDir;
  using outBuffer = pinned(pathBufferPoolGet());
  let result: Bytes;
  try {
    result = getFdPathZ(manager.options.globalBinDir, outBuffer.buf);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
  }
  FileSystem.get().dirnameStore;
  const path = dirnameStoreAppend(true, asBytesWithNul(result));
  manager.options.binPath = zStrFromSliceWithNul(path);
  return true;
}

/**
 * Returns a borrowed view (`Fd`) of the lazily-opened global link directory.
 * The descriptor is owned by `PackageManager.globalLinkDir` (closed only if
 * the singleton is ever dropped). Callers must not close the returned `Fd`;
 * use `Dir.borrow(&fd)` to call `&self` `Dir` methods on it.
 */
export function globalLinkDir(this_: PackageManager): Fd {
  "use inline";
  try {
    return tryGlobalLinkDir(this_);
  } catch (e) {
    if (!(e instanceof ThrownDirectoryError)) throw e;
    errGeneric("{}", [formatted(f => aheadTsDirectoryErrorFmt(e.error, f))]);
    exit(1);
  }
}

/** Like `globalLinkDir`, but returns the error instead of exiting. */
export function tryGlobalLinkDir(this_: PackageManager): Fd {
  const d = this_.globalLinkDir;
  if (d !== null) return d.fd;
  const result = openGlobalDir(this_.options.explicitGlobalDirectory);
  if (result instanceof ThrownInstallErrorError) {
    if (result instanceof ThrownInstallErrorError && result.error.kind === ErrorKind.NoGlobalDirectoryFound) {
      throw new ThrownDirectoryError({ kind: DirectoryErrorKind.NoGlobal });
    }
    if (!(result instanceof ThrownInstallErrorError)) unreachable();
    const err: InstallErrorError = result.error;
    throw new ThrownDirectoryError({ kind: DirectoryErrorKind.OpenGlobal, value: err });
  }
  const d2 = result;
  const globalDir = Dir.fromFd(d2);
  const globalDir2 = globalDir;
  let globalDirLives = true;
  try {
    const d = caught(() => globalDir.makeOpenPath(letters("node_modules"), OpenDirOptions.default()), ThrownSysErrorError);
    if (d instanceof ThrownSysErrorError) {
      const err = d.error;
      // The error message prints this descriptor, and a debug build looks up its path, so
      // the directory has to stay open.
      globalDirLives = false;
      this_.globalDir = globalDir;
      const globalDir2 = this_.globalDir.fd;
      throw new ThrownDirectoryError({ kind: DirectoryErrorKind.OpenGlobalLink, globalDir: globalDir2, err });
    }
    let linkDirLives = true;
    try {
      const linkFd = d.fd;
      const buf = pinned(pathBufferPoolGet());
      try {
        const path_ = caught(() => getFdPath(linkFd, buf.buf), ThrownSysErrorError);
        if (path_ instanceof ThrownSysErrorError) {
          const err = path_.error;
          throw new ThrownDirectoryError({ kind: DirectoryErrorKind.GlobalLinkPath, value: err });
        }
        FileSystem.get().dirnameStore;
        this_.globalLinkDirPath = handleOom(dirnameStoreAppend(true, path_));
        globalDirLives = false;
        const old = this_.globalDir;
        if (old !== null) old.drop();
        this_.globalDir = globalDir;
        linkDirLives = false;
        const oldGlobalLinkDir = this_.globalLinkDir;
        if (oldGlobalLinkDir !== null) oldGlobalLinkDir.drop();
        this_.globalLinkDir = d;
        return linkFd;
      } finally {
        buf.drop();
      }
    } finally {
      if (linkDirLives) d.drop();
    }
  } finally {
    if (globalDirLives) globalDir2.drop();
  }
  unreachable();
}

export function globalLinkDirPath(this_: PackageManager): Bytes {
  globalLinkDir(this_);
  return this_.globalLinkDirPath;
}

/** `FileNotFound` unless the package is in the cache. */
function pathForCachedNpmPath(
  this_: PackageManager,
  packageName: Bytes,
  version: VersionType<u64>,
): Pinned<GenericPath<Pinned<HeapBackend>>> | ThrownInstallErrorError {
  using folderNameBuf = pinned(pathBufferPoolGet());
  const folderName = cachedNpmPackageFolderName(this_, folderNameBuf.buf, packageName, version, null);
  const result = pathForCachedFolder(this_, folderName, TAG_Npm);
  if (result instanceof ThrownInstallErrorError) return result;
  return result;
}

function pathForCachedFolder(
  this_: PackageManager,
  folderName: Bytes,
  tag: Tag,
): Pinned<GenericPath<Pinned<HeapBackend>>> | ThrownInstallErrorError {
  if (!isPackageInCache(this_, folderName, tag)) return new ThrownInstallErrorError({ kind: ErrorKind.FileNotFound });
  try {
    return GenericPath.resolve([zBoxAsZstr(getCacheDirectory(this_).path), folderName]).checkLen();
  } catch (e) {
    if (!(e instanceof ThrownNameTooLong)) throw e;
    return new ThrownInstallErrorError(errorFrom_391());
  }
}

export function pathForResolution(
  this_: PackageManager,
  packageId: u32,
  resolution: Pinned<ResolutionType<u64>>,
): Pinned<GenericPath<Pinned<HeapBackend>>> | ThrownInstallErrorError {
  // const folder_name = this.cachedNPMPackageFolderName(name, version);
  if (resolution.tag === TAG_Npm) {
    const npm = resolution.npm();
    const packageName_ = multiArrayListItemsName(this_.lockfile.packages)[packageId];
    const packageName = pinned(Buf.of(this_.lockfile.str(packageName_)));
    const result = pathForCachedNpmPath(this_, packageName.bytes(), npm.version);
    if (result instanceof ThrownInstallErrorError) return result;
    return result;
  }
  if (resolution.tag === TAG_Github) {
    using nameBuf = pinned(pathBufferPoolGet());
    const folderName = cachedGithubFolderName(this_, nameBuf.buf, resolution.github(), null);
    const result = pathForCachedFolder(this_, folderName, resolution.tag);
    if (result instanceof ThrownInstallErrorError) return result;
    return result;
  }
  if (resolution.tag === TAG_LocalTarball || resolution.tag === TAG_RemoteTarball) {
    const integrity = pinned(multiArrayListItemsMeta(this_.lockfile.packages)[packageId].integrity.copy());
    using nameBuf = pinned(pathBufferPoolGet());
    const folderName = cachedTarballFolderName(this_, nameBuf.buf, integrity, resolution, null);
    const result = pathForCachedFolder(this_, folderName, resolution.tag);
    if (result instanceof ThrownInstallErrorError) return result;
    return result;
  }
  return GenericPath.new();
}

class CacheDirAndSubpath implements Value {
  constructor(
    /** The cache directory, the global link directory or `Fd.cwd()`. Callers must not close it. */
    readonly cacheDir: Fd,
    readonly cacheDirSubpath: Bytes,
  ) {}
}

/** `folder` is spelled as in the lockfile. */
export function folderIn(buf: Bytes, dir: Bytes, folder: Bytes): Bytes {
  const path = pinned(GenericPath.fromU8(dir));
  path.pushTrailingSepHeapBackend();
  path.extendFromSlice(folder);
  const bufCopyZ = copyZ(buf, path.asSlice());
  if (bufCopyZ === null) throw new ThrownNameTooLong(true);
  return bufCopyZ;
}

/**
 * this is copy pasted from `installPackageWithNameAndResolution()`
 * it's not great to do this
 */
export function computeCacheDirAndSubpath(
  manager: PackageManager,
  pkgName: Bytes,
  resolution: Pinned<ResolutionType<u64>>,
  integrity: Pinned<Integrity>,
  folderPathBuf: Bytes,
  patchHash: u64 | null,
): CacheDirAndSubpath {
  let cacheDir: Fd = fdCwd();
  let cacheDirSubpath: Bytes = ZSTR_EMPTY;
  if (resolution.tag === TAG_Npm) {
    const version = resolution.npm().version;
    cacheDirSubpath = cachedNpmPackageFolderName(manager, folderPathBuf, pkgName, version, patchHash);
    cacheDir = getCacheDirectory(manager).handle.fd;
  } else if (resolution.tag === TAG_Git) {
    const git = resolution.git();
    cacheDirSubpath = cachedGitFolderName(manager, folderPathBuf, git, patchHash);
    cacheDir = getCacheDirectory(manager).handle.fd;
  } else if (resolution.tag === TAG_Github) {
    const github = resolution.github();
    cacheDirSubpath = cachedGithubFolderName(manager, folderPathBuf, github, patchHash);
    cacheDir = getCacheDirectory(manager).handle.fd;
  } else if (resolution.tag === TAG_Folder) {
    const buf = manager.lockfile.buffers.stringBytes.bytes();
    const folder = stringSlice(resolution.folder(), buf);
    // Handle when a package depends on itself via file:
    // example:
    //   "mineflayer": "file:."
    if (folder.length === 0 || (folder.length === 1 && folder[0] === ch("."))) {
      cacheDirSubpath = zStrFromSliceWithNul(letters(".\u0000"));
    } else {
      try {
        cacheDirSubpath = folderIn(folderPathBuf, NOTHING, folder);
      } catch (e) {
        if (!(e instanceof ThrownNameTooLong)) throw e;
        outputErr("ENAMETOOLONG", "folder path for package <b>{}<r> is too long", [formatted(f => rawFmt(pkgName, f))]);
        exit(1);
      }
    }
    cacheDir = fdCwd();
  } else if (resolution.tag === TAG_LocalTarball || resolution.tag === TAG_RemoteTarball) {
    // Open it first, because with `--no-verify` the name depends on what's in the cache.
    cacheDir = getCacheDirectory(manager).handle.fd;
    cacheDirSubpath = cachedTarballFolderName(manager, folderPathBuf, integrity, resolution, patchHash);
    if (zStrIsEmpty(cacheDirSubpath)) {
      errGeneric("no integrity in lockfile for <b>{}@{}<r>, run <cyan>bun install<r> first", [
        formatted(f => rawFmt(pkgName, f)),
        formatted(f =>
          escapeControlCharsFmt_RedactedResolutionFormatterU642(
            forTerminal(resolution.fmt(manager.lockfile.buffers.stringBytes.bytes(), PathSep.Posix)),
            f,
          ),
        ),
      ]);
      exit(1);
    }
  } else if (resolution.tag === TAG_Workspace) {
    const buf = manager.lockfile.buffers.stringBytes.bytes();
    const folder = stringSlice(resolution.workspace(), buf);
    // Handle when a package depends on itself
    if (folder.length === 0 || (folder.length === 1 && folder[0] === ch("."))) {
      cacheDirSubpath = zStrFromSliceWithNul(letters(".\u0000"));
    } else {
      try {
        cacheDirSubpath = folderIn(folderPathBuf, NOTHING, folder);
      } catch (e) {
        if (!(e instanceof ThrownNameTooLong)) throw e;
        outputErr("ENAMETOOLONG", "folder path for package <b>{}<r> is too long", [formatted(f => rawFmt(pkgName, f))]);
        exit(1);
      }
    }
    cacheDir = fdCwd();
  } else if (resolution.tag === TAG_Symlink) {
    const folder = pinned(Buf.of(stringSlice(resolution.symlink(), manager.lockfile.buffers.stringBytes.bytes())));
    if (folder.length === 0 || (folder.length === 1 && folder.room[0] === ch("."))) {
      cacheDirSubpath = zStrFromSliceWithNul(letters(".\u0000"));
      cacheDir = fdCwd();
    } else {
      // A path is relative to the project, a name to the global link dir.
      const isPath = isLinkPath(folder.bytes());
      const directory = isPath ? fdCwd() : globalLinkDir(manager);
      const globalLinkDir2 = isPath ? NOTHING : globalLinkDirPath(manager);
      try {
        cacheDirSubpath = folderIn(folderPathBuf, globalLinkDir2, folder.bytes());
      } catch (e) {
        if (!(e instanceof ThrownNameTooLong)) throw e;
        outputErr("ENAMETOOLONG", "folder path for package <b>{}<r> is too long", [formatted(f => rawFmt(pkgName, f))]);
        exit(1);
      }
      cacheDir = directory;
    }
  }
  return new CacheDirAndSubpath(cacheDir, cacheDirSubpath);
}

export const NEW_PACKAGE_JSON: Bytes = bytesOf('{"dependencies": {}}');

export function attemptToCreatePackageJsonAndOpen(): Pinned<File> | ThrownInstallErrorError {
  let kept: Pinned<Dir> | null = null;
  let packageJsonFile: Pinned<File>;
  try {
    let result: Pinned<File> | ThrownSysErrorError;
    try {
      const made = Dir.cwd();
      kept = made;
      result = made.createFileZ(ATTEMPT_TO_CREATE_PACKAGE_JSON_AND_OPEN_Z, new CreateFlags(false, true));
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      result = e;
    }
    if (!(result instanceof ThrownSysErrorError)) {
      packageJsonFile = result;
    } else {
      const err = result.error;
      const p = err.getName();
      printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error:${c.r} ${formatted(f => rawFmt(p, f))} create package.json\n`);
      crash();
    }
  } finally {
    if (kept !== null) kept.drop();
  }
  let packageJsonFileLives = true;
  try {
    try {
      packageJsonFile.pwriteAll(NEW_PACKAGE_JSON, 0n);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      return new ThrownInstallErrorError(errorFromSysErrorError(e.error));
    }
    packageJsonFileLives = false;
    return packageJsonFile;
  } finally {
    if (packageJsonFileLives) packageJsonFile.drop();
  }
}

export function attemptToCreatePackageJson(): true | ThrownInstallErrorError {
  "use inline";
  const result = attemptToCreatePackageJsonAndOpen();
  if (result instanceof ThrownInstallErrorError) return result;
  result.drop();
  return true;
}

export function saveLockfile(
  this_: PackageManager,
  loadResult: LoadResult,
  saveFormat: LockfileFormat,
  hadAnyDiffs: boolean,
  lockfileBeforeInstall: Lockfile,
  packagesLenBeforeInstall: usize,
  logLevel: LogLevel,
): boolean {
  if (this_.lockfile.isEmpty()) {
    if (!this_.options.dryRun) {
      block: {
        let deleteFormat: LockfileFormat;
        switch (loadResult.kind) {
          case LoadResultKind.NotFound:
            break block;
          case LoadResultKind.Err:
            deleteFormat = loadResult.value.format;
            break;
          case LoadResultKind.Ok:
            deleteFormat = loadResult.value.format;
            break;
        }
        let result: true | ThrownSysErrorError;
        try {
          unlinkat(fdCwd(), deleteFormat === LockfileFormat.Text ? SAVE_LOCKFILE_Z : SAVE_LOCKFILE_Z_1);
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownSysErrorError)) throw e;
          result = e;
        }
        if (!!(result instanceof ThrownSysErrorError)) {
          const err = result.error;
          // we don't care
          if (err.getErrno() === SystemErrno.ENOENT) {
            if (hadAnyDiffs) return false;
            break block;
          }
          if (logLevel !== LogLevel.Silent) errSys(err, "failed to delete empty lockfile");
          return false;
        }
      }
    }
    if (!this_.options.global) {
      if (logLevel !== LogLevel.Silent) {
        if (this_.subcommand === Subcommand.Remove) {
          printTo(Destination.Stderr, `\npackage.json has no dependencies! Deleted empty lockfile\n`);
        } else if (enableColorFor(Destination.Stderr)) {
          printTo(Destination.Stderr, `No packages! Deleted empty lockfile\n`);
        } else {
          printTo(Destination.Stderr, `No packages! Deleted empty lockfile\n`);
        }
      }
    }
    return false;
  }
  if (logLevelShowProgress(logLevel)) {
    this_.progress.supportsAnsiEscapeCodes = enableAnsiColorsStderr();
    this_.progress.start(progressStringsSave(), 0);
    this_.progress.refresh();
  }
  const old = this_.lockfile.convertedRows;
  this_.lockfile.convertedRows = null;
  if (old !== null) {
    const packagesLen = Math.min(packagesLenBeforeInstall, this_.lockfile.packages.len);
    const generateMetaHash = this_.lockfile.generateMetaHash(false, packagesLen);
    const result = generateMetaHash instanceof ThrownInstallErrorError ? zeros(32) : generateMetaHash;
    put32(this_.lockfile.metaHash, 0, result);
  }
  const wrote = this_.lockfile.saveToDisk(loadResult, this_.options);
  // delete binary lockfile if saving text lockfile
  if (saveFormat === LockfileFormat.Text && loadResultLoadedFromBinaryLockfile(loadResult)) {
    failureOf(() => unlinkat(fdCwd(), SAVE_LOCKFILE_Z_2), ThrownSysErrorError);
  }
  if (logLevelShowProgress(logLevel)) {
    this_.progress.end();
    this_.progress.refresh();
    this_.progress.end();
    this_.progress.become(Progress.default());
  } else if (wrote && logLevel !== LogLevel.Silent) {
    printTo(Destination.Stderr, `Saved lockfile\n`);
    flush();
  }
  return wrote;
}

export function updateLockfileIfNeeded(manager: PackageManager, loadResult: LoadResult): true | ThrownInstallErrorError {
  if (loadResult.kind === LoadResultKind.Ok) {
    if (loadResult.value.serializerResult.packagesNeedUpdate) {
      for (const meta of multiArrayListItemsMetaMut(manager.lockfile.packages)) {
        // these are possibly updated later, but need to make sure non are zero
        meta.setHasInstallScript(false);
      }
    }
  }
  return true;
}

export function writeYarnLock(this_: PackageManager): true | ThrownInstallErrorError {
  // Printed in the header. A lockfile that was loaded from bun.lock has none.
  const packagesLen = this_.lockfile.packages.len;
  const result = this_.lockfile.generateMetaHash(false, packagesLen);
  if (result instanceof ThrownInstallErrorError) return result;
  put32(this_.lockfile.metaHash, 0, result);
  const buf = pinned(new Buf(0x1000));
  const print2 = print_VecU8(this_.lockfile, buf);
  if (print2 instanceof ThrownInstallErrorError) return print2;
  replaceInCwd(zStrFromSliceWithNul(letters("yarn.lock\u0000")), buf.bytes(), 438);
  return true;
}

const CACHE_VERSION_CURRENT: usize = 1;

function verboseInstall(): boolean {
  return installPackageManagerVerboseInstall();
}

export class ThrownDirectoryError {
  constructor(readonly error: DirectoryError) {}
}

class ThrownTemporaryDirectory {
  constructor(readonly error: TemporaryDirectory) {}
}
