"use dough";
// What multiplications of points have in common.
import { add, and, as64, at256, early512, eq, load, load16, or, simd512, splat32, splat64, store, store64, widest } from "dough";
import type { Cpu } from "dough";
import type { Hidden } from "./bytes.ts";

export type Row = Secret<BigUint64Array>;

const ONE: [int] = [0];
const TWO: [int, int] = [0, 0];
const FIVE: [int, int, int, int, int] = [0, 0, 0, 0, 0];

/** Puts row `wanted` of those that begin at `from` in `out`, and reads them all. The first is row 1, and row 0 is zeros. A row is as long as `out`, whole vectors of the widest kind. */
export function pickRow(table: Readonly<Row>, from: int, rows: int, wanted: Secret<u32>, out: Row): void {
  const all = table.subarray(from, from + rows * out.length);
  const early = simd512() === null ? early512() : null;
  if (early !== null) pickWith(at256(early), all, wanted, out);
  else widest(d => pickWith(d, all, wanted, out));
}

function pickWith<W extends Width>(d: Cpu<W>, all: Readonly<Row>, wanted: Secret<u32>, out: Row): void {
  const step = d.bytes >> 3;
  let column = 0;
  if (out.length === 5 * step) return pickColumns(d, FIVE, all, 0, wanted, out);
  for (; column + 2 * step <= out.length; column += 2 * step) pickColumns(d, TWO, all, column, wanted, out);
  if (column + step <= out.length) pickColumns(d, ONE, all, column, wanted, out);
}

function pickColumns<S extends int[], W extends Width>(d: Cpu<W>, shape: S, all: Readonly<Row>, column: usize, wanted: Secret<u32>, out: Row): void {
  "use inline";
  const target = splat32(d, wanted), step = d.bytes >> 3;
  let found = shape.map(_ => splat64(d, 0n));
  let row = splat32(d, 1);
  for (let at = column; at + shape.length * step <= all.length; at += out.length) {
    const isIt = as64(eq(row, target));
    found = found.map((v, j) => or(v, and(load(d, all, at + j * step), isIt)));
    row = add(row, splat32(d, 1));
  }
  let to = column - step;
  for (const v of found) store(out, (to += step), v);
}

/** With a zero before it and after it, for `signedDigit`. */
export function spread<T extends u64[]>(scalar: T): Hidden {
  const bytes: Hidden = new Uint8Array(scalar.length * 8 + 3);
  let at = 1;
  for (const word of scalar) {
    store64(bytes, at, word);
    at += 8;
  }
  return bytes;
}

/** Digit `i` to the base 2^width, from -2^(width - 1) to 2^(width - 1): its size, and whether it is negative. */
export function signedDigit(scalar: Hidden, i: int, width: Int<2, 8>): Secret<[u32, boolean]> {
  "use inline";
  const at = i * width + 7;
  const bits = load16(scalar, at >> 3) >> (at & 7);
  const sign = (bits >> width) & 1;
  return [(((bits ^ -sign) & ((2 << width) - 1)) + 1) >> 1, sign === 1];
}

/** Odd digits below 2^(width - 1) in size, with at least `width - 1` zeros between them. This takes its time. */
export function sparseDigits<T extends u64[]>(scalar: T, width: Int<2, 8>): Int8Array {
  const bytes = new Uint8Array(scalar.length * 8 + 2);
  let end = 0;
  for (const word of scalar) {
    store64(bytes, end, word);
    end += 8;
  }
  const digits = new Int8Array(end * 8 + 1);
  let carry = 0;
  for (let at = 0; at < digits.length; ) {
    const bits = ((load16(bytes, at >> 3) >> (at & 7)) & ((1 << width) - 1)) + carry;
    if ((bits & 1) === 0) {
      at++;
      continue;
    }
    carry = bits >> (width - 1);
    digits[at] = bits - (carry << width);
    at += width;
  }
  return digits;
}
