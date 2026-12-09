"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { Vec, mappedList, pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { eqlCaseInsensitiveAsciiCheckLength } from "../../bun-core/index.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { ownToCssPrinter } from "../../common/traits.ts";
import { CssTokenKind, type Parser, ParserOptions, RuleBodyParser, fromList } from "../css-parser.ts";
import { ParserErrorTag, ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import { fontFamilyDeepClone, fontFamilyToCss, vecDeepClone } from "../generics.ts";
import type { Location } from "../index.ts";
import type { Printer } from "../printer.ts";
import { CustomProperty, customPropertyNameFromStr, customPropertyNameToCss } from "../properties/custom.ts";
import { type FontFamily, FontFamilyKind, fontFamilyParse } from "../properties/font.ts";
import { dashedIdentToCss } from "./index.ts";
import { type CssColor, CssColorKind, cssColorDeepClone, cssColorParse, cssColorToCss } from "../values/color.ts";
import { cssIntegerFnsParse, cssIntegerFnsToCss } from "../values/number.ts";

/** A [@font-palette-values](https://drafts.csswg.org/css-fonts-4/#font-palette-values) rule. */
export class FontPaletteValuesRule implements Value {
  constructor(
    /** The name of the font palette. */
    readonly name: Bytes,
    /** Declarations in the `@font-palette-values` rule. */
    readonly properties: Pinned<Vec<FontPaletteValuesProperty>>,
  ) {}

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    // #[cfg(feature = "sourcemap")]
    // dest.add_mapping(self.loc);
    const result = dest.writeStrString("@font-palette-values ");
    if (result instanceof ThrownPrintErr) return result;
    const dashedIdent = dashedIdentToCss(this.name, dest);
    if (dashedIdent instanceof ThrownPrintErr) return dashedIdent;
    const whitespace = dest.whitespace();
    if (whitespace instanceof ThrownPrintErr) return whitespace;
    const writeChar = dest.writeChar(ch("{"));
    if (writeChar instanceof ThrownPrintErr) return writeChar;
    dest.indent();
    const len = this.properties.length;
    const all = this.properties.all();
    for (let i = 0; i < all.length; i++) {
      const prop = all[i];
      const newline = dest.newline();
      if (newline instanceof ThrownPrintErr) return newline;
      const css = fontPaletteValuesPropertyToCss(prop, dest);
      if (css instanceof ThrownPrintErr) return css;
      if (i !== len - 1 || !dest.minify) {
        const writeChar = dest.writeChar(ch(";"));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
      }
    }
    dest.dedent();
    const newline = dest.newline();
    if (newline instanceof ThrownPrintErr) return newline;
    return dest.writeChar(ch("}"));
  }

  static parse(name: Bytes, input: Pinned<Parser>, loc: Location): FontPaletteValuesRule {
    const declParser = pinned(new FontPaletteValuesDeclarationParser());
    const parser = pinned(RuleBodyParser.new(input, declParser));
    const properties = pinned(new Vec<FontPaletteValuesProperty>());
    for (;;) {
      const result = parser.next<typeof FontPaletteValuesDeclarationParser, FontPaletteValuesProperty>(FontPaletteValuesDeclarationParser);
      if (result === null) break;
      if (!(result instanceof ThrownParseErrorParserError)) properties.push(result);
    }
    return new FontPaletteValuesRule(name, properties);
  }

  deepClone(): FontPaletteValuesRule {
    const name = this.name;
    return new FontPaletteValuesRule(
      name,
      mappedList<FontPaletteValuesProperty, FontPaletteValuesProperty>(this.properties.all(), item =>
        fontPaletteValuesPropertyDeepClone(item),
      ),
    );
  }
}

/**
 * A property within an `@font-palette-values` rule.
 *
 * See [FontPaletteValuesRule](FontPaletteValuesRule).
 */
const enum FontPaletteValuesPropertyKind {
  /** The `font-family` property. */
  FontFamily,
  /** The `base-palette` property. */
  BasePalette,
  /** The `override-colors` property. */
  OverrideColors,
  /** An unknown or unsupported property. */
  Custom,
}
type FontPaletteValuesProperty =
  | { readonly kind: FontPaletteValuesPropertyKind.FontFamily; readonly value: Pinned<Vec<FontFamily>> }
  | { readonly kind: FontPaletteValuesPropertyKind.BasePalette; readonly value: BasePalette }
  | { readonly kind: FontPaletteValuesPropertyKind.OverrideColors; readonly value: Pinned<Vec<OverrideColors>> }
  | { readonly kind: FontPaletteValuesPropertyKind.Custom; readonly value: CustomProperty };

function fontPaletteValuesPropertyToCss(self: FontPaletteValuesProperty, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case FontPaletteValuesPropertyKind.FontFamily: {
      const f = self.value;
      const result = dest.writeStrString("font-family");
      if (result instanceof ThrownPrintErr) return result;
      const delim = dest.delim(ch(":"), false);
      if (delim instanceof ThrownPrintErr) return delim;
      return fromList(f.all(), dest, fontFamilyToCss);
    }
    case FontPaletteValuesPropertyKind.BasePalette: {
      const b = self.value;
      const result = dest.writeStrString("base-palette");
      if (result instanceof ThrownPrintErr) return result;
      const delim = dest.delim(ch(":"), false);
      if (delim instanceof ThrownPrintErr) return delim;
      return basePaletteToCss(b, dest);
    }
    case FontPaletteValuesPropertyKind.OverrideColors: {
      const o = self.value;
      const result = dest.writeStrString("override-colors");
      if (result instanceof ThrownPrintErr) return result;
      const delim = dest.delim(ch(":"), false);
      if (delim instanceof ThrownPrintErr) return delim;
      return fromList<OverrideColors, OverrideColors>(o.all(), dest, ownToCssPrinter);
    }
    case FontPaletteValuesPropertyKind.Custom: {
      const custom = self.value;
      const result = customPropertyNameToCss(custom.name, dest);
      if (result instanceof ThrownPrintErr) return result;
      const delim = dest.delim(ch(":"), false);
      if (delim instanceof ThrownPrintErr) return delim;
      return custom.value.toCss(dest);
    }
  }
}

function fontPaletteValuesPropertyDeepClone(self: FontPaletteValuesProperty): FontPaletteValuesProperty {
  switch (self.kind) {
    case FontPaletteValuesPropertyKind.FontFamily:
      return { kind: FontPaletteValuesPropertyKind.FontFamily, value: pinned(vecDeepClone(self.value, fontFamilyDeepClone)) };
    case FontPaletteValuesPropertyKind.BasePalette:
      return { kind: FontPaletteValuesPropertyKind.BasePalette, value: basePaletteDeepClone(self.value) };
    case FontPaletteValuesPropertyKind.OverrideColors:
      return {
        kind: FontPaletteValuesPropertyKind.OverrideColors,
        value: mappedList<OverrideColors, OverrideColors>(self.value.all(), item => item.deepClone()),
      };
    case FontPaletteValuesPropertyKind.Custom:
      return { kind: FontPaletteValuesPropertyKind.Custom, value: self.value.deepClone() };
  }
}

/**
 * A value for the [override-colors](https://drafts.csswg.org/css-fonts-4/#override-color)
 * property in an `@font-palette-values` rule.
 */
class OverrideColors implements Value {
  constructor(
    /** The index of the color within the palette to override. */
    readonly index: u16,
    /** The replacement color. */
    readonly color: CssColor,
  ) {}

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = cssIntegerFnsToCss(this.index, dest);
    if (result instanceof ThrownPrintErr) return result;
    const writeChar = dest.writeChar(ch(" "));
    if (writeChar instanceof ThrownPrintErr) return writeChar;
    return cssColorToCss(this.color, dest);
  }

  deepClone(): OverrideColors {
    return new OverrideColors(this.index, cssColorDeepClone(this.color));
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

function overrideColorsParse(input: Pinned<Parser>): OverrideColors {
  const index = cssIntegerFnsParse(input);
  // Palette entry indices are stored as u16; reject negatives and values
  // that don't fit instead of panicking on the cast.
  if (!(index >= 0 && index <= 0xffff)) throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
  const color = cssColorParse(input);
  if (color.kind === CssColorKind.CurrentColor) {
    throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
  }
  return new OverrideColors(index, color);
}

/**
 * A value for the [base-palette](https://drafts.csswg.org/css-fonts-4/#base-palette-desc)
 * property in an `@font-palette-values` rule.
 */
const enum BasePaletteKind {
  /** A light color palette as defined within the font. */
  Light,
  /** A dark color palette as defined within the font. */
  Dark,
  /** A palette index within the font. */
  Integer,
}
type BasePalette =
  | { readonly kind: BasePaletteKind.Light }
  | { readonly kind: BasePaletteKind.Dark }
  | { readonly kind: BasePaletteKind.Integer; readonly value: u16 };

function basePaletteParse(input: Pinned<Parser>): BasePalette {
  const result = caught(() => input.tryParse<i32>(cssIntegerFnsParse), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(result instanceof ThrownParseErrorParserError)) {
    const i = result as i32;
    // Palette indices are stored as u16; reject negatives and values
    // that don't fit instead of panicking on the cast.
    if (!(i >= 0 && i <= 0xffff)) throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
    return { kind: BasePaletteKind.Integer, value: i };
  }
  const location = input.currentSourceLocation();
  const ident = input.expectIdent();
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("light"))) return { kind: BasePaletteKind.Light };
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("dark"))) return { kind: BasePaletteKind.Dark };
  throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: ident }));
}

function basePaletteToCss(self: BasePalette, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case BasePaletteKind.Light:
      return dest.writeStrString("light");
    case BasePaletteKind.Dark:
      return dest.writeStrString("dark");
    case BasePaletteKind.Integer:
      return cssIntegerFnsToCss(self.value, dest);
  }
}

function basePaletteDeepClone(self: BasePalette): BasePalette {
  switch (self.kind) {
    case BasePaletteKind.Light:
      return { kind: BasePaletteKind.Light };
    case BasePaletteKind.Dark:
      return { kind: BasePaletteKind.Dark };
    case BasePaletteKind.Integer:
      return { kind: BasePaletteKind.Integer, value: self.value };
  }
}

class FontPaletteValuesDeclarationParser implements Value {
  unused: u8 = 0;

  static parseValue(this_: Pinned<FontPaletteValuesDeclarationParser>, name: Bytes, input: Pinned<Parser>): FontPaletteValuesProperty {
    const state = input.state();
    if (eqlCaseInsensitiveAsciiCheckLength(name, letters("font-family"))) {
      // https://drafts.csswg.org/css-fonts-4/#font-family-2-desc
      const families = pinned(input.parseCommaSeparated(fontFamilyParse));
      if (families.all().some(x => x.kind === FontFamilyKind.Generic)) {
        throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_declaration }));
      }
      return { kind: FontPaletteValuesPropertyKind.FontFamily, value: families };
    }
    if (eqlCaseInsensitiveAsciiCheckLength(name, letters("base-palette"))) {
      // https://drafts.csswg.org/css-fonts-4/#base-palette-desc
      const basePalette = caught(() => basePaletteParse(input), ThrownParseErrorParserError, spareParseErrorParserError);
      if (!(basePalette instanceof ThrownParseErrorParserError)) {
        return { kind: FontPaletteValuesPropertyKind.BasePalette, value: basePalette };
      }
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("override-colors"))) {
      // https://drafts.csswg.org/css-fonts-4/#override-color
      const overrideColors = caught(
        () => pinned(input.parseCommaSeparated(overrideColorsParse)),
        ThrownParseErrorParserError,
        spareParseErrorParserError,
      );
      if (!(overrideColors instanceof ThrownParseErrorParserError)) {
        return { kind: FontPaletteValuesPropertyKind.OverrideColors, value: overrideColors };
      }
    } else {
      throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_declaration }));
    }
    input.reset(state);
    const opts = pinned(ParserOptions.default(null));
    const custom = CustomProperty.parse(customPropertyNameFromStr(name), input, opts);
    return { kind: FontPaletteValuesPropertyKind.Custom, value: custom };
  }

  static parseQualified(this_: Pinned<FontPaletteValuesDeclarationParser>): boolean {
    return false;
  }

  static parseDeclarations(this_: Pinned<FontPaletteValuesDeclarationParser>): boolean {
    return true;
  }
}
