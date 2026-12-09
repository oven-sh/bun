"use on demand";
"use among threads";
import { Records } from "../../rust/records.ts";
import { Vec, pinned, reversePart } from "../../rust/vec.ts";
import { int, subarray, u64 } from "dough";
import { sortSliceUnstableByKey } from "../collections/index-sort.ts";
import { u32AndReverseU32CmpOrd2, u32Cmp } from "../common/answers.ts";
import type { Name } from "./ast/name.ts";
import { type FromFrom, astNodeNodeFrom } from "./ast/node.ts";
import type { Node, OfAstNodeNode } from "./ast/walk.ts";
import { Reference, nodeScope, referenceList, variables } from "./semantic/index.ts";
import type { ClassScope } from "./typescript/rules/prefer-readonly.ts";
import "../model/rustc-hash.ts";
import type { IntoIter as MapIntoIter, Iter as MapIter } from "../model/std/collections/hash/map.ts";
import { type Difference, type HashSet, IntoIter as SetIntoIter, Iter as SetIter } from "../model/std/collections/hash/set.ts";
import type { Decl } from "../sema/bind/index.ts";

/**
 * typescript-eslint's `isReferenceToGlobalFunction`. `node` is where `calleeName` is used: the
 * call, the type reference, the identifier.
 *
 * Like upstream, it checks the first reference to that name that's directly in `node`'s scope, in the order
 * typescript-eslint creates them. `true` if there's none, or if nothing in the file declares what it refers to, which
 * is also the case for a function's implicit `arguments`.
 */
export function isReferenceToGlobalFunction<U extends FromFrom>(calleeName: Name, node: U): boolean {
  const scope = nodeScope(astNodeNodeFrom(node));
  const inIt = referenceList(scope.file).inScopeAsVisited(scope.id);
  const all = referenceList(scope.file).all.all();
  const vec = pinned(new Vec<Reference>());
  for (const item of inIt) {
    const reference = new Reference(scope.file, all[item]);
    if (!reference.getName().eq2(calleeName)) continue;
    vec.push(reference);
  }
  let named = vec.all();
  const left = named;
  if (left.length > 0) named = subarray(left, 1);
  let answer: boolean | null;
  if (left.length > 0) {
    const it = left[0];
    const symbol2 = it.symbol();
    if (symbol2 !== null) {
      const file = symbol2.file;
      const variable = symbol2.variable();
      const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
      const file2 = symbol2.file;
      const variable2 = symbol2.variable();
      const decls2: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
      answer = decls2.length === 0;
    } else {
      answer = true;
    }
  } else {
    answer = null;
  }
  if (answer === null) return true;
  // Which one comes first only matters if they differ.
  let found: boolean = true;
  for (;;) {
    const left = named;
    if (left.length === 0) break;
    named = subarray(left, 1);
    const it = left[0];
    const symbol2 = it.symbol();
    let holds: boolean;
    if (symbol2 !== null) {
      const file = symbol2.file;
      const variable = symbol2.variable();
      const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
      const file2 = symbol2.file;
      const variable2 = symbol2.variable();
      const decls2: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
      holds = decls2.length === 0;
    } else {
      holds = true;
    }
    if (holds !== answer) {
      found = false;
      break;
    }
  }
  if (found) return answer;
  const inScopes = referenceList(scope.file).inScopes(scope.file, scope.id, scope.id);
  const list = referenceList(scope.file).all.all();
  let reference: Reference | null = null;
  for (const inScope of inScopes) {
    const reference2 = new Reference(scope.file, list[inScope]);
    if (reference2.getName().eq2(calleeName)) {
      reference = reference2;
      break;
    }
  }
  if (reference === null) return true;
  const symbol2 = reference.symbol();
  if (symbol2 !== null) {
    const file = symbol2.file;
    const variable = symbol2.variable();
    const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    const file2 = symbol2.file;
    const variable2 = symbol2.variable();
    const decls2: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
    return decls2.length === 0;
  }
  return true;
}

/**
 * Returns a hash table's items sorted by `key`, which must be unique. The table's own order depends on the machine, so
 * printed output must never follow it.
 */
export function collectSortedByKey_AstNodeNodeU32AndReverseU32DifferenceAstNodep0cbk9(
  table: Difference<Node, typeof OfAstNodeNode>,
  key: (a: Node) => [u32, u32],
): Vec<Node> {
  const all = pinned(new Vec<Node>());
  for (;;) {
    let found: Node | null = null as Node | null;
    for (;;) {
      const next = table.iter.next();
      if (next === null) break;
      if (!table.other.has(next)) {
        found = next;
        break;
      }
    }
    if (found === null) break;
    all.push(found);
  }
  sortSliceUnstableByKey<Node, [u32, u32]>(all.all(), key, u32AndReverseU32CmpOrd2);
  return all.moved();
}

/**
 * Returns a hash table's items sorted by `key`, which must be unique. The table's own order depends on the machine, so
 * printed output must never follow it.
 */
export function collectSortedByKey_AstNodeNodeU32AndReverseU32HashSetHashSetAst39hys0(
  table: Pinned<HashSet<Node, typeof OfAstNodeNode>>,
  key: (a: Node) => [u32, u32],
): Vec<Node> {
  const iterator: Pinned<SetIter<Node>> = new SetIter<Node>(table.all.all(), 0);
  const all = pinned(new Vec<Node>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) all.push(next);
  sortSliceUnstableByKey<Node, [u32, u32]>(all.all(), key, u32AndReverseU32CmpOrd2);
  return all.moved();
}

/**
 * Returns a hash table's items sorted by `key`, which must be unique. The table's own order depends on the machine, so
 * printed output must never follow it.
 */
export function collectSortedByKey4<T, K, U extends { hashOne(self: T): u64; eq(astNodeNode: T, other: T): boolean }>(
  table: Pinned<HashSet<T, U>>,
  key: (a: T) => K,
  cmp: (self: K, other: K) => int,
): Vec<T> {
  reversePart(table.all.room, 0, table.all.length);
  const iterator: Pinned<SetIntoIter<T>> = new SetIntoIter<T>(table.all.moved());
  const all = pinned(new Vec<T>());
  while (iterator.reversed.length > 0) {
    const next = iterator.reversed.pop();
    all.push(next);
  }
  sortSliceUnstableByKey<T, K>(all.all(), key, cmp);
  return all.moved();
}

/**
 * Returns a hash table's items sorted by `key`, which must be unique. The table's own order depends on the machine, so
 * printed output must never follow it.
 */
export function collectSortedByKey_ClassScopeU32VecClassScopeFn(
  table: Pinned<Records<ClassScope>>,
  key: (a: Pinned<ClassScope>) => u32,
): Vec<Pinned<ClassScope>> {
  const all = table.all();
  const vec = pinned(new Vec<Pinned<ClassScope>>());
  vec.reserve(all.length);
  for (const item of all) vec.push(item);
  sortSliceUnstableByKey(vec.all(), key, u32Cmp);
  return vec.moved();
}

/**
 * Returns a hash table's items sorted by `key`, which must be unique. The table's own order depends on the machine, so
 * printed output must never follow it.
 */
export function collectSortedByKey<K, U extends { iter(): MapIter<V, W, X> }, V, W, X extends W, Y = Vec<W>>(
  table: U,
  key: (a: [V, W]) => K,
  cmp: (self: K, other: K) => int,
): Vec<[V, W]> {
  const iterator: Pinned<MapIter<V, W, X>> = table.iter();
  const all = pinned(new Vec<[V, W]>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) all.push(next);
  sortSliceUnstableByKey<[V, W], K>(all.all(), key, cmp);
  return all.moved();
}

/**
 * Returns a hash table's items sorted by `key`, which must be unique. The table's own order depends on the machine, so
 * printed output must never follow it.
 */
export function collectSortedByKey3<T, K, U extends { intoIter(): MapIntoIter<V, W> }, V, W>(
  table: U,
  key: (a: T) => K,
  next: (hashMapIntoIter: Pinned<MapIntoIter<V, W>>) => T | null,
  cmp: (self: K, other: K) => int,
): Vec<T> {
  const iterator = pinned(table.intoIter());
  const all = pinned(new Vec<T>());
  for (let iteratorNext = next(iterator); iteratorNext !== null; iteratorNext = next(iterator)) all.push(iteratorNext);
  sortSliceUnstableByKey<T, K>(all.all(), key, cmp);
  return all.moved();
}

/**
 * Returns a hash table's items sorted by `key`, which must be unique. The table's own order depends on the machine, so
 * printed output must never follow it.
 */
export function collectSortedByKey2<T, K, U extends { next(): T | null }>(
  table: U,
  key: (a: T) => K,
  cmp: (self: K, other: K) => int,
): Vec<T> {
  const all = pinned(new Vec<T>());
  for (let next = table.next(); next !== null; next = table.next()) all.push(next);
  sortSliceUnstableByKey<T, K>(all.all(), key, cmp);
  return all.moved();
}
