"use on demand";
"use among threads";
import { Buf, makeAsciiUppercase, stripPrefix, zeros } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, cut, isAsciiAlphanumeric, lower } from "../../../rust/bytes.ts";
import { isAscii } from "../../../rust/highway.ts";
import { fromU32, isDigit, toDigit } from "../../../rust/integers.ts";
import { isAsciiPunctuation } from "../../../rust/rare.ts";
import { inCase } from "../../../rust/texts.ts";
import { partitionPoint, pinned } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { ch, latin1, letters } from "dough";
import { indexOfAny, splitAny } from "../../bun-core/string/immutable.ts";
import { pushCodepointWtf8 } from "../../bun-core/string/immutable/unicode.ts";
import { isJsWhitespace } from "../../bun-core/string/immutable/whitespace.ts";
import { decodeEntityToUtf8, isUnicodePunctuation } from "../../md/helpers.ts";

export function isIn(table: Lasting<[u32, u32][]>, c: u32): boolean {
  const after = partitionPoint(table, 0, table.length, range => range[0] <= c);
  if (after <= 0) return false;
  const at = after - 1;
  return at < table.length && c <= table[at][1];
}

export const enum CharacterClass {
  Whitespace,
  Punctuation,
  Other,
}

/** micromark's `classifyCharacter`. `null` is the start or the end of the text. */
export function classify(c: u32 | null): CharacterClass {
  if (c === null) return CharacterClass.Whitespace;
  if (c !== null && isJsWhitespace(c)) return CharacterClass.Whitespace;
  if (c !== null && isUnicodePunctuation(c)) return CharacterClass.Punctuation;
  return CharacterClass.Other;
}

/** micromark's `decodeNumericCharacterReference` */
function numericCharacter(code: u32): u32 {
  "use inline";
  const isBad =
    code < 9 ||
    code === 11 ||
    (13 < code && code < 32) ||
    (126 < code && code < 160) ||
    (code >= 64976 && code <= 65007) ||
    (code & 0xffff) >= 65534;
  if (isBad) return 65533;
  return fromU32(code) ?? 65533;
}

/**
 * The length of the character reference that `text` starts with: `&amp;`, `&#38;` or `&#x26;`. The decoded character
 * is appended to `out`.
 */
export function characterReference(text: Bytes, out: Pinned<Buf> | null): usize | null {
  const body = stripPrefix(text, "&");
  if (body === null) return null;
  const number = stripPrefix(body, "#");
  if (number !== null) {
    let digits: Bytes;
    let radix: u32;
    let max: usize;
    let prefix: usize;
    if (number.length > 0 && (number[0] === ch("x") || number[0] === ch("X"))) {
      digits = cut(number, 1);
      radix = 16;
      max = 6;
      prefix = 3;
    } else {
      digits = number;
      radix = 10;
      max = 7;
      prefix = 2;
    }
    let count = 0;
    for (const digit of digits) {
      if (!isDigit(digit, radix)) break;
      count++;
    }
    if (count === 0 || count > max || !(count < digits.length && digits[count] === ch(";"))) return null;
    if (out !== null) {
      let code: u32 = 0;
      for (let i = 0; i < count; i++) code = ((Math.imul(code, radix) >>> 0) + (toDigit(digits[i], radix) ?? 0)) >>> 0;
      pushCodepointWtf8(out, numericCharacter(code));
    }
    return prefix + count + 1;
  }
  let count = 0;
  for (const item of body) {
    if (!isAsciiAlphanumeric(item)) break;
    count++;
  }
  if (count === 0 || count > 31 || !(count < body.length && body[count] === ch(";"))) return null;
  const decoded = zeros(8);
  const decoded2 = decodeEntityToUtf8(cut(text, 0, count + 2), decoded);
  if (decoded2 === null) return null;
  if (out !== null) out.add(decoded2);
  return count + 2;
}

/** micromark's `decodeString`: `text` with its backslash escapes and character references decoded. */
export function unescape(text: Bytes, out: Pinned<Buf>): void {
  let rest = text;
  for (;;) {
    const at = indexOfAny(rest, letters("\\&"));
    if (at === null) break;
    out.add(cut(rest, 0, at));
    rest = cut(rest, at);
    if (rest.length >= 2 && rest[0] === ch("\\")) {
      const escaped = rest[1];
      if (isAsciiPunctuation(escaped)) {
        out.push(escaped);
        rest = cut(rest, 2);
        continue;
      }
    }
    const len = characterReference(rest, out);
    if (len !== null) {
      rest = cut(rest, len);
    } else {
      out.push(rest[0]);
      rest = cut(rest, 1);
    }
  }
  out.add(rest);
}

/** `text.toLowerCase()` */
export function pushLowercase(text: Bytes, out: Pinned<Buf>): void {
  "use inline";
  if (isUtf8(text)) {
    const text2 = latin1(text);
    if (!isAscii(bytesOf(text2))) {
      out.addText(inCase(text2, false));
      return;
    }
  }
  for (const item of text) out.push(lower(item));
}

/** micromark's `normalizeIdentifier`: collapses whitespace and ignores case. */
export function normalizeIdentifier(text: Bytes): Buf {
  const collapsed = pinned(new Buf(text.length));
  const iterator = splitAny(text, letters("\t\n\r "));
  for (let word = iterator.next(); word !== null; word = iterator.next()) {
    if (word.length === 0) continue;
    if (collapsed.length !== 0) collapsed.push(ch(" "));
    collapsed.add(word);
  }
  const bytes = collapsed.bytes();
  if (isUtf8(bytes)) {
    const text = latin1(bytes);
    if (!isAscii(bytesOf(text))) return Buf.ofText(inCase(inCase(text, false), true));
  }
  makeAsciiUppercase(collapsed.bytes());
  return collapsed.moved();
}
