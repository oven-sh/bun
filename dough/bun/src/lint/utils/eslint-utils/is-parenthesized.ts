"use on demand";
"use among threads";
import { ch } from "dough";
import type { Expr } from "../../ast/expr.ts";
import { nodeAsStmt, nodeFile, nodeFromExprExpr, nodeParent } from "../../ast/node.ts";
import { StmtKindTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import { skipTrivia, skipTriviaBack } from "../../tokens/index.ts";
import { estreeSpan } from "../estree-compat.ts";

/**
 * eslint-utils' `isParenthesized(node, sourceCode)`: true if `node` is directly in parentheses
 * that aren't part of its parent's syntax, unlike those of `f(a)`, `if (a)`, `import(a)` and
 * `catch (e)`.
 *
 * Like upstream, it counts a parameter list's parentheses. It's true for the only parameter of
 * `(a) => a` and of `function f(a: T) {}`, whether that's passed as the `Param` or as its `Pat`.
 */
export function isParenthesized(node: Expr): boolean {
  return isParenthesizedTimes(1, node);
}

/**
 * eslint-utils' `isParenthesized(times, node, sourceCode)`: true if `node` is in at least `times`
 * pairs of parentheses. False for `times == 0`, where upstream throws.
 */
function isParenthesizedTimes(times: usize, node: Expr): boolean {
  let node2 = nodeFromExprExpr(node);
  if (times === 0) return false;
  // For a function or class expression, use the expression.
  if (node2.kind === NodeKind.Func || node2.kind === NodeKind.Class) {
    const owner = nodeParent(node2);
    if (owner.kind === NodeKind.Expr) node2 = owner as Node;
  }
  const node3 = node2;
  switch (node3.kind) {
    case NodeKind.Expr: {
      // The HIR only records parentheses that are expressions in their own right.
      const rest = node3.value.parens();
      return rest.length >= times;
    }
    case NodeKind.File:
      return false;
    case NodeKind.Pat:
    case NodeKind.VarDecl:
      if (isCatchParameter(node2)) return false;
      break;
  }
  const text = nodeFile(node2).hir.text;
  let span = estreeSpan(node2);
  for (let i = 0; i < times; i++) {
    const before = skipTriviaBack(text, span.start);
    const after = skipTrivia(text, span.end);
    let open: u8 | null;
    if (before >= 1) {
      const at = before - 1;
      open = at < text.length ? text[at] : null;
    } else {
      open = null;
    }
    if (open !== ch("(") || !(after < text.length && text[after] === ch(")"))) return false;
    span = span.withStart((before - 1) >>> 0);
    span = span.withEnd((after + 1) >>> 0);
  }
  return true;
}

function isCatchParameter(node: Node): boolean {
  const declaration = node.kind === NodeKind.Pat ? node.value.parent() : node;
  if (declaration.kind !== NodeKind.VarDecl) return false;
  const stmt = nodeAsStmt(nodeParent(declaration));
  const stmtKind = stmt !== null ? stmt.kind() : null;
  return stmtKind !== null && stmtKind.kind === StmtKindTag.Try;
}
