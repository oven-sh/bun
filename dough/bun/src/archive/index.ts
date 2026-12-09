"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, isText, kept } from "../../rust/bytes.ts";
import { Ref, caught, failureOf } from "../../rust/core.ts";
import { displayed, formatted } from "../../rust/formatting.ts";
import { maxI64, usizeOf } from "../../rust/integers.ts";
import { aim } from "../../rust/pointers.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { ch, i64, letters, u64, wrapI64, wrapU64 } from "dough";
import { DirnameReader, readDataErrorFmt, skippedHeaderOnSkippedHeader } from "../ahead.ts";
import {
  ErrorKind,
  type ReadDataError,
  ThrownArchiveErrorError,
  ThrownReadDataError,
  errorFromSysErrorError,
  errorFromTarErrorError,
  readDataErrorFromTarErrorError,
  viaSystemErrno,
  via_archiveErrorErrorFromSysErrorError_ThrownSysErrorError,
  via_readDataErrorFromSysErrorError_ThrownSysErrorError,
} from "./error.ts";
import { npmEntryDestination } from "./npm-path.ts";
import { SEP } from "../bun-alloc/index.ts";
import { IS_MAC } from "../bun-core/env.ts";
import { PathFormatOptions, escapeControlCharsFmt_BStr, fmtOsPath } from "../bun-core/fmt.ts";
import { replaceChar } from "../bun-core/index.ts";
import { Destination, err as outputErr, printTintedTo, printTo } from "../bun-core/output.ts";
import { indexOfCharUsize, indexOfScalar, split } from "../bun-core/string/immutable.ts";
import { MutableString } from "../bun-core/string/mutable-string.ts";
import {
  type Fd,
  FileKind,
  MAX_PATH_BYTES,
  fdCwd,
  zBoxAsBytes,
  zBoxAsZstr,
  zBoxFromBytes,
  zStrIsEmpty,
  zStrLen,
} from "../bun-core/util.ts";
import type { StringArrayHashMap } from "../collections/array-hash-map.ts";
import { dropEntryWriter } from "../common/members.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { flush } from "../model/core/output.ts";
import { borrow } from "../model/sys/file.ts";
import { climbsOut, dirnameOrRoot, hasTrailingSep, isAbsolute, withoutTrailingSep } from "../paths/index.ts";
import { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import type { OverwriteListAppender } from "../runtime/cli/create-command.ts";
import { Symlinks, makePath, mkdirat, openat, symlinkatWhereSafe } from "../sys/beneath.ts";
import { Dir } from "../sys/dir.ts";
import { ThrownSysErrorError } from "../sys/error.ts";
import { fdMakePathU8 } from "../sys/fd.ts";
import { File } from "../sys/file.ts";
import { CREAT, CloseOnDrop, TRUNC, WRONLY, ftruncate, openDirAbsolute, openDirAt, openatA_Dir } from "../sys/index.ts";
import { MemoryDecoder } from "../tar/decoder.ts";
import { type TarErrorError, ThrownTarErrorError, errorFmt } from "../tar/error.ts";
import { Dialect, type Entry, EventKind, Options } from "../tar/reader.ts";
import { hash } from "../wyhash/index.ts";

function skippedHeaderHASONFIRSTDIRECTORYNAME(): false {
  return false;
}

function unitHASONFIRSTDIRECTORYNAME(): false {
  return false;
}

/** The entry's path the way the file system takes it. `buf` is scratch space for Windows. */
export function osPath(entry: Pinned<Entry>, buf: Pinned<Buf>): Bytes {
  return entry.getPath();
}

/** The entry's path as a program sees it: the name `osPath` gives the file, in UTF-8 on Windows. */
export function displayPath(entry: Pinned<Entry>): Cow<Bytes, Pinned<Buf>> {
  return { kind: CowKind.Borrowed, value: entry.getPath() };
}

/** A reader for an archive that is all in memory, gzipped or not. Fails for what is not one. */
export function openMemory(bytes: Bytes, dialect: Dialect): Pinned<MemoryDecoder> | ThrownTarErrorError {
  "use inline";
  const result = MemoryDecoder.new(bytes, Options.forHost(dialect));
  if (result instanceof ThrownTarErrorError) return result;
  return result;
}

/** Writes the contents of the current entry to `file`. */
export function readDataInto(reader: Pinned<MemoryDecoder>, file: Pinned<File>, strategy: Pinned<WriteStrategy>): Pinned<File> {
  const writer = EntryWriter.new(file);
  let writerPartLives = true;
  try {
    outer: for (;;) {
      const result = reader.next();
      let e: ThrownTarErrorError;
      if (result instanceof ThrownTarErrorError) {
        e = result;
        throw new ThrownReadDataError(readDataErrorFromTarErrorError(e.error));
      }
      const event = result;
      switch (event.kind) {
        case EventKind.Data: {
          const offset = event.offset;
          const bytes = event.bytes;
          via_readDataErrorFromSysErrorError_ThrownSysErrorError(() => writer.write(strategy, offset, bytes));
          break;
        }
        case EventKind.EndOfEntry: {
          const size = event.size;
          via_readDataErrorFromSysErrorError_ThrownSysErrorError(() => writer.finish(size));
          break outer;
        }
        case EventKind.NeedInput:
        case EventKind.Entry:
        case EventKind.EndOfArchive:
          break outer;
      }
    }
    writerPartLives = false;
    return writer.file;
  } finally {
    if (writerPartLives) writer.file.drop();
  }
}

function logArchiveError(path: Bytes, err: ReadDataError): void {
  "use inline";
  outputErr("archive error", "extracting {}: {}", [
    displayed(fmtOsPath(path, PathFormatOptions.default())),
    formatted(f => readDataErrorFmt(err, f)),
  ]);
}

function logArchiveError_TarErrorError(path: Bytes, err: TarErrorError): void {
  "use inline";
  outputErr("archive error", "extracting {}: {}", [
    displayed(fmtOsPath(path, PathFormatOptions.default())),
    formatted(f => errorFmt(err, f)),
  ]);
}

/** One per extraction. Once `pwrite` fails, later entries don't try it again. */
export class WriteStrategy implements Value {
  constructor(public pwrite: boolean) {}

  moved(): WriteStrategy {
    return new WriteStrategy(this.pwrite);
  }

  static default(): Pinned<WriteStrategy> {
    return new WriteStrategy(true);
  }
}

/**
 * Never sizes a write or an allocation from the entry header or the sparse map, because
 * nothing verifies them.
 */
export class EntryWriter implements Value {
  constructor(
    readonly file: Inline<Pinned<File>>,
    /** One past the last byte written. */
    public end: i64,
    /** The file position, which only `write` and `lseek` move. */
    public cursor: i64,
  ) {}

  [Symbol.dispose](this: Pinned<EntryWriter>): void {
    "use inline";
    dropEntryWriter(this);
  }

  static new(file: Pinned<File>): Pinned<EntryWriter> {
    "use inline";
    return new EntryWriter(file.moved(), 0n, 0n);
  }

  write(this: Pinned<EntryWriter>, strategy: Pinned<WriteStrategy>, offset: i64, data: Bytes): void {
    if (data.length === 0) return;
    if (strategy.pwrite) {
      if (!(failureOf(() => this.file.pwriteAll(data, offset), ThrownSysErrorError) instanceof ThrownSysErrorError)) {
        this.end = maxI64(this.end, wrapI64(offset + i64(data.length)));
        return;
      }
      strategy.pwrite = false;
      if (IS_MAC) {
        printTintedTo(
          Destination.Stderr,
          c => `${c.yellow}debug warn${c.r}${c.d}:${c.r} archive: falling back to write() after pwrite() failure\n`,
        );
        flush();
      }
    }
    if (offset !== this.cursor) {
      this.file.seekTo(wrapU64(offset));
      this.cursor = offset;
    }
    this.file.writeAll(data);
    this.cursor = wrapI64(this.cursor + i64(data.length));
    this.end = maxI64(this.end, this.cursor);
  }

  /** `end` is the length of the file, which the last write need not have reached. */
  finish(this: Pinned<EntryWriter>, end: i64): void {
    "use inline";
    if (end > this.end) {
      ftruncate(this.file.handle, end);
      this.end = end;
    }
  }
}

/**
 * `mkdirat` mode for a directory entry. `perm` is whatever the header
 * encoded (a GNU base-256 field need not fit in `0o7777`), so mask it, then
 * make readable directories listable like node-tar does:
 * https://github.com/npm/node-tar/blob/main/lib/mode-fix.js
 */
export function directoryMode(perm: u32): u32 {
  let mode: u32 = perm & 0xfff;
  if ((mode & 0x100) !== 0) mode = (mode | 64) >>> 0;
  if ((mode & 32) !== 0) mode = (mode | 8) >>> 0;
  if ((mode & 4) !== 0) mode = (mode | 1) >>> 0;
  return mode;
}

export const MAX_OS_PATH: usize = 0x1000;

/** Where the entry `name` of a package is extracted. Both slashes separate, and `..` stops at the destination. Empty for an entry to skip, as on Windows one that has a root, and `null` for a name that is too long. */
export function unrootedEntryDestination(name: Bytes): Pinned<GenericPath<Pinned<HeapBackend>>> | null {
  if (name.length >= MAX_OS_PATH) return null;
  const path = pinned(GenericPath.new());
  path.pushInside(cowDeref_U8s(replaceChar(name, ch("\\"), ch("/"))));
  // How `pushInside` spells a name that starts with a drive.
  if (name.length > 0 && name[name.length - 1] === SEP) path.pushTrailingSepHeapBackend();
  return path;
}

/** An entry's path without its first `count` components. `null` if it has fewer. */
export function skipPathComponents(path: Bytes, count: usize): Bytes | null {
  const sep = ch("/");
  const leadingSeps = (path: Bytes): usize => {
    let count = 0;
    for (const item of path) {
      if (item !== sep) break;
      count++;
    }
    return count;
  };
  path = path.subarray(leadingSeps(path));
  for (let i = 0; i < count; i++) {
    if (path.length === 0) return null;
    path = path.subarray(indexOfScalar(path, sep) ?? path.length);
    path = path.subarray(leadingSeps(path));
  }
  return path;
}

/** Returns the first component of an entry's path, which is the archive's root folder. */
export function firstPathComponent(path: Bytes): Bytes {
  const sep = ch("/");
  let count = 0;
  for (const item of path) {
    if (item !== sep) break;
    count++;
  }
  const rest = path.subarray(count);
  return rest.subarray(0, indexOfScalar(rest, sep) ?? rest.length);
}

/** What is made before an entry is: everything up to the last separator, so `a/b` for `a/b/`. */
function folderOfEntry(path: Bytes): Bytes {
  if (hasTrailingSep(path)) return withoutTrailingSep(path);
  return dirnameOrRoot(path);
}

/**
 * Validates that a symlink target doesn't escape the extraction directory.
 * Returns true if the symlink is safe (target stays within extraction dir),
 * false if it would escape (e.g., via ../ traversal or absolute path).
 *
 * The check works by normalizing `symlink_dir/link_target` as a relative
 * path with leading `..` preserved; the target is unsafe if the result
 * climbs above the extraction root.
 */
export function isSymlinkTargetSafe(symlinkPath: Bytes, linkTargetBytes: Bytes): boolean {
  // Absolute symlink targets are never safe - they could point anywhere
  if (linkTargetBytes.length === 0 || linkTargetBytes[0] === ch("/")) return false;
  let seenNamedComponent: boolean = false;
  const iterator = split(linkTargetBytes, letters("/"));
  for (let component = iterator.iteratorNext(); component !== null; component = iterator.iteratorNext()) {
    if (!(component.length === 0 || (component.length === 1 && component[0] === ch(".")))) {
      if (isText(component, "..")) {
        if (seenNamedComponent) return false;
      } else {
        seenNamedComponent = true;
      }
    }
  }
  // Relative, because `..` stops at the root of an absolute path.
  const symlinkDir = folderOfEntry(symlinkPath);
  const resolved = pinned(GenericPath.join([symlinkDir, linkTargetBytes]));
  return zStrLen(resolved.asSlice()) < MAX_PATH_BYTES && !climbsOut(resolved.asSlice());
}

export class DeferredSymlink implements Value {
  constructor(
    readonly path: Bytes,
    readonly target: Bytes,
  ) {}

  static new(path: Bytes, target: Bytes): DeferredSymlink {
    return new DeferredSymlink(zBoxFromBytes(path), zBoxFromBytes(target));
  }
}

/** `isSymlinkTargetSafe` takes a symlink to be where its path says, so it is asked again about one that symlinks lead to. */
export function createDeferredSymlinks(dirFd: Fd, symlinks: Lasting<DeferredSymlink[]>, log: boolean): u32 {
  for (const symlink of symlinks) {
    const dirname = folderOfEntry(zBoxAsBytes(symlink.path));
    if (dirname.length !== 0) failureOf(() => makePath(dirFd, dirname, Symlinks.FollowInside), ThrownSysErrorError);
  }
  let created: u32 = 0;
  for (const symlink of symlinks) {
    const target = zBoxAsZstr(symlink.target);
    const path = zBoxAsBytes(symlink.path);
    const isSafe = (path: Bytes): boolean => isSymlinkTargetSafe(path, target);
    if (!(failureOf(() => symlinkatWhereSafe(target, dirFd, path, isSafe), ThrownSysErrorError) instanceof ThrownSysErrorError)) {
      created = (created + 1) >>> 0;
    } else if (log) {
      const p = zBoxAsBytes(symlink.path);
      const p2 = zBoxAsBytes(symlink.target);
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.yellow}warn${c.r}${c.d}:${c.r} Skipping symlink that could not be created: ${formatted(f => escapeControlCharsFmt_BStr(p, f))} - ${formatted(f => escapeControlCharsFmt_BStr(p2, f))}\n`,
      );
      flush();
    }
  }
  return created;
}

export class Context implements Value {
  constructor(
    readonly pluckers: Inline<Pinned<Vec<Pinned<Plucker>>>>,
    readonly overwriteList: Inline<Pinned<StringArrayHashMap<true>>>,
  ) {}
}

export class Plucker implements Value {
  constructor(
    readonly contents: Inline<Pinned<MutableString>>,
    readonly filenameHash: u64,
    /** The file `contents` would have been written to. */
    public file: Pinned<File> | null,
  ) {}

  static init(filepath: Bytes, estimatedSize: usize): Pinned<Plucker> {
    "use inline";
    return new Plucker(MutableString.init(estimatedSize).moved(), hash(filepath), null);
  }
}

export class ExtractOptions implements Value {
  constructor(
    readonly depthToSkip: usize,
    readonly log: boolean,
    readonly npm: boolean,
    readonly skipSymlinks: boolean,
    /** Only this call writes to the destination, so it holds no symlink until the last entry is out. */
    readonly newDestination: boolean,
  ) {}
}

function needsFirstDirname<Self>(self: Self): boolean {
  return false;
}

export function archiverGetOverwritingFileList(
  fileBuffer: Bytes,
  root: Bytes,
  ctx: Pinned<Context>,
  appender: Pinned<OverwriteListAppender>,
  leavesRoot: (a: Bytes) => boolean,
): void {
  // if the destination doesn't exist, we skip the whole thing since nothing can overwrite it.
  const result = caught(() => Dir.open(root), ThrownSysErrorError);
  if (!!(result instanceof ThrownSysErrorError)) return;
  const dir = result;
  try {
    const memory = openMemory(fileBuffer, Dialect.General);
    let e: ThrownTarErrorError;
    if (memory instanceof ThrownTarErrorError) {
      e = memory;
      throw new ThrownArchiveErrorError(errorFromTarErrorError(e.error));
    }
    const osPathBuf = pinned(new Buf());
    for (;;) {
      const nextEntry = memory.nextEntry();
      let e: ThrownTarErrorError;
      if (nextEntry instanceof ThrownTarErrorError) {
        e = nextEntry;
        throw new ThrownArchiveErrorError(errorFromTarErrorError(e.error));
      }
      if (nextEntry === null) break;
      const name = skipPathComponents(osPath(nextEntry, osPathBuf), 1);
      const destination = name !== null ? unrootedEntryDestination(name) : null;
      if (destination === null) continue;
      if (zStrIsEmpty(destination.asSlice())) continue;
      const self = pinned(GenericPath.fromU8(destination.asSlice()));
      const pathname = self.asSlice();
      const firstSep = indexOfCharUsize(pathname, SEP);
      const size = usizeOf(wrapU64(maxI64(nextEntry.size, 0n)));
      let inTheWay = via_archiveErrorErrorFromSysErrorError_ThrownSysErrorError(() => leavesRoot(pathname));
      if (!inTheWay) {
        let holds: boolean = size > 0;
        if (holds) {
          const result = caught((): Pinned<CloseOnDrop> => CloseOnDrop.new(openatA_Dir(dir, pathname, WRONLY, 0)), ThrownSysErrorError);
          if (!(result instanceof ThrownSysErrorError)) {
            using opened = result;
            let x: usize;
            try {
              x = borrow(opened.value).getEndPos();
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              throw new ThrownArchiveErrorError(errorFromSysErrorError(e.error));
            }
            holds = x > 0;
          } else {
            holds = false;
          }
        }
        inTheWay = holds;
      }
      if (inTheWay) {
        const pathToUse = firstSep !== null ? pathname.subarray(0, firstSep + 1) : pathname;
        const overwriteEntry = pinned(ctx.overwriteList.getOrPutTrue(pathToUse));
        if (!overwriteEntry.foundExisting) {
          const all = appender.append(pathToUse);
          aim<Bytes>(overwriteEntry.keyPtr, kept(all));
        }
      }
    }
    return;
  } finally {
    dir.drop();
  }
}

export function archiverExtractToDir_DirnameReader(
  fileBuffer: Bytes,
  dir: Fd,
  ctx: Pinned<Context> | null,
  appender: Pinned<DirnameReader>,
  options: ExtractOptions,
): u32 {
  const dialect = options.npm ? Dialect.Npm : Dialect.General;
  const reader = openMemory(fileBuffer, dialect);
  let e: ThrownTarErrorError;
  if (reader instanceof ThrownTarErrorError) {
    e = reader;
    throw new ThrownArchiveErrorError(errorFromTarErrorError(e.error));
  }
  const osPathBuf = pinned(new Buf());
  let count: u32 = 0;
  const ctx2 = ctx;
  const deferredSymlinks = pinned(new Vec<DeferredSymlink>());
  const symlinks = options.newDestination ? Symlinks.Follow : Symlinks.FollowInside;
  const writeStrategy = WriteStrategy.default();
  outer: for (;;) {
    const result = reader.nextEntry();
    let e: ThrownTarErrorError;
    if (result instanceof ThrownTarErrorError) {
      e = result;
      throw new ThrownArchiveErrorError(errorFromTarErrorError(e.error));
    }
    if (result === null) break;
    const entry = result;
    const pathnameZ = osPath(entry, osPathBuf);
    if (DirnameReader.HAS_ON_FIRST_DIRECTORY_NAME && appender.archiveAppenderNeedsFirstDirname()) {
      const root = firstPathComponent(pathnameZ);
      // onFirstDirectoryName copies the contents of pathname to another buffer, safe to free
      appender.onFirstDirectoryName(root);
    }
    const kind = entry.kind();
    // TODO: .npmignore, or .gitignore if it doesn't exist
    // https://github.com/npm/cli/blob/93883bb6459208a916584cad8c6c72a315cf32af/node_modules/pacote/lib/fetcher.js#L434
    if (options.npm) {
      // - ignore entries other than files (`true` can only be returned if type is file)
      //   https://github.com/npm/cli/blob/93883bb6459208a916584cad8c6c72a315cf32af/node_modules/pacote/lib/fetcher.js#L419-L441
      if (kind !== FileKind.File) continue;
    }
    if (options.skipSymlinks && kind === FileKind.SymLink) continue;
    const pathname = skipPathComponents(pathnameZ, options.depthToSkip);
    if (pathname === null) continue;
    const destination = options.npm ? viaSystemErrno(() => npmEntryDestination(entry)) : unrootedEntryDestination(pathname);
    if (destination === null) {
      if (options.log) {
        const p = fmtOsPath(pathname, PathFormatOptions.default());
        printTintedTo(
          Destination.Stderr,
          c =>
            `${c.yellow}warn${c.r}${c.d}:${c.r} Skipping entry with a path longer than the maximum path length: ${formatted(f => p.fmt2(f))}\n`,
        );
        flush();
      }
      continue;
    }
    if (zStrIsEmpty(destination.asSlice())) continue;
    const pathSlice = destination.asSlice();
    if (options.log) {
      const p = fmtOsPath(pathSlice, PathFormatOptions.default());
      printTo(Destination.Stdout, ` ${formatted(f => p.fmt2(f))}\n`);
    }
    count = (count + 1) >>> 0;
    switch (kind) {
      case FileKind.Directory: {
        const mode = directoryMode(entry.perm());
        const result = failureOf(() => mkdirat(dir, pathSlice, mode, symlinks), ThrownSysErrorError);
        if (!!(result instanceof ThrownSysErrorError)) {
          const err = result.error;
          // It's possible for some tarballs to return a directory twice, with and
          // without `./` in the beginning. So if it already exists, continue to the
          // next entry.
          const errno = err.getErrno();
          if (errno === SystemErrno.EEXIST || errno === SystemErrno.ENOTDIR) continue;
          const dirname = folderOfEntry(pathSlice);
          if (dirname.length === 0) throw new ThrownArchiveErrorError(errorFromSysErrorError(err));
          failureOf(() => makePath(dir, dirname, symlinks), ThrownSysErrorError);
          failureOf(() => mkdirat(dir, pathSlice, 0x1ff, symlinks), ThrownSysErrorError);
        }
        break;
      }
      case FileKind.SymLink: {
        const linkTarget = entry.symlink() ?? NOTHING;
        // Validate that the symlink target doesn't escape the extraction directory.
        // This prevents path traversal attacks where a malicious tarball creates a symlink
        // pointing outside (e.g., to /tmp), then writes files through that symlink.
        if (!isSymlinkTargetSafe(pathSlice, linkTarget)) {
          // Skip symlinks that would escape the extraction directory
          if (options.log) {
            const p = fmtOsPath(pathSlice, PathFormatOptions.default());
            const p2 = linkTarget;
            printTintedTo(
              Destination.Stderr,
              c =>
                `${c.yellow}warn${c.r}${c.d}:${c.r} Skipping symlink with unsafe target: ${formatted(f => p.fmt2(f))} - ${formatted(f => escapeControlCharsFmt_BStr(p2, f))}\n`,
            );
            flush();
          }
          continue;
        }
        deferredSymlinks.push(DeferredSymlink.new(pathSlice, linkTarget));
        break;
      }
      case FileKind.File: {
        // first https://github.com/npm/cli/blob/feb54f7e9a39bd52519221bae4fafc8bc70f235e/node_modules/pacote/lib/fetcher.js#L65-L66
        // this.fmode = opts.fmode || 0o666
        //
        // then https://github.com/npm/cli/blob/feb54f7e9a39bd52519221bae4fafc8bc70f235e/node_modules/pacote/lib/fetcher.js#L402-L411
        //
        // we simplify and turn it into `entry.mode || 0o666` because we aren't accepting a umask or fmask option.
        const mode = (entry.perm() & 0x1ff) | 438;
        const flags = WRONLY | CREAT | TRUNC;
        // `dirname` strips trailing separators.
        const fd = caught(() => openat(dir, destination.asSlice(), flags, mode, symlinks), ThrownSysErrorError);
        let fileHandleNative: Fd;
        if (!(fd instanceof ThrownSysErrorError)) {
          // dir.createFileZ(.{truncate, mode}) → bun_sys::openat
          fileHandleNative = fd;
        } else {
          const err = fd.error;
          const errno = err.getErrno();
          if (errno === SystemErrno.EACCES || errno === SystemErrno.EPERM || errno === SystemErrno.ENOENT) {
            const dirname = folderOfEntry(pathSlice);
            if (dirname.length === 0) throw new ThrownArchiveErrorError(errorFromSysErrorError(err));
            failureOf(() => makePath(dir, dirname, symlinks), ThrownSysErrorError);
            fileHandleNative = via_archiveErrorErrorFromSysErrorError_ThrownSysErrorError(() =>
              openat(dir, destination.asSlice(), flags, mode, symlinks),
            );
          } else {
            throw new ThrownArchiveErrorError(errorFromSysErrorError(err));
          }
        }
        const output = pinned(File.fromFd(fileHandleNative));
        let outputLives = true;
        try {
          const size = usizeOf(wrapU64(maxI64(entry.size, 0n)));
          if (size > 0) {
            if (ctx2 !== null) {
              const h = ctx2.pluckers.length !== 0 ? hash(pathSlice) : 0n;
              for (const plucker_ of ctx2.pluckers.all()) {
                if (plucker_.filenameHash === h) {
                  plucker_.contents.list.length = 0;
                  const data = reader.readData(size, plucker_.contents.list);
                  if (data instanceof ThrownTarErrorError) {
                    const err = data.error;
                    if (options.log) logArchiveError_TarErrorError(pathSlice, err);
                    throw new ThrownArchiveErrorError(errorFromTarErrorError(err));
                  }
                  const x = plucker_.contents.list.length !== 0;
                  outputLives = false;
                  let file: Pinned<File> | null;
                  if (x) {
                    file = output;
                  } else {
                    output.drop();
                    file = null;
                  }
                  const old = plucker_.file;
                  if (old !== null) old.drop();
                  plucker_.file = file;
                  continue outer;
                }
              }
            }
            let held: Pinned<File> | ThrownReadDataError;
            try {
              outputLives = false;
              held = readDataInto(reader, output, writeStrategy);
            } catch (e) {
              if (!(e instanceof ThrownReadDataError)) throw e;
              held = e;
            }
            const held2 = held;
            try {
              if (held instanceof ThrownReadDataError) {
                const err = held.error;
                if (options.log) logArchiveError(pathSlice, err);
                throw new ThrownArchiveErrorError({ kind: ErrorKind.Fail });
              }
            } finally {
              if (!(held2 instanceof ThrownReadDataError)) held2.drop();
            }
          }
        } finally {
          if (outputLives) output.drop();
        }
        break;
      }
    }
  }
  reader.skippedHeader();
  createDeferredSymlinks(dir, deferredSymlinks.all(), options.log);
  return count;
}

export function archiverExtractToDir_SkippedHeader(
  fileBuffer: Bytes,
  dir: Fd,
  ctx: Pinned<Context> | null,
  appender: Ref<boolean>,
  options: ExtractOptions,
): u32 {
  const dialect = options.npm ? Dialect.Npm : Dialect.General;
  const reader = openMemory(fileBuffer, dialect);
  let e: ThrownTarErrorError;
  if (reader instanceof ThrownTarErrorError) {
    e = reader;
    throw new ThrownArchiveErrorError(errorFromTarErrorError(e.error));
  }
  const osPathBuf = pinned(new Buf());
  let count: u32 = 0;
  const ctx2 = ctx;
  const deferredSymlinks = pinned(new Vec<DeferredSymlink>());
  const symlinks = options.newDestination ? Symlinks.Follow : Symlinks.FollowInside;
  const writeStrategy = WriteStrategy.default();
  outer: for (;;) {
    const result = reader.nextEntry();
    let e: ThrownTarErrorError;
    if (result instanceof ThrownTarErrorError) {
      e = result;
      throw new ThrownArchiveErrorError(errorFromTarErrorError(e.error));
    }
    if (result === null) break;
    const entry = result;
    const pathnameZ = osPath(entry, osPathBuf);
    if (skippedHeaderHASONFIRSTDIRECTORYNAME()) {
      // onFirstDirectoryName copies the contents of pathname to another buffer, safe to free
      if (needsFirstDirname(appender.value)) firstPathComponent(pathnameZ);
    }
    const kind = entry.kind();
    // TODO: .npmignore, or .gitignore if it doesn't exist
    // https://github.com/npm/cli/blob/93883bb6459208a916584cad8c6c72a315cf32af/node_modules/pacote/lib/fetcher.js#L434
    if (options.npm) {
      // - ignore entries other than files (`true` can only be returned if type is file)
      //   https://github.com/npm/cli/blob/93883bb6459208a916584cad8c6c72a315cf32af/node_modules/pacote/lib/fetcher.js#L419-L441
      if (kind !== FileKind.File) continue;
    }
    if (options.skipSymlinks && kind === FileKind.SymLink) continue;
    const pathname = skipPathComponents(pathnameZ, options.depthToSkip);
    if (pathname === null) continue;
    const destination = options.npm ? viaSystemErrno(() => npmEntryDestination(entry)) : unrootedEntryDestination(pathname);
    if (destination === null) {
      if (options.log) {
        const p = fmtOsPath(pathname, PathFormatOptions.default());
        printTintedTo(
          Destination.Stderr,
          c =>
            `${c.yellow}warn${c.r}${c.d}:${c.r} Skipping entry with a path longer than the maximum path length: ${formatted(f => p.fmt2(f))}\n`,
        );
        flush();
      }
      continue;
    }
    if (zStrIsEmpty(destination.asSlice())) continue;
    const pathSlice = destination.asSlice();
    if (options.log) {
      const p = fmtOsPath(pathSlice, PathFormatOptions.default());
      printTo(Destination.Stdout, ` ${formatted(f => p.fmt2(f))}\n`);
    }
    count = (count + 1) >>> 0;
    switch (kind) {
      case FileKind.Directory: {
        const mode = directoryMode(entry.perm());
        const result = failureOf(() => mkdirat(dir, pathSlice, mode, symlinks), ThrownSysErrorError);
        if (!!(result instanceof ThrownSysErrorError)) {
          const err = result.error;
          // It's possible for some tarballs to return a directory twice, with and
          // without `./` in the beginning. So if it already exists, continue to the
          // next entry.
          const errno = err.getErrno();
          if (errno === SystemErrno.EEXIST || errno === SystemErrno.ENOTDIR) continue;
          const dirname = folderOfEntry(pathSlice);
          if (dirname.length === 0) throw new ThrownArchiveErrorError(errorFromSysErrorError(err));
          failureOf(() => makePath(dir, dirname, symlinks), ThrownSysErrorError);
          failureOf(() => mkdirat(dir, pathSlice, 0x1ff, symlinks), ThrownSysErrorError);
        }
        break;
      }
      case FileKind.SymLink: {
        const linkTarget = entry.symlink() ?? NOTHING;
        // Validate that the symlink target doesn't escape the extraction directory.
        // This prevents path traversal attacks where a malicious tarball creates a symlink
        // pointing outside (e.g., to /tmp), then writes files through that symlink.
        if (!isSymlinkTargetSafe(pathSlice, linkTarget)) {
          // Skip symlinks that would escape the extraction directory
          if (options.log) {
            const p = fmtOsPath(pathSlice, PathFormatOptions.default());
            const p2 = linkTarget;
            printTintedTo(
              Destination.Stderr,
              c =>
                `${c.yellow}warn${c.r}${c.d}:${c.r} Skipping symlink with unsafe target: ${formatted(f => p.fmt2(f))} - ${formatted(f => escapeControlCharsFmt_BStr(p2, f))}\n`,
            );
            flush();
          }
          continue;
        }
        deferredSymlinks.push(DeferredSymlink.new(pathSlice, linkTarget));
        break;
      }
      case FileKind.File: {
        // first https://github.com/npm/cli/blob/feb54f7e9a39bd52519221bae4fafc8bc70f235e/node_modules/pacote/lib/fetcher.js#L65-L66
        // this.fmode = opts.fmode || 0o666
        //
        // then https://github.com/npm/cli/blob/feb54f7e9a39bd52519221bae4fafc8bc70f235e/node_modules/pacote/lib/fetcher.js#L402-L411
        //
        // we simplify and turn it into `entry.mode || 0o666` because we aren't accepting a umask or fmask option.
        const mode = (entry.perm() & 0x1ff) | 438;
        const flags = WRONLY | CREAT | TRUNC;
        // `dirname` strips trailing separators.
        const fd = caught(() => openat(dir, destination.asSlice(), flags, mode, symlinks), ThrownSysErrorError);
        let fileHandleNative: Fd;
        if (!(fd instanceof ThrownSysErrorError)) {
          // dir.createFileZ(.{truncate, mode}) → bun_sys::openat
          fileHandleNative = fd;
        } else {
          const err = fd.error;
          const errno = err.getErrno();
          if (errno === SystemErrno.EACCES || errno === SystemErrno.EPERM || errno === SystemErrno.ENOENT) {
            const dirname = folderOfEntry(pathSlice);
            if (dirname.length === 0) throw new ThrownArchiveErrorError(errorFromSysErrorError(err));
            failureOf(() => makePath(dir, dirname, symlinks), ThrownSysErrorError);
            fileHandleNative = via_archiveErrorErrorFromSysErrorError_ThrownSysErrorError(() =>
              openat(dir, destination.asSlice(), flags, mode, symlinks),
            );
          } else {
            throw new ThrownArchiveErrorError(errorFromSysErrorError(err));
          }
        }
        const output = pinned(File.fromFd(fileHandleNative));
        let outputLives = true;
        try {
          const size = usizeOf(wrapU64(maxI64(entry.size, 0n)));
          if (size > 0) {
            if (ctx2 !== null) {
              const h = ctx2.pluckers.length !== 0 ? hash(pathSlice) : 0n;
              for (const plucker_ of ctx2.pluckers.all()) {
                if (plucker_.filenameHash === h) {
                  plucker_.contents.list.length = 0;
                  const data = reader.readData(size, plucker_.contents.list);
                  if (data instanceof ThrownTarErrorError) {
                    const err = data.error;
                    if (options.log) logArchiveError_TarErrorError(pathSlice, err);
                    throw new ThrownArchiveErrorError(errorFromTarErrorError(err));
                  }
                  const x = plucker_.contents.list.length !== 0;
                  outputLives = false;
                  let file: Pinned<File> | null;
                  if (x) {
                    file = output;
                  } else {
                    output.drop();
                    file = null;
                  }
                  const old = plucker_.file;
                  if (old !== null) old.drop();
                  plucker_.file = file;
                  continue outer;
                }
              }
            }
            let held: Pinned<File> | ThrownReadDataError;
            try {
              outputLives = false;
              held = readDataInto(reader, output, writeStrategy);
            } catch (e) {
              if (!(e instanceof ThrownReadDataError)) throw e;
              held = e;
            }
            const held2 = held;
            try {
              if (held instanceof ThrownReadDataError) {
                const err = held.error;
                if (options.log) logArchiveError(pathSlice, err);
                throw new ThrownArchiveErrorError({ kind: ErrorKind.Fail });
              }
            } finally {
              if (!(held2 instanceof ThrownReadDataError)) held2.drop();
            }
          }
        } finally {
          if (outputLives) output.drop();
        }
        break;
      }
    }
  }
  if (reader.skippedHeader()) skippedHeaderOnSkippedHeader(appender);
  createDeferredSymlinks(dir, deferredSymlinks.all(), options.log);
  return count;
}

export function archiverExtractToDir(
  fileBuffer: Bytes,
  dir: Fd,
  ctx: Pinned<Context> | null,
  appender: true,
  options: ExtractOptions,
): u32 {
  const dialect = options.npm ? Dialect.Npm : Dialect.General;
  const reader = openMemory(fileBuffer, dialect);
  let e: ThrownTarErrorError;
  if (reader instanceof ThrownTarErrorError) {
    e = reader;
    throw new ThrownArchiveErrorError(errorFromTarErrorError(e.error));
  }
  const osPathBuf = pinned(new Buf());
  let count: u32 = 0;
  const ctx2 = ctx;
  const deferredSymlinks = pinned(new Vec<DeferredSymlink>());
  const symlinks = options.newDestination ? Symlinks.Follow : Symlinks.FollowInside;
  const writeStrategy = WriteStrategy.default();
  outer: for (;;) {
    const result = reader.nextEntry();
    let e: ThrownTarErrorError;
    if (result instanceof ThrownTarErrorError) {
      e = result;
      throw new ThrownArchiveErrorError(errorFromTarErrorError(e.error));
    }
    if (result === null) break;
    const entry = result;
    const pathnameZ = osPath(entry, osPathBuf);
    if (unitHASONFIRSTDIRECTORYNAME()) {
      // onFirstDirectoryName copies the contents of pathname to another buffer, safe to free
      if (needsFirstDirname(true)) firstPathComponent(pathnameZ);
    }
    const kind = entry.kind();
    // TODO: .npmignore, or .gitignore if it doesn't exist
    // https://github.com/npm/cli/blob/93883bb6459208a916584cad8c6c72a315cf32af/node_modules/pacote/lib/fetcher.js#L434
    if (options.npm) {
      // - ignore entries other than files (`true` can only be returned if type is file)
      //   https://github.com/npm/cli/blob/93883bb6459208a916584cad8c6c72a315cf32af/node_modules/pacote/lib/fetcher.js#L419-L441
      if (kind !== FileKind.File) continue;
    }
    if (options.skipSymlinks && kind === FileKind.SymLink) continue;
    const pathname = skipPathComponents(pathnameZ, options.depthToSkip);
    if (pathname === null) continue;
    const destination = options.npm ? viaSystemErrno(() => npmEntryDestination(entry)) : unrootedEntryDestination(pathname);
    if (destination === null) {
      if (options.log) {
        const p = fmtOsPath(pathname, PathFormatOptions.default());
        printTintedTo(
          Destination.Stderr,
          c =>
            `${c.yellow}warn${c.r}${c.d}:${c.r} Skipping entry with a path longer than the maximum path length: ${formatted(f => p.fmt2(f))}\n`,
        );
        flush();
      }
      continue;
    }
    if (zStrIsEmpty(destination.asSlice())) continue;
    const pathSlice = destination.asSlice();
    if (options.log) {
      const p = fmtOsPath(pathSlice, PathFormatOptions.default());
      printTo(Destination.Stdout, ` ${formatted(f => p.fmt2(f))}\n`);
    }
    count = (count + 1) >>> 0;
    switch (kind) {
      case FileKind.Directory: {
        const mode = directoryMode(entry.perm());
        const result = failureOf(() => mkdirat(dir, pathSlice, mode, symlinks), ThrownSysErrorError);
        if (!!(result instanceof ThrownSysErrorError)) {
          const err = result.error;
          // It's possible for some tarballs to return a directory twice, with and
          // without `./` in the beginning. So if it already exists, continue to the
          // next entry.
          const errno = err.getErrno();
          if (errno === SystemErrno.EEXIST || errno === SystemErrno.ENOTDIR) continue;
          const dirname = folderOfEntry(pathSlice);
          if (dirname.length === 0) throw new ThrownArchiveErrorError(errorFromSysErrorError(err));
          failureOf(() => makePath(dir, dirname, symlinks), ThrownSysErrorError);
          failureOf(() => mkdirat(dir, pathSlice, 0x1ff, symlinks), ThrownSysErrorError);
        }
        break;
      }
      case FileKind.SymLink: {
        const linkTarget = entry.symlink() ?? NOTHING;
        // Validate that the symlink target doesn't escape the extraction directory.
        // This prevents path traversal attacks where a malicious tarball creates a symlink
        // pointing outside (e.g., to /tmp), then writes files through that symlink.
        if (!isSymlinkTargetSafe(pathSlice, linkTarget)) {
          // Skip symlinks that would escape the extraction directory
          if (options.log) {
            const p = fmtOsPath(pathSlice, PathFormatOptions.default());
            const p2 = linkTarget;
            printTintedTo(
              Destination.Stderr,
              c =>
                `${c.yellow}warn${c.r}${c.d}:${c.r} Skipping symlink with unsafe target: ${formatted(f => p.fmt2(f))} - ${formatted(f => escapeControlCharsFmt_BStr(p2, f))}\n`,
            );
            flush();
          }
          continue;
        }
        deferredSymlinks.push(DeferredSymlink.new(pathSlice, linkTarget));
        break;
      }
      case FileKind.File: {
        // first https://github.com/npm/cli/blob/feb54f7e9a39bd52519221bae4fafc8bc70f235e/node_modules/pacote/lib/fetcher.js#L65-L66
        // this.fmode = opts.fmode || 0o666
        //
        // then https://github.com/npm/cli/blob/feb54f7e9a39bd52519221bae4fafc8bc70f235e/node_modules/pacote/lib/fetcher.js#L402-L411
        //
        // we simplify and turn it into `entry.mode || 0o666` because we aren't accepting a umask or fmask option.
        const mode = (entry.perm() & 0x1ff) | 438;
        const flags = WRONLY | CREAT | TRUNC;
        // `dirname` strips trailing separators.
        const fd = caught(() => openat(dir, destination.asSlice(), flags, mode, symlinks), ThrownSysErrorError);
        let fileHandleNative: Fd;
        if (!(fd instanceof ThrownSysErrorError)) {
          // dir.createFileZ(.{truncate, mode}) → bun_sys::openat
          fileHandleNative = fd;
        } else {
          const err = fd.error;
          const errno = err.getErrno();
          if (errno === SystemErrno.EACCES || errno === SystemErrno.EPERM || errno === SystemErrno.ENOENT) {
            const dirname = folderOfEntry(pathSlice);
            if (dirname.length === 0) throw new ThrownArchiveErrorError(errorFromSysErrorError(err));
            failureOf(() => makePath(dir, dirname, symlinks), ThrownSysErrorError);
            fileHandleNative = via_archiveErrorErrorFromSysErrorError_ThrownSysErrorError(() =>
              openat(dir, destination.asSlice(), flags, mode, symlinks),
            );
          } else {
            throw new ThrownArchiveErrorError(errorFromSysErrorError(err));
          }
        }
        const output = pinned(File.fromFd(fileHandleNative));
        let outputLives = true;
        try {
          const size = usizeOf(wrapU64(maxI64(entry.size, 0n)));
          if (size > 0) {
            if (ctx2 !== null) {
              const h = ctx2.pluckers.length !== 0 ? hash(pathSlice) : 0n;
              for (const plucker_ of ctx2.pluckers.all()) {
                if (plucker_.filenameHash === h) {
                  plucker_.contents.list.length = 0;
                  const data = reader.readData(size, plucker_.contents.list);
                  if (data instanceof ThrownTarErrorError) {
                    const err = data.error;
                    if (options.log) logArchiveError_TarErrorError(pathSlice, err);
                    throw new ThrownArchiveErrorError(errorFromTarErrorError(err));
                  }
                  const x = plucker_.contents.list.length !== 0;
                  outputLives = false;
                  let file: Pinned<File> | null;
                  if (x) {
                    file = output;
                  } else {
                    output.drop();
                    file = null;
                  }
                  const old = plucker_.file;
                  if (old !== null) old.drop();
                  plucker_.file = file;
                  continue outer;
                }
              }
            }
            let held: Pinned<File> | ThrownReadDataError;
            try {
              outputLives = false;
              held = readDataInto(reader, output, writeStrategy);
            } catch (e) {
              if (!(e instanceof ThrownReadDataError)) throw e;
              held = e;
            }
            const held2 = held;
            try {
              if (held instanceof ThrownReadDataError) {
                const err = held.error;
                if (options.log) logArchiveError(pathSlice, err);
                throw new ThrownArchiveErrorError({ kind: ErrorKind.Fail });
              }
            } finally {
              if (!(held2 instanceof ThrownReadDataError)) held2.drop();
            }
          }
        } finally {
          if (outputLives) output.drop();
        }
        break;
      }
    }
  }
  reader.skippedHeader();
  createDeferredSymlinks(dir, deferredSymlinks.all(), options.log);
  return count;
}

export function archiverExtractToDisk(
  fileBuffer: Bytes,
  root: Bytes,
  ctx: Pinned<Context> | null,
  appender: true,
  options: ExtractOptions,
): u32 {
  const cwd = fdCwd();
  failureOf(() => fdMakePathU8(cwd, root), ThrownSysErrorError);
  const dir2: Fd = isAbsolute(root)
    ? via_archiveErrorErrorFromSysErrorError_ThrownSysErrorError(() => openDirAbsolute(root))
    : via_archiveErrorErrorFromSysErrorError_ThrownSysErrorError(() => openDirAt(cwd, root));
  using dir = pinned(File.fromFd(dir2));
  return archiverExtractToDir(fileBuffer, dir.handle, ctx, true, options);
}
