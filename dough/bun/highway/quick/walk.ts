"use dough";
// From the sources of positions to matches
import { add, and, andNot, as64, as8, at128, bitOf, check, choose, ctz64, eq, equalBits, floatBits, gtSigned, int, isInside } from "dough";
import { lane, load, load16, load32, load64, maxSigned32, packSigned16, popcount64, requires, shlEach32, shr, splat8, store } from "dough";
import { store16, store32, store64, sub, topBits, u64, wrapU64, xor } from "dough";
import { all, all16, bitsOfMask, equal, halves, iota, lowest, matchEnd, narrowedHalf, signed16, signed32 } from "../lanes.ts";
import { widened, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { appendSetBits, equalNearby, nearby } from "./index.ts";
import { DISTANCES, ENDS, EQUAL_BEFORE, FAR, FOUND, LIST, LOCAL, PROBES, REACHES, ROUNDS, SOURCES, STARTS, VALID, WORK } from "./layout.ts";
import { IN_FRONT, NEARBY } from "./layout.ts";
import type { Length, Node, Position } from "./layout.ts";
import type { Quick } from "./state.ts";

type Six<T> = [T, T, T, T, T, T];
type Walker = Int<0, 5>;
type Round = Int<0, 1023>;
const BOUNDS = LOCAL;
/** How many rounds it took to get there. Zero until then. */
const TAKEN = LOCAL + 16;

/** How many of 32 bytes come before one that is not zero */
function zeros(d: D, w: Uint8Array, at: u16): Int<0, 64> {
  "use inline";
  requires(w.length >= WORK);
  return ctz64(topBits(load(d, w, VALID + at)) | 0x100000000n);
}

/** How many of 16 ascending positions */
function below(d: D, w: Uint8Array, first: Int<0, 70000>, end: int): Int<0, 32> {
  "use inline";
  requires(w.length >= WORK);
  return popcount64(topBits(as8(gtSigned(all16(d, end), halves(d, w, STARTS + 2 * first))))) >> 1;
}

/** Prefers the favorite distance as long as it goes on matching here and there. */
function goOn(d: D, q: Quick, w: Uint8Array, bytes: Uint8Array, chunk: Position, from: u16, end: u16): void {
  "use noinline";
  requires(w.length >= WORK);
  const distance = q.favorite;
  let trust = Math.max(q.trust - 1, 0);
  const bits = shlEach32(d, all(d, 1), iota(d, 0));
  let same = u64(equal(d, bytes, chunk + from, chunk + from - distance));
  let carry = 0n;
  // Unless the tables have forgotten some of it, they know better.
  const isLost = (at: Int<0, 64>): u64 => equalBits(load(d, w, VALID + from + at), splat8(d, 0));
  let lost = isLost(7) | wrapU64(isLost(39) << 32n);
  for (let at = from; at < end; at += 32) {
    same |= wrapU64(u64(equal(d, bytes, chunk + at + 32, chunk + at + 32 - distance)) << 32n);
    let runs = same & (same >> 1n);
    runs &= runs >> 2n;
    runs &= runs >> 4n;
    trust = (runs & lost) !== 0n ? 8 : trust;
    if (runs === 0n || trust === 0) break;
    lost = 0n;
    // Adding the first bit of a run flips all of it.
    runs |= carry & same;
    runs = (wrapU64((runs ^ (runs & wrapU64(runs << 1n))) + same) ^ same) & same;
    carry = (runs >> 32n) & 1n;
    for (let i = at; i < at + 32; i += 8) {
      const ours = eq(and(all(d, int(runs & 255n)), bits), bits);
      store(w, SOURCES + 4 * i, choose(ours, iota(d, i - distance), words(d, w, SOURCES + 4 * i)));
      const half = narrowedHalf(ours);
      store64(w, VALID + i, load64(w, VALID + i) | lane(as64(packSigned16(half, half)), 0));
      runs >>= 8n;
    }
    same >>= 32n;
  }
  q.trust = trust;
}

/** For a long match, or none at all. Where it ends */
function goFar(
  d: D,
  q: Quick,
  w: Uint8Array,
  bytes: Uint8Array,
  chunk: Position,
  limit: u16,
  walker: Walker,
  round: Round,
  from: u16,
): u16 {
  "use noinline";
  requires(w.length >= WORK);
  const i = walker * ROUNDS + round;
  if (load16(w, TAKEN + 2 * walker) !== 0) return from + 1;
  const distance = from - signed32(w, FOUND + 4 * i);
  if (distance !== 0) {
    const end = Math.max(from + 1, matchEnd(d, bytes, chunk + from + 33, distance, chunk + limit) - chunk);
    if (distance > FAR && distance !== q.favorite) {
      q.favorite = distance;
      goOn(d, q, w, bytes, chunk, end, load16(w, BOUNDS + 2 * walker));
    }
    return end;
  }
  let at = from;
  while (zeros(d, w, at + 1) === 32) at += 32;
  store16(w, PROBES + 2 * i, at);
  store32(w, FOUND + 4 * i, at);
  store32(w, EQUAL_BEFORE + 4 * i, 0);
  return at + 1;
}

function setOut(w: Uint8Array, first: u16, end: u16): Six<u16> {
  "use inline";
  requires(w.length >= WORK);
  const bound = (walker: Int<0, 6>): u16 => first + Math.trunc((Math.max(end - first, 0) * walker) / 6);
  for (let i = 0; i < 6; i++) {
    store16(w, BOUNDS + 2 * i, bound(i + 1));
    store16(w, TAKEN + 2 * i, 0);
  }
  return [bound(0), bound(1), bound(2), bound(3), bound(4), bound(5)];
}

/** It keeps the others company. 1 if it has arrived just now */
function arrive(w: Uint8Array, walker: Walker, round: u16, end: u16): Int<0, 1> {
  "use cold";
  requires(w.length >= WORK);
  const taken = load16(w, TAKEN + 2 * walker);
  store16(w, TAKEN + 2 * walker, taken !== 0 ? taken : round);
  store16(w, BOUNDS + 2 * walker, end);
  return bitOf(taken === 0);
}

/** The 32 bytes after the probe, and above them those up to it */
function compare(d: D, w: Uint8Array, near: Uint8Array, bytes: Uint8Array, origin: u32, probe: Node, source: u32, i: Node): u32 {
  "use inline";
  requires(w.length >= WORK && near.length >= NEARBY);
  const both = equalNearby(d, near, IN_FRONT - 31 + probe, bytes, (origin + source) >>> 0);
  store32(w, FOUND + 4 * i, source);
  store32(w, EQUAL_BEFORE + 4 * i, int(both & 0xffffffffn));
  return int(both >> 32n);
}

/** Follows a match to its end, takes the candidate that has the first byte after it, and so on. */
export function walk(
  d: D,
  q: Quick,
  w: Uint8Array,
  bytes: Uint8Array,
  chunk: Position,
  first: Length,
  length: Length,
  limit: u16,
  reach: int,
): void {
  "use noinline";
  requires(w.length >= WORK);
  for (let i = length; i < length + 64; i += 8) store(w, SOURCES + 4 * i, iota(d, i));
  for (let i = 0; i < 128; i += 32) store(w, VALID + length + i, splat8(d, 255));
  const near = nearby(w, bytes, chunk),
    origin = (chunk - 31) >>> 0;
  check(bytes.length >= 64 && near.length >= NEARBY);
  let places = setOut(w, first, length);
  for (let i = first; isInside(q.favorite - 1, reach) && i < length; i += 256) goOn(d, q, w, bytes, chunk, i, Math.min(i + 256, length));
  for (let round = 0, busy = 6; busy !== 0; round++) {
    check(round < 1023);
    const probes = places.map((at, k) => {
      const probe = (at + zeros(d, w, at)) & 8191;
      store16(w, PROBES + 2 * (k * ROUNDS + round), probe);
      return probe;
    }) as Six<Node>;
    const same = probes.map((at, k) => compare(d, w, near, bytes, origin, at, load32(w, SOURCES + 4 * at), k * ROUNDS + round)) as Six<u32>;
    const ends = probes.map((at, k) => {
      const carried = (same[k] + 1) >>> 0;
      const end = carried === 0 ? goFar(d, q, w, bytes, chunk, limit, k, round, at) : at + 1 + ctz64(u64(carried));
      store16(w, REACHES + 2 * (k * ROUNDS + round), end);
      return end;
    }) as Six<u16>;
    places = ends.map((end, k) => {
      if (end < load16(w, BOUNDS + 2 * k)) return end;
      busy -= arrive(w, k, round + 1, length);
      return 0;
    }) as Six<u16>;
  }
}

function goFarInList(
  d: D,
  q: Quick,
  w: Uint8Array,
  bytes: Uint8Array,
  chunk: Position,
  limit: u16,
  walker: Walker,
  round: Round,
  from: u16,
): u16 {
  "use noinline";
  requires(w.length >= WORK);
  if (load16(w, TAKEN + 2 * walker) !== 0) return from + 1;
  const at = load16(w, STARTS + 2 * from);
  const distance = at - signed32(w, SOURCES + 4 * from);
  const end = Math.max(at + 1, matchEnd(d, bytes, chunk + at + 33, distance, chunk + limit) - chunk);
  store16(w, REACHES + 2 * (walker * ROUNDS + round), end & 0xffff);
  if (distance > FAR && q.trust === 0) q.favorite = distance;
  let k = from;
  while (load16(w, STARTS + 2 * k + 32) < end) k += 16;
  return k + below(d, w, k, end);
}

export function walkList(d: D, q: Quick, w: Uint8Array, bytes: Uint8Array, chunk: Position, first: int, limit: u16): void {
  "use noinline";
  requires(w.length >= WORK);
  const count = q.listed;
  store(w, STARTS + 2 * count, all16(d, 0x7fff));
  store(w, STARTS + 2 * count + 32, all16(d, 0x7fff));
  let skipped: u16 = 0;
  while (load16(w, STARTS + 2 * skipped) < first) skipped++;
  const near = nearby(w, bytes, chunk),
    origin = (chunk - 31) >>> 0;
  check(bytes.length >= 64 && near.length >= NEARBY);
  let places = setOut(w, skipped, count);
  for (let round = 0, busy = count === skipped ? 0 : 6; busy !== 0; round++) {
    check(round < 1023);
    const same = places.map((at, k) => {
      const probe = load16(w, STARTS + 2 * at);
      store16(w, PROBES + 2 * (k * ROUNDS + round), probe);
      return compare(d, w, near, bytes, origin, probe & 8191, load32(w, SOURCES + 4 * at), k * ROUNDS + round);
    }) as Six<u32>;
    const ends = places.map((at, k) => {
      const carried = (same[k] + 1) >>> 0;
      if (carried === 0) return goFarInList(d, q, w, bytes, chunk, limit, k, round, at);
      const end = (load16(w, STARTS + 2 * at) + 1 + ctz64(u64(carried))) & 0xffff;
      store16(w, REACHES + 2 * (k * ROUNDS + round), end);
      return at + 1 + below(d, w, at + 1, end);
    }) as Six<Int<0, 70000>>;
    places = ends.map((end, k) => {
      if (end < load16(w, BOUNDS + 2 * k)) return end;
      busy -= arrive(w, k, round + 1, count);
      return 0;
    }) as Six<u16>;
  }
}

/** Puts the matches in order, and finds where they start. The index after the last one */
export function lookBack(d: D, w: Uint8Array, bytes: Uint8Array, chunk: Position, first: Node, lowestStart: int): Node {
  "use noinline";
  requires(w.length >= WORK);
  let count = first;
  let unfinished: Node = 0;
  for (let walker = 0; walker < 6; walker++) {
    let i = walker * ROUNDS;
    const to = i + (load16(w, TAKEN + 2 * walker) & 1023);
    store(w, EQUAL_BEFORE + 4 * to, all(d, 0));
    while (i < to && load16(w, REACHES + 2 * i) <= signed16(w, ENDS + 2 * count - 2)) i++;
    const end: Node = count + to - i;
    for (let k: int = count; k < end; k += 8) {
      const from = (i + k - count) & 8191;
      const probe = widened(d, w, PROBES + 2 * from);
      const half = shr(xor(words(d, w, EQUAL_BEFORE + 4 * from), all(d, -1)), 1);
      // The lowest bit does not count, and none rounds up to the highest.
      const exponent = shr(floatBits(andNot(half, shr(half, 1))), 23);
      store(w, STARTS + 2 * k, narrowedHalf(sub(add(probe, maxSigned32(exponent, all(d, 126))), all(d, 156))));
      store(w, ENDS + 2 * k, load(at128(d), w, REACHES + 2 * from));
      store(w, DISTANCES + 4 * k, sub(probe, words(d, w, FOUND + 4 * from)));
      const whole = bitsOfMask(eq(half, all(d, 0))) & ((1 << Math.min(end - k, 8)) - 1);
      unfinished = (unfinished + appendSetBits(d, w, whole, k, LIST + 2 * unfinished)) & 8191;
    }
    count = end;
  }
  for (let round = 7; round !== 0 && unfinished !== 0; round--) {
    let left: Node = 0;
    for (let i = 0; i < unfinished; i++) {
      const node = load16(w, LIST + 2 * i);
      const distance = load32(w, DISTANCES + 4 * node);
      const start = signed16(w, STARTS + 2 * node);
      if (chunk + start < distance + 32) continue;
      const back = Math.clz32(~equal(d, bytes, chunk + start - 32, chunk + start - 32 - distance));
      store16(w, STARTS + 2 * node, (start - back) & 0xffff);
      store16(w, LIST + 2 * left, node);
      left = (left + ((back >> 5) & bitOf(start - 32 > lowestStart))) & 8191;
    }
    unfinished = left;
  }
  return count;
}
