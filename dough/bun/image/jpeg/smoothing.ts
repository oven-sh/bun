"use dough";
"use on demand";
// Estimates what a progressive file lacks from the DC values around a block. From jpeg/smoothing.rs
import type { Scan } from "./header.ts";
import { blockAt, placeOf } from "./input.ts";

const SMOOTHED = 10;
const UNKNOWN = -1;
export const BATCH_LENGTH = 32;
/** For the 5 by 5 blocks around one, column by column: for the coefficients 1 to 5, then for 0 to 9 if there is no AC at all */
const WEIGHTS = new Int16Array([
  0, 0, -7, 0, 0, 0, 0, 50, 0, 0, 0, 0, 0, 0, 0, 0, 0, -50, 0, 0, 0, 0, 7, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, -7, 50, 0, -50, 7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, -1, 13, -24, 13, -1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0, -1, 0, 1, 0, -1, 10, 0, -10, 1, 0, 0, 0, 0, 0, 1, -10, 0, 10, -1, 0, 1, 0, -1, 0,
  0, 0, -1, 0, 0, 0, 0, 13, 0, 0, 0, 0, -24, 0, 0, 0, 0, 13, 0, 0, 0, 0, -1, 0, 0,
  -2, -6, -8, -6, -2, -6, 6, 42, 6, -6, -8, 42, 152, 42, -8, -6, 6, 42, 6, -6, -2, -6, -8, -6, -2,
  -1, -3, -3, -3, -1, -1, 13, 38, 13, -1, 0, 0, 0, 0, 0, 1, -13, -38, -13, 1, 1, 3, 3, 3, 1,
  -1, -1, 0, 1, 1, -3, 13, 0, -13, 3, -3, 38, 0, -38, 3, -3, 13, 0, -13, 3, -1, -1, 0, 1, 1,
  0, 0, 0, 0, 0, 0, 2, -5, 2, 0, 1, 7, -14, 7, 1, 0, 2, -5, 2, 0, 0, 0, 0, 0, 0,
  -1, 0, 0, 0, 1, 0, 9, 0, -9, 0, 0, 0, 0, 0, 0, 0, -9, 0, 9, 0, 1, 0, 0, 0, -1,
  0, 0, 1, 0, 0, 0, 2, 7, 2, 0, 0, -5, -14, -5, 0, 0, 2, 7, 2, 0, 0, 0, 1, 0, 0,
  0, 0, 0, 0, 0, 0, 1, 2, 1, 0, 0, 0, 0, 0, 0, 0, -1, -2, -1, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 1, 0, -1, 0, 0, -3, 0, 3, 0, 0, 1, 0, -1, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 1, -3, 1, 0, 0, 0, 0, 0, 0, 0, -1, 3, -1, 0, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 1, 0, -1, 0, 0, 2, 0, -2, 0, 0, 1, 0, -1, 0, 0, 0, 0, 0, 0,
]);

function estimate(dc: Int16Array, which: u8, quant: Int16Array, k: u8, missing: i8): int {
  let sum: i32 = 0;
  for (let i = 0; i < 25; i++) sum += dc[i] * WEIGHTS[25 * which + i];
  const step = quant[placeOf(k)] & 0xffff;
  const magnitude = Math.trunc((step * 128 + (quant[0] & 0xffff) * Math.abs(sum)) / (step * 256));
  const limited = missing > 0 ? Math.min(magnitude, (1 << missing) - 1) : magnitude;
  return sum < 0 ? 0 - limited : limited;
}

/** How many low bits of a component are missing after its last scan, and before it */
export class Accuracy {
  readonly now: Inline<Int8Array, 10> = new Int8Array(SMOOTHED);
  readonly before: Inline<Int8Array, 10> = new Int8Array(SMOOTHED);
  private readonly columns: Inline<Int16Array, 180> = new Int16Array(5 * (BATCH_LENGTH + 4));

  constructor() {
    this.now.fill(UNKNOWN);
    this.before.fill(UNKNOWN);
  }

  /** `rows` tells where five rows of `wide` blocks start. `isLate`: the last scan has run out of data before the middle one. */
  smooth(isLate: boolean, quant: Int16Array, blocks: Int16Array, rows: int[], wide: u32, first: u32, count: u8, out: Int16Array): void {
    const missing = isLate ? this.before : this.now;
    const hasNoAc = missing.every((bits, k) => k === 0 || bits === UNKNOWN);
    for (let x = 0; x < count + 4; x++)
      for (let y = 0; y < 5; y++) this.columns[5 * x + y] = blocks[64 * (rows[y] + Math.min(Math.max(first + x - 2, 0), wide - 1))];
    out.set(blocks.subarray(64 * (rows[2] + first), 64 * (rows[2] + first + count)));
    for (let x = 0; x < count; x++) {
      const block = blockAt(out, x), around = this.columns.subarray(5 * x);
      for (let k = 1; k < (hasNoAc ? SMOOTHED : 6); k++)
        if (missing[k] !== 0 && block[placeOf(k)] === 0)
          block[placeOf(k)] = estimate(around, hasNoAc ? 5 + k : k - 1, quant, k, missing[k]);
      if (hasNoAc) block[0] = estimate(around, 5, quant, 0, 0);
    }
  }
}

export class Progress {
  readonly components: Accuracy[] = [new Accuracy(), new Accuracy(), new Accuracy(), new Accuracy()];
  private scans = 0;

  add(scan: Scan): void {
    this.scans++;
    for (const { index } of scan.components) {
      const { now, before } = this.components[index];
      if (this.scans > 1) before.set(now);
      else before.fill(0);
      now.fill(scan.al, scan.ss, scan.se + 1);
    }
  }

  /** It is possible, and there is something to estimate. */
  isWorthSmoothing(quant: Lasting<Int16Array>[]): boolean {
    let isUseful = false;
    for (const [i, table] of quant.entries()) {
      const { now, before } = this.components[i];
      for (let k = 0; k < SMOOTHED; k++) if (table[placeOf(k)] === 0) return false;
      if (now[0] === UNKNOWN) return false;
      isUseful ||= now.some((bits, k) => k > 0 && bits !== 0);
      if (this.scans === 1) before.fill(UNKNOWN);
    }
    return isUseful;
  }
}
