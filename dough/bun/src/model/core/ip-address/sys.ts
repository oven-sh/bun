"use on demand";
import { bytesOf32 } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { reversed } from "../../../../rust/formatting.ts";
import { checkedAddU32, checkedMulU32, toDigit } from "../../../../rust/integers.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, subarray, u64 } from "dough";
import { put4 } from "../../../common/members.ts";
import { Split } from "../slice/iter.ts";

function sysNumber(text: Bytes): u32 | null {
  let digits: Bytes;
  let radix: u32;
  if (text.length >= 2 && text[0] === ch("0") && (text[1] === ch("x") || text[1] === ch("X"))) {
    const rest = text.subarray(2);
    digits = rest;
    radix = 16;
  } else if (text.length >= 1 && text[0] === ch("0")) {
    digits = text;
    radix = 8;
  } else if (text.length >= 1) {
    digits = text;
    radix = 10;
  } else {
    return null;
  }
  const radix2 = radix;
  let sum: u32 | null = 0;
  for (const digit of digits) {
    if (sum === null) break;
    const f = (n: u32, given: u8): u32 | null => {
      const checkedMulU322 = checkedMulU32(n, radix2);
      if (checkedMulU322 === null) return null;
      const digit = toDigit(given, radix2);
      if (digit === null) return null;
      return checkedAddU32(checkedMulU322, digit);
    };
    sum = f(sum, digit);
  }
  return sum;
}

export function aton(src: Bytes, dst: Bytes): boolean {
  const iterator: Pinned<Split<u8, Bytes>> = new Split<u8, Bytes>(src, given => given === ch("."), false);
  const parts = pinned(new Vec<u32>());
  let found: boolean = true;
  for (let next = iterator.next_2(); next !== null; next = iterator.next_2()) {
    const nextNumber = sysNumber(next);
    if (nextNumber !== null) parts.push(nextNumber);
    if (nextNumber === null) {
      found = false;
      break;
    }
  }
  if (!found) return false;
  if (parts.length === 0) unreachable();
  const to = parts.length - 1;
  const last = parts.room[parts.length - 1];
  const first = subarray(parts.room, 0, to);
  if (first.length > 3 || first.some(x => x > 255) || u64(last) >> u64(32 - 8 * first.length) !== 0n) return false;
  let sum: u32 = last;
  for (let item = 0; item < first.length; item++) sum = (sum | (first[item] << (24 - 8 * item))) >>> 0;
  put4(dst, 0, reversed(bytesOf32(sum)));
  return true;
}
