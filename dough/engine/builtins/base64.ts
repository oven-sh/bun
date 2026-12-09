"use dough";
import { withLatin1 } from "dough";
import { decodeGroups, Digits, digitValue, encodedLength, encodedText } from "../../bun/simd/base64.ts";
import * as Hex from "../../bun/simd/hex.ts";
import * as E from "../index.ts";
import { Elem, JSObject, method, P, realm, throwType, TypedArray } from "../index.ts";
import type { JS } from "../index.ts";

const PAD = 61;

export function encodeBase64(bytes: Uint8Array, by: Digits, pads: boolean): string {
  const length = encodedLength(bytes.length, pads);
  if (E.byteCount(length) > E.MAX_STRING_LENGTH) E.throwRange("Out of memory");
  return encodedText(bytes, length, by);
}

export class Decoded implements Value {
  constructor(
    readonly read: int,
    readonly written: int,
    readonly failed: boolean,
  ) {}
}

export const enum LastChunk {
  Loose,
  Strict,
  Stop,
}

function afterSpaces(s: string, from: int): int {
  let i = from;
  for (; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c !== 32 && c !== 9 && c !== 10 && c !== 12 && c !== 13) break;
  }
  return i;
}

/** `FromBase64`. It stops when `out` is full, unless that `holdsAll`. */
export function decodeBase64(s: string, by: Digits, last: LastChunk, out: Uint8Array, holdsAll: boolean): Decoded {
  const most = holdsAll ? E.MAX_BYTE_LENGTH : out.length;
  let read = 0;
  let written = 0;
  let chunk = 0;
  let count = 0;
  for (let i = 0; ; ) {
    if (count === 0) {
      const from = i, to = out.subarray(written);
      const groups = withLatin1(s, bytes => decodeGroups(bytes.subarray(from), to, by)) ?? 0;
      i += groups * 4;
      written += groups * 3;
      if (groups > 0) read = i;
      if (written === most) return new Decoded(read, written, false);
    }
    i = afterSpaces(s, i);
    const isPadded = i < s.length && s.charCodeAt(i) === PAD;
    if (i === s.length) {
      if (count === 0) return new Decoded(i, written, false);
      if (last !== LastChunk.Loose || count === 1) return new Decoded(read, written, last !== LastChunk.Stop);
    } else if (isPadded) {
      if (count < 2) return new Decoded(read, written, true);
      i = afterSpaces(s, i + 1);
      if (count === 2 && i === s.length) return new Decoded(read, written, last !== LastChunk.Stop);
      if (count === 2 && s.charCodeAt(i) === PAD) i = afterSpaces(s, i + 1);
      if (i < s.length || (last === LastChunk.Strict && (chunk & (count === 2 ? 15 : 3)) !== 0)) return new Decoded(read, written, true);
    }
    if (i === s.length) {
      out[written] = chunk >> (count === 2 ? 4 : 10);
      if (count === 3) out[written + 1] = chunk >> 2;
      return new Decoded(i, written + count - 1, false);
    }
    const value = digitValue(s.charCodeAt(i++), by);
    if (value > 63) return new Decoded(read, written, true);
    if (count >= 2 && most - written === count - 1) return new Decoded(read, written, false);
    chunk = (chunk << 6) | value;
    if (++count < 4) continue;
    out[written++] = chunk >> 16;
    out[written++] = chunk >> 8;
    out[written++] = chunk;
    chunk = 0;
    count = 0;
    read = i;
  }
}

/** Exact if `s` has no spaces, else more. */
export function decodedLength(s: string): int {
  let n: int = s.length;
  while (n > 0 && s.charCodeAt(n - 1) === PAD) n--;
  return Math.trunc((n * 3) / 4);
}

export function encodeHex(bytes: Uint8Array): string {
  if (E.byteCount(bytes.length * 2) > E.MAX_STRING_LENGTH) E.throwRange("Out of memory");
  return Hex.hexText(bytes);
}

function decodeHex(s: string, out: Uint8Array): Decoded {
  if (s.length % 2 !== 0) return new Decoded(0, 0, true);
  const n = withLatin1(s, text => Hex.decodeHex(text, out)) ?? Hex.decodeHex(new TextEncoder().encode(s), out);
  return new Decoded(n * 2, n, n * 2 < s.length && n < out.length);
}

function thisBytes(self: JS, name: string, writes: boolean): TypedArray {
  if (!(self instanceof TypedArray) || self.kind !== Elem.U8) throwType(name + " requires that |this| be a Uint8Array");
  if (writes && self.block.isImmutable) throwType("The buffer is immutable");
  return self;
}

function expectText(name: string, v: JS): string {
  if (typeof v !== "string") throwType(name + " requires a string");
  return v;
}

function option(asker: string, options: JS, name: Atom): JS {
  if (options instanceof JSObject) return options.getProp(name);
  return options === undefined ? undefined : throwType(asker + " requires that options be an object");
}

function alphabetOf(asker: string, options: JS): Digits {
  const name = option(asker, options, "alphabet");
  if (name !== undefined && name !== "base64" && name !== "base64url") throwType(asker + ' requires that alphabet be "base64" or "base64url"');
  return name === "base64url" ? Digits.Url : Digits.Standard;
}

function lastChunkOf(asker: string, options: JS): LastChunk {
  const name = option(asker, options, "lastChunkHandling");
  if (name === undefined || name === "loose") return LastChunk.Loose;
  if (name === "strict") return LastChunk.Strict;
  if (name !== "stop-before-partial") throwType(asker + ' requires that lastChunkHandling be "loose", "strict", or "stop-before-partial"');
  return LastChunk.Stop;
}

function notHex(holder: string, name: string, text: string): never {
  if (text.length % 2 !== 0) E.throwSyntax(holder + name + " requires a string of even length");
  E.throwSyntax("Uint8Array.prototype." + name + ' requires a string containing only "0123456789abcdefABCDEF"');
}

function progress(d: Decoded): JSObject {
  const o = E.objectWith("read", d.read);
  o.append("written", d.written, P.All);
  return o;
}

/** Null if it is none */
export function bytesOfBase64(text: string): Uint8Array | null {
  const out = new Uint8Array(decodedLength(text));
  const d = decodeBase64(text, Digits.Standard, LastChunk.Loose, out, true);
  return d.failed ? null : out.slice(0, d.written);
}

export function installBase64(): void {
  const c = realm.typedConstructors[Elem.U8];
  const proto = realm.typedShapes[Elem.U8].proto!;
  method(c, "fromBase64", 1, (self, args) => {
    const name = "Uint8Array.fromBase64";
    const text = expectText(name, args.at(0));
    const by = alphabetOf(name, args.at(1));
    const last = lastChunkOf(name, args.at(1));
    const out = new Uint8Array(decodedLength(text));
    const d = decodeBase64(text, by, last, out, true);
    if (d.failed) E.throwSyntax(name + " requires a valid base64 string");
    return E.newBytes(E.blockOf(d.written < out.length ? out.slice(0, d.written) : out));
  });
  method(c, "fromHex", 1, (self, args) => {
    const name = "Uint8Array.fromHex";
    const text = expectText(name, args.at(0));
    const out = new Uint8Array(text.length >> 1);
    if (decodeHex(text, out).failed) notHex("Uint8Array.", "fromHex", text);
    return E.newBytes(E.blockOf(out));
  });
  method(proto, "setFromBase64", 1, (self, args) => {
    const name = "Uint8Array.prototype.setFromBase64";
    const into = thisBytes(self, name, true);
    const text = expectText(name, args.at(0));
    const by = alphabetOf(name, args.at(1));
    const last = lastChunkOf(name, args.at(1));
    into.validLength();
    const d = decodeBase64(text, by, last, into.bytes(), false);
    return d.failed ? E.throwSyntax(name + " requires a valid base64 string") : progress(d);
  });
  method(proto, "setFromHex", 1, (self, args) => {
    const name = "Uint8Array.prototype.setFromHex";
    const into = thisBytes(self, name, true);
    const text = expectText(name, args.at(0));
    into.validLength();
    const d = decodeHex(text, into.bytes());
    return d.failed ? notHex("Uint8Array.prototype.", "setFromHex", text) : progress(d);
  });
  method(proto, "toBase64", 0, (self, args) => {
    const name = "Uint8Array.prototype.toBase64";
    const from = thisBytes(self, name, false);
    const by = alphabetOf(name, args.at(0));
    const omitsPadding = E.toBoolean(option(name, args.at(0), "omitPadding"));
    from.validLength();
    return encodeBase64(from.bytes(), by, !omitsPadding);
  });
  method(proto, "toHex", 0, self => {
    const name = "Uint8Array.prototype.toHex";
    const from = thisBytes(self, name, false);
    from.validLength();
    return encodeHex(from.bytes());
  });
}
