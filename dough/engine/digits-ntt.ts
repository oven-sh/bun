"use dough";
// Products of long numbers by number-theoretic transforms modulo three primes.
import { check, mulHigh, u64, wrapU64 } from "dough";
import { addDigit, ALL_ONES, Span } from "./digits.ts";

const KEPT_ROOTS = 1 << 14;

/** A residue to multiply by, many times. */
class Factor implements Value {
  constructor(
    readonly value: u64,
    /** `value * 2^64 / p` */
    readonly share: u64,
  ) {}

  /** Below `2p` */
  times(x: u64, p: u64): u64 {
    "use inline";
    return wrapU64(x * this.value - mulHigh(x, this.share) * p);
  }
}

/** Its constants are in the form of Montgomery: times 2^64. */
class Field {
  /** `1 / p` modulo 2^64 */
  readonly inverse: u64;
  /** 2^64 and 2^128 modulo `p` */
  readonly one: u64;
  readonly square: u64;
  /** The root that the i-th block of any level is split by, and the negative of its inverse. */
  roots: Factor[] = [];
  opposites: Factor[] = [];

  constructor(
    /** One more than a multiple of 2^32, and just below 2^62. */
    readonly p: u64,
    private readonly nonResidue: u64,
  ) {
    let inverse = p;
    for (let i = 0; i < 5; i++) inverse = wrapU64(inverse * (2n - p * inverse));
    this.inverse = inverse;
    this.one = (ALL_ONES % p) + 1n;
    let square = this.one;
    for (let i = 0; i < 64; i++) square = (square << 1n) % p;
    this.square = square;
  }

  /** `a * b / 2^64`, below `p`. The product is less than `p * 2^64`. */
  times(a: u64, b: u64): u64 {
    const t = reduced(a, b, this.p, this.inverse);
    return t >> 63n === 0n ? t : wrapU64(t + this.p);
  }

  enter(x: u64): u64 {
    return this.times(x % this.p, this.square);
  }

  power(base: u64, exponent: u64): u64 {
    let r = this.one;
    for (let bit = 62n; ; bit--) {
      r = this.times(r, r);
      if (((exponent >> bit) & 1n) !== 0n) r = this.times(r, base);
      if (bit === 0n) return r;
    }
  }

  reciprocal(x: u64): u64 {
    return this.power(this.enter(x), this.p - 2n);
  }

  private factor(x: u64): Factor {
    return new Factor(x, wrapU64(-this.times(x, this.square) * this.inverse));
  }

  makeRoots(count: int): void {
    if (this.roots.length === 0) {
      this.roots.push(this.factor(1n));
      this.opposites.push(this.factor(this.p - 1n));
    }
    for (let n = this.roots.length; n < count; n *= 2) {
      const step = this.power(this.enter(this.nonResidue), (this.p - 1n) / u64(4 * n));
      for (let i = 0; i < n; i++) this.roots.push(this.factor(this.times(this.roots[i].value, step)));
      for (let i = 0; i < n; i++) this.opposites.push(this.roots[2 * n - 1 - i]);
    }
  }

  dropRoots(): void {
    if (this.roots.length <= KEPT_ROOTS) return;
    this.roots = this.roots.slice(0, KEPT_ROOTS);
    this.opposites = this.opposites.slice(0, KEPT_ROOTS);
  }

  /** `(a * x + b * y + c * z) / 2^64`, below `p`. The sum is less than `p * 2^64`. */
  mix(a: u64, x: u64, b: u64, y: u64, c: u64, z: u64): u64 {
    "use inline";
    const first = wrapU64(a * x);
    const two = wrapU64(first + b * y);
    const low = wrapU64(two + c * z);
    const high = wrapU64(mulHigh(a, x) + mulHigh(b, y) + mulHigh(c, z) + (two < first ? 1n : 0n) + (low < two ? 1n : 0n));
    const t = wrapU64(high - mulHigh(wrapU64(low * this.inverse), this.p));
    return t >> 63n === 0n ? t : wrapU64(t + this.p);
  }
}

/** `a * b / 2^64` modulo `p`, between `-p` and `p`. */
function reduced(a: u64, b: u64, p: u64, inverse: u64): u64 {
  "use inline";
  return wrapU64(mulHigh(a, b) - mulHigh(wrapU64(a * b * inverse), p));
}

function below(x: u64, limit: u64): u64 {
  "use inline";
  return x >= limit ? wrapU64(x - limit) : x;
}

class Pair implements Value {
  constructor(
    readonly low: u64,
    readonly high: u64,
  ) {}
}

/** The values are below `4p`, before and after. */
function split(low: u64, high: u64, root: Factor, p: u64): Pair {
  "use inline";
  const x = below(low, wrapU64(p + p));
  const t = root.times(high, p);
  return new Pair(wrapU64(x + t), wrapU64(x - t + p + p));
}

/** The values are below `2p`, before and after. */
function unite(low: u64, high: u64, root: Factor, p: u64): Pair {
  "use inline";
  return new Pair(below(wrapU64(low + high), wrapU64(p + p)), root.times(wrapU64(high - low + p + p), p));
}

/** Two levels at a time. The length is a power of four. */
function forward(a: BigUint64Array, block: u32, f: Field): void {
  const p = f.p;
  if (a.length === 16) {
    for (let at = 0, i = block * 4; at + 4 <= a.length; at += 4, i++) {
      const even = split(a[at], a[at + 2], f.roots[i], p);
      const odd = split(a[at + 1], a[at + 3], f.roots[i], p);
      const first = split(even.low, odd.low, f.roots[2 * i], p);
      const second = split(even.high, odd.high, f.roots[2 * i + 1], p);
      a[at] = first.low;
      a[at + 1] = first.high;
      a[at + 2] = second.low;
      a[at + 3] = second.high;
    }
    return;
  }
  const n = a.length >>> 2;
  for (let i = 0; i < 4; i++) {
    const part = a.subarray(i * n, (i + 1) * n);
    splitInFour(part, block * 4 + i, f);
    forward(part, block * 4 + i, f);
  }
}

function splitInFour(a: BigUint64Array, block: u32, f: Field): void {
  const p = f.p;
  const n = a.length >>> 2;
  const a0 = a.subarray(0, n);
  const a1 = a.subarray(n);
  const a2 = a.subarray(2 * n);
  const a3 = a.subarray(3 * n);
  check(a0.length <= a1.length && a0.length <= a2.length && a0.length <= a3.length);
  const outer = f.roots[block];
  const left = f.roots[2 * block];
  const right = f.roots[2 * block + 1];
  for (let j = 0; j < a0.length; j++) {
    const even = split(a0[j], a2[j], outer, p);
    const odd = split(a1[j], a3[j], outer, p);
    const first = split(even.low, odd.low, left, p);
    const second = split(even.high, odd.high, right, p);
    a0[j] = first.low;
    a1[j] = first.high;
    a2[j] = second.low;
    a3[j] = second.high;
  }
}

function backward(a: BigUint64Array, block: u32, f: Field): void {
  const p = f.p;
  if (a.length === 16) {
    for (let at = 0, i = block * 4; at + 4 <= a.length; at += 4, i++) {
      const first = unite(a[at], a[at + 1], f.opposites[2 * i], p);
      const second = unite(a[at + 2], a[at + 3], f.opposites[2 * i + 1], p);
      const even = unite(first.low, second.low, f.opposites[i], p);
      const odd = unite(first.high, second.high, f.opposites[i], p);
      a[at] = even.low;
      a[at + 1] = odd.low;
      a[at + 2] = even.high;
      a[at + 3] = odd.high;
    }
    return;
  }
  const n = a.length >>> 2;
  for (let i = 0; i < 4; i++) {
    const part = a.subarray(i * n, (i + 1) * n);
    backward(part, block * 4 + i, f);
    uniteFour(part, block * 4 + i, f);
  }
}

function uniteFour(a: BigUint64Array, block: u32, f: Field): void {
  const p = f.p;
  const n = a.length >>> 2;
  const a0 = a.subarray(0, n);
  const a1 = a.subarray(n);
  const a2 = a.subarray(2 * n);
  const a3 = a.subarray(3 * n);
  check(a0.length <= a1.length && a0.length <= a2.length && a0.length <= a3.length);
  const outer = f.opposites[block];
  const left = f.opposites[2 * block];
  const right = f.opposites[2 * block + 1];
  for (let j = 0; j < a0.length; j++) {
    const first = unite(a0[j], a1[j], left, p);
    const second = unite(a2[j], a3[j], right, p);
    const even = unite(first.low, second.low, outer, p);
    const odd = unite(first.high, second.high, outer, p);
    a0[j] = even.low;
    a1[j] = odd.low;
    a2[j] = even.high;
    a3[j] = odd.high;
  }
}

function isPowerOfFour(n: u32): boolean {
  return (n & 0x55555555) !== 0;
}

/** One level, if their number is odd. */
function inHalves(a: BigUint64Array, step: (low: u64, high: u64) => Pair): void {
  "use inline";
  const low = a.subarray(0, a.length >>> 1);
  const high = a.subarray(low.length);
  check(low.length <= high.length);
  for (let j = 0; j < low.length; j++) {
    const both = step(low[j], high[j]);
    low[j] = both.low;
    high[j] = both.high;
  }
}

function transform(a: BigUint64Array, f: Field): void {
  const p = f.p;
  const one = f.roots[0];
  const parts = isPowerOfFour(a.length) ? 1 : 2;
  const n = Math.trunc(a.length / parts);
  if (parts === 2) inHalves(a, (low, high) => split(low, high, one, p));
  for (let i = 0; i < parts; i++) {
    splitInFour(a.subarray(i * n, (i + 1) * n), i, f);
    forward(a.subarray(i * n, (i + 1) * n), i, f);
  }
}

function transformBack(a: BigUint64Array, f: Field): void {
  const p = f.p;
  const parts = isPowerOfFour(a.length) ? 1 : 2;
  const n = Math.trunc(a.length / parts);
  for (let i = 0; i < parts; i++) {
    backward(a.subarray(i * n, (i + 1) * n), i, f);
    uniteFour(a.subarray(i * n, (i + 1) * n), i, f);
  }
  const minusOne = f.opposites[0];
  if (parts === 2) inHalves(a, (low, high) => unite(low, high, minusOne, p));
}

function transformed(a: Span, size: u32, f: Field): BigUint64Array {
  const t = new BigUint64Array(size);
  const twice = f.p + f.p;
  for (let i = 0; i < a.length; i++) t[i] = below(a.get(i), twice);
  transform(t, f);
  return t;
}

/** The coefficients of the product, times `size / 2^64`. */
function convolution(a: Span, b: Span | null, size: u32, f: Field): BigUint64Array {
  f.makeRoots(size >>> 1);
  const { p, inverse } = f;
  const twice = p + p;
  const x = transformed(a, size, f);
  if (b === null) {
    for (let i = 0; i < x.length; i++) x[i] = wrapU64(reduced(below(x[i], twice), below(x[i], twice), p, inverse) + p);
  } else {
    const y = transformed(b, size, f);
    for (let i = 0; i < x.length; i++) x[i] = wrapU64(reduced(below(x[i], twice), below(y[i], twice), p, inverse) + p);
  }
  transformBack(x, f);
  f.dropRoots();
  return x;
}

class Fields {
  readonly first = new Field(0x3fffffa000000001n, 3n);
  readonly second = new Field(0x3fffffb400000001n, 17n);
  readonly third = new Field(0x3fffffee00000001n, 3n);
  /** `1 / p1` in the second field, `1 / p2` and `1 / (p1 * p2)` in the third */
  readonly overFirst = this.second.reciprocal(this.first.p);
  readonly overSecond = this.third.reciprocal(this.second.p);
  readonly overBoth = this.third.times(this.third.reciprocal(this.first.p), this.overSecond);
}

let fields: Fields | null = null;

/**
 * `r = a * b`, or the square of `a`, modulo `2 ** (64 * size) - 1`.
 * `size` is a power of two. `r` is no longer, or by one digit if that holds the product.
 */
export function multiplyByTransform(r: Span, a: Span, b: Span | null, size: u32): void {
  const all = (fields ??= new Fields());
  const { first, second, third } = all;
  const x = convolution(a, b, size, first);
  const y = convolution(a, b, size, second);
  const z = convolution(a, b, size, third);
  const scale = (f: Field): u64 => f.times(f.enter(f.p - (f.p - 1n) / u64(size)), f.square);
  const scale1 = scale(first);
  const scale2 = second.times(scale(second), all.overFirst);
  const scale3 = third.times(scale(third), all.overBoth);
  const less2 = second.p - all.overFirst;
  const less3 = third.p - all.overBoth;
  const lessMore3 = third.p - all.overSecond;
  const bothLow = wrapU64(first.p * second.p);
  const bothHigh = mulHigh(first.p, second.p);
  let carry = 0n;
  let carryHigh = 0n;
  const count = Math.min(size, r.length);
  check(count <= x.length && count <= y.length && count <= z.length);
  for (let i = 0; i < count; i++) {
    const k1 = first.times(x[i], scale1);
    const k2 = second.mix(y[i], scale2, k1, less2, 0n, 0n);
    const k3 = third.mix(z[i], scale3, k1, less3, k2, lessMore3);
    // k1 + k2 * p1 + k3 * p1 * p2 + carry
    const s0 = wrapU64(k2 * first.p + k1);
    const s1 = wrapU64(mulHigh(k2, first.p) + (s0 < k1 ? 1n : 0n));
    const t0 = wrapU64(k3 * bothLow + s0);
    const t1 = wrapU64(mulHigh(k3, bothLow) + s1 + (t0 < s0 ? 1n : 0n));
    const u1 = wrapU64(k3 * bothHigh + t1);
    const u2 = wrapU64(mulHigh(k3, bothHigh) + (u1 < t1 ? 1n : 0n));
    const digit = wrapU64(t0 + carry);
    const v1 = wrapU64(carryHigh + (digit < carry ? 1n : 0n));
    carry = wrapU64(u1 + v1);
    carryHigh = wrapU64(u2 + (carry < v1 ? 1n : 0n));
    r.set(i, digit);
  }
  if (count < r.length) r.set(count, carry);
  else addDigit(r, addDigit(r, carry) + addDigit(r.part(1), carryHigh));
}
