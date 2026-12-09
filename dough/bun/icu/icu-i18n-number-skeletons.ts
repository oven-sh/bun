// Made by tools/from-rust/bun.sh.
import { ch, u64 } from "dough";
import { NOTHING, cut, isAsciiUpper, isText, startsWithText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { listed, stripPrefix, stripSuffix, zeros } from "../rust/buf.ts";
import { halvesOf } from "../rust/wide.ts";
import { pinned } from "../rust/vec.ts";
import { checkedAddU16, checkedMulU16, toDigit } from "../rust/integers.ts";
import { U_UNSUPPORTED_ERROR } from "./constants-3.ts";
import { Digits } from "./records-3.ts";
import { Grouper } from "./records-4.ts";
import { MacroProps } from "./records-5.ts";
import type { LocidStorage } from "./records-5.ts";
import { MeasureUnitKind, NumberFluentNotationKind, NumberSkeletonsSetting } from "./records-7.ts";
import type { MeasureUnit, NumberFluentNotation } from "./records-7.ts";
import { RoundingKind, RoundingMode, ScientificHandler, SignDisplay, SplitIterator } from "./records-9.ts";
import type { Rounding } from "./records-9.ts";
import { ThrownUErrorCode, UnitWidth } from "./records-11.ts";
import { BYTES_20 } from "./literals.ts";
import { GROUPER_AUTO, GROUPER_MIN2, GROUPER_OFF, GROUPER_ON_ALIGNED, MEASUNIT_KEYS } from "./tables-5.ts";
import { packedStrsAt_51772 } from "./icu-common-packed-strs.ts";
import { cstringSplitOnce } from "./icu-common-cstring.ts";
import { MEASURE_UNIT_PERCENT, hasSubtype, measureUnitForIdentifier } from "./icu-i18n-measunit.ts";
import { newMacroProps } from "./icu-i18n-number-fluent.ts";
import { splitIteratorNext } from "./core-string-immutable.ts";

/** Parses a run of `required` and a run of '#', as in "00##" and "@@#". Also returns the rest of `text`. */
export function parseDigits(text: Bytes, required: u8): [Digits, Bytes] {
  let count = 0;
  for (const item of text) {
    if (item !== required) break;
    count++;
  }
  const x: [Bytes, Bytes] = count <= text.length ? [cut(text, 0, count), cut(text, count)] : [NOTHING, NOTHING];
  const min: Bytes = x[0];
  const text2: Bytes = x[1];
  let count2 = 0;
  for (const item of text2) {
    if (item !== ch("#")) break;
    count2++;
  }
  const x2: [Bytes, Bytes] = count2 <= text2.length ? [cut(text2, 0, count2), cut(text2, count2)] : [NOTHING, NOTHING];
  const optional: Bytes = x2[0];
  const text3: Bytes = x2[1];
  const min2 = (min.length << 16) >> 16;
  const max = ((min.length + optional.length) << 16) >> 16;
  return [new Digits(min2, max), text3];
}

/** Parses "0.05" and "50.", but not "0.01". */
export function parseIncrement(text: Bytes): Rounding | null {
  const x: [Bytes, Bytes | null] = cstringSplitOnce(text, ch("."));
  if (!(x[1] !== null)) return null;
  const integer: Bytes = x[0];
  const fraction: Bytes = x[1]!;
  let sum: u16 | null = 0;
  outer: {
    for (const item of integer) {
      if (sum === null) break outer;
      const soFar: u16 = sum;
      const f = (sum2: u16, given: u8): u16 | null => {
        const x2: u16 | null = checkedMulU16(sum2, 10);
        if (x2 === null) return null;
        const x3: u32 | null = toDigit(given, 10);
        if (x3 === null) return null;
        return checkedAddU16(x2, x3 & 0xffff);
      };
      sum = f(soFar, item);
    }
    for (const item of fraction) {
      if (sum === null) break outer;
      const soFar: u16 = sum;
      const f = (sum2: u16, given: u8): u16 | null => {
        const x2: u16 | null = checkedMulU16(sum2, 10);
        if (x2 === null) return null;
        const x3: u32 | null = toDigit(given, 10);
        if (x3 === null) return null;
        return checkedAddU16(x2, x3 & 0xffff);
      };
      sum = f(soFar, item);
    }
  }
  if (sum === null) return null;
  return sum > 1
    ? {
        kind: RoundingKind.Increment,
        mantissa: halvesOf(u64(sum)),
        magnitude: 0 - ((fraction.length << 16) >> 16),
        minFraction: (fraction.length << 16) >> 16,
      }
    : null;
}

/** Parses ".00#", "@@#", ".00#/@@#r", ".00#/@@#s" and "precision-increment/0.05". */
export function parsePrecision(stem: Bytes, option: Bytes | null): Rounding | null {
  if (isText(stem, "precision-increment") && option !== null) return parseIncrement(option);
  if (stem.length >= 1 && stem[0] === ch("@") && option === null) {
    const x: [Digits, Bytes] = parseDigits(stem, ch("@"));
    if (x[1].length === 0) {
      const digits = x[0];
      return { kind: RoundingKind.Significant, value: digits };
    }
    return null;
  }
  if (stem.length >= 1 && stem[0] === ch(".")) {
    const digits: Bytes = cut(stem, 1);
    const x: [Digits, Bytes] = parseDigits(digits, ch("0"));
    const x2: [Digits, Bytes] | null = option !== null ? parseDigits(option, ch("@")) : null;
    if (x[1].length === 0 && x2 === null) {
      const fraction = x[0];
      return { kind: RoundingKind.Fraction, value: fraction };
    }
    if (x[1].length === 0 && x2 !== null && x2[1].length === 1 && (x2[1][0] === ch("r") || x2[1][0] === ch("s"))) {
      const fraction = x[0];
      const significant = x2[0];
      const priority = x2[1][0];
      if (significant.min > 0) {
        return { kind: RoundingKind.FractionSignificant, fraction, significant, relaxed: priority === ch("r") };
      }
    }
    return null;
  }
  return null;
}

export function parseUnit(stem: Bytes, option: Bytes | null): MeasureUnit | null {
  if (isText(stem, "percent") && option === null) return MEASURE_UNIT_PERCENT();
  if (isText(stem, "unit") && option !== null) {
    let result: MeasureUnit | null;
    try {
      result = measureUnitForIdentifier(option);
    } catch (e) {
      if (!(e instanceof ThrownUErrorCode)) throw e;
      result = null;
    }
    return result;
  }
  if (isText(stem, "measure-unit") && option !== null) {
    const x: Bytes | null = stripPrefix(option, "duration-");
    if (x === null) return null;
    let found: Bytes | null = null;
    for (let i = 0; i < 50; i++) {
      const item: Bytes = packedStrsAt_51772(MEASUNIT_KEYS, i);
      if (hasSubtype(item, x)) {
        found = item;
        break;
      }
    }
    const result: Bytes | null = found;
    return result !== null && startsWithText(result, "duration/") ? { kind: MeasureUnitKind.Named, value: result } : null;
  }
  if (isText(stem, "currency") && option !== null && option.length === 3) {
    const a = option[0];
    const b = option[1];
    const c = option[2];
    const all = listed([a, b, c]);
    if (all.every(x => isAsciiUpper(x))) {
      return { kind: MeasureUnitKind.Currency, value: [a, b, c] };
    }
  }
  return null;
}

export function parseToken(token: Bytes, macros: Pinned<MacroProps>): NumberSkeletonsSetting | null {
  const mode: Bytes | null = stripPrefix(token, "rounding-mode-");
  if (mode !== null) {
    let x: RoundingMode;
    if (isText(mode, "ceiling")) {
      x = RoundingMode.Ceiling;
    } else if (isText(mode, "floor")) {
      x = RoundingMode.Floor;
    } else if (isText(mode, "down")) {
      x = RoundingMode.Down;
    } else if (isText(mode, "up")) {
      x = RoundingMode.Up;
    } else if (isText(mode, "half-even")) {
      x = RoundingMode.HalfEven;
    } else if (isText(mode, "half-ceiling")) {
      x = RoundingMode.HalfCeiling;
    } else if (isText(mode, "half-floor")) {
      x = RoundingMode.HalfFloor;
    } else if (isText(mode, "half-down")) {
      x = RoundingMode.HalfDown;
    } else if (isText(mode, "half-up")) {
      x = RoundingMode.HalfUp;
    } else {
      return null;
    }
    macros.rounder.mode = x as RoundingMode;
    return NumberSkeletonsSetting.Mode;
  }
  const zeros2: Bytes | null = stripPrefix(token, "integer-width/*");
  if (zeros2 !== null) {
    let count = 0;
    for (const item of zeros2) {
      if (item !== ch("0")) break;
      count++;
    }
    const x: [Bytes, Bytes] = count <= zeros2.length ? [cut(zeros2, 0, count), cut(zeros2, count)] : [NOTHING, NOTHING];
    if (!(x[0].length >= 1 && x[1].length === 0)) return null;
    const zeros3: Bytes = x[0];
    macros.minIntegerDigits = zeros3.length | 0;
    return NumberSkeletonsSetting.Integer;
  }
  const sign: Bytes | null = stripPrefix(token, "sign-");
  if (sign !== null) {
    let lhs: SignDisplay;
    let lhs2: boolean;
    if (isText(sign, "auto")) {
      lhs = SignDisplay.Auto;
      lhs2 = false;
    } else if (isText(sign, "always")) {
      lhs = SignDisplay.Always;
      lhs2 = false;
    } else if (isText(sign, "never")) {
      lhs = SignDisplay.Never;
      lhs2 = false;
    } else if (isText(sign, "except-zero")) {
      lhs = SignDisplay.ExceptZero;
      lhs2 = false;
    } else if (isText(sign, "negative")) {
      lhs = SignDisplay.Negative;
      lhs2 = false;
    } else if (isText(sign, "accounting")) {
      lhs = SignDisplay.Auto;
      lhs2 = true;
    } else if (isText(sign, "accounting-always")) {
      lhs = SignDisplay.Always;
      lhs2 = true;
    } else if (isText(sign, "accounting-except-zero")) {
      lhs = SignDisplay.ExceptZero;
      lhs2 = true;
    } else if (isText(sign, "accounting-negative")) {
      lhs = SignDisplay.Negative;
      lhs2 = true;
    } else {
      return null;
    }
    macros.sign = lhs;
    macros.isAccounting = lhs2;
    return NumberSkeletonsSetting.Sign;
  }
  const strategy: Bytes | null = stripPrefix(token, "group-");
  if (strategy !== null) {
    let x: Grouper;
    if (isText(strategy, "off")) {
      x = GROUPER_OFF;
    } else if (isText(strategy, "min2")) {
      x = GROUPER_MIN2;
    } else if (isText(strategy, "auto")) {
      x = GROUPER_AUTO;
    } else if (isText(strategy, "on-aligned")) {
      x = GROUPER_ON_ALIGNED;
    } else {
      return null;
    }
    macros.grouper = x as Grouper;
    return NumberSkeletonsSetting.Group;
  }
  const width: Bytes | null = stripPrefix(token, "unit-width-");
  if (width !== null) {
    let x: UnitWidth;
    if (isText(width, "narrow")) {
      x = UnitWidth.Narrow;
    } else if (isText(width, "short")) {
      x = UnitWidth.Short;
    } else if (isText(width, "full-name")) {
      x = UnitWidth.FullName;
    } else if (isText(width, "iso-code")) {
      x = UnitWidth.IsoCode;
    } else if (isText(width, "formal")) {
      x = UnitWidth.Formal;
    } else if (isText(width, "hidden")) {
      x = UnitWidth.Hidden;
    } else {
      return null;
    }
    macros.unitWidth = x as UnitWidth;
    return NumberSkeletonsSetting.Width;
  }
  let x: NumberFluentNotation;
  if (isText(token, "compact-short")) {
    x = { kind: NumberFluentNotationKind.Compact, isLong: false };
  } else if (isText(token, "compact-long")) {
    x = { kind: NumberFluentNotationKind.Compact, isLong: true };
  } else if (isText(token, "scientific")) {
    x = { kind: NumberFluentNotationKind.Scientific, value: new ScientificHandler(1, false, 1, false) };
  } else if (isText(token, "engineering")) {
    x = { kind: NumberFluentNotationKind.Scientific, value: new ScientificHandler(3, false, 1, false) };
  } else {
    if (isText(token, "scale/100")) {
      macros.scale = 2;
      return NumberSkeletonsSetting.Scale;
    }
    if (
      (token.length >= 1 && (token[0] === ch(".") || token[0] === ch("@"))) ||
      (token.length >= 2 && token[0] === ch("p") && token[1] === ch("r"))
    ) {
      const precision: Bytes | null = stripSuffix(token, "/w");
      const x2: [Bytes, Bytes | null] = cstringSplitOnce(precision ?? token, ch("/"));
      const stem: Bytes = x2[0];
      const option: Bytes | null = x2[1];
      const x3: Rounding | null = parsePrecision(stem, option);
      if (x3 === null) return null;
      macros.rounder.rounding = x3;
      macros.rounder.hideZerosIfWhole = precision !== null;
      return NumberSkeletonsSetting.Precision;
    }
    const x2: [Bytes, Bytes | null] = cstringSplitOnce(token, ch("/"));
    const stem: Bytes = x2[0];
    const option: Bytes | null = x2[1];
    const x3: MeasureUnit | null = parseUnit(stem, option);
    if (x3 === null) return null;
    macros.unit = x3;
    return NumberSkeletonsSetting.Unit;
  }
  macros.notation = x as NumberFluentNotation;
  return NumberSkeletonsSetting.Notation;
}

export function parseTokens(text: Bytes, macros: Pinned<MacroProps>): true | null {
  let seen: u16 = 0;
  let iterator: Pinned<SplitIterator> = pinned(new SplitIterator(text, 0, BYTES_20));
  for (;;) {
    const next: Bytes | null = splitIteratorNext(iterator);
    if (next === null) break;
    if (next.length === 0) continue;
    const x: NumberSkeletonsSetting | null = parseToken(next, macros);
    if (x === null) return null;
    const setting = (1 << x) & 0xffff;
    if (!((seen & setting) === 0)) return null;
    seen |= setting;
  }
  const lacks = (setting: NumberSkeletonsSetting): boolean => (seen & ((1 << setting) & 0xffff)) === 0;
  const x = macros.notation;
  const isCompact = x.kind === NumberFluentNotationKind.Compact;
  const x2 = macros.unit;
  const isCurrency = x2.kind === MeasureUnitKind.Currency;
  if (isCompact && lacks(NumberSkeletonsSetting.Group)) macros.grouper = GROUPER_MIN2;
  const x3 = macros.unitWidth;
  const needsCurrency = x3 === UnitWidth.IsoCode || x3 === UnitWidth.Formal || x3 === UnitWidth.Hidden;
  const lacksPrecision = (isCompact || isCurrency) && lacks(NumberSkeletonsSetting.Precision);
  return !lacksPrecision && (isCurrency || !needsCurrency) ? true : null;
}

export function numberSkeletonsParse(skeleton: Lasting<u16[]>, locale: LocidStorage): MacroProps {
  const buffer: Bytes = zeros(400);
  if (!(skeleton.length <= 400)) throw new ThrownUErrorCode(U_UNSUPPORTED_ERROR);
  const text: Bytes = cut(buffer, 0, skeleton.length);
  const count = Math.min(text.length, skeleton.length);
  for (let i = 0; i < count; i++) {
    const unit = skeleton[i];
    text[i] = unit <= 255 ? unit : 0;
  }
  const macros = pinned(newMacroProps(locale));
  const x: true | null = parseTokens(text, macros);
  if (x === null) throw new ThrownUErrorCode(U_UNSUPPORTED_ERROR);
  return macros.moved();
}
