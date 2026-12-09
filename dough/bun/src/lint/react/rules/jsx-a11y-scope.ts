"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { fixerRemove } from "../../fix.ts";
import { containsName } from "../../oxlint/text.ts";
import { HTML_TAG } from "../a11y.ts";
import { asJsxElement, getElementType, hasJsxPropIgnoreCase } from "../jsx.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** The scope prop should be used only on `<th>` elements. */
export class Scope implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "scope", Kind.Problem).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): Scope {
    return new Scope();
  }

  onExpr(e: Expr, cx: Pinned<Cx<Scope>>): void {
    const jsxEl = asJsxElement(e);
    if (jsxEl === null) return;
    const scopeAttribute = hasJsxPropIgnoreCase(jsxEl, "scope");
    if (scopeAttribute === null) return;
    const elementType = getElementType(cx.base.file, jsxEl);
    if (!isText(cowDeref_U8s(elementType), "th") && containsName(HTML_TAG, cowDeref_U8s(elementType))) {
      cx.report(scopeAttribute, SCOPE)
        .fix(fixer => pinned(fixerRemove(fixer, scopeAttribute)))
        .drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const SCOPE: Message = Message.new("", "The `scope` prop can only be used on `<th>` elements");
