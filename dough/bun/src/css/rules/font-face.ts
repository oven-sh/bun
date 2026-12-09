"use on demand";
"use among threads";
import { type Bytes, cut, isTextInAnyCase } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf } from "../../../rust/core.ts";
import { Vec, mappedList, pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { parseHexPrefix } from "../../bun-core/fmt.ts";
import { eqlCaseInsensitiveAsciiCheckLength } from "../../bun-core/index.ts";
import { splitFirstWithExpected } from "../../bun-core/string/immutable.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { CssTokenKind, EnumPropertyParse, type Parser, ParserOptions, type Token, fromList, toCss2 } from "../css-parser.ts";
import {
  BasicParseErrorKindTag,
  ParserErrorKindTag,
  ThrownParseErrorParserError,
  spareParseErrorParserError,
  thrownParseErrorParserError,
} from "../error.ts";
import { Size2D } from "../index.ts";
import type { Printer } from "../printer.ts";
import { CustomProperty, customPropertyNameFromStr, customPropertyNameToCss } from "../properties/custom.ts";
import {
  type FontFamily,
  type FontStretch,
  FontStyleKind as PropertiesFontFontStyleKind,
  type FontWeight,
  OfFontStretch,
  OfFontWeight,
  fontFamilyParse,
  fontFamilyToCss,
  fontStyleDefaultObliqueAngle as propertiesFontFontStyleDefaultObliqueAngle,
  fontStyleParse as propertiesFontFontStyleParse,
} from "../properties/font.ts";
import { type Angle, OfAngle2, angleParse } from "../values/angle.ts";
import { type CssUrl, urlParse } from "../values/url.ts";

const enum FontTechnology {
  /**
   * A font format keyword in the `format()` function of the
   * [src](https://drafts.csswg.org/css-fonts/#src-desc)
   * property of an `@font-face` rule.
   * A font features tech descriptor in the `tech()`function of the
   * [src](https://drafts.csswg.org/css-fonts/#font-features-tech-values)
   * property of an `@font-face` rule.
   * Supports OpenType Features.
   * https://docs.microsoft.com/en-us/typography/opentype/spec/featurelist
   */
  FeaturesOpentype,
  /**
   * Supports Apple Advanced Typography Font Features.
   * https://developer.apple.com/fonts/TrueType-Reference-Manual/RM09/AppendixF.html
   */
  FeaturesAat,
  /**
   * Supports Graphite Table Format.
   * https://scripts.sil.org/cms/scripts/render_download.php?site_id=nrsi&format=file&media_id=GraphiteBinaryFormat_3_0&filename=GraphiteBinaryFormat_3_0.pdf
   */
  FeaturesGraphite,
  /**
   * A color font tech descriptor in the `tech()`function of the
   * [src](https://drafts.csswg.org/css-fonts/#src-desc)
   * property of an `@font-face` rule.
   * Supports the `COLR` v0 table.
   */
  ColorColrv0,
  /** Supports the `COLR` v1 table. */
  ColorColrv1,
  /** Supports the `SVG` table. */
  ColorSvg,
  /** Supports the `sbix` table. */
  ColorSbix,
  /** Supports the `CBDT` table. */
  ColorCbdt,
  /**
   * Supports Variations
   * The variations tech refers to the support of font variations
   */
  Variations,
  /**
   * Supports Palettes
   * The palettes tech refers to support for font palettes
   */
  Palettes,
  /**
   * Supports Incremental
   * The incremental tech refers to client support for incremental font loading, using either the range-request or the patch-subset method
   */
  Incremental,
}

/**
 * A property within an `@font-face` rule.
 *
 * See [FontFaceRule](FontFaceRule).
 */
export const enum FontFacePropertyKind {
  /** The `src` property. */
  Source,
  /** The `font-family` property. */
  FontFamily,
  /** The `font-style` property. */
  FontStyle,
  /** The `font-weight` property. */
  FontWeight,
  /** The `font-stretch` property. */
  FontStretch,
  /** The `unicode-range` property. */
  UnicodeRange,
  /** An unknown or unsupported property. */
  Custom,
}
export type FontFaceProperty =
  | { readonly kind: FontFacePropertyKind.Source; readonly value: Pinned<Vec<Source>> }
  | { readonly kind: FontFacePropertyKind.FontFamily; readonly value: FontFamily }
  | { readonly kind: FontFacePropertyKind.FontStyle; readonly value: FontStyle }
  | { readonly kind: FontFacePropertyKind.FontWeight; readonly value: Size2D<FontWeight, typeof OfFontWeight> }
  | { readonly kind: FontFacePropertyKind.FontStretch; readonly value: Size2D<FontStretch, typeof OfFontStretch> }
  | { readonly kind: FontFacePropertyKind.UnicodeRange; readonly value: Pinned<Vec<UnicodeRange>> }
  | { readonly kind: FontFacePropertyKind.Custom; readonly value: CustomProperty };

function fontFacePropertyToCss(self: FontFaceProperty, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case FontFacePropertyKind.Source: {
      const value = self.value;
      const result = dest.writeStrString("src");
      if (result instanceof ThrownPrintErr) return result;
      const delim = dest.delim(ch(":"), false);
      if (delim instanceof ThrownPrintErr) return delim;
      const slice = value.all();
      const len = slice.length;
      for (let idx = 0; idx < slice.length; idx++) {
        const val = slice[idx];
        const css = sourceToCss(val, dest);
        if (css instanceof ThrownPrintErr) return css;
        if (idx < len - 1) {
          const delim = dest.delim(ch(","), false);
          if (delim instanceof ThrownPrintErr) return delim;
        }
      }
      return true;
    }
    case FontFacePropertyKind.FontFamily: {
      const fontFamily = self.value;
      const result = dest.writeStrString("font-family");
      if (result instanceof ThrownPrintErr) return result;
      const delim = dest.delim(ch(":"), false);
      if (delim instanceof ThrownPrintErr) return delim;
      return fontFamilyToCss(fontFamily, dest);
    }
    case FontFacePropertyKind.FontStyle: {
      const fontFaceFontStyle = self.value;
      const result = dest.writeStrString("font-style");
      if (result instanceof ThrownPrintErr) return result;
      const delim = dest.delim(ch(":"), false);
      if (delim instanceof ThrownPrintErr) return delim;
      return fontStyleToCss(fontFaceFontStyle, dest);
    }
    case FontFacePropertyKind.FontWeight: {
      const value = self.value;
      const result = dest.writeStrString("font-weight");
      if (result instanceof ThrownPrintErr) return result;
      const delim = dest.delim(ch(":"), false);
      if (delim instanceof ThrownPrintErr) return delim;
      return value.toCss(dest);
    }
    case FontFacePropertyKind.FontStretch: {
      const value = self.value;
      const result = dest.writeStrString("font-stretch");
      if (result instanceof ThrownPrintErr) return result;
      const delim = dest.delim(ch(":"), false);
      if (delim instanceof ThrownPrintErr) return delim;
      return value.toCss(dest);
    }
    case FontFacePropertyKind.UnicodeRange: {
      const value = self.value;
      const result = dest.writeStrString("unicode-range");
      if (result instanceof ThrownPrintErr) return result;
      const delim = dest.delim(ch(":"), false);
      if (delim instanceof ThrownPrintErr) return delim;
      const slice = value.all();
      const len = slice.length;
      for (let idx = 0; idx < slice.length; idx++) {
        const val = slice[idx];
        const css = val.toCss(dest);
        if (css instanceof ThrownPrintErr) return css;
        if (idx < len - 1) {
          const delim = dest.delim(ch(","), false);
          if (delim instanceof ThrownPrintErr) return delim;
        }
      }
      return true;
    }
    case FontFacePropertyKind.Custom: {
      const custom = self.value;
      const result = customPropertyNameToCss(custom.name, dest);
      if (result instanceof ThrownPrintErr) return result;
      const delim = dest.delim(ch(":"), false);
      if (delim instanceof ThrownPrintErr) return delim;
      return custom.value.toCss(dest);
    }
  }
}

function fontFacePropertyDeepClone(self: FontFaceProperty): FontFaceProperty {
  switch (self.kind) {
    case FontFacePropertyKind.Source:
      return { kind: FontFacePropertyKind.Source, value: mappedList<Source, Source>(self.value.all(), item => sourceDeepClone(item)) };
    case FontFacePropertyKind.FontFamily:
      return { kind: FontFacePropertyKind.FontFamily, value: self.value };
    case FontFacePropertyKind.FontStyle:
      return { kind: FontFacePropertyKind.FontStyle, value: fontStyleDeepClone(self.value) };
    case FontFacePropertyKind.FontWeight:
      return { kind: FontFacePropertyKind.FontWeight, value: self.value.deepClone() };
    case FontFacePropertyKind.FontStretch:
      return { kind: FontFacePropertyKind.FontStretch, value: self.value.deepClone() };
    case FontFacePropertyKind.UnicodeRange:
      return {
        kind: FontFacePropertyKind.UnicodeRange,
        value: mappedList<UnicodeRange, UnicodeRange>(self.value.all(), item => new UnicodeRange(item.start, item.end)),
      };
    case FontFacePropertyKind.Custom:
      return { kind: FontFacePropertyKind.Custom, value: self.value.deepClone() };
  }
}

function fontStyleDeepClone(self: FontStyle): FontStyle {
  switch (self.kind) {
    case FontStyleKind.Normal:
      return { kind: FontStyleKind.Normal };
    case FontStyleKind.Italic:
      return { kind: FontStyleKind.Italic };
    case FontStyleKind.Oblique:
      return { kind: FontStyleKind.Oblique, value: self.value.deepClone() };
  }
}

/**
 * A contiguous range of Unicode code points.
 *
 * Cannot be empty. Can represent a single code point when start == end.
 */
class UnicodeRange implements Value {
  constructor(
    /** Inclusive start of the range. In [0, end]. */
    readonly start: u32,
    /** Inclusive end of the range. In [0, 0x10FFFF]. */
    readonly end: u32,
  ) {}

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    // Attempt to optimize the range to use question mark syntax.
    if (this.start !== this.end) {
      // Find the first hex digit that differs between the start and end values.
      let shift: u32 = 24;
      let mask: u32 = (15 << shift) >>> 0;
      while (shift > 0) {
        const c = (this.start & mask) >>> 0;
        const c2 = (this.end & mask) >>> 0;
        if (c !== c2) break;
        mask >>>= 4;
        shift = (shift - 4) >>> 0;
      }
      // Get the remainder of the value. This must be 0x0 to 0xf for the rest
      // of the value to use the question mark syntax.
      shift = (shift + 4) >>> 0;
      const remainderMask = (((1 << shift) >>> 0) - 1) >>> 0;
      const startRemainder = (this.start & remainderMask) >>> 0;
      const endRemainder = (this.end & remainderMask) >>> 0;
      if (startRemainder === 0 && endRemainder === remainderMask) {
        const start = (this.start & ~remainderMask) >>> shift;
        if (start !== 0) {
          const result = dest.writeFmt(`U+${start.toString(16)}`);
          if (result instanceof ThrownPrintErr) return result;
        } else {
          const result = dest.writeStrString("U+");
          if (result instanceof ThrownPrintErr) return result;
        }
        while (shift > 0) {
          const result = dest.writeChar(ch("?"));
          if (result instanceof ThrownPrintErr) return result;
          shift = (shift - 4) >>> 0;
        }
        return true;
      }
    }
    const result = dest.writeFmt(`U+${this.start.toString(16)}`);
    if (result instanceof ThrownPrintErr) return result;
    if (this.end !== this.start) {
      const writeFmt = dest.writeFmt(`-${this.end.toString(16)}`);
      if (writeFmt instanceof ThrownPrintErr) return writeFmt;
    }
    return true;
  }

  static parseTokens(input: Pinned<Parser>): void {
    const tok = input.nextIncludingWhitespace();
    // Tag-only matches on `Dimension`/`Number` — payloads are never inspected.
    switch (tok.kind) {
      case CssTokenKind.Dimension:
        UnicodeRange.parseQuestionMarks(input);
        return;
      case CssTokenKind.Number: {
        const afterNumber = input.state();
        const result = caught(() => input.nextIncludingWhitespace(), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!(result instanceof ThrownParseErrorParserError) && result.kind === CssTokenKind.Delim && result.value === 63) {
          UnicodeRange.parseQuestionMarks(input);
          return;
        }
        if (!(
          !(result instanceof ThrownParseErrorParserError) &&
          (result.kind === CssTokenKind.Dimension || result.kind === CssTokenKind.Number)
        ))
          input.reset(afterNumber);
        return;
      }
      case CssTokenKind.Delim:
        if (tok.value === 43) {
          const next = input.nextIncludingWhitespace();
          if (next.kind !== CssTokenKind.Ident) {
            const token = next as Token;
            if (!(token.kind === CssTokenKind.Delim && token.value === 63))
              throw thrownParseErrorParserError(input.newUnexpectedTokenError(next));
          }
          UnicodeRange.parseQuestionMarks(input);
          return;
        }
        break;
    }
    throw thrownParseErrorParserError(input.newUnexpectedTokenError(tok));
  }

  /** Consume as many '?' as possible */
  static parseQuestionMarks(input: Pinned<Parser>): void {
    for (;;) {
      const start = input.state();
      const result = caught(() => input.nextIncludingWhitespace(), ThrownParseErrorParserError, spareParseErrorParserError);
      if (!(result instanceof ThrownParseErrorParserError)) {
        const tok = result;
        if (tok.kind === CssTokenKind.Delim && tok.value === 63) continue;
      }
      input.reset(start);
      return;
    }
  }

  static parseConcatenated(text_: Bytes): UnicodeRange | null {
    if (!(text_.length !== 0 && text_[0] === ch("+"))) return null;
    let text = cut(text_, 1);
    const ref = new Ref<Bytes>(text);
    const result = UnicodeRange.consumeHex(ref);
    text = ref.value;
    const [firstHexValue, hexDigitCount] = result;
    const ref2 = new Ref<Bytes>(text);
    const questionMarks = UnicodeRange.consumeQuestionMarks(ref2);
    text = ref2.value;
    const consumed = hexDigitCount + questionMarks;
    if (consumed === 0 || consumed > 6) return null;
    if (questionMarks > 0) {
      if (text.length === 0) {
        const x = questionMarks * 4;
        const x2 = questionMarks * 4;
        return new UnicodeRange((firstHexValue << x) >>> 0, ((((firstHexValue + 1) << x2) >>> 0) - 1) >>> 0);
      }
    } else {
      if (text.length === 0) return new UnicodeRange(firstHexValue, firstHexValue);
      if (text.length !== 0 && text[0] === ch("-")) {
        text = cut(text, 1);
        const ref = new Ref<Bytes>(text);
        const consumeHex = UnicodeRange.consumeHex(ref);
        text = ref.value;
        const [secondHexValue, hexDigitCount] = consumeHex;
        if (hexDigitCount > 0 && hexDigitCount <= 6 && text.length === 0) return new UnicodeRange(firstHexValue, secondHexValue);
      }
    }
    return null;
  }

  static consumeQuestionMarks(text: Ref<Bytes>): usize {
    let questionMarks: usize = 0;
    for (;;) {
      const rest = splitFirstWithExpected(text.value, ch("?"));
      if (rest === null) break;
      questionMarks++;
      text.value = rest;
    }
    return questionMarks;
  }

  static consumeHex(text: Ref<Bytes>): [u32, usize] {
    // Cap at 8: caller validates `<= 6` post-hoc; an unbounded parse
    // would overflow u32 on >8 hex chars (malformed input).
    const [value, n]: [u32, usize] = parseHexPrefix(text.value, 8);
    text.value = cut(text.value, n);
    return [value, n];
  }
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywordsGetAsciiCaseInsensitive(key: Bytes): FontTechnology | null {
  switch (key.length) {
    case 8:
      if (isTextInAnyCase(key, "palettes")) return FontTechnology.Palettes;
      break;
    case 9:
      if (isTextInAnyCase(key, "color-svg")) return FontTechnology.ColorSvg;
      break;
    case 10:
      if (isTextInAnyCase(key, "color-sbix")) return FontTechnology.ColorSbix;
      if (isTextInAnyCase(key, "color-cbdt")) return FontTechnology.ColorCbdt;
      if (isTextInAnyCase(key, "variations")) return FontTechnology.Variations;
      break;
    case 11:
      if (isTextInAnyCase(key, "incremental")) return FontTechnology.Incremental;
      break;
    case 12:
      if (isTextInAnyCase(key, "features-aat")) return FontTechnology.FeaturesAat;
      if (isTextInAnyCase(key, "color-colrv0")) return FontTechnology.ColorColrv0;
      if (isTextInAnyCase(key, "color-colrv1")) return FontTechnology.ColorColrv1;
      break;
    case 17:
      if (isTextInAnyCase(key, "features-opentype")) return FontTechnology.FeaturesOpentype;
      if (isTextInAnyCase(key, "features-graphite")) return FontTechnology.FeaturesGraphite;
      break;
  }
  return null;
}

/** https://drafts.csswg.org/css-syntax/#urange-syntax */
function unicodeRangeParse(input: Pinned<Parser>): UnicodeRange {
  // <urange> =
  //   u '+' <ident-token> '?'* |
  //   u <dimension-token> '?'* |
  //   u <number-token> '?'* |
  //   u <number-token> <dimension-token> |
  //   u <number-token> <number-token> |
  //   u '+' '?'+
  input.expectIdentMatching(letters("u"));
  const afterU = input.input.tokenizer.position;
  UnicodeRange.parseTokens(input);
  // This deviates from the spec in case there are CSS comments
  // between tokens in the middle of one <unicode-range>,
  // but oh well…
  const concatenatedTokens = input.sliceFrom(afterU);
  const range = UnicodeRange.parseConcatenated(concatenatedTokens);
  if (range === null) {
    throw thrownParseErrorParserError(input.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: concatenatedTokens }));
  }
  if (range.end > 0x10ffff || range.start > range.end) {
    throw thrownParseErrorParserError(input.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: concatenatedTokens }));
  }
  return range;
}

const enum FontStyleKind {
  /** Normal font style. */
  Normal,
  /** Italic font style. */
  Italic,
  /** Oblique font style, with a custom angle. */
  Oblique,
}
type FontStyle =
  | { readonly kind: FontStyleKind.Normal }
  | { readonly kind: FontStyleKind.Italic }
  | { readonly kind: FontStyleKind.Oblique; readonly value: Size2D<Angle, typeof OfAngle2> };

function fontStyleParse(input: Pinned<Parser>): FontStyle {
  const property = propertiesFontFontStyleParse(input);
  let fontStyle: FontStyle;
  switch (property.kind) {
    case PropertiesFontFontStyleKind.Normal:
      fontStyle = { kind: FontStyleKind.Normal };
      break;
    case PropertiesFontFontStyleKind.Italic:
      fontStyle = { kind: FontStyleKind.Italic };
      break;
    case PropertiesFontFontStyleKind.Oblique: {
      const angle = property.value;
      const a = caught(() => input.tryParse<Angle>(angleParse), ThrownParseErrorParserError, spareParseErrorParserError);
      const secondAngle: Angle = !(a instanceof ThrownParseErrorParserError) ? a : angle;
      return { kind: FontStyleKind.Oblique, value: new Size2D<Angle, typeof OfAngle2>(angle, secondAngle, OfAngle2) };
    }
  }
  return fontStyle;
}

function fontStyleToCss(self: FontStyle, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case FontStyleKind.Normal:
      return dest.writeStrString("normal");
    case FontStyleKind.Italic:
      return dest.writeStrString("italic");
    case FontStyleKind.Oblique: {
      const angle = self.value;
      const result = dest.writeStrString("oblique");
      if (result instanceof ThrownPrintErr) return result;
      if (!Size2D.eql(angle, fontStyleDefaultObliqueAngle())) {
        const writeChar = dest.writeChar(ch(" "));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
        const css = angle.toCss(dest);
        if (css instanceof ThrownPrintErr) return css;
      }
      return true;
    }
  }
}

function fontStyleDefaultObliqueAngle(): Size2D<Angle, typeof OfAngle2> {
  "use inline";
  return new Size2D<Angle, typeof OfAngle2>(
    propertiesFontFontStyleDefaultObliqueAngle(),
    propertiesFontFontStyleDefaultObliqueAngle(),
    OfAngle2,
  );
}

/**
 * A font format keyword in the `format()` function of the
 * [src](https://drafts.csswg.org/css-fonts/#src-desc)
 * property of an `@font-face` rule.
 */
const enum FontFormatKind {
  /** A WOFF 1.0 font. */
  Woff,
  /** A WOFF 2.0 font. */
  Woff2,
  /** A TrueType font. */
  Truetype,
  /** An OpenType font. */
  Opentype,
  /** An Embedded OpenType (.eot) font. */
  EmbeddedOpentype,
  /** OpenType Collection. */
  Collection,
  /** An SVG font. */
  Svg,
  /** An unknown format. */
  String,
}
type FontFormat =
  | { readonly kind: FontFormatKind.Woff }
  | { readonly kind: FontFormatKind.Woff2 }
  | { readonly kind: FontFormatKind.Truetype }
  | { readonly kind: FontFormatKind.Opentype }
  | { readonly kind: FontFormatKind.EmbeddedOpentype }
  | { readonly kind: FontFormatKind.Collection }
  | { readonly kind: FontFormatKind.Svg }
  | { readonly kind: FontFormatKind.String; readonly value: Bytes };

function fontFormatParse(input: Pinned<Parser>): FontFormat {
  const s = input.expectIdentOrString();
  return eqlCaseInsensitiveAsciiCheckLength(s, letters("woff"))
    ? { kind: FontFormatKind.Woff }
    : eqlCaseInsensitiveAsciiCheckLength(s, letters("woff2"))
      ? { kind: FontFormatKind.Woff2 }
      : eqlCaseInsensitiveAsciiCheckLength(s, letters("truetype"))
        ? { kind: FontFormatKind.Truetype }
        : eqlCaseInsensitiveAsciiCheckLength(s, letters("opentype"))
          ? { kind: FontFormatKind.Opentype }
          : eqlCaseInsensitiveAsciiCheckLength(s, letters("embedded-opentype"))
            ? { kind: FontFormatKind.EmbeddedOpentype }
            : eqlCaseInsensitiveAsciiCheckLength(s, letters("collection"))
              ? { kind: FontFormatKind.Collection }
              : eqlCaseInsensitiveAsciiCheckLength(s, letters("svg"))
                ? { kind: FontFormatKind.Svg }
                : { kind: FontFormatKind.String, value: s };
}

function fontFormatToCss(self: FontFormat, dest: Pinned<Printer>): true | ThrownPrintErr {
  let format: Bytes;
  switch (self.kind) {
    case FontFormatKind.Woff:
      format = letters("woff");
      break;
    case FontFormatKind.Woff2:
      format = letters("woff2");
      break;
    case FontFormatKind.Truetype:
      format = letters("truetype");
      break;
    case FontFormatKind.Opentype:
      format = letters("opentype");
      break;
    case FontFormatKind.EmbeddedOpentype:
      format = letters("embedded-opentype");
      break;
    case FontFormatKind.Collection:
      format = letters("collection");
      break;
    case FontFormatKind.Svg:
      format = letters("svg");
      break;
    case FontFormatKind.String:
      format = self.value;
      break;
  }
  // Browser support for keywords rather than strings is very limited.
  // https://developer.mozilla.org/en-US/docs/Web/CSS/@font-face/src
  return dest.serializeString(format);
}

function fontFormatDeepClone(self: FontFormat): FontFormat {
  // `css.implementDeepClone` variant-walk. All payloads are
  // `Copy` / arena-slice idents → identity copy.
  switch (self.kind) {
    case FontFormatKind.Woff:
      return { kind: FontFormatKind.Woff };
    case FontFormatKind.Woff2:
      return { kind: FontFormatKind.Woff2 };
    case FontFormatKind.Truetype:
      return { kind: FontFormatKind.Truetype };
    case FontFormatKind.Opentype:
      return { kind: FontFormatKind.Opentype };
    case FontFormatKind.EmbeddedOpentype:
      return { kind: FontFormatKind.EmbeddedOpentype };
    case FontFormatKind.Collection:
      return { kind: FontFormatKind.Collection };
    case FontFormatKind.Svg:
      return { kind: FontFormatKind.Svg };
    case FontFormatKind.String:
      return { kind: FontFormatKind.String, value: self.value };
  }
}

/**
 * A value for the [src](https://drafts.csswg.org/css-fonts/#src-desc)
 * property in an `@font-face` rule.
 */
const enum SourceKind {
  /** A `url()` with optional format metadata. */
  Url,
  /** The `local()` function. */
  Local,
}
type Source =
  { readonly kind: SourceKind.Url; readonly value: UrlSource } | { readonly kind: SourceKind.Local; readonly value: FontFamily };

function sourceParse(input: Pinned<Parser>): Source {
  const url = caught(() => input.tryParse<UrlSource>(urlSourceParse), ThrownParseErrorParserError);
  if (!(url instanceof ThrownParseErrorParserError)) return { kind: SourceKind.Url, value: url };
  const e = url.error;
  const kind = e.kind;
  if (kind.kind === ParserErrorKindTag.basic && kind.value.kind === BasicParseErrorKindTag.at_rule_body_invalid)
    throw new ThrownParseErrorParserError(e);
  input.expectFunctionMatching(letters("local"));
  const local = input.parseNestedBlock(fontFamilyParse);
  return { kind: SourceKind.Local, value: local };
}

function sourceToCss(self: Source, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (self.kind === SourceKind.Url) {
    const url = self.value;
    return url.toCss(dest);
  }
  const local = self.value;
  const result = dest.writeStrString("local(");
  if (result instanceof ThrownPrintErr) return result;
  const css = fontFamilyToCss(local, dest);
  if (css instanceof ThrownPrintErr) return css;
  return dest.writeChar(ch(")"));
}

function sourceDeepClone(self: Source): Source {
  // `css.implementDeepClone` variant-walk, hand-expanded.
  if (self.kind === SourceKind.Url) return { kind: SourceKind.Url, value: self.value.deepClone() };
  return { kind: SourceKind.Local, value: self.value };
}

function fontTechnologyFromAsciiCaseInsensitive(ident: Bytes): FontTechnology | null {
  return keywordsGetAsciiCaseInsensitive(ident);
}

function fontTechnologyParse(input: Pinned<Parser>): FontTechnology {
  return EnumPropertyParse<FontTechnology>(input, fontTechnologyFromAsciiCaseInsensitive);
}

function fontTechnologyToCss(self: FontTechnology, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return toCss2(self, dest, FromFrom);
}

function FromFrom(v: FontTechnology): string {
  switch (v) {
    case FontTechnology.FeaturesOpentype:
      return "features-opentype";
    case FontTechnology.FeaturesAat:
      return "features-aat";
    case FontTechnology.FeaturesGraphite:
      return "features-graphite";
    case FontTechnology.ColorColrv0:
      return "color-colrv0";
    case FontTechnology.ColorColrv1:
      return "color-colrv1";
    case FontTechnology.ColorSvg:
      return "color-svg";
    case FontTechnology.ColorSbix:
      return "color-sbix";
    case FontTechnology.ColorCbdt:
      return "color-cbdt";
    case FontTechnology.Variations:
      return "variations";
    case FontTechnology.Palettes:
      return "palettes";
    default:
      return "incremental";
  }
}

/**
 * A `url()` value for the [src](https://drafts.csswg.org/css-fonts/#src-desc)
 * property in an `@font-face` rule.
 */
class UrlSource implements Value {
  constructor(
    /** The URL. */
    readonly url: CssUrl,
    /** Optional `format()` function. */
    readonly format: FontFormat | null,
    /** Optional `tech()` function. */
    readonly tech: Pinned<Vec<FontTechnology>>,
  ) {}

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = this.url.toCss(dest);
    if (result instanceof ThrownPrintErr) return result;
    const format = this.format;
    if (format !== null) {
      const whitespace = dest.whitespace();
      if (whitespace instanceof ThrownPrintErr) return whitespace;
      const writeStrString = dest.writeStrString("format(");
      if (writeStrString instanceof ThrownPrintErr) return writeStrString;
      const css = fontFormatToCss(format, dest);
      if (css instanceof ThrownPrintErr) return css;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
    }
    if (this.tech.length !== 0) {
      const whitespace = dest.whitespace();
      if (whitespace instanceof ThrownPrintErr) return whitespace;
      const writeStrString = dest.writeStrString("tech(");
      if (writeStrString instanceof ThrownPrintErr) return writeStrString;
      const list = fromList(this.tech.all(), dest, fontTechnologyToCss);
      if (list instanceof ThrownPrintErr) return list;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
    }
    return true;
  }

  deepClone(): UrlSource {
    "use inline";
    // `css.implementDeepClone` field-walk, hand-expanded.
    const fontFormat = this.format;
    return new UrlSource(this.url.deepClone(), fontFormat !== null ? fontFormatDeepClone(fontFormat) : null, this.tech.clone());
  }
}

function urlSourceParse(input: Pinned<Parser>): UrlSource {
  const url = urlParse(input);
  let result: true | ThrownParseErrorParserError;
  try {
    input.tryParseAParserVoid(i => {
      i.expectFunctionMatching(letters("format"));
    });
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result = e;
  }
  const format = !(result instanceof ThrownParseErrorParserError) ? input.parseNestedBlock(fontFormatParse) : null;
  let result2: true | ThrownParseErrorParserError;
  try {
    input.tryParseAParserVoid(i => {
      i.expectFunctionMatching(letters("tech"));
    });
    result2 = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result2 = e;
  }
  const tech = !(result2 instanceof ThrownParseErrorParserError)
    ? pinned(input.parseNestedBlock_2((i: Pinned<Parser>): Pinned<Vec<FontTechnology>> => pinned(i.parseList(fontTechnologyParse))))
    : pinned(new Vec<FontTechnology>());
  return new UrlSource(url, format, tech);
}

/** A [@font-face](https://drafts.csswg.org/css-fonts/#font-face-rule) rule. */
export class FontFaceRule implements Value {
  constructor(
    /** Declarations in the `@font-face` rule. */
    readonly properties: Pinned<Vec<FontFaceProperty>>,
  ) {}

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    // #[cfg(feature = "sourcemap")]
    // dest.add_mapping(self.loc);
    const result = dest.writeStrString("@font-face");
    if (result instanceof ThrownPrintErr) return result;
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
      const css = fontFacePropertyToCss(prop, dest);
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

  deepClone(): FontFaceRule {
    return new FontFaceRule(mappedList<FontFaceProperty, FontFaceProperty>(this.properties.all(), item => fontFacePropertyDeepClone(item)));
  }
}

export class FontFaceDeclarationParser implements Value {
  unused: u8 = 0;

  static parseValue(this_: Pinned<FontFaceDeclarationParser>, name: Bytes, input: Pinned<Parser>): FontFaceProperty {
    const state = input.state();
    if (eqlCaseInsensitiveAsciiCheckLength(name, letters("src"))) {
      const sources = caught(() => pinned(input.parseCommaSeparated(sourceParse)), ThrownParseErrorParserError, spareParseErrorParserError);
      if (!(sources instanceof ThrownParseErrorParserError)) return { kind: FontFacePropertyKind.Source, value: sources };
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("font-family"))) {
      const c = caught((): FontFamily => fontFamilyParse(input), ThrownParseErrorParserError, spareParseErrorParserError);
      if (!(c instanceof ThrownParseErrorParserError)) {
        const result2 = failureOf(() => input.expectExhausted(), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!(result2 instanceof ThrownParseErrorParserError)) return { kind: FontFacePropertyKind.FontFamily, value: c };
      }
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("font-weight"))) {
      const c = caught(
        (): Size2D<FontWeight, typeof OfFontWeight> => Size2D.parse(input, OfFontWeight),
        ThrownParseErrorParserError,
        spareParseErrorParserError,
      );
      if (!(c instanceof ThrownParseErrorParserError)) {
        const result2 = failureOf(() => input.expectExhausted(), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!(result2 instanceof ThrownParseErrorParserError)) return { kind: FontFacePropertyKind.FontWeight, value: c };
      }
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("font-style"))) {
      const c = caught((): FontStyle => fontStyleParse(input), ThrownParseErrorParserError, spareParseErrorParserError);
      if (!(c instanceof ThrownParseErrorParserError)) {
        const result2 = failureOf(() => input.expectExhausted(), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!(result2 instanceof ThrownParseErrorParserError)) return { kind: FontFacePropertyKind.FontStyle, value: c };
      }
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("font-stretch"))) {
      const c = caught(
        (): Size2D<FontStretch, typeof OfFontStretch> => Size2D.parse(input, OfFontStretch),
        ThrownParseErrorParserError,
        spareParseErrorParserError,
      );
      if (!(c instanceof ThrownParseErrorParserError)) {
        const result2 = failureOf(() => input.expectExhausted(), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!(result2 instanceof ThrownParseErrorParserError)) return { kind: FontFacePropertyKind.FontStretch, value: c };
      }
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("unicode-range"))) {
      const c = caught(() => pinned(input.parseList(unicodeRangeParse)), ThrownParseErrorParserError, spareParseErrorParserError);
      if (!(c instanceof ThrownParseErrorParserError)) {
        const result2 = failureOf(() => input.expectExhausted(), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!(result2 instanceof ThrownParseErrorParserError)) return { kind: FontFacePropertyKind.UnicodeRange, value: c };
      }
    }
    input.reset(state);
    const opts = pinned(ParserOptions.default(null));
    return { kind: FontFacePropertyKind.Custom, value: CustomProperty.parse(customPropertyNameFromStr(name), input, opts) };
  }

  static parseQualified(this_: Pinned<FontFaceDeclarationParser>): boolean {
    return false;
  }

  static parseDeclarations(this_: Pinned<FontFaceDeclarationParser>): boolean {
    return true;
  }
}
