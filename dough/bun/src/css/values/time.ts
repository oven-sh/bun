"use on demand";
"use among threads";
import { bytesOf32 } from "../../../rust/buf.ts";
import { caught, unreachable } from "../../../rust/core.ts";
import { int, letters } from "dough";
import { eqlCaseInsensitiveAsciiCheckLength } from "../../bun-core/index.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { CssTokenKind, type Parser, type Token } from "../css-parser.ts";
import { ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import { f32DeepClone, f32Eql, f32Hash, partialCmpF32, timeParse as genericsTimeParse } from "../generics.ts";
import type { Printer } from "../printer.ts";
import type { Angle } from "./angle.ts";
import {
  type Calc,
  CalcKind,
  type RoundingStrategy,
  calcParse_Time2,
  timeAddInternal as calcTimeAddInternal,
  timeFromCalc,
  timeIntoCalc,
  timeMulF32 as calcTimeMulF32,
  timePartialCmp as calcTimePartialCmp,
  timeTryFromAngle,
  timeTryMap,
  timeTryOp,
  timeTryOpTo,
  timeTryOp_UnitFn,
  timeTrySign,
} from "./calc.ts";
import { cssNumberFnsSign, cssNumberFnsToCss } from "./number.ts";
import type { Wyhash } from "../../wyhash/index.ts";

export function equalsTime(time: Time, time2: Time): boolean {
  switch (time.kind) {
    case TimeKind.Seconds:
      return time2.kind === TimeKind.Seconds && time.value === time2.value;
    case TimeKind.Milliseconds:
      return time2.kind === TimeKind.Milliseconds && time.value === time2.value;
  }
}

export function timeEql(self: Time, other: Time): boolean {
  "use inline";
  if (self.kind === TimeKind.Seconds && other.kind === TimeKind.Seconds) return f32Eql(self.value, other.value);
  if (self.kind === TimeKind.Milliseconds && other.kind === TimeKind.Milliseconds) return f32Eql(self.value, other.value);
  return false;
}

export function timeHash(self: Time, hasher: Pinned<Wyhash>): void {
  "use inline";
  if (self.kind === TimeKind.Seconds) {
    const f0 = self.value;
    hasher.update(bytesOf32(0));
    f32Hash(f0, hasher);
    return;
  }
  const f0 = self.value;
  hasher.update(bytesOf32(1));
  f32Hash(f0, hasher);
}

export function timeDeepClone(self: Time): Time {
  "use inline";
  if (self.kind === TimeKind.Seconds) return { kind: TimeKind.Seconds, value: f32DeepClone(self.value) };
  return { kind: TimeKind.Milliseconds, value: f32DeepClone(self.value) };
}

/**
 * A CSS [`<time>`](https://www.w3.org/TR/css-values-4/#time) value, in either
 * seconds or milliseconds.
 *
 * Time values may be explicit or computed by `calc()`, but are always stored and serialized
 * as their computed value.
 */
export const enum TimeKind {
  /** A time in seconds. */
  Seconds = 1,
  /** A time in milliseconds. */
  Milliseconds,
}
export type Time = { readonly kind: TimeKind.Seconds; readonly value: f32 } | { readonly kind: TimeKind.Milliseconds; readonly value: f32 };

export function timeParse(input: Pinned<Parser>): Time {
  const result = caught(() => input.tryParse<Calc<Time>>(calcParse_Time2), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(result instanceof ThrownParseErrorParserError)) {
    const vv = result;
    if (vv.kind === CalcKind.Value) {
      // Time is always compatible, so they will always compute to a value.
      return vv.value.value;
    }
    throw thrownParseErrorParserError(input.newErrorForNextToken());
  }
  const location = input.currentSourceLocation();
  const token = input.next();
  if (token.kind === CssTokenKind.Dimension) {
    const dim = token.value;
    if (eqlCaseInsensitiveAsciiCheckLength(letters("s"), dim.unit)) return { kind: TimeKind.Seconds, value: dim.num.value };
    if (eqlCaseInsensitiveAsciiCheckLength(letters("ms"), dim.unit)) return { kind: TimeKind.Milliseconds, value: dim.num.value };
    throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: dim.unit }));
  }
  throw thrownParseErrorParserError(location.newUnexpectedTokenError(token));
}

export function timeToCss(self: Time, dest: Pinned<Printer>): true | ThrownPrintErr {
  // 0.1s is shorter than 100ms
  // anything smaller is longer
  if (self.kind === TimeKind.Seconds) {
    const s = self.value;
    if (s > Math.fround(0) && s < Math.fround(0.1)) {
      const result = cssNumberFnsToCss(Math.fround(+s * +Math.fround(1000)), dest);
      if (result instanceof ThrownPrintErr) return result;
      const writeStrString = dest.writeStrString("ms");
      if (writeStrString instanceof ThrownPrintErr) return writeStrString;
    } else {
      const result = cssNumberFnsToCss(s, dest);
      if (result instanceof ThrownPrintErr) return result;
      const writeStrString = dest.writeStrString("s");
      if (writeStrString instanceof ThrownPrintErr) return writeStrString;
    }
  } else {
    const ms = self.value;
    if (ms === Math.fround(0) || ms >= Math.fround(100)) {
      const result = cssNumberFnsToCss(Math.fround(+ms / +Math.fround(1000)), dest);
      if (result instanceof ThrownPrintErr) return result;
      const writeStrString = dest.writeStrString("s");
      if (writeStrString instanceof ThrownPrintErr) return writeStrString;
    } else {
      const result = cssNumberFnsToCss(ms, dest);
      if (result instanceof ThrownPrintErr) return result;
      const writeStrString = dest.writeStrString("ms");
      if (writeStrString instanceof ThrownPrintErr) return writeStrString;
    }
  }
  return true;
}

export function timeIsZero(self: Time): boolean {
  "use inline";
  if (self.kind === TimeKind.Seconds) return self.value === Math.fround(0);
  return self.value === Math.fround(0);
}

/** Returns the time in milliseconds. */
function timeToMs(self: Time): f32 {
  "use inline";
  if (self.kind === TimeKind.Seconds) return Math.fround(+self.value * +Math.fround(1000));
  return self.value;
}

export function timeTryFromToken(token: Token): Time | null {
  if (token.kind === CssTokenKind.Dimension) {
    const dim = token.value;
    const n = dim.unit;
    if (eqlCaseInsensitiveAsciiCheckLength(n, letters("s"))) return { kind: TimeKind.Seconds, value: dim.num.value };
    if (eqlCaseInsensitiveAsciiCheckLength(n, letters("ms"))) return { kind: TimeKind.Milliseconds, value: dim.num.value };
    return null;
  }
  return null;
}

export function timeMulF32(self: Time, other: f32): Time {
  if (self.kind === TimeKind.Seconds) return { kind: TimeKind.Seconds, value: Math.fround(+self.value * +other) };
  return { kind: TimeKind.Milliseconds, value: Math.fround(+self.value * +other) };
}

export function timeAddInternal(self: Time, other: Time): Time {
  return timeAdd(self, other);
}

function timeAdd(self: Time, other: Time): Time {
  "use inline";
  return timeOp(self, other, (a, b) => Math.fround(+a + +b));
}

export function timePartialCmp(self: Time, other: Time): int | null {
  return partialCmpF32(timeToMs(self), timeToMs(other));
}

export function timeMap(self: Time, mapFn: (a: f32) => f32): Time {
  "use inline";
  if (self.kind === TimeKind.Seconds) return { kind: TimeKind.Seconds, value: mapFn(self.value) };
  return { kind: TimeKind.Milliseconds, value: mapFn(self.value) };
}

export function timeSign(self: Time): f32 {
  if (self.kind === TimeKind.Seconds) return cssNumberFnsSign(self.value);
  return cssNumberFnsSign(self.value);
}

function timeOp(self: Time, other: Time, opFn: (a: f32, b: f32) => f32): Time {
  if (self.kind === TimeKind.Seconds && other.kind === TimeKind.Seconds) {
    return { kind: TimeKind.Seconds, value: opFn(self.value, other.value) };
  }
  if (self.kind === TimeKind.Milliseconds && other.kind === TimeKind.Milliseconds) {
    return { kind: TimeKind.Milliseconds, value: opFn(self.value, other.value) };
  }
  if (self.kind === TimeKind.Seconds && other.kind === TimeKind.Milliseconds) {
    return { kind: TimeKind.Seconds, value: opFn(self.value, Math.fround(+other.value / +Math.fround(1000))) };
  }
  if (!(self.kind === TimeKind.Milliseconds && other.kind === TimeKind.Seconds)) unreachable();
  return { kind: TimeKind.Milliseconds, value: opFn(self.value, Math.fround(+other.value * +Math.fround(1000))) };
}

export class OfTime2 {
  static intoCalc(time: Time): Calc<Time> {
    "use inline";
    return timeIntoCalc(time);
  }

  static addInternal(time: Time, rhs: Time): Time {
    "use inline";
    return calcTimeAddInternal(time, rhs);
  }

  static fromCalc(c: Calc<Time>, input: Pinned<Parser>): Time {
    "use inline";
    return timeFromCalc(c, input);
  }

  static trySign(time: Time): f32 | null {
    "use inline";
    return timeTrySign(time);
  }

  static tryMap(time: Time, f: (a: f32) => f32): Time | null {
    "use inline";
    return timeTryMap(time, f);
  }

  static mulF32(time: Time, rhs: f32): Time {
    "use inline";
    return calcTimeMulF32(time, rhs);
  }

  static parse(input: Pinned<Parser>): Time {
    "use inline";
    return genericsTimeParse(input);
  }

  static tryOpTo(time: Time, rhs: Time, ctx: true, f: (a: true, b: f32, c: f32) => Angle): Angle | null {
    "use inline";
    return timeTryOpTo(time, rhs, ctx, f);
  }

  static tryOp(time: Time, rhs: Time, ctx: RoundingStrategy, f: (a: RoundingStrategy, b: f32, c: f32) => f32): Time | null {
    "use inline";
    return timeTryOp(time, rhs, ctx, f);
  }
}

export class OfTime3 {
  static tryFromAngle(given: Angle): Time | null {
    "use inline";
    return timeTryFromAngle(given);
  }

  static tryMap(time: Time, f: (a: f32) => f32): Time | null {
    "use inline";
    return timeTryMap(time, f);
  }

  static trySign(time: Time): f32 | null {
    "use inline";
    return timeTrySign(time);
  }

  static partialCmp(time: Time, rhs: Time): int | null {
    "use inline";
    return calcTimePartialCmp(time, rhs);
  }
}

export class OfTime4 {
  static tryOp(time: Time, rhs: Time, ctx: true, f: (a: true, b: f32, c: f32) => f32): Time | null {
    "use inline";
    return timeTryOp_UnitFn(time, rhs, ctx, f);
  }
}
