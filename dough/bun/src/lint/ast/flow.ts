"use on demand";
"use among threads";
import { NOTHING, cut } from "../../../rust/bytes.ts";
import type { File } from "../runner.ts";
import { Span } from "../span.ts";
import { tokenLen } from "../tokens/index.ts";

/** The token that starts at `start`. */
export function flowTokenSpanAt(self: File, start: u32): Span {
  "use inline";
  const rest = start <= self.hir.text.length ? cut(self.hir.text, start) : NOTHING;
  return Span.new(start, (start + (tokenLen(rest) >>> 0)) >>> 0);
}
