"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { type Expr, ExprKindTag, type Jsx } from "../../ast/expr.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { fixerRemove } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { getInnerExpression } from "../../oxlint/ast-util.ts";
import { containsName } from "../../oxlint/text.ts";
import { HTML_TAG } from "../a11y.ts";
import {
  type AttributeValue,
  AttributeValueKind,
  asJsxElement,
  attributeValueAsExpression,
  getElementType,
  getPropValue,
  getStringLiteralPropValue,
  hasJsxProp,
  hasJsxPropIgnoreCase,
} from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

const AUTO_FOCUS_BIT: u32 = bitOfName("autoFocus");

/** Enforce that `autoFocus` prop is not used on elements. */
export class NoAutofocus implements Value {
  constructor(readonly ignoreNonDom: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "no-autofocus", Kind.Problem).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): NoAutofocus {
    "use inline";
    return new NoAutofocus(objectBoolOr(optionsObject(options, 0), "ignoreNonDOM", false));
  }

  start(file: File): Pinned<AncestorMemo<true>> | null {
    return mentionsBit(file, AUTO_FOCUS_BIT) ? AncestorMemo.default<true>() : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoAutofocus, Pinned<AncestorMemo<true>>>>): void {
    const jsxEl = asJsxElement(e);
    if (jsxEl === null) return;
    const attr = hasJsxProp(jsxEl, "autoFocus");
    if (attr === null) return;
    const propValue = getPropValue(attr);
    if (
      (propValue !== null && isFalseAttributeValue(propValue)) ||
      (this.ignoreNonDom && !containsName(HTML_TAG, cowDeref_U8s(getElementType(cx.base.file, jsxEl))))
    )
      return;
    const file = cx.base.file;
    const decide = (given: Node, parent: Node): true | null => {
      const parentExpr = nodeAsExpr(parent);
      const opening = parentExpr !== null ? asJsxElement(parentExpr) : null;
      const jsx = opening !== null && isDialogOrPopover(file, opening) ? opening : null;
      return jsx !== null || null;
    };
    if (cx.state.find({ kind: NodeKind.Expr, value: e }, decide) === null) {
      cx.report(attr, NO_AUTOFOCUS)
        .suggest(REMOVE, fixer => pinned(fixerRemove(fixer, attr)))
        .drop();
    }
  }
}

const NO_AUTOFOCUS: Message = Message.new(
  "",
  "The `autoFocus` attribute is found here, which can cause usability issues for sighted and non-sighted users.",
);

const REMOVE: Message = Message.new("", "Remove the `autoFocus` attribute.");

function isDialogOrPopover(file: File, opening: Jsx): boolean {
  if (isText(cowDeref_U8s(getElementType(file, opening)), "dialog") || hasJsxPropIgnoreCase(opening, "popover") !== null) return true;
  const item2 = hasJsxPropIgnoreCase(opening, "role");
  const bytes = item2 !== null ? getStringLiteralPropValue(item2) : null;
  return bytes !== null && isText(bytes, "dialog");
}

/** `"false"`, `{false}`, `{"false"}`, `` {`false`} `` */
function isFalseAttributeValue(value: AttributeValue): boolean {
  if (value.kind === AttributeValueKind.StringLiteral) {
    const literal = value.value;
    return isText(literal.value, "false");
  }
  const expression = attributeValueAsExpression(value);
  if (expression === null) return false;
  const kind = getInnerExpression(expression).kind();
  switch (kind.kind) {
    case ExprKindTag.False:
      return true;
    case ExprKindTag.String:
      return kind.value.is("false");
    case ExprKindTag.Template: {
      const template = kind.value;
      return template.asStatic()?.is("false") === true;
    }
    default:
      return false;
  }
}
