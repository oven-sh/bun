"use on demand";
import { type Bytes, codePointWithReplacement, storeWtf8 } from "../../../rust/bytes.ts";
import { invalidUtf8Length, validUtf8Length } from "../../../rust/highway.ts";
import {
  latin1ToUtf8,
  unitsInUtf8,
  unitsToUtf8,
  utf8LengthOfHalves,
  utf8LengthOfUnits,
  utf8ToLatin1,
  utf8ToUnits,
} from "../../../rust/units.ts";
import { asciiLength } from "../../../simd/utf8.ts";
import { bitOf, subarray } from "dough";
import { SIMDUTFResult, STATUS_SUCCESS, STATUS_TOO_SHORT, type Status } from "../../simdutf-sys/simdutf.ts";

export const OTHER: Status = 6;

export function simdutfValidateUtf8WithErrors(buf: Bytes, len: usize): SIMDUTFResult {
  const count = validUtf8Length(buf.subarray(0, len));
  const isShort = count < len && count + invalidUtf8Length(buf.subarray(count, len)) === len && buf[count] >= 194 && buf[count] <= 244;
  return new SIMDUTFResult(count === len ? STATUS_SUCCESS : isShort ? STATUS_TOO_SHORT : OTHER, count);
}

export function simdutfUtf8LengthFromUtf16le(input: Lasting<u16[]>, length: usize): usize {
  return utf8LengthOfHalves(subarray(input, 0, length));
}

export function simdutfUtf8LengthFromUtf16leWithReplacement(input: Lasting<u16[]>, length: usize): usize {
  return utf8LengthOfUnits(subarray(input, 0, length));
}

/** From so many on, vectors have the first try. */
const LONG: usize = 24;

function isPairAt(input: Lasting<u16[]>, i: usize): boolean {
  "use inline";
  return (input[i] & 64512) === 55296 && i + 1 < input.length && (input[i + 1] & 64512) === 56320;
}

export function simdutfValidateAsciiWithErrors(buf: Bytes, len: usize): SIMDUTFResult {
  "use inline";
  const count = asciiLength(buf.subarray(0, len));
  return new SIMDUTFResult(count === len ? STATUS_SUCCESS : OTHER, count);
}

export function simdutfConvertUtf16leToUtf8WithErrors(buf: Lasting<u16[]>, len: usize, out: Bytes): SIMDUTFResult {
  const count = len >= LONG ? unitsToUtf8(subarray(buf, 0, len), out) : null;
  if (count !== null) return new SIMDUTFResult(STATUS_SUCCESS, count);
  let count2: usize = 0;
  let i: usize = 0;
  while (i < len) {
    let c: u32 = buf[i];
    if (isPairAt(subarray(buf, 0, len), i)) {
      i++;
      c = 0x10000 + ((c & 0x3ff) << 10) + (buf[i] & 0x3ff);
    } else if ((c & 63488) === 55296) {
      return new SIMDUTFResult(OTHER, i);
    }
    const more = storeWtf8(out.subarray(count2), c);
    count2 += more;
    i++;
  }
  return new SIMDUTFResult(STATUS_SUCCESS, count2);
}

export function simdutfConvertUtf8ToUtf16leWithErrors(buf: Bytes, len: usize, out: Lasting<u16[]>): SIMDUTFResult {
  const count = len >= LONG ? utf8ToUnits(buf.subarray(0, len), out) : null;
  if (count !== null) return new SIMDUTFResult(STATUS_SUCCESS, count);
  const checked = simdutfValidateUtf8WithErrors(buf, len);
  if (!checked.isSuccessful()) return checked;
  let count2: usize = 0;
  let i: usize = 0;
  while (i < len) {
    const [c, width]: [u32, u8] = codePointWithReplacement(buf.subarray(i, len));
    if (c >= 0x10000) {
      out[count2] = (55232 + (c >>> 10)) & 0xffff;
      count2++;
    }
    out[count2] = c >= 0x10000 ? 56320 | (c & 0x3ff) : c & 0xffff;
    count2++;
    i += width;
  }
  return new SIMDUTFResult(STATUS_SUCCESS, count2);
}

export function simdutfConvertUtf8ToLatin1WithErrors(buf: Bytes, len: usize, out: Bytes): SIMDUTFResult {
  const count = len >= LONG ? utf8ToLatin1(buf.subarray(0, len), out) : null;
  if (count !== null) return new SIMDUTFResult(STATUS_SUCCESS, count);
  let count2: usize = 0;
  let i: usize = 0;
  while (i < len) {
    const [c, width]: [u32, u8] = codePointWithReplacement(buf.subarray(i, len));
    if (c > 255) return new SIMDUTFResult(OTHER, i);
    out[count2] = c & 255;
    count2++;
    i += width;
  }
  return new SIMDUTFResult(STATUS_SUCCESS, count2);
}

export function simdutfConvertLatin1ToUtf8(input: Bytes, length: usize, out: Bytes): usize {
  return latin1ToUtf8(input.subarray(0, length), out);
}

export function simdutfUtf16LengthFromUtf8(input: Bytes, length: usize): usize {
  const input2 = input.subarray(0, length);
  const units = unitsInUtf8(input2);
  if (units !== null) return units;
  let sum: usize = 0;
  for (const item of input2) sum += bitOf((item & 192) !== 128) + bitOf(item >= 240);
  return sum;
}
