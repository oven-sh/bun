"use on demand";
"use among threads";
import { isText, startsWithText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { Prop } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { asJsxElement, getJsxAttributeName, getStringLiteralPropValue } from "../jsx.ts";
import { LINK_BIT } from "./tables.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const STYLESHEET_BIT: u32 = bitOfName("stylesheet");

/** Prevent manual inclusion of stylesheets using `<link>` tags in Next.js applications. */
export class NoCssTags implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Nextjs, "no-css-tags", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): NoCssTags {
    return new NoCssTags();
  }

  start(file: File): true | null {
    if (!mentionsBit(file, LINK_BIT) || !mentionsBit(file, STYLESHEET_BIT)) return null;
    return true;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoCssTags>>): void {
    const jsx = asJsxElement(e);
    if (jsx === null) return;
    const name = jsx.tag();
    if (!(name !== null && name.isIdent("link"))) return;
    const iterator = pinned(jsx.attrs().iter());
    let attribute: Prop | null = null;
    for (let next = iterator.nextBack(Prop); next !== null; next = iterator.nextBack(Prop)) {
      const jsxAttributeName = getJsxAttributeName(next);
      if (jsxAttributeName !== null && isText(jsxAttributeName, "rel")) {
        attribute = next;
        break;
      }
    }
    const bytes = attribute !== null ? getStringLiteralPropValue(attribute) : null;
    if (bytes !== null && isText(bytes, "stylesheet")) {
      // If an attribute is repeated, the last one counts.
      const iterator = pinned(jsx.attrs().iter());
      let prop: Prop | null = null;
      for (let next = iterator.nextBack(Prop); next !== null; next = iterator.nextBack(Prop)) {
        const jsxAttributeName = getJsxAttributeName(next);
        if (jsxAttributeName !== null && isText(jsxAttributeName, "href")) {
          prop = next;
          break;
        }
      }
      const href = prop !== null ? getStringLiteralPropValue(prop) : null;
      if (href !== null && !startsWithText(href, "https://") && !startsWithText(href, "http://")) cx.report(name, NO_CSS_TAGS).drop();
    }
  }
}

const NO_CSS_TAGS: Message = Message.new("", "Do not include stylesheets manually.");
