// Sets of things that only grow, and the watchers that are told of each member once. All of it is in arrays of a fixed size.

import { Type } from "./steps";

/** Thrown when there is no time or room left. What has been found until then is still of use. */
export class Exhausted extends Error {}

/** Hands out the words of an array, from 1. The system only provides the pages that are written. */
export class Pool {
  readonly words: Int32Array;
  end = 1;

  constructor(size: number) {
    this.words = new Int32Array(size);
  }
  take(count: number) {
    const at = this.end;
    if (at + count > this.words.length) throw new Exhausted();
    this.end += count;
    return at;
  }
}

export const MAX_MEMBERS = 16;
/** Of one family, which are things that only differ by where or for whom they were made. */
const MAX_ALIKE = 4;
const MAX_TEXTS = 5;
/** Only its first members flow on to other sets. A set with more mostly mixes values that have nothing to do with each other. */
const MAX_FLOWING = 6;
/** Why a set may be wrong: it had no room for some things, or it was filled by how it is used. */
export const [IS_FULL, IS_GUESSED] = [1, 2];
/** How deeply a watcher may set off others at once. */
const MAX_NESTING = 64;

/** The words of a set. Its members are next to each other, with room up to a power of two. */
const [START, SIZE, TOLD, WATCHERS, SET_WORDS] = [0, 1, 2, 3, 4];
/** In place of the watchers of a set that never changes. */
const FIXED = -1;
/** The words of a watcher. Its three operands follow. */
const [NEXT, RULE, OPERANDS, WATCHER_WORDS] = [0, 1, 2, 5];
/** The rule that adds to another set. */
export const FLOW = 0;
/** The empty set. */
export const NOTHING = 0;

export interface Members {
  readonly type: Uint8Array;
  readonly family: Int32Array;
}
export type Tell = (thing: number, rule: number, a: number, b: number, c: number) => void;

export class Graph {
  /** What is left of the budget. */
  work: number;
  /** The functions for which some set had no room. */
  readonly dropped = new Set<number>();
  /** By set. */
  readonly doubts: Uint8Array;
  #sets: Pool;
  #members: Pool;
  #watchers: Pool;
  #things: Members;
  #tell: Tell;
  #changed: number[] = [];
  #nesting = 0;

  constructor(size: number, work: number, things: Members, tell: Tell) {
    this.work = work;
    this.doubts = new Uint8Array(size);
    this.#sets = new Pool(SET_WORDS * size);
    this.#members = new Pool(8 * size);
    this.#watchers = new Pool(2 * WATCHER_WORDS * size);
    this.#things = things;
    this.#tell = tell;
    this.#sets.end = SET_WORDS;
    this.#sets.words[WATCHERS] = FIXED;
  }
  get count() {
    return this.#sets.end / SET_WORDS;
  }
  spend(work: number) {
    if ((this.work -= work) < 0) throw new Exhausted();
  }
  newSet() {
    return this.#sets.take(SET_WORDS) / SET_WORDS;
  }
  /** The set of just that thing. */
  newFixed(thing: number) {
    const start = this.#members.take(1);
    const at = this.#sets.take(SET_WORDS);
    const sets = this.#sets.words;
    this.#members.words[start] = thing;
    sets[at + START] = start;
    sets[at + SIZE] = sets[at + TOLD] = 1;
    sets[at + WATCHERS] = FIXED;
    return at / SET_WORDS;
  }
  isFixed(set: number) {
    return this.#sets.words[SET_WORDS * set + WATCHERS] === FIXED;
  }
  sizeOf(set: number) {
    return this.#sets.words[SET_WORDS * set + SIZE];
  }
  /** The first of an empty set is 0. */
  member(set: number, n: number) {
    return this.#members.words[this.#sets.words[SET_WORDS * set + START] + n];
  }
  membersOf(set: number) {
    const members: number[] = [];
    for (let n = 0; n < this.sizeOf(set); n++) members.push(this.member(set, n));
    return members;
  }
  has(set: number, thing: number) {
    for (let n = this.sizeOf(set); n--;) if (this.member(set, n) === thing) return true;
    return false;
  }

  add(set: number, thing: number, room = MAX_MEMBERS): void {
    const sets = this.#sets.words;
    const members = this.#members.words;
    const { type, family } = this.#things;
    const at = SET_WORDS * set;
    if (sets[at + WATCHERS] === FIXED) return;
    const size = sets[at + SIZE];
    let start = sets[at + START];
    for (let n = 0; n < size; n++) if (members[start + n] === thing) return;

    if (size >= MAX_ALIKE && thing > Type.Global) {
      const isText = type[thing] === Type.Text;
      let alike = 0;
      for (let n = 0; n < size; n++) if (family[members[start + n]] === family[thing]) alike++;
      if (isText && (alike >= MAX_TEXTS || size >= MAX_FLOWING)) return this.add(set, Type.String);
      if ((size >= MAX_FLOWING || alike >= MAX_ALIKE) && type[thing] === Type.Function) this.dropped.add(thing);
      if (size >= room && !alike) this.doubts[set] |= IS_FULL;
      if (size >= room || alike >= MAX_ALIKE) return;
    }

    if (!(size & (size - 1))) {
      const moved = this.#members.take(2 * size || 1);
      for (let n = 0; n < size; n++) members[moved + n] = members[start + n];
      sets[at + START] = start = moved;
    }
    members[start + size] = thing;
    sets[at + SIZE] = size + 1;
    if (sets[at + TOLD] !== size) return;
    if (sets[at + WATCHERS]) this.#changed.push(set);
    else sets[at + TOLD]++;
  }
  #flowingOf(set: number) {
    return this.doubts[set] & IS_GUESSED ? 2 * MAX_MEMBERS : MAX_FLOWING;
  }
  flow(from: number, to: number) {
    if (from !== to && !this.isFixed(to)) this.watch(from, FLOW, to, 0, 0);
  }
  watch(set: number, rule: number, a: number, b: number, c: number) {
    const sets = this.#sets.words;
    const at = SET_WORDS * set;
    if (sets[at + WATCHERS] !== FIXED) {
      const watcher = this.#watchers.take(WATCHER_WORDS);
      const watchers = this.#watchers.words;
      watchers[watcher + NEXT] = sets[at + WATCHERS];
      watchers[watcher + RULE] = rule;
      watchers[watcher + OPERANDS] = a;
      watchers[watcher + OPERANDS + 1] = b;
      watchers[watcher + OPERANDS + 2] = c;
      sets[at + WATCHERS] = watcher;
    }
    const told = rule === FLOW ? Math.min(sets[at + TOLD], this.#flowingOf(set)) : sets[at + TOLD];
    this.spend(1 + told);
    if (this.#nesting === MAX_NESTING) return;
    this.#nesting++;
    for (let n = 0; n < told; n++)
      if (rule === FLOW) this.add(a, this.member(set, n));
      else this.#tell(this.member(set, n), rule, a, b, c);
    this.#nesting--;
  }
  /** With the rule and the first operand of each. */
  forEachWatcher(set: number, visit: (rule: number, a: number) => void) {
    const watchers = this.#watchers.words;
    for (let at = this.#sets.words[SET_WORDS * set + WATCHERS]; at > 0; at = watchers[at + NEXT])
      visit(watchers[at + RULE], watchers[at + OPERANDS]);
  }
  /** Tells the watchers of all that is new, until nothing is. */
  settle() {
    const sets = this.#sets.words;
    const watchers = this.#watchers.words;
    const changed = this.#changed;
    for (let n = 0; n < changed.length; n++) {
      const set = changed[n];
      const at = SET_WORDS * set;
      while (sets[at + TOLD] < sets[at + SIZE]) {
        const flows = sets[at + TOLD] < this.#flowingOf(set);
        const thing = this.member(set, sets[at + TOLD]++);
        for (let watcher = sets[at + WATCHERS]; watcher; watcher = watchers[watcher + NEXT]) {
          const rule = watchers[watcher + RULE];
          const operands = watcher + OPERANDS;
          this.spend(1);
          if (rule !== FLOW)
            this.#tell(thing, rule, watchers[operands], watchers[operands + 1], watchers[operands + 2]);
          else if (flows) this.add(watchers[operands], thing);
        }
      }
    }
    changed.length = 0;
  }
}
