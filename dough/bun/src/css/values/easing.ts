"use on demand";
"use among threads";
import { type Bytes, isTextInAnyCase } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { ch, letters } from "dough";
import { eqlCaseInsensitiveAsciiCheckLength } from "../../bun-core/index.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { CssTokenKind, type Parser, type Token } from "../css-parser.ts";
import { ThrownParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import type { Printer } from "../printer.ts";
import { cssIntegerFnsParse, cssNumberFnsParse, cssNumberFnsToCss } from "./number.ts";

const PARSE_TABLE_10: Inline<Lasting<StepPosition[]>, 6> = [0, 1, 2, 3, 0, 1];

export function equalsEasingFunction(easingFunction: EasingFunction, easingFunction2: EasingFunction): boolean {
  switch (easingFunction.kind) {
    case EasingFunctionKind.Linear:
      return easingFunction2.kind === EasingFunctionKind.Linear;
    case EasingFunctionKind.Ease:
      return easingFunction2.kind === EasingFunctionKind.Ease;
    case EasingFunctionKind.EaseIn:
      return easingFunction2.kind === EasingFunctionKind.EaseIn;
    case EasingFunctionKind.EaseOut:
      return easingFunction2.kind === EasingFunctionKind.EaseOut;
    case EasingFunctionKind.EaseInOut:
      return easingFunction2.kind === EasingFunctionKind.EaseInOut;
    case EasingFunctionKind.CubicBezier:
      return easingFunction2.kind === EasingFunctionKind.CubicBezier && easingFunction.value.equals(easingFunction2.value);
    case EasingFunctionKind.Steps:
      return easingFunction2.kind === EasingFunctionKind.Steps && easingFunction.value.equals(easingFunction2.value);
  }
}

/** A CSS [easing function](https://www.w3.org/TR/css-easing-1/#easing-functions). */
export const enum EasingFunctionKind {
  /** A linear easing function. */
  Linear,
  /** Equivalent to `cubic-bezier(0.25, 0.1, 0.25, 1)`. */
  Ease,
  /** Equivalent to `cubic-bezier(0.42, 0, 1, 1)`. */
  EaseIn,
  /** Equivalent to `cubic-bezier(0, 0, 0.58, 1)`. */
  EaseOut,
  /** Equivalent to `cubic-bezier(0.42, 0, 0.58, 1)`. */
  EaseInOut,
  /** A custom cubic Bézier easing function. */
  CubicBezier,
  /** A step easing function. */
  Steps,
}
export type EasingFunction =
  | { readonly kind: EasingFunctionKind.Linear }
  | { readonly kind: EasingFunctionKind.Ease }
  | { readonly kind: EasingFunctionKind.EaseIn }
  | { readonly kind: EasingFunctionKind.EaseOut }
  | { readonly kind: EasingFunctionKind.EaseInOut }
  | { readonly kind: EasingFunctionKind.CubicBezier; readonly value: CubicBezier }
  | { readonly kind: EasingFunctionKind.Steps; readonly value: Steps };

class CubicBezier implements Value {
  constructor(
    /** The x-position of the first point in the curve. */
    readonly x1: f32,
    /** The y-position of the first point in the curve. */
    readonly y1: f32,
    /** The x-position of the second point in the curve. */
    readonly x2: f32,
    /** The y-position of the second point in the curve. */
    readonly y2: f32,
  ) {}

  equals(cubicBezier: CubicBezier): boolean {
    return this.x1 === cubicBezier.x1 && this.y1 === cubicBezier.y1 && this.x2 === cubicBezier.x2 && this.y2 === cubicBezier.y2;
  }
}

class Steps implements Value {
  constructor(
    /** The number of intervals in the function. */
    readonly count: i32,
    /** The step position. */
    readonly position: StepPosition,
  ) {}

  equals(steps: Steps): boolean {
    return this.count === steps.count && this.position === steps.position;
  }
}

const enum EasingKeyword {
  Linear,
  Ease,
  EaseIn,
  EaseOut,
  EaseInOut,
  StepStart,
  StepEnd,
}

export function easingFunctionParse(input: Pinned<Parser>): EasingFunction {
  const location = input.currentSourceLocation();
  const tok = input.next();
  if (tok.kind === CssTokenKind.Ident) {
    const ident = tok.value;
    const e = easingkeywordsGetAsciiCaseInsensitive(ident);
    if (e !== null) {
      switch (e) {
        case EasingKeyword.Linear:
          return { kind: EasingFunctionKind.Linear };
        case EasingKeyword.Ease:
          return { kind: EasingFunctionKind.Ease };
        case EasingKeyword.EaseIn:
          return { kind: EasingFunctionKind.EaseIn };
        case EasingKeyword.EaseOut:
          return { kind: EasingFunctionKind.EaseOut };
        case EasingKeyword.EaseInOut:
          return { kind: EasingFunctionKind.EaseInOut };
        case EasingKeyword.StepStart:
          return { kind: EasingFunctionKind.Steps, value: new Steps(1, StepPosition.Start) };
        default:
          return { kind: EasingFunctionKind.Steps, value: new Steps(1, StepPosition.End) };
      }
    } else {
      throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: ident }));
    }
  }
  const token = tok as Token;
  if (token.kind !== CssTokenKind.Function) throw thrownParseErrorParserError(location.newUnexpectedTokenError(tok));
  const function_ = token.value;
  return input.parseNestedBlock(i => {
    if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("cubic-bezier"))) {
      const parse2 = cssNumberFnsParse(i);
      i.expectComma();
      const parse3 = cssNumberFnsParse(i);
      i.expectComma();
      const parse4 = cssNumberFnsParse(i);
      i.expectComma();
      return {
        kind: EasingFunctionKind.CubicBezier,
        value: new CubicBezier(/* x1 */ parse2, /* y1 */ parse3, /* x2 */ parse4, /* y2 */ cssNumberFnsParse(i)),
      };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("steps"))) {
      const count = cssIntegerFnsParse(i);
      let position: StepPosition;
      try {
        position = i.tryParse<StepPosition>(p => {
          p.expectComma();
          return stepPositionParse(p);
        });
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        position = StepPosition.End;
      }
      return { kind: EasingFunctionKind.Steps, value: new Steps(count, position) };
    }
    throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: function_ }));
  });
}

export function easingFunctionToCss(self: EasingFunction, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case EasingFunctionKind.Linear:
      return dest.writeStrString("linear");
    case EasingFunctionKind.Ease:
      return dest.writeStrString("ease");
    case EasingFunctionKind.EaseIn:
      return dest.writeStrString("ease-in");
    case EasingFunctionKind.EaseOut:
      return dest.writeStrString("ease-out");
    case EasingFunctionKind.EaseInOut:
      return dest.writeStrString("ease-in-out");
    default: {
      if (easingFunctionIsEase(self)) return dest.writeStrString("ease");
      const easingFunction = self as EasingFunction;
      if (
        easingFunction.kind === EasingFunctionKind.CubicBezier &&
        easingFunction.value.equals(
          new CubicBezier(/* x1 */ Math.fround(0.42), /* y1 */ Math.fround(0), /* x2 */ Math.fround(1), /* y2 */ Math.fround(1)),
        )
      ) {
        return dest.writeStrString("ease-in");
      }
      const easingFunction2 = self as EasingFunction;
      if (
        easingFunction2.kind === EasingFunctionKind.CubicBezier &&
        easingFunction2.value.equals(
          new CubicBezier(/* x1 */ Math.fround(0), /* y1 */ Math.fround(0), /* x2 */ Math.fround(0.58), /* y2 */ Math.fround(1)),
        )
      ) {
        return dest.writeStrString("ease-out");
      }
      const easingFunction3 = self as EasingFunction;
      if (
        easingFunction3.kind === EasingFunctionKind.CubicBezier &&
        easingFunction3.value.equals(
          new CubicBezier(/* x1 */ Math.fround(0.42), /* y1 */ Math.fround(0), /* x2 */ Math.fround(0.58), /* y2 */ Math.fround(1)),
        )
      ) {
        return dest.writeStrString("ease-in-out");
      }
      const easingFunction4 = self as EasingFunction;
      switch (easingFunction4.kind) {
        case EasingFunctionKind.CubicBezier: {
          const cb = easingFunction4.value;
          const result = dest.writeStrString("cubic-bezier(");
          if (result instanceof ThrownPrintErr) return result;
          const css = cssNumberFnsToCss(cb.x1, dest);
          if (css instanceof ThrownPrintErr) return css;
          const writeChar = dest.writeChar(ch(","));
          if (writeChar instanceof ThrownPrintErr) return writeChar;
          const css2 = cssNumberFnsToCss(cb.y1, dest);
          if (css2 instanceof ThrownPrintErr) return css2;
          const destWriteChar = dest.writeChar(ch(","));
          if (destWriteChar instanceof ThrownPrintErr) return destWriteChar;
          const css3 = cssNumberFnsToCss(cb.x2, dest);
          if (css3 instanceof ThrownPrintErr) return css3;
          const writeChar2 = dest.writeChar(ch(","));
          if (writeChar2 instanceof ThrownPrintErr) return writeChar2;
          const css4 = cssNumberFnsToCss(cb.y2, dest);
          if (css4 instanceof ThrownPrintErr) return css4;
          return dest.writeChar(ch(")"));
        }
        case EasingFunctionKind.Steps: {
          const steps = easingFunction4.value;
          if (steps.count === 1 && steps.position === StepPosition.Start) return dest.writeStrString("step-start");
          if (steps.count === 1 && steps.position === StepPosition.End) return dest.writeStrString("step-end");
          const result = dest.writeFmt(`steps(${steps.count}`);
          if (result instanceof ThrownPrintErr) return result;
          const delim = dest.delim(ch(","), false);
          if (delim instanceof ThrownPrintErr) return delim;
          const css = stepPositionToCss(steps.position, dest);
          if (css instanceof ThrownPrintErr) return css;
          return dest.writeChar(ch(")"));
        }
        case EasingFunctionKind.Linear:
        case EasingFunctionKind.Ease:
        case EasingFunctionKind.EaseIn:
        case EasingFunctionKind.EaseOut:
        case EasingFunctionKind.EaseInOut:
          unreachable();
      }
      unreachable();
    }
  }
}

const enum StepPositionKeyword {
  Start,
  End,
  JumpNone,
  JumpBoth,
  JumpStart,
  JumpEnd,
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function easingkeywordsGetAsciiCaseInsensitive(key: Bytes): EasingKeyword | null {
  switch (key.length) {
    case 4:
      if (isTextInAnyCase(key, "ease")) return EasingKeyword.Ease;
      break;
    case 6:
      if (isTextInAnyCase(key, "linear")) return EasingKeyword.Linear;
      break;
    case 7:
      if (isTextInAnyCase(key, "ease-in")) return EasingKeyword.EaseIn;
      break;
    case 8:
      if (isTextInAnyCase(key, "ease-out")) return EasingKeyword.EaseOut;
      if (isTextInAnyCase(key, "step-end")) return EasingKeyword.StepEnd;
      break;
    case 10:
      if (isTextInAnyCase(key, "step-start")) return EasingKeyword.StepStart;
      break;
    case 11:
      if (isTextInAnyCase(key, "ease-in-out")) return EasingKeyword.EaseInOut;
      break;
  }
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function steppositionkeywordsGetAsciiCaseInsensitive(key: Bytes): StepPositionKeyword | null {
  switch (key.length) {
    case 3:
      if (isTextInAnyCase(key, "end")) return StepPositionKeyword.End;
      break;
    case 5:
      if (isTextInAnyCase(key, "start")) return StepPositionKeyword.Start;
      break;
    case 8:
      if (isTextInAnyCase(key, "jump-end")) return StepPositionKeyword.JumpEnd;
      break;
    case 9:
      if (isTextInAnyCase(key, "jump-none")) return StepPositionKeyword.JumpNone;
      if (isTextInAnyCase(key, "jump-both")) return StepPositionKeyword.JumpBoth;
      break;
    case 10:
      if (isTextInAnyCase(key, "jump-start")) return StepPositionKeyword.JumpStart;
      break;
  }
  return null;
}

/** Returns whether the given string is a valid easing function name. */
export function easingFunctionIsIdent(s: Bytes): boolean {
  return easingkeywordsGetAsciiCaseInsensitive(s) !== null;
}

/** Returns whether the easing function is equivalent to the `ease` keyword. */
export function easingFunctionIsEase(self: EasingFunction): boolean {
  const holds =
    self.kind === EasingFunctionKind.Ease ||
    (self.kind === EasingFunctionKind.CubicBezier &&
      self.value.equals(
        new CubicBezier(/* x1 */ Math.fround(0.25), /* y1 */ Math.fround(0.1), /* x2 */ Math.fround(0.25), /* y2 */ Math.fround(1)),
      ));
  return holds;
}

function FromFrom(stepPosition: StepPosition): string {
  "use inline";
  switch (stepPosition) {
    case StepPosition.Start:
      return "start";
    case StepPosition.End:
      return "end";
    case StepPosition.JumpNone:
      return "jump-none";
    default:
      return "jump-both";
  }
}

/** A [step position](https://www.w3.org/TR/css-easing-1/#step-position), used within the `steps()` function. */
const enum StepPosition {
  /** The first rise occurs at input progress value of 0. */
  Start,
  /** The last rise occurs at input progress value of 1. */
  End,
  /** All rises occur within the range (0, 1). */
  JumpNone,
  /** The first rise occurs at input progress value of 0 and the last rise occurs at input progress value of 1. */
  JumpBoth,
}

/** Hand-written keyword serializer. */
function stepPositionToCss(self: StepPosition, dest: Pinned<Printer>): true | ThrownPrintErr {
  return dest.writeStrString(FromFrom(self));
}

function stepPositionParse(input: Pinned<Parser>): StepPosition {
  const location = input.currentSourceLocation();
  const ident = input.expectIdent();
  const e = steppositionkeywordsGetAsciiCaseInsensitive(ident);
  if (e !== null) return PARSE_TABLE_10[e];
  throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: ident }));
}
