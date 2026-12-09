"use on demand";
import { type Bytes, isText } from "../../rust/bytes.ts";
import { Ref, USIZE_MAX } from "../../rust/core.ts";
import { ch, load16, load64, u64 } from "dough";
import { zStrFromBuf, zStrFromSliceUntilNul, zStrIsEmpty, zStrLen } from "../bun-core/util.ts";
import { SystemErrno } from "../errno/linux-errno.ts";
import { SysErrorError, ThrownSysErrorError } from "./error.ts";
import type { IteratorResult, Tag } from "./index.ts";

const D_INO: usize = 0;
const D_RECLEN: usize = 16;

class Linux implements Value {
  static get D_NAME(): 19 {
    return 19;
  }

  static get D_NAMLEN(): usize | null {
    return LINUX_D_NAMLEN;
  }

  static get D_TYPE(): 18 {
    return 18;
  }

  static get EMPTY_NAME_IS_MALFORMED(): boolean {
    return LINUX_EMPTY_NAME_IS_MALFORMED;
  }

  static get INODE_ZERO_IS_REMOVED(): boolean {
    return LINUX_INODE_ZERO_IS_REMOVED;
  }
}
const LINUX_D_NAMLEN: usize | null = null;
const LINUX_INODE_ZERO_IS_REMOVED: boolean = false;
const LINUX_EMPTY_NAME_IS_MALFORMED: boolean = true;

export class DirentRecord implements Value {
  constructor(
    /** Offset of the next record, with `at < next <= filled.len()`. */
    readonly next: usize,
    /** `null` for records that walkers skip, such as `.`, `..` and removed entries. */
    readonly entry: Entry | null,
  ) {}
}

class Entry implements Value {
  constructor(
    readonly name: Bytes,
    readonly dType: u8,
    readonly ino: u64,
  ) {}
}

/**
 * Parses the record at `filled[at..]`, where `filled` is the part of the buffer the syscall wrote.
 * Returns `null` if the record is malformed.
 */
export function parse(filled: Bytes, at: usize): DirentRecord | null {
  if (at > filled.length) return null;
  const rest = filled.subarray(at);
  const to = Linux.D_NAME;
  if (to > rest.length) return null;
  const header = rest.subarray(0, to);
  const u16At = (offset: usize): usize | null => {
    if (offset > header.length) return null;
    if (header.length - offset < 2) return null;
    return load16(header, offset);
  };
  const reclen = u16At(D_RECLEN);
  if (reclen === null) return null;
  const from = Linux.D_NAME;
  if (!(from <= reclen && reclen <= rest.length)) return null;
  const nameField = rest.subarray(from, reclen);
  const skipped: DirentRecord | null = new DirentRecord(at + reclen, null);
  if (D_INO > header.length) return null;
  if (header.length - D_INO < 8) return null;
  const ino = load64(header, D_INO);
  if (Linux.INODE_ZERO_IS_REMOVED && ino === 0n) return skipped;
  const offset = Linux.D_NAMLEN;
  let name: Bytes;
  let unreported: boolean;
  if (offset !== null) {
    const namlen = u16At(offset);
    if (namlen === null) return null;
    if (namlen >= nameField.length) return null;
    if (nameField[namlen] !== 0) return null;
    const readByC =
      (nameField.length >= 1 && nameField[0] === 0) ||
      (nameField.length >= 2 && nameField[0] === ch(".") && nameField[1] === 0) ||
      (nameField.length >= 3 && nameField[0] === ch(".") && nameField[1] === ch(".") && nameField[2] === 0);
    // C APIs stop at the first NUL, which can come before `d_namlen`.
    name = zStrFromBuf(nameField, namlen);
    unreported = readByC;
  } else {
    // A scalar loop here is visible in startup profiles for large directories.
    const name2 = zStrFromSliceUntilNul(nameField);
    if (name2 === null) return null;
    const unreported2 = zStrLen(name2) <= 2 && (name2.length === 0 || (name2.length === 1 && name2[0] === ch(".")) || isText(name2, ".."));
    name = name2;
    unreported = unreported2;
  }
  if (unreported) {
    // An empty name resolves to the directory itself, so a recursive walk would never end.
    if (Linux.EMPTY_NAME_IS_MALFORMED && zStrIsEmpty(name)) return null;
    return skipped;
  }
  const at2 = Linux.D_TYPE;
  if (at2 >= header.length) return null;
  return new DirentRecord(at + reclen, new Entry(name, header[at2], ino));
}

/**
 * Sentinel `endIndex` for a walk that hit a malformed record. It's larger than any cursor, so the
 * walker never refills, and larger than any buffer, so `recordAt` never parses.
 */
const ENDED: usize = USIZE_MAX;

/**
 * Ends a walk at a malformed record. The first call returns `EIO`, like the kernel does for a bad
 * FUSE reply. Later calls return end of directory.
 */
export function endWalk(endIndex: Ref<usize>, syscall: Tag): Pinned<IteratorResult> | null {
  "use cold";
  if (endIndex.value === ENDED) return null;
  endIndex.value = ENDED;
  throw new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.EIO, syscall));
}
