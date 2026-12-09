"use on demand";
"use among threads";
import { type Bytes, cut, isAsciiDigit, isText } from "../../../../rust/bytes.ts";
import { ch } from "dough";

export const enum ListMarkerKind {
  /** `- `, `* `, `+ ` */
  Unordered,
  /** `1. `, `1) `. Only a list that starts at 1 can interrupt a paragraph. */
  Ordered,
  /** `1- `, which becomes `1. `. */
  LegacyOrdered,
}
export type ListMarker =
  | { readonly kind: ListMarkerKind.Unordered }
  | { readonly kind: ListMarkerKind.Ordered; readonly startsAtOne: boolean }
  | { readonly kind: ListMarkerKind.LegacyOrdered };

/** Returns the marker that `line` starts with, after spaces and tabs. `line` may extend past the end of the line. */
export function listMarker(line: Bytes): ListMarker | null {
  let count = 0;
  for (const item of line) {
    if (!(item === 32 || item === 9)) break;
    count++;
  }
  const bytes = cut(line, count);
  if (bytes.length === 0) return null;
  switch (bytes[0]) {
    case ch("-"):
    case ch("*"):
    case ch("+"):
      if (1 < bytes.length && bytes[1] === ch(" ")) return { kind: ListMarkerKind.Unordered };
      break;
    case ch("0"):
    case ch("1"):
    case ch("2"):
    case ch("3"):
    case ch("4"):
    case ch("5"):
    case ch("6"):
    case ch("7"):
    case ch("8"):
    case ch("9"): {
      let count = 0;
      for (const byte of bytes) {
        if (!isAsciiDigit(byte)) break;
        count++;
      }
      const at = count + 1;
      if (!(at < bytes.length && bytes[at] === ch(" "))) return null;
      const c = bytes[count];
      if (c === ch(".") || c === ch(")")) return { kind: ListMarkerKind.Ordered, startsAtOne: isText(cut(bytes, 0, count), "1") };
      if (c === ch("-")) return { kind: ListMarkerKind.LegacyOrdered };
      return null;
    }
  }
  return null;
}

/**
 * True if `word` at the start of a line would start a list, a heading or a quote, so no line may break before it.
 * That's `/^>|^(?:[*+-]|#{1,6}|\d+[).])$/` from Prettier's Markdown printer, plus `1-`.
 */
export function isBlockMarkerToken(word: Bytes): boolean {
  if (
    (word.length === 1 && (word[0] === ch("-") || word[0] === ch("+") || word[0] === ch("*"))) ||
    (word.length >= 1 && word[0] === ch(">"))
  )
    return true;
  if (word.length >= 1 && word[0] === ch("#")) return word.length <= 6 && word.every(x => x === ch("#"));
  if (word.length >= 1 && (word[word.length - 1] === ch(".") || word[word.length - 1] === ch(")") || word[word.length - 1] === ch("-"))) {
    const digits = cut(word, 0, word.length - 1);
    return digits.length !== 0 && digits.every(x => isAsciiDigit(x));
  }
  return false;
}
