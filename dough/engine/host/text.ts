"use dough";
import { Filling, flat, hasRoomFor, latin1, staleBytes, storeLatin1, storeUtf16, utf8Length, wideUtf16, withLatin1, withUnits } from "dough";
import { decodeLoosely, Digits } from "../../bun/simd/base64.ts";
import { decodeHex, spacedHexText } from "../../bun/simd/hex.ts";
import { indexOf, lastIndexOf, sameLength } from "../../bun/simd/scan.ts";
import { asciiLength, widen, withoutHighBits, isUtf8 } from "../../bun/simd/utf8.ts";
import { decodedLength, encodeBase64, encodeHex } from "../builtins/base64.ts";
import * as E from "../index.ts";
import { JSObject } from "../index.ts";
import type { JS } from "../index.ts";
import { allocationFailed, outOfMemory, tooLong } from "./limits.ts";
import { bytesOf, expose, integer, text } from "./system.ts";
import { hastenBuffers, usualBuffer } from "./buffers.ts";

/** As buffer.js numbers them. */
export const enum Encoding {
  Utf8,
  Utf16,
  Latin1,
  Ascii,
  Base64,
  Base64Url,
  Hex,
}

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

function lowBytes(s: string): Uint8Array {
  const copy = withLatin1(s, bytes => bytes.slice());
  if (copy !== null) return copy;
  const out = staleBytes(s.length);
  storeLatin1(out, 0, s);
  return out;
}

function fromDigits(s: string, how: Encoding, out: Uint8Array): int {
  const use = (text: Uint8Array): int => (how === Encoding.Hex ? decodeHex(text, out) : decodeLoosely(text, out));
  return withLatin1(s, use) ?? use(lowBytes(s));
}

export function encode(given: string, how: Encoding): Uint8Array {
  if (given.length > 65536 && !hasRoomFor(given.length * 4)) throw outOfMemory();
  const s = flat(given);
  if (how === Encoding.Utf8) return encoder.encode(s);
  if (how === Encoding.Latin1 || how === Encoding.Ascii) return lowBytes(s);
  const out = staleBytes(how === Encoding.Utf16 ? s.length * 2 : how === Encoding.Hex ? s.length >> 1 : decodedLength(s));
  const written = how === Encoding.Utf16 ? storeUtf16(out, 0, s) : fromDigits(s, how, out);
  return written < out.length ? out.slice(0, written) : out;
}

/** As much as there is room for, and no part of a character. */
export function encodeInto(given: string, how: Encoding, out: Uint8Array): int {
  const s = flat(given);
  if (how === Encoding.Utf8) return encoder.encodeInto(s, out).written;
  if (how === Encoding.Utf16) return storeUtf16(out, 0, s.slice(0, out.length >> 1));
  return how >= Encoding.Base64 ? fromDigits(s, how, out) : storeLatin1(out, 0, s.slice(0, out.length));
}

export function decode(bytes: Uint8Array, how: Encoding): string {
  const isBase64 = how === Encoding.Base64 || how === Encoding.Base64Url;
  if ((isBase64 ? Math.ceil(bytes.length / 3) * 4 : bytes.length * (how === Encoding.Hex ? 2 : 1)) > E.MAX_STRING_LENGTH) throw tooLong();
  if (bytes.length > 65536 && !hasRoomFor(bytes.length * 2)) throw allocationFailed();
  if (how === Encoding.Utf8) return decoder.decode(bytes);
  if (how === Encoding.Latin1) return latin1(bytes);
  if (how === Encoding.Base64) return encodeBase64(bytes, Digits.Standard, true);
  if (how === Encoding.Base64Url) return encodeBase64(bytes, Digits.Url, false);
  if (how === Encoding.Utf16) return wideUtf16(bytes);
  if (how === Encoding.Hex) return encodeHex(bytes);
  return withoutHighBits(bytes);
}

export function compare(a: Uint8Array, b: Uint8Array): int {
  "use inline";
  const n = sameLength(a, b);
  if (n < a.length && n < b.length) return a[n] < b[n] ? -1 : 1;
  return a.length < b.length ? -1 : a.length > b.length ? 1 : 0;
}

/** Undefined unless it is a plain list of buffers and views */
function joined(list: JS, asBytes: boolean): JS {
  if (!(list instanceof E.JSArray) || !E.iteratesPlainly(list) || list.elems.length !== list.length) return undefined;
  const parts = list.elems.slice();
  let sum = 0;
  for (const part of parts) {
    if (!(part instanceof E.BufferView || part instanceof E.BufferObject) || part.block.isDetached) return undefined;
    sum += bytesOf(part, "part").length;
  }
  if (sum > E.MAX_BYTE_LENGTH) return undefined;
  const all = new Filling(E.byteCount(sum));
  for (const part of parts) if (part instanceof JSObject) all.add(bytesOf(part, "part").subarray(0, all.room));
  const block = E.blockOf(all.take());
  return asBytes ? E.newBytes(block) : E.newBuffer(block);
}

function encodingOf(v: JS): Encoding {
  return integer(v, "encoding", Encoding.Utf8, Encoding.Hex) as Encoding;
}

function substitute<T extends Uint8Array | Uint16Array>(from: T, out: Uint8Array, most: int): int {
  let o = 0;
  for (let i = 0; i < from.length && o < out.length; i++) {
    const c = from[i];
    out[o++] = c > most ? 63 : c & 255;
    if ((c & 0xfc00) === 0xd800 && i + 1 < from.length && (from[i + 1] & 0xfc00) === 0xdc00) i++;
  }
  return o;
}

export function exposeText(b: JSObject): void {
  expose(b, "hastenBuffers", 3, (self, args) => void hastenBuffers(E.toObject(args.at(0)), E.toObject(args.at(1)), E.toObject(args.at(2))));
  expose(b, "usualBuffer", 3, (self, args) => usualBuffer(args.at(0), args.at(1), args.at(2)));
  expose(b, "encode", 2, (self, args) => E.newBuffer(E.blockOf(encode(text(args.at(0), "string"), encodingOf(args.at(1))))));
  expose(b, "encodeInto", 5, (self, args) => {
    const how = encodingOf(args.at(4));
    const s = text(args.at(0), "string");
    const offset = integer(args.at(2), "offset", 0, bytesOf(args.at(1), "buffer").length);
    const length = integer(args.at(3), "length", 0, E.MAX_BYTE_LENGTH);
    return encodeInto(s, how, bytesOf(args.at(1), "buffer").subarray(offset, offset + length));
  });
  expose(b, "decode", 4, (self, args) => {
    const start = integer(args.at(1), "start", 0, E.MAX_BYTE_LENGTH);
    const end = integer(args.at(2), "end", 0, E.MAX_BYTE_LENGTH);
    const how = encodingOf(args.at(3));
    return decode(bytesOf(args.at(0), "buffer").subarray(start, end), how);
  });
  expose(b, "spacedHex", 2, (self, args) => {
    const end = integer(args.at(1), "end", 0, E.MAX_BYTE_LENGTH), bytes = bytesOf(args.at(0), "buffer").subarray(0, end);
    if (bytes.length * 3 > E.MAX_STRING_LENGTH) throw tooLong();
    if (bytes.length > 65536 && !hasRoomFor(bytes.length * 3)) throw allocationFailed();
    return spacedHexText(bytes);
  });
  expose(b, "staleBytes", 1, (self, args) => E.newBytes(E.blockOf(staleBytes(E.byteCount(integer(args.at(0), "size", 0, E.MAX_BYTE_LENGTH))))));
  expose(b, "joined", 2, (self, args) => joined(args.at(0), args.at(1) === true));
  expose(b, "utf8Length", 1, (self, args) => utf8Length(text(args.at(0), "string")));
  expose(b, "widened", 1, (self, args) => {
    const out = staleBytes(E.byteCount(bytesOf(args.at(0), "source").length * 2));
    widen(bytesOf(args.at(0), "source"), out);
    return E.newBytes(E.blockOf(out));
  });
  expose(b, "substituted", 2, (self, args) => {
    const s = text(args.at(0), "string"), most = args.at(1) === true ? 127 : 255, out = staleBytes(s.length);
    const size = withUnits(s, bytes => substitute(bytes, out, most), units => substitute(units, out, most));
    return E.newBytes(E.blockOf(size === out.length ? out : out.slice(0, size)));
  });
  expose(b, "isUtf8", 1, (self, args) => isUtf8(bytesOf(args.at(0), "input")));
  expose(b, "isAscii", 1, (self, args) => asciiLength(bytesOf(args.at(0), "input")) === bytesOf(args.at(0), "input").length);
  expose(b, "compareBytes", 2, (self, args) => compare(bytesOf(args.at(0), "buf1"), bytesOf(args.at(1), "buf2")));
  expose(b, "findBytes", 6, (self, args) => {
    const unit = args.at(5) === 2 ? 2 : 1;
    const whole = (n: int): int => n - (n % unit);
    const from = whole(integer(args.at(2), "byteOffset", 0, E.MAX_BYTE_LENGTH));
    const end = integer(args.at(4) ?? E.MAX_BYTE_LENGTH, "end", 0, E.MAX_BYTE_LENGTH);
    const all = bytesOf(args.at(0), "buffer");
    const value = bytesOf(args.at(1), "value");
    const within = all.subarray(0, whole(Math.min(end, all.length)));
    const what = value.subarray(0, whole(value.length));
    return E.toBoolean(args.at(3)) ? indexOf(within, what, from, unit) : lastIndexOf(within, what, from, unit);
  });
}
