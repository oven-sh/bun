// Made by tools/from-rust/bun.sh.
import type { Bytes } from "../rust/bytes.ts";
import { indexOfChar } from "../rust/buf.ts";
import { ThrownFromBytesUntilNulError } from "./records-11.ts";

export function fromBytesUntilNul(bytes: Bytes): Bytes {
  "use inline";
  const x: usize | null = indexOfChar(bytes, 0);
  if (x === null) throw new ThrownFromBytesUntilNulError(true);
  return bytes.subarray(0, x);
}
