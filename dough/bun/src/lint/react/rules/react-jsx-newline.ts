"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, startsWith, startsWithText } from "../../../../rust/bytes.ts";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { indexOf, splitOnceChar } from "../../../bun-core/string/immutable.ts";
import { findJsLineBreak, isAllJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { Expr, ExprKindTag, type JsxChild, JsxChildKind } from "../../ast/expr.ts";
import { slice } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import type { Span } from "../../span.ts";
import { isOnOneLine } from "../../utils/ast-utils.ts";
import { cowDeref_U8s } from "../../../model/alloc/borrow.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Require or prevent a new line after jsx elements and expressions. */
export class JsxNewline implements Value {
  constructor(
    readonly prevent: boolean,
    readonly allowMultilines: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-newline", Kind.None).withFixable(Fixable.Code).reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(options: Lasting<Json[]>): JsxNewline {
    "use inline";
    const configuration = optionsObject(options, 0);
    return new JsxNewline(objectBoolOr(configuration, "prevent", false), objectBoolOr(configuration, "allowMultilines", false));
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxNewline>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const parent = kind.value;
    // A report needs an element, and another one after the text that follows it.
    if (parent.children().getLen(Expr) < 2) return;
    const file = cx.base.file;
    const elements = pinned(parent.childrenWithWhitespace());
    for (let element = elements.next(); element !== null; element = elements.next()) {
      const element2 = nonBlockComment(element);
      if (element2 === null) continue;
      const siblings = pinned(elements.copy());
      const firstAdjacentSibling = siblings.next();
      const jsxChild = siblings.next();
      if (!(firstAdjacentSibling !== null && jsxChild !== null && jsxChild.kind === JsxChildKind.Expr)) continue;
      const secondAdjacentSibling = jsxChild.value;
      let between: Span;
      let isWithoutNewLine2: boolean;
      if (firstAdjacentSibling.kind === JsxChildKind.Whitespace) {
        const span = firstAdjacentSibling.value;
        between = span;
        isWithoutNewLine2 = isWithoutNewLine(slice(file, span));
      } else {
        const it = firstAdjacentSibling.value;
        const value = it.jsxTextValue();
        if (value !== null) {
          between = it.span();
          isWithoutNewLine2 = isWithoutNewLine(cowDeref_U8s(value));
        } else {
          continue;
        }
      }
      const between2 = between;
      let allowMultilines = this.allowMultilines;
      if (allowMultilines) {
        let isOnOneLine2 = !isOnOneLine(file, element2);
        if (!isOnOneLine2) {
          const all: Lasting<JsxChild[]> = [{ kind: JsxChildKind.Expr, value: secondAdjacentSibling }];
          const iterator = pinned(siblings.copy());
          let span: Span | null = null;
          outer2: {
            for (const item of all) {
              const blockComment = nonBlockComment(item);
              if (blockComment !== null) {
                span = blockComment;
                break outer2;
              }
            }
            for (let next = iterator.next(); next !== null; next = iterator.next()) {
              const blockComment = nonBlockComment(next);
              if (blockComment !== null) {
                span = blockComment;
                break outer2;
              }
            }
          }
          isOnOneLine2 = span !== null && !isOnOneLine(file, span);
        }
        allowMultilines = isOnOneLine2;
      }
      let message: Message;
      let isDoubled: boolean;
      if (allowMultilines) {
        if (!isWithoutNewLine2) continue;
        message = ALLOW_MULTILINES;
        isDoubled = true;
      } else {
        if (isWithoutNewLine2 === this.prevent) continue;
        message = this.prevent ? PREVENT : REQUIRE;
        isDoubled = !this.prevent;
      }
      const isDoubled2 = isDoubled;
      const gone = pinned(
        cx
          .report(secondAdjacentSibling.jsxContainerSpan() ?? secondAdjacentSibling.span(), message)
          .fix((fixer: File): Pinned<Fix> | null => {
            let newlines: Bytes;
            let replacement: Bytes;
            if (isDoubled2) {
              newlines = letters("\n");
              replacement = letters("\n\n");
            } else {
              newlines = letters("\n\n");
              replacement = letters("\n");
            }
            const raw = slice(file, between2);
            const replaced = pinned(replaceLastNewlines(raw, newlines, replacement));
            // `{a} and {b}` on one line has no line break to double.
            return !isSame(replaced.bytes(), raw) ? fixerReplace(fixer, between2, replaced) : null;
          }),
      );
      gone.drop();
    }
  }

  start(given: File): true | null {
    return true;
  }
}

const REQUIRE: Message = Message.new("require", "JSX element should start in a new line");
const PREVENT: Message = Message.new("prevent", "JSX element should not start in a new line");
const ALLOW_MULTILINES: Message = Message.new("allowMultilines", "Multiline JSX elements should start in a new line");

/**
 * upstream's `isNonBlockComment`: returns the range of a `JSXElement`, or of a `JSXExpressionContainer` that doesn't
 * start with `{/*`.
 */
function nonBlockComment(element: JsxChild): Span | null {
  if (element.kind !== JsxChildKind.Expr) return null;
  const element2 = element.value;
  const container = element2.jsxContainerSpan();
  const kind = element2.kind();
  if (container !== null && kind.kind === ExprKindTag.Spread) return null;
  if (container !== null) return !startsWithText(slice(element2.file, container), "{/*") ? container : null;
  if (container === null && kind.kind === ExprKindTag.Jsx) {
    const jsx = kind.value;
    return !jsx.isFragment() ? element2.span() : null;
  }
  return null;
}

/** `!/\n\s*\n/.test(value)` */
function isWithoutNewLine(value: Bytes): boolean {
  const parts = splitOnceChar(value, 10);
  if (parts === null) return true;
  let rest = parts[1];
  for (;;) {
    const parts = splitOnceChar(rest, 10);
    if (parts === null) break;
    const [line, after] = parts;
    if (isAllJsWhitespace(line)) return false;
    rest = after;
  }
  return true;
}

/** `raw.replace(/(newlines)(?!.*\1)/g, replacement)`, where `newlines` is one line feed or two. */
function replaceLastNewlines(raw: Bytes, newlines: Bytes, replacement: Bytes): Buf {
  "use cold";
  const replaced = pinned(new Buf(raw.length + 1));
  let rest = raw;
  for (;;) {
    const at = indexOf(rest, newlines);
    if (at === null) break;
    const before = cut(rest, 0, at);
    const found = cut(rest, at);
    const after = newlines.length <= found.length ? cut(found, newlines.length) : NOTHING;
    replaced.add(before);
    // `.*` matches up to the next line break.
    const jsLineBreak = findJsLineBreak(after);
    const next = jsLineBreak !== null ? (jsLineBreak[0] <= after.length ? cut(after, jsLineBreak[0]) : null) : null;
    if (next !== null && startsWith(next, newlines)) {
      replaced.push(10);
      rest = 1 <= found.length ? cut(found, 1) : NOTHING;
    } else {
      replaced.add(replacement);
      rest = after;
    }
  }
  replaced.add(rest);
  return replaced.moved();
}
