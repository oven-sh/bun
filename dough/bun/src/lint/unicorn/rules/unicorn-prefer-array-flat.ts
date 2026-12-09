"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { isText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { fromU32 } from "../../../../rust/integers.ts";
import { isUppercaseChar } from "../../../../rust/texts.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { wtf8FirstCodepoint } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { FnBodyKind, type Func, Param } from "../../ast/decl.ts";
import { type Call, Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { asMemberExpression, getInnerExpression, getMemberExpr, isMethodCall, staticPropertyInfo } from "../../oxlint/ast-util.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  declarationIsCatchParameter,
  declarationNode as lintSemanticDeclarationNode,
  newDeclaration,
  variables,
} from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { Span } from "../../span.ts";
import { getFirstParameterName, getReturnIdentifierName, isEmptyArrayExpression, isPrototypeProperty } from "../unicorn.ts";
import { bitsOfNames } from "../../../model/lint/source.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const FLAT_MAP_OR_REDUCE_ETC_BITS: Lasting<u32[]> = bitsOfNames(["flatMap", "reduce", "concat"]);

/** Prefers `Array#flat()` over legacy techniques to flatten arrays. */
export class PreferArrayFlat implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-array-flat", Kind.Suggestion).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return PREFER_ARRAY_FLAT_ON;
  }

  static new(given: Lasting<Json[]>): PreferArrayFlat {
    return new PreferArrayFlat();
  }

  narrow(file: File): On {
    if (FLAT_MAP_OR_REDUCE_ETC_BITS.some(x => mentionsBit(file, x))) return PREFER_ARRAY_FLAT_ON.copy();
    return On.new();
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferArrayFlat>>): void {
    const call = e.asCall();
    if (call === null) return;
    const member = getMemberExpr(call.callee());
    const span = member !== null ? staticPropertyInfo(member) : null;
    if (span === null) return;
    const method = span[1];
    const bytes = method.bytes();
    if (isText(bytes, "flatMap") && isArrayFlatMapCase(call)) {
      reportWithFix(e, call, cx);
      return;
    }
    if (isText(bytes, "reduce") && isArrayReduceCase(call)) {
      reportWithFix(e, call, cx);
      return;
    }
    if (isText(bytes, "concat") && isArrayConcatCase(call)) {
      cx.report(e, PREFER_ARRAY_FLAT).drop();
      return;
    }
    if (isText(bytes, "call") || isText(bytes, "apply")) checkArrayPrototypeConcatCase(e, call, method.is("apply"), cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_ARRAY_FLAT: Message = Message.new("", "Prefer Array#flat() over legacy techniques to flatten arrays.");
const PREFER_ARRAY_FLAT_ON: Pinned<On> = On.new().methodCalls(["flatMap", "reduce", "concat", "call", "apply"]);

/** Rewrites `array.method(..)` to `array.flat()`. */
function reportWithFix(e: Expr, call: Call, cx: Pinned<Cx<PreferArrayFlat>>): void {
  const gone = pinned(
    cx.report(e, PREFER_ARRAY_FLAT).fix((fixer): Pinned<Fix> | null => {
      const member = asMemberExpression(call.callee());
      const span = member !== null ? staticPropertyInfo(member) : null;
      if (span === null) return null;
      const name = span[0];
      return pinned(fixerReplace(fixer, Span.new(name.start, e.span().end), "flat()"));
    }),
  );
  gone.drop();
}

/** Returns `e` as an arrow function, if it isn't `async` and has `count` parameters. */
function asArrowFunction(e: Expr, count: usize): Func | null {
  const it = e.asFn();
  return it !== null && it.isArrow() && !e.isParenthesized() && !it.isAsync() && it.params().getLen(Param) === count ? it : null;
}

function plainIdentifier(e: Expr): Name | null {
  const ident = e.asIdent();
  return ident !== null && !e.isParenthesized() ? ident : null;
}

/** The `a` in `...a`. */
function spreadArgument(e: Expr): Expr | null {
  "use inline";
  const operand = e.operand();
  return operand !== null && e.tag() === ExprTag.Spread ? operand : null;
}

/** `array.flatMap(x => x)` */
function isArrayFlatMapCase(call: Call): boolean {
  const args = call.args().first(Expr);
  const onlyArgument = args !== null && call.args().getLen(Expr) === 1 ? args : null;
  const mapper = onlyArgument !== null ? asArrowFunction(onlyArgument, 1) : null;
  if (mapper === null) return false;
  const body = mapper.body();
  const returned = body.kind === FnBodyKind.Expr ? getInnerExpression(body.value).asIdent() : getReturnIdentifierName(mapper);
  if (returned === null) return false;
  const firstParameterName = getFirstParameterName(mapper);
  if (
    !(returned === null || firstParameterName === null
      ? returned === null && firstParameterName === null
      : returned.eq2(firstParameterName))
  )
    return false;
  const memberExpression = asMemberExpression(call.callee());
  const expr = memberExpression !== null ? memberExpression.object() : null;
  return !(expr !== null && isObviouslyNonArrayFlatMapReceiver(expr));
}

function isObviouslyNonArrayFlatMapReceiver(object: Expr): boolean {
  const name = object.asIdent();
  if (name === null) return false;
  const isConstVariableInitialized = isConstVariableInitializedWithArray(object);
  if (isConstVariableInitialized !== null) return !isConstVariableInitialized;
  const wtf8FirstCodepoint2 = wtf8FirstCodepoint(name.bytes());
  const it = wtf8FirstCodepoint2 !== null ? fromU32(wtf8FirstCodepoint2) : null;
  return it !== null && isUppercaseChar(it);
}

/** `null` if it isn't a `const` or the initializer's type can't be determined. */
function isConstVariableInitializedWithArray(ident: Expr): boolean | null {
  const identSymbol = ident.symbol();
  if (identSymbol === null) return null;
  const file = identSymbol.file;
  const variable = identSymbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  const symbol2 = ident.symbol();
  if (symbol2 === null) return null;
  const file2 = symbol2.file;
  const variable2 = symbol2.variable();
  const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
  let declaration: Declaration | null = null;
  for (const decl of decls) {
    declaration = newDeclaration(file2, decl);
    break;
  }
  if (!(declaration !== null && !declarationIsCatchParameter(declaration))) return null;
  const declarationNode = lintSemanticDeclarationNode(declaration);
  if (declarationNode === null) return null;
  if (declarationNode.kind !== NodeKind.VarDecl) return null;
  const declarator = declarationNode.value;
  const declaratorInit = declarator.init();
  if (!(declaratorInit !== null && declarator.varKind() === VarKind.Const)) return null;
  const init = getInnerExpression(declaratorInit);
  const kind = init.kind();
  switch (kind.kind) {
    case ExprKindTag.Array:
      return true;
    case ExprKindTag.New: {
      const new_ = kind.value;
      const identifier = plainIdentifier(new_.callee());
      return identifier !== null ? identifier.is("Array") : null;
    }
    case ExprKindTag.Object:
    case ExprKindTag.String:
    case ExprKindTag.Number:
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Null:
    case ExprKindTag.BigInt:
    case ExprKindTag.Regex:
    case ExprKindTag.Template:
    case ExprKindTag.Fn:
    case ExprKindTag.Class:
      return false;
    default:
      return null;
  }
}

/** `array.reduce((a, b) => a.concat(b), [])`, `array.reduce((a, b) => [...a, ...b], [])` */
function isArrayReduceCase(call: Call): boolean {
  const args = call.args();
  const expr = args.first(Expr);
  const reducer = expr !== null ? asArrowFunction(expr, 2) : null;
  if (reducer === null) return false;
  const initialValue = args.get(1, Expr);
  const secondParameter = reducer.params().get(1, Param);
  if (!(initialValue !== null && secondParameter !== null)) return false;
  const firstParameter = getFirstParameterName(reducer);
  const secondParameter2 = secondParameter.pat().asIdent();
  const isRest = secondParameter.isRest();
  if (!(firstParameter !== null && secondParameter2 !== null && !isRest)) return false;
  const reducerBody = reducer.body();
  if (reducerBody.kind !== FnBodyKind.Expr) return false;
  const body = reducerBody.value;
  if (args.getLen(Expr) !== 2 || !isEmptyArrayExpression(initialValue) || body.isParenthesized() || body.isChainRoot()) return false;
  const kind = body.kind();
  let first: Expr | null;
  let second: Expr | null;
  if (kind.kind === ExprKindTag.Call && isMethodCall(kind.value, null, ["concat"], 1, 1)) {
    const concat = kind.value;
    const memberExpr = getMemberExpr(concat.callee());
    first = memberExpr !== null ? memberExpr.object() : null;
    second = concat.args().first(Expr);
  } else if (kind.kind === ExprKindTag.Array && kind.value.getLen(Expr) === 2) {
    const elements = kind.value;
    const expr = elements.first(Expr);
    const expr2 = expr !== null ? spreadArgument(expr) : null;
    const elementsExpr = elements.get(1, Expr);
    first = expr2;
    second = elementsExpr !== null ? spreadArgument(elementsExpr) : null;
  } else {
    return false;
  }
  const name = first !== null ? plainIdentifier(first) : null;
  if (!(name !== null && name.eq2(firstParameter))) return false;
  const name2 = second !== null ? plainIdentifier(second) : null;
  return name2 !== null && name2.eq2(secondParameter2);
}

/** `[].concat(...array)` */
function isArrayConcatCase(call: Call): boolean {
  if (!(call.args().getLen(Expr) === 1 && isSomeAnd(call.args().first(Expr), args => args.tag() === ExprTag.Spread) && !call.isOptional()))
    return false;
  const it = asMemberExpression(call.callee());
  return it !== null && !it.isOptional() && isSomeAnd(it.object(), object2 => isEmptyArrayExpression(object2));
}

/** `[].concat.apply([], array)`, `Array.prototype.concat.apply([], array)`, `[].concat.call([], ...array)` */
function checkArrayPrototypeConcatCase(e: Expr, call: Call, isApply: boolean, cx: Pinned<Cx<PreferArrayFlat>>): void {
  const thisArgument = call.args().first(Expr);
  const array = call.args().get(1, Expr);
  if (!(thisArgument !== null && array !== null)) return;
  const member = getMemberExpr(call.callee());
  if (!(member !== null && !member.isOptional())) return;
  if (
    call.args().getLen(Expr) !== 2 ||
    call.isOptional() ||
    !isEmptyArrayExpression(thisArgument) ||
    isApply === (array.tag() === ExprTag.Spread)
  )
    return;
  const memberObject = member.object();
  const concat2 = memberObject !== null ? asMemberExpression(memberObject) : null;
  if (concat2 !== null && isPrototypeProperty(concat2, "concat", "Array")) {
    const gone = pinned(
      cx.report(e, PREFER_ARRAY_FLAT).fixDangerously((fixer): Pinned<Fix> | null => {
        const identifier = plainIdentifier(array);
        if (!(identifier !== null && isApply && !identifier.is("arguments"))) return null;
        return fixerReplace<Expr, Pinned<Buf>>(fixer, e, concat(array.text(), letters(".flat()")));
      }),
    );
    gone.drop();
  }
}
