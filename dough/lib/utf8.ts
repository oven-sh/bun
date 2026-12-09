import { $bringIn, readAt } from "./calls.ts";
import type { Descriptor } from "./descriptor.ts";
import { $addressOf, $bytesOf, $bytesOfUnits, $ctz64, $isPreserved, $lent, $mayLend, $offBy } from "./primitives.ts";
import { $typedCopy, $typedSame, $typedStale, $typedSub, $unitsOf } from "./primitives.ts";
import { load32, load64 } from "./memory.ts";
import { load, or, popcount64, simd128, topBits } from "./simd.ts";
import * as V from "../bun/simd/utf8.ts";

const MOST = 2147483647;
const TOPS: u64 = 0x8080808080808080n;
const HALVES: u64 = 0x0001000100010001n;
const NOT_ASCII: u64 = 0xff80ff80ff80ff80n;
const REPLACEMENT = 0xfffd;
/** From this many bytes on, vectors go first. */
const LONG = 32;

/** 1 in each unit of which the lowest fifteen bits are not all zero. The highest is. */
function nonzero(x: u64): u64 {
  "use inline";
  return (wrapU64(x + 0x7fff7fff7fff7fffn) >> 15n) & HALVES;
}

function asciiLength(bytes: Uint8Array): int {
  if (bytes.length >= LONG) return V.asciiLength(bytes);
  let i = 0;
  for (; i + 8 <= bytes.length; i += 8) {
    const high = load64(bytes, i) & TOPS;
    if (high !== 0n) return i + ($ctz64(high) >> 3);
  }
  while (i < bytes.length && bytes[i] < 128) i++;
  return i;
}

function isAscii(bytes: Uint8Array): boolean {
  "use inline";
  const n = bytes.length;
  if (n > 64) return V.asciiLength(bytes) === n;
  if (n >= 16) {
    const ends = or(load(simd128(), bytes, 0), load(simd128(), bytes, n - 16));
    return topBits(n > 32 ? or(ends, or(load(simd128(), bytes, 16), load(simd128(), bytes, n - 32))) : ends) === 0n;
  }
  if (n >= 8) return ((load64(bytes, 0) | load64(bytes, n - 8)) & TOPS) === 0n;
  if (n >= 4) return ((load32(bytes, 0) | load32(bytes, n - 4)) & 0x80808080) === 0;
  return n === 0 || (bytes[0] | bytes[n >> 1] | bytes[n - 1]) < 128;
}

function roomForUnits(count: int): Int<0, 2147483647> {
  if (count > MOST || (count > 65536 && !hasRoomFor(count * 2))) throw new RangeError("Out of memory");
  return count;
}

// ── from bytes ──

/** It was valid, and no byte was above 0xc3. How many units that makes, or -1 if they do not fit. */
function decodeNarrow(bytes: Uint8Array, out: Uint8Array): int {
  const far = bytes.length >= LONG ? V.decodeNarrow(bytes, out) : new V.Progress(0, 0);
  let o = far.written;
  for (let i = far.read; i < bytes.length; ) {
    if (i + 8 <= bytes.length && o + 8 <= out.length) {
      const word = load64(bytes, i);
      const plain = $ctz64(word & TOPS) >> 3;
      store64(out, o, word);
      i += plain;
      o += plain;
      if (plain === 8) continue;
    }
    const b = bytes[i++];
    if (o >= out.length || (b >= 128 && i >= bytes.length)) return -1;
    out[o++] = b < 128 ? b : (b << 6) | (bytes[i++] & 63);
  }
  return o;
}

function takesThree(c: u16): boolean {
  "use inline";
  return c >= 0x800 && (c & 0xf800) !== 0xd800;
}

function sizeAfter(b: u8): Int<0, 4> {
  return b < 0xc2 || b > 0xf4 ? 0 : b < 0xe0 ? 2 : b < 0xf0 ? 3 : 4;
}

/** How many bytes from `at` on, where one is that is not ASCII, can be the beginning of one character. At least one. */
function fitting(bytes: Uint8Array, at: int): int {
  const b = bytes[at];
  let least = b === 0xe0 ? 0xa0 : b === 0xf0 ? 0x90 : 0x80;
  let most = b === 0xed ? 0x9f : b === 0xf4 ? 0x8f : 0xbf;
  let n = 1;
  for (; n < sizeAfter(b) && at + n < bytes.length && bytes[at + n] >= least && bytes[at + n] <= most; n++) {
    least = 0x80;
    most = 0xbf;
  }
  return n;
}

function spread(four: u64): u64 {
  "use inline";
  const x = wrapU64(four | (four << 16n)) & 0x0000ffff0000ffffn;
  return wrapU64(x | (x << 8n)) & 0x00ff00ff00ff00ffn;
}

/** How many units that makes, or -1 if they do not fit. */
function decodeWide(bytes: Uint8Array, out: Uint8Array, isValid: boolean): int {
  const far = isValid && bytes.length >= LONG ? V.decodeWide(bytes, out) : new V.Progress(0, 0);
  let i = far.read;
  let o = far.written;
  for (;;) {
    while (i + 8 <= bytes.length && o + 16 <= out.length) {
      const word = load64(bytes, i);
      if ((word & 0x80n) === 0n) {
        const plain = $ctz64(word & TOPS) >> 3;
        store64(out, o, spread(word & 0xffffffffn));
        store64(out, o + 8, spread(word >> 32n));
        i += plain;
        o += plain * 2;
        if (plain < 8 || i + 16 > bytes.length || ((load64(bytes, i) | load64(bytes, i + 8)) & TOPS) !== 0n) continue;
        const run = asciiLength(bytes.subarray(i));
        if (o + run * 2 > out.length) return -1;
        V.widen(bytes.subarray(i, i + run), out.subarray(o));
        i += run;
        o += run * 2;
      } else if ((word & 0xc0e0n) === 0x80c0n) {
        const wrong = ((word & 0xc0e0c0e0c0e0c0e0n) ^ 0x80c080c080c080c0n) | (nonzero(word & 0x001e001e001e001en) ^ HALVES);
        const count = ($ctz64(wrong) >> 4) * 2;
        if (count === 0) break;
        store64(out, o, wrapU64((word & 0x001f001f001f001fn) << 6n) | ((word >> 8n) & 0x003f003f003f003fn));
        i += count;
        o += count;
      } else if ((word & 0xc0c0f0c0c0f0n) === 0x8080e08080e0n) {
        const both = wrapU64((word & 0x0f00000fn) << 12n) | ((word & 0x3f00003f00n) >> 2n) | ((word >> 16n) & 0x3f00003fn);
        const first = int(both & 0xffffn);
        const second = int((both >> 24n) & 0xffffn);
        if (!takesThree(first) || !takesThree(second)) break;
        store32(out, o, (first | (second << 16)) >>> 0);
        i += 6;
        o += 4;
      } else if ((word & 0xc0c0c0f8c0c0c0f8n) === 0x808080f0808080f0n) {
        const high = wrapU64((word & 0x700000007n) << 8n) | ((word >> 6n) & 0xfc000000fcn) | ((word >> 20n) & 0x300000003n);
        if ((wrapU64(high - 0x0000004000000040n) & 0xfffffc00fffffc00n) !== 0n) break;
        const low = wrapU64((word & 0x000f0000000f0000n) << 6n) | ((word >> 8n) & 0x003f0000003f0000n);
        store64(out, o, wrapU64(0xdc00d7c0dc00d7c0n + high + low));
        i += 8;
        o += 8;
      } else {
        break;
      }
    }
    if (i >= bytes.length) return o >> 1;
    let c: i32 = bytes[i];
    const n = c < 128 ? 1 : fitting(bytes, i);
    if (n === sizeAfter(bytes[i])) {
      c &= 127 >> n;
      for (let k = 1; k < n; k++) c = (c << 6) | (bytes[i + k] & 63);
    } else if (c >= 128) {
      c = REPLACEMENT;
    }
    if (o + (c > 0xffff ? 4 : 2) > out.length) return -1;
    if (c > 0xffff) {
      store16(out, o, 0xd7c0 + (c >> 10));
      c = 0xdc00 | (c & 1023);
      o += 2;
    }
    store16(out, o, c);
    o += 2;
    i += n;
  }
}

/** Null if the bytes are not UTF-8. */
export function validUtf8(bytes: Uint8Array): string | null {
  const ascii = asciiLength(bytes);
  if (ascii === bytes.length) {
    roomForUnits(ascii);
    return $fromLatin1(bytes);
  }
  const text = countedFirst(bytes, ascii);
  if (text !== undefined) return text;
  if (!hasRoomFor(bytes.length)) throw new RangeError("Out of memory");
  return countedFirst(bytes.slice(), 0) ?? null;
}

/** Undefined if another thread has changed the bytes in the meantime. */
function countedFirst(bytes: Uint8Array, ascii: int): string | null | undefined {
  const census = V.censusOf(bytes.subarray(ascii));
  if (census.units < 0) return null;
  const units = roomForUnits(ascii + census.units);
  if (census.isWide) {
    const wide = new Str16(units);
    return decodeWide(bytes, $bytesOfUnits(wide.chars), true) === units ? wide : undefined;
  }
  const narrow = new Str8(units);
  return decodeNarrow(bytes, $bytesOf(narrow.chars)) === units ? narrow : undefined;
}

export function $decodeUtf8(bytes: Uint8Array): string {
  const valid = validUtf8(bytes);
  if (valid !== null) return valid;
  const all = new Str16(roomForUnits(bytes.length));
  return $copyOf(all, 0, roomForUnits(Math.max(decodeWide(bytes, $bytesOfUnits(all.chars), false), 0)));
}

/**
 * One read of what follows the first `n` bytes of `room`, which begins at `at` in the file.
 * The system may take eight times as long to copy to just behind the place in a page that it copies from, which is where a long text begins.
 */
function readPartOfText(fd: Descriptor, room: Uint8Array, at: int, n: int): int {
  const behind = ($offBy(room) - at) & 63;
  const start = room.length - n > 8192 && behind > 0 && behind < 16 ? n + 64 - behind : n;
  const count = readAt(fd, room.subarray(start, Math.min(start + 131072, room.length)), at + n);
  if (count > 0 && start > n) room.copyWithin(n, start, start + count);
  return count;
}

/** How much of `room` is filled by what the file has from `at` on, or what `readAt` says */
export function readIntoText(fd: Descriptor, room: Uint8Array, at: int): int {
  let n = 0;
  while (n < room.length) {
    const count = readPartOfText(fd, room, at, n);
    if (count === 0) break;
    if (count > 0) n += count;
    else if (count !== -4) return count;
  }
  return n;
}

/** Up to `size` bytes from `at` on, or what `readAt` says. What is ASCII is not converted. `first` has been read already. */
export function readUtf8(fd: Descriptor, at: int, size: int, first: Uint8Array | null = null): string | int {
  const narrow = new Str8(roomForUnits(size)), room = $bytesOf(narrow.chars);
  let n = 0;
  let isAscii = true;
  if (first !== null && first.length <= size) {
    const plain = V.copyAscii(first, room);
    if (plain < first.length) (isAscii = false), $copyInto(room.subarray(plain), first.subarray(plain));
    n = first.length;
  }
  while (n < size) {
    const count = readPartOfText(fd, room, at, n);
    if (count === 0) break;
    if (count < 0 && count !== -4) return count;
    if (count < 0) continue;
    isAscii &&= asciiLength(room.subarray(n, n + count)) === count;
    n += count;
  }
  if (n === size && isAscii) return narrow;
  return $decodeUtf8(room.subarray(0, n));
}

/** One code unit for each two bytes, the low one first. */
export function utf16(bytes: Uint8Array): string {
  const n = roomForUnits(Math.trunc(bytes.length / 2));
  check(n * 2 <= bytes.length);
  if (V.unitsUpTo(255, bytes.subarray(0, n * 2)) < n) return wideUtf16(bytes);
  const s = new Str8(n);
  V.narrow(bytes, $bytesOf(s.chars));
  return s;
}

/** The same, but it keeps two bytes for each unit even if one would do. */
export function wideUtf16(bytes: Uint8Array): string {
  const n = roomForUnits(Math.trunc(bytes.length / 2));
  check(n * 2 <= bytes.length);
  if (n === 0) return "";
  const wide = new Str16(n);
  $copyInto($bytesOfUnits(wide.chars), bytes.subarray(0, n * 2));
  return wide;
}

// ── to bytes ──

function highBytes(bytes: Uint8Array): int {
  if (bytes.length >= LONG) return V.highBytes(bytes);
  let n = 0;
  let i = 0;
  for (; i + 8 <= bytes.length; i += 8) n += popcount64(load64(bytes, i) & TOPS);
  for (; i < bytes.length; i++) n += bytes[i] >> 7;
  return n;
}

function beginsPair(units: Uint8Array, at: int): boolean {
  return at + 4 <= units.length && (load32(units, at) & 0xfc00fc00) >>> 0 === 0xdc00d800;
}

/** More than one for each unit. */
function extraBytes(units: Uint8Array): int {
  if (units.length >= LONG) return V.extraBytes(units);
  let more = 0;
  for (let i = 0; i + 2 <= units.length; i += 2) {
    const c = load16(units, i);
    if (c >= 128) more += c < 0x800 ? 1 : beginsPair(units, i) ? 0 : 2;
  }
  return more;
}

function bytesIn(base: Str8, s: string): View<Uint8Array> {
  "use inline";
  return $typedSub<u8, Uint8Array>($bytesOf(base.chars), $startOf(s), s.length);
}

function unitsIn(base: Str16, s: string): View<Uint8Array> {
  "use inline";
  return $bytesOfUnits(base.chars).subarray($startOf(s) * 2, ($startOf(s) + s.length) * 2);
}

export function $isWellFormed(s: string): boolean {
  const base = $baseOf(s);
  return base instanceof Str8 || V.pairsAreWhole(unitsIn(base, s));
}

export function utf8Length(s: string): int {
  const base = $baseOf(s);
  return s.length + (base instanceof Str8 ? highBytes(bytesIn(base, s)) : extraBytes(unitsIn(base, s)));
}

export class Encoded implements Value {
  constructor(
    readonly read: int,
    readonly written: int,
  ) {}
}

/** As much as `from` begins with that is ASCII and fits, or less if it is short. */
function copyAscii(from: Uint8Array, out: Uint8Array): int {
  "use inline";
  const n = from.length;
  if (n > 16) return V.copyAscii(from, out);
  if (n < 8 || n > out.length) return 0;
  const first = load64(from, 0);
  const last = load64(from, n - 8);
  if (((first | last) & TOPS) !== 0n) return 0;
  store64(out, 0, first);
  store64(out, n - 8, last);
  return n;
}

function encodeNarrow(from: Uint8Array, out: Uint8Array): Encoded {
  let i = copyAscii(from, out);
  let o = i;
  if (i === from.length) return new Encoded(i, i);
  if (from.length - i >= LONG) {
    const far = V.encodeNarrow(from.subarray(i), out.subarray(i));
    i += far.read;
    o += far.written;
  }
  check(i >= 0);
  while (i < from.length) {
    // What is stored beyond the plain bytes is written over: there is room for all eight, whatever they are.
    if (i + 8 <= from.length && o + 16 <= out.length) {
      const word = load64(from, i);
      const plain = $ctz64(word & TOPS) >> 3;
      store64(out, o, word);
      i += plain;
      o += plain;
      if (plain === 8) continue;
    } else if (from.length >= 8) {
      const at = Math.min(i, from.length - 8), to = o - (i - at), word = load64(from, at);
      if ((word & TOPS) === 0n && to >= 0 && to + 8 <= out.length) {
        store64(out, to, word);
        i = at + 8;
        o = to + 8;
        continue;
      }
    }
    const c = from[i];
    if (o + (c >> 7) >= out.length) break;
    if (c < 128) {
      out[o++] = c;
    } else {
      out[o++] = 0xc0 | (c >> 6);
      out[o++] = 0x80 | (c & 63);
    }
    i++;
  }
  return new Encoded(i, o);
}

function gather(four: u64): u64 {
  "use inline";
  const x = (four | (four >> 8n)) & 0x0000ffff0000ffffn;
  return (x | (x >> 16n)) & 0xffffffffn;
}

/** Of the two units in the low half. */
function sixBytes(two: u64): u64 {
  "use inline";
  const x = (two & 0xffffn) | wrapU64((two & 0xffff0000n) << 8n);
  return ((x >> 12n) & 0x0f00000fn) | (wrapU64(x << 2n) & 0x3f00003f00n) | (wrapU64(x << 16n) & 0x3f00003f0000n) | 0x8080e08080e0n;
}

function encodeWide(units: Uint8Array, out: Uint8Array): Encoded {
  let i = 0;
  let o = 0;
  for (let next = 0; ; ) {
    if (i >= next && units.length - i >= LONG) {
      const far = V.encodeWide(units.subarray(i), out.subarray(o));
      i += far.read;
      o += far.written;
      next = i + 64;
    }
    // What is stored beyond the last character is written over: four more units follow, and there is room for them.
    while (i + 16 <= units.length && o + 28 <= out.length) {
      const four = load64(units, i);
      if ((four & NOT_ASCII) === 0n) {
        store32(out, o, int(gather(four)));
        i += 8;
        o += 4;
        if (i + 16 > units.length || ((load64(units, i) | load64(units, i + 8)) & NOT_ASCII) !== 0n) continue;
        const run = V.unitsUpTo(127, units.subarray(i, i + (out.length - o) * 2));
        V.narrow(units.subarray(i), out.subarray(o, o + run));
        i += run * 2;
        o += run;
      } else if ((four & 0xf800f800f800f800n) === 0n) {
        const long = nonzero((four >> 7n) & 0x000f000f000f000fn);
        const pairs = ((four >> 6n) & 0x001f001f001f001fn) | wrapU64((four & 0x003f003f003f003fn) << 8n) | 0x80c080c080c080c0n;
        const bytes = four ^ ((four ^ pairs) & wrapU64(long * 0xffffn));
        const ends = wrapU64((long + HALVES) * 0x0008000800080008n);
        const two = (bytes & 0xffffn) | wrapU64(((bytes >> 16n) & 0xffffn) << (ends & 63n));
        const three = two | wrapU64(((bytes >> 32n) & 0xffffn) << ((ends >> 16n) & 63n));
        store64(out, o, three | wrapU64((bytes >> 48n) << ((ends >> 32n) & 63n)));
        i += 8;
        o += int((ends >> 51n) & 15n);
      } else if ((four & 0xfc00fc00fc00fc00n) === 0xdc00d800dc00d800n) {
        const high = wrapU64((four & 0x000003ff000003ffn) + 0x0000004000000040n);
        const first = ((high >> 8n) & 0x700000007n) | (wrapU64(high << 6n) & 0x3f0000003f00n) | (wrapU64(high << 20n) & 0x30000000300000n);
        store64(out, o, first | ((four >> 6n) & 0x000f0000000f0000n) | (wrapU64(four << 8n) & 0x3f0000003f000000n) | 0x808080f0808080f0n);
        i += 8;
        o += 8;
      } else {
        const top = (four >> 11n) & 0x001f001f001f001fn;
        if ((nonzero(top) & nonzero(top ^ 0x001b001b001b001bn)) !== HALVES) break;
        store64(out, o, sixBytes(four));
        store64(out, o + 6, sixBytes(four >> 32n));
        i += 8;
        o += 12;
      }
    }
    if (i + 2 > units.length) break;
    let c: i32 = load16(units, i);
    if (c < 128) {
      if (o >= out.length) break;
      out[o++] = c;
    } else if (c < 0x800) {
      if (o + 2 > out.length) break;
      store16(out, o, 0x80c0 | (c >> 6) | ((c & 63) << 8));
      o += 2;
    } else if (beginsPair(units, i)) {
      if (o + 4 > out.length) break;
      i += 2;
      c = ((c - 0xd7c0) << 10) | (load16(units, i) & 1023);
      store32(out, o, (0x808080f0 | (c >> 18) | ((c >> 4) & 0x3f00) | ((c << 10) & 0x3f0000) | ((c & 63) << 24)) >>> 0);
      o += 4;
    } else {
      if (o + 3 > out.length) break;
      if (!takesThree(c)) c = REPLACEMENT;
      store16(out, o, 0x80e0 | (c >> 12) | ((c << 2) & 0x3f00));
      out[o + 2] = 0x80 | (c & 63);
      o += 3;
    }
    i += 2;
  }
  return new Encoded(i >> 1, o);
}

function encodeInto(s: string, out: Uint8Array): Encoded {
  const base = $baseOf(s);
  return base instanceof Str8 ? encodeNarrow(bytesIn(base, s), out) : encodeWide(unitsIn(base, s), out);
}

function encoded(s: string): Uint8Array {
  const bytes = $narrowOf(s);
  if (bytes !== null && bytes.length < 256 && isAscii(bytes)) return bytes.slice();
  if (bytes !== null && bytes.length >= 256) {
    const plain = $typedStale<u8, Uint8Array>(bytes.length);
    if (V.copyAscii(bytes, plain) === plain.length) return plain;
  }
  return encodedSlowly(s);
}

function encodedSlowly(s: string): Uint8Array {
  "use noinline";
  if (s.length >= 8 && s.length <= 1 << 20 && $baseOf(s) instanceof Str16) {
    const room = $typedStale<u8, Uint8Array>(3 * s.length);
    return room.slice(0, written(s, room));
  }
  const out = $typedStale<u8, Uint8Array>(utf8Length(s));
  check(encodeInto(s, out).written === out.length);
  return out;
}

/** Runs `use` on the UTF-8 of `s`. */
export function $withUtf8<R>(s: string, use: (bytes: Uint8Array) => R): R {
  const bytes = $narrowOf(s);
  return bytes !== null && isAscii(bytes) ? use(bytes) : use(encodedSlowly(s));
}

export function withUtf8<R>(s: string, use: (bytes: Uint8Array) => R): R {
  const bytes = $mayLend() ? $narrowOf(s) : null;
  const lends = bytes !== null && isAscii(bytes);
  const copy = lends ? new Uint8Array(0) : $mayLend() ? roomToEncode(s) : encoded(s);
  return use(lends ? $lent<u8, Uint8Array>(bytes!) : copy.subarray(0, $mayLend() ? written(s, copy) : copy.length));
}

/** More than it takes, if counting would take long */
function roomToEncode(s: string): Uint8Array {
  "use noinline";
  return $typedStale<u8, Uint8Array>(s.length <= 256 ? 3 * s.length + 32 : s.length > 1 << 20 || $baseOf(s) instanceof Str8 ? utf8Length(s) : 3 * s.length);
}

function written(s: string, out: Uint8Array): int {
  "use noinline";
  return encodeInto(s, out).written;
}

/** A part of a wide string may have no wide unit. */
function narrowed(s: string): string {
  "use noinline";
  return $hasWide($baseOf(s), $startOf(s), s.length) ? s : $copyOf($baseOf(s), $startOf(s), s.length);
}

/** Runs `use` on the code units of `s`, if it has a byte for each. */
export function withLatin1<R>(s: string, use: (bytes: Uint8Array) => R): R | null {
  const bytes = $narrowOf(s) ?? $narrowOf(narrowed(s));
  if (bytes === null) return null;
  const copy = $mayLend() ? new Uint8Array(0) : bytes.slice();
  return use($mayLend() ? $lent<u8, Uint8Array>(bytes) : copy.subarray(0));
}

/** Runs one of the two on the code units of `s`, the second only if there is one above 255. */
export function withUnits<R>(s: string, narrow: (bytes: Uint8Array) => R, wide: (units: Uint16Array) => R): R {
  "use inline";
  return withKeptUnits($narrowOf(s) === null ? narrowed(s) : s, narrow, wide);
}

/** The same, for two that come to the same. */
export function withKeptUnits<R>(s: string, narrow: (bytes: Uint8Array) => R, wide: (units: Uint16Array) => R): R {
  const bytes = $narrowOf(s);
  if (bytes !== null) {
    const copy = $mayLend() ? new Uint8Array(0) : bytes.slice();
    return narrow($mayLend() ? $lent<u8, Uint8Array>(bytes) : copy.subarray(0));
  }
  const units = $unitsOf(($baseOf(s) as Str16).chars).subarray($startOf(s), $startOf(s) + s.length);
  const copy = $mayLend() ? new Uint16Array(0) : units.slice();
  return wide($mayLend() ? $lent<u16, Uint16Array>(units) : copy.subarray(0));
}

/** A text with a byte for each unit, which can be read as bytes. */
export class Latin1 implements Value {
  private constructor(private readonly all: Str8) {}

  /** Of the bytes that `fill` writes. They start as zeros. */
  static of(length: int, fill: (bytes: Uint8Array) => void): Latin1 {
    const s = new Str8(roomForUnits(length));
    if (length >= 1 << 18 && !$isPreserved()) $bringIn(int($addressOf($bytesOf(s.chars)) >> 12n) * 4096, length, 23);
    s.chars.fill(0);
    $lend($bytesOf(s.chars), fill);
    return new Latin1(s);
  }

  /** Of the low byte of each unit */
  static from(text: string): Latin1 {
    return text instanceof Str8 ? new Latin1(text) : Latin1.of(text.length, bytes => void storeLatin1(bytes, 0, text));
  }

  get text(): string {
    return this.all;
  }

  /** It traps if the program could write to them. */
  get bytes(): View<Uint8Array> {
    "use inline";
    check($mayLend());
    return $lent<u8, Uint8Array>($bytesOf(this.all.chars));
  }

  /** A part, in which each 255 gives way to what is next in `above`. */
  widened(from: int, to: int, above: u16[], next: int): string {
    const bytes = $bytesOf(this.all.chars).subarray(from, to), s = new Str16(bytes.length), units = $unitsOf(s.chars);
    for (let i = 0, n = next; i < bytes.length; i++) units[i] = bytes[i] < 255 ? bytes[i] : above[n++];
    return s;
  }
}

export function makeUtf16(length: int, fill: (units: Uint16Array) => void): string {
  const s = new Str16(roomForUnits(length));
  s.chars.fill(0);
  fill($unitsOf(s.chars));
  return s;
}

/** The low byte of each code unit. It says where they end. */
export function storeLatin1(to: Uint8Array, at: usize, s: string): usize {
  "use inline";
  if (!(s instanceof Str8)) return storeLowBytes(to, at, s);
  check(at + s.length <= to.length);
  $typedCopy<u8, Uint8Array>(to, at, $bytesOf(s.chars));
  return at + s.length;
}

function lowBytesAt(s: string, at: usize): u64 {
  "use cold";
  let word = u64(0);
  for (let i = Math.min(s.length - at, 8) - 1; i >= 0; i--) word = wrapU64(word << 8n) | u64(s.charCodeAt(at + i) & 255);
  return word;
}

/** The low bytes of eight code units, the first one lowest. What is behind the end is zero. */
export function latin1Word(s: string, at: usize): u64 {
  "use inline";
  if (!(s instanceof Str8)) return lowBytesAt(s, at);
  const b = $bytesOf(s.chars), n = b.length - at;
  if (n <= 0) return 0n;
  if (n < 4) return u64(b[at] | (b[at + (n >> 1)] << ((n >> 1) * 8)) | (b[at + n - 1] << ((n - 1) * 8)));
  if (n < 8) return u64(load32(b, at)) | wrapU64(u64(load32(b, at + n - 4)) << u64((n - 4) * 8));
  return load64(b, at);
}

/** Whether the bytes from `at` on are the code units of `s`. */
export function hasLatin1(bytes: Uint8Array, at: usize, s: string): boolean {
  "use inline";
  if (at + s.length > bytes.length) return false;
  return s instanceof Str8 ? $typedSame<u8, Uint8Array>(bytes, at, $bytesOf(s.chars)) : hasUnits(bytes, at, s);
}

function hasUnits(bytes: Uint8Array, at: usize, s: string): boolean {
  "use noinline";
  for (let i = 0; i < s.length; i++) if (bytes[at + i] !== s.charCodeAt(i)) return false;
  return true;
}

function storeLowBytes(to: Uint8Array, at: usize, s: string): usize {
  "use noinline";
  const base = $baseOf(s);
  check(at + s.length <= to.length);
  if (base instanceof Str8) to.set(bytesIn(base, s), at);
  else V.narrow(unitsIn(base, s), to.subarray(at, at + s.length));
  return at + s.length;
}

/** Two bytes for each code unit, the low one first. */
export function storeUtf16(to: Uint8Array, at: usize, s: string): usize {
  const base = $baseOf(s);
  check(at + s.length * 2 <= to.length);
  if (base instanceof Str8) V.widen(bytesIn(base, s), to.subarray(at));
  else to.set(unitsIn(base, s), at);
  return at + s.length * 2;
}

export class TextEncoder {
  encode(s: string): Uint8Array {
    return encoded(s);
  }

  encodeInto(s: string, out: Uint8Array): Encoded {
    return encodeInto(s, out);
  }
}

export class TextDecoder {
  constructor(label: "utf-8", options: { readonly ignoreBOM: true }) {}

  decode(bytes: Uint8Array): string {
    return $decodeUtf8(bytes);
  }
}
