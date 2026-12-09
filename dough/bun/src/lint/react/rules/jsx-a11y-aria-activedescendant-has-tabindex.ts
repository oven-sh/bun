"use on demand";
"use among threads";
import { ch } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import type { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { containsName } from "../../oxlint/text.ts";
import { HTML_TAG, isInteractiveElement } from "../a11y.ts";
import { asJsxElement, getElementType, getPropValue, hasJsxPropIgnoreCase, parseJsxValue } from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce elements with aria-activedescendant are tabbable. */
export class AriaActivedescendantHasTabindex implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "aria-activedescendant-has-tabindex", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): AriaActivedescendantHasTabindex {
    return new AriaActivedescendantHasTabindex();
  }

  onExpr(e: Expr, cx: Pinned<Cx<AriaActivedescendantHasTabindex>>): void {
    const jsxOpeningEl = asJsxElement(e);
    if (jsxOpeningEl === null) return;
    if (hasJsxPropIgnoreCase(jsxOpeningEl, "aria-activedescendant") === null) return;
    const elementType = getElementType(cx.base.file, jsxOpeningEl);
    if (!containsName(HTML_TAG, cowDeref_U8s(elementType))) return;
    const tabIndexAttr = hasJsxPropIgnoreCase(jsxOpeningEl, "tabIndex");
    if (tabIndexAttr !== null && !isValidTabIndexAttr(tabIndexAttr)) return;
    if (tabIndexAttr === null && isInteractiveElement(cowDeref_U8s(elementType), jsxOpeningEl)) return;
    // Not `<a.b>`, `<a:b>` or `<this>`, which the settings can map to an HTML element.
    const it = jsxOpeningEl.tag();
    if (it !== null) {
      const kind = it.kind();
      const holds =
        kind.kind === ExprKindTag.Ident ? true : kind.kind === ExprKindTag.String ? !containsChar(kind.value.bytes(), ch(":")) : false;
      const name = holds ? it : null;
      if (name !== null) cx.report(name, ARIA_ACTIVEDESCENDANT_HAS_TABINDEX).data("el_name", name.text()).drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const ARIA_ACTIVEDESCENDANT_HAS_TABINDEX: Message = Message.new("", "Elements with `aria-activedescendant` must be tabbable.");

function isValidTabIndexAttr(attr: Prop): boolean {
  "use inline";
  const propValue = getPropValue(attr);
  const x = propValue !== null ? parseJsxValue(propValue) : null;
  return x !== null && x < -1;
}
