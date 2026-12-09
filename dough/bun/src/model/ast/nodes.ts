"use on demand";
import { subarray } from "dough";
import type { InlinedEnumValueDecoded } from "../../ast/nodes.ts";

export function inlinedEnumValueEncode(decoded: InlinedEnumValueDecoded): InlinedEnumValueDecoded {
  return decoded;
}

export function truncate<T>(it: Lasting<T[]>, newLen: usize): Lasting<T[]> {
  "use inline";
  it = subarray(it, 0, newLen);
  return it;
}
