"use on demand";
import { type Bytes, bytesOf } from "../../rust/bytes.ts";

/** Const-construct from a MIME-type string literal (used by the `t!` macro). */
export function mimeTypeListFromMimeLiteral(s: string): string {
  return s;
}

export function mimeTypeListSlice(self: string): Bytes {
  return bytesOf(self);
}

// From src/http_types/mime_type_list_enum.rs:
// Hand-maintained; derived from `mime_type_list.txt`.
