"use on demand";
"use among threads";
import { NOTHING } from "../../../../rust/bytes.ts";
import { Vec, mappedList, vecOf } from "../../../../rust/vec.ts";
import { Prop } from "../../ast/decl.ts";
import type { Expr, Jsx } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { objectHas, objectStrings, optionsObject } from "../../options.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { containsName } from "../../oxlint/text.ts";
import { HTML_TAG } from "../a11y.ts";
import { AttributeValueKind, asJsxElement, getElementType, getJsxAttributeName, getPropValue, hasJsxProp } from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce `onMouseOver`/`onMouseOut` are accompanied by `onFocus`/`onBlur`. */
export class MouseEventsHaveKeyEvents implements Value {
  constructor(
    readonly hoverInHandlers: Pinned<Vec<string>>,
    readonly hoverOutHandlers: Pinned<Vec<string>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "mouse-events-have-key-events", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): MouseEventsHaveKeyEvents {
    const config = optionsObject(options, 0);
    const key = "hoverInHandlers";
    const default_ = "onMouseOver";
    const hoverInHandlers: Pinned<Vec<string>> = objectHas(config, key)
      ? mappedList<string, string>(objectStrings(config, key).all(), item => item)
      : vecOf<string>([default_]);
    const key2 = "hoverOutHandlers";
    const default2 = "onMouseOut";
    const hoverOutHandlers: Pinned<Vec<string>> = objectHas(config, key2)
      ? mappedList<string, string>(objectStrings(config, key2).all(), item => item)
      : vecOf<string>([default2]);
    return new MouseEventsHaveKeyEvents(hoverInHandlers, hoverOutHandlers);
  }

  onExpr(e: Expr, cx: Pinned<Cx<MouseEventsHaveKeyEvents>>): void {
    const jsxOpeningEl = asJsxElement(e);
    if (jsxOpeningEl === null) return;
    if (jsxOpeningEl.attrs().isEmpty(Prop) || !containsName(HTML_TAG, cowDeref_U8s(getElementType(cx.base.file, jsxOpeningEl)))) return;
    jsxA11yMouseEventsHaveKeyEventsCheck(jsxOpeningEl, this.hoverInHandlers.all(), "onFocus", MISS_ON_FOCUS, cx);
    jsxA11yMouseEventsHaveKeyEventsCheck(jsxOpeningEl, this.hoverOutHandlers.all(), "onBlur", MISS_ON_BLUR, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const MISS_ON_FOCUS: Message = Message.new("", "`{{attr_name}}` must be accompanied by `onFocus` for accessibility.");
const MISS_ON_BLUR: Message = Message.new("", "`{{attr_name}}` must be accompanied by `onBlur` for accessibility.");

/** True if it has a value other than `undefined` or `null`. */
function hasHandlerValue(attribute: Prop): boolean {
  const propValue = getPropValue(attribute);
  if (propValue !== null && propValue.kind === AttributeValueKind.ExpressionContainer) {
    const e = propValue.value;
    if (!e.isMissing()) {
      const expression = getInnerExpression(e);
      return !expression.isIdent("undefined") && expression.tag() !== ExprTag.Null;
    }
  }
  if (propValue !== null) return true;
  return false;
}

/** Reports if the first of `handlers` that the element has with a value lacks its `companion`. */
function jsxA11yMouseEventsHaveKeyEventsCheck(
  jsxOpeningEl: Jsx,
  handlers: Lasting<string[]>,
  companion: string,
  message: Message,
  cx: Pinned<Cx<MouseEventsHaveKeyEvents>>,
): void {
  let jsxAttr: Prop | null = null;
  for (const handler of handlers) {
    const attribute = hasJsxProp(jsxOpeningEl, handler);
    if (attribute !== null && hasHandlerValue(attribute)) {
      jsxAttr = attribute;
      break;
    }
  }
  if (jsxAttr === null) return;
  const attribute = hasJsxProp(jsxOpeningEl, companion);
  if (!(attribute !== null && hasHandlerValue(attribute))) {
    cx.report(jsxAttr, message)
      .data("attr_name", getJsxAttributeName(jsxAttr) ?? NOTHING)
      .drop();
  }
}
