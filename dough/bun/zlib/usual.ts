"use dough";
"use on demand";
// Where nearly all codewords are as long as each other, lanes do not get in step. From InflateGuess in highway_inflate.cpp
import { addSaturated, and, as16, as8, ctz64, gtSigned, join, load, load32, mul, or, pack16, repeat, requires } from "dough";
import { shl, shr, shuffle, simd128, splat8, store, sub, topBits, u8x16, willWrite, xor } from "dough";
import type { Cpu } from "dough";
import { SINGLES, USUAL } from "./tables.ts";

/** What a turn reads and writes at most */
export const TURN = 48;

/** For each bit that 8 codewords may start at: which two bytes each is in, and what moves it to their top */
const places: PerThread<Inline<Uint8Array, 256>> = new Uint8Array(256);
let placesAreFor: PerThread<u8> = 0;

function findPlaces(length: Int<1, 8>): void {
  placesAreFor = length;
  for (let bit = 0; bit < 8; bit++) {
    for (let i = 0; i < 8; i++) {
      const start = bit + i * length, factor = (1 << (16 - length)) >> (start & 7);
      const at = 32 * bit + 2 * i;
      [places[at], places[at + 1], places[at + 16], places[at + 17]] = [start >> 3, (start >> 3) + 1, factor & 255, factor >> 8];
    }
  }
}

export class Guess implements Value {
  bit: int = 0;
  written: usize = 0;

  /** Up to what is no literal, or has a long codeword */
  literals(d: Cpu<256, "avx2">, usual: u32, input: Uint8Array, out: Uint8Array, last: int): void {
    "use noinline";
    requires(last + TURN <= out.length);
    const length = Math.min(Math.max(usual & 15, 1), 8);
    if (placesAreFor !== length) findPlaces(length);
    const e = simd128(), mask = splat8(d, (1 << length) - 1), nibble = splat8(d, 15);
    const reversed = repeat(d, u8x16(0, 8, 4, 12, 2, 10, 6, 14, 1, 9, 5, 13, 3, 11, 7, 15));
    const low = and(reversed, mask), high = and(as8(shl(as16(reversed), 4)), mask);
    const first = splat8(d, ((usual >> 8) & 255) ^ 0x80), greatest = splat8(d, ((usual >> 16) & 255) ^ 0x80), parts = (usual >> 16) & 0xf0;
    let { bit } = this;
    let at: int = this.written;
    willWrite(out);
    while (at <= last && bit >= 0 && (bit >> 3) + TURN <= input.length) {
      const byte = bit >> 3;
      const bytes = repeat(d, load(e, places, 32 * (bit & 7))), factors = as16(repeat(d, load(e, places, 32 * (bit & 7) + 16)));
      const eight = (from: int): U16<256> =>
        shr(mul(as16(shuffle(join(d, load(e, input, from), load(e, input, from + 2 * length)), bytes)), factors), 8);
      const codes = pack16(eight(byte), eight(byte + length));
      const index = sub(or(shuffle(high, and(codes, nibble)), shuffle(low, and(as8(shr(as16(codes), 4)), nibble))), first);
      const count = ctz64(topBits(gtSigned(index, greatest)) | (1n << 32n)) & 63;
      bit += count * length;
      const single = (bit >> 3) + 4 <= input.length ? SINGLES[(load32(input, bit >> 3) >>> (bit & 7)) & 1023] : 0;
      let found = splat8(d, 0), left = xor(index, splat8(d, 0x80));
      for (let part = 0; part <= parts; part += 16, left = sub(left, splat8(d, 16)))
        found = or(found, shuffle(repeat(d, load(e, USUAL, part)), addSaturated(left, splat8(d, 0x70))));
      store(out, at, found);
      at += Math.min(count, 32);
      if (single === 0) break;
      out[at++] = single >> 8;
      bit += single & 15;
    }
    this.bit = bit;
    this.written = at;
  }
}
