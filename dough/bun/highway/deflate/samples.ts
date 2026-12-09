"use dough";
// Candidates for a half or a quarter of the positions, and those of them that are useful
import { add, and, andNot, as16, as32, as64, as8, blend32, blocksBefore, check, choose, either, eq, gtSigned, int, join, load } from "dough";
import { load16, load32, load64, max16, min16, min8, mul, or, pack16, pack32, permute32, repeat, requires, shr, shuffle } from "dough";
import { slide, splat8, store, store16, store32, sub, u32x4, xor, zipHigh, zipLow } from "dough";
import { all, all16, halves, iota, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { around, countOf, endOfMatch, equalAhead, iota16, isAtMost16, keptOf, leadingZeros, packingOf, storeKept } from "./common.ts";
import { unlike } from "./common.ts";
import { exchanged, firstBytes, moreBytes, swapped } from "./hash.ts";
import { BASE, EARLIER, ENTRIES, FOUND_ENDS, FOUND_STARTS, LITERAL_ENDS, MAX_DISTANCE, MAX_MATCH, NEAR, ODD, ORIGIN } from "./layout.ts";
import { PLACES, POSITIONS, ROOMY, SLOTS, TAG_MASK, UNFINISHED, WORK } from "./layout.ts";
import type { Batch, Found } from "./layout.ts";

function four(d: D, a: u32, b: u32, c: u32, e: u32): u8x32 {
  "use inline";
  return as8(repeat(d, u32x4(a, b, c, e)));
}

/** Puts the lowest of each few bytes in the table, which is often the same one in both copies of a string. */
export function hashSome<F extends Exact<Int<2, 4>>>(d: D, b: Batch, w: Uint8Array, bytes: Uint8Array, few: F): void {
  requires(w.length >= WORK && bytes.length >= NEAR);
  if (b.tables[0].entries.length >= ROOMY) hashSomeIn(d, b, w, bytes, few, ROOMY);
  else hashSomeIn(d, b, w, bytes, few, 0);
}

function hashSomeIn<F extends Exact<Int<2, 4>>, R extends Exact<int>>(d: D, b: Batch, w: Uint8Array, bytes: Uint8Array, few: F, room: R): void {
  "use noinline";
  requires(w.length >= WORK && bytes.length >= NEAR);
  const table = b.tables[0];
  const entries = table.entries;
  check(entries.length >= room);
  const next = few === 2 ? 0x02020202 : 0x04040404;
  const steps = four(d, 0, next, 2 * next, 3 * next);
  const first = firstBytes(table),
    rest = moreBytes(table);
  const multiplier = all(d, ODD),
    mask = all(d, table.mask),
    step = all(d, few * 8);
  const firsts = add(steps, as8(all(d, first))),
    rests = add(steps, as8(all(d, rest))),
    both = four(d, first, first + next, rest, rest + next);
  let stamps = add(mul(iota(d, 0), all(d, few)), all(d, b.stamp));
  // Zeros, which may be in the same place each time, come last. Of equals, it is the last.
  const order = as8(all(d, few === 2 ? 0xfefffeff : 0xfcfdfeff));
  const rank = (loaded: u8x32): u8x32 => add(and(loaded, splat8(d, 0xfc)), order);
  const put = (at: Int<0, 4351>, stamp: u32x8, gram: u8x32, more: u8x32, index: u32x8): void => {
    "use inline";
    const whole = add(mul(as32(more), multiplier), as32(gram));
    store(w, SLOTS + 4 * at, and(swapped(d, mul(whole, multiplier)), mask));
    store(w, ENTRIES + 4 * at, add(add(and(whole, all(d, TAG_MASK)), index), stamp));
  };
  const hash = (at: Int<0, 4351>, stamp: u32x8): void => {
    "use inline";
    const here = BASE + ORIGIN - 8 + few * at;
    if (few === 2) {
      const loaded = as8(blend32(d, as32(load(d, bytes, here + 8)), as32(load(d, bytes, here)), 0xf0));
      const ranks = rank(loaded);
      const later = shuffle(ranks, add(steps, splat8(d, 1)));
      const isLater = eq(min8(later, shuffle(ranks, steps)), later);
      put(at, stamp, shuffle(loaded, sub(firsts, isLater)), shuffle(loaded, sub(rests, isLater)), shr(as32(isLater), 31));
    } else {
      let least = rank(load(d, bytes, here + 8));
      least = min8(least, as8(shr(as32(least), 16)));
      least = min8(least, as8(shr(as32(least), 8)));
      const index = andNot(all(d, 3), as32(least));
      const even = shuffle(as8(index), four(d, 0, next, 0, next)),
        odd = shuffle(as8(index), four(d, 2 * next, 3 * next, 2 * next, 3 * next));
      const low = as64(shuffle(load(d, bytes, here + 8), add(even, both))),
        high = as64(shuffle(load(d, bytes, here + 16), add(odd, both)));
      put(at, stamp, as8(zipLow(low, high)), as8(zipHigh(low, high)), index);
    }
  };
  for (let at = 0; at < 32; at += 8) {
    hash(at, stamps);
    stamps = add(stamps, step);
  }
  const count: Int<0, 4096> = (b.hashed - ORIGIN) >> (few >> 1);
  let at = 0;
  // What was in the table takes the place of the slot.
  for (; at + 8 <= count; at += 8) {
    const slots = SLOTS + 4 * at;
    let pair = load64(w, ENTRIES + 4 * at);
    let old = exchanged(d, entries, load16(w, slots), int(pair & 0xffffffffn));
    old = blend32(d, old, exchanged(d, entries, load16(w, slots + 4), int(pair >> 32n)), 2);
    pair = load64(w, ENTRIES + 4 * at + 8);
    old = blend32(d, old, exchanged(d, entries, load16(w, slots + 8), int(pair & 0xffffffffn)), 4);
    old = blend32(d, old, exchanged(d, entries, load16(w, slots + 12), int(pair >> 32n)), 8);
    pair = load64(w, ENTRIES + 4 * at + 16);
    old = blend32(d, old, exchanged(d, entries, load16(w, slots + 16), int(pair & 0xffffffffn)), 16);
    old = blend32(d, old, exchanged(d, entries, load16(w, slots + 20), int(pair >> 32n)), 32);
    pair = load64(w, ENTRIES + 4 * at + 24);
    old = blend32(d, old, exchanged(d, entries, load16(w, slots + 24), int(pair & 0xffffffffn)), 64);
    old = blend32(d, old, exchanged(d, entries, load16(w, slots + 28), int(pair >> 32n)), 128);
    store(w, slots, old);
    hash(at + 32, stamps);
    stamps = add(stamps, step);
  }
  for (; at < count; at++) {
    const slot = load16(w, SLOTS + 4 * at);
    store32(w, SLOTS + 4 * at, entries[slot]);
    entries[slot] = load32(w, ENTRIES + 4 * at);
  }
  for (let i = 0; i < 128; i += 32) store(w, SLOTS + 4 * count + i, load(d, w, ENTRIES + 4 * count + i));
}

/** Of two, keeps the one from further back, unless the one before goes on. How many candidates there are */
export function thin(d: D, b: Batch, w: Uint8Array, few: Int<2, 4>): Found {
  "use noinline";
  requires(w.length >= WORK);
  let count: Found = 0;
  let before = all16(d, 0),
    pairs = add(mul(iota16(d), all16(d, 2 * few)), all16(d, ORIGIN));
  const history = all16(d, Math.min(b.history, MAX_DISTANCE) - ORIGIN),
    window = all16(d, b.window),
    stamp = splat8(d, b.stamp & 255),
    zero = all16(d, 0);
  // After narrowing twice within blocks
  const order = join(d, u32x4(0, 4, 1, 5), u32x4(2, 6, 3, 7));
  const samples: Int<0, 4096> = (b.hashed - ORIGIN) >> (few >> 1);
  for (let at = 0; at < samples; at += 32) {
    const entries = (i: Int<0, 3>): u32x8 => words(d, w, ENTRIES + 4 * at + 32 * i);
    const back = (i: Int<0, 3>): u32x8 => sub(entries(i), words(d, w, SLOTS + 4 * at + 32 * i));
    const low = as32(pack32(back(0), back(1))),
      high = as32(pack32(back(2), back(3)));
    const even = as16(permute32(d, as32(pack32(and(low, all(d, 0xffff)), and(high, all(d, 0xffff)))), order)),
      odd = as16(permute32(d, as32(pack32(shr(low, 16), shr(high, 16))), order));
    const narrow = (i: Int<0, 2>): u16x16 => pack32(and(entries(i), all(d, 7)), and(entries(i + 1), all(d, 7)));
    const stamped = as8(permute32(d, as32(pack16(narrow(0), narrow(2))), order));
    const limit = min16(window, add(history, pairs));
    const one = and(isAtMost16(even, limit), even),
      other = and(isAtMost16(odd, limit), odd);
    const distances = max16(one, other),
      indices = as16(sub(stamped, stamp));
    const positions = or(pairs, and(choose(eq(distances, one), indices, shr(indices, 8)), all16(d, 2 * few - 1)));
    const goesOn = andNot(distances, eq(other, zero));
    const previous = as16(slide(as8(blocksBefore(before, goesOn)), as8(goesOn), 14));
    const kept = (keptOf(d, eq(distances, andNot(previous, eq(one, zero)))) ^ 0xff00ff) >>> 0;
    const packing = packingOf(d, w, kept);
    storeKept(w, POSITIONS + 2 * count, positions, packing, kept);
    storeKept(w, EARLIER + 2 * count, xor(sub(positions, distances), all16(d, MAX_DISTANCE)), packing, kept);
    count = (count + countOf(kept)) & 4095;
    before = goesOn;
    pairs = add(pairs, all16(d, 32 * few));
  }
  return count;
}

const BACK = SLOTS;
const AHEAD = ENTRIES;

/** Finds out where the matches start and end. */
export function measure(d: D, b: Batch, w: Uint8Array, bytes: Uint8Array, count: Found): void {
  "use noinline";
  requires(w.length >= WORK && bytes.length >= NEAR);
  const end = b.end;
  store(w, POSITIONS + 2 * count, all16(d, ORIGIN));
  store(w, EARLIER + 2 * count, all16(d, ORIGIN + MAX_DISTANCE));
  store(w, BACK + 2 * count, all16(d, 0));
  store(w, AHEAD + 2 * count, all16(d, 0));
  for (let i = 0; i < count; i++) {
    const [back, ahead] = around(d, bytes, load16(w, POSITIONS + 2 * i), load16(w, EARLIER + 2 * i));
    store16(w, BACK + 2 * i, leadingZeros(unlike(back)));
    store16(w, AHEAD + 2 * i, equalAhead(ahead));
  }
  const oldest = all16(d, ORIGIN + MAX_DISTANCE - Math.min(b.history, MAX_DISTANCE)),
    from = all16(d, b.from),
    last = all16(d, end);
  let indices = iota16(d),
    unfinished: Found = 0;
  for (let i = 0; i < count; i += 16) {
    const ahead = halves(d, w, AHEAD + 2 * i),
      positions = halves(d, w, POSITIONS + 2 * i);
    const back = min16(halves(d, w, BACK + 2 * i), sub(halves(d, w, EARLIER + 2 * i), oldest));
    store(w, FOUND_STARTS + 2 * i, max16(sub(positions, back), from));
    store(w, FOUND_ENDS + 2 * i, min16(add(positions, ahead), last));
    const kept = keptOf(d, eq(ahead, all16(d, 32)));
    storeKept(w, UNFINISHED + 2 * unfinished, indices, packingOf(d, w, kept), kept);
    unfinished = (unfinished + countOf(kept)) & 4095;
    indices = add(indices, all16(d, 16));
  }
  // If most go on, they are copies of the same.
  for (let equalSoFar = 32; equalSoFar <= 64 && 2 * unfinished < count; equalSoFar += 32) {
    let kept: Found = 0;
    for (let i = 0; i < unfinished; i++) {
      const match = load16(w, UNFINISHED + 2 * i);
      const at = load16(w, POSITIONS + 2 * match) + equalSoFar;
      const equal = equalAhead(eq(load(d, bytes, BASE + at), load(d, bytes, load16(w, EARLIER + 2 * match) + equalSoFar + 32)));
      store16(w, FOUND_ENDS + 2 * match, Math.min(at + equal, end));
      store16(w, UNFINISHED + 2 * kept, match);
      kept = (kept + (equal >> 5)) & 4095;
    }
    unfinished = kept;
  }
  for (let i = 0, covered = 0; i < unfinished; i++) {
    const match = load16(w, UNFINISHED + 2 * i);
    const at = load16(w, FOUND_ENDS + 2 * match);
    if (at + MAX_MATCH <= covered) continue;
    const distance = load16(w, POSITIONS + 2 * match) + MAX_DISTANCE - load16(w, EARLIER + 2 * match);
    const stop = Math.min(end, endOfMatch(d, bytes, at, end, distance));
    store16(w, FOUND_ENDS + 2 * match, stop);
    covered = Math.max(covered, stop);
  }
}

/** A match is taken if less than that is covered. */
const LATEST = PLACES;
const COVERED = LITERAL_ENDS;
const LAG = 32;

/** Leaves the matches for which those around them do not make up, and their distances less one in place of the positions. How many */
export function takeUseful(d: D, w: Uint8Array, count: Found, minLen: u8): Found {
  "use noinline";
  requires(w.length >= WORK);
  for (let i = count; i < count + 2 * LAG + 16; i += 16) {
    store(w, FOUND_STARTS + 2 * i, all16(d, 0));
    store(w, FOUND_ENDS + 2 * i, all16(d, 0));
  }
  const prepare = (i: Int<0, 8191>): void => {
    "use inline";
    const ends = halves(d, w, FOUND_ENDS + 2 * i);
    const next = or(halves(d, w, FOUND_STARTS + 2 * i + 2), gtSigned(ends, halves(d, w, FOUND_ENDS + 2 * i + 2))),
      later = or(halves(d, w, FOUND_STARTS + 2 * i + 4), gtSigned(ends, halves(d, w, FOUND_ENDS + 2 * i + 4)));
    const last = sub(min16(min16(ends, next), later), all16(d, minLen - 1));
    store(w, LATEST + 2 * i, and(gtSigned(last, halves(d, w, FOUND_STARTS + 2 * i)), last));
  };
  prepare(0);
  prepare(16);
  let taken: Found = 0,
    at: u32 = 0;
  for (let first = 0; first < count + LAG; first += 16) {
    prepare(first + LAG);
    for (const half of [2 * first, 2 * first + 16] as const) {
      for (const i of [0, 2, 4, 6, 8, 10, 12, 14] as const) {
        store16(w, COVERED + half + i, at & 0xffff);
        at = either(at < load16(w, LATEST + half + i), load16(w, FOUND_ENDS + half + i), at);
      }
    }
    if (first < LAG) continue;
    const i = first - LAG;
    const kept = keptOf(d, gtSigned(halves(d, w, LATEST + 2 * i), halves(d, w, COVERED + 2 * i)));
    const packing = packingOf(d, w, kept);
    const lessOne = add(halves(d, w, POSITIONS + 2 * i), xor(halves(d, w, EARLIER + 2 * i), all16(d, MAX_DISTANCE - 1)));
    storeKept(w, FOUND_STARTS + 2 * taken, halves(d, w, FOUND_STARTS + 2 * i), packing, kept);
    storeKept(w, FOUND_ENDS + 2 * taken, halves(d, w, FOUND_ENDS + 2 * i), packing, kept);
    storeKept(w, POSITIONS + 2 * taken, lessOne, packing, kept);
    taken = (taken + countOf(kept)) & 4095;
  }
  return taken;
}
