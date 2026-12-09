"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { sumOf } from "../../../rust/zlib.ts";
import { i64 } from "dough";
import { CHECKSUM } from "../../tar/header.ts";

export function unsignedSum(h: Bytes): i64 {
  "use inline";
  return i64((((sumOf(h) - sumOf(h.subarray(CHECKSUM[0], CHECKSUM[1]))) >>> 0) + 0x100) >>> 0);
}
