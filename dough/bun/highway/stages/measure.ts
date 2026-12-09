"use dough";
// What the tables have turned up is measured, and a cover is chosen from it.
import {
  add,
  and,
  andNot,
  as16,
  as32,
  bitOf,
  check,
  choose,
  clz64,
  ctz64,
  either,
  eq,
  equalBits,
  gtSigned,
  int,
  isInside,
  load,
} from "dough";
import {
  load16,
  load32,
  max16,
  maxSigned32,
  min16,
  minSigned32,
  mul,
  or,
  rotl32,
  rotl64,
  shl,
  shr,
  store,
  store16,
  store32,
  sub,
} from "dough";
import { subSaturated16, u64, wrapU64, xor } from "dough";
import { all, ALL, bitsOfMask, halves, lowest, onesOfEight, sum, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { clearEight, extend, logs, pair, same } from "./common.ts";
import { BACK_SHORT, CHOSEN_OFFSETS, CHOSEN_SPANS, DISTANCES, ENTRY, MATCH_MIN, NEAR, OFFSETS, ORIGIN, POSITIONS, put } from "./layout.ts";
import { setBits, SPANS, WORK } from "./layout.ts";
import type { Count, Entry, Far, Position, Stages } from "./layout.ts";

/** Leaves the positions with a new candidate. In place of the offset is where in the input to compare from, which is `back` before it. */
function filter<B extends Exact<Int<8, 16>>>(d: D, c: Stages, count: Count, back: B): Count {
  "use noinline";
  const w = c.w;
  check(w.length >= WORK);
  clearEight(d, w, DISTANCES + 4 * count);
  store32(w, DISTANCES - 4, 0);
  const least = all(d, c.isAtEdge ? -back : 0),
    farthest = all(d, -c.maxDistance),
    shift = all(d, c.base - back);
  let to: Entry = 0;
  for (let at = 0; at < 4 * count; at += 32) {
    const entries = words(d, w, POSITIONS + at),
      distances = words(d, w, DISTANCES + at);
    let positions = entries,
      isKnown = eq(distances, words(d, w, DISTANCES + at - 4));
    if (back === BACK_SHORT) {
      positions = and(entries, all(d, 0xffff));
      isKnown = and(isKnown, eq(entries, positions));
    }
    const sources = add(add(positions, shift), distances);
    const mask = bitsOfMask(andNot(distances, or(or(gtSigned(farthest, distances), gtSigned(least, sources)), isKnown)));
    const kept = setBits(d, w, mask);
    put(d, w, POSITIONS + to, kept, entries);
    put(d, w, OFFSETS + to, kept, sources);
    to = (to + 4 * onesOfEight(mask)) & ENTRY;
  }
  return to >> 2;
}

function sameAround<B extends Exact<Int<8, 16>>>(d: D, bytes: Uint8Array, a: int, b: int, back: B): u64 {
  "use inline";
  check(isInside(a, bytes.length - 31) && isInside(b, bytes.length - 31));
  const low = equalBits(load(d, bytes, a), load(d, bytes, b));
  return back === BACK_SHORT ? low : low | wrapU64(equalBits(load(d, bytes, a + 32), load(d, bytes, b + 32)) << 32n);
}

/** With nothing the same outside of the input. `from` and `source` are in the input, if they are. */
function sameAtEdge<B extends Exact<Int<8, 16>>>(d: D, bytes: Uint8Array, base: Position, position: u16, source: i32, back: B): u64 {
  "use cold";
  const from = base + position - back;
  const offset = from - source,
    last = bytes.length - 4 * back;
  if (offset <= last) {
    const later = Math.max(from, offset),
      earlier = Math.min(from, last);
    const at = Math.min(later, last);
    return wrapU64(sameAround(d, bytes, at, at - offset, back) << u64((later - from) & 63)) >> u64((from - earlier) & 63);
  }
  let found = 0n;
  for (let at = Math.max(from, offset); at < Math.min(from, last) + 4 * back; at++)
    if (bytes[at] === bytes[at - offset]) found |= wrapU64(1n << u64((at - from) & 63));
  return found;
}

/** Lists in place of the spans how many bytes are the same before and from each position. */
function compare<B extends Exact<Int<8, 16>>, E extends Exact<boolean>>(d: D, c: Stages, count: Count, back: B, isAtEdge: E): void {
  "use noinline";
  const { w, near, bytes } = c,
    highest = c.limit - 3 * back;
  check(w.length >= WORK && near.length >= NEAR);
  const note = (at: Far, found: u64): void => {
    "use inline";
    if (back === BACK_SHORT) {
      const differ = rotl32(~int(found & 0xffffffffn) >>> 0, 24);
      store16(w, SPANS + at, Math.clz32(differ));
      store16(w, SPANS + at + 2, lowest(differ));
    } else {
      const differ = rotl64(found ^ ALL, 48);
      store16(w, SPANS + at, clz64(differ));
      store16(w, SPANS + at + 2, ctz64(differ));
    }
  };
  if (bytes.length < 4 * back) {
    for (let at = 0; at < 4 * count; at += 4)
      note(at, sameAtEdge(d, bytes, c.base, load16(w, POSITIONS + at), load32(w, OFFSETS + at) | 0, back));
    return;
  }
  const one = (at: Far): void => {
    "use inline";
    const position = load16(w, POSITIONS + at),
      source = load32(w, OFFSETS + at);
    let found: u64;
    if (!isInside(source, bytes.length - (4 * back - 1)) || (isAtEdge && position > highest))
      found = sameAtEdge(d, bytes, c.base, position, source | 0, back);
    else {
      found = equalBits(load(d, near, ORIGIN + position - back), load(d, bytes, source));
      if (back !== BACK_SHORT)
        found |= wrapU64(equalBits(load(d, near, ORIGIN + position - back + 32), load(d, bytes, source + 32)) << 32n);
    }
    note(at, found);
  };
  const end = 4 * (count & ~1);
  for (let at = 0; at < end; at += 8) {
    one(at);
    one(at + 4);
  }
  if ((count & 1) !== 0) one(end);
}

/** Makes spans and offsets what they are called. One new span at most ends more than 48 bytes behind the chunk. */
function span<B extends Exact<Int<8, 16>>>(d: D, c: Stages, count: Count, back: B): void {
  "use noinline";
  const w = c.w,
    most = pair(d, back, 3 * back),
    shift = all(d, c.base - back),
    limit = c.longest,
    far = c.end + 48,
    end = 4 * count;
  check(w.length >= WORK);
  for (const i of [0, 32, 64] as const) {
    clearEight(d, w, POSITIONS + end + i);
    store(w, OFFSETS + end + i, shift);
    clearEight(d, w, SPANS + end + i);
  }
  let covered: u16 = 0;
  for (let group = 0; group < end; group += 256) {
    let goOn = 0n;
    for (let at = group; at < group + 256 && at < end; at += 32) {
      const entries = words(d, w, POSITIONS + at);
      const positions = back === BACK_SHORT ? and(entries, all(d, 0xffff)) : entries;
      const lens = min16(halves(d, w, SPANS + at), most);
      let spans = add(as16(or(positions, shl(entries, 16))), mul(lens, pair(d, 0xffff, 1))),
        goesOn = as32(eq(lens, most));
      if (back === BACK_SHORT) {
        spans = max16(spans, as16(xor(entries, positions)));
        goesOn = and(goesOn, eq(entries, positions));
      }
      store(w, SPANS + at, spans);
      store(w, OFFSETS + at, sub(add(positions, shift), words(d, w, OFFSETS + at)));
      goOn |= wrapU64(u64(bitsOfMask(goesOn)) << u64(((at - group) >> 2) & 63));
    }
    for (; goOn !== 0n && covered <= far; goOn &= goOn - 1n) {
      const entry = group + 4 * (ctz64(goOn) & 63);
      // No byte is compared again and again.
      const known = load16(w, SPANS + entry + 2);
      const start = either(known < covered, covered, load16(w, SPANS + entry));
      covered = extend(d, c, Math.max(known, covered), load32(w, OFFSETS + entry), limit);
      store32(w, SPANS + entry, (start | (covered << 16)) >>> 0);
    }
  }
}

export function measure<B extends Exact<Int<8, 16>>>(d: D, c: Stages, tried: Count, back: B): Count {
  const count = filter(d, c, tried, back);
  if (c.isAtEdge) compare(d, c, count, back, true);
  else compare(d, c, count, back, false);
  span(d, c, count, back);
  return count;
}

const LIMITS = POSITIONS;
const ENDS = DISTANCES;

/** Each of the chosen matches ends at least `MATCH_MIN` behind its start, the one before, and `from`. */
export function cover<F extends Exact<boolean>>(d: D, c: Stages, perBit: u16, from: u32, count: Count, isFinal: F): Count {
  "use noinline";
  const w = c.w,
    factor = pair(d, perBit, 0);
  check(w.length >= WORK);
  const prepare = (at: Far): void => {
    "use inline";
    const spans = words(d, w, SPANS + at);
    const ends = shr(spans, 16);
    // A match has to cover more than `len` bytes, and more than `own` that no later one does.
    let len = all(d, 7),
      own = all(d, 5);
    if (isFinal) {
      own = as32(shr(mul(as16(add(logs(d, or(words(d, w, OFFSETS + at), all(d, 1))), all(d, 5))), factor), 8));
      len = maxSigned32(own, all(d, MATCH_MIN - 1));
    }
    let limits = sub(ends, len);
    const lookAt = (next: Int<4, 12>): void => {
      "use inline";
      const later = words(d, w, SPANS + at + next);
      const end = shr(later, 16);
      const further = sub(end, add(ends, all(d, 1)));
      limits = choose(gtSigned(end, ends), minSigned32(limits, sub(and(later, all(d, 0xffff)), minSigned32(further, own))), limits);
    };
    lookAt(4);
    lookAt(8);
    if (isFinal) lookAt(12);
    store(w, LIMITS + at, and(limits, gtSigned(limits, and(spans, all(d, 0xffff)))));
    store(w, ENDS + at, ends);
  };
  let to: Entry = 0,
    covered = from;
  // In place of the ends is how much was covered before.
  const keep = (at: Far): void => {
    "use inline";
    const mask = bitsOfMask(gtSigned(words(d, w, LIMITS + at), words(d, w, ENDS + at)));
    const kept = setBits(d, w, mask);
    put(d, w, CHOSEN_SPANS + to, kept, words(d, w, SPANS + at));
    put(d, w, CHOSEN_OFFSETS + to, kept, words(d, w, OFFSETS + at));
    to = (to + 4 * onesOfEight(mask)) & ENTRY;
  };
  const end = (4 * count + 31) & ~31;
  prepare(0);
  for (let at = 0; at < end; at += 32) {
    prepare(at + 32);
    for (const i of [0, 4, 8, 12, 16, 20, 24, 28] as const) {
      const further = load32(w, ENDS + at + i);
      store32(w, ENDS + at + i, covered);
      covered = either(covered < load32(w, LIMITS + at + i), further, covered);
    }
    // What has just been stored in pieces cannot be loaded at once.
    if (at >= 64) keep(at - 64);
  }
  if (end >= 64) keep(end - 64);
  if (end >= 32) keep(end - 32);
  return to >> 2;
}

/** Extends the first of the chosen matches backwards. How far before the origin it gets */
export function startSooner(d: D, c: Stages, least: Position): Position {
  const { w, bytes, base } = c;
  const offset = load32(w, CHOSEN_OFFSETS);
  const first = Math.max(least, offset);
  let at = base + load16(w, CHOSEN_SPANS);
  while (at - first >= 32 && same(load(d, bytes, at - 32), load(d, bytes, at - 32 - offset)) === 0xffffffff) at -= 32;
  while (at > first && bytes[at - 1] === bytes[at - 1 - offset]) at--;
  store16(w, CHOSEN_SPANS, Math.max(at, base) - base);
  return base - Math.min(at, base);
}

/** How many bytes from `from` on the chosen matches leave open */
export function openLen(d: D, c: Stages, from: u32, count: Count): u32 {
  const w = c.w;
  check(w.length >= WORK);
  store32(w, CHOSEN_SPANS - 4, (from << 16) >>> 0);
  store32(w, CHOSEN_SPANS + 4 * count, c.end);
  clearEight(d, w, CHOSEN_SPANS + 4 * count + 4);
  let sums = all(d, 0);
  for (let at = 0; at <= 4 * count; at += 32) {
    const before = or(shr(words(d, w, CHOSEN_SPANS + at - 4), 16), all(d, 0xffff0000));
    sums = add(sums, as32(subSaturated16(halves(d, w, CHOSEN_SPANS + at), as16(before))));
  }
  return sum(sums);
}
