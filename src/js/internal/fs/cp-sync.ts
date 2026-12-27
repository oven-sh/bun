// Taken and modified from node.js: https://github.com/nodejs/node/blob/main/lib/internal/fs/cp/cp-sync.js
// Also hosts the option validation and SystemError construction shared with
// internal/fs/cp (async) and the fs.cpSync/fs.cp/fs.promises.cp dispatchers,
// ported from node lib/internal/fs/utils.js and lib/internal/errors.js.
const { validateObject, validateBoolean, validateFunction, validateInteger } = require("internal/validators");
const {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmdirSync,
  statSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
} = require("node:fs");
const { dirname, isAbsolute, parse, sep, toNamespacedPath } = require("node:path");
const hasPermissionModel: boolean = !IS_COMPILED_AHEAD_OF_TIME && $bindgen("permission.bind.ts", "isEnabled")();
const join = $bindgen("node_path.bind.ts", "joinWithOriginalNormalize");
const resolve = $bindgen("node_path.bind.ts", "resolveWithRealCwd");

const { EEXIST, EISDIR, EINVAL, ENOTDIR } = $processBindingConstants.os.errno;

const ArrayPrototypeEvery = Array.prototype.every;
const ArrayPrototypeFilter = Array.prototype.filter;
const StringPrototypeSplit: (this: string, separator: string, limit?: number) => string[] = String.prototype.split;
const StringPrototypeToWellFormed = String.prototype.toWellFormed;

// COPYFILE_EXCL | COPYFILE_FICLONE | COPYFILE_FICLONE_FORCE
const kMaxCopyMode = 7;

const defaultCpOptions = {
  dereference: false,
  errorOnExist: false,
  filter: undefined,
  force: true,
  preserveTimestamps: false,
  recursive: false,
  verbatimSymlinks: false,
  mode: 0,
};

interface SystemErrorContext {
  message: string;
  path?: string;
  dest?: string;
  syscall: string;
  errno: number;
  code: string;
}

function systemError(code: string, prefix: string, context: SystemErrorContext) {
  return new (require("internal/system_error").SystemError)(code, prefix, context);
}

function fsCpDirToNonDirError(context: SystemErrorContext) {
  return systemError("ERR_FS_CP_DIR_TO_NON_DIR", "Cannot overwrite non-directory with directory", context);
}

function fsCpEExistError(context: SystemErrorContext) {
  return systemError("ERR_FS_CP_EEXIST", "Target already exists", context);
}

function fsCpEinvalError(context: SystemErrorContext) {
  return systemError("ERR_FS_CP_EINVAL", "Invalid src or dest", context);
}

function fsCpFifoPipeError(context: SystemErrorContext) {
  return systemError("ERR_FS_CP_FIFO_PIPE", "Cannot copy a FIFO pipe", context);
}

function fsCpNonDirToDirError(context: SystemErrorContext) {
  return systemError("ERR_FS_CP_NON_DIR_TO_DIR", "Cannot overwrite directory with non-directory", context);
}

function fsCpSocketError(context: SystemErrorContext) {
  return systemError("ERR_FS_CP_SOCKET", "Cannot copy a socket file", context);
}

function fsCpSymlinkToSubdirectoryError(context: SystemErrorContext) {
  return systemError("ERR_FS_CP_SYMLINK_TO_SUBDIRECTORY", "Cannot overwrite symlink in subdirectory of self", context);
}

function fsCpUnknownError(context: SystemErrorContext) {
  return systemError("ERR_FS_CP_UNKNOWN", "Cannot copy an unknown file type", context);
}

function fsEisdirError(context: SystemErrorContext) {
  return systemError("ERR_FS_EISDIR", "Path is a directory", context);
}

function getValidMode(mode: number | null | undefined) {
  if (mode == null) {
    return 0;
  }
  validateInteger(mode, "mode", 0, kMaxCopyMode);
  return mode;
}

const kValidatedCpOptions = Symbol("kValidatedCpOptions");

function validateCpOptions(options: Partial<CpOptions> | undefined): CpOptions;
function validateCpOptions(options) {
  // Callback fs.cp validates before delegating to fs.promises.cp; the brand
  // lets the second pass skip re-validating the same object.
  if (options?.[kValidatedCpOptions]) return options;
  if (options === undefined) {
    options = { ...defaultCpOptions };
    options[kValidatedCpOptions] = true;
    return options;
  }
  validateObject(options, "options");
  options = { ...defaultCpOptions, ...options };
  validateBoolean(options.dereference, "options.dereference");
  validateBoolean(options.errorOnExist, "options.errorOnExist");
  validateBoolean(options.force, "options.force");
  validateBoolean(options.preserveTimestamps, "options.preserveTimestamps");
  validateBoolean(options.recursive, "options.recursive");
  validateBoolean(options.verbatimSymlinks, "options.verbatimSymlinks");
  options.mode = getValidMode(options.mode);
  if (options.dereference === true && options.verbatimSymlinks === true) {
    throw $ERR_INCOMPATIBLE_OPTION_PAIR(
      'Option "dereference" cannot be used in combination with option "verbatimSymlinks"',
    );
  }
  const { filter } = options;
  if (filter !== undefined) {
    validateFunction(filter, "options.filter");
  }
  options[kValidatedCpOptions] = true;
  return options;
}

function areIdentical(srcStat: AnyStats, destStat: AnyStats) {
  return destStat.ino && destStat.dev && destStat.ino === srcStat.ino && destStat.dev === srcStat.dev;
}

// The file system gets U+FFFD in place of a lone surrogate.
const normalizePathToArray = (path: string) =>
  ArrayPrototypeFilter.$call(
    StringPrototypeSplit.$call(StringPrototypeToWellFormed.$call(resolve(path)), sep),
    Boolean,
  );

// Return true if dest is a subdir of src, otherwise false.
// It only checks the path strings.
function isSrcSubdir(src: string, dest: string) {
  const srcArr = normalizePathToArray(src);
  const destArr = normalizePathToArray(dest);
  return ArrayPrototypeEvery.$call(srcArr, (cur, i) => destArr[i] === cur);
}

type Stats = $Node.Stats;
type BigIntStats = $Node.BigIntStats;
type AnyStats = Stats | BigIntStats;

interface CpOptions {
  dereference: boolean;
  errorOnExist: boolean;
  filter: ((src: string, dest: string) => boolean | Promise<boolean>) | undefined;
  force: boolean;
  preserveTimestamps: boolean;
  recursive: boolean;
  verbatimSymlinks: boolean;
  mode: number;
}

interface CheckedPaths {
  __proto__: null;
  srcStat: BigIntStats;
  destStat: BigIntStats | null | undefined;
  skipped: false;
}

interface SkippedPaths {
  __proto__: null;
  srcStat?: undefined;
  destStat?: undefined;
  skipped: true;
}

function passesFilter(src: string, dest: string, opts: CpOptions) {
  if (!opts.filter) return true;
  const shouldCopy = opts.filter(src, dest);
  if ($isPromise(shouldCopy)) {
    throw $ERR_INVALID_RETURN_VALUE("boolean", "filter", shouldCopy);
  }
  return !!shouldCopy;
}

function checkPathsSync(src: string, dest: string, opts: CpOptions & { filter: undefined }): CheckedPaths;
function checkPathsSync(src: string, dest: string, opts: CpOptions, inNewDir?: boolean): CheckedPaths | SkippedPaths;
function checkPathsSync(src: string, dest: string, opts: CpOptions, inNewDir = false): CheckedPaths | SkippedPaths {
  if (!passesFilter(src, dest, opts)) return { __proto__: null, skipped: true };
  if (!IS_COMPILED_AHEAD_OF_TIME && hasPermissionModel) {
    const { check } = require("internal/process/permission");
    check("fs.read", toNamespacedPath(Buffer.from(src).toString()));
    check("fs.write", toNamespacedPath(Buffer.from(dest).toString()));
  }
  const { srcStat, destStat } = getStatsSync(src, dest, opts, inNewDir);

  if (destStat) {
    if (areIdentical(srcStat, destStat)) {
      throw fsCpEinvalError({
        message: "src and dest cannot be the same",
        path: dest,
        syscall: "cp",
        errno: EINVAL,
        code: "EINVAL",
      });
    }
    if (srcStat.isDirectory() && !destStat.isDirectory()) {
      throw fsCpDirToNonDirError({
        message: `cannot overwrite non-directory ${dest} with directory ${src}`,
        path: dest,
        syscall: "cp",
        errno: EISDIR,
        code: "EISDIR",
      });
    }
    if (!srcStat.isDirectory() && destStat.isDirectory()) {
      throw fsCpNonDirToDirError({
        message: `cannot overwrite directory ${dest} with non-directory ${src}`,
        path: dest,
        syscall: "cp",
        errno: ENOTDIR,
        code: "ENOTDIR",
      });
    }
  }

  if (srcStat.isDirectory() && isSrcSubdir(src, dest)) {
    throw fsCpEinvalError({
      message: `cannot copy ${src} to a subdirectory of self ${dest}`,
      path: dest,
      syscall: "cp",
      errno: EINVAL,
      code: "EINVAL",
    });
  }
  return { __proto__: null, srcStat, destStat, skipped: false };
}

function getStatsSync(src: string, dest: string, opts: CpOptions, inNewDir: boolean) {
  const statFunc = opts.dereference ? statSync : lstatSync;
  const srcStat = statFunc(src, { bigint: true });
  let destStat: BigIntStats | undefined;
  try {
    // Unlike lstatSync(), a statSync() that does not throw for ENOENT hides ENOTDIR too.
    const throwIfNoEntry = opts.dereference && !inNewDir;
    destStat = statFunc(dest, { bigint: true, throwIfNoEntry }) as BigIntStats | undefined;
  } catch (err: any) {
    if (err.code !== "ENOENT") throw err;
  }
  return { srcStat, destStat };
}

function checkParentPathsSync(src: string, srcStat: BigIntStats, dest: string) {
  const srcParent = resolve(dirname(src));
  const destParent = resolve(dirname(dest));
  if (destParent === srcParent || destParent === parse(destParent).root) return;
  let destStat: BigIntStats;
  try {
    destStat = statSync(destParent, { bigint: true });
  } catch (err: any) {
    if (err.code === "ENOENT") return;
    throw err;
  }
  if (areIdentical(srcStat, destStat)) {
    throw fsCpEinvalError({
      message: `cannot copy ${src} to a subdirectory of self ${dest}`,
      path: dest,
      syscall: "cp",
      errno: EINVAL,
      code: "EINVAL",
    });
  }
  return checkParentPathsSync(src, srcStat, destParent);
}

// The native recursive copy (a single clonefile() on macOS) copies symlinks
// verbatim and clones special files, while node rewrites relative symlink
// targets against the source tree and raises ERR_FS_CP_SOCKET /
// ERR_FS_CP_FIFO_PIPE. It is therefore only node-equivalent for trees made of
// regular files and directories; anything else — including entries whose type
// the filesystem does not report — bails to the ported walker. Scan errors
// also bail so the walker surfaces them the way node would.
function treeContainsOnlyFilesAndDirsSync(root: string) {
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop()!;
    let entries: $Node.Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return false;
    }
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (entry.isDirectory()) {
        stack.push(join(dir, entry.name));
      } else if (!entry.isFile()) {
        return false;
      }
    }
  }
  return true;
}

// node-correct validation before handing off to the native fast path
// (which performs the copy but does not implement node's cp error codes).
function tryNativeFastPathSync(src: string, dest: string, opts: CpOptions & { filter: undefined }) {
  const checked = checkPathsSync(src, dest, opts);
  const { srcStat, destStat } = checked;
  checkParentPathsSync(src, srcStat, dest);
  if (srcStat.isDirectory() && !opts.recursive) {
    throw fsEisdirError({
      message: `${src} is a directory (not copied)`,
      path: src,
      syscall: "cp",
      errno: EISDIR,
      code: "EISDIR",
    });
  }
  if (srcStat.isDirectory()) {
    // On macOS the native path clones the whole tree with a single
    // clonefile(). Only take it when the result is indistinguishable from
    // node's walker: dest must not exist (no merge semantics) and the tree
    // must contain only regular files and directories.
    return {
      ok: process.platform === "darwin" && !destStat && treeContainsOnlyFilesAndDirsSync(src),
      checked,
    };
  }
  // The single-file native copy is only node-equivalent for regular-file ->
  // regular-file (or missing dest). Symlinks (node resolves relative link
  // targets) and special files (node-specific error codes) must go through
  // the ported implementation.
  return { ok: srcStat.isFile() && (!destStat || destStat.isFile()), checked };
}

function cpSyncFn(src: string, dest: string, opts: CpOptions, checked?: CheckedPaths) {
  // `checked` carries the stats from a preceding tryNativeFastPathSync so the
  // fallback doesn't re-run the same checkPaths/checkParentPaths syscalls.
  const { srcStat, destStat, skipped } = checked ?? checkPathsSync(src, dest, opts);
  if (skipped) return;
  if (checked === undefined) checkParentPathsSync(src, srcStat, dest);
  return checkParentDir(destStat, src, dest, opts);
}

function checkParentDir(destStat: BigIntStats | null | undefined, src: string, dest: string, opts: CpOptions) {
  const destParent = dirname(dest);
  if (!existsSync(destParent)) mkdirSync(destParent, { recursive: true });
  return getStats(destStat, src, dest, opts);
}

function getStats(destStat: BigIntStats | null | undefined, src: string, dest: string, opts: CpOptions) {
  const statSyncFn = opts.dereference ? statSync : lstatSync;
  const srcStat = statSyncFn(src);

  if (srcStat.isDirectory() && opts.recursive) {
    return onDir(srcStat, destStat, src, dest, opts);
  } else if (srcStat.isDirectory()) {
    throw fsEisdirError({
      message: `${src} is a directory (not copied)`,
      path: src,
      syscall: "cp",
      errno: EISDIR,
      code: "EISDIR",
    });
  } else if (srcStat.isFile() || srcStat.isCharacterDevice() || srcStat.isBlockDevice()) {
    return onFile(srcStat, destStat, src, dest, opts);
  } else if (srcStat.isSymbolicLink()) {
    return onLink(destStat, src, dest, opts);
  } else if (srcStat.isSocket()) {
    throw fsCpSocketError({
      message: `cannot copy a socket file: ${dest}`,
      path: dest,
      syscall: "cp",
      errno: EINVAL,
      code: "EINVAL",
    });
  } else if (srcStat.isFIFO()) {
    throw fsCpFifoPipeError({
      message: `cannot copy a FIFO pipe: ${dest}`,
      path: dest,
      syscall: "cp",
      errno: EINVAL,
      code: "EINVAL",
    });
  }
  throw fsCpUnknownError({
    message: `cannot copy an unknown file type: ${dest}`,
    path: dest,
    syscall: "cp",
    errno: EINVAL,
    code: "EINVAL",
  });
}

function onFile(
  srcStat: AnyStats,
  destStat: BigIntStats | null | undefined,
  src: string,
  dest: string,
  opts: CpOptions,
) {
  if (!destStat) return copyFile(srcStat, src, dest, opts);
  return mayCopyFile(srcStat, src, dest, opts);
}

function mayCopyFile(srcStat: AnyStats, src: string, dest: string, opts: CpOptions) {
  if (opts.force) {
    unlinkSync(dest);
    return copyFile(srcStat, src, dest, opts);
  } else if (opts.errorOnExist) {
    throw fsCpEExistError({
      message: `${dest} already exists`,
      path: dest,
      syscall: "cp",
      errno: EEXIST,
      code: "EEXIST",
    });
  }
}

function copyFile(srcStat: AnyStats, src: string, dest: string, opts: CpOptions) {
  copyFileSync(src, dest, opts.mode);
  const srcMode = Number(srcStat.mode);
  if (opts.preserveTimestamps) handleTimestamps(srcMode, src, dest);
  return setDestMode(dest, srcMode);
}

function handleTimestamps(srcMode: number, src: string, dest: string) {
  // Make sure the file is writable before setting the timestamp
  // otherwise open fails with EPERM when invoked with 'r+'
  // (through utimes call)
  if (fileIsNotWritable(srcMode)) makeFileWritable(dest, srcMode);
  return setDestTimestamps(src, dest);
}

function fileIsNotWritable(srcMode: number) {
  return (srcMode & 0o200) === 0;
}

function makeFileWritable(dest: string, srcMode: number) {
  return setDestMode(dest, srcMode | 0o200);
}

function setDestMode(dest: string, srcMode: number) {
  return chmodSync(dest, srcMode);
}

function setDestTimestamps(src: string, dest: string) {
  // The initial srcStat.atime cannot be trusted
  // because it is modified by the read(2) system call
  // (See https://nodejs.org/api/fs.html#fs_stat_time_values)
  const updatedSrcStat = statSync(src);
  return utimesSync(dest, updatedSrcStat.atime, updatedSrcStat.mtime);
}

function onDir(srcStat: Stats, destStat: BigIntStats | null | undefined, src: string, dest: string, opts: CpOptions) {
  if (!destStat) return mkDirAndCopy(srcStat.mode, src, dest, opts);
  if (opts.errorOnExist && !opts.force) {
    throw fsCpEExistError({
      message: `${dest} already exists`,
      path: dest,
      syscall: "cp",
      errno: EEXIST,
      code: "EEXIST",
    });
  }
  copyDir(src, dest, opts, false);
  if (opts.preserveTimestamps) setDestTimestamps(src, dest);
}

let hasVirtualFileSystem = false;
function noteVirtualFileSystem() {
  hasVirtualFileSystem = true;
}

// `NodeFS::cp_new_tree` sees only the disk, and asks for no permission below the two roots.
function canCopyNewTreeNatively(opts: CpOptions) {
  return (
    process.platform === "linux" &&
    !(opts.filter || opts.dereference || opts.preserveTimestamps || opts.verbatimSymlinks || opts.mode) &&
    !(hasPermissionModel || hasVirtualFileSystem || Bun.isStandaloneExecutable)
  );
}

// `NodeFS::cp_new_tree` says ENOTSUP to a special file, or ENXIO to a socket that was listed as a file.
function newTreeError(err: any) {
  if (err.code !== "ENOTSUP" && err.code !== "ENXIO") return err;
  const { path, dest } = err;
  const stats = lstatSync(path, { throwIfNoEntry: false });
  const context = { path: dest, syscall: "cp", errno: EINVAL, code: "EINVAL" };
  if (stats?.isSocket()) return fsCpSocketError({ message: `cannot copy a socket file: ${dest}`, ...context });
  if (stats?.isFIFO()) return fsCpFifoPipeError({ message: `cannot copy a FIFO pipe: ${dest}`, ...context });
  return err;
}

function mkDirAndCopy(srcMode: number, src: string, dest: string, opts: CpOptions) {
  if (canCopyNewTreeNatively(opts)) {
    const skipSpecialFiles = $bindgen("node_options_binding.bind.ts", "startedAsNode")();
    try {
      return require("internal/fs/binding").cpSync(src, dest, true, true, false, 0, true, skipSpecialFiles);
    } catch (err) {
      throw newTreeError(err);
    }
  }
  mkdirSync(dest);
  copyDir(src, dest, opts, true);
  if (opts.preserveTimestamps) setDestTimestamps(src, dest);
  return setDestMode(dest, srcMode);
}

// Whether to copy the target of the link `src`. See CopyDirRecursive in https://github.com/nodejs/node/blob/v26.12.1/src/node_file.cc
function makeRoomForLinkTarget(src: string, dest: string, opts: CpOptions) {
  const destStat = lstatSync(dest, { throwIfNoEntry: false });
  if (!destStat) return true;
  const srcStat = statSync(src);
  // Throws EEXIST.
  if (srcStat.isDirectory() && destStat.isFile()) mkdirSync(dest);
  if (srcStat.isFile() && destStat.isDirectory()) {
    if (!opts.force) {
      // Only throws, for `errorOnExist`.
      mayCopyFile(srcStat, src, dest, opts);
      return false;
    }
    rmdirSync(dest);
  }
  return true;
}

// What an earlier copy without `dereference` leaves. checkPathsSync() reports the errors, after the filter.
function areLinksToOneFile(src: string, dest: string) {
  try {
    if (!lstatSync(dest, { throwIfNoEntry: false })?.isSymbolicLink()) return false;
    const srcStat = statSync(src, { bigint: true });
    return srcStat.isFile() && !!areIdentical(srcStat, statSync(dest, { bigint: true }));
  } catch {
    return false;
  }
}

function copyDir(src: string, dest: string, opts: CpOptions, isNew: boolean) {
  for (const dirent of readdirSync(src, { withFileTypes: true })) {
    const { name } = dirent;
    // Without a filter, Node walks the tree natively and passes over these (CpSyncCopyDir in src/node_file.cc).
    if (
      !opts.filter &&
      (dirent.isSocket() || dirent.isFIFO() || dirent.isCharacterDevice() || dirent.isBlockDevice()) &&
      $bindgen("node_options_binding.bind.ts", "startedAsNode")()
    )
      continue;
    const srcItem = join(src, name);
    const destItem = join(dest, name);
    if (opts.dereference && dirent.isSymbolicLink() && areLinksToOneFile(srcItem, destItem)) {
      // From the real path, since `srcItem` may lead through the link that is replaced.
      if (passesFilter(srcItem, destItem, opts)) {
        mayCopyFile(statSync(srcItem), realpathSync.native(srcItem), destItem, opts);
      }
      continue;
    }
    if (
      opts.dereference &&
      !opts.filter &&
      dirent.isSymbolicLink() &&
      $bindgen("node_options_binding.bind.ts", "startedAsNode")() &&
      !makeRoomForLinkTarget(srcItem, destItem, opts)
    )
      continue;
    const { srcStat, destStat, skipped } = checkPathsSync(srcItem, destItem, opts, isNew);
    if (skipped) continue;
    if (srcStat.isFile()) onFile(srcStat, destStat, srcItem, destItem, opts);
    else getStats(destStat, srcItem, destItem, opts);
  }
}

function onLink(destStat: BigIntStats | null | undefined, src: string, dest: string, opts: CpOptions) {
  let resolvedSrc = readlinkSync(src);
  if (!opts.verbatimSymlinks && !isAbsolute(resolvedSrc)) {
    resolvedSrc = resolve(dirname(src), resolvedSrc);
  }
  let srcIsDir = false;
  try {
    srcIsDir = statSync(src).isDirectory();
  } catch {}
  const symlinkType = srcIsDir ? "dir" : "file";
  if (!destStat) {
    return symlinkSync(resolvedSrc, dest, symlinkType);
  }
  let resolvedDest: string;
  try {
    resolvedDest = readlinkSync(dest);
  } catch (err: any) {
    // Dest exists and is a regular file or directory,
    // Windows may throw UNKNOWN error. If dest already exists,
    // fs throws error anyway, so no need to guard against it here.
    if (err.code === "EINVAL" || err.code === "UNKNOWN") {
      return symlinkSync(resolvedSrc, dest, symlinkType);
    }
    throw err;
  }
  if (!isAbsolute(resolvedDest)) {
    resolvedDest = resolve(dirname(dest), resolvedDest);
  }
  if (srcIsDir && isSrcSubdir(resolvedSrc, resolvedDest)) {
    throw fsCpEinvalError({
      message: `cannot copy ${resolvedSrc} to a subdirectory of self ${resolvedDest}`,
      path: dest,
      syscall: "cp",
      errno: EINVAL,
      code: "EINVAL",
    });
  }
  // Prevent copy if src is a subdir of dest since unlinking
  // dest in this case would result in removing src contents
  // and therefore a broken symlink would be created.
  if (statSync(dest).isDirectory() && isSrcSubdir(resolvedDest, resolvedSrc)) {
    throw fsCpSymlinkToSubdirectoryError({
      message: `cannot overwrite ${resolvedDest} with ${resolvedSrc}`,
      path: dest,
      syscall: "cp",
      errno: EINVAL,
      code: "EINVAL",
    });
  }
  return copyLink(resolvedSrc, dest, symlinkType);
}

function copyLink(resolvedSrc: string, dest: string, symlinkType: "dir" | "file") {
  unlinkSync(dest);
  return symlinkSync(resolvedSrc, dest, symlinkType);
}

export default {
  cpSyncFn,
  validateCpOptions,
  tryNativeFastPathSync,
  noteVirtualFileSystem,
  canCopyNewTreeNatively,
  newTreeError,
  errno: { EEXIST, EISDIR, EINVAL, ENOTDIR },
  fsCpDirToNonDirError,
  fsCpEExistError,
  fsCpEinvalError,
  fsCpFifoPipeError,
  fsCpNonDirToDirError,
  fsCpSocketError,
  fsCpSymlinkToSubdirectoryError,
  fsCpUnknownError,
  fsEisdirError,
  areIdentical,
  isSrcSubdir,
};
