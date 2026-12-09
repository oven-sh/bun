"use on demand";
import { encodeUtf16, textOf } from "../../../../rust/buf.ts";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { inCase } from "../../../../rust/texts.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ThrownDecodeUtf16Error } from "../../../common/records.ts";
import { cowDeref2 } from "../../alloc/borrow.ts";
import { fromUtf8Lossy } from "../../alloc/string.ts";
import { DecodeUtf16 } from "../../core/char/decode.ts";

export function startsWithKeyword(text: Bytes, keyword: Bytes): boolean {
  const start = fromUtf8Lossy(text.subarray(0, Math.min(text.length, 24)));
  const all = encodeUtf16(cowDeref2(start));
  const count = Math.min(all.length, 6);
  const start2 = pinned(new Vec<u16>());
  start2.reserve(count);
  for (let i = 0; i < count; i++) start2.push(all[i]);
  const iterator: Pinned<DecodeUtf16> = new DecodeUtf16(start2.all(), null);
  const vec = pinned(new Vec<u32>());
  for (let next: u32 | ThrownDecodeUtf16Error | null = iterator.next(); next !== null; next = iterator.next()) {
    let result: u32;
    try {
      if (next instanceof ThrownDecodeUtf16Error) throw next;
      result = next;
    } catch (e) {
      if (!(e instanceof ThrownDecodeUtf16Error)) throw e;
      result = 65533;
    }
    vec.push(result);
  }
  return isText(keyword, inCase(textOf(vec.all()), true));
}
