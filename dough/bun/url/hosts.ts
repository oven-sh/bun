"use dough";
import { hexValues } from "./sets.ts";

/** -1 if it is no number, 2 ** 32 if it is too large */
function numberIn(bytes: Uint8Array): int {
  const isHex = bytes.length >= 2 && bytes[0] === 48 && (bytes[1] | 32) === 120;
  const base = isHex ? 16 : bytes.length >= 2 && bytes[0] === 48 ? 8 : 10;
  let n: Int<0, 4294967296> = 0;
  for (let i = isHex ? 2 : 0; i < bytes.length; i++) {
    const digit = hexValues[bytes[i]];
    if (digit >= base) return -1;
    n = Math.min(n * base + digit, 4294967296);
  }
  return bytes.length === 0 ? -1 : n;
}

function withoutDot(host: Uint8Array): View<Uint8Array> {
  return host.subarray(0, host.length > 0 && host[host.length - 1] === 46 ? host.length - 1 : host.length);
}

export function endsInNumber(host: Uint8Array): boolean {
  const name = withoutDot(host);
  let start = name.length;
  while (start > 0 && name[start - 1] !== 46) start--;
  if (start === name.length || name[start] > 57 || name[start] < 48) return false;
  let digits = start;
  while (digits < name.length && hexValues[name[digits]] < 10) digits++;
  return digits === name.length || (numberIn(name.subarray(start)) >= 0 && (name[start + 1] | 32) === 120);
}

/** -1 if it is invalid */
export function ipv4(host: Uint8Array): int {
  const name = withoutDot(host);
  let all: u32 = 0;
  for (let parts = 0, from = 0; parts < 4; parts++) {
    const dot = name.indexOf(46, from);
    const n = numberIn(name.subarray(from, dot < 0 ? name.length : dot));
    if (n < 0) return -1;
    if (dot < 0) return n > 0xffffffff >>> (8 * parts) ? -1 : all + n;
    if (n > 255) return -1;
    all = (all | (n << (24 - 8 * parts))) >>> 0;
    from = dot + 1;
  }
  return -1;
}

export function dotted(text: Uint8Array): int {
  let all: u32 = 0;
  let i = 0;
  for (let parts = 0; parts < 4; parts++) {
    if (parts > 0 && (i >= text.length || text[i++] !== 46)) return -1;
    const start = i;
    let n = 0;
    while (i < text.length && i < start + 3 && hexValues[text[i]] < 10) n = (n * 10 + hexValues[text[i++]]) & 1023;
    if (i === start || n > 255 || (text[start] === 48 && i > start + 1)) return -1;
    all = ((all << 8) | n) >>> 0;
  }
  return i === text.length ? all : -1;
}

/** Fills the eight `pieces`, which are zero. */
export function ipv6(text: Uint8Array, pieces: Uint16Array): boolean {
  let count = 0;
  let gap = -1;
  let i = 0;
  if (text.length > 0 && text[0] === 58) {
    if (text.length < 2 || text[1] !== 58) return false;
    i = 2;
    gap = 0;
  }
  while (i < text.length) {
    if (count === 8) return false;
    if (text[i] === 58) {
      if (gap >= 0) return false;
      gap = count;
      i++;
      continue;
    }
    const start = i;
    let n = 0;
    while (i < text.length && i < start + 4 && hexValues[text[i]] < 16) n = (n * 16 + hexValues[text[i++]]) & 65535;
    if (i < text.length && text[i] === 46) {
      const four = dotted(text.subarray(start));
      if (four < 0 || count > 6) return false;
      pieces[count++] = four >>> 16;
      pieces[count++] = four & 65535;
      break;
    }
    if (i < text.length && (text[i] !== 58 || ++i === text.length)) return false;
    pieces[count++] = n;
  }
  if (gap < 0) return count === 8;
  if (count === 8) return false;
  pieces.copyWithin(8 - count + gap, gap, count);
  pieces.fill(0, gap, 8 - count + gap);
  return true;
}
