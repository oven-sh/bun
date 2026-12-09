"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { isNumber0, mayHaveSideEffects, padFixWithTokenBoundary } from "../unicorn.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const OPERATORS: [BinOp, BinOp, BinOp, BinOp] = [BinOp.BitOr, BinOp.Shr, BinOp.Shl, BinOp.BitXor];
const ON_TABLE_19: Lasting<BinOp[]> = [OPERATORS[0], OPERATORS[1], OPERATORS[2], OPERATORS[3]];

/** Enforce the use of `Math.trunc` instead of bitwise operators. */
export class PreferMathTrunc implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-math-trunc", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withUnaries([UnOp.BitNot]).withBinaries(ON_TABLE_19).withExprs([ExprTag.Assign]);
  }

  static new(given: Lasting<Json[]>): PreferMathTrunc {
    return new PreferMathTrunc();
  }

  onUnary(e: Expr, cx: Pinned<Cx<PreferMathTrunc>>): void {
    const inner = e.operand();
    if (inner !== null && !inner.isParenthesized()) {
      const argument = bitwiseNotArgument(inner);
      if (argument !== null && (argument.isParenthesized() || bitwiseNotArgument(argument) === null)) {
        report(e, "~", argument.outerSpan(), false, cx);
      }
    }
  }

  onBinary(e: Expr, cx: Pinned<Cx<PreferMathTrunc>>): void {
    const binary2 = e.asBinary();
    if (binary2 !== null) {
      const [op, left, right] = binary2;
      if (isNumber0(right)) {
        let badOp: string;
        switch (op) {
          case BinOp.BitOr:
            badOp = "|";
            break;
          case BinOp.Shr:
            badOp = ">>";
            break;
          case BinOp.Shl:
            badOp = "<<";
            break;
          default:
            badOp = "^";
        }
        report(e, badOp, left.outerSpan(), false, cx);
      }
    }
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferMathTrunc>>): void {
    const assign = e.asAssign();
    if (assign !== null && assign[0] !== null) {
      const [op, target, value] = assign;
      let badOp: string;
      switch (op) {
        case BinOp.BitOr:
          badOp = "|=";
          break;
        case BinOp.Shr:
          badOp = ">>=";
          break;
        case BinOp.Shl:
          badOp = "<<=";
          break;
        case BinOp.BitXor:
          badOp = "^=";
          break;
        default:
          return;
      }
      if (isNumber0(value)) report(e, badOp, target.span(), true, cx);
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_MATH_TRUNC: Message = Message.new("", "Prefer `Math.trunc()` over instead of `{{bad_op}} 0`.");

/** The `a` in `~a`. */
function bitwiseNotArgument(e: Expr): Expr | null {
  const operand = e.operand();
  return operand !== null && e.unaryOp() === UnOp.BitNot ? operand : null;
}

/** With `isAssignment`, `x |= 0` becomes `x = Math.trunc(x)`. Otherwise `x | 0` and `~~x` become `Math.trunc(x)`. */
function report(e: Expr, badOp: string, argument: Span, isAssignment: boolean, cx: Pinned<Cx<PreferMathTrunc>>): void {
  const gone = pinned(
    cx
      .report(e, PREFER_MATH_TRUNC)
      .data("bad_op", badOp)
      .suggest(PREFER_MATH_TRUNC, (fixer): Pinned<Fix> | null => {
        if (isAssignment) {
          const target = e.left();
          if (target === null || targetMayHaveSideEffects(target)) return null;
        }
        const argument2 = slice(fixer, argument);
        const replacement = isAssignment
          ? pinned(concat(argument2, letters(" = Math.trunc("), argument2, letters(")")))
          : pinned(concat(letters("Math.trunc("), argument2, letters(")")));
        padFixWithTokenBoundary(fixer.hir.text, e.span(), replacement);
        return fixerReplace<Expr, Pinned<Buf>>(fixer, e, replacement);
      }),
  );
  gone.drop();
}

/** True if evaluating the assignment target can have side effects, so it must not be written twice. */
function targetMayHaveSideEffects(target: Expr): boolean {
  const kind = target.kind();
  switch (kind.kind) {
    case ExprKindTag.Ident:
      return false;
    case ExprKindTag.Dot:
      return mayHaveSideEffects(kind.obj);
    case ExprKindTag.Index: {
      const { obj, index } = kind;
      return mayHaveSideEffects(obj) || mayHaveSideEffects(index);
    }
    default:
      return true;
  }
}
