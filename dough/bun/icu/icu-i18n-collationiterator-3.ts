// Made by tools/from-rust/bun.sh.
import { bitOf, subarray, u64, wrapU64 } from "dough";
import { NOTHING, cut } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, zeros } from "../rust/buf.ts";
import { Vec, pinned } from "../rust/vec.ts";
import { divCeil } from "../rust/integers.ts";
import { COMMON_SEC_AND_TER_CE, DIGIT_TAG } from "./constants.ts";
import { SPECIAL_CE32_LOW_BYTE } from "./constants-2.ts";
import { CollationData, CollationIteratorFcdUtf16Text, CollationiteratorSlotsU84040Kind } from "./records-2.ts";
import { MaybeStackU84040 } from "./records-6.ts";
import { ThrownUErrorCode } from "./records-11.ts";
import { collationDataLookUp } from "./icu-i18n-collationdata.ts";
import {
  maybeStackDeref_U84040,
  maybeStackPush_U64408,
  maybeStackPush_U84040,
  textBackward_FcdUtf16Text,
} from "./icu-i18n-collationiterator.ts";
import { fcdUtf16TextNext } from "./icu-i18n-utf16collationiterator.ts";

/** Appends the CEs of the digit sequence that starts with the digit of `ce32`. */
export function collationIteratorAppendNumericCes(
  collationIterator: Pinned<CollationIteratorFcdUtf16Text>,
  data: Pinned<CollationData>,
  ce32: u32,
): void {
  "use noinline";
  const digits = pinned(new MaybeStackU84040(0, { kind: CollationiteratorSlotsU84040Kind.Few, value: zeros(40) }, new Buf()));
  maybeStackPush_U84040(digits, (ce32 >>> 8) & 15);
  for (;;) {
    const c: u32 | null = fcdUtf16TextNext(collationIterator.text);
    if (c === null) break;
    const ce322 = collationDataLookUp(data, c)[1];
    if (!((ce322 & 255) >= SPECIAL_CE32_LOW_BYTE && (ce322 & 15) === DIGIT_TAG)) {
      textBackward_FcdUtf16Text(collationIterator.text, 1);
      break;
    }
    maybeStackPush_U84040(digits, (ce322 >>> 8) & 15);
  }
  let rest: Bytes = maybeStackDeref_U84040(digits);
  for (;;) {
    const x = rest;
    if (!(x.length >= 1)) break;
    const leading: Bytes = cut(x, 0, x.length - 1);
    let count = 0;
    for (const item of leading) {
      if (item !== 0) break;
      count++;
    }
    let segment: Bytes;
    let x2: Bytes;
    if (count <= rest.length) {
      const value: Bytes = cut(rest, count);
      x2 = value;
    } else {
      x2 = NOTHING;
    }
    rest = x2;
    const at = Math.min(rest.length, 254);
    const lhs = cut(rest, 0, at);
    const lhs2 = cut(rest, at);
    const lhs3 = lhs;
    const lhs4 = lhs2;
    segment = lhs3;
    rest = lhs4;
    collationIteratorAppendNumericSegmentCes(collationIterator, segment, data.numericPrimary);
  }
}

/** Takes 1 to 254 digits. The second byte of the weight is 132..255 for 4..127 digit pairs, and less for small numbers. */
export function collationIteratorAppendNumericSegmentCes(
  collationIterator: Pinned<CollationIteratorFcdUtf16Text>,
  digits: Bytes,
  numericPrimary: u32,
): void {
  const valueOf = (digits2: Bytes): u32 => {
    let sum: u32 = 0;
    for (const item of digits2) {
      sum = ((Math.imul(sum, 10) >>> 0) + item) >>> 0;
    }
    return sum;
  };
  if (digits.length <= 7) {
    let value: u32 = valueOf(digits);
    if (value < 74) {
      let result: true | ThrownUErrorCode;
      try {
        maybeStackPush_U64408(
          collationIterator.ces,
          wrapU64(u64((numericPrimary | ((2 + value) << 16)) >>> 0) << 32n) | u64(COMMON_SEC_AND_TER_CE),
        );
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      return;
    }
    value = (value - 74) >>> 0;
    if (value < 10160) {
      const bytes = (((76 + (0 + Math.trunc(value / 254))) << 16) | ((2 + (value % 254)) << 8)) >>> 0;
      let result: true | ThrownUErrorCode;
      try {
        maybeStackPush_U64408(collationIterator.ces, wrapU64(u64((numericPrimary | bytes) >>> 0) << 32n) | u64(COMMON_SEC_AND_TER_CE));
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      return;
    }
    value = (value - 10160) >>> 0;
    if (value < 0xfc040) {
      const bytes =
        (((116 + (0 + Math.trunc((0 + Math.trunc(value / 254)) / 254))) << 16) |
          ((2 + ((0 + Math.trunc(value / 254)) % 254)) << 8) |
          (2 + (value % 254))) >>>
        0;
      let result: true | ThrownUErrorCode;
      try {
        maybeStackPush_U64408(collationIterator.ces, wrapU64(u64((numericPrimary | bytes) >>> 0) << 32n) | u64(COMMON_SEC_AND_TER_CE));
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      return;
    }
  }
  let primary: u32 = (numericPrimary | ((128 + (divCeil(digits.length, 2) >>> 0)) << 16)) >>> 0;
  let digits2: Bytes = digits;
  for (;;) {
    const x = digits2;
    if (!(x.length >= 2 && x[x.length - 2] === 0 && x[x.length - 1] === 0)) break;
    const before: Bytes = cut(x, 0, x.length - 2);
    digits2 = before;
  }
  const count = Math.trunc((digits2.length + 2 - 1) / 2);
  const all: Pinned<Vec<u32>> = pinned(new Vec<u32>());
  all.reserve(0 + count);
  for (let i = count - 1; i >= 0; i--) {
    const pair = cut(digits2, Math.max(digits2.length - (i + 1) * 2, 0), digits2.length - i * 2);
    const pair2 = pair;
    all.push((11 + (Math.imul(2, valueOf(pair2)) >>> 0)) >>> 0);
  }
  let pairs: Lasting<u32[]> = all.all();
  let shift: i32 = 8;
  for (;;) {
    const left: Lasting<u32[]> = pairs;
    if (left.length > 0) pairs = subarray(left, 1);
    if (!(left.length > 0)) break;
    const pair = left[0];
    const left2: Lasting<u32[]> = pairs;
    const isLast = !(left2.length > 0);
    primary = (primary | ((pair - bitOf(isLast)) << shift)) >>> 0;
    if (shift === 0 || isLast) {
      let result: true | ThrownUErrorCode;
      try {
        maybeStackPush_U64408(collationIterator.ces, wrapU64(u64(primary) << 32n) | u64(COMMON_SEC_AND_TER_CE));
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = e;
      }
      primary = numericPrimary;
      shift = 24;
    }
    shift = (shift - 8) | 0;
  }
}
