"use on demand";
import { bytesOf32 } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";

export const X86_64_TRAP: u8 = 244;
export const AARCH64_TRAP: Bytes = bytesOf32(0);
export const X86_64_BREAKPOINT: u8 = 204;
