"use on demand";
import { Buf, bytesOf16 } from "../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../rust/bytes.ts";
import { holdsFor } from "../../rust/core.ts";
import { maxU64, minU64 } from "../../rust/integers.ts";
import { flattened, reverseBytes } from "../../rust/rare.ts";
import { pinned } from "../../rust/vec.ts";
import { ch, i64, int, u64, wrapU64 } from "dough";
import { contains, isValidUtf8, lastIndexOf } from "../bun-core/string/immutable.ts";
import { IFDIR, IFLNK, IFMT, IFREG } from "../bun-core/util.ts";
import { INIT_TABLE } from "../common/tables.ts";
import { Candidate, Standing, TAIL_LEN, endCheck } from "./end.ts";
import { type Problem, ProblemKind, ThrownErrorProblem } from "./error.ts";
import { ASI_UNIX, PKWARE_UNIX, SIGNPOST, START_LEN, UNICODE_PATH, extraFields, isSummary, writeKept, writeZip64 } from "./extra.ts";
import {
  AES,
  CENTRAL_RECORD_LEN,
  CentralRecord,
  DESCRIPTOR,
  DOS_DIRECTORY,
  Descriptor,
  Descriptor64,
  ENCRYPTED,
  END64_RECORD_LEN,
  END64_RECORD_SIGNATURE,
  END64_RECORD_START_LEN,
  END_RECORD_LEN,
  END_RECORD_SIGNATURE,
  End64Record,
  EndRecord,
  LOCATOR_LEN,
  LOCATOR_SIGNATURE,
  LocalRecord,
  Locator,
  METHOD_ZSTD,
  SEE_ZIP64_16,
  SEE_ZIP64_32,
  STORE,
  UNIX,
  UTF8,
  VERSION_DEFLATE,
  VERSION_ZSTD,
  ZIP64,
  narrow,
  needsZip64,
  recordAt,
} from "./format.ts";
import { EntryKind, type Header } from "./header.ts";
import { append } from "./index.ts";
import { type DosTime, writeExtra } from "./time.ts";

/** What says where the directory is. */
const enum Ending {
  Classic,
  /** With the Zip64 records in an extra field of the last header, for those who follow the last ones wherever they are. */
  Signposted,
  Zip64,
}

const FINISH_TABLE: Lasting<Ending[]> = [Ending.Classic, Ending.Signposted, Ending.Zip64];

function lenOf(bytes: Bytes, tooLong: Problem): u16 {
  "use inline";
  if (bytes.length > 0xffff) throw new ThrownErrorProblem(tooLong);
  return bytes.length;
}

function madeOnUnix(version: u16): u16 {
  return (UNIX << 8) | version;
}

/** What is known about an entry before its contents are. */
export class NewEntry implements Value {
  constructor(
    /** UTF-8, like the comment. */
    public name: Bytes,
    readonly comment: Bytes,
    readonly kind: EntryKind,
    readonly permissions: u32,
    readonly modified: DosTime,
    /** The same time in milliseconds since 1970, for an extra field that has it without the shortcomings of the other. */
    readonly modifiedPrecisely: i64 | null,
  ) {}

  /** For `Member.header`. */
  writeHeader(this: Pinned<NewEntry>, out: Pinned<Buf>): void {
    const extra = pinned(new Buf());
    const milliseconds = this.modifiedPrecisely;
    if (milliseconds !== null) writeExtra(extra, milliseconds);
    let fileType: u32;
    let dosAttributes: u32;
    switch (this.kind) {
      case EntryKind.File:
        fileType = IFREG;
        dosAttributes = 0;
        break;
      case EntryKind.Directory:
        fileType = IFDIR;
        dosAttributes = DOS_DIRECTORY;
        break;
      default:
        fileType = IFLNK;
        dosAttributes = 0;
        break;
    }
    new CentralRecord(
      /* madeBy */ madeOnUnix(VERSION_DEFLATE),
      /* versionNeeded */ VERSION_DEFLATE,
      /* flags */ UTF8,
      /* method */ STORE,
      this.modified.time,
      this.modified.date,
      /* crc32 */ 0,
      /* compressedSize */ 0,
      /* size */ 0,
      lenOf(this.name, { kind: ProblemKind.NameTooLong }),
      extra.length & 0xffff,
      lenOf(this.comment, { kind: ProblemKind.EntryCommentTooLong }),
      /* disk */ 0,
      /* internalAttributes */ 0,
      /* externalAttributes */ (((fileType | (this.permissions & 0xfff)) << 16) | dosAttributes) >>> 0,
      /* localOffset */ 0,
    ).write(out);
    const all: Lasting<Bytes[]> = [this.name, extra.bytes(), this.comment];
    for (const item of all) append(out, item);
  }
}

/** Where a reader that starts at the local header finds the sizes and the CRC-32. */
export const enum Sizes {
  InHeader,
  InDescriptor,
  InBoth,
}

/** For an entry whose compressed bytes are copied, and that has `flags` in either header. */
export function sizesOfCopy(flags: u16): Sizes {
  "use inline";
  // 6.1.6: with a descriptor, a password is checked against the time and not against the CRC-32.
  if ((flags & BOTH) === BOTH) return Sizes.InBoth;
  return Sizes.InHeader;
}

const BOTH: u16 = ENCRYPTED | DESCRIPTOR;

/** For an entry that stays where it is, and whose central header has `flags`. */
export function sizesOfExisting(flags: u16): Sizes {
  "use inline";
  if ((flags & DESCRIPTOR) === 0) return Sizes.InHeader;
  return Sizes.InDescriptor;
}

/** An entry on its way into an archive. */
export class Member implements Value {
  constructor(
    /** Of another archive, or of a `NewEntry`. The fields below go before what it says. */
    public header: Pinned<Header>,
    /** In the local header, these go before those of `header`. */
    readonly localExtra: Bytes,
    readonly method: u16,
    readonly crc32: u32,
    readonly size: u64,
    readonly compressedSize: u64,
    readonly sizes: Sizes,
    /** What neither size is going to exceed, if they are not final when the local header is written and that is known. */
    readonly sizeLimit: u64,
  ) {}

  flags(this: Pinned<Member>): u16 {
    "use inline";
    if (this.sizes === Sizes.InHeader) return this.header.record.flags & (~DESCRIPTOR & 0xffff);
    return this.header.record.flags | DESCRIPTOR;
  }

  versionNeeded(this: Pinned<Member>, hasZip64: boolean): u16 {
    "use inline";
    const least = this.method === METHOD_ZSTD ? VERSION_ZSTD : hasZip64 ? ZIP64 : 0;
    return atLeast(this.header.record.versionNeeded, least);
  }

  hasWideSizes(this: Pinned<Member>): boolean {
    "use inline";
    return needsZip64(maxU64(maxU64(this.size, this.compressedSize), this.sizeLimit));
  }

  newLocalExtra(this: Pinned<Member>, size: u64, compressedSize: u64): Buf {
    const extra = pinned(new Buf());
    // 4.5.3: both or none.
    const wide = (size: u64): u64 | null => (this.hasWideSizes() ? size : null);
    writeZip64(extra, [wide(size), wide(compressedSize), null]);
    const hasOneType = this.header.hasOneType(this.localExtra, this.size);
    // It has room for another target.
    const mayDiffer = !hasOneType || this.header.isSymlink(this.size);
    const isAtOdds = (id: u16): boolean => id === ASI_UNIX && mayDiffer;
    const hasTarget = this.header.linkTarget() !== null;
    const isCentral = (id: u16): boolean => id === PKWARE_UNIX && hasTarget;
    writeKept(extra, this.localExtra, id => isAtOdds(id) || isCentral(id));
    writeKept(extra, this.header.extra, id => {
      if (isSummary(id) || isAtOdds(id)) return true;
      const iterator = extraFields(this.localExtra);
      let found: boolean = false;
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        if (next[0] === id) {
          found = true;
          break;
        }
      }
      return found && !isCentral(id);
    });
    return extra.moved();
  }

  /** It is as long for any sizes within `sizeLimit`. */
  writeLocalHeader(this: Pinned<Member>, out: Pinned<Buf>): void {
    let crc32: u32;
    let size: u64;
    let compressedSize: u64;
    if (this.sizes === Sizes.InDescriptor) {
      crc32 = 0;
      size = 0n;
      compressedSize = 0n;
    } else {
      crc32 = this.crc32;
      size = this.size;
      compressedSize = this.compressedSize;
    }
    const isWide = this.hasWideSizes();
    const extra = pinned(this.newLocalExtra(size, compressedSize));
    const narrow = (size: u64): u32 => {
      if (isWide) return SEE_ZIP64_32;
      return int(size & 0xffffffffn);
    };
    const record = this.header.record;
    new LocalRecord(
      this.versionNeeded(isWide),
      this.flags(),
      this.method,
      record.time,
      record.date,
      crc32,
      narrow(compressedSize),
      narrow(size),
      record.nameLen,
      lenOf(extra.bytes(), { kind: ProblemKind.ExtraTooLong }),
    ).write(out);
    append(out, this.header.name);
    append(out, extra.bytes());
  }

  /** What follows the compressed bytes, if anything. */
  writeDescriptor(this: Pinned<Member>, out: Pinned<Buf>): void {
    const { crc32, size, compressedSize } = this;
    if (this.sizes === Sizes.InHeader) return;
    if (this.hasWideSizes()) {
      // Also if the local header could not tell, like Go and Java.
      new Descriptor64(crc32, compressedSize, size).write(out);
      return;
    }
    new Descriptor(crc32, int(compressedSize & 0xffffffffn), int(size & 0xffffffffn)).write(out);
  }
}

/** The low byte is the version. */
function atLeast(field: u16, version: u16): u16 {
  "use inline";
  return (field & 65280) | Math.max(field & 255, version & 255);
}

/** See `Standing`. */
function isObjectionable(header: Pinned<Header>): boolean {
  const isControl = (byte: u8): boolean => byte < ch(" ") && !(byte === 9 || byte === 10 || byte === 13);
  const isText = (it: Bytes): boolean => !it.some(x => isControl(x)) && isValidUtf8(it);
  return header.record.method === AES || ((header.record.flags & UTF8) !== 0 && !(isText(header.name) && isText(header.comment)));
}

/** In a tenth of the code that the method takes. */
function rotateRight(bytes: Bytes, by: usize): void {
  "use inline";
  if (by !== 0) {
    reverseBytes(bytes);
    const moved = bytes.subarray(0, by);
    const rest = bytes.subarray(by);
    reverseBytes(moved);
    reverseBytes(rest);
  }
}

const ZIP64_RECORDS_LEN: usize = END64_RECORD_LEN + LOCATOR_LEN;

/** One byte more, or the locator would be where everybody looks. */
const SIGNPOST_LEN: usize = START_LEN + ZIP64_RECORDS_LEN + 1;

class LastHeader implements Value {
  constructor(
    readonly start: usize,
    readonly extraLen: u16,
    readonly commentStart: usize,
    /** Of its local header, by libzip: the extra fields, and a name for which there is another one. */
    readonly uncountedLen: usize,
  ) {}

  static default(): LastHeader {
    return new LastHeader(/* start */ 0, /* extraLen */ 0, /* commentStart */ 0, /* uncountedLen */ 0);
  }
}

/** The central directory in the making. */
export class Directory implements Value {
  constructor(
    readonly bytes: Inline<Pinned<Buf>>,
    /** Without what `finish()` added. */
    public len: usize,
    /** What `finish()` put in front. */
    public padding: usize,
    public isSignposted: boolean,
    public last: LastHeader,
    public hasEntryAtStart: boolean,
    public hasKeptEntries: boolean,
    public isObjectionable: boolean,
    public count: u64,
  ) {}

  moved(): Directory {
    return new Directory(
      this.bytes.moved(),
      this.len,
      this.padding,
      this.isSignposted,
      this.last,
      this.hasEntryAtStart,
      this.hasKeptEntries,
      this.isObjectionable,
      this.count,
    );
  }

  swapWith(this: Pinned<Directory>, other: Pinned<Directory>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  become(this: Pinned<Directory>, other: Directory): void {
    this.bytes.become(other.bytes);
    this.len = other.len;
    this.padding = other.padding;
    this.isSignposted = other.isSignposted;
    this.last = other.last;
    this.hasEntryAtStart = other.hasEntryAtStart;
    this.hasKeptEntries = other.hasKeptEntries;
    this.isObjectionable = other.isObjectionable;
    this.count = other.count;
  }

  static default(): Pinned<Directory> {
    "use inline";
    return new Directory(
      /* bytes */ new Buf(),
      /* len */ 0,
      /* padding */ 0,
      /* isSignposted */ false,
      LastHeader.default(),
      /* hasEntryAtStart */ false,
      /* hasKeptEntries */ false,
      /* isObjectionable */ false,
      /* count */ 0n,
    );
  }

  add(this: Pinned<Directory>, member: Pinned<Member>, localOffset: u64): void {
    const value = member.size;
    const x = needsZip64(value) ? value : null;
    const compressedSize = member.compressedSize;
    const x2 = needsZip64(compressedSize) ? compressedSize : null;
    const x3 = needsZip64(localOffset) ? localOffset : null;
    const extra = pinned(new Buf());
    writeZip64(extra, [x, x2, x3]);
    const versionNeeded = member.versionNeeded(extra.length !== 0 || member.hasWideSizes());
    const hasOneType = member.header.hasOneType(NOTHING, member.size);
    const isSymlink = member.header.kind(member.size) === EntryKind.Symlink;
    writeKept(extra, member.header.extra, id => id === ASI_UNIX && (!hasOneType || isSymlink));
    const { record, name, comment } = member.header;
    const extraLen = lenOf(extra.bytes(), { kind: ProblemKind.ExtraTooLong });
    const x4 = hasOneType || isSymlink;
    const record2 = pinned(
      new CentralRecord(
        atLeast(record.madeBy, versionNeeded),
        versionNeeded,
        member.flags(),
        member.method,
        record.time,
        record.date,
        member.crc32,
        narrow(member.compressedSize),
        narrow(member.size),
        record.nameLen,
        extraLen,
        record.commentLen,
        /* disk */ 0,
        record.internalAttributes,
        x4 ? record.externalAttributes : ((member.header.unixMode() << 16) | (record.externalAttributes & ~(IFMT << 16))) >>> 0,
        narrow(localOffset),
      ),
    );
    const iterator = extraFields(extra.bytes());
    let found: boolean = false;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (next[0] === UNICODE_PATH) {
        found = true;
        break;
      }
    }
    const uncountedLen = pinned(member.newLocalExtra(0n, 0n)).length + (found ? name.length : 0);
    const len = CENTRAL_RECORD_LEN + name.length + extra.length + comment.length;
    this.reopen();
    this.bytes.reserve(len);
    record2.write(this.bytes);
    const all: Lasting<Bytes[]> = [name, extra.bytes(), comment];
    for (const part of all) this.bytes.add(part);
    this.last = new LastHeader(/* start */ this.len, record2.extraLen, this.bytes.length - comment.length, uncountedLen);
    this.len = this.bytes.length;
    this.count = wrapU64(this.count + 1n);
    this.hasEntryAtStart ||= localOffset === 0n;
    const more = isObjectionable(member.header);
    this.isObjectionable ||= more;
  }

  /** An entry whose local header somebody else may have written. */
  keep(this: Pinned<Directory>, member: Pinned<Member>, localOffset: u64): void {
    "use inline";
    this.hasKeptEntries = true;
    this.add(member, localOffset);
  }

  static checkComment(comment: Bytes): u16 {
    return lenOf(comment, { kind: ProblemKind.CommentTooLong });
  }

  /** The rest of the archive, which goes to `offset`, behind `inFront` as far as that is known. More entries can take its place. */
  finish(this: Pinned<Directory>, offset: u64, inFront: Bytes, comment: Bytes): Bytes {
    // Contents can add up to the end of another archive, and so can an offset. Nobody looks so far back.
    const all: Lasting<usize[]> = [0, TAIL_LEN, 2 * TAIL_LEN];
    for (const padding of all) {
      for (const ending of FINISH_TABLE) {
        this.reopen();
        let result: true | ThrownErrorProblem;
        try {
          this.writeEnd(ending, wrapU64(offset + u64(padding)), inFront, comment);
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownErrorProblem)) throw e;
          result = e;
        }
        if (!(result instanceof ThrownErrorProblem && result.error.kind === ProblemKind.AmbiguousEnd)) {
          if (result instanceof ThrownErrorProblem) {
            const problem = result.error;
            throw new ThrownErrorProblem(problem);
          }
          this.bytes.reserve(padding);
          for (let i = 0; i < padding; i++) this.bytes.push(0);
          rotateRight(this.bytes.bytes(), padding);
          this.padding = padding;
          return this.bytes.bytes();
        }
      }
      inFront = NOTHING;
    }
    throw new ThrownErrorProblem({ kind: ProblemKind.AmbiguousEnd });
  }

  reopen(this: Pinned<Directory>): void {
    const old = this.padding;
    this.padding = 0;
    this.bytes.cut(0, old);
    const oldIsSignposted = this.isSignposted;
    this.isSignposted = false;
    if (oldIsSignposted) {
      const at = this.last.commentStart;
      this.bytes.cut(at, at + SIGNPOST_LEN);
      this.setLastExtraLen(this.last.extraLen);
    }
    this.bytes.truncate(this.len);
  }

  setLastExtraLen(this: Pinned<Directory>, len: u16): void {
    "use inline";
    const at = this.last.start + FIELD_AT;
    const field = this.bytes.room.subarray(at, this.bytes.length);
    field.set(bytesOf16(len));
  }

  /** For a directory at `offset`. They go to the end, and are going to be `at` bytes into it. */
  writeZip64Records(this: Pinned<Directory>, offset: u64, at: usize): void {
    new End64Record(
      /* restLen */ u64(END64_RECORD_LEN - END64_RECORD_START_LEN),
      /* madeBy */ madeOnUnix(ZIP64),
      /* versionNeeded */ ZIP64,
      /* disk */ 0,
      /* directoryDisk */ 0,
      this.count,
      this.count,
      /* directoryLen */ u64(at),
      offset,
    ).write(this.bytes);
    new Locator(0, wrapU64(offset + u64(at)), 1).write(this.bytes);
  }

  /** Returns where the Zip64 records are. */
  writeSignpost(this: Pinned<Directory>, offset: u64): usize {
    const last = this.last;
    // 4.4.12: Java insists on this limit.
    if (this.count === 0n || this.len - last.start + SIGNPOST_LEN > 0xffff) {
      throw new ThrownErrorProblem({ kind: ProblemKind.AmbiguousEnd });
    }
    const bodyLen = SIGNPOST_LEN - START_LEN;
    const recordsAt = last.commentStart + START_LEN;
    append(this.bytes, flattened([bytesOf16(SIGNPOST), bytesOf16(bodyLen)]));
    this.writeZip64Records(offset, recordsAt);
    append(this.bytes, INIT_TABLE);
    const at = last.commentStart;
    rotateRight(this.bytes.room.subarray(at, this.bytes.length), SIGNPOST_LEN);
    this.setLastExtraLen((last.extraLen + SIGNPOST_LEN) & 0xffff);
    this.isSignposted = true;
    return recordsAt;
  }

  writeEnd(this: Pinned<Directory>, ending: Ending, offset: u64, inFront: Bytes, comment: Bytes): void {
    const commentLen = Directory.checkComment(comment);
    let recordsAt: usize | null;
    switch (ending) {
      case Ending.Classic:
        recordsAt = null;
        break;
      case Ending.Signposted:
        recordsAt = this.writeSignpost(offset);
        break;
      default:
        this.writeZip64Records(offset, this.len);
        recordsAt = this.len;
        break;
    }
    const { bytes, count } = this;
    const endAt = bytes.length;
    let countOnDisk: u16;
    let directoryLen: u32;
    if (ending === Ending.Zip64) {
      // Some only look for the other record if they have to. BusyBox makes do with the offset.
      countOnDisk = SEE_ZIP64_16;
      directoryLen = SEE_ZIP64_32;
    } else {
      if (count >= u64(SEE_ZIP64_16) || needsZip64(maxU64(offset, u64(endAt)))) {
        throw new ThrownErrorProblem({ kind: ProblemKind.AmbiguousEnd });
      }
      countOnDisk = int(count & 0xffffn);
      directoryLen = endAt >>> 0;
    }
    new EndRecord(/* disk */ 0, /* directoryDisk */ 0, countOnDisk, countOnDisk, directoryLen, narrow(offset), commentLen).write(bytes);
    const hasClassic = (it: Bytes): boolean => contains(it, END_RECORD_SIGNATURE);
    const hasZip64 = (it: Bytes): boolean => contains(it, END64_RECORD_SIGNATURE) || contains(it, LOCATOR_SIGNATURE);
    const numbersAt = endAt + 4;
    const numbers = bytes.room.subarray(numbersAt, bytes.length);
    if (hasClassic(numbers) || hasZip64(numbers)) throw new ThrownErrorProblem({ kind: ProblemKind.AmbiguousEnd });
    append(bytes, comment);
    const size = wrapU64(offset + u64(bytes.length));
    const behind = bytes.room.subarray(numbersAt, bytes.length);
    const start = wrapU64(offset + u64(numbersAt));
    const fieldsLen = END_RECORD_LEN - 4;
    let searched: usize = Math.max(behind.length - fieldsLen, 0);
    const next = (): Pinned<Candidate> | null => {
      if (searched > behind.length) return null;
      const lastIndex = lastIndexOf(behind.subarray(0, searched), END_RECORD_SIGNATURE);
      if (lastIndex === null) return null;
      searched = lastIndex;
      const locatorAt: usize | null = searched >= LOCATOR_LEN ? searched - LOCATOR_LEN : null;
      const record = recordAt<EndRecord, typeof EndRecord>(behind, searched, EndRecord);
      if (record === null) return null;
      return new Candidate(
        wrapU64(start + u64(searched)),
        record,
        locatorAt !== null ? recordAt<Locator, typeof Locator>(behind, locatorAt, Locator) : null,
      );
    };
    let found: boolean = false;
    for (let item = next(); item !== null; item = next()) {
      if (item.leadsSomewhere(size)) {
        found = true;
        break;
      }
    }
    if (found || hasZip64(behind)) throw new ThrownErrorProblem({ kind: ProblemKind.EndInComment });
    const searchStart = Math.max(this.len - TAIL_LEN, 0);
    const rest = bytes.room.subarray(searchStart, bytes.length);
    const restSearched = rest.subarray(0, endAt - searchStart);
    const lookbehind = int(minU64(offset, u64(TAIL_LEN - (this.len - searchStart))));
    const inFront2 = inFront.subarray(Math.max(inFront.length - lookbehind, 0));
    const last = (signature: Bytes): usize | null => lastIndexOf(restSearched, signature);
    const hasLastWord =
      recordsAt !== null
        ? holdsFor(recordsAt - searchStart, at => last(END64_RECORD_SIGNATURE) === at && last(LOCATOR_SIGNATURE) === at + END64_RECORD_LEN)
        : !hasZip64(restSearched) && !hasZip64(inFront2);
    if (!hasLastWord) throw new ThrownErrorProblem({ kind: ProblemKind.AmbiguousEnd });
    // An archive in an entry has such a record too.
    if (hasClassic(restSearched) || hasClassic(inFront2)) {
      const known = pinned(new Buf());
      known.reserveExactly(inFront2.length + rest.length);
      known.add(inFront2);
      known.add(rest);
      // Another directory takes up so much.
      const spansMost = this.hasEntryAtStart && !this.hasKeptEntries && this.last.uncountedLen < CENTRAL_RECORD_LEN;
      // PclZip searches from the front if there is a comment.
      const standing = spansMost && !this.isObjectionable && comment.length === 0 ? Standing.Preferred : Standing.Doubtful;
      endCheck(wrapU64(size - u64(known.length)), known.bytes(), standing);
    }
  }

  memoryCost(this: Pinned<Directory>): usize {
    return this.bytes.room.length;
  }
}

/** How much of what is in front of the directory matters to `finish`. */
export const DIRECTORY_LOOKBEHIND: usize = TAIL_LEN;

const FIELD_AT: usize = 30;
