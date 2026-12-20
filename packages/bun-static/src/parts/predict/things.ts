// The things of a program and their fields, as numbers into columns. Number 0 is none.

import { Exhausted } from "./graph";
import type { Type } from "./steps";

export class Things {
  count = 1;
  readonly type: Uint8Array;
  /** See MAX_ALIKE. */
  readonly family: Int32Array;
  /** That which has made it. */
  readonly frame: Int32Array;
  /**
   * By its type: the key of a Text or a Symbol, the thing of a KeyOf, the constructor of an Instance, the summary of a Function,
   * the number of a Bound or a Builtin, and the index of the instruction for most others.
   */
  readonly detail: Int32Array;
  /** Of a function: where its step has them. */
  readonly captures: Int32Array;
  /** That of the step that has made it. */
  readonly weight: Int32Array;
  /** The set of just this thing. */
  readonly alone: Int32Array;
  /** Of a function: the frame that its callers share, and what it constructs. */
  readonly sharedFrame: Int32Array;
  readonly instance: Int32Array;
  readonly isCalled: Uint8Array;
  readonly isPrototype: Uint8Array;
  /** The latest of its own fields. */
  readonly lastField: Int32Array;
  readonly firstField: Int32Array;

  constructor(size: number) {
    const column = () => new Int32Array(size);
    this.type = new Uint8Array(size);
    this.family = column();
    this.frame = column();
    this.detail = column();
    this.captures = column();
    this.weight = column();
    this.alone = column();
    this.sharedFrame = column();
    this.instance = column();
    this.isCalled = new Uint8Array(size);
    this.isPrototype = new Uint8Array(size);
    this.lastField = column();
    this.firstField = column();
  }
  add(type: Type, frame: number, detail: number, family: number) {
    if (this.count === this.type.length) throw new Exhausted();
    const thing = this.count++;
    this.type[thing] = type;
    this.frame[thing] = frame;
    this.detail[thing] = detail;
    this.family[thing] = (family << 6) | type;
    return thing;
  }
}

/** The flags of a field. One that IS_CALLED has told its functions of their receiver. One that IS_VARIABLE is not just given constants. */
export const [IS_OWN, IS_HIDDEN, IS_ACCESSOR, IS_READ, IS_CALLED, IS_VARIABLE] = [1, 2, 4, 8, 16, 32];
const MAX_PROBES = 256;

/** A field is what a thing gives for a key, whether or not it has such a property itself. */
export class Fields {
  count = 1;
  readonly thing: Int32Array;
  readonly key: Int32Array;
  /** The set of its values. */
  readonly values: Int32Array;
  readonly flags: Uint8Array;
  /** That a value of the thing has the property, by the likeliest assignment, and the set whose members that assignment is for. */
  readonly odds: Uint16Array;
  readonly among: Int32Array;
  /** The own field before it of the same thing, and that of the same key. */
  readonly previous: Int32Array;
  readonly previousOfKey: Int32Array;
  /** How many own fields of its key there are up to it. */
  readonly rankOfKey: Int32Array;
  readonly lastOfKey = new Map<number, number>();
  #table = new Int32Array(1 << 12);

  constructor(size: number) {
    const column = () => new Int32Array(size);
    this.thing = column();
    this.key = column();
    this.values = column();
    this.flags = new Uint8Array(size);
    this.odds = new Uint16Array(size);
    this.among = column();
    this.previous = column();
    this.previousOfKey = column();
    this.rankOfKey = column();
  }
  #slot(thing: number, key: number) {
    const table = this.#table;
    const hash = Math.imul(Math.imul(thing, 0x9e3779b1) ^ key, 0x85ebca6b);
    let slot = hash ^ (hash >>> 15);
    for (let probes = MAX_PROBES; probes--; slot++) {
      const field = table[(slot &= table.length - 1)];
      if (!field || (this.thing[field] === thing && this.key[field] === key)) return slot;
    }
    throw new Exhausted();
  }
  find(thing: number, key: number) {
    return this.#table[this.#slot(thing, key)];
  }
  findOwn(thing: number, key: number) {
    const field = this.find(thing, key);
    return this.flags[field] & IS_OWN ? field : 0;
  }
  add(thing: number, key: number, values: number) {
    if (this.count === this.key.length) throw new Exhausted();
    if (2 * this.count > this.#table.length) {
      this.#table = new Int32Array(4 * this.#table.length);
      for (let field = 1; field < this.count; field++)
        this.#table[this.#slot(this.thing[field], this.key[field])] = field;
    }
    const field = this.count++;
    this.thing[field] = thing;
    this.key[field] = key;
    this.values[field] = values;
    return (this.#table[this.#slot(thing, key)] = field);
  }
}
