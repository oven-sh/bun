"use on demand";
"use among threads";
import { type Bytes, cut } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../../rust/vec.ts";
import { trimUnicodeWhitespaceStart, unicodeWhitespaceLen } from "../../../bun-core/string/immutable/whitespace.ts";
import { Prop } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { objectBoolOr, objectGet, objectStrings, optionsObject } from "../../options.ts";
import { containsName } from "../../oxlint/text.ts";
import {
  HTML_TAG,
  isAbstractRole,
  isHiddenFromScreenReader,
  isInteractiveElement,
  isInteractiveRole,
  isNonInteractiveElement,
  isNonInteractiveRole,
  isNullLiteral,
  isPresentationRole,
} from "../a11y.ts";
import { AttributeValueKind, asJsxElement, getElementType, getPropValue, hasJsxProp, hasJsxPropIgnoreCase } from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { toLowerCase } from "../../utils/text.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import { type Json, jsonAsArray } from "../../../sema/json.ts";

/** Enforces that static HTML elements with event handlers must have appropriate ARIA roles. */
export class NoStaticElementInteractions implements Value {
  constructor(
    readonly handlers: Pinned<Vec<string>>,
    readonly allowExpressionValues: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "no-static-element-interactions", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): NoStaticElementInteractions {
    const config = optionsObject(options, 0);
    const json = objectGet(config, "handlers");
    const jsons = json !== null ? jsonAsArray(json) : null;
    const handlers =
      jsons !== null
        ? pinned(objectStrings(config, "handlers"))
        : pinned(vecOf(["onClick", "onMouseDown", "onMouseUp", "onKeyPress", "onKeyDown", "onKeyUp"]));
    return new NoStaticElementInteractions(
      mappedList<string, string>(handlers.all(), item => item),
      objectBoolOr(config, "allowExpressionValues", false),
    );
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoStaticElementInteractions>>): void {
    const jsxEl = asJsxElement(e);
    if (jsxEl === null) return;
    // `onClick={null}` isn't a handler, and neither is a bare `onClick`.
    if (jsxEl.attrs().isEmpty(Prop)) return;
    const found = this.handlers.all().some(item => {
      const item2 = hasJsxProp(jsxEl, item);
      const value = item2 !== null ? getPropValue(item2) : null;
      return value !== null && !(value.kind === AttributeValueKind.ExpressionContainer && isNullLiteral(value.value));
    });
    if (!found) return;
    const elementType = getElementType(cx.base.file, jsxEl);
    if (
      !containsName(HTML_TAG, cowDeref_U8s(elementType)) ||
      isHiddenFromScreenReader(cx.base.file, jsxEl) ||
      isPresentationRole(jsxEl) ||
      isInteractiveElement(cowDeref_U8s(elementType), jsxEl) ||
      isNonInteractiveElement(cowDeref_U8s(elementType), jsxEl) ||
      isAbstractRole(cx.base.file, jsxEl)
    )
      return;
    const item2 = hasJsxPropIgnoreCase(jsxEl, "role");
    const value = item2 !== null ? getPropValue(item2) : null;
    let hasRole: boolean;
    if (value !== null && value.kind === AttributeValueKind.StringLiteral) {
      const role = value.value;
      let rest = cowDeref_U8s(toLowerCase(role.value));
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
      let rest2 = cowDeref_U8s(toLowerCase(role.value));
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
      let firstRole: Bytes | null = null;
      for (let item = next2(); item !== null; item = next2()) {
        firstRole = item;
        break;
      }
      hasRole = firstRole !== null && (isInteractiveRole(firstRole) || isNonInteractiveRole(firstRole));
    } else if (value !== null && value.kind === AttributeValueKind.ExpressionContainer) {
      hasRole = this.allowExpressionValues;
    } else {
      hasRole = false;
    }
    if (!hasRole) {
      const name = jsxEl.tag();
      if (name !== null) cx.report(name, NO_STATIC_ELEMENT_INTERACTIONS).drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const NO_STATIC_ELEMENT_INTERACTIONS: Message = Message.new("", "Static HTML elements with event handlers require a role.");
