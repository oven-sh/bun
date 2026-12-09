// Made by tools/from-rust/bun.sh.
import { bitOf, floatOf, i64, rawEquals, subarray, wrapI64 } from "dough";
import { Vec, pinned } from "../rust/vec.ts";
import { i64OfFloat } from "../rust/integers.ts";
import { numberIsFinite, numberRound } from "../rust/formatting.ts";
import { U_INTERNAL_PROGRAM_ERROR } from "./constants-3.ts";
import { ComplexUnitsConverter } from "./records-2.ts";
import { DecimalQuantity } from "./records-3.ts";
import { RoundingImpl, SingleUnitImpl } from "./records-9.ts";
import { ThrownUErrorCode, UnitsComplexconverterPart } from "./records-11.ts";
import type { UnitsConverter } from "./records-11.ts";
import { quickSort_UsizeAndSingleUnitImplFn } from "./icu-common-uarrsort.ts";
import { roundingImplApply } from "./icu-i18n-number-rounding.ts";
import {
  conversionRatesLoad,
  isBiggerUnit,
  newUnitsConverter,
  unitsConverterConvert,
  unitsConverterConvertInverse,
} from "./icu-i18n-units-converter.ts";
import {
  decimalQuantityConvertToAccurateDouble,
  decimalQuantityDefault,
  decimalQuantitySetToDouble,
  decimalQuantityToDouble,
} from "./icu-i18n-number-decimalquantity.ts";
import { tryCollectResults_UnitsComplexconverterPartMapZipChainOnceSing3glunb } from "./icu-common-memory.ts";

/** Converts from the biggest of `parts`. */
export function newComplexUnitsConverter(parts: Lasting<SingleUnitImpl[]>): ComplexUnitsConverter {
  const rates = conversionRatesLoad();
  if (!(parts.length > 0)) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
  let biggest: SingleUnitImpl = parts[0];
  for (let i = 1; i < parts.length; i++) {
    const part = parts[i];
    if (isBiggerUnit(part, biggest, rates)) biggest = part;
  }
  const all = pinned(new Vec<[usize, SingleUnitImpl]>());
  all.reserve(0 + parts.length);
  for (let item = 0; item < parts.length; item++) {
    all.push([item, parts[item]]);
  }
  quickSort_UsizeAndSingleUnitImplFn(all.all(), (left: [usize, SingleUnitImpl], right: [usize, SingleUnitImpl]): i32 => {
    let result: boolean | ThrownUErrorCode;
    try {
      result = isBiggerUnit(left[1], right[1], rates);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    const result2: boolean | ThrownUErrorCode = result;
    const x: boolean | ThrownUErrorCode = result2;
    const y = true as boolean | ThrownUErrorCode;
    return (
      0 -
      bitOf(
        x instanceof ThrownUErrorCode ? y instanceof ThrownUErrorCode && x.error === y.error : !(y instanceof ThrownUErrorCode) && x === y,
      )
    );
  });
  const all2: Lasting<SingleUnitImpl[]> = [biggest];
  const all3: Lasting<[usize, SingleUnitImpl][]> = all.all();
  const all4: Lasting<[usize, SingleUnitImpl][]> = all.all();
  const count = 1 + all3.length;
  const count2 = Math.min(count, all4.length);
  const all5: Pinned<Vec<UnitsComplexconverterPart | ThrownUErrorCode>> = pinned(new Vec<UnitsComplexconverterPart | ThrownUErrorCode>());
  all5.reserve(0 + count2);
  for (let i = 0; i < count2; i++) {
    let x: SingleUnitImpl;
    if (i < 1) {
      x = all2[i];
    } else {
      const x2 = all3[i - 1];
      x = x2[1];
    }
    let result: UnitsComplexconverterPart | ThrownUErrorCode;
    try {
      const x2 = all4[i];
      const index = x2[0];
      const target = x2[1];
      const x3: UnitsConverter = newUnitsConverter(x, target, rates);
      result = new UnitsComplexconverterPart(x3, index);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = e;
    }
    const result2: UnitsComplexconverterPart | ThrownUErrorCode = result;
    all5.push(result2);
  }
  const integerParts = pinned(tryCollectResults_UnitsComplexconverterPartMapZipChainOnceSing3glunb(all5.all()));
  const x: UnitsComplexconverterPart | null = integerParts.length > 0 ? integerParts.pop() : null;
  if (x === null) throw new ThrownUErrorCode(U_INTERNAL_PROGRAM_ERROR);
  return new ComplexUnitsConverter(integerParts.moved(), x);
}

/** Replaces `quantity` with the smallest part and returns the others, in the order of the identifier. */
export function complexUnitsConverterConvert(
  complexUnitsConverter: Pinned<ComplexUnitsConverter>,
  quantity: Pinned<DecimalQuantity>,
  rounder: Pinned<RoundingImpl>,
): Vec<i64> {
  if (quantity.isApproximate) decimalQuantityConvertToAccurateDouble(quantity);
  const amount: number = decimalQuantityToDouble(quantity);
  let amount2: number = amount as number;
  let sign: i64 = 1n as i64;
  if (amount2 < 0) {
    amount2 = -amount2;
    sign = -1n;
  }
  const all = pinned(new Vec<i64>());
  all.resize(complexUnitsConverter.integerParts.length + 1, 0n);
  const all2: Lasting<UnitsComplexconverterPart[]> = complexUnitsConverter.integerParts.all();
  for (const part of all2) {
    amount2 = unitsConverterConvert(part.converter, amount2);
    let value: i64;
    if (!rawEquals(amount2, amount2)) {
      value = 0n;
    } else {
      const d: number = Math.floor(+(amount2 * (1 + floatOf(0x3cb0000000000000n))));
      value = d < 9223372036854776000 ? i64OfFloat(d) : -0x8000000000000000n;
    }
    const at = part.index;
    if (at < all.length) all.room[at] = value;
    const remainder: number = amount2 - Number(value);
    amount2 = remainder < 0 ? 0 : remainder;
  }
  amount2 = unitsConverterConvert(complexUnitsConverter.smallest.converter, amount2);
  if (numberIsFinite(+amount2)) {
    const rounded = pinned(decimalQuantityDefault());
    decimalQuantitySetToDouble(rounded, amount2);
    roundingImplApply(rounder, rounded);
    amount2 = complexUnitsConverterCarry(complexUnitsConverter, decimalQuantityToDouble(rounded), all.all());
  }
  const all3: Lasting<i64[]> = all.all();
  for (let i = 0; i < all3.length; i++) {
    all3[i] = wrapI64(all3[i] * sign);
  }
  decimalQuantitySetToDouble(quantity, amount2 * Number(sign));
  return all.moved();
}

/** Carries 12 inches into a foot, 3 feet into a yard and so on. Returns the remainder of `rounded`. */
export function complexUnitsConverterCarry(
  complexUnitsConverter: Pinned<ComplexUnitsConverter>,
  rounded: number,
  values: Lasting<i64[]>,
): number {
  if (!(complexUnitsConverter.integerParts.length > 0)) return rounded;
  const biggest = complexUnitsConverter.integerParts.room[0];
  const middle: Lasting<UnitsComplexconverterPart[]> = subarray(
    complexUnitsConverter.integerParts.room,
    1,
    complexUnitsConverter.integerParts.length,
  );
  const d: number = Math.floor(
    +(unitsConverterConvertInverse(complexUnitsConverter.smallest.converter, rounded) * (1 + floatOf(0x3cb0000000000000n))),
  );
  let carry: i64 = d < 9223372036854776000 ? i64OfFloat(d) : -0x8000000000000000n;
  if (carry <= 0n) return rounded;
  const remainder: number = rounded - unitsConverterConvert(complexUnitsConverter.smallest.converter, Number(carry));
  for (let i = middle.length - 1; i >= 0; i--) {
    const x = middle[i];
    const converter = x.converter;
    const index = x.index;
    let x2: i64;
    if (index < values.length) {
      const value = values[index];
      x2 = value;
    } else {
      x2 = 0n;
    }
    const value: i64 = wrapI64(x2 + carry);
    if (index < values.length) values[index] = value;
    const d2: number = Math.floor(+(unitsConverterConvertInverse(converter, Number(value)) * (1 + floatOf(0x3cb0000000000000n))));
    carry = d2 < 9223372036854776000 ? i64OfFloat(d2) : -0x8000000000000000n;
    if (carry <= 0n) return remainder;
    const d3: number = numberRound(+unitsConverterConvert(converter, Number(carry)));
    const value2: i64 = wrapI64(value - (d3 < 9223372036854776000 ? i64OfFloat(d3) : -0x8000000000000000n));
    if (index < values.length) values[index] = value2;
  }
  const x2 = biggest.index;
  const at = biggest.index;
  let x: i64;
  if (at < values.length) {
    const value = values[at];
    x = value;
  } else {
    x = 0n;
  }
  const value: i64 = wrapI64(x + carry);
  if (x2 < values.length) values[x2] = value;
  return remainder;
}
