"use dough";
"use on demand";
// Estimates, and codes that are made in a hurry
import {
  add,
  and,
  andNot,
  as16,
  as8,
  at128,
  bitOf,
  check,
  clz64,
  ctz64,
  either,
  either64,
  eq,
  equalBits,
  floatBits,
  gtSigned,
} from "dough";
import {
  high,
  int,
  join,
  lane,
  least16,
  load,
  load16,
  load32,
  load64,
  loadU32s,
  low,
  max16,
  max32,
  min16,
  min32,
  min8,
  mul,
  or,
} from "dough";
import { as32, mulHigh16, splat32, subarray, widenHigh8, widenLow8, zipHigh, zipLow } from "dough";
import { pack16, pack32, pick32, popcount64, repeat, shl, shlEach32, shr, shuffle, splat16, splat8, store, store16, store32 } from "dough";
import {
  store64,
  storeU16s,
  storeU32s,
  sub,
  subSaturated16,
  u16x8,
  u64,
  u8x16,
  unzip64,
  widenHigh16,
  widenLow16,
  wrapU64,
  xor,
} from "dough";
import { all, ALL, all16, bitsOfMask, bitsOfMask16, halves, iota, log2, signed32, sum, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { logs } from "./common.ts";

const sampled: Lasting<u32[]> = new Array<u32>(256).fill(0);
const tallies: Inline<Uint8Array, 2048> = new Uint8Array(2048);
/** By the highest bit and the lowest 4, with a bit for the value of the others */
const seen: Inline<Uint8Array, 32> = new Uint8Array(32);

function least(v: u16x16): u16 {
  "use inline";
  return least16(min16(low(v), high(v)));
}

function most(d: D, v: u16x16): u16 {
  "use inline";
  return least(xor(v, all16(d, -1))) ^ 0xffff;
}

function mostOfWords(eight: u32x8): u32 {
  "use inline";
  const some = max32(low(eight), high(eight));
  const two = max32(some, pick32(some, 2, 3, 0, 1));
  return lane(max32(two, pick32(two, 1, 0, 3, 2)), 0);
}

function sumOfHalves(v: u16x16): u32 {
  "use inline";
  return sum(add(widenLow16(v), widenHigh16(v)));
}

function bytesOf(v: u16x16): u8x16 {
  "use inline";
  return pack16(low(v), high(v));
}

function numbers(d: D): u16x16 {
  "use inline";
  return join(d, u16x8(0, 1, 2, 3, 4, 5, 6, 7), u16x8(8, 9, 10, 11, 12, 13, 14, 15));
}

function tally(table: Int<0, 3>, byte: u8): void {
  "use inline";
  store16(tallies, 512 * table + 2 * byte, (load16(tallies, 512 * table + 2 * byte) + 1) & 0xffff);
}

function known(d: D, some: u8x32): u8x32 {
  "use inline";
  const bits = repeat(d, u8x16(1, 2, 4, 8, 16, 32, 64, 128, 0, 0, 0, 0, 0, 0, 0, 0));
  const bit = shuffle(bits, as8(and(shr(as16(some), 4), splat16(d, 0x0707)))),
    index = and(some, splat8(d, 0x8f));
  const low = shuffle(repeat(d, load(at128(d), seen, 0)), index);
  return and(bit, or(low, shuffle(repeat(d, load(at128(d), seen, 16)), xor(index, splat8(d, 0x80)))));
}

/** Good until the next time */
export function roomForSamples(): Lasting<u32[]> {
  return sampled;
}

/** The largest count above the last byte, or 0. Unless the weight is 1, there are at least 64 bytes. */
export function sampleCounts(d: D, bytes: Uint8Array, weight: usize, counts: Lasting<u32[]>): u32 {
  check(counts.length >= 256 && weight <= 6);
  const len = bytes.length;
  const sixteen = (from: int): void => {
    "use inline";
    for (const half of [0, 8] as const) {
      const word = load64(bytes, from + half);
      for (const i of [0, 1, 2, 3, 4, 5, 6, 7] as const) tally(i & 3, int((word >> u64(8 * i)) & 255n));
    }
  };
  for (let at = 0; at < 2048; at += 32) store(tallies, at, splat8(d, 0));
  let at = 0;
  for (; weight === 1 && at + 16 < len; at += 16) sixteen(at);
  for (; weight === 1 && at < len; at++) tally(at & 3, bytes[at]);
  // Out of step with records.
  for (let turn = 0; at + 30 < len; at += 16 * weight, turn = (turn + 7) & 15) sixteen(at + turn);
  let largestSum = all16(d, 0),
    lastSymbol = largestSum,
    symbols = add(numbers(d), all16(d, 240));
  for (const half of [1, 0] as const) {
    let bits = all16(d, 0);
    for (let i = 128 * half + 112; i >= 128 * half; i -= 16) {
      const of = (table: Int<0, 3>): u16x16 => halves(d, tallies, 512 * table + 2 * i);
      const total = add(add(of(0), of(1)), add(of(2), of(3)));
      const apart = unzip64(total);
      const lower = mul(apart, all16(d, weight)),
        upper = mulHigh16(apart, all16(d, weight));
      storeU32s(d, counts, i, as32(zipLow(lower, upper)));
      storeU32s(d, counts, i + 8, as32(zipHigh(lower, upper)));
      bits = add(add(bits, bits), min16(total, all16(d, 1)));
      largestSum = max16(largestSum, total);
      lastSymbol = max16(lastSymbol, andNot(symbols, eq(total, all16(d, 0))));
      symbols = sub(symbols, all16(d, 16));
    }
    store(seen, 16 * half, bytesOf(bits));
  }
  const largest = most(d, largestSum) * weight;
  let last = most(d, lastSymbol);
  if (weight === 1 || equalBits(load(d, seen, 0), splat8(d, 255)) === 0xffffffffn) return ((largest << 8) | last) >>> 0;
  if (largest + 1024 >= len) return 0;
  const zero = splat8(d, 0);
  for (at = 0; at < len; at += 64) {
    const from = Math.min(at, len - 64);
    const a = known(d, load(d, bytes, from)),
      b = known(d, load(d, bytes, from + 32));
    if (equalBits(min8(a, b), zero) === 0n) continue;
    for (let missed = equalBits(a, zero) | wrapU64(equalBits(b, zero) << 32n); missed !== 0n; missed &= missed - 1n) {
      const byte = bytes[from + ctz64(missed)];
      seen[((byte >> 7) << 4) | (byte & 15)] |= 1 << ((byte >> 4) & 7);
      counts[byte] = weight >> 1;
      last = Math.max(last, byte);
    }
  }
  return ((largest << 8) | last) >>> 0;
}

const STEP_LOG = 4;
const STEPS = 1 << STEP_LOG;
const ABSENT = 127;
/** How much of all codes each one takes, and how far it is from deserving twice as much */
const shares: Inline<Uint8Array, 512> = new Uint8Array(512);
const lacks: Inline<Uint8Array, 512> = new Uint8Array(512);
const next: Inline<Uint8Array, 32> = new Uint8Array(32);
const nextCodes: Inline<BigUint64Array, 16> = new BigUint64Array(16);

/** In steps, and with an offset. 0 for 0 */
function steppedLogs(a: u32x8, b: u32x8): u16x16 {
  "use inline";
  return unzip64(pack32(shr(floatBits(a), 23 - STEP_LOG), shr(floatBits(b), 23 - STEP_LOG)));
}

/** How much that takes of what is left */
function grant(symbol: u8, left: int): u16 {
  "use inline";
  const share = load16(shares, 2 * symbol);
  const more = either(share <= left, share, 0);
  store16(shares, 2 * symbol, (share + more) & 0xffff);
  store16(lacks, 2 * symbol, Math.min(load16(lacks, 2 * symbol) + STEPS, ABSENT - 1));
  return more & 0xffff;
}

/** Lengths start as the ideal ones rounded up. As long as there are codes left, those get shorter that were rounded the most. */
export function hurryCodes(
  d: D,
  counts: Lasting<u32[]>,
  used: usize,
  limit: u32,
  codes: Lasting<u64[]>,
  lens: Uint8Array,
  perLen: Lasting<u16[]>,
): u32 {
  "use noinline";
  if (used > 256 || limit < 1 || limit > 12) return 0;
  check(counts.length >= 256 && codes.length >= 256 && lens.length >= 256 && perLen.length >= 16);
  const zero = all16(d, 0),
    powers = repeat(d, u8x16(1, 2, 4, 8, 16, 32, 64, 128, 0, 0, 0, 0, 0, 0, 0, 0));
  const below = (values: u16x16, than: int): u16x16 => gtSigned(all16(d, than), values);
  let sums = all(d, 0);
  for (let at = 0; at < used; at += 8) sums = add(sums, loadU32s(d, counts, at & 0xf8));
  let left = -1;
  for (let top = lane(steppedLogs(all(d, sum(sums)), sums), 0) + STEPS; left < 0; top += STEPS >> 1) {
    if (top > 200 * STEPS) return 0;
    let taken = zero;
    for (let i = 0; i < used; i += 16) {
      const at = i & 0xf0;
      const own = steppedLogs(loadU32s(d, counts, at), loadU32s(d, counts, at + 8));
      const isAbsent = eq(own, zero),
        steps = min16(max16(subSaturated16(all16(d, top), own), all16(d, STEPS)), all16(d, (limit + 1) * STEPS - 1));
      const shareLogs = or(sub(all16(d, limit), shr(steps, STEP_LOG)), and(isAbsent, all16(d, 128)));
      const share = as16(shuffle(powers, as8(or(shareLogs, shl(xor(shareLogs, all16(d, 8)), 8)))));
      store(shares, 2 * at, share);
      store(lacks, 2 * at, or(and(steps, all16(d, STEPS - 1)), and(isAbsent, all16(d, ABSENT))));
      taken = add(taken, share);
    }
    left = (1 << limit) - sumOfHalves(taken);
  }

  let granted = 0,
    taken = 0;
  for (const step of [8, 4, 2, 1] as const) {
    let wanted = zero;
    for (let i = 0; i < used; i += 16)
      wanted = add(wanted, and(halves(d, shares, 2 * (i & 0xf0)), below(halves(d, lacks, 2 * (i & 0xf0)), granted + step)));
    const total = sumOfHalves(wanted) & 0xffff;
    granted += either(total <= left, step, 0);
    taken = either(total <= left, total, taken);
  }
  left -= taken;
  store(next, 0, zero);
  for (let i = 0; i < used; i += 16) {
    const at = 2 * (i & 0xf0);
    const share = halves(d, shares, at),
      lack = halves(d, lacks, at);
    const isGranted = below(lack, granted);
    store16(next, at >> 4, bitsOfMask16(eq(lack, all16(d, granted))));
    store(shares, at, add(share, and(share, isGranted)));
    store(lacks, at, add(lack, and(isGranted, all16(d, STEPS))));
  }
  for (const at of [0, 64, 128, 192] as const) {
    for (let symbols = load64(next, at >> 3); symbols !== 0n && left !== 0; symbols &= symbols - 1n)
      left -= grant(at + (ctz64(symbols) & 63), left);
  }
  while (left !== 0) {
    let symbols = numbers(d),
      first = all16(d, -1);
    for (let i = 0; i < used; i += 16, symbols = add(symbols, all16(d, 16))) {
      const at = 2 * (i & 0xf0);
      first = min16(first, or(or(shl(halves(d, lacks, at), 8), symbols), gtSigned(halves(d, shares, at), all16(d, left))));
    }
    const best = least(first);
    if (best >> 8 >= ABSENT) return 0;
    left -= grant(best & 255, left);
  }

  for (let at = 0; at < 256; at += 32) store(lens, at, zero);
  for (let i = 0; i < used; i += 16) {
    const share = halves(d, shares, 2 * (i & 0xf0));
    const own = shr(steppedLogs(widenLow16(share), widenHigh16(share)), STEP_LOG);
    store(lens, i & 0xf0, bytesOf(and(andNot(sub(all16(d, limit + 127), own), eq(own, zero)), all16(d, 15))));
  }
  const withLen = (at: Int<0, 192>, len: u8): u64 =>
    equalBits(load(d, lens, at), splat8(d, len)) | wrapU64(equalBits(load(d, lens, at + 32), splat8(d, len)) << 32n);
  let code = 0n,
    longest: u32 = 0;
  nextCodes.fill(0n);
  storeU16s(d, perLen, 0, zero);
  for (let len = limit; len > 0; len--) {
    let count = 0;
    for (let at = 0; at < used; at += 64) count = (count + popcount64(withLen(at & 0xc0, len))) & 0xffff;
    perLen[len] = count;
    nextCodes[len] = code | u64(len);
    longest = either(code === 0n && count !== 0, len, longest);
    code = wrapU64(code + (u64(count) << u64(64 - len)));
  }
  for (let at = 0; at < used; at += 64) {
    for (let symbols = withLen(at & 0xc0, 0) ^ ALL; symbols !== 0n; symbols &= symbols - 1n) {
      const symbol = (at & 0xc0) + (ctz64(symbols) & 63);
      const len = lens[symbol] & 15;
      codes[symbol] = nextCodes[len];
      nextCodes[len] = wrapU64(nextCodes[len] + (1n << u64((64 - len) & 63)));
    }
  }
  return longest;
}

/** So many multiplications of 256 bits in a row would lower the clock of some processors. */
export function guessCost(d: D, counts: Lasting<u32[]>): u32 {
  check(counts.length >= 64);
  const narrow = at128(d);
  // In 16ths, times the value
  const log = (of: u32x4): u32x4 => mul(sub(shr(floatBits(of), 19), splat32(narrow, 127 * 16)), of);
  let sums = all(d, 0),
    weighted = splat32(narrow, 0),
    absent = 0n;
  for (const at of [0, 8, 16, 24, 32, 40, 48, 56] as const) {
    const some = loadU32s(d, counts, at);
    sums = add(sums, some);
    weighted = add(weighted, add(log(low(some)), log(loadU32s(narrow, counts, at + 4))));
    absent |= wrapU64(u64(bitsOfMask(eq(some, all(d, 0)))) << u64(at));
  }
  const gaps = popcount64(absent & ((absent ^ ALL) >> 1n));
  const ideal = lane(log(splat32(narrow, sum(sums))), 0) - sum(join(d, weighted, splat32(narrow, 0)));
  return ((ideal >>> 4) + 5 * (popcount64(absent ^ ALL) + gaps) + 24) >>> 0;
}

/** What the symbols take in a code of these lengths */
export function bitsInCode(d: D, counts: Lasting<u32[]>, lens: Uint8Array): u32 {
  check(lens.length >= 256);
  const narrow = at128(d),
    count = Math.min(counts.length, 256);
  let sums = splat32(narrow, 0),
    at = 0;
  for (; at + 16 <= count; at += 16) {
    const some = load(narrow, lens, at);
    const [first, second] = [widenLow8(some), widenHigh8(some)];
    sums = add(sums, add(mul(loadU32s(narrow, counts, at), widenLow16(first)), mul(loadU32s(narrow, counts, at + 4), widenHigh16(first))));
    sums = add(sums, add(mul(loadU32s(narrow, counts, at + 8), widenLow16(second)), mul(loadU32s(narrow, counts, at + 12), widenHigh16(second))));
  }
  let bits = sum(join(d, sums, splat32(narrow, 0)));
  for (; at < count; at++) bits = (bits + Math.imul(counts[at], lens[at])) >>> 0;
  return bits;
}

const FRACTION = 22;
const BITS_SHIFT = 28;
const parts: Inline<Uint8Array, 256> = new Uint8Array(256);
const starts: Inline<Uint8Array, 260> = new Uint8Array(260);
const ends: Inline<Uint8Array, 260> = new Uint8Array(260);
const stateDeltas: Inline<Uint8Array, 256> = new Uint8Array(256);
const bitsDeltas: Inline<Uint8Array, 256> = new Uint8Array(256);
const sorted: Inline<Uint8Array, 1056> = new Uint8Array(1056);
const description: Lasting<Uint8Array> = new Uint8Array(136);

export function stateDelta(symbol: usize): i32 {
  "use inline";
  return signed32(stateDeltas, 4 * (symbol & 63));
}

export function bitsDelta(symbol: usize): u32 {
  "use inline";
  return load32(bitsDeltas, 4 * (symbol & 63));
}

/** The description of the table, which is good until the next one, or nothing */
export function buildTable(d: D, counts: Lasting<u32[]>, log: u32, firstState: usize, nextStates: Lasting<u16[]>): Lasting<Uint8Array> {
  check(log >= 5 && log < 10 && counts.length <= 64 && description.length >= 136);
  const size = 1 << log,
    zero = all(d, 0);
  let sums = zero,
    largest = zero,
    present = 0n;
  for (let at = 0; at + 8 <= counts.length; at += 8) {
    const some = loadU32s(d, counts, at);
    sums = add(sums, some);
    present |= wrapU64(u64(bitsOfMask(eq(some, zero)) ^ 255) << u64(at));
  }
  const used = 64 - clz64(present),
    scale = all(d, Math.trunc((size * (1 << FRACTION)) / Math.max(sum(sums), 1))),
    rare = all(d, (9 << FRACTION) >> 4);
  sums = zero;
  for (let at = 0; at < used; at += 8) {
    const some = loadU32s(d, counts, at);
    const exact = mul(some, scale);
    // Large ones make up for the rare ones.
    const share = max32(shr(add(exact, sub(rare, min32(rare, shr(exact, 5)))), FRACTION), min32(some, all(d, 1)));
    store(parts, 4 * (at & 56), share);
    sums = add(sums, share);
    largest = max32(largest, or(shl(share, 6), iota(d, at)));
  }
  const left = (size - sum(sums)) | 0,
    top = mostOfWords(largest);
  if (-left >= top >> 7 || present === 0n) return description.subarray(0, 0);
  store32(parts, 4 * (top & 63), (load32(parts, 4 * (top & 63)) + left) >>> 0);

  let bits = u64(log - 5),
    bitCount: Int<0, 1023> = 4,
    total: Int<0, 1023> = 0,
    expected = 0;
  const append = (more: u64, count: u32): void => {
    "use inline";
    bits |= wrapU64(more << u64(bitCount & 7));
    store64(description, bitCount >> 3, bits);
    bits >>= u64(((bitCount & 7) + count) & 56);
    bitCount = (bitCount + count) & 1023;
  };
  for (let at = 0; at < 256; at += 32) store(starts, at, zero);
  for (; present !== 0n; present &= present - 1n) {
    const symbol = ctz64(present) & 63;
    const share = load16(parts, 4 * symbol),
      zeros = (symbol - expected) & 63,
      remaining = size + 1 - total;
    expected = symbol + 1;
    const width = log2((remaining | 1) >>> 0);
    const shortBelow = ((2 << width) - 1 - remaining) >>> 0;
    // Behind the first of several zeros, 2 bits tell how many of the next three are zeros as well.
    const threes = ((zeros + 2) * 171) >> 9,
      zeroWidth = width + bitOf(shortBelow <= 1);
    const flags = wrapU64((wrapU64(u64((zeros + 3 - 3 * threes) & 7) << u64(2 * threes)) >> 2n) - 1n);
    append(either64(zeros !== 0, 1n | wrapU64(flags << u64(zeroWidth)), 0n), either(zeros !== 0, zeroWidth + 2 * threes, 0));
    append(u64((share + 1 + either((share + 1) >> width !== 0, shortBelow, 0)) >>> 0), width + bitOf(share + 1 >= shortBelow));
    let filled = 0;
    do store(sorted, (total + filled) & 1023, splat8(d, 4 * symbol));
    while ((filled += 32) < share);
    store32(starts, 4 * symbol, total);
    total = (total + share) & 1023;
    store32(ends, 4 * symbol, total);
  }
  for (let i = 0; i < used; i += 8) {
    const at = 4 * (i & 56);
    const share = words(d, parts, at);
    const isAbsent = eq(share, zero);
    const mostBits = sub(sub(all(d, log), isAbsent), logs(d, or(sub(max32(share, all(d, 1)), all(d, 1)), all(d, 1))));
    store(stateDeltas, at, add(sub(words(d, starts, at), share), all(d, firstState)));
    store(bitsDeltas, at, sub(shl(mostBits, BITS_SHIFT), or(shlEach32(d, share, mostBits), and(isAbsent, all(d, size)))));
  }
  // The inverse of the step with which symbols are spread.
  const step = (size >> 1) + (size >> 3) + 3;
  const inverse = Math.imul(step, 2 - Math.imul(step, step));
  const back = Math.imul(inverse, 2 - Math.imul(step, inverse)) & 511,
    mask = (size - 1) & 511;
  const states = subarray(nextStates, firstState, nextStates.length);
  check(mask < states.length);
  // From both ends, a symbol that repeats waits half as long.
  for (let up = size, down = 2 * size - 1, at = 0; up < down; up++, down--) {
    const early = sorted[at];
    const from = load16(starts, early);
    states[from & mask] = up & 0xffff;
    store16(starts, early, (from + 1) & 0xffff);
    at = (at + back) & mask;
    const late = sorted[mask + 1 - at];
    const to = (load16(ends, late) - 1) & mask;
    states[to] = down & 0xffff;
    store16(ends, late, to);
  }
  return description.subarray(0, (bitCount + 7) >> 3);
}
