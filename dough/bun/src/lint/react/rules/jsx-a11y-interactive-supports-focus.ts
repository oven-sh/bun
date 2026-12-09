"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../../rust/vec.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { fixerInsertAfter } from "../../fix.ts";
import { objectHas, objectStrings, optionsObject } from "../../options.ts";
import { containsName } from "../../oxlint/text.ts";
import {
  HTML_TAG,
  MOUSE_AND_KEYBOARD_EVENT_HANDLERS,
  isDisabledElement,
  isHiddenFromScreenReader,
  isInteractiveElement,
  isInteractiveRole,
  isNonInteractiveElement,
  isNonInteractiveRole,
  isPresentationRole,
} from "../a11y.ts";
import { asJsxElement, getElementType, getStringLiteralPropValue, hasJsxProp, hasJsxPropIgnoreCase } from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce that elements with interactive roles and interaction handlers (mouse or key press) must be focusable. */
export class InteractiveSupportsFocus implements Value {
  constructor(readonly tabbable: Pinned<Vec<string>>) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "interactive-supports-focus", Kind.Problem).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): InteractiveSupportsFocus {
    const config = optionsObject(options, 0);
    const configHas = objectHas(config, "tabbable");
    const tabbable = configHas
      ? pinned(objectStrings(config, "tabbable"))
      : pinned(vecOf(["button", "checkbox", "link", "searchbox", "spinbutton", "switch", "textbox"]));
    return new InteractiveSupportsFocus(mappedList<string, string>(tabbable.all(), item => item));
  }

  onExpr(e: Expr, cx: Pinned<Cx<InteractiveSupportsFocus>>): void {
    const jsxEl = asJsxElement(e);
    if (jsxEl === null) return;
    const item2 = hasJsxPropIgnoreCase(jsxEl, "role");
    const role = item2 !== null ? getStringLiteralPropValue(item2) : null;
    if (role === null) return;
    if (
      !isInteractiveRole(role) ||
      isNonInteractiveRole(role) ||
      !MOUSE_AND_KEYBOARD_EVENT_HANDLERS.some(x => hasJsxProp(jsxEl, x) !== null) ||
      isDisabledElement(jsxEl) ||
      isHiddenFromScreenReader(cx.base.file, jsxEl) ||
      isPresentationRole(jsxEl) ||
      hasJsxPropIgnoreCase(jsxEl, "tabIndex") !== null
    )
      return;
    const elementType = getElementType(cx.base.file, jsxEl);
    if (
      !containsName(HTML_TAG, cowDeref_U8s(elementType)) ||
      isInteractiveElement(cowDeref_U8s(elementType), jsxEl) ||
      isNonInteractiveElement(cowDeref_U8s(elementType), jsxEl)
    )
      return;
    const name = jsxEl.tag();
    if (name === null) return;
    if (this.tabbable.all().some(x => isText(role, x))) {
      const gone = pinned(
        cx
          .report(jsxEl.openingSpan(), MUST_BE_TABBABLE)
          .data("role", role)
          .suggest(ADD_TAB_INDEX, fixer => pinned(fixerInsertAfter(fixer, name, " tabIndex={0}"))),
      );
      gone.drop();
      return;
    }
    const gone = pinned(
      cx
        .report(jsxEl.openingSpan(), MUST_BE_FOCUSABLE)
        .data("role", role)
        .suggest(ADD_EITHER_TAB_INDEX, fixer => pinned(fixerInsertAfter(fixer, name, " tabIndex={0}")))
        .suggest(ADD_EITHER_TAB_INDEX, fixer => pinned(fixerInsertAfter(fixer, name, " tabIndex={-1}"))),
    );
    gone.drop();
  }

  start(given: File): true | null {
    return true;
  }
}

const MUST_BE_TABBABLE: Message = Message.new("", "Elements with the '{{role}}' interactive role must be tabbable.");
const MUST_BE_FOCUSABLE: Message = Message.new("", "Elements with the '{{role}}' interactive role must be focusable.");
const ADD_TAB_INDEX: Message = Message.new("", "Add `tabIndex={0}` to make the element reachable via sequential keyboard navigation.");
const ADD_EITHER_TAB_INDEX: Message = Message.new("", "Add `tabIndex={0}` or `tabIndex={-1}` to make the element focusable.");
