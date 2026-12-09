"use on demand";
"use among threads";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { letters } from "dough";
import { ThrownPrintErr } from "../../common/records.ts";
import { CssTokenKind, type Parser, type ParserOptions } from "../css-parser.ts";
import { ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import type { Printer } from "../printer.ts";
import { LineStyle, lineStyleParse, lineStyleToCss } from "./border.ts";

export function equalsOutlineStyle(outlineStyle: OutlineStyle, outlineStyle2: OutlineStyle): boolean {
  switch (outlineStyle.kind) {
    case OutlineStyleKind.Auto:
      return outlineStyle2.kind === OutlineStyleKind.Auto;
    case OutlineStyleKind.LineStyle:
      return outlineStyle2.kind === OutlineStyleKind.LineStyle && outlineStyle.value === outlineStyle2.value;
  }
}

function outlineStyleEq(self: OutlineStyle, other: OutlineStyle): boolean {
  return equalsOutlineStyle(self, other);
}

function outlineStyleNe(self: OutlineStyle, other: OutlineStyle): boolean {
  return !equalsOutlineStyle(self, other);
}

export function outlineStyleParse(input: Pinned<Parser>): OutlineStyle {
  let result: OutlineStyle | ThrownParseErrorParserError;
  try {
    result = input.tryParse<OutlineStyle>(p => {
      const loc = p.currentSourceLocation();
      const id = p.expectIdent();
      if (eqIgnoreAsciiCase(id, letters("auto"))) return { kind: OutlineStyleKind.Auto };
      throw thrownParseErrorParserError(loc.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: id }));
    });
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result = e;
  }
  if (!(result instanceof ThrownParseErrorParserError)) return result;
  return { kind: OutlineStyleKind.LineStyle, value: lineStyleParse(input) };
}

export function outlineStyleParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): OutlineStyle {
  return outlineStyleParse(input);
}

export function outlineStyleToCss(self: OutlineStyle, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (self.kind === OutlineStyleKind.Auto) return dest.writeStr(letters("auto"));
  const inner = self.value;
  return lineStyleToCss(inner, dest);
}

/** A value for the [outline-style](https://drafts.csswg.org/css-ui/#outline-style) property. */
export const enum OutlineStyleKind {
  /** The `auto` keyword. */
  Auto,
  /** A value equivalent to the `border-style` property. */
  LineStyle,
}
export type OutlineStyle =
  { readonly kind: OutlineStyleKind.Auto } | { readonly kind: OutlineStyleKind.LineStyle; readonly value: LineStyle };

export function outlineStyleDefault(): OutlineStyle {
  return { kind: OutlineStyleKind.LineStyle, value: LineStyle.None };
}

export class OfOutlineStyle {
  static default2(): OutlineStyle {
    "use inline";
    return outlineStyleDefault();
  }

  static eq(self: OutlineStyle, other: OutlineStyle): boolean {
    "use inline";
    return outlineStyleEq(self, other);
  }

  static toCss(outlineStyle: OutlineStyle, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return outlineStyleToCss(outlineStyle, dest);
  }

  static ne(self: OutlineStyle, other: OutlineStyle): boolean {
    "use inline";
    return outlineStyleNe(self, other);
  }
}
