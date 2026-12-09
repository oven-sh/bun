import * as P from "./primitives.ts";
import { Cpu, fused, simd128, simd256, withAvx2 } from "./simd.ts";

// Each function brings its argument close to a point of a table, where a few terms of the Taylor series are enough. What decides the
// last bit is carried in two doubles.

/** `high + low` */
export class Pair implements Value {
  constructor(
    readonly high: number,
    readonly low: number,
  ) {}
}

function best(x: number, f: <W = 128>(d: Cpu<W>, x: number) => number): number {
  "use inline";
  const more = simd256();
  return more !== null ? f(more, x) : f(simd128(), x);
}

function bestOfTwo(x: number, y: number, f: <W = 128>(d: Cpu<W>, x: number, y: number) => number): number {
  "use inline";
  const more = simd256();
  return more !== null ? f(more, x, y) : f(simd128(), x, y);
}

/** `a * b + c`, rounded once or twice. */
function mad<W>(d: Cpu<W>, a: number, b: number, c: number): number {
  "use inline";
  const f = withAvx2(d);
  return f !== null ? fused(f, a, b, c) : a * b + c;
}

/** `a + b * x + c * x ** 2 + e * x ** 3` */
function cubic<W>(d: Cpu<W>, x: number, square: number, a: number, b: number, c: number, e: number): number {
  "use inline";
  return mad(d, square, mad(d, x, e, c), mad(d, x, b, a));
}

function exactSum(a: number, b: number): Pair {
  "use inline";
  const high = a + b;
  const part = high - a;
  return new Pair(high, a - (high - part) + (b - part));
}

/** `a` is zero or at least as large as `b`. */
function quickSum(a: number, b: number): Pair {
  "use inline";
  const high = a + b;
  return new Pair(high, a - high + b);
}

/** Rounded to 26 bits. */
function upper(x: number): number {
  "use inline";
  const far = x * 134217729;
  return far - (far - x);
}

function exactProduct<W>(d: Cpu<W>, a: number, b: number): Pair {
  "use inline";
  const f = withAvx2(d);
  const high = a * b;
  if (f !== null) return new Pair(high, fused(f, a, b, -high));
  const a1 = upper(a);
  const b1 = upper(b);
  return new Pair(high, a1 * b1 - high + a1 * (b - b1) + (a - a1) * b1 + (a - a1) * (b - b1));
}

/** `short` has 26 bits at most. `low` may be as large as what follows the first 26 bits of `high`. */
function shortProduct<W>(d: Cpu<W>, short: number, b: number): Pair {
  "use inline";
  return withAvx2(d) !== null ? exactProduct(d, short, b) : new Pair(short * upper(b), short * (b - upper(b)));
}

/** `c + short * b`, where `c` is zero or about twice as large as the product, or the result is no smaller than `c` and below 2^53 times as large. */
function plusShortProduct<W>(d: Cpu<W>, c: number, short: number, b: number): Pair {
  "use inline";
  const f = withAvx2(d);
  const high = f !== null ? fused(f, short, b, c) : c + short * upper(b);
  return new Pair(high, f !== null ? fused(f, short, b, c - high) : c - high + short * upper(b) + short * (b - upper(b)));
}

/** `c - a * b`, which nearly cancels, so that a double holds it. */
function leftOver<W>(d: Cpu<W>, c: number, a: number, b: number): number {
  "use inline";
  const f = withAvx2(d);
  if (f !== null) return fused(f, -a, b, c);
  const back = exactProduct(d, a, b);
  return c - back.high - back.low;
}

/** `b.low` is below the last bit of `b.high`. */
function quotient<W>(d: Cpu<W>, a: Pair, b: Pair): Pair {
  "use inline";
  const inverse = 1 / b.high;
  const high = a.high * inverse;
  return new Pair(high, (leftOver(d, a.high, high, b.high) + mad(d, -high, b.low, a.low)) * inverse);
}

/** `a.high` is above zero. */
function root<W>(d: Cpu<W>, a: Pair): Pair {
  "use inline";
  const high = P.$sqrt(a.high);
  return new Pair(high, (leftOver(d, a.high, high, high) + a.low) * (0.5 / high));
}

function rounded(a: Pair): number {
  "use inline";
  return a.high + a.low;
}

function tidy(a: Pair): Pair {
  "use inline";
  return quickSum(a.high, a.low);
}

function twoTo(k: int): number {
  "use inline";
  return P.$floatOf(wrapU64(u64((k + 1023) & 2047) << 52n));
}

function withSignOf(x: number, size: number): number {
  "use inline";
  return x < 0 ? -size : size;
}

/** Adding it rounds to an integer, which ends up in the lowest bits. */
const ROUNDING = 6755399441055744;
const TINY = 7.450580596923828e-9;

function lowBits(x: number): i32 {
  "use inline";
  return int(P.$bitsOf(x) & 0xffffffffn) | 0;
}

// ── exp ──

let exps: Cache<Float64Array> = new Float64Array(0);

function loadExps(): void {
  "use cold";
  exps = $makeExps();
}

/** `x + more = n * LN2 / 128 + high + low`, where `low` is below a millionth. */
class Steps implements Value {
  constructor(
    readonly n: i32,
    readonly high: number,
    readonly low: number,
  ) {}
}

function stepsIn<W>(d: Cpu<W>, x: number): Steps {
  "use inline";
  if (exps.length === 0) loadExps();
  const shifted = mad(d, x, 128 * $INVERSE_LN2_1, ROUNDING);
  const steps = shifted - ROUNDING;
  return new Steps(lowBits(shifted), mad(d, steps, -$LN2_BY_128_1, x), steps * -$LN2_BY_128_2);
}

/** `(high + low) * 2 ** k`, rounded once, also if it is subnormal. */
function extremeExp(high: number, low: number, k: int): number {
  "use noinline";
  if (k > 0) return (high + low) * twoTo(k - 512) * twoTo(512);
  const by = twoTo(k + 1022);
  const near = high * by + low * by;
  if (near >= 1) return near * twoTo(-1022);
  const above = quickSum(1, high * by);
  return (above.high + (above.low + low * by) - 1) * twoTo(-1022);
}

/** `exp(x + more) * 2 ** extra`, where `more` is far smaller than `x`. */
function scaledExp<W>(d: Cpu<W>, x: number, more: number | null, extra: int): number {
  "use inline";
  if (!(Math.abs(x) < 750)) return x !== x ? x : x > 0 ? Infinity : 0;
  const s = stepsIn(d, x);
  const r = s.high + (more === null ? s.low : s.low + more);
  const square = r * r;
  const rest = mad(d, square, cubic(d, r, square, 0.5, 1 / 6, 1 / 24, 1 / 120), exps[2 * (s.n & 127) + 1] + r);
  const k = (s.n >> 7) + extra;
  if (k < -960 || k > 1022) return extremeExp(exps[2 * (s.n & 127)], exps[2 * (s.n & 127)] * rest, k);
  const scale = exps[2 * (s.n & 127)] * twoTo(k);
  return mad(d, scale, rest, scale);
}

export function $exp(x: number): number {
  return best(x, (d, x) => scaledExp(d, x, null, 0));
}

function halfExp(x: number): number {
  return best(x, (d, x) => scaledExp(d, x, null, -1));
}

/** For `x` from -40 to 36. `low` may be a hundredth of `high`. */
function expLessOne<W>(d: Cpu<W>, x: number): Pair {
  "use inline";
  const s = stepsIn(d, x);
  const r = s.high + s.low;
  const square = r * r;
  const tail = exps[2 * (s.n & 127) + 1];
  const series = mad(d, square * square, 1 / 720, cubic(d, r, square, 0.5, 1 / 6, 1 / 24, 1 / 120));
  const rest = mad(d, square, series, mad(d, tail, r, tail) + s.low);
  const scale = exps[2 * (s.n & 127)] * twoTo(s.n >> 7);
  const less = scale - 1;
  const sum = quickSum(less, s.high);
  return new Pair(sum.high, sum.low + (scale - (less + 1)) + mad(d, less, s.high, scale * rest));
}

export function $expm1(x: number): number {
  if (!(x > -40 && x < 36)) return x < 0 ? -1 : x < 40 ? lessOneOfLarge(x) : $exp(x);
  return Math.abs(x) < 1e-17 ? x : best(x, (d, x) => rounded(expLessOne(d, x)));
}

function lessOneOfLarge(x: number): number {
  const half = tidy(expLessOne(simd128(), x - 8 * $LN2_1));
  return (half.high + (half.low - half.high * (8 * $LN2_2) + 255 / 256)) * 256;
}

/** By the addition theorems, from `2 ** (n / 128)` plus and minus its inverse. */
class Hyperbola implements Value {
  constructor(
    readonly sum: Pair,
    readonly difference: Pair,
    readonly r: number,
    /** `sinh(r) - r` */
    readonly odd: number,
    /** `cosh(r) - 1` */
    readonly even: number,
  ) {}
}

function hyperbola<W>(d: Cpu<W>, size: number): Hyperbola {
  "use inline";
  const s = stepsIn(d, size);
  const n = s.n;
  const up = exps[2 * (n & 127)] * twoTo(n >> 7);
  const down = exps[2 * (-n & 127)] * twoTo(-n >> 7);
  const upRest = up * exps[2 * (n & 127) + 1];
  const downRest = down * exps[2 * (-n & 127) + 1];
  const sum = quickSum(up, down);
  const difference = quickSum(up, -down);
  const r = s.high + s.low;
  const square = r * r;
  const odd = mad(d, r * square, mad(d, square, mad(d, square, 1 / 5040, 1 / 120), 1 / 6), s.low);
  const even = square * mad(d, square, mad(d, square, 1 / 720, 1 / 24), 0.5);
  return new Hyperbola(new Pair(sum.high, sum.low + upRest + downRest), new Pair(difference.high, difference.low + upRest - downRest), s.high, odd, even);
}

function cosh<W>(d: Cpu<W>, size: number): number {
  const h = hyperbola(d, size);
  return 0.5 * (h.sum.high + mad(d, h.difference.high, h.r + h.odd, mad(d, h.sum.high, h.even, h.sum.low)));
}

function sinh<W>(d: Cpu<W>, x: number): number {
  const h = hyperbola(d, Math.abs(x));
  const sum = quickSum(h.difference.high, 2 * h.r);
  const small = sum.low + mad(d, h.sum.high - 2 + h.sum.low, h.r, h.difference.low);
  return withSignOf(x, 0.5) * (sum.high + mad(d, h.sum.high, h.odd, mad(d, h.difference.high, h.even, small)));
}

export function $cosh(x: number): number {
  return Math.abs(x) < 22 ? best(Math.abs(x), cosh) : halfExp(Math.abs(x));
}

export function $sinh(x: number): number {
  if (!(Math.abs(x) >= TINY)) return x;
  return Math.abs(x) < 22 ? best(x, sinh) : withSignOf(x, halfExp(Math.abs(x)));
}

function tanh<W>(d: Cpu<W>, x: number): number {
  const less = tidy(expLessOne(d, -2 * Math.abs(x)));
  const more = quickSum(2, less.high);
  return withSignOf(x, -rounded(quotient(d, less, new Pair(more.high, more.low + less.low))));
}

export function $tanh(x: number): number {
  if (!(Math.abs(x) < 20)) return x !== x ? x : withSignOf(x, 1);
  return Math.abs(x) < TINY ? x : best(x, tanh);
}

// ── log ──

let logs: Cache<Float64Array> = new Float64Array(0);

function loadLogs(): void {
  "use cold";
  logs = $makeLogs();
}

/** As if the exponent could go on. */
function bitsOfSubnormal(x: number): u64 {
  "use cold";
  return wrapU64(P.$bitsOf(x * 4503599627370496) - (52n << 52n));
}

/** `base + small + log(1 + r)` */
class Logarithm implements Value {
  constructor(
    readonly base: number,
    readonly small: number,
    readonly r: number,
  ) {}
}

/** Of `x + more`. `x` is above zero and finite, and `more` no larger than its last bits. */
function logarithm<W>(d: Cpu<W>, x: number, more: number | null): Logarithm {
  "use inline";
  if (logs.length === 0) loadLogs();
  const bits = x < 2.2250738585072014e-308 ? bitsOfSubnormal(x) : P.$bitsOf(x);
  const offset = wrapU64(bits - 0x3fe6100000000000n);
  const i = 3 * (int(offset >> 45n) & 127);
  const k = (int(offset >> 52n) << 20) >> 20;
  const near = wrapU64(bits - (offset & 0xfff0000000000000n)) & 0x3fffffffffffffffn;
  const most = P.$floatOf(near & 0xfffffffffffff800n);
  const r = withAvx2(d) !== null ? mad(d, P.$floatOf(near), logs[i], -1) : most * logs[i] - 1 + (P.$floatOf(near) - most) * logs[i];
  const small = mad(d, k, $LN2_2, logs[i + 2]);
  const low = more === null ? 0 : more * twoTo(Math.max(-k, -1023)) * logs[i];
  return new Logarithm(mad(d, k, $LN2_1, logs[i + 1]), more === null ? small : small + mad(d, low, mad(d, r, r, -r), low), r);
}

/** To 60 bits. */
function logOf<W>(d: Cpu<W>, x: number, more: number | null): Pair {
  "use inline";
  const l = logarithm(d, x, more);
  const r = l.r;
  const square = r * r;
  const sum = quickSum(l.base, r);
  const series = mad(d, square * square, mad(d, square, -0.125, mad(d, r, 1 / 7, -1 / 6)), cubic(d, r, square, -0.5, 1 / 3, -0.25, 0.2));
  return new Pair(sum.high, mad(d, square, series, sum.low + l.small));
}

/** To 68 bits. */
function preciseLogOf<W>(d: Cpu<W>, x: number): Pair {
  "use inline";
  const l = logarithm(d, x, null);
  const r = l.r;
  const square = r * r;
  const half = withAvx2(d) !== null ? exactProduct(d, -0.5 * r, r) : new Pair(-0.5 * upper(r) * upper(r), -0.5 * (r - upper(r)) * (r + upper(r)));
  const first = quickSum(l.base, r);
  const second = quickSum(first.high, half.high);
  const series = mad(d, square * square, cubic(d, r, square, 1 / 7, -0.125, 1 / 9, -0.1), cubic(d, r, square, 1 / 3, -0.25, 0.2, -1 / 6));
  return new Pair(second.high, mad(d, r * square, series, l.small + first.low + (second.low + half.low)));
}

function logOfExtreme(x: number): number {
  return x === 0 ? -Infinity : x > 0 ? x : NaN;
}

function logTimes<W>(d: Cpu<W>, x: number, high: number, low: number): number {
  "use inline";
  const log = logOf(d, x, null);
  const product = exactProduct(d, log.high, high);
  return product.high + mad(d, log.low, high, mad(d, log.high, low, product.low));
}

export function $log(x: number): number {
  return x > 0 && x < Infinity ? best(x, (d, x) => rounded(logOf(d, x, null))) : logOfExtreme(x);
}

export function $log2(x: number): number {
  return x > 0 && x < Infinity ? best(x, (d, x) => logTimes(d, x, $INVERSE_LN2_1, $INVERSE_LN2_2)) : logOfExtreme(x);
}

export function $log10(x: number): number {
  return x > 0 && x < Infinity ? best(x, (d, x) => logTimes(d, x, $INVERSE_LN10_1, $INVERSE_LN10_2)) : logOfExtreme(x);
}

function logOfPair<W>(d: Cpu<W>, x: Pair): number {
  "use inline";
  return rounded(logOf(d, x.high, x.low));
}

export function $log1p(x: number): number {
  if (!(x > -1 && x < Infinity)) return logOfExtreme(x + 1);
  if (Math.abs(x) < TINY) return x === 0 ? x : x - x * x * (0.5 - x * (1 / 3));
  return best(x, (d, x) => logOfPair(d, exactSum(1, x)));
}

function logOfTwice(x: number): number {
  if (x === Infinity) return x;
  const log = logOf(simd128(), x, null);
  const sum = quickSum(log.high, $LN2_1);
  return sum.high + (sum.low + log.low + $LN2_2);
}

function asinh<W>(d: Cpu<W>, x: number): number {
  const size = Math.abs(x);
  const square = exactProduct(d, size, size);
  const inner = exactSum(square.high, 1);
  const side = root(d, new Pair(inner.high, inner.low + square.low));
  const sum = quickSum(side.high, size);
  return withSignOf(x, logOfPair(d, new Pair(sum.high, sum.low + side.low)));
}

function acosh<W>(d: Cpu<W>, x: number): number {
  const square = exactProduct(d, x, x);
  const inner = quickSum(square.high, -1);
  const side = root(d, tidy(new Pair(inner.high, inner.low + square.low)));
  const sum = quickSum(x, side.high);
  return logOfPair(d, new Pair(sum.high, sum.low + side.low));
}

function atanh<W>(d: Cpu<W>, x: number): number {
  return withSignOf(x, 0.5 * logOfPair(d, quotient(d, quickSum(1, Math.abs(x)), quickSum(1, -Math.abs(x)))));
}

export function $asinh(x: number): number {
  if (!(Math.abs(x) >= TINY)) return x;
  return Math.abs(x) > 1e10 ? withSignOf(x, logOfTwice(Math.abs(x))) : best(x, asinh);
}

export function $acosh(x: number): number {
  if (!(x > 1)) return x === 1 ? 0 : NaN;
  return x > 1e10 ? logOfTwice(x) : best(x, acosh);
}

export function $atanh(x: number): number {
  const size = Math.abs(x);
  if (!(size < 1)) return size === 1 ? x * Infinity : NaN;
  return size < TINY ? x : best(x, atanh);
}

// ── powers ──

function unusualPower(x: number, y: number): number {
  "use noinline";
  if (y === 0) return 1;
  if (x !== x || y !== y) return NaN;
  const size = Math.abs(x);
  if (Math.abs(y) >= 9223372036854775808) return size === 1 ? (y - y === 0 ? 1 : NaN) : size > 1 === y > 0 ? Infinity : 0;
  const isWhole = Math.trunc(y) === y;
  if (x < 0 && x > -Infinity && !isWhole) return NaN;
  const result = size === 0 || size === Infinity ? ((size === 0) === y > 0 ? 0 : Infinity) : $power(size, y);
  return isWhole && Math.trunc(y / 2) !== y / 2 && P.$bitsOf(x) >> 63n !== 0n ? -result : result;
}

/** Not the nearest number, but the one that Bun computes. */
function wholePower(x: number, y: int): number {
  let result = 1;
  let factor = x;
  for (let n = y; n > 0; n >>= 1) {
    result *= P.$floatOf(0x3ff0000000000000n ^ ((P.$bitsOf(factor) ^ 0x3ff0000000000000n) & wrapU64(0n - u64(n & 1))));
    factor *= factor;
  }
  return result;
}

function power<W>(d: Cpu<W>, x: number, y: number): number {
  const log = tidy(preciseLogOf(d, x));
  const product = exactProduct(d, y, log.high);
  return scaledExp(d, product.high, mad(d, y, log.low, product.low), 0);
}

export function $power(x: number, y: number): number {
  "use open";
  return y === 2 ? x * x : anyPower(x, y);
}

function anyPower(x: number, y: number): number {
  "use noinline";
  "use repeatable";
  if (x === 2 && y >= -1022 && y <= 1023 && (y | 0) === y) return twoTo(y | 0);
  if (y >= 0 && y <= 1000 && (y | 0) === y) return wholePower(x, y | 0);
  if (!(x > 0 && x < Infinity && Math.abs(y) < 9223372036854775808)) return unusualPower(x, y);
  if (x === 1) return 1;
  if (y === 0.5) return P.$sqrt(x);
  if (y === -0.5) return 1 / P.$sqrt(x);
  if (y === -1) return 1 / x;
  return bestOfTwo(x, y, power);
}

/** Of a normal number. */
function cbrt<W>(d: Cpu<W>, x: number): number {
  const bits = P.$bitsOf(x);
  const exponent = int(bits >> 52n) & 2047;
  const thirds = (exponent * 21846) >> 16;
  const over = exponent - 3 * thirds;
  const m = P.$floatOf((bits & 0xfffffffffffffn) | 0x3ff0000000000000n) - 1.5;
  const all = (m + 1.5) * twoTo(over);
  const square = m * m;
  const near = mad(d, square * square, -0.0101022, cubic(d, m, square, 1.14471424, 0.25428366, -0.05647832, 0.02246576));
  const y = mad(d, near, over === 0 ? 1 : over === 1 ? $CBRT_2 : $CBRT_4, 103079215104) - 103079215104;
  const u = (all - y * y * y) * (1 / all);
  return withSignOf(x, mad(d, y * u, cubic(d, u, u * u, 1 / 3, 2 / 9, 14 / 81, 35 / 243), y) * twoTo(thirds - 341));
}

export function $cbrt(x: number): number {
  if (x === 0 || x - x !== 0) return x;
  return Math.abs(x) < 2.2250738585072014e-308 ? best(x * 18014398509481984, cbrt) / 262144 : best(x, cbrt);
}

/** Two doubles hold the sum of the squares. */
function hypot<W>(d: Cpu<W>, most: number, least: number): number {
  const first = exactProduct(d, most, most), second = exactProduct(d, least, least), sum = quickSum(first.high, second.high);
  return rounded(root(d, new Pair(sum.high, sum.low + (first.low + second.low))));
}

export function $hypotOfTwo(x: number, y: number): number {
  const [a, b] = [Math.abs(x), Math.abs(y)];
  const [most, least] = [a > b ? a : b, a > b ? b : a];
  if (most > 1e-120 && most < 1e140) return bestOfTwo(most, least, hypot);
  if (a === Infinity || b === Infinity) return Infinity;
  if (most === 0) return least;
  const k = most > 1 ? -640 : 700;
  return bestOfTwo(most * twoTo(k), least * twoTo(k), hypot) * twoTo(-k);
}

export function $hypotOfThree(x: number, y: number, z: number): number {
  const [a, b, c] = [Math.abs(x), Math.abs(y), Math.abs(z)];
  const most = Math.max(a, Math.max(b, c));
  if (!(most > 0 && most < Infinity)) return $hypot([x, y, z]);
  return most * Math.sqrt((a / most) * (a / most) + (b / most) * (b / most) + (c / most) * (c / most));
}

function roundedOnce(a: number, b: number, c: number): number {
  const product = exactProduct(simd128(), a, b), sum = exactSum(product.high, c);
  return sum.high + (sum.low + product.low);
}

export function $hypot(all: number[]): number {
  if (all.includes(Infinity) || all.includes(-Infinity)) return Infinity;
  let most = 0;
  let sum = 0;
  for (const x of all) {
    const size = Math.abs(x);
    if (size > most) sum = roundedOnce(sum, (most / size) * (most / size), 1);
    else if (size !== 0) sum = roundedOnce(size / most, size / most, sum);
    if (size > most) most = size;
  }
  return most * Math.sqrt(sum);
}

function longRemainder(x: number, y: number): number {
  "use noinline";
  "use open";
  "use hot";
  "use repeatable";
  const times = Math.trunc(x / y);
  if (x > 0 && y > 0 && times < 67108864 && y > 1e-200 && y < 1e200) {
    // The two products are exact, and the quotient is off by one at most.
    const most = upper(y);
    const rest = x - times * most - times * (y - most);
    return rest < 0 ? rest + y : rest;
  }
  return anyRemainder(x, y);
}

/** The remainder of the significands, as many bits at a time as fit in a word. */
function anyRemainder(x: number, y: number): number {
  "use noinline";
  "use repeatable";
  if (x - x !== 0 || y === 0 || y !== y) return NaN;
  if (Math.abs(x) < Math.abs(y)) return x;
  const a = new Binary(P.$bitsOf(x));
  const b = new Binary(P.$bitsOf(y));
  const zeros = Math.min(P.$ctz64(b.significand), a.exponent - b.exponent);
  const by = b.significand >> u64(zeros);
  const room = P.$clz64(by);
  let rest = a.significand % by;
  for (let left = a.exponent - b.exponent - zeros; left > 0; left -= room) rest = wrapU64(rest << u64(Math.min(left, room))) % by;
  const exponent = b.exponent + zeros;
  return withSignOf(x, P.$toFloat(rest) * twoTo(exponent >> 1) * twoTo(exponent - (exponent >> 1)));
}

export function $remainder(x: number, y: number): number {
  return x >= 0 && y > 0 && x < y ? x : longRemainder(x, y);
}

export function $wordOf(x: number): u64 {
  return wrapU64(P.$truncated(x));
}

/** Where both are likely to be whole */
export function $modulo(x: number, y: number): number {
  const a = P.$truncated(x), b = P.$truncated(y);
  return a > 0n && b > 0n && P.$toFloat(a) === x && P.$toFloat(b) === y ? P.$toFloat(wrapI64(wrapU64(a) % wrapU64(b))) : $remainder(x, y);
}

export function $bitsOfQuotient(x: int, y: int): i32 {
  return y === 0 ? 0 : Math.trunc(x / y) | 0;
}

export function $bitsOfRemainder(x: int, y: int): i32 {
  return y === 0 ? 0 : (x % y) | 0;
}

// ── angles ──

let sines: Cache<Float64Array> = new Float64Array(0);
let twoByPi: Cache<BigUint64Array> = new BigUint64Array(0);

function loadSines(): void {
  "use cold";
  const quarter = $makeSines();
  const table = new Float64Array(512);
  for (let i = 0; i < 512; i++) {
    const step = (i >> 1) & 127;
    table[i] = (i < 256 ? 1 : -1) * quarter[2 * Math.min(step, 128 - step) + (i & 1)];
  }
  sines = table;
}

/** `steps * PI / 128 + high + low` */
class Turn implements Value {
  constructor(
    readonly steps: i32,
    readonly high: number,
    readonly low: number,
  ) {}
}

/** Multiplies with the 192 bits of `128 / PI` that matter modulo 256. */
function turnOfLarge(x: number): Turn {
  "use noinline";
  if (twoByPi.length === 0) twoByPi = $makeTwoByPi();
  const b = new Binary(P.$bitsOf(x));
  const word = (b.exponent + 62) >> 6;
  const shift = u64((b.exponent + 62) & 63);
  const bitsAt = (i: int): u64 => wrapU64(twoByPi[i] << shift) | (twoByPi[i + 1] >> (64n - shift));
  const m = b.significand;
  const carried = P.$mulHigh(m, bitsAt(word + 2));
  const low = wrapU64(m * bitsAt(word + 2));
  const middle = wrapU64(m * bitsAt(word + 1) + carried);
  const high = wrapU64(m * bitsAt(word) + P.$mulHigh(m, bitsAt(word + 1)) + (middle < carried ? 1n : 0n));
  const isBelow = (high & 0x80000000000000n) !== 0n;
  const flip = isBelow ? 0xffffffffffffffffn : 0n;
  const first = (wrapU64(high << 8n) | (middle >> 56n)) ^ flip;
  const second = (wrapU64(middle << 8n) | (low >> 56n)) ^ flip;
  const zeros = P.$clz64(first | 1n);
  const top = wrapU64(first << u64(zeros)) | (second >> u64(64 - zeros));
  const next = wrapU64(second << u64(zeros)) | ((wrapU64(low << 8n) ^ flip) >> u64(64 - zeros));
  const most = P.$toFloat(top >> 11n) * twoTo(-53 - zeros);
  const rest = P.$toFloat(wrapU64((top & 2047n) << 52n) | (next >> 12n)) * twoTo(-116 - zeros);
  const product = exactProduct(simd128(), most, $STEP_1);
  const angle = quickSum(product.high, product.low + most * $STEP_2 + rest * $STEP_1);
  const steps = int(high >> 56n) + (isBelow ? 1 : 0);
  const sign = isBelow !== x < 0 ? -1 : 1;
  return new Turn(x < 0 ? -steps : steps, sign * angle.high, sign * angle.low);
}

function turnOf<W>(d: Cpu<W>, x: number): Turn {
  "use inline";
  if (sines.length === 0) loadSines();
  if (Math.abs(x) >= (withAvx2(d) !== null ? 1073741824 : 16384)) return turnOfLarge(x);
  const shifted = mad(d, x, $INVERSE_STEP, ROUNDING);
  const steps = shifted - ROUNDING;
  if (withAvx2(d) !== null) {
    const most = mad(d, steps, -$STEP_1, x);
    const high = mad(d, steps, -$STEP_2, most);
    if (Math.abs(most) > 1e-6) return new Turn(lowBits(shifted), high, mad(d, steps, -$STEP_3, mad(d, steps, -$STEP_2, most - high)));
    if (Math.abs(x) >= 16384) return turnOfLarge(x);
  }
  const first = exactSum(x - steps * $SHORT_STEP_1, -steps * $SHORT_STEP_2);
  const second = exactSum(first.high, -steps * $SHORT_STEP_3);
  return new Turn(lowBits(shifted), second.high, first.low + second.low - steps * $SHORT_STEP_4);
}

/** Less than half a step */
const SMALL_ANGLE = 0.012;

/** `sin(t) - t + low` */
function restOfSine<W>(d: Cpu<W>, t: number, low: number): number {
  "use inline";
  const square = t * t;
  return mad(d, t * square, mad(d, square, mad(d, square, -1 / 5040, 1 / 120), -1 / 6), low);
}

/** `cos(t) - 1` */
function restOfCosine<W>(d: Cpu<W>, t: number): number {
  "use inline";
  const square = t * t;
  return square * mad(d, square, mad(d, square, -1 / 720, 1 / 24), -0.5);
}

/** `quarters` further on. */
function sine<W>(d: Cpu<W>, turn: Turn, quarters: i32): number {
  "use inline";
  const s = 2 * ((turn.steps + 64 * quarters) & 255);
  const c = (s + 128) & 511;
  const t = turn.high;
  const sinRest = restOfSine(d, t, turn.low);
  const cosRest = restOfCosine(d, t);
  const sum = plusShortProduct(d, sines[s], sines[c], t);
  const small = sum.low + mad(d, sines[c + 1], t, sines[s + 1]);
  return sum.high + mad(d, sines[s] + sines[s + 1], cosRest, mad(d, sines[c] + sines[c + 1], sinRest, small));
}

export function $sin(x: number): number {
  if (x - x !== 0) return NaN;
  return Math.abs(x) < TINY ? x : best(x, (d, x) => (Math.abs(x) < SMALL_ANGLE ? x + restOfSine(d, x, 0) : sine(d, turnOf(d, x), 0)));
}

export function $cos(x: number): number {
  return x - x !== 0 ? NaN : best(x, (d, x) => (Math.abs(x) < SMALL_ANGLE ? 1 + restOfCosine(d, x) : sine(d, turnOf(d, x), 1)));
}

export class Direction implements Value {
  constructor(
    readonly sin: number,
    readonly cos: number,
  ) {}
}

function direction<W>(d: Cpu<W>, x: number): Direction {
  if (Math.abs(x) < SMALL_ANGLE) return new Direction(Math.abs(x) < TINY ? x : x + restOfSine(d, x, 0), 1 + restOfCosine(d, x));
  const turn = turnOf(d, x);
  return new Direction(sine(d, turn, 0), sine(d, turn, 1));
}

export function directionOf(angle: number): Direction {
  if (angle - angle !== 0) return new Direction(NaN, NaN);
  const more = simd256();
  return more !== null ? direction(more, angle) : direction(simd128(), angle);
}

function tan<W>(d: Cpu<W>, x: number): number {
  const turn = turnOf(d, x);
  const s = 2 * (turn.steps & 255);
  const c = (s + 128) & 511;
  const t = turn.high;
  const square = t * t;
  const rest = mad(d, t * square, cubic(d, square, square * square, 1 / 3, 2 / 15, 17 / 315, 62 / 2835), mad(d, turn.low, square, turn.low));
  const above = plusShortProduct(d, sines[s], sines[c], t);
  const below = plusShortProduct(d, sines[c], -sines[s], t);
  const aboveRest = mad(d, sines[c] + sines[c + 1], rest, above.low + mad(d, sines[c + 1], t, sines[s + 1]));
  const belowRest = mad(d, -sines[s] - sines[s + 1], rest, below.low + mad(d, -sines[s + 1], t, sines[c + 1]));
  return rounded(quotient(d, quickSum(above.high, aboveRest), quickSum(below.high, belowRest)));
}

export function $tan(x: number): number {
  if (x - x !== 0) return NaN;
  return Math.abs(x) < TINY ? x : best(x, tan);
}

let angles: Cache<Float64Array> = new Float64Array(0);

function loadAngles(): void {
  "use cold";
  angles = $makeAngles();
}

/** `high + low + atan(t)`, for `t` up to 1 / 64. */
function plusAngle<W>(d: Cpu<W>, high: number, low: number, t: Pair): Pair {
  "use inline";
  const square = t.high * t.high;
  const sum = quickSum(high, t.high);
  return new Pair(sum.high, mad(d, t.high * square, cubic(d, square, square * square, -1 / 3, 0.2, -1 / 7, 1 / 9), sum.low + low + t.low));
}

/** `atan(y / x)`, by turning the point back by an angle of the table. `ratio` is about `y / x`, from 1 / 64 to below 128. */
function angleOf<W>(d: Cpu<W>, y: number, x: number, ratio: number): Pair {
  "use inline";
  if (angles.length === 0) loadAngles();
  const bits = P.$bitsOf(ratio);
  const i = 2 * ((int(bits >> 48n) - 0x3f90) & 255);
  const c = P.$floatOf((bits & 0xffff000000000000n) | 0x800000000000n);
  const back = shortProduct(d, c, x);
  const above = withAvx2(d) !== null ? mad(d, -c, x, y) : y - back.high - back.low;
  const below = plusShortProduct(d, x, c, y);
  return plusAngle(d, angles[i], angles[i + 1], quotient(d, new Pair(above, 0), withAvx2(d) !== null ? below : tidy(below)));
}

function atan<W>(d: Cpu<W>, x: number): number {
  const size = Math.abs(x);
  if (size < 1 / 64) return rounded(plusAngle(d, 0, 0, new Pair(x, 0)));
  if (size < 128) return withSignOf(x, rounded(angleOf(d, size, 1, size)));
  return withSignOf(x, rounded(plusAngle(d, $PI_1 / 2, $PI_2 / 2, new Pair(-1 / size, 0))));
}

export function $atan(x: number): number {
  return !(Math.abs(x) >= TINY) ? x : best(x, atan);
}

let arcs: Cache<Float64Array> = new Float64Array(0);

function loadArcs(): void {
  "use cold";
  arcs = $makeArcs();
}

/** `share * PI + by * asin(side)`. `a * b` is the square of `side`, up to 1 / 4. */
function plusArc<W>(d: Cpu<W>, share: number, by: number, side: Pair, a: number, b: number): number {
  "use inline";
  if (arcs.length === 0) loadArcs();
  const shifted = mad(d, a * b, 128, ROUNDING);
  const i = 9 * (lowBits(shifted) & 63);
  const h = mad(d, a, b, (shifted - ROUNDING) * (-1 / 128));
  const square = h * h;
  const last = mad(d, square, arcs[i + 8], mad(d, h, arcs[i + 7], arcs[i + 6]));
  const rest = mad(d, h, mad(d, square * square, last, cubic(d, h, square, arcs[i + 2], arcs[i + 3], arcs[i + 4], arcs[i + 5])), arcs[i + 1]);
  const most = shortProduct(d, arcs[i], by * side.high);
  const sum = quickSum(share * $PI_1, most.high);
  return sum.high + mad(d, by * side.high, rest, mad(d, by * side.low, arcs[i], sum.low + share * $PI_2 + most.low));
}

/** `asin(x)` is `PI / 2 - 2 * asin(sqrt((1 - x) / 2))`. */
function asin<W>(d: Cpu<W>, x: number): number {
  const size = Math.abs(x);
  if (size <= 0.5) return plusArc(d, 0, 1, new Pair(x, 0), x, x);
  return withSignOf(x, plusArc(d, 0.5, -2, root(d, new Pair(0.5 - 0.5 * size, 0)), 0.5, 1 - size));
}

function acos<W>(d: Cpu<W>, x: number): number {
  const size = Math.abs(x);
  if (size <= 0.5) return plusArc(d, 0.5, -1, new Pair(x, 0), x, x);
  return plusArc(d, 0.5 - withSignOf(x, 0.5), withSignOf(x, 2), root(d, new Pair(0.5 - 0.5 * size, 0)), 0.5, 1 - size);
}

export function $asin(x: number): number {
  if (!(Math.abs(x) < 1)) return Math.abs(x) === 1 ? (x * $PI_1) / 2 : NaN;
  return Math.abs(x) < TINY ? x : best(x, asin);
}

export function $acos(x: number): number {
  if (!(Math.abs(x) < 1)) return x === 1 ? 0 : x === -1 ? $PI_1 : NaN;
  return best(x, acos);
}

/** `atan(least / most)`, where no product leaves the range of the numbers. */
function angleBelow<W>(d: Cpu<W>, least: number, most: number): Pair {
  "use inline";
  const ratio = least / most;
  return ratio < 1 / 64 ? plusAngle(d, 0, 0, new Pair(ratio, leftOver(d, least, ratio, most) / most)) : angleOf(d, least, most, ratio);
}

function angleOfExtremes(least: number, most: number): Pair {
  "use noinline";
  if (least === Infinity) return new Pair($PI_1 / 4, $PI_2 / 4);
  if (least === 0 || least / most < 1e-20) return new Pair(least === 0 ? 0 : least / most, 0);
  const k = 1023 - int(P.$bitsOf(most) >> 52n);
  const scale = (size: number): number => size * twoTo(k >> 1) * twoTo(k - (k >> 1));
  return angleBelow(simd128(), scale(least), scale(most));
}

function atan2<W>(d: Cpu<W>, y: number, x: number): number {
  const [a, b] = [Math.abs(y), Math.abs(x)];
  const [most, least] = [a > b ? a : b, a > b ? b : a];
  const angle = most < 1e150 && least > 1e-150 ? angleBelow(d, least, most) : angleOfExtremes(least, most);
  const isSteep = a > b ? 1 : 0;
  const isLeft = int(P.$bitsOf(x) >> 63n);
  const share = (isLeft * 2 - isLeft * isSteep * 2 + isSteep) * 0.5;
  const by = 1 - 2 * (isLeft ^ isSteep);
  const sum = quickSum(share * $PI_1, by * angle.high);
  return (sum.high + (sum.low + mad(d, share, $PI_2, by * angle.low))) * (1 - 2 * int(P.$bitsOf(y) >> 63n));
}

export function $atan2(y: number, x: number): number {
  return x !== x || y !== y ? NaN : bestOfTwo(y, x, atan2);
}

export function $leastWhole(first: int, others: Each<int>): int {
  let least = first;
  for (const x of others) least = Math.min(least, x);
  return least;
}

export function $mostWhole(first: int, others: Each<int>): int {
  let most = first;
  for (const x of others) most = Math.max(most, x);
  return most;
}

export function $leastOf(first: number, others: Each<number>): number {
  let least = first;
  for (const x of others) least = Math.min(least, x);
  return least;
}

export function $mostOf(first: number, others: Each<number>): number {
  let most = first;
  for (const x of others) most = Math.max(most, x);
  return most;
}
