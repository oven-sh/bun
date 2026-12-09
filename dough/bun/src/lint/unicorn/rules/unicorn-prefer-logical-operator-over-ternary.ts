"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { NOTHING, isSame } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { isSameExpression, isSameInnerExpression } from "../../oxlint/same-expression.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** This rule finds ternary expressions that can be simplified to a logical operator. */
export class PreferLogicalOperatorOverTernary implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-logical-operator-over-ternary", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Cond]);
  }

  static new(given: Lasting<Json[]>): PreferLogicalOperatorOverTernary {
    return new PreferLogicalOperatorOverTernary();
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferLogicalOperatorOverTernary>>): void {
    const cond = e.asCond();
    if (cond === null) return;
    const [test, consequent, alternate] = cond;
    // The left and right operands of the `||`, each with whether it keeps its parentheses.
    let left: [Expr, boolean];
    let right: [Expr, boolean];
    if (isSameNode(test, consequent)) {
      // `foo ? foo : bar`
      const preferred = test.isParenthesized() ? consequent : test;
      left = [getInnerExpression(preferred), false];
      right = [alternate, true];
    } else {
      done2: {
        const unary = test.asUnary();
        if (unary !== null && unary[0] === UnOp.Not) {
          const argument = unary[1];
          if (!test.isParenthesized() && isSameNode(argument, alternate)) {
            // `!bar ? foo : bar`. For `!!bar ? foo : !bar` it's `bar`.
            const kind = argument.kind();
            const preferred =
              kind.kind === ExprKindTag.Unary && kind.op === UnOp.Not && !argument.isParenthesized() ? kind.operand : alternate;
            left = [preferred, true];
            right = [consequent, true];
            break done2;
          }
        }
        return;
      }
    }
    const left2 = left;
    const right2 = right;
    const gone = pinned(
      cx.report(e, PREFER_LOGICAL_OPERATOR_OVER_TERNARY).suggest(SUGGESTION, (fixer: File): Pinned<Fix> => {
        const replacement = pinned(new Buf());
        const all: Lasting<[Expr, boolean][]> = [left2, right2];
        for (let i = 0; i < 2; i++) {
          const [expr, keepsParentheses] = all[i];
          replacement.add(i === 0 ? NOTHING : letters(" || "));
          const isInParentheses = keepsParentheses && expr.isParenthesized();
          // `a ?? b || c` is an error.
          const wraps = !isInParentheses && expr.binaryOp() === BinOp.Nullish;
          replacement.add(wraps ? letters("(") : NOTHING);
          replacement.add(slice(fixer, isInParentheses ? expr.outerSpan() : expr.span()));
          replacement.add(wraps ? letters(")") : NOTHING);
        }
        return fixerReplace<Expr, Pinned<Buf>>(fixer, e, replacement);
      }),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_LOGICAL_OPERATOR_OVER_TERNARY: Message = Message.new("", "Prefer using a logical operator over a ternary.");
const SUGGESTION: Message = Message.new("", 'Switch to "||" or "??" operator');

/** The kind that two expressions share. Their operands are compared next. */
const enum BothKind {
  /** `a && b`, `a || b`, `a ?? b`: whether the operator is the same, and the `b`s. */
  Logical,
  /** `!a`, `-a`: whether the operator is the same. */
  Unary,
  Await,
}
type Both =
  | { readonly kind: BothKind.Logical; readonly first: boolean; readonly second: Expr; readonly third: Expr }
  | { readonly kind: BothKind.Unary; readonly value: boolean }
  | { readonly kind: BothKind.Await };

function isLogical(op: BinOp): boolean {
  "use inline";
  if (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish) return true;
  return false;
}

function isUpdate(op: UnOp): boolean {
  "use inline";
  if (op === UnOp.PreInc || op === UnOp.PreDec || op === UnOp.PostInc || op === UnOp.PostDec) return true;
  return false;
}

/**
 * oxlint calls `isSameExpression` at every level on the way down, which takes quadratic time for `a && a && ..` and
 * `!!!..a`. This calls it once at the bottom and derives each level's answer from the level below. It only recurses
 * into right operands, which are nested only by precedence and by parentheses.
 */
function isSameNode(left: Expr, right: Expr): boolean {
  // `a.b` can be `a["b"]`, and `"a"` can be `` `a` ``.
  const tag = left.tag();
  const x = tag === ExprTag.Index ? ExprTag.Dot : tag === ExprTag.Template ? ExprTag.String : tag;
  const rightTag = right.tag();
  if (
    x !== (rightTag === ExprTag.Index ? ExprTag.Dot : rightTag === ExprTag.Template ? ExprTag.String : rightTag) ||
    !isSafeToRecurse(init())
  )
    return false;
  const levels = pinned(new Vec<Both>(256));
  let left2 = left;
  let right2 = right;
  while (!(left2.isChainRoot() || right2.isChainRoot())) {
    const kind = left2.kind();
    const kind2 = right2.kind();
    let lhs: Expr;
    let lhs2: Expr;
    if (kind.kind === ExprKindTag.Binary && kind2.kind === ExprKindTag.Binary && isLogical(kind.op) && isLogical(kind2.op)) {
      const { op, left: a, right: b } = kind;
      const { op: otherOp, left: c, right: d } = kind2;
      levels.push({ kind: BothKind.Logical, first: op === otherOp, second: b, third: d });
      lhs = a;
      lhs2 = c;
    } else if (kind.kind === ExprKindTag.Unary && kind2.kind === ExprKindTag.Unary && !isUpdate(kind.op) && !isUpdate(kind2.op)) {
      const { op, operand: a } = kind;
      const { op: otherOp, operand: b } = kind2;
      levels.push({ kind: BothKind.Unary, value: op === otherOp });
      lhs = a;
      lhs2 = b;
    } else if (kind.kind === ExprKindTag.Await && kind2.kind === ExprKindTag.Await) {
      const a = kind.value;
      const b = kind2.value;
      levels.push({ kind: BothKind.Await });
      lhs = a;
      lhs2 = b;
    } else {
      break;
    }
    left2 = lhs;
    right2 = lhs2;
  }
  const kind = left2.kind();
  const kind2 = right2.kind();
  const areUpdates = kind.kind === ExprKindTag.Unary && kind2.kind === ExprKindTag.Unary;
  // `isSame` is `isSameNode`. `isSameInner` is `isSameExpression` after unwrapping `as T` and the like.
  let isSame2: boolean = isSameExpression(left2, right2) || (!areUpdates && isSame(left2.text(), right2.text()));
  let isSameInner: boolean = levels.length !== 0 && isSameInnerExpression(left2, right2);
  while (levels.length > 0) {
    const level = levels.pop();
    let holds: boolean;
    switch (level.kind) {
      case BothKind.Logical: {
        const { first: isSameOperator, second: a, third: b } = level;
        const isSameLevel = isSameOperator && isSameInner && isSameInnerExpression(a, b);
        isSame2 = isSameLevel || (isSame2 && isSameNode(a, b));
        holds = isSameLevel;
        break;
      }
      case BothKind.Unary: {
        const isSameOperator = level.value;
        holds = isSameOperator && isSameInner;
        break;
      }
      case BothKind.Await:
        holds = false;
        break;
    }
    isSameInner = holds;
    isSame2 ||= isSameInner;
  }
  return isSame2;
}
