"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, isSame, isTextInAnyCase } from "../../../rust/bytes.ts";
import { caught, failureOf } from "../../../rust/core.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { babyVecIntoBumpSlice_U8 } from "../../bun-alloc/mimalloc-arena.ts";
import { ThrownErrorError } from "../../bun-core/error.ts";
import { eqlCaseInsensitiveAsciiCheckLength } from "../../bun-core/index.ts";
import { split, startsWithCaseInsensitiveAscii } from "../../bun-core/string/immutable.ts";
import { vecWriteAll } from "../../bun-core/util.ts";
import { vecOrderedRemove, vecSliceConst } from "../../collections/vec-ext.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { Feature, featureIsCompatible } from "../compat.ts";
import type { PropertyHandlerContext } from "../context.ts";
import {
  CssTokenKind,
  EnumPropertyParse,
  EnumPropertyToCss,
  type Parser,
  type ParserOptions,
  serializeIdentifier,
  toCss2,
} from "../css-parser.ts";
import { ParserErrorTag, ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import {
  fontFamilyDeepClone,
  fontFamilyEql,
  fontSizeDeepClone,
  fontSizeEql,
  fontSizeIsCompatible as genericsFontSizeIsCompatible,
  fontStretchEql,
  fontStretchIsCompatible as genericsFontStretchIsCompatible,
  fontStretchParse as genericsFontStretchParse,
  fontStretchToCss as genericsFontStretchToCss,
  fontStyleEql,
  fontStyleIsCompatible as genericsFontStyleIsCompatible,
  fontVariantCapsEql,
  fontVariantCapsIsCompatible as genericsFontVariantCapsIsCompatible,
  fontWeightEql,
  fontWeightIsCompatible as genericsFontWeightIsCompatible,
  fontWeightParse as genericsFontWeightParse,
  fontWeightToCss as genericsFontWeightToCss,
  lineHeightDeepClone,
  lineHeightEql,
  lineHeightIsCompatible as genericsLineHeightIsCompatible,
  vecDeepClone,
  vecDeepClone_FontFamily2,
  vecEql,
  vecEql_FontFamily2,
  vecIsCompatible,
} from "../generics.ts";
import { vendorPrefixStripFrom } from "../index.ts";
import type { Printer } from "../printer.ts";
import { customPropertyNameAsStr } from "./custom.ts";
import {
  type PropertyId,
  PropertyIdKind,
  PropertyIdTag,
  type PropertyTableProperty,
  PropertyTablePropertyKind,
  propertyDeepClone,
  propertyIdTag,
} from "./property-table.ts";
import type { Browsers } from "../targets.ts";
import { type Angle, AngleKind, angleParse, angleToCss, equalsAngle } from "../values/angle.ts";
import { isReservedCustomIdent } from "../values/ident.ts";
import { type LengthValue, LengthValueKind, lengthValueClone, lengthValueEq, lengthValueToCssToCss } from "../values/length.ts";
import { cssNumberFnsParse, cssNumberFnsToCss } from "../values/number.ts";
import {
  type DimensionPercentage,
  DimensionPercentageKind,
  OfDimensionPercentageLengthValue,
  type Percentage,
  dimensionPercentageClone,
  dimensionPercentageEq_136,
  dimensionPercentageIsCompatible,
  dimensionPercentageParse,
  dimensionPercentageToCss,
  percentageEq,
  percentageParse,
  percentageToCss,
} from "../values/percentage.ts";

/**
 * An [absolute font size](https://www.w3.org/TR/css-fonts-3/#absolute-size-value),
 * as used in the `font-size` property.
 *
 * See [FontSize](FontSize).
 */
const enum AbsoluteFontSize {
  /** "xx-small" */
  XxSmall,
  /** "x-small" */
  XSmall,
  /** "small" */
  Small,
  /** "medium" */
  Medium,
  /** "large" */
  Large,
  /** "x-large" */
  XLarge,
  /** "xx-large" */
  XxLarge,
  /** "xxx-large" */
  XxxLarge,
}

/**
 * A [font stretch keyword](https://www.w3.org/TR/css-fonts-4/#font-stretch-prop),
 * as used in the `font-stretch` property.
 *
 * See [FontStretch](FontStretch).
 */
const enum FontStretchKeyword {
  /** 100% */
  Normal,
  /** 50% */
  UltraCondensed,
  /** 62.5% */
  ExtraCondensed,
  /** 75% */
  Condensed,
  /** 87.5% */
  SemiCondensed,
  /** 112.5% */
  SemiExpanded,
  /** 125% */
  Expanded,
  /** 150% */
  ExtraExpanded,
  /** 200% */
  UltraExpanded,
}

/**
 * A [generic font family](https://www.w3.org/TR/css-fonts-4/#generic-font-families) name,
 * as used in the `font-family` property.
 *
 * See [FontFamily](FontFamily).
 */
const enum GenericFontFamily {
  Serif,
  SansSerif,
  Cursive,
  Fantasy,
  Monospace,
  SystemUi,
  Emoji,
  Math,
  Fangsong,
  UiSerif,
  UiSansSerif,
  UiMonospace,
  UiRounded,
}

/** A value for the [font-variant-caps](https://www.w3.org/TR/css-fonts-4/#font-variant-caps-prop) property. */
export const enum FontVariantCaps {
  /** No special capitalization features are applied. */
  Normal,
  /** The small capitals feature is used for lower case letters. */
  SmallCaps,
  /** Small capitals are used for both upper and lower case letters. */
  AllSmallCaps,
  /** Petite capitals are used. */
  PetiteCaps,
  /** Petite capitals are used for both upper and lower case letters. */
  AllPetiteCaps,
  /** Enables display of mixture of small capitals for uppercase letters with normal lowercase letters. */
  Unicase,
  /** Uses titling capitals. */
  TitlingCaps,
}

const DEFAULT_SYSTEM_FONTS_TABLE: Lasting<Bytes[]> = [
  letters("-apple-system"),
  letters("BlinkMacSystemFont"),
  letters("Segoe UI"),
  letters("Roboto"),
  letters("Noto Sans"),
  letters("Ubuntu"),
  letters("Cantarell"),
  letters("Helvetica Neue"),
];

/**
 * A [relative font size](https://www.w3.org/TR/css-fonts-3/#relative-size-value),
 * as used in the `font-size` property.
 *
 * See [FontSize](FontSize).
 */
const enum RelativeFontSize {
  Smaller,
  Larger,
}

export function cloneFontSize(fontSize: FontSize): FontSize {
  switch (fontSize.kind) {
    case FontSizeKind.Length:
      return { kind: FontSizeKind.Length, value: dimensionPercentageClone<LengthValue>(fontSize.value, lengthValueClone) };
    case FontSizeKind.Absolute:
      return { kind: FontSizeKind.Absolute, value: fontSize.value };
    case FontSizeKind.Relative:
      return { kind: FontSizeKind.Relative, value: fontSize.value };
  }
}

export function cloneLineHeight(lineHeight: LineHeight): LineHeight {
  switch (lineHeight.kind) {
    case LineHeightKind.Normal:
      return { kind: LineHeightKind.Normal };
    case LineHeightKind.Number:
      return { kind: LineHeightKind.Number, value: lineHeight.value };
    case LineHeightKind.Length:
      return { kind: LineHeightKind.Length, value: dimensionPercentageClone<LengthValue>(lineHeight.value, lengthValueClone) };
  }
}

function equalsAbsoluteFontWeight(absoluteFontWeight: AbsoluteFontWeight, absoluteFontWeight2: AbsoluteFontWeight): boolean {
  switch (absoluteFontWeight.kind) {
    case AbsoluteFontWeightKind.Weight:
      return absoluteFontWeight2.kind === AbsoluteFontWeightKind.Weight && absoluteFontWeight.value === absoluteFontWeight2.value;
    case AbsoluteFontWeightKind.Normal:
      return absoluteFontWeight2.kind === AbsoluteFontWeightKind.Normal;
    case AbsoluteFontWeightKind.Bold:
      return absoluteFontWeight2.kind === AbsoluteFontWeightKind.Bold;
  }
}

export function equalsFontFamily(fontFamily: FontFamily, fontFamily2: FontFamily): boolean {
  switch (fontFamily.kind) {
    case FontFamilyKind.Generic:
      return fontFamily2.kind === FontFamilyKind.Generic && fontFamily.value === fontFamily2.value;
    case FontFamilyKind.FamilyName:
      return fontFamily2.kind === FontFamilyKind.FamilyName && isSame(fontFamily.value, fontFamily2.value);
  }
}

export function equalsFontStyle(fontStyle: FontStyle, fontStyle2: FontStyle): boolean {
  switch (fontStyle.kind) {
    case FontStyleKind.Normal:
      return fontStyle2.kind === FontStyleKind.Normal;
    case FontStyleKind.Italic:
      return fontStyle2.kind === FontStyleKind.Italic;
    case FontStyleKind.Oblique:
      return fontStyle2.kind === FontStyleKind.Oblique && equalsAngle(fontStyle.value, fontStyle2.value);
  }
}

export function equalsFontSize(fontSize: FontSize, fontSize2: FontSize): boolean {
  switch (fontSize.kind) {
    case FontSizeKind.Length:
      return fontSize2.kind === FontSizeKind.Length && dimensionPercentageEq_136(fontSize.value, fontSize2.value, lengthValueEq);
    case FontSizeKind.Absolute:
      return fontSize2.kind === FontSizeKind.Absolute && fontSize.value === fontSize2.value;
    case FontSizeKind.Relative:
      return fontSize2.kind === FontSizeKind.Relative && fontSize.value === fontSize2.value;
  }
}

export function equalsFontStretch(fontStretch: FontStretch, fontStretch2: FontStretch): boolean {
  switch (fontStretch.kind) {
    case FontStretchKind.Keyword:
      return fontStretch2.kind === FontStretchKind.Keyword && fontStretch.value === fontStretch2.value;
    case FontStretchKind.Percentage:
      return fontStretch2.kind === FontStretchKind.Percentage && percentageEq(fontStretch.value, fontStretch2.value);
  }
}

export function equalsFontWeight(fontWeight: FontWeight, fontWeight2: FontWeight): boolean {
  switch (fontWeight.kind) {
    case FontWeightKind.Absolute:
      return fontWeight2.kind === FontWeightKind.Absolute && equalsAbsoluteFontWeight(fontWeight.value, fontWeight2.value);
    case FontWeightKind.Bolder:
      return fontWeight2.kind === FontWeightKind.Bolder;
    case FontWeightKind.Lighter:
      return fontWeight2.kind === FontWeightKind.Lighter;
  }
}

export function equalsLineHeight(lineHeight: LineHeight, lineHeight2: LineHeight): boolean {
  switch (lineHeight.kind) {
    case LineHeightKind.Normal:
      return lineHeight2.kind === LineHeightKind.Normal;
    case LineHeightKind.Number:
      return lineHeight2.kind === LineHeightKind.Number && lineHeight.value === lineHeight2.value;
    case LineHeightKind.Length:
      return lineHeight2.kind === LineHeightKind.Length && dimensionPercentageEq_136(lineHeight.value, lineHeight2.value, lengthValueEq);
  }
}

function fontStretchEq(self: FontStretch, other: FontStretch): boolean {
  return equalsFontStretch(self, other);
}

function fontWeightEq(self: FontWeight, other: FontWeight): boolean {
  return equalsFontWeight(self, other);
}

type FontProperty = u8;

/** A value for the [font-weight](https://www.w3.org/TR/css-fonts-4/#font-weight-prop) property. */
export const enum FontWeightKind {
  /** An absolute font weight. */
  Absolute,
  /** The `bolder` keyword. */
  Bolder,
  /** The `lighter` keyword. */
  Lighter,
}
export type FontWeight =
  | { readonly kind: FontWeightKind.Absolute; readonly value: AbsoluteFontWeight }
  | { readonly kind: FontWeightKind.Bolder }
  | { readonly kind: FontWeightKind.Lighter };

export function fontWeightParse(input: Pinned<Parser>): FontWeight {
  const result = caught(
    () => input.tryParse<AbsoluteFontWeight>(absoluteFontWeightParse),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(result instanceof ThrownParseErrorParserError)) return { kind: FontWeightKind.Absolute, value: result };
  const location = input.currentSourceLocation();
  const ident = input.expectIdent();
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("bolder"))) return { kind: FontWeightKind.Bolder };
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("lighter"))) return { kind: FontWeightKind.Lighter };
  throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: ident }));
}

function internalBitFlagsDefault(): u8 {
  return 0;
}

export function fontWeightToCss(self: FontWeight, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case FontWeightKind.Absolute:
      return absoluteFontWeightToCss(self.value, dest);
    case FontWeightKind.Bolder:
      return dest.writeStrString("bolder");
    case FontWeightKind.Lighter:
      return dest.writeStrString("lighter");
  }
}

function fontWeightDefault(): FontWeight {
  return { kind: FontWeightKind.Absolute, value: absoluteFontWeightDefault() };
}

export function fontWeightIsCompatible(self: FontWeight, browsers: Browsers): boolean {
  "use inline";
  if (self.kind === FontWeightKind.Absolute) return absoluteFontWeightIsCompatible(self.value, browsers);
  return true;
}

/**
 * An [absolute font weight](https://www.w3.org/TR/css-fonts-4/#font-weight-absolute-values),
 * as used in the `font-weight` property.
 *
 * See [FontWeight](FontWeight).
 */
const enum AbsoluteFontWeightKind {
  /** An explicit weight. */
  Weight,
  /** Same as `400`. */
  Normal,
  /** Same as `700`. */
  Bold,
}
type AbsoluteFontWeight =
  | { readonly kind: AbsoluteFontWeightKind.Weight; readonly value: f32 }
  | { readonly kind: AbsoluteFontWeightKind.Normal }
  | { readonly kind: AbsoluteFontWeightKind.Bold };

function absoluteFontWeightParse(input: Pinned<Parser>): AbsoluteFontWeight {
  const n = caught(() => input.tryParse<f32>(cssNumberFnsParse), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(n instanceof ThrownParseErrorParserError)) return { kind: AbsoluteFontWeightKind.Weight, value: n };
  const location = input.currentSourceLocation();
  const ident = input.expectIdent();
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("normal"))) return { kind: AbsoluteFontWeightKind.Normal };
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("bold"))) return { kind: AbsoluteFontWeightKind.Bold };
  throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: ident }));
}

function absoluteFontWeightToCss(self: AbsoluteFontWeight, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case AbsoluteFontWeightKind.Weight: {
      const weight = self.value;
      return cssNumberFnsToCss(weight, dest);
    }
    case AbsoluteFontWeightKind.Normal:
      return dest.writeStrString(dest.minify ? "400" : "normal");
    case AbsoluteFontWeightKind.Bold:
      return dest.writeStrString(dest.minify ? "700" : "bold");
  }
}

function absoluteFontWeightIsCompatible(self: AbsoluteFontWeight, browsers: Browsers): boolean {
  if (self.kind === AbsoluteFontWeightKind.Weight) {
    const val = self.value;
    // Older browsers only supported 100, 200, 300, ...900 rather than arbitrary values.
    if (!(val >= Math.fround(100) && val <= Math.fround(900) && Math.fround(+val % +Math.fround(100)) === Math.fround(0)))
      return featureIsCompatible(Feature.FontWeightNumber, browsers);
    return true;
  }
  return true;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords30GetAsciiCaseInsensitive(key: Bytes): AbsoluteFontSize | null {
  switch (key.length) {
    case 5:
      if (isTextInAnyCase(key, "small")) return AbsoluteFontSize.Small;
      if (isTextInAnyCase(key, "large")) return AbsoluteFontSize.Large;
      break;
    case 6:
      if (isTextInAnyCase(key, "medium")) return AbsoluteFontSize.Medium;
      break;
    case 7:
      if (isTextInAnyCase(key, "x-small")) return AbsoluteFontSize.XSmall;
      if (isTextInAnyCase(key, "x-large")) return AbsoluteFontSize.XLarge;
      break;
    case 8:
      if (isTextInAnyCase(key, "xx-small")) return AbsoluteFontSize.XxSmall;
      if (isTextInAnyCase(key, "xx-large")) return AbsoluteFontSize.XxLarge;
      break;
    case 9:
      if (isTextInAnyCase(key, "xxx-large")) return AbsoluteFontSize.XxxLarge;
      break;
  }
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords31GetAsciiCaseInsensitive(key: Bytes): RelativeFontSize | null {
  if (isTextInAnyCase(key, "smaller")) return RelativeFontSize.Smaller;
  if (isTextInAnyCase(key, "larger")) return RelativeFontSize.Larger;
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords32GetAsciiCaseInsensitive(key: Bytes): FontStretchKeyword | null {
  switch (key.length) {
    case 6:
      if (isTextInAnyCase(key, "normal")) return FontStretchKeyword.Normal;
      break;
    case 8:
      if (isTextInAnyCase(key, "expanded")) return FontStretchKeyword.Expanded;
      break;
    case 9:
      if (isTextInAnyCase(key, "condensed")) return FontStretchKeyword.Condensed;
      break;
    case 13:
      if (isTextInAnyCase(key, "semi-expanded")) return FontStretchKeyword.SemiExpanded;
      break;
    case 14:
      if (isTextInAnyCase(key, "semi-condensed")) return FontStretchKeyword.SemiCondensed;
      if (isTextInAnyCase(key, "extra-expanded")) return FontStretchKeyword.ExtraExpanded;
      if (isTextInAnyCase(key, "ultra-expanded")) return FontStretchKeyword.UltraExpanded;
      break;
    case 15:
      if (isTextInAnyCase(key, "ultra-condensed")) return FontStretchKeyword.UltraCondensed;
      if (isTextInAnyCase(key, "extra-condensed")) return FontStretchKeyword.ExtraCondensed;
      break;
  }
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords33GetAsciiCaseInsensitive(key: Bytes): GenericFontFamily | null {
  switch (key.length) {
    case 4:
      if (isTextInAnyCase(key, "math")) return GenericFontFamily.Math;
      break;
    case 5:
      if (isTextInAnyCase(key, "serif")) return GenericFontFamily.Serif;
      if (isTextInAnyCase(key, "emoji")) return GenericFontFamily.Emoji;
      break;
    case 7:
      if (isTextInAnyCase(key, "cursive")) return GenericFontFamily.Cursive;
      if (isTextInAnyCase(key, "fantasy")) return GenericFontFamily.Fantasy;
      break;
    case 8:
      if (isTextInAnyCase(key, "fangsong")) return GenericFontFamily.Fangsong;
      if (isTextInAnyCase(key, "ui-serif")) return GenericFontFamily.UiSerif;
      break;
    case 9:
      if (isTextInAnyCase(key, "monospace")) return GenericFontFamily.Monospace;
      if (isTextInAnyCase(key, "system-ui")) return GenericFontFamily.SystemUi;
      break;
    case 10:
      if (isTextInAnyCase(key, "sans-serif")) return GenericFontFamily.SansSerif;
      if (isTextInAnyCase(key, "ui-rounded")) return GenericFontFamily.UiRounded;
      break;
    case 12:
      if (isTextInAnyCase(key, "ui-monospace")) return GenericFontFamily.UiMonospace;
      break;
    case 13:
      if (isTextInAnyCase(key, "ui-sans-serif")) return GenericFontFamily.UiSansSerif;
      break;
  }
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords34GetAsciiCaseInsensitive(key: Bytes): FontVariantCaps | null {
  switch (key.length) {
    case 6:
      if (isTextInAnyCase(key, "normal")) return FontVariantCaps.Normal;
      break;
    case 7:
      if (isTextInAnyCase(key, "unicase")) return FontVariantCaps.Unicase;
      break;
    case 10:
      if (isTextInAnyCase(key, "small-caps")) return FontVariantCaps.SmallCaps;
      break;
    case 11:
      if (isTextInAnyCase(key, "petite-caps")) return FontVariantCaps.PetiteCaps;
      break;
    case 12:
      if (isTextInAnyCase(key, "titling-caps")) return FontVariantCaps.TitlingCaps;
      break;
    case 14:
      if (isTextInAnyCase(key, "all-small-caps")) return FontVariantCaps.AllSmallCaps;
      break;
    case 15:
      if (isTextInAnyCase(key, "all-petite-caps")) return FontVariantCaps.AllPetiteCaps;
      break;
  }
  return null;
}

function absoluteFontWeightDefault(): AbsoluteFontWeight {
  return { kind: AbsoluteFontWeightKind.Normal };
}

function fontSizeParse(input: Pinned<Parser>): FontSize {
  return fontSizeParseParse(input);
}

function fontSizeParseParse(input: Pinned<Parser>): FontSize {
  const result = caught(
    () => input.tryParse<DimensionPercentage<LengthValue>>(dimensionPercentageParse),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(result instanceof ThrownParseErrorParserError)) return { kind: FontSizeKind.Length, value: result };
  const v = caught(() => input.tryParse<AbsoluteFontSize>(absoluteFontSizeParse), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(v instanceof ThrownParseErrorParserError)) return { kind: FontSizeKind.Absolute, value: v };
  return { kind: FontSizeKind.Relative, value: relativeFontSizeParse(input) };
}

export function fontSizeParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): FontSize {
  return fontSizeParseParse(input);
}

function fontSizeToCss(self: FontSize, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return fontSizeToCssToCss(self, dest);
}

export function fontSizeToCssToCss(self: FontSize, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case FontSizeKind.Length: {
      const inner = self.value;
      return dimensionPercentageToCss(inner, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
    }
    case FontSizeKind.Absolute: {
      const inner = self.value;
      return absoluteFontSizeToCss(inner, dest);
    }
    case FontSizeKind.Relative: {
      const inner = self.value;
      return relativeFontSizeToCss(inner, dest);
    }
  }
}

/** A value for the [font-size](https://www.w3.org/TR/css-fonts-4/#font-size-prop) property. */
export const enum FontSizeKind {
  /** An explicit size. */
  Length,
  /** An absolute font size keyword. */
  Absolute,
  /** A relative font size keyword. */
  Relative,
}
export type FontSize =
  | { readonly kind: FontSizeKind.Length; readonly value: DimensionPercentage<LengthValue> }
  | { readonly kind: FontSizeKind.Absolute; readonly value: AbsoluteFontSize }
  | { readonly kind: FontSizeKind.Relative; readonly value: RelativeFontSize };

export function fontSizeIsCompatible(self: FontSize, browsers: Browsers): boolean {
  switch (self.kind) {
    case FontSizeKind.Length: {
      const l = self.value;
      if (l.kind === DimensionPercentageKind.Dimension && l.value.kind === LengthValueKind.Rem)
        return featureIsCompatible(Feature.FontSizeRem, browsers);
      return dimensionPercentageIsCompatible(l, browsers);
    }
    case FontSizeKind.Absolute:
      return absoluteFontSizeIsCompatible(self.value, browsers);
    case FontSizeKind.Relative:
      return true;
  }
}

function absoluteFontSizeFromAsciiCaseInsensitive(ident: Bytes): AbsoluteFontSize | null {
  return keywords30GetAsciiCaseInsensitive(ident);
}

function absoluteFontSizeParse(input: Pinned<Parser>): AbsoluteFontSize {
  return EnumPropertyParse<AbsoluteFontSize>(input, absoluteFontSizeFromAsciiCaseInsensitive);
}

function absoluteFontSizeToCss(self: AbsoluteFontSize, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<AbsoluteFontSize>(self, dest, strFromAbsoluteFontSize);
}

function strFromAbsoluteFontSize(v: AbsoluteFontSize): string {
  "use inline";
  switch (v) {
    case AbsoluteFontSize.XxSmall:
      return "xx-small";
    case AbsoluteFontSize.XSmall:
      return "x-small";
    case AbsoluteFontSize.Small:
      return "small";
    case AbsoluteFontSize.Medium:
      return "medium";
    case AbsoluteFontSize.Large:
      return "large";
    case AbsoluteFontSize.XLarge:
      return "x-large";
    case AbsoluteFontSize.XxLarge:
      return "xx-large";
    default:
      return "xxx-large";
  }
}

function absoluteFontSizeIsCompatible(self: AbsoluteFontSize, browsers: Browsers): boolean {
  "use inline";
  if (self === AbsoluteFontSize.XxxLarge) return featureIsCompatible(Feature.FontSizeXXXLarge, browsers);
  return true;
}

function relativeFontSizeFromAsciiCaseInsensitive(ident: Bytes): RelativeFontSize | null {
  return keywords31GetAsciiCaseInsensitive(ident);
}

function relativeFontSizeParse(input: Pinned<Parser>): RelativeFontSize {
  return EnumPropertyParse<RelativeFontSize>(input, relativeFontSizeFromAsciiCaseInsensitive);
}

function relativeFontSizeToCss(self: RelativeFontSize, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return toCss2(self, dest, strFromRelativeFontSize);
}

function strFromRelativeFontSize(v: RelativeFontSize): string {
  "use inline";
  if (v === RelativeFontSize.Smaller) return "smaller";
  return "larger";
}

/** A value for the [font-stretch](https://www.w3.org/TR/css-fonts-4/#font-stretch-prop) property. */
export const enum FontStretchKind {
  /** A font stretch keyword. */
  Keyword,
  /** A percentage. */
  Percentage,
}
export type FontStretch =
  | { readonly kind: FontStretchKind.Keyword; readonly value: FontStretchKeyword }
  | { readonly kind: FontStretchKind.Percentage; readonly value: Percentage };

export function fontStretchParse(input: Pinned<Parser>): FontStretch {
  const kw = caught(
    () => input.tryParse<FontStretchKeyword>(fontStretchKeywordParse),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(kw instanceof ThrownParseErrorParserError)) return { kind: FontStretchKind.Keyword, value: kw };
  return { kind: FontStretchKind.Percentage, value: percentageParse(input) };
}

export function fontStretchToCss(self: FontStretch, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (dest.minify) {
    const percentage = fontStretchIntoPercentage(self);
    return percentageToCss(percentage, dest);
  }
  if (self.kind === FontStretchKind.Percentage) {
    const val = self.value;
    return percentageToCss(val, dest);
  }
  return fontStretchKeywordToCss(self.value, dest);
}

function fontStretchIntoPercentage(self: FontStretch): Percentage {
  "use inline";
  if (self.kind === FontStretchKind.Percentage) return self.value;
  return fontStretchKeywordIntoPercentage(self.value);
}

export function fontStretchIsCompatible(self: FontStretch, browsers: Browsers): boolean {
  "use inline";
  if (self.kind === FontStretchKind.Percentage) return featureIsCompatible(Feature.FontStretchPercentage, browsers);
  return true;
}

function fontStretchDefault(): FontStretch {
  return { kind: FontStretchKind.Keyword, value: fontStretchKeywordDefault() };
}

function fontStretchKeywordFromAsciiCaseInsensitive(ident: Bytes): FontStretchKeyword | null {
  return keywords32GetAsciiCaseInsensitive(ident);
}

function fontStretchKeywordParse(input: Pinned<Parser>): FontStretchKeyword {
  return EnumPropertyParse<FontStretchKeyword>(input, fontStretchKeywordFromAsciiCaseInsensitive);
}

function fontStretchKeywordToCss(self: FontStretchKeyword, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<FontStretchKeyword>(self, dest, strFromFontStretchKeyword);
}

function strFromFontStretchKeyword(v: FontStretchKeyword): string {
  "use inline";
  switch (v) {
    case FontStretchKeyword.Normal:
      return "normal";
    case FontStretchKeyword.UltraCondensed:
      return "ultra-condensed";
    case FontStretchKeyword.ExtraCondensed:
      return "extra-condensed";
    case FontStretchKeyword.Condensed:
      return "condensed";
    case FontStretchKeyword.SemiCondensed:
      return "semi-condensed";
    case FontStretchKeyword.SemiExpanded:
      return "semi-expanded";
    case FontStretchKeyword.Expanded:
      return "expanded";
    case FontStretchKeyword.ExtraExpanded:
      return "extra-expanded";
    default:
      return "ultra-expanded";
  }
}

function fontStretchKeywordDefault(): FontStretchKeyword {
  return FontStretchKeyword.Normal;
}

function fontStretchKeywordIntoPercentage(self: FontStretchKeyword): Percentage {
  switch (self) {
    case FontStretchKeyword.UltraCondensed:
      return Math.fround(0.5);
    case FontStretchKeyword.ExtraCondensed:
      return Math.fround(0.625);
    case FontStretchKeyword.Condensed:
      return Math.fround(0.75);
    case FontStretchKeyword.SemiCondensed:
      return Math.fround(0.875);
    case FontStretchKeyword.Normal:
      return Math.fround(1);
    case FontStretchKeyword.SemiExpanded:
      return Math.fround(1.125);
    case FontStretchKeyword.Expanded:
      return Math.fround(1.25);
    case FontStretchKeyword.ExtraExpanded:
      return Math.fround(1.5);
    default:
      return Math.fround(2);
  }
}

/** A value for the [font-family](https://www.w3.org/TR/css-fonts-4/#font-family-prop) property. */
export const enum FontFamilyKind {
  /** A generic family name. */
  Generic,
  /** A custom family name. */
  FamilyName,
}
export type FontFamily =
  | { readonly kind: FontFamilyKind.Generic; readonly value: GenericFontFamily }
  | { readonly kind: FontFamilyKind.FamilyName; readonly value: Bytes };

export function fontFamilyParse(input: Pinned<Parser>): FontFamily {
  const result = caught(() => input.tryParse<Bytes>(p => p.expectString()), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(result instanceof ThrownParseErrorParserError)) return { kind: FontFamilyKind.FamilyName, value: result };
  const result2 = caught(
    () => input.tryParse<GenericFontFamily>(genericFontFamilyParse),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(result2 instanceof ThrownParseErrorParserError)) return { kind: FontFamilyKind.Generic, value: result2 };
  const value = input.expectIdent();
  // AST crate: ArrayListUnmanaged fed input.arena() (arena) → bumpalo Vec
  let string_: Pinned<Buf> | null = null;
  for (;;) {
    const ident = caught(() => input.tryParse<Bytes>(p => p.expectIdent()), ThrownParseErrorParserError, spareParseErrorParserError);
    if (!!(ident instanceof ThrownParseErrorParserError)) break;
    if (string_ === null) {
      const s = pinned(new Buf());
      s.add(value);
      string_ = s;
    }
    const s: Pinned<Buf> | null = string_;
    if (s !== null) {
      s.push(ch(" "));
      s.add(ident);
    }
  }
  let finalValue: Bytes;
  if (string_ !== null) {
    // On its own, a css-wide keyword is the whole declaration's value, not a name.
    finalValue = babyVecIntoBumpSlice_U8(string_);
  } else {
    if (string_ === null && isReservedCustomIdent(value)) {
      throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
    }
    finalValue = value;
  }
  return { kind: FontFamilyKind.FamilyName, value: finalValue };
}

export function fontFamilyToCss(self: FontFamily, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (self.kind === FontFamilyKind.Generic) {
    const val = self.value;
    return genericFontFamilyToCss(val, dest);
  }
  const val = self.value;
  // Generic family names such as sans-serif must be quoted if parsed as a string.
  // CSS wide keywords, as well as "default", must also be quoted.
  // https://www.w3.org/TR/css-fonts-4/#family-name-syntax
  // Browsers read a leading generic name as the keyword, whatever follows it.
  const word = split(val, letters(" ")).next() ?? val;
  if (!isReservedCustomIdent(val) && genericFontFamilyFromAsciiCaseInsensitive(word) === null) {
    // AST crate: std.Io.Writer.Allocating on dest.arena (arena) → bumpalo Vec
    const id = pinned(new Buf());
    let first: boolean = true;
    const iterator = split(val, letters(" "));
    for (;;) {
      const slice = iterator.iteratorNext();
      if (slice === null) break;
      // Without quotes, a run of blanks reads back as one.
      if (slice.length === 0) return dest.serializeString(val);
      if (first) first = false;
      else id.push(ch(" "));
      // `ArenaVec<u8>: WriteAll<Error = Infallible>` — cannot fail.
      failureOf(() => serializeIdentifier(slice, id, vecWriteAll), ThrownErrorError);
    }
    if (id.length < val.length + 2) return dest.writeStr(id.bytes());
  }
  return dest.serializeString(val);
}

export function fontFamilyIsCompatible(self: FontFamily, browsers: Browsers): boolean {
  if (self.kind === FontFamilyKind.Generic) return genericFontFamilyIsCompatible(self.value, browsers);
  return true;
}

function genericFontFamilyFromAsciiCaseInsensitive(ident: Bytes): GenericFontFamily | null {
  return keywords33GetAsciiCaseInsensitive(ident);
}

function genericFontFamilyParse(input: Pinned<Parser>): GenericFontFamily {
  return EnumPropertyParse<GenericFontFamily>(input, genericFontFamilyFromAsciiCaseInsensitive);
}

function genericFontFamilyToCss(self: GenericFontFamily, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return toCss2(self, dest, strFromGenericFontFamily);
}

function strFromGenericFontFamily(v: GenericFontFamily): string {
  switch (v) {
    case GenericFontFamily.Serif:
      return "serif";
    case GenericFontFamily.SansSerif:
      return "sans-serif";
    case GenericFontFamily.Cursive:
      return "cursive";
    case GenericFontFamily.Fantasy:
      return "fantasy";
    case GenericFontFamily.Monospace:
      return "monospace";
    case GenericFontFamily.SystemUi:
      return "system-ui";
    case GenericFontFamily.Emoji:
      return "emoji";
    case GenericFontFamily.Math:
      return "math";
    case GenericFontFamily.Fangsong:
      return "fangsong";
    case GenericFontFamily.UiSerif:
      return "ui-serif";
    case GenericFontFamily.UiSansSerif:
      return "ui-sans-serif";
    case GenericFontFamily.UiMonospace:
      return "ui-monospace";
    default:
      return "ui-rounded";
  }
}

function genericFontFamilyIsCompatible(self: GenericFontFamily, browsers: Browsers): boolean {
  "use inline";
  switch (self) {
    case GenericFontFamily.SystemUi:
      return featureIsCompatible(Feature.FontFamilySystemUi, browsers);
    case GenericFontFamily.UiSerif:
    case GenericFontFamily.UiSansSerif:
    case GenericFontFamily.UiMonospace:
    case GenericFontFamily.UiRounded:
      return featureIsCompatible(Feature.ExtendedSystemFonts, browsers);
    default:
      return true;
  }
}

/** A value for the [font-style](https://www.w3.org/TR/css-fonts-4/#font-style-prop) property. */
export const enum FontStyleKind {
  /** Normal font style. */
  Normal,
  /** Italic font style. */
  Italic,
  /** Oblique font style, with a custom angle. */
  Oblique,
}
export type FontStyle =
  | { readonly kind: FontStyleKind.Normal }
  | { readonly kind: FontStyleKind.Italic }
  | { readonly kind: FontStyleKind.Oblique; readonly value: Angle };

function fontStyleDefault(): FontStyle {
  return { kind: FontStyleKind.Normal };
}

export function fontStyleParse(input: Pinned<Parser>): FontStyle {
  const location = input.currentSourceLocation();
  const ident = input.expectIdent();
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("normal"))) return { kind: FontStyleKind.Normal };
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("italic"))) return { kind: FontStyleKind.Italic };
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("oblique"))) {
    let angle: Angle;
    try {
      angle = input.tryParse<Angle>(angleParse);
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      angle = fontStyleDefaultObliqueAngle();
    }
    return { kind: FontStyleKind.Oblique, value: angle };
  }
  throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: ident }));
}

export function fontStyleToCss(self: FontStyle, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case FontStyleKind.Normal:
      return dest.writeStrString("normal");
    case FontStyleKind.Italic:
      return dest.writeStrString("italic");
    case FontStyleKind.Oblique: {
      const angle = self.value;
      const result = dest.writeStrString("oblique");
      if (result instanceof ThrownPrintErr) return result;
      if (!equalsAngle(angle, fontStyleDefaultObliqueAngle())) {
        const writeChar = dest.writeChar(ch(" "));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
        const css = angleToCss(angle, dest);
        if (css instanceof ThrownPrintErr) return css;
      }
      return true;
    }
  }
}

export function fontStyleIsCompatible(self: FontStyle, browsers: Browsers): boolean {
  "use inline";
  if (self.kind === FontStyleKind.Oblique) {
    const angle = self.value;
    if (!equalsAngle(angle, fontStyleDefaultObliqueAngle())) return featureIsCompatible(Feature.FontStyleObliqueAngle, browsers);
    return true;
  }
  return true;
}

export function fontStyleDefaultObliqueAngle(): Angle {
  return { kind: AngleKind.Deg, value: Math.fround(14) };
}

function fontVariantCapsFromAsciiCaseInsensitive(ident: Bytes): FontVariantCaps | null {
  return keywords34GetAsciiCaseInsensitive(ident);
}

function fontVariantCapsParse(input: Pinned<Parser>): FontVariantCaps {
  return EnumPropertyParse<FontVariantCaps>(input, fontVariantCapsFromAsciiCaseInsensitive);
}

export function fontVariantCapsParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): FontVariantCaps {
  return EnumPropertyParse<FontVariantCaps>(input, fontVariantCapsFromAsciiCaseInsensitive);
}

function fontVariantCapsToCss(self: FontVariantCaps, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<FontVariantCaps>(self, dest, strFromFontVariantCaps);
}

export function fontVariantCapsToCssToCss(self: FontVariantCaps, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<FontVariantCaps>(self, dest, strFromFontVariantCaps);
}

function strFromFontVariantCaps(v: FontVariantCaps): string {
  "use inline";
  switch (v) {
    case FontVariantCaps.Normal:
      return "normal";
    case FontVariantCaps.SmallCaps:
      return "small-caps";
    case FontVariantCaps.AllSmallCaps:
      return "all-small-caps";
    case FontVariantCaps.PetiteCaps:
      return "petite-caps";
    case FontVariantCaps.AllPetiteCaps:
      return "all-petite-caps";
    case FontVariantCaps.Unicase:
      return "unicase";
    default:
      return "titling-caps";
  }
}

const FONT_PROPERTY_FONT_FAMILY: FontProperty = 1 << 0;

const FONT_PROPERTY_FONT_SIZE: FontProperty = 1 << 1;

const FONT_PROPERTY_FONT_STRETCH: FontProperty = 1 << 4;

const FONT_PROPERTY_FONT_STYLE: FontProperty = 1 << 2;

const FONT_PROPERTY_FONT_VARIANT_CAPS: FontProperty = 1 << 6;

const FONT_PROPERTY_FONT_WEIGHT: FontProperty = 1 << 3;

const FONT_PROPERTY_LINE_HEIGHT: FontProperty = 1 << 5;

function fontVariantCapsDefault(): FontVariantCaps {
  return FontVariantCaps.Normal;
}

function fontVariantCapsIsCss2(self: FontVariantCaps): boolean {
  "use inline";
  if (self === FontVariantCaps.Normal || self === FontVariantCaps.SmallCaps) return true;
  return false;
}

function fontVariantCapsParseCss2(input: Pinned<Parser>): FontVariantCaps {
  const fontVariantCaps = fontVariantCapsParse(input);
  if (!fontVariantCapsIsCss2(fontVariantCaps)) {
    throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
  }
  return fontVariantCaps;
}

export function fontVariantCapsIsCompatible(self: FontVariantCaps, given: Browsers): boolean {
  return true;
}

/** A value for the [line-height](https://www.w3.org/TR/2020/WD-css-inline-3-20200827/#propdef-line-height) property. */
export const enum LineHeightKind {
  /** The UA sets the line height based on the font. */
  Normal,
  /** A multiple of the element's font size. */
  Number,
  /** An explicit height. */
  Length,
}
export type LineHeight =
  | { readonly kind: LineHeightKind.Normal }
  | { readonly kind: LineHeightKind.Number; readonly value: f32 }
  | { readonly kind: LineHeightKind.Length; readonly value: DimensionPercentage<LengthValue> };

export function lineHeightParse(input: Pinned<Parser>): LineHeight {
  let result: true | ThrownParseErrorParserError;
  try {
    input.tryParseAParserVoid(p => {
      p.expectIdentMatching(letters("normal"));
    });
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result = e;
  }
  if (!(result instanceof ThrownParseErrorParserError)) return { kind: LineHeightKind.Normal };
  const n = caught(() => input.tryParse<f32>(cssNumberFnsParse), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(n instanceof ThrownParseErrorParserError)) return { kind: LineHeightKind.Number, value: n };
  return { kind: LineHeightKind.Length, value: dimensionPercentageParse(input) };
}

export function lineHeightToCss(self: LineHeight, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case LineHeightKind.Normal:
      return dest.writeStrString("normal");
    case LineHeightKind.Number:
      return cssNumberFnsToCss(self.value, dest);
    case LineHeightKind.Length:
      return dimensionPercentageToCss(self.value, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
  }
}

export function lineHeightIsCompatible(self: LineHeight, browsers: Browsers): boolean {
  "use inline";
  if (self.kind === LineHeightKind.Length) return dimensionPercentageIsCompatible(self.value, browsers);
  return true;
}

function lineHeightDefault(): LineHeight {
  return { kind: LineHeightKind.Normal };
}

/** A value for the [font](https://www.w3.org/TR/css-fonts-4/#font-prop) shorthand property. */
export class Font implements Value {
  constructor(
    /** The font family. */
    readonly family: Inline<Pinned<Vec<FontFamily>>>,
    /** The font size. */
    readonly size: FontSize,
    /** The font style. */
    readonly style: FontStyle,
    /** The font weight. */
    readonly weight: FontWeight,
    /** The font stretch. */
    readonly stretch: FontStretch,
    /** The line height. */
    readonly lineHeight: LineHeight,
    /** How the text should be capitalized. Only CSS 2.1 values are supported. */
    readonly variantCaps: FontVariantCaps,
  ) {}

  deepClone(this: Pinned<Font>): Font {
    "use inline";
    return new Font(
      vecDeepClone(this.family, fontFamilyDeepClone),
      fontSizeDeepClone(this.size),
      this.style,
      this.weight,
      this.stretch,
      lineHeightDeepClone(this.lineHeight),
      this.variantCaps,
    );
  }

  eql(this: Pinned<Font>, other: Pinned<Font>): boolean {
    return (
      vecEql(this.family, other.family, fontFamilyEql) &&
      fontSizeEql(this.size, other.size) &&
      fontStyleEql(this.style, other.style) &&
      fontWeightEql(this.weight, other.weight) &&
      fontStretchEql(this.stretch, other.stretch) &&
      lineHeightEql(this.lineHeight, other.lineHeight) &&
      fontVariantCapsEql(this.variantCaps, other.variantCaps)
    );
  }

  static parse(input: Pinned<Parser>): Font {
    let style: FontStyle | null = null;
    let weight: FontWeight | null = null;
    let stretch: FontStretch | null = null;
    let variantCaps: FontVariantCaps | null = null;
    let count: i32 = 0;
    let finalSize: FontSize;
    for (;;) {
      // Skip "normal" since it is valid for several properties, but we don't know which ones it will be used for yet.
      let result: true | ThrownParseErrorParserError;
      try {
        input.tryParseAParserVoid(i => {
          i.expectIdentMatching(letters("normal"));
        });
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        spareParseErrorParserError(e);
        result = e;
      }
      if (!(result instanceof ThrownParseErrorParserError)) {
        count = (count + 1) | 0;
        continue;
      }
      if (style === null) {
        const result = caught(() => input.tryParse<FontStyle>(fontStyleParse), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!(result instanceof ThrownParseErrorParserError)) {
          style = result;
          count = (count + 1) | 0;
          continue;
        }
      }
      if (weight === null) {
        const result = caught(() => input.tryParse<FontWeight>(fontWeightParse), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!(result instanceof ThrownParseErrorParserError)) {
          weight = result;
          count = (count + 1) | 0;
          continue;
        }
      }
      if (variantCaps === null) {
        const result = caught(
          () => input.tryParse<FontVariantCaps>(fontVariantCapsParseCss2),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        if (!(result instanceof ThrownParseErrorParserError)) {
          variantCaps = result;
          count = (count + 1) | 0;
          continue;
        }
      }
      if (stretch === null) {
        const result = caught(
          () => input.tryParse<FontStretchKeyword>(fontStretchKeywordParse),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        if (!(result instanceof ThrownParseErrorParserError)) {
          stretch = { kind: FontStretchKind.Keyword, value: result } as FontStretch | null;
          count = (count + 1) | 0;
          continue;
        }
      }
      finalSize = fontSizeParse(input);
      break;
    }
    if (count > 4) throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_declaration }));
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
    const lineHeight = !(result instanceof ThrownParseErrorParserError) ? lineHeightParse(input) : null;
    const family = pinned(input.parseCommaSeparated(fontFamilyParse));
    return new Font(
      family.moved(),
      finalSize,
      style ?? fontStyleDefault(),
      weight ?? fontWeightDefault(),
      stretch ?? fontStretchDefault(),
      lineHeight ?? lineHeightDefault(),
      variantCaps ?? fontVariantCapsDefault(),
    );
  }

  toCss(this: Pinned<Font>, dest: Pinned<Printer>): true | ThrownPrintErr {
    if (!equalsFontStyle(this.style, fontStyleDefault())) {
      const result = fontStyleToCss(this.style, dest);
      if (result instanceof ThrownPrintErr) return result;
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
    }
    if (this.variantCaps !== fontVariantCapsDefault()) {
      const result = fontVariantCapsToCss(this.variantCaps, dest);
      if (result instanceof ThrownPrintErr) return result;
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
    }
    if (!equalsFontWeight(this.weight, fontWeightDefault())) {
      const result = fontWeightToCss(this.weight, dest);
      if (result instanceof ThrownPrintErr) return result;
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
    }
    // `font` takes no percentage, which is what `FontStretch.toCss` minifies a keyword to.
    const stretch = this.stretch;
    if (stretch.kind === FontStretchKind.Keyword) {
      const stretch2 = stretch.value;
      if (stretch2 !== fontStretchKeywordDefault()) {
        const result = fontStretchKeywordToCss(stretch2, dest);
        if (result instanceof ThrownPrintErr) return result;
        const writeChar = dest.writeChar(ch(" "));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
      }
    }
    const result = fontSizeToCss(this.size, dest);
    if (result instanceof ThrownPrintErr) return result;
    if (!equalsLineHeight(this.lineHeight, lineHeightDefault())) {
      const delim = dest.delim(ch("/"), true);
      if (delim instanceof ThrownPrintErr) return delim;
      const css = lineHeightToCss(this.lineHeight, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    const writeChar = dest.writeChar(ch(" "));
    if (writeChar instanceof ThrownPrintErr) return writeChar;
    const len = this.family.length;
    const all = vecSliceConst<Vec<FontFamily>, FontFamily>(this.family);
    for (let idx = 0; idx < all.length; idx++) {
      const val = all[idx];
      const css = fontFamilyToCss(val, dest);
      if (css instanceof ThrownPrintErr) return css;
      if (idx < len - 1) {
        const delim = dest.delim(ch(","), false);
        if (delim instanceof ThrownPrintErr) return delim;
      }
    }
    return true;
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): Font {
    return Font.parse(input);
  }

  toCssPrinter(this: Pinned<Font>, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

const FONT_PROPERTY_FONT: FontProperty = 127;

function fontPropertyTryFromPropertyId(propertyId: PropertyIdTag): FontProperty | null {
  // Keep in sync when new Font* PropertyIdTag variants are added.
  switch (propertyId) {
    case PropertyIdTag.FontFamily:
      return FONT_PROPERTY_FONT_FAMILY;
    case PropertyIdTag.FontSize:
      return FONT_PROPERTY_FONT_SIZE;
    case PropertyIdTag.FontStyle:
      return FONT_PROPERTY_FONT_STYLE;
    case PropertyIdTag.FontWeight:
      return FONT_PROPERTY_FONT_WEIGHT;
    case PropertyIdTag.FontStretch:
      return FONT_PROPERTY_FONT_STRETCH;
    case PropertyIdTag.LineHeight:
      return FONT_PROPERTY_LINE_HEIGHT;
    case PropertyIdTag.FontVariantCaps:
      return FONT_PROPERTY_FONT_VARIANT_CAPS;
    case PropertyIdTag.Font:
      return FONT_PROPERTY_FONT;
    default:
      return null;
  }
}

export class FontHandler implements Value {
  constructor(
    public family: Pinned<Vec<FontFamily>> | null,
    public size: FontSize | null,
    public style: FontStyle | null,
    public weight: FontWeight | null,
    public stretch: FontStretch | null,
    public lineHeight: LineHeight | null,
    public variantCaps: FontVariantCaps | null,
    public flushedProperties: FontProperty,
    /** `flush` writes `font` only if the rule did: it also resets longhands with no field here. */
    public hasShorthand: boolean,
    public hasAny: boolean,
  ) {}

  static default(): FontHandler {
    "use inline";
    return new FontHandler(
      /* family */ null,
      /* size */ null,
      /* style */ null,
      /* weight */ null,
      /* stretch */ null,
      /* lineHeight */ null,
      /* variantCaps */ null,
      /* flushedProperties */ internalBitFlagsDefault(),
      /* hasShorthand */ false,
      /* hasAny */ false,
    );
  }

  handleProperty(
    this: Pinned<FontHandler>,
    property: PropertyTableProperty,
    dest: Pinned<Vec<PropertyTableProperty>>,
    context: Pinned<PropertyHandlerContext>,
  ): boolean {
    switch (property.kind) {
      case PropertyTablePropertyKind.FontFamily: {
        const val = property.value;
        // TODO: reset other properties
        if (
          this.family !== null &&
          !vecEql_FontFamily2(this.family, val) &&
          context.targets.browsers !== null &&
          !vecIsCompatible(val, context.targets.browsers)
        )
          this.flush(dest, context);
        this.family = vecDeepClone_FontFamily2(val);
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.FontSize: {
        const val = property.value;
        if (
          this.size !== null &&
          !fontSizeEql(this.size, val) &&
          context.targets.browsers !== null &&
          !genericsFontSizeIsCompatible(val, context.targets.browsers)
        )
          this.flush(dest, context);
        this.size = fontSizeDeepClone(val);
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.FontStyle: {
        const val = property.value;
        if (
          this.style !== null &&
          !fontStyleEql(this.style, val) &&
          context.targets.browsers !== null &&
          !genericsFontStyleIsCompatible(val, context.targets.browsers)
        )
          this.flush(dest, context);
        this.style = val;
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.FontWeight: {
        const val = property.value;
        if (
          this.weight !== null &&
          !fontWeightEql(this.weight, val) &&
          context.targets.browsers !== null &&
          !genericsFontWeightIsCompatible(val, context.targets.browsers)
        )
          this.flush(dest, context);
        this.weight = val;
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.FontStretch: {
        const val = property.value;
        if (
          this.stretch !== null &&
          !fontStretchEql(this.stretch, val) &&
          context.targets.browsers !== null &&
          !genericsFontStretchIsCompatible(val, context.targets.browsers)
        )
          this.flush(dest, context);
        this.stretch = val;
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.FontVariantCaps: {
        const val = property.value;
        // `arena` field dropped from PropertyHandlerContext; the
        // arena is recovered via `dest.bump()` (DeclarationList = bumpalo::Vec).
        // macro_rules! over (handler_field, Property variant, FontProperty flag)
        // for property_helper / flush_helper / push.
        if (
          this.variantCaps !== null &&
          !fontVariantCapsEql(this.variantCaps, val) &&
          context.targets.browsers !== null &&
          !genericsFontVariantCapsIsCompatible(val, context.targets.browsers)
        )
          this.flush(dest, context);
        this.variantCaps = val;
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.LineHeight: {
        const val = property.value;
        if (
          this.lineHeight !== null &&
          !lineHeightEql(this.lineHeight, val) &&
          context.targets.browsers !== null &&
          !genericsLineHeightIsCompatible(val, context.targets.browsers)
        )
          this.flush(dest, context);
        this.lineHeight = lineHeightDeepClone(val);
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.Font: {
        const val = property.value;
        if (
          this.family !== null &&
          !vecEql_FontFamily2(this.family, val.family) &&
          context.targets.browsers !== null &&
          !vecIsCompatible(val.family, context.targets.browsers)
        )
          this.flush(dest, context);
        if (
          this.size !== null &&
          !fontSizeEql(this.size, val.size) &&
          context.targets.browsers !== null &&
          !genericsFontSizeIsCompatible(val.size, context.targets.browsers)
        )
          this.flush(dest, context);
        if (
          this.style !== null &&
          !fontStyleEql(this.style, val.style) &&
          context.targets.browsers !== null &&
          !genericsFontStyleIsCompatible(val.style, context.targets.browsers)
        )
          this.flush(dest, context);
        if (
          this.weight !== null &&
          !fontWeightEql(this.weight, val.weight) &&
          context.targets.browsers !== null &&
          !genericsFontWeightIsCompatible(val.weight, context.targets.browsers)
        )
          this.flush(dest, context);
        if (
          this.stretch !== null &&
          !fontStretchEql(this.stretch, val.stretch) &&
          context.targets.browsers !== null &&
          !genericsFontStretchIsCompatible(val.stretch, context.targets.browsers)
        )
          this.flush(dest, context);
        if (
          this.lineHeight !== null &&
          !lineHeightEql(this.lineHeight, val.lineHeight) &&
          context.targets.browsers !== null &&
          !genericsLineHeightIsCompatible(val.lineHeight, context.targets.browsers)
        )
          this.flush(dest, context);
        if (
          this.variantCaps !== null &&
          !fontVariantCapsEql(this.variantCaps, val.variantCaps) &&
          context.targets.browsers !== null &&
          !genericsFontVariantCapsIsCompatible(val.variantCaps, context.targets.browsers)
        )
          this.flush(dest, context);
        this.family = vecDeepClone_FontFamily2(val.family);
        this.size = cloneFontSize(val.size);
        this.style = val.style;
        this.weight = val.weight;
        this.stretch = val.stretch;
        this.lineHeight = cloneLineHeight(val.lineHeight);
        this.variantCaps = val.variantCaps;
        this.hasShorthand = true;
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.Unparsed: {
        const val = property.value;
        if (isFontProperty(val.propertyId)) {
          this.flush(dest, context);
          this.flushedProperties |= fontPropertyTryFromPropertyId(propertyIdTag(val.propertyId))!;
          dest.push(propertyDeepClone(property));
        } else {
          return false;
        }
        break;
      }
      case PropertyTablePropertyKind.Custom: {
        const val = property.value;
        // `font` resets `font-kerning` and the like, so they stay behind a buffered `font`.
        if (
          this.hasShorthand &&
          startsWithCaseInsensitiveAscii(vendorPrefixStripFrom(customPropertyNameAsStr(val.name))[1], letters("font-"))
        )
          this.flush(dest, context);
        return false;
      }
      default:
        return false;
    }
    return true;
  }

  finalize(this: Pinned<FontHandler>, decls: Pinned<Vec<PropertyTableProperty>>, context: Pinned<PropertyHandlerContext>): void {
    "use inline";
    this.flush(decls, context);
    this.flushedProperties = 0;
  }

  flush(this: Pinned<FontHandler>, decls: Pinned<Vec<PropertyTableProperty>>, context: Pinned<PropertyHandlerContext>): void {
    if (!this.hasAny) return;
    this.hasAny = false;
    const hasShorthand = this.hasShorthand;
    this.hasShorthand = false;
    const old = this.family;
    this.family = null;
    let family = old;
    if ((this.flushedProperties & FONT_PROPERTY_FONT_FAMILY) !== FONT_PROPERTY_FONT_FAMILY)
      family = compatibleFontFamily(family, !context.targets.shouldCompileSame(Feature.FontFamilySystemUi));
    const size = this.size;
    this.size = null;
    const style = this.style;
    this.style = null;
    const weight = this.weight;
    this.weight = null;
    const stretch = this.stretch;
    this.stretch = null;
    const lineHeight = this.lineHeight;
    this.lineHeight = null;
    const variantCaps = this.variantCaps;
    this.variantCaps = null;
    if (
      family !== null &&
      size !== null &&
      style !== null &&
      weight !== null &&
      stretch !== null &&
      lineHeight !== null &&
      variantCaps !== null &&
      hasShorthand
    ) {
      const stretch2 = stretch;
      const isKeyword = stretch2.kind === FontStretchKind.Keyword;
      decls.push({
        kind: PropertyTablePropertyKind.Font,
        value: pinned(
          new Font(
            family.moved(),
            size,
            style,
            weight,
            isKeyword ? stretch2 : fontStretchDefault(),
            lineHeight,
            fontVariantCapsIsCss2(variantCaps) ? variantCaps : fontVariantCapsDefault(),
          ),
        ),
      });
      this.flushedProperties |= FONT_PROPERTY_FONT;
      // The `font` property only accepts CSS 2.1 values for font-variant caps.
      // If we have a CSS 3+ value, we need to add a separate property.
      if (!fontVariantCapsIsCss2(variantCaps)) {
        decls.push({ kind: PropertyTablePropertyKind.FontVariantCaps, value: variantCaps });
        this.flushedProperties |= FONT_PROPERTY_FONT_VARIANT_CAPS;
      }
      // Nor does it accept a percentage for font-stretch.
      if (!isKeyword) {
        decls.push({ kind: PropertyTablePropertyKind.FontStretch, value: stretch2 });
        this.flushedProperties |= FONT_PROPERTY_FONT_STRETCH;
        return;
      }
      return;
    }
    if (family !== null) {
      decls.push({ kind: PropertyTablePropertyKind.FontFamily, value: family });
      this.flushedProperties |= FONT_PROPERTY_FONT_FAMILY;
    }
    if (size !== null) {
      decls.push({ kind: PropertyTablePropertyKind.FontSize, value: size });
      this.flushedProperties |= FONT_PROPERTY_FONT_SIZE;
    }
    if (style !== null) {
      decls.push({ kind: PropertyTablePropertyKind.FontStyle, value: style });
      this.flushedProperties |= FONT_PROPERTY_FONT_STYLE;
    }
    if (variantCaps !== null) {
      decls.push({ kind: PropertyTablePropertyKind.FontVariantCaps, value: variantCaps });
      this.flushedProperties |= FONT_PROPERTY_FONT_VARIANT_CAPS;
    }
    if (weight !== null) {
      decls.push({ kind: PropertyTablePropertyKind.FontWeight, value: weight });
      this.flushedProperties |= FONT_PROPERTY_FONT_WEIGHT;
    }
    if (stretch !== null) {
      decls.push({ kind: PropertyTablePropertyKind.FontStretch, value: stretch });
      this.flushedProperties |= FONT_PROPERTY_FONT_STRETCH;
    }
    if (lineHeight !== null) {
      decls.push({ kind: PropertyTablePropertyKind.LineHeight, value: lineHeight });
      this.flushedProperties |= FONT_PROPERTY_LINE_HEIGHT;
    }
  }
}

function isSystemUi(f: FontFamily): boolean {
  "use inline";
  if (f.kind === FontFamilyKind.Generic && f.value === GenericFontFamily.SystemUi) return true;
  return false;
}

const DEFAULT_SYSTEM_FONTS: Lasting<Bytes[]> = DEFAULT_SYSTEM_FONTS_TABLE;

function compatibleFontFamily(family: Pinned<Vec<FontFamily>> | null, isSupported: boolean): Pinned<Vec<FontFamily>> | null {
  if (isSupported) return family;
  if (family !== null) {
    // Iterating the slice while inserting into `families` mid-loop would
    // alias the &mut needed for `insert` (and `insert` may reallocate,
    // invalidating the iterator).
    // Capture the system-ui index first, drop the borrow, then
    // perform the inserts using the captured index.
    const all = vecSliceConst<Vec<FontFamily>, FontFamily>(family);
    const i = positionFrom(0, all.length, i => isSystemUi(all[i]));
    if (i !== null) {
      let at: usize = i + 1;
      for (const name of DEFAULT_SYSTEM_FONTS) {
        const fallback: FontFamily = { kind: FontFamilyKind.FamilyName, value: name };
        // A fallback the list already names is not added a second time.
        const fontFamilys = vecSliceConst<Vec<FontFamily>, FontFamily>(family);
        const j = positionFrom(0, fontFamilys.length, i2 => equalsFontFamily(fontFamilys[i2], fallback));
        if (j !== null && j < i) continue;
        if (j !== null) vecOrderedRemove(family, j);
        family.insert(at, fallback);
        at++;
      }
    }
  }
  return family;
}

function isFontProperty(propertyId: PropertyId): boolean {
  "use inline";
  switch (propertyId.kind) {
    case PropertyIdKind.FontFamily:
    case PropertyIdKind.FontSize:
    case PropertyIdKind.FontStyle:
    case PropertyIdKind.FontWeight:
    case PropertyIdKind.FontStretch:
    case PropertyIdKind.FontVariantCaps:
    case PropertyIdKind.LineHeight:
    case PropertyIdKind.Font:
      return true;
    default:
      return false;
  }
}

export class OfFontStretch {
  static parse(input: Pinned<Parser>): FontStretch {
    "use inline";
    return genericsFontStretchParse(input);
  }

  static clone(self: FontStretch): FontStretch {
    "use inline";
    return self;
  }

  static toCss(fontStretch: FontStretch, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return genericsFontStretchToCss(fontStretch, dest);
  }

  static eq(self: FontStretch, other: FontStretch): boolean {
    "use inline";
    return fontStretchEq(self, other);
  }
}

export class OfFontWeight {
  static parse(input: Pinned<Parser>): FontWeight {
    "use inline";
    return genericsFontWeightParse(input);
  }

  static clone(self: FontWeight): FontWeight {
    "use inline";
    return self;
  }

  static toCss(fontWeight: FontWeight, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return genericsFontWeightToCss(fontWeight, dest);
  }

  static eq(self: FontWeight, other: FontWeight): boolean {
    "use inline";
    return fontWeightEq(self, other);
  }
}
