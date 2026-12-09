"use dough";
// Which of the matches that overlap are taken
import { add, and, andNot, bitOf, eq, floatBits, gtSigned, join, load16, load32, maxSigned16, minSigned16, minSigned32, mul } from "dough";
import { or, permute32, requires, shl, shr, shrSigned, splat8, store, store16, store32, sub, subSaturatedSigned16, u16x8 } from "dough";
import { widenHighSigned16, widenLowSigned16 } from "dough";
import { all, all16, equal, halves, narrowed, onesOfEight, signed16, signed32, sum, widenedSigned, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { orderOf } from "./index.ts";
import { AT_END, AT_START, BASE, BEST, COST, DISTANCES, ENDS, FIRST, FIRST_NODE, LOOK_BACK, NODE_BITS, PATH_A } from "./layout.ts";
import { PATH_DISTANCES, PATH_END, PATH_ENDS, PREVIOUS, SET_BITS_REVERSED, STARTS, WORK } from "./layout.ts";
import type { Node, Path, Position, Step } from "./layout.ts";

const NODE_MASK = (1 << NODE_BITS) - 1;

/** The matches that save the most, where each may lose its start to the one before. The index of the first. They end at `PATH_END`. */
export function chooseBest(
  d: D,
  w: Uint8Array,
  at: Position,
  available: int,
  count: Node,
  lowest: int,
  limit: u16,
  literalCost: i32,
): Step {
  "use noinline";
  requires(w.length >= WORK);
  const fixed = all(d, 33 - 127 * 4),
    repeated = all(d, 50),
    before = all(d, available),
    perLiteral = all(d, literalCost << NODE_BITS);
  let index = join(d, u16x8(16, 17, 18, 19, 20, 21, 22, 23), u16x8(24, 25, 26, 27, 28, 29, 30, 31));
  for (let k = FIRST_NODE; k < count; k += 16) {
    const low = words(d, w, DISTANCES + 4 * k),
      high = words(d, w, DISTANCES + 4 * k + 32);
    const end = minSigned16(halves(d, w, ENDS + 2 * k), all16(d, limit));
    const earliest = minSigned16(narrowed(sub(low, before), sub(high, before)), end);
    const start = maxSigned16(maxSigned16(halves(d, w, STARTS + 2 * k), all16(d, lowest)), earliest);
    store(w, STARTS + 2 * k, start);
    const seen = maxSigned16(start, halves(d, w, ENDS + 2 * (k - LOOK_BACK - 1)));
    const below = sub(seen, all16(d, 1));
    let first = index;
    for (const back of [1, 3, 5, 7, 9, 11] as const) {
      first = add(first, gtSigned(halves(d, w, ENDS + 2 * (k - back)), below));
      first = add(first, gtSigned(halves(d, w, ENDS + 2 * (k - back - 1)), below));
    }
    store(w, FIRST + 2 * k, first);
    const tooShort = and(gtSigned(all16(d, 3), sub(end, start)), all16(d, 1000));
    const half = (i: Int<16, 8200>, distance: u32x8, from: u32x8, to: u32x8, penalty: u32x8, node: u32x8): void => {
      "use inline";
      store(w, AT_START + 4 * i, mul(from, perLiteral));
      store(w, AT_END + 4 * i, mul(to, perLiteral));
      const isLike = (back: Int<1, 3>): u32x8 => eq(distance, words(d, w, DISTANCES + 4 * (i - back)));
      const usual = add(shl(shrSigned(floatBits(distance), 23), 2), fixed);
      const cost = minSigned32(or(andNot(all(d, 256), or(or(isLike(1), isLike(2)), isLike(3))), repeated), usual);
      store(w, COST + 4 * i, sub(node, shl(add(cost, penalty), NODE_BITS)));
      store(w, BASE + 4 * i, all(d, 0x80000000));
    };
    half(k, low, widenLowSigned16(seen), widenLowSigned16(end), widenLowSigned16(tooShort), widenLowSigned16(index));
    half(k + 8, high, widenHighSigned16(seen), widenHighSigned16(end), widenHighSigned16(tooShort), widenHighSigned16(index));
    index = add(index, all16(d, 16));
  }
  const step = (k: Int<0, 16383>, best: i32): i32 => {
    "use inline";
    const first = load16(w, FIRST + 2 * k);
    const upTo = Math.max(signed32(w, BASE + 4 * first), (signed32(w, BEST + 4 * first - 4) - signed32(w, AT_START + 4 * k)) | 0);
    store16(w, PREVIOUS + 2 * k, upTo & 0xffff);
    const base = ((upTo & ~NODE_MASK) + signed32(w, COST + 4 * k)) | 0;
    store32(w, BASE + 4 * k, base >>> 0);
    const better = Math.max(best, (base + signed32(w, AT_END + 4 * k)) | 0);
    store32(w, BEST + 4 * k, better >>> 0);
    return better;
  };
  // Two halves at once, the second of which starts after a gap if there is one
  let bestLate: i32 = 0,
    bestEarly: i32 = 0;
  let k: Node = FIRST_NODE,
    middle = count;
  store32(w, BEST + 4 * (FIRST_NODE - 1), 0);
  if (count >= FIRST_NODE + 96) {
    middle = (FIRST_NODE + count + 1) >> 1;
    for (let tries = 24; tries !== 0 && load16(w, FIRST + 2 * middle) !== middle; tries--) middle++;
    store32(w, BEST + 4 * middle - 4, 0);
    for (let i = middle; i < middle + LOOK_BACK; i++) {
      if (load16(w, FIRST + 2 * i) >= middle) continue;
      store16(w, FIRST + 2 * i, middle);
      store32(w, AT_START + 4 * i, load32(w, AT_END + 4 * middle - 4));
    }
    const apart: Node = middle - FIRST_NODE;
    for (const end = count - apart; k < end; k++) {
      bestEarly = step(k, bestEarly);
      bestLate = step(k + apart, bestLate);
    }
  }
  for (; k < middle; k++) bestEarly = step(k, bestEarly);
  let i: Step = PATH_END - 1;
  let most = limit | 0;
  for (const last of [bestLate, bestEarly] as const) {
    for (let node = last & NODE_MASK; node !== 0; node = load16(w, PREVIOUS + 2 * node) & NODE_MASK) {
      const start = signed16(w, STARTS + 2 * node),
        end = Math.min(signed16(w, ENDS + 2 * node), most);
      most = (end - 2) | 0;
      store32(w, PATH_A + 4 * i, (at + start) >>> 0);
      store32(w, PATH_A + PATH_ENDS + 4 * i, (at + end) >>> 0);
      store32(w, PATH_A + PATH_DISTANCES + 4 * i, load32(w, DISTANCES + 4 * node));
      i = (i - bitOf(start <= most)) & 4095;
    }
  }
  return i + 1;
}

/** How many matches have the distance of one of the three before */
export function repeatedDistances(d: D, w: Uint8Array, count: Node): u32 {
  requires(w.length >= WORK);
  let total = all(d, 0);
  for (let i = FIRST_NODE; i < (count & ~7); i += 8) {
    const isLike = (back: Int<1, 3>): u32x8 => eq(words(d, w, DISTANCES + 4 * i), words(d, w, DISTANCES + 4 * (i - back)));
    total = sub(total, or(or(isLike(1), isLike(2)), isLike(3)));
  }
  return sum(total);
}

const BIAS = 1024;

/** Takes one match after the other, unless little is left of it, or the next ones have most of it. The index after the last */
export function cover(
  d: D,
  w: Uint8Array,
  at: Position,
  available: int,
  count: Node,
  lowest: int,
  limit: u16,
  literalCost: i32,
  path: Path,
  to: Step,
): Step {
  "use noinline";
  requires(w.length >= WORK);
  for (let i = 0; i < 128; i += 32) {
    store(w, STARTS + 2 * count + i, splat8(d, 0));
    store(w, ENDS + 2 * count + i, splat8(d, 0xf0));
    store(w, DISTANCES + 4 * count + 2 * i, splat8(d, 0));
    store(w, DISTANCES + 4 * count + 2 * i + 32, splat8(d, 0));
  }
  const perBit = all16(d, Math.trunc(1150 / Math.max(literalCost, 2))),
    fixed = all16(d, 6 - 127),
    least = all16(d, 2);
  const prepare = (i: Int<0, 8300>): void => {
    "use inline";
    const low = words(d, w, DISTANCES + 4 * i),
      high = words(d, w, DISTANCES + 4 * i + 32);
    const exponents = narrowed(shrSigned(floatBits(low), 23), shrSigned(floatBits(high), 23));
    const own = maxSigned16(shrSigned(mul(add(exponents, fixed), perBit), 8), least);
    const whole = halves(d, w, ENDS + 2 * i);
    const end = minSigned16(whole, all16(d, limit));
    const start = maxSigned16(halves(d, w, STARTS + 2 * i), narrowed(sub(low, all(d, available)), sub(high, all(d, available))));
    let last = subSaturatedSigned16(end, own);
    for (const next of [2, 4] as const) {
      const further = sub(sub(halves(d, w, ENDS + 2 * i + next), whole), all16(d, 1));
      const begin = sub(halves(d, w, STARTS + 2 * i + next), minSigned16(further, own));
      last = minSigned16(last, add(begin, shr(shrSigned(further, 15), 2)));
    }
    store(w, FIRST + 2 * i, and(gtSigned(last, start), add(last, all16(d, BIAS))));
    store(w, PREVIOUS + 2 * i, add(end, all16(d, BIAS)));
    store(w, STARTS + 2 * i, start);
  };
  prepare(FIRST_NODE);
  let covered: u16 = Math.max(lowest + BIAS, 0);
  let out = to;
  for (let i = FIRST_NODE; i < count; i += 16) {
    prepare(i + 16);
    let both = 0;
    for (const half of [0, 8] as const) {
      for (const entry of [0, 2, 4, 6, 8, 10, 12, 14] as const) {
        const isTaken = covered < load16(w, FIRST + 2 * (i + half) + entry);
        const end = load16(w, PREVIOUS + 2 * (i + half) + entry);
        covered = isTaken ? end : covered;
        both = 2 * both + bitOf(isTaken);
      }
    }
    for (const half of [0, 8] as const) {
      const taken = both >> (8 - half);
      const order = orderOf(d, w, SET_BITS_REVERSED, taken & 255);
      const put = (some: u32x8, offset: u16): void => store(w, path + offset + 4 * out, permute32(d, some, order));
      put(add(widenedSigned(d, w, STARTS + 2 * (i + half)), all(d, at)), 0);
      put(add(widenedSigned(d, w, PREVIOUS + 2 * (i + half)), all(d, at - BIAS)), PATH_ENDS);
      put(words(d, w, DISTANCES + 4 * (i + half)), PATH_DISTANCES);
      out = (out + onesOfEight(taken & 255)) & 4095;
    }
  }
  return out;
}

/** Drops the matches that the next one has as well, except for the first. Where the result ends */
export function absorb(d: D, w: Uint8Array, bytes: Uint8Array, origin: Position, path: Path, from: Step, to: Step): Step {
  "use noinline";
  requires(w.length >= WORK);
  let last = from;
  for (let i = from + 1; i < to; i++) {
    const distance = load32(w, path + PATH_DISTANCES + 4 * i);
    let start: int = load32(w, path + 4 * i);
    const least = Math.max(load32(w, path + PATH_ENDS + 4 * from), origin + distance + 32);
    for (let back = 32; back === 32 && start >= least; start -= back)
      back = Math.clz32(~equal(d, bytes, start - 32, start - 32 - distance));
    while (last > from && Math.max(load32(w, path + 4 * last), load32(w, path + PATH_ENDS + 4 * last - 4)) + 2 >= start) last--;
    last++;
    store32(w, path + 4 * last, start);
    store32(w, path + PATH_ENDS + 4 * last, load32(w, path + PATH_ENDS + 4 * i));
    store32(w, path + PATH_DISTANCES + 4 * last, distance);
  }
  return last + 1;
}
