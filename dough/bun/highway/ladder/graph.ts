"use dough";
// The matches that can start at each position, for the optimal parsers
import {
  add,
  and,
  andNot,
  as32,
  as64,
  as8,
  at128,
  check,
  eq,
  floatBits,
  gt,
  gtSigned,
  high,
  join,
  load,
  load16,
  load32,
  low,
  max32,
} from "dough";
import { maxSigned32, min32, or, permute32, prefetch, shl, shr, shrSigned, slide, splat16, store, store32, store64, sub } from "dough";
import { subSaturated, u32x4, widenTwice, xor, zipHigh, zipLow } from "dough";
import { all, bitsOfMask, iota, log2, onesOfEight, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { differences, logs, matchLen, matchLenBefore } from "./bytes.ts";
import { ALARMS, append, appendSetBits, ATTACHED, BACK, BELOW, BIAS, CLIMBERS, ENTRIES, FAR, FAR_ONES, FIRST, LEVELS } from "./layout.ts";
import { LONGEST, LONGEST_AT, NEAR, NODES, OFFERS, PAINTED, PLACE, SEED_DISTANCES, SEEDS, SHORTEST, SLOTS, SPAN, TAGS } from "./layout.ts";
import { VALID, WORK } from "./layout.ts";
import type { Job, List, Origin, Place, Position } from "./layout.ts";
import type { Rung, Rungs } from "./rungs.ts";
import { grow, indexAll, indexSome, mark, reachOf } from "./tables.ts";

const FORTH = 24;
const MARK_SHIFT = 12;
const NOWHERE = 1099511627775;

/** How many climb on, and how many have found nothing */
let climbing: Place = 0;
let misses: Place = 0;

/** Lists the new distances as seeds, whose number it returns, and who climbs on. */
function pick<F extends Exact<boolean>, O extends Exact<boolean>>(
  d: D,
  r: Job,
  rung: Rung,
  reach: u32,
  spacing: u8,
  first: Place,
  found: List,
  count: Place,
  isFirst: F,
  hasOlder: O,
): Place {
  "use noinline";
  const w = r.w;
  check(w.length >= WORK);
  const isOpen = all(d, rung.isOpen ? -1 : 0),
    origin = all(d, r.origin),
    beforeOrigin = all(d, r.origin + r.older.length),
    start = all(d, r.floor - r.origin),
    last = all(d, Math.min(r.end - FORTH - r.origin, SPAN)),
    least = all(d, (spacing << MARK_SHIFT) - 1),
    second = all(d, r.secondClass),
    third = all(d, r.thirdClass),
    most = all(d, reach);
  let seeds: Place = 0,
    climbers: Place = 0,
    hits = 0,
    place = iota(d, first);
  const some = (i: Place, exist: u8): void => {
    "use inline";
    const marked = isFirst ? or(shl(widenTwice(d, load(at128(d), w, LEVELS + i)), MARK_SHIFT), place) : words(d, w, CLIMBERS + 4 * i);
    const distance = words(d, w, found + 4 * i),
      at = max32(isFirst ? place : and(marked, all(d, PLACE)), start);
    const room = add(at, beforeOrigin);
    place = add(place, all(d, 8));
    const isValid = eq(min32(distance, min32(room, most)), distance);
    hits += onesOfEight(bitsOfMask(isValid) & exist);
    let isOld = or(eq(distance, words(d, w, found + 4 * i - 4)), eq(distance, all(d, 0)));
    if (!isFirst) isOld = or(isOld, eq(distance, words(d, w, BELOW + 4 * i)));
    let isSpecial = or(gt(distance, min32(sub(max32(room, all(d, BACK)), all(d, BACK)), all(d, FAR - 1))), gtSigned(at, last));
    if (hasOlder) {
      const position = add(at, origin);
      const straddles = gt(all(d, FORTH + BACK - 1), add(sub(position, distance), all(d, FORTH - 1)));
      isSpecial = or(isSpecial, or(gt(all(d, BACK), position), straddles));
    }
    const kind = add(and(gtSigned(distance, second), all(d, SPAN)), and(gtSigned(distance, third), all(d, SPAN)));
    const seed = xor(add(or(at, shl(at, 16)), kind), isSpecial),
      areNew = bitsOfMask(andNot(isValid, isOld)) & exist,
      goOn = bitsOfMask(and(or(isValid, isOpen), gtSigned(marked, least))) & exist;
    seeds = (seeds + append(d, w, areNew, SEEDS + 4 * seeds, seed, SEED_DISTANCES + 4 * seeds, distance)) & PLACE;
    climbers = (climbers + append(d, w, goOn, CLIMBERS + 4 * climbers, marked, BELOW + 4 * climbers, distance)) & PLACE;
  };
  if (isFirst) store64(w, LEVELS + count, 0n);
  else for (const list of [CLIMBERS, BELOW, ENTRIES] as const) store(w, list + 4 * count, all(d, 0));
  let i: Place = 0;
  for (; i + 8 <= count; i = (i + 8) & PLACE) some(i, 255);
  some(i, ((1 << (count - i)) - 1) & 255);
  rung.isOpen = hits * 2 >= count;
  misses = (count - hits) & PLACE;
  climbing = climbers;
  return seeds;
}

export function keyOf(r: Job, len: Position, distance: u32): u32 {
  if (distance < FAR) return (((len + 1) << 24) - distance) >>> 0;
  if (r.farCount === 4095) return 0;
  store32(r.w, FAR_ONES + 4 * r.farCount, distance);
  return (((len + 1) << 24) - FAR - r.farCount++) >>> 0;
}

/** Notes where the matches start that go through the seeds. If it `stops` at a long one, returns its seed. */
function measure<O extends Exact<boolean>>(d: D, r: Job, seeds: Place, stops: boolean, hasOlder: O): Position {
  "use noinline";
  const SOON = 12,
    KEYS = ENTRIES,
    LANES = SLOTS,
    { w, prefix, older, origin } = r;
  check(w.length >= WORK);
  const before = origin - BACK;
  for (const list of [KEYS, SEEDS, SEED_DISTANCES] as const) w.fill(0, list + 4 * seeds, list + 4 * (seeds + SOON));
  for (let i = 0; i < 4 * seeds; i += 4) {
    prefetch(d, prefix, origin + load16(w, SEEDS + i + 4 * SOON + 2) - load32(w, SEED_DISTANCES + i + 4 * SOON));
    const place = load16(w, SEEDS + i + 2);
    let same: u32 = 0xffffffff;
    if (place < 0x8000) {
      const at = before + place;
      const from = at - load32(w, SEED_DISTANCES + i);
      same =
        ~(hasOlder && from < 0 ? differences(d, prefix, at, older, older.length + from) : differences(d, prefix, at, prefix, from)) >>> 0;
    }
    store32(w, KEYS + i, same);
  }
  let number = splat16(at128(d), 0),
    unfinished = 0;
  for (let i = 0; i < 4 * seeds; i += 32) {
    const same = words(d, w, KEYS + i),
      given = words(d, w, SEEDS + i);
    const forth = shr(same, BACK),
      isSpecial = shrSigned(given, 31);
    const start = logs(d, add(shl(andNot(all(d, 255), same), 1), all(d, 1))),
      len = logs(d, andNot(add(forth, all(d, 1)), forth)),
      seed = xor(given, isSpecial);
    store(w, SEEDS + i, seed);
    store(w, LANES + i, sub(add(and(seed, all(d, 0xffff)), start), all(d, BACK)));
    store(w, KEYS + i, andNot(sub(shl(add(sub(len, start), all(d, BACK + 1)), 24), words(d, w, SEED_DISTANCES + i)), isSpecial));
    const goOn = bitsOfMask(or(eq(start, all(d, 0)), eq(len, all(d, FORTH))));
    unfinished = (unfinished + appendSetBits(d, w, TAGS + (unfinished & 8191), goOn, number)) & 8191;
    number = add(number, splat16(at128(d), 8));
  }
  let count = seeds,
    stop: Position = NOWHERE,
    longDistance = 0,
    longEnd = 0;
  for (let it = 0; it < unfinished; it += 2) {
    const i = load16(w, TAGS + it) & PLACE;
    const at = origin + load16(w, SEEDS + 4 * i + 2),
      distance = load32(w, SEED_DISTANCES + 4 * i);
    if (distance === longDistance && at < longEnd) continue;
    const len = matchLen(d, r, at, distance, LONGEST - BACK);
    const back = matchLenBefore(d, r, at, distance, Math.min(LONGEST - len, at - r.floor));
    longDistance = distance;
    longEnd = at + len;
    store32(w, LANES + 4 * i, (load16(w, SEEDS + 4 * i) - back) >>> 0);
    store32(w, KEYS + 4 * i, keyOf(r, len + back, distance));
    if (len !== LONGEST - BACK || !stops) continue;
    stop = at;
    count = (i + 1) & PLACE;
    break;
  }
  let best = r.best;
  for (let i = 0; i < 4 * count; i += 4) {
    const to = PAINTED + 4 * (load16(w, LANES + i) & 8191),
      key = load32(w, KEYS + i);
    store32(w, to, Math.max(load32(w, to), key));
    best = Math.max(best, key);
  }
  r.best = best;
  return stop;
}

/** Turns what a rung has found into keys for matches of its length, unchecked. */
function trust(d: D, r: Job, reach: u32, from: Position, to: Position): void {
  const w = r.w,
    end = (to - r.origin) & PLACE;
  check(w.length >= WORK);
  let room = iota(d, from + r.older.length);
  for (let i = (from - r.origin) & PLACE; i < end; i += 8) {
    const distance = words(d, w, SHORTEST + 4 * i);
    store(w, SHORTEST + 4 * i, and(sub(all(d, 4 << 24), distance), gt(min32(room, all(d, reach)), sub(distance, all(d, 1)))));
    room = add(room, all(d, 8));
  }
}

function shorter(keys: u32x8, by: u32x8): u32x8 {
  "use inline";
  return as32(subSaturated(as8(keys), as8(by)));
}

function findFarOnes(d: D, r: Job, from: Place, to: Place, classes: Int<1, 3>): void {
  "use cold";
  const w = r.w;
  check(w.length >= WORK);
  for (let i = from; i < to; i++) {
    for (let kind = 0; kind < classes; kind++) {
      const found = NODES + 32 * i + 20 + 4 * kind,
        offer = OFFERS + 4 * (SPAN * kind + i);
      const far = (-load32(w, found) - FAR) >>> 0;
      if (far >= r.farCount) continue;
      const distance = load32(w, FAR_ONES + 4 * far);
      store32(w, found, -distance >>> 0);
      w[offer] = BIAS + log2((distance + 3) >>> 0);
    }
  }
}

/** Spreads the matches over the positions that they cover. */
export function spread<C extends Exact<Int<1, 3>>>(d: D, r: Job, from: Place, to: Place, classes: C): void {
  "use noinline";
  const w = r.w,
    zero = all(d, 0),
    steps = shl(iota(d, 1), 24),
    across = join(d, u32x4(0xff000000, 0xff000000, 0xff000000, 0xff000000), u32x4(1 << 24, 2 << 24, 3 << 24, 4 << 24));
  check(w.length >= WORK);
  let first = zero,
    second = zero,
    third = zero,
    fresh = zero,
    longest = zero;
  const spreadIn = (kind: Int<0, 2>, i: Place, carried: u32x8): u32x8 => {
    "use inline";
    let keys = words(d, w, PAINTED + 4 * (SPAN * kind + i));
    fresh = max32(fresh, keys);
    keys = max32(keys, shorter(as32(slide(as8(zero), as8(keys), 12)), all(d, 1 << 24)));
    keys = max32(keys, shorter(as32(slide(as8(zero), as8(keys), 8)), all(d, 2 << 24)));
    keys = max32(keys, shorter(permute32(d, keys, all(d, 3)), across));
    return max32(keys, shorter(carried, steps));
  };
  const offer = (kind: Int<0, 2>, i: Place, keys: u32x8): u32x8 => {
    "use inline";
    const negated = or(keys, all(d, 0xff000000)),
      len = shr(keys, 24);
    const code = shr(floatBits(sub(all(d, 3), negated)), 23);
    store(w, OFFERS + 4 * (SPAN * kind + i), or(or(code, shl(len, 8)), shl(andNot(add(len, all(d, 1)), gtSigned(len, all(d, NEAR))), 22)));
    longest = maxSigned32(longest, len);
    return negated;
  };
  const put = (at: Int<0, 4200>, both: u64x4): void => {
    "use inline";
    store(w, NODES + 32 * at + 16, low(both));
    store(w, NODES + 32 * at + 144, high(both));
  };
  w.fill(0, LONGEST_AT + 4 * to, LONGEST_AT + 4 * to + 64);
  for (let i = from; i < to; i = (i + 8) & PLACE) {
    fresh = longest = zero;
    let b = zero,
      c = zero;
    const keys = spreadIn(0, i, first);
    first = permute32(d, keys, all(d, 7));
    const a = offer(0, i, max32(keys, words(d, w, SHORTEST + 4 * i)));
    if (classes > 1) {
      const more = spreadIn(1, i, second);
      second = permute32(d, more, all(d, 7));
      b = offer(1, i, more);
    }
    if (classes > 2) {
      const more = spreadIn(2, i, third);
      third = permute32(d, more, all(d, 7));
      c = offer(2, i, more);
    }
    store(w, LONGEST_AT + 4 * i, longest);
    const isFresh = gtSigned(shr(fresh, 24), all(d, NEAR));
    store(w, ALARMS + 4 * i, or(andNot(all(d, 0x80000000), gtSigned(longest, all(d, NEAR))), and(isFresh, all(d, 0x7fffffff))));
    const lower = as64(zipLow(zero, a)),
      upper = as64(zipHigh(zero, a)),
      otherLower = as64(zipLow(b, c)),
      otherUpper = as64(zipHigh(b, c));
    put(i, zipLow(lower, otherLower));
    put(i + 1, zipHigh(lower, otherLower));
    put(i + 2, zipLow(upper, otherUpper));
    put(i + 3, zipHigh(upper, otherUpper));
  }
  if (r.farCount !== 0) findFarOnes(d, r, from, to, classes);
}

/** What the first rung has found for the positions up to `end` */
export class Lookahead {
  origin: Origin = 0;
  end: Position = 0;
}

/** Paints the matches through the positions from `from` on. Up to where, which is less than `wanted` if a long match is there */
export function climb<O extends Exact<boolean>>(
  d: D,
  r: Job,
  ladder: Rungs,
  stores: boolean,
  ahead: Lookahead,
  from: Position,
  wanted: Position,
  hasOlder: O,
): Position {
  const CAUGHT_UP = 96,
    { w, origin } = r;
  const start = from - Math.min((ladder.index + from - ladder.next) >>> 0, from, CAUGHT_UP),
    first = stores ? FIRST : ATTACHED;
  let to = wanted,
    count: Place = (to - start) & PLACE,
    longest = 0;
  for (let k = 0; k < ladder.count; k++) {
    const rung = ladder.all[k];
    const reach = reachOf(r, ladder, rung),
      spacing = ladder.all[k + 1].spacing;
    longest = Math.max(longest, rung.len);
    if (k === 0) {
      if (from >= ahead.end) {
        ahead.origin = origin;
        ahead.end = to;
        indexAll(d, r, ladder, rung, stores, reach, start, to, first + 4 * (start - origin), VALID);
      }
      const found = first + 4 * (start - ahead.origin);
      store32(w, found - 4, 0);
      store32(w, found - 4 + 4 * (from - start), 0);
      mark(d, r, start, to);
      const seeds = pick(d, r, rung, reach, spacing, (start - origin) & PLACE, found, count, true, hasOlder);
      count = climbing;
      to = Math.min(to - 1, measure(d, r, seeds, stores, hasOlder)) + 1;
    } else if (rung.len === 3) {
      if (!stores) continue;
      indexAll(d, r, ladder, rung, stores, reach, start, to, SHORTEST + 4 * (start - origin), VALID);
      trust(d, r, reach, from, to + 2);
    } else {
      count = indexSome(d, r, origin, ladder, rung, stores, true, count, to);
      if (count === 0) continue;
      store32(w, ENTRIES - 4, 0);
      const seeds = pick(d, r, rung, reach, spacing, 0, ENTRIES, count, false, hasOlder);
      count = climbing;
      measure(d, r, seeds, false, hasOlder);
      if (stores) grow(d, ladder, rung, misses);
    }
  }
  ladder.next = (ladder.index + Math.min(to, Math.max(r.end + 1 - longest, 0))) >>> 0;
  return to;
}
