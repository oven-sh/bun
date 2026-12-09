// Made by tools/from-rust/bun.sh.
import { ch, int, u64, wrapU64 } from "dough";
import { NOTHING, cut, isAsciiDigit, kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { zeros } from "../rust/buf.ts";
import { checkedAddU64, checkedMulU64 } from "../rust/integers.ts";

/** `u_versionFromString` */
export function uversionParse(text: Bytes): Bytes {
  const version: Bytes = zeros(4);
  for (let i = 0; i < 4; i++) {
    const x: [u64, Bytes] | null = uversionStrtoul(text);
    if (x === null) break;
    const value: u64 = x[0];
    const rest: Bytes = x[1];
    version[i] = int(value & 255n);
    if (!(rest.length > 0 && rest[0] === 46)) break;
    const rest2: Bytes = cut(rest, 1);
    text = rest2;
  }
  return kept(version);
}

/** Returns the decimal number at the start of `text` and the rest, or `None` if there is no digit. */
export function uversionStrtoul(text: Bytes): [u64, Bytes] | null {
  let count = 0;
  for (const item of text) {
    let x: boolean;
    switch (item) {
      case 32:
      case 9:
      case 10:
      case 11:
      case 12:
      case 13: {
        x = true;
        break;
      }
      default: {
        x = false;
      }
    }
    if (!x) break;
    count++;
  }
  const x: [Bytes, Bytes] = count <= text.length ? [cut(text, 0, count), cut(text, count)] : [NOTHING, NOTHING];
  const text2: Bytes = x[1];
  let negative: boolean;
  let text3: Bytes;
  if (text2.length >= 1 && text2[0] === ch("-")) {
    const rest: Bytes = cut(text2, 1);
    negative = true;
    text3 = rest;
  } else if (text2.length >= 1 && text2[0] === ch("+")) {
    const rest: Bytes = cut(text2, 1);
    negative = false;
    text3 = rest;
  } else {
    negative = false;
    text3 = text2;
  }
  let count2 = 0;
  for (const item of text3) {
    if (!isAsciiDigit(item)) break;
    count2++;
  }
  const x2: [Bytes, Bytes] = count2 <= text3.length ? [cut(text3, 0, count2), cut(text3, count2)] : [NOTHING, NOTHING];
  const digits: Bytes = x2[0];
  const rest: Bytes = x2[1];
  if (digits.length === 0) return null;
  let sum: u64 | null = 0n;
  for (const item of digits) {
    if (sum === null) break;
    const soFar: u64 = sum;
    const f = (value: u64, digit: u8): u64 | null => {
      const x3: u64 | null = checkedMulU64(value, 10n);
      if (x3 === null) return null;
      return checkedAddU64(x3, u64((digit - ch("0")) & 255));
    };
    sum = f(soFar, item);
  }
  const value: u64 = sum !== null ? (negative ? wrapU64(0n - sum) : sum) : 0xffffffffffffffffn;
  return [value, rest];
}
