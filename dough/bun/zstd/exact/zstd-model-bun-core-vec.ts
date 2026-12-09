// Made by tools/from-rust/bun.sh.
import { hasRoomFor } from "dough";
import type { D } from "../../highway/lanes.ts";
import { Buf } from "../../rust/buf.ts";
import { Vec } from "../../rust/vec.ts";
import { zeroedBytes, zeroedWords } from "../../rust/spare.ts";
import { ThrownAllocError } from "./records-3.ts";

export function tryZeroed_U32(cpu: D, len: usize): Pinned<Vec<u32>> {
  if (len * 4 > 0x1fffffffc || !hasRoomFor(len * 4)) throw new ThrownAllocError(true);
  return zeroedWords(len);
}

export function tryZeroed_U32s2(cpu: D, len: usize): Pinned<Vec<u32>> {
  if (len * 8 > 0x1fffffffc || !hasRoomFor(len * 8)) throw new ThrownAllocError(true);
  return zeroedWords(2 * len);
}

export function tryZeroed_U8(cpu: D, len: usize): Pinned<Buf> {
  if (len * 1 > 0x1fffffffc || !hasRoomFor(len * 1)) throw new ThrownAllocError(true);
  return zeroedBytes(len);
}
