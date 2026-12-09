"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, cut, isText, startsWithText } from "../../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { floatIn } from "../../../../rust/rare.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { latin1, letters, subarray } from "dough";
import { trimUnicodeWhitespaceStart, unicodeWhitespaceLen } from "../../../bun-core/string/immutable/whitespace.ts";
import { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { cowToAsciiLowercase } from "../a11y.ts";
import {
  type AttributeValue,
  AttributeValueKind,
  attributeValueAsExpression,
  getJsxAttributeName,
  getPropValue,
  toBoolean,
} from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { toLowerCase } from "../../utils/text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag, UnOp } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforces that elements do not use invalid ARIA state and property values. */
export class AriaProptypes implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "aria-proptypes", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): AriaProptypes {
    return new AriaProptypes();
  }

  onExpr(e: Expr, cx: Pinned<Cx<AriaProptypes>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    for (const attr of jsx.attrs().each(Prop)) {
      const name = getJsxAttributeName(attr);
      if (name === null) continue;
      if (!(5 <= name.length && eqIgnoreAsciiCase(cut(name, 0, 5), letters("aria-")))) continue;
      const name2 = cowToAsciiLowercase(name);
      const all = cowDeref_U8s(name2);
      const ariaPropType: AriaPropType | null = 5 <= all.length ? getAriaPropType(cut(all, 5)) : null;
      if (ariaPropType === null) continue;
      const value = getPropValue(attr);
      const isValid = value !== null ? isValidValueForAriaPropType(ariaPropType, value) : allowNoneValue(ariaPropType);
      if (!isValid) {
        const gone = pinned(
          cx
            .report(attr, ARIA_PROPTYPES)
            .helpWith(() => help(ariaPropType, cowDeref_U8s(name2)))
            .data("prop_name", name2),
        );
        gone.drop();
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const ARIA_PROPTYPES: Message = Message.new("", "This is not a valid ARIA state and property value for '{{prop_name}}'.");

const enum AriaPropTypeKind {
  Id,
  /** Also covers booleans that can be undefined. */
  Boolean,
  String,
  Tristate,
  /** Also covers integers. */
  Number,
  IdList,
  Token,
  TokenList,
}
type AriaPropType =
  | { readonly kind: AriaPropTypeKind.Id }
  | { readonly kind: AriaPropTypeKind.Boolean }
  | { readonly kind: AriaPropTypeKind.String }
  | { readonly kind: AriaPropTypeKind.Tristate }
  | { readonly kind: AriaPropTypeKind.Number }
  | { readonly kind: AriaPropTypeKind.IdList }
  | { readonly kind: AriaPropTypeKind.Token; readonly value: Lasting<string[]> }
  | { readonly kind: AriaPropTypeKind.TokenList; readonly value: Lasting<string[]> };

function help(ariaPropType: AriaPropType, propName: Bytes): string {
  let validPropMessage: string;
  let tokens: Lasting<string[]>;
  switch (ariaPropType.kind) {
    case AriaPropTypeKind.Boolean:
      validPropMessage = "'true' or 'false'";
      tokens = [];
      break;
    case AriaPropTypeKind.Tristate:
      validPropMessage = "'true', 'false', or 'mixed'";
      tokens = [];
      break;
    case AriaPropTypeKind.String:
      validPropMessage = "a string value";
      tokens = [];
      break;
    case AriaPropTypeKind.Number:
      if (startsWithText(propName, "aria-value")) {
        validPropMessage = "a number value";
        tokens = [];
        break;
      }
      validPropMessage = "an integer value";
      tokens = [];
      break;
    case AriaPropTypeKind.Id:
      validPropMessage = "a single element ID";
      tokens = [];
      break;
    case AriaPropTypeKind.IdList:
      validPropMessage = "a space-separated list of element IDs";
      tokens = [];
      break;
    case AriaPropTypeKind.Token: {
      const ariaPropTypeTokens = ariaPropType.value;
      validPropMessage = "one of the following tokens: ";
      tokens = ariaPropTypeTokens;
      break;
    }
    case AriaPropTypeKind.TokenList: {
      const ariaPropTypeTokens = ariaPropType.value;
      validPropMessage = "a space-separated list of the following tokens: ";
      tokens = ariaPropTypeTokens;
      break;
    }
  }
  return `The valid value for '${asUtf8(propName)}' is: ${validPropMessage}${tokens.join(", ")}.\nYou can find a list of valid ARIA state and property values at https://www.w3.org/TR/wai-aria/#x6-7-definitions-of-states-and-properties-all-aria-attributes`;
}

/** True if the value can be omitted: `<button aria-expanded>`. */
function allowNoneValue(ariaPropType: AriaPropType): boolean {
  let tokens: Lasting<string[]>;
  switch (ariaPropType.kind) {
    case AriaPropTypeKind.Boolean:
    case AriaPropTypeKind.Tristate:
    case AriaPropTypeKind.String:
      return true;
    case AriaPropTypeKind.Token: {
      const ariaPropTypeTokens = ariaPropType.value;
      tokens = ariaPropTypeTokens;
      break;
    }
    case AriaPropTypeKind.TokenList: {
      const ariaPropTypeTokens = ariaPropType.value;
      tokens = ariaPropTypeTokens;
      break;
    }
    default:
      return false;
  }
  return tokens.includes("true");
}

function isValidValueForAriaPropType(ariaPropType: AriaPropType, value: AttributeValue): boolean {
  if (!isTargetLiteralValue(value)) return true;
  // A template with expressions always produces a string.
  switch (ariaPropType.kind) {
    case AriaPropTypeKind.Boolean: {
      const it = parseAriaPropValueAsString(value, true);
      if (it === null) return false;
      const x = cowDeref_U8s(it);
      return isText(x, "true") || isText(x, "false");
    }
    case AriaPropTypeKind.Tristate: {
      const it = parseAriaPropValueAsString(value, true);
      if (it === null) return false;
      const x = cowDeref_U8s(it);
      return isText(x, "true") || isText(x, "false") || isText(x, "mixed");
    }
    case AriaPropTypeKind.String:
    case AriaPropTypeKind.Id: {
      const expression = attributeValueAsExpression(value);
      const it = expression !== null && !expression.isParenthesized() ? expression : null;
      let holds: boolean;
      if (it !== null) {
        const kind = it.kind();
        holds = kind.kind === ExprKindTag.Template && kind.value.asStatic() === null;
      } else {
        holds = false;
      }
      return holds || parseAriaPropValueAsString(value, false) !== null;
    }
    case AriaPropTypeKind.Number: {
      const text = parseAriaPropValueAsString(value, false);
      if (text !== null) {
        const bytes = cowDeref_U8s(text);
        return isUtf8(bytes) && floatIn(latin1(bytes)) !== null;
      }
      const expression = attributeValueAsExpression(value);
      return expression !== null && expression.tag() === ExprTag.Number;
    }
    case AriaPropTypeKind.IdList: {
      const expression = attributeValueAsExpression(value);
      const it = expression !== null && !expression.isParenthesized() ? expression : null;
      if (it !== null) {
        const kind = it.kind();
        if (kind.kind === ExprKindTag.Template && kind.value.asStatic() === null) return true;
      }
      const ariaPropValueAsString = parseAriaPropValueAsString(value, false);
      if (ariaPropValueAsString !== null) {
        let rest = cowDeref_U8s(ariaPropValueAsString);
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
        let rest2 = cowDeref_U8s(ariaPropValueAsString);
        const next2 = (): Bytes | null => {
          rest2 = trimUnicodeWhitespaceStart(rest2);
          const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, rest2.length]);
          const from = ref.value[0];
          const end = ref.value[1];
          let found: usize | null = null;
          for (let item = from; item < end; item++) {
            if (unicodeWhitespaceLen(cut(rest2, item)) > 0) {
              found = item;
              break;
            }
          }
          const len = found ?? rest2.length;
          const word = cut(rest2, 0, len);
          const after = cut(rest2, len);
          rest2 = after;
          return word.length !== 0 ? word : null;
        };
        let found: Bytes | null = null;
        for (let item = next2(); item !== null; item = next2()) {
          found = item;
          break;
        }
        return found !== null;
      }
      return false;
    }
    case AriaPropTypeKind.Token: {
      const validTokens = ariaPropType.value;
      const it = parseAriaPropValueAsString(value, true);
      if (it === null) return false;
      const token = cowDeref_U8s(it);
      return validTokens.some(x => isText(token, x));
    }
    case AriaPropTypeKind.TokenList: {
      const validTokens = ariaPropType.value;
      const it = parseAriaPropValueAsString(value, true);
      if (it === null) return false;
      let rest = cowDeref_U8s(it);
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
      const all = pinned(new Vec<Bytes>());
      for (let item = next(); item !== null; item = next()) all.push(item);
      let tokens = all.all();
      if (tokens.length === 0) return false;
      let found: boolean = true;
      for (;;) {
        const left = tokens;
        if (left.length === 0) break;
        tokens = subarray(left, 1);
        const token = left[0];
        if (!validTokens.some(x => isText(token, x))) {
          found = false;
          break;
        }
      }
      return found;
    }
  }
  unreachable();
}

/** Returns the value lowercased. `booleanAsString`: `{true}` becomes `true`, and so does `{!0}`. */
function parseAriaPropValueAsString(value: AttributeValue, booleanAsString: boolean): Cow<Bytes, Pinned<Buf>> | null {
  if (value.kind === AttributeValueKind.StringLiteral) {
    const literal = value.value;
    return toLowerCase(literal.value);
  }
  const expression = attributeValueAsExpression(value);
  if (!(expression !== null && !expression.isParenthesized())) return null;
  const kind = expression.kind();
  switch (kind.kind) {
    case ExprKindTag.String:
      return toLowerCase(kind.value.bytes());
    case ExprKindTag.Template: {
      const template = kind.value;
      const templateStatic = template.asStatic();
      if (templateStatic === null) return null;
      return toLowerCase(templateStatic.bytes());
    }
    case ExprKindTag.True:
      if (booleanAsString) return { kind: CowKind.Borrowed, value: letters("true") };
      break;
    case ExprKindTag.False:
      if (booleanAsString) return { kind: CowKind.Borrowed, value: letters("false") };
      break;
    case ExprKindTag.Unary:
      if (kind.op === UnOp.Not) {
        const operand = kind.operand;
        if (booleanAsString) {
          const operandBoolean = toBoolean(operand);
          if (operandBoolean === null) return null;
          return { kind: CowKind.Borrowed, value: !operandBoolean ? letters("true") : letters("false") };
        }
      }
      break;
  }
  return null;
}

/** Everything else is skipped, including `{null}`. */
function isTargetLiteralValue(value: AttributeValue): boolean {
  if (value.kind === AttributeValueKind.StringLiteral) return true;
  if (value.kind === AttributeValueKind.ExpressionContainer && !value.value.isParenthesized()) {
    const kind = value.value.kind();
    switch (kind.kind) {
      case ExprKindTag.String:
      case ExprKindTag.True:
      case ExprKindTag.False:
      case ExprKindTag.Number:
      case ExprKindTag.BigInt:
      case ExprKindTag.Template:
        return true;
      case ExprKindTag.Unary:
        if (kind.op === UnOp.Not) return toBoolean(kind.operand) !== null;
        break;
    }
    return false;
  }
  return false;
}

/** `propName`: without the `aria-` prefix. */
function getAriaPropType(propName: Bytes): AriaPropType | null {
  if (isText(propName, "activedescendant") || isText(propName, "details") || isText(propName, "errormessage")) {
    return { kind: AriaPropTypeKind.Id };
  }
  if (
    isText(propName, "atomic") ||
    isText(propName, "busy") ||
    isText(propName, "disabled") ||
    isText(propName, "modal") ||
    isText(propName, "multiline") ||
    isText(propName, "multiselectable") ||
    isText(propName, "readonly") ||
    isText(propName, "required") ||
    isText(propName, "expanded") ||
    isText(propName, "grabbed") ||
    isText(propName, "hidden") ||
    isText(propName, "selected")
  ) {
    return { kind: AriaPropTypeKind.Boolean };
  }
  if (
    isText(propName, "braillelabel") ||
    isText(propName, "brailleroledescription") ||
    isText(propName, "description") ||
    isText(propName, "keyshortcuts") ||
    isText(propName, "label") ||
    isText(propName, "placeholder") ||
    isText(propName, "roledescription") ||
    isText(propName, "valuetext")
  ) {
    return { kind: AriaPropTypeKind.String };
  }
  if (isText(propName, "checked") || isText(propName, "pressed")) return { kind: AriaPropTypeKind.Tristate };
  if (
    isText(propName, "colcount") ||
    isText(propName, "colindex") ||
    isText(propName, "colspan") ||
    isText(propName, "level") ||
    isText(propName, "posinset") ||
    isText(propName, "rowcount") ||
    isText(propName, "rowindex") ||
    isText(propName, "rowspan") ||
    isText(propName, "setsize") ||
    isText(propName, "valuemax") ||
    isText(propName, "valuemin") ||
    isText(propName, "valuenow")
  ) {
    return { kind: AriaPropTypeKind.Number };
  }
  if (
    isText(propName, "controls") ||
    isText(propName, "describedby") ||
    isText(propName, "flowto") ||
    isText(propName, "labelledby") ||
    isText(propName, "owns")
  ) {
    return { kind: AriaPropTypeKind.IdList };
  }
  if (isText(propName, "autocomplete")) return { kind: AriaPropTypeKind.Token, value: ["none", "inline", "list", "both"] };
  if (isText(propName, "current")) {
    return { kind: AriaPropTypeKind.Token, value: ["page", "step", "location", "date", "time", "true", "false"] };
  }
  if (isText(propName, "haspopup")) {
    return { kind: AriaPropTypeKind.Token, value: ["false", "true", "menu", "listbox", "tree", "grid", "dialog"] };
  }
  if (isText(propName, "invalid")) return { kind: AriaPropTypeKind.Token, value: ["grammar", "false", "spelling", "true"] };
  if (isText(propName, "live")) return { kind: AriaPropTypeKind.Token, value: ["assertive", "off", "polite"] };
  if (isText(propName, "orientation")) return { kind: AriaPropTypeKind.Token, value: ["horizontal", "undefined", "vertical"] };
  if (isText(propName, "sort")) return { kind: AriaPropTypeKind.Token, value: ["ascending", "descending", "none", "other"] };
  if (isText(propName, "dropeffect")) {
    return { kind: AriaPropTypeKind.TokenList, value: ["copy", "execute", "link", "move", "none", "popup"] };
  }
  if (isText(propName, "relevant")) return { kind: AriaPropTypeKind.TokenList, value: ["additions", "all", "removals", "text"] };
  return null;
}
