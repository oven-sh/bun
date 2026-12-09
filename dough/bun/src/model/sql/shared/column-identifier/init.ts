"use on demand";
import { type Bytes, isAsciiDigit } from "../../../../../rust/bytes.ts";
import { ch, int, u64, wrapU64 } from "dough";

export function JSC__parseIndex(name: Bytes | null, length: usize): u32 {
  const digits = name!.subarray(0, length);
  const isPlain2 = digits.every(x => isAsciiDigit(x)) && (length === 1 || digits[0] !== ch("0"));
  let sum: u64 = 0n;
  for (const digit of digits) sum = wrapU64(wrapU64(sum * 10n) + u64(digit & 15));
  return sum <= 0xffffffffn && isPlain2 ? int(sum) : 0xffffffff;
}
