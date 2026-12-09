// Made by tools/from-rust/bun.sh.
import { ch, copyOver, load16, rawEquals } from "dough";
import { unreachable } from "../rust/core.ts";
import { NOTHING, cut, isSame, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Buf, listed, orderOfBytes } from "../rust/buf.ts";
import { pinned } from "../rust/vec.ts";
import { aim, aimed, oneOf } from "../rust/pointers.ts";
import type { Aim } from "../rust/pointers.ts";
import { numberAbs, numberPowf, usizeOfFloat } from "../rust/formatting.ts";
import { wrappingAbsI32 } from "../rust/rare.ts";
import { MAX_BEAUFORT } from "./constants.ts";
import { UMEASURE_PREFIX_INTERNAL_ONE_BIN, UMEASURE_PREFIX_ONE, U_INVALID_FORMAT_ERROR, U_RESOURCE_TYPE_MISMATCH } from "./constants-3.ts";
import { Factor } from "./records-3.ts";
import { ResourceTable, ResourceValue } from "./records-8.ts";
import { SingleUnitImpl, SmallChars } from "./records-9.ts";
import { ThrownUErrorCode, UnitsConverterKind, UnitsConverterMappingKind } from "./records-11.ts";
import type { UnitsConverter, UnitsConverterMapping } from "./records-11.ts";
import { BYTES_2A_2F, BYTES_CONVERTUNITS, BYTES_FACTOR, BYTES_FT__TO__M } from "./literals.ts";
import { BYTES_OFFSET, BYTES_SPECIAL, BYTES_UNITS } from "./literals-2.ts";
import { BEAUFORT_MIN_SPEEDS_AT_HAND, CONSTANTS_AT_HAND } from "./tables.ts";
import { UCURR_GET_NAME_TABLE } from "./tables-2.ts";
import { CONSTANT_NAMES } from "./tables-5.ts";
import { ToDenOfFactor, ToNumOfFactor } from "./behind.ts";
import { smallCharsAdd, smallCharsDeref } from "./icu-common-charstr.ts";
import { packedStrsAt_16166 } from "./icu-common-packed-strs.ts";
import { cstringSplitOnce } from "./icu-common-cstring.ts";
import { stringToDouble } from "./icu-i18n-number-decnum.ts";
import { entryOpenDirect } from "./icu-common-uresbund-2.ts";
import { uResourceBundleGetByKey, uResourceBundleRoot } from "./icu-common-uresbund-3.ts";
import { resGetDataString } from "./icu-common-uresdata.ts";
import { resourceTableGet, resourceValueGetTable } from "./icu-common-uresdata-2.ts";
import { indexOfAny } from "./core-string-immutable.ts";

export function conversionRatesLoad(): Pinned<ResourceTable> {
  "use inline";
  const x = entryOpenDirect(null, BYTES_UNITS);
  const rates = pinned(uResourceBundleGetByKey(pinned(uResourceBundleRoot(x, x)), BYTES_CONVERTUNITS));
  const x2 = resourceValueGetTable(rates.resource);
  return x2;
}

/** Returns "factor", "offset" or "special" of `unit` up to a character that is not invariant, or else an empty text. */
export function conversionRatesGet(
  conversionRates: Pinned<ResourceTable>,
  unit: SingleUnitImpl,
  key: Bytes,
  isKept: (a: u16) => boolean,
): SmallChars {
  const rate: ResourceValue | null = resourceTableGet(conversionRates, unit.simpleUnit.id);
  let x: Bytes | null;
  if (rate !== null) {
    const f = (rate2: ResourceValue): Bytes | null => {
      let result: Bytes | null;
      try {
        let result2: Pinned<ResourceTable> | null;
        try {
          result2 = resourceValueGetTable(rate2);
        } catch (e) {
          if (!(e instanceof ThrownUErrorCode)) throw e;
          result2 = null;
        }
        const result22: Pinned<ResourceTable> | null = result2;
        if (result22 === null) return null;
        const x2: ResourceValue | null = resourceTableGet(result22, key);
        if (x2 === null) return null;
        const x3: Bytes | null = resGetDataString(x2.entry.data, x2.res);
        if (x3 === null) throw new ThrownUErrorCode(U_RESOURCE_TYPE_MISMATCH);
        const to = Math.trunc(x3.length / 2);
        let x4: Bytes;
        if (to > 0) {
          const to2 = to - 1;
          const units: Bytes = x3.subarray(0, to2 * 2);
          x4 = units;
        } else {
          x4 = listed([]);
        }
        const x42: Bytes = x4;
        result = x42;
      } catch (e) {
        if (!(e instanceof ThrownUErrorCode)) throw e;
        result = null;
      }
      const result2: Bytes | null = result;
      return result2;
    };
    x = f(rate);
  } else {
    x = null;
  }
  const chars2 = pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  const rows: Bytes = x !== null ? x : listed([]);
  const to = Math.trunc(rows.length / 2);
  for (let i = 0; i < to; i++) {
    const item = load16(rows, i * 2);
    if (!isKept(item)) continue;
    const at = item >>> 5;
    const item2 = at < 4 && (UCURR_GET_NAME_TABLE[at] & (1 << (item & 31))) !== 0 ? item & 255 : 0;
    if (item2 === 0) break;
    smallCharsAdd(chars2, item2);
  }
  return chars2.moved();
}

export function FACTOR_ONE(): Pinned<Factor> {
  return pinned(new Factor(1, 1, 0, new Array<i32>(15).fill(0)));
}

/** The power of `unit` is positive. */
export function factorToBase(unit: SingleUnitImpl, rates: Pinned<ResourceTable>): Factor {
  const factor = pinned(
    factorParse(smallCharsDeref(pinned(conversionRatesGet(rates, unit, BYTES_FACTOR, (given: u16): boolean => given !== 32)))),
  );
  const x: [Bytes, Bytes | null] = cstringSplitOnce(
    smallCharsDeref(pinned(conversionRatesGet(rates, unit, BYTES_OFFSET, (given: u16): boolean => true))),
    ch("/"),
  );
  let offset: number;
  if (x[1] !== null) {
    const dividend: Bytes = x[0];
    const divisor: Bytes = x[1]!;
    const x2: number | null = stringToDouble(dividend);
    if (x2 === null) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
    const x3: number | null = stringToDouble(divisor);
    if (x3 === null) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
    offset = x2 / x3;
  } else {
    const offset2: Bytes = x[0];
    const x2: number | null = stringToDouble(offset2);
    if (x2 === null) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
    offset = x2;
  }
  factor.offset = offset < 0 ? 0 : offset;
  if (unit.unitPrefix !== UMEASURE_PREFIX_ONE)
    factorMultiplyByPower(
      factor,
      (unit.unitPrefix < 0 ? 0x400 : 10) as number,
      unit.unitPrefix < 0 ? (unit.unitPrefix - UMEASURE_PREFIX_INTERNAL_ONE_BIN) | 0 : (unit.unitPrefix - UMEASURE_PREFIX_ONE) | 0,
    );
  const power = unit.dimensionality;
  const all: Lasting<i32[]> = factor.exponents.slice();
  const all2: Lasting<i32[]> = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 15; i++) {
    all2[i] = Math.imul(all[i], power) | 0;
  }
  copyOver(factor.exponents, 0, all2);
  const next: number = numberPowf(+factor.den, +(power as number));
  factor.num = numberPowf(+factor.num, +(power as number));
  factor.den = next;
  return factor.moved();
}

/** Parses "ft_to_m*1007/gal_to_m3*3". Everything after the first '/' is in the denominator. */
export function factorParse(text: Bytes): Factor {
  const factor = FACTOR_ONE();
  let signum: i32 = 1 as i32;
  while (text.length !== 0) {
    const end = indexOfAny(text, BYTES_2A_2F) ?? text.length;
    const x: [Bytes, Bytes] = end <= text.length ? [cut(text, 0, end), cut(text, end)] : [NOTHING, NOTHING];
    const element: Bytes = x[0];
    const rest: Bytes = x[1];
    factorAddElement(factor, element, signum);
    if (rest.length >= 1 && rest[0] === ch("/")) signum = -1;
    text = 1 <= rest.length ? cut(rest, 1) : NOTHING;
  }
  return factor.moved();
}

export function factorAddElement(factor: Pinned<Factor>, element: Bytes, signum: i32): void {
  let name: Bytes;
  let power: i32;
  if (isText(element, "ft2_to_m2")) {
    name = BYTES_FT__TO__M;
    power = 2;
  } else if (isText(element, "ft3_to_m3")) {
    name = BYTES_FT__TO__M;
    power = 3;
  } else if (isText(element, "in3_to_m3")) {
    factor.den *= numberPowf(+1728, +(signum as number));
    name = BYTES_FT__TO__M;
    power = 3;
  } else if (isText(element, "gal_to_m3")) {
    factor.num *= numberPowf(+231, +(signum as number));
    factor.den *= numberPowf(+1728, +(signum as number));
    name = BYTES_FT__TO__M;
    power = 3;
  } else {
    name = element;
    power = 1;
  }
  let found: [Bytes, Aim<i32>] | null = null;
  for (let i = 0; i < 15; i++) {
    const item: Bytes = packedStrsAt_16166(CONSTANT_NAMES, i);
    if (isSame(item, name)) {
      found = [item, oneOf<i32>(factor.exponents, i)];
      break;
    }
  }
  const result: [Bytes, Aim<i32>] | null = found;
  if (result !== null) {
    const exponent: Aim<i32> = result[1];
    aim<i32>(exponent, (aimed<i32>(exponent) + (Math.imul(power, signum) | 0)) | 0);
  } else {
    const x: number | null = stringToDouble(element);
    if (x === null) throw new ThrownUErrorCode(U_INVALID_FORMAT_ERROR);
    const to = signum === -1 ? new ToDenOfFactor(factor) : new ToNumOfFactor(factor);
    aim<number>(to, aimed<number>(to) * x);
  }
}

export function factorMultiplyByPower(factor: Pinned<Factor>, base: number, exponent: i32): void {
  "use inline";
  const to = exponent < 0 ? new ToDenOfFactor(factor) : new ToNumOfFactor(factor);
  aim<number>(to, aimed<number>(to) * numberPowf(+base, +(wrappingAbsI32(exponent) as number)));
}

export function factorDivideBy(factor: Pinned<Factor>, other: Pinned<Factor>): void {
  factor.num *= other.den;
  factor.den *= other.num;
  const all: Lasting<i32[]> = factor.exponents;
  for (let i = 0; i < 15; i++) {
    const rhs = other.exponents[i];
    all[i] = (all[i] - rhs) | 0;
  }
}

/** Returns numerator and denominator. */
export function factorIntoFraction(factor: Pinned<Factor>): [number, number] {
  for (let i = 0; i < 15; i++) {
    const item = factor.exponents[i];
    const item2: number = CONSTANTS_AT_HAND[i];
    if (item === 0) continue;
    factorMultiplyByPower(factor, item2, item);
  }
  return [factor.num, factor.den];
}

export function isBiggerUnit(first: SingleUnitImpl, second: SingleUnitImpl, rates: Pinned<ResourceTable>): boolean {
  const first2: Bytes = smallCharsDeref(
    first.dimensionality === 1 && first.unitPrefix === UMEASURE_PREFIX_ONE
      ? pinned(conversionRatesGet(rates, first, BYTES_SPECIAL, (given: u16): boolean => true))
      : pinned(new SmallChars(new Uint8Array(64), 0, new Buf())),
  );
  const second2: Bytes = smallCharsDeref(
    second.dimensionality === 1 && second.unitPrefix === UMEASURE_PREFIX_ONE
      ? pinned(conversionRatesGet(rates, second, BYTES_SPECIAL, (given: u16): boolean => true))
      : pinned(new SmallChars(new Uint8Array(64), 0, new Buf())),
  );
  if (!(first2.length === 0 && second2.length === 0)) return orderOfBytes(first2, second2) > 0;
  const size = (unit: SingleUnitImpl): number => {
    const x = pinned(factorToBase(unit, rates));
    const x2: [number, number] = factorIntoFraction(x);
    return x2[0] / x2[1];
  };
  return size(first) > size(second);
}

export function beaufortToBase(value: number): number {
  if (!rawEquals(value, value)) return value;
  const value2 = Math.min(usizeOfFloat(numberAbs(+value) + 0.5), MAX_BEAUFORT);
  let x: number;
  if (value2 < 19) {
    const value3 = BEAUFORT_MIN_SPEEDS_AT_HAND[value2];
    x = value3;
  } else {
    x = 0;
  }
  const at = value2 + 1;
  let x2: number;
  if (at < 19) {
    const value3 = BEAUFORT_MIN_SPEEDS_AT_HAND[at];
    x2 = value3;
  } else {
    x2 = 0;
  }
  return (x + x2) / 2;
}

/** A speed on a boundary gets the range that the binary search tests first. NaN gets the first range tested. */
export function baseToBeaufort(speed: number): number {
  const speed2: number = numberAbs(+speed);
  let x: number;
  if (MAX_BEAUFORT < 19) {
    const value = BEAUFORT_MIN_SPEEDS_AT_HAND[MAX_BEAUFORT];
    x = value;
  } else {
    x = 0;
  }
  if (speed2 >= x) return MAX_BEAUFORT as number;
  const end = MAX_BEAUFORT + 1;
  let start: usize = 0 as usize;
  let end2: usize = end as usize;
  for (;;) {
    const mid = 0 + Math.trunc((start + end2) / 2);
    let x2: number;
    if (mid < 19) {
      const value = BEAUFORT_MIN_SPEEDS_AT_HAND[mid];
      x2 = value;
    } else {
      x2 = 0;
    }
    if (speed2 < x2) {
      end2 = mid;
    } else {
      const at = mid + 1;
      let x3: number;
      if (at < 19) {
        const value = BEAUFORT_MIN_SPEEDS_AT_HAND[at];
        x3 = value;
      } else {
        x3 = 0;
      }
      if (speed2 > x3) {
        start = mid + 1;
      } else {
        return mid as number;
      }
    }
  }
}

export function newUnitsConverterMapping(unit: SingleUnitImpl, special: Bytes, rates: Pinned<ResourceTable>): UnitsConverterMapping {
  if (special.length === 0) {
    const x = pinned(factorToBase(unit, rates));
    const x2: [number, number] = factorIntoFraction(x);
    return { kind: UnitsConverterMappingKind.Fraction, first: x2[0], second: x2[1] };
  }
  if (isText(special, "beaufort")) {
    return { kind: UnitsConverterMappingKind.Beaufort };
  }
  return { kind: UnitsConverterMappingKind.Identity };
}

export function newUnitsConverter(source: SingleUnitImpl, target: SingleUnitImpl, rates: Pinned<ResourceTable>): UnitsConverter {
  const specialSource =
    source.dimensionality === 1 && source.unitPrefix === UMEASURE_PREFIX_ONE
      ? pinned(conversionRatesGet(rates, source, BYTES_SPECIAL, (given: u16): boolean => true))
      : pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  const specialTarget =
    target.dimensionality === 1 && target.unitPrefix === UMEASURE_PREFIX_ONE
      ? pinned(conversionRatesGet(rates, target, BYTES_SPECIAL, (given: u16): boolean => true))
      : pinned(new SmallChars(new Uint8Array(64), 0, new Buf()));
  if (!(smallCharsDeref(specialSource).length === 0) || !(smallCharsDeref(specialTarget).length === 0)) {
    return {
      kind: UnitsConverterKind.Special,
      source: newUnitsConverterMapping(source, smallCharsDeref(specialSource), rates),
      target: newUnitsConverterMapping(target, smallCharsDeref(specialTarget), rates),
    };
  }
  const factor = pinned(factorToBase(source, rates));
  const targetToBase = pinned(factorToBase(target, rates));
  let sourceOffset: number = 0 as number;
  let targetOffset: number = 0 as number;
  if (
    (source.dimensionality as i32) === 1 &&
    (source.unitPrefix as i32) === UMEASURE_PREFIX_ONE &&
    (target.dimensionality as i32) === 1 &&
    (target.unitPrefix as i32) === UMEASURE_PREFIX_ONE
  ) {
    sourceOffset = (factor.offset * factor.den) / factor.num;
    targetOffset = (targetToBase.offset * targetToBase.den) / targetToBase.num;
  }
  factorDivideBy(factor, targetToBase);
  const x: [number, number] = factorIntoFraction(factor);
  const num: number = x[0];
  const den: number = x[1];
  return { kind: UnitsConverterKind.Linear, num, den, sourceOffset, targetOffset };
}

/** A NaN keeps its sign. */
export function unitsConverterConvert(unitsConverter: UnitsConverter, amount: number): number {
  switch (unitsConverter.kind) {
    case UnitsConverterKind.Special: {
      const source = unitsConverter.source;
      const target = unitsConverter.target;
      let x: number;
      switch (source.kind) {
        case UnitsConverterMappingKind.Fraction: {
          const num = source.first;
          const den = source.second;
          x = !rawEquals(amount, amount) ? amount : (amount * num) / den;
          break;
        }
        case UnitsConverterMappingKind.Beaufort: {
          x = beaufortToBase(amount);
          break;
        }
        case UnitsConverterMappingKind.Identity: {
          x = amount;
          break;
        }
      }
      let x2: number;
      switch (target.kind) {
        case UnitsConverterMappingKind.Fraction: {
          const num = target.first;
          const den = target.second;
          x2 = !rawEquals(x, x) ? x : (x * den) / num;
          break;
        }
        case UnitsConverterMappingKind.Beaufort: {
          x2 = baseToBeaufort(x);
          break;
        }
        case UnitsConverterMappingKind.Identity: {
          x2 = x;
          break;
        }
      }
      return x2;
    }
    case UnitsConverterKind.Linear: {
      if (!rawEquals(amount, amount)) return amount;
      const num = unitsConverter.num;
      const den = unitsConverter.den;
      const sourceOffset = unitsConverter.sourceOffset;
      const targetOffset = unitsConverter.targetOffset;
      return (amount + sourceOffset) * (num / den) - targetOffset;
    }
  }
  unreachable();
}

export function unitsConverterConvertInverse(unitsConverter: UnitsConverter, amount: number): number {
  if (unitsConverter.kind === UnitsConverterKind.Special) {
    const source = unitsConverter.source;
    const target = unitsConverter.target;
    let x: number;
    switch (target.kind) {
      case UnitsConverterMappingKind.Fraction: {
        const num = target.first;
        const den = target.second;
        x = !rawEquals(amount, amount) ? amount : (amount * num) / den;
        break;
      }
      case UnitsConverterMappingKind.Beaufort: {
        x = beaufortToBase(amount);
        break;
      }
      case UnitsConverterMappingKind.Identity: {
        x = amount;
        break;
      }
    }
    let x2: number;
    switch (source.kind) {
      case UnitsConverterMappingKind.Fraction: {
        const num = source.first;
        const den = source.second;
        x2 = !rawEquals(x, x) ? x : (x * den) / num;
        break;
      }
      case UnitsConverterMappingKind.Beaufort: {
        x2 = baseToBeaufort(x);
        break;
      }
      case UnitsConverterMappingKind.Identity: {
        x2 = x;
        break;
      }
    }
    return x2;
  }
  const num = unitsConverter.num;
  const den = unitsConverter.den;
  const sourceOffset = unitsConverter.sourceOffset;
  const targetOffset = unitsConverter.targetOffset;
  return (amount + targetOffset) * (den / num) - sourceOffset;
}
