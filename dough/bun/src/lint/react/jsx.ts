"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isText } from "../../../rust/bytes.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { floatIn } from "../../../rust/rare.ts";
import { Vec, pinned, reversePart } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { ch, latin1, letters, rawEquals } from "dough";
import { containsChar } from "../../bun-core/string/immutable.ts";
import { Prop } from "../ast/decl.ts";
import { type Expr, ExprKindTag, type Jsx } from "../ast/expr.ts";
import { settings, slice } from "../ast/index.ts";
import type { File } from "../runner.ts";
import type { Span } from "../span.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { BinOp, PropKind, UnOp } from "../../sema/hir.ts";
import { type Json, jsonAsArray, jsonAsStr, jsonGet } from "../../sema/json.ts";

/**
 * Returns `e` as an element: what an oxlint rule gets as `AstKind.JSXElement` or `AstKind.JSXOpeningElement`. `null`
 * for `<>..</>` and anything else.
 */
export function asJsxElement(e: Expr): Jsx | null {
  "use inline";
  const kind = e.kind();
  if (kind.kind === ExprKindTag.Jsx) {
    const jsx = kind.value;
    if (!jsx.isFragment()) return jsx;
  }
  return null;
}

/** The `"b"` in `a="b"`. */
export class StringLiteral implements Value {
  constructor(
    /** The text between the quotes, as written. */
    readonly value: Bytes,
    /** Includes the quotes. */
    readonly span: Span,
  ) {}
}

/** `JSXAttributeValue` */
export const enum AttributeValueKind {
  /** `a="b"` */
  StringLiteral,
  /**
   * `a={b}`: the `b`, which can be parenthesized, where oxc has a `ParenthesizedExpression`. For `a={}`, where oxc
   * has a `JSXEmptyExpression`, it's `Missing`: see `AttributeValue.asExpression`.
   */
  ExpressionContainer,
  /** `a=<b />` */
  Element,
  /** `a=<></>` */
  Fragment,
}
export type AttributeValue =
  | { readonly kind: AttributeValueKind.StringLiteral; readonly value: StringLiteral }
  | { readonly kind: AttributeValueKind.ExpressionContainer; readonly value: Expr }
  | { readonly kind: AttributeValueKind.Element; readonly value: Expr }
  | { readonly kind: AttributeValueKind.Fragment; readonly value: Expr };

/** `JSXAttributeValue::asStringLiteral` */
export function attributeValueAsStringLiteral(self: AttributeValue): StringLiteral | null {
  "use inline";
  if (self.kind === AttributeValueKind.StringLiteral) return self.value;
  return null;
}

/** An `ExpressionContainer`'s `container.expression.asExpression()`: the `b` in `a={b}`. `null` for `a={}`. */
export function attributeValueAsExpression(self: AttributeValue): Expr | null {
  "use inline";
  if (self.kind === AttributeValueKind.ExpressionContainer) {
    const e = self.value;
    if (!e.isMissing()) return e;
  }
  return null;
}

/** Includes the quotes or the braces. */
export function attributeValueSpan(self: AttributeValue): Span {
  switch (self.kind) {
    case AttributeValueKind.StringLiteral:
      return self.value.span;
    case AttributeValueKind.ExpressionContainer: {
      const e = self.value;
      return e.jsxContainerSpan() ?? e.outerSpan();
    }
    case AttributeValueKind.Element:
      return self.value.span();
    case AttributeValueKind.Fragment:
      return self.value.span();
  }
}

/** `JSXChild` */
export const enum ChildKind {
  /** The text as written, with all its whitespace. Never empty. */
  Text,
  Element,
  Fragment,
  /** `{e}`: the `e`, which can be parenthesized. It's `Missing` for `{}`. */
  ExpressionContainer,
  /** `{...e}` */
  Spread,
}
export type Child =
  | { readonly kind: ChildKind.Text; readonly value: Bytes }
  | { readonly kind: ChildKind.Element; readonly value: Jsx }
  | { readonly kind: ChildKind.Fragment; readonly value: Jsx }
  | { readonly kind: ChildKind.ExpressionContainer; readonly value: Expr }
  | { readonly kind: ChildKind.Spread };

/** `JSXAttributeName::Identifier`, as opposed to `a:b`. */
function isIdentifier(name: Bytes): boolean {
  "use inline";
  return !containsChar(name, ch(":"));
}

/** Returns the first attribute named `targetProp`. Never matches a namespaced name (`a:b`). */
export function hasJsxProp(node: Jsx, targetProp: string): Prop | null {
  const found = node.attrs().find(Prop, attr => {
    const name = getJsxAttributeName(attr);
    return name !== null && isText(name, targetProp) && isIdentifier(name);
  });
  return found;
}

/** Like `hasJsxProp`, but ASCII case-insensitive: `onClick` also matches `onclick`. */
export function hasJsxPropIgnoreCase(node: Jsx, targetProp: string): Prop | null {
  return hasJsxPropIgnoreCaseBytes(node, bytesNear(targetProp));
}

function hasJsxPropIgnoreCaseBytes(node: Jsx, targetProp: Bytes): Prop | null {
  return node.attrs().find(Prop, attr => isIdentifierIgnoreCase(attr, targetProp));
}

/**
 * `JSXAttribute.isIdentifierIgnoreCase`: true if the attribute is named `name`, ignoring ASCII case. Never true
 * for `{...a}` or `a:b`.
 */
export function isIdentifierIgnoreCase(attr: Prop, name: Bytes): boolean {
  const it = getJsxAttributeName(attr);
  return it !== null && eqIgnoreAsciiCase(it, name) && isIdentifier(it);
}

/** Returns what follows an attribute's `=`. `null` for a bare `a` and for `{...a}`. */
export function getPropValue(prop: Prop): AttributeValue | null {
  if (prop.kind() === PropKind.Spread) return null;
  const value = prop.value();
  if (value === null) return null;
  if (value.jsxContainerSpan() !== null) return { kind: AttributeValueKind.ExpressionContainer, value };
  const kind = value.kind();
  if (kind.kind === ExprKindTag.Jsx && kind.value.isFragment()) return { kind: AttributeValueKind.Fragment, value };
  if (kind.kind === ExprKindTag.Jsx) return { kind: AttributeValueKind.Element, value };
  const span = value.span();
  return { kind: AttributeValueKind.StringLiteral, value: new StringLiteral(slice(prop.file, span.shrink(1, 1)), span) };
}

/** Returns an attribute's name: `a`, `a-b`, `a:b`, the last without whitespace around the colon. `null` for `{...a}`. */
export function getJsxAttributeName(attr: Prop): Bytes | null {
  const key = attr.key();
  if (key === null) return null;
  const name = key.getName();
  if (name === null) return null;
  return name.bytes();
}

/** Returns the `b` in `a="b"`. `null` for `a={"b"}`. */
export function getStringLiteralPropValue(prop: Prop): Bytes | null {
  const attributeValue2 = getPropValue(prop);
  if (attributeValue2 === null) return null;
  const stringLiteral = attributeValueAsStringLiteral(attributeValue2);
  if (stringLiteral === null) return null;
  return stringLiteral.value;
}

/** Returns the tag name: `Foo`, `a-b`, `Foo.Bar.baz`, `this`, `this.Foo`, `a:b`. Empty for a fragment. */
export function getJsxElementName(node: Jsx): Cow<Bytes, Pinned<Buf>> {
  const tag = node.tag();
  if (tag === null) return { kind: CowKind.Borrowed, value: NOTHING };
  const kind = tag.kind();
  if (kind.kind === ExprKindTag.Ident || kind.kind === ExprKindTag.String) {
    const name = kind.value;
    return { kind: CowKind.Borrowed, value: name.bytes() };
  }
  if (kind.kind === ExprKindTag.Dot) return getJsxMemExprName(tag);
  return { kind: CowKind.Borrowed, value: letters("this") };
}

function getJsxMemExprName(member: Expr): Cow<Bytes, Pinned<Buf>> {
  const parts = pinned(new Vec<Bytes>(64));
  let at = member;
  for (;;) {
    const kind = at.kind();
    if (kind.kind !== ExprKindTag.Dot) break;
    const obj = kind.obj;
    parts.push(kind.name.bytes());
    at = obj;
  }
  const ident = at.asIdent();
  parts.push(ident !== null ? ident.bytes() : letters("this"));
  // Fast path: it's nearly always written without whitespace or comments.
  const sourceText = member.text();
  const x = sourceText.length + 1;
  const all = parts.all();
  let sum: usize = 0;
  for (const item of all) sum += item.length + 1;
  if (x === sum) return { kind: CowKind.Borrowed, value: sourceText };
  reversePart(parts.room, 0, parts.length);
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const part of parts.all()) {
    if (!isFirst) buf.push(ch("."));
    isFirst = false;
    buf.add(part);
  }
  return { kind: CowKind.Owned, value: buf };
}

/** `settings["jsx-a11y"]` */
function jsxA11ySettings(file: File): Json | null {
  "use inline";
  return jsonGet(settings(file), letters("jsx-a11y"));
}

/**
 * `settings["jsx-a11y"].attributes[name]`: the names that stand for the DOM attribute `name`. Only strings are
 * returned.
 */
export function getAttributeNamesFromSettings(file: File, name: string): Lasting<Json[]> | null {
  const json = jsxA11ySettings(file);
  if (json === null) return null;
  const json2 = jsonGet(json, letters("attributes"));
  if (json2 === null) return null;
  const json3 = jsonGet(json2, bytesNear(name));
  if (json3 === null) return null;
  return jsonAsArray(json3);
}

/**
 * Returns the element's type for the `jsx-a11y` rules. That's [its name](get_jsx_element_name), or, if
 * `settings["jsx-a11y"].polymorphicPropName` is `as`, the `b` in its `as="b"`. If `settings["jsx-a11y"].components`
 * has that as a key, the mapped value is used instead.
 */
export function getElementType(file: File, element: Jsx): Cow<Bytes, Pinned<Buf>> {
  const settings = jsxA11ySettings(file);
  if (settings === null) return getJsxElementName(element);
  const json = jsonGet(settings, letters("polymorphicPropName"));
  const targetProp = json !== null ? jsonAsStr(json) : null;
  const item2 = targetProp !== null ? hasJsxPropIgnoreCaseBytes(element, targetProp) : null;
  const polymorphicProp = item2 !== null ? getStringLiteralPropValue(item2) : null;
  const rawType: Cow<Bytes, Pinned<Buf>> = polymorphicProp !== null
    ? { kind: CowKind.Borrowed, value: polymorphicProp }
    : getJsxElementName(element);
  const json2 = jsonGet(settings, letters("components"));
  if (json2 !== null) {
    const f = (it: Json): Bytes | null => {
      const json: Json | null = jsonGet(it, cowDeref_U8s(rawType));
      if (json === null) return null;
      return jsonAsStr(json);
    };
    const component = f(json2);
    if (component !== null) return { kind: CowKind.Borrowed, value: component };
  }
  return rawType;
}

/**
 * Returns an attribute value as a number: `"1"`, `{1}`, `{-1}`, `{"1"}`, `` {`1`} ``, and `{a ? 1 : 2}`, which
 * evaluates to the `1` unless `a` is known to be falsy. A string is parsed like Rust's `str::parse::<f64>`. `null`
 * where oxlint has `Err(())`.
 */
export function parseJsxValue(value: AttributeValue): number | null {
  if (value.kind === AttributeValueKind.StringLiteral) {
    const literal = value.value;
    return parseNumber(literal.value);
  }
  const expression = attributeValueAsExpression(value);
  if (expression === null) return null;
  return parseExpression(expression);
}

function parseNumber(text: Bytes): number | null {
  "use inline";
  if (!isUtf8(text)) return null;
  return floatIn(latin1(text));
}

function parseExpression(expression: Expr): number | null {
  let at = expression;
  for (;;) {
    if (at.isParenthesized()) return null;
    const kind = at.kind();
    switch (kind.kind) {
      case ExprKindTag.String:
        return parseNumber(kind.value.bytes());
      case ExprKindTag.Template: {
        const template = kind.value;
        return parseNumber(template.raw(0));
      }
      case ExprKindTag.Number:
        return kind.value;
      case ExprKindTag.Unary: {
        const { op, operand } = kind;
        if (!operand.isParenthesized()) {
          const kind = operand.kind();
          if (op === UnOp.Plus && kind.kind === ExprKindTag.Number) return kind.value;
          if (op === UnOp.Minus && kind.kind === ExprKindTag.Number) return -kind.value;
          return null;
        }
        break;
      }
      case ExprKindTag.Cond: {
        const { test, yes, no } = kind;
        at = (toBoolean(test) ?? true) ? yes : no;
        continue;
      }
    }
    return null;
  }
}

/**
 * `oxc_ecmascript`'s `ToBoolean::to_boolean(&WithoutGlobalReferenceInformation {})`: whether a literal is truthy.
 * `null` for everything else, including `undefined`, `NaN` and anything parenthesized.
 */
export function toBoolean(e: Expr): boolean | null {
  if (e.isParenthesized()) return null;
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.Regex:
    case ExprKindTag.Array:
    case ExprKindTag.Fn:
    case ExprKindTag.Class:
    case ExprKindTag.New:
    case ExprKindTag.Object:
      return true;
    case ExprKindTag.Null:
    case ExprKindTag.False:
      return false;
    case ExprKindTag.True:
      return true;
    case ExprKindTag.Number: {
      const value = kind.value;
      return rawEquals(value, value) && value !== 0;
    }
    case ExprKindTag.BigInt:
      return !isZeroBigint(e.text());
    case ExprKindTag.String:
      return kind.value.bytes().length !== 0;
    case ExprKindTag.Template: {
      const template = kind.value;
      const templateStatic = template.asStatic();
      return templateStatic !== null ? templateStatic.bytes().length !== 0 : null;
    }
    case ExprKindTag.Binary:
      if (kind.op === BinOp.Comma) {
        // The last operand of a sequence isn't itself a sequence unless it's parenthesized.
        return toBoolean(kind.right);
      }
      break;
  }
  return null;
}

/** `raw`: a `BigInt` literal as written. */
export function isZeroBigint(raw: Bytes): boolean {
  let digits: Bytes;
  if (
    raw.length >= 2 &&
    raw[0] === ch("0") &&
    (raw[1] === ch("x") || raw[1] === ch("X") || raw[1] === ch("o") || raw[1] === ch("O") || raw[1] === ch("b") || raw[1] === ch("B"))
  ) {
    const rest = cut(raw, 2);
    digits = rest;
  } else {
    digits = raw;
  }
  return digits.every(x => x === 48 || x === 95 || x === 110);
}

/** `JSXExpression::isUndefined`, `Expression.isUndefined`: the identifier `undefined`, not parenthesized. */
export function jsxIsUndefined(e: Expr): boolean {
  "use inline";
  return e.isIdent("undefined") && !e.isParenthesized();
}

/** `<Fragment>` or `<React.Fragment>`. Not `<>`. */
export function isJsxFragment(elem: Jsx): boolean {
  const tag = elem.tag();
  if (tag === null) return false;
  const kind = tag.kind();
  const holds =
    kind.kind === ExprKindTag.Ident
      ? kind.value.is("Fragment")
      : kind.kind === ExprKindTag.Dot
        ? kind.obj.isIdent("React") && kind.name.name.is("Fragment")
        : false;
  return holds;
}
