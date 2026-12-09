"use on demand";
"use among threads";
import type { Expr } from "../../ast/expr.ts";
import { isThenableType } from "../tsutils.ts";
import type { Type } from "../ty.ts";
import { getConstraintInfo } from "./get-constraint-info.ts";
import { isTypeAnyType, isTypeUnknownType } from "./predicates.ts";

/** `Awaitable` */
export const enum Awaitable {
  Always,
  Never,
  May,
}

/**
 * `needsToBeAwaited(checker, node, type)`: `Always` for a thenable. `May` for `any`, `unknown`, a type parameter
 * without a constraint, and a type the checker gave up on.
 */
export function needsToBeAwaited(node: Expr, ty: Type): Awaitable {
  // An unconstrained type parameter is treated as `unknown`.
  const constraintType = getConstraintInfo(ty).constraintType;
  if (constraintType === null) return Awaitable.May;
  if (isTypeAnyType(constraintType) || isTypeUnknownType(constraintType) || constraintType.isUnresolved()) return Awaitable.May;
  if (isThenableType(node, constraintType)) return Awaitable.Always;
  return Awaitable.Never;
}
