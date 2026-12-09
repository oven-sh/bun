// Made by tools/from-rust/bun.sh.
import { int, u64 } from "dough";
import type { D } from "../../highway/lanes.ts";
import { saturatingAddUsize } from "../../rust/formatting.ts";
import { BLOCK_LEN_MAX } from "./constants.ts";

export function worstCaseLen(cpu: D, len: usize): usize {
  const margin = int(u64(Math.max(BLOCK_LEN_MAX - len, 0)) >> 11n);
  return saturatingAddUsize(saturatingAddUsize(len, int(u64(len) >> 8n)), margin);
}
