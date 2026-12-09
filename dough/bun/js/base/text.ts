// What the parser and the printer need of bun_core::strings and bun_core::fmt
import { and, as16, as8, ch, ctz64, eq, equalBits, load, or, popcount64, shr, shuffle, simd128, splat8, topBits, u64, u8x16 } from "dough";
import {
  Cursor,
  Vec8,
  decodeWtf8,
  decodeWtf8Rune,
  display,
  hasCode,
  isAsciiDigit,
  isSpaceSeparator,
  isText,
  startsWithText,
  storeWtf8,
  wtf8SequenceLength,
} from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { isIdContinue, isIdStart } from "./identifier.ts";

export type Units = Lasting<Uint16Array>;
export const NO_UNITS: Units = new Uint16Array(0);
export const kept16 = (units: Uint16Array): Units => units.slice();
export const utf8Of = (text: string): Bytes => new TextEncoder().encode(text);

export function isIdentifierStart(c: int): boolean {
  if (c > 0x7f) return c < 0x10ffff && isIdStart(c);
  return (c >= ch("a") && c <= ch("z")) || (c >= ch("A") && c <= ch("Z")) || c === ch("_") || c === ch("$");
}

export function isIdentifierPart(c: int): boolean {
  if (c > 0x7f) return c < 0x10ffff && isIdContinue(c);
  return c >= 0 && isAsciiPart(c);
}

function isAsciiPart(c: Int<0, 255>): boolean {
  "use inline";
  return c < 128 && (((c < 64 ? 0x03ff001000000000n : 0x07fffffe87fffffen) >> u64(c & 63)) & 1n) !== 0n;
}

/** Where the letters, digits, `_` and `$` from `from` on end */
export function endOfAsciiName(text: Uint8Array, from: usize): usize {
  "use inline";
  const d = simd128();
  const byHigh = u8x16(0, 0, 1, 2, 4, 8, 4, 16, 0, 0, 0, 0, 0, 0, 0, 0);
  const byLow = u8x16(26, 30, 30, 30, 31, 30, 30, 30, 30, 30, 28, 4, 4, 4, 4, 12);
  let i = from;
  for (; i + d.bytes <= text.length; i += d.bytes) {
    const v = load(d, text, i);
    const high = and(as8(shr(as16(v), 4)), splat8(d, 15));
    const others = equalBits(and(shuffle(byHigh, high), shuffle(byLow, v)), splat8(d, 0));
    if (others !== 0n) return i + ctz64(others);
  }
  while (i < text.length && isAsciiPart(text[i])) i++;
  return i;
}

export function endOfBlanks(text: Uint8Array, from: usize): usize {
  "use inline";
  const d = simd128();
  let i = from;
  for (; i + d.bytes <= text.length; i += d.bytes) {
    const v = load(d, text, i);
    const others = topBits(or(eq(v, splat8(d, ch(" "))), eq(v, splat8(d, ch("\t"))))) ^ 0xffffn;
    if (others !== 0n) return i + ctz64(others);
  }
  while (i < text.length && (text[i] === ch(" ") || text[i] === ch("\t"))) i++;
  return i;
}

export const isWhitespace = (c: i32): boolean =>
  c === 9 || c === 0xb || c === 0xc || c === 0x20 || c === 0xfeff || (c > 0 && isSpaceSeparator(c));

function isIdentifierUpTo(text: Uint8Array, most: i32): boolean {
  const end = endOfAsciiName(text, 0);
  if (end >= text.length) return end > 0 && !isAsciiDigit(text[0]);
  if (text[end] < 0x80) return false;
  const cursor = new Cursor();
  if (!cursor.advance(text) || cursor.c > most || !isIdentifierStart(cursor.c)) return false;
  while (cursor.advance(text)) if (cursor.c > most || !isIdentifierPart(cursor.c)) return false;
  return true;
}

export const isIdentifier = (text: Uint8Array): boolean => isIdentifierUpTo(text, 0x10ffff);
export const isBmpIdentifier = (text: Uint8Array): boolean => isIdentifierUpTo(text, 0xffff);

/** Half of a pair stands for itself. */
export function codePointAt(units: Uint16Array, i: usize): u32 {
  const c = units[i];
  if ((c & 0xfc00) !== 0xd800 || i + 1 >= units.length || (units[i + 1] & 0xfc00) !== 0xdc00) return c;
  return 0x10000 + ((c & 0x3ff) << 10) + (units[i + 1] & 0x3ff);
}

export function isIdentifierUtf16(text: Uint16Array): boolean {
  for (let i = 0; i < text.length;) {
    const c = codePointAt(text, i);
    if (!(i === 0 ? isIdentifierStart(c) : isIdentifierPart(c))) return false;
    i += c > 0xffff ? 2 : 1;
  }
  return text.length > 0;
}

export function toUtf8(units: Uint16Array): Vec8 {
  const out = new Vec8(units.length + 16);
  for (let i = 0; i < units.length;) {
    const c = codePointAt(units, i);
    out.commit(storeWtf8(out.spare(4), c >= 0xd800 && c <= 0xdfff ? 0xfffd : c));
    i += c > 0xffff ? 2 : 1;
  }
  return out;
}

export function toUtf16(bytes: Uint8Array): Units {
  const text = display(bytes);
  const units = new Uint16Array(text.length);
  for (let i = 0; i < units.length; i++) units[i] = text.charCodeAt(i);
  return units;
}

export function isSameAsUtf8(units: Uint16Array, bytes: Uint8Array): boolean {
  if (units.length > bytes.length) return false;
  let j = 0;
  for (let i = 0; i < units.length;) {
    if (j >= bytes.length) return false;
    const c = codePointAt(units, i);
    const count = wtf8SequenceLength(bytes[j]);
    if ((count === 1 && c > 0x7f) || decodeWtf8Rune(bytes.subarray(j), count) !== c) return false;
    i += c > 0xffff ? 2 : 1;
    j += count;
  }
  return j === bytes.length;
}

export const isSame16 = (a: Uint16Array, b: Uint16Array): boolean => a.length === b.length && a.every((c, i) => c === b[i]);
export const isSameWidened = (a: Uint16Array, b: Uint8Array): boolean => a.length === b.length && a.every((c, i) => c === b[i]);

export function orderOf<A extends Uint8Array | Uint16Array>(a: A, b: A): int {
  for (let i = 0; i < a.length && i < b.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return a.length < b.length ? -1 : a.length > b.length ? 1 : 0;
}

/** The code point at `at`, which is not ASCII, or -1 if the text ends in it. */
export function multibyteAt(contents: Uint8Array, at: usize): i32 {
  "use noinline";
  const count = wtf8SequenceLength(contents[at]);
  if (count === 1) return contents[at];
  if (at + count > contents.length) return -1;
  const c = decodeWtf8Rune(contents.subarray(at), count);
  return c < 0 ? 0xfffd : c;
}

export const isNegative = (x: number): boolean => x < 0 || Object.is(x, -0);
export const saturatedUSIZE = (x: number): usize => (x > 0 ? (Math.trunc(Math.min(x, 140737488355327)) as usize) : 0);
export const saturatedTimes16 = (x: i64): i64 => (x > 0x7ffffffffffffffn ? 0x7fffffffffffffffn : x * 16n);
export const popcount32 = (x: u32): int => popcount64(u64(x));

export function filledBytes(count: usize, c: u8): Bytes {
  const bytes = new Uint8Array(count);
  bytes.fill(c);
  return bytes;
}

export function trimLeft<A extends Uint8Array>(text: A, unwanted: string): View<A> {
  let start = 0;
  while (start < text.length && hasCode(unwanted, text[start])) start++;
  return text.subarray(start) as View<A>;
}

export function trim<A extends Uint8Array>(text: A, unwanted: string): View<A> {
  let end = text.length;
  while (end > 0 && hasCode(unwanted, text[end - 1])) end--;
  return trimLeft(text.subarray(0, end), unwanted) as View<A>;
}

const hex4 = (unit: u32): string => unit.toString(16).toUpperCase().padStart(4, "0");
export const bmpEscape = (c: u32): string => "\\u" + hex4(c);
export const pairEscape = (c: u32): string => bmpEscape(0xd800 + (((c - 0x10000) >>> 10) & 0x3ff)) + bmpEscape(0xdc00 + (c & 0x3ff));

export function decodeOr(bytes: Uint8Array, count: u8, otherwise: i32): i32 {
  const c = count === 0 ? -1 : decodeWtf8Rune(bytes, count);
  return c < 0 ? otherwise : c;
}

export function peekCodePoints(bytes: Bytes, at: usize, count: usize): Bytes {
  let end = at;
  for (let i = 0; i < count && end < bytes.length && end + wtf8SequenceLength(bytes[end]) <= bytes.length; i++)
    end += wtf8SequenceLength(bytes[end]);
  return bytes.subarray(at, end);
}

export function startsWithWord(input: Uint8Array, prefix: string): boolean {
  if (!startsWithText(input, prefix)) return false;
  if (input.length <= prefix.length) return true;
  const next = input.subarray(prefix.length);
  return !isIdentifierPart(decodeWtf8Rune(next, wtf8SequenceLength(next[0])));
}

export const isAllWhitespace = (text: Uint8Array): boolean => text.every(c => c === 0x20 || (c >= 9 && c <= 13));
export const isCharBoundary = (c: u8): boolean => (c & 0xc0) !== 0x80;

export function countOf(text: Uint8Array, c: u8): usize {
  let count = 0;
  for (const x of text) if (x === c) count++;
  return count;
}

export function lastIndexOfText(text: Uint8Array, wanted: string): int {
  for (let i = text.length - wanted.length; i >= 0; i--) if (startsWithText(text, wanted, i)) return i;
  return -1;
}

export function concatenated(parts: Bytes[]): Bytes {
  const all = new Vec8();
  for (const part of parts) all.add(part);
  return all.finish();
}

export const STRICT_MODE_RESERVED_WORDS = "implements interface let package private protected public static yield".split(" ");

export function isStrictModeReservedWord(s: Uint8Array): boolean {
  switch (s.length) {
    case 3:
      return isText(s, "let");
    case 5:
      return isText(s, "yield");
    case 6:
      return isText(s, "public") || isText(s, "static");
    case 7:
      return isText(s, "package") || isText(s, "private");
    case 9:
      return isText(s, "interface") || isText(s, "protected");
    case 10:
      return isText(s, "implements");
  }
  return false;
}

/** With an underscore for each run of what cannot be in an identifier */
export function validIdentifier(name: Uint8Array): string {
  const cursor = new Cursor();
  if (!cursor.advance(name)) return "_";
  let start = 0;
  if (isIdentifierStart(cursor.c)) {
    while (start === 0 && cursor.advance(name)) if (!isIdentifierPart(cursor.c)) start = cursor.i;
    if (start === 0) return decodeWtf8(name);
  }
  let text = start > 0 ? decodeWtf8(name.subarray(0, start)) : "_";
  let needsGap = false;
  const rest = name.subarray(start);
  for (const at = new Cursor(); at.advance(rest); needsGap = !isIdentifierPart(at.c)) {
    if (isIdentifierPart(at.c)) text += (needsGap ? "_" : "") + String.fromCodePoint(at.c);
  }
  return needsGap ? text + "_" : text;
}

const HEX = "0123456789ABCDEF";
export const hexDigit = (n: u32): u8 => HEX.charCodeAt(n & 15) & 0x7f;

export function addBmpEscape(out: Vec8, c: u32): void {
  out.addText("\\u");
  for (let shift = 12; shift >= 0; shift -= 4) out.push(hexDigit(c >>> shift));
}

export function addPairEscape(out: Vec8, c: u32): void {
  addBmpEscape(out, 0xd7c0 + (c >>> 10));
  addBmpEscape(out, 0xdc00 | (c & 0x3ff));
}
