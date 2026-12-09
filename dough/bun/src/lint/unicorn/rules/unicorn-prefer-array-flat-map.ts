"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { FnBodyKind, Param, TypeParam } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { TypeNode } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerRemove, fixerReplace } from "../../fix.ts";
import {
  getDeclarationOfVariable,
  getInnerExpression,
  getInnerExpressionUnlessChain,
  getMemberExpr,
  isGlobalReference,
  isMethodCall,
} from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { DeclarationTag } from "../../semantic/index.ts";
import { fileNameOf, findName } from "../../source.ts";
import { Span } from "../../span.ts";
import { commentsIn } from "../../tokens/index.ts";
import { TYPED_ARRAYS, expressionUsesOptionalChain } from "../unicorn.ts";
import { BinOp, ExprTag, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Prefer a single `.flatMap()` over `.map().flat()` or `.filter().flatMap()`. */
export class PreferArrayFlatMap implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-array-flat-map", Kind.Suggestion).withFixable(Fixable.Code).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().methodCalls(["flat", "flatMap"]);
  }

  static new(given: Lasting<Json[]>): PreferArrayFlatMap {
    return new PreferArrayFlatMap();
  }

  start(file: File): [Name, Name] | null {
    if (
      !(findName(file, "flat") !== null && findName(file, "map") !== null) &&
      !(findName(file, "filter") !== null && findName(file, "flatMap") !== null)
    )
      return null;
    return [fileNameOf(file, "flat"), fileNameOf(file, "flatMap")];
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferArrayFlatMap, [Name, Name]>>): void {
    const flatCall = e.asCall();
    if (flatCall === null) return;
    const memberName = flatCall.callee().memberName();
    if (
      (memberName !== null && holdsFor(memberName.name, name => !(name.eq2(cx.state[0]) || name.eq2(cx.state[1])))) ||
      flatCall.args().getLen(Expr) > 1 ||
      flatCall.isOptional()
    )
      return;
    checkFilterFlatMap(e, flatCall, cx);
    const callee = flatCall.callee();
    if (!isMethodCall(flatCall, null, ["flat"], null, null) || callee.isParenthesized() || callee.isOptional()) return;
    const calleeObject = callee.object();
    if (!(calleeObject !== null && !calleeObject.isChainRoot())) return;
    const mapCall = calleeObject.asCall();
    if (!(mapCall !== null && !mapCall.isOptional())) return;
    if (!isMethodCall(mapCall, null, ["map"], null, null) || isIgnoredCallExpression(mapCall)) return;
    // `.flat(1.5)` is the same as `.flat(1)`.
    const it = flatCall.args().first(Expr);
    if (it !== null) {
      if (!!it.isParenthesized()) return;
      const kind = it.kind();
      if (!(kind.kind === ExprKindTag.Number && Math.floor(+kind.value) === 1)) return;
    }
    const gone = pinned(
      cx.report(e, PREFER_ARRAY_FLAT_MAP).fix((fixer): [Pinned<Fix>, Pinned<Fix>] => {
        const endOfMap = mapCall.callee().outerSpan().end;
        return [
          pinned(fixerRemove(fixer, Span.after(calleeObject.outerSpan(), e.span().end))),
          pinned(fixerReplace(fixer, Span.new(Math.max(endOfMap - 3, 0), endOfMap), "flatMap")),
        ];
      }),
    );
    gone.drop();
  }
}

const PREFER_ARRAY_FLAT_MAP: Message = Message.new("", "`Array.flatMap` performs `Array.map` and `Array.flat` in one step.");

const PREFER_SINGLE_FLAT_MAP: Message = Message.new(
  "",
  "Prefer a single `.flatMap(\xe2\x80\xa6)` over `.filter(\xe2\x80\xa6).flatMap(\xe2\x80\xa6)`.",
);

const REPLACE_FILTER_FLAT_MAP: Message = Message.new(
  "",
  "Replace `.filter(\xe2\x80\xa6).flatMap(\xe2\x80\xa6)` with a single `.flatMap(\xe2\x80\xa6)`.",
);

/** `Children.map(..)`, `React.Children.map(..)` */
function isIgnoredCallExpression(call: Call): boolean {
  const memberExpr = getMemberExpr(call.callee());
  const expr = memberExpr !== null ? memberExpr.object() : null;
  const object = expr !== null ? getInnerExpression(expr) : null;
  if (object === null) return false;
  const kind = object.kind();
  const holds =
    kind.kind === ExprKindTag.Ident
      ? kind.value.is("Children")
      : kind.kind === ExprKindTag.Dot
        ? kind.name.name.is("Children") && !object.isChainRoot()
        : false;
  return holds;
}

/** Returns `e` if it's `a.name`, but not `a?.name`, `a[name]` or `a.#name`. */
function staticMember(e: Expr, name: string): Expr | null {
  const it = getInnerExpressionUnlessChain(e);
  const expr = it !== null ? (!it.isOptional() && !it.isPrivateMember() && it.memberName()?.name.is(name) === true ? it : null) : null;
  return expr;
}

/** The `b` in `a(b)`, but not in `a?.(b)` or `a<T>(b)`. */
function onlyArgument(call: Call): Expr | null {
  const args = call.args().first(Expr);
  return args !== null && call.args().getLen(Expr) === 1 && !call.isOptional() && call.typeArgs().isEmpty(TypeNode) ? args : null;
}

/** The `x` and `e` in `x => e`. */
function simpleCallback(argument: Expr): [Name, Expr] | null {
  const it = argument.asFn();
  if (!(it !== null && it.isArrow() && !it.isAsync())) return null;
  if (it.returnType() !== null || !it.typeParams().isEmpty(TypeParam) || it.params().getLen(Param) !== 1) return null;
  const parameter = it.params().first(Param);
  if (parameter === null) return null;
  if (parameter.isRest() || parameter.isOptional() || parameter.ty() !== null || parameter.default() !== null) return null;
  const body = it.body();
  if (body.kind === FnBodyKind.Expr) {
    const body2 = body.value;
    const ident = parameter.pat().asIdent();
    if (ident === null) return null;
    return [ident, body2];
  }
  return null;
}

/** The global `Array`, `Int8Array` .. */
function isIndexedCollection(callee: Expr): boolean {
  const it = callee.asIdent();
  return it !== null && (it.is("Array") || it.isAny(TYPED_ARRAYS)) && isGlobalReference(callee);
}

/**
 * True if it's something that's neither an array nor a typed array, or a constant initialized with
 * that.
 */
function isKnownNonIndexedReceiver(receiver: Expr): boolean {
  const receiver2 = getInnerExpression(receiver);
  const declarationOfVariable = getDeclarationOfVariable(receiver2);
  let initializer: Expr | null;
  if (declarationOfVariable !== null && declarationOfVariable.kind === DeclarationTag.Var) {
    const pat = declarationOfVariable.value;
    const parent = pat.parent();
    if (parent.kind === NodeKind.VarDecl && parent.value.varKind() === VarKind.Const) initializer = parent.value.init();
    else initializer = null;
  } else {
    initializer = null;
  }
  const value = initializer !== null ? getInnerExpression(initializer) : receiver2;
  const tag = value.tag();
  switch (tag) {
    case ExprTag.Object:
    case ExprTag.Fn:
    case ExprTag.Class:
    case ExprTag.Template:
      return true;
    case ExprTag.New: {
      const callee = value.callee();
      const expr = callee !== null ? getInnerExpression(callee) : null;
      return !(expr !== null && isIndexedCollection(expr));
    }
    default:
      switch (tag as ExprTag) {
        case ExprTag.True:
        case ExprTag.False:
        case ExprTag.Null:
        case ExprTag.Number:
        case ExprTag.BigInt:
        case ExprTag.Regex:
        case ExprTag.String:
          return true;
        default:
          return false;
      }
  }
}

/** `a.filter(x => b).flatMap(x => [c, d])` */
function checkFilterFlatMap(e: Expr, call: Call, cx: Pinned<Cx<PreferArrayFlatMap, [Name, Name]>>): void {
  const member = staticMember(call.callee(), "flatMap");
  const mapCallback = onlyArgument(call);
  if (!(member !== null && mapCallback !== null)) return;
  const memberObject = member.object();
  const expr = memberObject !== null ? getInnerExpressionUnlessChain(memberObject) : null;
  const filter = expr !== null ? expr.asCall() : null;
  if (filter === null) return;
  const f = (it: Call): [Call, Expr] | null => {
    const argument = onlyArgument(it);
    if (argument === null) return null;
    return [it, argument];
  };
  const filterF = f(filter);
  if (filterF === null) return;
  const [filterFFilter, filterCallback] = filterF;
  const flatMap = member.memberName();
  const staticMember2 = staticMember(filterFFilter.callee(), "filter");
  const receiver = staticMember2 !== null ? staticMember2.object() : null;
  if (!(flatMap !== null && receiver !== null)) return;
  if (expressionUsesOptionalChain(receiver) || commentsIn(cx.base.file, e).next() !== null) return;
  const callback = simpleCallback(filterCallback);
  const name = simpleCallback(mapCallback);
  if (!(callback !== null && name !== null)) return;
  const [filterName, predicate] = callback;
  const [mapName, mapped] = name;
  let eq2 = !filterName.eq2(mapName);
  if (!eq2) {
    const kind = mapped.kind();
    eq2 = !(kind.kind === ExprKindTag.Array && kind.value.getLen(Expr) > 1);
  }
  if (eq2 || isKnownNonIndexedReceiver(receiver)) return;
  const gone = pinned(
    cx.report(flatMap, PREFER_SINGLE_FLAT_MAP).suggest(REPLACE_FILTER_FLAT_MAP, (fixer: File): Pinned<Fix> => {
      // An expression that can't be the test of `a ? b : c` without parentheses.
      let needsParentheses = !predicate.isParenthesized();
      if (needsParentheses) {
        let binaryOp = predicate.binaryOp() === BinOp.Comma;
        if (!binaryOp) {
          switch (predicate.tag()) {
            case ExprTag.Fn:
            case ExprTag.Assign:
            case ExprTag.Class:
            case ExprTag.Cond:
            case ExprTag.Object:
            case ExprTag.As:
            case ExprTag.AsConst:
            case ExprTag.NonNull:
            case ExprTag.Satisfies:
            case ExprTag.Yield:
              binaryOp = true;
              break;
            default:
              binaryOp = false;
          }
        }
        needsParentheses = binaryOp;
      }
      let open: Bytes;
      let close: Bytes;
      if (needsParentheses) {
        open = letters("(");
        close = letters(")");
      } else {
        open = NOTHING;
        close = NOTHING;
      }
      const text = slice(fixer, receiver.outerSpan());
      const filterNameText = filterName.bytes();
      const text2 = slice(fixer, predicate.outerSpan());
      const text3 = slice(fixer, mapped.span());
      const all = pinned(new Buf());
      const bytess: Lasting<Bytes[]> = [
        text,
        letters(".flatMap("),
        filterNameText,
        letters(" => "),
        open,
        text2,
        close,
        letters(" ? "),
        text3,
        letters(" : [])"),
      ];
      for (const item of bytess) all.add(item);
      return fixerReplace<Expr, Pinned<Buf>>(fixer, e, all);
    }),
  );
  gone.drop();
}
