"use dough";
"use on demand";
// How long the codewords of a prefix code are
import {
  add,
  and,
  andNot,
  as32,
  as8,
  ctz64,
  eq,
  floatBits,
  gtSigned,
  lane,
  load,
  load32,
  max32,
  min32,
  mul,
  or,
  pick32,
  popcount64,
  repeat,
} from "dough";
import { equalBits, shl, shr, shuffle, splat32, splat8, store, store32, sub, topBits32, u8x16 } from "dough";
import type { Cpu } from "dough";
import { lowBits, squeeze32, squeeze8 } from "../simd/squeeze.ts";

export const MOST_SYMBOLS = 704;
type Words = Inline<Uint8Array, 3072>;

const NUMBERS: Inline<Uint32Array, 16> = new Uint32Array(16);
for (let i = 0; i < 16; i++) NUMBERS[i] = i;
const ideal: Words = new Uint8Array(3072);
const more: Words = new Uint8Array(3072);
const narrow: Inline<Uint8Array, 1088> = new Uint8Array(1088);

export function total<W extends Width>(d: Cpu<W>, v: U32<W>): u32 {
  "use inline";
  const twos = add(v, pick32(v, 2, 3, 0, 1));
  const fours = add(twos, pick32(twos, 1, 0, 3, 2));
  return (lane(fours, 0) + (d.bytes > 16 ? lane(fours, 4) : 0) + (d.bytes > 32 ? lane(fours, 8) + lane(fours, 12) : 0)) >>> 0;
}

/** In 256ths. The bits of a float are nearly it. */
export function logarithms<W extends Width>(d: Cpu<W>, v: U32<W>): U32<W> {
  "use inline";
  const missing = repeat(d, u8x16(3, 9, 14, 17, 20, 21, 22, 22, 21, 20, 18, 16, 13, 10, 6, 2));
  const bits = shr(floatBits(v), 15);
  const top = or(and(shr(bits, 4), splat32(d, 15)), splat32(d, 0x80808000));
  return add(sub(bits, splat32(d, 127 << 8)), as32(shuffle(missing, as8(top))));
}

/** Of all codewords, in what one of 14 bits takes up */
function share<W extends Width>(d: Cpu<W>, lengths: U32<W>): U32<W> {
  "use inline";
  const low = shuffle(repeat(d, u8x16(0, 0, 0, 0, 0, 0, 0, 128, 64, 32, 16, 8, 4, 2, 1, 0)), as8(lengths));
  return as32(or(low, shuffle(repeat(d, u8x16(0, 32, 16, 8, 4, 2, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0)), as8(shl(lengths, 8)))));
}

export class Code {
  used: Int<0, 704> = 0;
  /** Of the symbols that are used, with 32 bits each */
  readonly symbols: Words = new Uint8Array(3072);
  readonly lengths: Words = new Uint8Array(3072);
  readonly counts: Words = new Uint8Array(3072);

  symbol(i: Int<0, 704>): u32 {
    "use inline";
    return load32(this.symbols, 4 * i);
  }

  length(i: Int<0, 704>): Int<0, 15> {
    "use inline";
    return this.lengths[4 * i] & 15;
  }

  /** `frequencies` are less than 2 ** 24 in all, and zeros fill their last vector. */
  list<W extends Width>(d: Cpu<W>, frequencies: Uint32Array): void {
    let used = 0;
    let numbers = load(d, NUMBERS, 0);
    for (let i = 0; i + (d.bytes >> 2) <= frequencies.length && used <= MOST_SYMBOLS; i += d.bytes >> 2) {
      const some = load(d, frequencies, i);
      const bits = topBits32(eq(some, splat32(d, 0))) ^ (d.bytes === 64 ? 0xffffn : d.bytes === 32 ? 0xffn : 0xfn);
      if (bits !== 0n) {
        squeeze32(d, numbers, bits, this.symbols, 4 * used);
        squeeze32(d, some, bits, this.counts, 4 * used);
        used += popcount64(bits) & 31;
      }
      numbers = add(numbers, splat32(d, d.bytes >> 2));
    }
    this.used = Math.min(used, MOST_SYMBOLS);
  }

  /** RFC 1951 3.2.2 */
  number<W extends Width>(d: Cpu<W>, use: (symbol: u32, length: Int<0, 15>, word: u16) => void): void {
    "use inline";
    let at = 0;
    for (let i = 0; i < 4 * this.used; i += d.bytes)
      at = squeeze8(d, load(d, this.lengths, i), 0x1111111111111111n & lowBits(d.bytes), narrow, at & 1023);
    store(narrow, at & 1023, splat8(d, 0));
    for (let length = 1, word = 0, left: int = this.used; left > 0 && length < 16; length++, word = (word << 1) & 0xffff) {
      for (let i = 0; i < this.used; i += d.bytes) {
        let same = equalBits(load(d, narrow, i), splat8(d, length));
        left -= popcount64(same);
        for (; same !== 0n; same &= same - 1n) use(this.symbol(Math.min(i + ctz64(same), MOST_SYMBOLS)), length, word++ & 0xffff);
      }
    }
  }

  /** With 0 or 1 if they are not among those used, for a code has two. */
  atLeastTwo(): void {
    if (this.used >= 2) return;
    const only = this.used === 0 ? 1 : this.symbol(0);
    const count = this.used === 0 ? 0 : load32(this.counts, 0);
    store32(this.symbols, 0, 0);
    store32(this.symbols, 4, Math.max(only, 1));
    store32(this.counts, 0, only === 0 ? count : 0);
    store32(this.counts, 4, only === 0 ? 0 : count);
    this.used = 2;
  }

  /**
   * Rounds the ideal lengths at the lowest fraction that makes a code, then shortens those next in line until it is complete.
   * There are at least two symbols. It says how many bits they take.
   */
  choose<W extends Width>(d: Cpu<W>, longest: Int<5, 14>): int {
    const all = (x: u32): U32<W> => splat32(d, x);
    const end = 4 * this.used;
    const lengths = this.lengths;
    store(this.counts, end, all(0));
    if (this.used <= 2) {
      store(lengths, 0, all(0));
      lengths[0] = lengths[4] = 1;
      return load32(this.counts, 0) + load32(this.counts, 4);
    }
    let sum = all(0);
    for (let i = 0; i < end; i += d.bytes) sum = add(sum, as32(load(d, this.counts, i)));
    const whole = add(logarithms(d, all(total(d, sum))), all(4));
    const within = (v: U32<W>): U32<W> => min32(max32(v, all(1)), all(longest));
    const rounded = (at: Int<0, 2816>, added: int): U32<W> => shr(add(as32(load(d, ideal, at)), all(added >>> 0)), 8);
    let least = all(0);
    for (let i = 0; i < end; i += d.bytes) {
      const bits = sub(whole, logarithms(d, as32(load(d, this.counts, i))));
      const up = share(d, within(add(shr(bits, 8), all(1))));
      store(ideal, i, bits);
      store(more, i, sub(share(d, within(shr(bits, 8))), up));
      least = add(least, up);
    }
    // The lanes behind the last symbol get the longest codewords.
    const room = (1 << 14) + ((((0 - end) & (d.bytes - 1)) >> 2) << (14 - longest));
    let left = room - total(d, least);
    let below = 0;
    for (const stride of [64, 16] as const) {
      let sums: [U32<W>, U32<W>, U32<W>] = [all(0), all(0), all(0)];
      for (let i = 0; i < end; i += d.bytes) {
        const fractions = and(as32(load(d, ideal, i)), all(255));
        const added = as32(load(d, more, i));
        const from = below;
        sums = sums.map((s, k) => add(s, and(gtSigned(all((from + (k + 1) * stride) >>> 0), fractions), added))) as [
          U32<W>,
          U32<W>,
          U32<W>,
        ];
      }
      for (const k of [0, 1, 2] as const) below += total(d, sums[k]) <= left ? stride : 0;
    }
    let added = 256 - 16 - below;
    do {
      added += 16;
      sum = all(0);
      for (let i = 0; i < end; i += d.bytes) {
        const some = within(rounded(i, added));
        store(lengths, i, some);
        sum = add(sum, share(d, some));
      }
      left = room - total(d, sum);
    } while (left < 0);
    for (let less = 32; left > 0; less = Math.min(4 * less, 1 << 14)) {
      for (let i = 0; i < end && left > 0; i += d.bytes) {
        const some = as32(load(d, lengths, i));
        const shorter = sub(add(as32(load(d, ideal, i)), all(added >>> 0)), all(less >>> 0));
        let next = topBits32(
          andNot(and(gtSigned(shl(some, 8), shorter), gtSigned(some, all(1))), gtSigned(share(d, some), all(left >>> 0))),
        );
        for (; next !== 0n && left > 0; next &= next - 1n) {
          const at = i + 4 * (ctz64(next) & 15);
          const taken = at < end ? 1 << (14 - (lengths[at] & 15)) : 1 << 15;
          lengths[at] -= taken <= left ? 1 : 0;
          left -= taken <= left ? taken : 0;
        }
      }
    }
    store(lengths, end, all(0));
    sum = all(0);
    for (let i = 0; i < end; i += d.bytes) sum = add(sum, mul(as32(load(d, lengths, i)), as32(load(d, this.counts, i))));
    return total(d, sum);
  }
}
