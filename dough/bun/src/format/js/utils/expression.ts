"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import { type Expr, ExprKindTag } from "../../../lint/ast/expr.ts";
import { Successors } from "../../../model/core/iter/sources/successors.ts";
import { BinOp, UnOp } from "../../../sema/hir.ts";

/**
 * The expression that `e` starts with, if any: the `a` in `a.b`, `a()`, `a + b`, `a = b`, `a ? b : c`, `a, b`, `a as
 * T`, `a!`, `a++`, `` a`b` ``. Prettier's `hasNakedLeftSide` and `getLeftSide`.
 *
 * In ESTree the left side of an assignment and the operand of `++` aren't expressions. Check
 * `ExpressionLeftSide.isAssignmentTarget` to tell them apart.
 */
export class ExpressionLeftSide implements Value {
  constructor(
    readonly expr: Expr,
    /** It is, or is on the left edge of, the target of an assignment or `++`. */
    readonly isAssignmentTarget: boolean,
  ) {}

  static from(expr: Expr): ExpressionLeftSide {
    return new ExpressionLeftSide(expr, false);
  }

  /** The last expression down `expression`'s left edge that ESTree calls an `Expression`. */
  static leftmost(expression: Expr): Expr {
    const iterator = pinned(ExpressionLeftSide.from(expression).iter());
    let sum: Expr | null = null;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (next.isAssignmentTarget) continue;
      sum = next.expr;
    }
    return sum ?? expression;
  }

  left(): ExpressionLeftSide | null {
    if (this.isAssignmentTarget) {
      const kind = this.expr.kind();
      switch (kind.kind) {
        case ExprKindTag.As:
          return new ExpressionLeftSide(kind.expr, false);
        case ExprKindTag.AsConst: {
          const expr = kind.value;
          return new ExpressionLeftSide(expr, false);
        }
        case ExprKindTag.Satisfies:
          return new ExpressionLeftSide(kind.expr, false);
        case ExprKindTag.NonNull: {
          const expr = kind.value;
          return new ExpressionLeftSide(expr, false);
        }
        case ExprKindTag.Dot:
          return new ExpressionLeftSide(kind.obj, false);
        case ExprKindTag.Index:
          return new ExpressionLeftSide(kind.obj, false);
        default:
          return null;
      }
    }
    const kind = this.expr.kind();
    switch (kind.kind) {
      case ExprKindTag.Binary:
        if (kind.op === BinOp.Comma) {
          const list = pinned(this.expr.sequence());
          return list.length > 0 ? new ExpressionLeftSide(list.room[0], false) : null;
        }
        if (kind.op === BinOp.In && kind.left.kind().kind === ExprKindTag.PrivateIdentifier) return null;
        return new ExpressionLeftSide(kind.left, false);
      case ExprKindTag.Dot:
        return new ExpressionLeftSide(kind.obj, false);
      case ExprKindTag.Index:
        return new ExpressionLeftSide(kind.obj, false);
      case ExprKindTag.TaggedTemplate: {
        const call = kind.value;
        const expr = call.callee();
        return new ExpressionLeftSide(expr, false);
      }
      case ExprKindTag.Call: {
        const call = kind.value;
        const expr = call.callee();
        return new ExpressionLeftSide(expr, false);
      }
      case ExprKindTag.Cond:
        return new ExpressionLeftSide(kind.test, false);
      case ExprKindTag.As:
        if (this.expr.isAngleBracketAssertion()) return null;
        return new ExpressionLeftSide(kind.expr, false);
      case ExprKindTag.AsConst: {
        if (this.expr.isAngleBracketAssertion()) return null;
        const expr = kind.value;
        return new ExpressionLeftSide(expr, false);
      }
      case ExprKindTag.Satisfies:
        return new ExpressionLeftSide(kind.expr, false);
      case ExprKindTag.NonNull: {
        const expr = kind.value;
        return new ExpressionLeftSide(expr, false);
      }
      case ExprKindTag.Assign:
        return new ExpressionLeftSide(kind.target, true);
      case ExprKindTag.Unary:
        if (kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) return new ExpressionLeftSide(kind.operand, true);
        break;
    }
    return null;
  }

  /** Itself, then what it starts with, and so on. */
  iter(): Successors<ExpressionLeftSide> {
    "use inline";
    return new Successors<ExpressionLeftSide>(this, it => it.left());
  }
}
