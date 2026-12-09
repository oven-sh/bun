// Made by tools/from-rust/bun.sh.
import type { Bytes } from "../rust/bytes.ts";
import { Buf, indexOfChar } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import { ThrownNulError } from "./records-11.ts";

export function newCString_U8s(bytes: Bytes): Bytes {
  "use inline";
  const bytes2 = pinned(Buf.of(bytes));
  const at: usize | null = indexOfChar(bytes2.bytes(), 0);
  if (at !== null) throw new ThrownNulError(at);
  bytes2.push(0);
  return bytes2.bytes();
}
