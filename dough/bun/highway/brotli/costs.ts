"use dough";
// What symbols and histograms cost. From src/jsc/bindings/highway_brotli.cpp
import { add, and, andNot, as16, as32, as8, blocksBefore, check, eq, floatBits, gtSigned, isZero, join, load16, loadI32s } from "dough";
import { loadU16s, loadU32s, loadU64s, max32, maxSigned32, min16, min32, minSigned32, mul, mulAdd16, mulAdd8, odds32, or } from "dough";
import { permute32, pick32, repeat, requires, shl, shlEach32, shr, shrSigned, shuffle, splat8, store, storeI32s, storeU32s } from "dough";
import { sub, u16x8, u32x4, u8x16, unzip64, xor } from "dough";
import { all, all16, bitsOfMask16, halves, narrowed, sum } from "../lanes.ts";
import type { D } from "../lanes.ts";

type Counts = Lasting<u32[]>;
type Costs = Lasting<i32[]>;

function findSwitchesIn<G extends Exact<Int<1, 4>>>(
  d: D,
  symbols: Lasting<u16[]>,
  stride: Int<1, 65536>,
  costs: Lasting<u16[]>,
  groups: G,
  switchCost: u16,
  bits: Lasting<u16[]>,
): void {
  "use noinline";
  const limit = all16(d, switchCost),
    last = Math.trunc(costs.length / (16 * groups)) - 1;
  let a = all16(d, 0),
    b = a,
    c = a,
    e = a;
  for (let at = 0, out = 0; at + stride <= symbols.length; at += stride, out += 2 * groups) {
    for (let i = at; i < at + stride; i++) {
      const row = Math.min(symbols[i], last) * 16 * groups;
      check(row >= 0 && row + 16 * groups <= costs.length);
      a = add(a, loadU16s(d, costs, row));
      if (groups > 1) b = add(b, loadU16s(d, costs, row + 16));
      if (groups > 2) c = add(c, loadU16s(d, costs, row + 32));
      if (groups > 3) e = add(e, loadU16s(d, costs, row + 48));
    }
    let least = groups > 1 ? min16(a, b) : a;
    if (groups > 2) least = min16(least, groups > 3 ? min16(c, e) : c);
    least = min16(least, blocksBefore(least, least));
    least = min16(least, as16(pick32(as32(least), 2, 3, 0, 1)));
    least = min16(least, as16(pick32(as32(least), 1, 0, 3, 2)));
    least = min16(least, as16(or(shr(as32(least), 16), shl(as32(least), 16))));
    const settled = (sums: u16x16, group: Int<0, 3>): u16x16 => {
      "use inline";
      const above = min16(sub(sums, least), limit);
      bits[out + 2 * group] = bitsOfMask16(eq(above, limit));
      bits[out + 2 * group + 1] = bitsOfMask16(eq(sums, least));
      return above;
    };
    a = settled(a, 0);
    if (groups > 1) b = settled(b, 1);
    if (groups > 2) c = settled(c, 2);
    if (groups > 3) e = settled(e, 3);
  }
}

/** Adds up what `symbols` cost in each histogram. After each `stride`, one can take over the sum of the cheapest for `switchCost`. */
export function findSwitches(
  d: D,
  symbols: Lasting<u16[]>,
  stride: usize,
  costs: Lasting<u16[]>,
  groups: usize,
  switchCost: u16,
  bits: Lasting<u16[]>,
): void {
  if (groups === 1) findSwitchesIn(d, symbols, stride, costs, 1, switchCost, bits);
  else if (groups === 2) findSwitchesIn(d, symbols, stride, costs, 2, switchCost, bits);
  else if (groups === 3) findSwitchesIn(d, symbols, stride, costs, 3, switchCost, bits);
  else findSwitchesIn(d, symbols, stride, costs, 4, switchCost, bits);
}

const MAX_SYMBOLS = 704;
const GROUP = 16;
/** The counts, with what stays before and after all of them */
const row: PerThread<Inline<Uint8Array, 1664>> = new Uint8Array(1664);
const COUNTS = 4 * GROUP;
const TARGETS = 1600;

/** Stably sorts the first `count` of `leaves` by their high halves, unless one is above 32766 or a slice is too short. */
export function sortLeaves(d: D, leaves: Lasting<u64[]>, count: usize, sorted: Lasting<u64[]>): boolean {
  "use noinline";
  if (count > MAX_SYMBOLS || count + GROUP > leaves.length || count + GROUP > sorted.length) return false;
  const countsAt = (i: usize): u32x8 => unzip64(odds32(as32(loadU64s(d, leaves, i)), as32(loadU64s(d, leaves, i + 4))));
  for (let i = 0; i < count; i += 16) store(row, COUNTS + 2 * i, narrowed(countsAt(i), countsAt(i + 8)));
  store(row, 0, all16(d, 0));
  store(row, 32, all16(d, 0));
  for (const i of [0, 32, 64] as const) store(row, COUNTS + 2 * count + i, all16(d, 32766));
  // What does not fit is 32767 or negative now.
  let signs = all16(d, 0);
  for (let i = 0; i < count; i += 16)
    signs = or(or(signs, halves(d, row, COUNTS + 2 * i)), add(halves(d, row, COUNTS + 2 * i), all16(d, 1)));
  if (!isZero(and(signs, all16(d, 0x8000)))) return false;
  const numbers = join(d, u16x8(0, 1, 2, 3, 4, 5, 6, 7), u16x8(8, 9, 10, 11, 12, 13, 14, 15));
  for (let first = 0; first < count; first += GROUP) {
    const ours = halves(d, row, COUNTS + 2 * first);
    const above = add(ours, all16(d, 1));
    let negatedRank = all16(d, 0);
    for (let at = first - 1; at > 0 - GROUP; at--) negatedRank = add(negatedRank, gtSigned(above, halves(d, row, COUNTS + 2 * at)));
    for (let at = first + 1; at < count; at++) negatedRank = add(negatedRank, gtSigned(ours, halves(d, row, COUNTS + 2 * at)));
    store(row, TARGETS, min16(sub(add(numbers, all16(d, 1 - GROUP)), negatedRank), all16(d, count + GROUP - 1)));
    for (let i = 0; i < GROUP; i++) sorted[load16(row, TARGETS + 2 * i)] = leaves[first + i];
  }
  return true;
}

function signed(value: u32x8, signs: u32x8): u32x8 {
  "use inline";
  return sub(xor(value, signs), signs);
}

export function clamp(d: D, value: u32x8, least: i32, most: i32): u32x8 {
  "use inline";
  return minSigned32(maxSigned32(value, all(d, least)), all(d, most));
}

const ONE = 1 << 23;

/** With 23 bits after the point, of the bits of a number with single precision */
export function log2(d: D, bits: u32x8): u32x8 {
  "use inline";
  const quarter = shr(and(bits, all(d, ONE - 1)), 2);
  return add(bits, minSigned32(minSigned32(add(quarter, all(d, 83886)), sub(all(d, ONE >> 2), quarter)), all(d, 671088)));
}

function timesLog2(d: D, count: u32x8, mask: u32): u32x8 {
  "use inline";
  // For each eighth of an octave, the slope of the chord, and how far below zero it starts
  const chords = join(d, u32x4(0xc000c0, 0xe400e0, 0xee00e8, 0x10400f8), u32x4(0x1280110, 0x1350118, 0x1510128, 0x1600130));
  const positive = max32(count, all(d, 1));
  const bits = floatBits(positive);
  const exponent = sub(shr(bits, 23), all(d, 127)),
    chord = permute32(d, chords, shr(bits, 20));
  const slope = and(add(chord, shl(exponent, 7)), all(d, 0x7fff)),
    kept = and(positive, all(d, mask));
  const product = mask === 0x7fff ? mulAdd16(as16(kept), as16(slope)) : mul(kept, slope);
  return shr(sub(product, shlEach32(d, shr(chord, 16), and(exponent, all(d, 31)))), 3);
}

/** In one piece, as they are going to be loaded */
export function copyCounts(d: D, to: Counts, from: Counts): void {
  "use inline";
  storeU32s(d, to, 0, loadU32s(d, from, 0));
}

export function copyCosts(d: D, to: Costs, from: Costs): void {
  "use inline";
  storeI32s(d, to, 0, loadI32s(d, from, 0));
}

/** What becomes of counts with `added` more, or less where `signs` has all bits */
export function tally(
  d: D,
  old: Counts,
  added: u32,
  signs: Counts,
  mask: u32,
  now: Counts,
  products: Counts,
  used: Counts,
  largest: Counts,
): void {
  "use inline";
  requires(old.length >= 16 && signs.length >= 8 && now.length >= 8 && products.length >= 8 && used.length >= 8 && largest.length >= 8);
  const before = loadU32s(d, old, 0);
  const count = add(before, signed(all(d, added), loadU32s(d, signs, 0)));
  const product = timesLog2(d, count, mask);
  storeU32s(d, products, 0, add(loadU32s(d, products, 0), sub(product, loadU32s(d, old, 8))));
  storeU32s(d, now, 0, product);
  storeU32s(d, used, 0, add(loadU32s(d, used, 0), sub(eq(count, all(d, 0)), eq(before, all(d, 0)))));
  storeU32s(d, largest, 0, max32(loadU32s(d, largest, 0), count));
}

/** For the next counts of one histogram, each of which goes to another lane */
export function sumUp(
  d: D,
  counts: Counts,
  mask: u32,
  total: Counts,
  products: Counts,
  used: Counts,
  largest: Counts,
  eights: Counts,
): void {
  "use inline";
  requires(
    counts.length >= 8 && total.length >= 8 && products.length >= 8 && used.length >= 8 && largest.length >= 8 && eights.length >= 8,
  );
  const count = loadU32s(d, counts, 0);
  const isUsed = min32(count, all(d, 1));
  storeU32s(d, products, 0, add(loadU32s(d, products, 0), timesLog2(d, count, mask)));
  storeU32s(d, used, 0, add(loadU32s(d, used, 0), isUsed));
  storeU32s(d, largest, 0, max32(loadU32s(d, largest, 0), count));
  storeU32s(d, total, 0, add(loadU32s(d, total, 0), count));
  storeU32s(d, eights, 0, add(shl(loadU32s(d, eights, 0), 1), isUsed));
}

function onesIn(d: D, v: u32x8): u32x8 {
  "use inline";
  const table = repeat(d, u8x16(0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4));
  const bytes = add(shuffle(table, and(as8(v), splat8(d, 15))), shuffle(table, and(as8(shr(v, 4)), splat8(d, 15))));
  return mulAdd16(mulAdd8(bytes, splat8(d, 1)), all16(d, 1));
}

/** Replaces `costs`, which are in sixteenths of a bit. `prices` has the fields of `Description`. */
export function reprice(
  d: D,
  totals: Counts,
  products: Counts,
  usedSoFar: Counts,
  largestSoFar: Counts,
  eightsSoFar: Counts,
  more: u32,
  moreEights: u32,
  prices: [u32, u32, u32, u32, [u32, u32]],
  signs: Counts,
  mask: u32,
  costs: Costs,
  added: Costs,
): void {
  "use inline";
  requires(totals.length >= 8 && products.length >= 8 && usedSoFar.length >= 8 && largestSoFar.length >= 8 && eightsSoFar.length >= 8);
  requires(signs.length >= 8 && costs.length >= 8 && added.length >= 8);
  const total = add(loadU32s(d, totals, 0), signed(all(d, more), loadU32s(d, signs, 0))),
    used = loadU32s(d, usedSoFar, 0),
    largest = loadU32s(d, largestSoFar, 0),
    eights = or(loadU32s(d, eightsSoFar, 0), all(d, moreEights));
  // No code is shorter than one bit.
  const isApart = gtSigned(shl(largest, 1), total);
  const apart = and(isApart, largest);
  const logs = add(timesLog2(d, apart, mask), timesLog2(d, sub(total, apart), mask));
  const ideal = sub(add(logs, and(isApart, shl(total, 4))), loadU32s(d, products, 0));
  // Among three, only one can be so short. With all that is missing, other symbols could join for free.
  const least = and(gtSigned(used, all(d, 2)), shl(sub(shl(total, 1), largest), 4));
  const symbols = add(ideal, shr(maxSigned32(sub(least, ideal), all(d, 0)), 2));
  const logOf = (value: u32x8): u32x8 => shr(log2(d, floatBits(value)), 15);
  const times = (a: u32x8, b: u32x8): u32x8 => mulAdd16(as16(and(a, all(d, 0x7fff))), as16(and(b, all(d, 0x7fff))));
  const span = min32(logOf(add(shl(onesIn(d, eights), 3), all(d, prices[4][1]))), all(d, prices[4][0]));
  const sparse = times(all(d, prices[2]), sub(span, logOf(used))),
    uneven = times(all(d, prices[3]), min32(sub(logOf(total), logOf(used)), all(d, 4 << 8)));
  const described = shr(times(used, shr(add(all(d, prices[1]), shr(add(sparse, uneven), 8)), 4)), 4);
  const cost = andNot(add(add(and(gtSigned(used, all(d, 1)), symbols), all(d, prices[0] >>> 8)), described), eq(used, all(d, 0)));
  storeI32s(d, added, 0, signed(sub(cost, loadI32s(d, costs, 0)), loadU32s(d, signs, 0)));
  storeI32s(d, costs, 0, cost);
  storeU32s(d, totals, 0, total);
  storeU32s(d, eightsSoFar, 0, eights);
}

/** From 1 to 24 bits, with 5 after the point, but at least `absent` for a count of zero */
export function blockCosts(d: D, counts: Counts, priors: Counts, shifts: [u32, u32], log2Total: i32, absent: i32, costs: Costs): void {
  "use inline";
  requires(counts.length >= 8 && priors.length >= 8 && costs.length >= 8);
  const count = loadU32s(d, counts, 0);
  const both = add(shl(count, shifts[0] & 31), shr(loadU32s(d, priors, 0), shifts[1] & 31));
  const bits = sub(all(d, log2Total), log2(d, floatBits(both)));
  storeI32s(d, costs, 0, maxSigned32(clamp(d, shrSigned(bits, 18), 32, 24 * 32), and(eq(count, all(d, 0)), all(d, absent))));
}
