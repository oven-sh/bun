"use on demand";
"use among threads";
import { TypeTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Reference } from "../../semantic/index.ts";

/**
 * typescript-eslint's `referenceContainsTypePredicate`, for `reference.identifier`: the reference
 * is the `x` in `x is T` or `asserts x`.
 */
export function referenceContainsTypePredicate(reference: Reference): boolean {
  // It refers to a value, and reads it.
  if (!(reference.expr() === null && !reference.isType() && !reference.isWrite())) return false;
  const node = reference.node();
  return node.kind === NodeKind.Type && node.value.tag() === TypeTag.Predicate;
}
