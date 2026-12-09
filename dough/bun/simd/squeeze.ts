"use dough";
// Stores the lanes for which a bit is set, one after the other, and says where they end. What comes after them, up to the size of the vector, is scribbled on.
import { add, as64, as8, at128, block, check, compress, int, lane, load, load64, popcount64, shuffle, simd512, store, store64, storePart, u64, u64x2, withAvx512, wrapU64 } from "dough";
import type { Cpu } from "dough";

/**
 * For each 8 bits, where the bytes come from: if a bit stands for two bytes, if two stand for the first and the third of four, of which the last is wanted,
 * if one stands for the second of two, of which the first is wanted, and if one stands for a byte.
 */
const enum At {
  Pairs = 0,
  Quads = 4096,
  Seconds = 8192,
  Bytes = 12288,
  End = 14336,
}
const PLACES = new Uint8Array(At.End);
for (let bits = 0; bits < 256 && simd512() === null; bits++) {
  for (let i = 0, n = 0, q = At.Quads + bits * 16, s = At.Seconds + bits * 16; i < 8; i++) {
    PLACES[s++] = i * 2;
    if (((bits >> i) & 1) !== 0) PLACES[q++] = (i >> 1) * 4 + 2 * (i & 1);
    if ((i & 1) !== 0) PLACES[q++] = i * 2 + 1;
    if (((bits >> i) & 1) === 0) continue;
    PLACES[s++] = i * 2 + 1;
    PLACES[At.Bytes + bits * 8 + n] = i;
    PLACES[At.Pairs + bits * 16 + n * 2] = i * 2;
    PLACES[At.Pairs + bits * 16 + n++ * 2 + 1] = i * 2 + 1;
  }
}

/** For a loop to hold on to, and pass as the last argument */
export function placesToSqueeze(): View<Uint8Array> {
  "use inline";
  const all = PLACES.subarray(0);
  check(all.length >= At.End);
  return all;
}

/** Sixteen times byte `i` */
function rowFor(bits: u64, i: Int<0, 7>): Int<0, 4080> {
  "use inline";
  return int((i === 0 ? wrapU64(bits << 4n) : bits >> u64(i * 8 - 4)) & 0xff0n);
}

export function lowBits(count: int): u64 {
  "use inline";
  return count >= 64 ? 0xffffffffffffffffn : wrapU64((1n << u64(count & 63)) - 1n);
}

export function squeeze8<W extends Width>(d: Cpu<W>, v: U8<W>, bits: u64, out: Uint8Array, at: int, table: Uint8Array = PLACES): int {
  "use inline";
  const most = withAvx512(d);
  if (most !== null) {
    store(out, at, compress(most, v, bits));
    return at + popcount64(bits);
  }
  let o = at;
  for (const i of [0, 1, 2, 3] as const) {
    if (i * 16 >= d.bytes) break;
    const lower = (bits >> u64(i * 16)) & 255n, upper = (bits >> u64(i * 16 + 8)) & 255n;
    const places = add(as8(u64x2(load64(table, At.Bytes + int(lower) * 8), load64(table, At.Bytes + int(upper) * 8))), as8(u64x2(0n, 0x0808080808080808n)));
    const both = as64(shuffle(block(v, i), places));
    store64(out, o, lane(both, 0));
    o += popcount64(lower);
    store64(out, o, lane(both, 1));
    o += popcount64(upper);
  }
  return o;
}

export function squeeze16<W extends Width>(d: Cpu<W>, v: U16<W>, bits: u64, out: Uint8Array, at: int, table: Uint8Array = PLACES): int {
  "use inline";
  const most = withAvx512(d);
  if (most !== null) {
    store(out, at, compress(most, v, bits));
    return at + 2 * popcount64(bits);
  }
  let o = at;
  for (const i of [0, 1, 2, 3] as const) {
    if (i * 16 >= d.bytes) break;
    const row = rowFor(bits, i);
    store(out, o, shuffle(block(as8(v), i), load(at128(d), table, At.Pairs + row)));
    o += 2 * popcount64(u64(row));
  }
  return o;
}

/** By the table, at the start of `to`. Of each four bytes the last is wanted, and two bits stand for the first and the third. Blocks of `a` and `b` take turns. */
export function squeezeInTurn<W extends Width>(d: Cpu<W>, a: U8<W>, b: U8<W>, bits: u64, to: Uint8Array, table: Uint8Array): Int<0, 120> {
  "use inline";
  for (const i of [0, 1, 2, 3] as const) {
    if (i * 16 >= d.bytes) break;
    const first = rowFor(bits, 2 * i);
    store(to, 8 * i + popcount64(bits & lowBits(16 * i)), shuffle(block(a, i), load(at128(d), table, At.Quads + first)));
    store(to, 8 * i + 4 + popcount64(i === 0 ? u64(first) : bits & lowBits(16 * i + 8)), shuffle(block(b, i), load(at128(d), table, At.Quads + rowFor(bits, 2 * i + 1))));
  }
  return (d.bytes >> 1) + popcount64(bits);
}

/** Likewise. Of each two bytes the first is wanted, and a bit stands for the second. */
export function squeezeSeconds<W extends Width>(d: Cpu<W>, v: U8<W>, bits: u64, to: Uint8Array, table: Uint8Array): Int<0, 92> {
  "use inline";
  let o = 0;
  for (const i of [0, 1, 2, 3] as const) {
    if (i * 16 >= d.bytes) break;
    const row = rowFor(bits, i);
    store(to, o, shuffle(block(v, i), load(at128(d), table, At.Seconds + row)));
    o += 8 + (popcount64(u64(row)) & 15);
  }
  return o;
}

/** It scribbles on nothing. -1 if there is no room. */
export function squeezeExactly(d: Cpu<512, "avx512">, v: u8x64, bits: u64, out: Uint8Array, at: int): int {
  "use inline";
  const size = popcount64(bits);
  if (at < 0 || at + size > out.length) return -1;
  storePart(out, at, compress(d, v, bits), size);
  return at + size;
}

/** For each 4 bits, where the bytes come from if a bit stands for four */
const WORDS: Inline<Uint8Array, 256> = new Uint8Array(256);
for (let bits = 0; bits < 16; bits++) {
  for (let i = 0, n = 0; i < 16; i++) if (((bits >> (i >> 2)) & 1) !== 0) WORDS[bits * 16 + n++] = i;
}

/** It does not say where they end. */
export function squeeze32<W extends Width>(d: Cpu<W>, v: U32<W>, bits: u64, out: Uint8Array, at: int): void {
  "use inline";
  const most = withAvx512(d);
  if (most !== null) return store(out, at, compress(most, v, bits));
  store(out, at, shuffle(block(as8(v), 0), load(at128(d), WORDS, int(bits & 15n) * 16)));
  if (d.bytes > 16) store(out, at + 4 * (popcount64(bits & 15n) & 7), shuffle(block(as8(v), 1), load(at128(d), WORDS, int((bits >> 4n) & 15n) * 16)));
}
