// Made by tools/from-rust/bun.sh.
import { int, u64, wrapU64 } from "dough";
import { wrappingAdd, wrappingSub } from "../../rust/core.ts";
import type { D } from "../../highway/lanes.ts";

export function u16Plus(cpu: D, self: u16, other: u16): u16 {
  "use inline";
  return (self + other) & 0xffff;
}

export function u32Plus(cpu: D, self: u32, other: u32): u32 {
  "use inline";
  return (self + other) >>> 0;
}

export function u8Plus(cpu: D, self: u8, other: u8): u8 {
  "use inline";
  return (self + other) & 255;
}

export function usizePlus(cpu: D, self: usize, other: usize): usize {
  "use inline";
  return wrappingAdd(self, other);
}

export function isizeMinus(cpu: D, self: int, other: int): int {
  "use inline";
  return ((self - other) << -32) >> -32;
}

export function u16Minus(cpu: D, self: u16, other: u16): u16 {
  "use inline";
  return (self - other) & 0xffff;
}

export function u32Minus(cpu: D, self: u32, other: u32): u32 {
  "use inline";
  return (self - other) >>> 0;
}

export function u64Minus(cpu: D, self: u64, other: u64): u64 {
  "use inline";
  return wrapU64(self - other);
}

export function u8Minus(cpu: D, self: u8, other: u8): u8 {
  "use inline";
  return (self - other) & 255;
}

export function usizeMinus(cpu: D, self: usize, other: usize): usize {
  "use inline";
  return wrappingSub(self, other);
}

export function u32Times(cpu: D, self: u32, other: u32): u32 {
  "use inline";
  return Math.imul(self, other) >>> 0;
}
