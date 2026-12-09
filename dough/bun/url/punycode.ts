"use dough";
// RFC 3492
import { TextBuilder } from "dough";
import { isPlainAscii } from "./sets.ts";

type CodePoint = Int<0, 0x10ffff>;

const BASE = 36;
const DIGITS = "abcdefghijklmnopqrstuvwxyz0123456789";
export const MOST_ENCODED = 1000;
const MOST_DECODED = 2000;

function adapt(given: int, count: int, isFirst: boolean): int {
  let delta: int = 0 + Math.trunc(given / (isFirst ? 700 : 2));
  delta += Math.trunc(delta / count);
  let k = 0;
  for (; delta > 455; k += BASE) delta = 0 + Math.trunc(delta / 35);
  return k + Math.trunc((BASE * delta) / (delta + 38));
}

const threshold = (k: int, bias: int): int => Math.min(Math.max(k - bias, 1), 26);

export function toPunycode(points: u32[]): string {
  const out = new TextBuilder();
  for (const c of points) if (c < 128) out.addCode(c);
  const basic = out.length;
  if (basic > 0) out.add("-");
  let n: int = 128;
  let delta: int = 0;
  let bias: int = 72;
  for (let handled = basic; handled < points.length; delta++, n++) {
    let least: int = 0x110000;
    for (const c of points) if (c >= n && c < least) least = c;
    delta += (least - n) * (handled + 1);
    n = least;
    for (const c of points) {
      if (c < n) delta++;
      if (c !== n) continue;
      let q = delta;
      for (let k = BASE, t = threshold(k, bias); q >= t; k += BASE, t = threshold(k, bias)) {
        out.addCode(DIGITS.charCodeAt(t + ((q - t) % (BASE - t))));
        q = 0 + Math.trunc((q - t) / (BASE - t));
      }
      out.addCode(DIGITS.charCodeAt(q));
      bias = adapt(delta, handled + 1, handled === basic);
      delta = 0;
      handled++;
    }
  }
  return out.finish();
}

/** Of what is in lower case. Null if it is invalid. */
export function fromPunycode(text: string): string | null {
  if (text.length > MOST_DECODED || !isPlainAscii(text)) return null;
  const basic = Math.max(text.lastIndexOf("-"), 0);
  const out: CodePoint[] = [];
  for (let at = 0; at < basic; at++) out.push(text.charCodeAt(at));
  let n: int = 128;
  let i: int = 0;
  let bias: int = 72;
  for (let at = basic > 0 ? basic + 1 : 0; at < text.length; i++) {
    const before = i;
    for (let w: int = 1, k = BASE; ; k += BASE) {
      const c = at < text.length ? text.charCodeAt(at++) : 0;
      const digit = c >= 97 && c <= 122 ? c - 97 : c >= 48 && c <= 57 ? c - 22 : -1;
      if (digit < 0) return null;
      i += digit * w;
      const t = threshold(k, bias);
      if (digit < t) break;
      w *= BASE - t;
      if (i > 0x7fffffff || w > 0x7fffffff) return null;
    }
    bias = adapt(i - before, out.length + 1, before === 0);
    n += Math.trunc(i / (out.length + 1));
    i = 0 + (i % (out.length + 1));
    if (n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return null;
    out.splice(i, 0, n);
  }
  const all = new TextBuilder();
  for (const c of out) all.addCodePoint(c);
  return all.finish();
}
