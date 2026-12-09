"use on demand";
"use among threads";
import type { Reference } from "../../semantic/index.ts";

/**
 * typescript-eslint's `referenceContainsTypeQuery`, for `reference.identifier`: the reference is
 * the `a` in a type `typeof a` or `typeof a.b.c`.
 */
export function referenceContainsTypeQuery(reference: Reference): boolean {
  return reference.expr()?.isInTypeQuery() === true;
}
