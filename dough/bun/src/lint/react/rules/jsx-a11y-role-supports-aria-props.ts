"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, isText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch } from "dough";
import { Prop } from "../../ast/decl.ts";
import type { Expr, Jsx } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { cowToAsciiLowercase, isNullishValue, isValidAriaProperty, isValidAriaPropertyForRole, isValidAriaRole } from "../a11y.ts";
import {
  asJsxElement,
  getElementType,
  getJsxAttributeName,
  getPropValue,
  getStringLiteralPropValue,
  hasJsxPropIgnoreCase,
} from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce that elements only contain `aria-*` properties supported by their explicit or implicit role. */
export class RoleSupportsAriaProps implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "role-supports-aria-props", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): RoleSupportsAriaProps {
    return new RoleSupportsAriaProps();
  }

  onExpr(e: Expr, cx: Pinned<Cx<RoleSupportsAriaProps>>): void {
    const jsxEl = asJsxElement(e);
    if (jsxEl === null) return;
    const found = jsxEl.attrs().some(Prop, attr => {
      const jsxAttributeName = getJsxAttributeName(attr);
      return jsxAttributeName !== null && 4 < jsxAttributeName.length && jsxAttributeName[4] === ch("-");
    });
    if (!found) return;
    const elType = getElementType(cx.base.file, jsxEl);
    const role = hasJsxPropIgnoreCase(jsxEl, "role");
    const roleValue = role !== null ? getStringLiteralPropValue(role) : bytesNear(getImplicitRole(jsxEl, cowDeref_U8s(elType)));
    if (!(roleValue !== null && isValidAriaRole(roleValue))) return;
    for (const attr of jsxEl.attrs().each(Prop)) {
      const text = getJsxAttributeName(attr);
      if (text === null) continue;
      const name = cowToAsciiLowercase(text);
      if (
        !isValidAriaProperty(cowDeref_U8s(name)) ||
        isSomeAnd(getPropValue(attr), propValue => isNullishValue(propValue)) ||
        isValidAriaPropertyForRole(roleValue, cowDeref_U8s(name))
      )
        continue;
      const message = role === null ? IS_IMPLICIT : DEFAULT;
      const data = pinned(cx.report(attr, message).data("attr_name", name).data<Bytes>("role", roleValue));
      const cow: Cow<Bytes, Pinned<Buf>> = elType.kind === CowKind.Borrowed
        ? { kind: CowKind.Borrowed, value: elType.value }
        : { kind: CowKind.Owned, value: pinned(Buf.of(elType.value.bytes())) };
      data.data("el_name", cow).drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const DEFAULT: Message = Message.new("", "The attribute `{{attr_name}}` is not supported by the role `{{role}}`.");

const IS_IMPLICIT: Message = Message.new(
  "",
  "The attribute `{{attr_name}}` is not supported by the role `{{role}}`. This role is implicit on the element `{{el_name}}`.",
);

/** Returns an empty string if the element has no implicit role. */
function getImplicitRole(node: Jsx, elementType: Bytes): string {
  if (
    ((elementType.length === 1 && elementType[0] === ch("a")) || isText(elementType, "area") || isText(elementType, "link")) &&
    hasJsxPropIgnoreCase(node, "href") !== null
  )
    return "link";
  if (isText(elementType, "article")) return "article";
  if (isText(elementType, "aside")) return "complementary";
  if (isText(elementType, "body")) return "document";
  if (isText(elementType, "button")) return "button";
  if (isText(elementType, "datalist") || isText(elementType, "select")) return "listbox";
  if (isText(elementType, "details")) return "group";
  if (isText(elementType, "dialog")) return "dialog";
  if (isText(elementType, "form")) return "form";
  if (elementType.length === 2 && elementType[0] === ch("h") && elementType[1] >= ch("1") && elementType[1] <= ch("6")) return "heading";
  if (isText(elementType, "hr")) return "separator";
  if (isText(elementType, "img")) {
    const item2 = hasJsxPropIgnoreCase(node, "alt");
    const bytes = item2 !== null ? getStringLiteralPropValue(item2) : null;
    if (bytes === null || bytes.length !== 0) return "img";
  }
  if (isText(elementType, "input")) {
    const item2 = hasJsxPropIgnoreCase(node, "type");
    const bytes = item2 !== null ? getStringLiteralPropValue(item2) : null;
    if (bytes !== null && (isText(bytes, "button") || isText(bytes, "image") || isText(bytes, "reset") || isText(bytes, "submit")))
      return "button";
    if (bytes !== null && isText(bytes, "checkbox")) return "checkbox";
    if (bytes !== null && isText(bytes, "radio")) return "radio";
    if (bytes !== null && isText(bytes, "range")) return "slider";
    return "textbox";
  }
  if (isText(elementType, "li")) return "listitem";
  if (isText(elementType, "menu")) {
    const item2 = hasJsxPropIgnoreCase(node, "type");
    const bytes = item2 !== null ? getStringLiteralPropValue(item2) : null;
    if (bytes !== null && isText(bytes, "toolbar")) return "toolbar";
  }
  if (isText(elementType, "menuitem")) {
    const item2 = hasJsxPropIgnoreCase(node, "type");
    const bytes = item2 !== null ? getStringLiteralPropValue(item2) : null;
    if (bytes !== null && isText(bytes, "checkbox")) return "menuitemcheckbox";
    if (bytes !== null && isText(bytes, "command")) return "menuitem";
    if (bytes !== null && isText(bytes, "radio")) return "menuitemradio";
    return "";
  }
  if (isText(elementType, "meter") || isText(elementType, "progress")) return "progressbar";
  if (isText(elementType, "nav")) return "navigation";
  if (isText(elementType, "ol") || isText(elementType, "ul")) return "list";
  if (isText(elementType, "option")) return "option";
  if (isText(elementType, "output")) return "status";
  if (isText(elementType, "section")) return "region";
  if (isText(elementType, "tbody") || isText(elementType, "tfoot") || isText(elementType, "thead")) return "rowgroup";
  if (isText(elementType, "textarea")) return "textbox";
  return "";
}
