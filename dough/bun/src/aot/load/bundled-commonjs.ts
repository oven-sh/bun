"use on demand";
"use among threads";
import { Buf, stripPrefix, stripSuffix, trimAsciiEnd, trimAsciiStart } from "../../../rust/buf.ts";
import { type Bytes, endsWithText, isAsciiBlank, startsWith, startsWithText } from "../../../rust/bytes.ts";
import { pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { immutableLastIndexOfChar, indexOf, indexOfCharUsize, lastIndexOf } from "../../bun-core/string/immutable.ts";
import { findTranspiledMark, isMarkedAsCommonjs } from "../../sema/hir/runtime-syntax.ts";

const HEAD: Lasting<Bytes[]> = [
  letters("("),
  letters("function"),
  letters("("),
  letters("exports"),
  letters(","),
  letters("require"),
  letters(","),
  letters("module"),
  letters(","),
  letters("__filename"),
  letters(","),
  letters("__dirname"),
];

export function isBundledCommonjs(text: Bytes): boolean {
  "use inline";
  const transpiledMark = findTranspiledMark(text);
  return transpiledMark !== null && isMarkedAsCommonjs(text.subarray(transpiledMark[0], transpiledMark[1]));
}

function skipBlanksAndComments(text: Bytes, at: usize): usize {
  for (;;) {
    let count = 0;
    for (let i = at; i < text.length; i++) {
      if (!isAsciiBlank(text[i])) break;
      count++;
    }
    at += count;
    const rest = text.subarray(at);
    let comment: usize | null;
    if (startsWithText(rest, "//")) {
      comment = indexOfCharUsize(rest, 10);
    } else {
      const inside = stripPrefix(rest, "/*");
      if (inside !== null) {
        const index = indexOf(inside, letters("*/"));
        comment = index !== null ? index + 4 : null;
      } else {
        return at;
      }
    }
    at += comment ?? rest.length;
  }
}

function take(text: Bytes, at: usize, token: Bytes): usize | null {
  "use inline";
  const at2 = skipBlanksAndComments(text, at);
  return startsWith(text.subarray(at2), token) ? at2 + token.length : null;
}

function findBodyStart(text: Bytes, start: usize): usize | null {
  let soFar: usize | null = start;
  for (const item of HEAD) {
    if (soFar === null) break;
    soFar = take(text, soFar, item);
  }
  if (soFar === null) return null;
  const listEnd = take(text, soFar, letters(",")) ?? soFar;
  const x = take(text, listEnd, letters(")"));
  if (x === null) return null;
  return take(text, x, letters("{"));
}

function trimBlanksAndCommentsAtEnd(text: Bytes): Bytes {
  for (;;) {
    text = trimAsciiEnd(text);
    const lastIndex = immutableLastIndexOfChar(text, 10);
    const lineStart = lastIndex !== null ? lastIndex + 1 : 0;
    let bytes: Bytes;
    if (endsWithText(text, "*/")) {
      const commentStart = lastIndexOf(text, letters("/*"));
      if (commentStart !== null) bytes = text.subarray(0, commentStart);
      else return text;
    } else if (startsWithText(trimAsciiStart(text.subarray(lineStart)), "//")) {
      bytes = text.subarray(0, lineStart);
    } else {
      return text;
    }
    text = bytes;
  }
}

function findTail(text: Bytes): [usize, usize] | null {
  const function_ = trimBlanksAndCommentsAtEnd(text);
  const statement = stripSuffix(function_, ";") ?? function_;
  const parenthesized = stripSuffix(trimBlanksAndCommentsAtEnd(statement), ")");
  if (parenthesized === null) return null;
  const body = stripSuffix(trimBlanksAndCommentsAtEnd(parenthesized), "}");
  if (body === null) return null;
  return [body.length, function_.length];
}

export function blankCommonjsWrapper(text: Bytes): Pinned<Buf> | null {
  const transpiledMark = findTranspiledMark(text);
  if (transpiledMark === null) return null;
  const headStart = transpiledMark[1];
  const bodyStart = findBodyStart(text, headStart);
  if (bodyStart === null) return null;
  const tail = findTail(text.subarray(bodyStart));
  if (tail === null) return null;
  const from = bodyStart + tail[0];
  const to = bodyStart + tail[1];
  return blankParts(text, [
    [headStart, bodyStart],
    [from, to],
  ]);
}

/** `tail` is from the `}` of the function to the end of its statement, as the parser has read them. */
export function blankCommonjsWrapperWithTail(text: Bytes, tail: [usize, usize]): Pinned<Buf> | null {
  const transpiledMark = findTranspiledMark(text);
  if (transpiledMark === null) return null;
  const headStart = transpiledMark[1];
  const bodyStart = findBodyStart(text, headStart);
  if (bodyStart === null) return null;
  return bodyStart <= tail[0] ? blankParts(text, [[headStart, bodyStart], tail]) : null;
}

function blankParts(text: Bytes, parts: [[usize, usize], [usize, usize]]): Buf {
  const blanked = pinned(Buf.of(text));
  for (const [from, to] of [parts[0], parts[1]] as const) {
    for (let i = from; i < to; i++) if (!isAsciiBlank(blanked.room[i])) blanked.room[i] = ch(" ");
  }
  return blanked.moved();
}
