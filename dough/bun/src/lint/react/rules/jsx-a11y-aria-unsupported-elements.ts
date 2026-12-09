"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { Prop } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { fixerRemove } from "../../fix.ts";
import { containsName } from "../../oxlint/text.ts";
import { RESERVED_HTML_TAG, cowToAsciiLowercase, isValidAriaProperty } from "../a11y.ts";
import { asJsxElement, getElementType, getJsxAttributeName } from "../jsx.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforces that reserved DOM elements do not contain ARIA roles, states, or properties. */
export class AriaUnsupportedElements implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "aria-unsupported-elements", Kind.Problem).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): AriaUnsupportedElements {
    return new AriaUnsupportedElements();
  }

  onExpr(e: Expr, cx: Pinned<Cx<AriaUnsupportedElements>>): void {
    const jsxEl = asJsxElement(e);
    if (jsxEl === null) return;
    if (!containsName(RESERVED_HTML_TAG, cowDeref_U8s(getElementType(cx.base.file, jsxEl)))) return;
    for (const attr of jsxEl.attrs().each(Prop)) {
      const text = getJsxAttributeName(attr);
      if (text === null) continue;
      const attrName = cowToAsciiLowercase(text);
      if (isText(cowDeref_U8s(attrName), "role") || isValidAriaProperty(cowDeref_U8s(attrName))) {
        const gone = pinned(
          cx
            .report(attr, ARIA_UNSUPPORTED_ELEMENTS)
            .data("attr_name", attrName)
            .fix(fixer => pinned(fixerRemove(fixer, attr))),
        );
        gone.drop();
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const ARIA_UNSUPPORTED_ELEMENTS: Message = Message.new("", "This element does not support ARIA roles, states, or properties.");
