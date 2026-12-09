"use dough";
import { add, and, as8, check, eq, gtSigned, latin1InBlocks, load, makeLatin1, min8, mulAdd8, or, pack16, repeat, shl, shr, shuffle, simd128, splat16, splat8, store, store16, sub, topBits, u8x16, unzip64, widenHigh8, widenLow8, wideFor, xor, willWrite } from "dough";
import type { Cpu } from "dough";

function digit(n: u8): u8 {
  return n + (n > 9 ? 87 : 48);
}

function digitsOf<W extends Width>(d: Cpu<W>, bytes: U16<W>): U8<W> {
  "use inline";
  const digits = repeat(d, u8x16(48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 97, 98, 99, 100, 101, 102));
  return shuffle(digits, as8(and(or(shr(bytes, 4), shl(bytes, 8)), splat16(d, 0x0f0f))));
}

function encodeFrom<W extends Width>(d: Cpu<W>, bytes: Uint8Array, out: Uint8Array, from: usize): usize {
  willWrite(out);
  let i = from;
  for (let o = 2 * from; i + d.bytes <= bytes.length && o + 2 * d.bytes <= out.length; i += d.bytes, o += 2 * d.bytes) {
    store(out, o, digitsOf(d, widenLow8(load(d, bytes, i))));
    store(out, o + d.bytes, digitsOf(d, widenHigh8(load(d, bytes, i))));
  }
  return i;
}

/** `out` is twice as long. */
export function encodeHex(bytes: Uint8Array, out: Uint8Array): void {
  let i = encodeFrom(simd128(), bytes, out, bytes.length >= 64 ? wideFor(bytes.length, d => encodeFrom(d, bytes, out, 0)) : 0);
  if (i < bytes.length && bytes.length >= 16) i = encodeFrom(simd128(), bytes, out, bytes.length - 16);
  for (; i < bytes.length; i++) store16(out, 2 * i, digit(bytes[i] >> 4) | (digit(bytes[i] & 15) << 8));
}

function longText<W extends Width>(d: Cpu<W>, bytes: Uint8Array): string {
  let i = 0;
  const next = (): U8<W> => {
    check(i + d.bytes <= bytes.length);
    const some = load(d, bytes, i);
    i += d.bytes >> 1;
    return digitsOf(d, widenLow8(some));
  };
  return latin1InBlocks(d, bytes.length * 2, d.bytes, () => i + d.bytes <= bytes.length, next, out => encodeHex(bytes.subarray(i), out));
}

export function hexText(bytes: Uint8Array): string {
  return bytes.length < 512 ? makeLatin1(bytes.length * 2, out => encodeHex(bytes, out)) : wideFor(bytes.length, d => longText(d, bytes));
}

/** Each byte after a space */
export function spacedHexText(bytes: Uint8Array): string {
  return makeLatin1(bytes.length * 3, out => {
    for (let i = 0, o = 0; i < bytes.length && o + 3 <= out.length; i++, o += 3) {
      out[o] = 32;
      store16(out, o + 1, digit(bytes[i] >> 4) | (digit(bytes[i] & 15) << 8));
    }
  });
}

function valueOf(c: u8): Int<-1, 15> {
  return c >= 48 && c <= 57 ? c - 48 : (c | 32) >= 97 && (c | 32) <= 102 ? (c | 32) - 87 : -1;
}

function decodeFrom<W extends Width>(d: Cpu<W>, text: Uint8Array, out: Uint8Array, from: usize): usize {
  willWrite(out);
  let o = from;
  for (let i = 2 * from; i + 2 * d.bytes <= text.length && o + d.bytes <= out.length; i += 2 * d.bytes, o += d.bytes) {
    let wrong = splat8(d, 0);
    const pairs = (at: int) => {
      const c = load(d, text, at);
      const number = sub(c, splat8(d, 48)), letter = sub(or(c, splat8(d, 32)), splat8(d, 97));
      wrong = or(wrong, xor(or(eq(min8(number, splat8(d, 9)), number), eq(min8(letter, splat8(d, 5)), letter)), splat8(d, 255)));
      return mulAdd8(add(and(c, splat8(d, 15)), and(gtSigned(c, splat8(d, 57)), splat8(d, 9))), as8(splat16(d, 0x0110)));
    };
    const all = unzip64(pack16(pairs(i), pairs(i + d.bytes)));
    if (topBits(wrong) !== 0n) break;
    store(out, o, all);
  }
  return o;
}

/** Up to the first pair that is none. It returns how many bytes it has written. */
export function decodeHex(text: Uint8Array, out: Uint8Array): int {
  let o = decodeFrom(simd128(), text, out, text.length >= 128 ? wideFor(text.length, d => decodeFrom(d, text, out, 0)) : 0);
  for (; 2 * o + 1 < text.length && o < out.length; o++) {
    const high = valueOf(text[2 * o]), low = valueOf(text[2 * o + 1]);
    if ((high | low) < 0) break;
    out[o] = (high << 4) | low;
  }
  return o;
}
