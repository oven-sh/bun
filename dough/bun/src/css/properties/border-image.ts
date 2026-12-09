"use on demand";
"use among threads";
import { type Bytes, isTextInAnyCase } from "../../../rust/bytes.ts";
import { Ref, caught, holdsFor } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { smallListAppend, smallListInitCapacity, smallListLen } from "../../collections/index.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { Feature as CssCompatFeature, featureIsCompatible } from "../compat.ts";
import type { PropertyHandlerContext } from "../context.ts";
import { EnumPropertyParse, EnumPropertyToCss, type Parser, type ParserOptions } from "../css-parser.ts";
import { ParserErrorTag, ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import {
  borderImageSideWidthToCss as genericsBorderImageSideWidthToCss,
  lengthOrNumberIsCompatible,
  numberOrPercentageToCss,
} from "../generics.ts";
import {
  Rect2,
  VENDOR_PREFIX_NONE,
  type VendorPrefix,
  internalBitFlagsDefault as cssInternalBitFlagsDefault,
  rectParse,
  rectValParse_LengthOrNumber2,
} from "../index.ts";
import { Feature as CssPrefixesFeature } from "../prefixes.ts";
import type { Printer } from "../printer.ts";
import { PropertyIdTag, type PropertyTableProperty, PropertyTablePropertyKind, propertyIdTag } from "./property-table.ts";
import type { Browsers, Targets } from "../targets.ts";
import {
  type Image,
  imageDeepClone,
  imageDefault,
  imageEql,
  imageGetFallbacks,
  imageGetVendorPrefix,
  imageHasVendorPrefix,
  imageIsCompatible,
  imageParse,
  imageToCss,
} from "../values/image.ts";
import {
  type LengthOrNumber,
  LengthOrNumberKind,
  type LengthValue,
  lengthOrNumberClone,
  lengthOrNumberDefault,
  lengthOrNumberEq,
  lengthOrNumberToCss,
  lengthValueClone,
  lengthValueEq,
  lengthValueToCssToCss,
} from "../values/length.ts";
import { cssNumberFnsParse, cssNumberFnsToCss } from "../values/number.ts";
import {
  type DimensionPercentage,
  type NumberOrPercentage,
  NumberOrPercentageKind,
  OfDimensionPercentageLengthValue,
  dimensionPercentageClone,
  dimensionPercentageEq_136,
  dimensionPercentageIsCompatible,
  dimensionPercentageParse,
  dimensionPercentageToCss,
  numberOrPercentageClone,
  numberOrPercentageEq,
} from "../values/percentage.ts";

/** A single [border-image-repeat](https://www.w3.org/TR/css-backgrounds-3/#border-image-repeat) keyword. */
const enum BorderImageRepeatKeyword {
  /** The image is stretched to fill the area. */
  Stretch,
  /** The image is tiled (repeated) to fill the area. */
  Repeat,
  /** The image is scaled so that it repeats an even number of times. */
  Round,
  /** The image is repeated so that it fits, and then spaced apart evenly. */
  Space,
}

export function borderImageSideWidthClone(self: BorderImageSideWidth): BorderImageSideWidth {
  return cloneBorderImageSideWidth(self);
}

export function borderImageSideWidthEq(self: BorderImageSideWidth, other: BorderImageSideWidth): boolean {
  return equalsBorderImageSideWidth(self, other);
}

function cloneBorderImageSideWidth(borderImageSideWidth: BorderImageSideWidth): BorderImageSideWidth {
  switch (borderImageSideWidth.kind) {
    case BorderImageSideWidthKind.Number:
      return { kind: BorderImageSideWidthKind.Number, value: borderImageSideWidth.value };
    case BorderImageSideWidthKind.LengthPercentage:
      return {
        kind: BorderImageSideWidthKind.LengthPercentage,
        value: dimensionPercentageClone<LengthValue>(borderImageSideWidth.value, lengthValueClone),
      };
    case BorderImageSideWidthKind.Auto:
      return { kind: BorderImageSideWidthKind.Auto };
  }
}

function equalsBorderImageSideWidth(borderImageSideWidth: BorderImageSideWidth, borderImageSideWidth2: BorderImageSideWidth): boolean {
  switch (borderImageSideWidth.kind) {
    case BorderImageSideWidthKind.Number:
      return borderImageSideWidth2.kind === BorderImageSideWidthKind.Number && borderImageSideWidth.value === borderImageSideWidth2.value;
    case BorderImageSideWidthKind.LengthPercentage:
      return (
        borderImageSideWidth2.kind === BorderImageSideWidthKind.LengthPercentage &&
        dimensionPercentageEq_136(borderImageSideWidth.value, borderImageSideWidth2.value, lengthValueEq)
      );
    case BorderImageSideWidthKind.Auto:
      return borderImageSideWidth2.kind === BorderImageSideWidthKind.Auto;
  }
}

export type BorderImageProperty = u8;

/** A value for the [border-image](https://www.w3.org/TR/css-backgrounds-3/#border-image) shorthand property. */
export class BorderImage implements Value {
  constructor(
    /** The border image. */
    public source: Image,
    /** The offsets that define where the image is sliced. */
    readonly slice: BorderImageSlice,
    /** The width of the border image. */
    readonly width: Rect2<BorderImageSideWidth>,
    /** The amount that the image extends beyond the border box. */
    readonly outset: Rect2<LengthOrNumber>,
    /** How the border image is scaled and tiled. */
    readonly repeat: BorderImageRepeat,
  ) {}

  static parse(input: Pinned<Parser>): BorderImage {
    "use inline";
    return BorderImage.parseWithCallback(input, given => false);
  }

  static parseWithCallback(input: Pinned<Parser>, callback: (a: Pinned<Parser>) => boolean): BorderImage {
    let source: Image | null = null;
    let slice: BorderImageSlice | null = null;
    let width: Rect2<BorderImageSideWidth> | null = null;
    let outset: Rect2<LengthOrNumber> | null = null;
    let repeat: BorderImageRepeat | null = null;
    for (;;) {
      if (slice === null) {
        const result = caught(
          () => input.tryParse<BorderImageSlice>(borderImageSliceParse),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        if (!(result instanceof ThrownParseErrorParserError)) {
          slice = result;
          // Parse border image width and outset, if applicable.
          let maybeWidthOutset: [Rect2<BorderImageSideWidth> | null, Rect2<LengthOrNumber> | null] | ThrownParseErrorParserError;
          try {
            maybeWidthOutset = input.tryParse<[Rect2<BorderImageSideWidth> | null, Rect2<LengthOrNumber> | null]>(i => {
              i.expectDelim(ch("/"));
              let rect: Rect2<BorderImageSideWidth> | null;
              try {
                rect = i.tryParse<Rect2<BorderImageSideWidth>>(rectParse);
              } catch (e) {
                if (!(e instanceof ThrownParseErrorParserError)) throw e;
                spareParseErrorParserError(e);
                rect = null;
              }
              let o: Rect2<LengthOrNumber> | null;
              try {
                o = i.tryParse<Rect2<LengthOrNumber>>(in_ => {
                  in_.expectDelim(ch("/"));
                  return Rect2.parse(in_, lengthOrNumberClone, rectValParse_LengthOrNumber2);
                });
              } catch (e) {
                if (!(e instanceof ThrownParseErrorParserError)) throw e;
                spareParseErrorParserError(e);
                o = null;
              }
              if (rect === null && o === null) {
                throw thrownParseErrorParserError(i.newCustomError({ kind: ParserErrorTag.invalid_declaration }));
              }
              return [rect, o];
            });
          } catch (e) {
            if (!(e instanceof ThrownParseErrorParserError)) throw e;
            spareParseErrorParserError(e);
            maybeWidthOutset = e;
          }
          if (!(maybeWidthOutset instanceof ThrownParseErrorParserError)) {
            width = maybeWidthOutset[0];
            outset = maybeWidthOutset[1];
          }
          continue;
        }
      }
      if (source === null) {
        const result = caught(() => input.tryParse<Image>(imageParse), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!(result instanceof ThrownParseErrorParserError)) {
          source = result;
          continue;
        }
      }
      if (repeat === null) {
        const result = caught(
          () => input.tryParse<BorderImageRepeat>(borderImageRepeatParse),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        if (!(result instanceof ThrownParseErrorParserError)) {
          repeat = result;
          continue;
        }
      }
      if (callback(input)) continue;
      break;
    }
    if (source !== null || slice !== null || width !== null || outset !== null || repeat !== null) {
      return new BorderImage(
        /* source */ source ?? imageDefault(),
        slice ?? BorderImageSlice.default(),
        width ?? Rect2.all(borderImageSideWidthDefault(), borderImageSideWidthClone),
        /* outset */ outset ?? Rect2.all<LengthOrNumber>(lengthOrNumberDefault(), lengthOrNumberClone),
        repeat ?? BorderImageRepeat.default(),
      );
    }
    throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_declaration }));
  }

  toCss(this: Pinned<BorderImage>, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return BorderImage.toCssInternal(this.source, this.slice, this.width, this.outset, this.repeat, dest);
  }

  static toCssInternal(
    source: Image,
    slice: BorderImageSlice,
    width: Rect2<BorderImageSideWidth>,
    outset: Rect2<LengthOrNumber>,
    repeat: BorderImageRepeat,
    dest: Pinned<Printer>,
  ): true | ThrownPrintErr {
    const hasSource = !imageEql(source, imageDefault());
    if (hasSource) {
      const result = imageToCss(source, dest);
      if (result instanceof ThrownPrintErr) return result;
    }
    const hasSlice = !slice.eql(BorderImageSlice.default());
    const hasWidth = !width.eql(
      Rect2.all<BorderImageSideWidth>(borderImageSideWidthDefault(), borderImageSideWidthClone),
      borderImageSideWidthEq,
    );
    const hasOutset = !outset.eql(
      Rect2.all<LengthOrNumber>({ kind: LengthOrNumberKind.Number, value: Math.fround(0) }, lengthOrNumberClone),
      lengthOrNumberEq,
    );
    if (hasSlice || hasWidth || hasOutset) {
      const result = dest.writeStrString(" ");
      if (result instanceof ThrownPrintErr) return result;
      const css = slice.toCss(dest);
      if (css instanceof ThrownPrintErr) return css;
      if (hasWidth || hasOutset) {
        const delim = dest.delim(ch("/"), true);
        if (delim instanceof ThrownPrintErr) return delim;
      }
      if (hasWidth) {
        const css = width.toCss(dest, genericsBorderImageSideWidthToCss, borderImageSideWidthEq);
        if (css instanceof ThrownPrintErr) return css;
      }
      if (hasOutset) {
        const delim = dest.delim(ch("/"), true);
        if (delim instanceof ThrownPrintErr) return delim;
        const css = outset.toCss(dest, lengthOrNumberToCss, lengthOrNumberEq);
        if (css instanceof ThrownPrintErr) return css;
      }
    }
    if (!repeat.eql(BorderImageRepeat.default())) {
      const result = dest.writeStrString(" ");
      if (result instanceof ThrownPrintErr) return result;
      return repeat.toCss(dest);
    }
    if (!(hasSource || hasSlice || hasWidth || hasOutset)) {
      const result = dest.writeStrString("none");
      if (result instanceof ThrownPrintErr) return result;
    }
    return true;
  }

  getFallbacks(this: Pinned<BorderImage>, targets: Pinned<Targets>): Vec<Pinned<BorderImage>> {
    const ref = new Ref<Image>(this.source);
    const fallbacks = pinned(imageGetFallbacks(ref, targets));
    this.source = ref.value;
    // `defer fallbacks.deinit(arena)` dropped — SmallList drops at scope exit.
    const res = pinned(smallListInitCapacity<Pinned<BorderImage>>(smallListLen(fallbacks)));
    for (const fallback of fallbacks.all()) {
      // `fallback` is moved into the cloned shorthand.
      const clone = pinned(this.deepClone());
      clone.source = fallback;
      smallListAppend(res, clone);
    }
    return res.moved();
  }

  deepClone(this: Pinned<BorderImage>): BorderImage {
    "use inline";
    // Keep in sync with the BorderImage field list.
    return new BorderImage(
      imageDeepClone(this.source),
      this.slice.deepClone(),
      this.width.deepClone(borderImageSideWidthClone),
      this.outset.deepClone(lengthOrNumberClone),
      this.repeat.deepClone(),
    );
  }

  eql(this: Pinned<BorderImage>, other: Pinned<BorderImage>): boolean {
    return (
      imageEql(this.source, other.source) &&
      this.slice.eql(other.slice) &&
      this.width.eql(other.width, borderImageSideWidthEq) &&
      this.outset.eql(other.outset, lengthOrNumberEq) &&
      this.repeat.eql(other.repeat)
    );
  }

  static default(): BorderImage {
    "use inline";
    return new BorderImage(
      /* source */ imageDefault(),
      BorderImageSlice.default(),
      Rect2.all(borderImageSideWidthDefault(), borderImageSideWidthClone),
      /* outset */ Rect2.all<LengthOrNumber>(lengthOrNumberDefault(), lengthOrNumberClone),
      BorderImageRepeat.default(),
    );
  }

  eqlBorderImage(this: Pinned<BorderImage>, other: Pinned<BorderImage>): boolean {
    return this.eql(other);
  }

  deepCloneDeepClone(this: Pinned<BorderImage>): BorderImage {
    return this.deepClone();
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): BorderImage {
    return BorderImage.parse(input);
  }

  toCssPrinter(this: Pinned<BorderImage>, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

function internalBitFlagsDefault(): u8 {
  return 0;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywordsGetAsciiCaseInsensitive(key: Bytes): BorderImageRepeatKeyword | null {
  if (isTextInAnyCase(key, "stretch")) return BorderImageRepeatKeyword.Stretch;
  if (isTextInAnyCase(key, "repeat")) return BorderImageRepeatKeyword.Repeat;
  if (isTextInAnyCase(key, "round")) return BorderImageRepeatKeyword.Round;
  if (isTextInAnyCase(key, "space")) return BorderImageRepeatKeyword.Space;
  return null;
}

/** A value for the [border-image-repeat](https://www.w3.org/TR/css-backgrounds-3/#border-image-repeat) property. */
export class BorderImageRepeat implements Value {
  constructor(
    /** The horizontal repeat value. */
    readonly horizontal: BorderImageRepeatKeyword,
    /** The vertical repeat value. */
    readonly vertical: BorderImageRepeatKeyword,
  ) {}

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = borderImageRepeatKeywordToCss(this.horizontal, dest);
    if (result instanceof ThrownPrintErr) return result;
    if (this.horizontal !== this.vertical) {
      const writeStrString = dest.writeStrString(" ");
      if (writeStrString instanceof ThrownPrintErr) return writeStrString;
      const css = borderImageRepeatKeywordToCss(this.vertical, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  isCompatible(browsers: Browsers): boolean {
    return borderImageRepeatKeywordIsCompatible(this.horizontal, browsers) && borderImageRepeatKeywordIsCompatible(this.vertical, browsers);
  }

  static default(): BorderImageRepeat {
    return new BorderImageRepeat(BorderImageRepeatKeyword.Stretch, BorderImageRepeatKeyword.Stretch);
  }

  eql(other: BorderImageRepeat): boolean {
    "use inline";
    return this.horizontal === other.horizontal && this.vertical === other.vertical;
  }

  deepClone(): BorderImageRepeat {
    return new BorderImageRepeat(this.horizontal, this.vertical);
  }

  eqlBorderImageRepeat(other: BorderImageRepeat): boolean {
    return this.eql(other);
  }

  deepCloneDeepClone(): BorderImageRepeat {
    return this.deepClone();
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): BorderImageRepeat {
    return borderImageRepeatParse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

function borderImageRepeatParse(input: Pinned<Parser>): BorderImageRepeat {
  const horizontal = borderImageRepeatKeywordParse(input);
  let vertical: BorderImageRepeatKeyword | null;
  try {
    vertical = input.tryParse<BorderImageRepeatKeyword>(borderImageRepeatKeywordParse);
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    vertical = null;
  }
  return new BorderImageRepeat(horizontal, vertical ?? horizontal);
}

/** A value for the [border-image-width](https://www.w3.org/TR/css-backgrounds-3/#border-image-width) property. */
export const enum BorderImageSideWidthKind {
  /** A number representing a multiple of the border width. */
  Number,
  /** An explicit length or percentage. */
  LengthPercentage,
  /** The `auto` keyword, representing the natural width of the image slice. */
  Auto,
}
export type BorderImageSideWidth =
  | { readonly kind: BorderImageSideWidthKind.Number; readonly value: f32 }
  | { readonly kind: BorderImageSideWidthKind.LengthPercentage; readonly value: DimensionPercentage<LengthValue> }
  | { readonly kind: BorderImageSideWidthKind.Auto };

export function borderImageSideWidthParse(input: Pinned<Parser>): BorderImageSideWidth {
  const n = caught(() => input.tryParse<f32>(cssNumberFnsParse), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(n instanceof ThrownParseErrorParserError)) return { kind: BorderImageSideWidthKind.Number, value: n };
  const lp = caught(
    () => input.tryParse<DimensionPercentage<LengthValue>>(dimensionPercentageParse),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(lp instanceof ThrownParseErrorParserError)) return { kind: BorderImageSideWidthKind.LengthPercentage, value: lp };
  input.expectIdentMatching(letters("auto"));
  return { kind: BorderImageSideWidthKind.Auto };
}

export function borderImageSideWidthToCss(self: BorderImageSideWidth, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case BorderImageSideWidthKind.Number:
      return cssNumberFnsToCss(self.value, dest);
    case BorderImageSideWidthKind.LengthPercentage:
      return dimensionPercentageToCss<LengthValue, typeof OfDimensionPercentageLengthValue>(
        self.value,
        dest,
        OfDimensionPercentageLengthValue,
        lengthValueToCssToCss,
      );
    case BorderImageSideWidthKind.Auto:
      return dest.writeStrString("auto");
  }
}

function borderImageSideWidthDefault(): BorderImageSideWidth {
  return { kind: BorderImageSideWidthKind.Number, value: Math.fround(1) };
}

function borderImageSideWidthIsCompatible(self: BorderImageSideWidth, browsers: Browsers): boolean {
  "use inline";
  if (self.kind === BorderImageSideWidthKind.LengthPercentage) return dimensionPercentageIsCompatible(self.value, browsers);
  return true;
}

function borderImageSideWidthIsCompatibleIsCompatible(self: BorderImageSideWidth, browsers: Browsers): boolean {
  "use inline";
  return borderImageSideWidthIsCompatible(self, browsers);
}

function borderImageRepeatKeywordFromAsciiCaseInsensitive(ident: Bytes): BorderImageRepeatKeyword | null {
  return keywordsGetAsciiCaseInsensitive(ident);
}

function borderImageRepeatKeywordParse(input: Pinned<Parser>): BorderImageRepeatKeyword {
  return EnumPropertyParse<BorderImageRepeatKeyword>(input, borderImageRepeatKeywordFromAsciiCaseInsensitive);
}

function borderImageRepeatKeywordToCss(self: BorderImageRepeatKeyword, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<BorderImageRepeatKeyword>(self, dest, FromFrom);
}

function FromFrom(v: BorderImageRepeatKeyword): string {
  "use inline";
  switch (v) {
    case BorderImageRepeatKeyword.Stretch:
      return "stretch";
    case BorderImageRepeatKeyword.Repeat:
      return "repeat";
    case BorderImageRepeatKeyword.Round:
      return "round";
    default:
      return "space";
  }
}

function borderImageRepeatKeywordIsCompatible(self: BorderImageRepeatKeyword, browsers: Browsers): boolean {
  "use inline";
  switch (self) {
    case BorderImageRepeatKeyword.Round:
      return featureIsCompatible(CssCompatFeature.BorderImageRepeatRound, browsers);
    case BorderImageRepeatKeyword.Space:
      return featureIsCompatible(CssCompatFeature.BorderImageRepeatSpace, browsers);
    default:
      return true;
  }
}

/** A value for the [border-image-slice](https://www.w3.org/TR/css-backgrounds-3/#border-image-slice) property. */
export class BorderImageSlice implements Value {
  constructor(
    /** The offsets from the edges of the image. */
    readonly offsets: Rect2<NumberOrPercentage>,
    /** Whether the middle of the border image should be preserved. */
    readonly fill: boolean,
  ) {}

  eqlBorderImageSlice(other: BorderImageSlice): boolean {
    return this.eql(other);
  }

  deepCloneDeepClone(): BorderImageSlice {
    return this.deepClone();
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    const result = this.offsets.toCss(dest, numberOrPercentageToCss, numberOrPercentageEq);
    if (result instanceof ThrownPrintErr) return result;
    if (this.fill) {
      const writeStrString = dest.writeStrString(" fill");
      if (writeStrString instanceof ThrownPrintErr) return writeStrString;
    }
    return true;
  }

  isCompatible(given: Browsers): boolean {
    return true;
  }

  eql(other: BorderImageSlice): boolean {
    "use inline";
    return this.offsets.eql(other.offsets, numberOrPercentageEq) && this.fill === other.fill;
  }

  static default(): BorderImageSlice {
    "use inline";
    return new BorderImageSlice(
      Rect2.all({ kind: NumberOrPercentageKind.Percentage, value: Math.fround(1) }, numberOrPercentageClone),
      false,
    );
  }

  deepClone(): BorderImageSlice {
    return new BorderImageSlice(this.offsets.deepCloneNumberOrPercentage(), this.fill);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): BorderImageSlice {
    return borderImageSliceParse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

function borderImageSliceParse(input: Pinned<Parser>): BorderImageSlice {
  let result: true | ThrownParseErrorParserError;
  try {
    input.tryParseAParserVoid(i => {
      i.expectIdentMatching(letters("fill"));
    });
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result = e;
  }
  let fill = !(result instanceof ThrownParseErrorParserError);
  const offsets = Rect2.parse_2(input);
  if (!fill) {
    let result: true | ThrownParseErrorParserError;
    try {
      input.tryParseAParserVoid(i => {
        i.expectIdentMatching(letters("fill"));
      });
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      result = e;
    }
    fill = !(result instanceof ThrownParseErrorParserError);
  }
  return new BorderImageSlice(offsets, fill);
}

const BORDER_IMAGE_PROPERTY_SOURCE: BorderImageProperty = 1 << 0;

const BORDER_IMAGE_PROPERTY_BORDER_IMAGE_SOURCE: BorderImageProperty = BORDER_IMAGE_PROPERTY_SOURCE;

const BORDER_IMAGE_PROPERTY_SLICE: BorderImageProperty = 1 << 1;

const BORDER_IMAGE_PROPERTY_BORDER_IMAGE_SLICE: BorderImageProperty = BORDER_IMAGE_PROPERTY_SLICE;

const BORDER_IMAGE_PROPERTY_WIDTH: BorderImageProperty = 1 << 2;

const BORDER_IMAGE_PROPERTY_BORDER_IMAGE_WIDTH: BorderImageProperty = BORDER_IMAGE_PROPERTY_WIDTH;

const BORDER_IMAGE_PROPERTY_OUTSET: BorderImageProperty = 1 << 3;

const BORDER_IMAGE_PROPERTY_BORDER_IMAGE_OUTSET: BorderImageProperty = BORDER_IMAGE_PROPERTY_OUTSET;

const BORDER_IMAGE_PROPERTY_REPEAT: BorderImageProperty = 1 << 4;

const BORDER_IMAGE_PROPERTY_BORDER_IMAGE_REPEAT: BorderImageProperty = BORDER_IMAGE_PROPERTY_REPEAT;

const BORDER_IMAGE_PROPERTY_BORDER_IMAGE: BorderImageProperty = 31;

export function borderImagePropertyTryFromPropertyId(propertyId: PropertyIdTag): BorderImageProperty | null {
  switch (propertyId) {
    case PropertyIdTag.BorderImageSource:
      return BORDER_IMAGE_PROPERTY_SOURCE;
    case PropertyIdTag.BorderImageSlice:
      return BORDER_IMAGE_PROPERTY_SLICE;
    case PropertyIdTag.BorderImageWidth:
      return BORDER_IMAGE_PROPERTY_WIDTH;
    case PropertyIdTag.BorderImageOutset:
      return BORDER_IMAGE_PROPERTY_OUTSET;
    case PropertyIdTag.BorderImageRepeat:
      return BORDER_IMAGE_PROPERTY_REPEAT;
    case PropertyIdTag.BorderImage:
      return BORDER_IMAGE_PROPERTY_BORDER_IMAGE;
    default:
      return null;
  }
}

export class BorderImageHandler implements Value {
  constructor(
    public source: Image | null,
    public slice: BorderImageSlice | null,
    public width: Rect2<BorderImageSideWidth> | null,
    public outset: Rect2<LengthOrNumber> | null,
    public repeat: BorderImageRepeat | null,
    public vendorPrefix: VendorPrefix,
    public flushedProperties: BorderImageProperty,
    public hasAny: boolean,
  ) {}

  static default(): BorderImageHandler {
    "use inline";
    return new BorderImageHandler(
      /* source */ null,
      /* slice */ null,
      /* width */ null,
      /* outset */ null,
      /* repeat */ null,
      /* vendorPrefix */ cssInternalBitFlagsDefault(),
      /* flushedProperties */ internalBitFlagsDefault(),
      /* hasAny */ false,
    );
  }

  handleProperty(
    this: Pinned<BorderImageHandler>,
    property: PropertyTableProperty,
    dest: Pinned<Vec<PropertyTableProperty>>,
    context: Pinned<PropertyHandlerContext>,
  ): boolean {
    if (this.willFlush(property, context.targets)) this.flush(dest, context);
    switch (property.kind) {
      case PropertyTablePropertyKind.BorderImageSource: {
        const val = property.value;
        // `propertyHelper` is a macro_rules! to keep the
        // per-field name dispatch without reflection.
        this.vendorPrefix = VENDOR_PREFIX_NONE;
        this.source = imageDeepClone(val);
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.BorderImageSlice: {
        const val = property.value;
        this.vendorPrefix = VENDOR_PREFIX_NONE;
        this.slice = val.deepClone();
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.BorderImageWidth: {
        const val = property.value;
        this.vendorPrefix = VENDOR_PREFIX_NONE;
        this.width = val.deepClone(borderImageSideWidthClone);
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.BorderImageOutset: {
        const val = property.value;
        this.vendorPrefix = VENDOR_PREFIX_NONE;
        this.outset = val.deepClone(lengthOrNumberClone);
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.BorderImageRepeat: {
        const val = property.value;
        this.vendorPrefix = VENDOR_PREFIX_NONE;
        this.repeat = val.deepClone();
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.BorderImage: {
        const [val2, vp] = property.value;
        this.source = imageDeepClone(val2.source);
        this.slice = val2.slice.deepClone();
        this.width = val2.width.deepClone(borderImageSideWidthClone);
        this.outset = val2.outset.deepClone(lengthOrNumberClone);
        this.repeat = val2.repeat.deepClone();
        this.vendorPrefix |= vp;
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.Unparsed: {
        const unparsed = property.value;
        if (isBorderImageProperty(propertyIdTag(unparsed.propertyId))) {
          // Even if we weren't able to parse the value (e.g. due to var() references),
          // we can still add vendor prefixes to the property itself.
          const unparsedClone =
            propertyIdTag(unparsed.propertyId) === PropertyIdTag.BorderImage
              ? pinned(unparsed.getPrefixed(context.targets, CssPrefixesFeature.BorderImage))
              : pinned(unparsed.deepClone());
          context.addUnparsedFallbacks(unparsedClone, dest.length);
          this.flushedProperties |= borderImagePropertyTryFromPropertyId(propertyIdTag(unparsedClone.propertyId))!;
          dest.push({ kind: PropertyTablePropertyKind.Unparsed, value: unparsedClone });
        } else {
          return false;
        }
        break;
      }
      default:
        return false;
    }
    return true;
  }

  finalize(this: Pinned<BorderImageHandler>, dest: Pinned<Vec<PropertyTableProperty>>, context: Pinned<PropertyHandlerContext>): void {
    "use inline";
    this.flush(dest, context);
    this.flushedProperties = 0;
  }

  reset(this: Pinned<BorderImageHandler>): void {
    "use inline";
    this.source = null;
    this.slice = null;
    this.width = null;
    this.outset = null;
    this.repeat = null;
  }

  /** Whether a complete `border-image` is held, with none of it written before. */
  willFlushShorthand(this: Pinned<BorderImageHandler>): boolean {
    "use inline";
    return (
      this.flushedProperties === 0 &&
      (this.vendorPrefix & VENDOR_PREFIX_NONE) !== 0 &&
      this.source !== null &&
      this.slice !== null &&
      this.width !== null &&
      this.outset !== null &&
      this.repeat !== null
    );
  }

  /** Whether `handleProperty` writes what it holds before it takes `property`. */
  willFlush(this: Pinned<BorderImageHandler>, property: PropertyTableProperty, targets: Pinned<Targets>): boolean {
    // Not every browser reads a prefixed property or function.
    let prefixed: boolean;
    if (property.kind === PropertyTablePropertyKind.BorderImageSource) {
      const val = property.value;
      prefixed = imageHasVendorPrefix(val);
    } else if (property.kind === PropertyTablePropertyKind.BorderImage) {
      const val = property.value[0];
      const vp = property.value[1];
      prefixed = (vp & VENDOR_PREFIX_NONE) !== VENDOR_PREFIX_NONE || imageHasVendorPrefix(val.source);
    } else {
      prefixed = false;
    }
    // What is held stays as the fallback of such a value.
    const hasPrefix = this.vendorPrefix !== VENDOR_PREFIX_NONE;
    switch (property.kind) {
      case PropertyTablePropertyKind.BorderImageSource: {
        const val = property.value;
        return (
          hasPrefix ||
          (this.source !== null &&
            !imageEql(this.source, val) &&
            (prefixed || (targets.browsers !== null && !imageIsCompatible(val, targets.browsers))))
        );
      }
      case PropertyTablePropertyKind.BorderImageSlice: {
        const val = property.value;
        return (
          hasPrefix ||
          (this.slice !== null && !this.slice.eql(val) && (prefixed || (targets.browsers !== null && !val.isCompatible(targets.browsers))))
        );
      }
      case PropertyTablePropertyKind.BorderImageWidth: {
        const val = property.value;
        if (hasPrefix) return true;
        const width = this.width;
        const holds =
          width !== null &&
          !width.eql(val, borderImageSideWidthEq) &&
          (prefixed || (targets.browsers !== null && !val.isCompatible(targets.browsers, borderImageSideWidthIsCompatibleIsCompatible)));
        return holds;
      }
      case PropertyTablePropertyKind.BorderImageOutset: {
        const val = property.value;
        const holds =
          hasPrefix ||
          (this.outset !== null &&
            !this.outset.eql(val, lengthOrNumberEq) &&
            (prefixed || (targets.browsers !== null && !val.isCompatible(targets.browsers, lengthOrNumberIsCompatible))));
        return holds;
      }
      case PropertyTablePropertyKind.BorderImageRepeat: {
        const val = property.value;
        return (
          hasPrefix ||
          (this.repeat !== null &&
            !this.repeat.eql(val) &&
            (prefixed || (targets.browsers !== null && !val.isCompatible(targets.browsers))))
        );
      }
      case PropertyTablePropertyKind.BorderImage: {
        const val = property.value[0];
        const image = this.source;
        const holds =
          image !== null &&
          !imageEql(image, val.source) &&
          (prefixed || (targets.browsers !== null && !imageIsCompatible(val.source, targets.browsers)));
        const holds2 =
          holds ||
          (this.slice !== null &&
            !this.slice.eql(val.slice) &&
            (prefixed || (targets.browsers !== null && !val.slice.isCompatible(targets.browsers))));
        const holds3 =
          holds2 ||
          holdsFor(
            this.width !== null &&
              !this.width.eql(val.width, borderImageSideWidthEq) &&
              (prefixed ||
                (targets.browsers !== null && !val.width.isCompatible(targets.browsers, borderImageSideWidthIsCompatibleIsCompatible))),
            it => it,
          );
        const holds4 =
          holds3 ||
          holdsFor(
            this.outset !== null &&
              !this.outset.eql(val.outset, lengthOrNumberEq) &&
              (prefixed || (targets.browsers !== null && !val.outset.isCompatible(targets.browsers, lengthOrNumberIsCompatible))),
            it => it,
          );
        return (
          holds4 ||
          (this.repeat !== null &&
            !this.repeat.eql(val.repeat) &&
            (prefixed || (targets.browsers !== null && !val.repeat.isCompatible(targets.browsers))))
        );
      }
      case PropertyTablePropertyKind.Unparsed: {
        const val = property.value;
        return isBorderImageProperty(propertyIdTag(val.propertyId));
      }
      default:
        return false;
    }
  }

  flush(this: Pinned<BorderImageHandler>, dest: Pinned<Vec<PropertyTableProperty>>, context: Pinned<PropertyHandlerContext>): void {
    if (!this.hasAny) return;
    this.hasAny = false;
    const source = this.source;
    this.source = null;
    const slice = this.slice;
    this.slice = null;
    const width = this.width;
    this.width = null;
    const outset = this.outset;
    this.outset = null;
    const repeat = this.repeat;
    this.repeat = null;
    if (source !== null && slice !== null && width !== null && outset !== null && repeat !== null) {
      const borderImage = pinned(new BorderImage(source, slice, width, outset, repeat));
      let prefix: VendorPrefix = this.vendorPrefix;
      if ((prefix & VENDOR_PREFIX_NONE) === VENDOR_PREFIX_NONE && !borderImage.slice.fill) {
        prefix = context.targets.prefixes(this.vendorPrefix, CssPrefixesFeature.BorderImage);
        if (this.flushedProperties === 0) {
          const fallbacks = pinned(borderImage.getFallbacks(context.targets));
          for (const fallback of fallbacks.all()) {
            // Match prefix of fallback. e.g. -webkit-linear-gradient
            // can only be used in -webkit-border-image, not -moz-border-image.
            // However, if border-image is unprefixed, gradients can still be.
            let p: VendorPrefix = imageGetVendorPrefix(fallback.source) & prefix;
            if (p === 0) p = prefix;
            dest.push({ kind: PropertyTablePropertyKind.BorderImage, value: [fallback, p] });
          }
        }
      }
      const p = imageGetVendorPrefix(borderImage.source) & prefix;
      if (p !== 0) prefix = p;
      dest.push({ kind: PropertyTablePropertyKind.BorderImage, value: [borderImage, prefix] });
      this.flushedProperties |= BORDER_IMAGE_PROPERTY_BORDER_IMAGE;
    } else {
      if (source !== null) {
        let mutSource = source;
        if ((this.flushedProperties & BORDER_IMAGE_PROPERTY_BORDER_IMAGE_SOURCE) !== BORDER_IMAGE_PROPERTY_BORDER_IMAGE_SOURCE) {
          const ref = new Ref<Image>(mutSource);
          const imgFallbacks = pinned(imageGetFallbacks(ref, context.targets));
          mutSource = ref.value;
          for (const fallback of imgFallbacks.all()) dest.push({ kind: PropertyTablePropertyKind.BorderImageSource, value: fallback });
        }
        dest.push({ kind: PropertyTablePropertyKind.BorderImageSource, value: mutSource });
        this.flushedProperties |= BORDER_IMAGE_PROPERTY_BORDER_IMAGE_SOURCE;
      }
      if (slice !== null) {
        dest.push({ kind: PropertyTablePropertyKind.BorderImageSlice, value: slice });
        this.flushedProperties |= BORDER_IMAGE_PROPERTY_BORDER_IMAGE_SLICE;
      }
      if (width !== null) {
        dest.push({ kind: PropertyTablePropertyKind.BorderImageWidth, value: width });
        this.flushedProperties |= BORDER_IMAGE_PROPERTY_BORDER_IMAGE_WIDTH;
      }
      if (outset !== null) {
        dest.push({ kind: PropertyTablePropertyKind.BorderImageOutset, value: outset });
        this.flushedProperties |= BORDER_IMAGE_PROPERTY_BORDER_IMAGE_OUTSET;
      }
      if (repeat !== null) {
        dest.push({ kind: PropertyTablePropertyKind.BorderImageRepeat, value: repeat });
        this.flushedProperties |= BORDER_IMAGE_PROPERTY_BORDER_IMAGE_REPEAT;
      }
    }
    this.vendorPrefix = 0;
  }
}

function isBorderImageProperty(propertyId: PropertyIdTag): boolean {
  "use inline";
  switch (propertyId) {
    case PropertyIdTag.BorderImageSource:
    case PropertyIdTag.BorderImageSlice:
    case PropertyIdTag.BorderImageWidth:
    case PropertyIdTag.BorderImageOutset:
    case PropertyIdTag.BorderImageRepeat:
    case PropertyIdTag.BorderImage:
      return true;
    default:
      return false;
  }
}
