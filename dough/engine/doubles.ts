"use dough";
import { EMPTY, extend, isInt32, isProfiled, makeRoom } from "dough";
import { Args, ArrayLiteral, births, Born, Desc, epochs, Has, haveNothingAbove, isPacked, JSArray, leaveKin, missing, MOST_ELEMENTS, newArrayFrom, noteDetourOfKin, noteUnusual, isGlance, observing, P, profilePath, Prop, realm, stack } from "./index.ts";
import type { JS, Key } from "./index.ts";

/** What an access to an element finds. */
export const enum Holds {
  Values = 1,
  Doubles = 2,
}

/** An array that has only had numbers in it so far, without gaps. Whatever cannot deal with that makes it an array like any other, for good. */
export class DoubleArray extends JSArray {
  /** It has doubles, and is at least so long, unless this is 0. */
  planned: u32;

  constructor(
    readonly birth: u16,
    length: u32,
    /** The first elements. The rest up to `sparseLength` are holes. */
    public doubles: number[],
  ) {
    "use inline";
    super(realm.arrayShape, []);
    this.holdDoubles(true);
    this.sparseLength = this.planned = length;
  }

  /** A profile is to tell whether it is worth it. */
  get isOnTrial(): boolean {
    return this.birth < Born.Doubles && this.hasDoubles;
  }

  unpack(): boolean {
    if (this.isOnTrial) births[this.birth - Born.First].hasLeft = observing.excuses = true;
    if (this.birth > Born.Doubles) leaveKin(this);
    return this.unpackQuietly();
  }

  /** False unless it is all numbers. */
  pack(): boolean {
    const doubles: number[] = [];
    makeRoom(doubles, this.elems.length);
    for (const x of this.elems) {
      if (typeof x !== "number") return false;
      doubles.push(x);
    }
    this.sparseLength = this.planned = doubles.length;
    this.doubles = doubles;
    this.elems = [];
    this.holdDoubles(true);
    return true;
  }

  unpackQuietly(): boolean {
    makeRoom(this.elems, this.sparseLength);
    for (const x of this.doubles) this.elems.push(x);
    extend(this.elems, this.sparseLength, EMPTY);
    this.doubles = [];
    this.planned = 0;
    this.holdDoubles(false);
    return true;
  }

  /** It is used by code that takes its time. True if that has been its end. */
  private detour(): boolean {
    if (this.birth > Born.Doubles) return noteDetourOfKin(this);
    const birth = this.isOnTrial ? births[this.birth - Born.First] : null;
    return birth !== null && ++birth.detours * 8 >= birth.uses + 256 && this.unpack();
  }

  /** False if that cannot be. */
  put(i: int, value: JS): boolean {
    if (!this.hasDoubles || typeof value !== "number" || i > this.doubles.length || i >= MOST_ELEMENTS) return false;
    if (this.birth < Born.Doubles && value !== (value | 0)) births[this.birth - Born.First].hasFraction = true;
    if (i < this.doubles.length) this.doubles[i] = value;
    else this.doubles.push(value);
    if (i >= this.sparseLength) this.sparseLength = i + 1;
    return true;
  }

  pushOne(value: JS): boolean {
    "use inline";
    const n = this.doubles.length;
    if (typeof value !== "number" || !isAllDoubles(this) || n >= MOST_ELEMENTS || this.birth < Born.Doubles || !haveNothingAbove()) return false;
    this.doubles.push(value);
    this.sparseLength = n + 1;
    return true;
  }

  /** It is all doubles, and not empty. */
  popOne(): JS {
    "use inline";
    this.planned = --this.sparseLength;
    return this.doubles.pop();
  }

  like(doubles: Own<number[]>): DoubleArray {
    return new DoubleArray(this.birth, doubles.length, doubles);
  }

  pushAll(values: Args): boolean {
    if (this.doubles.length !== this.sparseLength || epochs.indexedProtos) return false;
    for (let i = 0; i < values.length; i++) if (typeof values.at(i) !== "number" || this.sparseLength + i >= MOST_ELEMENTS) return false;
    for (let i = 0; i < values.length; i++) this.put(this.sparseLength, values.at(i));
    return this.hasDoubles;
  }

  fill(value: JS, from: int, to: int): boolean {
    if (typeof value !== "number" || epochs.indexedProtos || from >= to || to > this.sparseLength || !this.put(from, value)) return false;
    if (to > this.doubles.length) extend(this.doubles, to, value);
    this.doubles.fill(value, from, to);
    return true;
  }

  /** Null unless all of it is there. */
  part(from: int, count: int): DoubleArray | null {
    if (count === 0 || from + count > this.doubles.length) return null;
    return new DoubleArray(this.birth, count as u32, this.doubles.slice(from, from + count));
  }

  /** `concat` of arrays like any other, without holes at the end. Null unless it comes to nothing but numbers. */
  joined(items: Args, total: u32): DoubleArray | null {
    const made = packed(this.birth, total);
    made.doubles.push(...this.doubles);
    for (let i = 0; i < items.length; i++) {
      const item = items.at(i);
      if (isPacked(item)) made.doubles.push(...item.doubles);
      else if (!(item instanceof JSArray)) made.put(made.doubles.length, item);
      else if (!item.elems.every(v => v !== EMPTY && made.put(made.doubles.length, v))) return null;
    }
    return made.doubles.length === total ? made : null;
  }

  getOwn(key: Key): Prop {
    if (typeof key !== "number" || !this.hasDoubles || this.detour()) return super.getOwn(key);
    return key < this.doubles.length ? new Prop(this.doubles[key], P.All) : missing();
  }

  define(key: Key, desc: Desc): boolean {
    if (typeof key !== "number" || !this.hasDoubles || this.detour()) return super.define(key, desc);
    const stated = desc.has & P.All;
    const isPlain = (desc.has & Has.Value) !== 0 && (desc.flags & stated) === stated && (key < this.doubles.length || stated === P.All);
    return (isPlain && this.put(key, desc.value)) || super.define(key, desc);
  }

  resize(length: u32): boolean {
    if (!this.hasDoubles || length > MOST_AHEAD + this.doubles.length) return super.resize(length);
    if (length < this.doubles.length) this.doubles.length = length;
    this.sparseLength = this.planned = length;
    return true;
  }
}

export function isAllDoubles(v: JS): v is DoubleArray {
  "use inline";
  return v instanceof DoubleArray && v.hasDoubles && v.doubles.length === v.sparseLength;
}

const MOST_AHEAD = 1 << 24;

export function packed(born: u16, length: u32): DoubleArray {
  "use noinline";
  "use open";
  "use hot";
  const doubles: number[] = [];
  makeRoom(doubles, length);
  return new DoubleArray(born, length, doubles);
}

/** Nobody is in a hurry, and all is watched. */
export const trials = { areOn: profilePath !== undefined && !isGlance };

function isWanted(born: u16): boolean {
  "use inline";
  return born === Born.Doubles || (trials.areOn && born < Born.Doubles && !births[born - Born.First].hasLeft);
}

export function doublesFrom(items: Args, born: u16): JSArray {
  "use open";
  "use hot";
  if (!isProfiled() || born !== Born.Doubles || items.length > 16) return doublesIfPossible(items, born);
  const doubles: number[] = [];
  makeRoom(doubles, items.length);
  for (let i = 0; i < items.length; i++) {
    const x = items.at(i);
    if (typeof x !== "number") return doublesIfPossible(items, born);
    doubles.push(x);
  }
  return new DoubleArray(born, items.length, doubles);
}

function doublesIfPossible(items: Args, born: u16): JSArray {
  "use noinline";
  if (!isWanted(born)) return newArrayFrom(items);
  for (let i = 0; i < items.length; i++) if (typeof stack[items.base + i] !== "number") return newArrayFrom(items);
  const made = packed(born, items.length);
  for (let i = 0; i < items.length; i++) made.put(i, stack[items.base + i]);
  return made;
}

/** Of a literal. Null if it is not all numbers. */
export function doublesLike(literal: ArrayLiteral, born: u16): JSArray | null {
  if (!isWanted(born) || !literal.elems.every(v => typeof v === "number")) return null;
  const made = packed(born, literal.elems.length);
  for (let i = 0; i < literal.elems.length; i++) made.put(i, literal.elems[i] as JS);
  return made;
}

export function packedIfWanted(length: JS, born: u16): JSArray | null {
  "use inline";
  return born >= Born.First && isWanted(born) && isInt32(length) && length >= 0 && length <= MOST_AHEAD ? packed(born, length) : null;
}

/** `new Array(...args)`. Null if that is left to the constructor. */
export function constructDoubles(args: Args, born: u16): JSArray | null {
  "use open";
  "use hot";
  const length = args.length === 0 ? 0 : args.at(0);
  if (args.length > 1) return doublesFrom(args, born);
  if (!isWanted(born)) return null;
  if (isInt32(length) && length >= 0 && length <= MOST_AHEAD) return packed(born, length);
  noteUnusual();
  return null;
}
