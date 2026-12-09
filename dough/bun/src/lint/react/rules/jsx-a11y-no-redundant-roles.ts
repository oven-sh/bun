"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, cut, isText } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { contains } from "../../../bun-core/string/immutable.ts";
import { trimUnicodeWhitespaceStart, unicodeWhitespaceLen } from "../../../bun-core/string/immutable/whitespace.ts";
import type { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag, type Jsx } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { fixerRemove } from "../../fix.ts";
import { optionsObject } from "../../options.ts";
import {
  ELEMENT_ROLE_MAP,
  cowToAsciiLowercase,
  getStaticStringPropValue,
  namesByElementFromOptionExcept,
  namesByElementHasIfListed,
} from "../a11y.ts";
import {
  AttributeValueKind,
  asJsxElement,
  getElementType,
  getPropValue,
  getStringLiteralPropValue,
  hasJsxPropIgnoreCase,
  parseJsxValue,
} from "../jsx.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/**
 * Enforces that code does not include a redundant `role` property, in the case that it's identical to the implicit `role` property
 * of the element type.
 */
export class NoRedundantRoles implements Value {
  constructor(readonly allowedRedundantRoles: Pinned<Vec<[string, Pinned<Vec<string>>]>>) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "no-redundant-roles", Kind.Problem).withFixable(Fixable.Code);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): NoRedundantRoles {
    "use inline";
    return new NoRedundantRoles(namesByElementFromOptionExcept(optionsObject(options, 0), ""));
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoRedundantRoles>>): void {
    const jsxEl = asJsxElement(e);
    if (jsxEl === null) return;
    const attr = hasJsxPropIgnoreCase(jsxEl, "role");
    if (attr === null) return;
    const roleValues = getStringLiteralPropValue(attr);
    if (roleValues === null) return;
    const component = getElementType(cx.base.file, jsxEl);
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
      const implicitRole = getRedundantImplicitRole(cowDeref_U8s(component), jsxEl, role);
      if (implicitRole !== null && !this.isAllowedRedundantRole(cowDeref_U8s(component), implicitRole)) {
        const report = pinned(cx.report(attr, NO_REDUNDANT_ROLES));
        const cow: Cow<Bytes, Pinned<Buf>> = component.kind === CowKind.Borrowed
          ? { kind: CowKind.Borrowed, value: component.value }
          : { kind: CowKind.Owned, value: pinned(Buf.of(component.value.bytes())) };
        report
          .data("element", cow)
          .data("role", implicitRole)
          .fix(fixer => pinned(fixerRemove(fixer, attr)))
          .drop();
      }
    }
  }

  isAllowedRedundantRole(element: Bytes, role: string): boolean {
    "use inline";
    return (
      namesByElementHasIfListed(this.allowedRedundantRoles, element, bytesNear(role)) ?? (isText(element, "nav") && role === "navigation")
    );
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_REDUNDANT_ROLES: Message = Message.new(
  "",
  "The `{{element}}` element has an implicit role of `{{role}}`. Defining this explicitly is redundant and should be avoided.",
);

function getRedundantImplicitRole(element: Bytes, jsxEl: Jsx, explicitRole: Bytes): string | null {
  // Their roles depend on their ancestors.
  if (isText(element, "header") || isText(element, "footer") || isText(element, "main") || isText(element, "address")) return null;
  if (isText(element, "body")) return eqIgnoreAsciiCase(explicitRole, letters("document")) ? "document" : null;
  if (isText(element, "img")) {
    const imgImplicitRole = getImgImplicitRole(jsxEl);
    return imgImplicitRole !== null && eqIgnoreAsciiCase(explicitRole, bytesNear(imgImplicitRole)) ? imgImplicitRole : null;
  }
  if (isText(element, "input")) return getInputImplicitRole(jsxEl, explicitRole);
  if (isText(element, "select")) {
    const selectImplicitRole = getSelectImplicitRole(jsxEl);
    return eqIgnoreAsciiCase(explicitRole, bytesNear(selectImplicitRole)) ? selectImplicitRole : null;
  }
  let found: string | null = null;
  for (const item of ELEMENT_ROLE_MAP) {
    if (!isText(element, item[0])) continue;
    const item2 = item[1];
    if (eqIgnoreAsciiCase(explicitRole, bytesNear(item2))) {
      found = item2;
      break;
    }
  }
  return found;
}

function getImgImplicitRole(jsxEl: Jsx): string | null {
  const item2 = hasJsxPropIgnoreCase(jsxEl, "alt");
  const alt = item2 !== null ? getStringLiteralPropValue(item2) : null;
  const jsxPropIgnoreCase = hasJsxPropIgnoreCase(jsxEl, "src");
  const src = jsxPropIgnoreCase !== null ? getStaticStringPropValue(jsxPropIgnoreCase) : null;
  return !(alt !== null && alt.length === 0) && !(src !== null && contains(src, letters(".svg"))) ? "img" : null;
}

function getSelectImplicitRole(jsxEl: Jsx): string {
  const item2 = hasJsxPropIgnoreCase(jsxEl, "size");
  const attributeValue = item2 !== null ? getPropValue(item2) : null;
  const size = attributeValue !== null ? parseJsxValue(attributeValue) : null;
  const jsxPropIgnoreCase = hasJsxPropIgnoreCase(jsxEl, "multiple");
  const isMultiple = jsxPropIgnoreCase !== null && jsxPropValueIsTruthy(jsxPropIgnoreCase);
  if (isMultiple || (size !== null && size > 1)) return "listbox";
  return "combobox";
}

function jsxPropValueIsTruthy(prop: Prop): boolean {
  const propValue = getPropValue(prop);
  if (propValue === null) return true;
  if (propValue !== null && propValue.kind === AttributeValueKind.StringLiteral) {
    const literal = propValue.value;
    return literal.value.length !== 0;
  }
  if (propValue !== null && propValue.kind === AttributeValueKind.ExpressionContainer && !propValue.value.isParenthesized()) {
    const kind = propValue.value.kind();
    switch (kind.kind) {
      case ExprKindTag.True:
        return true;
      case ExprKindTag.String:
        return kind.value.bytes().length !== 0;
      case ExprKindTag.Number:
        return kind.value !== 0;
      default:
        return false;
    }
  } else {
    return false;
  }
}

function getInputImplicitRole(jsxEl: Jsx, explicitRole: Bytes): string | null {
  const item2 = hasJsxPropIgnoreCase(jsxEl, "type");
  const bytes = item2 !== null ? getStaticStringPropValue(item2) : null;
  const inputType = bytes ?? letters("text");
  const x = cowDeref_U8s(cowToAsciiLowercase(inputType));
  let implicitRole: string;
  let isComboboxWithList: boolean;
  if (isText(x, "button") || isText(x, "image") || isText(x, "reset") || isText(x, "submit")) {
    implicitRole = "button";
    isComboboxWithList = false;
  } else if (isText(x, "checkbox")) {
    implicitRole = "checkbox";
    isComboboxWithList = false;
  } else if (isText(x, "radio")) {
    implicitRole = "radio";
    isComboboxWithList = false;
  } else if (isText(x, "range")) {
    implicitRole = "slider";
    isComboboxWithList = false;
  } else if (isText(x, "number")) {
    implicitRole = "spinbutton";
    isComboboxWithList = false;
  } else if (isText(x, "search")) {
    implicitRole = "searchbox";
    isComboboxWithList = true;
  } else if (isText(x, "email") || isText(x, "tel") || isText(x, "url") || isText(x, "text") || x.length === 0) {
    implicitRole = "textbox";
    isComboboxWithList = true;
  } else {
    return null;
  }
  if (eqIgnoreAsciiCase(explicitRole, bytesNear(implicitRole))) return implicitRole;
  const isCombobox =
    isComboboxWithList && eqIgnoreAsciiCase(explicitRole, letters("combobox")) && hasJsxPropIgnoreCase(jsxEl, "list") !== null;
  return isCombobox ? "combobox" : null;
}
