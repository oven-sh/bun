"use dough";
// UTF-8, UTF-16 and Latin-1. Units of UTF-16 are given as bytes. What returns how far it has come leaves the end to code that goes by characters.
import { add, and, andNot, as16, as8, at256, blocksBefore, check, choose, chooseBits, compress, ctz64, early512, eq, gtSigned } from "dough";
import { int, isZero, lane, lessBits, load, load16, loadPart, max8, min16, min8, or, permute8x2, sameBits } from "dough";
import { latin1InBlocks, makeLatin1, pack16, popcount64, prefetch, repeat, shl, shr, shuffle, simd512, slide, splat16, splat32, splat8, store, storePart, sub, subSaturated, sum8, toAligned, topBits, u64, u8x16, unzip64 } from "dough";
import { widenHigh8, widenLow8, wideFor, widest, widestFor, withAvx3, withAvx512, wrapU64, xor, xor3, zipHigh, zipLow, willWrite } from "dough";
import type { Cpu } from "dough";
import { lowBits, placesToSqueeze, squeeze16, squeeze8, squeezeExactly, squeezeInTurn, squeezeSeconds } from "./squeeze.ts";

/** It can load and store part of a vector at no cost, and so goes on to the end. */
type Widest = Cpu<512, "avx512">;

export class Progress implements Value {
  constructor(
    readonly read: int,
    readonly written: int,
  ) {}
}

/** The vector at `at`, with zeros for what is beyond the end. */
function rest<W extends Width>(d: Cpu<W>, bytes: Uint8Array, at: int): U8<W> {
  "use inline";
  if (at + d.bytes <= bytes.length) return load(d, bytes, at);
  return at < bytes.length ? loadPart(d, bytes, at, bytes.length - at) : splat8(d, 0);
}

/** How many bytes come before the first for which `odd` has the highest bit. */
function lengthBefore<W extends Width>(d: Cpu<W>, bytes: Uint8Array, step: u8, odd: (v: U8<W>) => U8<W>): int {
  "use inline";
  const n = d.bytes;
  let i = bytes.length >= 16 * n && topBits(odd(load(d, bytes, 0))) === 0n ? toAligned(d, bytes) & step : 0;
  while (i + 4 * n <= bytes.length && topBits(or(or(odd(load(d, bytes, i)), odd(load(d, bytes, i + n))), or(odd(load(d, bytes, i + 2 * n)), odd(load(d, bytes, i + 3 * n))))) === 0n) i += 4 * n;
  if (i + 4 * n > bytes.length && bytes.length >= 4 * n && (bytes.length & ~step & 1) === 0) {
    const atEnd = (back: int) => odd(load(d, bytes, bytes.length - back));
    if (topBits(or(or(atEnd(4 * n), atEnd(3 * n)), or(atEnd(2 * n), atEnd(n)))) === 0n) return bytes.length;
  }
  for (; i + n <= bytes.length; i += n) {
    const found = topBits(odd(load(d, bytes, i)));
    if (found !== 0n) return i + ctz64(found);
  }
  return Math.min(i + ctz64(topBits(odd(rest(d, bytes, i)))), bytes.length);
}

export function asciiLength(bytes: Uint8Array): int {
  return wideFor(bytes.length, d => lengthBefore(d, bytes, 63, v => v));
}

/** How many units come before the first that is above `most`, which is 127 or 255. */
export function unitsUpTo(most: u8, units: Uint8Array): int {
  return wideFor(units.length, d => lengthBefore(d, units, 62, v => xor(as8(isLike(d, v, 0xffff - most, 0)), splat8(d, 255)))) >> 1;
}

export function highBytes(bytes: Uint8Array): int {
  return wideFor(bytes.length, d => {
    const n = d.bytes;
    let i = bytes.length >= 16 * n ? toAligned(d, bytes) : 0;
    let total: int = i > 0 ? popcount64(topBits(load(d, bytes, 0)) & lowBits(i)) : 0;
    for (; i + 4 * n <= bytes.length; i += 4 * n) {
      if (topBits(or(or(load(d, bytes, i), load(d, bytes, i + n)), or(load(d, bytes, i + 2 * n), load(d, bytes, i + 3 * n)))) === 0n) continue;
      for (const k of [0, 1, 2, 3] as const) total += popcount64(topBits(load(d, bytes, i + k * n)));
    }
    for (; i + n <= bytes.length; i += n) total += popcount64(topBits(load(d, bytes, i)));
    return total + popcount64(topBits(rest(d, bytes, i)));
  });
}

/** What is new is seldom in the cache, and neither is what is made after it. */
const AHEAD = 2048;

/** To where nothing has been written for long. It says how far it has come. */
export function copyAhead(from: Uint8Array, out: Uint8Array): int {
  return widest(d => {
    willWrite(out);
    let i = 0;
    for (; i + 64 <= from.length && i + 64 <= out.length; i += 64) {
      prefetch(d, out, i + AHEAD);
      for (const k of [0, 16, 32, 48] as const) if (k % d.bytes === 0) store(out, i + k, load(d, from, i + k));
    }
    return i;
  });
}

/** It copies what `from` begins with that is ASCII and fits, and says how much that is. */
export function copyAscii(from: Uint8Array, out: Uint8Array): int {
  return wideFor(from.length, d => {
    willWrite(out);
    const n = d.bytes;
    let i = 0;
    if (from.length >= 16 * n && out.length >= n && topBits(load(d, from, 0)) === 0n) {
      store(out, 0, load(d, from, 0));
      i = toAligned(d, out);
    }
    for (; i + 4 * n <= from.length && i + 4 * n <= out.length; i += 4 * n) {
      const a = load(d, from, i), b = load(d, from, i + n), c = load(d, from, i + 2 * n), e = load(d, from, i + 3 * n);
      if (topBits(or(or(a, b), or(c, e))) !== 0n) break;
      for (const k of [0, 64, 128, 192] as const) if (k < 4 * n) prefetch(d, out, i + k + AHEAD);
      store(out, i, a);
      store(out, i + n, b);
      store(out, i + 2 * n, c);
      store(out, i + 3 * n, e);
    }
    for (; i + n <= from.length && i + n <= out.length && topBits(load(d, from, i)) === 0n; i += n) store(out, i, load(d, from, i));
    const last = rest(d, from, i);
    const plain = Math.min(ctz64(topBits(last)), from.length - i, out.length - i, n);
    storePart(out, i, last, plain);
    return i + plain;
  });
}

/** 32 for each of the 26 letters from `first` on */
function flips<W extends Width>(d: Cpu<W>, v: U8<W>, first: u8): U8<W> {
  "use inline";
  return as8(shl(as16(min8(subSaturated(splat8(d, 26), sub(v, splat8(d, first))), splat8(d, 1))), 5));
}

/** Whether there is one of these letters, or a byte that is not ASCII */
export function hasCaseToChange(bytes: Uint8Array, first: u8): boolean {
  return wideFor(bytes.length, d => {
    for (let i = 0; i < bytes.length; i += d.bytes) if (!isZero(or(flips(d, rest(d, bytes, i), first), and(rest(d, bytes, i), splat8(d, 128))))) return true;
    return false;
  });
}

/** It says whether all is ASCII, and else stops somewhere. */
export function changeCase(from: Uint8Array, out: Uint8Array, first: u8): boolean {
  check(from.length <= out.length);
  return wideFor(from.length, d => {
    willWrite(out);
    const n = d.bytes;
    let i = 0;
    for (; i + 2 * n <= from.length; i += 2 * n) {
      const a = load(d, from, i), b = load(d, from, i + n);
      if (topBits(or(a, b)) !== 0n) return false;
      store(out, i, xor(a, flips(d, a, first)));
      store(out, i + n, xor(b, flips(d, b, first)));
    }
    for (; i < from.length; i += n) {
      const v = rest(d, from, i);
      if (topBits(v) !== 0n) return false;
      storePart(out, i, xor(v, flips(d, v, first)), Math.min(from.length - i, n));
    }
    return true;
  });
}

function clearHighBits(bytes: Uint8Array, out: Uint8Array): void {
  check(bytes.length <= out.length);
  wideFor(bytes.length, d => {
    willWrite(out);
    let i = 0;
    for (; i + d.bytes <= bytes.length; i += d.bytes) store(out, i, and(load(d, bytes, i), splat8(d, 127)));
    storePart(out, i, and(rest(d, bytes, i), splat8(d, 127)), bytes.length - i);
  });
}

export function withoutHighBits(bytes: Uint8Array): string {
  if (bytes.length < 1024) return makeLatin1(bytes.length, out => clearHighBits(bytes, out));
  return wideFor(bytes.length, d => {
    let i = 0;
    const next = () => {
      check(i + d.bytes <= bytes.length);
      const some = load(d, bytes, i);
      i += d.bytes;
      return and(some, splat8(d, 127));
    };
    return latin1InBlocks(d, bytes.length, d.bytes, () => true, next, out => clearHighBits(bytes.subarray(i), out));
  });
}

function isLike<W extends Width>(d: Cpu<W>, units: U8<W>, mask: u16, value: u16): U16<W> {
  "use inline";
  return eq(and(as16(units), splat16(d, mask)), splat16(d, value));
}

function isLead<W extends Width>(d: Cpu<W>, units: U8<W>): U16<W> {
  "use inline";
  return isLike(d, units, 0xfc00, 0xd800);
}

function isTrail<W extends Width>(d: Cpu<W>, units: U8<W>): U16<W> {
  "use inline";
  return isLike(d, units, 0xfc00, 0xdc00);
}

function hasSurrogates<W extends Width>(d: Cpu<W>, units: Uint8Array, at: int): boolean {
  "use inline";
  const off = (k: u8) => xor(as16(load(d, units, at + k * d.bytes)), splat16(d, 0xd800));
  return topBits(as8(isLike(d, as8(min16(min16(off(0), off(1)), min16(off(2), off(3)))), 0xf800, 0))) !== 0n;
}

/** How many bytes the units take less than three each, if surrogates take three. */
function saved<W extends Width>(d: Cpu<W>, v: U8<W>): int {
  "use inline";
  const most = withAvx3(d);
  if (most !== null) return popcount64(lessBits(most, as16(v), splat16(d, 0x80))) + popcount64(lessBits(most, as16(v), splat16(d, 0x800)));
  return popcount64(topBits(as8(or(and(isLike(d, v, 0xff80, 0), splat16(d, 0x80)), and(isLike(d, v, 0xf800, 0), splat16(d, 0x8000))))));
}

/** And two less for each pair. `next` begins a unit later. */
function savedByPairs<W extends Width>(d: Cpu<W>, v: U8<W>, next: U8<W>): int {
  "use inline";
  const most = withAvx3(d);
  const like = (units: U8<W>, value: u16) => sameBits(most!, and(as16(units), splat16(d, 0xfc00)), splat16(d, value));
  return most !== null ? 2 * popcount64(like(v, 0xd800) & like(next, 0xdc00)) : popcount64(topBits(as8(and(isLead(d, v), isTrail(d, next)))));
}

/** How many bytes the units take beyond one each. */
export function extraBytes(units: Uint8Array): int {
  return wideFor(units.length, d => {
    const n = d.bytes;
    let i = units.length >= 16 * n ? toAligned(d, units) & 62 : 0;
    let less: int = i > 0 ? saved(d, loadPart(d, units, 0, i)) + savedByPairs(d, loadPart(d, units, 0, i), load(d, units, 2)) - (n - i) : 0;
    for (; withAvx3(d) !== null && i + 4 * n + 2 <= units.length; i += 4 * n) {
      for (const k of [0, 1, 2, 3] as const) less += saved(d, load(d, units, i + k * n));
      if (!hasSurrogates(d, units, i)) continue;
      for (const k of [0, 1, 2, 3] as const) less += savedByPairs(d, load(d, units, i + k * n), load(d, units, i + k * n + 2));
    }
    while (withAvx3(d) === null && i + n + 2 <= units.length) {
      let counts = splat16(d, 0);
      for (const end = i + 120 * n; i + n + 2 <= units.length && i < end; i += n) {
        const v = load(d, units, i);
        const pairs = and(isLead(d, v), isTrail(d, load(d, units, i + 2)));
        counts = sub(sub(counts, isLike(d, v, 0xff80, 0)), add(isLike(d, v, 0xf800, 0), add(pairs, pairs)));
      }
      const sums = sum8(as8(counts));
      for (let k = 0; k < n >> 3; k++) less += int(lane(sums, k) & 0xffffn);
    }
    for (; i < units.length; i += n) less += saved(d, rest(d, units, i)) + savedByPairs(d, rest(d, units, i), rest(d, units, i + 2));
    return i - less;
  });
}

export function pairsAreWhole(units: Uint8Array): boolean {
  return wideFor(units.length, d => {
    const n = d.bytes;
    let i = units.length >= 16 * n && load16(units, 0) >> 10 !== 0x37 ? toAligned(d, units) & 62 : 0;
    let broken = xor(isLead(d, loadPart(d, units, 0, i)), isTrail(d, loadPart(d, units, Math.min(2, units.length), i)));
    const beginsWell = (): boolean => i + 2 > units.length || load16(units, i) >> 10 !== 0x37 || (i >= 2 && load16(units, i - 2) >> 10 === 0x36);
    for (; i + 4 * n + 2 <= units.length; i += 4 * n) {
      if (!hasSurrogates(d, units, i)) continue;
      if (!beginsWell()) return false;
      for (const k of [0, 1, 2, 3] as const) broken = or(broken, xor(isLead(d, load(d, units, i + k * n)), isTrail(d, load(d, units, i + k * n + 2))));
    }
    if (!beginsWell()) return false;
    for (; i < units.length; i += n) broken = or(broken, xor(isLead(d, rest(d, units, i)), isTrail(d, rest(d, units, i + 2))));
    return isZero(broken);
  });
}

export function widen(from: Uint8Array, out: Uint8Array): void {
  check(from.length * 2 <= out.length);
  wideFor(from.length, d => {
    willWrite(out);
    let i = 0;
    for (let o = 0; i + d.bytes <= from.length && o + 2 * d.bytes <= out.length; i += d.bytes, o += 2 * d.bytes) {
      prefetch(d, out, o + AHEAD);
      if (d.bytes === 64) prefetch(d, out, o + 64 + AHEAD);
      store(out, o, widenLow8(load(d, from, i)));
      store(out, o + d.bytes, widenHigh8(load(d, from, i)));
    }
    const left = (from.length - i) * 2;
    storePart(out, i * 2, as8(widenLow8(rest(d, from, i))), Math.min(left, d.bytes));
    if (left > d.bytes) storePart(out, i * 2 + d.bytes, as8(widenHigh8(rest(d, from, i))), left - d.bytes);
  });
}

function lowBytes<W extends Width>(d: Cpu<W>, a: U8<W>, b: U8<W>): U8<W> {
  "use inline";
  return unzip64(pack16(and(as16(a), splat16(d, 255)), and(as16(b), splat16(d, 255))));
}

/** The low byte of as many units as `out` takes. */
export function narrow(units: Uint8Array, out: Uint8Array): void {
  check(out.length * 2 <= units.length);
  wideFor(units.length, d => {
    willWrite(out);
    let o = 0;
    for (let i = 0; i + 2 * d.bytes <= units.length && o + d.bytes <= out.length; i += 2 * d.bytes, o += d.bytes) {
      prefetch(d, out, o + AHEAD);
      store(out, o, lowBytes(d, load(d, units, i), load(d, units, i + d.bytes)));
    }
    if (o < out.length) storePart(out, o, lowBytes(d, rest(d, units, o * 2), rest(d, units, o * 2 + d.bytes)), out.length - o);
  });
}

// ── from UTF-8 ──

/** What a byte and the one before can be guilty of (Keiser and Lemire, "Validating UTF-8 in less than one instruction per byte"). */
const enum Flaw {
  Short = 1,
  Long = 2,
  Overlong3 = 4,
  Large = 8,
  Surrogate = 16,
  Overlong2 = 32,
  LargeOrOverlong4 = 64,
  TwoFollowers = 128,
}
const ANY = Flaw.Short | Flaw.Long | Flaw.TwoFollowers;
const BEYOND = ANY | Flaw.Large | Flaw.LargeOrOverlong4;
const FOLLOWER = Flaw.Long | Flaw.Overlong2 | Flaw.TwoFollowers;

/** The others begin one, two and three bytes before `v`. */
function flaws<W extends Width>(d: Cpu<W>, v: U8<W>, last: U8<W>, second: U8<W>, earliest: U8<W>): U8<W> {
  "use inline";
  const upper = (x: U8<W>): U8<W> => and(as8(shr(as16(x), 4)), splat8(d, 15));
  const third = Flaw.Short | Flaw.Overlong3 | Flaw.Surrogate, fourth = Flaw.Short | Flaw.Large | Flaw.LargeOrOverlong4;
  const byUpperOfLast = u8x16(2, 2, 2, 2, 2, 2, 2, 2, 128, 128, 128, 128, Flaw.Short | Flaw.Overlong2, Flaw.Short, third, fourth);
  const zero = ANY | Flaw.Overlong3 | Flaw.Overlong2 | Flaw.LargeOrOverlong4;
  const byLowerOfLast = u8x16(zero, ANY | Flaw.Overlong2, ANY, ANY, ANY | Flaw.Large, BEYOND, BEYOND, BEYOND, BEYOND, BEYOND, BEYOND, BEYOND, BEYOND, BEYOND | Flaw.Surrogate, BEYOND, BEYOND);
  const late = FOLLOWER | Flaw.Surrogate | Flaw.Large;
  const byUpper = u8x16(1, 1, 1, 1, 1, 1, 1, 1, FOLLOWER | Flaw.Overlong3 | Flaw.LargeOrOverlong4, FOLLOWER | Flaw.Overlong3 | Flaw.Large, late, late, 1, 1, 1, 1);
  const found = and(and(shuffle(repeat(d, byUpperOfLast), upper(last)), shuffle(repeat(d, byLowerOfLast), and(last, splat8(d, 15)))), shuffle(repeat(d, byUpper), upper(v)));
  const mustFollow = or(subSaturated(second, splat8(d, 0xe0 - 128)), subSaturated(earliest, splat8(d, 0xf0 - 128)));
  return xor(found, and(mustFollow, splat8(d, 128)));
}

export class Census implements Value {
  constructor(
    /** -1 if it is not UTF-8. */
    readonly units: int,
    readonly isWide: boolean,
  ) {}
}

function survey<W extends Width>(d: Cpu<W>, bytes: Uint8Array, counts: boolean): Census {
  "use inline";
  let before = splat8(d, 0), wrong = before, highest = before;
  let units = bytes.length;
  const count = (v: U8<W>): void => {
    if (counts) units += popcount64(topBits(subSaturated(v, splat8(d, 0xf0 - 128)))) - popcount64(topBits(gtSigned(splat8(d, 0xc0), v)));
    if (counts) highest = max8(highest, v);
  };
  const look = (v: U8<W>): void => {
    if (topBits(or(v, before)) !== 0n) {
      const shifted = blocksBefore(before, v);
      wrong = or(wrong, flaws(d, v, slide(shifted, v, 15), slide(shifted, v, 14), slide(shifted, v, 13)));
      count(v);
    }
    before = v;
  };
  const result = (): Census => new Census(isZero(wrong) ? units : -1, !isZero(subSaturated(highest, splat8(d, 0xc3))));
  look(rest(d, bytes, 0));
  if (bytes.length < d.bytes) return result();
  let i = d.bytes;
  if (!counts && bytes.length >= 16 * d.bytes) {
    look(load(d, bytes, d.bytes));
    i += toAligned(d, bytes);
  }
  for (; i + 2 * d.bytes <= bytes.length; i += 2 * d.bytes) {
    if (topBits(or(or(load(d, bytes, i - 3), load(d, bytes, i)), load(d, bytes, i + d.bytes))) === 0n) continue;
    for (const at of [i, i + d.bytes] as const) {
      wrong = or(wrong, flaws(d, load(d, bytes, at), load(d, bytes, at - 1), load(d, bytes, at - 2), load(d, bytes, at - 3)));
      count(load(d, bytes, at));
    }
  }
  if (i > d.bytes && i <= bytes.length) before = load(d, bytes, i - d.bytes);
  for (; i + d.bytes <= bytes.length; i += d.bytes) look(load(d, bytes, i));
  look(rest(d, bytes, i));
  return result();
}

/** Half the width, but logic on three vectors at once */
function surveyOf<R>(length: int, run: <W extends Width = 128>(d: Cpu<W>) => R): R {
  "use inline";
  const some = early512();
  return some !== null && length < 8192 && simd512() === null ? run(at256(some)) : wideFor(length, run);
}

export function censusOf(bytes: Uint8Array): Census {
  return surveyOf(bytes.length, d => survey(d, bytes, true));
}

export function isUtf8(bytes: Uint8Array): boolean {
  return surveyOf(bytes.length, d => survey(d, bytes, false).units >= 0);
}

function joined<W extends Width>(d: Cpu<W>, v: U8<W>, next: U8<W>): U8<W> {
  "use inline";
  return choose(gtSigned(splat8(d, 0), v), or(next, and(as8(shl(as16(v), 6)), splat8(d, 0x40))), v);
}

function beginnings<W extends Width>(d: Cpu<W>, v: U8<W>): u64 {
  "use inline";
  return topBits(gtSigned(v, splat8(d, 0xbf)));
}

function decodeNarrowEnd(d: Widest, bytes: Uint8Array, out: Uint8Array, far: Progress): Progress {
  let o = far.written;
  for (let i = far.read; i < bytes.length; i += 64) {
    o = squeezeExactly(d, joined(d, rest(d, bytes, i), rest(d, bytes, i + 1)), beginnings(d, rest(d, bytes, i)) & lowBits(bytes.length - i), out, o);
  }
  return new Progress(bytes.length, o);
}

/** Of what is valid, and has no byte above 0xc3. */
export function decodeNarrow(bytes: Uint8Array, out: Uint8Array): Progress {
  const far = widestFor(bytes.length, d => {
    const table = placesToSqueeze();
    willWrite(out);
    let i = 0;
    let o = 0;
    for (; i + d.bytes + 1 <= bytes.length && o + d.bytes <= out.length; i += d.bytes) {
      o = squeeze8(d, joined(d, load(d, bytes, i), load(d, bytes, i + 1)), beginnings(d, load(d, bytes, i)), out, o, table);
    }
    return new Progress(i > 0 && bytes[i - 1] >= 0xc0 ? i + 1 : i, o);
  });
  const most = simd512();
  return most === null ? far : decodeNarrowEnd(most, bytes, out, far);
}

class Units<W extends Width> implements Value {
  constructor(
    readonly all: U16<W>,
    readonly wanted: u64,
    /** 1 if the last is a lead. */
    readonly owed: u64,
  ) {}
}

/** Each lane makes the unit that would begin with its byte of the lower half of `v`. The second byte of four stands for the trail. */
function unitsOf<W extends Width>(d: Cpu<W>, v: U8<W>, second: U8<W>, third: U8<W>, owed: u64): Units<W> {
  "use inline";
  const lanes = lowBits(d.bytes >> 1);
  const a = widenLow8(v), b = and(widenLow8(second), splat16(d, 63)), c = and(widenLow8(third), splat16(d, 63));
  const three = xor3(shl(a, 12), shl(b, 6), c);
  const units = choose(gtSigned(a, splat16(d, 0xdf)), three, choose(gtSigned(a, splat16(d, 127)), or(shl(and(a, splat16(d, 31)), 6), b), a));
  const fours = topBits(subSaturated(v, splat8(d, 0xf0 - 128))) & lanes;
  if ((fours | owed) === 0n) return new Units(units, beginnings(d, v) & lanes, 0n);
  const trails = or(and(three, splat16(d, 0x3ff)), splat16(d, 0xdc00));
  const isFollower = andNot(gtSigned(a, splat16(d, 127)), gtSigned(a, splat16(d, 0xbf)));
  const all = choose(gtSigned(a, splat16(d, 0xef)), add(shr(three, 4), splat16(d, 0xd7c0)), choose(isFollower, trails, units));
  return new Units(all, (beginnings(d, v) | wrapU64(fours << 1n) | owed) & lanes, fours >> u64((d.bytes >> 1) - 1));
}

function decodeWideWith<W extends Width>(d: Cpu<W>, bytes: Uint8Array, out: Uint8Array): Progress {
  const table = placesToSqueeze();
  willWrite(out);
  let i = 0;
  let o = 0;
  let owed: u64 = 0n;
  while (i + d.bytes + 2 <= bytes.length && o + 2 * d.bytes <= out.length) {
    const v = load(d, bytes, i);
    if (topBits(v) === 0n) {
      store(out, o, widenLow8(v));
      store(out, o + d.bytes, widenHigh8(v));
      i += d.bytes;
      o += 2 * d.bytes;
      continue;
    }
    const units = unitsOf(d, v, load(d, bytes, i + 1), load(d, bytes, i + 2), owed);
    o = squeeze16(d, units.all, units.wanted, out, o, table);
    owed = units.owed;
    i += d.bytes >> 1;
  }
  if (owed !== 0n) return new Progress(i - 1, o - 2);
  while (i < bytes.length && (bytes[i] & 0xc0) === 0x80) i++;
  return new Progress(i, o);
}

function decodeWideEnd(d: Widest, bytes: Uint8Array, out: Uint8Array, far: Progress): Progress {
  let o = far.written;
  let owed: u64 = 0n;
  for (let i = far.read; i < bytes.length; i += 32) {
    const units = unitsOf(d, rest(d, bytes, i), rest(d, bytes, i + 1), rest(d, bytes, i + 2), owed);
    const wanted = units.wanted & lowBits(bytes.length - i);
    if (o + 2 * popcount64(wanted) > out.length) return new Progress(bytes.length, -2);
    storePart(out, o, as8(compress(d, units.all, wanted)), 2 * popcount64(wanted));
    o += 2 * popcount64(wanted);
    owed = units.owed;
  }
  return new Progress(bytes.length, o);
}

/** Of what is valid. */
export function decodeWide(bytes: Uint8Array, out: Uint8Array): Progress {
  const far = widestFor(bytes.length, d => decodeWideWith(d, bytes, out));
  const most = simd512();
  return most === null ? far : decodeWideEnd(most, bytes, out, far);
}

// ── to UTF-8 ──
// What is scribbled on is written over: enough follows, and there is room for it.

/** Of units below 0x800: bytes, and which of them are wanted. */
function inPairs<W extends Width>(d: Cpu<W>, units: U16<W>): [U8<W>, u64] {
  "use inline";
  const isLong = gtSigned(units, splat16(d, 127));
  const pairs = or(or(shr(units, 6), shl(and(units, splat16(d, 63)), 8)), splat16(d, 0x80c0));
  return [as8(choose(isLong, pairs, units)), topBits(as8(or(isLong, splat16(d, 0x80))))];
}

/** `longs` has a bit for each unit that takes two bytes. */
function putPairs<W extends Width>(d: Cpu<W>, units: U16<W>, longs: u64, to: Uint8Array, table: Uint8Array): Int<0, 92> {
  "use inline";
  const [bytes, bits] = inPairs(d, units);
  return withAvx512(d) !== null ? squeeze8(d, bytes, bits, to, 0) : squeezeSeconds(d, bytes, longs, to, table);
}

/** For each byte of two vectors, where it is if they take from two others in turn */
const IN_TURN = new Uint8Array(128);
for (let i = 0; i < 128; i++) IN_TURN[i] = (i >> 1) + (i & 1) * 64;

function encodeNarrowAtOnce(d: Widest, from: Uint8Array, out: Uint8Array): Progress {
  const order = [load(d, IN_TURN, 0), load(d, IN_TURN, 64)] as const;
  willWrite(out);
  let i = 0;
  let to = out.subarray(0);
  for (; i + 128 <= from.length && to.length >= 256; i += 64) {
    const v = load(d, from, i), longs = topBits(v);
    if (longs === 0n) {
      store(to, 0, v);
      to = to.subarray(64);
      continue;
    }
    const firsts = chooseBits(d, longs, or(and(as8(shr(as16(v), 6)), splat8(d, 3)), splat8(d, 0xc0)), v), seconds = and(v, splat8(d, 0xbf));
    for (const k of [0, 1] as const) {
      const bytes = permute8x2(d, firsts, seconds, order[k]);
      store(to, 0, compress(d, bytes, topBits(or(bytes, as8(splat16(d, 0x80))))));
      to = to.subarray(32 + popcount64(k === 0 ? longs & 0xffffffffn : longs >> 32n));
    }
  }
  return new Progress(i, out.length - to.length);
}

function encodeNarrowEnd(d: Widest, from: Uint8Array, out: Uint8Array, far: Progress): Progress {
  let i = far.read;
  let o = far.written;
  for (; i < from.length; i += 32) {
    const [bytes, bits] = inPairs(d, widenLow8(rest(d, from, i)));
    const end = squeezeExactly(d, bytes, bits & lowBits(2 * (from.length - i)), out, o);
    if (end < 0) break;
    o = end;
  }
  return new Progress(Math.min(i, from.length), o);
}

export function encodeNarrow(from: Uint8Array, out: Uint8Array): Progress {
  const most = simd512();
  if (most !== null) return encodeNarrowEnd(most, from, out, encodeNarrowAtOnce(most, from, out));
  return widest(d => {
    const table = placesToSqueeze();
    willWrite(out);
    let i = 0;
    let to = out.subarray(0);
    for (; i + 2 * d.bytes <= from.length && to.length >= 4 * d.bytes; i += d.bytes) {
      const v = load(d, from, i), longs = topBits(v);
      if (longs === 0n) {
        store(to, 0, v);
        to = to.subarray(d.bytes);
        continue;
      }
      to = to.subarray(putPairs(d, widenLow8(v), longs, to, table));
      to = to.subarray(putPairs(d, widenHigh8(v), longs >> u64(d.bytes >> 1), to, table));
    }
    return new Progress(i, out.length - to.length);
  });
}

function unitsBefore<W extends Width>(earlier: U8<W>, v: U8<W>): U8<W> {
  "use inline";
  return slide(blocksBefore(earlier, v), v, 14);
}

/** The first and the last two of four bytes for each unit, of which all but the second can be wanted. Each half of a pair makes two. */
function inThrees<W extends Width>(d: Cpu<W>, v: U8<W>, before: U8<W>, hasPairs: boolean): [U16<W>, U16<W>] {
  "use inline";
  const x = as16(v);
  const isShort = isLike(d, v, 0xf800, 0);
  let twelve = x;
  let marks = choose(isShort, splat16(d, 0x80c0), splat16(d, 0x8080));
  let heads = andNot(or(shr(x, 12), splat16(d, 0xe0)), isShort);
  if (hasPairs) {
    twelve = choose(isTrail(d, v), choose(splat16(d, 0x3ff), x, shl(as16(before), 10)), x);
    twelve = choose(isLead(d, v), shr(sub(x, splat16(d, 0xd7c0)), 2), twelve);
    marks = choose(isLead(d, v), splat16(d, 0x80f0), marks);
    heads = andNot(heads, isLike(d, v, 0xf800, 0xd800));
  }
  const sixes = or(and(shr(twelve, 6), splat16(d, 0x003f)), and(shl(twelve, 8), splat16(d, 0x3f00)));
  return [heads, choose(isLike(d, v, 0xff80, 0), shl(x, 8), or(sixes, marks))];
}

function inQuads<W extends Width>(d: Cpu<W>, [heads, tails]: [U16<W>, U16<W>]): [U8<W>, U8<W>] {
  "use inline";
  const dealt = (a: U16<W>) => (d.bytes === 64 ? unzip64(unzip64(a)) : unzip64(a));
  return [as8(zipLow(dealt(heads), dealt(tails))), as8(zipHigh(dealt(heads), dealt(tails)))];
}

function wantedOf<W extends Width>(d: Cpu<W>, quads: U8<W>): u64 {
  "use inline";
  return topBits(or(quads, as8(splat32(d, 0x80000000))));
}

function putThrees<W extends Width>(d: Cpu<W>, v: U8<W>, before: U8<W>, hasPairs: boolean, to: Uint8Array, table: Uint8Array): Int<0, 128> {
  "use inline";
  const [heads, tails] = inThrees(d, v, before, hasPairs);
  const bits = topBits(as8(or(heads, shl(tails, 8))));
  if (withAvx512(d) === null) return squeezeInTurn(d, as8(zipLow(heads, tails)), as8(zipHigh(heads, tails)), bits, to, table);
  const [lower, upper] = inQuads(d, [heads, tails]);
  return squeeze8(d, upper, wantedOf(d, upper), to, squeeze8(d, lower, wantedOf(d, lower), to, 0));
}

function encodeWideWith<W extends Width>(d: Cpu<W>, units: Uint8Array, out: Uint8Array): Progress {
  willWrite(out);
  const n = d.bytes, table = placesToSqueeze();
  let i = 0;
  let to = out.subarray(0);
  let earlier = splat8(d, 0);
  let owed = 0;
  for (; i + 3 * n <= units.length && to.length >= 4 * n + (n >> 1); i += n) {
    const v = load(d, units, i);
    if (owed === 0 && isZero(and(as16(v), splat16(d, 0xf800)))) {
      const narrowed = unzip64(pack16(as16(v), min16(as16(load(d, units, i + n)), splat16(d, 255)))), longs = topBits(narrowed);
      if (longs === 0n) {
        store(to, 0, narrowed);
        to = to.subarray(n);
        i += n;
      } else if ((longs & lowBits(n >> 1)) === 0n) {
        store(to, 0, narrowed);
        to = to.subarray(n >> 1);
      } else {
        to = to.subarray(putPairs(d, as16(v), longs, to, table));
      }
    } else if (owed === 0 && topBits(as8(isLike(d, v, 0xf800, 0xd800))) === 0n) {
      to = to.subarray(putThrees(d, v, v, false, to, table));
    } else {
      const before = unitsBefore(earlier, v);
      if (!isZero(xor(isLead(d, before), isTrail(d, v)))) break;
      to = to.subarray(putThrees(d, v, before, true, to, table));
      earlier = v;
      owed = int((topBits(as8(isLead(d, v))) >> u64(n - 2)) & 2n);
    }
  }
  return new Progress(i - owed, out.length - to.length - owed);
}

/** Half of a pair is only written if the other half follows, and fits. */
function encodeWideEnd(d: Widest, units: Uint8Array, out: Uint8Array, far: Progress): Progress {
  let i = far.read;
  let o = far.written;
  let owed = 0;
  const put = (v: u8x64, size: int): boolean => {
    "use inline";
    if (isZero(and(as16(v), splat16(d, 0xf800)))) {
      const [bytes, bits] = inPairs(d, as16(v));
      const end = squeezeExactly(d, bytes, bits & lowBits(size), out, o);
      if (end >= 0) o = end;
      return end >= 0;
    }
    const hasPairs = topBits(as8(isLike(d, v, 0xf800, 0xd800))) !== 0n;
    const before = !hasPairs ? v : i >= 2 ? rest(d, units, i - 2) : unitsBefore(splat8(d, 0), v);
    const owes = hasPairs ? int((topBits(as8(isLead(d, v))) >> 62n) & 2n) : 0;
    if (hasPairs && !isZero(xor(isLead(d, before), isTrail(d, v)))) return false;
    if (owes !== 0 && (i + 66 > units.length || load16(units, i + 64) >> 10 !== 0x37)) return false;
    const [lower, upper] = hasPairs ? inQuads(d, inThrees(d, v, before, true)) : inQuads(d, inThrees(d, v, v, false));
    const first = wantedOf(d, lower) & lowBits(2 * size), second = wantedOf(d, upper) & lowBits(Math.max(2 * size - 64, 0));
    if (o + popcount64(first) + popcount64(second) + owes > out.length) return false;
    o = squeezeExactly(d, lower, first, out, o);
    if (size > 32) o = squeezeExactly(d, upper, second, out, o);
    owed = owes;
    return true;
  };
  check(i >= 0);
  while (i + 64 <= units.length && put(load(d, units, i), 64)) i += 64;
  if (i + 64 > units.length && i < units.length && put(rest(d, units, i), units.length - i)) i = units.length;
  return new Progress(i - owed, o - owed);
}

/** It stops before half a pair. */
export function encodeWide(units: Uint8Array, out: Uint8Array): Progress {
  const far = widest(d => encodeWideWith(d, units, out));
  const most = simd512();
  return most === null ? far : encodeWideEnd(most, units, out, far);
}
