"use on demand";
"use among threads";
import { isText, startsWithText } from "../../../../rust/bytes.ts";
import { letters } from "dough";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { asJsxElement, getStringLiteralPropValue, hasJsxPropIgnoreCase } from "../jsx.ts";
import { findUrlQueryValue } from "../nextjs.ts";
import { LINK_BIT } from "./tables.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce font-display behavior with Google Fonts. */
export class GoogleFontDisplay implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Nextjs, "google-font-display", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): GoogleFontDisplay {
    return new GoogleFontDisplay();
  }

  start(file: File): true | null {
    return mentionsBit(file, LINK_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<GoogleFontDisplay>>): void {
    const jsx = asJsxElement(e);
    if (jsx === null) return;
    const name = jsx.tag();
    if (!(name !== null && name.isIdent("link"))) return;
    const hrefProp = hasJsxPropIgnoreCase(jsx, "href");
    if (hrefProp === null) return;
    const href = getStringLiteralPropValue(hrefProp);
    if (href === null) return;
    if (!startsWithText(href, "https://fonts.googleapis.com/css")) return;
    const value = findUrlQueryValue(href, letters("display"));
    if (value === null) {
      cx.report(name, FONT_DISPLAY_PARAMETER_MISSING).drop();
      return;
    }
    if (value !== null && (isText(value, "auto") || isText(value, "block") || isText(value, "fallback"))) {
      cx.report(hrefProp, NOT_RECOMMENDED_FONT_DISPLAY_VALUE).data("font_display_value", value).drop();
    }
  }
}

const FONT_DISPLAY_PARAMETER_MISSING: Message = Message.new(
  "",
  "A font-display parameter is missing (adding `&display=optional` is recommended).",
);

const NOT_RECOMMENDED_FONT_DISPLAY_VALUE: Message = Message.new("", "`{{font_display_value}}` is not a recommended font-display value.");
