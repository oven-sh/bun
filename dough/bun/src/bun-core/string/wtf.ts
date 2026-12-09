"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { elementLengthLatin1IntoUtf8, elementLengthUtf16IntoUtf8, toUtf8Alloc, toUtf8FromLatin1 } from "../index.ts";
import { type Utf8Bytes, Utf8BytesKind } from "./index.ts";
import type { WTFStringImplStruct } from "../../model/alloc.ts";

/**
 * Borrows the impl's own bytes when 8-bit all-ASCII (no ref taken);
 * transcodes otherwise.
 */
export function wtfStringImplStructToUtf8(self: Pinned<WTFStringImplStruct>): Utf8Bytes {
  "use inline";
  if (self.is8bit()) {
    const utf82 = toUtf8FromLatin1(self.bytes);
    if (utf82 !== null) return { kind: Utf8BytesKind.Owned, value: utf82 };
    return { kind: Utf8BytesKind.Borrowed, value: self.bytes };
  }
  return { kind: Utf8BytesKind.Owned, value: toUtf8Alloc(self.utf16Slice()) };
}

export function wtfStringImplStructUtf8ByteLength(self: Pinned<WTFStringImplStruct>): usize {
  if (self.is8bit()) {
    const input = self.bytes;
    // latin1→utf8 length: each high byte becomes 2 utf8 bytes.
    if (input.length !== 0) return elementLengthLatin1IntoUtf8(input);
    return 0;
  }
  const input = self.utf16Slice();
  if (input.length !== 0) return elementLengthUtf16IntoUtf8(input);
  return 0;
}

/** Caller must ensure that the string is 8-bit and ASCII. */
export function wtfStringImplStructUtf8Slice(self: Pinned<WTFStringImplStruct>): Bytes {
  return self.rawBytes(self.getLength());
}
