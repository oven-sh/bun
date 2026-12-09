// Made by tools/from-rust/bun.sh.
import { hasRoomFor } from "dough";
import type { D } from "../../highway/lanes.ts";
import { Buf } from "../../rust/buf.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { reserveExactlyU8 } from "../../rust/spare.ts";
import { Candidate } from "./records.ts";
import { Mark } from "./records-2.ts";
import { ThrownZstdDecoderErrorError, ZstdDecoderErrorError } from "./records-3.ts";

export function withRoom_U8(cpu: D, capacity: usize): Pinned<Buf> {
  if (!hasRoomFor(capacity * 1)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.MemoryAllocation);
  const vec = pinned(new Buf());
  reserveExactlyU8(vec, capacity);
  return vec;
}

export function makeRoom_Candidate(cpu: D, vec: Pinned<Vec<Candidate>>, capacity: usize): void {
  if (capacity > vec.capacity()) {
    const bytes = Math.max(capacity, 2 * vec.capacity()) * 12;
    if (bytes > 0x1fffffffc || !hasRoomFor(bytes)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.MemoryAllocation);
    vec.reserve(capacity - vec.length);
  }
}

export function makeRoom_Mark(cpu: D, vec: Pinned<Vec<Pinned<Mark>>>, capacity: usize): void {
  if (capacity > vec.capacity()) {
    const bytes = Math.max(capacity, 2 * vec.capacity()) * 0x810;
    if (bytes > 0x1fffffffc || !hasRoomFor(bytes)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.MemoryAllocation);
    vec.reserve(capacity - vec.length);
  }
}

export function makeRoom_Sequence(cpu: D, vec: Pinned<Vec<u32>>, capacity: usize): void {
  if (capacity > Math.trunc(vec.capacity() / 3)) {
    const bytes = Math.max(capacity, 2 * Math.trunc(vec.capacity() / 3)) * 12;
    if (bytes > 0x1fffffffc || !hasRoomFor(bytes)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.MemoryAllocation);
    vec.reserve((capacity - Math.trunc(vec.length / 3)) * 3);
  }
}

export function makeRoom_U32(cpu: D, vec: Pinned<Vec<u32>>, capacity: usize): void {
  if (capacity > vec.capacity()) {
    const bytes = Math.max(capacity, 2 * vec.capacity()) * 4;
    if (bytes > 0x1fffffffc || !hasRoomFor(bytes)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.MemoryAllocation);
    vec.reserve(capacity - vec.length);
  }
}

export function makeRoom_U32s3(cpu: D, vec: Pinned<Vec<u32>>, capacity: usize): void {
  if (capacity > Math.trunc(vec.capacity() / 3)) {
    const bytes = Math.max(capacity, 2 * Math.trunc(vec.capacity() / 3)) * 12;
    if (bytes > 0x1fffffffc || !hasRoomFor(bytes)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.MemoryAllocation);
    vec.reserve((capacity - Math.trunc(vec.length / 3)) * 3);
  }
}

export function makeRoom_U8(cpu: D, vec: Pinned<Buf>, capacity: usize): void {
  if (capacity > vec.room.length) {
    const bytes = Math.max(capacity, 2 * vec.room.length) * 1;
    if (bytes > 0x1fffffffc || !hasRoomFor(bytes)) throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.MemoryAllocation);
    vec.reserve(capacity - vec.length);
  }
}
