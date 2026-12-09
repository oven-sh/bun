"use dough";
// What cryptography computes with: numbers of a few digits, without loops. `like` only says how many.
import { addWords, check, clz64, low64, mulWide, shr128, subWords, u64, wrapAddWords, wrapSubWords, wrapU64 } from "dough";
import { ALL_ONES, compareSpans, plus, subSpans } from "./digits.ts";
import type { Digits, Three, Two } from "./digits.ts";
import { Arith, BIG_ONE, JSBigInt } from "./index.ts";

export function unrolls(): true {
  return true;
}

export const FEW = 8;
export const FEW_TO_DIVIDE = 9;
export const FEW_TO_MULTIPLY = 16;
const O: u64 = 0n;

function read<T extends u64[]>(like: T, d: Digits): T {
  "use inline";
  check(d.length >= like.length);
  return like.map((_, i) => d[i]) as T;
}

/** Of these digits and the one above. The two highest are not both zero. */
function madeOf<T extends u64[]>(digits: T, above: u64, sign: u32): JSBigInt {
  "use inline";
  const r = new JSBigInt(digits.length + 1);
  digits.map((x, i) => (r.digits[i] = x));
  r.digits[digits.length] = above;
  return r.nearlySettled(sign);
}

function madeOfJust<T extends u64[]>(digits: T, sign: u32): JSBigInt {
  "use inline";
  const r = new JSBigInt(digits.length);
  digits.map((x, i) => (r.digits[i] = x));
  return digits[digits.length - 2] !== 0n ? r.nearlySettled(sign) : r.settled(sign !== 0);
}

function ofDigits<T extends u64[]>(op: Arith, a: Digits, b: Digits, by: int, sign: u32, ...like: T): JSBigInt {
  "use inline";
  const x = read(like, a), last = like.length - 1;
  if (op === Arith.Shl || op === Arith.Shr) {
    const power = wrapU64(1n << u64((op === Arith.Shl ? by : 64 - by) & 63));
    let above = 0n;
    const low = x.map(v => {
      const p = mulWide(v, power), both = low64(p) | above;
      above = shr128(p, 64);
      return both;
    }) as T;
    return op === Arith.Shl ? madeOf(low, above, sign) : madeOfJust(low.map((_, i) => (i < last ? low[i + 1] : above)) as T, sign);
  }
  const y = by === 1 ? (like.map((_, i) => (i === 0 ? b[0] : 0n)) as T) : read(like, b);
  if (op === Arith.Sub) return madeOfJust(wrapSubWords(x, y), sign);
  if (op !== Arith.Add) return madeOfJust(x.map((v, i) => (op === Arith.And ? v & y[i] : op === Arith.Or ? v | y[i] : v ^ y[i])) as T, 0);
  const [all, carry] = addWords(x, y);
  return madeOf(all, carry, sign);
}

/** On `n` digits of the absolute values, from two to `FEW`. A shift goes by `by`, from 1 to 63. Else 1 says that `b` has one digit. */
export function ofFew(op: Arith, n: int, a: JSBigInt, b: JSBigInt, by: int, sign: u32): JSBigInt {
  "use inline";
  switch (n) {
    case 2: return ofDigits(op, a.digits, b.digits, by, sign, O, O);
    case 3: return ofDigits(op, a.digits, b.digits, by, sign, O, O, O);
    case 4: return ofDigits(op, a.digits, b.digits, by, sign, O, O, O, O);
    case 5: return ofDigits(op, a.digits, b.digits, by, sign, O, O, O, O, O);
    case 6: return ofDigits(op, a.digits, b.digits, by, sign, O, O, O, O, O, O);
    case 7: return ofDigits(op, a.digits, b.digits, by, sign, O, O, O, O, O, O, O);
    default: return ofDigits(op, a.digits, b.digits, by, sign, O, O, O, O, O, O, O, O);
  }
}

function productOf<T extends u64[]>(x: JSBigInt, y: JSBigInt, ...like: T): JSBigInt {
  "use noinline";
  const n = like.length, made = new JSBigInt(2 * n), a = x.digits, b = y.digits, r = made.digits;
  let sum: Three = [0n, 0n, 0n];
  const column = (k: int): u64 => {
    "use inline";
    check(a.length >= n && b.length >= n && r.length >= 2 * n);
    like.map((_, i) => (i <= k && k - i < n ? (sum = plus(sum, a[i], b[k - i]))[0] : 0n));
    r[k] = sum[0];
    sum = [sum[1], sum[2], 0n];
    return 0n;
  };
  like.map((_, k) => column(k));
  like.map((_, k) => column(n + k));
  return x.size === y.size ? made.nearlySettled(x.sign ^ y.sign) : made.settled(x.sign !== y.sign);
}

/** Both have room for `n` digits, from two to `FEW_TO_MULTIPLY`, and one uses them. */
export function productOfFew(n: int, a: JSBigInt, b: JSBigInt): JSBigInt {
  "use inline";
  switch (n) {
    case 2: return productOf(a, b, O, O);
    case 3: return productOf(a, b, O, O, O);
    case 4: return productOf(a, b, O, O, O, O);
    case 5: return productOf(a, b, O, O, O, O, O);
    case 6: return productOf(a, b, O, O, O, O, O, O);
    case 7: return productOf(a, b, O, O, O, O, O, O, O);
    case 8: return productOf(a, b, O, O, O, O, O, O, O, O);
    case 9: return productOf(a, b, O, O, O, O, O, O, O, O, O);
    case 10: return productOf(a, b, O, O, O, O, O, O, O, O, O, O);
    case 11: return productOf(a, b, O, O, O, O, O, O, O, O, O, O, O);
    case 12: return productOf(a, b, O, O, O, O, O, O, O, O, O, O, O, O);
    case 13: return productOf(a, b, O, O, O, O, O, O, O, O, O, O, O, O, O);
    case 14: return productOf(a, b, O, O, O, O, O, O, O, O, O, O, O, O, O, O);
    case 15: return productOf(a, b, O, O, O, O, O, O, O, O, O, O, O, O, O, O, O);
    default: return productOf(a, b, O, O, O, O, O, O, O, O, O, O, O, O, O, O, O, O);
  }
}

function squareOf<T extends u64[]>(x: JSBigInt, ...like: T): JSBigInt {
  "use noinline";
  const n = like.length, made = new JSBigInt(2 * n), a = x.digits, r = made.digits;
  let sum: Three = [0n, 0n, 0n];
  const column = (k: int): u64 => {
    "use inline";
    check(a.length >= n && r.length >= 2 * n);
    let half: Three = [0n, 0n, 0n];
    like.map((_, i) => (2 * i < k && k - i < n ? (half = plus(half, a[i], a[k - i]))[0] : 0n));
    sum = wrapAddWords<Three>(wrapAddWords<Three>(sum, half), half);
    if ((k & 1) === 0) sum = plus(sum, a[k >> 1], a[k >> 1]);
    r[k] = sum[0];
    sum = [sum[1], sum[2], 0n];
    return 0n;
  };
  like.map((_, k) => column(k));
  like.map((_, k) => column(n + k));
  return made.nearlySettled(0);
}

export const SQUARES_FROM = 6;

/** From `SQUARES_FROM` digits to `FEW_TO_MULTIPLY` */
export function squareOfFew(a: JSBigInt): JSBigInt {
  "use inline";
  switch (a.size) {
    case 6: return squareOf(a, O, O, O, O, O, O);
    case 7: return squareOf(a, O, O, O, O, O, O, O);
    case 8: return squareOf(a, O, O, O, O, O, O, O, O);
    case 9: return squareOf(a, O, O, O, O, O, O, O, O, O);
    case 10: return squareOf(a, O, O, O, O, O, O, O, O, O, O);
    case 11: return squareOf(a, O, O, O, O, O, O, O, O, O, O, O);
    case 12: return squareOf(a, O, O, O, O, O, O, O, O, O, O, O, O);
    case 13: return squareOf(a, O, O, O, O, O, O, O, O, O, O, O, O, O);
    case 14: return squareOf(a, O, O, O, O, O, O, O, O, O, O, O, O, O, O);
    case 15: return squareOf(a, O, O, O, O, O, O, O, O, O, O, O, O, O, O, O);
    default: return squareOf(a, O, O, O, O, O, O, O, O, O, O, O, O, O, O, O, O);
  }
}

function lessOf<T extends u64[]>(a: Digits, above: u64, b: Digits, q: u64, sign: u32, ...like: T): JSBigInt {
  "use inline";
  const x = read(like, a), y = read(like, b);
  let owed = 0n;
  const left = x.map((digit, i) => {
    const p = mulWide(y[i], q);
    const [low, high] = wrapSubWords<Two>(wrapSubWords<Two>([digit, 0n], [low64(p), shr128(p, 64)]), [owed, 0n]);
    owed = wrapU64(-high);
    return low;
  }) as T;
  return madeOfJust(owed === above ? left : wrapAddWords(left, y), sign);
}

/** `a % b`, where `b` has from two to `FEW` digits, and the quotient is `q` or one less */
export function restOfNear(a: JSBigInt, b: JSBigInt, q: u64): JSBigInt {
  const above = a.size > b.size ? a.digits[b.size] : 0n;
  switch (b.size) {
    case 2: return lessOf(a.digits, above, b.digits, q, a.sign, O, O);
    case 3: return lessOf(a.digits, above, b.digits, q, a.sign, O, O, O);
    case 4: return lessOf(a.digits, above, b.digits, q, a.sign, O, O, O, O);
    case 5: return lessOf(a.digits, above, b.digits, q, a.sign, O, O, O, O, O);
    case 6: return lessOf(a.digits, above, b.digits, q, a.sign, O, O, O, O, O, O);
    case 7: return lessOf(a.digits, above, b.digits, q, a.sign, O, O, O, O, O, O, O);
    default: return lessOf(a.digits, above, b.digits, q, a.sign, O, O, O, O, O, O, O, O);
  }
}

/** By Barrett's method. `more` is one longer than the divisor. */
function restByInverse<T extends u64[]>(more: T, a: Digits, b: Digits, inverse: Digits): T {
  "use inline";
  const n = more.length - 1;
  let sum: Three = [0n, 0n, 0n];
  const next = (): u64 => {
    const low = sum[0];
    sum = [sum[1], sum[2], 0n];
    return low;
  };
  const upper = (k: int): u64 => {
    "use inline";
    check(a.length >= 2 * n && inverse.length > n);
    more.map((_, i) => (i <= k && k - i <= n ? (sum = plus(sum, a[n - 1 + i], inverse[k - i]))[0] : 0n));
    return next();
  };
  upper(n - 1);
  upper(n);
  const q = more.map((_, k) => upper(n + 1 + k)) as T;
  sum = [0n, 0n, 0n];
  const taken = more.map((_, k) => {
    check(b.length >= n);
    q.map((x, i) => (i <= k && k - i < n ? (sum = plus(sum, x, b[k - i]))[0] : 0n));
    return next();
  }) as T;
  const left = wrapSubWords(read(more, a), taken);
  const [less, borrow] = subWords(left, more.map((_, i) => (i < n ? b[i] : 0n)) as T);
  const keeps = wrapU64(-borrow);
  return less.map((x, i) => x ^ ((x ^ left[i]) & keeps)) as T;
}

/** The divisor lacks only `lacks` to the power of two that is `spare` bits below its end, so that this power leaves the same rest. */
function restByLack<T extends u64[]>(more: T, a: Digits, lacks: u64, spare: u64): T {
  "use inline";
  const n = more.length - 1, times = wrapU64(lacks << spare);
  check(a.length >= 2 * n);
  let carry = 0n;
  const once = more.map((_, i) => {
    if (i === n) return carry;
    const p = mulWide(a[n + i], times);
    const [low, high] = wrapAddWords<Two>(wrapAddWords<Two>([low64(p), shr128(p, 64)], [a[i], 0n]), [carry, 0n]);
    carry = high;
    return low;
  }) as T;
  const p = mulWide(wrapU64(carry << spare) | ((once[n - 1] >> 1n) >> (63n - spare)), lacks);
  const low = once.map((x, i) => (i === n ? 0n : i === n - 1 ? x & (ALL_ONES >> spare) : x)) as T;
  return wrapAddWords(low, more.map((_, i) => (i === 0 ? low64(p) : i === 1 ? shr128(p, 64) : 0n)) as T);
}

/** `r` and the digit above it exceed the rest by a small multiple of `b`. */
export function lessened(r: JSBigInt, above: u64, b: JSBigInt, sign: u32): JSBigInt {
  for (let left = above; left !== 0n || compareSpans(r.all(), b.used()) >= 0; ) left -= subSpans(r.all(), r.all(), b.used());
  return r.settled(sign !== 0);
}

function restOf<T extends u64[]>(a: Digits, b: JSBigInt, aid: JSBigInt, sign: u32, ...more: T): JSBigInt {
  "use noinline";
  const n = more.length - 1, top = b.digits[n - 1];
  const lacks = wrapU64(-b.digits[0]);
  const all = aid === BIG_ONE ? restByLack(more, a, lacks, u64(clz64(top) & 63)) : restByInverse(more, a, b.digits, aid.digits);
  const r = new JSBigInt(n);
  all.map((x, i) => (i < n ? (r.digits[i] = x) : 0n));
  return all[n] === 0n && all[n - 1] < top && all[n - 2] !== 0n ? r.nearlySettled(sign) : lessened(r, all[n], b, sign);
}

/**
 * `a % b`, where `b` has from two to `FEW_TO_DIVIDE` digits and `a` twice as many. `aid` is `2 ** (128 * b.size) / b`, or one if `b` has
 * only ones after its first zeros, but for the lowest digit, which lacks less than `2 ** 63` over four to the power of these zeros.
 */
export function restOfFew(a: Digits, b: JSBigInt, aid: JSBigInt, sign: u32): JSBigInt {
  "use inline";
  switch (b.size) {
    case 2: return restOf(a, b, aid, sign, O, O, O);
    case 3: return restOf(a, b, aid, sign, O, O, O, O);
    case 4: return restOf(a, b, aid, sign, O, O, O, O, O);
    case 5: return restOf(a, b, aid, sign, O, O, O, O, O, O);
    case 6: return restOf(a, b, aid, sign, O, O, O, O, O, O, O);
    case 7: return restOf(a, b, aid, sign, O, O, O, O, O, O, O, O);
    case 8: return restOf(a, b, aid, sign, O, O, O, O, O, O, O, O, O);
    default: return restOf(a, b, aid, sign, O, O, O, O, O, O, O, O, O, O);
  }
}
