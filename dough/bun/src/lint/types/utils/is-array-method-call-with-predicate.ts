"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { isText } from "../../../../rust/bytes.ts";
import type { Expr } from "../../ast/expr.ts";
import { typesGetAccessedPropertyName } from "../index.ts";
import { intersectionConstituents, unionConstituents } from "../tsutils.ts";
import type { Type } from "../ty.ts";
import { getConstrainedTypeAtLocation } from "./index.ts";
import { isArrayMethodCallWithPredicate as memberAccessIsArrayMethodCallWithPredicate } from "../../utils/ts-utils/member-access.ts";

/** True if a constituent of the constrained type at `object` is an array or tuple type. */
function isArrayOrTupleTypeAtLocation(object: Expr): boolean {
  const iterator = pinned(unionConstituents(getConstrainedTypeAtLocation(object)).iter());
  let found: boolean = false;
  outer: for (let next: Type | null = iterator.next(); next !== null; next = iterator.next()) {
    const iterator2 = pinned(intersectionConstituents(next).intoIter());
    for (let t = iterator2.next(); t !== null; t = iterator2.next()) {
      if (t.isArrayType() || t.isTupleType()) {
        found = true;
        break outer;
      }
    }
  }
  return found;
}

/** tsgolint's `IsArrayMethodCallWithPredicate`: the callee's name comes from the checker's `getAccessedPropertyName`. */
function tsgolintIsArrayMethodCallWithPredicate(node: Expr): boolean {
  const call = node.asCall();
  if (call === null) return false;
  const callee = call.callee();
  // `(a?.filter)(f)`: the parentheses end the chain, so the call isn't part of it.
  if (callee.isChainRoot()) return false;
  const object = callee.object();
  if (object === null) return false;
  const accessedPropertyName = typesGetAccessedPropertyName(callee.file, callee);
  return (
    accessedPropertyName !== null &&
    (isText(accessedPropertyName, "every") ||
      isText(accessedPropertyName, "filter") ||
      isText(accessedPropertyName, "find") ||
      isText(accessedPropertyName, "findIndex") ||
      isText(accessedPropertyName, "findLast") ||
      isText(accessedPropertyName, "findLastIndex") ||
      isText(accessedPropertyName, "some")) &&
    isArrayOrTupleTypeAtLocation(object)
  );
}

/**
 * `isArrayMethodCallWithPredicate(context, services, node)`: true if the call `node` calls `every`, `filter`, `find`,
 * `findIndex`, `findLast`, `findLastIndex` or `some` on an array or a tuple.
 *
 * With an oxlint config it's tsgolint's `IsArrayMethodCallWithPredicate`.
 */
export function isArrayMethodCallWithPredicate(node: Expr): boolean {
  "use inline";
  if (node.file.language.isOxlint) return tsgolintIsArrayMethodCallWithPredicate(node);
  return memberAccessIsArrayMethodCallWithPredicate(node, isArrayOrTupleTypeAtLocation);
}
