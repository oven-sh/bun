"use on demand";
"use among threads";
import { Ref, caught, isSomeAnd, unreachable } from "../../../rust/core.ts";
import { isSameInAnyCase } from "../../../rust/highway.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { ThrownPrintErr } from "../../common/records.ts";
import { Feature as CssCompatFeature, featureIsCompatible } from "../compat.ts";
import type { PropertyHandlerContext } from "../context.ts";
import { CssTokenKind, type Parser, type ParserOptions, vendorPrefixToCss } from "../css-parser.ts";
import {
  type ParserError,
  ParserErrorTag,
  ThrownParseErrorParserError,
  parserErrorIntoParserError,
  spareParseErrorParserError,
  thrownParseErrorParserError,
} from "../error.ts";
import { VENDOR_PREFIX_MOZ, VENDOR_PREFIX_NONE, VENDOR_PREFIX_WEBKIT, type VendorPrefix, vendorPrefixIter } from "../index.ts";
import { PropertyCategory } from "../logical.ts";
import { Feature as CssPrefixesFeature } from "../prefixes.ts";
import type { Printer } from "../printer.ts";
import { PropertyIdKind, PropertyIdTag, type PropertyTableProperty, PropertyTablePropertyKind, propertyIdTag } from "./property-table.ts";
import type { Browsers } from "../targets.ts";
import {
  type LengthValue,
  dimensionPercentageParseNonNegative,
  lengthValueClone,
  lengthValueEq,
  lengthValueToCssToCss,
} from "../values/length.ts";
import {
  type DimensionPercentage,
  OfDimensionPercentageLengthValue,
  dimensionPercentageClone,
  dimensionPercentageEq_136,
  dimensionPercentageIsCompatible,
  dimensionPercentageParse,
  dimensionPercentageToCss,
} from "../values/percentage.ts";
import { type Ratio, ratioParse } from "../values/ratio.ts";

function cloneMaxSize(maxSize: MaxSize): MaxSize {
  switch (maxSize.kind) {
    case MaxSizeKind.None:
      return { kind: MaxSizeKind.None };
    case MaxSizeKind.LengthPercentage:
      return { kind: MaxSizeKind.LengthPercentage, value: dimensionPercentageClone<LengthValue>(maxSize.value, lengthValueClone) };
    case MaxSizeKind.MinContent:
      return { kind: MaxSizeKind.MinContent, value: maxSize.value };
    case MaxSizeKind.MaxContent:
      return { kind: MaxSizeKind.MaxContent, value: maxSize.value };
    case MaxSizeKind.FitContent:
      return { kind: MaxSizeKind.FitContent, value: maxSize.value };
    case MaxSizeKind.FitContentFunction:
      return { kind: MaxSizeKind.FitContentFunction, value: dimensionPercentageClone<LengthValue>(maxSize.value, lengthValueClone) };
    case MaxSizeKind.Stretch:
      return { kind: MaxSizeKind.Stretch, value: maxSize.value };
    case MaxSizeKind.Contain:
      return { kind: MaxSizeKind.Contain };
  }
}

function cloneSize(size: Size): Size {
  switch (size.kind) {
    case SizeKind.Auto:
      return { kind: SizeKind.Auto };
    case SizeKind.LengthPercentage:
      return { kind: SizeKind.LengthPercentage, value: dimensionPercentageClone<LengthValue>(size.value, lengthValueClone) };
    case SizeKind.MinContent:
      return { kind: SizeKind.MinContent, value: size.value };
    case SizeKind.MaxContent:
      return { kind: SizeKind.MaxContent, value: size.value };
    case SizeKind.FitContent:
      return { kind: SizeKind.FitContent, value: size.value };
    case SizeKind.FitContentFunction:
      return { kind: SizeKind.FitContentFunction, value: dimensionPercentageClone<LengthValue>(size.value, lengthValueClone) };
    case SizeKind.Stretch:
      return { kind: SizeKind.Stretch, value: size.value };
    case SizeKind.Contain:
      return { kind: SizeKind.Contain };
  }
}

function equalsMaxSize(maxSize: MaxSize, maxSize2: MaxSize): boolean {
  switch (maxSize.kind) {
    case MaxSizeKind.None:
      return maxSize2.kind === MaxSizeKind.None;
    case MaxSizeKind.LengthPercentage:
      return maxSize2.kind === MaxSizeKind.LengthPercentage && dimensionPercentageEq_136(maxSize.value, maxSize2.value, lengthValueEq);
    case MaxSizeKind.MinContent:
      return maxSize2.kind === MaxSizeKind.MinContent && maxSize.value === maxSize2.value;
    case MaxSizeKind.MaxContent:
      return maxSize2.kind === MaxSizeKind.MaxContent && maxSize.value === maxSize2.value;
    case MaxSizeKind.FitContent:
      return maxSize2.kind === MaxSizeKind.FitContent && maxSize.value === maxSize2.value;
    case MaxSizeKind.FitContentFunction:
      return maxSize2.kind === MaxSizeKind.FitContentFunction && dimensionPercentageEq_136(maxSize.value, maxSize2.value, lengthValueEq);
    case MaxSizeKind.Stretch:
      return maxSize2.kind === MaxSizeKind.Stretch && maxSize.value === maxSize2.value;
    case MaxSizeKind.Contain:
      return maxSize2.kind === MaxSizeKind.Contain;
  }
}

function equalsSize(size: Size, size2: Size): boolean {
  switch (size.kind) {
    case SizeKind.Auto:
      return size2.kind === SizeKind.Auto;
    case SizeKind.LengthPercentage:
      return size2.kind === SizeKind.LengthPercentage && dimensionPercentageEq_136(size.value, size2.value, lengthValueEq);
    case SizeKind.MinContent:
      return size2.kind === SizeKind.MinContent && size.value === size2.value;
    case SizeKind.MaxContent:
      return size2.kind === SizeKind.MaxContent && size.value === size2.value;
    case SizeKind.FitContent:
      return size2.kind === SizeKind.FitContent && size.value === size2.value;
    case SizeKind.FitContentFunction:
      return size2.kind === SizeKind.FitContentFunction && dimensionPercentageEq_136(size.value, size2.value, lengthValueEq);
    case SizeKind.Stretch:
      return size2.kind === SizeKind.Stretch && size.value === size2.value;
    case SizeKind.Contain:
      return size2.kind === SizeKind.Contain;
  }
}

type SizeProperty = u16;

export const enum BoxSizing {
  /** Exclude the margin/border/padding from the width and height. */
  ContentBox,
  /** Include the padding and border (but not the margin) in the width and height. */
  BorderBox,
}

export function boxSizingParse(input: Pinned<Parser>): BoxSizing {
  const location = input.currentSourceLocation();
  const ident = input.expectIdent();
  if (isSameInAnyCase(ident, letters("content-box"), true)) return BoxSizing.ContentBox;
  if (isSameInAnyCase(ident, letters("border-box"), true)) return BoxSizing.BorderBox;
  throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: ident }));
}

export function boxSizingToCss(self: BoxSizing, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return dest.writeStrString(self === BoxSizing.ContentBox ? "content-box" : "border-box");
}

function internalBitFlagsDefault(): u16 {
  return 0;
}

export const enum SizeKind {
  /** The `auto` keyworda */
  Auto,
  /** An explicit length or percentage. */
  LengthPercentage,
  /** The `min-content` keyword. */
  MinContent,
  /** The `max-content` keyword. */
  MaxContent,
  /** The `fit-content` keyword. */
  FitContent,
  /** The `fit-content()` function. */
  FitContentFunction,
  /** The `stretch` keyword, or the `-webkit-fill-available` or `-moz-available` prefixed keywords. */
  Stretch,
  /** The `contain` keyword. */
  Contain,
}
export type Size =
  | { readonly kind: SizeKind.Auto }
  | { readonly kind: SizeKind.LengthPercentage; readonly value: DimensionPercentage<LengthValue> }
  | { readonly kind: SizeKind.MinContent; readonly value: VendorPrefix }
  | { readonly kind: SizeKind.MaxContent; readonly value: VendorPrefix }
  | { readonly kind: SizeKind.FitContent; readonly value: VendorPrefix }
  | { readonly kind: SizeKind.FitContentFunction; readonly value: DimensionPercentage<LengthValue> }
  | { readonly kind: SizeKind.Stretch; readonly value: VendorPrefix }
  | { readonly kind: SizeKind.Contain };

export function sizeParse(input: Pinned<Parser>): Size {
  let res: Size | ThrownParseErrorParserError;
  try {
    res = input.tryParse<Size>(i => {
      const ident = i.expectIdent();
      if (isSameInAnyCase(ident, letters("auto"), true)) return { kind: SizeKind.Auto };
      if (isSameInAnyCase(ident, letters("min-content"), true)) return { kind: SizeKind.MinContent, value: VENDOR_PREFIX_NONE };
      if (isSameInAnyCase(ident, letters("-webkit-min-content"), true)) return { kind: SizeKind.MinContent, value: VENDOR_PREFIX_WEBKIT };
      if (isSameInAnyCase(ident, letters("-moz-min-content"), true)) return { kind: SizeKind.MinContent, value: VENDOR_PREFIX_MOZ };
      if (isSameInAnyCase(ident, letters("max-content"), true)) return { kind: SizeKind.MaxContent, value: VENDOR_PREFIX_NONE };
      if (isSameInAnyCase(ident, letters("-webkit-max-content"), true)) return { kind: SizeKind.MaxContent, value: VENDOR_PREFIX_WEBKIT };
      if (isSameInAnyCase(ident, letters("-moz-max-content"), true)) return { kind: SizeKind.MaxContent, value: VENDOR_PREFIX_MOZ };
      if (isSameInAnyCase(ident, letters("stretch"), true)) return { kind: SizeKind.Stretch, value: VENDOR_PREFIX_NONE };
      if (isSameInAnyCase(ident, letters("-webkit-fill-available"), true)) return { kind: SizeKind.Stretch, value: VENDOR_PREFIX_WEBKIT };
      if (isSameInAnyCase(ident, letters("-moz-available"), true)) return { kind: SizeKind.Stretch, value: VENDOR_PREFIX_MOZ };
      if (isSameInAnyCase(ident, letters("fit-content"), true)) return { kind: SizeKind.FitContent, value: VENDOR_PREFIX_NONE };
      if (isSameInAnyCase(ident, letters("-webkit-fit-content"), true)) return { kind: SizeKind.FitContent, value: VENDOR_PREFIX_WEBKIT };
      if (isSameInAnyCase(ident, letters("-moz-fit-content"), true)) return { kind: SizeKind.FitContent, value: VENDOR_PREFIX_MOZ };
      if (isSameInAnyCase(ident, letters("contain"), true)) return { kind: SizeKind.Contain };
      throw thrownParseErrorParserError(i.newCustomError({ kind: ParserErrorTag.invalid_value }));
    });
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    res = e;
  }
  if (!(res instanceof ThrownParseErrorParserError)) {
    const size = res as Size | ThrownParseErrorParserError;
    if (size instanceof ThrownParseErrorParserError) throw size;
    return size;
  }
  const result = caught(() => input.tryParse<DimensionPercentage<LengthValue>>(parseFitContent), ThrownParseErrorParserError);
  if (!(result instanceof ThrownParseErrorParserError)) return { kind: SizeKind.FitContentFunction, value: result };
  const lp = input.tryParse<DimensionPercentage<LengthValue>>(dimensionPercentageParseNonNegative);
  return { kind: SizeKind.LengthPercentage, value: lp };
}

export function sizeToCss(self: Size, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case SizeKind.Auto:
      return dest.writeStrString("auto");
    case SizeKind.Contain:
      return dest.writeStrString("contain");
    case SizeKind.MinContent: {
      const result = vendorPrefixToCss(self.value, dest);
      if (result instanceof ThrownPrintErr) return result;
      return dest.writeStrString("min-content");
    }
    case SizeKind.MaxContent: {
      const result = vendorPrefixToCss(self.value, dest);
      if (result instanceof ThrownPrintErr) return result;
      return dest.writeStrString("max-content");
    }
    case SizeKind.FitContent: {
      const result = vendorPrefixToCss(self.value, dest);
      if (result instanceof ThrownPrintErr) return result;
      return dest.writeStrString("fit-content");
    }
    case SizeKind.Stretch: {
      const vp = self.value;
      if (vp === VENDOR_PREFIX_NONE) return dest.writeStrString("stretch");
      if (vp === VENDOR_PREFIX_WEBKIT) return dest.writeStrString("-webkit-fill-available");
      if (vp === VENDOR_PREFIX_MOZ) return dest.writeStrString("-moz-available");
      unreachable();
    }
    case SizeKind.FitContentFunction: {
      const l = self.value;
      const result = dest.writeStrString("fit-content(");
      if (result instanceof ThrownPrintErr) return result;
      const css = dimensionPercentageToCss(l, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
      if (css instanceof ThrownPrintErr) return css;
      return dest.writeChar(ch(")"));
    }
    case SizeKind.LengthPercentage:
      return dimensionPercentageToCss(self.value, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
  }
}

function sizeIsCompatible(self: Size, browsers: Browsers): boolean {
  switch (self.kind) {
    case SizeKind.LengthPercentage:
      return dimensionPercentageIsCompatible(self.value, browsers);
    case SizeKind.MinContent:
      return featureIsCompatible(CssCompatFeature.MinContentSize, browsers);
    case SizeKind.MaxContent:
      return featureIsCompatible(CssCompatFeature.MaxContentSize, browsers);
    case SizeKind.FitContent:
      return featureIsCompatible(CssCompatFeature.FitContentSize, browsers);
    case SizeKind.FitContentFunction: {
      const l = self.value;
      return featureIsCompatible(CssCompatFeature.FitContentFunctionSize, browsers) && dimensionPercentageIsCompatible(l, browsers);
    }
    case SizeKind.Stretch: {
      const vp = self.value;
      let feature: CssCompatFeature;
      if (vp === VENDOR_PREFIX_NONE) feature = CssCompatFeature.StretchSize;
      else if (vp === VENDOR_PREFIX_WEBKIT) feature = CssCompatFeature.WebkitFillAvailableSize;
      else if (vp === VENDOR_PREFIX_MOZ) feature = CssCompatFeature.MozAvailableSize;
      else return false;
      return featureIsCompatible(feature, browsers);
    }
    case SizeKind.Contain:
      // ??? no data in mdn
      return false;
    case SizeKind.Auto:
      return true;
  }
}

export function sizeDeepClone(self: Size): Size {
  "use inline";
  // `Size` carries only `LengthPercentage`/`VendorPrefix` payloads, both `Clone`-via-derive.
  return cloneSize(self);
}

export function sizeEql(lhs: Size, rhs: Size): boolean {
  return equalsSize(lhs, rhs);
}

/**
 * A value for the [minimum](https://drafts.csswg.org/css-sizing-3/#min-size-properties)
 * and [maximum](https://drafts.csswg.org/css-sizing-3/#max-size-properties) size properties,
 * e.g. `min-width` and `max-height`.
 */
export const enum MaxSizeKind {
  /** The `none` keyword. */
  None,
  /** An explicit length or percentage. */
  LengthPercentage,
  /** The `min-content` keyword. */
  MinContent,
  /** The `max-content` keyword. */
  MaxContent,
  /** The `fit-content` keyword. */
  FitContent,
  /** The `fit-content()` function. */
  FitContentFunction,
  /** The `stretch` keyword, or the `-webkit-fill-available` or `-moz-available` prefixed keywords. */
  Stretch,
  /** The `contain` keyword. */
  Contain,
}
export type MaxSize =
  | { readonly kind: MaxSizeKind.None }
  | { readonly kind: MaxSizeKind.LengthPercentage; readonly value: DimensionPercentage<LengthValue> }
  | { readonly kind: MaxSizeKind.MinContent; readonly value: VendorPrefix }
  | { readonly kind: MaxSizeKind.MaxContent; readonly value: VendorPrefix }
  | { readonly kind: MaxSizeKind.FitContent; readonly value: VendorPrefix }
  | { readonly kind: MaxSizeKind.FitContentFunction; readonly value: DimensionPercentage<LengthValue> }
  | { readonly kind: MaxSizeKind.Stretch; readonly value: VendorPrefix }
  | { readonly kind: MaxSizeKind.Contain };

export function maxSizeParse(input: Pinned<Parser>): MaxSize {
  let res: MaxSize | ThrownParseErrorParserError;
  try {
    res = input.tryParse<MaxSize>(i => {
      const ident = i.expectIdent();
      if (isSameInAnyCase(ident, letters("none"), true)) return { kind: MaxSizeKind.None };
      if (isSameInAnyCase(ident, letters("min-content"), true)) return { kind: MaxSizeKind.MinContent, value: VENDOR_PREFIX_NONE };
      if (isSameInAnyCase(ident, letters("-webkit-min-content"), true)) {
        return { kind: MaxSizeKind.MinContent, value: VENDOR_PREFIX_WEBKIT };
      }
      if (isSameInAnyCase(ident, letters("-moz-min-content"), true)) return { kind: MaxSizeKind.MinContent, value: VENDOR_PREFIX_MOZ };
      if (isSameInAnyCase(ident, letters("max-content"), true)) return { kind: MaxSizeKind.MaxContent, value: VENDOR_PREFIX_NONE };
      if (isSameInAnyCase(ident, letters("-webkit-max-content"), true)) {
        return { kind: MaxSizeKind.MaxContent, value: VENDOR_PREFIX_WEBKIT };
      }
      if (isSameInAnyCase(ident, letters("-moz-max-content"), true)) return { kind: MaxSizeKind.MaxContent, value: VENDOR_PREFIX_MOZ };
      if (isSameInAnyCase(ident, letters("stretch"), true)) return { kind: MaxSizeKind.Stretch, value: VENDOR_PREFIX_NONE };
      if (isSameInAnyCase(ident, letters("-webkit-fill-available"), true)) {
        return { kind: MaxSizeKind.Stretch, value: VENDOR_PREFIX_WEBKIT };
      }
      if (isSameInAnyCase(ident, letters("-moz-available"), true)) return { kind: MaxSizeKind.Stretch, value: VENDOR_PREFIX_MOZ };
      if (isSameInAnyCase(ident, letters("fit-content"), true)) return { kind: MaxSizeKind.FitContent, value: VENDOR_PREFIX_NONE };
      if (isSameInAnyCase(ident, letters("-webkit-fit-content"), true)) {
        return { kind: MaxSizeKind.FitContent, value: VENDOR_PREFIX_WEBKIT };
      }
      if (isSameInAnyCase(ident, letters("-moz-fit-content"), true)) return { kind: MaxSizeKind.FitContent, value: VENDOR_PREFIX_MOZ };
      if (isSameInAnyCase(ident, letters("contain"), true)) return { kind: MaxSizeKind.Contain };
      throw thrownParseErrorParserError(i.newCustomError({ kind: ParserErrorTag.invalid_value }));
    });
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    res = e;
  }
  if (!(res instanceof ThrownParseErrorParserError)) {
    const maxSize = res as MaxSize | ThrownParseErrorParserError;
    if (maxSize instanceof ThrownParseErrorParserError) throw maxSize;
    return maxSize;
  }
  const result = caught(() => input.tryParse<DimensionPercentage<LengthValue>>(parseFitContent), ThrownParseErrorParserError);
  if (!(result instanceof ThrownParseErrorParserError)) return { kind: MaxSizeKind.FitContentFunction, value: result };
  const v = caught(
    () => input.tryParse<DimensionPercentage<LengthValue>>(dimensionPercentageParseNonNegative),
    ThrownParseErrorParserError,
  );
  if (!(v instanceof ThrownParseErrorParserError)) return { kind: MaxSizeKind.LengthPercentage, value: v };
  throw new ThrownParseErrorParserError(v.error);
}

export function maxSizeToCss(self: MaxSize, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case MaxSizeKind.None:
      return dest.writeStrString("none");
    case MaxSizeKind.Contain:
      return dest.writeStrString("contain");
    case MaxSizeKind.MinContent: {
      const result = vendorPrefixToCss(self.value, dest);
      if (result instanceof ThrownPrintErr) return result;
      return dest.writeStrString("min-content");
    }
    case MaxSizeKind.MaxContent: {
      const result = vendorPrefixToCss(self.value, dest);
      if (result instanceof ThrownPrintErr) return result;
      return dest.writeStrString("max-content");
    }
    case MaxSizeKind.FitContent: {
      const result = vendorPrefixToCss(self.value, dest);
      if (result instanceof ThrownPrintErr) return result;
      return dest.writeStrString("fit-content");
    }
    case MaxSizeKind.Stretch: {
      const vp = self.value;
      if (vp === VENDOR_PREFIX_NONE) return dest.writeStrString("stretch");
      if (vp === VENDOR_PREFIX_WEBKIT) return dest.writeStrString("-webkit-fill-available");
      if (vp === VENDOR_PREFIX_MOZ) return dest.writeStrString("-moz-available");
      unreachable();
    }
    case MaxSizeKind.FitContentFunction: {
      const l = self.value;
      const result = dest.writeStrString("fit-content(");
      if (result instanceof ThrownPrintErr) return result;
      const css = dimensionPercentageToCss(l, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
      if (css instanceof ThrownPrintErr) return css;
      return dest.writeChar(ch(")"));
    }
    case MaxSizeKind.LengthPercentage:
      return dimensionPercentageToCss(self.value, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
  }
}

function maxSizeIsCompatible(self: MaxSize, browsers: Browsers): boolean {
  switch (self.kind) {
    case MaxSizeKind.LengthPercentage:
      return dimensionPercentageIsCompatible(self.value, browsers);
    case MaxSizeKind.MinContent:
      return featureIsCompatible(CssCompatFeature.MinContentSize, browsers);
    case MaxSizeKind.MaxContent:
      return featureIsCompatible(CssCompatFeature.MaxContentSize, browsers);
    case MaxSizeKind.FitContent:
      return featureIsCompatible(CssCompatFeature.FitContentSize, browsers);
    case MaxSizeKind.FitContentFunction: {
      const l = self.value;
      return featureIsCompatible(CssCompatFeature.FitContentFunctionSize, browsers) && dimensionPercentageIsCompatible(l, browsers);
    }
    case MaxSizeKind.Stretch: {
      const vp = self.value;
      let feature: CssCompatFeature;
      if (vp === VENDOR_PREFIX_NONE) feature = CssCompatFeature.StretchSize;
      else if (vp === VENDOR_PREFIX_WEBKIT) feature = CssCompatFeature.WebkitFillAvailableSize;
      else if (vp === VENDOR_PREFIX_MOZ) feature = CssCompatFeature.MozAvailableSize;
      else return false;
      return featureIsCompatible(feature, browsers);
    }
    case MaxSizeKind.Contain:
      // ??? no data in mdn
      return false;
    case MaxSizeKind.None:
      return true;
  }
}

export function maxSizeDeepClone(self: MaxSize): MaxSize {
  "use inline";
  // `MaxSize` carries only `LengthPercentage`/`VendorPrefix` payloads, both `Clone`-via-derive.
  return cloneMaxSize(self);
}

export function maxSizeEql(lhs: MaxSize, rhs: MaxSize): boolean {
  return equalsMaxSize(lhs, rhs);
}

/** A value for the [aspect-ratio](https://drafts.csswg.org/css-sizing-4/#aspect-ratio) property. */
export class AspectRatio implements Value {
  constructor(
    /** The `auto` keyword. */
    readonly auto: boolean,
    /** A preferred aspect ratio for the box, specified as width / height. */
    readonly ratio: Ratio | null,
  ) {}

  equals(aspectRatio: AspectRatio): boolean {
    return (
      this.auto === aspectRatio.auto &&
      (this.ratio === null || aspectRatio.ratio === null
        ? this.ratio === null && aspectRatio.ratio === null
        : this.ratio.equals(aspectRatio.ratio))
    );
  }

  eqlAspectRatio(other: AspectRatio): boolean {
    return AspectRatio.eql(this, other);
  }

  deepCloneDeepClone(): AspectRatio {
    return this.deepClone();
  }

  static parse(input: Pinned<Parser>): AspectRatio {
    const location = input.currentSourceLocation();
    let result: true | ThrownParseErrorParserError;
    try {
      input.tryParseAParserVoid(i => {
        i.expectIdentMatching(letters("auto"));
      });
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      result = e;
    }
    let auto: true | ThrownParseErrorParserError = result;
    const ratio = caught(() => input.tryParse<Ratio>(ratioParse), ThrownParseErrorParserError);
    if (auto instanceof ThrownParseErrorParserError) {
      try {
        input.tryParseAParserVoid(i => {
          i.expectIdentMatching(letters("auto"));
        });
        auto = true;
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        auto = e;
      }
    }
    if (auto instanceof ThrownParseErrorParserError && ratio instanceof ThrownParseErrorParserError) {
      throw thrownParseErrorParserError(
        location.newCustomError<ParserError>({ kind: ParserErrorTag.invalid_value }, parserErrorIntoParserError),
      );
    }
    const x = !(auto instanceof ThrownParseErrorParserError);
    let ratio2: Ratio | null;
    try {
      if (ratio instanceof ThrownParseErrorParserError) throw ratio;
      ratio2 = ratio;
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      ratio2 = null;
    }
    return new AspectRatio(x, ratio2);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    if (this.auto) {
      const result = dest.writeStrString("auto");
      if (result instanceof ThrownPrintErr) return result;
    }
    const ratio = this.ratio;
    if (ratio !== null) {
      if (this.auto) {
        const result = dest.writeChar(ch(" "));
        if (result instanceof ThrownPrintErr) return result;
      }
      const result = ratio.toCss(dest);
      if (result instanceof ThrownPrintErr) return result;
    }
    return true;
  }

  deepClone(): AspectRatio {
    "use inline";
    // `Ratio` is two `f32`s; #[derive(Clone)] is exact.
    return this;
  }

  static eql(lhs: AspectRatio, rhs: AspectRatio): boolean {
    return lhs.equals(rhs);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): AspectRatio {
    return AspectRatio.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

function parseFitContent(input: Pinned<Parser>): DimensionPercentage<LengthValue> {
  "use inline";
  input.expectFunctionMatching(letters("fit-content"));
  return input.parseNestedBlock(dimensionPercentageParse);
}

function sizePropertyTryFromPropertyIdTag(propertyId: PropertyIdTag): SizeProperty | null {
  switch (propertyId) {
    case PropertyIdTag.Width:
      return SIZE_PROPERTY_WIDTH;
    case PropertyIdTag.Height:
      return SIZE_PROPERTY_HEIGHT;
    case PropertyIdTag.MinWidth:
      return SIZE_PROPERTY_MIN_WIDTH;
    case PropertyIdTag.MinHeight:
      return SIZE_PROPERTY_MIN_HEIGHT;
    case PropertyIdTag.MaxWidth:
      return SIZE_PROPERTY_MAX_WIDTH;
    case PropertyIdTag.MaxHeight:
      return SIZE_PROPERTY_MAX_HEIGHT;
    case PropertyIdTag.BlockSize:
      return SIZE_PROPERTY_BLOCK_SIZE;
    case PropertyIdTag.InlineSize:
      return SIZE_PROPERTY_INLINE_SIZE;
    case PropertyIdTag.MinBlockSize:
      return SIZE_PROPERTY_MIN_BLOCK_SIZE;
    case PropertyIdTag.MinInlineSize:
      return SIZE_PROPERTY_MIN_INLINE_SIZE;
    case PropertyIdTag.MaxBlockSize:
      return SIZE_PROPERTY_MAX_BLOCK_SIZE;
    case PropertyIdTag.MaxInlineSize:
      return SIZE_PROPERTY_MAX_INLINE_SIZE;
    default:
      return null;
  }
}

export class SizeHandler implements Value {
  constructor(
    public width: Size | null,
    public height: Size | null,
    public minWidth: Size | null,
    public minHeight: Size | null,
    public maxWidth: MaxSize | null,
    public maxHeight: MaxSize | null,
    public blockSize: Size | null,
    public inlineSize: Size | null,
    public minBlockSize: Size | null,
    public minInlineSize: Size | null,
    public maxBlockSize: MaxSize | null,
    public maxInlineSize: MaxSize | null,
    public hasAny: boolean,
    public flushedProperties: SizeProperty,
    public category: PropertyCategory,
  ) {}

  static default(): SizeHandler {
    "use inline";
    return new SizeHandler(
      /* width */ null,
      /* height */ null,
      /* minWidth */ null,
      /* minHeight */ null,
      /* maxWidth */ null,
      /* maxHeight */ null,
      /* blockSize */ null,
      /* inlineSize */ null,
      /* minBlockSize */ null,
      /* minInlineSize */ null,
      /* maxBlockSize */ null,
      /* maxInlineSize */ null,
      /* hasAny */ false,
      /* flushedProperties */ internalBitFlagsDefault(),
      PropertyCategory.Physical,
    );
  }

  handleProperty(
    this: Pinned<SizeHandler>,
    property: PropertyTableProperty,
    dest: Pinned<Vec<PropertyTableProperty>>,
    context: Pinned<PropertyHandlerContext>,
  ): boolean {
    const logicalSupported = !context.shouldCompileLogical(CssCompatFeature.LogicalSize);
    switch (property.kind) {
      case PropertyTablePropertyKind.Width: {
        const v = property.value;
        const holds =
          PropertyCategory.Physical !== this.category ||
          isSomeAnd(this.width, held =>
            context.targets.browsers !== null
              ? !sizeIsCompatible(v, context.targets.browsers)
              : sizeHasVendorPrefix(held) || sizeHasVendorPrefix(v),
          );
        if (holds) this.flush(dest, context);
        this.width = sizeDeepClone(v);
        this.category = PropertyCategory.Physical;
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.Height: {
        const v = property.value;
        const holds =
          PropertyCategory.Physical !== this.category ||
          isSomeAnd(this.height, held =>
            context.targets.browsers !== null
              ? !sizeIsCompatible(v, context.targets.browsers)
              : sizeHasVendorPrefix(held) || sizeHasVendorPrefix(v),
          );
        if (holds) this.flush(dest, context);
        this.height = sizeDeepClone(v);
        this.category = PropertyCategory.Physical;
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.MinWidth: {
        const v = property.value;
        const holds =
          PropertyCategory.Physical !== this.category ||
          isSomeAnd(this.minWidth, held =>
            context.targets.browsers !== null
              ? !sizeIsCompatible(v, context.targets.browsers)
              : sizeHasVendorPrefix(held) || sizeHasVendorPrefix(v),
          );
        if (holds) this.flush(dest, context);
        this.minWidth = sizeDeepClone(v);
        this.category = PropertyCategory.Physical;
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.MinHeight: {
        const v = property.value;
        const holds =
          PropertyCategory.Physical !== this.category ||
          isSomeAnd(this.minHeight, held =>
            context.targets.browsers !== null
              ? !sizeIsCompatible(v, context.targets.browsers)
              : sizeHasVendorPrefix(held) || sizeHasVendorPrefix(v),
          );
        if (holds) this.flush(dest, context);
        this.minHeight = sizeDeepClone(v);
        this.category = PropertyCategory.Physical;
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.MaxWidth: {
        const v = property.value;
        const holds =
          PropertyCategory.Physical !== this.category ||
          isSomeAnd(this.maxWidth, held =>
            context.targets.browsers !== null
              ? !maxSizeIsCompatible(v, context.targets.browsers)
              : maxSizeHasVendorPrefix(held) || maxSizeHasVendorPrefix(v),
          );
        if (holds) this.flush(dest, context);
        this.maxWidth = maxSizeDeepClone(v);
        this.category = PropertyCategory.Physical;
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.MaxHeight: {
        const v = property.value;
        const holds =
          PropertyCategory.Physical !== this.category ||
          isSomeAnd(this.maxHeight, held =>
            context.targets.browsers !== null
              ? !maxSizeIsCompatible(v, context.targets.browsers)
              : maxSizeHasVendorPrefix(held) || maxSizeHasVendorPrefix(v),
          );
        if (holds) this.flush(dest, context);
        this.maxHeight = maxSizeDeepClone(v);
        this.category = PropertyCategory.Physical;
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.BlockSize: {
        const v = property.value;
        const holds =
          PropertyCategory.Logical !== this.category ||
          isSomeAnd(this.blockSize, held =>
            context.targets.browsers !== null
              ? !sizeIsCompatible(v, context.targets.browsers)
              : sizeHasVendorPrefix(held) || sizeHasVendorPrefix(v),
          );
        if (holds) this.flush(dest, context);
        this.blockSize = sizeDeepClone(v);
        this.category = PropertyCategory.Logical;
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.MinBlockSize: {
        const v = property.value;
        const holds =
          PropertyCategory.Logical !== this.category ||
          isSomeAnd(this.minBlockSize, held =>
            context.targets.browsers !== null
              ? !sizeIsCompatible(v, context.targets.browsers)
              : sizeHasVendorPrefix(held) || sizeHasVendorPrefix(v),
          );
        if (holds) this.flush(dest, context);
        this.minBlockSize = sizeDeepClone(v);
        this.category = PropertyCategory.Logical;
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.MaxBlockSize: {
        const v = property.value;
        const holds =
          PropertyCategory.Logical !== this.category ||
          isSomeAnd(this.maxBlockSize, held =>
            context.targets.browsers !== null
              ? !maxSizeIsCompatible(v, context.targets.browsers)
              : maxSizeHasVendorPrefix(held) || maxSizeHasVendorPrefix(v),
          );
        if (holds) this.flush(dest, context);
        this.maxBlockSize = maxSizeDeepClone(v);
        this.category = PropertyCategory.Logical;
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.InlineSize: {
        const v = property.value;
        const holds =
          PropertyCategory.Logical !== this.category ||
          isSomeAnd(this.inlineSize, held =>
            context.targets.browsers !== null
              ? !sizeIsCompatible(v, context.targets.browsers)
              : sizeHasVendorPrefix(held) || sizeHasVendorPrefix(v),
          );
        if (holds) this.flush(dest, context);
        this.inlineSize = sizeDeepClone(v);
        this.category = PropertyCategory.Logical;
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.MinInlineSize: {
        const v = property.value;
        const holds =
          PropertyCategory.Logical !== this.category ||
          isSomeAnd(this.minInlineSize, held =>
            context.targets.browsers !== null
              ? !sizeIsCompatible(v, context.targets.browsers)
              : sizeHasVendorPrefix(held) || sizeHasVendorPrefix(v),
          );
        if (holds) this.flush(dest, context);
        this.minInlineSize = sizeDeepClone(v);
        this.category = PropertyCategory.Logical;
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.MaxInlineSize: {
        const v = property.value;
        const holds =
          PropertyCategory.Logical !== this.category ||
          isSomeAnd(this.maxInlineSize, held =>
            context.targets.browsers !== null
              ? !maxSizeIsCompatible(v, context.targets.browsers)
              : maxSizeHasVendorPrefix(held) || maxSizeHasVendorPrefix(v),
          );
        if (holds) this.flush(dest, context);
        this.maxInlineSize = maxSizeDeepClone(v);
        this.category = PropertyCategory.Logical;
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.Unparsed: {
        const unparsed = property.value;
        switch (propertyIdTag(unparsed.propertyId)) {
          case PropertyIdTag.Width:
          case PropertyIdTag.Height:
          case PropertyIdTag.MinWidth:
          case PropertyIdTag.MaxWidth:
          case PropertyIdTag.MinHeight:
          case PropertyIdTag.MaxHeight:
            this.flush(dest, context);
            this.flushedProperties |= sizePropertyTryFromPropertyIdTag(propertyIdTag(unparsed.propertyId))!;
            dest.push({ kind: PropertyTablePropertyKind.Unparsed, value: pinned(unparsed.deepClone()) });
            break;
          case PropertyIdTag.BlockSize:
            this.flush(dest, context);
            if (logicalSupported) {
              this.flushedProperties |= sizePropertyTryFromPropertyIdTag(propertyIdTag(unparsed.propertyId))!;
              dest.push({ kind: PropertyTablePropertyKind.Unparsed, value: pinned(unparsed.deepClone()) });
            } else {
              dest.push({
                kind: PropertyTablePropertyKind.Unparsed,
                value: unparsed.withPropertyId({ kind: PropertyIdKind.Height }),
              });
              this.flushedProperties |= SIZE_PROPERTY_HEIGHT;
            }
            break;
          case PropertyIdTag.MinBlockSize:
            this.flush(dest, context);
            if (logicalSupported) {
              this.flushedProperties |= sizePropertyTryFromPropertyIdTag(propertyIdTag(unparsed.propertyId))!;
              dest.push({ kind: PropertyTablePropertyKind.Unparsed, value: pinned(unparsed.deepClone()) });
            } else {
              dest.push({
                kind: PropertyTablePropertyKind.Unparsed,
                value: unparsed.withPropertyId({ kind: PropertyIdKind.MinHeight }),
              });
              this.flushedProperties |= SIZE_PROPERTY_MIN_HEIGHT;
            }
            break;
          case PropertyIdTag.MaxBlockSize:
            this.flush(dest, context);
            if (logicalSupported) {
              this.flushedProperties |= sizePropertyTryFromPropertyIdTag(propertyIdTag(unparsed.propertyId))!;
              dest.push({ kind: PropertyTablePropertyKind.Unparsed, value: pinned(unparsed.deepClone()) });
            } else {
              dest.push({
                kind: PropertyTablePropertyKind.Unparsed,
                value: unparsed.withPropertyId({ kind: PropertyIdKind.MaxHeight }),
              });
              this.flushedProperties |= SIZE_PROPERTY_MAX_HEIGHT;
            }
            break;
          case PropertyIdTag.InlineSize:
            this.flush(dest, context);
            if (logicalSupported) {
              this.flushedProperties |= sizePropertyTryFromPropertyIdTag(propertyIdTag(unparsed.propertyId))!;
              dest.push({ kind: PropertyTablePropertyKind.Unparsed, value: pinned(unparsed.deepClone()) });
            } else {
              dest.push({
                kind: PropertyTablePropertyKind.Unparsed,
                value: unparsed.withPropertyId({ kind: PropertyIdKind.Width }),
              });
              this.flushedProperties |= SIZE_PROPERTY_WIDTH;
            }
            break;
          case PropertyIdTag.MinInlineSize:
            this.flush(dest, context);
            if (logicalSupported) {
              this.flushedProperties |= sizePropertyTryFromPropertyIdTag(propertyIdTag(unparsed.propertyId))!;
              dest.push({ kind: PropertyTablePropertyKind.Unparsed, value: pinned(unparsed.deepClone()) });
            } else {
              dest.push({
                kind: PropertyTablePropertyKind.Unparsed,
                value: unparsed.withPropertyId({ kind: PropertyIdKind.MinWidth }),
              });
              this.flushedProperties |= SIZE_PROPERTY_MIN_WIDTH;
            }
            break;
          case PropertyIdTag.MaxInlineSize:
            this.flush(dest, context);
            if (logicalSupported) {
              this.flushedProperties |= sizePropertyTryFromPropertyIdTag(propertyIdTag(unparsed.propertyId))!;
              dest.push({ kind: PropertyTablePropertyKind.Unparsed, value: pinned(unparsed.deepClone()) });
            } else {
              dest.push({
                kind: PropertyTablePropertyKind.Unparsed,
                value: unparsed.withPropertyId({ kind: PropertyIdKind.MaxWidth }),
              });
              this.flushedProperties |= SIZE_PROPERTY_MAX_WIDTH;
            }
            break;
          default:
            return false;
        }
        break;
      }
      default:
        return false;
    }
    return true;
  }

  flush(this: Pinned<SizeHandler>, dest: Pinned<Vec<PropertyTableProperty>>, context: Pinned<PropertyHandlerContext>): void {
    if (!this.hasAny) return;
    this.hasAny = false;
    const logicalSupported = !context.shouldCompileLogical(CssCompatFeature.LogicalSize);
    const old = this.width;
    this.width = null;
    const ref = new Ref<u16>(this.flushedProperties);
    flushSizeProperty(
      ref,
      old,
      SIZE_PROPERTY_WIDTH,
      a => {
        return { kind: PropertyTablePropertyKind.Width, value: a };
      },
      dest,
      context,
      sizeUnprefixedKeyword,
    );
    this.flushedProperties = ref.value;
    const oldMinWidth = this.minWidth;
    this.minWidth = null;
    const ref2 = new Ref<u16>(this.flushedProperties);
    flushSizeProperty(
      ref2,
      oldMinWidth,
      SIZE_PROPERTY_MIN_WIDTH,
      a => {
        return { kind: PropertyTablePropertyKind.MinWidth, value: a };
      },
      dest,
      context,
      sizeUnprefixedKeyword,
    );
    this.flushedProperties = ref2.value;
    const oldMaxWidth = this.maxWidth;
    this.maxWidth = null;
    const ref3 = new Ref<u16>(this.flushedProperties);
    flushSizeProperty(
      ref3,
      oldMaxWidth,
      SIZE_PROPERTY_MAX_WIDTH,
      a => {
        return { kind: PropertyTablePropertyKind.MaxWidth, value: a };
      },
      dest,
      context,
      maxSizeUnprefixedKeyword,
    );
    this.flushedProperties = ref3.value;
    const oldHeight = this.height;
    this.height = null;
    const ref4 = new Ref<u16>(this.flushedProperties);
    flushSizeProperty(
      ref4,
      oldHeight,
      SIZE_PROPERTY_HEIGHT,
      a => {
        return { kind: PropertyTablePropertyKind.Height, value: a };
      },
      dest,
      context,
      sizeUnprefixedKeyword,
    );
    this.flushedProperties = ref4.value;
    const oldMinHeight = this.minHeight;
    this.minHeight = null;
    const ref5 = new Ref<u16>(this.flushedProperties);
    flushSizeProperty(
      ref5,
      oldMinHeight,
      SIZE_PROPERTY_MIN_HEIGHT,
      a => {
        return { kind: PropertyTablePropertyKind.MinHeight, value: a };
      },
      dest,
      context,
      sizeUnprefixedKeyword,
    );
    this.flushedProperties = ref5.value;
    const oldMaxHeight = this.maxHeight;
    this.maxHeight = null;
    const ref6 = new Ref<u16>(this.flushedProperties);
    flushSizeProperty(
      ref6,
      oldMaxHeight,
      SIZE_PROPERTY_MAX_HEIGHT,
      a => {
        return { kind: PropertyTablePropertyKind.MaxHeight, value: a };
      },
      dest,
      context,
      maxSizeUnprefixedKeyword,
    );
    this.flushedProperties = ref6.value;
    if (logicalSupported) {
      const old = this.blockSize;
      this.blockSize = null as Size | null;
      const ref = new Ref<u16>(this.flushedProperties);
      flushSizeProperty(
        ref,
        old,
        SIZE_PROPERTY_BLOCK_SIZE,
        a => {
          return { kind: PropertyTablePropertyKind.BlockSize, value: a };
        },
        dest,
        context,
        sizeUnprefixedKeyword,
      );
      this.flushedProperties = ref.value;
    } else {
      const old = this.blockSize;
      this.blockSize = null;
      const ref = new Ref<u16>(this.flushedProperties);
      flushSizeProperty(
        ref,
        old,
        SIZE_PROPERTY_HEIGHT,
        a => {
          return { kind: PropertyTablePropertyKind.Height, value: a };
        },
        dest,
        context,
        sizeUnprefixedKeyword,
      );
      this.flushedProperties = ref.value;
    }
    if (logicalSupported) {
      const old = this.minBlockSize;
      this.minBlockSize = null as Size | null;
      const ref = new Ref<u16>(this.flushedProperties);
      flushSizeProperty(
        ref,
        old,
        SIZE_PROPERTY_MIN_BLOCK_SIZE,
        a => {
          return { kind: PropertyTablePropertyKind.MinBlockSize, value: a };
        },
        dest,
        context,
        sizeUnprefixedKeyword,
      );
      this.flushedProperties = ref.value;
    } else {
      const old = this.minBlockSize;
      this.minBlockSize = null;
      const ref = new Ref<u16>(this.flushedProperties);
      flushSizeProperty(
        ref,
        old,
        SIZE_PROPERTY_MIN_HEIGHT,
        a => {
          return { kind: PropertyTablePropertyKind.MinHeight, value: a };
        },
        dest,
        context,
        sizeUnprefixedKeyword,
      );
      this.flushedProperties = ref.value;
    }
    if (logicalSupported) {
      const old = this.maxBlockSize;
      this.maxBlockSize = null as MaxSize | null;
      const ref = new Ref<u16>(this.flushedProperties);
      flushSizeProperty(
        ref,
        old,
        SIZE_PROPERTY_MAX_BLOCK_SIZE,
        a => {
          return { kind: PropertyTablePropertyKind.MaxBlockSize, value: a };
        },
        dest,
        context,
        maxSizeUnprefixedKeyword,
      );
      this.flushedProperties = ref.value;
    } else {
      const old = this.maxBlockSize;
      this.maxBlockSize = null;
      const ref = new Ref<u16>(this.flushedProperties);
      flushSizeProperty(
        ref,
        old,
        SIZE_PROPERTY_MAX_HEIGHT,
        a => {
          return { kind: PropertyTablePropertyKind.MaxHeight, value: a };
        },
        dest,
        context,
        maxSizeUnprefixedKeyword,
      );
      this.flushedProperties = ref.value;
    }
    if (logicalSupported) {
      const old = this.inlineSize;
      this.inlineSize = null as Size | null;
      const ref = new Ref<u16>(this.flushedProperties);
      flushSizeProperty(
        ref,
        old,
        SIZE_PROPERTY_INLINE_SIZE,
        a => {
          return { kind: PropertyTablePropertyKind.InlineSize, value: a };
        },
        dest,
        context,
        sizeUnprefixedKeyword,
      );
      this.flushedProperties = ref.value;
    } else {
      const old = this.inlineSize;
      this.inlineSize = null;
      const ref = new Ref<u16>(this.flushedProperties);
      flushSizeProperty(
        ref,
        old,
        SIZE_PROPERTY_WIDTH,
        a => {
          return { kind: PropertyTablePropertyKind.Width, value: a };
        },
        dest,
        context,
        sizeUnprefixedKeyword,
      );
      this.flushedProperties = ref.value;
    }
    if (logicalSupported) {
      const old = this.minInlineSize;
      this.minInlineSize = null as Size | null;
      const ref = new Ref<u16>(this.flushedProperties);
      flushSizeProperty(
        ref,
        old,
        SIZE_PROPERTY_MIN_INLINE_SIZE,
        a => {
          return { kind: PropertyTablePropertyKind.MinInlineSize, value: a };
        },
        dest,
        context,
        sizeUnprefixedKeyword,
      );
      this.flushedProperties = ref.value;
    } else {
      const old = this.minInlineSize;
      this.minInlineSize = null;
      const ref = new Ref<u16>(this.flushedProperties);
      flushSizeProperty(
        ref,
        old,
        SIZE_PROPERTY_MIN_WIDTH,
        a => {
          return { kind: PropertyTablePropertyKind.MinWidth, value: a };
        },
        dest,
        context,
        sizeUnprefixedKeyword,
      );
      this.flushedProperties = ref.value;
    }
    if (logicalSupported) {
      const old = this.maxInlineSize;
      this.maxInlineSize = null as MaxSize | null;
      const ref = new Ref<u16>(this.flushedProperties);
      flushSizeProperty(
        ref,
        old,
        SIZE_PROPERTY_MAX_INLINE_SIZE,
        a => {
          return { kind: PropertyTablePropertyKind.MaxInlineSize, value: a };
        },
        dest,
        context,
        maxSizeUnprefixedKeyword,
      );
      this.flushedProperties = ref.value;
    } else {
      const old = this.maxInlineSize;
      this.maxInlineSize = null;
      const ref = new Ref<u16>(this.flushedProperties);
      flushSizeProperty(
        ref,
        old,
        SIZE_PROPERTY_MAX_WIDTH,
        a => {
          return { kind: PropertyTablePropertyKind.MaxWidth, value: a };
        },
        dest,
        context,
        maxSizeUnprefixedKeyword,
      );
      this.flushedProperties = ref.value;
    }
  }

  finalize(this: Pinned<SizeHandler>, dest: Pinned<Vec<PropertyTableProperty>>, context: Pinned<PropertyHandlerContext>): void {
    "use inline";
    this.flush(dest, context);
    this.flushedProperties = 0;
  }
}

function maxSizeUnprefixedKeyword(self: MaxSize): [CssPrefixesFeature, (a: VendorPrefix) => MaxSize] | null {
  switch (self.kind) {
    case MaxSizeKind.Stretch:
      if (self.value === VENDOR_PREFIX_NONE) {
        return [
          CssPrefixesFeature.Stretch,
          a => {
            return { kind: MaxSizeKind.Stretch, value: a };
          },
        ];
      }
      break;
    case MaxSizeKind.MinContent:
      if (self.value === VENDOR_PREFIX_NONE) {
        return [
          CssPrefixesFeature.MinContent,
          a => {
            return { kind: MaxSizeKind.MinContent, value: a };
          },
        ];
      }
      break;
    case MaxSizeKind.MaxContent:
      if (self.value === VENDOR_PREFIX_NONE) {
        return [
          CssPrefixesFeature.MaxContent,
          a => {
            return { kind: MaxSizeKind.MaxContent, value: a };
          },
        ];
      }
      break;
    case MaxSizeKind.FitContent:
      if (self.value === VENDOR_PREFIX_NONE) {
        return [
          CssPrefixesFeature.FitContent,
          a => {
            return { kind: MaxSizeKind.FitContent, value: a };
          },
        ];
      }
      break;
  }
  return null;
}

function sizeUnprefixedKeyword(self: Size): [CssPrefixesFeature, (a: VendorPrefix) => Size] | null {
  switch (self.kind) {
    case SizeKind.Stretch:
      if (self.value === VENDOR_PREFIX_NONE) {
        return [
          CssPrefixesFeature.Stretch,
          a => {
            return { kind: SizeKind.Stretch, value: a };
          },
        ];
      }
      break;
    case SizeKind.MinContent:
      if (self.value === VENDOR_PREFIX_NONE) {
        return [
          CssPrefixesFeature.MinContent,
          a => {
            return { kind: SizeKind.MinContent, value: a };
          },
        ];
      }
      break;
    case SizeKind.MaxContent:
      if (self.value === VENDOR_PREFIX_NONE) {
        return [
          CssPrefixesFeature.MaxContent,
          a => {
            return { kind: SizeKind.MaxContent, value: a };
          },
        ];
      }
      break;
    case SizeKind.FitContent:
      if (self.value === VENDOR_PREFIX_NONE) {
        return [
          CssPrefixesFeature.FitContent,
          a => {
            return { kind: SizeKind.FitContent, value: a };
          },
        ];
      }
      break;
  }
  return null;
}

const SIZE_PROPERTY_BLOCK_SIZE: SizeProperty = 1 << 6;
const SIZE_PROPERTY_HEIGHT: SizeProperty = 1 << 1;
const SIZE_PROPERTY_INLINE_SIZE: SizeProperty = 1 << 7;
const SIZE_PROPERTY_MAX_BLOCK_SIZE: SizeProperty = 1 << 10;
const SIZE_PROPERTY_MAX_HEIGHT: SizeProperty = 1 << 5;
const SIZE_PROPERTY_MAX_INLINE_SIZE: SizeProperty = 1 << 11;
const SIZE_PROPERTY_MAX_WIDTH: SizeProperty = 1 << 4;
const SIZE_PROPERTY_MIN_BLOCK_SIZE: SizeProperty = 1 << 8;
const SIZE_PROPERTY_MIN_HEIGHT: SizeProperty = 1 << 3;
const SIZE_PROPERTY_MIN_INLINE_SIZE: SizeProperty = 1 << 9;
const SIZE_PROPERTY_MIN_WIDTH: SizeProperty = 1 << 2;
const SIZE_PROPERTY_WIDTH: SizeProperty = 1 << 0;

function maxSizeHasVendorPrefix(self: MaxSize): boolean {
  switch (self.kind) {
    case MaxSizeKind.Stretch:
      if (self.value !== VENDOR_PREFIX_NONE) return true;
      break;
    case MaxSizeKind.MinContent:
      if (self.value !== VENDOR_PREFIX_NONE) return true;
      break;
    case MaxSizeKind.MaxContent:
      if (self.value !== VENDOR_PREFIX_NONE) return true;
      break;
    case MaxSizeKind.FitContent:
      if (self.value !== VENDOR_PREFIX_NONE) return true;
      break;
  }
  return false;
}

function sizeHasVendorPrefix(self: Size): boolean {
  switch (self.kind) {
    case SizeKind.Stretch:
      if (self.value !== VENDOR_PREFIX_NONE) return true;
      break;
    case SizeKind.MinContent:
      if (self.value !== VENDOR_PREFIX_NONE) return true;
      break;
    case SizeKind.MaxContent:
      if (self.value !== VENDOR_PREFIX_NONE) return true;
      break;
    case SizeKind.FitContent:
      if (self.value !== VENDOR_PREFIX_NONE) return true;
      break;
  }
  return false;
}

function flushSizeProperty<T>(
  flushedProperties: Ref<SizeProperty>,
  val: T | null,
  flag: SizeProperty,
  property: (a: T) => PropertyTableProperty,
  dest: Pinned<Vec<PropertyTableProperty>>,
  context: Pinned<PropertyHandlerContext>,
  unprefixedKeyword: (maxSize: T) => [CssPrefixesFeature, (a: VendorPrefix) => T] | null,
): void {
  "use noinline";
  if (val === null) return;
  const keyword: [CssPrefixesFeature, (a: VendorPrefix) => T] | null = unprefixedKeyword(val);
  if (keyword !== null) {
    const [feature, keyword2] = keyword;
    if ((flushedProperties.value & flag) !== flag) {
      const prefixes = context.targets.prefixes(VENDOR_PREFIX_NONE, feature) & (~VENDOR_PREFIX_NONE & 255);
      const iterator = pinned(vendorPrefixIter(prefixes));
      for (let prefix: VendorPrefix | null = iterator.next(); prefix !== null; prefix = iterator.next()) {
        dest.push(property(keyword2(prefix)));
      }
    }
  }
  dest.push(property(val));
  flushedProperties.value |= flag;
}
