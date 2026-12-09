"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";

export function writeParts(out: Pinned<Buf>, parts: Lasting<Bytes[]>): void {
  "use inline";
  for (const part of parts) out.add(part);
}
