"use on demand";
import { zeros } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { Wide } from "../../../../rust/wide.ts";

const EXACT_SIZE_MATCHER_ZERO: Wide = new Wide(0n, 0n);
const EXACT_SIZE_MATCHER_MAX: Wide = new Wide(0xffffffffffffffffn, 0xffffffffn);

function exactSizeMatcherReadLe(buf: Bytes): Wide {
  "use inline";
  const tmp = zeros(16);
  tmp.set(buf);
  return Wide.load(tmp, 0);
}

/** `r#match` because `match` is a Rust keyword. */
export function exactSizeMatcherMatch(str: Bytes): Wide {
  const n = str.length;
  if (n >= 1 && n < 12) {
    // 1..=MAX_BYTES-1
    const tmp = zeros(12);
    // @memcpy(tmp[0..str.len], str); @memset(tmp[str.len..], 0);
    tmp.set(str);
    return exactSizeMatcherReadLe(tmp);
  }
  if (n === 12) return exactSizeMatcherReadLe(str);
  if (n === 0) return EXACT_SIZE_MATCHER_ZERO;
  return EXACT_SIZE_MATCHER_MAX;
}

export function exactSizeMatcherCase(str: Bytes): Wide {
  "use inline";
  if (str.length > 12) unreachable();
  const bytes = zeros(12);
  let i: usize = 0;
  while (i < str.length) {
    bytes[i] = str[i];
    i++;
  }
  return exactSizeMatcherReadLe(bytes);
}
