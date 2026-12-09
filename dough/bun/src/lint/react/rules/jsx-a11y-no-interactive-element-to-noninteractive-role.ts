"use on demand";
"use among threads";
import { type Bytes, cut, isText } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { Vec } from "../../../../rust/vec.ts";
import { trimUnicodeWhitespaceStart, unicodeWhitespaceLen } from "../../../bun-core/string/immutable/whitespace.ts";
import type { Expr } from "../../ast/expr.ts";
import type { Cx } from "../../context.ts";
import { optionsIsEmpty, optionsObject } from "../../options.ts";
import { containsName } from "../../oxlint/text.ts";
import {
  HTML_TAG,
  isInteractiveElement,
  isInteractiveRole,
  isNonInteractiveElement,
  isNonInteractiveRole,
  namesByElementFromOptionExcept,
  namesByElementHas,
  newNamesByElement,
} from "../a11y.ts";
import { asJsxElement, getElementType, getStringLiteralPropValue, hasJsxPropIgnoreCase } from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/**
 * Disallow using a non-interactive WAI-ARIA role on an interactive HTML element. `REVERSED`: an interactive role on a
 * non-interactive element.
 */
export class NoElementToOtherRole<REVERSED extends Exact<boolean>> implements Value {
  constructor(
    readonly allowedRoles: Pinned<Vec<[string, Pinned<Vec<string>>]>>,
    readonly reversed: REVERSED,
  ) {}

  static META<REVERSED extends Exact<boolean>>(reversed: REVERSED): Pinned<Meta> {
    "use inline";
    return Meta.oxlint(
      Plugin.JsxA11y,
      reversed ? "no-noninteractive-element-to-interactive-role" : "no-interactive-element-to-noninteractive-role",
      Kind.Problem,
    );
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new<REVERSED extends Exact<boolean>>(options: Lasting<Json[]>, reversed: REVERSED): NoElementToOtherRole<REVERSED> {
    const empty = optionsIsEmpty(options);
    return new NoElementToOtherRole<REVERSED>(
      empty && !reversed
        ? newNamesByElement([
            ["tr", ["none", "presentation"]],
            ["canvas", ["img"]],
          ])
        : empty && reversed
          ? newNamesByElement([
              ["ul", LIST_ROLES],
              ["ol", LIST_ROLES],
              ["li", ["menuitem", "menuitemcheckbox", "menuitemradio", "row", "tab", "treeitem"]],
              ["fieldset", ["radiogroup", "presentation"]],
            ])
          : namesByElementFromOptionExcept(optionsObject(options, 0), ""),
      reversed,
    );
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoElementToOtherRole<REVERSED>>>): void {
    const jsxEl = asJsxElement(e);
    if (jsxEl === null) return;
    const roleAttr = hasJsxPropIgnoreCase(jsxEl, "role");
    if (roleAttr === null) return;
    const it = getStringLiteralPropValue(roleAttr);
    if (it === null) return;
    let rest = it;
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
    let rest2 = it;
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
    if (firstRole === null) return;
    const elementType = getElementType(cx.base.file, jsxEl);
    const holds =
      containsName(HTML_TAG, cowDeref_U8s(elementType)) &&
      !namesByElementHas(this.allowedRoles, cowDeref_U8s(elementType), firstRole) &&
      (this.reversed
        ? isNonInteractiveElement(cowDeref_U8s(elementType), jsxEl) && isInteractiveRole(firstRole)
        : (isText(cowDeref_U8s(elementType), "input") || isInteractiveElement(cowDeref_U8s(elementType), jsxEl)) &&
          (isNonInteractiveRole(firstRole) || isText(firstRole, "presentation") || isText(firstRole, "none")));
    if (holds) {
      const reversed = this.reversed;
      const message = reversed
        ? Message.new("", "Non-interactive elements should not be assigned interactive roles.")
        : Message.new("", "Interactive elements should not be assigned non-interactive roles.");
      cx.report(roleAttr, message).drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const LIST_ROLES: Lasting<string[]> = ["menu", "menubar", "radiogroup", "tablist", "tree", "treegrid"];
