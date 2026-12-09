import { as8, Cpu, eq, isZero, load, or, simd128, simd256, splat32, splat8, store, topBits } from "./simd.ts";
import { $ctz64, $elementsOf, $fixedLoad, $fixedNew, $holdsAddress, $isZero, $lodge, $typedCopy, $typedNew, $typedStale, $typedSub } from "./primitives.ts";
import { $vecAppendCopies, $vecClaim, $vecDrain, $vecInsert, $vecInsertAll, $vecMove, $vecPop, $vecPush } from "./primitives.ts";
import { $typedLarger, $typedMoved, $typedNear, $typedOffset, $typedOne, $typedWider, $vecRemove, $vecReserve, $vecSwap, $vecTruncate } from "./primitives.ts";

declare function $isUsual(): boolean;

export function $push<T>(a: T[], v: Own<T>): void {
  $vecPush<T>(a, v);
}

export function $spread<T>(a: T[], from: Each<unknown>): void {
  if ($sameType(a, from)) {
    const before = a.length;
    $vecAppendCopies(a, from, 0, from.length);
    if ($isUsual() && $isUntyped()) $fillHoles(a, before);
    return;
  }
  if ($sameType($elementsOf(a), from)) return appendPart<T>(a, from);
  if (!Array.isArray(from)) {
    for (const x of from) $vecPush<T>(a, x);
    return;
  }
  const n = from.length;
  $vecReserve(a, n);
  for (let i = 0; i < n; i++) $vecPush<T>(a, from[i]);
}

function appendPart<T extends Copy>(a: T[], part: $Elements<T>): void {
  const at = a.length;
  $vecReserve(a, part.length);
  $vecClaim(a, at + part.length);
  $typedCopy<T, $Elements<T>>($elementsOf(a), at, part);
}

export function $collect<T>(from: Each<T>): T[] {
  const a: T[] = [];
  for (const x of from) $vecPush<T>(a, x);
  return a;
}

export function $madeFrom<T, U>(from: Each<T>, make: (x: T, i: int) => U): U[] {
  const a: U[] = [];
  for (const x of from) $vecPush<U>(a, make(x, a.length));
  return a;
}

export function $madeTimes<U>(count: int, make: (x: undefined, i: int) => U): U[] {
  const a: U[] = [];
  $vecReserve(a, Math.max(count, 0));
  for (let i = 0; i < count; i++) $vecPush<U>(a, make(undefined, i));
  return a;
}

export function $truncate<T>(a: T[], length: int): void {
  $vecTruncate(a, length);
}

export function $fillNew<T extends Copy>(a: T[], count: int, v: T): void {
  "use inline";
  if ($isUsual() && $tellsHoles(a)) $noteNothing($kindOfHoles(a), v === undefined && count > 0);
  $vecReserve(a, count);
  // What the collector looks into is zero past the end.
  if ($holdsAddress<T>() && $isZero<T>(v)) $vecClaim(a, a.length + count);
  else pushCopies<T>(a, count, v);
}

// The elements stay where they are while the length is 0, until something else is done to the array.

export function hide(a: (unknown | Empty)[]): void {
  "use inline";
  $vecClaim(a, 0);
}

export function reveal(a: (unknown | Empty)[], count: u32): void {
  "use inline";
  $vecClaim(a, count);
}

export function hiddenAt(a: (unknown | Empty)[], i: u32, takes: boolean): unknown | Empty {
  "use inline";
  $vecClaim(a, i + 1);
  const v = a[i];
  if (takes) a[i] = EMPTY;
  $vecClaim(a, 0);
  return v;
}

export function pushHidden(a: (unknown | Empty)[], count: u32, v: unknown): void {
  "use inline";
  $vecClaim(a, count);
  a.push(v);
  $vecClaim(a, 0);
}

function pushCopies<T extends Copy>(a: T[], count: int, v: T): void {
  const start = a.length;
  let done = Math.min(count, 16);
  for (let i = 0; i < done; i++) $vecPush<T>(a, v);
  for (; done < count; done *= 2) $vecAppendCopies(a, a, start, Math.min(done, count - done));
}

export function $fixedFill<T extends Copy>(a: Fixed<T>, v: T): void {
  for (let i = 0; i < a.length; i++) a[i] = v;
}

export function fixed<T extends Copy>(length: int, v: T): Fixed<T> {
  if ($isZero<T>(v)) return $fixedNew<T>(length, true);
  const a = $fixedNew<T>(length, false);
  for (let i = 0; i < a.length; i++) a[i] = v;
  return a;
}

export function fixedOf<T extends Copy>(list: Each<T>, from: int = 0, to: int = list.length): Fixed<T> {
  const start = $relative(from, list.length);
  const a = $fixedNew<T>(Math.max($relative(to, list.length), start) - start, false);
  const alike: T[] = [];
  if ($sameType(list, alike)) $fixedLoad<T>(a, list, start);
  else for (let i = 0; i < a.length; i++) a[i] = list[start + i];
  return a;
}

export function extend<T extends Copy>(a: T[], length: int, v: T): void {
  if (length > a.length) $fillNew<T>(a, length - a.length, v);
}

export function appendStretch<T extends Copy>(a: T[], from: T[], start: u32, count: u32): void {
  $vecAppendCopies(a, from, start, count);
}

export function lodge<T extends Copy>(a: T[], room: Lasting<T[]>, length: u32): void {
  "use inline";
  $lodge(a, room, length);
}

export function makeRoom<T>(a: T[], more: u32): void {
  $vecReserve(a, more);
}

export function $unpack<T>(a: T[], table: string): void {
  for (let i = 0; i + 1 < table.length; i += 2) a.push((table.charCodeAt(i) + table.charCodeAt(i + 1) * 65536) as T);
}

export function swap<T>(a: Each<T>, i: int, j: int): void {
  if ($sameType(a, new Array<T>())) return $vecSwap(a, i, j);
  const x = a[i];
  a[i] = a[j];
  a[j] = x;
}

export function subarray<T>(a: Lasting<T[]>, from: int, to: int = a.length): Lasting<T[]> {
  "use inline";
  check(from >= 0 && from <= to && to <= a.length);
  return $typedSub<T, Lasting<T[]>>(a, from, to - from);
}

export function enlarged<T extends Copy>(a: Lasting<T[]>, least: u32, v: T): Lasting<T[]> {
  return $typedLarger<T>(a, least, v);
}

export function widened<T extends Copy>(a: Lasting<T[]>, least: u32): Lasting<T[]> {
  return $typedWider<T, Lasting<T[]>>(a, least);
}

export function widenedBytes(a: Lasting<Uint8Array>, least: usize): Lasting<Uint8Array> {
  if (least <= 0x7fffffff && a.length <= 0x7fffffff) return $typedWider<u8, Lasting<Uint8Array>>(a, least);
  const wide = $typedNew<u8, Uint8Array>(Math.max(a.length, least));
  wide.set(a);
  return wide;
}

export function widenedWith<T>(a: Lasting<T[]>, least: u32, blank: () => T): Lasting<T[]> {
  return $typedMoved<T>(a, least);
}

export function oneAt<T>(one: Pinned<T>): Lasting<T[]> {
  return $typedOne<T>(one);
}

export function nearby<T>(bytes: u16): Lasting<T[]> {
  "use inline";
  return $typedNear<T, Lasting<T[]>>(bytes);
}

export function nearbyBytes(bytes: u16): Lasting<Uint8Array> {
  "use inline";
  return $typedNear<u8, Lasting<Uint8Array>>(bytes);
}

export function lastingOf<T extends Copy>(length: u32, v: T): Lasting<T[]> {
  const a: T[] = [];
  if (length > 0 && (length <= 16 || !$isZero<T>(v))) return $typedSub<T, Lasting<T[]>>($typedLarger<T>(a, length, v), 0, length);
  if (length > 0 && ($isPartOf<T, number>() || $isPartOf<T, u64>())) return $typedNew<T, Lasting<T[]>>(length);
  $fillNew<T>(a, length, v);
  return a;
}

export const staleU16 = (length: u32): Lasting<u16[]> => $typedStale<u16, Lasting<u16[]>>(length);
export const staleU32 = (length: u32): Lasting<u32[]> => $typedStale<u32, Lasting<u32[]>>(length);
export const staleU64 = (length: u32): Lasting<u64[]> => $typedStale<u64, Lasting<u64[]>>(length);

export function copyOver<T extends Copy>(to: Lasting<T[]>, at: int, from: Each<T>): void {
  "use inline";
  check(at >= 0 && at + from.length <= to.length);
  if ($sameType(to, from)) $typedCopy<T, $Elements<T>>(to, at, from);
  else if ($sameType(from, new Array<T>())) $typedCopy<T, $Elements<T>>(to, at, $elementsOf(from));
  else for (let i = 0; i < from.length; i++) to[at + i] = from[i];
}

export function offsetWithin<A>(whole: A, part: A): int {
  return whole.$offsetOf(part);
}

export function isSamePlace<A>(a: A, b: A): boolean {
  return a.length === b.length && (a.length === 0 || a.$offsetOf(b) === 0);
}

function offsetIn<T, A>(whole: A, part: A): int {
  const offset = $typedOffset<T, A>(whole, part);
  return part.length > 0 && offset < u64(whole.length) ? int(offset) : -1;
}

/** Many at a time. */
function pastOthers<T>(a: T[], v: T, from: u32): u32 {
  "use noinline";
  let i = from;
  if ($sameType(a, new Array<i32>()) || $sameType(a, new Array<u32>())) {
    const all = $elementsOf(a), wanted = splat32(simd128(), v >>> 0), isAt = (at: int): u32x4 => eq(load<128, never, $Elements<T>>(simd128(), all, at), wanted);
    if (i + 16 > all.length) return i;
    while (i + 16 < all.length && isZero(or(or(isAt(i), isAt(i + 4)), or(isAt(i + 8), isAt(i + 12))))) i += 16;
    i = Math.min(i, all.length - 16);
    const bits = (at: int): u64 => topBits(as8(isAt(at)));
    return i + ($ctz64(bits(i) | wrapU64(bits(i + 4) << 16n) | wrapU64(bits(i + 8) << 32n) | wrapU64(bits(i + 12) << 48n)) >> 2);
  }
  for (; i + 8 <= a.length; i += 8) {
    const first = +(a[i] === v) | +(a[i + 1] === v) | +(a[i + 2] === v) | +(a[i + 3] === v);
    if ((first | +(a[i + 4] === v) | +(a[i + 5] === v) | +(a[i + 6] === v) | +(a[i + 7] === v)) !== 0) break;
  }
  return i;
}

class Entries<T> implements Value {
  private at: int = -1;
  constructor(private readonly a: View<T[]>) {}

  $next(): boolean {
    if (++this.at < this.a.length) return true;
    this.at = 4294967296;
    return false;
  }

  $cur0(): int {
    return this.at;
  }

  $cur1(): View<T> {
    return this.a[this.at];
  }

  $cur(): [int, View<T>] {
    return [this.at, this.a[this.at]];
  }
}

/** The checker refuses what has replaced it. */
function isStillThere<T>(x: T): void {}

export abstract class Array<T> {
  static from<U>(from: Each<U>): U[] {
    return $collect<U>(from);
  }

  pop(): T | undefined {
    if ($isUsual() && $isUntyped()) return this.length > 0 ? $unlessHole($vecPop(this)) : undefined;
    return this.length > 0 ? $vecPop(this) : undefined;
  }

  shift(): T | undefined {
    if ($isUsual() && $isUntyped()) return this.length > 0 ? $unlessHole($vecRemove(this, 0)) : undefined;
    return this.length > 0 ? $vecRemove(this, 0) : undefined;
  }

  unshift(v: Own<T>): int {
    $vecInsert<T>(this, 0, v);
    return this.length;
  }

  at(i: int): View<T> | undefined {
    const k = i < 0 ? this.length + i : i;
    return k >= 0 && k < this.length ? this[k] : undefined;
  }

  entries(): Entries<T> {
    return new Entries<T>(this);
  }

  slice(from: int = 0, to: int = this.length): T[] {
    const start = $relative(from, this.length);
    const result: T[] = [];
    $vecAppendCopies(result, this, start, Math.max($relative(to, this.length), start) - start);
    return result;
  }

  concat(other: T[]): T[] {
    const result = this.slice();
    $vecAppendCopies(result, other, 0, other.length);
    return result;
  }

  splice<A>(from: int, count: Definite<int> = this.length, ...items: A): T[] {
    let at = $relative(from, this.length);
    const removed = $vecDrain(this, at, Math.min(Math.max(count, 0), this.length - at));
    for (const item of items) $vecInsert<T>(this, at++, item);
    return removed;
  }

  fill(v: T, from: int = 0, to: int = this.length): this {
    const start = $relative(from, this.length), end = $relative(to, this.length);
    if (start < end) this[start] = v;
    else return this;
    for (let i = start; i < end; i++) this[i] = v;
    return this;
  }

  copyWithin(to: int, from: int, end: int = this.length): this {
    const target = $relative(to, this.length);
    const start = $relative(from, this.length);
    $vecMove(this, target, start, Math.max(Math.min($relative(end, this.length) - start, this.length - target), 0));
    return this;
  }

  reverse(): this {
    for (let i = 0, j = this.length - 1; i < j; i++, j--) $vecSwap(this, i, j);
    return this;
  }

  toReversed(): T[] {
    const out = this.slice();
    out.reverse();
    if ($isUsual()) $fillHoles(out, 0);
    return out;
  }

  sort(order?: (a: T, b: T) => number): this {
    const n = this.length;
    if (n < 2) return this;
    if ($isUsual() && $isUntyped() && $isPartOf<unknown, T>() && $sortedAroundHoles(this, order)) return this;
    if ($isCopy<T>()) {
      const one = this[0];
      if (order !== undefined && !$isPartOf<undefined, T>() && $orderIs(order(one, one), $Is.Order) && !$orderIs(order(one, one), $Is.AboutSuchLists)) {
        $sort(this, order);
        return this;
      }
      const sorted = $isPartOf<undefined, T>() ? this.filter(x => x !== undefined) : this.slice();
      const missing: T[] = $isPartOf<undefined, T>() && sorted.length < n ? this.filter((x, i) => x === undefined && !($isUsual() && $isHole(this, i))) : [];
      if (order === undefined) $sort(sorted, (a, b) => $compare($textToOrder(a), $textToOrder(b)));
      else $sort(sorted, order);
      check(n === this.length);
      $vecTruncate(this, 0);
      $vecInsertAll(this, 0, sorted);
      $vecInsertAll(this, this.length, missing);
      if ($isUsual() && ($tellsHoles(this) || ($isUntyped() && $isPartOf<unknown, T>())) && this.length < n) $lengthen(this, n);
      return this;
    }
    if (order === undefined) return this.sort((a, b) => $compare($textToOrder(a), $textToOrder(b)));
    const from: int[] = [];
    for (let i = 0; i < n; i++) if (this[i] !== undefined) from.push(i);
    const first = this[0];
    $sort(from, (i, j) => order(this[i], this[j]));
    isStillThere(first);
    for (let i = 0; i < n; i++) if (this[i] === undefined) from.push(i);
    for (let i = 0; i < from.length; i++) {
      let j = from[i];
      while (j < i) j = from[j];
      $vecSwap(this, i, j);
    }
    return this;
  }

  join(separator: string = ","): string {
    if ($sameType(this, [""])) return $joinTexts(this, separator);
    return $joinTexts(
      this.map(x => (x == null ? "" : $str(x))),
      separator,
    );
  }

  toString(): string {
    return this.join();
  }

  indexOf(v: T, from: int = 0): int {
    let i = $relative(from, this.length);
    if ($isPartOf<T, int>() && this.length - i >= 16) i = pastOthers<T>(this, v, i);
    for (; i < this.length; i++) if (this[i] === v) return i;
    return -1;
  }

  lastIndexOf(v: T): int {
    for (let i = this.length - 1; i >= 0; i--) if (this[i] === v) return i;
    return -1;
  }

  includes(v: T): boolean {
    if ($isPartOf<T, int>()) return this.indexOf(v) >= 0;
    for (const x of this) if ($sameValueZero(x, v)) return true;
    return false;
  }

  forEach(visit: (x: T, i: int) => void): void {
    const n = this.length;
    for (let i = 0; i < n && i < this.length; i++) visit(this[i], i);
  }

  map<U>(make: (x: T, i: int) => U): U[] {
    const result: U[] = [];
    const n = this.length;
    $vecReserve(result, n);
    for (let i = 0; i < n; i++) $vecPush<U>(result, make(this[i], i));
    return result;
  }

  flatMap<U>(make: (x: T, i: int) => U[]): U[] {
    const result: U[] = [];
    const n = this.length;
    for (let i = 0; i < n && i < this.length; i++) $vecInsertAll(result, result.length, make(this[i], i));
    return result;
  }

  filter(keep: (x: T, i: int) => unknown): T[] {
    const result: T[] = [];
    const n = this.length;
    for (let i = 0; i < n && i < this.length; i++) {
      const x = this[i];
      if (keep(x, i)) $vecPush<T>(result, x);
    }
    return result;
  }

  find(test: (x: T, i: int) => unknown): View<T> | undefined {
    const n = this.length;
    for (let i = 0; i < n; i++) {
      const x = this[i];
      if (test(x, i)) return x;
    }
    return undefined;
  }

  findLast(test: (x: T, i: int) => unknown): View<T> | undefined {
    for (let i = this.length - 1; i >= 0; i--) {
      const x = this[i];
      if (test(x, i)) return x;
    }
    return undefined;
  }

  findIndex(test: (x: T, i: int) => unknown): int {
    const n = this.length;
    for (let i = 0; i < n; i++) if (test(this[i], i)) return i;
    return -1;
  }

  findLastIndex(test: (x: T, i: int) => unknown): int {
    for (let i = this.length - 1; i >= 0; i--) if (test(this[i], i)) return i;
    return -1;
  }

  some(test: (x: T, i: int) => unknown): boolean {
    const n = this.length;
    for (let i = 0; i < n && i < this.length; i++) if (test(this[i], i)) return true;
    return false;
  }

  every(test: (x: T, i: int) => unknown): boolean {
    const n = this.length;
    for (let i = 0; i < n && i < this.length; i++) if (!test(this[i], i)) return false;
    return true;
  }

  reduce<U>(step: (sum: U, x: T, i: int) => U, first: Own<U>): U {
    let sum = first;
    const n = this.length;
    for (let i = 0; i < n && i < this.length; i++) sum = step(sum, this[i], i);
    return sum;
  }
}

class OfOneLength<T> {
  map<U>(make: (x: T, i: int) => U): U[] {
    const all: U[] = [];
    for (let i = 0; i < this.length; i++) all.push(make(this[i], i));
    return all;
  }

  some(test: (x: T, i: int) => unknown): boolean {
    for (let i = 0; i < this.length; i++) if (test(this[i], i)) return true;
    return false;
  }

  every(test: (x: T, i: int) => unknown): boolean {
    for (let i = 0; i < this.length; i++) if (!test(this[i], i)) return false;
    return true;
  }

  findIndex(test: (x: T, i: int) => unknown): int {
    for (let i = 0; i < this.length; i++) if (test(this[i], i)) return i;
    return -1;
  }

  findLastIndex(test: (x: T, i: int) => unknown): int {
    for (let i = this.length - 1; i >= 0; i--) if (test(this[i], i)) return i;
    return -1;
  }

  includes(v: T): boolean {
    for (let i = 0; i < this.length; i++) if ($sameValueZero(this[i], v)) return true;
    return false;
  }

  reverse(): this {
    for (let i = 0, j = this.length - 1; i < j; i++, j--) {
      const x = this[i];
      this[i] = this[j];
      this[j] = x;
    }
    return this;
  }
}

export class FixedArray<T> extends OfOneLength<T> {
  fill(v: T): this {
    $fixedFill(this, v);
    return this;
  }

  slice(from: int = 0, to: int = this.length): T[] {
    const start = $relative(from, this.length);
    const end = $relative(to, this.length);
    const all: T[] = [];
    if (end > start) $vecReserve(all, end - start);
    for (let i = start; i < end; i++) $vecPush<T>(all, this[i]);
    return all;
  }
}

/** An index finds an `I`. */
export class LastingArray<T, I, A> extends OfOneLength<I> {
  $offsetOf(part: A): int {
    return offsetIn<T, A>(this, part);
  }

  $set(from: Each<T>): void {
    if ($sameType(this, from)) $typedCopy<T, $Elements<T>>(this, 0, from);
    else $typedCopy<T, $Elements<T>>(this, 0, $elementsOf(from));
  }

  private $between(from: int, to: int): A {
    const start = $relative(from, this.length);
    return $typedSub<T, A>(this, start, Math.max($relative(to, this.length), start) - start);
  }

  at(i: int): I | undefined {
    const k = i < 0 ? i + this.length : i;
    return isInside(k, this.length) ? this[k] : undefined;
  }

  slice(from: int = 0, to: int = this.length): I[] {
    if (!$isCopy<T>()) return this.$between(from, to).map(x => x);
    const all: T[] = [];
    appendPart<T>(all, this.$between(from, to));
    return all;
  }

  fill(v: T, from: int = 0, to: int = this.length): this {
    const part = this.$between(from, to);
    if (part.length === 0) return this;
    part[0] = v;
    for (let i = 0; i < part.length; i++) part[i] = v;
    return this;
  }

  copyWithin(to: int, from: int, end: int = this.length): this {
    const target = this.$between(to, this.length);
    $typedCopy<T, $Elements<T>>(target, 0, this.$between(from, end).$between(0, target.length));
    return this;
  }

  sort(order?: (a: T, b: T) => number): this {
    const sorted = this.slice();
    sorted.sort(order);
    $typedCopy<T, $Elements<T>>(this, 0, $elementsOf(sorted));
    return this;
  }

  join(separator: string = ","): string {
    return this.slice().join(separator);
  }

  indexOf(v: I, from: int = 0): int {
    for (let i = $relative(from, this.length); i < this.length; i++) if (this[i] === v) return i;
    return -1;
  }

  lastIndexOf(v: I): int {
    return this.findLastIndex(each => each === v);
  }

  forEach(visit: (x: I, i: int) => void): void {
    for (let i = 0; i < this.length; i++) visit(this[i], i);
  }

  filter(keep: (x: I, i: int) => unknown): I[] {
    const kept: I[] = [];
    for (let i = 0; i < this.length; i++) {
      const x = this[i];
      if (keep(x, i)) kept.push(x);
    }
    return kept;
  }

  find(test: (x: I, i: int) => unknown): I | undefined {
    for (let i = 0; i < this.length; i++) {
      const x = this[i];
      if (test(x, i)) return x;
    }
    return undefined;
  }

  reduce<U>(step: (sum: U, x: I, i: int) => U, first: Own<U>): U {
    let sum = first;
    for (let i = 0; i < this.length; i++) sum = step(sum, this[i], i);
    return sum;
  }
}

function fillWidely(d: Cpu<256, "avx2">, bytes: Uint8Array, v: u8): void {
  "use noinline";
  const all = splat8(d, v);
  for (let i = 0; i + 128 <= bytes.length; i += 128) for (const k of [0, 32, 64, 96] as const) store(bytes, i + k, all);
  if (bytes.length >= 128) for (const k of [128, 96, 64, 32] as const) store(bytes, bytes.length - k, all);
}

export class TypedArray<T, A> {
  static $new(from): A {
    if (typeof from === "number") return $typedNew<T, A>(from);
    const a = $typedStale<T, A>(from.length);
    for (let i = 0; i < from.length; i++) a[i] = from[i];
    return a;
  }

  set(from, at: int = 0): void {
    if ($sameType(this, from)) $typedCopy<T, A>(this, at, from);
    else for (let i = 0; i < from.length; i++) this[at + i] = from[i];
  }

  $offsetOf(part: A): int {
    return offsetIn<T, A>(this, part);
  }

  $inParts(this: Own<A>, size: u32, task: (part: A, from: usize) => void): A {
    return $inParts<T, A>(this, this.length, size, task);
  }

  subarray(from: int = 0, to: int = this.length): View<A> {
    "use inline";
    let start: int, end: int;
    if (from >= 0 && from <= to && to <= this.length) {
      start = from;
      end = to;
    } else {
      $rarely();
      start = $relative(from, this.length);
      end = Math.max($relative(to, this.length), start);
    }
    return $typedSub<T, A>(this, start, end - start);
  }

  slice(from: int = 0, to: int = this.length): Writable<A> {
    const part = this.subarray(from, to);
    const a = $typedStale<T, Writable<A>>(part.length);
    $typedCopy<T, Writable<A>>(a, 0, part);
    return a;
  }

  /** Whether a task may write here is tested before the loop. */
  fill(v, from: int = 0, to: int = this.length): this {
    const part = this.subarray(from, to);
    if (part.length === 0) return this;
    part[0] = v;
    const wide = part.length >= 256 ? simd256() : null;
    if (wide !== null && part instanceof Uint8Array) fillWidely(wide, part, part[0]);
    else for (let i = 0; i < part.length; i++) part[i] = v;
    return this;
  }

  copyWithin(to: int, from: int, end: int = this.length): this {
    const part = this.subarray(from, end);
    if (to >= 0 && to + part.length <= this.length) {
      $typedCopy<T, A>(this, to, part);
    } else {
      $rarely();
      const target = $relative(to, this.length);
      $typedCopy<T, A>(this, target, part.subarray(0, this.length - target));
    }
    return this;
  }

  indexOf(v: T, from: int = 0): int {
    for (let i = $relative(from, this.length); i < this.length; i++) if (this[i] === v) return i;
    return -1;
  }

  includes(v: T): boolean {
    if ($sameType(this, new Uint8Array(0))) return $hasByte(this, v);
    for (const x of this) if ($sameValueZero(x, v)) return true;
    return false;
  }

  some(test: (x: T, i: int) => unknown): boolean {
    for (let i = 0; i < this.length; i++) if (test(this[i], i)) return true;
    return false;
  }

  every(test: (x: T, i: int) => unknown): boolean {
    for (let i = 0; i < this.length; i++) if (!test(this[i], i)) return false;
    return true;
  }

  findIndex(test: (x: T, i: int) => unknown): int {
    for (let i = 0; i < this.length; i++) if (test(this[i], i)) return i;
    return -1;
  }

  findLastIndex(test: (x: T, i: int) => unknown): int {
    for (let i = this.length - 1; i >= 0; i--) if (test(this[i], i)) return i;
    return -1;
  }

  lastIndexOf(x: T): int {
    return this.findLastIndex(each => each === x);
  }

  join(separator: string = ","): string {
    const parts: string[] = [];
    for (const x of this) parts.push($str(x));
    return $joinTexts(parts, separator);
  }
}

/** What the compiler makes of an array that only goes in at the end and out at the start. */
class Queue<T> implements Value {
  private first: u32 = 0;
  constructor(private readonly list: T[]) {}

  get length(): u32 {
    return (this.list.length - this.first) >>> 0;
  }

  push(x: T): u32 {
    this.list.push(x);
    return this.length;
  }

  shift(): T | undefined {
    if (this.first >= this.list.length) return undefined;
    const x = this.list[this.first++];
    if (this.first >= 256 && this.first * 2 >= this.list.length) this.closeUp();
    return x;
  }

  private closeUp(): void {
    "use cold";
    $vecMove(this.list, 0, this.first, this.length);
    this.list.length = this.length;
    this.first = 0;
  }
}

export function $queueOf<T>(list: Own<T[]>): Queue<T> {
  return new Queue<T>(list);
}

/** It marks the way on which it is called. */
function $rarely(): void {
  "use cold";
}
