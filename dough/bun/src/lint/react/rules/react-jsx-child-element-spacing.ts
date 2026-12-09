"use on demand";
"use among threads";
import { type Bytes, NOTHING, cut } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import { trimJsWhitespaceEnd, trimJsWhitespaceStart } from "../../../bun-core/string/immutable/whitespace.ts";
import { Expr, ExprKindTag, type JsxChild, JsxChildKind, jsxChildTextValue } from "../../ast/expr.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce or disallow spaces inside of curly braces in JSX attributes and expressions */
export class JsxChildElementSpacing implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-child-element-spacing", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): JsxChildElementSpacing {
    return new JsxChildElementSpacing();
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxChildElementSpacing>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    // Fast path: only text next to an inline element is reported, and few elements have one as a child.
    if (!jsx.children().some(Expr, expr2 => inlineElement({ kind: JsxChildKind.Expr, value: expr2 }) !== null)) return;
    let lastChild: JsxChild | null = null;
    let child: JsxChild | null = null;
    const iterator = pinned(jsx.childrenWithWhitespace());
    const vec = pinned(new Vec<JsxChild | null>());
    for (let next = iterator.next(); next !== null; next = iterator.next()) vec.push(next);
    for (const item of [null] as const) vec.push(item);
    for (const nextChild of vec.all()) {
      const value = child !== null ? jsxChildTextValue(child, cx.base.file) : null;
      if (value !== null) {
        const neighbors = lastChild !== null ? inlineElement(lastChild) : undefined;
        const neighbors2 = nextChild !== null ? inlineElement(nextChild) : undefined;
        done2: {
          if (
            neighbors !== undefined &&
            neighbors !== null &&
            (neighbors2 === undefined || (neighbors2 !== undefined && neighbors2 !== null))
          ) {
            const [element, name] = neighbors;
            if (isTextFollowingElement(cowDeref_U8s(value))) {
              cx.reportAt(element.span().end, SPACING_AFTER_PREV).listenedOn(e).data("element", name).drop();
              break done2;
            }
          }
          if (
            (neighbors === undefined || (neighbors !== undefined && neighbors !== null)) &&
            neighbors2 !== undefined &&
            neighbors2 !== null
          ) {
            const [element, name] = neighbors2;
            if (isTextPrecedingElement(cowDeref_U8s(value))) {
              cx.reportAt(element.span().start, SPACING_BEFORE_NEXT).listenedOn(e).data("element", name).drop();
            }
          }
        }
      }
      lastChild = child;
      child = nextChild;
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const SPACING_AFTER_PREV: Message = Message.new("spacingAfterPrev", "Ambiguous spacing after previous element {{element}}");
const SPACING_BEFORE_NEXT: Message = Message.new("spacingBeforeNext", "Ambiguous spacing before next element {{element}}");

/** `br` isn't included, because the whitespace around it isn't visible. */
const INLINE_ELEMENTS: Lasting<string[]> = [
  "a",
  "abbr",
  "acronym",
  "b",
  "bdo",
  "big",
  "button",
  "cite",
  "code",
  "dfn",
  "em",
  "i",
  "img",
  "input",
  "kbd",
  "label",
  "map",
  "object",
  "q",
  "samp",
  "script",
  "select",
  "small",
  "span",
  "strong",
  "sub",
  "sup",
  "textarea",
  "tt",
  "var",
];

/** Returns the element and its `elementName`, if `isInlineElement`. */
function inlineElement(child: JsxChild): [Expr, Name] | null {
  if (child.kind !== JsxChildKind.Expr) return null;
  const e = child.value;
  const exprKind = e.tag() === ExprTag.Jsx ? e.kind() : null;
  if (exprKind === null) return null;
  if (exprKind.kind !== ExprKindTag.Jsx) return null;
  const jsx = exprKind.value;
  const tag = jsx.tag();
  if (tag === null) return null;
  const name = tag.asIdent();
  if (name === null) return null;
  return name.isAny(INLINE_ELEMENTS) && e.jsxContainerSpan() === null ? [e, name] : null;
}

/** `/^\s*\n\s*\S/` */
function isTextFollowingElement(value: Bytes): boolean {
  const rest = trimJsWhitespaceStart(value);
  const to = value.length - rest.length;
  const blanks = to <= value.length ? cut(value, 0, to) : NOTHING;
  return rest.length !== 0 && containsChar(blanks, 10);
}

/** `/\S\s*\n\s*$/` */
function isTextPrecedingElement(value: Bytes): boolean {
  const rest = trimJsWhitespaceEnd(value);
  return rest.length !== 0 && containsChar(rest.length <= value.length ? cut(value, rest.length) : NOTHING, 10);
}
