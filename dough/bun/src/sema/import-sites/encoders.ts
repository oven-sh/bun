"use on demand";
"use among threads";
import { Buf, charIn } from "../../../rust/buf.ts";
import { type Bytes, bytesOf, cut, isAsciiAlphanumeric, upper } from "../../../rust/bytes.ts";
import { divCeil } from "../../../rust/integers.ts";
import { pinned } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { ch, latin1, letters } from "dough";
import { hexByteLower } from "../../bun-core/fmt.ts";
import { isValidUtf8 } from "../../bun-core/string/immutable.ts";

const DIGITS: Bytes = bytesOf("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/");
const DIGITS_AT_HAND: Inline<Bytes, 64> = DIGITS.slice();

export const ENCODERS: [[Bytes, (a: Bytes) => Pinned<Buf> | null], [Bytes, (a: Bytes) => Pinned<Buf> | null]] = [
  [letters("encodeURIComponent"), encodeUriComponent],
  [letters("btoa"), encodeBase64],
];

function encodeUriComponent(text: Bytes): Pinned<Buf> | null {
  if (!isValidUtf8(text)) return null;
  const encoded = pinned(new Buf(text.length));
  for (const byte of text) {
    let isMark: boolean;
    switch (byte) {
      case 45:
      case 95:
      case 46:
      case 33:
      case 126:
      case 42:
      case 39:
      case 40:
      case 41:
        isMark = true;
        break;
      default:
        isMark = false;
    }
    if (isAsciiAlphanumeric(byte) || isMark) {
      encoded.push(byte);
    } else {
      encoded.push(ch("%"));
      const all = hexByteLower(byte);
      encoded.pushAll(upper(all[0]), upper(all[1]));
    }
  }
  return encoded;
}

function encodeBase64(text: Bytes): Pinned<Buf> | null {
  if (!isUtf8(text)) return null;
  const text2 = latin1(text);
  const all = pinned(new Buf());
  let found: boolean = true;
  for (let next: usize = 0; next < text2.length;) {
    const char = charIn(text2, next);
    next = next + char[1];
    const x = char[0];
    if (x <= 255) all.push(x);
    if (x > 255) {
      found = false;
      break;
    }
  }
  const bytes = found ? all : null;
  if (bytes === null) return null;
  const encoded = pinned(new Buf(divCeil(bytes.length, 3) * 4));
  const count = Math.trunc((bytes.length + 3 - 1) / 3);
  for (let i = 0; i < count; i++) {
    const group = cut(bytes.room, i * 3, Math.min(i * 3 + 3, bytes.length));
    let sum: u32 = 0;
    for (const item of group) sum = ((sum << 8) | item) >>> 0;
    const word = (sum << (8 * (3 - group.length))) >>> 0;
    for (let place = 0; place < 4; place++) {
      encoded.push(place <= group.length ? DIGITS_AT_HAND[(word >>> (18 - 6 * place)) & 63] : ch("="));
    }
  }
  return encoded;
}
