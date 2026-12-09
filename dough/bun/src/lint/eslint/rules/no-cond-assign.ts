"use on demand";
"use among threads";
import { USIZE_MAX } from "../../../../rust/core.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { nodeEq, nodeFromAstStmtStmt, nodeFromExprExpr } from "../../ast/node.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { optionsStr } from "../../options.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isFunction } from "../../utils/ast-utils.ts";
import { isAssignmentTarget } from "../../utils/estree-compat.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow assignment operators in conditional expressions. */
export class NoCondAssign implements Value {
  constructor(readonly isAlways: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-cond-assign", Kind.Problem).recommended().hints();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Assign, ExprTag.Cond]).withStmts([StmtTag.If, StmtTag.While, StmtTag.DoWhile, StmtTag.For]);
  }

  /** `"always"`: an assignment anywhere in a test. */
  checkAssignment(e: Expr, cx: Pinned<Cx<NoCondAssign, Pinned<AncestorMemo<string | null, string | null | undefined>>>>): void {
    "use noinline";
    const kind = cx.state.find_2({ kind: NodeKind.Expr, value: e }, (inner, ancestor) => {
      if (isFunction(ancestor)) return null;
      const expr = testOf(ancestor);
      if (expr === null) return undefined;
      const [test, kind2] = expr;
      return nodeEq({ kind: NodeKind.Expr, value: test }, inner) ? kind2 : undefined;
    });
    // A default value in a destructuring assignment isn't an assignment.
    if (kind !== undefined && kind !== null && !isAssignmentTarget(e)) {
      cx.report(reportSpan(e, cx), UNEXPECTED).data("type", kind).hint(hint(e, false)).drop();
    }
  }

  /** With `"always"`, oxlint reports a test that's an assignment a second time. */
  checkTestAgain(node: Node, cx: Pinned<Cx<NoCondAssign, Pinned<AncestorMemo<string | null, string | null | undefined>>>>): void {
    "use noinline";
    const test = testOf(node);
    if (test !== null) {
      const [test2, kind] = test;
      const assignment = getInnerExpression(test2);
      if (assignment.tag() === ExprTag.Assign) cx.report(reportSpan(assignment, cx), UNEXPECTED).data("type", kind).drop();
    }
  }

  /** `"except-parens"`: a test that's an assignment, without its own parentheses. */
  checkTest(node: Node, cx: Pinned<Cx<NoCondAssign, Pinned<AncestorMemo<string | null, string | null | undefined>>>>): void {
    "use inline";
    const test = testOf(node);
    if (test !== null) {
      const test2 = test[0];
      if (test2.tag() === ExprTag.Assign) NoCondAssign.checkParentheses(node, test2, cx);
    }
  }

  /** `test` is `node`'s test, and it's an assignment. */
  static checkParentheses(
    node: Node,
    test: Expr,
    cx: Pinned<Cx<NoCondAssign, Pinned<AncestorMemo<string | null, string | null | undefined>>>>,
  ): void {
    "use noinline";
    // ESLint requires two pairs around every test except a `for` loop's. One pair is part of the syntax of `if`,
    // `while` and `do`, and none is part of a conditional expression.
    // oxlint looks through the parentheses there.
    const needed = node.kind === NodeKind.Expr && cx.base.file.language.isOxlint ? USIZE_MAX : node.kind === NodeKind.Expr ? 2 : 1;
    const rest = test.parens();
    if (rest.length < needed) {
      cx.report(reportSpan(test, cx), MISSING)
        .hint(hint(test, needed === 1))
        .drop();
    }
  }

  static new(options: Lasting<Json[]>): NoCondAssign {
    "use inline";
    return new NoCondAssign(optionsStr(options, 0) === "always");
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new();
    if (this.isAlways) {
      on = on.withExprs([ExprTag.Assign]);
      if (file.language.isOxlint) {
        on = on.withStmts([StmtTag.If, StmtTag.While, StmtTag.DoWhile, StmtTag.For]);
        on = on.withExprs([ExprTag.Cond]);
      }
    } else {
      on = on.withStmts([StmtTag.If, StmtTag.While, StmtTag.DoWhile, StmtTag.For]);
      on = on.withExprs([ExprTag.Cond]);
    }
    return on.copy();
  }

  start(given: File): Pinned<AncestorMemo<string | null, string | null | undefined>> | null {
    return AncestorMemo.default();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoCondAssign, Pinned<AncestorMemo<string | null, string | null | undefined>>>>): void {
    switch (e.tag()) {
      case ExprTag.Assign:
        this.checkAssignment(e, cx);
        return;
      case ExprTag.Cond:
        if (this.isAlways) {
          this.checkTestAgain(nodeFromExprExpr(e), cx);
          return;
        }
        this.checkTest(nodeFromExprExpr(e), cx);
        return;
      default:
        return;
    }
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoCondAssign, Pinned<AncestorMemo<string | null, string | null | undefined>>>>): void {
    "use inline";
    if (this.isAlways) {
      this.checkTestAgain(nodeFromAstStmtStmt(stmt), cx);
      return;
    }
    this.checkTest(nodeFromAstStmtStmt(stmt), cx);
  }
}

const UNEXPECTED: Message = Message.new("unexpected", "Unexpected assignment within {{type}}.");
const MISSING: Message = Message.new("missing", "Expected a conditional expression and instead saw an assignment.");

/** Returns the test of a statement or conditional expression, and how the message describes that node. */
function testOf(node: Node): [Expr, string] | null {
  switch (node.kind) {
    case NodeKind.Stmt: {
      const stmt = node.value;
      if (stmt.tag() === StmtTag.If) {
        const stmtIf = stmt.asIf();
        if (stmtIf === null) return null;
        return [stmtIf[0], "an 'if' statement"];
      }
      const nodeStmt = node.value;
      if (!nodeStmt.isLoop()) return null;
      const stmt2 = node.value;
      const kind = stmt2.kind();
      switch (kind.kind) {
        case StmtKindTag.While:
          return [kind.test, "a 'while' statement"];
        case StmtKindTag.DoWhile:
          return [kind.test, "a 'do...while' statement"];
        case StmtKindTag.For: {
          const test = kind.test;
          if (test === null) return null;
          return [test, "a 'for' statement"];
        }
        default:
          return null;
      }
      break;
    }
    case NodeKind.Expr: {
      const cond = node.value.asCond();
      if (cond === null) return null;
      return [cond[0], "ConditionalExpression"];
    }
    default:
      return null;
  }
}

/** Where to report. oxlint reports at the operator. */
function reportSpan(assignment: Expr, cx: Pinned<Cx<NoCondAssign, Pinned<AncestorMemo<string | null, string | null | undefined>>>>): Span {
  "use inline";
  const operator = assignment.operatorSpan();
  if (operator !== null && cx.base.file.language.isOxlint) return operator;
  return assignment.span();
}

/** `canStay` means the rule allows the assignment once it's wrapped in another pair of parentheses. */
function hint(assignment: Expr, canStay: boolean): string {
  const kind = assignment.kind();
  const isPlain2 = kind.kind === ExprKindTag.Assign && kind.op === 255;
  if (isPlain2 && canStay) return "Did you mean ===? To keep the assignment, wrap it in parentheses.";
  if (isPlain2 && !canStay) return "Did you mean ===?";
  if (!isPlain2 && canStay) return "To keep the assignment, wrap it in parentheses.";
  return "";
}
