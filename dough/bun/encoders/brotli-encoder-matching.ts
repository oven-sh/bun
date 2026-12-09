// Made by tools/from-rust/bun.sh.
import { kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import type { D } from "../highway/lanes.ts";
import { zeros } from "../rust/buf.ts";

export function bytesAt_8(cpu: D, data: Bytes, at: usize): Bytes {
  "use inline";
  const to = at + 8;
  return kept(to - at === 8 ? data.subarray(at, to) : zeros(8));
}
