// Slices and vectors of bytes. Where Rust has a `&'static [u8]` there is a string, with a character for each byte.
import {
  ch,
  check,
  hasLatin1,
  hasRoomFor,
  load,
  load32,
  load64,
  nearbyBytes,
  offsetWithin,
  simd128,
  splat8,
  store,
  storeLatin1,
  TextBuilder,
  validUtf8,
  withUtf8,
} from "dough";
import { pairIn, sameLength } from "../simd/scan.ts";

export type Bytes = Lasting<Uint8Array>;
export const NOTHING: Bytes = new Uint8Array(0);

export function bytesOf(text: string): Bytes {
  const bytes = new Uint8Array(text.length);
  storeLatin1(bytes, 0, text);
  return bytes;
}

export function bytesNear(text: string): Bytes {
  "use inline";
  const near = nearbyBytes(32);
  if (text.length > near.length) return bytesOf(text);
  storeLatin1(near, 0, text);
  return near.subarray(0, text.length);
}

/** `&bytes[from..to]` */
export function cut(bytes: Bytes, from: int, to: int = bytes.length): Bytes {
  "use inline";
  check(from >= 0 && from <= to && to <= bytes.length);
  return bytes.subarray(from, to);
}

export function kept(bytes: Uint8Array): Bytes {
  return bytes.slice();
}

export function display(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
}

/** UTF-8 in which surrogates are encoded like other code points. */
export function decodeWtf8(bytes: Uint8Array): string {
  const valid = validUtf8(bytes);
  if (valid !== null) return valid;
  const text = new TextBuilder();
  for (let i = 0; i < bytes.length;) {
    const count = wtf8SequenceLength(bytes[i]);
    const c = decodeWtf8Rune(bytes.subarray(i), count);
    text.addCodePoint(c < 0 || (count === 1 && c >= 0x80) ? 0xfffd : c);
    i += c < 0 ? 1 : count;
  }
  return text.finish();
}

const LONGEST = 4294967296;

export function needRoomFor(size: int): void {
  if (size > LONGEST || !hasRoomFor(size)) throw new RangeError("Out of memory");
}

export class Vec8 implements Value {
  private room: Uint8Array;
  private used: usize = 0;

  constructor(capacity: usize = 0) {
    this.room = new Uint8Array(capacity);
  }

  static of(bytes: Uint8Array): Vec8 {
    const v = new Vec8(bytes.length);
    v.add(bytes);
    return v;
  }

  get length(): usize {
    return this.used;
  }

  private grow(more: usize): void {
    "use noinline";
    const size = Math.max(this.used + more, Math.min(this.room.length * 2, LONGEST), 16);
    needRoomFor(size);
    const room = new Uint8Array(size);
    room.set(this.view());
    this.room = room;
  }

  reserve(more: usize): void {
    if (this.used + more > this.room.length) this.grow(more);
  }

  /** What is behind the end, to be written to before `commit` is called */
  spare(least: usize): View<Uint8Array> {
    this.reserve(least);
    return this.room.subarray(this.used);
  }

  commit(count: usize): void {
    this.used = Math.min(this.used + count, this.room.length);
  }

  resize(length: usize, b: u8): void {
    if (length > this.used) this.spare(length - this.used).fill(b, 0, length - this.used);
    this.used = length;
  }

  push(b: u8): void {
    const at = this.used;
    if (at >= this.room.length) return this.growAndPush(b);
    this.room[at] = b;
    this.used = at + 1;
  }

  private growAndPush(b: u8): void {
    "use noinline";
    this.grow(1);
    this.room[this.used++] = b;
  }

  /** `part` is likely to be short, and somewhere in `whole`, of which more can be read than is needed. */
  addPartOf(whole: Uint8Array, part: Uint8Array): void {
    const from = offsetWithin(whole, part);
    const at = this.used;
    if (from < 0 || part.length > 32 || from + 32 > whole.length || at + 32 > this.room.length) return this.add(part);
    const d = simd128();
    const first = load(d, whole, from);
    const second = load(d, whole, from + 16);
    store(this.room, at + 16, second);
    store(this.room, at, first);
    this.used = at + part.length;
  }

  addTimes(b: u8, count: usize): void {
    const at = this.used;
    if (count > 32 || at + 32 > this.room.length) return this.resize(at + count, b);
    const all = splat8(simd128(), b);
    store(this.room, at + 16, all);
    store(this.room, at, all);
    this.used = at + count;
  }

  add(bytes: Uint8Array): void {
    this.reserve(bytes.length);
    this.room.set(bytes, this.used);
    this.used += bytes.length;
  }

  addText(text: string): void {
    "use inline";
    this.reserve(text.length);
    this.used = storeLatin1(this.room, this.used, text);
  }

  addUtf8(text: string): void {
    withUtf8(text, bytes => this.add(bytes));
  }

  pop(): u8 | undefined {
    return this.used > 0 ? this.room[--this.used] : undefined;
  }

  /** 0 if there is none */
  last(): u8 {
    return this.used > 0 ? this.room[this.used - 1] : 0;
  }

  beforeLast(): u8 {
    return this.used > 1 ? this.room[this.used - 2] : 0;
  }

  insert(at: usize, b: u8): void {
    this.push(b);
    this.room.copyWithin(at + 1, at, this.used - 1);
    this.room[at] = b;
  }

  truncate(length: usize): void {
    this.used = Math.min(this.used, length);
  }

  view(): View<Uint8Array> {
    return this.room.subarray(0, this.used);
  }

  copy(): Vec8 {
    return Vec8.of(this.view());
  }

  finish(this: Own<Vec8>): Bytes {
    const all: Bytes = this.room;
    return all.subarray(0, this.used);
  }

  exactly(this: Own<Vec8>): Uint8Array {
    return this.used === this.room.length ? this.room : this.view().slice();
  }
}

export function isSame(a: Uint8Array, b: Uint8Array): boolean {
  "use inline";
  return a.length === b.length && isSameAsLong(a, b);
}

function isSameAsLong(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  const n = a.length;
  if (n >= 8) {
    if (n >= 128) return sameLength(a, b) === n;
    for (let i = 0; i + 8 < n; i += 8) if (load64(a, i) !== load64(b, i)) return false;
    return load64(a, n - 8) === load64(b, n - 8);
  }
  if (n >= 4) return load32(a, 0) === load32(b, 0) && load32(a, n - 4) === load32(b, n - 4);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function startsWith(bytes: Uint8Array, part: Uint8Array, at: usize = 0): boolean {
  return at + part.length <= bytes.length && isSame(bytes.subarray(at, at + part.length), part);
}

export function endsWith(bytes: Uint8Array, part: Uint8Array): boolean {
  return part.length <= bytes.length && isSame(bytes.subarray(bytes.length - part.length), part);
}

export function startsWithText(bytes: Uint8Array, text: string, at: usize = 0): boolean {
  "use inline";
  return hasLatin1(bytes, at, text);
}

export function endsWithText(bytes: Uint8Array, text: string): boolean {
  return text.length <= bytes.length && startsWithText(bytes, text, bytes.length - text.length);
}

export function isText(bytes: Uint8Array, text: string): boolean {
  "use inline";
  return bytes.length === text.length && startsWithText(bytes, text);
}

/** `text` is in lower case. */
export function isTextInAnyCase(bytes: Uint8Array, text: string): boolean {
  if (bytes.length !== text.length) return false;
  for (let i = 0; i < bytes.length; i++) if (lower(bytes[i]) !== text.charCodeAt(i)) return false;
  return true;
}

export function indexOfText(bytes: Uint8Array, text: string): int {
  const apart = text.length - 1;
  if (apart < 0 || apart >= bytes.length) return apart < 0 ? 0 : -1;
  const fits = (at: int): boolean => apart === 0 || startsWithText(bytes, text, at);
  return pairIn(bytes, 1, 0, bytes.length - apart, text.charCodeAt(0), text.charCodeAt(apart), apart, fits);
}

export function hasCode(text: string, c: u16): boolean {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === c) return true;
  return false;
}

export function trimmed<A extends Uint8Array>(bytes: A, unwanted: string): View<A> {
  let start = 0;
  let end = bytes.length;
  while (start < end && hasCode(unwanted, bytes[start])) start++;
  while (end > start && hasCode(unwanted, bytes[end - 1])) end--;
  return bytes.subarray(start, end) as View<A>;
}

export function isAllAscii(bytes: Uint8Array): boolean {
  let i = 0;
  for (; i + 8 <= bytes.length; i += 8) if ((load64(bytes, i) & 0x8080808080808080n) !== 0n) return false;
  for (; i < bytes.length; i++) if (bytes[i] >= 0x80) return false;
  return true;
}

export const isAsciiDigit = (c: u32): boolean => c >= ch("0") && c <= ch("9");
export const isAsciiUpper = (c: u32): boolean => c >= ch("A") && c <= ch("Z");
export const isAsciiLower = (c: u32): boolean => c >= ch("a") && c <= ch("z");
export const isAsciiLetter = (c: u32): boolean => isAsciiUpper(c) || isAsciiLower(c);
export const isAsciiAlphanumeric = (c: u32): boolean => isAsciiLetter(c) || isAsciiDigit(c);
export const isAsciiHexDigit = (c: u32): boolean => isAsciiDigit(c) || (c >= ch("a") && c <= ch("f")) || (c >= ch("A") && c <= ch("F"));
export const isAsciiGraphic = (c: u32): boolean => c > ch(" ") && c < 0x7f;
export const isAsciiBlank = (c: u32): boolean => c === ch(" ") || c === ch("\t") || c === ch("\n") || c === ch("\f") || c === ch("\r");
export const lower = (c: u8): u8 => (isAsciiUpper(c) ? c | 0x20 : c);
export const upper = (c: u8): u8 => (isAsciiLower(c) ? c & 0xdf : c);
export const isSameLowered = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((c, i) => lower(c) === lower(b[i]));
export const isScalar = (c: u32): boolean => c < 0xd800 || (c > 0xdfff && c <= 0x10ffff);

export function isSpaceSeparator(c: u32): boolean {
  return c === 0x20 || c === 0xa0 || c === 0x1680 || (c >= 0x2000 && c <= 0x200a) || c === 0x202f || c === 0x205f || c === 0x3000;
}

export function escapeControlChars(bytes: Uint8Array): string {
  let out = "";
  for (const text of display(bytes)) {
    const c = text.charCodeAt(0);
    const isShown = c >= 0x20 && (c < 0x7f || c > 0x9f) && (c < 0x2028 || c > 0x202e) && (c < 0x2066 || c > 0x2069);
    if (isShown) out += text;
    else if ("\n\r\t".includes(text)) out += JSON.stringify(text).slice(1, 3);
    else out += c < 0x80 ? "\\x" + c.toString(16).padStart(2, "0") : "\\u" + c.toString(16).padStart(4, "0");
  }
  return out;
}

export function decodeSurrogatePair(lead: u16, trail: u16): u32 | null {
  return (lead & 0xfc00) === 0xd800 && (trail & 0xfc00) === 0xdc00 ? 0x10000 + ((lead & 0x3ff) << 10) + (trail & 0x3ff) : null;
}

export function hexDigitValue(c: u32): u8 | null {
  if (isAsciiDigit(c)) return c - ch("0");
  return isAsciiHexDigit(c) ? ((c | 0x20) - ch("a") + 10) & 15 : null;
}

/** Surrogates like the others. It says how many bytes it has written. */
export function storeWtf8(into: Uint8Array, c: u32): Int<1, 4> {
  if (c < 0x80) {
    into[0] = c;
    return 1;
  }
  const count = c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  into[0] = (0xff00 >> count) | (c >>> (6 * (count - 1)));
  for (let i = 1; i < count; i++) into[i] = 0x80 | ((c >>> (6 * (count - 1 - i))) & 63);
  return count;
}

export function encodeUtf8(c: u32, into: Uint8Array): View<Uint8Array> {
  return into.subarray(0, storeWtf8(into, c));
}

export function wtf8SequenceLength(first: u8): Int<1, 4> {
  return first >= 0xf0 && first <= 0xf7 ? 4 : first >= 0xe0 && first <= 0xef ? 3 : first >= 0xc0 && first <= 0xdf ? 2 : 1;
}

/** The code point that the first `count` bytes make, or -1. */
export function decodeWtf8Rune(bytes: Uint8Array, count: u8): Int<-1, 0x10ffff> {
  if (count > bytes.length) return -1;
  if (count === 1) return bytes[0];
  let c = bytes[0] & (0x7f >> count);
  for (let k = 1; k < count; k++) {
    if ((bytes[k] & 0xc0) !== 0x80) return -1;
    c = (c << 6) | (bytes[k] & 63);
  }
  return c < (count === 2 ? 0x80 : count === 3 ? 0x800 : 0x10000) || c > 0x10ffff ? -1 : c;
}

/** Where the first sequence that is not UTF-8 begins, or -1. */
export function invalidUtf8At(bytes: Uint8Array): int {
  for (let i = 0; i < bytes.length;) {
    if (i + 8 <= bytes.length && (load64(bytes, i) & 0x8080808080808080n) === 0n) {
      i += 8;
      continue;
    }
    const count = wtf8SequenceLength(bytes[i]);
    const c = decodeWtf8Rune(bytes.subarray(i), count);
    if (c < 0 || !isScalar(c) || (count === 1 && c >= 0x80)) return i;
    i += count;
  }
  return -1;
}

/** The code point that `bytes` begin with and its length, or U+FFFD and the length of what could have begun one. */
export function codePointWithReplacement(bytes: Uint8Array): [u32, u8] {
  const first = bytes[0];
  const count = first >= 0xc2 && first <= 0xf4 ? wtf8SequenceLength(first) : 1;
  if (count === 1) return [first < 0x80 ? first : 0xfffd, 1];
  let c = first & (0x7f >> count);
  for (let k = 1; k < count; k++) {
    const least = k > 1 ? 0x80 : first === 0xe0 ? 0xa0 : first === 0xf0 ? 0x90 : 0x80;
    const most = k > 1 ? 0xbf : first === 0xed ? 0x9f : first === 0xf4 ? 0x8f : 0xbf;
    if (k >= bytes.length || bytes[k] < least || bytes[k] > most) return [0xfffd, k];
    c = (c << 6) | (bytes[k] & 63);
  }
  return [c >>> 0, count];
}

/** What is between the separators. */
export class Parts implements Value {
  private rest: View<Uint8Array> | null;

  constructor(
    all: View<Uint8Array>,
    private readonly separator: string,
  ) {
    this.rest = all;
  }

  next(): View<Uint8Array> | null {
    const rest = this.rest;
    if (rest === null) return null;
    const at = indexOfText(rest, this.separator);
    this.rest = at < 0 ? null : rest.subarray(at + this.separator.length);
    return at < 0 ? rest : rest.subarray(0, at);
  }
}

export function codePoints(text: string): u32[] {
  const all: u32[] = [];
  for (const c of text) all.push(c.codePointAt(0)!);
  return all;
}

/** Where an iteration over code points is. */
export class Cursor implements Value {
  constructor(
    public i: u32 = 0,
    public width: u8 = 0,
    public c: i32 = 0,
  ) {}

  advance(bytes: Uint8Array): boolean {
    "use inline";
    const at = this.i + this.width;
    if (at >= bytes.length) return false;
    const first = bytes[at];
    this.i = at;
    if (first >= 0x80) return this.decode(bytes.subarray(at));
    this.c = first;
    this.width = 1;
    return true;
  }

  private decode(rest: Uint8Array): boolean {
    const count = wtf8SequenceLength(rest[0]);
    const c = decodeWtf8Rune(rest, count);
    this.c = c < 0 ? 0xfffd : c;
    this.width = c < 0 ? 1 : count;
    return true;
  }

  copy(): Cursor {
    return new Cursor(this.i, this.width, this.c);
  }

  become(other: Own<Cursor>): void {
    this.i = other.i;
    this.width = other.width;
    this.c = other.c;
  }
}

export function encodeJsonString(out: Vec8, bytes: Uint8Array): void {
  if (bytes.every(c => c >= 0x20 && c < 0x7f && c !== ch('"') && c !== ch("\\"))) {
    out.push(ch('"'));
    out.add(bytes);
    out.push(ch('"'));
  } else out.addUtf8(JSON.stringify(decodeWtf8(bytes)).replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029"));
}
