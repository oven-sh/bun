"use on demand";
"use among threads";
import { Buf, orderOfBytes } from "../../rust/buf.ts";
import { type Bytes, isSame } from "../../rust/bytes.ts";
import { Ref, orderOf } from "../../rust/core.ts";
import { orderOfOptions, orderOfTexts } from "../../rust/formatting.ts";
import { divCeil, nextPowerOfTwo } from "../../rust/integers.ts";
import { ThrownUsize, allFrom } from "../../rust/lists.ts";
import { Vec, filled, isSameList, orderOfAll, pinned, vecCopied, vecOf } from "../../rust/vec.ts";
import { Ordered, Relaxed, bitOf, catchUp, copyOver, ctz64, int, subarray, u64, wrapU64 } from "dough";
import { incompleteCmp } from "../ahead.ts";
import { type Position, optionRecordsPositionCmp } from "../aot/engine/records.ts";
import type { FoundEntryPoint } from "../aot/load/contents/entry-points.ts";
import { type RuntimeModule, runtimeModuleCmp } from "../codegen/aot-builtin-ids.ts";
import {
  applyPermutationInPlace,
  goStableSortSliceBy,
  goStableSortSliceBy2,
  identity,
  sortIndices,
  sortSliceBy,
  sortSliceBy2,
  sortSliceBy3,
  sortSliceUnstableBy,
  sortSliceUnstableBy3,
} from "../collections/index-sort.ts";
import { boxU8sHash, parts2Cmp, u32Cmp } from "../common/answers.ts";
import "../model/core/sync/atomic.ts";
import { FxHasher } from "../model/rustc-hash.ts";
import { Cells } from "../model/sema/util/memory.ts";
import { HashMap } from "../model/std/collections/hash/map.ts";
import type { HashSet } from "../model/std/collections/hash/set.ts";
import { OfU32, type SemaAtom } from "./atom.ts";
import type { Incomplete } from "./driver/index.ts";
import type { StmtId } from "./hir.ts";
import type { Node } from "./node.ts";
import type { FileId, OfSym, Sym } from "./program.ts";
import type { HostModuleId } from "./program/code-graph.ts";
import "./table.ts";
import { type SigData, type TypeId, sigDataHash, sigDataWindow } from "./types.ts";
import { AppendVec, growingSeries } from "./util/memory.ts";
import { GuardedBy2 } from "../threading/guarded.ts";
import { roomyRecords } from "../../rust/records.ts";
import { Mutex, mutexGuardDrop } from "../threading/mutex.ts";
import { keptInStrip } from "../../rust/shelves.ts";
import type { SymbolId } from "./bind/index.ts";

export function sharedSort_BoolAndU8sAndU8s(self: Lasting<[boolean, Bytes, Bytes][]>): void {
  sortSliceBy<[boolean, Bytes, Bytes]>(self, (a, b) => {
    const x = a[0];
    const x2 = b[0];
    return bitOf(x) - bitOf(x2) || orderOfBytes(a[1], b[1]) || orderOfBytes(a[2], b[2]);
  });
}

export function sharedSort_Incomplete(self: Lasting<Incomplete[]>): void {
  "use inline";
  sortSliceBy(self, incompleteCmp);
}

export function sharedSort_StmtIdAndVecVecU8(self: Lasting<[StmtId, Pinned<Vec<Pinned<Buf>>>][]>): void {
  sortSliceBy<[StmtId, Pinned<Vec<Pinned<Buf>>>]>(self, (a, b) => {
    const list = a[1];
    const list2 = b[1];
    return u32Cmp(a[0], b[0]) || orderOfAll(list.all(), list2.all(), (x, y) => orderOfBytes(x.bytes(), y.bytes()));
  });
}

export function sharedSort_String(self: Lasting<string[]>): void {
  sortSliceBy(self, (a, b) => {
    return orderOfTexts(a, b);
  });
}

export function sharedSort_U32AndU32AndVecU8(self: Lasting<[u32, u32, Pinned<Buf>][]>): void {
  sortSliceBy<[u32, u32, Pinned<Buf>]>(self, (a, b) => {
    const x = a[0];
    const x2 = b[0];
    const x3 = a[1];
    const x4 = b[1];
    const buffer = a[2];
    const buffer2 = b[2];
    return orderOf(x, x2) || orderOf(x3, x4) || orderOfBytes(buffer.bytes(), buffer2.bytes());
  });
}

export function sharedSort_U8s(self: Lasting<Bytes[]>): void {
  sortSliceBy<Bytes>(self, (a, b) => {
    return orderOfBytes(a, b);
  });
}

export function sharedSort_U8sAndU8s(self: Lasting<[Bytes, Bytes][]>): void {
  sortSliceBy<[Bytes, Bytes]>(self, (a, b) => {
    return orderOfBytes(a[0], b[0]) || orderOfBytes(a[1], b[1]);
  });
}

export function sharedSort_UsizeAndStmtId(self: Lasting<[usize, StmtId][]>): void {
  sortSliceBy<[usize, StmtId]>(self, (a, b) => {
    return orderOf(a[0], b[0]) || u32Cmp(a[1], b[1]);
  });
}

export function sharedSort(self: Lasting<Pinned<Buf>[]>): void {
  sortSliceBy<Pinned<Buf>>(self, (a, b) => {
    return orderOfBytes(a.bytes(), b.bytes());
  });
}

export function sharedSort_VecU8AndVecU8(self: Lasting<[Pinned<Buf>, Pinned<Buf>][]>): void {
  sortSliceBy<[Pinned<Buf>, Pinned<Buf>]>(self, (a, b) => {
    const buffer = a[0];
    const buffer2 = b[0];
    const buffer3 = a[1];
    const buffer4 = b[1];
    return orderOfBytes(buffer.bytes(), buffer2.bytes()) || orderOfBytes(buffer3.bytes(), buffer4.bytes());
  });
}

/**
 * Some of TypeScript's comparisons aren't total orders, and the standard library's sorts may panic on those. The
 * checker follows the Go version of TypeScript, and with a comparison like that only Go's own stable sort
 * algorithm produces the same order.
 */
export function sharedSortBy<T>(self: Lasting<T[]>, compare: (a: T, b: T) => int): void {
  "use inline";
  goStableSortSliceBy<T>(self, compare);
}

/**
 * Some of TypeScript's comparisons aren't total orders, and the standard library's sorts may panic on those. The
 * checker follows the Go version of TypeScript, and with a comparison like that only Go's own stable sort
 * algorithm produces the same order.
 */
export function sharedSortBy2<T extends { moved(): T; become(other: T): void }>(
  self: Lasting<Inline<T>[]>,
  compare: (a: T, b: T) => int,
): void {
  "use inline";
  goStableSortSliceBy2(self, compare);
}

export function sharedSortByKey<T, K_>(self: Lasting<T[]>, key: (a: T) => K_, cmp: (self: K_, other: K_) => int): void {
  sortSliceBy<T>(self, (a, b) => cmp(key(a), key(b)));
}

export function sharedSortByKey3<T extends { moved(): T; become(other: T): void }, U, V>(
  self: Lasting<Inline<T>[]>,
  key: (a: T) => [U, V],
  cmpU: (self: U, other: U) => int,
  cmpV: (self: V, other: V) => int,
): void {
  sortSliceBy2(self, (a: T, b: T): int => parts2Cmp<U, V>(key(a), key(b), cmpU, cmpV));
}

export function sharedSortByKey2<K_>(self: Lasting<usize[]>, key: (a: usize) => K_, cmp: (self: K_, other: K_) => int): void {
  sortSliceBy3(self, (a, b) => cmp(key(a), key(b)));
}

export function sharedSortByCachedKey<T, K_>(self: Lasting<T[]>, key: (a: T) => K_, cmp: (self: K_, other: K_) => int): void {
  const keys = pinned(new Vec<K_>());
  keys.reserve(self.length);
  for (const item of self) keys.push(key(item));
  const order = pinned(identity(self.length));
  sortIndices(order.all(), (a, b) => cmp(keys.room[a], keys.room[b]));
  applyPermutationInPlace<T>(self, order.all());
}

export function sharedSortUnstable2<U, V extends number>(
  self: Lasting<[U, V][]>,
  cmpU: (self: U, other: U) => int,
  cmpV: (self: V, other: V) => int,
): void {
  sortSliceUnstableBy<[U, V]>(self, (a, b) => {
    return cmpU(a[0], b[0]) || cmpV(a[1], b[1]);
  });
}

export function sharedSortUnstable4(self: Lasting<Bytes[]>): void {
  sortSliceUnstableBy<Bytes>(self, (a, b) => {
    return orderOfBytes(a, b);
  });
}

export function sharedSortUnstable<T>(self: Lasting<T[]>, cmp: (builtinId: T, other: T) => int): void {
  "use inline";
  sortSliceUnstableBy<T>(self, cmp);
}

export function sharedSortUnstable_FileIdAndBool(self: Lasting<[FileId, boolean][]>): void {
  sortSliceUnstableBy<[FileId, boolean]>(self, (a, b) => {
    const x = a[1];
    const x2 = b[1];
    return u32Cmp(a[0], b[0]) || bitOf(x) - bitOf(x2);
  });
}

export function sharedSortUnstable_HostModuleIdAndU8s(self: Lasting<[HostModuleId, Bytes][]>): void {
  sortSliceUnstableBy<[HostModuleId, Bytes]>(self, (a, b) => {
    return u32Cmp(a[0], b[0]) || orderOfBytes(a[1], b[1]);
  });
}

export function sharedSortUnstable_RuntimeModuleAndStr(self: Lasting<[RuntimeModule, string][]>): void {
  sortSliceUnstableBy<[RuntimeModule, string]>(self, (a, b) => {
    return runtimeModuleCmp(a[0], b[0]) || orderOfTexts(a[1], b[1]);
  });
}

export function sharedSortUnstable_String(self: Lasting<string[]>): void {
  sortSliceUnstableBy(self, (a, b) => {
    return orderOfTexts(a, b);
  });
}

export function sharedSortUnstable5<U>(self: Lasting<[U, u32][]>, cmp: (sym: U, other: U) => int): void {
  sortSliceUnstableBy<[U, u32]>(self, (a, b) => {
    const x = a[1];
    const x2 = b[1];
    return cmp(a[0], b[0]) || orderOf(x, x2);
  });
}

export function sharedSortUnstable6<T>(self: Lasting<T[]>): void {
  sortSliceUnstableBy<T>(self, (a, b) => {
    return orderOf(a, b);
  });
}

export function sharedSortUnstable7<U>(self: Lasting<[U, Bytes][]>): void {
  sortSliceUnstableBy<[U, Bytes]>(self, (a, b) => {
    return orderOf(a[0], b[0]) || orderOfBytes(a[1], b[1]);
  });
}

export function sharedSortUnstable_U32AndSemaNodeNode(self: Lasting<[u32, Node][]>): void {
  sortSliceUnstableBy<[u32, Node]>(self, (a, b) => {
    return orderOf(a[0], b[0]) || u32Cmp(a[1], b[1]);
  });
}

export function sharedSortUnstable3<U, V>(self: Lasting<[U, V][]>): void {
  sortSliceUnstableBy<[U, V]>(self, (a, b) => {
    const x = a[0];
    const x2 = b[0];
    const x3 = a[1];
    const x4 = b[1];
    return orderOf(x, x2) || orderOf(x3, x4);
  });
}

export function sharedSortUnstable8<U>(self: Lasting<[U, U, boolean][]>): void {
  sortSliceUnstableBy<[U, U, boolean]>(self, (a, b) => {
    const x = a[0];
    const x2 = b[0];
    const x3 = a[1];
    const x4 = b[1];
    const x5 = a[2];
    const x6 = b[2];
    return orderOf(x, x2) || orderOf(x3, x4) || bitOf(x5) - bitOf(x6);
  });
}

export function sharedSortUnstable9(self: Lasting<[u32, u32, u32][]>): void {
  sortSliceUnstableBy<[u32, u32, u32]>(self, (a, b) => {
    const x = a[0];
    const x2 = b[0];
    const x3 = a[1];
    const x4 = b[1];
    const x5 = a[2];
    const x6 = b[2];
    return orderOf(x, x2) || orderOf(x3, x4) || orderOf(x5, x6);
  });
}

export function sharedSortUnstable_U32AndU32AndU32AndU32(self: Lasting<[u32, u32, u32, u32][]>): void {
  sortSliceUnstableBy<[u32, u32, u32, u32]>(self, (a, b) => {
    const x = a[0];
    const x2 = b[0];
    const x3 = a[1];
    const x4 = b[1];
    const x5 = a[2];
    const x6 = b[2];
    const x7 = a[3];
    const x8 = b[3];
    return orderOf(x, x2) || orderOf(x3, x4) || orderOf(x5, x6) || orderOf(x7, x8);
  });
}

export function sharedSortUnstable_U8sAndFileId(self: Lasting<[Bytes, FileId][]>): void {
  sortSliceUnstableBy<[Bytes, FileId]>(self, (a, b) => {
    return orderOfBytes(a[0], b[0]) || u32Cmp(a[1], b[1]);
  });
}

export function sharedSortUnstable_U8sAndU8s(self: Lasting<[Bytes, Bytes][]>): void {
  sortSliceUnstableBy<[Bytes, Bytes]>(self, (a, b) => {
    return orderOfBytes(a[0], b[0]) || orderOfBytes(a[1], b[1]);
  });
}

export function sharedSortUnstable_Usize(self: Lasting<usize[]>): void {
  sortSliceUnstableBy3(self, (a, b) => {
    return orderOf(a, b);
  });
}

export function sharedSortUnstable_UsizeAndUsizeAndVecU8(self: Lasting<[usize, usize, Pinned<Buf>][]>): void {
  sortSliceUnstableBy<[usize, usize, Pinned<Buf>]>(self, (a, b) => {
    const x = a[0];
    const x2 = b[0];
    const x3 = a[1];
    const x4 = b[1];
    const buffer = a[2];
    const buffer2 = b[2];
    return orderOf(x, x2) || orderOf(x3, x4) || orderOfBytes(buffer.bytes(), buffer2.bytes());
  });
}

export function sharedSortUnstable10(self: Lasting<Pinned<Buf>[]>): void {
  sortSliceUnstableBy<Pinned<Buf>>(self, (a, b) => {
    return orderOfBytes(a.bytes(), b.bytes());
  });
}

export function sharedSortUnstable_VecU8AndOptionVecU8(self: Lasting<[Pinned<Buf>, Pinned<Buf> | null][]>): void {
  sortSliceUnstableBy<[Pinned<Buf>, Pinned<Buf> | null]>(self, (a, b) => {
    const buffer = a[0];
    const buffer2 = b[0];
    return orderOfBytes(buffer.bytes(), buffer2.bytes()) || orderOfOptions(a[1], b[1], (x, y) => orderOfBytes(x.bytes(), y.bytes()));
  });
}

export function sharedSortUnstable_VecU8AndUsize(self: Lasting<[Pinned<Buf>, usize][]>): void {
  sortSliceUnstableBy<[Pinned<Buf>, usize]>(self, (a, b) => {
    const buffer = a[0];
    const buffer2 = b[0];
    const x = a[1];
    const x2 = b[1];
    return orderOfBytes(buffer.bytes(), buffer2.bytes()) || orderOf(x, x2);
  });
}

export function sharedSortUnstable_VecU8AndVecU8(self: Lasting<[Pinned<Buf>, Pinned<Buf>][]>): void {
  sortSliceUnstableBy<[Pinned<Buf>, Pinned<Buf>]>(self, (a, b) => {
    const buffer = a[0];
    const buffer2 = b[0];
    const buffer3 = a[1];
    const buffer4 = b[1];
    return orderOfBytes(buffer.bytes(), buffer2.bytes()) || orderOfBytes(buffer3.bytes(), buffer4.bytes());
  });
}

export function sharedSortUnstable_VecU8AndVecU8AndFoundEntryPoint(
  self: Lasting<[Pinned<Buf>, Pinned<Buf>, Pinned<FoundEntryPoint>][]>,
): void {
  sortSliceUnstableBy<[Pinned<Buf>, Pinned<Buf>, Pinned<FoundEntryPoint>]>(self, (a, b) => {
    const buffer = a[0];
    const buffer2 = b[0];
    const buffer3 = a[1];
    const buffer4 = b[1];
    return orderOfBytes(buffer.bytes(), buffer2.bytes()) || orderOfBytes(buffer3.bytes(), buffer4.bytes()) || a[2].cmp(b[2]);
  });
}

export function sharedSortUnstable_VecU8s(self: Lasting<Pinned<Vec<Bytes>>[]>): void {
  sortSliceUnstableBy<Pinned<Vec<Bytes>>>(self, (a, b) => {
    return orderOfAll<Bytes>(a.all(), b.all(), (x, y) => orderOfBytes(x, y));
  });
}

export function sharedSortUnstableBy<T>(self: Lasting<T[]>, compare: (a: T, b: T) => int): void {
  "use inline";
  sortSliceUnstableBy<T>(self, compare);
}

export function sharedSortUnstableByKey<T, K_>(self: Lasting<T[]>, key: (a: T) => K_, cmp: (self: K_, other: K_) => int): void {
  sortSliceUnstableBy<T>(self, (a, b) => cmp(key(a), key(b)));
}

export function sharedSortUnstableByKey_UsizeOptionRecordsPositionFn(self: Lasting<usize[]>, key: (a: usize) => Position | null): void {
  sortSliceUnstableBy3(self, (a, b) => optionRecordsPositionCmp(key(a), key(b)));
}

export function fxHash<T>(value: T, hash: (self: T, other: Pinned<FxHasher>) => void): u64 {
  "use inline";
  const h = pinned(FxHasher.default());
  hash(value, h);
  return h.finish();
}

/**
 * True if `list` has `entry`. Whoever gets `false` adds `entry` to `list`. `listed` starts empty, belongs to `list`, and
 * answers once the list has more than a few entries.
 */
export function isListed<T extends number, U extends { hashOne(self: T): u64; eq(self: SemaAtom, other: SemaAtom): boolean }>(
  list: Lasting<T[]>,
  listed: Pinned<HashSet<T, U>>,
  entry: T,
): boolean {
  "use inline";
  if (list.length < 16) return list.includes(entry);
  if (listed.all.length === 0) {
    for (const value of list) listed.insert(value);
  }
  return !listed.insert(entry);
}

/**
 * True if `list` has `entry`. Whoever gets `false` adds `entry` to `list`. `listed` starts empty, belongs to `list`, and
 * answers once the list has more than a few entries.
 */
export function isListed_Sym(list: Lasting<Sym[]>, listed: Pinned<HashSet<Sym, typeof OfSym>>, entry: Sym): boolean {
  "use inline";
  if (list.length < 16) return list.some(other => other.equals(entry));
  if (listed.all.length === 0) {
    for (const value of list) listed.insert(value);
  }
  return !listed.insert(entry);
}

/** Numbers each key that occurs more than once: 0, 1, .. in order of first occurrence. */
export function numberRepeated(keys: Lasting<SemaAtom[]>): HashMap<SemaAtom, usize, typeof OfU32> {
  const numbers = pinned(HashMap.default2<SemaAtom, usize, typeof OfU32>(OfU32));
  // Fast path: nearly always, every key occurs once.
  let holds = keys.length <= 32;
  if (holds) {
    const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([1, keys.length]);
    const from = ref.value[0];
    const end = ref.value[1];
    holds = allFrom(from, end, i => {
      const key = keys[i];
      return !subarray(keys, 0, i).includes(key);
    });
  }
  if (holds) return numbers.moved();
  const times = pinned(HashMap.default2<SemaAtom, usize, typeof OfU32>(OfU32));
  for (const key of keys) {
    const x = times.findOrInsert(key, 0);
    times.rows.values.room[x] = times.rows.values.room[x] + 1;
  }
  for (const key of keys) {
    if (times.rows.values.room[times.find(key)!] > 1) {
      const next = numbers.rows.keys.length;
      numbers.findOrInsert(key, next);
    }
  }
  return numbers.moved();
}

/** Iterates over the positions of the set bits in a word, lowest first. */
export class BitsOfWord implements Value {
  constructor(public value: u64) {}

  next(this: Pinned<BitsOfWord>): usize | null {
    "use inline";
    if (this.value === 0n) return null;
    const bit = ctz64(this.value);
    this.value &= wrapU64(this.value - 1n);
    return bit;
  }
}

/** Returns an empty set for a list of `len` items. */
export function newPositionSet(len: usize): Vec<u64> {
  "use inline";
  return vecOf<u64>(filled(divCeil(len, 64), 0n));
}

/** Resets the set to `new(len)` and reuses the allocation. */
export function positionSetReset(self: Pinned<Vec<u64>>, len: usize): void {
  "use inline";
  self.length = 0;
  self.resize(divCeil(len, 64), 0n);
}

export function positionSetInsert(self: Pinned<Vec<u64>>, position: usize): void {
  "use inline";
  const words = self.all();
  words[Math.trunc(position / 64)] |= wrapU64(1n << u64(position % 64));
}

export function positionSetContains(self: Pinned<Vec<u64>>, position: usize): boolean {
  "use inline";
  const words = self.all();
  return ((words[Math.trunc(position / 64)] >> u64(position % 64)) & 1n) !== 0n;
}

/** A list that is either borrowed from permanent storage or was built for the caller. */
export const enum ListKind {
  Permanent,
  Own,
  Shared,
  One,
}
export type List<T> =
  | { readonly kind: ListKind.Permanent; readonly value: Lasting<T[]> }
  | { readonly kind: ListKind.Own; readonly value: Lasting<T[]> }
  | { readonly kind: ListKind.Shared; readonly value: Lasting<T[]> }
  | { readonly kind: ListKind.One; readonly value: T };

export function listDeref<T>(self: List<T>): Lasting<T[]> {
  "use inline";
  return self.kind === ListKind.One ? [self.value] : self.value;
}

export function listIntoVec<T>(self: List<T>): Vec<T> {
  "use inline";
  return self.kind === ListKind.Own ? vecOf<T>(self.value) : vecCopied<T>(listDeref<T>(self));
}

export function listDefault<T>(): List<T> {
  return { kind: ListKind.Permanent, value: [] };
}

export function listEq(self: List<TypeId>, other: List<TypeId>): boolean {
  return isSameList<u32>(listDeref(self), listDeref(other), (x, y) => x === y);
}

export class ListIter<T> implements Value {
  constructor(
    readonly list: List<T>,
    public next: usize,
  ) {}

  iteratorNext(this: Pinned<ListIter<T>>): T | null {
    const all = listDeref<T>(this.list);
    const at = this.next;
    const item = at < all.length ? all[at] : null;
    this.next++;
    return item;
  }
}

export function listIntoIter<T>(self: List<T>): ListIter<T> {
  return new ListIter<T>(self, 0);
}

/**
 * Mixes a hash so that all of its bits are well distributed. The top bits select the shard, and the
 * low half is the tag, which determines the slot in the table.
 */
function spread(hash: u64): u64 {
  "use inline";
  return wrapU64((hash ^ (hash >> 32n)) * 0x9e3779b97f4a7c15n);
}

/**
 * Returns the slot value for entry `index` with hash `spread` in an open-addressed table: the
 * hash's tag in the upper 32 bits and `index + 1` in the lower 32. A free slot is 0.
 */
export function slotValue(spread: u64, index: u32): u64 {
  "use inline";
  return wrapU64(u64(int(spread & 0xffffffffn)) << 32n) | u64((index + 1) >>> 0);
}

/**
 * Searches `slots`, whose length is a power of two. Returns the index of the entry that `isMatch` accepts among those
 * with hash `spread`. If there isn't one, returns the free slot that ended the search, which is where that entry would
 * be inserted.
 */
function search(slots: Lasting<u64[]>, spread: u64, isMatch: (index: u32) => boolean): u32 | ThrownUsize {
  "use inline";
  const tag = int(spread & 0xffffffffn);
  const mask = (slots.length - 1) >>> 0;
  for (let at = (tag & mask) >>> 0; ; at = ((at + 1) & mask) >>> 0) {
    const packed = Ordered.load(slots, at);
    if (packed === 0n) return new ThrownUsize(at);
    if (int(packed >> 32n) === tag && isMatch((int(packed & 0xffffffffn) - 1) >>> 0)) return (int(packed & 0xffffffffn) - 1) >>> 0;
  }
}

function find(slots: Lasting<u64[]>, spread: u64, isMatch: (index: u32) => boolean): u32 | null {
  "use inline";
  catchUp();
  if (slots.length === 0) return null;
  const found = search(slots, spread, isMatch);
  return found instanceof ThrownUsize ? null : found;
}

/** True if `len` entries are too many for `slots` slots. The maximum load factor is 3/4. */
export function isTooFull(len: usize, slots: usize): boolean {
  "use inline";
  return len * 4 > slots * 3;
}

/** Returns the new slot count when a table of `old` slots grows to store `len` entries. */
export function slotsFor(len: usize, old: usize, least: usize): usize {
  "use inline";
  return Math.max(nextPowerOfTwo(divCeil(len * 4, 3)), old * 2, least);
}

/** The entry must not be in the table yet. */
function put(slots: Lasting<u64[]>, packed: u64): void {
  "use inline";
  const mask = (slots.length - 1) >>> 0;
  let at = (int(packed >> 32n) & mask) >>> 0;
  while (slots[at] !== 0n) at = ((at + 1) & mask) >>> 0;
  Relaxed.store(slots, at, packed);
}

/** A slot's position depends only on its value, so growing a table doesn't read the entries it indexes. */
function grown(old: Lasting<u64[]>, len: usize, least: usize): Lasting<u64[]> {
  "use cold";
  const bigger = filled<u64>(slotsFor(len, old.length, least), 0n);
  for (const packed of old) if (packed !== 0n) put(bigger, packed);
  return bigger;
}

function rowOfLocks<T>(count: usize, value: T): Lasting<GuardedBy2<T>[]> {
  const all = pinned(roomyRecords<GuardedBy2<T>>(count));
  for (let i = 0; i < count; i++) all.push(new GuardedBy2<T>(value, Mutex.new().moved()));
  return all.all();
}

const SHARDS = 256;

/**
 * A grow-only open-addressed table that threads share. See `slotValue` for the slot format. The table is split into
 * shards. Only an insert locks, and it locks only its own shard. When a shard's slots fill up, a bigger array replaces
 * them. Shards grow independently, so a resize moves only one shard, and that's the most an insert may have to wait for.
 *
 * A lookup loads the address and length of its shard's slots, then the slot itself. Those of all shards are adjacent
 * and separate from the locks, so having many shards doesn't slow a lookup down.
 */
export class GrowingSlots {
  private readonly slots: Inline<Lasting<Lasting<u64[]>[]>, 256> = new Array<Lasting<u64[]>>(SHARDS).fill([]);
  /** Entry count of each shard. Inserting into a shard requires its lock. */
  private readonly lens: Lasting<GuardedBy2<usize>[]> = rowOfLocks<usize>(SHARDS, 0);

  find(spread: u64, isMatch: (index: u32) => boolean): u32 | null {
    "use inline";
    return find(this.slots[int(spread >> 56n)], spread, isMatch);
  }

  /**
   * Calls `read` with every shard locked, so no thread can insert while it runs. This can't deadlock, because the
   * locks are acquired in shard order, and no other code waits for a second shard lock while holding one.
   */
  withAllLocked(read: () => u32): u32 {
    for (const len of this.lens) len.lock();
    try {
      return read();
    } finally {
      for (const len of this.lens) len.drop();
    }
  }

  /**
   * Returns the entry that `isMatch` accepts. If there isn't one, adds the entry that `make` creates and returns
   * it.
   */
  findOrAdd(spread: u64, isMatch: (index: u32) => boolean, make: () => u32): u32 {
    const shard = int(spread >> 56n);
    using len = this.lens[shard].lock();
    // Another thread may have inserted it first.
    const found = find(this.slots[shard], spread, isMatch);
    if (found !== null) return found;
    const index = make();
    const count = ++len.unsynchronizedValue;
    if (isTooFull(count, this.slots[shard].length)) this.slots[shard] = grown(this.slots[shard], count, 16);
    put(this.slots[shard], slotValue(spread, index));
    return index;
  }
}

/**
 * Selects one of the tables of a `WindowedSlots`.
 *
 * Ids are assigned in order, and most lookups of a key happen soon after the youngest id in the key was assigned. So
 * a key belongs to the window of that id, and `1 << IDS` consecutive ids share a window. The tables of the latest
 * windows are small, and they're next to each other in the directory, so a lookup usually hits the cache. With one
 * table for all keys, which is tens of megabytes, nearly every lookup is a cache miss and a page walk.
 */
export type UtilWindow = u32;

const WINDOW_IDS: u32 = 6;

/** Number of windows that `of_hash` spreads keys over. */
const WINDOW_HASHED: u32 = 64;

function newWindow(group: usize, index: u32): UtilWindow {
  return growingSeries(group, index) >>> 0;
}

/** Returns the window of the type `id`. */
export function windowOfType(id: u32): UtilWindow {
  return newWindow(0, id >>> WINDOW_IDS);
}

/** Returns the window of the mapper `id`. */
export function windowOfMapper(id: u32): UtilWindow {
  return newWindow(1, id >>> WINDOW_IDS);
}

/** Returns the window of the atom `id`. Atoms are numbered in order of first appearance. */
export function windowOfAtom(id: u32): UtilWindow {
  return newWindow(2, id >>> WINDOW_IDS);
}

/**
 * Returns the window of a key that has no id in it but belongs to declaration `index` of `file`. Most
 * declarations of a file are visited in order.
 */
export function windowOfFileIndex(file: u32, index: u32): UtilWindow {
  "use inline";
  return newWindow(3, (WINDOW_HASHED + (((file << 2) | ((index >>> 9) & 3)) >>> 0)) >>> 0);
}

/** Returns the window of any other key. */
export function windowOfHash<T>(key: T, hash: (self: T, other: Pinned<FxHasher>) => void): UtilWindow {
  return windowOfHashed(fxHash(key, hash));
}

/** Returns the window of any other key. */
export function windowOfHash_SigData(key: SigData): UtilWindow {
  "use inline";
  return windowOfHashed(fxHash(key, sigDataHash));
}

/** Returns `of_hash` for a key whose `fxHash` is `hash`. */
export function windowOfHashed(hash: u64): UtilWindow {
  "use inline";
  return newWindow(3, int(hash >> 32n) % WINDOW_HASHED);
}

/** Returns the hash that a `WindowedSlots` finds `value` by: the window in the upper half, the tag in the lower half. */
export function spreadInWindow<T>(value: T, window: (self: T) => UtilWindow, hash: (self: T, other: Pinned<FxHasher>) => void): u64 {
  return spreadOf(window(value), fxHash<T>(value, hash));
}

/** Returns the hash that a `WindowedSlots` finds `value` by: the window in the upper half, the tag in the lower half. */
export function spreadInWindow_SigData(value: SigData): u64 {
  "use inline";
  return spreadOf(sigDataWindow(value), fxHash(value, sigDataHash));
}

/** Returns `spreadInWindow` for a key whose window is `window` and whose `fxHash` is `hash`. */
export function spreadOf(window: UtilWindow, hash: u64): u64 {
  "use inline";
  return wrapU64(u64(window) << 32n) | (spread(hash) & 0xffffffffn);
}

/** Number of locks in a `WindowedSlots`. */
const WINDOW_LOCKS = 64;

/** A `GrowingSlots` with a shard for each `Window`. */
export class WindowedSlots {
  /** By the top bits of a window, then by the others. */
  private readonly groups: Inline<Lasting<Lasting<Lasting<u64[]>[]>[]>, 4> = new Array<Lasting<Lasting<u64[]>[]>>(4).fill([]);
  /** The entry count of each window. Only the holder of the window's lock writes it. */
  private readonly counts: Lasting<Pinned<Cells<u32>>[]> = [Cells.new<u32>(), Cells.new<u32>(), Cells.new<u32>(), Cells.new<u32>()];
  private readonly lockOfGroups: Inline<Pinned<Mutex>> = Mutex.new().moved();
  /** Inserting into a window requires its lock. Neighboring windows have different locks. */
  private readonly locks: Lasting<GuardedBy2<true>[]> = rowOfLocks<true>(WINDOW_LOCKS, true);

  private slotsOf(window: UtilWindow): Lasting<u64[]> {
    "use inline";
    const group = this.groups[(window >>> 28) & 3];
    const at = window & 0xfffffff;
    return at < group.length ? group[at] : [];
  }

  find(spread: u64, isMatch: (index: u32) => boolean): u32 | null {
    "use inline";
    return find(this.slotsOf(int(spread >> 32n)), spread, isMatch);
  }

  /**
   * Returns the entry that `isMatch` accepts. If there isn't one, adds the entry that `make` creates and returns
   * it.
   */
  findOrAdd(spread: u64, isMatch: (index: u32) => boolean, make: () => u32): u32 {
    const window = int(spread >> 32n);
    using held = this.locks[window % WINDOW_LOCKS].lock();
    const slots = this.slotsOf(window);
    // Another thread may have inserted it first.
    let free: usize = 0;
    if (slots.length !== 0) {
      const found = search(slots, spread, isMatch);
      if (!(found instanceof ThrownUsize)) return found;
      free = found.error;
    }
    const index = make();
    const count = ++this.counts[(window >>> 28) & 3].runOrNew(window & 0xfffffff, 0).cells[window & 63];
    if (isTooFull(count, slots.length)) put(this.grow(window, slots, count), slotValue(spread, index));
    else Relaxed.store(slots, free, slotValue(spread, index));
    return index;
  }

  private grow(window: UtilWindow, old: Lasting<u64[]>, count: u32): Lasting<u64[]> {
    "use cold";
    const bigger = grown(old, count, 32);
    const group = (window >>> 28) & 3;
    const at = window & 0xfffffff;
    const alone = this.lockOfGroups.lockGuard();
    try {
      if (at >= this.groups[group].length) {
        const all = filled<Lasting<u64[]>>(2 * at + 4, []);
        copyOver(all, 0, this.groups[group]);
        this.groups[group] = all;
      }
      this.groups[group][at] = bigger;
    } finally {
      mutexGuardDrop(alone);
    }
    return bigger;
  }
}

export function spreadHash<T>(value: T, hash: (self: T, other: Pinned<FxHasher>) => void): u64 {
  "use inline";
  return spread(fxHash<T>(value, hash));
}

/**
 * Number of lists that a map splits its entries into, by the top bits of their hashes. Every insert writes to
 * its list's length, so several lists spread out that contention. Every lookup reads its list's header, so the count
 * is small.
 */
const LISTS = 8;

function newLists<T, BITS extends Exact<number>>(bits: BITS): Lasting<AppendVec<T, BITS>[]> {
  const all = pinned(roomyRecords<AppendVec<T, BITS>>(LISTS));
  for (let i = 0; i < LISTS; i++) all.push(AppendVec.new<T, BITS>(bits));
  return all.all();
}

/**
 * A concurrent memo table. Two threads may compute the same entry, but they compute the same value.
 * A lookup is lock-free and doesn't write to shared memory. An insert locks one of the shards.
 */
export class ShardedMap<K, V, OfK extends { hashOne(key: K): u64; eq(key: K, other: K): boolean }> {
  /** Maps a hash to an entry's index in its list. */
  private readonly slots: GrowingSlots = new GrowingSlots();
  private readonly lists: Lasting<AppendVec<[K, V], 8>[]> = newLists<[K, V], 8>(8);

  constructor(private readonly ofK: OfK) {}

  static new<K, V, OfK extends { hashOne(key: K): u64; eq(key: K, other: K): boolean }>(ofK: OfK): ShardedMap<K, V, OfK> {
    return new ShardedMap<K, V, OfK>(ofK);
  }

  lookUp(key: K): V | undefined {
    const mixed = spread(this.ofK.hashOne(key));
    const list = this.lists[int(mixed >> 61n)];
    const index = this.slots.find(mixed, i => this.ofK.eq(list.get(i)[0], key));
    return index !== null ? list.get(index)[1] : undefined;
  }

  /** `lookUp` where no value is null. */
  get(key: K): V | null {
    "use inline";
    return this.lookUp(key) ?? null;
  }

  /** Inserts `value` unless `key` already has a value. Returns the stored value. */
  insert(key: K, value: V): V {
    const mixed = spread(this.ofK.hashOne(key));
    const list = this.lists[int(mixed >> 61n)];
    const index = this.slots.findOrAdd(
      mixed,
      i => this.ofK.eq(list.get(i)[0], key),
      () => list.push([key, value]),
    );
    return list.get(index)[1];
  }

  /** For a set. Returns true if `key` was inserted. */
  add(this: ShardedMap<K, true, OfK>, key: K): boolean {
    const mixed = spread(this.ofK.hashOne(key));
    const list = this.lists[int(mixed >> 61n)];
    if (this.slots.find(mixed, i => this.ofK.eq(list.get(i)[0], key)) !== null) return false;
    let isAdded: boolean = false;
    this.slots.findOrAdd(
      mixed,
      i => this.ofK.eq(list.get(i)[0], key),
      () => {
        isAdded = true;
        return list.push([key, true]);
      },
    );
    return isAdded;
  }

  has(key: K): boolean {
    return this.lookUp(key) !== undefined;
  }
}

/** A `ShardedMap` that keeps copies of its keys. */
export class ShardedMapOfBytes<V> {
  private readonly slots: GrowingSlots = new GrowingSlots();
  private readonly lists: Lasting<AppendVec<[Bytes, V], 6>[]> = newLists<[Bytes, V], 6>(6);

  static new<V>(): ShardedMapOfBytes<V> {
    return new ShardedMapOfBytes<V>();
  }

  lookUp(key: Bytes): V | undefined {
    const mixed = spreadHash(key, boxU8sHash);
    const list = this.lists[int(mixed >> 61n)];
    const index = this.slots.find(mixed, i => isSame(list.get(i)[0], key));
    return index !== null ? list.get(index)[1] : undefined;
  }

  /** `lookUp` where no value is null. */
  get(key: Bytes): V | null {
    "use inline";
    return this.lookUp(key) ?? null;
  }

  /** Inserts `value` unless `key` already has a value. Returns the stored value. */
  insert(key: Bytes, value: V): V {
    const mixed = spreadHash(key, boxU8sHash);
    const list = this.lists[int(mixed >> 61n)];
    const index = this.slots.findOrAdd(
      mixed,
      i => isSame(list.get(i)[0], key),
      () => list.push([keptInStrip(key), value]),
    );
    return list.get(index)[1];
  }
}

/** A `ShardedMap` backed by a `WindowedSlots`. Every `spread` argument is `spreadInWindow(key)`. */
export class WindowedMap<K, V, OfK extends { eq(key: K, other: K): boolean; clone(key: K): K }> {
  /** Maps a hash to an entry's index in its list. */
  private readonly slots: WindowedSlots = new WindowedSlots();
  private readonly lists: Lasting<AppendVec<[K, V]>[]> = newLists<[K, V], 10>(10);

  constructor(private readonly ofK: OfK) {}

  /** Selects the list by the tag, because keys inserted around the same time have the same window. */
  private list(spread: u64): Pinned<AppendVec<[K, V]>> {
    "use inline";
    return this.lists[int((spread >> 29n) & 7n)];
  }

  lookUp(spread: u64, key: K): V | undefined {
    const list = this.list(spread);
    const index = this.slots.find(spread, i => this.ofK.eq(list.get(i)[0], key));
    return index !== null ? list.get(index)[1] : undefined;
  }

  /** Inserts `value` unless `key` already has a value. Returns true if `value` was inserted. */
  addIfAbsent(spread: u64, key: K, value: V): boolean {
    const list = this.list(spread);
    let isAdded: boolean = false;
    this.slots.findOrAdd(
      spread,
      i => this.ofK.eq(list.get(i)[0], key),
      () => {
        isAdded = true;
        return list.push([this.ofK.clone(key), value]);
      },
    );
    return isAdded;
  }

  /**
   * The first half of `addIfAbsent`, which takes no lock. Puts the pair where `addPushedIfAbsent` finds it, and
   * returns its index. No lookup finds it yet. A pair that's never added stays allocated, and nothing refers to it.
   */
  push(spread: u64, key: K, value: V): u32 {
    return this.list(spread).push([this.ofK.clone(key), value]);
  }

  /**
   * Inserts the pair at `index`, which `push` returned for `spread`, unless its key already has a value. Returns true
   * if it was inserted.
   */
  addPushedIfAbsent(spread: u64, index: u32): boolean {
    const list = this.list(spread);
    const key = list.get(index)[0];
    let isAdded: boolean = false;
    this.slots.findOrAdd(
      spread,
      i => this.ofK.eq(list.get(i)[0], key),
      () => {
        isAdded = true;
        return index;
      },
    );
    return isAdded;
  }
}

export function sharedSortUnstable_SemaNodeNodeAndSemaNodeNodeAndSymbolId(self: Lasting<[Node, Node, SymbolId][]>): void {
  sortSliceUnstableBy<[Node, Node, SymbolId]>(self, (a, b): int => {
    return u32Cmp(a[0], b[0]) || u32Cmp(a[1], b[1]) || u32Cmp(a[2], b[2]);
  });
}
