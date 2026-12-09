"use dough";
// Which contexts of literals share a code. From highway_brotli_quick.cpp
import {
  add,
  as32,
  check,
  isZero,
  lane,
  load,
  load16,
  load32,
  max32,
  min32,
  mul,
  or,
  permute8x2,
  chooseBits,
  requires,
  shl,
  shr,
  splat32,
  store,
  store16,
  store32,
  sub,
  topBits,
  withAvx512,
} from "dough";
import type { Cpu } from "dough";
import { logarithms, total } from "../lz/lengths.ts";
import { LAST, LITERALS, SECOND_LAST } from "../lz/picking.ts";
import { COPIES, GATHERED, GROUPED_DISTANCES, NO_DISTANCE, SYMBOLS, TALLY } from "./gathering.ts";

export const MOST_GROUPS = 16;
const NEVER = 1 << 30;
/** By context */
export const groups: Inline<Uint8Array, 64> = new Uint8Array(64);
const totals: Inline<Int32Array, 64> = new Int32Array(64);
const own: Inline<Int32Array, 64> = new Int32Array(64);
const cost: Inline<Int32Array, 64> = new Int32Array(64);
const other: Inline<Int32Array, 64> = new Int32Array(64);
const live: Inline<Uint8Array, 64> = new Uint8Array(64);
const parts: Inline<Uint16Array, 64> = new Uint16Array(64);
const numbers: Inline<Uint8Array, 16> = new Uint8Array(16);
const sizes: Inline<Int32Array, 16> = new Int32Array(16);
const pairs: Inline<Int32Array, 256> = new Int32Array(256);
const prices: Inline<Uint32Array, 256> = new Uint32Array(256);

/** They take the place of the bytes at `LAST`. `tables` are those of the mode. */
export function findContexts<W extends Width>(d: Cpu<W>, work: Uint8Array, count: Int<0, 131072>, tables: Uint8Array): void {
  check(work.length >= GATHERED && tables.length >= 512);
  const most = d.bytes === 64 ? withAvx512(d) : null;
  if (most === null) {
    for (let i = 0; i < count; i++) work[LAST + i] = tables[work[LAST + i]] | tables[256 + work[SECOND_LAST + i]];
    return;
  }
  const lookUp = (at: Int<0, 256>, some: U8<W>): U8<W> => {
    const low = permute8x2(most, load(d, tables, at), load(d, tables, at + 64), some);
    return chooseBits(most, topBits(some), permute8x2(most, load(d, tables, at + 128), load(d, tables, at + 192), some), low);
  };
  for (let i = 0; i < count; i += d.bytes)
    store(work, LAST + i, or(lookUp(0, load(d, work, LAST + i)), lookUp(256, load(d, work, SECOND_LAST + i))));
}

/** It says how many groups there are. Their frequencies are in `into`, 256 for each. `all` are those of all literals. */
export function group<W extends Width>(
  d: Cpu<W>,
  work: Uint8Array,
  count: Int<0, 131072>,
  all: Uint32Array,
  most: Int<2, 16>,
  isThorough: boolean,
  into: Uint32Array,
): Int<1, 16> {
  requires(work.length >= GATHERED);
  check(all.length >= 256 && into.length >= 4096);
  const lanes = d.bytes >> 2;
  let used = 0;
  for (let i = 0; i < 256; i += lanes) {
    parts[used & 63] = i;
    used += isZero(load(d, all, i)) ? 0 : 1;
  }
  for (let at = TALLY; at < TALLY + 65536; at += 1024)
    for (let i = 0; i < used; i++) store(work, at + 4 * (parts[i & 63] & (256 - lanes)), splat32(d, 0));
  for (let i = 0; i < count; i++) {
    const at = TALLY + 1024 * (work[LAST + i] & 63) + 4 * work[LITERALS + i];
    store32(work, at, (load32(work, at) + 1) >>> 0);
  }
  const row = (context: u8, part: int): U32<W> =>
    as32(load(d, work, TALLY + 1024 * (context & 63) + 4 * (parts[part & 63] & (256 - lanes))));
  let alive = 0;
  for (let context = 0; context < 64; context++) {
    let sum = splat32(d, 0);
    for (let i = 0; i < used; i++) sum = add(sum, row(context, i));
    totals[alive & 63] = total(d, sum) | 0;
    live[alive & 63] = context;
    alive += isZero(sum) ? 0 : 1;
  }
  // In 16ths of a bit. It says how many different ones there are.
  const setPrices = (counts: (part: int) => U32<W>, sum: int): int => {
    const whole = logarithms(d, splat32(d, (4 * sum + 32) >>> 0));
    let different = splat32(d, 0);
    for (let i = 0; i < used; i++) {
      const some = counts(i);
      different = add(different, min32(some, splat32(d, 1)));
      store(prices, parts[i & 63] & (256 - lanes), shr(sub(whole, logarithms(d, add(shl(some, 2), splat32(d, 1)))), 4));
    }
    return total(d, different);
  };
  const costOf = (context: u8): i32 => {
    let sum = splat32(d, 0);
    for (let i = 0; i < used; i++) sum = add(sum, mul(row(context, i), load(d, prices, parts[i & 63] & (256 - lanes))));
    return total(d, sum) | 0;
  };
  for (let i = 0; i < alive && i < 64; i++) {
    const context = live[i];
    own[i] =
      totals[i] * (isThorough ? 128 : count < 6000 ? 32 : 64) > count
        ? (40 * setPrices(part => row(context, part), totals[i]) + costOf(context)) | 0
        : NEVER;
  }
  setPrices(part => load(d, all, parts[part & 63] & (256 - lanes)), count);
  for (let i = 0; i < alive && i < 64; i++) cost[i] = costOf(live[i]);
  groups.fill(0);
  for (let trees = 1; trees < most && 40 * trees < count; trees++) {
    let seed = 0;
    for (let i = 1; i < alive && i < 64; i++) if (cost[i] - own[i] > cost[seed] - own[seed]) seed = i;
    const context = live[seed];
    let gain = (isThorough ? -16 * 20 : -16 * 150) - (isThorough ? 32 : 64) * setPrices(part => row(context, part), totals[seed]);
    for (let i = 0; i < alive && i < 64; i++) {
      other[i] = costOf(live[i]);
      gain += Math.max(cost[i] - other[i], 0);
    }
    if (gain < 0 || own[seed] === NEVER) break;
    own[seed] = NEVER;
    for (let i = 0; i < alive && i < 64; i++) {
      if (other[i] < cost[i]) groups[live[i] & 63] = trees;
      cost[i] = Math.min(cost[i], other[i]);
    }
  }
  const place = (number: int, part: int): Int<0, 4095> => 256 * (number & 15) + (parts[part & 63] & (256 - lanes));
  const sumUp = (): Int<0, 64> => {
    let made = 0;
    numbers.fill(255);
    for (let i = 0; i < alive && i < 64; i++) {
      const context = live[i] & 63;
      const was = groups[context] & 15;
      const isNew = numbers[was] === 255;
      if (isNew) numbers[was] = made++ & 15;
      const number = numbers[was] & 15;
      if (isNew) into.fill(0, 256 * number, 256 * number + 256);
      sizes[number] = ((isNew ? 0 : sizes[number]) + totals[i]) | 0;
      for (let k = 0; k < used; k++) store(into, place(number, k), add(load(d, into, place(number, k)), row(context, k)));
      groups.fill(number, i === 0 ? 0 : context, context + 1);
    }
    for (let i = 0; i < alive && i < 64; i++) groups.fill(groups[live[i] & 63], live[i], i + 1 < alive ? live[(i + 1) & 63] : 64);
    return made;
  };
  let made = sumUp();
  if (!isThorough || made < 2) return Math.min(Math.max(made, 1), MOST_GROUPS);
  cost.fill(NEVER);
  for (let number = 0; number < made; number++) {
    setPrices(part => load(d, into, place(number, part)), sizes[number & 15]);
    for (let i = 0; i < alive && i < 64; i++) {
      const it = costOf(live[i]);
      if (it < cost[i]) groups[live[i] & 63] = number;
      cost[i] = Math.min(cost[i], it);
    }
  }
  made = sumUp();
  // In 256ths of a bit, with what it takes to describe the code
  const together = (a: int, b: int): i32 => {
    let timesLog = splat32(d, 0),
      different = timesLog;
    for (let k = 0; k < used; k++) {
      const some = a === b ? load(d, into, place(a, k)) : add(load(d, into, place(a, k)), load(d, into, place(b, k)));
      timesLog = add(timesLog, mul(some, logarithms(d, max32(some, splat32(d, 1)))));
      different = add(different, min32(some, splat32(d, 1)));
    }
    const size = sizes[a & 15] + (a === b ? 0 : sizes[b & 15]),
      kinds = total(d, different);
    const entropy = Math.imul(size, lane(logarithms(d, splat32(d, size >>> 0)), 0)) - total(d, timesLog);
    return (Math.max(entropy, kinds > 1 ? size << 8 : 0) + ((kinds <= 4 ? 28 + 8 * kinds : Math.min(66 + 4 * kinds, 400)) << 8)) | 0;
  };
  for (let a = 0; a < made && a < 16; a++) for (let b = 0; b <= a; b++) pairs[(16 * a + b) & 255] = together(a, b);
  for (let gone = 0; ;) {
    let best = 0,
      one = 0,
      another = 0;
    for (let a = 1; a < made && a < 16; a++) {
      for (let b = 0; b < a; b++) {
        const gain = pairs[17 * (a & 15)] + pairs[17 * (b & 15)] - pairs[16 * (a & 15) + (b & 15)];
        if (gain <= best || ((gone >> a) & 1) + ((gone >> b) & 1) > 0) continue;
        best = gain;
        one = a;
        another = b;
      }
    }
    if (best === 0) break;
    gone |= 1 << one;
    for (let k = 0; k < used; k++) store(into, place(another, k), add(load(d, into, place(another, k)), load(d, into, place(one, k))));
    sizes[another] = (sizes[another] + sizes[one]) | 0;
    for (let i = 0; i < 64; i++) if (groups[i] === one) groups[i] = another;
    for (let a = 0; a < made && a < 16; a++)
      if (((gone >> a) & 1) === 0) pairs[(16 * Math.max(a, another) + Math.min(a, another)) & 255] = together(a, another);
  }
  return Math.min(Math.max(sumUp(), 1), MOST_GROUPS);
}

/** By how long the copy is */
export const distanceGroups: Inline<Uint8Array, 4> = new Uint8Array(4);

/** The same for distances, with 64 for each. The symbols are changed accordingly. */
export function groupDistances<W extends Width>(d: Cpu<W>, work: Uint8Array, commands: Int<0, 32768>, into: Uint32Array): Int<1, 4> {
  check(work.length >= GATHERED && into.length >= 256);
  const contextOf = (i: Int<0, 32767>): Int<0, 3> => Math.min((load32(work, COPIES + 4 * i) - 2) >>> 0, 3);
  into.fill(0, 0, 256);
  for (let i = 0; i < commands; i++) {
    const symbol = load16(work, SYMBOLS + 4 * i + 2) >> 2;
    if (symbol < NO_DISTANCE) into[64 * contextOf(i) + (symbol & 63)]++;
  }
  // Of those that have a bit in `set`
  const costOf = (set: Int<0, 15>): i32 => {
    let sum = splat32(d, 0),
      timesLog = sum,
      different = sum;
    for (let i = 0; i < 64; i += d.bytes >> 2) {
      let some = splat32(d, 0);
      for (const k of [0, 1, 2, 3] as const) if (((set >> k) & 1) !== 0) some = add(some, load(d, into, 64 * k + i));
      sum = add(sum, some);
      timesLog = add(timesLog, mul(some, logarithms(d, max32(some, splat32(d, 1)))));
      different = add(different, min32(some, splat32(d, 1)));
    }
    const size = total(d, sum);
    if (size === 0) return 0;
    return (
      (Math.imul(size, lane(logarithms(d, splat32(d, size >>> 0)), 0)) - total(d, timesLog) + ((50 + 2 * total(d, different)) << 8)) | 0
    );
  };
  for (let set = 1; set < 16; set++) pairs[set] = costOf(set);
  let best = pairs[15] - 256 * 40,
    chosen = 0;
  // Two bits for each but the first
  for (let map = 4; map < 256; map += 4) {
    let sum = 0;
    for (let number = 0; number < 4; number++) {
      let set = 0;
      for (let k = 0; k < 4; k++) if (((map >> (2 * k)) & 3) === number) set |= 1 << k;
      sum += set === 0 ? 0 : pairs[set & 15];
    }
    const isInOrder =
      ((map >> 2) & 3) <= 1 && ((map >> 4) & 3) <= ((map >> 2) & 3) + 1 && map >> 6 <= Math.max((map >> 2) & 3, (map >> 4) & 3) + 1;
    if (sum >= best || !isInOrder) continue;
    best = sum;
    chosen = map;
  }
  if (chosen === 0) return 1;
  for (let k = 0; k < 4; k++) distanceGroups[k] = (chosen >> (2 * k)) & 3;
  for (let k = 1; k < 4; k++) {
    const to = 64 * (distanceGroups[k] & 3);
    const isNew = distanceGroups.indexOf(distanceGroups[k]) === k;
    for (let i = 0; i < 64; i++) into[to + i] = ((isNew ? 0 : into[to + i]) + into[64 * k + i]) >>> 0;
  }
  for (let i = 0; i < commands; i++) {
    const symbol = load16(work, SYMBOLS + 4 * i + 2) >> 2;
    if (symbol < NO_DISTANCE)
      store16(work, SYMBOLS + 4 * i + 2, 4 * (GROUPED_DISTANCES + 64 * (distanceGroups[contextOf(i)] & 3) + (symbol & 63)));
  }
  return Math.max((chosen >> 2) & 3, (chosen >> 4) & 3, chosen >> 6) + 1;
}
