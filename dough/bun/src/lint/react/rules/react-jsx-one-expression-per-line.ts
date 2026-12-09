"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, startsWithText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { trim } from "../../../bun-alloc/index.ts";
import { containsChar } from "../../../bun-core/string/immutable.ts";
import {
  containsJsLineBreak,
  isAllJsWhitespace,
  trimJsWhitespaceEnd,
  trimJsWhitespaceStart,
} from "../../../bun-core/string/immutable/whitespace.ts";
import { Expr, ExprKindTag, JsxChildKind } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectStr, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { isOnOneLine } from "../../utils/ast-utils.ts";
import { type Cow, CowKind } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require one JSX element per line */
export class JsxOneExpressionPerLine implements Value {
  constructor(readonly allow: Allow) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-one-expression-per-line", Kind.None).withFixable(Fixable.Whitespace);
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): JsxOneExpressionPerLine {
    const str2 = objectStr(optionsObject(options, 0), "allow");
    return new JsxOneExpressionPerLine(
      str2 !== null && str2 === "literal"
        ? Allow.Literal
        : str2 !== null && str2 === "single-child"
          ? Allow.SingleChild
          : str2 !== null && str2 === "non-jsx"
            ? Allow.NonJsx
            : Allow.None,
    );
  }

  /**
   * Upstream groups the children by the lines they start and end on. Those never decrease from one child to the
   * next, so two children share a line if nothing between them counts as a line break.
   */
  onExpr(e: Expr, cx: Pinned<Cx<JsxOneExpressionPerLine>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const openingElement = jsx.openingSpan();
    const closingElement = jsx.closingSpan();
    if (closingElement === null) return;
    const children = jsx.children();
    const file = cx.base.file;
    switch (this.allow) {
      case Allow.None:
        break;
      case Allow.NonJsx:
        if (!children.some(Expr, it => it.tag() === ExprTag.Jsx && it.jsxContainerSpan() === null)) return;
        break;
      default: {
        const holds =
          children.getLen(Expr) === 1 && ((this.allow as Allow) === Allow.SingleChild || children.first(Expr)?.isJsxText() === true);
        if (holds && isOnOneLine(file, e.span())) return;
        break;
      }
    }
    let prevChild: Span | null = openingElement;
    let lastChild: Child | null = null;
    const iterator = pinned(jsx.childrenWithWhitespace());
    for (let child = iterator.next(); child !== null; child = iterator.next()) {
      // `\s` doesn't match everything the parser treats as whitespace.
      let node: Expr | null;
      let span: Span;
      switch (child.kind) {
        case JsxChildKind.Expr: {
          const it = child.value;
          if (it.isJsxText()) {
            node = null;
            span = it.span();
            break;
          }
          const childIt = child.value;
          const jsxContainerSpan = childIt.jsxContainerSpan();
          node = childIt;
          span = jsxContainerSpan ?? childIt.span();
          break;
        }
        case JsxChildKind.Whitespace: {
          const childSpan = child.value;
          node = null;
          span = childSpan;
          break;
        }
      }
      const raw: Bytes = node === null ? slice(file, span) : NOTHING;
      if (node === null && isAllJsWhitespace(raw)) {
        if (containsJsLineBreak(raw)) prevChild = null as Span | null;
        continue;
      }
      // The previous child isn't the last on its line.
      if (lastChild !== null) lastChild.report(null, e, cx);
      // `/^\s*\n/`
      const blanks = raw.length - trimJsWhitespaceStart(raw).length;
      if (containsChar(blanks <= raw.length ? cut(raw, 0, blanks) : NOTHING, 10)) prevChild = null as Span | null;
      lastChild = new Child(node, span, prevChild);
      // `/\n\s*$/`
      const from = trimJsWhitespaceEnd(raw).length;
      const blanks2: Bytes = from <= raw.length ? cut(raw, from) : NOTHING;
      prevChild = !containsChar(blanks2, 10) ? span : null;
    }
    if (lastChild !== null) lastChild.report(prevChild !== null ? closingElement : null, e, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const enum Allow {
  None,
  Literal,
  SingleChild,
  NonJsx,
}

const MOVE_TO_NEW_LINE: Message = Message.new("moveToNewLine", "`{{descriptor}}` must be placed on a new line");

/** A child that isn't whitespace. */
class Child implements Value {
  constructor(
    /** `null` for text. */
    readonly node: Expr | null,
    readonly span: Span,
    /** The opening tag or child that precedes it on its line. */
    readonly prevChild: Span | null,
  ) {}

  /** `nextChild`: the closing tag, if it follows on the same line. */
  report(nextChild: Span | null, parent: Expr, cx: Pinned<Cx<JsxOneExpressionPerLine>>): void {
    const { node, span, prevChild } = this;
    if (prevChild === null && nextChild === null) return;
    const file = cx.base.file;
    const report = pinned(cx.report(span, MOVE_TO_NEW_LINE).listenedOn(parent));
    const gone = pinned(
      report.data("descriptor", nodeDescriptor(node, slice(file, span))).fix((fixer: File): Pinned<Fix> => {
        const replaceText = pinned(new Buf());
        if (prevChild !== null) {
          if (isSpaceBetween(file, prevChild, span)) replaceText.addShort(0x7d2720277b0an, 6);
          replaceText.push(10);
        }
        replaceText.add(trim(slice(file, span), letters(" ")));
        if (nextChild !== null) {
          replaceText.push(10);
          if (isSpaceBetween(file, span, nextChild)) replaceText.addShort(0xa7d2720277bn, 6);
        }
        return fixerReplace<Span, Pinned<Buf>>(fixer, span, replaceText);
      }),
    );
    gone.drop();
  }
}

function nodeDescriptor(n: Expr | null, source: Bytes): Cow<Bytes, Pinned<Buf>> {
  if (n !== null && n.jsxContainerSpan() === null) {
    const kind = n.kind();
    if (kind.kind === ExprKindTag.Jsx) {
      const jsx = kind.value;
      const name = jsx.tag();
      if (name !== null) {
        const kind = name.kind();
        let name2: Bytes;
        switch (kind.kind) {
          case ExprKindTag.Ident:
            name2 = kind.value.bytes();
            break;
          case ExprKindTag.This:
            name2 = letters("this");
            break;
          case ExprKindTag.String: {
            const name = kind.value;
            if (containsChar(name.bytes(), ch(":"))) {
              // The `name` of `a:b` is a node.
              name2 = letters("[object Object]");
              break;
            }
            name2 = kind.value.bytes();
            break;
          }
          default:
            // `a.b` has no `name`.
            name2 = letters("undefined");
        }
        return { kind: CowKind.Borrowed, value: name2 };
      }
    }
  }
  if (!containsChar(source, 10)) return { kind: CowKind.Borrowed, value: source };
  const descriptor = pinned(Buf.of(source));
  descriptor.retain(it => it !== 10);
  return { kind: CowKind.Owned, value: descriptor };
}

/**
 * upstream's `spaceBetweenPrev` and `spaceBetweenNext`. Only text starts or ends with a space, and whatever is between
 * two children that don't touch is whitespace text: `isSpaceBetweenTokens`.
 */
function isSpaceBetween(file: File, first: Span, second: Span): boolean {
  return endsWithText(slice(file, first), " ") || startsWithText(slice(file, second), " ") || first.end !== second.start;
}
