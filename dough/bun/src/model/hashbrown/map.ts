"use on demand";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { type Aim, ToItem, oneOf } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { type ListLike, Vec, pinned, reversePart, vecOf } from "../../../rust/vec.ts";
import { u64 } from "dough";
import { OfBytes2, OfHtmlBundleRoute, Places } from "../../ahead.ts";
import type { State } from "../../archive/extract/tar.ts";
import type { Table } from "../../bundler/index.ts";
import type { ParseTask } from "../../bundler/parse-task.ts";
import {
  u8sBuildHasherForBuildHasherDefaultHashOne,
  u8sBuildHasherForRandomStateHashOne,
  vecU8EqPartialEq,
  vecU8HashOne,
} from "../../common/answers.ts";
import type { OfBytes3 } from "../../common/manuals.ts";
import { dropParseTask, dropPathToSourceIndexMapTableBoxParseTask } from "../../common/members.ts";
import { type BuildHasherForBuildHasherDefault, buildHasherForBuildHasherDefaultHashOne } from "../../common/traits.ts";
import type { LinkedMember } from "../../install/lockfile.ts";
import { equivalent, equivalent2, equivalent_U8sVecU8 } from "../equivalent.ts";
import { RawEntryBuilder, RawEntryBuilderMut } from "./raw-entry.ts";
import { type RandomState, randomStateDefault } from "../std/hash/random.ts";
import type { RefPtr } from "../../ptr/index.ts";
import type { Entry as ResolverFsEntry } from "../../resolver/fs.ts";
import type { OutdatedPackage } from "../../runtime/cli/update-interactive-command.ts";
import type { Route } from "../../runtime/server/htmlbundle.ts";
import type { OfU32, SemaAtom } from "../../sema/atom.ts";
import type { StmtId } from "../../sema/hir.ts";
import type { FileId, OfFileId, OfSym, Sym, SymbolMap } from "../../sema/program.ts";

export class HashMap<K, V, OfK, U extends ListLike<V> = Vec<V>> implements Value {
  constructor(
    readonly places: Inline<Pinned<Places>>,
    readonly keys: Inline<Pinned<Vec<K>>>,
    readonly values: Inline<Pinned<U>>,
    readonly ofK: OfK,
  ) {}

  become(this: Pinned<HashMap<K, V, OfK, U>>, other: HashMap<K, V, OfK, U>): void {
    this.places.become(other.places);
    this.keys.become(other.keys);
    this.values.become(other.values);
  }

  moved(): HashMap<K, V, OfK, U> {
    return new HashMap<K, V, OfK, U>(this.places.moved(), this.keys.moved(), this.values.moved(), this.ofK);
  }

  clone(this: Pinned<HashMap<K, V, OfK>>): HashMap<K, V, OfK> {
    return new HashMap<K, V, OfK>(this.places.clone(), this.keys.clone(), this.values.clone(), this.ofK);
  }

  clone_2(this: Pinned<HashMap<Bytes, LinkedMember, OfK>>): HashMap<Bytes, LinkedMember, OfK> {
    return new HashMap<Bytes, LinkedMember, OfK>(
      this.places.clone(),
      this.keys.clone(),
      vecOf(this.values.all().map(x => x.clone())),
      this.ofK,
    );
  }

  static default<K, OfK>(ofK: OfK): HashMap<K, u32, OfK> {
    return HashMap.made(ofK);
  }

  static withCapacityAndHasher(given: usize): HashMap<Bytes, u32, typeof OfBytes2> {
    return HashMap.withCapacityAndHasherIn(given, OfBytes2);
  }

  static made<K, V, OfK>(ofK: OfK): HashMap<K, V, OfK> {
    "use inline";
    return new HashMap<K, V, OfK>(Places.new(), /* keys */ new Vec<K>(), /* values */ new Vec<V>(), ofK);
  }

  static made_2<K, V extends { moved(): V; become(other: V): void }, OfK>(ofK: OfK): HashMap<K, V, OfK, Records<Inline<V>>> {
    "use inline";
    return new HashMap<K, V, OfK, Records<Inline<V>>>(Places.new(), /* keys */ new Vec<K>(), /* values */ new Records<Inline<V>>(), ofK);
  }

  static withHasherIn<K, V, OfK>(ofK: OfK): HashMap<K, V, OfK> {
    return HashMap.made(ofK);
  }

  static withHasherIn_2<K, V extends { moved(): V; become(other: V): void }, OfK>(ofK: OfK): HashMap<K, V, OfK, Records<Inline<V>>> {
    return HashMap.made_2(ofK);
  }

  static withCapacityAndHasherIn<K, V, OfK>(given: usize, ofK: OfK): HashMap<K, V, OfK> {
    const map = pinned(HashMap.made<K, V, OfK>(ofK));
    map.places.reserve(given);
    map.keys.reserve(given);
    map.values.reserve(given);
    return map.moved();
  }

  len(this: Pinned<HashMap<K, V, OfK, U>>): usize {
    return this.keys.length;
  }

  isEmpty(this: Pinned<HashMap<K, V, OfK, U>>): boolean {
    return this.keys.length === 0;
  }

  clear_2(this: Pinned<HashMap<K, ParseTask, OfK>>): void {
    this.places.clear();
    this.keys.length = 0;
    for (const item of this.values.drain(0, this.values.length).all()) dropParseTask(item);
  }

  clear(this: Pinned<HashMap<K, V, OfK, U>>): void {
    "use inline";
    this.places.clear();
    this.keys.length = 0;
    this.values.length = 0;
  }

  clear_3(this: Pinned<HashMap<K, Pinned<RefPtr<Pinned<Route>>>, OfK>>): void {
    this.places.clear();
    this.keys.length = 0;
    for (const item of this.values.drain(0, this.values.length).all()) item.drop(OfHtmlBundleRoute);
  }

  iter(this: Pinned<HashMap<K, V, OfK, U>>): Iter<K, V> {
    "use inline";
    return new Iter<K, V>(this.keys.all(), this.values.all(), 0);
  }

  iterMut(this: Pinned<HashMap<Bytes, V, OfK, U>>): IterMut<V> {
    "use inline";
    return new IterMut<V>(this.keys.all(), this.values.all(), 0);
  }

  getKeys(this: Pinned<HashMap<K, V, OfK, U>>): Keys<K, V> {
    return new Keys<K, V>(this.iter());
  }

  getValues(this: Pinned<HashMap<K, V, OfK, U>>): Values<K, V> {
    return new Values<K, V>(this.iter());
  }

  valuesMut(this: Pinned<HashMap<Bytes, usize, OfK>>): ValuesMut {
    return new ValuesMut(this.iterMut());
  }

  drain(this: Pinned<HashMap<Bytes, ParseTask, OfK>>): Drain<ParseTask> {
    this.places.clear();
    return new Drain<ParseTask>(IntoIter.of(pinned(this.keys.taken()), pinned(this.values.taken())));
  }

  drainBytes(this: Pinned<HashMap<Bytes, Pinned<Vec<Pinned<OutdatedPackage>>>, OfK>>): Drain<Pinned<Vec<Pinned<OutdatedPackage>>>> {
    this.places.clear();
    const x = pinned(this.keys.taken());
    return new Drain<Pinned<Vec<Pinned<OutdatedPackage>>>>(IntoIter.ofVec(x, pinned(this.values.taken())));
  }

  retainFileId(this: Pinned<HashMap<K, FileId, OfK>>, f: (a: K, b: Aim<FileId>) => boolean): void {
    const end = this.keys.length;
    for (let at = end - 1; at >= 0; at--) if (!f(this.keys.room[at], new ToItem<u32>(this.values, at))) this.removeAt(at);
  }

  retainAtom(this: Pinned<HashMap<SemaAtom, [FileId, StmtId], OfK>>, f: (a: SemaAtom, b: Ref<[FileId, StmtId]>) => boolean): void {
    const end = this.keys.length;
    for (let at = end - 1; at >= 0; at--) {
      const ref = new Ref<[u32, u32]>(this.values.room[at]);
      const result = f(this.keys.room[at], ref);
      this.values.room[at] = ref.value;
      if (!result) this.removeAt(at);
    }
  }

  retain<TClass extends { rcDeref(this_: Pinned<W> | null): void }, W>(
    this: Pinned<HashMap<K, Pinned<Vec<[Pinned<RefPtr<Pinned<W>>>, u64]>>, OfK>>,
    f: (a: K, b: Pinned<Vec<[Pinned<RefPtr<Pinned<W>>>, u64]>>) => boolean,
    classOfT: TClass,
  ): void {
    const end = this.keys.length;
    for (let at = end - 1; at >= 0; at--) {
      if (!f(this.keys.room[at], this.values.room[at])) {
        for (const item of this.removeAt_3(at)[1].all()) item[0].drop(classOfT);
      }
    }
  }

  retainVecFileId(this: Pinned<HashMap<K, FileId, OfK>>, f: (a: K, b: Aim<FileId>) => boolean): void {
    const end = this.keys.length;
    for (let at = end - 1; at >= 0; at--) if (!f(this.keys.room[at], new ToItem<u32>(this.values, at))) this.removeAtVec(at);
  }

  add(this: Pinned<HashMap<K, V, OfK, U>>, hash: u64, key: K, value: V): usize {
    "use inline";
    this.keys.push(key);
    this.values.push(value);
    return this.places.add(hash);
  }

  addParseTask(this: Pinned<HashMap<K, ParseTask, OfK>>, hash: u64, key: K, value: ParseTask): usize {
    "use inline";
    let value2Lives = true;
    try {
      this.keys.push(key);
      value2Lives = false;
      this.values.push(value);
      return this.places.add(hash);
    } finally {
      if (value2Lives) dropParseTask(value);
    }
  }

  add_4(
    this: Pinned<HashMap<K, Pinned<Table<ParseTask, typeof OfBytes2>>, typeof OfBytes2>>,
    hash: u64,
    key: K,
    value: Pinned<Table<ParseTask, typeof OfBytes2>>,
  ): usize {
    "use inline";
    let value2Lives = true;
    try {
      this.keys.push(key);
      value2Lives = false;
      this.values.push(value);
      return this.places.add(hash);
    } finally {
      if (value2Lives) dropPathToSourceIndexMapTableBoxParseTask(value);
    }
  }

  addRefPtr(this: Pinned<HashMap<K, Pinned<RefPtr<Pinned<Route>>>, OfK>>, hash: u64, key: K, value: Pinned<RefPtr<Pinned<Route>>>): usize {
    "use inline";
    let value2Lives = true;
    try {
      this.keys.push(key);
      value2Lives = false;
      this.values.push(value);
      return this.places.add(hash);
    } finally {
      if (value2Lives) value.drop(OfHtmlBundleRoute);
    }
  }

  addVec<TClass extends { rcDeref(this_: Pinned<W> | null): void }, W>(
    this: Pinned<HashMap<K, Pinned<Vec<[Pinned<RefPtr<Pinned<W>>>, u64]>>, OfK>>,
    hash: u64,
    key: K,
    value: Pinned<Vec<[Pinned<RefPtr<Pinned<W>>>, u64]>>,
    classOfT: TClass,
  ): usize {
    let value2Lives = true;
    try {
      this.keys.push(key);
      value2Lives = false;
      this.values.push(value);
      return this.places.add(hash);
    } finally {
      if (value2Lives) {
        for (const item of value.all()) item[0].drop(classOfT);
      }
    }
  }

  removeAt(this: Pinned<HashMap<K, V, OfK>>, at: usize): [K, V] {
    "use inline";
    this.places.remove(at);
    return [this.keys.swapRemoveNumber(at), this.values.swapRemoveNumber(at)];
  }

  removeAtVec(this: Pinned<HashMap<K, V, OfK>>, at: usize): [K, V] {
    "use inline";
    this.places.remove(at);
    return [this.keys.swapRemove(at), this.values.swapRemoveNumber(at)];
  }

  removeAt_3(this: Pinned<HashMap<K, V, OfK, U>>, at: usize): [K, V] {
    "use inline";
    this.places.remove(at);
    return [this.keys.swapRemove(at), this.values.swapRemove(at)];
  }

  removeAtTrue(this: Pinned<HashMap<K, true, OfK>>, at: usize): [K, true] {
    "use inline";
    this.places.remove(at);
    const swapRemove = this.keys.swapRemove(at);
    this.values.swapRemoveNumber(at);
    return [swapRemove, true];
  }

  removeAtVecSym(this: Pinned<HashMap<K, V, OfK, U>>, at: usize): [K, V] {
    "use inline";
    this.places.remove(at);
    return [this.keys.swapRemoveNumber(at), this.values.swapRemove(at)];
  }

  removeAtSymbolMap(this: Pinned<HashMap<K, V, OfK, U>>, at: usize): [K, V] {
    "use inline";
    this.places.remove(at);
    return [this.keys.swapRemoveNumber(at), this.values.swapRemove(at)];
  }

  placeOf_2<OfK extends { hashOne(self: K): u64; eq(self: K, other: K): boolean }>(
    this: Pinned<HashMap<K, V, OfK, U>>,
    k: K,
  ): usize | null {
    return this.places.find(this.ofK.hashOne(k), i => equivalent<K>(k, this.keys.room[i], this.ofK.eq));
  }

  placeOf<OfK extends { borrow(nameKey: Bytes): Bytes }>(this: Pinned<HashMap<Bytes, V, OfK, U>>, k: Bytes): usize | null {
    return this.places.find(u8sBuildHasherForBuildHasherDefaultHashOne(k), i => equivalent2(k, this.keys.room[i], this.ofK.borrow));
  }

  placeOf_3<K extends BuildHasherForBuildHasherDefault, OfK extends { eq(self: K, other: K): boolean }>(
    this: Pinned<HashMap<K, V, OfK, U>>,
    k: K,
  ): usize | null {
    return this.places.find(buildHasherForBuildHasherDefaultHashOne(k), i => equivalent<K>(k, this.keys.room[i], this.ofK.eq));
  }

  tryReserve(this: Pinned<HashMap<K, V, OfK, U>>, given: usize): void {
    "use inline";
  }

  get_2<OfK extends { hashOne(self: K): u64; eq(self: K, other: K): boolean }>(this: Pinned<HashMap<K, V, OfK, U>>, k: K): V | null {
    "use inline";
    const placeOf = this.placeOf_2(k);
    return placeOf !== null ? this.values.room[placeOf] : null;
  }

  get<OfK extends { borrow(nameKey: Bytes): Bytes }>(this: Pinned<HashMap<Bytes, V, OfK, U>>, k: Bytes): V | null {
    "use inline";
    const placeOf = this.placeOf(k);
    return placeOf !== null ? this.values.room[placeOf] : null;
  }

  get_3<K extends BuildHasherForBuildHasherDefault, OfK extends { eq(self: K, other: K): boolean }>(
    this: Pinned<HashMap<K, V, OfK, U>>,
    k: K,
  ): V | null {
    "use inline";
    const placeOf = this.placeOf_3<K, OfK>(k);
    return placeOf !== null ? this.values.room[placeOf] : null;
  }

  getBytes(this: Pinned<HashMap<Bytes, V, typeof OfBytes3, U>>, k: Bytes): V | undefined {
    "use inline";
    const placeOf = this.placeOf(k);
    return placeOf !== null ? this.values.room[placeOf] : undefined;
  }

  get_5(this: Pinned<HashMap<Bytes, V, typeof OfBytes3, U>>, k: Bytes): true | null {
    return this.placeOf(k) !== null || null;
  }

  getKeyValue(this: Pinned<HashMap<Bytes, Bytes, typeof OfBytes3>>, k: Bytes): [Bytes, Bytes] | null {
    "use inline";
    const i = this.placeOf(k);
    return i !== null ? [this.keys.room[i], this.values.room[i]] : null;
  }

  getMut(this: Pinned<HashMap<Bytes, V, typeof OfBytes3, U>>, k: Bytes): V | null {
    "use inline";
    const i = this.placeOf(k);
    return i !== null ? this.values.room[i] : null;
  }

  containsKey<OfK extends { hashOne(self: K): u64; eq(self: K, other: K): boolean }>(this: Pinned<HashMap<K, V, OfK, U>>, k: K): boolean {
    return this.placeOf_2(k) !== null;
  }

  containsKeyBytes(this: Pinned<HashMap<Bytes, V, typeof OfBytes3, U>>, k: Bytes): boolean {
    return this.placeOf(k) !== null;
  }

  remove(this: Pinned<HashMap<Bytes, V, typeof OfBytes3>>, k: Bytes): V | null {
    "use inline";
    const i = this.placeOf(k);
    return i !== null ? this.removeAtVec(i)[1] : null;
  }

  removeBytes(this: Pinned<HashMap<Bytes, V, typeof OfBytes3, U>>, k: Bytes): V | null {
    "use inline";
    const i = this.placeOf(k);
    return i !== null ? this.removeAt_3(i)[1] : null;
  }

  removeTrue(this: Pinned<HashMap<Bytes, true, typeof OfBytes3>>, k: Bytes): true | null {
    const i = this.placeOf(k);
    if (i !== null) {
      this.removeAtTrue(i)[1];
      return true;
    }
    return null;
  }

  removeSym(this: Pinned<HashMap<Sym, V, typeof OfSym, U>>, k: Sym): V | null {
    "use inline";
    const i = this.placeOf_2(k);
    return i !== null ? this.removeAtVecSym(i)[1] : null;
  }

  removeVecSym(this: Pinned<HashMap<Sym, Sym, typeof OfSym>>, k: Sym): Sym | null {
    "use inline";
    const i = this.placeOf_2(k);
    return i !== null ? this.removeAt(i)[1] : null;
  }

  removeSymbolMap(this: Pinned<HashMap<Sym, V, typeof OfSym, U>>, k: Sym): V | null {
    "use inline";
    const i = this.placeOf_2(k);
    return i !== null ? this.removeAtSymbolMap(i)[1] : null;
  }

  removeU32(this: Pinned<HashMap<u32, u32, typeof OfU32>>, k: u32): u32 | null {
    "use inline";
    const i = this.placeOf_3<u32, typeof OfU32>(k);
    return i !== null ? this.removeAt(i)[1] : null;
  }

  insert<OfK extends { hashOne(self: K): u64; eq(self: K, other: K): boolean }>(this: Pinned<HashMap<K, V, OfK, U>>, k: K, v: V): V | null {
    const entry = this.entry(k);
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      const old = it.map.values.room[at];
      it.map.values.room[at] = v;
      return old;
    }
    const it = entry.value;
    it.map.add(it.hash, it.key, v);
    return null;
  }

  insertFileId(this: Pinned<HashMap<FileId, V, typeof OfFileId, U>>, k: FileId, v: V): V | null {
    const entry = this.entry(k);
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      const old = it.map.values.room[at];
      it.map.values.room[at] = v;
      return old;
    }
    const it = entry.value;
    it.map.add(it.hash, it.key, v);
    return null;
  }

  insertTrue<OfK extends { hashOne(self: K): u64; eq(self: K, other: K): boolean }>(
    this: Pinned<HashMap<K, true, OfK>>,
    k: K,
    v: true,
  ): true | null {
    const entry = this.entry(k);
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      it.map.values.room[at] = v;
      return true;
    }
    const it = entry.value;
    it.map.add(it.hash, it.key, true);
    return null;
  }

  insert_2<K extends BuildHasherForBuildHasherDefault, OfK extends { eq(self: K, other: K): boolean }>(
    this: Pinned<HashMap<K, V, OfK, U>>,
    k: K,
    v: V,
  ): V | null {
    const entry = this.entry_2<K, OfK>(k);
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      const old = it.map.values.room[at];
      it.map.values.room[at] = v;
      return old;
    }
    const it = entry.value;
    it.map.add(it.hash, it.key, v);
    return null;
  }

  insertSym(this: Pinned<HashMap<Sym, Pinned<Vec<Sym>>, typeof OfSym>>, k: Sym, v: Pinned<Vec<Sym>>): Pinned<Vec<Sym>> | null {
    const entry = this.entry(k);
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      const old = pinned(it.map.values.room[at].moved());
      it.map.values.room[at].become(v);
      return old;
    }
    const it = entry.value;
    it.map.add(it.hash, it.key, v);
    return null;
  }

  insertSymbolMap(
    this: Pinned<HashMap<Sym, Pinned<SymbolMap>, typeof OfSym, Records<SymbolMap>>>,
    k: Sym,
    v: Pinned<SymbolMap>,
  ): Pinned<SymbolMap> | null {
    const entry = this.entry(k);
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      it.map.values.room[at].swapWith(v);
      return v;
    }
    const it = entry.value;
    it.map.add(it.hash, it.key, v);
    return null;
  }

  entry<OfK extends { hashOne(self: K): u64; eq(self: K, other: K): boolean }>(
    this: Pinned<HashMap<K, V, OfK, U>>,
    key: K,
  ): Entry<K, V, true, HashMap<K, V, OfK, U>> {
    const hash = this.ofK.hashOne(key);
    const at = this.places.find(hash, i => this.ofK.eq(this.keys.room[i], key));
    if (at !== null) return { kind: EntryKind.Occupied, value: new OccupiedEntry<K, V, true, HashMap<K, V, OfK, U>>(this, at) };
    return { kind: EntryKind.Vacant, value: new VacantEntry<K, V, true, HashMap<K, V, OfK, U>>(this, hash, key) };
  }

  entry_2<K extends BuildHasherForBuildHasherDefault, OfK extends { eq(self: K, other: K): boolean }>(
    this: Pinned<HashMap<K, V, OfK, U>>,
    key: K,
  ): Entry<K, V, true, HashMap<K, V, OfK, U>> {
    const hash = buildHasherForBuildHasherDefaultHashOne(key);
    const at = this.places.find(hash, i => this.ofK.eq(this.keys.room[i], key));
    if (at !== null) return { kind: EntryKind.Occupied, value: new OccupiedEntry<K, V, true, HashMap<K, V, OfK, U>>(this, at) };
    return { kind: EntryKind.Vacant, value: new VacantEntry<K, V, true, HashMap<K, V, OfK, U>>(this, hash, key) };
  }

  rawEntry(this: Pinned<HashMap<Bytes, Pinned<ResolverFsEntry>, typeof OfBytes3>>): RawEntryBuilder {
    return new RawEntryBuilder(this);
  }

  rawEntryMut<OfK>(this: Pinned<HashMap<Bytes, V, OfK, U>>): RawEntryBuilderMut<V, U, OfK> {
    return new RawEntryBuilderMut<V, U, OfK>(this);
  }
}

export class HashMapVecU8TarStateRandomState implements Value {
  constructor(
    readonly places: Inline<Pinned<Places>>,
    readonly keys: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly values: Inline<Pinned<Vec<State>>>,
    public hashBuilder: RandomState,
  ) {}

  static default(): HashMapVecU8TarStateRandomState {
    return HashMapVecU8TarStateRandomState.made(randomStateDefault());
  }

  static made(hashBuilder: RandomState): HashMapVecU8TarStateRandomState {
    "use inline";
    return new HashMapVecU8TarStateRandomState(Places.new(), /* keys */ new Vec<Pinned<Buf>>(), /* values */ new Vec<State>(), hashBuilder);
  }

  iter(this: Pinned<HashMapVecU8TarStateRandomState>): Iter<Pinned<Buf>, State> {
    "use inline";
    return new Iter<Pinned<Buf>, State>(this.keys.all(), this.values.all(), 0);
  }

  add(this: Pinned<HashMapVecU8TarStateRandomState>, hash: u64, key: Pinned<Buf>, value: State): usize {
    "use inline";
    this.keys.push(key);
    this.values.push(value);
    return this.places.add(hash);
  }

  placeOf(this: Pinned<HashMapVecU8TarStateRandomState>, k: Bytes): usize | null {
    return this.places.find(u8sBuildHasherForRandomStateHashOne(this.hashBuilder, k), i => equivalent_U8sVecU8(k, this.keys.room[i]));
  }

  tryReserve(this: Pinned<HashMapVecU8TarStateRandomState>, given: usize): void {
    "use inline";
  }

  get(this: Pinned<HashMapVecU8TarStateRandomState>, k: Bytes): State | null {
    "use inline";
    const placeOf = this.placeOf(k);
    return placeOf !== null ? this.values.room[placeOf] : null;
  }

  insert(this: Pinned<HashMapVecU8TarStateRandomState>, k: Pinned<Buf>, v: State): State | null {
    const entry = this.entry(k);
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      const old = it.map.values.room[at];
      it.map.values.room[at] = v;
      return old;
    }
    const it = entry.value;
    it.map.add(it.hash, it.key, v);
    return null;
  }

  entry(
    this: Pinned<HashMapVecU8TarStateRandomState>,
    key: Pinned<Buf>,
  ): Entry<Pinned<Buf>, State, RandomState, HashMapVecU8TarStateRandomState> {
    const hash = vecU8HashOne(this.hashBuilder, key);
    const at = this.places.find(hash, i => vecU8EqPartialEq(this.keys.room[i], key));
    if (at !== null) {
      return {
        kind: EntryKind.Occupied,
        value: new OccupiedEntry<Pinned<Buf>, State, RandomState, HashMapVecU8TarStateRandomState>(this, at),
      };
    }
    return {
      kind: EntryKind.Vacant,
      value: new VacantEntry<Pinned<Buf>, State, RandomState, HashMapVecU8TarStateRandomState>(this, hash, key),
    };
  }
}

export const enum EntryKind {
  Occupied,
  Vacant,
}
export type Entry<K, V, S, U> =
  | { readonly kind: EntryKind.Occupied; readonly value: Pinned<OccupiedEntry<K, V, S, U>> }
  | { readonly kind: EntryKind.Vacant; readonly value: VacantEntry<K, V, S, U> };

class OccupiedEntry<K, V, S, U> implements Value {
  constructor(
    public map: Pinned<U>,
    readonly at: usize,
  ) {}

  get<K>(this: Pinned<OccupiedEntry<K, u32, S, HashMap<K, u32, typeof OfU32>>>): u32 {
    return this.map.values.room[this.at];
  }

  intoMut<W extends ListLike<V>>(this: Pinned<OccupiedEntry<K, V, S, HashMap<K, V, typeof OfSym, W>>>): V {
    return this.map.values.room[this.at];
  }
}

class VacantEntry<K, V, S, U> implements Value {
  constructor(
    readonly map: Pinned<U>,
    readonly hash: u64,
    readonly key: K,
  ) {}

  insert<W extends ListLike<V>>(this: VacantEntry<Sym, V, S, HashMap<Sym, V, typeof OfSym, W>>, value: V): V {
    "use inline";
    const at = this.map.add(this.hash, this.key, value);
    return this.map.values.room[at];
  }
}

export function entryOrInsertWith<V, U extends ListLike<V>>(
  self: Entry<Sym, V, true, HashMap<Sym, V, typeof OfSym, U>>,
  default_: () => V,
): V {
  if (self.kind === EntryKind.Occupied) return self.value.intoMut();
  return self.value.insert(default_());
}

export class Iter<K, V> implements Value {
  constructor(
    public keys: Lasting<K[]>,
    readonly values: Lasting<V[]>,
    public at: usize,
  ) {}

  next(this: Pinned<Iter<K, V>>): [K, V] | null {
    "use inline";
    this.at++;
    const at = this.at - 1;
    if (at >= this.keys.length) return null;
    return [this.keys[at], this.values[this.at - 1]];
  }
}

export class IterMut<V> implements Value {
  constructor(
    public keys: Lasting<Bytes[]>,
    readonly values: Lasting<V[]> | null,
    public at: usize,
  ) {}

  next(this: Pinned<IterMut<V>>): [Bytes, V] | null {
    "use inline";
    this.at++;
    const at = this.at - 1;
    if (at >= this.keys.length) return null;
    return [this.keys[at], this.values![at]];
  }

  next_2(this: Pinned<IterMut<usize>>): [Bytes, Aim<usize>] | null {
    "use inline";
    this.at++;
    const at: usize = this.at - 1;
    if (at >= this.keys.length) return null;
    return [this.keys[at], oneOf(this.values!, at)];
  }
}

export class IntoIter<V> implements Value {
  constructor(
    readonly keys: Inline<Pinned<Vec<Bytes>>>,
    readonly values: Inline<Pinned<Vec<V>>>,
  ) {}

  static of(keys: Pinned<Vec<Bytes>>, values: Pinned<Vec<ParseTask>>): IntoIter<ParseTask> {
    let valuesLives = true;
    try {
      reversePart(keys.room, 0, keys.length);
      reversePart(values.room, 0, values.length);
      valuesLives = false;
      return new IntoIter<ParseTask>(keys.moved(), values.moved());
    } finally {
      if (valuesLives) {
        for (const value of values.all()) dropParseTask(value);
      }
    }
  }

  static ofVec(
    keys: Pinned<Vec<Bytes>>,
    values: Pinned<Vec<Pinned<Vec<Pinned<OutdatedPackage>>>>>,
  ): IntoIter<Pinned<Vec<Pinned<OutdatedPackage>>>> {
    "use inline";
    reversePart(keys.room, 0, keys.length);
    reversePart(values.room, 0, values.length);
    return new IntoIter<Pinned<Vec<Pinned<OutdatedPackage>>>>(keys.moved(), values.moved());
  }

  next(this: Pinned<IntoIter<V>>): [Bytes, V] | null {
    if (this.keys.length === 0) return null;
    const bytes = this.keys.pop();
    if (this.values.length === 0) return null;
    const x = this.values.pop();
    return [bytes, x];
  }
}

export class Drain<V> implements Value {
  constructor(readonly inner: Inline<Pinned<IntoIter<V>>>) {}

  next(this: Pinned<Drain<V>>): [Bytes, V] | null {
    return this.inner.next();
  }
}

export class Keys<K, V> implements Value {
  constructor(readonly inner: Inline<Pinned<Iter<K, V>>>) {}

  next(this: Pinned<Keys<K, V>>): K | null {
    const x = this.inner.next();
    if (x === null) return null;
    return x[0];
  }
}

export class Values<K, V> implements Value {
  constructor(readonly inner: Inline<Pinned<Iter<K, V>>>) {}

  next(this: Pinned<Values<K, V>>): V | null {
    const x = this.inner.next();
    if (x === null) return null;
    return x[1];
  }
}

export class ValuesMut implements Value {
  constructor(readonly inner: Inline<Pinned<IterMut<usize>>>) {}

  next(this: Pinned<ValuesMut>): Aim<usize> | null {
    const bytes = this.inner.next_2();
    if (bytes === null) return null;
    const to = bytes[1];
    return to;
  }
}

export function intoIter<K, V, U extends { iter(): Iter<K, V> }>(hashbrownMapHashMap: Pinned<U>): Iter<K, V> {
  return hashbrownMapHashMap.iter();
}
