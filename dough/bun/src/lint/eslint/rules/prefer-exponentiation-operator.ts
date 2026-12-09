"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { PRECEDENCE_EXPONENTIATION, asMemberExpression, getPrecedenceWithoutParentheses, parentNode } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  TokenKind,
  commentsIn,
  firstToken,
  lastToken,
  tokenAfter as tokensTokenAfter,
  tokenBefore as tokensTokenBefore,
} from "../../tokens/index.ts";
import {
  canTokensBeAdjacent,
  getBinaryOperatorPrecedence,
  getPrecedence,
  isParenthesised,
  isStartOfExpressionStatement,
  needsPrecedingSemicolon,
} from "../../utils/ast-utils.ts";
import { ReferenceTracker, TRACE_MAP_EMPTY_Unit, TraceMap, TraceMapAsTrace } from "../../utils/eslint-utils/reference-tracker.ts";
import { isOpeningBraceToken } from "../../utils/eslint-utils/token-predicate.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow the use of `Math.pow` in favor of the `**` operator. */
export class PreferExponentiationOperator implements Value {
  static get META(): Pinned<Meta> {
    return Meta.eslint("prefer-exponentiation-operator", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new(given: Lasting<Json[]>): PreferExponentiationOperator {
    return new PreferExponentiationOperator();
  }

  start(file: File): true | null {
    return file.hasExprs([ExprTag.Call]) || null;
  }

  finish(cx: Pinned<Cx<PreferExponentiationOperator>>): void {
    for (const item of ReferenceTracker.new(cx.base.file)
      .iterateGlobalReferences(new TraceMapAsTrace(boxed(TRACE_MAP)))
      .all()) {
      const node = item.expr();
      const call = item.getCall();
      if (!(node !== null && call !== null)) continue;
      // oxlint requires exactly two arguments and a literal `Math.pow`, with nothing in parentheses.
      const memberExpression = asMemberExpression(call.callee());
      const object = memberExpression !== null ? memberExpression.object() : null;
      const isLiteralMathPow = object !== null && !object.isParenthesized() && !object.isChainRoot();
      if (cx.base.file.language.isOxlint && !(isLiteralMathPow && call.args().getLen(Expr) === 2)) continue;
      cx.report(node, USE_EXPONENTIATION)
        .fix(fixer => fix(fixer, node, call))
        .drop();
    }
  }
}

const USE_EXPONENTIATION: Message = Message.new("useExponentiation", "Use the '**' operator instead of 'Math.pow'.");
const TRACE_MAP: TraceMap = TraceMap.new([["Math", TraceMap.new([["pow", TRACE_MAP_EMPTY_Unit.withCall(true)]])]]);

function precedenceOfExponentiationExpr(): i32 {
  return getBinaryOperatorPrecedence(BinOp.Pow);
}

/**
 * True if `base` needs parentheses as the left operand of `**`, which is right-associative and doesn't allow a unary
 * operator directly before it.
 */
function doesBaseNeedParens(base: Expr): boolean {
  "use inline";
  return getPrecedence(base) <= precedenceOfExponentiationExpr() || isUnaryOrAwait(base);
}

/** True for a `UnaryExpression` or an `AwaitExpression`. */
function isUnaryOrAwait(e: Expr): boolean {
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Await) return true;
  if (kind.kind === ExprKindTag.Unary) {
    const op = kind.op;
    return !(op === UnOp.PreInc || op === UnOp.PreDec || op === UnOp.PostInc || op === UnOp.PostDec);
  }
  return false;
}

/** oxlint's `needsParensForParent` */
function needsParensForParent(node: Expr): boolean {
  const parentNode2 = parentNode(node);
  if (!(parentNode2 !== null && parentNode2.kind === NodeKind.Expr)) return false;
  const parent = parentNode2.value;
  const kind = parent.kind();
  switch (kind.kind) {
    case ExprKindTag.Binary:
      if (kind.op === BinOp.Pow) return !kind.right.eq2(node);
      break;
    case ExprKindTag.As:
    case ExprKindTag.AsConst:
      return !parent.isAngleBracketAssertion();
    case ExprKindTag.Satisfies:
      return true;
    case ExprKindTag.Dot:
    case ExprKindTag.Index:
    case ExprKindTag.Call:
    case ExprKindTag.TaggedTemplate:
    case ExprKindTag.NonNull:
    case ExprKindTag.Instantiation:
      return parent.span().start === node.span().start;
  }
  return isUnaryOrAwait(parent);
}

/** oxlint's fix for `node`, which is `Math.pow(base, exponent)`. */
function fixAsOxlint(fixer: File, node: Expr, base: Expr, exponent: Expr): Fix {
  const expression = pinned(new Buf());
  let baseNeedsParens = isUnaryOrAwait(base);
  if (!baseNeedsParens) {
    const limit = PRECEDENCE_EXPONENTIATION as u8;
    const precedenceWithoutParentheses = getPrecedenceWithoutParentheses(base);
    baseNeedsParens = precedenceWithoutParentheses !== null && precedenceWithoutParentheses <= limit;
  }
  pushParenthesizedIf(expression, slice(fixer, base.outerSpan()), baseNeedsParens);
  expression.addShort(0x202a2a20n, 4);
  const limit = PRECEDENCE_EXPONENTIATION - 1;
  const precedenceWithoutParentheses = getPrecedenceWithoutParentheses(exponent);
  const exponentNeedsParens = precedenceWithoutParentheses !== null && precedenceWithoutParentheses <= limit;
  pushParenthesizedIf(expression, slice(fixer, exponent.outerSpan()), exponentNeedsParens);
  const replacement = pinned(new Buf());
  pushParenthesizedIf(replacement, expression.bytes(), needsParensForParent(node));
  return fixerReplace<Expr, Pinned<Buf>>(fixer, node, replacement);
}

function doesExponentNeedParens(exponent: Expr): boolean {
  "use inline";
  return getPrecedence(exponent) < precedenceOfExponentiationExpr();
}

/** True if a `**` expression in place of `node` would need parentheses. */
function doesExponentiationExpressionNeedParens(node: Expr): boolean {
  // ESLint compares the parent's operand, arguments and property with the call, and never finds it there if the call
  // is wrapped in a `ChainExpression`.
  const isInChainExpression = node.isChainRoot();
  const parent = node.parent();
  let needsParens: boolean;
  if (parent.kind === NodeKind.Class) {
    const class_ = parent.value;
    // Not for a decorator.
    needsParens = class_.extends()?.eq2(node) === true;
  } else if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    const kind = parent2.kind();
    matched: {
      let call: Call;
      switch (kind.kind) {
        case ExprKindTag.Binary: {
          const { op, right } = kind;
          needsParens = op === BinOp.Pow && (!right.eq2(node) || isInChainExpression);
          break matched;
        }
        case ExprKindTag.Call:
          call = kind.value;
          break;
        case ExprKindTag.New:
          call = kind.value;
          break;
        case ExprKindTag.TaggedTemplate:
          needsParens = kind.value.callee().eq2(node);
          break matched;
        case ExprKindTag.Index:
          needsParens = kind.obj.eq2(node) || isInChainExpression;
          break matched;
        case ExprKindTag.As:
        case ExprKindTag.AsConst:
          // ESLint goes by the type's name, which ends in `Expression` for `TSAsExpression` but not for
          // `TSTypeAssertion`.
          needsParens = !parent2.isAngleBracketAssertion();
          break matched;
        case ExprKindTag.Unary:
        case ExprKindTag.Await:
        case ExprKindTag.ImportCall:
        case ExprKindTag.Dot:
        case ExprKindTag.Satisfies:
        case ExprKindTag.NonNull:
        case ExprKindTag.Instantiation:
          needsParens = true;
          break matched;
        default:
          needsParens = false;
          break matched;
      }
      needsParens = call.callee().eq2(node) || isInChainExpression;
    }
  } else {
    needsParens = false;
  }
  return needsParens && !isParenthesised(node);
}

function pushParenthesizedIf(out: Pinned<Buf>, text: Bytes, shouldParenthesize: boolean): void {
  "use inline";
  if (shouldParenthesize) out.push(ch("("));
  out.add(text);
  if (shouldParenthesize) out.push(ch(")"));
}

function fix(fixer: File, node: Expr, call: Call): Pinned<Fix> | null {
  const args = call.args();
  const base = args.get(0, Expr);
  const exponent = args.get(1, Expr);
  const len = args.getLen(Expr);
  if (!(base !== null && exponent !== null && len === 2)) return null;
  if (base.tag() === ExprTag.Spread || exponent.tag() === ExprTag.Spread || commentsIn(fixer, node).next() !== null) return null;
  if (fixer.language.isOxlint) return fixAsOxlint(fixer, node, base, exponent);
  const shouldParenthesizeBase = doesBaseNeedParens(base);
  const shouldParenthesizeExponent = doesExponentNeedParens(exponent);
  const isStart = isStartOfExpressionStatement(node);
  let shouldParenthesizeAll = doesExponentiationExpressionNeedParens(node);
  const firstTokenOfBase = firstToken(fixer, base);
  if (firstTokenOfBase === null) return null;
  // A statement that starts with `function`, `class` or `{` isn't an expression statement.
  if (!shouldParenthesizeAll && !shouldParenthesizeBase && isStart) {
    const holds =
      isOpeningBraceToken(firstTokenOfBase) ||
      firstTokenOfBase.isKeyword("function") ||
      firstTokenOfBase.isKeyword("class") ||
      ((firstTokenOfBase.raw.kind === TokenKind.Identifier || firstTokenOfBase.raw.kind === TokenKind.Keyword) &&
        firstTokenOfBase.is("async") &&
        tokensTokenAfter(fixer, firstTokenOfBase)?.isKeyword("function") === true);
    shouldParenthesizeAll = holds;
  }
  let prefix: string = "";
  let suffix: string = "";
  if (!shouldParenthesizeAll) {
    // a+Math.pow(++b, c) -> a+ ++b**c
    if (!shouldParenthesizeBase) {
      const tokenBefore = tokensTokenBefore(fixer, node);
      if (tokenBefore !== null && tokenBefore.raw.end === node.span().start && !canTokensBeAdjacent(tokenBefore, firstTokenOfBase))
        prefix = " ";
    }
    // Math.pow(a, b)in c -> a**b in c
    if (!shouldParenthesizeExponent) {
      const tokenAfter = tokensTokenAfter(fixer, node);
      if (tokenAfter !== null && tokenAfter.raw.start === node.span().end) {
        const left = lastToken(fixer, exponent);
        if (left === null) return null;
        if (!canTokensBeAdjacent(left, tokenAfter)) suffix = " ";
      }
    }
  }
  const expression = pinned(new Buf());
  pushParenthesizedIf(expression, base.text(), shouldParenthesizeBase);
  expression.addShort(0x2a2an, 2);
  pushParenthesizedIf(expression, exponent.text(), shouldParenthesizeExponent);
  const continuesPreviousLine =
    shouldParenthesizeAll ||
    (expression.length > 0 &&
      (expression.room[0] === 40 || expression.room[0] === 91 || expression.room[0] === 47 || expression.room[0] === 96));
  if (prefix === "" && isStart && continuesPreviousLine && needsPrecedingSemicolon(node)) prefix = ";";
  const replacement = pinned(Buf.ofText(prefix));
  pushParenthesizedIf(replacement, expression.bytes(), shouldParenthesizeAll);
  replacement.addText(suffix);
  return fixerReplace<Expr, Pinned<Buf>>(fixer, node, replacement);
}
