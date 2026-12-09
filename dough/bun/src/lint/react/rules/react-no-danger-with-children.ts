"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { containsJsLineBreak, isAllJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { Prop } from "../../ast/decl.ts";
import { Expr, type ExprKind, ExprKindTag, type Jsx, type JsxChild, JsxChildKind, getValueOfExprKind_5 } from "../../ast/expr.ts";
import { type List, slice } from "../../ast/index.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { getInnerExpression, staticName } from "../../oxlint/ast-util.ts";
import { type Child, ChildKind, asJsxElement } from "../jsx.ts";
import { VariableFlags, isPaddingSpaces } from "../react.ts";
import { CREATE_ELEMENT_BIT, DANGEROUSLY_SET_INNER_HTML_BIT } from "./tables.ts";
import { CREATE_ELEMENT_BIT_2 } from "../tables.ts";
import { nameOfKey } from "../util-ast.ts";
import { isMemberCalled } from "../util-is-create-element.ts";
import { getVariableFromContext } from "../util-variable.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Declaration, type SemanticSymbol, declarationNode, newDeclaration, variables } from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import { type Cow, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow when a DOM element is using both children and dangerouslySetInnerHTML. */
export class NoDangerWithChildren implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "no-danger-with-children", Kind.None).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx, ExprTag.Call]);
  }

  static new(given: Lasting<Json[]>): NoDangerWithChildren {
    return new NoDangerWithChildren();
  }

  narrow(file: File): On {
    const on = pinned(On.new().withExprs([ExprTag.Jsx]));
    // For upstream `a.#createElement` counts too.
    if (!mentionsBit(file, CREATE_ELEMENT_BIT_2) && (file.language.isOxlint || !mentionsBit(file, CREATE_ELEMENT_BIT))) return on.copy();
    return on.methodCalls(["createElement"]);
  }

  start(file: File): State | null {
    if (!mentionsBit(file, DANGEROUSLY_SET_INNER_HTML_BIT)) return null;
    return State.default();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoDangerWithChildren, State>>): void {
    "use inline";
    const tag = e.tag();
    if (tag === ExprTag.Jsx) {
      this.jsx(e, cx);
      return;
    }
    if (tag === ExprTag.Call) this.withCall(e, cx);
  }

  jsx(e: Expr, cx: Pinned<Cx<NoDangerWithChildren, State>>): void {
    const jsx = asJsxElement(e);
    if (jsx === null) return;
    if (jsx.attrs().isEmpty(Prop)) return;
    const isOxlint = cx.base.file.language.isOxlint;
    const props = propsOfElement(e, jsx, cx.state.propsOfVariables, isOxlint);
    if ((props & DANGER) !== 0) {
      let holds: boolean = (props & CHILDREN) !== 0;
      if (!holds) {
        if (isOxlint) {
          // Children are either passed as `children={}` or placed between the tags.
          const iterator = jsx.childrenWithWhitespace();
          const childrenWithWhitespace = jsx.childrenWithWhitespace();
          let found: Child | null = null;
          for (let child = childrenWithWhitespace.next(); child !== null; child = childrenWithWhitespace.next()) {
            if (child.kind === JsxChildKind.Whitespace) {
              const span = child.value;
              found = { kind: ChildKind.Text, value: slice(cx.base.file, span) };
            } else {
              const e = child.value;
              const kind = e.kind();
              matched: {
                switch (kind.kind) {
                  case ExprKindTag.Spread:
                    if (e.jsxContainerSpan() !== null) {
                      found = { kind: ChildKind.Spread };
                      break matched;
                    }
                    break;
                }
                if (e.jsxContainerSpan() !== null) {
                  found = { kind: ChildKind.ExpressionContainer, value: e };
                  break matched;
                }
                switch (kind.kind) {
                  case ExprKindTag.Jsx: {
                    const jsx2 = kind.value;
                    if (jsx2.isFragment()) {
                      found = { kind: ChildKind.Fragment, value: jsx2 };
                      break matched;
                    }
                    const jsx3 = kind.value;
                    found = { kind: ChildKind.Element, value: jsx3 };
                    break matched;
                  }
                }
                found = { kind: ChildKind.Text, value: e.text() };
              }
            }
            break;
          }
          holds = found !== null && !isPaddingSpaces(found);
        } else {
          const child = jsx.childrenWithWhitespace().next();
          holds = child !== null && !isLineBreak(cx.base.file, child);
        }
      }
      if (holds) cx.report(e, message(isOxlint)).drop();
    }
  }

  withCall(e: Expr, cx: Pinned<Cx<NoDangerWithChildren, State>>): void {
    const call = e.asCall();
    if (call === null) return;
    const isOxlint = cx.base.file.language.isOxlint;
    // oxlint's AST has a node for parentheses, and it only accepts `a.createElement`.
    const arguments_ = call.args();
    const callee = call.callee();
    if (arguments_.getLen(Expr) <= 1) return;
    const name = callee.memberName();
    if (
      !(name !== null && isOxlint
        ? name.name.is("createElement") && !callee.isParenthesized()
        : !isOxlint && isMemberCalled(callee, "createElement"))
    )
      return;
    const it = arguments_.get(1, Expr);
    if (!(it !== null && it.tag() !== ExprTag.Spread && !(isOxlint && it.isParenthesized()))) return;
    const known = cx.state.propsOfVariables;
    const kind = it.kind();
    let props: u8;
    switch (kind.kind) {
      case ExprKindTag.Object: {
        const properties = kind.value;
        if (isOxlint) {
          // oxlint doesn't follow spreads here.
          props = propsOfObject(properties, isOxlint);
          break;
        }
        const properties2 = kind.value;
        const all = variablesSpreadIn(it, properties2, isOxlint).all();
        const own = propsOfObject(properties2, isOxlint);
        let sum: u8 = own;
        for (const item of all) sum = sum | propsOfVariable(item, known, isOxlint);
        props = sum;
        break;
      }
      case ExprKindTag.Ident: {
        const it2 = variable(it, { kind: NodeKind.Expr, value: e }, isOxlint);
        props = it2 !== null ? propsOfVariable(it2, known, isOxlint) : 0;
        break;
      }
      default:
        props = 0;
    }
    // A third argument is a child.
    if ((props & DANGER) !== 0 && ((props & CHILDREN) !== 0 || arguments_.getLen(Expr) > 2)) cx.report(e, message(isOxlint)).drop();
  }
}

const DANGER_WITH_CHILDREN: Message = Message.new("dangerWithChildren", "Only set one of `children` or `props.dangerouslySetInnerHTML`");
const NO_DANGER_WITH_CHILDREN: Message = Message.new("", "Only set one of `children` or `props.dangerouslySetInnerHTML`");

/** Flags for which of the two props something has. */
const CHILDREN: u8 = 1 << 0;

const DANGER: u8 = 1 << 1;

export class State implements Value {
  constructor(readonly propsOfVariables: Pinned<VariableFlags>) {}

  static default(): State {
    return new State(VariableFlags.default());
  }
}

function message(isOxlint: boolean): Message {
  "use inline";
  if (isOxlint) return NO_DANGER_WITH_CHILDREN;
  return DANGER_WITH_CHILDREN;
}

function prop(name: Bytes): u8 {
  "use inline";
  if (isText(name, "children")) return CHILDREN;
  if (isText(name, "dangerouslySetInnerHTML")) return DANGER;
  return 0;
}

function isLineBreak(file: File, child: JsxChild): boolean {
  let rawText: Bytes;
  let cow: Cow<Bytes, Pinned<Buf>> | null;
  switch (child.kind) {
    case JsxChildKind.Whitespace: {
      const span = child.value;
      rawText = slice(file, span);
      cow = null;
      break;
    }
    case JsxChildKind.Expr: {
      const e = child.value;
      if (e.isJsxText()) {
        rawText = e.text();
        cow = e.jsxTextValue();
        break;
      }
      return false;
    }
  }
  return containsJsLineBreak(rawText) && isAllJsWhitespace(cow !== null ? cowDeref_U8s(cow) : rawText);
}

/** Returns the flags for the element's own attributes plus the properties of the variables it spreads. */
function propsOfElement(e: Expr, jsx: Jsx, known: Pinned<VariableFlags>, isOxlint: boolean): u8 {
  let sum: u8 = 0;
  for (const attribute of jsx.attrs().each(Prop)) {
    const kind = attribute.kind();
    let x: u8;
    if (kind === PropKind.Spread) {
      const ident = attribute.value();
      const it = ident !== null ? variable(ident, { kind: NodeKind.Expr, value: e }, isOxlint) : null;
      x = it !== null ? propsOfVariable(it, known, isOxlint) : 0;
    } else {
      const key = attribute.key();
      const name = key !== null ? key.getName() : null;
      x = name !== null ? prop(name.bytes()) : 0;
    }
    sum = sum | x;
  }
  return sum;
}

/** Returns the variable that `ident` refers to at `node`. */
function variable(ident: Expr, node: Node, isOxlint: boolean): SemanticSymbol | null {
  // oxlint looks through parentheses and TypeScript wrappers.
  if (isOxlint) return getInnerExpression(ident).symbol();
  const name = ident.asIdent();
  if (name === null) return null;
  return getVariableFromContext(node, name);
}

/**
 * For a variable initialized with an object literal: returns the flags for the object's properties, plus those of the
 * variables it spreads.
 */
function propsOfVariable(variable: SemanticSymbol, known: Pinned<VariableFlags>, isOxlint: boolean): u8 {
  "use inline";
  return known.ofVariable(variable, it => declaredWith(it, isOxlint));
}

function declaredWith(variable: SemanticSymbol, isOxlint: boolean): [u8, Pinned<Vec<SemanticSymbol>>] {
  const file = variable.file;
  const variable2 = variable.variable();
  const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
  const variableFile = variable.file;
  const variable3 = variable.variable();
  const decls: Lasting<Decl[]> = variable3 !== null ? variables(variableFile).declarationsOf(variable3) : [];
  let semanticDeclaration: Declaration | null = null;
  for (const decl of decls) {
    semanticDeclaration = newDeclaration(variableFile, decl);
    break;
  }
  const node2 = semanticDeclaration !== null ? declarationNode(semanticDeclaration) : null;
  let init: Expr | null;
  if (node2 !== null && node2.kind === NodeKind.VarDecl) {
    const declarator = node2.value;
    const declaratorInit = declarator.init();
    init = declaratorInit !== null && !(isOxlint && declaratorInit.isParenthesized()) ? declaratorInit : null;
  } else {
    init = null;
  }
  const expr: [Expr, ExprKind] | null = init !== null ? [init, init.kind()] : null;
  if (expr !== null && expr[1].kind === ExprKindTag.Object) {
    const init = expr[0];
    const properties = getValueOfExprKind_5(expr[1]);
    return [propsOfObject(properties, isOxlint), variablesSpreadIn(init, properties, isOxlint)];
  }
  return [0, new Vec<SemanticSymbol>(64)];
}

function variablesSpreadIn(object: Expr, properties: List<Prop>, isOxlint: boolean): Vec<SemanticSymbol> {
  const all = pinned(new Vec<SemanticSymbol>(64));
  for (const property of properties.each(Prop)) {
    if (property.kind() !== PropKind.Spread) continue;
    const ident = property.value();
    if (ident === null) continue;
    const identVariable = variable(ident, { kind: NodeKind.Expr, value: object }, isOxlint);
    if (identVariable === null) continue;
    all.push(identVariable);
  }
  return all.moved();
}

function propsOfObject(properties: List<Prop>, isOxlint: boolean): u8 {
  let sum: u8 = 0;
  for (const property of properties.each(Prop)) {
    const key = property.key();
    let name: Bytes | null;
    if (key !== null) {
      if (isOxlint) {
        // oxlint uses the key's static value, upstream the name as written: `[children]`, not `"children"`.
        const keyStaticName = staticName(key);
        name = keyStaticName !== null ? keyStaticName.bytes() : null;
      } else {
        name = nameOfKey(key);
      }
    } else {
      name = null;
    }
    if (name === null) continue;
    sum |= prop(name);
  }
  return sum;
}
