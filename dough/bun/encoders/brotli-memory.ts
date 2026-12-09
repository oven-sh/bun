// Made by tools/from-rust/bun.sh.
import { u64 } from "dough";
import type { Bytes } from "../rust/bytes.ts";
import type { D } from "../highway/lanes.ts";
import { Buf } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { Block, BorrowedBufU8, CommandCommand } from "./records.ts";
import { Entry, Group } from "./records-2.ts";
import { ThrownAllocError, ThrownVecU32 } from "./records-3.ts";
import {
  memoryEmpty_Block,
  memoryEmpty_Code,
  memoryEmpty_CommandCommand,
  memoryEmpty_Entry,
  memoryEmpty_Group,
  memoryEmpty_I32,
  memoryEmpty_I32s8,
  memoryEmpty_U16s16,
  memoryEmpty_U32,
  memoryEmpty_U32s256,
  memoryEmpty_U32s544,
  memoryEmpty_U32s704,
  memoryEmpty_U32s8,
  memoryEmpty_U32s8s2,
  memoryEmpty_U8,
} from "./encoders-bun-brotli-memory.ts";
import { borrowedCursorAppend_U8 } from "./encoders-core-io.ts";
import { tryZeroed_U32 } from "./encoders-bun-core-vec.ts";

export function memoryTryReserve_Block(cpu: D, vec: Pinned<Vec<Block>>, additional: usize): void {
  if (additional > vec.capacity() - vec.length) tryReserveTotal_Block(cpu, vec, Math.max(vec.length + additional, 2 * vec.capacity()));
}

export function memoryTryReserve_CommandCommand(cpu: D, vec: Pinned<Vec<CommandCommand>>, additional: usize): void {
  if (additional > vec.capacity() - vec.length)
    tryReserveTotal_CommandCommand(cpu, vec, Math.max(vec.length + additional, 2 * vec.capacity()));
}

export function memoryTryReserve_Entry(cpu: D, vec: Pinned<Vec<Entry>>, additional: usize): void {
  if (additional > vec.capacity() - vec.length) tryReserveTotal_Entry(cpu, vec, Math.max(vec.length + additional, 2 * vec.capacity()));
}

export function memoryTryReserve_Group(cpu: D, vec: Pinned<Vec<Pinned<Group>>>, additional: usize): void {
  if (additional > vec.capacity() - vec.length) tryReserveTotal_Group(cpu, vec, Math.max(vec.length + additional, 2 * vec.capacity()));
}

export function memoryTryReserve_I32s8(cpu: D, vec: Pinned<Vec<i32>>, additional: usize): void {
  if (additional > Math.trunc(vec.capacity() / 8) - Math.trunc(vec.length / 8))
    tryReserveTotal_I32s8(cpu, vec, Math.max(Math.trunc(vec.length / 8) + additional, 2 * Math.trunc(vec.capacity() / 8)));
}

export function memoryTryReserve_U16s16(cpu: D, vec: Pinned<Vec<u16>>, additional: usize): void {
  if (additional > Math.trunc(vec.capacity() / 16) - Math.trunc(vec.length / 16))
    tryReserveTotal_U16s16(cpu, vec, Math.max(Math.trunc(vec.length / 16) + additional, 2 * Math.trunc(vec.capacity() / 16)));
}

export function memoryTryReserve_U32(cpu: D, vec: Pinned<Vec<u32>>, additional: usize): void {
  if (additional > vec.capacity() - vec.length) tryReserveTotal_U32(cpu, vec, Math.max(vec.length + additional, 2 * vec.capacity()));
}

export function memoryTryReserve_U32s8(cpu: D, vec: Pinned<Vec<u32>>, additional: usize): void {
  if (additional > Math.trunc(vec.capacity() / 8) - Math.trunc(vec.length / 8))
    tryReserveTotal_U32s8(cpu, vec, Math.max(Math.trunc(vec.length / 8) + additional, 2 * Math.trunc(vec.capacity() / 8)));
}

export function memoryTryReserve_U32s8s2(cpu: D, vec: Pinned<Vec<u32>>, additional: usize): void {
  if (additional > Math.trunc(vec.capacity() / 16) - Math.trunc(vec.length / 16))
    tryReserveTotal_U32s8s2(cpu, vec, Math.max(Math.trunc(vec.length / 16) + additional, 2 * Math.trunc(vec.capacity() / 16)));
}

export function memoryTryReserve_U8(cpu: D, vec: Pinned<Buf>, additional: usize): void {
  if (additional > vec.room.length - vec.length) tryReserveTotal_U8(cpu, vec, Math.max(vec.length + additional, 2 * vec.room.length));
}

export function tryReserveTotal_Block(cpu: D, vec: Pinned<Vec<Block>>, capacity: usize): void {
  if (capacity > vec.capacity()) {
    const grown = memoryEmpty_Block(cpu, capacity);
    grown.add(vec.all());
    vec.length = 0;
    vec.become(grown);
  }
}

export function tryReserveTotal_CommandCommand(cpu: D, vec: Pinned<Vec<CommandCommand>>, capacity: usize): void {
  if (capacity > vec.capacity()) {
    const grown = memoryEmpty_CommandCommand(cpu, capacity);
    grown.add(vec.all());
    vec.length = 0;
    vec.become(grown);
  }
}

export function tryReserveTotal_Entry(cpu: D, vec: Pinned<Vec<Entry>>, capacity: usize): void {
  if (capacity > vec.capacity()) {
    const grown = memoryEmpty_Entry(cpu, capacity);
    grown.add(vec.all());
    vec.length = 0;
    vec.become(grown);
  }
}

export function tryReserveTotal_Group(cpu: D, vec: Pinned<Vec<Pinned<Group>>>, capacity: usize): void {
  if (capacity > vec.capacity()) {
    const grown = memoryEmpty_Group(cpu, capacity);
    const all: Lasting<Pinned<Group>[]> = vec.all();
    for (const item of all) {
      grown.push(pinned(item.copy()));
    }
    vec.length = 0;
    vec.become(grown);
  }
}

export function tryReserveTotal_I32s8(cpu: D, vec: Pinned<Vec<i32>>, capacity: usize): void {
  if (capacity > Math.trunc(vec.capacity() / 8)) {
    const grown = memoryEmpty_I32s8(cpu, capacity);
    grown.add(vec.all());
    vec.length = 0;
    vec.become(grown);
  }
}

export function tryReserveTotal_U16s16(cpu: D, vec: Pinned<Vec<u16>>, capacity: usize): void {
  if (capacity > Math.trunc(vec.capacity() / 16)) {
    const grown = memoryEmpty_U16s16(cpu, capacity);
    grown.add(vec.all());
    vec.length = 0;
    vec.become(grown);
  }
}

export function tryReserveTotal_U32(cpu: D, vec: Pinned<Vec<u32>>, capacity: usize): void {
  if (capacity > vec.capacity()) {
    const grown = memoryEmpty_U32(cpu, capacity);
    grown.add(vec.all());
    vec.length = 0;
    vec.become(grown);
  }
}

export function tryReserveTotal_U32s8(cpu: D, vec: Pinned<Vec<u32>>, capacity: usize): void {
  if (capacity > Math.trunc(vec.capacity() / 8)) {
    const grown = memoryEmpty_U32s8(cpu, capacity);
    grown.add(vec.all());
    vec.length = 0;
    vec.become(grown);
  }
}

export function tryReserveTotal_U32s8s2(cpu: D, vec: Pinned<Vec<u32>>, capacity: usize): void {
  if (capacity > Math.trunc(vec.capacity() / 16)) {
    const grown = memoryEmpty_U32s8s2(cpu, capacity);
    grown.add(vec.all());
    vec.length = 0;
    vec.become(grown);
  }
}

export function tryReserveTotal_U8(cpu: D, vec: Pinned<Buf>, capacity: usize): void {
  if (capacity > vec.room.length) {
    const grown = memoryEmpty_U8(cpu, capacity);
    grown.add(vec.bytes());
    vec.length = 0;
    vec.become(grown);
  }
}

/** To at least `needed`, which is within the capacity. */
export function memoryGrow_U8(cpu: D, vec: Pinned<Buf>, needed: usize): void {
  "use cold";
  const withSpare = Math.min(needed + 0x400, vec.room.length);
  vec.resize(Math.max(needed, withSpare), 0);
}

export function memoryFilled_Block(cpu: D, value: Block, len: usize): Pinned<Vec<Block>> {
  const vec = memoryEmpty_Block(cpu, len);
  vec.resize(len, value);
  return vec;
}

export function memoryFilled_Code(cpu: D, value: u64, len: usize): Pinned<Vec<u64>> {
  const vec = memoryEmpty_Code(cpu, len);
  vec.resize(len, value);
  return vec;
}

export function memoryFilled_I32(cpu: D, value: i32, len: usize): Pinned<Vec<i32>> {
  const vec = memoryEmpty_I32(cpu, len);
  vec.resize(len, value);
  return vec;
}

export function memoryFilled_U32(cpu: D, value: u32, len: usize): Pinned<Vec<u32>> {
  const vec = memoryEmpty_U32(cpu, len);
  vec.resize(len, value);
  return vec;
}

export function memoryFilled_U32s256(cpu: D, value: u32, len: usize): Pinned<Vec<u32>> {
  const vec = memoryEmpty_U32s256(cpu, len);
  vec.resize(len * 256, value);
  return vec;
}

export function memoryFilled_U32s544(cpu: D, value: u32, len: usize): Pinned<Vec<u32>> {
  const vec = memoryEmpty_U32s544(cpu, len);
  vec.resize(len * 544, value);
  return vec;
}

export function memoryFilled_U32s704(cpu: D, value: u32, len: usize): Pinned<Vec<u32>> {
  const vec = memoryEmpty_U32s704(cpu, len);
  vec.resize(len * 704, value);
  return vec;
}

export function memoryCopied_U8(cpu: D, items: Bytes): Pinned<Buf> {
  const vec = memoryEmpty_U8(cpu, items.length);
  vec.add(items);
  return vec;
}

export function zeroedArray_U3216384(cpu: D): Lasting<u32[]> {
  let result: Lasting<u32[]>;
  try {
    const all = tryZeroed_U32(cpu, 0x4000);
    if (all.length !== 16384) throw new ThrownVecU32(all);
    result = all.all();
  } catch (e) {
    if (!(e instanceof ThrownVecU32)) throw e;
    throw new ThrownAllocError(true);
  }
  return result;
}

/** Returns how many of `bytes` that is. */
export function appendWhatFits(cpu: D, output: Pinned<BorrowedBufU8>, bytes: Uint8Array): usize {
  const at = Math.min(bytes.length, output.buf.length - output.filled);
  const fits = bytes.subarray(0, at);
  const fits2 = fits;
  borrowedCursorAppend_U8(cpu, output, fits2);
  return fits2.length;
}
