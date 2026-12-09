// Made by tools/from-rust/bun.sh.
import { hasRoomFor, u64 } from "dough";
import type { D } from "../highway/lanes.ts";
import { Buf } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { LOANS_i32, LOANS_u16, LOANS_u32, LOANS_u64, Loans } from "../rust/loans.ts";
import { Block, CommandCommand } from "./records.ts";
import { Entry, Group } from "./records-2.ts";
import { ThrownAllocError } from "./records-3.ts";

export function memoryEmpty_Block(cpu: D, capacity: usize): Pinned<Vec<Block>> {
  if (!hasRoomFor(capacity * 8)) throw new ThrownAllocError(true);
  const vec = pinned(new Vec<Block>());
  vec.reserve(capacity);
  return vec;
}

export function memoryEmpty_Code(cpu: D, capacity: usize): Pinned<Vec<u64>> {
  if (!hasRoomFor(capacity * 8)) throw new ThrownAllocError(true);
  const vec = pinned(new Vec<u64>());
  LOANS_u64.lend(vec, capacity, 0n);
  return vec;
}

export function memoryEmpty_CommandCommand(cpu: D, capacity: usize): Pinned<Vec<CommandCommand>> {
  if (!hasRoomFor(capacity * 16)) throw new ThrownAllocError(true);
  const vec = pinned(new Vec<CommandCommand>());
  vec.reserve(capacity);
  return vec;
}

const ENTRIES = new Loans<Entry>();

export function memoryEmpty_Entry(cpu: D, capacity: usize): Pinned<Vec<Entry>> {
  if (!hasRoomFor(capacity * 8)) throw new ThrownAllocError(true);
  const vec = pinned(new Vec<Entry>());
  ENTRIES.lend(vec, capacity, new Entry(0, 0));
  return vec;
}

export function memoryEmpty_Group(cpu: D, capacity: usize): Pinned<Vec<Pinned<Group>>> {
  if (!hasRoomFor(capacity * 416)) throw new ThrownAllocError(true);
  const vec = pinned(new Vec<Pinned<Group>>());
  vec.reserve(capacity);
  return vec;
}

export function memoryEmpty_I32(cpu: D, capacity: usize): Pinned<Vec<i32>> {
  if (!hasRoomFor(capacity * 4)) throw new ThrownAllocError(true);
  const vec = pinned(new Vec<i32>());
  LOANS_i32.lend(vec, capacity, 0);
  return vec;
}

export function memoryEmpty_I32s8(cpu: D, capacity: usize): Pinned<Vec<i32>> {
  if (!hasRoomFor(capacity * 32)) throw new ThrownAllocError(true);
  const vec = pinned(new Vec<i32>());
  LOANS_i32.lend(vec, capacity * 8, 0);
  return vec;
}

export function memoryEmpty_U16(cpu: D, capacity: usize): Pinned<Vec<u16>> {
  if (!hasRoomFor(capacity * 2)) throw new ThrownAllocError(true);
  const vec = pinned(new Vec<u16>());
  LOANS_u16.lend(vec, capacity, 0);
  return vec;
}

export function memoryEmpty_U16s16(cpu: D, capacity: usize): Pinned<Vec<u16>> {
  if (!hasRoomFor(capacity * 32)) throw new ThrownAllocError(true);
  const vec = pinned(new Vec<u16>());
  LOANS_u16.lend(vec, capacity * 16, 0);
  return vec;
}

export function memoryEmpty_U32(cpu: D, capacity: usize): Pinned<Vec<u32>> {
  if (!hasRoomFor(capacity * 4)) throw new ThrownAllocError(true);
  const vec = pinned(new Vec<u32>());
  LOANS_u32.lend(vec, capacity, 0);
  return vec;
}

export function memoryEmpty_U32AndU32(cpu: D, capacity: usize): Pinned<Vec<[u32, u32]>> {
  if (!hasRoomFor(capacity * 8)) throw new ThrownAllocError(true);
  const vec = pinned(new Vec<[u32, u32]>());
  vec.reserve(capacity);
  return vec;
}

export function memoryEmpty_U32s256(cpu: D, capacity: usize): Pinned<Vec<u32>> {
  if (!hasRoomFor(capacity * 0x400)) throw new ThrownAllocError(true);
  const vec = pinned(new Vec<u32>());
  LOANS_u32.lend(vec, capacity * 256, 0);
  return vec;
}

export function memoryEmpty_U32s544(cpu: D, capacity: usize): Pinned<Vec<u32>> {
  if (!hasRoomFor(capacity * 0x880)) throw new ThrownAllocError(true);
  const vec = pinned(new Vec<u32>());
  LOANS_u32.lend(vec, capacity * 544, 0);
  return vec;
}

export function memoryEmpty_U32s704(cpu: D, capacity: usize): Pinned<Vec<u32>> {
  if (!hasRoomFor(capacity * 2816)) throw new ThrownAllocError(true);
  const vec = pinned(new Vec<u32>());
  LOANS_u32.lend(vec, capacity * 704, 0);
  return vec;
}

export function memoryEmpty_U32s8(cpu: D, capacity: usize): Pinned<Vec<u32>> {
  if (!hasRoomFor(capacity * 32)) throw new ThrownAllocError(true);
  const vec = pinned(new Vec<u32>());
  LOANS_u32.lend(vec, capacity * 8, 0);
  return vec;
}

export function memoryEmpty_U32s8s2(cpu: D, capacity: usize): Pinned<Vec<u32>> {
  if (!hasRoomFor(capacity * 64)) throw new ThrownAllocError(true);
  const vec = pinned(new Vec<u32>());
  LOANS_u32.lend(vec, capacity * 16, 0);
  return vec;
}

export function memoryEmpty_U64(cpu: D, capacity: usize): Pinned<Vec<u64>> {
  if (!hasRoomFor(capacity * 8)) throw new ThrownAllocError(true);
  const vec = pinned(new Vec<u64>());
  LOANS_u64.lend(vec, capacity, 0n);
  return vec;
}

export function memoryEmpty_U8(cpu: D, capacity: usize): Pinned<Buf> {
  if (!hasRoomFor(capacity * 1)) throw new ThrownAllocError(true);
  const vec = pinned(new Buf());
  vec.reserve(capacity);
  return vec;
}
