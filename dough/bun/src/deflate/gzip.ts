"use on demand";
import { bytesOf64, listed } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { u64, wrapU64 } from "dough";

const BYTES_31_139_8: Bytes = listed([31, 139, 8]);
export const HEADER_LEN: usize = 10;
export const TRAILER_LEN: usize = 8;
export const MAGIC_AND_METHOD: Bytes = BYTES_31_139_8;
export const HAS_HEADER_CRC: u8 = 1 << 1;
export const HAS_EXTRA: u8 = 1 << 2;
export const HAS_NAME: u8 = 1 << 3;
export const HAS_COMMENT: u8 = 1 << 4;
export const RESERVED: u8 = 224;
export const UNKNOWN_SYSTEM: u8 = 255;

/** With no name and no time. */
export function plainHeader(effort: u8, system: u8): Bytes {
  "use inline";
  const a = MAGIC_AND_METHOD[0];
  const b = MAGIC_AND_METHOD[1];
  const c = MAGIC_AND_METHOD[2];
  return listed([a, b, c, 0, 0, 0, 0, 0, effort, system]);
}

/** `len` is modulo 2^32. */
export function trailerFor(crc: u32, len: u32): Bytes {
  "use inline";
  return bytesOf64(u64(crc) | wrapU64(u64(len) << 32n));
}
