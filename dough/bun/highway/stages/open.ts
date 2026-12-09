"use dough";
// What the chosen matches leave open, and offsets that can be repeated
import {
  add,
  and,
  andNot,
  as32,
  check,
  choose,
  ctz64,
  either,
  eq,
  gtSigned,
  int,
  isInside,
  join,
  load,
  load16,
  load32,
  max32,
} from "dough";
import { maxSigned32, min32, minSigned32, mul, or, popcount64, shl, shr, splat32, splat8, store, store32, sub } from "dough";
import { subSaturated16, subSaturatedSigned, u32x4, u64, wrapU64, as8, xor } from "dough";
import { all, ALL, bitsOfMask, halves, iota, lowest, ones, onesOfEight, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { clearEight, extend, logs, pair, same, signs } from "./common.ts";
import { CHOSEN_OFFSETS, CHOSEN_SPANS, DISTANCES, ENTRY, LISTED, MASKS, MATCH_MIN, NEAR, OFFSETS, ORIGIN, POSITIONS } from "./layout.ts";
import { RANKS, ROOM, setBits, SPANS, SYMBOLS, WORK } from "./layout.ts";
import type { Count, Entry, Stages } from "./layout.ts";

/** Each is a part of the one before. */
export const enum Share {
  All,
  Half,
  Eighth,
}

const STARTS = OFFSETS;
const STOPS = SYMBOLS;
const BORDERS = SPANS;

function markOpen<S extends Exact<Share>>(d: D, w: Uint8Array, end: Int<0, 8191>, share: S): void {
  "use noinline";
  check(w.length >= WORK);
  let before: u32 = 0,
    borrow = 0,
    word = 0;
  for (; 8 * word <= end; word += 4) {
    const at = 8 * word;
    const here = load(d, w, RANKS + at),
      next = load(d, w, RANKS + at + 1);
    let some = gtSigned(here, subSaturatedSigned(next, as8(splat32(d, 1))));
    if (share === Share.Eighth) {
      const third = load(d, w, RANKS + at + 2);
      some = and(andNot(some, gtSigned(next, third)), eq(and(xor(here, third), splat8(d, 3)), splat8(d, 0)));
    }
    const stops = load(d, w, BORDERS + at + 1);
    const last = signs(add(stops, stops));
    const open = last - signs(load(d, w, BORDERS + at)) - borrow;
    borrow = open < 0 ? 1 : 0;
    const mask = ((share === Share.All ? open : open & signs(some)) | last) >>> 0;
    store32(w, LISTED + word, before);
    store32(w, MASKS + word, mask);
    before = (before + ones(mask)) >>> 0;
  }
  clearEight(d, w, MASKS + word);
  clearEight(d, w, MASKS + word + 32);
}

/**
 * Lists open positions from `first` to `to`, and one for each of the chosen matches, which is noted in place of its symbols.
 * `first` and the ends of all but the last match are before the end of the chunk.
 */
export function listOpen(d: D, c: Stages, first: u32, to: u16, cut: u8, count: Count, share: Share): Count {
  const w = c.w,
    end = c.end & 8191;
  check(w.length >= WORK);
  // What a collision of hashes has turned up can end right behind its position.
  const from = count === 0 ? first : Math.min(first, (load16(w, CHOSEN_SPANS + 2) - MATCH_MIN) >>> 0);
  store32(w, CHOSEN_SPANS - 4, (from << 16) >>> 0);
  store32(w, CHOSEN_SPANS + 4 * count, to + cut);
  for (let at = 0; at <= 4 * count; at += 32) {
    const start = min32(shr(words(d, w, CHOSEN_SPANS + at - 4), 16), all(d, end));
    store(w, STARTS + at, start);
    store(w, STOPS + at, max32(min32(as32(subSaturated16(halves(d, w, CHOSEN_SPANS + at), pair(d, cut, 0xffff))), all(d, end - 1)), start));
  }
  for (let at = 0; at < end + 72; at += 32) clearEight(d, w, BORDERS + at);
  for (let at = 0; at < 4 * count; at += 4) {
    w[BORDERS + load16(w, STARTS + at)] = 128;
    w[BORDERS + 1 + load16(w, STOPS + at)] = 64;
  }
  w[BORDERS + load16(w, STARTS + 4 * count)] |= 128;
  w[BORDERS + 1 + load16(w, STOPS + 4 * count)] = 64;
  if (share === Share.All) markOpen(d, w, end, Share.All);
  else if (share === Share.Half) markOpen(d, w, end, Share.Half);
  else markOpen(d, w, end, Share.Eighth);

  let listed: Entry = 0;
  const list = (at: u16, positions: u32x8): void => {
    "use inline";
    const mask = w[MASKS + at];
    store(w, POSITIONS + listed, add(setBits(d, w, mask), positions));
    listed = (listed + 4 * onesOfEight(mask)) & ENTRY;
  };
  for (let group = 0; group <= end >> 3; group += 64) {
    const zero = splat8(d, 0);
    let used = (u64(same(load(d, w, MASKS + group), zero)) | wrapU64(u64(same(load(d, w, MASKS + group + 32), zero)) << 32n)) ^ ALL;
    if (popcount64(used) > 32) {
      let positions = all(d, 8 * group);
      for (let at = group; at < group + 64; at += 4) {
        for (const i of [0, 1, 2, 3] as const) {
          list(at + i, positions);
          positions = add(positions, all(d, 8));
        }
      }
      continue;
    }
    for (; used !== 0n; used &= used - 1n) {
      const at = group + (ctz64(used) & 63);
      list(at, all(d, 8 * at));
    }
  }
  return ((listed >> 2) - 1) & 8191;
}

/** The chosen matches become candidates whose end is known. */
export function rejoin(d: D, c: Stages, count: Count): void {
  "use noinline";
  const w = c.w;
  check(w.length >= WORK);
  for (let at = 0; at < 4 * count; at += 4) {
    const position = load16(w, SYMBOLS + at);
    const word = (position >> 5) * 4;
    const to = (4 * (load32(w, LISTED + word) + ones((load32(w, MASKS + word) & ((1 << position) - 1)) >>> 0))) & ENTRY;
    store32(w, POSITIONS + to, load32(w, CHOSEN_SPANS + at));
    store32(w, DISTANCES + to, -load32(w, CHOSEN_OFFSETS + at) >>> 0);
  }
}

/** The short distance at which most bytes repeat, or 0 */
export function findPeriod(d: D, c: Stages): Int<0, 15> {
  if (c.end < c.start + 256) return 0;
  const near = c.near,
    step = (c.end - c.start - 40) >> 2,
    first = ORIGIN + c.start + 8;
  check(near.length >= NEAR);
  let best = 80 << 4;
  for (const period of [1, 2, 3, 4, 8] as const) {
    let count = 0;
    for (const i of [1, 2, 3, 4] as const) count += ones(same(load(d, near, first + i * step), load(d, near, first + i * step - period)));
    best = Math.max(best, (count << 4) | (15 - period));
  }
  return (15 - (best & 15)) % 15;
}

const WINDOW = 30;
const BONUS = 16;
const MOST_STEPS = Math.trunc((2 * ROOM) / 24) - 1;
const NOTES = SYMBOLS;
const STEPS = POSITIONS;

function gather(d: D, w: Uint8Array, list: Int<0, 90000>, indices: Int<0, 128>): u32x8 {
  "use inline";
  check(w.length >= WORK);
  const one = (i: Int<0, 7>): u32 => load32(w, list + 4 * (load16(w, NOTES + indices + 4 * i) & 8191));
  return join(d, u32x4(one(0), one(1), one(2), one(3)), u32x4(one(4), one(5), one(6), one(7)));
}

/** The bit where four bytes in a row start that are the same */
function runIn(d: D, bits: u32x8): u32x8 {
  "use inline";
  const twos = and(bits, shr(bits, 1));
  const fours = or(and(and(twos, shr(twos, 2)), all(d, (1 << (WINDOW - 3)) - 1)), all(d, 1 << (WINDOW - 1)));
  return and(fours, sub(all(d, 0), fours));
}

/**
 * Moves the chosen matches to the spans and offsets, but prefers the last two offsets, or the last one and `period`.
 * Each lane goes through a part of them.
 */
export function preferRepeats(d: D, c: Stages, period: Int<0, 15>, count: Count): Count {
  const { w, near, bytes, base } = c,
    limit = c.longest;
  check(w.length >= WORK && near.length >= NEAR);
  const anchor = Math.max(c.anchor, base, 1);
  let covered = (anchor - base) >>> 0;
  store32(w, CHOSEN_SPANS - 4, (covered << 16) >>> 0);
  store32(w, CHOSEN_OFFSETS - 4, (c.recent - 1) >>> 0 < anchor ? c.recent : 1);
  store32(w, CHOSEN_OFFSETS - 8, (c.second - 1) >>> 0 < anchor ? c.second : 1);
  store32(w, CHOSEN_SPANS + 4 * count, 0);
  store32(w, CHOSEN_OFFSETS + 4 * count, 0);

  const each = all(d, Math.max((count + 7) >> 3, 4));
  let next = minSigned32(mul(iota(d, 0), each), all(d, count));
  const stop = minSigned32(add(next, each), all(d, count)),
    last = all(d, Math.min(limit - 31, c.end + 64));
  store(w, NOTES, next);
  let at = shr(gather(d, w, CHOSEN_SPANS - 4, 0), 16),
    recent = gather(d, w, CHOSEN_OFFSETS - 4, 0),
    second = gather(d, w, CHOSEN_OFFSETS - 8, 0),
    isUseful = all(d, 0);
  const periods = all(d, period),
    from = all(d, period - base),
    late = all(d, Math.min(Math.max(period - 1, 0), 2)),
    origin = all(d, base);
  let step = 0;
  for (; step < 96 * MOST_STEPS; step += 96) {
    if (period !== 0) second = choose(or(or(isUseful, eq(recent, periods)), gtSigned(from, at)), second, periods);
    const isActive = and(gtSigned(stop, next), gtSigned(last, at));
    if (bitsOfMask(isActive) === 0) break;
    store(w, NOTES, and(at, isActive));
    store(w, NOTES + 32, add(and(sub(at, recent), isActive), origin));
    store(w, NOTES + 64, add(and(sub(at, second), isActive), origin));
    store(w, NOTES + 96, next);
    for (const i of [0, 4, 8, 12, 16, 20, 24, 28] as const) {
      const window = load(d, near, ORIGIN + load16(w, NOTES + i)),
        a = load32(w, NOTES + 32 + i),
        b = load32(w, NOTES + 64 + i);
      check(isInside(a, bytes.length - 31) && isInside(b, bytes.length - 31));
      store32(w, NOTES + 128 + i, same(window, load(d, bytes, a)));
      store32(w, NOTES + 160 + i, same(window, load(d, bytes, b)));
    }
    const spans = gather(d, w, CHOSEN_SPANS, 96),
      offsets = gather(d, w, CHOSEN_OFFSETS, 96);
    const byRecent = words(d, w, NOTES + 128),
      bySecond = words(d, w, NOTES + 160);
    const recentRun = runIn(d, byRecent),
      secondRun = runIn(d, bySecond);
    const isSecond = gtSigned(recentRun, secondRun),
      run = minSigned32(recentRun, secondRun);
    const bits = and(choose(isSecond, bySecond, byRecent), all(d, (1 << WINDOW) - 1));
    const repeated = choose(isSecond, second, recent),
      after = andNot(add(bits, run), bits);
    const matchStart = maxSigned32(and(spans, all(d, 0xffff)), at),
      matchEnd = shr(spans, 16);
    const start = add(at, logs(d, run));
    let end = add(at, logs(d, after));
    const latest = minSigned32(add(add(matchStart, all(d, 2)), and(eq(repeated, periods), late)), add(at, all(d, WINDOW - 2)));
    const isEarly = and(isActive, gtSigned(latest, start));
    const isMatch = and(eq(repeated, offsets), gtSigned(end, matchStart));
    end = maxSigned32(end, and(matchEnd, isMatch));
    let goOn: u8 = bitsOfMask(andNot(and(shl(after, 1), isEarly), isMatch));
    if (goOn !== 0) {
      store(w, NOTES, end);
      store(w, NOTES + 32, repeated);
      for (; goOn !== 0; goOn &= goOn - 1) {
        const i = 4 * (lowest(goOn) & 7);
        store32(w, NOTES + i, extend(d, c, load16(w, NOTES + i), load32(w, NOTES + 32 + i), limit));
      }
      end = words(d, w, NOTES);
    }
    const repeats = and(isEarly, or(gtSigned(matchStart, start), gtSigned(end, sub(matchEnd, all(d, BONUS + 1)))));
    const fits = and(isActive, gtSigned(matchEnd, add(matchStart, all(d, 3))));
    const offset = choose(repeats, repeated, choose(fits, offsets, recent));
    at = choose(repeats, end, maxSigned32(and(matchEnd, fits), at));
    store(w, STEPS + step, or(choose(repeats, start, matchStart), shl(at, 16)));
    store(w, STEPS + step + 32, offset);
    store(w, STEPS + step + 64, and(or(repeats, fits), all(d, 4)));
    isUseful = repeats;
    second = choose(eq(offset, recent), second, recent);
    recent = offset;
    next = sub(next, and(isActive, gtSigned(add(at, all(d, 4)), matchEnd)));
  }

  store(w, NOTES, at);
  store(w, NOTES + 32, next);
  store(w, NOTES + 64, stop);
  let to: Entry = 0;
  for (let i = 0; i < 32; i += 4) {
    const before = to;
    let s = i;
    while (s < step && load16(w, STEPS + s + 2) < covered + MATCH_MIN) s += 96;
    for (; s < step; s += 96) {
      store32(w, SPANS + to, load32(w, STEPS + s));
      store32(w, OFFSETS + to, load32(w, STEPS + s + 32));
      to = (to + w[STEPS + s + 64]) & ENTRY;
    }
    covered = either(to !== before, load32(w, NOTES + i), covered);
    const end = 4 * (load16(w, NOTES + 64 + i) & 8191);
    for (let left = 4 * load16(w, NOTES + 32 + i); left < end; left += 4) {
      if (load16(w, CHOSEN_SPANS + left + 2) < covered + MATCH_MIN) continue;
      store32(w, SPANS + to, load32(w, CHOSEN_SPANS + left));
      store32(w, OFFSETS + to, load32(w, CHOSEN_OFFSETS + left));
      covered = load16(w, CHOSEN_SPANS + left + 2);
      to = (to + 4) & ENTRY;
    }
  }
  return to >> 2;
}
