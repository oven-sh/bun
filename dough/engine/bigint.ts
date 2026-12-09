"use dough";
import { bitsOf, check, clz64, ctz64, fixed, floatOf, int, low64, mulHigh, mulWide, shr128, u64 } from "dough";
import { wrapAddWords, wrapSubWords, wrapU64 } from "dough";
import { FEW, FEW_TO_DIVIDE, FEW_TO_MULTIPLY, lessened, ofFew, productOfFew, restOfFew } from "./bigint-few.ts";
import { restOfNear, squareOfFew, SQUARES_FROM } from "./bigint-few.ts";
import { addDigit, addMulRow, addProduct, addSpans, ALL_ONES, compareSpans, divideRow, divideSpans, Divisor } from "./digits.ts";
import { mulFew, mulRow, multiplySpans, Scratch, shiftDown, shiftUp, Span, subSpans } from "./digits.ts";
import type { Digits, Two } from "./digits.ts";
import { Arith, bigFromString, bigToString, describe, throwRange, throwSyntax, throwType, toPrimitive, unrolls } from "./index.ts";
import type { JS } from "./index.ts";

export const MAX_BIGINT_BITS = 1 << 30;
export const MAX_DIGITS = 1 << 24;
type Count = Int<0, 33554432>;

abstract class Header implements Alone {
  /** The digits in use. The last of them is not zero. */
  size: Count = 0;
  /** 1 if it is negative. */
  sign: u32 = 0;
  constructor(readonly room: Int<0, 2147483647>) {}
}

export class JSBigInt extends Header {
  /** Of the absolute value. Those that are not in use are zero. */
  readonly digits: Tail<Fixed<u64>>;

  constructor(room: Int<0, 2147483647>) {
    super(room);
    this.digits = fixed<u64>(room, 0n);
  }

  get isNegative(): boolean {
    return this.sign !== 0;
  }

  isZero(): boolean {
    return this.size === 0;
  }

  used(): Span {
    return new Span(this.digits, 0, this.size);
  }

  all(): Span {
    return new Span(this.digits, 0, this.room);
  }

  /** Ends the making of it. */
  settled(negative: boolean): JSBigInt {
    let n: int = this.digits.length;
    while (n > 0 && this.digits[n - 1] === 0n) n--;
    if (n > MAX_DIGITS) tooBig();
    this.size = n;
    this.sign = negative && n > 0 ? 1 : 0;
    return this;
  }

  /** Likewise, if there is a digit, only the last can be zero and it is not too big. */
  nearlySettled(sign: u32): JSBigInt {
    "use inline";
    const last = this.digits.length - 1;
    this.size = this.digits[last] === 0n ? last : last + 1;
    this.sign = sign;
    return this;
  }

  bitLength(): Int<0, 2147483648> {
    const n = this.size;
    return n === 0 ? 0 : n * 64 - clz64(this.digits[n - 1]);
  }

  hash(): u32 {
    let h = u64(this.sign);
    for (let i = 0; i < this.size; i++) h = wrapU64((h ^ this.digits[i]) * 0x9e3779b97f4a7c15n);
    return int(h >> 33n);
  }

  /** Modulo 2^64 */
  fits64(isSigned: boolean): boolean {
    "use inline";
    return this.size <= 1 && (isSigned ? (this.low64() >> 63n === 1n) === this.isNegative : !this.isNegative);
  }

  low64(): u64 {
    if (this.size === 0) return 0n;
    return this.isNegative ? wrapU64(-this.digits[0]) : this.digits[0];
  }

  private withSign(negative: boolean): JSBigInt {
    const r = new JSBigInt(this.size);
    r.all().copy(this.used());
    return r.nearlySettled(negative ? 1 : 0);
  }

  negated(): JSBigInt {
    return this.size === 0 ? this : this.withSign(!this.isNegative);
  }

  toNumber(): number {
    const n = this.size;
    if (n === 0) return 0;
    let size = Number(this.digits[n - 1]);
    if (n > 16) {
      size = Infinity;
    } else if (n > 1) {
      const zeros = clz64(this.digits[n - 1]);
      let top = wrapU64(this.digits[n - 1] << u64(zeros)) | (this.digits[n - 2] >> u64(64 - zeros));
      if ((top & 0x7ffn) === 0x400n && trailingZeros(this) < (n - 1) * 64 - zeros) top |= 1n;
      size = Number(top) * floatOf(u64(1023 + (n - 1) * 64 - zeros) << 52n);
    }
    return this.isNegative ? -size : size;
  }

  toString(radix: int): string {
    return bigToString(this, radix);
  }
}

export function tooBig(): never {
  "use cold";
  throwRange("Out of memory: BigInt generated from this operation is too big");
}

export const BIG_ZERO = new JSBigInt(0);

export function bigOfDigit(digit: u64, negative: boolean): JSBigInt {
  if (digit === 0n) return BIG_ZERO;
  const r = new JSBigInt(1);
  r.digits[0] = digit;
  r.size = 1;
  r.sign = negative ? 1 : 0;
  return r;
}

function ofTwoDigits(low: u64, high: u64, negative: boolean): JSBigInt {
  const r = new JSBigInt(2);
  r.digits[0] = low;
  r.digits[1] = high;
  r.size = high === 0n ? 1 : 2;
  r.sign = negative ? 1 : 0;
  return r;
}

export const BIG_ONE = bigOfDigit(1n, false);
export const MINUS_ONE = bigOfDigit(1n, true);

export function bigFromInt(x: int): JSBigInt {
  return x === 1 ? BIG_ONE : x === -1 ? MINUS_ONE : bigOfDigit(u64(Math.abs(x)), x < 0);
}

export function bigFromU64(x: u64): JSBigInt {
  return bigOfDigit(x, false);
}

export function bigFromI64(bits: u64): JSBigInt {
  return bits >> 63n === 0n ? bigOfDigit(bits, false) : bigOfDigit(wrapU64(-bits), true);
}

/** `NumberToBigInt` */
export function bigFromNumber(x: number): JSBigInt {
  if (!Number.isInteger(x)) throwRange("Not an integer");
  const size = Math.abs(x);
  if (size < 18446744073709551616) return bigOfDigit(u64(size), x < 0);
  const bits = bitsOf(size);
  return shiftedLeft(bigOfDigit((bits & 0xfffffffffffffn) | 0x10000000000000n, x < 0), int(bits >> 52n) - 1075);
}

export function toBigInt(v: JS): JSBigInt {
  if (v instanceof JSBigInt) return v;
  const p = toPrimitive(v, "number");
  if (p instanceof JSBigInt) return p;
  if (typeof p === "boolean") return p ? BIG_ONE : BIG_ZERO;
  if (typeof p !== "string") throwType("Invalid argument type in ToBigInt operation");
  return bigFromString(p) ?? throwSyntax("Failed to parse String to BigInt");
}

// ── comparison ──

function compareSizes(a: JSBigInt, b: JSBigInt): int {
  "use inline";
  const n = a.size, x = a.digits, y = b.digits;
  if (n !== b.size) return n - b.size;
  check(n <= x.length && n <= y.length);
  for (let i = n - 1; i >= 0; i--) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

/** Negative, zero or positive. */
export function compareBigs(a: JSBigInt, b: JSBigInt): int {
  if (a.sign !== b.sign) return b.sign - a.sign;
  const order = compareSizes(a, b);
  return a.isNegative ? 0 - order : order;
}

/** NaN if `b` is. */
export function compareBigToNumber(a: JSBigInt, b: number): number {
  if (a.size > 1 && Math.abs(b) < 18446744073709551616) return a.isNegative ? -1 : 1;
  const near = a.toNumber();
  if (near !== b) return near < b ? -1 : near > b ? 1 : NaN;
  return isFinite(b) ? compareBigs(a, bigFromNumber(b)) : -b;
}

// ── arithmetic ──

/** Up to so many digits, it is quickest to take one after the other. */
const SHORT = 16;

/** Of the absolute values. `b` is no longer. */
function total(a: JSBigInt, b: JSBigInt, sign: u32): JSBigInt {
  if (a.size <= FEW && b.room >= a.size) return ofFew(Arith.Add, a.size, a, b, 0, sign);
  if (a.size <= FEW && b.size === 1) return ofFew(Arith.Add, a.size, a, b, 1, sign);
  const n = a.size, m = b.size, r = new JSBigInt(n + 1), x = a.digits, y = b.digits, z = r.digits;
  if (n > SHORT) {
    z[n] = addSpans(r.all(), a.used(), b.used());
    return r.settled(sign !== 0);
  }
  check(m <= n && n <= x.length && m <= y.length && n < z.length);
  let carry = 0n, i = 0;
  for (; i < m; i++) [z[i], carry] = wrapAddWords<Two>(wrapAddWords<Two>([x[i], 0n], [y[i], 0n]), [carry, 0n]);
  for (; i < n; i++) [z[i], carry] = wrapAddWords<Two>([x[i], 0n], [carry, 0n]);
  z[n] = carry;
  return r.nearlySettled(sign);
}

/** Likewise. `b` is no larger. */
function difference(a: JSBigInt, b: JSBigInt, sign: u32): JSBigInt {
  if (a.size <= FEW && b.room >= a.size) return ofFew(Arith.Sub, a.size, a, b, 0, sign);
  if (a.size <= FEW && b.size === 1) return ofFew(Arith.Sub, a.size, a, b, 1, sign);
  const n = a.size, m = b.size, r = new JSBigInt(n), x = a.digits, y = b.digits, z = r.digits;
  if (n > SHORT) {
    subSpans(r.all(), a.used(), b.used());
    return r.settled(sign !== 0);
  }
  check(m <= n && n <= x.length && m <= y.length && n <= z.length);
  let owed = 0n, i = 0;
  for (; i < m; i++) [z[i], owed] = wrapSubWords<Two>(wrapSubWords<Two>([x[i], 0n], [y[i], 0n]), [owed & 1n, 0n]);
  for (; i < n; i++) [z[i], owed] = wrapSubWords<Two>([x[i], 0n], [owed & 1n, 0n]);
  return n > 1 && z[n - 2] !== 0n ? r.nearlySettled(sign) : r.settled(sign !== 0);
}

/** `a + b`, as if `b` had the sign that is given. */
function sum(a: JSBigInt, b: JSBigInt, sign: u32): JSBigInt {
  if (a.size === 1 && b.size === 1) {
    const x = a.digits[0];
    const y = b.digits[0];
    if (a.sign !== sign) return x >= y ? bigOfDigit(x - y, a.isNegative) : bigOfDigit(y - x, !a.isNegative);
    const low = wrapU64(x + y);
    return low < x ? ofTwoDigits(low, 1n, a.isNegative) : bigOfDigit(low, a.isNegative);
  }
  if (a.size === 2 && b.size === 1 && a.digits[1] !== ALL_ONES) {
    const x = a.digits[0];
    const y = b.digits[0];
    if (a.sign !== sign) return ofTwoDigits(wrapU64(x - y), x < y ? a.digits[1] - 1n : a.digits[1], a.isNegative);
    return ofTwoDigits(wrapU64(x + y), wrapU64(x + y) < x ? a.digits[1] + 1n : a.digits[1], a.isNegative);
  }
  if (b.size === 0) return a;
  if (a.size === 0) return b.sign === sign ? b : b.negated();
  if (a.sign === sign) return a.size >= b.size ? total(a, b, sign) : total(b, a, sign);
  const isLess = compareSizes(a, b) < 0;
  return difference(isLess ? b : a, isLess ? a : b, isLess ? sign : a.sign);
}

export function addBigs(a: JSBigInt, b: JSBigInt): JSBigInt {
  return sum(a, b, b.sign);
}

export function multiplyBigs(a: JSBigInt, b: JSBigInt): JSBigInt {
  const negative = a.sign !== b.sign;
  if (a.size === 1 && b.size === 1) return ofTwoDigits(wrapU64(a.digits[0] * b.digits[0]), mulHigh(a.digits[0], b.digits[0]), negative);
  if (a.size === 0 || b.size === 0) return BIG_ZERO;
  if (a.size + b.size > MAX_DIGITS + 1) tooBig();
  const n = Math.max(a.size, b.size);
  if (unrolls() && a === b && n >= SQUARES_FROM && n <= FEW_TO_MULTIPLY) return squareOfFew(a);
  if (unrolls() && n <= FEW_TO_MULTIPLY && a.size + b.size + 1 >= 2 * n && a.room >= n && b.room >= n) return productOfFew(n, a, b);
  const r = new JSBigInt(a.size + b.size);
  if (b.size === 1) r.digits[a.size] = mulRow(r.all(), a.used(), b.digits[0], 0n);
  else if (a.size === 1) r.digits[b.size] = mulRow(r.all(), b.used(), a.digits[0], 0n);
  else if (a.size + b.size <= 8) mulFew(r.digits, a.digits, a.size as Int<1, 8>, b.digits, b.size as Int<1, 8>);
  else if (n <= FEW_TO_MULTIPLY) addProduct(r.all(), (a.size === n ? a : b).used(), (a.size === n ? b : a).used(), 0, r.room);
  else multiplySpans(r.all(), a.used(), b.used());
  return r.room > MAX_DIGITS ? r.settled(negative) : r.nearlySettled(a.sign ^ b.sign);
}

export class Division implements Value {
  constructor(
    readonly quotient: JSBigInt,
    readonly rest: JSBigInt,
  ) {}
}

const scratch = new Scratch();

/** The 64 bits of `a` from that one on. */
function bitsFrom(a: JSBigInt, bit: u32): u64 {
  const i = bit >>> 6;
  const low = a.digits[i] >> u64(bit & 63);
  return i + 1 < a.size ? low | wrapU64(a.digits[i + 1] << u64(64 - (bit & 63))) : low;
}

/** `a` has at most 31 bits more than `b`, so that their first bits give the quotient or one more. */
function nearQuotient(a: JSBigInt, b: JSBigInt): u64 {
  "use inline";
  const from = a.bitLength() - 64, high = bitsFrom(a, from), low = bitsFrom(b, from);
  if (high - low < low) return 1n;
  return low >> 50n === 0n ? high / low : u64(Math.trunc(int(high >> 32n) / int(low >> 32n)));
}

function shortDivision(a: JSBigInt, b: JSBigInt, wantsQuotient: boolean): Division {
  let q = nearQuotient(a, b);
  const n = b.size, r = new JSBigInt(n), x = a.digits, y = b.digits, z = r.digits;
  check(n <= x.length && n <= y.length && n <= z.length);
  let owed = 0n;
  for (let i = 0; i < n; i++) {
    const p = mulWide(y[i], q);
    const [left, above] = wrapSubWords<Two>(wrapSubWords<Two>([x[i], 0n], [low64(p), shr128(p, 64)]), [owed, 0n]);
    z[i] = left;
    owed = wrapU64(-above);
  }
  if (owed !== (a.size > n ? x[n] : 0n)) {
    addSpans(r.all(), r.all(), b.used());
    q--;
  }
  return new Division(wantsQuotient ? bigOfDigit(q, a.sign !== b.sign) : BIG_ZERO, r.settled(a.isNegative));
}

/** `b` has two digits or more, and is not larger than `a`. What is not wanted may be zero. */
function longDivision(a: JSBigInt, b: JSBigInt, wantsQuotient: boolean, wantsRest: boolean): Division {
  if (a.bitLength() - b.bitLength() < 32) return shortDivision(a, b, wantsQuotient);
  const n = b.size;
  const m = a.size - n + 1;
  const shift = clz64(b.digits[n - 1]) & 63;
  const work = scratch.take(2 * (n + m));
  const u = work.part(0, n + m);
  const v = shift === 0 ? b.used() : work.part(n + m, 2 * n + m);
  const q = wantsQuotient ? new JSBigInt(m) : BIG_ZERO;
  if (shift !== 0) shiftUp(v, b.used(), shift);
  u.set(a.size, shiftUp(u, a.used(), shift));
  divideSpans(wantsQuotient ? q.all() : work.part(2 * n + m), u, v);
  const r = wantsRest ? new JSBigInt(n) : BIG_ZERO;
  if (wantsRest) shiftDown(r.all(), u.part(0, n), shift);
  return new Division(q.settled(a.sign !== b.sign), r.settled(a.isNegative));
}

export function divideBigs(a: JSBigInt, b: JSBigInt): Division {
  if (compareSizes(a, b) < 0) return new Division(BIG_ZERO, a);
  if (b.size > 1) return longDivision(a, b, true, true);
  const q = new JSBigInt(a.size);
  const rest = divideRow(q.all(), a.used(), new Divisor(b.digits[0]));
  return new Division(q.settled(a.sign !== b.sign), bigOfDigit(rest, a.isNegative));
}

function quotient(a: JSBigInt, b: JSBigInt): JSBigInt {
  if (a.size === 1 && b.size === 1) return bigOfDigit(a.digits[0] / b.digits[0], a.sign !== b.sign);
  if (b.size === 0) throwRange("0 is an invalid divisor value.");
  return b.size > 1 && compareSizes(a, b) >= 0 ? longDivision(a, b, true, false).quotient : divideBigs(a, b).quotient;
}

/** It has only ones, but for the lowest digit. */
function isBelowPowerOfTwo(b: JSBigInt): boolean {
  const top = b.digits[b.size - 1];
  if ((top & wrapU64(top + 1n)) !== 0n || b.digits[0] === 0n) return false;
  for (let i = 1; i < b.size - 1; i++) if (b.digits[i] !== ALL_ONES) return false;
  return true;
}

/** That power leaves the same rest as what `b` lacks to it. `a` is no shorter. */
function restByFolding(a: JSBigInt, b: JSBigInt): JSBigInt {
  const n = b.size, top = b.digits[n - 1], whole = b.bitLength() >>> 6;
  const work = scratch.take(2 * a.size + 2);
  const u = work.part(0, a.size + 2);
  u.copy(a.used());
  for (let size: int = a.size; size > n || u.get(n - 1) > top; ) {
    const high = work.part(a.size + 2, a.size + 2 + size - whole);
    shiftDown(high, u.part(whole, size), b.bitLength() & 63);
    u.set(n - 1, u.get(n - 1) & top);
    u.part(n, size + 1).clear();
    size = Math.max(n, high.length) + 1;
    addDigit(u.part(high.length, size), addMulRow(u.d, u.at, high, wrapU64(0n - b.digits[0])));
    while (size > n && u.get(size - 1) === 0n) size--;
  }
  const r = new JSBigInt(n);
  if (compareSpans(u.part(0, n), b.used()) >= 0) subSpans(r.all(), u.part(0, n), b.used());
  else r.all().copy(u.part(0, n));
  return r.settled(a.isNegative);
}

/** Up to so many digits, the inverse of a divisor is of use. */
const INVERTED_TO = 96;
/** The last divisors, and what has been found for those that have come again. */
const divisors = fixed<JSBigInt | null>(8, null);
const aids = fixed<JSBigInt | null>(8, null);
const padded = fixed<u64>(2 * FEW_TO_DIVIDE, 0n);

/** `2 ** (128 * b.size) / b`, or one if it lacks very little to a power of two, or zero if neither is any help. */
function aidFor(b: JSBigInt): JSBigInt {
  "use cold";
  const n = b.size, isBelow = isBelowPowerOfTwo(b);
  if (isBelow && n > FEW_TO_DIVIDE) return BIG_ZERO;
  if (isBelow && clz64(wrapU64(-b.digits[0])) > 2 * clz64(b.digits[n - 1])) return BIG_ONE;
  const inverse = longDivision(shiftedLeft(BIG_ONE, 128 * n), b, true, false).quotient;
  return inverse.size === n + 1 ? inverse : BIG_ZERO;
}

function aidAtHand(b: JSBigInt): JSBigInt {
  "use inline";
  const i = int(wrapU64(b.digits[0] * 0x9e3779b97f4a7c15n) >> 61n);
  if (divisors[i] === b) return (aids[i] ??= aidFor(b));
  divisors[i] = b;
  aids[i] = null;
  return BIG_ZERO;
}

function paddedOf(a: JSBigInt): Digits {
  padded.fill(0n);
  new Span(padded, 0, a.size).copy(a.used());
  return padded;
}

/** By Barrett's method. */
function restOfMany(a: JSBigInt, b: JSBigInt, inverse: JSBigInt): JSBigInt {
  const n = b.size, r = new JSBigInt(n), upper = a.used().part(n - 1), m = upper.length;
  const work = scratch.take(2 * (n + m) + 1);
  work.clear();
  addProduct(work, inverse.used(), upper, n - 1, n + m + 1);
  const taken = work.part(n + m + 1);
  addProduct(taken, work.part(n + 1, n + m + 1), b.used(), 0, n + 1);
  const borrow = subSpans(r.all(), a.used().part(0, n), taken.part(0, n));
  return lessened(r, wrapU64((m > 1 ? upper.get(1) : 0n) - taken.get(n) - borrow), b, a.sign);
}

/** What is below the only bit of `b` */
function lowDigits(a: JSBigInt, b: JSBigInt): JSBigInt {
  const r = new JSBigInt(b.size);
  r.all().copy(a.used().part(0, b.size));
  r.digits[b.size - 1] &= b.digits[b.size - 1] - 1n;
  return r.settled(a.isNegative);
}

function longRemainder(a: JSBigInt, b: JSBigInt): JSBigInt {
  if (b.digits[0] === 0n && trailingZeros(b) === b.bitLength() - 1) return lowDigits(a, b);
  if (a.bitLength() - b.bitLength() < 32) return b.size <= FEW ? restOfNear(a, b, nearQuotient(a, b)) : shortDivision(a, b, false).rest;
  const aid = unrolls() && a.size <= 2 * b.size && b.size <= INVERTED_TO ? aidAtHand(b) : BIG_ZERO;
  if (unrolls() && aid !== BIG_ZERO && b.size > FEW_TO_DIVIDE) return restOfMany(a, b, aid);
  if (unrolls() && aid !== BIG_ZERO) return restOfFew(a.room >= 2 * b.size ? a.digits : paddedOf(a), b, aid, a.sign);
  return b.size > 2 && a.size <= 4 * b.size && isBelowPowerOfTwo(b) ? restByFolding(a, b) : longDivision(a, b, false, true).rest;
}

function remainder(a: JSBigInt, b: JSBigInt): JSBigInt {
  if (a.size === 1 && b.size === 1) return bigOfDigit(a.digits[0] % b.digits[0], a.isNegative);
  if (b.size === 0) throwRange("0 is an invalid divisor value.");
  if (compareSizes(a, b) < 0) return a;
  if (b.size > 1) return longRemainder(a, b);
  return bigOfDigit(divideRow(scratch.take(a.size), a.used(), new Divisor(b.digits[0])), a.isNegative);
}

function trailingZeros(a: JSBigInt): int {
  let i = 0;
  while (a.digits[i] === 0n) i++;
  return i * 64 + ctz64(a.digits[i]);
}

function power(a: JSBigInt, b: JSBigInt): JSBigInt {
  if (b.isNegative) throwRange("Negative exponent is not allowed");
  if (b.size === 0) return BIG_ONE;
  if (a.bitLength() <= 1) return (b.digits[0] & 1n) === 0n && a.isNegative ? BIG_ONE : a;
  if (b.size > 1 || b.digits[0] >= u64(MAX_BIGINT_BITS)) tooBig();
  const exponent: i32 = int(b.digits[0]);
  const mayBeTooBig = a.size * exponent > MAX_DIGITS;
  if (mayBeTooBig && ((a.size - 1) * 64 + Math.log2(Number(a.digits[a.size - 1]))) * exponent > MAX_BIGINT_BITS + 1) tooBig();
  const zeros = trailingZeros(a);
  const odd = shiftedRight(a, zeros);
  let r = odd;
  for (let bit = 30 - Math.clz32(exponent); bit >= 0; bit--) {
    r = multiplyBigs(r, r);
    if (((exponent >> bit) & 1) !== 0) r = multiplyBigs(r, odd);
  }
  return shiftedLeft(r, zeros * exponent);
}

// ── bits ──

function shiftedLeft(a: JSBigInt, by: int): JSBigInt {
  if (by === 0 || a.size === 0) return a;
  if (a.size === 1 && by < 64) return ofTwoDigits(wrapU64(a.digits[0] << u64(by)), a.digits[0] >> u64(64 - by), a.isNegative);
  if (a.size <= FEW && by < 64) return ofFew(Arith.Shl, a.size, a, a, by, a.sign);
  const bits = a.bitLength() + by;
  if (bits > MAX_BIGINT_BITS) tooBig();
  const r = new JSBigInt((bits + 63) >>> 6);
  const whole = by >>> 6;
  const out = shiftUp(r.all().part(whole), a.used(), by & 63);
  if (out !== 0n) r.digits[whole + a.size] = out;
  return r.nearlySettled(a.sign);
}

function shiftedRight(a: JSBigInt, by: int): JSBigInt {
  if (by === 0) return a;
  if (by >= a.bitLength()) return a.isNegative ? MINUS_ONE : BIG_ZERO;
  const whole = by >>> 6;
  if (whole + 1 === a.size && !a.isNegative) return bigOfDigit(a.digits[whole] >> u64(by & 63), false);
  if (a.size <= FEW && by < 64 && !a.isNegative) return ofFew(Arith.Shr, a.size, a, a, by, 0);
  const roundsDown = a.isNegative && trailingZeros(a) < by;
  const r = new JSBigInt(a.size - whole + (roundsDown ? 1 : 0));
  shiftDown(r.all(), a.used().part(whole), by & 63);
  if (!roundsDown) return r.nearlySettled(a.sign);
  addDigit(r.all(), 1n);
  return r.settled(true);
}

function shifted(a: JSBigInt, b: JSBigInt, left: boolean): JSBigInt {
  if (b.size === 0) return a;
  const by = b.size > 1 || b.digits[0] > u64(MAX_BIGINT_BITS) ? MAX_BIGINT_BITS + 1 : int(b.digits[0]);
  return left !== b.isNegative ? shiftedLeft(a, by) : shiftedRight(a, by);
}

/** On the lowest `n` digits of the two's complements. */
function bitwise(op: Arith, a: JSBigInt, b: JSBigInt, n: Count, combine: (x: u64, y: u64) => u64): JSBigInt {
  "use inline";
  if ((a.sign | b.sign) === 0 && n <= FEW) {
    if (n <= 1) return bigOfDigit(combine(a.low64(), b.low64()), false);
    if (a.room >= n && b.room >= n) return ofFew(op, n, a, b, 0, 0);
  }
  const r = new JSBigInt(n);
  const an = a.size;
  const bn = b.size;
  check(an <= a.digits.length && bn <= b.digits.length);
  const flipA = wrapU64(-u64(a.sign));
  const flipB = wrapU64(-u64(b.sign));
  const flip = combine(flipA, flipB);
  let carryA = u64(a.sign);
  let carryB = u64(b.sign);
  let carry = flip & 1n;
  let i = 0;
  for (; i < n && (carryA | carryB | carry) !== 0n; i++) {
    const x = wrapU64(((i < an ? a.digits[i] : 0n) ^ flipA) + carryA);
    const y = wrapU64(((i < bn ? b.digits[i] : 0n) ^ flipB) + carryB);
    const z = wrapU64((combine(x, y) ^ flip) + carry);
    carryA = x < carryA ? 1n : 0n;
    carryB = y < carryB ? 1n : 0n;
    carry = z < carry ? 1n : 0n;
    r.digits[i] = z;
  }
  for (; i < n && i < an && i < bn; i++) r.digits[i] = combine(a.digits[i] ^ flipA, b.digits[i] ^ flipB) ^ flip;
  for (; i < n && i < an; i++) r.digits[i] = combine(a.digits[i] ^ flipA, flipB) ^ flip;
  for (; i < n && i < bn; i++) r.digits[i] = combine(flipA, b.digits[i] ^ flipB) ^ flip;
  return r.settled(flip !== 0n);
}

function and(a: JSBigInt, b: JSBigInt): JSBigInt {
  const n = a.isNegative ? (b.isNegative ? Math.max(a.size, b.size) + 1 : b.size) : b.isNegative ? a.size : Math.min(a.size, b.size);
  return bitwise(Arith.And, a, b, n, (x, y) => x & y);
}

function or(a: JSBigInt, b: JSBigInt): JSBigInt {
  const n = a.isNegative ? (b.isNegative ? Math.min(a.size, b.size) : a.size) : b.isNegative ? b.size : Math.max(a.size, b.size);
  return bitwise(Arith.Or, a, b, n, (x, y) => x | y);
}

function xor(a: JSBigInt, b: JSBigInt): JSBigInt {
  return bitwise(Arith.Xor, a, b, Math.max(a.size, b.size) + (a.sign ^ b.sign), (x, y) => x ^ y);
}

export function complementBig(a: JSBigInt): JSBigInt {
  return sum(MINUS_ONE, a, a.sign ^ 1);
}

/** Replaces the lowest `bits` bits by their two's complement if `flips`, and clears the rest of the last digit. */
function truncate(r: JSBigInt, bits: int, flips: boolean): void {
  const d = r.digits;
  if (flips) {
    for (let i = 0; i < d.length; i++) d[i] ^= ALL_ONES;
    addDigit(r.all(), 1n);
  }
  d[d.length - 1] &= ALL_ONES >> u64(d.length * 64 - bits);
}

function lowBits(a: JSBigInt, bits: Int<1, 1073741825>): JSBigInt {
  const r = new JSBigInt((bits + 63) >>> 6);
  r.all().copy(a.used().part(0, Math.min(a.size, r.room)));
  truncate(r, bits, a.isNegative);
  return r;
}

export function asUintN(bits: int, a: JSBigInt): JSBigInt {
  if (bits === 0) return BIG_ZERO;
  if (!a.isNegative && a.bitLength() <= bits) return a;
  if (bits === 64) return bigFromU64(a.low64());
  if (bits > MAX_BIGINT_BITS) tooBig();
  return lowBits(a, bits).settled(false);
}

export function asIntN(bits: int, a: JSBigInt): JSBigInt {
  if (bits === 0) return BIG_ZERO;
  if (a.bitLength() < bits) return a;
  if (bits === 64) return bigFromI64(a.low64());
  const r = lowBits(a, bits);
  const negative = r.digits[r.room - 1] >> u64((bits - 1) & 63) !== 0n;
  truncate(r, bits, negative);
  return r.settled(negative);
}

export function bigOp(op: Arith, a: JSBigInt, b: JSBigInt): JSBigInt {
  switch (op) {
    case Arith.Add:
      return sum(a, b, b.sign);
    case Arith.Sub:
      return sum(a, b, b.sign ^ 1);
    case Arith.Mul:
      return multiplyBigs(a, b);
    case Arith.Div:
      return quotient(a, b);
    case Arith.Mod:
      return remainder(a, b);
    case Arith.Pow:
      return power(a, b);
    case Arith.Shl:
      return shifted(a, b, true);
    case Arith.Shr:
      return shifted(a, b, false);
    case Arith.UShr:
      throwType("BigInt does not support >>> operator");
    case Arith.And:
      return and(a, b);
    case Arith.Or:
      return or(a, b);
    case Arith.Xor:
      return xor(a, b);
  }
}
