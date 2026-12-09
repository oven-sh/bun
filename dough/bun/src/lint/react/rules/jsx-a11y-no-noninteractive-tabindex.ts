"use on demand";
"use among threads";
import { type Bytes, cut, isText } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { numberFract } from "../../../../rust/formatting.ts";
import { Vec, mappedList, vecOf } from "../../../../rust/vec.ts";
import { trimUnicodeWhitespaceStart, unicodeWhitespaceLen } from "../../../bun-core/string/immutable/whitespace.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, objectHas, objectStrings, optionsObject } from "../../options.ts";
import { containsName } from "../../oxlint/text.ts";
import { HTML_TAG, isInteractiveElement, isInteractiveRole } from "../a11y.ts";
import { AttributeValueKind, asJsxElement, getElementType, getPropValue, hasJsxPropIgnoreCase, parseJsxValue } from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** This rule checks that non-interactive elements don't have a tabIndex which would make them interactive via keyboard navigation. */
export class NoNoninteractiveTabindex implements Value {
  constructor(
    readonly tags: Pinned<Vec<string>>,
    readonly roles: Pinned<Vec<string>>,
    readonly allowExpressionValues: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "no-noninteractive-tabindex", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): NoNoninteractiveTabindex {
    const config = optionsObject(options, 0);
    const tags = mappedList<string, string>(objectStrings(config, "tags").all(), item => item);
    const roles: Pinned<Vec<string>> = objectHas(config, "roles")
      ? mappedList<string, string>(objectStrings(config, "roles").all(), item => item)
      : vecOf<string>(["tabpanel"]);
    return new NoNoninteractiveTabindex(tags, roles, objectBoolOr(config, "allowExpressionValues", true));
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoNoninteractiveTabindex>>): void {
    const jsxEl = asJsxElement(e);
    if (jsxEl === null) return;
    const tabindexAttr = hasJsxPropIgnoreCase(jsxEl, "tabIndex");
    if (tabindexAttr === null) return;
    const tabindexValue = getPropValue(tabindexAttr);
    if (tabindexValue === null) return;
    const tabindex = parseJsxValue(tabindexValue);
    if (tabindex === null) {
      if (tabindexValue.kind === AttributeValueKind.ExpressionContainer && !this.allowExpressionValues) {
        cx.report(tabindexAttr, NO_NONINTERACTIVE_TABINDEX).drop();
      }
      return;
    }
    if (tabindex < 0 || numberFract(+tabindex) !== 0) return;
    const component = getElementType(cx.base.file, jsxEl);
    if (
      this.tags.all().some(x => isText(cowDeref_U8s(component), x)) ||
      !containsName(HTML_TAG, cowDeref_U8s(component)) ||
      isInteractiveElement(cowDeref_U8s(component), jsxEl)
    )
      return;
    const item2 = hasJsxPropIgnoreCase(jsxEl, "role");
    const attributeValue = item2 !== null ? getPropValue(item2) : null;
    let hasAllowedRole: boolean;
    if (attributeValue !== null && attributeValue.kind === AttributeValueKind.StringLiteral) {
      const role = attributeValue.value;
      let rest = role.value;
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
      let roleRest = role.value;
      const next2 = (): Bytes | null => {
        roleRest = trimUnicodeWhitespaceStart(roleRest);
        const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, roleRest.length]);
        const from = ref.value[0];
        const end = ref.value[1];
        let found: usize | null = null;
        for (let item = from; item < end; item++) {
          if (unicodeWhitespaceLen(cut(roleRest, item)) > 0) {
            found = item;
            break;
          }
        }
        const len = found ?? roleRest.length;
        const word = cut(roleRest, 0, len);
        const after = cut(roleRest, len);
        roleRest = after;
        return word.length !== 0 ? word : null;
      };
      let found: Bytes | null = null;
      for (let item = next2(); item !== null; item = next2()) {
        found = item;
        break;
      }
      const role2 = found;
      hasAllowedRole = role2 !== null && (isInteractiveRole(role2) || this.roles.all().some(x => isText(role2, x)));
    } else if (attributeValue !== null && attributeValue.kind === AttributeValueKind.ExpressionContainer) {
      hasAllowedRole = this.allowExpressionValues;
    } else {
      hasAllowedRole = false;
    }
    if (!hasAllowedRole) cx.report(tabindexAttr, NO_NONINTERACTIVE_TABINDEX).drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_NONINTERACTIVE_TABINDEX: Message = Message.new("", "`tabIndex` should only be declared on interactive elements.");
