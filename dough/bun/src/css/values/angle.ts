"use on demand";
"use among threads";
import { bytesOf32 } from "../../../rust/buf.ts";
import { bytesNear } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { floatOf32, int, letters } from "dough";
import { eqlCaseInsensitiveAsciiCheckLength } from "../../bun-core/index.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { CssTokenKind, type Parser, type Token, f32LengthWith5Digits, serializeDimension } from "../css-parser.ts";
import { ParserErrorTag, ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import { f32DeepClone, f32Hash, partialCmpF32 } from "../generics.ts";
import type { Printer } from "../printer.ts";
import {
  type Calc,
  CalcKind,
  type RoundingStrategy,
  angleAddInternal as calcAngleAddInternal,
  angleFromCalc,
  angleIntoCalc,
  calcParse_Angle2,
} from "./calc.ts";
import {
  angleIsZero as lengthAngleIsZero,
  angleMulF32 as lengthAngleMulF32,
  angleParse as lengthAngleParse,
  anglePartialCmp as lengthAnglePartialCmp,
  angleToCss as lengthAngleToCss,
  angleTryAdd as lengthAngleTryAdd,
  angleTryFromAngle,
  angleTryMap,
  angleTryOp,
  angleTryOp_UnitFn,
  angleTrySign,
} from "./length.ts";
import { cssNumberFnsSign, cssNumberFnsToCss } from "./number.ts";
import type { Wyhash } from "../../wyhash/index.ts";

export function angleClone(self: Angle): Angle {
  return self;
}

export function angleEqPartialEq(self: Angle, other: Angle): boolean {
  return equalsAngle(self, other);
}

export function equalsAngle(angle: Angle, angle2: Angle): boolean {
  switch (angle.kind) {
    case AngleKind.Deg:
      return angle2.kind === AngleKind.Deg && angle.value === angle2.value;
    case AngleKind.Rad:
      return angle2.kind === AngleKind.Rad && angle.value === angle2.value;
    case AngleKind.Grad:
      return angle2.kind === AngleKind.Grad && angle.value === angle2.value;
    case AngleKind.Turn:
      return angle2.kind === AngleKind.Turn && angle.value === angle2.value;
  }
}

export function angleDeepClone(self: Angle): Angle {
  switch (self.kind) {
    case AngleKind.Deg:
      return { kind: AngleKind.Deg, value: f32DeepClone(self.value) };
    case AngleKind.Rad:
      return { kind: AngleKind.Rad, value: f32DeepClone(self.value) };
    case AngleKind.Grad:
      return { kind: AngleKind.Grad, value: f32DeepClone(self.value) };
    case AngleKind.Turn:
      return { kind: AngleKind.Turn, value: f32DeepClone(self.value) };
  }
}

export function angleHash(self: Angle, hasher: Pinned<Wyhash>): void {
  switch (self.kind) {
    case AngleKind.Deg: {
      const f0 = self.value;
      hasher.update(bytesOf32(0));
      f32Hash(f0, hasher);
      return;
    }
    case AngleKind.Rad: {
      const f0 = self.value;
      hasher.update(bytesOf32(1));
      f32Hash(f0, hasher);
      return;
    }
    case AngleKind.Grad: {
      const f0 = self.value;
      hasher.update(bytesOf32(2));
      f32Hash(f0, hasher);
      return;
    }
    case AngleKind.Turn: {
      const f0 = self.value;
      hasher.update(bytesOf32(3));
      f32Hash(f0, hasher);
      return;
    }
  }
}

/**
 * A CSS [`<angle>`](https://www.w3.org/TR/css-values-4/#angles) value.
 *
 * Angles may be explicit or computed by `calc()`, but are always stored and serialized
 * as their computed value.
 */
export const enum AngleKind {
  /** An angle in degrees. There are 360 degrees in a full circle. */
  Deg = 1,
  /** An angle in radians. There are 2π radians in a full circle. */
  Rad,
  /** An angle in gradians. There are 400 gradians in a full circle. */
  Grad = 4,
  /** An angle in turns. There is 1 turn in a full circle. */
  Turn = 8,
}
export type Angle =
  | { readonly kind: AngleKind.Deg; readonly value: f32 }
  | { readonly kind: AngleKind.Rad; readonly value: f32 }
  | { readonly kind: AngleKind.Grad; readonly value: f32 }
  | { readonly kind: AngleKind.Turn; readonly value: f32 };

export function angleParse(input: Pinned<Parser>): Angle {
  return angleParseInternal(input, false);
}

function angleParseInternal(input: Pinned<Parser>, allowUnitlessZero: boolean): Angle {
  const result = caught(() => input.tryParse<Calc<Angle>>(calcParse_Angle2), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(result instanceof ThrownParseErrorParserError)) {
    const calcValue = result;
    if (calcValue.kind === CalcKind.Value) {
      // Angles are always compatible, so they will always compute to a value.
      return calcValue.value.value;
    }
    throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
  }
  const location = input.currentSourceLocation();
  const token = input.next();
  if (token.kind === CssTokenKind.Dimension) {
    const dim = token.value;
    const value = dim.num.value;
    const unit = dim.unit;
    if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("deg"))) return { kind: AngleKind.Deg, value };
    if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("grad"))) return { kind: AngleKind.Grad, value };
    if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("turn"))) return { kind: AngleKind.Turn, value };
    if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("rad"))) return { kind: AngleKind.Rad, value };
    throw thrownParseErrorParserError(location.newUnexpectedTokenError(token));
  }
  if (token.kind === CssTokenKind.Number) {
    const num = token.value;
    if (num.value === Math.fround(0) && allowUnitlessZero) return angleZero();
  }
  throw thrownParseErrorParserError(location.newUnexpectedTokenError(token));
}

export function angleParseWithUnitlessZero(input: Pinned<Parser>): Angle {
  return angleParseInternal(input, true);
}

export function angleToCss(self: Angle, dest: Pinned<Printer>): true | ThrownPrintErr {
  let value: f32;
  let unit: string;
  switch (self.kind) {
    case AngleKind.Deg:
      value = self.value;
      unit = "deg";
      break;
    case AngleKind.Grad:
      value = self.value;
      unit = "grad";
      break;
    case AngleKind.Rad: {
      const val = self.value;
      const deg = angleToDegrees(self);
      // We print 5 digits of precision by default.
      // Switch to degrees if length is smaller than rad.
      if (f32LengthWith5Digits(deg) < f32LengthWith5Digits(val)) {
        value = deg;
        unit = "deg";
      } else {
        value = val;
        unit = "rad";
      }
      break;
    }
    case AngleKind.Turn:
      value = self.value;
      unit = "turn";
      break;
  }
  return serializeDimension(value, bytesNear(unit), dest);
}

export function angleToCssWithUnitlessZero(self: Angle, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (angleIsZero(self)) {
    const v = Math.fround(0);
    return cssNumberFnsToCss(v, dest);
  }
  return angleToCss(self, dest);
}

export function angleTryFromToken(token: Token): Angle | null {
  if (token.kind === CssTokenKind.Dimension) {
    const dimension = token.value;
    const value = dimension.num.value;
    const unit = dimension.unit;
    if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("deg"))) return { kind: AngleKind.Deg, value };
    if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("grad"))) return { kind: AngleKind.Grad, value };
    if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("turn"))) return { kind: AngleKind.Turn, value };
    if (eqlCaseInsensitiveAsciiCheckLength(unit, letters("rad"))) return { kind: AngleKind.Rad, value };
    return null;
  }
  return null;
}

/** Returns the angle in radians. */
export function angleToRadians(self: Angle): f32 {
  switch (self.kind) {
    case AngleKind.Deg: {
      const deg = self.value;
      return Math.fround(+deg * +RAD_PER_DEG);
    }
    case AngleKind.Rad:
      return self.value;
    case AngleKind.Grad: {
      const grad = self.value;
      return Math.fround(+Math.fround(+Math.fround(+grad * +Math.fround(180)) / +Math.fround(200)) * +RAD_PER_DEG);
    }
    case AngleKind.Turn: {
      const turn = self.value;
      return Math.fround(+Math.fround(+turn * +Math.fround(360)) * +RAD_PER_DEG);
    }
  }
}

const RAD_PER_DEG: f32 = Math.fround(+floatOf32(0x40490fdb) / +Math.fround(180));

/** Returns the angle in degrees. */
export function angleToDegrees(self: Angle): f32 {
  switch (self.kind) {
    case AngleKind.Deg:
      return self.value;
    case AngleKind.Rad: {
      const rad = self.value;
      return Math.fround(+rad * +DEG_PER_RAD);
    }
    case AngleKind.Grad: {
      const grad = self.value;
      return Math.fround(+Math.fround(+grad * +Math.fround(180)) / +Math.fround(200));
    }
    case AngleKind.Turn: {
      const turn = self.value;
      return Math.fround(+turn * +Math.fround(360));
    }
  }
}

const DEG_PER_RAD: f32 = Math.fround(+Math.fround(180) / +floatOf32(0x40490fdb));

function angleZero(): Angle {
  return { kind: AngleKind.Deg, value: Math.fround(0) };
}

export function angleIsZero(self: Angle): boolean {
  let v: f32;
  switch (self.kind) {
    case AngleKind.Deg:
      v = self.value;
      break;
    case AngleKind.Rad:
      v = self.value;
      break;
    case AngleKind.Grad:
      v = self.value;
      break;
    case AngleKind.Turn:
      v = self.value;
      break;
  }
  return v === Math.fround(0);
}

export function angleMap(self: Angle, opfn: (a: f32) => f32): Angle {
  switch (self.kind) {
    case AngleKind.Deg: {
      const deg = self.value;
      return { kind: AngleKind.Deg, value: opfn(deg) };
    }
    case AngleKind.Rad: {
      const rad = self.value;
      return { kind: AngleKind.Rad, value: opfn(rad) };
    }
    case AngleKind.Grad: {
      const grad = self.value;
      return { kind: AngleKind.Grad, value: opfn(grad) };
    }
    case AngleKind.Turn: {
      const turn = self.value;
      return { kind: AngleKind.Turn, value: opfn(turn) };
    }
  }
}

export function angleAddInternal(self: Angle, other: Angle): Angle {
  return angleAdd(self, other);
}

function angleAdd(self: Angle, rhs: Angle): Angle {
  "use inline";
  return angleOp(self, rhs, true, (given, a, b) => Math.fround(+a + +b));
}

export function angleTryAdd(self: Angle, rhs: Angle): Angle | null {
  "use inline";
  return { kind: AngleKind.Deg, value: Math.fround(+angleToDegrees(self) + +angleToDegrees(rhs)) };
}

export function angleMulF32(self: Angle, other: f32): Angle {
  // return Angle.op(&this, &other, Angle.mulF32);
  switch (self.kind) {
    case AngleKind.Deg:
      return { kind: AngleKind.Deg, value: Math.fround(+self.value * +other) };
    case AngleKind.Rad:
      return { kind: AngleKind.Rad, value: Math.fround(+self.value * +other) };
    case AngleKind.Grad:
      return { kind: AngleKind.Grad, value: Math.fround(+self.value * +other) };
    case AngleKind.Turn:
      return { kind: AngleKind.Turn, value: Math.fround(+self.value * +other) };
  }
}

export function anglePartialCmp(self: Angle, other: Angle): int | null {
  "use inline";
  return partialCmpF32(angleToDegrees(self), angleToDegrees(other));
}

function angleOp(self: Angle, other: Angle, ctx: true, opFn: (a: true, b: f32, c: f32) => f32): Angle {
  // PERF: not sure if this is faster
  if (self.kind === AngleKind.Deg && other.kind === AngleKind.Deg) {
    return { kind: AngleKind.Deg, value: opFn(true, self.value, other.value) };
  }
  if (self.kind === AngleKind.Rad && other.kind === AngleKind.Rad) {
    return { kind: AngleKind.Rad, value: opFn(true, self.value, other.value) };
  }
  if (self.kind === AngleKind.Grad && other.kind === AngleKind.Grad) {
    return { kind: AngleKind.Grad, value: opFn(true, self.value, other.value) };
  }
  if (self.kind === AngleKind.Turn && other.kind === AngleKind.Turn) {
    return { kind: AngleKind.Turn, value: opFn(true, self.value, other.value) };
  }
  return { kind: AngleKind.Deg, value: opFn(true, angleToDegrees(self), angleToDegrees(other)) };
}

export function angleSign(self: Angle): f32 {
  "use inline";
  return cssNumberFnsSign(self.value);
}

export function angleEql(self: Angle, other: Angle): boolean {
  "use inline";
  // NOT structural variant comparison: Deg(180) eql Rad(PI) eql Turn(0.5).
  return angleToDegrees(self) === angleToDegrees(other);
}

export class OfAngle2 {
  static clone(self: Angle): Angle {
    "use inline";
    return self;
  }

  static eq(self: Angle, other: Angle): boolean {
    "use inline";
    return angleEqPartialEq(self, other);
  }

  static intoCalc(angle: Angle): Calc<Angle> {
    "use inline";
    return angleIntoCalc(angle);
  }

  static addInternal(angle: Angle, rhs: Angle): Angle {
    "use inline";
    return calcAngleAddInternal(angle, rhs);
  }

  static fromCalc(c: Calc<Angle>, input: Pinned<Parser>): Angle {
    "use inline";
    return angleFromCalc(c, input);
  }

  static tryAdd(angle: Angle, rhs: Angle): Angle | null {
    "use inline";
    return lengthAngleTryAdd(angle, rhs);
  }

  static trySign(angle: Angle): f32 | null {
    "use inline";
    return angleTrySign(angle);
  }

  static tryMap(angle: Angle, f: (a: f32) => f32): Angle | null {
    "use inline";
    return angleTryMap(angle, f);
  }

  static mulF32(angle: Angle, rhs: f32): Angle {
    "use inline";
    return lengthAngleMulF32(angle, rhs);
  }

  static parse(input: Pinned<Parser>): Angle {
    "use inline";
    return lengthAngleParse(input);
  }

  static toCss(angle: Angle, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return lengthAngleToCss(angle, dest);
  }

  static isZero(angle: Angle): boolean {
    "use inline";
    return lengthAngleIsZero(angle);
  }

  static tryOp(angle: Angle, rhs: Angle, ctx: RoundingStrategy, f: (a: RoundingStrategy, b: f32, c: f32) => f32): Angle | null {
    "use inline";
    return angleTryOp(angle, rhs, ctx, f);
  }
}

export class OfAngle3 {
  static tryFromAngle(a: Angle): Angle | null {
    "use inline";
    return angleTryFromAngle(a);
  }

  static tryMap(angle: Angle, f: (a: f32) => f32): Angle | null {
    "use inline";
    return angleTryMap(angle, f);
  }

  static trySign(angle: Angle): f32 | null {
    "use inline";
    return angleTrySign(angle);
  }

  static partialCmp(angle: Angle, rhs: Angle): int | null {
    "use inline";
    return lengthAnglePartialCmp(angle, rhs);
  }
}

export class OfAngle4 {
  static tryOp(angle: Angle, rhs: Angle, ctx: true, f: (a: true, b: f32, c: f32) => f32): Angle | null {
    "use inline";
    return angleTryOp_UnitFn(angle, rhs, ctx, f);
  }
}
