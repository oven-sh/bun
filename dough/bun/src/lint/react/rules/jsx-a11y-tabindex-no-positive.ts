"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { fixerReplace } from "../../fix.ts";
import { asJsxElement, attributeValueSpan, getPropValue, hasJsxPropIgnoreCase, parseJsxValue } from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforces that positive values for the `tabIndex` attribute are not used in JSX. */
export class TabindexNoPositive implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "tabindex-no-positive", Kind.Problem).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): TabindexNoPositive {
    return new TabindexNoPositive();
  }

  onExpr(e: Expr, cx: Pinned<Cx<TabindexNoPositive>>): void {
    const node = asJsxElement(e);
    const attr = node !== null ? hasJsxPropIgnoreCase(node, "tabIndex") : null;
    if (attr !== null) {
      const value = getPropValue(attr);
      if (value !== null) {
        const jsxValue = parseJsxValue(value);
        if (jsxValue !== null && jsxValue > 0) {
          const gone = pinned(
            cx
              .report(attr, TABINDEX_NO_POSITIVE)
              .suggestDangerously(CHANGE, fixer => pinned(fixerReplace(fixer, attributeValueSpan(value), '"0"'))),
          );
          gone.drop();
        }
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const TABINDEX_NO_POSITIVE: Message = Message.new("", "Avoid positive integer values for `tabIndex`.");
const CHANGE: Message = Message.new("", "Change the `tabIndex` prop to a non-positive value.");
