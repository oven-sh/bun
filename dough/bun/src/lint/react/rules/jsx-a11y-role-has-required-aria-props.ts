"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, cut, isText } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { trimUnicodeWhitespaceStart, unicodeWhitespaceLen } from "../../../bun-core/string/immutable/whitespace.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { asJsxElement, getStringLiteralPropValue, hasJsxPropIgnoreCase } from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforces that elements with ARIA roles must have all required attributes for that role. */
export class RoleHasRequiredAriaProps implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "role-has-required-aria-props", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): RoleHasRequiredAriaProps {
    return new RoleHasRequiredAriaProps();
  }

  onExpr(e: Expr, cx: Pinned<Cx<RoleHasRequiredAriaProps>>): void {
    const jsxEl = asJsxElement(e);
    if (jsxEl === null) return;
    const attr = hasJsxPropIgnoreCase(jsxEl, "role");
    if (attr === null) return;
    const stringLiteralPropValue = getStringLiteralPropValue(attr);
    const all: Lasting<Bytes[]> = stringLiteralPropValue !== null ? [stringLiteralPropValue] : [];
    for (const part of all) {
      let rest = part;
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
        const formattedMissing = pinned(new Buf());
        for (const prop of requiredAriaProps(role)) {
          if (hasJsxPropIgnoreCase(jsxEl, prop) !== null) continue;
          const separator = formattedMissing.length === 0 ? "`" : ", `";
          formattedMissing.addText(separator);
          formattedMissing.addText(prop);
          formattedMissing.push(ch("`"));
        }
        if (formattedMissing.length !== 0) {
          cx.report(attr, ROLE_HAS_REQUIRED_ARIA_PROPS).data<Bytes>("role", role).data<Pinned<Buf>>("props", formattedMissing).drop();
        }
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const ROLE_HAS_REQUIRED_ARIA_PROPS: Message = Message.new("", "`{{role}}` role is missing required aria props {{props}}.");

function requiredAriaProps(role: Bytes): Lasting<string[]> {
  if (
    isText(role, "checkbox") ||
    isText(role, "menuitemcheckbox") ||
    isText(role, "menuitemradio") ||
    isText(role, "radio") ||
    isText(role, "switch")
  )
    return ["aria-checked"];
  if (isText(role, "combobox")) return ["aria-controls", "aria-expanded"];
  if (isText(role, "heading")) return ["aria-level"];
  if (isText(role, "meter") || isText(role, "slider")) return ["aria-valuenow"];
  if (isText(role, "option")) return ["aria-selected"];
  if (isText(role, "scrollbar")) return ["aria-controls", "aria-valuenow"];
  return [];
}
