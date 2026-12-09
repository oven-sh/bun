"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { FnBodyKind } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { nodeEq } from "../../ast/node.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { optionsStr as lintOptionsOptionsStr } from "../../options.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isParenthesised } from "../../utils/ast-utils.ts";
import { isAssignmentTarget } from "../../utils/estree-compat.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow assignment operators in `return` statements. */
export class NoReturnAssign implements Value {
  constructor(readonly isAlways: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-return-assign", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Assign]);
  }

  static new(options: Lasting<Json[]>): NoReturnAssign {
    "use inline";
    const optionsStr = lintOptionsOptionsStr(options, 0);
    return new NoReturnAssign(optionsStr !== null && optionsStr !== "except-parens");
  }

  start(given: File): Pinned<AncestorMemo<[Span, boolean] | null, [Span, boolean] | null | undefined>> | null {
    return AncestorMemo.default();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoReturnAssign, Pinned<AncestorMemo<[Span, boolean] | null, [Span, boolean] | null | undefined>>>>): void {
    // Fast path: most assignments are expression statements.
    const parent = e.parent();
    if (!(parent.kind === NodeKind.Stmt && parent.value.tag() !== StmtTag.Return)) this.check(e, cx);
  }

  check(e: Expr, cx: Pinned<Cx<NoReturnAssign, Pinned<AncestorMemo<[Span, boolean] | null, [Span, boolean] | null | undefined>>>>): void {
    "use noinline";
    const self = this;
    // Nothing above a statement, a function or a class can be a `return` or an arrow function
    // without one of ESLint's sentinels in between.
    const found = cx.state.find_2({ kind: NodeKind.Expr, value: e }, (child, parent) => {
      switch (parent.kind) {
        case NodeKind.Stmt: {
          const statement = parent.value;
          if (statement.tag() === StmtTag.Return) return [statement.span(), false];
          return null;
        }
        case NodeKind.Func: {
          const func = parent.value;
          const body = func.body();
          if (body.kind === FnBodyKind.Expr && nodeEq({ kind: NodeKind.Expr, value: body.value }, child)) return [func.estreeSpan(), true];
          return null;
        }
        case NodeKind.Class:
        case NodeKind.File:
          return null;
        default:
          return undefined;
      }
    });
    if (!(found !== undefined && found !== null)) return;
    const [at, isArrow] = found;
    // ESLint counts the call's parentheses in `f(a = 1)` as parentheses around the assignment. oxlint doesn't.
    const isParenthesized = cx.base.file.language.isOxlint ? e.isParenthesized() : isParenthesised(e);
    if (!self.isAlways && isParenthesized) return;
    // The default in a destructuring assignment is an `AssignmentPattern`.
    if (isAssignmentTarget(e)) return;
    const report = pinned(cx.report(at, isArrow ? ARROW_ASSIGNMENT : RETURN_ASSIGNMENT));
    let reportLives = true;
    try {
      if (cx.base.file.language.isOxlint) {
        reportLives = false;
        const gone = pinned(
          report.helpString(
            self.isAlways
              ? "Compute the value in a separate statement before returning it."
              : "Compute the value before returning it, or wrap the assignment in parentheses to make the intent explicit.",
          ),
        );
        gone.drop();
        return;
      }
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }
}

const RETURN_ASSIGNMENT: Message = Message.new("returnAssignment", "Return statement should not contain assignment.");
const ARROW_ASSIGNMENT: Message = Message.new("arrowAssignment", "Arrow function should not return assignment.");
