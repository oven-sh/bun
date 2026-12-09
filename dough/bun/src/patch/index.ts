"use on demand";
import { Buf, concat, stripPrefix, stripSuffix, utf8Of } from "../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesOf,
  cut,
  isAsciiAlphanumeric,
  isAsciiDigit,
  isSame,
  isText,
  kept,
  startsWith,
  startsWithText,
} from "../../rust/bytes.ts";
import { Ref, caught, failureOf, orNull, orderOf, unreachable } from "../../rust/core.ts";
import { Formatter, formatted } from "../../rust/formatting.ts";
import { usizeOfInt } from "../../rust/integers.ts";
import { anyFrom, positionFrom } from "../../rust/lists.ts";
import { boxed } from "../../rust/pointers.ts";
import { Records } from "../../rust/records.ts";
import { type ListLike, Vec, pinned, roomy, sortPart } from "../../rust/vec.ts";
import { ch, int, letters, subarray, u64, wrapU64 } from "dough";
import { StatusKind, SyncOptions as Options, SyncStdioKind, ThrownSpawnErrorError, spawn, statusFmt } from "../ahead.ts";
import { trim, trimRight } from "../bun-alloc/index.ts";
import { cStrListFromUnterminated, cStrRefFromSliceWithNul } from "../bun-core/c-str-list.ts";
import { PATH } from "../bun-core/env-var.ts";
import { ThrownParseIntError, encodeJsonString, parseDecimal, parseInt } from "../bun-core/fmt.ts";
import { containsChar, immutableIndexOfChar, immutableLastIndexOfChar, indexOf, indexOfAny, split } from "../bun-core/string/immutable.ts";
import { type Fd, ISLNK, ISREG, ZSTR_EMPTY, zBoxAsZstr, zBoxFromBytes } from "../bun-core/util.ts";
import { u32TryFromTryFrom, u32TryFromWide } from "../common/answers.ts";
import { ThrownVecU8 } from "../common/records.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import { CowKind } from "../model/alloc/borrow.ts";
import type { Stat } from "../model/libc/unix/linux-like/linux.ts";
import { borrow } from "../model/sys/file.ts";
import {
  type ApplyError,
  ApplyErrorKind,
  ErrorKind,
  ThrownApplyError,
  ThrownPatchErrorError,
  applyErrorFrom,
  errorFromSpawnErrorError,
  errorFromSysErrorError,
  viaSysError,
} from "./error.ts";
import { bunPathsComponents, hasTrailingSep } from "../paths/index.ts";
import { hasDotDot, isAbsolute, toPortable } from "../paths/portable.ts";
import type { Result, SyncStdio } from "../spawn/process.ts";
import { Dir } from "../sys/dir.ts";
import { SysErrorError, ThrownSysErrorError } from "../sys/error.ts";
import {
  CREAT,
  CloseOnDrop,
  DIRECTORY,
  NOFOLLOW,
  NONBLOCK,
  RDONLY,
  RDWR,
  TAG_open,
  TAG_read,
  fchmod,
  ftruncate,
  lstatat,
  mkdirat,
  openat,
  renameat,
  unlinkat,
} from "../sys/index.ts";
import { which } from "../which/index.ts";

function dropParentDir(parentDir: ParentDir): void {
  if (parentDir.kind === ParentDirKind.Opened) parentDir.value.drop();
}

const WHITESPACE: Bytes = bytesOf(" \t\n\r");

/** All strings point to the original patch file text */
const enum PatchFilePartTag {
  FilePatch,
  FileDeletion,
  FileCreation,
  FileRename,
  FileModeChange,
}
type PatchFilePart =
  | { readonly kind: PatchFilePartTag.FilePatch; readonly value: Pinned<FilePatch> }
  | { readonly kind: PatchFilePartTag.FileDeletion; readonly value: Gc<Ref<FileDeletion>> }
  | { readonly kind: PatchFilePartTag.FileCreation; readonly value: Gc<Ref<FileCreation>> }
  | { readonly kind: PatchFilePartTag.FileRename; readonly value: Gc<Ref<FileRename>> }
  | { readonly kind: PatchFilePartTag.FileModeChange; readonly value: Gc<Ref<FileModeChange>> };

export class PatchFile implements Value {
  constructor(
    readonly parts: Pinned<Vec<PatchFilePart>>,
    readonly skipped: Pinned<Vec<SkippedSection>>,
  ) {}

  static default(): PatchFile {
    "use inline";
    return new PatchFile(new Vec<PatchFilePart>(), new Vec<SkippedSection>());
  }

  withApply(patchDir: Fd): void {
    for (const part of this.parts.all()) {
      switch (part.kind) {
        case PatchFilePartTag.FileDeletion: {
          const d = part.value;
          // `renameFile` attributes its own errors, since either side can fail.
          try {
            try {
              deleteFile(patchDir, d.value.path);
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              throw new ThrownSysErrorError(e.error.withPath(d.value.path));
            }
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            throw new ThrownApplyError(applyErrorFrom(e.error));
          }
          break;
        }
        case PatchFilePartTag.FileRename: {
          const r = part.value;
          viaSysError(() => renameFile(patchDir, r.value));
          break;
        }
        case PatchFilePartTag.FileCreation: {
          const c = part.value;
          try {
            try {
              createFile(patchDir, c.value);
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              throw new ThrownSysErrorError(e.error.withPath(c.value.path));
            }
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            throw new ThrownApplyError(applyErrorFrom(e.error));
          }
          break;
        }
        case PatchFilePartTag.FilePatch: {
          const f = part.value;
          try {
            patchFile(patchDir, f);
          } catch (e) {
            if (!(e instanceof ThrownApplyError)) throw e;
            const e2 = e.error;
            const error: ApplyError = e2.kind === ApplyErrorKind.Sys ? { kind: ApplyErrorKind.Sys, value: e2.value.withPath(f.path) } : e2;
            throw new ThrownApplyError(error);
          }
          break;
        }
        case PatchFilePartTag.FileModeChange: {
          const m = part.value;
          try {
            try {
              changeMode(patchDir, m.value);
            } catch (e) {
              if (!(e instanceof ThrownSysErrorError)) throw e;
              throw new ThrownSysErrorError(e.error.withPath(m.value.path));
            }
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            throw new ThrownApplyError(applyErrorFrom(e.error));
          }
          break;
        }
      }
    }
  }

  fmt(f: Formatter): true | null {
    return writePatchFile(f, this);
  }
}

/**
 * A section of the patch file that `apply` ignores. It is not an error, because older versions of
 * Bun wrote such sections and applied the rest of the patch.
 */
class SkippedSection implements Value {
  constructor(
    /** Byte offset of the section's first line in the patch file. */
    readonly offset: usize,
    readonly path: Bytes | null,
    /**
     * The section says `Binary files a/x and b/x differ`, so the patch doesn't have the new
     * content.
     */
    readonly isBinary: boolean,
  ) {}
}

function deleteFile(patchDir: Fd, path: Bytes): void {
  const [parent, base] = resolveTarget(patchDir, path, null);
  try {
    unlinkat(parentDirFd(parent), zBoxAsZstr(base));
    return;
  } finally {
    dropParentDir(parent);
  }
}

function renameFile(patchDir: Fd, rename: FileRename): void {
  let result: [ParentDir, Bytes];
  try {
    result = resolveTarget(patchDir, rename.fromPath, null);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownSysErrorError(e.error.withPath(rename.fromPath));
  }
  const [fromParent, fromBase] = result;
  try {
    let parentDir: [ParentDir, Bytes];
    try {
      parentDir = resolveTarget(patchDir, rename.toPath, CREATED_DIR_MODE);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownSysErrorError(e.error.withPath(rename.toPath));
    }
    const [toParent, toBase] = parentDir;
    try {
      try {
        renameat<Fd, Fd>(parentDirFd(fromParent), zBoxAsZstr(fromBase), parentDirFd(toParent), zBoxAsZstr(toBase));
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownSysErrorError(e.error.withPathDest(rename.fromPath, rename.toPath));
      }
      return;
    } finally {
      dropParentDir(toParent);
    }
  } finally {
    dropParentDir(fromParent);
  }
}

function createFile(patchDir: Fd, creation: FileCreation): void {
  const target = resolveTarget(patchDir, creation.path, CREATED_DIR_MODE);
  const [parent, base] = target;
  try {
    using file = openTargetFile(parentDirFd(parent), zBoxAsZstr(base), CREAT | RDWR, fileModeToBunMode(creation.mode))[0];
    // `O_TRUNC` isn't used, so that a target that gets rejected hasn't already been emptied.
    ftruncate(borrow(file.value).handle, 0n);
    // A `@@ -0,0 +0,0 @@` header with no body parses to a hunk with zero parts.
    const hunk = creation.hunk;
    const firstPart = hunk !== null ? (hunk.parts.length > 0 ? hunk.parts.room[0] : null) : null;
    if (firstPart === null) return;
    const contents = pinned(new Buf());
    let isFirst = true;
    for (const line of firstPart.lines.all()) {
      if (!isFirst) contents.push(10);
      isFirst = false;
      contents.add(line);
    }
    if (!firstPart.noNewlineAtEndOfFile) contents.push(10);
    borrow(file.value).writeAll(contents.bytes());
    return;
  } finally {
    dropParentDir(parent);
  }
}

function patchFile(patchDir: Fd, patch: Pinned<FilePatch>): void {
  const via$applyErrorFrom$ThrownSysErrorError2: [ParentDir, Bytes] = viaSysError(() => resolveTarget(patchDir, patch.path, null));
  const parent = via$applyErrorFrom$ThrownSysErrorError2[0];
  const base = via$applyErrorFrom$ThrownSysErrorError2[1];
  try {
    applyPatch(patch, parentDirFd(parent), zBoxAsZstr(base));
    return;
  } finally {
    dropParentDir(parent);
  }
}

function changeMode(patchDir: Fd, change: FileModeChange): void {
  const [parent, base] = resolveTarget(patchDir, change.path, null);
  try {
    using file = openTargetFile(parentDirFd(parent), zBoxAsZstr(base), RDONLY, 0)[0];
    fchmod(borrow(file.value).handle, fileModeToBunMode(change.newMode));
    return;
  } finally {
    dropParentDir(parent);
  }
}

/**
 * Hunks are placed by matching their `-` side, like `git apply` does, because the `+` line numbers
 * can be stale.
 */
function applyPatch(patch: Pinned<FilePatch>, parent: Fd, base: Bytes): void {
  // One fd for the read and the write-back, so nothing can be swapped in between them.
  const via$applyErrorFrom$ThrownSysErrorError2: [Pinned<CloseOnDrop>, u64] = viaSysError(() => openTargetFile(parent, base, RDWR, 0));
  const file = via$applyErrorFrom$ThrownSysErrorError2[0];
  const size = via$applyErrorFrom$ThrownSysErrorError2[1];
  try {
    if (size > MAX_PATCH_TARGET_BYTES) throw new ThrownApplyError(applyErrorFrom(SysErrorError.fromCode(SystemErrno.EINVAL, TAG_read)));
    let filebuf: Pinned<Buf>;
    try {
      try {
        filebuf = borrow(file.value).readToEnd();
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        throw new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.EINVAL, TAG_read));
      }
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownApplyError(applyErrorFrom(e.error));
    }
    const iterator = split(filebuf.bytes(), letters("\n"));
    const lines = pinned(new Vec<Bytes>());
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) lines.push(next);
    // The empty string after the final `\n` is not a line.
    let finalNewline: boolean = (lines.length > 0 && lines.room[lines.length - 1].length === 0 ? (() => lines.pop())() : null) !== null;
    // With the hunks sorted by start line, one pass over the old lines is enough. Only a
    // hand-edited patch has them out of order.
    const hunks = patch.hunks.all();
    const hunks2 = pinned(new Vec<[usize, Pinned<Hunk>]>());
    hunks2.reserve(hunks.length);
    for (let item = 0; item < hunks.length; item++) hunks2.push([item, hunks[item]]);
    sortPart(hunks2.room, 0, hunks2.length, (x, y) => {
      const hunk = x[1];
      const hunk2 = y[1];
      return orderOf(hunk.header.original.start, hunk2.header.original.start);
    });
    const patched = pinned(roomy<Bytes>(lines.length));
    // Index of the first old line that has not yet been copied to `patched` or deleted.
    let lineCursor: usize = 0;
    const hunks3 = hunks2.all();
    for (const [hunkIndex, hunk] of hunks3) {
      // `\ No newline at end of file` ends that side of the file: only an insertion may follow it.
      // A marker on a context line is exempt: with `git diff --ignore-cr-at-eol` it belongs to
      // the new side only, and deletions can follow it.
      const patchMutationParts = hunk.parts.all();
      const i = positionFrom(0, patchMutationParts.length, i2 => {
        const p = patchMutationParts[i2];
        return p.noNewlineAtEndOfFile && p.ty !== PartType.Context;
      });
      if (i !== null) {
        const from = i + 1;
        if (anyFrom(from, hunk.parts.length, i2 => hunk.parts.room[i2].ty !== PartType.Insertion)) {
          throw new ThrownApplyError({
            kind: ApplyErrorKind.HunkDoesNotApply,
            path: kept(patch.path),
            hunk: hunkIndex + 1,
            line: hunk.header.original.start,
          });
        }
      }
      const originalStart = hunk.header.original.start;
      let hunkStart: usize;
      if (hunk.header.original.len === 0) {
        // A `-N,0` header has no old lines to match. Insert after line N, where 0 is the top.
        if (originalStart < lineCursor || originalStart > lines.length) {
          throw new ThrownApplyError({
            kind: ApplyErrorKind.HunkDoesNotApply,
            path: kept(patch.path),
            hunk: hunkIndex + 1,
            line: hunk.header.original.start,
          });
        }
        hunkStart = originalStart;
      } else {
        const expected = originalStart - 1 - lineCursor;
        const idx = findHunkPosition(hunk, subarray(lines.room, lineCursor, lines.length), expected);
        if (idx !== null) {
          hunkStart = lineCursor + idx;
        } else {
          throw new ThrownApplyError({
            kind: ApplyErrorKind.HunkDoesNotApply,
            path: kept(patch.path),
            hunk: hunkIndex + 1,
            line: hunk.header.original.start,
          });
        }
      }
      patched.add(subarray(lines.room, lineCursor, hunkStart));
      lineCursor = hunkStart;
      for (const part of hunk.parts.all()) {
        if (part.ty === PartType.Insertion) {
          patched.add(part.lines.all());
          continue;
        }
        // The match above already guarantees that these lines exist. This is only a safeguard.
        const to = lineCursor + part.lines.length;
        if (!(lineCursor <= to && to <= lines.length)) {
          throw new ThrownApplyError({
            kind: ApplyErrorKind.HunkDoesNotApply,
            path: kept(patch.path),
            hunk: hunkIndex + 1,
            line: hunk.header.original.start,
          });
        }
        const old = subarray(lines.room, lineCursor, to);
        if ((part.ty as PartType) === PartType.Context) patched.add(old);
        lineCursor += old.length;
      }
      // A hunk that reaches the end of the file decides whether the file ends in a newline.
      if (lineCursor === lines.length) {
        const patchMutationParts = hunk.parts.all();
        let lastKept: Pinned<PatchMutationPart> | null = null;
        for (let i2 = patchMutationParts.length - 1; i2 >= 0; i2--) {
          const patchMutationPart = patchMutationParts[i2];
          if (patchMutationPart.ty !== PartType.Deletion) {
            lastKept = patchMutationPart;
            break;
          }
        }
        finalNewline = !(lastKept !== null && lastKept.noNewlineAtEndOfFile);
      }
    }
    patched.add(subarray(lines.room, lineCursor, lines.length));
    if (finalNewline) patched.push(NOTHING);
    // `readToEnd` advanced the cursor on Windows (POSIX reads use `pread`).
    viaSysError(() => ftruncate(borrow(file.value).handle, 0n));
    try {
      borrow(file.value).seekTo(0n);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownApplyError(applyErrorFrom(e.error));
    }
    try {
      const x = borrow(file.value);
      const buf = pinned(new Buf());
      let isFirst = true;
      for (const item of patched.all()) {
        if (!isFirst) buf.push(10);
        isFirst = false;
        buf.add(item);
      }
      x.writeAll(buf.bytes());
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownApplyError(applyErrorFrom(e.error));
    }
    return;
  } finally {
    file.drop();
  }
}

/** The index nearest to `expected` where the hunk's `-` side matches, forward first. */
function findHunkPosition(hunk: Pinned<Hunk>, lines: Lasting<Bytes[]>, expected: int): usize | null {
  const last = lines.length;
  // A header start far outside the file would otherwise spin until `offset` reaches it.
  const expected2 = Math.min(Math.max(expected, 0), last);
  let offset: int = 0;
  for (;;) {
    const forward = expected2 + offset;
    const backward = expected2 - offset;
    if (forward > last && backward < 0) return null;
    if (forward >= 0 && forward <= last && hunkMatchesAt(hunk, lines, usizeOfInt(forward))) return usizeOfInt(forward);
    if (offset !== 0 && backward >= 0 && backward <= last && hunkMatchesAt(hunk, lines, usizeOfInt(backward))) return usizeOfInt(backward);
    offset++;
  }
}

/** Trailing whitespace is ignored (patch-package's `linesAreEqual`) so CRLF files match. */
function hunkMatchesAt(hunk: Pinned<Hunk>, lines: Lasting<Bytes[]>, start: usize): boolean {
  let cursor: usize = start;
  for (const part of hunk.parts.all()) {
    if (part.ty !== PartType.Insertion) {
      for (const patchLine of part.lines.all()) {
        if (cursor >= lines.length) return false;
        const fileLine = lines[cursor];
        if (!isSame(trimRight(fileLine, WHITESPACE), trimRight(patchLine, WHITESPACE))) return false;
        cursor++;
      }
    }
  }
  return true;
}

/** A larger `stSize` is an error rather than an unbounded allocation. */
const MAX_PATCH_TARGET_BYTES: u64 = 0x100000000n; // 4n * 0x400n * 0x400n * 0x400n

/**
 * A new file's header mode only describes the file. A directory created with 0o644 couldn't be
 * entered.
 */
const CREATED_DIR_MODE: u32 = 493;

const enum ParentDirKind {
  PatchDir,
  Opened,
}
type ParentDir =
  { readonly kind: ParentDirKind.PatchDir; readonly value: Fd } | { readonly kind: ParentDirKind.Opened; readonly value: Pinned<Dir> };

function parentDirFd(self: ParentDir): Fd {
  "use inline";
  if (self.kind === ParentDirKind.PatchDir) return self.value;
  return self.value.fd;
}

/**
 * The verified directory holding `path`'s final component, and that component.
 * One component at a time, refusing symlinks. `isSafePatchPath` has ruled out `..`.
 */
function resolveTarget(patchDir: Fd, path: Bytes, createMode: u32 | null): [ParentDir, Bytes] {
  if (!isSafePatchPath(path) || hasTrailingSep(path)) throw new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.EINVAL, TAG_open));
  const components = pinned(bunPathsComponents(path));
  const base = components.nextBack() ?? NOTHING;
  let parent: ParentDir = { kind: ParentDirKind.PatchDir, value: patchDir };
  let parentLives = true;
  try {
    for (let component = components.next(); component !== null; component = components.next()) {
      if (isText(component, ".")) continue;
      const component2 = zBoxFromBytes(component);
      const next: ParentDir = {
        kind: ParentDirKind.Opened,
        value: openDirComponent(parentDirFd(parent), zBoxAsZstr(component2), createMode),
      };
      if (parentLives) dropParentDir(parent);
      parent = next;
      parentLives = true;
    }
    parentLives = false;
    return [parent, zBoxFromBytes(base)];
  } finally {
    if (parentLives) dropParentDir(parent);
  }
}

function openDirComponent(dir: Fd, component: Bytes, createMode: u32 | null): Dir {
  const flags = RDONLY | DIRECTORY | NOFOLLOW;
  const result = caught(() => openat(dir, component, flags, 0), ThrownSysErrorError);
  if (!(result instanceof ThrownSysErrorError)) {
    const fd = result as i32;
    return Dir.fromFd(fd).moved();
  }
  const e = result.error;
  if (!(createMode !== null && e.getErrno() === SystemErrno.ENOENT)) throw new ThrownSysErrorError(symlinkComponentErr(dir, component, e));
  const result2 = failureOf(() => mkdirat(dir, component, createMode), ThrownSysErrorError);
  if (!!(result2 instanceof ThrownSysErrorError)) {
    if (!(result2 instanceof ThrownSysErrorError) || result2.error.getErrno() !== SystemErrno.EEXIST) {
      if (!(result2 instanceof ThrownSysErrorError)) unreachable();
      // Another process created it first. The open below verifies whatever is there now.
      throw new ThrownSysErrorError(result2.error);
    }
  }
  let dir2: Pinned<Dir>;
  try {
    dir2 = Dir.fromFd(openat(dir, component, flags, 0));
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownSysErrorError(symlinkComponentErr(dir, component, e.error));
  }
  return dir2.moved();
}

/** `O_NOFOLLOW` on a symlink: ENOTDIR or ELOOP on Linux, EMLINK on FreeBSD. ELOOP everywhere. */
function symlinkComponentErr(dir: Fd, component: Bytes, e: Pinned<SysErrorError>): SysErrorError {
  const errno = e.getErrno();
  if (errno === SystemErrno.ENOTDIR || errno === SystemErrno.ELOOP || errno === SystemErrno.EMLINK) {
    const result = caught((): Pinned<Stat> => lstatat(dir, component), ThrownSysErrorError);
    if (!(result instanceof ThrownSysErrorError)) {
      const st = pinned(result.copy());
      if (ISLNK(st.stMode)) return SysErrorError.fromCode(SystemErrno.ELOOP, TAG_open).moved();
    }
  }
  return e.moved();
}

/**
 * Only accepts a regular file with one hard link, because a second link could reach the inode from
 * outside the patch directory. Returns the descriptor and the size.
 */
function openTargetFile(parent: Fd, base: Bytes, flags: i32, mode: u32): [Pinned<CloseOnDrop>, u64] {
  // Without `O_NONBLOCK`, opening a FIFO blocks before the `!ISREG` rejection below.
  const flags2 = flags | NOFOLLOW | NONBLOCK;
  let result: Fd;
  try {
    result = openat(parent, base, flags2, mode);
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    throw new ThrownSysErrorError(symlinkComponentErr(parent, base, e.error));
  }
  const file = pinned(CloseOnDrop.new(result));
  let fileLives = true;
  try {
    const stat = pinned(borrow(file.value).stat());
    if (!ISREG(stat.stMode)) throw new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.EINVAL, TAG_open));
    if (stat.stNlink > 1n) throw new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.EMLINK, TAG_open));
    fileLives = false;
    return [file, wrapU64(stat.stSize)];
  } finally {
    if (fileLives) file.drop();
  }
}

class FileDeets implements Value {
  constructor(
    public diffLineFromPath: Bytes | null,
    public diffLineToPath: Bytes | null,
    public oldMode: Bytes | null,
    public newMode: Bytes | null,
    public deletedFileMode: Bytes | null,
    public newFileMode: Bytes | null,
    public renameFrom: Bytes | null,
    public renameTo: Bytes | null,
    public beforeHash: Bytes | null,
    public afterHash: Bytes | null,
    public fromPath: Bytes | null,
    public toPath: Bytes | null,
    readonly hunks: Inline<Pinned<Records<Hunk>>>,
    public isBinary: boolean,
    /** Byte offset of the section's first line in the patch file. */
    public offset: usize,
  ) {}

  moved(): FileDeets {
    return new FileDeets(
      this.diffLineFromPath,
      this.diffLineToPath,
      this.oldMode,
      this.newMode,
      this.deletedFileMode,
      this.newFileMode,
      this.renameFrom,
      this.renameTo,
      this.beforeHash,
      this.afterHash,
      this.fromPath,
      this.toPath,
      this.hunks.moved(),
      this.isBinary,
      this.offset,
    );
  }

  become(this: Pinned<FileDeets>, other: FileDeets): void {
    this.diffLineFromPath = other.diffLineFromPath;
    this.diffLineToPath = other.diffLineToPath;
    this.oldMode = other.oldMode;
    this.newMode = other.newMode;
    this.deletedFileMode = other.deletedFileMode;
    this.newFileMode = other.newFileMode;
    this.renameFrom = other.renameFrom;
    this.renameTo = other.renameTo;
    this.beforeHash = other.beforeHash;
    this.afterHash = other.afterHash;
    this.fromPath = other.fromPath;
    this.toPath = other.toPath;
    this.hunks.become(other.hunks);
    this.isBinary = other.isBinary;
    this.offset = other.offset;
  }

  static default(): FileDeets {
    "use inline";
    return new FileDeets(
      /* diffLineFromPath */ null,
      /* diffLineToPath */ null,
      /* oldMode */ null,
      /* newMode */ null,
      /* deletedFileMode */ null,
      /* newFileMode */ null,
      /* renameFrom */ null,
      /* renameTo */ null,
      /* beforeHash */ null,
      /* afterHash */ null,
      /* fromPath */ null,
      /* toPath */ null,
      new Records<Hunk>(),
      /* isBinary */ false,
      /* offset */ 0,
    );
  }

  nullifyEmptyStrings(this: Pinned<FileDeets>): void {
    const v = this.diffLineFromPath;
    if (v !== null && v.length === 0) this.diffLineFromPath = null as Bytes | null;
    const v2 = this.diffLineToPath;
    if (v2 !== null && v2.length === 0) this.diffLineToPath = null as Bytes | null;
    const v3 = this.oldMode;
    if (v3 !== null && v3.length === 0) this.oldMode = null as Bytes | null;
    const v4 = this.newMode;
    if (v4 !== null && v4.length === 0) this.newMode = null as Bytes | null;
    const v5 = this.deletedFileMode;
    if (v5 !== null && v5.length === 0) this.deletedFileMode = null as Bytes | null;
    const v6 = this.newFileMode;
    if (v6 !== null && v6.length === 0) this.newFileMode = null as Bytes | null;
    const v7 = this.renameFrom;
    if (v7 !== null && v7.length === 0) this.renameFrom = null as Bytes | null;
    const v8 = this.renameTo;
    if (v8 !== null && v8.length === 0) this.renameTo = null as Bytes | null;
    const v9 = this.beforeHash;
    if (v9 !== null && v9.length === 0) this.beforeHash = null as Bytes | null;
    const v10 = this.afterHash;
    if (v10 !== null && v10.length === 0) this.afterHash = null as Bytes | null;
    const v11 = this.fromPath;
    if (v11 !== null && v11.length === 0) this.fromPath = null as Bytes | null;
    const v12 = this.toPath;
    if (v12 !== null && v12.length === 0) this.toPath = null as Bytes | null;
  }
}

class PatchMutationPart implements Value {
  constructor(
    public ty: PartType,
    readonly lines: Inline<Pinned<Vec<Bytes>>>,
    /** This technically can only be on the last part of a hunk */
    public noNewlineAtEndOfFile: boolean,
  ) {}

  moved(): PatchMutationPart {
    return new PatchMutationPart(this.ty, this.lines.moved(), this.noNewlineAtEndOfFile);
  }

  become(this: Pinned<PatchMutationPart>, other: PatchMutationPart): void {
    this.ty = other.ty;
    this.lines.become(other.lines);
    this.noNewlineAtEndOfFile = other.noNewlineAtEndOfFile;
  }
}

const enum PartType {
  Context,
  Insertion,
  Deletion,
}

class Hunk implements Value {
  constructor(
    public header: Header,
    readonly parts: Inline<Pinned<Records<PatchMutationPart>>>,
    /** Byte offset of the `@@` line in the patch file. */
    public offset: usize,
  ) {}

  moved(): Hunk {
    return new Hunk(this.header, this.parts.moved(), this.offset);
  }

  become(this: Pinned<Hunk>, other: Hunk): void {
    this.header = other.header;
    this.parts.become(other.parts);
    this.offset = other.offset;
  }

  static default(): Hunk {
    "use inline";
    return new Hunk(Header.default(), new Records<PatchMutationPart>(), 0);
  }

  /** `pending` is a part the parser has not pushed onto `parts` yet. */
  verifyIntegrity(this: Pinned<Hunk>, pending: Pinned<PatchMutationPart> | null): boolean {
    let originalLength: usize = 0;
    let patchedLength: usize = 0;
    const all = this.parts.all();
    const patchMutationParts: Lasting<Pinned<PatchMutationPart>[]> = pending !== null ? [pending] : [];
    for (const item of all) {
      switch (item.ty) {
        case PartType.Context:
          patchedLength += item.lines.length;
          originalLength += item.lines.length;
          break;
        case PartType.Insertion:
          patchedLength += item.lines.length;
          break;
        default:
          originalLength += item.lines.length;
          break;
      }
    }
    for (const part of patchMutationParts) {
      switch (part.ty) {
        case PartType.Context:
          patchedLength += part.lines.length;
          originalLength += part.lines.length;
          break;
        case PartType.Insertion:
          patchedLength += part.lines.length;
          break;
        default:
          originalLength += part.lines.length;
          break;
      }
    }
    return originalLength === this.header.original.len && patchedLength === this.header.patched.len;
  }
}

class HeaderRange implements Value {
  constructor(
    readonly start: u32,
    readonly len: u32,
  ) {}

  static default(): HeaderRange {
    return new HeaderRange(1, 0);
  }
}

class Header implements Value {
  constructor(
    readonly original: HeaderRange,
    readonly patched: HeaderRange,
  ) {}

  static default(): Header {
    "use inline";
    return new Header(HeaderRange.default(), HeaderRange.default());
  }
}

const enum FileMode {
  NonExecutable = 420,
  Executable = 493,
}

function fileModeToBunMode(self: FileMode): u32 {
  return self;
}

function fileModeFromU32(mode: u32): FileMode | null {
  "use inline";
  if (mode === 420) return FileMode.NonExecutable;
  if (mode === 493) return FileMode.Executable;
  return null;
}

class FileRename implements Value {
  constructor(
    readonly fromPath: Bytes,
    readonly toPath: Bytes,
  ) {}
}

class FileModeChange implements Value {
  constructor(
    readonly path: Bytes,
    readonly oldMode: FileMode,
    readonly newMode: FileMode,
  ) {}
}

class FilePatch implements Value {
  constructor(
    readonly path: Bytes,
    readonly hunks: Inline<Pinned<Records<Hunk>>>,
    readonly beforeHash: Bytes | null,
    readonly afterHash: Bytes | null,
  ) {}
}

class FileDeletion implements Value {
  constructor(
    readonly path: Bytes,
    readonly mode: FileMode,
    readonly hunk: Pinned<Hunk> | null,
    readonly hash: Bytes | null,
  ) {}
}

class FileCreation implements Value {
  constructor(
    readonly path: Bytes,
    readonly mode: FileMode,
    readonly hunk: Pinned<Hunk> | null,
    readonly hash: Bytes | null,
  ) {}
}

const enum PatchFilePartKind {
  FilePatch,
  FileDeletion,
  FileCreation,
  FileRename,
  FileModeChange,
}

function writeOptStr(w: Formatter, s: Bytes | null): true | null {
  "use inline";
  if (s === null) {
    w.add("null");
    return true;
  }
  return encodeJsonString(w, s);
}

/**
 * Serialize a `Vec<T>` as `{"items":[...],"capacity":N}` (the shape the
 * snapshot tests expect).
 */
function writeList<U extends ListLike<W>, V, W extends V>(
  w: Formatter,
  v: Pinned<U>,
  elem: (a: Formatter, b: V) => true | null,
): true | null {
  w.add('{"items":[');
  const all = v.all();
  for (let i = 0; i < all.length; i++) {
    const e = all[i];
    if (i !== 0) w.add(utf8Of(ch(",")));
    if (elem(w, e) === null) return null;
  }
  w.add(`],"capacity":${v.capacity()}}`);
  return true;
}

function fileModeTag(m: FileMode): string {
  "use inline";
  if (m === FileMode.NonExecutable) return "non_executable";
  return "executable";
}

function partTypeTag(t: PartType): string {
  "use inline";
  switch (t) {
    case PartType.Context:
      return "context";
    case PartType.Insertion:
      return "insertion";
    default:
      return "deletion";
  }
}

function writeHeader(w: Formatter, h: Header): true | null {
  "use inline";
  w.add(`{"original":{"start":${h.original.start},"len":${h.original.len}},"patched":{"start":${h.patched.start},"len":${h.patched.len}}}`);
  return true;
}

function writeMutationPart(w: Formatter, p: Pinned<PatchMutationPart>): true | null {
  // JSON field name is `type`; the Rust field is `ty`.
  w.add(`{"type":"${partTypeTag(p.ty)}","lines":`);
  if (writeList<Vec<Bytes>, Bytes, Bytes>(w, p.lines, (w, line) => encodeJsonString(w, line)) === null) return null;
  w.add(`,"no_newline_at_end_of_file":${p.noNewlineAtEndOfFile}}`);
  return true;
}

function writeHunk(w: Formatter, h: Pinned<Hunk>): true | null {
  w.add('{"header":');
  if (writeHeader(w, h.header) === null) return null;
  w.add(',"parts":');
  const list = writeList<Records<PatchMutationPart>, Pinned<PatchMutationPart>, PatchMutationPart>(w, h.parts, (w, p) =>
    writeMutationPart(w, p),
  );
  if (list === null) return null;
  w.add(utf8Of(ch("}")));
  return true;
}

function writeOptHunk(w: Formatter, h: Pinned<Hunk> | null): true | null {
  "use inline";
  if (h === null) {
    w.add("null");
    return true;
  }
  return writeHunk(w, h);
}

function writeFilePatch(w: Formatter, fp: Pinned<FilePatch>): true | null {
  w.add('{"path":');
  if (encodeJsonString(w, fp.path) === null) return null;
  w.add(',"hunks":');
  if (writeList<Records<Hunk>, Pinned<Hunk>, Hunk>(w, fp.hunks, (w, h) => writeHunk(w, h)) === null) return null;
  w.add(',"before_hash":');
  if (writeOptStr(w, fp.beforeHash) === null) return null;
  w.add(',"after_hash":');
  if (writeOptStr(w, fp.afterHash) === null) return null;
  w.add(utf8Of(ch("}")));
  return true;
}

/** A `FileDeletion` or a `FileCreation`. */
function writeWholeFile(w: Formatter, path: Bytes, mode: FileMode, hunk: Pinned<Hunk> | null, hash: Bytes | null): true | null {
  w.add('{"path":');
  if (encodeJsonString(w, path) === null) return null;
  w.add(`,"mode":"${fileModeTag(mode)}","hunk":`);
  if (writeOptHunk(w, hunk) === null) return null;
  w.add(',"hash":');
  if (writeOptStr(w, hash) === null) return null;
  w.add(utf8Of(ch("}")));
  return true;
}

function writeFileRename(w: Formatter, fr: FileRename): true | null {
  w.add('{"from_path":');
  if (encodeJsonString(w, fr.fromPath) === null) return null;
  w.add(',"to_path":');
  if (encodeJsonString(w, fr.toPath) === null) return null;
  w.add(utf8Of(ch("}")));
  return true;
}

function writeFileModeChange(w: Formatter, fm: FileModeChange): true | null {
  w.add('{"path":');
  if (encodeJsonString(w, fm.path) === null) return null;
  w.add(`,"old_mode":"${fileModeTag(fm.oldMode)}","new_mode":"${fileModeTag(fm.newMode)}"}`);
  return true;
}

function writePart(w: Formatter, part: PatchFilePart): true | null {
  switch (part.kind) {
    case PatchFilePartTag.FilePatch: {
      const p = part.value;
      w.add('{"file_patch":');
      if (writeFilePatch(w, p) === null) return null;
      break;
    }
    case PatchFilePartTag.FileDeletion: {
      const p = part.value;
      w.add('{"file_deletion":');
      if (writeWholeFile(w, p.value.path, p.value.mode, p.value.hunk, p.value.hash) === null) return null;
      break;
    }
    case PatchFilePartTag.FileCreation: {
      const p = part.value;
      w.add('{"file_creation":');
      if (writeWholeFile(w, p.value.path, p.value.mode, p.value.hunk, p.value.hash) === null) return null;
      break;
    }
    case PatchFilePartTag.FileRename: {
      const p = part.value;
      w.add('{"file_rename":');
      if (writeFileRename(w, p.value) === null) return null;
      break;
    }
    case PatchFilePartTag.FileModeChange: {
      const p = part.value;
      w.add('{"file_mode_change":');
      if (writeFileModeChange(w, p.value) === null) return null;
      break;
    }
  }
  w.add(utf8Of(ch("}")));
  return true;
}

function writePatchFile(w: Formatter, pf: PatchFile): true | null {
  w.add('{"parts":');
  if (writeList<Vec<PatchFilePart>, PatchFilePart, PatchFilePart>(w, pf.parts, (w, p) => writePart(w, p)) === null) return null;
  w.add(utf8Of(ch("}")));
  return true;
}

export function parseErrFmt(self: ParseErr, formatter: Formatter): true | null {
  switch (self) {
    case ParseErr.unrecognized_pragma:
      formatter.add('a line that starts with "\\" is not "\\ No newline at end of file"');
      return true;
    case ParseErr.no_newline_at_eof_pragma_encountered_without_context:
      formatter.add('"\\ No newline at end of file" follows no line of a hunk');
      return true;
    case ParseErr.hunk_lines_encountered_before_hunk_header:
      formatter.add('a line of a hunk comes before its "@@" header');
      return true;
    case ParseErr.hunk_header_integrity_check_failed:
      formatter.add('a hunk has a different number of lines than its "@@" header says');
      return true;
    case ParseErr.bad_diff_line:
      formatter.add('a "diff --git" line does not have the form "diff --git a/<path> b/<path>"');
      return true;
    case ParseErr.bad_header_line:
      formatter.add('a hunk header does not have the form "@@ -<start>,<count> +<start>,<count> @@"');
      return true;
    case ParseErr.rename_from_and_to_not_give:
      formatter.add('a rename needs both a "rename from" and a "rename to" line');
      return true;
    case ParseErr.no_path_given_for_file_deletion:
      formatter.add("a deleted file has no path");
      return true;
    case ParseErr.no_path_given_for_file_creation:
      formatter.add("a new file has no path");
      return true;
    case ParseErr.bad_file_mode:
      formatter.add("a file mode is not valid");
      return true;
    case ParseErr.git_binary_patch_not_supported:
      formatter.add('binary patches ("GIT binary patch") are not supported');
      return true;
    default:
      formatter.add("a hunk follows no file path");
      return true;
  }
}

export function FromFrom(parseErr: ParseErr): string {
  switch (parseErr) {
    case ParseErr.unrecognized_pragma:
      return "unrecognized_pragma";
    case ParseErr.no_newline_at_eof_pragma_encountered_without_context:
      return "no_newline_at_eof_pragma_encountered_without_context";
    case ParseErr.hunk_lines_encountered_before_hunk_header:
      return "hunk_lines_encountered_before_hunk_header";
    case ParseErr.hunk_header_integrity_check_failed:
      return "hunk_header_integrity_check_failed";
    case ParseErr.bad_diff_line:
      return "bad_diff_line";
    case ParseErr.bad_header_line:
      return "bad_header_line";
    case ParseErr.rename_from_and_to_not_give:
      return "rename_from_and_to_not_give";
    case ParseErr.no_path_given_for_file_deletion:
      return "no_path_given_for_file_deletion";
    case ParseErr.no_path_given_for_file_creation:
      return "no_path_given_for_file_creation";
    case ParseErr.bad_file_mode:
      return "bad_file_mode";
    case ParseErr.git_binary_patch_not_supported:
      return "git_binary_patch_not_supported";
    default:
      return "no_path_given_for_hunk";
  }
}

export const enum ParseErr {
  unrecognized_pragma,
  no_newline_at_eof_pragma_encountered_without_context,
  hunk_lines_encountered_before_hunk_header,
  hunk_header_integrity_check_failed,
  bad_diff_line,
  bad_header_line,
  rename_from_and_to_not_give,
  no_path_given_for_file_deletion,
  no_path_given_for_file_creation,
  bad_file_mode,
  git_binary_patch_not_supported,
  no_path_given_for_hunk,
}

class ParseErrAt implements Value {
  constructor(
    readonly err: ParseErr,
    /** Byte offset in the patch file of the line that caused the error. */
    readonly offset: usize,
  ) {}
}

/** NOTE: the returned `PatchFile` struct will contain pointers to original file text so make sure to not deallocate `file` */
export function parsePatchFile(file: Bytes): PatchFile | ThrownParseErrAt {
  const linesParser = pinned(PatchLinesParser.default());
  let e: ThrownParseErr;
  let parsed: PatchFile | ThrownParseErr;
  tried: {
    const parse = linesParser.parse(file);
    if (parse instanceof ThrownParseErr) {
      e = parse;
    } else {
      const files = pinned(linesParser.result.taken());
      const ref = new Ref<usize>(linesParser.offset);
      const fileSecondPass = patchFileSecondPass(files.all(), ref);
      linesParser.offset = ref.value;
      if (fileSecondPass instanceof ThrownParseErr) {
        e = fileSecondPass;
      } else {
        parsed = fileSecondPass;
        break tried;
      }
    }
    parsed = e;
  }
  let e2: ThrownParseErr;
  if (parsed instanceof ThrownParseErr) {
    e2 = parsed;
    return new ThrownParseErrAt(new ParseErrAt(e2.error, linesParser.offset));
  }
  return parsed;
}

/**
 * On error, `offset` is the byte offset of the line at fault: either the section's first line or a
 * hunk's `@@` line.
 */
function patchFileSecondPass(files: Lasting<Pinned<FileDeets>[]>, offset: Ref<usize>): PatchFile | ThrownParseErr {
  const result = PatchFile.default();
  for (const file of files) {
    offset.value = file.offset;
    const partsBefore = result.parts.length;
    const renameFrom = file.renameFrom;
    let ty: PatchFilePartKind;
    if (renameFrom !== null && renameFrom.length !== 0) {
      ty = PatchFilePartKind.FileRename;
    } else {
      const deletedFileMode = file.deletedFileMode;
      if (deletedFileMode !== null && deletedFileMode.length !== 0) {
        ty = PatchFilePartKind.FileDeletion;
      } else {
        const fileMode = file.newFileMode;
        if (fileMode !== null && fileMode.length !== 0) ty = PatchFilePartKind.FileCreation;
        else if (file.hunks.length !== 0) ty = PatchFilePartKind.FilePatch;
        else ty = PatchFilePartKind.FileModeChange;
      }
    }
    let destinationFilePath: Bytes | null = null;
    switch (ty) {
      case PatchFilePartKind.FileRename:
        if (file.renameFrom === null || file.renameTo === null) return new ThrownParseErr(ParseErr.rename_from_and_to_not_give);
        result.parts.push({
          kind: PatchFilePartTag.FileRename,
          value: boxed<FileRename>(new FileRename(file.renameFrom, file.renameTo)),
        });
        destinationFilePath = file.renameTo;
        break;
      case PatchFilePartKind.FileDeletion: {
        const path = file.fromPath ?? file.diffLineFromPath;
        if (path === null) return new ThrownParseErr(ParseErr.no_path_given_for_file_deletion);
        let hunk: Pinned<Hunk> | null;
        if (file.hunks.length > 0) {
          const old = pinned(file.hunks.room[0].moved());
          file.hunks.room[0].become(Hunk.default());
          hunk = old;
        } else {
          hunk = null;
        }
        const hunk2 = hunk;
        const mode = parseFileMode(file.deletedFileMode!);
        if (mode === null) return new ThrownParseErr(ParseErr.bad_file_mode);
        result.parts.push({
          kind: PatchFilePartTag.FileDeletion,
          value: boxed<FileDeletion>(new FileDeletion(path, mode, hunk2, file.beforeHash)),
        });
        break;
      }
      case PatchFilePartKind.FileCreation: {
        if (file.isBinary) break;
        // The patch doesn't have the content, and creating an empty file isn't what it asks
        // for.
        const path = file.toPath ?? file.diffLineToPath;
        if (path === null) return new ThrownParseErr(ParseErr.no_path_given_for_file_creation);
        let hunk: Pinned<Hunk> | null;
        if (file.hunks.length > 0) {
          const old = pinned(file.hunks.room[0].moved());
          file.hunks.room[0].become(Hunk.default());
          hunk = old;
        } else {
          hunk = null;
        }
        const hunk2 = hunk;
        const mode = parseFileMode(file.newFileMode!);
        if (mode === null) return new ThrownParseErr(ParseErr.bad_file_mode);
        result.parts.push({
          kind: PatchFilePartTag.FileCreation,
          value: boxed<FileCreation>(new FileCreation(path, mode, hunk2, file.afterHash)),
        });
        break;
      }
      default:
        destinationFilePath = file.toPath ?? file.diffLineToPath;
        break;
    }
    const { oldMode, newMode } = file;
    if (destinationFilePath !== null && oldMode !== null && newMode !== null && !isSame(oldMode, newMode)) {
      const fileMode = parseFileMode(oldMode);
      if (fileMode === null) return new ThrownParseErr(ParseErr.bad_file_mode);
      const mode = parseFileMode(newMode);
      if (mode === null) return new ThrownParseErr(ParseErr.bad_file_mode);
      result.parts.push({
        kind: PatchFilePartTag.FileModeChange,
        value: boxed<FileModeChange>(new FileModeChange(destinationFilePath, fileMode, mode)),
      });
    }
    if (destinationFilePath !== null && file.hunks.length !== 0) {
      const x = pinned(file.hunks.taken());
      result.parts.push({
        kind: PatchFilePartTag.FilePatch,
        value: new FilePatch(destinationFilePath, /* hunks */ x.moved(), file.beforeHash, file.afterHash),
      });
    }
    // A section produces no part if it is, for example, a file copy or text that is not a diff.
    const hasNoPart = result.parts.length === partsBefore;
    if (hasNoPart && file.hunks.length > 0) {
      const hunk = file.hunks.room[0];
      offset.value = hunk.offset;
      return new ThrownParseErr(ParseErr.no_path_given_for_hunk);
    }
    const isBinary = file.isBinary && ty !== PatchFilePartKind.FileDeletion;
    if (hasNoPart || isBinary) result.skipped.push(new SkippedSection(file.offset, file.toPath ?? file.diffLineToPath, isBinary));
  }
  return result;
}

function parseFileMode(mode: Bytes): FileMode | null {
  const result: u32 | null = orNull(() => parseInt<u32>(mode, 8, u32TryFromTryFrom, u32TryFromWide), ThrownParseIntError);
  if (result === null) return null;
  const parsedMode = result & 0x1ff;
  return fileModeFromU32(parsedMode);
}

/**
 * True for a relative path that cannot leave the folder it starts in, as long as no component of
 * the path is a symlink.
 */
function isSafePatchPath(path: Bytes): boolean {
  // On Windows, openat strips a drive prefix from a component, so `C:..` resolves to a real
  // `..`.
  return path.length !== 0 && !containsChar(path, 0) && !isAbsolute(path) && !hasDotDot(path);
}

/**
 * Split-on-scalar iterator exposing `.index` so callers
 * can rewind / inspect cursor (Rust's `slice::Split` does not expose this).
 */
class ScalarSplitIter implements Value {
  constructor(
    public buffer: Bytes,
    /** `null` once iteration is exhausted. */
    public index: usize | null,
    readonly delimiter: u8,
  ) {}

  moved(): ScalarSplitIter {
    return new ScalarSplitIter(this.buffer, this.index, this.delimiter);
  }

  static new(buffer: Bytes, delimiter: u8): ScalarSplitIter {
    return new ScalarSplitIter(buffer, 0, delimiter);
  }

  next(this: Pinned<ScalarSplitIter>): Bytes | null {
    const start = this.index;
    if (start === null) return null;
    const pos = immutableIndexOfChar(cut(this.buffer, start), this.delimiter);
    let end: usize;
    if (pos !== null) {
      this.index = start + pos + 1;
      end = start + pos;
    } else {
      this.index = null;
      end = this.buffer.length;
    }
    return cut(this.buffer, start, end);
  }
}

class LookbackIterator implements Value {
  constructor(
    readonly inner: Inline<Pinned<ScalarSplitIter>>,
    public prevIndex: usize,
  ) {}

  static fromInner(inner: Pinned<ScalarSplitIter>): LookbackIterator {
    return new LookbackIterator(inner.moved(), 0);
  }

  next(this: Pinned<LookbackIterator>): Bytes | null {
    "use inline";
    this.prevIndex = this.inner.index ?? this.prevIndex;
    return this.inner.next();
  }

  back(this: Pinned<LookbackIterator>): void {
    this.inner.index = this.prevIndex;
  }
}

class PatchLinesParser implements Value {
  constructor(
    readonly result: Inline<Pinned<Vec<Pinned<FileDeets>>>>,
    readonly currentFilePatch: Inline<Pinned<FileDeets>>,
    public state: ParserState,
    public currentHunk: Pinned<Hunk> | null,
    public currentHunkMutationPart: Pinned<PatchMutationPart> | null,
    /** Byte offset of the line being parsed or, after an error, of the line that caused it. */
    public offset: usize,
  ) {}

  static default(): PatchLinesParser {
    "use inline";
    return new PatchLinesParser(
      /* result */ new Vec<Pinned<FileDeets>>(),
      /* currentFilePatch */ FileDeets.default(),
      ParserState.ParsingHeader,
      /* currentHunk */ null,
      /* currentHunkMutationPart */ null,
      /* offset */ 0,
    );
  }

  parse(this: Pinned<PatchLinesParser>, file_: Bytes): true | ThrownParseErr {
    const file = stripSuffix(file_, "\n") ?? file_;
    if (file.length === 0) return true;
    const lines = pinned(LookbackIterator.fromInner(ScalarSplitIter.new(file, 10)));
    for (let line = lines.next(); line !== null; line = lines.next()) {
      this.offset = lines.prevIndex;
      if (this.state === ParserState.ParsingHeader) {
        if (startsWithText(line, "@@")) {
          this.state = ParserState.ParsingHunks;
          this.currentFilePatch.hunks.become(new Records<Hunk>());
          lines.back();
        } else if (startsWithText(line, "diff --git ")) {
          if (this.currentFilePatch.diffLineFromPath !== null) this.commitFilePatch();
          // Equivalent to:
          // const match = line.match(/^diff --git a\/(.*?) b\/(.*?)\s*$/)
          // currentFilePatch.diffLineFromPath = match[1]
          // currentFilePatch.diffLineToPath = match[2]
          // TODO: store line somewhere
          const m = parseDiffLinePaths(line);
          if (m === null) return new ThrownParseErr(ParseErr.bad_diff_line);
          this.currentFilePatch.diffLineFromPath = m[0];
          this.currentFilePatch.diffLineToPath = m[1];
        } else if (startsWithText(line, "old mode ")) {
          this.currentFilePatch.oldMode = trim(cut(line, 9), WHITESPACE);
        } else if (startsWithText(line, "new mode ")) {
          this.currentFilePatch.newMode = trim(cut(line, 9), WHITESPACE);
        } else if (startsWithText(line, "deleted file mode ")) {
          this.currentFilePatch.deletedFileMode = trim(cut(line, 18), WHITESPACE);
        } else if (startsWithText(line, "new file mode ")) {
          this.currentFilePatch.newFileMode = trim(cut(line, 14), WHITESPACE);
        } else if (startsWithText(line, "rename from ")) {
          this.currentFilePatch.renameFrom = trim(cut(line, 12), WHITESPACE);
        } else if (startsWithText(line, "rename to ")) {
          this.currentFilePatch.renameTo = trim(cut(line, 10), WHITESPACE);
        } else if (startsWithText(line, "index ")) {
          const hashes = parseDiffHashes(cut(line, 6));
          if (hashes === null) continue;
          this.currentFilePatch.beforeHash = hashes[0];
          this.currentFilePatch.afterHash = hashes[1];
        } else if (startsWithText(line, "--- ")) {
          // The line may be shorter than "--- a/" (e.g. a bare "--- ");
          // treat the missing path as empty like the JS implementation's
          // `line.slice("--- a/".length)`.
          this.currentFilePatch.fromPath = trim(6 <= line.length ? cut(line, 6) : NOTHING, WHITESPACE);
        } else if (startsWithText(line, "+++ ")) {
          this.currentFilePatch.toPath = trim(6 <= line.length ? cut(line, 6) : NOTHING, WHITESPACE);
        } else if (startsWithText(line, "Binary files ")) {
          this.currentFilePatch.isBinary = true;
        } else if (startsWithText(line, "GIT binary patch") && this.currentFilePatch.deletedFileMode === null) {
          return new ThrownParseErr(ParseErr.git_binary_patch_not_supported);
        }
      } else {
        // A legacy file header, or a deletion line unless the hunk is already complete.
        if (startsWithText(line, "--- a/") && this.currentHunk !== null && this.currentHunk.verifyIntegrity(this.currentHunkMutationPart)) {
          this.state = ParserState.ParsingHeader;
          this.commitFilePatch();
          lines.back();
          continue;
        }
        let ty: PartType;
        if (line.length === 0 || (line.length > 0 && (line[0] === ch(" ") || line[0] === 13))) {
          // treat blank lines as context
          ty = PartType.Context;
        } else if (line.length > 0 && line[0] === ch("-")) {
          ty = PartType.Deletion;
        } else if (line.length > 0 && line[0] === ch("+")) {
          ty = PartType.Insertion;
        } else {
          if (line.length > 0 && line[0] === ch("@")) {
            // @@ -1,3 +1,3 @@
            this.commitHunk();
            const result = parseHunkHeaderLine(line);
            if (result instanceof ThrownParseErr) return result;
            const next = new Hunk(result.header, result.parts.moved(), this.offset);
            const old = this.currentHunk;
            if (old !== null) old.become(next);
            else this.currentHunk = next;
            continue;
          }
          if (line.length > 0 && line[0] === ch("\\")) {
            // TODO: store line
            if (!startsWithText(line, "\\ No newline at end of file")) return new ThrownParseErr(ParseErr.unrecognized_pragma);
            const currentHunkMutationPart = this.currentHunkMutationPart;
            if (currentHunkMutationPart === null) return new ThrownParseErr(ParseErr.no_newline_at_eof_pragma_encountered_without_context);
            currentHunkMutationPart.noNewlineAtEndOfFile = true;
            continue;
          }
          // unrecognized, bail out
          this.state = ParserState.ParsingHeader;
          this.commitFilePatch();
          lines.back();
          continue;
        }
        const hunk = this.currentHunk;
        if (hunk === null) return new ThrownParseErr(ParseErr.hunk_lines_encountered_before_hunk_header);
        const currentHunkMutationPart = this.currentHunkMutationPart;
        if (currentHunkMutationPart !== null && currentHunkMutationPart.ty !== ty) {
          const old = this.currentHunkMutationPart;
          this.currentHunkMutationPart = null as Pinned<PatchMutationPart> | null;
          if (old !== null) hunk.parts.push(old);
        }
        if (this.currentHunkMutationPart === null) this.currentHunkMutationPart = new PatchMutationPart(ty, new Vec<Bytes>(), false);
        this.currentHunkMutationPart.lines.push(cut(line, Math.min(1, line.length)));
      }
    }
    this.commitFilePatch();
    for (const fileDeet of this.result.all()) {
      for (const hunk of fileDeet.hunks.all()) {
        if (!hunk.verifyIntegrity(null)) {
          this.offset = hunk.offset;
          return new ThrownParseErr(ParseErr.hunk_header_integrity_check_failed);
        }
      }
    }
    return true;
  }

  commitHunk(this: Pinned<PatchLinesParser>): void {
    const hunk = this.currentHunk;
    this.currentHunk = null as Pinned<Hunk> | null;
    if (hunk !== null) {
      const mutationPart = this.currentHunkMutationPart;
      this.currentHunkMutationPart = null;
      if (mutationPart !== null) hunk.parts.push(mutationPart);
      this.currentFilePatch.hunks.push(hunk);
    }
  }

  commitFilePatch(this: Pinned<PatchLinesParser>): void {
    this.commitHunk();
    this.currentFilePatch.nullifyEmptyStrings();
    const fp = pinned(this.currentFilePatch.moved());
    this.currentFilePatch.become(FileDeets.default());
    this.result.push(fp);
    this.currentFilePatch.offset = this.offset;
  }
}

const enum ParserState {
  ParsingHeader,
  ParsingHunks,
}

function splitAsciiDigits(text: Bytes): [Bytes, Bytes] {
  "use inline";
  let count = 0;
  for (const item of text) {
    if (!isAsciiDigit(item)) break;
    count++;
  }
  return [cut(text, 0, count), cut(text, count)];
}

/** Parses `100,32 ` or `100 `. Returns the range and the rest of the text, starting at the space. */
function parseHeaderRange(text: Bytes): [HeaderRange, Bytes] | ThrownParseErr {
  const parts = splitAsciiDigits(text);
  const start = parts[0];
  let rest = parts[1];
  let len = letters("1");
  if (rest.length < 2) return new ThrownParseErr(ParseErr.bad_header_line);
  const afterComma = stripPrefix(rest, ",");
  if (afterComma !== null) {
    const [lhs, partsLhs] = splitAsciiDigits(afterComma);
    len = lhs;
    rest = partsLhs;
  }
  if (!startsWithText(rest, " ")) return new ThrownParseErr(ParseErr.bad_header_line);
  const decimal = parseDecimal<u32>(start, u32TryFromTryFrom, u32TryFromWide);
  if (decimal === null) return new ThrownParseErr(ParseErr.bad_header_line);
  const lenDecimal = parseDecimal<u32>(len, u32TryFromTryFrom, u32TryFromWide);
  if (lenDecimal === null) return new ThrownParseErr(ParseErr.bad_header_line);
  const range = new HeaderRange(decimal, lenDecimal);
  return [range, rest];
}

function parseHunkHeaderLine(line: Bytes): Pinned<Hunk> | ThrownParseErr {
  //  const match = headerLine.trim()
  //    .match(/^@@ -(\d+)(,(\d+))? \+(\d+)(,(\d+))? @@.*/)
  const line2 = stripPrefix(trim(line, WHITESPACE), "@@ -");
  if (line2 === null) return new ThrownParseErr(ParseErr.bad_header_line);
  const result = parseHeaderRange(line2);
  if (result instanceof ThrownParseErr) return result;
  const [original, line3] = result;
  const line4 = stripPrefix(line3, " +");
  if (line4 === null) return new ThrownParseErr(ParseErr.bad_header_line);
  const headerRange = parseHeaderRange(line4);
  if (headerRange instanceof ThrownParseErr) return headerRange;
  const [patched, headerRangeLine] = headerRange;
  if (!startsWithText(headerRangeLine, " @@")) return new ThrownParseErr(ParseErr.bad_header_line);
  return new Hunk(new Header(original, patched), new Records<PatchMutationPart>(), 0);
}

function parseDiffHashes(line: Bytes): [Bytes, Bytes] | null {
  // index 2de83dd..842652c 100644
  //       ^
  //       the caller has already stripped the leading "index "
  // From @pnpm/patch-package the regex is this:
  // const match = line.match(/(\w+)\.\.(\w+)/)
  const delimiterStart = indexOf(line, letters(".."));
  if (delimiterStart === null) return null;
  // \w is [a-zA-Z0-9_]
  const aPart = cut(line, 0, delimiterStart);
  if (!aPart.every(x => isAsciiAlphanumeric(x) || x === ch("_"))) return null;
  const bPartStart = delimiterStart + 2;
  if (bPartStart >= line.length) return null;
  const pos = indexOfAny(cut(line, bPartStart), letters(" \n\r\t"));
  const bPartEnd = pos !== null ? pos + bPartStart : line.length;
  const bPart = cut(line, bPartStart, bPartEnd);
  return bPart.every(x => isAsciiAlphanumeric(x) || x === ch("_")) ? [aPart, bPart] : null;
}

function parseDiffLinePaths(line: Bytes): [Bytes, Bytes] | null {
  // From @pnpm/patch-package the regex is this:
  // const match = line.match(/^diff --git a\/(.*?) b\/(.*?)\s*$/)
  if (!startsWith(line, PREFIX)) return null;
  // diff --git a/banana.ts b/banana.ts
  //              ^
  const rest = trimRight(cut(line, PREFIX.length), WHITESPACE);
  if (rest.length === 0) return null;
  // Without a rename both paths are identical, so the ` b/` between them is in the exact middle.
  const at = Math.trunc(Math.max(rest.length - 3, 0) / 2);
  const aPath = cut(rest, 0, at);
  const bPart = cut(rest, at);
  const prefix = stripPrefix(bPart, " b/");
  if (prefix !== null && isSame(prefix, aPath)) return [aPath, aPath];
  const aPathStartIndex = 0;
  let i: usize = 0;
  let aPathEndIndex: usize;
  let bPathStartIndex: usize;
  for (;;) {
    const startOfBPart = immutableIndexOfChar(cut(rest, i), ch("b"));
    if (startOfBPart === null) return null;
    i += startOfBPart;
    if (i > 0 && rest[i - 1] === ch(" ") && i + 1 < rest.length && rest[i + 1] === ch("/")) {
      // diff --git a/banana.ts b/banana.ts
      //                       ^  ^
      //                       |  |
      //    a_path_end_index   +  |
      //    b_path_start_index    +
      aPathEndIndex = i - 1;
      bPathStartIndex = i + 2;
      break;
    }
    i++;
  }
  const aPath2 = cut(rest, aPathStartIndex, aPathEndIndex);
  const bPath = trimRight(cut(rest, bPathStartIndex), letters(" \n\r\t"));
  return [aPath2, bPath];
}

const PREFIX: Bytes = bytesOf("diff --git a/");

export function spawnGitDiff(oldFolder: Bytes, newFolder: Bytes, cwd: Bytes, git: Bytes): Pinned<Result> | ThrownSysErrorError {
  const argv = pinned(new Vec<Bytes>());
  for (const item of [git] as const) argv.push(kept(item));
  for (const item of ARGS) argv.push(kept(item));
  for (const item of [oldFolder, newFolder] as const) argv.push(kept(item));
  // The machine's and the user's git config must not shape the patch.
  const bytes = PATH.get();
  const pathVar: Pinned<Buf> | null = bytes !== null ? concat(letters("PATH="), bytes, letters("\u0000")) : null;
  const envp = pinned(roomy<Bytes | null>(6 + 2));
  const bytess: Lasting<Bytes[]> = pathVar !== null ? [pathVar.bytes()] : [];
  for (const item of bytess) envp.push(cStrRefFromSliceWithNul(item));
  for (const item of ENV_STATIC) envp.push(cStrRefFromSliceWithNul(item));
  const stdout: SyncStdio = { kind: SyncStdioKind.Buffer };
  const stderr: SyncStdio = { kind: SyncStdioKind.Buffer };
  const cwd2 = kept(cwd);
  const envp2 = cStrListFromUnterminated(envp);
  return spawn(
    new Options(
      /* stdin */ { kind: SyncStdioKind.Ignore },
      stdout,
      stderr,
      /* ipc */ null,
      cwd2,
      /* detached */ false,
      argv.moved(),
      envp2,
      /* argv0 */ null,
    ),
  );
}

const ARGS: Lasting<Bytes[]> = [
  letters("-c"),
  letters("core.safecrlf=false"),
  letters("-c"),
  letters("core.quotepath=false"),
  letters("diff"),
  letters("--src-prefix=a/"),
  letters("--dst-prefix=b/"),
  letters("--ignore-cr-at-eol"),
  letters("--irreversible-delete"),
  letters("--full-index"),
  letters("--no-index"),
];

const ENV_STATIC: Lasting<Bytes[]> = [
  letters("GIT_CONFIG_NOSYSTEM=1\u0000"),
  letters("GIT_ATTR_NOSYSTEM=1\u0000"),
  letters("HOME=\u0000"),
  letters("XDG_CONFIG_HOME=\u0000"),
  letters("USERPROFILE=\u0000"),
  letters("GIT_DIR=/dev/null\u0000"),
];

export function diffPostProcess(
  result: Pinned<Result>,
  oldFolder: Bytes,
  newFolder: Bytes,
): Pinned<Buf> | ThrownVecU8 | ThrownPatchErrorError {
  const stdout = pinned(result.stdout.taken());
  let stderr = pinned(result.stderr.taken());
  // git exits with 1 if there are differences, and also if it cannot read a folder, but then it
  // prints no patch. stderr is not checked, because git can print a warning with a valid patch.
  const status = result.status;
  const succeeded = status.kind === StatusKind.Exited && (status.value.code === 0 || (status.value.code === 1 && stdout.length !== 0));
  if (!succeeded) {
    if (stderr.length === 0) {
      stderr = Buf.ofText(`git exited with ${formatted(f => statusFmt(result.status, f))}`);
    }
    return new ThrownVecU8(stderr);
  }
  const diffPostprocess = gitDiffPostprocess(stdout, oldFolder, newFolder);
  if (diffPostprocess instanceof ThrownPatchErrorError) return diffPostprocess;
  return stdout;
}

export function gitDiffPreprocessPaths(oldFolder: Bytes, newFolder: Bytes): [Pinned<Buf>, Pinned<Buf>] {
  const portable = toPortable(oldFolder);
  const buf: Pinned<Buf> = portable.kind === CowKind.Borrowed ? Buf.of(portable.value) : portable.value;
  const cow = toPortable(newFolder);
  const cowBuf: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
  return [buf, cowBuf];
}

export function gitDiffInternal(oldFolder_: Bytes, newFolder_: Bytes): Pinned<Buf> | ThrownVecU8 | ThrownPatchErrorError {
  const paths = gitDiffPreprocessPaths(oldFolder_, newFolder_);
  const oldFolder = paths[0].bytes();
  const newFolder = paths[1].bytes();
  // `sync` execs argv[0] verbatim (execve, no PATH search), so
  // resolve `git` here — same as `patchCommit`'s `bun.which` call.
  const git = which(PATH.get() ?? NOTHING, NOTHING, letters("git"));
  if (git === null) return new ThrownPatchErrorError({ kind: ErrorKind.Sys, value: SystemErrno.ENOENT });
  let result2: Pinned<Result>;
  try {
    let result: Pinned<Result> | ThrownSysErrorError;
    try {
      result = spawnGitDiff(oldFolder, newFolder, ZSTR_EMPTY, git.asSlice());
    } catch (e) {
      if (!(e instanceof ThrownSpawnErrorError)) throw e;
      return new ThrownPatchErrorError(errorFromSpawnErrorError(e.error));
    }
    if (result instanceof ThrownSysErrorError) throw result;
    result2 = result;
  } catch (e) {
    if (!(e instanceof ThrownSysErrorError)) throw e;
    return new ThrownPatchErrorError(errorFromSysErrorError(e.error));
  }
  const result = diffPostProcess(result2, oldFolder, newFolder);
  if (result instanceof ThrownPatchErrorError) return result;
  return result;
}

/**
 * Now we need to do the equivalent of these regex subtitutions.
 *
 * Assume that:
 *   aFolder = old_folder = "the_old_folder"
 *   bFolder = new_folder = "the_new_folder"
 *
 * We use the --src-prefix=a/ and --dst-prefix=b/ options with git diff,
 * so the paths end up looking like so:
 *
 * - a/the_old_folder/package.json
 * - b/the_old_folder/package.json
 * - a/the_older_folder/src/index.js
 * - b/the_older_folder/src/index.js
 *
 * We need to strip out all references to "the_old_folder" and "the_new_folder":
 * - a/package.json
 * - b/package.json
 * - a/src/index.js
 * - b/src/index.js
 *
 * The operations look roughy like the following sequence of substitutions and regexes:
 *   .replace(new RegExp(`(a|b)(${escapeStringRegexp(`/${removeTrailingAndLeadingSlash(aFolder)}/`)})`, "g"), "$1/")
 *   .replace(new RegExp(`(a|b)${escapeStringRegexp(`/${removeTrailingAndLeadingSlash(bFolder)}/`)}`, "g"), "$1/")
 *   .replace(new RegExp(escapeStringRegexp(`${aFolder}/`), "g"), "")
 *   .replace(new RegExp(escapeStringRegexp(`${bFolder}/`), "g"), "");
 */
function gitDiffPostprocess(stdout: Pinned<Buf>, oldFolder: Bytes, newFolder: Bytes): true | ThrownPatchErrorError {
  // An installed package contains no symlinks, so a symlink that exists only in the cache's copy
  // is not something the user deleted. Leave it out of the patch.
  for (;;) {
    const mode = indexOf(stdout.bytes(), letters("\ndeleted file mode 120000\n"));
    if (mode === null) break;
    const lastIndex = immutableLastIndexOfChar(cut(stdout.room, 0, mode), 10);
    const start = lastIndex !== null ? lastIndex + 1 : 0;
    const x = indexOf(cut(stdout.room, mode + 1, stdout.length), letters("\ndiff --git "));
    const end = x !== null ? mode + x + 2 : stdout.length;
    stdout.cut(start, end);
  }
  const oldFolderTrimmed = trim(oldFolder, letters("/"));
  const newFolderTrimmed = trim(newFolder, letters("/"));
  // An added file has the new folder on both sides of its headers, a deleted one the old folder.
  const prefixedFolders: [[Pinned<Buf>, boolean], [Pinned<Buf>, boolean], [Pinned<Buf>, boolean], [Pinned<Buf>, boolean]] = [
    [pinned(concat(letters("a/"), oldFolderTrimmed, letters("/"))), true],
    [pinned(concat(letters("b/"), oldFolderTrimmed, letters("/"))), true],
    [pinned(concat(letters("a/"), newFolderTrimmed, letters("/"))), false],
    [pinned(concat(letters("b/"), newFolderTrimmed, letters("/"))), false],
  ];
  // these vars are here to disambguate `a/$OLD_FOLDER` when $OLD_FOLDER itself contains "a/"
  // basically if $OLD_FOLDER contains "a/" then the code will replace it
  // so we need to not run that code path
  let sawAFolder: usize | null = null;
  let sawBFolder: usize | null = null;
  let lineIdx: u32 = 0;
  // The cursor is maintained manually (rather than via a split iterator)
  // so we can mutate `stdout` between lines.
  let cursor: usize = 0;
  while (cursor <= stdout.length) {
    // Compute current line [line_start, line_end) and the index AFTER its delimiter.
    const lineStart = cursor;
    const pos = immutableIndexOfChar(cut(stdout.room, cursor, stdout.length), 10);
    let lineEnd: usize;
    let nextCursor: usize;
    let exhausted: boolean;
    if (pos !== null) {
      lineEnd = cursor + pos;
      nextCursor = cursor + pos + 1;
      exhausted = false;
    } else {
      lineEnd = stdout.length;
      nextCursor = stdout.length;
      exhausted = true;
    }
    // The cursor after a line points one past its delimiter,
    // so `cursor - 1 - line.len() == line_start`.
    const lineLen = lineEnd - lineStart;
    // Borrow line for read-only checks; drop before mutating stdout.
    const line = cut(stdout.room, lineStart, lineEnd);
    const skip = shouldSkipLine(line);
    // (a|b)/$old_folder/ and (a|b)/$new_folder/
    if (!skip) {
      let found: [usize, usize, boolean] | null = null;
      for (const [needle, isOld] of [prefixedFolders[0], prefixedFolders[1], prefixedFolders[2], prefixedFolders[3]] as const) {
        const index = indexOf(cut(stdout.room, lineStart, lineEnd), needle.bytes());
        if (index !== null) {
          found = [index, needle.length, isOld];
          break;
        }
      }
      if (found !== null) {
        const [idx, len, isOld] = found;
        stdout.cut(lineStart + idx + 2, lineStart + idx + len);
        // Re-examine this same line.
        cursor = lineStart;
        if (isOld) sawAFolder = lineIdx;
        else sawBFolder = lineIdx;
        continue;
      }
      if (sawAFolder === null || sawAFolder !== lineIdx) {
        const idx = indexOf(cut(stdout.room, lineStart, lineEnd), oldFolder);
        if (idx !== null) {
          const line = cut(stdout.room, lineStart, lineEnd);
          if (idx + oldFolder.length < lineLen && line[idx + oldFolder.length] === ch("/")) {
            stdout.cut(lineStart + idx, lineStart + idx + oldFolder.length + 1);
            cursor = lineStart;
            sawAFolder = lineIdx;
            continue;
          }
        }
      }
      if (sawBFolder === null || sawBFolder !== lineIdx) {
        const idx = indexOf(cut(stdout.room, lineStart, lineEnd), newFolder);
        if (idx !== null) {
          const line = cut(stdout.room, lineStart, lineEnd);
          if (idx + newFolder.length < lineLen && line[idx + newFolder.length] === ch("/")) {
            stdout.cut(lineStart + idx, lineStart + idx + newFolder.length + 1);
            cursor = lineStart;
            sawBFolder = lineIdx;
            continue;
          }
        }
      }
    }
    lineIdx = (lineIdx + 1) >>> 0;
    sawAFolder = null;
    sawBFolder = null;
    if (exhausted) break;
    cursor = nextCursor;
  }
  return true;
}

/**
 * We need to remove occurrences of "a/" and "b/" and "$old_folder/" and
 * "$new_folder/" but we don't want to remove them from the actual patch
 * content (maybe someone had a/$old_folder/foo.txt in the changed files).
 *
 * To do that we have to skip the lines in the patch file that correspond
 * to changes.
 *
 * ```patch
 *
 * diff --git a/numbers.txt b/banana.txt
 * old mode 100644
 * new mode 100755
 * similarity index 96%
 * rename from numbers.txt
 * rename to banana.txt
 * index fbf1785..92d2c5f
 * --- a/numbers.txt
 * +++ b/banana.txt
 * @@ -1,4 +1,4 @@
 * -one
 * +ne
 *
 *  two
 * ```
 */
function shouldSkipLine(line: Bytes): boolean {
  // line like: "--- a/numbers.txt" or "+++ b/numbers.txt" we should not skip
  if (line.length === 0) return true;
  const x = line[0];
  return (x === 32 || x === 45 || x === 43) && !(line.length >= 4 && (isText(cut(line, 0, 4), "--- ") || isText(cut(line, 0, 4), "+++ ")));
}

class ThrownParseErr implements Value {
  constructor(readonly error: ParseErr) {}
}

export class ThrownParseErrAt implements Value {
  constructor(readonly error: ParseErrAt) {}
}
