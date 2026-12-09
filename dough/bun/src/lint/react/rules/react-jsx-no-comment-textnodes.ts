"use on demand";
"use among threads";
import { type Bytes, startsWithText } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { ch, letters } from "dough";
import { containsChar, split } from "../../../bun-core/string/immutable.ts";
import {
  type JsLines,
  jsLines,
  jsLinesNext,
  trimJsWhitespaceStart,
  trimUnicodeWhitespace,
} from "../../../bun-core/string/immutable/whitespace.ts";
import { Prop } from "../../ast/decl.ts";
import { Expr, ExprKindTag } from "../../ast/expr.ts";
import type { Iter } from "../../ast/index.ts";
import type { Cx } from "../../context.ts";
import { isJsx } from "../react.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { ExprTag, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow comments from being inserted as text nodes. */
export class JsxNoCommentTextnodes implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.React, "jsx-no-comment-textnodes", Kind.None).recommended();
  }

  static get ON(): Pinned<On> {
    return On.new().withExprs([ExprTag.Jsx]);
  }

  static new(given: Lasting<Json[]>): JsxNoCommentTextnodes {
    return new JsxNoCommentTextnodes();
  }

  start(file: File): true | null {
    "use inline";
    return !file.language.isOxlint || isJsx(file) ? true : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<JsxNoCommentTextnodes>>): void {
    const kind = e.kind();
    if (kind.kind !== ExprKindTag.Jsx) return;
    const jsx = kind.value;
    const isOxlint = cx.base.file.language.isOxlint;
    const iterator: Pinned<Iter<Prop>> = jsx.attrs().iter();
    const children: Pinned<Iter<Expr>> = jsx.children().iter();
    for (let it: Expr | null = children.next(Expr); it !== null; it = children.next(Expr)) {
      const kind = it.kind();
      let it2: Expr;
      if (kind.kind === ExprKindTag.Spread && !isOxlint) {
        // A spread string is also a `Literal` with a JSX parent. oxlint only checks text.
        it2 = kind.value;
      } else {
        it2 = it;
      }
      if (!(it2.tag() === ExprTag.String && it2.jsxContainerSpan() === null)) continue;
      if (!hasCommentPattern(it2.text(), isOxlint)) continue;
      cx.report(it2, isOxlint ? JSX_NO_COMMENT_TEXTNODES : PUT_COMMENT_IN_BRACES).drop();
    }
    for (let next: Prop | null = iterator.next(Prop); next !== null; next = iterator.next(Prop)) {
      if (!(!isOxlint && next.kind() === PropKind.Spread)) continue;
      const jsxText = next.value();
      if (jsxText === null) continue;
      if (jsxText.tag() !== ExprTag.String) continue;
      if (!hasCommentPattern(jsxText.text(), isOxlint)) continue;
      cx.report(jsxText, isOxlint ? JSX_NO_COMMENT_TEXTNODES : PUT_COMMENT_IN_BRACES).drop();
    }
  }
}

const PUT_COMMENT_IN_BRACES: Message = Message.new(
  "putCommentInBraces",
  "Comments inside children section of tag should be placed inside braces",
);

const JSX_NO_COMMENT_TEXTNODES: Message = Message.new("", "Comments inside children section of tag should be placed inside braces");

/** True if a line of the text starts with `//` or `/*`: `/^\s*\/(\/|\*)/m` */
function hasCommentPattern(text: Bytes, isOxlint: boolean): boolean {
  if (!containsChar(text, ch("/"))) return false;
  // For oxlint only `\n` ends a line, U+0085 is whitespace and U+FEFF isn't.
  if (isOxlint) {
    const iterator = split(text, letters("\n"));
    let found: boolean = false;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      const line = trimUnicodeWhitespace(next);
      if (startsWithText(line, "//") || startsWithText(line, "/*")) {
        found = true;
        break;
      }
    }
    return found;
  }
  let iterator = jsLines(text);
  let found: boolean = false;
  for (;;) {
    const ref = new Ref<JsLines>(iterator);
    const text = jsLinesNext(ref);
    iterator = ref.value;
    if (text === null) break;
    const line = trimJsWhitespaceStart(text);
    if (startsWithText(line, "//") || startsWithText(line, "/*")) {
      found = true;
      break;
    }
  }
  return found;
}
