"use dough";
"use on demand";
// How the prefix code of literals is described
import { int, u64, widest } from "dough";
import type { Cpu } from "dough";
import { bitsAt, bitsBelowMark, Distribution } from "./fse.ts";

const MOST_LOG = 12;
const LOADED = 57;

/** How many bits choose the next one, the weight, and where they choose from, in a byte each */
const rows: PerThread<Inline<Uint32Array, 64>> = new Uint32Array(64);
const ranks: PerThread<Inline<Uint8Array, 256>> = new Uint8Array(256);

/** What the description of a tree says */
export class Weights {
  /** From 256 times a weight on, those that have it */
  readonly symbols: Inline<Uint8Array, 4096> = new Uint8Array(4096);
  readonly ends: Inline<Uint16Array, 16> = new Uint16Array(16);
  log: Int<0, 12> = 0;
  private readonly distribution = new Distribution();

  countOf(weight: Int<0, 15>): u16 {
    "use inline";
    return (this.ends[weight] - 256 * weight) & 0xffff;
  }

  private add(symbol: u8, weight: Int<0, 15>): void {
    "use inline";
    this.symbols[this.ends[weight]++ & 4095] = symbol;
  }

  /** How many there are, or -1 */
  private expand<W extends Width>(d: Cpu<W>, input: Uint8Array): int {
    const distribution = this.distribution;
    const used = distribution.read(d, input, 6, 91);
    const log = distribution.log;
    if (used < 0 || (log === 6 && distribution.symbols > 12)) return -1;
    distribution.spread();
    for (let i = 0; i < distribution.symbols; i++) ranks[i] = Math.abs(distribution.counts[i]);
    for (let i = 0; i < 1 << log && i < 64; i++) {
      const weight = distribution.order[i];
      const rank = ranks[weight]++;
      const width = (log - 31 + Math.clz32(rank)) & 7;
      // Those that are too large are all as bad.
      rows[i] = width | (Math.min(weight, 15) << 8) | ((((rank << width) - (1 << log)) & 63) << 16);
    }
    let unread = bitsBelowMark(input, used, input.length) - 2 * log;
    if (unread < 8 * used) return -1;
    const first = int(bitsAt(input, unread) & 4095n);
    let row = rows[(first >> log) & ((1 << log) - 1) & 63];
    let other = rows[first & ((1 << log) - 1) & 63];
    let count = 0;
    // No more than 48 bits
    for (; count < 240 && unread - 48 >= 8 * used; count += 8) {
      const bits = bitsAt(input, unread - LOADED);
      let left: i32 = LOADED;
      for (const i of [0, 1, 2, 3, 4, 5, 6, 7] as const) {
        this.add(count + i, (row >> 8) & 15);
        left = (left - (row & 7)) | 0;
        const after = rows[((row >>> 16) + int((bits >> u64(left & 63)) & ((1n << u64(row & 7)) - 1n))) & 63];
        row = other;
        other = after;
      }
      unread = (unread - LOADED + left) | 0;
    }
    while (count < 254) {
      const bits = bitsAt(input, unread - LOADED),
        least = Math.max(8 * used - unread + LOADED, -1);
      let left: i32 = LOADED;
      // So many widths are no more than what is loaded.
      for (const end = Math.min(count + 9, 254); count < end;) {
        this.add(count++, (row >> 8) & 15);
        const width = row & 7;
        left = (left - width) | 0;
        const after = rows[((row >>> 16) + int((bits >> u64(left & 63)) & ((1n << u64(width)) - 1n))) & 63];
        row = other;
        other = after;
        if (left >= least) continue;
        this.add(count, (row >> 8) & 15);
        return count + 1;
      }
      unread -= LOADED - left;
    }
    return -1;
  }

  /** How many bytes it takes, or -1 */
  read(input: Uint8Array): int {
    if (input.length === 0) return -1;
    const header = input[0];
    const used = header < 128 ? header : (header - 126) >> 1;
    if (used >= input.length) return -1;
    for (let weight = 0; weight < 16; weight++) this.ends[weight] = 256 * weight;
    const listed = header < 128 ? widest(d => this.expand(d, input.subarray(1, used + 1))) : header - 127;
    if (listed < 0 || listed > 255) return -1;
    for (let i = 0; header >= 128 && i < listed; i++) this.add(i, (input[1 + (i >> 1)] >> (~i & 1) * 4) & 15);
    let total = 0;
    for (let weight = 1; weight < 16; weight++) total += this.countOf(weight) << (weight - 1);
    const log = 32 - Math.clz32(total);
    const missing = (1 << log) - total;
    if (total <= 0 || log > MOST_LOG || (missing & (missing - 1)) !== 0) return -1;
    this.add(listed, (32 - Math.clz32(missing)) & 15);
    this.log = log;
    return this.countOf(1) === 0 ? -1 : used + 1;
  }
}
