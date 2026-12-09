"use on demand";
"use among threads";
import { divCeil } from "../../../rust/integers.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { Records, recordsMade, recordsOver, swapRecords } from "../../../rust/records.ts";
import { type ListLike, Vec, filled, pinned, roomy, vecOf } from "../../../rust/vec.ts";
import { bitOf, swap, u64, wrapU64 } from "dough";
import { ownClone_2, ownClone_3 } from "../../common/traits.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import {
  type BasicBlock,
  type BlockId,
  type DeclarationId,
  type FunctionId,
  type IdentifierId,
  OfIdentifierId,
  type Place,
  type ReactiveScopeDependency,
  type ScopeId,
} from "./index.ts";
import type { DependencyNode } from "../inference/propagate-scope-dependencies-hir.ts";

/** With no more entries than this the keys are scanned and there is no table. */
const SCAN_MAX: usize = 8;

/** The ids that share a page of a `Table`. */
const PAGE: u32 = 32;

/** A number for each id, zero for most. */
class Table implements Value {
  constructor(
    /**
     * By id / `PAGE` less `firstPage`: which of the pages in `slots` is that of the id,
     * counted from one, or zero.
     */
    readonly pages: Inline<Pinned<Vec<u32>>>,
    readonly slots: Inline<Pinned<Vec<u32>>>,
    public firstPage: u32,
  ) {}

  moved(): Table {
    return new Table(this.pages.moved(), this.slots.moved(), this.firstPage);
  }

  become(this: Pinned<Table>, other: Table): void {
    this.pages.become(other.pages);
    this.slots.become(other.slots);
    this.firstPage = other.firstPage;
  }

  clone(this: Pinned<Table>): Table {
    return new Table(this.pages.clone(), this.slots.clone(), this.firstPage);
  }

  static new(): Table {
    "use inline";
    return new Table(new Vec<u32>(), new Vec<u32>(), 0);
  }

  /** Nothing was ever written. */
  isEmpty(this: Pinned<Table>): boolean {
    return this.pages.length === 0;
  }

  clear(this: Pinned<Table>): void {
    "use inline";
    this.pages.length = 0;
    this.slots.length = 0;
  }

  get(this: Pinned<Table>, id: u32): u32 {
    "use inline";
    const at = (Math.trunc(id / PAGE) - this.firstPage) >>> 0;
    if (at < this.pages.length) {
      const page = this.pages.room[at];
      if (page !== 0) return this.slots.room[((Math.imul((page - 1) >>> 0, PAGE) >>> 0) + (id % PAGE)) >>> 0];
    }
    return 0;
  }

  /**
   * `pages` doubles at the end where it is too short, so that ids which come in rising or in
   * falling order lengthen it seldom.
   */
  addPage(this: Pinned<Table>, number: u32): u32 {
    "use noinline";
    if (this.pages.length === 0) this.firstPage = number;
    if (number < this.firstPage) {
      const missing = Math.max((this.firstPage - number) >>> 0, this.pages.length);
      const missing2 = Math.min(missing, this.firstPage);
      const pages = pinned(roomy<u32>(missing2 + this.pages.length));
      pages.resize(missing2, 0);
      pages.add(this.pages.all());
      this.pages.become(pages);
      this.firstPage = (this.firstPage - missing2) >>> 0;
    }
    const at = (number - this.firstPage) >>> 0;
    if (at >= this.pages.length) this.pages.resize(Math.max(at + 1, this.pages.length * 2), 0);
    this.slots.add(filled(32, 0));
    this.pages.room[at] = Math.trunc(this.slots.length / PAGE);
    return this.pages.room[at];
  }
}

/** The keys in insertion order, and where each is. */
class IdIndex<K extends number> implements Value {
  constructor(
    readonly keys: Inline<Pinned<Vec<K>>>,
    /** By id: the position of the key plus one. Empty until there are more than `SCAN_MAX` keys. */
    readonly places: Inline<Pinned<Table>>,
  ) {}

  moved(): IdIndex<K> {
    return new IdIndex<K>(this.keys.moved(), this.places.moved());
  }

  become(this: Pinned<IdIndex<K>>, other: IdIndex<K>): void {
    this.keys.become(other.keys);
    this.places.become(other.places);
  }

  clone(this: Pinned<IdIndex<K>>): IdIndex<K> {
    return new IdIndex<K>(this.keys.clone(), this.places.clone());
  }

  static new(): IdIndex<u32> {
    "use inline";
    return new IdIndex<u32>(new Vec<u32>(), Table.new());
  }

  clear(this: Pinned<IdIndex<K>>): void {
    "use inline";
    this.keys.length = 0;
    this.places.clear();
  }

  position(this: Pinned<IdIndex<K>>, key: K): usize | null {
    if (this.places.isEmpty()) {
      const all = this.keys.all();
      return positionFrom(0, all.length, i => all[i] === key);
    }
    const x = this.places.get(key);
    if (x < 1) return null;
    return x - 1;
  }

  /** Appends a key that is not there and says where it is. */
  push(this: Pinned<IdIndex<K>>, key: K): usize {
    const at = this.keys.length;
    this.keys.push(key);
    if (!this.places.isEmpty()) {
      const next = at + 1;
      const x = Math.trunc(key / PAGE);
      const known: u32 | null = x >= this.places.firstPage ? x - this.places.firstPage : null;
      const page2: u32 | null = known !== null ? (known < this.places.pages.length ? this.places.pages.room[known] : null) : null;
      const page = page2 !== null && page2 !== 0 ? page2 : this.places.addPage(Math.trunc(key / PAGE));
      const at2 = ((Math.imul((page - 1) >>> 0, PAGE) >>> 0) + (key % PAGE)) >>> 0;
      this.places.slots.room[at2] = next;
    } else if (at >= SCAN_MAX) {
      this.fillPlaces();
    }
    return at;
  }

  fillPlaces(this: Pinned<IdIndex<K>>): void {
    "use cold";
    this.places.clear();
    const all = this.keys.all();
    for (let at = 0; at < all.length; at++) {
      const key = all[at];
      const next = ((at >>> 0) + 1) >>> 0;
      const x = Math.trunc(key / PAGE);
      const known: u32 | null = x >= this.places.firstPage ? x - this.places.firstPage : null;
      const page2: u32 | null = known !== null ? (known < this.places.pages.length ? this.places.pages.room[known] : null) : null;
      const page = page2 !== null && page2 !== 0 ? page2 : this.places.addPage(Math.trunc(key / PAGE));
      const at2 = ((Math.imul((page - 1) >>> 0, PAGE) >>> 0) + (key % PAGE)) >>> 0;
      this.places.slots.room[at2] = next;
    }
  }

  /** Keeps the order of the rest. */
  shiftRemoveAt(this: Pinned<IdIndex<K>>, at: usize): K {
    const key = this.keys.remove(at);
    if (!this.places.isEmpty()) {
      const x = Math.trunc(key / PAGE);
      const known: u32 | null = x >= this.places.firstPage ? x - this.places.firstPage : null;
      const page2: u32 | null = known !== null ? (known < this.places.pages.length ? this.places.pages.room[known] : null) : null;
      const page = page2 !== null && page2 !== 0 ? page2 : this.places.addPage(Math.trunc(key / PAGE));
      const at2 = ((Math.imul((page - 1) >>> 0, PAGE) >>> 0) + (key % PAGE)) >>> 0;
      this.places.slots.room[at2] = 0;
      for (let i = at; i < this.keys.length; i++) {
        const later = this.keys.room[i];
        const x = Math.trunc(later / PAGE);
        const known: u32 | null = x >= this.places.firstPage ? x - this.places.firstPage : null;
        const page: u32 | null = known !== null ? (known < this.places.pages.length ? this.places.pages.room[known] : null) : null;
        const page2 = page !== null && page !== 0 ? page : this.places.addPage(Math.trunc(later / PAGE));
        const at2 = ((Math.imul((page2 - 1) >>> 0, PAGE) >>> 0) + (later % PAGE)) >>> 0;
        this.places.slots.room[at2] = (this.places.slots.room[at2] - 1) >>> 0;
      }
    }
    return key;
  }

  /** The last key takes the place of the removed one. */
  swapRemoveAt(this: Pinned<IdIndex<K>>, at: usize): K {
    const key = this.keys.swapRemoveNumber(at);
    if (!this.places.isEmpty()) {
      const x = Math.trunc(key / PAGE);
      const known: u32 | null = x >= this.places.firstPage ? x - this.places.firstPage : null;
      const page2: u32 | null = known !== null ? (known < this.places.pages.length ? this.places.pages.room[known] : null) : null;
      const page = page2 !== null && page2 !== 0 ? page2 : this.places.addPage(Math.trunc(key / PAGE));
      const at2 = ((Math.imul((page - 1) >>> 0, PAGE) >>> 0) + (key % PAGE)) >>> 0;
      this.places.slots.room[at2] = 0;
      if (at < this.keys.length) {
        const moved = this.keys.room[at];
        const next = ((at >>> 0) + 1) >>> 0;
        const x = Math.trunc(moved / PAGE);
        const known: u32 | null = x >= this.places.firstPage ? x - this.places.firstPage : null;
        const page: u32 | null = known !== null ? (known < this.places.pages.length ? this.places.pages.room[known] : null) : null;
        const page2 = page !== null && page !== 0 ? page : this.places.addPage(Math.trunc(moved / PAGE));
        const at2 = ((Math.imul((page2 - 1) >>> 0, PAGE) >>> 0) + (moved % PAGE)) >>> 0;
        this.places.slots.room[at2] = next;
      }
    }
    return key;
  }
}

/** Insertion-ordered map keyed by a `u32` newtype id. */
export class IdMap<K extends number, V, U extends ListLike<V> = Vec<V>> implements Value {
  constructor(
    readonly index: Inline<Pinned<IdIndex<K>>>,
    readonly values: Inline<Pinned<U>>,
  ) {}

  moved(): IdMap<K, V, U> {
    return new IdMap<K, V, U>(this.index.moved(), this.values.moved());
  }

  become(this: Pinned<IdMap<K, V, U>>, other: IdMap<K, V, U>): void {
    this.index.become(other.index);
    this.values.become(other.values);
  }

  static default<K extends number, V, ItsClass, U extends ListLike<V> = Vec<V>>(
    classOfIts: ItsClass,
    default2: () => IdMap<K, V, U>,
  ): Pinned<IdMap<K, V, U>> {
    return default2();
  }

  keys<V extends W, U extends ListLike<V>, W>(this: Pinned<IdMap<K, V, U>>): Lasting<K[]> {
    return this.asSlices<V, U, W>()[0];
  }

  entriesValues<V extends W, U extends ListLike<V>, W>(this: Pinned<IdMap<K, V, U>>): Lasting<W[]> {
    return this.asSlices<V, U, W>()[1];
  }

  valuesMut<V extends W, U extends ListLike<V>, W>(this: Pinned<IdMap<K, V, U>>): Lasting<W[]> {
    return this.asMutSlices<Inline<V>, U, W>()[1];
  }

  entriesIntoEntries(this: Pinned<IdMap<K, V, U>>): [Pinned<Vec<K>>, Pinned<U>] {
    return this.intoEntries();
  }

  positionBlockId(this: Pinned<IdMap<BlockId, V, U>>, key: BlockId): usize | null {
    return this.position(key);
  }

  entriesInsert(this: Pinned<IdMap<K, V, U>>, key: K, value: V, insert: (idMap: Pinned<IdMap<K, V, U>>, k: K, v: V) => V | null): V | null {
    "use inline";
    return insert(this, key, value);
  }

  entriesInsert_2(this: Pinned<IdMap<K, true>>, key: K, value: true): true | null {
    "use inline";
    return this.insertTrue(key, true);
  }

  shiftRemove(this: Pinned<IdMap<BlockId, V, U>>, key: BlockId): V | null {
    "use inline";
    return this.remove(key);
  }

  shiftRemove_2(this: Pinned<IdMap<BlockId, V, U>>, key: BlockId): V | null {
    "use inline";
    return this.removeBlockId(key);
  }

  shiftRemoveBlockId(this: Pinned<IdMap<BlockId, V, U>>, key: BlockId): true | null {
    "use inline";
    return this.remove_3(key);
  }

  entriesRetain(this: Pinned<IdMap<K, V, U>>, keep: (a: BlockId, b: V) => boolean): void {
    "use inline";
    this.retain((key, value) => keep(key, value));
  }

  entriesRetain_2(this: Pinned<IdMap<K, Pinned<Place>, Records<Place>>>, keep: (a: BlockId, b: Pinned<Place>) => boolean): void {
    "use inline";
    this.retainPlace((key, value) => keep(key, value));
  }

  entriesClear(this: Pinned<IdMap<K, V, U>>): void {
    this.clear();
  }

  reserveUsize(this: Pinned<IdMap<K, V, U>>, additional: usize): void {
    this.reserve(additional);
  }

  duplicate(this: Pinned<IdMap<K, V, U>>, clone: (idMap: Pinned<IdMap<K, V, U>>) => IdMap<K, V, U>): IdMap<K, V, U> {
    return clone(this);
  }

  static new<U>(): IdMap<u32, U> {
    "use inline";
    return new IdMap<u32, U>(IdIndex.new(), new Vec<U>());
  }

  static new_2<V extends { moved(): V; become(other: V): void }>(): IdMap<u32, V, Records<Inline<V>>> {
    "use inline";
    return new IdMap<u32, V, Records<Inline<V>>>(IdIndex.new(), new Records<Inline<V>>());
  }

  len(this: Pinned<IdMap<K, V, U>>): usize {
    return this.values.length;
  }

  isEmpty(this: Pinned<IdMap<K, V, U>>): boolean {
    return this.values.length === 0;
  }

  /** The keys and the values, each in insertion order. */
  asSlices<V extends W, U extends ListLike<V>, W>(this: Pinned<IdMap<K, V, U>>): [Lasting<K[]>, Lasting<W[]>] {
    return [this.index.keys.all(), this.values.all()];
  }

  asMutSlices<W extends X, U extends ListLike<W>, X>(this: Pinned<IdMap<K, Pinned<W>, U>>): [Lasting<BlockId[]>, Lasting<X[]>] {
    return [this.index.keys.all(), this.values.all()];
  }

  intoEntries(this: Pinned<IdMap<K, V, U>>): [Pinned<Vec<K>>, Pinned<U>] {
    return [this.index.keys.moved(), this.values.moved()];
  }

  clear(this: Pinned<IdMap<K, V, U>>): void {
    "use inline";
    this.index.clear();
    this.values.length = 0;
  }

  reserve(this: Pinned<IdMap<K, V, U>>, additional: usize): void {
    "use inline";
    this.index.keys.reserve(additional);
    this.values.reserve(additional);
  }

  /** Where the key is in insertion order. */
  position(this: Pinned<IdMap<BlockId, V, U>>, k: BlockId): usize | null {
    return this.index.position(k);
  }

  get(this: Pinned<IdMap<K, V, U>>, k: K): V | null {
    "use inline";
    const position = this.index.position(k);
    return position !== null ? this.values.room[position] : null;
  }

  get_2(this: Pinned<IdMap<K, V, U>>, k: K): V | undefined {
    "use inline";
    const position = this.index.position(k);
    return position !== null ? this.values.room[position] : undefined;
  }

  getMut(this: Pinned<IdMap<K, V, U>>, k: K): V | null {
    "use inline";
    const at = this.index.position(k);
    return at !== null ? this.values.room[at] : null;
  }

  containsKey(this: Pinned<IdMap<K, V, U>>, k: K): boolean {
    return this.index.position(k) !== null;
  }

  /** A key that is there keeps its place. */
  insert(this: Pinned<IdMap<K, V, U>>, k: K, v: V): V | null {
    "use inline";
    const at = this.index.position(k);
    if (at !== null) {
      const old = this.values.room[at];
      this.values.room[at] = v;
      return old;
    }
    this.index.push(k);
    this.values.push(v);
    return null;
  }

  /** A key that is there keeps its place. */
  insert_2<V extends { swapWith(other: V): void; moved(): V; become(other: V): void }>(
    this: Pinned<IdMap<K, V, Records<Inline<V>>>>,
    k: K,
    v: V,
  ): V | null {
    "use inline";
    const at = this.index.position(k);
    if (at !== null) {
      this.values.room[at].swapWith(v);
      return v;
    }
    this.index.push(k);
    this.values.push(v);
    return null;
  }

  /** A key that is there keeps its place. */
  insertTrue(this: Pinned<IdMap<K, true>>, k: K, v: true): true | null {
    "use inline";
    const at = this.index.position(k);
    if (at !== null) {
      this.values.room[at] = v;
      return true;
    }
    this.index.push(k);
    this.values.push(v);
    return null;
  }

  /** A key that is there keeps its place. */
  insert_4(this: Pinned<IdMap<K, V, U>>, k: K, v: V): V | undefined {
    "use inline";
    const at = this.index.position(k);
    if (at !== null) {
      const old = this.values.room[at];
      this.values.room[at] = v;
      return old;
    }
    this.index.push(k);
    this.values.push(v);
    return undefined;
  }

  /** A key that is there keeps its place. */
  insertIdentifierId(
    this: Pinned<IdMap<IdentifierId, Pinned<Vec<IdentifierId>>>>,
    k: IdentifierId,
    v: Pinned<Vec<IdentifierId>>,
  ): Pinned<Vec<IdentifierId>> | null {
    "use inline";
    const at = this.index.position(k);
    if (at !== null) {
      const old = pinned(this.values.room[at].moved());
      this.values.room[at].become(v);
      return old;
    }
    this.index.push(k);
    this.values.push(v);
    return null;
  }

  entry(this: Pinned<IdMap<K, V, U>>, k: K): IdEntry<K, V, U> {
    "use inline";
    return new IdEntry<K, V, U>(this, k, this.index.position(k));
  }

  /** Order-preserving remove. O(n). */
  remove(this: Pinned<IdMap<K, V, U>>, k: K): V | null {
    "use inline";
    const at = this.index.position(k);
    if (at === null) return null;
    this.index.shiftRemoveAt(at);
    return this.values.remove(at);
  }

  /** Order-preserving remove. O(n). */
  removeBlockId(this: Pinned<IdMap<BlockId, V, U>>, k: BlockId): V | null {
    "use inline";
    const at = this.index.position(k);
    if (at === null) return null;
    this.index.shiftRemoveAt(at);
    return this.values.remove(at);
  }

  /** Order-preserving remove. O(n). */
  remove_3(this: Pinned<IdMap<BlockId, V, U>>, k: BlockId): true | null {
    "use inline";
    const at = this.index.position(k);
    if (at === null) return null;
    this.index.shiftRemoveAt(at);
    this.values.remove(at);
    return true;
  }

  /** O(1) remove; does not preserve order. */
  swapRemoveBlockId(this: Pinned<IdMap<BlockId, V, U>>, k: BlockId): V | null {
    "use inline";
    const at = this.index.position(k);
    if (at === null) return null;
    this.index.swapRemoveAt(at);
    return this.values.swapRemove(at);
  }

  /** O(1) remove; does not preserve order. */
  swapRemove(this: Pinned<IdMap<K, V, U>>, k: K): V | null {
    "use inline";
    const at = this.index.position(k);
    if (at === null) return null;
    this.index.swapRemoveAt(at);
    return this.values.swapRemove(at);
  }

  /** O(1) remove; does not preserve order. */
  swapRemoveIdentifierId(this: Pinned<IdMap<IdentifierId, FunctionId>>, k: IdentifierId): FunctionId | null {
    "use inline";
    const at = this.index.position(k);
    if (at === null) return null;
    this.index.swapRemoveAt(at);
    return this.values.swapRemoveNumber(at);
  }

  retain(this: Pinned<IdMap<K, V, U>>, keep: (a: BlockId, b: V) => boolean): void {
    const before = this.values.length;
    let at: usize = 0;
    const keys = this.index.keys;
    let kept: usize = 0;
    const list = this.values;
    let kept2 = 0;
    for (let i = 0; i < list.length; i++) {
      const value = list.room[i];
      const key = keys.room[at];
      at++;
      const keeps = keep(key, value);
      if (keeps) {
        keys.room[kept] = key;
        kept++;
      }
      if (keeps) swap(list.room, kept2++, i);
    }
    list.length = kept2;
    keys.truncate(kept);
    if (kept !== before && !this.index.places.isEmpty()) this.index.fillPlaces();
  }

  retainPlace(this: Pinned<IdMap<K, Pinned<Place>, Records<Place>>>, keep: (a: BlockId, b: Pinned<Place>) => boolean): void {
    const before = this.values.length;
    let at: usize = 0;
    const keys = this.index.keys;
    let kept: usize = 0;
    const list = this.values;
    let kept2 = 0;
    for (let i = 0; i < list.length; i++) {
      const value = list.room[i];
      const key = keys.room[at];
      at++;
      const keeps = keep(key, value);
      if (keeps) {
        keys.room[kept] = key;
        kept++;
      }
      if (keeps) swapRecords(list.room, kept2++, i);
    }
    list.length = kept2;
    keys.truncate(kept);
    if (kept !== before && !this.index.places.isEmpty()) this.index.fillPlaces();
  }

  static default2<V>(): IdMap<u32, V> {
    return IdMap.new();
  }

  static default2_2<V extends { moved(): V; become(other: V): void }>(): IdMap<BlockId, V, Records<Inline<V>>> {
    return IdMap.new_2();
  }

  clone_2(this: Pinned<IdMap<K, Pinned<BasicBlock>>>): IdMap<K, Pinned<BasicBlock>> {
    "use inline";
    return new IdMap<K, Pinned<BasicBlock>>(this.index.clone(), vecOf(this.values.all().map(x => pinned(x.clone()))));
  }

  clone_3(this: Pinned<IdMap<K, Pinned<Place>, Records<Place>>>): IdMap<K, Pinned<Place>, Records<Place>> {
    "use inline";
    return new IdMap<K, Pinned<Place>, Records<Place>>(
      this.index.clone(),
      recordsOver(recordsMade(this.values.length, i => pinned(this.values.room[i].clone()))),
    );
  }

  clone(this: Pinned<IdMap<K, V>>): IdMap<K, V> {
    "use inline";
    return new IdMap<K, V>(this.index.clone(), this.values.clone());
  }
}

class IdEntry<K extends number, V, U extends ListLike<V> = Vec<V>> implements Value {
  constructor(
    readonly map: Pinned<IdMap<K, V, U>>,
    readonly key: K,
    readonly at: usize | null,
  ) {}

  orInsertWith(make: () => V): V {
    "use inline";
    const at = this.at;
    let at2: usize;
    if (at !== null) {
      at2 = at;
    } else {
      this.map.values.push(make());
      at2 = this.map.index.push(this.key);
    }
    return this.map.values.room[at2];
  }

  orDefault<W>(this: IdEntry<K, Pinned<Vec<W>>>): Pinned<Vec<W>> {
    "use inline";
    return this.orInsertWith(() => {
      return new Vec<W>();
    });
  }

  orDefaultHashSet(
    this: IdEntry<K, Pinned<HashSet<IdentifierId, typeof OfIdentifierId>>>,
  ): Pinned<HashSet<IdentifierId, typeof OfIdentifierId>> {
    "use inline";
    return this.orInsertWith(() => {
      return HashSet.default2(OfIdentifierId);
    });
  }
}

/** Set of a `u32` newtype id, a bit for each. Iterates in the order of the ids, NOT of insertion. */
export class IdBitSet<K extends number> implements Value {
  constructor(
    readonly words: Inline<Pinned<Vec<u64>>>,
    public len: usize,
  ) {}

  moved(): IdBitSet<K> {
    return new IdBitSet<K>(this.words.moved(), this.len);
  }

  become(this: Pinned<IdBitSet<K>>, other: IdBitSet<K>): void {
    this.words.become(other.words);
    this.len = other.len;
  }

  static new<K extends number>(): IdBitSet<K> {
    return new IdBitSet<K>(new Vec<u64>(), 0);
  }

  /** With room for the ids below `ids`. It still grows for others. */
  static withIds<K extends number>(ids: usize): IdBitSet<K> {
    "use inline";
    return new IdBitSet<K>(vecOf(filled(divCeil(ids, 64), 0n)), 0);
  }

  isEmpty(this: Pinned<IdBitSet<K>>): boolean {
    return this.len === 0;
  }

  /** Keeps the room. */
  clear(this: Pinned<IdBitSet<K>>): void {
    "use inline";
    this.words.room.fill(0n, 0, this.words.length);
    this.len = 0;
  }

  /** Returns `true` if the value was newly inserted. */
  insert(this: Pinned<IdBitSet<K>>, k: K): boolean {
    "use inline";
    if (Math.trunc(k / 64) >= this.words.length) this.words.resize(Math.max(Math.trunc(k / 64) + 1, this.words.length * 2), 0n);
    const at = Math.trunc(k / 64);
    const bit = wrapU64(1n << u64(k % 64));
    const isNew = (this.words.room[at] & bit) === 0n;
    this.words.room[at] |= bit;
    this.len += bitOf(isNew);
    return isNew;
  }

  contains(this: Pinned<IdBitSet<K>>, k: K): boolean {
    "use inline";
    const at = Math.trunc(k / 64);
    if (at < this.words.length) {
      const word = this.words.room[at];
      return (word & wrapU64(1n << u64(k % 64))) !== 0n;
    }
    return false;
  }

  static default<K extends number>(): IdBitSet<K> {
    return IdBitSet.new();
  }
}

class OfIdMapBlockIdHirPlaceAstAlloc {
  static default2(): IdMap<BlockId, Pinned<Place>, Records<Place>> {
    "use inline";
    return IdMap.default2_2<Pinned<Place>>();
  }
}

export function idMapEntriesInsert_BlockIdUnit(idMap: Pinned<IdMap<BlockId, true>>, key: BlockId, value: true): true | null {
  return idMap.entriesInsert_2(key, value);
}

export function idMapBlockIdUnitAstAllocDefault_Default(): Pinned<IdMap<BlockId, true>> {
  return IdMap.default<BlockId, true, typeof IdMap>(IdMap, () => IdMap.default2<true>());
}

export function idMapIdentifierIdDependencyNodeAndBoolAstAllocDefault_Default(): Pinned<
  IdMap<IdentifierId, [Pinned<DependencyNode>, boolean]>
> {
  "use inline";
  return IdMap.default<IdentifierId, [Pinned<DependencyNode>, boolean], typeof IdMap>(IdMap, () =>
    IdMap.default2<[Pinned<DependencyNode>, boolean]>(),
  );
}

export function idMapDuplicate_BlockIdBasicBlock(idMap: Pinned<IdMap<BlockId, Pinned<BasicBlock>>>): IdMap<BlockId, Pinned<BasicBlock>> {
  return idMap.duplicate(ownClone_2);
}

export function idMapDuplicate_BlockIdHirPlace(
  idMap: Pinned<IdMap<BlockId, Pinned<Place>, Records<Place>>>,
): IdMap<BlockId, Pinned<Place>, Records<Place>> {
  return idMap.duplicate(ownClone_3);
}

export function idMapEntriesValues_BlockIdBasicBlock(idMap: Pinned<IdMap<BlockId, Pinned<BasicBlock>>>): Lasting<Pinned<BasicBlock>[]> {
  "use inline";
  return idMap.entriesValues<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>();
}

export function idMapInsert_BlockIdHirPlace(
  idMap: Pinned<IdMap<BlockId, Pinned<Place>, Records<Place>>>,
  k: BlockId,
  v: Pinned<Place>,
): Pinned<Place> | null {
  return idMap.insert_2<Pinned<Place>>(k, v);
}

export function idMapBlockIdBasicBlockAstAllocDefault_Default(): Pinned<IdMap<BlockId, Pinned<BasicBlock>>> {
  "use inline";
  return IdMap.default<BlockId, Pinned<BasicBlock>, typeof IdMap>(IdMap, () => IdMap.default2<Pinned<BasicBlock>>());
}

export function idMapDeclarationIdUnitAstAllocDefault_Default(): Pinned<IdMap<DeclarationId, true>> {
  return IdMap.default<DeclarationId, true, typeof IdMap>(IdMap, () => IdMap.default2<true>());
}

export function idMapScopeIdUnitAstAllocDefault_Default(): Pinned<IdMap<ScopeId, true>> {
  return IdMap.default<ScopeId, true, typeof IdMap>(IdMap, () => IdMap.default2<true>());
}

export function idMapEntriesInsert_ScopeIdUnit(idMap: Pinned<IdMap<ScopeId, true>>, key: ScopeId, value: true): true | null {
  return idMap.entriesInsert_2(key, value);
}

export function idMapBlockIdHirPlaceAstAllocDefault_Default(): Pinned<IdMap<BlockId, Pinned<Place>, Records<Place>>> {
  "use inline";
  return IdMap.default<BlockId, Pinned<Place>, typeof OfIdMapBlockIdHirPlaceAstAlloc, Records<Place>>(OfIdMapBlockIdHirPlaceAstAlloc, () =>
    IdMap.default2_2<Pinned<Place>>(),
  );
}

export function idMapEntriesInsert_DeclarationIdUnit(
  idMap: Pinned<IdMap<DeclarationId, true>>,
  key: DeclarationId,
  value: true,
): true | null {
  return idMap.entriesInsert_2(key, value);
}

export function idMapScopeIdVecReactiveScopeDependencyAstAllocDefault_Default(): Pinned<
  IdMap<ScopeId, Pinned<Records<ReactiveScopeDependency>>>
> {
  "use inline";
  return IdMap.default<ScopeId, Pinned<Records<ReactiveScopeDependency>>, typeof IdMap>(IdMap, () =>
    IdMap.default2<Pinned<Records<ReactiveScopeDependency>>>(),
  );
}
