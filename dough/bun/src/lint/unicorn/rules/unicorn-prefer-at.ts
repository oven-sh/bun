"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, isSame, isText, kept } from "../../../../rust/bytes.ts";
import { holdsFor, isSomeAnd } from "../../../../rust/core.ts";
import { numberAbs, numberFract } from "../../../../rust/formatting.ts";
import { i64OfFloat } from "../../../../rust/integers.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { floatOf, i64, letters, wrapI64 } from "dough";
import { trimUnicodeWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Ident } from "../../ast/name.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectBoolOr, objectStrings, optionsObject } from "../../options.ts";
import { PRECEDENCE_MEMBER, getInnerExpression, getMemberExpr, getPrecedence } from "../../oxlint/ast-util.ts";
import { isSameExpression, isSameInnerExpression } from "../../oxlint/same-expression.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Declaration, declarationNode, newDeclaration, variables } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { commentsIn } from "../../tokens/index.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { BinOp, ExprTag, UnOp, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const LENGTH_OR_SLICE_BITS: Lasting<u32[]> = bitsOfNames(["length", "slice"]);
const CHAR_AT_OR_SUBSTRING_ETC_BITS: Lasting<u32[]> = bitsOfNames(["charAt", "substring", "slice", "last"]);

/** Prefer the `Array#at()` and `String#at()` methods for index access. */
export class PreferAt implements Value {
  constructor(
    readonly checkAllIndexAccess: boolean,
    readonly getLastElementFunctions: Pinned<Vec<Bytes>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-at", Kind.Suggestion).withFixable(Fixable.Code).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Index]).methodCalls(METHODS);
  }

  static new(options: Lasting<Json[]>): PreferAt {
    const options2 = optionsObject(options, 0);
    const all = objectStrings(options2, "getLastElementFunctions").all();
    const checkAllIndexAccess = objectBoolOr(options2, "checkAllIndexAccess", false);
    const getLastElementFunctions = pinned(new Vec<Bytes>());
    for (const item of all) {
      const rest = trimUnicodeWhitespace(bytesNear(item));
      if (rest.length === 0) continue;
      getLastElementFunctions.push(kept(rest));
    }
    return new PreferAt(checkAllIndexAccess, getLastElementFunctions);
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new();
    if (this.checkAllIndexAccess || LENGTH_OR_SLICE_BITS.some(x => mentionsBit(file, x))) on = on.withExprs([ExprTag.Index]);
    if (CHAR_AT_OR_SUBSTRING_ETC_BITS.some(x => mentionsBit(file, x))) on = on.methodCalls(METHODS);
    return on.copy();
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferAt>>): void {
    const tag = e.tag();
    if (tag === ExprTag.Index) {
      // `a[0]`, `a[a.length - 1]`
      const isCandidate =
        this.checkAllIndexAccess ||
        isSomeAnd(e.index(), it => holdsFor(getInnerExpression(it).tag(), tag => tag === ExprTag.Number || tag === ExprTag.Binary));
      if (isCandidate && !isAssignmentTarget(e)) {
        this.handleComputedMember(e, cx);
        return;
      }
      return;
    }
    if (tag === ExprTag.Call) {
      const callExpr = e.asCall();
      if (callExpr !== null) {
        const staticMember = asStaticMember(callExpr.callee());
        if (staticMember !== null && !isAssignmentTarget(e)) this.checkCallExpression(e, callExpr, staticMember, cx);
      }
    }
  }

  handleComputedMember(e: Expr, cx: Pinned<Cx<PreferAt>>): void {
    const index2 = e.asIndex();
    if (index2 === null) return;
    const [obj, index] = index2;
    if (isNumber0(index)) {
      const innerExpression = getInnerExpression(obj);
      const expr = !innerExpression.isChainRoot() ? innerExpression : null;
      const callExpr = expr !== null ? expr.asCall() : null;
      if (callExpr !== null) {
        const staticMember2 = asStaticMember(callExpr.callee());
        if (staticMember2 !== null && hasName(staticMember2, "slice") && checkSliceIndexAccess(callExpr, e, cx)) return;
      }
    }
    const lengthMinusPattern = extractLengthMinusPattern(index);
    if (lengthMinusPattern !== null) {
      const [object, negativeValue] = lengthMinusPattern;
      if (!object.isParenthesized() && isSameExpression(getInnerExpression(obj), object))
        unicornPreferAtReport(e, letters("[index]"), obj, e.span(), unicornPreferAtNumber(negativeValue).bytes(), cx);
      return;
    }
    if (!this.checkAllIndexAccess) return;
    const index3 = getPositiveIndex(index);
    if (index3 !== null && !isObviouslyNonArrayReceiver(obj)) {
      unicornPreferAtReport(e, letters("[index]"), obj, e.span(), unicornPreferAtNumber(index3).bytes(), cx);
      return;
    }
    // `a[b + 1]`
    const kind = getInnerExpression(index).kind();
    if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add) {
      const { left, right } = kind;
      let count = 0;
      for (const item of [left, right] as const) {
        if (getPositiveIndex(item) === null) continue;
        count++;
      }
      if (count >= 1 && !isObviouslyNonArrayReceiver(obj)) {
        if (count === 2) {
          unicornPreferAtReport(e, letters("[index]"), obj, e.span(), slice(cx.base.file, index.outerSpan()), cx);
          return;
        }
        cx.report(e, PREFER_AT).data("method", "[index]").drop();
      }
    }
  }

  checkCallExpression(e: Expr, callExpr: Call, staticMember: Expr, cx: Pinned<Cx<PreferAt>>): void {
    const kind = staticMember.kind();
    if (kind.kind !== ExprKindTag.Dot) return;
    const { obj, name } = kind;
    const bytes = name.bytes();
    if (isText(bytes, "charAt")) this.checkCharAt(e, callExpr, obj, cx);
    else if (isText(bytes, "substring")) checkSubstring(e, callExpr, name, cx);
    else if (isText(bytes, "pop") || isText(bytes, "shift")) checkSlicePopShift(e, callExpr, staticMember, cx);
    else if (isText(bytes, "last")) this.checkLodashLast(e, callExpr, obj, cx);
    // Checks `array.slice(-1)[0]` a second time, from the call.
    const parent = e.parent();
    if (parent.kind === NodeKind.Expr) {
      const computed = parent.value;
      if (!e.isParenthesized() && !e.isChainRoot()) {
        const kind = computed.kind();
        if (kind.kind === ExprKindTag.Index && isNumber0(kind.index)) checkSliceIndexAccess(callExpr, computed, cx);
      }
    }
  }

  checkCharAt(e: Expr, callExpr: Call, objectOfMethod: Expr, cx: Pinned<Cx<PreferAt>>): void {
    const arg = callExpr.args().first(Expr);
    if (!(arg !== null && arg.tag() !== ExprTag.Spread)) return;
    if (callExpr.isOptional() || callExpr.args().getLen(Expr) !== 1) return;
    const lengthMinusPattern = extractLengthMinusPattern(arg);
    let index: i64 | null;
    done: {
      if (lengthMinusPattern !== null) {
        const [object, negativeValue] = lengthMinusPattern;
        if (!object.isParenthesized() && isSameExpression(getInnerExpression(objectOfMethod), object)) {
          index = negativeValue;
          break done;
        }
      }
      if (this.checkAllIndexAccess) index = getPositiveIndex(arg);
      else return;
    }
    if (index !== null) {
      unicornPreferAtReport(e, letters("charAt()"), objectOfMethod, e.span(), unicornPreferAtNumber(index).bytes(), cx);
      return;
    }
    cx.report(e, PREFER_AT).data("method", "charAt()").drop();
  }

  /** `_.last(array)` */
  checkLodashLast(e: Expr, callExpr: Call, objectOfMethod: Expr, cx: Pinned<Cx<PreferAt>>): void {
    const name = getInnerExpression(objectOfMethod).asIdent();
    if (name === null) return;
    const arg = callExpr.args().first(Expr);
    if (!(arg !== null && arg.tag() !== ExprTag.Spread && callExpr.args().getLen(Expr) === 1)) return;
    if (!name.isAny(["_", "lodash", "underscore"]) && !this.getLastElementFunctions.all().some(x => isSame(x, name.bytes()))) return;
    const report = pinned(cx.report(e, PREFER_AT).data<Pinned<Buf>>("method", concat(name.bytes(), letters(".last()"))));
    let reportLives = true;
    try {
      if (!getInnerExpression(arg).isIdent("arguments")) {
        reportLives = false;
        const gone = pinned(
          report.fix((fixer: File): Pinned<Fix> => {
            const argText = slice(fixer, arg.outerSpan());
            const precedence = getPrecedence(arg);
            let open: Bytes;
            let close: Bytes;
            if (precedence !== null && precedence < PRECEDENCE_MEMBER) {
              open = letters("(");
              close = letters(").at(-1)");
            } else {
              open = NOTHING;
              close = letters(".at(-1)");
            }
            return fixerReplace<Expr, Pinned<Buf>>(fixer, e, concat(open, argText, close));
          }),
        );
        gone.drop();
        return;
      }
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_AT: Message = Message.new("", "Prefer `.at()` over `{{method}}`.");
const PREFER_AT_OVER_SUBSTRING: Message = Message.new("", "Prefer `String#at()` over `String#substring()` when getting one character.");
const USE_AT: Message = Message.new("", "Use `.at()` for index access.");
const METHODS: Lasting<string[]> = ["charAt", "substring", "pop", "shift", "last", "slice"];

/** `callee.getMemberExpr()`, if it's `a.b`. */
function asStaticMember(callee: Expr): Expr | null {
  const it = getMemberExpr(callee);
  return it !== null && it.tag() === ExprTag.Dot && !it.isPrivateMember() ? it : null;
}

function hasName(staticMember: Expr, name: string): boolean {
  "use inline";
  const kind = staticMember.kind();
  if (kind.kind === ExprKindTag.Dot) {
    const property = kind.name;
    if (property.name.is(name)) return true;
  }
  return false;
}

/** Suggests replacing `fullSpan` with `object.at(argument)`, unless `object` is `arguments`. */
function unicornPreferAtReport(at: Expr, method: Bytes, object: Expr, fullSpan: Span, argument: Bytes, cx: Pinned<Cx<PreferAt>>): void {
  const report = pinned(cx.report(at, PREFER_AT).data<Bytes>("method", method));
  let reportLives = true;
  try {
    if (!getInnerExpression(object).isIdent("arguments")) {
      reportLives = false;
      const gone = pinned(
        report.fix((fixer: File): Pinned<Fix> =>
          fixerReplace<Span, Pinned<Buf>>(
            fixer,
            fullSpan,
            concat(slice(fixer, object.outerSpan()), letters(".at("), argument, letters(")")),
          ),
        ),
      );
      gone.drop();
      return;
    }
    return;
  } finally {
    if (reportLives) report.drop();
  }
}

function unicornPreferAtNumber(index: i64): Buf {
  return Buf.ofText(String(index));
}

/** `string.substring(index, index + 1)`. `property` is the `substring`. */
function checkSubstring(e: Expr, callExpr: Call, property: Ident, cx: Pinned<Cx<PreferAt>>): void {
  const arguments_ = callExpr.args();
  const len = arguments_.getLen(Expr);
  const first = arguments_.first(Expr);
  const second = arguments_.get(1, Expr);
  if (!(len === 2 && first !== null && second !== null)) return;
  if (first.tag() === ExprTag.Spread || second.tag() === ExprTag.Spread) return;
  const index = substringSingleCharacterIndex(first, second);
  if (index === null) return;
  const report = pinned(cx.report(e, PREFER_AT_OVER_SUBSTRING));
  let reportLives = true;
  try {
    const argumentsSpan = Span.new(first.outerSpan().start, second.outerSpan().end);
    if (commentsIn(cx.base.file, argumentsSpan).sizeHint()[0] > 0) return;
    // `substring` treats a negative index as 0 and returns an empty string for an index out of bounds.
    reportLives = false;
    const gone = pinned(
      report.suggest(USE_AT, (fixer: File): Pinned<Fix> => {
        const start = property.span().end;
        const end = argumentsSpan.start;
        const between = slice(fixer, Span.new(start, end));
        return fixerReplace<Span, Pinned<Buf>>(
          fixer,
          Span.new(property.span().start, argumentsSpan.end),
          concat(letters("at"), between, slice(fixer, index.outerSpan())),
        );
      }),
    );
    gone.drop();
    return;
  } finally {
    if (reportLives) report.drop();
  }
}

/** Returns whichever of `substring`'s two arguments is the index, if the other is one more. */
function substringSingleCharacterIndex(first: Expr, second: Expr): Expr | null {
  const start = asNumber(first);
  const end = asNumber(second);
  if (start !== null && end !== null) {
    const all: Lasting<number[]> = [start, end];
    if (all.every(x => x >= 0 && x <= MAX_SAFE_INTEGER && numberFract(+x) === 0) && numberAbs(+(start - end)) === 1)
      return start < end ? first : second;
  }
  const kind = getInnerExpression(second).kind();
  if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Add) {
    const { left: a, right: b } = kind;
    const number2 = asNumber(b);
    let holds: boolean = number2 !== null && numberAbs(+(number2 - 1)) < floatOf(0x3cb0000000000000n) && isSameInnerExpression(a, first);
    if (!holds) {
      const number2 = asNumber(a);
      holds = number2 !== null && numberAbs(+(number2 - 1)) < floatOf(0x3cb0000000000000n) && isSameInnerExpression(b, first);
    }
    if (holds) return first;
  }
  const kind2 = getInnerExpression(first).kind();
  if (kind2.kind === ExprKindTag.Binary && kind2.op === BinOp.Add) {
    const { left: a, right: b } = kind2;
    const number2 = asNumber(b);
    let holds: boolean = number2 !== null && numberAbs(+(number2 - 1)) < floatOf(0x3cb0000000000000n) && isSameInnerExpression(a, second);
    if (!holds) {
      const number2 = asNumber(a);
      holds = number2 !== null && numberAbs(+(number2 - 1)) < floatOf(0x3cb0000000000000n) && isSameInnerExpression(b, second);
    }
    if (holds) return second;
  }
  const kind3 = getInnerExpression(first).kind();
  let holds: boolean = false;
  if (kind3.kind === ExprKindTag.Binary && kind3.op === BinOp.Sub) {
    const left = kind3.left;
    const number2 = asNumber(kind3.right);
    if (number2 !== null && numberAbs(+(number2 - 1)) < floatOf(0x3cb0000000000000n) && isSameInnerExpression(left, second)) holds = true;
  }
  return holds ? first : null;
}

const MAX_SAFE_INTEGER: number = 9007199254740991;

/** `array.slice(-1).pop()`, `array.slice(-2, -1).shift()` */
function checkSlicePopShift(e: Expr, callExpr: Call, staticMember: Expr, cx: Pinned<Cx<PreferAt>>): void {
  if (staticMember.isOptional() || callExpr.isOptional() || !callExpr.args().isEmpty(Expr)) return;
  const staticMemberObject = staticMember.object();
  const expr = staticMemberObject !== null ? getInnerExpression(staticMemberObject) : null;
  const expr2 = expr !== null && !expr.isChainRoot() ? expr : null;
  const sliceCall = expr2 !== null ? expr2.asCall() : null;
  if (sliceCall === null) return;
  const member = asStaticMember(sliceCall.callee());
  if (member === null) return;
  const f = (it: Expr): [Expr, Expr] | null => {
    const object2 = it.object();
    if (object2 === null) return null;
    return [it, object2];
  };
  const memberF = f(member);
  if (memberF === null) return;
  const [sliceStatic, object] = memberF;
  const arguments_ = sliceCall.args();
  if (
    sliceStatic.isOptional() ||
    sliceCall.isOptional() ||
    !hasName(sliceStatic, "slice") ||
    arguments_.some(Expr, expr => expr.tag() === ExprTag.Spread)
  )
    return;
  const len = arguments_.getLen(Expr);
  const firstArg = arguments_.first(Expr);
  const secondArg = arguments_.get(1, Expr);
  let index: i64 | null;
  if (len === 1 && firstArg !== null) {
    // `pop()` returns the last element, which is only the first if there's exactly one.
    const negativeInteger = getNegativeInteger(firstArg, 5n);
    index = negativeInteger !== null && negativeInteger === -1n ? negativeInteger : null;
  } else if (len === 2 && firstArg !== null && secondArg !== null && !isNumber0(secondArg)) {
    const negativeInteger = getNegativeInteger(firstArg, null);
    index =
      negativeInteger !== null && (hasName(staticMember, "shift") || getNegativeInteger(secondArg, null) === wrapI64(negativeInteger + 1n))
        ? negativeInteger
        : null;
  } else {
    index = null;
  }
  if (index !== null) {
    const fullSpan = Span.new(object.outerSpan().start, e.span().end);
    unicornPreferAtReport(e, letters("slice().pop/shift"), object, fullSpan, unicornPreferAtNumber(index).bytes(), cx);
  }
}

/** `array.slice(-1)[0]`. `computed` is the whole expression, and `callExpr` is its `array.slice(-1)`. */
function checkSliceIndexAccess(callExpr: Call, computed: Expr, cx: Pinned<Cx<PreferAt>>): boolean {
  if (computed.isOptional()) return false;
  // It's assigned, assigned to or deleted.
  const parent = computed.parent();
  if (parent.kind === NodeKind.Expr) {
    const parent2 = parent.value;
    if (!computed.isParenthesized() && !computed.isChainRoot()) {
      const kind = parent2.kind();
      if (kind.kind === ExprKindTag.Assign) {
        if (!parent2.isAssignmentTarget()) return false;
      } else if (kind.kind === ExprKindTag.Unary) {
        switch (kind.op) {
          case UnOp.PreInc:
          case UnOp.PreDec:
          case UnOp.PostInc:
          case UnOp.PostDec:
          case UnOp.Delete:
            return false;
        }
      }
    }
  }
  const staticMember = asStaticMember(callExpr.callee());
  if (staticMember === null) return false;
  const f = (it: Expr): [Expr, Expr] | null => {
    const object2 = it.object();
    if (object2 === null) return null;
    return [it, object2];
  };
  const expr = f(staticMember);
  if (expr === null) return false;
  const [exprStaticMember, object] = expr;
  const arguments_ = callExpr.args();
  if (callExpr.isOptional() || !hasName(exprStaticMember, "slice") || arguments_.some(Expr, expr => expr.tag() === ExprTag.Spread))
    return false;
  const len = arguments_.getLen(Expr);
  const firstArg = arguments_.first(Expr);
  const secondArg = arguments_.get(1, Expr);
  let negativeValue: i64 | null;
  if (len === 1 && firstArg !== null) {
    negativeValue = getNegativeInteger(firstArg, 5n);
  } else {
    done2: {
      if (len === 2 && firstArg !== null && secondArg !== null) {
        const secondArgNumber = asNumber(secondArg);
        if (!(secondArgNumber !== null && numberAbs(+secondArgNumber) < floatOf(0x3cb0000000000000n))) {
          // `slice(-1, 0)` is empty.
          negativeValue = getNegativeInteger(firstArg, null);
          break done2;
        }
      }
      negativeValue = null;
    }
  }
  if (negativeValue === null) return false;
  unicornPreferAtReport(
    computed,
    letters("slice()[0]"),
    object,
    Span.new(object.outerSpan().start, computed.span().end),
    unicornPreferAtNumber(negativeValue).bytes(),
    cx,
  );
  return true;
}

/** Only looks at the parent. */
function isAssignmentTarget(e: Expr): boolean {
  if (e.isParenthesized() || e.isChainRoot()) return false;
  const parent2 = e.parent();
  if (parent2.kind !== NodeKind.Expr) return false;
  const parent = parent2.value;
  const kind = parent.kind();
  switch (kind.kind) {
    case ExprKindTag.Unary:
      switch (kind.op) {
        case UnOp.PreInc:
        case UnOp.PreDec:
        case UnOp.PostInc:
        case UnOp.PostDec:
        case UnOp.Delete:
          return true;
        default:
          return false;
      }
      break;
    case ExprKindTag.Array:
      // `[a[0]] = b`, `[a[0] = 1] = b`
      return parent.isAssignmentTarget();
    case ExprKindTag.Assign: {
      const target = kind.target;
      return parent.isAssignmentTarget() || (target.eq2(e) && target.tag() === ExprTag.Index);
    }
    default:
      return false;
  }
}

function asNumber(expr: Expr): number | null {
  const kind = getInnerExpression(expr).kind();
  if (kind.kind === ExprKindTag.Number) return kind.value;
  return null;
}

function isNumber0(expr: Expr): boolean {
  "use inline";
  const exprNumber = asNumber(expr);
  return exprNumber !== null && exprNumber === 0;
}

function getPositiveIndex(expr: Expr): i64 | null {
  "use inline";
  const it = asNumber(expr);
  return it !== null && numberFract(+it) === 0 && it <= Number(0x7fffffffffffffffn) ? i64OfFloat(it) : null;
}

/**
 * True for a value without an `at` method: an object, a function, a class, a number, a boolean, `null`, a regular
 * expression.
 */
function isUnsupportedAtReceiver(expr: Expr): boolean {
  switch (expr.tag()) {
    case ExprTag.Object:
    case ExprTag.Fn:
    case ExprTag.Class:
    case ExprTag.Number:
    case ExprTag.BigInt:
    case ExprTag.True:
    case ExprTag.False:
    case ExprTag.Null:
    case ExprTag.Regex:
      return true;
    default:
      return false;
  }
}

/** The same, or a constant initialized with one. */
function isObviouslyNonArrayReceiver(expr: Expr): boolean {
  const inner = getInnerExpression(expr);
  if (isUnsupportedAtReceiver(inner)) return true;
  const it = inner.symbol();
  let semanticDeclaration: Declaration | null;
  if (it !== null) {
    const file = it.file;
    const variable = it.variable();
    const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
    const file2 = it.file;
    const variable2 = it.variable();
    const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
    let found: Declaration | null = null;
    for (const decl of decls) {
      found = newDeclaration(file2, decl);
      break;
    }
    semanticDeclaration = found;
  } else {
    semanticDeclaration = null;
  }
  const node2 = semanticDeclaration !== null ? declarationNode(semanticDeclaration) : null;
  if (node2 !== null && node2.kind === NodeKind.VarDecl) {
    const declarator = node2.value;
    if (declarator.varKind() === VarKind.Const) {
      const init = declarator.init();
      if (init !== null && isUnsupportedAtReceiver(getInnerExpression(init))) return true;
    }
  }
  return false;
}

/** `-1` */
function getNegativeInteger(expr: Expr, maxAbsValue: i64 | null): i64 | null {
  const kind = getInnerExpression(expr).kind();
  if (!(kind.kind === ExprKindTag.Unary && kind.op === UnOp.Minus)) return null;
  const it = asNumber(kind.operand);
  if (!(it !== null && it > 0 && numberFract(+it) === 0 && it <= Number(0x7fffffffffffffffn))) return null;
  const value = i64OfFloat(it);
  return maxAbsValue === null || value <= maxAbsValue ? -value : null;
}

/** The `a` and the -1 in `a.length - 1`. */
function extractLengthMinusPattern(expr: Expr): [Expr, i64] | null {
  const kind = getInnerExpression(expr).kind();
  if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.Sub)) return null;
  const { left, right } = kind;
  const lengthMember = getInnerExpression(left);
  const lengthMemberKind = lengthMember.kind();
  if (lengthMemberKind.kind !== ExprKindTag.Dot) return null;
  const { obj, name } = lengthMemberKind;
  const it = asNumber(right);
  if (!(it !== null && it > 0 && it <= Number(0x7fffffffffffffffn))) return null;
  return name.name.is("length") && !lengthMember.isChainRoot() ? [obj, -i64OfFloat(it)] : null;
}
