"use on demand";
"use among threads";
import { type Bytes, bytesNear, isText } from "../../../../rust/bytes.ts";
import { eqIgnoreAsciiCase, numberFract, numberMin, u8OfFloat } from "../../../../rust/formatting.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { bitOf, floatOf, latin1, letters, rawEquals } from "dough";
import { jsStringToNumber } from "../../../bun-core/fmt.ts";
import { isAllJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag, type Jsx, JsxChildKind } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { objectArray, objectNumber, objectStr, objectStrings, optionsObject } from "../../options.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { globMatch } from "../../oxlint/text.ts";
import { LabelSearch, searchForAccessibleLabel } from "../a11y.ts";
import {
  AttributeValueKind,
  type Child,
  ChildKind,
  asJsxElement,
  attributeValueAsExpression,
  getAttributeNamesFromSettings,
  getElementType,
  getJsxAttributeName,
  getPropValue,
  hasJsxProp,
  isZeroBigint,
} from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { toInt32 } from "../../utils/eslint-utils/js-number.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag, UnOp } from "../../../sema/hir.ts";
import { type Json, jsonAsStr } from "../../../sema/json.ts";

/** Enforce that a label tag has a text label and an associated control. */
export class LabelHasAssociatedControl implements Value {
  constructor(
    readonly depth: u8,
    readonly assert: Assert,
    readonly labelComponents: Pinned<Vec<string>>,
    readonly labelAttributes: Pinned<Vec<string>>,
    /** Globs, in addition to `input`, `meter`, `output`, `progress`, `select` and `textarea`. */
    readonly controlComponents: Pinned<Vec<string>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "label-has-associated-control", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): LabelHasAssociatedControl {
    const config = optionsObject(options, 0);
    const it = objectNumber(config, "depth");
    const depth = it !== null && it >= 0 && numberFract(+it) === 0 ? u8OfFloat(numberMin(+it, +25)) : 2;
    const configStr = objectStr(config, "assert");
    const assert =
      configStr !== null && configStr === "htmlFor"
        ? Assert.HtmlFor
        : configStr !== null && configStr === "nesting"
          ? Assert.Nesting
          : configStr !== null && configStr === "both"
            ? Assert.Both
            : Assert.Either;
    const key = "labelComponents";
    const all: Lasting<string[]> = ["label"];
    const configStrings = pinned(objectStrings(config, key));
    const x = configStrings.length === objectArray(config, key).length ? configStrings : null;
    const added = x ?? pinned(new Vec<string>());
    const addedAll = added.all();
    const labelComponents = pinned(new Vec<string>());
    for (const item of all) labelComponents.push(item);
    for (const item of addedAll) labelComponents.push(item);
    const key2 = "labelAttributes";
    const all2: Lasting<string[]> = ["alt", "aria-label", "aria-labelledby"];
    // The configured names are added to the fixed ones, unless one of them isn't a string.
    const strings2 = pinned(objectStrings(config, key2));
    const x2 = strings2.length === objectArray(config, key2).length ? strings2 : null;
    const added2 = x2 ?? pinned(new Vec<string>());
    const all3 = added2.all();
    const labelAttributes = pinned(new Vec<string>());
    for (const item of all2) labelAttributes.push(item);
    for (const item of all3) labelAttributes.push(item);
    return new LabelHasAssociatedControl(
      depth,
      assert,
      labelComponents,
      labelAttributes,
      /* controlComponents */ mappedList<string, string>(objectStrings(config, "controlComponents").all(), item => item),
    );
  }

  onExpr(e: Expr, cx: Pinned<Cx<LabelHasAssociatedControl>>): void {
    const element = asJsxElement(e);
    if (element === null) return;
    const elementType = getElementType(cx.base.file, element);
    if (!this.labelComponents.all().some(x => isText(cowDeref_U8s(elementType), x))) return;
    if (!this.hasAccessibleLabel(cx.base.file, element)) {
      cx.report(element.openingSpan(), LABEL_HAS_ASSOCIATED_CONTROL_NO_LABEL).drop();
      return;
    }
    const assert = this.assert;
    let isAssociated: boolean;
    switch (assert) {
      case Assert.HtmlFor: {
        // The first of these names that the element has decides.
        const attributes = getAttributeNamesFromSettings(cx.base.file, "for");
        let htmlForAttribute: Prop | null;
        if (attributes !== null) {
          let found: Prop | null = null;
          for (const attribute of attributes) {
            const f = (it: Json): string | null => {
              const str = jsonAsStr(it);
              if (str === null) return null;
              return isUtf8(str) ? latin1(str) : null;
            };
            const targetProp = f(attribute);
            if (targetProp === null) continue;
            const jsxProp = hasJsxProp(element, targetProp);
            if (jsxProp !== null) {
              found = jsxProp;
              break;
            }
          }
          htmlForAttribute = found;
        } else {
          htmlForAttribute = hasJsxProp(element, "htmlFor");
        }
        isAssociated = htmlForAttribute !== null && hasAttributeValue(htmlForAttribute, false);
        break;
      }
      case Assert.Nesting: {
        const iterator = pinned(element.childrenWithWhitespace());
        let found: boolean = false;
        for (let child = iterator.next(); child !== null; child = iterator.next()) {
          let child2: Child;
          if (child.kind === JsxChildKind.Whitespace) {
            const span = child.value;
            child2 = { kind: ChildKind.Text, value: slice(cx.base.file, span) };
          } else {
            const e = child.value;
            const kind = e.kind();
            matched2: {
              switch (kind.kind) {
                case ExprKindTag.Spread:
                  if (e.jsxContainerSpan() !== null) {
                    child2 = { kind: ChildKind.Spread };
                    break matched2;
                  }
                  break;
              }
              if (e.jsxContainerSpan() !== null) {
                child2 = { kind: ChildKind.ExpressionContainer, value: e };
                break matched2;
              }
              switch (kind.kind) {
                case ExprKindTag.Jsx: {
                  const jsx = kind.value;
                  if (jsx.isFragment()) {
                    child2 = { kind: ChildKind.Fragment, value: jsx };
                    break matched2;
                  }
                  const jsx2 = kind.value;
                  child2 = { kind: ChildKind.Element, value: jsx2 };
                  break matched2;
                }
              }
              child2 = { kind: ChildKind.Text, value: e.text() };
            }
          }
          if (this.searchForNestedControl(cx.base.file, child2, 1)) {
            found = true;
            break;
          }
        }
        isAssociated = found;
        break;
      }
      case Assert.Both: {
        const attributes = getAttributeNamesFromSettings(cx.base.file, "for");
        let htmlForAttribute: Prop | null;
        if (attributes !== null) {
          let found: Prop | null = null;
          for (const attribute of attributes) {
            const f = (it: Json): string | null => {
              const str = jsonAsStr(it);
              if (str === null) return null;
              return isUtf8(str) ? latin1(str) : null;
            };
            const targetProp = f(attribute);
            if (targetProp === null) continue;
            const jsxProp = hasJsxProp(element, targetProp);
            if (jsxProp !== null) {
              found = jsxProp;
              break;
            }
          }
          htmlForAttribute = found;
        } else {
          htmlForAttribute = hasJsxProp(element, "htmlFor");
        }
        let holds: boolean = htmlForAttribute !== null && hasAttributeValue(htmlForAttribute, false);
        if (holds) {
          const iterator = pinned(element.childrenWithWhitespace());
          let found: boolean = false;
          for (let child = iterator.next(); child !== null; child = iterator.next()) {
            let child2: Child;
            if (child.kind === JsxChildKind.Whitespace) {
              const span = child.value;
              child2 = { kind: ChildKind.Text, value: slice(cx.base.file, span) };
            } else {
              const e = child.value;
              const kind = e.kind();
              matched2: {
                switch (kind.kind) {
                  case ExprKindTag.Spread:
                    if (e.jsxContainerSpan() !== null) {
                      child2 = { kind: ChildKind.Spread };
                      break matched2;
                    }
                    break;
                }
                if (e.jsxContainerSpan() !== null) {
                  child2 = { kind: ChildKind.ExpressionContainer, value: e };
                  break matched2;
                }
                switch (kind.kind) {
                  case ExprKindTag.Jsx: {
                    const jsx = kind.value;
                    if (jsx.isFragment()) {
                      child2 = { kind: ChildKind.Fragment, value: jsx };
                      break matched2;
                    }
                    const jsx2 = kind.value;
                    child2 = { kind: ChildKind.Element, value: jsx2 };
                    break matched2;
                  }
                }
                child2 = { kind: ChildKind.Text, value: e.text() };
              }
            }
            if (this.searchForNestedControl(cx.base.file, child2, 1)) {
              found = true;
              break;
            }
          }
          holds = found;
        }
        isAssociated = holds;
        break;
      }
      default: {
        const attributes = getAttributeNamesFromSettings(cx.base.file, "for");
        let htmlForAttribute: Prop | null;
        if (attributes !== null) {
          let found: Prop | null = null;
          for (const attribute of attributes) {
            const f = (it: Json): string | null => {
              const str = jsonAsStr(it);
              if (str === null) return null;
              return isUtf8(str) ? latin1(str) : null;
            };
            const targetProp = f(attribute);
            if (targetProp === null) continue;
            const jsxProp = hasJsxProp(element, targetProp);
            if (jsxProp !== null) {
              found = jsxProp;
              break;
            }
          }
          htmlForAttribute = found;
        } else {
          htmlForAttribute = hasJsxProp(element, "htmlFor");
        }
        let holds: boolean = htmlForAttribute !== null && hasAttributeValue(htmlForAttribute, false);
        if (!holds) {
          const iterator = pinned(element.childrenWithWhitespace());
          let found: boolean = false;
          for (let child = iterator.next(); child !== null; child = iterator.next()) {
            let child2: Child;
            if (child.kind === JsxChildKind.Whitespace) {
              const span = child.value;
              child2 = { kind: ChildKind.Text, value: slice(cx.base.file, span) };
            } else {
              const e = child.value;
              const kind = e.kind();
              matched2: {
                switch (kind.kind) {
                  case ExprKindTag.Spread:
                    if (e.jsxContainerSpan() !== null) {
                      child2 = { kind: ChildKind.Spread };
                      break matched2;
                    }
                    break;
                }
                if (e.jsxContainerSpan() !== null) {
                  child2 = { kind: ChildKind.ExpressionContainer, value: e };
                  break matched2;
                }
                switch (kind.kind) {
                  case ExprKindTag.Jsx: {
                    const jsx = kind.value;
                    if (jsx.isFragment()) {
                      child2 = { kind: ChildKind.Fragment, value: jsx };
                      break matched2;
                    }
                    const jsx2 = kind.value;
                    child2 = { kind: ChildKind.Element, value: jsx2 };
                    break matched2;
                  }
                }
                child2 = { kind: ChildKind.Text, value: e.text() };
              }
            }
            if (this.searchForNestedControl(cx.base.file, child2, 1)) {
              found = true;
              break;
            }
          }
          holds = found;
        }
        isAssociated = holds;
        break;
      }
    }
    if (!isAssociated) cx.report(element.openingSpan(), LABEL_HAS_ASSOCIATED_CONTROL).drop();
  }

  isMatchControlComponents(name: Bytes): boolean {
    const holds =
      isText(name, "input") ||
      isText(name, "meter") ||
      isText(name, "output") ||
      isText(name, "progress") ||
      isText(name, "select") ||
      isText(name, "textarea") ||
      this.controlComponents.all().some(x => globMatch(bytesNear(x), name));
    return holds;
  }

  isLabelAttribute(name: Bytes): boolean {
    "use inline";
    return this.labelAttributes.all().some(x => isText(name, x));
  }

  hasLabellingProp(element: Jsx): boolean {
    // A spread may contain one.
    const found = element.attrs().some(Prop, attribute => {
      const name = getJsxAttributeName(attribute);
      return name !== null ? this.isLabelAttribute(name) && hasAttributeValue(attribute, true) : true;
    });
    return found;
  }

  hasAccessibleLabel(file: File, root: Jsx): boolean {
    if (this.hasLabellingProp(root)) return true;
    const search = new LabelSearch(
      this.depth,
      element => this.hasLabellingProp(element),
      name => this.isMatchControlComponents(name),
    );
    const iterator = pinned(root.childrenWithWhitespace());
    let found: boolean = false;
    for (let child = iterator.next(); child !== null; child = iterator.next()) {
      let node: Child;
      if (child.kind === JsxChildKind.Whitespace) {
        const span = child.value;
        node = { kind: ChildKind.Text, value: slice(file, span) };
      } else {
        const e = child.value;
        const kind = e.kind();
        matched: {
          switch (kind.kind) {
            case ExprKindTag.Spread:
              if (e.jsxContainerSpan() !== null) {
                node = { kind: ChildKind.Spread };
                break matched;
              }
              break;
          }
          if (e.jsxContainerSpan() !== null) {
            node = { kind: ChildKind.ExpressionContainer, value: e };
            break matched;
          }
          switch (kind.kind) {
            case ExprKindTag.Jsx: {
              const jsx = kind.value;
              if (jsx.isFragment()) {
                node = { kind: ChildKind.Fragment, value: jsx };
                break matched;
              }
              const jsx2 = kind.value;
              node = { kind: ChildKind.Element, value: jsx2 };
              break matched;
            }
          }
          node = { kind: ChildKind.Text, value: e.text() };
        }
      }
      if (searchForAccessibleLabel(file, node, 1, search)) {
        found = true;
        break;
      }
    }
    return found;
  }

  searchForNestedControl(file: File, node: Child, depth: u8): boolean {
    if (depth > this.depth) return false;
    let parent: Jsx;
    switch (node.kind) {
      case ChildKind.ExpressionContainer:
        return true;
      case ChildKind.Text:
      case ChildKind.Spread:
        return false;
      case ChildKind.Element: {
        const element = node.value;
        if (this.isMatchControlComponents(cowDeref_U8s(getElementType(file, element)))) return true;
        parent = node.value;
        break;
      }
      case ChildKind.Fragment:
        parent = node.value;
        break;
    }
    const iterator = pinned(parent.childrenWithWhitespace());
    let found: boolean = false;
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
      if (this.searchForNestedControl(file, child2, (depth + 1) & 255)) {
        found = true;
        break;
      }
    }
    return found;
  }

  start(given: File): true | null {
    return true;
  }
}

const enum Assert {
  HtmlFor,
  Nesting,
  Both,
  Either,
}

const LABEL_HAS_ASSOCIATED_CONTROL: Message = Message.new("", "A form label must be associated with a control.");
const LABEL_HAS_ASSOCIATED_CONTROL_NO_LABEL: Message = Message.new("", "A form label must have accessible text.");

/**
 * True if an attribute's value may be non-empty, meaning it isn't known to be falsy as `jsx-ast-utils` evaluates it.
 * An attribute without a value counts. `trimStrings`: a whitespace-only string counts as empty.
 */
function hasAttributeValue(attribute: Prop, trimStrings: boolean): boolean {
  const value = getPropValue(attribute);
  if (value !== null && value.kind === AttributeValueKind.StringLiteral) {
    const literal = value.value;
    return valueHasValue(valueFromLiteral(literal.value), trimStrings);
  }
  if (value !== null && value.kind === AttributeValueKind.ExpressionContainer) {
    const expression = attributeValueAsExpression(value);
    const jsxA11yLabelHasAssociatedControlValue = expression !== null ? getAttributeExpressionValue(expression) : null;
    return jsxA11yLabelHasAssociatedControlValue === null || valueHasValue(jsxA11yLabelHasAssociatedControlValue, trimStrings);
  }
  return true;
}

/** A primitive value, as `jsx-ast-utils` extracts it. */
const enum ValueKind {
  String,
  Number,
  /** True if it's nonzero. */
  BigInt,
}
type JsxA11yLabelHasAssociatedControlValue =
  | { readonly kind: ValueKind.String; readonly value: Bytes }
  | { readonly kind: ValueKind.Number; readonly value: number }
  | { readonly kind: ValueKind.BigInt; readonly value: boolean };

function valueFromLiteral(text: Bytes): JsxA11yLabelHasAssociatedControlValue {
  "use inline";
  if (eqIgnoreAsciiCase(text, letters("false"))) return { kind: ValueKind.Number, value: 0 };
  if (eqIgnoreAsciiCase(text, letters("true"))) return { kind: ValueKind.Number, value: 1 };
  return { kind: ValueKind.String, value: text };
}

function valueHasValue(self: JsxA11yLabelHasAssociatedControlValue, trimStrings: boolean): boolean {
  switch (self.kind) {
    case ValueKind.String: {
      const text = self.value;
      if (trimStrings) return !isAllJsWhitespace(text);
      const text2 = self.value;
      return text2.length !== 0;
    }
    case ValueKind.Number: {
      const value = self.value;
      return value !== 0 && rawEquals(value, value);
    }
    case ValueKind.BigInt:
      return self.value;
  }
}

function valueToNumber(self: JsxA11yLabelHasAssociatedControlValue): number | null {
  "use inline";
  switch (self.kind) {
    case ValueKind.String: {
      const text = self.value;
      return jsStringToNumber(text);
    }
    case ValueKind.Number:
      return self.value;
    case ValueKind.BigInt:
      return null;
  }
}

function getAttributeExpressionValue(expression: Expr): JsxA11yLabelHasAssociatedControlValue | null {
  // The `-`, `+`, `!` and `~` in front of it, outermost first.
  const operators = pinned(new Vec<UnOp>(64));
  let at = getInnerExpression(expression);
  for (;;) {
    const kind = at.kind();
    if (!(
      kind.kind === ExprKindTag.Unary &&
      (kind.op === UnOp.Minus || kind.op === UnOp.Plus || kind.op === UnOp.Not || kind.op === UnOp.BitNot)
    ))
      break;
    const op = kind.op;
    const operand = kind.operand;
    operators.push(op);
    at = getInnerExpression(operand);
  }
  const kind = at.kind();
  let value: JsxA11yLabelHasAssociatedControlValue;
  matched: {
    switch (kind.kind) {
      case ExprKindTag.String: {
        const literal = kind.value;
        value = valueFromLiteral(literal.bytes());
        break matched;
      }
      case ExprKindTag.Template: {
        const template = kind.value;
        if (template.getExprs().isEmpty(Expr)) {
          // As written, with its escapes.
          value = { kind: ValueKind.String, value: template.raw(0) };
          break matched;
        }
        break;
      }
      case ExprKindTag.Null:
      case ExprKindTag.False:
        value = { kind: ValueKind.Number, value: 0 };
        break matched;
      case ExprKindTag.True:
        value = { kind: ValueKind.Number, value: 1 };
        break matched;
      case ExprKindTag.Number: {
        const literal = kind.value;
        value = { kind: ValueKind.Number, value: literal };
        break matched;
      }
      case ExprKindTag.BigInt:
        value = { kind: ValueKind.BigInt, value: !isZeroBigint(at.text()) };
        break matched;
      case ExprKindTag.Ident: {
        const name = kind.value;
        const name2 = name.bytes();
        if (isText(name2, "undefined")) {
          // `jsx-ast-utils` evaluates an unknown identifier to its name.
          value = { kind: ValueKind.Number, value: floatOf(0x7ff8000000000000n) };
        } else if (isText(name2, "Infinity")) {
          value = { kind: ValueKind.Number, value: floatOf(0x7ff0000000000000n) };
        } else {
          value = { kind: ValueKind.String, value: name2 };
        }
        break matched;
      }
      case ExprKindTag.Unary:
        if (kind.op === UnOp.Void || kind.op === UnOp.Typeof) {
          value = { kind: ValueKind.Number, value: floatOf(0x7ff8000000000000n) };
          break matched;
        }
        if (kind.op === UnOp.Delete) {
          value = { kind: ValueKind.Number, value: 1 };
          break matched;
        }
        break;
    }
    return null;
  }
  let jsxA11yLabelHasAssociatedControlValue = value;
  const all = operators.all();
  for (let i = all.length - 1; i >= 0; i--) {
    const op = all[i];
    let value: JsxA11yLabelHasAssociatedControlValue;
    if (op === UnOp.Minus && jsxA11yLabelHasAssociatedControlValue.kind === ValueKind.BigInt) {
      value = jsxA11yLabelHasAssociatedControlValue;
    } else if (op === UnOp.Minus) {
      const number2 = valueToNumber(jsxA11yLabelHasAssociatedControlValue);
      if (number2 === null) return null;
      value = { kind: ValueKind.Number, value: -number2 };
    } else if (op === UnOp.Plus) {
      const number2 = valueToNumber(jsxA11yLabelHasAssociatedControlValue);
      if (number2 === null) return null;
      value = { kind: ValueKind.Number, value: number2 };
    } else if (op === UnOp.Not) {
      value = { kind: ValueKind.Number, value: bitOf(!valueHasValue(jsxA11yLabelHasAssociatedControlValue, false)) };
    } else {
      const number2 = valueToNumber(jsxA11yLabelHasAssociatedControlValue);
      if (number2 === null) return null;
      value = { kind: ValueKind.Number, value: ~toInt32(number2) };
    }
    jsxA11yLabelHasAssociatedControlValue = value as JsxA11yLabelHasAssociatedControlValue;
  }
  return jsxA11yLabelHasAssociatedControlValue;
}
