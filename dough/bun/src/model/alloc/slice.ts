"use on demand";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { pinned } from "../../../rust/vec.ts";

export function repeat(all: Bytes, n: usize): Buf {
  "use inline";
  const made = pinned(new Buf());
  for (let i = 0; i < n; i++) made.add(all);
  return made.moved();
}
