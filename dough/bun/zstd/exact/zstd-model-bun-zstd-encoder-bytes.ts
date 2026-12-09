// Made by tools/from-rust/bun.sh.
import { load32, load64, u64 } from "dough";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { AtLeast10, AtLeast8 } from "./records.ts";

export function u32At(cpu: D, bytes: Bytes, at: u32): u32 | null {
  "use inline";
  if (at + 4 > bytes.length) return null;
  return load32(bytes, at);
}

export function u64At(cpu: D, bytes: Bytes, at: u32): u64 | null {
  "use inline";
  if (at + 8 > bytes.length) return null;
  return load64(bytes, at);
}

export function atLeastChunk_10(cpu: D, it: AtLeast10, at: usize): Bytes | null {
  "use inline";
  if (at + 10 > it.bytes.length) return null;
  const to = at + 10;
  return to - at === 10 ? it.bytes.subarray(at, to) : null;
}

export function atLeastWord_10(cpu: D, it: AtLeast10, at: usize): u64 | null {
  "use inline";
  if (at + 8 > it.bytes.length) return null;
  return load64(it.bytes, at);
}

export function atLeastWord_8(cpu: D, it: AtLeast8, at: usize): u64 | null {
  "use inline";
  if (at + 8 > it.bytes.length) return null;
  return load64(it.bytes, at);
}

export function matchesAt_10FalseFn(cpu: D, it: AtLeast10, at: usize, isMatch: (a: u64) => boolean): boolean {
  "use inline";
  return at + 10 <= it.bytes.length && isMatch(load64(it.bytes, at));
}

export function matchesAt_10TrueFn(cpu: D, it: AtLeast10, at: usize, isMatch: (a: u64) => boolean): boolean {
  "use inline";
  return at + 10 <= it.bytes.length && isMatch(load64(it.bytes, at));
}

export function matchesAt_8FalseFn(cpu: D, it: AtLeast8, at: usize, isMatch: (a: u64) => boolean): boolean {
  "use inline";
  return at + 8 <= it.bytes.length && isMatch(load64(it.bytes, at));
}

export function matchesAt_8TrueFn(cpu: D, it: AtLeast8, at: usize, isMatch: (a: u64) => boolean): boolean {
  "use inline";
  return at + 8 <= it.bytes.length && isMatch(load64(it.bytes, at));
}
