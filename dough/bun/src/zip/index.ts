"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";

export function append(out: Pinned<Buf>, bytes: Bytes): void {
  "use noinline";
  out.reserve(bytes.length);
  out.add(bytes);
}
