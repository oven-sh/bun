"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { bitOf, ch } from "dough";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeAncestors, nodeEq, nodeFromAstStmtStmt, nodeFromExprExpr } from "../../ast/node.ts";
import { StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove } from "../../fix.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { isOnSameLine } from "../../source.ts";
import { Span } from "../../span.ts";
import { skipTrivia } from "../../tokens/index.ts";
import { isFunctionWithBody } from "../../utils/ast-utils.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow unnecessary `return await`. */
export class NoReturnAwait implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-return-await", Kind.Suggestion).getHasSuggestions().deprecated();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Await]);
  }

  static new(given: Lasting<Json[]>): NoReturnAwait {
    return new NoReturnAwait();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoReturnAwait>>): void {
    if (!isInTailCallPosition(e) || hasErrorHandler(nodeFromExprExpr(e))) return;
    const gone = pinned(
      cx.report(e, REDUNDANT_USE_OF_AWAIT).suggest(REMOVE_AWAIT, (fixer): Pinned<Fix> | null => {
        const start = e.span().start;
        const end = (start + ("await".length >>> 0)) >>> 0;
        if (!isOnSameLine(fixer, start, skipTrivia(fixer.hir.text, end))) return null;
        const space = bitOf(end < fixer.hir.text.length && fixer.hir.text[end] === ch(" "));
        return pinned(fixerRemove(fixer, Span.new(start, (end + space) >>> 0)));
      }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const REMOVE_AWAIT: Message = Message.new("removeAwait", "Remove redundant `await`.");
const REDUNDANT_USE_OF_AWAIT: Message = Message.new("redundantUseOfAwait", "Redundant use of `await` on a return value.");

/** ESLint's `hasErrorHandler`: true if an exception thrown by `node` is caught in the same function. */
function hasErrorHandler(node: Node): boolean {
  let inner = node;
  const iterator = pinned(nodeAncestors(node));
  for (let ancestor = iterator.next(); ancestor !== null; ancestor = iterator.next()) {
    if (ancestor.kind === NodeKind.Func) {
      const func = ancestor.value;
      if (isFunctionWithBody(func)) return false;
    }
    if (ancestor.kind === NodeKind.Stmt) {
      const statement = ancestor.value;
      // Anything that's neither the block nor the finalizer is in the `catch` clause.
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.Try) {
        const block = kind.block;
        const finalizer = kind.finalizer;
        if (
          nodeEq(inner, { kind: NodeKind.Stmt, value: block }) ||
          (finalizer !== null && !nodeEq(inner, { kind: NodeKind.Stmt, value: finalizer }))
        )
          return true;
      }
    }
    inner = ancestor;
  }
  return false;
}

/** ESLint's `isInTailCallPosition`. */
function isInTailCallPosition(e: Expr): boolean {
  let at = e;
  for (;;) {
    const parent = at.parent();
    switch (parent.kind) {
      case NodeKind.Func:
        return parent.value.isArrow();
      case NodeKind.Stmt: {
        const statement = parent.value;
        return statement.tag() === StmtTag.Return && !hasErrorHandler(nodeFromAstStmtStmt(statement));
      }
      case NodeKind.Expr: {
        const parent2 = parent.value;
        const kind = parent2.kind();
        if (kind.kind === ExprKindTag.Cond && (at.eq2(kind.yes) || at.eq2(kind.no))) {
          at = parent2;
        } else if (
          kind.kind === ExprKindTag.Binary &&
          (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish || kind.op === BinOp.Comma) &&
          at.eq2(kind.right)
        ) {
          at = parent2;
        } else {
          return false;
        }
        break;
      }
      default:
        return false;
    }
  }
}
