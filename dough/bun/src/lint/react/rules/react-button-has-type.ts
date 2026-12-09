"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, isText } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { crlfAsLf } from "../../../bun-core/string/immutable/whitespace.ts";
import { sortSliceByKey } from "../../../collections/index-sort.ts";
import { u32AndReverseU32CmpOrd2 } from "../../../common/answers.ts";
import { Prop } from "../../ast/decl.ts";
import { Expr, type ExprKind, ExprKindTag, type Jsx, JsxChildKind, getValueOfExprKind_5 } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { Parser } from "../../language.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { staticName } from "../../oxlint/ast-util.ts";
import { type Child, ChildKind, getJsxAttributeName, getStringLiteralPropValue, hasJsxPropIgnoreCase } from "../jsx.ts";
import { isCreateElementCall, isJsx } from "../react.ts";
import { CREATE_ELEMENT_BIT_2 } from "../tables.ts";
import { nameOfKey } from "../util-ast.ts";
import { isCreateElement } from "../util-is-create-element.ts";
import { getFromContext } from "../util-pragma.ts";
import { isInObjectPrototype } from "../util-prop-types.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { getStaticStringValue, isLiteral } from "../../utils/ast-utils.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const BUTTON_BIT: u32 = bitOfName("button");

/** Disallow usage of `button` elements without an explicit `type` attribute. */
export class ButtonHasType implements Value {
  constructor(
    readonly button: boolean,
    readonly submit: boolean,
    readonly reset: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "button-has-type", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx, ExprTag.Call]).finish();
  }

  static new(options: Lasting<Json[]>): ButtonHasType {
    "use inline";
    const options2 = optionsObject(options, 0);
    return new ButtonHasType(
      objectBoolOr(options2, "button", true),
      objectBoolOr(options2, "submit", true),
      objectBoolOr(options2, "reset", true),
    );
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new().withExprs([ExprTag.Jsx]);
    if (mentionsBit(file, CREATE_ELEMENT_BIT_2)) on = on.callsNamed(["createElement"]);
    // oxlint never has two reports at the same location, so it doesn't need the sort in `finish`.
    if (!file.language.isOxlint) on = on.finish();
    return on.copy();
  }

  start(file: File): Pinned<State> | null {
    const isOxlint = file.language.isOxlint;
    // oxlint only checks files that can contain JSX.
    if (!mentionsBit(file, BUTTON_BIT) || (isOxlint && !isJsx(file))) return null;
    const needsPragma = !isOxlint && mentionsBit(file, CREATE_ELEMENT_BIT_2);
    return new State(needsPragma ? getFromContext(file) : NOTHING, new Vec<Found>());
  }

  onExpr(e: Expr, cx: Pinned<Cx<ButtonHasType, Pinned<State>>>): void {
    "use inline";
    const tag = e.tag();
    if (tag === ExprTag.Jsx) {
      this.jsx(e, cx);
      return;
    }
    if (tag === ExprTag.Call) this.withCall(e, cx);
  }

  finish(cx: Pinned<Cx<ButtonHasType, Pinned<State>>>): void {
    const found = pinned(cx.state.found.taken());
    // A node's listener runs before the listeners of the nodes inside it.
    sortSliceByKey(found.all(), (it: Found): [u32, u32] => [it.node.start, it.node.end], u32AndReverseU32CmpOrd2);
    for (const item of found.all()) {
      const { at, message, value } = item;
      if (value !== null) cx.report(at, message).data("value", value).drop();
      else cx.report(at, message).drop();
    }
  }

  jsx(e: Expr, cx: Pinned<Cx<ButtonHasType, Pinned<State>>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const identifier = jsx.tag();
    if (!(identifier !== null && identifier.isIdent("button"))) return;
    const isOxlint = cx.base.file.language.isOxlint;
    // oxlint doesn't look into `{...{ type: .. }}`.
    const typeProp = isOxlint ? hasJsxPropIgnoreCase(jsx, "type") : getProp(jsx);
    if (typeProp === null) {
      reportMissing(e, identifier.span(), cx);
      return;
    }
    const value = typeProp.value();
    let literal: Cow<Bytes, Pinned<Buf>> | null;
    if (value === null) {
      // `<button type />`
      literal = { kind: CowKind.Borrowed, value: letters("true") };
    } else if (value !== null && value.jsxContainerSpan() !== null) {
      literal = null;
    } else if (value !== null && isOxlint) {
      // oxlint keeps `&amp;` as written, and only accepts a string.
      literal = { kind: CowKind.Borrowed, value: getStringLiteralPropValue(typeProp) ?? NOTHING };
    } else {
      if (value === null) unreachable();
      literal = getLiteralPropValue(value, typeProp.isJsxAttribute());
    }
    const expression = typeProp.value();
    if (literal !== null) {
      const found = this.checkValue(e, literal, isOxlint);
      if (found !== null) {
        this.report(found, typeProp, cx);
        return;
      }
      return;
    }
    if (literal === null && expression !== null) this.checkExpression(e, typeProp, expression, cx);
  }

  withCall(e: Expr, cx: Pinned<Cx<ButtonHasType, Pinned<State>>>): void {
    const call = e.asCall();
    if (call === null) return;
    const isOxlint = cx.base.file.language.isOxlint;
    // oxlint's AST has a node for parentheses.
    const arguments_ = call.args();
    const expr = arguments_.first(Expr);
    const expr2 = expr !== null && (!isOxlint || !expr.isParenthesized()) ? expr : null;
    const name = expr2 !== null ? expr2.asString() : null;
    if (!(name !== null && name.is("button"))) return;
    // oxlint accepts any `createElement` except `document.createElement`.
    const isCreation = isOxlint ? isCreateElementCall(call) : isCreateElement(e, cx.state.pragma);
    if (!isCreation) return;
    const expr3 = arguments_.get(1, Expr);
    const it: Expr | null = expr3 !== null && (!isOxlint || !expr3.isParenthesized()) ? expr3 : null;
    const expr4: [Expr, ExprKind] | null = it !== null ? [it, it.kind()] : null;
    if (!(expr4 !== null && expr4[1].kind === ExprKindTag.Object)) {
      reportMissing(e, e.span(), cx);
      return;
    }
    const object = expr4[0];
    const properties = getValueOfExprKind_5(expr4[1]);
    const typeProp = properties.find(Prop, property => {
      const key = property.key();
      if (key !== null) {
        if (isOxlint) {
          // oxlint also accepts `"type"`, but not `[type]`.
          return staticName(key)?.is("type") === true;
        }
        const name = nameOfKey(key);
        return name !== null && isText(name, "type");
      }
      return false;
    });
    if (typeProp === null) {
      reportMissing(e, object.span(), cx);
      return;
    }
    const expression = typeProp.value();
    if (expression !== null) this.checkExpression(e, typeProp, expression, cx);
  }

  allowedTypesMessage(): string {
    if (this.button && this.submit && this.reset) return "`button`, `submit`, or `reset`";
    if (this.button && this.submit && !this.reset) return "`button` or `submit`";
    if (this.button && !this.submit && this.reset) return "`button` or `reset`";
    if (!this.button && this.submit && this.reset) return "`submit` or `reset`";
    if (this.button && !this.submit && !this.reset) return "`button`";
    if (!this.button && this.submit && !this.reset) return "`submit`";
    if (!this.button && !this.submit && this.reset) return "`reset`";
    return "";
  }

  /** `typeProp`: the attribute or the property. */
  report(found: Found, typeProp: Prop, cx: Pinned<Cx<ButtonHasType, Pinned<State>>>): void {
    // oxlint has a single message for every kind of bad value, and reports `typeProp`.
    if (cx.base.file.language.isOxlint) {
      cx.report(typeProp, INVALID_TYPE_PROP).data("allowed_types", this.allowedTypesMessage()).drop();
      return;
    }
    cx.state.found.push(found);
  }

  /** upstream's `checkExpression`: checks a value, or the branches of `a ? b : c`. */
  checkExpression(node: Expr, typeProp: Prop, expression: Expr, cx: Pinned<Cx<ButtonHasType, Pinned<State>>>): void {
    const isOxlint = cx.base.file.language.isOxlint;
    const pending = pinned(new Vec<Expr>(64));
    pending.push(expression);
    while (pending.length > 0) {
      const expression = pending.pop();
      const kind = expression.kind();
      let value: Cow<Bytes, Pinned<Buf>> | null;
      switch (kind.kind) {
        case ExprKindTag.Cond: {
          const { yes, no } = kind;
          pending.pushAll(no, yes);
          continue;
        }
        case ExprKindTag.Template: {
          const template = kind.value;
          if (isOxlint) {
            // oxlint uses the cooked value, upstream the raw text.
            const templateStatic = template.asStatic();
            value = templateStatic !== null ? { kind: CowKind.Borrowed, value: templateStatic.bytes() } : null;
            break;
          }
          const template2 = kind.value;
          if (!template2.getExprs().isEmpty(Expr)) {
            value = null;
            break;
          }
          const template3 = kind.value;
          if (cx.base.file.isJs && cx.base.file.language.parser !== Parser.TypeScript) {
            // In espree's `raw` every line break is a line feed.
            value = crlfAsLf(template3.raw(0));
            break;
          }
          const template4 = kind.value;
          value = { kind: CowKind.Borrowed, value: template4.raw(0) };
          break;
        }
        default:
          value = getStaticStringValue(expression);
      }
      let found: Found | null;
      if (value !== null) {
        found = this.checkValue(node, value, isOxlint);
      } else {
        // A `JSXEmptyExpression` spans everything between the braces.
        const jsxContainerSpan = expression.jsxContainerSpan();
        const braces = jsxContainerSpan !== null && expression.isMissing() ? jsxContainerSpan : null;
        const at = braces !== null ? braces.shrink(1, 1) : expression.span();
        found = new Found(node.span(), at, /* message */ COMPLEX_TYPE, /* value */ null);
      }
      if (found !== null) {
        this.report(found, typeProp, cx);
        // oxlint reports it once.
        if (isOxlint) return;
      }
    }
  }

  /** upstream's `checkValue`. Returns what it reports. */
  checkValue(node: Expr, value: Cow<Bytes, Pinned<Buf>>, isOxlint: boolean): Found | null {
    // `value in configuration` is also true for `Object.prototype`'s properties. oxlint compares names.
    const name = cowDeref_U8s(value);
    const configured = isText(name, "button")
      ? this.button
      : isText(name, "submit")
        ? this.submit
        : isText(name, "reset")
          ? this.reset
          : !isOxlint && isInObjectPrototype(name)
            ? true
            : null;
    if (configured !== null && configured) return null;
    const message = configured !== null && !configured ? FORBIDDEN_VALUE : INVALID_VALUE;
    return new Found(node.span(), /* at */ node.span(), message, value);
  }
}

export class State implements Value {
  constructor(
    /** Unused for oxlint, which has no pragma setting. */
    readonly pragma: Bytes,
    /** The reports for an ESLint config, emitted in `finish`. */
    readonly found: Inline<Pinned<Vec<Found>>>,
  ) {}

  moved(): State {
    return new State(this.pragma, this.found.moved());
  }
}

class Found implements Value {
  constructor(
    /** The element or call whose listener reports it. */
    readonly node: Span,
    readonly at: Span,
    readonly message: Message,
    readonly value: Cow<Bytes, Pinned<Buf>> | null,
  ) {}
}

const MISSING_TYPE: Message = Message.new("missingType", "Missing an explicit type attribute for button");

const COMPLEX_TYPE: Message = Message.new(
  "complexType",
  "The button type attribute must be specified by a static string or a trivial ternary expression",
);

const INVALID_VALUE: Message = Message.new("invalidValue", '"{{value}}" is an invalid value for button type attribute');

const FORBIDDEN_VALUE: Message = Message.new("forbiddenValue", '"{{value}}" is an invalid value for button type attribute');

const MISSING_TYPE_PROP: Message = Message.new("", "`button` elements must have an explicit `type` attribute.");

const INVALID_TYPE_PROP: Message = Message.new("", "`button` elements must have a valid `type` attribute.");

/** upstream's `reportMissing`. `oxlintAt`: the span oxlint reports. */
function reportMissing(node: Expr, oxlintAt: Span, cx: Pinned<Cx<ButtonHasType, Pinned<State>>>): void {
  if (cx.base.file.language.isOxlint) {
    cx.report(oxlintAt, MISSING_TYPE_PROP).drop();
    return;
  }
  cx.state.found.push(new Found(node.span(), /* at */ node.span(), /* message */ MISSING_TYPE, /* value */ null));
}

/** jsx-ast-utils' `getProp(attributes, "type")`: returns the attribute, or the property of a spread object literal. */
function getProp(jsx: Jsx): Prop | null {
  let found: Prop | null = null;
  for (const attr of jsx.attrs().each(Prop)) {
    const f = (attribute: Prop): Prop | null => {
      if (attribute.kind() === PropKind.Spread) {
        const expr = attribute.value();
        if (expr === null) return null;
        const kind = expr.kind();
        if (kind.kind === ExprKindTag.Object) {
          const properties = kind.value;
          const prop = properties.find(Prop, property => {
            const key = property.key();
            const name = key !== null ? nameOfKey(key) : null;
            return name !== null && eqIgnoreAsciiCase(name, letters("type"));
          });
          return prop;
        }
        return null;
      }
      const name = getJsxAttributeName(attribute);
      return name !== null && eqIgnoreAsciiCase(name, letters("type")) ? attribute : null;
    };
    const prop = f(attr);
    if (prop !== null) {
      found = prop;
      break;
    }
  }
  return found;
}

/**
 * jsx-ast-utils' `String(getLiteralPropValue(prop))`, for a `value` that isn't in braces. Returns `null` for a
 * property value that isn't a `Literal`, which `getProp` wraps in braces.
 */
function getLiteralPropValue(value: Expr, isAttribute: boolean): Cow<Bytes, Pinned<Buf>> | null {
  const kind = value.kind();
  if (kind.kind === ExprKindTag.Jsx) {
    const jsx = kind.value;
    if (isAttribute && jsx.isFragment()) {
      const extracted = pinned(new Buf());
      extractValueFromJsx(jsx, value.file, extracted);
      return { kind: CowKind.Owned, value: extracted };
    }
  }
  if (kind.kind === ExprKindTag.Jsx && isAttribute) return { kind: CowKind.Borrowed, value: letters("null") };
  if (isLiteral(value)) {
    // `"TRUE"` becomes `true`.
    const cow = getStaticStringValue(value);
    if (cow === null) return null;
    let boolean_: Bytes | null = null;
    for (const item of [letters("true"), letters("false")] as const) {
      if (eqIgnoreAsciiCase(cowDeref_U8s(cow), item)) {
        boolean_ = item;
        break;
      }
    }
    return boolean_ !== null ? { kind: CowKind.Borrowed, value: boolean_ } : cow;
  }
  return null;
}

/**
 * jsx-ast-utils' `extractValueFromJSXFragment` and `extractValueFromJSXElement`. Expressions in braces aren't
 * evaluated.
 */
function extractValueFromJsx(jsx: Jsx, file: File, extracted: Pinned<Buf>): void {
  // `openingElement.name.name`
  const tag = jsx.tag();
  const exprKind = tag !== null ? tag.kind() : null;
  let tag2: Bytes;
  if (exprKind === null) {
    tag2 = NOTHING;
  } else if (exprKind !== null && exprKind.kind === ExprKindTag.Ident) {
    tag2 = exprKind.value.bytes();
  } else {
    if (exprKind !== null && exprKind.kind === ExprKindTag.String && containsChar(exprKind.value.bytes(), ch(":"))) {
      tag2 = letters("[object Object]");
    } else if (exprKind !== null && exprKind.kind === ExprKindTag.String) {
      tag2 = exprKind.value.bytes();
    } else if (exprKind !== null && exprKind.kind === ExprKindTag.Dot) {
      tag2 = letters("undefined");
    } else {
      tag2 = letters("this");
    }
  }
  extracted.push(ch("<"));
  extracted.add(tag2);
  if (jsx.isSelfClosing()) {
    extracted.addShort(0x3e2f20n, 3);
    return;
  }
  extracted.push(ch(">"));
  const iterator = pinned(jsx.childrenWithWhitespace());
  for (let child = iterator.next(); child !== null; child = iterator.next()) {
    let child2: Child;
    if (child.kind === JsxChildKind.Whitespace) {
      const span = child.value;
      child2 = { kind: ChildKind.Text, value: slice(file, span) };
    } else {
      const e = child.value;
      const kind = e.kind();
      matched: {
        switch (kind.kind) {
          case ExprKindTag.Spread:
            if (e.jsxContainerSpan() !== null) {
              child2 = { kind: ChildKind.Spread };
              break matched;
            }
            break;
        }
        if (e.jsxContainerSpan() !== null) {
          child2 = { kind: ChildKind.ExpressionContainer, value: e };
          break matched;
        }
        switch (kind.kind) {
          case ExprKindTag.Jsx: {
            const jsx = kind.value;
            if (jsx.isFragment()) {
              child2 = { kind: ChildKind.Fragment, value: jsx };
              break matched;
            }
            const jsx2 = kind.value;
            child2 = { kind: ChildKind.Element, value: jsx2 };
            break matched;
          }
        }
        child2 = { kind: ChildKind.Text, value: e.text() };
      }
    }
    {
      let jsx: Jsx;
      switch (child2.kind) {
        case ChildKind.Text: {
          const raw = child2.value;
          extracted.add(raw);
          continue;
        }
        case ChildKind.Element:
          jsx = child2.value;
          break;
        case ChildKind.Fragment:
          jsx = child2.value;
          break;
        case ChildKind.ExpressionContainer: {
          const e = child2.value;
          extracted.add(cowDeref_U8s(getStaticStringValue(e) ?? { kind: CowKind.Borrowed, value: e.text() }));
          continue;
        }
        case ChildKind.Spread:
          continue;
      }
      extractValueFromJsx(jsx, file, extracted);
    }
  }
  extracted.addShort(0x2f3cn, 2);
  extracted.add(tag2);
  extracted.push(ch(">"));
}
