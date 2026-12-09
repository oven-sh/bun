"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { bytesNear } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { isSameExpression } from "../../oxlint/same-expression.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Prefers use of `Math.min()` and `Math.max()` instead of ternary expressions when performing simple comparisons. */
export class PreferMathMinMax implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-math-min-max", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Cond]);
  }

  static new(given: Lasting<Json[]>): PreferMathMinMax {
    return new PreferMathMinMax();
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferMathMinMax>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Cond) return;
    const { test, yes, no } = kind;
    const testKind = test.kind();
    if (testKind.kind !== ExprKindTag.Binary) return;
    const { op, left, right } = testKind;
    let isLess: boolean;
    if (op === BinOp.Lt || op === BinOp.Le) isLess = true;
    else if (op === BinOp.Gt || op === BinOp.Ge) isLess = false;
    else return;
    const isMatched = (isNumberOrUnary(left) && isIdentifier(right)) || (isIdentifier(left) && isNumberOrUnary(right));
    if (!isMatched || test.isParenthesized()) return;
    let method: string;
    if (unicornPreferMathMinMaxIsSame(left, yes) && unicornPreferMathMinMaxIsSame(right, no)) {
      if (isLess) method = "min";
      else method = "max";
    } else if (unicornPreferMathMinMaxIsSame(left, no) && unicornPreferMathMinMaxIsSame(right, yes)) {
      if (isLess) method = "max";
      else method = "min";
    } else {
      return;
    }
    const method2 = method;
    const gone = pinned(
      cx.report(e, PREFER_MATH_MIN_MAX).suggest(PREFER_MATH_MIN_MAX, (fixer: File): Pinned<Fix> => {
        const consequent = slice(fixer, yes.outerSpan());
        const alternate = slice(fixer, no.outerSpan());
        return fixerReplace<Expr, Pinned<Buf>>(
          fixer,
          e,
          concat(letters("Math."), bytesNear(method2), letters("("), consequent, letters(", "), alternate, letters(")")),
        );
      }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_MATH_MIN_MAX: Message = Message.new("", "Prefer `Math.min()` and `Math.max()` over ternaries for simple comparisons.");

/** A number, or `-a`, `typeof a` and the like. */
function isNumberOrUnary(e: Expr): boolean {
  const kind = getInnerExpression(e).kind();
  if (kind.kind === ExprKindTag.Number) return true;
  if (kind.kind === ExprKindTag.Unary) {
    const op = kind.op;
    return !(op === UnOp.PreInc || op === UnOp.PreDec || op === UnOp.PostInc || op === UnOp.PostDec);
  }
  return false;
}

function isIdentifier(e: Expr): boolean {
  "use inline";
  return getInnerExpression(e).tag() === ExprTag.Ident;
}

/** oxlint never treats a parenthesized expression as the same as anything. */
function unicornPreferMathMinMaxIsSame(operand: Expr, branch: Expr): boolean {
  "use inline";
  return !operand.isParenthesized() && !branch.isParenthesized() && isSameExpression(operand, branch);
}
