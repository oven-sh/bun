"use on demand";
"use among threads";
import { stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, isSame, isText } from "../../../rust/bytes.ts";
import { type Expr, ExprKindTag } from "../ast/expr.ts";
import { NodeKind } from "../ast/walk.ts";
import { isDestructuredFromPragmaImport } from "./util-is-destructured-from-pragma-import.ts";

/** `callee.type === "MemberExpression" && callee.property.name === name`. Also matches `a[name]` and `a.#name`. */
export function isMemberCalled(callee: Expr, name: string): boolean {
  if (!!callee.isChainRoot()) return false;
  const kind = callee.kind();
  if (kind.kind === ExprKindTag.Dot) {
    const property = kind.name;
    const propertyName = property.bytes();
    return isText(stripPrefix(propertyName, "#") ?? propertyName, name);
  }
  if (kind.kind === ExprKindTag.Index) return kind.index.isIdent(name);
  return false;
}

/** `isCreateElement(context, node)`, for a `Call` or a `New`. */
export function isCreateElement(node: Expr, pragma: Bytes): boolean {
  const callee = node.callee();
  if (callee === null) return false;
  const calleeObject = callee.object();
  const object = calleeObject !== null ? calleeObject.asIdent() : null;
  if (isMemberCalled(callee, "createElement") && object !== null && isSame(object.bytes(), pragma)) return true;
  const name = callee.asIdent();
  return name !== null && name.is("createElement") && isDestructuredFromPragmaImport({ kind: NodeKind.Expr, value: node }, name, pragma);
}
