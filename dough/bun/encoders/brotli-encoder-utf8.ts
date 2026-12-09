// Made by tools/from-rust/bun.sh.
import type { Bytes } from "../rust/bytes.ts";
import type { D } from "../highway/lanes.ts";
import { zeros } from "../rust/buf.ts";
import { textLength } from "../highway/brotli/text.ts";
import { IS_MOSTLY_UTF8_BATCH } from "./constants.ts";

/** Whether more than three quarters of a sample are text in UTF-8. */
export function isMostlyUtf8(cpu: D, parts: [Bytes, Bytes]): boolean {
  "use noinline";
  let valid: usize = 0 as usize;
  let seen: usize = 0 as usize;
  const step = Math.max(IS_MOSTLY_UTF8_BATCH, 0 + Math.trunc((parts[0].length + parts[1].length) / 128));
  const all: Lasting<Bytes[]> = [parts[0], parts[1]];
  for (const part of all) {
    const end = part.length;
    for (let start = 0; start < end; start += step) {
      const padded: Bytes = zeros(51);
      const rest = part.subarray(start);
      const rest2 = rest;
      let x: Bytes;
      if (rest2.length >= 51) {
        x = rest2.subarray(0, 51);
      } else {
        padded.set(rest2);
        x = padded;
      }
      const more = textLength(cpu, x);
      valid += more;
      seen += Math.min(IS_MOSTLY_UTF8_BATCH, rest2.length);
    }
  }
  return valid * 4 > seen * 3;
}
