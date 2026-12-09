"use on demand";
"use among threads";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Vec } from "../../../../rust/vec.ts";
import { ch, subarray } from "dough";
import { emptyLine, group, softEmptyLineOrSpace, softLineBreakOrSpace } from "../../ir/builders.ts";
import { type FormatAsIndentedLine, type FormatFmt, type IrFormatterFormatter, write } from "../../ir/formatter.ts";
import { FormatTrailingCommas, flavorIsOxfmt, formatTrailingCommasFmt } from "../../options.ts";
import { isNextLineEmpty, skipInlineComment, skipTrailingComment } from "../../text.ts";
import type { Span } from "../../../lint/span.ts";

/**
 * Prettier's `printArrayElements`: the elements of an array literal or array pattern, each on its own line if they
 * don't fit on one. `null` is a hole, which is printed as just the comma after it.
 *
 * `len` is the number of elements, including a rest element that the caller prints afterwards. The line break before
 * the rest element is printed here.
 */
export function writeArrayNode<U extends Lasting<(V | null)[]>, V extends { span(): Span } & FormatAsIndentedLine & FormatFmt>(
  len: usize,
  array: U,
  f: Pinned<IrFormatterFormatter>,
): void {
  const lastIndex = Math.max(len - 1, 0);
  const breaksAtEmptyLines = emptyLineBetweenElementsBreaksArray(f);
  let hasSeenHole: boolean = false;
  const all: Pinned<Vec<[usize, V | null]>> = new Vec<[usize, V | null]>();
  all.reserve(array.length);
  for (let item = 0; item < array.length; item++) all.push([item, array[item]]);
  let elements = all.all();
  for (;;) {
    const left = elements;
    if (left.length > 0) elements = subarray(left, 1);
    if (left.length === 0) break;
    const index = left[0][0];
    const element = left[0][1];
    hasSeenHole ||= element === null;
    if (element !== null) {
      group(element).fmt(f);
      if (index !== lastIndex) write(f, ",");
      else formatTrailingCommasFmt(FormatTrailingCommas.ES5, f);
    } else {
      write(f, ",");
    }
    if (index !== lastIndex) {
      // Keep an empty line after an element if the array breaks.
      const text = f.sourceText();
      const x = elements.length > 0 ? elements[0] : null;
      const isBeforeHole = x !== null && x[1] === null;
      const x2 = element !== null && isLineAfterElementEmpty(text, element.span().end);
      if (x2 && !breaksAtEmptyLines) softEmptyLineOrSpace().fmt(f);
      else if (x2 && !hasSeenHole && !isBeforeHole) emptyLine().fmt(f);
      else softLineBreakOrSpace().fmt(f);
    }
  }
}

/**
 * Prettier keeps an empty line between two elements if the array breaks. In oxfmt the empty line breaks the array.
 * oxfmt drops empty lines right before the first hole and anywhere after it.
 */
function emptyLineBetweenElementsBreaksArray(f: Pinned<IrFormatterFormatter>): boolean {
  return flavorIsOxfmt(f.options().flavor);
}

/**
 * Prettier's `isLineAfterElementEmpty`: true if the line after the comma following the element that ends at `end` is
 * empty.
 */
export function isLineAfterElementEmpty(text: Bytes, end: usize): boolean {
  let at: usize = end;
  for (;;) {
    if (!(at < text.length && text[at] !== ch(","))) break;
    at = skipInlineComment(text, skipTrailingComment(text, at + 1));
  }
  return isNextLineEmpty(text, at);
}
