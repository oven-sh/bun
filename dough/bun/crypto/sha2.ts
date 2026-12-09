"use dough";
"use on demand";
// FIPS 180-4. A state is its words in the order of the machine.
import { add, as32, as64, as8, check, join, load, load32, load64, pick32, rotl32, rotl64, sha128, sha256Message1, sha256Message2, sha256Rounds } from "dough";
import { shr, shuffle, simd128, simd256, at128, slide, store, store32, store64, u8x16, wrapU64, xor3, zipHigh, zipLow } from "dough";
import { at256, choose, early512, evenBlocks, oddBlocks, repeat, rotl32s, rotl64s, splat64, xor } from "dough";
import type { Cpu } from "dough";
import { big32, big64, fromHex } from "./bytes.ts";
import type { Hidden, In } from "./bytes.ts";

/** The first 64 bits after the point of the cube roots of the first 80 primes, and of the square roots of the first 16. */
const CUBE_ROOTS = fromHex(
  "428a2f98d728ae227137449123ef65cdb5c0fbcfec4d3b2fe9b5dba58189dbbc3956c25bf348b53859f111f1b605d019923f82a4af194f9bab1c5ed5da6d8118" +
  "d807aa98a303024212835b0145706fbe243185be4ee4b28c550c7dc3d5ffb4e272be5d74f27b896f80deb1fe3b1696b19bdc06a725c71235c19bf174cf692694" +
  "e49b69c19ef14ad2efbe4786384f25e30fc19dc68b8cd5b5240ca1cc77ac9c652de92c6f592b02754a7484aa6ea6e4835cb0a9dcbd41fbd476f988da831153b5" +
  "983e5152ee66dfaba831c66d2db43210b00327c898fb213fbf597fc7beef0ee4c6e00bf33da88fc2d5a79147930aa72506ca6351e003826f142929670a0e6e70" +
  "27b70a8546d22ffc2e1b21385c26c9264d2c6dfc5ac42aed53380d139d95b3df650a73548baf63de766a0abb3c77b2a881c2c92e47edaee692722c851482353b" +
  "a2bfe8a14cf10364a81a664bbc423001c24b8b70d0f89791c76c51a30654be30d192e819d6ef5218d69906245565a910f40e35855771202a106aa07032bbd1b8" +
  "19a4c116b8d2d0c81e376c085141ab532748774cdf8eeb9934b0bcb5e19b48a8391c0cb3c5c95a634ed8aa4ae3418acb5b9cca4f7763e373682e6ff3d6b2b8a3" +
  "748f82ee5defb2fc78a5636f43172f6084c87814a1f0ab728cc702081a6439ec90befffa23631e28a4506cebde82bde9bef9a3f7b2c67915c67178f2e372532b" +
  "ca273eceea26619cd186b8c721c0c207eada7dd6cde0eb1ef57d4f7fee6ed17806f067aa72176fba0a637dc5a2c898a6113f9804bef90dae1b710b35131c471b" +
  "28db77f523047d8432caab7b40c724933c9ebe0a15c9bebc431d67c49c100d4c4cc5d4becb3e42b6597f299cfc657e2a5fcb6fab3ad6faec6c44198c4a475817",
);
export const SQUARE_ROOTS = fromHex(
  "6a09e667f3bcc908bb67ae8584caa73b3c6ef372fe94f82ba54ff53a5f1d36f1510e527fade682d19b05688c2b3e6c1f1f83d9abfb41bd6b5be0cd19137e2179" +
  "cbbb9d5dc1059ed8629a292a367cd5079159015a3070dd17152fecd8f70e593967332667ffc00b318eb44a8768581511db0c2e0d64f98fa747b5481dbefa4fa4",
);
const K256 = new Uint32Array(64);
const K512 = new BigUint64Array(80);
for (let i = 0; i < 64; i++) K256[i] = big32(CUBE_ROOTS, i * 8);
for (let i = 0; i < 80; i++) K512[i] = big64(CUBE_ROOTS, i * 8);

function withInstructions(d: Cpu<128, "sha">, state: Hidden, data: In): void {
  check(state.length >= 32 && K256.length >= 64);
  const order = u8x16(3, 2, 1, 0, 7, 6, 5, 4, 11, 10, 9, 8, 15, 14, 13, 12);
  const badc = as64(pick32(as32(load(d, state, 0)), 1, 0, 3, 2));
  const fehg = as64(pick32(as32(load(d, state, 16)), 1, 0, 3, 2));
  let abef = as32(zipLow(fehg, badc));
  let cdgh = as32(zipHigh(fehg, badc));
  const four = (w: u32x4, k: Int<0, 60>): void => {
    const sum = add(w, load(d, K256, k));
    cdgh = sha256Rounds(d, cdgh, abef, sum);
    abef = sha256Rounds(d, abef, cdgh, pick32(sum, 2, 3, 0, 0));
  };
  const next = (a: u32x4, b: u32x4, c: u32x4, e: u32x4): u32x4 => sha256Message2(d, add(sha256Message1(d, a, b), as32(slide(as8(c), as8(e), 4))), e);
  for (let at = 0; at + 64 <= data.length; at += 64) {
    const abefBefore = abef;
    const cdghBefore = cdgh;
    let w0 = as32(shuffle(load(d, data, at), order));
    let w1 = as32(shuffle(load(d, data, at + 16), order));
    let w2 = as32(shuffle(load(d, data, at + 32), order));
    let w3 = as32(shuffle(load(d, data, at + 48), order));
    for (const k of [0, 16, 32]) {
      four(w0, k);
      w0 = next(w0, w1, w2, w3);
      four(w1, k + 4);
      w1 = next(w1, w2, w3, w0);
      four(w2, k + 8);
      w2 = next(w2, w3, w0, w1);
      four(w3, k + 12);
      w3 = next(w3, w0, w1, w2);
    }
    four(w0, 48);
    four(w1, 52);
    four(w2, 56);
    four(w3, 60);
    abef = add(abef, abefBefore);
    cdgh = add(cdgh, cdghBefore);
  }
  store(state, 0, pick32(as32(zipHigh(as64(abef), as64(cdgh))), 1, 0, 3, 2));
  store(state, 16, pick32(as32(zipLow(as64(abef), as64(cdgh))), 1, 0, 3, 2));
}

function spun32(x: u32, a: u8, b: u8, c: u8): i32 {
  "use inline";
  return rotl32(x, 32 - a) ^ rotl32(x, 32 - b) ^ rotl32(x, 32 - c);
}

function spread32<W extends Width>(x: U32<W>, a: u8, b: u8, c: u8): U32<W> {
  "use inline";
  return xor3(rotl32s(x, 32 - a), rotl32s(x, 32 - b), shr(x, c));
}

/** As many blocks at a time as a vector has lanes. `room` is for the words that the rounds add: of one block the next 16, of two all. */
function inWords32<W extends Width>(d: Cpu<W>, state: Hidden, data: In, room: Hidden, words: (at: int) => U8<W>): void {
  "use inline";
  check(state.length >= 32 && K256.length >= 64 && room.length >= (d.bytes === 16 ? 64 : 512));
  const order = repeat(d, u8x16(3, 2, 1, 0, 7, 6, 5, 4, 11, 10, 9, 8, 15, 14, 13, 12));
  const lower = repeat(d, u8x16(8, 9, 10, 11, 12, 13, 14, 15, 128, 128, 128, 128, 128, 128, 128, 128));
  const upper = repeat(d, u8x16(128, 128, 128, 128, 128, 128, 128, 128, 0, 1, 2, 3, 4, 5, 6, 7));
  for (let at = 0; at + 4 * d.bytes <= data.length; at += 4 * d.bytes) {
    let a: u32 = load32(state, 0), b: u32 = load32(state, 4), c: u32 = load32(state, 8), e: u32 = load32(state, 16);
    let x: u32 = load32(state, 12), f: u32 = load32(state, 20), g: u32 = load32(state, 24), h: u32 = load32(state, 28);
    const round = (word: u32): void => {
      const t = (h + word + (g ^ (e & (f ^ g))) + spun32(e, 6, 11, 25)) | 0;
      [h, g, f, e, x, c, b, a] = [g, f, e, (x + t) >>> 0, c, b, a, (t + spun32(a, 2, 13, 22) + (b ^ ((a ^ b) & (b ^ c)))) >>> 0];
    };
    const place = (k: Int<0, 48>, more: Int<0, 12>): Int<0, 480> => (d.bytes === 16 ? 4 * more : 8 * (k + more));
    const ready = (w: U32<W>, k: Int<0, 48>, more: Int<0, 12>): U32<W> => {
      store(room, place(k, more), add(w, repeat(d, load(at128(d), K256, k + more))));
      return w;
    };
    const four = (k: Int<0, 48>, more: Int<0, 12>): void => {
      for (const i of [0, 4, 8, 12]) round(load32(room, place(k, more) + i));
    };
    const next = (p: U32<W>, q: U32<W>, r: U32<W>, s: U32<W>): U32<W> => {
      const most = add(add(p, as32(slide(as8(r), as8(s), 4))), spread32(as32(slide(as8(p), as8(q), 4)), 7, 18, 3));
      const half = add(most, as32(shuffle(as8(spread32(s, 17, 19, 10)), lower)));
      return add(half, as32(shuffle(as8(spread32(half, 17, 19, 10)), upper)));
    };
    const plus = (i: Int<0, 7>, word: u32): u32 => {
      const all = (load32(state, 4 * i) + word) >>> 0;
      store32(state, 4 * i, all);
      return all;
    };
    const end = (): void => {
      [a, b, c, x, e, f, g, h] = [plus(0, a), plus(1, b), plus(2, c), plus(3, x), plus(4, e), plus(5, f), plus(6, g), plus(7, h)];
    };
    let w0 = ready(as32(shuffle(words(at), order)), 0, 0);
    let w1 = ready(as32(shuffle(words(at + 16), order)), 0, 4);
    let w2 = ready(as32(shuffle(words(at + 32), order)), 0, 8);
    let w3 = ready(as32(shuffle(words(at + 48), order)), 0, 12);
    for (let k = 0; k <= 32; k += 16) {
      four(k, 0);
      w0 = ready(next(w0, w1, w2, w3), k + 16, 0);
      four(k, 4);
      w1 = ready(next(w1, w2, w3, w0), k + 16, 4);
      four(k, 8);
      w2 = ready(next(w2, w3, w0, w1), k + 16, 8);
      four(k, 12);
      w3 = ready(next(w3, w0, w1, w2), k + 16, 12);
    }
    for (const more of [0, 4, 8, 12] as const) four(48, more);
    end();
    if (d.bytes === 16) continue;
    for (let k = 16; k < 512; k += 64) for (const i of [0, 4, 8, 12, 32, 36, 40, 44]) round(load32(room, k + i));
    end();
  }
}

/** The 64 bytes after the first 64 are free. */
function singly32(d: Cpu<128>, state: Hidden, data: In): void {
  inWords32(d, state, data, state.subarray(64), at => load(d, data, at));
}

function inPairs32<F extends "avx2" | "avx3">(d: Cpu<256, F>, state: Hidden, data: In): void {
  const room: Hidden = new Uint8Array(512);
  inWords32(d, state, data, room, at => join(d, load(at128(d), data, at), load(at128(d), data, at + 64)));
}

/** All whole blocks of `data`. */
export function sha256Blocks(state: Hidden, data: In): void {
  const sha = sha128(), wide = simd256();
  if (sha !== null) return withInstructions(sha, state, data);
  if (wide === null) return singly32(simd128(), state, data);
  const paired = data.length < 1024 ? 0 : data.length & -128, most = early512();
  if (paired > 0 && most !== null) inPairs32(at256(most), state, data);
  else if (paired > 0) inPairs32(wide, state, data);
  if (most !== null) singly32(at128(most), state, data.subarray(paired));
  else singly32(at128(wide), state, data.subarray(paired));
}

function spun64(x: u64, a: u8, b: u8, c: u8): u64 {
  "use inline";
  return rotl64(x, 64 - a) ^ rotl64(x, 64 - b) ^ rotl64(x, 64 - c);
}

function spread64<W extends Width>(x: U64<W>, a: u8, b: u8, c: u8): U64<W> {
  "use inline";
  return xor3(rotl64s(x, 64 - a), rotl64s(x, 64 - b), shr(x, c));
}

function inWords64<W extends Width>(d: Cpu<W>, state: Hidden, data: In, room: Hidden, words: (at: int) => U8<W>): void {
  "use inline";
  check(state.length >= 64 && K512.length >= 80 && room.length >= (d.bytes === 16 ? 64 : 1280));
  const order = repeat(d, u8x16(7, 6, 5, 4, 3, 2, 1, 0, 15, 14, 13, 12, 11, 10, 9, 8));
  for (let at = 0; at + 8 * d.bytes <= data.length; at += 8 * d.bytes) {
    let a = load64(state, 0), b = load64(state, 8), c = load64(state, 16), x = load64(state, 24);
    let e = load64(state, 32), f = load64(state, 40), g = load64(state, 48), h = load64(state, 56);
    const round = (word: u64): void => {
      const t = wrapU64(h + word + (g ^ (e & (f ^ g))) + spun64(e, 14, 18, 41));
      [h, g, f, e, x, c, b, a] = [g, f, e, wrapU64(x + t), c, b, a, wrapU64(t + spun64(a, 28, 34, 39) + (b ^ ((a ^ b) & (b ^ c))))];
    };
    const sum = (w: U64<W>, k: Int<0, 78>): U64<W> => add(w, repeat(d, load(at128(d), K512, k)));
    const ready = (w: U64<W>, k: Int<0, 78>): U64<W> => {
      if (d.bytes === 32) store(room, 16 * k, sum(w, k));
      return w;
    };
    const two = (w: U64<W>, k: Int<0, 64>, more: Int<0, 14>): void => {
      if (d.bytes === 16) store(room, 8 * (more & 6), sum(w, k + more));
      for (const i of [0, 8]) round(load64(room, (d.bytes === 16 ? 8 * (more & 6) : 16 * (k + more)) + i));
    };
    const across = (p: U64<W>, q: U64<W>): U64<W> => as64(slide(as8(p), as8(q), 8));
    const next = (p: U64<W>, q: U64<W>, r: U64<W>, s: U64<W>, t: U64<W>): U64<W> => add(add(p, across(r, s)), add(spread64(across(p, q), 1, 8, 7), spread64(t, 19, 61, 6)));
    const word = (i: Int<0, 7>): U64<W> => ready(as64(shuffle(words(at + i * 16), order)), 2 * i);
    const plus = (i: Int<0, 7>, last: u64): u64 => {
      const all = wrapU64(load64(state, 8 * i) + last);
      store64(state, 8 * i, all);
      return all;
    };
    const end = (): void => {
      [a, b, c, x, e, f, g, h] = [plus(0, a), plus(1, b), plus(2, c), plus(3, x), plus(4, e), plus(5, f), plus(6, g), plus(7, h)];
    };
    let w0 = word(0), w1 = word(1), w2 = word(2), w3 = word(3), w4 = word(4), w5 = word(5), w6 = word(6), w7 = word(7);
    for (let k = 0; k <= 48; k += 16) {
      two(w0, k, 0);
      w0 = ready(next(w0, w1, w4, w5, w7), k + 16);
      two(w1, k, 2);
      w1 = ready(next(w1, w2, w5, w6, w0), k + 18);
      two(w2, k, 4);
      w2 = ready(next(w2, w3, w6, w7, w1), k + 20);
      two(w3, k, 6);
      w3 = ready(next(w3, w4, w7, w0, w2), k + 22);
      two(w4, k, 8);
      w4 = ready(next(w4, w5, w0, w1, w3), k + 24);
      two(w5, k, 10);
      w5 = ready(next(w5, w6, w1, w2, w4), k + 26);
      two(w6, k, 12);
      w6 = ready(next(w6, w7, w2, w3, w5), k + 28);
      two(w7, k, 14);
      w7 = ready(next(w7, w0, w3, w4, w6), k + 30);
    }
    let more = 0;
    for (const w of [w0, w1, w2, w3, w4, w5, w6, w7]) {
      two(w, 64, more);
      more += 2;
    }
    end();
    if (d.bytes === 16) continue;
    for (let j = 16; j < 1280; j += 128) for (const i of [0, 8, 32, 40, 64, 72, 96, 104]) round(load64(room, j + i));
    end();
  }
}

function singly64(d: Cpu<128>, state: Hidden, data: In): void {
  inWords64(d, state, data, state.subarray(64), at => load(d, data, at));
}

function inPairs64<F extends "avx2" | "avx3">(d: Cpu<256, F>, state: Hidden, data: In): void {
  const room: Hidden = new Uint8Array(1280);
  inWords64(d, state, data, room, at => join(d, load(at128(d), data, at), load(at128(d), data, at + 128)));
}

export function sha512Blocks(state: Hidden, data: In): void {
  const wide = simd256();
  if (wide === null) return singly64(simd128(), state, data);
  const paired = data.length < 2048 ? 0 : data.length & -256, most = early512();
  if (paired > 0 && most !== null) inPairs64(at256(most), state, data);
  else if (paired > 0) inPairs64(wide, state, data);
  if (most !== null) singly64(at128(most), state, data.subarray(paired));
  else singly64(at128(wide), state, data.subarray(paired));
}

/** `states` has the first word of each, then the second... */
function inFourLanes<F extends "avx2" | "avx3">(d: Cpu<256, F>, states: Hidden, p: In, q: In, r: In, s: In): void {
  check(states.length >= 256 && K512.length >= 80 && q.length === p.length && r.length === p.length && s.length === p.length);
  const order = repeat(d, u8x16(7, 6, 5, 4, 3, 2, 1, 0, 15, 14, 13, 12, 11, 10, 9, 8));
  const state = (i: Int<0, 7>): U64<256> => as64(load(d, states, i * 32));
  let a0 = state(0), b0 = state(1), c0 = state(2), x0 = state(3), e0 = state(4), f0 = state(5), g0 = state(6), h0 = state(7);
  for (let at = 0; at + 128 <= p.length; at += 128) {
    let a = a0, b = b0, c = c0, x = x0, e = e0, f = f0, g = g0, h = h0;
    const round = (w: U64<256>, k: Int<0, 79>): void => {
      const t = add(add(add(h, w), splat64(d, K512[k])), add(choose(e, f, g), xor3(rotl64s(e, 50), rotl64s(e, 46), rotl64s(e, 23))));
      const u = add(xor3(rotl64s(a, 36), rotl64s(a, 30), rotl64s(a, 25)), choose(xor(a, b), c, b));
      [h, g, f, e, x, c, b, a] = [g, f, e, add(x, t), c, b, a, add(t, u)];
    };
    const next = (w: U64<256>, w1: U64<256>, w9: U64<256>, w14: U64<256>): U64<256> =>
      add(add(w, w9), add(xor3(rotl64s(w1, 63), rotl64s(w1, 56), shr(w1, 7)), xor3(rotl64s(w14, 45), rotl64s(w14, 3), shr(w14, 6))));
    const row = (of: In, i: Int<0, 3>): U64<256> => as64(shuffle(load(d, of, at + i * 32), order));
    const four = (i: Int<0, 3>): [U64<256>, U64<256>, U64<256>, U64<256>] => {
      const [m, n, o, l] = [row(p, i), row(q, i), row(r, i), row(s, i)];
      const [low, high, low2, high2] = [zipLow(m, n), zipHigh(m, n), zipLow(o, l), zipHigh(o, l)];
      return [evenBlocks(low, low2), evenBlocks(high, high2), oddBlocks(low, low2), oddBlocks(high, high2)];
    };
    let [w0, w1, w2, w3] = four(0), [w4, w5, w6, w7] = four(1), [w8, w9, w10, w11] = four(2), [w12, w13, w14, w15] = four(3);
    for (let k = 0; k < 64; k += 16) {
      round(w0, k), (w0 = next(w0, w1, w9, w14));
      round(w1, k + 1), (w1 = next(w1, w2, w10, w15));
      round(w2, k + 2), (w2 = next(w2, w3, w11, w0));
      round(w3, k + 3), (w3 = next(w3, w4, w12, w1));
      round(w4, k + 4), (w4 = next(w4, w5, w13, w2));
      round(w5, k + 5), (w5 = next(w5, w6, w14, w3));
      round(w6, k + 6), (w6 = next(w6, w7, w15, w4));
      round(w7, k + 7), (w7 = next(w7, w8, w0, w5));
      round(w8, k + 8), (w8 = next(w8, w9, w1, w6));
      round(w9, k + 9), (w9 = next(w9, w10, w2, w7));
      round(w10, k + 10), (w10 = next(w10, w11, w3, w8));
      round(w11, k + 11), (w11 = next(w11, w12, w4, w9));
      round(w12, k + 12), (w12 = next(w12, w13, w5, w10));
      round(w13, k + 13), (w13 = next(w13, w14, w6, w11));
      round(w14, k + 14), (w14 = next(w14, w15, w7, w12));
      round(w15, k + 15), (w15 = next(w15, w0, w8, w13));
    }
    let k = 64;
    for (const w of [w0, w1, w2, w3, w4, w5, w6, w7]) round(w, k++);
    for (const w of [w8, w9, w10, w11, w12, w13, w14, w15]) round(w, k++);
    [a0, b0, c0, x0, e0, f0, g0, h0] = [add(a0, a), add(b0, b), add(c0, c), add(x0, x), add(e0, e), add(f0, f), add(g0, g), add(h0, h)];
  }
  let i = 0;
  for (const word of [a0, b0, c0, x0, e0, f0, g0, h0]) {
    store(states, i, as8(word));
    i += 32;
  }
}

/** Messages of the same length at once, of which `count` matter. Whether that pays. */
export function sha512InFour(states: Hidden, count: int, p: In, q: In, r: In, s: In): boolean {
  const most = count > 1 ? early512() : null;
  if (most !== null) return inFourLanes(at256(most), states, p, q, r, s), true;
  const wide = count > 2 ? simd256() : null;
  if (wide !== null) inFourLanes(wide, states, p, q, r, s);
  return wide !== null;
}
