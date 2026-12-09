"use on demand";
import { type Bytes, codePointWithReplacement, startsWithText } from "../../../rust/bytes.ts";
import { fromU32 } from "../../../rust/integers.ts";

export function decode(bytes: Bytes): [u32 | null, usize] {
  if (bytes.length === 0) return [null, 0];
  const [c, count]: [u32, u8] = codePointWithReplacement(bytes);
  const fromU322 = fromU32(c);
  return [fromU322 !== null && (c !== 65533 || startsWithText(bytes, "\xef\xbf\xbd")) ? fromU322 : null, count];
}

export function decodeLast(bytes: Bytes): [u32 | null, usize] {
  if (bytes.length === 0) return [null, 0];
  let from: usize = bytes.length - 1;
  while (from > Math.max(bytes.length - 4, 0) && (bytes[from] & 192) === 128) from--;
  const found = decode(bytes.subarray(from));
  if (from + found[1] === bytes.length) return found;
  return [null, 1];
}
