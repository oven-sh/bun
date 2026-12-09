"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { typesGetAccessedPropertyName } from "../index.ts";
import { isPromiseConstructorLike } from "./builtin-symbol-likes.ts";
import { getConstrainedTypeAtLocation } from "./index.ts";
import { isPromiseAggregatorMethod as memberAccessIsPromiseAggregatorMethod } from "../../utils/ts-utils/member-access.ts";

/**
 * tsgolint's `isPromiseAggregatorMethod`: unwraps the callee's parentheses, even where they end an optional chain, and
 * takes the method's name from the checker's `getAccessedPropertyName`.
 */
function tsgolintIsPromiseAggregatorMethod(node: Expr): boolean {
  const kind = node.kind();
  if (kind.kind !== ExprKindTag.Call) return false;
  const call = kind.value;
  const callee = call.callee();
  const object = callee.object();
  if (object === null) return false;
  const accessedPropertyName = typesGetAccessedPropertyName(callee.file, callee);
  return (
    accessedPropertyName !== null &&
    (isText(accessedPropertyName, "all") ||
      isText(accessedPropertyName, "allSettled") ||
      isText(accessedPropertyName, "race") ||
      isText(accessedPropertyName, "any")) &&
    isPromiseConstructorLike(getConstrainedTypeAtLocation(object))
  );
}

/**
 * `isPromiseAggregatorMethod(context, services, node)`: true if the call `node` calls `all`, `allSettled`, `race` or
 * `any` on the `Promise` constructor.
 */
export function isPromiseAggregatorMethod(node: Expr): boolean {
  if (node.file.language.isOxlint) return tsgolintIsPromiseAggregatorMethod(node);
  return memberAccessIsPromiseAggregatorMethod(node, object => isPromiseConstructorLike(getConstrainedTypeAtLocation(object)));
}
