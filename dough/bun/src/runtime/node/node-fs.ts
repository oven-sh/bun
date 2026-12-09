"use on demand";
import { type Bytes, NOTHING, kept } from "../../../rust/bytes.ts";
import { caught, failureOf, unreachable } from "../../../rust/core.ts";
import { pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { CoreString } from "../../bun-core/string/index.ts";
import { FD_INVALID, type Fd, fdCwd, zBoxAsZstr, zBoxFromBytes, zStrIsEmpty, zStrLen } from "../../bun-core/util.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import { type PathLike, type PathOrFileDescriptor, pathLikeSlice } from "../../jsc/node-path.ts";
import type { Stat } from "../../model/libc/unix/linux-like/linux.ts";
import { isBunStandaloneFilePath } from "../../options-types/index.ts";
import { ancestors, dirname, isSep, root, withoutTrailingSep } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { type StringOrBuffer, pathLikeOsPathKernel32 } from "./types.ts";
import { StandaloneModuleGraph } from "../../standalone-graph/compiled-program.ts";
import { SysErrorError, ThrownSysErrorError } from "../../sys/error.ts";
import {
  APPEND,
  CREAT,
  EXCL,
  RDWR,
  TAG_mkdir,
  TAG_open,
  TRUNC,
  type Tag,
  WRONLY,
  directoryExistsAt,
  exists,
  lstatat,
  mkdir,
} from "../../sys/index.ts";

function unitOnCreateDir(self: true, other: Bytes): void {
  "use inline";
}

/** In UTF-8, without the prefix that Windows needs for a long path. */
function pathToShow(path: Bytes): Pinned<GenericPath<Pinned<HeapBackend>>> {
  "use inline";
  const path2 = pinned(GenericPath.fromU8(path));
  path2.stripNtPrefix();
  return path2;
}

function standaloneModuleGraph(): Pinned<StandaloneModuleGraph> | null {
  return StandaloneModuleGraph.getRef();
}

function compiledProgramGraph(): Pinned<StandaloneModuleGraph> | null {
  "use inline";
  const moduleGraph = standaloneModuleGraph();
  return moduleGraph !== null && moduleGraph.compiledProgram !== null ? moduleGraph : null;
}

/** The graph, for a path under its own root: it is asked in front of the disk. */
export function graphBeforeDisk(path: Bytes): Pinned<StandaloneModuleGraph> | null {
  "use inline";
  const moduleGraph = standaloneModuleGraph();
  return moduleGraph !== null && isBunStandaloneFilePath(path) ? moduleGraph : null;
}

/** The graph, for any other path. */
function graphAfterDisk(path: Bytes): Pinned<StandaloneModuleGraph> | null {
  const programGraph = compiledProgramGraph();
  return programGraph !== null && !isBunStandaloneFilePath(path) ? programGraph : null;
}

/** For a removal by the program, which may remove files of its own, also half of a folder. */
export function noteFoundOnDisk(): void {
  const graph = compiledProgramGraph();
  if (graph !== null) graph.noteFoundOnDisk();
}

export function noteProcessStart(): void {
  "use inline";
  const graph = compiledProgramGraph();
  if (graph !== null) graph.noteProcessStart();
}

/** The program has removed `path` from the disk or renamed it, so the copy in the executable is not what it finds there any more. */
export function forgetInExecutable(path: Bytes): void {
  "use inline";
  const graph = graphAfterDisk(path);
  if (graph !== null && graph.mayAnswerFor(path)) graph.forgetSourcePath(path);
}

/** `force` has passed over `path`, which the disk does not have. */
export function forgetUnaskedFiles(path: Bytes): void {
  "use inline";
  const graph = graphAfterDisk(path);
  if (graph !== null && graph.mayAnswerFor(path)) graph.forgetUnaskedFiles(path);
}

/** The program has renamed `old` to `new`. Two names of one file are both left as they are. */
export function forgetRenamedFile(old: Bytes, new_: Bytes): void {
  if (compiledProgramGraph() === null || exists(old)) return;
  forgetInExecutable(old);
  noteWrittenFile(new_);
}

export const FLAGS_OF_WRITES: i32 = WRONLY | RDWR | CREAT | TRUNC | APPEND;

/** The program has written `path` on the disk. Under the root of the executable the file is the same. */
export function noteWrittenFile(path: Bytes): void {
  "use inline";
  const graph = graphAfterDisk(path);
  if (graph !== null && graph.mayAnswerFor(path)) graph.noteWrittenFile(path);
}

/** The executable holds read-only data. */
export function changeInExecutable(path: Bytes, syscall: Tag): Pinned<SysErrorError> | null {
  const graph = graphBeforeDisk(path);
  if (graph === null) return null;
  const errno = graph.containsFile(path) || graph.findDir(path) ? SystemErrno.EROFS : SystemErrno.ENOENT;
  return SysErrorError.fromCode(errno, syscall).withPath(path);
}

/** The same for what would make `path`: `ifThere` if it is there already, ENOENT if the folder for it is not. */
export function creationInExecutable(path: Bytes, syscall: Tag, ifThere: SystemErrno): Pinned<SysErrorError> | null {
  const graph = graphBeforeDisk(path);
  if (graph === null) return null;
  const errno =
    graph.containsFile(path) || graph.findDir(path)
      ? ifThere
      : graph.findDir(dirname(path) ?? letters("/"))
        ? SystemErrno.EROFS
        : SystemErrno.ENOENT;
  return SysErrorError.fromCode(errno, syscall).withPath(path);
}

/** What the program finds in the executable in the folder `path`, if the disk has that and not the sources. It can't be moved or removed with the folder. */
export function holdsMoreThanDisk(path: Bytes): boolean {
  const path2 = withoutTrailingSep(path);
  const graph = graphAfterDisk(path2);
  return (
    graph !== null && graph.mayAnswerFor(path2) && isOnDiskAt(fdCwd(), path2) && pinned(graph.listBesideDisk(path2, false)).length !== 0
  );
}

/** Whether a rename over `path` is refused: the executable has a folder there, or more of it than the disk has. */
export function refusesRenameOver(path: Bytes): boolean {
  "use inline";
  return holdsMoreThanDisk(path) || isEmbeddedFolder(path);
}

/** Whether `path` is a folder of the executable that is not on disk. */
function isEmbeddedFolder(path: Bytes): boolean {
  "use inline";
  const graph = graphAfterDisk(path);
  return graph !== null && graph.mayAnswerFor(path) && graph.findDir(path);
}

/** Whether the disk has `name`, for a program that may find in the executable what it does not have. */
export function isOnDiskAt(cwd: Fd, name: Bytes): boolean {
  return (
    compiledProgramGraph() === null ||
    !(caught((): Pinned<Stat> => lstatat(cwd, zBoxAsZstr(zBoxFromBytes(name))), ThrownSysErrorError) instanceof ThrownSysErrorError)
  );
}

/** `Bun.write()` would make the folder of an embedded file that the disk does not have. The program is refused instead. */
export function refuseEmbeddedWrite(path: Bytes): Pinned<SysErrorError> | null {
  const truncates = WRONLY | CREAT | TRUNC;
  const refuseOpen = refuseOpenForWrite(path, truncates);
  if (refuseOpen !== null) return refuseOpen;
  const isRefused = !hasFolderOnDisk(path) && (isEmbeddedSourceFile(path) || isEmbeddedFolder(path));
  return isRefused ? SysErrorError.fromCode(SystemErrno.EROFS, TAG_open).withPath(path) : null;
}

/** EEXIST for what would make `path`, where the executable holds a file that is not on the disk. A folder that it holds may be made there: whoever writes into it needs it. */
export function creationOverEmbeddedFile(path: Bytes, syscall: Tag): Pinned<SysErrorError> | null {
  const graph = graphAfterDisk(path);
  if (!(graph !== null && graph.mayAnswerFor(path))) return null;
  const error = (): Pinned<SysErrorError> => SysErrorError.fromCode(SystemErrno.EEXIST, syscall).withPath(path);
  return hasFolderOnDisk(path) && graph.containsFile(path) ? error() : null;
}

/** The same for a folder, which can't lie below such a file either: ENOTDIR. */
export function folderCreationError(path: Bytes): Pinned<SysErrorError> | null {
  const error = creationOverEmbeddedFile(path, TAG_mkdir);
  if (error !== null) return error;
  const graph = graphAfterDisk(path);
  if (graph === null) return null;
  const iterator = pinned(ancestors(path));
  let found: boolean = false;
  let count = 0;
  for (let parent = iterator.iteratorNext(); parent !== null; parent = iterator.iteratorNext()) {
    if (!(count++ >= 1)) continue;
    if (graph.mayAnswerFor(parent) && graph.containsFile(parent)) {
      found = true;
      break;
    }
  }
  return found ? SysErrorError.fromCode(SystemErrno.ENOTDIR, TAG_mkdir).withPath(path) : null;
}

function hasFolderOnDisk(path: Bytes): boolean {
  "use inline";
  const pathDirname = dirname(path);
  return pathDirname === null || exists(pathDirname);
}

/** Called by every open that writes. The executable is read-only. An open that must create a file of the executable fails with EEXIST, and one of a folder with EISDIR. */
export function refuseOpenForWrite(path: Bytes, flags: i32): Pinned<SysErrorError> | null {
  if ((flags & FLAGS_OF_WRITES) === 0) return null;
  const error = creationInExecutable(path, TAG_open, SystemErrno.EROFS);
  if (error !== null) return error;
  const graph = graphAfterDisk(path);
  if (!(graph !== null && graph.mayAnswerFor(path))) return null;
  const exclusive = CREAT | EXCL;
  if ((flags & exclusive) === exclusive) return creationOverEmbeddedFile(path, TAG_open);
  const isFolder = hasFolderOnDisk(path) && graph.findDir(path);
  return isFolder ? SysErrorError.fromCode(SystemErrno.EISDIR, TAG_open).withPath(path) : null;
}

/** Whether the executable holds a file at `path` that the disk does not have. */
function isEmbeddedSourceFile(path: Bytes): boolean {
  const graph = graphAfterDisk(path);
  return graph !== null && graph.mayAnswerFor(path) && graph.containsFile(path);
}

export function isInExecutable(path: Bytes): boolean {
  const graph = graphBeforeDisk(path);
  return graph !== null && (graph.containsFile(path) || graph.findDir(path));
}

/** The disk does not have `path`, and the executable does. */
export function isSourcePathInExecutable(path: Bytes): boolean {
  const graph = graphAfterDisk(path);
  return graph !== null && graph.mayAnswerFor(path) && (graph.containsFile(path) || graph.findDir(path));
}

export function liesBelowEmbeddedFile(path: Bytes): boolean {
  if (path.length === 0) return false;
  const fallbackGraph = (): Pinned<StandaloneModuleGraph> | null => {
    const afterDisk = graphAfterDisk(path);
    return afterDisk !== null && afterDisk.mayAnswerFor(path) ? afterDisk : null;
  };
  const graph = graphBeforeDisk(path) ?? fallbackGraph();
  if (graph === null) return false;
  // `a.txt/` names a folder.
  const named = withoutTrailingSep(path);
  if (named.length < path.length && graph.containsFile(named)) return true;
  const iterator = pinned(ancestors(path));
  let found: boolean = false;
  let count = 0;
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    if (!(count++ >= 1)) continue;
    if (graph.containsFile(next)) {
      found = true;
      break;
    }
  }
  return found;
}

function mkdirOsPath(path: Bytes, mode: u32): void {
  mkdir(path, mode);
}

/**
 * Check whether a directory exists at `(fd, path)` — dispatches on path element width. On
 * Windows `OSPathSliceZ` is already `&WStr`, so forward to the wide overload
 * instead of narrowing to UTF-8 and re-widening. POSIX is a forwarder.
 */
function directoryExistsAtOsPath(dir: Fd, path: Bytes): boolean {
  return directoryExistsAt(dir, path);
}

export const DEFAULT_PERMISSION: u32 = 438;

/** https://github.com/nodejs/node/blob/master/lib/fs.js#L1285 */
export class Mkdir implements Value {
  constructor(
    readonly path: PathLike,
    /** A file mode. If a string is passed, it is parsed as an octal integer. If not specified */
    readonly mode: u32,
    /** If set to true, the return value is never set to a string */
    readonly alwaysReturnNone: boolean,
  ) {}
}

export const MKDIR_DEFAULT_MODE: u32 = 0x1ff;

export class WriteFile implements Value {
  constructor(
    readonly file: PathOrFileDescriptor,
    /** Encoded at the time of construction. */
    readonly data: StringOrBuffer,
    public dirfd: Fd,
  ) {}
}

export const enum StringOrUndefinedKind {
  String,
  None,
}
export type StringOrUndefined = { readonly kind: StringOrUndefinedKind.String } | { readonly kind: StringOrUndefinedKind.None };

export class NodeFS implements Value {
  unused: u8 = 0;

  static default(): Pinned<NodeFS> {
    return new NodeFS();
  }

  mkdirRecursive(this: Pinned<NodeFS>, args: Mkdir): StringOrUndefined {
    return this.mkdirRecursiveImpl(args, true);
  }

  mkdirRecursiveImpl(this: Pinned<NodeFS>, args: Mkdir, ctx: true): StringOrUndefined {
    const error = folderCreationError(pathLikeSlice(args.path));
    if (error !== null) throw new ThrownSysErrorError(error);
    const self = pathLikeOsPathKernel32(args.path, TAG_mkdir);
    const path = self.asSlice();
    if (args.alwaysReturnNone) return this.mkdirRecursiveOsPathImpl(true, path, args.mode, false);
    return this.mkdirRecursiveOsPathImpl(true, path, args.mode, true);
  }

  mkdirFoundExisting(this: Pinned<NodeFS>, path: Bytes, err: Pinned<SysErrorError>): StringOrUndefined {
    // if is a directory, OK. otherwise failure
    const result = caught(() => directoryExistsAtOsPath(FD_INVALID, path), ThrownSysErrorError);
    if (!(result instanceof ThrownSysErrorError) && result) return { kind: StringOrUndefinedKind.None };
    const errno = err.errno;
    const syscall = TAG_mkdir;
    const self = pathToShow(path);
    const path2 = kept(self.asSlice());
    throw new ThrownSysErrorError(new SysErrorError(errno, FD_INVALID, path2, syscall, /* dest */ NOTHING));
  }

  mkdirRecursiveOsPathImpl<RETURN_PATH extends Exact<boolean>>(
    this: Pinned<NodeFS>,
    ctx: true,
    path: Bytes,
    mode: u32,
    returnPath: RETURN_PATH,
  ): StringOrUndefined {
    // First, attempt to create the desired directory
    // If that fails, then walk back up the path until we have a match
    const result = failureOf(() => mkdirOsPath(path, mode), ThrownSysErrorError);
    if (result instanceof ThrownSysErrorError) {
      const err = result.error;
      // `mkpath_np` in macOS also checks for `EISDIR`.
      // it is unclear if macOS lies about if the existing item is
      // a directory or not, so it is checked.
      const errno = err.getErrno();
      if (errno === SystemErrno.EISDIR || errno === SystemErrno.EEXIST) return this.mkdirFoundExisting(path, err);
      if (errno === SystemErrno.ENOENT) {
        // continue
        if (zStrIsEmpty(path)) throw new ThrownSysErrorError(err);
      } else {
        const self = pathToShow(path);
        throw new ThrownSysErrorError(err.withPath(self.asSlice()));
      }
    } else {
      if (!returnPath) return { kind: StringOrUndefinedKind.None };
      CoreString.createFromOsPath(path);
      return { kind: StringOrUndefinedKind.String };
    }
    const parent = pinned(GenericPath.new());
    const isSepAt = (given: usize): boolean => isSep(path[given]);
    const afterRoot = Math.max(root(path).length, 1);
    // iterate backwards until creating the directory works successfully
    let firstMatch: usize = 0;
    const end = zStrLen(path);
    for (let end2 = end - 1; end2 >= afterRoot; end2--) {
      if (!isSepAt(end2)) continue;
      parent.setHeapBackend(path.subarray(0, end2));
      const result = failureOf(() => mkdirOsPath(parent.asSlice(), mode), ThrownSysErrorError);
      if (!(result instanceof ThrownSysErrorError)) {
        unitOnCreateDir(true, parent.asSlice());
      } else {
        const err = result.error;
        switch (err.getErrno()) {
          case SystemErrno.ENOENT:
            continue;
          case SystemErrno.EEXIST:
            break;
          default: {
            // On Windows, this may happen if trying to mkdir replacing a file
            // Handle race condition
            const self = pathToShow(parent.asSlice());
            throw new ThrownSysErrorError(err.withPath(self.asSlice()));
          }
        }
      }
      firstMatch = end2;
      break;
    }
    // after we find one that works, we go forward _after_ the first working directory
    const from = Math.max(afterRoot, firstMatch + 1);
    const end2 = zStrLen(path);
    for (let end = from; end < end2; end++) {
      if (!isSepAt(end)) continue;
      parent.setHeapBackend(path.subarray(0, end));
      const result = failureOf(() => mkdirOsPath(parent.asSlice(), mode), ThrownSysErrorError);
      if (!(result instanceof ThrownSysErrorError)) {
        unitOnCreateDir(true, parent.asSlice());
      } else {
        if (result instanceof ThrownSysErrorError) {
          const err = result.error;
          if (err.getErrno() === SystemErrno.EEXIST) continue;
        }
        if (!(result instanceof ThrownSysErrorError)) unreachable();
        const err = result.error;
        const self = pathToShow(path);
        throw new ThrownSysErrorError(err.withPath(self.asSlice()));
      }
    }
    const result2 = failureOf(() => mkdirOsPath(path, mode), ThrownSysErrorError);
    if (result2 instanceof ThrownSysErrorError) {
      const err = result2.error;
      if (err.getErrno() !== SystemErrno.EEXIST) {
        const self = pathToShow(path);
        throw new ThrownSysErrorError(err.withPath(self.asSlice()));
      }
    }
    if (!returnPath) return { kind: StringOrUndefinedKind.None };
    CoreString.createFromOsPath(path.subarray(0, firstMatch));
    return { kind: StringOrUndefinedKind.String };
  }
}
