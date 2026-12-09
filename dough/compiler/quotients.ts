"use dough";
import { u64, wrapU64 } from "dough";

/**
 * C for `x / d`, where `x` is from 0 to `most`, without a division, for which Bun's C compiler would take one. With m = ceil(2^p / d) and
 * e = m * d - 2^p, floor(x * m / 2^p) is floor(x / d) if e * most < 2^p.
 */
export function quotient(x: string, d: number, most: number): string | null {
  if (d < 3 || d >= 2 ** 52 || Number.isInteger(Math.log2(d))) return null;
  let whole = u64(0), rest = 1;
  for (let p = 1; whole >> 63n === 0n; p++) {
    rest *= 2;
    whole = wrapU64(whole << 1n) | (rest >= d ? 1n : 0n);
    if (rest >= d) rest -= d;
    if ((d - rest) * most * 1.000001 >= 2 ** p || whole === 0xffffffffffffffffn) continue;
    const m = String(whole + 1n) + "ull";
    if (p >= 64) return "(P_mulHigh((u64)" + x + "," + m + ")>>" + (p - 64) + ")";
    if ((Number(whole) + 1) * most * 1.000001 < 2 ** 64) return "((u64)" + x + "*" + m + ">>" + p + ")";
  }
  return d % 2 === 0 ? quotient("((u64)" + x + ">>1)", d / 2, most / 2) : null;
}
