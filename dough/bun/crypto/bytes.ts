"use dough";
import { as64, high, lane, load, load32, load64, low, or, simd128, simd256, splat8, store32, store64, swap32, swap64, u64, xor } from "dough";
import type { Cpu } from "dough";

/** What is read without time or addresses depending on it. */
export type In = Readonly<Secret<Uint8Array>>;
export type Hidden = Secret<Uint8Array>;

export function big32(bytes: Uint8Array, at: int): u32 {
  "use inline";
  return swap32(load32(bytes, at));
}

export function big64(bytes: Uint8Array, at: int): u64 {
  "use inline";
  return swap64(load64(bytes, at));
}

export function putBig32(bytes: Uint8Array, at: int, x: u32): void {
  "use inline";
  store32(bytes, at, swap32(x));
}

export function putBig64(bytes: Uint8Array, at: int, x: u64): void {
  "use inline";
  store64(bytes, at, swap64(x));
}

/** The lengths are public. */
function differingBits(d: Cpu<256, "avx2">, a: In, b: In): Secret<U8<128>> {
  "use noinline";
  let most = splat8(d, 0);
  for (let i = 0; i + 64 <= a.length && i + 64 <= b.length; i += 64)
    most = or(most, or(xor(load(d, a, i), load(d, b, i)), xor(load(d, a, i + 32), load(d, b, i + 32))));
  return or(low(most), high(most));
}

export function isSame(a: In, b: In): Secret<boolean> {
  if (a.length !== b.length) return false;
  const d = simd128(), wide = a.length >= 256 ? simd256() : null;
  let most = wide === null ? splat8(d, 0) : differingBits(wide, a, b), i = wide === null ? 0 : a.length - (a.length % 64);
  for (; i + 32 <= a.length; i += 32) most = or(most, or(xor(load(d, a, i), load(d, b, i)), xor(load(d, a, i + 16), load(d, b, i + 16))));
  let differs = lane(as64(most), 0) | lane(as64(most), 1);
  for (; i < a.length; i++) differs |= u64(a[i] ^ b[i]);
  return differs === 0n;
}

export function isEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** For constants. */
export function fromHex(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length >> 1);
  const digit = (c: u16): i32 => (c & 15) + (c >> 6) * 9;
  for (let i = 0; i < bytes.length; i++) bytes[i] = (digit(text.charCodeAt(2 * i)) << 4) | digit(text.charCodeAt(2 * i + 1));
  return bytes;
}

export function concat<A extends Uint8Array[]>(...parts: A): Uint8Array {
  let length = 0;
  for (const p of parts) length += p.length;
  const all = new Uint8Array(length);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all;
}
