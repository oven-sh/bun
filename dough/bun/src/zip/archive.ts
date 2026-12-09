"use on demand";
import { Buf, chunkBy, orderOfBytes, stripPrefixBytes, twoBytes, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, endsWithText, isSame, kept, startsWith } from "../../rust/bytes.ts";
import { Ref, caught, failureOf, orNull, orderOf, unreachable } from "../../rust/core.ts";
import { isAsciiCode, orderOfOptions } from "../../rust/formatting.ts";
import { minU64, nextMultipleOfU64, saturatingAddU64, saturatingMulU64, saturatingSubU64, usizeOf } from "../../rust/integers.ts";
import { ThrownUsize, allFrom } from "../../rust/lists.ts";
import { Pulled, Vec, chunkByList, isSameList, pinned, searchBy } from "../../rust/vec.ts";
import { bitOf, ch, int, subarray, u64, wrapU64 } from "dough";
import type { InputView } from "../archive/input.ts";
import { indexOf, isValidUtf8 } from "../bun-core/string/immutable.ts";
import { DynamicBitSet } from "../collections/bit-set.ts";
import { trySortSliceUnstableBy } from "../collections/index-sort.ts";
import { cowDeref_U8s } from "../model/alloc/borrow.ts";
import { takeFirstMut_MutArchivePlace } from "../model/core/slice.ts";
import { crc32 as highwayChecksumsCrc32 } from "../model/highway/checksums.ts";
import { sizeLimit } from "./compress.ts";
import { Contents } from "./contents.ts";
import { type End, EndTail, Standing, countLeast, countMatches, find, has } from "./end.ts";
import { type Problem, ProblemKind, ThrownErrorProblem, ThrownZipErrorError, ZipErrorError, problemOf } from "./error.ts";
import {
  ExtraWideBoolBool,
  PKWARE_UNIX,
  UNICODE_PATH,
  UNICODE_PATH_VERSION,
  UnicodePath,
  ZIP64,
  type Zip64,
  aes,
  extraFields,
  hasOneAesField as extraHasOneAesField,
  hasOneName,
  marksAsUtf8,
  readZip64,
  writeTimesAndOwners,
  zip64 as zipExtraZip64,
} from "./extra.ts";
import {
  AES,
  ANY_ENCRYPTION,
  CENTRAL_RECORD_LEN,
  CENTRAL_RECORD_SIGNATURE,
  type CentralRecord,
  DESCRIPTOR,
  DESCRIPTOR_SIGNATURE,
  DIGITAL_SIGNATURE,
  EMPTY_STREAM_LEN,
  ENCRYPTED,
  LOCAL_RECORD_LEN,
  LOCAL_RECORD_SIGNATURE,
  LocalRecord,
  METHOD_DEFLATE,
  PATCH_DATA,
  SEE_ZIP64_16,
  SEE_ZIP64_32,
  STORE,
  UTF8,
  WRAP,
  recordAt,
  takeBytes,
  u16Take,
  u32Take,
  u8Take,
} from "./format.ts";
import { EntryKind, Header } from "./header.ts";
import { append } from "./index.ts";
import { type AnySource, readAt, withAny, withAny_InputViewUnitFn } from "./source.ts";
import { lacksEncoding, lastPart, mayStandFor } from "./text.ts";
import type { Modified } from "./time.ts";
import type { Encryption } from "./cipher.ts";
import { EncryptionKind, copyEncryption, encryptionCodeLen, encryptionHeaderLen } from "../ahead.ts";

/** No stream starts like that. A descriptor need not have its signature. */
const NO_STREAM: [Bytes, Bytes, Bytes, Bytes] = [DESCRIPTOR_SIGNATURE, LOCAL_RECORD_SIGNATURE, CENTRAL_RECORD_SIGNATURE, zeros(4)];

const READ_LOCAL_TABLE: Lasting<Bytes[]> = [NO_STREAM[0], NO_STREAM[1], NO_STREAM[2], NO_STREAM[3]];

/** What became of the header that is in front of the data. */
const enum LocalKind {
  Unread,
  Found,
  /** The entry can be listed, and that is all. */
  Refused,
  /** The directory has the same header once more. */
  Repeated,
}
type Local =
  | { readonly kind: LocalKind.Unread }
  | {
      readonly kind: LocalKind.Found;
      readonly flags: u16;
      readonly crc32: u32;
      readonly dataOffset: u64;
      readonly extraAt: usize;
      readonly extraLen: u16;
      readonly nameLens: [u16, u16];
      readonly hasOneType: boolean;
      readonly hidesContents: boolean;
      readonly hasOneAesField: boolean;
      readonly timeHighByte: u8;
    }
  | { readonly kind: LocalKind.Refused; readonly value: Problem }
  | { readonly kind: LocalKind.Repeated };

export class Place implements Value {
  constructor(
    public headerAt: usize,
    public compressedSize: u64,
    public size: u64,
    public localOffset: u64,
    /** Where the next thing in the input starts. */
    public bound: u64,
    public local: Local,
  ) {}

  header(this: Pinned<Place>, directory: Bytes): Pinned<Header> {
    "use inline";
    return Header.take(new Ref<Bytes>(this.headerAt <= directory.length ? directory.subarray(this.headerAt) : NOTHING));
  }

  /** Whether the size can be what is left of it in 32 bits. */
  mayBeLonger(this: Pinned<Place>, header: Pinned<Header>): boolean {
    const maxRatio = header.record.method === STORE ? 1n : header.record.method === METHOD_DEFLATE ? 0x408n : 0n;
    return header.record.size !== SEE_ZIP64_32 && saturatingMulU64(this.compressedSize, maxRatio) >= wrapU64(this.size + WRAP);
  }

  /** Whether that is the only way to make sense of the compressed size. */
  mustBeLonger(this: Pinned<Place>, header: Pinned<Header>): boolean {
    const wasCut = this.compressedSize >= WRAP && header.record.compressedSize !== SEE_ZIP64_32;
    const most: u64 = header.record.method === STORE ? this.size : wasCut ? sizeLimit(this.size) : wrapU64(MAX_GROWTH * this.size);
    return most < this.compressedSize && this.mayBeLonger(header);
  }

  /** `headerLen` is that of the local header, or less. */
  checkExtent(this: Pinned<Place>, headerLen: usize, inputLen: u64): void {
    "use inline";
    const end = wrapU64(wrapU64(this.localOffset + u64(headerLen)) + this.compressedSize);
    if (end > inputLen) throw new ThrownErrorProblem({ kind: ProblemKind.OutOfBounds });
    if (end > this.bound) throw new ThrownErrorProblem({ kind: ProblemKind.Overlap });
  }
}

/** A stream that is flushed after each byte takes less. */
const MAX_GROWTH: u64 = 16n;

class DecodedNames implements Value {
  constructor(
    readonly text: Inline<Pinned<Buf>>,
    /** With the `headerAt` of each, in order. */
    readonly ends: Inline<Pinned<Vec<[usize, usize]>>>,
  ) {}

  moved(): DecodedNames {
    return new DecodedNames(this.text.moved(), this.ends.moved());
  }

  static default(): Pinned<DecodedNames> {
    "use inline";
    return new DecodedNames(new Buf(), new Vec<[usize, usize]>());
  }

  header(this: Pinned<DecodedNames>, place: Pinned<Place>, directory: Bytes): Pinned<Header> {
    const found = searchBy(this.ends.all(), x => {
      return orderOf(x[0], place.headerAt);
    });
    const result = found instanceof ThrownUsize ? null : found;
    let decodedName: Bytes | null;
    if (result !== null) {
      const f = (at: usize): Bytes | null => {
        const before: Lasting<[usize, usize][]> = subarray(this.ends.room, 0, at);
        const rest: Lasting<[usize, usize][]> = subarray(this.ends.room, at, this.ends.length);
        const start = before.length > 0 ? before[before.length - 1][1] : 0;
        if (!(rest.length > 0)) return null;
        const to = rest[0][1];
        return start <= to && to <= this.text.length ? this.text.room.subarray(start, to) : null;
      };
      decodedName = f(result);
    } else {
      decodedName = null;
    }
    const base = place.header(directory);
    return new Header(base.record, base.name, base.extra, base.comment, decodedName);
  }
}

export class Archive {
  constructor(
    readonly directory: Inline<Pinned<Buf>>,
    readonly directoryOffset: u64,
    readonly localExtras: Inline<Pinned<Buf>>,
    readonly decoded: Inline<Pinned<DecodedNames>>,
    readonly comment: Inline<Pinned<Buf>>,
    readonly places: Inline<Pinned<Vec<Pinned<Place>>>>,
    readonly isEmbedded: boolean,
    readonly namesOtherDisks: boolean,
  ) {}

  /** Reads the central directory, and none of the local headers. */
  static open(source: InputView): Archive {
    return withAny(source, archiveRead);
  }

  /** The first step of `open`, for what has just been written from start to end. */
  static checkEnd(source: InputView): void {
    withAny_InputViewUnitFn(source, source2 => {
      const buffer = pinned(new Buf());
      const tail = EndTail.read(source2, buffer);
      find(source2, tail, Standing.Preferred).checkForWriting();
    });
  }

  /** Reads the local headers of the entries whose index is `wanted`. */
  locate(source: InputView, wanted: (a: usize) => boolean): void {
    "use inline";
    withAny_InputViewUnitFn(source, source2 => {
      this.readLocals(source2, wanted);
    });
  }

  /** For the names that the archive does not have in Unicode. Once, and before `locate`. */
  decodeNames(decode: (a: Bytes, b: Pinned<Buf>) => void): void {
    const { text, ends } = this.decoded;
    for (const place of this.places.all()) {
      let header: Pinned<Header>;
      try {
        header = place.header(this.directory.bytes());
      } catch (e) {
        if (!(e instanceof ThrownErrorProblem)) throw e;
        throw new ThrownZipErrorError(ZipErrorError.from(e.error));
      }
      if (header.lacksEncodingOf(header.name) && header.unicodePath() === null && !marksAsUtf8(header.extra, header.name)) {
        try {
          decode(header.name, text);
        } catch (e) {
          if (!(e instanceof ThrownErrorProblem)) throw e;
          throw new ThrownZipErrorError(ofEntry(e.error, header));
        }
        try {
          ends.reserve(1);
        } catch (e) {
          if (!(e instanceof ThrownErrorProblem)) throw e;
          throw new ThrownZipErrorError(ZipErrorError.from(e.error));
        }
        ends.push([place.headerAt, text.length]);
      }
    }
  }

  readLocals(source: AnySource, wanted: (a: usize) => boolean): void {
    const self = this;
    const guessedEnd = (place: Pinned<Place>): u64 => minU64(place.bound, wrapU64(place.localOffset + GUESSED_LEN));
    const most = self.places.length;
    const all = self.places.all();
    const sorted = pinned(
      byOffset(
        new Pulled<Pinned<Place>>(
          [],
          (function* (): Generator<Pinned<Place>> {
            for (let item = 0; item < all.length; item++) {
              const place = all[item];
              const place2 = place.local.kind === LocalKind.Unread && wanted(item) ? place : null;
              if (place2 === null) continue;
              yield place2;
            }
          })(),
        ),
        most,
      ),
    );
    const buffer = pinned(new Buf());
    let rest = sorted.all();
    while (rest.length > 0) {
      const first = rest[0];
      const start = first.localOffset;
      let end = first.localOffset;
      const isNear = (place: Pinned<Place>): boolean => {
        const isNear2 = wrapU64(place.localOffset - end) <= MAX_GAP && wrapU64(guessedEnd(place) - start) <= MAX_WINDOW;
        if (isNear2) end = guessedEnd(place);
        return isNear2;
      };
      let count = 0;
      for (const item of rest) {
        if (!isNear(item)) break;
        count++;
      }
      const window = readAt(source, start, usizeOf(wrapU64(end - start)), buffer);
      const ref = new Ref<Lasting<Pinned<Place>[]>>(rest);
      const result = takeFirstMut_MutArchivePlace(ref, count);
      rest = ref.value;
      const places: Lasting<Pinned<Place>[]> = result !== null ? result : [];
      for (const place of places) {
        const bytes = window.subarray(usizeOf(wrapU64(place.localOffset - start)));
        let header: Pinned<Header>;
        try {
          header = self.decoded.header(place, self.directory.bytes());
        } catch (e) {
          if (!(e instanceof ThrownErrorProblem)) throw e;
          throw new ThrownZipErrorError(ZipErrorError.from(e.error));
        }
        place.local = readLocal(source, bytes, place, header, self.localExtras);
      }
    }
    try {
      self.refuseNamesOfOthers();
    } catch (e) {
      if (!(e instanceof ThrownErrorProblem)) throw e;
      throw new ThrownZipErrorError(ZipErrorError.from(e.error));
    }
  }

  /** To those who go by the local headers, a file must replace the same files as to the others. */
  refuseNamesOfOthers(): void {
    "use noinline";
    const isRespelled = (it: Pinned<Place>): boolean => {
      const local = it.local;
      if (local.kind === LocalKind.Found) {
        const nameLens = local.nameLens;
        if (!(nameLens[0] === 0 && nameLens[1] === 0)) return true;
      }
      return false;
    };
    if (!this.places.all().some(x => isRespelled(x))) return;
    const spellings = pinned(new Vec<[[boolean, Bytes], u64, Bytes, [Bytes, Bytes], usize | null]>());
    const isRefused = pinned(DynamicBitSet.initEmpty(this.places.length));
    const counts = (it: Pinned<Entry>): boolean => it.localFlags() !== null && it.kind() !== EntryKind.Directory;
    const places = this.places.all();
    let count = 0;
    for (const place of places) {
      const entry = this.entryAt(place);
      if (entry === null) continue;
      const i = count++;
      if (!counts(entry)) continue;
      const name = entry.header.name;
      const spelled = entry.localNames[0];
      const path = entry.localNames[1];
      const spelled2 = spelled.length === 0 ? name : spelled;
      const centralPath = entry.header.unicodePath() ?? NOTHING;
      const bytes3: [[boolean, Bytes], [boolean, Bytes], [boolean, Bytes]] = [
        [true, spelled2],
        [true, path],
        [true, centralPath],
      ];
      const bytess: Lasting<[boolean, Bytes][]> = [bytes3[0], bytes3[1], bytes3[2]];
      const bytess2: Lasting<[boolean, Bytes][]> = [[false, name]];
      const at = entry.place.localOffset;
      const index: usize | null = isRespelled(entry.place) ? i : null;
      spellings.reserve(4);
      for (const item of [bytes3[0], bytes3[1], bytes3[2]] as const) spellings.push([item, at, name, [spelled2, path], index]);
      for (const item of bytess2) spellings.push([item, at, name, [spelled2, path], index]);
    }
    spellings.retain(it => it[0][1].length !== 0);
    trySortSliceUnstableBy(
      spellings.all(),
      (
        a: [[boolean, Bytes], u64, Bytes, [Bytes, Bytes], usize | null],
        b: [[boolean, Bytes], u64, Bytes, [Bytes, Bytes], usize | null],
      ): int => {
        const bytes = a[0];
        const bytes2 = b[0];
        const x = bytes[0];
        const x2 = bytes2[0];
        const x3 = a[1];
        const x4 = b[1];
        const bytes3 = a[3];
        const bytes4 = b[3];
        return (
          bitOf(x) - bitOf(x2) ||
          orderOfBytes(bytes[1], bytes2[1]) ||
          orderOf(x3, x4) ||
          orderOfBytes(a[2], b[2]) ||
          orderOfBytes(bytes3[0], bytes4[0]) ||
          orderOfBytes(bytes3[1], bytes4[1]) ||
          orderOfOptions(a[4], b[4], (x, y) => orderOf(x, y))
        );
      },
    );
    const slashed = ([all, namesAll]: [Bytes, Bytes]): [Bytes, Bytes] => {
      const buf = pinned(new Buf());
      buf.reserve(all.length);
      for (const item of all) buf.push(item === ch("\\") ? ch("/") : item);
      const buf2 = pinned(new Buf());
      buf2.reserve(namesAll.length);
      for (const item of namesAll) buf2.push(item === ch("\\") ? ch("/") : item);
      return [buf.bytes(), buf2.bytes()];
    };
    const bytess = chunkByList(
      spellings.all(),
      (
        a: [[boolean, Bytes], u64, Bytes, [Bytes, Bytes], usize | null],
        b: [[boolean, Bytes], u64, Bytes, [Bytes, Bytes], usize | null],
      ): boolean => {
        const bytes = a[0];
        const bytes2 = b[0];
        return bytes[0] === bytes2[0] && isSame(bytes[1], bytes2[1]);
      },
    );
    for (const same of bytess) {
      const count = Math.max(same.length + 1 - 2, 0);
      const areOne = allFrom(0, count, i => {
        const to = i + 2;
        const a = same[i];
        const b = same[i + 1];
        const parts = slashed(a[3]);
        const bytess: Lasting<Bytes[]> = [parts[0], parts[1]];
        const parts2 = slashed(b[3]);
        const bytess2: Lasting<Bytes[]> = [parts2[0], parts2[1]];
        return allFrom(0, 2, i2 => {
          const left = bytess[i2];
          const left2 = bytess2[i2];
          const count = left.length;
          return count === left2.length && allFrom(0, count, i3 => left[i3] === left2[i3]);
        });
      });
      let isTaken: boolean = false;
      for (const item of same) {
        const isLocal = item[0][0];
        const [, , name, , index] = item;
        isTaken ||= same.length > 0 && !isSame(same[0][2], name);
        if (index !== null && (isLocal ? isTaken : !areOne)) isRefused.set(index);
      }
    }
    const places2 = this.places.all();
    for (let item = 0; item < places2.length; item++) {
      const place = places2[item];
      if (!isRefused.isSet(item)) continue;
      place.local = { kind: LocalKind.Refused, value: { kind: ProblemKind.SharedPath } } as Local;
    }
  }

  entryCount(): usize {
    return this.places.length;
  }

  entryAt(place: Pinned<Place>): Pinned<Entry> | null {
    const local = place.local;
    let localExtra: Bytes;
    let localNames: [Bytes, Bytes];
    if (local.kind === LocalKind.Found) {
      const { extraAt, extraLen } = local;
      const nameLen = local.nameLens[0];
      const pathLen = local.nameLens[1];
      if (extraAt > this.localExtras.length) return null;
      let kept = this.localExtras.room.subarray(extraAt, this.localExtras.length);
      const take = (len: u16): Bytes | null => {
        const ref = new Ref<Bytes>(kept);
        const result = takeBytes(ref, len);
        kept = ref.value;
        return result;
      };
      const bytes = take(extraLen);
      if (bytes === null) return null;
      const bytes2 = take(nameLen);
      if (bytes2 === null) return null;
      const bytes3 = take(pathLen);
      if (bytes3 === null) return null;
      localExtra = bytes;
      localNames = [bytes2, bytes3];
    } else {
      const bytes: [Bytes, [Bytes, Bytes]] = [NOTHING, [NOTHING, NOTHING]];
      localExtra = bytes[0];
      localNames = bytes[1];
    }
    const header: Pinned<Header> | null = orNull(() => this.decoded.header(place, this.directory.bytes()), ThrownErrorProblem);
    if (header === null) return null;
    return new Entry(header, localExtra, [localNames[0], localNames[1]], place);
  }

  entry(index: usize): Pinned<Entry> | null {
    "use inline";
    if (index >= this.places.length) return null;
    return this.entryAt(this.places.room[index]);
  }

  /** As it is stored, see `decode_comment`. */
  getComment(): Bytes {
    return this.comment.bytes();
  }

  /** From where on the input can be overwritten with more entries, unless the directory is in front of some or lacks their sizes. */
  appendOffset(): u64 | null {
    const isNoted = (size: u64, narrow: u32): boolean => size < WRAP || narrow === SEE_ZIP64_32;
    const canStay = (given: Pinned<Entry>): boolean => {
      const { place, header } = given;
      return (
        place.localOffset < this.directoryOffset &&
        isNoted(place.size, header.record.size) &&
        isNoted(place.compressedSize, header.record.compressedSize)
      );
    };
    const found = this.places.all().every(item => {
      const entryAt = this.entryAt(item);
      if (entryAt === null) return true;
      return !!canStay(entryAt);
    });
    return found ? this.directoryOffset : null;
  }
}

function ofEntry(problem: Problem, header: Pinned<Header>): Pinned<ZipErrorError> {
  "use cold";
  const name = caught(() => header.getName(), ThrownErrorProblem);
  if (!(name instanceof ThrownErrorProblem)) return problemOf(problem, cowDeref_U8s(name));
  const refused = name.error;
  return ZipErrorError.from(refused);
}

function byOffset(places: Pulled<Pinned<Place>>, most: usize): Vec<Pinned<Place>> {
  "use noinline";
  const sorted = pinned(new Vec<Pinned<Place>>());
  try {
    sorted.reserve(most);
  } catch (e) {
    if (!(e instanceof ThrownErrorProblem)) throw e;
    throw new ThrownZipErrorError(ZipErrorError.from(e.error));
  }
  while (!!places.has()) sorted.push(places.take());
  const key = (place: Pinned<Place>): [u64, usize] => [place.localOffset, place.headerAt];
  if (
    !allFrom(1, sorted.length, i => {
      const pair = key(sorted.room[i - 1]);
      const key2 = key(sorted.room[i]);
      const x = pair[0];
      const x2 = key2[0];
      const pairX = pair[1];
      const x3 = key2[1];
      return (orderOf(x, x2) || orderOf(pairX, x3)) <= 0;
    })
  ) {
    try {
      trySortSliceUnstableBy(sorted.all(), (a, b) => {
        const key2 = key(a);
        const key3 = key(b);
        const x = key2[0];
        const x2 = key3[0];
        const x3 = key2[1];
        const x4 = key3[1];
        return orderOf(x, x2) || orderOf(x3, x4);
      });
    } catch (e) {
      if (!(e instanceof ThrownErrorProblem)) throw e;
      throw new ThrownZipErrorError(ZipErrorError.from(e.error));
    }
  }
  return sorted.moved();
}

function archiveRead(source: AnySource): Archive {
  const buffer = pinned(new Buf());
  const tail = EndTail.read(source, buffer);
  const end = find(source, tail, Standing.Unknown);
  const [start, stop] = end.directory;
  const len = usizeOf(wrapU64(stop - start));
  const directory = pinned(new Buf());
  const tailBytes = tail.from(start);
  const bytes = tailBytes !== null ? (len <= tailBytes.length ? tailBytes.subarray(0, len) : null) : null;
  if (bytes !== null) {
    try {
      append(directory, bytes);
    } catch (e) {
      if (!(e instanceof ThrownErrorProblem)) throw e;
      throw new ThrownZipErrorError(ZipErrorError.from(e.error));
    }
  } else {
    readHeaders(source, start, len, directory);
  }
  const [places, namesOtherDisks]: [Pinned<Vec<Pinned<Place>>>, boolean] = readDirectory(source, directory.bytes(), end);
  if (end.wrapped !== 0n) unwrapOffsets(source, places.all(), end.wrapped);
  setBounds(places.all(), directory.bytes(), end, source.size);
  if (hasOtherDirectory(source, places.all(), directory.bytes(), end)) {
    throw new ThrownZipErrorError(ZipErrorError.from({ kind: ProblemKind.AmbiguousEnd }));
  }
  places.retain(place => place.local.kind !== LocalKind.Repeated);
  const comment = pinned(new Buf());
  try {
    append(comment, end.comment);
  } catch (e) {
    if (!(e instanceof ThrownErrorProblem)) throw e;
    throw new ThrownZipErrorError(ZipErrorError.from(e.error));
  }
  // A script that sends it can add a line to both ends. Other archives have more in front of a file.
  return new Archive(
    directory.moved(),
    /* directoryOffset */ start,
    /* localExtras */ new Buf(),
    DecodedNames.default().moved(),
    comment.moved(),
    places.moved(),
    /* isEmbedded */ end.shift > 16n && end.isFollowed,
    namesOtherDisks,
  );
}

/** Enough for nearly every header. */
const GUESSED_LEN: u64 = 0x200n;

/** It takes about as long to read so much more as to read once more. */
const MAX_GAP: u64 = 0x1000n;

const MAX_WINDOW: u64 = 0x40000n; // 0x100n * 0x400n

function widest(narrow: u32, wide: u64 | null): u64 {
  "use inline";
  return wide ?? u64(narrow);
}

/** The `len` bytes at `offset`, unless they turn out to be something else on the way. */
function readHeaders(source: AnySource, offset: u64, len: usize, out: Pinned<Buf>): void {
  "use noinline";
  let checked: usize = 0;
  while (out.length < len) {
    const done = out.length;
    const more = Math.min(len - done, Math.max(done, FIRST_PIECE_LEN));
    try {
      out.reserveExactly(more);
    } catch (e) {
      if (!(e instanceof ThrownErrorProblem)) throw e;
      throw new ThrownZipErrorError(ZipErrorError.from(e.error));
    }
    source.sourceReadInto(wrapU64(offset + u64(done)), more, out);
    let rest = out.room.subarray(checked, out.length);
    let problem: Problem;
    for (;;) {
      checked = out.length - rest.length;
      let result: Pinned<Header> | ThrownErrorProblem;
      try {
        const ref = new Ref<Bytes>(rest);
        try {
          result = Header.take(ref);
        } finally {
          rest = ref.value;
        }
      } catch (e) {
        if (!(e instanceof ThrownErrorProblem)) throw e;
        result = e;
      }
      if (result instanceof ThrownErrorProblem) {
        const problem2 = result.error;
        problem = problem2;
        break;
      }
    }
    if (problem.kind === ProblemKind.CentralSignature && len - checked > 4 + 2 + 0xffff)
      throw new ThrownZipErrorError(ZipErrorError.from(problem));
  }
}

const FIRST_PIECE_LEN: usize = 1 << 20;

/** Not everybody goes by the offset and the length. */
function hasOtherDirectory(source: AnySource, places: Lasting<Pinned<Place>[]>, directory: Bytes, end: Pinned<End>): boolean {
  "use noinline";
  const [start, stop] = end.directory;
  // Otherwise, there are two archives.
  const isContinued = (at: u64): boolean => places.some(x => x.localOffset < at);
  const superseded = end.superseded;
  if (!(superseded === null || isContinued(superseded))) return true;
  const at = end.signpost;
  if (at !== null && places.length > 0) {
    const last = places[places.length - 1];
    let header: Pinned<Header>;
    try {
      header = last.header(directory);
    } catch (e) {
      if (!(e instanceof ThrownErrorProblem)) throw e;
      throw new ThrownZipErrorError(ZipErrorError.from(e.error));
    }
    const name = header.name;
    if (at < wrapU64(start + u64(last.headerAt + CENTRAL_RECORD_LEN + name.length))) return true;
  }
  if (stop !== end.start && (places.every(x => x.localOffset < start) || has(source, stop, CENTRAL_RECORD_SIGNATURE))) return true;
  const from = end.startWithoutZip64;
  if (from === null) return false;
  let rest2: Bytes | null;
  if (from >= start) {
    const from2 = usizeOf(from - start);
    rest2 = from2 <= directory.length ? directory.subarray(from2) : null;
  } else {
    rest2 = null;
  }
  const rest = rest2 ?? NOTHING;
  const at2 = indexOf(rest, CENTRAL_RECORD_SIGNATURE);
  if (at2 !== null) {
    const at = directory.length - rest.length + at2;
    return searchBy(places, x => orderOf(x.headerAt, at)) instanceof ThrownUsize;
  }
  return has(source, from, CENTRAL_RECORD_SIGNATURE);
}

/** Whether those who go by `other` come to other contents than those of `place`. */
function leadsElsewhere(source: AnySource, other: Pinned<Zip64>, place: Pinned<Place>, method: u16, shift: u64): boolean {
  "use noinline";
  const offsets = other.values.localOffset;
  const otherOffsets = other.otherOffset;
  for (const offset of [offsets, otherOffsets] as const) {
    if (offset === null) continue;
    const at = saturatingAddU64(offset, shift);
    if (at !== place.localOffset && (place.compressedSize !== 0n || offset !== 0n) && has(source, at, LOCAL_RECORD_SIGNATURE)) return true;
  }
  // A stream of DEFLATE ends where it ends.
  const hasEnd = method === METHOD_DEFLATE && place.compressedSize !== 0n;
  const matters = (other: u64, own: u64): boolean => other < own || (other > own && other <= source.size && !hasEnd);
  const isFilledIn = (given: u64): boolean => given !== u64(SEE_ZIP64_32);
  const lens = other.values.compressedSize;
  const otherLens = other.otherCompressedSize;
  const vec = pinned(new Vec<u64>());
  for (const item of [lens, otherLens] as const) {
    if (item === null) continue;
    vec.push(item);
  }
  let left = vec.all();
  const otherSize = other.values.size;
  const size = otherSize !== null && isFilledIn(otherSize) ? otherSize : null;
  let found: boolean = false;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    if (!(isFilledIn(item) || !hasEnd)) continue;
    if (matters(item, place.compressedSize)) {
      found = true;
      break;
    }
  }
  return found || (size !== null && matters(size, place.size));
}

/** And `Archive.namesOtherDisks` */
function readDirectory(source: AnySource, directory: Bytes, end: Pinned<End>): [Pinned<Vec<Pinned<Place>>>, boolean] {
  const places = pinned(new Vec<Pinned<Place>>());
  let disks: u32 = 0;
  let leadsToStart: Pinned<Header> | null = null;
  const least = countLeast(end.count, u64(directory.length));
  try {
    places.reserve(usizeOf(least));
  } catch (e) {
    if (!(e instanceof ThrownErrorProblem)) throw e;
    throw new ThrownZipErrorError(ZipErrorError.from(e.error));
  }
  let rest = directory;
  const isSignature = (rest: Bytes): boolean => {
    const prefixBytes = stripPrefixBytes(rest, DIGITAL_SIGNATURE);
    if (prefixBytes === null) return false;
    let rest2 = prefixBytes;
    const ref = new Ref<Bytes>(rest2);
    const result = u16Take(ref);
    rest2 = ref.value;
    return result !== null && result === rest2.length;
  };
  while (rest.length !== 0 && (places.length === 0 || !isSignature(rest))) {
    const headerAt = directory.length - rest.length;
    let header: Pinned<Header>;
    try {
      const ref = new Ref<Bytes>(rest);
      try {
        header = Header.take(ref);
      } finally {
        rest = ref.value;
      }
    } catch (e) {
      if (!(e instanceof ThrownErrorProblem)) throw e;
      throw new ThrownZipErrorError(ZipErrorError.from(e.error));
    }
    const record = header.record;
    const wanted: ExtraWideBoolBool<boolean, boolean> = new ExtraWideBoolBool<boolean, boolean>(
      record.size === SEE_ZIP64_32,
      record.compressedSize === SEE_ZIP64_32,
      record.localOffset === SEE_ZIP64_32,
      record.disk === SEE_ZIP64_16,
    );
    let zip642: Pinned<Zip64> | ThrownErrorProblem;
    try {
      zip642 = zipExtraZip64(header.extra, wanted).checked();
    } catch (e) {
      if (!(e instanceof ThrownErrorProblem)) throw e;
      zip642 = e;
    }
    let zip643: Pinned<Zip64>;
    try {
      if (zip642 instanceof ThrownErrorProblem) throw zip642;
      zip643 = zip642;
    } catch (e) {
      if (!(e instanceof ThrownErrorProblem)) throw e;
      throw new ThrownZipErrorError(ofEntry(e.error, header));
    }
    const wide = zip643.values;
    const disk = wide.disk;
    disks = (disks | (disk ?? record.disk)) >>> 0;
    const place = pinned(
      new Place(
        headerAt,
        widest(record.compressedSize, wide.compressedSize),
        widest(record.size, wide.size),
        wrapU64(widest(record.localOffset, wide.localOffset) + end.shift),
        /* bound */ 0n,
        { kind: LocalKind.Unread },
      ),
    );
    const iterator = extraFields(header.extra);
    const all = pinned(new Vec<[u16, Bytes]>());
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (next[0] !== ZIP64) continue;
      all.push(next);
    }
    const bytess = all.all();
    let none: Pinned<Zip64> | ThrownErrorProblem | null;
    if (bytess.length === 0) {
      try {
        none = zipExtraZip64(header.extra, wanted);
      } catch (e) {
        if (!(e instanceof ThrownErrorProblem)) throw e;
        none = e;
      }
    } else {
      none = null;
    }
    const zip64s: Lasting<(Pinned<Zip64> | ThrownErrorProblem)[]> = none !== null ? [none] : [];
    for (const other of zip64s) {
      if (!!(other instanceof ThrownErrorProblem)) continue;
      if (leadsElsewhere(source, other, place, record.method, end.shift)) {
        throw new ThrownZipErrorError(ofEntry({ kind: ProblemKind.AmbiguousZip64Extra }, header));
      }
      if (0n === other.values.localOffset || 0n === other.otherOffset) leadsToStart = header as Pinned<Header> | null;
    }
    for (const item of bytess) {
      const other = caught(() => readZip64(item[1], wanted), ThrownErrorProblem);
      if (!!(other instanceof ThrownErrorProblem)) continue;
      if (leadsElsewhere(source, other, place, record.method, end.shift)) {
        throw new ThrownZipErrorError(ofEntry({ kind: ProblemKind.AmbiguousZip64Extra }, header));
      }
      if (0n === other.values.localOffset || 0n === other.otherOffset) leadsToStart = header as Pinned<Header> | null;
    }
    try {
      places.reserve(1);
    } catch (e) {
      if (!(e instanceof ThrownErrorProblem)) throw e;
      throw new ThrownZipErrorError(ZipErrorError.from(e.error));
    }
    places.push(place);
  }
  if (!countMatches(end.count, places.length)) throw new ThrownZipErrorError(ZipErrorError.from({ kind: ProblemKind.WrongCount }));
  if (leadsToStart !== null && places.all().every(x => x.localOffset !== end.shift) && has(source, end.shift, LOCAL_RECORD_SIGNATURE)) {
    throw new ThrownZipErrorError(ofEntry({ kind: ProblemKind.AmbiguousZip64Extra }, leadsToStart));
  }
  return [places, disks !== 0];
}

/** macOS lists the entries in the order that they are in. */
function unwrapOffsets(source: AnySource, places: Lasting<Pinned<Place>[]>, wrapped: u64): void {
  "use noinline";
  let earliest: u64 = 0n;
  for (const place of places) {
    const last = wrapU64(place.localOffset + wrapped);
    const passed = saturatingSubU64(earliest, place.localOffset);
    place.localOffset = wrapU64(place.localOffset + nextMultipleOfU64(passed, WRAP));
    while (place.localOffset < last && !has(source, place.localOffset, LOCAL_RECORD_SIGNATURE)) {
      place.localOffset = wrapU64(place.localOffset + WRAP);
    }
    // Others take what is missing for something in front of the archive.
    if (place.localOffset < last && has(source, last, LOCAL_RECORD_SIGNATURE)) {
      throw new ThrownZipErrorError(ZipErrorError.from({ kind: ProblemKind.AmbiguousEnd }));
    }
    const end = wrapU64(wrapU64(place.localOffset + u64(LOCAL_RECORD_LEN)) + place.compressedSize);
    earliest = minU64(end, source.size);
  }
}

function setBounds(places: Lasting<Pinned<Place>[]>, directory: Bytes, end: Pinned<End>, inputLen: u64): void {
  const most = places.length;
  let sorted = byOffset(new Pulled<Pinned<Place>>(places), most).all();
  for (;;) {
    const left = sorted;
    if (left.length > 0) sorted = subarray(left, 1);
    if (left.length === 0) break;
    const place = left[0];
    // Ant lists a file that it was given twice like that.
    if (sorted.length > 0) {
      const next = sorted[0];
      if (next.localOffset === place.localOffset) {
        let header: Pinned<Header>;
        try {
          header = next.header(directory);
        } catch (e) {
          if (!(e instanceof ThrownErrorProblem)) throw e;
          throw new ThrownZipErrorError(ZipErrorError.from(e.error));
        }
        let header2: Pinned<Header>;
        try {
          header2 = place.header(directory);
        } catch (e) {
          if (!(e instanceof ThrownErrorProblem)) throw e;
          throw new ThrownZipErrorError(ZipErrorError.from(e.error));
        }
        if (header.equals(header2)) {
          place.local = { kind: LocalKind.Repeated } as Local;
          continue;
        }
      }
    }
    // Firefox has the directory in front of the entries.
    const limit = place.localOffset < end.directory[1] ? end.directory[0] : end.start;
    place.bound = sorted.length > 0 ? minU64(limit, sorted[0].localOffset) : limit;
    const result = failureOf(() => place.checkExtent(LOCAL_RECORD_LEN, inputLen), ThrownErrorProblem);
    if (result instanceof ThrownErrorProblem) {
      const problem = result.error;
      let header: Pinned<Header>;
      try {
        header = place.header(directory);
      } catch (e) {
        if (!(e instanceof ThrownErrorProblem)) throw e;
        throw new ThrownZipErrorError(ZipErrorError.from(e.error));
      }
      throw new ThrownZipErrorError(ofEntry(problem, header));
    }
    if (end.wrapped !== 0n) {
      const unused = wrapU64(wrapU64(place.bound - place.localOffset) - place.compressedSize);
      place.compressedSize = wrapU64(place.compressedSize + (unused / WRAP) * WRAP);
    }
    while (place.size < place.compressedSize) {
      let header: Pinned<Header>;
      try {
        header = place.header(directory);
      } catch (e) {
        if (!(e instanceof ThrownErrorProblem)) throw e;
        throw new ThrownZipErrorError(ZipErrorError.from(e.error));
      }
      if (!place.mustBeLonger(header)) break;
      place.size = wrapU64(place.size + WRAP);
    }
  }
}

/** `bytes` has at least the fixed part. */
function readLocal(source: AnySource, bytes: Bytes, place: Pinned<Place>, header: Pinned<Header>, extras: Pinned<Buf>): Local {
  const record = recordAt<Pinned<LocalRecord>, typeof LocalRecord>(bytes, 0, LocalRecord);
  if (record === null) return { kind: LocalKind.Refused, value: { kind: ProblemKind.InvalidLocalHeader } };
  const variableLen = record.nameLen + record.extraLen;
  const len = LOCAL_RECORD_LEN + variableLen;
  try {
    place.checkExtent(len, source.size);
  } catch (e) {
    if (!(e instanceof ThrownErrorProblem)) throw e;
    throw new ThrownZipErrorError(ofEntry(e.error, header));
  }
  const buffer = pinned(new Buf());
  let variable: Bytes;
  if (LOCAL_RECORD_LEN <= len && len <= bytes.length) {
    const bytesVariable = bytes.subarray(LOCAL_RECORD_LEN, len);
    variable = bytesVariable;
  } else {
    const offset = wrapU64(place.localOffset + u64(LOCAL_RECORD_LEN));
    variable = readAt(source, offset, variableLen, buffer);
  }
  const at = record.nameLen;
  const name = variable.subarray(0, at);
  const extra = variable.subarray(at);
  const dataOffset = wrapU64(place.localOffset + u64(len));
  const room = wrapU64(place.bound - dataOffset);
  let compared: [u32, [Bytes, Bytes]] | ThrownErrorProblem;
  try {
    const crc32 = compare(record, extra, place, header, room);
    compared = [crc32, otherNames(record.flags, name, extra, header)];
  } catch (e) {
    if (!(e instanceof ThrownErrorProblem)) throw e;
    compared = e;
  }
  if (compared instanceof ThrownErrorProblem) {
    if (compared instanceof ThrownErrorProblem && compared.error.kind === ProblemKind.Alloc) {
      const problem: Problem = compared.error;
      throw new ThrownZipErrorError(ZipErrorError.from(problem));
    }
    if (!(compared instanceof ThrownErrorProblem)) unreachable();
    const problem: Problem = compared.error;
    return { kind: LocalKind.Refused, value: problem };
  }
  const [crc32, names] = compared;
  if (record.method !== STORE && place.compressedSize === 0n) {
    const buffer = pinned(new Buf());
    const nextLen = int(EMPTY_STREAM_LEN);
    const to = len + nextLen;
    const next = len <= to && to <= bytes.length ? bytes.subarray(len, to) : readAt(source, dataOffset, nextLen, buffer);
    const isLeftOver = !endsWithStream(record) && inflatesToNothing(next);
    if (!isLeftOver && !READ_LOCAL_TABLE.some(x => startsWith(next, x))) {
      return { kind: LocalKind.Refused, value: { kind: ProblemKind.SizesDisagree } };
    }
  }
  const all: Lasting<Bytes[]> = [names[0], names[1]];
  if (all.some(x => x.length !== 0 && lastPart(x).length === 0) && header.kind(place.size) !== EntryKind.Directory) {
    return { kind: LocalKind.Refused, value: { kind: ProblemKind.NamesDisagree } };
  }
  let hidesContents: boolean = false;
  if (place.size === 0n && place.compressedSize >= 1n && place.compressedSize <= EMPTY_STREAM_LEN) {
    const buffer = pinned(new Buf());
    const streamLen = usizeOf(place.compressedSize);
    const to = len + streamLen;
    let stream: Bytes;
    if (len <= to && to <= bytes.length) {
      const bytesStream = bytes.subarray(len, to);
      stream = bytesStream;
    } else {
      stream = readAt(source, dataOffset, streamLen, buffer);
    }
    hidesContents = !inflatesToNothing(stream);
  }
  const extraAt = extras.length;
  try {
    writeTimesAndOwners(extras, extra);
  } catch (e) {
    if (!(e instanceof ThrownErrorProblem)) throw e;
    throw new ThrownZipErrorError(ZipErrorError.from(e.error));
  }
  const extraLen = (extras.length - extraAt) & 0xffff;
  const kept = extras.room.subarray(extraAt, extras.length);
  let hasLostTarget: boolean = header.isSymlink(place.size) && header.linkTarget() === null;
  if (hasLostTarget) {
    const iterator = extraFields(kept);
    const iterator2 = extraFields(kept);
    let bytes: Bytes | null = null;
    for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
      if (next[0] !== PKWARE_UNIX) continue;
      const all = next[1];
      if (12 > all.length) continue;
      if (12 === all.length) continue;
      bytes = all.subarray(12);
      break;
    }
    extraFields(extra);
    const iterator4 = extraFields(extra);
    let bytes2: Bytes | null = null;
    for (let next = iterator4.next(); next !== null; next = iterator4.next()) {
      if (next[0] !== PKWARE_UNIX) continue;
      const all = next[1];
      if (12 > all.length) continue;
      if (12 === all.length) continue;
      bytes2 = all.subarray(12);
      break;
    }
    hasLostTarget = !(bytes === null || bytes2 === null ? bytes === null && bytes2 === null : isSame(bytes, bytes2));
  }
  const mayBeFile = hidesContents && header.isFileToSome(place.size);
  try {
    for (const item of [names[0], names[1]] as const) append(extras, item);
  } catch (e) {
    if (!(e instanceof ThrownErrorProblem)) throw e;
    throw new ThrownZipErrorError(ZipErrorError.from(e.error));
  }
  const flags = record.flags;
  const nameLens = names[0].length & 0xffff;
  const namesNameLens = names[1].length & 0xffff;
  const hasOneType = header.hasOneType(extra, place.size) && !hasLostTarget && !mayBeFile;
  const hidesContents2 = hidesContents;
  const timeHighByte = record.time >> 8;
  const hasOneAesField2 = header.record.method !== AES || extraHasOneAesField(header.extra, extra);
  return {
    kind: LocalKind.Found,
    flags,
    crc32,
    dataOffset,
    extraAt,
    extraLen,
    nameLens: [nameLens, namesNameLens],
    hasOneType,
    hidesContents: hidesContents2,
    hasOneAesField: hasOneAesField2,
    timeHighByte,
  };
}

/** For up to `EMPTY_STREAM_LEN` bytes, which have no room for a block with codes of its own. */
function inflatesToNothing(stream: Bytes): boolean {
  let sum: u64 = 0xffffffffffffffffn;
  for (let i = stream.length - 1; i >= 0; i--) sum = wrapU64(sum << 8n) | u64(stream[i]);
  let bits = sum;
  // Whether it is the last block, that it has the fixed codes, and the one for its end.
  while ((bits & 0x3ffn) === 2n) bits >>= 10n;
  return (
    (bits & 0x3ffn) === 3n ||
    (stream.length === 5 && stream[1] === 0 && stream[2] === 0 && stream[3] === 255 && stream[4] === 255 && (stream[0] & 7) === 1)
  );
}

/** Whether those who start at the local header have nothing else to tell where the contents end. */
function endsWithStream(local: Pinned<LocalRecord>): boolean {
  "use inline";
  return (local.flags & DESCRIPTOR) !== 0 && local.method !== STORE;
}

/** Some skip the contents by a size that was only expected, so it has to stay in the `room` up to the next entry. */
function compareSizes(
  local: Pinned<LocalRecord>,
  zip64: Pinned<Zip64>,
  place: Pinned<Place>,
  central: Pinned<CentralRecord>,
  room: u64,
  areGuesses: boolean,
): void {
  if (zip64.otherCompressedSize !== null) throw new ThrownErrorProblem({ kind: ProblemKind.AmbiguousZip64Extra });
  // -1, which was never filled in.
  const agrees = (narrow: [u32, u32], wide: u64 | null, expected: u64): boolean => {
    if (narrow[0] === SEE_ZIP64_32 && (wide === null || (wide !== null && wide === 0xffffffffffffffffn))) return true;
    if (wide === null) {
      const [local, central] = narrow;
      if (local === central) return true;
    }
    const narrow2 = narrow[0];
    const found = widest(narrow2, wide);
    if (found === 0n && (local.flags & DESCRIPTOR) !== 0) return true;
    return found === expected || (areGuesses && found <= room);
  };
  const wide = zip64.values;
  const compressed = local.compressedSize;
  const centralCompressed = central.compressedSize;
  // zip does not count what encryption adds if it cannot go back.
  const x =
    (areGuesses || agrees([local.size, central.size], wide.size, place.size)) &&
    (agrees([compressed, centralCompressed], wide.compressedSize, place.compressedSize) ||
      ((local.flags & BOTH) === BOTH && agrees([compressed, centralCompressed], wide.compressedSize, place.size)));
  if (x) return;
  throw new ThrownErrorProblem({ kind: ProblemKind.SizesDisagree });
}

const BOTH: u16 = ENCRYPTED | DESCRIPTOR;

/** Returns the CRC-32. */
function compare(local: Pinned<LocalRecord>, extra: Bytes, place: Pinned<Place>, header: Pinned<Header>, room: u64): u32 {
  const central = header.record;
  // .NET, SharpCompress and DotNetZip decide to store an empty file when a part of it is written.
  let holds: boolean = place.size === 0n && place.compressedSize <= EMPTY_STREAM_LEN;
  if (holds) {
    let ends = endsWithStream(local);
    if (!ends) {
      let holds: boolean = local.size === 0;
      if (holds) {
        const x = u64(local.compressedSize);
        holds = x === 0n || x === place.compressedSize;
      }
      ends = holds;
    }
    holds = ends;
  }
  let isEmpty2 = holds;
  if (isEmpty2) {
    const all: Lasting<u16[]> = [local.method, central.method];
    isEmpty2 = all.every(x => x === STORE || x === METHOD_DEFLATE);
  }
  // The "default" of libzip, in a header that was not written again. Nobody can go by that.
  const isUnfinished = local.method === 0xffff;
  if ((local.method as u16) !== central.method && !isEmpty2 && !isUnfinished) {
    throw new ThrownErrorProblem({ kind: ProblemKind.MethodsDisagree });
  }
  if (((local.flags ^ central.flags) & ANY_ENCRYPTION) !== 0) {
    throw new ThrownErrorProblem({ kind: ProblemKind.EncryptionDisagrees });
  }
  if (((local.flags ^ central.flags) & PATCH_DATA) !== 0) {
    throw new ThrownErrorProblem({ kind: ProblemKind.PatchData });
  }
  const encryption: [Encryption, u16] | null = aes(header.extra);
  let method: u16;
  done: {
    if (encryption !== null) {
      const encryptionMethod = encryption[1];
      if ((local.method as u16) === AES) {
        method = encryptionMethod;
        break done;
      }
    }
    method = local.method;
  }
  const unencrypted = pinned(
    new LocalRecord(
      local.versionNeeded,
      local.flags,
      method,
      local.time,
      local.date,
      local.crc32,
      local.compressedSize,
      local.size,
      local.nameLen,
      local.extraLen,
    ),
  );
  // A writer that cannot go back fills in what it expects.
  const areGuesses = endsWithStream(unencrypted) || isEmpty2 || isUnfinished;
  const room2 = isUnfinished ? 0n : room;
  const wanted = new ExtraWideBoolBool<boolean, boolean>(
    local.size === SEE_ZIP64_32,
    local.compressedSize === SEE_ZIP64_32,
    /* localOffset */ false,
    /* disk */ false,
  );
  // Nothing else tells where a stored file ends.
  const needsLen =
    wanted.compressedSize && unencrypted.method === STORE && (local.flags & DESCRIPTOR) === 0 && !endsWithText(header.name, "/");
  // Python adds a field to those of the central header that it copies.
  const iterator = extraFields(extra);
  const all = pinned(new Vec<[u16, Bytes]>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next[0] !== ZIP64) continue;
    all.push(next);
  }
  const bytess = all.all();
  let none: Pinned<Zip64> | ThrownErrorProblem | null;
  if (bytess.length === 0) {
    const zip642 = caught(() => zipExtraZip64(extra, wanted), ThrownErrorProblem);
    none = zip642;
  } else {
    none = null;
  }
  const zip64s: Lasting<(Pinned<Zip64> | ThrownErrorProblem)[]> = none !== null ? [none] : [];
  for (const zip64 of zip64s) {
    if (zip64 instanceof ThrownErrorProblem) throw zip64;
    if (
      needsLen &&
      (zip64.values.compressedSize === null ||
        (zip64.values.compressedSize !== null && zip64.values.compressedSize === 0xffffffffffffffffn))
    ) {
      throw new ThrownErrorProblem({ kind: ProblemKind.SizesDisagree });
    }
    compareSizes(local, zip64, place, central, room2, areGuesses);
  }
  for (const item of bytess) {
    const zip642 = caught(() => readZip64(item[1], wanted), ThrownErrorProblem);
    if (zip642 instanceof ThrownErrorProblem) throw zip642;
    if (
      needsLen &&
      (zip642.values.compressedSize === null ||
        (zip642.values.compressedSize !== null && zip642.values.compressedSize === 0xffffffffffffffffn))
    ) {
      throw new ThrownErrorProblem({ kind: ProblemKind.SizesDisagree });
    }
    compareSizes(local, zip642, place, central, room2, areGuesses);
  }
  if ((local.flags & DESCRIPTOR) !== 0 || isUnfinished) return central.crc32;
  if (central.crc32 === 0) {
    // Adobe AIR and Pixelmator leave it out.
    return local.crc32;
  }
  const crc32 = local.crc32;
  const central2 = central.crc32;
  if (crc32 === central2) return crc32;
  throw new ThrownErrorProblem({ kind: ProblemKind.SizesDisagree });
}

/** For `Entry.localNames` */
function otherNames(flags: u16, name: Bytes, extra: Bytes, header: Pinned<Header>): [Bytes, Bytes] {
  "use noinline";
  const same = isSame(name, header.name);
  if (!same && !isAnotherSpelling(flags, name, extra, header)) throw new ThrownErrorProblem({ kind: ProblemKind.NamesDisagree });
  if (!header.hasOneName() || !hasOneName(extra, name, flags)) throw new ThrownErrorProblem({ kind: ProblemKind.AmbiguousName });
  const other = same ? NOTHING : name;
  // Not everybody checks a field against the name in the same header.
  let crc32: u32 | null = null as u32 | null;
  const iterator = extraFields(extra);
  let crc322: u32 | null = null as u32 | null;
  const iterator2 = extraFields(extra);
  let crc323: u32 | null = null as u32 | null;
  const iterator3 = extraFields(header.extra);
  const all = pinned(new Vec<Bytes>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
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
      if (crc32 === null) crc32 = highwayChecksumsCrc32(0, name);
      const crc324 = crc32!;
      return new UnicodePath(version, writtenFor === crc324, path);
    };
    const it = f(next);
    if (it === null) continue;
    if (!(it.version === UNICODE_PATH_VERSION && it.isForName())) continue;
    const slice = it.path;
    if (!isValidUtf8(slice)) continue;
    all.push(slice);
  }
  const vec = pinned(new Vec<Bytes>());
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
      if (crc322 === null) crc322 = highwayChecksumsCrc32(0, header.name);
      const crc324 = crc322!;
      return new UnicodePath(version, writtenFor === crc324, path);
    };
    const it = f(next);
    if (it === null) continue;
    if (!((it.version as u8) === UNICODE_PATH_VERSION && it.isForName())) continue;
    const slice = it.path;
    if (!isValidUtf8(slice)) continue;
    vec.push(slice);
  }
  const vec2 = pinned(new Vec<Bytes>());
  for (let next = iterator3.next(); next !== null; next = iterator3.next()) {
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
      if (crc323 === null) crc323 = highwayChecksumsCrc32(0, name);
      const crc324 = crc323!;
      return new UnicodePath(version, writtenFor === crc324, path);
    };
    const it = f(next);
    if (it === null) continue;
    if (!((it.version as u8) === UNICODE_PATH_VERSION && it.isForName())) continue;
    const slice = it.path;
    if (!isValidUtf8(slice)) continue;
    vec2.push(slice);
  }
  const paths: Lasting<Lasting<Bytes[]>[]> = [all.all(), vec.all(), vec2.all()];
  const vec3 = pinned(new Vec<Bytes>());
  for (let i = 0; i < 3; i++) {
    for (;;) {
      const left = paths[i];
      if (left.length === 0) break;
      paths[i] = subarray(left, 1);
      vec3.push(left[0]);
    }
  }
  let paths2 = vec3.all();
  const left = paths2;
  if (left.length > 0) paths2 = subarray(left, 1);
  const path = left.length > 0 ? left[0] : null;
  let found: boolean = false;
  for (;;) {
    const left = paths2;
    if (left.length === 0) break;
    paths2 = subarray(left, 1);
    const item = left[0];
    if (!(path !== null && isSame(path, item))) {
      found = true;
      break;
    }
  }
  if (found) throw new ThrownErrorProblem({ kind: ProblemKind.NamesDisagree });
  if (path !== null && !isSame(path, cowDeref_U8s(header.getName()))) {
    // fastjar drops the field. Python before 3.12 changes the name, and leaves it.
    const bytess: Lasting<Bytes[]> = [extra, header.extra];
    let holds: boolean = false;
    for (const item of bytess) {
      let crc324: u32 | null = null;
      const iterator = extraFields(item);
      let crc325: u32 | null = null as u32 | null;
      const iterator2 = extraFields(item);
      let bytes: Bytes | null = null;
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
          if (crc325 === null) crc325 = highwayChecksumsCrc32(0, name);
          const crc326 = crc325!;
          return new UnicodePath(version, writtenFor === crc326, path);
        };
        const it = f(next);
        if (it === null) continue;
        if (!(it.version === UNICODE_PATH_VERSION && it.isForName())) continue;
        const slice = it.path;
        if (!isValidUtf8(slice)) continue;
        bytes = slice;
        break;
      }
      if (bytes !== null) {
        holds = true;
        break;
      }
    }
    if (holds && header.unicodePath() === null && isFallback(name, path)) return [other, path];
    throw new ThrownErrorProblem({ kind: ProblemKind.NamesDisagree });
  }
  if (path !== null && !same) return [other, path];
  return [other, NOTHING];
}

/** What adds to an archive writes the directory again, and can put the names in another encoding. */
function isAnotherSpelling(flags: u16, local: Bytes, extra: Bytes, header: Pinned<Header>): boolean {
  if ((flags & header.record.flags & UTF8) !== 0) {
    const all: Lasting<Bytes[]> = [local, header.name];
    if (all.every(x => isValidUtf8(x))) {
      const name = header.name;
      const count = local.length;
      return (
        count === name.length &&
        allFrom(0, count, i => {
          const byte = local[i];
          const nameByte = name[i];
          return (byte === ch("\\") ? ch("/") : byte) === (nameByte === ch("\\") ? ch("/") : nameByte);
        })
      );
    }
  }
  const name = header.unicodePath() ?? header.name;
  let crc32: u32 | null = null as u32 | null;
  const iterator = extraFields(extra);
  let crc322: u32 | null = null as u32 | null;
  const iterator2 = extraFields(header.extra);
  const all = chunkBy(local, (a, b) => !isAsciiCode(a) && !isAsciiCode(b));
  const bytess = chunkBy(header.name, (a, b) => !isAsciiCode(a) && !isAsciiCode(b));
  const vec = pinned(new Vec<u8>());
  for (const item of all) {
    if (item.length === 0) continue;
    const first = item[0];
    vec.push(first === ch("\\") ? ch("/") : Math.min(first, 128));
  }
  const vec2 = pinned(new Vec<u8>());
  for (const item of bytess) {
    if (item.length === 0) continue;
    const first = item[0];
    vec2.push(first === ch("\\") ? ch("/") : Math.min(first, 128));
  }
  if (isSameList(vec.all(), vec2.all(), (x, y) => x === y) || isSame(local, name)) return true;
  const vec3 = pinned(new Vec<Bytes>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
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
      if (crc32 === null) crc32 = highwayChecksumsCrc32(0, local);
      const crc323 = crc32!;
      return new UnicodePath(version, writtenFor === crc323, path);
    };
    const it = f(next);
    if (it === null) continue;
    if (!(it.version === UNICODE_PATH_VERSION && it.isForName())) continue;
    const slice = it.path;
    if (!isValidUtf8(slice)) continue;
    vec3.push(slice);
  }
  const vec4 = pinned(new Vec<Bytes>());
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
      if (crc322 === null) crc322 = highwayChecksumsCrc32(0, local);
      const crc323 = crc322!;
      return new UnicodePath(version, writtenFor === crc323, path);
    };
    const it = f(next);
    if (it === null) continue;
    if (!(it.version === UNICODE_PATH_VERSION && it.isForName())) continue;
    const slice = it.path;
    if (!isValidUtf8(slice)) continue;
    vec4.push(slice);
  }
  const bytess2: Lasting<Lasting<Bytes[]>[]> = [vec3.all(), vec4.all()];
  let found: boolean = false;
  outer: for (const part of bytess2) {
    for (const item of part) {
      if (isSame(item, name)) {
        found = true;
        break outer;
      }
    }
  }
  return found && isFallback(local, name);
}

/** It shows where the code page differs from that of `path`, or lacks a character. */
function isFallback(stored: Bytes, path: Bytes): boolean {
  "use inline";
  return stored.some(x => x === 63 || x === 35 || x === 37 || x >= 128) && mayStandFor(stored, path);
}

export class Entry implements Value {
  constructor(
    readonly header: Pinned<Header>,
    readonly localExtra: Bytes,
    readonly localNames: Inline<Lasting<Bytes[]>, 2>,
    readonly place: Pinned<Place>,
  ) {}

  localFlags(this: Pinned<Entry>): u16 | null {
    "use inline";
    const local = this.place.local;
    if (local.kind === LocalKind.Found) return local.flags;
    return null;
  }

  kind(this: Pinned<Entry>): EntryKind {
    return this.header.kind(this.place.size);
  }

  /** Some extract such contents, and some do not see them. */
  hasContentsWithoutFile(this: Pinned<Entry>): boolean {
    "use inline";
    return this.header.hasContentsWithoutFile(this.place.size, this.place.compressedSize);
  }

  /** Whether some make a file of what is a directory or a symlink. */
  isFileToSome(this: Pinned<Entry>): boolean {
    return this.header.isFileToSome(this.place.size);
  }

  /** For a symlink without contents. */
  linkTarget(this: Pinned<Entry>): Bytes | null {
    const linkTarget2 = this.header.linkTarget();
    if (linkTarget2 !== null) return linkTarget2;
    const iterator = extraFields(this.localExtra);
    const iterator2 = extraFields(this.localExtra);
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

  /** Whether no other `kind` that matters is noted anywhere. Once it has been [located](Archive::locate). */
  hasOneType(this: Pinned<Entry>): boolean {
    "use inline";
    const local = this.place.local;
    if (local.kind === LocalKind.Found && local.hasOneType) return true;
    return false;
  }

  modified(this: Pinned<Entry>): Modified {
    "use inline";
    return this.header.modified(this.localExtra);
  }

  /** With the name of the entry. */
  error(this: Pinned<Entry>, problem: Problem): Pinned<ZipErrorError> {
    return ofEntry(problem, this.header);
  }

  /** Whether its size is 0, and the few bytes that it has say otherwise. Once it has been [located](Archive::locate). */
  hidesContents(this: Pinned<Entry>): boolean {
    "use inline";
    const local = this.place.local;
    if (local.kind === LocalKind.Found && local.hidesContents) return true;
    return false;
  }

  /** Whether there is nothing to lose by leaving it out. Once it has been [located](Archive::locate). */
  isEmptyFile(this: Pinned<Entry>): boolean {
    const isEmpty = (it: Pinned<Contents>): boolean => {
      const most: u64 = it.encryption !== null ? 0n : EMPTY_STREAM_LEN;
      return (
        it.size === 0n &&
        it.compressedSize <= most &&
        it.crc32 === 0 &&
        !(failureOf(() => it.check(), ThrownErrorProblem) instanceof ThrownErrorProblem)
      );
    };
    if (!(this.kind() === EntryKind.File && this.hasOneType() && !this.hidesContents())) return false;
    const contents = caught(() => this.contentsToDecrypt(), ThrownErrorProblem);
    return !(contents instanceof ThrownErrorProblem) && isEmpty(contents);
  }

  /** Whether only the contents can tell how much the size has lost by being cut to 32 bits. */
  hasGuessedSize(this: Pinned<Entry>): boolean {
    "use inline";
    return this.place.size >= WRAP && this.header.record.size !== SEE_ZIP64_32 && this.header.record.method !== STORE;
  }

  /** For `Contents.sizeStep` */
  sizeStep(this: Pinned<Entry>): u64 {
    "use inline";
    return WRAP * u64(bitOf(this.place.mayBeLonger(this.header)));
  }

  /** Like `Header.lacksEncodingOf`, for the first of `localNames` */
  lacksLocalEncoding(this: Pinned<Entry>): boolean {
    return lacksEncoding(this.localNames[0], this.localFlags() ?? 0);
  }

  /** After `Archive.locate`. */
  contents(this: Pinned<Entry>): Pinned<Contents> {
    const local = this.place.local;
    switch (local.kind) {
      case LocalKind.Found: {
        const { flags, crc32, dataOffset } = local;
        return new Contents(
          this.header.record.method,
          flags | this.header.record.flags,
          crc32,
          this.place.size,
          /* sizeStep */ 0n,
          this.place.compressedSize,
          dataOffset,
          /* encryption */ null,
        );
      }
      case LocalKind.Refused: {
        const problem = local.value;
        throw new ThrownErrorProblem(problem);
      }
      case LocalKind.Unread:
      case LocalKind.Repeated:
        throw new ThrownErrorProblem({ kind: ProblemKind.InvalidLocalHeader });
    }
  }

  /** The same, as they are inside of the encryption */
  contentsToDecrypt(this: Pinned<Entry>): Pinned<Contents> {
    const contents = this.contents();
    const x = contents.flags & ANY_ENCRYPTION;
    const local = this.place.local;
    if (x === 0) return contents.copy();
    if (x === ENCRYPTED && local.kind === LocalKind.Found && !local.hasOneAesField) {
      throw new ThrownErrorProblem({ kind: ProblemKind.EncryptionDisagrees });
    }
    if (!(x === ENCRYPTED && local.kind === LocalKind.Found)) {
      throw new ThrownErrorProblem({ kind: ProblemKind.UnknownEncryption });
    }
    const timeHighByte: u8 = local.timeHighByte;
    let encryption: Encryption;
    let method: u16;
    if ((contents.method as u16) === AES) {
      const aes2: [Encryption, u16] | null = aes(this.header.extra);
      if (aes2 === null) {
        throw new ThrownErrorProblem({ kind: ProblemKind.UnknownEncryption });
      }
      encryption = copyEncryption(aes2[0]);
      method = aes2[1];
    } else {
      const contentsMethod = contents.method as u16;
      // The time is for entries with a descriptor, which libzip drops from those that it copies.
      const check_: Bytes = twoBytes(contents.crc32 >>> 24, timeHighByte);
      encryption = { kind: EncryptionKind.Traditional, check_: kept(check_) };
      method = contentsMethod;
    }
    const unflagged = pinned(
      new Contents(
        method,
        contents.flags & (~ENCRYPTED & 0xffff),
        contents.crc32,
        contents.size,
        contents.sizeStep,
        contents.compressedSize,
        contents.offset,
        contents.encryption === null ? null : copyEncryption(contents.encryption),
      ),
    );
    // zip.js writes nothing at all for an empty file that it stores.
    if (contents.compressedSize === 0n) return unflagged.copy();
    const headerLen2 = u64(encryptionHeaderLen(encryption));
    const codeLen = u64(encryptionCodeLen(encryption));
    const y = wrapU64(headerLen2 + codeLen);
    const compressedSize: u64 | null = contents.compressedSize >= y ? contents.compressedSize - y : null;
    if (compressedSize === null) {
      throw new ThrownErrorProblem({ kind: ProblemKind.IncompleteStream });
    }
    return new Contents(
      unflagged.method,
      unflagged.flags,
      unflagged.crc32,
      unflagged.size,
      unflagged.sizeStep,
      compressedSize,
      wrapU64(contents.offset + headerLen2),
      copyEncryption(encryption),
    );
  }
}
