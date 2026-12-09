"use on demand";
import type { XxHash64 } from "../../hash/xxhash.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import { xxhash32 } from "../../rust/highway.ts";
import { u64 } from "dough";
import { newXxHash64State, xxHash64StateDigest, xxHash64StateUpdate } from "../model/highway.ts";

export function xxHash32Hash(seed: u32, input: Bytes): u32 {
  return xxhash32(seed, input);
}

export function newXxHash64Streaming(seed: u64): XxHash64 {
  return newXxHash64State(seed);
}

export function xxHash64StreamingUpdate(self: Ref<XxHash64>, bytes: Bytes): void {
  xxHash64StateUpdate(self, bytes);
}

export function xxHash64StreamingDigest(self: XxHash64): u64 {
  return xxHash64StateDigest(self);
}

export function xxHash64StreamingDefault(): XxHash64 {
  return newXxHash64Streaming(0n);
}
