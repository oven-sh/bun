"use on demand";
"use among threads";
import type { Bytes } from "../../rust/bytes.ts";
import { type ListLike, Vec, pinned, vecOf } from "../../rust/vec.ts";
import { subarray } from "dough";
import { type AstRef, refEq, refHash } from "../ast/index.ts";
import {
  ArrayHashMap,
  type AutoContext,
  arrayHashMapStrNonLocalImportSpecifierAutoContextAstAllocDefault_Default,
  arrayHashMapStrTypeConfigAutoContextAstAllocDefault_Default,
  autoContextEql_AstRef,
  autoContextEql_DiagnosticsSourceLocation,
  autoContextEql_Str,
  autoContextHash_AstRef,
  autoContextHash_DiagnosticsSourceLocation,
  autoContextHash_Str,
  mapEntryOrInsertWith,
} from "../collections/array-hash-map.ts";
import { boxU8sEqPartialEq, boxU8sHash, charNe, strEqPartialEq, strHash } from "../common/answers.ts";
import { ownClone } from "../common/traits.ts";
import type { FxHasher } from "../model/rustc-hash.ts";
import type { CompilerErrorDetail, SourceLocation } from "./diagnostics/index.ts";
import { IdMap, idMapBlockIdUnitAstAllocDefault_Default, idMapEntriesInsert_BlockIdUnit } from "./hir/id-map.ts";
import type { BasicBlock, BlockId, IdentifierId, ScopeId, VariableBinding } from "./hir/index.ts";
import type { TypeConfig } from "./hir/type-config.ts";
import type { NonLocalImportSpecifier } from "./imports.ts";

function entriesIntoEntries<T extends Entries>(self: T) {
  "use inline";
  if (self instanceof ArrayHashMap) return arrayHashMapIntoEntries(self);
  return self.entriesIntoEntries();
}

type Entries =
  ArrayHashMap<AstRef, SourceLocation | null> | ArrayHashMap<SourceLocation, CompilerErrorDetail> | IdMap<BlockId, Pinned<BasicBlock>>;

/**
 * A Union-Find data structure for grouping items into disjoint sets.
 *
 * Corresponds to TS `DisjointSet<T>` in `src/Utils/DisjointSet.ts`.
 * Uses `IdMap` to preserve insertion order (matching TS `Map` behavior).
 */
export class DisjointSet<K extends number> implements Value {
  constructor(readonly entries: Inline<Pinned<IdMap<K, K>>>) {}

  moved(): DisjointSet<K> {
    return new DisjointSet<K>(this.entries.moved());
  }

  static new(): DisjointSet<u32> {
    return new DisjointSet<u32>(IdMap.new());
  }

  /**
   * Updates the graph to reflect that the given items form a set,
   * linking any previous sets that the items were part of into a single set.
   *
   * Corresponds to TS `union(items: Array<T>): void`.
   */
  union(this: Pinned<DisjointSet<u32>>, items: Lasting<u32[]>): void {
    if (items.length === 0) return;
    const root = this.find(items[0]);
    for (let i = 1; i < items.length; i++) {
      const itemRoot = this.find(items[i]);
      if (charNe(itemRoot, root)) this.entries.insert(itemRoot, root);
    }
  }

  /**
   * Find the root of the set containing `item`, with path compression.
   * If `item` is not in the set, it is inserted as its own root.
   *
   * Note: callers that need null/None semantics for missing items should
   * use `findOpt()` instead.
   */
  find(this: Pinned<DisjointSet<u32>>, item: u32): u32 {
    let root: u32 = item;
    let childOfRoot: u32 = item;
    for (;;) {
      const parent = this.entries.get(root);
      if (parent !== null && charNe(parent, root)) {
        childOfRoot = root;
        root = parent;
      } else {
        if (parent !== null) break;
        this.entries.insert(root, root);
        break;
      }
    }
    let current: u32 = item;
    while (charNe(current, childOfRoot)) {
      const parent = this.entries.insert(current, root);
      current = parent ?? childOfRoot;
    }
    return root;
  }

  /**
   * Find the root of the set containing `item`, returning `null` if the item
   * was never added to the set.
   *
   * Corresponds to TS `find(item: T): T | null`.
   */
  findOpt(this: Pinned<DisjointSet<ScopeId>>, scopeId: ScopeId): ScopeId | null {
    "use inline";
    if (!this.entries.containsKey(scopeId)) return null;
    return this.find(scopeId);
  }

  /**
   * Calls the provided callback once for each item in the disjoint set,
   * passing the item and the group root to which it belongs.
   *
   * Corresponds to TS `forEach(fn: (item: T, group: T) => void): void`.
   */
  forEach(this: Pinned<DisjointSet<u32>>, f: (a: u32, b: u32) => void): void {
    const keys = pinned(vecOf<u32>(this.entries.index.keys.all().slice()));
    for (const key of keys.all()) {
      const group = this.find(key);
      f(key, group);
    }
  }
}

export function arrayHashMapKeys<K, V>(self: Pinned<ArrayHashMap<K, V>>): Lasting<K[]> {
  return self.getKeys();
}

export function arrayHashMapValues<K, U>(self: Pinned<ArrayHashMap<K, U>>): Lasting<U[]> {
  return self.getValues<U, Vec<U>, U>();
}

function arrayHashMapIntoEntries<K, V>(self: Pinned<ArrayHashMap<K, V>>): [Pinned<Vec<K>>, Pinned<Vec<V>>] {
  return self.intoEntries();
}

function arrayHashMapPosition<K, V>(
  self: Pinned<ArrayHashMap<K, V>>,
  key: K,
  hash: (astRef: K, state: Pinned<FxHasher>) => void,
  eq: (astRef: K, other: K) => boolean,
): usize | null {
  return self.getIndex(key, hash, eq);
}

export function arrayHashMapPosition_DiagnosticsSourceLocationCompilerErrorDetail(
  self: Pinned<ArrayHashMap<SourceLocation, CompilerErrorDetail>>,
  key: SourceLocation,
): usize | null {
  "use inline";
  return self.getIndex_2(key, autoContextHash_DiagnosticsSourceLocation, autoContextEql_DiagnosticsSourceLocation);
}

function arrayHashMapInsert<K, V>(
  self: Pinned<ArrayHashMap<K, V>>,
  key: K,
  value: V,
  hash: (autoContext: AutoContext, key: K) => u32,
  eql: (autoContext: AutoContext, a: K, b: K, bIndex: usize) => boolean,
): V | null {
  return self.insert(key, value, hash, eql);
}

export function arrayHashMapInsert_AstRefOptionDiagnosticsSourceLocation(
  self: Pinned<ArrayHashMap<AstRef, SourceLocation | null>>,
  key: AstRef,
  value: SourceLocation | null,
): SourceLocation | null | undefined {
  return self.insertRef(key, value);
}

function arrayHashMapInsert2<K>(
  arrayHashMap: Pinned<ArrayHashMap<K, true>>,
  key: K,
  value: true,
  hash: (self: K, other: Pinned<FxHasher>) => void,
  eq: (self: K, other: K) => boolean,
): true | null {
  return arrayHashMap.insert_2(key, true, hash, eq);
}

function arrayHashMapGetOrInsertWith<K, U>(
  self: Pinned<ArrayHashMap<K, Pinned<U>>>,
  key: K,
  make: () => Pinned<U>,
  hash: (autoContext: AutoContext, key: K) => u32,
  eql: (autoContext: AutoContext, a: K, b: K, bIndex: usize) => boolean,
): Pinned<U> {
  "use inline";
  return mapEntryOrInsertWith<K, Pinned<U>>(self.entry(key, hash, eql), make);
}

export function arrayHashMapReserve<K, V>(self: Pinned<ArrayHashMap<K, V>>, additional: usize): void {
  self.reserve(additional);
}

export function arrayHashMapDuplicate_AstRefOptionDiagnosticsSourceLocation(
  self: Pinned<ArrayHashMap<AstRef, SourceLocation | null>>,
): ArrayHashMap<AstRef, SourceLocation | null> {
  return self.clone_3();
}

export function arrayHashMapDuplicate(self: Pinned<ArrayHashMap<string, TypeConfig>>): ArrayHashMap<string, TypeConfig> {
  return self.clone_2();
}

export function newIndexMap<U extends { moved(): U }>(default2: () => Pinned<U>): U {
  return default2().moved();
}

export function indexMapLen<V extends W, U extends ListLike<V>, W>(self: Pinned<IdMap<BlockId, V, U>>): usize {
  return self.keys<V, U, W>().length;
}

export function indexMapIsEmpty(self: Pinned<ArrayHashMap<string, Pinned<ArrayHashMap<string, NonLocalImportSpecifier>>>>): boolean {
  return arrayHashMapKeys(self).length === 0;
}

export function indexMapRetain<V, U extends ListLike<V>>(
  self: Pinned<IdMap<BlockId, V, U>>,
  f: (a: BlockId, b: V) => boolean,
  retain: (idMap: Pinned<IdMap<BlockId, V, U>>, keep: (a: BlockId, b: V) => boolean) => void,
): void {
  retain(self, f);
}

export function indexMapGet<K, V, U>(
  self: Pinned<U>,
  key: K,
  position: (arrayHashMap: Pinned<U>, key: K) => usize | null,
  values: (arrayHashMap: Pinned<U>) => Lasting<V[]>,
): V | null {
  "use inline";
  const keyPosition = position(self, key);
  return keyPosition !== null ? values(self)[keyPosition] : null;
}

export function indexMapGet_DiagnosticsSourceLocationCompilerErrorDetail(
  self: Pinned<ArrayHashMap<SourceLocation, CompilerErrorDetail>>,
  key: SourceLocation,
): CompilerErrorDetail | null {
  const keyPosition = arrayHashMapPosition_DiagnosticsSourceLocationCompilerErrorDetail(self, key);
  return keyPosition !== null ? arrayHashMapValues(self)[keyPosition] : null;
}

export function indexMapGetMut(self: Pinned<IdMap<BlockId, Pinned<BasicBlock>>>, key: BlockId): Pinned<BasicBlock> | null {
  "use inline";
  const at = self.position(key);
  return at !== null ? self.valuesMut<Pinned<BasicBlock>, Vec<Pinned<BasicBlock>>, Pinned<BasicBlock>>()[at] : null;
}

export function indexMapContainsKey<K, U>(self: Pinned<U>, key: K, position: (idMap: Pinned<U>, k: K) => usize | null): boolean {
  return position(self, key) !== null;
}

export function indexMapEntry<K, V, U>(self: Pinned<U>, key: K): Entry<K, V, U> {
  return new Entry<K, V, U>(self, key);
}

class Entry<K, V, U> implements Value {
  constructor(
    readonly map: Pinned<U>,
    readonly key: K,
  ) {}

  orInsertWith<K, W>(
    this: Entry<K, Pinned<W>, ArrayHashMap<K, Pinned<W>>>,
    f: () => Pinned<W>,
    hash: (autoContext: AutoContext, key: K) => u32,
    eql: (autoContext: AutoContext, a: K, b: K, bIndex: usize) => boolean,
  ): Pinned<W> {
    "use inline";
    return arrayHashMapGetOrInsertWith<K, W>(this.map, this.key, f, hash, eql);
  }

  orDefault(
    this: Entry<
      string,
      Pinned<ArrayHashMap<string, NonLocalImportSpecifier>>,
      ArrayHashMap<string, Pinned<ArrayHashMap<string, NonLocalImportSpecifier>>>
    >,
  ): Pinned<ArrayHashMap<string, NonLocalImportSpecifier>> {
    return this.orInsertWith(
      () => {
        return indexMapDefault<ArrayHashMap<string, NonLocalImportSpecifier>>(
          arrayHashMapStrNonLocalImportSpecifierAutoContextAstAllocDefault_Default,
        );
      },
      autoContextHash_Str,
      autoContextEql_Str,
    );
  }
}

export function indexMapDefault<U extends { moved(): U }>(default2: () => Pinned<U>): U {
  return newIndexMap<U>(default2);
}

export function indexMapExtend(self: Pinned<ArrayHashMap<string, TypeConfig>>, iter: [[string, TypeConfig]]): void {
  const additional = 0 + 1;
  arrayHashMapReserve(self, additional);
  for (const [k, v] of [iter[0]] as const) arrayHashMapInsert(self, k, v, autoContextHash_Str, autoContextEql_Str);
}

export function indexMapExtend_StrTypeConfigStrAndTypeConfigs10(
  self: Pinned<ArrayHashMap<string, TypeConfig>>,
  iter: Lasting<[string, TypeConfig][]>,
): void {
  "use inline";
  const additional = 0 + 10;
  arrayHashMapReserve(self, additional);
  for (const [k, v] of iter) arrayHashMapInsert(self, k, v, autoContextHash_Str, autoContextEql_Str);
}

export function indexMapExtend_StrTypeConfigStrAndTypeConfigs2(
  self: Pinned<ArrayHashMap<string, TypeConfig>>,
  iter: [[string, TypeConfig], [string, TypeConfig]],
): void {
  const additional = 0 + 2;
  arrayHashMapReserve(self, additional);
  for (const [k, v] of [iter[0], iter[1]] as const) arrayHashMapInsert(self, k, v, autoContextHash_Str, autoContextEql_Str);
}

export function indexMapExtend_StrTypeConfigStrAndTypeConfigs3(
  self: Pinned<ArrayHashMap<string, TypeConfig>>,
  iter: [[string, TypeConfig], [string, TypeConfig], [string, TypeConfig]],
): void {
  const additional = 0 + 3;
  arrayHashMapReserve(self, additional);
  for (const [k, v] of [iter[0], iter[1], iter[2]] as const) arrayHashMapInsert(self, k, v, autoContextHash_Str, autoContextEql_Str);
}

function indexMapFromIter<I>(
  iter: I,
  extend: (indexMap: Pinned<ArrayHashMap<string, TypeConfig>>, iter: I) => void,
): ArrayHashMap<string, TypeConfig> {
  const m = pinned(newIndexMap<ArrayHashMap<string, TypeConfig>>(arrayHashMapStrTypeConfigAutoContextAstAllocDefault_Default));
  extend(m, iter);
  return m.moved();
}

export function indexMapFrom<U>(
  arr: U,
  extend: (indexMap: Pinned<ArrayHashMap<string, TypeConfig>>, iter: U) => void,
): ArrayHashMap<string, TypeConfig> {
  return indexMapFromIter<U>(arr, extend);
}

export class IntoIter<K, V> implements Value {
  constructor(
    public keys: Lasting<K[]>,
    public values: Lasting<V[]>,
  ) {}

  next(this: Pinned<IntoIter<K, V>>): [K, V] | null {
    "use inline";
    const left = this.keys;
    if (left.length > 0) this.keys = subarray(left, 1);
    if (left.length === 0) return null;
    const x = left[0];
    const left2 = this.values;
    if (left2.length > 0) this.values = subarray(left2, 1);
    if (left2.length === 0) return null;
    return [x, left2[0]];
  }
}

export function indexMapIntoIter<K, V, U extends Entries>(self: Pinned<U>): IntoIter<K, V> {
  const [keys, values]: [Pinned<Vec<K>>, Pinned<Vec<V>>] = entriesIntoEntries(self);
  const all = keys.all();
  const valuesAll = values.all();
  const list = pinned(vecOf(all.slice()));
  const list2 = pinned(vecOf(valuesAll.slice()));
  return new IntoIter<K, V>(list.all(), list2.all());
}

export function newIndexSet<U extends { moved(): U }>(default2: () => Pinned<U>): U {
  return default2().moved();
}

export function indexSetLen(self: Pinned<IdMap<BlockId, true>>): usize {
  return self.keys<true, Vec<true>, true>().length;
}

export function indexSetIsEmpty(self: Pinned<IdMap<BlockId, true>>): boolean {
  return self.keys<true, Vec<true>, true>().length === 0;
}

export function indexSetClear(self: Pinned<IdMap<BlockId, true>>): void {
  self.clear();
}

/** Returns `true` if the value was newly inserted. */
export function indexSetInsert<K, U>(self: Pinned<U>, key: K, insert: (idMap: Pinned<U>, key: K, value: true) => true | null): boolean {
  "use inline";
  return insert(self, key, true) === null;
}

export function indexSetContains<K, U>(self: Pinned<U>, key: K, position: (idMap: Pinned<U>, k: K) => usize | null): boolean {
  return position(self, key) !== null;
}

export function indexSetShiftRemove(self: Pinned<IdMap<BlockId, true>>, key: BlockId): boolean {
  "use inline";
  return self.shiftRemoveBlockId(key) !== null;
}

export function indexSetDefault(): IdMap<u32, true> {
  "use inline";
  return newIndexSet<IdMap<u32, true>>(() => IdMap.default<u32, true, typeof IdMap>(IdMap, () => IdMap.default2()));
}

export function indexSetClone(self: Pinned<IdMap<BlockId, true>>): IdMap<BlockId, true> {
  return self.duplicate(ownClone);
}

function indexSetExtend(self: Pinned<IdMap<BlockId, true>>, iter: [BlockId]): void {
  const count = 0 + 1;
  self.reserve(count);
  for (const k of [iter[0]] as const) indexSetInsert<BlockId, IdMap<BlockId, true>>(self, k, idMapEntriesInsert_BlockIdUnit);
}

function indexSetFromIter(iter: [BlockId]): IdMap<BlockId, true> {
  const s: Pinned<IdMap<BlockId, true>> = newIndexSet<IdMap<BlockId, true>>(idMapBlockIdUnitAstAllocDefault_Default);
  indexSetExtend(s, iter);
  return s.moved();
}

export function indexSetFrom(arr: [BlockId]): IdMap<BlockId, true> {
  return indexSetFromIter(arr);
}

export function arrayHashMapEntriesInsert_StringUnit2(
  arrayHashMap: Pinned<ArrayHashMap<string, true>>,
  key: string,
  value: true,
): true | null {
  return arrayHashMapInsert2<string>(arrayHashMap, key, value, strHash, strEqPartialEq);
}

export function arrayHashMapEntriesInsert_AstRefVariableBinding2(
  arrayHashMap: Pinned<ArrayHashMap<AstRef, VariableBinding>>,
  key: AstRef,
  value: VariableBinding,
): VariableBinding | null {
  return arrayHashMapInsert<AstRef, VariableBinding>(arrayHashMap, key, value, autoContextHash_AstRef, autoContextEql_AstRef);
}

export function arrayHashMapPosition_StringUnit2(arrayHashMap: Pinned<ArrayHashMap<string, true>>, key: string): usize | null {
  return arrayHashMapPosition<string, true>(arrayHashMap, key, strHash, strEqPartialEq);
}

export function arrayHashMapEntriesInsert_DiagnosticsSourceLocationCompilerErrorDetail2(
  arrayHashMap: Pinned<ArrayHashMap<SourceLocation, CompilerErrorDetail>>,
  key: SourceLocation,
  value: CompilerErrorDetail,
): CompilerErrorDetail | null {
  return arrayHashMapInsert<SourceLocation, CompilerErrorDetail>(
    arrayHashMap,
    key,
    value,
    autoContextHash_DiagnosticsSourceLocation,
    autoContextEql_DiagnosticsSourceLocation,
  );
}

export function arrayHashMapPosition_StrIndexMapStrNonLocalImportSpecifier2(
  arrayHashMap: Pinned<ArrayHashMap<string, Pinned<ArrayHashMap<string, NonLocalImportSpecifier>>>>,
  key: string,
): usize | null {
  "use inline";
  return arrayHashMapPosition<string, Pinned<ArrayHashMap<string, NonLocalImportSpecifier>>>(arrayHashMap, key, strHash, strEqPartialEq);
}

export function arrayHashMapPosition_StrNonLocalImportSpecifier2(
  arrayHashMap: Pinned<ArrayHashMap<string, NonLocalImportSpecifier>>,
  key: string,
): usize | null {
  return arrayHashMapPosition<string, NonLocalImportSpecifier>(arrayHashMap, key, strHash, strEqPartialEq);
}

export function arrayHashMapEntriesInsert_StrNonLocalImportSpecifier2(
  arrayHashMap: Pinned<ArrayHashMap<string, NonLocalImportSpecifier>>,
  key: string,
  value: NonLocalImportSpecifier,
): NonLocalImportSpecifier | null {
  return arrayHashMapInsert<string, NonLocalImportSpecifier>(arrayHashMap, key, value, autoContextHash_Str, autoContextEql_Str);
}

export function arrayHashMapEntriesInsert_U8sUnit2(arrayHashMap: Pinned<ArrayHashMap<Bytes, true>>, key: Bytes, value: true): true | null {
  return arrayHashMapInsert2<Bytes>(arrayHashMap, key, value, boxU8sHash, boxU8sEqPartialEq);
}

export function arrayHashMapPosition_U8sUnit2(arrayHashMap: Pinned<ArrayHashMap<Bytes, true>>, key: Bytes): usize | null {
  return arrayHashMapPosition<Bytes, true>(arrayHashMap, key, boxU8sHash, boxU8sEqPartialEq);
}

export function arrayHashMapPosition_AstRefIdentifierId2(
  arrayHashMap: Pinned<ArrayHashMap<AstRef, IdentifierId>>,
  key: AstRef,
): usize | null {
  return arrayHashMapPosition<AstRef, IdentifierId>(arrayHashMap, key, refHash, refEq);
}

export function arrayHashMapEntriesInsert_AstRefIdentifierId2(
  arrayHashMap: Pinned<ArrayHashMap<AstRef, IdentifierId>>,
  key: AstRef,
  value: IdentifierId,
): IdentifierId | null {
  return arrayHashMapInsert<AstRef, IdentifierId>(arrayHashMap, key, value, autoContextHash_AstRef, autoContextEql_AstRef);
}

export function arrayHashMapPosition_AstRefVariableBinding2(
  arrayHashMap: Pinned<ArrayHashMap<AstRef, VariableBinding>>,
  key: AstRef,
): usize | null {
  return arrayHashMapPosition<AstRef, VariableBinding>(arrayHashMap, key, refHash, refEq);
}
