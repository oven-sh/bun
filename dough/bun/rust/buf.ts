// `Vec<u8>` as an object whose slices last, and what is done with slices of bytes. For what tools/from-rust/exact makes.
"use on demand";
import {
  and,
  as16,
  as8,
  ch,
  clz64,
  ctz64,
  eq,
  equalBits,
  check,
  hasLatin1,
  load,
  loadBlock,
  loadPart,
  or,
  popcount64,
  shr,
  shuffle,
  simd128,
  splat8,
  load32,
  load64,
  store,
  store16,
  store32,
  store64,
  storeLatin1,
  sub,
  min8,
  nearbyBytes,
  topBits,
  u64,
  staleBytes,
  widenedBytes,
  widest,
  withLatin1,
  wrapU64,
  xor,
} from "dough";
import type { Cpu } from "dough";
import { indexOf, lastIndexOf, sameLength, skip } from "../simd/scan.ts";
import { endsWith, codePointWithReplacement, isAsciiBlank, lower, NOTHING, storeWtf8, bytesOf, upper, startsWith } from "./bytes.ts";
import type { Bytes } from "./bytes.ts";

const WORTH_CLEARING = 1024;
const roomFor = (size: usize): Bytes => (size <= WORTH_CLEARING ? new Uint8Array(size) : staleBytes(size));

/** In few sizes, so that it does for the next who asks */
export const roomForAWhile = (size: usize): Bytes => staleBytes(size >= 1 << 30 ? size : 1 << (32 - Math.clz32(size)));

export function shrunkBytes(room: Bytes, length: usize): Bytes {
  const less = roomFor(length);
  less.set(room.subarray(0, length));
  return less;
}

let roomToLend: PerThread<Bytes | null> = null;

export function lendRoom(to: Pinned<Buf>): void {
  if (to.length !== 0 || roomToLend === null) return;
  to.borrow(roomToLend);
  roomToLend = null;
}

/** A copy of what has been written, unless that is too much to keep a room for */
export function takeRoomBack(from: Pinned<Buf>): Bytes {
  if (from.room.length > 1 << 22) return from.fitted();
  roomToLend = from.room;
  return shrunkBytes(from.room, from.length);
}

export class Buf implements Value {
  room: Bytes;
  length: usize = 0;

  /** As with `Vec` */
  constructor(capacity: usize | null = null) {
    this.room = capacity === null ? nearbyBytes(64) : capacity === 0 ? NOTHING : roomFor(capacity);
  }

  /** It belongs to somebody else. */
  borrow(room: Bytes): void {
    this.room = room;
  }

  private moveTo(room: Bytes): void {
    this.room = room;
  }

  static of(bytes: Uint8Array): Buf {
    const b = new Buf(bytes.length);
    b.add(bytes);
    return b;
  }

  static ofText(text: string): Buf {
    const b = new Buf(text.length);
    b.addText(text);
    return b;
  }

  static filled(count: usize, x: u8): Buf {
    const b = new Buf(0);
    b.moveTo(x === 0 ? new Uint8Array(count) : roomFor(count).fill(x));
    b.length = count;
    return b;
  }

  static over(room: Bytes, length: usize): Buf {
    const b = new Buf();
    b.room = room;
    b.length = length;
    return b;
  }

  bytes(): Bytes {
    return this.room.subarray(0, this.length);
  }

  /** For who keeps them, and forgets this */
  fitted(): Bytes {
    return this.length * 8 < this.room.length * 7 ? shrunkBytes(this.room, this.length) : this.bytes();
  }

  clone(): Buf {
    return Buf.of(this.bytes());
  }

  moved(): Buf {
    const b = new Buf();
    b.become(this);
    return b;
  }

  /** Of one that nothing uses any more */
  takeRoomOf(other: Pinned<Buf>): void {
    if (this.length === 0 && other.room.length <= 1 << 16) this.room = other.room;
  }

  /** Leaves it empty. */
  taken(): Buf {
    const it = this.moved();
    this.become(new Buf());
    return it;
  }

  become(other: Buf): void {
    this.room = other.room;
    this.length = other.length;
  }

  private grow(more: usize): void {
    "use noinline";
    const least = this.length + more, wanted = Math.max(least > 65536 ? least + 16384 : least, this.room.length * 2, 16);
    if (wanted <= WORTH_CLEARING) return this.moveTo(widenedBytes(this.bytes(), wanted));
    const room: Bytes = staleBytes(wanted);
    room.set(this.bytes());
    this.moveTo(room);
  }

  private grown(): Bytes {
    "use cold";
    this.grow(1);
    return this.room;
  }

  reserve(more: usize): void {
    if (this.length + more > this.room.length) this.grow(more);
  }

  reserveExactly(more: usize): void {
    const wanted = this.length + more;
    if (wanted > this.room.length) this.moveTo(this.room.length === 0 ? roomFor(wanted) : widenedBytes(this.bytes(), wanted));
  }

  /** By what there is room for */
  lengthen(most: usize): void {
    this.length += Math.min(most, this.room.length - this.length);
  }

  push(x: u8): void {
    const [n, room] = [this.length, this.room];
    if (n < room.length) room[n] = x;
    else this.grown()[n] = x;
    this.length = n + 1;
  }

  pushAll<A extends u8[]>(...all: A): void {
    for (const x of all) this.push(x);
  }

  pop(): u8 {
    return this.room[--this.length];
  }

  add(bytes: Uint8Array): void {
    const n = bytes.length;
    this.reserve(n);
    const [room, at] = [this.room, this.length];
    if (n > 16) room.set(bytes, at);
    else if (n >= 8) {
      const last = load64(bytes, n - 8);
      store64(room, at, load64(bytes, 0));
      store64(room, at + n - 8, last);
    } else if (n >= 4) {
      const last = load32(bytes, n - 4);
      store32(room, at, load32(bytes, 0));
      store32(room, at + n - 4, last);
    } else if (n > 0) {
      const [middle, last] = [bytes[n >> 1], bytes[n - 1]];
      room[at] = bytes[0];
      room[at + (n >> 1)] = middle;
      room[at + n - 1] = last;
    }
    this.length = at + n;
  }

  /** The first `count` bytes of a number */
  addShort(bytes: u64, count: u8): void {
    this.reserve(8);
    store64(this.room, this.length, bytes);
    this.length += count;
  }

  addText(text: string): void {
    this.reserve(text.length);
    storeLatin1(this.room, this.length, text);
    this.length += text.length;
  }

  addDigits(x: usize): void {
    let count = 1;
    for (let rest = x; rest >= 10; rest = Math.trunc(rest / 10)) count++;
    this.reserve(count);
    for (let i = count, rest = x; i > 0; i--, rest = Math.trunc(rest / 10)) this.room[this.length + i - 1] = 48 + (rest % 10);
    this.length += count;
  }

  add16(x: u16): void {
    this.reserve(2);
    store16(this.room, this.length, x);
    this.length += 2;
  }

  add32(x: u32): void {
    this.reserve(4);
    store32(this.room, this.length, x);
    this.length += 4;
  }

  add64(x: u64): void {
    this.reserve(8);
    store64(this.room, this.length, x);
    this.length += 8;
  }

  addFromWithin(from: usize, to: usize): void {
    this.reserve(to - from);
    this.add(this.room.subarray(from, to));
  }

  truncate(length: usize): void {
    if (length < this.length) this.length = length;
  }

  resize(length: usize, x: u8): void {
    if (length > this.length) {
      this.reserve(length - this.length);
      this.room.fill(x, this.length, length);
    }
    this.length = length;
  }

  resizeWith(length: usize, make: () => u8): void {
    this.truncate(length);
    while (this.length < length) this.push(make());
  }

  splice(from: usize, to: usize, other: Buf): void {
    const rest = Buf.of(this.room.subarray(to, this.length));
    this.length = from;
    this.add(other.bytes());
    this.add(rest.bytes());
  }

  drain(from: usize, to: usize): Buf {
    const gone = Buf.of(this.bytes().subarray(from, to));
    this.cut(from, to);
    return gone;
  }

  /** It is there until something is added. */
  drainFrom(from: usize): Bytes {
    check(from <= this.length);
    const gone = this.bytes().subarray(from);
    this.length = from;
    return gone;
  }

  splitOff(at: usize): Buf {
    return this.drain(at, this.length);
  }

  cut(from: usize, to: usize): void {
    this.room.copyWithin(from, to, this.length);
    this.length -= to - from;
  }

  insert(at: usize, x: u8): void {
    this.push(x);
    this.room.copyWithin(at + 1, at, this.length - 1);
    this.room[at] = x;
  }

  remove(at: usize): u8 {
    const x = this.bytes()[at];
    this.cut(at, at + 1);
    return x;
  }

  swapRemove(at: usize): u8 {
    const all = this.bytes();
    const x = all[at];
    all[at] = this.pop();
    return x;
  }

  retain(keeps: (x: u8) => boolean): void {
    let n = 0;
    for (const x of this.bytes()) if (keeps(x)) this.room[n++] = x;
    this.length = n;
  }
}

export const zeros = (count: usize): Bytes => new Uint8Array(count);
export const unsetBytes = (count: usize): Bytes => staleBytes(count);
export function repeated(x: u8, count: usize): Bytes {
  "use inline";
  const all = zeros(count);
  all.fill(x);
  return all;
}

export function copy16(to: Uint8Array, at: usize, from: Uint8Array, start: usize): void {
  "use inline";
  store(to, at, load(simd128(), from, start));
}

export const listed = (all: u8[]): Bytes => new Uint8Array(all);

export function oneByte(a: u8): Bytes {
  "use inline";
  const all = zeros(1);
  all[0] = a;
  return all;
}

export function twoBytes(a: u8, b: u8): Bytes {
  "use inline";
  const all = zeros(2);
  all[0] = a;
  all[1] = b;
  return all;
}

export function fourBytes(a: u8, b: u8, c: u8, d: u8): Bytes {
  "use inline";
  const all = zeros(4);
  store32(all, 0, (a | (b << 8) | (c << 16) | (d << 24)) >>> 0);
  return all;
}

export function concat<A extends Bytes[]>(...parts: A): Buf {
  const all = new Buf(32);
  for (const part of parts) all.add(part);
  return all;
}

export const bytesOf8 = (x: u8): Bytes => zeros(1).fill(x);

export function bytesOf16(x: u16): Bytes {
  const bytes = zeros(2);
  store16(bytes, 0, x);
  return bytes;
}

export function bytesOf32(x: u32): Bytes {
  const bytes = zeros(4);
  store32(bytes, 0, x);
  return bytes;
}

export function bytesOf64(x: u64): Bytes {
  const bytes = zeros(8);
  store64(bytes, 0, x);
  return bytes;
}

export function stripPrefix(bytes: Bytes, text: string): Bytes | null {
  return hasLatin1(bytes, 0, text) ? bytes.subarray(text.length) : null;
}

export function stripPrefixBytes(bytes: Bytes, part: Uint8Array): Bytes | null {
  return startsWith(bytes, part) ? bytes.subarray(part.length) : null;
}

export function stripSuffixBytes(bytes: Bytes, part: Uint8Array): Bytes | null {
  return endsWith(bytes, part) ? bytes.subarray(0, bytes.length - part.length) : null;
}

export function stripSuffix(bytes: Bytes, text: string): Bytes | null {
  const at = bytes.length - text.length;
  return at >= 0 && hasLatin1(bytes, at, text) ? bytes.subarray(0, at) : null;
}

export function trimAsciiStart(bytes: Bytes): Bytes {
  let i = 0;
  while (i < bytes.length && isAsciiBlank(bytes[i])) i++;
  return bytes.subarray(i);
}

export function trimAsciiEnd(bytes: Bytes): Bytes {
  let i = bytes.length;
  while (i > 0 && isAsciiBlank(bytes[i - 1])) i--;
  return bytes.subarray(0, i);
}

export const trimAscii = (bytes: Bytes): Bytes => trimAsciiStart(trimAsciiEnd(bytes));

export function makeAsciiLowercase(bytes: Bytes): void {
  for (let i = 0; i < bytes.length; i++) bytes[i] = lower(bytes[i]);
}

export function makeAsciiUppercase(bytes: Bytes): void {
  for (let i = 0; i < bytes.length; i++) bytes[i] = upper(bytes[i]);
}

export function orderOfBytes(a: Uint8Array, b: Uint8Array): int {
  let n = 0;
  if (a.length < 8 || b.length < 8) while (n < a.length && n < b.length && a[n] === b[n]) n++;
  else {
    const bits = load64(a, 0) ^ load64(b, 0);
    n = bits !== 0n ? ctz64(bits) >> 3 : sameLength(a, b);
  }
  if (n < a.length && n < b.length) return a[n] < b[n] ? -1 : 1;
  return a.length < b.length ? -1 : a.length > b.length ? 1 : 0;
}

export const orderOfTextAndBytes = (a: string, b: Uint8Array): int =>
  withLatin1(a, bytes => orderOfBytes(bytes, b)) ?? orderOfBytes(bytesOf(a), b);

export function rotateBytes(bytes: Bytes, from: usize, to: usize, by: usize): void {
  if (from + by + 1 === to) {
    const last = bytes[to - 1];
    if (by > 0) bytes.copyWithin(from + 1, from, to - 1);
    return void (bytes[from] = last);
  }
  const first = bytes.slice(from, from + by);
  bytes.copyWithin(from, from + by, to);
  bytes.set(first, to - by);
}

export function chunkBy(bytes: Bytes, together: (a: u8, b: u8) => boolean): Lasting<Bytes[]> {
  const all: Bytes[] = [];
  let from = 0;
  for (let i = 1; i <= bytes.length; i++) {
    if (i < bytes.length && together(bytes[i - 1], bytes[i])) continue;
    all.push(bytes.subarray(from, i));
    from = i;
  }
  return all;
}

export const splitInclusive = (bytes: Bytes, ends: (x: u8) => boolean): Lasting<Bytes[]> => chunkBy(bytes, (a, _) => !ends(a));

const found = (at: int): usize | null => (at < 0 ? null : at);
export const memmem = (bytes: Bytes, what: Bytes): usize | null => found(indexOf(bytes, what, 0));
export const memrmem = (bytes: Bytes, what: Bytes): usize | null => found(lastIndexOf(bytes, what, bytes.length));
export const hasByte = (text: string, c: u8): boolean => text.includes(String.fromCharCode(c));

/** `far` goes on from 64 to a place before which there is none. */
function firstWhere(bytes: Bytes, bitsOf: (v: u8x16) => u64, far: () => int): usize | null {
  "use inline";
  const n = bytes.length;
  if (n < 16) {
    const at = ctz64(bitsOf(loadPart(simd128(), bytes, 0, n)));
    return at < n ? at : null;
  }
  for (let i = 0; i < n; i += 16) {
    i = Math.min(i === 64 ? Math.max(far(), 64) : i, n - 16);
    const bits = bitsOf(load(simd128(), bytes, i));
    if (bits !== 0n) return i + ctz64(bits);
  }
  return null;
}

function lastWhere(bytes: Bytes, bitsOf: (v: u8x16) => u64): usize | null {
  "use inline";
  const n = bytes.length;
  if (n < 16) return found(63 - clz64(bitsOf(loadPart(simd128(), bytes, 0, n)) & ((1n << u64(n)) - 1n)));
  for (let i = n - 16; i > -16; i -= 16) {
    i = Math.max(i, 0);
    const bits = bitsOf(load(simd128(), bytes, i));
    if (bits !== 0n) return i + 63 - clz64(bits);
  }
  return null;
}

function anyBits(v: u8x16, any: Bytes): u64 {
  "use inline";
  let hits = splat8(simd128(), 0);
  for (const c of any) hits = or(hits, eq(v, splat8(simd128(), c)));
  return topBits(hits);
}

function farChar(bytes: Bytes, c: u8): int {
  "use noinline";
  return widest(d => skip(d, 64, bytes.length, i => eq(load(d, bytes, i), splat8(d, c))));
}

function farAnyChar(bytes: Bytes, any: Bytes): int {
  "use noinline";
  const set = new ByteSet([]);
  for (const c of any) set.add(c);
  return widest(d => skip(d, 64, bytes.length, i => xor(set.others(d, load(d, bytes, i)), splat8(d, 255))));
}

export function indexOfChar(bytes: Bytes, c: u8): usize | null {
  "use noinline";
  return firstWhere(bytes, v => equalBits(v, splat8(simd128(), c)), () => farChar(bytes, c));
}

export function lastIndexOfChar(bytes: Bytes, c: u8): usize | null {
  "use noinline";
  return lastWhere(bytes, v => equalBits(v, splat8(simd128(), c)));
}

export function indexOfNotChar(bytes: Bytes, c: u8): usize | null {
  return firstWhere(bytes, v => equalBits(v, splat8(simd128(), c)) ^ 0xffffn, () => 64);
}

export function indexOfAnyChar(bytes: Bytes, any: Bytes): usize | null {
  return firstWhere(bytes, v => anyBits(v, any), () => farAnyChar(bytes, any));
}

export function lastIndexOfAnyChar(bytes: Bytes, any: Bytes): usize | null {
  return lastWhere(bytes, v => anyBits(v, any));
}

export function containsNewlineOrNonAsciiOrQuote(bytes: Bytes): boolean {
  const d = simd128();
  const bitsOf = (v: u8x16): u64 => topBits(or(or(v, eq(min8(v, splat8(d, 31)), v)), eq(v, splat8(d, ch('"')))));
  return firstWhere(bytes, bitsOf, () => 64) !== null;
}

function countInLong(bytes: Uint8Array, c: u8): usize {
  "use noinline";
  return widest(d => {
    let count: usize = 0;
    for (let i = 0; i + d.bytes <= bytes.length; i += d.bytes) count += popcount64(equalBits(load(d, bytes, i), splat8(d, c)));
    return count;
  });
}

export function countChar(bytes: Bytes, c: u8): usize {
  const whole = bytes.length < 256 ? 0 : bytes.length - (bytes.length % 64);
  let count = whole === 0 ? 0 : countInLong(bytes.subarray(0, whole), c), i = whole;
  for (; i + 16 <= bytes.length; i += 16) count += popcount64(topBits(eq(load(simd128(), bytes, i), splat8(simd128(), c))));
  for (; i < bytes.length; i++) if (bytes[i] === c) count++;
  return count;
}

/** A Rust string is a string with a character for each byte of its UTF-8. */
export function utf8Of(c: u32): string {
  if (c < 0x80) return String.fromCharCode(c);
  const bytes = new Uint8Array(4);
  const count = storeWtf8(bytes, c);
  let text = "";
  for (let i = 0; i < count; i++) text += String.fromCharCode(bytes[i]);
  return text;
}

export const textOf = (chars: Lasting<u32[]>): string => chars.map(utf8Of).join("");
export const withSign = (number: string): string => (number.startsWith("-") ? number : "+" + number);
export const inserted = (text: string, at: usize, more: string): string => text.slice(0, at) + more + text.slice(at);

/** What begins at `at`, and how long it is */
export function charInBytes(bytes: Uint8Array, at: usize): [u32, u8] {
  return bytes[at] < 0x80 ? [bytes[at], 1] : codePointWithReplacement(bytes.subarray(at));
}

export function charIn(text: string, at: usize): [u32, u8] {
  const first = text.charCodeAt(at);
  return first < 0x80 ? [first, 1] : codePointWithReplacement(bytesOf(text.slice(at, at + 4)));
}

/** Where that begins which ends at `end` */
export function startInBytes(bytes: Uint8Array, end: usize): usize {
  let at = end - 1;
  while (at > 0 && end - at < 4 && (bytes[at] & 0xc0) === 0x80) at--;
  return at + charInBytes(bytes, at)[1] === end ? at : end - 1;
}

export function startIn(text: string, end: usize): usize {
  let at = end - 1;
  while (at > 0 && end - at < 4 && (text.charCodeAt(at) & 0xc0) === 0x80) at--;
  return at + charIn(text, at)[1] === end ? at : end - 1;
}

export function chars(text: string): Lasting<u32[]> {
  const bytes = bytesOf(text);
  const all: u32[] = [];
  for (let i = 0; i < bytes.length;) {
    const [c, count] = codePointWithReplacement(bytes.subarray(i));
    all.push(c);
    i += count;
  }
  return all;
}

export function encodeUtf16(text: string): Lasting<u16[]> {
  const all: u16[] = [];
  for (const c of chars(text)) {
    if (c < 0x10000) all.push(c);
    else all.push(0xd800 + (((c - 0x10000) >>> 10) & 0x3ff), 0xdc00 + (c & 0x3ff));
  }
  return all;
}

const BITS = listed([1, 2, 4, 8, 16, 32, 64, 128, 1, 2, 4, 8, 16, 32, 64, 128]);

/** For each low half of a byte, a bit for each high half: of those below 128, and then of the others. */
export class ByteSet {
  readonly rows: Inline<Uint8Array, 32> = new Uint8Array(32);

  constructor(ranges: [u8, u8][]) {
    for (const [first, last] of ranges) for (let c = first; c <= last; c++) this.add(c);
  }

  add(c: u8): void {
    this.rows[(c & 15) | ((c >> 7) << 4)] |= 1 << ((c >> 4) & 7);
  }

  static of(text: string): ByteSet {
    const ranges: [u8, u8][] = [];
    for (const c of bytesOf(text)) ranges.push([c, c]);
    return new ByteSet(ranges);
  }

  /** All ones for what is not a member. */
  others<W extends Width>(d: Cpu<W>, v: U8<W>): U8<W> {
    "use inline";
    const index = and(v, splat8(d, 0x8f));
    const row = or(shuffle(loadBlock(d, this.rows, 0), index), shuffle(loadBlock(d, this.rows, 16), xor(index, splat8(d, 0x80))));
    return eq(and(row, shuffle(loadBlock(d, BITS, 0), and(as8(shr(as16(v), 4)), splat8(d, 15)))), splat8(d, 0));
  }

  prefixLength(text: Bytes): usize {
    const d = simd128();
    let i = 0;
    for (; i + 16 <= text.length; i += 16) {
      const bits = topBits(this.others(d, load(d, text, i)));
      if (bits !== 0n) return i + ctz64(bits);
    }
    while (i < text.length && (this.rows[(text[i] & 15) | ((text[i] >> 7) << 4)] & (1 << ((text[i] >> 4) & 7))) !== 0) i++;
    return i;
  }
}

const WORD = new ByteSet([
  [ch("a"), ch("z")],
  [ch("A"), ch("Z")],
  [ch("0"), ch("9")],
  [ch("_"), ch("_")],
  [ch("$"), ch("$")],
  [127, 255],
]);
const DOUBLED = ByteSet.of("&+-./<=>|");
const OPERATOR = ByteSet.of("&+-./<=>|!%*^");

function classified<W extends Width>(d: Cpu<W>, text: Bytes): [u64, u64] {
  let blank: u64 = 0n;
  let noWord: u64 = 0n;
  let noOperator: u64 = 0n;
  let equals: u64 = 0n;
  let second: u64 = 0n;
  for (let i = 0; i < 64; i += d.bytes) {
    const ahead = load(d, text, i);
    const v = load(d, text, i + 1);
    const pair = (a: u8, b: u8) => and(eq(ahead, splat8(d, a)), eq(v, splat8(d, b)));
    const less = sub(v, splat8(d, 1));
    const pairs = or(or(pair(ch("-"), ch(">")), pair(ch("/"), ch("*"))), or(pair(ch(":"), ch(">")), pair(ch("<"), ch(":"))));
    blank |= wrapU64(equalBits(min8(less, splat8(d, 31)), less) << u64(i));
    noWord |= wrapU64(topBits(WORD.others(d, v)) << u64(i));
    noOperator |= wrapU64(topBits(OPERATOR.others(d, v)) << u64(i));
    equals |= wrapU64(equalBits(v, splat8(d, ch("="))) << u64(i));
    second |= wrapU64((topBits(pairs) | (equalBits(ahead, v) & wrapU64(~topBits(DOUBLED.others(d, v))))) << u64(i));
  }
  return [wrapU64(~blank), second | (equals & wrapU64(~wrapU64(noOperator << 1n))) | wrapU64(~(noWord | wrapU64(noWord << 1n)))];
}

/** Of the 64 bytes behind the first: which are not blank, and which go on with a token of C. */
export const classifyC = (text: Bytes): [u64, u64] => widest(d => classified(d, text));
