"use dough";
"use on demand";
// Candidates for all positions
import { add, and, as32, as8, at128, blend32, check, eq, high, int, isInside, load, load16, load32, load64, loadBlock, low } from "dough";
import { max32, mul, or, pack32, permute32, repeat, requires, shl, shr, shuffle, splatOfU32s, store, store32, storeU16s, sub } from "dough";
import { swap32, u32x4 } from "dough";
import { all, iota, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { candidate, candidates, carryAll, carryFours, carryPairs, differing, endOfMatch } from "./common.ts";
import { BASE, CANDIDATES, FOLDED, LOCAL, MAX_DISTANCE, NEAR, NO_CANDIDATE, ODD, ORIGIN, TAG_MASK, WORK } from "./layout.ts";
import { ROOMY } from "./layout.ts";
import type { Batch, Table } from "./layout.ts";

export type Candidates = Int<0, 262144>;
const RING = LOCAL;
const STEP = 8 * 0x10001;
/** There are no registers for these, and like this they become operands. */
const MORE = RING + 512;
const MASK = MORE + 32;
const TAG = MASK + 32;
const EIGHT = TAG + 32;
const NEXT = EIGHT + 32;
const LAST = NEXT + 32;
const FARTHEST = LAST + 32;
/** Where the bytes behind the first four go, by the length of the gram. 0x80 is a zero. */
const MORE_BYTES = [0, 0, 0, 0x80808080, 0x80808080, 0x80808004, 0x80800504, 0x80060504, 0x07060504] as const;

export function firstBytes(table: Table): u32 {
  return table.gramLen < 4 ? 0x02010080 : 0x03020100;
}

export function moreBytes(table: Table): u32 {
  return MORE_BYTES[Math.min(table.gramLen, 8)];
}

export function usedOf(table: Table): u32 {
  return table.gramLen <= 4 ? 0 : 0xffffffff >>> (8 * (8 - Math.min(table.gramLen, 8)));
}

export function swapped(d: D, x: u32x8): u32x8 {
  "use inline";
  return as32(shuffle(as8(x), as8(repeat(d, u32x4(0x00010203, 0x04050607, 0x08090a0b, 0x0c0d0e0f)))));
}

/** What was in the slot */
export function exchanged(d: D, entries: Lasting<u32[]>, slot: u16, entry: u32): u32x8 {
  "use inline";
  const old = splatOfU32s(d, entries, slot);
  entries[slot] = entry;
  return old;
}

function steps(d: D): u32x8 {
  "use inline";
  return mul(iota(d, 0), all(d, 0x01010101));
}

/** Puts every position in the table. An entry is the sum of a tag and the position, so that a difference tells about both. */
export function hash<L extends Exact<boolean>, F extends Exact<boolean>, Z extends Exact<boolean>>(
  d: D,
  b: Batch,
  w: Uint8Array,
  bytes: Uint8Array,
  table: Table,
  grams: Uint8Array,
  into: Candidates,
  isLong: L,
  isFirst: F,
  isLast: Z,
): void {
  requires(w.length >= WORK && bytes.length >= NEAR && grams.length >= 16384);
  if (table.entries.length >= ROOMY) hashIn(d, b, w, bytes, table, grams, into, isLong, isFirst, isLast, ROOMY);
  else hashIn(d, b, w, bytes, table, grams, into, isLong, isFirst, isLast, 0);
}

function hashIn<L extends Exact<boolean>, F extends Exact<boolean>, Z extends Exact<boolean>, R extends Exact<int>>(
  d: D,
  b: Batch,
  w: Uint8Array,
  bytes: Uint8Array,
  table: Table,
  grams: Uint8Array,
  into: Candidates,
  isLong: L,
  isFirst: F,
  isLast: Z,
  room: R,
): void {
  "use noinline";
  requires(w.length >= WORK && bytes.length >= NEAR && grams.length >= 16384);
  const found = into + 4 * ORIGIN,
    entries = table.entries,
    stamp = b.stamp;
  check(entries.length >= room);
  const len: Int<0, 8192> = b.hashed - ORIGIN;
  const multiplier = all(d, ODD),
    firstFour = as8(add(steps(d), all(d, firstBytes(table))));
  store(w, MORE, add(steps(d), all(d, moreBytes(table))));
  store(w, MASK, all(d, table.mask));
  store(w, TAG, all(d, TAG_MASK));
  store(w, EIGHT, all(d, 8));
  store(w, NEXT, all(d, STEP));
  store(w, LAST, all(d, 7));
  const gramOf = (loaded: u8x32): u32x8 => {
    "use inline";
    const gram = as32(shuffle(loaded, firstFour));
    return isLong ? add(gram, mul(as32(shuffle(loaded, load(d, w, MORE))), multiplier)) : gram;
  };
  /** For the eight positions in front of `to` */
  const near = (back: u32x8, farthest: u32x8, here: u32x8, to: Int<32, 327680>): u32x8 => {
    "use inline";
    const kept = and(eq(max32(back, farthest), back), add(here, back));
    if (isFirst) return kept;
    const better = words(d, w, to - 32);
    return or(better, and(eq(better, all(d, 0)), kept));
  };
  let carried = all(d, NO_CANDIDATE),
    here = candidates(d, ORIGIN - 8, 0),
    back = all(d, 0),
    farthest = all(d, 0xffffffff);
  let at: Int<0, 8192> = 0;
  starting: for (;;) {
    let stamps = iota(d, stamp + at);
    for (let i = 0; i < 32; i += 8) {
      const gram = gramOf(loadBlock(d, grams, at + i));
      store(w, RING + 4 * ((at + i) & 63), and(swapped(d, mul(gram, multiplier)), words(d, w, MASK)));
      store(w, RING + 256 + 4 * ((at + i) & 63), add(stamps, and(gram, words(d, w, TAG))));
      stamps = add(stamps, words(d, w, EIGHT));
    }
    let gram = gramOf(loadBlock(d, grams, at + 32));
    let hashes = mul(gram, multiplier);
    while (at + 16 <= len) {
      const stop = Math.min(at + 64, len & ~15);
      // A little too far, which `merge` sees to.
      store(w, FARTHEST, all(d, 0 - Math.min(b.window, b.history + stop)));
      do {
        check(at + 16 <= stop);
        for (let i = 0; i < 16; i += 8) {
          const slots = RING + 4 * (at & 48) + 4 * i,
            later = RING + 4 * ((at + 32) & 48) + 4 * i,
            to = found + 4 * (at + i);
          let pair = load64(w, slots + 256);
          let old = exchanged(d, entries, load16(w, slots), int(pair & 0xffffffffn));
          const loaded = loadBlock(d, grams, at + 40 + i);
          hashes = swapped(d, hashes);
          old = blend32(d, old, exchanged(d, entries, load16(w, slots + 4), int(pair >> 32n)), 2);
          store(w, later, and(hashes, words(d, w, MASK)));
          store(w, later + 256, add(stamps, and(gram, words(d, w, TAG))));
          stamps = add(stamps, words(d, w, EIGHT));
          pair = load64(w, slots + 264);
          old = blend32(d, old, exchanged(d, entries, load16(w, slots + 8), int(pair & 0xffffffffn)), 4);
          gram = gramOf(loaded);
          old = blend32(d, old, exchanged(d, entries, load16(w, slots + 12), int(pair >> 32n)), 8);
          back = near(back, farthest, here, to);
          here = add(here, words(d, w, NEXT));
          pair = load64(w, slots + 272);
          old = blend32(d, old, exchanged(d, entries, load16(w, slots + 16), int(pair & 0xffffffffn)), 16);
          if (isLast) back = carryPairs(back);
          old = blend32(d, old, exchanged(d, entries, load16(w, slots + 20), int(pair >> 32n)), 32);
          if (isLast) back = carryFours(back);
          pair = load64(w, slots + 280);
          old = blend32(d, old, exchanged(d, entries, load16(w, slots + 24), int(pair & 0xffffffffn)), 64);
          if (isLast) {
            back = carryAll(d, back, carried);
            carried = permute32(d, back, words(d, w, LAST));
          }
          old = blend32(d, old, exchanged(d, entries, load16(w, slots + 28), int(pair >> 32n)), 128);
          hashes = mul(gram, multiplier);
          store(w, to - 32, back);
          back = sub(old, words(d, w, slots + 256));
          farthest = words(d, w, FARTHEST);
        }
        at += 16;
      } while (at < stop);
      const last = load32(w, found + 4 * at - 36);
      // Little is lost without the middle of a long match.
      let distance = (last >>> 16) + MAX_DISTANCE - (last & 0xffff);
      if ((last - load32(w, found + 4 * at - 256)) >>> 0 !== 55 * 0x10001) {
        if (differing(d, bytes, ORIGIN + at - 8, 1) !== 0) continue;
        distance = 1;
      }
      const end = Math.min(len, endOfMatch(d, bytes, ORIGIN + at, ORIGIN + len, distance) - ORIGIN);
      const kept = 8 + (distance < 64 ? distance : 0);
      if (at + 64 + kept > end) continue;
      const resume: Int<0, 8192> = (end - kept) & ~15;
      back = near(back, farthest, here, found + 4 * at);
      here = add(here, words(d, w, NEXT));
      if (isLast) {
        back = carryAll(d, carryFours(carryPairs(back)), carried);
        carried = permute32(d, back, words(d, w, LAST));
      }
      store(w, found + 4 * at - 32, back);
      back = all(d, 0 - distance);
      // What it copies gets out of reach.
      if (distance >= 64) putSome(table, grams, at, resume, stamp);
      for (; at < resume; at += 8) {
        store(w, found + 4 * at, add(here, back));
        here = add(here, words(d, w, NEXT));
      }
      here = sub(here, words(d, w, NEXT));
      continue starting;
    }
    break;
  }
  back = near(back, farthest, here, found + 4 * at);
  store(w, found + 4 * at - 32, isLast ? carryAll(d, carryFours(carryPairs(back)), carried) : back);
  for (; at < len; at++) {
    const entry = load32(w, RING + 256 + 4 * (at & 63)),
      slot = load16(w, RING + 4 * (at & 63));
    const distance = (entry - entries[slot]) >>> 0;
    entries[slot] = entry;
    if (!isFirst && load32(w, found + 4 * at) !== 0) continue;
    const isNear = isInside(distance - 1, Math.min(b.window, b.history + at));
    store32(w, found + 4 * at, isNear ? candidate(ORIGIN + at, distance) : isLast ? load32(w, found + 4 * at - 4) : 0);
  }
}

function putSome(table: Table, grams: Uint8Array, from: usize, to: usize, stamp: u32): void {
  const used = usedOf(table);
  for (let i = from; i < to; i += 8) {
    const gram = ((load32(grams, i) << (table.gramLen < 4 ? 8 : 0)) + Math.imul(load32(grams, i + 4) & used, ODD)) | 0;
    table.entries[swap32(Math.imul(gram, ODD) >>> 0) & table.mask] = (stamp + i + (gram & TAG_MASK)) >>> 0;
  }
}

/** So that 8 bytes stand for up to 24. Whether that is needed */
export function fold(d: D, b: Batch, w: Uint8Array, bytes: Uint8Array, gramLen: Int<3, 24>): boolean {
  "use noinline";
  requires(w.length >= WORK && bytes.length >= NEAR);
  if (gramLen <= 8) return false;
  const rotated = (x: u8x32): u8x32 => or(shr(x, 3), shl(x, 5));
  const from = BASE + ORIGIN;
  const stop: Int<0, 8240> = b.hashed - ORIGIN + 48;
  for (let at = 0; at < stop; at += 32) {
    const folded = add(load(d, bytes, from + at + (gramLen >> 1) - 4), rotated(load(d, bytes, from + at + gramLen - 8)));
    store(w, FOLDED + at, add(load(d, bytes, from + at), rotated(folded)));
  }
  return true;
}

export function findRuns(d: D, b: Batch, w: Uint8Array, bytes: Uint8Array): void {
  "use noinline";
  requires(w.length >= WORK && bytes.length >= NEAR);
  const len: Int<0, 8192> = b.hashed - ORIGIN;
  const four = as8(add(steps(d), all(d, 0x03020100)));
  let here = candidates(d, ORIGIN, 1),
    carried = all(d, NO_CANDIDATE);
  for (let at = 0; at < len; at += 8) {
    const loaded = loadBlock(d, bytes, BASE + ORIGIN - 1 + at);
    const isRun = eq(as32(shuffle(loaded, four)), as32(shuffle(loaded, as8(steps(d)))));
    const largest = carryAll(d, carryFours(carryPairs(and(isRun, here))), carried);
    carried = permute32(d, largest, all(d, 7));
    store(w, CANDIDATES + 4 * (ORIGIN + at), largest);
    here = add(here, all(d, STEP));
  }
}

export function link(d: D, b: Batch, w: Uint8Array, found: Candidates): void {
  "use noinline";
  requires(w.length >= WORK);
  const links = b.links;
  const len: Int<0, 8192> = b.hashed - ORIGIN;
  for (let at = 0; at < len;) {
    let to: usize = (b.stamp + at) & b.linkMask;
    let here = candidates(d, ORIGIN + at, 0);
    const stop = Math.min(len, at + b.linkMask + 1 - to);
    for (; at < stop; at += 8, to += 8) {
      const distances = sub(here, words(d, w, found + 4 * (ORIGIN + at)));
      storeU16s(at128(d), links, to, pack32(low(distances), high(distances)));
      here = add(here, all(d, STEP));
    }
    at = stop;
  }
}
