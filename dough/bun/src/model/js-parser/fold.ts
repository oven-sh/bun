"use on demand";
import { isAscii } from "../../../rust/highway.ts";
import type { EString } from "../../ast/e.ts";
import { len } from "../ast/e.ts";

export function eStringJavascriptLength(s: Pinned<EString>): u32 | null {
  "use inline";
  return s.ropeLen > 0 || s.isUtf16 || isAscii(s.data) ? len(s) >>> 0 : null;
}
