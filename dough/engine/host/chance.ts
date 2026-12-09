"use dough";
// Random bytes for scripts
import { aes128, fillRandomly, int, latin1, load32, load64, makeLatin1, store64, swap32, u64, wrapU64 } from "dough";
import { Aes } from "../../bun/crypto/aes.ts";
import type { Hidden } from "../../bun/crypto/bytes.ts";
import { chacha20 } from "../../bun/crypto/chacha.ts";
import { encodeHex } from "../../bun/simd/hex.ts";

const pool: Inline<Uint8Array, 4096> = new Uint8Array(4096);
const digits: Inline<Uint8Array, 32> = new Uint8Array(32);
let used: Int<0, 4096> = 4096;

const key: Hidden = new Uint8Array(64);
const nextKey = new Uint8Array(64);
const counter = new Uint8Array(16);
let aes: Aes | null = null;
let keysLeft: Int<0, 4096> = 0;

/** A key serves once, and makes the next one. The kernel gives one in 4096. */
function generate(bytes: Uint8Array): void {
  if (keysLeft === 0) fillRandomly(key), aes?.rekey(key.subarray(0, 32));
  keysLeft = (keysLeft + 4095) & 4095;
  if (aes128() !== null) byAes((aes ??= new Aes(key.subarray(0, 32), false)), bytes);
  else byChaCha(bytes);
  key.set(nextKey);
  nextKey.fill(0);
}

function byAes(cipher: Aes, bytes: Uint8Array): void {
  counter.fill(0);
  cipher.count(counter, nextKey, nextKey);
  cipher.count(counter, bytes, bytes);
  cipher.rekey(nextKey.subarray(0, 32));
}

function byChaCha(bytes: Uint8Array): void {
  chacha20(key.subarray(0, 32), 0, key.subarray(32, 44), nextKey, nextKey);
  for (let at = 0; at < bytes.length; at += 1 << 30) {
    const part = bytes.subarray(at, at + (1 << 30));
    chacha20(key.subarray(0, 32), (1 + at / 64) >>> 0, key.subarray(32, 44), part, part);
  }
}

/** A copy of the process is not to know what comes next in the original. */
export function forgetChance(): void {
  pool.fill(0);
  key.fill(0);
  aes?.forget();
  used = 4096;
  keysLeft = 0;
}

/** Where the next ones are */
function next(count: Int<0, 256>): Int<0, 4096> {
  if (used + count > 4088) {
    generate(pool);
    used = 0;
  }
  const at = used;
  used = Math.min(at + count, 4096);
  return at;
}

export function fillByChance(bytes: Uint8Array): void {
  const count = bytes.length;
  if (count > 256) return generate(bytes);
  const at = next(count);
  const taken = pool.subarray(at, at + count);
  bytes.set(taken);
  taken.fill(0);
}

/** 48 bits */
export function randomNumber(): int {
  const at = Math.min(next(6), 4088);
  return int(load64(pool, at) & 0xffffffffffffn);
}

export function randomDigits(): string {
  const at = Math.min(next(16), 4080);
  encodeHex(pool.subarray(at, at + 16), digits);
  return latin1(digits);
}

function digitsOf(four: u32): u64 {
  const halves = (u64(four) | (u64(four) << 16n)) & 0x0000ffff0000ffffn;
  const bytes = (halves | (halves << 8n)) & 0x00ff00ff00ff00ffn;
  const values = ((bytes >> 4n) | (bytes << 8n)) & 0x0f0f0f0f0f0f0f0fn;
  return wrapU64(values + 0x3030303030303030n + wrapU64(((wrapU64(values + 0x0606060606060606n) >> 4n) & 0x0101010101010101n) * 39n));
}

function written(first: u32, second: u32, third: u32, fourth: u32): string {
  "use inline";
  const b = digitsOf(second), c = digitsOf(third);
  return makeLatin1(36, out => {
    store64(out, 0, digitsOf(first));
    store64(out, 9, b);
    store64(out, 14, b >> 32n);
    store64(out, 19, c);
    store64(out, 24, c >> 32n);
    store64(out, 28, digitsOf(fourth));
    out[8] = out[13] = out[18] = out[23] = 45;
  });
}

export function textOfUuid(bytes: Uint8Array): string {
  return bytes.length < 16 ? "" : written(load32(bytes, 0), load32(bytes, 4), load32(bytes, 8), load32(bytes, 12));
}

export function uuid(version: Int<4, 7>, isFresh: boolean = false): string {
  const at = Math.min(next(16), 4080);
  if (isFresh) generate(pool.subarray(at, at + 16));
  let first = load32(pool, at);
  let second = load32(pool, at + 4);
  if (version === 7) {
    const time = Date.now();
    first = swap32(Math.trunc(time / 65536) >>> 0);
    second = ((second & 0xffff0000) | (swap32(time >>> 0) >>> 16)) >>> 0;
  }
  return written(first, ((second & 0xff0fffff) | (version << 20)) >>> 0, ((load32(pool, at + 8) & 0xffffff3f) | 128) >>> 0, load32(pool, at + 12));
}

/** Of version 7, with a counter after the time */
export function orderedUuid(time: int, count: int): string {
  const at = Math.min(next(8), 4088);
  const second = swap32((((time & 0xffff) << 16) | 0x7000 | count) >>> 0);
  return written(swap32(Math.trunc(time / 65536) >>> 0), second, ((load32(pool, at) & 0xffffff3f) | 128) >>> 0, load32(pool, at + 4));
}
