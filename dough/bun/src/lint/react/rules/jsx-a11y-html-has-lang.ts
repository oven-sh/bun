"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import type { Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { AttributeValueKind, asJsxElement, getElementType, getPropValue, hasJsxPropIgnoreCase } from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Ensures that every HTML document has a lang attribute. */
export class HtmlHasLang implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "html-has-lang", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): HtmlHasLang {
    return new HtmlHasLang();
  }

  onExpr(e: Expr, cx: Pinned<Cx<HtmlHasLang>>): void {
    const jsxEl = asJsxElement(e);
    if (jsxEl === null) return;
    if (!isText(cowDeref_U8s(getElementType(cx.base.file, jsxEl)), "html")) return;
    const langProp = hasJsxPropIgnoreCase(jsxEl, "lang");
    if (langProp !== null && isValidLangProp(langProp)) return;
    if (langProp !== null) {
      cx.report(jsxEl.openingSpan(), MISSING_LANG_VALUE).drop();
      return;
    }
    const name = jsxEl.tag();
    if (name !== null) cx.report(name, MISSING_LANG_PROP).drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const MISSING_LANG_PROP: Message = Message.new("", "Missing lang attribute.");
const MISSING_LANG_VALUE: Message = Message.new("", "Missing value for `lang` attribute");

function isValidLangProp(prop: Prop): boolean {
  const propValue = getPropValue(prop);
  if (propValue !== null && propValue.kind === AttributeValueKind.ExpressionContainer && !propValue.value.isParenthesized()) {
    const kind = propValue.value.kind();
    switch (kind.kind) {
      case ExprKindTag.Missing:
      case ExprKindTag.Null:
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.Number:
        return false;
      case ExprKindTag.Ident: {
        const name = kind.value;
        return !name.is("undefined");
      }
      case ExprKindTag.String:
        return kind.value.bytes().length !== 0;
      case ExprKindTag.Template: {
        const template = kind.value;
        return !template.getExprs().isEmpty(Expr) || template.raw(0).length !== 0;
      }
      default:
        return true;
    }
  } else {
    if (propValue !== null && propValue.kind === AttributeValueKind.StringLiteral) {
      const literal = propValue.value;
      return literal.value.length !== 0;
    }
    return true;
  }
}
