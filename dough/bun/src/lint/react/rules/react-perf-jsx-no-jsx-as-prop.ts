"use on demand";
"use among threads";
import { type Bytes, isAsciiUpper, isText, kept } from "../../../../rust/bytes.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { at4 } from "../../../../rust/lists.ts";
import { aimed } from "../../../../rust/pointers.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag, type Jsx } from "../../ast/expr.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx, Report } from "../../context.ts";
import { objectGet, optionsObject } from "../../options.ts";
import { getInnerExpression, isMethodCall, staticPropertyName } from "../../oxlint/ast-util.ts";
import { isInRootScope } from "../../oxlint/import.ts";
import { asJsxElement, attributeValueAsExpression, getJsxAttributeName, getPropValue } from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  type SemanticSymbol,
  declarationNode as lintSemanticDeclarationNode,
  fileScope,
  newDeclaration,
  topLevelScope,
  variables,
} from "../../semantic/index.ts";
import type { Span } from "../../span.ts";
import { IdMap } from "../../types/id-set.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import { type Json, JsonKind, jsonAsStr } from "../../../sema/json.ts";

/**
 * Prevent JSX elements, arrays, functions or objects that are local to the current method from being used as values of
 * JSX props.
 */
export class JsxNoNewAsProp<WHAT extends Exact<number>> implements Value {
  constructor(
    readonly value: NativeAllowList,
    readonly what: WHAT,
  ) {}

  static META<WHAT extends Exact<number>>(what: WHAT): Pinned<Meta> {
    "use inline";
    return Meta.oxlint(Plugin.ReactPerf, at4(TEXTS, what)[0], Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new<WHAT extends Exact<number>>(options: Lasting<Json[]>, what: WHAT): JsxNoNewAsProp<WHAT> {
    const json = objectGet(optionsObject(options, 0), "nativeAllowList");
    let nativeAllowList: NativeAllowList;
    if (json !== null && json.kind === JsonKind.String && isText(json.value.bytes(), "all")) {
      nativeAllowList = { kind: NativeAllowListKind.All };
    } else if (json !== null && json.kind === JsonKind.Array) {
      const names = json.value;
      const all = names.all();
      const vec = pinned(new Vec<Bytes>());
      for (const item of all) {
        const str = jsonAsStr(item);
        if (str === null) continue;
        vec.push(kept(str));
      }
      nativeAllowList = { kind: NativeAllowListKind.List, value: vec };
    } else {
      nativeAllowList = { kind: NativeAllowListKind.None };
    }
    return new JsxNoNewAsProp<WHAT>(nativeAllowList, what);
  }

  start(given: File): State | null {
    return State.default();
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxNoNewAsProp<WHAT>, State>>): void {
    const jsx = asJsxElement(e);
    if (jsx !== null) {
      for (const attr of jsx.attrs().each(Prop)) this.runReactPerfRule(jsx, attr, cx, this.what);
    }
  }

  isAllowedOnNativeElement(jsx: Jsx, attr: Prop): boolean {
    const tag = jsx.tag();
    const exprKind = tag !== null ? tag.kind() : null;
    if (!(exprKind !== null && (exprKind.kind === ExprKindTag.Ident || exprKind.kind === ExprKindTag.String))) return false;
    const tagName = exprKind.value.bytes();
    // `isReactComponentName`
    if (!!containsChar(tagName, ch(":")) || (tagName.length > 0 && isAsciiUpper(tagName[0]))) return false;
    const x = this.value;
    switch (x.kind) {
      case NativeAllowListKind.All:
        return true;
      case NativeAllowListKind.List: {
        const names = x.value;
        const attrName = getJsxAttributeName(attr);
        return attrName !== null && !containsChar(attrName, ch(":")) && names.all().some(x => eqIgnoreAsciiCase(x, attrName));
      }
      case NativeAllowListKind.None:
        return false;
    }
  }

  runReactPerfRule<WHAT_ extends Exact<number>>(jsx: Jsx, attr: Prop, cx: Pinned<Cx<JsxNoNewAsProp<WHAT>, State>>, what: WHAT_): void {
    const self = this;
    const attributeValue2 = getPropValue(attr);
    const expr2 = attributeValue2 !== null ? attributeValueAsExpression(attributeValue2) : null;
    const expr = expr2 !== null ? getInnerExpression(expr2) : null;
    if (expr === null) return;
    const attrSpan = jsxNoNewAsPropCheckExpression(expr, what);
    if (attrSpan !== null) {
      // A value created at the top level is only created once.
      if (!self.isAllowedOnNativeElement(jsx, attr) && !isInRootScope({ kind: NodeKind.Prop, value: attr }, cx.state.inRootScope)) {
        cx.report(attrSpan, at4(MESSAGES, what)).drop();
      }
      return;
    }
    // A variable declared in the rendering function is as new on every render as an inline value.
    const symbol = expr.symbol();
    if (symbol === null) return;
    const known = cx.state.declaredWithViolation;
    const to = known.ids.getOrInsertWith_2<[Span, Span | null]>(symbol.index, () => jsxNoNewAsPropDeclarationWithViolation(symbol, what));
    const toAimed = aimed<[Span, Span | null] | null>(to);
    if (toAimed === null) return;
    const [declSpan, initSpan] = toAimed;
    const scope = symbol.scope();
    const file = cx.base.file;
    if (!scope.eq2(topLevelScope(file)) && !scope.eq2(fileScope(file)) && !self.isAllowedOnNativeElement(jsx, attr)) {
      const report = pinned(cx.report(declSpan, at4(MESSAGES, what)).firstLabel_2("The prop was declared here"));
      let reportLives = true;
      try {
        let report2: Pinned<Report>;
        if (initSpan !== null) {
          reportLives = false;
          report2 = pinned(report.label(initSpan, "And assigned a new value here"));
        } else {
          reportLives = false;
          report2 = report;
        }
        report2.label(expr, "And used here").drop();
        return;
      } finally {
        if (reportLives) report.drop();
      }
    }
  }
}

const JSX: usize = 0;

const ARRAY: usize = 1;

const FUNCTION: usize = 2;

const OBJECT: usize = 3;

/** Each rule's name and the constructor it flags. */
const TEXTS: [[string, string], [string, string], [string, string], [string, string]] = [
  ["jsx-no-jsx-as-prop", ""],
  ["jsx-no-new-array-as-prop", "Array"],
  ["jsx-no-new-function-as-prop", "Function"],
  ["jsx-no-new-object-as-prop", "Object"],
];

const MESSAGES: [Message, Message, Message, Message] = [
  Message.new("", "JSX attribute values should not contain other JSX."),
  Message.new("", "JSX attribute values should not contain Arrays created in the same scope."),
  Message.new("", "JSX attribute values should not contain functions created in the same scope."),
  Message.new("", "JSX attribute values should not contain objects created in the same scope."),
];

/** `nativeAllowList`: attributes that aren't checked on native elements such as `<div>`. */
const enum NativeAllowListKind {
  All,
  List,
  None,
}
type NativeAllowList =
  | { readonly kind: NativeAllowListKind.All }
  | { readonly kind: NativeAllowListKind.List; readonly value: Pinned<Vec<Bytes>> }
  | { readonly kind: NativeAllowListKind.None };

export class State implements Value {
  constructor(
    /** Cache for `isInRootScope`. */
    readonly inRootScope: Pinned<AncestorMemo<true>>,
    /** Cached result of `declaration_with_violation` for each variable. */
    readonly declaredWithViolation: Pinned<IdMap<SemanticSymbol, [Span, Span | null] | null>>,
  ) {}

  static default(): State {
    return new State(AncestorMemo.default(), IdMap.default_5());
  }
}

/** `callee` is the callee of a call or a `new`. */
function isConstructorMatchingName(callee: Expr, name: string): boolean {
  "use inline";
  return callee.isIdent(name) && !callee.isParenthesized();
}

/**
 * True if `expr` creates a new value on every evaluation. The caller has already split up `a || b` and
 * `a ? b : c`.
 */
function jsxNoNewAsPropIsViolation<WHAT extends Exact<number>>(expr: Expr, what: WHAT): boolean {
  const constructor_ = at4(TEXTS, what)[1];
  const kind = expr.kind();
  if (what === JSX) return asJsxElement(expr) !== null;
  switch (kind.kind) {
    case ExprKindTag.Array:
      return what === ARRAY;
    case ExprKindTag.Fn:
      return what === FUNCTION;
    case ExprKindTag.Object:
      return what === OBJECT;
    case ExprKindTag.Call: {
      const call = kind.value;
      if (!expr.isChainRoot()) {
        const callee = call.callee();
        let constructorMatchingName = isConstructorMatchingName(callee, constructor_);
        if (!constructorMatchingName) {
          if (what === ARRAY) {
            constructorMatchingName = isMethodCall(call, null, ["concat", "map", "filter"], 1, 1);
          } else if (what === FUNCTION) {
            constructorMatchingName = !callee.isParenthesized() && !callee.isChainRoot() && staticPropertyName(callee)?.is("bind") === true;
          } else {
            constructorMatchingName = isMethodCall(call, ["Object"], ["assign", "create"], null, null);
          }
        }
        return constructorMatchingName;
      }
      break;
    }
    case ExprKindTag.New: {
      const new_ = kind.value;
      return isConstructorMatchingName(new_.callee(), constructor_);
    }
  }
  return false;
}

/**
 * Each rule's `checkExpression`. Splits `expr` at `||`, `&&`, `??` and `? :` and returns the first operand that's
 * a violation.
 */
function jsxNoNewAsPropCheckExpression<WHAT extends Exact<number>>(expr: Expr, what: WHAT): Span | null {
  const pending = pinned(new Vec<Expr>(96));
  pending.push(expr);
  // A stack: the next expression to check is the last one.
  while (pending.length > 0) {
    const expr = pending.pop();
    // Only the object rule looks through `as T` and the like.
    const expr2 = what === OBJECT ? getInnerExpression(expr) : expr;
    const kind = expr2.kind();
    if (kind.kind === ExprKindTag.Binary && (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish)) {
      const { left, right } = kind;
      pending.pushAll(right, left);
    } else if (kind.kind === ExprKindTag.Cond) {
      const { yes, no } = kind;
      pending.pushAll(no, yes);
    } else if (jsxNoNewAsPropIsViolation(expr2, what)) {
      return expr2.span();
    }
  }
  return null;
}

/** Span of the declaration and span of the new value. oxlint doesn't label the value if it's a function. */
function jsxNoNewAsPropDeclarationWithViolation<WHAT extends Exact<number>>(
  symbol: SemanticSymbol,
  what: WHAT,
): [Span, Span | null] | null {
  const file = symbol.file;
  const variable = symbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  const symbolFile = symbol.file;
  const symbolVariable = symbol.variable();
  const decls: Lasting<Decl[]> = symbolVariable !== null ? variables(symbolFile).declarationsOf(symbolVariable) : [];
  let declaration: Declaration | null = null;
  for (const decl of decls) {
    declaration = newDeclaration(symbolFile, decl);
    break;
  }
  if (declaration === null) return null;
  switch (declaration.kind) {
    case DeclarationTag.Var: {
      const declarationNode = lintSemanticDeclarationNode(declaration);
      if (declarationNode !== null && declarationNode.kind === NodeKind.VarDecl) {
        const decl = declarationNode.value;
        const expr = decl.init();
        const span: Span | null = expr !== null ? jsxNoNewAsPropCheckExpression(expr, what) : null;
        return span !== null ? [decl.pat().span(), what !== FUNCTION ? span : null] : null;
      }
      return null;
    }
    case DeclarationTag.Param: {
      const id = declaration.value;
      if (what === ARRAY || what === OBJECT) {
        // An array or object as a default value in a destructured parameter counts too.
        // `find_initialized_binding`. The parameter's own default isn't checked.
        const parent = id.parent();
        const init =
          parent.kind === NodeKind.PatProp ? parent.value.default() : parent.kind === NodeKind.PatElem ? parent.value.default() : null;
        const span: Span | null = init !== null ? jsxNoNewAsPropCheckExpression(init, what) : null;
        return span !== null ? [id.span(), span] : null;
      }
      break;
    }
    case DeclarationTag.Fn: {
      const func = declaration.value;
      if (what === FUNCTION) {
        const name = func.getName();
        return [name !== null ? name.span() : func.estreeSpan(), null];
      }
      break;
    }
  }
  return null;
}
