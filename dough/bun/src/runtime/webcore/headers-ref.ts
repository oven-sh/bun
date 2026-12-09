"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { type BlobAny, anyContentType, anyHasContentTypeFromUser } from "./blob.ts";

/** `Some(ct)` only when the body has a *user-set* content-type. */
export function anyBlobContentType(b: BlobAny): Bytes | null {
  "use inline";
  if (anyHasContentTypeFromUser(b)) return anyContentType(b);
  return null;
}
