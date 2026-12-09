"use on demand";
"use among threads";
import { type Bytes, NOTHING, isSame, isText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { split } from "../../../bun-core/string/immutable.ts";
import { trimJsWhitespace, trimUnicodeWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { Prop } from "../../ast/decl.ts";
import { Expr, type ExprKind, ExprKindTag, getValueOfExprKind_5 } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { staticName } from "../../oxlint/ast-util.ts";
import { attributeValueAsStringLiteral, getJsxAttributeName, getPropValue, hasJsxProp, hasJsxPropIgnoreCase } from "../jsx.ts";
import { isCreateElementCall } from "../react.ts";
import { CREATE_ELEMENT_BIT_2 } from "../tables.ts";
import { nameOfKey } from "../util-ast.ts";
import { isCreateElement } from "../util-is-create-element.ts";
import { getFromContext } from "../util-pragma.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const IFRAME_BIT: u32 = bitOfName("iframe");

/** Enforce sandbox attribute on iframe elements */
export class IframeMissingSandbox implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "iframe-missing-sandbox", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx, ExprTag.Call]);
  }

  static new(given: Lasting<Json[]>): IframeMissingSandbox {
    return new IframeMissingSandbox();
  }

  narrow(file: File): On {
    const on = pinned(On.new().withExprs([ExprTag.Jsx]));
    if (!mentionsBit(file, CREATE_ELEMENT_BIT_2)) return on.copy();
    return on.callsNamed(["createElement"]);
  }

  start(file: File): Bytes | null {
    const needsPragma = !file.language.isOxlint && mentionsBit(file, CREATE_ELEMENT_BIT_2);
    return mentionsBit(file, IFRAME_BIT) ? (needsPragma ? getFromContext(file) : NOTHING) : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<IframeMissingSandbox, Bytes>>): void {
    "use inline";
    const tag = e.tag();
    if (tag === ExprTag.Jsx) {
      this.jsx(e, cx);
      return;
    }
    if (tag === ExprTag.Call) this.withCall(e, cx);
  }

  /** upstream's `checkAttributes` */
  jsx(e: Expr, cx: Pinned<Cx<IframeMissingSandbox, Bytes>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const identifier = jsx.tag();
    if (!(identifier !== null && identifier.isIdent("iframe"))) return;
    const isOxlint = cx.base.file.language.isOxlint;
    // oxlint matches the attribute name case-insensitively, so `SANDBOX` counts.
    const first = isOxlint ? hasJsxPropIgnoreCase(jsx, "sandbox") : hasJsxProp(jsx, "sandbox");
    if (first === null) {
      // oxlint reports the tag name.
      cx.report(isOxlint ? identifier.span() : jsx.openingSpan(), isOxlint ? MISSING_SANDBOX_PROP : ATTRIBUTE_MISSING)
        .bySelector()
        .drop();
      return;
    }
    // oxlint only checks the first one.
    for (const it of jsx.attrs().each(Prop)) {
      if (!(it.eq(first) || (!isOxlint && isSomeAnd(getJsxAttributeName(it), jsxAttributeName => isText(jsxAttributeName, "sandbox")))))
        continue;
      const attributeValue2 = getPropValue(it);
      const literal = attributeValue2 !== null ? attributeValueAsStringLiteral(attributeValue2) : null;
      if (literal === null) continue;
      // oxlint keeps `&amp;` as written, and reports the value.
      const expr = it.value();
      const name = expr !== null ? expr.asString() : null;
      const decoded = name !== null && !isOxlint ? name : null;
      const at = isOxlint ? literal.span : jsx.openingSpan();
      validateSandboxValue(decoded !== null ? decoded.bytes() : literal.value, at, cx);
    }
  }

  /** upstream's `checkProps` */
  withCall(e: Expr, cx: Pinned<Cx<IframeMissingSandbox, Bytes>>): void {
    // oxlint accepts any `createElement` except `document.createElement`.
    const isOxlint = cx.base.file.language.isOxlint;
    const call2 = e.asCall();
    if (!(call2 !== null && (isOxlint ? isCreateElementCall(call2) : isCreateElement(e, cx.state)))) return;
    const missing = isOxlint ? MISSING_SANDBOX_PROP : ATTRIBUTE_MISSING;
    // oxlint's AST has a node for parentheses.
    const arguments_ = call2.args();
    const expr = arguments_.first(Expr);
    const expr2 = expr !== null && (!isOxlint || !expr.isParenthesized()) ? expr : null;
    const name = expr2 !== null ? expr2.asString() : null;
    if (!(name !== null && name.is("iframe"))) return;
    const expr3 = arguments_.get(1, Expr);
    const it: Expr | null = expr3 !== null && (!isOxlint || !expr3.isParenthesized()) ? expr3 : null;
    const expr4: [Expr, ExprKind] | null = it !== null ? [it, it.kind()] : null;
    if (!(expr4 !== null && expr4[1].kind === ExprKindTag.Object)) {
      cx.report(e, missing).drop();
      return;
    }
    const object = expr4[0];
    const properties = getValueOfExprKind_5(expr4[1]);
    const sandboxProp = properties.find(Prop, property => {
      const key = property.key();
      if (key !== null) {
        if (isOxlint) {
          // oxlint also accepts `"sandbox"`, but not `[sandbox]`.
          return staticName(key)?.is("sandbox") === true;
        }
        const name = nameOfKey(key);
        return name !== null && isText(name, "sandbox");
      }
      return false;
    });
    if (sandboxProp === null) {
      // oxlint reports the object.
      cx.report(isOxlint ? object : e, missing).drop();
      return;
    }
    const literal = sandboxProp.value();
    if (literal !== null) {
      const value = literal.asString();
      if (value !== null) {
        // oxlint reports the value.
        validateSandboxValue(value.bytes(), isOxlint ? literal.span() : e.span(), cx);
      }
    }
  }
}

const ATTRIBUTE_MISSING: Message = Message.new("attributeMissing", "An iframe element is missing a sandbox attribute");

const INVALID_VALUE: Message = Message.new(
  "invalidValue",
  'An iframe element defines a sandbox attribute with invalid value "{{ value }}"',
);

const INVALID_COMBINATION: Message = Message.new(
  "invalidCombination",
  "An iframe element defines a sandbox attribute with both allow-scripts and allow-same-origin which is invalid",
);

const MISSING_SANDBOX_PROP: Message = Message.new("", "An iframe element is missing a sandbox attribute");
const INVALID_SANDBOX_PROP: Message = Message.new("", "An iframe element defines a sandbox attribute with invalid value: {{value}}");

const INVALID_SANDBOX_COMBINATION_PROP: Message = Message.new(
  "",
  "An `iframe` element defines a sandbox attribute with both allow-scripts and allow-same-origin which is invalid",
);

const ALLOWED_VALUES: Lasting<Bytes[]> = [
  letters("allow-downloads-without-user-activation"),
  letters("allow-downloads"),
  letters("allow-forms"),
  letters("allow-modals"),
  letters("allow-orientation-lock"),
  letters("allow-pointer-lock"),
  letters("allow-popups"),
  letters("allow-popups-to-escape-sandbox"),
  letters("allow-presentation"),
  letters("allow-same-origin"),
  letters("allow-scripts"),
  letters("allow-storage-access-by-user-activation"),
  letters("allow-top-navigation"),
  letters("allow-top-navigation-by-user-activation"),
];

/** upstream's `validateSandboxAttribute` */
function validateSandboxValue(value: Bytes, span: Span, cx: Pinned<Cx<IframeMissingSandbox, Bytes>>): void {
  const isOxlint = cx.base.file.language.isOxlint;
  // oxlint trims Unicode whitespace.
  const trim = isOxlint ? trimUnicodeWhitespace : trimJsWhitespace;
  let hasAllowSameOrigin: boolean = false;
  let hasAllowScripts: boolean = false;
  const iterator = split(value, letters(" "));
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    const trimmedAtr = trim(next);
    if (trimmedAtr.length !== 0 && !ALLOWED_VALUES.some(other => isSame(other, trimmedAtr))) {
      const invalid = isOxlint ? INVALID_SANDBOX_PROP : INVALID_VALUE;
      cx.report(span, invalid).data("value", trimmedAtr).drop();
    }
    hasAllowScripts ||= isText(trimmedAtr, "allow-scripts");
    hasAllowSameOrigin ||= isText(trimmedAtr, "allow-same-origin");
  }
  if (hasAllowScripts && hasAllowSameOrigin) cx.report(span, isOxlint ? INVALID_SANDBOX_COMBINATION_PROP : INVALID_COMBINATION).drop();
}
