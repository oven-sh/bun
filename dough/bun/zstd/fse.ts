"use dough";
// Finite State Entropy: how tables are described, and in which order they have the symbols
import { int, load64, popcount64, simd128, splat8, store, u64, wrapU64 } from "dough";
import type { Cpu } from "dough";

/** At least 57 bits from the bit `at` on, which is an `i32`, with zeros for what is not there */
export function bitsAt(input: Uint8Array, at: int): u64 {
  "use inline";
  const byte = at >> 3;
  return byte >= 0 && byte + 8 <= input.length ? load64(input, byte) >> u64(at & 7) : bitsAtAnEnd(input, at);
}

function bitsAtAnEnd(input: Uint8Array, at: int): u64 {
  "use noinline";
  const byte = at >> 3;
  const last = input.length - 8;
  if (last >= 0 && byte > last) return byte < input.length ? load64(input, last) >> u64((at - 8 * last) & 63) : 0n;
  if (last >= 0 && byte < 0) return byte > -8 ? wrapU64(load64(input, 0) << u64((0 - 8 * byte) & 63)) >> u64(at & 7) : 0n;
  let bits = 0n;
  for (let i = Math.max(byte, 0); i < byte + 8 && i < input.length; i++) bits |= wrapU64(u64(input[i]) << u64(((i - byte) & 7) << 3));
  return bits >> u64(at & 7);
}

/** How many bits are below the highest that is set in the last byte, or -1 if there is none from `start` on */
export function bitsBelowMark(input: Uint8Array, start: int, end: int): int {
  if (end <= start || end > input.length || end < 1 || input[end - 1] === 0) return -1;
  return 8 * end - 8 + 31 - Math.clz32(input[end - 1]);
}

export class Distribution {
  log: Int<0, 15> = 0;
  /** One more than the last that is used */
  symbols: Int<0, 256> = 0;
  /** They add up to `1 << log`. -1 is less than 1, and counts as 1. */
  readonly counts: Inline<Int16Array, 256> = new Int16Array(256);
  /** By state */
  readonly order: Inline<Uint8Array, 512> = new Uint8Array(512);
  readonly sorted: Inline<Uint8Array, 544> = new Uint8Array(544);
  private readonly skips: Inline<Uint16Array, 256> = new Uint16Array(256);
  private readonly skipped: Inline<BigUint64Array, 8> = new BigUint64Array(8);

  /** How many bytes it takes, or -1 */
  read<W extends Width>(d: Cpu<W>, input: Uint8Array, mostLog: int, mostSymbol: u8): int {
    this.counts.fill(0, 0, mostSymbol + 1);
    const log = int(bitsAt(input, 0) & 15n) + 5;
    if (log > mostLog || log > 15) return -1;
    let at: i32 = 4;
    let symbol = 0;
    for (let remaining: i32 = (1 << log) + 1; remaining > 1;) {
      if (symbol > mostSymbol) return -1;
      const bits = int(bitsAt(input, at) & 0xffffffffn);
      const width = 32 - Math.clz32(remaining);
      const all = ((1 << width) - 1) & 0xffff;
      const unused = (all - remaining) & 0xffff;
      const short = bits & (all >> 1);
      const isShort = short < unused;
      const long = bits & all;
      const count = (isShort ? short : long > all >> 1 ? long - unused : long) - 1;
      at = (at + (isShort ? width - 1 : width)) | 0;
      this.counts[symbol++] = count;
      remaining = (remaining - Math.abs(count)) | 0;
      if (count !== 0) continue;
      for (let zeros = 3; zeros === 3 && symbol <= mostSymbol; at = (at + 2) | 0) symbol += zeros = int(bitsAt(input, at) & 3n);
    }
    this.log = log;
    this.symbols = symbol;
    return at + 7 > 8 * input.length + 7 ? -1 : (at + 7) >> 3;
  }

  private lay(): void {
    const d = simd128();
    for (let symbol = 0, start = 0; symbol < this.symbols; symbol++) {
      const end = Math.min(start + Math.max(this.counts[symbol], 0) + this.skips[symbol], 512);
      for (let at = start; at === start || at < end; at += 16) store(this.sorted, at, splat8(d, symbol));
      start = end;
    }
  }

  /** For a `log` of at most 9. State `i` has what is in `sorted` at `i` times the result, modulo the size of the table. */
  arrange(): Int<0, 511> {
    const { counts, skipped, skips, sorted } = this;
    const last = ((1 << this.log) - 1) & 511, step = ((last + 1) >> 1) + ((last + 1) >> 3) + 3;
    const nearly = Math.imul(step, 2 - Math.imul(step, step)), stride = Math.imul(nearly, 2 - Math.imul(step, nearly)) & 511;
    let rare = 0;
    for (let symbol = 0; symbol < this.symbols; symbol++) rare += counts[symbol] < 0 ? 1 : 0;
    this.lay();
    if (rare === 0) return stride;
    // These get the last states, which the others skip.
    const place = (i: int): Int<0, 511> => Math.imul(~i, stride) & last;
    skipped.fill(0n);
    for (let i = 0; i < rare; i++) skipped[place(i) >> 6] |= 1n << u64(place(i) & 63);
    for (let i = 0; i < rare; i++) {
      let before = popcount64(skipped[place(i) >> 6] & ((1n << u64(place(i) & 63)) - 1n));
      for (let word = 0; word < place(i) >> 6; word++) before += popcount64(skipped[word]);
      skips[sorted[(place(i) - before) & 511]]++;
    }
    this.lay();
    skips.fill(0);
    for (let symbol = 0, i = 0; symbol < this.symbols; symbol++) if (counts[symbol] < 0) sorted[place(i++)] = symbol;
    return stride;
  }

  spread(): void {
    const stride = this.arrange(), last = ((1 << this.log) - 1) & 511;
    for (let i = 0, at = 0; i <= last; i++, at = (at + stride) & last) this.order[i] = this.sorted[at];
  }
}
