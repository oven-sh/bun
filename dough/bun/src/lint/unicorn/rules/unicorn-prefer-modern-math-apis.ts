"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { numberAbs } from "../../../../rust/formatting.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, floatOf } from "dough";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { asMemberExpression, getInnerExpression, plain, staticPropertyName } from "../../oxlint/ast-util.ts";
import { isSameExpression } from "../../oxlint/same-expression.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { fileNameOf, findName } from "../../source.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Checks for usage of legacy patterns for mathematical operations. */
export class PreferModernMathApis implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-modern-math-apis", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withBinaries([BinOp.Mul, BinOp.Div]).methodCalls(["sqrt"]);
  }

  static new(given: Lasting<Json[]>): PreferModernMathApis {
    return new PreferModernMathApis();
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new();
    if (findName(file, "log") !== null) {
      const all: Lasting<string[]> = ["LN10", "LN2", "LOG10E", "LOG2E"];
      if (all.some(x => findName(file, x) !== null)) on = on.withBinaries([BinOp.Mul, BinOp.Div]);
    }
    if (findName(file, "sqrt") !== null) on = on.withExprs([ExprTag.Call]);
    return on.copy();
  }

  start(file: File): Name | null {
    "use inline";
    return findName(file, "Math") !== null ? fileNameOf(file, "sqrt") : null;
  }

  onBinary(e: Expr, cx: Pinned<Cx<PreferModernMathApis, Name>>): void {
    const binary2 = e.asBinary();
    if (binary2 === null) return;
    const [op, left, right] = binary2;
    checkPreferLog(e, left, right, cx);
    if (op === BinOp.Mul) checkPreferLog(e, right, left, cx);
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferModernMathApis, Name>>): void {
    const callee = e.callee();
    const ident = callee !== null ? callee.memberName() : null;
    if (ident !== null && !ident.name.eq2(cx.state)) return;
    const callExpr = e.asCall();
    const arg = callExpr !== null ? argumentOfMathMethod(callExpr, "sqrt") : null;
    if (arg === null) return;
    // `a * a + b ** 2 + ..`
    let count: i32 = 0;
    const pending = pinned(new Vec<Expr>(96));
    pending.push(arg);
    while (pending.length > 0) {
      const expression = pending.pop();
      const kind = expression.kind();
      if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add) {
        const { left, right } = kind;
        pending.pushAll(left, right);
      } else if (isPow2Expression(expression)) {
        count = (count + 1) | 0;
      } else {
        return;
      }
    }
    cx.report(e, count === 1 ? PREFER_MATH_ABS : PREFER_MATH_HYPOT).drop();
  }
}

const PREFER_MATH_ABS: Message = Message.new("", "Prefer `Math.abs(x)` over alternatives");

const PREFER_MATH_HYPOT: Message = Message.new("", "Prefer `Math.hypot(\xe2\x80\xa6)` over alternatives");

const PREFER_MATH_LOG_N: Message = Message.new("", "Prefer `Math.{{good_method}}(x)` over `{{bad_method}}`");

function isMath(memberExpr: Expr): boolean {
  const memberExprObject = memberExpr.object();
  return memberExprObject !== null && getInnerExpression(memberExprObject).isIdent("Math");
}

/** The `a` in `Math.method(a)`. */
function argumentOfMathMethod(callExpr: Call, method: string): Expr | null {
  const memberExpr = asMemberExpression(callExpr.callee());
  if (memberExpr === null) return null;
  let len = callExpr.args().getLen(Expr) === 1;
  if (len) {
    const propertyName = staticPropertyName(memberExpr);
    if (propertyName === null) return null;
    len = propertyName.is(method);
  }
  let expr: Expr | null | undefined;
  if (len && isMath(memberExpr)) {
    const args = callExpr.args().first(Expr);
    expr = args !== null && args.tag() !== ExprTag.Spread ? args : null;
  } else {
    expr = undefined;
  }
  if (expr === undefined) return null;
  return expr;
}

/** `Math.log(x) * Math.LOG10E`, `Math.log(x) / Math.LN10` */
function checkPreferLog(e: Expr, log: Expr, constant: Expr, cx: Pinned<Cx<PreferModernMathApis, Name>>): void {
  const expr = plain(log);
  const callExpr = expr !== null ? expr.asCall() : null;
  if ((callExpr !== null ? argumentOfMathMethod(callExpr, "log") : null) !== null) {
    const memberExpr = asMemberExpression(constant);
    if (memberExpr !== null && isMath(memberExpr)) {
      const propertyName = staticPropertyName(memberExpr);
      const bytes = propertyName !== null ? propertyName.bytes() : null;
      const goodMethod: string | null =
        bytes !== null && (isText(bytes, "LN2") || isText(bytes, "LOG2E"))
          ? "log2"
          : bytes !== null && (isText(bytes, "LN10") || isText(bytes, "LOG10E"))
            ? "log10"
            : null;
      if (goodMethod !== null) {
        cx.report(e, PREFER_MATH_LOG_N).data("good_method", goodMethod).data<Pinned<Buf>>("bad_method", cleanString(e.text())).drop();
      }
    }
  }
}

/** `a ** 2`, `a * a` */
function isPow2Expression(expression: Expr): boolean {
  const kind = expression.kind();
  if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Pow) {
    const kind2 = kind.right.kind();
    if (kind2.kind === ExprKindTag.Number) {
      if (numberAbs(+(kind2.value - 2)) < floatOf(0x3cb0000000000000n)) return true;
    }
    return false;
  }
  if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Mul) {
    const { left, right } = kind;
    return !left.isParenthesized() && !right.isParenthesized() && isSameExpression(left, right);
  }
  return false;
}

/** Removes line breaks and collapses runs of spaces and tabs into one space. */
function cleanString(input: Bytes): Buf {
  const result = pinned(new Buf(input.length));
  let prevChar: u8 = ch(" ");
  for (const c of input) {
    if (c === 10) continue;
    const currentChar = c === 9 ? ch(" ") : c;
    if (currentChar !== ch(" ") || prevChar !== ch(" ")) result.push(currentChar);
    prevChar = currentChar;
  }
  return result.moved();
}
