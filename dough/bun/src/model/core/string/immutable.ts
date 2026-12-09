"use on demand";
import { Buf, bytesOf16 } from "../../../../rust/buf.ts";
import { type Bytes, codePointWithReplacement } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { endOfEscapes, indexOfEscape } from "../../../../rust/highway.ts";
import { Vec, filled, pinned, vecOf } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { filenameStoreAppenderAppend } from "../../../ahead.ts";
import { pushCodepointUtf16 } from "../../../bun-core/index.ts";
import { convertUtf8ToUtf16InBuffer } from "../../../bun-core/string/immutable.ts";
import { ThrownToUTF16Error, ToUTF16Error } from "../../../bun-core/string/immutable/unicode.ts";
import type { BorrowedBuf } from "../io/borrowed-buf.ts";
import type { FilenameStoreAppender } from "../../../resolver/fs.ts";

export function stringOrTinyStringInitAppendIfNeeded(text: Bytes, to: Pinned<FilenameStoreAppender>): Bytes {
  "use inline";
  if (text.length > 31) return to.append(text);
  const buffer = pinned(Buf.of(text));
  return buffer.bytes();
}

export function stringOrTinyStringInitAppendIfNeeded_NetworkTaskFilenameStoreAppender(text: Bytes, to: Ref<true>): Bytes {
  if (text.length > 31) return filenameStoreAppenderAppend(to, text);
  const buffer = pinned(Buf.of(text));
  return buffer.bytes();
}

export function writeWtf8AsUtf16le(wtf8: Bytes, out: Pinned<BorrowedBuf<u8, Bytes>>): void {
  const units = pinned(vecOf(filled<u16>(wtf8.length, 0)));
  const len = convertUtf8ToUtf16InBuffer(units.all(), wtf8).length;
  const all = pinned(new Buf());
  for (let i = 0; i < len; i++) {
    for (const item of bytesOf16(units.room[i])) all.push(item);
  }
  out.appendU8(all.bytes());
}

export function ansiIteratorNext(self: Ref<Bytes>): Bytes | null {
  const all = self.value;
  let start: usize = 0;
  while (start < all.length && indexOfEscape(all, start) === start) {
    const after = endOfEscapes(all, start);
    if (after === start) {
      start++;
      break;
    }
    start = after;
  }
  const end = indexOfEscape(all, start);
  self.value = all.subarray(end);
  return start < all.length ? all.subarray(start, end) : null;
}

export function nonAsciiToUtf16Alloc(bytes: Bytes, failIfInvalid: boolean, sentinel: boolean): Vec<u16> {
  if (failIfInvalid && !isUtf8(bytes)) throw new ThrownToUTF16Error(ToUTF16Error.InvalidByteSequence);
  const out = pinned(new Vec<u16>());
  let i: usize = 0;
  while (i < bytes.length) {
    if (bytes[i] < 128) {
      out.push(bytes[i]);
      i++;
    } else {
      const [c, len]: [u32, u8] = codePointWithReplacement(bytes.subarray(i));
      pushCodepointUtf16(out, c);
      i += Math.max(len, 1);
    }
  }
  if (sentinel) out.push(0);
  return out.moved();
}
