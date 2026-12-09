"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import type { Expr } from "../../ast/expr.ts";
import { type Stmt, StmtTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import type { Fix } from "../../fix.ts";
import { fixConditionalExpression, fixIfStatement } from "../../oxlint/no-negated-condition.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow negated conditions. */
export class NoNegatedCondition implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("no-negated-condition", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.If]).withExprs([ExprTag.Cond]);
  }

  static new(given: Lasting<Json[]>): NoNegatedCondition {
    return new NoNegatedCondition();
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoNegatedCondition>>): void {
    const stmtIf = stmt.asIf();
    if (stmtIf !== null && stmtIf[2] !== null) {
      const test = stmtIf[0];
      const yes = stmtIf[1];
      const no = stmtIf[2];
      if (no.tag() !== StmtTag.If && isNegated(test)) NoNegatedCondition.reportIf(stmt, [test, yes, no], cx);
    }
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoNegatedCondition>>): void {
    "use inline";
    const cond = e.asCond();
    if (cond !== null) {
      const [test, yes, no] = cond;
      if (isNegated(test)) NoNegatedCondition.reportConditional(e, [test, yes, no], cx);
    }
  }

  static reportIf(stmt: Stmt, given: [Expr, Stmt, Stmt], cx: Pinned<Cx<NoNegatedCondition>>): void {
    "use noinline";
    const [test, yes, no] = given;
    // oxlint points at the test, and has a fix.
    if (cx.base.file.language.isOxlint) {
      const report = pinned(cx.report(test, UNEXPECTED_NEGATED).calledWith(stmt));
      report.fix((fixer: File): Pinned<Vec<Pinned<Fix>>> => fixIfStatement(fixer, test, yes, no)).drop();
    } else {
      cx.report(stmt, UNEXPECTED_NEGATED).drop();
    }
  }

  static reportConditional(e: Expr, given: [Expr, Expr, Expr], cx: Pinned<Cx<NoNegatedCondition>>): void {
    "use noinline";
    const [test, yes, no] = given;
    if (cx.base.file.language.isOxlint) {
      const report = pinned(cx.report(test, UNEXPECTED_NEGATED).calledWith(e));
      report.fix((fixer: File): Pinned<Vec<Pinned<Fix>>> => fixConditionalExpression(fixer, e, test, yes, no)).drop();
    } else {
      cx.report(e, UNEXPECTED_NEGATED).drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const UNEXPECTED_NEGATED: Message = Message.new("unexpectedNegated", "Unexpected negated condition.");

/** ESLint's `isNegatedIf` */
function isNegated(test: Expr): boolean {
  if (test.unaryOp() === UnOp.Not) return true;
  const binaryOp = test.binaryOp();
  return binaryOp !== null && (binaryOp === BinOp.NotEq || binaryOp === BinOp.NotEqEq);
}
