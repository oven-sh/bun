"use on demand";
import { Buf, zeros } from "../../rust/buf.ts";
import { type Bytes, endsWithText, isSame, isText } from "../../rust/bytes.ts";
import { Ref, unreachable } from "../../rust/core.ts";
import { maxU64, popcount32 } from "../../rust/integers.ts";
import { positionFrom } from "../../rust/lists.ts";
import { Vec } from "../../rust/vec.ts";
import { ch, subarray, u64, wrapU64 } from "dough";
import { containsChar, isValidUtf8 } from "../bun-core/string/immutable.ts";
import { IFDIR, IFLNK, IFMT } from "../bun-core/util.ts";
import { type Cow, CowKind } from "../model/alloc/borrow.ts";
import { crc32 as highwayChecksumsCrc32 } from "../model/highway/checksums.ts";
import { ProblemKind, ThrownErrorProblem } from "./error.ts";
import {
  ASI_UNIX,
  LIBARCHIVE,
  PKWARE_UNIX,
  UNICODE_PATH,
  UNICODE_PATH_VERSION,
  UnicodePath,
  aes,
  extraFields,
  hasOneName,
} from "./extra.ts";
import {
  AES,
  ANY_ENCRYPTION,
  CENTRAL_RECORD_LEN,
  CentralRecord,
  DOS_DIRECTORY,
  DOS_READ_ONLY,
  DOS_VOLUME_LABEL,
  EMPTY_STREAM_LEN,
  ENCRYPTED,
  LOCAL_RECORD_LEN,
  OS_X,
  UNIX,
  takeBytes,
  u16Take,
  u32Take,
  u8Take,
} from "./format.ts";
import { decode, decodeName, lacksEncoding, lastPart, mayStandFor } from "./text.ts";
import { DosTime, type Modified, modified } from "./time.ts";
import type { Encryption } from "./cipher.ts";
import { EncryptionKind, copyEncryption, encryptionCodeLen, encryptionHeaderLen } from "../ahead.ts";

/** What to make of an entry in a file system. */
export const enum EntryKind {
  File,
  Directory,
  /** To what it contains. */
  Symlink,
}

export class Header implements Value {
  constructor(
    public record: Pinned<CentralRecord>,
    readonly name: Bytes,
    readonly extra: Bytes,
    readonly comment: Bytes,
    /** See `Archive.decodeNames`. */
    readonly decodedName: Bytes | null,
  ) {}

  equals(this: Pinned<Header>, header: Pinned<Header>): boolean {
    return (
      this.record.equals(header.record) &&
      isSame(this.name, header.name) &&
      isSame(this.extra, header.extra) &&
      isSame(this.comment, header.comment) &&
      (this.decodedName === null || header.decodedName === null
        ? this.decodedName === null && header.decodedName === null
        : isSame(this.decodedName, header.decodedName))
    );
  }

  /** The one that `bytes` starts with, and is advanced past. */
  static take(bytes: Ref<Bytes>): Pinned<Header> {
    const record = CentralRecord.take(bytes);
    if (record === null) {
      const isShort = bytes.value.length < CENTRAL_RECORD_LEN;
      throw new ThrownErrorProblem(isShort ? { kind: ProblemKind.CentralOutOfBounds } : { kind: ProblemKind.CentralSignature });
    }
    const take = (len: u16): Bytes => {
      const bytes2 = takeBytes(bytes, len);
      if (bytes2 === null) throw new ThrownErrorProblem({ kind: ProblemKind.CentralOutOfBounds });
      return bytes2;
    };
    return new Header(record, take(record.nameLen), take(record.extraLen), take(record.commentLen), /* decodedName */ null);
  }

  host(this: Pinned<Header>): u8 {
    return this.record.madeBy >> 8;
  }

  unicodePath(this: Pinned<Header>): Bytes | null {
    let crc32: u32 | null = null;
    const iterator = extraFields(this.extra);
    let crc322: u32 | null = null as u32 | null;
    const iterator2 = extraFields(this.extra);
    let found: Bytes | null = null;
    for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
      if (next[0] !== UNICODE_PATH) continue;
      const f = (given: [u16, Bytes]): UnicodePath | null => {
        let path = given[1];
        const ref = new Ref<Bytes>(path);
        const version = u8Take(ref);
        path = ref.value;
        if (version === null) return null;
        const ref2 = new Ref<Bytes>(path);
        const writtenFor = u32Take(ref2);
        path = ref2.value;
        if (writtenFor === null) return null;
        if (crc322 === null) crc322 = highwayChecksumsCrc32(0, this.name);
        const crc323 = crc322!;
        return new UnicodePath(version, writtenFor === crc323, path);
      };
      const it = f(next);
      if (it === null) continue;
      if (!(it.version === UNICODE_PATH_VERSION && it.isForName())) continue;
      const slice = it.path;
      if (!isValidUtf8(slice)) continue;
      found = slice;
      break;
    }
    return found;
  }

  unicodeName(this: Pinned<Header>): Bytes | null {
    "use inline";
    return this.decodedName ?? this.unicodePath();
  }

  /** Whether `path`, which is its name or its target, is one for a `Decode` */
  lacksEncodingOf(this: Pinned<Header>, path: Bytes): boolean {
    return lacksEncoding(path, this.record.flags);
  }

  /** UTF-8, and otherwise whatever the archive says: it need not be a path, let alone a harmless one. */
  getName(this: Pinned<Header>): Cow<Bytes, Pinned<Buf>> {
    "use inline";
    const path: Bytes | null = this.unicodeName();
    if (path !== null) return { kind: CowKind.Borrowed, value: path };
    return decodeName(this.name);
  }

  /** Whether all who look at the extra fields come to the same `name`. */
  hasOneName(this: Pinned<Header>): boolean {
    return hasOneName(this.extra, this.name, this.record.flags);
  }

  /** Whether those who do not look come to one that only differs outside of ASCII. */
  hasSimilarNames(this: Pinned<Header>): boolean {
    "use inline";
    const name = this.unicodePath();
    return name === null || mayStandFor(relative(this.name), relative(name));
  }

  /** UTF-8 */
  getComment(this: Pinned<Header>): Cow<Bytes, Pinned<Buf>> {
    return decode(this.comment);
  }

  isFromUnix(this: Pinned<Header>): boolean {
    "use inline";
    const host = this.host();
    if (host === UNIX || host === OS_X) return true;
    return false;
  }

  /** `stMode`, or 0 if the entry is from a system that has none. */
  unixMode(this: Pinned<Header>): u32 {
    "use inline";
    if (this.isFromUnix()) return this.record.externalAttributes >>> 16;
    return 0;
  }

  /** Where the attributes of MS-DOS belong. Windows has no use for these bits together. */
  hasMisplacedMode(this: Pinned<Header>): boolean {
    "use inline";
    const attributes = this.record.externalAttributes;
    return (attributes & 0x100) !== 0 && (attributes & 192) !== 0;
  }

  /** By the attributes of MS-DOS. */
  isReadOnly(this: Pinned<Header>): boolean {
    "use inline";
    return (this.record.externalAttributes & DOS_READ_ONLY) !== 0 && !this.hasMisplacedMode();
  }

  /** `dosAttributes` are those that count, unless there is a mode in their place. */
  isMarkedAsDirectory(this: Pinned<Header>, dosAttributes: u32, hasMisplacedMode: boolean): boolean {
    const attributes = this.record.externalAttributes;
    const fileType = this.unixMode() & IFMT;
    if (fileType === 0 && hasMisplacedMode) return (attributes & IFMT) === IFDIR;
    if (fileType === 0) return (attributes & dosAttributes) !== 0;
    return fileType === IFDIR;
  }

  linkTarget(this: Pinned<Header>): Bytes | null {
    const iterator = extraFields(this.extra);
    const iterator2 = extraFields(this.extra);
    let found: Bytes | null = null;
    for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
      if (next[0] !== PKWARE_UNIX) continue;
      const all = next[1];
      if (12 > all.length) continue;
      if (12 === all.length) continue;
      found = all.subarray(12);
      break;
    }
    return found;
  }

  isSymlink(this: Pinned<Header>, size: u64): boolean {
    "use inline";
    // PKZIP for Unix says that it is from MS-DOS.
    return ((this.record.externalAttributes >>> 16) & IFMT) === IFLNK && (this.isFromUnix() || (size === 0n && this.linkTarget() !== null));
  }

  hasOneType(this: Pinned<Header>, localExtra: Bytes, size: u64): boolean {
    const iterator = extraFields(this.extra);
    const iterator2 = extraFields(localExtra);
    const all: Pinned<Vec<Bytes>> = new Vec<Bytes>();
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (next[0] !== PKWARE_UNIX) continue;
      const nextAll = next[1];
      if (12 > nextAll.length) continue;
      if (12 === nextAll.length) continue;
      all.push(nextAll.subarray(12));
    }
    for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
      if (next[0] !== PKWARE_UNIX) continue;
      const nextAll = next[1];
      if (12 > nextAll.length) continue;
      if (12 === nextAll.length) continue;
      all.push(nextAll.subarray(12));
    }
    let targets = all.all();
    const left = targets;
    if (left.length > 0) targets = subarray(left, 1);
    const target = left.length > 0 ? left[0] : null;
    const isSymlink = this.isSymlink(size) && (target === null || (this.kind(size) === EntryKind.Symlink && this.namesFile()));
    const iterator3 = extraFields(this.extra);
    const iterator4 = extraFields(localExtra);
    // Some take the attributes for those of Unix whatever the host is.
    const all2: Lasting<u32[]> = [this.record.externalAttributes >>> 16];
    let found: boolean = true;
    outer: {
      for (let next = iterator3.next(); next !== null; next = iterator3.next()) {
        const f = ([id, body]: [u16, Bytes]): u16 | null => {
          let at: usize;
          if (id === ASI_UNIX) {
            at = 4;
          } else if (id === LIBARCHIVE) {
            let count = 0;
            for (const item of body) {
              if ((item & 128) === 0) break;
              count++;
            }
            const flagsLen = 1 + count;
            if (!(body.length > 0 && (body[0] & 4) !== 0)) return null;
            const flags = body[0];
            at = flagsLen + 2 * popcount32(flags & 3) + 2;
          } else {
            return null;
          }
          if (at > body.length) return null;
          return u16Take(new Ref<Bytes>(body.subarray(at)));
        };
        const mode = f(next);
        if (mode === null) continue;
        const fileType = mode & IFMT;
        if (!(fileType === IFDIR ? (size === 0n || endsWithText(this.name, "/")) && !isSymlink : (fileType === IFLNK) === isSymlink)) {
          found = false;
          break outer;
        }
      }
      for (let next = iterator4.next(); next !== null; next = iterator4.next()) {
        const f = ([id, body]: [u16, Bytes]): u16 | null => {
          let at: usize;
          if (id === ASI_UNIX) {
            at = 4;
          } else if (id === LIBARCHIVE) {
            let count = 0;
            for (const item of body) {
              if ((item & 128) === 0) break;
              count++;
            }
            const flagsLen = 1 + count;
            if (!(body.length > 0 && (body[0] & 4) !== 0)) return null;
            const flags = body[0];
            at = flagsLen + 2 * popcount32(flags & 3) + 2;
          } else {
            return null;
          }
          if (at > body.length) return null;
          return u16Take(new Ref<Bytes>(body.subarray(at)));
        };
        const mode = f(next);
        if (mode === null) continue;
        const fileType = mode & IFMT;
        if (!(fileType === IFDIR ? (size === 0n || endsWithText(this.name, "/")) && !isSymlink : (fileType === IFLNK) === isSymlink)) {
          found = false;
          break outer;
        }
      }
      for (const item of all2) {
        const fileType = item & IFMT;
        if (!(fileType === IFDIR ? (size === 0n || endsWithText(this.name, "/")) && !isSymlink : (fileType === IFLNK) === isSymlink)) {
          found = false;
          break outer;
        }
      }
    }
    if (!found) return false;
    if (!isSymlink) return true;
    let holds: boolean = true;
    for (;;) {
      const left = targets;
      if (left.length === 0) break;
      targets = subarray(left, 1);
      const item = left[0];
      if (!(target !== null && isSame(target, item))) {
        holds = false;
        break;
      }
    }
    return holds;
  }

  namesFile(this: Pinned<Header>): boolean {
    const last = lastPart(this.unicodeName() ?? this.name);
    return !(last.length === 0 || (last.length === 1 && last[0] === ch(".")) || isText(last, ".."));
  }

  addedByEncryption(this: Pinned<Header>): u64 {
    const x = this.record.flags & ANY_ENCRYPTION;
    let encryption: Encryption | null;
    if (x === ENCRYPTED && (this.record.method as u16) === AES) {
      const aes2: [Encryption, u16] | null = aes(this.extra);
      encryption = aes2 !== null ? copyEncryption(aes2[0]) : null;
    } else if (x === ENCRYPTED) {
      encryption = { kind: EncryptionKind.Traditional, check_: zeros(2) };
    } else {
      encryption = null;
    }
    if (encryption !== null) {
      const it = copyEncryption(encryption);
      return u64(encryptionHeaderLen(it) + encryptionCodeLen(it));
    }
    return 0n;
  }

  hasContentsWithoutFile(this: Pinned<Header>, size: u64, compressedSize: u64): boolean {
    const hasSlash = this.name.length > 0 && this.name[this.name.length - 1] === ch("/");
    // It would take another entry to be seen. yeka/zip encrypts what DEFLATE makes of nothing.
    const isNothing = (): boolean => {
      const added: u64 = this.addedByEncryption();
      if (hasSlash) return compressedSize <= maxU64(wrapU64(added + EMPTY_STREAM_LEN), u64(LOCAL_RECORD_LEN));
      if (hasSlash) unreachable();
      return compressedSize <= EMPTY_STREAM_LEN || compressedSize === added;
    };
    const isMarked = this.isMarkedAsDirectory(DOS_DIRECTORY | DOS_VOLUME_LABEL, this.isFromUnix() && this.hasMisplacedMode());
    const hasContents = compressedSize === 0n ? size !== 0n && !hasSlash : size !== 0n || this.record.crc32 !== 0 || !isNothing();
    return hasContents && (hasSlash || !this.namesFile() || isMarked || this.isFileToSome(size));
  }

  /** Whether it is none, but only to those who look at more than the name and the mode of Unix. */
  isFileToSome(this: Pinned<Header>, size: u64): boolean {
    switch (this.kind(size)) {
      case EntryKind.File:
        return false;
      case EntryKind.Directory:
        return !endsWithText(this.name, "/");
      default:
        return !this.isFromUnix();
    }
  }

  kind(this: Pinned<Header>, size: u64): EntryKind {
    const name: Bytes = this.unicodeName() ?? this.name;
    const isMarked = this.isMarkedAsDirectory(DOS_DIRECTORY, this.hasMisplacedMode());
    const hasBackslash = (): boolean => {
      if (!endsWithText(name, "\\")) return false;
      const hasSlashes = containsChar(name, ch("/"));
      const firstLen = (name: Bytes): usize => {
        let mayBeUtf8: boolean = true;
        const endsPart = ([len, byte]: [usize, u8]): boolean => {
          const part = name.subarray(0, len);
          const isHalf =
            byte === ch("\\") && hasSlashes && part.length >= 1 && part[part.length - 1] >= 129 && part[part.length - 1] <= 254;
          mayBeUtf8 = mayBeUtf8 && (!isHalf || isValidUtf8(part));
          return (byte === 47 || byte === 92) && (mayBeUtf8 || !isHalf);
        };
        return positionFrom(0, name.length, i => endsPart([i, name[i]])) ?? name.length;
      };
      let rest: Bytes | null = name;
      const next = (): [Bytes, u8 | null] | null => {
        const it = rest;
        let bytes: [Bytes, Bytes] | null;
        if (it !== null) {
          const at = firstLen(it);
          bytes = [it.subarray(0, at), it.subarray(at)];
        } else {
          bytes = null;
        }
        if (bytes === null) return null;
        const [part, behind] = bytes;
        rest = 1 <= behind.length ? behind.subarray(1) : null;
        return [part, behind.length > 0 ? behind[0] : null];
      };
      let sum: [Bytes, u8 | null] | null = null;
      for (let item = next(); item !== null; item = next()) sum = item;
      return sum !== null && isText(sum[0], "") && sum[1] === null;
    };
    if (endsWithText(name, "/") || (size === 0n && (isMarked || hasBackslash()))) return EntryKind.Directory;
    if (this.isSymlink(size)) return EntryKind.Symlink;
    // `zip` records the mode of the pipe that it read from.
    return EntryKind.File;
  }

  /** Some writers have the precise time in the local header only. */
  modified(this: Pinned<Header>, localExtra: Bytes): Modified {
    "use inline";
    return modified(new DosTime(this.record.time, this.record.date), [this.extra, localExtra]);
  }
}

function relative(name: Bytes): Bytes {
  for (;;) {
    if (!(
      (name.length >= 2 && name[0] === ch(".") && (name[1] === ch("/") || name[1] === ch("\\"))) ||
      (name.length >= 1 && (name[0] === ch("/") || name[0] === ch("\\")))
    ))
      break;
    const rest =
      name.length >= 2 && name[0] === ch(".") && (name[1] === ch("/") || name[1] === ch("\\"))
        ? name.subarray(2)
        : name.length >= 1 && (name[0] === ch("/") || name[0] === ch("\\"))
          ? name.subarray(1)
          : unreachable();
    name = rest;
  }
  return name;
}
