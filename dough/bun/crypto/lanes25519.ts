"use dough";
// Curve25519 with four products at a time.
import { add, and, as32, as64, blend32, check, choose, eq, join, lane, load, mulAdd52High, mulAdd52Low, or, permute32 } from "dough";
import { pick32, shl, shr, splat64, sub, u32x4, u64, u64x2, wrapAddWords, wrapU64, xor } from "dough";
import type { Cpu } from "dough";
import type { Row } from "./table.ts";
import type { Four } from "./words.ts";

type Wide = Cpu<256, "avx2" | "avx512">;
type Lanes = Secret<u64x4>;
/** Numbers modulo 2^255 - 19, in digits that are 51 bits apart. Those of factors are below 2^52, those of products below 2^61. */
type Digits = [Lanes, Lanes, Lanes, Lanes, Lanes];

const DIGIT: u64 = 0x7ffffffffffffn;
const enum Of {
  First = 0x03,
  Second = 0x0c,
  Odd = 0xcc,
}

function times19(x: Lanes): Lanes {
  "use inline";
  return add(add(x, add(x, x)), shl(x, 4));
}

function carried(d: Wide, a: Digits): Digits {
  "use inline";
  return a.map((x, i) => add(and(x, splat64(d, DIGIT)), i === 0 ? times19(shr(a[4], 51)) : shr(a[i - 1], 51))) as Digits;
}

/** a b + more */
function times(d: Wide, a: Digits, b: Digits, more: Digits): Digits {
  "use inline";
  const zero = splat64(d, 0n);
  let lows: Digits = [zero, zero, zero, zero, zero], highs = lows;
  const row = (x: Lanes): void => {
    lows = lows.map((sum, i) => mulAdd52Low(d, sum, a[i], x)) as Digits;
    highs = highs.map((sum, i) => mulAdd52High(d, sum, a[i], x)) as Digits;
  };
  let above: Lanes = zero;
  const down = (x: Lanes, next: Lanes): Lanes => {
    row(x);
    const done = times19(add(above, shl(highs[4], 1)));
    above = lows[4];
    lows = [next, lows[0], lows[1], lows[2], lows[3]];
    highs = [zero, highs[0], highs[1], highs[2], highs[3]];
    return done;
  };
  lows = [more[4], zero, zero, zero, zero];
  const ninth = down(b[4], more[3]), eighth = down(b[3], more[2]), seventh = down(b[2], more[1]), sixth = down(b[1], more[0]);
  row(b[0]);
  const upper: Digits = [times19(add(above, shl(highs[4], 1))), sixth, seventh, eighth, ninth];
  return lows.map((x, i) => add(add(x, upper[i]), i === 0 ? zero : shl(highs[i - 1], 1))) as Digits;
}

function mixed(d: Wide, a: Digits, b: Digits, of: Of): Digits {
  "use inline";
  return a.map((x, i) => as64(blend32(d, as32(x), as32(b[i]), of))) as Digits;
}

function swapped(a: Digits): Digits {
  "use inline";
  return a.map(x => as64(pick32(as32(x), 2, 3, 0, 1))) as Digits;
}

function plus(a: Digits, b: Digits): Digits {
  "use inline";
  return a.map((x, i) => add(x, b[i])) as Digits;
}

/** 2^11 p less a product */
function negated(d: Wide, a: Digits): Digits {
  "use inline";
  return a.map((x, i) => sub(splat64(d, i === 0 ? (DIGIT - 18n) << 11n : DIGIT << 11n), x)) as Digits;
}

/** The sum and the difference of the first two, and of the last two */
function sumsAndDifferences(d: Wide, a: Digits): Digits {
  "use inline";
  return carried(d, plus(mixed(d, a, negated(d, a), Of.Odd), swapped(a)));
}

function digitsOf(d: Wide, a: Lanes, b: Lanes, c: Lanes, e: Lanes): Digits {
  "use inline";
  const both = (x: Lanes, y: Lanes): Lanes => and(or(x, y), splat64(d, DIGIT));
  return [both(a, a), both(shr(a, 51), shl(b, 13)), both(shr(b, 38), shl(c, 26)), both(shr(c, 25), shl(e, 39)), shr(e, 12)];
}

function wordsOf(a: Digits, i: u8): Secret<Four> {
  "use inline";
  const [a0, a1, a2, a3, a4] = a.map(x => lane(x, i));
  const even: Four = [a0, wrapU64(a2 << 38n), a2 >> 26n, wrapU64(a4 << 12n)];
  return wrapAddWords<Four>(even, [wrapU64(a1 << 51n), a1 >> 13n, wrapU64(a3 << 25n), a3 >> 39n]);
}

/**
 * Montgomery's ladder from u / w. The lanes have x and z of two points. One is doubled in each step, and their sum takes
 * the place of the other. It gives the multiple and the next, exchanged if the last bit is 1.
 */
export function ladderInLanes(d: Wide, bits: Readonly<Row>, u: Four, w: Four): Secret<[Four, Four, Four, Four]> {
  const zero = splat64(d, 0n), none: Digits = [zero, zero, zero, zero, zero];
  const word = (one: u64, x: u64, y: u64): u64x4 => join(d, u64x2(one, 0n), u64x2(x, y));
  const ones = digitsOf(d, word(1n, w[0], u[0]), word(0n, w[1], u[1]), word(0n, w[2], u[2]), word(0n, w[3], u[3]));
  const constant: Digits = [splat64(d, 121665n), zero, zero, zero, zero];
  const left = join(d, u32x4(0, 1, 2, 3), u32x4(6, 7, 4, 5)), right = join(d, u32x4(0, 1, 2, 3), u32x4(0, 1, 2, 3));
  const further = join(d, u32x4(4, 4, 4, 4), u32x4(0, 0, 0, 0)), second = join(d, u64x2(0n, 0xffffffffffffffffn), u64x2(0n, 0n));
  let all = mixed(d, swapped(ones), ones, Of.First | Of.Second);
  let last: u64 = 0n;
  for (let i = 254; i >= 0; i--) {
    const bit = (bits[i >> 6] >> u64(i & 63)) & 1n;
    const moved = and(as32(splat64(d, wrapU64(0n - (bit ^ last)))), further);
    last = bit;
    const sums = sumsAndDifferences(d, all);
    const picked = (from: u32x8): Digits => sums.map(x => as64(permute32(d, as32(x), or(from, moved)))) as Digits;
    const first = carried(d, times(d, picked(left), picked(right), none));
    const other = swapped(first), again = sumsAndDifferences(d, first);
    const by = mixed(d, mixed(d, again, other, Of.First), constant, Of.Second);
    const next = times(d, mixed(d, again, first, Of.First), by, other.map(x => and(x, second)) as Digits);
    all = times(d, carried(d, next), mixed(d, ones, again, Of.Second), none);
  }
  const done = carried(d, all);
  return [wordsOf(done, 0), wordsOf(done, 1), wordsOf(done, 2), wordsOf(done, 3)];
}

type Twelve = [Lanes, Lanes, Lanes, Lanes, Lanes, Lanes, Lanes, Lanes, Lanes, Lanes, Lanes, Lanes];

/**
 * x, y, z and t of the base point times `k`, which is odd. Each lane adds up the digits of a word, which are all odd: every other one,
 * then, four doublings later, the rest. The table has, for each byte, row and word of y + x, y - x and 2 d t, what each lane needs.
 */
export function timesBaseInLanes(d: Wide, table: BigUint64Array, k: Secret<Four>, twiceD: Four): Secret<[Four, Four, Four, Four]> {
  check(table.length === 8 * 8 * 48);
  const zero = splat64(d, 0n), none: Digits = [zero, zero, zero, zero, zero], one: Digits = [splat64(d, 1n), zero, zero, zero, zero];
  const bits = or(shr(join(d, u64x2(k[0], k[1]), u64x2(k[2], k[3])), 1), shl(join(d, u64x2(k[1], k[2]), u64x2(k[3], 1n)), 63));
  let [x, y, z, t] = [none, one, one, none];
  let left = shr(bits, 4);
  let from = join(d, u32x4(4, 5, 6, 7), u32x4(0, 1, 2, 3));
  for (let step = 0; step < 22; step++) {
    const sum = carried(d, plus(y, x));
    let e: Digits, f: Digits, g: Digits, h: Digits;
    if (step >= 8 && step < 12) {
      const squared = (a: Digits): Digits => times(d, a, a, none);
      const a = squared(carried(d, x)), b = squared(carried(d, y)), c = squared(carried(d, z));
      [g, h] = [plus(a, negated(d, b)), plus(a, b)];
      [e, f] = [plus(h, negated(d, squared(sum))), plus(plus(c, c), g)];
      left = bits;
    } else {
      const difference = carried(d, plus(y, negated(d, x))), product = carried(d, t);
      let more: Digits, less: Digits, third: Digits;
      let isNegative: Lanes = zero;
      if (step < 20) {
        isNegative = eq(and(left, splat64(d, 8n)), zero);
        const wanted = and(xor(left, isNegative), splat64(d, 7n)), start = (step < 8 ? step : step - 12) * 8 * 48;
        left = shr(left, 8);
        let found: Twelve = [zero, zero, zero, zero, zero, zero, zero, zero, zero, zero, zero, zero];
        let row = zero;
        for (let at = start; at < start + 8 * 48; at += 48) {
          const isIt = eq(row, wanted);
          found = found.map((v, i) => or(v, and(load(d, table, at + i * 4), isIt))) as Twelve;
          row = add(row, splat64(d, 1n));
        }
        found = found.map((v, i) => (i < 8 ? choose(isNegative, found[i ^ 4], v) : v)) as Twelve;
        more = digitsOf(d, found[0], found[1], found[2], found[3]);
        less = digitsOf(d, found[4], found[5], found[6], found[7]);
        third = digitsOf(d, found[8], found[9], found[10], found[11]);
      } else {
        const other = (a: Digits): Digits => a.map(v => as64(permute32(d, as32(v), from))) as Digits;
        const constant = digitsOf(d, splat64(d, twiceD[0]), splat64(d, twiceD[1]), splat64(d, twiceD[2]), splat64(d, twiceD[3]));
        [more, less, third] = [other(sum), other(difference), carried(d, times(d, other(product), constant, none))];
        z = times(d, carried(d, z), other(carried(d, z)), none);
        from = join(d, u32x4(2, 3, 0, 1), u32x4(6, 7, 4, 5));
      }
      const a = times(d, difference, less, none), b = times(d, sum, more, none), c = times(d, product, third, none);
      const above = plus(plus(z, z), c), below = plus(plus(z, z), negated(d, c));
      [e, h] = [plus(b, negated(d, a)), plus(b, a)];
      f = below.map((v, i) => choose(isNegative, above[i], v)) as Digits;
      g = above.map((v, i) => choose(isNegative, below[i], v)) as Digits;
    }
    [e, f, g, h] = [carried(d, e), carried(d, f), carried(d, g), carried(d, h)];
    [x, y, z, t] = [times(d, e, f, none), times(d, g, h, none), times(d, f, g, none), times(d, e, h, none)];
  }
  return [wordsOf(carried(d, x), 0), wordsOf(carried(d, y), 0), wordsOf(carried(d, z), 0), wordsOf(carried(d, t), 0)];
}
