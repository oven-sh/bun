"use on demand";
import { Buf } from "../../../../../rust/buf.ts";
import { type Bytes, isSame } from "../../../../../rust/bytes.ts";
import { Ref } from "../../../../../rust/core.ts";
import { type Aim, ToItem } from "../../../../../rust/pointers.ts";
import { Records, reverseRecords } from "../../../../../rust/records.ts";
import { type ListLike, Vec, type VecLike, only, pinned, reversePart, vecOf } from "../../../../../rust/vec.ts";
import { u64 } from "dough";
import { OfSym, OfSymbolId, OfTranspileSettings, Places, cloneValuesValue } from "../../../../ahead.ts";
import type { ValuesValue } from "../../../../aot/load/known-evaluations/values.ts";
import type { Outline } from "../../../../aot/report/outline.ts";
import { OfRuntimeFunction, type RuntimeFunction } from "../../../../codegen/aot-builtin-ids.ts";
import { atomEq, boxU8sEqPartialEq, boxU8sHash, partsHashOne, u32Hash } from "../../../../common/answers.ts";
import { OfBuf, OfBytes2, OfBytes4, OfCheckQueryAndMaybeU32, OfU32 as ManualsOfU32, OfUsize } from "../../../../common/manuals.ts";
import { ThrownFatal, ThrownVecConfigError } from "../../../../common/records.ts";
import type { Node } from "../../../../lint/ast/walk.ts";
import type { Found } from "../../../../lint/driver/fmt/tailwind.ts";
import type { GitIgnores } from "../../../../lint/driver/gitignore.ts";
import type { Frameworks } from "../../../../lint/rule.ts";
import { type Cow, CowKind, type OfCowU8s } from "../../../alloc/borrow.ts";
import { Rc } from "../../../alloc/rcs/rc.ts";
import type { DynAny } from "../../../core/any.ts";
import { fxBuildHasherBuildHasher } from "../../../rustc-hash.ts";
import type { MacroDefinition } from "../../../../react-compiler/inference/memoize-fbt-and-macro-operands-in-same-scope.ts";
import type { OfU32 as AtomOfU32, SemaAtom } from "../../../../sema/atom.ts";
import type { SymbolId } from "../../../../sema/bind/index.ts";
import type { PrototypeLink } from "../../../../sema/check/aot/prototype-links.ts";
import type { CommitClaim } from "../../../../sema/check/commit.ts";
import type { Query } from "../../../../sema/check/index.ts";
import type { LateBoundSymbols } from "../../../../sema/check/late-bound.ts";
import type { ConditionalRoot } from "../../../../sema/check/mapped.ts";
import type { SerializedTypeEntry } from "../../../../sema/check/print.ts";
import type { Project as SemaConfigProject } from "../../../../sema/config.ts";
import type { Project as DriverOutlineProject } from "../../../../sema/driver/outline.ts";
import { type FnId, OfFnId } from "../../../../sema/hir.ts";
import type { ExecutionValue } from "../../../../sema/import-sites/alternatives/execution.ts";
import type { Json } from "../../../../sema/json.ts";
import type { FileId, Sym } from "../../../../sema/program.ts";
import type { DeclaredSideEffects, EnclosingPackage } from "../../../../sema/resolve/code-host.ts";
import type { TranspileSettings } from "../../../../sema/resolve/code/config.ts";

export class Rows<K_, V, U extends VecLike<V> = Vec<V>> implements Value {
  constructor(
    readonly places: Inline<Pinned<Places>>,
    readonly keys: Inline<Pinned<Vec<K_>>>,
    readonly values: Inline<Pinned<U>>,
  ) {}

  moved(): Rows<K_, V, U> {
    return new Rows<K_, V, U>(this.places.moved(), this.keys.moved(), this.values.moved());
  }

  become(this: Pinned<Rows<K_, V, U>>, other: Rows<K_, V, U>): void {
    this.places.become(other.places);
    this.keys.become(other.keys);
    this.values.become(other.values);
  }

  clone_3(this: Pinned<Rows<Cow<Bytes, Pinned<Buf>>, u32>>): Rows<Cow<Bytes, Pinned<Buf>>, u32> {
    return new Rows<Cow<Bytes, Pinned<Buf>>, u32>(
      this.places.clone(),
      vecOf(
        this.keys.all().map(x => {
          const cow: Cow<Bytes, Pinned<Buf>> = x.kind === CowKind.Borrowed
            ? { kind: CowKind.Borrowed, value: x.value }
            : { kind: CowKind.Owned, value: pinned(Buf.of(x.value.bytes())) };
          return cow;
        }),
      ),
      this.values.clone(),
    );
  }

  clone_2<K_, W extends { clone(): W } & VecLike<number>>(this: Pinned<Rows<K_, Pinned<W>>>): Rows<K_, Pinned<W>> {
    return new Rows<K_, Pinned<W>>(this.places.clone(), this.keys.clone(), vecOf(this.values.all().map(x => pinned(x.clone()))));
  }

  clone(this: Pinned<Rows<K_, V>>): Rows<K_, V> {
    return new Rows<K_, V>(this.places.clone(), this.keys.clone(), this.values.clone());
  }

  cloneSymbolId(this: Pinned<Rows<SymbolId, ValuesValue>>): Rows<SymbolId, ValuesValue> {
    return new Rows<SymbolId, ValuesValue>(this.places.clone(), this.keys.clone(), vecOf(this.values.all().map(x => cloneValuesValue(x))));
  }

  clone_5(
    this: Pinned<Rows<SymbolId, Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>>>,
  ): Rows<SymbolId, Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>> {
    return new Rows<SymbolId, Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>>(
      this.places.clone(),
      this.keys.clone(),
      vecOf(this.values.all().map(x => Rc.another(x.it))),
    );
  }

  cloneBytes(this: Pinned<Rows<Bytes, MacroDefinition>>): Rows<Bytes, MacroDefinition> {
    return new Rows<Bytes, MacroDefinition>(this.places.clone(), this.keys.clone(), vecOf(this.values.all().map(x => x.clone())));
  }

  cloneBuf(this: Pinned<Rows<Pinned<Buf>, Pinned<Buf>>>): Rows<Pinned<Buf>, Pinned<Buf>> {
    return new Rows<Pinned<Buf>, Pinned<Buf>>(
      this.places.clone(),
      vecOf(this.keys.all().map(x => pinned(x.clone()))),
      vecOf(this.values.all().map(x => pinned(x.clone()))),
    );
  }

  add(this: Pinned<Rows<K_, V, U>>, hash: u64, key: K_, value: V): usize {
    "use inline";
    this.keys.push(key);
    this.values.push(value);
    return this.places.add(hash);
  }

  addU32(this: Pinned<Rows<u32, Lasting<u64[]>>>, hash: u64, key: u32, value: Lasting<u64[]>): usize {
    "use inline";
    this.keys.push(key);
    this.values.push(value.slice());
    return this.places.add(hash);
  }

  remove_3<V extends W, U extends ListLike<V>, W>(this: Pinned<Rows<K_, V, U>>, at: usize): W {
    "use inline";
    this.places.remove(at);
    this.keys.swapRemoveNumber(at);
    return this.values.swapRemove(at);
  }

  remove(this: Pinned<Rows<K_, V>>, at: usize): V {
    "use inline";
    this.places.remove(at);
    this.keys.swapRemoveNumber(at);
    return this.values.swapRemoveNumber(at);
  }

  remove_2<V extends { moved(): V }>(this: Pinned<Rows<K_, V>>, at: usize): Inline<V> {
    "use inline";
    this.places.remove(at);
    this.keys.swapRemoveNumber(at);
    return this.values.swapRemove(at).moved();
  }

  removeVec(this: Pinned<Rows<K_, V>>, at: usize): V {
    "use inline";
    this.places.remove(at);
    this.keys.swapRemove(at);
    return this.values.swapRemoveNumber(at);
  }

  remove_4<V extends W, U extends ListLike<V>, W>(this: Pinned<Rows<K_, V, U>>, at: usize): W {
    "use inline";
    this.places.remove(at);
    this.keys.swapRemove(at);
    return this.values.swapRemove(at);
  }

  remove_6<W>(this: Pinned<Rows<K_, Pinned<Vec<W>>>>, at: usize): Vec<W> {
    "use inline";
    this.places.remove(at);
    this.keys.swapRemove(at);
    return this.values.swapRemove(at).moved();
  }

  removeMaybeConfigProject(this: Pinned<Rows<K_, Pinned<SemaConfigProject> | ThrownVecConfigError>>, at: usize): SemaConfigProject {
    "use inline";
    this.places.remove(at);
    this.keys.swapRemove(at);
    const result = this.values.swapRemove(at);
    if (result instanceof ThrownVecConfigError) throw result;
    return result.moved();
  }
}

export class HashMap<
  K_,
  V,
  OfK extends { hashOne(self: K_): u64; eq(self: K_, other: K_): boolean },
  U extends VecLike<V> = Vec<V>,
> implements Value {
  constructor(
    readonly rows: Inline<Pinned<Rows<K_, V, U>>>,
    readonly ofK: OfK,
  ) {}

  moved(): HashMap<K_, V, OfK, U> {
    return new HashMap<K_, V, OfK, U>(this.rows.moved(), this.ofK);
  }

  become(this: Pinned<HashMap<K_, V, OfK, U>>, other: HashMap<K_, V, OfK, U>): void {
    this.rows.become(other.rows);
  }

  swapWith(this: Pinned<HashMap<K_, V, OfK, U>>, other: Pinned<HashMap<K_, V, OfK, U>>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  clone_3(this: Pinned<HashMap<Cow<Bytes, Pinned<Buf>>, u32, typeof OfCowU8s>>): HashMap<Cow<Bytes, Pinned<Buf>>, u32, typeof OfCowU8s> {
    return new HashMap<Cow<Bytes, Pinned<Buf>>, u32, typeof OfCowU8s>(this.rows.clone_3(), this.ofK);
  }

  clone_2<K_, W extends { clone(): W } & VecLike<number>, OfK extends { hashOne(self: K_): u64; eq(self: K_, other: K_): boolean }>(
    this: Pinned<HashMap<K_, Pinned<W>, OfK>>,
  ): HashMap<K_, Pinned<W>, OfK> {
    return new HashMap<K_, Pinned<W>, OfK>(this.rows.clone_2(), this.ofK);
  }

  clone(this: Pinned<HashMap<K_, V, OfK>>): HashMap<K_, V, OfK> {
    return new HashMap<K_, V, OfK>(this.rows.clone(), this.ofK);
  }

  cloneSymbolId(this: Pinned<HashMap<SymbolId, ValuesValue, typeof OfSymbolId>>): HashMap<SymbolId, ValuesValue, typeof OfSymbolId> {
    return new HashMap<SymbolId, ValuesValue, typeof OfSymbolId>(this.rows.cloneSymbolId(), this.ofK);
  }

  clone_5(
    this: Pinned<HashMap<SymbolId, Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>, typeof OfSymbolId>>,
  ): HashMap<SymbolId, Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>, typeof OfSymbolId> {
    return new HashMap<SymbolId, Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>, typeof OfSymbolId>(this.rows.clone_5(), this.ofK);
  }

  cloneBytes(this: Pinned<HashMap<Bytes, MacroDefinition, typeof OfBytes4>>): HashMap<Bytes, MacroDefinition, typeof OfBytes4> {
    return new HashMap<Bytes, MacroDefinition, typeof OfBytes4>(this.rows.cloneBytes(), this.ofK);
  }

  cloneBuf(this: Pinned<HashMap<Pinned<Buf>, Pinned<Buf>, typeof OfBuf>>): HashMap<Pinned<Buf>, Pinned<Buf>, typeof OfBuf> {
    return new HashMap<Pinned<Buf>, Pinned<Buf>, typeof OfBuf>(this.rows.cloneBuf(), this.ofK);
  }

  static default<K_, V, ItsClass, U extends { hashOne(self: K_): u64; eq(self: K_, other: K_): boolean }, W extends VecLike<V> = Vec<V>>(
    classOfIts: ItsClass,
    default2: () => HashMap<K_, V, U, W>,
  ): Pinned<HashMap<K_, V, U, W>> {
    return default2();
  }

  cloneClone(
    this: Pinned<HashMap<SymbolId, Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>, typeof OfSymbolId>>,
  ): Pinned<HashMap<SymbolId, Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>, typeof OfSymbolId>> {
    return this.clone_5();
  }

  static default2_2<
    K_,
    V extends { moved(): V; become(other: V): void },
    OfK extends { hashOne(self: K_): u64; eq(self: K_, other: K_): boolean },
  >(ofK: OfK): HashMap<K_, V, OfK, Records<Inline<V>>> {
    "use inline";
    return new HashMap<K_, V, OfK, Records<Inline<V>>>(
      new Rows<K_, V, Records<Inline<V>>>(Places.new(), new Vec<K_>(), new Records<Inline<V>>()),
      ofK,
    );
  }

  static default2<K_, V, OfK extends { hashOne(self: K_): u64; eq(self: K_, other: K_): boolean }>(ofK: OfK): HashMap<K_, V, OfK> {
    "use inline";
    return new HashMap<K_, V, OfK>(new Rows<K_, V>(Places.new(), new Vec<K_>(), new Vec<V>()), ofK);
  }

  static default2_3<K_, OfK extends { hashOne(self: K_): u64; eq(self: K_, other: K_): boolean }>(ofK: OfK): HashMap<K_, u8, OfK, Buf> {
    "use inline";
    return new HashMap<K_, u8, OfK, Buf>(new Rows<K_, u8, Buf>(Places.new(), new Vec<K_>(), new Buf()), ofK);
  }

  clear(this: Pinned<HashMap<K_, V, OfK, U>>): void {
    "use inline";
    this.rows.places.clear();
    this.rows.keys.length = 0;
    this.rows.values.length = 0;
  }

  iter<V extends W, W, U extends ListLike<V> = Vec<V>>(this: Pinned<HashMap<K_, V, OfK, U>>): Iter<K_, V, W> {
    "use inline";
    return new Iter<K_, V, W>(this.rows.keys.all(), this.rows.values.all(), 0);
  }

  drain<V>(this: Pinned<HashMap<K_, V, OfK>>): Drain<K_, V> {
    const keys = pinned(this.rows.keys.taken());
    const values = pinned(this.rows.values.taken());
    this.clear();
    reversePart(keys.room, 0, keys.length);
    reversePart(values.room, 0, values.length);
    return new Drain<K_, V>(new IntoIter<K_, V>(keys.moved(), values.moved()));
  }

  retain(this: Pinned<HashMap<K_, V, OfK>>, f: (a: K_, b: Ref<V>) => boolean): void {
    const end = this.rows.keys.length;
    for (let at = end - 1; at >= 0; at--) {
      const ref = new Ref<V>(this.rows.values.room[at]);
      const result = f(this.rows.keys.room[at], ref);
      this.rows.values.room[at] = ref.value;
      if (!result) this.rows.remove(at);
    }
  }

  retain_2<V extends { moved(): V }>(this: Pinned<HashMap<K_, V, OfK>>, f: (a: K_, b: V) => boolean): void {
    const end = this.rows.keys.length;
    for (let at = end - 1; at >= 0; at--) if (!f(this.rows.keys.room[at], this.rows.values.room[at])) pinned(this.rows.remove_2(at));
  }

  retainVec(this: Pinned<HashMap<K_, u32, OfK>>, f: (a: K_, b: Aim<u32>) => boolean): void {
    const end = this.rows.keys.length;
    for (let at = end - 1; at >= 0; at--) if (!f(this.rows.keys.room[at], new ToItem<u32>(this.rows.values, at))) this.rows.remove(at);
  }

  retainConditionalRoot(
    this: Pinned<HashMap<K_, Pinned<ConditionalRoot>, OfK, Records<ConditionalRoot>>>,
    f: (a: K_, b: Pinned<ConditionalRoot>) => boolean,
  ): void {
    const end = this.rows.keys.length;
    for (let at = end - 1; at >= 0; at--) {
      if (!f(this.rows.keys.room[at], this.rows.values.room[at]))
        pinned(this.rows.remove_3<Pinned<ConditionalRoot>, Records<ConditionalRoot>, ConditionalRoot>(at));
    }
  }

  retainSymAndBoolean(
    this: Pinned<HashMap<K_, Pinned<Rc<LateBoundSymbols, Gc<Ref<LateBoundSymbols>>>> | null, OfK>>,
    f: (a: K_, b: Ref<Pinned<Rc<LateBoundSymbols, Gc<Ref<LateBoundSymbols>>>> | null>) => boolean,
  ): void {
    const end = this.rows.keys.length;
    for (let at = end - 1; at >= 0; at--) {
      const ref = new Ref<Pinned<Rc<LateBoundSymbols, Gc<Ref<LateBoundSymbols>>>> | null>(this.rows.values.room[at]);
      const result = f(this.rows.keys.room[at], ref);
      this.rows.values.room[at] = ref.value;
      if (!result)
        this.rows.remove_3<
          Pinned<Rc<LateBoundSymbols, Gc<Ref<LateBoundSymbols>>>> | null,
          Vec<Pinned<Rc<LateBoundSymbols, Gc<Ref<LateBoundSymbols>>>> | null>,
          Pinned<Rc<LateBoundSymbols, Gc<Ref<LateBoundSymbols>>>> | null
        >(at);
    }
  }

  retainSymbolId(
    this: Pinned<HashMap<SymbolId, Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>, typeof OfSymbolId>>,
    f: (a: SymbolId, b: Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>) => boolean,
  ): void {
    const end = this.rows.keys.length;
    for (let at = end - 1; at >= 0; at--) {
      if (!f(this.rows.keys.room[at], this.rows.values.room[at]))
        this.rows.remove_3<
          Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>,
          Vec<Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>>,
          Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>
        >(at);
    }
  }

  /** Of one that nothing uses any more */
  takeRoomOf<U extends ListLike<V> & { takeRoomOf(other: Pinned<U>): void }>(
    this: Pinned<HashMap<K_, V, OfK, U>>,
    other: Pinned<HashMap<K_, V, OfK, U>>,
  ): void {
    this.rows.places.takeRoomOf(other.rows.places);
    this.rows.keys.takeRoomOf(other.rows.keys);
    this.rows.values.takeRoomOf(other.rows.values);
  }

  reserve(this: Pinned<HashMap<K_, V, OfK, U>>, more: usize): void {
    this.rows.places.reserve(more);
    this.rows.keys.reserve(more);
    this.rows.values.reserve(more);
  }

  removeEntry(this: Pinned<HashMap<Sym, V, typeof OfSym>>, k: Sym): [Sym, V] | null {
    const at = this.rows.places.find(k.hashOne(), i => this.rows.keys.room[i].eq2(k));
    if (at === null) return null;
    this.rows.places.remove(at);
    return [this.rows.keys.swapRemoveNumber(at), this.rows.values.swapRemoveNumber(at)];
  }

  removeEntryBytes(this: Pinned<HashMap<Bytes, V, typeof OfBytes4, U>>, k: Bytes): [Bytes, V] | null {
    const at = this.rows.places.find(partsHashOne(k, boxU8sHash), i => boxU8sEqPartialEq(this.rows.keys.room[i], k));
    if (at === null) return null;
    this.rows.places.remove(at);
    return [this.rows.keys.swapRemove(at), this.rows.values.swapRemove(at)];
  }

  insertVec<V>(this: Pinned<HashMap<K_, V, OfK>>, k: K_, v: V): V | null {
    const entry = this.entry_2(k);
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      const old = it.rows.values.room[at];
      it.rows.values.room[at] = v;
      return old;
    }
    const it = entry.value;
    it.rows.add(it.hash, it.key, v);
    return null;
  }

  insert_2(this: Pinned<HashMap<K_, V, OfK, U>>, k: K_, v: V): V | undefined {
    const entry = this.entry(k);
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      const old = it.rows.values.room[at];
      it.rows.values.room[at] = v;
      return old;
    }
    const it = entry.value;
    it.rows.add(it.hash, it.key, v);
    return undefined;
  }

  insert(this: Pinned<HashMap<K_, V, OfK, U>>, k: K_, v: V): V | null {
    const entry = this.entry(k);
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      const old = it.rows.values.room[at];
      it.rows.values.room[at] = v;
      return old;
    }
    const it = entry.value;
    it.rows.add(it.hash, it.key, v);
    return null;
  }

  insert_4<V extends { moved(): V; become(other: V): void }>(this: Pinned<HashMap<K_, V, OfK>>, k: K_, v: V): V | null {
    const entry = this.entry(k);
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      const old = pinned(it.rows.values.room[at].moved());
      it.rows.values.room[at].become(v);
      return old;
    }
    const it = entry.value;
    it.rows.add(it.hash, it.key, v);
    return null;
  }

  insertAtom(this: Pinned<HashMap<SemaAtom, true, typeof AtomOfU32>>, k: SemaAtom, v: true): true | null {
    const entry = this.entry(k);
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      it.rows.values.room[at] = v;
      return true;
    }
    const it = entry.value;
    it.rows.add(it.hash, it.key, true);
    return null;
  }

  insertRecords<V extends { swapWith(other: V): void; moved(): V; become(other: V): void }>(
    this: Pinned<HashMap<K_, V, OfK, Records<Inline<V>>>>,
    k: K_,
    v: V,
  ): V | null {
    const entry = this.entry(k);
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      it.rows.values.room[at].swapWith(v);
      return v;
    }
    const it = entry.value;
    it.rows.add(it.hash, it.key, v);
    return null;
  }

  insertSerializedTypeEntry(
    this: Pinned<HashMap<K_, Pinned<SerializedTypeEntry>, OfK, Records<SerializedTypeEntry>>>,
    k: K_,
    v: Pinned<SerializedTypeEntry>,
  ): Pinned<SerializedTypeEntry> | null {
    const entry: Entry<
      K_,
      Pinned<SerializedTypeEntry>,
      Pinned<VacantEntry2<K_, Pinned<SerializedTypeEntry>, Records<SerializedTypeEntry>>>,
      Records<SerializedTypeEntry>
    > = this.entry_2(k);
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      it.rows.values.room[at].swapWith(v);
      return v;
    }
    const it = entry.value;
    it.rows.add(it.hash, it.key, v);
    return null;
  }

  insert_7(this: Pinned<HashMap<K_, V, OfK, U>>, k: K_, v: V): V | null {
    const entry = this.entry(k);
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      const old = it.rows.values.room[at];
      it.rows.values.room[at] = v;
      return old;
    }
    const it = entry.value;
    it.rows.add(it.hash, it.key, v);
    return null;
  }

  insertLasting(this: Pinned<HashMap<K_, V, OfK, U>>, k: K_, v: V): V | null {
    const entry = this.entry(k);
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      const old = it.rows.values.room[at];
      it.rows.values.room[at] = v;
      return old;
    }
    const it = entry.value;
    it.rows.add(it.hash, it.key, v);
    return null;
  }

  insert_8<W>(this: Pinned<HashMap<K_, Pinned<W> | ThrownFatal, OfK>>, k: K_, v: Pinned<W> | ThrownFatal): Pinned<W> | ThrownFatal | null {
    const entry = this.entry(k);
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      try {
        const at = it.at;
        const old = it.rows.values.room[at];
        it.rows.values.room[at] = v;
        return old;
      } catch (e) {
        if (!(e instanceof ThrownFatal)) throw e;
        return e;
      }
    }
    const it = entry.value;
    it.rows.add(it.hash, it.key, v);
    return null;
  }

  /** The index of the row of `key` */
  find(this: Pinned<HashMap<K_, V, OfK, U>>, key: K_): usize | null {
    return this.rows.places.find(this.ofK.hashOne(key), i => this.ofK.eq(this.rows.keys.room[i], key));
  }

  has(this: Pinned<HashMap<K_, V, OfK, U>>, key: K_): boolean {
    "use inline";
    return this.find(key) !== null;
  }

  get(this: Pinned<HashMap<K_, V, OfK, U>>, key: K_): V | null {
    "use inline";
    const at = this.find(key);
    return at !== null ? this.rows.values.room[at] : null;
  }

  /** `get` where a value can be null */
  lookUp(this: Pinned<HashMap<K_, V, OfK, U>>, key: K_): V | undefined {
    "use inline";
    const at = this.find(key);
    return at !== null ? this.rows.values.room[at] : undefined;
  }

  getOr(this: Pinned<HashMap<K_, V, OfK, U>>, key: K_, fallback: V): V {
    "use inline";
    const at = this.find(key);
    return at !== null ? this.rows.values.room[at] : fallback;
  }

  findBytes(this: Pinned<HashMap<Pinned<Buf>, V, typeof OfBuf, U>>, key: Bytes): usize | null {
    return this.rows.places.find(OfBytes4.hashOne(key), i => isSame(this.rows.keys.room[i].bytes(), key));
  }

  hasBytes(this: Pinned<HashMap<Pinned<Buf>, V, typeof OfBuf, U>>, key: Bytes): boolean {
    "use inline";
    return this.findBytes(key) !== null;
  }

  getBytes(this: Pinned<HashMap<Pinned<Buf>, V, typeof OfBuf, U>>, key: Bytes): V | null {
    "use inline";
    const at = this.findBytes(key);
    return at !== null ? this.rows.values.room[at] : null;
  }

  lookUpBytes(this: Pinned<HashMap<Pinned<Buf>, V, typeof OfBuf, U>>, key: Bytes): V | undefined {
    "use inline";
    const at = this.findBytes(key);
    return at !== null ? this.rows.values.room[at] : undefined;
  }

  delete(this: Pinned<HashMap<K_, V, OfK>>, key: K_): void {
    const at = this.find(key);
    if (at !== null) this.rows.remove(at);
  }

  /** The index of the row of `key`, which is added if there is none */
  findOrInsertWith(this: Pinned<HashMap<K_, V, OfK, U>>, key: K_, make: () => V): usize {
    "use inline";
    const hash = this.ofK.hashOne(key);
    return this.rows.places.find(hash, i => this.ofK.eq(this.rows.keys.room[i], key)) ?? this.rows.add(hash, key, make());
  }

  findOrInsert(this: Pinned<HashMap<K_, V, OfK, U>>, key: K_, value: V): usize {
    return this.findOrInsertWith(key, () => value);
  }

  getOrInsertWith(this: Pinned<HashMap<K_, V, OfK, U>>, key: K_, make: () => V): V {
    "use inline";
    const at = this.findOrInsertWith(key, make);
    return this.rows.values.room[at];
  }

  getOrInsert(this: Pinned<HashMap<K_, V, OfK, U>>, key: K_, value: V): V {
    "use inline";
    const at = this.findOrInsert(key, value);
    return this.rows.values.room[at];
  }

  entry(this: Pinned<HashMap<K_, V, OfK, U>>, key: K_): Entry<K_, V, VacantEntry<K_, V, U>, U> {
    const hash = this.ofK.hashOne(key);
    const at = this.rows.places.find(hash, i => this.ofK.eq(this.rows.keys.room[i], key));
    if (at !== null) return { kind: EntryKind.Occupied, value: new OccupiedEntry<K_, V, U>(this.rows, at) };
    return { kind: EntryKind.Vacant, value: new VacantEntry<K_, V, U>(this.rows, hash, key) };
  }

  entry_2<V, U extends ListLike<V> = Vec<V>>(
    this: Pinned<HashMap<K_, V, OfK, U>>,
    key: K_,
  ): Entry<K_, V, Pinned<VacantEntry2<K_, V, U>>, U> {
    const hash = this.ofK.hashOne(key);
    const at = this.rows.places.find(hash, i => this.ofK.eq(this.rows.keys.room[i], key));
    if (at !== null) return { kind: EntryKind.Occupied, value: new OccupiedEntry<K_, V, U>(this.rows, at) };
    return { kind: EntryKind.Vacant, value: new VacantEntry2<K_, V, U>(this.rows, hash, key) };
  }

  extendDrain(this: Pinned<HashMap<K_, V, OfK, U>>, iter: Pinned<Drain<K_, V>>): void {
    for (let next = iter.inner.next(); next !== null; next = iter.inner.next()) {
      const [k, v] = next;
      this.insert(k, v);
    }
  }

  extend<K_, V, OfK extends { hashOne(self: K_): u64; eq(self: K_, other: K_): boolean }>(
    this: Pinned<HashMap<K_, V, OfK>>,
    iter: [K_, V] | null,
  ): void {
    "use inline";
    const all: Lasting<[K_, V][]> = iter !== null ? [iter] : [];
    for (const [k, v] of all) this.insert(k, v);
  }

  extendOutline(this: Pinned<HashMap<K_, Pinned<Outline>, OfK>>, iter: [K_, Pinned<Outline>] | null): void {
    "use inline";
    const all: Lasting<[K_, Pinned<Outline>][]> = iter !== null ? [iter] : [];
    for (const [k, v] of all) this.insert_4<Pinned<Outline>>(k, v);
  }

  extendRuntimeFunction(
    this: Pinned<HashMap<RuntimeFunction, V, typeof OfRuntimeFunction, U>>,
    iter: Pinned<Vec<[RuntimeFunction, V]>>,
  ): void {
    "use inline";
    const all = iter.all();
    for (const [k, v] of all) this.insert(k, v);
  }

  extendU32(this: Pinned<HashMap<u32, Pinned<Vec<u32>>, typeof ManualsOfU32>>, iter: Pinned<Vec<[u32, Pinned<Vec<u32>>]>>): void {
    "use inline";
    const all = iter.all();
    for (const [k, v] of all) this.insert_4<Pinned<Vec<u32>>>(k, v);
  }

  extendBuf(this: Pinned<HashMap<Pinned<Buf>, Pinned<Buf>, typeof OfBuf>>, iter: [[Pinned<Buf>, Pinned<Buf>]]): void {
    "use inline";
    for (const [k, v] of [iter[0]] as const) this.insert_4<Pinned<Buf>>(k, v);
  }

  eq(
    this: Pinned<HashMap<SymbolId, Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>, typeof OfSymbolId>>,
    other: Pinned<HashMap<SymbolId, Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>, typeof OfSymbolId>>,
  ): boolean {
    if (this.rows.keys.length !== other.rows.keys.length) return false;
    const room = pinned(
      this.iter<Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>, Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>>(),
    );
    const iterator: Pinned<
      Iter<SymbolId, Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>, Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>>
    > = room;
    let found: boolean = true;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const [k, v] = next;
      const state = fxBuildHasherBuildHasher();
      u32Hash(k, state);
      const finish = other.rows.places.find(state.finish(), i => other.rows.keys.room[i] === k);
      if (!(finish !== null && v.eqRcExecutionValue(other.rows.values.room[finish]))) {
        found = false;
        break;
      }
    }
    return found;
  }

  eqBytes(this: Pinned<HashMap<Bytes, u32, typeof OfBytes4>>, other: Pinned<HashMap<Bytes, u32, typeof OfBytes4>>): boolean {
    if (this.rows.keys.length !== other.rows.keys.length) return false;
    const iterator = pinned(this.iter<u32, u32>());
    let found: boolean = true;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const [k, v] = next;
      const state = fxBuildHasherBuildHasher();
      state.writeUsize(k.length);
      state.write(k);
      const otherIsSame = other.rows.places.find(state.finish(), i => isSame(other.rows.keys.room[i], k));
      if (!(otherIsSame !== null && atomEq(v, other.rows.values.room[otherIsSame]))) {
        found = false;
        break;
      }
    }
    return found;
  }

  intoIterRecords<V extends { moved(): V; become(other: V): void }>(
    this: Pinned<HashMap<K_, V, OfK, Records<Inline<V>>>>,
  ): IntoIter<K_, V, Records<Inline<V>>> {
    "use inline";
    const { keys, values } = this.rows;
    reversePart(keys.room, 0, keys.length);
    reverseRecords(values.room, 0, values.length);
    return new IntoIter<K_, V, Records<Inline<V>>>(keys.moved(), values.moved());
  }

  intoIter<V>(this: Pinned<HashMap<K_, V, OfK>>): IntoIter<K_, V> {
    "use inline";
    const { keys, values } = this.rows;
    reversePart(keys.room, 0, keys.length);
    reversePart(values.room, 0, values.length);
    return new IntoIter<K_, V>(keys.moved(), values.moved());
  }
}

export const enum EntryKind {
  Occupied,
  Vacant,
}
export type Entry<K_, V, U, W extends VecLike<V> = Vec<V>> =
  | { readonly kind: EntryKind.Occupied; readonly value: Pinned<OccupiedEntry<K_, V, W>> }
  | { readonly kind: EntryKind.Vacant; readonly value: U };

class OccupiedEntry<K_, V, U extends VecLike<V> = Vec<V>> implements Value {
  constructor(
    public rows: Pinned<Rows<K_, V, U>>,
    readonly at: usize,
  ) {}
}

export class VacantEntry<K_, V, U extends VecLike<V> = Vec<V>> implements Value {
  constructor(
    readonly rows: Pinned<Rows<K_, V, U>>,
    readonly hash: u64,
    readonly key: K_,
  ) {}

  insert(value: V): V {
    "use inline";
    const at = this.rows.add(this.hash, this.key, value);
    return this.rows.values.room[at];
  }

  insert_2(this: VacantEntry<u32, Lasting<u64[]>>, value: Lasting<u64[]>): Lasting<u64[]> {
    "use inline";
    const at = this.rows.addU32(this.hash, this.key, value);
    return this.rows.values.room[at];
  }

  insertUsize(value: V): V {
    "use inline";
    const at = this.rows.add(this.hash, this.key, value);
    return this.rows.values.room[at];
  }
}

class VacantEntry2<K_, V, U extends ListLike<V> = Vec<V>> implements Value {
  constructor(
    public rows: Pinned<Rows<K_, V, U>>,
    readonly hash: u64,
    readonly key: K_,
  ) {}
}

export function entryOrInsertWith2<K_>(self: Entry<K_, usize, VacantEntry<K_, usize>>, default_: () => usize): Aim<usize> {
  if (self.kind === EntryKind.Occupied) {
    const it = self.value;
    const at = it.at;
    return new ToItem<usize>(it.rows.values, at);
  }
  const it = self.value;
  const at = it.rows.add(it.hash, it.key, default_());
  return new ToItem<usize>(it.rows.values, at);
}

export function entryOrInsertWith<K_, V>(self: Entry<K_, V, VacantEntry<K_, V>>, default_: () => V): Aim<V> {
  if (self.kind === EntryKind.Occupied) {
    const it = self.value;
    const at = it.at;
    return new ToItem<V>(it.rows.values, at);
  }
  const it = self.value;
  const at = it.rows.add(it.hash, it.key, default_());
  return new ToItem<V>(it.rows.values, at);
}

export function entryAndModify_AstNodeNodeU32Fn(
  self: Entry<Node, u32, VacantEntry<Node, u32>>,
  f: (a: Aim<u32>) => void,
): Entry<Node, u32, VacantEntry<Node, u32>> {
  if (self.kind === EntryKind.Occupied) {
    const it = self.value;
    const at = it.at;
    f(new ToItem<u32>(it.rows.values, at));
    return { kind: EntryKind.Occupied, value: it };
  }
  return { kind: EntryKind.Vacant, value: self.value };
}

export function entryAndModify<K_, V>(self: Entry<K_, V, VacantEntry<K_, V>>, f: (a: Ref<V>) => void): Entry<K_, V, VacantEntry<K_, V>> {
  if (self.kind === EntryKind.Occupied) {
    const it = self.value;
    const at = it.at;
    const ref = new Ref<V>(it.rows.values.room[at]);
    f(ref);
    it.rows.values.room[at] = ref.value;
    return { kind: EntryKind.Occupied, value: it };
  }
  return { kind: EntryKind.Vacant, value: self.value };
}

export class Iter<K_, V, U> implements Value {
  constructor(
    public keys: Lasting<K_[]>,
    readonly values: Lasting<U[]>,
    public at: usize,
  ) {}

  next<V, U extends V>(this: Pinned<Iter<K_, V, U>>): [K_, V] | null {
    "use inline";
    this.at++;
    const at = this.at - 1;
    if (at >= this.keys.length) return null;
    return [this.keys[at], this.values[this.at - 1]];
  }
}

export class IntoIter<K_, V, U extends ListLike<V> = Vec<V>> implements Value {
  constructor(
    readonly keys: Inline<Pinned<Vec<K_>>>,
    readonly values: Inline<Pinned<U>>,
  ) {}

  next_3(this: Pinned<IntoIter<K_, V, U>>): [K_, V] | null {
    if (this.keys.length === 0) return null;
    const x = this.keys.pop();
    if (this.values.length === 0) return null;
    const x2 = this.values.pop();
    return [x, x2];
  }

  next(this: Pinned<IntoIter<K_, V, U>>): [K_, V] | null {
    if (this.keys.length === 0) return null;
    const x = this.keys.pop();
    if (this.values.length === 0) return null;
    const x2 = this.values.pop();
    return [x, x2];
  }

  next_2(this: Pinned<IntoIter<K_, V, U>>): [K_, V] | null {
    if (this.keys.length === 0) return null;
    const x = this.keys.pop();
    const x2 = this.values.length > 0 ? this.values.pop() : undefined;
    if (x2 === undefined) return null;
    return [x, x2];
  }

  nextFileId(this: Pinned<IntoIter<FileId, V, U>>): [FileId, Lasting<V[]>] | null {
    if (this.keys.length === 0) return null;
    const fileId = this.keys.pop();
    const x = this.values.length > 0 ? only(this.values.pop()) : null;
    if (x === null) return null;
    return [fileId, x];
  }
}

export class Keys<K_, V, U> implements Value {
  constructor(readonly inner: Inline<Pinned<Iter<K_, V, U>>>) {}

  next<V, U extends V>(this: Pinned<Keys<K_, V, U>>): K_ | null {
    const x = this.inner.next();
    if (x === null) return null;
    return x[0];
  }
}

export class Values<K_, V, U> implements Value {
  constructor(readonly inner: Inline<Pinned<Iter<K_, V, U>>>) {}

  next<V, U extends V>(this: Pinned<Values<K_, V, U>>): V | null {
    const x = this.inner.next();
    if (x === null) return null;
    return x[1];
  }

  next_2(this: Pinned<Values<K_, Found | null, Found | null>>): Found | null | undefined {
    const found = this.inner.next();
    if (found === null) return undefined;
    return found[1];
  }
}

export class IntoKeys<K_, V> implements Value {
  constructor(readonly inner: Inline<Pinned<IntoIter<K_, V>>>) {}

  next(this: Pinned<IntoKeys<K_, V>>, next: (hashMapIntoIter: Pinned<IntoIter<K_, V>>) => [K_, V] | null): K_ | null {
    "use inline";
    const x = next(this.inner);
    if (x === null) return null;
    return x[0];
  }
}

export class IntoValues<K_, V> implements Value {
  constructor(readonly inner: Inline<Pinned<IntoIter<K_, V>>>) {}

  next(this: Pinned<IntoValues<K_, V>>): V | null {
    "use inline";
    const x = this.inner.next();
    if (x === null) return null;
    return x[1];
  }
}

export class Drain<K_, V> implements Value {
  constructor(readonly inner: Inline<Pinned<IntoIter<K_, V>>>) {}
}

export class ValuesMut<K_, V, U> implements Value {
  constructor(public inner: Lasting<U[]>) {}
}

class OfHashMapHashMapSymCommitClaimFxBuildHasher {}

class OfHashMapHashMapVecU8FrameworksFxBuildHasher {}

export class OfHashMapHashMapU32U8FxBuildHasher {}

class OfHashMapHashMapSymbolIdRcExecutionValueFxBuil {}

export function hashMapHashMapU8sU32FxBuildHasherDefault_Default(): Pinned<HashMap<Bytes, u32, typeof OfBytes4>> {
  "use inline";
  return HashMap.default<Bytes, u32, typeof HashMap, typeof OfBytes4>(HashMap, () =>
    HashMap.default2<Bytes, u32, typeof OfBytes4>(OfBytes4),
  );
}

export function hashMapHashMapUsizeU32FxBuildHasherDefault_Default(): Pinned<HashMap<usize, u32, typeof OfUsize>> {
  "use inline";
  return HashMap.default<usize, u32, typeof HashMap, typeof OfUsize>(HashMap, () => HashMap.default2<usize, u32, typeof OfUsize>(OfUsize));
}

export function hashMapHashMapSymbolIdRcExecutionValueFxBuildHasherDefault_Default(): Pinned<
  HashMap<SymbolId, Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>, typeof OfSymbolId>
> {
  "use inline";
  return HashMap.default<
    SymbolId,
    Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>,
    typeof OfHashMapHashMapSymbolIdRcExecutionValueFxBuil,
    typeof OfSymbolId
  >(OfHashMapHashMapSymbolIdRcExecutionValueFxBuil, () =>
    HashMap.default2<SymbolId, Pinned<Rc<ExecutionValue, Gc<Ref<ExecutionValue>>>>, typeof OfSymbolId>(OfSymbolId),
  );
}

export function hashMapHashMapVecU8ArcDynAnyFxBuildHasherDefault_Default(): Pinned<HashMap<Pinned<Buf>, DynAny, typeof OfBuf>> {
  "use inline";
  return HashMap.default<Pinned<Buf>, DynAny, typeof HashMap, typeof OfBuf>(HashMap, () =>
    HashMap.default2<Pinned<Buf>, DynAny, typeof OfBuf>(OfBuf),
  );
}

export function hashMapHashMapVecU8OptionVecU8AndJsonFxBuildHasherDefault_Default(): Pinned<
  HashMap<Pinned<Buf>, [Pinned<Buf>, Json] | null, typeof OfBuf>
> {
  "use inline";
  return HashMap.default<Pinned<Buf>, [Pinned<Buf>, Json] | null, typeof HashMap, typeof OfBuf>(HashMap, () =>
    HashMap.default2<Pinned<Buf>, [Pinned<Buf>, Json] | null, typeof OfBuf>(OfBuf),
  );
}

export function hashMapHashMapVecU8OptionVecU8FxBuildHasherDefault_Default(): Pinned<
  HashMap<Pinned<Buf>, Pinned<Buf> | null, typeof OfBuf>
> {
  "use inline";
  return HashMap.default<Pinned<Buf>, Pinned<Buf> | null, typeof HashMap, typeof OfBuf>(HashMap, () =>
    HashMap.default2<Pinned<Buf>, Pinned<Buf> | null, typeof OfBuf>(OfBuf),
  );
}

export function hashMapHashMapVecU8ArcVecVecU8AndArcOnceLockOptionArcOutlineProjectFxBuildHasherDefault_Default(): Pinned<
  HashMap<Pinned<Buf>, Pinned<Vec<[Pinned<Buf>, Lasting<(Pinned<DriverOutlineProject> | null | undefined)[]>]>>, typeof OfBuf>
> {
  "use inline";
  return HashMap.default<
    Pinned<Buf>,
    Pinned<Vec<[Pinned<Buf>, Lasting<(Pinned<DriverOutlineProject> | null | undefined)[]>]>>,
    typeof HashMap,
    typeof OfBuf
  >(HashMap, () =>
    HashMap.default2<Pinned<Buf>, Pinned<Vec<[Pinned<Buf>, Lasting<(Pinned<DriverOutlineProject> | null | undefined)[]>]>>, typeof OfBuf>(
      OfBuf,
    ),
  );
}

export function hashMapHashMapVecU8ArcOnceLockOptionArcOutlineProjectFxBuildHasherDefault_Default(): Pinned<
  HashMap<Pinned<Buf>, Lasting<(Pinned<DriverOutlineProject> | null | undefined)[]>, typeof OfBuf>
> {
  "use inline";
  return HashMap.default<Pinned<Buf>, Lasting<(Pinned<DriverOutlineProject> | null | undefined)[]>, typeof HashMap, typeof OfBuf>(
    HashMap,
    () => HashMap.default2<Pinned<Buf>, Lasting<(Pinned<DriverOutlineProject> | null | undefined)[]>, typeof OfBuf>(OfBuf),
  );
}

export function hashMapHashMapBoxU8sOptionBoxU8sFxBuildHasherDefault_Default(): Pinned<HashMap<Bytes, Bytes | null, typeof OfBytes2>> {
  "use inline";
  return HashMap.default<Bytes, Bytes | null, typeof HashMap, typeof OfBytes2>(HashMap, () =>
    HashMap.default2<Bytes, Bytes | null, typeof OfBytes2>(OfBytes2),
  );
}

export function hashMapHashMapRuntimeFunctionOptionFileIdFxBuildHasherDefault_Default(): Pinned<
  HashMap<RuntimeFunction, FileId | null, typeof OfRuntimeFunction>
> {
  "use inline";
  return HashMap.default<RuntimeFunction, FileId | null, typeof HashMap, typeof OfRuntimeFunction>(HashMap, () =>
    HashMap.default2<RuntimeFunction, FileId | null, typeof OfRuntimeFunction>(OfRuntimeFunction),
  );
}

export function hashMapHashMapVecU8U32FxBuildHasherDefault_Default(): Pinned<HashMap<Pinned<Buf>, u32, typeof OfBuf>> {
  "use inline";
  return HashMap.default<Pinned<Buf>, u32, typeof HashMap, typeof OfBuf>(HashMap, () =>
    HashMap.default2<Pinned<Buf>, u32, typeof OfBuf>(OfBuf),
  );
}

export function hashMapHashMapSymCommitClaimFxBuildHasherDefault_Default(): Pinned<
  HashMap<Sym, Pinned<CommitClaim>, typeof OfSym, Records<CommitClaim>>
> {
  "use inline";
  return HashMap.default<Sym, Pinned<CommitClaim>, typeof OfHashMapHashMapSymCommitClaimFxBuildHasher, typeof OfSym, Records<CommitClaim>>(
    OfHashMapHashMapSymCommitClaimFxBuildHasher,
    () => HashMap.default2_2<Sym, Pinned<CommitClaim>, typeof OfSym>(OfSym),
  );
}

export function hashMapHashMapCheckQueryAndOptionFileIdU64FxBuildHasherDefault_Default(): Pinned<
  HashMap<[Query, FileId | null], u64, typeof OfCheckQueryAndMaybeU32>
> {
  "use inline";
  return HashMap.default<[Query, FileId | null], u64, typeof HashMap, typeof OfCheckQueryAndMaybeU32>(HashMap, () =>
    HashMap.default2<[Query, FileId | null], u64, typeof OfCheckQueryAndMaybeU32>(OfCheckQueryAndMaybeU32),
  );
}

export function hashMapHashMapVecU8GitIgnoresFxBuildHasherDefault_Default(): Pinned<HashMap<Pinned<Buf>, GitIgnores, typeof OfBuf>> {
  "use inline";
  return HashMap.default<Pinned<Buf>, GitIgnores, typeof HashMap, typeof OfBuf>(HashMap, () =>
    HashMap.default2<Pinned<Buf>, GitIgnores, typeof OfBuf>(OfBuf),
  );
}

export function hashMapHashMapSymU8sFxBuildHasherDefault_Default(): Pinned<HashMap<Sym, Bytes, typeof OfSym>> {
  "use inline";
  return HashMap.default<Sym, Bytes, typeof HashMap, typeof OfSym>(HashMap, () => HashMap.default2<Sym, Bytes, typeof OfSym>(OfSym));
}

export function hashMapHashMapSymFileIdFxBuildHasherDefault_Default(): Pinned<HashMap<Sym, FileId, typeof OfSym>> {
  "use inline";
  return HashMap.default<Sym, FileId, typeof HashMap, typeof OfSym>(HashMap, () => HashMap.default2<Sym, FileId, typeof OfSym>(OfSym));
}

export function hashMapHashMapVecU8BoolFxBuildHasherDefault_Default(): Pinned<HashMap<Pinned<Buf>, boolean, typeof OfBuf>> {
  "use inline";
  return HashMap.default<Pinned<Buf>, boolean, typeof HashMap, typeof OfBuf>(HashMap, () =>
    HashMap.default2<Pinned<Buf>, boolean, typeof OfBuf>(OfBuf),
  );
}

export function hashMapHashMapVecU8FrameworksFxBuildHasherDefault_Default(): Pinned<HashMap<Pinned<Buf>, Frameworks, typeof OfBuf, Buf>> {
  "use inline";
  return HashMap.default<Pinned<Buf>, Frameworks, typeof OfHashMapHashMapVecU8FrameworksFxBuildHasher, typeof OfBuf, Buf>(
    OfHashMapHashMapVecU8FrameworksFxBuildHasher,
    () => HashMap.default2_3<Pinned<Buf>, typeof OfBuf>(OfBuf),
  );
}

export function hashMapHashMapFnIdPrototypeLinksFxBuildHasherDefault_Default(): Pinned<
  HashMap<FnId, Lasting<PrototypeLink[]>, typeof OfFnId>
> {
  "use inline";
  return HashMap.default<FnId, Lasting<PrototypeLink[]>, typeof HashMap, typeof OfFnId>(HashMap, () =>
    HashMap.default2<FnId, Lasting<PrototypeLink[]>, typeof OfFnId>(OfFnId),
  );
}

export function hashMapHashMapTranspileSettingsTranspileSettingsFxBuildHasherDefault_Default(): Pinned<
  HashMap<Pinned<TranspileSettings>, Pinned<TranspileSettings>, typeof OfTranspileSettings>
> {
  "use inline";
  return HashMap.default<Pinned<TranspileSettings>, Pinned<TranspileSettings>, typeof HashMap, typeof OfTranspileSettings>(HashMap, () =>
    HashMap.default2<Pinned<TranspileSettings>, Pinned<TranspileSettings>, typeof OfTranspileSettings>(OfTranspileSettings),
  );
}

export function hashMapHashMapU8sEnclosingPackageFxBuildHasherDefault_Default(): Pinned<HashMap<Bytes, EnclosingPackage, typeof OfBytes4>> {
  "use inline";
  return HashMap.default<Bytes, EnclosingPackage, typeof HashMap, typeof OfBytes4>(HashMap, () =>
    HashMap.default2<Bytes, EnclosingPackage, typeof OfBytes4>(OfBytes4),
  );
}

export function hashMapHashMapU8sDeclaredSideEffectsFxBuildHasherDefault_Default(): Pinned<
  HashMap<Bytes, DeclaredSideEffects, typeof OfBytes4>
> {
  "use inline";
  return HashMap.default<Bytes, DeclaredSideEffects, typeof HashMap, typeof OfBytes4>(HashMap, () =>
    HashMap.default2<Bytes, DeclaredSideEffects, typeof OfBytes4>(OfBytes4),
  );
}
