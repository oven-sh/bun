"use on demand";
"use among threads";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { isSomeAnd } from "../../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import type { Prop } from "../../ast/decl.ts";
import type { Expr, Jsx } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { objectGet, objectStrings, optionsObject } from "../../options.ts";
import { isNullLiteral, objectHasAccessibleChild } from "../a11y.ts";
import {
  AttributeValueKind,
  asJsxElement,
  getElementType,
  getPropValue,
  getStringLiteralPropValue,
  hasJsxPropIgnoreCase,
  jsxIsUndefined,
} from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag, UnOp } from "../../../sema/hir.ts";
import { type Json, jsonAsArray, jsonAsStr } from "../../../sema/json.ts";

/** Enforce that all elements that require alternative text have meaningful information to relay back to the end user. */
export class AltText implements Value {
  constructor(
    /** For each kind of element, the components that are checked like it. `null` means that kind isn't checked. */
    readonly img: Pinned<Vec<string>> | null,
    readonly object: Pinned<Vec<string>> | null,
    readonly area: Pinned<Vec<string>> | null,
    readonly inputTypeImage: Pinned<Vec<string>> | null,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "alt-text", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): AltText {
    const config = optionsObject(options, 0);
    const json = objectGet(config, "elements");
    const elements = json !== null ? jsonAsArray(json) : null;
    const field = "img";
    let img: Pinned<Vec<string>> | null;
    if (
      elements === null ||
      elements.some(x => {
        const str = jsonAsStr(x);
        return str !== null && isText(str, field);
      })
    ) {
      img = mappedList<string, string>(objectStrings(config, field).all(), item => item);
    } else {
      img = null;
    }
    const field2 = "object";
    let x: Pinned<Vec<string>> | null;
    if (
      elements === null ||
      elements.some(x => {
        const str = jsonAsStr(x);
        return str !== null && isText(str, field2);
      })
    ) {
      x = mappedList<string, string>(objectStrings(config, field2).all(), item => item);
    } else {
      x = null;
    }
    const field3 = "area";
    let area: Pinned<Vec<string>> | null;
    if (
      elements === null ||
      elements.some(x => {
        const str = jsonAsStr(x);
        return str !== null && isText(str, field3);
      })
    ) {
      area = mappedList<string, string>(objectStrings(config, field3).all(), item => item);
    } else {
      area = null;
    }
    const field4 = 'input[type="image"]';
    let inputTypeImage: Pinned<Vec<string>> | null;
    if (
      elements === null ||
      elements.some(x => {
        const str = jsonAsStr(x);
        return str !== null && isText(str, field4);
      })
    ) {
      inputTypeImage = mappedList<string, string>(objectStrings(config, field4).all(), item => item);
    } else {
      inputTypeImage = null;
    }
    return new AltText(img, /* object */ x, area, inputTypeImage);
  }

  onExpr(e: Expr, cx: Pinned<Cx<AltText>>): void {
    const jsxEl = asJsxElement(e);
    if (jsxEl === null) return;
    const name = getElementType(cx.base.file, jsxEl);
    // The three kinds that share a message differ only in the help text.
    let message: Message | null;
    const customTags = this.img;
    let help: string;
    let holds: boolean;
    if (customTags !== null) {
      let text = isText(cowDeref_U8s(name), "img");
      if (!text) {
        const customTags2 = customTags.all();
        text = customTags2.some(x => isText(cowDeref_U8s(name), x));
      }
      holds = text;
    } else {
      holds = false;
    }
    if (holds) {
      message = imgRule(jsxEl);
      help = "";
    } else {
      const customTags = this.object;
      let holds: boolean;
      if (customTags !== null) {
        let text = isText(cowDeref_U8s(name), "object");
        if (!text) {
          const customTags2 = customTags.all();
          text = customTags2.some(x => isText(cowDeref_U8s(name), x));
        }
        holds = text;
      } else {
        holds = false;
      }
      if (holds) {
        message = objectRule(cx.base.file, jsxEl);
        help = OBJECT_HELP;
      } else {
        const customTags = this.area;
        let holds: boolean;
        if (customTags !== null) {
          let text = isText(cowDeref_U8s(name), "area");
          if (!text) {
            const customTags2 = customTags.all();
            text = customTags2.some(x => isText(cowDeref_U8s(name), x));
          }
          holds = text;
        } else {
          holds = false;
        }
        if (holds) {
          message = areaRule(jsxEl);
          help = AREA_HELP;
        } else {
          const inputTypeImage = this.inputTypeImage;
          let holds: boolean;
          if (inputTypeImage !== null) {
            let isInput = isInputWithTypeImage(cowDeref_U8s(name), jsxEl);
            if (!isInput) {
              const customTags = inputTypeImage.all();
              isInput = customTags.some(x => isText(cowDeref_U8s(name), x));
            }
            holds = isInput;
          } else {
            holds = false;
          }
          if (holds) {
            message = areaRule(jsxEl);
            help = INPUT_TYPE_IMAGE_HELP;
          } else {
            message = null;
            help = "";
          }
        }
      }
    }
    if (message !== null) {
      const report = pinned(cx.report(jsxEl.openingSpan(), message));
      let reportLives = true;
      try {
        if (help !== "") {
          reportLives = false;
          report.helpString(help).drop();
          return;
        }
        return;
      } finally {
        if (reportLives) report.drop();
      }
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const MISSING_ALT_PROP: Message = Message.new("", "Missing `alt` attribute.");
const MISSING_ALT_VALUE: Message = Message.new("", "Invalid `alt` value.");
const ARIA_LABEL_VALUE: Message = Message.new("", "Missing value for `aria-label` attribute.");
const ARIA_LABELLED_BY_VALUE: Message = Message.new("", "Missing value for `aria-labelledby` attribute.");
const PREFER_ALT: Message = Message.new("", "ARIA used where native HTML could suffice.");

/** For `object`, `area` and `input[type="image"]`. */
const MISSING_ALTERNATIVE_TEXT: Message = Message.new("", "Missing alternative text.");

const OBJECT_HELP: string =
  "Embedded <object> elements must have a text alternative through the `alt`, `aria-label`, or `aria-labelledby` prop.";

const AREA_HELP: string =
  "Each area of an image map must have a text alternative through the `alt`, `aria-label`, or `aria-labelledby` prop.";

const INPUT_TYPE_IMAGE_HELP: string =
  '<input> elements with type="image" must have a text alternative through the `alt`, `aria-label`, or `aria-labelledby` prop.';

function isInputWithTypeImage(name: Bytes, jsxEl: Jsx): boolean {
  if (!eqIgnoreAsciiCase(name, letters("input"))) return false;
  const item2 = hasJsxPropIgnoreCase(jsxEl, "type");
  const bytes = item2 !== null ? getStringLiteralPropValue(item2) : null;
  return bytes !== null && isText(bytes, "image");
}

function isValidAltProp(prop: Prop): boolean {
  const propValue = getPropValue(prop);
  if (propValue === null) return false;
  if (propValue !== null && propValue.kind === AttributeValueKind.ExpressionContainer) {
    const e = propValue.value;
    return !isNullLiteral(e) && !jsxIsUndefined(e) && (e.unaryOp() !== UnOp.Void || e.isParenthesized());
  }
  return true;
}

function isPresentationRole(prop: Prop): boolean {
  "use inline";
  const stringLiteralPropValue = getStringLiteralPropValue(prop);
  if (stringLiteralPropValue !== null && (isText(stringLiteralPropValue, "presentation") || isText(stringLiteralPropValue, "none")))
    return true;
  return false;
}

function ariaLabelHasValue(prop: Prop): boolean {
  const propValue = getPropValue(prop);
  if (propValue === null) return false;
  if (propValue !== null && propValue.kind === AttributeValueKind.StringLiteral) {
    const literal = propValue.value;
    return literal.value.length !== 0;
  }
  if (propValue !== null && propValue.kind === AttributeValueKind.ExpressionContainer) return !jsxIsUndefined(propValue.value);
  return true;
}

function hasLabel(node: Jsx): boolean {
  const item2 = hasJsxPropIgnoreCase(node, "aria-label");
  if (item2 !== null && ariaLabelHasValue(item2)) return true;
  const jsxPropIgnoreCase = hasJsxPropIgnoreCase(node, "aria-labelledby");
  return jsxPropIgnoreCase !== null && ariaLabelHasValue(jsxPropIgnoreCase);
}

function imgRule(node: Jsx): Message | null {
  const altProp = hasJsxPropIgnoreCase(node, "alt");
  if (altProp !== null) return !isValidAltProp(altProp) ? MISSING_ALT_VALUE : null;
  const item2 = hasJsxPropIgnoreCase(node, "role");
  if (item2 !== null && isPresentationRole(item2)) return PREFER_ALT;
  const ariaLabelProp = hasJsxPropIgnoreCase(node, "aria-label");
  if (ariaLabelProp !== null) return !ariaLabelHasValue(ariaLabelProp) ? ARIA_LABEL_VALUE : null;
  const ariaLabelledbyProp = hasJsxPropIgnoreCase(node, "aria-labelledby");
  if (ariaLabelledbyProp !== null) return !ariaLabelHasValue(ariaLabelledbyProp) ? ARIA_LABELLED_BY_VALUE : null;
  return MISSING_ALT_PROP;
}

function objectRule(file: File, node: Jsx): Message | null {
  const item2 = hasJsxPropIgnoreCase(node, "title");
  const title = item2 !== null ? getStringLiteralPropValue(item2) : null;
  const hasTextAlternative = hasLabel(node) || (title !== null && title.length !== 0) || objectHasAccessibleChild(file, node);
  return !hasTextAlternative ? MISSING_ALTERNATIVE_TEXT : null;
}

/** Also for `input[type="image"]`. */
function areaRule(node: Jsx): Message | null {
  "use inline";
  const hasTextAlternative =
    hasLabel(node) || isSomeAnd(hasJsxPropIgnoreCase(node, "alt"), hasJsxPropIgnoreCase2 => isValidAltProp(hasJsxPropIgnoreCase2));
  return !hasTextAlternative ? MISSING_ALTERNATIVE_TEXT : null;
}
