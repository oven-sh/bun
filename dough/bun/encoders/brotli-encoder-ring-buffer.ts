// Made by tools/from-rust/bun.sh.
import type { Bytes } from "../rust/bytes.ts";
import type { D } from "../highway/lanes.ts";
import { Window } from "./records-3.ts";

/** Before and after the end of the ring. */
export function windowParts(cpu: D, window: Window, position: usize, length: usize): [Bytes, Bytes] {
  const first = Math.min(length, ((~position & window.mask) >>> 0) + 1);
  return [
    window.bytes.subarray((position & window.mask) >>> 0, ((position & window.mask) >>> 0) + first),
    window.bytes.subarray(0, length - first),
  ];
}
