"use dough";
import * as V from "dough";
import { load32, load64, narrowBytes, requires, rotl64, store64, swap32, swap64, u64, wrapU64 } from "dough";
import type { Cpu } from "dough";
import { mix } from "./wyhash.ts";
import { avalanche64, P32_1, P32_2, P32_3, P64_1, P64_2, P64_3, P64_4, P64_5 } from "./xxhash.ts";

const SECRET = narrowBytes(
  "\xb8\xfe\x6c\x39\x23\xa4\x4b\xbe\x7c\x01\x81\x2c\xf7\x21\xad\x1c\xde\xd4\x6d\xe9\x83\x90\x97\xdb\x72\x40\xa4\xa4\xb7\xb3\x67\x1f" +
    "\xcb\x79\xe6\x4e\xcc\xc0\xe5\x78\x82\x5a\xd0\x7d\xcc\xff\x72\x21\xb8\x08\x46\x74\xf7\x43\x24\x8e\xe0\x35\x90\xe6\x81\x3a\x26\x4c" +
    "\x3c\x28\x52\xbb\x91\xc3\x00\xcb\x88\xd0\x65\x8b\x1b\x53\x2e\xa3\x71\x64\x48\x97\xa2\x0d\xf9\x4e\x38\x19\xef\x46\xa9\xde\xac\xd8" +
    "\xa8\xfa\x76\x3f\xe3\x9c\x34\x3f\xf9\xdc\xbb\xc7\xc7\x0b\x4f\x1d\x8a\x51\xe0\x4b\xcd\xb4\x59\x31\xc8\x9f\x7e\xc9\xd9\x78\x73\x64" +
    "\xea\xc5\xac\x83\x34\xd3\xeb\xc3\xc5\x81\xa0\xff\xfa\x13\x63\xeb\x17\x0d\xdd\x51\xb7\xf0\xda\x49\xd3\x16\x55\x26\x29\xd4\x68\x9e" +
    "\x2b\x16\xbe\x58\x7d\x47\xa1\xfc\x8f\xf8\xb8\xd1\x7a\xd0\x31\xce\x45\xcb\x3a\x8f\x95\x16\x04\x28\xaf\xd7\xfb\xca\xbb\x4b\x40\x7e",
  0,
);
const MX1 = 0x165667919e3779f9n;
const MX2 = 0x9fb21c651e98df25n;

function avalanche(h: u64): u64 {
  h = wrapU64((h ^ (h >> 37n)) * MX1);
  return h ^ (h >> 32n);
}

function upTo16(s: Uint8Array, secret: Uint8Array, seed: u64): u64 {
  requires(secret.length === 192);
  const n = s.length;
  const flip = (at: Int<0, 56>): u64 => load64(secret, at) ^ load64(secret, at + 8);
  if (n > 8) {
    const low = load64(s, 0) ^ wrapU64(flip(24) + seed);
    const high = load64(s, n - 8) ^ wrapU64(flip(40) - seed);
    return avalanche(wrapU64(u64(n) + swap64(low) + high + mix(low, high)));
  }
  if (n >= 4) {
    seed ^= u64(swap32(Number(seed & 0xffffffffn) >>> 0)) << 32n;
    let h = (u64(load32(s, n - 4)) | (u64(load32(s, 0)) << 32n)) ^ wrapU64(flip(8) - seed);
    h = wrapU64((h ^ rotl64(h, 49) ^ rotl64(h, 24)) * MX2);
    h = wrapU64((h ^ wrapU64((h >> 35n) + u64(n))) * MX2);
    return h ^ (h >> 28n);
  }
  if (n === 0) return avalanche64(seed ^ flip(56));
  const combined = ((s[0] << 16) | (s[n >> 1] << 24) | s[n - 1] | (n << 8)) >>> 0;
  return avalanche64(u64(combined) ^ wrapU64(u64((load32(secret, 0) ^ load32(secret, 4)) >>> 0) + seed));
}

function mix16(s: Uint8Array, at: int, secret: Uint8Array, key: int, seed: u64): u64 {
  "use inline";
  return mix(load64(s, at) ^ wrapU64(load64(secret, key) + seed), load64(s, at + 8) ^ wrapU64(load64(secret, key + 8) - seed));
}

function upTo240(s: Uint8Array, secret: Uint8Array, seed: u64): u64 {
  requires(secret.length === 192 && s.length > 16 && s.length <= 240);
  const n = s.length;
  let acc = wrapU64(u64(n) * P64_1);
  if (n <= 128) {
    if (n > 96) acc = wrapU64(acc + mix16(s, 48, secret, 96, seed) + mix16(s, n - 64, secret, 112, seed));
    if (n > 64) acc = wrapU64(acc + mix16(s, 32, secret, 64, seed) + mix16(s, n - 48, secret, 80, seed));
    if (n > 32) acc = wrapU64(acc + mix16(s, 16, secret, 32, seed) + mix16(s, n - 32, secret, 48, seed));
    return avalanche(wrapU64(acc + mix16(s, 0, secret, 0, seed) + mix16(s, n - 16, secret, 16, seed)));
  }
  for (let i = 0; i <= 112; i += 16) acc = wrapU64(acc + mix16(s, i, secret, i, seed));
  acc = wrapU64(avalanche(acc) + mix16(s, n - 16, secret, 119, seed));
  for (let i = 128; i + 16 <= n; i += 16) acc = wrapU64(acc + mix16(s, i, secret, i - 125, seed));
  return avalanche(acc);
}

function swapped<W extends Width>(v: U64<W>): U64<W> {
  "use inline";
  return V.as64(V.pick32(V.as32(v), 2, 3, 0, 1));
}

function product<W extends Width>(keyed: U8<W>): U64<W> {
  "use inline";
  return V.mulWide32(V.as64(keyed), V.shr(V.as64(keyed), 32));
}

function accumulate<W extends Width>(d: Cpu<W>, acc: U64<W>, s: Uint8Array, at: int, secret: Uint8Array, key: int): U64<W> {
  "use inline";
  const data = V.load(d, s, at);
  return V.add(V.add(acc, swapped(V.as64(data))), product(V.xor(data, V.load(d, secret, key))));
}

function scramble<W extends Width>(d: Cpu<W>, acc: U64<W>, secret: Uint8Array, key: int): U64<W> {
  const a = V.xor3(acc, V.shr(acc, 47), V.as64(V.load(d, secret, key)));
  const prime = V.splat64(d, u64(P32_1));
  return V.add(V.mulWide32(a, prime), V.shl(V.mulWide32(V.shr(a, 32), prime), 32));
}

const sums = new Uint8Array(64);

/** A stripe has 64 bytes, and a block 16 stripes. */
function accumulateAll<W extends Width>(d: Cpu<W>, s: Uint8Array, secret: Uint8Array): void {
  requires(secret.length === 192 && s.length > 240);
  let block = 0;
  if (d.bytes === 64) {
    let acc = V.as64(V.load(d, sums, 0));
    for (; block + 1024 < s.length; block += 1024) {
      let plain = V.splat64(d, 0n);
      let products = plain;
      for (let key = 0; key <= 120; key += 8) {
        const data = V.load(d, s, block + key * 8);
        plain = V.add(plain, V.as64(data));
        products = V.add(products, product(V.xor(data, V.load(d, secret, key))));
      }
      acc = scramble(d, V.add(acc, V.add(products, swapped(plain))), secret, 128);
    }
    V.store(sums, 0, acc);
  }
  if (d.bytes === 32) {
    let [lower, upper] = [V.as64(V.load(d, sums, 0)), V.as64(V.load(d, sums, 32))];
    for (; block + 1024 < s.length; block += 1024) {
      let [plain, other] = [V.splat64(d, 0n), V.splat64(d, 0n)];
      const stripe = (key: Int<0, 120>): void => {
        const [x, y] = [V.load(d, s, block + key * 8), V.load(d, s, block + key * 8 + 32)];
        V.prefetch(d, s, block + key * 8 + 768);
        [plain, other] = [V.add(plain, V.as64(x)), V.add(other, V.as64(y))];
        lower = V.add(lower, product(V.xor(x, V.load(d, secret, key))));
        upper = V.add(upper, product(V.xor(y, V.load(d, secret, key + 32))));
      };
      for (const half of [0, 64]) for (const key of [0, 8, 16, 24, 32, 40, 48, 56]) stripe(half + key);
      [lower, upper] = [scramble(d, V.add(lower, swapped(plain)), secret, 128), scramble(d, V.add(upper, swapped(other)), secret, 160)];
    }
    V.store(sums, 0, lower);
    V.store(sums, 32, upper);
  }
  for (; block + 1024 < s.length; block += 1024) {
    for (let part = 0; part + d.bytes <= 64; part += d.bytes) {
      let acc = V.as64(V.load(d, sums, part));
      for (let key = 0; key <= 120; key += 8) acc = accumulate(d, acc, s, block + key * 8 + part, secret, key + part);
      V.store(sums, part, scramble(d, acc, secret, 128 + part));
    }
  }
  for (let part = 0; part + d.bytes <= 64; part += d.bytes) {
    let acc = V.as64(V.load(d, sums, part));
    for (let key = 0; key <= 120 && block + key * 8 + 64 < s.length; key += 8)
      acc = accumulate(d, acc, s, block + key * 8 + part, secret, key + part);
    V.store(sums, part, accumulate(d, acc, s, s.length - 64 + part, secret, 121 + part));
  }
}

function long(s: Uint8Array, secret: Uint8Array): u64 {
  requires(secret.length === 192 && s.length > 240);
  const start = [u64(P32_3), P64_1, P64_2, P64_3, P64_4, u64(P32_2), P64_5, u64(P32_1)] as const;
  for (let i = 0; i < 8; i++) store64(sums, i * 8, start[i]);
  V.wideFor(s.length, d => accumulateAll(d, s, secret));
  let result = wrapU64(u64(s.length) * P64_1);
  for (let i = 0; i <= 48; i += 16)
    result = wrapU64(result + mix(load64(sums, i) ^ load64(secret, 11 + i), load64(sums, i + 8) ^ load64(secret, 19 + i)));
  return avalanche(result);
}

const seeded = new Uint8Array(192);

export function xxHash3(seed: u64, s: Uint8Array): u64 {
  if (s.length <= 16) return upTo16(s, SECRET, seed);
  if (s.length <= 240) return upTo240(s, SECRET, seed);
  if (seed === 0n) return long(s, SECRET);
  for (let i = 0; i <= 176; i += 16) {
    store64(seeded, i, wrapU64(load64(SECRET, i) + seed));
    store64(seeded, i + 8, wrapU64(load64(SECRET, i + 8) - seed));
  }
  return long(s, seeded);
}
