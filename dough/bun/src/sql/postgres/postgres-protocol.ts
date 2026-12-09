"use on demand";
import { bytesOf32, listed } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { reversed } from "../../../rust/formatting.ts";
import { ch } from "dough";

function toBytes(n: u32): Bytes {
  return reversed(bytesOf32(n));
}

function tagLen(tag: u8, n: u32): Bytes {
  "use inline";
  const b = toBytes(n);
  return listed([tag, b[0], b[1], b[2], b[3]]);
}

export const CLOSE_COMPLETE: Bytes = tagLen(ch("3"), 4);
export const EMPTY_QUERY_RESPONSE: Bytes = tagLen(ch("I"), 4);
export const BIND_COMPLETE: Bytes = tagLen(ch("2"), 4);
export const PARSE_COMPLETE: Bytes = tagLen(ch("1"), 4);
export const NO_DATA: Bytes = tagLen(ch("n"), 4);
