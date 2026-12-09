"use on demand";
"use among threads";
import { type Bytes, isText, startsWith } from "../../../../rust/bytes.ts";
import { ch, letters } from "dough";
import { containsChar, splitOnceChar } from "../../../bun-core/string/immutable.ts";
import { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { getJsxAttributeName, getStringLiteralPropValue, hasJsxProp } from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const HREF_BIT: u32 = bitOfName("href");

/** Prevents the usage of `<a>` elements to navigate between Next.js pages. */
export class NoHtmlLinkForPages implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Nextjs, "no-html-link-for-pages", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): NoHtmlLinkForPages {
    return new NoHtmlLinkForPages();
  }

  start(file: File): true | null {
    return mentionsBit(file, HREF_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoHtmlLinkForPages>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    if (jsx.tag()?.isIdent("a") !== true) return;
    let found: boolean = false;
    for (const it of jsx.attrs().each(Prop)) {
      const jsxAttributeName = getJsxAttributeName(it);
      if (jsxAttributeName !== null && isText(jsxAttributeName, "target")) {
        const stringLiteralPropValue = getStringLiteralPropValue(it);
        if (stringLiteralPropValue !== null && isText(stringLiteralPropValue, "_blank")) {
          found = true;
          break;
        }
      }
    }
    if (!found && hasJsxProp(jsx, "download") === null) {
      const item2 = hasJsxProp(jsx, "href");
      const href = item2 !== null ? getStringLiteralPropValue(item2) : null;
      if (href !== null && isInternalPageLink(href)) {
        cx.report(jsx.openingSpan(), NO_HTML_LINK_FOR_PAGES).firstLabel_2("Replace with `<Link>` from `next/link`").drop();
      }
    }
  }
}

const NO_HTML_LINK_FOR_PAGES: Message = Message.new("", "Do not use `<a>` elements to navigate between Next.js pages.");

function isInternalPageLink(href: Bytes): boolean {
  if (href.length === 0 || OTHERS.some(x => startsWith(href, x))) return false;
  const parts = splitOnceChar(href, ch("/"));
  const firstSegment = parts !== null ? parts[0] : href;
  return !containsChar(firstSegment, ch(":"));
}

const OTHERS: Lasting<Bytes[]> = [
  letters("http://"),
  letters("https://"),
  letters("//"),
  letters("mailto:"),
  letters("tel:"),
  letters("ftp:"),
  letters("file:"),
  letters("#"),
];
