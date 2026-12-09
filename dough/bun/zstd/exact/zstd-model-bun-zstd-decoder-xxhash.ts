// Made by tools/from-rust/bun.sh.
import { load64, u64, wrapU64 } from "dough";
import { Ref } from "../../rust/core.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { rotateLeftU64 } from "../../rust/integers.ts";
import { PRIME_1, PRIME_2 } from "./constants.ts";

export function xxhashConsume(cpu: D, lanes: Ref<[u64, u64, u64, u64]>, stripes: Bytes): void {
  const x = lanes.value;
  const bytes = stripes.subarray(0, Math.trunc(stripes.length / 32) * 32);
  let a: u64 = x[0];
  let b: u64 = x[1];
  let c: u64 = x[2];
  let d: u64 = x[3];
  const bytes2 = bytes;
  let at: usize = 0 as usize;
  while (at + 32 <= bytes2.length) {
    a = wrapU64(rotateLeftU64(wrapU64(a + wrapU64(load64(bytes2, at) * PRIME_2)), 31) * PRIME_1);
    b = wrapU64(rotateLeftU64(wrapU64(b + wrapU64(load64(bytes2, at + 8) * PRIME_2)), 31) * PRIME_1);
    c = wrapU64(rotateLeftU64(wrapU64(c + wrapU64(load64(bytes2, at + 16) * PRIME_2)), 31) * PRIME_1);
    d = wrapU64(rotateLeftU64(wrapU64(d + wrapU64(load64(bytes2, at + 24) * PRIME_2)), 31) * PRIME_1);
    at += 32;
  }
  lanes.value = [a, b, c, d];
}
