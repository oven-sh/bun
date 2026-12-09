"use dough";
// Finds what has come before, a batch of positions at a time.
import {
  add,
  and,
  andNot,
  as32,
  as8,
  at256,
  blocksBefore,
  check,
  choose,
  clz64,
  ctz64,
  eq,
  equalBits,
  floatBits,
  gt,
  gtSigned,
  int,
  isInside,
  lane,
  load,
  load16,
  load32,
  load64,
  min32,
  mul,
  or,
} from "dough";
import {
  permute32,
  pick32,
  popcount64,
  repeat,
  requires,
  shl,
  shr,
  shuffle,
  simd512,
  slide,
  splat32,
  store,
  store16,
  store32,
  sub,
  topBits32,
} from "dough";
import { u32x4, widest, withAvx2, withLane, wrapU64, xor } from "dough";
import type { Cpu } from "dough";
import { total } from "./lengths.ts";
import { squeeze32 } from "../simd/squeeze.ts";
import { cheapest, Prices } from "./choice.ts";
import { differing, endOfMatch } from "./comparing.ts";
import { hurry } from "./haste.ts";
import { Ladder, Span } from "./ladder.ts";
import { cheapestOfAll, THOROUGH, WORD_SHIFT } from "./thorough.ts";
import type { Way } from "./thorough.ts";
import { walk } from "./walking.ts";
import { BATCH, EQUAL, FARS, MOST_MATCHES, NEAR, NEWS_AT, NEWS_FAR, ORIGIN, RINGS, SPANS, TAKEN_FARS, TAKEN_SPANS, WORK } from "./work.ts";

/** So many bytes have to be there in front of the oldest, and behind the last. The first `ZEROED` of these are 0. */
export const FRONT = 64;
export const BACK = 256;
export const ZEROED = 96;
/** How far a match goes beyond its batch, unless it is the last */
export const OVERRUN = 288;
/** How far it goes at once from match to match */
export const STRETCH = 60000;
export const SLOTS = 65536;
/** An entry is the sum of a tag and a position, so that the difference between two tells about both. */
export const TAG = 0xff000000;
export const STAMPS = 1 << 24;
/** How many bytes in front of what has been found are compared */
const BEFORE = 8;
const GOES_ON = 0x80000000;
const GOES_BACK = 0x40000000;
export const ODD = 0x1e35a7bd;
/** For each table: slots, what goes there, and what has been there */
const RING = 512;
/** So many vectors later, what has been stored can be loaded without waiting. */
const EARLY = 2;
const LATE = 2;

const OVERLAPS: Inline<Uint32Array, 16> = new Uint32Array(16);
const NUMBERS: Inline<Uint32Array, 16> = new Uint32Array(16);
for (let i = 0; i < 16; i++) {
  OVERLAPS[i] = (i >> 2) + (i & 3);
  NUMBERS[i] = i;
}

type Three<T> = [T, T, T];
type Count = Int<1, 8000>;

/** A bit for each that is less than those before it and than `least`, and the least of all */
function lows<W extends Width>(d: Cpu<W>, v: U32<W>, least: U32<W>): [u64, U32<W>] {
  "use inline";
  const none = splat32(d, 0xffffffff);
  const more = withAvx2(d);
  let sofar = min32(v, as32(slide(blocksBefore(as8(none), as8(v)), as8(v), 12)));
  sofar = min32(sofar, as32(slide(blocksBefore(as8(none), as8(sofar)), as8(sofar), 8)));
  if (d.bytes > 16) sofar = min32(sofar, blocksBefore(none, sofar));
  if (d.bytes > 32) sofar = min32(sofar, blocksBefore(none, blocksBefore(none, sofar)));
  const before = min32(as32(slide(blocksBefore(as8(none), as8(sofar)), as8(sofar), 12)), least);
  return [
    topBits32(gt(before, v)),
    min32(least, more === null ? pick32(sofar, 3, 3, 3, 3) : permute32(more, sofar, splat32(d, (d.bytes >> 2) - 1))),
  ];
}

/** What `collect` leaves behind */
let news: Int<0, 8320> = 0;
let running: u32 = 0;

export const enum Search {
  Nothing,
  /** Of the same byte */
  Runs,
  Matches,
}

export class Finder {
  search: Search = Search.Matches;
  /** In haste, a position is looked up if it ranks below those that are so near. */
  radius: Int<0, 3> = 0;
  /** How many of the tables are used, and how long the strings are that they know, the longest first */
  used: Int<1, 3> = 1;
  readonly lengths: Inline<Uint8Array, 4> = new Uint8Array(4);
  /** How many bytes a match has to add, if there is no time to weigh them */
  hasty: u8 = 0;
  /** What is added to that each time that the distance doubles, in 256ths */
  perBit: u8 = 0;
  bits: Int<8, 16> = 15;
  window: u32 = 32768;
  readonly prices = new Prices();
  /** What is added to an index to make a position that only grows. What is not to be found any more is further away than `window`. */
  stamp: u32 = 0;
  /** Where in the bytes the positions of the last batch count from */
  base: usize = 0;
  /** How far its last match goes beyond where it is said to end */
  extra: usize = 0;
  /** Up to where in the bytes its matches go */
  covered: usize = 0;
  /** The distance of that match if it goes on so far, or else more than any */
  farthest: u32 = 0;
  candidates: int = 0;
  /** For going from match to match: the latest distances, how long a match has to be at least that repeats one, and whether few positions are looked up */
  recent: u32 = 0;
  second: u32 = 0;
  repeatsFrom: Int<3, 4> = 4;
  isThin = false;
  /** It does not look for others if a distance can be repeated soon. */
  hurries = false;
  sign: u8 = 0;
  /** The bits of it that count */
  rarity: u8 = 31;
  /** How far that has come */
  looked: usize = 0;
  /** Of those that have been taken: how many bytes they stand for, how many are short, and how many are as far away as one of the two before */
  matched: int = 0;
  short: int = 0;
  repeating: int = 0;
  tables = new Uint32Array(0);
  readonly ladder = new Ladder();

  /**
   * Puts the positions from `first` to `last` in the tables, and notes where what has been there is another distance away than for the one before.
   * It says how far it has come, which is not as far if a long match goes on.
   */
  private collect<W extends Width>(
    d: Cpu<W>,
    used: Int<1, 3>,
    bytes: Uint8Array,
    work: Uint8Array,
    tables: Uint32Array,
    first: u16,
    last: u16,
  ): u16 {
    "use inline";
    check(work.length >= WORK && tables.length >= used * SLOTS);
    const all = (x: u32): U32<W> => splat32(d, x);
    const lanes = d.bytes >> 2;
    const step = lanes;
    const base = this.base;
    const more = withAvx2(d);
    const overlaps = load(d, OVERLAPS, 0);
    const starts = repeat(d, u32x4(0, 0x01010101, 0x02020202, 0x03030303));
    const bits = this.bits;
    const window = all(this.window);
    const origin = all((this.stamp + base) >>> 0);
    let stamps = add(add(origin, all(first)), load(d, NUMBERS, 0));
    let before = all(running);
    let count = news;
    let quiet = 0;
    const pattern = (length: u8, skipped: int): U32<W> =>
      add(starts, all(length < 4 ? 0x02010080 : (0x03020100 + 0x01010101 * (skipped & 15)) >>> 0));
    const lengths: Three<u8> = [this.lengths[0], this.lengths[1], this.lengths[2]];
    const heads = lengths.map(length => pattern(length, 0)) as Three<U32<W>>;
    const tails = lengths.map(length => pattern(length, length - 4)) as Three<U32<W>>;
    const isLong = this.lengths[0] > 8;
    let at: int = first - EARLY * step;
    for (let turn: u16 = 0; at < last + LATE * step && count <= 8256; at += step, turn = (turn + d.bytes) & 0xffff) {
      const ahead = base + at + EARLY * step;
      if (isInside(ahead, bytes.length - 71)) {
        const loaded = load(d, bytes, ahead);
        const some = more === null ? loaded : as8(permute32(more, as32(loaded), overlaps));
        const word = (places: U32<W>): U32<W> => as32(shuffle(some, as8(places)));
        for (const t of [0, 1, 2] as const) {
          if (t >= used) break;
          let gram = add(mul(word(tails[t]), all(ODD)), word(heads[t]));
          if (t === 0 && isLong) gram = add(mul(gram, all(ODD)), word(add(starts, all(0x07060504))));
          const hash = mul(gram, all(ODD));
          const to = RINGS + 3 * t * RING + ((turn + EARLY * d.bytes) & (RING - d.bytes));
          store(work, to, shr(hash, (32 - bits) & 31));
          store(work, to + RING, add(and(shl(hash, bits), all(TAG)), stamps));
        }
        stamps = add(stamps, all(step));
      }
      if (isInside(at - first, last - first)) {
        for (const t of [0, 1, 2] as const) {
          if (t >= used) break;
          for (const k of [0, 16, 32, 48] as const) {
            if (k >= d.bytes) break;
            const from = RINGS + 3 * t * RING + (turn & (RING - d.bytes)) + k;
            let old = u32x4(0, 0, 0, 0);
            for (const i of [0, 2] as const) {
              const entries = load64(work, from + RING + 4 * i);
              const one = t * SLOTS + load16(work, from + 4 * i);
              old = withLane(old, i, tables[one]);
              tables[one] = int(entries & 0xffffffffn);
              const other = t * SLOTS + load16(work, from + 4 * i + 4);
              old = withLane(old, i + 1, tables[other]);
              tables[other] = int(entries >> 32n);
            }
            store(work, from + 2 * RING, old);
          }
        }
      }
      if (at < first + LATE * step) continue;
      const done = RINGS + ((turn - LATE * d.bytes) & (RING - d.bytes));
      const positions = sub(as32(load(d, work, done + RING)), origin);
      let far = all(0);
      for (const t of [0, 1, 2] as const) {
        if (t >= used) break;
        const back = sub(as32(load(d, work, done + (3 * t + 1) * RING)), as32(load(d, work, done + (3 * t + 2) * RING)));
        const near = and(back, eq(min32(back, window), back));
        far = t === 0 ? near : or(far, and(near, eq(far, all(0))));
      }
      const previous = as32(slide(blocksBefore(as8(before), as8(far)), as8(far), 12));
      const fresh = topBits32(or(eq(far, all(0)), eq(far, previous))) ^ (d.bytes === 64 ? 0xffffn : d.bytes === 32 ? 0xffn : 0xfn);
      squeeze32(d, positions, fresh, work, NEWS_AT + 4 * count);
      squeeze32(d, far, fresh, work, NEWS_FAR + 4 * count);
      count += popcount64(fresh) & 31;
      before = far;
      quiet = fresh === 0n ? quiet + step : 0;
      if (quiet < 64) continue;
      quiet = 0;
      const distance = lane(far, (lanes - 1) & 15);
      const here = base + at;
      if (distance === 0 || here < distance || here + 192 > bytes.length) continue;
      if (
        (differing(d, bytes, here, here - distance) |
          differing(d, bytes, here + 64, here + 64 - distance) |
          differing(d, bytes, here + 128, here + 128 - distance)) ===
        0n
      )
        break;
    }
    news = count;
    running = lane(before, (lanes - 1) & 15);
    return at & 0xffff;
  }

  private collectAll<W extends Width>(d: Cpu<W>, bytes: Uint8Array, work: Uint8Array, last: u16): void {
    "use noinline";
    const { used, tables, base } = this;
    news = running = 0;
    for (let at: u16 = ORIGIN; at < last;) {
      if (used === 1) at = this.collect(d, 1, bytes, work, tables, at, last);
      else if (used === 2) at = this.collect(d, 2, bytes, work, tables, at, last);
      else at = this.collect(d, 3, bytes, work, tables, at, last);
      // Little is lost without the middle of a long match.
      if (at < last)
        at = Math.max(endOfMatch(d, bytes, base + at, base + last, running) - base - 16 - (running < 64 ? running : 0), at + 64) & 0xffff;
    }
  }

  /** Notes which of 32 bytes around each are the same. */
  private compare<W extends Width>(d: Cpu<W>, bytes: Uint8Array, work: Uint8Array): void {
    "use noinline";
    requires(work.length >= WORK);
    const room = bytes.length - 31;
    const count = news;
    // One that is too far away is not kept.
    for (let i = 0; i < count; i += d.bytes >> 2) {
      const here = add(and(as32(load(d, work, NEWS_AT + 4 * i)), splat32(d, 0xffff)), splat32(d, (this.base - BEFORE) >>> 0));
      store(work, EQUAL + 4 * i, sub(here, min32(as32(load(d, work, NEWS_FAR + 4 * i)), here)));
    }
    for (let i = 0; i < count; i++) {
      const here = NEAR - BEFORE + load16(work, NEWS_AT + 4 * i);
      const there = load32(work, EQUAL + 4 * i);
      check(isInside(there, room));
      let equal = equalBits(load(d, work, here), load(d, bytes, there));
      if (d.bytes === 16) equal |= wrapU64(equalBits(load(d, work, here + 16), load(d, bytes, there + 16)) << 16n);
      store32(work, EQUAL + 4 * i, int(equal & 0xffffffffn));
    }
  }

  /** Where they start and end, and their distances with a note if they go further */
  private measure<W extends Width>(d: Cpu<W>, at: U32<W>, far: U32<W>, equal: U32<W>, floor: U32<W>, limit: u16): Three<U32<W>> {
    "use inline";
    const all = (x: u32): U32<W> => splat32(d, x);
    const differing = xor(equal, all(0xffffffff));
    const later = or(shr(differing, BEFORE), all(1 << (32 - BEFORE)));
    const first = and(later, sub(all(0), later));
    const earlier = or(and(shl(differing, 1), all((2 << BEFORE) - 1)), all(1));
    const unlimited = add(sub(at, all(127 + BEFORE)), shr(floatBits(earlier), 23));
    const lowest = add(far, floor);
    const end = min32(add(sub(at, all(127)), shr(floatBits(first), 23)), all(limit));
    const noted = or(or(far, and(shl(first, BEFORE - 1), all(GOES_ON))), and(eq(earlier, all(1)), all(GOES_BACK)));
    return [choose(gtSigned(lowest, unlimited), lowest, unlimited), end, noted];
  }

  private floor<W extends Width>(d: Cpu<W>, oldest: usize): U32<W> {
    "use inline";
    return splat32(d, Math.max(oldest - this.base, -(1 << 30)) >>> 0);
  }

  /** Keeps those that start before all that are behind them, from the last one on. It says how many these are, with an empty one at `limit`. */
  private sift<W extends Width>(d: Cpu<W>, work: Uint8Array, oldest: usize, limit: u16): Count {
    "use noinline";
    requires(work.length >= WORK);
    const all = (x: u32): U32<W> => splat32(d, x);
    const lanes = d.bytes >> 2;
    const more = withAvx2(d);
    const backwards = sub(all(lanes - 1), load(d, NUMBERS, 0));
    const turned = (at: Int<0, 250000>): U32<W> =>
      more === null ? pick32(as32(load(d, work, at)), 3, 2, 1, 0) : permute32(more, as32(load(d, work, at)), backwards);
    const floor = this.floor(d, oldest);
    const shortest = all(this.prices.shortest);
    let count = 1;
    let least = all(limit);
    store32(work, SPANS, ((limit << 16) | limit) >>> 0);
    store32(work, FARS, 0);
    for (const at of [NEWS_AT, NEWS_FAR, EQUAL] as const) store(work, at + 4 * news, all(0));
    for (let i = news & -lanes; i >= 0 && count + lanes <= MOST_MATCHES; i -= lanes) {
      const [start, end, noted] = this.measure(
        d,
        and(turned(NEWS_AT + 4 * i), all(0xffff)),
        turned(NEWS_FAR + 4 * i),
        turned(EQUAL + 4 * i),
        floor,
        limit,
      );
      const [kept, leastThen] = lows(d, or(start, gtSigned(add(start, shortest), end)), least);
      squeeze32(d, or(shl(start, 16), end), kept, work, SPANS + 4 * count);
      squeeze32(d, noted, kept, work, FARS + 4 * count);
      least = leastThen;
      count += popcount64(kept) & 31;
    }
    store(work, FARS + 4 * count, all(0));
    return count;
  }

  /** Finds out how far those go for which that is not known yet. */
  private extend<W extends Width>(d: Cpu<W>, bytes: Uint8Array, work: Uint8Array, count: Int<0, 8000>, oldest: usize, limit: u16): void {
    "use noinline";
    requires(work.length >= WORK);
    const base = this.base;
    let on = 0;
    let back = 0;
    for (let i = 0; i < count && on <= BATCH && back <= BATCH; i += d.bytes >> 2) {
      const marked = as32(load(d, work, FARS + 4 * i));
      const indices = add(load(d, NUMBERS, 0), splat32(d, i));
      squeeze32(d, indices, topBits32(marked), work, NEWS_AT + 4 * on);
      squeeze32(d, indices, topBits32(shl(marked, 1)), work, NEWS_FAR + 4 * back);
      store(work, FARS + 4 * i, and(marked, splat32(d, GOES_BACK - 1)));
      on += popcount64(topBits32(marked)) & 31;
      back += popcount64(topBits32(shl(marked, 1))) & 31;
    }
    for (let i = 0, patience = 4 * BATCH; i < on && patience > 0; i++) {
      const match = load16(work, NEWS_AT + 4 * i) & 8191;
      const far = load32(work, FARS + 4 * match);
      const from = base + load16(work, SPANS + 4 * match);
      const end = endOfMatch(d, bytes, from, base + limit, far);
      store16(work, SPANS + 4 * match, (end - base) & 0xffff);
      patience -= end - from + 32;
    }
    for (let i = 0; i < back; i++) {
      const match = load16(work, NEWS_FAR + 4 * i) & 8191;
      const start = load16(work, SPANS + 4 * match + 2);
      const here = base + start - 64;
      const there = here - load32(work, FARS + 4 * match);
      if (!isInside(here, bytes.length - 63) || !isInside(there, bytes.length - 63)) continue;
      store16(
        work,
        SPANS + 4 * match + 2,
        (start - Math.min(clz64(differing(d, bytes, here, there)), there + 64 - oldest, start - 1)) & 0xffff,
      );
    }
  }

  /** Leaves out those that do not start first any more, and those that are within the next one. */
  private thin<W extends Width>(d: Cpu<W>, work: Uint8Array, count: Count, limit: u16): Count {
    "use noinline";
    requires(work.length >= WORK);
    const all = (x: u32): U32<W> => splat32(d, x);
    let left = 1;
    let least = all(limit);
    store(work, SPANS + 4 * count, all(0xffff0000));
    store(work, SPANS + 4 * count + d.bytes, all(0xffff0000));
    for (let i = 1; i < count && left <= i; i += d.bytes >> 2) {
      const spans = as32(load(d, work, SPANS + 4 * i));
      const next = as32(load(d, work, SPANS + 4 * i + 4));
      const [first, leastThen] = lows(d, shr(spans, 16), least);
      const isWithin = andNot(gtSigned(shr(spans, 16), shr(next, 16)), gt(shl(spans, 16), shl(next, 16)));
      const kept = first & (topBits32(isWithin) ^ 0xffffn);
      squeeze32(d, as32(load(d, work, FARS + 4 * i)), kept, work, FARS + 4 * left);
      squeeze32(d, spans, kept, work, SPANS + 4 * left);
      least = leastThen;
      left += popcount64(kept) & 31;
    }
    return left;
  }

  /**
   * Chooses matches that start from `from` on. The positions from `first` to `last`, at most a batch, are looked up. The bytes go from `oldest` to `end`.
   * It says how many there are at `TAKEN_SPANS` and `TAKEN_FARS`.
   */
  find(bytes: Uint8Array, work: Uint8Array, oldest: usize, first: usize, from: usize, last: usize, end: usize): Int<0, 8191> {
    if (work.length < WORK) return 0;
    const base = (this.base = first - ORIGIN);
    const limit = Math.min(end - base, ORIGIN + BATCH + OVERRUN) & 0xffff;
    return widest(d => {
      this.extra = this.covered = this.matched = this.short = this.repeating = 0;
      this.farthest = STAMPS;
      if (this.hasty > 0)
        return this.follow(d, bytes, work, hurry(d, this, bytes, work, oldest, (from - base) & 0xffff, last - base, limit), limit, end);
      this.collectAll(d, bytes, work, (last - base) & 0xffff);
      if (from >= last) return 0;
      for (let i = 0; i < limit + 32 && base + i + d.bytes <= bytes.length; i += d.bytes) store(work, NEAR + i, load(d, bytes, base + i));
      const most = simd512();
      if (most !== null) this.compare(at256(most), bytes, work);
      else this.compare(d, bytes, work);
      const count = this.sift(d, work, oldest, limit);
      this.candidates = count - 1;
      this.extend(d, bytes, work, count, oldest, limit);
      const taken = cheapest(d, work, this.thin(d, work, count, limit), (from - base) & 0xffff, limit, this.prices);
      return this.follow(d, bytes, work, taken, limit, end);
    });
  }

  /** The same in steps. The first says how long the longest match is. */
  climb(bytes: Uint8Array, room: Uint8Array, oldest: usize, first: usize, from: usize, last: usize, limit: usize): u8 {
    const base = (this.base = first - ORIGIN);
    const within = (at: usize): Int<0, 8704> => Math.min(Math.max(at - base, 0), 8704);
    const origin = (this.stamp + base) >>> 0;
    const span = new Span(base, origin, this.window, base - oldest, ORIGIN, within(from), within(last), within(limit));
    return widest(d => this.ladder.climb(d, bytes, room, span));
  }

  weigh(bytes: Uint8Array, room: Uint8Array, work: Uint8Array, way: Way, isBrotli: boolean, end: usize): Int<0, 8191> {
    check(room.length >= THOROUGH && work.length >= WORK);
    this.extra = this.covered = this.matched = this.short = this.repeating = 0;
    this.farthest = STAMPS;
    return widest(d => {
      const taken = isBrotli
        ? cheapestOfAll(d, true, bytes, this.base, room, work, way)
        : cheapestOfAll(d, false, bytes, this.base, room, work, way);
      return this.follow(d, bytes, work, taken, way.limit, end);
    });
  }

  /** The same from match to match, until there are about `room` literals */
  walk(bytes: Uint8Array, work: Uint8Array, oldest: usize, from: usize, last: usize, end: usize, room: int): Int<0, 8191> {
    const base = (this.base = from - ORIGIN);
    const limit = Math.min(end - base, STRETCH + 2 * OVERRUN) & 0xffff;
    this.extra = this.covered = this.matched = this.short = this.repeating = 0;
    if (work.length < WORK) return 0;
    return widest(d => this.follow(d, bytes, work, walk(d, this, bytes, work, oldest, from, last, base + limit, room), limit, end));
  }

  private survey<W extends Width>(d: Cpu<W>, work: Uint8Array, taken: Int<1, 8191>): void {
    requires(work.length >= WORK);
    const all = (x: u32): U32<W> => splat32(d, x);
    let matched = all(0),
      short = matched,
      repeating = matched;
    for (let i = 0; i < taken; i += d.bytes >> 2) {
      const isThere = gt(all(taken), add(load(d, NUMBERS, 0), all(i)));
      const spans = as32(load(d, work, TAKEN_SPANS + 4 * i)),
        far = as32(load(d, work, TAKEN_FARS + 4 * i));
      const lengths = and(sub(and(spans, all(0xffff)), shr(spans, 16)), isThere);
      matched = add(matched, lengths);
      short = sub(short, and(gt(all(8), lengths), isThere));
      repeating = sub(
        repeating,
        and(or(eq(far, as32(load(d, work, TAKEN_FARS + 4 * i - 4))), eq(far, as32(load(d, work, TAKEN_FARS + 4 * i - 8)))), isThere),
      );
    }
    this.matched = total(d, matched);
    this.short = total(d, short);
    this.repeating = total(d, repeating);
    this.recent = load32(work, TAKEN_FARS + 4 * taken - 4);
  }

  private follow<W extends Width>(
    d: Cpu<W>,
    bytes: Uint8Array,
    work: Uint8Array,
    taken: Int<0, 8191>,
    limit: u16,
    end: usize,
  ): Int<0, 8191> {
    requires(work.length >= WORK);
    if (taken === 0) return 0;
    this.survey(d, work, taken);
    this.covered = this.base + load16(work, TAKEN_SPANS + 4 * taken - 4);
    if (this.covered !== this.base + limit || this.recent >= 1 << WORD_SHIFT) return taken;
    this.farthest = this.recent;
    this.covered = endOfMatch(d, bytes, this.base + limit, end, this.farthest);
    this.extra = this.covered - this.base - limit;
    return taken;
  }

  /** The same without tables */
  findRuns(bytes: Uint8Array, work: Uint8Array, oldest: usize, from: usize, last: usize, end: usize): Int<0, 8191> {
    const base = (this.base = from - ORIGIN);
    this.extra = this.covered = this.matched = this.short = this.repeating = 0;
    if (this.search === Search.Nothing || work.length < WORK) return 0;
    const limit = Math.min(end - base, ORIGIN + BATCH + OVERRUN) & 0xffff;
    return widest(d => {
      let taken = 0;
      for (let at = Math.max(from, oldest + 1); at < last && at + 64 <= bytes.length && taken < MOST_MATCHES;) {
        const other = differing(d, bytes, at, at - 1);
        const start = at + Math.min(ctz64((other | (other >> 1n) | (other >> 2n)) ^ 0xffffffffffffffffn), 62);
        const stop = start < last ? endOfMatch(d, bytes, start, base + limit, 1) : start;
        store32(work, TAKEN_SPANS + 4 * taken, (((start - base) << 16) | (stop - base)) >>> 0);
        store32(work, TAKEN_FARS + 4 * taken, 1);
        if (stop - start >= 3) taken++;
        at = stop - start >= 3 ? stop : Math.max(start, at + 1);
      }
      return this.follow(d, bytes, work, taken, limit, end);
    });
  }
}
