"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import type { Expr } from "../../ast/expr.ts";
import { IdSet } from "../id-set.ts";
import type { TsNode } from "../node.ts";
import { isThenableType_TsNode, isUnionOrIntersectionType, typeConstituents } from "../tsutils.ts";
import type { Type } from "../ty.ts";
import { hasRoomOnTheStack } from "./index.ts";
import { isTypeAnyArrayType, isTypeAnyType } from "./predicates.ts";

/** `AnyType` */
export const enum AnyType {
  /** `any` */
  Any,
  /** `Promise<any>` */
  PromiseAny,
  /** `any[]`, `readonly any[]` */
  AnyArray,
  Safe,
}

/** `discriminateAnyType(type, checker, program, tsNode)`: which kind of `any` the type is, if any. */
export function discriminateAnyType(ty: Type, tsNode: Expr): AnyType {
  return discriminateAnyTypeWorker(ty, tsNode.locate(ty.file), pinned(IdSet.new<Type>()));
}

function discriminateAnyTypeWorker(ty: Type, tsNode: TsNode, visited: Pinned<IdSet<Type>>): AnyType {
  if (!hasRoomOnTheStack() || !visited.insert(ty)) return AnyType.Safe;
  if (isTypeAnyType(ty)) return AnyType.Any;
  if (isTypeAnyArrayType(ty)) return AnyType.AnyArray;
  // tsgolint's `TypeRecurser` tests the leaves of nested unions and intersections.
  if (ty.file.language.isOxlint) {
    if (typeRecurser(ty, part => isPromiseAny(part, tsNode, visited))) return AnyType.PromiseAny;
  } else {
    const iterator = pinned(typeConstituents(ty).intoIter());
    let found: boolean = false;
    for (let part = iterator.next(); part !== null; part = iterator.next()) {
      if (isPromiseAny(part, tsNode, visited)) {
        found = true;
        break;
      }
    }
    if (found) return AnyType.PromiseAny;
  }
  return AnyType.Safe;
}

function isPromiseAny(part: Type, tsNode: TsNode, visited: Pinned<IdSet<Type>>): boolean {
  "use inline";
  if (!isThenableType_TsNode(tsNode, part)) return false;
  const awaitedType = part.getAwaitedType();
  return awaitedType !== null && discriminateAnyTypeWorker(awaitedType, tsNode, visited) === AnyType.Any;
}

/** `TypeRecurser(t, predicate)` from tsgolint's `utils.go`. */
function typeRecurser(ty: Type, predicate: (a: Type) => boolean): boolean {
  if (!isUnionOrIntersectionType(ty)) return predicate(ty);
  if (!hasRoomOnTheStack()) return false;
  const iterator = pinned(ty.types().intoIter());
  for (let subtype = iterator.next(); subtype !== null; subtype = iterator.next()) if (typeRecurser(subtype, predicate)) return true;
  return false;
}
