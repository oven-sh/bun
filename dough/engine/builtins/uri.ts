"use dough";
import { ctz64, flat, load64, staleBytes, store64, TextBuilder, validUtf8, withLatin1, wrapU64 } from "dough";
import * as E from "../index.ts";
import { method, realm, toStr } from "../index.ts";
import type { JS } from "../index.ts";

const enum In {
  Unreserved = 1,
  Reserved = 2,
  Unescaped = 4,
}

const sets = new Uint8Array(128);
for (const c of "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789") sets[c.charCodeAt(0)] = In.Unreserved | In.Unescaped;
for (const c of "-_.!~*'()") sets[c.charCodeAt(0)] |= In.Unreserved;
for (const c of ";/?:@&=+$,#") sets[c.charCodeAt(0)] |= In.Reserved;
for (const c of "@*_+-./") sets[c.charCodeAt(0)] |= In.Unescaped;

function isIn(c: int, set: u8): boolean {
  return c < 128 && (sets[c] & set) !== 0;
}

function malformed(message: string = "URI error"): never {
  throw realm.newError(realm.uriErrorProto, message);
}

function addHex(out: TextBuilder, byte: int): void {
  out.addCode("0123456789ABCDEF".charCodeAt((byte >> 4) & 15));
  out.addCode("0123456789ABCDEF".charCodeAt(byte & 15));
}

function addByte(out: TextBuilder, byte: int): void {
  out.addCode(37);
  addHex(out, byte);
}

/** The number that the `count` digits at `from` spell, or -1. */
function hexAt(s: string, from: int, count: int): int {
  if (from + count > s.length) return -1;
  let value = 0;
  for (let i = from; i < from + count; i++) {
    const c = s.charCodeAt(i);
    if (c >= 48 && c <= 57) value = value * 16 + c - 48;
    else if ((c | 32) >= 97 && (c | 32) <= 102) value = value * 16 + (c | 32) - 87;
    else return -1;
  }
  return value;
}

function encode(v: JS, kept: u8): string {
  const s = flat(toStr(v));
  let same = 0;
  while (same < s.length && isIn(s.charCodeAt(same), kept)) same++;
  if (same === s.length) return s;
  const out = new TextBuilder();
  out.addPart(s, 0, same);
  if (!addEncoded(out, s, same, kept)) malformed("String contained an illegal UTF-16 sequence.");
  return out.finish();
}

export function addComponent(out: TextBuilder, s: string): boolean {
  return addEncoded(out, flat(s), 0, In.Unreserved);
}

/** False if it has half a pair */
function addEncoded(out: TextBuilder, s: string, from: int, kept: u8): boolean {
  for (let i = from; i < s.length; i++) {
    if (isIn(s.charCodeAt(i), kept)) {
      out.addCode(s.charCodeAt(i));
      continue;
    }
    const c = s.codePointAt(i)!;
    if (c >= 0xd800 && c <= 0xdfff) return false;
    if (c > 0xffff) i++;
    const more = c < 0x80 ? 0 : c < 0x800 ? 1 : c < 0x10000 ? 2 : 3;
    addByte(out, (more === 0 ? 0 : 0xff80 >> more) | (c >> (6 * more)));
    for (let k = more - 1; k >= 0; k--) addByte(out, 0x80 | ((c >> (6 * k)) & 63));
  }
  return true;
}

function nextPercent(s: string, from: int): int {
  for (let i = from; i < from + 6 && i < s.length; i++) if (s.charCodeAt(i) === 37) return i;
  return s.indexOf("%", from + 6);
}

const DIGITS = new Uint8Array(256);
DIGITS.fill(128);
for (let i = 0; i < 16; i++) DIGITS["0123456789abcdef".charCodeAt(i)] = DIGITS["0123456789ABCDEF".charCodeAt(i)] = i;

/** Empty unless all is ASCII and well formed */
function decodeBytes(s: Uint8Array, kept: u8): string {
  const out = staleBytes(s.length);
  let o = 0;
  for (let i = 0; i < s.length && o <= i; ) {
    const c = s[i];
    if (c === 37 && i + 2 < s.length) {
      const high = DIGITS[s[i + 1]], low = DIGITS[s[i + 2]], byte = (high << 4) | low;
      if ((high | low) > 15) return "";
      const isKept = kept !== 0 && isIn(byte, kept);
      out[o++] = isKept ? c : byte;
      i += isKept ? 1 : 3;
    } else if (i + 8 <= s.length && c !== 37 && c < 128) {
      const word = load64(s, i), other = word ^ 0x2525252525252525n;
      const plain = ctz64((word | (wrapU64(other - 0x0101010101010101n) & wrapU64(~other))) & 0x8080808080808080n) >> 3;
      store64(out, o, word);
      i += plain;
      o += plain;
    } else if (c === 37 || c > 127) {
      return "";
    } else {
      out[o++] = c;
      i++;
    }
  }
  return validUtf8(out.subarray(0, o)) ?? "";
}

export function decode(v: JS, kept: u8): string {
  const s = flat(toStr(v));
  if (!s.includes("%")) return s;
  return withLatin1(s, bytes => decodeBytes(bytes, kept)) || decodeByCharacters(s, kept);
}

function decodeByCharacters(s: string, kept: u8): string {
  const out = new TextBuilder();
  let done = 0;
  for (let i = s.indexOf("%"); i >= 0; i = nextPercent(s, done)) {
    if (done < i) out.addPart(s, done, i);
    const first = hexAt(s, i + 1, 2);
    const more = first < 0x80 ? 0 : Math.clz32(~first << 24) - 1;
    if (first < 0 || (first >= 0x80 && (more < 1 || more > 3))) malformed();
    let c = more === 0 ? first : first & (63 >> more);
    done = i + 3;
    for (let k = 0; k < more; k++, done += 3) {
      const next = hexAt(s, done + 1, 2);
      if (next < 0 || s.charCodeAt(done) !== 37 || (next & 0xc0) !== 0x80) malformed();
      c = (c << 6) | (next & 63);
    }
    if (c < (more === 3 ? 0x10000 : more === 2 ? 0x800 : more * 0x80) || c > 0x10ffff || (c >= 0xd800 && c <= 0xdfff)) malformed();
    if (isIn(c, kept)) out.addPart(s, i, done);
    else out.addCodePoint(c);
  }
  out.addPart(s, done, s.length);
  return out.finish();
}

function escape(v: JS): string {
  const s = flat(toStr(v));
  const out = new TextBuilder();
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (isIn(c, In.Unescaped)) {
      out.addCode(c);
    } else if (c < 256) {
      addByte(out, c);
    } else {
      out.add("%u");
      addHex(out, c >> 8);
      addHex(out, c);
    }
  }
  return out.finish();
}

function unescape(v: JS): string {
  const s = toStr(v);
  const out = new TextBuilder();
  let done = 0;
  for (let i = s.indexOf("%"); i >= 0; i = s.indexOf("%", Math.max(done, i + 1))) {
    const isLong = s.startsWith("u", i + 1);
    const c = isLong ? hexAt(s, i + 2, 4) : hexAt(s, i + 1, 2);
    if (c < 0) continue;
    out.addPart(s, done, i);
    out.addCode(c);
    done = i + (isLong ? 6 : 3);
  }
  out.addPart(s, done, s.length);
  return out.finish();
}

export function installURI(): void {
  method(realm.global, "decodeURI", 1, (self, args) => decode(args.at(0), In.Reserved));
  method(realm.global, "decodeURIComponent", 1, (self, args) => decode(args.at(0), 0));
  method(realm.global, "encodeURI", 1, (self, args) => encode(args.at(0), In.Reserved | In.Unreserved));
  method(realm.global, "encodeURIComponent", 1, (self, args) => encode(args.at(0), In.Unreserved));
  method(realm.global, "escape", 1, (self, args) => escape(args.at(0)));
  method(realm.global, "unescape", 1, (self, args) => unescape(args.at(0)));
}
