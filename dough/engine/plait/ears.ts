"use dough";
// What a call calls that is left open.
import { weak } from "dough";
import { Closure, Code, isEager, isMadeAnew, JSObject, tune } from "../index.ts";
import type { JS } from "../index.ts";
import type { Plait } from "./leave.ts";

export const MOST_HEARINGS = 3;
export const NEARLY_ALL = 7 / 8;
const PLACES = 6;
const ENOUGH = 16;
const LONGEST_PAUSE = 4096;
/** Calls for each stitch, until it pays to make the plait anew. */
const PRICE = 150;

let chance: i32 = 1;

export class Heard {
  constructor(
    readonly closure: Closure,
    /** There are others with its code. */
    readonly varies: boolean,
    readonly share: number,
    private readonly self: JS,
    private readonly first: JS,
  ) {}

  get isSmall(): boolean {
    return this.closure.code.isPlain && this.closure.code.ops.length <= tune[15];
  }

  /** 0 for `this` */
  given(i: int): JS {
    return i === 0 ? this.self : this.first;
  }
}

export const shareOf = (some: Heard[]): number => some.reduce<number>((sum, it) => sum + it.share, 0);

export class Ear {
  private pause: i32 = 8;
  /** Of what could be in place */
  units: int = 0;
  private inPlace: Code[] = [];
  private calls: int = 0;
  private missed: number = 0;
  private times: int = 0;
  private readonly counts: Inline<Uint8Array, 6> = new Uint8Array(PLACES);
  /** By place */
  private varies: u8 = 0;
  private heard: Weak<Closure> | null = null;
  /** The last objects that they have got for `this` and first */
  private given: Weak<JSObject> | null = null;

  constructor(
    /** It only hears what is not among these. */
    readonly before: Ear | null,
  ) {}

  get hasEnough(): boolean {
    return this.times >= ENOUGH && (this.before === null || isEager || this.calls > LONGEST_PAUSE);
  }

  get isSure(): boolean {
    return this.times >= 2 * ENOUGH;
  }

  get isDone(): boolean {
    return this.calls > 2 * LONGEST_PAUSE;
  }

  noteInPlace(some: Heard[]): void {
    this.inPlace = some.map(it => it.closure.code);
    this.missed = 0;
  }

  private note(f: Closure, self: JS, first: JS): void {
    const [heard, given] = [(this.heard ??= weak<Closure>(PLACES)), (this.given ??= weak<JSObject>(2 * PLACES))];
    if (this.times === 4 * ENOUGH) {
      this.times >>= 1;
      for (let k = 0; k < PLACES; k++) this.counts[k] >>= 1;
    }
    this.times++;
    let at = -1;
    for (let k = PLACES - 1; k >= 0; k--) {
      const it = heard[k];
      if (it?.code === f.code) {
        at = k;
        break;
      }
      if (it == null || this.counts[k] === 0) at = k;
    }
    if (at < 0) return;
    const other = heard[at];
    if (other?.code !== f.code) [this.counts[at], this.varies] = [0, this.varies & ~(1 << at)];
    else if (other !== f) this.varies |= 1 << at;
    this.counts[at]++;
    heard[at] = f;
    given[2 * at] = self instanceof JSObject ? self : undefined;
    given[2 * at + 1] = first instanceof JSObject ? first : undefined;
  }

  /** The most frequent first */
  leading(): Heard[] {
    const all: Heard[] = [];
    for (let k = 0; k < PLACES; k++) {
      const it = this.heard![k];
      if (it == null || this.counts[k] * 5 < this.times) continue;
      all.push(new Heard(it, (this.varies & (1 << k)) !== 0 || isMadeAnew(it), this.counts[k] / this.times, this.given![2 * k], this.given![2 * k + 1]));
    }
    all.sort((a, b) => b.share - a.share);
    return all;
  }

  /** After how many calls to listen again */
  nextPause(): i32 {
    chance = (Math.imul(chance, 1103515245) + 12345) | 0;
    return isEager ? 1 : (this.pause >> 1) + (((chance >>> 8) % this.pause) | 0);
  }

  /** Returns for how many calls that counts which could be in place. */
  hear(f: Closure, self: JS, first: JS): i32 {
    this.note(f, self, first);
    const calls = this.pause;
    if (this.times >= ENOUGH && this.pause < LONGEST_PAUSE) this.pause += this.pause >> 2;
    if (this.times < ENOUGH) return 0;
    const small = this.leading().filter(it => it.isSmall && !this.inPlace.includes(it.closure.code));
    this.units = small.reduce<int>((sum, it) => sum + it.closure.code.ops.length, 0);
    this.calls += calls;
    this.missed += calls * shareOf(small);
    return this.isDone || shareOf(small) >= NEARLY_ALL ? (calls * shareOf(small)) | 0 : 0;
  }

  /** Whether to make a plait of that size anew. `asItIs`: it would have more in place without being richer. */
  paysFor(size: int, asItIs: boolean): boolean {
    return this.hasEnough && (isEager || (asItIs ? this.missed : 0) + this.calls / 8 >= PRICE * size);
  }
}

/** Where a plait has one */
export class Post {
  due: i32 = 8;

  constructor(
    readonly ear: Ear,
    readonly plait: Plait,
    readonly isInLoop: boolean,
  ) {}
}

export const listening = { at: null as Post | null };
