// Made by tools/from-rust/bun.sh.
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { Buf } from "../../rust/buf.ts";
import { withRoom_U8 } from "./zstd-model-bun-zstd-encoder-vec.ts";

/** Replaces what is at `position`, and appends the rest, for which there is room. */
export function writeAt(cpu: D, vec: Pinned<Buf>, position: usize, bytes: Uint8Array): void {
  const over = Math.min(bytes.length, Math.max(vec.length - position, 0));
  if (over > 0) vec.room.set(bytes.subarray(0, over), position);
  vec.add(bytes.subarray(over));
}

export function zstdEncoderVecVecCopied_U8(cpu: D, from: Bytes): Pinned<Buf> {
  const vec = withRoom_U8(cpu, from.length);
  vec.add(from);
  return vec;
}
