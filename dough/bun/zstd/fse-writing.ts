"use dough";
// Finite State Entropy the other way round
import { add, and, eq, gt, isZero, load, load16, max32, min32, mul, requires, splat32, store16, store32, sub, u64 } from "dough";
import { as16, clz64, or, shl, shr, store, topBits32, wrapU64, xor } from "dough";
import type { Cpu } from "dough";
import { Bits } from "../lz/bits.ts";
import { logarithms, total } from "../lz/lengths.ts";
import { lowBits, squeeze16 } from "../simd/squeeze.ts";
import type { Distribution } from "./fse.ts";

/** What a row and a cell, which are 16 bits long, can reach */
export const CELLS = 3 * 65536;
export const PER_TABLE = 4352;
const NUMBERS: Inline<Uint32Array, 64> = new Uint32Array(64);
for (let i = 0; i < 64; i++) NUMBERS[i] = i;
const narrow: Inline<Uint8Array, 256> = new Uint8Array(256);
const ranks: Inline<Uint16Array, 64> = new Uint16Array(64);
const firsts: Inline<Uint16Array, 64> = new Uint16Array(64);

/** `counts`, of which there are 16 or 64, add up to `sum`, and at most `1 << log` of them are not 0. */
export function normalize<W extends Width>(d: Cpu<W>, it: Distribution, counts: Uint32Array, sum: Int<1, 65536>, log: Int<5, 9>): void {
  const all = (x: u32): U32<W> => splat32(d, x);
  const scale = all(Math.trunc((1 << (log + 20)) / sum));
  let given = all(0),
    most = given;
  let used = 0n;
  for (let i = 0, at = 0; i + (d.bytes >> 2) <= counts.length && i < 64; i += d.bytes >> 2) {
    const some = load(d, counts, i);
    const share = max32(shr(add(mul(some, scale), all(1 << 19)), 20), min32(some, all(1)));
    at = squeeze16(d, as16(share), 0x5555555555555555n & lowBits(d.bytes >> 1), narrow, at & 127);
    given = add(given, share);
    most = max32(most, or(shl(some, 6), xor(load(d, NUMBERS, i), all(63))));
    used |= wrapU64(topBits32(gt(some, all(0))) << u64(i));
  }
  for (let i = 0; i < 64; i += d.bytes >> 1) store(it.counts, i, as16(load(d, narrow, 2 * i)));
  store(ranks, 0, as16(most));
  let largest = 0;
  for (let i = 0; i < d.bytes >> 1; i += 2) largest = Math.max(largest, ranks[i] | (ranks[i + 1] << 16));
  largest = 63 - (largest & 63);
  let left = (1 << log) - total(d, given);
  it.symbols = 64 - clz64(used);
  it.log = log;
  // The rare ones have got too much: those give way for which it matters least.
  for (; left < -(it.counts[largest] >> 3); left++) {
    let best = largest;
    for (let i = 0; i < it.symbols; i++) {
      if (it.counts[i] > 1 && counts[i] * (it.counts[best] - 0.5) < counts[best] * (it.counts[i] - 0.5)) best = i;
    }
    it.counts[best]--;
  }
  it.counts[largest] += left;
}

export function describe(it: Distribution, shared: Bits, out: Uint8Array): void {
  const bits = new Bits();
  bits.become(shared);
  bits.put(out, u64((it.log - 5) & 15), 4);
  let remaining = (1 << it.log) + 1;
  for (let symbol = 0; remaining > 1 && symbol < it.symbols;) {
    const count = it.counts[symbol++];
    const width = (32 - Math.clz32(remaining)) & 15;
    const half = (1 << width) >> 1;
    const spare = 2 * half - 1 - remaining;
    const isShort = count + 1 < spare;
    bits.put(out, u64((count + 1 + (count + 1 >= half ? spare : 0)) & 0xffff), isShort ? (width - 1) & 15 : width);
    remaining -= count;
    if (count !== 0) continue;
    for (let zeros = 3; zeros === 3; symbol += zeros) {
      zeros = 0;
      while (zeros < 3 && symbol + zeros < it.symbols && it.counts[symbol + zeros] === 0) zeros++;
      bits.put(out, u64(zeros), 2);
    }
  }
  bits.align(out);
  shared.become(bits);
}

/**
 * A cell has a state, and in the lowest four bits how many bits of the one before are written.
 * The row of a symbol tells where its cells are, and in the lowest five bits how far a cell is shifted to find the next one among them.
 */
export function buildCells(cells: Uint8Array, rows: Int<0, 4096>, from: Int<1024, 32768>, it: Distribution): void {
  requires(cells.length >= CELLS);
  let at: int = from;
  it.spread();
  for (let symbol = 0; symbol < it.symbols && symbol < 64; symbol++) {
    const count = Math.abs(it.counts[symbol]);
    if (count === 0) continue;
    const log = 31 - Math.clz32(2 * count - 1);
    const row = at + 2 - (2 << log);
    const aligned = row + ((it.log - log + 4 - row) & 31);
    store16(cells, rows + 2 * symbol, aligned & 0xffff);
    firsts[symbol] = aligned;
    ranks[symbol] = 2 * count;
    at = aligned + (4 << log);
  }
  // Both cells are stored, so one that stands alone scribbles on the one in front, whose turn is later.
  for (let state = (1 << it.log) - 1; state >= 0; state--) {
    const symbol = it.order[state & 511] & 63;
    const rank = --ranks[symbol];
    const row = firsts[symbol];
    const shift = row & 31;
    const isTwice = rank < (16 << it.log) >> shift;
    const cell = (((1 << it.log) + state) << 4) + shift - (isTwice ? 3 : 4);
    store32(cells, row + (isTwice ? 4 * rank : (2 * rank - 2) & 0xffff), (cell | (cell << 16)) >>> 0);
  }
}

export function nextCell(cells: Uint8Array, row: u16, cell: u16): u16 {
  "use inline";
  return load16(cells, row + 2 * (cell >>> (row & 31)));
}

/** The lowest state of a symbol that has so many */
export function firstCell(cells: Uint8Array, row: u16, count: int): u16 {
  const many = Math.max(Math.abs(count), 1);
  return load16(cells, row + ((many & (many - 1)) === 0 ? 2 : 4) * (many & 1023));
}

/** What 64 counts take with a table made for them, in 256ths of a bit, and how many are not 0 */
export function leastCost<W extends Width>(d: Cpu<W>, counts: Uint32Array, sum: int): [int, int] {
  requires(counts.length >= 64);
  const whole = logarithms(d, splat32(d, Math.max(sum, 1) >>> 0));
  let cost = splat32(d, 0),
    different = cost;
  for (let i = 0; i < 64; i += d.bytes >> 2) {
    const some = load(d, counts, i);
    cost = add(cost, mul(some, sub(whole, logarithms(d, max32(some, splat32(d, 1))))));
    different = add(different, min32(some, splat32(d, 1)));
  }
  return [total(d, cost), total(d, different)];
}

/** The same with a table that has so many of `1 << log` states for each, or -1 if it lacks one */
export function costWith<W extends Width>(d: Cpu<W>, counts: Uint32Array, states: Uint32Array, log: Int<0, 15>): int {
  requires(counts.length >= 64 && states.length >= 64);
  let cost = splat32(d, 0),
    missing = cost;
  for (let i = 0; i < 64; i += d.bytes >> 2) {
    const some = load(d, counts, i),
      there = load(d, states, i);
    cost = add(cost, mul(some, sub(splat32(d, log << 8), logarithms(d, max32(there, splat32(d, 1))))));
    missing = add(missing, and(gt(some, splat32(d, 0)), eq(there, splat32(d, 0))));
  }
  return isZero(missing) ? total(d, cost) : -1;
}
