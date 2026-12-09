// Made by tools/from-rust/bun.sh.
import { bitOf, bitsOf, ch, clz64, ctz64, i64, int, latin1, subarray, u64, wrapI64, wrapU64 } from "dough";
import { NOTHING, cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { isUtf8 } from "../simd/utf8.ts";
import { repeated } from "../rust/buf.ts";
import { Wide } from "../rust/wide.ts";
import { filled } from "../rust/vec.ts";
import { divCeilU64, maxU64, minU64, unsignedAbsI64, usizeOf } from "../rust/integers.ts";
import { absI64, carryingMulU64, floatIn, powU64 } from "../rust/rare.ts";
import { DENORMAL_EXPONENT, HIDDEN_BIT, LOG10_2, LOG10_4_3, MAX_SIGNIFICANT_DIGITS } from "./constants.ts";
import { STEP } from "./constants-2.ts";
import { POWERS_OF_TEN_AT_HAND } from "./tables-2.ts";

/** Returns `(c, q)` with `v` = c * 2^q. `v` must be finite and not negative. */
export function binaryParts(v: number): [u64, i32] {
  "use inline";
  const biased = int(bitsOf(v) >> 52n);
  const fraction: u64 = bitsOf(v) % HIDDEN_BIT;
  if (biased === 0) return [fraction, DENORMAL_EXPONENT];
  return [fraction | HIDDEN_BIT, (((biased - 1) | 0) + DENORMAL_EXPONENT) | 0];
}

/** Returns the integer part of `n` * `limbs` / 2^`right`, which must fit 64 bits. The least significant limb is first. */
export function multiplyAndShift(n: u64, limbs: Lasting<u64[]>, right: usize): u64 {
  let low: u64 = 0n as u64;
  let high: u64 = 0n as u64;
  let carry: u64 = 0n as u64;
  const to = 0 + Math.trunc(right / 64) + 2;
  let x: Lasting<u64[]>;
  if (to <= limbs.length) {
    const value: Lasting<u64[]> = subarray(limbs, 0, to);
    x = value;
  } else {
    x = [];
  }
  for (const limb of x) {
    low = high;
    const x2: [u64, u64] = carryingMulU64(limb, n, carry);
    const lhs: u64 = x2[0];
    const lhs2: u64 = x2[1];
    high = lhs;
    carry = lhs2;
  }
  return new Wide(high, 0n)
    .shl(64)
    .or(new Wide(low, 0n))
    .shr(right % 64).low;
}

/** Replaces each n with n * 2^`binary` / 10^`decimal`, rounded to odd, in 1..2^63. A positive `decimal` is at most `binary`. */
export function scaleRoundToOdd(values: Lasting<u64[]>, binary: i32, decimal: i32): void {
  const fives: Lasting<u64[]> = filled<u64>(13, 0n);
  let used: usize = 1 as usize;
  const value: u64 = powU64(5n, Math.abs(decimal) % STEP);
  if (0 < 13) fives[0] = value;
  const end = 0 + Math.trunc(Math.abs(decimal) / STEP);
  for (let i = 0; i < end; i++) {
    let carry: u64 = 0n;
    let x: Lasting<u64[]>;
    if (used <= 13) {
      const value2: Lasting<u64[]> = subarray(fives, 0, used);
      x = value2;
    } else {
      x = [];
    }
    for (let i2 = 0; i2 < x.length; i2++) {
      const x2: [u64, u64] = carryingMulU64(x[i2], powU64(5n, STEP), carry);
      const lhs: u64 = x2[0];
      const lhs2: u64 = x2[1];
      x[i2] = lhs;
      carry = lhs2;
    }
    const value2: u64 = carry;
    const at = used;
    if (at < 13) fives[at] = value2;
    used += bitOf(carry !== 0n);
  }
  const left = Math.max((binary - decimal) | 0, 0);
  const right = Math.max((decimal - binary) | 0, 0);
  if (decimal <= 0) {
    for (let i = 0; i < values.length; i++) {
      values[i] = multiplyAndShift(wrapU64(values[i] << u64(left)), fives, right) | u64(bitOf(right > ctz64(values[i])));
    }
    return;
  }
  const x2 = 64 * used;
  const at = used - 1;
  let x: u64;
  if (at < 13) {
    const value2 = fives[at];
    x = value2;
  } else {
    x = 0n;
  }
  const dropped = Math.max(x2 - clz64(x) - 64, 0);
  const divisor = new Wide(multiplyAndShift(1n, fives, dropped), 0n);
  for (let i = 0; i < values.length; i++) {
    const dividend: Wide = new Wide(values[i], 0n).shl(left - dropped);
    const value2: Wide | null = dividend.checkedUnsignedDiv(divisor);
    const quotient: u64 = (value2 !== null ? value2 : new Wide(0n, 0n)).low;
    values[i] =
      dropped === 0
        ? quotient | u64(bitOf(!new Wide(quotient, 0n).mul(divisor).equals(dividend)))
        : wrapU64(quotient - u64(bitOf(multiplyAndShift(quotient, fives, left) >= values[i]))) | 1n;
  }
}

/** Divides a result of `scale_round_to_odd` by 4, rounding half to even. */
export function roundQuarters(quarters: u64): u64 {
  "use inline";
  return wrapU64(wrapU64(quarters + 1n) + ((quarters / 4n) % 2n)) / 4n;
}

/** Returns `(d, e)` for the nearest of the shortest d * 10^e that parse back to `v`, which is finite and positive. */
export function shortestDigits(v: number): [u64, i32] {
  const x: [u64, i32] = binaryParts(v);
  const c: u64 = x[0];
  const q = x[1];
  const lowerIsCloser = c === HIDDEN_BIT;
  const k = (((Math.imul(q, LOG10_2) | 0) - (lowerIsCloser ? LOG10_4_3 : 0)) | 0) >> 22;
  const quarters: Lasting<u64[]> = [
    wrapU64(wrapU64(wrapU64(4n * c) - 2n) + u64(bitOf(lowerIsCloser))),
    wrapU64(4n * c),
    wrapU64(wrapU64(4n * c) + 2n),
  ];
  scaleRoundToOdd(quarters, q, k);
  const lower2 = quarters[0];
  const exact = quarters[1];
  const upper2 = quarters[2];
  const lower3: u64 = wrapU64(lower2 + (c % 2n));
  const tens: u64 = wrapU64(upper2 - (c % 2n)) / 40n;
  if (wrapU64(tens * 40n) >= lower3) return [tens, (k + 1) | 0];
  return [maxU64(roundQuarters(exact), divCeilU64(lower3, 4n)), k];
}

/** Returns the power of ten of the last digit other than zero that `printf("%.15e")` prints for the finite, positive `v`. */
export function magnitudeOfLastDigit(v: number): i32 {
  const x: [u64, i32] = binaryParts(v);
  const c: u64 = x[0];
  const q = x[1];
  let exponent: i32 = (((Math.imul((((q + 63) | 0) - clz64(c)) | 0, LOG10_2) | 0) >> 22) - 15) | 0;
  let quarters: u64 = wrapU64(4n * c);
  const one: Lasting<u64[]> = [quarters];
  scaleRoundToOdd(one, q, exponent);
  quarters = one[0];
  if (quarters >= 0x8e1bc9bf040000n) {
    quarters = (quarters / 10n) | u64(bitOf(!(quarters % 10n === 0n)));
    exponent = (exponent + 1) | 0;
  }
  let digits: u64 = roundQuarters(quarters);
  while (digits % 10n === 0n) {
    digits /= 10n;
    exponent = (exponent + 1) | 0;
  }
  return exponent;
}

/** Returns the double nearest to 0.d * 10^`point`. `digits` has the digits of d from the last to the first, which is not 0. */
export function digitsToDouble(digits: Bytes, point: i64): number {
  "use inline";
  const count = digits.length;
  let digits2: Bytes = digits;
  const exponent: i64 = wrapI64(point - i64(count));
  if (count <= 15 && absI64(exponent) < 22n) {
    const left: Bytes = digits2;
    let sum: i64 = 0n;
    for (let i = left.length - 1; i >= 0; i--) {
      sum = wrapI64(wrapI64(sum * 10n) + i64(left[i]));
    }
    const integer: number = Number(sum);
    const at = usizeOf(unsignedAbsI64(exponent));
    let x: number;
    if (at < 22) {
      const value = POWERS_OF_TEN_AT_HAND[at];
      x = value;
    } else {
      x = 0;
    }
    if (exponent < 0n) return integer / x;
    return integer * x;
  }
  const text: Bytes = repeated(ch("0"), 780);
  let length: usize = 1 as usize;
  const push = (c: u8): void => {
    const at = length;
    if (at < 780) text[at] = c;
    length++;
  };
  push(ch("."));
  let count2 = 0;
  for (;;) {
    if (!(count2 < MAX_SIGNIFICANT_DIGITS)) break;
    const left: Bytes = digits2;
    if (!(left.length > 0)) break;
    digits2 = cut(left, 0, left.length - 1);
    count2++;
    const digit = left[left.length - 1];
    push((ch("0") + digit) & 255);
  }
  let found: boolean = false;
  for (;;) {
    const left: Bytes = digits2;
    if (!(left.length > 0)) break;
    digits2 = cut(left, 0, left.length - 1);
    if (left[left.length - 1] !== 0) {
      found = true;
      break;
    }
  }
  if (found) push(ch("1"));
  push(ch("e"));
  push(point < 0n ? ch("-") : ch("+"));
  const power: u64 = minU64(unsignedAbsI64(point), 999n);
  const all: Lasting<u64[]> = [power / 100n, (power / 10n) % 10n, power % 10n];
  for (const item of all) {
    push((ch("0") + int(item & 255n)) & 255);
  }
  let x: Bytes;
  if (length <= 780) {
    const value: Bytes = cut(text, 0, length);
    x = value;
  } else {
    x = NOTHING;
  }
  const value: number | null = isUtf8(x) ? floatIn(latin1(x)) : null;
  return value !== null ? value : 0;
}
