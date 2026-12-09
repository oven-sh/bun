"use on demand";
"use among threads";
import { isText, startsWithText } from "../../../../rust/bytes.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { asJsxElement, getStringLiteralPropValue, hasJsxPropIgnoreCase } from "../jsx.ts";
import { LINK_BIT } from "./tables.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforces the presence of `rel="preconnect"` when using Google Fonts via `<link>` tags. */
export class GoogleFontPreconnect implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Nextjs, "google-font-preconnect", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): GoogleFontPreconnect {
    return new GoogleFontPreconnect();
  }

  start(file: File): true | null {
    return mentionsBit(file, LINK_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<GoogleFontPreconnect>>): void {
    const jsx = asJsxElement(e);
    if (jsx === null) return;
    const name = jsx.tag();
    if (!(name !== null && name.isIdent("link"))) return;
    const item2 = hasJsxPropIgnoreCase(jsx, "href");
    const href = item2 !== null ? getStringLiteralPropValue(item2) : null;
    if (!(href !== null && startsWithText(href, "https://fonts.gstatic.com"))) return;
    const jsxPropIgnoreCase = hasJsxPropIgnoreCase(jsx, "rel");
    const rel = jsxPropIgnoreCase !== null ? getStringLiteralPropValue(jsxPropIgnoreCase) : null;
    if (rel === null || !isText(rel, "preconnect")) cx.report(name, GOOGLE_FONT_PRECONNECT).drop();
  }
}

const GOOGLE_FONT_PRECONNECT: Message = Message.new("", '`rel="preconnect"` is missing from Google Font.');
