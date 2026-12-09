"use on demand";
import { twoBytes } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { MAGIC_AND_METHOD } from "../deflate/gzip.ts";

export const MIN_WINDOW_BITS: u8 = 8;
export const MAX_WINDOW_BITS: u8 = 15;
export const GZIP_ID: Bytes = twoBytes(MAGIC_AND_METHOD[0], MAGIC_AND_METHOD[1]);

/** The only compression method of both containers. */
export const DEFLATE_METHOD: u8 = MAGIC_AND_METHOD[2];

export const ZLIB_HEADER_DIVISOR: u16 = 31;
export const MAX_STORED_LEN: usize = 0xffff;
