"use dough";
// Looks only at the positions that stand out
import { add, addSaturatedSigned, and, andNot, bitOf, blocksBefore, check, clz64, ctz64, eq, gtSigned, int, isInside, join } from "dough";
import { load, load16, load32, load64, minSigned16, minSigned32, minSigned8, mulAdd16, mulAdd8, opaque, or, permute32, repeat } from "dough";
import { requires, rotl32, rotl64, slide, splat8, store, store16, store32, sub, u64, u8x16, widenHighSigned16 } from "dough";
import { widenLowSigned16, wrapU64 } from "dough";
import { ALL, all, all16, bitsOfMask, bitsOfMask16, equalTwice, halves, matchEnd, narrowed, onesOfEight, signed16 } from "../lanes.ts";
import { words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { equalNearby, nearby, orderOf } from "./index.ts";
import { IN_FRONT, NEARBY } from "./layout.ts";
import { CHUNK, DISTANCES, ENDS, FIRST_NODE, HERE, PICKS, SET_BITS, STARTS, STEPS, THERE, WORK } from "./layout.ts";
import type { Length, Node, Position, Step } from "./layout.ts";
import type { Quick } from "./state.ts";

const BACK = 16;
const AHEAD = 48;
const FIRST_PICK = PICKS + 4 * FIRST_NODE;
const FIRST_STEP = STEPS + 4 * FIRST_NODE;

/** Lists the positions to which the step from the byte before is the largest among the neighbors. */
function pickWithin<R extends Exact<Int<1, 7>>>(
  d: D,
  w: Uint8Array,
  bytes: Uint8Array,
  chunk: Position,
  base: u32,
  length: Length,
  radius: R,
): Step {
  "use noinline";
  requires(w.length >= WORK);
  const near = bytes.subarray(chunk - radius - 1);
  check(length + 66 <= near.length);
  const nearTies = repeat(d, u8x16(1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)),
    farTies = repeat(d, u8x16(1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0));
  const some = u8x16(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16);
  const numbers = join(d, some, add(some, u8x16(16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16)));
  let first = sub(load(d, near, 0), load(d, near, 1));
  let before = all(d, base - 1);
  let waiting = all(d, 0),
    signs = waiting,
    pending = waiting,
    order = waiting;
  let kept: Int<0, 15> = 0,
    to: Step = 0;
  // In later steps, or the CPU would fill up with instructions that wait.
  const take = (negative: u32x8): void => {
    "use inline";
    store(w, FIRST_PICK + 4 * to, permute32(d, pending, order));
    to = (to + kept) & 4095;
    const bits = bitsOfMask(signs);
    pending = waiting;
    order = orderOf(d, w, SET_BITS, bits);
    kept = onesOfEight(bits);
    waiting = sub(before, negative);
    signs = negative;
  };
  for (let at = 0; at < length; at += 32) {
    const next = sub(load(d, near, at + 32), load(d, near, at + 33));
    const after = blocksBefore(first, next);
    const one = slide(first, after, 1),
      two = slide(first, after, 2);
    let middle = one,
      left = addSaturatedSigned(first, nearTies),
      right = two;
    if (radius === 2) {
      middle = two;
      left = minSigned8(addSaturatedSigned(one, nearTies), addSaturatedSigned(first, farTies));
      right = minSigned8(slide(first, after, 3), slide(first, after, 4));
    }
    if (radius === 3) {
      middle = slide(first, after, 3);
      left = minSigned8(addSaturatedSigned(two, nearTies), addSaturatedSigned(minSigned8(first, one), farTies));
      right = minSigned8(minSigned8(slide(first, after, 4), slide(first, after, 5)), slide(first, after, 6));
    }
    if (radius === 7) {
      const least = (a: u8x32, b: u8x32, c: u8x32): u8x32 => minSigned8(minSigned8(a, b), c);
      const far = minSigned8(least(first, one, two), least(slide(first, after, 3), slide(first, after, 4), slide(first, after, 5)));
      const some = least(slide(first, after, 8), slide(first, after, 9), slide(first, after, 10));
      middle = slide(first, after, 7);
      left = minSigned8(addSaturatedSigned(slide(first, after, 6), nearTies), addSaturatedSigned(far, farTies));
      right = least(some, least(slide(first, after, 11), slide(first, after, 12), slide(first, after, 13)), slide(first, after, 14));
    }
    first = next;
    const pairs = mulAdd8(numbers, andNot(gtSigned(left, middle), gtSigned(middle, right)));
    if (radius >= 3) take(mulAdd16(pairs, all16(d, 1)));
    else {
      take(widenLowSigned16(pairs));
      take(widenHighSigned16(pairs));
    }
    before = add(before, all(d, 32));
  }
  take(all(d, 0));
  take(all(d, 0));
  while (to !== 0 && (load32(w, FIRST_PICK + 4 * to - 4) - base) >>> 0 >= length) to--;
  return to;
}

export function pick(d: D, w: Uint8Array, bytes: Uint8Array, chunk: Position, base: u32, length: Length, radius: int): Step {
  requires(w.length >= WORK);
  if (radius === 7) return pickWithin(d, w, bytes, chunk, base, length, 7);
  if (radius === 1) return pickWithin(d, w, bytes, chunk, base, length, 1);
  return radius === 2 ? pickWithin(d, w, bytes, chunk, base, length, 2) : pickWithin(d, w, bytes, chunk, base, length, 3);
}

/** One in every `1 << bits`. At random, or a copy could be tried wherever the original was not. */
export function pickAny(w: Uint8Array, base: u32, length: Length, bits: Int<1, 16>): Step {
  requires(w.length >= WORK);
  for (let i = 0; i < length >> bits; i++) {
    const random = Math.imul(Math.imul(base + i, base + i), 0x9e3779b1) >>> 16;
    store32(w, FIRST_PICK + 4 * i, (base + (i << bits) + (random >>> (16 - bits))) >>> 0);
  }
  return length >> bits;
}

export function baseOf(q: Quick, at: usize): Position {
  return q.lowPositionOf(at) & 0x7fffffff;
}

/** Leaves nothing of the bytes after the first. */
export function factorFor(gram: u8): u64 {
  return wrapU64(0xcf1bbcdcb7a56463n << u64((64 - 8 * gram) & 63));
}

/** Adds the position to the hash, which may carry as far as into a spare slot. Finds the step to where the bytes came last. */
export function swap(
  d: D, w: Uint8Array, bytes: Uint8Array, chunk: Position, base: u32, table: Uint8Array, bits: u8, gram: u8, count: Step,
): void {
  requires(w.length >= WORK);
  if (chunk >= base && bits <= 16) swapFrom(d, w, bytes.subarray(chunk - base), 0, base, table, bits, gram, count, true);
  else swapFrom(d, w, bytes, chunk - base, base, table, bits, gram, count, false);
}

function swapFrom<S extends Exact<boolean>>(
  d: D, w: Uint8Array, bytes: Uint8Array, origin: Int<-4294967295, 2147483647>, base: u32, table: Uint8Array, bits: u8, gram: u8,
  count: Step, isUsual: S,
): void {
  "use noinline";
  requires(w.length >= WORK);
  const factor = factorFor(gram),
    shift = u64(((48 - bits) & 63) | (isUsual ? 32 : 0)),
    size = table.length,
    slots = Math.trunc(size / 4);
  const start = isUsual ? 0 : origin;
  check(bytes.length >= 8);
  const hash = (i: Int<0, 4200>): u64 => {
    "use inline";
    const position = load32(w, FIRST_PICK + 4 * i);
    check(isInside(start + position, bytes.length - 7));
    return opaque(wrapU64((wrapU64(load64(bytes, start + position) * factor) >> 16n) + u64(position)));
  };
  const one = (i: Int<0, 4200>, next: u64): void => {
    "use inline";
    const slot = int((next >> shift) & 0xffffffffn);
    check(slot < slots);
    const at = slot * 4,
      entry = int(next & 0xffffffffn);
    store32(w, FIRST_STEP + 4 * i, (load32(table, at) - entry) >>> 0);
    store32(table, at, entry);
  };
  store(w, FIRST_PICK + 4 * count, all(d, base));
  let next: [u64, u64, u64, u64] = [hash(0), hash(1), hash(2), hash(3)];
  let at = 0;
  for (; at < (count & ~3); at += 4) {
    next = next.map((x, i) => {
      one(at + i, x);
      return hash(at + i + 4);
    }) as [u64, u64, u64, u64];
  }
  if ((count & 3) > 0) one(at, next[0]);
  if ((count & 3) > 1) one(at + 1, next[1]);
  if ((count & 3) > 2) one(at + 2, next[2]);
}

/** Adds a step of one where another byte begins to repeat, first, so that `cover` prefers it. The new count */
export function tryRuns(d: D, w: Uint8Array, bytes: Uint8Array, chunk: Position, base: u32, count: Step): Step {
  "use noinline";
  requires(w.length >= WORK);
  w.copyWithin(HERE, FIRST_PICK, FIRST_PICK + 4 * count);
  w.copyWithin(THERE, FIRST_STEP, FIRST_STEP + 4 * count);
  let to: Step = 0;
  let last: u32 = 1;
  for (let i = 0; i < count; i++) {
    const here = load32(w, HERE + 4 * i);
    const four = load32(bytes, chunk + ((here - base) >>> 0));
    const isNew = bitOf(four === rotl32(four, 8)) & bitOf(four !== last) & bitOf(to - i + count < CHUNK / 2);
    last = isNew !== 0 ? four : last;
    store32(w, FIRST_PICK + 4 * to, (here + 1) >>> 0);
    store32(w, FIRST_STEP + 4 * to, 0xffffffff);
    store32(w, FIRST_PICK + 4 * (to + isNew), here);
    store32(w, FIRST_STEP + 4 * (to + isNew), load32(w, THERE + 4 * i));
    to = (to + isNew + 1) & 4095;
  }
  store(w, FIRST_PICK + 4 * to, all(d, base));
  return to;
}

/** Keeps those within reach, unless they just go on with the match before. */
export function filter(d: D, q: Quick, w: Uint8Array, at: Position, length: Length, base: u32, gram: u8, count: Step): Step {
  "use noinline";
  requires(w.length >= WORK);
  const reach = Math.min(at - BACK, (q.maxBackward - CHUNK - 32) >>> 0) | 0;
  store32(w, FIRST_PICK - 4, 0);
  store32(w, FIRST_STEP - 4, 0);
  store(w, FIRST_STEP + 4 * count, all(d, 0));
  let out: Step = 0;
  for (let i = 0; i < count; i += 8) {
    const picked = words(d, w, FIRST_PICK + 4 * i),
      step = words(d, w, FIRST_STEP + 4 * i);
    const position = minSigned32(sub(picked, all(d, base)), all(d, length));
    const source = add(position, step);
    const isApart = gtSigned(and(sub(picked, words(d, w, FIRST_PICK + 4 * i - 4)), all(d, 15)), all(d, gram));
    const isKnown = andNot(eq(step, words(d, w, FIRST_STEP + 4 * i - 4)), isApart);
    const good = bitsOfMask(andNot(step, or(isKnown, gtSigned(all(d, 0 - reach), source))));
    const order = orderOf(d, w, SET_BITS, good);
    store(w, HERE + 4 * out, permute32(d, position, order));
    store(w, THERE + 4 * out, permute32(d, source, order));
    out = (out + onesOfEight(good)) & 4095;
  }
  return out;
}

function compare(d: D, w: Uint8Array, bytes: Uint8Array, chunk: Position, count: Step): void {
  "use noinline";
  requires(w.length >= WORK);
  store(w, HERE + 4 * count, all(d, 0));
  store(w, THERE + 4 * count, all(d, 0));
  const near = nearby(w, bytes, chunk),
    origin = chunk - BACK;
  check(bytes.length >= 64 && near.length >= NEARBY);
  const differing = (i: Int<0, 4200>): u64 => {
    "use inline";
    const here = IN_FRONT - BACK + (load16(w, HERE + 4 * i) & 8191);
    const same = equalNearby(d, near, here, bytes, (origin + load32(w, THERE + 4 * i)) >>> 0);
    return opaque(rotl64(same ^ ALL, 64 - BACK));
  };
  let next: [u64, u64, u64, u64] = [differing(0), differing(1), differing(2), differing(3)];
  for (let first = 0; first < count; first += 4) {
    next = next.map((differs, j) => {
      store16(w, ENDS + 2 * (FIRST_NODE + first + j), ctz64(differs));
      store16(w, STARTS + 2 * (FIRST_NODE + first + j), clz64(differs));
      return differing(first + j + 4);
    }) as [u64, u64, u64, u64];
  }
}

/** Makes matches of them. The index after the last one */
export function measure(d: D, w: Uint8Array, bytes: Uint8Array, chunk: Position, count: Step, limit: u16): Node {
  "use noinline";
  requires(w.length >= WORK);
  compare(d, w, bytes, chunk, count);
  const starts = STARTS + 2 * FIRST_NODE,
    ends = ENDS + 2 * FIRST_NODE,
    distances = DISTANCES + 4 * FIRST_NODE;
  store(w, ends + 2 * count, splat8(d, 0));
  let covered = 0,
    last = 0;
  for (let first = 0; first < count; first += 64) {
    let goOn = 0n;
    for (let i = first; i < Math.min(first + 64, count); i += 16) {
      const low = words(d, w, HERE + 4 * i),
        high = words(d, w, HERE + 4 * i + 32);
      const position = narrowed(low, high),
        ahead = minSigned16(halves(d, w, ends + 2 * i), all16(d, AHEAD));
      store(w, distances + 4 * i, sub(low, words(d, w, THERE + 4 * i)));
      store(w, distances + 4 * i + 32, sub(high, words(d, w, THERE + 4 * i + 32)));
      store(w, starts + 2 * i, sub(position, minSigned16(halves(d, w, starts + 2 * i), all16(d, BACK))));
      store(w, ends + 2 * i, add(position, ahead));
      goOn |= wrapU64(u64(bitsOfMask16(eq(ahead, all16(d, AHEAD)))) << u64(i & 63));
    }
    for (; goOn !== 0n; goOn &= goOn - 1n) {
      const i = first + ctz64(goOn);
      const known = Math.min(signed16(w, ends + 2 * i) & 0xffff, limit);
      const distance = load32(w, distances + 4 * i);
      if (known <= covered && distance === last) continue;
      const differs = equalTwice(d, bytes, chunk + known, chunk + known - distance) ^ ALL;
      if (differs !== 0n) {
        store16(w, ends + 2 * i, (known + ctz64(differs)) & 0xffff);
        continue;
      }
      // No byte is compared again and again.
      if (known + 64 < covered) store16(w, starts + 2 * i, covered);
      last = distance;
      covered = (matchEnd(d, bytes, chunk + Math.max(known + 64, covered), distance, chunk + limit) - chunk) & 0xffff;
      store16(w, ends + 2 * i, covered);
    }
  }
  return FIRST_NODE + count;
}
