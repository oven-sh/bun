"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { type Aim, ToItem } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { type ListLike, Vec } from "../../../rust/vec.ts";
import { u64 } from "dough";
import { nameKeyBorrow } from "../../ahead.ts";
import { storeStrBorrow } from "../../ast/nodes.ts";
import type { Table } from "../../bundler/index.ts";
import type { ParseTask } from "../../bundler/parse-task.ts";
import { u8sBuildHasherForBuildHasherDefaultHashOne } from "../../common/answers.ts";
import type { OfBytes2, OfBytes3 } from "../../common/manuals.ts";
import type { MapEntry } from "../../install/package-manager/workspace-package-jsoncache.ts";
import { equivalent2 } from "../equivalent.ts";
import type { HashMap } from "./map.ts";
import type { RefPtr } from "../../ptr/index.ts";
import type { Entry } from "../../resolver/fs.ts";
import type { Route } from "../../runtime/server/htmlbundle.ts";

export class RawEntryBuilder implements Value {
  constructor(readonly map: Pinned<HashMap<Bytes, Pinned<Entry>, typeof OfBytes3>>) {}

  fromHash(hash: u64, isMatch: (a: Bytes) => boolean): [Bytes, Pinned<Entry>] | null {
    const i = this.map.places.find(hash, i => isMatch(this.map.keys.room[i]));
    return i !== null ? [this.map.keys.room[i], this.map.values.room[i]] : null;
  }

  fromKeyHashedNocheck(hash: u64, k: Bytes): [Bytes, Pinned<Entry>] | null {
    "use inline";
    return this.fromHash(hash, other => equivalent2(k, other, storeStrBorrow));
  }
}

export class RawEntryBuilderMut<V, U extends ListLike<V>, W> implements Value {
  constructor(readonly map: Pinned<HashMap<Bytes, V, W, U>>) {}

  fromKey(k: Bytes): RawEntryMut<V, U, W> {
    const hash = u8sBuildHasherForBuildHasherDefaultHashOne(k);
    return this.fromHash(hash, other => equivalent2(k, other, nameKeyBorrow));
  }

  fromKeyHashedNocheck(hash: u64, k: Bytes): RawEntryMut<V, U, W> {
    "use inline";
    return this.fromHash(hash, other => equivalent2(k, other, storeStrBorrow));
  }

  fromHash(hash: u64, isMatch: (a: Bytes) => boolean): RawEntryMut<V, U, W> {
    const at = this.map.places.find(hash, i => isMatch(this.map.keys.room[i]));
    if (at !== null) return { kind: RawEntryMutKind.Occupied, value: new RawOccupiedEntryMut<V, U, W>(this.map, at) };
    return { kind: RawEntryMutKind.Vacant, value: new RawVacantEntryMut<V, U, W>(this.map) };
  }
}

export const enum RawEntryMutKind {
  Occupied,
  Vacant,
}
export type RawEntryMut<V, U extends ListLike<V>, W> =
  | { readonly kind: RawEntryMutKind.Occupied; readonly value: Pinned<RawOccupiedEntryMut<V, U, W>> }
  | { readonly kind: RawEntryMutKind.Vacant; readonly value: RawVacantEntryMut<V, U, W> };

class RawOccupiedEntryMut<V, U extends ListLike<V>, W> implements Value {
  constructor(
    public map: Pinned<HashMap<Bytes, V, W, U>>,
    readonly at: usize,
  ) {}

  get(this: Pinned<RawOccupiedEntryMut<u32, Vec<u32>, W>>): u32 {
    return this.map.values.room[this.at];
  }

  intoMut(this: Pinned<RawOccupiedEntryMut<V, U, W>>): V {
    return this.map.values.room[this.at];
  }

  intoMut_2(this: Pinned<RawOccupiedEntryMut<V, U, W>>): void {
    "use inline";
  }

  insert(this: Pinned<RawOccupiedEntryMut<V, U, W>>, value: V): V {
    "use inline";
    const at = this.at;
    const old = this.map.values.room[at];
    this.map.values.room[at] = value;
    return old;
  }

  insert_2<V extends { moved(): V }>(this: Pinned<RawOccupiedEntryMut<V, Vec<V>, W>>, value: V): Inline<V> {
    "use inline";
    const at = this.at;
    const old = this.map.values.room[at];
    this.map.values.room[at] = value;
    return old.moved();
  }

  insertRefPtr(
    this: Pinned<RawOccupiedEntryMut<Pinned<RefPtr<Pinned<Route>>>, Vec<Pinned<RefPtr<Pinned<Route>>>>, W>>,
    value: Pinned<RefPtr<Pinned<Route>>>,
  ): RefPtr<Pinned<Route>> {
    const at = this.at;
    const value2 = this.map.values.room[at];
    value2.swapWith(value);
    return value.moved();
  }

  insertTrue(this: Pinned<RawOccupiedEntryMut<true, Vec<true>, W>>, value: true): void {
    "use inline";
    const at = this.at;
    this.map.values.room[at] = value;
  }

  insertMapEntry(this: Pinned<RawOccupiedEntryMut<Pinned<MapEntry>, Records<MapEntry>, W>>, value: Pinned<MapEntry>): MapEntry {
    "use inline";
    const at = this.at;
    this.map.values.room[at].swapWith(value);
    return value.moved();
  }
}

export class RawVacantEntryMut<V, U extends ListLike<V>, W> implements Value {
  constructor(readonly map: Pinned<HashMap<Bytes, V, W, U>>) {}

  insertHashedNocheckParseTask(
    this: RawVacantEntryMut<ParseTask, Vec<ParseTask>, W>,
    hash: u64,
    key: Bytes,
    value: ParseTask,
  ): [Aim<Bytes>, ParseTask] {
    const at = this.map.addParseTask(hash, key, value);
    return [new ToItem<Bytes>(this.map.keys, at), this.map.values.room[at]];
  }

  insertHashedNocheckTable(
    this: RawVacantEntryMut<Pinned<Table<ParseTask, typeof OfBytes2>>, Vec<Pinned<Table<ParseTask, typeof OfBytes2>>>, typeof OfBytes2>,
    hash: u64,
    key: Bytes,
    value: Pinned<Table<ParseTask, typeof OfBytes2>>,
  ): [Aim<Bytes>, Pinned<Table<ParseTask, typeof OfBytes2>>] {
    const at = this.map.add_4(hash, key, value);
    return [new ToItem<Bytes>(this.map.keys, at), this.map.values.room[at]];
  }

  insertHashedNocheckRefPtr(
    this: RawVacantEntryMut<Pinned<RefPtr<Pinned<Route>>>, Vec<Pinned<RefPtr<Pinned<Route>>>>, W>,
    hash: u64,
    key: Bytes,
    value: Pinned<RefPtr<Pinned<Route>>>,
  ): [Aim<Bytes>, Pinned<RefPtr<Pinned<Route>>>] {
    const at = this.map.addRefPtr(hash, key, value);
    return [new ToItem<Bytes>(this.map.keys, at), this.map.values.room[at]];
  }

  insertHashedNocheck<TClass extends { rcDeref(this_: Pinned<X> | null): void }, X>(
    this: RawVacantEntryMut<Pinned<Vec<[Pinned<RefPtr<Pinned<X>>>, u64]>>, Vec<Pinned<Vec<[Pinned<RefPtr<Pinned<X>>>, u64]>>>, W>,
    hash: u64,
    key: Bytes,
    value: Pinned<Vec<[Pinned<RefPtr<Pinned<X>>>, u64]>>,
    classOfT: TClass,
  ): [Aim<Bytes>, Pinned<Vec<[Pinned<RefPtr<Pinned<X>>>, u64]>>] {
    const at = this.map.addVec(hash, key, value, classOfT);
    return [new ToItem<Bytes>(this.map.keys, at), this.map.values.room[at]];
  }
}
