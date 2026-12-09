"use on demand";
"use among threads";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { letters } from "dough";
import { indexOfAny } from "../../../bun-core/string/immutable.ts";
import { type Line, ifGroupBreaks, ifGroupFitsOnLine, softLineBreak, space } from "../../ir/builders.ts";
import { type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import type { Comments } from "../comments.ts";
import { QuoteStyle } from "../../options.ts";
import { type Expr, ExprKindTag } from "../../../lint/ast/expr.ts";

/** JSX treats nothing else as whitespace. */
export function isJsxWhitespace(byte: u8): boolean {
  "use inline";
  if (byte === 32 || byte === 10 || byte === 9 || byte === 13) return true;
  return false;
}

export function hasLineBreak(whitespace: Bytes): boolean {
  "use inline";
  return indexOfAny(whitespace, letters("\r\n")) !== null;
}

/** Prettier's `isMeaningfulJsxText`: false if it's only whitespace with a line break in it. */
export function isMeaningfulJsxText(text: Bytes): boolean {
  "use inline";
  return !text.every(x => isJsxWhitespace(x)) || !hasLineBreak(text);
}

/** Controls whether an element is wrapped in parentheses when it breaks. */
export const enum WrapState {
  /** Its position already sets it apart: in an array, in `{}`, as an argument. */
  NoWrap,
  WrapOnBreak,
}

export function jsxSpaceFmt(f: Pinned<IrFormatterFormatter>): void {
  write(f, ifGroupBreaks<[JsxRawSpace, Line]>([new JsxRawSpace(), softLineBreak()]), ifGroupFitsOnLine(space()));
}

/** `{" "}` */
export class JsxRawSpace implements Value {
  fmt(f: Pinned<IrFormatterFormatter>): void {
    write(f, f.options().quoteStyle === QuoteStyle.Double ? '{" "}' : "{' '}");
  }
}

/** `{" "}`. `child` is the content of the braces. */
export function isWhitespaceJsxExpression(child: Expr, comments: Pinned<Comments>): boolean {
  const kind = child.kind();
  if (!(kind.kind === ExprKindTag.String && isText(kind.value.bytes(), " ") && !child.isJsxText())) return false;
  const jsxContainerSpan = child.jsxContainerSpan();
  return jsxContainerSpan !== null && !comments.hasCommentInSpan(jsxContainerSpan);
}
