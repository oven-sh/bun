"use dough";
import { latin1 } from "dough";
import { classes, HEX, Is, isPlainAscii, reading, unescape } from "./sets.ts";

const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
const usual: Lasting<Uint8Array> = new Uint8Array(2048);

function roomFor(count: int): Lasting<Uint8Array> {
  if (count <= usual.length) return usual;
  return new Uint8Array(count);
}

function decoded(bytes: Uint8Array): string {
  const out = roomFor(bytes.length);
  return decoder.decode(out.subarray(0, unescape(bytes, out, true)));
}

/** Names and values take turns. */
export function parseForm(text: string, start: usize): string[] {
  const isPlain = isPlainAscii(text);
  return reading(text, isPlain, bytes => {
    const all: string[] = [];
    let from = start;
    let isValue = false;
    let isAsIs = isPlain;
    for (let i = start; i <= bytes.length; i++) {
      const c = i < bytes.length ? bytes[i] : 38;
      if (c > 61) continue;
      if (c === 37 || c === 43) isAsIs = false;
      if (c !== 38 && (c !== 61 || isValue)) continue;
      if (isValue || c === 61 || i > from) {
        all.push(isAsIs ? text.slice(from, i) : decoded(bytes.subarray(from, i)));
        if (c === 38 && !isValue) all.push("");
      }
      isValue = c === 61;
      isAsIs = isPlain;
      from = i + 1;
    }
    return all;
  });
}

function escape(bytes: Uint8Array, out: Uint8Array, at: usize): usize {
  let n = at;
  for (let i = 0; i < bytes.length && n + 3 <= out.length; i++) {
    const c = bytes[i];
    if ((classes[c] & Is.Form) === 0) {
      out[n++] = c;
    } else if (c === 32) {
      out[n++] = 43;
    } else {
      out[n] = 37;
      out[n + 1] = HEX[c >> 4];
      out[n + 2] = HEX[c & 15];
      n += 3;
    }
  }
  return n;
}

/** Null if it could be longer than `most` */
export function formOf(pairs: string[], most: int): string | null {
  let room = 3;
  let worst = 3;
  for (const s of pairs) worst += s.length * 9 + 1;
  if (worst > usual.length) for (const s of pairs) room += s.length * (isPlainAscii(s) ? 3 : 9) + 1;
  if (room > most) return null;
  const out = roomFor(room);
  let n = 0;
  for (let i = 0; i < pairs.length; i++) {
    if (i > 0) out[n++] = (i & 1) === 0 ? 38 : 61;
    n = reading(pairs[i], isPlainAscii(pairs[i]), bytes => escape(bytes, out, n));
  }
  return latin1(out.subarray(0, n));
}
