"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { type Aim, type One, ToPlace, aim, aimed, oneOf } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import { type ListLike, Vec, type VecLike, pinned } from "../../../rust/vec.ts";
import { bitOf, swap, u64, wrapU64 } from "dough";
import { ExprExpr as Expr, SemanticSymbol } from "../../ahead.ts";
import { OfU32 } from "../../common/manuals.ts";
import type { Segment } from "../code-path/index.ts";
import type { Modifiers } from "../eslint/rules/no-unmodified-loop-condition.ts";
import type { SegmentInfo } from "../eslint/rules/require-atomic-updates.ts";
import type { Scope } from "../semantic/index.ts";
import type { Type } from "./ty.ts";
import "../../model/rustc-hash.ts";
import { EntryKind, HashMap } from "../../model/std/collections/hash/map.ts";

function indexedIndex<T extends Indexed>(self: T): u32 {
  "use inline";
  if (self instanceof Expr) return self.indexedIndex();
  if (self instanceof SemanticSymbol) return self.indexedIndex();
  return self.index();
}

type Indexed = Expr | SemanticSymbol | { index(): u32 };

/** A set with more ids than this switches to one bit per id. */
const FEW: usize = 8;

function bitPosition(id: u32): [u32, usize, u64] {
  "use inline";
  return [id >>> 9, (id >>> 6) & 7, wrapU64(1n << u64(id & 63))];
}

class Ids implements Value {
  constructor(
    readonly few: Inline<Pinned<Vec<u32>>>,
    /**
     * Empty while `few` holds the set. Keyed by an id's upper bits. Ids are handed out in order, so a set is a few
     * runs, but a type created by a query has an id with a high bit set, far from the program's own.
     */
    readonly pages: Inline<Pinned<HashMap<u32, Lasting<u64[]>, typeof OfU32>>>,
    public len: usize,
  ) {}

  moved(): Ids {
    return new Ids(this.few.moved(), this.pages.moved(), this.len);
  }

  become(this: Pinned<Ids>, other: Ids): void {
    this.few.become(other.few);
    this.pages.become(other.pages);
    this.len = other.len;
  }

  static default(): Ids {
    "use inline";
    return new Ids(new Vec<u32>(64), HashMap.default2(OfU32), 0);
  }

  contains(this: Pinned<Ids>, id: u32): boolean {
    if (this.pages.rows.keys.length === 0) return this.few.all().includes(id);
    const [page, word, bit] = bitPosition(id);
    const finish = this.pages.lookUp(page);
    return finish !== undefined && (finish[word] & bit) !== 0n;
  }

  set(this: Pinned<Ids>, id: u32): boolean {
    const [page, word, bit] = bitPosition(id);
    const entry = this.pages.entry(page);
    const x =
      entry.kind === EntryKind.Occupied
        ? entry.value.rows.values.room[entry.value.at]
        : entry.value.insert_2([0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n]);
    const isNew = (x[word] & bit) === 0n;
    x[word] |= bit;
    return isNew;
  }

  insert(this: Pinned<Ids>, id: u32): boolean {
    if (this.pages.rows.keys.length === 0) {
      if (this.few.all().includes(id)) return false;
      if (this.few.length < FEW) {
        this.few.push(id);
        this.len++;
        return true;
      }
      const old = pinned(this.few.moved());
      this.few.become(new Vec<u32>(64));
      for (const few of old.all()) this.set(few);
    }
    const isNew = this.set(id);
    this.len += bitOf(isNew);
    return isNew;
  }

  remove(this: Pinned<Ids>, id: u32): boolean {
    const x = this.pages.rows.keys.length === 0;
    let wasThere: boolean;
    if (x) {
      const before = this.few.length;
      const list = this.few;
      let kept = 0;
      for (let i = 0; i < list.length; i++) if (list.room[i] !== id) swap(list.room, kept++, i);
      list.length = kept;
      wasThere = this.few.length !== before;
    } else {
      const [page, word, bit] = bitPosition(id);
      const it = this.pages.lookUp(page);
      if (it !== undefined) {
        const wasThere2 = (it[word] & bit) !== 0n;
        it[word] &= wrapU64(~bit);
        wasThere = wasThere2;
      } else {
        wasThere = false;
      }
    }
    this.len -= bitOf(wasThere);
    return wasThere;
  }

  clear(this: Pinned<Ids>): void {
    this.few.length = 0;
    this.pages.clear();
    this.len = 0;
  }
}

/** A set of `T` keyed by id. It can't be iterated, so keep a separate list if you need the elements. */
export class IdSet<T_ extends Indexed> implements Value {
  constructor(readonly ids: Inline<Pinned<Ids>>) {}

  moved(): IdSet<T_> {
    return new IdSet<T_>(this.ids.moved());
  }

  become(this: Pinned<IdSet<T_>>, other: IdSet<T_>): void {
    this.ids.become(other.ids);
  }

  swapWith(this: Pinned<IdSet<T_>>, other: Pinned<IdSet<T_>>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  static default<T_ extends Indexed>(): IdSet<T_> {
    return new IdSet<T_>(Ids.default());
  }

  static new<T_ extends Indexed>(): IdSet<T_> {
    return IdSet.default();
  }

  /** Returns true if it wasn't already in the set. */
  insert(this: Pinned<IdSet<T_>>, it: T_): boolean {
    return this.ids.insert(indexedIndex(it));
  }

  contains(this: Pinned<IdSet<T_>>, it: T_): boolean {
    return this.ids.contains(indexedIndex(it));
  }

  /** Returns true if it was in the set. */
  remove(this: Pinned<IdSet<T_>>, it: T_): boolean {
    return this.ids.remove(indexedIndex(it));
  }

  isEmpty(this: Pinned<IdSet<T_>>): boolean {
    return this.ids.len === 0;
  }

  clear(this: Pinned<IdSet<T_>>): void {
    this.ids.clear();
  }
}

/** A map from ids to `V`: a few pairs inline, then a hash table. */
class IdsTo<V, U extends VecLike<V> = Vec<V>> implements Value {
  constructor(
    readonly few: Inline<Pinned<Vec<[u32, V]>>>,
    /** Empty while `few` holds the map. */
    readonly many: Inline<Pinned<HashMap<u32, V, typeof OfU32, U>>>,
  ) {}

  moved(): IdsTo<V, U> {
    return new IdsTo<V, U>(this.few.moved(), this.many.moved());
  }

  become(this: Pinned<IdsTo<V, U>>, other: IdsTo<V, U>): void {
    this.few.become(other.few);
    this.many.become(other.many);
  }

  getBoolean(this: Pinned<IdsTo<boolean>>, id: u32): boolean | null {
    if (this.many.rows.keys.length === 0) {
      const result = this.few.all().find(item => item[0] === id) ?? null;
      return result !== null ? result[1] : null;
    }
    return this.many.get(id);
  }

  get(this: Pinned<IdsTo<V, U>>, id: u32): V | null {
    if (this.many.rows.keys.length === 0) {
      const result = this.few.all().find(item => item[0] === id) ?? null;
      return result !== null ? result[1] : null;
    }
    return this.many.get(id);
  }

  get_2(this: Pinned<IdsTo<V, U>>, id: u32): V | undefined {
    if (this.many.rows.keys.length === 0) {
      const result = this.few.all().find(item => item[0] === id) ?? null;
      return result !== null ? result[1] : undefined;
    }
    return this.many.lookUp(id);
  }

  getMut(this: Pinned<IdsTo<V, U>>, id: u32): V | null {
    if (this.many.rows.keys.length === 0) {
      const all = this.few.all();
      let found: One<[u32, V]> | null = null;
      for (let i = 0; i < all.length; i++) {
        if (all[i][0] === id) {
          found = oneOf(all, i);
          break;
        }
      }
      return found !== null ? found[0][1] : null;
    }
    return this.many.get(id);
  }

  insert(this: Pinned<IdsTo<V, U>>, id: u32, value: V): V | null {
    if (this.many.rows.keys.length !== 0) return this.many.insert(id, value);
    const all = this.few.all();
    let pair: One<[u32, V]> | null = null;
    for (let i = 0; i < all.length; i++) {
      if (all[i][0] === id) {
        pair = oneOf(all, i);
        break;
      }
    }
    if (pair !== null) {
      const old = pair[0][1];
      pair[0] = [pair[0][0], value];
      return old;
    }
    if (this.few.length < 4) {
      this.few.push([id, value]);
      return null;
    }
    const drainFrom = this.few.drainFrom(0);
    for (const [k, v] of drainFrom) this.many.insert(k, v);
    return this.many.insert(id, value);
  }

  insert_2(this: Pinned<IdsTo<V, U>>, id: u32, value: V): V | undefined {
    if (this.many.rows.keys.length !== 0) return this.many.insert_2(id, value);
    const all = this.few.all();
    let pair: One<[u32, V]> | null = null;
    for (let i = 0; i < all.length; i++) {
      if (all[i][0] === id) {
        pair = oneOf(all, i);
        break;
      }
    }
    if (pair !== null) {
      const old = pair[0][1];
      pair[0] = [pair[0][0], value];
      return old;
    }
    if (this.few.length < 4) {
      this.few.push([id, value]);
      return undefined;
    }
    const drainFrom = this.few.drainFrom(0);
    for (const [k, v] of drainFrom) this.many.insert_2(k, v);
    return this.many.insert_2(id, value);
  }

  insertSegmentInfo(
    this: Pinned<IdsTo<Pinned<SegmentInfo>, Records<SegmentInfo>>>,
    id: u32,
    value: Pinned<SegmentInfo>,
  ): Pinned<SegmentInfo> | null {
    if (this.many.rows.keys.length !== 0) return this.many.insertRecords(id, value);
    const all = this.few.all();
    let pair: One<[u32, Pinned<SegmentInfo>]> | null = null;
    for (let i = 0; i < all.length; i++) {
      if (all[i][0] === id) {
        pair = oneOf(all, i);
        break;
      }
    }
    if (pair !== null) {
      const old = pair[0][1];
      pair[0] = [pair[0][0], value];
      return old;
    }
    if (this.few.length < 4) {
      this.few.push([id, value]);
      return null;
    }
    const drainFrom = this.few.drainFrom(0);
    for (const [k, v] of drainFrom) this.many.insertRecords(k, v);
    return this.many.insertRecords(id, value);
  }

  insert_3(this: Pinned<IdsTo<V, U>>, id: u32, value: V): V | null {
    if (this.many.rows.keys.length !== 0) return this.many.insert(id, value);
    const all = this.few.all();
    let pair: Aim<[u32, V]> | null = null;
    for (let i = 0; i < all.length; i++) {
      if (all[i][0] === id) {
        pair = oneOf<[u32, V]>(all, i);
        break;
      }
    }
    if (pair !== null) {
      const old = aimed<[u32, V]>(pair)[1];
      aim<[u32, V]>(pair, [aimed<[u32, V]>(pair)[0], value]);
      return old;
    }
    if (this.few.length < 4) {
      this.few.push([id, value]);
      return null;
    }
    const drainFrom = this.few.drainFrom(0);
    for (const [k, v] of drainFrom) this.many.insert(k, v);
    return this.many.insert(id, value);
  }

  getOrInsertWithVec<V>(this: Pinned<IdsTo<V>>, id: u32, value: () => V): Aim<V> {
    if (this.many.rows.keys.length === 0) {
      const all = this.few.all();
      const at = positionFrom(0, all.length, i => all[i][0] === id);
      if (at !== null) {
        return new ToPlace<V>(
          () => this.few.room[at][1],
          x => {
            this.few.room[at] = [this.few.room[at][0], x];
          },
        );
      }
      if (this.few.length < 4) {
        this.few.push([id, value()]);
        const at = this.few.length - 1;
        return new ToPlace<V>(
          () => this.few.room[at][1],
          x => {
            this.few.room[at] = [this.few.room[at][0], x];
          },
        );
      }
      const drainFrom = this.few.drainFrom(0);
      for (const [k, v] of drainFrom) this.many.insert(k, v);
    }
    const entry = this.many.entry(id);
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      return oneOf<V>(it.rows.values.room, at);
    }
    const it = entry.value;
    const at = it.rows.add(it.hash, it.key, value());
    return oneOf<V>(it.rows.values.room, at);
  }

  getOrInsertWith(this: Pinned<IdsTo<V, U>>, id: u32, value: () => V): V {
    if (this.many.rows.keys.length === 0) {
      const all = this.few.all();
      const at = positionFrom(0, all.length, i => all[i][0] === id);
      if (at !== null) return this.few.room[at][1];
      if (this.few.length < 4) {
        this.few.push([id, value()]);
        const at = this.few.length - 1;
        return this.few.room[at][1];
      }
      const drainFrom = this.few.drainFrom(0);
      for (const [k, v] of drainFrom) this.many.insert(k, v);
    }
    const x = this.many.getOrInsertWith(id, () => value());
    return x;
  }

  getOrInsertWithModifiers(
    this: Pinned<IdsTo<Pinned<Modifiers>, Records<Modifiers>>>,
    id: u32,
    value: () => Pinned<Modifiers>,
  ): Pinned<Modifiers> {
    if (this.many.rows.keys.length === 0) {
      const all = this.few.all();
      const at = positionFrom(0, all.length, i => all[i][0] === id);
      if (at !== null) return this.few.room[at][1];
      if (this.few.length < 4) {
        this.few.push([id, value()]);
        const at = this.few.length - 1;
        return this.few.room[at][1];
      }
      const drainFrom = this.few.drainFrom(0);
      for (const [k, v] of drainFrom) this.many.insertRecords(k, v);
    }
    const modifiers = this.many.getOrInsertWith(id, () => value());
    return modifiers;
  }

  getOrInsertWith_2<W>(this: Pinned<IdsTo<W | null>>, id: u32, value: () => W | null): Aim<W | null> {
    if (this.many.rows.keys.length === 0) {
      const all = this.few.all();
      const at = positionFrom(0, all.length, i => all[i][0] === id);
      if (at !== null) {
        return new ToPlace<W | null>(
          () => this.few.room[at][1],
          x => {
            this.few.room[at] = [this.few.room[at][0], x];
          },
        );
      }
      if (this.few.length < 4) {
        this.few.push([id, value()]);
        const at = this.few.length - 1;
        return new ToPlace<W | null>(
          () => this.few.room[at][1],
          x => {
            this.few.room[at] = [this.few.room[at][0], x];
          },
        );
      }
      const drainFrom = this.few.drainFrom(0);
      for (const [k, v] of drainFrom) this.many.insert_2(k, v);
    }
    const entry = this.many.entry(id);
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      return oneOf<W | null>(it.rows.values.room, at);
    }
    const it = entry.value;
    const at = it.rows.add(it.hash, it.key, value());
    return oneOf<W | null>(it.rows.values.room, at);
  }

  getOrInsertWithUsize(this: Pinned<IdsTo<usize>>, id: u32, value: () => usize): Aim<usize> {
    if (this.many.rows.keys.length === 0) {
      const all = this.few.all();
      const at = positionFrom(0, all.length, i => all[i][0] === id);
      if (at !== null) {
        return new ToPlace<usize>(
          () => this.few.room[at][1],
          x => {
            this.few.room[at] = [this.few.room[at][0], x];
          },
        );
      }
      if (this.few.length < 4) {
        this.few.push([id, value()]);
        const at: usize = this.few.length - 1;
        return new ToPlace<usize>(
          () => this.few.room[at][1],
          x => {
            this.few.room[at] = [this.few.room[at][0], x];
          },
        );
      }
      const drainFrom = this.few.drainFrom(0);
      for (const [k, v] of drainFrom) this.many.insert(k, v);
    }
    const entry = this.many.entry(id);
    if (entry.kind === EntryKind.Occupied) {
      const it = entry.value;
      const at = it.at;
      return oneOf<usize>(it.rows.values.room, at);
    }
    const it = entry.value;
    const at = it.rows.add(it.hash, it.key, value());
    return oneOf<usize>(it.rows.values.room, at);
  }

  getOrInsertWithBuf(this: Pinned<IdsTo<Pinned<Buf>>>, id: u32, value: () => Pinned<Buf>): Pinned<Buf> {
    if (this.many.rows.keys.length === 0) {
      const all = this.few.all();
      const at = positionFrom(0, all.length, i => all[i][0] === id);
      if (at !== null) return this.few.room[at][1];
      if (this.few.length < 4) {
        this.few.push([id, value()]);
        const at = this.few.length - 1;
        return this.few.room[at][1];
      }
      const drainFrom = this.few.drainFrom(0);
      for (const [k, v] of drainFrom) this.many.insert_4<Pinned<Buf>>(k, v);
    }
    const buf = this.many.getOrInsertWith(id, () => value());
    return buf;
  }

  remove<V extends { moved(): V }>(this: Pinned<IdsTo<V>>, id: u32): V | null {
    if (this.many.rows.keys.length !== 0) {
      const i = this.many.find(id);
      return i !== null ? pinned(this.many.rows.remove_2(i)) : null;
    }
    const all = this.few.all();
    const at = positionFrom(0, all.length, i => all[i][0] === id);
    if (at === null) return null;
    return this.few.swapRemove(at)[1];
  }

  remove_2(
    this: Pinned<IdsTo<[Pinned<Vec<SemanticSymbol>>, Pinned<Vec<SemanticSymbol>>]>>,
    id: u32,
  ): [Pinned<Vec<SemanticSymbol>>, Pinned<Vec<SemanticSymbol>>] | null {
    if (this.many.rows.keys.length !== 0) {
      const i = this.many.find(id);
      return i !== null
        ? this.many.rows.remove_3<
            [Pinned<Vec<SemanticSymbol>>, Pinned<Vec<SemanticSymbol>>],
            Vec<[Pinned<Vec<SemanticSymbol>>, Pinned<Vec<SemanticSymbol>>]>,
            [Pinned<Vec<SemanticSymbol>>, Pinned<Vec<SemanticSymbol>>]
          >(i)
        : null;
    }
    const all = this.few.all();
    const at = positionFrom(0, all.length, i => all[i][0] === id);
    if (at === null) return null;
    return this.few.swapRemove(at)[1];
  }

  len(this: Pinned<IdsTo<V, U>>): usize {
    return this.few.length + this.many.rows.keys.length;
  }
}

/** A map keyed by `T`'s id. It can't be iterated. */
export class IdMap<T_, V, U extends VecLike<V> = Vec<V>> implements Value {
  constructor(readonly ids: Inline<Pinned<IdsTo<V, U>>>) {}

  moved(): IdMap<T_, V, U> {
    return new IdMap<T_, V, U>(this.ids.moved());
  }

  become(this: Pinned<IdMap<T_, V, U>>, other: IdMap<T_, V, U>): void {
    this.ids.become(other.ids);
  }

  static default<T_, V, U extends VecLike<V> = Vec<V>>(default2: () => HashMap<u32, V, typeof OfU32, U>): IdMap<T_, V, U> {
    "use inline";
    return new IdMap<T_, V, U>(new IdsTo<V, U>(new Vec<[u32, V]>(64), default2()));
  }

  static default_2<T_, V>(): IdMap<T_, V> {
    "use inline";
    return new IdMap<T_, V>(new IdsTo<V>(new Vec<[u32, V]>(80), HashMap.default2(OfU32)));
  }

  static default_3<T_, V = Bytes | null>(): IdMap<T_, V> {
    "use inline";
    return new IdMap<T_, V>(new IdsTo<V>(new Vec<[u32, V]>(96), HashMap.default2(OfU32)));
  }

  static default_4<V>(): IdMap<SemanticSymbol, V> {
    "use inline";
    return new IdMap<SemanticSymbol, V>(new IdsTo<V>(new Vec<[u32, V]>(128), HashMap.default2(OfU32)));
  }

  static default_5<T_, V>(): IdMap<T_, V> {
    "use inline";
    return new IdMap<T_, V>(new IdsTo<V>(new Vec<[u32, V]>(112), HashMap.default2(OfU32)));
  }

  static new<T_, V, U extends ListLike<V> = Vec<V>>(default2: () => IdMap<T_, V, U>): IdMap<T_, V, U> {
    return default2();
  }

  /** Returns `key`'s previous value. */
  insert<T_ extends Indexed>(this: Pinned<IdMap<T_, V, U>>, key: T_, value: V): V | null {
    return this.ids.insert(indexedIndex(key), value);
  }

  /** Returns `key`'s previous value. */
  insertSegment(
    this: Pinned<IdMap<Segment, Pinned<SegmentInfo>, Records<SegmentInfo>>>,
    key: Segment,
    value: Pinned<SegmentInfo>,
  ): Pinned<SegmentInfo> | null {
    return this.ids.insertSegmentInfo(key.index(), value);
  }

  /** Returns `key`'s previous value. */
  insert_2<T_ extends Indexed>(this: Pinned<IdMap<T_, V, U>>, key: T_, value: V): V | undefined {
    return this.ids.insert_2(indexedIndex(key), value);
  }

  /** Returns `key`'s previous value. */
  insertSymbol(this: Pinned<IdMap<SemanticSymbol, V, U>>, key: SemanticSymbol, value: V): V | null {
    return this.ids.insert_3(key.indexedIndex(), value);
  }

  get<T_ extends Indexed>(this: Pinned<IdMap<T_, V, U>>, key: T_): V | null {
    return this.ids.get(indexedIndex(key));
  }

  getBoolean<T_ extends Indexed>(this: Pinned<IdMap<T_, boolean>>, key: T_): boolean | null {
    return this.ids.getBoolean(indexedIndex(key));
  }

  get_3<T_ extends Indexed>(this: Pinned<IdMap<T_, V, U>>, key: T_): V | undefined {
    return this.ids.get_2(indexedIndex(key));
  }

  getMut(this: Pinned<IdMap<Segment, V, U>>, key: Segment): V | null {
    return this.ids.getMut(key.index());
  }

  containsKey(this: Pinned<IdMap<Expr, V, U>>, key: Expr): boolean {
    "use inline";
    return this.ids.get_2(key.indexedIndex()) !== undefined;
  }

  remove<T_ extends Indexed, V extends { moved(): V }>(this: Pinned<IdMap<T_, V>>, key: T_): V | null {
    return this.ids.remove<V>(indexedIndex(key));
  }

  removeScope(
    this: Pinned<IdMap<Scope, [Pinned<Vec<SemanticSymbol>>, Pinned<Vec<SemanticSymbol>>]>>,
    key: Scope,
  ): [Pinned<Vec<SemanticSymbol>>, Pinned<Vec<SemanticSymbol>>] | null {
    return this.ids.remove_2(key.index());
  }

  isEmpty(this: Pinned<IdMap<T_, V, U>>): boolean {
    return this.ids.len() === 0;
  }

  len(this: Pinned<IdMap<T_, V, U>>): usize {
    return this.ids.len();
  }

  /** Returns `key`'s value, inserting `value()` if it had none. */
  getOrInsertWith<T_ extends Indexed>(this: Pinned<IdMap<T_, V, U>>, key: T_, value: () => V): V {
    return this.ids.getOrInsertWith(indexedIndex(key), value);
  }

  /** Returns `key`'s value, inserting `value()` if it had none. */
  getOrInsertWithSymbol(
    this: Pinned<IdMap<SemanticSymbol, Pinned<Modifiers>, Records<Modifiers>>>,
    key: SemanticSymbol,
    value: () => Pinned<Modifiers>,
  ): Pinned<Modifiers> {
    return this.ids.getOrInsertWithModifiers(key.indexedIndex(), value);
  }

  /** Returns `key`'s value, inserting `value()` if it had none. */
  getOrInsertWithType(this: Pinned<IdMap<Type, Pinned<Buf>>>, key: Type, value: () => Pinned<Buf>): Pinned<Buf> {
    return this.ids.getOrInsertWithBuf(key.index(), value);
  }

  clear(this: Pinned<IdMap<T_, V, U>>): void {
    "use inline";
    this.ids.few.length = 0;
    this.ids.many.clear();
  }

  extend(this: Pinned<IdMap<SemanticSymbol, boolean>>, iter: [SemanticSymbol, boolean] | null): void {
    const all: Lasting<[SemanticSymbol, boolean][]> = iter !== null ? [iter] : [];
    for (const item of all) {
      const key = item[0];
      this.insert(key, item[1]);
    }
  }
}
