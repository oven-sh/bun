"use on demand";
"use among threads";
import { ThrownPrintErr } from "../../common/records.ts";
import type { Parser } from "../css-parser.ts";
import type { Printer } from "../printer.ts";
import { cssNumberFnsToCss } from "./number.ts";
import { NumberOrPercentageKind, numberOrPercentageParse } from "./percentage.ts";

/**
 * A CSS [`<alpha-value>`](https://www.w3.org/TR/css-color-4/#typedef-alpha-value),
 * used to represent opacity.
 *
 * Parses either a `<number>` or `<percentage>`, but is always stored and serialized as a number.
 */
export type AlphaValue = f32;

export function alphaValueParse(input: Pinned<Parser>): AlphaValue {
  "use inline";
  const val = numberOrPercentageParse(input);
  const final_ = val.kind === NumberOrPercentageKind.Percentage ? val.value : val.value;
  return final_;
}

export function alphaValueToCss(self: AlphaValue, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return cssNumberFnsToCss(self, dest);
}
