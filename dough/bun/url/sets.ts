"use dough";
"use on demand";
import { withLatin1, withUnits } from "dough";
import { asciiLength } from "../simd/utf8.ts";

/** What a byte is. The first seven are the sets of those that are escaped. */
export const enum Is {
  Control = 1,
  Fragment = 2,
  Query = 4,
  SpecialQuery = 8,
  Path = 16,
  User = 32,
  Form = 64,
  NotInHost = 128,
  NotInDomain = 256,
  InScheme = 512,
  /** A domain with these takes more than lower case. */
  Mapped = 1024,
  Dash = 2048,
  /** Where a segment of a path may end */
  Slash = 4096,
  /** In an authority */
  Delimiter = 8192,
}

export const classes = new Uint16Array(256);
export const lower = new Uint8Array(256);
/** 255 if it is no digit */
export const hexValues = new Uint8Array(256);
export const HEX = new Uint8Array([48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 65, 66, 67, 68, 69, 70]);

function mark(chars: string, bits: u16): void {
  for (let i = 0; i < chars.length; i++) classes[chars.charCodeAt(i) & 255] |= bits;
}

for (let c = 0; c < 256; c++) {
  const isLetter = (c | 32) >= 97 && (c | 32) <= 122 && c < 128;
  const isDigit = c >= 48 && c <= 57;
  lower[c] = isLetter ? c | 32 : c;
  hexValues[c] = isDigit ? c - 48 : isLetter && (c | 32) <= 102 ? (c | 32) - 87 : 255;
  if (c < 32 || c > 126) classes[c] |= 63;
  if (c <= 32 || c === 127) classes[c] |= Is.NotInDomain;
  if (c > 127) classes[c] |= Is.Mapped;
  if (isLetter || isDigit) classes[c] |= Is.InScheme;
  else if (c !== 42 && c !== 45 && c !== 46 && c !== 95) classes[c] |= Is.Form;
}
mark(' "<>`', Is.Fragment);
mark(' "#<>', Is.Query | Is.SpecialQuery);
mark("'", Is.SpecialQuery);
mark(' "#<>?`{}^', Is.Path | Is.User);
mark("/:;=@[\\]|", Is.User);
mark("\0\t\n\r #/:<>?@[\\]^|", Is.NotInHost | Is.NotInDomain);
mark("%", Is.NotInDomain | Is.Mapped);
mark("+-.", Is.InScheme);
mark("-", Is.Dash);
mark("/\\", Is.Slash | Is.Delimiter);
mark("@:[]", Is.Delimiter);

const encoder = new TextEncoder();

export function isPlainAscii(text: string): boolean {
  return withLatin1(text, bytes => asciiLength(bytes) === bytes.length) === true;
}

/** `use` is given the UTF-8, and has to leave it alone. */
export function reading<R>(text: string, isPlain: boolean, use: (bytes: Uint8Array) => R): R {
  return isPlain ? withUnits(text, use, () => use(encoder.encode(text))) : use(encoder.encode(text));
}

/** `%41` is `A`. It says how many bytes it has written to `out`, which is not shorter than `bytes`. */
export function unescape(bytes: Uint8Array, out: Uint8Array, plusIsSpace: boolean): usize {
  let n = 0;
  for (let i = 0; i < bytes.length && n < out.length; i++) {
    let c = bytes[i];
    if (c === 37 && i + 2 < bytes.length && (hexValues[bytes[i + 1]] | hexValues[bytes[i + 2]]) < 16) {
      c = (hexValues[bytes[i + 1]] * 16 + hexValues[bytes[i + 2]]) & 255;
      i += 2;
    } else if (c === 43 && plusIsSpace) {
      c = 32;
    }
    out[n++] = c;
  }
  return n;
}
