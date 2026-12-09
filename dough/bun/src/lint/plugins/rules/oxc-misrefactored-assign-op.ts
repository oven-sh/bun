"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { type Expr, ExprKindTag, assignOpText } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { isSameExpression, isSameMemberExpression } from "../../oxlint/same-expression.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Checks for `a op= a op b` or `a op= b op a` patterns. */
export class MisrefactoredAssignOp implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Oxc, "misrefactored-assign-op", Kind.Problem).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Assign]);
  }

  static new(given: Lasting<Json[]>): MisrefactoredAssignOp {
    return new MisrefactoredAssignOp();
  }

  onExpr(e: Expr, cx: Pinned<Cx<MisrefactoredAssignOp>>): void {
    const assign = e.asAssign();
    if (!(assign !== null && assign[0] !== null)) return;
    const op = assign[0];
    const target = assign[1];
    const value = assign[2];
    // In oxlint's AST the right side of `a &&= a && b` isn't a binary expression.
    if (value.binaryOp() !== op || op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish || value.isParenthesized()) return;
    const binary = value.asBinary();
    if (binary === null) return;
    const [, left, right] = binary;
    if (assignmentTargetEqExpr(target, left)) {
      const suggestion = pinned(new Buf());
      let isFirst = true;
      const bytess: Lasting<Bytes[]> = [target.text(), bytesNear(assignOpText(op)), slice(cx.base.file, right.outerSpan())];
      for (const item of bytess) {
        if (!isFirst) suggestion.push(ch(" "));
        isFirst = false;
        suggestion.add(item);
      }
      const gone = pinned(
        cx
          .report(e, MISREFACTORED_ASSIGN_OP)
          .data<Pinned<Buf>>("suggestion", suggestion.clone())
          .suggestWith(DID_YOU_MEAN, [["suggestion", suggestion.bytes()]], (fixer: File): Pinned<Fix> =>
            fixerReplace<Expr, Bytes>(fixer, e, suggestion.bytes()),
          ),
      );
      gone.drop();
    }
    if (isCommutativeOperator(op) && assignmentTargetEqExpr(target, right)) {
      const suggestion = pinned(new Buf());
      let isFirst = true;
      const bytess: Lasting<Bytes[]> = [target.text(), bytesNear(assignOpText(op)), slice(cx.base.file, left.outerSpan())];
      for (const item of bytess) {
        if (!isFirst) suggestion.push(ch(" "));
        isFirst = false;
        suggestion.add(item);
      }
      const gone = pinned(
        cx
          .report(e, MISREFACTORED_ASSIGN_OP)
          .data<Pinned<Buf>>("suggestion", suggestion.clone())
          .suggestWith(DID_YOU_MEAN, [["suggestion", suggestion.bytes()]], (fixer: File): Pinned<Fix> =>
            fixerReplace<Expr, Bytes>(fixer, e, suggestion.bytes()),
          ),
      );
      gone.drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const MISREFACTORED_ASSIGN_OP: Message = Message.new(
  "",
  "Misrefactored assign op. Variable appears on both sides of an assignment operation",
);

const DID_YOU_MEAN: Message = Message.new("", "Did you mean `{{suggestion}}`?");

function assignmentTargetEqExpr(assignmentTarget: Expr, rightExpr: Expr): boolean {
  const rightExpr2 = getInnerExpression(rightExpr);
  const kind = assignmentTarget.kind();
  let expr: Expr;
  switch (kind.kind) {
    case ExprKindTag.Ident: {
      const name = kind.value;
      return rightExpr2.asIdent()?.eq2(name) === true;
    }
    case ExprKindTag.Dot:
    case ExprKindTag.Index: {
      const tag = rightExpr2.tag();
      return (
        (tag === ExprTag.Dot || tag === ExprTag.Index) && !rightExpr2.isChainRoot() && isSameMemberExpression(assignmentTarget, rightExpr2)
      );
    }
    case ExprKindTag.As:
      expr = kind.expr;
      break;
    case ExprKindTag.Satisfies:
      expr = kind.expr;
      break;
    case ExprKindTag.NonNull:
      expr = kind.value;
      break;
    default:
      return false;
  }
  return !expr.isParenthesized() && isSameExpression(expr, rightExpr2);
}

function isCommutativeOperator(op: BinOp): boolean {
  "use inline";
  switch (op) {
    case BinOp.Add:
    case BinOp.Mul:
    case BinOp.BitOr:
    case BinOp.BitXor:
    case BinOp.BitAnd:
      return true;
    default:
      return false;
  }
}
