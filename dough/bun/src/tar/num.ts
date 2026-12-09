"use on demand";
import { type Bytes, cut, isAsciiDigit } from "../../rust/bytes.ts";
import { castSignedU64, checkedAddI64, checkedMulI64 } from "../../rust/integers.ts";
import { positionFrom } from "../../rust/lists.ts";
import { ch, i64, u64, wrapI64, wrapU64 } from "dough";
import { parseBaseN } from "../model/tar/num.ts";

export function parseDecimal(field: Bytes): i64 {
  return parseBaseN(field, 10);
}

/** Big-endian two's complement whose top bit is the base-256 marker. */
function parseBase256(field: Bytes): i64 {
  if (field.length === 0) return 0n;
  const first = field[0];
  let rest = cut(field, 1);
  const negative = (first & 64) !== 0;
  const fill = negative ? 255 : 0;
  const saturated = negative ? -0x8000000000000000n : wrapI64(0x7fffffffffffffffn);
  let c: u8 = negative ? first | 128 : first & 127;
  while (rest.length >= 8) {
    if (c !== fill) return saturated;
    if (rest.length === 0) break;
    const next = rest[0];
    const tail = cut(rest, 1);
    c = next;
    rest = tail;
  }
  if (((c ^ fill) & 128) !== 0) return saturated;
  let value: u64 = negative ? 0xffffffffffffffffn : 0n;
  value = wrapU64(value << 8n) | u64(c);
  for (const b of rest) value = wrapU64(value << 8n) | u64(b);
  return castSignedU64(value);
}

/** A header field: octal, or base-256 when the top bit of the first byte is set. */
export function parseField(field: Bytes): i64 {
  "use inline";
  if (field.length > 0) {
    const first = field[0];
    if ((first & 128) !== 0) return parseBase256(field);
  }
  return parseBaseN(field, 8);
}

/** `seconds[.fraction]`. `null` for anything else, or for seconds outside `i64`. */
export function parsePaxTime(value: Bytes): i64 | null {
  if (value.length === 0) return 0n;
  let negative: boolean;
  let digits: Bytes;
  if (value.length > 0 && value[0] === ch("-")) {
    const rest = cut(value, 1);
    negative = true;
    digits = rest;
  } else {
    negative = false;
    digits = value;
  }
  const intLen = positionFrom(0, digits.length, i => !isAsciiDigit(digits[i])) ?? digits.length;
  const int_ = cut(digits, 0, intLen);
  const fraction = cut(digits, intLen);
  let seconds: i64 = 0n;
  for (const c of int_) {
    const checkedMulI642 = checkedMulI64(seconds, 10n);
    if (checkedMulI642 === null) return null;
    const x = checkedAddI64(checkedMulI642, i64((c - ch("0")) & 255));
    if (x === null) return null;
    seconds = x;
  }
  if (!!(fraction.length > 0) && !(fraction.length > 0 && fraction[0] === ch(".") && cut(fraction, 1).every(x => isAsciiDigit(x))))
    return null;
  return negative ? -seconds : seconds;
}
