import { $bytesOf, $bytesOfUnits, $clz64, $ctz64, $fixedCopy, $fixedSame, $isMine, $isOut, $isTask, $isTogether, $popcount, $single as narrowSingle, $stale, $typedSub, $vecReserve } from "./primitives.ts";
import { $abort, $isProfiled, $isSpecialized, $longerTextNew, $rarely, $textNew, $unexpected } from "./primitives.ts";
import { add, addSaturated, and, as16, expand, high, isZero, join, low, or, pack16, prefetch, repeat, simd256, splat16, sub, widenLow8, xor } from "./simd.ts";
import { changeCase, copyAhead, hasCaseToChange, narrow, unitsUpTo, widen } from "../bun/simd/utf8.ts";
import { as64, as8, Cpu, crc32c64, equalBits, lane, load, loadPart, shuffle, simd128, simd512, splat8, store, storePart, swap64, u32x4, u64x2, u8x16 } from "./simd.ts";

export abstract class Str {
  /** 0 until it is needed. */
  private hash: u32 = 0;
  constructor(readonly length: Int<0, 2147483647>) {}
}

export class Str8 extends Str {
  private readonly chars: Tail<Fixed<u8>>;
  private constructor(length: Int<0, 2147483647>) {
    super(length);
    this.chars = fixed(length, $stale(0));
  }

  unit(i: int): u8 {
    return this.chars[i];
  }

  /** The number that eight digits spell, or -1. */
  eightDigits(i: int): i32 {
    return $valueOfDigits(this.eight(i));
  }

  has(at: int, s: string): boolean {
    if (!(s instanceof Str8) || s.length > 16) return $matches(this, at, $baseOf(s), $startOf(s), s.length);
    const a = $bytesOf(this.chars);
    const b = $bytesOf(s.chars);
    const count = b.length;
    check(at >= 0 && at + count <= a.length);
    if (count >= 8) return load64(a, at) === load64(b, 0) && load64(a, at + count - 8) === load64(b, count - 8);
    if (count >= 4) return load32(a, at) === load32(b, 0) && load32(a, at + count - 4) === load32(b, count - 4);
    return count === 0 || (a[at] === b[0] && a[at + (count >> 1)] === b[count >> 1] && a[at + count - 1] === b[count - 1]);
  }

  half(i: int): u16 {
    "use inline";
    return load16($bytesOf(this.chars), i);
  }

  word(i: int): u32 {
    "use inline";
    return load32($bytesOf(this.chars), i);
  }

  eight(i: int): u64 {
    "use inline";
    return load64($bytesOf(this.chars), i);
  }

  text(from: int, to: int): string {
    const count = to - from;
    if (count === 1) return $single(this.chars[from]);
    return count < 2 || count > 64 || count === this.length ? part(this, from, to) : fewOf(this, from, count);
  }
}

export class Str16 extends Str {
  private readonly chars: Tail<Fixed<u16>>;
  private constructor(length: Int<0, 2147483647>) {
    super(length);
    this.chars = fixed(length, $stale(0));
  }

  unit(i: int): u16 {
    return this.chars[i];
  }

  word(i: int): u32 {
    "use inline";
    return load32($bytesOfUnits(this.chars), i * 2);
  }

  has(at: int, s: string): boolean {
    const base = $baseOf(s);
    return $matches(this, at, base, $startOf(s), s.length);
  }

  text(from: int, to: int): string {
    return part(this, from, to);
  }
}

/** `left + right`, or, if there is no `right`, the part of the flat string `left` that begins at `start`. */
export class Rope extends Str {
  constructor(
    length: Int<0, 2147483647>,
    private left: string,
    private right: string | null,
    /** With a `right`: 1 if what is leftmost has been read before, and so is probably being appended to. */
    private start: u32,
  ) {
    super(length);
  }
}

export class WideRope extends Rope {}

type Flat = Str8 | Str16;

const LONGEST_COPIED_SUM = 24;
const LONGEST_COPIED_PART = 128;
/** Of the parts that are copied so as not to keep a much longer text alive. Who cuts off what he has read would copy the rest again and again. */
const LONGEST_SET_FREE = 4096;

function isWide(s: string): boolean {
  return s instanceof Str16 || s instanceof WideRope;
}

/** Up to 32 bytes. */
export function $copyFew(a: Uint8Array, at: int, b: Uint8Array, start: int, count: int): void {
  "use inline";
  check(at >= 0 && start >= 0 && at + count <= a.length && start + count <= b.length);
  if (count >= 16) {
    store(a, at, load(simd128(), b, start));
    store(a, at + count - 16, load(simd128(), b, start + count - 16));
  } else if (count >= 8) {
    store64(a, at, load64(b, start));
    store64(a, at + count - 8, load64(b, start + count - 8));
  } else if (count >= 4) {
    store32(a, at, load32(b, start));
    store32(a, at + count - 4, load32(b, start + count - 4));
  } else if (count > 0) {
    a[at] = b[start];
    a[at + (count >> 1)] = b[start + (count >> 1)];
    a[at + count - 1] = b[start + count - 1];
  }
}

/** Up to 128, without a call. */
export function $copySome(a: Uint8Array, at: int, b: Uint8Array): void {
  "use inline";
  if (b.length <= 32) return $copyFew(a, at, b, 0, b.length);
  check(at >= 0 && at + b.length <= a.length && b.length <= 128);
  const room = a.subarray(at, at + b.length);
  const two = (i: int): void => {
    store(room, i, load(simd128(), b, i));
    store(room, i + 16, load(simd128(), b, i + 16));
  };
  two(0);
  two(b.length - 32);
  if (b.length > 64) two(32), two(b.length - 64);
}

export function $putPart(d: Cpu<512>, to: Str8, at: int, from: Str8, start: int, count: Int<0, 64>): void {
  "use inline";
  check(at >= 0 && start >= 0 && at + count <= to.length && start + count <= from.length);
  storePart($bytesOf(to.chars), at, loadPart(d, $bytesOf(from.chars), start, count), count);
}

// A load has to wait for a store with a mask, and for several stores. It gets at once what one store without a mask has put there.

export function $partOfBytes(w: Cpu<256>, from: Uint8Array, start: int, count: Int<0, 64>): Str8 {
  "use inline";
  check(start >= 0 && start + count <= from.length);
  if (count <= 16) return $textNew(loadPart(simd128(), from, start, count), count);
  return count <= 32 ? $longerTextNew(loadPart(w, from, start, count), count) : longerPart(w, from.subarray(start, start + count));
}

function longerPart(w: Cpu<256>, from: Uint8Array): Str8 {
  "use noinline";
  const count = from.length;
  check(count >= 32 && count <= 64);
  const copy = new Str8(count);
  const room = $bytesOf(copy.chars);
  check(count <= room.length);
  store(room, 0, load(w, from, 0));
  store(room, count - 32, load(w, from, count - 32));
  return copy;
}

function somePart(w: Cpu<256>, s: Str8, start: int, count: Int<0, 64>): Str8 {
  return $partOfBytes(w, $bytesOf(s.chars), start, count);
}

/** `bytes` from `at` on, and zeros. */
export function $placed(d: Cpu<512>, bytes: Uint8Array, at: int): U8<512> {
  "use inline";
  check(bytes.length <= 64);
  return expand(d, loadPart(d, bytes, 0, bytes.length), wrapU64(0xffffffffffffffffn << u64(at & 63)));
}

function upTo16(): U8<128> {
  "use inline";
  return u8x16(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15);
}

/** The same for what has been read, with `at` up to 64. */
export function $shifted(x: U8<128>, at: int): U8<128> {
  "use inline";
  return shuffle(x, sub(upTo16(), splat8(simd128(), at & 255)));
}

export function $movedIn(w: Cpu<256>, x: U8<128>, at: int): U8<256> {
  "use inline";
  const places = join(w, upTo16(), or(upTo16(), splat8(simd128(), 16)));
  return shuffle(repeat(w, x), addSaturated(sub(places, splat8(w, at & 255)), splat8(w, 0x70)));
}

export function $sixteenAt(all: U8<256>, at: Int<0, 16>): U8<128> {
  "use inline";
  const places = add(upTo16(), splat8(simd128(), at));
  return or(shuffle(low(all), addSaturated(places, splat8(simd128(), 0x70))), shuffle(high(all), sub(places, splat8(simd128(), 16))));
}

export function $placedFew(bytes: Uint8Array, at: int): U8<128> {
  "use inline";
  check(bytes.length <= 16);
  return $shifted(loadPart(simd128(), bytes, 0, bytes.length), at);
}

export function $placedSome(w: Cpu<256>, bytes: Uint8Array, at: int): U8<256> {
  "use inline";
  check(bytes.length <= 32);
  const all = loadPart(w, bytes, 0, bytes.length);
  return or($movedIn(w, low(all), at), $movedIn(w, high(all), at + 16));
}

export function $maskedSum(d: Cpu<512>, a: Str8, b: Str8, c: Str8, length: Int<0, 64>): Str8 {
  const sum = new Str8(length);
  $putPart(d, sum, 0, a, 0, a.length as Int<0, 64>);
  $putPart(d, sum, a.length, b, 0, b.length as Int<0, 64>);
  $putPart(d, sum, a.length + b.length, c, 0, c.length as Int<0, 64>);
  return sum;
}

function sameUnits(s: Str16, start: int, count: Int<0, 16>): Str16 {
  const same = new Str16(count);
  $copyFew($bytesOfUnits(same.chars), 0, $bytesOfUnits(s.chars), start * 2, count * 2);
  return same;
}

function fewUnits(s: Str16, start: int, count: Int<0, 16>): Flat {
  check(start >= 0 && start + count <= s.length);
  const first = Math.min(count, 8), bytes = $bytesOfUnits(s.chars);
  const a = loadPart(simd128(), bytes, start * 2, first * 2), b = loadPart(simd128(), bytes, (start + first) * 2, (count - first) * 2);
  if ((equalBits(or(a, b), splat8(simd128(), 0)) | 0x5555n) !== 0xffffn) return sameUnits(s, start, count);
  return $textNew(pack16(as16(a), as16(b)), count);
}

function maskedWidePart(d: Cpu<512>, s: Str16, start: int, count: Int<0, 32>): Flat {
  check(start >= 0 && start + count <= s.length);
  const units = loadPart(d, $bytesOfUnits(s.chars), start * 2, count * 2);
  if ((equalBits(units, splat8(d, 0)) | 0x5555555555555555n) !== 0xffffffffffffffffn) {
    const same = new Str16(count);
    storePart($bytesOfUnits(same.chars), 0, units, count * 2);
    return same;
  }
  const copy = new Str8(count);
  $copyChars(copy, 0, s, start, count);
  return copy;
}

function longerPair(w: Cpu<256>, a: Str8, b: Str8, length: Int<0, 32>): Str8 {
  check(a.length <= 32);
  return $longerTextNew(or(loadPart(w, $bytesOf(a.chars), 0, a.length), $placedSome(w, $bytesOf(b.chars), a.length)), length);
}

function fewOf(s: Str8, start: int, count: Int<0, 64>): Str8 {
  "use noinline";
  "use repeatable";
  check(start >= 0 && start + count <= s.length);
  if (count <= 16) return $textNew(loadPart(simd128(), $bytesOf(s.chars), start, count), count);
  const w = simd256();
  if (w !== null) return somePart(w, s, start, count);
  const copy = new Str8(count);
  $copyBytes(copy, 0, s, start, count);
  return copy;
}

/** The two parts do not overlap. */
export function $copyBytes(to: Str8, at: int, from: Str8, start: int, count: int): void {
  if (count > LONGEST_COPIED_PART) return $fixedCopy(to.chars, at, from.chars, start, count);
  const a = $bytesOf(to.chars), b = $bytesOf(from.chars);
  if (count <= 32) return $copyFew(a, at, b, start, count);
  check(at >= 0 && start >= 0 && at + count <= a.length && start + count <= b.length);
  const part = b.subarray(start, start + count), room = a.subarray(at, at + part.length);
  for (let i = 0; i + 16 < part.length; i += 16) store(room, i, load(simd128(), part, i));
  store(room, part.length - 16, load(simd128(), part, part.length - 16));
}

export function $copyUnits(to: Str16, at: int, from: Str16, start: int, count: int): void {
  if (count > 64) return $fixedCopy(to.chars, at, from.chars, start, count);
  check(at >= 0 && start >= 0 && count >= 0 && at + count <= to.length && start + count <= from.length);
  $copySome($bytesOfUnits(to.chars), at * 2, $bytesOfUnits(from.chars).subarray(start * 2, (start + count) * 2));
}

export function $widened(eight: u64): U8<128> {
  "use inline";
  return as8(widenLow8(as8(u64x2(eight, 0n))));
}

export function $narrowed(units: U8<128>): u64 {
  "use inline";
  return lane(as64(pack16(and(as16(units), splat16(simd128(), 255)), splat16(simd128(), 0))), 0);
}

/** Eight or more */
function widenSome(from: Uint8Array, to: Uint8Array): void {
  "use inline";
  check(from.length >= 8 && to.length >= 16);
  for (let i = 0, o = 0; i + 8 < from.length && o + 16 <= to.length; i += 8, o += 16) store(to, o, $widened(load64(from, i)));
  store(to, to.length - 16, $widened(load64(from, from.length - 8)));
}

function narrowSome(from: Uint8Array, to: Uint8Array): void {
  "use inline";
  check(from.length >= 16 && to.length >= 8);
  for (let i = 0, o = 0; i + 16 < from.length && o + 8 <= to.length; i += 16, o += 8) store64(to, o, $narrowed(load(simd128(), from, i)));
  store64(to, to.length - 8, $narrowed(load(simd128(), from, from.length - 16)));
}

export function $copyChars(to: Flat, at: int, from: Flat, start: int, count: int): void {
  if (to instanceof Str8) {
    if (from instanceof Str8) return $copyBytes(to, at, from, start, count);
    check(at >= 0 && start >= 0 && at + count <= to.length && start + count <= from.length);
    if (count > 64) return narrow($bytesOfUnits(from.chars).subarray(start * 2), $bytesOf(to.chars).subarray(at, at + count));
    if (count >= 8) return narrowSome($bytesOfUnits(from.chars).subarray(start * 2, (start + count) * 2), $bytesOf(to.chars).subarray(at, at + count));
    for (let i = 0; i < count; i++) to.chars[at + i] = from.chars[start + i] & 255;
  } else if (from instanceof Str16) {
    $copyUnits(to, at, from, start, count);
  } else {
    check(at >= 0 && start >= 0 && at + count <= to.length && start + count <= from.length);
    if (count > 64) return widen($bytesOf(from.chars).subarray(start, start + count), $bytesOfUnits(to.chars).subarray(at * 2));
    if (count >= 8) return widenSome($bytesOf(from.chars).subarray(start, start + count), $bytesOfUnits(to.chars).subarray(at * 2, (at + count) * 2));
    for (let i = 0; i < count; i++) to.chars[at + i] = from.chars[start + i];
  }
}

export function $hasWide(s: Flat, start: int, count: int): boolean {
  if (s instanceof Str8) return false;
  check(start >= 0 && start + count <= s.length);
  const units = $bytesOfUnits(s.chars).subarray(start * 2, (start + count) * 2);
  if (count > 64) return unitsUpTo(255, units) < count;
  if (units.length >= 16) {
    let some = load(simd128(), units, units.length - 16);
    for (let i = 0; i + 16 < units.length; i += 16) some = or(some, load(simd128(), units, i));
    return (equalBits(some, splat8(simd128(), 0)) | 0x5555n) !== 0xffffn;
  }
  let all: i32 = 0;
  for (let k = start; k < start + count; k++) all |= s.chars[k];
  return all > 255;
}

export function $copyOf(s: Flat, start: int, count: int): string {
  if (count <= 1) return count === 1 ? $single($unitAt(s, start)) : "";
  if (s instanceof Str8) {
    if (count <= 64) return fewOf(s, start, count);
    const bytes = new Str8(count);
    $copyBytes(bytes, 0, s, start, count);
    return bytes;
  }
  if (count <= 16) return fewUnits(s, start, count);
  const d = simd512();
  if (d !== null && count <= 32) return maskedWidePart(d, s, start, count);
  const copy = $hasWide(s, start, count) ? new Str16(count) : new Str8(count);
  if (copy instanceof Str16 && count <= 16) $copyFew($bytesOfUnits(copy.chars), 0, $bytesOfUnits(s.chars), start * 2, count * 2);
  else $copyChars(copy, 0, s, start, count);
  return copy;
}

/**
 * Where a rope that is being appended to goes. It gets room to grow, and the `hash` of such a buffer, which nothing else looks at, says
 * how much is in use. A true hash is at least 2^30.
 */
function bufferFor(rope: Rope): Flat {
  let first: string = rope;
  while (first instanceof Rope && first.right !== null) first = first.left;
  const old = $baseOf(first);
  const ends = old.hash === first.length && old.hash < 0x40000000 && $startOf(first) === 0 && $isMine(old);
  if (ends && old.length >= rope.length && isWide(old) === isWide(rope)) return old;
  const size = first.length * 2 >= rope.length && rope.length < 0x20000000 ? rope.length * 2 : rope.length;
  return isWide(rope) ? new Str16(size) : new Str8(size);
}

function fill(flat: Flat, rope: Rope): void {
  const lefts: string[] = [];
  let end: int = rope.length;
  let s: string = rope;
  while (end > flat.hash) {
    if (s instanceof Rope) {
      const right = s.right, left = s.left;
      if (right !== null && (right.length === s.length || ($isTogether() && left.length === s.length))) {
        s = right.length === s.length ? right : left;
        continue;
      }
      if (right instanceof Rope) {
        lefts.push(left);
        s = right;
        continue;
      }
      if (right !== null) {
        end -= right.length;
        $copyChars(flat, end, right as Flat, 0, right.length);
        s = left;
        continue;
      }
    }
    end -= s.length;
    $copyChars(flat, end, $baseOf(s), $startOf(s), s.length);
    s = lefts.pop() ?? "";
  }
}

type Flattened = { readonly of: Str; readonly flat: Flat };
let copies: PerThread<Gc<Map<u32, Flattened>> | null> = null;
/** Among threads, a buffer is only added to by the one that has made it. */
let made: PerThread<Str8 | null> = null;
let madeBefore: PerThread<Str8 | null> = null;

export function $forgetCopies(): void {
  copies = made = madeBefore = null;
}

function mayAddTo(buffer: string): boolean {
  "use inline";
  return $isMine(buffer) || ($isTogether() && ((buffer as Str) === made || (buffer as Str) === madeBefore));
}

/** A task leaves what others can see as it is. */
function flatCopy(rope: Rope): Flat {
  const all = (copies ??= new Map<u32, Flattened>());
  const known = all.get(placeOf(rope));
  if (known !== undefined && known.of === (rope as Str)) return known.flat;
  const flat = isWide(rope) ? new Str16(rope.length) : new Str8(rope.length);
  fill(flat, rope);
  all.set(placeOf(rope), { of: rope, flat });
  return flat;
}

function flatten(rope: Rope): Flat {
  "use noinline";
  "use repeatable";
  "use rearranging";
  noteUnusual();
  if (!$isMine(rope)) return $isTogether() ? flattenInView(rope) : flatCopy(rope);
  const flat = rope.left.length === rope.length ? (rope.left as Flat) : flatFor(rope);
  rope.left = flat;
  rope.right = null;
  rope.start = 0;
  return flat;
}

/** Both sides become `flat`. Another thread may find an old one with a new one, which is as long as the rope. */
function flattenInView(rope: Rope): Flat {
  const left = rope.left;
  if (left.length === rope.length) return left as Flat;
  const flat = isWide(rope) ? new Str16(rope.length) : new Str8(rope.length);
  fill(flat, rope);
  rope.left = flat;
  rope.right = flat;
  return flat;
}

function flatFor(rope: Rope): Flat {
  "use inline";
  const flat = rope.start === 1 ? bufferFor(rope) : isWide(rope) ? new Str16(rope.length) : new Str8(rope.length);
  fill(flat, rope);
  flat.hash = flat.length === rope.length ? 0 : rope.length;
  return flat;
}

/** The flat string that has the characters of `s`, from `$startOf(s)` on. */
export function $baseOf(s: string): Flat {
  "use inline";
  if (!(s instanceof Rope)) return s as Flat;
  if (s.right === null) return s.left as Flat;
  if (isSpecialized()) unusual();
  return flatten(s);
}

/** To be asked after `$baseOf`. */
export function $startOf(s: string): u32 {
  "use inline";
  return s instanceof Rope && s.right === null ? s.start : 0;
}

/** The code units, if there is a byte for each. */
export function $narrowOf(s: string): View<Uint8Array> | null {
  "use inline";
  if (s instanceof Str8) return $bytesOf(s.chars);
  if (!(s instanceof Rope)) return null;
  const isFlat = s.right === null;
  const base = isFlat ? s.left : flatten(s);
  return base instanceof Str8 ? $typedSub<u8, Uint8Array>($bytesOf(base.chars), isFlat ? s.start : 0, s.length) : null;
}

export function unitsOf(s: string): Flat {
  return $baseOf(s);
}

export function ifNarrow<R>(s: string, use: (units: Str8, offset: Int<0, 2147483647>) => R, otherwise: () => R): R {
  "use inline";
  if (s instanceof Str8) return use(s, 0);
  return s instanceof Rope && s.right === null && s.left instanceof Str8 ? use(s.left, s.start) : otherwise();
}

/** No. A copy writes what follows once for all the ways that lead here. */
function staysApart(offset: u32): boolean {
  "use noinline";
  return offset > 0x7fffffff;
}

/** For a `use` that is too long to have twice. It flattens. */
export function ifNarrowOnce<R>(s: string, use: (units: Str8, offset: Int<0, 2147483647>) => R, otherwise: () => R): R {
  "use inline";
  let units: Str8;
  let offset: Int<0, 2147483647> = 0;
  if (s instanceof Str8) {
    units = s;
  } else if (s instanceof Rope) {
    const base = $baseOf(s);
    if (!(base instanceof Str8)) return otherwise();
    units = base;
    offset = $startOf(s);
  } else {
    return otherwise();
  }
  return isSpecialized() && staysApart(offset) ? otherwise() : use(units, offset);
}

export function ifWideOnce<R>(s: string, use: (units: Str16, offset: Int<0, 2147483647>) => R, otherwise: () => R): R {
  "use inline";
  let units: Str16;
  let offset: Int<0, 2147483647> = 0;
  if (s instanceof Str16) {
    units = s;
  } else if (s instanceof Rope) {
    const base = $baseOf(s);
    if (!(base instanceof Str16)) return otherwise();
    units = base;
    offset = $startOf(s);
  } else {
    return otherwise();
  }
  return isSpecialized() && staysApart(offset) ? otherwise() : use(units, offset);
}

export function offsetOf(s: string): Int<0, 2147483647> {
  "use inline";
  $baseOf(s);
  return $startOf(s);
}

function detached(s: Rope): Flat {
  "use noinline";
  const base = $baseOf(s);
  if (base.length === s.length) return base;
  const copy = $copyOf(base, s.start, s.length);
  if (!$isMine(s)) return copy as Flat;
  s.left = copy;
  s.start = 0;
  return copy as Flat;
}

export function $flat(s: string): Flat {
  return s instanceof Rope ? detached(s) : (s as Flat);
}

export function isFlat(v: unknown): boolean {
  "use inline";
  return v instanceof Str8 || v instanceof Str16;
}

export function isInParts(s: string): boolean {
  "use inline";
  return s instanceof Rope && s.right !== null;
}

export function isAtom(s: string): boolean {
  return s.hash >= 0x80000000;
}

/** The same, with 16 bits for each unit */
export function asWide(s: string): string {
  if (isWide(s)) return s;
  const copy = new Str16(s.length);
  $copyChars(copy, 0, $baseOf(s), $startOf(s), s.length);
  return copy;
}

export function flat(s: string): string {
  return $flat(s);
}

function shortSum(a: string, b: string, length: Int<0, 24>): string {
  if (a instanceof Str8 && b instanceof Str8) {
    if (length <= 16) return $textNew(or($placedFew($bytesOf(a.chars), 0), $placedFew($bytesOf(b.chars), a.length)), length);
    const w = simd256();
    if (w !== null) return longerPair(w, a, b, length);
    const sum = new Str8(length);
    $copyBytes(sum, 0, a, 0, a.length);
    $copyBytes(sum, a.length, b, 0, b.length);
    return sum;
  }
  const s = new Str16(length);
  $copyChars(s, 0, a as Flat, 0, a.length);
  $copyChars(s, a.length, b as Flat, 0, b.length);
  return s;
}

/** `a + b` with no call, if that can be had. */
export function sumIfFew(a: string, b: string): string | null {
  "use inline";
  const length = a.length + b.length;
  if (length <= 16 && a.length > 0 && b.length > 0 && a instanceof Str8 && b instanceof Str8) {
    return $textNew(or($placedFew($bytesOf(a.chars), 0), $placedFew($bytesOf(b.chars), a.length)), length);
  }
  $rarely();
  return a.length === 0 ? b : null;
}

/** Likewise, if `a` is a sum itself. */
export function sumIfGrowing(a: string, b: string): string | null {
  "use inline";
  const length = a.length + b.length;
  if (a instanceof Rope && !(a instanceof WideRope) && a.right !== null && b instanceof Str8 && b.length > 0 && length <= 2147483647) return new Rope(length, a, b, a.start);
  $rarely();
  return null;
}

export function sum3IfFew(a: string, b: string, c: string): string | null {
  "use inline";
  const two = a.length + b.length, length = two + c.length;
  if (length > 16 || length < 2 || !(a instanceof Str8 && b instanceof Str8 && c instanceof Str8)) return null;
  return $textNew(or(or($placedFew($bytesOf(a.chars), 0), $placedFew($bytesOf(b.chars), a.length)), $placedFew($bytesOf(c.chars), two)), length);
}

/** `s.text(from, to)` with no call, if that can be had. */
export function partIfFew(s: Str8, from: int, to: int): string | null {
  "use inline";
  const count = to - from;
  if (from < 0 || to > s.length || count < 1 || count > 16 || count === s.length) return null;
  return count === 1 ? $single(s.chars[from]) : $textNew(loadPart(simd128(), $bytesOf(s.chars), from, count), count);
}

/** Likewise. It is what is `known` by its hash, if that has the text. */
export function knownPartIfFew(s: Str8, from: int, to: int, known: (hash: u32) => string): string | null {
  "use inline";
  const count = to - from;
  if (from < 0 || to > s.length || count < 2 || count > 16) return null;
  const hash = $hashOfBytes(s, from, count), it = known(hash);
  if ((it.hash & 0x7fffffff) === hash && $isFewAt(s, from, count, it)) return it;
  const made = $textNew(loadPart(simd128(), $bytesOf(s.chars), from, count), count);
  made.hash = hash;
  return made;
}

/** Likewise, if the part is narrow */
export function widePartIfFew(s: Str16, from: int, to: int): string | null {
  "use inline";
  const count = to - from;
  if (from < 0 || to > s.length || count < 1 || count > 16) return null;
  if (count === 1) return s.chars[from] > 255 ? null : narrowSingle(s.chars[from] & 255);
  const first = Math.min(count, 8), bytes = $bytesOfUnits(s.chars);
  const a = loadPart(simd128(), bytes, from * 2, first * 2), b = loadPart(simd128(), bytes, (from + first) * 2, (count - first) * 2);
  return (equalBits(or(a, b), splat8(simd128(), 0)) | 0x5555n) !== 0xffffn ? null : $textNew(pack16(as16(a), as16(b)), count);
}

export function tooLong(): never {
  "use cold";
  "use noinline";
  throw new RangeError("Out of memory");
}

declare function $runsScripts(): boolean;

/** The length of a text that is to be made */
export function $fitting(length: int): int {
  "use inline";
  if ($runsScripts() && length > 2147483647) tooLong();
  return length;
}

export function $addTexts(a: string, b: string): string {
  $fitting(a.length + b.length);
  return $concat(a, b);
}

export function ifShort<T>(make: () => T): T {
  "use no throw if short";
  return make();
}

/** For what adds texts that are short by the way they are made. It traps if they are not. */
export function brief<T>(make: () => T): T {
  "use inline";
  try {
    return ifShort(make);
  } catch {
    check(false);
    $abort();
  }
}

/** `a + b`, but it traps where that throws. */
export function textPlus(a: string, b: string): string {
  "use inline";
  return $concat(a, b);
}

export function $concat(a: string, b: string): string {
  "use repeatable";
  if (a.length === 0) return b;
  if (b.length === 0) return a;
  const length = a.length + b.length;
  if (length <= LONGEST_COPIED_SUM) return shortSum(a, b, length);
  const appends = !(a instanceof Rope) ? 0 : a.right !== null ? a.start : a.start === 0 && a.length >= 256 ? 1 : 0;
  return isWide(a) || isWide(b) ? new WideRope(length, a, b, appends) : new Rope(length, a, b, appends);
}

function putDigits(to: Uint8Array, at: int, digits: u64): void {
  if (at >= 0 && at + 8 <= to.length) return store64(to, at, digits);
  let rest = digits;
  for (let i = at; rest !== 0n; i++, rest >>= 8n) to[i] = int(rest & 255n);
}

function putText(to: Str8, at: int, s: string): void {
  "use inline";
  if (!(s instanceof Str8)) $copyChars(to, at, $baseOf(s), $startOf(s), s.length);
  else if (s.length === 1) to.chars[at] = s.chars[0];
  else if (s.length <= LONGEST_COPIED_PART) $copySome($bytesOf(to.chars), at, $bytesOf(s.chars));
  else $copyBytes(to, at, s, 0, s.length);
}

/** Of strings, and integers that stand for their digits. `room` says where they go if all are bytes, which is after `before`. */
function putAll<A extends (string | int)[]>(pieces: A, before: int, room: (length: int) => Str8 | null): Str8 | null {
  "use inline";
  let length = before, isPlain = true;
  const digits = pieces.map(p => {
    if (typeof p === "string") {
      length += p.length;
      isPlain = isPlain && (p instanceof Str8 || !isWide(p));
      return u64(0);
    }
    const some = p >= 0 && p < 100000000 ? $fewDigits(p) : u64(0);
    length += 8 - ($clz64(some) >> 3);
    isPlain = isPlain && some !== 0n;
    return some;
  });
  const sum = isPlain ? room(length) : null;
  if (sum === null) return null;
  let at = before;
  pieces.map((p, i) => {
    if (typeof p === "string") putText(sum, at, p);
    else putDigits($bytesOf(sum.chars), at, digits[i]);
    at += typeof p === "string" ? p.length : 8 - ($clz64(digits[i]) >> 3);
    return 0;
  });
  return sum;
}

function ropeOf<A extends (string | int)[]>(first: string, pieces: A): string {
  let all = first;
  for (const p of pieces) all = $addTexts(all, $str(p));
  return all;
}

export function $sum<A extends (string | int)[]>(...pieces: A): string {
  "use noinline";
  return putAll(pieces, 0, length => (length > LONGEST_COPIED_PART ? null : new Str8(length))) ?? ropeOf("", pieces);
}

/** A buffer that begins with `text`, of which nothing uses more. Only what is short as yet is moved to one, or what has outgrown one. */
function largerBuffer(text: Rope, length: int): Str8 | null {
  "use noinline";
  const first = text.right === null ? text : text.left, old = first instanceof Rope && first.right === null && first.start === 0 ? first.left : "";
  const ends = old.hash === first.length && mayAddTo(old), isMine = $isMine(text);
  if (isWide(text) || !(isMine || $isTogether()) || length >= 0x20000000 || !(ends || (text.right !== null && length <= 4096))) return null;
  const buffer = ends && old instanceof Str8 && length < old.length ? old : new Str8(length * 2);
  fill(buffer, text);
  if (!isMine) {
    if ((old as Str) !== made) madeBefore = made;
    return (made = buffer);
  }
  text.left = buffer;
  text.right = null;
  text.start = 0;
  return buffer;
}

/** `text += ` all these. The room is taken at once, since one of them may be a rope that begins with `text`. */
export function $appended<A extends (string | int)[]>(text: string, ...pieces: A): string {
  "use noinline";
  const buffer = putAll(pieces, text.length, length => {
    if (!(text instanceof Rope)) return null;
    const left = text.left, ends = text.right === null && left.hash === text.length && text.start === 0 && length < 0x40000000;
    const room = ends && left instanceof Str8 && length < left.length && mayAddTo(left) ? left : largerBuffer(text, length);
    if (room !== null) room.hash = length;
    return room;
  });
  return buffer === null ? $addTexts(text, ropeOf("", pieces)) : new Rope(buffer.hash, buffer, null, 0);
}

/** To copy it costs less than what `s += a + b` would make on the way. */
export function $isShort(s: string): boolean {
  return s.length < LONGEST_COPIED_PART / 2;
}

/** From 33 to 128. */
function someAreSame(a: Uint8Array, i: int, b: Uint8Array, j: int, count: int): boolean {
  "use inline";
  const d = simd128();
  check(i >= 0 && j >= 0 && count > 32 && i + count <= a.length && j + count <= b.length);
  const two = (k: int): U8<128> => or(xor(load(d, a, i + k), load(d, b, j + k)), xor(load(d, a, i + k + 16), load(d, b, j + k + 16)));
  const ends = or(two(0), two(count - 32));
  return isZero(count <= 64 ? ends : or(ends, or(two(32), two(count - 64))));
}

/** Up to 32. */
function fewAreSame(a: Uint8Array, i: int, b: Uint8Array, j: int, count: int): boolean {
  "use inline";
  const d = simd128();
  check(i >= 0 && j >= 0 && count >= 0 && i + count <= a.length && j + count <= b.length);
  if (count < 4) return count === 0 || ((a[i] ^ b[j]) | (a[i + (count >> 1)] ^ b[j + (count >> 1)]) | (a[i + count - 1] ^ b[j + count - 1])) === 0;
  if (count < 8) return ((load32(a, i) ^ load32(b, j)) | (load32(a, i + count - 4) ^ load32(b, j + count - 4))) === 0;
  if (count <= 16) return ((load64(a, i) ^ load64(b, j)) | (load64(a, i + count - 8) ^ load64(b, j + count - 8))) === 0n;
  return (equalBits(load(d, a, i), load(d, b, j)) & equalBits(load(d, a, i + count - 16), load(d, b, j + count - 16))) === 0xffffn;
}

function manySameBytes(x: Str8, i: int, y: Str8, j: int, count: int): boolean {
  "use noinline";
  "use repeatable";
  return count > 128 ? $fixedSame(x.chars, i, y.chars, j, count) : someAreSame($bytesOf(x.chars), i, $bytesOf(y.chars), j, count);
}

function sameBytes(x: Str8, i: int, y: Str8, j: int, count: int): boolean {
  "use inline";
  return count > 32 ? manySameBytes(x, i, y, j, count) : fewAreSame($bytesOf(x.chars), i, $bytesOf(y.chars), j, count);
}

function sameWide(x: Str16, i: int, y: Str16, j: int, count: int): boolean {
  "use inline";
  if (count > 64) return $fixedSame(x.chars, i, y.chars, j, count);
  const a = $bytesOfUnits(x.chars), b = $bytesOfUnits(y.chars);
  return count > 16 ? someAreSame(a, i * 2, b, j * 2, count * 2) : fewAreSame(a, i * 2, b, j * 2, count * 2);
}

export function $matches(a: Flat, i: int, b: Flat, j: int, count: int): boolean {
  if (a instanceof Str8 && b instanceof Str8) return sameBytes(a, i, b, j, count);
  return a instanceof Str16 && b instanceof Str16 ? sameWide(a, i, b, j, count) : $sameSoFar(a, i, b, j, count) === count;
}

/** `what` fits there. */
function occursAt(s: string, i: int, what: string): boolean {
  "use noinline";
  "use repeatable";
  if (s instanceof Str8 && what instanceof Str8) return sameBytes(s, i, what, 0, what.length);
  const base = $baseOf(s);
  const other = $baseOf(what);
  return $matches(base, $startOf(s) + i, other, $startOf(what), what.length);
}

function isPartOf(s: string, whole: Flat, at: int): boolean {
  if (!(s instanceof Rope)) return $matches(s as Flat, 0, whole, at, s.length);
  const right = s.right;
  if (right === null) return $matches(s.left as Flat, s.start, whole, at, s.length);
  if (right.length === s.length) return isPartOf(right, whole, at);
  const left = s.left;
  return isPartOf(left, whole, at) && (left.length === s.length || isPartOf(right, whole, at + left.length));
}

/** They are equally long. */
export function $sameAsLiteral(s: string, literal: string): boolean {
  return isPartOf(s, literal as Flat, 0);
}

function sameChars(a: string, b: string): boolean {
  "use noinline";
  "use repeatable";
  if (a.hash !== 0 && b.hash !== 0 && ((a.hash ^ b.hash) & 0x7fffffff) !== 0) return false;
  if (a instanceof Str8 && b instanceof Str8) return sameBytes(a, 0, b, 0, b.length);
  const x = $baseOf(a), y = $baseOf(b);
  return $matches(x, $startOf(a), y, $startOf(b), b.length);
}

declare function $isUsual(): boolean;

export function $sameText(a: string, b: string): boolean {
  "use open";
  if ($isUsual() && (a.hash & b.hash) < 0) return (a as Str) === (b as Str);
  if ((a as Str) === (b as Str)) return true;
  if ((a.hash & b.hash) < 0 || a.length !== b.length) return false;
  if ($isSpecialized() && a instanceof Str8 && b instanceof Str8 && b.length > 0 && a.chars[b.length - 1] !== b.chars[b.length - 1]) return false;
  return sameChars(a, b);
}

/** For where they are likely to be. */
export function isSameText(a: string, b: string): boolean {
  "use inline";
  return a instanceof Str8 && b instanceof Str8 ? a.length === b.length && sameBytes(a, 0, b, 0, b.length) : $sameText(a, b);
}

/** A hash is found once, and it is hardly ever the same, which cannot be said of lengths. */
export function indexByHash<T>(items: T[], s: string, from: u32): int {
  const hash = $hashOfText(s);
  for (let i = from; i < items.length; i++) {
    const e = items[i];
    if (e instanceof Str8 && ((e.hash ^ hash) & 0x7fffffff) !== 0 && e.hash !== 0) continue;
    if (typeof e === "string" && e.length === s.length && $hashOfText(e) === hash && isSameText(e, s)) return i;
  }
  return -1;
}

/** How many of `count` units are the same before the first difference. */
export function commonPrefix(x: Str8, i: int, y: Str8, j: int, count: int): int {
  const a = $bytesOf(x.chars);
  const b = $bytesOf(y.chars);
  check(i >= 0 && j >= 0 && i + count <= a.length && j + count <= b.length);
  if (count >= 8) {
    let k = 0;
    while (k + 8 < count && load64(a, i + k) === load64(b, j + k)) k += 8;
    if (k + 8 > count) k = count - 8;
    return k + (ctz64(load64(a, i + k) ^ load64(b, j + k)) >> 3);
  }
  if (count >= 4) {
    const first = u64((load32(a, i) ^ load32(b, j)) >>> 0);
    const last = u64((load32(a, i + count - 4) ^ load32(b, j + count - 4)) >>> 0);
    return Math.min(ctz64(first | wrapU64(last << u64((count - 4) * 8))) >> 3, count);
  }
  let k = 0;
  while (k < count && a[i + k] === b[j + k]) k++;
  return k;
}

/** Of four bytes or more. What is missing is 0. */
function firstEight(bytes: Uint8Array): u64 {
  "use inline";
  const at = Math.min(bytes.length, 8) - 4;
  return u64(load32(bytes, 0)) | wrapU64(u64(load32(bytes, at)) << u64(at * 8));
}

/** Bit 0: the space, the digits and the small letters. Bit 1: the same with capitals. */
const plain = fixed<u8>(256, 0);
for (let c = 32; c < 123; c++) plain[c] = c === 32 || (c >= 48 && c < 58) ? 3 : c >= 97 ? 1 : c >= 65 && c < 91 ? 2 : 0;

export function orderIfPlain(a: string, b: string): Int<-1, 2> {
  "use inline";
  "use open";
  "use hot";
  "use repeatable";
  if (!(a instanceof Str8) || !(b instanceof Str8) || Math.min(a.length, b.length) < 4) return 2;
  const x = firstEight($bytesOf(a.chars));
  const y = firstEight($bytesOf(b.chars));
  if (x === y) return Math.max(a.length ^ b.length, a.length - 8) <= 0 ? 0 : 2;
  const shift = u64(ctz64(x ^ y) & 56);
  if ((plain[int((x >> shift) & 255n)] & plain[int((y >> shift) & 255n)]) === 0) return 2;
  return swap64(x) < swap64(y) ? -1 : 1;
}

function wordOfUnits(s: string, count: Int<1, 8>): u64 {
  "use noinline";
  const base = $baseOf(s), start = $startOf(s);
  let word: u64 = 0n;
  for (let i = count - 1; i >= 0; i--) {
    const c = $unitAt(base, start + i);
    if (c > 254) return 0xffffffffffffffffn;
    word = wrapU64(word << 8n) | u64(c);
  }
  return word;
}

/** The first `count` units as bytes, the first one lowest. If they do not fit, it is what no literal has that the compiler asks about. */
export function $wordOfText(s: string, count: Int<1, 8>): u64 {
  "use inline";
  if (!(s instanceof Str8)) return wordOfUnits(s, count);
  const bytes = $bytesOf(s.chars);
  if (count === 8) return load64(bytes, 0);
  if (count >= 4) return u64(load32(bytes, 0)) | wrapU64(u64(load32(bytes, count - 4)) << u64(count * 8 - 32));
  return count === 1 ? u64(bytes[0]) : u64(load16(bytes, 0) | (load16(bytes, count - 2) << (count * 8 - 16)));
}

/** False if it is none of the literals that have left their marks. As `sieve` in compiler/stmts.ts. */
export function $mayBeAmong(s: string, factor: i32, marks: string): boolean {
  "use inline";
  if (!(s instanceof Str8) || s.length === 0) return true;
  const mixed = Math.imul(s.length ^ (s.chars[0] << 8) ^ (s.chars[s.length >> 1] << 16) ^ (s.chars[s.length - 1] << 24), factor);
  return (marks as Str8).chars[mixed >>> 24] === ((mixed >>> 16) & 127);
}

export function $isShortAtom(s: string, count: Int<1, 8>, word: u64, literal: string): boolean {
  "use inline";
  return (s.hash | 0) < 0 ? (s as Str) === (literal as Str) : s.length === count && $wordOfText(s, count) === word;
}

export function $isShortText(s: string, count: Int<1, 8>, word: u64): boolean {
  "use inline";
  return s.length === count && $wordOfText(s, count) === word;
}

function orderOf(p: u64, q: u64): Int<-1, 1> {
  return p < q ? -1 : p > q ? 1 : 0;
}

function orderOfBytes(a: Uint8Array, b: Uint8Array): int {
  "use inline";
  const count = Math.min(a.length, b.length);
  let order = 0;
  if (count >= 8) {
    let k = 0;
    while (k + 8 < count && load64(a, k) === load64(b, k)) k += 8;
    if (k + 8 > count) k = count - 8;
    order = orderOf(swap64(load64(a, k)), swap64(load64(b, k)));
  } else if (count >= 4) {
    const p = u64(load32(a, 0)) | wrapU64(u64(load32(a, count - 4)) << 32n), q = u64(load32(b, 0)) | wrapU64(u64(load32(b, count - 4)) << 32n);
    order = orderOf(swap64(p), swap64(q));
  } else if (count > 0) {
    order = ((a[0] << 16) | (a[count >> 1] << 8) | a[count - 1]) - ((b[0] << 16) | (b[count >> 1] << 8) | b[count - 1]);
  }
  return order !== 0 ? order : a.length - b.length;
}

function orderOfAny(a: string, b: string): int {
  "use noinline";
  "use repeatable";
  const x = $baseOf(a);
  const y = $baseOf(b);
  const i = $startOf(a);
  const j = $startOf(b);
  if (x instanceof Str8 && y instanceof Str8) return orderOfBytes($bytesOf(x.chars).subarray(i, i + a.length), $bytesOf(y.chars).subarray(j, j + b.length));
  const n = Math.min(a.length, b.length), k = $sameSoFar(x, i, y, j, n);
  return k < n ? $unitAt(x, i + k) - $unitAt(y, j + k) : a.length - b.length;
}

export function $compare(a: string, b: string): int {
  "use repeatable";
  return a instanceof Str8 && b instanceof Str8 ? orderOfBytes($bytesOf(a.chars), $bytesOf(b.chars)) : orderOfAny(a, b);
}

/** The last eight bytes count as a word, also if some have been part of the one before. Less than eight make up one word. */
/** All of fewer than eight, some twice. */
function fewBytes(bytes: Uint8Array): u64 {
  "use inline";
  const count = bytes.length;
  if (count >= 4) return u64(load32(bytes, 0)) | wrapU64(u64(load32(bytes, count - 4)) << 32n);
  return count === 0 ? 0n : u64(bytes[0] | (bytes[count >> 1] << 8) | (bytes[count - 1] << 16));
}

function checksum(bytes: Uint8Array, start: u32): u32 {
  "use inline";
  const count = bytes.length;
  if (count < 8) return crc32c64(start, fewBytes(bytes));
  let sum = start;
  for (let i = 0; i + 8 < count; i += 8) sum = crc32c64(sum, load64(bytes, i));
  return crc32c64(sum, load64(bytes, count - 8));
}

function checksumOfUnits(bytes: Uint8Array, count: u32): u32 {
  let low = count, high: u32 = 0;
  const add = (units: u8x16): void => {
    const apart = as64(shuffle(units, u8x16(0, 2, 4, 6, 8, 10, 12, 14, 1, 3, 5, 7, 9, 11, 13, 15)));
    low = crc32c64(low, lane(apart, 0));
    high = crc32c64(high, lane(apart, 1));
  };
  const size = bytes.length;
  for (let i = 0; i + 16 < size; i += 16) add(load(simd128(), bytes, i));
  if (size >= 16) add(load(simd128(), bytes, size - 16));
  else if (size >= 8) add(as8(u64x2(load64(bytes, 0), load64(bytes, size - 8))));
  else add(as8(u32x4(size < 2 ? 0 : (load16(bytes, 0) | (load16(bytes, count & 2) << 16)) >>> 0, size < 2 ? 0 : load16(bytes, size - 2), 0, 0)));
  return (low ^ Math.imul(high, 0x85ebca6b)) >>> 0;
}

/** As `hashOf` in compiler/layout.ts. The upper bytes add nothing if they are 0. */
/** Negative, zero or positive. */
export function orderOfTexts(a: string, b: string): int {
  "use inline";
  return $compare(a, b);
}

function computeHash(s: string): u32 {
  "use noinline";
  const f = $baseOf(s);
  const start = $startOf(s);
  const sum = f instanceof Str8 ? checksum($bytesOf(f.chars).subarray(start, start + s.length), s.length) : checksumOfUnits($bytesOfUnits(f.chars).subarray(start * 2, (start + s.length) * 2), s.length);
  const hash = mixed(sum);
  if ($isMine(s)) s.hash = hash;
  return hash;
}

function mixed(sum: u32): u32 {
  "use inline";
  const h = Math.imul(sum, 0x9e3779b1);
  return ((h ^ (h >>> 15)) | 0x40000000) & 0x7fffffff;
}

export function $hashOfBytes(s: Str8, from: u32, count: u32): u32 {
  "use inline";
  return mixed(checksum($bytesOf(s.chars).subarray(from, from + count), count));
}

/** The hash, if that can be had with no call. Else 0. */
export function hashIfFew(s: string): u32 {
  "use inline";
  if (s.hash !== 0) return s.hash & 0x7fffffff;
  $rarely();
  if (!(s instanceof Str8) || s.length > 64) return 0;
  const hash = $hashOfBytes(s, 0, s.length);
  if (!$isTask() && $isMine(s)) s.hash = hash;
  return hash;
}

export function $copyOfPart(s: string, from: u32, count: u32): string {
  "use noinline";
  return part(s, from, from + count);
}

export function $isAllAt(s: Str8, at: u32, count: u32, what: string): boolean {
  "use inline";
  return what.length === count && $isAt(s, at, what);
}

/** False can also mean that it takes longer to tell. */
export function $isFewAt(s: Str8, at: u32, count: Int<0, 16>, what: string): boolean {
  "use inline";
  return what instanceof Str8 && what.length === count && sameBytes(s, at, what, 0, count);
}

/** So can it here. */
export function $isTwin(a: string, b: string): boolean {
  "use inline";
  return (a as Str) === (b as Str) || (a instanceof Str8 && a.length <= 16 && $isFewAt(a, 0, a.length, b));
}

export function $knownHash(s: string): u32 {
  "use inline";
  return s.hash & 0x7fffffff;
}

/** `what` fits there. */
export function $isAt(s: string, at: u32, what: string): boolean {
  "use inline";
  return s instanceof Str8 && what instanceof Str8 ? sameBytes(s, at, what, 0, what.length) : occursAt(s, at, what);
}

/** The same text, without the way round if there is one. */
export function $settled(s: string): string {
  "use inline";
  return s instanceof Rope && s.right === null && s.left.length === s.length ? s.left : s;
}

export function $hashOfText(s: string): u32 {
  return s.hash !== 0 ? s.hash & 0x7fffffff : computeHash(s);
}

export function $partOfHash(s: string, shift: Int<0, 30>, mask: u16): u16 {
  "use inline";
  return ($hashOfText(s) >>> shift) & mask;
}

export function $unitAt(s: Flat, i: int): u16 {
  "use inline";
  return s instanceof Str8 ? s.chars[i] : s.chars[i];
}

function slowCharCodeAt(s: string, i: int): u16 {
  "use noinline";
  "use open";
  return s instanceof Str16 ? s.chars[i] : unitOfRope(s, i);
}

/** A copy that goes through `s` in a loop asks once where the units are. They stay there, whatever becomes of the rope. */
function isWalked(s: string): boolean {
  "use noinline";
  return s.length === 0;
}

function baseOfWalk(s: string): string {
  "use noinline";
  "use repeatable";
  "use rearranging";
  return $baseOf(s);
}

function startOfWalk(s: string): u32 {
  "use noinline";
  "use repeatable";
  return $startOf(s);
}

function unitOfRope(s: string, i: int): u16 {
  "use noinline";
  "use open";
  const text = s;
  check(s instanceof Rope && i >= 0 && i < s.length);
  if ($isProfiled() && isWalked(text)) {
    const walked = baseOfWalk(text), start = startOfWalk(text);
    if (walked instanceof Str8) return walked.chars[start + i];
    $unexpected();
  }
  if (s.right !== null) return $unitAt($baseOf(s), $startOf(s) + i);
  const base = s.left;
  if (base instanceof Str8) return base.chars[s.start + i];
  check(base instanceof Str16);
  return base.chars[s.start + i];
}

function unitOfPart(s: string, i: int): u16 {
  "use inline";
  if (!(s instanceof Rope) || s.right !== null) return unitOfRope(s, i);
  check(i >= 0 && i < s.length);
  const base = s.left;
  return base instanceof Str8 ? base.chars[s.start + i] : base instanceof Str16 ? base.chars[s.start + i] : unitOfRope(s, i);
}

/** `s.charCodeAt(i)`, with no call if the units are at hand. */
export function narrowUnit(s: string, i: int): u16 {
  "use inline";
  if (s instanceof Str8) return s.chars[i];
  $rarely();
  return s instanceof Str16 ? s.chars[i] : unitOfPart(s, i);
}

export function wideUnit(s: string, i: int): u16 {
  "use inline";
  if (s instanceof Str16) return s.chars[i];
  $rarely();
  return s instanceof Str8 ? s.chars[i] : unitOfPart(s, i);
}

export function eitherUnit(s: string, i: int): u16 {
  "use inline";
  if (s instanceof Str8) return s.chars[i];
  if (s instanceof Str16) return s.chars[i];
  $rarely();
  return unitOfPart(s, i);
}

function slowCodePointAt(s: string, i: int): Int<0, 0x10ffff> {
  "use noinline";
  "use open";
  if (!(s instanceof Str16)) return codePointOfRope(s, i);
  const c = s.chars[i], d = s.chars[Math.min(i + 1, s.length - 1)];
  return (((c & 0xfc00) ^ 0xd800) | ((d & 0xfc00) ^ 0xdc00)) !== 0 ? c : 0x10000 + ((c & 1023) << 10) + (d & 1023);
}

function codePointOfRope(s: string, i: int): Int<0, 0x10ffff> {
  "use noinline";
  "use open";
  const c = slowCharCodeAt(s, i);
  const d = (c & 0xfc00) === 0xd800 && i + 1 < s.length ? slowCharCodeAt(s, i + 1) : 0;
  return (d & 0xfc00) !== 0xdc00 ? c : 0x10000 + ((c & 1023) << 10) + (d & 1023);
}

function wideSingle(c: u16): string {
  "use noinline";
  "use repeatable";
  const wide = new Str16(1);
  wide.chars[0] = c;
  return wide;
}

export function textOfPair(first: u16, second: u16): string {
  "use noinline";
  "use repeatable";
  const wide = new Str16(2);
  wide.chars[0] = first;
  wide.chars[1] = second;
  return wide;
}

export function $single(c: u16): string {
  "use inline";
  return c > 255 ? wideSingle(c) : narrowSingle(c);
}

export function textOfUnit(c: u16): string {
  "use inline";
  return $single(c);
}

/** Who cuts a text and joins it again, over and over, need not copy it each time. Null if it takes more steps to get there. */
function partOfRope(s: string, from: int, to: int, steps: int): string | null {
  "use noinline";
  if (to - from === s.length) return s;
  if (!(s instanceof Rope)) return part(s, from, to);
  const left = s.left, right = s.right, middle = left.length;
  if (right === null) return part(s, from, to);
  if (steps === 0 || !$isMine(s)) return null;
  if (to <= middle) return partOfRope(left, from, to, steps - 1);
  if (from >= middle) return partOfRope(right, from - middle, to - middle, steps - 1);
  const first = partOfRope(left, from, middle, steps - 1), second = first === null ? null : partOfRope(right, 0, to - middle, steps - 1);
  return second === null ? null : $concat(first!, second);
}

declare function $isUsual(): boolean;
declare function $mentions(word): boolean;

/** As JavaScriptCore has it: as wide as the piece that it is cut from */
function widePart(s: string, from: int, count: int): string {
  "use noinline";
  for (let steps = 0; steps < 8 && s instanceof Rope && s.right !== null && $isMine(s); steps++) {
    const middle = s.left.length;
    if (from < middle && from + count > middle) break;
    if (from < middle) s = s.left;
    else (from -= middle), (s = s.right);
  }
  if (count === s.length) return s;
  const base = $baseOf(s), start = $startOf(s) + from;
  if (base instanceof Str8) return part(s, from, from + count);
  check(start >= 0 && count >= 0 && count <= 2147483647 && start + count <= base.length);
  if (count > LONGEST_COPIED_PART && count * 16 >= base.length) return new WideRope(count, base, null, start);
  const same = new Str16(count);
  $copyUnits(same, 0, base, start, count);
  return same;
}

/** What JavaScriptCore keeps in two bytes a unit, whatever the units are */
export function $inTwoBytes(s: string): string {
  if (!$isUsual() || !$mentions("%shows texts") || s.length < 2 || isWide(s)) return s;
  const wide = new Str16(s.length);
  $copyChars(wide, 0, $baseOf(s), $startOf(s), s.length);
  return wide;
}

export function $asWideAs(s: string, from: string): string {
  "use inline";
  return $isUsual() && $mentions("%shows texts") && isWide(from) ? $inTwoBytes(s) : s;
}

/** Of two parts, the one that makes their sum wide */
export function $widerOf(a: string, b: string): string {
  "use inline";
  return $isUsual() && $mentions("%shows texts") && b.length > 1 && isWide(b) ? b : a;
}

/** And what it does not */
export function $asKeyIs(s: string): string {
  "use inline";
  return $isUsual() && $mentions("%shows texts") && isWide(s) && !$hasWide($baseOf(s), $startOf(s), s.length) ? $copyOf($baseOf(s), $startOf(s), s.length) : s;
}

function part(s: string, from: int, to: int): string {
  const count = to - from;
  if (count === s.length) return s;
  if (count <= 0) return "";
  if ($isUsual() && $mentions("%shows texts") && count > 12 && isWide(s)) return widePart(s, from, count);
  const near = s instanceof Rope && s.right !== null && s.length >= 4096 ? partOfRope(s, from, to, 3) : null;
  if (near !== null) return near;
  const base = $baseOf(s);
  const start = $startOf(s) + from;
  if (count <= LONGEST_COPIED_PART || (count <= LONGEST_SET_FREE && count * 16 < base.length)) return $copyOf(base, start, count);
  check(start >= 0 && start + count <= base.length);
  return base instanceof Str8 ? new Rope(count, base, null, start) : new WideRope(count, base, null, start);
}

/** A copy knows whether that is all that happens to the result of the instruction. */
function isOnlyCompared(from: int): boolean {
  "use noinline";
  return from < 0;
}

/** A copy knows whether `textBetween` has yet to make it. */
export function isBetween(s: string): boolean {
  "use noinline";
  return s.length > 0x7ffffff0;
}

function unitsAround(s: string): Flat {
  "use noinline";
  return $baseOf(s);
}

function startAmongUnits(s: string): u32 {
  "use noinline";
  return $startOf(s);
}

export function isSameAsPart(part: string, what: string): boolean {
  "use open";
  if (part.length !== what.length) return false;
  const units = unitsAround(part), from = startAmongUnits(part);
  return units instanceof Str8 && what instanceof Str8 ? sameBytes(units, from, what, 0, what.length) : occursAt(units, from, what);
}

function quickPart(s: string, from: int, to: int): string {
  "use inline";
  const count = to - from;
  if (isSpecialized() && isOnlyCompared(from)) {
    return ifNarrow<string>(s, (units, begin) => textBetween(units, (begin + from) >>> 0, (begin + Math.max(from, to)) >>> 0), () => part(s, from, to));
  }
  if (!isSpecialized() || (count - 1) >>> 0 > 63) return part(s, from, to);
  const few = (units: Str8, at: int): string => (count === 1 ? $single(units.chars[at]) : fewOf(units, at, count as Int<0, 64>));
  return ifNarrow<string>(s, (units, begin) => few(units, begin + from), () => part(s, from, to));
}

export function $relative(i: int, length: int): int {
  "use inline";
  return i < 0 ? Math.max(length + i, 0) : Math.min(i, length);
}

export function $isSpace(c: int): boolean {
  "use inline";
  return c < 128 ? c === 32 || (c >= 9 && c <= 13) : isRareSpace(c);
}

function isRareSpace(c: int): boolean {
  "use noinline";
  if (c === 0xa0 || c === 0x1680 || c === 0xfeff || (c >= 0x2000 && c <= 0x200a)) return true;
  return c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000;
}

export function $fromCodes(codes: u16[]): string {
  let all: i32 = 0;
  for (const c of codes) all |= c;
  if (all > 255) {
    const wide = new Str16(codes.length);
    for (let i = 0; i < codes.length; i++) wide.chars[i] = codes[i];
    return wide;
  }
  const s = new Str8(codes.length);
  for (let i = 0; i < codes.length; i++) s.chars[i] = codes[i] & 255;
  return s;
}

/** For what goes into a string: `memmove` is several times slower on Zen where it writes a little further into a page than it reads. */
export function $copyInto(to: Uint8Array, from: Uint8Array): void {
  const i = from.length >= 256 ? copyAhead(from, to) : 0;
  to.set(from.subarray(i), i);
}

export function $narrowest(s: Flat): Flat {
  if (s instanceof Str8) return s;
  for (let i = 0; i < s.length; i++) if (s.chars[i] > 255) return s;
  const narrow = new Str8(s.length);
  for (let i = 0; i < s.length; i++) narrow.chars[i] = s.chars[i] & 255;
  return narrow;
}

export function $fromLatin1(bytes: Uint8Array): string {
  if (bytes.length > 32) return fromSome(bytes);
  const s = new Str8(bytes.length);
  $copyFew($bytesOf(s.chars), 0, bytes, 0, bytes.length);
  return s;
}

function fromSome(bytes: Uint8Array): Str8 {
  "use noinline";
  const count = bytes.length;
  if (count < 32 || count > 128) return fromMany(bytes);
  const s = new Str8(count);
  const room = $bytesOf(s.chars);
  $copyFew(room, 0, bytes, 0, 32);
  $copyFew(room, count - 32, bytes, count - 32, 32);
  if (count <= 64) return s;
  $copyFew(room, 32, bytes, 32, 32);
  $copyFew(room, count - 64, bytes, count - 64, 32);
  return s;
}

function fromMany(bytes: Uint8Array): Str8 {
  "use noinline";
  const s = new Str8($fitting(bytes.length));
  $copyInto($bytesOf(s.chars), bytes);
  return s;
}

export function latin1(bytes: Uint8Array): string {
  return $fromLatin1(bytes);
}

/** What `use` is given ends with this call. */
export function $lend<R>(bytes: Uint8Array, use: (bytes: Uint8Array) => R): R {
  const none = new Uint8Array(0);
  return use(none.length > 0 ? none : bytes);
}

export function makeLatin1(length: int, fill: (bytes: Uint8Array) => void): string {
  const s = new Str8($fitting(length));
  s.chars.fill(0);
  $lend($bytesOf(s.chars), fill);
  return s;
}

export function latin1InBlocks<W, F>(
  d: Cpu<W, F>,
  length: int,
  step: u8,
  hasMore: () => boolean,
  next: () => U8<W>,
  rest: (bytes: Uint8Array) => void,
): string {
  "use inline";
  check(step <= d.bytes);
  const s = new Str8($fitting(length));
  const bytes = $bytesOf(s.chars);
  let at = 0;
  for (; at + d.bytes <= bytes.length && hasMore(); at += step) {
    prefetch(d, bytes, at + 2048);
    store(bytes, at, next());
  }
  bytes.fill(0, at);
  $lend(bytes.subarray(at), rest);
  return s;
}

export function $joinTexts(parts: string[], separator: string): string {
  if (parts.length === 0) return "";
  let length = separator.length * (parts.length - 1);
  let wide = isWide(separator);
  for (const p of parts) {
    length += p.length;
    wide ||= isWide(p);
  }
  const s = wide ? new Str16($fitting(length)) : new Str8($fitting(length));
  const between = $flat(separator);
  let end = 0;
  for (let i = 0; i < parts.length; i++) {
    if (i > 0 && separator.length === 1 && s instanceof Str8) {
      s.chars[end++] = $unitAt(between, 0) & 255;
    } else if (i > 0 && separator.length > 0) {
      $copyChars(s, end, between, 0, separator.length);
      end += separator.length;
    }
    const p = parts[i];
    if (s instanceof Str8 && p instanceof Str8 && p.length <= 32) $copyFew($bytesOf(s.chars), end, $bytesOf(p.chars), 0, p.length);
    else $copyChars(s, end, $baseOf(p), $startOf(p), p.length);
    end += p.length;
  }
  return s;
}

function splitBytes(s: Str8, separator: u16): string[] {
  const parts: string[] = [], bytes = $bytesOf(s.chars), wanted = splat8(simd128(), separator & 255);
  let from = 0;
  const cut = (at: int): void => {
    parts.push(s.text(from, at));
    from = at + 1;
  };
  let count = 16;
  for (let at = 0; at + 16 <= bytes.length; at += 16) count += $popcount(equalBits(load(simd128(), bytes, at), wanted));
  $vecReserve(parts, Math.min(count, bytes.length + 1));
  let i = separator > 255 ? bytes.length : 0;
  for (; i + 16 <= bytes.length; i += 16) for (let some = equalBits(load(simd128(), bytes, i), wanted); some !== 0n; some &= wrapU64(some - 1n)) cut(i + $ctz64(some));
  for (; i < bytes.length; i++) if (bytes[i] === separator) cut(i);
  cut(bytes.length);
  return parts;
}

function pushCodePoint(into: u16[], c: Int<0, 1114111>): void {
  if (c < 0x10000) into.push(c);
  else into.push(0xd800 + ((c - 0x10000) >> 10), 0xdc00 + (c & 1023));
}

class CodePoints implements Value {
  at: int = 0;
  next: int = 0;
  constructor(readonly s: string) {}

  $next(): boolean {
    this.at = this.next;
    if (this.at >= this.s.length) return false;
    this.next = this.at + (this.s.codePointAt(this.at) > 0xffff ? 2 : 1);
    return true;
  }

  $cur(): string {
    return this.next === this.at + 1 ? $single(this.s.charCodeAt(this.at)) : part(this.s, this.at, this.next);
  }
}

/** Null if `s` has anything but ASCII. The 26 letters from `first` on change their case. */
function mapAscii(s: string, first: u8): string | null {
  "use inline";
  if (s instanceof Str8 && s.length <= 8) {
    const word = s.length === 8 ? load64($bytesOf(s.chars), 0) : fewBytes($bytesOf(s.chars));
    if (((word & 0x8080808080808080n) | flipsOf(word, first)) === 0n) return s;
  }
  return mapAny(s, first);
}

function flipsOf(x: u64, first: u8): u64 {
  "use inline";
  const moved = wrapU64(x + u64(128 - first) * 0x0101010101010101n);
  return (wrapU64(moved & ~(moved - 0x1a1a1a1a1a1a1a1an)) & 0x8080808080808080n) >> 2n;
}

function mapAny(s: string, first: u8): string | null {
  "use noinline";
  const text = s instanceof Str8 ? s : isWide(s) ? $copyOf($baseOf(s), $startOf(s), s.length) : $flat(s);
  return text instanceof Str8 ? $mapBytes(text, first, 0, text.length) : null;
}

function mapMany(from: Uint8Array, first: u8): string | null {
  "use noinline";
  const out = new Str8(from.length);
  return changeCase(from, $bytesOf(out.chars), first) ? out : null;
}

/** It has the hash at once: to read what has just been stored in pieces that overlap takes long. */
export function $mapBytes(text: Str8, first: u8, start: int, end: int): string | null {
  const from = $bytesOf(text.chars).subarray(start, end), skipped = $relative(start, text.length), count = from.length;
  if (count >= 128) return hasCaseToChange(from, first) ? mapMany(from, first) : part(text, skipped, skipped + count);
  const flips = (x: u64): u64 => flipsOf(x, first);
  const last = count >= 8 ? load64(from, count - 8) : fewBytes(from);
  let all = last, changes = flips(last);
  for (let i = 0; i + 8 < count; i += 8) {
    all |= load64(from, i);
    changes |= flips(load64(from, i));
  }
  if ((all & 0x8080808080808080n) !== 0n) return null;
  if (changes === 0n) return part(text, skipped, skipped + count);
  const mapped = last ^ flips(last);
  if (count === 1) return $single(int(mapped & 255n));
  const out = new Str8(count), to = $bytesOf(out.chars);
  let sum: u32 = count;
  for (let i = 0; i + 8 < count; i += 8) {
    const word = load64(from, i) ^ flips(load64(from, i));
    store64(to, i, word);
    sum = crc32c64(sum, word);
  }
  if (count >= 8) {
    store64(to, count - 8, mapped);
  } else if (count >= 4) {
    store32(to, 0, int(mapped & 0xffffffffn));
    store32(to, count - 4, int(mapped >> 32n));
  } else {
    store16(to, 0, int(mapped & 0xffffn));
    to[count - 1] = int(mapped >> 16n) & 255;
  }
  out.hash = mixed(crc32c64(sum, mapped));
  return out;
}

function staysAsItIs(s: string, first: u8): boolean {
  "use inline";
  return isSpecialized() && s instanceof Str8 && s.length === 1 && s.chars[0] < 128 && (s.chars[0] - first) >>> 0 >= 26;
}

function lowered(s: string): string | null {
  "use noinline";
  "use repeatable";
  return mapAscii(s, 65);
}

function raised(s: string): string | null {
  "use noinline";
  "use repeatable";
  return mapAscii(s, 97);
}

export function asciiLower(s: string): string | null {
  "use inline";
  return staysAsItIs(s, 65) ? s : lowered(s);
}

export function asciiUpper(s: string): string | null {
  "use inline";
  return staysAsItIs(s, 97) ? s : raised(s);
}

function repeated(s: string, length: int): string {
  const base = $baseOf(s);
  const out = base instanceof Str8 ? new Str8(length) : new Str16(length);
  $copyChars(out, 0, base, $startOf(s), Math.min(s.length, length));
  for (let done: int = s.length; done < length; done *= 2) $copyChars(out, done, out, 0, Math.min(done, length - done));
  return out;
}

const indents: Fixed<string | null> = fixed<string | null>(64, null);

function indent(length: Int<0, 63>): string {
  "use noinline";
  const made = repeated(" ", length);
  if (!$isTask() && !$isOut()) indents[length] = made;
  return made;
}

function padding(fill: string, count: int): string {
  if (count <= 0 || fill.length === 0) return "";
  return fill.repeat(Math.trunc(count / fill.length)) + fill.slice(0, count % fill.length);
}

/** With `fill`, over and over, in the `count` places from `at` on. */
function padded(s: string, fill: string, count: int, at: int): string {
  const out = isWide(s) || isWide(fill) ? new Str16(s.length + count) : new Str8(s.length + count);
  if (out instanceof Str8 && fill instanceof Str8 && fill.length === 1) {
    $bytesOf(out.chars).fill(fill.chars[0], at, at + count);
  } else {
    $copyChars(out, at, $baseOf(fill), $startOf(fill), Math.min(fill.length, count));
    for (let done: int = fill.length; done < count; done *= 2) $copyChars(out, at + done, out, at, Math.min(done, count - done));
  }
  $copyChars(out, at === 0 ? count : 0, $baseOf(s), $startOf(s), s.length);
  return out;
}

export abstract class String {
  static $call<T>(x: T): string {
    return $str(x);
  }

  static fromCharCode(...codes: int[]): string {
    if (codes.length === 1) return $single(codes[0] & 0xffff);
    return $fromCodes(codes.map<u16>(c => c & 0xffff));
  }

  static fromCodePoint(...codes: int[]): string {
    const out: u16[] = [];
    for (const c of codes) pushCodePoint(out, c);
    return $fromCodes(out);
  }

  $iter(): CodePoints {
    return new CodePoints(this);
  }

  $index(i: int): string {
    "use open";
    return $single(this.charCodeAt(i));
  }

  charCodeAt(i: int): u16 {
    "use open";
    const s = this;
    return s instanceof Str8 ? s.chars[i] : slowCharCodeAt(s, i);
  }

  /** For who does not see to it that a text is flat */
  $unitOfSettled(i: int): u16 {
    const s = this;
    if (s instanceof Str8) return s.chars[i];
    const flat = $settled(s);
    return flat instanceof Str8 ? flat.chars[i] : slowCharCodeAt(s, i);
  }

  codePointAt(i: int): Int<0, 0x10ffff> {
    "use inline";
    const s = this;
    return s instanceof Str8 ? s.chars[i] : slowCodePointAt(s, i);
  }

  charAt(i: int): string {
    "use open";
    return i >= 0 && i < this.length ? $single(this.charCodeAt(i)) : "";
  }

  at(i: int): string | undefined {
    "use open";
    const k = i < 0 ? this.length + i : i;
    return k >= 0 && k < this.length ? $single(this.charCodeAt(k)) : undefined;
  }

  toString(): string {
    return this;
  }

  isWellFormed(): boolean {
    return $isWellFormed(this);
  }

  concat(other: string): string {
    return this + other;
  }

  slice(from: int = 0, to: int = this.length): string {
    "use open";
    return quickPart(this, $relative(from, this.length), $relative(to, this.length));
  }

  private all(): $Part {
    "use inline";
    return new $Part($baseOf(this), $startOf(this), this.length, this);
  }

  $slice(from: int = 0, to: int = this.length): $Part {
    "use inline";
    return this.all().$slice(from, to);
  }

  $substring(from: int, to: int = this.length): $Part {
    "use inline";
    return this.all().$substring(from, to);
  }

  $trim(): $Part {
    "use inline";
    return this.all().$trim();
  }

  $split(separator: string): $Pieces {
    "use inline";
    return this.all().$split(separator);
  }

  substring(from: int, to: int = this.length): string {
    "use open";
    const a = Math.min(Math.max(from, 0), this.length);
    const b = Math.min(Math.max(to, 0), this.length);
    return quickPart(this, Math.min(a, b), Math.max(a, b));
  }

  indexOf(what: string, from: int = 0): int {
    "use inline";
    const slowly = (): int => this.placeOf(what, Math.min(Math.max(from, 0), this.length));
    if (!(what instanceof Str8) || what.length !== 1) return slowly();
    const near = (units: Str8, begin: int): int => {
      const at = $findByte(units, begin + Math.max(from, 0), begin + this.length, what.chars[0]);
      return at < 0 ? -1 : at - begin;
    };
    return ifNarrowOnce<int>(this, near, slowly);
  }

  private placeOf(what: string, i: int): int {
    if (what.length === 0) return i;
    if (this instanceof Str16 && what.length === 1) return $findUnit(this, i, this.length, what.charCodeAt(0));
    const d = simd512();
    if (d !== null && this instanceof Str8 && what instanceof Str8 && this.length <= 64) return $findInFewBytes(d, this, what, i);
    if (d !== null && this instanceof Str16 && what instanceof Str16 && this.length <= 32) return $findInFewUnits(d, this, what, i);
    const w = simd256();
    if (w !== null && this instanceof Str8 && what instanceof Str8 && this.length <= 64) {
      if (this.length <= 32) return $findInFewBytes(w, this, what, i);
      if (what.length <= 32) return $findInSomeBytes(w, this, what, i);
    }
    const base = $baseOf(this);
    const other = $baseOf(what);
    const start = $startOf(this);
    const found = $find(base, start + i, start + this.length, other, $startOf(what), what.length);
    return found < 0 ? -1 : found - start;
  }

  lastIndexOf(what: string, from: int = this.length): int {
    const i = Math.min(Math.max(from, 0), this.length - what.length);
    if (what.length === 0 || i < 0) return Math.max(i, -1);
    const base = $baseOf(this);
    const other = $baseOf(what);
    const start = $startOf(this);
    const found = $findLast(base, start, start + i, other, $startOf(what), what.length);
    return found < 0 ? -1 : found - start;
  }

  includes(what: string, from: int = 0): boolean {
    return this.indexOf(what, from) >= 0;
  }

  startsWith(what: string, from: int = 0): boolean {
    "use open";
    const i = Math.min(Math.max(from, 0), this.length);
    return i + what.length <= this.length && occursAt(this, i, what);
  }

  endsWith(what: string, end: int = this.length): boolean {
    "use open";
    const i = Math.min(Math.max(end, 0), this.length) - what.length;
    return i >= 0 && occursAt(this, i, what);
  }

  split(separator: string): string[] {
    const parts: string[] = [];
    if (separator.length === 0) {
      for (let i = 0; i < this.length; i++) parts.push(this[i]);
      return parts;
    }
    const s = this;
    if (s instanceof Str8 && separator.length === 1) return splitBytes(s, separator.charCodeAt(0));
    let from = 0;
    $vecReserve(parts, 14);
    for (let i = this.placeOf(separator, 0); i >= 0; i = this.placeOf(separator, from)) {
      parts.push(part(this, from, i));
      from = i + separator.length;
    }
    parts.push(part(this, from, this.length));
    return parts;
  }

  replace(what: string, by: string): string {
    check(!by.includes("$"));
    const i = this.indexOf(what);
    return i < 0 ? this : part(this, 0, i) + by + part(this, i + what.length, this.length);
  }

  replaceAll(what: string, by: string): string {
    check(what.length > 0 && !by.includes("$"));
    return $joinTexts(this.split(what), by);
  }

  repeat(count: int): string {
    check(count >= 0);
    const length = this.length * count;
    if (length > 0 && length < 64 && this.length <= 2 && this.charCodeAt(0) === 32 && this.charCodeAt(this.length - 1) === 32) return indents[length] ?? indent(length);
    if (count === 1) return this;
    if (length <= 65536) return length === 0 ? "" : repeated(this, length);
    const many = Math.max(Math.trunc(16384 / this.length), 1);
    let result = this.repeat(count % many);
    let unit = this.repeat(many);
    for (let n = Math.trunc(count / many); n > 0; n = Math.trunc(n / 2)) {
      if (n % 2 === 1) result += unit;
      if (n > 1) unit += unit;
    }
    return result;
  }

  padStart(length: int, fill: string = " "): string {
    if (length > this.length && length <= 256 && this.length > 0 && fill.length > 0) return padded(this, fill, length - this.length, 0);
    return padding(fill, length - this.length) + this;
  }

  padEnd(length: int, fill: string = " "): string {
    if (length > this.length && length <= 256 && this.length > 0 && fill.length > 0) return padded(this, fill, length - this.length, this.length);
    return this + padding(fill, length - this.length);
  }

  trimStart(): string {
    let i = 0;
    while (i < this.length && $isSpace(this.charCodeAt(i))) i++;
    return part(this, i, this.length);
  }

  trimEnd(): string {
    let i: int = this.length;
    while (i > 0 && $isSpace(this.charCodeAt(i - 1))) i--;
    return part(this, 0, i);
  }

  trim(): string {
    "use noinline";
    return this.$trim().text();
  }

  toLowerCase(): string {
    return mapAscii(this, 65)!;
  }

  toUpperCase(): string {
    return mapAscii(this, 97)!;
  }
}
