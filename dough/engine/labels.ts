"use dough";
// Shapes that differ often have a property in the same slot. A shape says by slot which that is: 0 if nobody has asked.
import { as16, ctz64, eq, load, packSigned16, simd128, splat32, topBits, weak } from "dough";
import { Accessor, Cache, consult, dependOnProtos, getCached, holderOf, isCacheable, isPlainChain, JSObject } from "./index.ts";
import { JSSymbol, Loose, mayBeVirtual, NO_SHAPE, P, setCached, Shape } from "./index.ts";
import type { JS, Key } from "./index.ts";

export const NO_LABEL = 0xffff;
const numbers = new Map<Key, u16>();
let last: u16 = 0;

export function labelOf(key: Key): u16 {
  const known = key instanceof JSSymbol ? key.label : (numbers.get(key) ?? 0);
  if (known !== 0 || typeof key === "number" || last === NO_LABEL - 1) return known || NO_LABEL;
  last = (last + 1) & 0xffff;
  if (key instanceof JSSymbol) key.label = last;
  else numbers.set(key, last);
  return last;
}

function label(o: Loose, slot: Int<0, 31>): void {
  "use cold";
  const shape = o.ownShape;
  if (slot >= shape.count || shape.isDict) return void (shape.labels[slot] = NO_LABEL);
  const key = shape.table.keys[slot] as Key;
  const isPlain = (shape.flagsAt(slot) & (P.Accessor | P.Writable)) === P.Writable || (key instanceof JSSymbol && key.isPrivateMethod);
  shape.labels[slot] = isPlain && isCacheable(o, key) ? labelOf(key) : NO_LABEL;
}

export function isLabelled(o: Loose, slot: Int<0, 31>, it: u16): boolean {
  if (o.ownShape.labels[slot] === 0 && heritages.get(it)?.note(o) !== true) label(o, slot);
  return o.ownShape.labels[slot] === it;
}

/** One of the first sixteen, or else 16. `twice`: the label in both halves */
export function slotOfLabel(o: Loose, twice: u32): Int<0, 64> {
  "use inline";
  const d = simd128(), all = o.ownShape.labels, wanted = as16(splat32(d, twice));
  return ctz64(topBits(packSigned16(eq(load(d, all, 0), wanted), eq(load(d, all, 8), wanted))) | 0x10000n);
}

export function slotToLabel(o: Loose, key: Key, it: u16): Int<0, 16> {
  const slot = o.ownShape.find(key);
  return slot >= 0 && slot < 16 && isLabelled(o, slot, it) ? slot : 16;
}

const MOST_HEIRLOOMS = 12;
const heritages = new Map<u16, Heritage>();
const byKey = new Map<Key, Heritage>();

/** Where a shape has no slot, it says what it inherits under a name. */
export class Heritage extends Cache {
  readonly at: Int<16, 31> = 31 - (byKey.size & 15);
  private readonly functions: Weak<JSObject> = weak<JSObject>(MOST_HEIRLOOMS);
  private readonly accessors: Weak<Accessor> = weak<Accessor>(MOST_HEIRLOOMS);
  /** The last stands for nothing. */
  private readonly marks = new Uint16Array(MOST_HEIRLOOMS + 1);
  private marked: Weak<Shape> = weak<Shape>(16);
  private count = 0;

  private find(it: JS): int {
    if (it === undefined) return MOST_HEIRLOOMS;
    for (let i = 0; i < MOST_HEIRLOOMS; i++) if (this.functions[i] === it || this.accessors[i] === it) return i;
    return -1;
  }

  /** `it`: a function or an accessor that is watched, or nothing. 0 if there is no room. */
  markFor(it: JS): u16 {
    const known = this.find(it);
    if (known >= 0 && this.marks[known] !== 0) return this.marks[known];
    let i = known < 0 ? 0 : known;
    while (i < MOST_HEIRLOOMS && (this.functions[i] != null || this.accessors[i] != null)) i++;
    if ((i === MOST_HEIRLOOMS && it !== undefined) || last === NO_LABEL - 1) return 0;
    if (it instanceof JSObject) this.functions[i] = it;
    else if (it instanceof Accessor) this.accessors[i] = it;
    heritages.delete(this.marks[i]);
    heritages.set((this.marks[i] = last = (last + 1) & 0xffff), this);
    this.clear();
    return last;
  }

  note(o: Loose): boolean {
    "use cold";
    const shape = o.ownShape, key = this.key;
    if (shape.count > this.at || shape.isDict || shape.isGrowing || shape.find(key) >= 0) return false;
    if (!isCacheable(o, key) || mayBeVirtual(o, key) || !isPlainChain(o)) return false;
    const holder = holderOf(shape.proto, key), slot = holder?.shape.find(key) ?? 0;
    const isWatched = holder !== null && (holder.shape.flagsAt(slot) & P.Watched) !== 0;
    const i = holder === null ? MOST_HEIRLOOMS : isWatched ? this.find(holder.slot(slot) ?? 0) : -1;
    consult(o, holder, key);
    if (this.count === this.marked.length) this.makeRoom();
    this.marked[this.count++] = shape;
    shape.labels[this.at] = (i >= 0 && this.marks[i]) || NO_LABEL;
    return true;
  }

  private makeRoom(): void {
    const all = this.marked;
    let left = 0;
    for (let i = 0; i < all.length; i++) if (all[i] != null) left++;
    this.marked = weak<Shape>(2 * left + 16);
    this.count = 0;
    for (let i = 0; i < all.length; i++) if (all[i] != null) this.marked[this.count++] = all[i];
  }

  clear(): void {
    for (let i = 0; i < this.count; i++) {
      const shape = this.marked[i];
      if (shape != null) shape.labels[this.at] = 0;
      this.marked[i] = null;
    }
    this.count = 0;
  }
}

export function heritageOf(key: Key): Heritage {
  let it = byKey.get(key);
  if (it === undefined) byKey.set(key, (it = new Heritage(key)));
  dependOnProtos(it);
  return it;
}

function labelFor(v: JS, c: Cache): void {
  "use inline";
  if (!(v instanceof Loose)) return;
  if (v.ownShape.labels[(c.usual - 1) & 31] === 0) label(v, (c.usual - 1) & 31);
  if (v.ownShape.labels[(c.second - 1) & 31] === 0 && c.second !== 0) label(v, (c.second - 1) & 31);
}

export function getLabelling(v: JS, c: Cache): JS {
  "use noinline";
  labelFor(v, c);
  return getCached(v, c);
}

export function setLabelling(v: JS, c: Cache, value: JS, strict: boolean): void {
  "use noinline";
  labelFor(v, c);
  setCached(v, c, value, strict);
}

export function noteSlots(first: Cache): void {
  for (const c of first.links) {
    if (c.own === NO_SHAPE || c.own.isDict || c.slot > 31) continue;
    if (first.usual === 0) first.usual = (c.slot + 1) & 255;
    else if (first.second === 0 && first.usual !== c.slot + 1) first.second = (c.slot + 1) & 255;
  }
}
