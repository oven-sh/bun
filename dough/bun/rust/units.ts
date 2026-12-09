"use dough";
// What simdutf does, for lists of code units. For what tools/from-rust/exact makes.
import { and, as8, eq, isZero, lastingOf, latin1, load, loadU16s, makeUtf16, min16, or, popcount64, splat16, store, storeU16s, topBits } from "dough";
import { as16, ctz64, load16, pack16, simd128, splat8, store16, subarray, widened } from "dough";
import { utf8Length, validUtf8, widenHigh8, widenLow8, widest, withKeptUnits, withUnits } from "dough";
import { censusOf } from "../simd/utf8.ts";
import { unsetBytes } from "./buf.ts";
import type { Bytes } from "./bytes.ts";
import { vecOf } from "./vec.ts";
import type { Vec } from "./vec.ts";

const encoder = new TextEncoder();

export function textOfUnits(units: Lasting<u16[]>): string {
  return makeUtf16(units.length, into =>
    widest(d => {
      let i = 0;
      for (const n = d.bytes >> 1; i + n <= units.length && i + n <= into.length; i += n) store(into, i, loadU16s(d, units, i));
      for (; i < into.length; i++) into[i] = units[i];
    }),
  );
}

function copyWide(from: Uint16Array, to: Lasting<u16[]>): void {
  widest(d => {
    let i = 0;
    for (const n = d.bytes >> 1; i + n <= from.length && i + n <= to.length; i += n) storeU16s(d, to, i, load(d, from, i));
    for (; i < from.length && i < to.length; i++) to[i] = from[i];
  });
}

function copyNarrow(from: Uint8Array, to: Lasting<u16[]>): void {
  widest(d => {
    let i = 0;
    for (const n = d.bytes; i + n <= from.length && i + n <= to.length; i += n) {
      storeU16s(d, to, i, widenLow8(load(d, from, i)));
      storeU16s(d, to, i + (n >> 1), widenHigh8(load(d, from, i)));
    }
    for (; i < from.length && i < to.length; i++) to[i] = from[i];
  });
}

/** As far as there is room. It says how many there are. */
export function storeUnits(to: Lasting<u16[]>, text: string): usize {
  withKeptUnits<void>(
    text,
    bytes => copyNarrow(bytes, to),
    units => copyWide(units, to),
  );
  return text.length;
}

export function wideUnits(text: string): Pinned<Vec<u16>> {
  const units = lastingOf<u16>(text.length >>> 0, 0);
  storeUnits(units, text);
  return vecOf<u16>(units);
}

function hasSurrogates(units: Lasting<u16[]>): boolean {
  return widest(d => {
    let i = 0, any = splat16(d, 0);
    for (const n = d.bytes >> 1; i + n <= units.length; i += n) any = or(any, eq(and(loadU16s(d, units, i), splat16(d, 0xf800)), splat16(d, 0xd800)));
    if (!isZero(any)) return true;
    for (; i < units.length; i++) if ((units[i] & 0xf800) === 0xd800) return true;
    return false;
  });
}

/** Up to the first that is not ASCII */
function narrowAscii(units: Lasting<u16[]>, out: Uint8Array): usize {
  const d = simd128();
  let i = 0;
  for (; i + 16 <= units.length && i + 16 <= out.length; i += 16) {
    const low = loadU16s(d, units, i), high = loadU16s(d, units, i + 8);
    if (!isZero(and(or(low, high), splat16(d, 0xff80)))) break;
    store(out, i, pack16(low, high));
  }
  for (; i < units.length && i < out.length && units[i] < 0x80; i++) out[i] = units[i];
  return i;
}

export function bytesOfUnits(units: Lasting<u16[]>): Bytes {
  const bytes = unsetBytes(units.length * 2);
  let i = 0;
  for (; i + 8 <= units.length; i += 8) store(bytes, i * 2, as8(loadU16s(simd128(), units, i)));
  for (; i < units.length; i++) store16(bytes, i * 2, units[i]);
  return bytes;
}

export function unitsOfBytes(bytes: Uint8Array): Lasting<u16[]> {
  const units = subarray(widened<u16>([], bytes.length >>> 1), 0, bytes.length >>> 1);
  let i = 0;
  for (; i + 8 <= units.length; i += 8) storeU16s(simd128(), units, i, as16(load(simd128(), bytes, i * 2)));
  for (; i < units.length; i++) units[i] = load16(bytes, i * 2);
  return units;
}

const ESCAPED = "b\bf\fn\nv\vt\tr\r", PLAIN = new Uint8Array(256);
for (let c = 1; c < 128; c++) PLAIN[c] = "0123456789xu\r\n".includes(String.fromCharCode(c)) ? 0 : c;
for (let i = 0; i < ESCAPED.length; i += 2) PLAIN[ESCAPED.charCodeAt(i)] = ESCAPED.charCodeAt(i + 1);

/** What a literal of JavaScript means, if it is ASCII and each escape is one letter */
export function unescaped(raw: Uint8Array): Bytes | null {
  const d = simd128(), out = unsetBytes(raw.length + 16);
  let i = 0, at = 0;
  while (i < raw.length) {
    if (i + 16 <= raw.length) {
      const v = load(d, raw, i), plain = ctz64(topBits(or(v, or(eq(v, splat8(d, 92)), eq(v, splat8(d, 13))))) | 0x10000n);
      store(out, at, v);
      i += plain;
      at += plain;
      if (plain === 16) continue;
    }
    const c = raw[i++], meant = c === 92 ? (i < raw.length ? PLAIN[raw[i++]] : 0) : c;
    if (c === 13 || c > 127 || (c === 92 && meant === 0)) return null;
    out[at++] = meant;
  }
  return out.subarray(0, at);
}

/** Each surrogate takes two bytes. */
export function utf8LengthOfHalves(units: Lasting<u16[]>): usize {
  return widest(d => {
    let i = 0, saved = 0;
    for (const n = d.bytes >> 1; i + n <= units.length; i += n) {
      const v = loadU16s(d, units, i);
      const takesTwo = or(eq(min16(v, splat16(d, 0x7ff)), v), eq(and(v, splat16(d, 0xf800)), splat16(d, 0xd800)));
      saved += popcount64(topBits(as8(or(and(eq(min16(v, splat16(d, 0x7f)), v), splat16(d, 0x80)), and(takesTwo, splat16(d, 0x8000))))));
    }
    for (; i < units.length; i++) saved += units[i] < 0x80 ? 2 : units[i] < 0x800 || (units[i] & 0xf800) === 0xd800 ? 1 : 0;
    return 3 * units.length - saved;
  });
}

export const utf8LengthOfUnits = (units: Lasting<u16[]>): usize => (hasSurrogates(units) ? utf8Length(textOfUnits(units)) : utf8LengthOfHalves(units));
export const pairsAreWhole = (units: Lasting<u16[]>): boolean => !hasSurrogates(units) || textOfUnits(units).isWellFormed();
export const latin1ToUtf8 = (bytes: Uint8Array, out: Uint8Array): usize => encoder.encodeInto(latin1(bytes), out).written;

// These are null for what is not valid.

export function unitsToUtf8(units: Lasting<u16[]>, out: Uint8Array): usize | null {
  if (narrowAscii(units, out) === units.length) return units.length;
  const text = textOfUnits(units);
  return text.isWellFormed() ? encoder.encodeInto(text, out).written : null;
}

export function utf8ToUnits(bytes: Uint8Array, out: Lasting<u16[]>): usize | null {
  const text = validUtf8(bytes);
  return text === null || text.length > out.length ? null : storeUnits(out, text);
}

export function utf8ToLatin1(bytes: Uint8Array, out: Uint8Array): usize | null {
  const text = validUtf8(bytes);
  if (text === null || text.length > out.length) return null;
  return withUnits<usize | null>(
    text,
    narrow => (out.set(narrow), narrow.length),
    () => null,
  );
}

export function unitsInUtf8(bytes: Uint8Array): usize | null {
  const units = censusOf(bytes).units;
  return units < 0 ? null : units;
}
