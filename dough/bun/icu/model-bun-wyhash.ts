// Made by tools/from-rust/bun.sh.
import { Ref } from "../rust/core.ts";
import type { Bytes } from "../rust/bytes.ts";

export function oneShotHasherWrite(oneShotHasher: Ref<u32>, bytes: Bytes): void {
  "use inline";
  for (const byte of bytes) {
    oneShotHasher.value = Math.imul((oneShotHasher.value ^ byte) >>> 0, 0x1000193) >>> 0;
  }
}
