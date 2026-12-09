"use dough";
// What literals are likely to take, by the bytes in front of them
import { add, and, as32, check, load, max32, min32, mul, shl, shr, splat32, store, store32, sub } from "dough";
import type { Cpu } from "dough";
import { logarithms, total } from "../lz/lengths.ts";
import type { Place } from "../lz/packer.ts";
import { LAST, LITERALS, ROOM, SECOND_LAST } from "../lz/picking.ts";
import { OF_LITERAL, TAG_BITS, TARIFF } from "../lz/tariff.ts";

/** How many literals in a context it takes to count as much as what is known of all, and how many bits there are behind the point */
const WEIGHT = 60;
const FRACTION = 9;
const MOST = 4096;
const priors: Inline<Uint32Array, 256> = new Uint32Array(256);
/** In 16ths, in the highest byte */
const logs: Inline<Uint32Array, 64> = new Uint32Array(64);

export class LiteralPrices {
  private counts = new Uint16Array(0);
  private readonly totals: Inline<Uint32Array, 64> = new Uint32Array(64);
  /** What a byte adds to the contexts of the next two, in the upper bytes of the halves */
  private readonly parts: Inline<Uint32Array, 256> = new Uint32Array(256);

  /** `tables` are those of the mode. */
  reset(tables: Uint8Array): void {
    check(tables.length >= 512);
    for (let i = 0; i < 256; i++) this.parts[i] = ((tables[i] << 8) | (tables[256 + i] << 24)) >>> 0;
    this.forget();
  }

  forget(): void {
    if (this.counts.length === 0) this.counts = new Uint16Array(16384);
    for (let i = 0; i < 64; i++) if (this.totals[i] > 0) this.counts.fill(0, 256 * i, 256 * i + 256);
    this.totals.fill(0);
  }

  learn(work: Uint8Array, from: Int<0, 131072>, to: Int<0, 131072>): void {
    const { counts, parts, totals } = this;
    check(work.length >= ROOM && counts.length >= 16384);
    for (let i = from; i < to; i++) {
      const context = (parts[work[LAST + i]] | (parts[work[SECOND_LAST + i]] >>> 16)) & 0x3f00;
      counts[context | work[LITERALS + i]] = (counts[context | work[LITERALS + i]] + 1) & 0xffff;
      totals[context >> 8]++;
    }
  }

  /** `any` has eight times how often each has occurred lately. */
  update<W extends Width>(d: Cpu<W>, any: Uint32Array): void {
    const { counts, totals } = this;
    check(any.length >= 256 && counts.length >= 16384);
    const all = (x: int): U32<W> => splat32(d, x >>> 0);
    for (let context = 0; context < 64; context++) {
      if (totals[context] <= MOST) continue;
      totals[context] = 0;
      for (let i = 256 * context; i < 256 * context + 256; i++) totals[context] += counts[i] >>= 1;
    }
    let sum = all(0);
    for (let i = 0; i < 256; i += d.bytes >> 2) sum = add(sum, load(d, any, i));
    const times = total(d, sum);
    const scale = Math.trunc((WEIGHT * 2 ** (FRACTION + 16)) / (times + 256));
    for (let i = 0; i < 256; i += d.bytes >> 2) store(priors, i, max32(shr(mul(add(load(d, any, i), all(1)), all(scale)), 16), all(1)));
    const bias = Math.trunc(2400 / (480 + times)) - 3;
    for (let i = 0; i < 64; i += d.bytes >> 2)
      store(logs, i, shl(add(shr(add(logarithms(d, add(load(d, totals, i), all(WEIGHT))), all(8)), 4), all(bias)), 24));
  }

  put<W extends Width>(d: Cpu<W>, room: Uint8Array, bytes: Uint8Array, from: Place, to: Place): void {
    const { counts, parts } = this;
    check(room.length >= TARIFF && to <= bytes.length && from >= 2 && from <= to && counts.length >= 16384);
    const all = (x: int): U32<W> => splat32(d, x >>> 0);
    let contexts = (parts[bytes[from - 2]] >>> 16) | parts[bytes[from - 1]];
    for (let at = from; at < to; at++) {
      const byte = bytes[at],
        context = contexts & 0x3f00;
      store32(room, OF_LITERAL + 4 * at, ((counts[context | byte] << FRACTION) + priors[byte] + logs[context >> 8]) >>> 0);
      contexts = (contexts >>> 16) | parts[byte];
    }
    for (let at = from; at < to; at += d.bytes >> 2) {
      const both = as32(load(d, room, OF_LITERAL + 4 * at));
      const whole = add(shl(shr(both, 24), 4), all(256 * FRACTION + 8 + 256));
      const price = sub(whole, logarithms(d, and(both, all(0xffffff))));
      store(room, OF_LITERAL + 4 * at, shl(shr(sub(min32(max32(price, all(256 + 64)), all(256 + 2560)), all(256)), 4), TAG_BITS));
    }
  }
}
