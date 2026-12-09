// What Bun has in C++, by the names that tools/from-rust/exact gives it.
import { ch, latin1, load64, roomOnStack, stackGuard, TextBuilder } from "dough";
import { decodeGroups, decodeLoosely, Digits, encode, encodedLength } from "../simd/base64.ts";
import { sameLength } from "../simd/scan.ts";
import { byteBitsFrom, markAll, oddBlocksFrom } from "../simd/stops.ts";
import { asciiLength, isUtf8 } from "../simd/utf8.ts";
import { Buf, countChar, lastIndexOfChar } from "./buf.ts";
import { codePointWithReplacement, display, invalidUtf8At, isAsciiDigit, lower } from "./bytes.ts";
import type { Bytes } from "./bytes.ts";
import * as search from "./search.ts";
import { xxHash32, XxHash64, xxHash64 } from "../hash/xxhash.ts";
import * as ansi from "../text/ansi.ts";
import { stringWidth, widthByCodePoint } from "../text/width.ts";

export function hasStack(): boolean {
  try {
    stackGuard();
    return true;
  } catch {
    return false;
  }
}

export const stackLeft = (): usize => roomOnStack();

export const markStops = (text: Bytes, planes: Bytes, size: usize): void => markAll(text, planes, size);
export const oddBlocksAt = (text: Bytes, from: usize): u64 => oddBlocksFrom(text, from);

export const byteBitsAt = (text: Bytes, from: usize, byte: u8): u64 => byteBitsFrom(text, from, byte);

/** All ones if it is not there */
export const wordAt = (bytes: Bytes, at: u32): u64 => (at + 8 <= bytes.length ? load64(bytes, at) : 0xffffffffffffffffn);

export { deepenStack } from "../sys/depth.ts";

const found = (at: int): usize | null => (at < 0 ? null : at);
export const indexOfInterestingCharacterInStringLiteral = (text: Bytes, quote: u8): usize | null =>
  found(search.indexOfInterestingInString(text, quote));
export const indexOfInterestingCharacterInMultilineComment = (text: Bytes): usize | null => found(search.indexOfInterestingInComment(text));
export const indexOfNewlineOrNonAsciiOrHashOrAt = (text: Bytes): usize | null => found(search.indexOfNewlineOrNonAsciiOrHashOrAt(text));
export const indexOfSpaceOrNewlineOrNonAscii = (text: Bytes): usize | null => found(search.indexOfSpaceOrNewlineOrNonAscii(text, 0));

export function indexOfNeedsEscapeForJavascriptString(text: Bytes, quote: u8): u32 | null {
  const at = search.indexOfNeedsEscape(text, quote);
  return at < 0 ? null : at;
}

export function indexOfNewlineOrNonAscii(text: Bytes): usize | null {
  const at = search.indexOfNewlineOrNonAscii(text, 0);
  return at === text.length ? null : at;
}

export const nextSuspect = (text: Bytes, from: usize, lastSpace: u8): usize => search.nextSuspect(text, from, lastSpace);
export const countTokenStarts = (text: Bytes): usize => search.countTokenStarts(text);

export const lastIndexOfSlash = (path: Bytes): usize | null => lastIndexOfChar(path, ch("/"));
export const countSlashes = (path: Bytes): usize => countChar(path, ch("/"));
export const commonPrefixLength = (a: Bytes, b: Bytes): usize => sameLength(a, b);

export function indexOfUntidySlash(path: Bytes): usize | null {
  for (let i = 0; i + 1 < path.length; i++) {
    if (path[i] !== ch("/")) continue;
    let end = i + 1;
    while (end < path.length && end < i + 3 && path[end] === ch(".")) end++;
    if (end === path.length || path[end] === ch("/")) return i;
  }
  return null;
}

export const isAscii = (bytes: Uint8Array): boolean => asciiLength(bytes) === bytes.length;

/** It does not look much further than that. */
export function validUtf8Length(bytes: Uint8Array): usize {
  for (let at: usize = 0, size: usize = 64; at < bytes.length; size = Math.min(size * 4, 1 << 20)) {
    let end = Math.min(at + size, bytes.length);
    for (let i = 0; i < 3 && end < bytes.length && (bytes[end] & 0xc0) === 0x80; i++) end--;
    const wrong = isUtf8(bytes.subarray(at, end)) ? -1 : invalidUtf8At(bytes.subarray(at));
    if (wrong >= 0) return at + wrong;
    at = end;
  }
  return bytes.length;
}

export const invalidUtf8Length = (bytes: Uint8Array): usize => (bytes.length === 0 ? 0 : codePointWithReplacement(bytes)[1]);

/** With U+FFFD for what is not */
export function addAsUtf8(to: Pinned<Buf>, bytes: Uint8Array): void {
  if (invalidUtf8At(bytes) < 0) to.add(bytes);
  else to.addText(asUtf8(bytes));
}

export function asUtf8(bytes: Uint8Array): string {
  if (invalidUtf8At(bytes) < 0) return latin1(bytes);
  const all = new TextBuilder();
  for (let at = 0; at < bytes.length;) {
    const end = at + validUtf8Length(bytes.subarray(at));
    all.add(latin1(bytes.subarray(at, end)));
    if (end < bytes.length) all.add("\xef\xbf\xbd");
    at = end + invalidUtf8Length(bytes.subarray(end));
  }
  return all.finish();
}

export function isSameInAnyCase(a: Uint8Array, b: Uint8Array, checksLength: boolean): boolean {
  if (checksLength ? a.length !== b.length : b.length < a.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (lower(a[i]) !== lower(b[i])) return false;
    if (a[i] === 0) break;
  }
  return true;
}

export const base64Length = (length: usize, isForUrls: i32): usize => encodedLength(length, isForUrls === 0);

export function base64Encode(bytes: Uint8Array, out: Uint8Array, isForUrls: i32): usize {
  encode(bytes, out, isForUrls === 0 ? Digits.Standard : Digits.Url);
  return base64Length(bytes.length, isForUrls);
}

export const newXxHash64 = (seed: u64): XxHash64 => new XxHash64(seed);
export const addToXxHash64 = (to: XxHash64, bytes: Bytes): void => to.add(bytes);
export const digestXxHash64 = (it: XxHash64): u64 => it.digest();
export const xxhash32 = (seed: u32, bytes: Bytes): u32 => xxHash32(seed, bytes);
export const xxHash64Of = (seed: u64, bytes: Bytes): u64 => xxHash64(seed, bytes);
export const widthOfUtf8 = (text: Bytes): usize => stringWidth(display(text), false, false);

export const base64DecodeGroups = (text: Uint8Array, out: Uint8Array, isForUrls: boolean): usize =>
  decodeGroups(text, out, isForUrls ? Digits.Url : Digits.Standard);
export const base64DecodeLoosely = (text: Uint8Array, out: Uint8Array): usize => decodeLoosely(text, out);

export const indexOfEscape = (text: Uint8Array, from: usize): usize => ansi.indexOfEscape(text, from);
export const endOfEscapes = (text: Uint8Array, from: usize): usize => ansi.consumeAnsi(text, from);

/** The length of the longest start that is no wider */
export function indexAtWidth(text: Bytes, most: usize): usize {
  let fits: usize = 0;
  for (let end = 1; end <= text.length; end++) {
    if (end < text.length && (text[end] & 0xc0) === 0x80) continue;
    if (widthByCodePoint(display(text.subarray(0, end)), false, false) > most) break;
    fits = end;
  }
  return fits;
}


export function storeNumber(into: Bytes, x: number): usize {
  if (!(x >= 0 && x < 1e9 && x === Math.trunc(x))) return storeText(into, String(x));
  let rest: u32 = x >>> 0, length: u32 = 1;
  for (let left = rest; left >= 10; left = Math.trunc(left / 10)) length++;
  for (let at = length; at > 0; at--, rest = Math.trunc(rest / 10)) into[at - 1] = 48 + (rest % 10);
  return length;
}


export function storeText(into: Bytes, text: string): usize {
  for (let i = 0; i < text.length; i++) into[i] = text.charCodeAt(i);
  return text.length;
}

/** Of the decimal number that `text` begins with */
export function lengthOfNumber(text: Bytes): usize {
  const digitsFrom = (at: usize): usize => {
    while (at < text.length && isAsciiDigit(text[at])) at++;
    return at;
  };
  const signFrom = (at: usize): usize => (at < text.length && (text[at] === ch("-") || text[at] === ch("+")) ? at + 1 : at);
  const start = signFrom(0);
  const dot = digitsFrom(start);
  const end = dot < text.length && text[dot] === ch(".") ? digitsFrom(dot + 1) : dot;
  if (dot === start && end <= dot + 1) return 0;
  if (end === text.length || lower(text[end]) !== ch("e")) return end;
  const exponent = signFrom(end + 1);
  return digitsFrom(exponent) > exponent ? digitsFrom(exponent) : end;
}

export function copyAsciiPrefix(from: Bytes, to: Bytes): usize {
  const count = asciiLength(from.subarray(0, Math.min(from.length, to.length)));
  to.set(from.subarray(0, count));
  return count;
}
