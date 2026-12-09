"use dough";
// Multiples of points of P-256, with four products at a time.
import { add, and, as32, as64, blend32, check, choose, eq, join, lane, load, mulAdd52High, mulAdd52Low, or, permute32 } from "dough";
import { pick32, shl, shlEach64, shr, shrEach64, shrSigned, splat64, sub, u32x4, u64, u64x2, wrapU64, xor } from "dough";
import type { Cpu } from "dough";
import type { Row as Bits } from "./table.ts";
import { reduced } from "./words.ts";
import type { Four } from "./words.ts";

type Wide = Cpu<256, "avx2" | "avx512">;
type Lanes = Secret<u64x4>;
/** Numbers times 2^260 modulo p, in digits that are 52 bits apart. Factors have been carried, and are less than 2.01 p. */
type Digits = [Lanes, Lanes, Lanes, Lanes, Lanes];
type Row = [Lanes, Lanes, Lanes, Lanes, Lanes, Lanes, Lanes, Lanes];

export const WIDTH = 5;
export const ROUNDS = 13;
export const ROWS = 16;
const DIGIT: u64 = 0xfffffffffffffn;

function carried(d: Wide, t: Digits): Digits {
  "use inline";
  const mask = splat64(d, DIGIT);
  const b = add(t[1], shrSigned(t[0], 52)), c = add(t[2], shrSigned(b, 52)), e = add(t[3], shrSigned(c, 52));
  return [and(t[0], mask), and(b, mask), and(c, mask), and(e, mask), add(t[4], shrSigned(e, 52))];
}

/** From digits that have signs: p is taken away once less than 2^256 seems to be there. */
function settled(d: Wide, t: Digits): Digits {
  "use inline";
  const n = sub(shrSigned(t[4], 48), splat64(d, 1n));
  return carried(d, [add(t[0], n), sub(t[1], shl(n, 44)), t[2], sub(t[3], shl(n, 36)), add(sub(t[4], shl(n, 48)), shl(n, 16))]);
}

function plus(a: Digits, b: Digits): Digits {
  "use inline";
  return a.map((x, i) => add(x, b[i])) as Digits;
}

function less(a: Digits, b: Digits): Digits {
  "use inline";
  return a.map((x, i) => sub(x, b[i])) as Digits;
}

function negatedIf(mask: Lanes, a: Digits): Digits {
  "use inline";
  return a.map(x => sub(xor(x, mask), mask)) as Digits;
}

/** (low + high 2^260) / 2^260. The digits of p + 1 are 0, 2^44, 0, 2^36 and 2^48 - 2^16. */
function narrowed(d: Wide, low: Digits, high: Digits): Digits {
  "use inline";
  const second = splat64(d, 1n << 44n), fourth = splat64(d, 1n << 36n), fifth = splat64(d, 0xffffffff0000n);
  let t = low;
  for (const next of high) {
    const q = t[0];
    const near = add(mulAdd52Low(d, t[1], q, second), shr(q, 52)), far = mulAdd52Low(d, mulAdd52High(d, t[4], q, fourth), q, fifth);
    t = [near, mulAdd52High(d, t[2], q, second), mulAdd52Low(d, t[3], q, fourth), far, mulAdd52High(d, next, q, fifth)];
  }
  return t;
}

/** Its digits are less than 2^57. */
function product(d: Wide, a: Digits, b: Digits): Digits {
  "use inline";
  const zero = splat64(d, 0n);
  let lows: Digits = [zero, zero, zero, zero, zero], highs = lows, over: Lanes = zero;
  const low = b.map(x => {
    lows = lows.map((sum, i) => mulAdd52Low(d, sum, a[i], x)) as Digits;
    highs = highs.map((sum, i) => mulAdd52High(d, sum, a[i], x)) as Digits;
    const done = add(lows[0], over);
    over = highs[0];
    lows = [lows[1], lows[2], lows[3], lows[4], zero];
    highs = [highs[1], highs[2], highs[3], highs[4], zero];
    return done;
  }) as Digits;
  return narrowed(d, low, [add(lows[0], over), add(lows[1], highs[0]), add(lows[2], highs[1]), add(lows[3], highs[2]), highs[3]]);
}

function times(d: Wide, a: Digits, b: Digits): Digits {
  "use inline";
  return carried(d, product(d, a, b));
}

function squared(d: Wide, a: Digits): Digits {
  "use inline";
  const zero = splat64(d, 0n);
  const [a0, a1, a2, a3, a4] = a;
  const low = (sum: Lanes, x: Lanes, y: Lanes): Lanes => mulAdd52Low(d, sum, x, y);
  const high = (sum: Lanes, x: Lanes, y: Lanes): Lanes => mulAdd52High(d, sum, x, y);
  const t1 = low(zero, a0, a1), t2 = high(low(zero, a0, a2), a0, a1), t3 = high(low(low(zero, a0, a3), a1, a2), a0, a2);
  const t4 = high(high(low(low(zero, a0, a4), a1, a3), a0, a3), a1, a2), t5 = high(high(low(low(zero, a1, a4), a2, a3), a0, a4), a1, a3);
  const t6 = high(high(low(zero, a2, a4), a1, a4), a2, a3), t7 = high(low(zero, a3, a4), a2, a4), t8 = high(zero, a3, a4);
  const even = (t: Lanes, x: Lanes): Lanes => low(add(t, t), x, x), odd = (t: Lanes, x: Lanes): Lanes => high(add(t, t), x, x);
  const lower: Digits = [low(zero, a0, a0), odd(t1, a0), even(t2, a1), odd(t3, a1), even(t4, a2)];
  return carried(d, narrowed(d, lower, [odd(t5, a2), even(t6, a3), odd(t7, a3), even(t8, a4), high(zero, a4, a4)]));
}

class Points implements Value {
  constructor(
    readonly x: Digits,
    readonly y: Digits,
    readonly z: Digits,
  ) {}
}

/** The sum of (u, s) and (u + h, s + r), which have z / h in common. */
function joined(d: Wide, u: Digits, s: Digits, h: Digits, r: Digits, z: Digits): Points {
  "use inline";
  const hh = squared(d, h);
  const hhh = times(d, hh, h), v = times(d, hh, u);
  const x = settled(d, less(less(less(squared(d, r), hhh), v), v));
  return new Points(x, settled(d, less(times(d, settled(d, less(v, x)), r), times(d, hhh, s))), z);
}

function digitsOf(d: Wide, a: Lanes, b: Lanes, c: Lanes, e: Lanes): Digits {
  "use inline";
  const both = (x: Lanes, y: Lanes): Lanes => and(or(x, y), splat64(d, DIGIT));
  return [both(a, a), both(shr(a, 52), shl(b, 12)), both(shr(b, 40), shl(c, 24)), both(shr(c, 28), shl(e, 36)), shr(e, 16)];
}

/** Times 2^256 in place of 2^260 */
function outOf(d: Wide, a: Digits): Digits {
  "use inline";
  const zero = splat64(d, 0n);
  return times(d, a, [zero, zero, zero, zero, splat64(d, 1n << 48n)]);
}

function wordsOf(a: Digits, i: u8, p: Four): Secret<Four> {
  "use inline";
  const [a0, a1, a2, a3, a4] = a.map(x => lane(x, i));
  const [w0, w1] = [a0 | wrapU64(a1 << 52n), (a1 >> 12n) | wrapU64(a2 << 40n)];
  return reduced<Four>([w0, w1, (a2 >> 24n) | wrapU64(a3 << 28n), (a3 >> 36n) | wrapU64(a4 << 16n)], a4 >> 48n, p);
}

/**
 * x, y and z of the base point times `k`, which is odd and at most n. No sum is that of a point and itself: up to the last one is an odd
 * and one an even multiple, less than n apart. The last two are n apart only if the sums of the lanes are the digits of n to the base 2^65,
 * the first and third negated. Bit 195 of n is zero, so then `k` is above n.
 * The table has, for each round, row and word of x and y, what each lane needs.
 */
export function timesBaseInLanes(d: Wide, table: BigUint64Array, k: Secret<Four>, p: Four): Secret<[Four, Four, Four]> {
  check(table.length === ROUNDS * ROWS * 32);
  const zero = splat64(d, 0n), by = join(d, u64x2(1n, 2n), u64x2(3n, 4n));
  const above = join(d, u64x2(k[1], k[2]), u64x2(k[3], 16n));
  let bits = or(shrEach64(d, join(d, u64x2(k[0], k[1]), u64x2(k[2], k[3])), by), shlEach64(d, above, sub(splat64(d, 64n), by)));
  let more = shrEach64(d, above, by);
  const none: Digits = [zero, zero, zero, zero, zero];
  let sum = new Points(none, none, none);
  for (let round = 0; round < ROUNDS; round++) {
    const isNegative = eq(and(bits, splat64(d, 16n)), zero);
    const wanted = and(xor(bits, isNegative), splat64(d, 15n));
    bits = or(shr(bits, WIDTH), shl(more, 64 - WIDTH));
    more = zero;
    let found: Row = [zero, zero, zero, zero, zero, zero, zero, zero];
    let row = zero;
    for (let at = round * ROWS * 32; at < (round + 1) * ROWS * 32; at += 32) {
      const isIt = eq(row, wanted);
      found = found.map((v, i) => or(v, and(load(d, table, at + i * 4), isIt))) as Row;
      row = add(row, splat64(d, 1n));
    }
    const x = digitsOf(d, found[0], found[1], found[2], found[3]), y = digitsOf(d, found[4], found[5], found[6], found[7]);
    if (round === 0) {
      sum = new Points(x, settled(d, negatedIf(isNegative, y)), settled(d, [zero, zero, zero, zero, splat64(d, 1n << 52n)]));
      continue;
    }
    const zz = squared(d, sum.z);
    const h = settled(d, less(times(d, x, zz), sum.x));
    const r = settled(d, less(negatedIf(isNegative, times(d, y, times(d, zz, sum.z))), sum.y));
    sum = joined(d, sum.x, sum.y, h, r, times(d, sum.z, h));
  }
  let from = join(d, u32x4(4, 5, 6, 7), u32x4(0, 1, 2, 3));
  for (let level = 0; level < 2; level++) {
    const other = (a: Digits): Digits => a.map(x => as64(permute32(d, as32(x), from))) as Digits;
    const z = other(sum.z);
    const zz = squared(d, z);
    const u = times(d, sum.x, zz), s = times(d, sum.y, times(d, zz, z));
    const h = settled(d, less(other(u), u));
    sum = joined(d, u, s, h, settled(d, less(other(s), s)), times(d, times(d, sum.z, z), h));
    from = join(d, u32x4(2, 3, 0, 1), u32x4(6, 7, 4, 5));
  }
  return [wordsOf(outOf(d, sum.x), 0, p), wordsOf(outOf(d, sum.y), 0, p), wordsOf(outOf(d, sum.z), 0, p)];
}

type Five = [Four, Four, Four, Four, Four];

const enum Of {
  First = 0x03,
  Second = 0x0c,
  Third = 0x30,
  Fourth = 0xc0,
  Upper = 0xf0,
}

function mixed(d: Wide, a: Digits, b: Digits, of: Of): Digits {
  "use inline";
  return a.map((x, i) => as64(blend32(d, as32(x), as32(b[i]), of))) as Digits;
}

function moved(d: Wide, a: Digits, i: u8, j: u8, k: u8, l: u8): Digits {
  "use inline";
  const from = join(d, u32x4(2 * i, 2 * i + 1, 2 * j, 2 * j + 1), u32x4(2 * k, 2 * k + 1, 2 * l, 2 * l + 1));
  return a.map(x => as64(permute32(d, as32(x), from))) as Digits;
}

function evens(a: Digits): Digits {
  "use inline";
  return a.map(x => as64(pick32(as32(x), 0, 1, 0, 1))) as Digits;
}

function odds(a: Digits): Digits {
  "use inline";
  return a.map(x => as64(pick32(as32(x), 2, 3, 2, 3))) as Digits;
}

/**
 * Montgomery's ladder on the line through P, Q and -R = -(P + Q), after Hamburg. For a z that is not kept, u = (xQ - xP) z^2,
 * v = (xR - xP) z^2, m is the slope times z, and y = 2 yP z^3. To exchange u and v makes the points P, -R and Q.
 * A step goes on to Q + R and 2 R. The first are P and 2 P, where u = 0, v = rest + zz and y = zz^2. It gives u and v, exchanged
 * if the last bit is 0, m, and two factors of y. All are times 2^260 when they come, and times 2^256 when they go.
 */
export function ladderInLanes(d: Wide, bits: Readonly<Bits>, rest: Four, zz: Four, m0: Four, p: Four): Secret<Five> {
  const zero = splat64(d, 0n), none: Digits = [zero, zero, zero, zero, zero];
  const word = (i: u64, j: u64): u64x4 => join(d, u64x2(0n, i), u64x2(j, j));
  // u, a part of v, the other part, which is also a factor of y, and the other factor
  let third: Digits = digitsOf(d, word(rest[0], zz[0]), word(rest[1], zz[1]), word(rest[2], zz[2]), word(rest[3], zz[3]));
  let m = digitsOf(d, splat64(d, m0[0]), splat64(d, m0[1]), splat64(d, m0[2]), splat64(d, m0[3]));
  let last: u64 = 1n;
  for (let i = 255; i >= 0; i--) {
    const bit = (bits[i >> 6] >> u64(i & 63)) & 1n, swaps = splat64(d, wrapU64(0n - (bit ^ last)));
    last = bit;
    const one = moved(d, third, 0, 0, 0, 0), x = moved(d, third, 2, 2, 2, 2), other = plus(moved(d, third, 1, 1, 1, 1), x);
    const u = one.map((a, k) => choose(swaps, other[k], a)) as Digits, v = one.map((a, k) => choose(swaps, a, other[k])) as Digits;
    // m v, m e, e^2 = g, y, where e = u - v
    const veey = settled(d, mixed(d, mixed(d, less(u, v), v, Of.First), third, Of.Fourth));
    const first = product(d, mixed(d, mixed(d, m, veey, Of.Third), carried(d, x), Of.Fourth), veey);
    // r^2 = h, m e r, v g, e g, where r = y + 2 m v
    const twin = evens(first), whole = carried(d, first);
    const rrgg = settled(d, plus(twin, mixed(d, plus(twin, moved(d, first, 3, 3, 3, 3)), none, Of.Upper)));
    const second = product(d, mixed(d, mixed(d, rrgg, whole, Of.Second), moved(d, veey, 0, 0, 0, 1), Of.Upper), rrgg);
    // h (h + 2 m e r), v g (v g - 2 m e r), e g h, y r
    const mer = odds(second), twice = plus(mer, mer), near = moved(d, second, 0, 2, 0, 0);
    const by = settled(d, mixed(d, mixed(d, near, plus(near, twice), Of.First), less(near, twice), Of.Second));
    const what = mixed(d, moved(d, carried(d, second), 0, 2, 3, 3), whole, Of.Fourth);
    third = product(d, what, mixed(d, by, moved(d, rrgg, 0, 0, 0, 0), Of.Fourth));
    m = settled(d, less(less(odds(near), evens(near)), mer));
  }
  const all = outOf(d, settled(d, plus(third, mixed(d, none, moved(d, third, 2, 2, 2, 2), Of.Second))));
  return [wordsOf(all, 0, p), wordsOf(all, 1, p), wordsOf(outOf(d, m), 0, p), wordsOf(all, 2, p), wordsOf(all, 3, p)];
}
