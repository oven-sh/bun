"use dough";
// What a scanner wants to know of all bytes of a text, a bit for each
import { and, andNot, as16, as8, eq, gtSigned, load, min8, or, repeat, shr, shuffle, splat8, store64, sub, topBits } from "dough";
import { u64, u8x16, widest, wrapU64 } from "dough";
import type { Cpu } from "dough";

type Bytes = Uint8Array;

function within<W extends Width>(d: Cpu<W>, v: U8<W>, least: u8, more: u8): U8<W> {
  "use inline";
  const above = sub(v, splat8(d, least));
  return eq(min8(above, splat8(d, more)), above);
}

function is<W extends Width>(d: Cpu<W>, v: U8<W>, a: u8, b: u8): U8<W> {
  "use inline";
  return or(eq(v, splat8(d, a)), eq(v, splat8(d, b)));
}

/** A byte has the bits that both of its halves have. Those of blanks are 1 and 2. */
function mark<W extends Width>(d: Cpu<W>, text: Bytes, from: int, names: Bytes, blanks: Bytes, stops: Bytes, at: int): void {
  "use inline";
  let name: u64 = 0n, neither: u64 = 0n, plain: u64 = 0n;
  for (let i = 0; i < 64; i += d.bytes) {
    const v = load(d, text, from + i);
    const upper = and(as8(shr(as16(v), 4)), splat8(d, 15)), lower = and(v, splat8(d, 15));
    const kind = and(
      shuffle(repeat(d, u8x16(1, 0, 6, 8, 16, 96, 16, 32, 0, 0, 0, 0, 0, 0, 0, 0)), upper),
      shuffle(repeat(d, u8x16(42, 56, 56, 56, 60, 56, 56, 56, 56, 57, 48, 16, 16, 16, 16, 80)), lower),
    );
    const stop = and(
      shuffle(repeat(d, u8x16(1, 1, 2, 0, 0, 4, 8, 0, 1, 1, 1, 1, 1, 1, 1, 1)), upper),
      shuffle(repeat(d, u8x16(9, 1, 3, 1, 3, 1, 1, 3, 1, 1, 1, 1, 5, 1, 1, 1)), lower),
    );
    name |= wrapU64(topBits(gtSigned(kind, splat8(d, 3))) << u64(i));
    neither |= wrapU64(topBits(eq(kind, splat8(d, 0))) << u64(i));
    plain |= wrapU64(topBits(eq(stop, splat8(d, 0))) << u64(i));
  }
  store64(names, at, wrapU64(~name));
  store64(blanks, at, name | neither);
  store64(stops, at, wrapU64(~plain));
}

function padded(text: Uint8Array, from: int, filling: u8): Uint8Array {
  const rest = new Uint8Array(64);
  rest.fill(filling);
  rest.set(text.subarray(from));
  return rest;
}

/** Three planes of `size` bytes, with ones after the end of the text: what ends a name, what ends blanks, and what is not just a part of a string */
export function markAll(text: Uint8Array, planes: Uint8Array, size: int): void {
  for (let end = size; end <= 3 * size; end += size) planes.fill(255, Math.max(end - 16, end - size), end);
  widest(d => {
    const names = planes.subarray(0, size), blanks = planes.subarray(size, 2 * size), stops = planes.subarray(2 * size);
    let i = 0, at = 0;
    for (; i + 64 <= text.length; i += 64, at += 8) mark(d, text, i, names, blanks, stops, at);
    mark(d, padded(text, i, 0), 0, names, blanks, stops, at);
  });
}

/** Whether all 64 bytes are printable ASCII other than a backslash, or a tab or a line break */
function isPlain(text: Uint8Array, from: int): boolean {
  return widest(d => {
    let all = splat8(d, 255);
    for (let i = 0; i < 64; i += d.bytes) {
      const v = load(d, text, from + i);
      all = and(all, or(andNot(within(d, v, 32, 94), eq(v, splat8(d, 92))), or(is(d, v, 9, 10), eq(v, splat8(d, 13)))));
    }
    return topBits(all) === topBits(splat8(d, 255));
  });
}

/** For the 64 blocks of 64 bytes from `from` on */
export function oddBlocksFrom(text: Uint8Array, from: int): u64 {
  let bits: u64 = 0n;
  for (let i = 0, at = from; i < 64 && at < text.length; i++, at += 64) {
    if (!(at + 64 <= text.length ? isPlain(text, at) : isPlain(padded(text, at, 32), 0))) bits |= wrapU64(1n << u64(i));
  }
  return bits;
}

function bitsOf(text: Uint8Array, from: int, byte: u8): u64 {
  return widest(d => {
    let bits: u64 = 0n;
    for (let i = 0; i < 64; i += d.bytes) bits |= wrapU64(topBits(eq(load(d, text, from + i), splat8(d, byte))) << u64(i));
    return bits;
  });
}

/** Which of the 64 bytes from `from` on are `byte` */
export function byteBitsFrom(text: Uint8Array, from: int, byte: u8): u64 {
  return from + 64 <= text.length ? bitsOf(text, from, byte) : bitsOf(padded(text, from, byte ^ 1), 0, byte);
}
