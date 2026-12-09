// Made by tools/from-rust/bun.sh.
import type { Bytes } from "../../rust/bytes.ts";
import { filledFew } from "../../rust/vec.ts";

export function formatBases_36(extraBits: Bytes): Lasting<u32[]> {
  const bases: Lasting<u32[]> = filledFew<u32>(36, 0);
  let code: usize = 1 as usize;
  while (code < 36) {
    bases[code] = (bases[code - 1] + ((1 << extraBits[code - 1]) >>> 0)) >>> 0;
    code++;
  }
  return bases;
}

export function formatBases_53(extraBits: Bytes): Lasting<u32[]> {
  const bases: Lasting<u32[]> = filledFew<u32>(53, 0);
  let code: usize = 1 as usize;
  while (code < 53) {
    bases[code] = (bases[code - 1] + ((1 << extraBits[code - 1]) >>> 0)) >>> 0;
    code++;
  }
  return bases;
}
