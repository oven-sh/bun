"use dough";
// Natural numbers in base 2^64, the least significant digit first.
import { check, clz64, copyFixed, fixed, low64, mulHigh, mulWide, shr128, simd128, simd256, u64 } from "dough";
import { wrapAddWords, wrapSubWords, wrapU64 } from "dough";
import type { Cpu } from "dough";
import { multiplyByTransform } from "./digits-ntt.ts";

export type Digits = Fixed<u64>;
export const ALL_ONES: u64 = 0xffffffffffffffffn;
const KARATSUBA_FROM = 40;
const KARATSUBA_SQUARES_FROM = 56;
const TRANSFORM_FROM = 200;
const RECURSIVE_DIVISION_FROM = 48;

export class Span implements Value {
  constructor(
    readonly d: Digits,
    readonly at: u32,
    readonly length: u32,
  ) {}

  get(i: int): u64 {
    return this.d[this.at + i];
  }

  set(i: int, v: u64): void {
    this.d[this.at + i] = v;
  }

  part(from: int, to: int = this.length): Span {
    return new Span(this.d, this.at + from, to - from);
  }

  clear(): void {
    for (let i = 0; i < this.length; i++) this.d[this.at + i] = 0n;
  }

  /** Of `from.length` digits. */
  copy(from: Span): void {
    if (from.length > 8 || this.d === from.d) return copyFixed(this.d, this.at, from.d, from.at, from.length);
    for (let i = 0; i < from.length; i++) this.d[this.at + i] = from.d[from.at + i];
  }
}

export function newSpan(length: u32): Span {
  return new Span(fixed<u64>(length, 0n), 0, length);
}

/** Room that is used again and again. */
export class Scratch {
  private kept = newSpan(0);

  /** With anything in it. Good until the next time. */
  take(length: u32): Span {
    if (length > 2048) return newSpan(length);
    if (length > this.kept.length) this.kept = newSpan(Math.min(length * 2, 2048));
    return this.kept.part(0, length);
  }
}

/** Of equally long spans. */
export function compareSpans(a: Span, b: Span): int {
  for (let i = a.length - 1; i >= 0; i--) {
    const x = a.get(i);
    const y = b.get(i);
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

export type Two = [u64, u64];
export type Three = [u64, u64, u64];
type Four = [u64, u64, u64, u64];
type Five = [u64, u64, u64, u64, u64];
/** From so many digits on it pays to take four at a time. */
const FOURS_FROM = 8;

function fourAt(d: Digits, at: int): Four {
  "use inline";
  check(at >= 0 && at <= d.length - 4);
  return [d[at], d[at + 1], d[at + 2], d[at + 3]];
}

function putFour(d: Digits, at: int, w: u64, x: u64, y: u64, z: u64): void {
  "use inline";
  check(at >= 0 && at <= d.length - 4);
  d[at] = w;
  d[at + 1] = x;
  d[at + 2] = y;
  d[at + 3] = z;
}

/** `x * m + plus` */
function fourTimes(x: Four, m: u64, plus: u64): Five {
  "use inline";
  const p = mulWide(x[0], m), q = mulWide(x[1], m), r = mulWide(x[2], m), s = mulWide(x[3], m);
  const above: Five = [plus, shr128(p, 64), shr128(q, 64), shr128(r, 64), 0n];
  return wrapAddWords<Five>([low64(p), low64(q), low64(r), low64(s), shr128(s, 64)], above);
}

function addFrom(r: Span, a: Span, b: Span, from: u32, plus: u64): u64 {
  "use inline";
  const { d: rd, at: ra } = r;
  const { d: ad, at: aa } = a;
  const { d: bd, at: ba, length: m } = b;
  check(m <= rd.length - ra && m <= ad.length - aa && m <= bd.length - ba);
  let carry = plus;
  for (let i = from; i < m; i++) {
    const x = ad[aa + i];
    const sum = wrapU64(x + bd[ba + i]);
    rd[ra + i] = wrapU64(sum + carry);
    if (sum !== ALL_ONES) carry = sum < x ? 1n : 0n;
  }
  if (m === a.length) return carry;
  const rest = r.part(m, a.length);
  if (rd !== ad || ra !== aa) rest.copy(a.part(m));
  return addDigit(rest, carry);
}

function addLong(r: Span, a: Span, b: Span): u64 {
  "use noinline";
  const rd = r.d, ad = a.d, bd = b.d, end = b.at + b.length, lastOfA = ad.length - 4, lastOfR = rd.length - 4;
  check(end <= bd.length);
  let carry = 0n;
  for (let from: int = b.at, and: int = a.at, to: int = r.at; from <= end - 4; from += 4, and += 4, to += 4) {
    check(and <= lastOfA && to <= lastOfR);
    const x = fourAt(ad, and), y = fourAt(bd, from);
    let sum = wrapAddWords<Five>([x[0], x[1], x[2], x[3], 0n], [y[0], y[1], y[2], y[3], 0n]);
    if (sum[0] === ALL_ONES) sum = wrapAddWords<Five>(sum, [carry, 0n, 0n, 0n, 0n]);
    else sum = [wrapU64(sum[0] + carry), sum[1], sum[2], sum[3], sum[4]];
    putFour(rd, to, sum[0], sum[1], sum[2], sum[3]);
    carry = sum[4];
  }
  return addFrom(r, a, b, (b.length & ~3) >>> 0, carry);
}

/** `r = a + b`, where `b` is no longer than `a` and `r` no shorter. Returns the carry. */
export function addSpans(r: Span, a: Span, b: Span): u64 {
  return b.length < FOURS_FROM ? addFrom(r, a, b, 0, 0n) : addLong(r, a, b);
}

function subFrom(r: Span, a: Span, b: Span, from: u32, less: u64): u64 {
  "use inline";
  const { d: rd, at: ra } = r;
  const { d: ad, at: aa } = a;
  const { d: bd, at: ba, length: m } = b;
  check(m <= rd.length - ra && m <= ad.length - aa && m <= bd.length - ba);
  let borrow = less;
  for (let i = from; i < m; i++) {
    const x = ad[aa + i];
    const y = bd[ba + i];
    rd[ra + i] = wrapU64(x - y - borrow);
    if (x !== y) borrow = x < y ? 1n : 0n;
  }
  if (m === a.length) return borrow;
  const rest = r.part(m, a.length);
  if (rd !== ad || ra !== aa) rest.copy(a.part(m));
  return borrow === 0n ? 0n : decrement(rest);
}

function subLong(r: Span, a: Span, b: Span): u64 {
  "use noinline";
  const rd = r.d, ad = a.d, bd = b.d, end = b.at + b.length, lastOfA = ad.length - 4, lastOfR = rd.length - 4;
  check(end <= bd.length);
  let borrow = 0n;
  for (let from: int = b.at, and: int = a.at, to: int = r.at; from <= end - 4; from += 4, and += 4, to += 4) {
    check(and <= lastOfA && to <= lastOfR);
    const x = fourAt(ad, and), y = fourAt(bd, from);
    let left = wrapSubWords<Five>([x[0], x[1], x[2], x[3], 0n], [y[0], y[1], y[2], y[3], 0n]);
    if (left[0] === 0n) left = wrapSubWords<Five>(left, [borrow, 0n, 0n, 0n, 0n]);
    else left = [wrapU64(left[0] - borrow), left[1], left[2], left[3], left[4]];
    putFour(rd, to, left[0], left[1], left[2], left[3]);
    borrow = left[4] & 1n;
  }
  return subFrom(r, a, b, (b.length & ~3) >>> 0, borrow);
}

/** `r = a - b`, likewise. Returns the borrow. */
export function subSpans(r: Span, a: Span, b: Span): u64 {
  return b.length < FOURS_FROM ? subFrom(r, a, b, 0, 0n) : subLong(r, a, b);
}

/** `r += x`. Returns the carry. */
export function addDigit(r: Span, x: u64): u64 {
  let carry = x;
  for (let i = 0; i < r.length && carry !== 0n; i++) {
    const sum = wrapU64(r.get(i) + carry);
    r.set(i, sum);
    carry = sum < carry ? 1n : 0n;
  }
  return carry;
}

/** `r -= 1`. Returns the borrow. */
function decrement(r: Span): u64 {
  for (let i = 0; i < r.length; i++) {
    const x = r.get(i);
    r.set(i, wrapU64(x - 1n));
    if (x !== 0n) return 0n;
  }
  return 1n;
}

/** `r = a << bits`. Returns what is shifted out. From the top down, so `r` may lie above `a`. */
export function shiftUp(r: Span, a: Span, bits: Int<0, 63>): u64 {
  const { d: rd, at: ra } = r;
  const { d: ad, at: aa, length: n } = a;
  if (bits === 0 || n === 0) {
    r.copy(a);
    return 0n;
  }
  check(n <= rd.length - ra && n <= ad.length - aa);
  const up = u64(bits);
  const down = u64(64 - bits);
  let high = ad[aa + (n - 1)];
  const out = high >> down;
  for (let i = n - 1; i > 0; i--) {
    const low = ad[aa + (i - 1)];
    rd[ra + i] = wrapU64(high << up) | (low >> down);
    high = low;
  }
  rd[ra] = wrapU64(high << up);
  return out;
}

/** `r = a >> bits`. From the bottom up, so `r` may lie below `a`. */
export function shiftDown(r: Span, a: Span, bits: Int<0, 63>): void {
  const { d: rd, at: ra } = r;
  const { d: ad, at: aa, length: n } = a;
  if (bits === 0 || n === 0) return r.copy(a);
  check(n <= rd.length - ra && n <= ad.length - aa);
  const down = u64(bits);
  const up = u64(64 - bits);
  let low = ad[aa];
  for (let i = 1; i < n; i++) {
    const high = ad[aa + i];
    rd[ra + (i - 1)] = (low >> down) | wrapU64(high << up);
    low = high;
  }
  rd[ra + (n - 1)] = low >> down;
}

// ── products ──

/** `r = a * m + plus`. Returns the digit above. */
export function mulRow(r: Span, a: Span, m: u64, plus: u64): u64 {
  const rd = r.d, ad = a.d, end = a.at + a.length;
  check(end <= ad.length);
  let carry = plus, from: int = a.at, to: int = r.at;
  for (; from <= end - 4; from += 4, to += 4) {
    const all = fourTimes(fourAt(ad, from), m, carry);
    putFour(rd, to, all[0], all[1], all[2], all[3]);
    carry = all[4];
  }
  for (; from < end; from++, to++) {
    const x = ad[from];
    const low = wrapU64(x * m + carry);
    carry = wrapU64(mulHigh(x, m) + (low < carry ? 1n : 0n));
    rd[to] = low;
  }
  return carry;
}

/** `r += a * m`, on `a.length` digits. Returns the digit above. */
export function addMulRow(rd: Digits, ra: u32, a: Span, m: u64): u64 {
  const ad = a.d, end = a.at + a.length;
  check(end <= ad.length);
  let carry = 0n, from: int = a.at, to: int = ra;
  for (; from <= end - 4; from += 4, to += 4) {
    const r = fourAt(rd, to);
    const all = wrapAddWords<Five>(fourTimes(fourAt(ad, from), m, r[0]), [carry, r[1], r[2], r[3], 0n]);
    putFour(rd, to, all[0], all[1], all[2], all[3]);
    carry = all[4];
  }
  for (; from < end; from++, to++) {
    const x = ad[from];
    const product = wrapU64(x * m);
    const low = wrapU64(product + rd[to]);
    const all = wrapU64(low + carry);
    carry = wrapU64(mulHigh(x, m) + (low < product ? 1n : 0n) + (all < low ? 1n : 0n));
    rd[to] = all;
  }
  return carry;
}

/** `r = a * b`, of so many digits. `r` is zero. */
export function mulFew(r: Digits, a: Digits, n: Int<1, 8>, b: Digits, m: Int<1, 8>): void {
  "use inline";
  check(n + m <= r.length && n <= a.length && m <= b.length);
  for (let j = 0; j < m; j++) {
    const y = b[j];
    let carry = 0n;
    for (let i = 0; i < n; i++) {
      const product = wrapU64(a[i] * y);
      const low = wrapU64(product + r[i + j]);
      const all = wrapU64(low + carry);
      carry = wrapU64(mulHigh(a[i], y) + (low < product ? 1n : 0n) + (all < low ? 1n : 0n));
      r[i + j] = all;
    }
    r[n + j] = carry;
  }
}

/** `r += a * x` on `a.length` digits, where `x` is four digits of `b`. The four above them are written. */
function addFourRows<W extends Width>(d: Cpu<W>, rd: Digits, ra: int, a: Span, bd: Digits, ba: int): void {
  "use noinline";
  const ad = a.d, end = a.at + a.length, x = fourAt(bd, ba);
  check(end <= ad.length);
  let t: Four = [0n, 0n, 0n, 0n], to = ra;
  for (let from: int = a.at; from < end; from++, to++) {
    const y = ad[from], p = mulWide(y, x[0]), r = mulWide(y, x[2]);
    const even = wrapAddWords<Five>([t[0], t[1], t[2], t[3], 0n], [low64(p), shr128(p, 64), low64(r), shr128(r, 64), 0n]);
    const q = mulWide(y, x[1]), s = mulWide(y, x[3]);
    const all = wrapAddWords<Five>(even, [rd[to], low64(q), shr128(q, 64), low64(s), shr128(s, 64)]);
    rd[to] = all[0];
    t = [all[1], all[2], all[3], all[4]];
  }
  putFour(rd, to, t[0], t[1], t[2], t[3]);
}

/** `r = a * b`, where `r` is zero. What would be added to a digit below `from` may be left out. Those from `to` on are not right. */
export function addProduct(r: Span, a: Span, b: Span, from: int, to: int): void {
  const d = simd256();
  let j = 0;
  for (; j + 4 <= b.length; j += 4) {
    const low = Math.max(from - j - 3, 0), high = Math.min(to - j, a.length);
    if (low >= high) continue;
    if (d !== null) addFourRows(d, r.d, r.at + j + low, a.part(low, high), b.d, b.at + j);
    else addFourRows(simd128(), r.d, r.at + j + low, a.part(low, high), b.d, b.at + j);
  }
  for (; j < b.length; j++) {
    const low = Math.max(from - j, 0), high = Math.min(to - j, a.length);
    if (low < high) r.set(j + high, addMulRow(r.d, r.at + j + low, a.part(low, high), b.get(j)));
  }
}

function subMulRow(rd: Digits, ra: u32, a: Span, m: u64): u64 {
  "use noinline";
  return subMulInPlace(rd, ra, a, m);
}

/** `r -= a * m`, on `a.length` digits. Returns what is owed by the digit above. */
function subMulInPlace(rd: Digits, ra: u32, a: Span, m: u64): u64 {
  "use inline";
  const ad = a.d, end = a.at + a.length;
  check(end <= ad.length);
  let borrow = 0n, from: int = a.at, to: int = ra;
  for (; from <= end - 4; from += 4, to += 4) {
    const r = fourAt(rd, to);
    const left = wrapSubWords<Five>([r[0], r[1], r[2], r[3], 0n], fourTimes(fourAt(ad, from), m, borrow));
    putFour(rd, to, left[0], left[1], left[2], left[3]);
    borrow = wrapU64(0n - left[4]);
  }
  for (; from < end; from++, to++) {
    const x = ad[from];
    const product = wrapU64(x * m);
    const y = rd[to];
    const rest = wrapU64(y - product);
    rd[to] = wrapU64(rest - borrow);
    borrow = wrapU64(mulHigh(x, m) + (y < product ? 1n : 0n) + (rest < borrow ? 1n : 0n));
  }
  return borrow;
}

function mulByRows(r: Span, a: Span, b: Span): void {
  r.part(0, a.length).clear();
  addProduct(r, a, b, 0, r.length);
}

/** `sum + x * y` */
export function plus(sum: Three, x: u64, y: u64): Three {
  "use inline";
  const p = mulWide(x, y);
  return wrapAddWords<Three>(sum, [low64(p), shr128(p, 64), 0n]);
}

/** `sum + 2 * x` */
function plusTwice(sum: Three, x: u64): Three {
  "use inline";
  return wrapAddWords<Three>(wrapAddWords<Three>(sum, [x, 0n, 0n]), [x, 0n, 0n]);
}

/** What each four digits make with those above them counts twice. */
function squareByRows(r: Span, a: Span): void {
  const n = a.length, odd = n & 3, rd = r.d, d = simd256();
  r.clear();
  for (let j = 0; j < odd; j++) r.set(n + j, addMulRow(rd, r.at + 2 * j + 1, a.part(j + 1), a.get(j)));
  for (let j = odd; j + 4 < n; j += 4) {
    if (d !== null) addFourRows(d, rd, r.at + 2 * j + 4, a.part(j + 4), a.d, a.at + j);
    else addFourRows(simd128(), rd, r.at + 2 * j + 4, a.part(j + 4), a.d, a.at + j);
  }
  let sum: Three = [0n, 0n, 0n];
  const put = (at: int): void => {
    sum = plusTwice(sum, rd[at]);
    rd[at] = sum[0];
    sum = [sum[1], sum[2], 0n];
  };
  for (let j = 0; j < odd; j++) {
    sum = plus(sum, a.get(j), a.get(j));
    put(r.at + 2 * j);
    put(r.at + 2 * j + 1);
  }
  for (let j = odd; j < n; j += 4) {
    const x = fourAt(a.d, a.at + j), at = r.at + 2 * j;
    check(at <= rd.length - 8);
    for (const k of [0, 1, 2, 3, 4, 5, 6, 7]) {
      x.map((y, i) => (i <= k && k - i < 4 ? (sum = plus(sum, y, x[k - i]))[0] : 0n));
      put(at + k);
    }
  }
}

/** `r = |a - b|`, where `b` is no longer than `a`. True if `b` is the larger. */
function distance(r: Span, a: Span, b: Span): boolean {
  let n = a.length;
  while (n > b.length && a.get(n - 1) === 0n) r.set(--n, 0n);
  if (n > b.length || compareSpans(a.part(0, n), b) >= 0) {
    subSpans(r, a.part(0, n), b);
    return false;
  }
  subSpans(r, b, a.part(0, n));
  return true;
}

function isSame(a: Span, b: Span): boolean {
  return a.d === b.d && a.at === b.at && a.length === b.length;
}

function karatsuba(r: Span, a: Span, b: Span, scratch: Span): void {
  const h = (a.length + 1) >>> 1;
  const low = r.part(0, 2 * h);
  const high = r.part(2 * h);
  product(low, a.part(0, h), b.part(0, h), scratch);
  product(high, a.part(h), b.part(h), scratch);
  const x = scratch.part(0, h);
  const y = isSame(a, b) ? x : scratch.part(h, 2 * h);
  const flipped = distance(x, a.part(0, h), a.part(h)) !== distance(y, b.part(0, h), b.part(h));
  const cross = scratch.part(2 * h + 1, 4 * h + 1);
  product(cross, x, y, scratch.part(4 * h + 1));
  const middle = scratch.part(0, 2 * h + 1);
  middle.set(2 * h, addSpans(middle, low, high));
  if (flipped) addSpans(middle, middle, cross);
  else subSpans(middle, middle, cross);
  const rest = r.part(h);
  addSpans(rest, rest, middle.part(0, Math.min(middle.length, rest.length)));
}

/** `a` is cut into pieces as long as `b`. */
function mulByPieces(r: Span, a: Span, b: Span, scratch: Span): void {
  const m = b.length;
  product(r.part(0, 2 * m), a.part(0, m), b, scratch);
  r.part(2 * m).clear();
  for (let at = m; at < a.length; at += m) {
    const piece = a.part(at, Math.min(at + m, a.length));
    const made = scratch.part(0, piece.length + m);
    product(made, b, piece, scratch.part(2 * m));
    addSpans(r.part(at), r.part(at), made);
  }
}

/** `b` is no longer than `a`. */
function product(r: Span, a: Span, b: Span, scratch: Span): void {
  if (b.length >= 6 && b.length < KARATSUBA_SQUARES_FROM && isSame(a, b)) squareByRows(r, a);
  else if (b.length < KARATSUBA_FROM) mulByRows(r, a, b);
  else if (b.length > (a.length + 1) >>> 1) karatsuba(r, a, b, scratch);
  else mulByPieces(r, a, b, scratch);
}

const forProducts = new Scratch();

/** The product is longer than the transform. What wraps around is told apart by the lowest digits, which are worked out by themselves. */
function multiplyWrapped(r: Span, a: Span, b: Span, size: u32): void {
  const over = r.part(size);
  const x = a.part(0, over.length);
  const lowest = newSpan(2 * over.length);
  multiplySpans(lowest, x, isSame(a, b) ? x : b.part(0, over.length));
  multiplyByTransform(r.part(0, size), a, isSame(a, b) ? null : b, size);
  subSpans(over, r.part(0, over.length), lowest.part(0, over.length));
  lowest.copy(over);
  subSpans(r, r, lowest.part(0, over.length));
}

/** Of a product by a transform of that size, or without one, in nanoseconds or so. */
function effort(longer: u32, shorter: u32, size: u32): number {
  if (size === 0) return 4.1 * longer * shorter ** 0.585;
  const over = longer + shorter - size;
  if (over > shorter || over * 2 > size) return Infinity;
  return size * (7 * Math.log2(size) + 15) + (over > 1 ? effort(over, over, bestSize(over, over)) : 0);
}

function bestSize(longer: u32, shorter: u32): u32 {
  if (shorter < TRANSFORM_FROM) return 0;
  const whole = 1 << (32 - Math.clz32(longer + shorter - 2));
  const size = effort(longer, shorter, whole >>> 1) < effort(longer, shorter, whole) ? whole >>> 1 : whole;
  return effort(longer, shorter, size) < effort(longer, shorter, 0) ? size : 0;
}

/** `r = a * b`. Neither is empty, `r` is as long as both together and overlaps neither. */
export function multiplySpans(r: Span, a: Span, b: Span): void {
  if (a.length < b.length) return multiplySpans(r, b, a);
  if (b.length < KARATSUBA_FROM) return product(r, a, b, r);
  const size = bestSize(a.length, b.length);
  if (size === 0) product(r, a, b, forProducts.take(4 * Math.min(a.length, 2 * b.length) + 160));
  else if (size + 1 < r.length) multiplyWrapped(r, a, b, size);
  else multiplyByTransform(r, a, isSame(a, b) ? null : b, size);
}

// ── quotients ──

/** `(high * 2^64 + low) / d`, where the top bit of `d` is set and `high < d`. */
function divideWide(high: u64, low: u64, d: u64): u64 {
  const d1 = d >> 32n;
  const d0 = d & 0xffffffffn;
  const half = (upper: u64, next: u64): u64 => {
    let q = upper / d1;
    let rest = upper - q * d1;
    while (rest >> 32n === 0n && (q >> 32n !== 0n || q * d0 > ((rest << 32n) | next))) {
      q--;
      rest += d1;
    }
    return q;
  };
  const q1 = half(high, low >> 32n);
  return (q1 << 32n) | half(wrapU64((high << 32n) + (low >> 32n) - q1 * d), low & 0xffffffffn);
}

class Step implements Value {
  constructor(
    readonly quotient: u64,
    readonly rest: u64,
  ) {}
}

/** A digit to divide by, many times (Möller and Granlund, Improved division by invariant integers). */
let inverted: u64 = 0n;
let lastInverse: u64 = 0n;

/** One divides by the same number again and again. */
function inverseOf(d: u64): u64 {
  if (d !== inverted) lastInverse = divideWide(ALL_ONES - d, ALL_ONES, d);
  inverted = d;
  return lastInverse;
}

export class Divisor implements Value {
  readonly shift: Int<0, 63>;
  readonly d: u64;
  readonly inverse: u64;

  constructor(digit: u64) {
    this.shift = clz64(digit) & 63;
    this.d = digit << u64(this.shift);
    this.inverse = inverseOf(this.d);
  }

  /** `(high * 2^64 + low) / d`, where `high < d` */
  step(high: u64, low: u64): Step {
    "use inline";
    const q0 = wrapU64(this.inverse * high + low);
    let q = wrapU64(mulHigh(this.inverse, high) + high + (q0 < low ? 2n : 1n));
    let rest = wrapU64(low - q * this.d);
    if (rest > q0) {
      q = wrapU64(q - 1n);
      rest = wrapU64(rest + this.d);
    }
    return rest >= this.d ? new Step(q + 1n, rest - this.d) : new Step(q, rest);
  }
}

/** `q = a / by`, where `a` is not empty and `q` may be `a`. Returns the remainder. */
export function divideRow(q: Span, a: Span, by: Divisor): u64 {
  const { d: qd, at: qa } = q;
  const { d: ad, at: aa, length: n } = a;
  check(n <= qd.length - qa && n <= ad.length - aa && n > 0);
  const up = u64(by.shift);
  const down = u64(64 - by.shift);
  let high = ad[aa + (n - 1)];
  let rest = high >> down;
  for (let i = n - 1; i > 0; i--) {
    const low = ad[aa + (i - 1)];
    const s = by.step(rest, wrapU64(high << up) | (low >> down));
    qd[qa + i] = s.quotient;
    rest = s.rest;
    high = low;
  }
  const last = by.step(rest, wrapU64(high << up));
  qd[qa] = last.quotient;
  return last.rest >> up;
}

/** The two top digits of a divisor, with the inverse that the same paper divides three digits by two with. */
class Top implements Value {
  readonly high: u64;
  readonly low: u64;
  readonly inverse: u64;

  constructor(v: Span) {
    const high = v.get(v.length - 1);
    const low = v.get(v.length - 2);
    let inverse = inverseOf(high);
    let p = wrapU64(high * inverse + low);
    if (p < low) {
      inverse -= p >= high ? 2n : 1n;
      p = wrapU64(p - (p >= high ? high + high : high));
    }
    const above = mulHigh(inverse, low);
    p = wrapU64(p + above);
    if (p < above) inverse -= p > high || (p === high && wrapU64(inverse * low) >= low) ? 2n : 1n;
    this.high = high;
    this.low = low;
    this.inverse = inverse;
  }
}

function divideByRows(q: Span, u: Span, v: Span, top: Top): u64 {
  const n = v.length;
  const upper = u.part(q.length);
  const overflows = compareSpans(upper, v) >= 0;
  if (overflows) subSpans(upper, upper, v);
  const { high, low, inverse } = top;
  const lower = v.part(0, n - 2);
  let u2 = u.get(q.length + n - 1);
  for (let j = q.length - 1; j >= 0; j--) {
    const u1 = u.get(j + n - 1);
    if (u2 === high && u1 === low) {
      subMulRow(u.d, u.at + j, v, ALL_ONES);
      u2 = u.get(j + n - 1);
      q.set(j, ALL_ONES);
      continue;
    }
    const u0 = u.get(j + n - 2);
    const q0 = wrapU64(inverse * u2 + u1);
    let digit = wrapU64(mulHigh(inverse, u2) + u2 + (q0 < u1 ? 1n : 0n));
    const t0 = wrapU64(low * digit);
    const s0 = wrapU64(u0 - low);
    let r0 = wrapU64(s0 - t0);
    let r1 = wrapU64(u1 - digit * high - high - (u0 < low ? 1n : 0n) - mulHigh(low, digit) - (s0 < t0 ? 1n : 0n));
    const back = r1 >= q0 ? ALL_ONES : 0n;
    digit = wrapU64(digit + 1n + back);
    r0 = wrapU64(r0 + (low & back));
    r1 = wrapU64(r1 + (high & back) + (r0 < (low & back) ? 1n : 0n));
    if (r1 > high || (r1 === high && r0 >= low)) {
      digit = wrapU64(digit + 1n);
      r1 = wrapU64(r1 - high - (r0 < low ? 1n : 0n));
      r0 = wrapU64(r0 - low);
    }
    const owed = subMulInPlace(u.d, u.at + j, lower, digit);
    const borrow = r0 < owed ? 1n : 0n;
    u.set(j + n - 2, wrapU64(r0 - owed));
    u2 = wrapU64(r1 - borrow);
    if (r1 < borrow) {
      const rest = u.part(j, j + n - 1);
      u2 = wrapU64(u2 + high + addSpans(rest, rest, v.part(0, n - 1)));
      digit--;
    }
    q.set(j, digit);
  }
  u.set(n - 1, u2);
  return overflows ? 1n : 0n;
}

/** The quotient is no longer than `v`. It is guessed from the top of `v`, then put right. */
function divideByTop(q: Span, u: Span, v: Span, top: Top, scratch: Span): u64 {
  const n = v.length;
  const h = q.length;
  if (h < RECURSIVE_DIVISION_FROM) return divideByRows(q, u, v, top);
  if (h === n) {
    const k = h >>> 1;
    const above = divideByTop(q.part(k), u.part(k), v, top, scratch);
    divideByTop(q.part(0, k), u.part(0, n + k), v, top, scratch);
    return above;
  }
  let above = divideByTop(q, u.part(n - h), v.part(n - h), top, scratch);
  const rest = u.part(0, n);
  const ignored = v.part(0, n - h);
  multiplySpans(scratch.part(0, n), q, ignored);
  let borrow = subSpans(rest, rest, scratch.part(0, n));
  if (above !== 0n) borrow += subSpans(rest.part(h), rest.part(h), ignored);
  while (borrow !== 0n) {
    above -= decrement(q);
    borrow -= addSpans(rest, rest, v);
  }
  return above;
}

/**
 * `q = u / v`, and the remainder is left at the bottom of `u`. `v` has two digits or more and its top bit is set, `u` is as long as `q`
 * and `v` together, and its top `v.length` digits are less than `v`.
 */
export function divideSpans(q: Span, u: Span, v: Span): void {
  const n = v.length;
  const top = new Top(v);
  if (n < RECURSIVE_DIVISION_FROM) return void divideByRows(q, u, v, top);
  const scratch = newSpan(n);
  for (let end = q.length; end > 0; ) {
    const start = end - (end % n === 0 ? n : end % n);
    divideByTop(q.part(start, end), u.part(start, end + n), v, top, scratch);
    end = start;
  }
}
