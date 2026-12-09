"use on demand";
"use among threads";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { KeyKindTag, Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { isCreateElementCall, isJsx } from "../react.ts";
import { CREATE_ELEMENT_BIT } from "./tables.ts";
import { CREATE_ELEMENT_BIT_2 } from "../tables.ts";
import { nameOfKey } from "../util-ast.ts";
import { isCreateElement } from "../util-is-create-element.ts";
import { getFromContext } from "../util-pragma.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const CHILDREN_OR_DANGER: [string, string] = ["children", "dangerouslySetInnerHTML"];
const JSX_TABLE: Lasting<string[]> = [CHILDREN_OR_DANGER[0], CHILDREN_OR_DANGER[1]];

/** Disallow void DOM elements (e.g. `<img />`, `<br />`) from receiving children */
export class VoidDomElementsNoChildren implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "void-dom-elements-no-children", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx, ExprTag.Call]);
  }

  static new(given: Lasting<Json[]>): VoidDomElementsNoChildren {
    return new VoidDomElementsNoChildren();
  }

  narrow(file: File): On {
    // Upstream treats `React.#createElement()` as a `createElement` call.
    const on = pinned(On.new().withExprs([ExprTag.Jsx]));
    if (mentionsBit(file, CREATE_ELEMENT_BIT_2) || (!file.language.isOxlint && mentionsBit(file, CREATE_ELEMENT_BIT)))
      return on.callsNamed(["createElement"]);
    return on.copy();
  }

  start(file: File): Bytes | null | undefined {
    "use inline";
    // oxlint doesn't run the rule on files that can't contain JSX.
    return !file.language.isOxlint || isJsx(file) ? null : undefined;
  }

  onExpr(e: Expr, cx: Pinned<Cx<VoidDomElementsNoChildren, Bytes | null>>): void {
    "use inline";
    const tag = e.tag();
    if (tag === ExprTag.Jsx) {
      reactVoidDomElementsNoChildrenJsx(e, cx);
      return;
    }
    if (tag === ExprTag.Call) reactVoidDomElementsNoChildrenCall(e, cx);
  }
}

const NO_CHILDREN_IN_VOID_EL: Message = Message.new("noChildrenInVoidEl", "Void DOM element <{{element}} /> cannot receive children.");
const VOID_DOM_ELEMENTS_NO_CHILDREN: Message = Message.new("", 'Void DOM element <"{{tag}}" /> cannot receive children.');

const VOID_DOM_ELEMENTS: Lasting<string[]> = [
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "keygen",
  "link",
  "menuitem",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
];

/** Reports a void element that has children for one or both of `reasons`. `nameNode` is the node that spells `name`. */
function report(
  element: Expr,
  nameNode: Expr,
  name: Name,
  reasons: [boolean, boolean],
  cx: Pinned<Cx<VoidDomElementsNoChildren, Bytes | null>>,
): void {
  if (cx.base.file.language.isOxlint) {
    // oxlint reports once, at the name.
    if (true === reasons[0] || true === reasons[1]) cx.report(nameNode, VOID_DOM_ELEMENTS_NO_CHILDREN).data("tag", name).drop();
    return;
  }
  for (const item of [reasons[0], reasons[1]] as const) {
    if (!item) continue;
    cx.report(element, NO_CHILDREN_IN_VOID_EL).data("element", name).drop();
  }
}

function reactVoidDomElementsNoChildrenJsx(e: Expr, cx: Pinned<Cx<VoidDomElementsNoChildren, Bytes | null>>): void {
  const kind = e.kind();
  if (kind.kind !== ExprKindTag.Jsx) return;
  const jsx = kind.value;
  const identifier = jsx.tag();
  if (identifier !== null) {
    const name = identifier.asIdent();
    if (name !== null && name.isAny(VOID_DOM_ELEMENTS)) {
      const hasChildren = jsx.childrenWithWhitespace().next() !== null;
      const found = jsx.attrs().some(Prop, attr => {
        const key = attr.key();
        if (key === null) return false;
        return key.getName()?.isAny(JSX_TABLE) === true;
      });
      report(e, identifier, name, [hasChildren, found], cx);
    }
  }
}

function reactVoidDomElementsNoChildrenCall(e: Expr, cx: Pinned<Cx<VoidDomElementsNoChildren, Bytes | null>>): void {
  const call = e.asCall();
  if (call === null) return;
  const isOxlint = cx.base.file.language.isOxlint;
  // oxlint has nodes for parentheses, so it doesn't match a parenthesized argument.
  const arguments_ = call.args();
  const elementName = arguments_.first(Expr);
  if (elementName !== null && (!isOxlint || !elementName.isParenthesized())) {
    const name = elementName.asString();
    if (name !== null && name.isAny(VOID_DOM_ELEMENTS)) {
      const expr = arguments_.get(1, Expr);
      const expr2 = expr !== null && (!isOxlint || !expr.isParenthesized()) ? expr : null;
      const exprKind = expr2 !== null ? expr2.kind() : null;
      if (exprKind !== null && exprKind.kind === ExprKindTag.Object) {
        const properties = exprKind.value;
        let holds: boolean;
        if (isOxlint) {
          // oxlint accepts `createElement` on anything but `document`.
          holds = isCreateElementCall(call);
        } else {
          cx.state ??= getFromContext(cx.base.file);
          holds = isCreateElement(e, cx.state);
        }
        if (holds) {
          const found = properties.some(Prop, property => {
            const key = property.key();
            if (key === null) return false;
            if (isOxlint) {
              const kind = key.kind;
              if (kind.kind === KeyKindTag.Ident && kind.value.isAny(JSX_TABLE)) return true;
              return false;
            }
            // oxlint doesn't match `[children]: ..`.
            const it = nameOfKey(key);
            return it !== null && JSX_TABLE.some(x => isText(it, x));
          });
          report(e, elementName, name, [arguments_.getLen(Expr) > 2, found], cx);
        }
      }
    }
  }
}
