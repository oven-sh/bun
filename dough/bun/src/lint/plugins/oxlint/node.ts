"use on demand";
"use among threads";
import type { Expr } from "../../ast/expr.ts";
import { getInnerExpression, isGlobalReference, isGlobalTurnedOff, staticPropertyName } from "../../oxlint/ast-util.ts";
import { ExprTag } from "../../../sema/hir.ts";

/** `ident` must be an identifier. */
function isGlobalModuleReference(ident: Expr): boolean {
  "use inline";
  return ident.isIdent("module") && isGlobalReference(ident) && !isGlobalTurnedOff(ident.file, "module");
}

/** `node` is the assignment target. Parentheses around it are ignored. */
export function isGlobalExportsAssignmentTarget(node: Expr): boolean {
  "use inline";
  return node.isIdent("exports") && isGlobalReference(node) && !isGlobalTurnedOff(node.file, "exports");
}

/** `memberExpr` must be a `Dot` or an `Index`. */
function isGlobalModuleExports(memberExpr: Expr): boolean {
  if (staticPropertyName(memberExpr)?.is("exports") !== true) return false;
  const memberExprObject = memberExpr.object();
  return memberExprObject !== null && isGlobalModuleReference(getInnerExpression(memberExprObject));
}

/** `assignExpr.left.asMemberExpression().isSomeAnd(isGlobalModuleExports)` for an assignment. */
export function assignsToGlobalModuleExports(assignExpr: Expr): boolean {
  "use inline";
  if (assignExpr.tag() !== ExprTag.Assign) return false;
  const memberExpr = assignExpr.left();
  return memberExpr !== null && isGlobalModuleExports(memberExpr);
}
