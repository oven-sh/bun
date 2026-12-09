import { measure } from "./harness.ts";

function encode(units: Uint16Array, out: Uint8Array): int {
  let o = 0;
  for (let i = 0; i < units.length; i++) {
    const c = units[i];
    if (c < 0x80) {
      out[o++] = c;
    } else if (c < 0x800) {
      out[o++] = 0xc0 | (c >> 6);
      out[o++] = 0x80 | (c & 63);
    } else if ((c & 0xfc00) === 0xd800 && i + 1 < units.length) {
      const p = 0x10000 + ((c & 0x3ff) << 10) + (units[++i] & 0x3ff);
      out[o++] = 0xf0 | (p >> 18);
      out[o++] = 0x80 | ((p >> 12) & 63);
      out[o++] = 0x80 | ((p >> 6) & 63);
      out[o++] = 0x80 | (p & 63);
    } else {
      out[o++] = 0xe0 | (c >> 12);
      out[o++] = 0x80 | ((c >> 6) & 63);
      out[o++] = 0x80 | (c & 63);
    }
  }
  return o;
}

function decode(bytes: Uint8Array, out: Uint16Array): int {
  let o = 0;
  for (let i = 0; i < bytes.length; ) {
    const c = bytes[i];
    const more = c < 0x80 ? 0 : c < 0xe0 ? 1 : c < 0xf0 ? 2 : 3;
    if (i + more >= bytes.length) return -1;
    let p: i32 = more === 0 ? c : c & (63 >> more);
    for (let k = 1; k <= more; k++) {
      if ((bytes[i + k] & 0xc0) !== 0x80) return -1;
      p = (p << 6) | (bytes[i + k] & 63);
    }
    i += more + 1;
    if (p < 0x10000) {
      out[o++] = p;
    } else {
      out[o++] = 0xd7c0 + (p >> 10);
      out[o++] = 0xdc00 | (p & 0x3ff);
    }
  }
  return o;
}

const units = new Uint16Array(8000000);
let x: i32 = 1;
for (let i = 0; i + 1 < units.length; ) {
  x = (Math.imul(x, 1103515245) + 12345) | 0;
  const kind = (x >>> 28) & 7;
  for (let run = (x >>> 20) & 31; run > 0 && i + 1 < units.length; run--) {
    if (kind === 7) units[i++] = 0xd83d;
    units[i++] = kind < 4 ? 32 + run : kind === 4 ? 0x410 + run : kind < 7 ? 0x4e00 + run : 0xde00 + run;
  }
}
const bytes = new Uint8Array(units.length * 3), again = new Uint16Array(units.length);
measure(8, () => {
  const n = encode(units, bytes);
  return n + decode(bytes.subarray(0, n), again) + again[777777];
});
