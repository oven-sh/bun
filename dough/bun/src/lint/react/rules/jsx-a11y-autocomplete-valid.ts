"use on demand";
"use among threads";
import { type Bytes, cut, isText, startsWithText } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { Vec, mappedList, vecOf } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { trimUnicodeWhitespaceStart, unicodeWhitespaceLen } from "../../../bun-core/string/immutable/whitespace.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { objectHas, objectStrings, optionsObject } from "../../options.ts";
import { containsName } from "../../oxlint/text.ts";
import { asJsxElement, getElementType, getStringLiteralPropValue, hasJsxPropIgnoreCase } from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforces that an element's autocomplete attribute must be a valid value. */
export class AutocompleteValid implements Value {
  constructor(readonly inputComponents: Pinned<Vec<string>>) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "autocomplete-valid", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): AutocompleteValid {
    const config = optionsObject(options, 0);
    const configHas = objectHas(config, "inputComponents");
    return new AutocompleteValid(
      configHas ? mappedList<string, string>(objectStrings(config, "inputComponents").all(), item => item) : vecOf<string>(["input"]),
    );
  }

  onExpr(e: Expr, cx: Pinned<Cx<AutocompleteValid>>): void {
    const jsxEl = asJsxElement(e);
    if (jsxEl === null) return;
    const attr = hasJsxPropIgnoreCase(jsxEl, "autocomplete");
    if (attr === null) return;
    const name = getElementType(cx.base.file, jsxEl);
    if (this.inputComponents.all().some(x => isText(cowDeref_U8s(name), x))) {
      const value = getStringLiteralPropValue(attr);
      if (value !== null && !isValidAutocompleteValue(value)) cx.report(attr, AUTOCOMPLETE_VALID).data("autocomplete", value).drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const AUTOCOMPLETE_VALID: Message = Message.new("", "`{{autocomplete}}` is not a valid value for `autocomplete`.");

const VALID_AUTOCOMPLETE_VALUES: Lasting<string[]> = [
  "address-level1",
  "address-level2",
  "address-level3",
  "address-level4",
  "address-line1",
  "address-line2",
  "address-line3",
  "bday",
  "bday-day",
  "bday-month",
  "bday-year",
  "cc-additional-name",
  "cc-csc",
  "cc-exp",
  "cc-exp-month",
  "cc-exp-year",
  "cc-family-name",
  "cc-given-name",
  "cc-name",
  "cc-number",
  "cc-type",
  "country",
  "country-name",
  "current-password",
  "email",
  "impp",
  "language",
  "name",
  "new-password",
  "off",
  "on",
  "one-time-code",
  "organization",
  "organization-title",
  "photo",
  "postal-code",
  "sex",
  "street-address",
  "tel",
  "tel-area-code",
  "tel-country-code",
  "tel-extension",
  "tel-local",
  "tel-national",
  "transaction-amount",
  "transaction-currency",
  "url",
  "username",
  "webauthn",
];

/** True for the values that can follow `billing` and `shipping`. */
function isPartOfAddress(value: Bytes): boolean {
  return (
    isText(value, "country") ||
    isText(value, "country-name") ||
    isText(value, "postal-code") ||
    isText(value, "street-address") ||
    (startsWithText(value, "address-l") && containsName(VALID_AUTOCOMPLETE_VALUES, value))
  );
}

function isValidAutocompleteValue(value: Bytes): boolean {
  let rest = value;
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
  const all: Pinned<Vec<Bytes>> = new Vec<Bytes>();
  for (let item = next(); item !== null; item = next()) all.push(item);
  let parts = all.all();
  const left = parts;
  if (left.length > 0) parts = subarray(left, 1);
  const only = left.length > 0 ? left[0] : null;
  const left2 = parts;
  if (left2.length > 0) parts = subarray(left2, 1);
  const second = left2.length > 0 ? left2[0] : null;
  const left3 = parts;
  if (left3.length > 0) parts = subarray(left3, 1);
  if (only !== null && second === null) return containsName(VALID_AUTOCOMPLETE_VALUES, only);
  if (only !== null && (isText(only, "billing") || isText(only, "shipping")) && second !== null && left3.length === 0)
    return isPartOfAddress(second);
  return false;
}
