"use on demand";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import { type Aim, ToItem, isWithin } from "../../rust/pointers.ts";
import { isInTask } from "../../rust/threads.ts";
import { type ListLike, Vec, pinned, vecOf } from "../../rust/vec.ts";
import { isWithThreads, letters, u64 } from "dough";
import {
  type BSSAppendable,
  type IndexType,
  ItemStatus,
  NOT_FOUND,
  Result,
  UNASSIGNED,
  bssAppendableTotalLen,
  indexTypeIndex,
  lowerCaseCopyInto,
  newIndexType,
  trimRight,
  u8sCopyInto,
} from "../bun-alloc/index.ts";
import { string_BytesOfUnits } from "./core/string.ts";
import { HashTable, ThrownAbsentEntryU64AndIndexType, type VacantEntry } from "./hashbrown/table.ts";
import type { DirInfo } from "../resolver/dir-info.ts";
import type { EntriesOption } from "../resolver/index.ts";
import { hash } from "../wyhash/index.ts";

export function vecFromIterIn<T, I extends ListLike<T>>(iter: I): Vec<T> {
  return vecOf<T>(iter.all());
}

export function vecFromIterIn2<U>(iter: [U]): Vec<U> {
  "use inline";
  const all: Lasting<U[]> = [iter[0]];
  return vecOf<U>(all);
}

export function bssHeapInit<T>(given: (a: T | null) => void, defaultT_: () => Inline<T>): T {
  return defaultT_();
}

export function isSliceInBufferT(slice: Bytes, buffer: Bytes): boolean {
  return isWithin(slice, buffer);
}

export class BSSList implements Value {
  static default(): BSSList {
    return new BSSList();
  }
}

/** All that has been appended, by where it starts */
export class BSSStringList<COUNT extends number, ITEM_LENGTH extends number> implements Value {
  constructor(
    public room: Bytes,
    public used: usize,
    readonly full: Inline<Pinned<Vec<Bytes>>>,
  ) {}

  static default<COUNT extends number, ITEM_LENGTH extends number>(): BSSStringList<COUNT, ITEM_LENGTH> {
    "use inline";
    return new BSSStringList<COUNT, ITEM_LENGTH>(NOTHING, 0, new Vec<Bytes>());
  }
}

export function bssStringListInit(): Pinned<BSSStringList<1024, 129>> | null {
  return BSSStringList.default();
}

export function bssStringListPtrFromRaw<COUNT extends number, ITEM_LENGTH extends number>(
  list: Pinned<BSSStringList<COUNT, ITEM_LENGTH>> | null,
): Pinned<BSSStringList<COUNT, ITEM_LENGTH>> | null {
  return list;
}

export function bssStringListPtrAsInterned<COUNT extends number, ITEM_LENGTH extends number>(
  self: Pinned<BSSStringList<COUNT, ITEM_LENGTH>> | null,
  value: Bytes,
): Bytes | null {
  "use inline";
  if (isWithThreads() || isInTask()) return null;
  return bssStringListPtrFindHere<COUNT, ITEM_LENGTH>(self, value);
}

function bssStringListPtrFindHere<COUNT extends number, ITEM_LENGTH extends number>(
  self: Pinned<BSSStringList<COUNT, ITEM_LENGTH>> | null,
  value: Bytes,
): Bytes | null {
  "use alone";
  const list = self!;
  const isHere = isWithin(value, list.room) || list.full.all().some(x => isWithin(value, x));
  return isHere ? value : null;
}

export function bssStringListPtrPrint(self: Pinned<BSSStringList<4096, 129>> | null, args: string): Bytes {
  return bssStringListPtrAppend<4096, 129, Bytes>(self, bytesOf(args), u8sCopyInto);
}

export function bssStringListPtrAppendLowerCase(self: Pinned<BSSStringList<4096, 129>> | null, value: Bytes): Bytes {
  return bssStringListPtrAppend<4096, 129, Bytes>(self, value, lowerCaseCopyInto);
}

export function bssStringListPtrAppend<COUNT extends number, ITEM_LENGTH extends number, A extends BSSAppendable>(
  bssStringListPtr: Pinned<BSSStringList<COUNT, ITEM_LENGTH>> | null,
  value: A,
  copyIntoA: (self: A, dst: Bytes) => void,
): Bytes {
  const len = bssAppendableTotalLen(value);
  let room: Bytes;
  if (isWithThreads() || isInTask()) {
    const buffer = pinned(Buf.filled(len + 1, 0));
    room = buffer.room.subarray(0, len);
  } else {
    room = bssStringListPtrAppendHere(bssStringListPtr, len);
  }
  copyIntoA(value, room);
  return room;
}

/** In words of its own, so that the next one is not written where tasks may be reading */
function bssStringListPtrAppendHere<COUNT extends number, ITEM_LENGTH extends number>(
  self: Pinned<BSSStringList<COUNT, ITEM_LENGTH>> | null,
  len: usize,
): Bytes {
  "use alone";
  const list = self!;
  if (list.used + len + 1 > list.room.length) {
    const buffer = pinned(Buf.filled(Math.max(Math.max(len + 1, list.room.length * 2), 0x1000), 0));
    const more = buffer.bytes();
    const full = list.room;
    list.room = more;
    list.full.push(full);
    list.used = 0;
  }
  const start = list.used;
  list.used = Math.trunc((start + len + 8) / 8) * 8;
  return list.room.subarray(start, start + len);
}

export class BSSMapInner<V> implements Value {
  constructor(
    readonly index: Inline<Pinned<HashTable<[u64, IndexType]>>>,
    readonly values: Inline<Pinned<Vec<V>>>,
  ) {}

  static default<V>(): BSSMapInner<V> {
    "use inline";
    return new BSSMapInner<V>(HashTable.default(), new Vec<V>());
  }

  static init(): Pinned<BSSMapInner<Pinned<DirInfo>>> {
    return BSSMapInner.default();
  }

  set(this: Pinned<BSSMapInner<V>>, hash: u64, index: IndexType): void {
    const i = this.index.places.find(hash, i => this.index.all.room[i][0] === hash);
    if (i !== null) {
      this.index.all.room[i] = [hash, index];
      return;
    }
    this.index.add(hash, [hash, index]);
  }

  getOrPut(this: Pinned<BSSMapInner<V>>, key: Bytes): Result {
    const hash = bssMapInnerKeyHash(key);
    const it = this.index.find(hash, it => it[0] === hash);
    let index: IndexType;
    if (it !== null) {
      index = it[1];
    } else {
      this.index.add(hash, [hash, UNASSIGNED]);
      index = UNASSIGNED;
    }
    const status = index === NOT_FOUND ? ItemStatus.NotFound : index === UNASSIGNED ? ItemStatus.Unknown : ItemStatus.Exists;
    return new Result(hash, index, status);
  }

  get(this: Pinned<BSSMapInner<V>>, key: Bytes): Aim<V> | null {
    const hash = bssMapInnerKeyHash(key);
    const indexType = this.index.find(hash, it => it[0] === hash);
    if (indexType === null) return null;
    const index = indexType[1];
    if (index === NOT_FOUND || index === UNASSIGNED) return null;
    const at = indexTypeIndex(index);
    return new ToItem<V>(this.values, at);
  }

  markNotFound(this: Pinned<BSSMapInner<V>>, result: Result): void {
    this.set(result.hash, NOT_FOUND);
  }

  atIndex(this: Pinned<BSSMapInner<V>>, index: IndexType): V | null {
    "use inline";
    if (index === NOT_FOUND || index === UNASSIGNED) return null;
    return this.values.room[indexTypeIndex(index)];
  }

  put(this: Pinned<BSSMapInner<Pinned<DirInfo>>>, result: Ref<Result>, value: Pinned<DirInfo>): Pinned<DirInfo> {
    if (result.value.index === NOT_FOUND || result.value.index === UNASSIGNED) {
      result.value = result.value.withIndex(newIndexType(this.values.length, false));
      this.values.push(value);
    } else {
      const at = indexTypeIndex(result.value.index);
      this.values.room[at].become(value);
    }
    this.set(result.value.hash, result.value.index);
    return this.values.room[indexTypeIndex(result.value.index)];
  }

  remove(this: Pinned<BSSMapInner<V>>, key: Bytes): boolean {
    const hash = bssMapInnerKeyHash(key);
    let result: [[u64, IndexType], VacantEntry<[u64, IndexType]>] | ThrownAbsentEntryU64AndIndexType;
    try {
      result = this.index.findEntryAU64AndIndexTypeBoolean(hash, it => it[0] === hash).remove();
    } catch (e) {
      if (!(e instanceof ThrownAbsentEntryU64AndIndexType)) throw e;
      result = e;
    }
    return !(result instanceof ThrownAbsentEntryU64AndIndexType);
  }
}

function bssMapInnerKeyHash(key: Bytes): u64 {
  return hash(trimRight(key, letters("/")));
}

export class WTFStringImplStruct implements Value {
  constructor(
    public text: string | null,
    public bytes: Bytes,
    readonly units: Lasting<u16[]> | null,
  ) {}

  getLength(this: Pinned<WTFStringImplStruct>): u32 {
    "use inline";
    const units = this.units;
    return (units !== null ? units.length : this.bytes.length) >>> 0;
  }

  byteLength(this: Pinned<WTFStringImplStruct>): usize {
    "use inline";
    const units = this.units;
    return units !== null ? units.length * 2 : this.bytes.length;
  }

  is8bit(this: Pinned<WTFStringImplStruct>): boolean {
    return this.units === null;
  }

  rawBytes(this: Pinned<WTFStringImplStruct>, len: usize): Bytes {
    return this.byteSlice().subarray(0, len);
  }

  byteSlice(this: Pinned<WTFStringImplStruct>): Bytes {
    const units = this.units;
    return units !== null ? string_BytesOfUnits(units) : this.bytes;
  }

  utf16Slice(this: Pinned<WTFStringImplStruct>): Lasting<u16[]> {
    "use inline";
    const units = this.units;
    return units !== null ? units : [];
  }
}

export function bssStringListDefault_4096129(): BSSStringList<4096, 129> {
  return BSSStringList.default<4096, 129>();
}

export function bssMapInnerDefault_EntriesOption2048True(): BSSMapInner<EntriesOption> {
  return BSSMapInner.default<EntriesOption>();
}

export function bssStringListDefault_819265(): BSSStringList<8192, 65> {
  return BSSStringList.default<8192, 65>();
}
