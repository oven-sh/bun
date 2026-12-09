// Made by tools/from-rust/bun.sh.
import { bitOf, ch, clz64, floatOf, i64, int, latin1, subarray, u64, wrapI64, wrapU64 } from "dough";
import { unreachable } from "../rust/core.ts";
import { NOTHING, bytesOf, cut, isAsciiAlphanumeric, isAsciiDigit, lower } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { isUtf8 } from "../simd/utf8.ts";
import { Buf } from "../rust/buf.ts";
import { Wide } from "../rust/wide.ts";
import { Vec, isSameList, pinned } from "../rust/vec.ts";
import { isDigit, maxI64, minI64, toDigit, unsignedAbsI64 } from "../rust/integers.ts";
import { eqIgnoreAsciiCase } from "../rust/formatting.ts";
import { floatIn, powI64 } from "../rust/rare.ts";
import { UCHAR_GENERAL_CATEGORY_MASK } from "./constants-2.ts";
import { UCHAR_SCRIPT, UNISET_MAX_VALUE, U_GC_CN_MASK } from "./constants-3.ts";
import { FloatLiteral } from "./records-3.ts";
import { SmallChars } from "./records-9.ts";
import { UnicodeSet } from "./records-10.ts";
import { BYTES_0_2, BYTES_0_2E, BYTES_28, BYTES_2E, BYTES_EE, BYTES_E_2B, BYTES_E_2D, BYTES_INF, BYTES_INFINITY } from "./literals.ts";
import { BYTES_NAN, BYTES_PP } from "./literals-2.ts";
import { smallCharsAdd, smallCharsAddAll, smallCharsDeref } from "./icu-common-charstr.ts";
import { unicodeSetAddRange } from "./icu-common-uniset.ts";
import { propnameFindName, uGetPropertyValueEnum } from "./icu-common-propname.ts";
import { setOfValue } from "./icu-common-uniset-props-2.ts";
import { indexOfAny } from "./core-string-immutable.ts";

/** `\p{pname}` */
export function setOfAlias(pname: Bytes): Pinned<UnicodeSet> | null {
  for (const prop of [UCHAR_GENERAL_CATEGORY_MASK, UCHAR_SCRIPT] as const) {
    const value: i32 | null = uGetPropertyValueEnum(prop, pname);
    if (value !== null) return setOfValue(prop, value);
  }
  const prop: i32 | null = propnameFindName(0, pname);
  if (prop !== null && prop >= 0 && prop < 76) return setOfValue(prop, 1);
  let count = 0;
  for (const item of pname) {
    if (item === 0) break;
    count++;
  }
  let x: Bytes;
  if (count <= pname.length) {
    const value: Bytes = cut(pname, 0, count);
    x = value;
  } else {
    x = NOTHING;
  }
  const all2 = "any";
  const all3: Pinned<Vec<u8>> = pinned(new Vec<u8>());
  for (const item of x) {
    let x2: boolean;
    switch (item) {
      case 45:
      case 95:
      case 32:
      case 9:
      case 10:
      case 11:
      case 12:
      case 13: {
        x2 = true;
        break;
      }
      default: {
        x2 = false;
      }
    }
    if (x2) continue;
    all3.push(lower(item));
  }
  const all4: Pinned<Vec<u8>> = pinned(new Vec<u8>());
  all4.reserve(0 + 3);
  for (let i = 0; i < 3; i++) {
    all4.push(all2.charCodeAt(i));
  }
  if (isSameList<u8>(all3.all(), all4.all(), (x, y) => x === y)) {
    const set = pinned(new UnicodeSet(new Vec<u32>(), null));
    unicodeSetAddRange(set, 0, UNISET_MAX_VALUE);
    return set;
  }
  let count2 = 0;
  for (const item of pname) {
    if (item === 0) break;
    count2++;
  }
  let x2: Bytes;
  if (count2 <= pname.length) {
    const value: Bytes = cut(pname, 0, count2);
    x2 = value;
  } else {
    x2 = NOTHING;
  }
  const all5 = "ascii";
  const all6: Pinned<Vec<u8>> = pinned(new Vec<u8>());
  for (const item of x2) {
    let x3: boolean;
    switch (item) {
      case 45:
      case 95:
      case 32:
      case 9:
      case 10:
      case 11:
      case 12:
      case 13: {
        x3 = true;
        break;
      }
      default: {
        x3 = false;
      }
    }
    if (x3) continue;
    all6.push(lower(item));
  }
  const all7: Pinned<Vec<u8>> = pinned(new Vec<u8>());
  all7.reserve(0 + 5);
  for (let i = 0; i < 5; i++) {
    all7.push(all5.charCodeAt(i));
  }
  if (isSameList<u8>(all6.all(), all7.all(), (x, y) => x === y)) {
    const set = pinned(new UnicodeSet(new Vec<u32>(), null));
    unicodeSetAddRange(set, 0, 127);
    return set;
  }
  let count3 = 0;
  for (const item of pname) {
    if (item === 0) break;
    count3++;
  }
  let x3: Bytes;
  if (count3 <= pname.length) {
    const value: Bytes = cut(pname, 0, count3);
    x3 = value;
  } else {
    x3 = NOTHING;
  }
  const all8 = "assigned";
  const all9: Pinned<Vec<u8>> = pinned(new Vec<u8>());
  for (const item of x3) {
    let x4: boolean;
    switch (item) {
      case 45:
      case 95:
      case 32:
      case 9:
      case 10:
      case 11:
      case 12:
      case 13: {
        x4 = true;
        break;
      }
      default: {
        x4 = false;
      }
    }
    if (x4) continue;
    all9.push(lower(item));
  }
  const all10: Pinned<Vec<u8>> = pinned(new Vec<u8>());
  all10.reserve(0 + 8);
  for (let i = 0; i < 8; i++) {
    all10.push(all8.charCodeAt(i));
  }
  if (isSameList<u8>(all9.all(), all10.all(), (x, y) => x === y)) return setOfValue(UCHAR_GENERAL_CATEGORY_MASK, ~U_GC_CN_MASK);
  return null;
}

/** Parses all of `s` by the syntax of C's `strtod`. Returns NaN for `inf`, because neither value matches any character. */
export function unisetPropsStrtod(s: Bytes): number | null {
  if (s.length === 0) return 0;
  let count = 0;
  for (const item of s) {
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
  const x2: Bytes = (count <= s.length ? [cut(s, 0, count), cut(s, count)] : [NOTHING, NOTHING])[1];
  let x: [i8, Bytes];
  if (x2.length >= 1 && x2[0] === ch("-")) {
    const rest: Bytes = cut(x2, 1);
    x = [-1, rest];
  } else {
    const rest: Bytes = x2.length >= 1 && x2[0] === ch("+") ? cut(x2, 1) : true ? x2 : unreachable();
    x = [1, rest];
  }
  const sign = x[0];
  const unsigned: Bytes = x[1];
  let magnitude: number;
  if (unsigned.length >= 2 && unsigned[0] === ch("0") && (unsigned[1] === ch("x") || unsigned[1] === ch("X"))) {
    const hex: Bytes = cut(unsigned, 2);
    const x3: FloatLiteral | null = floatLiteralParse(hex, 16, BYTES_PP);
    if (x3 === null) return null;
    magnitude = floatLiteralHexValue(x3);
  } else if (unsigned.length >= 1 && ((unsigned[0] >= ch("0") && unsigned[0] <= ch("9")) || unsigned[0] === ch("."))) {
    const x3: FloatLiteral | null = floatLiteralParse(unsigned, 10, BYTES_EE);
    if (x3 === null) return null;
    magnitude = floatLiteralDecimalValue(x3);
  } else {
    const holds = isNanOrInfinity(unsigned);
    const x3: number = floatOf(0x7ff8000000000000n);
    if (!holds) return null;
    magnitude = x3;
  }
  return (sign as number) * magnitude;
}

export function isNanOrInfinity(s: Bytes): boolean {
  const eq = (s2: Bytes, name: Bytes): boolean => eqIgnoreAsciiCase(s2, name);
  const x: [Bytes, Bytes | null] = splitAtAny(s, BYTES_28);
  if (!(x[1] !== null)) {
    const name: Bytes = x[0];
    return eq(name, BYTES_NAN) || eq(name, BYTES_INF) || eq(name, BYTES_INFINITY);
  }
  if (x[1] !== null && x[1]!.length >= 1 && x[1]![x[1]!.length - 1] === ch(")")) {
    const name: Bytes = x[0];
    const payload: Bytes = cut(x[1]!, 0, x[1]!.length - 1);
    return eq(name, BYTES_NAN) && payload.every(x2 => isAsciiAlphanumeric(x2) || x2 === ch("_"));
  }
  return false;
}

export function splitAtAny(s: Bytes, separators: Bytes): [Bytes, Bytes | null] {
  const at: usize | null = indexOfAny(s, separators);
  if (at !== null) {
    let x: Bytes;
    if (at <= s.length) {
      const value: Bytes = cut(s, 0, at);
      x = value;
    } else {
      x = NOTHING;
    }
    const from = at + 1;
    let x2: Bytes;
    if (from <= s.length) {
      const value: Bytes = cut(s, from);
      x2 = value;
    } else {
      x2 = NOTHING;
    }
    return [x, x2];
  }
  return [s, null];
}

export function floatLiteralParse(s: Bytes, radix: u32, exponentMarks: Bytes): FloatLiteral | null {
  const x: [Bytes, Bytes | null] = splitAtAny(s, exponentMarks);
  const mantissa: Bytes = x[0];
  const exponent: Bytes | null = x[1];
  const x3: Bytes = exponent ?? BYTES_0_2;
  let x2: [i8, Bytes];
  if (x3.length >= 1 && x3[0] === ch("-")) {
    const rest: Bytes = cut(x3, 1);
    x2 = [-1, rest];
  } else {
    const rest: Bytes = x3.length >= 1 && x3[0] === ch("+") ? cut(x3, 1) : true ? x3 : unreachable();
    x2 = [1, rest];
  }
  const sign = x2[0];
  const exponent2: Bytes = x2[1];
  const x4: [Bytes, Bytes | null] = splitAtAny(mantissa, BYTES_2E);
  const integer: Bytes = x4[0];
  const fraction: Bytes | null = x4[1];
  const fraction2: Bytes = fraction ?? NOTHING;
  let found: boolean = true;
  outer: {
    for (const item of integer) {
      if (!isDigit(item, radix)) {
        found = false;
        break outer;
      }
    }
    for (const item of fraction2) {
      if (!isDigit(item, radix)) {
        found = false;
        break outer;
      }
    }
  }
  const hasDigits = integer.length + fraction2.length > 0 && exponent2.length !== 0;
  if (!(found && hasDigits && exponent2.every(x5 => isAsciiDigit(x5)))) return null;
  let sum: i64 = 0n;
  for (const item of exponent2) {
    sum = minI64(wrapI64(wrapI64(sum * 10n) + i64((item - ch("0")) & 255)), powI64(10n, 17));
  }
  return new FloatLiteral(integer, fraction2, wrapI64(i64(sign) * sum));
}

/** Normalizes the number first, because `str::parse` saturates exponents at 65536 even if zeros compensate. */
export function floatLiteralDecimalValue(floatLiteral: FloatLiteral): number {
  const all = floatLiteral.integer;
  const all2 = floatLiteral.fraction;
  let count = 0;
  outer: {
    for (const item of all) {
      if (item !== ch("0")) break outer;
      count++;
    }
    for (const item of all2) {
      if (item !== ch("0")) break outer;
      count++;
    }
  }
  const point: i64 = i64(floatLiteral.integer.length) - i64(count);
  const all3 = pinned(new Buf());
  let count2 = 0;
  {
    for (const item of all) {
      if (!(count2++ >= count)) continue;
      all3.push(item);
    }
    for (const item of all2) {
      if (!(count2++ >= count)) continue;
      all3.push(item);
    }
  }
  let digits: Bytes = all3.bytes();
  const exponent: i64 = minI64(maxI64(wrapI64(point + floatLiteral.exponent), -999n), 999n);
  const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  smallCharsAddAll(chars2, BYTES_0_2E);
  let count3 = 0;
  for (;;) {
    if (!(count3 < 800)) break;
    const left: Bytes = digits;
    if (!(left.length > 0)) break;
    digits = cut(left, 1);
    const item = left[0];
    count3++;
    smallCharsAdd(chars2, item);
  }
  let found: boolean = false;
  for (;;) {
    const left: Bytes = digits;
    if (!(left.length > 0)) break;
    digits = cut(left, 1);
    const item = left[0];
    if (item !== ch("0")) {
      found = true;
      break;
    }
  }
  smallCharsAdd(chars2, ch("0") + bitOf(found));
  smallCharsAddAll(chars2, exponent < 0n ? BYTES_E_2D : BYTES_E_2B);
  smallCharsAddAll(chars2, bytesOf(String(unsignedAbsI64(exponent))));
  const bytes = smallCharsDeref(chars2);
  const value: number | null = isUtf8(bytes) ? floatIn(latin1(bytes)) : null;
  return value !== null ? value : 0;
}

export function floatLiteralHexValue(floatLiteral: FloatLiteral): number {
  const all = floatLiteral.integer;
  const all2 = floatLiteral.fraction;
  let count = 0;
  outer: {
    for (const item of all) {
      if (item !== ch("0")) break outer;
      count++;
    }
    for (const item of all2) {
      if (item !== ch("0")) break outer;
      count++;
    }
  }
  const point: i64 = i64(floatLiteral.integer.length) - i64(count);
  const all3: Pinned<Vec<u32>> = pinned(new Vec<u32>());
  let count2 = 0;
  {
    for (const item of all) {
      if (!(count2++ >= count)) continue;
      const item2: u32 | null = toDigit(item, 16);
      if (item2 === null) continue;
      all3.push(item2);
    }
    for (const item of all2) {
      if (!(count2++ >= count)) continue;
      const item2: u32 | null = toDigit(item, 16);
      if (item2 === null) continue;
      all3.push(item2);
    }
  }
  let digits: Lasting<u32[]> = all3.all();
  let sum: u64 = 0n;
  for (let item = 0; item < 16; item++) {
    const n = sum;
    const x: u64 = wrapU64(n << 4n);
    const left: Lasting<u32[]> = digits;
    if (left.length > 0) digits = subarray(left, 1);
    sum = x | u64(left.length > 0 ? left[0] : 0);
  }
  let found: boolean = false;
  for (;;) {
    const left: Lasting<u32[]> = digits;
    if (!(left.length > 0)) break;
    digits = subarray(left, 1);
    const item = left[0];
    if (item !== 0) {
      found = true;
      break;
    }
  }
  const mantissa: u64 = sum | u64(bitOf(found));
  if (mantissa === 0n) return 0;
  const binaryExponent: i64 = wrapI64(wrapI64(wrapI64(floatLiteral.exponent + wrapI64(4n * point)) - 1n) - i64(clz64(mantissa)));
  if (binaryExponent > 0x3ffn) return floatOf(0x7ff0000000000000n);
  const bits = new Wide(wrapU64(mantissa << u64(clz64(mantissa))), 0n);
  const droppedBits: i64 = minI64(maxI64(wrapI64(-1011n - binaryExponent), 11n), 65n);
  const rounded = bits
    .add(new Wide(1n, 0n).shl(int(wrapI64(droppedBits - 1n))))
    .sub(new Wide(1n, 0n))
    .add(bits.shr(int(droppedBits)).and(new Wide(1n, 0n)))
    .shr(int(droppedBits));
  return floatOf(wrapU64(wrapU64(wrapU64(maxI64(wrapI64(binaryExponent + 1022n), 0n)) << 52n) + rounded.low));
}
