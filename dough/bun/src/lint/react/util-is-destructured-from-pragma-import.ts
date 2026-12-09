"use on demand";
"use among threads";
import { type Bytes, isSame, lower } from "../../../rust/bytes.ts";
import { isSomeAnd } from "../../../rust/core.ts";
import { mappedBytes } from "../../../rust/rare.ts";
import { pinned } from "../../../rust/vec.ts";
import type { Import } from "../ast/decl.ts";
import { Expr } from "../ast/expr.ts";
import type { Name } from "../ast/name.ts";
import { type Node, NodeKind } from "../ast/walk.ts";
import { getLatestVariableDefinition, getVariableFromContext } from "./util-variable.ts";
import { DeclarationTag, declarationIsCatchParameter, declarationNode } from "../semantic/index.ts";
import { ExprTag } from "../../sema/hir.ts";

/** `e.type === "MemberExpression"`, for `e` as its parent sees it. */
function isMemberExpression(e: Expr): boolean {
  "use inline";
  const tag = e.tag();
  return (tag === ExprTag.Dot || tag === ExprTag.Index) && !e.isChainRoot();
}

/** `astUtil.isCallExpression(e)`, for `e` as its parent sees it. */
function isCallExpression(e: Expr): boolean {
  "use inline";
  return e.tag() === ExprTag.Call && !e.isChainRoot();
}

/** True if `init` is `pragma.a`, `pragma`, `require("pragma")` or `require("pragma").a`. */
function isFromPragma(init: Expr, pragma: Bytes): boolean {
  const initObject = init.object();
  const object = initObject !== null && isMemberExpression(init) ? initObject : null;
  const ident = init.asIdent();
  if (
    (ident !== null && isSame(ident.bytes(), pragma)) ||
    (object !== null && isSomeAnd(object.asIdent(), ident => isSame(ident.bytes(), pragma)))
  )
    return true;
  const requireExpression = isCallExpression(init) ? init : null;
  const requireExpression2 = requireExpression ?? (object !== null && isCallExpression(object) ? object : null);
  const it = requireExpression2 !== null ? requireExpression2.asCall() : null;
  if (it === null) return false;
  const args = it.args().first(Expr);
  const module = args !== null ? args.asString() : null;
  let isIdent = it.callee().isIdent("require");
  if (isIdent) {
    if (module !== null) {
      const all = module.bytes();
      const buffer = pinned(mappedBytes(pragma, lower));
      isIdent = isSame(all, buffer.bytes());
    } else {
      isIdent = false;
    }
  }
  return isIdent;
}

export function isDestructuredFromPragmaImport(node: Node, variable: Name, pragma: Bytes): boolean {
  const variableInScope = getVariableFromContext(node, variable);
  const latestDef = variableInScope !== null ? getLatestVariableDefinition(variableInScope) : null;
  if (latestDef === null) return false;
  let import_: Import;
  switch (latestDef.kind) {
    case DeclarationTag.Var: {
      const latestDefNode = declarationNode(latestDef);
      if (latestDefNode !== null && latestDefNode.kind === NodeKind.VarDecl) {
        const it = latestDefNode.value;
        if (!declarationIsCatchParameter(latestDef)) {
          const init = it.init();
          return init !== null && isFromPragma(init, pragma);
        }
      }
      return false;
    }
    case DeclarationTag.ImportDefault:
      import_ = latestDef.value;
      break;
    case DeclarationTag.ImportNamespace:
      import_ = latestDef.value;
      break;
    case DeclarationTag.ImportSpec:
      import_ = latestDef.value.import();
      break;
    default:
      return false;
  }
  const all = import_.spec().bytes();
  const buffer = pinned(mappedBytes(pragma, lower));
  return isSame(all, buffer.bytes());
}
