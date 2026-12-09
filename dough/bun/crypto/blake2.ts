"use dough";
"use on demand";
// RFC 7693.
import { add, as32, as8, at128, check, load, load32, load64, pick32, rotl32s, rotl64, shuffle, store, store64, u32x4, u64, u8x16, wrapU64 } from "dough";
import { early512, simd128, simd256, xor, xor3 } from "dough";
import type { Cpu } from "dough";
import { big32, big64, fromHex } from "./bytes.ts";
import type { Hidden, In } from "./bytes.ts";
import { SQUARE_ROOTS } from "./sha2.ts";

/** A digit for each word. */
const ORDER = fromHex(
  "0123456789abcdefea489fd61c02b753b8c052fdae3671947931dcbe265a40f8905724afe1bc683d2c6a0b834d75fe19c51fed4a0763928bdb7ec13950f4862a6fe9b308c2d714a5a2847615fb9e3cd0" +
  "0123456789abcdefea489fd61c02b753",
);

/** `counted` is how many bytes there have been with this block. */
export function blake2bBlock(state: Hidden, block: In, counted: int, isLast: boolean): void {
  check(state.length >= 64 && block.length >= 128 && ORDER.length >= 96 && SQUARE_ROOTS.length >= 64);
  const mix = (a: u64, b: u64, c: u64, d: u64, pair: u8): [u64, u64, u64, u64] => {
    "use inline";
    for (const isFirst of [true, false] as const) {
      a = wrapU64(a + b + load64(block, (isFirst ? pair >> 4 : pair & 15) * 8));
      d = rotl64(d ^ a, isFirst ? 32 : 48);
      c = wrapU64(c + d);
      b = rotl64(b ^ c, isFirst ? 40 : 1);
    }
    return [a, b, c, d];
  };
  const kept = (i: Int<0, 7>): u64 => load64(state, i * 8), root = (i: Int<0, 7>): Secret<u64> => big64(SQUARE_ROOTS, i * 8);
  let a = kept(0), b = kept(1), c = kept(2), d = kept(3), e = kept(4), f = kept(5), g = kept(6), h = kept(7);
  let i = root(0), j = root(1), k = root(2), l = root(3), m = root(4), n = root(5), o = root(6), p = root(7);
  m ^= u64(counted);
  if (isLast) o ^= 0xffffffffffffffffn;
  for (let at = 0; at < 96; at += 8) {
    [a, e, i, m] = mix(a, e, i, m, ORDER[at]);
    [b, f, j, n] = mix(b, f, j, n, ORDER[at + 1]);
    [c, g, k, o] = mix(c, g, k, o, ORDER[at + 2]);
    [d, h, l, p] = mix(d, h, l, p, ORDER[at + 3]);
    [a, f, k, p] = mix(a, f, k, p, ORDER[at + 4]);
    [b, g, l, m] = mix(b, g, l, m, ORDER[at + 5]);
    [c, h, i, n] = mix(c, h, i, n, ORDER[at + 6]);
    [d, e, j, o] = mix(d, e, j, o, ORDER[at + 7]);
  }
  let at = -8;
  for (const x of [a ^ i, b ^ j, c ^ k, d ^ l, e ^ m, f ^ n, g ^ o, h ^ p] as const) store64(state, (at += 8), load64(state, at) ^ x);
}

function inRows(cpu: Cpu<128>, state: Hidden, block: In, counted: int, isLast: boolean): void {
  check(state.length >= 32 && block.length >= 64 && ORDER.length >= 96 && SQUARE_ROOTS.length >= 64);
  const root = (i: Int<0, 7>): u32 => big32(SQUARE_ROOTS, i * 8);
  const by16 = u8x16(2, 3, 0, 1, 6, 7, 4, 5, 10, 11, 8, 9, 14, 15, 12, 13), by8 = u8x16(1, 2, 3, 0, 5, 6, 7, 4, 9, 10, 11, 8, 13, 14, 15, 12);
  let a = as32(load(cpu, state, 0)), b = as32(load(cpu, state, 16)), c: Secret<u32x4> = u32x4(root(0), root(1), root(2), root(3));
  let d: Secret<u32x4> = xor(u32x4(root(4), root(5), root(6), root(7)), u32x4(counted >>> 0, Math.floor(counted / 2 ** 32) >>> 0, isLast ? 0xffffffff : 0, 0));
  const mix = (at: Int<0, 76>): void => {
    for (const isFirst of [true, false] as const) {
      const word = (i: Int<0, 3>): u32 => load32(block, (isFirst ? ORDER[at + i] >> 4 : ORDER[at + i] & 15) * 4);
      a = add(add(a, u32x4(word(0), word(1), word(2), word(3))), b);
      d = as32(shuffle(as8(xor(d, a)), isFirst ? by16 : by8));
      c = add(c, d);
      b = rotl32s(xor(b, c), isFirst ? 20 : 25);
    }
  };
  for (let at = 0; at < 80; at += 8) {
    mix(at);
    [b, c, d] = [pick32(b, 1, 2, 3, 0), pick32(c, 2, 3, 0, 1), pick32(d, 3, 0, 1, 2)];
    mix(at + 4);
    [b, c, d] = [pick32(b, 3, 0, 1, 2), pick32(c, 2, 3, 0, 1), pick32(d, 1, 2, 3, 0)];
  }
  store(state, 0, xor3(as32(load(cpu, state, 0)), a, c));
  store(state, 16, xor3(as32(load(cpu, state, 16)), b, d));
}

export function blake2sBlock(state: Hidden, block: In, counted: int, isLast: boolean): void {
  const most = early512(), more = simd256();
  if (most !== null) inRows(at128(most), state, block, counted, isLast);
  else if (more !== null) inRows(at128(more), state, block, counted, isLast);
  else inRows(simd128(), state, block, counted, isLast);
}
