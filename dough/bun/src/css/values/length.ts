"use on demand";
"use among threads";
import { bytesOf32 } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase, numberIsSignNegative, numberIsSignPositive } from "../../../rust/formatting.ts";
import { boxed } from "../../../rust/pointers.ts";
import { ch, int, letters } from "dough";
import { eqlCaseInsensitiveAsciiCheckLength } from "../../bun-core/index.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { Feature, featureIsCompatible } from "../compat.ts";
import {
  CssTokenKind,
  type Parser,
  type ParserOptions,
  type Token,
  parserOptsNonNegative,
  serializeDimension,
  signF32,
} from "../css-parser.ts";
import { ParserErrorTag, ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import {
  f32DeepClone,
  f32Eql,
  f32Hash,
  f32Parse,
  f32ToCss,
  lengthIsCompatible as genericsLengthIsCompatible,
  lengthParse as genericsLengthParse,
  partialCmpF32,
} from "../generics.ts";
import type { Printer } from "../printer.ts";
import type { Browsers } from "../targets.ts";
import {
  type Angle,
  AngleKind,
  angleIsZero as angleAngleIsZero,
  angleMap,
  angleMulF32 as angleAngleMulF32,
  angleParse as angleAngleParse,
  anglePartialCmp as angleAnglePartialCmp,
  angleSign,
  angleToCss as angleAngleToCss,
  angleToDegrees,
  angleTryAdd as angleAngleTryAdd,
} from "./angle.ts";
import {
  type Calc,
  CalcKind,
  type MathFunction,
  MathFunctionKind,
  type RoundingStrategy,
  calcClone,
  calcEq,
  calcIsCompatible,
  calcMulF32,
  calcParse_Length2,
  calcToCss_Length,
  calcTrySign,
  lengthAddInternal as calcLengthAddInternal,
  lengthFromCalc,
  lengthIntoCalc as calcLengthIntoCalc,
  lengthMulF32 as calcLengthMulF32,
  lengthPartialCmp as calcLengthPartialCmp,
  lengthTryFromAngle,
  lengthTryMap as calcLengthTryMap,
  lengthTryOp,
  lengthTryOpTo,
  lengthTryOp_UnitFn,
  lengthTrySign as calcLengthTrySign,
} from "./calc.ts";
import {
  type DimensionPercentage,
  OfDimensionPercentageLengthValue,
  dimensionPercentageClone,
  dimensionPercentageEq_136,
  dimensionPercentageIsCompatible,
  dimensionPercentageParse,
  dimensionPercentageToCss,
} from "./percentage.ts";
import type { Wyhash } from "../../wyhash/index.ts";

export function cloneLength(length: Length): Length {
  switch (length.kind) {
    case LengthKind.Value:
      return { kind: LengthKind.Value, value: length.value };
    case LengthKind.Calc:
      return { kind: LengthKind.Calc, value: boxed<Calc<Length>>(calcClone(length.value.value, lengthClone)) };
  }
}

function cloneLengthOrNumber(lengthOrNumber: LengthOrNumber): LengthOrNumber {
  switch (lengthOrNumber.kind) {
    case LengthOrNumberKind.Number:
      return { kind: LengthOrNumberKind.Number, value: lengthOrNumber.value };
    case LengthOrNumberKind.Length:
      return { kind: LengthOrNumberKind.Length, value: cloneLength(lengthOrNumber.value) };
  }
}

export function cloneLengthPercentageOrAuto(lengthPercentageOrAuto: LengthPercentageOrAuto): LengthPercentageOrAuto {
  switch (lengthPercentageOrAuto.kind) {
    case LengthPercentageOrAutoKind.Auto:
      return { kind: LengthPercentageOrAutoKind.Auto };
    case LengthPercentageOrAutoKind.Length:
      return {
        kind: LengthPercentageOrAutoKind.Length,
        value: dimensionPercentageClone<LengthValue>(lengthPercentageOrAuto.value, lengthValueClone),
      };
  }
}

export function equalsLength(length: Length, length2: Length): boolean {
  switch (length.kind) {
    case LengthKind.Value:
      return length2.kind === LengthKind.Value && lengthValueEq(length.value, length2.value);
    case LengthKind.Calc:
      return length2.kind === LengthKind.Calc && calcEq(length.value.value, length2.value.value, lengthEqPartialEq);
  }
}

function equalsLengthOrNumber(lengthOrNumber: LengthOrNumber, lengthOrNumber2: LengthOrNumber): boolean {
  switch (lengthOrNumber.kind) {
    case LengthOrNumberKind.Number:
      return lengthOrNumber2.kind === LengthOrNumberKind.Number && lengthOrNumber.value === lengthOrNumber2.value;
    case LengthOrNumberKind.Length:
      return lengthOrNumber2.kind === LengthOrNumberKind.Length && equalsLength(lengthOrNumber.value, lengthOrNumber2.value);
  }
}

export function equalsLengthPercentageOrAuto(
  lengthPercentageOrAuto: LengthPercentageOrAuto,
  lengthPercentageOrAuto2: LengthPercentageOrAuto,
): boolean {
  switch (lengthPercentageOrAuto.kind) {
    case LengthPercentageOrAutoKind.Auto:
      return lengthPercentageOrAuto2.kind === LengthPercentageOrAutoKind.Auto;
    case LengthPercentageOrAutoKind.Length:
      return (
        lengthPercentageOrAuto2.kind === LengthPercentageOrAutoKind.Length &&
        dimensionPercentageEq_136(lengthPercentageOrAuto.value, lengthPercentageOrAuto2.value, lengthValueEq)
      );
  }
}

export function lengthClone(self: Length): Length {
  return cloneLength(self);
}

function lengthEqPartialEq(self: Length, other: Length): boolean {
  return equalsLength(self, other);
}

export function lengthOrNumberClone(self: LengthOrNumber): LengthOrNumber {
  return cloneLengthOrNumber(self);
}

export function lengthOrNumberEq(self: LengthOrNumber, other: LengthOrNumber): boolean {
  return equalsLengthOrNumber(self, other);
}

export function lengthPercentageOrAutoClone(self: LengthPercentageOrAuto): LengthPercentageOrAuto {
  return cloneLengthPercentageOrAuto(self);
}

export function lengthPercentageOrAutoEq(self: LengthPercentageOrAuto, other: LengthPercentageOrAuto): boolean {
  return equalsLengthPercentageOrAuto(self, other);
}

export function lengthValueClone(self: LengthValue): LengthValue {
  return self;
}

export function lengthOrNumberParse(input: Pinned<Parser>): LengthOrNumber {
  const result = caught(() => input.tryParse<f32>(f32Parse), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(result instanceof ThrownParseErrorParserError)) return { kind: LengthOrNumberKind.Number, value: result };
  return { kind: LengthOrNumberKind.Length, value: lengthParse(input) };
}

export function lengthOrNumberToCss(self: LengthOrNumber, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (self.kind === LengthOrNumberKind.Number) {
    const inner = self.value;
    return f32ToCss(inner, dest);
  }
  const inner = self.value;
  return lengthToCss(inner, dest);
}

/** Either a [`<length>`](https://www.w3.org/TR/css-values-4/#lengths) or a [`<number>`](https://www.w3.org/TR/css-values-4/#numbers). */
export const enum LengthOrNumberKind {
  /** A number. */
  Number,
  /** A length. */
  Length,
}
export type LengthOrNumber =
  { readonly kind: LengthOrNumberKind.Number; readonly value: f32 } | { readonly kind: LengthOrNumberKind.Length; readonly value: Length };

export function lengthOrNumberIsCompatible(self: LengthOrNumber, browsers: Browsers): boolean {
  "use inline";
  if (self.kind === LengthOrNumberKind.Length) return lengthIsCompatible(self.value, browsers);
  return true;
}

export function lengthOrNumberDefault(): LengthOrNumber {
  return { kind: LengthOrNumberKind.Number, value: Math.fround(0) };
}

/** `<length-percentage [0,∞]>` */
export function dimensionPercentageParseNonNegative(input: Pinned<Parser>): DimensionPercentage<LengthValue> {
  return input.parseWithNonNegative(true, dimensionPercentageParse);
}

export function lengthPercentageOrAutoParse(input: Pinned<Parser>): LengthPercentageOrAuto {
  return lengthPercentageOrAutoParseParse(input);
}

export function lengthPercentageOrAutoParseParse(input: Pinned<Parser>): LengthPercentageOrAuto {
  let result: LengthPercentageOrAuto | ThrownParseErrorParserError;
  try {
    result = input.tryParse<LengthPercentageOrAuto>(p => {
      const loc = p.currentSourceLocation();
      const id = p.expectIdent();
      if (eqIgnoreAsciiCase(id, letters("auto"))) return { kind: LengthPercentageOrAutoKind.Auto };
      throw thrownParseErrorParserError(loc.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: id }));
    });
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result = e;
  }
  if (!(result instanceof ThrownParseErrorParserError)) return result;
  return { kind: LengthPercentageOrAutoKind.Length, value: dimensionPercentageParse(input) };
}

export function lengthPercentageOrAutoParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): LengthPercentageOrAuto {
  return lengthPercentageOrAutoParseParse(input);
}

export function lengthPercentageOrAutoToCss(self: LengthPercentageOrAuto, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return lengthPercentageOrAutoToCssToCss(self, dest);
}

export function lengthPercentageOrAutoToCssToCss(self: LengthPercentageOrAuto, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (self.kind === LengthPercentageOrAutoKind.Auto) return dest.writeStr(letters("auto"));
  const inner = self.value;
  return dimensionPercentageToCss(inner, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
}

/** Either a [`<length-percentage>`](https://www.w3.org/TR/css-values-4/#typedef-length-percentage), or the `auto` keyword. */
export const enum LengthPercentageOrAutoKind {
  /** The `auto` keyword. */
  Auto,
  /** A [`<length-percentage>`](https://www.w3.org/TR/css-values-4/#typedef-length-percentage). */
  Length,
}
export type LengthPercentageOrAuto =
  | { readonly kind: LengthPercentageOrAutoKind.Auto }
  | { readonly kind: LengthPercentageOrAutoKind.Length; readonly value: DimensionPercentage<LengthValue> };

export function lengthPercentageOrAutoIsCompatible(self: LengthPercentageOrAuto, browsers: Browsers): boolean {
  "use inline";
  if (self.kind === LengthPercentageOrAutoKind.Length) return dimensionPercentageIsCompatible(self.value, browsers);
  return true;
}

const PX_PER_IN: f32 = Math.fround(96);
const PX_PER_CM: f32 = Math.fround(+PX_PER_IN / +Math.fround(2.54));
const PX_PER_MM: f32 = Math.fround(+PX_PER_CM / +Math.fround(10));
const PX_PER_Q: f32 = Math.fround(+PX_PER_CM / +Math.fround(40));
const PX_PER_PT: f32 = Math.fround(+PX_PER_IN / +Math.fround(72));
const PX_PER_PC: f32 = Math.fround(+PX_PER_IN / +Math.fround(6));

export function lengthValueDeepClone(self: LengthValue): LengthValue {
  switch (self.kind) {
    case LengthValueKind.Px:
      return { kind: LengthValueKind.Px, value: f32DeepClone(self.value) };
    case LengthValueKind.In:
      return { kind: LengthValueKind.In, value: f32DeepClone(self.value) };
    case LengthValueKind.Cm:
      return { kind: LengthValueKind.Cm, value: f32DeepClone(self.value) };
    case LengthValueKind.Mm:
      return { kind: LengthValueKind.Mm, value: f32DeepClone(self.value) };
    case LengthValueKind.Q:
      return { kind: LengthValueKind.Q, value: f32DeepClone(self.value) };
    case LengthValueKind.Pt:
      return { kind: LengthValueKind.Pt, value: f32DeepClone(self.value) };
    case LengthValueKind.Pc:
      return { kind: LengthValueKind.Pc, value: f32DeepClone(self.value) };
    case LengthValueKind.Em:
      return { kind: LengthValueKind.Em, value: f32DeepClone(self.value) };
    case LengthValueKind.Rem:
      return { kind: LengthValueKind.Rem, value: f32DeepClone(self.value) };
    case LengthValueKind.Ex:
      return { kind: LengthValueKind.Ex, value: f32DeepClone(self.value) };
    case LengthValueKind.Rex:
      return { kind: LengthValueKind.Rex, value: f32DeepClone(self.value) };
    case LengthValueKind.Ch:
      return { kind: LengthValueKind.Ch, value: f32DeepClone(self.value) };
    case LengthValueKind.Rch:
      return { kind: LengthValueKind.Rch, value: f32DeepClone(self.value) };
    case LengthValueKind.Cap:
      return { kind: LengthValueKind.Cap, value: f32DeepClone(self.value) };
    case LengthValueKind.Rcap:
      return { kind: LengthValueKind.Rcap, value: f32DeepClone(self.value) };
    case LengthValueKind.Ic:
      return { kind: LengthValueKind.Ic, value: f32DeepClone(self.value) };
    case LengthValueKind.Ric:
      return { kind: LengthValueKind.Ric, value: f32DeepClone(self.value) };
    case LengthValueKind.Lh:
      return { kind: LengthValueKind.Lh, value: f32DeepClone(self.value) };
    case LengthValueKind.Rlh:
      return { kind: LengthValueKind.Rlh, value: f32DeepClone(self.value) };
    case LengthValueKind.Vw:
      return { kind: LengthValueKind.Vw, value: f32DeepClone(self.value) };
    case LengthValueKind.Lvw:
      return { kind: LengthValueKind.Lvw, value: f32DeepClone(self.value) };
    case LengthValueKind.Svw:
      return { kind: LengthValueKind.Svw, value: f32DeepClone(self.value) };
    case LengthValueKind.Dvw:
      return { kind: LengthValueKind.Dvw, value: f32DeepClone(self.value) };
    case LengthValueKind.Cqw:
      return { kind: LengthValueKind.Cqw, value: f32DeepClone(self.value) };
    case LengthValueKind.Vh:
      return { kind: LengthValueKind.Vh, value: f32DeepClone(self.value) };
    case LengthValueKind.Lvh:
      return { kind: LengthValueKind.Lvh, value: f32DeepClone(self.value) };
    case LengthValueKind.Svh:
      return { kind: LengthValueKind.Svh, value: f32DeepClone(self.value) };
    case LengthValueKind.Dvh:
      return { kind: LengthValueKind.Dvh, value: f32DeepClone(self.value) };
    case LengthValueKind.Cqh:
      return { kind: LengthValueKind.Cqh, value: f32DeepClone(self.value) };
    case LengthValueKind.Vi:
      return { kind: LengthValueKind.Vi, value: f32DeepClone(self.value) };
    case LengthValueKind.Svi:
      return { kind: LengthValueKind.Svi, value: f32DeepClone(self.value) };
    case LengthValueKind.Lvi:
      return { kind: LengthValueKind.Lvi, value: f32DeepClone(self.value) };
    case LengthValueKind.Dvi:
      return { kind: LengthValueKind.Dvi, value: f32DeepClone(self.value) };
    case LengthValueKind.Cqi:
      return { kind: LengthValueKind.Cqi, value: f32DeepClone(self.value) };
    case LengthValueKind.Vb:
      return { kind: LengthValueKind.Vb, value: f32DeepClone(self.value) };
    case LengthValueKind.Svb:
      return { kind: LengthValueKind.Svb, value: f32DeepClone(self.value) };
    case LengthValueKind.Lvb:
      return { kind: LengthValueKind.Lvb, value: f32DeepClone(self.value) };
    case LengthValueKind.Dvb:
      return { kind: LengthValueKind.Dvb, value: f32DeepClone(self.value) };
    case LengthValueKind.Cqb:
      return { kind: LengthValueKind.Cqb, value: f32DeepClone(self.value) };
    case LengthValueKind.Vmin:
      return { kind: LengthValueKind.Vmin, value: f32DeepClone(self.value) };
    case LengthValueKind.Svmin:
      return { kind: LengthValueKind.Svmin, value: f32DeepClone(self.value) };
    case LengthValueKind.Lvmin:
      return { kind: LengthValueKind.Lvmin, value: f32DeepClone(self.value) };
    case LengthValueKind.Dvmin:
      return { kind: LengthValueKind.Dvmin, value: f32DeepClone(self.value) };
    case LengthValueKind.Cqmin:
      return { kind: LengthValueKind.Cqmin, value: f32DeepClone(self.value) };
    case LengthValueKind.Vmax:
      return { kind: LengthValueKind.Vmax, value: f32DeepClone(self.value) };
    case LengthValueKind.Svmax:
      return { kind: LengthValueKind.Svmax, value: f32DeepClone(self.value) };
    case LengthValueKind.Lvmax:
      return { kind: LengthValueKind.Lvmax, value: f32DeepClone(self.value) };
    case LengthValueKind.Dvmax:
      return { kind: LengthValueKind.Dvmax, value: f32DeepClone(self.value) };
    case LengthValueKind.Cqmax:
      return { kind: LengthValueKind.Cqmax, value: f32DeepClone(self.value) };
  }
}

export function lengthValueEql(self: LengthValue, other: LengthValue): boolean {
  switch (self.kind) {
    case LengthValueKind.Px:
      return other.kind === LengthValueKind.Px && f32Eql(self.value, other.value);
    case LengthValueKind.In:
      return other.kind === LengthValueKind.In && f32Eql(self.value, other.value);
    case LengthValueKind.Cm:
      return other.kind === LengthValueKind.Cm && f32Eql(self.value, other.value);
    case LengthValueKind.Mm:
      return other.kind === LengthValueKind.Mm && f32Eql(self.value, other.value);
    case LengthValueKind.Q:
      return other.kind === LengthValueKind.Q && f32Eql(self.value, other.value);
    case LengthValueKind.Pt:
      return other.kind === LengthValueKind.Pt && f32Eql(self.value, other.value);
    case LengthValueKind.Pc:
      return other.kind === LengthValueKind.Pc && f32Eql(self.value, other.value);
    case LengthValueKind.Em:
      return other.kind === LengthValueKind.Em && f32Eql(self.value, other.value);
    case LengthValueKind.Rem:
      return other.kind === LengthValueKind.Rem && f32Eql(self.value, other.value);
    case LengthValueKind.Ex:
      return other.kind === LengthValueKind.Ex && f32Eql(self.value, other.value);
    case LengthValueKind.Rex:
      return other.kind === LengthValueKind.Rex && f32Eql(self.value, other.value);
    case LengthValueKind.Ch:
      return other.kind === LengthValueKind.Ch && f32Eql(self.value, other.value);
    case LengthValueKind.Rch:
      return other.kind === LengthValueKind.Rch && f32Eql(self.value, other.value);
    case LengthValueKind.Cap:
      return other.kind === LengthValueKind.Cap && f32Eql(self.value, other.value);
    case LengthValueKind.Rcap:
      return other.kind === LengthValueKind.Rcap && f32Eql(self.value, other.value);
    case LengthValueKind.Ic:
      return other.kind === LengthValueKind.Ic && f32Eql(self.value, other.value);
    case LengthValueKind.Ric:
      return other.kind === LengthValueKind.Ric && f32Eql(self.value, other.value);
    case LengthValueKind.Lh:
      return other.kind === LengthValueKind.Lh && f32Eql(self.value, other.value);
    case LengthValueKind.Rlh:
      return other.kind === LengthValueKind.Rlh && f32Eql(self.value, other.value);
    case LengthValueKind.Vw:
      return other.kind === LengthValueKind.Vw && f32Eql(self.value, other.value);
    case LengthValueKind.Lvw:
      return other.kind === LengthValueKind.Lvw && f32Eql(self.value, other.value);
    case LengthValueKind.Svw:
      return other.kind === LengthValueKind.Svw && f32Eql(self.value, other.value);
    case LengthValueKind.Dvw:
      return other.kind === LengthValueKind.Dvw && f32Eql(self.value, other.value);
    case LengthValueKind.Cqw:
      return other.kind === LengthValueKind.Cqw && f32Eql(self.value, other.value);
    case LengthValueKind.Vh:
      return other.kind === LengthValueKind.Vh && f32Eql(self.value, other.value);
    case LengthValueKind.Lvh:
      return other.kind === LengthValueKind.Lvh && f32Eql(self.value, other.value);
    case LengthValueKind.Svh:
      return other.kind === LengthValueKind.Svh && f32Eql(self.value, other.value);
    case LengthValueKind.Dvh:
      return other.kind === LengthValueKind.Dvh && f32Eql(self.value, other.value);
    case LengthValueKind.Cqh:
      return other.kind === LengthValueKind.Cqh && f32Eql(self.value, other.value);
    case LengthValueKind.Vi:
      return other.kind === LengthValueKind.Vi && f32Eql(self.value, other.value);
    case LengthValueKind.Svi:
      return other.kind === LengthValueKind.Svi && f32Eql(self.value, other.value);
    case LengthValueKind.Lvi:
      return other.kind === LengthValueKind.Lvi && f32Eql(self.value, other.value);
    case LengthValueKind.Dvi:
      return other.kind === LengthValueKind.Dvi && f32Eql(self.value, other.value);
    case LengthValueKind.Cqi:
      return other.kind === LengthValueKind.Cqi && f32Eql(self.value, other.value);
    case LengthValueKind.Vb:
      return other.kind === LengthValueKind.Vb && f32Eql(self.value, other.value);
    case LengthValueKind.Svb:
      return other.kind === LengthValueKind.Svb && f32Eql(self.value, other.value);
    case LengthValueKind.Lvb:
      return other.kind === LengthValueKind.Lvb && f32Eql(self.value, other.value);
    case LengthValueKind.Dvb:
      return other.kind === LengthValueKind.Dvb && f32Eql(self.value, other.value);
    case LengthValueKind.Cqb:
      return other.kind === LengthValueKind.Cqb && f32Eql(self.value, other.value);
    case LengthValueKind.Vmin:
      return other.kind === LengthValueKind.Vmin && f32Eql(self.value, other.value);
    case LengthValueKind.Svmin:
      return other.kind === LengthValueKind.Svmin && f32Eql(self.value, other.value);
    case LengthValueKind.Lvmin:
      return other.kind === LengthValueKind.Lvmin && f32Eql(self.value, other.value);
    case LengthValueKind.Dvmin:
      return other.kind === LengthValueKind.Dvmin && f32Eql(self.value, other.value);
    case LengthValueKind.Cqmin:
      return other.kind === LengthValueKind.Cqmin && f32Eql(self.value, other.value);
    case LengthValueKind.Vmax:
      return other.kind === LengthValueKind.Vmax && f32Eql(self.value, other.value);
    case LengthValueKind.Svmax:
      return other.kind === LengthValueKind.Svmax && f32Eql(self.value, other.value);
    case LengthValueKind.Lvmax:
      return other.kind === LengthValueKind.Lvmax && f32Eql(self.value, other.value);
    case LengthValueKind.Dvmax:
      return other.kind === LengthValueKind.Dvmax && f32Eql(self.value, other.value);
    case LengthValueKind.Cqmax:
      return other.kind === LengthValueKind.Cqmax && f32Eql(self.value, other.value);
  }
  return false;
}

export function lengthValueHash(self: LengthValue, hasher: Pinned<Wyhash>): void {
  switch (self.kind) {
    case LengthValueKind.Px: {
      const f0 = self.value;
      hasher.update(bytesOf32(0));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.In: {
      const f0 = self.value;
      hasher.update(bytesOf32(1));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Cm: {
      const f0 = self.value;
      hasher.update(bytesOf32(2));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Mm: {
      const f0 = self.value;
      hasher.update(bytesOf32(3));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Q: {
      const f0 = self.value;
      hasher.update(bytesOf32(4));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Pt: {
      const f0 = self.value;
      hasher.update(bytesOf32(5));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Pc: {
      const f0 = self.value;
      hasher.update(bytesOf32(6));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Em: {
      const f0 = self.value;
      hasher.update(bytesOf32(7));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Rem: {
      const f0 = self.value;
      hasher.update(bytesOf32(8));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Ex: {
      const f0 = self.value;
      hasher.update(bytesOf32(9));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Rex: {
      const f0 = self.value;
      hasher.update(bytesOf32(10));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Ch: {
      const f0 = self.value;
      hasher.update(bytesOf32(11));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Rch: {
      const f0 = self.value;
      hasher.update(bytesOf32(12));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Cap: {
      const f0 = self.value;
      hasher.update(bytesOf32(13));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Rcap: {
      const f0 = self.value;
      hasher.update(bytesOf32(14));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Ic: {
      const f0 = self.value;
      hasher.update(bytesOf32(15));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Ric: {
      const f0 = self.value;
      hasher.update(bytesOf32(16));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Lh: {
      const f0 = self.value;
      hasher.update(bytesOf32(17));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Rlh: {
      const f0 = self.value;
      hasher.update(bytesOf32(18));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Vw: {
      const f0 = self.value;
      hasher.update(bytesOf32(19));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Lvw: {
      const f0 = self.value;
      hasher.update(bytesOf32(20));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Svw: {
      const f0 = self.value;
      hasher.update(bytesOf32(21));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Dvw: {
      const f0 = self.value;
      hasher.update(bytesOf32(22));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Cqw: {
      const f0 = self.value;
      hasher.update(bytesOf32(23));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Vh: {
      const f0 = self.value;
      hasher.update(bytesOf32(24));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Lvh: {
      const f0 = self.value;
      hasher.update(bytesOf32(25));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Svh: {
      const f0 = self.value;
      hasher.update(bytesOf32(26));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Dvh: {
      const f0 = self.value;
      hasher.update(bytesOf32(27));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Cqh: {
      const f0 = self.value;
      hasher.update(bytesOf32(28));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Vi: {
      const f0 = self.value;
      hasher.update(bytesOf32(29));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Svi: {
      const f0 = self.value;
      hasher.update(bytesOf32(30));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Lvi: {
      const f0 = self.value;
      hasher.update(bytesOf32(31));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Dvi: {
      const f0 = self.value;
      hasher.update(bytesOf32(32));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Cqi: {
      const f0 = self.value;
      hasher.update(bytesOf32(33));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Vb: {
      const f0 = self.value;
      hasher.update(bytesOf32(34));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Svb: {
      const f0 = self.value;
      hasher.update(bytesOf32(35));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Lvb: {
      const f0 = self.value;
      hasher.update(bytesOf32(36));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Dvb: {
      const f0 = self.value;
      hasher.update(bytesOf32(37));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Cqb: {
      const f0 = self.value;
      hasher.update(bytesOf32(38));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Vmin: {
      const f0 = self.value;
      hasher.update(bytesOf32(39));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Svmin: {
      const f0 = self.value;
      hasher.update(bytesOf32(40));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Lvmin: {
      const f0 = self.value;
      hasher.update(bytesOf32(41));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Dvmin: {
      const f0 = self.value;
      hasher.update(bytesOf32(42));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Cqmin: {
      const f0 = self.value;
      hasher.update(bytesOf32(43));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Vmax: {
      const f0 = self.value;
      hasher.update(bytesOf32(44));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Svmax: {
      const f0 = self.value;
      hasher.update(bytesOf32(45));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Lvmax: {
      const f0 = self.value;
      hasher.update(bytesOf32(46));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Dvmax: {
      const f0 = self.value;
      hasher.update(bytesOf32(47));
      f32Hash(f0, hasher);
      return;
    }
    case LengthValueKind.Cqmax: {
      const f0 = self.value;
      hasher.update(bytesOf32(48));
      f32Hash(f0, hasher);
      return;
    }
  }
}

export const enum LengthValueKind {
  /** A length in pixels. */
  Px,
  /** A length in inches. 1in = 96px. */
  In,
  /** A length in centimeters. 1cm = 96px / 2.54. */
  Cm,
  /** A length in millimeters. 1mm = 1/10th of 1cm. */
  Mm,
  /** A length in quarter-millimeters. 1Q = 1/40th of 1cm. */
  Q,
  /** A length in points. 1pt = 1/72nd of 1in. */
  Pt,
  /** A length in picas. 1pc = 1/6th of 1in. */
  Pc,
  /**
   * A length in the `em` unit. An `em` is equal to the computed value of the
   * font-size property of the element on which it is used.
   */
  Em,
  /**
   * A length in the `rem` unit. A `rem` is equal to the computed value of the
   * `em` unit on the root element.
   */
  Rem,
  /** A length in `ex` unit. An `ex` is equal to the x-height of the font. */
  Ex,
  /** A length in the `rex` unit. A `rex` is equal to the value of the `ex` unit on the root element. */
  Rex,
  /** A length in the `ch` unit. A `ch` is equal to the width of the zero ("0") character in the current font. */
  Ch,
  /** A length in the `rch` unit. An `rch` is equal to the value of the `ch` unit on the root element. */
  Rch,
  /** A length in the `cap` unit. A `cap` is equal to the cap-height of the font. */
  Cap,
  /** A length in the `rcap` unit. An `rcap` is equal to the value of the `cap` unit on the root element. */
  Rcap,
  /** A length in the `ic` unit. An `ic` is equal to the width of the "水" (CJK water ideograph) character in the current font. */
  Ic,
  /** A length in the `ric` unit. An `ric` is equal to the value of the `ic` unit on the root element. */
  Ric,
  /** A length in the `lh` unit. An `lh` is equal to the computed value of the `line-height` property. */
  Lh,
  /** A length in the `rlh` unit. An `rlh` is equal to the value of the `lh` unit on the root element. */
  Rlh,
  /** A length in the `vw` unit. A `vw` is equal to 1% of the [viewport width](https://www.w3.org/TR/css-values-4/#ua-default-viewport-size). */
  Vw,
  /** A length in the `lvw` unit. An `lvw` is equal to 1% of the [large viewport width](https://www.w3.org/TR/css-values-4/#large-viewport-size). */
  Lvw,
  /** A length in the `svw` unit. An `svw` is equal to 1% of the [small viewport width](https://www.w3.org/TR/css-values-4/#small-viewport-size). */
  Svw,
  /** A length in the `dvw` unit. An `dvw` is equal to 1% of the [dynamic viewport width](https://www.w3.org/TR/css-values-4/#dynamic-viewport-size). */
  Dvw,
  /** A length in the `cqw` unit. An `cqw` is equal to 1% of the [query container](https://drafts.csswg.org/css-contain-3/#query-container) width. */
  Cqw,
  /** A length in the `vh` unit. A `vh` is equal to 1% of the [viewport height](https://www.w3.org/TR/css-values-4/#ua-default-viewport-size). */
  Vh,
  /** A length in the `lvh` unit. An `lvh` is equal to 1% of the [large viewport height](https://www.w3.org/TR/css-values-4/#large-viewport-size). */
  Lvh,
  /** A length in the `svh` unit. An `svh` is equal to 1% of the [small viewport height](https://www.w3.org/TR/css-values-4/#small-viewport-size). */
  Svh,
  /** A length in the `dvh` unit. An `dvh` is equal to 1% of the [dynamic viewport height](https://www.w3.org/TR/css-values-4/#dynamic-viewport-size). */
  Dvh,
  /** A length in the `cqh` unit. An `cqh` is equal to 1% of the [query container](https://drafts.csswg.org/css-contain-3/#query-container) height. */
  Cqh,
  /**
   * A length in the `vi` unit. A `vi` is equal to 1% of the [viewport size](https://www.w3.org/TR/css-values-4/#ua-default-viewport-size)
   * in the box's [inline axis](https://www.w3.org/TR/css-writing-modes-4/#inline-axis).
   */
  Vi,
  /**
   * A length in the `svi` unit. A `svi` is equal to 1% of the [small viewport size](https://www.w3.org/TR/css-values-4/#small-viewport-size)
   * in the box's [inline axis](https://www.w3.org/TR/css-writing-modes-4/#inline-axis).
   */
  Svi,
  /**
   * A length in the `lvi` unit. A `lvi` is equal to 1% of the [large viewport size](https://www.w3.org/TR/css-values-4/#large-viewport-size)
   * in the box's [inline axis](https://www.w3.org/TR/css-writing-modes-4/#inline-axis).
   */
  Lvi,
  /**
   * A length in the `dvi` unit. A `dvi` is equal to 1% of the [dynamic viewport size](https://www.w3.org/TR/css-values-4/#dynamic-viewport-size)
   * in the box's [inline axis](https://www.w3.org/TR/css-writing-modes-4/#inline-axis).
   */
  Dvi,
  /** A length in the `cqi` unit. An `cqi` is equal to 1% of the [query container](https://drafts.csswg.org/css-contain-3/#query-container) inline size. */
  Cqi,
  /**
   * A length in the `vb` unit. A `vb` is equal to 1% of the [viewport size](https://www.w3.org/TR/css-values-4/#ua-default-viewport-size)
   * in the box's [block axis](https://www.w3.org/TR/css-writing-modes-4/#block-axis).
   */
  Vb,
  /**
   * A length in the `svb` unit. A `svb` is equal to 1% of the [small viewport size](https://www.w3.org/TR/css-values-4/#small-viewport-size)
   * in the box's [block axis](https://www.w3.org/TR/css-writing-modes-4/#block-axis).
   */
  Svb,
  /**
   * A length in the `lvb` unit. A `lvb` is equal to 1% of the [large viewport size](https://www.w3.org/TR/css-values-4/#large-viewport-size)
   * in the box's [block axis](https://www.w3.org/TR/css-writing-modes-4/#block-axis).
   */
  Lvb,
  /**
   * A length in the `dvb` unit. A `dvb` is equal to 1% of the [dynamic viewport size](https://www.w3.org/TR/css-values-4/#dynamic-viewport-size)
   * in the box's [block axis](https://www.w3.org/TR/css-writing-modes-4/#block-axis).
   */
  Dvb,
  /** A length in the `cqb` unit. An `cqb` is equal to 1% of the [query container](https://drafts.csswg.org/css-contain-3/#query-container) block size. */
  Cqb,
  /** A length in the `vmin` unit. A `vmin` is equal to the smaller of `vw` and `vh`. */
  Vmin,
  /** A length in the `svmin` unit. An `svmin` is equal to the smaller of `svw` and `svh`. */
  Svmin,
  /** A length in the `lvmin` unit. An `lvmin` is equal to the smaller of `lvw` and `lvh`. */
  Lvmin,
  /** A length in the `dvmin` unit. An `dvmin` is equal to the smaller of `dvw` and `dvh`. */
  Dvmin,
  /** A length in the `cqmin` unit. An `cqmin` is equal to the smaller of `cqi` and `cqb`. */
  Cqmin,
  /** A length in the `vmax` unit. A `vmax` is equal to the larger of `vw` and `vh`. */
  Vmax,
  /** A length in the `svmax` unit. An `svmax` is equal to the larger of `svw` and `svh`. */
  Svmax,
  /** A length in the `lvmax` unit. An `lvmax` is equal to the larger of `lvw` and `lvh`. */
  Lvmax,
  /** A length in the `dvmax` unit. An `dvmax` is equal to the larger of `dvw` and `dvh`. */
  Dvmax,
  /** A length in the `cqmax` unit. An `cqmin` is equal to the larger of `cqi` and `cqb`. */
  Cqmax,
}
export type LengthValue =
  | { readonly kind: LengthValueKind.Px; readonly value: f32 }
  | { readonly kind: LengthValueKind.In; readonly value: f32 }
  | { readonly kind: LengthValueKind.Cm; readonly value: f32 }
  | { readonly kind: LengthValueKind.Mm; readonly value: f32 }
  | { readonly kind: LengthValueKind.Q; readonly value: f32 }
  | { readonly kind: LengthValueKind.Pt; readonly value: f32 }
  | { readonly kind: LengthValueKind.Pc; readonly value: f32 }
  | { readonly kind: LengthValueKind.Em; readonly value: f32 }
  | { readonly kind: LengthValueKind.Rem; readonly value: f32 }
  | { readonly kind: LengthValueKind.Ex; readonly value: f32 }
  | { readonly kind: LengthValueKind.Rex; readonly value: f32 }
  | { readonly kind: LengthValueKind.Ch; readonly value: f32 }
  | { readonly kind: LengthValueKind.Rch; readonly value: f32 }
  | { readonly kind: LengthValueKind.Cap; readonly value: f32 }
  | { readonly kind: LengthValueKind.Rcap; readonly value: f32 }
  | { readonly kind: LengthValueKind.Ic; readonly value: f32 }
  | { readonly kind: LengthValueKind.Ric; readonly value: f32 }
  | { readonly kind: LengthValueKind.Lh; readonly value: f32 }
  | { readonly kind: LengthValueKind.Rlh; readonly value: f32 }
  | { readonly kind: LengthValueKind.Vw; readonly value: f32 }
  | { readonly kind: LengthValueKind.Lvw; readonly value: f32 }
  | { readonly kind: LengthValueKind.Svw; readonly value: f32 }
  | { readonly kind: LengthValueKind.Dvw; readonly value: f32 }
  | { readonly kind: LengthValueKind.Cqw; readonly value: f32 }
  | { readonly kind: LengthValueKind.Vh; readonly value: f32 }
  | { readonly kind: LengthValueKind.Lvh; readonly value: f32 }
  | { readonly kind: LengthValueKind.Svh; readonly value: f32 }
  | { readonly kind: LengthValueKind.Dvh; readonly value: f32 }
  | { readonly kind: LengthValueKind.Cqh; readonly value: f32 }
  | { readonly kind: LengthValueKind.Vi; readonly value: f32 }
  | { readonly kind: LengthValueKind.Svi; readonly value: f32 }
  | { readonly kind: LengthValueKind.Lvi; readonly value: f32 }
  | { readonly kind: LengthValueKind.Dvi; readonly value: f32 }
  | { readonly kind: LengthValueKind.Cqi; readonly value: f32 }
  | { readonly kind: LengthValueKind.Vb; readonly value: f32 }
  | { readonly kind: LengthValueKind.Svb; readonly value: f32 }
  | { readonly kind: LengthValueKind.Lvb; readonly value: f32 }
  | { readonly kind: LengthValueKind.Dvb; readonly value: f32 }
  | { readonly kind: LengthValueKind.Cqb; readonly value: f32 }
  | { readonly kind: LengthValueKind.Vmin; readonly value: f32 }
  | { readonly kind: LengthValueKind.Svmin; readonly value: f32 }
  | { readonly kind: LengthValueKind.Lvmin; readonly value: f32 }
  | { readonly kind: LengthValueKind.Dvmin; readonly value: f32 }
  | { readonly kind: LengthValueKind.Cqmin; readonly value: f32 }
  | { readonly kind: LengthValueKind.Vmax; readonly value: f32 }
  | { readonly kind: LengthValueKind.Svmax; readonly value: f32 }
  | { readonly kind: LengthValueKind.Lvmax; readonly value: f32 }
  | { readonly kind: LengthValueKind.Dvmax; readonly value: f32 }
  | { readonly kind: LengthValueKind.Cqmax; readonly value: f32 };

/** Returns the inner numeric value regardless of unit. */
function lengthValueValue(self: LengthValue): f32 {
  switch (self.kind) {
    case LengthValueKind.Px:
      return self.value;
    case LengthValueKind.In:
      return self.value;
    case LengthValueKind.Cm:
      return self.value;
    case LengthValueKind.Mm:
      return self.value;
    case LengthValueKind.Q:
      return self.value;
    case LengthValueKind.Pt:
      return self.value;
    case LengthValueKind.Pc:
      return self.value;
    case LengthValueKind.Em:
      return self.value;
    case LengthValueKind.Rem:
      return self.value;
    case LengthValueKind.Ex:
      return self.value;
    case LengthValueKind.Rex:
      return self.value;
    case LengthValueKind.Ch:
      return self.value;
    case LengthValueKind.Rch:
      return self.value;
    case LengthValueKind.Cap:
      return self.value;
    case LengthValueKind.Rcap:
      return self.value;
    case LengthValueKind.Ic:
      return self.value;
    case LengthValueKind.Ric:
      return self.value;
    case LengthValueKind.Lh:
      return self.value;
    case LengthValueKind.Rlh:
      return self.value;
    case LengthValueKind.Vw:
      return self.value;
    case LengthValueKind.Lvw:
      return self.value;
    case LengthValueKind.Svw:
      return self.value;
    case LengthValueKind.Dvw:
      return self.value;
    case LengthValueKind.Cqw:
      return self.value;
    case LengthValueKind.Vh:
      return self.value;
    case LengthValueKind.Lvh:
      return self.value;
    case LengthValueKind.Svh:
      return self.value;
    case LengthValueKind.Dvh:
      return self.value;
    case LengthValueKind.Cqh:
      return self.value;
    case LengthValueKind.Vi:
      return self.value;
    case LengthValueKind.Svi:
      return self.value;
    case LengthValueKind.Lvi:
      return self.value;
    case LengthValueKind.Dvi:
      return self.value;
    case LengthValueKind.Cqi:
      return self.value;
    case LengthValueKind.Vb:
      return self.value;
    case LengthValueKind.Svb:
      return self.value;
    case LengthValueKind.Lvb:
      return self.value;
    case LengthValueKind.Dvb:
      return self.value;
    case LengthValueKind.Cqb:
      return self.value;
    case LengthValueKind.Vmin:
      return self.value;
    case LengthValueKind.Svmin:
      return self.value;
    case LengthValueKind.Lvmin:
      return self.value;
    case LengthValueKind.Dvmin:
      return self.value;
    case LengthValueKind.Cqmin:
      return self.value;
    case LengthValueKind.Vmax:
      return self.value;
    case LengthValueKind.Svmax:
      return self.value;
    case LengthValueKind.Lvmax:
      return self.value;
    case LengthValueKind.Dvmax:
      return self.value;
    case LengthValueKind.Cqmax:
      return self.value;
  }
}

/** Returns the canonical lowercase unit name. */
function lengthValueUnit(self: LengthValue): Bytes {
  switch (self.kind) {
    case LengthValueKind.Px:
      return letters("px");
    case LengthValueKind.In:
      return letters("in");
    case LengthValueKind.Cm:
      return letters("cm");
    case LengthValueKind.Mm:
      return letters("mm");
    case LengthValueKind.Q:
      return letters("q");
    case LengthValueKind.Pt:
      return letters("pt");
    case LengthValueKind.Pc:
      return letters("pc");
    case LengthValueKind.Em:
      return letters("em");
    case LengthValueKind.Rem:
      return letters("rem");
    case LengthValueKind.Ex:
      return letters("ex");
    case LengthValueKind.Rex:
      return letters("rex");
    case LengthValueKind.Ch:
      return letters("ch");
    case LengthValueKind.Rch:
      return letters("rch");
    case LengthValueKind.Cap:
      return letters("cap");
    case LengthValueKind.Rcap:
      return letters("rcap");
    case LengthValueKind.Ic:
      return letters("ic");
    case LengthValueKind.Ric:
      return letters("ric");
    case LengthValueKind.Lh:
      return letters("lh");
    case LengthValueKind.Rlh:
      return letters("rlh");
    case LengthValueKind.Vw:
      return letters("vw");
    case LengthValueKind.Lvw:
      return letters("lvw");
    case LengthValueKind.Svw:
      return letters("svw");
    case LengthValueKind.Dvw:
      return letters("dvw");
    case LengthValueKind.Cqw:
      return letters("cqw");
    case LengthValueKind.Vh:
      return letters("vh");
    case LengthValueKind.Lvh:
      return letters("lvh");
    case LengthValueKind.Svh:
      return letters("svh");
    case LengthValueKind.Dvh:
      return letters("dvh");
    case LengthValueKind.Cqh:
      return letters("cqh");
    case LengthValueKind.Vi:
      return letters("vi");
    case LengthValueKind.Svi:
      return letters("svi");
    case LengthValueKind.Lvi:
      return letters("lvi");
    case LengthValueKind.Dvi:
      return letters("dvi");
    case LengthValueKind.Cqi:
      return letters("cqi");
    case LengthValueKind.Vb:
      return letters("vb");
    case LengthValueKind.Svb:
      return letters("svb");
    case LengthValueKind.Lvb:
      return letters("lvb");
    case LengthValueKind.Dvb:
      return letters("dvb");
    case LengthValueKind.Cqb:
      return letters("cqb");
    case LengthValueKind.Vmin:
      return letters("vmin");
    case LengthValueKind.Svmin:
      return letters("svmin");
    case LengthValueKind.Lvmin:
      return letters("lvmin");
    case LengthValueKind.Dvmin:
      return letters("dvmin");
    case LengthValueKind.Cqmin:
      return letters("cqmin");
    case LengthValueKind.Vmax:
      return letters("vmax");
    case LengthValueKind.Svmax:
      return letters("svmax");
    case LengthValueKind.Lvmax:
      return letters("lvmax");
    case LengthValueKind.Dvmax:
      return letters("dvmax");
    case LengthValueKind.Cqmax:
      return letters("cqmax");
  }
}

/** Case-insensitive ASCII unit lookup (mirrors `eqlCaseInsensitiveASCIIICheckLength`). */
function lengthValueFromUnitCi(unit: Bytes, value: f32): LengthValue | null {
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("px"))) return { kind: LengthValueKind.Px, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("in"))) return { kind: LengthValueKind.In, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("cm"))) return { kind: LengthValueKind.Cm, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("mm"))) return { kind: LengthValueKind.Mm, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("q"))) return { kind: LengthValueKind.Q, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("pt"))) return { kind: LengthValueKind.Pt, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("pc"))) return { kind: LengthValueKind.Pc, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("em"))) return { kind: LengthValueKind.Em, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("rem"))) return { kind: LengthValueKind.Rem, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("ex"))) return { kind: LengthValueKind.Ex, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("rex"))) return { kind: LengthValueKind.Rex, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("ch"))) return { kind: LengthValueKind.Ch, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("rch"))) return { kind: LengthValueKind.Rch, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("cap"))) return { kind: LengthValueKind.Cap, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("rcap"))) return { kind: LengthValueKind.Rcap, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("ic"))) return { kind: LengthValueKind.Ic, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("ric"))) return { kind: LengthValueKind.Ric, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("lh"))) return { kind: LengthValueKind.Lh, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("rlh"))) return { kind: LengthValueKind.Rlh, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("vw"))) return { kind: LengthValueKind.Vw, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("lvw"))) return { kind: LengthValueKind.Lvw, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("svw"))) return { kind: LengthValueKind.Svw, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("dvw"))) return { kind: LengthValueKind.Dvw, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("cqw"))) return { kind: LengthValueKind.Cqw, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("vh"))) return { kind: LengthValueKind.Vh, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("lvh"))) return { kind: LengthValueKind.Lvh, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("svh"))) return { kind: LengthValueKind.Svh, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("dvh"))) return { kind: LengthValueKind.Dvh, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("cqh"))) return { kind: LengthValueKind.Cqh, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("vi"))) return { kind: LengthValueKind.Vi, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("svi"))) return { kind: LengthValueKind.Svi, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("lvi"))) return { kind: LengthValueKind.Lvi, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("dvi"))) return { kind: LengthValueKind.Dvi, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("cqi"))) return { kind: LengthValueKind.Cqi, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("vb"))) return { kind: LengthValueKind.Vb, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("svb"))) return { kind: LengthValueKind.Svb, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("lvb"))) return { kind: LengthValueKind.Lvb, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("dvb"))) return { kind: LengthValueKind.Dvb, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("cqb"))) return { kind: LengthValueKind.Cqb, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("vmin"))) return { kind: LengthValueKind.Vmin, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("svmin"))) return { kind: LengthValueKind.Svmin, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("lvmin"))) return { kind: LengthValueKind.Lvmin, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("dvmin"))) return { kind: LengthValueKind.Dvmin, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("cqmin"))) return { kind: LengthValueKind.Cqmin, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("vmax"))) return { kind: LengthValueKind.Vmax, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("svmax"))) return { kind: LengthValueKind.Svmax, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("lvmax"))) return { kind: LengthValueKind.Lvmax, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("dvmax"))) return { kind: LengthValueKind.Dvmax, value };
  if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("cqmax"))) return { kind: LengthValueKind.Cqmax, value };
  return null;
}

/** Apply `f` to the inner value, preserving the variant. */
function lengthValueMapValue(self: LengthValue, f: (a: f32) => f32): LengthValue {
  switch (self.kind) {
    case LengthValueKind.Px:
      return { kind: LengthValueKind.Px, value: f(self.value) };
    case LengthValueKind.In:
      return { kind: LengthValueKind.In, value: f(self.value) };
    case LengthValueKind.Cm:
      return { kind: LengthValueKind.Cm, value: f(self.value) };
    case LengthValueKind.Mm:
      return { kind: LengthValueKind.Mm, value: f(self.value) };
    case LengthValueKind.Q:
      return { kind: LengthValueKind.Q, value: f(self.value) };
    case LengthValueKind.Pt:
      return { kind: LengthValueKind.Pt, value: f(self.value) };
    case LengthValueKind.Pc:
      return { kind: LengthValueKind.Pc, value: f(self.value) };
    case LengthValueKind.Em:
      return { kind: LengthValueKind.Em, value: f(self.value) };
    case LengthValueKind.Rem:
      return { kind: LengthValueKind.Rem, value: f(self.value) };
    case LengthValueKind.Ex:
      return { kind: LengthValueKind.Ex, value: f(self.value) };
    case LengthValueKind.Rex:
      return { kind: LengthValueKind.Rex, value: f(self.value) };
    case LengthValueKind.Ch:
      return { kind: LengthValueKind.Ch, value: f(self.value) };
    case LengthValueKind.Rch:
      return { kind: LengthValueKind.Rch, value: f(self.value) };
    case LengthValueKind.Cap:
      return { kind: LengthValueKind.Cap, value: f(self.value) };
    case LengthValueKind.Rcap:
      return { kind: LengthValueKind.Rcap, value: f(self.value) };
    case LengthValueKind.Ic:
      return { kind: LengthValueKind.Ic, value: f(self.value) };
    case LengthValueKind.Ric:
      return { kind: LengthValueKind.Ric, value: f(self.value) };
    case LengthValueKind.Lh:
      return { kind: LengthValueKind.Lh, value: f(self.value) };
    case LengthValueKind.Rlh:
      return { kind: LengthValueKind.Rlh, value: f(self.value) };
    case LengthValueKind.Vw:
      return { kind: LengthValueKind.Vw, value: f(self.value) };
    case LengthValueKind.Lvw:
      return { kind: LengthValueKind.Lvw, value: f(self.value) };
    case LengthValueKind.Svw:
      return { kind: LengthValueKind.Svw, value: f(self.value) };
    case LengthValueKind.Dvw:
      return { kind: LengthValueKind.Dvw, value: f(self.value) };
    case LengthValueKind.Cqw:
      return { kind: LengthValueKind.Cqw, value: f(self.value) };
    case LengthValueKind.Vh:
      return { kind: LengthValueKind.Vh, value: f(self.value) };
    case LengthValueKind.Lvh:
      return { kind: LengthValueKind.Lvh, value: f(self.value) };
    case LengthValueKind.Svh:
      return { kind: LengthValueKind.Svh, value: f(self.value) };
    case LengthValueKind.Dvh:
      return { kind: LengthValueKind.Dvh, value: f(self.value) };
    case LengthValueKind.Cqh:
      return { kind: LengthValueKind.Cqh, value: f(self.value) };
    case LengthValueKind.Vi:
      return { kind: LengthValueKind.Vi, value: f(self.value) };
    case LengthValueKind.Svi:
      return { kind: LengthValueKind.Svi, value: f(self.value) };
    case LengthValueKind.Lvi:
      return { kind: LengthValueKind.Lvi, value: f(self.value) };
    case LengthValueKind.Dvi:
      return { kind: LengthValueKind.Dvi, value: f(self.value) };
    case LengthValueKind.Cqi:
      return { kind: LengthValueKind.Cqi, value: f(self.value) };
    case LengthValueKind.Vb:
      return { kind: LengthValueKind.Vb, value: f(self.value) };
    case LengthValueKind.Svb:
      return { kind: LengthValueKind.Svb, value: f(self.value) };
    case LengthValueKind.Lvb:
      return { kind: LengthValueKind.Lvb, value: f(self.value) };
    case LengthValueKind.Dvb:
      return { kind: LengthValueKind.Dvb, value: f(self.value) };
    case LengthValueKind.Cqb:
      return { kind: LengthValueKind.Cqb, value: f(self.value) };
    case LengthValueKind.Vmin:
      return { kind: LengthValueKind.Vmin, value: f(self.value) };
    case LengthValueKind.Svmin:
      return { kind: LengthValueKind.Svmin, value: f(self.value) };
    case LengthValueKind.Lvmin:
      return { kind: LengthValueKind.Lvmin, value: f(self.value) };
    case LengthValueKind.Dvmin:
      return { kind: LengthValueKind.Dvmin, value: f(self.value) };
    case LengthValueKind.Cqmin:
      return { kind: LengthValueKind.Cqmin, value: f(self.value) };
    case LengthValueKind.Vmax:
      return { kind: LengthValueKind.Vmax, value: f(self.value) };
    case LengthValueKind.Svmax:
      return { kind: LengthValueKind.Svmax, value: f(self.value) };
    case LengthValueKind.Lvmax:
      return { kind: LengthValueKind.Lvmax, value: f(self.value) };
    case LengthValueKind.Dvmax:
      return { kind: LengthValueKind.Dvmax, value: f(self.value) };
    case LengthValueKind.Cqmax:
      return { kind: LengthValueKind.Cqmax, value: f(self.value) };
  }
}

/**
 * If `self` and `other` are the same unit, apply `f(a, b)` and return
 * the result in that unit; else `null`.
 */
function lengthValueTrySameUnitOp(self: LengthValue, other: LengthValue, f: (a: f32, b: f32) => f32): LengthValue | null {
  switch (self.kind) {
    case LengthValueKind.Px:
      if (other.kind === LengthValueKind.Px) return { kind: LengthValueKind.Px, value: f(self.value, other.value) };
      break;
    case LengthValueKind.In:
      if (other.kind === LengthValueKind.In) return { kind: LengthValueKind.In, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Cm:
      if (other.kind === LengthValueKind.Cm) return { kind: LengthValueKind.Cm, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Mm:
      if (other.kind === LengthValueKind.Mm) return { kind: LengthValueKind.Mm, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Q:
      if (other.kind === LengthValueKind.Q) return { kind: LengthValueKind.Q, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Pt:
      if (other.kind === LengthValueKind.Pt) return { kind: LengthValueKind.Pt, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Pc:
      if (other.kind === LengthValueKind.Pc) return { kind: LengthValueKind.Pc, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Em:
      if (other.kind === LengthValueKind.Em) return { kind: LengthValueKind.Em, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Rem:
      if (other.kind === LengthValueKind.Rem) return { kind: LengthValueKind.Rem, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Ex:
      if (other.kind === LengthValueKind.Ex) return { kind: LengthValueKind.Ex, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Rex:
      if (other.kind === LengthValueKind.Rex) return { kind: LengthValueKind.Rex, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Ch:
      if (other.kind === LengthValueKind.Ch) return { kind: LengthValueKind.Ch, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Rch:
      if (other.kind === LengthValueKind.Rch) return { kind: LengthValueKind.Rch, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Cap:
      if (other.kind === LengthValueKind.Cap) return { kind: LengthValueKind.Cap, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Rcap:
      if (other.kind === LengthValueKind.Rcap) return { kind: LengthValueKind.Rcap, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Ic:
      if (other.kind === LengthValueKind.Ic) return { kind: LengthValueKind.Ic, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Ric:
      if (other.kind === LengthValueKind.Ric) return { kind: LengthValueKind.Ric, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Lh:
      if (other.kind === LengthValueKind.Lh) return { kind: LengthValueKind.Lh, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Rlh:
      if (other.kind === LengthValueKind.Rlh) return { kind: LengthValueKind.Rlh, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Vw:
      if (other.kind === LengthValueKind.Vw) return { kind: LengthValueKind.Vw, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Lvw:
      if (other.kind === LengthValueKind.Lvw) return { kind: LengthValueKind.Lvw, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Svw:
      if (other.kind === LengthValueKind.Svw) return { kind: LengthValueKind.Svw, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Dvw:
      if (other.kind === LengthValueKind.Dvw) return { kind: LengthValueKind.Dvw, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Cqw:
      if (other.kind === LengthValueKind.Cqw) return { kind: LengthValueKind.Cqw, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Vh:
      if (other.kind === LengthValueKind.Vh) return { kind: LengthValueKind.Vh, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Lvh:
      if (other.kind === LengthValueKind.Lvh) return { kind: LengthValueKind.Lvh, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Svh:
      if (other.kind === LengthValueKind.Svh) return { kind: LengthValueKind.Svh, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Dvh:
      if (other.kind === LengthValueKind.Dvh) return { kind: LengthValueKind.Dvh, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Cqh:
      if (other.kind === LengthValueKind.Cqh) return { kind: LengthValueKind.Cqh, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Vi:
      if (other.kind === LengthValueKind.Vi) return { kind: LengthValueKind.Vi, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Svi:
      if (other.kind === LengthValueKind.Svi) return { kind: LengthValueKind.Svi, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Lvi:
      if (other.kind === LengthValueKind.Lvi) return { kind: LengthValueKind.Lvi, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Dvi:
      if (other.kind === LengthValueKind.Dvi) return { kind: LengthValueKind.Dvi, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Cqi:
      if (other.kind === LengthValueKind.Cqi) return { kind: LengthValueKind.Cqi, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Vb:
      if (other.kind === LengthValueKind.Vb) return { kind: LengthValueKind.Vb, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Svb:
      if (other.kind === LengthValueKind.Svb) return { kind: LengthValueKind.Svb, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Lvb:
      if (other.kind === LengthValueKind.Lvb) return { kind: LengthValueKind.Lvb, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Dvb:
      if (other.kind === LengthValueKind.Dvb) return { kind: LengthValueKind.Dvb, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Cqb:
      if (other.kind === LengthValueKind.Cqb) return { kind: LengthValueKind.Cqb, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Vmin:
      if (other.kind === LengthValueKind.Vmin) return { kind: LengthValueKind.Vmin, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Svmin:
      if (other.kind === LengthValueKind.Svmin) return { kind: LengthValueKind.Svmin, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Lvmin:
      if (other.kind === LengthValueKind.Lvmin) return { kind: LengthValueKind.Lvmin, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Dvmin:
      if (other.kind === LengthValueKind.Dvmin) return { kind: LengthValueKind.Dvmin, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Cqmin:
      if (other.kind === LengthValueKind.Cqmin) return { kind: LengthValueKind.Cqmin, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Vmax:
      if (other.kind === LengthValueKind.Vmax) return { kind: LengthValueKind.Vmax, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Svmax:
      if (other.kind === LengthValueKind.Svmax) return { kind: LengthValueKind.Svmax, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Lvmax:
      if (other.kind === LengthValueKind.Lvmax) return { kind: LengthValueKind.Lvmax, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Dvmax:
      if (other.kind === LengthValueKind.Dvmax) return { kind: LengthValueKind.Dvmax, value: f(self.value, other.value) };
      break;
    case LengthValueKind.Cqmax:
      if (other.kind === LengthValueKind.Cqmax) return { kind: LengthValueKind.Cqmax, value: f(self.value, other.value) };
      break;
  }
  return null;
}

/** Compat-feature gate for this unit. */
function lengthValueFeature(self: LengthValue): Feature | null {
  switch (self.kind) {
    case LengthValueKind.Px:
    case LengthValueKind.In:
    case LengthValueKind.Cm:
    case LengthValueKind.Mm:
      return null;
    case LengthValueKind.Q:
      return Feature.QUnit;
    case LengthValueKind.Pt:
    case LengthValueKind.Pc:
    case LengthValueKind.Em:
      return null;
    case LengthValueKind.Rem:
      return Feature.RemUnit;
    case LengthValueKind.Ex:
      return Feature.ExUnit;
    case LengthValueKind.Rex:
      return null;
    case LengthValueKind.Ch:
      return Feature.ChUnit;
    case LengthValueKind.Rch:
      return null;
    case LengthValueKind.Cap:
      return Feature.CapUnit;
    case LengthValueKind.Rcap:
      return null;
    case LengthValueKind.Ic:
      return Feature.IcUnit;
    case LengthValueKind.Ric:
      return null;
    case LengthValueKind.Lh:
      return Feature.LhUnit;
    case LengthValueKind.Rlh:
      return Feature.RlhUnit;
    case LengthValueKind.Vw:
      return Feature.VwUnit;
    case LengthValueKind.Lvw:
      return Feature.ViewportPercentageUnitsLarge;
    case LengthValueKind.Svw:
      return Feature.ViewportPercentageUnitsSmall;
    case LengthValueKind.Dvw:
      return Feature.ViewportPercentageUnitsDynamic;
    case LengthValueKind.Cqw:
      return Feature.ContainerQueryLengthUnits;
    case LengthValueKind.Vh:
      return Feature.VhUnit;
    case LengthValueKind.Lvh:
      return Feature.ViewportPercentageUnitsLarge;
    case LengthValueKind.Svh:
      return Feature.ViewportPercentageUnitsSmall;
    case LengthValueKind.Dvh:
      return Feature.ViewportPercentageUnitsDynamic;
    case LengthValueKind.Cqh:
      return Feature.ContainerQueryLengthUnits;
    case LengthValueKind.Vi:
      return Feature.ViUnit;
    case LengthValueKind.Svi:
      return Feature.ViewportPercentageUnitsSmall;
    case LengthValueKind.Lvi:
      return Feature.ViewportPercentageUnitsLarge;
    case LengthValueKind.Dvi:
      return Feature.ViewportPercentageUnitsDynamic;
    case LengthValueKind.Cqi:
      return Feature.ContainerQueryLengthUnits;
    case LengthValueKind.Vb:
      return Feature.VbUnit;
    case LengthValueKind.Svb:
      return Feature.ViewportPercentageUnitsSmall;
    case LengthValueKind.Lvb:
      return Feature.ViewportPercentageUnitsLarge;
    case LengthValueKind.Dvb:
      return Feature.ViewportPercentageUnitsDynamic;
    case LengthValueKind.Cqb:
      return Feature.ContainerQueryLengthUnits;
    case LengthValueKind.Vmin:
      return Feature.VminUnit;
    case LengthValueKind.Svmin:
      return Feature.ViewportPercentageUnitsSmall;
    case LengthValueKind.Lvmin:
      return Feature.ViewportPercentageUnitsLarge;
    case LengthValueKind.Dvmin:
      return Feature.ViewportPercentageUnitsDynamic;
    case LengthValueKind.Cqmin:
      return Feature.ContainerQueryLengthUnits;
    case LengthValueKind.Vmax:
      return Feature.VmaxUnit;
    case LengthValueKind.Svmax:
      return Feature.ViewportPercentageUnitsSmall;
    case LengthValueKind.Lvmax:
      return Feature.ViewportPercentageUnitsLarge;
    case LengthValueKind.Dvmax:
      return Feature.ViewportPercentageUnitsDynamic;
    case LengthValueKind.Cqmax:
      return Feature.ContainerQueryLengthUnits;
  }
}

export function lengthValueParse(input: Pinned<Parser>): LengthValue {
  const location = input.currentSourceLocation();
  const token = input.next();
  if (token.kind === CssTokenKind.Dimension && !(parserOptsNonNegative(input.flags) && token.value.num.value < Math.fround(0))) {
    const dim = token.value;
    const v = lengthValueFromUnitCi(dim.unit, dim.num.value);
    if (v !== null) return v;
  } else if (token.kind === CssTokenKind.Number) {
    const num = token.value;
    if (num.value === Math.fround(0)) {
      // Outside of quirks mode only `0` is a length without a unit.
      return { kind: LengthValueKind.Px, value: num.value };
    }
  }
  throw thrownParseErrorParserError(location.newUnexpectedTokenError(token));
}

export function lengthValueToCss(self: LengthValue, dest: Pinned<Printer>): true | ThrownPrintErr {
  const [value, unit] = lengthValueToUnitValue(self);
  // The unit can be omitted if the value is zero, except inside calc()
  // expressions, where unitless numbers won't be parsed as dimensions.
  if (!dest.inCalc && value === Math.fround(0)) return dest.writeChar(ch("0"));
  return serializeDimension(value, unit, dest);
}

export function lengthValueIsZero(self: LengthValue): boolean {
  "use inline";
  return lengthValueValue(self) === Math.fround(0);
}

export function lengthValueZero(): LengthValue {
  return { kind: LengthValueKind.Px, value: Math.fround(0) };
}

/**
 * Attempts to convert the value to pixels.
 * Returns `null` if the conversion is not possible.
 */
export function lengthValueToPx(self: LengthValue): f32 | null {
  switch (self.kind) {
    case LengthValueKind.Px:
      return self.value;
    case LengthValueKind.In:
      return Math.fround(+self.value * +PX_PER_IN);
    case LengthValueKind.Cm:
      return Math.fround(+self.value * +PX_PER_CM);
    case LengthValueKind.Mm:
      return Math.fround(+self.value * +PX_PER_MM);
    case LengthValueKind.Q:
      return Math.fround(+self.value * +PX_PER_Q);
    case LengthValueKind.Pt:
      return Math.fround(+self.value * +PX_PER_PT);
    case LengthValueKind.Pc:
      return Math.fround(+self.value * +PX_PER_PC);
    default:
      return null;
  }
}

function lengthValueTrySign(self: LengthValue): f32 | null {
  "use inline";
  return lengthValueSign(self);
}

function lengthValueSign(self: LengthValue): f32 {
  "use inline";
  return signF32(lengthValueValue(self));
}

export function lengthValueTryFromToken(token: Token): LengthValue | null {
  "use inline";
  if (token.kind === CssTokenKind.Dimension) {
    const dim = token.value;
    const v = lengthValueFromUnitCi(dim.unit, dim.num.value);
    if (v !== null) return v;
  }
  return null;
}

export function lengthValueToUnitValue(self: LengthValue): [f32, Bytes] {
  return [lengthValueValue(self), lengthValueUnit(self)];
}

function lengthValueMap(self: LengthValue, mapFn: (a: f32) => f32): LengthValue {
  return lengthValueMapValue(self, mapFn);
}

function lengthValueMulF32(self: LengthValue, other: f32): LengthValue {
  "use inline";
  return lengthValueMapValue(self, v => Math.fround(+v * +other));
}

function lengthValuePartialCmp(self: LengthValue, other: LengthValue): int | null {
  if (self.kind === other.kind) {
    const a = lengthValueValue(self);
    const b = lengthValueValue(other);
    return partialCmpF32(a, b);
  }
  const a = lengthValueToPx(self);
  const b = lengthValueToPx(other);
  if (a !== null && b !== null) return partialCmpF32(a, b);
  return null;
}

function lengthValueTryAdd(self: LengthValue, rhs: LengthValue): LengthValue | null {
  const v = lengthValueTrySameUnitOp(self, rhs, (a, b) => Math.fround(+a + +b));
  if (v !== null) return v;
  const a = lengthValueToPx(self);
  if (a !== null) {
    const b = lengthValueToPx(rhs);
    if (b !== null) return { kind: LengthValueKind.Px, value: Math.fround(+a + +b) };
  }
  return null;
}

export function lengthValueIsCompatible(self: LengthValue, browsers: Browsers): boolean {
  "use inline";
  const feature = lengthValueFeature(self);
  if (feature !== null) return featureIsCompatible(feature, browsers);
  return true;
}

export function lengthValueEq(self: LengthValue, other: LengthValue): boolean {
  "use inline";
  // Same tag AND equal payload (f32 `==`).
  return self.kind === other.kind && lengthValueValue(self) === lengthValueValue(other);
}

export function lengthToCss(self: Length, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return lengthToCssToCss(self, dest);
}

export function lengthToCssToCss(self: Length, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (self.kind === LengthKind.Value) {
    const inner = self.value;
    return lengthValueToCssToCss(inner, dest);
  }
  const inner = self.value;
  return calcToCss_Length(inner.value, dest);
}

/** A CSS [`<length>`](https://www.w3.org/TR/css-values-4/#lengths) value, with support for `calc()`. */
export const enum LengthKind {
  /** An explicitly specified length value. */
  Value,
  /** A computed length value using `calc()`. */
  Calc,
}
export type Length =
  | { readonly kind: LengthKind.Value; readonly value: LengthValue }
  | { readonly kind: LengthKind.Calc; readonly value: Gc<Ref<Calc<Length>>> };

export function lengthZero(): Length {
  return { kind: LengthKind.Value, value: lengthValueZero() };
}

export function lengthDeepClone(self: Length): Length {
  "use inline";
  // derive(Clone) on Box<Calc<Length>> already deep-clones.
  return cloneLength(self);
}

export function lengthParse(input: Pinned<Parser>): Length {
  const result = caught(() => input.tryParse<Calc<Length>>(calcParse_Length2), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(result instanceof ThrownParseErrorParserError) && result.kind === CalcKind.Value) {
    const v = result.value;
    // PERF: I don't like this redundant allocation
    // `calc(0)` is a number, and unlike `0` not a length.
    return v.value;
  }
  if (!(result instanceof ThrownParseErrorParserError) && result.kind === CalcKind.Number) {
    throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
  }
  if (!(result instanceof ThrownParseErrorParserError)) {
    const calc = result as Calc<Length>;
    return { kind: LengthKind.Calc, value: boxed<Calc<Length>>(calc) };
  }
  const len = lengthValueParse(input);
  return { kind: LengthKind.Value, value: len };
}

export function lengthPx(p: f32): Length {
  "use inline";
  return { kind: LengthKind.Value, value: { kind: LengthValueKind.Px, value: p } };
}

export function lengthToPx(self: Length): f32 | null {
  "use inline";
  if (self.kind === LengthKind.Value) return lengthValueToPx(self.value);
  return null;
}

export function lengthMulF32(self: Length, other: f32): Length {
  if (self.kind === LengthKind.Value) return { kind: LengthKind.Value, value: lengthValueMulF32(self.value, other) };
  return { kind: LengthKind.Calc, value: boxed<Calc<Length>>(calcMulF32(self.value.value, other, calcLengthMulF32)) };
}

export function lengthAdd(self: Length, other: Length): Length {
  // Unwrap calc(...) functions so we can add inside.
  // Then wrap the result in a calc(...) again if necessary.
  const a = lengthUnwrapCalc(self);
  const b = lengthUnwrapCalc(other);
  const res = lengthAddInternal(a, b);
  if (res.kind === LengthKind.Calc) {
    const other = res.value.value;
    if (other.kind === CalcKind.Value) return other.value.value;
    if (other.kind === CalcKind.Function) {
      const f = other.value;
      if (f.value.kind !== MathFunctionKind.Calc) {
        return { kind: LengthKind.Calc, value: boxed<Calc<Length>>({ kind: CalcKind.Function, value: f }) };
      }
    }
    return {
      kind: LengthKind.Calc,
      value: boxed<Calc<Length>>({
        kind: CalcKind.Function,
        value: boxed<MathFunction<Length>>({ kind: MathFunctionKind.Calc, value: other }),
      }),
    };
  }
  return res;
}

export function lengthAddInternal(self: Length, other: Length): Length {
  "use inline";
  const r = lengthTryAdd(self, other);
  if (r !== null) return r;
  return lengthAdd_(self, other);
}

export function lengthIntoCalc(self: Length): Calc<Length> {
  "use inline";
  if (self.kind === LengthKind.Calc) return self.value.value;
  return { kind: CalcKind.Value, value: boxed<Length>(self) };
}

function lengthAdd_(self: Length, other: Length): Length {
  let a = self;
  let b = other;
  if (lengthIsZero(a)) return b;
  if (lengthIsZero(b)) return a;
  if (lengthIsSignNegative(a) && lengthIsSignPositive(b)) {
    const old = a;
    a = b;
    b = old;
  }
  if (a.kind === LengthKind.Calc) {
    const ca = a.value;
    if (ca.value.kind === CalcKind.Value && b.kind !== LengthKind.Calc) {
      const x = ca.value as Calc<Length>;
      if (x.kind !== CalcKind.Value) unreachable();
      return lengthAdd_(x.value.value, b);
    }
  }
  if (b.kind === LengthKind.Calc) {
    const cb = b.value;
    if (cb.value.kind === CalcKind.Value && a.kind !== LengthKind.Calc) {
      const x = cb.value as Calc<Length>;
      if (x.kind !== CalcKind.Value) unreachable();
      return lengthAdd_(a, x.value.value);
    }
  }
  return {
    kind: LengthKind.Calc,
    value: boxed<Calc<Length>>({
      kind: CalcKind.Sum,
      left: boxed<Calc<Length>>(lengthIntoCalc(a)),
      right: boxed<Calc<Length>>(lengthIntoCalc(b)),
    }),
  };
}

function lengthTryAdd(self: Length, other: Length): Length | null {
  if (self.kind === LengthKind.Value && other.kind === LengthKind.Value) {
    const res = lengthValueTryAdd(self.value, other.value);
    if (res !== null) return { kind: LengthKind.Value, value: res };
    return null;
  }
  // `Box` ownership requires cloning the sub-nodes here (no aliasing
  // of the same heap node).
  if (self.kind === LengthKind.Calc) {
    const x = self.value.value;
    if (x.kind === CalcKind.Value) return lengthTryAdd(x.value.value, other);
    if (x.kind === CalcKind.Sum) {
      const { left, right } = x;
      const a: Length = { kind: LengthKind.Calc, value: boxed<Calc<Length>>(calcClone(left.value, lengthClone)) };
      const res = lengthTryAdd(a, other);
      if (res !== null) return lengthAdd_(res, { kind: LengthKind.Calc, value: boxed<Calc<Length>>(calcClone(right.value, lengthClone)) });
      const b: Length = { kind: LengthKind.Calc, value: boxed<Calc<Length>>(calcClone(right.value, lengthClone)) };
      const res2 = lengthTryAdd(b, other);
      if (res2 !== null) return lengthAdd_({ kind: LengthKind.Calc, value: boxed<Calc<Length>>(calcClone(left.value, lengthClone)) }, res2);
      return null;
    }
    return null;
  }
  if (other.kind === LengthKind.Calc) {
    const x = other.value.value;
    if (x.kind === CalcKind.Value) return lengthTryAdd(x.value.value, self);
    if (x.kind === CalcKind.Sum) {
      const { left, right } = x;
      const a: Length = { kind: LengthKind.Calc, value: boxed<Calc<Length>>(calcClone(left.value, lengthClone)) };
      const res = lengthTryAdd(self, a);
      if (res !== null) return lengthAdd_(res, { kind: LengthKind.Calc, value: boxed<Calc<Length>>(calcClone(right.value, lengthClone)) });
      const b: Length = { kind: LengthKind.Calc, value: boxed<Calc<Length>>(calcClone(right.value, lengthClone)) };
      const res2 = lengthTryAdd(self, b);
      if (res2 !== null) return lengthAdd_({ kind: LengthKind.Calc, value: boxed<Calc<Length>>(calcClone(left.value, lengthClone)) }, res2);
      return null;
    }
    return null;
  }
  return null;
}

function lengthUnwrapCalc(length: Length): Length {
  if (length.kind === LengthKind.Calc) {
    const c = length.value;
    const x = c.value;
    if (x.kind === CalcKind.Function) {
      const c = x.value.value;
      if (c.kind === MathFunctionKind.Calc) return { kind: LengthKind.Calc, value: boxed<Calc<Length>>(c.value) };
      return { kind: LengthKind.Calc, value: boxed<Calc<Length>>({ kind: CalcKind.Function, value: boxed<MathFunction<Length>>(c) }) };
    }
    return { kind: LengthKind.Calc, value: c };
  }
  return length;
}

export function lengthTrySign(self: Length): f32 | null {
  if (self.kind === LengthKind.Value) return lengthValueSign(self.value);
  return calcTrySign<Length>(self.value.value, calcLengthTrySign);
}

function lengthIsSignNegative(self: Length): boolean {
  "use inline";
  const s = lengthTrySign(self);
  if (s === null) return false;
  return numberIsSignNegative(+s);
}

function lengthIsSignPositive(self: Length): boolean {
  "use inline";
  const s = lengthTrySign(self);
  if (s === null) return false;
  return numberIsSignPositive(+s);
}

export function lengthPartialCmp(self: Length, other: Length): int | null {
  "use inline";
  if (self.kind === LengthKind.Value && other.kind === LengthKind.Value) return lengthValuePartialCmp(self.value, other.value);
  return null;
}

export function lengthTryMap(self: Length, mapFn: (a: f32) => f32): Length | null {
  "use inline";
  if (self.kind === LengthKind.Value) return { kind: LengthKind.Value, value: lengthValueMap(self.value, mapFn) };
  return null;
}

function lengthIsZero(self: Length): boolean {
  "use inline";
  if (self.kind === LengthKind.Value) return lengthValueIsZero(self.value);
  return false;
}

export function lengthIsCompatible(self: Length, browsers: Browsers): boolean {
  if (self.kind === LengthKind.Value) return lengthValueIsCompatible(self.value, browsers);
  return calcIsCompatible<Length>(self.value.value, browsers, genericsLengthIsCompatible);
}

export function lengthValueZeroZero(): LengthValue {
  return lengthValueZero();
}

export function lengthValueZeroIsZero(self: LengthValue): boolean {
  return lengthValueIsZero(self);
}

export function lengthValueMulF32MulF32(self: LengthValue, rhs: f32): LengthValue {
  return lengthValueMulF32(self, rhs);
}

function lengthValueTryAddTryAdd(self: LengthValue, rhs: LengthValue): LengthValue | null {
  return lengthValueTryAdd(self, rhs);
}

export function lengthValueTryFromAngle(given: Angle): LengthValue | null {
  return null;
}

export function lengthValueTrySignTrySign(self: LengthValue): f32 | null {
  "use inline";
  return lengthValueTrySign(self);
}

export function lengthValueTryMap(self: LengthValue, f: (a: f32) => f32): LengthValue | null {
  return lengthValueMapValue(self, f);
}

export function lengthValueTryOp(
  self: LengthValue,
  rhs: LengthValue,
  ctx: RoundingStrategy,
  f: (a: RoundingStrategy, b: f32, c: f32) => f32,
): LengthValue | null {
  "use inline";
  if (self.kind === rhs.kind) {
    const v = f(ctx, lengthValueValue(self), lengthValueValue(rhs));
    return lengthValueMapValue(self, given => v);
  }
  // A px fold can land a whole step off: `to_px` rounds, and round()/rem()/mod() jump.
  return null;
}

export function lengthValueTryOp_UnitFn(
  self: LengthValue,
  rhs: LengthValue,
  ctx: true,
  f: (a: true, b: f32, c: f32) => f32,
): LengthValue | null {
  "use inline";
  if (self.kind === rhs.kind) {
    const v = f(true, lengthValueValue(self), lengthValueValue(rhs));
    return lengthValueMapValue(self, given => v);
  }
  // A px fold can land a whole step off: `to_px` rounds, and round()/rem()/mod() jump.
  return null;
}

export function lengthValueTryOpTo(self: LengthValue, rhs: LengthValue, ctx: true, f: (a: true, b: f32, c: f32) => Angle): Angle | null {
  "use inline";
  if (self.kind === rhs.kind) return f(true, lengthValueValue(self), lengthValueValue(rhs));
  const a2 = lengthValueToPx(self);
  const b2 = lengthValueToPx(rhs);
  if (a2 !== null && b2 !== null) return f(true, a2, b2);
  return null;
}

export function lengthValuePartialCmpPartialCmp(self: LengthValue, rhs: LengthValue): int | null {
  return lengthValuePartialCmp(self, rhs);
}

export function lengthValueParseParse(input: Pinned<Parser>): LengthValue {
  return lengthValueParse(input);
}

export function lengthValueToCssToCss(self: LengthValue, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return lengthValueToCss(self, dest);
}

export function lengthValueIsCompatibleIsCompatible(self: LengthValue, browsers: Browsers): boolean {
  "use inline";
  return lengthValueIsCompatible(self, browsers);
}

export function angleIsZero(self: Angle): boolean {
  return angleAngleIsZero(self);
}

export function angleMulF32(self: Angle, rhs: f32): Angle {
  return angleAngleMulF32(self, rhs);
}

export function angleTryAdd(self: Angle, rhs: Angle): Angle | null {
  return angleAngleTryAdd(self, rhs);
}

export function angleTryFromAngle(a: Angle): Angle | null {
  return a;
}

export function angleTrySign(self: Angle): f32 | null {
  "use inline";
  return angleSign(self);
}

export function angleTryMap(self: Angle, f: (a: f32) => f32): Angle | null {
  return angleMap(self, f);
}

export function angleTryOp(self: Angle, rhs: Angle, ctx: RoundingStrategy, f: (a: RoundingStrategy, b: f32, c: f32) => f32): Angle | null {
  // `Angle.op` takes a `fn(C, f32, f32)` pointer, so we can't pass the
  // generic closure through it. Inline the per-variant dispatch here instead.
  if (self.kind === AngleKind.Deg && rhs.kind === AngleKind.Deg) return { kind: AngleKind.Deg, value: f(ctx, self.value, rhs.value) };
  if (self.kind === AngleKind.Rad && rhs.kind === AngleKind.Rad) return { kind: AngleKind.Rad, value: f(ctx, self.value, rhs.value) };
  if (self.kind === AngleKind.Grad && rhs.kind === AngleKind.Grad) return { kind: AngleKind.Grad, value: f(ctx, self.value, rhs.value) };
  if (self.kind === AngleKind.Turn && rhs.kind === AngleKind.Turn) return { kind: AngleKind.Turn, value: f(ctx, self.value, rhs.value) };
  return { kind: AngleKind.Deg, value: f(ctx, angleToDegrees(self), angleToDegrees(rhs)) };
}

export function angleTryOp_UnitFn(self: Angle, rhs: Angle, ctx: true, f: (a: true, b: f32, c: f32) => f32): Angle | null {
  // `Angle.op` takes a `fn(C, f32, f32)` pointer, so we can't pass the
  // generic closure through it. Inline the per-variant dispatch here instead.
  if (self.kind === AngleKind.Deg && rhs.kind === AngleKind.Deg) return { kind: AngleKind.Deg, value: f(true, self.value, rhs.value) };
  if (self.kind === AngleKind.Rad && rhs.kind === AngleKind.Rad) return { kind: AngleKind.Rad, value: f(true, self.value, rhs.value) };
  if (self.kind === AngleKind.Grad && rhs.kind === AngleKind.Grad) return { kind: AngleKind.Grad, value: f(true, self.value, rhs.value) };
  if (self.kind === AngleKind.Turn && rhs.kind === AngleKind.Turn) return { kind: AngleKind.Turn, value: f(true, self.value, rhs.value) };
  return { kind: AngleKind.Deg, value: f(true, angleToDegrees(self), angleToDegrees(rhs)) };
}

export function angleTryOpTo(self: Angle, rhs: Angle, ctx: true, f: (a: true, b: f32, c: f32) => Angle): Angle | null {
  if (self.kind === AngleKind.Deg && rhs.kind === AngleKind.Deg) return f(true, self.value, rhs.value);
  if (self.kind === AngleKind.Rad && rhs.kind === AngleKind.Rad) return f(true, self.value, rhs.value);
  if (self.kind === AngleKind.Grad && rhs.kind === AngleKind.Grad) return f(true, self.value, rhs.value);
  if (self.kind === AngleKind.Turn && rhs.kind === AngleKind.Turn) return f(true, self.value, rhs.value);
  return f(true, angleToDegrees(self), angleToDegrees(rhs));
}

export function anglePartialCmp(self: Angle, rhs: Angle): int | null {
  "use inline";
  return angleAnglePartialCmp(self, rhs);
}

export function angleParse(input: Pinned<Parser>): Angle {
  return angleAngleParse(input);
}

export function angleToCss(self: Angle, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return angleAngleToCss(self, dest);
}

export class OfLength2 {
  static parse(input: Pinned<Parser>): Length {
    "use inline";
    return genericsLengthParse(input);
  }

  static clone(self: Length): Length {
    "use inline";
    return lengthClone(self);
  }

  static eq(self: Length, other: Length): boolean {
    "use inline";
    return lengthEqPartialEq(self, other);
  }

  static intoCalc(length: Length): Calc<Length> {
    "use inline";
    return calcLengthIntoCalc(length);
  }

  static addInternal(length: Length, rhs: Length): Length {
    "use inline";
    return calcLengthAddInternal(length, rhs);
  }

  static fromCalc(c: Calc<Length>, input: Pinned<Parser>): Length {
    "use inline";
    return lengthFromCalc(c, input);
  }

  static trySign(length: Length): f32 | null {
    "use inline";
    return calcLengthTrySign(length);
  }

  static tryMap(length: Length, f: (a: f32) => f32): Length | null {
    "use inline";
    return calcLengthTryMap(length, f);
  }

  static mulF32(length: Length, rhs: f32): Length {
    "use inline";
    return calcLengthMulF32(length, rhs);
  }

  static tryOpTo(length: Length, rhs: Length, ctx: true, f: (a: true, b: f32, c: f32) => Angle): Angle | null {
    "use inline";
    return lengthTryOpTo(length, rhs, ctx, f);
  }

  static toCss(length: Length, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return lengthToCssToCss(length, dest);
  }

  static tryOp(length: Length, rhs: Length, ctx: RoundingStrategy, f: (a: RoundingStrategy, b: f32, c: f32) => f32): Length | null {
    "use inline";
    return lengthTryOp(length, rhs, ctx, f);
  }
}

export class OfLengthPercentageOrAuto {
  static parse(input: Pinned<Parser>): LengthPercentageOrAuto {
    "use inline";
    return lengthPercentageOrAutoParseParse(input);
  }

  static clone(self: LengthPercentageOrAuto): LengthPercentageOrAuto {
    "use inline";
    return lengthPercentageOrAutoClone(self);
  }
}

export class OfLengthValue {
  static tryAdd(lengthValue: LengthValue, rhs: LengthValue): LengthValue | null {
    "use inline";
    return lengthValueTryAddTryAdd(lengthValue, rhs);
  }

  static clone(self: LengthValue): LengthValue {
    "use inline";
    return self;
  }

  static isZero(lengthValue: LengthValue): boolean {
    "use inline";
    return lengthValueZeroIsZero(lengthValue);
  }

  static trySign(lengthValue: LengthValue): f32 | null {
    "use inline";
    return lengthValueTrySignTrySign(lengthValue);
  }
}

export class OfLength3 {
  static tryFromAngle(given: Angle): Length | null {
    "use inline";
    return lengthTryFromAngle(given);
  }

  static tryMap(length: Length, f: (a: f32) => f32): Length | null {
    "use inline";
    return calcLengthTryMap(length, f);
  }

  static trySign(length: Length): f32 | null {
    "use inline";
    return calcLengthTrySign(length);
  }

  static partialCmp(length: Length, rhs: Length): int | null {
    "use inline";
    return calcLengthPartialCmp(length, rhs);
  }
}

export class OfLength4 {
  static tryOp(length: Length, rhs: Length, ctx: true, f: (a: true, b: f32, c: f32) => f32): Length | null {
    "use inline";
    return lengthTryOp_UnitFn(length, rhs, ctx, f);
  }
}
