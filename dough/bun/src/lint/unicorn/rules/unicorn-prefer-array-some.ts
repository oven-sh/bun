"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { NOTHING, isText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { numberAbs } from "../../../../rust/formatting.ts";
import { pinned } from "../../../../rust/vec.ts";
import { floatOf, letters } from "dough";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove, fixerReplace } from "../../fix.ts";
import { callExprMethodCalleeInfo, isMethodCall, staticPropertyInfo, staticPropertyName } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { findName } from "../../source.ts";
import { Span } from "../../span.ts";
import { isBooleanNode } from "../unicorn.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Prefer using `Array#some()` over various alternatives. */
export class PreferArraySome implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-array-some", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new()
      .methodCalls(["find", "findLast"])
      .withBinaries([BinOp.NotEqEq, BinOp.NotEq, BinOp.Gt, BinOp.EqEqEq, BinOp.EqEq, BinOp.Ge, BinOp.Lt]);
  }

  static new(given: Lasting<Json[]>): PreferArraySome {
    return new PreferArraySome();
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new();
    if (findName(file, "find") !== null || findName(file, "findLast") !== null) on = on.withExprs([ExprTag.Call]);
    if (findName(file, "findIndex") !== null || findName(file, "findLastIndex") !== null)
      on = on.withBinaries([BinOp.NotEqEq, BinOp.NotEq, BinOp.Gt, BinOp.EqEqEq, BinOp.EqEq, BinOp.Ge, BinOp.Lt]);
    if (findName(file, "filter") !== null && findName(file, "length") !== null) on = on.withBinaries([BinOp.Gt, BinOp.NotEqEq]);
    return on.copy();
  }

  start(given: File): Pinned<AncestorMemo<boolean>> | null {
    return AncestorMemo.default();
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferArraySome, Pinned<AncestorMemo<boolean>>>>): void {
    checkFind(this, e, cx);
  }

  onBinary(e: Expr, cx: Pinned<Cx<PreferArraySome, Pinned<AncestorMemo<boolean>>>>): void {
    checkFindIndex(this, e, cx);
    const binaryOp = e.binaryOp();
    if (binaryOp !== null && (binaryOp === BinOp.Gt || binaryOp === BinOp.NotEqEq)) checkFilterLength(this, e, cx);
  }
}

const OVER_METHOD: Message = Message.new("", "Prefer `.some(\xe2\x80\xa6)` over `.find(\xe2\x80\xa6)` or `.findLast(\xe2\x80\xa6)`.");
const NON_ZERO_FILTER: Message = Message.new("", "Prefer `.some(\xe2\x80\xa6)` over non-zero length check from `.filter(\xe2\x80\xa6)`.");

const NEGATIVE_ONE_OR_ZERO_FILTER: Message = Message.new(
  "",
  "Prefer `.some(\xe2\x80\xa6)` over `.findIndex(\xe2\x80\xa6)` or `.findLastIndex(\xe2\x80\xa6)`.",
);

const REPLACE_FILTER_LENGTH: Message = Message.new("", "Replace `.filter(\xe2\x80\xa6).length` with `.some(\xe2\x80\xa6)`");

/** The span of the method's name, for a callee that's plainly `a.name` or `a["name"]`. */
function targetSpan(call: Call): Span | null {
  const callee = call.callee();
  const propertyInfo = staticPropertyInfo(callee);
  const span = propertyInfo !== null && !callee.isParenthesized() ? propertyInfo : null;
  return span !== null ? span[0] : null;
}

/** A call that isn't a whole optional chain. */
function asCallExpression(e: Expr): Call | null {
  const call = e.asCall();
  return call !== null && !e.isChainRoot() ? call : null;
}

function isRawZero(e: Expr): boolean {
  return e.tag() === ExprTag.Number && !e.isParenthesized() && isText(e.text(), "0");
}

/** `.find(…)`, `.findLast(…)` */
function checkFind(given: PreferArraySome, e: Expr, cx: Pinned<Cx<PreferArraySome, Pinned<AncestorMemo<boolean>>>>): void {
  const call = e.asCall();
  if (call === null) return;
  if (!isMethodCall(call, null, ["find", "findLast"], 1, 2)) return;
  const nullishComparison = findNullishComparisonParent(e);
  if (nullishComparison === null && !isBooleanNode(e, cx.state)) return;
  const exprMethodCalleeInfo = callExprMethodCalleeInfo(call);
  if (exprMethodCalleeInfo === null) return;
  const span = exprMethodCalleeInfo[0];
  const gone = pinned(
    cx.report(span, OVER_METHOD).suggest(OVER_METHOD, (fixer): Pinned<Fix> | null => {
      const target = targetSpan(call);
      if (target === null) return null;
      if (nullishComparison === null) return pinned(fixerReplace(fixer, target, "some"));
      const [comparison, shouldNegate] = nullishComparison;
      const left = e.outerSpan();
      const negation = shouldNegate ? letters("!") : NOTHING;
      const before = slice(fixer, Span.before(left.start, target));
      const after = slice(fixer, Span.after(target, left.end));
      return fixerReplace<Expr, Pinned<Buf>>(fixer, comparison, concat(negation, before, letters("some"), after));
    }),
  );
  gone.drop();
}

/** The `e == null` that contains `e`, and whether it's true when nothing is found. */
function findNullishComparisonParent(e: Expr): [Expr, boolean] | null {
  const parent = nodeAsExpr(e.parent());
  if (!(parent !== null && !e.isChainRoot())) return null;
  const kind = parent.kind();
  if (kind.kind !== ExprKindTag.Binary) return null;
  const op = kind.op;
  const kind2 = kind.right.kind();
  let isStrictAllowed: boolean;
  if (kind2.kind === ExprKindTag.Ident && kind2.value.is("undefined")) isStrictAllowed = true;
  else if (kind2.kind === ExprKindTag.Null) isStrictAllowed = false;
  else return null;
  switch (op) {
    case BinOp.EqEq:
      return [parent, true];
    case BinOp.NotEq:
      return [parent, false];
    case BinOp.EqEqEq:
      if (isStrictAllowed) return [parent, true];
      break;
    case BinOp.NotEqEq:
      if (isStrictAllowed) return [parent, false];
      break;
  }
  return null;
}

/** `.findIndex(…) !== -1`, `.findIndex(…) >= 0` */
function checkFindIndex(given: PreferArraySome, e: Expr, cx: Pinned<Cx<PreferArraySome, Pinned<AncestorMemo<boolean>>>>): void {
  const binary = e.asBinary();
  if (binary === null) return;
  const [op, left, right] = binary;
  const call = asCallExpression(left);
  if (call === null) return;
  let isCompared: boolean;
  if (op === BinOp.Ge || op === BinOp.Lt) {
    isCompared = isRawZero(right);
  } else {
    const kind = right.kind();
    let holds: boolean = false;
    if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Minus) {
      const operand = kind.operand;
      if (!operand.isParenthesized()) {
        const kind = operand.kind();
        if (kind.kind === ExprKindTag.Number && numberAbs(+(kind.value - 1)) < floatOf(0x3cb0000000000000n)) holds = true;
      }
    }
    isCompared = holds && isSomeAnd(call.args().first(Expr), args => args.tag() !== ExprTag.Spread);
  }
  if (isCompared && isMethodCall(call, null, ["findIndex", "findLastIndex"], null, 1)) {
    const exprMethodCalleeInfo = callExprMethodCalleeInfo(call);
    if (exprMethodCalleeInfo !== null) {
      const span = exprMethodCalleeInfo[0];
      cx.report(span, NEGATIVE_ONE_OR_ZERO_FILTER).drop();
    }
  }
}

/** `.filter(…).length > 0`, `.filter(…).length !== 0` */
function checkFilterLength(given: PreferArraySome, e: Expr, cx: Pinned<Cx<PreferArraySome, Pinned<AncestorMemo<boolean>>>>): void {
  const binary = e.asBinary();
  if (binary === null) return;
  const [, left, right] = binary;
  if (!isRawZero(right) || left.isChainRoot() || staticPropertyName(left)?.is("length") !== true) return;
  const filter = left.object();
  if (filter === null) return;
  const call = asCallExpression(filter);
  if (call === null) return;
  if (!isMethodCall(call, null, ["filter"], null, null)) return;
  const it = call.args().first(Expr);
  if (it === null || it.tag() === ExprTag.Spread || isNodeValueNotFunction(it)) return;
  const exprMethodCalleeInfo = callExprMethodCalleeInfo(call);
  if (exprMethodCalleeInfo === null) return;
  const span = exprMethodCalleeInfo[0];
  const gone = pinned(
    cx.report(span, NON_ZERO_FILTER).suggest(REPLACE_FILTER_LENGTH, (fixer): [Pinned<Fix>, Pinned<Fix>] | null => {
      const at = targetSpan(call);
      if (at === null) return null;
      return [pinned(fixerReplace(fixer, at, "some")), pinned(fixerRemove(fixer, Span.after(filter.span(), e.span().end)))];
    }),
  );
  gone.drop();
}

function isNodeValueNotFunction(e: Expr): boolean {
  if (e.isParenthesized()) return false;
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.Binary: {
      const { op, left } = kind;
      return op !== BinOp.Comma && left.tag() !== ExprTag.PrivateIdentifier;
    }
    case ExprKindTag.Ident:
      return kind.value.is("undefined");
    case ExprKindTag.Array:
    case ExprKindTag.Class:
    case ExprKindTag.Object:
    case ExprKindTag.Template:
    case ExprKindTag.Unary:
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Null:
    case ExprKindTag.Number:
    case ExprKindTag.BigInt:
    case ExprKindTag.Regex:
    case ExprKindTag.String:
    case ExprKindTag.Assign:
    case ExprKindTag.Await:
    case ExprKindTag.New:
    case ExprKindTag.TaggedTemplate:
    case ExprKindTag.This:
      return true;
    default:
      return false;
  }
}
