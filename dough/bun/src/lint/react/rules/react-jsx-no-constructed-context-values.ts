"use on demand";
"use among threads";
import { type Bytes, isAsciiLower } from "../../../../rust/bytes.ts";
import { USIZE_MAX, unreachable } from "../../../../rust/core.ts";
import { aimed } from "../../../../rust/pointers.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { bitOf, letters, subarray } from "dough";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u128Cmp } from "../../../common/answers.ts";
import { Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Iter } from "../../ast/index.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { asFunction, asMethodDefinition, getInnerExpression } from "../../oxlint/ast-util.ts";
import { attributeValueAsExpression, getPropValue } from "../jsx.ts";
import { VariableFlags, isJsx } from "../react.ts";
import { Components } from "../util-components.ts";
import { atEnter } from "../util-components-list.ts";
import { isMemberCalled } from "../util-is-create-element.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  type Scope,
  type SemanticSymbol,
  declarationNode as lintSemanticDeclarationNode,
  newDeclaration,
  nodeScope,
  variables,
} from "../../semantic/index.ts";
import { lineOf, mentionsBit } from "../../source.ts";
import { IdMap } from "../../types/id-set.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { estreeSpan, normalize } from "../../utils/estree-compat.ts";
import { bitOfName, bitsOfNames } from "../../../model/lint/source.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { BinOp, ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const VALUE_BIT: u32 = bitOfName("value");

const PROVIDER_OR_CREATE_CONTEXT_BITS: Lasting<u32[]> = bitsOfNames(["Provider", "createContext"]);

/** Disallows JSX context provider values from taking values that will cause needless rerenders */
export class JsxNoConstructedContextValues implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-no-constructed-context-values", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]).finish();
  }

  static new(given: Lasting<Json[]>): JsxNoConstructedContextValues {
    return new JsxNoConstructedContextValues();
  }

  narrow(file: File): On {
    const on = pinned(On.new().withExprs([ExprTag.Jsx]));
    // For upstream, whether a function is a component depends on what comes before it.
    if (file.language.isOxlint) return on.copy();
    return on.finish();
  }

  start(file: File): Pinned<State> | null {
    return file.hasExprs([ExprTag.Jsx]) &&
      (!file.language.isOxlint || isJsx(file)) &&
      mentionsBit(file, VALUE_BIT) &&
      PROVIDER_OR_CREATE_CONTEXT_BITS.some(x => mentionsBit(file, x))
      ? State.default()
      : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxNoConstructedContextValues, Pinned<State>>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const isOxlint = cx.base.file.language.isOxlint;
    const name = jsx.tag();
    if (!(name !== null && isContextProvider(name, isOxlint))) return;
    // For oxlint every function is a component.
    if (
      isOxlint &&
      cx.state.insideComponent.find(
        { kind: NodeKind.Expr, value: e },
        (given, ancestor) => asFunction(ancestor) !== null || asMethodDefinition(ancestor) !== null || null,
      ) === null
    )
      return;
    // upstream only checks the first one.
    const count = isOxlint ? USIZE_MAX : 1;
    const iterator: Pinned<Iter<Prop>> = jsx.attrs().iter();
    let count2 = 0;
    while (count2 < count) {
      const it: Prop | null = iterator.next(Prop);
      if (it === null) break;
      if (it.key()?.is("value") !== true) continue;
      count2++;
      const attributeValue2 = getPropValue(it);
      const it2 = attributeValue2 !== null ? attributeValueAsExpression(attributeValue2) : null;
      const construction = it2 !== null ? cx.state.isConstruction(it2, e, isOxlint) : null;
      if (construction === null) continue;
      if (isOxlint) cx.report(it, JSX_NO_CONSTRUCTED_CONTEXT_VALUES).drop();
      else cx.state.constructions.push(construction);
    }
  }

  finish(cx: Pinned<Cx<JsxNoConstructedContextValues, Pinned<State>>>): void {
    const constructions = pinned(cx.state.constructions.taken());
    sortSliceUnstableByKey(constructions.all(), it => atEnter({ kind: NodeKind.Expr, value: it.element }), u128Cmp);
    const components = pinned(Components.new(cx.base.file));
    for (const construction of constructions.all()) {
      const element: Node = { kind: NodeKind.Expr, value: construction.element };
      components.advance(atEnter(element));
      if (components.getParentComponent(element) !== null) construction.report(cx);
    }
  }
}

const WITH_IDENTIFIER_MSG: Message = Message.new(
  "withIdentifierMsg",
  "The '{{variableName}}' {{type}} (at line {{nodeLine}}) passed as the value prop to the Context provider (at line {{usageLine}}) changes every render. To fix this consider wrapping it in a useMemo hook.",
);

const WITH_IDENTIFIER_MSG_FUNC: Message = Message.new(
  "withIdentifierMsgFunc",
  "The '{{variableName}}' {{type}} (at line {{nodeLine}}) passed as the value prop to the Context provider (at line {{usageLine}}) changes every render. To fix this consider wrapping it in a useCallback hook.",
);

const DEFAULT_MSG: Message = Message.new(
  "defaultMsg",
  "The {{type}} passed as the value prop to the Context provider (at line {{nodeLine}}) changes every render. To fix this consider wrapping it in a useMemo hook.",
);

const DEFAULT_MSG_FUNC: Message = Message.new(
  "defaultMsgFunc",
  "The {{type}} passed as the value prop to the Context provider (at line {{nodeLine}}) changes every render. To fix this consider wrapping it in a useCallback hook.",
);

const JSX_NO_CONSTRUCTED_CONTEXT_VALUES: Message = Message.new("", "The Context `value` prop should not be constructed.");

export class State implements Value {
  constructor(
    readonly insideComponent: Inline<Pinned<AncestorMemo<true>>>,
    /** 1 for a variable that gets a new value every time the function that declares it runs. */
    readonly constructedVariables: Inline<Pinned<VariableFlags>>,
    /** For upstream: the construction that such a variable ultimately refers to. */
    readonly ends: Inline<Pinned<IdMap<SemanticSymbol, End | null>>>,
    /** The constructions that upstream reports if the element is in a component. */
    readonly constructions: Inline<Pinned<Vec<Construction>>>,
  ) {}

  moved(): State {
    return new State(this.insideComponent.moved(), this.constructedVariables.moved(), this.ends.moved(), this.constructions.moved());
  }

  static default(): State {
    "use inline";
    return new State(
      /* insideComponent */ AncestorMemo.default(),
      /* constructedVariables */ VariableFlags.default(),
      /* ends */ IdMap.default_4(),
      new Vec<Construction>(),
    );
  }

  /** upstream's `isConstruction`. For oxlint only `Some` or `null` matters. */
  isConstruction(this: Pinned<State>, value: Expr, element: Expr, isOxlint: boolean): Construction | null {
    const isConstructedVariable = (it: SemanticSymbol): boolean => isConstructed(this.constructedVariables, it, isOxlint);
    const trace = new Trace(value, null, null);
    const scope = nodeScope({ kind: NodeKind.Expr, value: element });
    const construction = trace.findConstruction(Origin.Value, scope, isOxlint, isConstructedVariable);
    if (construction === null) return null;
    const constructionTrace = construction.trace;
    const variable = construction.variable;
    let end: End;
    if (!(variable !== null && !isOxlint)) {
      end = new End("", normalize({ kind: NodeKind.Expr, value: constructionTrace.expr }));
    } else {
      const endOf = this.endOf(variable);
      if (endOf === null) return null;
      end = endOf;
    }
    return new Construction(element, constructionTrace.kind ?? end.kind, end.node, constructionTrace.usage);
  }

  /** Visits each variable once. Returns `null` where upstream would recurse forever. */
  endOf(this: Pinned<State>, variable: SemanticSymbol): End | null {
    const isConstructedVariable = (it: SemanticSymbol): boolean => isConstructed(this.constructedVariables, it, false);
    const path = pinned(new Vec<Step>(96));
    let end2: End | null;
    for (;;) {
      let isNew: boolean = false;
      const to = this.ends.ids.getOrInsertWith_2<End>(variable.index, () => {
        isNew = true;
        return null;
      });
      const known = aimed<End | null>(to);
      if (!isNew) {
        end2 = known;
        break;
      }
      const definition = definitionOf(variable, false);
      if (definition === null) {
        end2 = null;
        break;
      }
      if (definition !== null && definition.kind === DefinitionKind.FunctionOrClass) {
        const node = definition.value;
        path.push(new Step(variable, null));
        end2 = new End("function declaration", node);
        break;
      }
      if (!(definition !== null && definition.kind === DefinitionKind.Init)) unreachable();
      const definitionInit = definition.value;
      const init: Trace = new Trace(definitionInit, null, null);
      const found = init.findConstruction(Origin.Init, variable.scope(), false, isConstructedVariable);
      if (found === null) {
        end2 = null;
        break;
      }
      path.push(new Step(variable, found.trace.kind));
      const next = found.variable;
      if (next === null) {
        end2 = new End("", normalize({ kind: NodeKind.Expr, value: found.trace.expr }));
        break;
      }
      variable = next;
    }
    let end = end2;
    const all = path.all();
    for (let i = all.length - 1; i >= 0; i--) {
      const step = all[i];
      end = end !== null ? new End(step.kind ?? end.kind, end.node) : null;
      this.ends.insert_2(step.variable, end);
    }
    return end;
  }
}

/** The result of upstream's `isConstruction`. */
class Construction implements Value {
  constructor(
    readonly element: Expr,
    readonly kind: string,
    readonly node: Node,
    readonly usage: Expr | null,
  ) {}

  report(cx: Pinned<Cx<JsxNoConstructedContextValues, Pinned<State>>>): void {
    const at = estreeSpan(this.node);
    const kind = this.kind;
    const isFunction = kind === "function expression" || kind === "function declaration";
    const usage = this.usage;
    const message =
      usage !== null && isFunction
        ? WITH_IDENTIFIER_MSG_FUNC
        : usage !== null && !isFunction
          ? WITH_IDENTIFIER_MSG
          : usage === null && isFunction
            ? DEFAULT_MSG_FUNC
            : DEFAULT_MSG;
    const report = pinned(cx.report(at, message).data("type", this.kind).data<u32>("nodeLine", lineOf(cx.base.file, at.start)));
    let reportLives = true;
    try {
      const usage = this.usage;
      if (usage !== null) {
        // `usage.name`
        const ident = usage.asIdent();
        const name = ident !== null ? ident.bytes() : letters("undefined");
        reportLives = false;
        report.data<u32>("usageLine", lineOf(cx.base.file, usage.span().start)).data<Bytes>("variableName", name).drop();
        return;
      }
      return;
    } finally {
      if (reportLives) report.drop();
    }
  }
}

/** That result's `type` and `node`. */
class End implements Value {
  constructor(
    readonly kind: string,
    readonly node: Node,
  ) {}
}

/** A variable on the path to its construction, with the `type` if its own initializer determines it. */
class Step implements Value {
  constructor(
    readonly variable: SemanticSymbol,
    readonly kind: string | null,
  ) {}
}

/** An expression on the path from the attribute's value to the construction. */
class Trace implements Value {
  constructor(
    readonly expr: Expr,
    /** The outermost variable, member expression object or assignment on the path. */
    readonly usage: Expr | null,
    /** `type`, if the path so far determines it. */
    readonly kind: string | null,
  ) {}

  /**
   * upstream's `isConstruction`, oxlint's `is_constructed_expression` and `is_construction_expression`. Stops at the
   * first expression that creates a new value every time, or at a variable for which `isConstructed` returns true.
   */
  findConstruction(origin: Origin, scope: Scope, isOxlint: boolean, isConstructed: (a: SemanticSymbol) => boolean): Found | null {
    const self = this;
    const isValueForOxlint = isOxlint && origin === Origin.Value;
    const pending = pinned(new Vec<Trace>(320));
    pending.push(self);
    while (pending.length > 0) {
      const trace = pending.pop();
      // oxlint looks through every TypeScript wrapper, upstream only through `as`.
      const expr = isOxlint ? getInnerExpression(trace.expr) : trace.expr;
      const exprKind = expr.kind();
      let kind: string;
      matched: {
        switch (exprKind.kind) {
          case ExprKindTag.Object:
            kind = "object";
            break matched;
          case ExprKindTag.Array:
            kind = "array";
            break matched;
          case ExprKindTag.Fn:
            kind = "function expression";
            break matched;
          case ExprKindTag.Class:
            kind = "class expression";
            break matched;
          case ExprKindTag.New:
            kind = "new expression";
            break matched;
          case ExprKindTag.Jsx: {
            const jsx = exprKind.value;
            if (jsx.isFragment()) {
              kind = "JSX fragment";
              break matched;
            }
            kind = "JSX element";
            break matched;
          }
          case ExprKindTag.Regex:
            if (!isValueForOxlint) {
              kind = "regular expression";
              break matched;
            }
            break;
          case ExprKindTag.Unary: {
            if (
              (exprKind.op === UnOp.PreInc ||
                exprKind.op === UnOp.PreDec ||
                exprKind.op === UnOp.PostInc ||
                exprKind.op === UnOp.PostDec) &&
              isValueForOxlint
            ) {
              kind = "";
              break matched;
            }
            const operand = exprKind.operand;
            if (isValueForOxlint) {
              pending.push(new Trace(operand, trace.usage, trace.kind));
              continue;
            }
            break;
          }
          case ExprKindTag.Assign: {
            if (isValueForOxlint) {
              kind = "";
              break matched;
            }
            const value = exprKind.value;
            const usage: Expr | null = trace.usage ?? expr;
            pending.push(new Trace(value, usage, "assignment expression"));
            continue;
          }
          case ExprKindTag.TaggedTemplate:
            if (isValueForOxlint) {
              kind = "";
              break matched;
            }
            break;
          case ExprKindTag.Await:
            if (isValueForOxlint) {
              kind = "";
              break matched;
            }
            break;
          case ExprKindTag.Yield:
            if (isValueForOxlint) {
              kind = "";
              break matched;
            }
            break;
          case ExprKindTag.ImportCall:
            if (isValueForOxlint) {
              kind = "";
              break matched;
            }
            break;
          case ExprKindTag.Call: {
            const call = exprKind.value;
            if (isValueForOxlint) {
              const callee = call.callee();
              if (!callee.isParenthesized() && callee.asIdent()?.isAny(["useMemo", "useCallback"]) === true) continue;
              kind = "";
              break matched;
            }
            break;
          }
          case ExprKindTag.Template: {
            const template = exprKind.value;
            if (isValueForOxlint && !template.getExprs().isEmpty(Expr)) {
              kind = "";
              break matched;
            }
            break;
          }
          case ExprKindTag.Binary: {
            const op = exprKind.op;
            const { left, right } = exprKind;
            if (
              op === BinOp.And ||
              op === BinOp.Or ||
              op === BinOp.Nullish ||
              (isValueForOxlint && left.tag() !== ExprTag.PrivateIdentifier)
            ) {
              pending.pushAll(new Trace(right, trace.usage, trace.kind), new Trace(left, trace.usage, trace.kind));
              continue;
            }
            break;
          }
          case ExprKindTag.Cond: {
            const { yes, no } = exprKind;
            pending.pushAll(new Trace(no, trace.usage, trace.kind), new Trace(yes, trace.usage, trace.kind));
            continue;
          }
          case ExprKindTag.As: {
            const inner = exprKind.expr;
            if (!expr.isAngleBracketAssertion()) {
              pending.push(new Trace(inner, trace.usage, trace.kind));
              continue;
            }
            break;
          }
          case ExprKindTag.AsConst: {
            const inner = exprKind.value;
            if (!expr.isAngleBracketAssertion()) {
              pending.push(new Trace(inner, trace.usage, trace.kind));
              continue;
            }
            break;
          }
          case ExprKindTag.Dot: {
            const obj = exprKind.obj;
            if (!isOxlint && !expr.isChainRoot()) {
              pending.push(new Trace(obj, trace.usage ?? obj, trace.kind));
              continue;
            }
            break;
          }
          case ExprKindTag.Index: {
            const obj = exprKind.obj;
            if (!isOxlint && !expr.isChainRoot()) {
              pending.push(new Trace(obj, trace.usage ?? obj, trace.kind));
              continue;
            }
            break;
          }
          case ExprKindTag.Ident: {
            const name = exprKind.value;
            // upstream only sees the variables of the element's own scope.
            const variable = isOxlint ? expr.symbol() : scope.getName(name);
            if (variable !== null && isConstructed(variable)) return new Found(new Trace(expr, trace.usage ?? expr, trace.kind), variable);
            continue;
          }
        }
        continue;
      }
      return new Found(new Trace(expr, trace.usage, trace.kind ?? kind), null);
    }
    return null;
  }
}

/** The end of a path. */
class Found implements Value {
  constructor(
    readonly trace: Trace,
    /** `trace.expr` is this variable, which is constructed on every run. */
    readonly variable: SemanticSymbol | null,
  ) {}
}

/** oxlint checks the attribute's value differently from a variable's initializer. */
const enum Origin {
  Value,
  Init,
}

/** How a variable is declared. */
const enum DefinitionKind {
  /** A function or a class. */
  FunctionOrClass,
  Init,
}
type Definition =
  { readonly kind: DefinitionKind.FunctionOrClass; readonly value: Node } | { readonly kind: DefinitionKind.Init; readonly value: Expr };

/** `<A.Provider>`, or `<A>` with `const A = createContext()` */
function isContextProvider(name: Expr, isOxlint: boolean): boolean {
  const kind = name.kind();
  switch (kind.kind) {
    case ExprKindTag.Dot:
      return kind.name.name.is("Provider");
    case ExprKindTag.Ident: {
      const ident = kind.value;
      if (isOxlint) {
        const all = ident.bytes();
        if (all.length > 0 && isAsciiLower(all[0])) return false;
      }
      const ident2 = kind.value;
      // upstream looks the name up, even if it's a type's name.
      const variable = isOxlint ? name.symbol() : nodeScope({ kind: NodeKind.Expr, value: name }).resolveName(ident2);
      let semanticDeclaration: Declaration | null;
      if (variable !== null) {
        const file = variable.file;
        const variable2 = variable.variable();
        const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
        const variableFile = variable.file;
        const variable3 = variable.variable();
        const decls: Lasting<Decl[]> = variable3 !== null ? variables(variableFile).declarationsOf(variable3) : [];
        let found: Declaration | null = null;
        for (const decl of decls) {
          found = newDeclaration(variableFile, decl);
          break;
        }
        semanticDeclaration = found;
      } else {
        semanticDeclaration = null;
      }
      const node2 = semanticDeclaration !== null ? lintSemanticDeclarationNode(semanticDeclaration) : null;
      if (node2 !== null && node2.kind === NodeKind.VarDecl) {
        const declarator = node2.value;
        const expr = declarator.init();
        if (expr !== null && isCreateContextCall(expr, isOxlint)) return true;
      }
      // For oxlint `<a>` is an HTML element's name.
      return false;
    }
    default:
      return false;
  }
}

/** `createContext()`, `React.createContext()` */
function isCreateContextCall(expr: Expr, isOxlint: boolean): boolean {
  // oxlint's AST keeps parentheses as nodes.
  const call = expr.asCall();
  const it = call !== null ? call.callee() : null;
  if (!(
    it !== null &&
    !expr.isChainRoot() &&
    !(isOxlint && expr.isParenthesized()) &&
    !it.isChainRoot() &&
    !(isOxlint && it.isParenthesized())
  ))
    return false;
  const kind = it.kind();
  if (kind.kind === ExprKindTag.Ident) return kind.value.is("createContext");
  if (!isOxlint) {
    // upstream also accepts `React[createContext]()` and `React.#createContext()`.
    return isMemberCalled(it, "createContext") && it.object()?.isIdent("React") === true;
  }
  if (kind.kind === ExprKindTag.Dot) {
    const { obj, name } = kind;
    return obj.isIdent("React") && !obj.isParenthesized() && name.name.is("createContext");
  }
  return false;
}

function isConstructed(known: Pinned<VariableFlags>, variable: SemanticSymbol, isOxlint: boolean): boolean {
  "use inline";
  return known.ofVariable(variable, it => declaredWith(it, isOxlint)) !== 0;
}

function definitionOf(variable: SemanticSymbol, isOxlint: boolean): Definition | null {
  // For oxlint a top-level declaration is only evaluated once.
  if (isOxlint && variable.scope().node().kind === NodeKind.File) return null;
  // oxlint uses the first declaration, upstream the last.
  const file = variable.file;
  const variable2 = variable.variable();
  const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
  let declarations: Lasting<Declaration[]> = mappedList<Decl, Declaration>(all, item => newDeclaration(file, item)).all();
  let declaration2: Declaration | null;
  if (isOxlint) {
    const left = declarations;
    if (left.length > 0) declarations = subarray(left, 1);
    declaration2 = left.length > 0 ? left[0] : null;
  } else {
    const left = declarations;
    if (left.length > 0) declarations = subarray(left, 0, left.length - 1);
    declaration2 = left.length > 0 ? left[left.length - 1] : null;
  }
  if (declaration2 === null) return null;
  const declaration = declaration2;
  switch (declaration.kind) {
    case DeclarationTag.Fn: {
      const function_ = declaration.value;
      if (isOxlint || function_.hasBody()) {
        // For upstream a `TSDeclareFunction` isn't a function, and a class isn't handled.
        return { kind: DefinitionKind.FunctionOrClass, value: { kind: NodeKind.Func, value: function_ } };
      }
      break;
    }
    case DeclarationTag.Class: {
      const class_ = declaration.value;
      if (isOxlint) return { kind: DefinitionKind.FunctionOrClass, value: { kind: NodeKind.Class, value: class_ } };
      break;
    }
    case DeclarationTag.Var: {
      const declarationNode = lintSemanticDeclarationNode(declaration);
      if (declarationNode !== null && declarationNode.kind === NodeKind.VarDecl) {
        const declarator = declarationNode.value;
        const init = declarator.init();
        return init !== null ? { kind: DefinitionKind.Init, value: init } : null;
      }
      return null;
    }
  }
  return null;
}

/** Returns 1 if the variable's declaration creates a new value, plus the variables it can also evaluate to. */
function declaredWith(variable: SemanticSymbol, isOxlint: boolean): [u8, Pinned<Vec<SemanticSymbol>>] {
  const variables = pinned(new Vec<SemanticSymbol>(64));
  const definition = definitionOf(variable, isOxlint);
  let createsValue: boolean;
  if (definition === null) {
    createsValue = false;
  } else if (definition !== null && definition.kind === DefinitionKind.FunctionOrClass) {
    createsValue = true;
  } else {
    if (!(definition !== null && definition.kind === DefinitionKind.Init)) unreachable();
    const init = definition.value;
    const trace = new Trace(init, null, null);
    const add = (it: SemanticSymbol): boolean => {
      variables.push(it);
      return false;
    };
    createsValue = trace.findConstruction(Origin.Init, variable.scope(), isOxlint, add) !== null;
  }
  return [bitOf(createsValue), variables];
}
