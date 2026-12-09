"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { letters } from "dough";
import { eqlCaseInsensitiveAsciiCheckLength } from "../bun-core/index.ts";

export const enum Encoding {
  Identity,
  Gzip,
  Deflate,
  Brotli,
  Zstd,
  Chunked,
}

/** Parses one case-insensitive coding token (RFC 9110 §8.4.1 / RFC 9112 §7); `null` if unrecognized. */
export function encodingFromToken(token: Bytes): Encoding | null {
  if (eqlCaseInsensitiveAsciiCheckLength(token, letters("gzip")) || eqlCaseInsensitiveAsciiCheckLength(token, letters("x-gzip")))
    return Encoding.Gzip;
  if (eqlCaseInsensitiveAsciiCheckLength(token, letters("deflate"))) return Encoding.Deflate;
  if (eqlCaseInsensitiveAsciiCheckLength(token, letters("br"))) return Encoding.Brotli;
  if (eqlCaseInsensitiveAsciiCheckLength(token, letters("zstd"))) return Encoding.Zstd;
  if (eqlCaseInsensitiveAsciiCheckLength(token, letters("identity"))) return Encoding.Identity;
  if (eqlCaseInsensitiveAsciiCheckLength(token, letters("chunked"))) return Encoding.Chunked;
  return null;
}

export function encodingIsCompressed(self: Encoding): boolean {
  "use inline";
  if (self === Encoding.Brotli || self === Encoding.Gzip || self === Encoding.Deflate || self === Encoding.Zstd) return true;
  return false;
}
