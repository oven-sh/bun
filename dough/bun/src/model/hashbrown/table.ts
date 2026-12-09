"use on demand";
import { Vec } from "../../../rust/vec.ts";
import { u64 } from "dough";
import { Places } from "../../ahead.ts";
import type { MemberEntry } from "../../ast/scope.ts";
import type { IndexType } from "../../bun-alloc/index.ts";

export class HashTable<T> implements Value {
  constructor(
    readonly places: Inline<Pinned<Places>>,
    readonly all: Inline<Pinned<Vec<T>>>,
  ) {}

  moved(): HashTable<T> {
    return new HashTable<T>(this.places.moved(), this.all.moved());
  }

  clone(this: Pinned<HashTable<T>>): HashTable<T> {
    return new HashTable<T>(this.places.clone(), this.all.clone());
  }

  static default<T>(): HashTable<T> {
    "use inline";
    return new HashTable<T>(Places.new(), new Vec<T>());
  }

  static withCapacityIn<T>(given: usize): HashTable<T> {
    return HashTable.default();
  }

  len(this: Pinned<HashTable<T>>): usize {
    return this.all.length;
  }

  add(this: Pinned<HashTable<T>>, hash: u64, value: T): void {
    "use inline";
    this.places.add(hash);
    this.all.push(value);
  }

  find(this: Pinned<HashTable<T>>, hash: u64, eq: (a: T) => boolean): T | null {
    const eq2 = this.places.find(hash, i => eq(this.all.room[i]));
    return eq2 !== null ? this.all.room[eq2] : null;
  }

  findEntry(this: Pinned<HashTable<u32>>, hash: u64, eq: (a: u32) => boolean): OccupiedEntry<u32> {
    const at = this.places.find(hash, i => eq(this.all.room[i]));
    if (at !== null) return new OccupiedEntry<u32>(this, at);
    throw new ThrownAbsentEntryU32(new AbsentEntry<u32>());
  }

  findEntryU32(this: Pinned<HashTable<u32>>, hash: u64, eq: (a: u32) => boolean): OccupiedEntry<u32> {
    const at = this.places.find(hash, i => eq(this.all.room[i]));
    if (at !== null) return new OccupiedEntry<u32>(this, at);
    throw new ThrownAbsentEntryU32AstAlloc(new AbsentEntry<u32>());
  }

  findEntryAU64AndIndexTypeBoolean(this: Pinned<HashTable<T>>, hash: u64, eq: (a: T) => boolean): OccupiedEntry<T> {
    const at = this.places.find(hash, i => eq(this.all.room[i]));
    if (at !== null) return new OccupiedEntry<T>(this, at);
    throw new ThrownAbsentEntryU64AndIndexType(new AbsentEntry<T>());
  }

  entry(
    this: Pinned<HashTable<Pinned<MemberEntry>>>,
    hash: u64,
    eq: (a: Pinned<MemberEntry>) => boolean,
    given: (a: Pinned<MemberEntry>) => u64,
  ): Entry {
    const at = this.places.find(hash, i => eq(this.all.room[i]));
    if (at !== null) return { kind: EntryKind.Occupied, value: new OccupiedEntry<Pinned<MemberEntry>>(this, at) };
    return { kind: EntryKind.Vacant, value: new VacantEntry<Pinned<MemberEntry>>(this, hash) };
  }

  insertUniqueMemberEntry(
    this: Pinned<HashTable<Pinned<MemberEntry>>>,
    hash: u64,
    value: Pinned<MemberEntry>,
    given: (a: Pinned<MemberEntry>) => u64,
  ): OccupiedEntry<Pinned<MemberEntry>> {
    "use inline";
    return new VacantEntry<Pinned<MemberEntry>>(this, hash).insert_2(value);
  }

  insertUnique(this: Pinned<HashTable<u32>>, hash: u64, value: u32, given: (a: u32) => u64): OccupiedEntry<u32> {
    "use inline";
    return new VacantEntry<u32>(this, hash).insert(value);
  }

  iter(this: Pinned<HashTable<Pinned<MemberEntry>>>): Iter {
    return new Iter(this.all.all(), 0);
  }
}

export const enum EntryKind {
  Occupied,
  Vacant,
}
export type Entry =
  | { readonly kind: EntryKind.Occupied; readonly value: OccupiedEntry<Pinned<MemberEntry>> }
  | { readonly kind: EntryKind.Vacant; readonly value: VacantEntry<Pinned<MemberEntry>> };

export class OccupiedEntry<T> implements Value {
  constructor(
    readonly table: Pinned<HashTable<T>>,
    readonly at: usize,
  ) {}

  intoMut(): T {
    return this.table.all.room[this.at];
  }

  remove(): [T, VacantEntry<T>] {
    "use inline";
    this.table.places.remove(this.at);
    return [this.table.all.swapRemoveNumber(this.at), new VacantEntry<T>(this.table, 0n)];
  }
}

export class VacantEntry<T> implements Value {
  constructor(
    readonly table: Pinned<HashTable<T>>,
    readonly hash: u64,
  ) {}

  insert_2(this: VacantEntry<Pinned<MemberEntry>>, value: Pinned<MemberEntry>): OccupiedEntry<Pinned<MemberEntry>> {
    "use inline";
    const at = this.table.places.add(this.hash);
    this.table.all.push(value.copy());
    return new OccupiedEntry<Pinned<MemberEntry>>(this.table, at);
  }

  insert(this: VacantEntry<u32>, value: u32): OccupiedEntry<u32> {
    "use inline";
    const at = this.table.places.add(this.hash);
    this.table.all.push(value);
    return new OccupiedEntry<u32>(this.table, at);
  }
}

class AbsentEntry<T> implements Value {}

export class Iter implements Value {
  constructor(
    public all: Lasting<Pinned<MemberEntry>[]>,
    public at: usize,
  ) {}

  next(this: Pinned<Iter>): Pinned<MemberEntry> | null {
    "use inline";
    this.at++;
    const at = this.at - 1;
    return at < this.all.length ? this.all[at] : null;
  }
}

export class ThrownAbsentEntryU32 {
  constructor(readonly error: AbsentEntry<u32>) {}
}

export class ThrownAbsentEntryU32AstAlloc {
  constructor(readonly error: AbsentEntry<u32>) {}
}

export class ThrownAbsentEntryU64AndIndexType {
  constructor(readonly error: AbsentEntry<[u64, IndexType]>) {}
}
