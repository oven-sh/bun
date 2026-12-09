"use on demand";
"use among threads";
import { zeros } from "../../../rust/buf.ts";
import { Ref, caught, failureOf, unreachable } from "../../../rust/core.ts";
import { numberAbs, numberIsSignNegative, numberIsSignPositive } from "../../../rust/formatting.ts";
import { i32OfFloat } from "../../../rust/integers.ts";
import { boxed } from "../../../rust/pointers.ts";
import { int } from "dough";
import { ThrownErrorError } from "../../bun-core/error.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { CssTokenKind, type Parser, type Token, signF32, tokenToCss, tokenToCssGeneric, writeWithoutLeadingZero } from "../css-parser.ts";
import {
  Err,
  ParserErrorTag,
  PrinterErrorKind,
  ThrownParseErrorParserError,
  spareParseErrorParserError,
  thrownParseErrorParserError,
} from "../error.ts";
import { dimensionPercentageToCss as genericsDimensionPercentageToCss, partialCmpF32 } from "../generics.ts";
import type { Printer } from "../printer.ts";
import type { Browsers } from "../targets.ts";
import { type Angle, angleClone } from "./angle.ts";
import {
  type Calc,
  CalcKind,
  type RoundingStrategy,
  calcDeepClone,
  calcDeepCloneBoxed,
  calcEq,
  calcIsCompatible,
  calcMulF322,
  calcParse_DimensionPercentageAngle,
  calcParse_DimensionPercentageLengthValue,
  calcParse_Percentage,
  calcToCss,
  calcTrySign,
  cssValuesCalcDimensionPercentageCalcValueAddInternalCalcValue,
  cssValuesCalcDimensionPercentageCalcValueIntoCalcValue,
  cssValuesCalcDimensionPercentageMulF32,
  cssValuesCalcDimensionPercentageTrySign,
  dimensionPercentageCalcValueAddInternalCalcValue,
  dimensionPercentageCalcValueIntoCalcValue,
  dimensionPercentageFromCalcCalcDimensionPercentageAngle,
  dimensionPercentageFromCalcCalcDimensionPercentageLengthValue,
  dimensionPercentageIsCompatible as calcDimensionPercentageIsCompatible,
  dimensionPercentageMulF322,
  dimensionPercentageToCss as calcDimensionPercentageToCss,
  dimensionPercentageTrySign2,
} from "./calc.ts";
import {
  type LengthValue,
  angleParse,
  lengthValueClone,
  lengthValueEq,
  lengthValueIsCompatibleIsCompatible,
  lengthValueParseParse,
  lengthValueZeroZero,
} from "./length.ts";
import { cssNumberFnsParse, cssNumberFnsToCss } from "./number.ts";
import { FixedBufferStream } from "../../io/write.ts";

export function equalsNumberOrPercentage(numberOrPercentage: NumberOrPercentage, numberOrPercentage2: NumberOrPercentage): boolean {
  switch (numberOrPercentage.kind) {
    case NumberOrPercentageKind.Number:
      return numberOrPercentage2.kind === NumberOrPercentageKind.Number && numberOrPercentage.value === numberOrPercentage2.value;
    case NumberOrPercentageKind.Percentage:
      return (
        numberOrPercentage2.kind === NumberOrPercentageKind.Percentage && percentageEq(numberOrPercentage.value, numberOrPercentage2.value)
      );
  }
}

export function numberOrPercentageClone(self: NumberOrPercentage): NumberOrPercentage {
  return self;
}

export function numberOrPercentageEq(self: NumberOrPercentage, other: NumberOrPercentage): boolean {
  return equalsNumberOrPercentage(self, other);
}

export type Percentage = f32;

export function percentageParse(input: Pinned<Parser>): Percentage {
  const result = caught(
    (): Calc<Percentage> => input.tryParse<Calc<Percentage>>(calcParse_Percentage),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(result instanceof ThrownParseErrorParserError)) {
    const calcValue = result;
    if (calcValue.kind === CalcKind.Value) {
      // Handle calc() expressions that can't be reduced to a simple value (e.g., containing NaN, variables, etc.)
      // Return an error since we can't determine the percentage value at parse time
      return calcValue.value.value;
    }
    throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
  }
  const percent = input.expectPercentage();
  return percent;
}

export function percentageToCss(self: Percentage, dest: Pinned<Printer>): true | ThrownPrintErr {
  const x = Math.fround(+self * +Math.fround(100));
  const intValue = Math.fround(+x - +Math.fround(Math.trunc(+x))) === Math.fround(0) ? i32OfFloat(+self) : null;
  const percent: Token = { kind: CssTokenKind.Percentage, hasSign: self < Math.fround(0), unitValue: self, intValue };
  if (self !== Math.fround(0) && Math.fround(numberAbs(+self)) < Math.fround(0.01)) {
    const backing = zeros(32);
    const fbs = FixedBufferStream.newMut(backing);
    if (failureOf(() => tokenToCssGeneric(percent, fbs), ThrownErrorError) instanceof ThrownErrorError) {
      dest.errorKind = new Err<PrinterErrorKind>(PrinterErrorKind.fmt_error, null);
      return new ThrownPrintErr(true);
    }
    return writeWithoutLeadingZero(fbs.getWritten(), dest);
  }
  return tokenToCss(percent, dest);
}

function percentageEql(self: Percentage, other: Percentage): boolean {
  return self === other;
}

export function percentageAddInternal(self: Percentage, other: Percentage): Percentage {
  return percentageAdd(self, other);
}

function percentageAdd(self: Percentage, rhs: Percentage): Percentage {
  return Math.fround(+self + +rhs);
}

export function percentageMulF32(self: Percentage, other: f32): Percentage {
  return Math.fround(+self * +other);
}

export function percentageIsZero(self: Percentage): boolean {
  return self === Math.fround(0);
}

export function percentageSign(self: Percentage): f32 {
  "use inline";
  return signF32(self);
}

function percentageTrySign(self: Percentage): f32 | null {
  "use inline";
  return percentageSign(self);
}

export function percentagePartialCmp(self: Percentage, other: Percentage): int | null {
  "use inline";
  return partialCmpF32(self, other);
}

export function percentageTryMap(self: Percentage, mapFn: (a: f32) => f32): Percentage | null {
  "use inline";
  // Percentages cannot be mapped because we don't know what they will resolve to.
  // For example, they might be positive or negative depending on what they are a
  // percentage of, which we don't know.
  return null;
}

export function percentageOpTo(self: Percentage, other: Percentage, ctx: true, opFn: (a: true, b: f32, c: f32) => Angle): Angle {
  return opFn(true, self, other);
}

export function percentageTryOp(
  self: Percentage,
  other: Percentage,
  ctx: RoundingStrategy,
  opFn: (a: RoundingStrategy, b: f32, c: f32) => f32,
): Percentage | null {
  return opFn(ctx, self, other);
}

export function percentageTryOp_UnitFn(
  self: Percentage,
  other: Percentage,
  ctx: true,
  opFn: (a: true, b: f32, c: f32) => f32,
): Percentage | null {
  return opFn(true, self, other);
}

export const enum DimensionPercentageKind {
  Dimension,
  Percentage,
  Calc,
}
export type DimensionPercentage<D> =
  | { readonly kind: DimensionPercentageKind.Dimension; readonly value: D }
  | { readonly kind: DimensionPercentageKind.Percentage; readonly value: Percentage }
  | { readonly kind: DimensionPercentageKind.Calc; readonly value: Gc<Ref<Calc<DimensionPercentage<D>>>> };

export function dimensionPercentageClone<D>(dimensionPercentage: DimensionPercentage<D>, clone: (self: D) => D): DimensionPercentage<D> {
  switch (dimensionPercentage.kind) {
    case DimensionPercentageKind.Dimension:
      return { kind: DimensionPercentageKind.Dimension, value: clone(dimensionPercentage.value) };
    case DimensionPercentageKind.Percentage:
      return { kind: DimensionPercentageKind.Percentage, value: dimensionPercentage.value };
    case DimensionPercentageKind.Calc: {
      const c = dimensionPercentage.value;
      return {
        kind: DimensionPercentageKind.Calc,
        value: boxed<Calc<DimensionPercentage<D>>>(
          calcDeepClone(c.value, (dimensionPercentage: DimensionPercentage<D>): DimensionPercentage<D> =>
            dimensionPercentageClone(dimensionPercentage, clone),
          ),
        ),
      };
    }
  }
}

export function dimensionPercentageEq_136<D>(
  dimensionPercentage: DimensionPercentage<D>,
  other: DimensionPercentage<D>,
  eq: (self: D, other: D) => boolean,
): boolean {
  if (dimensionPercentage.kind === DimensionPercentageKind.Dimension && other.kind === DimensionPercentageKind.Dimension) {
    return eq(dimensionPercentage.value, other.value);
  }
  if (dimensionPercentage.kind === DimensionPercentageKind.Percentage && other.kind === DimensionPercentageKind.Percentage) {
    return percentageEql(dimensionPercentage.value, other.value);
  }
  if (dimensionPercentage.kind === DimensionPercentageKind.Calc && other.kind === DimensionPercentageKind.Calc) {
    const a = dimensionPercentage.value;
    const b = other.value;
    return calcEq<DimensionPercentage<D>>(
      a.value,
      b.value,
      (dimensionPercentage: DimensionPercentage<D>, other: DimensionPercentage<D>): boolean =>
        dimensionPercentageEq_136(dimensionPercentage, other, eq),
    );
  }
  return false;
}

export function dimensionPercentageParse_Angle(input: Pinned<Parser>): DimensionPercentage<Angle> {
  const result = caught(
    (): Calc<DimensionPercentage<Angle>> => input.tryParse<Calc<DimensionPercentage<Angle>>>(calcParse_DimensionPercentageAngle),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(result instanceof ThrownParseErrorParserError) && result.kind === CalcKind.Value) {
    const v = result.value;
    // `calc(0)` is a number, and unlike `0` not a dimension.
    return v.value;
  }
  if (!(result instanceof ThrownParseErrorParserError) && result.kind === CalcKind.Number) {
    throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
  }
  if (!(result instanceof ThrownParseErrorParserError)) {
    const calc = result as Calc<DimensionPercentage<Angle>>;
    return { kind: DimensionPercentageKind.Calc, value: boxed<Calc<DimensionPercentage<Angle>>>(calc) };
  }
  const length = caught((): Angle => input.tryParse<Angle>(angleParse), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(length instanceof ThrownParseErrorParserError)) return { kind: DimensionPercentageKind.Dimension, value: length };
  const percentage = caught(
    (): Percentage => input.tryParse<f32>(percentageParse),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(percentage instanceof ThrownParseErrorParserError)) return { kind: DimensionPercentageKind.Percentage, value: percentage };
  throw thrownParseErrorParserError(input.newErrorForNextToken());
}

export function dimensionPercentageParse(input: Pinned<Parser>): DimensionPercentage<LengthValue> {
  const result = caught(
    (): Calc<DimensionPercentage<LengthValue>> =>
      input.tryParse<Calc<DimensionPercentage<LengthValue>>>(calcParse_DimensionPercentageLengthValue),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(result instanceof ThrownParseErrorParserError) && result.kind === CalcKind.Value) {
    const v = result.value;
    // `calc(0)` is a number, and unlike `0` not a dimension.
    return v.value;
  }
  if (!(result instanceof ThrownParseErrorParserError) && result.kind === CalcKind.Number) {
    throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
  }
  if (!(result instanceof ThrownParseErrorParserError)) {
    const calc = result as Calc<DimensionPercentage<LengthValue>>;
    return { kind: DimensionPercentageKind.Calc, value: boxed<Calc<DimensionPercentage<LengthValue>>>(calc) };
  }
  const length = caught(
    (): LengthValue => input.tryParse<LengthValue>(lengthValueParseParse),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(length instanceof ThrownParseErrorParserError)) return { kind: DimensionPercentageKind.Dimension, value: length };
  const percentage = caught(
    (): Percentage => input.tryParse<f32>(percentageParse),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(percentage instanceof ThrownParseErrorParserError)) return { kind: DimensionPercentageKind.Percentage, value: percentage };
  throw thrownParseErrorParserError(input.newErrorForNextToken());
}

export function dimensionPercentageToCss<
  D,
  OfV extends {
    toCss(dimensionPercentage: DimensionPercentage<D>, dest: Pinned<Printer>): true | ThrownPrintErr;
    trySign(dimensionPercentage: DimensionPercentage<D>): f32 | null;
    mulF32(dimensionPercentage: DimensionPercentage<D>, rhs: f32): DimensionPercentage<D>;
    clone(dimensionPercentage: DimensionPercentage<D>): DimensionPercentage<D>;
  },
>(
  self: DimensionPercentage<D>,
  dest: Pinned<Printer>,
  ofV: OfV,
  toCss: (angle: D, dest: Pinned<Printer>) => true | ThrownPrintErr,
): true | ThrownPrintErr {
  switch (self.kind) {
    case DimensionPercentageKind.Dimension: {
      const length = self.value;
      return toCss(length, dest);
    }
    case DimensionPercentageKind.Percentage: {
      const per = self.value;
      return percentageToCss(per, dest);
    }
    case DimensionPercentageKind.Calc: {
      const calc = self.value;
      return calcToCss<DimensionPercentage<D>, OfV>(calc.value, dest, ofV);
    }
  }
}

export function dimensionPercentageIsCompatible(self: DimensionPercentage<LengthValue>, browsers: Browsers): boolean {
  switch (self.kind) {
    case DimensionPercentageKind.Dimension:
      return lengthValueIsCompatibleIsCompatible(self.value, browsers);
    case DimensionPercentageKind.Calc:
      return calcIsCompatible<DimensionPercentage<LengthValue>>(self.value.value, browsers, calcDimensionPercentageIsCompatible);
    case DimensionPercentageKind.Percentage:
      return true;
  }
}

export function dimensionPercentageDeepClone(self: DimensionPercentage<LengthValue>): DimensionPercentage<LengthValue> {
  switch (self.kind) {
    case DimensionPercentageKind.Dimension:
      // D: Clone covers POD types too — Copy types' clone is a bitwise copy.
      return { kind: DimensionPercentageKind.Dimension, value: self.value };
    case DimensionPercentageKind.Percentage:
      return { kind: DimensionPercentageKind.Percentage, value: self.value };
    case DimensionPercentageKind.Calc: {
      const calc = self.value;
      return {
        kind: DimensionPercentageKind.Calc,
        value: boxed<Calc<DimensionPercentage<LengthValue>>>(calcDeepClone(calc.value, dimensionPercentageClone_LengthValue2)),
      };
    }
  }
}

export function dimensionPercentageZero(): DimensionPercentage<LengthValue> {
  return { kind: DimensionPercentageKind.Dimension, value: lengthValueZeroZero() };
}

export function dimensionPercentageIsZero<D>(self: DimensionPercentage<D>, isZeroD: (angle: D) => boolean): boolean {
  if (self.kind === DimensionPercentageKind.Dimension) return isZeroD(self.value);
  if (self.kind === DimensionPercentageKind.Percentage) return percentageIsZero(self.value);
  return false;
}

function dimensionPercentageMulValueF32<D>(lhs: D, rhs: f32, mulF32: (angle: D, rhs: f32) => D): D {
  return mulF32(lhs, rhs);
}

export function dimensionPercentageMulF32<D>(
  self: DimensionPercentage<D>,
  other: f32,
  mulF32D: (angle: D, rhs: f32) => D,
  mulF32: (dimensionPercentage: DimensionPercentage<D>, rhs: f32) => DimensionPercentage<D>,
): DimensionPercentage<D> {
  switch (self.kind) {
    case DimensionPercentageKind.Dimension:
      return { kind: DimensionPercentageKind.Dimension, value: dimensionPercentageMulValueF32<D>(self.value, other, mulF32D) };
    case DimensionPercentageKind.Percentage:
      return { kind: DimensionPercentageKind.Percentage, value: percentageMulF32(self.value, other) };
    case DimensionPercentageKind.Calc: {
      const c = self.value;
      return {
        kind: DimensionPercentageKind.Calc,
        value: boxed<Calc<DimensionPercentage<D>>>(calcMulF322(c.value, other, mulF32)),
      };
    }
  }
}

export function dimensionPercentageAddInternal<
  D,
  OfD extends { isZero(angle: D): boolean; trySign(angle: D): f32 | null; tryAdd(angle: D, rhs: D): D | null; clone(self: D): D },
>(
  self: DimensionPercentage<D>,
  other: DimensionPercentage<D>,
  ofD: OfD,
  trySign: (dimensionPercentage: DimensionPercentage<D>) => f32 | null,
): DimensionPercentage<D> {
  "use inline";
  const res = dimensionPercentageAddRecursive<D, OfD>(self, other, ofD, trySign);
  if (res !== null) return res;
  return dimensionPercentageAddImpl<D>(self, other, ofD.isZero, ofD.trySign, trySign);
}

function dimensionPercentageAddRecursive<
  D,
  OfD extends { tryAdd(angle: D, rhs: D): D | null; clone(self: D): D; isZero(angle: D): boolean; trySign(angle: D): f32 | null },
>(
  self: DimensionPercentage<D>,
  other: DimensionPercentage<D>,
  ofD: OfD,
  trySign: (dimensionPercentage: DimensionPercentage<D>) => f32 | null,
): DimensionPercentage<D> | null {
  if (self.kind === DimensionPercentageKind.Dimension && other.kind === DimensionPercentageKind.Dimension) {
    const res = ofD.tryAdd(self.value, other.value);
    if (res !== null) return { kind: DimensionPercentageKind.Dimension, value: res };
  } else {
    if (self.kind === DimensionPercentageKind.Percentage && other.kind === DimensionPercentageKind.Percentage) {
      return { kind: DimensionPercentageKind.Percentage, value: Math.fround(+self.value + +other.value) };
    }
    if (self.kind === DimensionPercentageKind.Calc) {
      const thisCalc = self.value;
      const x = thisCalc.value;
      if (x.kind === CalcKind.Value) return dimensionPercentageAddRecursive<D, OfD>(x.value.value, other, ofD, trySign);
      if (x.kind === CalcKind.Sum) {
        const { left, right } = x;
        // With owning Boxes we deep_clone the sum operands. The values
        // are only read during this computation, so the clone is
        // semantically equivalent (just extra allocation).
        const leftCalc: DimensionPercentage<D> = {
          kind: DimensionPercentageKind.Calc,
          value: calcDeepCloneBoxed<DimensionPercentage<D>>(
            left.value,
            (dimensionPercentage: DimensionPercentage<D>): DimensionPercentage<D> =>
              dimensionPercentageClone<D>(dimensionPercentage, ofD.clone),
          ),
        };
        const res = dimensionPercentageAddRecursive<D, OfD>(leftCalc, other, ofD, trySign);
        if (res !== null) {
          return dimensionPercentageAddImpl<D>(
            res,
            {
              kind: DimensionPercentageKind.Calc,
              value: calcDeepCloneBoxed<DimensionPercentage<D>>(
                right.value,
                (dimensionPercentage: DimensionPercentage<D>): DimensionPercentage<D> =>
                  dimensionPercentageClone<D>(dimensionPercentage, ofD.clone),
              ),
            },
            ofD.isZero,
            ofD.trySign,
            trySign,
          );
        }
        const rightCalc: DimensionPercentage<D> = {
          kind: DimensionPercentageKind.Calc,
          value: calcDeepCloneBoxed<DimensionPercentage<D>>(
            right.value,
            (dimensionPercentage: DimensionPercentage<D>): DimensionPercentage<D> =>
              dimensionPercentageClone<D>(dimensionPercentage, ofD.clone),
          ),
        };
        const res2 = dimensionPercentageAddRecursive<D, OfD>(rightCalc, other, ofD, trySign);
        if (res2 !== null) {
          return dimensionPercentageAddImpl<D>(
            {
              kind: DimensionPercentageKind.Calc,
              value: calcDeepCloneBoxed<DimensionPercentage<D>>(
                left.value,
                (dimensionPercentage: DimensionPercentage<D>): DimensionPercentage<D> =>
                  dimensionPercentageClone<D>(dimensionPercentage, ofD.clone),
              ),
            },
            res2,
            ofD.isZero,
            ofD.trySign,
            trySign,
          );
        }
      }
    } else if (other.kind === DimensionPercentageKind.Calc) {
      const otherCalc = other.value;
      const x = otherCalc.value;
      if (x.kind === CalcKind.Value) return dimensionPercentageAddRecursive<D, OfD>(self, x.value.value, ofD, trySign);
      if (x.kind === CalcKind.Sum) {
        const { left, right } = x;
        const leftCalc: DimensionPercentage<D> = {
          kind: DimensionPercentageKind.Calc,
          value: calcDeepCloneBoxed<DimensionPercentage<D>>(
            left.value,
            (dimensionPercentage: DimensionPercentage<D>): DimensionPercentage<D> =>
              dimensionPercentageClone<D>(dimensionPercentage, ofD.clone),
          ),
        };
        const res = dimensionPercentageAddRecursive<D, OfD>(self, leftCalc, ofD, trySign);
        if (res !== null) {
          return dimensionPercentageAddImpl<D>(
            res,
            {
              kind: DimensionPercentageKind.Calc,
              value: calcDeepCloneBoxed<DimensionPercentage<D>>(
                right.value,
                (dimensionPercentage: DimensionPercentage<D>): DimensionPercentage<D> =>
                  dimensionPercentageClone<D>(dimensionPercentage, ofD.clone),
              ),
            },
            ofD.isZero,
            ofD.trySign,
            trySign,
          );
        }
        const rightCalc: DimensionPercentage<D> = {
          kind: DimensionPercentageKind.Calc,
          value: calcDeepCloneBoxed<DimensionPercentage<D>>(
            right.value,
            (dimensionPercentage: DimensionPercentage<D>): DimensionPercentage<D> =>
              dimensionPercentageClone<D>(dimensionPercentage, ofD.clone),
          ),
        };
        const res2 = dimensionPercentageAddRecursive<D, OfD>(self, rightCalc, ofD, trySign);
        if (res2 !== null) {
          return dimensionPercentageAddImpl<D>(
            {
              kind: DimensionPercentageKind.Calc,
              value: calcDeepCloneBoxed<DimensionPercentage<D>>(
                left.value,
                (dimensionPercentage: DimensionPercentage<D>): DimensionPercentage<D> =>
                  dimensionPercentageClone<D>(dimensionPercentage, ofD.clone),
              ),
            },
            res2,
            ofD.isZero,
            ofD.trySign,
            trySign,
          );
        }
      }
    }
  }
  return null;
}

function dimensionPercentageAddImpl<D>(
  self: DimensionPercentage<D>,
  other: DimensionPercentage<D>,
  isZeroD: (angle: D) => boolean,
  trySignD: (angle: D) => f32 | null,
  trySign: (dimensionPercentage: DimensionPercentage<D>) => f32 | null,
): DimensionPercentage<D> {
  let a = self;
  let b = other;
  if (dimensionPercentageIsZero<D>(a, isZeroD)) return b;
  if (dimensionPercentageIsZero<D>(b, isZeroD)) return a;
  if (dimensionPercentageIsSignNegative<D>(a, trySignD, trySign) && dimensionPercentageIsSignPositive<D>(b, trySignD, trySign)) {
    const old = a;
    a = b;
    b = old;
  }
  if (a.kind === DimensionPercentageKind.Calc) {
    const aCalc = a.value;
    if (aCalc.value.kind === CalcKind.Value && b.kind !== DimensionPercentageKind.Calc) {
      const x = aCalc.value as Calc<DimensionPercentage<D>>;
      if (x.kind !== CalcKind.Value) unreachable();
      return dimensionPercentageAddImpl<D>(x.value.value, b, isZeroD, trySignD, trySign);
    }
  }
  if (b.kind === DimensionPercentageKind.Calc) {
    const bCalc = b.value;
    if (bCalc.value.kind === CalcKind.Value && a.kind !== DimensionPercentageKind.Calc) {
      const x = bCalc.value as Calc<DimensionPercentage<D>>;
      if (x.kind !== CalcKind.Value) unreachable();
      return dimensionPercentageAddImpl<D>(a, x.value.value, isZeroD, trySignD, trySign);
    }
  }
  return {
    kind: DimensionPercentageKind.Calc,
    value: boxed<Calc<DimensionPercentage<D>>>({
      kind: CalcKind.Sum,
      left: boxed<Calc<DimensionPercentage<D>>>(dimensionPercentageIntoCalc<D>(a)),
      right: boxed<Calc<DimensionPercentage<D>>>(dimensionPercentageIntoCalc<D>(b)),
    }),
  };
}

function dimensionPercentageIsSignPositive<D>(
  self: DimensionPercentage<D>,
  trySignD: (angle: D) => f32 | null,
  trySign: (dimensionPercentage: DimensionPercentage<D>) => f32 | null,
): boolean {
  "use inline";
  const sign = dimensionPercentageTrySign(self, trySignD, trySign);
  if (sign === null) return false;
  return numberIsSignPositive(+sign);
}

function dimensionPercentageIsSignNegative<D>(
  self: DimensionPercentage<D>,
  trySignD: (angle: D) => f32 | null,
  trySign: (dimensionPercentage: DimensionPercentage<D>) => f32 | null,
): boolean {
  "use inline";
  const sign = dimensionPercentageTrySign(self, trySignD, trySign);
  if (sign === null) return false;
  return numberIsSignNegative(+sign);
}

export function dimensionPercentagePartialCmp<D>(
  self: DimensionPercentage<D>,
  other: DimensionPercentage<D>,
  partialCmp: (angle: D, rhs: D) => int | null,
): int | null {
  if (self.kind === DimensionPercentageKind.Dimension && other.kind === DimensionPercentageKind.Dimension) {
    return partialCmp(self.value, other.value);
  }
  if (self.kind === DimensionPercentageKind.Percentage && other.kind === DimensionPercentageKind.Percentage) {
    return percentagePartialCmp(self.value, other.value);
  }
  return null;
}

export function dimensionPercentageTrySign<D>(
  self: DimensionPercentage<D>,
  trySignD: (angle: D) => f32 | null,
  trySign: (dimensionPercentage: DimensionPercentage<D>) => f32 | null,
): f32 | null {
  switch (self.kind) {
    case DimensionPercentageKind.Dimension:
      return trySignD(self.value);
    case DimensionPercentageKind.Percentage:
      return percentageTrySign(self.value);
    case DimensionPercentageKind.Calc:
      return calcTrySign<DimensionPercentage<D>>(self.value.value, trySign);
  }
}

export function dimensionPercentageTryFromAngle<D>(angle: Angle, tryFromAngle: (a: Angle) => D | null): DimensionPercentage<D> | null {
  "use inline";
  const fromAngle = tryFromAngle(angle);
  if (fromAngle === null) return null;
  return { kind: DimensionPercentageKind.Dimension, value: fromAngle };
}

export function dimensionPercentageTryMap<D>(
  self: DimensionPercentage<D>,
  mapFn: (a: f32) => f32,
  tryMap: (angle: D, f: (a: f32) => f32) => D | null,
): DimensionPercentage<D> | null {
  "use inline";
  if (self.kind === DimensionPercentageKind.Dimension) {
    const x = tryMap(self.value, mapFn);
    return x !== null ? { kind: DimensionPercentageKind.Dimension, value: x } : null;
  }
  return null;
}

export function dimensionPercentageIntoCalc<D>(self: DimensionPercentage<D>): Calc<DimensionPercentage<D>> {
  "use inline";
  if (self.kind === DimensionPercentageKind.Calc) return self.value.value;
  return { kind: CalcKind.Value, value: boxed<DimensionPercentage<D>>(self) };
}

/** Either a `<number>` or `<percentage>`. */
export const enum NumberOrPercentageKind {
  /** A number. */
  Number,
  /** A percentage. */
  Percentage,
}
export type NumberOrPercentage =
  | { readonly kind: NumberOrPercentageKind.Number; readonly value: f32 }
  | { readonly kind: NumberOrPercentageKind.Percentage; readonly value: Percentage };

export function numberOrPercentageParse(input: Pinned<Parser>): NumberOrPercentage {
  const n = caught(() => input.tryParse<f32>(cssNumberFnsParse), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(n instanceof ThrownParseErrorParserError)) return { kind: NumberOrPercentageKind.Number, value: n };
  return { kind: NumberOrPercentageKind.Percentage, value: percentageParse(input) };
}

export function numberOrPercentageToCss(self: NumberOrPercentage, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (self.kind === NumberOrPercentageKind.Number) return cssNumberFnsToCss(self.value, dest);
  return percentageToCss(self.value, dest);
}

export function numberOrPercentageIntoF32(self: NumberOrPercentage): f32 {
  "use inline";
  if (self.kind === NumberOrPercentageKind.Number) return self.value;
  return self.value;
}

export function percentageEq(self: Percentage, other: Percentage): boolean {
  return self === other;
}

export class OfDimensionPercentageLengthValue {
  static clone(dimensionPercentage: DimensionPercentage<LengthValue>): DimensionPercentage<LengthValue> {
    "use inline";
    return dimensionPercentageClone<LengthValue>(dimensionPercentage, lengthValueClone);
  }

  static eq(dimensionPercentage: DimensionPercentage<LengthValue>, other: DimensionPercentage<LengthValue>): boolean {
    "use inline";
    return dimensionPercentageEq_136<LengthValue>(dimensionPercentage, other, lengthValueEq);
  }

  static intoCalc(dimensionPercentage: DimensionPercentage<LengthValue>): Calc<DimensionPercentage<LengthValue>> {
    "use inline";
    return dimensionPercentageCalcValueIntoCalcValue(dimensionPercentage);
  }

  static addInternal(
    dimensionPercentage: DimensionPercentage<LengthValue>,
    rhs: DimensionPercentage<LengthValue>,
  ): DimensionPercentage<LengthValue> {
    "use inline";
    return dimensionPercentageCalcValueAddInternalCalcValue(dimensionPercentage, rhs);
  }

  static fromCalc(c: Calc<DimensionPercentage<LengthValue>>, input: Pinned<Parser>): DimensionPercentage<LengthValue> {
    "use inline";
    return dimensionPercentageFromCalcCalcDimensionPercentageLengthValue(c, input);
  }

  static toCss(dimensionPercentage: DimensionPercentage<LengthValue>, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return genericsDimensionPercentageToCss(dimensionPercentage, dest);
  }

  static trySign(dimensionPercentage: DimensionPercentage<LengthValue>): f32 | null {
    "use inline";
    return cssValuesCalcDimensionPercentageTrySign(dimensionPercentage);
  }

  static mulF32(dimensionPercentage: DimensionPercentage<LengthValue>, rhs: f32): DimensionPercentage<LengthValue> {
    "use inline";
    return cssValuesCalcDimensionPercentageMulF32(dimensionPercentage, rhs);
  }
}

export class OfDimensionPercentageAngle {
  static intoCalc(dimensionPercentage: DimensionPercentage<Angle>): Calc<DimensionPercentage<Angle>> {
    "use inline";
    return cssValuesCalcDimensionPercentageCalcValueIntoCalcValue(dimensionPercentage);
  }

  static addInternal(dimensionPercentage: DimensionPercentage<Angle>, rhs: DimensionPercentage<Angle>): DimensionPercentage<Angle> {
    "use inline";
    return cssValuesCalcDimensionPercentageCalcValueAddInternalCalcValue(dimensionPercentage, rhs);
  }

  static fromCalc(c: Calc<DimensionPercentage<Angle>>, input: Pinned<Parser>): DimensionPercentage<Angle> {
    "use inline";
    return dimensionPercentageFromCalcCalcDimensionPercentageAngle(c, input);
  }

  static clone(dimensionPercentage: DimensionPercentage<Angle>): DimensionPercentage<Angle> {
    "use inline";
    return dimensionPercentageClone<Angle>(dimensionPercentage, angleClone);
  }

  static toCss(dimensionPercentage: DimensionPercentage<Angle>, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return calcDimensionPercentageToCss(dimensionPercentage, dest);
  }

  static trySign(dimensionPercentage: DimensionPercentage<Angle>): f32 | null {
    "use inline";
    return dimensionPercentageTrySign2(dimensionPercentage);
  }

  static mulF32(dimensionPercentage: DimensionPercentage<Angle>, rhs: f32): DimensionPercentage<Angle> {
    "use inline";
    return dimensionPercentageMulF322(dimensionPercentage, rhs);
  }
}

export function dimensionPercentageClone_LengthValue2(
  dimensionPercentage: DimensionPercentage<LengthValue>,
): DimensionPercentage<LengthValue> {
  return dimensionPercentageClone<LengthValue>(dimensionPercentage, lengthValueClone);
}
