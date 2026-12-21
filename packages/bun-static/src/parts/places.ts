// What a store may change, more finely than the heaps of the back end tell. The emitter gives a line a place, and optimize.ts trusts
// that a store changes no load that has another one. A store or a call without a place changes all, and any store changes a load without one.

export type Place = number;
export const PLACE = {
  /** No store has this: a shape, a cache, the characters of a string, or where the elements are. A call that has it writes nothing. */
  fixed: 1,
  /** Of an array, a typed array or a string. */
  length: 2,
  /** Those of arrays, which have boxes. */
  elements: 3,
  /** What typed arrays have. */
  bytes: 4,
};
/** Keys and variables share the others. */
const [FIRST_NAMED, PLACES] = [5, 32];

export class Places {
  #named = new Map<string, Place>();
  #of(name: string) {
    return this.#named.getOrInsert(name, FIRST_NAMED + (this.#named.size % (PLACES - FIRST_NAMED)));
  }
  /** The value of that property, in any object. */
  ofKey(key: string) {
    return this.#of("." + key);
  }
  /** A variable is at a link, or at that offset of some cell, record or frame. */
  ofVariable(offset: number, link?: string): Place {
    return offset ? this.#of(`${offset}`) : link ? this.#of("@" + link.slice(1)) : 0;
  }
}

/** By place, the time of the latest write on any way to a point. The first is that of a write without a place. */
export type Writes = readonly number[];
export const NO_WRITES: Writes = new Array(PLACES).fill(0);
export const latest = (a: Writes, b: Writes) => (a === b ? a : a.map((time, place) => Math.max(time, b[place])));
export const isUnchanged = (writes: Writes, place: Place, since: number) =>
  writes[0] <= since && writes[place] <= since;
