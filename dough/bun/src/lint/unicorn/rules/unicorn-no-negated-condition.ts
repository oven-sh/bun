"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import type { Expr } from "../../ast/expr.ts";
import { type Stmt, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import type { Fix } from "../../fix.ts";
import { fixConditionalExpression, fixIfStatement } from "../../oxlint/no-negated-condition.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow negated conditions. */
export class NoNegatedCondition implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-negated-condition", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.If]).withExprs([ExprTag.Cond]);
  }

  static new(given: Lasting<Json[]>): NoNegatedCondition {
    return new NoNegatedCondition();
  }

  onStmt(ifStmt: Stmt, cx: Pinned<Cx<NoNegatedCondition>>): void {
    const ifStmtIf = ifStmt.asIf();
    if (ifStmtIf !== null && ifStmtIf[2] !== null) {
      const test = ifStmtIf[0];
      const consequent = ifStmtIf[1];
      const alternate = ifStmtIf[2];
      if (alternate.tag() !== StmtTag.If && isNegatedExpression(test)) {
        const report = pinned(cx.report(test, NO_NEGATED_CONDITION).calledWith(ifStmt));
        report.fix((fixer: File): Pinned<Vec<Pinned<Fix>>> => fixIfStatement(fixer, test, consequent, alternate)).drop();
      }
    }
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoNegatedCondition>>): void {
    const cond = e.asCond();
    if (cond !== null) {
      const [test, yes, no] = cond;
      if (isNegatedExpression(test)) {
        const report = pinned(cx.report(test, NO_NEGATED_CONDITION).calledWith(e));
        report.fix((fixer: File): Pinned<Vec<Pinned<Fix>>> => fixConditionalExpression(fixer, e, test, yes, no)).drop();
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_NEGATED_CONDITION: Message = Message.new("", "Unexpected negated condition.");

/** `!a`, `a != b`, `a !== b` */
function isNegatedExpression(expr: Expr): boolean {
  if (expr.unaryOp() === UnOp.Not) return true;
  const binaryOp = expr.binaryOp();
  return binaryOp !== null && (binaryOp === BinOp.NotEq || binaryOp === BinOp.NotEqEq);
}
