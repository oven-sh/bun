"use dough";
// Primes, and keys for RSA. What a number that is turned down gives away does not matter.
import { addCarry, check, declassify, fillRandomly, low64, mask64, mulWide, add128, shr128, subBorrow, u64, wide, wrapU64 } from "dough";
import type { Hidden, In } from "./bytes.ts";
import { Ring, product, putWords, wordsOf } from "./ring.ts";
import type { Words } from "./ring.ts";
import type { Row } from "./table.ts";

/** Modulo 2^64, of what is odd. */
function inverseOf(x: u64): u64 {
  let inverse: u64 = 1n;
  for (let i = 0; i < 6; i++) inverse = wrapU64(inverse * (2n - x * inverse));
  return inverse;
}

/** n / 2^(64 length) modulo m, which is odd and less than 2^63. It is at most m. */
function residue(n: Words, m: u64, inverse: u64): Secret<u64> {
  let r: u64 = 0n;
  for (let i = 0; i < n.length; i++) {
    const [sum, carry] = addCarry(r, n[i], 0n);
    const difference = wrapU64(carry - shr128(mulWide(wrapU64(sum * inverse), m), 64));
    r = wrapU64(difference + (m & mask64(difference >> 63n === 1n)));
  }
  return r;
}

let products: BigUint64Array | null = null;

/** Products of the odd primes below 2^15, four at a time: the product and its inverse, then for each prime its inverse and the largest multiple of it divided by it. */
function smallPrimes(): BigUint64Array {
  const all: u64[] = [];
  const isMultiple = new Uint8Array(32768);
  for (let p = 3; p < isMultiple.length; p += 2) {
    if (isMultiple[p] === 0) all.push(u64(p));
    for (let n = p * p; isMultiple[p] === 0 && n < isMultiple.length; n += 2 * p) isMultiple[n] = 1;
  }
  const table = new BigUint64Array((all.length >> 2) * 10);
  for (let i = 0, at = 0; at < table.length; i += 4, at += 10) {
    table[at] = all[i] * all[i + 1] * all[i + 2] * all[i + 3];
    table[at + 1] = inverseOf(table[at]);
    for (let k = 0; k < 4; k++) {
      table[at + 2 + 2 * k] = inverseOf(all[i + k]);
      table[at + 3 + 2 * k] = 0xffffffffffffffffn / all[i + k];
    }
  }
  return table;
}

function hasSmallFactor(n: Words): boolean {
  const table = (products ??= smallPrimes());
  for (let at = 0; at + 10 <= table.length; at += 10) {
    const r = residue(n, table[at], table[at + 1]);
    let divides: u64 = 0n;
    for (let k = at + 2; k < at + 10; k += 2) divides |= mask64(wrapU64(r * table[k]) <= table[k + 1]);
    if (declassify(divides) !== 0n) return true;
  }
  return false;
}

function isSame(a: Words, b: Words): Secret<u64> {
  check(a.length <= b.length);
  let differs: u64 = 0n;
  for (let i = 0; i < a.length; i++) differs |= a[i] ^ b[i];
  return mask64(differs === 0n);
}

function lessOne(n: Words): Row {
  const less = n.slice();
  less[0] ^= 1n;
  return less;
}

/** Miller and Rabin. `n` is odd and has just so many bits, more than 64. How often 2 divides n - 1 is given away. */
export function isProbablyPrime(n: In, bits: int, rounds: int): boolean {
  const words = wordsOf(n, (bits + 63) >> 6);
  if (hasSmallFactor(words)) return false;
  if (rounds === 0) return true;
  const ring = new Ring(n, bits);
  const last = lessOne(words), odd = last.slice(), one: Row = new BigUint64Array(words.length);
  one[0] = 1n;
  let twos = 0;
  for (; declassify(odd[0] & 1n) === 0n; twos++) for (let i = 0; i < odd.length; i++) odd[i] = (odd[i] >> 1n) | (i + 1 < odd.length ? wrapU64(odd[i + 1] << 63n) : 0n);
  const base: Hidden = new Uint8Array((bits - 1) >> 3);
  for (let round = 0; round < rounds; round++) {
    fillRandomly(base);
    base[base.length - 1] |= 2;
    const x = ring.power(ring.enter(wordsOf(base, words.length)), odd);
    let passes = isSame(ring.leave(x.slice()), one);
    for (let i = 0; i < twos; i++) {
      passes |= isSame(ring.leave(x.slice()), last);
      ring.square(x);
    }
    if (declassify(passes) === 0n) return false;
  }
  return true;
}

/** The modulus is odd, and has just so many bits. The base is no longer. */
export function power(base: In, exponent: In, modulus: In, bits: int): Hidden {
  const ring = new Ring(modulus, bits);
  const out: Hidden = new Uint8Array(modulus.length);
  putWords(ring.leave(ring.power(ring.enter(wordsOf(base, ring.words)), wordsOf(exponent, Math.max((exponent.length + 7) >> 3, 1)))), out);
  return out;
}

/** For a number that is chosen at random, and an error of less than 2^-80. */
function roundsFor(bits: int): int {
  return bits >= 3747 ? 3 : bits >= 1345 ? 4 : bits >= 476 ? 5 : bits >= 400 ? 6 : bits >= 347 ? 7 : bits >= 308 ? 8 : 27;
}

/** a b / 2^64 modulo m */
function timesSmall(a: Secret<u64>, b: Secret<u64>, m: u64, inverse: u64): Secret<u64> {
  const product = mulWide(a, b);
  const difference = wrapU64(shr128(product, 64) - shr128(mulWide(wrapU64(low64(product) * inverse), m), 64));
  return wrapU64(difference + (m & mask64(difference >> 63n === 1n)));
}

function totient(e: u64): u64 {
  let rest = e, count = e;
  for (let p: u64 = 3n; p * p <= rest; p += 2n) {
    if (rest % p === 0n) count -= count / p;
    while (rest % p === 0n) rest /= p;
  }
  return rest > 1n ? count - count / rest : count;
}

/** 1 / e modulo m, or null. `e` is odd and has at most 33 bits. It is (1 + k m) / e, with k such that this is whole. */
function inverseOfSmall(e: u64, m: Words): Row | null {
  const inverse = inverseOf(e);
  const r = (0xffffffffffffffffn % e + 1n) % e;
  let rr = r;
  for (let i = 0; i < 64; i++) rr = (rr * 2n) % e;
  let base = residue(m, e, inverse);
  for (let i = 0; i <= m.length; i++) base = timesSmall(base, rr, e, inverse);
  let power: Secret<u64> = r;
  for (let exponent = totient(e) - 1n, square = base; exponent > 0n; exponent >>= 1n, square = timesSmall(square, square, e, inverse)) {
    if ((exponent & 1n) !== 0n) power = timesSmall(power, square, e, inverse);
  }
  if (declassify(timesSmall(power, base, e, inverse) !== r)) return null;
  const k = wrapU64(e - timesSmall(power, 1n, e, inverse));
  const quotient: Row = new BigUint64Array(m.length);
  let carry: u64 = 1n, owed: u64 = 0n;
  for (let i = 0; i < m.length; i++) {
    const sum = add128(mulWide(m[i], k), wide(carry));
    const [word, borrow] = subBorrow(low64(sum), owed, 0n);
    carry = shr128(sum, 64);
    quotient[i] = wrapU64(word * inverse);
    owed = wrapU64(shr128(mulWide(quotient[i], e), 64) + borrow);
  }
  return quotient;
}

/** With the two highest bits set. */
export function randomPrime(bits: int): Hidden {
  const n: Hidden = new Uint8Array((bits + 7) >> 3);
  const top = (bits - 1) & 7;
  do {
    fillRandomly(n);
    n[0] = (n[0] & (255 >> (7 - top))) | ((3 << top) >> 1);
    if (top === 0) n[1] |= 128;
    n[n.length - 1] |= 1;
  } while (!isProbablyPrime(n, bits, roundsFor(bits)));
  return n;
}

/** n and d with `bits`, which is a multiple of 128, then p, q, d mod (p - 1), d mod (q - 1) and 1 / q mod p with half as many. */
export function generateRsa(bits: int, e: u64): Hidden {
  const half = bits >> 4;
  const all: Hidden = new Uint8Array(9 * half);
  for (const at of [4, 5]) {
    for (let d: Row | null = null; d === null; ) {
      all.set(randomPrime(bits >> 1), at * half);
      d = inverseOfSmall(e, lessOne(wordsOf(all.subarray(at * half, (at + 1) * half), half >> 3)));
      if (d !== null) putWords(d, all.subarray((at + 2) * half, (at + 3) * half));
    }
  }
  const ring = new Ring(all.subarray(4 * half, 5 * half), bits >> 1);
  const q = wordsOf(all.subarray(5 * half, 6 * half), ring.words), lessTwo = ring.plain.slice();
  let borrow: u64 = 0n;
  for (let i = 0; i < lessTwo.length; i++) [lessTwo[i], borrow] = subBorrow(lessTwo[i], i === 0 ? 2n : 0n, borrow);
  putWords(product(ring.plain, q), all.subarray(0, 2 * half));
  putWords(inverseOfSmall(e, product(lessOne(ring.plain), lessOne(q)))!, all.subarray(2 * half, 4 * half));
  putWords(ring.leave(ring.power(ring.enter(q), lessTwo)), all.subarray(8 * half));
  return all;
}
