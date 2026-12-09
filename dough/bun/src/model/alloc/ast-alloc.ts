"use on demand";
import { type ListLike, Vec, pinned, vecOf } from "../../../rust/vec.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Decl, Property } from "../../ast/g.ts";
import type { PlaceOrSpread } from "../../react-compiler/hir/index.ts";

export function vecFromIter<T, I extends ListLike<T>>(iter: I): Vec<T> {
  return vecOf<T>(iter.all());
}

export function vecFromIter2<U extends { copy(): U }>(iter: Pinned<Vec<Pinned<U>>>): Vec<Pinned<U>> {
  const all = iter.all();
  const vec = pinned(new Vec<Pinned<U>>());
  vec.reserve(all.length);
  for (const item of all) vec.push(item.copy());
  return vec.moved();
}

export function vecFromIter_DeclDecls1(iter: [Pinned<Decl>]): Vec<Pinned<Decl>> {
  const all: Lasting<Pinned<Decl>[]> = [iter[0].copy()];
  const vec = pinned(new Vec<Pinned<Decl>>());
  vec.reserve(1);
  for (const item of all) vec.push(item.copy());
  return vec.moved();
}

export function vecFromIter_ExprExprs1(iter: [Expr]): Vec<Expr> {
  "use inline";
  const all: Lasting<Expr[]> = [iter[0]];
  return vecOf<Expr>(all);
}

export function vecFromIter_ExprExprs2(iter: [Expr, Expr]): Vec<Expr> {
  "use inline";
  const all: Lasting<Expr[]> = [iter[0], iter[1]];
  return vecOf<Expr>(all);
}

export function vecFromIter_GPropertyBoxGPropertys(iter: Lasting<Pinned<Property>[]>): Vec<Pinned<Property>> {
  return vecOf<Pinned<Property>>(iter.slice());
}

export function vecFromIter_GPropertyGPropertys2(iter: [Pinned<Property>, Pinned<Property>]): Vec<Pinned<Property>> {
  const all: Lasting<Pinned<Property>[]> = [iter[0].copy(), iter[1].copy()];
  const vec = pinned(new Vec<Pinned<Property>>());
  vec.reserve(2);
  for (const item of all) vec.push(item.copy());
  return vec.moved();
}

export function vecFromIter_GPropertyGPropertys3(iter: [Pinned<Property>, Pinned<Property>, Pinned<Property>]): Vec<Pinned<Property>> {
  const all: Lasting<Pinned<Property>[]> = [iter[0].copy(), iter[1].copy(), iter[2].copy()];
  const vec = pinned(new Vec<Pinned<Property>>());
  vec.reserve(3);
  for (const item of all) vec.push(item.copy());
  return vec.moved();
}

export function vecFromIter_PlaceOrSpreadVecPlaceOrSpreadAstAlloc(iter: Pinned<Vec<PlaceOrSpread>>): Vec<PlaceOrSpread> {
  "use inline";
  return vecOf<PlaceOrSpread>(iter.all().slice());
}
