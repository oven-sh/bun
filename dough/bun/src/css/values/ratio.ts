"use on demand";
"use among threads";
import { ch } from "dough";
import { ThrownPrintErr } from "../../common/records.ts";
import type { Parser } from "../css-parser.ts";
import { ThrownParseErrorParserError, spareParseErrorParserError } from "../error.ts";
import type { Printer } from "../printer.ts";
import { cssNumberFnsParse, cssNumberFnsToCss } from "./number.ts";

/**
 * A CSS [`<ratio>`](https://www.w3.org/TR/css-values-4/#ratios) value,
 * representing the ratio of two numeric values.
 */
export class Ratio implements Value {
  constructor(
    readonly numerator: f32,
    readonly denominator: f32,
  ) {}

  equals(ratio: Ratio): boolean {
    return this.numerator === ratio.numerator && this.denominator === ratio.denominator;
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = cssNumberFnsToCss(this.numerator, dest);
    if (result instanceof ThrownPrintErr) return result;
    if (this.denominator !== Math.fround(1)) {
      const delim = dest.delim(ch("/"), true);
      if (delim instanceof ThrownPrintErr) return delim;
      const css = cssNumberFnsToCss(this.denominator, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  addF32(other: f32): Ratio {
    "use inline";
    return new Ratio(Math.fround(+this.numerator + +other), this.denominator);
  }
}

export function ratioParse(input: Pinned<Parser>): Ratio {
  const first = cssNumberFnsParse(input);
  let result: true | ThrownParseErrorParserError;
  try {
    input.tryParseAParserVoid(i => {
      i.expectDelim(ch("/"));
    });
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result = e;
  }
  const second = !(result instanceof ThrownParseErrorParserError) ? cssNumberFnsParse(input) : Math.fround(1);
  return new Ratio(first, second);
}

/** Parses a ratio where both operands are required. */
export function ratioParseRequired(input: Pinned<Parser>): Ratio {
  "use inline";
  const first = cssNumberFnsParse(input);
  input.expectDelim(ch("/"));
  const second = cssNumberFnsParse(input);
  return new Ratio(first, second);
}
