"use dough";
import { extend, hashIfFew, hashIfKnown, isAtom, rarely } from "dough";
import { EMPTY, heldAsInt32, identityHash, isInt32, isSameText, isSameWord, isSpecialized, makeRoom, placeOf } from "dough";
import { checkRoom, Gives, JSBigInt, JSObject, JSSymbol, Loose, newPair, noteUnusual, realm, sameValueZero, Steps } from "./index.ts";
import { changeNative, Deed, isHeir, isMirror, Iter, JSArray, KeyedIterator, noteTwin, orUndefined, Pair } from "./index.ts";
import type { JS } from "./index.ts";

class Entry implements Value {
  constructor(
    /** Empty once it is deleted. */
    public key: JS | Empty,
    public value: JS,
    readonly hash: u32,
    /** One more than the place of the next entry in the bucket. Without buckets all are in one, with those that are deleted. */
    public next: u32,
  ) {}
}

/** A time during which the entries kept their places. */
class Era {
  next: Era | null = null;
  /** What ended it: all places were given up, or these. */
  cleared = false;
  readonly dropped: u32[] = [];
}

export const NO_ERA = new Era();

function hashOfOther(k: JS): u32 {
  "use noinline";
  "use repeatable";
  if (isInt32(k)) return k >>> 0;
  if (typeof k === "number") return k === 0 ? 0 : identityHash(+k);
  return k instanceof JSBigInt ? k.hash() : k == null ? 4 : k === true ? 2 : 3;
}

function hashOfText(k: string): u32 {
  "use inline";
  const known = hashIfKnown(k) & 0x7fffffff;
  if (known >= 0x40000000) return known;
  rarely();
  return identityHash(k);
}

function hashOf(k: JS): u32 {
  "use inline";
  if (heldAsInt32(k)) return k >>> 0;
  return typeof k === "string" ? hashOfText(k) : k instanceof JSObject ? placeOf(k) : k instanceof JSSymbol ? k.hash : hashOfOther(k);
}

/** Numbers that are close together stay so, and do not collide. */
export function scatter(hash: u32, bits: Int<0, 31>): i32 {
  "use inline";
  return (hash + Math.imul(hash >>> bits, 0x9e3779b3)) | 0;
}

export function bucketOf(hash: u32, bits: Int<0, 31>): u32 {
  return scatter(hash, bits) & ((1 << bits) - 1);
}

/** `CanonicalizeKeyedCollectionKey` */
export function canonicalKey(k: JS): JS {
  return k === 0 ? 0 : k;
}

/** So many entries can do without buckets. */
const FEW = 4;
const MOST_EXPECTED = 1024;

/** A hash table that keeps the order of insertion. */
export abstract class Collection extends Loose {
  entries: Entry[] = [];
  size: u32 = 0;
  /** All before it are deleted. */
  first: u32 = 0;
  private buckets = new Uint32Array(0);
  /** There are two to the power of that. While there are none, it is how often the few entries have been gone through. */
  private bits: Int<0, 31> = 0;
  /** There is none for as long as nothing has iterated. */
  era: Era = NO_ERA;

  abstract iteratesPlainly(): boolean;

  appendKeys(to: JSArray, following: u16): void {
    checkRoom(to.elems.length + this.size);
    makeRoom(to.elems, (this.size + following) >>> 0);
    for (let i = this.first; i < this.entries.length; i++) if (this.entries[i].key !== EMPTY) to.elems.push(this.entries[i].key);
  }

  currentEra(): Era {
    if (this.era === NO_ERA) this.era = new Era();
    return this.era;
  }

  /** The place of the first entry from there on that is not deleted, or -1. */
  nextFrom(place: u32): i32 {
    "use noinline";
    for (let i = place; i < this.entries.length; i++) if (this.entries[i].key !== EMPTY) return i | 0;
    return -1;
  }

  private endEra(): Era | null {
    const old = this.era;
    if (old === NO_ERA) return null;
    this.era = old.next = new Era();
    return old;
  }

  /** One more than the place of the entry, or 0. */
  private find(key: JS, hash: u32): u32 {
    "use inline";
    const count = this.buckets.length;
    if (count === 0) return this.entries.length === 0 ? 0 : this.scan(key, hash);
    const at = this.buckets[(scatter(hash, this.bits) & (count - 1)) >>> 0];
    if (!isSpecialized()) return this.findFrom(key, hash, at);
    if (at === 0) return 0;
    const e = this.entries[at - 1];
    if (isSameWord(e.key, key)) return at;
    if (e.hash === hash) return this.walk(key, hash, at);
    return e.next === 0 || isSameWord(this.entries[e.next - 1].key, key) ? e.next : this.walk(key, hash, e.next);
  }

  private scan(key: JS, hash: u32): u32 {
    "use noinline";
    "use repeatable";
    let at: u32 = this.entries.length;
    for (; at > 0; at--) {
      const e = this.entries[at - 1];
      if (e.hash === hash && e.key !== EMPTY && (e.key === key || sameValueZero(e.key, key))) break;
    }
    if (this.bits < 31) this.bits++;
    else this.makeBuckets(FEW * 8);
    return at;
  }

  private findFrom(key: JS, hash: u32, first: u32): u32 {
    "use inline";
    let at = first;
    while (at !== 0) {
      const e = this.entries[at - 1];
      if (e.hash === hash && (e.key === key || sameValueZero(e.key as JS, key))) break;
      at = e.next;
    }
    return at;
  }

  private walk(key: JS, hash: u32, first: u32): u32 {
    "use noinline";
    "use repeatable";
    if (typeof key !== "string") return this.findFrom(key, hash, first);
    let at = first;
    while (at !== 0) {
      const e = this.entries[at - 1];
      if (e.hash === hash && typeof e.key === "string" && isSameText(e.key, key)) break;
      at = e.next;
    }
    return at;
  }

  private rebuild(): void {
    "use noinline";
    checkRoom(this.size + 1);
    const entries = this.entries;
    if (this.size < entries.length) {
      const era = this.endEra();
      let kept = 0;
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        if (e.key !== EMPTY) entries[kept++] = new Entry(e.key, e.value, e.hash, 0);
        else era?.dropped.push(i);
      }
      entries.length = kept;
      this.first = 0;
    }
    this.makeBuckets(entries.length * 2);
  }

  /** `this` is new, and is about to get up to so many. */
  expect(count: u32): void {
    if (count <= FEW) return;
    makeRoom(this.entries, Math.min(count, MOST_EXPECTED));
    this.makeBuckets(Math.min(count + (count >>> 1), MOST_EXPECTED));
  }

  private makeBuckets(least: int): void {
    const entries = this.entries;
    const bits = 32 - Math.clz32(Math.max(least, FEW * 2) - 1);
    const buckets = new Uint32Array(1 << bits);
    for (let i = 0; i < entries.length; i++) {
      if (entries[i].key === EMPTY) continue;
      const bucket = bucketOf(entries[i].hash, bits);
      entries[i].next = buckets[bucket];
      buckets[bucket] = i + 1;
    }
    this.buckets = buckets;
    this.bits = bits;
  }

  get hasBuckets(): boolean {
    return this.buckets.length !== 0;
  }

  private firstFor(hash: u32): u32 {
    "use inline";
    const count = this.buckets.length;
    if (count !== 0) return this.buckets[(scatter(hash, this.bits) & (count - 1)) >>> 0];
    rarely();
    return this.entries.length;
  }

  /** What `placeOf` says of what only equals itself */
  placeOfWord(key: JS, hash: u32): u32 {
    "use inline";
    let at = this.firstFor(hash);
    if (at !== 0 && isSameWord(this.entries[at - 1].key, key)) return at;
    rarely();
    while (at !== 0 && !isSameWord(this.entries[at - 1].key, key)) at = this.entries[at - 1].next;
    return at;
  }

  /** Or -1, if it takes longer to tell. */
  placeOfText(key: string): int {
    "use inline";
    const hash = hashIfKnown(key) & 0x7fffffff;
    let at = this.firstFor(hash);
    if (at !== 0 && isSameWord(this.entries[at - 1].key, key)) return at;
    rarely();
    if (hash < 0x40000000 || (this.buckets.length === 0 && this.entries.length > 1)) return -1;
    while (at !== 0 && this.entries[at - 1].hash !== hash) at = this.entries[at - 1].next;
    return at === 0 || isSameWord(this.entries[at - 1].key, key) ? at : -1;
  }

  /** It has the atom, which `v` is not. Its keys are to be found for such. */
  hasTwinOf(v: JS | Empty): boolean {
    return typeof v === "string" && !isAtom(v) && this.placeOfEqual(v) !== 0 && this.hasNames();
  }

  hasNames(): boolean {
    if (!this.hasBuckets || this.entries.length > 256 || !this.entries.every(e => typeof e.key === "string" && isAtom(e.key))) return false;
    for (const e of this.entries) noteTwin(e.key as string);
    return true;
  }

  /** What `placeOf` says */
  placeOfEqual(key: string): u32 {
    const hash = hashIfFew(key) || identityHash(key);
    if (this.buckets.length === 0) return this.find(key, hash);
    for (let at = this.firstFor(hash); at !== 0; at = this.entries[at - 1].next) {
      const e = this.entries[at - 1], it = e.key;
      if (e.hash === hash && typeof it === "string" && isSameText(it, key)) return at;
    }
    return 0;
  }

  /** One more than the place of the entry, or 0. */
  placeOf(key: JS): u32 {
    return this.find(key, hashOf(key));
  }

  /** `known`: 0 if it is not there, or else -1. Returns what `placeOf` says now. */
  putIn(key: JS, value: JS, known: int): u32 {
    const hash = hashOf(key), at = known === 0 ? 0 : this.find(key, hash);
    if (at !== 0) this.entries[at - 1].value = value;
    else this.add(key, value, hash);
    return at !== 0 ? at : this.entries.length;
  }

  contains(key: JS): boolean {
    "use open";
    return this.find(key, hashOf(key)) !== 0;
  }

  /** Empty if there is none. */
  lookUp(key: JS): JS | Empty {
    "use open";
    const at = this.find(key, hashOf(key));
    return at === 0 ? EMPTY : this.entries[at - 1].value;
  }

  put(key: JS, value: JS): void {
    "use open";
    const hash = hashOf(key);
    const at = this.find(key, hash);
    if (at !== 0) this.entries[at - 1].value = value;
    else this.add(key, value, hash);
  }

  private add(key: JS, value: JS, hash: u32): void {
    "use noinline";
    if (this.entries.length < FEW && this.buckets.length === 0) {
      this.entries.push(new Entry(canonicalKey(key), value, hash, this.entries.length));
      this.size++;
      return;
    }
    if (this.entries.length >= this.buckets.length) this.rebuild();
    const bucket = bucketOf(hash, this.bits);
    this.entries.push(new Entry(canonicalKey(key), value, hash, this.buckets[bucket]));
    this.buckets[bucket] = this.entries.length;
    this.size++;
  }

  private unlink(at: u32, bucket: u32): void {
    const after = this.entries[at - 1].next;
    let before = this.buckets[bucket];
    if (before === at) {
      this.buckets[bucket] = after;
      return;
    }
    while (this.entries[before - 1].next !== at) before = this.entries[before - 1].next;
    this.entries[before - 1].next = after;
  }

  take(key: JS): boolean {
    const hash = hashOf(key);
    const at = this.find(key, hash);
    if (at === 0) return false;
    if (this.buckets.length > 0) this.unlink(at, bucketOf(hash, this.bits));
    this.entries[at - 1].key = EMPTY;
    this.entries[at - 1].value = undefined;
    this.size--;
    while (this.first < this.entries.length && this.entries[this.first].key === EMPTY) this.first++;
    if (this.size * 8 < this.buckets.length && this.buckets.length > 64) this.shrink();
    return true;
  }

  private shrink(): void {
    this.rebuild();
    this.entries = this.entries.map(e => new Entry(e.key, e.value, e.hash, e.next));
  }

  clear(): void {
    const era = this.endEra();
    if (era !== null) era.cleared = true;
    this.entries = [];
    this.buckets = new Uint32Array(0);
    this.bits = 0;
    this.size = 0;
    this.first = 0;
  }

  /** For a script */
  store(key: JS, value: JS): void {
    "use inline";
    if (!isMirror(this)) return this.put(key, value);
    noteUnusual();
    changeNative(this, Deed.Put, key, value);
  }

  drop(key: JS): boolean {
    "use inline";
    if (!isMirror(this)) return this.take(key);
    noteUnusual();
    return changeNative(this, Deed.Take, key, undefined);
  }

  dropAll(): void {
    if (!isMirror(this)) return this.clear();
    noteUnusual();
    changeNative(this, Deed.Clear, undefined, undefined);
  }

  /** `this` is new. */
  copy(from: Collection): void {
    if (from.size < from.entries.length) {
      for (const e of from.entries) if (e.key !== EMPTY) this.put(e.key, e.value);
      return;
    }
    this.entries = from.entries.map(e => new Entry(e.key, e.value, e.hash, e.next));
    this.buckets = from.buckets.slice();
    this.bits = from.bits;
    this.size = from.size;
  }
}

export class JSMap extends Collection {
  /** Iterating over it gives its entries and runs no code. */
  iteratesPlainly(): boolean {
    "use inline";
    return (this.shape === realm.mapShape || isHeir(this.shape, realm.mapShape, 2)) && realm.mapIteration.areIntact();
  }
}

export class JSSet extends Collection {
  /** `this` is new, and `from` iterates plainly. */
  putAll(from: JSArray): void {
    this.expect(from.elems.length);
    for (let i = 0; i < from.elems.length; i++) this.put(orUndefined(from.elems[i]), undefined);
  }

  iteratesPlainly(): boolean {
    "use inline";
    return (this.shape === realm.setShape || isHeir(this.shape, realm.setShape, 3)) && realm.setIteration.areIntact();
  }
}

/** Goes over a collection, whatever happens to it meanwhile. */
export class Cursor implements Value {
  constructor(
    readonly over: Collection,
    public at: u32 = over.first,
    public era: Era = over.currentEra(),
  ) {}

  private catchUp(): void {
    "use noinline";
    for (let next = this.era.next; next !== null; next = next.next) {
      let gone = 0;
      while (gone < this.era.dropped.length && this.era.dropped[gone] < this.at) gone++;
      this.at = this.era.cleared ? 0 : this.at - gone;
      this.era = next;
    }
  }

  /** The place of the next entry, or -1. */
  advance(): int {
    if (this.era.next !== null) this.catchUp();
    const entries = this.over.entries;
    for (let i = this.at; i < entries.length; i++) {
      if (entries[i].key === EMPTY) continue;
      this.at = i + 1;
      return i;
    }
    return -1;
  }

  peek(): int {
    const i = this.advance();
    if (i >= 0) this.at = i;
    return i;
  }

  /** Empty at the end. */
  nextKey(): JS | Empty {
    const i = this.advance();
    return i < 0 ? EMPTY : this.over.entries[i].key;
  }
}

const DONE = 0xffffffff;

export class CollectionIterator extends KeyedIterator {
  private at: u32;
  private era: Era;

  constructor(
    readonly over: Collection,
    gives: Gives,
  ) {
    "use open";
    super(over instanceof JSMap ? Steps.Map : Steps.Set, gives);
    this.at = over.first;
    this.era = over.currentEra();
  }

  moveTo(at: u32, era: JS): void {
    this.at = at;
    this.era = era as Era;
  }

  isUnderWay(): boolean {
    return this.at !== DONE && this.at > this.over.first;
  }

  /** What it will give, if nothing changes. */
  preview(): JS[] {
    const rest: JS[] = [];
    const cursor = new Cursor(this.over, this.at, this.era);
    for (let i = this.at === DONE ? -1 : cursor.advance(); i >= 0; i = cursor.advance()) rest.push(this.valueAt(i) as JS);
    return rest;
  }

  private valueAt(i: int): JS | Empty {
    "use inline";
    if (this.gives === Gives.Keys) return this.over.entries[i].key;
    if (this.gives === Gives.Values) return this.over.entries[i].value;
    return newPair(this.over.entries[i].key, this.steps === Steps.Map ? this.over.entries[i].value : this.over.entries[i].key);
  }

  /** The next entry if it comes right after the last, -1 if there is none, else -2. */
  advanceAtOnce(): int {
    "use inline";
    const i = this.at;
    if (this.era.next !== null) return -2;
    if (i >= this.over.entries.length) return (this.at = DONE), -1;
    if (this.over.entries[i].key === EMPTY) return -2;
    this.at = i + 1;
    return i;
  }

  advance(): int {
    if (this.at === DONE) return -1;
    const cursor = new Cursor(this.over, this.at, this.era);
    const i = cursor.advance();
    this.at = i < 0 ? DONE : cursor.at;
    this.era = cursor.era;
    return i;
  }

  private slowStepEntry(): Pair {
    "use noinline";
    const i = this.advance();
    if (i < 0) return new Pair(EMPTY, undefined);
    return new Pair(this.over.entries[i].key, this.steps === Steps.Map ? this.over.entries[i].value : (this.over.entries[i].key as JS));
  }

  stepEntry(): Pair {
    "use inline";
    "use open";
    const i = this.at;
    if (this.era.next === null) {
      if (i >= this.over.entries.length) {
        this.at = DONE;
        return new Pair(EMPTY, undefined);
      }
      const key = this.over.entries[i].key;
      if (key !== EMPTY) {
        const value = this.steps === Steps.Map ? this.over.entries[i].value : key;
        this.at = i + 1;
        return new Pair(key, value);
      }
    }
    noteUnusual();
    return this.slowStepEntry();
  }

  step(): JS | Empty {
    "use open";
    const entry = this.stepEntry();
    if (entry.first === EMPTY || this.gives === Gives.Keys) return entry.first;
    return this.gives === Gives.Values ? entry.second : newPair(entry.first, entry.second);
  }

  /** What `forEach` passes, right after a step. */
  lastKey(): JS {
    "use inline";
    return this.over.entries[this.at - 1].key as JS;
  }

  lastValue(): JS {
    "use inline";
    return this.steps === Steps.Map ? this.over.entries[this.at - 1].value : (this.over.entries[this.at - 1].key as JS);
  }

  private drainQuickly(into: (JS | Empty)[]): void {
    const entries = this.over.entries;
    const isOfValues = this.gives === Gives.Values && this.steps === Steps.Map;
    let filled = into.length;
    extend(into, filled + this.over.size, EMPTY);
    for (let i = this.at; i < entries.length && filled < into.length; i++) if (entries[i].key !== EMPTY) into[filled++] = isOfValues ? entries[i].value : entries[i].key;
    into.length = filled;
    this.at = DONE;
  }

  drain(into: JSArray): void {
    checkRoom(into.elems.length + this.over.size);
    makeRoom(into.elems, this.over.size);
    if (this.era.next === null && this.gives !== Gives.Entries) this.drainQuickly(into.elems);
    for (let v = this.step(); v !== EMPTY; v = this.step()) into.elems.push(v);
  }
}

/** `c` iterates plainly. */
export function collectionIter(c: Collection): Iter {
  "use inline";
  return new CollectionIterator(c, c instanceof JSMap ? Gives.Entries : Gives.Keys).record();
}
