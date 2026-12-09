"use on demand";
"use among threads";
import { NOTHING, isSame, isText } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitOf, ch } from "dough";
import { Expr, ExprKindTag, getValueOfExprKind, getValueOfExprKind_2 } from "../../ast/expr.ts";
import type { Iter } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove } from "../../fix.ts";
import { asMemberExpression, getInnerExpression, staticPropertyName } from "../../oxlint/ast-util.ts";
import { isSameExpression } from "../../oxlint/same-expression.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { LENGTH_BIT } from "../../tables.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const SLICE_OR_AT_ETC_BITS: Lasting<u32[]> = bitsOfNames(["slice", "at", "splice", "subarray", "toSpliced"]);

/** Prefer using a negative index over `.length - index` when possible. */
export class PreferNegativeIndex implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-negative-index", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return PREFER_NEGATIVE_INDEX_ON;
  }

  static new(given: Lasting<Json[]>): PreferNegativeIndex {
    return new PreferNegativeIndex();
  }

  narrow(file: File): On {
    if (mentionsBit(file, LENGTH_BIT) && SLICE_OR_AT_ETC_BITS.some(x => mentionsBit(file, x))) return PREFER_NEGATIVE_INDEX_ON.copy();
    return On.new();
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferNegativeIndex>>): void {
    unicornPreferNegativeIndexCheck(this, e, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_NEGATIVE_INDEX: Message = Message.new("", "Prefer negative index over `.length - index` when possible.");

const enum TypeOptions {
  String,
  Array,
  TypedArray,
  Literal,
  Unknown,
}

const PREFER_NEGATIVE_INDEX_ON: Pinned<On> = On.new().methodCalls(["slice", "at", "splice", "subarray", "toSpliced", "call", "apply"]);

function unicornPreferNegativeIndexCheck(given: PreferNegativeIndex, e: Expr, cx: Pinned<Cx<PreferNegativeIndex>>): void {
  const callExpr = e.asCall();
  if (!(callExpr !== null && !callExpr.args().isEmpty(Expr))) return;
  const memberExpression = asMemberExpression(callExpr.callee());
  if (memberExpression === null) return;
  const f = (it: Expr): [Expr, Expr] | null => {
    const object2 = it.object();
    if (object2 === null) return null;
    return [it, object2];
  };
  const expr = f(memberExpression);
  if (expr === null) return;
  const [callee, calleeObjectExpr] = expr;
  const name = staticPropertyName(callee);
  if (name === null) return;
  // `Array.prototype.slice.call(a, ..)`
  const expression = asMemberExpression(calleeObjectExpr);
  const prototypeMethod = expression !== null && name.isAny(["call", "apply"]) ? expression : null;
  let calleeName: Name;
  let calleeType: TypeOptions;
  if (prototypeMethod !== null) {
    const calleeName2 = staticPropertyName(prototypeMethod);
    const object = prototypeMethod.object();
    if (calleeName2 !== null && object !== null) {
      calleeName = calleeName2;
      calleeType = getPrototypeCalleeType(object);
    } else {
      return;
    }
  } else {
    calleeName = name;
    calleeType = TypeOptions.Literal;
  }
  const bytes = calleeName.bytes();
  if (!(
    (calleeType === TypeOptions.String && (isText(bytes, "slice") || isText(bytes, "at"))) ||
    (calleeType === TypeOptions.TypedArray && (isText(bytes, "slice") || isText(bytes, "at") || isText(bytes, "subarray"))) ||
    (calleeType === TypeOptions.Array &&
      (isText(bytes, "slice") || isText(bytes, "at") || isText(bytes, "splice") || isText(bytes, "toSpliced"))) ||
    (calleeType === TypeOptions.Literal &&
      (isText(bytes, "slice") || isText(bytes, "at") || isText(bytes, "splice") || isText(bytes, "subarray") || isText(bytes, "toSpliced")))
  ))
    return;
  const isPrototype = prototypeMethod !== null;
  const firstArg = callExpr.args().first(Expr);
  let identifierExpr: Expr;
  if (!isPrototype) identifierExpr = calleeObjectExpr;
  else if (isPrototype && firstArg !== null && firstArg.tag() !== ExprTag.Spread) identifierExpr = firstArg;
  else return;
  const rangeIncrement = calleeName.isAny(["slice", "subarray"]) ? 2 : 1;
  const argRangeEnd = bitOf(isPrototype) + (isPrototype && name.is("apply") ? 1 : rangeIncrement);
  const memberExprs = pinned(new Vec<Expr>(64));
  const iterator: Pinned<Iter<Expr>> = callExpr.args().iter();
  let count = 0;
  while (count < argRangeEnd) {
    const argExpr: Expr | null = iterator.next(Expr);
    if (argExpr === null) break;
    count++;
    if (argExpr.isParenthesized()) continue;
    const kind = argExpr.kind();
    if (kind.kind === ExprKindTag.Binary) {
      const it = getBinaryLeftExpr(argExpr);
      if (it !== null) {
        const right = it.object();
        const expr = right !== null && isSameNode(identifierExpr, right) ? it : null;
        if (expr !== null) memberExprs.push(expr);
      }
    } else if (kind.kind === ExprKindTag.Array) {
      const elements = kind.value;
      const iterator: Pinned<Iter<Expr>> = elements.iter();
      let count = 0;
      while (count < rangeIncrement) {
        const binaryExpr: Expr | null = iterator.next(Expr);
        if (binaryExpr === null) break;
        count++;
        if (binaryExpr.isParenthesized()) continue;
        const it = getBinaryLeftExpr(binaryExpr);
        if (it === null) continue;
        const right = it.object();
        const expr = right !== null && isSameNode(identifierExpr, right) ? it : null;
        if (expr === null) continue;
        memberExprs.push(expr);
      }
    }
  }
  if (memberExprs.length === 0) return;
  // Including the space after it.
  const gone = pinned(
    cx.report(e, PREFER_NEGATIVE_INDEX).fix(fixer => {
      const all = memberExprs.all();
      const vec = pinned(new Vec<Pinned<Fix>>());
      vec.reserve(all.length);
      for (const item of all) {
        const span = item.spannedSpan();
        const at = span.end;
        vec.push(
          pinned(
            fixerRemove(
              fixer,
              at < fixer.hir.text.length && fixer.hir.text[at] === ch(" ") ? Span.new(span.start, (span.end + 1) >>> 0) : span,
            ),
          ),
        );
      }
      return vec;
    }),
  );
  gone.drop();
}

function isSameNode(left: Expr, right: Expr): boolean {
  let left2 = left;
  let right2 = right;
  for (;;) {
    if (left2.isParenthesized() || right2.isParenthesized()) return false;
    if (isSameExpression(left2, right2)) return true;
    if (left2.isChainRoot() || right2.isChainRoot()) return false;
    const kind = left2.kind();
    const kind2 = right2.kind();
    if (kind.kind === ExprKindTag.Index && kind2.kind === ExprKindTag.Index) {
      const leftIndex = kind.index;
      const rightIndex = kind2.index;
      // Only the indexes are compared, not the objects.
      left2 = leftIndex;
      right2 = rightIndex;
      continue;
    }
    if (kind.kind === ExprKindTag.String && kind2.kind === ExprKindTag.Number) {
      const string_ = kind.value;
      return isSame(string_.bytes(), right2.text());
    }
    if (kind.kind === ExprKindTag.Number && kind2.kind === ExprKindTag.String) {
      const string_ = kind2.value;
      return isSame(left2.text(), string_.bytes());
    }
    if (
      (kind.kind === ExprKindTag.Template && kind2.kind === ExprKindTag.String) ||
      (kind.kind === ExprKindTag.String && kind2.kind === ExprKindTag.Template)
    ) {
      const template =
        kind.kind === ExprKindTag.Template && kind2.kind === ExprKindTag.String
          ? getValueOfExprKind(kind)
          : kind.kind === ExprKindTag.String && kind2.kind === ExprKindTag.Template
            ? getValueOfExprKind(kind2)
            : unreachable();
      const string_ =
        kind.kind === ExprKindTag.Template && kind2.kind === ExprKindTag.String
          ? getValueOfExprKind_2(kind2)
          : kind.kind === ExprKindTag.String && kind2.kind === ExprKindTag.Template
            ? getValueOfExprKind_2(kind)
            : unreachable();
      return template.asStatic()?.eq2(string_) === true;
    }
    return false;
  }
}

function getPrototypeCalleeType(expression: Expr): TypeOptions {
  if (expression.isParenthesized() || expression.isChainRoot()) return TypeOptions.Unknown;
  const kind = expression.kind();
  switch (kind.kind) {
    case ExprKindTag.Array:
      return TypeOptions.Array;
    case ExprKindTag.String:
      return TypeOptions.String;
    case ExprKindTag.Dot: {
      const obj = kind.obj;
      if (kind.name.name.is("prototype")) {
        const ident = getInnerExpression(obj).asIdent();
        const bytes = ident !== null ? ident.bytes() : null;
        const bytes2 = bytes ?? NOTHING;
        if (isText(bytes2, "String")) return TypeOptions.String;
        if (isText(bytes2, "Array")) return TypeOptions.Array;
        if (
          isText(bytes2, "Int8Array") ||
          isText(bytes2, "Uint8Array") ||
          isText(bytes2, "Uint8ClampedArray") ||
          isText(bytes2, "Int16Array") ||
          isText(bytes2, "Uint16Array") ||
          isText(bytes2, "Int32Array") ||
          isText(bytes2, "Uint32Array") ||
          isText(bytes2, "Float32Array") ||
          isText(bytes2, "Float64Array") ||
          isText(bytes2, "BigInt64Array") ||
          isText(bytes2, "BigUint64Array") ||
          isText(bytes2, "ArrayBuffer")
        )
          return TypeOptions.TypedArray;
        return TypeOptions.Unknown;
      }
      break;
    }
  }
  return TypeOptions.Unknown;
}

/** The `a.length` in `a.length - 1 - 2`, where no number is 0. `binaryExpr` must not be parenthesized. */
function getBinaryLeftExpr(binaryExpr: Expr): Expr | null {
  let at = binaryExpr;
  for (;;) {
    const kind = at.kind();
    if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.Sub)) break;
    const { left, right } = kind;
    const rightKind = right.kind();
    if (!(rightKind.kind === ExprKindTag.Number && rightKind.value !== 0) || right.isParenthesized()) return null;
    // Looks through at most one pair of parentheses.
    if (left.tag() === ExprTag.Binary) {
      const rest = left.parens();
      if (rest.length <= 1) {
        at = left;
        continue;
      }
    }
    let holds: boolean = !left.isParenthesized() && !left.isChainRoot();
    if (holds) {
      const kind = left.kind();
      holds = kind.kind === ExprKindTag.Dot && kind.name.name.is("length");
    }
    return holds ? left : null;
  }
  return null;
}
