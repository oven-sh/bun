"use on demand";
import { wyhash11 } from "../../hash/wyhash.ts";
import { Buf, bytesOf32, bytesOf64, utf8Of, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isSame } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { Formatter, displayed } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { type Aim, aim, aimed } from "../../rust/pointers.ts";
import { addressOfBytes, ch, ctz64, int, latin1, letters, load32, load64, store64, u64, wrapU64 } from "dough";
import { formatJsonStringUtf8 } from "../bun-core/fmt.ts";
import { indexOfAny, order } from "../bun-core/string/immutable.ts";
import { type IdentityContext, OfIdentityContextU64, identityContextCtxHash_U64 } from "../collections/identity-context.ts";
import { HashMap } from "../collections/zig-hash-map.ts";
import { stringDefault1 } from "../common/answers.ts";
import { OfU642 } from "../common/manuals.ts";
import { unpack8 } from "../common/members.ts";
import { OF_TEXT_TABLE } from "../common/tables.ts";
import type { StringBuilder } from "../install/lockfile.ts";
import { Utf8Chunks } from "../model/core/str/lossy.ts";
import { hash } from "../wyhash/index.ts";

export function loadExternalString(from: Bytes, at: usize): ExternalString {
  return new ExternalString([load64(from, at)], load64(from, at + 8));
}

export function stringSlicableSlice(self: SemverStringString, buf: Bytes): Bytes {
  return stringSlice(self, buf);
}

/**
 * Convenience wrapper for `append::<String>` so callers
 * don't each need a local adapter trait.
 */
export function appendString(self: Pinned<StringBuilder>, s: Bytes): SemverStringString {
  return self.append<SemverStringString, typeof OfU642>(s, OfU642);
}

/** Convenience wrapper for `append::<ExternalString>`. */
export function appendExternalString(self: Pinned<StringBuilder>, s: Bytes): ExternalString {
  return self.append<ExternalString, typeof ExternalString>(s, ExternalString);
}

export class SlicedString implements Value {
  constructor(
    readonly buf: Bytes,
    readonly slice: Bytes,
  ) {}

  static init(buf: Bytes, slice: Bytes): SlicedString {
    return new SlicedString(buf, slice);
  }

  external(): ExternalString {
    "use inline";
    return ExternalString.init(this.buf, this.slice, wyhash11(0n, this.slice));
  }

  value(): SemverStringString {
    return stringInit(this.buf, this.slice);
  }

  sub(input: Bytes): SlicedString {
    return new SlicedString(this.buf, input);
  }
}

export class ExternalString implements Value {
  constructor(
    readonly value: SemverStringString,
    readonly hash: u64,
  ) {}

  static default(): ExternalString {
    return ExternalString.default2();
  }

  store(to: Bytes, at: usize): void {
    store64(to, at, load64(to, at) | this.value[0]);
    store64(to, at + 8, load64(to, at + 8) | this.hash);
  }

  static default2(): ExternalString {
    return new ExternalString([0n], 0n);
  }

  fmt(buf: Bytes): SemverStringFormatter {
    return stringFmt(this.value, buf);
  }

  order(rhs: ExternalString, lhsBuf: Bytes, rhsBuf: Bytes): int {
    return stringOrder(this.value, rhs.value, lhsBuf, rhsBuf);
  }

  isInline(): boolean {
    return stringIsInline(this.value);
  }

  isEmpty(): boolean {
    return stringIsEmpty(this.value);
  }

  len(): usize {
    return stringLen(this.value);
  }

  static init(buf: Bytes, in_: Bytes, hash: u64): ExternalString {
    return new ExternalString(stringInit(buf, in_), hash);
  }

  slice(buf: Bytes): Bytes {
    return stringSlice(this.value, buf);
  }

  static fromInit(allocated: Bytes, slice_: Bytes, hash: u64): ExternalString {
    return ExternalString.init(allocated, slice_, hash);
  }

  static fromPooled(value: SemverStringString, hash: u64): ExternalString {
    return new ExternalString(value, hash);
  }
}

/** String type that stores either an offset/length into an external buffer or a string inline directly */
export type SemverStringString = [u64];

const MAX_ADDRESSABLE_SPACE_MASK: u64 = 0x7fffffffffffffffn; // (1n << 63) - 1n

const STRING_MAX_INLINE_LEN: usize = 8;
export const STRING_EMPTY: SemverStringString = [0n];

/**
 * Create an inline string (`init`'s
 * pointer-packing path keeps this from being a `const fn`).
 */
export function stringFrom(inlinableBuffer: Bytes): SemverStringString {
  return stringInit(inlinableBuffer, inlinableBuffer);
}

export function stringFmt(self: SemverStringString, buf: Bytes): SemverStringFormatter {
  return new SemverStringFormatter(self, buf);
}

/** Escapes for json. Defaults to quoting the string. */
export function stringFmtJson(self: SemverStringString, buf: Bytes, opts: boolean): JsonFormatter {
  return new JsonFormatter(self, buf, opts);
}

export function stringFmtStorePath(self: SemverStringString, buf: Bytes): StorePathFormatter {
  return fmtStorePath(stringSlice(self, buf));
}

export function stringOrder(self: SemverStringString, rhs: SemverStringString, lhsBuf: Bytes, rhsBuf: Bytes): int {
  "use inline";
  return order(stringSlice(self, lhsBuf), stringSlice(rhs, rhsBuf));
}

function stringCanInline(buf: Bytes): boolean {
  "use inline";
  switch (buf.length) {
    case 0:
    case 1:
    case 2:
    case 3:
    case 4:
    case 5:
    case 6:
    case 7:
      return true;
    case 8:
      return (buf[STRING_MAX_INLINE_LEN - 1] & 128) === 0;
    default:
      return false;
  }
}

export function stringIsInline(self: SemverStringString): boolean {
  "use inline";
  return (int(self[0] >> 56n) & 128) === 0;
}

export function stringSliced(self: SemverStringString, buf: Bytes): SlicedString {
  "use inline";
  if (stringIsInline(self)) {
    const s = stringSlice(self, NOTHING);
    return SlicedString.init(s, s);
  }
  return SlicedString.init(buf, stringSlice(self, buf));
}

export function stringInit(buf: Bytes, in_: Bytes): SemverStringString {
  switch (in_.length) {
    case 0:
      return [0n];
    case 1:
      return [wrapU64(u64(in_[0]) << 0n)];
    case 2:
      return [wrapU64(u64(in_[0]) << 0n) | wrapU64(u64(in_[1]) << 8n)];
    case 3:
      return [wrapU64(u64(in_[0]) << 0n) | wrapU64(u64(in_[1]) << 8n) | wrapU64(u64(in_[2]) << 16n)];
    case 4:
      return [wrapU64(u64(in_[0]) << 0n) | wrapU64(u64(in_[1]) << 8n) | wrapU64(u64(in_[2]) << 16n) | wrapU64(u64(in_[3]) << 24n)];
    case 5:
      return [
        wrapU64(u64(in_[0]) << 0n) |
          wrapU64(u64(in_[1]) << 8n) |
          wrapU64(u64(in_[2]) << 16n) |
          wrapU64(u64(in_[3]) << 24n) |
          wrapU64(u64(in_[4]) << 32n),
      ];
    case 6:
      return [
        wrapU64(u64(in_[0]) << 0n) |
          wrapU64(u64(in_[1]) << 8n) |
          wrapU64(u64(in_[2]) << 16n) |
          wrapU64(u64(in_[3]) << 24n) |
          wrapU64(u64(in_[4]) << 32n) |
          wrapU64(u64(in_[5]) << 40n),
      ];
    case 7:
      return [
        wrapU64(u64(in_[0]) << 0n) |
          wrapU64(u64(in_[1]) << 8n) |
          wrapU64(u64(in_[2]) << 16n) |
          wrapU64(u64(in_[3]) << 24n) |
          wrapU64(u64(in_[4]) << 32n) |
          wrapU64(u64(in_[5]) << 40n) |
          wrapU64(u64(in_[6]) << 48n),
      ];
    case 8:
      // If they use the final bit, then it's a big string.
      // This should only happen for non-ascii strings that are exactly 8 bytes.
      // so that's an edge-case
      if (in_[STRING_MAX_INLINE_LEN - 1] >= 128) {
        const ptrBits = Pointer.init(buf, in_).toBits();
        const packed: u64 = (ptrBits & MAX_ADDRESSABLE_SPACE_MASK) | 0x8000000000000000n;
        return [packed];
      }
      return [
        wrapU64(u64(in_[0]) << 0n) |
          wrapU64(u64(in_[1]) << 8n) |
          wrapU64(u64(in_[2]) << 16n) |
          wrapU64(u64(in_[3]) << 24n) |
          wrapU64(u64(in_[4]) << 32n) |
          wrapU64(u64(in_[5]) << 40n) |
          wrapU64(u64(in_[6]) << 48n) |
          wrapU64(u64(in_[7]) << 56n),
      ];
    default: {
      const ptrBits = Pointer.init(buf, in_).toBits();
      const packed: u64 = (ptrBits & MAX_ADDRESSABLE_SPACE_MASK) | 0x8000000000000000n;
      return [packed];
    }
  }
}

function stringInitInline(in_: Bytes): SemverStringString {
  switch (in_.length) {
    case 0:
      return [0n];
    case 1:
      return [wrapU64(u64(in_[0]) << 0n)];
    case 2:
      return [wrapU64(u64(in_[0]) << 0n) | wrapU64(u64(in_[1]) << 8n)];
    case 3:
      return [wrapU64(u64(in_[0]) << 0n) | wrapU64(u64(in_[1]) << 8n) | wrapU64(u64(in_[2]) << 16n)];
    case 4:
      return [wrapU64(u64(in_[0]) << 0n) | wrapU64(u64(in_[1]) << 8n) | wrapU64(u64(in_[2]) << 16n) | wrapU64(u64(in_[3]) << 24n)];
    case 5:
      return [
        wrapU64(u64(in_[0]) << 0n) |
          wrapU64(u64(in_[1]) << 8n) |
          wrapU64(u64(in_[2]) << 16n) |
          wrapU64(u64(in_[3]) << 24n) |
          wrapU64(u64(in_[4]) << 32n),
      ];
    case 6:
      return [
        wrapU64(u64(in_[0]) << 0n) |
          wrapU64(u64(in_[1]) << 8n) |
          wrapU64(u64(in_[2]) << 16n) |
          wrapU64(u64(in_[3]) << 24n) |
          wrapU64(u64(in_[4]) << 32n) |
          wrapU64(u64(in_[5]) << 40n),
      ];
    case 7:
      return [
        wrapU64(u64(in_[0]) << 0n) |
          wrapU64(u64(in_[1]) << 8n) |
          wrapU64(u64(in_[2]) << 16n) |
          wrapU64(u64(in_[3]) << 24n) |
          wrapU64(u64(in_[4]) << 32n) |
          wrapU64(u64(in_[5]) << 40n) |
          wrapU64(u64(in_[6]) << 48n),
      ];
    case 8:
      return [
        wrapU64(u64(in_[0]) << 0n) |
          wrapU64(u64(in_[1]) << 8n) |
          wrapU64(u64(in_[2]) << 16n) |
          wrapU64(u64(in_[3]) << 24n) |
          wrapU64(u64(in_[4]) << 32n) |
          wrapU64(u64(in_[5]) << 40n) |
          wrapU64(u64(in_[6]) << 48n) |
          wrapU64(u64(in_[7]) << 56n),
      ];
    default:
      unreachable();
  }
}

export function stringInitAppendIfNeeded(buf: Pinned<Buf>, in_: Bytes): [u64] {
  switch (in_.length) {
    case 0:
      return [0n];
    case 1:
      return [wrapU64(u64(in_[0]) << 0n)];
    case 2:
      return [wrapU64(u64(in_[0]) << 0n) | wrapU64(u64(in_[1]) << 8n)];
    case 3:
      return [wrapU64(u64(in_[0]) << 0n) | wrapU64(u64(in_[1]) << 8n) | wrapU64(u64(in_[2]) << 16n)];
    case 4:
      return [wrapU64(u64(in_[0]) << 0n) | wrapU64(u64(in_[1]) << 8n) | wrapU64(u64(in_[2]) << 16n) | wrapU64(u64(in_[3]) << 24n)];
    case 5:
      return [
        wrapU64(u64(in_[0]) << 0n) |
          wrapU64(u64(in_[1]) << 8n) |
          wrapU64(u64(in_[2]) << 16n) |
          wrapU64(u64(in_[3]) << 24n) |
          wrapU64(u64(in_[4]) << 32n),
      ];
    case 6:
      return [
        wrapU64(u64(in_[0]) << 0n) |
          wrapU64(u64(in_[1]) << 8n) |
          wrapU64(u64(in_[2]) << 16n) |
          wrapU64(u64(in_[3]) << 24n) |
          wrapU64(u64(in_[4]) << 32n) |
          wrapU64(u64(in_[5]) << 40n),
      ];
    case 7:
      return [
        wrapU64(u64(in_[0]) << 0n) |
          wrapU64(u64(in_[1]) << 8n) |
          wrapU64(u64(in_[2]) << 16n) |
          wrapU64(u64(in_[3]) << 24n) |
          wrapU64(u64(in_[4]) << 32n) |
          wrapU64(u64(in_[5]) << 40n) |
          wrapU64(u64(in_[6]) << 48n),
      ];
    case 8:
      // If they use the final bit, then it's a big string.
      // This should only happen for non-ascii strings that are exactly 8 bytes.
      // so that's an edge-case
      if (in_[STRING_MAX_INLINE_LEN - 1] >= 128) return stringInitAppend(buf, in_);
      return [
        wrapU64(u64(in_[0]) << 0n) |
          wrapU64(u64(in_[1]) << 8n) |
          wrapU64(u64(in_[2]) << 16n) |
          wrapU64(u64(in_[3]) << 24n) |
          wrapU64(u64(in_[4]) << 32n) |
          wrapU64(u64(in_[5]) << 40n) |
          wrapU64(u64(in_[6]) << 48n) |
          wrapU64(u64(in_[7]) << 56n),
      ];
    default:
      return stringInitAppend(buf, in_);
  }
}

function stringInitAppend(buf: Pinned<Buf>, in_: Bytes): [u64] {
  // Vec::extend_from_slice
  // panics on OOM under the global mimalloc allocator instead of returning an error.
  buf.add(in_);
  const items = buf.bytes();
  const inBuf = cut(items, items.length - in_.length);
  const ptrBits = Pointer.init(items, inBuf).toBits();
  const packed: u64 = (ptrBits & MAX_ADDRESSABLE_SPACE_MASK) | 0x8000000000000000n;
  return [packed];
}

export function stringEql(self: SemverStringString, that: SemverStringString, thisBuf: Bytes, thatBuf: Bytes): boolean {
  if (stringIsInline(self) && stringIsInline(that)) return self[0] === that[0];
  if (stringIsInline(self) !== stringIsInline(that)) return false;
  const a = stringPtr(self);
  const b = stringPtr(that);
  const { off: aOff, len: aLen } = a;
  const { off: bOff, len: bLen } = b;
  // Binary lockfiles raw-cast these offsets from disk; bounds-check in release.
  // OOB handles must not normalize to "" (would make corrupt entries match).
  const to = aOff + aLen;
  const to2 = bOff + bLen;
  if (aOff <= to && to <= thisBuf.length && bOff <= to2 && to2 <= thatBuf.length) {
    const a = cut(thisBuf, aOff, to);
    const b = cut(thatBuf, bOff, to2);
    return isSame(a, b);
  }
  return false;
}

export function stringIsEmpty(self: SemverStringString): boolean {
  return self[0] === 0n;
}

export function stringLen(self: SemverStringString): usize {
  // Edgecase: string that starts with a 0 byte will be considered empty.
  if ((int(self[0] >> 56n) & 128) === 0) return stringInlineLen(self);
  const ptr_ = stringPtr(self);
  return ptr_.len;
}

/** Length of an inline string: index of the first NUL byte, or 8. */
function stringInlineLen(self: SemverStringString): usize {
  "use inline";
  const bits = self[0];
  const zeroBytes: u64 = wrapU64(bits - 0x101010101010101n) & wrapU64(~bits) & 0x8080808080808080n;
  return Math.trunc(ctz64(zeroBytes) / 8);
}

export function stringPtr(self: SemverStringString): Pointer {
  "use inline";
  const bits = self[0];
  // mask off bit 63
  const masked: u64 = bits & MAX_ADDRESSABLE_SPACE_MASK;
  return Pointer.fromBits(masked);
}

/**
 * Returns false if the offset and length, which may come from a file, reach past the end
 * of `buf`. `slice` returns "" for such a string.
 */
export function stringIsWithin(self: SemverStringString, buf: Bytes): boolean {
  "use inline";
  const ptr_ = stringPtr(self);
  return stringIsInline(self) || ptr_.off + ptr_.len <= buf.length;
}

export function stringSlice(self: SemverStringString, buf: Bytes): Bytes {
  // Edgecase: string that starts with a 0 byte will be considered empty.
  if ((int(self[0] >> 56n) & 128) === 0) return cut(unpack8(self), 0, stringInlineLen(self));
  const ptr_ = stringPtr(self);
  const off = ptr_.off;
  // Binary lockfiles raw-cast these offsets from disk; bounds-check in release.
  const to = off + ptr_.len;
  return off <= to && to <= buf.length ? cut(buf, off, to) : NOTHING;
}

export class SemverStringBuf implements Value {
  constructor(
    public bytes: Pinned<Buf>,
    readonly pool: Pinned<StringPool>,
  ) {}

  append(this: Pinned<SemverStringBuf>, str: Bytes): [u64] {
    if (stringCanInline(str)) return stringInitInline(str);
    return this.appendWithHash(str, builderStringHash(str));
  }

  appendWithHash(this: Pinned<SemverStringBuf>, str: Bytes, hash: u64): [u64] {
    if (stringCanInline(str)) return stringInitInline(str);
    const entry = this.pool.getOrPut(hash);
    if (entry.foundExisting) {
      // Equal hashes don't mean equal strings, so the second string isn't added to the
      // pool.
      if (isSame(stringSlice(aimed(entry.valuePtr), this.bytes.bytes()), str)) return aimed<[u64]>(entry.valuePtr);
      return stringInitAppend(this.bytes, str);
    }
    // new entry
    const new_ = stringInitAppend(this.bytes, str);
    const to = entry.valuePtr;
    aim<[u64]>(to, new_);
    return new_;
  }

  appendExternal(this: Pinned<SemverStringBuf>, str: Bytes): ExternalString {
    return this.appendExternalWithHash(str, builderStringHash(str));
  }

  appendExternalWithHash(this: Pinned<SemverStringBuf>, str: Bytes, hash: u64): ExternalString {
    return new ExternalString(this.appendWithHash(str, hash), hash);
  }
}

export class SemverStringFormatter implements Value {
  constructor(
    readonly str: SemverStringString,
    readonly buf: Bytes,
  ) {}

  fmt(f: Formatter): true | null {
    "use inline";
    f.add(asUtf8(stringSlice(this.str, this.buf)));
    return true;
  }
}

export function jsonFormatterOptionsDefault(): boolean {
  return true;
}

class JsonFormatter implements Value {
  constructor(
    readonly str: SemverStringString,
    readonly buf: Bytes,
    readonly opts: boolean,
  ) {}

  fmt(f: Formatter): true | null {
    "use inline";
    f.add(displayed(formatJsonStringUtf8(stringSlice(this.str, this.buf), this.opts)));
    return true;
  }
}

class StorePathFormatter implements Value {
  constructor(readonly bytes: Bytes) {}

  fmt(f: Formatter): true | null {
    const iterator: Pinned<Utf8Chunks> = new Utf8Chunks(this.bytes);
    for (let chunk = iterator.next(); chunk !== null; chunk = iterator.next()) {
      // `?` is the query-string delimiter in module resolution, and it's invalid in
      // Windows filenames.
      let rest = latin1(chunk.valid);
      for (;;) {
        const i = indexOfAny(bytesNear(rest), letters("/\\:#?"));
        if (i === null) break;
        f.add(rest.slice(0, i));
        f.add(utf8Of(ch("+")));
        rest = rest.slice(i + 1);
      }
      f.add(rest);
      for (const c of chunk.invalid) f.add(utf8Of(c));
    }
    return true;
  }
}

/** Spells `bytes` as a single path component of the isolated store. */
export function fmtStorePath(bytes: Bytes): StorePathFormatter {
  return new StorePathFormatter(bytes);
}

export class ArrayHashContext implements Value {
  constructor(
    readonly argBuf: Bytes,
    readonly existingBuf: Bytes,
  ) {}

  eql(arg: SemverStringString, existing: SemverStringString, given: usize): boolean {
    return stringEql(arg, existing, this.argBuf, this.existingBuf);
  }

  hash(arg: SemverStringString): u32 {
    "use inline";
    const str = stringSlice(arg, this.argBuf);
    return int(hash(str) & 0xffffffffn);
  }

  hashStringString(key: SemverStringString): u32 {
    return this.hash(key);
  }

  arrayHashAdapterEql(a: SemverStringString, b: SemverStringString, bIndex: usize): boolean {
    return this.eql(a, b, bIndex);
  }
}

class Pointer implements Value {
  constructor(
    readonly off: u32,
    readonly len: u32,
  ) {}

  static init(buf: Bytes, in_: Bytes): Pointer {
    "use inline";
    return new Pointer((addressOfBytes(in_) - addressOfBytes(buf)) >>> 0, in_.length >>> 0);
  }

  /**
   * Bit-reinterpret as `u64`. `#[repr(C)]` lays out `off` at byte
   * offset 0 and `len` at offset 4; composing via native-endian byte arrays is
   * byte-identical to a raw bitcast.
   */
  toBits(): u64 {
    "use inline";
    const b = zeros(8);
    b.set(bytesOf32(this.off));
    b.set(bytesOf32(this.len), 4);
    return load64(b, 0);
  }

  /** Inverse of `toBits`. */
  static fromBits(bits: u64): Pointer {
    "use inline";
    const b = bytesOf64(bits);
    return new Pointer(load32(b, 0), load32(b, 4));
  }
}

export function stringFromInit(allocated: Bytes, slice_: Bytes, hash: u64): SemverStringString {
  return stringInit(allocated, slice_);
}

export function stringFromPooled(value: SemverStringString, hash: u64): SemverStringString {
  return value;
}

export class StringPool implements Value {
  constructor(readonly map: Inline<Pinned<HashMap<u64, SemverStringString, IdentityContext<u64>, typeof OfIdentityContextU64>>>) {}

  become(this: Pinned<StringPool>, other: StringPool): void {
    this.map.become(other.map);
  }

  moved(): StringPool {
    return new StringPool(this.map.moved());
  }

  static default(): StringPool {
    return new StringPool(HashMap.default2(OfIdentityContextU64));
  }

  getOrPut(this: Pinned<StringPool>, hash: u64): StringPoolEntry {
    "use inline";
    const gpe = this.map.getOrPut(hash, stringDefault1);
    const to = gpe.valuePtr;
    return new StringPoolEntry(gpe.foundExisting, to);
  }

  contains(this: Pinned<StringPool>, hash: u64): boolean {
    return this.map.containsKey(hash, identityContextCtxHash_U64);
  }

  /** Number of slots reservable without rehash. */
  capacity(this: Pinned<StringPool>): usize {
    return this.map.capacity();
  }

  /**
   * Pre-reserve so `n` entries
   * fit without rehash.
   */
  ensureTotalCapacity(this: Pinned<StringPool>, n: usize): void {
    this.map.ensureTotalCapacity(n);
  }
}

class StringPoolEntry implements Value {
  constructor(
    readonly foundExisting: boolean,
    readonly valuePtr: Aim<SemverStringString>,
  ) {}
}

export class Builder implements Value {
  constructor(
    public len: usize,
    public cap: usize,
    public ptr: Bytes | null,
    readonly stringPool: Inline<Pinned<StringPool>>,
  ) {}

  count(this: Pinned<Builder>, slice_: Bytes): void {
    this.countWithHash(slice_, stringCanInline(slice_) ? 0xffffffffffffffffn : builderStringHash(slice_));
  }

  countWithHash(this: Pinned<Builder>, slice_: Bytes, hash: u64): void {
    "use inline";
    if (stringCanInline(slice_)) return;
    if (!this.stringPool.contains(hash)) this.cap += slice_.length;
  }

  allocatedSlice(this: Pinned<Builder>): Bytes {
    "use inline";
    // caller guarantees allocate() ran when cap > 0
    if (this.cap > 0) return cut(this.ptr!, 0, this.cap);
    return OF_TEXT_TABLE;
  }

  append<
    T,
    TClass extends { fromInit(allocated: Bytes, slice_: Bytes, hash: u64): T; fromPooled(value2: SemverStringString, hash: u64): T },
  >(this: Pinned<Builder>, slice_: Bytes, classOfT: TClass): T {
    return this.appendWithHash<T, TClass>(slice_, builderStringHash(slice_), classOfT);
  }

  appendWithoutPool<T, TClass extends { fromInit(allocated: Bytes, slice_: Bytes, hash: u64): T }>(
    this: Pinned<Builder>,
    slice_: Bytes,
    hash: u64,
    classOfT: TClass,
  ): T {
    if (stringCanInline(slice_)) return classOfT.fromInit(this.allocatedSlice(), slice_, hash);
    // didn't count everything
    // must call allocate first
    // reshaped for borrowck
    const { len: start, cap: end } = this;
    const ptr = this.ptr;
    if (ptr === null) unreachable();
    const dst = cut(ptr, start, end);
    dst.set(slice_);
    this.len += slice_.length;
    const allocated = cut(this.ptr!, 0, this.cap);
    const finalSlice = cut(allocated, start, start + slice_.length);
    return classOfT.fromInit(allocated, finalSlice, hash);
  }

  appendWithHash<
    T,
    TClass extends { fromInit(allocated: Bytes, slice_: Bytes, hash: u64): T; fromPooled(value2: SemverStringString, hash: u64): T },
  >(this: Pinned<Builder>, slice_: Bytes, hash: u64, classOfT: TClass): T {
    if (stringCanInline(slice_)) return classOfT.fromInit(this.allocatedSlice(), slice_, hash);
    // didn't count everything
    // must call allocate first
    // reshaped for borrowck — get_or_put borrows self.string_pool while we also need
    // &mut self.ptr; capture scalars first, then re-borrow.
    const { len: start, cap } = this;
    const stringEntry = this.stringPool.getOrPut(hash);
    if (stringEntry.foundExisting) {
      const allocated = cut(this.ptr!, 0, cap);
      if (!isSame(stringSlice(aimed(stringEntry.valuePtr), allocated), slice_)) {
        return this.appendWithoutPool<T, TClass>(slice_, hash, classOfT);
      }
    } else {
      const ptr = this.ptr;
      if (ptr === null) unreachable();
      const dst = cut(ptr, start, cap);
      dst.set(slice_);
      this.len += slice_.length;
      const allocated = cut(this.ptr!, 0, cap);
      const finalSlice = cut(allocated, start, start + slice_.length);
      const to = stringEntry.valuePtr;
      aim<[u64]>(to, stringInit(allocated, finalSlice));
    }
    return classOfT.fromPooled(aimed(stringEntry.valuePtr), hash);
  }
}

export function builderStringHash(buf: Bytes): u64 {
  "use noinline";
  return wyhash11(0n, buf);
}
