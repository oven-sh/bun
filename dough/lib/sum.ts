import { $bytesOf, $bytesOfUnits, $clz64, $longerTextNew, $textNew } from "./primitives.ts";
import { fixed } from "./array.ts";
import { placeOf } from "./memory.ts";
import { $half, as8, Cpu, expand, load, loadPart, low, or, simd128, simd256, simd512, splat64, splat8, store, storePart, u64x2 } from "./simd.ts";

/** A number stands for its digits. */
type Piece = string | i32;

const LONGEST = 64;
const TOO_LONG = 1000;

function sizeOf(p: Piece): Int<0, 2147483647> {
  "use inline";
  if (typeof p === "string") return p instanceof Str8 ? p.length : TOO_LONG;
  if (p < 10000) return p < 0 ? TOO_LONG : p < 1000 ? 8 - ($clz64($fewDigits(p)) >> 3) : 4;
  return p < 1000000 ? (p < 100000 ? 5 : 6) : p < 10000000 ? 7 : p < 100000000 ? 8 : TOO_LONG;
}

/** What comes before `at` may be overwritten. */
function put(sum: Str8, at: int, p: Piece, size: int): void {
  "use inline";
  if (typeof p !== "string") $writeBefore($bytesOf(sum.chars), at + size, p >>> 0, size);
  else if (p instanceof Str8) $copyBytes(sum, at, p, 0, size);
}

function textOf(p: Piece): string {
  return typeof p === "string" ? p : $intText(p);
}

function slowSum(a: Piece, b: Piece, c: Piece): string {
  "use noinline";
  return slowTexts(textOf(a), textOf(b), textOf(c));
}

function slowTexts(first: string, second: string, last: string): string {
  "use noinline";
  if (first.length + second.length + last.length <= LONGEST && (first instanceof Rope || second instanceof Rope || last instanceof Rope)) {
    return texts3($flat(first), $flat(second), $flat(last));
  }
  return first.length > last.length ? $concat(first, $concat(second, last)) : $concat($concat(first, second), last);
}

function digitsOf(p: i32): U8<128> {
  "use inline";
  return as8(u64x2($fewDigits(p as Int<0, 99999999>), 0n));
}

function placedFew(p: Piece, at: int): U8<128> {
  "use inline";
  return typeof p === "string" ? $placedFew($bytesOf((p as Str8).chars), at) : $shifted(digitsOf(p), at);
}

function placedSome(w: Cpu<256>, p: Piece, at: int): U8<256> {
  "use inline";
  return typeof p === "string" ? $placedSome(w, $bytesOf((p as Str8).chars), at) : $movedIn(w, digitsOf(p), at);
}

function placedMany(d: Cpu<512>, p: Piece, at: int): U8<512> {
  "use inline";
  if (typeof p === "string") return $placed(d, $bytesOf((p as Str8).chars), at);
  const digits = $fewDigits(p as Int<0, 99999999>);
  return expand(d, as8(splat64(d, digits)), wrapU64((255n >> u64($clz64(digits) >> 3)) << u64(at & 63)));
}

function textFrom(all: U8<512>, length: Int<0, 64>): Str8 {
  "use inline";
  const sum = new Str8(length);
  storePart($bytesOf(sum.chars), 0, all, length);
  return sum;
}

function some2(w: Cpu<256>, a: Piece, b: Piece, i: int, length: Int<0, 32>): Str8 {
  return $longerTextNew(or(placedSome(w, a, 0), placedSome(w, b, i)), length);
}

function some3(w: Cpu<256>, a: Piece, b: Piece, c: Piece, i: int, j: int, length: Int<0, 32>): Str8 {
  return $longerTextNew(or(or(placedSome(w, a, 0), placedSome(w, b, i)), placedSome(w, c, j)), length);
}

function many3(d: Cpu<512>, a: Piece, b: Piece, c: Piece, i: int, j: int, length: Int<0, 64>): Str8 {
  return textFrom(or(or(placedMany(d, a, 0), placedMany(d, b, i)), placedMany(d, c, j)), length);
}

function some5(w: Cpu<256>, a: Piece, b: Piece, c: Piece, x: Piece, y: Piece, i: int, j: int, k: int, l: int, length: Int<0, 32>): Str8 {
  return $longerTextNew(or(or(or(placedSome(w, a, 0), placedSome(w, b, i)), placedSome(w, c, j)), or(placedSome(w, x, k), placedSome(w, y, l))), length);
}

function many5(d: Cpu<512>, a: Piece, b: Piece, c: Piece, x: Piece, y: Piece, i: int, j: int, k: int, l: int, length: Int<0, 64>): Str8 {
  return textFrom(or(or(or(placedMany(d, a, 0), placedMany(d, b, i)), placedMany(d, c, j)), or(placedMany(d, x, k), placedMany(d, y, l))), length);
}

export function sum2(a: Piece, b: Piece): string {
  "use noinline";
  "use repeatable";
  const i = sizeOf(a);
  const length = i + sizeOf(b);
  if (length >= 2 && length <= 16) return $textNew(or(placedFew(a, 0), placedFew(b, i)), length);
  if (typeof a === "string" && a.length > LONGEST) return $concat(a, textOf(b));
  const wide = simd256();
  return wide !== null && length > 16 && length <= 32 ? some2(wide, a, b, i, length) : sum3(a, b, "");
}

export function sum3(a: Piece, b: Piece, c: Piece): string {
  "use noinline";
  "use repeatable";
  const i = sizeOf(a);
  const j = i + sizeOf(b);
  const length = j + sizeOf(c);
  if (length < 2 || length > LONGEST) return slowSum(a, b, c);
  if (length <= 16) return $textNew(or(or(placedFew(a, 0), placedFew(b, i)), placedFew(c, j)), length);
  const wide = simd256(), widest = simd512();
  if (wide !== null && length <= 32) return some3(wide, a, b, c, i, j, length);
  if (widest !== null) return many3(widest, a, b, c, i, j, length);
  const sum = new Str8(length);
  put(sum, j, c, length - j);
  put(sum, i, b, j - i);
  put(sum, 0, a, i);
  return sum;
}

export function texts3(a: string, b: string, c: string): string {
  "use noinline";
  "use repeatable";
  const w = simd256(), d = simd512();
  const length = a.length + b.length + c.length;
  if (length < 2 || length > LONGEST || !(a instanceof Str8 && b instanceof Str8 && c instanceof Str8)) return slowTexts(a, b, c);
  if (length <= 16) return $textNew(or(or(placedFew(a, 0), placedFew(b, a.length)), placedFew(c, a.length + b.length)), length);
  if (w !== null && length <= 32) return some3(w, a, b, c, a.length, a.length + b.length, length);
  if (d !== null) return $maskedSum(d, a, b, c, length);
  const sum = new Str8(length), room = $bytesOf(sum.chars);
  $copySome(room, 0, $bytesOf(a.chars));
  $copySome(room, a.length, $bytesOf(b.chars));
  $copySome(room, a.length + b.length, $bytesOf(c.chars));
  return sum;
}

declare function $sameWord(a: unknown, b: unknown): boolean;

/** What has been added up lately: three texts and their sum, by where they are */
let lately: Fixed<string> | null = null;
/** So many more may be looked for in vain. Below zero, nothing is looked for until it is back at zero. */
let patience: i32 = 16;

/** It may be what has come of the same ones before. */
export function texts3Again(a: string, b: string, c: string): string {
  "use noinline";
  "use repeatable";
  if (patience < 0) {
    if (++patience === 0) patience = 16;
    return texts3(a, b, c);
  }
  const sums = (lately ??= fixed<string>(256, "")), at = ((placeOf(a) ^ placeOf(b) ^ (placeOf(c) >>> 1)) & 63) * 4;
  if ($sameWord(sums[at + 1], b) && $sameWord(sums[at], a) && $sameWord(sums[at + 2], c)) {
    if (patience < 256) patience += 3;
    return sums[at + 3];
  }
  patience = patience === 0 ? -2048 : patience - 1;
  const sum = texts3(a, b, c);
  if (sum.length > LONGEST) return sum;
  sums[at] = a;
  sums[at + 1] = b;
  sums[at + 2] = c;
  return (sums[at + 3] = sum);
}

export function sum5(a: Piece, b: Piece, c: Piece, d: Piece, e: Piece): string {
  "use noinline";
  "use repeatable";
  const i = sizeOf(a);
  const j = i + sizeOf(b);
  const k = j + sizeOf(c);
  const l = k + sizeOf(d);
  const length = l + sizeOf(e);
  if (length < 2 || length > LONGEST) return i > length - l ? sum3(a, b, sum3(c, d, e)) : sum2(sum2(sum3(a, b, c), d), e);
  if (length <= 16) return $textNew(or(or(or(placedFew(a, 0), placedFew(b, i)), placedFew(c, j)), or(placedFew(d, k), placedFew(e, l))), length);
  const wide = simd256(), widest = simd512();
  if (wide !== null && length <= 32) return some5(wide, a, b, c, d, e, i, j, k, l, length);
  if (widest !== null) return many5(widest, a, b, c, d, e, i, j, k, l, length);
  const sum = new Str8(length);
  put(sum, l, e, length - l);
  put(sum, k, d, l - k);
  put(sum, j, c, k - j);
  put(sum, i, b, j - i);
  put(sum, 0, a, i);
  return sum;
}

/** If all are narrow, and it is not long. What a part writes beyond its end is overwritten by the next. */
export function sumOf(count: int, part: (i: int) => unknown): string | null {
  "use inline";
  let length = 0;
  for (let i = 0; i < count; i++) {
    const p = part(i);
    if (!(p instanceof Str8) || p.length > 128) return null;
    length += p.length;
  }
  if (length < 2 || length > 128) return null;
  if (length <= 16) {
    let all = splat8(simd128(), 0);
    for (let i = 0, at = 0; i < count; i++) {
      const from = $bytesOf((part(i) as Str8).chars);
      all = or(all, $placedFew(from, at));
      at += from.length;
    }
    return $textNew(all, length);
  }
  const sum = new Str8(length), room = $bytesOf(sum.chars);
  for (let i = 0, at = 0; i < count; i++) {
    const from = $bytesOf((part(i) as Str8).chars);
    if (from.length <= 16 && at + 16 <= room.length) store(room, at, loadPart(simd128(), from, 0, from.length));
    else $copySome(room, at, from);
    at += from.length;
  }
  return sum;
}

function putAll<T, S extends Str8 | Str16>(sum: S, parts: T[], separator: string): S {
  "use inline";
  const between = $baseOf(separator);
  let at = 0;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (typeof p !== "string") continue;
    if (i > 0 && separator.length > 0) {
      $copyChars(sum, at, between, $startOf(separator), separator.length);
      at += separator.length;
    }
    if (sum instanceof Str8 && p instanceof Str8 && p.length <= 32) $copyFew($bytesOf(sum.chars), at, $bytesOf(p.chars), 0, p.length);
    else if (sum instanceof Str16 && p instanceof Str16 && p.length <= 16) $copyFew($bytesOfUnits(sum.chars), at * 2, $bytesOfUnits(p.chars), 0, p.length * 2);
    else $copyChars(sum, at, $baseOf(p), $startOf(p), p.length);
    at += p.length;
  }
  return sum;
}

function joinAny<T>(parts: T[], separator: string): string | null {
  "use noinline";
  let length = 0;
  let isWide = separator instanceof Str16 || separator instanceof WideRope;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (typeof p !== "string") return null;
    length += p.length + separator.length;
    if (length > 0x3fffffff) return null;
    isWide ||= p instanceof Str16 || p instanceof WideRope;
  }
  length -= separator.length;
  if (length < 2 || parts.length < 2) return null;
  return isWide ? putAll<T, Str16>(new Str16(length), parts, separator) : putAll<T, Str8>(new Str8(length), parts, separator);
}

function putSome<W>(d: Cpu<W>, to: Uint8Array, from: Uint8Array): void {
  "use inline";
  const count = from.length, n = d.bytes;
  check(count >= n && to.length === count);
  for (let i = 0; i + n < count; i += n) store(to, i, load(d, from, i));
  store(to, count - n, load(d, from, count - n));
}

/** What follows may be overwritten. */
function putBytes<W>(d: Cpu<W>, room: Uint8Array, at: u32, bytes: Uint8Array): u32 {
  "use inline";
  const count = bytes.length;
  check(at + count <= room.length);
  if (count <= 16 && at + 16 <= room.length) store(room, at, loadPart(simd128(), bytes, 0, count));
  else if (count <= 32) $copyFew(room, at, bytes, 0, count);
  else if (at + d.bytes <= room.length && count <= d.bytes) store(room, at, loadPart(d, bytes, 0, count));
  else if (count <= d.bytes) storePart(room, at, loadPart(d, bytes, 0, count), count);
  else if (count > 1024) room.set(bytes, at);
  else putSome(d, room.subarray(at, at + count), bytes);
  return at + count;
}

/** If each has one. */
function putUnits<T>(room: Uint8Array, parts: T[]): boolean {
  for (let i = 0; i < parts.length && i < room.length; i++) {
    const chars = (parts[i] as Str8).chars;
    if (chars.length !== 1) return false;
    room[i] = chars[0];
  }
  return true;
}

function joinNarrow<T>(d: Cpu<256>, parts: T[], separator: Str8): string | null {
  let length = 0;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!(p instanceof Str8) || length > 0x1fffffff) return joinAny<T>(parts, separator);
    length += p.length + separator.length;
  }
  length -= separator.length;
  if (length < 2 || length > 0x3fffffff) return null;
  const sum = new Str8(length);
  const room = $bytesOf(sum.chars);
  if (length === parts.length && separator.length === 0 && putUnits<T>(room, parts)) return sum;
  let at: u32 = 0;
  for (let i = 0; i < parts.length; i++) {
    if (i > 0 && separator.length > 0) at = putBytes(d, room, at, $bytesOf(separator.chars));
    at = putBytes(d, room, at, $bytesOf((parts[i] as Str8).chars));
  }
  return sum;
}

function joinWide<T>(d: Cpu<256>, parts: T[]): string | null {
  let length = 0;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!(p instanceof Str16) || length > 0x1fffffff) return joinAny<T>(parts, "");
    length += p.length;
  }
  if (length > 0x3fffffff) return null;
  const sum = new Str16(length);
  const room = $bytesOfUnits(sum.chars);
  let at: u32 = 0;
  for (let i = 0; i < parts.length; i++) at = putBytes(d, room, at, $bytesOfUnits((parts[i] as Str16).chars));
  return sum;
}

function joinFewNarrow<T>(w: Cpu<256>, parts: T[], separator: Str8): string | null {
  if (separator.length > 8) return joinNarrow<T>(w, parts, separator);
  const between = $placedFew($bytesOf(separator.chars), 0);
  let all = splat8(w, 0);
  let at = -separator.length;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!(p instanceof Str8) || at + separator.length + p.length > 32) return joinNarrow<T>(w, parts, separator);
    if (i > 0) all = or(all, $movedIn(w, between, at));
    at += separator.length;
    all = or(all, $placedSome(w, $bytesOf(p.chars), at));
    at += p.length;
  }
  if (at < 2 || at > 32) return null;
  return at <= 16 ? $textNew(low(all), at) : $longerTextNew(all, at);
}

function joinFewWide<T>(d: Cpu<512>, parts: T[]): string | null {
  let all = splat8(d, 0);
  let length = 0;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!(p instanceof Str16) || length + p.length > 32) return joinWide<T>($half(d), parts);
    all = or(all, $placed(d, $bytesOfUnits(p.chars), length * 2));
    length += p.length;
  }
  check(length <= 32);
  const sum = new Str16(length);
  storePart($bytesOfUnits(sum.chars), 0, all, length * 2);
  return sum;
}

function joinShortWide<T>(w: Cpu<256>, parts: T[]): string | null {
  let all = splat8(w, 0);
  let length = 0;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (!(p instanceof Str16) || p.length > 8 || length + p.length > 16) return joinWide<T>(w, parts);
    all = or(all, $movedIn(w, loadPart(simd128(), $bytesOfUnits(p.chars), 0, p.length * 2), length * 2));
    length += p.length;
  }
  if (length < 8 || length > 16) return joinWide<T>(w, parts);
  const sum = new Str16(length);
  const room = $bytesOfUnits(sum.chars);
  store(room, length * 2 - 16, $sixteenAt(all, length * 2 - 16));
  store(room, 0, low(all));
  return sum;
}

export function joinTexts<T>(parts: T[], separator: string): string | null {
  "use inline";
  const w = simd256(), d = simd512();
  if (w === null || parts.length < 2 || !(separator instanceof Str8)) return joinAny<T>(parts, separator);
  if (separator.length === 0 && parts[0] instanceof Str16) return parts.length > 8 ? joinWide<T>(w, parts) : d !== null ? joinFewWide<T>(d, parts) : joinShortWide<T>(w, parts);
  return parts.length <= 8 ? joinFewNarrow<T>(w, parts, separator) : joinNarrow<T>(w, parts, separator);
}

/** A copy makes it when it has to. */
export function textBetween(units: Str8 | Str16, from: u32, to: u32): string {
  "use noinline";
  "use repeatable";
  return units instanceof Str8 ? units.text(from, to) : units.text(from, to);
}

/** A copy knows. */
export function isConstant(n: u32): boolean {
  "use noinline";
  return n > 0x7fffffff;
}

export function textWith(d: Cpu<256>, units: Str8, from: u32, to: u32): string {
  "use inline";
  const count = to - from;
  if (count < 2 || count > 64 || count === units.length) return units.text(from, to);
  return $partOfBytes(d, $bytesOf(units.chars), from, count);
}

function replacing<W>(d: Cpu<W>, units: Str8, begin: u32, end: u32, spans: Uint32Array, count: u32, step: u32, by: Str8, length: Int<2, 1073741823>): string {
  const all = $bytesOf(units.chars);
  const sum = new Str8(length);
  const room = $bytesOf(sum.chars);
  let at: u32 = 0;
  let done = begin;
  let i = 0;
  const n = d.bytes;
  check(count <= spans.length);
  if (by.length <= n) {
    const instead = loadPart(d, $bytesOf(by.chars), 0, by.length);
    for (; i + 1 < count; i += step) {
      const size = spans[i] - done;
      const after = at + size;
      if (size < 0 || done + n > all.length || at + n > room.length || after + n > room.length) break;
      store(room, at, load(d, all, done));
      if (size > n) putSome(d, room.subarray(at, after), all.subarray(done, done + size));
      store(room, after, instead);
      at = (after + by.length) >>> 0;
      done = spans[i + 1];
    }
  }
  for (; i + 1 < count; i += step) {
    at = putBytes(d, room, at, all.subarray(done, spans[i]));
    if (by.length > 0) at = putBytes(d, room, at, $bytesOf(by.chars));
    done = spans[i + 1];
  }
  check(putBytes(d, room, at, all.subarray(done, end)) === length);
  return sum;
}

export function withSpansReplaced(units: Str8, begin: u32, end: u32, spans: Uint32Array, count: u32, step: Int<2, 65536>, by: string): string | null {
  if (!(by instanceof Str8) || by.length > 256) return null;
  let more: i32 = 0;
  check(count <= spans.length && count <= 65536);
  for (let i = 0; i + 1 < count; i += step) more = (more + by.length + spans[i] - spans[i + 1]) | 0;
  const length = end - begin + more;
  if (length < 2 || length > 0x3fffffff) return null;
  const widest = simd512(), wide = simd256();
  if (widest !== null) return replacing(widest, units, begin, end, spans, count, step, by, length);
  return wide !== null ? replacing(wide, units, begin, end, spans, count, step, by, length) : replacing(simd128(), units, begin, end, spans, count, step, by, length);
}

// A copy keeps a string that a loop appends to as a head, and a buffer of which so much is used. It knows what these five return.

const FULL = 0x20000000;

export function isGrowing(s: string): boolean {
  "use noinline";
  return usedOf(s) < FULL;
}

function headOf(s: string): string {
  "use noinline";
  return s;
}

function bufferOf(s: string): Str8 {
  "use noinline";
  return s instanceof Str8 ? s : new Str8(0);
}

function usedOf(s: string): Int<0, 1073741823> {
  "use noinline";
  return (s.length | FULL) & 0x3fffffff;
}

function isOneUnit(s: string): boolean {
  "use noinline";
  return s.length === 1 && s instanceof Str8;
}

function growing(head: string, buffer: Str8, used: Int<0, 1073741823>): string {
  "use noinline";
  "use repeatable";
  return $concat(head, buffer.text(0, used));
}

function larger(buffer: Str8, used: int, more: int): Str8 {
  "use noinline";
  "use repeatable";
  const room = new Str8((used + more) * 2 + 36);
  $copyBytes(room, 0, buffer, 0, used);
  return room;
}

function putAfter(buffer: Str8, used: int, more: Str8): Str8 {
  "use noinline";
  "use repeatable";
  const room = used + more.length <= buffer.length ? buffer : larger(buffer, used, more.length);
  $copyBytes(room, used, more, 0, more.length);
  return room;
}

export function appended(s: string, more: string): string {
  "use open";
  const head = headOf(s);
  const buffer = bufferOf(s);
  const used = usedOf(s);
  if (used < FULL && isOneUnit(more)) {
    const room = used < buffer.length ? buffer : larger(buffer, used, 1);
    room.chars[used] = (more as Str8).chars[0];
    return growing(head, room, used + 1);
  }
  if (used < FULL && more instanceof Str8 && more.length <= 16 && used + 16 <= buffer.length) {
    store($bytesOf(buffer.chars), used, loadPart(simd128(), $bytesOf(more.chars), 0, more.length));
    return growing(head, buffer, used + more.length);
  }
  if (used < FULL && more instanceof Str8 && more.length <= 256) return growing(head, putAfter(buffer, used, more), used + more.length);
  const none: string = "";
  return growing(flushed(s, more), none as Str8, 0);
}

function flushed(s: string, more: string): string {
  "use noinline";
  "use repeatable";
  return $concat(s, more);
}
