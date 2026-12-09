"use on demand";
"use among threads";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { type Key, Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag, JsxChildKind } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { staticName } from "../../oxlint/ast-util.ts";
import { isCreateElementCall } from "../react.ts";
import { CREATE_ELEMENT_BIT } from "./tables.ts";
import { CREATE_ELEMENT_BIT_2 } from "../tables.ts";
import { nameOfKey } from "../util-ast.ts";
import { isCreateElement } from "../util-is-create-element.ts";
import { getFromContext } from "../util-pragma.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { isFunctionWithBody } from "../../utils/ast-utils.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const CHILDREN_BIT: u32 = bitOfName("children");

/** Disallow passing of children as props */
export class NoChildrenProp implements Value {
  constructor(
    /** oxlint doesn't have this option. */
    readonly allowFunctions: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "no-children-prop", Kind.None).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx, ExprTag.Call]);
  }

  static new(options: Lasting<Json[]>): NoChildrenProp {
    "use inline";
    return new NoChildrenProp(objectBoolOr(optionsObject(options, 0), "allowFunctions", false));
  }

  narrow(file: File): On {
    const on = pinned(On.new().withExprs([ExprTag.Jsx]));
    // Upstream treats `React.#createElement` as `React.createElement`.
    if (mentionsBit(file, CREATE_ELEMENT_BIT_2) || (!file.language.isOxlint && mentionsBit(file, CREATE_ELEMENT_BIT)))
      return on.callsNamed(["createElement"]);
    return on.copy();
  }

  start(file: File): Bytes | null | undefined {
    return mentionsBit(file, CHILDREN_BIT) || (this.allowFunctions && !file.language.isOxlint) ? null : undefined;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoChildrenProp, Bytes | null>>): void {
    "use inline";
    const tag = e.tag();
    if (tag === ExprTag.Jsx) {
      this.jsx(e, cx);
      return;
    }
    if (tag === ExprTag.Call) this.withCall(e, cx);
  }

  isFunction(node: Expr): boolean {
    if (!this.allowFunctions) return false;
    const func = node.asFn();
    return func !== null && isFunctionWithBody(func);
  }

  jsx(e: Expr, cx: Pinned<Cx<NoChildrenProp, Bytes | null>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const isOxlint = cx.base.file.language.isOxlint;
    for (const attribute of jsx.attrs().each(Prop)) {
      const key = attribute.key();
      if (!(key !== null && key.is("children"))) continue;
      if (isOxlint) {
        // oxlint reports the name.
        cx.report(key.span(cx.base.file), NO_CHILDREN_PROP).drop();
      } else {
        const it = attribute.value();
        if (!(it !== null && it.jsxContainerSpan() !== null && this.isFunction(it))) cx.report(attribute, NEST_CHILDREN).drop();
      }
    }
    if (isOxlint || !this.allowFunctions || jsx.isFragment()) return;
    const children = pinned(jsx.childrenWithWhitespace());
    const jsxChild = children.next();
    const childrenJsxChild = children.next();
    if (jsxChild !== null && jsxChild.kind === JsxChildKind.Expr && childrenJsxChild === null) {
      const child = jsxChild.value;
      if (child.jsxContainerSpan() !== null && this.isFunction(child)) cx.report(e, NEST_FUNCTION).drop();
    }
  }

  withCall(e: Expr, cx: Pinned<Cx<NoChildrenProp, Bytes | null>>): void {
    const call = e.asCall();
    if (call === null) return;
    const isOxlint = cx.base.file.language.isOxlint;
    const arguments_ = call.args();
    // oxlint's AST has a node for parentheses.
    const expr = arguments_.get(1, Expr);
    const expr2 = expr !== null && (!isOxlint || !expr.isParenthesized()) ? expr : null;
    const exprKind = expr2 !== null ? expr2.kind() : null;
    if (!(exprKind !== null && exprKind.kind === ExprKindTag.Object)) return;
    const properties = exprKind.value;
    // oxlint accepts any `createElement` except `document.createElement`.
    if (isOxlint) {
      if (!isCreateElementCall(call)) return;
    } else {
      const file = cx.base.file;
      if (cx.state === null) cx.state = getFromContext(file);
      if (!isCreateElement(e, cx.state)) return;
    }
    let childrenProp: [Prop, Key] | null = null;
    for (const property of properties.each(Prop)) {
      const f = (it: Prop): [Prop, Key] | null => {
        const key = it.key();
        let key2: Key | null;
        if (key !== null) {
          let holds: boolean;
          if (isOxlint) {
            // oxlint also accepts `"children"`, but not `[children]`.
            holds = staticName(key)?.is("children") === true;
          } else {
            const name = nameOfKey(key);
            holds = name !== null && isText(name, "children");
          }
          key2 = holds ? key : null;
        } else {
          key2 = null;
        }
        if (key2 === null) return null;
        return [it, key2];
      };
      const prop = f(property);
      if (prop !== null) {
        childrenProp = prop;
        break;
      }
    }
    if (childrenProp !== null) {
      const key = childrenProp[1];
      if (isOxlint) {
        // oxlint reports the key.
        cx.report(key.innerSpan(cx.base.file), NO_CHILDREN_PROP).drop();
        return;
      }
    }
    if (childrenProp !== null) {
      const childrenProp2 = childrenProp[0];
      const expr = childrenProp2.value();
      if (expr !== null && !this.isFunction(expr)) {
        cx.report(e, PASS_CHILDREN_AS_ARGS).drop();
        return;
      }
    }
    if (childrenProp === null && !isOxlint && arguments_.getLen(Expr) === 3) {
      const expr = arguments_.get(2, Expr);
      if (expr !== null && this.isFunction(expr)) cx.report(e, PASS_FUNCTION_AS_ARGS).drop();
    }
  }
}

const NEST_CHILDREN: Message = Message.new(
  "nestChildren",
  "Do not pass children as props. Instead, nest children between the opening and closing tags.",
);

const PASS_CHILDREN_AS_ARGS: Message = Message.new(
  "passChildrenAsArgs",
  "Do not pass children as props. Instead, pass them as additional arguments to React.createElement.",
);

const NEST_FUNCTION: Message = Message.new(
  "nestFunction",
  "Do not nest a function between the opening and closing tags. Instead, pass it as a prop.",
);

const PASS_FUNCTION_AS_ARGS: Message = Message.new(
  "passFunctionAsArgs",
  "Do not pass a function as an additional argument to React.createElement. Instead, pass it as a prop.",
);

const NO_CHILDREN_PROP: Message = Message.new("", "Avoid passing children using a prop.");
