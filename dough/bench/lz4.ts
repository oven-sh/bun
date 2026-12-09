import { load32 } from "dough";
import { readFileSync } from "node:fs";
import { measure } from "./harness.ts";
import { SOURCE } from "./interner.ts";

function putLength(out: Uint8Array, at: int, length: int): int {
  let o = at;
  let left = length;
  for (; left >= 255; left -= 255) out[o++] = 255;
  out[o++] = left;
  return o;
}

function compress(src: Uint8Array, out: Uint8Array): int {
  const table = new Uint32Array(1 << 16);
  let i = 0, anchor = 0, o = 0;
  while (i + 12 < src.length) {
    const word = load32(src, i), slot = Math.imul(word, -1640531535) >>> 16, before = table[slot];
    table[slot] = i;
    if (before >= i || i - before > 65535 || load32(src, before) !== word) {
      i++;
      continue;
    }
    let length = 4;
    while (i + length + 5 < src.length && src[before + length] === src[i + length]) length++;
    const literals = i - anchor;
    out[o++] = (Math.min(literals, 15) << 4) | Math.min(length - 4, 15);
    if (literals >= 15) o = putLength(out, o, literals - 15);
    out.set(src.subarray(anchor, i), o);
    o += literals;
    out[o++] = i - before;
    out[o++] = (i - before) >> 8;
    if (length >= 19) o = putLength(out, o, length - 19);
    anchor = i += length;
  }
  out[o++] = Math.min(src.length - anchor, 15) << 4;
  if (src.length - anchor >= 15) o = putLength(out, o, src.length - anchor - 15);
  out.set(src.subarray(anchor), o);
  return o + src.length - anchor;
}

function decompress(src: Uint8Array, out: Uint8Array): int {
  let i = 0, o = 0;
  for (;;) {
    const token = src[i++];
    let literals = token >> 4;
    if (literals === 15) do literals += src[i]; while (src[i++] === 255);
    out.set(src.subarray(i, i + literals), o);
    i += literals;
    o += literals;
    if (i >= src.length) return o;
    const back = src[i] | (src[i + 1] << 8);
    i += 2;
    let length = (token & 15) + 4;
    if (length === 19) do length += src[i]; while (src[i++] === 255);
    if (back >= length) out.copyWithin(o, o - back, o - back + length);
    else for (let k = o; k < o + length; k++) out[k] = out[k - back];
    o += length;
  }
}

const src = new Uint8Array(readFileSync(SOURCE));
const packed = new Uint8Array(src.length + 1000), again = new Uint8Array(src.length);
measure(6, () => {
  const n = compress(src, packed);
  return n + decompress(packed.subarray(0, n), again) + again[src.length >> 1];
});
