"use dough";
"use on demand";
// The permutation of SHA-3 (FIPS 202).
import { andNot, check, load, load64, rotl64, rotl64s, simd128, simd256, splat64, store, store64, u64, widest, xor, xor3 } from "dough";
import type { Cpu } from "dough";
import type { Hidden, In } from "./bytes.ts";

const CONSTANTS = new BigUint64Array(24);
for (let i = 0, register = 1; i < 24 * 7; i++) {
  if ((register & 1) !== 0) CONSTANTS[Math.floor(i / 7)] |= 1n << u64(((1 << i % 7) - 1) & 63);
  register = ((register << 1) ^ ((register >> 7) * 0x71)) & 255;
}

type Five = [u64, u64, u64, u64, u64];

function mixed(b: Five): Five {
  "use inline";
  const not = (x: u64): u64 => x ^ 0xffffffffffffffffn;
  return [b[0] ^ (not(b[1]) & b[2]), b[1] ^ (not(b[2]) & b[3]), b[2] ^ (not(b[3]) & b[4]), b[3] ^ (not(b[4]) & b[0]), b[4] ^ (not(b[0]) & b[1])];
}

function absorbWith<D>(d: D, state: Hidden, data: In, rate: int): void {
  check(state.length >= 200 && rate >= 0 && rate <= 200 && CONSTANTS.length >= 24);
  const row = (y: u8): Five => [load64(state, y * 40), load64(state, y * 40 + 8), load64(state, y * 40 + 16), load64(state, y * 40 + 24), load64(state, y * 40 + 32)];
  let at = 0;
  do {
    for (let i = 0; i + 8 <= rate && at + 8 <= data.length; i += 8, at += 8) store64(state, i, load64(state, i) ^ load64(data, at));
    let a = row(0), b = row(1), c = row(2), e = row(3), f = row(4);
    for (let round = 0; round < 24; round++) {
      const sums = a.map((x, i) => x ^ b[i] ^ c[i] ^ e[i] ^ f[i]);
      const [s, t, u, v, w] = sums.map((_, i) => sums[(i + 4) % 5] ^ rotl64(sums[(i + 1) % 5], 1));
      [a, b, c, e, f] = [
        mixed([a[0] ^ s, rotl64(b[1] ^ t, 44), rotl64(c[2] ^ u, 43), rotl64(e[3] ^ v, 21), rotl64(f[4] ^ w, 14)]),
        mixed([rotl64(a[3] ^ v, 28), rotl64(b[4] ^ w, 20), rotl64(c[0] ^ s, 3), rotl64(e[1] ^ t, 45), rotl64(f[2] ^ u, 61)]),
        mixed([rotl64(a[1] ^ t, 1), rotl64(b[2] ^ u, 6), rotl64(c[3] ^ v, 25), rotl64(e[4] ^ w, 8), rotl64(f[0] ^ s, 18)]),
        mixed([rotl64(a[4] ^ w, 27), rotl64(b[0] ^ s, 36), rotl64(c[1] ^ t, 10), rotl64(e[2] ^ u, 15), rotl64(f[3] ^ v, 56)]),
        mixed([rotl64(a[2] ^ u, 62), rotl64(b[3] ^ v, 55), rotl64(c[4] ^ w, 39), rotl64(e[0] ^ s, 41), rotl64(f[1] ^ t, 2)]),
      ];
      a = [a[0] ^ CONSTANTS[round], a[1], a[2], a[3], a[4]];
    }
    let i = -8;
    for (const five of [a, b, c, e, f] as const) for (const x of five) store64(state, (i += 8), x);
  } while (at < data.length);
}

/** `data` is whole blocks of `rate` bytes. If it is empty, the state is permuted once. */
export function absorb(state: Hidden, data: In, rate: int): void {
  const wide = simd256();
  if (wide !== null) absorbWith(wide, state, data, rate);
  else absorbWith(simd128(), state, data, rate);
}

type FiveOf<W extends Width> = [U64<W>, U64<W>, U64<W>, U64<W>, U64<W>];

function mixedLanes<W extends Width>(b: FiveOf<W>): FiveOf<W> {
  "use inline";
  return b.map((x, i) => xor(x, andNot(b[(i + 2) % 5], b[(i + 1) % 5]))) as FiveOf<W>;
}

/** A state in each lane. */
function permuteLanes<W extends Width>(d: Cpu<W>, states: Secret<BigUint64Array>): void {
  const n = d.bytes >> 3;
  check(states.length >= 25 * n && CONSTANTS.length >= 24);
  const row = (y: u8): FiveOf<W> => [load(d, states, y * n), load(d, states, (y + 1) * n), load(d, states, (y + 2) * n), load(d, states, (y + 3) * n), load(d, states, (y + 4) * n)];
  let a = row(0), b = row(5), c = row(10), e = row(15), f = row(20);
  for (let round = 0; round < 24; round++) {
    const sums = a.map((x, i) => xor3(xor3(x, b[i], c[i]), e[i], f[i]));
    const [s, t, u, v, w] = sums.map((_, i) => xor(sums[(i + 4) % 5], rotl64s(sums[(i + 1) % 5], 1)));
    [a, b, c, e, f] = [
      mixedLanes<W>([xor(a[0], s), rotl64s(xor(b[1], t), 44), rotl64s(xor(c[2], u), 43), rotl64s(xor(e[3], v), 21), rotl64s(xor(f[4], w), 14)]),
      mixedLanes<W>([rotl64s(xor(a[3], v), 28), rotl64s(xor(b[4], w), 20), rotl64s(xor(c[0], s), 3), rotl64s(xor(e[1], t), 45), rotl64s(xor(f[2], u), 61)]),
      mixedLanes<W>([rotl64s(xor(a[1], t), 1), rotl64s(xor(b[2], u), 6), rotl64s(xor(c[3], v), 25), rotl64s(xor(e[4], w), 8), rotl64s(xor(f[0], s), 18)]),
      mixedLanes<W>([rotl64s(xor(a[4], w), 27), rotl64s(xor(b[0], s), 36), rotl64s(xor(c[1], t), 10), rotl64s(xor(e[2], u), 15), rotl64s(xor(f[3], v), 56)]),
      mixedLanes<W>([rotl64s(xor(a[2], u), 62), rotl64s(xor(b[3], v), 55), rotl64s(xor(c[4], w), 39), rotl64s(xor(e[0], s), 41), rotl64s(xor(f[1], t), 2)]),
    ];
    a = [xor(a[0], splat64(d, CONSTANTS[round])), a[1], a[2], a[3], a[4]];
  }
  let at = -n;
  for (const five of [a, b, c, e, f] as const) for (const x of five) store(states, (at += n), x);
}

/** SHAKE of `seed`, which is whole words, and each of the `ends`, which have the first byte of the padding. The results follow each other in `out`, and are whole blocks. */
export function shakeEach(rate: 136 | 168, seed: In, ends: Uint32Array, out: Hidden): void {
  const size = Math.floor(out.length / ends.length);
  widest(d => {
    const n = d.bytes >> 3;
    const states: Secret<BigUint64Array> = new BigUint64Array(25 * n);
    for (let first = 0; first < ends.length; first += n) {
      const count = Math.min(n, ends.length - first);
      states.fill(0n);
      for (let i = 0; i < seed.length >> 3; i++) store(states, i * n, splat64(d, load64(seed, i * 8)));
      for (let k = 0; k < count; k++) states[(seed.length >> 3) * n + k] = u64(ends[first + k]);
      store(states, ((rate >> 3) - 1) * n, splat64(d, 0x8000000000000000n));
      for (let at = 0; at < size; at += rate) {
        permuteLanes(d, states);
        for (let k = 0; k < count; k++) for (let i = 0; i < rate >> 3; i++) store64(out, (first + k) * size + at + i * 8, states[i * n + k]);
      }
    }
  });
}
