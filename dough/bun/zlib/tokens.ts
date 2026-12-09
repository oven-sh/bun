"use dough";
"use on demand";
// What a block is made of. A token is two literals or a match. Its lower half is a literal, or above those a length.
// Its upper half is a literal, above those a distance, or `NONE`. Both are times four. The extra bits of distances are apart.
import {
  add,
  and,
  as16,
  as32,
  as64,
  as8,
  at128,
  at256,
  check,
  choose,
  floatBits,
  isInside,
  load,
  load16,
  load32,
  max32,
  min32,
} from "dough";
import {
  mul,
  or,
  requires,
  shl,
  shr,
  shrEach64,
  simd128,
  simd256,
  simd512,
  splat32,
  splat64,
  store,
  store16,
  store32,
  sub,
  sum8,
  u32x4,
  u64,
} from "dough";
import { widenLow16, widenLow8, xor } from "dough";
import { widest } from "dough";
import type { Cpu } from "dough";
import { Bits, areNotLong, canPack, endPacking, pack, packShort, startPacking } from "../lz/bits.ts";
import { Code, logarithms, total } from "../lz/lengths.ts";
import { FARS, newWork, TAKEN_FARS, TAKEN_SPANS, WORK } from "../lz/work.ts";
import { distanceBits, fixedLengths, lengthBits, ORDER } from "./codes.ts";

export const MOST_TOKENS = 32768;
const TOKENS = WORK;
/** At the top of 16 bits */
const EXTRAS = TOKENS + 4 * MOST_TOKENS + 128;
export const ROOM = 6 * MOST_TOKENS + 256;
/** For both halves of a token and the end of the block: the bits at the top, and how many they are at the bottom */
const DYNAMIC = 0;
const FIXED = 4160;
/** Twice, so that an addition waits less often for the one before it */
const TALLY = 8320;
const NONE = 511;
const LONGEST = 258;
type Eight<T> = [T, T, T, T, T, T, T, T];
type Codes = Int<0, 4160>;
export type Count = Int<0, 32767>;
export type Frequencies = Inline<Uint32Array, 320>;

const NONE_AT: Inline<Uint16Array, 96> = new Uint16Array(96);
NONE_AT[32] = 4 * NONE;
const TURNED: Inline<Uint8Array, 256> = new Uint8Array(256);
for (let i = 1; i < 256; i++) TURNED[i] = (TURNED[i >> 1] >> 1) | ((i & 1) << 7);

function putLiterals<W extends Width>(d: Cpu<W>, bytes: Uint8Array, from: u16, to: u16, work: Uint8Array, count: Count): Count {
  "use inline";
  check(work.length >= WORK + ROOM);
  const lanes = d.bytes >> 1;
  let at = from;
  let n = count;
  for (; to - at > lanes; at += lanes, n = (n + (lanes >> 1)) & 32767) store(work, TOKENS + 4 * n, shl(widenLow8(load(d, bytes, at)), 2));
  store(work, TOKENS + 4 * n, or(shl(widenLow8(load(d, bytes, at)), 2), load(d, NONE_AT, (32 - (to - at)) & 63)));
  return (n + ((to - at + 1) >> 1)) & 32767;
}

function putMatch(work: Uint8Array, match: Int<0, 8191>, all: int, count: Count): Count {
  "use noinline";
  check(work.length >= WORK + ROOM);
  let n = count;
  for (let length = all; length > 0; n = (n + 1) & 32767) {
    const piece = length <= LONGEST ? length : length < LONGEST + 3 ? LONGEST - 3 : LONGEST;
    store32(work, TOKENS + 4 * n, (load32(work, TAKEN_FARS + 4 * match) + 4 * piece) >>> 0);
    store16(work, EXTRAS + 2 * n, load16(work, FARS + 4 * match));
    length -= piece;
  }
  return n;
}

/** Adds the literals from `from` on and the `taken` matches, or literals up to `to`, to `count` tokens, and says how many there are then. */
export function putTokens<W extends Width>(
  d: Cpu<W>,
  bytes: Uint8Array,
  work: Uint8Array,
  from: u16,
  to: u16,
  taken: Int<0, 8191>,
  extra: usize,
  matched: int,
  count: Count,
): Count {
  requires(work.length >= WORK + ROOM);
  for (let i = 0; i < taken; i += d.bytes >> 2) {
    const twice = shl(as32(load(d, work, TAKEN_FARS + 4 * i)), 1);
    // The exponent and the first bit behind it tell the symbol.
    const float = floatBits(
      sub(max32(add(twice, splat32(d, 0x80000000 - 2)), sub(splat32(d, 0x80000000 + 5), twice)), splat32(d, 0x80000000)),
    );
    store(work, TAKEN_FARS + 4 * i, add(shl(shr(float, 22), 18), splat32(d, 4 * 253)));
    store(work, FARS + 4 * i, shr(float, 6));
  }
  const end = Math.max(to, taken > 0 ? load16(work, TAKEN_SPANS + 4 * taken - 4) : 0);
  work.fill(0, EXTRAS + 2 * count, EXTRAS + 2 * count + end - from + 64 - (matched - (matched >> 6) - 4 * taken));
  let n = count;
  let at = from;
  for (let i = 0; i < taken; i++) {
    const start = load16(work, TAKEN_SPANS + 4 * i + 2);
    n = putLiterals(d, bytes, at, start, work, n);
    at = load16(work, TAKEN_SPANS + 4 * i);
    if (at - start > LONGEST) {
      n = putMatch(work, i, at - start + (i + 1 === taken ? extra : 0), n);
      continue;
    }
    store32(work, TOKENS + 4 * n, (load32(work, TAKEN_FARS + 4 * i) + 4 * (at - start)) >>> 0);
    store16(work, EXTRAS + 2 * n, load16(work, FARS + 4 * i));
    n = (n + 1) & 32767;
  }
  if (extra > 0 && taken > 0) {
    const length = at - load16(work, TAKEN_SPANS + 4 * taken - 2);
    if (length <= LONGEST) n = putMatch(work, taken - 1, length + extra, (n - 1) & 32767);
  }
  return at < to ? putLiterals(d, bytes, at, to, work, n) : n;
}

export function dropTokens(work: Uint8Array, dropped: Count, count: Count): void {
  work.copyWithin(TOKENS, TOKENS + 4 * dropped, TOKENS + 4 * count);
  work.copyWithin(EXTRAS, EXTRAS + 2 * dropped, EXTRAS + 2 * count);
}

function tally(work: Uint8Array, token: int, half: Int<0, 3>): void {
  "use inline";
  check(work.length >= WORK + ROOM);
  const at = TALLY + 2048 * half + load16(work, token + 2 * half);
  store32(work, at, (load32(work, at) + 1) >>> 0);
}

export function countTokens<W extends Width>(d: Cpu<W>, work: Uint8Array, from: Count, to: Count, into: Frequencies): void {
  requires(work.length >= WORK + ROOM && into.length >= 320);
  const times = (i: Int<0, 1023>): u32 => load32(work, TALLY + 4 * i);
  for (let i = 0; i < 8192; i += d.bytes) store(work, TALLY + i, splat32(d, 0));
  let at: int = TOKENS + 4 * from;
  const end: int = TOKENS + 4 * to;
  for (; at + 8 <= end; at += 8) for (const half of [0, 1, 2, 3] as const) tally(work, at, half);
  if (at + 4 <= end) for (const half of [0, 1] as const) tally(work, at, half);
  for (let i = TALLY; i < TALLY + 4096; i += d.bytes) store(work, i, add(as32(load(d, work, i)), as32(load(d, work, 4096 + i))));
  for (let i = 0; i < 256; i += d.bytes >> 2)
    store(into, i, add(as32(load(d, work, TALLY + 4 * i)), as32(load(d, work, TALLY + 2048 + 4 * i))));
  for (let i = 0; i < 32; i++) into[288 + i] = times(768 + (i < 2 ? i ^ 1 : i));
  into[256] = into[286] = into[287] = 0;
  into[285] = times(511);
  store32(work, TALLY + 4 * 511, 0);
  for (let i = 0; i < 8; i++) into[257 + i] = times(256 + i);
  for (let i = 0; i < 4; i++) into[265 + i] = times(264 + 2 * i) + times(265 + 2 * i);
  const small = at128(d);
  for (let symbol = 12, first = 272; symbol < 28 && first < 512; first += 1 << lengthBits(symbol++)) {
    let sum = splat32(small, 0);
    for (let i = first; i < first + (1 << lengthBits(symbol)) && i < 512; i += 4) sum = add(sum, as32(load(small, work, TALLY + 4 * i)));
    into[257 + symbol] = total(small, sum);
  }
}

/** About what the symbols of a block take, in 256ths of a bit */
export class Estimate implements Value {
  literals: int = 0;
  matches: int = 0;
  ofLiterals: int = 0;
  /** Without the extra bits */
  ofMatches: int = 0;
  ofHeader: int = 0;

  get cost(): int {
    return this.ofLiterals + this.ofMatches + this.ofHeader;
  }
}

export function estimate<W extends Width>(d: Cpu<W>, frequencies: Frequencies): Estimate {
  const part = (from: Int<0, 320>, to: Int<0, 320>): [int, int, int] => {
    let all = splat32(d, 0),
      timesLog = all,
      different = all;
    for (let i = from; i + (d.bytes >> 2) <= to; i += d.bytes >> 2) {
      const some = load(d, frequencies, i);
      all = add(all, some);
      timesLog = add(timesLog, mul(some, logarithms(d, some)));
      different = add(different, min32(some, splat32(d, 1)));
    }
    return [total(d, all), total(d, timesLog), total(d, different)];
  };
  const log = (n: int): int => Math.trunc(total(d, logarithms(d, splat32(d, Math.max(n, 1) >>> 0))) / (d.bytes >> 2));
  const literals = part(0, 256),
    lengths = part(256, 288),
    distances = part(288, 320);
  const either = log(literals[0] + lengths[0]);
  const it = new Estimate();
  it.literals = literals[0];
  it.matches = distances[0];
  it.ofLiterals = Math.max(literals[0] * either - literals[1], 0);
  it.ofMatches = Math.max(lengths[0] * either - lengths[1], 0) + Math.max(distances[0] * log(distances[0]) - distances[1], 0);
  it.ofHeader = 256 * (100 + 4 * (literals[2] + lengths[2] + distances[2]));
  return it;
}

/** By symbol: the extra bits, and then the lengths of the fixed codewords */
const WIDTHS: Inline<Uint32Array, 640> = new Uint32Array(640);
for (let i = 8; i < 28; i++) WIDTHS[257 + i] = lengthBits(i);
for (let i = 4; i < 30; i++) WIDTHS[288 + i] = distanceBits(i);
WIDTHS.fill(8, 320, 608).fill(9, 464, 576).fill(7, 576, 600).fill(5, 608, 640);

/** The extra bits, and those of the fixed codewords */
export function knownBits<W extends Width>(d: Cpu<W>, frequencies: Frequencies): [int, int] {
  requires(frequencies.length >= 320);
  let extra = splat32(d, 0),
    fixed = extra;
  for (let i = 0; i < 320; i += d.bytes >> 2) {
    if (i >= 256) extra = add(extra, mul(load(d, frequencies, i), load(d, WIDTHS, i)));
    fixed = add(fixed, mul(load(d, frequencies, i), load(d, WIDTHS, 320 + i)));
  }
  return [total(d, extra), total(d, fixed)];
}

/** For each of eight lanes, a vector that picks it */
const PICKS: Inline<Uint32Array, 64> = new Uint32Array(64);
for (let i = 0; i < 8; i++) PICKS[9 * i] = 0xffffffff;
const bySymbol: Inline<Uint32Array, 320> = new Uint32Array(320);

function word(code: u16, length: Int<0, 15>): u32 {
  "use inline";
  return ((TURNED[code & 255] << 24) | (TURNED[code >> 8] << 16) | length) >>> 0;
}

function spread(work: Uint8Array, codes: Codes): void {
  check(work.length >= WORK + ROOM);
  const small = simd128();
  const put = (i: Int<0, 1024>, w: u32): void => store32(work, codes + 4 * i, w);
  const withRoom = (w: u32, extra: Int<0, 13>): u32 => (((w >>> extra) & ~31) + (w & 31) + extra) >>> 0;
  for (let i = 0; i < 256; i += 4) {
    store(work, codes + 4 * i, load(small, bySymbol, i));
    store(work, codes + 2048 + 4 * i, load(small, bySymbol, i));
  }
  for (let i = 0; i < 8; i++) put(256 + i, bySymbol[257 + i]);
  for (let symbol = 8, at = 264; symbol < 28 && at < 512; at += 1 << lengthBits(symbol++)) {
    const extra = lengthBits(symbol);
    const step = (1 << (32 - extra)) >>> 0;
    let some = add(splat32(small, withRoom(bySymbol[257 + symbol], extra)), mul(u32x4(0, 1, 2, 3), splat32(small, step)));
    for (let i = at; i < at + (1 << extra) && i < 512; i += 4, some = add(some, shl(splat32(small, step), 2)))
      store(work, codes + 4 * i, some);
  }
  put(511, bySymbol[285]);
  for (let i = 0; i < 30; i++) put(768 + (i < 2 ? i ^ 1 : i), withRoom(bySymbol[288 + i], distanceBits(i)));
  put(1024, bySymbol[256]);
}

export function newTokens(): Uint8Array {
  const work = newWork(ROOM);
  const lengths = fixedLengths();
  for (let i = 0; i < 288; i++) bySymbol[i] = word(i < 144 ? i + 48 : i < 256 ? i + 256 : i < 280 ? i - 256 : i - 88, lengths[i] & 15);
  for (let i = 0; i < 32; i++) bySymbol[288 + i] = word(i, 5);
  spread(work, FIXED);
  return work;
}

const literals = new Code();
const distances = new Code();
const precode = new Code();
const told: Inline<Uint32Array, 32> = new Uint32Array(32);
const precodeLengths: Inline<Uint8Array, 32> = new Uint8Array(32);
const MOST_ZEROS = 138;

/** Calls `tell` with the symbols of the precode, the extra bits and how many they are. Only zeros are told in runs. */
function eachLength(code: Code, tell: (symbol: Int<0, 18>, extra: u8, bits: Int<0, 7>) => void): void {
  "use inline";
  let expected = 0;
  for (let i = 0; i < code.used; i++) {
    let zeros = code.symbol(i) - expected;
    expected += zeros + 1;
    if (zeros > 0) {
      for (; zeros > MOST_ZEROS; zeros -= MOST_ZEROS) tell(18, MOST_ZEROS - 11, 7);
      if (zeros > 10) tell(18, (zeros - 11) & 127, 7);
      else if (zeros > 2) tell(17, zeros - 3, 3);
      else for (; zeros > 0; zeros--) tell(0, 0, 0);
    }
    tell(code.length(i), 0, 0);
  }
}

function precodeSymbols(): Int<4, 19> {
  let count: Int<4, 19> = 19;
  while (count > 4 && precodeLengths[ORDER[count - 1] & 31] === 0) count--;
  return count;
}

/** How many bits they take, with the header */
export function makeCodes<W extends Width>(d: Cpu<W>, frequencies: Frequencies): int {
  literals.list(d, frequencies.subarray(0, 288));
  literals.atLeastTwo();
  distances.list(d, frequencies.subarray(288));
  distances.atLeastTwo();
  let bits = literals.choose(d, 14) + distances.choose(d, 14) + 14;
  told.fill(0);
  eachLength(literals, symbol => void told[symbol]++);
  eachLength(distances, symbol => void told[symbol]++);
  precode.list(d, told);
  precode.atLeastTwo();
  bits += precode.choose(d, 7) + 3 * told[17] + 7 * told[18];
  precodeLengths.fill(0);
  for (let i = 0; i < precode.used; i++) precodeLengths[precode.symbol(i) & 31] = precode.length(i);
  return bits + 3 * precodeSymbols();
}

function number<W extends Width>(d: Cpu<W>, code: Code, first: Int<0, 288>): void {
  code.number(d, (symbol, length, it) => void (bySymbol[Math.min(first + symbol, 319)] = word(it, length)));
}

function putHeader<W extends Width>(d: Cpu<W>, shared: Bits, out: Uint8Array, work: Uint8Array): void {
  const bits = new Bits();
  bits.become(shared);
  const count = precodeSymbols();
  bits.put(
    out,
    u64((literals.symbol(literals.used - 1) & 31) | ((distances.symbol(distances.used - 1) & 31) << 5) | ((count - 4) << 10)),
    14,
  );
  for (let i = 0; i < count; i++) bits.put(out, u64(precodeLengths[ORDER[i] & 31]), 3);
  number(d, precode, 0);
  const tell = (symbol: Int<0, 18>, extra: u8, more: Int<0, 7>): void => {
    const length = bySymbol[symbol] & 15;
    bits.put(out, u64(((bySymbol[symbol] >>> (32 - length)) | (extra << length)) & 0xffff), length + more);
  };
  eachLength(literals, tell);
  eachLength(distances, tell);
  shared.become(bits);
  number(d, literals, 0);
  number(d, distances, 288);
  spread(work, DYNAMIC);
}

function putWord(bits: Bits, out: Uint8Array, word: u32): void {
  "use inline";
  bits.put(out, u64(word) >> u64(32 - (word & 31)), word & 31);
}

function firstOf(work: Uint8Array, codes: Codes, token: Count): u32 {
  "use inline";
  check(work.length >= WORK + ROOM);
  return load32(work, codes + load16(work, TOKENS + 4 * token));
}

function secondOf(work: Uint8Array, codes: Codes, token: Count): u32 {
  "use inline";
  check(work.length >= WORK + ROOM);
  return load32(work, codes + 2048 + load16(work, TOKENS + 4 * token + 2));
}

function putSome(bits: Bits, out: Uint8Array, work: Uint8Array, from: Count, to: Count, codes: Codes): void {
  requires(work.length >= WORK + ROOM);
  for (let at = from; at < to; at++) {
    putWord(bits, out, firstOf(work, codes, at));
    putWord(bits, out, (secondOf(work, codes, at) | (load16(work, EXTRAS + 2 * at) << 16)) >>> 0);
  }
}

/** Eight at a time, until they do not fit. It says how far it has come. */
function putEights(d: Cpu<256, "avx2">, bits: Bits, out: Uint8Array, work: Uint8Array, from: Count, count: Count, codes: Codes): Count {
  "use noinline";
  requires(work.length >= WORK + ROOM);
  const picks: Eight<u8> = [0, 8, 16, 24, 32, 40, 48, 56];
  const masks = picks.map(at => load(d, PICKS, at & 56)) as Eight<U32<256>>;
  const upper = splat64(d, 0xffffffff00000000n);
  const lower = splat64(d, 31n);
  const room = out.length - 31;
  let p = startPacking(d, bits);
  let at: int = from;
  const table = work.subarray(codes);
  check(table.length >= 65536 + 2052);
  for (; at + 8 <= count && isInside(p.at, room); at += 8) {
    const tokens: int = TOKENS + 4 * at;
    let first = splat32(d, 0),
      second = first;
    for (const i of [0, 1, 2, 3, 4, 5, 6, 7] as const) {
      const one = splat32(d, load32(table, load16(work, tokens + 4 * i)));
      const other = splat32(d, load32(table, 2048 + load16(work, tokens + 4 * i + 2)));
      first = i === 0 ? one : choose(masks[i], one, first);
      second = i === 0 ? other : choose(masks[i], other, second);
    }
    const firstLengths = and(first, splat32(d, 31)),
      secondLengths = and(second, splat32(d, 31));
    const both = add(firstLengths, secondLengths);
    const lengths = sum8(as8(both));
    const a = as64(xor(first, firstLengths));
    const b = as64(or(xor(second, secondLengths), shl(widenLow16(as16(load(d, work, EXTRAS + 2 * at))), 16)));
    const odd = or(and(b, upper), shrEach64(d, and(a, upper), shr(as64(secondLengths), 32)));
    const even = or(shl(b, 32), shrEach64(d, shl(a, 32), and(as64(secondLengths), lower)));
    const words = or(odd, shrEach64(d, even, shr(as64(both), 32)));
    if (canPack(d, lengths)) p = pack(d, out, p, words, lengths);
    else if (areNotLong(d, lengths)) p = packShort(d, out, p, words, lengths);
    else break;
  }
  endPacking(d, bits, p);
  return at;
}

function putAll(bits: Bits, out: Uint8Array, work: Uint8Array, count: Count, codes: Codes): void {
  requires(work.length >= WORK + ROOM);
  const most = simd512();
  const more = simd256();
  for (let at: Count = 0; at < count;) {
    if (most !== null) at = putEights(at256(most), bits, out, work, at, count, codes);
    else if (more !== null) at = putEights(more, bits, out, work, at, count, codes);
    const end = more === null ? count : Math.min(at + 8, count);
    putSome(bits, out, work, at, end, codes);
    at = end;
  }
  putWord(bits, out, load32(work, codes + 4096));
}

/** With the codes that have been made, unless with the fixed ones. `out` has room for it and 32 bytes more. */
export function putBlock(bits: Bits, out: Uint8Array, work: Uint8Array, count: Count, isFixed: boolean, isLast: boolean): void {
  requires(work.length >= WORK + ROOM);
  bits.put(out, u64((isFixed ? 2 : 4) | (isLast ? 1 : 0)), 3);
  if (isFixed) return putAll(bits, out, work, count, FIXED);
  widest(d => putHeader(d, bits, out, work));
  putAll(bits, out, work, count, DYNAMIC);
}
