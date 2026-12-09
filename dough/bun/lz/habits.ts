"use dough";
// What the input is like, and so how to look for matches
import { and, as16, as8, eq, equalBits, load, min8, or, repeat, shl, shuffle, splat8, topBits, u8x16, widest } from "dough";
import type { Cpu } from "dough";
import { FRONT, STRETCH } from "./finder.ts";
import type { Finder } from "./finder.ts";
import { periodAt, probe, signAt } from "./walking.ts";
import type { Window } from "./window.ts";
import { BATCH } from "./work.ts";

export const enum Effort {
  /** Few positions are looked up. */
  Lowest,
  Lower,
  Hasty,
  /** All, once */
  Low,
  /** With a second length where it pays most */
  Medium,
  High,
  Highest,
  /** All ways are weighed. */
  Thorough,
}

export const SHORT = 2048;
/** How far back the tables are made anew if they change */
const RECENT = 4 * BATCH;
const seen: Inline<Uint8Array, 256> = new Uint8Array(256);

/** Whether four samples are ASCII, with many different characters */
function isProse<W extends Width>(d: Cpu<W>, input: Uint8Array): boolean {
  const low = repeat(d, u8x16(1, 2, 4, 8, 16, 32, 64, 128, 0, 0, 0, 0, 0, 0, 0, 0)),
    high = repeat(d, u8x16(0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 4, 8, 16, 32, 64, 128));
  let all = splat8(d, 0),
    least = splat8(d, 255);
  // The lowest four bits of those from 96 on and from 112 on
  let seen: [U8<W>, U8<W>, U8<W>, U8<W>] = [all, all, all, all];
  for (let part = 0; part < 4; part++) {
    for (let at = part * (input.length >> 2), i = 0; i < 64 && at + d.bytes <= input.length; i += d.bytes, at += d.bytes) {
      const some = load(d, input, at);
      const row = and(some, splat8(d, 0xf0));
      const letters: [U8<W>, U8<W>] = [eq(row, splat8(d, 96)), eq(row, splat8(d, 112))];
      seen = seen.map((it, k) => or(it, and(shuffle((k & 1) === 0 ? low : high, some), letters[k >> 1]))) as [U8<W>, U8<W>, U8<W>, U8<W>];
      all = or(all, some);
      least = min8(least, some);
    }
  }
  let different = 0;
  for (const k of [0, 1, 2, 3] as const)
    for (const bit of [0, 1, 2, 3, 4, 5, 6, 7] as const) different += topBits(as8(shl(as16(seen[k]), bit))) === 0n ? 0 : 1;
  return topBits(all) === 0n && equalBits(least, splat8(d, 0)) === 0n && different >= 16;
}

export class Habits implements Value {
  /** How long the shortest strings are that are looked up. 0 until it has been chosen. */
  shortest: u8 = 0;
  needsLonger = false;
  isText = false;
  isPeriodic = false;
  effort: Effort = Effort.Medium;
  /** What `shortest` is at least */
  least: Int<3, 6> = 4;
  /** See `Finder`. */
  hasty: u8 = 1;
  perBit: u8 = 64;
  /** Whether a distance is cheaper if it has just been used */
  hasRepeats = true;
  /** Matches are short, so that all positions are looked up in spite of the haste. */
  private isDense = false;
  /** How many bytes in a row have been barren */
  private barren: int = 0;
  /** So many batches until a sample is taken, and from then to the next */
  private due: int = 0;
  private pause: int = 0;
  /** Twice how much is in no match, in 256ths, and how many short matches a KB has, with more weight on the latest */
  private open: int = 0;
  private brief: int = 0;
  /** The same as `due` and `pause` for going from match to match again */
  private rest: int = 0;
  private longRest: int = 0;
  /** There is little text in all. */
  isShort = false;
  private gotLonger = false;
  /** So many batches from the last change to the next */
  private patience: u8 = 0;
  private batches: int = 0;
  /** Since then, with more weight on the latest */
  private candidates: int = 0;
  private matches: int = 0;
  private shortMatches: int = 0;

  /** The fewer different bytes there are, the more strings are alike by chance. */
  lookAt(input: Uint8Array): void {
    const least = this.least;
    this.shortest = least;
    this.needsLonger = this.isPeriodic = this.gotLonger = false;
    this.patience = this.batches = this.candidates = this.matches = this.shortMatches = 0;
    this.isText = true;
    this.isShort = false;
    if (input.length < 256) return;
    if (input.length <= SHORT && widest(d => isProse(d, input))) {
      this.isShort = true;
      this.shortest = Math.max(least, 4);
      return;
    }
    seen.fill(0);
    let periodic = 0;
    for (let at = 0; at + 20 <= input.length; at += (input.length >> 5) | 1) {
      for (let i = at; i < at + 8; i++) {
        seen[input[i + 12]] = 1;
        periodic += input[i] === input[i + 12] ? 1 : 0;
      }
    }
    let low = 0;
    let high = 0;
    for (let i = 0; i < 128; i++) {
      low += seen[i];
      high += seen[128 + i];
    }
    const different = low + high;
    this.isText = 6 * high < low && seen[0] === 0;
    this.isPeriodic = periodic > 170;
    if (this.isPeriodic) return;
    const some = input.length < SHORT ? 4 : 5;
    this.shortest = Math.max(least, different < 6 ? 8 : different < 20 ? 6 : different < 32 ? some : high < 8 ? 4 : 3);
    this.needsLonger = different < 4;
  }

  /** How many tables */
  private get tables(): Int<1, 3> {
    const effort = this.effort;
    if (this.isShort) return 1;
    if (effort > Effort.Medium) return effort === Effort.Highest ? 3 : 2;
    return effort === Effort.Medium && this.needsLonger ? 2 : 1;
  }

  /** For so many tables, the longest first */
  private lengths(tables: Int<1, 3>, into: Uint8Array): void {
    const shortest = this.shortest;
    const next = shortest === 3 ? (tables === 3 ? 4 : 6) : shortest === 4 ? 7 : shortest < 8 ? 8 : tables === 3 ? 10 : 13;
    into[tables - 1] = shortest;
    if (tables > 1) into[tables - 2] = next;
    if (tables > 2) into[0] = shortest === 3 ? 6 : shortest < 6 ? 12 : 13;
  }

  /** After a whole batch. Whether the lengths have changed. */
  private adapt(candidates: int, literals: int, matches: int, shortMatches: int, isBinary: boolean): boolean {
    const least = this.least;
    this.candidates += candidates - (this.candidates >> 2);
    this.matches += matches - (this.matches >> 2);
    this.shortMatches += shortMatches - (this.shortMatches >> 2);
    if ((++this.batches <= this.patience && this.shortest !== 3) || candidates + literals < 128) return false;
    // Many candidates for few matches mean that the nearest is often not the best.
    const tenths = Math.trunc((10 * this.candidates) / (this.matches + 16));
    const areDense = candidates > BATCH / 5;
    const was = this.shortest;
    const before = this.tables;
    let next: u8 = was;
    let needsLonger = false;
    if (was === 3 && (10 * this.shortMatches < this.matches || tenths > 50)) next = 4;
    else if ((was === 4 || was === 5) && tenths < 25 && least === 3 && isBinary && candidates > 128) next = 3;
    else if (was === 3 && before === 1 && tenths >= 20) needsLonger = true;
    else if (was === 4 && ((before === 1 && tenths >= 23 && areDense) || tenths >= 36)) next = 5;
    else if ((was === 6 && tenths < 24) || (was === 5 && before === 2 && tenths >= 19 && tenths < 24)) next = 5;
    else if (was === 5 && tenths < 19) next = 4;
    else if (was === 5 && before === 1 && tenths >= 28 && tenths < 33 && areDense) needsLonger = true;
    else if ((was === 5 && tenths >= (before === 1 ? 33 : 40)) || (was === 8 && tenths < 22)) next = 6;
    else if (was === 6 && tenths >= 33) next = 8;
    else return false;
    this.shortest = Math.max(next, least);
    this.needsLonger = needsLonger;
    if (this.shortest === was && this.tables === before) return false;
    if (this.gotLonger !== this.shortest >= was) this.patience = Math.min(2 * this.patience + 1, 63);
    this.gotLonger = this.shortest >= was;
    this.batches = this.candidates = this.matches = this.shortMatches = 0;
    return true;
  }

  private setUp(window: Window, back: int): void {
    const { effort, isDense } = this;
    const finder = window.finder;
    const isBrief = this.isShort || window.ahead < 256;
    finder.radius = isDense ? 0 : window.ahead <= SHORT || effort === Effort.Hasty ? 1 : 2;
    finder.hasty = effort < Effort.Low ? this.hasty : 0;
    finder.perBit = this.perBit;
    finder.used = effort < Effort.Low ? 1 : this.tables;
    this.lengths(finder.used, finder.lengths);
    if (effort < Effort.Low)
      finder.lengths[0] = Math.min(
        Math.max(this.shortest + (isDense || (isBrief && !this.hasRepeats) ? 0 : this.isText || effort === Effort.Lowest ? 2 : 1), 4),
        8,
      );
    window.forget(back);
  }

  private walk(window: Window, period: u32): void {
    const finder = window.finder;
    finder.repeatsFrom = this.isText ? 4 : 3;
    finder.hurries ||= period > 0;
    if (period > 0) finder.recent = finder.second = period;
    window.stride = Math.min(Math.max(finder.isThin ? 0 : 2 * window.stride, BATCH >> 1), STRETCH);
    finder.isThin = false;
    this.barren = 0;
  }

  /** How many positions are looked up in haste */
  private chooseRadius(finder: Finder, length: int, literals: int): void {
    const radius = finder.radius;
    this.open += Math.trunc((256 * literals) / length) - (this.open >> 1);
    this.brief += Math.trunc((1024 * finder.short) / length) - (this.brief >> 1);
    const open = this.open >> 1,
      brief = this.brief >> 1;
    if (this.effort === Effort.Lowest) finder.radius = open < (radius === 3 ? 40 : 34) ? 3 : 2;
    else if (this.effort === Effort.Hasty) finder.radius = brief > 14 ? 0 : 1;
    else finder.radius = open < (radius === 3 ? 30 : 26) ? 3 : brief > (radius === 1 ? 13 : 11) ? 1 : 2;
  }

  /** How to go on is chosen by what a sample of so many bytes has. */
  private start(window: Window, sample: int, back: int): void {
    const { bytes, position, end } = window;
    const wasThin = window.stride > 0 && window.finder.isThin;
    const before = this.shortest;
    this.lookAt(bytes.subarray(position, Math.min(end, position + 8 * BATCH)));
    const period = widest(d => periodAt(d, bytes, Math.max(position, FRONT + 16), Math.min(end, position + 1024)));
    const isBarren =
      period === 0 &&
      end - position > SHORT &&
      32 * probe(bytes, position, position + sample, Math.min(Math.max(this.shortest, 4), 8)) < sample;
    if (!wasThin || !isBarren) this.setUp(window, back);
    else this.shortest = before;
    window.stride = 0;
    if (period > 0) this.walk(window, period);
    if (!isBarren) return void (this.barren = 0);
    window.finder.isThin = true;
    window.finder.rarity = this.barren < 4 * BATCH ? 31 : 63;
    window.stride = Math.min(Math.max(this.barren >> 1, SHORT), 4 * BATCH);
  }

  begin(window: Window): void {
    if (this.effort === Effort.Thorough)
      return this.lookAt(window.bytes.subarray(window.position, Math.min(window.end, window.position + 8 * BATCH)));
    this.isDense = false;
    this.barren = this.due = this.pause = this.rest = this.longRest = this.brief = 0;
    this.open = 128;
    window.stride = window.finder.recent = window.finder.second = 0;
    window.finder.sign = signAt(window.bytes, window.position + (window.ahead >> 1));
    this.start(window, 512, 2 ** 30);
  }

  private periodAhead(window: Window): u32 {
    const { bytes, position, end } = window;
    return widest(d => periodAt(d, bytes, position, Math.min(end, position + 1024)));
  }

  /** Whether more would be found by looking for short strings everywhere */
  private tryDensely(window: Window, matched: int, length: int): void {
    const { bytes, position, end } = window;
    if (--this.due > 0 || end - position < SHORT) return;
    this.due = this.pause = Math.min(2 * this.pause + 1, 32);
    const period = this.periodAhead(window);
    if (period > 0) return this.walk(window, period);
    if (this.effort < Effort.Low ? this.isDense : this.shortest < 6) return;
    this.lookAt(bytes.subarray(position, position + SHORT));
    this.isDense =
      probe(bytes, position, position + 1024, Math.max(this.shortest, 4)) * length >
      (this.effort === Effort.Lowest ? 2048 : 1024) * matched + 96 * length;
    if (this.isDense) this.setUp(window, 0);
  }

  /** After a batch of `length` bytes */
  learn(window: Window, length: int, literals: int, matches: int, shortMatches: int, isBinary: boolean): void {
    const finder = window.finder;
    const { repeating, isThin } = finder;
    const walks = window.stride > 0;
    const steps = 8 * matches + literals;
    if (window.ahead === 0) return;
    if (64 * (length - literals) < length && (length >= SHORT || (walks && isThin))) {
      this.barren += length;
      finder.isThin = true;
      window.stride = Math.max(window.stride, 1);
      return this.start(window, Math.min(Math.max(length >> 6, 256), 512), RECENT);
    }
    const isRegular = 4 * repeating >= 3 * matches && (this.hasRepeats || Math.min(finder.recent, finder.second || 99) <= 16);
    const isRich = 2 * repeating >= matches && this.hasRepeats;
    const isRested = --this.rest < 0;
    const usual = this.effort < Effort.Low ? 64 : 128;
    const toGoOn = isRegular
      ? 3
      : isRich
        ? this.effort === Effort.Lowest
          ? 14
          : this.effort < Effort.High
            ? 9
            : 32
        : usual - (usual >> 2);
    const toBegin = isRegular ? 3 : isRich && isRested ? (this.effort === Effort.Lowest ? 16 : 12) : usual;
    finder.hurries = this.effort === Effort.Lowest || (isRegular && length < 24 * matches);
    if ((walks && !isThin ? toGoOn : toBegin) * steps <= 8 * length) return this.walk(window, 0);
    if (walks && !isThin) this.rest = this.longRest = Math.min(2 * this.longRest + 1, 32);
    if (walks) {
      window.stride = 0;
      if (isThin) return this.start(window, 1024, RECENT);
      return window.forget(BATCH);
    }
    if (length < BATCH >> 1) return;
    const period = isRested && this.effort < Effort.Low ? this.periodAhead(window) : 0;
    if (period > 0) return this.walk(window, period);
    if (this.isDense && this.effort < Effort.Low && (this.effort === Effort.Lowest ? 18 : 36) * finder.short < length) {
      this.isDense = false;
      return this.setUp(window, RECENT);
    }
    if (this.effort < Effort.Low && !this.isDense) {
      this.chooseRadius(finder, length, literals);
      this.isDense = !this.isText && this.effort > Effort.Lowest && this.brief > 56;
      if (this.isDense) return this.setUp(window, BATCH);
    }
    if (5 * literals > 2 * length) this.tryDensely(window, length - literals, length);
    if (this.effort >= Effort.Low && window.stride === 0 && this.adapt(finder.candidates, literals, matches, shortMatches, isBinary))
      this.setUp(window, 8 * RECENT);
  }
}
