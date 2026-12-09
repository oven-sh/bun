import { validUtf8 } from "../utf8.ts";
import { Buffer } from "./bytes.ts";
import { $Uint8Array } from "./typed.ts";

export const kMaxLength = 4294967296, kStringMaxLength = 2147483647;

export abstract class constants {
  static readonly MAX_LENGTH = kMaxLength;
  static readonly MAX_STRING_LENGTH = kStringMaxLength;
}

function withBytes<T>(input: T, use: (bytes: Uint8Array) => boolean): boolean {
  if ($classNameOf(input) === "Uint8Array" || $classNameOf(input) === "Buffer") return use(input);
  if ($classNameOf(input) === "ArrayBuffer") return use(input.$bytes);
  $leaveClosed("This is there for programs without types");
}

export function isUtf8<T>(input: T): boolean {
  return withBytes(input, bytes => validUtf8(bytes) !== null);
}

export function isAscii<T>(input: T): boolean {
  return withBytes(input, bytes => bytes.every(byte => byte < 128));
}

export function transcode(source: $Uint8Array, from: string, to: string): Buffer {
  const known = ["utf8", "utf-8", "ucs2", "ucs-2", "utf16le", "utf-16le", "latin1", "binary", "ascii"], most = to === "ascii" ? 127 : to === "latin1" || to === "binary" ? 255 : Infinity;
  check(known.includes(from) && known.includes(to) && (from !== "ascii" || isAscii(source)));
  return Buffer.from([...Buffer.$of(source.$items).toString(from)].map(c => (c.codePointAt(0)! > most ? "?" : c)).join(""), to);
}
