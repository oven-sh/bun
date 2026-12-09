// Bun.escapeHTML, from escapeHTML.cpp
"use on demand";
import { add, and, ch, ctz64, eq, equalBits, int, lane, load, load64, repeat, shuffle, simd128, splat64, store } from "dough";
import { store64, sum8 } from "dough";
import { u8x16, wideFor, withKeptUnits, withUnits } from "dough";
import type { Cpu } from "dough";
import { made, narrowed } from "./units.ts";
import type { Units } from "./units.ts";

function entityOf(c: u16): string {
  switch (c) {
    case ch("&"):
      return "&amp;";
    case ch("<"):
      return "&lt;";
    case ch(">"):
      return "&gt;";
    case ch('"'):
      return "&quot;";
    default:
      return "&#x27;";
  }
}

const EXTRA = new Uint8Array(256);
const PACKED = new BigUint64Array(64);
const WIDE = new Uint16Array(64 * 8);
for (const c of "&<>\"'") {
  const entity = new TextEncoder().encode(entityOf(c.charCodeAt(0)).padEnd(8));
  EXTRA[c.charCodeAt(0)] = entityOf(c.charCodeAt(0)).length - 1;
  PACKED[c.charCodeAt(0)] = load64(entity, 0);
  WIDE.set(entity, 8 * c.charCodeAt(0));
}
const extraFor = (c: u16): u8 => (c < 256 ? EXTRA[c] : 0);

/** It is equal to `v` where there is something to escape. No two of these have the same lower half. */
function alike<W extends Width>(d: Cpu<W>, v: U8<W>): U8<W> {
  "use inline";
  return shuffle(repeat(d, u8x16(1, 0, ch('"'), 0, 0, 0, ch("&"), ch("'"), 0, 0, 0, 0, ch("<"), 0, ch(">"), 0)), v);
}

function indexOfEscape<A extends Units>(s: A): usize {
  let i = wideFor(s.length, d => {
    const look = (at: usize): u64 => {
      const v = narrowed(d, s, at);
      return equalBits(alike(d, v), v);
    };
    let at = 0;
    while (at + 2 * d.bytes <= s.length && (look(at) | look(at + d.bytes)) === 0n) at += 2 * d.bytes;
    for (; at + d.bytes <= s.length; at += d.bytes) {
      const found = look(at);
      if (found !== 0n) return at + ctz64(found);
    }
    if (s.length < d.bytes) return 0;
    return Math.min(s.length - d.bytes + ctz64(look(s.length - d.bytes)), s.length);
  });
  while (i < s.length && extraFor(s[i]) === 0) i++;
  return i;
}

function extraLength<A extends Units>(s: A, from: usize): usize {
  let extra = 0;
  let i = wideFor(s.length, d => {
    let at = from;
    let sums = splat64(d, 0n);
    for (; at + d.bytes <= s.length; at += d.bytes) {
      const v = narrowed(d, s, at);
      sums = add(sums, sum8(and(eq(alike(d, v), v), shuffle(repeat(d, u8x16(0, 0, 5, 0, 0, 0, 4, 5, 0, 0, 0, 0, 3, 0, 3, 0)), v))));
    }
    for (let k = 0; k < d.bytes >> 3; k++) extra += int(lane(sums, k) & 0xffffffffffn);
    return at;
  });
  for (; i < s.length; i++) extra += extraFor(s[i]);
  return extra;
}

/** What lies between two entities is copied together with what follows it, which is overwritten then. It says how far it has read and written. */
function writeVectors<A extends Units, B extends Units>(s: A, first: usize, out: B): [usize, usize] {
  return wideFor(s.length, (d): [usize, usize] => {
    const half = d.bytes >> 1;
    let [from, o] = [first, first];
    const copyBytes = (bytes: Uint8Array, to: Uint8Array): void => store(to, o, load(d, bytes, from));
    const copyUnits = (units: Uint16Array, to: Uint16Array): void => {
      store(to, o, load(d, units, from));
      store(to, o + half, load(d, units, from + half));
    };
    const putBytes = (to: Uint8Array, c: Int<0, 63>): void => store64(to, o, PACKED[c]);
    const putUnits = (to: Uint16Array, c: Int<0, 63>): void => store(to, o, load(simd128(), WIDE, 8 * c));
    for (let at = first; at + 2 * d.bytes <= s.length; at += d.bytes) {
      const v = narrowed(d, s, at);
      let found = equalBits(alike(d, v), v);
      for (; ; found &= found - 1n) {
        const end = at + Math.min(ctz64(found), d.bytes);
        if (o + d.bytes + 8 > out.length || from + d.bytes > s.length || end < from || end > from + d.bytes) return [from, o];
        if (s instanceof Uint8Array && out instanceof Uint8Array) copyBytes(s, out);
        else if (s instanceof Uint16Array && out instanceof Uint16Array) copyUnits(s, out);
        o += end - from;
        from = end;
        if (found === 0n) break;
        const c = s[from++] & 63;
        if (out instanceof Uint8Array) putBytes(out, c);
        else if (out instanceof Uint16Array) putUnits(out, c);
        o += EXTRA[c] + 1;
      }
    }
    return [from, o];
  });
}

function write<A extends Units, B extends Units>(s: A, first: usize, out: B): void {
  out.set(s.subarray(0, first));
  let [i, o] = writeVectors(s, first, out);
  for (; i < s.length; i++) {
    const c = s[i];
    const extra = extraFor(c);
    if (extra === 0) out[o++] = c;
    else if (out instanceof Uint8Array && o + 8 <= out.length) (store64(out, o, PACKED[c & 63]), (o += extra + 1));
    else for (let entity = entityOf(c), k = 0; k < entity.length; k++) out[o++] = entity.charCodeAt(k) & 127;
  }
}

function escaped<A extends Units>(s: A, first: usize, tooLong: () => never): string {
  const length = s.length + extraLength(s, first);
  if (length > 0x3fffffff) tooLong();
  return made(s, length, out => write(s, first, out));
}

export function escapeHtml(text: string, tooLong: () => never): string {
  const first = withKeptUnits(text, s => indexOfEscape(s), s => indexOfEscape(s));
  return first === text.length ? text : withUnits(text, s => escaped(s, first, tooLong), s => escaped(s, first, tooLong));
}
