"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import { letters } from "dough";
import { contains } from "../../../bun-core/string/immutable.ts";
import { KeyKindTag, Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag, type Jsx } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { asJsxElement, attributeValueAsExpression, getPropValue, getStringLiteralPropValue, hasJsxPropIgnoreCase } from "../jsx.ts";
import { SCRIPT_BIT } from "./tables.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/**
 * Enforces the use of the `next/script` component when implementing Google Analytics in Next.js applications, instead of using
 * regular `<script>` tags.
 */
export class NextScriptForGa implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Nextjs, "next-script-for-ga", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): NextScriptForGa {
    return new NextScriptForGa();
  }

  start(file: File): true | null {
    return mentionsBit(file, SCRIPT_BIT) || null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NextScriptForGa>>): void {
    const jsx = asJsxElement(e);
    if (jsx === null) return;
    const name = jsx.tag();
    if (!(name !== null && name.isIdent("script"))) return;
    const item2 = hasJsxPropIgnoreCase(jsx, "src");
    const src = item2 !== null ? getStringLiteralPropValue(item2) : null;
    let holds: boolean;
    if (src !== null) {
      const urls = SUPPORTED_SRCS;
      const all: Lasting<Bytes[]> = [urls[0], urls[1]];
      holds = all.some(x => contains(src, x));
    } else {
      holds = false;
    }
    let holds2 = holds;
    if (!holds2) {
      const dangerouslySetInnerHtmlPropValue = getDangerouslySetInnerHtmlPropValue(jsx);
      const expr2 =
        dangerouslySetInnerHtmlPropValue !== null && !dangerouslySetInnerHtmlPropValue.isParenthesized()
          ? dangerouslySetInnerHtmlPropValue
          : null;
      const exprKind = expr2 !== null ? expr2.kind() : null;
      let holds: boolean = false;
      if (exprKind !== null && exprKind.kind === ExprKindTag.Template) {
        const template = exprKind.value;
        const text = template.raw(0);
        const urls = SUPPORTED_HTML_CONTENT_URLS;
        const all: Lasting<Bytes[]> = [urls[0], urls[1]];
        if (all.some(x => contains(text, x))) holds = true;
      }
      holds2 = holds;
    }
    if (holds2) cx.report(name, NEXT_SCRIPT_FOR_GA).drop();
  }
}

const NEXT_SCRIPT_FOR_GA: Message = Message.new("", "Prefer `next/script` component when using the inline script for Google Analytics.");
const SUPPORTED_SRCS: [Bytes, Bytes] = [letters("www.google-analytics.com/analytics.js"), letters("www.googletagmanager.com/gtag/js")];

const SUPPORTED_HTML_CONTENT_URLS: [Bytes, Bytes] = [
  letters("www.google-analytics.com/analytics.js"),
  letters("www.googletagmanager.com/gtm.js"),
];

/** Returns the `a` in `dangerouslySetInnerHTML={{ __html: a }}`. */
function getDangerouslySetInnerHtmlPropValue(jsx: Jsx): Expr | null {
  const item2 = hasJsxPropIgnoreCase(jsx, "dangerouslysetinnerhtml");
  if (item2 === null) return null;
  const attributeValue2 = getPropValue(item2);
  if (attributeValue2 === null) return null;
  const object2 = attributeValueAsExpression(attributeValue2);
  if (object2 === null) return null;
  const kind = object2.kind();
  if (kind.kind !== ExprKindTag.Object) return null;
  const properties = kind.value;
  if (object2.isParenthesized()) return null;
  const found = properties.find(Prop, it => {
    const key = it.key();
    const keyKind = key !== null ? key.kind : null;
    return keyKind !== null && keyKind.kind === KeyKindTag.Ident && keyKind.value.is("__html");
  });
  if (found === null) return null;
  return found.value();
}
