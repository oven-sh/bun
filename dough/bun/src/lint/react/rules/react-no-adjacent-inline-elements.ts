"use on demand";
"use among threads";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { jsWhitespaceLen, jsWhitespaceLenBack } from "../../../bun-core/string/immutable/whitespace.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Iter } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import type { Cx } from "../../context.ts";
import { CREATE_ELEMENT_BIT } from "./tables.ts";
import { CREATE_ELEMENT_BIT_2 } from "../tables.ts";
import { isCreateElement } from "../util-is-create-element.ts";
import { getFromContext } from "../util-pragma.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { mentionsBit } from "../../source.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow adjacent inline elements not separated by whitespace. */
export class NoAdjacentInlineElements implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "no-adjacent-inline-elements", Kind.None);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx, ExprTag.Call]);
  }

  static new(given: Lasting<Json[]>): NoAdjacentInlineElements {
    return new NoAdjacentInlineElements();
  }

  narrow(file: File): On {
    const on = pinned(On.new().withExprs([ExprTag.Jsx]));
    if (!mentionsCreateElement(file)) return on.copy();
    return on.callsNamed(["createElement"]);
  }

  start(file: File): Bytes | null {
    "use inline";
    return mentionsCreateElement(file) ? getFromContext(file) : letters("React");
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoAdjacentInlineElements, Bytes>>): void {
    const kind = e.kind();
    if (kind.kind === ExprKindTag.Jsx) {
      const jsx = kind.value;
      if (!jsx.isFragment()) {
        // Text, whitespace and braces are children that aren't inline, so two elements have to touch.
        const children = jsx.children();
        const iterator: Pinned<Iter<Expr>> = children.iter();
        const childrenIterator: Pinned<Iter<Expr>> = children.iter();
        const all = pinned(new Vec<Expr>());
        let count = 0;
        for (let child: Expr | null = iterator.next(Expr); child !== null; child = iterator.next(Expr)) {
          if (!(count++ >= 1)) continue;
          all.push(child);
        }
        const exprs = all.all();
        let found: boolean = false;
        let count2 = 0;
        for (let previous: Expr | null = childrenIterator.next(Expr); previous !== null; previous = childrenIterator.next(Expr)) {
          if (count2 >= exprs.length) break;
          const i = count2++;
          const current = exprs[i];
          if (isInlineElement(previous) && isInlineElement(current) && previous.span().end === current.span().start) {
            found = true;
            break;
          }
        }
        if (found) {
          cx.report(e, INLINE_ELEMENT).drop();
          return;
        }
        return;
      }
    }
    if (kind.kind === ExprKindTag.Call) {
      const call = kind.value;
      const args = call.args().get(2, Expr);
      const exprKind = args !== null ? args.kind() : null;
      if (!(exprKind !== null && exprKind.kind === ExprKindTag.Array)) return;
      const children = exprKind.value;
      if (!isCreateElement(e, cx.state)) return;
      let previousIsInline: boolean = false;
      for (const child of children.each(Expr)) {
        const currentIsInline = isInline(child);
        if (currentIsInline === null) return;
        if (previousIsInline && currentIsInline) {
          cx.report(e, INLINE_ELEMENT).drop();
          return;
        }
        previousIsInline = currentIsInline;
      }
    }
  }
}

const INLINE_ELEMENT: Message = Message.new(
  "inlineElement",
  "Child elements which render as inline HTML elements should be separated by a space or wrapped in block level elements.",
);

/** `inlineNames.indexOf(name) > -1` */
function isInlineName(name: Name): boolean {
  const bytes = name.bytes();
  if (
    (bytes.length === 1 && bytes[0] === ch("a")) ||
    (bytes.length === 1 && bytes[0] === ch("b")) ||
    isText(bytes, "big") ||
    (bytes.length === 1 && bytes[0] === ch("i")) ||
    isText(bytes, "small") ||
    isText(bytes, "tt") ||
    isText(bytes, "abbr") ||
    isText(bytes, "acronym") ||
    isText(bytes, "cite") ||
    isText(bytes, "code") ||
    isText(bytes, "dfn") ||
    isText(bytes, "em") ||
    isText(bytes, "kbd") ||
    isText(bytes, "strong") ||
    isText(bytes, "samp") ||
    isText(bytes, "time") ||
    isText(bytes, "var") ||
    isText(bytes, "bdo") ||
    isText(bytes, "br") ||
    isText(bytes, "img") ||
    isText(bytes, "map") ||
    isText(bytes, "object") ||
    (bytes.length === 1 && bytes[0] === ch("q")) ||
    isText(bytes, "script") ||
    isText(bytes, "span") ||
    isText(bytes, "sub") ||
    isText(bytes, "sup") ||
    isText(bytes, "button") ||
    isText(bytes, "input") ||
    isText(bytes, "label") ||
    isText(bytes, "select") ||
    isText(bytes, "textarea")
  )
    return true;
  return false;
}

/** True if the file can contain a `createElement` call. `a.#createElement()` is one. */
function mentionsCreateElement(file: File): boolean {
  return mentionsBit(file, CREATE_ELEMENT_BIT_2) || mentionsBit(file, CREATE_ELEMENT_BIT);
}

/** `isInline` for a `JSXElement`. */
function isInlineElement(node: Expr): boolean {
  const exprKind = node.tag() === ExprTag.Jsx ? node.kind() : null;
  if (exprKind !== null && exprKind.kind === ExprKindTag.Jsx) {
    const jsx = exprKind.value;
    const tag = jsx.tag();
    const name = tag !== null ? tag.asIdent() : null;
    return name !== null && isInlineName(name);
  }
  return false;
}

/** `isInline` for an array element. `null` where upstream throws: on a hole, or on a call without arguments. */
function isInline(node: Expr): boolean | null {
  const kind = node.kind();
  switch (kind.kind) {
    case ExprKindTag.Missing:
      return null;
    case ExprKindTag.String: {
      const value = kind.value;
      return jsWhitespaceLen(value.bytes()) === 0 && jsWhitespaceLenBack(value.bytes()) === 0;
    }
    case ExprKindTag.Number:
    case ExprKindTag.BigInt:
    case ExprKindTag.Regex:
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Null:
      // Converted to a string, none of these starts or ends with whitespace.
      return true;
    case ExprKindTag.Jsx:
      return isInlineElement(node);
    case ExprKindTag.Call: {
      const call = kind.value;
      if (!node.isChainRoot()) {
        const args = call.args().first(Expr);
        if (args === null) return null;
        const name = args.asString();
        return name !== null && isInlineName(name);
      }
      break;
    }
  }
  return false;
}
