"use on demand";
"use among threads";
import { type Bytes, cut, isText } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { trimUnicodeWhitespaceStart, unicodeWhitespaceLen } from "../../../bun-core/string/immutable/whitespace.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { ELEMENT_ROLE_MAP } from "../a11y.ts";
import { asJsxElement, getElementType, getStringLiteralPropValue, hasJsxPropIgnoreCase } from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforces using semantic HTML tags over `role` attribute. */
export class PreferTagOverRole implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "prefer-tag-over-role", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): PreferTagOverRole {
    return new PreferTagOverRole();
  }

  onExpr(e: Expr, cx: Pinned<Cx<PreferTagOverRole>>): void {
    const jsxEl = asJsxElement(e);
    if (jsxEl === null) return;
    const attr = hasJsxPropIgnoreCase(jsxEl, "role");
    if (attr === null) return;
    const roleValues = getStringLiteralPropValue(attr);
    if (roleValues === null) return;
    const jsxName = getElementType(cx.base.file, jsxEl);
    let rest = roleValues;
    const next = (): Bytes | null => {
      rest = trimUnicodeWhitespaceStart(rest);
      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, rest.length]);
      const from = ref.value[0];
      const end = ref.value[1];
      let found: usize | null = null;
      for (let item = from; item < end; item++) {
        if (unicodeWhitespaceLen(cut(rest, item)) > 0) {
          found = item;
          break;
        }
      }
      const len = found ?? rest.length;
      const word = cut(rest, 0, len);
      const after = cut(rest, len);
      rest = after;
      return word.length !== 0 ? word : null;
    };
    for (let role = next(); role !== null; role = next()) {
      let found: string | null = null;
      for (const item of ELEMENT_ROLE_MAP) {
        if (!isText(role, item[1])) continue;
        found = item[0];
        break;
      }
      if (found === null) continue;
      let holds: boolean = false;
      for (const item of ELEMENT_ROLE_MAP) {
        if (!isText(role, item[1])) continue;
        if (isText(cowDeref_U8s(jsxName), item[0])) {
          holds = true;
          break;
        }
      }
      if (holds) continue;
      const tags = pinned(new Vec<string>());
      for (const item of ELEMENT_ROLE_MAP) {
        if (!isText(role, item[1])) continue;
        tags.push(item[0]);
      }
      cx.report(attr, PREFER_TAG_OVER_ROLE).data("tag", tags.all().join(", ")).data<Bytes>("role", role).drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const PREFER_TAG_OVER_ROLE: Message = Message.new("", "Prefer `{{tag}}` over `role` attribute `{{role}}`.");
