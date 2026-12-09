"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import type { Prop } from "../../ast/decl.ts";
import type { Expr, Jsx } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { fixerRemove } from "../../fix.ts";
import { AttributeValueKind, asJsxElement, getElementType, getPropValue, hasJsxPropIgnoreCase, parseJsxValue } from "../jsx.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforces that `aria-hidden="true"` is not set on focusable elements. */
export class NoAriaHiddenOnFocusable implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "no-aria-hidden-on-focusable", Kind.Problem).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): NoAriaHiddenOnFocusable {
    return new NoAriaHiddenOnFocusable();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoAriaHiddenOnFocusable>>): void {
    const jsxEl = asJsxElement(e);
    if (jsxEl !== null) {
      const ariaHiddenProp = hasJsxPropIgnoreCase(jsxEl, "aria-hidden");
      if (ariaHiddenProp !== null && isAriaHiddenTrue(ariaHiddenProp) && isFocusable(cx.base.file, jsxEl)) {
        cx.report(ariaHiddenProp, NO_ARIA_HIDDEN_ON_FOCUSABLE)
          .fix(fixer => pinned(fixerRemove(fixer, ariaHiddenProp)))
          .drop();
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_ARIA_HIDDEN_ON_FOCUSABLE: Message = Message.new("", "`aria-hidden` must not be true on focusable elements.");

function isAriaHiddenTrue(attr: Prop): boolean {
  "use inline";
  const propValue = getPropValue(attr);
  if (propValue !== null && propValue.kind === AttributeValueKind.StringLiteral) {
    const literal = propValue.value;
    return isText(literal.value, "true");
  }
  if (propValue !== null) return false;
  return true;
}

function isFocusable(file: File, element: Jsx): boolean {
  const item2 = hasJsxPropIgnoreCase(element, "tabIndex");
  const attrValue = item2 !== null ? getPropValue(item2) : null;
  if (attrValue !== null) {
    const jsxValue = parseJsxValue(attrValue);
    return jsxValue !== null && jsxValue >= 0;
  }
  const x = cowDeref_U8s(getElementType(file, element));
  if ((x.length === 1 && x[0] === ch("a")) || isText(x, "area")) return hasJsxPropIgnoreCase(element, "href") !== null;
  if (isText(x, "button") || isText(x, "input") || isText(x, "select") || isText(x, "textarea"))
    return hasJsxPropIgnoreCase(element, "disabled") === null;
  return false;
}
