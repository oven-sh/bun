// Made by tools/from-rust/bun.sh.
import { load64, u64, wrapU64 } from "dough";
import { NOTHING } from "../../rust/bytes.ts";
import type { Bytes } from "../../rust/bytes.ts";
import type { D } from "../../highway/lanes.ts";
import { log32 } from "../../rust/integers.ts";
import { ThrownZstdDecoderErrorError, ZstdDecoderErrorError } from "./records-3.ts";

/** The 8 bytes of `src` from `start` on. Zeros follow its end. */
export function loadFrom(cpu: D, src: Bytes, start: usize): u64 {
  "use inline";
  if (start <= src.length && src.length - start >= 8) {
    const bytes: Bytes = src.subarray(start, start + 8);
    return load64(bytes, 0);
  }
  return loadFromPadded(cpu, src, start);
}

export function loadFromPadded(cpu: D, src: Bytes, start: usize): u64 {
  "use cold";
  const bytes: Bytes = start <= src.length ? src.subarray(start) : NOTHING;
  let sum: u64 = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) {
    sum = wrapU64(sum << 8n) | u64(bytes[i]);
  }
  return sum;
}

/** How many bits of `src` are below the mark that ends the stream at its end, which starts at byte `start`. */
export function bitsBelowMark(cpu: D, src: Bytes, start: usize): usize {
  "use inline";
  if (start <= src.length && src.length - start >= 1 && src[src.length - 1] >= 1) {
    const last = src[src.length - 1];
    return 8 * (src.length - 1) + log32(last);
  }
  throw new ThrownZstdDecoderErrorError(ZstdDecoderErrorError.CorruptionDetected);
}
