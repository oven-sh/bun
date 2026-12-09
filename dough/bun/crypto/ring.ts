"use dough";
// Arithmetic modulo a large odd number, in Montgomery's form. The number may be secret. Its size is not.
import { add, add128, addCarry, and, as32, as64, check, chooseBits, join128, lessBits, load, load16, low64, mulAdd52High, mulAdd52Low, mulWide, mulWideSigned, opaque, permute32, repeat } from "dough";
import { early512, lane, mask64, mulWide32, or } from "dough";
import { sameBits, shr, shr128, simd512, slide64, splat64, store, store64, subBorrow, u32x4, u64, wide, withLane, wrapU64 } from "dough";
import type { Cpu } from "dough";
import type { Hidden, In } from "./bytes.ts";
import { pickRow } from "./table.ts";
import type { Row } from "./table.ts";
import { fastest, putWordAt, wordAt } from "./words.ts";

export type Words = Readonly<Row>;
type Wide = Cpu<512, "avx2" | "avx512">;
type Early = Cpu<512, "avx2" | "avx3">;
const BITS_28: u64 = 0xfffffffn;
const BITS_52: u64 = 0xfffffffffffffn;
const BITS_61: u64 = 0x1fffffffffffffffn;

export function wordsOf(bytes: In, count: int): Row {
  const words: Row = new BigUint64Array(count);
  for (let i = 0; i < count; i++) words[i] = wordAt(bytes, bytes.length - 8 * i - 8);
  return words;
}

export function putWords(words: Words, out: Hidden): void {
  for (let i = 0; i * 8 < out.length; i++) putWordAt(out, out.length - 8 * i - 8, words[i]);
}

/** Subtracts `m` from `a` if `a`, with the bit above it, is not less. */
export function reduceOnce(a: Row, top: Secret<u64>, m: Words): void {
  check(m.length >= a.length);
  let borrow: u64 = 0n;
  for (let i = 0; i < a.length; i++) borrow = subBorrow(a[i], m[i], borrow)[1];
  const mask = opaque(wrapU64(borrow - top - 1n));
  borrow = 0n;
  for (let i = 0; i < a.length; i++) [a[i], borrow] = subBorrow(a[i], m[i] & mask, borrow);
}

/** Adds what `mask` leaves of `b`, and returns the carry. */
export function addTo(a: Row, b: Words, mask: Secret<u64>): Secret<u64> {
  check(b.length >= a.length);
  let carry: u64 = 0n;
  for (let i = 0; i < a.length; i++) [a[i], carry] = addCarry(a[i], b[i] & mask, carry);
  return carry;
}

export function product(a: Words, b: Words): Row {
  const all: Row = new BigUint64Array(a.length + b.length);
  for (let i = 0; i < a.length; i++) {
    let carry: u64 = 0n;
    for (let j = 0; j < b.length; j++) {
      const sum = add128(add128(mulWide(a[i], b[j]), wide(all[i + j])), wide(carry));
      all[i + j] = low64(sum);
      carry = shr128(sum, 64);
    }
    all[i + b.length] = carry;
  }
  return all;
}

/** 64 bits from bit `at` on, which is above -64 */
function bitsFrom(a: Words, at: int): Secret<u64> {
  if (at <= 0) return wrapU64(a[0] << u64(-at & 63));
  const shift = u64(at & 63), low = a[at >> 6];
  return shift === 0n ? low : (low >> shift) | wrapU64(a[(at >> 6) + 1] << (64n - shift));
}

/** Modulo `m`, which has a word to spare. What is taken away after a shift is guessed from the first words, and is short by less than 2 m. */
function powerOfTwo(exponent: int, m: Words, bits: int): Row {
  const divisor = wrapU64((bitsFrom(m, bits - 64) >> 1n) + 1n);
  let inverse: Secret<u64> = 0n, rest: Secret<u64> = 0x4000000000000000n;
  for (let i = 0; i < 64; i++) {
    const [less, borrow] = subBorrow(wrapU64(rest << 1n), divisor, 0n);
    rest = wrapU64(less + (divisor & opaque(wrapU64(0n - borrow))));
    inverse = wrapU64(inverse << 1n) | (borrow ^ 1n);
  }
  const x: Row = new BigUint64Array(m.length);
  x[(bits - 1) >> 6] = 1n << u64((bits - 1) & 63);
  for (let left = exponent - bits + 1; left > 0; left -= 58) {
    const shift = u64(Math.min(left, 58)), q = shr128(mulWide(bitsFrom(x, bits - 62), inverse), 64) >> (61n - shift);
    let carry: Secret<u64> = 0n, before: Secret<u64> = 0n;
    for (let i = 0; i < x.length; i++) {
      const word = x[i], part = add128(mulWide(q, m[i]), wide(carry));
      const [less, borrow] = subBorrow(wrapU64(word << shift) | (before >> (64n - shift)), low64(part), 0n);
      x[i] = less;
      carry = wrapU64(shr128(part, 64) + borrow);
      before = word;
    }
  }
  reduceOnce(x, 0n, m);
  return x;
}

/** What a column of a product leaves to the next */
function above(sum: Secret<u128>, size: u64): Secret<u128> {
  "use inline";
  const high = shr128(sum, 64);
  return join128((low64(sum) >> size) | wrapU64(high << (64n - size)), high >> size);
}

/** The differences for `m`, in the order in which `timesInColumns` wants them, and 0 where a digit of q is not yet known. There is room around them. */
function apartInTwos(m: Words): Row {
  const n = m.length, out: Row = new BigUint64Array((Math.imul(n, n) >> 1) + 4 * n);
  const of = (i: int, j: int, k: int): Secret<u64> => (j < k ? wrapU64(m[i] - m[j]) : 0n);
  let at = 2 * n;
  for (let k = 2; k < 2 * n - 2; k += 2) {
    if (k >= n) out[at++] = of(k - n + 1, n - 1, k);
    out[at++] = of(k >> 1, (k >> 1) + 1, k);
    for (let i = Math.max(1, k - n + 2); i < k >> 1; i++) {
      out[at++] = of(i, k - i, k);
      out[at++] = of(i, k + 1 - i, k);
    }
  }
  return out;
}

/** The terms i, j and j, i of a b, less the terms i, i and j, j. For a square, b is twice a, and nothing is taken away. */
function across(isSquare: boolean, ab: Words, i: int, j: int): Secret<u128> {
  "use inline";
  return isSquare ? mulWide(ab[i], ab[j + 1]) : mulWideSigned(wrapU64(ab[j] - ab[i]), wrapU64(ab[i + 1] - ab[j + 1]));
}

function paired(qm: Words, i: int, j: int, apart: Secret<u64>): Secret<u128> {
  "use inline";
  return mulWideSigned(wrapU64(qm[j] - qm[i]), apart);
}

/**
 * Digits are so small that a column has room in two words, and there is an even number of them. If a b < m R, the result is less than 2 m.
 * Two terms take one product: x w + z y = x y + z w + (x - z) (w - y). `ab` is for a digit of a and of b in turn, and `qm` has those of m already.
 */
function timesInColumns(size: u64, isSquare: boolean, out: Row, a: Words, b: Words, apart: Words, factor: Secret<u64>, ab: Row, qm: Row): void {
  "use inline";
  const end = ab.length, mask = wrapU64((1n << size) - 1n);
  check(end >= 4 && (end & 3) === 0 && qm.length === end);
  for (let i = 0, at = 0; at + 2 <= end; i++, at += 2) {
    ab[at] = a[i];
    ab[at + 1] = isSquare ? wrapU64(a[i] << 1n) : b[i];
  }
  let carry = wide(0n), alike = wide(0n), even = wide(0n), odd = wide(0n), at = end;
  const columns = (from: int, to: int, half: int): void => {
    "use inline";
    check(half + 4 <= end);
    if (isSquare) even = add128(even, mulWide(ab[half], ab[half]));
    odd = add128(across(isSquare, ab, half, half + 2), paired(qm, half, half + 2, apart[at]));
    const near = apart.subarray(at + 1 - from);
    check(near.length >= end);
    for (let i = from, j = to; i < j && j + 4 <= end; i += 2, j -= 2) {
      even = add128(even, across(isSquare, ab, i, j));
      odd = add128(odd, across(isSquare, ab, i, j + 2));
      even = add128(even, paired(qm, i, j, near[i]));
      odd = add128(odd, paired(qm, i, j + 2, near[i + 1]));
    }
    at += 1 + half - from;
  };
  const lower = (sum: Secret<u128>, k: int): void => {
    "use inline";
    let all = add128(sum, mulWide(ab[0], ab[k + 1]));
    if (!isSquare) all = add128(all, mulWide(ab[k], ab[1]));
    all = add128(add128(add128(all, mulWide(qm[0], qm[k + 1])), alike), carry);
    const digit = wrapU64(low64(all) * factor) & mask;
    qm[k] = digit;
    carry = above(add128(all, mulWide(digit, qm[1])), size);
    alike = add128(alike, mulWide(digit, qm[k + 1]));
    if (!isSquare) alike = add128(alike, mulWide(ab[k], ab[k + 1]));
  };
  const upper = (sum: Secret<u128>, gone: int): void => {
    "use inline";
    const all = add128(add128(sum, alike), carry);
    alike = add128(alike, mulWideSigned(wrapU64(0n - qm[gone]), qm[gone + 1]));
    if (!isSquare) alike = add128(alike, mulWideSigned(wrapU64(0n - ab[gone]), ab[gone + 1]));
    out[(gone >> 1) - 1] = low64(all) & mask;
    carry = above(all, size);
  };
  const first = mulWide(ab[0], isSquare ? ab[0] : ab[1]);
  qm[0] = wrapU64(low64(first) * factor) & mask;
  carry = above(add128(first, mulWide(qm[0], qm[1])), size);
  lower(wide(0n), 2);
  let half = 2;
  for (let k = 4; k + 4 <= end; k += 4, half += 2) {
    even = wide(0n);
    columns(2, k - 2, half);
    lower(even, k);
    lower(add128(odd, paired(qm, 2, k, wrapU64(qm[3] - qm[k + 1]))), k + 2);
  }
  for (let gone = 2; gone + 4 <= end; gone += 4, half += 2) {
    even = add128(across(isSquare, ab, gone, end - 2), paired(qm, gone, end - 2, apart[at++]));
    columns(gone + 2, end - 4, half);
    upper(even, gone);
    upper(odd, gone + 2);
  }
  upper(isSquare ? mulWide(ab[end - 2], ab[end - 2]) : wide(0n), end - 2);
  out[(end >> 1) - 1] = low64(carry);
}

function timesBySize<D>(d: D, size: int, isSquare: boolean, out: Row, a: Words, b: Words, apart: Words, factor: Secret<u64>, ab: Row, qm: Row): void {
  if (size === 61 && isSquare) timesInColumns(61n, true, out, a, b, apart, factor, ab, qm);
  else if (size === 61) timesInColumns(61n, false, out, a, b, apart, factor, ab, qm);
  else if (size === 60 && isSquare) timesInColumns(60n, true, out, a, b, apart, factor, ab, qm);
  else if (size === 60) timesInColumns(60n, false, out, a, b, apart, factor, ab, qm);
  else timesInColumns(58n, false, out, a, b, apart, factor, ab, qm);
}

/** m[i] - m[j] in row i and column j, -m[i] where they are the same, and m in row 0 */
function apartInRows(m: Words): Row {
  const n = m.length, out: Row = new BigUint64Array(Math.imul(n, n));
  out.set(m);
  for (let i = 1; i < n; i++) for (let j = i; j < n; j++) out[Math.imul(i, n) + j] = wrapU64((i < j ? m[i] : 0n) - m[j]);
  return out;
}

/** What need not wait for the last digit of q, in two sums, which need not wait for each other */
function column<D, S extends int[]>(d: D, shape: S, isSquare: boolean, a: Words, b: Words, apart: Words, q: Words, k: int): Secret<u128> {
  "use inline";
  const n = shape.length, from = Math.max(0, k - n + 1), to = isSquare ? k >> 1 : Math.min(k, n - 1);
  let even = wide(0n), odd = wide(0n);
  shape.map((_, i) => {
    if (i < from || i > to) return;
    const it = mulWide(a[i], !isSquare ? b[k - i] : 2 * i === k ? a[i] : q[n + k - i]);
    if (((i - from) & 1) === 0) even = i === from ? it : add128(even, it);
    else odd = i === from + 1 ? it : add128(odd, it);
  });
  shape.map((_, back) => {
    const i = n - 1 - back;
    if (i < Math.max(from, k < n ? 2 : 1) || 2 * i >= k) return;
    const it = mulWideSigned(wrapU64(q[k - i] - q[i]), apart[i * n + k - i]);
    if (((to + i) & 1) === 0) even = add128(even, it);
    else odd = add128(odd, it);
  });
  return to === from ? even : add128(even, odd);
}

/** Without loops, for as many digits of 61 bits as `shape` has elements. `again` is `q`, for the compiler not to hold on to what it has stored. */
function timesWrittenOut<D, S extends int[]>(d: D, shape: S, isSquare: boolean, out: Row, a: Words, b: Words, m: Words, factor: Secret<u64>, q: Row, again: Words): void {
  "use inline";
  const n = shape.length;
  check(a.length >= n && b.length >= n && m.length >= n * n && q.length >= 2 * n && again.length >= 2 * n && out.length >= n);
  if (isSquare) shape.map((_, i) => void (q[n + i] = wrapU64(a[i] << 1n)));
  let carry = wide(0n), alike = wide(0n), digit: u64 = 0n;
  shape.map((_, k) => {
    let sum = column(d, shape, isSquare, a, b, m, again, k);
    if (k > 0) sum = add128(sum, mulWide(k === 1 ? digit : again[0], m[k]));
    if (k > 2) sum = add128(sum, mulWideSigned(wrapU64(digit - again[1]), m[n + k - 1]));
    if (k > 1) sum = add128(sum, alike);
    if (k > 0) sum = add128(sum, carry);
    digit = wrapU64(low64(sum) * factor) & BITS_61;
    q[k] = digit;
    carry = above(add128(sum, mulWide(digit, m[0])), 61n);
    if (k > 0) alike = k === 1 ? mulWide(digit, m[k]) : add128(alike, mulWide(digit, m[k]));
  });
  shape.map((_, k) => {
    if (k + 1 === n) return;
    const sum = add128(add128(column(d, shape, isSquare, a, b, m, again, n + k), alike), carry);
    out[k] = low64(sum) & BITS_61;
    carry = above(sum, 61n);
    if (k + 2 < n) alike = add128(alike, mulWideSigned(again[k + 1], m[(k + 1) * (n + 1)]));
  });
  out[n - 1] = low64(carry);
}

type Of17 = [int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int, int];

function times17<D>(d: D, out: Row, a: Words, b: Words, m: Words, factor: Secret<u64>, q: Row, again: Words): void {
  timesWrittenOut<D, Of17>(d, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], false, out, a, b, m, factor, q, again);
}

function square17<D>(d: D, a: Row, m: Words, factor: Secret<u64>, q: Row, again: Words): void {
  timesWrittenOut<D, Of17>(d, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], true, a, a, a, m, factor, q, again);
}

/** With 52 bits in each lane. */
function carried<V extends u64x8[]>(d: Wide, a: V): V {
  "use inline";
  const mask = splat64(d, BITS_52);
  const over = a.map(x => shr(x, 52));
  let carry: u64 = 0n;
  return a.map((x, i) => {
    const near = add(and(x, mask), slide64(d, i === 0 ? splat64(d, 0n) : over[i - 1], over[i], 7));
    const passes = sameBits(d, near, mask);
    const sum = wrapU64((lessBits(d, mask, near) << 1n) + carry + passes);
    carry = sum >> 8n;
    return and(chooseBits(d, sum ^ passes, add(near, splat64(d, 1n)), near), mask);
  }) as V;
}

/** `shape` says how many vectors there are. If a b < m R, the result is less than 2 m. */
function timesInLanes<S extends int[]>(d: Wide, shape: S, out: Row, left: Words, b: Words, modulus: Words, factor: Secret<u64>, limbs: int): void {
  check(left.length >= shape.length * 8 && modulus.length >= shape.length * 8 && out.length >= shape.length * 8 && b.length >= limbs && limbs > 0);
  const zero = splat64(d, 0n);
  const a = shape.map((_, i) => load(d, left, i * 8)), m = shape.map((_, i) => load(d, modulus, i * 8));
  const firstLane = withLane(zero, 0, 0xffffffffffffffffn), everywhere = repeat(d, u32x4(0, 1, 0, 1));
  let x = splat64(d, b[0]);
  let t = a.map(y => mulAdd52Low(d, zero, y, x));
  for (let i = 1; i <= limbs; i++) {
    const next = i < limbs ? splat64(d, b[i]) : zero;
    const q = mulAdd52Low(d, zero, as64(permute32(d, as32(t[0]), everywhere)), splat64(d, factor));
    const lower = t.map((y, j) => mulAdd52Low(d, y, m[j], q));
    t = t.map((_, j) => {
      const upper = mulAdd52High(d, mulAdd52Low(d, mulAdd52High(d, zero, a[j], x), a[j], next), m[j], q);
      const moved = slide64(d, lower[j], j + 1 < t.length ? lower[j + 1] : zero, 1);
      return add(j === 0 ? add(upper, and(shr(lower[0], 52), firstLane)) : upper, moved);
    });
    x = next;
  }
  let at = -8;
  for (const y of carried(d, t)) store(out, (at += 8), y);
}

/** The same with digits of 28 bits, which may come out a little larger. The lowest, on which all depends, is reckoned outside of the vectors. `again` is `a`. */
function timesInHalfLanes<S extends int[]>(d: Early, shape: S, out: Row, a: Words, again: Words, b: Words, m: Words, factor: Secret<u64>, limbs: int): void {
  check(b.length >= shape.length * 8 && m.length >= shape.length * 8 && out.length >= shape.length * 8 && a.length >= limbs && again.length >= limbs);
  const zero = splat64(d, 0n);
  const [b0, b1, m0, m1] = [b[0], b[1], m[0], m[1]];
  let t = shape.map(_ => zero);
  let lowest: u64 = 0n;
  for (let i = 0; i < limbs; i++) {
    const digit = a[i], first = wrapU64(lowest + digit * b0), q = wrapU64(first * factor) & BITS_28;
    lowest = wrapU64(lane(t[0], 1) + digit * b1 + q * m1 + (wrapU64(first + q * m0) >> 28n));
    const x = splat64(d, again[i]), y = splat64(d, q);
    let sum = add(add(t[0], mulWide32(x, load(d, b, 0))), mulWide32(y, load(d, m, 0)));
    t = t.map((_, j) => {
      const below = sum, at = j * 8 + 8;
      sum = j + 1 < t.length ? add(add(t[j + 1], mulWide32(x, load(d, b, at))), mulWide32(y, load(d, m, at))) : zero;
      return slide64(d, below, sum, 1);
    });
  }
  putHalfLanes(d, t, lowest, out);
}

function putHalfLanes<V extends u64x8[]>(d: Early, sums: V, lowest: Secret<u64>, out: Row): void {
  "use inline";
  const zero = splat64(d, 0n), mask = splat64(d, BITS_28);
  let t = sums.map((v, j) => (j === 0 ? withLane(v, 0, lowest) : v));
  for (let round = 0; round < 2; round++) {
    const over = t.map(v => shr(v, 28));
    t = t.map((v, j) => add(and(v, mask), slide64(d, j === 0 ? zero : over[j - 1], over[j], 7)));
  }
  let at = -8;
  for (const v of t) store(out, (at += 8), v);
}

/** Masks: from 8 - i on for lane i, and from 24 - i on for the lanes above it */
const AROUND = new BigUint64Array(32);
AROUND.fill(0xffffffffn, 8, 9);
AROUND.fill(0xffffffffn, 25);

/** A digit is only multiplied by itself, and by twice those above it. */
function squareInHalfLanes<S extends int[]>(d: Early, shape: S, a: Row, m: Words, factor: Secret<u64>, limbs: int): void {
  check(a.length >= shape.length * 8 && m.length >= shape.length * 8 && limbs <= shape.length * 8 && AROUND.length === 32);
  const zero = splat64(d, 0n), [a0, a1, m0, m1] = [a[0], a[1], m[0], m[1]];
  const twice = shape.map((_, j) => add(load(d, a, j * 8), load(d, a, j * 8)));
  let t = shape.map(_ => zero);
  let lowest = wrapU64(a0 * a0), more = wrapU64(2n * a0 * a1), later = wrapU64(a1 * a1);
  shape.map((_, block) => {
    const once = load(d, a, block * 8);
    for (let i = 0; i < 8 && block * 8 + i < limbs; i++) {
      const q = wrapU64(lowest * factor) & BITS_28;
      lowest = wrapU64(lane(t[0], 1) + more + q * m1 + (wrapU64(lowest + q * m0) >> 28n));
      if (block === 0) [more, later] = [later, 0n];
      const x = splat64(d, a[block * 8 + i]), y = splat64(d, q);
      const near = or(and(once, load(d, AROUND, 8 - i)), and(twice[block], load(d, AROUND, 24 - i)));
      let sum = add(block > 0 ? t[0] : add(t[0], mulWide32(x, near)), mulWide32(y, load(d, m, 0)));
      t = t.map((_, j) => {
        const below = sum, k = j + 1;
        if (k === t.length) return slide64(d, below, zero, 1);
        sum = add(k < block ? t[k] : add(t[k], mulWide32(x, k === block ? near : twice[k])), mulWide32(y, load(d, m, k * 8)));
        return slide64(d, below, sum, 1);
      });
    }
  });
  putHalfLanes(d, t, lowest, a);
}

/** The first row is row 0. */
function pickInLanes<S extends int[]>(d: Early, shape: S, table: Words, wanted: Secret<u32>, out: Row): void {
  const width = shape.length * 8;
  check(out.length >= width);
  let found = shape.map(_ => splat64(d, 0n));
  for (let at = 0, row = 0; at + width <= table.length; at += width, row++) {
    const isIt = splat64(d, mask64(wanted === row));
    found = found.map((v, j) => or(v, and(isIt, load(d, table, at + j * 8))));
  }
  let at = -8;
  for (const v of found) store(out, (at += 8), v);
}

type Of3 = [int, int, int];
type Of4 = [int, int, int, int];
type Of5 = [int, int, int, int, int];
type Of7 = [int, int, int, int, int, int, int];
type Of8 = [int, int, int, int, int, int, int, int];
type Of10 = [int, int, int, int, int, int, int, int, int, int];

export class Ring implements Value {
  /** Of what goes in and out. */
  readonly words: int;
  /** R is 2^(size limbs). A number takes `width` words. */
  private readonly size: 28 | 52 | 58 | 60 | 61;
  private readonly mask: u64;
  private readonly limbs: int;
  readonly width: int;
  readonly plain: Row;
  private readonly m: Row;
  private readonly apart: Row;
  private readonly factor: Secret<u64>;
  private readonly room: Row;
  private readonly qm: Row;
  readonly one: Row;
  readonly rr: Row;

  /** `bits` is exact. `isBrief`: it is not worth slowing the processor down. */
  constructor(modulus: In, bits: int, isBrief: boolean = false) {
    this.words = (bits + 63) >> 6;
    const suitsHalfLanes = !isBrief && bits > 1200 && bits <= 2200 && early512() !== null;
    this.size = bits <= 4096 && simd512() !== null ? 52 : suitsHalfLanes ? 28 : bits <= 1800 ? 61 : bits <= 7000 ? 60 : 58;
    this.mask = (1n << u64(this.size)) - 1n;
    const lanes = simd512() !== null ? 8 : 4;
    const least = Math.floor((bits + this.size + 3) / this.size);
    this.limbs = this.size <= 52 || least === 17 ? least : (least + 1) & -2;
    const inLanes = this.size === 28 ? [56, 80] : [24, 32, 40, 64, 80];
    this.width = this.size > 52 ? (this.limbs + lanes - 1) & -lanes : inLanes.find(width => width >= least)!;
    this.plain = wordsOf(modulus, this.words);
    let inverse: u64 = 1n;
    for (let i = 0; i < 6; i++) inverse = wrapU64(inverse * (2n - this.plain[0] * inverse));
    this.factor = wrapU64(0n - inverse);
    this.room = new BigUint64Array(2 * this.limbs);
    this.qm = new BigUint64Array(2 * this.limbs);
    this.m = this.part(this.plain, 0);
    const m = this.m.subarray(0, this.size <= 52 ? 0 : this.limbs);
    this.apart = m.length === 17 ? apartInRows(m) : apartInTwos(m);
    for (let i = 0; i < m.length; i++) this.qm[2 * i + 1] = m[i];
    this.one = new BigUint64Array(this.width);
    this.one[0] = 1n;
    this.rr = this.part(powerOfTwo(2 * this.size * this.limbs, wordsOf(modulus, this.words + 1), bits), 0);
  }

  private add(a: Row, b: Words): void {
    let carry: u64 = 0n;
    for (let i = 0; i < this.limbs; i++) {
      const sum = wrapU64(a[i] + b[i] + carry);
      a[i] = sum & this.mask;
      carry = sum >> u64(this.size);
    }
  }

  /** Digit `which` to the base R. */
  part(words: Words, which: 0 | 1): Row {
    const out: Row = new BigUint64Array(this.width);
    const word = (i: int): u64 => (i < words.length ? words[i] : 0n);
    for (let i = 0, at = which * this.limbs * this.size; i < this.limbs; i++, at += this.size) {
      const shift = u64(at & 63);
      const bits = shift === 0n ? word(at >> 6) : (word(at >> 6) >> shift) | wrapU64(word((at >> 6) + 1) << (64n - shift));
      out[i] = bits & this.mask;
    }
    return out;
  }

  /** a by / R, in words and less than the modulus. */
  leave(a: Row, by: Words = this.one): Row {
    this.times(a, a, by);
    if (this.size === 28) this.add(a, new BigUint64Array(this.limbs));
    const out: Row = new BigUint64Array(this.words);
    for (let i = 0, at = 0; i < this.limbs && at >> 6 < out.length; i++, at += this.size) {
      const shift = u64(at & 63);
      out[at >> 6] |= wrapU64(a[i] << shift);
      if (shift !== 0n && (at >> 6) + 1 < out.length) out[(at >> 6) + 1] |= a[i] >> (64n - shift);
    }
    reduceOnce(out, 0n, this.plain);
    return out;
  }

  /** a b / R */
  times(out: Row, a: Words, b: Words): void {
    const { m, factor, limbs, width } = this;
    const d = this.size === 52 ? simd512() : null, early = this.size === 28 ? early512() : null;
    if (early !== null && width === 56) timesInHalfLanes<Of7>(early, [0, 0, 0, 0, 0, 0, 0], out, a, a, b, m, factor, limbs);
    else if (early !== null) timesInHalfLanes<Of10>(early, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], out, a, a, b, m, factor, limbs);
    else if (d === null && limbs === 17) fastest(e => times17(e, out, a, b, this.apart, factor, this.room, this.room));
    else if (d === null) fastest(e => timesBySize(e, this.size, false, out, a, b, this.apart, factor, this.room, this.qm));
    else if (width === 24) timesInLanes<Of3>(d, [0, 0, 0], out, a, b, m, factor, limbs);
    else if (width === 32) timesInLanes<Of4>(d, [0, 0, 0, 0], out, a, b, m, factor, limbs);
    else if (width === 40) timesInLanes<Of5>(d, [0, 0, 0, 0, 0], out, a, b, m, factor, limbs);
    else if (width === 64) timesInLanes<Of8>(d, [0, 0, 0, 0, 0, 0, 0, 0], out, a, b, m, factor, limbs);
    else timesInLanes<Of10>(d, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], out, a, b, m, factor, limbs);
  }

  square(a: Row): void {
    const { apart, factor, room } = this;
    const early = this.size === 28 ? early512() : null;
    if (early !== null && this.width === 56) squareInHalfLanes<Of7>(early, [0, 0, 0, 0, 0, 0, 0], a, this.m, factor, this.limbs);
    else if (early !== null) squareInHalfLanes<Of10>(early, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], a, this.m, factor, this.limbs);
    else if (this.size === 52) this.times(a, a, a);
    else if (this.limbs === 17) fastest(e => square17(e, a, apart, factor, room, room));
    else fastest(e => timesBySize(e, this.size, true, a, a, a, apart, factor, room, this.qm));
  }

  /** x R, for an x that is less than the modulus times R. */
  enter(words: Words): Row {
    const low = this.part(words, 0);
    this.times(low, low, this.rr);
    if (words.length * 64 <= this.size * this.limbs) return low;
    const high = this.part(words, 1);
    this.times(high, high, this.rr);
    this.times(high, high, this.rr);
    this.add(low, high);
    return low;
  }

  /** The exponent is public, and not 0. */
  raise(out: Row, base: Words, exponent: u64): void {
    out.set(base);
    let bit: u64 = 0x8000000000000000n;
    while (bit > exponent) bit >>= 1n;
    for (bit >>= 1n; bit !== 0n; bit >>= 1n) {
      this.square(out);
      if ((exponent & bit) !== 0n) this.times(out, out, base);
    }
  }

  private pick(table: Words, wanted: Secret<Int<0, 31>>, row: Row): void {
    const early = this.size === 28 ? early512() : null;
    if (early === null) pickRow(table, 0, 32, wanted + 1, row);
    else if (this.width === 56) pickInLanes<Of7>(early, [0, 0, 0, 0, 0, 0, 0], table, wanted, row);
    else pickInLanes<Of10>(early, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], table, wanted, row);
  }

  power(base: Words, exponent: Words): Row {
    const width = this.width;
    const table: Row = new BigUint64Array(32 * width);
    this.times(table, this.rr, this.one);
    table.set(base, width);
    for (let i = 2; i < 32; i += 2) {
      table.copyWithin(i * width, (i >> 1) * width, ((i >> 1) + 1) * width);
      this.square(table.subarray(i * width));
      this.times(table.subarray((i + 1) * width), table.subarray(i * width), base);
    }
    const bytes: Hidden = new Uint8Array(exponent.length * 8 + 2);
    for (let i = 0; i < exponent.length; i++) store64(bytes, i * 8, exponent[i]);
    const out = table.slice(0, width);
    const row: Row = new BigUint64Array(width);
    const top = Math.floor((exponent.length * 64 - 1) / 5) * 5;
    for (let at = top; at >= 0; at -= 5) {
      if (at < top) for (let i = 0; i < 5; i++) this.square(out);
      this.pick(table, (load16(bytes, at >> 3) >> (at & 7)) & 31, row);
      this.times(out, out, row);
    }
    return out;
  }
}
