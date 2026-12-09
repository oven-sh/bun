"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { bytesNear } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { type Expr, ExprKindTag, assignOpText, binOpText } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { optionsStr } from "../../options.ts";
import { isSameMemberExpression } from "../../oxlint/same-expression.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { TokenKind, commentsBetween, commentsIn, tokensAfter } from "../../tokens/index.ts";
import {
  type TokenOrText,
  TokenOrTextKind,
  canTokensBeAdjacent2,
  getBinaryOperatorPrecedence,
  getPrecedence,
  isLiteral,
  isLogicalAssignmentOperator,
  isSameReference,
} from "../../utils/ast-utils.ts";
import { isAssignmentTarget } from "../../utils/estree-compat.ts";
import { type Cow, CowKind } from "../../../model/alloc/borrow.ts";
import { BinOp, Chain, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require or disallow assignment operator shorthand where possible. */
export class OperatorAssignment implements Value {
  constructor(readonly never_: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("operator-assignment", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Assign]);
  }

  /** `"always"`: an assignment uses the shorthand where it can. */
  verify(e: Expr, cx: Pinned<Cx<OperatorAssignment>>): void {
    "use noinline";
    const assign = e.asAssign();
    if (!(assign !== null && assign[0] === null)) return;
    const [, target, value] = assign;
    const binary = value.asBinary();
    if (binary === null) return;
    const [op, left, right] = binary;
    const isCommutative = isCommutativeOperatorWithShorthand(op);
    if (!isCommutative && !isNonCommutativeOperatorWithShorthand(op)) return;
    const replacement = assignOpText(op);
    const isOxlint = cx.base.file.language.isOxlint;
    if (isOxlint ? oxlintIsSameReference(target, left) : isSameReference(target, left, true)) {
      // Skip a default value in a destructuring assignment.
      if (isAssignmentTarget(e)) return;
      const gone = pinned(
        cx
          .report(e, REPLACED)
          .data("operator", replacement)
          .fix((fixer): Pinned<Fix> | null => {
            if (!canBeFixed(target) || !canBeFixed(left)) return null;
            const equals = e.operatorSpan();
            if (equals === null) return null;
            const operator = value.operatorSpan();
            if (operator === null) return null;
            if (commentsBetween(fixer, equals, operator).next() !== null) return null;
            const leftText = slice(fixer, Span.new(e.span().start, equals.start));
            const rightText = slice(fixer, Span.new(operator.end, value.span().end));
            return fixerReplace<Expr, Pinned<Buf>>(fixer, e, concat(leftText, bytesNear(replacement), rightText));
          }),
      );
      gone.drop();
      return;
    }
    if (
      isCommutative &&
      (isOxlint ? oxlintIsSameReference(target, right) : isSameReference(target, right, true)) &&
      !isAssignmentTarget(e)
    ) {
      // `a = b * a` isn't fixed to `a *= b`, because that changes the order of the `valueOf` calls.
      const gone = pinned(
        cx
          .report(e, REPLACED)
          .data("operator", replacement)
          .labelsWith(it => {
            it.note = { kind: CowKind.Owned, value: `Use '${replacement}' shorthand instead of '='.` } as Cow<string, string>;
          }),
      );
      gone.drop();
    }
  }

  /** `"never"`: no assignment uses the shorthand. */
  prohibit(e: Expr, cx: Pinned<Cx<OperatorAssignment>>): void {
    "use noinline";
    const assign = e.asAssign();
    if (!(assign !== null && assign[0] !== null)) return;
    const op = assign[0];
    const target = assign[1];
    const value = assign[2];
    if (isLogicalAssignmentOperator(op)) return;
    const gone = pinned(
      cx
        .report(e, UNEXPECTED)
        .data("operator", assignOpText(op))
        .fix((fixer): Pinned<Fix> | null => {
          if (!canBeFixed(target)) return null;
          const whole = e.span();
          const operator = e.operatorSpan();
          if (operator === null) return null;
          const beforeOperator = Span.new(whole.start, operator.start);
          // The comments would be duplicated.
          if (commentsIn(fixer, beforeOperator).next() !== null) return null;
          const leftText = slice(fixer, beforeOperator);
          const all = binOpText(op);
          const text = pinned(concat(leftText, letters("= "), leftText, bytesNear(all)));
          if (getPrecedence(value) <= getBinaryOperatorPrecedence(op) && !value.isParenthesized()) {
            text.add(slice(fixer, operator.between(value.span())));
            text.push(ch("("));
            text.add(value.text());
            text.push(ch(")"));
          } else {
            const next = tokensAfter(fixer, operator).withComments().next();
            if (next === null) return null;
            const punctuator: TokenOrText = {
              kind: TokenOrTextKind.Token,
              first: TokenKind.Punctuator,
              second: bytesNear(all),
            };
            if (next.raw.start === operator.end && !canTokensBeAdjacent2(punctuator, next)) text.push(ch(" "));
            text.add(slice(fixer, Span.new(operator.end, whole.end)));
          }
          return fixerReplace<Expr, Pinned<Buf>>(fixer, e, text);
        }),
    );
    gone.drop();
  }

  static new(options: Lasting<Json[]>): OperatorAssignment {
    "use inline";
    return new OperatorAssignment(optionsStr(options, 0) === "never");
  }

  onExpr(e: Expr, cx: Pinned<Cx<OperatorAssignment>>): void {
    "use inline";
    if (this.never_) {
      this.prohibit(e, cx);
      return;
    }
    const right = e.right();
    if (right !== null && right.tag() === ExprTag.Binary) this.verify(e, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const REPLACED: Message = Message.new("replaced", "Assignment (=) can be replaced with operator assignment ({{operator}}).");
const UNEXPECTED: Message = Message.new("unexpected", "Unexpected operator assignment ({{operator}}) shorthand.");

function isCommutativeOperatorWithShorthand(op: BinOp): boolean {
  "use inline";
  if (op === BinOp.Mul || op === BinOp.BitAnd || op === BinOp.BitXor || op === BinOp.BitOr) return true;
  return false;
}

function isNonCommutativeOperatorWithShorthand(op: BinOp): boolean {
  switch (op) {
    case BinOp.Add:
    case BinOp.Sub:
    case BinOp.Div:
    case BinOp.Rem:
    case BinOp.Shl:
    case BinOp.Shr:
    case BinOp.UShr:
    case BinOp.Pow:
      return true;
    default:
      return false;
  }
}

/** True if evaluating `e` once instead of twice, or the reverse, runs the same getters, setters and `toString` calls. */
function canBeFixed(e: Expr): boolean {
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.Ident:
      return true;
    case ExprKindTag.Dot:
      if (kind.chain === Chain.No) {
        const kind2 = kind.obj.kind();
        return kind2.kind === ExprKindTag.Ident || kind2.kind === ExprKindTag.This;
      }
      break;
    case ExprKindTag.Index:
      if (kind.chain === Chain.No) {
        const { obj, index } = kind;
        const objKind = obj.kind();
        return (objKind.kind === ExprKindTag.Ident || objKind.kind === ExprKindTag.This) && isLiteral(index);
      }
      break;
  }
  return false;
}

/** oxlint's `check_is_same_reference`. An index can be any expression, written twice: `a[i - 1] = a[i - 1] + b`. */
function oxlintIsSameReference(target: Expr, e: Expr): boolean {
  const kind = target.kind();
  if (kind.kind === ExprKindTag.Ident) {
    const name = kind.value;
    return e.asIdent()?.eq2(name) === true && !e.isParenthesized();
  }
  if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index)
    return target.tag() === e.tag() && isSameMemberExpression(target, e);
  return false;
}
