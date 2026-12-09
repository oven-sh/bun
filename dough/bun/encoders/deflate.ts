// Made by tools/from-rust/bun.sh.
import type { Bytes } from "../rust/bytes.ts";
import type { D } from "../highway/lanes.ts";

export function chunkAtMut_U824(cpu: D, items: Bytes, at: usize): Bytes | null {
  "use inline";
  if (!(items.length >= 24)) return null;
  if (at > items.length - 24) return null;
  return at <= items.length ? (items.length - at >= 24 ? items.subarray(at, at + 24) : null) : null;
}

/** Copies as many items as both have. Returns how many. */
export function copyPrefix_U8(cpu: D, to: Bytes, from: Uint8Array): usize {
  "use inline";
  const len = Math.min(to.length, from.length);
  to.set(from.subarray(0, len));
  return len;
}
