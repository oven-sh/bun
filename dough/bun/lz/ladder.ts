"use dough";
// All matches that are worth a thought: the nearest for each of some lengths
import {
  add,
  and,
  andNot,
  as32,
  as8,
  blocksBefore,
  check,
  clz64,
  ctz64,
  eq,
  gt,
  gtSigned,
  isInside,
  load,
  load32,
  max32,
  min32,
} from "dough";
import { mul, or, permute32, popcount64, repeat, requires, shl, shr, shuffle, slide, splat32, store, store32 } from "dough";
import { sub, topBits32, u64, u8x16, withAvx2, wrapU64 } from "dough";
import type { Cpu } from "dough";
import { squeeze32 } from "../simd/squeeze.ts";
import { differing, endOfMatch, startOfMatch } from "./comparing.ts";
import { ODD, TAG } from "./finder.ts";
import { total } from "./lengths.ts";
import { BATCH } from "./work.ts";

/** Four bytes for each position. Not a multiple of the size of a page, or the lists compete for the same places in the cache. */
export const EACH = 4 * (BATCH + 1104);
/** For each position: four bytes, what stands for eight, and for as many as the rung is for */
const FOURS = 0;
const EIGHTS = FOURS + EACH;
const GRAMS = EIGHTS + EACH;
/** For those that are looked up: the slot, what goes there, and what has been there */
const PLACES = GRAMS + EACH;
const ENTRIES = PLACES + EACH;
const FORMER = ENTRIES + EACH;
/** By position: the distance that the rung below has found */
const BELOW = FORMER + EACH;
/** For each class of distances, by position: of the matches that start there the longest. One more than the length is in the highest byte, and the distance has been subtracted. */
export const PAINTED = BELOW + EACH;
export const LADDER = PAINTED + 4 * 65536 + 64;
export const LONGEST = 254;
/** How many of the 64 bytes that are compared at first are in front */
export const BEFORE = 16;
/** Above a position, if that may go too far */
const SPECIAL = 0x80000000;
const OVERLAPS: Inline<Uint32Array, 16> = new Uint32Array(16);
const NUMBERS: Inline<Uint32Array, 16> = new Uint32Array(16);
for (let i = 0; i < 16; i++) {
  OVERLAPS[i] = (i >> 2) + (i & 3);
  NUMBERS[i] = i;
}

type Position = Int<0, 8704>;

/** See `Finder.find`. Positions count from `base`, which `origin` stands for in the tables, and which so many bytes are `behind`. */
export class Span implements Value {
  constructor(
    readonly base: usize,
    readonly origin: u32,
    readonly window: u32,
    readonly behind: int,
    readonly first: Position,
    readonly from: Position,
    readonly last: Position,
    readonly limit: Position,
  ) {}
}

export class Ladder {
  tables = new Uint32Array(0);
  private lengths: Int<3, 32>[] = [];
  private bits: Int<8, 22> = 8;
  /** The lowest may be left out. */
  lowest: Int<0, 1> = 0;
  /** Of what is within a long match, samples will do. */
  isBrief = false;
  /** Whether positions get above the second rung without having been found there */
  private isOpen = false;
  private best: u32 = 0;

  /** For so many bytes */
  setUp(depth: Int<0, 2>, size: int): void {
    this.lengths = depth === 0 ? [3, 4, 8, 16] : depth === 1 ? [3, 4, 7, 12, 20] : [3, 4, 7, 11, 15, 22, 30];
    this.bits = Math.min(Math.max((size <= 1 << 17 ? 32 : depth === 2 ? 31 : 30) - Math.clz32(Math.min(size, 1 << 30)), 10), 22);
    let slots = 0;
    for (let rung = 0; rung < this.lengths.length; rung++) slots += 1 << this.bitsOf(rung);
    if (this.tables.length < slots) this.tables = new Uint32Array(slots);
  }

  /** Of long strings, one in `1 << that` is enough. */
  private rarity(rung: int): Int<0, 2> {
    return this.lengths[rung] < 13 ? 0 : this.lengths[rung] < 16 ? 1 : 2;
  }

  private bitsOf(rung: int): Int<6, 22> {
    return Math.min(this.bits - this.rarity(rung), Math.min(9 + 2 * this.lengths[rung], 22));
  }

  private read<W extends Width>(d: Cpu<W>, bytes: Uint8Array, room: Uint8Array, base: usize, first: Position, last: Position): void {
    requires(room.length >= LADDER);
    const more = withAvx2(d);
    const places = repeat(d, u8x16(0, 1, 2, 3, 1, 2, 3, 4, 2, 3, 4, 5, 3, 4, 5, 6));
    for (let at = first; at < last + 80 && base + at + d.bytes <= bytes.length; at += d.bytes >> 2) {
      const some = load(d, bytes, base + at);
      store(room, FOURS + 4 * at, shuffle(more === null ? some : as8(permute32(more, as32(some), load(d, OVERLAPS, 0))), places));
    }
    for (let at = first; at < last + 48; at += d.bytes >> 2)
      store(
        room,
        EIGHTS + 4 * at,
        add(mul(as32(load(d, room, FOURS + 4 * at)), splat32(d, ODD)), as32(load(d, room, FOURS + 4 * at + 16))),
      );
  }

  /** It says how many are to be looked up. */
  private hash<W extends Width>(d: Cpu<W>, room: Uint8Array, rung: int, origin: u32, first: Position, last: Position): Position {
    requires(room.length >= LADDER);
    const all = (x: u32): U32<W> => splat32(d, x);
    const length = this.lengths[rung];
    const bits = this.bitsOf(rung);
    const added = rung > 0 && length - this.lengths[rung - 1] > 4 ? EIGHTS + 4 * ((length - 8) & 31) : FOURS + 4 * Math.max(length - 4, 0);
    const rare = all(((1 << (this.isBrief ? 4 : this.rarity(rung))) - 1) << 20);
    let count = 0;
    for (let at = first; at < last && count <= at; at += d.bytes >> 2) {
      const four = as32(load(d, room, FOURS + 4 * at));
      const gram =
        rung > 1
          ? add(mul(as32(load(d, room, GRAMS + 4 * at)), all(ODD)), as32(load(d, room, added + 4 * at)))
          : length === 3
            ? shl(four, 8)
            : four;
      const hash = mul(gram, all(ODD));
      const here = add(load(d, NUMBERS, 0), all(at));
      const stays = rung <= 1 || this.isOpen || this.isBrief ? all(0) : eq(as32(load(d, room, BELOW + 4 * at)), all(0));
      const picked = topBits32(andNot(and(eq(and(mul(four, all(ODD)), rare), all(0)), gt(all(last), here)), stays));
      store(room, GRAMS + 4 * at, gram);
      squeeze32(d, shr(hash, (32 - bits) & 31), picked, room, PLACES + 4 * count);
      squeeze32(d, add(and(shl(hash, bits), all(TAG)), add(here, all(origin))), picked, room, ENTRIES + 4 * count);
      count += Math.min(popcount64(picked), 16);
    }
    return Math.min(count, last);
  }

  private exchange(room: Uint8Array, table: Uint32Array, count: Position): void {
    "use noinline";
    requires(room.length >= LADDER);
    for (let i = 0; i < count; i++) {
      const slot = load32(room, PLACES + 4 * i);
      store32(room, FORMER + 4 * i, table[slot]);
      table[slot] = load32(room, ENTRIES + 4 * i);
    }
  }

  /** Keeps those that are within reach, and another distance away than the one before and the one below. `behind` bytes are in front of position 0. */
  private filter<W extends Width>(d: Cpu<W>, room: Uint8Array, rung: int, span: Span, count: Position): Position {
    requires(room.length >= LADDER);
    const all = (x: int): U32<W> => splat32(d, x >>> 0);
    const { origin, behind, window, first } = span;
    const isDense = rung <= 1 || (this.rarity(rung) === 0 && this.isOpen);
    const top = 31 - Math.clz32(Math.min(behind + span.limit, window) >>> 0);
    const second = all(1 << Math.max(top + 1 - 2 * ((top + 2) >> 2), 0)),
      third = all(1 << Math.max(top + 1 - ((top + 2) >> 2), 0));
    let before = all(0),
      hits = before;
    let kept = 0;
    store(room, ENTRIES + 4 * count, all(origin));
    store(room, FORMER + 4 * count, all(origin));
    if (!isDense)
      for (let i = 0; i < count; i++)
        store32(room, PLACES + 4 * i, load32(room, BELOW + 4 * ((load32(room, ENTRIES + 4 * i) - origin) & 0x3fff)));
    for (let i = 0; i < count && kept <= i; i += d.bytes >> 2) {
      const entries = as32(load(d, room, ENTRIES + 4 * i));
      const place = and(sub(entries, all(origin)), all(0xffff)),
        far = sub(entries, as32(load(d, room, FORMER + 4 * i)));
      const at = max32(place, all(span.from));
      const isNear = gt(min32(all(window), add(place, all(behind))), sub(far, all(1)));
      const below = rung === this.lowest ? all(0) : as32(load(d, room, isDense ? BELOW + 4 * (first + i) : PLACES + 4 * i));
      const fresh = topBits32(andNot(isNear, or(eq(far, below), eq(far, as32(slide(blocksBefore(as8(before), as8(far)), as8(far), 12))))));
      const isSpecial = or(gtSigned(add(far, all(BEFORE)), add(at, all(behind))), gtSigned(at, all(span.limit - 64 + BEFORE)));
      const slot = add(add(at, and(gtSigned(far, second), all(EACH >> 2))), and(gtSigned(far, third), all(EACH >> 2)));
      if (isDense) store(room, BELOW + 4 * (first + i), and(far, isNear));
      squeeze32(d, or(or(slot, shl(at, 16)), and(isSpecial, all(SPECIAL))), fresh, room, ENTRIES + 4 * kept);
      squeeze32(d, far, fresh, room, FORMER + 4 * kept);
      kept += Math.min(popcount64(fresh), 16);
      hits = sub(hits, isNear);
      // Long matches are taken up again.
      before = (i & 112) === 112 ? all(0) : far;
    }
    if (rung === 1) this.isOpen = 2 * total(d, hits) >= count;
    return Math.min(kept, count);
  }

  /** How far they go */
  private measure<W extends Width>(d: Cpu<W>, bytes: Uint8Array, room: Uint8Array, span: Span, count: Position): void {
    "use noinline";
    requires(room.length >= LADDER);
    const base = span.base;
    let best = this.best;
    let longFar = 0,
      longEnd = 0;
    for (let i = 0; i < count; i++) {
      const seed = load32(room, ENTRIES + 4 * i),
        far = load32(room, FORMER + 4 * i);
      const at = (seed >>> 16) & 0x3fff;
      const here = base + at - BEFORE;
      check(isInside(here, bytes.length - 63) && isInside(here - far, bytes.length - 63));
      const other = differing(d, bytes, here, here - far);
      let forth: int = ctz64(other >> u64(BEFORE)),
        back: int = clz64(wrapU64(other << u64(64 - BEFORE)));
      if (((forth | back) & 64) !== 0 || seed >= SPECIAL) {
        if (far === longFar && at < longEnd) continue;
        forth = endOfMatch(d, bytes, base + at, base + Math.min(span.limit, at + LONGEST - BEFORE), far) - base - at;
        back = base + at - startOfMatch(d, bytes, base + at, base + Math.max(span.from, far - span.behind, at + forth - LONGEST), far);
        longFar = far;
        longEnd = at + forth;
      }
      const key = (((forth + back + 1) << 24) - far) >>> 0;
      const to = PAINTED + 4 * ((seed - back) & 0xffff);
      store32(room, to, Math.max(load32(room, to), key));
      best = Math.max(best, key);
    }
    this.best = best;
  }

  /** It says how long the longest match is. */
  climb<W extends Width>(d: Cpu<W>, bytes: Uint8Array, room: Uint8Array, span: Span): u8 {
    check(room.length >= LADDER);
    const { first, from, last, limit } = span;
    this.best = 0;
    this.read(d, bytes, room, span.base, first, last);
    for (let kind = 0; kind < 3 && from < limit; kind++)
      room.fill(0, PAINTED + EACH * kind + 4 * (from - BEFORE), PAINTED + EACH * kind + 4 * last + 192);
    for (let rung = 0, table = 0; rung < this.lengths.length; table += 1 << this.bitsOf(rung++)) {
      if (rung < this.lowest) continue;
      const count = this.hash(d, room, rung, span.origin, first, last);
      this.exchange(room, this.tables.subarray(table), count);
      if (from >= limit && (rung !== 1 || this.isBrief)) continue;
      const kept = this.filter(d, room, rung, span, count);
      if (from >= limit) continue;
      this.measure(d, bytes, room, span, kept);
      if (rung === 1 && this.best >>> 24 < 4 && !this.isOpen) break;
    }
    return this.best >>> 24;
  }
}
