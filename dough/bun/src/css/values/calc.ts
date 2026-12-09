"use on demand";
"use among threads";
import { type Bytes, cut, isText, isTextInAnyCase, kept } from "../../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../../rust/core.ts";
import {
  numberAbs,
  numberFract,
  numberIsSignNegative,
  numberLn,
  numberLog,
  numberPowf,
  numberRemEuclid,
  usizeOfFloat,
} from "../../../rust/formatting.ts";
import { at4 } from "../../../rust/lists.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Vec, isSameList, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, floatOf32, int, letters, rawEquals } from "dough";
import { asciiLowercaseBuf_5 } from "../../bun-alloc/index.ts";
import { OfF322, OfF323 } from "../../common/manuals.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { Feature, featureIsCompatible } from "../compat.ts";
import { CssTokenKind, EnumPropertyParse, EnumPropertyToCss, type Parser, parserOptsNonNegative, signF32 } from "../css-parser.ts";
import { ParserErrorTag, ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import {
  boxIsCompatible,
  boxToCss,
  dimensionPercentageParse as genericsDimensionPercentageParse,
  partialCmp as genericsPartialCmp,
} from "../generics.ts";
import type { Printer } from "../printer.ts";
import type { Browsers } from "../targets.ts";
import {
  type Angle,
  AngleKind,
  OfAngle2,
  OfAngle3,
  OfAngle4,
  angleAddInternal as angleAngleAddInternal,
  angleToDegrees,
  angleToRadians,
} from "./angle.ts";
import {
  type Length,
  LengthKind,
  type LengthValue,
  OfLength2,
  OfLength3,
  OfLength4,
  OfLengthValue,
  angleMulF32,
  anglePartialCmp,
  angleToCss,
  angleTryFromAngle,
  angleTryMap,
  angleTryOp,
  angleTryOpTo,
  angleTryOp_UnitFn,
  angleTrySign,
  lengthAddInternal as lengthLengthAddInternal,
  lengthClone,
  lengthIntoCalc as lengthLengthIntoCalc,
  lengthMulF32 as lengthLengthMulF32,
  lengthPartialCmp as lengthLengthPartialCmp,
  lengthToCssToCss,
  lengthTryMap as lengthLengthTryMap,
  lengthTrySign as lengthLengthTrySign,
  lengthValueMulF32MulF32,
  lengthValuePartialCmpPartialCmp,
  lengthValueTryFromAngle,
  lengthValueTryMap,
  lengthValueTryOp,
  lengthValueTryOpTo,
  lengthValueTryOp_UnitFn,
  lengthValueTrySignTrySign,
} from "./length.ts";
import { cssNumberFnsToCss } from "./number.ts";
import {
  type DimensionPercentage,
  DimensionPercentageKind,
  OfDimensionPercentageAngle,
  OfDimensionPercentageLengthValue,
  type Percentage,
  dimensionPercentageAddInternal,
  dimensionPercentageIntoCalc,
  dimensionPercentageIsCompatible as percentageDimensionPercentageIsCompatible,
  dimensionPercentageMulF32,
  dimensionPercentageParse_Angle,
  dimensionPercentagePartialCmp,
  dimensionPercentageToCss as percentageDimensionPercentageToCss,
  dimensionPercentageTryFromAngle,
  dimensionPercentageTryMap,
  dimensionPercentageTrySign,
  percentageAddInternal as percentagePercentageAddInternal,
  percentageMulF32 as percentagePercentageMulF32,
  percentageOpTo,
  percentageParse as percentagePercentageParse,
  percentagePartialCmp as percentagePercentagePartialCmp,
  percentageSign,
  percentageTryMap as percentagePercentageTryMap,
  percentageTryOp as percentagePercentageTryOp,
  percentageTryOp_UnitFn,
} from "./percentage.ts";
import {
  OfTime2,
  OfTime3,
  OfTime4,
  type Time,
  TimeKind,
  timeAddInternal as timeTimeAddInternal,
  timeMap,
  timeMulF32 as timeTimeMulF32,
  timePartialCmp as timeTimePartialCmp,
  timeSign,
} from "./time.ts";

/**
 * A [rounding strategy](https://www.w3.org/TR/css-values-4/#typedef-rounding-strategy),
 * as used in the `round()` function.
 */
export const enum RoundingStrategy {
  /** Round to the nearest integer. */
  Nearest,
  /** Round up (ceil). */
  Up,
  /** Round down (floor). */
  Down,
  /** Round toward zero (truncate). */
  ToZero,
}

/** A mathematical constant. */
const enum Constant {
  /** The base of the natural logarithm */
  E,
  /** The ratio of a circle's circumference to its diameter */
  Pi,
  /** infinity */
  Infinity,
  /** -infinity */
  NegInfinity,
  /** Not a number. */
  Nan,
}

const enum CalcUnit {
  Abs,
  Acos,
  Asin,
  Atan,
  Atan2,
  Calc,
  Clamp,
  Cos,
  Exp,
  Hypot,
  Log,
  Max,
  Min,
  Mod,
  Pow,
  Rem,
  Round,
  Sign,
  Sin,
  Sqrt,
  Tan,
}

/** Case-insensitive lookup of a `CalcUnit` by its function name. */
function calcUnitGetAnyCase(f: Bytes): CalcUnit | null {
  // PERF: linear match on a stack-lowercased byte slice. Profile
  // before swapping in a `comptime_string_map!`.
  // §Strings: source bytes are &[u8], never &str/String — no from_utf8/to_ascii_lowercase().
  const lowercaseBuf = asciiLowercaseBuf_5(f);
  if (lowercaseBuf === null) return null;
  const buf = kept(lowercaseBuf[0]);
  const len = lowercaseBuf[1];
  const x = cut(buf, 0, len);
  if (isText(x, "abs")) return CalcUnit.Abs;
  if (isText(x, "acos")) return CalcUnit.Acos;
  if (isText(x, "asin")) return CalcUnit.Asin;
  if (isText(x, "atan")) return CalcUnit.Atan;
  if (isText(x, "atan2")) return CalcUnit.Atan2;
  if (isText(x, "calc")) return CalcUnit.Calc;
  if (isText(x, "clamp")) return CalcUnit.Clamp;
  if (isText(x, "cos")) return CalcUnit.Cos;
  if (isText(x, "exp")) return CalcUnit.Exp;
  if (isText(x, "hypot")) return CalcUnit.Hypot;
  if (isText(x, "log")) return CalcUnit.Log;
  if (isText(x, "max")) return CalcUnit.Max;
  if (isText(x, "min")) return CalcUnit.Min;
  if (isText(x, "mod")) return CalcUnit.Mod;
  if (isText(x, "pow")) return CalcUnit.Pow;
  if (isText(x, "rem")) return CalcUnit.Rem;
  if (isText(x, "round")) return CalcUnit.Round;
  if (isText(x, "sign")) return CalcUnit.Sign;
  if (isText(x, "sin")) return CalcUnit.Sin;
  if (isText(x, "sqrt")) return CalcUnit.Sqrt;
  if (isText(x, "tan")) return CalcUnit.Tan;
  return null;
}

function calcUnitArgParseIsTypeIndependent(self: CalcUnit): boolean {
  switch (self) {
    case CalcUnit.Sin:
    case CalcUnit.Cos:
    case CalcUnit.Tan:
    case CalcUnit.Asin:
    case CalcUnit.Acos:
    case CalcUnit.Atan:
    case CalcUnit.Atan2:
    case CalcUnit.Pow:
    case CalcUnit.Log:
    case CalcUnit.Sqrt:
    case CalcUnit.Exp:
      return true;
    default:
      return false;
  }
}

/**
 * A mathematical expression used within the `calc()` function.
 *
 * This type supports generic value types. Values such as `Length`, `Percentage`,
 * `Time`, and `Angle` support `calc()` expressions.
 */
export const enum CalcKind {
  /**
   * A literal value.
   * PERF: this pointer feels unnecessary if V is small
   */
  Value,
  /** A literal number. */
  Number,
  /** A sum of two calc expressions. */
  Sum,
  /** A product of a number and another calc expression. */
  Product,
  /** A math function, such as `calc()`, `min()`, or `max()`. */
  Function,
}
export type Calc<V> =
  | { readonly kind: CalcKind.Value; readonly value: Gc<Ref<V>> }
  | { readonly kind: CalcKind.Number; readonly value: f32 }
  | { readonly kind: CalcKind.Sum; readonly left: Gc<Ref<Calc<V>>>; readonly right: Gc<Ref<Calc<V>>> }
  | { readonly kind: CalcKind.Product; readonly number: f32; readonly expression: Gc<Ref<Calc<V>>> }
  | { readonly kind: CalcKind.Function; readonly value: Gc<Ref<MathFunction<V>>> };

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords42GetAsciiCaseInsensitive(key: Bytes): RoundingStrategy | null {
  if (isTextInAnyCase(key, "nearest")) return RoundingStrategy.Nearest;
  if (isTextInAnyCase(key, "to-zero")) return RoundingStrategy.ToZero;
  if (isTextInAnyCase(key, "up")) return RoundingStrategy.Up;
  if (isTextInAnyCase(key, "down")) return RoundingStrategy.Down;
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords43GetAsciiCaseInsensitive(key: Bytes): Constant | null {
  switch (key.length) {
    case 1:
      if (isTextInAnyCase(key, "e")) return Constant.E;
      break;
    case 2:
      if (isTextInAnyCase(key, "pi")) return Constant.Pi;
      break;
    case 3:
      if (isTextInAnyCase(key, "nan")) return Constant.Nan;
      break;
    case 8:
      if (isTextInAnyCase(key, "infinity")) return Constant.Infinity;
      break;
    case 9:
      if (isTextInAnyCase(key, "-infinity")) return Constant.NegInfinity;
      break;
  }
  return null;
}

export function calcClone<V>(self: Calc<V>, clone: (dimensionPercentage: V) => V): Calc<V> {
  return calcDeepClone<V>(self, clone);
}

export function calcEq<V>(self: Calc<V>, other: Calc<V>, eq: (dimensionPercentage: V, other: V) => boolean): boolean {
  switch (self.kind) {
    case CalcKind.Value:
      if (other.kind === CalcKind.Value) {
        const a = self.value;
        const b = other.value;
        return eq(a.value, b.value);
      }
      break;
    case CalcKind.Number:
      return other.kind === CalcKind.Number && self.value === other.value;
    case CalcKind.Sum:
      if (other.kind === CalcKind.Sum) {
        const { left: al, right: ar } = self;
        const { left: bl, right: br } = other;
        return calcEq<V>(al.value, bl.value, eq) && calcEq(ar.value, br.value, eq);
      }
      break;
    case CalcKind.Product:
      if (other.kind === CalcKind.Product) {
        const { number: an, expression: ae } = self;
        const { number: bn, expression: be } = other;
        return an === bn && calcEq(ae.value, be.value, eq);
      }
      break;
    case CalcKind.Function:
      if (other.kind === CalcKind.Function) {
        const a = self.value;
        const b = other.value;
        return mathFunctionEq<V>(a.value, b.value, eq);
      }
      break;
  }
  return false;
}

export function calcDeepClone<V>(self: Calc<V>, clone: (dimensionPercentage: V) => V): Calc<V> {
  switch (self.kind) {
    case CalcKind.Value:
      // V's Clone impl is the deep clone.
      return { kind: CalcKind.Value, value: boxed<V>(clone(self.value.value)) };
    case CalcKind.Number:
      return { kind: CalcKind.Number, value: self.value };
    case CalcKind.Sum: {
      const { left, right } = self;
      return {
        kind: CalcKind.Sum,
        left: boxed<Calc<V>>(calcDeepClone(left.value, clone)),
        right: boxed<Calc<V>>(calcDeepClone(right.value, clone)),
      };
    }
    case CalcKind.Product:
      return { kind: CalcKind.Product, number: self.number, expression: boxed<Calc<V>>(calcDeepClone(self.expression.value, clone)) };
    case CalcKind.Function: {
      const function_ = self.value;
      return { kind: CalcKind.Function, value: boxed<MathFunction<V>>(mathFunctionDeepClone(function_.value, clone)) };
    }
  }
}

export function calcDeepCloneBoxed<V>(self: Calc<V>, clone: (dimensionPercentage: V) => V): Gc<Ref<Calc<V>>> {
  return boxed<Calc<V>>(calcDeepClone(self, clone));
}

function calcMulValueF32<V>(lhs: V, rhs: f32, mulF32: (angle: V, rhs: f32) => V): V {
  return mulF32(lhs, rhs);
}

function calcAddValue<V>(lhs: V, rhs: V, addInternal: (angle: V, rhs: V) => V): V {
  return addInternal(lhs, rhs);
}

function calcIntoValue<V>(self: Calc<V>, input: Pinned<Parser>, fromCalc: (c: Calc<V>, input: Pinned<Parser>) => V): V {
  "use inline";
  return fromCalc(self, input);
}

function calcIntoCalc<V>(val: V, intoCalc: (angle: V) => Calc<V>): Calc<V> {
  return intoCalc(val);
}

function calcAdd<
  V,
  OfV extends { intoCalc(angle: V): Calc<V>; addInternal(angle: V, rhs: V): V; fromCalc(c: Calc<V>, input: Pinned<Parser>): V },
>(self: Calc<V>, rhs: Calc<V>, input: Pinned<Parser>, ofV: OfV): Calc<V> {
  if (self.kind === CalcKind.Value && rhs.kind === CalcKind.Value) {
    // PERF: we can reuse the allocation here
    // Reshaped for borrowck — clone out of boxes then drop originals.
    let a: V;
    if (!(self.kind === CalcKind.Value && rhs.kind === CalcKind.Value)) unreachable();
    const a2 = self.value;
    const rhsB = rhs.value;
    a = a2.value;
    const b = rhsB.value;
    return calcIntoCalc<V>(calcAddValue<V>(a, b, ofV.addInternal), ofV.intoCalc);
  }
  if (self.kind === CalcKind.Number && rhs.kind === CalcKind.Number) {
    return { kind: CalcKind.Number, value: Math.fround(+self.value + +rhs.value) };
  }
  if (self.kind === CalcKind.Value) {
    // PERF: we can reuse the allocation here
    if (self.kind !== CalcKind.Value) unreachable();
    const a = self.value.value;
    const rhsValue = calcIntoValue<V>(rhs, input, ofV.fromCalc);
    return calcIntoCalc<V>(calcAddValue<V>(a, rhsValue, ofV.addInternal), ofV.intoCalc);
  }
  if (rhs.kind === CalcKind.Value) {
    // PERF: we can reuse the allocation here
    if (rhs.kind !== CalcKind.Value) unreachable();
    const b = rhs.value.value;
    const thisValue = calcIntoValue<V>(self, input, ofV.fromCalc);
    return calcIntoCalc<V>(calcAddValue<V>(thisValue, b, ofV.addInternal), ofV.intoCalc);
  }
  if (self.kind === CalcKind.Function || rhs.kind === CalcKind.Function) {
    return { kind: CalcKind.Sum, left: boxed<Calc<V>>(self), right: boxed<Calc<V>>(rhs) };
  }
  const thisValue = calcIntoValue<V>(self, input, ofV.fromCalc);
  const rhsValue = calcIntoValue<V>(rhs, input, ofV.fromCalc);
  return calcIntoCalc<V>(calcAddValue<V>(thisValue, rhsValue, ofV.addInternal), ofV.intoCalc);
}

function calcAdd_Percentage(self: Calc<Percentage>, rhs: Calc<Percentage>, input: Pinned<Parser>): Calc<Percentage> {
  if (self.kind === CalcKind.Value && rhs.kind === CalcKind.Value) {
    // PERF: we can reuse the allocation here
    // Reshaped for borrowck — clone out of boxes then drop originals.
    let a: f32;
    if (!(self.kind === CalcKind.Value && rhs.kind === CalcKind.Value)) unreachable();
    const a2 = self.value;
    const rhsB = rhs.value;
    a = a2.value;
    const b = rhsB.value;
    return calcIntoCalc<Percentage>(calcAddValue<Percentage>(a, b, percentageAddInternal), percentageIntoCalc);
  }
  if (self.kind === CalcKind.Number && rhs.kind === CalcKind.Number) {
    return { kind: CalcKind.Number, value: Math.fround(+self.value + +rhs.value) };
  }
  if (self.kind === CalcKind.Value) {
    // PERF: we can reuse the allocation here
    if (self.kind !== CalcKind.Value) unreachable();
    const a = self.value.value;
    const rhsValue = calcIntoValue<Percentage>(rhs, input, percentageFromCalc);
    return calcIntoCalc<Percentage>(calcAddValue<Percentage>(a, rhsValue, percentageAddInternal), percentageIntoCalc);
  }
  if (rhs.kind === CalcKind.Value) {
    // PERF: we can reuse the allocation here
    if (rhs.kind !== CalcKind.Value) unreachable();
    const b = rhs.value.value;
    const thisValue = calcIntoValue<Percentage>(self, input, percentageFromCalc);
    return calcIntoCalc<Percentage>(calcAddValue<Percentage>(thisValue, b, percentageAddInternal), percentageIntoCalc);
  }
  if (self.kind === CalcKind.Function || rhs.kind === CalcKind.Function) {
    return { kind: CalcKind.Sum, left: boxed<Calc<Percentage>>(self), right: boxed<Calc<Percentage>>(rhs) };
  }
  const thisValue = calcIntoValue<Percentage>(self, input, percentageFromCalc);
  const rhsValue = calcIntoValue<Percentage>(rhs, input, percentageFromCalc);
  return calcIntoCalc<Percentage>(calcAddValue<Percentage>(thisValue, rhsValue, percentageAddInternal), percentageIntoCalc);
}

function calcParse<
  V,
  OfV extends {
    trySign(angle: V): f32 | null;
    tryMap(angle: V, f: (a: f32) => f32): V | null;
    mulF32(angle: V, rhs: f32): V;
    tryOp(angle: V, rhs: V, ctx: RoundingStrategy, f: (a: RoundingStrategy, b: f32, c: f32) => f32): V | null;
    intoCalc(angle: V): Calc<V>;
    addInternal(angle: V, rhs: V): V;
    fromCalc(c: Calc<V>, input: Pinned<Parser>): V;
    parse(input: Pinned<Parser>): V;
  },
  OfV_ extends {
    partialCmp(angle: V, rhs: V): int | null;
    tryFromAngle(a: Angle): V | null;
    tryMap(angle: V, f: (a: f32) => f32): V | null;
    trySign(angle: V): f32 | null;
  },
  U extends { tryOp(angle: V, rhs: V, ctx: true, f: (a: true, b: f32, c: f32) => f32): V | null },
>(input: Pinned<Parser>, ofV: OfV, ofV2: OfV_, ofV3: U): Calc<V> {
  // The range of the property clamps the result, not the arguments.
  const nonNegative = parserOptsNonNegative(input.flags);
  const calc = input.parseWithNonNegative<Calc<V>>(false, (i: Pinned<Parser>): Calc<V> =>
    calcParseWith<V, OfV_, OfV, U>(i, (given: Bytes): Calc<V> | null => null, ofV2, ofV, ofV3),
  );
  if (calc.kind === CalcKind.Value) {
    const v = calc.value;
    if (nonNegative) {
      const sign = ofV.trySign(v.value);
      if (sign !== null && sign < Math.fround(0)) {
        // `tryMap` refuses a percentage, which is +0 when multiplied by -0.
        return {
          kind: CalcKind.Value,
          value: boxed<V>(
            ofV.tryMap(v.value, (given: f32): f32 => Math.fround(0)) ?? calcMulValueF32<V>(v.value, Math.fround(-0), ofV.mulF32),
          ),
        };
      }
    }
  }
  return calc;
}

export function calcParse_DimensionPercentageAngle(input: Pinned<Parser>): Calc<DimensionPercentage<Angle>> {
  // The range of the property clamps the result, not the arguments.
  const nonNegative = parserOptsNonNegative(input.flags);
  const calc = input.parseWithNonNegative<Calc<DimensionPercentage<Angle>>>(false, (i: Pinned<Parser>): Calc<DimensionPercentage<Angle>> =>
    calcParseWith_DimensionPercentageAngle(i, (given: Bytes): Calc<DimensionPercentage<Angle>> | null => null),
  );
  if (calc.kind === CalcKind.Value) {
    const v = calc.value;
    if (nonNegative) {
      const sign = dimensionPercentageTrySign2(v.value);
      if (sign !== null && sign < Math.fround(0)) {
        // `tryMap` refuses a percentage, which is +0 when multiplied by -0.
        const zero = cssValuesCalcDimensionPercentageTryMapTryMapTryMap148280_Fn(v.value, (given: f32): f32 => Math.fround(0));
        return {
          kind: CalcKind.Value,
          value: boxed<DimensionPercentage<Angle>>(
            zero ?? calcMulValueF32<DimensionPercentage<Angle>>(v.value, Math.fround(-0), dimensionPercentageMulF322),
          ),
        };
      }
    }
  }
  return calc;
}

export function calcParse_DimensionPercentageLengthValue(input: Pinned<Parser>): Calc<DimensionPercentage<LengthValue>> {
  // The range of the property clamps the result, not the arguments.
  const nonNegative = parserOptsNonNegative(input.flags);
  const calc = input.parseWithNonNegative<Calc<DimensionPercentage<LengthValue>>>(
    false,
    (i: Pinned<Parser>): Calc<DimensionPercentage<LengthValue>> =>
      calcParseWith_DimensionPercentageLengthValue(i, (given: Bytes): Calc<DimensionPercentage<LengthValue>> | null => null),
  );
  if (calc.kind === CalcKind.Value) {
    const v = calc.value;
    if (nonNegative) {
      const sign = cssValuesCalcDimensionPercentageTrySign(v.value);
      if (sign !== null && sign < Math.fround(0)) {
        // `tryMap` refuses a percentage, which is +0 when multiplied by -0.
        const zero = cssValuesCalcDimensionPercentageTryMapTryMapTryMap148269_Fn(v.value, (given: f32): f32 => Math.fround(0));
        return {
          kind: CalcKind.Value,
          value: boxed<DimensionPercentage<LengthValue>>(
            zero ?? calcMulValueF32<DimensionPercentage<LengthValue>>(v.value, Math.fround(-0), cssValuesCalcDimensionPercentageMulF32),
          ),
        };
      }
    }
  }
  return calc;
}

export function calcParse_Percentage(input: Pinned<Parser>): Calc<Percentage> {
  // The range of the property clamps the result, not the arguments.
  const nonNegative = parserOptsNonNegative(input.flags);
  const calc = input.parseWithNonNegative<Calc<Percentage>>(false, (i: Pinned<Parser>): Calc<Percentage> =>
    calcParseWith_Percentage(i, (given: Bytes): Calc<Percentage> | null => null),
  );
  if (calc.kind === CalcKind.Value) {
    const v = calc.value;
    if (nonNegative) {
      const sign = percentageTrySign(v.value);
      if (sign !== null && sign < Math.fround(0)) {
        // `tryMap` refuses a percentage, which is +0 when multiplied by -0.
        const zero = percentageTryMap(v.value, (given: f32): f32 => Math.fround(0));
        return { kind: CalcKind.Value, value: boxed<f32>(zero ?? calcMulValueF32<Percentage>(v.value, Math.fround(-0), percentageMulF32)) };
      }
    }
  }
  return calc;
}

export function calcParseWith<
  V,
  OfV extends {
    partialCmp(angle: V, rhs: V): int | null;
    tryFromAngle(a: Angle): V | null;
    tryMap(angle: V, f: (a: f32) => f32): V | null;
    trySign(angle: V): f32 | null;
  },
  OfV_ extends {
    tryMap(angle: V, f: (a: f32) => f32): V | null;
    mulF32(angle: V, rhs: f32): V;
    trySign(angle: V): f32 | null;
    tryOp(angle: V, rhs: V, ctx: RoundingStrategy, f: (a: RoundingStrategy, b: f32, c: f32) => f32): V | null;
    intoCalc(angle: V): Calc<V>;
    addInternal(angle: V, rhs: V): V;
    fromCalc(c: Calc<V>, input: Pinned<Parser>): V;
    parse(input: Pinned<Parser>): V;
  },
  U extends { tryOp(angle: V, rhs: V, ctx: true, f: (a: true, b: f32, c: f32) => f32): V | null },
>(input: Pinned<Parser>, parseIdent: (a: Bytes) => Calc<V> | null, ofV: OfV, ofV2: OfV_, ofV3: U): Calc<V> {
  const location = input.currentSourceLocation();
  const f = input.expectFunction();
  const unit = calcUnitGetAnyCase(f);
  if (unit === null) throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: f }));
  switch (unit) {
    case CalcUnit.Calc: {
      const calc = input.parseNestedBlock<Calc<V>>((i: Pinned<Parser>): Calc<V> =>
        calcParseSum<V, OfV_>(i, parseIdent, ofV2, (input: Pinned<Parser>): Calc<V> => calcParse<V, OfV_, OfV, U>(input, ofV2, ofV, ofV3)),
      );
      if (calc.kind === CalcKind.Value || calc.kind === CalcKind.Number) return calc;
      return { kind: CalcKind.Function, value: boxed<MathFunction<V>>({ kind: MathFunctionKind.Calc, value: calc }) };
    }
    case CalcUnit.Min: {
      const reduced = pinned(
        input.parseNestedBlock_2((i: Pinned<Parser>): Pinned<Vec<Calc<V>>> =>
          i.parseCommaSeparated(i2 =>
            calcParseSum<V, OfV_>(i2, parseIdent, ofV2, (input: Pinned<Parser>): Calc<V> =>
              calcParse<V, OfV_, OfV, U>(input, ofV2, ofV, ofV3),
            ),
          ),
        ),
      );
      // PERF(alloc): i don't like this additional allocation
      // can we use stack fallback here if the common case is that there will be 1 argument?
      calcReduceArgs<V>(reduced, -1, ofV.partialCmp);
      if (reduced.length === 1) return calcSingleArgument<V>(reduced.swapRemove(0));
      return { kind: CalcKind.Function, value: boxed<MathFunction<V>>({ kind: MathFunctionKind.Min, value: reduced }) };
    }
    case CalcUnit.Max: {
      const reduced = pinned(
        input.parseNestedBlock_2((i: Pinned<Parser>): Pinned<Vec<Calc<V>>> =>
          i.parseCommaSeparated(i2 =>
            calcParseSum<V, OfV_>(i2, parseIdent, ofV2, (input: Pinned<Parser>): Calc<V> =>
              calcParse<V, OfV_, OfV, U>(input, ofV2, ofV, ofV3),
            ),
          ),
        ),
      );
      // PERF: i don't like this additional allocation
      calcReduceArgs<V>(reduced, 1, ofV.partialCmp);
      if (reduced.length === 1) return calcSingleArgument<V>(reduced.remove(0));
      return { kind: CalcKind.Function, value: boxed<MathFunction<V>>({ kind: MathFunctionKind.Max, value: reduced }) };
    }
    case CalcUnit.Clamp: {
      const calc = input.parseNestedBlock<[Calc<V>, Calc<V>, Calc<V>]>(i => {
        const min = calcParseSum<V, OfV_>(i, parseIdent, ofV2, (input: Pinned<Parser>): Calc<V> =>
          calcParse<V, OfV_, OfV, U>(input, ofV2, ofV, ofV3),
        );
        i.expectComma();
        const center = calcParseSum<V, OfV_>(i, parseIdent, ofV2, (input: Pinned<Parser>): Calc<V> =>
          calcParse<V, OfV_, OfV, U>(input, ofV2, ofV, ofV3),
        );
        i.expectComma();
        const max = calcParseSum<V, OfV_>(i, parseIdent, ofV2, (input: Pinned<Parser>): Calc<V> =>
          calcParse<V, OfV_, OfV, U>(input, ofV2, ofV, ofV3),
        );
        return [min, center, max];
      });
      const min = calc[0];
      let center = calc[1];
      const max = calc[2];
      // The minimum wins over a smaller maximum, so the maximum is applied first.
      const centerVsMax = calcPartialCmpArgs<V>(center, max, ofV.partialCmp);
      if (centerVsMax === null) {
        return { kind: CalcKind.Function, value: boxed<MathFunction<V>>({ kind: MathFunctionKind.Clamp, min, center, max }) };
      }
      if (centerVsMax === 1) center = max;
      const cmpArgs = calcPartialCmpArgs<V>(center, min, ofV.partialCmp);
      return cmpArgs === null
        ? {
            kind: CalcKind.Function,
            value: boxed<MathFunction<V>>({ kind: MathFunctionKind.Max, value: arr2<Calc<V>>(min, center) }),
          }
        : cmpArgs !== null && cmpArgs < 0
          ? min
          : center;
    }
    case CalcUnit.Round:
      return input.parseNestedBlock<Calc<V>>(i => {
        const result = caught(
          () => i.tryParse<RoundingStrategy>(roundingStrategyParse),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        let strategy: RoundingStrategy;
        if (!(result instanceof ThrownParseErrorParserError)) {
          i.expectComma();
          strategy = result;
        } else {
          strategy = RoundingStrategy.Nearest;
        }
        return calcParseMathFn<V, OfV_>(
          i,
          strategy,
          round,
          (s, a, b) => ({
            kind: MathFunctionKind.Round,
            strategy: s,
            value: a,
            interval: b,
          }),
          parseIdent,
          ofV2,
          (input: Pinned<Parser>): Calc<V> => calcParse<V, OfV_, OfV, U>(input, ofV2, ofV, ofV3),
        );
      });
    case CalcUnit.Rem:
      // Not `a % b`: the f32 operands are rounded, so `rem(25%, 5%)` would be 5%.
      // Floored modulo (result takes the sign of the divisor):
      // `((a % b) + b) % b` over Rust's truncated `%` gets the
      // sign right for NaN/inf and ordinary finite inputs.
      // Note: this double-wrap formula applies a different rounding
      // sequence than the explicit `a - b * floor(a / b)`, so results
      // can differ by ~|b| near exact multiples of the divisor
      // (e.g. f32 `mod(-3e-8, 1)` -> 0.99999994 vs 0.0).
      return input.parseNestedBlock<Calc<V>>(i =>
        calcParseMathFn2<V, OfV_, U>(
          i,
          true,
          (given, a, b) => Math.fround(+a - +Math.fround(+b * +Math.fround(Math.trunc(+Math.fround(+a / +b))))),
          (given, a, b) => ({ kind: MathFunctionKind.Rem, dividend: a, divisor: b }),
          parseIdent,
          ofV2,
          ofV3,
          (input: Pinned<Parser>): Calc<V> => calcParse<V, OfV_, OfV, U>(input, ofV2, ofV, ofV3),
        ),
      );
    case CalcUnit.Mod:
      return input.parseNestedBlock<Calc<V>>(i =>
        calcParseMathFn2<V, OfV_, U>(
          i,
          true,
          (given, a, b) => Math.fround(+Math.fround(+Math.fround(+a % +b) + +b) % +b),
          (given, a, b) => ({ kind: MathFunctionKind.Mod, dividend: a, divisor: b }),
          parseIdent,
          ofV2,
          ofV3,
          (input: Pinned<Parser>): Calc<V> => calcParse<V, OfV_, OfV, U>(input, ofV2, ofV, ofV3),
        ),
      );
    case CalcUnit.Sin:
      return calcParseTrig<V>(input, TrigFnKind.Sin, false, parseIdent, ofV.tryFromAngle);
    case CalcUnit.Cos:
      return calcParseTrig<V>(input, TrigFnKind.Cos, false, parseIdent, ofV.tryFromAngle);
    case CalcUnit.Tan:
      return calcParseTrig<V>(input, TrigFnKind.Tan, false, parseIdent, ofV.tryFromAngle);
    case CalcUnit.Asin:
      return calcParseTrig<V>(input, TrigFnKind.Asin, true, parseIdent, ofV.tryFromAngle);
    case CalcUnit.Acos:
      return calcParseTrig<V>(input, TrigFnKind.Acos, true, parseIdent, ofV.tryFromAngle);
    case CalcUnit.Atan:
      return calcParseTrig<V>(input, TrigFnKind.Atan, true, parseIdent, ofV.tryFromAngle);
    case CalcUnit.Atan2:
      return input.parseNestedBlock<Calc<V>>(i => {
        const res = calcParseAtan2<V>(i, parseIdent);
        const v = ofV.tryFromAngle(res);
        if (v !== null) return { kind: CalcKind.Value, value: boxed<V>(v) };
        throw thrownParseErrorParserError(i.newCustomError({ kind: ParserErrorTag.invalid_value }));
      });
    case CalcUnit.Pow:
      return input.parseNestedBlock<Calc<V>>(i => {
        const a = calcParseNumeric<V>(i, parseIdent);
        i.expectComma();
        const b = calcParseNumeric<V>(i, parseIdent);
        return { kind: CalcKind.Number, value: Math.fround(numberPowf(+a, +b)) };
      });
    case CalcUnit.Log:
      return input.parseNestedBlock<Calc<V>>(i => {
        const value = calcParseNumeric<V>(i, parseIdent);
        let result: true | ThrownParseErrorParserError;
        try {
          i.tryParseAParserVoid(p => {
            p.expectComma();
          });
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownParseErrorParserError)) throw e;
          spareParseErrorParserError(e);
          result = e;
        }
        if (!(result instanceof ThrownParseErrorParserError)) {
          const base = calcParseNumeric<V>(i, parseIdent);
          return { kind: CalcKind.Number, value: Math.fround(numberLog(+value, +base)) };
        }
        return { kind: CalcKind.Number, value: Math.fround(numberLn(+value)) };
      });
    case CalcUnit.Sqrt:
      return calcParseNumericFn<V>(input, NumericFnOp.Sqrt, parseIdent);
    case CalcUnit.Exp:
      return calcParseNumericFn<V>(input, NumericFnOp.Exp, parseIdent);
    case CalcUnit.Hypot:
      return input.parseNestedBlock<Calc<V>>(i => {
        const args = pinned(
          i.parseCommaSeparated(i2 =>
            calcParseSum<V, OfV_>(i2, parseIdent, ofV2, (input: Pinned<Parser>): Calc<V> =>
              calcParse<V, OfV_, OfV, U>(input, ofV2, ofV, ofV3),
            ),
          ),
        );
        const v = calcParseHypot<V>(args.all(), ofV3.tryOp, ofV2.tryMap);
        if (v !== null) return v;
        return { kind: CalcKind.Function, value: boxed<MathFunction<V>>({ kind: MathFunctionKind.Hypot, value: args }) };
      });
    case CalcUnit.Abs:
      return input.parseNestedBlock<Calc<V>>(i => {
        const v = calcParseSum<V, OfV_>(i, parseIdent, ofV2, (input: Pinned<Parser>): Calc<V> =>
          calcParse<V, OfV_, OfV, U>(input, ofV2, ofV, ofV3),
        );
        return (
          calcApplyMap<V>(v, absf, ofV2.tryMap) ?? {
            kind: CalcKind.Function,
            value: boxed<MathFunction<V>>({ kind: MathFunctionKind.Abs, value: v }),
          }
        );
      });
    default:
      return input.parseNestedBlock<Calc<V>>(i => {
        const v = calcParseSum<V, OfV_>(i, parseIdent, ofV2, (input: Pinned<Parser>): Calc<V> =>
          calcParse<V, OfV_, OfV, U>(input, ofV2, ofV, ofV3),
        );
        if (v.kind === CalcKind.Number) return { kind: CalcKind.Number, value: stdMathSign(v.value) };
        if (v.kind === CalcKind.Value) {
          // First map so we ignore percentages, which must be resolved to their
          // computed value in order to determine the sign.
          const newV = ofV.tryMap(v.value.value, stdMathSign);
          if (newV !== null) {
            // sign() alwasy resolves to a number.
            const sign = ofV.trySign(newV);
            if (sign === null) unreachable();
            return { kind: CalcKind.Number, value: sign };
          }
        }
        return { kind: CalcKind.Function, value: boxed<MathFunction<V>>({ kind: MathFunctionKind.Sign, value: v }) };
      });
  }
}

function calcParseWith_DimensionPercentageAngle(
  input: Pinned<Parser>,
  parseIdent: (a: Bytes) => Calc<DimensionPercentage<Angle>> | null,
): Calc<DimensionPercentage<Angle>> {
  const location = input.currentSourceLocation();
  const f = input.expectFunction();
  const unit = calcUnitGetAnyCase(f);
  if (unit === null) throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: f }));
  switch (unit) {
    case CalcUnit.Calc: {
      const calc = input.parseNestedBlock<Calc<DimensionPercentage<Angle>>>(i => calcParseSum_DimensionPercentageAngle(i, parseIdent));
      if (calc.kind === CalcKind.Value || calc.kind === CalcKind.Number) return calc;
      return {
        kind: CalcKind.Function,
        value: boxed<MathFunction<DimensionPercentage<Angle>>>({ kind: MathFunctionKind.Calc, value: calc }),
      };
    }
    case CalcUnit.Min: {
      const reduced = pinned(
        input.parseNestedBlock_2((i: Pinned<Parser>): Pinned<Vec<Calc<DimensionPercentage<Angle>>>> =>
          i.parseCommaSeparated(i2 => calcParseSum_DimensionPercentageAngle(i2, parseIdent)),
        ),
      );
      // PERF(alloc): i don't like this additional allocation
      // can we use stack fallback here if the common case is that there will be 1 argument?
      calcReduceArgs<DimensionPercentage<Angle>>(reduced, -1, dimensionPercentagePartialCmp2);
      if (reduced.length === 1) return calcSingleArgument<DimensionPercentage<Angle>>(reduced.swapRemove(0));
      return {
        kind: CalcKind.Function,
        value: boxed<MathFunction<DimensionPercentage<Angle>>>({ kind: MathFunctionKind.Min, value: reduced }),
      };
    }
    case CalcUnit.Max: {
      const reduced = pinned(
        input.parseNestedBlock_2((i: Pinned<Parser>): Pinned<Vec<Calc<DimensionPercentage<Angle>>>> =>
          i.parseCommaSeparated(i2 => calcParseSum_DimensionPercentageAngle(i2, parseIdent)),
        ),
      );
      // PERF: i don't like this additional allocation
      calcReduceArgs<DimensionPercentage<Angle>>(reduced, 1, dimensionPercentagePartialCmp2);
      if (reduced.length === 1) return calcSingleArgument<DimensionPercentage<Angle>>(reduced.remove(0));
      return {
        kind: CalcKind.Function,
        value: boxed<MathFunction<DimensionPercentage<Angle>>>({ kind: MathFunctionKind.Max, value: reduced }),
      };
    }
    case CalcUnit.Clamp: {
      const calc = input.parseNestedBlock<
        [Calc<DimensionPercentage<Angle>>, Calc<DimensionPercentage<Angle>>, Calc<DimensionPercentage<Angle>>]
      >(i => {
        const min = calcParseSum_DimensionPercentageAngle(i, parseIdent);
        i.expectComma();
        const center = calcParseSum_DimensionPercentageAngle(i, parseIdent);
        i.expectComma();
        const max = calcParseSum_DimensionPercentageAngle(i, parseIdent);
        return [min, center, max];
      });
      const min = calc[0];
      let center = calc[1];
      const max = calc[2];
      // The minimum wins over a smaller maximum, so the maximum is applied first.
      const centerVsMax = calcPartialCmpArgs<DimensionPercentage<Angle>>(center, max, dimensionPercentagePartialCmp2);
      if (centerVsMax === null) {
        return {
          kind: CalcKind.Function,
          value: boxed<MathFunction<DimensionPercentage<Angle>>>({ kind: MathFunctionKind.Clamp, min, center, max }),
        };
      }
      if (centerVsMax === 1) center = max;
      const cmpArgs = calcPartialCmpArgs<DimensionPercentage<Angle>>(center, min, dimensionPercentagePartialCmp2);
      return cmpArgs === null
        ? {
            kind: CalcKind.Function,
            value: boxed<MathFunction<DimensionPercentage<Angle>>>({
              kind: MathFunctionKind.Max,
              value: arr2<Calc<DimensionPercentage<Angle>>>(min, center),
            }),
          }
        : cmpArgs !== null && cmpArgs < 0
          ? min
          : center;
    }
    case CalcUnit.Round:
      return input.parseNestedBlock<Calc<DimensionPercentage<Angle>>>(i => {
        const result = caught(
          () => i.tryParse<RoundingStrategy>(roundingStrategyParse),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        let strategy: RoundingStrategy;
        if (!(result instanceof ThrownParseErrorParserError)) {
          i.expectComma();
          strategy = result;
        } else {
          strategy = RoundingStrategy.Nearest;
        }
        return calcParseMathFn_DimensionPercentageAngleRoundingStrategy(
          i,
          strategy,
          round,
          (
            s: RoundingStrategy,
            a: Calc<DimensionPercentage<Angle>>,
            b: Calc<DimensionPercentage<Angle>>,
          ): MathFunction<DimensionPercentage<Angle>> => ({ kind: MathFunctionKind.Round, strategy: s, value: a, interval: b }),
          parseIdent,
        );
      });
    case CalcUnit.Rem:
      // Not `a % b`: the f32 operands are rounded, so `rem(25%, 5%)` would be 5%.
      // Floored modulo (result takes the sign of the divisor):
      // `((a % b) + b) % b` over Rust's truncated `%` gets the
      // sign right for NaN/inf and ordinary finite inputs.
      // Note: this double-wrap formula applies a different rounding
      // sequence than the explicit `a - b * floor(a / b)`, so results
      // can differ by ~|b| near exact multiples of the divisor
      // (e.g. f32 `mod(-3e-8, 1)` -> 0.99999994 vs 0.0).
      return input.parseNestedBlock<Calc<DimensionPercentage<Angle>>>(i =>
        calcParseMathFn_DimensionPercentageAngleUnit(
          i,
          true,
          (given, a, b) => Math.fround(+a - +Math.fround(+b * +Math.fround(Math.trunc(+Math.fround(+a / +b))))),
          (
            given: true,
            a: Calc<DimensionPercentage<Angle>>,
            b: Calc<DimensionPercentage<Angle>>,
          ): MathFunction<DimensionPercentage<Angle>> => ({ kind: MathFunctionKind.Rem, dividend: a, divisor: b }),
          parseIdent,
        ),
      );
    case CalcUnit.Mod:
      return input.parseNestedBlock<Calc<DimensionPercentage<Angle>>>(i =>
        calcParseMathFn_DimensionPercentageAngleUnit(
          i,
          true,
          (given, a, b) => Math.fround(+Math.fround(+Math.fround(+a % +b) + +b) % +b),
          (
            given: true,
            a: Calc<DimensionPercentage<Angle>>,
            b: Calc<DimensionPercentage<Angle>>,
          ): MathFunction<DimensionPercentage<Angle>> => ({ kind: MathFunctionKind.Mod, dividend: a, divisor: b }),
          parseIdent,
        ),
      );
    case CalcUnit.Sin:
      return calcParseTrig<DimensionPercentage<Angle>>(input, TrigFnKind.Sin, false, parseIdent, dimensionPercentageTryFromAngle2);
    case CalcUnit.Cos:
      return calcParseTrig<DimensionPercentage<Angle>>(input, TrigFnKind.Cos, false, parseIdent, dimensionPercentageTryFromAngle2);
    case CalcUnit.Tan:
      return calcParseTrig<DimensionPercentage<Angle>>(input, TrigFnKind.Tan, false, parseIdent, dimensionPercentageTryFromAngle2);
    case CalcUnit.Asin:
      return calcParseTrig<DimensionPercentage<Angle>>(input, TrigFnKind.Asin, true, parseIdent, dimensionPercentageTryFromAngle2);
    case CalcUnit.Acos:
      return calcParseTrig<DimensionPercentage<Angle>>(input, TrigFnKind.Acos, true, parseIdent, dimensionPercentageTryFromAngle2);
    case CalcUnit.Atan:
      return calcParseTrig<DimensionPercentage<Angle>>(input, TrigFnKind.Atan, true, parseIdent, dimensionPercentageTryFromAngle2);
    case CalcUnit.Atan2:
      return input.parseNestedBlock<Calc<DimensionPercentage<Angle>>>(i => {
        const res = calcParseAtan2<DimensionPercentage<Angle>>(i, parseIdent);
        const v = dimensionPercentageTryFromAngle2(res);
        if (v !== null) return { kind: CalcKind.Value, value: boxed<DimensionPercentage<Angle>>(v) };
        throw thrownParseErrorParserError(i.newCustomError({ kind: ParserErrorTag.invalid_value }));
      });
    case CalcUnit.Pow:
      return input.parseNestedBlock<Calc<DimensionPercentage<Angle>>>(i => {
        const a = calcParseNumeric<DimensionPercentage<Angle>>(i, parseIdent);
        i.expectComma();
        const b = calcParseNumeric<DimensionPercentage<Angle>>(i, parseIdent);
        return { kind: CalcKind.Number, value: Math.fround(numberPowf(+a, +b)) };
      });
    case CalcUnit.Log:
      return input.parseNestedBlock<Calc<DimensionPercentage<Angle>>>(i => {
        const value = calcParseNumeric<DimensionPercentage<Angle>>(i, parseIdent);
        let result: true | ThrownParseErrorParserError;
        try {
          i.tryParseAParserVoid(p => {
            p.expectComma();
          });
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownParseErrorParserError)) throw e;
          spareParseErrorParserError(e);
          result = e;
        }
        if (!(result instanceof ThrownParseErrorParserError)) {
          const base = calcParseNumeric<DimensionPercentage<Angle>>(i, parseIdent);
          return { kind: CalcKind.Number, value: Math.fround(numberLog(+value, +base)) };
        }
        return { kind: CalcKind.Number, value: Math.fround(numberLn(+value)) };
      });
    case CalcUnit.Sqrt:
      return calcParseNumericFn<DimensionPercentage<Angle>>(input, NumericFnOp.Sqrt, parseIdent);
    case CalcUnit.Exp:
      return calcParseNumericFn<DimensionPercentage<Angle>>(input, NumericFnOp.Exp, parseIdent);
    case CalcUnit.Hypot:
      return input.parseNestedBlock<Calc<DimensionPercentage<Angle>>>(i => {
        const args = pinned(i.parseCommaSeparated(i2 => calcParseSum_DimensionPercentageAngle(i2, parseIdent)));
        const v = calcParseHypot<DimensionPercentage<Angle>>(
          args.all(),
          cssValuesCalcDimensionPercentageTryOpTryOp148281_UnitFn,
          cssValuesCalcDimensionPercentageTryMapTryMapTryMap148280_Fn,
        );
        if (v !== null) return v;
        return {
          kind: CalcKind.Function,
          value: boxed<MathFunction<DimensionPercentage<Angle>>>({ kind: MathFunctionKind.Hypot, value: args }),
        };
      });
    case CalcUnit.Abs:
      return input.parseNestedBlock<Calc<DimensionPercentage<Angle>>>(i => {
        const v = calcParseSum_DimensionPercentageAngle(i, parseIdent);
        const vv = calcApplyMap<DimensionPercentage<Angle>>(v, absf, cssValuesCalcDimensionPercentageTryMapTryMapTryMap148280_Fn);
        return (
          vv ?? {
            kind: CalcKind.Function,
            value: boxed<MathFunction<DimensionPercentage<Angle>>>({ kind: MathFunctionKind.Abs, value: v }),
          }
        );
      });
    default:
      return input.parseNestedBlock<Calc<DimensionPercentage<Angle>>>(i => {
        const v = calcParseSum_DimensionPercentageAngle(i, parseIdent);
        if (v.kind === CalcKind.Number) return { kind: CalcKind.Number, value: stdMathSign(v.value) };
        if (v.kind === CalcKind.Value) {
          // First map so we ignore percentages, which must be resolved to their
          // computed value in order to determine the sign.
          const newV = cssValuesCalcDimensionPercentageTryMapTryMapTryMap148280_Fn(v.value.value, stdMathSign);
          if (newV !== null) {
            // sign() alwasy resolves to a number.
            const sign = dimensionPercentageTrySign2(newV);
            if (sign === null) unreachable();
            return { kind: CalcKind.Number, value: sign };
          }
        }
        return {
          kind: CalcKind.Function,
          value: boxed<MathFunction<DimensionPercentage<Angle>>>({ kind: MathFunctionKind.Sign, value: v }),
        };
      });
  }
}

function calcParseWith_DimensionPercentageLengthValue(
  input: Pinned<Parser>,
  parseIdent: (a: Bytes) => Calc<DimensionPercentage<LengthValue>> | null,
): Calc<DimensionPercentage<LengthValue>> {
  const location = input.currentSourceLocation();
  const f = input.expectFunction();
  const unit = calcUnitGetAnyCase(f);
  if (unit === null) throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: f }));
  switch (unit) {
    case CalcUnit.Calc: {
      const calc = input.parseNestedBlock<Calc<DimensionPercentage<LengthValue>>>(i =>
        calcParseSum_DimensionPercentageLengthValue(i, parseIdent),
      );
      if (calc.kind === CalcKind.Value || calc.kind === CalcKind.Number) return calc;
      return {
        kind: CalcKind.Function,
        value: boxed<MathFunction<DimensionPercentage<LengthValue>>>({ kind: MathFunctionKind.Calc, value: calc }),
      };
    }
    case CalcUnit.Min: {
      const reduced = pinned(
        input.parseNestedBlock_2((i: Pinned<Parser>): Pinned<Vec<Calc<DimensionPercentage<LengthValue>>>> =>
          i.parseCommaSeparated(i2 => calcParseSum_DimensionPercentageLengthValue(i2, parseIdent)),
        ),
      );
      // PERF(alloc): i don't like this additional allocation
      // can we use stack fallback here if the common case is that there will be 1 argument?
      calcReduceArgs<DimensionPercentage<LengthValue>>(reduced, -1, cssValuesCalcDimensionPercentagePartialCmp);
      if (reduced.length === 1) return calcSingleArgument<DimensionPercentage<LengthValue>>(reduced.swapRemove(0));
      return {
        kind: CalcKind.Function,
        value: boxed<MathFunction<DimensionPercentage<LengthValue>>>({ kind: MathFunctionKind.Min, value: reduced }),
      };
    }
    case CalcUnit.Max: {
      const reduced = pinned(
        input.parseNestedBlock_2((i: Pinned<Parser>): Pinned<Vec<Calc<DimensionPercentage<LengthValue>>>> =>
          i.parseCommaSeparated(i2 => calcParseSum_DimensionPercentageLengthValue(i2, parseIdent)),
        ),
      );
      // PERF: i don't like this additional allocation
      calcReduceArgs<DimensionPercentage<LengthValue>>(reduced, 1, cssValuesCalcDimensionPercentagePartialCmp);
      if (reduced.length === 1) return calcSingleArgument<DimensionPercentage<LengthValue>>(reduced.remove(0));
      return {
        kind: CalcKind.Function,
        value: boxed<MathFunction<DimensionPercentage<LengthValue>>>({ kind: MathFunctionKind.Max, value: reduced }),
      };
    }
    case CalcUnit.Clamp: {
      const calc = input.parseNestedBlock<
        [Calc<DimensionPercentage<LengthValue>>, Calc<DimensionPercentage<LengthValue>>, Calc<DimensionPercentage<LengthValue>>]
      >(
        (
          i: Pinned<Parser>,
        ): [Calc<DimensionPercentage<LengthValue>>, Calc<DimensionPercentage<LengthValue>>, Calc<DimensionPercentage<LengthValue>>] => {
          const min = calcParseSum_DimensionPercentageLengthValue(i, parseIdent);
          i.expectComma();
          const center = calcParseSum_DimensionPercentageLengthValue(i, parseIdent);
          i.expectComma();
          const max = calcParseSum_DimensionPercentageLengthValue(i, parseIdent);
          return [min, center, max];
        },
      );
      const min = calc[0];
      let center = calc[1];
      const max = calc[2];
      // The minimum wins over a smaller maximum, so the maximum is applied first.
      const centerVsMax = calcPartialCmpArgs<DimensionPercentage<LengthValue>>(center, max, cssValuesCalcDimensionPercentagePartialCmp);
      if (centerVsMax === null) {
        return {
          kind: CalcKind.Function,
          value: boxed<MathFunction<DimensionPercentage<LengthValue>>>({ kind: MathFunctionKind.Clamp, min, center, max }),
        };
      }
      if (centerVsMax === 1) center = max;
      const cmpArgs = calcPartialCmpArgs<DimensionPercentage<LengthValue>>(center, min, cssValuesCalcDimensionPercentagePartialCmp);
      return cmpArgs === null
        ? {
            kind: CalcKind.Function,
            value: boxed<MathFunction<DimensionPercentage<LengthValue>>>({
              kind: MathFunctionKind.Max,
              value: arr2<Calc<DimensionPercentage<LengthValue>>>(min, center),
            }),
          }
        : cmpArgs !== null && cmpArgs < 0
          ? min
          : center;
    }
    case CalcUnit.Round:
      return input.parseNestedBlock<Calc<DimensionPercentage<LengthValue>>>(i => {
        const result = caught(
          () => i.tryParse<RoundingStrategy>(roundingStrategyParse),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        let strategy: RoundingStrategy;
        if (!(result instanceof ThrownParseErrorParserError)) {
          i.expectComma();
          strategy = result;
        } else {
          strategy = RoundingStrategy.Nearest;
        }
        // Not `a % b`: the f32 operands are rounded, so `rem(25%, 5%)` would be 5%.
        // Floored modulo (result takes the sign of the divisor):
        // `((a % b) + b) % b` over Rust's truncated `%` gets the
        // sign right for NaN/inf and ordinary finite inputs.
        // Note: this double-wrap formula applies a different rounding
        // sequence than the explicit `a - b * floor(a / b)`, so results
        // can differ by ~|b| near exact multiples of the divisor
        // (e.g. f32 `mod(-3e-8, 1)` -> 0.99999994 vs 0.0).
        return calcParseMathFn_DimensionPercentageLengthValueRoundingStrategy(
          i,
          strategy,
          round,
          (
            s: RoundingStrategy,
            a: Calc<DimensionPercentage<LengthValue>>,
            b: Calc<DimensionPercentage<LengthValue>>,
          ): MathFunction<DimensionPercentage<LengthValue>> => ({ kind: MathFunctionKind.Round, strategy: s, value: a, interval: b }),
          parseIdent,
        );
      });
    case CalcUnit.Rem:
      return input.parseNestedBlock<Calc<DimensionPercentage<LengthValue>>>(i =>
        calcParseMathFn_DimensionPercentageLengthValueUnit(
          i,
          true,
          (given, a, b) => Math.fround(+a - +Math.fround(+b * +Math.fround(Math.trunc(+Math.fround(+a / +b))))),
          (
            given: true,
            a: Calc<DimensionPercentage<LengthValue>>,
            b: Calc<DimensionPercentage<LengthValue>>,
          ): MathFunction<DimensionPercentage<LengthValue>> => ({ kind: MathFunctionKind.Rem, dividend: a, divisor: b }),
          parseIdent,
        ),
      );
    case CalcUnit.Mod:
      return input.parseNestedBlock<Calc<DimensionPercentage<LengthValue>>>(i =>
        calcParseMathFn_DimensionPercentageLengthValueUnit(
          i,
          true,
          (given, a, b) => Math.fround(+Math.fround(+Math.fround(+a % +b) + +b) % +b),
          (
            given: true,
            a: Calc<DimensionPercentage<LengthValue>>,
            b: Calc<DimensionPercentage<LengthValue>>,
          ): MathFunction<DimensionPercentage<LengthValue>> => ({ kind: MathFunctionKind.Mod, dividend: a, divisor: b }),
          parseIdent,
        ),
      );
    case CalcUnit.Sin:
      return calcParseTrig<DimensionPercentage<LengthValue>>(
        input,
        TrigFnKind.Sin,
        false,
        parseIdent,
        cssValuesCalcDimensionPercentageTryFromAngle,
      );
    case CalcUnit.Cos:
      return calcParseTrig<DimensionPercentage<LengthValue>>(
        input,
        TrigFnKind.Cos,
        false,
        parseIdent,
        cssValuesCalcDimensionPercentageTryFromAngle,
      );
    case CalcUnit.Tan:
      return calcParseTrig<DimensionPercentage<LengthValue>>(
        input,
        TrigFnKind.Tan,
        false,
        parseIdent,
        cssValuesCalcDimensionPercentageTryFromAngle,
      );
    case CalcUnit.Asin:
      return calcParseTrig<DimensionPercentage<LengthValue>>(
        input,
        TrigFnKind.Asin,
        true,
        parseIdent,
        cssValuesCalcDimensionPercentageTryFromAngle,
      );
    case CalcUnit.Acos:
      return calcParseTrig<DimensionPercentage<LengthValue>>(
        input,
        TrigFnKind.Acos,
        true,
        parseIdent,
        cssValuesCalcDimensionPercentageTryFromAngle,
      );
    case CalcUnit.Atan:
      return calcParseTrig<DimensionPercentage<LengthValue>>(
        input,
        TrigFnKind.Atan,
        true,
        parseIdent,
        cssValuesCalcDimensionPercentageTryFromAngle,
      );
    case CalcUnit.Atan2:
      return input.parseNestedBlock<Calc<DimensionPercentage<LengthValue>>>(i => {
        const res = calcParseAtan2<DimensionPercentage<LengthValue>>(i, parseIdent);
        const v = cssValuesCalcDimensionPercentageTryFromAngle(res);
        if (v !== null) return { kind: CalcKind.Value, value: boxed<DimensionPercentage<LengthValue>>(v) };
        throw thrownParseErrorParserError(i.newCustomError({ kind: ParserErrorTag.invalid_value }));
      });
    case CalcUnit.Pow:
      return input.parseNestedBlock<Calc<DimensionPercentage<LengthValue>>>(i => {
        const a = calcParseNumeric<DimensionPercentage<LengthValue>>(i, parseIdent);
        i.expectComma();
        const b = calcParseNumeric<DimensionPercentage<LengthValue>>(i, parseIdent);
        return { kind: CalcKind.Number, value: Math.fround(numberPowf(+a, +b)) };
      });
    case CalcUnit.Log:
      return input.parseNestedBlock<Calc<DimensionPercentage<LengthValue>>>(i => {
        const value = calcParseNumeric<DimensionPercentage<LengthValue>>(i, parseIdent);
        let result: true | ThrownParseErrorParserError;
        try {
          i.tryParseAParserVoid(p => {
            p.expectComma();
          });
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownParseErrorParserError)) throw e;
          spareParseErrorParserError(e);
          result = e;
        }
        if (!(result instanceof ThrownParseErrorParserError)) {
          const base = calcParseNumeric<DimensionPercentage<LengthValue>>(i, parseIdent);
          return { kind: CalcKind.Number, value: Math.fround(numberLog(+value, +base)) };
        }
        return { kind: CalcKind.Number, value: Math.fround(numberLn(+value)) };
      });
    case CalcUnit.Sqrt:
      return calcParseNumericFn<DimensionPercentage<LengthValue>>(input, NumericFnOp.Sqrt, parseIdent);
    case CalcUnit.Exp:
      return calcParseNumericFn<DimensionPercentage<LengthValue>>(input, NumericFnOp.Exp, parseIdent);
    case CalcUnit.Hypot:
      return input.parseNestedBlock<Calc<DimensionPercentage<LengthValue>>>(i => {
        const args = pinned(i.parseCommaSeparated(i2 => calcParseSum_DimensionPercentageLengthValue(i2, parseIdent)));
        const v = calcParseHypot<DimensionPercentage<LengthValue>>(
          args.all(),
          cssValuesCalcDimensionPercentageTryOpTryOp148270_UnitFn,
          cssValuesCalcDimensionPercentageTryMapTryMapTryMap148269_Fn,
        );
        if (v !== null) return v;
        return {
          kind: CalcKind.Function,
          value: boxed<MathFunction<DimensionPercentage<LengthValue>>>({ kind: MathFunctionKind.Hypot, value: args }),
        };
      });
    case CalcUnit.Abs:
      return input.parseNestedBlock<Calc<DimensionPercentage<LengthValue>>>(i => {
        const v = calcParseSum_DimensionPercentageLengthValue(i, parseIdent);
        const vv = calcApplyMap<DimensionPercentage<LengthValue>>(v, absf, cssValuesCalcDimensionPercentageTryMapTryMapTryMap148269_Fn);
        return (
          vv ?? {
            kind: CalcKind.Function,
            value: boxed<MathFunction<DimensionPercentage<LengthValue>>>({ kind: MathFunctionKind.Abs, value: v }),
          }
        );
      });
    default:
      return input.parseNestedBlock<Calc<DimensionPercentage<LengthValue>>>(i => {
        const v = calcParseSum_DimensionPercentageLengthValue(i, parseIdent);
        if (v.kind === CalcKind.Number) return { kind: CalcKind.Number, value: stdMathSign(v.value) };
        if (v.kind === CalcKind.Value) {
          // First map so we ignore percentages, which must be resolved to their
          // computed value in order to determine the sign.
          const newV = cssValuesCalcDimensionPercentageTryMapTryMapTryMap148269_Fn(v.value.value, stdMathSign);
          if (newV !== null) {
            // sign() alwasy resolves to a number.
            const sign = cssValuesCalcDimensionPercentageTrySign(newV);
            if (sign === null) unreachable();
            return { kind: CalcKind.Number, value: sign };
          }
        }
        return {
          kind: CalcKind.Function,
          value: boxed<MathFunction<DimensionPercentage<LengthValue>>>({ kind: MathFunctionKind.Sign, value: v }),
        };
      });
  }
}

export function calcParseWith_Percentage(input: Pinned<Parser>, parseIdent: (a: Bytes) => Calc<Percentage> | null): Calc<Percentage> {
  const location = input.currentSourceLocation();
  const f = input.expectFunction();
  const unit = calcUnitGetAnyCase(f);
  if (unit === null) throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: f }));
  switch (unit) {
    case CalcUnit.Calc: {
      const calc = input.parseNestedBlock<Calc<Percentage>>(i => calcParseSum_Percentage(i, parseIdent));
      if (calc.kind === CalcKind.Value || calc.kind === CalcKind.Number) return calc;
      return { kind: CalcKind.Function, value: boxed<MathFunction<Percentage>>({ kind: MathFunctionKind.Calc, value: calc }) };
    }
    case CalcUnit.Min: {
      const reduced = pinned(
        input.parseNestedBlock_2((i: Pinned<Parser>): Pinned<Vec<Calc<Percentage>>> =>
          i.parseCommaSeparated(i2 => calcParseSum_Percentage(i2, parseIdent)),
        ),
      );
      // PERF(alloc): i don't like this additional allocation
      // can we use stack fallback here if the common case is that there will be 1 argument?
      calcReduceArgs<Percentage>(reduced, -1, percentagePartialCmp);
      if (reduced.length === 1) return calcSingleArgument<Percentage>(reduced.swapRemove(0));
      return { kind: CalcKind.Function, value: boxed<MathFunction<Percentage>>({ kind: MathFunctionKind.Min, value: reduced }) };
    }
    case CalcUnit.Max: {
      const reduced = pinned(
        input.parseNestedBlock_2((i: Pinned<Parser>): Pinned<Vec<Calc<Percentage>>> =>
          i.parseCommaSeparated(i2 => calcParseSum_Percentage(i2, parseIdent)),
        ),
      );
      // PERF: i don't like this additional allocation
      calcReduceArgs<Percentage>(reduced, 1, percentagePartialCmp);
      if (reduced.length === 1) return calcSingleArgument<Percentage>(reduced.remove(0));
      return { kind: CalcKind.Function, value: boxed<MathFunction<Percentage>>({ kind: MathFunctionKind.Max, value: reduced }) };
    }
    case CalcUnit.Clamp: {
      const calc = input.parseNestedBlock<[Calc<Percentage>, Calc<Percentage>, Calc<Percentage>]>(i => {
        const min = calcParseSum_Percentage(i, parseIdent);
        i.expectComma();
        const center = calcParseSum_Percentage(i, parseIdent);
        i.expectComma();
        const max = calcParseSum_Percentage(i, parseIdent);
        return [min, center, max];
      });
      const min = calc[0];
      let center = calc[1];
      const max = calc[2];
      // The minimum wins over a smaller maximum, so the maximum is applied first.
      const centerVsMax = calcPartialCmpArgs<Percentage>(center, max, percentagePartialCmp);
      if (centerVsMax === null) {
        return { kind: CalcKind.Function, value: boxed<MathFunction<Percentage>>({ kind: MathFunctionKind.Clamp, min, center, max }) };
      }
      if (centerVsMax === 1) center = max;
      const cmpArgs = calcPartialCmpArgs<Percentage>(center, min, percentagePartialCmp);
      return cmpArgs === null
        ? {
            kind: CalcKind.Function,
            value: boxed<MathFunction<Percentage>>({ kind: MathFunctionKind.Max, value: arr2<Calc<Percentage>>(min, center) }),
          }
        : cmpArgs !== null && cmpArgs < 0
          ? min
          : center;
    }
    case CalcUnit.Round:
      return input.parseNestedBlock<Calc<Percentage>>(i => {
        const result = caught(
          () => i.tryParse<RoundingStrategy>(roundingStrategyParse),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        let strategy: RoundingStrategy;
        if (!(result instanceof ThrownParseErrorParserError)) {
          i.expectComma();
          strategy = result;
        } else {
          strategy = RoundingStrategy.Nearest;
        }
        return calcParseMathFn_PercentageRoundingStrategy(
          i,
          strategy,
          round,
          (s, a, b) => ({
            kind: MathFunctionKind.Round,
            strategy: s,
            value: a,
            interval: b,
          }),
          parseIdent,
        );
      });
    case CalcUnit.Rem:
      // Not `a % b`: the f32 operands are rounded, so `rem(25%, 5%)` would be 5%.
      // Floored modulo (result takes the sign of the divisor):
      // `((a % b) + b) % b` over Rust's truncated `%` gets the
      // sign right for NaN/inf and ordinary finite inputs.
      // Note: this double-wrap formula applies a different rounding
      // sequence than the explicit `a - b * floor(a / b)`, so results
      // can differ by ~|b| near exact multiples of the divisor
      // (e.g. f32 `mod(-3e-8, 1)` -> 0.99999994 vs 0.0).
      return input.parseNestedBlock<Calc<Percentage>>(i =>
        calcParseMathFn_PercentageUnit(
          i,
          true,
          (given, a, b) => Math.fround(+a - +Math.fround(+b * +Math.fround(Math.trunc(+Math.fround(+a / +b))))),
          (given, a, b) => ({
            kind: MathFunctionKind.Rem,
            dividend: a,
            divisor: b,
          }),
          parseIdent,
        ),
      );
    case CalcUnit.Mod:
      return input.parseNestedBlock<Calc<Percentage>>(i =>
        calcParseMathFn_PercentageUnit(
          i,
          true,
          (given, a, b) => Math.fround(+Math.fround(+Math.fround(+a % +b) + +b) % +b),
          (given, a, b) => ({
            kind: MathFunctionKind.Mod,
            dividend: a,
            divisor: b,
          }),
          parseIdent,
        ),
      );
    case CalcUnit.Sin:
      return calcParseTrig<Percentage>(input, TrigFnKind.Sin, false, parseIdent, percentageTryFromAngle);
    case CalcUnit.Cos:
      return calcParseTrig<Percentage>(input, TrigFnKind.Cos, false, parseIdent, percentageTryFromAngle);
    case CalcUnit.Tan:
      return calcParseTrig<Percentage>(input, TrigFnKind.Tan, false, parseIdent, percentageTryFromAngle);
    case CalcUnit.Asin:
      return calcParseTrig<Percentage>(input, TrigFnKind.Asin, true, parseIdent, percentageTryFromAngle);
    case CalcUnit.Acos:
      return calcParseTrig<Percentage>(input, TrigFnKind.Acos, true, parseIdent, percentageTryFromAngle);
    case CalcUnit.Atan:
      return calcParseTrig<Percentage>(input, TrigFnKind.Atan, true, parseIdent, percentageTryFromAngle);
    case CalcUnit.Atan2:
      return input.parseNestedBlock<Calc<Percentage>>(i => {
        const res = calcParseAtan2<Percentage>(i, parseIdent);
        const v = percentageTryFromAngle(res);
        if (v !== null) return { kind: CalcKind.Value, value: boxed<f32>(v) };
        throw thrownParseErrorParserError(i.newCustomError({ kind: ParserErrorTag.invalid_value }));
      });
    case CalcUnit.Pow:
      return input.parseNestedBlock<Calc<Percentage>>(i => {
        const a = calcParseNumeric<Percentage>(i, parseIdent);
        i.expectComma();
        const b = calcParseNumeric<Percentage>(i, parseIdent);
        return { kind: CalcKind.Number, value: Math.fround(numberPowf(+a, +b)) };
      });
    case CalcUnit.Log:
      return input.parseNestedBlock<Calc<Percentage>>(i => {
        const value = calcParseNumeric<Percentage>(i, parseIdent);
        let result: true | ThrownParseErrorParserError;
        try {
          i.tryParseAParserVoid(p => {
            p.expectComma();
          });
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownParseErrorParserError)) throw e;
          spareParseErrorParserError(e);
          result = e;
        }
        if (!(result instanceof ThrownParseErrorParserError)) {
          const base = calcParseNumeric<Percentage>(i, parseIdent);
          return { kind: CalcKind.Number, value: Math.fround(numberLog(+value, +base)) };
        }
        return { kind: CalcKind.Number, value: Math.fround(numberLn(+value)) };
      });
    case CalcUnit.Sqrt:
      return calcParseNumericFn<Percentage>(input, NumericFnOp.Sqrt, parseIdent);
    case CalcUnit.Exp:
      return calcParseNumericFn<Percentage>(input, NumericFnOp.Exp, parseIdent);
    case CalcUnit.Hypot:
      return input.parseNestedBlock<Calc<Percentage>>(i => {
        const args = pinned(i.parseCommaSeparated(i2 => calcParseSum_Percentage(i2, parseIdent)));
        const v = calcParseHypot<Percentage>(args.all(), percentageTryOp, percentageTryMap);
        if (v !== null) return v;
        return { kind: CalcKind.Function, value: boxed<MathFunction<Percentage>>({ kind: MathFunctionKind.Hypot, value: args }) };
      });
    case CalcUnit.Abs:
      return input.parseNestedBlock<Calc<Percentage>>(i => {
        const v = calcParseSum_Percentage(i, parseIdent);
        const vv = calcApplyMap<Percentage>(v, absf, percentageTryMap);
        return vv ?? { kind: CalcKind.Function, value: boxed<MathFunction<Percentage>>({ kind: MathFunctionKind.Abs, value: v }) };
      });
    default:
      return input.parseNestedBlock<Calc<Percentage>>(i => {
        const v = calcParseSum_Percentage(i, parseIdent);
        if (v.kind === CalcKind.Number) return { kind: CalcKind.Number, value: stdMathSign(v.value) };
        if (v.kind === CalcKind.Value) {
          // First map so we ignore percentages, which must be resolved to their
          // computed value in order to determine the sign.
          const newV = percentageTryMap(v.value.value, stdMathSign);
          if (newV !== null) {
            // sign() alwasy resolves to a number.
            const sign = percentageTrySign(newV);
            if (sign === null) unreachable();
            return { kind: CalcKind.Number, value: sign };
          }
        }
        return { kind: CalcKind.Function, value: boxed<MathFunction<Percentage>>({ kind: MathFunctionKind.Sign, value: v }) };
      });
  }
}

/** A sum or a product is only valid inside a math function. */
function calcSingleArgument<V>(arg: Calc<V>): Calc<V> {
  "use inline";
  if (arg.kind === CalcKind.Sum || arg.kind === CalcKind.Product) {
    return { kind: CalcKind.Function, value: boxed<MathFunction<V>>({ kind: MathFunctionKind.Calc, value: arg }) };
  }
  return arg;
}

function calcParseNumericFn<V>(input: Pinned<Parser>, op: NumericFnOp, parseIdent: (a: Bytes) => Calc<V> | null): Calc<V> {
  return input.parseNestedBlock<Calc<V>>(i => {
    const v = calcParseNumeric<V>(i, parseIdent);
    return { kind: CalcKind.Number, value: op === NumericFnOp.Sqrt ? Math.fround(Math.sqrt(+v)) : Math.fround(Math.exp(+v)) };
  });
}

function calcParseMathFn<
  V,
  OfV extends {
    tryOp(angle: V, rhs: V, ctx: RoundingStrategy, f: (a: RoundingStrategy, b: f32, c: f32) => f32): V | null;
    mulF32(angle: V, rhs: f32): V;
    intoCalc(angle: V): Calc<V>;
    addInternal(angle: V, rhs: V): V;
    fromCalc(c: Calc<V>, input: Pinned<Parser>): V;
    parse(input: Pinned<Parser>): V;
    trySign(angle: V): f32 | null;
    tryMap(angle: V, f: (a: f32) => f32): V | null;
  },
>(
  input: Pinned<Parser>,
  ctxForOpAndFallback: RoundingStrategy,
  op: (a: RoundingStrategy, b: f32, c: f32) => f32,
  fallback: (a: RoundingStrategy, b: Calc<V>, c: Calc<V>) => MathFunction<V>,
  parseIdent: (a: Bytes) => Calc<V> | null,
  ofV: OfV,
  calcParse_Angle: (input: Pinned<Parser>) => Calc<V>,
): Calc<V> {
  const a2 = calcParseSum<V, OfV>(input, parseIdent, ofV, calcParse_Angle);
  input.expectComma();
  const b2 = calcParseSum<V, OfV>(input, parseIdent, ofV, calcParse_Angle);
  const calc = calcApplyOp<V>(a2, b2, ctxForOpAndFallback, op, ofV.tryOp);
  const val = calc ?? { kind: CalcKind.Function, value: boxed<MathFunction<V>>(fallback(ctxForOpAndFallback, a2, b2)) };
  return val;
}

function calcParseMathFn2<
  V,
  OfV extends {
    mulF32(angle: V, rhs: f32): V;
    intoCalc(angle: V): Calc<V>;
    addInternal(angle: V, rhs: V): V;
    fromCalc(c: Calc<V>, input: Pinned<Parser>): V;
    parse(input: Pinned<Parser>): V;
    trySign(angle: V): f32 | null;
    tryMap(angle: V, f: (a: f32) => f32): V | null;
    tryOp(angle: V, rhs: V, ctx: RoundingStrategy, f: (a: RoundingStrategy, b: f32, c: f32) => f32): V | null;
  },
  OfV_ extends { tryOp(angle: V, rhs: V, ctx: true, f: (a: true, b: f32, c: f32) => f32): V | null },
>(
  input: Pinned<Parser>,
  ctxForOpAndFallback: true,
  op: (a: true, b: f32, c: f32) => f32,
  fallback: (a: true, b: Calc<V>, c: Calc<V>) => MathFunction<V>,
  parseIdent: (a: Bytes) => Calc<V> | null,
  ofV: OfV,
  ofV2: OfV_,
  calcParse_Angle: (input: Pinned<Parser>) => Calc<V>,
): Calc<V> {
  const a2 = calcParseSum<V, OfV>(input, parseIdent, ofV, calcParse_Angle);
  input.expectComma();
  const b2 = calcParseSum<V, OfV>(input, parseIdent, ofV, calcParse_Angle);
  const val = calcApplyOp2<V>(a2, b2, true, op, ofV2.tryOp) ?? {
    kind: CalcKind.Function,
    value: boxed<MathFunction<V>>(fallback(true, a2, b2)),
  };
  return val;
}

function calcParseMathFn_DimensionPercentageAngleRoundingStrategy(
  input: Pinned<Parser>,
  ctxForOpAndFallback: RoundingStrategy,
  op: (a: RoundingStrategy, b: f32, c: f32) => f32,
  fallback: (
    a: RoundingStrategy,
    b: Calc<DimensionPercentage<Angle>>,
    c: Calc<DimensionPercentage<Angle>>,
  ) => MathFunction<DimensionPercentage<Angle>>,
  parseIdent: (a: Bytes) => Calc<DimensionPercentage<Angle>> | null,
): Calc<DimensionPercentage<Angle>> {
  const a2 = calcParseSum_DimensionPercentageAngle(input, parseIdent);
  input.expectComma();
  const b2 = calcParseSum_DimensionPercentageAngle(input, parseIdent);
  const calc = calcApplyOp(a2, b2, ctxForOpAndFallback, op, cssValuesCalcDimensionPercentageTryOpTryOp148281_RoundingStrategyFn);
  const val = calc ?? {
    kind: CalcKind.Function,
    value: boxed<MathFunction<DimensionPercentage<Angle>>>(fallback(ctxForOpAndFallback, a2, b2)),
  };
  return val;
}

function calcParseMathFn_DimensionPercentageAngleUnit(
  input: Pinned<Parser>,
  ctxForOpAndFallback: true,
  op: (a: true, b: f32, c: f32) => f32,
  fallback: (a: true, b: Calc<DimensionPercentage<Angle>>, c: Calc<DimensionPercentage<Angle>>) => MathFunction<DimensionPercentage<Angle>>,
  parseIdent: (a: Bytes) => Calc<DimensionPercentage<Angle>> | null,
): Calc<DimensionPercentage<Angle>> {
  const a2 = calcParseSum_DimensionPercentageAngle(input, parseIdent);
  input.expectComma();
  const b2 = calcParseSum_DimensionPercentageAngle(input, parseIdent);
  const calc = calcApplyOp2(a2, b2, true, op, cssValuesCalcDimensionPercentageTryOpTryOp148281_UnitFn);
  const val = calc ?? {
    kind: CalcKind.Function,
    value: boxed<MathFunction<DimensionPercentage<Angle>>>(fallback(true, a2, b2)),
  };
  return val;
}

function calcParseMathFn_DimensionPercentageLengthValueRoundingStrategy(
  input: Pinned<Parser>,
  ctxForOpAndFallback: RoundingStrategy,
  op: (a: RoundingStrategy, b: f32, c: f32) => f32,
  fallback: (
    a: RoundingStrategy,
    b: Calc<DimensionPercentage<LengthValue>>,
    c: Calc<DimensionPercentage<LengthValue>>,
  ) => MathFunction<DimensionPercentage<LengthValue>>,
  parseIdent: (a: Bytes) => Calc<DimensionPercentage<LengthValue>> | null,
): Calc<DimensionPercentage<LengthValue>> {
  const a2 = calcParseSum_DimensionPercentageLengthValue(input, parseIdent);
  input.expectComma();
  const b2 = calcParseSum_DimensionPercentageLengthValue(input, parseIdent);
  const calc = calcApplyOp(a2, b2, ctxForOpAndFallback, op, cssValuesCalcDimensionPercentageTryOpTryOp148270_RoundingStrategyFn);
  const val = calc ?? {
    kind: CalcKind.Function,
    value: boxed<MathFunction<DimensionPercentage<LengthValue>>>(fallback(ctxForOpAndFallback, a2, b2)),
  };
  return val;
}

function calcParseMathFn_DimensionPercentageLengthValueUnit(
  input: Pinned<Parser>,
  ctxForOpAndFallback: true,
  op: (a: true, b: f32, c: f32) => f32,
  fallback: (
    a: true,
    b: Calc<DimensionPercentage<LengthValue>>,
    c: Calc<DimensionPercentage<LengthValue>>,
  ) => MathFunction<DimensionPercentage<LengthValue>>,
  parseIdent: (a: Bytes) => Calc<DimensionPercentage<LengthValue>> | null,
): Calc<DimensionPercentage<LengthValue>> {
  const a2 = calcParseSum_DimensionPercentageLengthValue(input, parseIdent);
  input.expectComma();
  const b2 = calcParseSum_DimensionPercentageLengthValue(input, parseIdent);
  const calc = calcApplyOp2(a2, b2, true, op, cssValuesCalcDimensionPercentageTryOpTryOp148270_UnitFn);
  const val = calc ?? {
    kind: CalcKind.Function,
    value: boxed<MathFunction<DimensionPercentage<LengthValue>>>(fallback(true, a2, b2)),
  };
  return val;
}

function calcParseMathFn_PercentageRoundingStrategy(
  input: Pinned<Parser>,
  ctxForOpAndFallback: RoundingStrategy,
  op: (a: RoundingStrategy, b: f32, c: f32) => f32,
  fallback: (a: RoundingStrategy, b: Calc<Percentage>, c: Calc<Percentage>) => MathFunction<Percentage>,
  parseIdent: (a: Bytes) => Calc<Percentage> | null,
): Calc<Percentage> {
  const a2 = calcParseSum_Percentage(input, parseIdent);
  input.expectComma();
  const b2 = calcParseSum_Percentage(input, parseIdent);
  const calc = calcApplyOp(a2, b2, ctxForOpAndFallback, op, percentageTryOp_RoundingStrategyFn);
  const val = calc ?? {
    kind: CalcKind.Function,
    value: boxed<MathFunction<Percentage>>(fallback(ctxForOpAndFallback, a2, b2)),
  };
  return val;
}

function calcParseMathFn_PercentageUnit(
  input: Pinned<Parser>,
  ctxForOpAndFallback: true,
  op: (a: true, b: f32, c: f32) => f32,
  fallback: (a: true, b: Calc<Percentage>, c: Calc<Percentage>) => MathFunction<Percentage>,
  parseIdent: (a: Bytes) => Calc<Percentage> | null,
): Calc<Percentage> {
  const a2 = calcParseSum_Percentage(input, parseIdent);
  input.expectComma();
  const b2 = calcParseSum_Percentage(input, parseIdent);
  const calc = calcApplyOp2(a2, b2, true, op, percentageTryOp);
  const val = calc ?? { kind: CalcKind.Function, value: boxed<MathFunction<Percentage>>(fallback(true, a2, b2)) };
  return val;
}

function calcParseSum<
  V,
  OfV extends {
    mulF32(angle: V, rhs: f32): V;
    intoCalc(angle: V): Calc<V>;
    addInternal(angle: V, rhs: V): V;
    fromCalc(c: Calc<V>, input: Pinned<Parser>): V;
    parse(input: Pinned<Parser>): V;
    trySign(angle: V): f32 | null;
    tryMap(angle: V, f: (a: f32) => f32): V | null;
    tryOp(angle: V, rhs: V, ctx: RoundingStrategy, f: (a: RoundingStrategy, b: f32, c: f32) => f32): V | null;
  },
>(input: Pinned<Parser>, parseIdent: (a: Bytes) => Calc<V> | null, ofV: OfV, calcParse_Angle: (input: Pinned<Parser>) => Calc<V>): Calc<V> {
  "use noinline";
  let cur = calcParseProduct<V, OfV>(input, parseIdent, ofV, calcParse_Angle);
  for (;;) {
    const start = input.state();
    const result = caught(() => input.nextIncludingWhitespace(), ThrownParseErrorParserError, spareParseErrorParserError);
    if (result instanceof ThrownParseErrorParserError) {
      input.reset(start);
      break;
    }
    const vv = result;
    if (vv.kind === CssTokenKind.Whitespace) {
      if (input.isExhausted()) break;
      const nextTok = input.next();
      if (nextTok.kind === CssTokenKind.Delim && nextTok.value === 43) {
        const next = calcParseProduct<V, OfV>(input, parseIdent, ofV, calcParse_Angle);
        cur = calcAdd<V, OfV>(cur, next, input, ofV);
      } else if (nextTok.kind === CssTokenKind.Delim && nextTok.value === 45) {
        let rhs = calcParseProduct<V, OfV>(input, parseIdent, ofV, calcParse_Angle);
        rhs = calcMulF32<V>(rhs, Math.fround(-1), ofV.mulF32);
        cur = calcAdd<V, OfV>(cur, rhs, input, ofV);
      } else {
        throw thrownParseErrorParserError(input.newUnexpectedTokenError(nextTok));
      }
      continue;
    }
    input.reset(start);
    // allow trailing whitespace
    break;
  }
  return cur;
}

function calcParseSum_DimensionPercentageAngle(
  input: Pinned<Parser>,
  parseIdent: (a: Bytes) => Calc<DimensionPercentage<Angle>> | null,
): Calc<DimensionPercentage<Angle>> {
  "use noinline";
  let cur = calcParseProduct_DimensionPercentageAngle(input, parseIdent);
  for (;;) {
    const start = input.state();
    const result = caught(() => input.nextIncludingWhitespace(), ThrownParseErrorParserError, spareParseErrorParserError);
    if (result instanceof ThrownParseErrorParserError) {
      input.reset(start);
      break;
    }
    const vv = result;
    if (vv.kind === CssTokenKind.Whitespace) {
      if (input.isExhausted()) break;
      const nextTok = input.next();
      if (nextTok.kind === CssTokenKind.Delim && nextTok.value === 43) {
        const next = calcParseProduct_DimensionPercentageAngle(input, parseIdent);
        cur = calcAdd<DimensionPercentage<Angle>, typeof OfDimensionPercentageAngle>(cur, next, input, OfDimensionPercentageAngle);
      } else if (nextTok.kind === CssTokenKind.Delim && nextTok.value === 45) {
        let rhs = calcParseProduct_DimensionPercentageAngle(input, parseIdent);
        rhs = calcMulF322<DimensionPercentage<Angle>>(rhs, Math.fround(-1), dimensionPercentageMulF322);
        cur = calcAdd<DimensionPercentage<Angle>, typeof OfDimensionPercentageAngle>(cur, rhs, input, OfDimensionPercentageAngle);
      } else {
        throw thrownParseErrorParserError(input.newUnexpectedTokenError(nextTok));
      }
      continue;
    }
    input.reset(start);
    // allow trailing whitespace
    break;
  }
  return cur;
}

function calcParseSum_DimensionPercentageLengthValue(
  input: Pinned<Parser>,
  parseIdent: (a: Bytes) => Calc<DimensionPercentage<LengthValue>> | null,
): Calc<DimensionPercentage<LengthValue>> {
  "use noinline";
  let cur = calcParseProduct_DimensionPercentageLengthValue(input, parseIdent);
  for (;;) {
    const start = input.state();
    const result = caught(() => input.nextIncludingWhitespace(), ThrownParseErrorParserError, spareParseErrorParserError);
    if (result instanceof ThrownParseErrorParserError) {
      input.reset(start);
      break;
    }
    const vv = result;
    if (vv.kind === CssTokenKind.Whitespace) {
      if (input.isExhausted()) break;
      const nextTok = input.next();
      if (nextTok.kind === CssTokenKind.Delim && nextTok.value === 43) {
        const next = calcParseProduct_DimensionPercentageLengthValue(input, parseIdent);
        cur = calcAdd<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>(
          cur,
          next,
          input,
          OfDimensionPercentageLengthValue,
        );
      } else if (nextTok.kind === CssTokenKind.Delim && nextTok.value === 45) {
        let rhs = calcParseProduct_DimensionPercentageLengthValue(input, parseIdent);
        rhs = calcMulF322<DimensionPercentage<LengthValue>>(rhs, Math.fround(-1), cssValuesCalcDimensionPercentageMulF32);
        cur = calcAdd<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>(
          cur,
          rhs,
          input,
          OfDimensionPercentageLengthValue,
        );
      } else {
        throw thrownParseErrorParserError(input.newUnexpectedTokenError(nextTok));
      }
      continue;
    }
    input.reset(start);
    // allow trailing whitespace
    break;
  }
  return cur;
}

function calcParseSum_Percentage(input: Pinned<Parser>, parseIdent: (a: Bytes) => Calc<Percentage> | null): Calc<Percentage> {
  "use noinline";
  let cur = calcParseProduct_Percentage(input, parseIdent);
  for (;;) {
    const start = input.state();
    const result = caught(() => input.nextIncludingWhitespace(), ThrownParseErrorParserError, spareParseErrorParserError);
    if (result instanceof ThrownParseErrorParserError) {
      input.reset(start);
      break;
    }
    const vv = result;
    if (vv.kind === CssTokenKind.Whitespace) {
      if (input.isExhausted()) break;
      const nextTok = input.next();
      if (nextTok.kind === CssTokenKind.Delim && nextTok.value === 43) {
        const next = calcParseProduct_Percentage(input, parseIdent);
        cur = calcAdd_Percentage(cur, next, input);
      } else if (nextTok.kind === CssTokenKind.Delim && nextTok.value === 45) {
        let rhs = calcParseProduct_Percentage(input, parseIdent);
        rhs = calcMulF32(rhs, Math.fround(-1), percentageMulF32);
        cur = calcAdd_Percentage(cur, rhs, input);
      } else {
        throw thrownParseErrorParserError(input.newUnexpectedTokenError(nextTok));
      }
      continue;
    }
    input.reset(start);
    // allow trailing whitespace
    break;
  }
  return cur;
}

function calcParseProduct<
  V,
  OfV extends {
    mulF32(angle: V, rhs: f32): V;
    parse(input: Pinned<Parser>): V;
    trySign(angle: V): f32 | null;
    tryMap(angle: V, f: (a: f32) => f32): V | null;
    intoCalc(angle: V): Calc<V>;
    addInternal(angle: V, rhs: V): V;
    fromCalc(c: Calc<V>, input: Pinned<Parser>): V;
    tryOp(angle: V, rhs: V, ctx: RoundingStrategy, f: (a: RoundingStrategy, b: f32, c: f32) => f32): V | null;
  },
>(input: Pinned<Parser>, parseIdent: (a: Bytes) => Calc<V> | null, ofV: OfV, calcParse_Angle: (input: Pinned<Parser>) => Calc<V>): Calc<V> {
  "use noinline";
  let node = calcParseValue<V, OfV>(input, parseIdent, ofV, calcParse_Angle);
  for (;;) {
    const start = input.state();
    const vv = caught(() => input.next(), ThrownParseErrorParserError, spareParseErrorParserError);
    if (vv instanceof ThrownParseErrorParserError) {
      input.reset(start);
      break;
    }
    const tok = vv;
    if (tok.kind === CssTokenKind.Delim && tok.value === 42) {
      // At least one of the operands must be a number.
      const rhs = calcParseValue<V, OfV>(input, parseIdent, ofV, calcParse_Angle);
      if (rhs.kind === CalcKind.Number) {
        const n = rhs.value;
        node = calcMulF32<V>(node, n, ofV.mulF32);
      } else if (node.kind === CalcKind.Number) {
        const val = node.value;
        node = rhs as Calc<V>;
        node = calcMulF32<V>(node, val, ofV.mulF32);
      } else {
        throw thrownParseErrorParserError(input.newUnexpectedTokenError({ kind: CssTokenKind.Delim, value: 42 }));
      }
    } else {
      if (tok.kind === CssTokenKind.Delim && tok.value === 47) {
        const rhs = calcParseValue<V, OfV>(input, parseIdent, ofV, calcParse_Angle);
        if (rhs.kind === CalcKind.Number) {
          const val = rhs.value;
          if (val !== Math.fround(0)) {
            node = calcMulF32<V>(node, Math.fround(+Math.fround(1) / +val), ofV.mulF32);
            continue;
          }
        }
        throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
      }
      input.reset(start);
      break;
    }
  }
  return node;
}

function calcParseProduct_DimensionPercentageAngle(
  input: Pinned<Parser>,
  parseIdent: (a: Bytes) => Calc<DimensionPercentage<Angle>> | null,
): Calc<DimensionPercentage<Angle>> {
  "use noinline";
  let node = calcParseValue_DimensionPercentageAngle(input, parseIdent);
  for (;;) {
    const start = input.state();
    const vv = caught(() => input.next(), ThrownParseErrorParserError, spareParseErrorParserError);
    if (vv instanceof ThrownParseErrorParserError) {
      input.reset(start);
      break;
    }
    const tok = vv;
    if (tok.kind === CssTokenKind.Delim && tok.value === 42) {
      // At least one of the operands must be a number.
      const rhs = calcParseValue_DimensionPercentageAngle(input, parseIdent);
      if (rhs.kind === CalcKind.Number) {
        const n = rhs.value;
        node = calcMulF322(node, n, dimensionPercentageMulF322);
      } else if (node.kind === CalcKind.Number) {
        const val = node.value;
        node = rhs as Calc<DimensionPercentage<Angle>>;
        node = calcMulF322(node, val, dimensionPercentageMulF322);
      } else {
        throw thrownParseErrorParserError(input.newUnexpectedTokenError({ kind: CssTokenKind.Delim, value: 42 }));
      }
    } else {
      if (tok.kind === CssTokenKind.Delim && tok.value === 47) {
        const rhs = calcParseValue_DimensionPercentageAngle(input, parseIdent);
        if (rhs.kind === CalcKind.Number) {
          const val = rhs.value;
          if (val !== Math.fround(0)) {
            node = calcMulF322(node, Math.fround(+Math.fround(1) / +val), dimensionPercentageMulF322);
            continue;
          }
        }
        throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
      }
      input.reset(start);
      break;
    }
  }
  return node;
}

function calcParseProduct_DimensionPercentageLengthValue(
  input: Pinned<Parser>,
  parseIdent: (a: Bytes) => Calc<DimensionPercentage<LengthValue>> | null,
): Calc<DimensionPercentage<LengthValue>> {
  "use noinline";
  let node = calcParseValue_DimensionPercentageLengthValue(input, parseIdent);
  for (;;) {
    const start = input.state();
    const vv = caught(() => input.next(), ThrownParseErrorParserError, spareParseErrorParserError);
    if (vv instanceof ThrownParseErrorParserError) {
      input.reset(start);
      break;
    }
    const tok = vv;
    if (tok.kind === CssTokenKind.Delim && tok.value === 42) {
      // At least one of the operands must be a number.
      const rhs = calcParseValue_DimensionPercentageLengthValue(input, parseIdent);
      if (rhs.kind === CalcKind.Number) {
        const n = rhs.value;
        node = calcMulF322(node, n, cssValuesCalcDimensionPercentageMulF32);
      } else if (node.kind === CalcKind.Number) {
        const val = node.value;
        node = rhs as Calc<DimensionPercentage<LengthValue>>;
        node = calcMulF322(node, val, cssValuesCalcDimensionPercentageMulF32);
      } else {
        throw thrownParseErrorParserError(input.newUnexpectedTokenError({ kind: CssTokenKind.Delim, value: 42 }));
      }
    } else {
      if (tok.kind === CssTokenKind.Delim && tok.value === 47) {
        const rhs = calcParseValue_DimensionPercentageLengthValue(input, parseIdent);
        if (rhs.kind === CalcKind.Number) {
          const val = rhs.value;
          if (val !== Math.fround(0)) {
            node = calcMulF322(node, Math.fround(+Math.fround(1) / +val), cssValuesCalcDimensionPercentageMulF32);
            continue;
          }
        }
        throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
      }
      input.reset(start);
      break;
    }
  }
  return node;
}

function calcParseProduct_Percentage(input: Pinned<Parser>, parseIdent: (a: Bytes) => Calc<Percentage> | null): Calc<Percentage> {
  "use noinline";
  let node = calcParseValue_Percentage(input, parseIdent);
  for (;;) {
    const start = input.state();
    const vv = caught(() => input.next(), ThrownParseErrorParserError, spareParseErrorParserError);
    if (vv instanceof ThrownParseErrorParserError) {
      input.reset(start);
      break;
    }
    const tok = vv;
    if (tok.kind === CssTokenKind.Delim && tok.value === 42) {
      // At least one of the operands must be a number.
      const rhs = calcParseValue_Percentage(input, parseIdent);
      if (rhs.kind === CalcKind.Number) {
        const n = rhs.value;
        node = calcMulF32(node, n, percentageMulF32);
      } else if (node.kind === CalcKind.Number) {
        const val = node.value;
        node = rhs as Calc<Percentage>;
        node = calcMulF32(node, val, percentageMulF32);
      } else {
        throw thrownParseErrorParserError(input.newUnexpectedTokenError({ kind: CssTokenKind.Delim, value: 42 }));
      }
    } else {
      if (tok.kind === CssTokenKind.Delim && tok.value === 47) {
        const rhs = calcParseValue_Percentage(input, parseIdent);
        if (rhs.kind === CalcKind.Number) {
          const val = rhs.value;
          if (val !== Math.fround(0)) {
            node = calcMulF32(node, Math.fround(+Math.fround(1) / +val), percentageMulF32);
            continue;
          }
        }
        throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
      }
      input.reset(start);
      break;
    }
  }
  return node;
}

function calcParseValue<
  V,
  OfV extends {
    parse(input: Pinned<Parser>): V;
    trySign(angle: V): f32 | null;
    tryMap(angle: V, f: (a: f32) => f32): V | null;
    mulF32(angle: V, rhs: f32): V;
    intoCalc(angle: V): Calc<V>;
    addInternal(angle: V, rhs: V): V;
    fromCalc(c: Calc<V>, input: Pinned<Parser>): V;
    tryOp(angle: V, rhs: V, ctx: RoundingStrategy, f: (a: RoundingStrategy, b: f32, c: f32) => f32): V | null;
  },
>(input: Pinned<Parser>, parseIdent: (a: Bytes) => Calc<V> | null, ofV: OfV, calcParse_Angle: (input: Pinned<Parser>) => Calc<V>): Calc<V> {
  "use noinline";
  // Parse nested calc() and other math functions.
  const result = caught(() => input.tryParse<Calc<V>>(calcParse_Angle), ThrownParseErrorParserError);
  if (!(result instanceof ThrownParseErrorParserError)) {
    const calc = result;
    if (calc.kind === CalcKind.Function) {
      const other = calc.value.value;
      if (other.kind === MathFunctionKind.Calc) return other.value;
      return { kind: CalcKind.Function, value: boxed<MathFunction<V>>(other) };
    }
    return calc;
  }
  const e = result.error;
  // A math function token can only be parsed by `parse`.
  // If that failed, none of the alternatives below can succeed
  // either, so return the error rather than falling through:
  // `V.parse` would re-enter the same nested block through
  // `Calc.parse` again, which makes deeply nested invalid
  // arguments exponentially slow to reject.
  const start = input.state();
  const result2 = caught(() => input.next(), ThrownParseErrorParserError);
  const failedUnit =
    !(result2 instanceof ThrownParseErrorParserError) && result2.kind === CssTokenKind.Function ? calcUnitGetAnyCase(result2.value) : null;
  input.reset(start);
  if (failedUnit !== null) {
    if (calcUnitArgParseIsTypeIndependent(failedUnit)) input.noteMathFnParseFailure();
    throw new ThrownParseErrorParserError(e);
  }
  let result3: true | ThrownParseErrorParserError;
  try {
    input.tryParseAParserVoid(p => {
      p.expectParenthesisBlock();
    });
    result3 = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    result3 = e;
  }
  if (!(result3 instanceof ThrownParseErrorParserError))
    return input.parseNestedBlock(i => calcParseSum<V, OfV>(i, parseIdent, ofV, calcParse_Angle));
  const num = caught(() => input.tryParse<f32>(p => p.expectNumber()), ThrownParseErrorParserError);
  if (!(num instanceof ThrownParseErrorParserError)) return { kind: CalcKind.Number, value: num };
  const constant = caught(() => input.tryParse<Constant>(constantParse), ThrownParseErrorParserError);
  if (!(constant instanceof ThrownParseErrorParserError)) return { kind: CalcKind.Number, value: constantIntoF32(constant) };
  const location = input.currentSourceLocation();
  const ident = caught(() => input.tryParse<Bytes>(p => p.expectIdent()), ThrownParseErrorParserError);
  if (!(ident instanceof ThrownParseErrorParserError)) {
    const c = parseIdent(ident);
    if (c !== null) return c;
    throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: ident }));
  }
  return { kind: CalcKind.Value, value: boxed<V>(input.tryParse<V>(p => ofV.parse(p))) };
}

function calcParseValue_DimensionPercentageAngle(
  input: Pinned<Parser>,
  parseIdent: (a: Bytes) => Calc<DimensionPercentage<Angle>> | null,
): Calc<DimensionPercentage<Angle>> {
  "use noinline";
  // Parse nested calc() and other math functions.
  const result = caught(
    (): Calc<DimensionPercentage<Angle>> => input.tryParse<Calc<DimensionPercentage<Angle>>>(calcParse_DimensionPercentageAngle),
    ThrownParseErrorParserError,
  );
  if (!(result instanceof ThrownParseErrorParserError)) {
    const calc = result;
    if (calc.kind === CalcKind.Function) {
      const other = calc.value.value;
      if (other.kind === MathFunctionKind.Calc) return other.value;
      return { kind: CalcKind.Function, value: boxed<MathFunction<DimensionPercentage<Angle>>>(other) };
    }
    return calc;
  }
  const e = result.error;
  // A math function token can only be parsed by `parse`.
  // If that failed, none of the alternatives below can succeed
  // either, so return the error rather than falling through:
  // `V.parse` would re-enter the same nested block through
  // `Calc.parse` again, which makes deeply nested invalid
  // arguments exponentially slow to reject.
  const start = input.state();
  const result2 = caught(() => input.next(), ThrownParseErrorParserError);
  const failedUnit =
    !(result2 instanceof ThrownParseErrorParserError) && result2.kind === CssTokenKind.Function ? calcUnitGetAnyCase(result2.value) : null;
  input.reset(start);
  if (failedUnit !== null) {
    if (calcUnitArgParseIsTypeIndependent(failedUnit)) input.noteMathFnParseFailure();
    throw new ThrownParseErrorParserError(e);
  }
  let result3: true | ThrownParseErrorParserError;
  try {
    input.tryParseAParserVoid(p => {
      p.expectParenthesisBlock();
    });
    result3 = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    result3 = e;
  }
  if (!(result3 instanceof ThrownParseErrorParserError))
    return input.parseNestedBlock(i => calcParseSum_DimensionPercentageAngle(i, parseIdent));
  const num = caught(() => input.tryParse<f32>(p => p.expectNumber()), ThrownParseErrorParserError);
  if (!(num instanceof ThrownParseErrorParserError)) return { kind: CalcKind.Number, value: num };
  const constant = caught(() => input.tryParse<Constant>(constantParse), ThrownParseErrorParserError);
  if (!(constant instanceof ThrownParseErrorParserError)) return { kind: CalcKind.Number, value: constantIntoF32(constant) };
  const location = input.currentSourceLocation();
  const ident = caught(() => input.tryParse<Bytes>(p => p.expectIdent()), ThrownParseErrorParserError);
  if (!(ident instanceof ThrownParseErrorParserError)) {
    const c = parseIdent(ident);
    if (c !== null) return c;
    throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: ident }));
  }
  const value = input.tryParse<DimensionPercentage<Angle>>(p => dimensionPercentageParse(p));
  return { kind: CalcKind.Value, value: boxed<DimensionPercentage<Angle>>(value) };
}

function calcParseValue_DimensionPercentageLengthValue(
  input: Pinned<Parser>,
  parseIdent: (a: Bytes) => Calc<DimensionPercentage<LengthValue>> | null,
): Calc<DimensionPercentage<LengthValue>> {
  "use noinline";
  // Parse nested calc() and other math functions.
  const result = caught(
    (): Calc<DimensionPercentage<LengthValue>> =>
      input.tryParse<Calc<DimensionPercentage<LengthValue>>>(calcParse_DimensionPercentageLengthValue),
    ThrownParseErrorParserError,
  );
  if (!(result instanceof ThrownParseErrorParserError)) {
    const calc = result;
    if (calc.kind === CalcKind.Function) {
      const other = calc.value.value;
      if (other.kind === MathFunctionKind.Calc) return other.value;
      return { kind: CalcKind.Function, value: boxed<MathFunction<DimensionPercentage<LengthValue>>>(other) };
    }
    return calc;
  }
  const e = result.error;
  // A math function token can only be parsed by `parse`.
  // If that failed, none of the alternatives below can succeed
  // either, so return the error rather than falling through:
  // `V.parse` would re-enter the same nested block through
  // `Calc.parse` again, which makes deeply nested invalid
  // arguments exponentially slow to reject.
  const start = input.state();
  const result2 = caught(() => input.next(), ThrownParseErrorParserError);
  const failedUnit =
    !(result2 instanceof ThrownParseErrorParserError) && result2.kind === CssTokenKind.Function ? calcUnitGetAnyCase(result2.value) : null;
  input.reset(start);
  if (failedUnit !== null) {
    if (calcUnitArgParseIsTypeIndependent(failedUnit)) input.noteMathFnParseFailure();
    throw new ThrownParseErrorParserError(e);
  }
  let result3: true | ThrownParseErrorParserError;
  try {
    input.tryParseAParserVoid(p => {
      p.expectParenthesisBlock();
    });
    result3 = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    result3 = e;
  }
  if (!(result3 instanceof ThrownParseErrorParserError))
    return input.parseNestedBlock(i => calcParseSum_DimensionPercentageLengthValue(i, parseIdent));
  const num = caught(() => input.tryParse<f32>(p => p.expectNumber()), ThrownParseErrorParserError);
  if (!(num instanceof ThrownParseErrorParserError)) return { kind: CalcKind.Number, value: num };
  const constant = caught(() => input.tryParse<Constant>(constantParse), ThrownParseErrorParserError);
  if (!(constant instanceof ThrownParseErrorParserError)) return { kind: CalcKind.Number, value: constantIntoF32(constant) };
  const location = input.currentSourceLocation();
  const ident = caught(() => input.tryParse<Bytes>(p => p.expectIdent()), ThrownParseErrorParserError);
  if (!(ident instanceof ThrownParseErrorParserError)) {
    const c = parseIdent(ident);
    if (c !== null) return c;
    throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: ident }));
  }
  const value = input.tryParse<DimensionPercentage<LengthValue>>(p => genericsDimensionPercentageParse(p));
  return { kind: CalcKind.Value, value: boxed<DimensionPercentage<LengthValue>>(value) };
}

function calcParseValue_Percentage(input: Pinned<Parser>, parseIdent: (a: Bytes) => Calc<Percentage> | null): Calc<Percentage> {
  "use noinline";
  // Parse nested calc() and other math functions.
  const result = caught((): Calc<Percentage> => input.tryParse<Calc<Percentage>>(calcParse_Percentage), ThrownParseErrorParserError);
  if (!(result instanceof ThrownParseErrorParserError)) {
    const calc = result;
    if (calc.kind === CalcKind.Function) {
      const other = calc.value.value;
      if (other.kind === MathFunctionKind.Calc) return other.value;
      return { kind: CalcKind.Function, value: boxed<MathFunction<Percentage>>(other) };
    }
    return calc;
  }
  const e = result.error;
  // A math function token can only be parsed by `parse`.
  // If that failed, none of the alternatives below can succeed
  // either, so return the error rather than falling through:
  // `V.parse` would re-enter the same nested block through
  // `Calc.parse` again, which makes deeply nested invalid
  // arguments exponentially slow to reject.
  const start = input.state();
  const result2 = caught(() => input.next(), ThrownParseErrorParserError);
  const failedUnit =
    !(result2 instanceof ThrownParseErrorParserError) && result2.kind === CssTokenKind.Function ? calcUnitGetAnyCase(result2.value) : null;
  input.reset(start);
  if (failedUnit !== null) {
    if (calcUnitArgParseIsTypeIndependent(failedUnit)) input.noteMathFnParseFailure();
    throw new ThrownParseErrorParserError(e);
  }
  let result3: true | ThrownParseErrorParserError;
  try {
    input.tryParseAParserVoid(p => {
      p.expectParenthesisBlock();
    });
    result3 = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    result3 = e;
  }
  if (!(result3 instanceof ThrownParseErrorParserError)) return input.parseNestedBlock(i => calcParseSum_Percentage(i, parseIdent));
  const num = caught(() => input.tryParse<f32>(p => p.expectNumber()), ThrownParseErrorParserError);
  if (!(num instanceof ThrownParseErrorParserError)) return { kind: CalcKind.Number, value: num };
  const constant = caught(() => input.tryParse<Constant>(constantParse), ThrownParseErrorParserError);
  if (!(constant instanceof ThrownParseErrorParserError)) return { kind: CalcKind.Number, value: constantIntoF32(constant) };
  const location = input.currentSourceLocation();
  const ident = caught(() => input.tryParse<Bytes>(p => p.expectIdent()), ThrownParseErrorParserError);
  if (!(ident instanceof ThrownParseErrorParserError)) {
    const c = parseIdent(ident);
    if (c !== null) return c;
    throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: ident }));
  }
  return { kind: CalcKind.Value, value: boxed<f32>(input.tryParse<f32>(p => percentageParse(p))) };
}

function calcParseTrig<V>(
  input: Pinned<Parser>,
  trigFnKind: TrigFnKind,
  toAngle: boolean,
  parseIdent: (a: Bytes) => Calc<V> | null,
  tryFromAngle: (a: Angle) => V | null,
): Calc<V> {
  return input.parseNestedBlock<Calc<V>>(i => {
    const v = calcParseSum<Angle, typeof OfAngle2>(i, calcNumberIdent<V, Angle>(parseIdent), OfAngle2, calcParse_Angle2);
    let x: f32;
    if (v.kind === CalcKind.Value && !toAngle) {
      const angle = v.value;
      const quarterTurns = Math.fround(+angleToDegrees(angle.value) / +Math.fround(90));
      if (Math.fround(numberFract(+quarterTurns)) !== Math.fround(0)) {
        const radians = angleToRadians(angle.value);
        switch (trigFnKind) {
          case TrigFnKind.Sin:
            x = Math.fround(Math.sin(+radians));
            break;
          case TrigFnKind.Cos:
            x = Math.fround(Math.cos(+radians));
            break;
          case TrigFnKind.Tan:
            x = Math.fround(Math.tan(+radians));
            break;
          case TrigFnKind.Asin:
            x = Math.fround(Math.asin(+radians));
            break;
          case TrigFnKind.Acos:
            x = Math.fround(Math.acos(+radians));
            break;
          default:
            x = Math.fround(Math.atan(+radians));
            break;
        }
      } else {
        // The results are exact at a multiple of 90deg, which no f32 radian is.
        const [sin, cos] = at4(SIN_COS, usizeOfFloat(+Math.fround(numberRemEuclid(+quarterTurns, +Math.fround(4)))));
        if (trigFnKind === TrigFnKind.Sin) {
          x = sin;
        } else if (trigFnKind === TrigFnKind.Cos) {
          x = cos;
        } else {
          // `+ 0.0` turns the -0 of tan(180deg) into 0.
          x = Math.fround(+Math.fround(+sin / +cos) + +Math.fround(0));
        }
      }
    } else if (v.kind === CalcKind.Number) {
      const n = v.value;
      switch (trigFnKind) {
        case TrigFnKind.Sin:
          x = Math.fround(Math.sin(+n));
          break;
        case TrigFnKind.Cos:
          x = Math.fround(Math.cos(+n));
          break;
        case TrigFnKind.Tan:
          x = Math.fround(Math.tan(+n));
          break;
        case TrigFnKind.Asin:
          x = Math.fround(Math.asin(+n));
          break;
        case TrigFnKind.Acos:
          x = Math.fround(Math.acos(+n));
          break;
        default:
          x = Math.fround(Math.atan(+n));
          break;
      }
    } else {
      throw thrownParseErrorParserError(i.newCustomError({ kind: ParserErrorTag.invalid_value }));
    }
    const rad = x;
    if (toAngle) {
      const x = +rad;
      if (rawEquals(x, x)) {
        const val = tryFromAngle({ kind: AngleKind.Rad, value: rad });
        if (val !== null) return { kind: CalcKind.Value, value: boxed<V>(val) };
        throw thrownParseErrorParserError(i.newCustomError({ kind: ParserErrorTag.invalid_value }));
      }
    }
    return { kind: CalcKind.Number, value: rad };
  });
}

const SIN_COS: [[f32, f32], [f32, f32], [f32, f32], [f32, f32]] = [
  [Math.fround(0), Math.fround(1)],
  [Math.fround(1), Math.fround(0)],
  [Math.fround(0), Math.fround(-1)],
  [Math.fround(-1), Math.fround(0)],
];

/**
 * Projects `Calc<V>::Number` idents into `Calc<W>::Number` for the
 * number-only sub-parsers (trig, atan2, numeric).
 */
function calcNumberIdent<V, W>(parseIdent: (a: Bytes) => Calc<V> | null): (a2: Bytes) => Calc<W> | null {
  return (ident: Bytes): Calc<W> | null => {
    const calc = parseIdent(ident);
    if (calc === null) return null;
    if (calc.kind === CalcKind.Number) {
      const n = calc.value;
      return { kind: CalcKind.Number, value: n };
    }
    return null;
  };
}

function calcParseAtan2<V>(input: Pinned<Parser>, parseIdent: (a: Bytes) => Calc<V> | null): Angle {
  const angleIdent = calcNumberIdent<V, Angle>(parseIdent);
  const beforeArgs = input.state();
  const failuresBefore = input.input.mathFnParseFailures;
  const result = caught(
    () => calcParseSum<Angle, typeof OfAngle2>(input, angleIdent, OfAngle2, calcParse_Angle2),
    ThrownParseErrorParserError,
  );
  if (!(result instanceof ThrownParseErrorParserError)) {
    const a = result;
    input.expectComma();
    const result2 = caught(
      () => calcParseSum<Angle, typeof OfAngle2>(input, angleIdent, OfAngle2, calcParse_Angle2),
      ThrownParseErrorParserError,
    );
    if (!(result2 instanceof ThrownParseErrorParserError)) {
      const b = result2;
      let angle: Angle | ThrownParseErrorParserError;
      try {
        const f = (input: Pinned<Parser>, a: Calc<Angle>, b: Calc<Angle>): Angle => {
          if (a.kind === CalcKind.Value && b.kind === CalcKind.Value) {
            const av = a.value;
            const bv = b.value;
            const v = angleTryOpTo(av.value, bv.value, true, (given, angle, angle2) => ({
              kind: AngleKind.Rad,
              value: Math.fround(Math.atan2(+angle, +angle2)),
            }));
            if (v !== null) return v;
          } else if (a.kind === CalcKind.Number && b.kind === CalcKind.Number) {
            return { kind: AngleKind.Rad, value: Math.fround(Math.atan2(+a.value, +b.value)) };
          }
          throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
        };
        angle = f(input, a, b);
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        angle = e;
      }
      if (!(angle instanceof ThrownParseErrorParserError)) {
        const v = angle;
        return v;
      }
      throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
    }
    const e = result2.error;
    if (input.input.mathFnParseFailures !== failuresBefore) throw new ThrownParseErrorParserError(e);
    input.reset(beforeArgs);
  } else {
    const e = result.error;
    if (input.input.mathFnParseFailures !== failuresBefore) throw new ThrownParseErrorParserError(e);
    input.reset(beforeArgs);
  }
  const all: Lasting<((a: Pinned<Parser>) => Angle)[]> = [tryParseAtan2Args_Length2, tryParseAtan2Args_Percentage, tryParseAtan2Args_Time2];
  for (const tryParseArgs of all) {
    const result = caught(() => tryParseArgs(input), ThrownParseErrorParserError);
    if (!(result instanceof ThrownParseErrorParserError) || input.input.mathFnParseFailures !== failuresBefore) {
      if (result instanceof ThrownParseErrorParserError) throw result;
      return result;
    }
  }
  return calcParseAtan2Args<f32, typeof OfF322>(input, calcNumberIdent<V, f32>(parseIdent), OfF322, calcParse_F322);
}

function calcParseAtan2Args<
  V,
  OfV extends {
    tryOpTo(self: V, rhs: V, ctx: true, opFn: (a: true, b: f32, c: f32) => Angle): Angle | null;
    mulF32(self: V, rhs: f32): V;
    intoCalc(self: V): Calc<V>;
    addInternal(self: V, rhs: V): V;
    fromCalc(c: Calc<V>, input: Pinned<Parser>): V;
    parse(input: Pinned<Parser>): V;
    trySign(self: V): f32 | null;
    tryMap(self: V, mapFn: (a: f32) => f32): V | null;
    tryOp(self: V, rhs: V, ctx: RoundingStrategy, opFn: (a: RoundingStrategy, b: f32, c: f32) => f32): V | null;
  },
>(input: Pinned<Parser>, parseIdent: (a: Bytes) => Calc<V> | null, ofV: OfV, calcParse_F322: (input: Pinned<Parser>) => Calc<V>): Angle {
  const a2 = calcParseSum<V, OfV>(input, parseIdent, ofV, calcParse_F322);
  input.expectComma();
  const b = calcParseSum<V, OfV>(input, parseIdent, ofV, calcParse_F322);
  // doo nothing
  if (a2.kind === CalcKind.Value && b.kind === CalcKind.Value) {
    const av = a2.value;
    const bv = b.value;
    const v = ofV.tryOpTo(av.value, bv.value, true, (given, angle, angle2) => ({
      kind: AngleKind.Rad,
      value: Math.fround(Math.atan2(+angle, +angle2)),
    }));
    if (v !== null) return v;
  } else if (a2.kind === CalcKind.Number && b.kind === CalcKind.Number) {
    // We don't have a way to represent arguments that aren't angles, so just error.
    // This will fall back to an unparsed property, leaving the atan2() function intact.
    return { kind: AngleKind.Rad, value: Math.fround(Math.atan2(+a2.value, +b.value)) };
  }
  throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
}

function calcParseAtan2Args_Percentage(input: Pinned<Parser>, parseIdent: (a: Bytes) => Calc<Percentage> | null): Angle {
  const a2 = calcParseSum_Percentage(input, parseIdent);
  input.expectComma();
  const b = calcParseSum_Percentage(input, parseIdent);
  // doo nothing
  if (a2.kind === CalcKind.Value && b.kind === CalcKind.Value) {
    const av = a2.value;
    const bv = b.value;
    const v = percentageTryOpTo(av.value, bv.value, true, (given, angle, angle2) => ({
      kind: AngleKind.Rad,
      value: Math.fround(Math.atan2(+angle, +angle2)),
    }));
    if (v !== null) return v;
  } else if (a2.kind === CalcKind.Number && b.kind === CalcKind.Number) {
    // We don't have a way to represent arguments that aren't angles, so just error.
    // This will fall back to an unparsed property, leaving the atan2() function intact.
    return { kind: AngleKind.Rad, value: Math.fround(Math.atan2(+a2.value, +b.value)) };
  }
  throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
}

function calcParseNumeric<V>(input: Pinned<Parser>, parseIdent: (a: Bytes) => Calc<V> | null): f32 {
  const v = calcParseSum<f32, typeof OfF322>(input, calcNumberIdent<V, f32>(parseIdent), OfF322, calcParse_F322);
  if (v.kind === CalcKind.Number) return v.value;
  if (v.kind === CalcKind.Value) return v.value.value;
  throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
}

function calcParseHypot<V>(
  args: Lasting<Calc<V>[]>,
  tryOp: (angle: V, rhs: V, ctx: true, f: (a: true, b: f32, c: f32) => f32) => V | null,
  tryMap: (angle: V, f: (a: f32) => f32) => V | null,
): Calc<V> | null {
  if (args.length === 1) {
    const old = args[0];
    args[0] = { kind: CalcKind.Number, value: Math.fround(0) } as Calc<V>;
    return old;
  }
  if (args.length === 2) return calcApplyOp2<V>(args[0], args[1], true, (given, a, b) => hypot(true, a, b), tryOp);
  let i: usize = 0;
  const first = calcApplyMap(args[0], powi2, tryMap);
  if (first === null) return null;
  i++;
  let errored: boolean = false;
  let sum = first;
  for (let i2 = i; i2 < args.length; i2++) {
    const arg = args[i2];
    const next = calcApplyOp2(sum, arg, true, (given, a, b) => Math.fround(+a + +Math.fround(numberPowf(+b, +Math.fround(2)))), tryOp);
    if (next === null) {
      errored = true;
      break;
    }
    sum = next;
  }
  if (errored) return null;
  return calcApplyMap<V>(sum, sqrtf32, tryMap);
}

function calcApplyOp<V>(
  a: Calc<V>,
  b: Calc<V>,
  ctx: RoundingStrategy,
  op: (a: RoundingStrategy, b: f32, c: f32) => f32,
  tryOp: (angle: V, rhs: V, ctx: RoundingStrategy, f: (a: RoundingStrategy, b: f32, c: f32) => f32) => V | null,
): Calc<V> | null {
  if (a.kind === CalcKind.Value && b.kind === CalcKind.Value) {
    const av = a.value;
    const bv = b.value;
    const v = tryOp(av.value, bv.value, ctx, op);
    if (v !== null) return { kind: CalcKind.Value, value: boxed<V>(v) };
    return null;
  }
  if (a.kind === CalcKind.Number && b.kind === CalcKind.Number) return { kind: CalcKind.Number, value: op(ctx, a.value, b.value) };
  return null;
}

function calcApplyOp2<V>(
  a: Calc<V>,
  b: Calc<V>,
  ctx: true,
  op: (a: true, b: f32, c: f32) => f32,
  tryOp: (angle: V, rhs: V, ctx: true, f: (a: true, b: f32, c: f32) => f32) => V | null,
): Calc<V> | null {
  if (a.kind === CalcKind.Value && b.kind === CalcKind.Value) {
    const av = a.value;
    const bv = b.value;
    const v = tryOp(av.value, bv.value, true, op);
    if (v !== null) return { kind: CalcKind.Value, value: boxed<V>(v) };
    return null;
  }
  if (a.kind === CalcKind.Number && b.kind === CalcKind.Number) return { kind: CalcKind.Number, value: op(true, a.value, b.value) };
  return null;
}

function calcApplyMap<V>(this_: Calc<V>, op: (a: f32) => f32, tryMap: (angle: V, f: (a: f32) => f32) => V | null): Calc<V> | null {
  if (this_.kind === CalcKind.Number) return { kind: CalcKind.Number, value: op(this_.value) };
  if (this_.kind === CalcKind.Value) {
    const newV = tryMap(this_.value.value, op);
    if (newV !== null) return { kind: CalcKind.Value, value: boxed<V>(newV) };
  }
  return null;
}

export function calcToCss<
  V,
  OfV extends {
    toCss(dimensionPercentage: V, dest: Pinned<Printer>): true | ThrownPrintErr;
    trySign(dimensionPercentage: V): f32 | null;
    mulF32(dimensionPercentage: V, rhs: f32): V;
    clone(dimensionPercentage: V): V;
  },
>(self: Calc<V>, dest: Pinned<Printer>, ofV: OfV): true | ThrownPrintErr {
  const wasInCalc = dest.inCalc;
  dest.inCalc = true;
  const res = calcToCssImpl<V, OfV>(self, dest, ofV);
  dest.inCalc = wasInCalc;
  if (res instanceof ThrownPrintErr) return res;
  return true;
}

export function calcToCss_Length(self: Calc<Length>, dest: Pinned<Printer>): true | ThrownPrintErr {
  const wasInCalc = dest.inCalc;
  dest.inCalc = true;
  const res = calcToCssImpl_Length(self, dest);
  dest.inCalc = wasInCalc;
  if (res instanceof ThrownPrintErr) return res;
  return true;
}

function calcToCssImpl<
  V,
  OfV extends {
    toCss(dimensionPercentage: V, dest: Pinned<Printer>): true | ThrownPrintErr;
    trySign(dimensionPercentage: V): f32 | null;
    mulF32(dimensionPercentage: V, rhs: f32): V;
    clone(dimensionPercentage: V): V;
  },
>(self: Calc<V>, dest: Pinned<Printer>, ofV: OfV): true | ThrownPrintErr {
  switch (self.kind) {
    case CalcKind.Value:
      return boxToCss(self.value, dest, ofV.toCss);
    case CalcKind.Number:
      return cssNumberFnsToCss(self.value, dest);
    case CalcKind.Sum: {
      const { left: a, right: b } = self;
      const result = calcToCss<V, OfV>(a.value, dest, ofV);
      if (result instanceof ThrownPrintErr) return result;
      // White space is always required.
      if (calcIsSignNegative<V>(b.value, ofV.trySign)) {
        const writeStr = dest.writeStr(letters(" - "));
        if (writeStr instanceof ThrownPrintErr) return writeStr;
        const b2 = calcMulF322<V>(calcDeepClone<V>(b.value, ofV.clone), Math.fround(-1), ofV.mulF32);
        const css = calcToCss<V, OfV>(b2, dest, ofV);
        if (css instanceof ThrownPrintErr) return css;
      } else {
        const writeStr = dest.writeStr(letters(" + "));
        if (writeStr instanceof ThrownPrintErr) return writeStr;
        const css = calcToCss<V, OfV>(b.value, dest, ofV);
        if (css instanceof ThrownPrintErr) return css;
      }
      return true;
    }
    case CalcKind.Product: {
      const { number, expression } = self;
      if (Math.fround(numberAbs(+number)) < Math.fround(1)) {
        const div = Math.fround(+Math.fround(1) / +number);
        const result = calcToCss<V, OfV>(expression.value, dest, ofV);
        if (result instanceof ThrownPrintErr) return result;
        const delim = dest.delim(ch("/"), true);
        if (delim instanceof ThrownPrintErr) return delim;
        const css = cssNumberFnsToCss(div, dest);
        if (css instanceof ThrownPrintErr) return css;
      } else {
        const result = cssNumberFnsToCss(number, dest);
        if (result instanceof ThrownPrintErr) return result;
        const delim = dest.delim(ch("*"), true);
        if (delim instanceof ThrownPrintErr) return delim;
        const css = calcToCss<V, OfV>(expression.value, dest, ofV);
        if (css instanceof ThrownPrintErr) return css;
      }
      return true;
    }
    case CalcKind.Function:
      return mathFunctionToCss<V, OfV>(self.value.value, dest, ofV);
  }
}

function calcToCssImpl_Length(self: Calc<Length>, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case CalcKind.Value:
      return boxToCss(self.value, dest, lengthToCssToCss);
    case CalcKind.Number:
      return cssNumberFnsToCss(self.value, dest);
    case CalcKind.Sum: {
      const { left: a, right: b } = self;
      const result = calcToCss_Length(a.value, dest);
      if (result instanceof ThrownPrintErr) return result;
      // White space is always required.
      if (calcIsSignNegative(b.value, lengthTrySign)) {
        const writeStr = dest.writeStr(letters(" - "));
        if (writeStr instanceof ThrownPrintErr) return writeStr;
        const b2 = calcMulF32(calcDeepClone(b.value, lengthClone), Math.fround(-1), lengthMulF32);
        const css = calcToCss_Length(b2, dest);
        if (css instanceof ThrownPrintErr) return css;
      } else {
        const writeStr = dest.writeStr(letters(" + "));
        if (writeStr instanceof ThrownPrintErr) return writeStr;
        const css = calcToCss_Length(b.value, dest);
        if (css instanceof ThrownPrintErr) return css;
      }
      return true;
    }
    case CalcKind.Product: {
      const { number, expression } = self;
      if (Math.fround(numberAbs(+number)) < Math.fround(1)) {
        const div = Math.fround(+Math.fround(1) / +number);
        const result = calcToCss_Length(expression.value, dest);
        if (result instanceof ThrownPrintErr) return result;
        const delim = dest.delim(ch("/"), true);
        if (delim instanceof ThrownPrintErr) return delim;
        const css = cssNumberFnsToCss(div, dest);
        if (css instanceof ThrownPrintErr) return css;
      } else {
        const result = cssNumberFnsToCss(number, dest);
        if (result instanceof ThrownPrintErr) return result;
        const delim = dest.delim(ch("*"), true);
        if (delim instanceof ThrownPrintErr) return delim;
        const css = calcToCss_Length(expression.value, dest);
        if (css instanceof ThrownPrintErr) return css;
      }
      return true;
    }
    case CalcKind.Function:
      return mathFunctionToCss_Length(self.value.value, dest);
  }
}

export function calcTrySign<V>(self: Calc<V>, trySign: (dimensionPercentage: V) => f32 | null): f32 | null {
  if (self.kind === CalcKind.Value) return trySign(self.value.value);
  if (self.kind === CalcKind.Number) return signF32(self.value);
  return null;
}

function calcIsSignNegative<V>(self: Calc<V>, trySign: (dimensionPercentage: V) => f32 | null): boolean {
  "use inline";
  const s = calcTrySign(self, trySign);
  if (s === null) return false;
  return numberIsSignNegative(+s);
}

export function calcMulF32<V>(self: Calc<V>, other: f32, mulF32: (angle: V, rhs: f32) => V): Calc<V> {
  if (other === Math.fround(1)) return self;
  switch (self.kind) {
    case CalcKind.Value:
      // PERF: why not reuse the allocation here?
      return { kind: CalcKind.Value, value: boxed<V>(calcMulValueF32(self.value.value, other, mulF32)) };
    case CalcKind.Number:
      return { kind: CalcKind.Number, value: Math.fround(+self.value * +other) };
    case CalcKind.Sum: {
      const { left, right } = self;
      // PERF: why not reuse the allocation here?
      return {
        kind: CalcKind.Sum,
        left: boxed<Calc<V>>(calcMulF32(left.value, other, mulF32)),
        right: boxed<Calc<V>>(calcMulF32(right.value, other, mulF32)),
      };
    }
    case CalcKind.Product: {
      const { number, expression } = self;
      const num = Math.fround(+number * +other);
      if (num === Math.fround(1)) return expression.value;
      return { kind: CalcKind.Product, number: num, expression };
    }
    case CalcKind.Function: {
      const otherFn = self.value.value;
      if (otherFn.kind === MathFunctionKind.Calc) {
        // PERF: why not reuse the allocation here?
        return {
          kind: CalcKind.Function,
          value: boxed<MathFunction<V>>({ kind: MathFunctionKind.Calc, value: calcMulF32<V>(otherFn.value, other, mulF32) }),
        };
      }
      return {
        kind: CalcKind.Product,
        number: other,
        expression: boxed<Calc<V>>({ kind: CalcKind.Function, value: boxed<MathFunction<V>>(otherFn) }),
      };
    }
  }
}

export function calcMulF322<V>(self: Calc<V>, other: f32, mulF32: (dimensionPercentage: V, rhs: f32) => V): Calc<V> {
  if (other === Math.fround(1)) return self;
  switch (self.kind) {
    case CalcKind.Value:
      // PERF: why not reuse the allocation here?
      // PERF: why not reuse the allocation here?
      return { kind: CalcKind.Value, value: boxed<V>(calcMulValueF32(self.value.value, other, mulF32)) };
    case CalcKind.Number:
      return { kind: CalcKind.Number, value: Math.fround(+self.value * +other) };
    case CalcKind.Sum: {
      const { left, right } = self;
      return {
        kind: CalcKind.Sum,
        left: boxed<Calc<V>>(calcMulF322(left.value, other, mulF32)),
        right: boxed<Calc<V>>(calcMulF322(right.value, other, mulF32)),
      };
    }
    case CalcKind.Product: {
      const { number, expression } = self;
      const num = Math.fround(+number * +other);
      if (num === Math.fround(1)) return expression.value;
      return { kind: CalcKind.Product, number: num, expression };
    }
    case CalcKind.Function: {
      const otherFn = self.value.value;
      if (otherFn.kind === MathFunctionKind.Calc) {
        // PERF: why not reuse the allocation here?
        return {
          kind: CalcKind.Function,
          value: boxed<MathFunction<V>>({ kind: MathFunctionKind.Calc, value: calcMulF322<V>(otherFn.value, other, mulF32) }),
        };
      }
      return {
        kind: CalcKind.Product,
        number: other,
        expression: boxed<Calc<V>>({ kind: CalcKind.Function, value: boxed<MathFunction<V>>(otherFn) }),
      };
    }
  }
}

/** Orders two values with compatible units or two numbers, never a number and a value. */
function calcPartialCmpArgs<V>(a: Calc<V>, b: Calc<V>, partialCmp: (angle: V, rhs: V) => int | null): int | null {
  if (a.kind === CalcKind.Value && b.kind === CalcKind.Value) {
    const a2 = a.value;
    const b2 = b.value;
    return partialCmp(a2.value, b2.value);
  }
  if (a.kind === CalcKind.Number && b.kind === CalcKind.Number) return genericsPartialCmp(a.value, b.value);
  return null;
}

/**
 * PERF:
 * I don't like how this function requires allocating a second ArrayList
 * I am pretty sure we could do this reduction in place, or do it as the
 * arguments are being parsed.
 */
function calcReduceArgs<V>(args: Pinned<Vec<Calc<V>>>, order: int, partialCmp: (angle: V, rhs: V) => int | null): void {
  // Keeps one argument per comparable group: min(1px, 1em, 2px, 3in) => min(1px, 1em).
  const reduced = pinned(new Vec<Calc<V>>());
  outer: for (const arg of args.drainFrom(0)) {
    const calcs = reduced.all();
    for (let i = 0; i < calcs.length; i++) {
      const ord = calcPartialCmpArgs(arg, calcs[i], partialCmp);
      if (ord !== null && ord === order) {
        calcs[i] = arg;
        continue outer;
      }
      if (ord !== null) continue outer;
    }
    reduced.push(arg);
  }
  args.become(reduced);
}

export function calcIsCompatible<V>(
  self: Calc<V>,
  browsers: Browsers,
  isCompatible: (dimensionPercentage: V, b: Browsers) => boolean,
): boolean {
  switch (self.kind) {
    case CalcKind.Sum: {
      const { left, right } = self;
      return calcIsCompatible<V>(left.value, browsers, isCompatible) && calcIsCompatible(right.value, browsers, isCompatible);
    }
    case CalcKind.Product:
      return calcIsCompatible<V>(self.expression.value, browsers, isCompatible);
    case CalcKind.Function:
      return mathFunctionIsCompatible<V>(self.value.value, browsers, isCompatible);
    case CalcKind.Value:
      return boxIsCompatible(self.value, browsers, isCompatible);
    case CalcKind.Number:
      return true;
  }
}

function tryParseAtan2Args<
  Value_,
  OfV extends {
    tryOpTo(length: Value_, rhs: Value_, ctx: true, f: (a: true, b: f32, c: f32) => Angle): Angle | null;
    mulF32(length: Value_, rhs: f32): Value_;
    intoCalc(length: Value_): Calc<Value_>;
    addInternal(length: Value_, rhs: Value_): Value_;
    fromCalc(c: Calc<Value_>, input: Pinned<Parser>): Value_;
    parse(input: Pinned<Parser>): Value_;
    trySign(length: Value_): f32 | null;
    tryMap(length: Value_, f: (a: f32) => f32): Value_ | null;
    tryOp(length: Value_, rhs: Value_, ctx: RoundingStrategy, f: (a: RoundingStrategy, b: f32, c: f32) => f32): Value_ | null;
  },
>(input: Pinned<Parser>, ofV: OfV, calcParse_Length: (input: Pinned<Parser>) => Calc<Value_>): Angle {
  "use inline";
  return input.tryParse<Angle>(i => calcParseAtan2Args<Value_, OfV>(i, given => null, ofV, calcParse_Length));
}

function tryParseAtan2Args_Percentage(input: Pinned<Parser>): Angle {
  "use inline";
  return input.tryParse<Angle>(i => calcParseAtan2Args_Percentage(i, given => null));
}

const enum NumericFnOp {
  Sqrt,
  Exp,
}

const enum TrigFnKind {
  Sin,
  Cos,
  Tan,
  Asin,
  Acos,
  Atan,
}

/**
 * A CSS math function.
 *
 * Math functions may be used in most properties and values that accept numeric
 * values, including lengths, percentages, angles, times, etc.
 */
export const enum MathFunctionKind {
  /** The `calc()` function. */
  Calc,
  /** The `min()` function. */
  Min,
  /** The `max()` function. */
  Max,
  /** The `clamp()` function. */
  Clamp,
  /** The `round()` function. */
  Round,
  /** The `rem()` function. */
  Rem,
  /** The `mod()` function. */
  Mod,
  /** The `abs()` function. */
  Abs,
  /** The `sign()` function. */
  Sign,
  /** The `hypot()` function. */
  Hypot,
}
export type MathFunction<V> =
  | { readonly kind: MathFunctionKind.Calc; readonly value: Calc<V> }
  | { readonly kind: MathFunctionKind.Min; readonly value: Pinned<Vec<Calc<V>>> }
  | { readonly kind: MathFunctionKind.Max; readonly value: Pinned<Vec<Calc<V>>> }
  | { readonly kind: MathFunctionKind.Clamp; readonly min: Calc<V>; readonly center: Calc<V>; readonly max: Calc<V> }
  | { readonly kind: MathFunctionKind.Round; readonly strategy: RoundingStrategy; readonly value: Calc<V>; readonly interval: Calc<V> }
  | { readonly kind: MathFunctionKind.Rem; readonly dividend: Calc<V>; readonly divisor: Calc<V> }
  | { readonly kind: MathFunctionKind.Mod; readonly dividend: Calc<V>; readonly divisor: Calc<V> }
  | { readonly kind: MathFunctionKind.Abs; readonly value: Calc<V> }
  | { readonly kind: MathFunctionKind.Sign; readonly value: Calc<V> }
  | { readonly kind: MathFunctionKind.Hypot; readonly value: Pinned<Vec<Calc<V>>> };

function mathFunctionEq<V>(self: MathFunction<V>, other: MathFunction<V>, eq: (dimensionPercentage: V, other: V) => boolean): boolean {
  // Bounds only on `V: PartialEq` so `Calc<V>: PartialEq` (above)
  // closes without `CalcValue`.
  switch (self.kind) {
    case MathFunctionKind.Calc:
      if (other.kind === MathFunctionKind.Calc) return calcEq<V>(self.value, other.value, eq);
      break;
    case MathFunctionKind.Min:
      if (other.kind === MathFunctionKind.Min) {
        const a = self.value;
        const b = other.value;
        return isSameList<Calc<V>>(a.all(), b.all(), (x, y) => calcEq(x, y, eq));
      }
      break;
    case MathFunctionKind.Max:
      if (other.kind === MathFunctionKind.Max) {
        const a = self.value;
        const b = other.value;
        return isSameList<Calc<V>>(a.all(), b.all(), (x, y) => calcEq(x, y, eq));
      }
      break;
    case MathFunctionKind.Clamp:
      if (other.kind === MathFunctionKind.Clamp) {
        const { min: a, center: a2, max: a3 } = self;
        const { min: b, center: b2, max: b3 } = other;
        return calcEq<V>(a, b, eq) && calcEq(a2, b2, eq) && calcEq(a3, b3, eq);
      }
      break;
    case MathFunctionKind.Round:
      if (other.kind === MathFunctionKind.Round) {
        const { strategy: as_, value: av, interval: ai } = self;
        const { strategy: bs, value: bv, interval: bi } = other;
        return as_ === bs && calcEq(av, bv, eq) && calcEq(ai, bi, eq);
      }
      break;
    case MathFunctionKind.Rem:
      if (other.kind === MathFunctionKind.Rem) {
        const { dividend: ad, divisor: av } = self;
        const { dividend: bd, divisor: bv } = other;
        return calcEq<V>(ad, bd, eq) && calcEq(av, bv, eq);
      }
      break;
    case MathFunctionKind.Mod:
      if (other.kind === MathFunctionKind.Mod) {
        const { dividend: ad, divisor: av } = self;
        const { dividend: bd, divisor: bv } = other;
        return calcEq<V>(ad, bd, eq) && calcEq(av, bv, eq);
      }
      break;
    case MathFunctionKind.Abs:
      if (other.kind === MathFunctionKind.Abs) return calcEq<V>(self.value, other.value, eq);
      break;
    case MathFunctionKind.Sign:
      if (other.kind === MathFunctionKind.Sign) return calcEq<V>(self.value, other.value, eq);
      break;
    case MathFunctionKind.Hypot:
      if (other.kind === MathFunctionKind.Hypot) {
        const a = self.value;
        const b = other.value;
        return isSameList<Calc<V>>(a.all(), b.all(), (x, y) => calcEq(x, y, eq));
      }
      break;
  }
  return false;
}

function mathFunctionDeepClone<V>(self: MathFunction<V>, clone: (dimensionPercentage: V) => V): MathFunction<V> {
  switch (self.kind) {
    case MathFunctionKind.Calc: {
      const calc = self.value;
      return { kind: MathFunctionKind.Calc, value: calcDeepClone<V>(calc, clone) };
    }
    case MathFunctionKind.Min: {
      const min = self.value;
      return { kind: MathFunctionKind.Min, value: pinned(vecOf(min.all().map(x => calcClone(x, clone)))) };
    }
    case MathFunctionKind.Max: {
      const max = self.value;
      return { kind: MathFunctionKind.Max, value: pinned(vecOf(max.all().map(x => calcClone(x, clone)))) };
    }
    case MathFunctionKind.Clamp: {
      const { min, center, max } = self;
      return {
        kind: MathFunctionKind.Clamp,
        min: calcDeepClone<V>(min, clone),
        center: calcDeepClone<V>(center, clone),
        max: calcDeepClone<V>(max, clone),
      };
    }
    case MathFunctionKind.Round: {
      const { strategy, value, interval } = self;
      return { kind: MathFunctionKind.Round, strategy, value: calcDeepClone<V>(value, clone), interval: calcDeepClone<V>(interval, clone) };
    }
    case MathFunctionKind.Rem: {
      const { dividend, divisor } = self;
      return { kind: MathFunctionKind.Rem, dividend: calcDeepClone<V>(dividend, clone), divisor: calcDeepClone<V>(divisor, clone) };
    }
    case MathFunctionKind.Mod: {
      const { dividend, divisor } = self;
      return { kind: MathFunctionKind.Mod, dividend: calcDeepClone<V>(dividend, clone), divisor: calcDeepClone<V>(divisor, clone) };
    }
    case MathFunctionKind.Abs: {
      const abs = self.value;
      return { kind: MathFunctionKind.Abs, value: calcDeepClone<V>(abs, clone) };
    }
    case MathFunctionKind.Sign: {
      const sign = self.value;
      return { kind: MathFunctionKind.Sign, value: calcDeepClone<V>(sign, clone) };
    }
    case MathFunctionKind.Hypot: {
      const hyp = self.value;
      return { kind: MathFunctionKind.Hypot, value: pinned(vecOf(hyp.all().map(x => calcClone(x, clone)))) };
    }
  }
}

function mathFunctionToCss<
  V,
  OfV extends {
    toCss(dimensionPercentage: V, dest: Pinned<Printer>): true | ThrownPrintErr;
    trySign(dimensionPercentage: V): f32 | null;
    mulF32(dimensionPercentage: V, rhs: f32): V;
    clone(dimensionPercentage: V): V;
  },
>(self: MathFunction<V>, dest: Pinned<Printer>, ofV: OfV): true | ThrownPrintErr {
  switch (self.kind) {
    case MathFunctionKind.Calc: {
      const calc = self.value;
      const result = dest.writeStrString("calc(");
      if (result instanceof ThrownPrintErr) return result;
      const css = calcToCss<V, OfV>(calc, dest, ofV);
      if (css instanceof ThrownPrintErr) return css;
      return dest.writeChar(ch(")"));
    }
    case MathFunctionKind.Min: {
      const args = self.value;
      const result = dest.writeStrString("min(");
      if (result instanceof ThrownPrintErr) return result;
      const destResult = dest.writeCommaSeparated<Pinned<Vec<Calc<V>>>, Calc<V>, Calc<V>>(args, (d, arg) => {
        const css = calcToCss<V, OfV>(arg, d, ofV);
        if (css instanceof ThrownPrintErr) return css;
        return true;
      });
      if (destResult instanceof ThrownPrintErr) return destResult;
      return dest.writeChar(ch(")"));
    }
    case MathFunctionKind.Max: {
      const args = self.value;
      const result = dest.writeStrString("max(");
      if (result instanceof ThrownPrintErr) return result;
      const destResult = dest.writeCommaSeparated<Pinned<Vec<Calc<V>>>, Calc<V>, Calc<V>>(args, (d, arg) => {
        const css = calcToCss<V, OfV>(arg, d, ofV);
        if (css instanceof ThrownPrintErr) return css;
        return true;
      });
      if (destResult instanceof ThrownPrintErr) return destResult;
      return dest.writeChar(ch(")"));
    }
    case MathFunctionKind.Clamp: {
      const { min, center, max } = self;
      const result = dest.writeStrString("clamp(");
      if (result instanceof ThrownPrintErr) return result;
      const css = calcToCss<V, OfV>(min, dest, ofV);
      if (css instanceof ThrownPrintErr) return css;
      const delim = dest.delim(ch(","), false);
      if (delim instanceof ThrownPrintErr) return delim;
      const centerCss = calcToCss<V, OfV>(center, dest, ofV);
      if (centerCss instanceof ThrownPrintErr) return centerCss;
      const destDelim = dest.delim(ch(","), false);
      if (destDelim instanceof ThrownPrintErr) return destDelim;
      const maxCss = calcToCss<V, OfV>(max, dest, ofV);
      if (maxCss instanceof ThrownPrintErr) return maxCss;
      return dest.writeChar(ch(")"));
    }
    case MathFunctionKind.Round: {
      const { strategy, value, interval } = self;
      const result = dest.writeStrString("round(");
      if (result instanceof ThrownPrintErr) return result;
      if (strategy !== RoundingStrategy.Nearest) {
        const css = roundingStrategyToCss(strategy, dest);
        if (css instanceof ThrownPrintErr) return css;
        const delim = dest.delim(ch(","), false);
        if (delim instanceof ThrownPrintErr) return delim;
      }
      const css = calcToCss<V, OfV>(value, dest, ofV);
      if (css instanceof ThrownPrintErr) return css;
      const delim = dest.delim(ch(","), false);
      if (delim instanceof ThrownPrintErr) return delim;
      const intervalCss = calcToCss<V, OfV>(interval, dest, ofV);
      if (intervalCss instanceof ThrownPrintErr) return intervalCss;
      return dest.writeChar(ch(")"));
    }
    case MathFunctionKind.Rem: {
      const { dividend, divisor } = self;
      const result = dest.writeStrString("rem(");
      if (result instanceof ThrownPrintErr) return result;
      const css = calcToCss<V, OfV>(dividend, dest, ofV);
      if (css instanceof ThrownPrintErr) return css;
      const delim = dest.delim(ch(","), false);
      if (delim instanceof ThrownPrintErr) return delim;
      const divisorCss = calcToCss<V, OfV>(divisor, dest, ofV);
      if (divisorCss instanceof ThrownPrintErr) return divisorCss;
      return dest.writeChar(ch(")"));
    }
    case MathFunctionKind.Mod: {
      const { dividend, divisor } = self;
      const result = dest.writeStrString("mod(");
      if (result instanceof ThrownPrintErr) return result;
      const css = calcToCss<V, OfV>(dividend, dest, ofV);
      if (css instanceof ThrownPrintErr) return css;
      const delim = dest.delim(ch(","), false);
      if (delim instanceof ThrownPrintErr) return delim;
      const divisorCss = calcToCss<V, OfV>(divisor, dest, ofV);
      if (divisorCss instanceof ThrownPrintErr) return divisorCss;
      return dest.writeChar(ch(")"));
    }
    case MathFunctionKind.Abs: {
      const v = self.value;
      const result = dest.writeStrString("abs(");
      if (result instanceof ThrownPrintErr) return result;
      const css = calcToCss<V, OfV>(v, dest, ofV);
      if (css instanceof ThrownPrintErr) return css;
      return dest.writeChar(ch(")"));
    }
    case MathFunctionKind.Sign: {
      const v = self.value;
      const result = dest.writeStrString("sign(");
      if (result instanceof ThrownPrintErr) return result;
      const css = calcToCss<V, OfV>(v, dest, ofV);
      if (css instanceof ThrownPrintErr) return css;
      return dest.writeChar(ch(")"));
    }
    case MathFunctionKind.Hypot: {
      const args = self.value;
      const result = dest.writeStrString("hypot(");
      if (result instanceof ThrownPrintErr) return result;
      const destResult = dest.writeCommaSeparated<Pinned<Vec<Calc<V>>>, Calc<V>, Calc<V>>(args, (d, arg) => {
        const css = calcToCss<V, OfV>(arg, d, ofV);
        if (css instanceof ThrownPrintErr) return css;
        return true;
      });
      if (destResult instanceof ThrownPrintErr) return destResult;
      return dest.writeChar(ch(")"));
    }
  }
}

function mathFunctionToCss_Length(self: MathFunction<Length>, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case MathFunctionKind.Calc: {
      const calc = self.value;
      const result = dest.writeStrString("calc(");
      if (result instanceof ThrownPrintErr) return result;
      const css = calcToCss_Length(calc, dest);
      if (css instanceof ThrownPrintErr) return css;
      return dest.writeChar(ch(")"));
    }
    case MathFunctionKind.Min: {
      const args = self.value;
      const result = dest.writeStrString("min(");
      if (result instanceof ThrownPrintErr) return result;
      const destResult = dest.writeCommaSeparated<Pinned<Vec<Calc<Length>>>, Calc<Length>, Calc<Length>>(args, (d, arg) => {
        const css = calcToCss_Length(arg, d);
        if (css instanceof ThrownPrintErr) return css;
        return true;
      });
      if (destResult instanceof ThrownPrintErr) return destResult;
      return dest.writeChar(ch(")"));
    }
    case MathFunctionKind.Max: {
      const args = self.value;
      const result = dest.writeStrString("max(");
      if (result instanceof ThrownPrintErr) return result;
      const destResult = dest.writeCommaSeparated<Pinned<Vec<Calc<Length>>>, Calc<Length>, Calc<Length>>(args, (d, arg) => {
        const css = calcToCss_Length(arg, d);
        if (css instanceof ThrownPrintErr) return css;
        return true;
      });
      if (destResult instanceof ThrownPrintErr) return destResult;
      return dest.writeChar(ch(")"));
    }
    case MathFunctionKind.Clamp: {
      const { min, center, max } = self;
      const result = dest.writeStrString("clamp(");
      if (result instanceof ThrownPrintErr) return result;
      const css = calcToCss_Length(min, dest);
      if (css instanceof ThrownPrintErr) return css;
      const delim = dest.delim(ch(","), false);
      if (delim instanceof ThrownPrintErr) return delim;
      const centerCss = calcToCss_Length(center, dest);
      if (centerCss instanceof ThrownPrintErr) return centerCss;
      const destDelim = dest.delim(ch(","), false);
      if (destDelim instanceof ThrownPrintErr) return destDelim;
      const maxCss = calcToCss_Length(max, dest);
      if (maxCss instanceof ThrownPrintErr) return maxCss;
      return dest.writeChar(ch(")"));
    }
    case MathFunctionKind.Round: {
      const { strategy, value, interval } = self;
      const result = dest.writeStrString("round(");
      if (result instanceof ThrownPrintErr) return result;
      if (strategy !== RoundingStrategy.Nearest) {
        const css = roundingStrategyToCss(strategy, dest);
        if (css instanceof ThrownPrintErr) return css;
        const delim = dest.delim(ch(","), false);
        if (delim instanceof ThrownPrintErr) return delim;
      }
      const css = calcToCss_Length(value, dest);
      if (css instanceof ThrownPrintErr) return css;
      const delim = dest.delim(ch(","), false);
      if (delim instanceof ThrownPrintErr) return delim;
      const intervalCss = calcToCss_Length(interval, dest);
      if (intervalCss instanceof ThrownPrintErr) return intervalCss;
      return dest.writeChar(ch(")"));
    }
    case MathFunctionKind.Rem: {
      const { dividend, divisor } = self;
      const result = dest.writeStrString("rem(");
      if (result instanceof ThrownPrintErr) return result;
      const css = calcToCss_Length(dividend, dest);
      if (css instanceof ThrownPrintErr) return css;
      const delim = dest.delim(ch(","), false);
      if (delim instanceof ThrownPrintErr) return delim;
      const divisorCss = calcToCss_Length(divisor, dest);
      if (divisorCss instanceof ThrownPrintErr) return divisorCss;
      return dest.writeChar(ch(")"));
    }
    case MathFunctionKind.Mod: {
      const { dividend, divisor } = self;
      const result = dest.writeStrString("mod(");
      if (result instanceof ThrownPrintErr) return result;
      const css = calcToCss_Length(dividend, dest);
      if (css instanceof ThrownPrintErr) return css;
      const delim = dest.delim(ch(","), false);
      if (delim instanceof ThrownPrintErr) return delim;
      const divisorCss = calcToCss_Length(divisor, dest);
      if (divisorCss instanceof ThrownPrintErr) return divisorCss;
      return dest.writeChar(ch(")"));
    }
    case MathFunctionKind.Abs: {
      const v = self.value;
      const result = dest.writeStrString("abs(");
      if (result instanceof ThrownPrintErr) return result;
      const css = calcToCss_Length(v, dest);
      if (css instanceof ThrownPrintErr) return css;
      return dest.writeChar(ch(")"));
    }
    case MathFunctionKind.Sign: {
      const v = self.value;
      const result = dest.writeStrString("sign(");
      if (result instanceof ThrownPrintErr) return result;
      const css = calcToCss_Length(v, dest);
      if (css instanceof ThrownPrintErr) return css;
      return dest.writeChar(ch(")"));
    }
    case MathFunctionKind.Hypot: {
      const args = self.value;
      const result = dest.writeStrString("hypot(");
      if (result instanceof ThrownPrintErr) return result;
      const destResult = dest.writeCommaSeparated<Pinned<Vec<Calc<Length>>>, Calc<Length>, Calc<Length>>(args, (d, arg) => {
        const css = calcToCss_Length(arg, d);
        if (css instanceof ThrownPrintErr) return css;
        return true;
      });
      if (destResult instanceof ThrownPrintErr) return destResult;
      return dest.writeChar(ch(")"));
    }
  }
}

function mathFunctionIsCompatible<V>(
  self: MathFunction<V>,
  browsers: Browsers,
  isCompatible: (dimensionPercentage: V, b: Browsers) => boolean,
): boolean {
  switch (self.kind) {
    case MathFunctionKind.Calc: {
      const c = self.value;
      return featureIsCompatible(Feature.CalcFunction, browsers) && calcIsCompatible(c, browsers, isCompatible);
    }
    case MathFunctionKind.Min: {
      const m = self.value;
      return featureIsCompatible(Feature.MinFunction, browsers) && m.all().every(x => calcIsCompatible(x, browsers, isCompatible));
    }
    case MathFunctionKind.Max: {
      const m = self.value;
      return featureIsCompatible(Feature.MaxFunction, browsers) && m.all().every(x => calcIsCompatible(x, browsers, isCompatible));
    }
    case MathFunctionKind.Clamp: {
      const { min, center, max } = self;
      return (
        featureIsCompatible(Feature.ClampFunction, browsers) &&
        calcIsCompatible(min, browsers, isCompatible) &&
        calcIsCompatible(center, browsers, isCompatible) &&
        calcIsCompatible(max, browsers, isCompatible)
      );
    }
    case MathFunctionKind.Round: {
      const { value, interval } = self;
      return (
        featureIsCompatible(Feature.RoundFunction, browsers) &&
        calcIsCompatible(value, browsers, isCompatible) &&
        calcIsCompatible(interval, browsers, isCompatible)
      );
    }
    case MathFunctionKind.Rem: {
      const { dividend, divisor } = self;
      return (
        featureIsCompatible(Feature.RemFunction, browsers) &&
        calcIsCompatible(dividend, browsers, isCompatible) &&
        calcIsCompatible(divisor, browsers, isCompatible)
      );
    }
    case MathFunctionKind.Mod: {
      const { dividend, divisor } = self;
      return (
        featureIsCompatible(Feature.ModFunction, browsers) &&
        calcIsCompatible(dividend, browsers, isCompatible) &&
        calcIsCompatible(divisor, browsers, isCompatible)
      );
    }
    case MathFunctionKind.Abs: {
      const a = self.value;
      return featureIsCompatible(Feature.AbsFunction, browsers) && calcIsCompatible(a, browsers, isCompatible);
    }
    case MathFunctionKind.Sign: {
      const s = self.value;
      return featureIsCompatible(Feature.SignFunction, browsers) && calcIsCompatible(s, browsers, isCompatible);
    }
    case MathFunctionKind.Hypot: {
      const h = self.value;
      return featureIsCompatible(Feature.HypotFunction, browsers) && h.all().every(x => calcIsCompatible(x, browsers, isCompatible));
    }
  }
}

function roundingStrategyFromAsciiCaseInsensitive(ident: Bytes): RoundingStrategy | null {
  return keywords42GetAsciiCaseInsensitive(ident);
}

function roundingStrategyParse(input: Pinned<Parser>): RoundingStrategy {
  return EnumPropertyParse<RoundingStrategy>(input, roundingStrategyFromAsciiCaseInsensitive);
}

function roundingStrategyToCss(self: RoundingStrategy, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<RoundingStrategy>(self, dest, FromFrom);
}

function FromFrom(v: RoundingStrategy): string {
  "use inline";
  switch (v) {
    case RoundingStrategy.Nearest:
      return "nearest";
    case RoundingStrategy.Up:
      return "up";
    case RoundingStrategy.Down:
      return "down";
    default:
      return "to-zero";
  }
}

function arr2<T>(a: T, b: T): Vec<T> {
  return vecOf<T>([a, b]);
}

/** The sign of the step is ignored, and a tie goes up. */
function round(strategy: RoundingStrategy, value: f32, to: f32): f32 {
  const step = Math.fround(numberAbs(+to));
  const v = Math.fround(+value / +step);
  switch (strategy) {
    case RoundingStrategy.Down:
      return Math.fround(+Math.fround(Math.floor(+v)) * +step);
    case RoundingStrategy.Up:
      return Math.fround(+Math.fround(Math.ceil(+v)) * +step);
    case RoundingStrategy.Nearest:
      return Math.fround(+Math.fround(Math.floor(+Math.fround(+v + +Math.fround(0.5)))) * +step);
    default:
      return Math.fround(+Math.fround(Math.trunc(+v)) * +step);
  }
}

function hypot(given: true, a: f32, b: f32): f32 {
  return Math.fround(Math.hypot(+a, +b));
}

function powi2(v: f32): f32 {
  "use inline";
  return Math.fround(numberPowf(+v, +Math.fround(2)));
}

function sqrtf32(v: f32): f32 {
  return Math.fround(Math.sqrt(+v));
}

/**
 * Returns -1.0, 0.0, or 1.0 (NOT Rust's `f32::signum`, which
 * returns ±1.0 for ±0.0).
 */
function stdMathSign(v: f32): f32 {
  "use inline";
  if (v > Math.fround(0)) return Math.fround(1);
  if (v < Math.fround(0)) return Math.fround(-1);
  // preserves ±0.0 / NaN
  return v;
}

function constantFromAsciiCaseInsensitive(ident: Bytes): Constant | null {
  return keywords43GetAsciiCaseInsensitive(ident);
}

function constantParse(input: Pinned<Parser>): Constant {
  return EnumPropertyParse<Constant>(input, constantFromAsciiCaseInsensitive);
}

function constantIntoF32(self: Constant): f32 {
  "use inline";
  switch (self) {
    case Constant.E:
      return floatOf32(0x402df854);
    case Constant.Pi:
      return floatOf32(0x40490fdb);
    case Constant.Infinity:
      return floatOf32(0x7f800000);
    case Constant.NegInfinity:
      return floatOf32(0xff800000);
    default:
      return floatOf32(0x7fc00000);
  }
}

function absf(a: f32): f32 {
  return Math.fround(numberAbs(+a));
}

export function addInternal(self: f32, rhs: f32): f32 {
  return Math.fround(+self + +rhs);
}

export function intoCalc(self: f32): Calc<f32> {
  return { kind: CalcKind.Value, value: boxed<f32>(self) };
}

export function fromCalc(c: Calc<f32>, input: Pinned<Parser>): f32 {
  if (c.kind === CalcKind.Value) return c.value.value;
  if (c.kind === CalcKind.Number) return c.value;
  throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
}

export function angleAddInternal(self: Angle, rhs: Angle): Angle {
  return angleAngleAddInternal(self, rhs);
}

export function angleIntoCalc(self: Angle): Calc<Angle> {
  return { kind: CalcKind.Value, value: boxed<Angle>(self) };
}

export function angleFromCalc(c: Calc<Angle>, input: Pinned<Parser>): Angle {
  "use inline";
  if (c.kind === CalcKind.Value) return c.value.value;
  throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
}

export function cssValuesCalcDimensionPercentageMulF32(self: DimensionPercentage<LengthValue>, rhs: f32): DimensionPercentage<LengthValue> {
  return dimensionPercentageMulF32<LengthValue>(self, rhs, lengthValueMulF32MulF32, cssValuesCalcDimensionPercentageMulF32);
}

export function dimensionPercentageMulF322(self: DimensionPercentage<Angle>, rhs: f32): DimensionPercentage<Angle> {
  return dimensionPercentageMulF32<Angle>(self, rhs, angleMulF32, dimensionPercentageMulF322);
}

export function lengthMulF32(self: Length, rhs: f32): Length {
  return lengthLengthMulF32(self, rhs);
}

function percentageMulF32(self: Percentage, rhs: f32): Percentage {
  return percentagePercentageMulF32(self, rhs);
}

export function timeMulF32(self: Time, rhs: f32): Time {
  return timeTimeMulF32(self, rhs);
}

function cssValuesCalcDimensionPercentagePartialCmp(
  self: DimensionPercentage<LengthValue>,
  rhs: DimensionPercentage<LengthValue>,
): int | null {
  return dimensionPercentagePartialCmp<LengthValue>(self, rhs, lengthValuePartialCmpPartialCmp);
}

function dimensionPercentagePartialCmp2(self: DimensionPercentage<Angle>, rhs: DimensionPercentage<Angle>): int | null {
  return dimensionPercentagePartialCmp<Angle>(self, rhs, anglePartialCmp);
}

export function lengthPartialCmp(self: Length, rhs: Length): int | null {
  "use inline";
  return lengthLengthPartialCmp(self, rhs);
}

function percentagePartialCmp(self: Percentage, rhs: Percentage): int | null {
  "use inline";
  return percentagePercentagePartialCmp(self, rhs);
}

export function timePartialCmp(self: Time, rhs: Time): int | null {
  return timeTimePartialCmp(self, rhs);
}

function cssValuesCalcDimensionPercentageTryFromAngle(a: Angle): DimensionPercentage<LengthValue> | null {
  "use inline";
  return dimensionPercentageTryFromAngle<LengthValue>(a, lengthValueTryFromAngle);
}

function dimensionPercentageTryFromAngle2(a: Angle): DimensionPercentage<Angle> | null {
  "use inline";
  return dimensionPercentageTryFromAngle<Angle>(a, angleTryFromAngle);
}

export function lengthTryFromAngle(given: Angle): Length | null {
  return null;
}

function percentageTryFromAngle(given: Angle): Percentage | null {
  return null;
}

export function timeTryFromAngle(given: Angle): Time | null {
  return null;
}

export function cssValuesCalcDimensionPercentageTrySign(self: DimensionPercentage<LengthValue>): f32 | null {
  return dimensionPercentageTrySign<LengthValue>(self, lengthValueTrySignTrySign, cssValuesCalcDimensionPercentageTrySign);
}

export function dimensionPercentageTrySign2(self: DimensionPercentage<Angle>): f32 | null {
  return dimensionPercentageTrySign<Angle>(self, angleTrySign, dimensionPercentageTrySign2);
}

export function lengthTrySign(self: Length): f32 | null {
  return lengthLengthTrySign(self);
}

function percentageTrySign(self: Percentage): f32 | null {
  "use inline";
  return percentageSign(self);
}

export function timeTrySign(self: Time): f32 | null {
  return timeSign(self);
}

function cssValuesCalcDimensionPercentageTryMapTryMapTryMap148269_Fn(
  self: DimensionPercentage<LengthValue>,
  f: (a: f32) => f32,
): DimensionPercentage<LengthValue> | null {
  "use inline";
  return dimensionPercentageTryMap<LengthValue>(self, f, lengthValueTryMap);
}

function cssValuesCalcDimensionPercentageTryMapTryMapTryMap148280_Fn(
  self: DimensionPercentage<Angle>,
  f: (a: f32) => f32,
): DimensionPercentage<Angle> | null {
  "use inline";
  return dimensionPercentageTryMap<Angle>(self, f, angleTryMap);
}

export function lengthTryMap(self: Length, f: (a: f32) => f32): Length | null {
  "use inline";
  return lengthLengthTryMap(self, f);
}

function percentageTryMap(self: Percentage, f: (a: f32) => f32): Percentage | null {
  "use inline";
  return percentagePercentageTryMap(self, f);
}

export function timeTryMap(self: Time, f: (a: f32) => f32): Time | null {
  "use inline";
  return timeMap(self, f);
}

function percentageTryOp_RoundingStrategyFn(
  self: Percentage,
  rhs: Percentage,
  ctx: RoundingStrategy,
  f: (a: RoundingStrategy, b: f32, c: f32) => f32,
): Percentage | null {
  return percentagePercentageTryOp(self, rhs, ctx, f);
}

function percentageTryOp(self: Percentage, rhs: Percentage, ctx: true, f: (a: true, b: f32, c: f32) => f32): Percentage | null {
  return percentageTryOp_UnitFn(self, rhs, true, f);
}

function cssValuesCalcDimensionPercentageTryOpTryOp148270_RoundingStrategyFn(
  self: DimensionPercentage<LengthValue>,
  rhs: DimensionPercentage<LengthValue>,
  ctx: RoundingStrategy,
  f: (a: RoundingStrategy, b: f32, c: f32) => f32,
): DimensionPercentage<LengthValue> | null {
  if (self.kind === DimensionPercentageKind.Dimension && rhs.kind === DimensionPercentageKind.Dimension) {
    const op = lengthValueTryOp(self.value, rhs.value, ctx, f);
    if (op === null) return null;
    return { kind: DimensionPercentageKind.Dimension, value: op };
  }
  if (self.kind === DimensionPercentageKind.Percentage && rhs.kind === DimensionPercentageKind.Percentage) {
    return { kind: DimensionPercentageKind.Percentage, value: f(ctx, self.value, rhs.value) };
  }
  return null;
}

function cssValuesCalcDimensionPercentageTryOpTryOp148270_UnitFn(
  self: DimensionPercentage<LengthValue>,
  rhs: DimensionPercentage<LengthValue>,
  ctx: true,
  f: (a: true, b: f32, c: f32) => f32,
): DimensionPercentage<LengthValue> | null {
  if (self.kind === DimensionPercentageKind.Dimension && rhs.kind === DimensionPercentageKind.Dimension) {
    const op = lengthValueTryOp_UnitFn(self.value, rhs.value, true, f);
    if (op === null) return null;
    return { kind: DimensionPercentageKind.Dimension, value: op };
  }
  if (self.kind === DimensionPercentageKind.Percentage && rhs.kind === DimensionPercentageKind.Percentage) {
    return { kind: DimensionPercentageKind.Percentage, value: f(true, self.value, rhs.value) };
  }
  return null;
}

function cssValuesCalcDimensionPercentageTryOpTryOp148281_RoundingStrategyFn(
  self: DimensionPercentage<Angle>,
  rhs: DimensionPercentage<Angle>,
  ctx: RoundingStrategy,
  f: (a: RoundingStrategy, b: f32, c: f32) => f32,
): DimensionPercentage<Angle> | null {
  if (self.kind === DimensionPercentageKind.Dimension && rhs.kind === DimensionPercentageKind.Dimension) {
    const op = angleTryOp(self.value, rhs.value, ctx, f);
    if (op === null) return null;
    return { kind: DimensionPercentageKind.Dimension, value: op };
  }
  if (self.kind === DimensionPercentageKind.Percentage && rhs.kind === DimensionPercentageKind.Percentage) {
    return { kind: DimensionPercentageKind.Percentage, value: f(ctx, self.value, rhs.value) };
  }
  return null;
}

function cssValuesCalcDimensionPercentageTryOpTryOp148281_UnitFn(
  self: DimensionPercentage<Angle>,
  rhs: DimensionPercentage<Angle>,
  ctx: true,
  f: (a: true, b: f32, c: f32) => f32,
): DimensionPercentage<Angle> | null {
  if (self.kind === DimensionPercentageKind.Dimension && rhs.kind === DimensionPercentageKind.Dimension) {
    const op = angleTryOp_UnitFn(self.value, rhs.value, true, f);
    if (op === null) return null;
    return { kind: DimensionPercentageKind.Dimension, value: op };
  }
  if (self.kind === DimensionPercentageKind.Percentage && rhs.kind === DimensionPercentageKind.Percentage) {
    return { kind: DimensionPercentageKind.Percentage, value: f(true, self.value, rhs.value) };
  }
  return null;
}

export function lengthTryOp(
  self: Length,
  rhs: Length,
  ctx: RoundingStrategy,
  f: (a: RoundingStrategy, b: f32, c: f32) => f32,
): Length | null {
  "use inline";
  if (self.kind === LengthKind.Value && rhs.kind === LengthKind.Value) {
    const op = lengthValueTryOp(self.value, rhs.value, ctx, f);
    return op !== null ? { kind: LengthKind.Value, value: op } : null;
  }
  return null;
}

export function lengthTryOp_UnitFn(self: Length, rhs: Length, ctx: true, f: (a: true, b: f32, c: f32) => f32): Length | null {
  "use inline";
  if (self.kind === LengthKind.Value && rhs.kind === LengthKind.Value) {
    const op = lengthValueTryOp_UnitFn(self.value, rhs.value, true, f);
    return op !== null ? { kind: LengthKind.Value, value: op } : null;
  }
  return null;
}

export function timeTryOp(self: Time, rhs: Time, ctx: RoundingStrategy, f: (a: RoundingStrategy, b: f32, c: f32) => f32): Time | null {
  if (self.kind === TimeKind.Seconds && rhs.kind === TimeKind.Seconds) {
    return { kind: TimeKind.Seconds, value: f(ctx, self.value, rhs.value) };
  }
  if (self.kind === TimeKind.Milliseconds && rhs.kind === TimeKind.Milliseconds) {
    return { kind: TimeKind.Milliseconds, value: f(ctx, self.value, rhs.value) };
  }
  if (self.kind === TimeKind.Seconds && rhs.kind === TimeKind.Milliseconds) {
    return { kind: TimeKind.Seconds, value: f(ctx, self.value, Math.fround(+rhs.value / +Math.fround(1000))) };
  }
  if (!(self.kind === TimeKind.Milliseconds && rhs.kind === TimeKind.Seconds)) unreachable();
  return { kind: TimeKind.Milliseconds, value: f(ctx, self.value, Math.fround(+rhs.value * +Math.fround(1000))) };
}

export function timeTryOp_UnitFn(self: Time, rhs: Time, ctx: true, f: (a: true, b: f32, c: f32) => f32): Time | null {
  if (self.kind === TimeKind.Seconds && rhs.kind === TimeKind.Seconds) {
    return { kind: TimeKind.Seconds, value: f(true, self.value, rhs.value) };
  }
  if (self.kind === TimeKind.Milliseconds && rhs.kind === TimeKind.Milliseconds) {
    return { kind: TimeKind.Milliseconds, value: f(true, self.value, rhs.value) };
  }
  if (self.kind === TimeKind.Seconds && rhs.kind === TimeKind.Milliseconds) {
    return { kind: TimeKind.Seconds, value: f(true, self.value, Math.fround(+rhs.value / +Math.fround(1000))) };
  }
  if (!(self.kind === TimeKind.Milliseconds && rhs.kind === TimeKind.Seconds)) unreachable();
  return { kind: TimeKind.Milliseconds, value: f(true, self.value, Math.fround(+rhs.value * +Math.fround(1000))) };
}

export function lengthTryOpTo(self: Length, rhs: Length, ctx: true, f: (a: true, b: f32, c: f32) => Angle): Angle | null {
  "use inline";
  if (self.kind === LengthKind.Value && rhs.kind === LengthKind.Value) return lengthValueTryOpTo(self.value, rhs.value, true, f);
  return null;
}

function percentageTryOpTo(self: Percentage, rhs: Percentage, ctx: true, f: (a: true, b: f32, c: f32) => Angle): Angle | null {
  return percentageOpTo(self, rhs, true, f);
}

export function timeTryOpTo(self: Time, rhs: Time, ctx: true, f: (a: true, b: f32, c: f32) => Angle): Angle | null {
  if (self.kind === TimeKind.Seconds && rhs.kind === TimeKind.Seconds) return f(true, self.value, rhs.value);
  if (self.kind === TimeKind.Milliseconds && rhs.kind === TimeKind.Milliseconds) return f(true, self.value, rhs.value);
  if (self.kind === TimeKind.Seconds && rhs.kind === TimeKind.Milliseconds) {
    return f(true, self.value, Math.fround(+rhs.value / +Math.fround(1000)));
  }
  if (!(self.kind === TimeKind.Milliseconds && rhs.kind === TimeKind.Seconds)) unreachable();
  return f(true, self.value, Math.fround(+rhs.value * +Math.fround(1000)));
}

export function dimensionPercentageIsCompatible(self: DimensionPercentage<LengthValue>, b: Browsers): boolean {
  return percentageDimensionPercentageIsCompatible(self, b);
}

function dimensionPercentageParse(input: Pinned<Parser>): DimensionPercentage<Angle> {
  return dimensionPercentageParse_Angle(input);
}

export function dimensionPercentageToCss(self: DimensionPercentage<Angle>, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return percentageDimensionPercentageToCss(self, dest, OfDimensionPercentageAngle, angleToCss);
}

function percentageParse(input: Pinned<Parser>): Percentage {
  return percentagePercentageParse(input);
}

function percentageAddInternal(self: Percentage, rhs: Percentage): Percentage {
  return percentagePercentageAddInternal(self, rhs);
}

function percentageIntoCalc(self: Percentage): Calc<Percentage> {
  return { kind: CalcKind.Value, value: boxed<f32>(self) };
}

function percentageFromCalc(c: Calc<Percentage>, input: Pinned<Parser>): Percentage {
  "use inline";
  if (c.kind === CalcKind.Value) return c.value.value;
  throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
}

export function timeAddInternal(self: Time, rhs: Time): Time {
  return timeTimeAddInternal(self, rhs);
}

export function timeIntoCalc(self: Time): Calc<Time> {
  return { kind: CalcKind.Value, value: boxed<Time>(self) };
}

export function timeFromCalc(c: Calc<Time>, input: Pinned<Parser>): Time {
  "use inline";
  if (c.kind === CalcKind.Value) return c.value.value;
  throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
}

export function lengthAddInternal(self: Length, rhs: Length): Length {
  "use inline";
  return lengthLengthAddInternal(self, rhs);
}

export function lengthIntoCalc(self: Length): Calc<Length> {
  "use inline";
  return lengthLengthIntoCalc(self);
}

export function lengthFromCalc(c: Calc<Length>, input: Pinned<Parser>): Length {
  return { kind: LengthKind.Calc, value: boxed<Calc<Length>>(c) };
}

export function dimensionPercentageCalcValueAddInternalCalcValue(
  self: DimensionPercentage<LengthValue>,
  rhs: DimensionPercentage<LengthValue>,
): DimensionPercentage<LengthValue> {
  "use inline";
  return dimensionPercentageAddInternal<LengthValue, typeof OfLengthValue>(
    self,
    rhs,
    OfLengthValue,
    cssValuesCalcDimensionPercentageTrySign,
  );
}

export function cssValuesCalcDimensionPercentageCalcValueAddInternalCalcValue(
  self: DimensionPercentage<Angle>,
  rhs: DimensionPercentage<Angle>,
): DimensionPercentage<Angle> {
  "use inline";
  return dimensionPercentageAddInternal<Angle, typeof OfAngle2>(self, rhs, OfAngle2, dimensionPercentageTrySign2);
}

export function dimensionPercentageCalcValueIntoCalcValue(self: DimensionPercentage<LengthValue>): Calc<DimensionPercentage<LengthValue>> {
  "use inline";
  return dimensionPercentageIntoCalc<LengthValue>(self);
}

export function cssValuesCalcDimensionPercentageCalcValueIntoCalcValue(self: DimensionPercentage<Angle>): Calc<DimensionPercentage<Angle>> {
  "use inline";
  return dimensionPercentageIntoCalc<Angle>(self);
}

export function dimensionPercentageFromCalcCalcDimensionPercentageLengthValue(
  c: Calc<DimensionPercentage<LengthValue>>,
  input: Pinned<Parser>,
): DimensionPercentage<LengthValue> {
  "use inline";
  return { kind: DimensionPercentageKind.Calc, value: boxed<Calc<DimensionPercentage<LengthValue>>>(c) };
}

export function dimensionPercentageFromCalcCalcDimensionPercentageAngle(
  c: Calc<DimensionPercentage<Angle>>,
  input: Pinned<Parser>,
): DimensionPercentage<Angle> {
  "use inline";
  return { kind: DimensionPercentageKind.Calc, value: boxed<Calc<DimensionPercentage<Angle>>>(c) };
}

export function calcParse_Angle2(input: Pinned<Parser>): Calc<Angle> {
  "use inline";
  return calcParse<Angle, typeof OfAngle2, typeof OfAngle3, typeof OfAngle4>(input, OfAngle2, OfAngle3, OfAngle4);
}

function tryParseAtan2Args_Length2(input: Pinned<Parser>): Angle {
  return tryParseAtan2Args<Length, typeof OfLength2>(input, OfLength2, calcParse_Length2);
}

function tryParseAtan2Args_Time2(input: Pinned<Parser>): Angle {
  return tryParseAtan2Args<Time, typeof OfTime2>(input, OfTime2, calcParse_Time2);
}

export function calcParse_F322(input: Pinned<Parser>): Calc<f32> {
  "use inline";
  return calcParse<f32, typeof OfF322, typeof OfF322, typeof OfF323>(input, OfF322, OfF322, OfF323);
}

export function calcParse_Time2(input: Pinned<Parser>): Calc<Time> {
  "use inline";
  return calcParse<Time, typeof OfTime2, typeof OfTime3, typeof OfTime4>(input, OfTime2, OfTime3, OfTime4);
}

export function calcParse_Length2(input: Pinned<Parser>): Calc<Length> {
  "use inline";
  return calcParse<Length, typeof OfLength2, typeof OfLength3, typeof OfLength4>(input, OfLength2, OfLength3, OfLength4);
}
