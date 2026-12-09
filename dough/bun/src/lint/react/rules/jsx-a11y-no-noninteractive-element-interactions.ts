"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, cut, isText } from "../../../../rust/bytes.ts";
import { Ref, holdsFor } from "../../../../rust/core.ts";
import { eqIgnoreAsciiCase, numberIsFinite } from "../../../../rust/formatting.ts";
import { Vec, mappedList } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { trimUnicodeWhitespaceStart, unicodeWhitespaceLen } from "../../../bun-core/string/immutable/whitespace.ts";
import { Prop } from "../../ast/decl.ts";
import type { Expr, Jsx } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { objectGet, objectStrings, optionsIsEmpty, optionsObject } from "../../options.ts";
import { containsName } from "../../oxlint/text.ts";
import {
  HTML_TAG,
  MOUSE_AND_KEYBOARD_EVENT_HANDLERS,
  getStaticStringPropValue,
  isAbstractRoleName,
  isHiddenFromScreenReader,
  isInteractiveElement,
  isInteractiveRole,
  isNonInteractiveElement,
  isNonInteractiveRole,
  isNullishValue,
  namesByElementFromOptionExcept,
  namesByElementHas,
  newNamesByElement,
} from "../a11y.ts";
import {
  asJsxElement,
  getElementType,
  getPropValue,
  getStringLiteralPropValue,
  hasJsxProp,
  hasJsxPropIgnoreCase,
  parseJsxValue,
} from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { toLowerCase } from "../../utils/text.ts";
import { type Cow, cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import { type Json, jsonAsArray } from "../../../sema/json.ts";

/**
 * Prevents non-interactive HTML elements and elements with non-interactive ARIA roles from being assigned mouse or keyboard event
 * handlers.
 */
export class NoNoninteractiveElementInteractions implements Value {
  constructor(
    /** `null`: the recommended handlers. */
    readonly handlers: Pinned<Vec<string>> | null,
    readonly handlerExceptions: Pinned<Vec<[string, Pinned<Vec<string>>]>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "no-noninteractive-element-interactions", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): NoNoninteractiveElementInteractions {
    const config = optionsObject(options, 0);
    const all: Lasting<string[]> = ["onKeyUp", "onKeyDown", "onKeyPress"];
    const loadError: Lasting<string[]> = ["onError", "onLoad"];
    const json = objectGet(config, "handlers");
    const jsons = json !== null ? jsonAsArray(json) : null;
    const handlers = jsons !== null ? mappedList<string, string>(objectStrings(config, "handlers").all(), item => item) : null;
    const empty = optionsIsEmpty(options);
    return new NoNoninteractiveElementInteractions(
      handlers,
      empty
        ? newNamesByElement([
            ["alert", all],
            ["body", loadError],
            ["dialog", all],
            ["iframe", loadError],
            ["img", loadError],
          ])
        : namesByElementFromOptionExcept(config, "handlers"),
    );
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoNoninteractiveElementInteractions>>): void {
    const jsxEl = asJsxElement(e);
    if (jsxEl === null) return;
    if (jsxEl.attrs().isEmpty(Prop)) return;
    const elementType = getElementType(cx.base.file, jsxEl);
    if (!containsName(HTML_TAG, cowDeref_U8s(elementType)) || !this.hasInteractiveHandler(jsxEl, cowDeref_U8s(elementType))) return;
    const item2 = hasJsxPropIgnoreCase(jsxEl, "role");
    const roleValue = item2 !== null ? getStaticStringPropValue(item2) : null;
    if (isContentEditable(jsxEl) || isHiddenFromScreenReader(cx.base.file, jsxEl)) return;
    const role2 = roleValue !== null ? toLowerCase(roleValue) : null;
    if (
      role2 !== null &&
      holdsFor(cowDeref_U8s(role2), it => isText(it, "presentation") || isText(it, "none") || isAbstractRoleName(cowDeref_U8s(role2)))
    )
      return;
    const role = roleValue !== null ? firstRecognizedRole(roleValue) : null;
    const role3 = role !== null ? cowDeref_U8s(role) : null;
    if (role3 !== null && isInteractiveRoleForRule(role3, jsxEl, cowDeref_U8s(elementType))) return;
    // HTML also classifies some of these elements as interactive content: `<iframe>`, `<label>`, `<details>`.
    if (
      isNonInteractiveElement(cowDeref_U8s(elementType), jsxEl) ||
      (!isInteractiveElement(cowDeref_U8s(elementType), jsxEl) &&
        role3 !== null &&
        isNonInteractiveRoleForRule(role3, jsxEl, cowDeref_U8s(elementType)))
    ) {
      const name = jsxEl.tag();
      if (name !== null) cx.report(name, NO_NONINTERACTIVE_ELEMENT_INTERACTIONS).drop();
    }
  }

  hasInteractiveHandler(jsxEl: Jsx, elementType: Bytes): boolean {
    const handlers = this.handlers;
    if (handlers !== null) {
      const found = handlers.all().some(item => {
        if (namesByElementHas(this.handlerExceptions, elementType, bytesNear(item))) return false;
        const item2 = hasJsxProp(jsxEl, item);
        if (item2 !== null) {
          const propValue = getPropValue(item2);
          return !(propValue !== null && isNullishValue(propValue));
        }
        return false;
      });
      return found;
    }
    const all: Lasting<string[]> = ["onError", "onLoad", "onFocus", "onBlur"];
    let found: boolean = false;
    outer: {
      for (const item of MOUSE_AND_KEYBOARD_EVENT_HANDLERS) {
        let has2 = !namesByElementHas(this.handlerExceptions, elementType, bytesNear(item));
        if (has2) {
          const item2 = hasJsxProp(jsxEl, item);
          if (item2 !== null) {
            const propValue = getPropValue(item2);
            has2 = !(propValue !== null && isNullishValue(propValue));
          } else {
            has2 = false;
          }
        }
        if (has2) {
          found = true;
          break outer;
        }
      }
      for (const item of all) {
        let has2 = !namesByElementHas(this.handlerExceptions, elementType, bytesNear(item));
        if (has2) {
          const item2 = hasJsxProp(jsxEl, item);
          if (item2 !== null) {
            const propValue = getPropValue(item2);
            has2 = !(propValue !== null && isNullishValue(propValue));
          } else {
            has2 = false;
          }
        }
        if (has2) {
          found = true;
          break outer;
        }
      }
    }
    return found;
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_NONINTERACTIVE_ELEMENT_INTERACTIONS: Message = Message.new(
  "",
  "Non-interactive elements should not be assigned mouse or keyboard event listeners.",
);

function isContentEditable(jsxEl: Jsx): boolean {
  "use inline";
  const item2 = hasJsxProp(jsxEl, "contentEditable");
  const bytes = item2 !== null ? getStringLiteralPropValue(item2) : null;
  return bytes !== null && isText(bytes, "true");
}

/** A `separator` is a widget if it's focusable. */
function isInteractiveRoleForRule(role: Bytes, jsxEl: Jsx, elementType: Bytes): boolean {
  "use inline";
  if (isText(role, "separator")) return isFocusable(jsxEl, elementType);
  return isInteractiveRole(role);
}

function isNonInteractiveRoleForRule(role: Bytes, jsxEl: Jsx, elementType: Bytes): boolean {
  "use inline";
  if (isText(role, "separator")) return !isFocusable(jsxEl, elementType);
  return isNonInteractiveRole(role);
}

function isFocusable(jsxEl: Jsx, elementType: Bytes): boolean {
  const item2 = hasJsxPropIgnoreCase(jsxEl, "tabIndex");
  const attributeValue = item2 !== null ? getPropValue(item2) : null;
  const tabIndex = attributeValue !== null ? parseJsxValue(attributeValue) : null;
  if (tabIndex !== null && numberIsFinite(+tabIndex)) return true;
  if ((elementType.length === 1 && elementType[0] === ch("a")) || isText(elementType, "area"))
    return hasJsxPropIgnoreCase(jsxEl, "href") !== null;
  if (isText(elementType, "button") || isText(elementType, "select") || isText(elementType, "textarea"))
    return hasJsxPropIgnoreCase(jsxEl, "disabled") === null;
  if (isText(elementType, "input")) {
    const item2 = hasJsxPropIgnoreCase(jsxEl, "type");
    const inputType = item2 !== null ? getStringLiteralPropValue(item2) : null;
    return hasJsxPropIgnoreCase(jsxEl, "disabled") === null && !(inputType !== null && eqIgnoreAsciiCase(inputType, letters("hidden")));
  }
  return false;
}

/** Returns the role lowercased. */
function firstRecognizedRole(roleValue: Bytes): Cow<Bytes, Pinned<Buf>> | null {
  let rest = roleValue;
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
  let found: Cow<Bytes, Pinned<Buf>> | null = null;
  for (let item = next(); item !== null; item = next()) {
    const cow = toLowerCase(item);
    if (isRecognizedRole(cowDeref_U8s(cow))) {
      found = cow;
      break;
    }
  }
  return found;
}

function isRecognizedRole(role: Bytes): boolean {
  "use inline";
  return (
    isText(role, "presentation") ||
    isText(role, "none") ||
    isAbstractRoleName(role) ||
    isInteractiveRole(role) ||
    isNonInteractiveRole(role)
  );
}
