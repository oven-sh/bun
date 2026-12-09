"use dough";
// Chooses among matches that overlap
import {
  add,
  and,
  as32,
  as8,
  check,
  choose,
  either,
  floatBits,
  gtSigned,
  isInside,
  isZero,
  load,
  load16,
  load32,
  loadBlock,
  max32,
  min32,
  mul,
  popcount64,
  requires,
} from "dough";
import { shl, shr, shuffle, splat32, store, store16, store32, sub, topBits32 } from "dough";
import type { Cpu } from "dough";
import { squeeze32 } from "../simd/squeeze.ts";
import { FARS, NEXT, PREPARED, SAVED, SPANNED, SPANS, TAKEN_FARS, TAKEN_SPANS, WORK } from "./work.ts";

const LITERAL = 16;
const INDEX_BITS = 13;
const GROUP = 32;
const KEPT = 512;

type Index = Int<0, 8191>;
type Two<T> = [T, T];
type Three<T> = [T, T, T];

const NUMBERS: Inline<Uint32Array, 16> = new Uint32Array(16);
for (let i = 0; i < 16; i++) NUMBERS[i] = i;

/** A literal costs 16. */
export class Prices implements Value {
  shortest: Int<2, 8> = 3;
  /** In 256ths: of a match, and of each time that its distance doubles */
  match: u16 = 0;
  bit: u16 = 0;
  /** What a length adds, up to 15 and by what is above its lowest four bits */
  readonly lengths: Inline<Uint8Array, 32> = new Uint8Array(32);

  /** In sixteenths of a bit. `extraBits` are those of a length. */
  set(literal: u16, match: u16, extraBits: (length: u16) => u8): void {
    this.bit = Math.min(Math.trunc((LITERAL << 12) / Math.max(literal, 16)), 65535);
    this.match = Math.min((match * this.bit) >> 4, 65535);
    for (let i = 0; i < 16; i++) {
      this.lengths[i] = (extraBits(i) * this.bit) >> 8;
      this.lengths[16 + i] = (Math.max(extraBits(16 * i + 4) - extraBits(15), 0) * this.bit) >> 8;
    }
  }
}

/** For the group from `first` on, in the part that begins with `origin` */
function prepare<W extends Width>(
  d: Cpu<W>,
  work: Uint8Array,
  part: Int<0, 2>,
  origin: Index,
  first: Index,
  from: u16,
  limit: u16,
  prices: Prices,
): void {
  "use inline";
  check(work.length >= WORK);
  const all = (x: u32): U32<W> => splat32(d, x);
  const to = PREPARED + 1024 * part + (first & GROUP) * 16;
  const cut = all(load16(work, SPANS + 4 * origin - 2));
  for (let i = 0; i + d.bytes <= 4 * GROUP; i += d.bytes) {
    const at = SPANS + 4 * first + i;
    const spans = as32(load(d, work, at));
    const starts = max32(shr(spans, 16), all(from));
    const ends = min32(min32(and(spans, all(0xffff)), cut), sub(shr(as32(load(d, work, at - 4 * SPANNED)), 16), all(1)));
    const indices = add(load(d, NUMBERS, 0), all(first + (i >> 2)));
    const behind = shl(add(ends, all(1)), 16);
    let endsIn = indices;
    for (let later = at; later > at - 4 * SPANNED; later -= 32) {
      let isInside = all(0);
      for (const back of [1, 2, 3, 4, 5, 6, 7, 8] as const) {
        isInside = gtSigned(behind, as32(load(d, work, later - 4 * back)));
        endsIn = add(endsIn, isInside);
      }
      if (isZero(isInside)) break;
    }
    if (!isZero(sub(and(spans, all(0xffff)), ends))) store(work, at, choose(all(0xffff), ends, spans));
    store(work, to + 384 + i, shl(and(max32(endsIn, all(origin)), all(KEPT - 1)), 2));
    const lengths = sub(max32(ends, starts), starts);
    const short = shuffle(loadBlock(d, prices.lengths, 0), as8(min32(lengths, all(15))));
    const long = shuffle(loadBlock(d, prices.lengths, 16), as8(min32(shr(lengths, 4), all(15))));
    const doubled = sub(shr(floatBits(as32(load(d, work, FARS + 4 * first + i))), 23), all(127));
    const ofDistances = shr(add(mul(doubled, all(prices.bit)), all(prices.match)), 8);
    const costs = add(and(as32(add(short, long)), all(255)), max32(and(ofDistances, all(0xfff)), all((prices.shortest - 1) * LITERAL + 1)));
    const behindEnd = shl(sub(all(limit), ends), INDEX_BITS + 4);
    store(work, to + i, behindEnd);
    store(work, to + 128 + i, sub(add(behindEnd, shl(costs, INDEX_BITS)), indices));
    store(work, to + 256 + i, shl(sub(all(limit), starts), INDEX_BITS + 4));
    store(work, SAVED + 4096 * part + 4 * (first & (KEPT - GROUP)) + i, all(0x80000000));
  }
}

/** What is saved is above the index of the match with which it starts. */
function weigh(work: Uint8Array, part: Int<0, 2>, first: Index, i: Int<0, 31>, best: i32): i32 {
  "use inline";
  check(work.length >= WORK);
  const prepared = PREPARED + 1024 * part + (first & GROUP) * 16 + 4 * i;
  const saved = SAVED + 4096 * part + 4 * (first & (KEPT - GROUP)) + 4 * i;
  store32(work, saved + 4 * KEPT, best >>> 0);
  const other = SAVED + 4096 * part + (load16(work, prepared + 384) & (4 * KEPT - 4));
  const behind = Math.max(((load32(work, other) | 0) + (load32(work, prepared) | 0)) | 0, load32(work, other + 4 * KEPT) | 0);
  store16(work, NEXT + 2 * (first + i), behind & 0xffff);
  const lessLength = ((behind & -(1 << INDEX_BITS)) - (load32(work, prepared + 128) | 0)) | 0;
  store32(work, saved, lessLength >>> 0);
  return Math.max(best, (lessLength + (load32(work, prepared + 256) | 0)) | 0);
}

/** A group near `near` of which the first matches end in front of the group before, if there is one */
function gapNear(work: Uint8Array, near: Index): Index {
  requires(work.length >= WORK);
  for (const step of [0, 1, -1, 2, -2, 3, -3] as const) {
    const at = (near + step * GROUP) & (8192 - GROUP);
    if (Math.max(load16(work, SPANS + 4 * at), load16(work, SPANS + 4 * at + 4)) <= load16(work, SPANS + 4 * at - 2)) return at;
  }
  return near & (8192 - GROUP);
}

class Walk implements Value {
  constructor(
    readonly match: Index,
    readonly at: u16,
    readonly taken: Index,
  ) {}
}

function take(work: Uint8Array, walk: Walk, shortest: u8): Walk {
  "use inline";
  check(work.length >= WORK);
  const { match, at, taken } = walk;
  const start = Math.max(load16(work, SPANS + 4 * match + 2), at);
  const end = load16(work, SPANS + 4 * match);
  store32(work, TAKEN_SPANS + 4 * taken, ((start << 16) | end) >>> 0);
  store32(work, TAKEN_FARS + 4 * taken, load32(work, FARS + 4 * match));
  const isLong = end - start >= shortest;
  return new Walk(load16(work, NEXT + 2 * match) & 8191, isLong ? end : at, (taken + (isLong ? 1 : 0)) & 8191);
}

function move(work: Uint8Array, to: int, from: int, end: int): void {
  work.copyWithin(TAKEN_SPANS + 4 * to, TAKEN_SPANS + 4 * from, TAKEN_SPANS + 4 * end);
  work.copyWithin(TAKEN_FARS + 4 * to, TAKEN_FARS + 4 * from, TAKEN_FARS + 4 * end);
}

/** Of `count` matches from the one that starts last, takes those that save the most, and says how many they are. */
export function cheapest<W extends Width>(d: Cpu<W>, work: Uint8Array, count: Int<1, 8000>, from: u16, limit: u16, prices: Prices): Index {
  "use noinline";
  requires(work.length >= WORK);
  const none = (count + GROUP - 1) & -GROUP;
  for (let i = count; i < none + 2 * GROUP; i += d.bytes >> 2) {
    store(work, SPANS + 4 * i, splat32(d, (from << 16) >>> 0));
    store(work, FARS + 4 * i, splat32(d, 1));
  }
  store32(work, FARS, 1);
  const shortest = prices.shortest;
  if (count < 24 * GROUP) {
    let best: i32 = 0;
    prepare(d, work, 0, 0, 0, from, limit, prices);
    for (let first = 0; first < count; first += GROUP) {
      if (first + GROUP < count) prepare(d, work, 0, 0, first + GROUP, from, limit, prices);
      for (let i = 0; i < GROUP; i++) best = weigh(work, 0, first, i, best);
    }
    let walk = new Walk(best & 8191, from, 0);
    while (walk.match !== 0) walk = take(work, walk, shortest);
    return walk.taken;
  }
  // Each step waits for the one before it, so three parts take turns.
  const third = Math.trunc(count / 3);
  const origins: Three<Index> = [0, gapNear(work, third), gapNear(work, 2 * third)];
  const ends: Three<Index> = [origins[1], origins[2], none];
  const most = Math.max(ends[0], ends[1] - origins[1], ends[2] - origins[2]);
  let bests: Three<i32> = [0, 0, 0];
  for (let done = -GROUP; done < most; done += GROUP) {
    const since = done;
    // One that has finished goes on with what is not a match.
    const group = (part: Int<0, 2>, origin: Index, end: Index, ahead: Int<0, 32>): Index => {
      const at = origin + since + ahead;
      return (at < end ? at : none + ((at ^ none) & GROUP)) & 8191;
    };
    for (const part of [0, 1, 2] as const)
      prepare(d, work, part, origins[part], group(part, origins[part], ends[part], GROUP), from, limit, prices);
    if (done < 0) continue;
    const firsts = origins.map((origin, part) => group(part, origin, ends[part], 0)) as Three<Index>;
    for (let i = 0; i < GROUP; i++) {
      const at = i;
      bests = bests.map((best, part) => weigh(work, part, firsts[part], at, best)) as Three<i32>;
    }
  }
  // One that has finished goes on writing behind what it has taken.
  const firsts = ends.map((end, part) => (none - end + 2 - part) & 8191) as Three<Index>;
  let walks = bests.map((best, part) => new Walk(best & 8191, from, firsts[part])) as Three<Walk>;
  while ((walks[0].match | walks[1].match | walks[2].match) !== 0) walks = walks.map(walk => take(work, walk, shortest)) as Three<Walk>;
  move(work, walks[2].taken, firsts[1], walks[1].taken);
  const two = walks[2].taken + walks[1].taken - firsts[1];
  move(work, two, firsts[0], walks[0].taken);
  return (two + walks[0].taken - firsts[0]) & 8191;
}

/** The same in haste, from the first one on: it takes those for which the next ones do not make up. */
export function useful<W extends Width>(d: Cpu<W>, work: Uint8Array, count: Int<0, 8000>, from: u16, least: u8, perBit: u8): Index {
  "use noinline";
  requires(work.length >= WORK);
  const all = (x: u32): U32<W> => splat32(d, x);
  const lanes = d.bytes >> 2;
  // It is taken if less than the first is covered, which is the second then.
  const prepare = (first: Index, ring: Int<0, 30000>): void => {
    const spans = as32(load(d, work, SPANS + 4 * first));
    const ends = and(spans, all(0xffff));
    const doubled = sub(max32(shr(floatBits(as32(load(d, work, FARS + 4 * first))), 23), all(127)), all(127));
    const own = shr(add(mul(doubled, all(perBit)), all((least - 1) << 8)), 8);
    let last = sub(max32(ends, all(64)), max32(own, all(3)));
    for (const next of [1, 2, 3] as const) {
      const later = as32(load(d, work, SPANS + 4 * (first + next)));
      const further = sub(and(later, all(0xffff)), add(ends, all(1)));
      last = choose(gtSigned(all(0), further), last, min32(last, sub(shr(later, 16), min32(further, own))));
    }
    store(work, ring, and(last, and(gtSigned(last, shr(spans, 16)), gtSigned(ends, all(0)))));
    store(work, ring + 256, ends);
  };
  // Each step waits for the one before it, so two halves take turns.
  const half = (((count + 1) >> 1) + lanes - 1) & -lanes;
  for (let i = count; i < 2 * half + lanes; i += lanes) store(work, SPANS + 4 * (i & 8191), all(0));
  let one: u32 = from,
    other: u32 = from;
  let taken: Two<Index> = [0, half + lanes];
  // What is stored is loaded two vectors later, so as not to wait for it.
  for (let first = -lanes; first < half + 2 * lanes; first += lanes) {
    const ahead = first + lanes,
      done = first - 2 * lanes;
    if (ahead < half)
      for (const part of [0, 1] as const) prepare((ahead + part * half) & 8191, SAVED + 1024 * part + 4 * (ahead & (64 - lanes)));
    if (isInside(first, half)) {
      const ring = SAVED + 4 * (first & (64 - lanes));
      for (const k of [0, 16, 32, 48] as const) {
        if (k >= d.bytes) continue;
        for (const i of [0, 4, 8, 12] as const) {
          store32(work, ring + 512 + k + i, one);
          store32(work, ring + 1536 + k + i, other);
          one = either(one < load32(work, ring + k + i), load32(work, ring + 256 + k + i), one);
          other = either(other < load32(work, ring + 1024 + k + i), load32(work, ring + 1280 + k + i), other);
        }
      }
    }
    if (done < 0) continue;
    taken = taken.map((n, part) => {
      const at = 4 * ((done + part * half) & 8191),
        ring = SAVED + 1024 * part + 4 * (done & (64 - lanes));
      const spans = as32(load(d, work, SPANS + at)),
        covered = as32(load(d, work, ring + 512));
      const kept = topBits32(gtSigned(as32(load(d, work, ring)), covered));
      squeeze32(d, choose(all(0xffff), spans, shl(max32(shr(spans, 16), covered), 16)), kept, work, TAKEN_SPANS + 4 * n);
      squeeze32(d, as32(load(d, work, FARS + at)), kept, work, TAKEN_FARS + 4 * n);
      return (n + popcount64(kept)) & 8191;
    }) as Two<Index>;
  }
  let second = half + lanes;
  while (second < taken[1] && load16(work, TAKEN_SPANS + 4 * second) < one + 4) second++;
  store16(work, TAKEN_SPANS + 4 * second + 2, Math.max(load16(work, TAKEN_SPANS + 4 * second + 2), one & 0xffff));
  move(work, taken[0], second, taken[1]);
  return (taken[0] + taken[1] - second) & 8191;
}
