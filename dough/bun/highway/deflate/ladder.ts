"use dough";
// The nearest match of each length at each position
import { add, and, andNot, as16, as8, at128, either, eq, floatBits, gtSigned, int, load, load16, load32, load64, loadSplat32 } from "dough";
import { low, maxSigned32, min16, min8, minSigned32, or, permute32, requires, shl, shr, slide, splat16, splat32, splat8 } from "dough";
import { store, store16, store32, store64, sub, u32x4, u64, widenLow8, widenTwice, wrapU64 } from "dough";
import { all, all16, bitsOfMask, onesOfEight, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { around, differing, endOfMatch, equalAhead, leadingZeros, unlike } from "./common.ts";
import type { Candidates } from "./hash.ts";
import { LOCAL, MAX_BATCH, MAX_DISTANCE, MAX_OVERRUN, NEAR, ORIGIN, SET_BITS, TOO_LONG, WORK } from "./layout.ts";
import type { Batch, Distance, Position } from "./layout.ts";

export const TOP_RUNG = 18;
export const AT_ONCE = 128;
export const LAG = 128;
export const NO_SYMBOL = 31;
const LEN = ORIGIN + MAX_BATCH + MAX_OVERRUN + 160;
/** Of the nearest match at each position, by its length from 3 on */
export const NEAREST = 0;
export const SYMBOLS = NEAREST + 32 * LEN;
/** If it is too long for that. Where it ends, and in the lower half the complement of what `ENDING` has */
export const LONGEST = SYMBOLS + 16 * LEN;
/** The distance above its symbol, of such a match that has `TOP_RUNG` bytes left */
export const ENDING = LONGEST + 8 * LEN;
export const COSTS = ENDING + 4 * LEN;
export const LENS = COSTS + 4 * LEN;
/** For each table, and where those of `AT_ONCE` positions start */
const NEWS = LENS + 2 * LEN;
const NEWS_OF_TABLE = 4 * (MAX_BATCH + 16);
const FIRST_NEWS = NEWS + 7 * NEWS_OF_TABLE;
export const LADDER = 824 * 1024;

/** Keeps the first candidate for each match, unless the table with longer grams has it. */
export function sift(d: D, b: Batch, w: Uint8Array, l: Uint8Array, found: Candidates, longer: Candidates, table: Int<0, 6>): void {
  "use noinline";
  requires(w.length >= WORK && l.length >= LADDER);
  const news = NEWS + NEWS_OF_TABLE * table,
    to = b.hashed;
  let count: Int<0, 8191> = 0,
    first = FIRST_NEWS + 144 * table;
  store16(l, first, 0);
  for (let from: Int<0, 32767> = b.from; from < to; from += AT_ONCE) {
    let some: Int<0, 255> = 0;
    for (let at = from; at < from + AT_ONCE; at += 8) {
      const here = words(d, w, found + 4 * at),
        before = add(words(d, w, found + 4 * ((at - 1) & 32767)), all(d, 0x10001));
      const areKnown = or(or(eq(here, all(d, 0)), eq(here, before)), eq(here, words(d, w, longer + 4 * at)));
      const bits = bitsOfMask(areKnown) ^ 255;
      store(l, news + 4 * (count + some), permute32(d, here, widenTwice(d, load(at128(d), w, SET_BITS + 8 * bits))));
      some = (some + onesOfEight(bits)) & 255;
    }
    store16(l, (first += 2), count + some);
    count = Math.min(count + some, 8191);
  }
}

const ROOM = 7 * AT_ONCE + 16;
const FOUND = LOCAL;
const EQUAL = FOUND + 4 * ROOM;
const STARTS = EQUAL + 4 * ROOM;
const DISTANCES = STARTS + 4 * ROOM;
const PAIRS = DISTANCES + 4 * ROOM;
const LONGER = PAIRS + 4 * ROOM;
type New = Int<0, 1023>;

function lower(d: D, w: Uint8Array, l: Uint8Array, i: New, at: Position, missing: Int<0, 31>): void {
  "use inline";
  requires(w.length >= WORK && l.length >= LADDER);
  const e = at128(d);
  const symbols = or(as8(low(loadSplat32(d, w, PAIRS + 4 * i))), load(e, w, TOO_LONG + 16 + missing));
  store(l, SYMBOLS + 16 * at, min8(symbols, load(e, l, SYMBOLS + 16 * at)));
  const distances = or(as16(loadSplat32(d, w, DISTANCES + 4 * i)), as16(load(d, w, TOO_LONG + 2 * missing)));
  store(l, NEAREST + 32 * at, min16(distances, as16(load(d, l, NEAREST + 32 * at))));
}

/** Notes where the matches start that have been found from `from` on, which is less than `LAG` in front. */
export function note(d: D, b: Batch, w: Uint8Array, l: Uint8Array, bytes: Uint8Array, from: Int<0, 16255>, tables: Int<0, 7>): void {
  "use noinline";
  requires(w.length >= WORK && bytes.length >= NEAR && l.length >= LADDER);
  const e = at128(d);
  const end = b.end;
  for (let at = from; at < from + AT_ONCE; at++) {
    const ending = load32(l, ENDING + 4 * at);
    store(l, SYMBOLS + 16 * at, splat8(e, ending & 31));
    store(l, NEAREST + 32 * at, all16(d, ending >>> 5));
  }
  let count: New = 0,
    longer: New = 0;
  for (let table = 0; table < tables; table++) {
    const first = FIRST_NEWS + 144 * table + 2 * (((from - b.from) >> 7) & 127);
    const news = NEWS + NEWS_OF_TABLE * table + 4 * (load16(l, first) & 8191),
      some = (load16(l, first + 2) - load16(l, first)) & 255;
    for (let i = 0; i < some; i += 8) store(w, FOUND + 4 * (count + i), load(d, l, news + 4 * i));
    count = (count + some) & 1023;
  }
  for (let i = 0; i < count; i++) {
    const [back, ahead] = around(d, bytes, load16(w, FOUND + 4 * i + 2), load16(w, FOUND + 4 * i));
    store32(w, STARTS + 4 * i, leadingZeros((unlike(back) | 1) >>> 0));
    store32(w, EQUAL + 4 * i, equalAhead(ahead));
  }
  store(w, FOUND + 4 * count, all(d, 0));
  store(w, STARTS + 4 * count, all(d, 0));
  store(w, EQUAL + 4 * count, all(d, 0));
  for (let i = 0; i < count; i += 8) {
    const found = words(d, w, FOUND + 4 * i);
    const at = shr(found, 16),
      earlier = and(found, all(d, 0xffff));
    const distances = sub(add(at, all(d, MAX_DISTANCE)), earlier);
    const twice = add(distances, distances),
      before = add(earlier, all(d, b.history - ORIGIN - MAX_DISTANCE));
    const starts = maxSigned32(sub(at, minSigned32(words(d, w, STARTS + 4 * i), maxSigned32(before, all(d, 0)))), all(d, b.from));
    const lens = andNot(sub(minSigned32(add(at, words(d, w, EQUAL + 4 * i)), all(d, end)), starts), gtSigned(all(d, 0), before));
    const symbols = and(shr(floatBits(maxSigned32(sub(twice, all(d, 2)), sub(all(d, 5), twice))), 22), all(d, 31));
    const pairs = or(symbols, shl(symbols, 8));
    const missing = sub(all(d, TOP_RUNG), minSigned32(maxSigned32(lens, all(d, 2)), all(d, TOP_RUNG)));
    store(w, STARTS + 4 * i, or(shl(missing, 16), starts));
    store(w, EQUAL + 4 * i, add(starts, lens));
    store(w, DISTANCES + 4 * i, or(distances, shl(distances, 16)));
    store(w, PAIRS + 4 * i, or(pairs, shl(pairs, 16)));
    const bits = bitsOfMask(gtSigned(lens, all(d, TOP_RUNG)));
    store(w, LONGER + 2 * longer, add(splat16(e, i), widenLow8(load(e, w, SET_BITS + 8 * bits))));
    longer = (longer + onesOfEight(bits)) & 1023;
  }
  for (let i = 0; i < count; i++) lower(d, w, l, i, load16(w, STARTS + 4 * i) & 16383, load16(w, STARTS + 4 * i + 2) & 31);
  const known = load64(l, LONGEST + 8 * (Math.max(from - 1, LAG) - LAG));
  while (longer !== 0) {
    const i = load16(w, LONGER + 2 * --longer) & 1023;
    const distance: Distance = load16(w, DISTANCES + 4 * i + 2);
    let start: int = load32(w, STARTS + 4 * i);
    for (let more = 31; more === 31 && start + LAG >= from + 32; start -= more) {
      const back = leadingZeros((differing(d, bytes, start - 32, distance) | 1) >>> 0);
      more = Math.min(back, start - b.from, b.history + start - ORIGIN - distance);
    }
    lower(d, w, l, i, start & 16383, 0);
    const both = (distance << 5) | (load32(w, PAIRS + 4 * i) & 31);
    const equal = Math.max(load32(w, EQUAL + 4 * i), u64(~both >>> 0) === (known & 0xffffffffn) ? int(known >> 32n) : 0);
    const stop = Math.min(end, endOfMatch(d, bytes, equal, end, distance));
    const longest = wrapU64(u64(stop) << 32n) | u64(~both >>> 0);
    if (longest > load64(l, LONGEST + 8 * start)) store64(l, LONGEST + 8 * start, longest);
    // A longer one from further back may hide it until there.
    store32(l, ENDING + 4 * (stop - TOP_RUNG), Math.min(load32(l, ENDING + 4 * (stop - TOP_RUNG)), both));
    lower(d, w, l, i, Math.min(stop - TOP_RUNG, from + AT_ONCE - 1) & 16383, 0);
  }
}

/** The rest of a match is a match. */
export function spread(d: D, l: Uint8Array, from: Int<1, 16383>, to: Position): void {
  "use noinline";
  requires(l.length >= LADDER);
  const e = at128(d);
  let symbols = load(e, l, SYMBOLS + 16 * from - 16),
    near = load(e, l, NEAREST + 32 * from - 32),
    far = load(e, l, NEAREST + 32 * from - 16),
    longest = load64(l, LONGEST + 8 * from - 8);
  for (let at = from; at < to; at++) {
    const here = load64(l, LONGEST + 8 * at);
    longest = here > longest ? here : longest;
    store64(l, LONGEST + 8 * at, longest);
    const rest = splat32(e, either(longest < u64(at + TOP_RUNG) << 32n, 0xffffffff, ~int(longest & 0xffffffffn) >>> 0));
    symbols = min8(slide(symbols, as8(and(rest, u32x4(31, 0, 0, 0))), 1), load(e, l, SYMBOLS + 16 * at));
    near = as8(min16(as16(slide(near, far, 2)), as16(load(e, l, NEAREST + 32 * at))));
    far = as8(min16(as16(slide(far, as8(shr(rest, 5)), 2)), as16(load(e, l, NEAREST + 32 * at + 16))));
    store(l, SYMBOLS + 16 * at, symbols);
    store(l, NEAREST + 32 * at, near);
    store(l, NEAREST + 32 * at + 16, far);
  }
}
