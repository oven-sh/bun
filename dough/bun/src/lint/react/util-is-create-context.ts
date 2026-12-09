"use on demand";
"use among threads";
import { ExprKindTag } from "../ast/expr.ts";
import { StmtKindTag } from "../ast/stmt.ts";
import { type Node, NodeKind } from "../ast/walk.ts";
import { isMemberCalled } from "./util-is-create-element.ts";
import { ExprTag } from "../../sema/hir.ts";

/** `isCreateContext(node)`, for a `VarDecl` or an expression statement. */
export function isCreateContext(node: Node): boolean {
  if (node.kind === NodeKind.VarDecl) {
    const declaration = node.value;
    // A `new` expression has a `callee` too.
    const init = declaration.init();
    if (init === null) return false;
    const initCallee = init.callee();
    const callee = initCallee !== null && !init.isChainRoot() ? initCallee : null;
    return (
      callee !== null &&
      ((init.tag() === ExprTag.Call && !init.isChainRoot() && callee.isIdent("createContext")) || isMemberCalled(callee, "createContext"))
    );
  }
  if (node.kind === NodeKind.Stmt) {
    const statement = node.value;
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Expr) {
      const kind2 = kind.value.kind();
      if (kind2.kind === ExprKindTag.Assign && kind2.op === 255) {
        const value = kind2.value;
        if (value.tag() === ExprTag.Call && !value.isChainRoot()) {
          const it = value.callee();
          return it !== null && (it.isIdent("createContext") || isMemberCalled(it, "createContext"));
        }
      }
      return false;
    }
    return false;
  }
  return false;
}
