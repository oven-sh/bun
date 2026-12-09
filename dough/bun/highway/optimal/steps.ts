"use dough";
// Copies that lead from one offset to another
import { add, and, as32, as8, at128, bitOf, check, choose, either, equalBits, evenBlocks, gtSigned, high, int, lane, load } from "dough";
import { load32, load64, low, minSigned32, or, pick32, repeat, requires, slide, splat32, store, store32, sub, u32x4 } from "dough";
import { all, four, iota, lowest, signed32, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { AFTER_COPY, BARRED, BEST, BIT, BY_LENGTH, CODES, COPY_CODES, COSTS, DISTANCES, INSERT_CODES, LONG, MATCHES } from "./layout.ts";
import { PARTS, RUN_COUNT, RUNS, SPAN, SPOTS, STEP, STEPS, TABULATED, WORK } from "./layout.ts";
import type { Offset, Paths } from "./layout.ts";
import { bitsFor, byCode, countOf, priced, symbolFor } from "./model.ts";

export type Row = Int<0, 31>;
export type Symbol = Int<0, 127>;
const MAX_GAP = 4;

export function insertCode(w: Uint8Array, length: u32): Row {
  "use inline";
  requires(w.length >= WORK);
  if (length < 130) return w[INSERT_CODES + length] & 31;
  return length < 2114 ? (41 - Math.clz32(length - 66)) & 31 : length < 6210 ? 21 : length < 22594 ? 22 : 23;
}

export function copyCode(w: Uint8Array, length: u32): Int<0, 23> {
  "use inline";
  requires(w.length >= WORK);
  return Math.min(length < 134 ? w[COPY_CODES + length] : length < 2118 ? 43 - Math.clz32(length - 70) : 23, 23);
}

/** A bit for each of the 32 bytes from `position` on that is the same as `distance` before. None if there are not so many. */
export function sameAt(d: D, ring: Uint8Array, mask: u32, position: int, distance: u32): u32 {
  "use inline";
  const a = (position & mask) >>> 0,
    b = ((position - distance) & mask) >>> 0;
  if (a + 32 > ring.length || b + 32 > ring.length) return 0;
  return int(equalBits(load(d, ring, a), load(d, ring, b)) & 0xffffffffn);
}

/** Up to `max`, if `known` bytes match */
export function matchLength(d: D, ring: Uint8Array, mask: u32, position: int, distance: u32, known: u32, max: u32): u32 {
  "use inline";
  let length = known;
  while (length < max) {
    const same = lowest(~sameAt(d, ring, mask, position + length, distance) >>> 0);
    length = (length + same) >>> 0;
    if (same !== SPAN) break;
  }
  return Math.min(length, max);
}

export function lastDistances(d: D, w: Uint8Array, cost: i32): u32x4 {
  "use inline";
  requires(w.length >= WORK);
  return four(d, w, STEPS + 32 * (cost & STEP));
}

export function pushed(d: D, last: u32x4, distance: u32): u32x4 {
  "use inline";
  return as32(slide(as8(splat32(at128(d), distance)), as8(last), 12));
}

export function pushedIf(d: D, isNew: boolean, last: u32x4, distance: u32): u32x4 {
  "use inline";
  return choose(splat32(at128(d), (0 - bitOf(isNew)) >>> 0), pushed(d, last, distance), last);
}

/** The cost of the run with the number of the step */
export function addStep(p: Paths, w: Uint8Array, last: u32x4, cost: i32, length: u32, offset: Offset, word: u32): i32 {
  "use inline";
  requires(w.length >= WORK);
  const index = p.stepCount & STEP;
  p.stepCount = (p.stepCount + 1) & 0xffff;
  store(w, STEPS + 32 * index, last);
  store32(w, STEPS + 32 * index + 16, length);
  store32(w, STEPS + 32 * index + 20, cost >>> 0);
  store32(w, STEPS + 32 * index + 24, offset);
  store32(w, STEPS + 32 * index + 28, word);
  return (cost & ~STEP) | index;
}

export function reach(p: Paths, end: Offset): void {
  "use inline";
  p.far = Math.max(p.far, end);
  p.furthest = Math.max(p.furthest, end);
}

export function lengthAt(w: Uint8Array, offset: u32): u32 {
  "use inline";
  requires(w.length >= WORK);
  return load32(w, BEST + 8 * (offset & 63));
}

/** Without what it is likely to cost that there are so many literals */
export function costAt(w: Uint8Array, offset: u32): i32 {
  "use inline";
  requires(w.length >= WORK);
  return (load32(w, BEST + 8 * (offset & 63) + 4) - load32(w, RUNS + 4 * Math.min(lengthAt(w, offset), RUN_COUNT - 1))) | 0;
}

export function byLength(w: Uint8Array, row: Row, length: u32): i32 {
  "use inline";
  requires(w.length >= WORK);
  return signed32(w, BY_LENGTH + 512 * row + 4 * Math.min(length, TABULATED));
}

export function byContext(w: Uint8Array, symbol: Symbol, context: Int<0, 3>): i32 {
  "use inline";
  requires(w.length >= WORK);
  return signed32(w, DISTANCES + 16 * symbol + 4 * context);
}

export function lower(w: Uint8Array, offset: u32, cost: i32): void {
  "use inline";
  requires(w.length >= WORK);
  const at = COSTS + 4 * (offset & (SPOTS - 1));
  store32(w, at, Math.min(cost, signed32(w, at)) >>> 0);
}

export function noteLong(p: Paths, end: u32, cost: i32): void {
  if (end < p.longEnd || (end === p.longEnd && cost > p.longCost)) return;
  p.longEnd = end;
  p.longCost = cost;
}

/** The byte with its context above it */
export function tagged(w: Uint8Array, secondLast: u8, last: u8, byte: u8): Int<0, 16383> {
  "use inline";
  requires(w.length >= WORK);
  return (((load32(w, PARTS + 4 * secondLast) >>> 16) | load32(w, PARTS + 4 * last)) & 0x3f00) | byte;
}

/** With the same distance after a few literals */
function resume(d: D, p: Paths, w: Uint8Array, ring: Uint8Array, soFar: i32, from: Offset, distance: u32, found: u32): void {
  "use noinline";
  requires(w.length >= WORK);
  const limit = from + LONG,
    mask = p.mask;
  let cost = soFar,
    end = from,
    same = found;
  for (let round = 0; round < 4; round++) {
    const gap = lowest((same & (same >>> 1)) >>> 0);
    if (gap < 1 || gap > MAX_GAP) return;
    const start = (end + gap) & 0xffff,
      position = p.base + end;
    const left = Math.max(Math.min(p.end - position, limit - end) - gap, 0) & 0xffff;
    let length: u32 = Math.min(lowest(~(same >>> gap) >>> 0), left);
    if (length + gap === SPAN) length = matchLength(d, ring, mask, position + gap, distance, length, left);
    if (length < 2) return;
    const at = ((position - 2) & mask) >>> 0;
    check(at + 6 <= ring.length);
    const count = (i: Int<0, 3>): u32 => countOf(w, tagged(w, ring[at + i], ring[at + i + 1], ring[at + i + 2]));
    const each = low(priced(d, repeat(d, u32x4(count(0), count(1), count(2), count(3)))));
    const literals = and(each, gtSigned(splat32(at128(d), gap), u32x4(0, 1, 2, 3)));
    const two = add(literals, pick32(literals, 2, 3, 0, 1));
    cost = (cost + lane(two, 0) + lane(two, 1) + byLength(w, CODES + gap, length)) | 0;
    end = (start + length) & 0xffff;
    const spot = COSTS + 4 * (end & (SPOTS - 1));
    const old = signed32(w, spot);
    const isKnown = load32(w, STEPS + 32 * (old & STEP)) === distance;
    if ((cost | STEP) >= ((old + (isKnown ? 0 : 6 * BIT)) | 0)) return;
    cost = addStep(p, w, lastDistances(d, w, cost), cost, gap, start, 0);
    store32(w, spot, Math.min(cost, old) >>> 0);
    p.furthest = Math.max(p.furthest, end);
    same = sameAt(d, ring, mask, p.base + end, distance);
  }
}

function tryLongCopy(
  d: D,
  p: Paths,
  w: Uint8Array,
  ring: Uint8Array,
  base: i32,
  row: Row,
  symbol: Symbol,
  start: Offset,
  end: Offset,
  distance: u32,
): void {
  "use noinline";
  requires(w.length >= WORK);
  const position = p.base + start;
  const length = matchLength(d, ring, p.mask, position, distance, (end - start) >>> 0, (p.end - position) >>> 0);
  const cost = (base + byCode(w, row, copyCode(w, length)) + byContext(w, symbol, 3)) | 0;
  if (length > LONG) return noteLong(p, (start + length) >>> 0, cost);
  check(end >= 15 && end < SPOTS + 16);
  for (const at of [COSTS + 4 * end - 60, COSTS + 4 * end - 28] as const) store(w, at, minSigned32(words(d, w, at), all(d, cost)));
  reach(p, end);
  resume(d, p, w, ring, cost, end, distance, sameAt(d, ring, p.mask, p.base + end, distance));
}

/** `base` has all but the cost of the symbols. */
export function tryCopy(
  d: D,
  p: Paths,
  w: Uint8Array,
  ring: Uint8Array,
  base: i32,
  row: Row,
  symbol: Symbol,
  start: Offset,
  end: Offset,
  distance: u32,
): void {
  "use inline";
  requires(w.length >= WORK);
  const length = (end - start) >>> 0;
  if (length >= TABULATED) return tryLongCopy(d, p, w, ring, base, row, symbol, start, end, distance);
  const skipped = Math.max(length - 17, 0);
  const costs = COSTS + 4 * ((start + skipped + 2) & (SPOTS - 1)),
    added = BY_LENGTH + 512 * row + 4 * (skipped + 2),
    barred = BARRED + 4 * ((33 + skipped - length) & 31);
  const bases = add(repeat(d, four(d, w, DISTANCES + 16 * symbol)), all(d, base));
  const last = pick32(bases, 3, 3, 3, 3);
  const first = add(last, and(sub(evenBlocks(bases, last), last), all(d, (skipped - 1) >> 31)));
  const some = minSigned32(words(d, w, costs), or(add(first, words(d, w, added)), words(d, w, barred))),
    more = minSigned32(words(d, w, costs + 32), or(add(last, words(d, w, added + 32)), words(d, w, barred + 32)));
  store(w, costs, some);
  store(w, costs + 32, more);
  reach(p, end);
  const same = sameAt(d, ring, p.mask, p.base + end, distance);
  if ((same & (same >>> 1) & ((2 << MAX_GAP) - 2)) === 0) return;
  const cost = base + byLength(w, row, length) + byContext(w, symbol, Math.min((length - 2) >>> 0, 3));
  resume(d, p, w, ring, cost | 0, end, distance, same);
}

/** From where it starts, or after a copy that ends a little before `offset` */
export function tryMatch(d: D, p: Paths, w: Uint8Array, ring: Uint8Array, offset: Int<0, 4095>, which: Int<0, 3>): void {
  "use inline";
  requires(w.length >= WORK);
  const at = MATCHES + 32 * (offset & 63) + 8 * which;
  const end = ((signed32(w, at + 4) >> 7) + 1 + p.blockStart - p.base) & 0xffff,
    distance = (0 - int((load64(w, at) >> 9n) & 0xffffffffn)) & 0x3fffffff;
  const earliest = Math.max(end - (load32(w, at) & 511), p.origin, offset - SPAN);
  const after = AFTER_COPY + 4 * Math.max(TABULATED - ((end - offset) >>> 0), 0),
    barred = BARRED + 4 * (9 + Math.min((offset - earliest) >>> 0, 7));
  const sums = add(words(d, w, COSTS + 4 * ((offset - 7) & (SPOTS - 1))), words(d, w, after));
  const eight = or(or(and(sums, all(d, -8)), iota(d, 0)), words(d, w, barred));
  const some = minSigned32(low(eight), high(eight));
  const two = minSigned32(some, pick32(some, 2, 3, 0, 1));
  const cheapest = lane(minSigned32(two, pick32(two, 1, 0, 3, 2)), 0) | 0;
  const cut = (offset - 7 + (cheapest & 7)) & (SPOTS - 1),
    runCost = costAt(w, earliest),
    runLength = lengthAt(w, earliest);
  const runRow = insertCode(w, runLength);
  const isCut = cheapest < ((runCost + byLength(w, runRow, (end - earliest) >>> 0)) | 0);
  const cost = either(isCut, load32(w, COSTS + 4 * cut), runCost >>> 0) | 0,
    start = either(isCut, cut, earliest) & 0xffff,
    bits = bitsFor(distance);
  const base = addStep(p, w, pushed(d, lastDistances(d, w, cost), distance), cost, either(isCut, 0, runLength), start, 0) + bits * BIT;
  tryCopy(d, p, w, ring, base | 0, either(isCut, 0, runRow) & 31, symbolFor(distance, bits), start, end, distance);
}
