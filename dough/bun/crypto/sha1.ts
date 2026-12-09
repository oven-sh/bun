"use dough";
"use on demand";
// SHA-1 (FIPS 180-4), MD5 (RFC 1321), MD4 (RFC 1320) and RIPEMD-160.
import { add, as32, as8, at128, at256, check, early512, join, lane, load, load32, pick32, rotl32, rotl32s, sha128, sha1Message1, sha1Message2, sha1Next, sha1Rounds } from "dough";
import { repeat, shuffle, simd128, simd256, slide, splat32, splat8, store, store32, u32x4, u8x16, xor, xor3 } from "dough";
import type { Cpu } from "dough";
import { big32, fromHex } from "./bytes.ts";
import type { Hidden, In } from "./bytes.ts";

function withInstructions(d: Cpu<128, "sha">, state: Hidden, data: In): void {
  check(state.length >= 20);
  const order = u8x16(15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0);
  let abcd = pick32(as32(load(d, state, 0)), 3, 2, 1, 0);
  let e = u32x4(0, 0, 0, load32(state, 16));
  for (let at = 0; at + 64 <= data.length; at += 64) {
    const start = abcd;
    let w0 = as32(shuffle(load(d, data, at), order));
    let w1 = as32(shuffle(load(d, data, at + 16), order));
    let w2 = as32(shuffle(load(d, data, at + 32), order));
    let w3 = as32(shuffle(load(d, data, at + 48), order));
    let before = abcd;
    abcd = sha1Rounds(d, abcd, add(e, w0), 0);
    const four = (f: 0 | 1 | 2 | 3): void => {
      [w0, w1, w2, w3] = [w1, w2, w3, sha1Message2(d, xor(sha1Message1(d, w0, w1), w2), w3)];
      [before, abcd] = [abcd, sha1Rounds(d, abcd, sha1Next(d, before, w0), f)];
    };
    for (const f of [0, 0, 0, 0] as const) four(f);
    for (const f of [1, 1, 1, 1, 1, 2, 2, 2] as const) four(f);
    for (const f of [2, 2, 3, 3, 3, 3, 3] as const) four(f);
    e = sha1Next(d, before, e);
    abcd = add(abcd, start);
  }
  store(state, 0, pick32(abcd, 3, 2, 1, 0));
  store32(state, 16, lane(e, 3));
}

/** As many blocks at a time as a vector has lanes. `room` is for the words that the rounds add: of one block the next 16, of two all. */
function inWords<W extends Width>(cpu: Cpu<W>, state: Hidden, data: In, room: Hidden, words: (at: int) => U8<W>): void {
  "use inline";
  check(state.length >= 20 && room.length >= (cpu.bytes === 16 ? 64 : 640));
  const order = repeat(cpu, u8x16(3, 2, 1, 0, 7, 6, 5, 4, 11, 10, 9, 8, 15, 14, 13, 12)), zero = splat8(cpu, 0);
  const across = (x: U32<W>, y: U32<W>): U32<W> => as32(slide(as8(x), as8(y), 8));
  const place = (g: Int<0, 19>): Int<0, 608> => (cpu.bytes === 16 ? (g & 3) * 16 : g * 32);
  for (let at = 0; at + 4 * cpu.bytes <= data.length; at += 4 * cpu.bytes) {
    let w0 = as32(zero), w1 = w0, w2 = w0, w3 = w0, w4 = w0, w5 = w0, w6 = w0, w7 = w0;
    const prepare = (g: Int<0, 19>): void => {
      let w = w0;
      if (g < 4) w = as32(shuffle(words(at + g * 16), order));
      else if (g >= 8) w = rotl32s(xor(xor3(w0, w1, w4), across(w6, w7)), 2);
      else {
        const most = xor(xor3(w4, across(w4, w5), w6), as32(slide(as8(w7), zero, 4)));
        w = xor(rotl32s(most, 1), rotl32s(as32(slide(zero, as8(most), 4)), 2));
      }
      [w0, w1, w2, w3, w4, w5, w6, w7] = [w1, w2, w3, w4, w5, w6, w7, w];
      store(room, place(g), add(w, splat32(cpu, g < 5 ? 0x5a827999 : g < 10 ? 0x6ed9eba1 : g < 15 ? 0x8f1bbcdc : 0xca62c1d6)));
    };
    const rounds = (second: 0 | 16): void => {
      "use inline";
      let a: u32 = load32(state, 0), b: u32 = load32(state, 4), c: u32 = load32(state, 8), d: u32 = load32(state, 12), e: u32 = load32(state, 16);
      for (const from of [0, 4, 8, 12, 16]) {
        for (const g of [from, from + 1, from + 2, from + 3]) {
          for (const i of [0, 4, 8, 12]) {
            const more = (e + load32(room, place(g) + second + i) + (g < 5 ? ~b & d : g >= 10 && g < 15 ? c & d : 0)) | 0;
            const mix = g < 5 ? b & c : g >= 10 && g < 15 ? b & (c ^ d) : b ^ (c ^ d);
            [e, d, c, b, a] = [d, c, rotl32(b, 30), a, (more + mix + rotl32(a, 5)) >>> 0];
          }
          if (g < 16 && second === 0) prepare(g + 4);
        }
      }
      let i = -4;
      for (const x of [a, b, c, d, e]) store32(state, (i += 4), (load32(state, i) + x) >>> 0);
    };
    for (const g of [0, 1, 2, 3]) prepare(g);
    rounds(0);
    if (cpu.bytes === 32) rounds(16);
  }
}

/** The 64 bytes after the state are free. */
function singly(d: Cpu<128>, state: Hidden, data: In): void {
  inWords(d, state, data, state.subarray(64), at => load(d, data, at));
}

function inPairs<F extends "avx2" | "avx3">(d: Cpu<256, F>, state: Hidden, data: In): void {
  const room: Hidden = new Uint8Array(640);
  inWords(d, state, data, room, at => join(d, load(at128(d), data, at), load(at128(d), data, at + 64)));
}

export function sha1Blocks(state: Hidden, data: In): void {
  const sha = sha128(), wide = simd256();
  if (sha !== null) return withInstructions(sha, state, data);
  if (wide === null) return singly(simd128(), state, data);
  const paired = data.length < 1024 ? 0 : data.length & -128, most = early512();
  if (paired > 0 && most !== null) inPairs(at256(most), state, data);
  else if (paired > 0) inPairs(wide, state, data);
  if (most !== null) singly(at128(most), state, data.subarray(paired));
  else singly(at128(wide), state, data.subarray(paired));
}

/** 2^32 times the sines of 1 to 64. */
const SINES = fromHex(
  "d76aa478e8c7b756242070dbc1bdceeef57c0faf4787c62aa8304613fd469501698098d88b44f7afffff5bb1895cd7be6b901122fd987193a679438e49b40821" +
  "f61e2562c040b340265e5a51e9b6c7aad62f105d02441453d8a1e681e7d3fbc821e1cde6c33707d6f4d50d87455a14eda9e3e905fcefa3f8676f02d98d2a4c8a" +
  "fffa39428771f6816d9d6122fde5380ca4beea444bdecfa9f6bb4b60bebfbc70289b7ec6eaa127fad4ef308504881d05d9d4d039e6db99e51fa27cf8c4ac5665" +
  "f4292244432aff97ab9423a7fc93a039655b59c38f0ccc92ffeff47d85845dd16fa87e4ffe2ce6e0a30143144e0811a1f7537e82bd3af2352ad7d2bbeb86d391",
);

export function md5Blocks(state: Hidden, data: In): void {
  check(state.length >= 16 && SINES.length >= 256);
  for (let at = 0; at + 64 <= data.length; at += 64) {
    let a: u32 = load32(state, 0), b: u32 = load32(state, 4), c: u32 = load32(state, 8), d: u32 = load32(state, 12);
    const step = (i: Int<0, 63>, word: u16, mix: i32, shift: u8): void => {
      [a, d, c, b] = [d, c, b, (b + rotl32((a + big32(SINES, i * 4) + load32(data, at + (word & 15) * 4) + mix) >>> 0, shift)) >>> 0];
    };
    for (const i of [0, 4, 8, 12]) for (const k of [0, 1, 2, 3]) step(i + k, i + k, d ^ (b & (c ^ d)), 7 + 5 * k);
    for (const i of [16, 20, 24, 28]) for (const k of [0, 1, 2, 3]) step(i + k, 5 * (i + k) + 1, ((c & ~d) + (b & d)) | 0, 5 + ((k * (k + 7)) >> 1));
    for (const i of [32, 36, 40, 44]) for (const k of [0, 1, 2, 3]) step(i + k, 3 * (i + k) + 5, b ^ (c ^ d), 4 + 6 * k + (k & 1));
    for (const i of [48, 52, 56, 60]) for (const k of [0, 1, 2, 3]) step(i + k, 7 * (i + k), c ^ (b | ~d), 6 + ((k * (k + 7)) >> 1));
    let i = 0;
    for (const x of [a, b, c, d]) {
      store32(state, i, (load32(state, i) + x) >>> 0);
      i += 4;
    }
  }
}

export function md4Blocks(state: Hidden, data: In): void {
  check(state.length >= 16);
  for (let at = 0; at + 64 <= data.length; at += 64) {
    let a: u32 = load32(state, 0), b: u32 = load32(state, 4), c: u32 = load32(state, 8), d: u32 = load32(state, 12);
    const step = (word: u8, mix: i32, constant: u32, shift: u8): void => {
      [a, d, c, b] = [d, c, b, rotl32((a + constant + load32(data, at + (word & 15) * 4) + mix) >>> 0, shift)];
    };
    for (const i of [0, 4, 8, 12]) for (const k of [0, 1, 2, 3]) step(i + k, d ^ (b & (c ^ d)), 0, k < 3 ? 3 + 4 * k : 19);
    for (const i of [0, 1, 2, 3]) for (const k of [0, 4, 8, 12]) step(i + k, c ^ ((b ^ c) & (c ^ d)), 0x5a827999, k > 0 ? k + 1 : 3);
    for (const i of [0, 2, 1, 3]) for (const k of [0, 8, 4, 12]) step(i + k, b ^ c ^ d, 0x6ed9eba1, k === 8 ? 9 : k === 4 ? 11 : k + 3);
    let i = -4;
    for (const x of [a, b, c, d]) store32(state, (i += 4), (load32(state, i) + x) >>> 0);
  }
}

type Sixteen = [u8, u8, u8, u8, u8, u8, u8, u8, u8, u8, u8, u8, u8, u8, u8, u8];

export function ripemdBlocks(state: Hidden, data: In): void {
  check(state.length >= 20);
  for (let at = 0; at + 64 <= data.length; at += 64) {
    let a: u32 = load32(state, 0), b: u32 = load32(state, 4), c: u32 = load32(state, 8), d: u32 = load32(state, 12), e: u32 = load32(state, 16);
    let p: u32 = a, q: u32 = b, r: u32 = c, s: u32 = d, t: u32 = e;
    const mixed = (f: u8, x: u32, y: u32, z: u32): i32 =>
      f === 0 ? x ^ (y ^ z) : f === 1 ? z ^ (x & (y ^ z)) : f === 2 ? (x | ~y) ^ z : f === 3 ? ((x & z) + (y & ~z)) | 0 : x ^ (y | ~z);
    /** For each step of the two lines, a digit for the word and one for the shift. */
    const round = (f: u8, left: Sixteen, leftAdds: u32, right: Sixteen, rightAdds: u32): void => {
      "use inline";
      left.map((step, i) => {
        const x = (a + load32(data, at + (step >> 4) * 4) + leftAdds + mixed(f, b, c, d)) >>> 0;
        [a, e, d, c, b] = [e, d, rotl32(c, 10), b, (rotl32(x, step & 15) + e) >>> 0];
        const y = (p + load32(data, at + (right[i] >> 4) * 4) + rightAdds + mixed(4 - f, q, r, s)) >>> 0;
        [p, t, s, r, q] = [t, s, rotl32(r, 10), q, (rotl32(y, right[i] & 15) + t) >>> 0];
        return 0;
      });
    };
    round(
      0,
      [0x0b, 0x1e, 0x2f, 0x3c, 0x45, 0x58, 0x67, 0x79, 0x8b, 0x9d, 0xae, 0xbf, 0xc6, 0xd7, 0xe9, 0xf8],
      0,
      [0x58, 0xe9, 0x79, 0x0b, 0x9d, 0x2f, 0xbf, 0x45, 0xd7, 0x67, 0xf8, 0x8b, 0x1e, 0xae, 0x3c, 0xc6],
      0x50a28be6,
    );
    round(
      1,
      [0x77, 0x46, 0xd8, 0x1d, 0xab, 0x69, 0xf7, 0x3f, 0xc7, 0x0c, 0x9f, 0x59, 0x2b, 0xe7, 0xbd, 0x8c],
      0x5a827999,
      [0x69, 0xbd, 0x3f, 0x77, 0x0c, 0xd8, 0x59, 0xab, 0xe7, 0xf7, 0x8c, 0xc7, 0x46, 0x9f, 0x1d, 0x2b],
      0x5c4dd124,
    );
    round(
      2,
      [0x3b, 0xad, 0xe6, 0x47, 0x9e, 0xf9, 0x8d, 0x1f, 0x2e, 0x78, 0x0d, 0x66, 0xd5, 0xbc, 0x57, 0xc5],
      0x6ed9eba1,
      [0xf9, 0x57, 0x1f, 0x3b, 0x78, 0xe6, 0x66, 0x9e, 0xbc, 0x8d, 0xc5, 0x2e, 0xad, 0x0d, 0x47, 0xd5],
      0x6d703ef3,
    );
    round(
      3,
      [0x1b, 0x9c, 0xbe, 0xaf, 0x0e, 0x8f, 0xc9, 0x48, 0xd9, 0x3e, 0x75, 0xf6, 0xe8, 0x56, 0x65, 0x2c],
      0x8f1bbcdc,
      [0x8f, 0x65, 0x48, 0x1b, 0x3e, 0xbe, 0xf6, 0x0e, 0x56, 0xc9, 0x2c, 0xd9, 0x9c, 0x75, 0xaf, 0xe8],
      0x7a6d76e9,
    );
    round(
      4,
      [0x49, 0x0f, 0x55, 0x9b, 0x76, 0xc8, 0x2d, 0xac, 0xe5, 0x1c, 0x3d, 0x8e, 0xbb, 0x68, 0xf5, 0xd6],
      0xa953fd4e,
      [0xc8, 0xf5, 0xac, 0x49, 0x1c, 0x55, 0x8e, 0x76, 0x68, 0x2d, 0xd6, 0xe5, 0x0f, 0x3d, 0x9b, 0xbb],
      0,
    );
    const first = (load32(state, 4) + c + s) >>> 0;
    store32(state, 4, (load32(state, 8) + d + t) >>> 0);
    store32(state, 8, (load32(state, 12) + e + p) >>> 0);
    store32(state, 12, (load32(state, 16) + a + q) >>> 0);
    store32(state, 16, (load32(state, 0) + b + r) >>> 0);
    store32(state, 0, first);
  }
}
