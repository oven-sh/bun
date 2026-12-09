"use dough";
"use on demand";
// Makes blocks of what is in a window, for formats in which a match follows a number of literals
import { add, check, load, max32, min32, mul, shr, splat32, store, sub, widest } from "dough";
import { popcount64, shl, store32, u64, wrapU64 } from "dough";
import type { Cpu } from "dough";
import { FRONT, OVERRUN, Search } from "./finder.ts";
import type { Finder } from "./finder.ts";
import { Effort, Habits, SHORT } from "./habits.ts";
import { logarithms, total } from "./lengths.ts";
import type { Output } from "./output.ts";
import { countLiterals, countTheRest, MOST_LITERALS, ROOM } from "./picking.ts";
import { Window } from "./window.ts";
import { OF_LITERAL, priceClasses, TAG_BITS } from "./tariff.ts";
import { ALL_FARS, ALL_SPANS, roomToThink, spread, THOROUGH } from "./thorough.ts";
import { BATCH, TAKEN_FARS, TAKEN_SPANS } from "./work.ts";

export const MOST_MATCHES = 32768;
export type Place = Int<1, 8704>;
export type Count = Int<0, 32767>;
/** Of literals, and from 256 on of what tells matches */
export type Frequencies = Inline<Uint32Array, 1024>;
/** The latest distances */
export type Repeats = [u32, u32, u32, u32];

/** What a block has so far */
export class Progress implements Value {
  constructor(
    readonly matches: Count,
    readonly literals: Int<0, 131072>,
    /** How many of them are behind the last match */
    readonly run: Int<0, 131072>,
    readonly extraBits: int,
    readonly repeats: Repeats,
  ) {}
}

/** About what symbols take, in 256ths of a bit */
class Estimate implements Value {
  constructor(
    readonly ofLiterals: int,
    readonly ofMatches: int,
    readonly ofHeader: int,
  ) {}

  get cost(): int {
    return this.ofLiterals + this.ofMatches + this.ofHeader;
  }
}

/** Of the block in the making. It is finished before it is another stream's turn. */
export const frequencies: Frequencies = new Uint32Array(1024);
const latest: Frequencies = new Uint32Array(1024);
const both: Frequencies = new Uint32Array(1024);
const prices: Frequencies = new Uint32Array(1024);
const literalPrices: Inline<Uint32Array, 256> = new Uint32Array(256);
/** Where there have been no matches for so long, short ones are not going to pay off. */
const PATIENCE = 1024;
let cost: int = 0;
/** One literal in `1 << sampled` has been counted, or more */
let sampled: Int<0, 3> = 0;

export abstract class Packer {
  readonly window = new Window(1024);
  effort: Effort = Effort.Low;
  /** Where the block in the making starts */
  start: int = FRONT;
  /** What the last block has left */
  repeats: Repeats = [0, 0, 0, 0];
  protected readonly habits = new Habits();
  /** How thorough, if at all */
  depth: Int<0, 2> = 0;
  /** What there has been, with more weight on the latest */
  private learned: Uint32Array = new Uint32Array(0);
  /** How many bytes that is from, when it is time for other prices, and after how many literals in a row to forget it */
  private thought: int = 0;
  private priced: int = 0;
  private retry: int = 0;
  private unmatched: int = 0;
  private sofar = new Progress(0, 0, 0, 0, [0, 0, 0, 0]);

  /** `ends` says where the frequencies for each code end. */
  constructor(private readonly ends: Int<256, 1024>[]) {}

  protected abstract get work(): View<Uint8Array>;
  protected abstract extraBitsOf(length: u16): u8;
  /** The literals from `from` on and the `taken` matches, or literals up to `to`. The last match is longer by `extra`. */
  protected abstract gather(bytes: Uint8Array, from: u16, to: u16, taken: Int<0, 8191>, extra: u32, before: Progress): Progress;
  /** All but literals */
  protected abstract countMatches(from: Count, to: Count, into: Frequencies): void;
  /** How often all but literals are likely to occur */
  protected abstract guess(into: Uint32Array, isText: boolean): void;
  /** From counts and prices by symbol, those that `cheapestOfAll` goes by */
  protected abstract tariff(room: Uint8Array, counts: Uint32Array, prices: Frequencies): void;
  protected abstract weigh(room: Uint8Array, from: Place, to: Place, isFirm: boolean, limit: Place, before: Progress): Int<0, 8191>;
  /** What stands for `bytes`. Unless the frequencies are exact, they are for the right literals. Whether the matches have been used */
  protected abstract write(out: Output, block: Progress, bytes: Uint8Array, isExact: boolean, isLast: boolean): boolean;

  /** For another stream. It gives back its memory. */
  reset(): void {
    this.window.clear();
    this.start = FRONT;
    this.habits.shortest = 0;
  }

  slide(): void {
    this.start -= this.window.slide();
  }

  private estimate<W extends Width>(d: Cpu<W>, counts: Frequencies): Estimate {
    let different = splat32(d, 0);
    const part = (from: Int<0, 1024>, to: Int<0, 1024>): int => {
      let sum = splat32(d, 0),
        timesLog = sum;
      for (let i = from; i + (d.bytes >> 2) <= to; i += d.bytes >> 2) {
        const some = load(d, counts, i);
        sum = add(sum, some);
        timesLog = add(timesLog, mul(some, logarithms(d, max32(some, splat32(d, 1)))));
        different = add(different, min32(some, splat32(d, 1)));
      }
      const all = splat32(d, Math.max(total(d, sum), 1));
      return total(d, sub(mul(sum, logarithms(d, all)), timesLog));
    };
    const ofLiterals = part(0, 256);
    // A code seems to fit a sample better than it fits all.
    different = add(different, shr(mul(different, splat32(d, (1 << sampled) - 1)), 2));
    let ofMatches = 0;
    for (let i = 1; i < this.ends.length; i++) ofMatches += part(this.ends[i - 1], this.ends[i]);
    return new Estimate(ofLiterals, ofMatches, 256 * (200 + 5 * total(d, different)));
  }

  private count(from: Progress, to: Progress, into: Frequencies): void {
    const work = this.work;
    const literals = to.literals - from.literals;
    const log =
      this.effort === Effort.Thorough
        ? 0
        : literals > 3 * BATCH
          ? 3
          : literals > 6000
            ? 2
            : literals > 1536 && this.effort < Effort.Low
              ? 1
              : 0;
    check(work.length >= ROOM && into.length >= 256);
    widest(d => countLiterals(d, work, from.literals, to.literals, log, into));
    this.countMatches(from.matches, to.matches, into);
    sampled = Math.max(sampled, log);
  }

  private price(finder: Finder, literal: u16, match: u16): void {
    finder.prices.set(literal, match, length => this.extraBitsOf(length));
  }

  private begin(finder: Finder, isWhole: boolean): void {
    const end = this.window.end;
    finder.search = Search.Matches;
    const size = isWhole ? end - FRONT : this.window.size;
    finder.bits = size <= SHORT ? 12 : size <= BATCH ? 14 : size <= 16 * BATCH || this.effort === Effort.Lowest ? 15 : 16;
    finder.prices.shortest = 3;
    this.habits.effort = this.effort;
    this.habits.begin(this.window);
    if (this.effort === Effort.Thorough) {
      this.learned = new Uint32Array(0);
      this.thought = this.retry = this.unmatched = finder.extra = 0;
      finder.ladder.setUp(this.depth, size);
      finder.ladder.lowest = this.habits.isText ? 1 : 0;
    } else if (finder.hasty === 0) this.price(finder, 104, 156);
  }

  /** It lets what has been learned fade. */
  private setPrices<W extends Width>(d: Cpu<W>, room: Uint8Array, length: int): void {
    const learned = this.learned;
    check(learned.length >= 1024);
    const all = (x: int): U32<W> => splat32(d, x >>> 0);
    for (let part = 0, start = 0; part < this.ends.length; start = this.ends[part++]) {
      const end = this.ends[part];
      let sum = all(0),
        seen = sum;
      for (let i = start; i < end && i <= 1008; i += d.bytes >> 2) {
        sum = add(sum, load(d, learned, i));
        seen = add(seen, min32(load(d, learned, i), all(1)));
      }
      const times = total(d, sum);
      const fades = times >> (part === 0 ? 14 : end - start > 64 ? 15 : 13) > 0 ? 1 : 0;
      const whole = logarithms(d, all(times + 2 * Math.min(end - start, 8 * total(d, seen) + 1)));
      for (let i = start; i < end && i <= 1008; i += d.bytes >> 2) {
        const some = load(d, learned, i);
        store(prices, i, sub(whole, min32(logarithms(d, add(some, all(2))), whole)));
        store(learned, i, shr(add(some, all(fades)), fades));
      }
    }
    // A few literals are not worth a code.
    const least = all(Math.max(2048 - 6 * length, 256));
    for (let i = 0; i < 256; i += d.bytes >> 2)
      store(literalPrices, i, shl(shr(add(min32(max32(load(d, prices, i), least), all(2560)), all(8)), 4), TAG_BITS));
    this.tariff(room, learned, prices);
    priceClasses(room);
  }

  private guessAll(bytes: Uint8Array): void {
    const learned = (this.learned = new Uint32Array(1024));
    for (let i = 0; i < bytes.length; i++) learned[bytes[i]]++;
    let kinds = 0;
    for (let i = 0; i < 256; i++) if (learned[i] > 0) kinds++;
    // Matches are going to take most of what is common.
    const most = Math.trunc((2 * bytes.length) / Math.min(Math.max(kinds, 2), 24)) + 1;
    const shift = 31 - Math.clz32((bytes.length >> 7) | 1);
    for (let i = 0; i < 256; i++) learned[i] = ((Math.min(learned[i], most) * 6 + (1 << shift) - 1) >> shift) >>> 0;
    this.learnLiterals(0, -1);
    this.guess(learned, this.habits.isText || kinds < 8);
  }

  /** Where matches do not pay off, that may be because of what was learned from other data. */
  private forget(bytes: Uint8Array): void {
    const learned = this.learned;
    for (let i = 0; i < 1024; i++) learned[i] >>= 3;
    for (let i = 0; i < bytes.length; i += 3) learned[bytes[i]] += 8;
    both.fill(0);
    this.learnLiterals(0, -1);
    this.guess(both, false);
    for (let i = 256; i < 1024; i++) learned[i] += both[i];
    this.priced = 0;
  }

  /** It gathers what it has found. */
  private think(finder: Finder, gather: (from: usize, taken: Int<0, 8191>) => void): Int<0, 8191> {
    const window = this.window;
    const room = roomToThink();
    const { position, end, bytes } = window;
    check(room.length >= THOROUGH);
    if (this.learned.length === 0) this.guessAll(bytes.subarray(position, Math.min(end, position + 2048)));
    const size = Math.min(Math.max(this.thought, 1024), 4096);
    const longest = window.climb(room, size);
    const within = (at: int): Int<1, 8704> => Math.min(Math.max(at - finder.base, 1), 8704);
    const near = bytes.subarray(finder.base);
    const last = within(window.reached),
      limit = within(Math.min(end, position + size + OVERRUN));
    const unmatched = this.unmatched;
    if (unmatched >= PATIENCE && unmatched >= this.retry) {
      this.habits.lookAt(bytes.subarray(position - PATIENCE, position));
      finder.ladder.lowest = 0;
      this.forget(bytes.subarray(position - 512, position));
      this.retry = unmatched + Math.min(2 * unmatched, 32768);
    } else if (unmatched >= PATIENCE && longest < 5) {
      finder.extra = finder.covered = finder.matched = 0;
      window.position = window.reached;
      this.unmatched += window.position - position;
      gather(position, 0);
      return 0;
    }
    widest(d => spread(d, room, within(position), last));
    this.notice(room, near, within(position), last, limit);
    let taken = 0,
      matched = 0;
    // Others may have had the room.
    this.priced = 0;
    while (window.position < finder.base + last) {
      const start = window.position,
        before = this.sofar;
      const step = this.thought < 2048 ? 256 : 1024;
      const from = within(start);
      const to = from + step + 128 >= last ? last : within(start + step);
      if (this.thought >= this.priced) {
        widest(d => this.setPrices(d, room, end - this.start));
        this.priced = this.thought + (step >> 1);
      }
      this.priceLiterals(room, near, from, to);
      const some = this.revise(finder, start, this.weigh(room, from, to, to === last, limit, before));
      gather(start, some);
      room.set(this.work.subarray(TAKEN_SPANS, TAKEN_SPANS + 4 * some), ALL_SPANS + 4 * taken);
      room.set(this.work.subarray(TAKEN_FARS, TAKEN_FARS + 4 * some), ALL_FARS + 4 * taken);
      taken += some;
      matched += finder.matched;
      this.thought += window.position - start;
      this.count(before, this.sofar, latest);
      this.learnLiterals(before.literals, this.sofar.literals);
      const learned = this.learned;
      widest(d => {
        check(learned.length >= 1024);
        for (let i = 0; i < 1024; i += d.bytes >> 2) store(learned, i, add(load(d, learned, i), shl(load(d, latest, i), 3)));
      });
      // Neither is anything learned about literals where short matches take their place.
      if (window.position - start >= 128 && 10 * some > window.position - start) this.doubt(bytes.subarray(0, window.position));
    }
    this.work.set(room.subarray(ALL_SPANS, ALL_SPANS + 4 * taken), TAKEN_SPANS);
    this.work.set(room.subarray(ALL_FARS, ALL_FARS + 4 * taken), TAKEN_FARS);
    finder.matched = matched;
    this.unmatched = taken > 0 ? this.sofar.run : unmatched + window.position - position;
    if (this.unmatched < PATIENCE) this.retry = 0;
    return Math.min(taken, 8191);
  }

  private doubt(bytes: Uint8Array): void {
    let kinds = 0n,
      price = 0;
    for (let i = Math.max(bytes.length - 128, 0); i < bytes.length; i++) {
      kinds |= wrapU64(1n << u64(bytes[i] & 63));
      price += literalPrices[bytes[i]] >> TAG_BITS;
    }
    const count = popcount64(kinds);
    if (count <= 8 && price >> 7 > 16 * (31 - Math.clz32(2 * count - 1)) + 8)
      this.forget(bytes.subarray(Math.max(bytes.length - 512, FRONT)));
  }

  private learn(finder: Finder, e: Estimate, literals: int, matches: int, length: int): void {
    const literal = Math.max(Math.trunc(((e.ofLiterals >> 4) + 64 * 104) / (literals + 64)), 40);
    if (finder.hasty === 0) this.price(finder, literal, Math.trunc(((e.ofMatches >> 4) + 64 * 156) / (matches + 64)));
    if (this.effort !== Effort.Thorough) this.habits.learn(this.window, length, literals, matches, matches, literal > 100);
  }

  private endBlock(out: Output, block: Progress, end: usize, isLast: boolean): void {
    const bytes = this.window.bytes.subarray(this.start, end);
    const work = this.work;
    check(work.length >= ROOM);
    if (sampled > 0) widest(d => countTheRest(d, work, block.literals, frequencies));
    if (this.write(out, block, bytes, sampled === 0, isLast)) this.repeats = block.repeats;
    sampled = 0;
    this.start = end;
    this.sofar = new Progress(0, 0, 0, 0, this.repeats);
  }

  protected priceLiterals(room: Uint8Array, bytes: Uint8Array, from: Place, to: Place): void {
    check(room.length >= THOROUGH && to <= bytes.length);
    for (let at = from; at < to; at++) store32(room, OF_LITERAL + 4 * at, literalPrices[bytes[at]]);
  }

  /** Those that have been gathered. If there are none, the others are to be forgotten. */
  protected learnLiterals(from: Int<0, 131072>, to: Int<-1, 131072>): void {}

  /** What else may be taken */
  protected notice(room: Uint8Array, bytes: Uint8Array, from: Place, last: Place, limit: Place): void {}

  /** What has been found may have to change. It says how many matches there are then. */
  protected revise(finder: Finder, position: usize, taken: Int<0, 8191>): Int<0, 8191> {
    return taken;
  }

  private batch(out: Output, finder: Finder, isLast: boolean): void {
    const window = this.window;
    const position = window.position;
    const gather = (from: usize, taken: Int<0, 8191>): void => {
      const near = window.bytes.subarray(finder.base);
      this.sofar = this.gather(
        near,
        (from - finder.base) & 0xffff,
        (window.reached - finder.base) & 0xffff,
        taken,
        finder.extra,
        this.sofar,
      );
    };
    let before = this.sofar;
    const isFirst = position === this.start;
    const isThorough = this.effort === Effort.Thorough;
    const taken = isThorough
      ? this.think(finder, gather)
      : this.revise(finder, position, window.find(this.work, true, MOST_LITERALS - this.sofar.literals));
    if (!isThorough) gather(position, taken);
    if (isFirst && isLast && window.ahead === 0) return this.count(before, this.sofar, frequencies);
    this.count(before, this.sofar, latest);
    widest(d => {
      const alone = this.estimate(d, latest);
      this.learn(finder, alone, this.sofar.literals - before.literals, taken, window.position - position);
      if (!isFirst) {
        for (let i = 0; i < 1024; i += d.bytes >> 2) store(both, i, add(load(d, frequencies, i), load(d, latest, i)));
        const together = this.estimate(d, both).cost;
        if (together <= cost + alone.cost) {
          frequencies.set(both);
          cost = together;
          return;
        }
        this.endBlock(out, before, position, false);
        before = this.sofar;
        gather(position, taken);
        this.count(before, this.sofar, latest);
      }
      frequencies.set(latest);
      cost = alone.cost;
    });
  }

  /** All that is new in the window, which is not nothing */
  pack(out: Output, isLast: boolean): void {
    const finder = this.window.finder;
    if (this.habits.shortest === 0) this.begin(finder, isLast);
    this.sofar = new Progress(0, 0, 0, 0, this.repeats);
    while (this.window.ahead > 0) {
      const isFull =
        this.sofar.matches > MOST_MATCHES - (BATCH >> 1) || this.sofar.literals + Math.min(this.window.ahead, 2 * BATCH) > MOST_LITERALS;
      if (isFull) this.endBlock(out, this.sofar, this.window.position, false);
      this.batch(out, finder, isLast);
    }
    this.endBlock(out, this.sofar, this.window.position, isLast);
  }
}
