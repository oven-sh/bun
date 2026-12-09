"use on demand";
"use among threads";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { type List, body } from "../../ast/index.ts";
import { type Stmt, StmtKindTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import { ExprTag, PropKind } from "../../../sema/hir.ts";

/**
 * True if typescript-estree converts `e` as a pattern: it's the left side of an assignment or of a
 * `for`-`in` or `for`-`of`, or an element, a property value or a rest argument of such a pattern.
 * Parentheses stop this: the object in `({ a }) = b` is an `ObjectExpression`.
 */
export function isPattern(e: Expr): boolean {
  let at = e;
  for (;;) {
    if (at.isParenthesized()) return false;
    const parent = at.parent();
    switch (parent.kind) {
      case NodeKind.Expr: {
        const parent2 = parent.value;
        const kind = parent2.kind();
        if (kind.kind === ExprKindTag.Assign) return kind.target.eq2(at);
        if (kind.kind === ExprKindTag.Array || kind.kind === ExprKindTag.Spread) at = parent2;
        else return false;
        break;
      }
      case NodeKind.Prop: {
        const prop = parent.value;
        // The `a = 1` in `{ a = 1 }` is an `AssignmentPattern` wherever the object is.
        if (prop.kind() === PropKind.Shorthand && at.tag() === ExprTag.Assign) return true;
        const propParent = prop.parent();
        if (propParent.kind === NodeKind.Expr && prop.value()?.eq2(at) === true && !prop.isJsxAttribute()) at = propParent.value;
        else return false;
        break;
      }
      case NodeKind.Stmt: {
        const statement = parent.value;
        const kind = statement.kind();
        if (kind.kind === StmtKindTag.ForIn && kind.left.asExpr()?.eq2(at) === true) return true;
        if (kind.kind === StmtKindTag.ForOf && kind.left.asExpr()?.eq2(at) === true) return true;
        return false;
      }
      default:
        return false;
    }
  }
}

/**
 * The `body` of the `Program`, `BlockStatement` or `TSModuleBlock` that directly contains
 * `statement`.
 */
export function siblingStatements(statement: Stmt): List<Stmt> | null {
  const parent = statement.parent();
  switch (parent.kind) {
    case NodeKind.File: {
      const file = parent.value;
      return body(file);
    }
    case NodeKind.Func:
      return parent.value.bodyStatements();
    case NodeKind.Stmt: {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === StmtKindTag.Block) return kind.value;
      if (kind.kind === StmtKindTag.Module) return kind.value.body();
      return null;
    }
    default:
      return null;
  }
}
