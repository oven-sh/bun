"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { checkedAddI64, checkedMulI64 } from "../../../rust/integers.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { bitOf, ch, i64 } from "dough";

export function parseBaseN(field: Bytes, base: u8): i64 {
  const start =
    positionFrom(0, field.length, i => {
      const c = field[i];
      return !(c === 32 || c === 9);
    }) ?? field.length;
  const negative = start < field.length && field[start] === ch("-");
  let value: i64 = 0n;
  const from = start + bitOf(negative);
  for (let i = from; i < field.length; i++) {
    const c = field[i];
    const digit = (c - ch("0")) & 255;
    if (digit >= base) break;
    const digit2 = negative ? -i64(digit) : i64(digit);
    const checkedMulI642 = checkedMulI64(value, i64(base));
    const next = checkedMulI642 !== null ? checkedAddI64(checkedMulI642, digit2) : null;
    if (next === null) {
      if (negative) return -0x8000000000000000n;
      return 0x7fffffffffffffffn;
    }
    value = next;
  }
  return value;
}
