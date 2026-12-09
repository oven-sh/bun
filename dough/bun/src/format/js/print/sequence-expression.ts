"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { type Line, inGroup, inSoftBlockIndent, indent, softLineBreakOrSpace } from "../../ir/builders.ts";
import { type IrFormatterFormatter, formatterFmt_AstStmtStmt, write } from "../../ir/formatter.ts";
import { AstNodesKind, exprAstParent, expressionStatementIsArrowFunctionBody } from "../ast-nodes.ts";
import { hasArgumentLeadingComments } from "./return-or-throw-statement.ts";
import { isCastTarget } from "../utils/typecast.ts";
import { flavorIsOxfmt } from "../../options.ts";
import type { Expr } from "../../../lint/ast/expr.ts";

/**
 * ```js
 * return (          return (
 *   a(),              a(), b(), c
 *   b(),            );
 *   c
 * );
 * ```
 *
 * Prettier is on the left: a sequence that doesn't fit after `return` gets one expression per line. oxfmt is on the
 * right.
 */
function sequenceAfterReturnGetsItsOwnGroup(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/** `a, b, c` */
export function writeSequenceExpression(e: Expr, f: Pinned<IrFormatterFormatter>): void {
  const parent = exprAstParent(e);
  const all = pinned(e.sequence());
  if (all.length === 0) return;
  const first = all.room[0];
  const rest = subarray(all.room, 1, all.length);
  // Outside parentheses, everything after the first expression is indented.
  if (
    parent.kind === AstNodesKind.ForStatement ||
    (parent.kind === AstNodesKind.ExpressionStatement && !expressionStatementIsArrowFunctionBody(parent.value))
  ) {
    inGroup(f, f2 => {
      formatterFmt_AstStmtStmt(first, f2);
      for (const expression of rest) write(f2, ",", indent<[Line, Expr]>([softLineBreakOrSpace(), expression]));
    });
    return;
  }
  const formatInner = (f2: Pinned<IrFormatterFormatter>): void => {
    const room = pinned(f2.joinWith<[string, Line]>([",", softLineBreakOrSpace()]));
    for (const entry of all.all()) room.entry_2(entry);
  };
  if (parent.kind === AstNodesKind.ExpressionStatement) {
    inGroup(f, () => {
      inSoftBlockIndent(f, formatInner);
    });
    return;
  }
  if (
    (parent.kind === AstNodesKind.ReturnStatement || parent.kind === AstNodesKind.ThrowStatement) &&
    !isCastTarget(e, f) &&
    !hasArgumentLeadingComments(e, f)
  ) {
    // The `(` decides whether it breaks.
    // It gets its own parentheses, unless the statement already wraps a comment and what follows it in parentheses.
    if (sequenceAfterReturnGetsItsOwnGroup(f)) {
      inGroup(f, () => {
        inSoftBlockIndent(f, () => {
          inGroup(f, formatInner);
        });
      });
      return;
    }
    inGroup(f, () => {
      inSoftBlockIndent(f, formatInner);
    });
    return;
  }
  inGroup(f, formatInner);
}
