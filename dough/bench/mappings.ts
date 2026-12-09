import { measure } from "./harness.ts";

const DIGITS = new TextEncoder().encode("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/");
const VALUES = new Uint8Array(256);
for (let i = 0; i < 64; i++) VALUES[DIGITS[i]] = i;

function put(out: u8[], n: i32): void {
  let left = ((n << 1) ^ (n >> 31)) >>> 0;
  for (; left > 31; left >>>= 5) out.push(DIGITS[(left & 31) | 32]);
  out.push(DIGITS[left]);
}

measure(8, () => {
  const out: u8[] = [];
  let x: i32 = 1;
  for (let i = 0; i < 2000000; i++) {
    x = (Math.imul(x, 1103515245) + 12345) | 0;
    put(out, (x >>> 20) & 63);
    put(out, 0);
    put(out, x >> 29);
    put(out, x >> 22);
    out.push((x & 0xf000) === 0 ? 59 : 44);
  }
  let sum: i32 = 0, value: i32 = 0, shift: i32 = 0;
  for (const c of out) {
    if (c === 44 || c === 59) continue;
    const digit = VALUES[c];
    value |= (digit & 31) << shift;
    shift = (shift + 5) | 0;
    if (digit > 31) continue;
    sum = (sum + ((value >>> 1) ^ (0 - (value & 1)))) | 0;
    value = shift = 0;
  }
  return sum + out.length;
});
