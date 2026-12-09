"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, startsWithText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { type Expr, type ExprKind, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import {
  getBinaryOperatorPrecedence,
  getParenthesisedText,
  getPrecedence,
  isCoalesceExpression,
  isLiteral,
  isParenthesised,
} from "../../utils/ast-utils.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow ternary operators when simpler alternatives exist. */
export class NoUnneededTernary implements Value {
  constructor(readonly allowsDefaultAssignment: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.eslint("no-unneeded-ternary", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Cond]);
  }

  static new(options: Lasting<Json[]>): NoUnneededTernary {
    "use inline";
    return new NoUnneededTernary(objectBoolOr(optionsObject(options, 0), "defaultAssignment", true));
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoUnneededTernary>>): void {
    const cond = e.asCond();
    if (cond === null) return;
    const [test, yes, no] = cond;
    // oxlint looks through `as T` and the like.
    const isOxlint = cx.base.file.language.isOxlint;
    const consequent = booleanLiteral(yes);
    const alternate = booleanLiteral(no);
    if (consequent !== null && alternate !== null) {
      const gone = pinned(
        cx.report(e, UNNECESSARY_CONDITIONAL_EXPRESSION).fix((fixer: File): Pinned<Fix> | null => {
          if (isOxlint) {
            const x = consequent === alternate;
            return x ? fixerReplace(fixer, e, yes.text()) : fixerReplace<Expr, Pinned<Buf>>(fixer, e, oxlintBooleanText(test, alternate));
          }
          // Don't fix `foo() ? true : true`, which calls `foo`.
          if (consequent === alternate) return test.tag() === ExprTag.Ident ? fixerReplace(fixer, e, yes.text()) : null;
          if (alternate) return fixerReplace<Expr, Pinned<Buf>>(fixer, e, invertExpression(test));
          const booleanExpression = isBooleanExpression(test);
          return booleanExpression
            ? fixerReplace(fixer, e, getParenthesisedText(test))
            : fixerReplace<Expr, Pinned<Buf>>(fixer, e, concat(letters("!"), invertExpression(test).bytes()));
        }),
      );
      gone.drop();
      return;
    }
    if (!this.allowsDefaultAssignment) {
      const tested = (isOxlint ? getInnerExpression(test) : test).asIdent();
      const consequent = (isOxlint ? getInnerExpression(yes) : yes).asIdent();
      if (tested !== null && consequent !== null && tested.eq2(consequent)) {
        const gone = pinned(
          cx.report(e, UNNECESSARY_CONDITIONAL_ASSIGNMENT).fix((fixer: File): Pinned<Fix> => {
            if (isOxlint) {
              const test2 = slice(fixer, test.outerSpan());
              const alternate = slice(fixer, no.outerSpan());
              const primaryExpression = isPrimaryExpression(no);
              return fixerReplace<Expr, Pinned<Buf>>(
                fixer,
                e,
                primaryExpression ? concat(test2, letters(" || "), alternate) : concat(test2, letters(" || ("), alternate, letters(")")),
              );
            }
            const orPrecedence = getBinaryOperatorPrecedence(BinOp.Or);
            const shouldParenthesizeAlternate = (getPrecedence(no) < orPrecedence || isCoalesceExpression(no)) && !isParenthesised(no);
            const testText = getParenthesisedText(test);
            const text = shouldParenthesizeAlternate
              ? pinned(concat(testText, letters(" || ("), no.text(), letters(")")))
              : pinned(concat(testText, letters(" || "), getParenthesisedText(no)));
            return fixerReplace<Expr, Pinned<Buf>>(fixer, e, text);
          }),
        );
        gone.drop();
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const UNNECESSARY_CONDITIONAL_EXPRESSION: Message = Message.new(
  "unnecessaryConditionalExpression",
  "Unnecessary use of boolean literals in conditional expression.",
);

const UNNECESSARY_CONDITIONAL_ASSIGNMENT: Message = Message.new(
  "unnecessaryConditionalAssignment",
  "Unnecessary use of conditional expression for default assignment.",
);

/** The precedence of a `UnaryExpression`. */
const UNARY_PRECEDENCE: i32 = 16;

function booleanLiteral(e: Expr): boolean | null {
  "use inline";
  const kind = e.kind();
  if (kind.kind === ExprKindTag.True) return true;
  if (kind.kind === ExprKindTag.False) return false;
  return null;
}

/** ESLint's `invertExpression`: returns the text of an expression that's true when `e` is falsy. */
function invertExpression(e: Expr): Buf {
  // `<` and `>=` aren't inverses: both are false with `NaN`.
  const kind = e.kind();
  let inverse: string | null;
  matched: {
    switch (kind.kind) {
      case ExprKindTag.Binary:
        switch (kind.op) {
          case BinOp.EqEq:
            inverse = "!=";
            break matched;
          case BinOp.NotEq:
            inverse = "==";
            break matched;
          case BinOp.EqEqEq:
            inverse = "!==";
            break matched;
          case BinOp.NotEqEq:
            inverse = "===";
            break matched;
        }
        break;
    }
    inverse = null;
  }
  if (inverse !== null) {
    const operator = e.operatorSpan();
    if (operator !== null) {
      const file = e.file;
      const whole = e.span();
      return concat(slice(file, Span.new(whole.start, operator.start)), bytesNear(inverse), slice(file, Span.new(operator.end, whole.end)));
    }
  }
  const text = getParenthesisedText(e);
  if (getPrecedence(e) < UNARY_PRECEDENCE) return concat(letters("!("), text, letters(")"));
  return concat(letters("!"), text);
}

/** ESLint's `isBooleanExpression`: its value is always a boolean. */
function isBooleanExpression(e: Expr): boolean {
  const kind = e.kind();
  if (
    (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Not) ||
    (kind.kind === ExprKindTag.Binary &&
      (kind.op === BinOp.EqEq ||
        kind.op === BinOp.EqEqEq ||
        kind.op === BinOp.NotEq ||
        kind.op === BinOp.NotEqEq ||
        kind.op === BinOp.Gt ||
        kind.op === BinOp.Ge ||
        kind.op === BinOp.Lt ||
        kind.op === BinOp.Le ||
        kind.op === BinOp.In ||
        kind.op === BinOp.Instanceof))
  )
    return true;
  return false;
}

/**
 * Returns oxlint's replacement for `test ? true : false`, or with `isInverted` for `test ? false : true`. It goes by
 * `test`'s syntax, and doesn't recognize any expression in parentheses.
 */
function oxlintBooleanText(test: Expr, isInverted: boolean): Buf {
  const file = test.file;
  const sourceText = slice(file, test.outerSpan());
  const kind: ExprKind = test.isParenthesized() || test.isChainRoot() ? { kind: ExprKindTag.Missing } : test.kind();
  matched: {
    switch (kind.kind) {
      case ExprKindTag.Binary: {
        const op = kind.op;
        switch (op) {
          case BinOp.And:
          case BinOp.Or:
          case BinOp.Nullish:
          case BinOp.Comma:
            break matched;
        }
        if (!isInverted) return Buf.of(sourceText);
        const { left, right } = kind;
        const binOp = op as BinOp;
        let inverse: Bytes;
        switch (binOp) {
          case BinOp.EqEq:
            inverse = letters(" != ");
            break;
          case BinOp.EqEqEq:
            inverse = letters(" !== ");
            break;
          case BinOp.NotEq:
            inverse = letters(" == ");
            break;
          case BinOp.NotEqEq:
            inverse = letters(" === ");
            break;
          default:
            return concat(letters("!("), sourceText, letters(")"));
        }
        return concat(slice(file, left.outerSpan()), inverse, slice(file, right.outerSpan()));
      }
      case ExprKindTag.Unary:
        if (kind.op === UnOp.Not && !isInverted) return Buf.of(sourceText);
        break;
    }
  }
  const prefix = isInverted ? letters("!") : letters("!!");
  let needsNoParentheses: boolean = test.isChainRoot() && !test.isParenthesized();
  if (!needsNoParentheses) {
    switch (kind.kind) {
      case ExprKindTag.Dot:
        needsNoParentheses = !startsWithText(kind.name.bytes(), "#");
        break;
      case ExprKindTag.Ident:
      case ExprKindTag.Unary:
      case ExprKindTag.Await:
      case ExprKindTag.Call:
      case ExprKindTag.ImportCall:
      case ExprKindTag.New:
        needsNoParentheses = true;
        break;
      default:
        needsNoParentheses = false;
    }
  }
  if (needsNoParentheses) return concat(prefix, sourceText);
  return concat(prefix, letters("("), sourceText, letters(")"));
}

/** `Expression.isPrimaryExpression` */
function isPrimaryExpression(e: Expr): boolean {
  if (e.isParenthesized()) return true;
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.Fn: {
      const func = kind.value;
      return !func.isArrow();
    }
    case ExprKindTag.Ident:
    case ExprKindTag.This:
    case ExprKindTag.Class:
    case ExprKindTag.Array:
    case ExprKindTag.Object:
      return true;
    default:
      return isLiteral(e);
  }
}
