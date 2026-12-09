"use on demand";
import { USIZE_MAX } from "../../../rust/core.ts";
import { saturatingAddUsize } from "../../../rust/formatting.ts";
import { int, u64 } from "dough";
import { BLOCK_LEN_MAX } from "../decoder/format.ts";

function worstCaseLen(len: usize): usize {
  "use inline";
  const margin = int(u64(Math.max(BLOCK_LEN_MAX - len, 0)) >> 11n);
  return saturatingAddUsize(saturatingAddUsize(len, int(u64(len) >> 8n)), margin);
}

/** The room that `compress` can need for `len` bytes. `null` if that is too many. */
export function compressBound(len: usize): usize | null {
  "use inline";
  return len < TOO_MANY ? worstCaseLen(len) : null;
}

const TOO_MANY: usize = USIZE_MAX;

// From src/zstd/encoder/lib.rs:
// The zstd encoder. Derived from zstd 1.5.7 (LICENSE.md), whose parameters it takes.
