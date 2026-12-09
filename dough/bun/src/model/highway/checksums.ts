"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { crc32Of } from "../../../rust/zlib.ts";

export function crc32(crc: u32, bytes: Bytes): u32 {
  return crc32Of(crc, bytes);
}
