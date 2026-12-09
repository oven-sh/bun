"use on demand";
"use among threads";
import { type Bytes, cut, isText } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { numberFract, u8OfFloat } from "../../../../rust/formatting.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { trimUnicodeWhitespaceStart, unicodeWhitespaceLen } from "../../../bun-core/string/immutable/whitespace.ts";
import { Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag, type Jsx, JsxChildKind } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { objectHas, objectNumber, objectStrings, optionsObject } from "../../options.ts";
import { containsName } from "../../oxlint/text.ts";
import {
  HTML_TAG,
  LabelSearch,
  isHiddenFromScreenReader,
  isInteractiveElement,
  isInteractiveRole,
  searchForAccessibleLabel,
} from "../a11y.ts";
import {
  AttributeValueKind,
  type Child,
  ChildKind,
  asJsxElement,
  getElementType,
  getJsxAttributeName,
  getPropValue,
  getStringLiteralPropValue,
  hasJsxProp,
} from "../jsx.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce that a control (an interactive element) has a text label. */
export class ControlHasAssociatedLabel implements Value {
  constructor(
    readonly depth: u8,
    /** In addition to `alt`, `aria-label` and `aria-labelledby`. */
    readonly labelAttributes: Pinned<Vec<string>>,
    readonly controlComponents: Pinned<Vec<string>>,
    /** In addition to `link`. */
    readonly ignoreElements: Pinned<Vec<string>>,
    readonly ignoreRoles: Pinned<Vec<string>>,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.JsxA11y, "control-has-associated-label", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): ControlHasAssociatedLabel {
    const config = optionsObject(options, 0);
    const it = objectNumber(config, "depth");
    const depth = it !== null && it >= 0 && it <= 25 && numberFract(+it) === 0 ? u8OfFloat(it) : 2;
    const key = "labelAttributes";
    const all: Lasting<string[]> = [];
    const configHas = objectHas(config, key);
    const labelAttributes = configHas
      ? mappedList<string, string>(objectStrings(config, key).all(), item => item)
      : mappedList<string, string>(all, item => item);
    const key2 = "controlComponents";
    const all2: Lasting<string[]> = [];
    const has2 = objectHas(config, key2);
    const controlComponents = has2
      ? mappedList<string, string>(objectStrings(config, key2).all(), item => item)
      : mappedList<string, string>(all2, item => item);
    const key3 = "ignoreElements";
    const all3: Lasting<string[]> = ["audio", "canvas", "embed", "input", "textarea", "tr", "video"];
    const has3 = objectHas(config, key3);
    const ignoreElements = has3
      ? mappedList<string, string>(objectStrings(config, key3).all(), item => item)
      : mappedList<string, string>(all3, item => item);
    const key4 = "ignoreRoles";
    const all4: Lasting<string[]> = ["grid", "listbox", "menu", "menubar", "radiogroup", "row", "tablist", "toolbar", "tree", "treegrid"];
    const has4 = objectHas(config, key4);
    const ignoreRoles = has4
      ? mappedList<string, string>(objectStrings(config, key4).all(), item => item)
      : mappedList<string, string>(all4, item => item);
    return new ControlHasAssociatedLabel(depth, labelAttributes, controlComponents, ignoreElements, ignoreRoles);
  }

  onExpr(e: Expr, cx: Pinned<Cx<ControlHasAssociatedLabel>>): void {
    const element = asJsxElement(e);
    if (element === null) return;
    const elementType = getElementType(cx.base.file, element);
    const item2 = hasJsxProp(element, "role");
    const role = item2 !== null ? getStringLiteralPropValue(item2) : null;
    let isControl: boolean =
      isInteractiveElement(cowDeref_U8s(elementType), element) ||
      (role !== null && isInteractiveRole(role) && containsName(HTML_TAG, cowDeref_U8s(elementType)));
    if (!isControl) {
      const names = this.controlComponents.all();
      const name = cowDeref_U8s(elementType);
      isControl = names.some(x => isText(name, x));
    }
    let holds: boolean = !isControl || isText(cowDeref_U8s(elementType), "link");
    if (!holds) {
      const names = this.ignoreElements.all();
      const name = cowDeref_U8s(elementType);
      holds = names.some(x => isText(name, x));
    }
    let holds2 = holds;
    if (!holds2) {
      if (role !== null) {
        const names = this.ignoreRoles.all();
        holds2 = names.some(x => isText(role, x));
      } else {
        holds2 = false;
      }
    }
    if (holds2 || isHiddenFromScreenReader(cx.base.file, element)) return;
    const search = new LabelSearch(
      this.depth,
      element => this.hasLabellingProp(element),
      name => {
        const names = this.controlComponents.all();
        return names.some(x => isText(name, x));
      },
    );
    if (!this.hasLabellingProp(element)) {
      const iterator = pinned(element.childrenWithWhitespace());
      let found: boolean = false;
      for (let child = iterator.next(); child !== null; child = iterator.next()) {
        let node: Child;
        if (child.kind === JsxChildKind.Whitespace) {
          const span = child.value;
          node = { kind: ChildKind.Text, value: slice(cx.base.file, span) };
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
        if (searchForAccessibleLabel(cx.base.file, node, 1, search)) {
          found = true;
          break;
        }
      }
      if (!found) cx.report(element.openingSpan(), CONTROL_HAS_ASSOCIATED_LABEL).drop();
    }
  }

  hasLabellingProp(element: Jsx): boolean {
    let found: boolean = false;
    for (const attribute of element.attrs().each(Prop)) {
      const attrName = getJsxAttributeName(attribute);
      let holds: boolean;
      if (attrName === null) {
        holds = true;
      } else {
        const isLabelling =
          isText(attrName, "alt") ||
          isText(attrName, "aria-label") ||
          isText(attrName, "aria-labelledby") ||
          this.labelAttributes.all().some(x => isText(attrName, x));
        let holds2 = isLabelling;
        if (holds2) {
          const propValue = getPropValue(attribute);
          if (propValue === null) {
            holds2 = false;
          } else if (propValue !== null && propValue.kind === AttributeValueKind.StringLiteral) {
            const literal = propValue.value;
            let rest = literal.value;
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
            let literalRest = literal.value;
            const next2 = (): Bytes | null => {
              literalRest = trimUnicodeWhitespaceStart(literalRest);
              const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, literalRest.length]);
              const from = ref.value[0];
              const end = ref.value[1];
              let found: usize | null = null;
              for (let item = from; item < end; item++) {
                if (unicodeWhitespaceLen(cut(literalRest, item)) > 0) {
                  found = item;
                  break;
                }
              }
              const len = found ?? literalRest.length;
              const word = cut(literalRest, 0, len);
              const after = cut(literalRest, len);
              literalRest = after;
              return word.length !== 0 ? word : null;
            };
            let bytes: Bytes | null = null;
            for (let item = next2(); item !== null; item = next2()) {
              bytes = item;
              break;
            }
            holds2 = bytes !== null;
          } else {
            holds2 = true;
          }
        }
        holds = holds2;
      }
      if (holds) {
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

const CONTROL_HAS_ASSOCIATED_LABEL: Message = Message.new("", "A control must be associated with a text label.");
