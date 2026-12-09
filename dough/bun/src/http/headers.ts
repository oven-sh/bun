"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import type { Headers } from "../http-types/etag.ts";
import { appendToHeaders } from "../http-types/mime-type.ts";

/**
 * Compute the ETag for `bytes` (xxhash64, hex-lowered, quoted) and append it as
 * an `etag` header. Re-exported from `bun_http_types` now that `Headers` is
 * the same type in both crates.
 */
export function appendEtag(bytes: Bytes, headers: Pinned<Headers>): void {
  "use inline";
  appendToHeaders(bytes, headers);
}
