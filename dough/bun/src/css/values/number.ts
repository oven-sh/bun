"use on demand";
"use among threads";
import { zeros } from "../../../rust/buf.ts";
import { caught } from "../../../rust/core.ts";
import { numberAbs, numberSignum } from "../../../rust/formatting.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { type Parser, dtoaShort, float32, integer, writeWithoutLeadingZero } from "../css-parser.ts";
import { ParserErrorTag, ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import type { Printer } from "../printer.ts";
import type { Angle } from "./angle.ts";
import { type Calc, CalcKind, calcParse_F322 } from "./calc.ts";

export function cssNumberFnsParse(input: Pinned<Parser>): f32 {
  const result = caught(() => input.tryParse<Calc<f32>>(calcParse_F322), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(result instanceof ThrownParseErrorParserError)) {
    const calcValue = result;
    if (calcValue.kind === CalcKind.Value) return calcValue.value.value;
    if (calcValue.kind === CalcKind.Number) {
      // Numbers are always compatible, so they will always compute to a value.
      return calcValue.value;
    }
    throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
  }
  return input.expectNumber();
}

export function cssNumberFnsToCss(this_: f32, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (this_ !== Math.fround(0) && Math.fround(numberAbs(+this_)) < Math.fround(1)) {
    const dtoaBuf = zeros(129);
    const str = dtoaShort(dtoaBuf, this_, 6)[0];
    return writeWithoutLeadingZero(str, dest);
  }
  return float32(this_, dest);
}

export function cssNumberFnsTryFromAngle(given: Angle): f32 | null {
  return null;
}

export function cssNumberFnsSign(this_: f32): f32 {
  "use inline";
  // Spec-faithful: ±0.0 both map to +0.0 — do NOT
  // collapse with `signfns::signF32` / `calc::stdMathSign`.
  if (this_ === Math.fround(0)) return Math.fround(0);
  return Math.fround(numberSignum(+this_));
}

export function cssIntegerFnsParse(input: Pinned<Parser>): i32 {
  "use inline";
  // TODO: calc??
  return input.expectInteger();
}

export function cssIntegerFnsToCss(this_: i32, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return integer(this_, dest);
}
