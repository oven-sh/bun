"use on demand";
"use among threads";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { containsName } from "../../oxlint/text.ts";
import { HTML_TAG, isHiddenFromScreenReader, isInteractiveElement, isPresentationRole } from "../a11y.ts";
import { asJsxElement, getElementType, hasJsxProp } from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const ON_CLICK_BIT: u32 = bitOfName("onClick");

/** Enforce onClick is accompanied by at least one of the following: onKeyUp, onKeyDown, onKeyPress. */
export class ClickEventsHaveKeyEvents implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "click-events-have-key-events", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): ClickEventsHaveKeyEvents {
    return new ClickEventsHaveKeyEvents();
  }

  start(file: File): true | null {
    return mentionsBit(file, ON_CLICK_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<ClickEventsHaveKeyEvents>>): void {
    const jsxOpeningEl = asJsxElement(e);
    if (jsxOpeningEl === null) return;
    if (hasJsxProp(jsxOpeningEl, "onClick") === null) return;
    const elementType = getElementType(cx.base.file, jsxOpeningEl);
    if (
      containsName(HTML_TAG, cowDeref_U8s(elementType)) &&
      !isHiddenFromScreenReader(cx.base.file, jsxOpeningEl) &&
      !isPresentationRole(jsxOpeningEl) &&
      !isInteractiveElement(cowDeref_U8s(elementType), jsxOpeningEl)
    ) {
      const all: Lasting<string[]> = ["onKeyUp", "onKeyDown", "onKeyPress"];
      if (!all.some(x => hasJsxProp(jsxOpeningEl, x) !== null)) cx.report(jsxOpeningEl.openingSpan(), CLICK_EVENTS_HAVE_KEY_EVENTS).drop();
    }
  }
}

const CLICK_EVENTS_HAVE_KEY_EVENTS: Message = Message.new(
  "",
  "Enforce a clickable non-interactive element has at least one keyboard event listener.",
);
