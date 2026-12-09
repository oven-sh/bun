import { load64, mulHigh, u64, wrapU64 } from "dough";
import { measure } from "./harness.ts";

function mix(a: u64, b: u64): u64 {
  return wrapU64(a * b) ^ mulHigh(a, b);
}

function hash(bytes: Uint8Array, seed: u64): u64 {
  let h = seed ^ 0xa0761d6478bd642fn, i = 0;
  for (; i + 16 <= bytes.length; i += 16) h = mix(load64(bytes, i) ^ 0xe7037ed1a0b428dbn, load64(bytes, i + 8) ^ h);
  let last: u64 = 0n;
  for (; i < bytes.length; i++) last = wrapU64(last << 7n) ^ u64(bytes[i]);
  return mix(0xe7037ed1a0b428dbn ^ u64(bytes.length), mix(last ^ 0x8ebc6af09c88c6e3n, h));
}

const data = new Uint8Array(1 << 16);
for (let i = 0; i < data.length; i++) data[i] = Math.imul(i, 40503) >> 7;

measure(8, () => {
  let all: u64 = 0n;
  for (let round = 0; round < 1500; round++) for (let at = 0, size = 1; at + size <= data.length; at += size, size = ((size * 5 + round) & 63) + 1) all = hash(data.subarray(at, at + size), all);
  return Number(all >> 20n);
});
