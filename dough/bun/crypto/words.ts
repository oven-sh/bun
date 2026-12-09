"use dough";
// Numbers of a few words, the least first, and arithmetic modulo an odd number in Montgomery's form.
import { addCarry, addWords, doubleWords, int, load64, low64, mulWide, mulWords, opaque, shr128, simd128, simd256, store64, subWords } from "dough";
import { u64, wrapAddWords, wrapSubWords, wrapU64 } from "dough";
import type { Cpu } from "dough";
import { big64, putBig64 } from "./bytes.ts";
import { quotient } from "./inverse.ts";

type Two = [u64, u64];
type Three = [u64, u64, u64];
export type Four = [u64, u64, u64, u64];
export type Five = [u64, u64, u64, u64, u64];
export type Six = [u64, u64, u64, u64, u64, u64];
export type Nine = [u64, u64, u64, u64, u64, u64, u64, u64, u64];

/** The low words, and the one above them. */
export function multiple<T extends u64[]>(a: T, x: u64): [T, u64] {
  "use inline";
  if (a.length <= 4) return mulWords(a, x);
  const [low, over] = mulWords<Four>([a[0], a[1], a[2], a[3]], x);
  const [next, nextTop] = mulWords<Two>([a[4], a[5]], x);
  const middle = wrapAddWords<Three>([next[0], next[1], nextTop], [over, 0n, 0n]);
  if (a.length === 6) return [a.map((_, i) => (i < 4 ? low[i] : middle[i - 4])) as T, middle[2]];
  const [last, lastTop] = mulWords<Three>([a[6], a[7], a[8]], x);
  const high = wrapAddWords<Four>([last[0], last[1], last[2], lastTop], [middle[2], 0n, 0n, 0n]);
  return [a.map((_, i) => (i < 4 ? low[i] : i < 6 ? middle[i - 4] : high[i - 6])) as T, high[3]];
}

/** The lower half and the upper. */
export function product(a: Four, b: Four): [Four, Four] {
  "use inline";
  let [t, top] = mulWords(a, b[0]);
  const low = b.map((x, i) => {
    if (i > 0) {
      const [row, rowTop] = mulWords(a, x);
      const all = wrapAddWords<Five>([row[0], row[1], row[2], row[3], rowTop], [t[1], t[2], t[3], top, 0n]);
      t = [all[0], all[1], all[2], all[3]];
      top = all[4];
    }
    return t[0];
  }) as Four;
  return [low, [t[1], t[2], t[3], top]];
}

export function square(a: Four): [Four, Four] {
  "use inline";
  const [first, firstTop] = mulWords<Three>([a[1], a[2], a[3]], a[0]);
  const [second, secondTop] = mulWords<Two>([a[2], a[3]], a[1]);
  const third = mulWide(a[2], a[3]);
  const middle = wrapAddWords<Four>([first[2], firstTop, secondTop, shr128(third, 64)], [second[0], second[1], low64(third), 0n]);
  const [twice, top] = doubleWords<Six>([first[0], first[1], middle[0], middle[1], middle[2], middle[3]]);
  const p = mulWide(a[0], a[0]), q = mulWide(a[1], a[1]);
  const [low, carry] = addWords<Three>([twice[0], twice[1], twice[2]], [shr128(p, 64), low64(q), shr128(q, 64)]);
  const r = mulWide(a[2], a[2]), s = mulWide(a[3], a[3]);
  const high = wrapAddWords<Four>([twice[3], twice[4], twice[5], top], [wrapU64(low64(r) + carry), shr128(r, 64), low64(s), shr128(s, 64)]);
  return [[low64(p), low[0], low[1], low[2]], high];
}

export function chosen<T extends u64[]>(mask: u64, a: T, b: T): T {
  "use inline";
  return b.map((y, i) => y ^ ((a[i] ^ y) & mask)) as T;
}

export function isZero<T extends u64[]>(a: T): boolean {
  "use inline";
  let all: u64 = 0n;
  for (const x of a) all |= x;
  return all === 0n;
}

export function isBelow<T extends u64[]>(a: T, b: T): boolean {
  "use inline";
  return subWords(a, b)[1] === 1n;
}

export function small<T extends u64[]>(like: T, x: u64): T {
  "use inline";
  return like.map((_, i) => (i === 0 ? x : 0n)) as T;
}

export function read<T extends u64[]>(like: T, words: BigUint64Array, at: int): T {
  "use inline";
  return like.map((_, i) => words[at + i]) as T;
}

export function write<T extends u64[]>(words: BigUint64Array, at: int, a: T): void {
  "use inline";
  a.map((x, i) => (words[at + i] = x));
}

/** The eight bytes from `at` on. Before the first there are zeros. */
export function wordAt(bytes: Uint8Array, at: int): u64 {
  if (at >= 0) return big64(bytes, at);
  let word: u64 = 0n;
  for (let i = 0; i < at + 8; i++) word = wrapU64(word << 8n) | u64(bytes[i]);
  return word;
}

export function putWordAt(bytes: Uint8Array, at: int, word: u64): void {
  if (at >= 0) return putBig64(bytes, at, word);
  for (let i = 0; i < at + 8; i++) bytes[i] = int((word >> u64((at + 7 - i) * 8)) & 0xffn);
}

export function readBig<T extends u64[]>(like: T, bytes: Uint8Array): T {
  return like.map((_, i) => wordAt(bytes, bytes.length - 8 * i - 8)) as T;
}

export function writeBig<T extends u64[]>(bytes: Uint8Array, a: T): void {
  let at = bytes.length;
  for (const x of a) putWordAt(bytes, (at -= 8), x);
}

export function readLittle(bytes: Uint8Array, at: int): Four {
  "use inline";
  return [load64(bytes, at), load64(bytes, at + 8), load64(bytes, at + 16), load64(bytes, at + 24)];
}

export function writeLittle(bytes: Uint8Array, at: int, a: Four): void {
  "use inline";
  for (const i of [0, 1, 2, 3]) store64(bytes, at + i * 8, a[i]);
}

/** a - b, and `top` less the borrow */
export function below<T extends u64[]>(a: T, top: u64, b: T): [T, u64] {
  "use inline";
  if (a.length === 4) {
    const all = wrapSubWords<Five>([a[0], a[1], a[2], a[3], top], [b[0], b[1], b[2], b[3], 0n]);
    return [a.map((_, i) => all[i]) as T, opaque(all[4])];
  }
  const [less, borrow] = subWords(a, b);
  return [less, opaque(wrapU64(top - borrow))];
}

/** `a` and the bit above it are less than twice `m`. */
export function reduced<T extends u64[]>(a: T, top: u64, m: T): T {
  "use inline";
  const [less, mask] = below(a, top, m);
  return wrapAddWords(less, m.map(x => x & mask) as T);
}

/** (low + high R) / R modulo the prime of P-256, which is -1 modulo 2^96. */
function narrowed(low: Four, high: Four): Four {
  "use inline";
  let t = low;
  for (const _ of low) {
    const upper = mulWide(t[0], 0xffffffff00000001n);
    t = wrapAddWords<Four>([wrapU64(t[0] << 32n), t[0] >> 32n, low64(upper), shr128(upper, 64)], [t[1], t[2], t[3], 0n]);
  }
  const [all, carry] = addWords(t, high);
  return reduced<Four>(all, carry, [0xffffffffffffffffn, 0xffffffffn, 0n, 0xffffffff00000001n]);
}

function timesP256<D>(d: D, a: Four, b: Four): Four {
  const [low, high] = product(a, b);
  return narrowed(low, high);
}

function squaredP256<D>(d: D, a: Four): Four {
  const [low, high] = square(a);
  return narrowed(low, high);
}

/** (low + high R) / R modulo `m` */
function narrowedBy(low: Four, high: Four, m: Four, factor: u64): Four {
  "use inline";
  let t = low;
  for (const _ of low) {
    const [row, top] = mulWords(m, wrapU64(t[0] * factor));
    const all = wrapAddWords<Five>([row[0], row[1], row[2], row[3], top], [t[0], t[1], t[2], t[3], 0n]);
    t = [all[1], all[2], all[3], all[4]];
  }
  const [all, carry] = addWords(t, high);
  return reduced(all, carry, m);
}

function timesOf4<D>(d: D, a: Four, b: Four, m: Four, factor: u64): Four {
  "use noinline";
  const [low, high] = product(a, b);
  return narrowedBy(low, high, m, factor);
}

function squaredOf4<D>(d: D, a: Four, m: Four, factor: u64): Four {
  "use noinline";
  const [low, high] = square(a);
  return narrowedBy(low, high, m, factor);
}

/** -1/m modulo 2^64, and R^2 modulo m. */
export function constantsFor<T extends u64[]>(m: T): [u64, T] {
  let inverse: u64 = 1n;
  for (let i = 0; i < 6; i++) inverse = wrapU64(inverse * (2n - m[0] * inverse));
  let rr = small(m, 1n);
  for (let i = 0; i < m.length * 128; i++) {
    const [twice, carry] = doubleWords(rr);
    rr = reduced(twice, carry, m);
  }
  return [wrapU64(0n - inverse), rr];
}

/** What can multiply without touching the flags came with AVX2. */
export function fastest<R>(run: <W extends Width = 128>(d: Cpu<W>) => R): R {
  "use inline";
  const wide = simd256();
  return wide !== null ? run(wide) : run(simd128());
}

/** R is 2 to the power of the bits of a `T`. The methods are compiled for `d`. */
export class Modulus<T extends u64[], D> implements Value {
  constructor(
    private readonly d: D,
    readonly m: T,
    /** -1/m modulo 2^64. */
    private readonly factor: u64,
    private readonly rr: T,
  ) {}

  plus(a: T, b: T): T {
    "use inline";
    const [all, carry] = addWords(a, b);
    return reduced(all, carry, this.m);
  }

  minus(a: T, b: T): T {
    "use inline";
    const [less, mask] = below(a, 0n, b);
    return wrapAddWords(less, this.m.map(x => x & mask) as T);
  }

  twice(a: T): T {
    "use inline";
    const [all, carry] = doubleWords(a);
    return reduced(all, carry, this.m);
  }

  half(a: T): T {
    "use inline";
    const mask = opaque(wrapU64(0n - (a[0] & 1n)));
    const [even, carry] = addWords(a, this.m.map(x => x & mask) as T);
    return even.map((x, i) => (x >> 1n) | wrapU64((i + 1 < even.length ? even[i + 1] : carry) << 63n)) as T;
  }

  /** a b / R. One of them is less than m. */
  times(a: T, b: T): T {
    "use inline";
    if (a.length !== 4) return this.timesInRows(a, b);
    const x: Four = [a[0], a[1], a[2], a[3]], y: Four = [b[0], b[1], b[2], b[3]], m = this.m;
    const result = this.factor === 1n ? timesP256(this.d, x, y) : timesOf4(this.d, x, y, [m[0], m[1], m[2], m[3]], this.factor);
    return a.map((_, i) => result[i]) as T;
  }

  squared(a: T): T {
    "use inline";
    if (a.length !== 4) return this.timesInRows(a, a);
    const x: Four = [a[0], a[1], a[2], a[3]], m = this.m;
    const result = this.factor === 1n ? squaredP256(this.d, x) : squaredOf4(this.d, x, [m[0], m[1], m[2], m[3]], this.factor);
    return a.map((_, i) => result[i]) as T;
  }

  private timesInRows(a: T, b: T): T {
    const m = this.m;
    let t = small(a, 0n);
    let top: u64 = 0n;
    for (const x of b) {
      const [row, rowTop] = multiple(a, x);
      const [first, c] = addWords(t, row);
      const [firstTop, over] = addCarry(top, rowTop, c);
      const [fix, fixTop] = multiple(m, wrapU64(first[0] * this.factor));
      const [second, e] = addWords(first, fix);
      const [secondTop, more] = addCarry(firstTop, fixTop, e);
      t = second.map((_, i) => (i + 1 < second.length ? second[i + 1] : secondTop)) as T;
      top = wrapU64(over + more);
    }
    return reduced(t, top, m);
  }

  /** a R, for any `a`. */
  into(a: T): T {
    return this.times(a, this.rr);
  }

  outOf(a: T): T {
    return this.times(a, small(a, 1n));
  }

  /** (low + high R) R */
  intoFromWide(low: T, high: T): T {
    return this.plus(this.into(low), this.into(this.into(high)));
  }

  /** The exponent is public. */
  power(a: T, exponent: T): T {
    const a2 = this.squared(a);
    const a3 = this.times(a2, a), a5 = this.times(a3, a2), a7 = this.times(a5, a2), a9 = this.times(a7, a2);
    const a11 = this.times(a9, a2), a13 = this.times(a11, a2), a15 = this.times(a13, a2);
    const bits = new BigUint64Array(a.length);
    write(bits, 0, exponent);
    const bit = (i: int): u64 => (i < 0 ? 0n : (bits[i >> 6] >> u64(i & 63)) & 1n);
    let result = this.into(small(a, 1n));
    for (let i = a.length * 64 - 1; i >= 0; ) {
      let length = bit(i) === 0n ? 1 : Math.min(4, i + 1);
      while (length > 1 && bit(i - length + 1) === 0n) length--;
      let digit: u64 = 0n;
      for (let k = 0; k < length; k++, i--) {
        result = this.squared(result);
        digit = wrapU64(digit << 1n) | bit(i);
      }
      if (digit === 0n) continue;
      const lower = digit === 1n ? a : digit === 3n ? a3 : digit === 5n ? a5 : a7;
      result = this.times(result, digit < 8n ? lower : digit === 9n ? a9 : digit === 11n ? a11 : digit === 13n ? a13 : a15);
    }
    return result;
  }

  /** m is prime. Zero gives zero. */
  inverse(a: T): T {
    return quotient(this.d, this.rr, a, this.m, this.factor);
  }
}
