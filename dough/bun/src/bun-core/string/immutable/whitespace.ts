"use on demand";
import { Buf, listed, stripPrefix } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { containsChar, indexOfAny, indexOfCharUsize } from "../immutable.ts";
import { type Wtf8Codepoints, wtf8Codepoints, wtf8CodepointsNext } from "./wtf8-text.ts";
import { isWhitespace } from "../index.ts";
import { type Cow, CowKind } from "../../../model/alloc/borrow.ts";

/** `text.replace(/\s/g, "")`, for WTF-8. */
export function withoutJsWhitespace(text: Bytes): Cow<Bytes, Pinned<Buf>> {
  if (!text.some(x => (x >= 9 && x <= 13) || x === 32 || x >= 128)) return { kind: CowKind.Borrowed, value: text };
  const out = pinned(new Buf(text.length));
  let iterator = wtf8Codepoints(text);
  const all = pinned(new Vec<[usize, u32]>());
  for (;;) {
    const ref = new Ref<Wtf8Codepoints>(iterator);
    const result = wtf8CodepointsNext(ref);
    iterator = ref.value;
    if (result === null) break;
    all.push(result);
  }
  let points = all.all();
  for (;;) {
    const left = points;
    if (left.length > 0) points = subarray(left, 1);
    if (left.length === 0) break;
    const at = left[0][0];
    const cp = left[0][1];
    const end = points.length > 0 ? points[0][0] : text.length;
    if (!isJsWhitespace(cp)) out.add(text.subarray(at, end));
  }
  return { kind: CowKind.Owned, value: out };
}

/** ECMAScript's `LineTerminator`: LF, CR, U+2028 and U+2029. */
export function isJsLineTerminator(cp: u32): boolean {
  "use inline";
  if (cp === 10 || cp === 13 || cp === 8232 || cp === 8233) return true;
  return false;
}

/**
 * What `\s` matches: ECMAScript's `WhiteSpace` and `LineTerminator`, 25 code points.
 * Rust's `char::isWhitespace` has U+0085 and lacks U+FEFF.
 */
export function isJsWhitespace(cp: u32): boolean {
  "use inline";
  switch (cp) {
    case 9:
    case 10:
    case 11:
    case 12:
    case 13:
    case 32:
      return true;
  }
  if (cp < 128) return false;
  return isJsLineTerminator(cp) || isWhitespace(cp | 0);
}

/** The length in bytes of the character that `text` starts with, if `\s` matches it, and 0 if not. */
export function jsWhitespaceLen(text: Bytes): usize {
  // U+1680, U+2000 to U+200A, U+2028, U+2029, U+202F, U+205F, U+3000, U+FEFF
  if (text.length >= 1 && ((text[0] >= 9 && text[0] <= 13) || text[0] === ch(" "))) return 1;
  if (text.length >= 2 && text[0] === 194 && text[1] === 160) return 2;
  if (
    (text.length >= 3 && text[0] === 225 && text[1] === 154 && text[2] === 128) ||
    (text.length >= 3 &&
      text[0] === 226 &&
      text[1] === 128 &&
      ((text[2] >= 128 && text[2] <= 138) || text[2] === 168 || text[2] === 169 || text[2] === 175)) ||
    (text.length >= 3 && text[0] === 226 && text[1] === 129 && text[2] === 159) ||
    (text.length >= 3 && text[0] === 227 && text[1] === 128 && text[2] === 128) ||
    (text.length >= 3 && text[0] === 239 && text[1] === 187 && text[2] === 191)
  )
    return 3;
  return 0;
}

/** The same for the character that `text` ends with. */
export function jsWhitespaceLenBack(text: Bytes): usize {
  if (text.length >= 1 && ((text[text.length - 1] >= 9 && text[text.length - 1] <= 13) || text[text.length - 1] === ch(" "))) return 1;
  if ((text.length >= 1 && text[text.length - 1] < 128) || text.length === 0) return 0;
  if (text.length >= 2 && text[text.length - 2] === 194 && text[text.length - 1] === 160) return 2;
  if (text.length >= 3) {
    const a = text[text.length - 3];
    const b = text[text.length - 2];
    const c = text[text.length - 1];
    if (jsWhitespaceLen(listed([a, b, c])) === 3) return 3;
  }
  return 0;
}

/** `text.trimStart()` */
export function trimJsWhitespaceStart(text: Bytes): Bytes {
  "use inline";
  for (;;) {
    const len = jsWhitespaceLen(text);
    if (len < 1) break;
    text = text.subarray(len);
  }
  return text;
}

/** `text.trimEnd()` */
export function trimJsWhitespaceEnd(text: Bytes): Bytes {
  for (;;) {
    let bytes2: Bytes;
    if (text.length >= 1 && ((text[text.length - 1] >= 9 && text[text.length - 1] <= 13) || text[text.length - 1] === ch(" "))) {
      const rest = text.subarray(0, text.length - 1);
      bytes2 = rest;
    } else {
      if ((text.length >= 1 && text[text.length - 1] < 128) || text.length === 0) return text;
      const len = jsWhitespaceLenBack(text);
      if (len === 0) return text;
      bytes2 = text.subarray(0, text.length - len);
    }
    text = bytes2;
  }
}

/** `text.trim()` */
export function trimJsWhitespace(text: Bytes): Bytes {
  "use inline";
  return trimJsWhitespaceEnd(trimJsWhitespaceStart(text));
}

/** `/^\s*$/u.test(text)` */
export function isAllJsWhitespace(text: Bytes): boolean {
  "use inline";
  return trimJsWhitespaceStart(text).length === 0;
}

/**
 * The length in bytes of the line break that `text` starts with: `\r\n`, `\r`, `\n`, U+2028 or
 * U+2029. 0 if it starts with none.
 */
export function jsLineBreakLen(text: Bytes): usize {
  "use inline";
  if (text.length >= 2 && text[0] === 13 && text[1] === 10) return 2;
  if (text.length >= 1 && (text[0] === 13 || text[0] === 10)) return 1;
  if (text.length >= 3 && text[0] === 226 && text[1] === 128 && (text[2] === 168 || text[2] === 169)) return 3;
  return 0;
}

/** The same for the line break that `text` ends with. */
export function jsLineBreakLenBack(text: Bytes): usize {
  "use inline";
  if (text.length >= 2 && text[text.length - 2] === 13 && text[text.length - 1] === 10) return 2;
  if (text.length >= 1 && (text[text.length - 1] === 13 || text[text.length - 1] === 10)) return 1;
  if (
    text.length >= 3 &&
    text[text.length - 3] === 226 &&
    text[text.length - 2] === 128 &&
    (text[text.length - 1] === 168 || text[text.length - 1] === 169)
  )
    return 3;
  return 0;
}

/** Where the first line break of `text` starts, and its length in bytes. */
export function findJsLineBreak(text: Bytes): [usize, usize] | null {
  let from: usize = 0;
  for (;;) {
    if (from > text.length) return null;
    const index = indexOfAny(text.subarray(from), letters("\r\n\xe2"));
    if (index === null) return null;
    const at = from + index;
    const len = jsLineBreakLen(text.subarray(at));
    if (len === 0) from = at + 1;
    else return [at, len];
  }
}

/** `/\r\n|[\r\n  ]/u.test(text)` */
export function containsJsLineBreak(text: Bytes): boolean {
  return findJsLineBreak(text) !== null;
}

/**
 * `text.split(/\r\n|[\r\n  ]/u)`: the lines without their line breaks. There is always
 * at least one.
 */
export function jsLines(text: Bytes): JsLines {
  return new JsLines(text);
}

export class JsLines implements Value {
  constructor(readonly rest: Bytes | null) {}

  withRest(value: Bytes | null): JsLines {
    "use inline";
    return new JsLines(value);
  }
}

export function jsLinesNext(self: Ref<JsLines>): Bytes | null {
  const rest = self.value.rest;
  if (rest === null) return null;
  const jsLineBreak = findJsLineBreak(rest);
  if (jsLineBreak !== null) {
    const [at, len] = jsLineBreak;
    self.value = self.value.withRest(rest.subarray(at + len));
    return rest.subarray(0, at);
  }
  self.value = self.value.withRest(null);
  return rest;
}

/** `buf += text.replace(/\r\n?/g, "\n")` */
export function pushCrlfAsLf(buf: Pinned<Buf>, text: Bytes): void {
  let rest = text;
  for (;;) {
    const at = indexOfCharUsize(rest, 13);
    if (at === null) break;
    buf.add(rest.subarray(0, at));
    buf.push(10);
    rest = rest.subarray(at + 1);
    rest = stripPrefix(rest, "\n") ?? rest;
  }
  buf.add(rest);
}

/** `text.replace(/\r\n?/g, "\n")` */
export function crlfAsLf(text: Bytes): Cow<Bytes, Pinned<Buf>> {
  if (!containsChar(text, 13)) return { kind: CowKind.Borrowed, value: text };
  const normalized = pinned(new Buf(text.length));
  pushCrlfAsLf(normalized, text);
  return { kind: CowKind.Owned, value: normalized };
}

/**
 * The length in bytes of the character that `text` starts with, if it has the property `White_Space`
 * of Unicode, which `char::isWhitespace` and `str::trim` go by, and 0 if not. U+0085 has it and
 * `\s` does not match it; `\s` matches U+FEFF, which has it not.
 */
export function unicodeWhitespaceLen(text: Bytes): usize {
  // U+1680, U+2000 to U+200A, U+2028, U+2029, U+202F, U+205F, U+3000
  if (text.length >= 1 && ((text[0] >= 9 && text[0] <= 13) || text[0] === ch(" "))) return 1;
  if (text.length >= 2 && text[0] === 194 && (text[1] === 133 || text[1] === 160)) return 2;
  if (
    (text.length >= 3 && text[0] === 225 && text[1] === 154 && text[2] === 128) ||
    (text.length >= 3 &&
      text[0] === 226 &&
      text[1] === 128 &&
      ((text[2] >= 128 && text[2] <= 138) || text[2] === 168 || text[2] === 169 || text[2] === 175)) ||
    (text.length >= 3 && text[0] === 226 && text[1] === 129 && text[2] === 159) ||
    (text.length >= 3 && text[0] === 227 && text[1] === 128 && text[2] === 128)
  )
    return 3;
  return 0;
}

/** `str::trimStart` */
export function trimUnicodeWhitespaceStart(text: Bytes): Bytes {
  "use inline";
  for (;;) {
    const len = unicodeWhitespaceLen(text);
    if (len < 1) break;
    text = text.subarray(len);
  }
  return text;
}

/** `str::trimEnd` */
export function trimUnicodeWhitespaceEnd(text: Bytes): Bytes {
  for (;;) {
    let bytes2: Bytes;
    if (text.length >= 1 && ((text[text.length - 1] >= 9 && text[text.length - 1] <= 13) || text[text.length - 1] === ch(" "))) {
      const rest = text.subarray(0, text.length - 1);
      bytes2 = rest;
    } else {
      if ((text.length >= 1 && text[text.length - 1] < 128) || text.length === 0) return text;
      if (text.length >= 2 && text[text.length - 2] === 194 && (text[text.length - 1] === 133 || text[text.length - 1] === 160)) {
        const rest = text.subarray(0, text.length - 2);
        bytes2 = rest;
      } else {
        done3: {
          if (text.length >= 3) {
            const a = text[text.length - 3];
            const b = text[text.length - 2];
            const c = text[text.length - 1];
            const rest = text.subarray(0, text.length - 3);
            if (unicodeWhitespaceLen(listed([a, b, c])) === 3) {
              bytes2 = rest;
              break done3;
            }
          }
          return text;
        }
      }
    }
    text = bytes2;
  }
}

/** `str::trim` */
export function trimUnicodeWhitespace(text: Bytes): Bytes {
  "use inline";
  return trimUnicodeWhitespaceEnd(trimUnicodeWhitespaceStart(text));
}

/** `text.chars().all(char::isWhitespace)` */
export function isAllUnicodeWhitespace(text: Bytes): boolean {
  "use inline";
  return trimUnicodeWhitespaceStart(text).length === 0;
}
