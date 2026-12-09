"use on demand";
"use among threads";
import { Buf, stripPrefix, stripPrefixBytes } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, startsWithText } from "../../rust/bytes.ts";
import { positionFrom } from "../../rust/lists.ts";
import { ch, letters, u64 } from "dough";
import { indexOf, indexOfAny } from "../bun-core/string/immutable.ts";
import { BOM_UTF8_BYTES } from "../bun-core/string/immutable/unicode.ts";
import { jsLineBreakLen, jsLineBreakLenBack, jsWhitespaceLen, trimJsWhitespaceStart } from "../bun-core/string/immutable/whitespace.ts";
import { arrayBitSetHas, arrayBitSetOf } from "../collections/bit-set.ts";
import { decode, decodeLast } from "../model/bstr/utf8.ts";

export const BOM: Bytes = BOM_UTF8_BYTES;

/** `/^\s/.test(text)` */
export function startsWithWhiteSpace(text: Bytes): boolean {
  return jsWhitespaceLen(text) > 0;
}

/** Length in bytes of the leading part of `text` that `\s` matches. */
export function leadingWhiteSpaceLen(text: Bytes): usize {
  "use inline";
  return text.length - trimJsWhitespaceStart(text).length;
}

export function newByteSet(bytes: Bytes): Lasting<u64[]> {
  return arrayBitSetOf(bytes);
}

/** Index of the first byte at or after `from` that's in the set. */
export function byteSetFind(self: Lasting<u64[]>, text: Bytes, from: usize): usize | null {
  if (from > text.length) return null;
  const rest = cut(text, from);
  const position = positionFrom(0, rest.length, i => arrayBitSetHas(self, rest[i]));
  return position !== null ? from + position : null;
}

/** `text.indexOf(part, from)` */
export function indexOfFrom(text: Bytes, part: Bytes, from: usize): usize | null {
  "use inline";
  if (from > text.length) return null;
  const index = indexOf(cut(text, from), part);
  return index !== null ? index + from : null;
}

function skip(text: Bytes, at: usize, isSkipped: (a: u8) => boolean): usize {
  "use inline";
  const rest = at <= text.length ? cut(text, at) : NOTHING;
  let count = 0;
  for (const item of rest) {
    if (!isSkipped(item)) break;
    count++;
  }
  return at + count;
}

/** `skipSpaces` */
export function skipSpaces(text: Bytes, at: usize): usize {
  "use inline";
  return skip(text, at, byte => {
    if (byte === 32 || byte === 9) return true;
    return false;
  });
}

/** `skipSpaces(.., { backwards: true })` */
function skipSpacesBackwards(text: Bytes, end: usize): usize {
  "use inline";
  const before = end <= text.length ? cut(text, 0, end) : NOTHING;
  const x = before.length;
  let count = 0;
  for (let i = before.length - 1; i >= 0; i--) {
    const byte = before[i];
    if (!(byte === 32 || byte === 9)) break;
    count++;
  }
  return x - count;
}

/** `skipNewline` */
export function skipNewline(text: Bytes, at: usize): usize {
  "use inline";
  return at + jsLineBreakLen(at <= text.length ? cut(text, at) : NOTHING);
}

/** `skipNewline(.., { backwards: true })` */
function skipNewlineBackwards(text: Bytes, end: usize): usize {
  return end - jsLineBreakLenBack(end <= text.length ? cut(text, 0, end) : NOTHING);
}

/** `skipInlineComment` */
export function skipInlineComment(text: Bytes, at: usize): usize {
  "use inline";
  const rest = at <= text.length ? cut(text, at) : NOTHING;
  const self_ = stripPrefix(rest, "/*");
  const end = self_ !== null ? indexOf(self_, letters("*/")) : null;
  if (end !== null) return at + end + 4;
  return at;
}

/** `skipTrailingComment` */
export function skipTrailingComment(text: Bytes, at: usize): usize {
  "use inline";
  const rest = at <= text.length ? cut(text, at) : NOTHING;
  if (startsWithText(rest, "//")) return at + (indexOfAny(rest, letters("\r\n")) ?? rest.length);
  return at;
}

/** `hasNewline`: only spaces and tabs are between `at` and the end of the line. */
export function hasNewline(text: Bytes, at: usize): boolean {
  "use inline";
  const lineEnd = skipSpaces(text, at);
  return skipNewline(text, lineEnd) !== lineEnd;
}

/**
 * `hasNewline(.., { backwards: true })`: only spaces and tabs are between the start of the line
 * and `end`. False on the first line.
 */
export function hasNewlineBackwards(text: Bytes, end: usize): boolean {
  "use inline";
  const lineStart = skipSpacesBackwards(text, end);
  return skipNewlineBackwards(text, lineStart) !== lineStart;
}

/**
 * `isNextLineEmpty`: true if the line after `at`'s line is empty. Commas, semicolons and comments
 * after `at` are skipped.
 */
export function isNextLineEmpty(text: Bytes, at: usize): boolean {
  // Fast paths: the line nearly always ends here or has more code on it.
  const bytes = at <= text.length ? cut(text, at) : NOTHING;
  if (bytes.length >= 1 && bytes[0] === 10) return hasNewline(text, at + 1);
  if (bytes.length >= 3 && bytes[0] === ch(",") && bytes[1] === ch(" ")) {
    switch (bytes[2]) {
      case 44:
      case 59:
      case 32:
      case 9:
      case 47:
      case 10:
      case 13:
      case 226:
        break;
      default:
        return false;
    }
  }
  return isNextLineEmptySlow(text, at);
}

function isNextLineEmptySlow(text: Bytes, at: usize): boolean {
  for (;;) {
    const lineEnd = skip(text, at, byte => {
      if (byte === 44 || byte === 59 || byte === 32 || byte === 9) return true;
      return false;
    });
    const next = skipSpaces(text, skipInlineComment(text, lineEnd));
    if (next === at) break;
    at = next;
  }
  return hasNewline(text, skipNewline(text, skipTrailingComment(text, at)));
}

/** `isPreviousLineEmpty` */
export function isPreviousLineEmpty(text: Bytes, at: usize): boolean {
  const lineStart = skipSpacesBackwards(text, at);
  return hasNewlineBackwards(text, skipNewlineBackwards(text, lineStart));
}

/**
 * The check in `printLeadingComment`: true if the line that ends at `at`, ignoring spaces and
 * tabs, is followed by an empty line.
 */
export function isFollowedByEmptyLine(text: Bytes, at: usize): boolean {
  return hasNewline(text, skipNewline(text, skipSpaces(text, at)));
}

/**
 * `makeString`: writes `content`, the text between a string's quotes of either kind, wrapped in
 * `quote`.
 */
export function makeString(content: Bytes, quote: u8, out: Pinned<Buf>): void {
  const other = quote === ch('"') ? ch("'") : ch('"');
  out.push(quote);
  let bytes = content;
  for (;;) {
    const left = bytes;
    if (left.length > 0) bytes = cut(left, 1);
    if (left.length === 0) break;
    const byte = left[0];
    if (byte === ch("\\")) {
      const left = bytes;
      if (left.length > 0) bytes = cut(left, 1);
      if (left.length > 0) {
        const escaped = left[0];
        if (escaped === other) {
          // The other quote no longer needs escaping.
          out.push(escaped);
          continue;
        }
      }
      if (left.length > 0) {
        const escaped = left[0];
        out.pushAll(ch("\\"), escaped);
      } else {
        out.push(ch("\\"));
      }
    } else if (byte === quote) {
      out.pushAll(ch("\\"), byte);
    } else {
      out.push(byte);
    }
  }
  out.push(quote);
}

/** `/^\s*#[^\S\n]*@(?:a|b)\s*?(?:\n|$)/`: YAML's and GraphQL's `hasPragma` and `hasIgnorePragma`. */
export function hasPragmaInHashComment(text: Bytes, pragmas: [Bytes, Bytes]): boolean {
  const comment = stripPrefix(trimJsWhitespaceStart(text), "#");
  if (comment === null) return false;
  const name = stripPrefix(trimInlineWhitespaceStart(comment), "@");
  if (name === null) return false;
  const all: Lasting<Bytes[]> = [pragmas[0], pragmas[1]];
  let found: boolean = false;
  for (const item of all) {
    const rest = stripPrefixBytes(name, item);
    if (rest !== null) {
      const inlineWhitespaceStart = trimInlineWhitespaceStart(rest);
      if (inlineWhitespaceStart.length === 0 || (inlineWhitespaceStart.length >= 1 && inlineWhitespaceStart[0] === 10)) {
        found = true;
        break;
      }
    }
  }
  return found;
}

function trimInlineWhitespaceStart(text: Bytes): Bytes {
  "use inline";
  while (!startsWithText(text, "\n")) {
    const len = jsWhitespaceLen(text);
    if (len < 1) break;
    text = cut(text, len);
  }
  return text;
}

/** The first character of `text` and its length in bytes. Invalid UTF-8 decodes as U+FFFD. */
export function firstChar(text: Bytes): [u32, usize] | null {
  if (text.length === 0) return null;
  if (text.length > 0) {
    const byte = text[0];
    if (byte < 128) return [byte, 1];
  }
  const [char, len] = decode(text);
  return [char ?? 65533, len];
}

/** The same for the last character. */
export function lastChar(text: Bytes): [u32, usize] | null {
  if (text.length === 0) return null;
  if (text.length > 0) {
    const byte = text[text.length - 1];
    if (byte < 128) return [byte, 1];
  }
  const [char, len] = decodeLast(text);
  return [char ?? 65533, len];
}
