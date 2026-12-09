"use dough";
import { EMPTY, getenv, isInt32, originOfClass } from "dough";
import { Accessor, Birth, births, Born, Closure, Code, Collection, DoubleArray, firstLike, getIndex, inheritedFrom, Iter, JSArray, JSObject, JSSymbol, kindOf, KINDS, Loose, MatchArray, NativeFunction, noteHeld } from "./index.ts";
import { O, P, pathOf, PlainObject, realm, sameValue, Scope, ScopeInfo, setIndex, Shape, TDZ, TypedArray } from "./index.ts";
import { ArrayIter, CollectionIterator, isCallable, NO_SHAPE, NativeIter, Resolving } from "./index.ts";
import type { JS, Key } from "./index.ts";
import { position, Spot } from "./foresee-spots.ts";

const MOST = 160;
const MOST_LISTS = 6;
/** What stands for any integer, fraction, whole number that is too large for 32 bits, and string. */
export const WHOLE = 3;
export const PART = 0.37;
export const LARGE = 2 ** 40;
/** Too large to be added up as integers. */
const HUGE = 2 ** 52;
export const TEXT = "abcdefghijklmnopqrstuvwxyzabcdefghijklmn";
/** Takes the place of what is not known. */
export const BLANK = new JSSymbol("blank");

const enum Sort {
  Whole,
  Part,
  Large,
  Huge,
  Endless,
  Undefined,
  Null,
  True,
  False,
  Symbol,
  Unset,
  First,
}

const ofShapes = new Map<Shape, int>();
const ofCode = new Map<Code, int>();
const ofClasses = new Map<u32, int>();
const ofParts = new Map<u32, int>();
const ofSources = new Map<int, int>();
let sorts: int = Sort.First;
let resorts = 0;

export function stamp(): number {
  return changes * 2 ** 26 + resorts;
}

export function sortsHaveChanged(): void {
  resorts++;
}

function numberIn<K>(numbers: Map<K, int>, thing: K): int {
  let n = numbers.get(thing);
  if (n === undefined) numbers.set(thing, (n = sorts++));
  return n;
}

/** Values of the same sort can stand in for each other. */
export function sortOf(v: JS): int {
  if (isInt32(v)) return Sort.Whole;
  if (isInfinite(v)) return Sort.Endless;
  if (typeof v === "number") return !Number.isInteger(v) || Object.is(v, -0) ? Sort.Part : Math.abs(v) > 2 ** 48 ? Sort.Huge : Sort.Large;
  if (v == null) return v === undefined ? Sort.Undefined : Sort.Null;
  if (typeof v === "boolean") return v ? Sort.True : Sort.False;
  if (v instanceof Closure) return numberIn(ofCode, v.code);
  if (v instanceof JSArray || v instanceof Collection) return traitsOf(v).contents().number;
  if (v instanceof JSSymbol) return v === TDZ ? Sort.Unset : Sort.Symbol;
  if (v instanceof NativeFunction || v instanceof Scope) return firstTraitsOf(v).number;
  if (v instanceof Resolving) return numberIn(ofClasses, originOfClass(v));
  if (v instanceof ArrayIter) return numberIn(ofSources, -1 - sortOf(v.array));
  if (v instanceof NativeIter) return numberIn(ofSources, sortOf(v.source instanceof CollectionIterator ? v.source.over : v.source));
  if (v instanceof TypedArray && v.whole !== v.block) return numberIn(ofParts, originOfClass(v));
  if (!(v instanceof JSObject) || v instanceof TypedArray) return numberIn(ofClasses, originOfClass(v));
  const shape = v.shape;
  if (shape.rare.sort === 0) shape.more().sort = numberIn(ofShapes, firstLike(shape)) as u32;
  return shape.rare.sort;
}

export function isInfinite(v: JS): boolean {
  return v === Infinity || v === -Infinity;
}

/** What has been set to begin with has been replaced. */
export function withinBounds(s: Samples): Samples {
  return s.values.some(isInfinite) && s.values.some(v => typeof v === "number" && !isInfinite(v)) ? s.only(v => !isInfinite(v)) : s;
}

function typical(v: JS): JS {
  if (isInfinite(v)) return v;
  if (typeof v === "number") return isInt32(v) ? WHOLE : sortOf(v) === Sort.Large ? LARGE : sortOf(v) === Sort.Huge ? HUGE : PART;
  return v === "" ? TEXT : v;
}

/** What else it may be, though that is not counted on. */
export const enum Doubt {
  None,
  /** An object has been seen before it had the property. */
  TooEarly,
  Undefined,
  /** The program counts on `undefined` being as good as 0. */
  Missing,
  Anything,
}

const WILD = Number(getenv("DOUGH_WILD") ?? 4);
let coresMade = 0;
const NOBODY: Gc<PlainObject[]> = [];
const NO_SORTS: Gc<int[]> = [];

/** What samples with the same values share. */
export class Core {
  private sorted: Gc<int[]> = NO_SORTS;
  /** The same for values that are alike. */
  private marked: Gc<number[]> | null = null;
  private allMarks: Gc<Set<number>> | null = null;
  private sortedAt = -1;
  private asked = 0;
  private rough = -1;
  private firsts: Gc<(Traits | null)[]> | null = null;
  readonly number: int = ++coresMade;
  gatheredAt = -1;
  putAt = -1;
  check = 0;
  found: Samples | null = null;
  foundAt = -1;
  foundFor = -1;
  private heirs: Gc<Map<Shape, Gc<PlainObject[]>>> | null = null;
  private heirsAt = -1;
  private protos: Gc<Set<JS>> | null = null;
  private asSet: Gc<Set<JS>> | null = null;
  spelt: string | null = null;
  lookups: Gc<Map<Key, Gc<Lookup[]>>> | null = null;

  constructor(readonly values: Gc<JS[]>) {}

  get sorts(): Gc<int[]> {
    if (this.sortedAt === resorts) return this.sorted;
    this.sortedAt = resorts;
    this.marked = this.spelt = this.allMarks = null;
    return (this.sorted = this.values.map(sortOf));
  }

  get marks(): Gc<number[]> {
    const sorts = this.sorts;
    const marked = this.marked;
    if (marked !== null) return marked;
    const firsts = (this.firsts ??= this.values.map<Traits | null>(v => (v instanceof JSObject ? firstTraitsOf(v instanceof Closure ? v.scope : v) : null)));
    return (this.marked = this.values.map<number>((v, i) => {
      const t = firsts[i]?.all();
      return (t === undefined ? 0 : (v instanceof JSArray || v instanceof Collection ? t.contents().number : t.number) * 2 ** 26) + sorts[i];
    }));
  }

  /** It has been sorted by somebody else. */
  knows(sorts: Gc<int[]>, marks: Gc<number[]>): void {
    this.sortedAt = resorts;
    this.sorted = sorts;
    this.marked = marks;
  }

  hasMark(mark: number): boolean {
    const marks = this.marks;
    return marks.length < 12 ? marks.includes(mark) : (this.allMarks ??= new Set<number>(marks)).has(mark);
  }

  hasClassOf(v: JSObject): boolean {
    return (this.protos ??= new Set<JS>(this.values.map<JS>(mine => (mine instanceof JSObject ? mine.shape.proto : undefined)))).has(v.shape.proto);
  }

  /** The objects that have that shape or have had it. */
  descendantsOf(shape: Shape): Gc<PlainObject[]> {
    if (this.heirs === null || this.heirsAt !== resorts) {
      const heirs: Gc<Map<Shape, Gc<PlainObject[]>>> = new Map<Shape, Gc<PlainObject[]>>();
      for (const v of this.values) {
        if (!(v instanceof PlainObject) || v.shape.isDict) continue;
        for (let at: Shape | null = v.shape; at !== null; at = formerOf(at)) {
          const known = heirs.get(at);
          if (known === undefined) heirs.set(at, [v]);
          else known.push(v);
        }
      }
      this.heirs = heirs;
      this.heirsAt = resorts;
    }
    return this.heirs.get(shape) ?? NOBODY;
  }

  /** A bit for each rough kind of value. */
  get kinds(): int {
    if (this.rough >= 0) return this.rough;
    let all = 0;
    for (const v of this.values) all |= roughKindOf(v);
    return (this.rough = all);
  }

  has(v: JS): boolean {
    return this.values.length < 24 || this.asked++ < 32 ? this.values.includes(v) : (this.asSet ??= new Set<JS>(this.values)).has(v);
  }
}

const cores = new Map<int, Core>();
let coresAt = -1;

function coreOf(values: Gc<JS[]>, made: Core = new Core(values)): Core {
  if (values.length < 10) return made;
  if (coresAt !== resorts) cores.clear();
  coresAt = resorts;
  const marks = made.marks;
  let hash = values.length;
  for (let i = 0; i < marks.length; i++) {
    const v = values[i];
    const n = isInt32(v) ? v : typeof v === "string" ? v.length * 256 + (v.length === 0 ? 0 : v.charCodeAt(v.length >> 1)) : (marks[i] % 2147483647) | 0;
    hash = (hash + Math.imul(n ^ (n >>> 13), 0x5bd1e995)) | 0;
    made.check = (made.check + Math.imul(((marks[i] % 1000000007) | 0) ^ 0x2545f491, ((marks[i] % 65521) | 0) * 2 + 1)) | 0;
  }
  const known = cores.get(hash);
  if (known?.values.length === values.length && known.check === made.check && values.every(v => v instanceof JSObject || known.has(v))) return known;
  cores.set(hash, made);
  return made;
}

function roughKindOf(v: JS): int {
  return v == null ? 0 : typeof v === "string" ? 2 : typeof v === "number" ? 4 : typeof v === "boolean" ? 8 : v instanceof JSArray ? 16 : isCallable(v) ? 1 : v instanceof JSObject ? 32 : 64;
}

function areWild(kinds: int): boolean {
  return (kinds & 1) !== 0 && (kinds >> 1 & 1) + (kinds >> 2 & 1) + (kinds >> 3 & 1) + (kinds >> 4 & 1) + (kinds >> 5 & 1) + (kinds >> 6 & 1) >= WILD;
}

export class Samples {
  readonly values: Gc<JS[]>;
  /** It is what that has been given in this place, or has come of it. */
  owner: JS = undefined;
  place: int = 0;
  doubt = Doubt.None;
  /** There are more objects like these, which nobody has looked at. */
  isPart = false;
  /** There is no end to numbers that are computed. */
  isComputed = false;
  private lastOther: Samples | null = null;
  private lastUnion: Samples | null = null;
  private lastAt = -1;
  found: Samples | null = null;
  foundAt = -1;

  constructor(
    readonly core: Core,
    /** It is one of these, not just one like these. */
    readonly isExact: boolean,
    /** There are other objects. */
    readonly isFull: boolean = false,
    /** Others may have seen the objects as they are. */
    readonly isFound: boolean = false,
  ) {
    this.values = core.values;
  }

  get sorts(): Gc<int[]> {
    return this.core.sorts;
  }

  get marks(): Gc<number[]> {
    return this.core.marks;
  }

  /** All that matters besides the values. */
  get manner(): int {
    return +this.isExact + 2 * +this.isFull + 4 * +this.isFound + 8 * +this.isPart + 16 * +this.isComputed + 32 * this.doubt;
  }

  get isUnknown(): boolean {
    return this.values.length === 0;
  }

  /** No variable of a real program holds all that. */
  get isWild(): boolean {
    return areWild(this.core.kinds);
  }

  /** What is kept for later keeps out what would make it wild. */
  orTame(more: Samples): Samples {
    return this.values.length + more.values.length >= 5 && areWild(this.core.kinds | more.core.kinds) ? this.or(UNKNOWN) : this.or(more);
  }

  /** For who tells values apart by their types. */
  orButFunctions(more: Samples): Samples {
    return (this.core.kinds & 1) === 0 && areWild(this.core.kinds | more.core.kinds) ? this.or(more.only(v => !isCallable(v))) : this.orTame(more);
  }

  get isConstant(): boolean {
    return this.isExact && this.values.length === 1 && traits.get(this.values[0])?.all().isMerged !== true;
  }

  at(i: int): JS {
    return this.values.length === 0 ? BLANK : newest(this.values[i % this.values.length]);
  }

  private covers(other: Samples, i: int): boolean {
    const v = other.values[i];
    if (v instanceof JSObject) return this.values.at(i) === v || this.core.hasMark(other.marks[i]) || (this.isFull && this.core.hasClassOf(v));
    if (!this.isExact) return this.sorts.includes(other.sorts[i]);
    return v === 0 || this.values.length < 12 ? this.values.some(mine => sameValue(mine, v)) : this.has(v);
  }

  or(other: Samples): Samples {
    if (this === NONE) return other;
    if (other === this || other === NONE) return this;
    if (other.isUnknown) return other === UNKNOWN ? this.orAnything() : this;
    if (this.isUnknown) return this === UNKNOWN ? other.orAnything() : other;
    if (this.values.length < 10) return this.unite(other);
    if (this.lastOther !== other || this.lastAt !== resorts) this.lastUnion = this.unite(other);
    this.lastOther = other;
    this.lastAt = resorts;
    return this.lastUnion!;
  }

  private orAnything(): Samples {
    return (this.values.every(v => typeof v === "number") ? this.vague() : this).doubted(Doubt.Anything);
  }

  private unite(other: Samples): Samples {
    if (this.isFull && (this.core.kinds | other.core.kinds) === 1) enrol(this.values, other.values);
    const isNews = other.doubt > this.doubt || (this.isExact && !other.isExact) || (other.isFull && !this.isFull) || (other.isFound && !this.isFound) || (other.isComputed && !this.isComputed && this.isExact) || (other.isPart && !this.isPart);
    if (!isNews && (this.core === other.core || other.values.every((_, i) => this.covers(other, i)))) return this;
    if (other.values.length > this.values.length && other.saysAsMuch(this) && this.values.every((_, i) => other.covers(this, i))) return other;
    const all = this.extendedBy(other) ?? other.extendedBy(this) ?? gather([...this.values, ...other.values], this.isExact && other.isExact, this.isFull || other.isFull, this.isFound || other.isFound, this.isComputed || other.isComputed);
    all.doubt = this.doubt > other.doubt ? this.doubt : other.doubt;
    all.isPart = this.isPart || other.isPart;
    return this.owner === other.owner && this.place === other.place ? all.of(this.owner, this.place) : all;
  }

  /** Null unless it is a matter of a few objects that look like none of many others. */
  private extendedBy(other: Samples): Samples | null {
    if (this.values.length < 24 || other.values.length > this.values.length || this.core.gatheredAt !== resorts || this.isExact !== other.isExact || (other.isComputed && !this.isComputed)) return null;
    const values: Gc<JS[]> = this.values.slice();
    const sorts: Gc<int[]> = this.sorts.slice();
    const marks: Gc<number[]> = this.marks.slice();
    for (let i = 0; i < other.values.length; i++) {
      if (this.covers(other, i)) continue;
      if (!(other.values[i] instanceof PlainObject) || values.length >= MOST || values.length >= this.values.length + 12 || sorts.includes(other.sorts[i])) return null;
      values.push(other.values[i]);
      sorts.push(other.sorts[i]);
      marks.push(other.marks[i]);
    }
    const made = new Core(values);
    made.knows(sorts, marks);
    const core = coreOf(values, made);
    core.gatheredAt = resorts;
    const all = new Samples(core, this.isExact, this.isFull || other.isFull, this.isFound || other.isFound);
    all.isComputed = this.isComputed;
    return all;
  }

  includes(other: Samples): boolean {
    return this.core === other.core || other.values.every((_, i) => this.covers(other, i));
  }

  private saysAsMuch(other: Samples): boolean {
    const isAsVague = this.doubt >= other.doubt && (other.isExact || !this.isExact) && (this.isFull || !other.isFull) && (this.isFound || !other.isFound) && (this.isComputed || !other.isComputed) && (this.isPart || !other.isPart);
    return isAsVague && (this.owner === undefined || (this.owner === other.owner && this.place === other.place));
  }

  private of(owner: JS, place: int): Samples {
    this.owner = owner;
    this.place = place;
    return this;
  }

  private as(origin: Samples): Samples {
    if (!this.isUnknown) this.doubt = origin.doubt;
    if (!this.isUnknown) this.isComputed = origin.isComputed;
    if (!this.isUnknown) this.isPart = origin.isPart;
    return this.of(origin.owner, origin.place);
  }

  partOf(origin: Samples): Samples {
    return origin.isPart ? this.asPart() : this;
  }

  /** Only for what has just been made. */
  computed(is: boolean = true): Samples {
    if (!this.isUnknown) this.isComputed = is;
    return this;
  }

  private part: Samples | null = null;

  asPart(): Samples {
    if (this.isPart || this.isUnknown) return this;
    if (this.part !== null) return this.part;
    const keepsNames = this.values.every(v => typeof v !== "number");
    this.part = gather(this.values.slice(), this.isExact && keepsNames, this.isFull, this.isFound).as(this);
    this.part.isPart = true;
    return this.part;
  }

  doubted(doubt: Doubt): Samples {
    return doubt <= this.doubt || this.isUnknown ? this : this.withDoubt(doubt);
  }

  withDoubt(doubt: Doubt): Samples {
    if (doubt === this.doubt) return this;
    const made = new Samples(this.core, this.isExact, this.isFull, this.isFound).as(this);
    made.doubt = doubt;
    return made;
  }

  givenTo(owner: JS, place: int): Samples {
    return (owner === this.owner && place === this.place) || this.isUnknown ? this : new Samples(this.core, this.isExact, this.isFull, this.isFound).as(this).of(owner, place);
  }

  only(test: (v: JS, i: int) => boolean): Samples {
    if (this.values.every(test)) return this;
    if (this.values.length < 12) return new Samples(new Core(this.values.filter(test)), this.isExact, this.isFull, this.isFound).as(this);
    const { sorts, marks } = this;
    const kept = this.values.map(test);
    const made = new Core(this.values.filter((_, i) => kept[i]));
    made.knows(sorts.filter((_, i) => kept[i]), marks.filter((_, i) => kept[i]));
    const core = coreOf(made.values, made);
    if (this.core.gatheredAt === resorts) core.gatheredAt = resorts;
    return new Samples(core, this.isExact, this.isFull, this.isFound).as(this);
  }

  vague(): Samples {
    return this.isExact ? gather(this.values.slice(), false, this.isFull, this.isFound).as(this) : this;
  }

  has(v: JS): boolean {
    return this.core.has(v);
  }

  replace(old: JS, by: Samples): Samples {
    if (!this.has(old)) return this;
    return gather([...this.values.filter(v => v !== old), ...by.values], this.isExact && by.isExact, this.isFull || by.isFull, this.isFound).as(this);
  }

  replaceAll(by: Map<JS, Samples>): Samples {
    if (!this.values.some(v => v instanceof PlainObject && by.has(v))) return this;
    const all: JS[] = [];
    for (const v of this.values) {
      if (by.has(v)) all.push(...by.get(v)!.values);
      else all.push(v);
    }
    return gather(all, this.isExact, this.isFull, this.isFound).as(this);
  }

  describe(): string {
    const each = (v: JS): string => (v instanceof Closure ? "function " + v.code.name : v instanceof JSObject ? KINDS[kindOf(v)] + kinOf(v) + (canBeCopied(v) ? "" : "=") + (v.shape.isDict ? " dict" : pathOf(v.shape).replaceAll("\0", " ").slice(0, 40)) : isInt32(v) ? String(v) : KINDS[kindOf(v)]);
    return "?".repeat(this.doubt) + (this.isExact ? "" : "like ") + (this.isFull ? "and more: " : "") + this.values.map(each).join(" | ");
  }

  spell(tellsApart: boolean): string {
    if (this.values.length > 4) return "many;";
    if (!tellsApart) return this.sorts.join() + ";";
    const marks = this.marks;
    return (this.core.spelt ??= marks.join() + ";");
  }
}

/** Functions that are called in each other's place, too many to tell them apart. */
export class Crowd {
  readonly members: Gc<Map<Code, Closure>> = new Map<Code, Closure>();
  readonly given: Pool[] = [];
  readonly result = new Pool(false);
  returns = false;

  take(given: Samples[]): void {
    while (this.given.length < given.length) this.given.push(new Pool());
    for (let i = 0; i < given.length; i++) this.given[i].add(given[i].vague());
  }

  admit(f: Closure): void {
    const other = membership.get(f.code);
    if (other === this) return;
    progress.news++;
    for (const each of other === undefined ? [f] : [...other.members.values()]) {
      this.members.set(each.code, each);
      membership.set(each.code, this);
    }
    if (other !== undefined) this.take(other.given.map(pool => pool.samples));
    other?.members.clear();
  }
}

const membership = new Map<Code, Crowd>();

function enrol(known: JS[], more: JS[]): void {
  const first = more.some(v => v instanceof Closure) ? known.find(v => v instanceof Closure) : undefined;
  if (!(first instanceof Closure)) return;
  if (!membership.has(first.code)) new Crowd().admit(first);
  for (const v of more) if (v instanceof Closure) membership.get(first.code)!.admit(v);
}

export function crowdAmong(samples: Samples): Crowd | null {
  const first = samples.isFull && samples.core.kinds === 1 ? samples.values.find(v => v instanceof Closure) : undefined;
  return first instanceof Closure ? (membership.get(first.code) ?? null) : null;
}

/** What it has in common with those that it stands for. */
function kinOf(v: JSObject): int {
  return v instanceof Closure ? traitsOf(v.scope).number : v instanceof JSArray || v instanceof Collection ? traitsOf(v).contents().number : traitsOf(v).number;
}

export function isAlike(a: JS, b: JSObject): boolean {
  return a instanceof JSObject && (a === b || (kinOf(a) === kinOf(b) && sortOf(a) === sortOf(b)));
}

export const UNKNOWN = new Samples(new Core([]), false);
/** It remains to be seen. */
export const NONE = new Samples(new Core([]), false);
export const INTEGERS = new Samples(new Core([WHOLE]), false);
export const WHOLE_NUMBERS = new Samples(new Core([WHOLE, LARGE]), false);
export const HUGE_NUMBERS = new Samples(new Core([WHOLE, HUGE]), false);
export const NUMBERS = new Samples(new Core([WHOLE, PART]), false);
export const TEXTS = new Samples(new Core([TEXT]), false);
export const BOOLEANS = new Samples(new Core([true, false]), true);
const TRUE = new Samples(new Core([true]), true);
const FALSE = new Samples(new Core([false]), true);
export const NOTHING = new Samples(new Core([undefined]), true);

/** A program is rehearsed with a file of that name, which has so many spaces in it that what comes of them is plain to see. */
export const MADE_UP_NAME = "made-up-input";
export const MADE_UP_LENGTH = 7919;

export function namesInput(v: JS): boolean {
  return typeof v === "string" && v.length >= MADE_UP_NAME.length && v.length < 300 && v.includes(MADE_UP_NAME);
}

export function isMadeUpText(v: JS): boolean {
  return typeof v === "string" && v.length >= 300 && v.charCodeAt(150) === 32 && v.charCodeAt(200) === 32 && v.charCodeAt(250) === 32 && v.trim().length < 50;
}

function isMadeUp(v: JS): boolean {
  return typeof v === "number" ? v >= MADE_UP_LENGTH - 2 && v <= MADE_UP_LENGTH + 2 : namesInput(v) || isMadeUpText(v);
}

export function one(v: JS): Samples {
  if (v === true || v === false) return v ? TRUE : FALSE;
  return v === BLANK ? UNKNOWN : v === undefined ? NOTHING : isMadeUp(v) ? (typeof v === "string" ? TEXTS : INTEGERS) : new Samples(new Core([v]), true);
}

export function union(all: Samples[]): Samples {
  const distinct: Samples[] = [];
  for (const each of all) if (each !== NONE && !distinct.includes(each)) distinct.push(each);
  if (distinct.length < 4) return distinct.reduce<Samples>((sum, each) => sum.or(each), NONE);
  const values: JS[] = [];
  for (const each of distinct) for (const v of each.values) values.push(v);
  if (values.length === 0) return UNKNOWN;
  const made = gather(values, distinct.every(each => each.isExact || (each.isUnknown && values.some(v => typeof v !== "number"))), distinct.some(each => each.isFull), distinct.some(each => each.isFound), distinct.some(each => each.isComputed));
  made.isPart = distinct.some(each => each.isPart);
  for (const each of distinct) if (each.isUnknown || each.doubt > made.doubt) made.doubt = each.isUnknown ? Doubt.Anything : each.doubt;
  return made;
}

/** There are only so many. */
export const literals = new Set<string>([""]);

/** By sort: where `gather` may have put the first of it. */
let places = new Int32Array(1024);

const real = new Set<number>();

export function gather(all: JS[], isExact: boolean, isFull: boolean = false, isFound: boolean = false, isComputed: boolean = false): Samples {
  const lists = all.filter(v => v instanceof JSArray);
  if (lists.length > MOST_LISTS && new Set<int>(lists.map(sortOf)).size > MOST_LISTS) uniteLikeOnes(lists);
  const objects: JSObject[] = [];
  const sortsOfObjects: int[] = [];
  const others: JS[] = [];
  const seen = new Set<JS>();
  let isDisturbed = false;
  if (real.size > 0) real.clear();
  for (const v of all) {
    if (!(v instanceof JSObject)) {
      if (v !== BLANK && (v === 0 || others.length < 12 ? !others.some(other => sameValue(other, v)) : !seen.has(v))) others.push(v);
      if (others.length === 12 && seen.size === 0) for (const other of others) seen.add(other);
      else if (others.length > 12) seen.add(v);
      continue;
    }
    const sort = sortOf(v);
    if (v instanceof Closure && !traitsOf(v.scope).isImagined) {
      const mark = kinOf(v) * 2 ** 26 + sort;
      if (real.has(mark)) continue;
      real.add(mark);
      objects.push(v);
      sortsOfObjects.push(-1);
      continue;
    }
    if (sort >= places.length) places = new Int32Array(2 * sort);
    const noted = places[sort];
    const first = isDisturbed || objects.length < 16 ? sortsOfObjects.indexOf(sort) : noted < objects.length && sortsOfObjects[noted] === sort ? noted : -1;
    const second = first < 0 || first >= 12 ? -1 : sortsOfObjects.indexOf(sort, first + 1);
    if (first < 0) places[sort] = objects.length;
    if ((first >= 0 && kinOf(objects[first]) === kinOf(v)) || (second >= 0 && kinOf(objects[second]) === kinOf(v))) continue;
    if (first < 0 || (second < 0 && objects.length < 12)) {
      objects.push(v);
      sortsOfObjects.push(sort);
      continue;
    }
    isDisturbed = true;
    unite(objects[first], v);
    if (second < 0) continue;
    unite(objects[first], objects[second]);
    objects.splice(second, 1);
    sortsOfObjects.splice(second, 1);
  }
  if ((isFull || objects.length > MOST) && all.every(v => v == null || isCallable(v))) enrol(all, all);
  const sorted = others.map(sortOf);
  const most = (v: JS): int => (typeof v === "string" ? (areLiterals ? 96 : 6) : v instanceof JSSymbol ? 6 : isInt32(v) && !isComputed ? (areWhole ? 128 : 4) : 2);
  const areWhole = objects.length === 0 && others.every(v => v == null || typeof v === "boolean" || isInt32(v));
  const areLiterals = isExact && others.length > 6 && objects.length === 0 && others.every(v => (typeof v === "string" ? literals.has(v) : typeof v !== "number"));
  const isRepeated = (sort: int, i: int): boolean => (i === 0 || sorted[i - 1] !== sort) && sorted.reduce<int>((n, other) => n + (other === sort ? 1 : 0), 0) > most(others[i]);
  const staysExact = isExact && !sorted.some(isRepeated);
  const kept: JS[] = staysExact ? others.slice() : others.filter((_, i) => sorted.indexOf(sorted[i]) === i).map(typical);
  const made = new Samples(coreOf([...kept, ...(objects.length > MOST ? variety(objects) : objects)]), staysExact, isFull || objects.length > MOST, isFound);
  made.isComputed = isComputed;
  made.core.gatheredAt = resorts;
  return made;
}

/** One of each class comes first. */
function variety(objects: JSObject[]): JSObject[] {
  const protos = new Set<JSObject | null>();
  const isFirst = objects.map(o => o instanceof Closure || protos.size < protos.add(o.shape.proto).size);
  return [...objects.filter((_, i) => isFirst[i]), ...objects.filter((_, i) => !isFirst[i])].slice(0, MOST);
}

let isUniting = false;

function uniteLikeOnes(lists: JS[]): void {
  if (isUniting) return;
  isUniting = true;
  const first = new Map<int, Contents>();
  for (const list of lists) {
    absorb(list);
    const v = traitsOf(list).contents().samples.values.find(each => each != null);
    if (v === undefined) continue;
    const kind = typeof v === "number" ? -1 : typeof v === "string" ? -2 : v instanceof JSArray ? -3 : v instanceof JSObject ? sortOf(v.shape.proto) : -4;
    if (first.has(kind)) first.get(kind)!.all().unite(traitsOf(list).contents());
    else first.set(kind, traitsOf(list).contents());
  }
  isUniting = false;
}

export const progress = { news: 0 as int, isTold: false };

/** Of a property of many objects. */
export class Lookup {
  private readonly clock: int = watch.clock;
  private readonly changes: int = changes;
  private readonly resorts: int = resorts;
  private readonly owners = new Map<int, Samples>();

  constructor(
    readonly manner: int,
    /** Those that it is likely to be. */
    readonly subject: Samples,
    readonly result: Samples,
    /** For each of them. */
    readonly each: Gc<Samples[]>,
    private readonly countedOn: Gc<Pool[]>,
  ) {}

  holds(): boolean {
    if (this.changes !== changes || this.resorts !== resorts || this.countedOn.some(pool => pool.changedAt > this.clock)) return false;
    for (const pool of this.countedOn) pool.note();
    return true;
  }

  ownersOf(f: JS): Samples {
    const sort = sortOf(f);
    if (!this.owners.has(sort)) this.owners.set(sort, this.subject.only((_, i) => this.each[i].sorts.includes(sort)));
    return this.owners.get(sort)!;
  }
}

/** Who is reading, and what it has read. */
class Watch {
  clock = 0;
  run = 0;
  read: Gc<Pool[]> = [];
}

export const watch = new Watch();

export class Pool {
  private all_: Samples = NONE;
  changedAt = 0;
  private readBy = -1;
  private lastAdded: Samples = NONE;

  get samples(): Samples {
    this.note();
    return this.all_;
  }

  note(): void {
    if (this.readBy !== watch.run) watch.read.push(this);
    this.readBy = watch.run;
  }

  /** For who does not depend on it. */
  get peeked(): Samples {
    return this.all_;
  }

  touch(): void {
    this.changedAt = ++watch.clock;
  }

  /** Of a variable. */
  latest: Samples = NONE;
  assignedAt: Spot | null = null;

  assign(value: Samples): void {
    this.add(value);
    this.latest = value;
    this.assignedAt = value.values.some(v => v instanceof PlainObject) ? position.now() : null;
  }

  /** Who has added to it, or null if there are several. */
  writer: JS = undefined;

  constructor(private readonly isInMemory: boolean = true) {}

  add(more: Samples): void {
    if (more === this.lastAdded && more.values.length > 5) return;
    this.lastAdded = more;
    if (this.isInMemory && more.core.putAt !== changes) for (const v of more.values) if (v instanceof PlainObject) putInMemory(v);
    if (this.isInMemory && more.values.length > 5) more.core.putAt = changes;
    const all = this.all_.orTame(more.givenTo(undefined, 0));
    if (all === this.all_) return;
    if (progress.isTold) console.error("news", position.now()?.terrain.code.name, position.now()?.pc, this.all_.describe(), "+", more.describe());
    this.touch();
    progress.news++;
    this.all_ = all;
  }
}

const modes = new Map<Traits, Pool>();

/** How a generator is asked to go on. */
export function modesOf(generator: JS): Pool {
  poolIn(modes, traitsOf(generator)).add(one(0));
  return poolIn(modes, traitsOf(generator));
}

function poolIn<K>(pools: Map<K, Pool>, key: K): Pool {
  let pool = pools.get(key);
  if (pool === undefined) pools.set(key, (pool = new Pool()));
  return pool;
}

class Field extends Pool {
  /** By the shape that the object had then. */
  private readonly written = new Map<Shape | null, Pool>();
  private readonly held = new Map<Shape, Samples>();
  private heldAt = -1;
  readonly replacedAt = new Map<Shape, Spot>();
  private readonly keptAt = new Set<Shape>();

  addAt(shape: Shape | null, more: Samples): void {
    this.add(more);
    const pool = poolIn(this.written, shape);
    const old = pool.peeked;
    pool.add(more);
    if (pool.peeked === old) return;
    this.touch();
    if (shape === null || this.held.size < 8) return this.held.clear();
    for (const known of [...this.held.keys()]) if (descends(known, shape) || descends(shape, known)) this.held.delete(known);
  }

  replaceAt(shape: Shape, by: Spot, isBound: boolean): void {
    const known = this.replacedAt.get(shape);
    if (isBound === (known !== undefined) || this.keptAt.has(shape) || (!isBound && (known!.pc !== by.pc || known!.terrain !== by.terrain))) return;
    if (isBound) this.replacedAt.set(shape, by);
    else this.replacedAt.delete(shape);
    if (!isBound) this.keptAt.add(shape);
    this.held.clear();
    this.touch();
    progress.news++;
  }

  addAll(other: Field): void {
    this.add(other.peeked);
    other.touch();
    for (const [shape, pool] of other.written) this.addAt(shape, pool.peeked);
  }

  /** Objects do not go back. */
  at(shape: Shape, of: Traits, isEarly: boolean = true): Samples {
    const any = this.samples;
    if (this.written.size < 2 || shape.isDict) return any;
    if (!isEarly) return this.since(shape, shape.count, of);
    if (this.heldAt !== of.steps) this.held.clear();
    this.heldAt = of.steps;
    let all = this.held.get(shape);
    if (all !== undefined) return all;
    let count = 0;
    for (const then of this.replacedAt.keys()) if (then !== shape && descends(shape, then)) count = Math.max(count, then.count);
    this.held.set(shape, (all = this.since(shape, count, of)));
    return all;
  }

  private since(shape: Shape, count: int, of: Traits): Samples {
    let all = this.written.get(null)?.peeked ?? NONE;
    for (let then: Shape | null = shape; then !== null && then.count >= count; then = formerOf(then)) all = all.or(this.written.get(then)?.peeked ?? NONE);
    const later = new Set<Shape>([shape]);
    for (const then of later) {
      if (then !== shape) all = all.or(this.written.get(then)?.peeked ?? NONE);
      if (of.after.has(then)) for (const next of of.after.get(then)!) later.add(next.shape);
    }
    return all;
  }
}

function fieldOf(t: Traits, key: Key): Field {
  let field = t.fields.get(key);
  if (field === undefined) t.fields.set(key, (field = new Field()));
  return field;
}

function stageOf(o: JSObject): Shape | null {
  return goesByShape(o) ? o.shape : null;
}

/** What the elements, or the values of a collection, a dictionary, a promise or a generator may be. */
class Contents extends Pool {
  readonly number: int = sorts++;
  sameAs: Contents | null = null;
  keys = new Pool();
  grows = false;
  /** The program looks whether an element is there. */
  hasGaps = false;
  /** What is not there counts as 0. */
  isPatchy = false;
  /** There is no telling how far. */
  isFilled = false;
  isQueue = false;
  /** It gets properties now and then. */
  isExtended = false;
  isSampled = false;
  /** As long as it is known where everything has been put. */
  byIndex: Gc<Map<int, Pool>> | null = new Map<int, Pool>();
  /** It has been handed to somebody unknown. */
  isLost = false;
  /** Of the arrays, or -1. */
  length = -1;
  /** Of those that may be packed. */
  readonly births = new Set<int>();

  all(): Contents {
    return this.sameAs === null ? this : (this.sameAs = this.sameAs.all());
  }

  scatter(): void {
    if (this.byIndex !== null) for (const pool of this.byIndex.values()) pool.touch();
    this.byIndex = null;
  }

  /** Of an array that exists. */
  findAt(index: int, found: JS): void {
    if (this.byIndex?.has(index) === false) this.addAt(index, one(found));
  }

  addAt(index: int, more: Samples): void {
    this.add(more);
    if (this.byIndex !== null) poolIn(this.byIndex, index).add(more);
    if (this.byIndex !== null && this.byIndex.size > 256) this.scatter();
  }

  unite(theirs: Contents): void {
    if (this === theirs) return;
    theirs.sameAs = this;
    resorts++;
    this.isLost ||= theirs.isLost;
    this.isSampled ||= theirs.isSampled;
    for (const born of theirs.births) this.births.add(born);
    this.scatter();
    this.add(theirs.peeked);
    this.keys.add(theirs.keys.peeked);
    theirs.touch();
    theirs.keys.touch();
    this.grows ||= theirs.grows;
    this.hasGaps ||= theirs.hasGaps;
    this.isPatchy ||= theirs.isPatchy;
    this.isFilled ||= theirs.isFilled;
    this.isQueue ||= theirs.isQueue;
    this.isExtended ||= theirs.isExtended;
    if (this.length !== theirs.length) this.length = -1;
  }
}

class History {
  readonly versions = new Map<Shape, PlainObject>();
  /** How it has been put in memory, and which of these it has left before anybody looked. */
  readonly stored = new Set<Shape>();
  readonly passed = new Set<Shape>();
  readonly passedYoung = new Set<Shape>();
  /** Since it was last made. */
  isInMemory = false;
}

/** What an object has in common with the copies that stand for it at later stages. */
export class Traits {
  readonly fields = new Map<Key, Field>();
  /** Of the latest that it stands for, and how that has looked. */
  bornAt: Spot | null = null;
  readonly reached = new Map<Shape, Spot | null>();
  readonly outgrown = new Set<Shape>();
  readonly replaced = new Set<Key>();
  builder: JS = undefined;
  /** Its own, and those of all that have been united with it. */
  readonly history = new History();
  readonly histories: History[] = [this.history];
  private own = new Contents();
  /** There is no other object that it stands for. */
  isAlone = false;
  isImagined = false;
  /** It is used up. This one is not. */
  newest: JS = undefined;
  wasScanned = false;
  scanned = 0;
  wasSearched = false;
  hadHoles = false;
  /** Of a literal. */
  isCopy = false;
  /** How many times `Object.create` has been imagined on the way to it. */
  generation = 0;
  /** Before it was given more properties. */
  former: Shape | null = null;

  /** What they become while they are in memory. */
  readonly after = new Map<Shape, Gc<PlainObject[]>>();
  readonly number: int = sorts++;
  sameAs: Traits | null = null;
  isMerged = false;
  joined = 0;
  /** It gets properties by names that are computed, in no order. */
  isTable = false;
  readonly entered = new Set<Shape>();
  steps = 0;
  maker: JS = undefined;
  readonly births = new Set<Birth>();
  /** The properties that `++` or `--` is applied to. */
  readonly counters = new Set<Key>();

  all(): Traits {
    return this.sameAs === null ? this : (this.sameAs = this.sameAs.all());
  }

  private readonly staying = new Map<Shape, boolean>();
  private stayingAt = -1;

  /** One of them has got no further than that. */
  private readonly lasting = new Set<Shape>();

  endLife(): void {
    const size = this.lasting.size;
    for (const shape of this.reached.keys()) if (!this.outgrown.has(shape)) this.lasting.add(shape);
    if (this.lasting.size > size) changes++;
  }

  /** There is time to find an object with this shape. */
  stays(shape: Shape): boolean {
    if (this.stayingAt !== changes) this.staying.clear();
    this.stayingAt = changes;
    if (!this.staying.has(shape)) this.staying.set(shape, !this.after.has(shape) || this.histories.some(h => h.stored.has(shape) && !h.passed.has(shape) && (this.lasting.has(shape) || !h.passedYoung.has(shape))));
    return this.staying.get(shape)!;
  }

  noteStep(from: Shape, to: PlainObject): void {
    if (!this.after.has(from)) this.after.set(from, []);
    const all = this.after.get(from)!;
    if (all.length >= 12 || all.some(other => other.shape === to.shape)) return;
    all.push(to);
    this.steps++;
    changes++;
    progress.news++;
  }

  contents(): Contents {
    return this.own.all();
  }

  unite(theirs: Traits): void {
    theirs.sameAs = this;
    this.isMerged = true;
    this.isAlone = false;
    this.isImagined &&= theirs.isImagined;
    this.hadHoles ||= theirs.hadHoles;
    this.isTable ||= theirs.isTable;
    resorts++;
    changes++;
    progress.news++;
    this.histories.push(...theirs.histories);
    for (const [shape, versions] of theirs.after) for (const version of versions) this.noteStep(shape, version);
    for (const b of theirs.births) this.births.add(b);
    for (const key of theirs.counters) this.counters.add(key);
    this.contents().unite(theirs.contents());
    for (const [key, pool] of theirs.fields) {
      const mine = fieldOf(this, key);
      mine.writer = null;
      mine.addAll(pool);
    }
  }
}

class AllTraits {
  private readonly ofObjects = new Map<JSObject, Traits>();
  private readonly ofScopes = new Map<Scope, Traits>();
  private readonly ofIterators = new Map<Iter, Traits>();
  private readonly ofOthers = new Map<JS, Traits>();

  get(v: JS): Traits | undefined {
    return v instanceof JSObject ? this.ofObjects.get(v) : v instanceof Scope ? this.ofScopes.get(v) : v instanceof Iter ? this.ofIterators.get(v) : this.ofOthers.get(v);
  }

  has(v: JS): boolean {
    return this.get(v) !== undefined;
  }

  set(v: JS, t: Traits): void {
    if (v instanceof JSObject) this.ofObjects.set(v, t);
    else if (v instanceof Scope) this.ofScopes.set(v, t);
    else if (v instanceof Iter) this.ofIterators.set(v, t);
    else this.ofOthers.set(v, t);
  }

  values(): Traits[] {
    return [...this.ofObjects.values()];
  }
}

const traits = new AllTraits();
let changes = 0;

export function isKnown(v: JS): boolean {
  return traits.has(v);
}

export function isReallyHeld(o: JSObject, key: Key, found: JS): boolean {
  if (!(found instanceof JSObject) || traits.has(found)) return true;
  const holder = o.shape.find(key) >= 0 ? o : inheritedFrom(o.shape, key);
  return holder !== null && traits.get(holder)?.isImagined !== true && holder.slot(holder.shape.find(key)) === found;
}

export function traitsOf(v: JS): Traits {
  return firstTraitsOf(v).all();
}

function firstTraitsOf(v: JS): Traits {
  let found = traits.get(v);
  if (found !== undefined) return found;
  traits.set(v, (found = new Traits()));
  if (v instanceof DoubleArray && v.birth < Born.Doubles) found.contents().births.add(v.birth);
  if (v instanceof JSArray) found.contents().length = v.length;
  if (v instanceof PlainObject) found.history.versions.set(v.shape, v);
  if (v instanceof PlainObject && v.born >= Born.First) found.births.add(births[v.born - Born.First]);
  return found;
}

/** What has become of one that stands for others has become of those. */
export function shareFates(): void {
  for (const t of new Set<Traits>(traits.values())) {
    if (t.sameAs !== null || t.births.size < 2) continue;
    const all = new Set<Shape>();
    for (const b of t.births) for (const shape of b.reached) if (!shape.isSpecial) all.add(shape);
    for (const b of t.births) {
      const protos = new Set<JSObject | null>([...b.reached].map(shape => shape.proto));
      for (const shape of all) if (protos.has(shape.proto)) b.reach(shape);
    }
  }
}

/** Likewise for arrays. By birth: those that go with it. */
export function bornAlike(): Map<int, Gc<Set<int>>> {
  const alike = new Map<int, Gc<Set<int>>>();
  for (const t of traits.values()) {
    const all: Gc<Set<int>> = new Set<int>(t.contents().births);
    for (const born of [...all].filter(each => alike.has(each))) for (const other of [...alike.get(born)!]) all.add(other);
    for (const born of [...all]) alike.set(born, all);
  }
  for (const all of alike.values()) {
    const each = [...all].map(born => births[born - Born.First]);
    for (const b of each) {
      b.hasLeft ||= each.some(other => other.hasLeft);
      b.hasFraction ||= each.some(other => other.hasFraction);
      b.uses = Math.max(...each.map(other => other.uses));
    }
  }
  return alike;
}

export function renew(old: JS, v: JS): void {
  traitsOf(old).newest = v;
  traits.set(v, traitsOf(old));
}

function newest(v: JS): JS {
  return v instanceof Loose && (v instanceof PlainObject || v instanceof Closure) ? v : (traits.get(v)?.all().newest ?? v);
}

// ── properties ──

/** The shapes that end with a property in which the program has stored that. */
const withNull = new Set<Shape>();
const withUndefined = new Set<Shape>();
export function stepOf(shape: Shape, slot: int): Shape {
  return firstLike(shape.upTo(slot + 1));
}

export function remember(step: Shape, value: JS): void {
  if (value === null) withNull.add(step);
  if (value === undefined) withUndefined.add(step);
}

function goesByShape(o: JSObject): boolean {
  return o instanceof PlainObject && !o.shape.isDict && !o.shape.isSpecial;
}

/** Nobody has been seen to give it a property by a name that is not known. */
export function hasKnownNames(o: JSObject): boolean {
  return goesByShape(o) && traitsOf(o).contents().samples === NONE;
}

/** Of what the program has made, as far as it is not told apart. */
const crowds = new Map<number, Traits>();
const madeByProgram = new Map<number, Gc<PlainObject[]>>();

/** Objects without a class are only alike if they come from the same place. */
function crowdOf(o: JSObject): number {
  return sortOf(o) * 65536 + (o instanceof Loose && o.shape.proto === realm.objectProto ? o.born : 0);
}
const MOST_IN_CROWD = 256;

export function rememberObject(o: PlainObject): void {
  const like = crowdOf(o);
  if (!madeByProgram.has(like)) madeByProgram.set(like, []);
  if (madeByProgram.get(like)!.length < MOST_IN_CROWD) madeByProgram.get(like)!.push(o);
}

const toUnite: JSObject[] = [];

/** From now on the first stands for both. */
export function unite(a: JSObject, b: JSObject): void {
  toUnite.push(a, b);
  if (toUnite.length > 2) return;
  for (let i = 0; i < toUnite.length; i += 2) {
    const [x, y] = [toUnite[i], toUnite[i + 1]];
    if (x instanceof Closure && y instanceof Closure) uniteScopes(x.scope, y.scope);
    else uniteObjects(x, y);
  }
  toUnite.length = 0;
}

function uniteScopes(a: Scope | null, b: Scope | null): void {
  if (a === null || b === null || a.info !== b.info || traitsOf(a) === traitsOf(b)) return;
  for (const s of [a, b]) {
    for (let i = 0; i < s.vars.length; i++) {
      if (!isUnset(s.vars[i])) fieldOf(traitsOf(s), i as Key).add(one(s.vars[i]));
      if (!traitsOf(s).isImagined) fieldOf(traitsOf(s), i as Key).add(ofAllScopes.get(s.info)?.get(i)?.samples ?? NONE);
    }
  }
  traitsOf(a).unite(traitsOf(b));
  uniteScopes(a.parent, b.parent);
}

const toWriteDown: JSObject[] = [];

function writeDown(o: JSObject): void {
  toWriteDown.push(o);
  if (toWriteDown.length > 1) return;
  for (let i = 0; i < toWriteDown.length; i++) writeDownOne(toWriteDown[i]);
  toWriteDown.length = 0;
}

function writeDownOne(o: JSObject): void {
  const t = traitsOf(o);
  const isOfMany = (madeByProgram.get(crowdOf(o))?.length ?? 0) >= 128;
  for (let i = 0; !firstTraitsOf(o).isImagined && goesByShape(o) && i < Math.min(o.shape.count, 64); i++) {
    const v = o.slot(i);
    const crowd = v instanceof PlainObject && !traits.has(v) ? crowds.get(crowdOf(v)) : undefined;
    if (crowd !== undefined) traits.set(v, crowd);
    if (crowd !== undefined && crowd.joined++ < MOST_IN_CROWD) writeDown(v as JSObject);
    if (!(v instanceof Accessor)) fieldOf(t, o.shape.table.keys[i] as Key).addAt(o.shape, typeof v === "number" ? one(v).computed(isOfMany) : one(v));
  }
}

function uniteObjects(a: JSObject, b: JSObject): void {
  if (traitsOf(a) === traitsOf(b)) return;
  const likes = [crowdOf(a), crowdOf(b)];
  const isCrowd = !traitsOf(a).isImagined && !traitsOf(b).isImagined && goesByShape(a);
  if (!traitsOf(a).isMerged) writeDown(a);
  if (!traitsOf(b).isMerged) writeDown(b);
  traitsOf(a).unite(traitsOf(b));
  if (!isCrowd) return;
  for (const like of likes) {
    const crowd = crowds.get(like)?.all();
    if (crowd !== undefined && crowd !== traitsOf(a)) crowd.unite(traitsOf(a));
    if (crowd !== undefined) continue;
    crowds.set(like, traitsOf(a));
    for (const o of madeByProgram.get(like)?.slice() ?? []) if (!traits.has(o) && crowdOf(o) === like) unite(a, o);
  }
}

/** What was sealed or frozen, by what has become of it. */
const unrestricted = new Map<Shape, Shape>();

function formerOf(shape: Shape): Shape | null {
  return shape.parent ?? (shape.hasFixed ? (unrestricted.get(shape) ?? null) : null);
}

export function descends(shape: Shape, from: Shape): boolean {
  for (let at: Shape | null = shape; at !== null && at.count >= from.count; at = formerOf(at)) if (at === from) return true;
  return shape.isDict;
}

/** What the objects look like by the time that somebody finds them. */
export function asFound(samples: Samples): Samples {
  if (samples.foundAt === changes) return samples.found!;
  const { core, manner } = samples;
  if (core.foundAt !== changes || core.foundFor !== manner) core.found = samples.isExact || samples.values.some(v => v instanceof JSObject) ? findAgain(samples) : samples;
  core.foundAt = samples.foundAt = changes;
  core.foundFor = manner;
  return (samples.found = core.found)!;
}

function findAgain(samples: Samples): Samples {
  const all: JS[] = [];
  const seen = new Set<JSObject>();
  const add = (v: JS): void => {
    if (!(v instanceof PlainObject)) return void all.push(v);
    if (seen.has(v) || all.length > 4 * MOST) return;
    seen.add(v);
    const t = traitsOf(v);
    if (t.stays(v.shape)) all.push(v);
    if (t.after.has(v.shape)) for (const next of t.after.get(v.shape)!) add(next);
  };
  for (const v of samples.values) add(v);
  const isSame = all.length === samples.values.length && all.every((v, i) => v === samples.values[i]);
  return (isSame ? new Samples(samples.core, samples.isExact, samples.isFull, true) : gather(all, samples.isExact, samples.isFull, true, samples.isComputed)).doubted(samples.doubt).computed(samples.isComputed).partOf(samples);
}

export function enter(table: JSObject, key: Key, value: Samples): void {
  const t = traitsOf(table);
  fieldOf(t, key).addAt(null, value);
  t.contents().add(value);
  if (typeof key === "string") t.contents().keys.add(one(key));
}

/** Properties that all kinds of objects may have been given. */
const decorations = new Map<Key, Pool>();

export function decorate(key: Key, value: Samples): void {
  poolIn(decorations, key).add(value);
}

export function isDecoration(key: Key): boolean {
  return decorations.has(key);
}

export function load(o: JSObject, key: Key, found: JS): Samples {
  const holder = o.shape.find(key) >= 0 ? o : inheritedFrom(o.shape, key);
  const entered = holder === null ? traits.get(o)?.all().fields.get(key) : undefined;
  if (entered !== undefined && traitsOf(o).isTable) return asFound(entered.samples).or(one(found));
  if (holder === null) return o instanceof PlainObject && decorations.has(key) ? asFound(decorations.get(key)!.samples).or(one(found)) : one(found);
  const isMethod = holder !== o && (found instanceof Closure || found instanceof NativeFunction);
  const t = isMethod ? traits.get(holder)?.all() : traitsOf(holder);
  const field = isMethod ? t?.fields.get(key) : fieldOf(t!, key);
  const own = field?.at(holder.shape, t!, !field.replacedAt.has(holder.shape) || (!t!.replaced.has(key) && isYoung(holder))) ?? NONE;
  if (!goesByShape(holder)) return asFound(own.or(found === BLANK ? NONE : one(found)));
  let all = own === NONE ? one(found) : own;
  if (t?.isMerged === true && !t.isImagined) {
    const step = stepOf(holder.shape, holder.shape.find(key));
    if (withNull.has(step)) all = all.or(one(null));
    if (withUndefined.has(step)) all = all.or(NOTHING);
  }
  return asFound(all);
}

/** Before it happens. */
export function keepOld(o: JSObject, key: Key): void {
  const slot = o.shape.find(key);
  if (slot >= 0 && fieldOf(traitsOf(o), key).peeked === NONE && !(o.slot(slot) instanceof Accessor)) fieldOf(traitsOf(o), key).addAt(stageOf(o), one(o.slot(slot)));
}

const numbers = new Map<Key, Pool>();

/** What properties of that name hold elsewhere. */
export function numbersNamed(key: Key, otherwise: Samples): Samples {
  return numbers.get(key)?.samples ?? otherwise;
}

const varied = new Set<Key>();

/** Of an unknown object. What a constructor makes has all its properties. */
export function numbersOfInstances(key: Key): Samples {
  return varied.has(key) ? UNKNOWN : numbersNamed(key, UNKNOWN);
}

/** After it has happened. */
/** It is not known which of the values goes to which of several properties. */
export function suitableFor(o: JSObject, key: Key, value: Samples): Samples {
  const kinds = fieldOf(traitsOf(o), key).samples.core.kinds;
  const some = kinds === 0 ? value : value.only(v => (roughKindOf(v) & ~kinds) === 0);
  return some.isUnknown ? value : some;
}

export function store(o: JSObject, key: Key, value: Samples, notes: boolean, before: Shape = o.shape): void {
  const slot = o.shape.find(key);
  if (slot < 0 || (o.shape.flagsAt(slot) & P.Accessor) !== 0) return;
  fieldOf(traitsOf(o), key).addAt(goesByShape(o) ? before : null, value);
  if (o.shape.proto === realm.objectProto || value.values.some(v => typeof v !== "number")) varied.add(key);
  if (value.values.some(v => typeof v === "number")) poolIn(numbers, key).add(value.only(v => typeof v === "number").vague());
  if (o.shape.isDict) traitsOf(o).contents().add(value);
  if (!goesByShape(o)) return;
  if (notes) noteAllHeld(o, key, value);
  const isEarly = value.doubt === Doubt.TooEarly && value.values.some(v => typeof v !== "number");
  if (notes && (value.doubt === Doubt.Undefined || value.doubt === Doubt.Missing || isEarly || value === NONE)) noteHeld(o.shape, slot, undefined);
  if (notes && value !== NONE && (value.isUnknown || value.doubt === Doubt.Anything)) for (const v of [WHOLE, PART, TEXT, undefined, null, true, BLANK]) noteHeld(o.shape, slot, v);
  if (notes && value.isFull) noteHeld(o.shape, slot, realm.global);
}

const noted = new Map<Shape, Gc<Set<number>>>();

/** What is held goes through its stages there. */
export function noteAllHeld(o: JSObject, key: Key, value: Samples): void {
  const slot = o.shape.find(key);
  if (slot < 0 || !goesByShape(o)) return;
  const found = asFound(value);
  const step = stepOf(o.shape, slot);
  if (!noted.has(step)) noted.set(step, new Set<number>());
  for (let i = 0; i < found.values.length; i++) {
    const v = found.values[i];
    if (noted.get(step)!.has(found.marks[i])) continue;
    noted.get(step)!.add(found.marks[i]);
    noteHeld(o.shape, slot, v);
    if (!(v instanceof PlainObject) || firstLike(step).rare.held?.shapes.includes(NO_SHAPE) === true) continue;
    for (const [, versions] of traitsOf(v).after) for (const version of versions) if (descends(v.shape, version.shape) || descends(version.shape, v.shape)) noteHeld(o.shape, slot, version);
  }
}

export function canBeCopied(o: JS): o is PlainObject {
  return o instanceof PlainObject && goesByShape(o) && (o.flags & (O.IsProto | O.Promised)) === 0 && !traitsOf(o).isAlone;
}

export function copyOf(o: PlainObject): PlainObject {
  const made = new PlainObject(o.ownShape, o.ownShape.count + 4);
  for (let i = 0; i < o.ownShape.count; i++) made.slots[i] = o.slots[i];
  made.born = o.born;
  made.flags = o.flags;
  return made;
}

/** What stands for `o` now that it looks like `trial`. */
export function advanced(o: PlainObject, trial: PlainObject, isLate: boolean, isFound: boolean = false, isCertain: boolean = true): PlainObject {
  const t = traitsOf(o);
  const { history } = traits.get(o)!;
  const { versions } = history;
  if (trial.shape.parent === null && trial.shape.count === o.shape.count && o.shape.parent !== null) unrestricted.set(trial.shape, o.shape);
  if (isCertain && t.reached.has(o.shape)) t.reached.set(trial.shape, position.now());
  if (!t.isMerged && versions.size === 1) writeDown(o);
  let version = versions.get(trial.shape);
  if (version === undefined) {
    versions.set(trial.shape, (version = trial));
    traits.set(trial, traits.get(o)!);
    progress.news++;
    changes++;
  }
  if (!isLate) t.outgrown.add(o.shape);
  if (!isLate && !isInMemory(o)) return version;
  putInMemory(o);
  putInMemory(version);
  t.noteStep(o.shape, version);
  if (!isLate && !(isFound ? history.passedYoung : history.passed).has(o.shape)) changes++;
  if (!isLate) (isFound ? history.passedYoung : history.passed).add(o.shape);
  return version;
}

function putInMemory(o: PlainObject): void {
  const { history } = firstTraitsOf(o);
  history.isInMemory = true;
  if (!history.stored.has(o.shape)) changes++;
  history.stored.add(o.shape);
}

export function isInMemory(o: PlainObject): boolean {
  return firstTraitsOf(o).history.isInMemory || !traitsOf(o).isImagined;
}

/** How often they have been made in this round. */
const lives = new Map<Traits, int>();

export function endRound(): void {
  for (const [t, n] of lives) if (n > 1) t.endLife();
  lives.clear();
}

export function isMadeAgain(o: JS): void {
  if (!(o instanceof PlainObject)) return;
  firstTraitsOf(o).history.isInMemory = false;
  const t = traitsOf(o);
  if (position.isInOrder && lives.has(t)) t.endLife();
  if (position.isInOrder) lives.set(t, (lives.get(t) ?? 0) + 1);
  t.reached.clear();
  t.outgrown.clear();
  if (!position.isLastRound) t.replaced.clear();
  t.reached.set(o.shape, (t.bornAt = position.now()));
}


/** It has just been made, and has just got this shape. See `follows`. */
export function isYoung(o: JSObject, last: number = -1): boolean {
  const t = traitsOf(o), now = t.reached.has(o.shape) ? position.now() : null;
  return now !== null && now.follows(t.bornAt, -1) && now.follows(t.reached.get(o.shape) ?? null, last);
}

/** A property gets another value. If that is bound to happen to what has this shape, the first was a placeholder. */
export function replaces(o: PlainObject, key: Key): void {
  const t = traitsOf(o);
  if (!isYoung(o)) return;
  const isBound = isYoung(o, Infinity);
  if (isBound) t.replaced.add(key);
  fieldOf(t, key).replaceAt(o.shape, position.now()!, isBound);
}

/** It may have left this shape on another way, but not on this one. */
export function remains(o: PlainObject): void {
  if (!isYoung(o)) return;
  traitsOf(o).outgrown.delete(o.shape);
  if (firstTraitsOf(o).history.passedYoung.delete(o.shape)) changes++;
}

const MANY_LOOKS = 8;
const MANY_PROPERTIES = 32;

/** One more way for it to look would not help anybody. */
export function looksDifferentEnough(o: PlainObject): boolean {
  const { stored, passed, passedYoung } = firstTraitsOf(o).history;
  return stored.size - passed.size - passedYoung.size >= MANY_LOOKS || o.shape.count >= MANY_PROPERTIES;
}

export function hasHad(o: PlainObject, added: Key): boolean {
  return firstTraitsOf(o).history.versions.has(o.shape.with(added, P.All));
}

/** An object like `model` that counts as born where `site` was. */
export function reborn(model: PlainObject, site: PlainObject): PlainObject {
  if (model.shape.isDict) return model;
  const t = traitsOf(site);
  const { versions } = traits.get(site)!.history;
  let version = versions.get(model.shape);
  if (version === undefined) {
    versions.set(model.shape, (version = copyOf(model)));
    version.born = site.born;
    traits.set(version, traits.get(site)!);
    changes++;
  }
  if (traitsOf(model) !== t) for (const [key, pool] of traitsOf(model).fields) if (site.shape.find(key) < 0 && model.shape.find(key) >= 0) fieldOf(t, key).addAt(model.shape, pool.at(model.shape, traitsOf(model)));
  return version;
}

// ── elements ──

function isDense(a: JSArray): boolean {
  return !a.sparse || (a instanceof DoubleArray && a.hasDoubles);
}

/** Takes note of what is in it. */
export function absorb(v: JS, into: JS = v): void {
  if (v instanceof Collection) {
    for (let i = 0; i < Math.min(v.entries.length, 16); i++) {
      const key = v.entries[i].key;
      if (key === EMPTY) continue;
      traitsOf(into).contents().keys.add(one(key));
      traitsOf(into).contents().add(one(v.entries[i].value));
    }
  }
  if (v instanceof MatchArray) {
    for (let i = 0; v.hasGroup(i); i++) traitsOf(into).contents().add(one(v.group(i)).vague());
    return;
  }
  if (!(v instanceof JSArray)) return;
  if (v instanceof DoubleArray && v.birth < Born.Doubles) traitsOf(into).contents().births.add(v.birth);
  if (v !== into && v.length !== traitsOf(into).contents().length) traitsOf(into).contents().length = -1;
  const length = v instanceof DoubleArray && v.hasDoubles ? v.doubles.length : isDense(v) ? v.elems.length : Math.min(v.length, 8);
  const isTable = v === into && length > traitsOf(v).scanned && isDense(v) && v.elems.at(-1) instanceof Closure;
  const stride = isTable ? 1 : Math.max(length >> 5, 1);
  if (v === into) traitsOf(v).scanned = length;
  traitsOf(into).contents().isSampled ||= stride > 1 || length < v.length;
  for (let i = 0; i < length; i += i < 8 ? 1 : stride) if (i >= v.elems.length || v.elems[i] !== EMPTY) traitsOf(into).contents().add(one(getIndex(v, i)));
}

export function contentsOf(v: JS): Samples {
  if (!traitsOf(v).wasScanned || !traitsOf(v).isImagined) absorb(v);
  traitsOf(v).wasScanned = true;
  const all = asFound(traitsOf(v).contents().samples);
  return traitsOf(v).contents().isSampled ? all.asPart() : all;
}

export function hasHoles(v: JSArray): boolean {
  const t = traitsOf(v);
  if (!t.isImagined && !t.wasSearched) t.hadHoles ||= !isDense(v) || v.elems.slice(0, 256).includes(EMPTY);
  t.wasSearched = true;
  return t.hadHoles;
}

/** Everything that is ever in it, or null if that is not known. */
export function allIn(v: JS): Samples | null {
  if (!(v instanceof JSArray) || v instanceof MatchArray || v.length > 32 || traitsOf(v).hadHoles || traitsOf(v).contents().isLost) return null;
  const all = contentsOf(v);
  return all === NONE || (all.isExact && !all.isFull && all.doubt === Doubt.None) ? all : null;
}

export function keysOf(c: JS): Samples {
  absorb(c);
  return asFound(traitsOf(c).contents().keys.samples).vague();
}

export function returnedBy(generator: JS): Samples {
  return asFound(traitsOf(generator).contents().keys.samples);
}

/** A loop would have filled it. False if that is not what is in it. */
function fillWithNumbers(v: DoubleArray, wanted: Samples): boolean {
  if (wanted.values.some(x => x !== undefined && typeof x !== "number")) return false;
  const present = new Set<int>(v.doubles.slice(0, 16).map<int>(x => sortOf(x)));
  for (let i = 0; i < wanted.values.length; i++) {
    if (wanted.values[i] !== undefined && !present.has(wanted.sorts[i]) && (v.doubles.length < v.length || v.length < 8)) v.put(v.doubles.length, wanted.values[i]);
  }
  if (v.doubles.length > 0 && v.length <= 65536) v.fill(v.doubles[0], v.doubles.length, v.length);
  return true;
}

/** Sees to it that what is built in finds one of each. */
export function refill(v: JS): void {
  if (!(v instanceof JSArray) || v instanceof MatchArray || !isDense(v) || (v.flags & O.Extensible) === 0) return;
  const wanted = contentsOf(v);
  if (v instanceof DoubleArray && v.hasDoubles && fillWithNumbers(v, wanted)) return;
  const isImagined = traitsOf(v).isImagined;
  if (!isImagined && v.length >= 8) return;
  const present = new Set<int>();
  let holes = 0;
  for (let i = 0; i < Math.min(v.length, 16); i++) {
    if (i < v.elems.length ? v.elems[i] === EMPTY : getIndex(v, i) === undefined) holes++;
    else present.add(sortOf(getIndex(v, i)));
  }
  if (isImagined && holes === 0 && v.elems.length > 2 * MOST) v.elems.length = 0;
  if (v.length === 0) present.clear();
  let at = holes === v.length ? 0 : v.length;
  for (let i = 0; i < wanted.values.length; i++) if (!present.has(wanted.sorts[i])) setIndex(v, at++, wanted.values[i]);
}

// ── variables ──

const ofAllScopes = new Map<ScopeInfo, Gc<Map<int, Pool>>>();
const globals = new Map<Key, Pool>();

function poolOf<K>(all: Map<K, Gc<Map<int, Pool>>>, key: K, i: int): Pool {
  if (!all.has(key)) all.set(key, new Map<int, Pool>());
  return poolIn(all.get(key)!, i);
}

export function rememberVariable(info: ScopeInfo, i: int, value: JS): void {
  poolOf(ofAllScopes, info, i).add(one(value));
}

function isUnset(v: JS): boolean {
  return v === undefined || v === TDZ;
}

export function isOnlyAssignedBy(writer: JS, scope: Scope, i: int): boolean {
  return traitsOf(scope).fields.get(i as Key)?.writer === writer;
}

export function assign(writer: JS, scope: Scope, i: int, value: Samples): void {
  const own = fieldOf(traitsOf(scope), i as Key);
  own.writer = own.writer === undefined || own.writer === writer ? writer : null;
  if (own.peeked.isUnknown && !isUnset(scope.vars[i])) own.add(one(scope.vars[i]));
  own.assign(value);
}

/** What has become of the new objects that the variable is bound to hold. */
function justAssigned(pool: Pool): Samples {
  if (pool.assignedAt === null || position.isLastRound || position.now()?.follows(pool.assignedAt, Infinity) !== true) return NONE;
  if (pool.latest.values.some(v => v instanceof PlainObject && !traitsOf(v).reached.has(v.shape))) return NONE;
  const all = new Set<JS>(pool.latest.values);
  for (const v of all) {
    const t = v instanceof PlainObject ? traitsOf(v) : null;
    if (t?.after.has((v as PlainObject).shape) === true) for (const next of t!.after.get((v as PlainObject).shape)!) if (t!.reached.has(next.shape)) all.add(next);
  }
  return gather([...all].filter(v => !(v instanceof PlainObject) || !traitsOf(v).outgrown.has(v.shape)), pool.latest.isExact, pool.latest.isFull, true);
}

/** What has no value may yet get one. */
export function variable(scope: Scope | null, now: JS, i: int, isEarly: boolean): Samples {
  const pooled = scope === null ? NONE : fieldOf(traitsOf(scope), i as Key).samples;
  const fresh = scope === null ? NONE : justAssigned(fieldOf(traitsOf(scope), i as Key));
  if (!fresh.isUnknown) return fresh;
  const all = isUnset(now) ? pooled : pooled.or(one(now));
  return all.isUnknown ? (isEarly || all !== NONE ? all : one(now)) : asFound(all);
}

export function assignGlobal(key: Key, old: JS, value: Samples): void {
  const pool = poolIn(globals, key);
  if (pool.peeked.isUnknown && !isUnset(old)) pool.add(one(old));
  pool.assign(value);
}

export function globalNamed(key: Key, now: JS): Samples {
  const pooled = poolIn(globals, key).samples;
  const fresh = justAssigned(poolIn(globals, key));
  if (!fresh.isUnknown) return fresh;
  return asFound(isUnset(now) && !pooled.isUnknown ? pooled : pooled.or(one(now)));
}
