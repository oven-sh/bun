"use dough";
"use on demand";
import { ctz64, load64, wrapU64 } from "dough";

export const enum Is {
  /** RFC 9110 `tchar` */
  Token = 1,
  Method = 2,
  AboveSpace = 4,
  Visible = 8,
  /** All but the control characters other than the tab */
  Content = 16,
  ContentOrDelete = 32,
  /** All but CR, LF and NUL */
  Relaxed = 64,
  /** RFC 9110 `qdtext` */
  Quoted = 128,
}

const classes = new Uint8Array(256);
for (let c = 1; c < 256; c++) {
  const isLetter = (c | 32) >= 97 && (c | 32) <= 122;
  const isContent = c === 9 || (c >= 32 && c !== 127);
  if (isLetter || (c >= 48 && c <= 57) || "!#$%&'*+-.^_`|~".includes(String.fromCharCode(c))) classes[c] |= Is.Token;
  if (isLetter || c === 45) classes[c] |= Is.Method;
  if (c > 32) classes[c] |= c < 127 ? Is.AboveSpace | Is.Visible : Is.AboveSpace;
  if (isContent) classes[c] |= c === 34 || c === 92 ? Is.Content : Is.Content | Is.Quoted;
  if (isContent || c === 127) classes[c] |= Is.ContentOrDelete;
  if (c !== 10 && c !== 13) classes[c] |= Is.Relaxed;
}

export function is(c: u8, kind: u8): boolean {
  return (classes[c] & kind) !== 0;
}

/** Where the bytes of that kind end. */
export function skip(bytes: Uint8Array, from: usize, kind: u8): usize {
  "use inline";
  let i = Math.min(from, bytes.length);
  while (i < bytes.length && (classes[bytes[i]] & kind) !== 0) i++;
  return i;
}

/** The same for a kind that has all of `least` to 126. */
export function skipLong(bytes: Uint8Array, from: usize, kind: u8, least: u64): usize {
  "use inline";
  let i = Math.min(from, bytes.length);
  for (;;) {
    while (i + 8 <= bytes.length) {
      const x = load64(bytes, i);
      const odd = wrapU64(((x - least) | x | (x + 0x0101010101010101n)) & 0x8080808080808080n);
      if (odd !== 0n) {
        i = Math.min(i + (ctz64(odd) >> 3), bytes.length);
        break;
      }
      i += 8;
    }
    if (i >= bytes.length || (classes[bytes[i]] & kind) === 0) return i;
    i++;
  }
}
export const FROM_SPACE = 0x2020202020202020n;
export const ABOVE_SPACE = 0x2121212121212121n;

export function lower(c: u8): u8 {
  return c >= 65 && c <= 90 ? c + 32 : c;
}

export function ascii(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/** `word` is in lower case. */
export function spells(bytes: Uint8Array, from: usize, to: usize, word: Uint8Array): boolean {
  if (to - from !== word.length) return false;
  for (let i = 0, at = from; i < word.length; i++, at++) if (at >= bytes.length || lower(bytes[at]) !== word[i]) return false;
  return true;
}

export function startsWith(bytes: Uint8Array, from: usize, word: Uint8Array): boolean {
  for (let i = 0, at = from; i < word.length; i++, at++) if (at >= bytes.length || bytes[at] !== word[i]) return false;
  return true;
}

export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let i = 0;
  for (; i + 8 <= a.length; i += 8) if (load64(a, i) !== load64(b, i)) return false;
  for (; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** All that there is from `from` on is the beginning of `word`. */
export function mayBecome(bytes: Uint8Array, from: usize, word: Uint8Array): boolean {
  for (let i = 0, at = from; at < bytes.length; i++, at++) if (i >= word.length || bytes[at] !== word[i]) return false;
  return true;
}

export function skipBlanks(bytes: Uint8Array, from: usize, to: usize): usize {
  "use inline";
  let i = from;
  while (i < to && i < bytes.length && (bytes[i] === 32 || bytes[i] === 9)) i++;
  return i;
}

export function trimBlanks(bytes: Uint8Array, from: usize, to: usize): usize {
  "use inline";
  let i = Math.min(to, bytes.length);
  while (i > from && (bytes[i - 1] === 32 || bytes[i - 1] === 9)) i--;
  return i;
}

/** Where the element of a list that begins at `from` ends. */
export function nextComma(bytes: Uint8Array, from: usize, to: usize): usize {
  let i = from;
  while (i < to && i < bytes.length && bytes[i] !== 44) i++;
  return i;
}

/** -1 if it is not a number, or too large. */
export function decimal(bytes: Uint8Array, from: usize, to: usize): int {
  let n = 0;
  for (let i = from; i < to && i < bytes.length; i++) {
    const digit = bytes[i] - 48;
    if (digit < 0 || digit > 9 || n > 900719925474098) return -1;
    n = n * 10 + digit;
  }
  return to - from > 18 ? -1 : n;
}

/** -1 from `high * 1e9 + low` on. What is too much to be counted does not arrive either. */
function decimalBelow(bytes: Uint8Array, from: usize, to: usize, high: int, low: int): int {
  let start = from;
  while (start < to && start < bytes.length && bytes[start] === 48) start++;
  const exact = decimal(bytes, start, to);
  if (exact >= 0 || to < 16 || to < start + 16 || to > start + 20) return exact;
  const above = decimal(bytes, start, to - 9), below = decimal(bytes, to - 9, to);
  return above < 0 || below < 0 || above > high || (above === high && below >= low) ? -1 : Number.MAX_SAFE_INTEGER;
}

export function lengthOfRequest(bytes: Uint8Array, from: usize, to: usize): int {
  return to - from > 18 ? -1 : decimalBelow(bytes, from, to, 576460752, 303423488);
}

export function lengthOfResponse(bytes: Uint8Array, from: usize, to: usize): int {
  return from < to ? decimalBelow(bytes, from, to, 18446744073, 709551616) : -1;
}
