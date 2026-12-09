"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { type AttributeValue, AttributeValueKind, asJsxElement, getElementType, getPropValue, hasJsxPropIgnoreCase } from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { BinOp, ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce iframe elements have a title attribute. */
export class IframeHasTitle implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "iframe-has-title", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): IframeHasTitle {
    return new IframeHasTitle();
  }

  onExpr(e: Expr, cx: Pinned<Cx<IframeHasTitle>>): void {
    const jsxEl = asJsxElement(e);
    if (jsxEl === null) return;
    if (isText(cowDeref_U8s(getElementType(cx.base.file, jsxEl)), "iframe")) {
      const item2 = hasJsxPropIgnoreCase(jsxEl, "title");
      const attributeValue = item2 !== null ? getPropValue(item2) : null;
      if (!(attributeValue !== null && isTitle(attributeValue))) {
        const name = jsxEl.tag();
        if (name !== null) cx.report(name, IFRAME_HAS_TITLE).drop();
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const IFRAME_HAS_TITLE: Message = Message.new("", "Missing `title` attribute for the `iframe` element.");

function isTitle(value: AttributeValue): boolean {
  if (value.kind === AttributeValueKind.StringLiteral) {
    const literal = value.value;
    return literal.value.length !== 0;
  }
  if (value.kind === AttributeValueKind.ExpressionContainer && !value.value.isParenthesized() && !value.value.isChainRoot()) {
    // In oxlint's AST a parenthesized expression or an optional chain is none of these.
    const kind = value.value.kind();
    switch (kind.kind) {
      case ExprKindTag.String:
        return kind.value.bytes().length !== 0;
      case ExprKindTag.Template: {
        const template = kind.value;
        return !template.getExprs().isEmpty(Expr) || template.raw(0).length !== 0;
      }
      case ExprKindTag.Ident: {
        const name = kind.value;
        return !name.is("undefined");
      }
      case ExprKindTag.Binary: {
        const op = kind.op;
        if (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish) return true;
        return false;
      }
      case ExprKindTag.Call:
      case ExprKindTag.Dot:
      case ExprKindTag.Index:
      case ExprKindTag.Cond:
      case ExprKindTag.TaggedTemplate:
      case ExprKindTag.New:
        return true;
      default:
        return false;
    }
  } else {
    return false;
  }
}
