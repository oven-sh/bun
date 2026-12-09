"use on demand";
"use among threads";
import { type Bytes, isSame } from "../../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../../rust/core.ts";
import { allFrom } from "../../../rust/lists.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Vec, mappedList, pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { ImportKind } from "../../ast/index.ts";
import { eqlCaseInsensitiveAsciiCheckLength } from "../../bun-core/index.ts";
import { smallListAppend, smallListPop } from "../../collections/index.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { Feature as CssCompatFeature, featureIsCompatible } from "../compat.ts";
import { CssTokenKind, type Parser, vendorPrefixToCss } from "../css-parser.ts";
import { ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import { boxDeepClone } from "../generics.ts";
import { VENDOR_PREFIX_MOZ, VENDOR_PREFIX_NONE, VENDOR_PREFIX_O, VENDOR_PREFIX_WEBKIT, type VendorPrefix } from "../index.ts";
import { Feature as CssPrefixesFeature, featureIsWebkitGradient } from "../prefixes.ts";
import type { Printer } from "../printer.ts";
import { type Browsers, Targets } from "../targets.ts";
import { COLOR_FALLBACK_KIND_LAB, COLOR_FALLBACK_KIND_P3, COLOR_FALLBACK_KIND_RGB, type ColorFallbackKind } from "./color.ts";
import {
  type Gradient,
  GradientKind,
  equalsGradient,
  gradientGetFallback,
  gradientGetLegacyWebkit,
  gradientGetNecessaryFallbacks,
  gradientGetNecessaryPrefixes,
  gradientGetPrefixed,
  gradientGetVendorPrefix,
  gradientParse,
  gradientToCss,
} from "./gradient.ts";
import { type Resolution, ResolutionKind, equalsResolution, resolutionParse, resolutionToCss } from "./resolution.ts";
import { CssUrl, urlParse } from "./url.ts";

export function imageDefault(): Image {
  return { kind: ImageKind.None };
}

/** A CSS [`<image>`](https://www.w3.org/TR/css-images-3/#image-values) value. */
export const enum ImageKind {
  /** The `none` keyword. */
  None,
  /** A `url()`. */
  Url,
  /** A gradient. */
  Gradient,
  /** An `image-set()`. */
  ImageSet,
}
export type Image =
  | { readonly kind: ImageKind.None }
  | { readonly kind: ImageKind.Url; readonly value: CssUrl }
  | { readonly kind: ImageKind.Gradient; readonly value: Gc<Ref<Gradient>> }
  | { readonly kind: ImageKind.ImageSet; readonly value: ImageSet };

export function imageIsCompatible(self: Image, browsers: Browsers): boolean {
  switch (self.kind) {
    case ImageKind.Gradient: {
      const x = self.value.value;
      switch (x.kind) {
        case GradientKind.Linear: {
          const linear = x.value;
          return featureIsCompatible(CssCompatFeature.LinearGradient, browsers) && linear.isCompatible(browsers);
        }
        case GradientKind.RepeatingLinear: {
          const repeatingLinear = x.value;
          return featureIsCompatible(CssCompatFeature.RepeatingLinearGradient, browsers) && repeatingLinear.isCompatible(browsers);
        }
        case GradientKind.Radial: {
          const radial = x.value;
          return featureIsCompatible(CssCompatFeature.RadialGradient, browsers) && radial.isCompatible(browsers);
        }
        case GradientKind.RepeatingRadial: {
          const repeatingRadial = x.value;
          return featureIsCompatible(CssCompatFeature.RepeatingRadialGradient, browsers) && repeatingRadial.isCompatible(browsers);
        }
        case GradientKind.Conic: {
          const conic = x.value;
          return featureIsCompatible(CssCompatFeature.ConicGradient, browsers) && conic.isCompatible(browsers);
        }
        case GradientKind.RepeatingConic: {
          const repeatingConic = x.value;
          return featureIsCompatible(CssCompatFeature.RepeatingConicGradient, browsers) && repeatingConic.isCompatible(browsers);
        }
        case GradientKind.WebkitGradient:
          return featureIsWebkitGradient(browsers);
      }
      unreachable();
    }
    case ImageKind.ImageSet:
      return self.value.isCompatible(browsers);
    case ImageKind.Url:
    case ImageKind.None:
      return true;
  }
}

export function imageGetPrefixed(self: Image, prefix: VendorPrefix): Image {
  if (self.kind === ImageKind.Gradient) {
    const grad = self.value;
    return { kind: ImageKind.Gradient, value: boxed<Gradient>(gradientGetPrefixed(grad.value, prefix)) };
  }
  if (self.kind === ImageKind.ImageSet) {
    const imageSet = self.value;
    return { kind: ImageKind.ImageSet, value: imageSet.getPrefixed(prefix) };
  }
  return imageDeepClone(self);
}

export function imageGetNecessaryPrefixes(self: Image, targets: Pinned<Targets>): VendorPrefix {
  if (self.kind === ImageKind.Gradient) {
    const grad = self.value;
    return gradientGetNecessaryPrefixes(grad.value, targets);
  }
  if (self.kind === ImageKind.ImageSet) return self.value.getNecessaryPrefixes(targets);
  return VENDOR_PREFIX_NONE;
}

export function imageHasVendorPrefix(self: Image): boolean {
  const prefix = imageGetVendorPrefix(self);
  return prefix !== 0 && prefix !== VENDOR_PREFIX_NONE;
}

/** Returns the vendor prefix used in the image value. */
export function imageGetVendorPrefix(self: Image): VendorPrefix {
  "use inline";
  if (self.kind === ImageKind.Gradient) return gradientGetVendorPrefix(self.value.value);
  if (self.kind === ImageKind.ImageSet) return self.value.vendorPrefix;
  return 0;
}

/** Needed to satisfy ImageFallback interface */
function imageWithImage(self: Image, image: Image): Image {
  return image;
}

export function imageEql(self: Image, other: Image): boolean {
  if (self.kind === ImageKind.None && other.kind === ImageKind.None) return true;
  if (self.kind === ImageKind.Url && other.kind === ImageKind.Url) return self.value.eql(other.value);
  if (self.kind === ImageKind.Gradient && other.kind === ImageKind.Gradient) {
    const a = self.value;
    const b = other.value;
    return equalsGradient(a.value, b.value);
  }
  if (self.kind === ImageKind.ImageSet && other.kind === ImageKind.ImageSet) return self.value.eql(other.value);
  return false;
}

export function imageDeepClone(self: Image): Image {
  switch (self.kind) {
    case ImageKind.None:
      return { kind: ImageKind.None };
    case ImageKind.Url:
      return { kind: ImageKind.Url, value: self.value.deepClone() };
    case ImageKind.Gradient:
      return { kind: ImageKind.Gradient, value: boxDeepClone(self.value) };
    case ImageKind.ImageSet:
      return { kind: ImageKind.ImageSet, value: self.value.deepClone() };
  }
}

/**
 * Returns a legacy `-webkit-gradient()` value for the image.
 *
 * May return an error in case the gradient cannot be converted.
 */
export function imageGetLegacyWebkit(self: Image): Image | null {
  if (self.kind === ImageKind.Gradient) {
    const gradient = self.value;
    const legacyWebkit = gradientGetLegacyWebkit(gradient.value);
    if (legacyWebkit === null) return null;
    return { kind: ImageKind.Gradient, value: boxed<Gradient>(legacyWebkit) };
  }
  return imageDeepClone(self);
}

export function imageGetFallbacks(self: Ref<Image>, targets: Pinned<Targets>): Vec<Image> {
  // Determine which prefixes and color fallbacks are needed.
  const prefixes = imageGetNecessaryPrefixes(self.value, targets);
  const fallbacks = imageGetNecessaryFallbacks(self.value, targets);
  const res = pinned(new Vec<Image>(144));
  // Get RGB fallbacks if needed.
  const rgb =
    (fallbacks & COLOR_FALLBACK_KIND_RGB) === COLOR_FALLBACK_KIND_RGB ? imageGetFallback(self.value, COLOR_FALLBACK_KIND_RGB) : null;
  // Prefixed properties only support RGB.
  const prefixImage = rgb ?? self.value;
  // Legacy -webkit-gradient()
  // The `false && ...` else branch is intentional (sic) — kept for
  // behavioral compatibility.
  if ((prefixes & VENDOR_PREFIX_WEBKIT) === VENDOR_PREFIX_WEBKIT) {
    const browsers = targets.browsers;
    if (browsers !== null) {
      const browsers2 = browsers.copy();
      if (featureIsWebkitGradient(browsers2)) {
        const legacy = imageGetLegacyWebkit(prefixImage);
        if (legacy !== null) smallListAppend(res, legacy);
      }
    }
  }
  // Standard syntax, with prefixes.
  if ((prefixes & VENDOR_PREFIX_WEBKIT) === VENDOR_PREFIX_WEBKIT) smallListAppend(res, imageGetPrefixed(prefixImage, VENDOR_PREFIX_WEBKIT));
  if ((prefixes & VENDOR_PREFIX_MOZ) === VENDOR_PREFIX_MOZ) smallListAppend(res, imageGetPrefixed(prefixImage, VENDOR_PREFIX_MOZ));
  if ((prefixes & VENDOR_PREFIX_O) === VENDOR_PREFIX_O) smallListAppend<Image>(res, imageGetPrefixed(prefixImage, VENDOR_PREFIX_O));
  if ((prefixes & VENDOR_PREFIX_NONE) === VENDOR_PREFIX_NONE) {
    // Unprefixed, rgb fallback.
    if (rgb !== null) smallListAppend<Image>(res, rgb);
    // P3 fallback.
    if ((fallbacks & COLOR_FALLBACK_KIND_P3) === COLOR_FALLBACK_KIND_P3)
      smallListAppend<Image>(res, imageGetFallback(self.value, COLOR_FALLBACK_KIND_P3));
    // Convert original to lab if needed (e.g. if oklab is not supported but lab is).
    if ((fallbacks & COLOR_FALLBACK_KIND_LAB) === COLOR_FALLBACK_KIND_LAB) {
      // Prefixed property with no unprefixed version.
      // Replace self with the last prefixed version so that it doesn't
      // get duplicated when the caller pushes the original value.
      self.value = imageGetFallback(self.value, COLOR_FALLBACK_KIND_LAB);
    }
  } else {
    const last = smallListPop<Image>(res);
    if (last !== null) self.value = last;
  }
  return res.moved();
}

export function imageGetFallback(self: Image, kind: ColorFallbackKind): Image {
  "use inline";
  if (self.kind === ImageKind.Gradient) {
    const grad = self.value;
    return { kind: ImageKind.Gradient, value: boxed<Gradient>(gradientGetFallback(grad.value, kind)) };
  }
  return imageDeepClone(self);
}

export function imageGetNecessaryFallbacks(self: Image, targets: Pinned<Targets>): ColorFallbackKind {
  "use inline";
  if (self.kind === ImageKind.Gradient) {
    const grad = self.value;
    return gradientGetNecessaryFallbacks(grad.value, targets);
  }
  return 0;
}

export function imageParse(input: Pinned<Parser>): Image {
  let result: true | ThrownParseErrorParserError;
  try {
    input.tryParseAParserVoid(i => {
      i.expectIdentMatching(letters("none"));
    });
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result = e;
  }
  if (!(result instanceof ThrownParseErrorParserError)) return { kind: ImageKind.None };
  const url = caught(() => input.tryParse<CssUrl>(urlParse), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(url instanceof ThrownParseErrorParserError)) return { kind: ImageKind.Url, value: url };
  const g = caught(() => input.tryParse<Gradient>(gradientParse), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(g instanceof ThrownParseErrorParserError)) return { kind: ImageKind.Gradient, value: boxed<Gradient>(g) };
  return { kind: ImageKind.ImageSet, value: ImageSet.parse(input) };
}

export function imageToCss(self: Image, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case ImageKind.None:
      return dest.writeStr(letters("none"));
    case ImageKind.Url:
      return self.value.toCss(dest);
    case ImageKind.Gradient:
      return gradientToCss(self.value.value, dest);
    case ImageKind.ImageSet:
      return self.value.toCss(dest);
  }
}

export function imageImageFallbackWithImage(self: Image, image: Image): Image {
  return imageWithImage(self, image);
}

export function imageImageFallbackGetFallback(self: Image, kind: ColorFallbackKind): Image {
  "use inline";
  return imageGetFallback(self, kind);
}

export function imageImageFallbackGetNecessaryFallbacks(self: Image, targets: Pinned<Targets>): ColorFallbackKind {
  "use inline";
  return imageGetNecessaryFallbacks(self, targets);
}

/**
 * A CSS [`image-set()`](https://drafts.csswg.org/css-images-4/#image-set-notation) value.
 *
 * `image-set()` allows the user agent to choose between multiple versions of an image to
 * display the most appropriate resolution or file type that it supports.
 */
class ImageSet implements Value {
  constructor(
    /** The image options to choose from. */
    readonly options: Pinned<Vec<ImageSetOption>>,
    /** The vendor prefix for the `image-set()` function. */
    readonly vendorPrefix: VendorPrefix,
  ) {}

  static parse(input: Pinned<Parser>): ImageSet {
    const location = input.currentSourceLocation();
    const f = input.expectFunction();
    let vendorPrefix: VendorPrefix;
    if (eqlCaseInsensitiveAsciiCheckLength(f, letters("image-set"))) vendorPrefix = VENDOR_PREFIX_NONE;
    else if (eqlCaseInsensitiveAsciiCheckLength(f, letters("-webkit-image-set"))) vendorPrefix = VENDOR_PREFIX_WEBKIT;
    else throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: f }));
    const options = pinned(
      input.parseNestedBlock_2((i: Pinned<Parser>): Pinned<Vec<ImageSetOption>> => pinned(i.parseCommaSeparated(imageSetOptionParse))),
    );
    return new ImageSet(options, vendorPrefix);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = vendorPrefixToCss(this.vendorPrefix, dest);
    if (result instanceof ThrownPrintErr) return result;
    const writeStrString = dest.writeStrString("image-set(");
    if (writeStrString instanceof ThrownPrintErr) return writeStrString;
    const prefixed = this.vendorPrefix !== VENDOR_PREFIX_NONE;
    const all = this.options.all();
    const destResult = dest.writeSeparated(
      all,
      d => {
        const delim = d.delim(ch(","), false);
        if (delim instanceof ThrownPrintErr) return delim;
        return true;
      },
      (d: Pinned<Printer>, opt: ImageSetOption): true | ThrownPrintErr => {
        return opt.toCss(d, prefixed);
      },
    );
    if (destResult instanceof ThrownPrintErr) return destResult;
    return dest.writeChar(ch(")"));
  }

  isCompatible(browsers: Browsers): boolean {
    let compatible = featureIsCompatible(CssCompatFeature.ImageSet, browsers);
    if (compatible) {
      block: {
        for (const opt of this.options.all()) {
          if (!imageIsCompatible(opt.image, browsers)) {
            compatible = false;
            break block;
          }
        }
        compatible = true;
      }
    }
    return compatible;
  }

  /** Returns the `image-set()` value with the given vendor prefix. */
  getPrefixed(prefix: VendorPrefix): ImageSet {
    return new ImageSet(
      mappedList<ImageSetOption, ImageSetOption>(this.options.all(), item => item.deepClone()),
      prefix,
    );
  }

  eql(other: ImageSet): boolean {
    if (!(this.vendorPrefix === other.vendorPrefix && this.options.length === other.options.length)) return false;
    const all = this.options.all();
    const imageSetOptions = other.options.all();
    const count = Math.min(all.length, imageSetOptions.length);
    return allFrom(0, count, i => all[i].eql(imageSetOptions[i]));
  }

  deepClone(): ImageSet {
    return new ImageSet(
      mappedList<ImageSetOption, ImageSetOption>(this.options.all(), item => item.deepClone()),
      this.vendorPrefix,
    );
  }

  /** Returns the vendor prefixes needed for the given browser targets. */
  getNecessaryPrefixes(targets: Pinned<Targets>): VendorPrefix {
    return targets.prefixes(this.vendorPrefix, CssPrefixesFeature.ImageSet);
  }
}

/** An image option within the `image-set()` function. See [ImageSet](ImageSet). */
class ImageSetOption implements Value {
  constructor(
    /** The image for this option. */
    readonly image: Image,
    /** The resolution of the image. */
    readonly resolution: Resolution,
    /** The mime type of the image. */
    readonly fileType: Bytes | null,
  ) {}

  toCss(dest: Pinned<Printer>, isPrefixed: boolean): true | ThrownPrintErr {
    if (this.image.kind === ImageKind.Url && !isPrefixed) {
      const image = this.image as Image;
      if (image.kind !== ImageKind.Url) unreachable();
      const url = image.value;
      const result = dest.getImportRecordUrl(url.importRecordIdx);
      if (result instanceof ThrownPrintErr) return result;
      const recordUrl = result[0];
      const serializeString = dest.serializeString(recordUrl);
      if (serializeString instanceof ThrownPrintErr) return serializeString;
    } else {
      const css = imageToCss(this.image, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    // TODO: Throwing an error when `self.resolution = Resolution::Dppx(0.0)`
    // TODO: -webkit-image-set() does not support `<image()> | <image-set()> |
    // <cross-fade()> | <element()> | <gradient>` and `type(<string>)`.
    const writeChar = dest.writeChar(ch(" "));
    if (writeChar instanceof ThrownPrintErr) return writeChar;
    // Safari only supports the x resolution unit in image-set().
    // In other places, x was added as an alias later.
    // Temporarily ignore the targets while printing here.
    const targets = pinned(dest.targets.copy());
    dest.targets.become(Targets.default());
    const targets2 = pinned(targets.copy());
    const css = resolutionToCss(this.resolution, dest);
    if (css instanceof ThrownPrintErr) return css;
    dest.targets.become(targets2.copy());
    const fileType = this.fileType;
    if (fileType !== null) {
      const writeStrString = dest.writeStrString(" type(");
      if (writeStrString instanceof ThrownPrintErr) return writeStrString;
      const serializeString = dest.serializeString(fileType);
      if (serializeString instanceof ThrownPrintErr) return serializeString;
      const writeChar = dest.writeChar(ch(")"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
    }
    return true;
  }

  deepClone(): ImageSetOption {
    "use inline";
    return new ImageSetOption(imageDeepClone(this.image), this.resolution, this.fileType);
  }

  eql(rhs: ImageSetOption): boolean {
    "use inline";
    return (
      imageEql(this.image, rhs.image) &&
      equalsResolution(this.resolution, rhs.resolution) &&
      (this.fileType === null || rhs.fileType === null
        ? this.fileType === null && rhs.fileType === null
        : isSame(this.fileType, rhs.fileType))
    );
  }
}

function imageSetOptionParse(input: Pinned<Parser>): ImageSetOption {
  const startPosition = input.input.tokenizer.position;
  const url = caught(() => input.tryParse<Bytes>(p => p.expectUrlOrString()), ThrownParseErrorParserError, spareParseErrorParserError);
  let image: Image;
  if (!(url instanceof ThrownParseErrorParserError)) {
    const endPosition = input.input.tokenizer.position;
    const recordIdx = input.addImportRecord(url, startPosition, endPosition, ImportKind.Url);
    image = { kind: ImageKind.Url, value: CssUrl.new(url, recordIdx) };
  } else {
    image = imageParse(input);
  }
  const res = caught(() => input.tryParse<Resolution>(resolutionParse), ThrownParseErrorParserError, spareParseErrorParserError);
  let resolution: Resolution;
  let fileType: Bytes | null;
  if (!(res instanceof ThrownParseErrorParserError)) {
    let fileType2: Bytes | null;
    try {
      fileType2 = input.tryParse<Bytes>(parseFileType);
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      fileType2 = null;
    }
    resolution = res;
    fileType = fileType2;
  } else {
    let fileType2: Bytes | null;
    try {
      fileType2 = input.tryParse<Bytes>(parseFileType);
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      fileType2 = null;
    }
    const resolution2: Resolution = { kind: ResolutionKind.Dppx, value: Math.fround(1) };
    try {
      resolution = input.tryParse<Resolution>(resolutionParse);
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      resolution = resolution2;
    }
    fileType = fileType2;
  }
  return new ImageSetOption(image, resolution, fileType);
}

function parseFileType(input: Pinned<Parser>): Bytes {
  "use inline";
  input.expectFunctionMatching(letters("type"));
  return input.parseNestedBlock(i => i.expectString());
}
