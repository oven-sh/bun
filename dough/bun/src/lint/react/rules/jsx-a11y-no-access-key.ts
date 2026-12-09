"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { fixerRemove } from "../../fix.ts";
import {
  AttributeValueKind,
  asJsxElement,
  attributeValueAsExpression,
  getPropValue,
  hasJsxPropIgnoreCase,
  jsxIsUndefined,
} from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/**
 * Enforces that the `accessKey` prop is not used on any element to avoid complications with keyboard commands used by a screen
 * reader.
 */
export class NoAccessKey implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "no-access-key", Kind.Problem).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): NoAccessKey {
    return new NoAccessKey();
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoAccessKey>>): void {
    const node = asJsxElement(e);
    const attr = node !== null ? hasJsxPropIgnoreCase(node, "accessKey") : null;
    if (attr === null) return;
    const value = getPropValue(attr);
    let isSet: boolean;
    if (value !== null && value.kind === AttributeValueKind.StringLiteral) {
      isSet = true;
    } else if (value !== null) {
      const expression = attributeValueAsExpression(value);
      isSet = expression !== null && !jsxIsUndefined(expression);
    } else {
      isSet = false;
    }
    if (isSet) {
      cx.report(attr, NO_ACCESS_KEY)
        .suggest(REMOVE, fixer => pinned(fixerRemove(fixer, attr)))
        .drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_ACCESS_KEY: Message = Message.new("", "No access key attribute allowed.");

const REMOVE: Message = Message.new(
  "",
  "Remove the `accessKey` attribute. Inconsistencies between keyboard shortcuts and keyboard commands used by screen readers and keyboard-only users create accessibility complications.",
);
