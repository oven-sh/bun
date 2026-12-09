import { readFileSync } from "node:fs";
import { measure } from "./harness.ts";
import { SOURCE } from "./interner.ts";

const table = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c: u32 = i;
  for (let k = 0; k < 8; k++) c = (c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1) >>> 0;
  table[i] = c;
}

function crc32(bytes: Uint8Array): u32 {
  "use total";
  let c: i32 = -1;
  for (const b of bytes) c = table[(c ^ b) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}

const alphabet = new Uint8Array(64);
for (let i = 0; i < 64; i++) alphabet[i] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".charCodeAt(i);

function base64(from: Uint8Array, to: Uint8Array): usize {
  "use total";
  let o = 0;
  for (let i = 0; i + 2 < from.length && o + 3 < to.length; i += 3, o += 4) {
    const n = (from[i] << 16) | (from[i + 1] << 8) | from[i + 2];
    to[o] = alphabet[n >> 18];
    to[o + 1] = alphabet[(n >> 12) & 63];
    to[o + 2] = alphabet[(n >> 6) & 63];
    to[o + 3] = alphabet[n & 63];
  }
  return o;
}

const src = new Uint8Array(readFileSync(SOURCE));
const out = new Uint8Array(src.length * 2);
measure(10, () => crc32(out.subarray(0, base64(src, out))));
