// Made by tools/from-rust/bun.sh.
import { hasRoomFor, u64 } from "dough";
import type { D } from "../highway/lanes.ts";
import { Buf } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { resizeRows } from "../rust/grids.ts";
import { LOANS_i32, LOANS_u16, LOANS_u32 } from "../rust/loans.ts";
import { BorrowedBufU8 } from "./records.ts";
import { ThrownAllocError } from "./records-3.ts";

export function appendWith_U8BoolFn(cpu: D, v: Pinned<Buf>, max: usize, fill: (a: Pinned<BorrowedBufU8>) => boolean): boolean {
  const len = v.length;
  v.lengthen(max);
  const buf = pinned(new BorrowedBufU8(v.room.subarray(len, v.length), 0));
  const result = fill(buf);
  const filled2 = buf.filled;
  v.truncate(len + filled2);
  return result;
}

export function tryZeroed_I32(cpu: D, len: usize): Pinned<Vec<i32>> {
  if (!hasRoomFor(len * 4)) throw new ThrownAllocError(true);
  const all = pinned(new Vec<i32>());
  LOANS_i32.lend(all, len, 0);
  all.resize(len, 0);
  return all;
}

export function tryZeroed_U16(cpu: D, len: usize): Pinned<Vec<u16>> {
  if (!hasRoomFor(len * 2)) throw new ThrownAllocError(true);
  const all = pinned(new Vec<u16>());
  LOANS_u16.lend(all, len, 0);
  all.resize(len, 0);
  return all;
}

export function tryZeroed_U16s2(cpu: D, len: usize): Pinned<Vec<u16>> {
  if (!hasRoomFor(len * 4)) throw new ThrownAllocError(true);
  const all = pinned(new Vec<u16>());
  const parts: [u16, u16] = [0, 0];
  resizeRows(all, len * 2, [parts[0], parts[1]]);
  return all;
}

export function tryZeroed_U32(cpu: D, len: usize): Pinned<Vec<u32>> {
  if (!hasRoomFor(len * 4)) throw new ThrownAllocError(true);
  const all = pinned(new Vec<u32>());
  LOANS_u32.lend(all, len, 0);
  all.resize(len, 0);
  return all;
}

export function tryZeroed_U64(cpu: D, len: usize): Pinned<Vec<u64>> {
  if (!hasRoomFor(len * 8)) throw new ThrownAllocError(true);
  const all = pinned(new Vec<u64>());
  all.resize(len, 0n);
  return all;
}

export function tryZeroed_U8(cpu: D, len: usize): Pinned<Buf> {
  if (!hasRoomFor(len * 1)) throw new ThrownAllocError(true);
  const all = pinned(new Buf());
  all.resize(len, 0);
  return all;
}
