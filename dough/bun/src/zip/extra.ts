"use on demand";
import { Buf, bytesOf16, bytesOf64, zeros } from "../../rust/buf.ts";
import { type Bytes, isSame, kept } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import { isAscii } from "../../rust/highway.ts";
import { leadingOnesU8 } from "../../rust/integers.ts";
import { flattened } from "../../rust/rare.ts";
import { Vec, isSameList } from "../../rust/vec.ts";
import { bitOf, ch, letters, store64, subarray, u64 } from "dough";
import { isValidUtf8, split } from "../bun-core/string/immutable.ts";
import { optionU32Default, optionU64Default } from "../common/answers.ts";
import { crc32 as highwayChecksumsCrc32 } from "../model/highway/checksums.ts";
import { ProblemKind, ThrownErrorProblem } from "./error.ts";
import { SEE_ZIP64_32, UTF8, safeInteger, takeBytes, u16Take, u32Take, u64Take, u8Take } from "./format.ts";
import { append } from "./index.ts";
import { mayStandFor } from "./text.ts";
import type { Encryption } from "./cipher.ts";
import { EncryptionKind } from "../ahead.ts";

export const ZIP64: u16 = 1;
export const NTFS: u16 = 10;
export const PKWARE_UNIX: u16 = 13;
export const EXTENDED_TIMESTAMP: u16 = 21589;
export const INFO_ZIP_UNIX: u16 = 22613;
export const LIBARCHIVE: u16 = 27768;
export const SIGNPOST: u16 = 28226;
export const UNICODE_PATH: u16 = 28789;
export const ASI_UNIX: u16 = 30062;
const INFO_ZIP_UNIX_2: u16 = 30805;
const INFO_ZIP_UNIX_3: u16 = 30837;

const AES: u16 = 39169;

/** An id and a length. */
export const START_LEN: usize = 4;

/** Up to the first one that is not all there, which stays in `rest`. */
export class Fields implements Value {
  constructor(public rest: Bytes) {}

  next(this: Pinned<Fields>): [u16, Bytes] | null {
    let rest = this.rest;
    const ref = new Ref<Bytes>(rest);
    const id = u16Take(ref);
    rest = ref.value;
    if (id === null) return null;
    const ref2 = new Ref<Bytes>(rest);
    const len = u16Take(ref2);
    rest = ref2.value;
    if (len === null) return null;
    const ref3 = new Ref<Bytes>(rest);
    const body = takeBytes(ref3, len);
    rest = ref3.value;
    if (body === null) return null;
    this.rest = rest;
    return [id, body];
  }
}

export function extraFields(extra: Bytes): Pinned<Fields> {
  return new Fields(extra);
}

/** `body` is that of a field that was read, or shorter. */
export function write(out: Pinned<Buf>, id: u16, body: Bytes): void {
  "use inline";
  const start = body.length & 0xffff;
  append(out, flattened([bytesOf16(id), bytesOf16(start)]));
  append(out, body);
}

/** What the Zip64 field can have, in its order. */
export class ExtraWideBoolBool<T, D> implements Value {
  constructor(
    readonly size: T,
    readonly compressedSize: T,
    readonly localOffset: T,
    readonly disk: D,
  ) {}

  static default(): ExtraWideBoolBool<u64 | null, u32 | null> {
    "use inline";
    return new ExtraWideBoolBool<u64 | null, u32 | null>(
      /* size */ optionU64Default(),
      /* compressedSize */ optionU64Default(),
      /* localOffset */ optionU64Default(),
      /* disk */ optionU32Default(),
    );
  }
}

export class Zip64 implements Value {
  constructor(
    readonly values: ExtraWideBoolBool<u64 | null, u32 | null>,
    public lacksSome: boolean,
    /** If the field can be read in two ways. */
    readonly otherOffset: u64 | null,
    readonly otherCompressedSize: u64 | null,
  ) {}

  static default(): Pinned<Zip64> {
    return new Zip64(
      /* values */ ExtraWideBoolBool.default(),
      /* lacksSome */ false,
      /* otherOffset */ null,
      /* otherCompressedSize */ null,
    );
  }

  /** For what is to be relied on. */
  checked(this: Pinned<Zip64>): Pinned<Zip64> {
    if (this.lacksSome) throw new ThrownErrorProblem({ kind: ProblemKind.TruncatedZip64Extra });
    const values = this.values;
    for (const item of [values.size, values.compressedSize, values.localOffset] as const) {
      if (item === null) continue;
      safeInteger(item);
    }
    return this;
  }
}

function takeValues(
  body: Bytes,
  present: ExtraWideBoolBool<boolean, boolean>,
  wanted: ExtraWideBoolBool<boolean, boolean>,
): ExtraWideBoolBool<u64 | null, u32 | null> {
  const take = (present: boolean, wanted: boolean): u64 | null => {
    let x: u64 | null | undefined;
    if (present) {
      const ref = new Ref<Bytes>(body);
      const result = u64Take(ref);
      body = ref.value;
      x = result;
    } else {
      x = undefined;
    }
    const value = x !== undefined ? x : null;
    return value !== null && wanted ? value : null;
  };
  const x = take(present.size, wanted.size);
  const x2 = take(present.compressedSize, wanted.compressedSize);
  const x3 = take(present.localOffset, wanted.localOffset);
  let x4: u32 | null | undefined;
  if (wanted.disk) {
    const ref = new Ref<Bytes>(body);
    const result = u32Take(ref);
    body = ref.value;
    x4 = result;
  } else {
    x4 = undefined;
  }
  return new ExtraWideBoolBool<u64 | null, u32 | null>(
    /* size */ x,
    /* compressedSize */ x2,
    /* localOffset */ x3,
    /* disk */ x4 !== undefined ? x4 : null,
  );
}

/** Of the field that most go by. None of the values if there is no such field: the largest number of 32 bits is a size like any other to some writers. */
export function zip64(extra: Bytes, wanted: ExtraWideBoolBool<boolean, boolean>): Pinned<Zip64> {
  if (!(wanted.size || wanted.compressedSize || wanted.localOffset || wanted.disk)) return Zip64.default();
  const fields = extraFields(extra);
  let found: [u16, Bytes] | null = null;
  for (let next = fields.next(); next !== null; next = fields.next()) {
    if (next[0] === ZIP64) {
      found = next;
      break;
    }
  }
  if (found === null) {
    if (fields.rest.length < 4) return Zip64.default();
    throw new ThrownErrorProblem({ kind: ProblemKind.MalformedExtra });
  }
  const first = found[1];
  const all: Pinned<Vec<Bytes>> = new Vec<Bytes>();
  for (let next = fields.next(); next !== null; next = fields.next()) {
    if (next[0] !== ZIP64) continue;
    all.push(next[1]);
  }
  let others = all.all();
  // zip-rs 7.2 leaves in front what it has kept the place with.
  let second: Bytes | null | undefined;
  if (isSame(first, flattened([kept(PLACEHOLDERS[0]), kept(PLACEHOLDERS[1])]))) {
    const left = others;
    if (left.length > 0) others = subarray(left, 1);
    second = left.length > 0 ? left[0] : null;
  } else {
    second = undefined;
  }
  const bytes = second !== undefined ? second : null;
  const zip642 = readZip64(bytes ?? first, wanted);
  // Some take the next field for what looks as if it were still missing.
  const x = u64(SEE_ZIP64_32);
  const looksMissing = x === zip642.values.compressedSize || x === zip642.values.localOffset;
  // Later versions leave one more behind with each copy.
  others = subarray(others, Math.min(looksMissing ? 0 : 7, others.length));
  const left2 = others;
  if (left2.length > 0) others = subarray(left2, 1);
  if (left2.length === 0) return zip642;
  throw new ThrownErrorProblem({ kind: ProblemKind.AmbiguousZip64Extra });
}

const PLACEHOLDERS: [Bytes, Bytes] = ((): [Bytes, Bytes] => {
  const first2 = bytesOf64(u64(SEE_ZIP64_32));
  return [first2, kept(first2)];
})();

export function readZip64(body: Bytes, wanted: ExtraWideBoolBool<boolean, boolean>): Pinned<Zip64> {
  const { size: wide, compressedSize: wide2, localOffset: wide3 } = wanted;
  const present = new ExtraWideBoolBool<boolean, boolean>(
    /* size */ true,
    /* compressedSize */ true,
    /* localOffset */ true,
    /* disk */ true,
  );
  // It should only have what is wanted. Some writers put in all there is, up to some point.
  const values = takeValues(body, wanted, wanted);
  const other = takeValues(body, present, wanted);
  let values2 = values;
  let other2 = other;
  let count = 0;
  for (const item of [wide, wide2, wide3] as const) {
    if (!item) continue;
    count++;
  }
  const wantedLen = 8 * count + 4 * bitOf(wanted.disk);
  if (body.length === wantedLen) {
    other2 = values2;
  } else if (body.length === 16 || body.length === 24 || body.length === 28) {
    const old = values2;
    values2 = other2;
    other2 = old;
  }
  const found = values2.size;
  const compressedSize = values2.compressedSize;
  const localOffset = values2.localOffset;
  const ifNot = (value: u64 | null, other: u64 | null): u64 | null => (other !== null && other !== value ? other : null);
  return new Zip64(
    values2,
    /* lacksSome */ !((found !== null) === wide && (compressedSize !== null) === wide2 && (localOffset !== null) === wide3) ||
      (values2.disk !== null) !== wanted.disk,
    ifNot(values2.localOffset, other2.localOffset),
    ifNot(values2.compressedSize, other2.compressedSize),
  );
}

export function writeZip64(out: Pinned<Buf>, values: [u64 | null, u64 | null, u64 | null]): void {
  const first = zeros(8);
  const body: Lasting<Bytes[]> = [first, kept(first), kept(first)];
  const vec: Pinned<Vec<u64>> = new Vec<u64>();
  for (const item of [values[0], values[1], values[2]] as const) {
    if (item === null) continue;
    vec.push(item);
  }
  const all = vec.all();
  const count = Math.min(3, all.length);
  let count2 = 0;
  for (let i = 0; i < count; i++) {
    const slot = body[i];
    store64(slot, 0, all[i]);
    count2++;
  }
  if (count2 === 0) return;
  write(out, ZIP64, flattened(subarray(body, 0, count2)));
}

/** All but what depends on where the entry is, what repeats the central header, and `except`. */
export function writeKept(out: Pinned<Buf>, extra: Bytes, except: (a: u16) => boolean): void {
  const iterator = extraFields(extra);
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const id = next[0];
    if (!!(id === ZIP64 || id === SIGNPOST || id === LIBARCHIVE)) continue;
    if (except(next[0])) continue;
    const [nextId, body] = next;
    write(out, nextId, body);
  }
}

/** Whether the central header only has the length of what the local one has, see `extrafld.txt`. */
export function isSummary(id: u16): boolean {
  "use inline";
  switch (id) {
    case 9:
    case 13133:
    case 17491:
    case 19521:
    case 25922:
    case 29761:
      return true;
    default:
      return false;
  }
}

/** What a local header tells in more detail than the central one. */
export function writeTimesAndOwners(out: Pinned<Buf>, extra: Bytes): void {
  // It can have a path in it.
  const maxLen = (id: u16): usize => {
    if (id === PKWARE_UNIX) return 0x1000;
    return 48;
  };
  const iterator = extraFields(extra);
  let count = 0;
  while (count < 6) {
    const next = iterator.next();
    if (next === null) break;
    const [id, body] = next;
    if (!(
      (id === IDS[0] || id === IDS[1] || id === IDS[2] || id === IDS[3] || id === IDS[4] || id === IDS[5]) &&
      body.length <= maxLen(id)
    ))
      continue;
    count++;
    const [nextId, nextBody] = next;
    write(out, nextId, nextBody);
  }
}

const IDS: Lasting<u16[]> = [NTFS, PKWARE_UNIX, EXTENDED_TIMESTAMP, INFO_ZIP_UNIX, INFO_ZIP_UNIX_2, INFO_ZIP_UNIX_3];

/** And the compression method */
export function aes(extra: Bytes): [Encryption, u16] | null {
  const iterator = extraFields(extra);
  const iterator2 = extraFields(extra);
  let found: Bytes | null = null;
  for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
    if (next[0] !== AES) continue;
    found = next[1];
    break;
  }
  const result: Bytes | null = found;
  if (result === null) return null;
  if (
    result.length >= 7 &&
    (result[0] === 1 || result[0] === 2) &&
    result[1] === 0 &&
    result[2] === ch("A") &&
    result[3] === ch("E") &&
    result[4] >= 1 &&
    result[4] <= 3
  ) {
    const version = result[0];
    const strength = result[4];
    const low = result[5];
    const high = result[6];
    const keyLen = (8 + ((8 * strength) & 255)) & 255;
    const hasCrc32 = version === 1;
    const method = low | (high << 8);
    return [{ kind: EncryptionKind.Aes, keyLen, hasCrc32 }, method];
  }
  return null;
}

/** Nobody can go by one that has no strength, which is what a writer has kept the place with. */
export function hasOneAesField(central: Bytes, local: Bytes): boolean {
  const iterator = extraFields(central);
  const iterator2 = extraFields(local);
  const all: Pinned<Vec<Bytes>> = new Vec<Bytes>();
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next[0] !== AES) continue;
    all.push(next[1]);
  }
  for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
    if (next[0] !== AES) continue;
    all.push(next[1]);
  }
  let bytess = all.all();
  const left = bytess;
  if (left.length > 0) bytess = subarray(left, 1);
  const first = left.length > 0 ? left[0] : null;
  let found: boolean = true;
  for (;;) {
    const left = bytess;
    if (!(left.length > 0)) break;
    bytess = subarray(left, 1);
    const it = left[0];
    if (!((first !== null && isSame(first, it)) || (4 < it.length && it[4] === 0))) {
      found = false;
      break;
    }
  }
  return found;
}

/** 4.6.9 */
export class UnicodePath implements Value {
  constructor(
    readonly version: u8,
    readonly hasCrc32OfName: boolean,
    readonly path: Bytes,
  ) {}

  /** An empty one says that the name is UTF-8, and is not counted as one. */
  isForName(): boolean {
    return this.hasCrc32OfName && this.path.length !== 0;
  }
}

/** Whether readers that look for a Unicode Path field all come to the same name. */
export function hasOneName(extra: Bytes, name: Bytes, flags: u16): boolean {
  const iterator = extraFields(extra);
  let found: boolean = true;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next[0] === UNICODE_PATH) {
      found = false;
      break;
    }
  }
  return found || unicodePathsAgree(extra, name, flags);
}

/** Whether it is UTF-8 to unzip, which only counts the bytes, with more of them for a character than it takes. */
function hasLongForms(bytes: Bytes): boolean {
  let hasOne: boolean = false;
  while (bytes.length > 0) {
    const first = bytes[0];
    const len = leadingOnesU8(first);
    const at = Math.max(len, 1);
    if (at <= bytes.length && at >= 1) {
      const more = bytes.subarray(1, at);
      const rest = bytes.subarray(at);
      if (len !== 1 && len <= 6 && more.every(x => leadingOnesU8(x) === 1)) {
        const start = first & (127 >> len);
        let sum: u32 = start;
        for (const item of more) sum = ((sum << 6) | (item & 63)) >>> 0;
        hasOne ||= len !== 0 && sum >>> Math.max(5 * len - 4, 7) === 0;
        bytes = rest;
        continue;
      }
    }
    return false;
  }
  return hasOne;
}

export const UNICODE_PATH_VERSION: u8 = 1;

export function marksAsUtf8(extra: Bytes, name: Bytes): boolean {
  let crc32: u32 | null = null as u32 | null;
  const iterator = extraFields(extra);
  let found: boolean = false;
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
      const crc322 = crc32!;
      return new UnicodePath(version, writtenFor === crc322, path);
    };
    const it = f(next);
    if (it === null) continue;
    if (it.version === UNICODE_PATH_VERSION && it.hasCrc32OfName && it.path.length === 0) {
      found = true;
      break;
    }
  }
  return found && isValidUtf8(name);
}

function unicodePathsAgree(extra: Bytes, name: Bytes, flags: u16): boolean {
  "use noinline";
  let crc32: u32 | null = null as u32 | null;
  const iterator = extraFields(extra);
  const all: Pinned<Vec<UnicodePath>> = new Vec<UnicodePath>();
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
      const crc322 = crc32!;
      return new UnicodePath(version, writtenFor === crc322, path);
    };
    const it = f(next);
    if (it === null) continue;
    all.push(it);
  }
  let unicodePaths = all.all();
  const left = unicodePaths;
  if (!(left.length > 0)) return true;
  const first = left[0].path;
  // Some do not look if the name is flagged as UTF-8.
  const isUtf82 = (flags & UTF8) !== 0 && isValidUtf8(name);
  let crc322: u32 | null = null;
  const iterator2 = extraFields(extra);
  let crc323: u32 | null = null as u32 | null;
  const iterator3 = extraFields(extra);
  let found: Bytes | null = null;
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
    if (!(it.version === UNICODE_PATH_VERSION && it.isForName())) continue;
    const slice = it.path;
    if (!isValidUtf8(slice)) continue;
    found = slice;
    break;
  }
  const taken2: Bytes | null = found;
  const taken = taken2 !== null && !isUtf82 ? taken2 : name;
  // zip takes two bytes for the last character of ASCII.
  let isTaken = !hasLongForms(taken);
  if (isTaken) {
    isTaken = isSame(first, taken);
    if (!isTaken) {
      const iterator = split(first, letters("\xc1\xbf"));
      const iterator2 = split(taken, letters("\x7f"));
      const vec: Pinned<Vec<Bytes>> = new Vec<Bytes>();
      for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        vec.push(next);
      }
      const vec2: Pinned<Vec<Bytes>> = new Vec<Bytes>();
      for (let next = iterator2.iteratorNext(); next !== null; next = iterator2.iteratorNext()) {
        vec2.push(next);
      }
      isTaken = isSameList(vec.all(), vec2.all(), (x, y) => isSame(x, y));
    }
  }
  // Some take any version, and some take a field to be written for the one in front of it.
  if (!(!isAscii(taken) || mayStandFor(name, taken))) return false;
  let holds: boolean = true;
  for (;;) {
    const left = unicodePaths;
    if (!(left.length > 0)) break;
    unicodePaths = subarray(left, 1);
    const it = left[0];
    if (!(isSame(it.path, first) && (!it.isForName() || isTaken))) {
      holds = false;
      break;
    }
  }
  return holds;
}
