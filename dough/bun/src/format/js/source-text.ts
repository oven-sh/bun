"use on demand";
"use among threads";
import { charInBytes, stripSuffix, trimAsciiStart } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText } from "../../../rust/bytes.ts";
import { lastPositionFrom, positionFrom } from "../../../rust/lists.ts";
import { bitOf, ch, letters } from "dough";
import { indexOf, indexOfAny } from "../../bun-core/string/immutable.ts";
import {
  containsJsLineBreak,
  jsLineBreakLen,
  jsLineBreakLenBack,
  jsWhitespaceLen,
  jsWhitespaceLenBack,
} from "../../bun-core/string/immutable/whitespace.ts";
import type { Expr } from "../../lint/ast/expr.ts";
import type { Span } from "../../lint/span.ts";

function hasLineTerminator(rest: Bytes): boolean {
  "use inline";
  if (rest.length === 0) return false;
  if (rest.length >= 2 && rest[1] === 10) return true;
  return containsJsLineBreak(rest);
}

function sourceTextFrom(self: Bytes, position: u32): Bytes {
  return position <= self.length ? cut(self, position) : NOTHING;
}

function sourceTextTo(self: Bytes, position: u32): Bytes {
  return position <= self.length ? cut(self, 0, position) : NOTHING;
}

export function sourceTextTextFor_ExprExpr(self: Bytes, it: Expr): Bytes {
  "use inline";
  const span = it.span();
  const to = Math.max(span.end, span.start);
  return span.start <= to && to <= self.length ? cut(self, span.start, to) : NOTHING;
}

export function sourceTextTextFor(self: Bytes, it: Span): Bytes {
  "use inline";
  const span = it.span();
  const to = Math.max(span.end, span.start);
  return span.start <= to && to <= self.length ? cut(self, span.start, to) : NOTHING;
}

export function sourceTextByteAt(self: Bytes, position: u32): u8 | null {
  return position < self.length ? self[position] : null;
}

/**
 * Non-ASCII whitespace counts as a space, and so does the vertical tab, which `u8::is_ascii_whitespace` doesn't
 * include. U+2028 and U+2029 count as `\n`.
 */
export function sourceTextAllBytes(self: Bytes, span: Span, predicate: (a: u8) => boolean): boolean {
  let rest = sourceTextTextFor(self, span);
  for (;;) {
    const at = positionFrom(0, rest.length, i => !predicate(rest[i]));
    if (at === null) break;
    rest = cut(rest, at);
    const equivalentByte = jsLineBreakLen(rest) === 0 ? ch(" ") : 10;
    const len = jsWhitespaceLen(rest);
    if ((len < 2 && rest[0] !== 11) || !predicate(equivalentByte)) return false;
    rest = cut(rest, len);
  }
  return true;
}

/** The number of characters in `span`. */
export function sourceTextSpanWidth(self: Bytes, span: Span): usize {
  const text = sourceTextTextFor(self, span);
  let count = 0;
  for (let next: usize = 0; next < text.length;) {
    next = next + charInBytes(text, next)[1];
    count++;
  }
  return count;
}

export function sourceTextContainsNewline(self: Bytes, span: Span): boolean {
  return hasLineTerminator(sourceTextTextFor(self, span));
}

/** Prettier's `hasNewlineInRange`, which ignores U+2028 and U+2029. */
export function sourceTextHasNewlineInRange(self: Bytes, span: Span): boolean {
  return indexOfAny(sourceTextTextFor(self, span), letters("\n\r")) !== null;
}

/** The number of line breaks between `end` and the next non-whitespace character. 0 at the end of the file. */
export function sourceTextLinesAfter(self: Bytes, end: u32): usize {
  const rest = sourceTextFrom(self, end);
  let rest2 = rest;
  let count: usize = 0;
  // Fast path: this is what's between most nodes.
  for (;;) {
    for (;;) {
      if (!(rest2.length >= 1 && (rest2[0] === ch(" ") || rest2[0] === 9 || rest2[0] === 10))) break;
      const first = rest2[0];
      const after = cut(rest2, 1);
      count += bitOf(first === 10);
      rest2 = after;
    }
    const len = jsLineBreakLen(rest2);
    const space = jsWhitespaceLen(rest2);
    if (len === 0 && space === 0 && rest2.length === 0) return 0;
    if (len === 0 && space === 0) return count;
    if (len === 0) {
      rest2 = cut(rest2, space);
    } else {
      rest2 = cut(rest2, len);
      count++;
    }
  }
}

/**
 * The number of line breaks between the previous token and `span`, or the comments leading up to it, the first of
 * which is `firstUnprintedComment`. Looks through parentheses around `span`.
 *
 * `looksPastComma`: in `a: 1\n\n, b: 2` the comma is on the line of what follows it, and the line breaks before
 * it count.
 */
export function sourceTextGetLinesBefore(self: Bytes, span: Span, firstUnprintedComment: Span | null, looksPastComma: boolean): usize {
  let start: u32 = span.start;
  if (firstUnprintedComment !== null && firstUnprintedComment.end <= start) {
    start = firstUnprintedComment.start;
  } else if (start !== 0 && sourceTextByteAt(self, (start - 1) >>> 0) === ch(";")) {
    // `;(function() {})`
    start = (start - 1) >>> 0;
  }
  let count: usize = 0;
  let isAfterComma = !looksPastComma;
  let following = sourceTextFrom(self, span.end);
  let before: Bytes = sourceTextTo(self, start);
  // Fast path: this is what's between most nodes.
  for (;;) {
    for (;;) {
      if (!(
        before.length >= 1 &&
        (before[before.length - 1] === ch(" ") || before[before.length - 1] === 9 || before[before.length - 1] === 10)
      ))
        break;
      const last = before[before.length - 1];
      const rest = cut(before, 0, before.length - 1);
      before = rest;
      if (last === 10) {
        count++;
        before = stripSuffix(before, "\r") ?? before;
      }
    }
    if (jsLineBreakLenBack(before) === 0) {
      const space = jsWhitespaceLenBack(before);
      if (space >= 1) {
        before = cut(before, 0, before.length - space);
        continue;
      }
    }
    if (before.length >= 1 && before[before.length - 1] === ch("(")) {
      const rest = cut(before, 0, before.length - 1);
      // Line breaks inside the parentheses don't count.
      following = trimAsciiStart(following);
      if (following.length > 0 && following[0] === ch(")")) {
        const rest = cut(following, 1);
        following = rest;
      } else if (following.length > 0) {
        return count;
      }
      before = rest;
      count = 0;
      continue;
    }
    const len = jsLineBreakLenBack(before);
    switch (len) {
      case 0:
        if (before.length === 0) return 0;
        if (count === 0 && !isAfterComma && endsWithText(before, ",")) {
          before = cut(before, 0, before.length - 1);
          isAfterComma = true;
          continue;
        }
        return count;
      default:
        before = cut(before, 0, before.length - len);
    }
    count++;
  }
}

/** True if only spaces and tabs are between the previous line break and `position`. */
export function sourceTextHasLineTerminatorBefore(self: Bytes, position: u32): boolean {
  const before = sourceTextTo(self, position);
  const x = lastPositionFrom(0, before.length, i => {
    const b = before[i];
    return !(b === 32 || b === 9);
  });
  const end = x !== null ? x + 1 : 0;
  return jsLineBreakLenBack(cut(before, 0, end)) !== 0;
}

/** True if only spaces and tabs are between `position` and the next line break. */
export function sourceTextHasLineTerminatorAfter(self: Bytes, position: u32): boolean {
  const after = sourceTextFrom(self, position);
  const start =
    positionFrom(0, after.length, i => {
      const b = after[i];
      return !(b === 32 || b === 9);
    }) ?? after.length;
  return jsLineBreakLen(cut(after, start)) !== 0;
}

/** True if there's a line break between `position` and the next token, which can be in or after a comment. */
export function sourceTextHasLineTerminatorAfterSkippingComments(self: Bytes, position: u32): boolean {
  let rest = sourceTextFrom(self, position);
  for (;;) {
    const x = rest;
    if (x.length >= 1 && (x[0] === ch(" ") || x[0] === 9)) {
      const tail = cut(x, 1);
      rest = tail;
    } else {
      if (x.length >= 2 && x[0] === ch("/") && x[1] === ch("/")) {
        const tail = cut(x, 2);
        return hasLineTerminator(tail);
      }
      if (x.length >= 2 && x[0] === ch("/") && x[1] === ch("*")) {
        const tail = cut(x, 2);
        const end = indexOf(tail, letters("*/")) ?? tail.length;
        if (hasLineTerminator(cut(tail, 0, end))) return true;
        const from = end + 2;
        rest = from <= tail.length ? cut(tail, from) : NOTHING;
      } else {
        return jsLineBreakLen(rest) !== 0;
      }
    }
  }
}
