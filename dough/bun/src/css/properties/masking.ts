"use on demand";
"use among threads";
import { caught } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { ch, letters } from "dough";
import { ThrownPrintErr } from "../../common/records.ts";
import { CssTokenKind, type Parser, type ParserOptions } from "../css-parser.ts";
import { ParserErrorTag, ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import {
  backgroundSizeDeepClone,
  geometryBoxEql,
  imageDeepClone,
  imageEql,
  maskBorderModeEql,
  maskClipEql,
  maskCompositeEql,
  maskModeEql,
} from "../generics.ts";
import { type Rect2, VENDOR_PREFIX_WEBKIT } from "../index.ts";
import type { Printer } from "../printer.ts";
import {
  BackgroundRepeat,
  type BackgroundSize,
  backgroundRepeatParse,
  backgroundSizeDefault,
  backgroundSizeEql,
  backgroundSizeParse,
  backgroundSizeToCss,
  equalsBackgroundSize,
} from "./background.ts";
import {
  BorderImage,
  type BorderImageRepeat,
  type BorderImageSideWidth,
  type BorderImageSlice,
  borderImageSideWidthClone,
  borderImageSideWidthEq,
} from "./border-image.ts";
import { type PropertyId, PropertyIdKind } from "./property-table.ts";
import { type Image, imageDefault, imageParse, imageToCss } from "../values/image.ts";
import { type LengthOrNumber, lengthOrNumberClone, lengthOrNumberEq } from "../values/length.ts";
import { Position, positionParse } from "../values/position.ts";

export function equalsMaskClip(maskClip: MaskClip, maskClip2: MaskClip): boolean {
  switch (maskClip.kind) {
    case MaskClipKind.GeometryBox:
      return maskClip2.kind === MaskClipKind.GeometryBox && maskClip.value === maskClip2.value;
    case MaskClipKind.NoClip:
      return maskClip2.kind === MaskClipKind.NoClip;
  }
}

function geometryBoxParse(input: Pinned<Parser>): GeometryBox {
  return geometryBoxParseParse(input);
}

export function geometryBoxParseParse(input: Pinned<Parser>): GeometryBox {
  const f = (p: Pinned<Parser>): GeometryBox => {
    const loc = p.currentSourceLocation();
    const id = p.expectIdent();
    if (eqIgnoreAsciiCase(id, letters("border-box"))) return GeometryBox.BorderBox;
    if (eqIgnoreAsciiCase(id, letters("padding-box"))) return GeometryBox.PaddingBox;
    if (eqIgnoreAsciiCase(id, letters("content-box"))) return GeometryBox.ContentBox;
    if (eqIgnoreAsciiCase(id, letters("margin-box"))) return GeometryBox.MarginBox;
    if (eqIgnoreAsciiCase(id, letters("fill-box"))) return GeometryBox.FillBox;
    if (eqIgnoreAsciiCase(id, letters("stroke-box"))) return GeometryBox.StrokeBox;
    if (eqIgnoreAsciiCase(id, letters("view-box"))) return GeometryBox.ViewBox;
    throw thrownParseErrorParserError(loc.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: id }));
  };
  return f(input);
}

function geometryBoxToCss(self: GeometryBox, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return geometryBoxToCssToCss(self, dest);
}

export function geometryBoxToCssToCss(self: GeometryBox, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self) {
    case GeometryBox.BorderBox:
      return dest.writeStr(letters("border-box"));
    case GeometryBox.PaddingBox:
      return dest.writeStr(letters("padding-box"));
    case GeometryBox.ContentBox:
      return dest.writeStr(letters("content-box"));
    case GeometryBox.MarginBox:
      return dest.writeStr(letters("margin-box"));
    case GeometryBox.FillBox:
      return dest.writeStr(letters("fill-box"));
    case GeometryBox.StrokeBox:
      return dest.writeStr(letters("stroke-box"));
    default:
      return dest.writeStr(letters("view-box"));
  }
}

/**
 * A [`<geometry-box>`](https://www.w3.org/TR/css-masking-1/#typedef-geometry-box) value
 * as used in the `mask-clip` and `clip-path` properties.
 */
export const enum GeometryBox {
  /** The painted content is clipped to the content box. */
  BorderBox,
  /** The painted content is clipped to the padding box. */
  PaddingBox,
  /** The painted content is clipped to the border box. */
  ContentBox,
  /** The painted content is clipped to the margin box. */
  MarginBox,
  /** The painted content is clipped to the object bounding box. */
  FillBox,
  /** The painted content is clipped to the stroke bounding box. */
  StrokeBox,
  /** Uses the nearest SVG viewport as reference box. */
  ViewBox,
}

function geometryBoxIntoMaskClip(self: GeometryBox): MaskClip {
  return { kind: MaskClipKind.GeometryBox, value: self };
}

function maskModeParse(input: Pinned<Parser>): MaskMode {
  return maskModeParseParse(input);
}

export function maskModeParseParse(input: Pinned<Parser>): MaskMode {
  const f = (p: Pinned<Parser>): MaskMode => {
    const loc = p.currentSourceLocation();
    const id = p.expectIdent();
    if (eqIgnoreAsciiCase(id, letters("luminance"))) return MaskMode.Luminance;
    if (eqIgnoreAsciiCase(id, letters("alpha"))) return MaskMode.Alpha;
    if (eqIgnoreAsciiCase(id, letters("match-source"))) return MaskMode.MatchSource;
    throw thrownParseErrorParserError(loc.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: id }));
  };
  return f(input);
}

function maskModeToCss(self: MaskMode, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return maskModeToCssToCss(self, dest);
}

export function maskModeToCssToCss(self: MaskMode, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self) {
    case MaskMode.Luminance:
      return dest.writeStr(letters("luminance"));
    case MaskMode.Alpha:
      return dest.writeStr(letters("alpha"));
    default:
      return dest.writeStr(letters("match-source"));
  }
}

/** A value for the [mask-mode](https://www.w3.org/TR/css-masking-1/#the-mask-mode) property. */
export const enum MaskMode {
  /** The luminance values of the mask image is used. */
  Luminance,
  /** The alpha values of the mask image is used. */
  Alpha,
  /** If an SVG source is used, the value matches the `mask-type` property. Otherwise, the alpha values are used. */
  MatchSource,
}

function maskClipParse(input: Pinned<Parser>): MaskClip {
  return maskClipParseParse(input);
}

export function maskClipParseParse(input: Pinned<Parser>): MaskClip {
  const result = caught(() => input.tryParse<GeometryBox>(geometryBoxParse), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(result instanceof ThrownParseErrorParserError)) return { kind: MaskClipKind.GeometryBox, value: result };
  const f = (p: Pinned<Parser>): MaskClip => {
    const loc = p.currentSourceLocation();
    const id = p.expectIdent();
    if (eqIgnoreAsciiCase(id, letters("no-clip"))) return { kind: MaskClipKind.NoClip };
    throw thrownParseErrorParserError(loc.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: id }));
  };
  return f(input);
}

function maskClipToCss(self: MaskClip, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return maskClipToCssToCss(self, dest);
}

export function maskClipToCssToCss(self: MaskClip, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (self.kind === MaskClipKind.GeometryBox) {
    const inner = self.value;
    return geometryBoxToCss(inner, dest);
  }
  return dest.writeStr(letters("no-clip"));
}

/** A value for the [mask-clip](https://www.w3.org/TR/css-masking-1/#the-mask-clip) property. */
export const enum MaskClipKind {
  /** A geometry box. */
  GeometryBox,
  /** The painted content is not clipped. */
  NoClip,
}
export type MaskClip = { readonly kind: MaskClipKind.GeometryBox; readonly value: GeometryBox } | { readonly kind: MaskClipKind.NoClip };

function maskCompositeParse(input: Pinned<Parser>): MaskComposite {
  return maskCompositeParseParse(input);
}

export function maskCompositeParseParse(input: Pinned<Parser>): MaskComposite {
  const f = (p: Pinned<Parser>): MaskComposite => {
    const loc = p.currentSourceLocation();
    const id = p.expectIdent();
    if (eqIgnoreAsciiCase(id, letters("add"))) return MaskComposite.Add;
    if (eqIgnoreAsciiCase(id, letters("subtract"))) return MaskComposite.Subtract;
    if (eqIgnoreAsciiCase(id, letters("intersect"))) return MaskComposite.Intersect;
    if (eqIgnoreAsciiCase(id, letters("exclude"))) return MaskComposite.Exclude;
    throw thrownParseErrorParserError(loc.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: id }));
  };
  return f(input);
}

function maskCompositeToCss(self: MaskComposite, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return maskCompositeToCssToCss(self, dest);
}

export function maskCompositeToCssToCss(self: MaskComposite, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self) {
    case MaskComposite.Add:
      return dest.writeStr(letters("add"));
    case MaskComposite.Subtract:
      return dest.writeStr(letters("subtract"));
    case MaskComposite.Intersect:
      return dest.writeStr(letters("intersect"));
    default:
      return dest.writeStr(letters("exclude"));
  }
}

/** A value for the [mask-composite](https://www.w3.org/TR/css-masking-1/#the-mask-composite) property. */
export const enum MaskComposite {
  /** The source is placed over the destination. */
  Add,
  /** The source is placed, where it falls outside of the destination. */
  Subtract,
  /** The parts of source that overlap the destination, replace the destination. */
  Intersect,
  /** The non-overlapping regions of source and destination are combined. */
  Exclude,
}

function maskTypeParse(input: Pinned<Parser>): MaskType {
  const f = (p: Pinned<Parser>): MaskType => {
    const loc = p.currentSourceLocation();
    const id = p.expectIdent();
    if (eqIgnoreAsciiCase(id, letters("luminance"))) return MaskType.Luminance;
    if (eqIgnoreAsciiCase(id, letters("alpha"))) return MaskType.Alpha;
    throw thrownParseErrorParserError(loc.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: id }));
  };
  return f(input);
}

export function maskTypeParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): MaskType {
  return maskTypeParse(input);
}

export function maskTypeToCss(self: MaskType, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  if (self === MaskType.Luminance) return dest.writeStr(letters("luminance"));
  return dest.writeStr(letters("alpha"));
}

/** A value for the [mask-type](https://www.w3.org/TR/css-masking-1/#the-mask-type) property. */
export const enum MaskType {
  /** The luminance values of the mask is used. */
  Luminance,
  /** The alpha values of the mask is used. */
  Alpha,
}

/** A value for the [mask](https://www.w3.org/TR/css-masking-1/#the-mask) shorthand property. */
export class Mask implements Value {
  constructor(
    /** The mask image. */
    public image: Image,
    /** The position of the mask. */
    public position: Position,
    /** The size of the mask image. */
    public size: BackgroundSize,
    /** How the mask repeats. */
    public repeat: BackgroundRepeat,
    /** The box in which the mask is clipped. */
    public clip: MaskClip,
    /** The origin of the mask. */
    public origin: GeometryBox,
    /** How the mask is composited with the element. */
    public composite: MaskComposite,
    /** How the mask image is interpreted. */
    public mode: MaskMode,
  ) {}

  moved(): Mask {
    return new Mask(this.image, this.position, this.size, this.repeat, this.clip, this.origin, this.composite, this.mode);
  }

  become(this: Pinned<Mask>, other: Mask): void {
    this.image = other.image;
    this.position = other.position;
    this.size = other.size;
    this.repeat = other.repeat;
    this.clip = other.clip;
    this.origin = other.origin;
    this.composite = other.composite;
    this.mode = other.mode;
  }

  deepClone(this: Pinned<Mask>): Mask {
    "use inline";
    return new Mask(
      imageDeepClone(this.image),
      this.position.deepClone(),
      backgroundSizeDeepClone(this.size),
      this.repeat.deepClone(),
      this.clip,
      this.origin,
      this.composite,
      this.mode,
    );
  }

  eql(this: Pinned<Mask>, other: Pinned<Mask>): boolean {
    return (
      imageEql(this.image, other.image) &&
      this.position.eql(other.position) &&
      backgroundSizeEql(this.size, other.size) &&
      this.repeat.eql(other.repeat) &&
      maskClipEql(this.clip, other.clip) &&
      geometryBoxEql(this.origin, other.origin) &&
      maskCompositeEql(this.composite, other.composite) &&
      maskModeEql(this.mode, other.mode)
    );
  }

  static parse(input: Pinned<Parser>): Mask {
    let image: Image | null = null;
    let position: Position | null = null;
    let size: BackgroundSize | null = null;
    let repeat: BackgroundRepeat | null = null;
    let clip: MaskClip | null = null;
    let origin: GeometryBox | null = null;
    let composite: MaskComposite | null = null;
    let mode: MaskMode | null = null;
    for (;;) {
      if (image === null) {
        const result = caught(() => input.tryParse<Image>(imageParse), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!(result instanceof ThrownParseErrorParserError)) {
          image = result;
          continue;
        }
      }
      if (position === null) {
        const result = caught(() => input.tryParse<Position>(positionParse), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!(result instanceof ThrownParseErrorParserError)) {
          position = result;
          let backgroundSize: BackgroundSize | null;
          try {
            backgroundSize = input.tryParse<BackgroundSize>(i => {
              i.expectDelim(ch("/"));
              return backgroundSizeParse(i);
            });
          } catch (e) {
            if (!(e instanceof ThrownParseErrorParserError)) throw e;
            spareParseErrorParserError(e);
            backgroundSize = null;
          }
          size = backgroundSize;
          continue;
        }
      }
      if (repeat === null) {
        const result = caught(
          () => input.tryParse<BackgroundRepeat>(backgroundRepeatParse),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        if (!(result instanceof ThrownParseErrorParserError)) {
          repeat = result;
          continue;
        }
      }
      if (origin === null) {
        const result = caught(() => input.tryParse<GeometryBox>(geometryBoxParse), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!(result instanceof ThrownParseErrorParserError)) {
          origin = result;
          continue;
        }
      }
      if (clip === null) {
        const result = caught(() => input.tryParse<MaskClip>(maskClipParse), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!(result instanceof ThrownParseErrorParserError)) {
          clip = result;
          continue;
        }
      }
      if (composite === null) {
        const result = caught(
          () => input.tryParse<MaskComposite>(maskCompositeParse),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        if (!(result instanceof ThrownParseErrorParserError)) {
          composite = result;
          continue;
        }
      }
      if (mode === null) {
        const result = caught(() => input.tryParse<MaskMode>(maskModeParse), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!(result instanceof ThrownParseErrorParserError)) {
          mode = result;
          continue;
        }
      }
      break;
    }
    if (clip === null && origin !== null) clip = geometryBoxIntoMaskClip(origin);
    return new Mask(
      image ?? imageDefault(),
      position ?? Position.default(),
      size ?? backgroundSizeDefault(),
      repeat ?? BackgroundRepeat.default(),
      clip ?? geometryBoxIntoMaskClip(GeometryBox.BorderBox),
      origin ?? GeometryBox.BorderBox,
      composite ?? MaskComposite.Add,
      mode ?? MaskMode.MatchSource,
    );
  }

  toCss(this: Pinned<Mask>, dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = imageToCss(this.image, dest);
    if (result instanceof ThrownPrintErr) return result;
    if (!this.position.equals(Position.default()) || !equalsBackgroundSize(this.size, backgroundSizeDefault())) {
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      const css = this.position.toCss(dest);
      if (css instanceof ThrownPrintErr) return css;
      if (!equalsBackgroundSize(this.size, backgroundSizeDefault())) {
        const delim = dest.delim(ch("/"), true);
        if (delim instanceof ThrownPrintErr) return delim;
        const css = backgroundSizeToCss(this.size, dest);
        if (css instanceof ThrownPrintErr) return css;
      }
    }
    if (!this.repeat.equals(BackgroundRepeat.default())) {
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      const css = this.repeat.toCss(dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    if (this.origin !== GeometryBox.BorderBox || !equalsMaskClip(this.clip, geometryBoxIntoMaskClip(GeometryBox.BorderBox))) {
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      const css = geometryBoxToCss(this.origin, dest);
      if (css instanceof ThrownPrintErr) return css;
      if (!equalsMaskClip(this.clip, geometryBoxIntoMaskClip(this.origin))) {
        const writeChar = dest.writeChar(ch(" "));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
        const css = maskClipToCss(this.clip, dest);
        if (css instanceof ThrownPrintErr) return css;
      }
    }
    if (this.composite !== MaskComposite.Add) {
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      const css = maskCompositeToCss(this.composite, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    if (this.mode !== MaskMode.MatchSource) {
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      const css = maskModeToCss(this.mode, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  static parseParser(input: Pinned<Parser>): Mask {
    return Mask.parse(input);
  }

  toCssPrinter(this: Pinned<Mask>, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

function maskBorderModeParse(input: Pinned<Parser>): MaskBorderMode {
  return maskBorderModeParseParse(input);
}

function maskBorderModeParseParse(input: Pinned<Parser>): MaskBorderMode {
  const f = (p: Pinned<Parser>): MaskBorderMode => {
    const loc = p.currentSourceLocation();
    const id = p.expectIdent();
    if (eqIgnoreAsciiCase(id, letters("luminance"))) return MaskBorderMode.Luminance;
    if (eqIgnoreAsciiCase(id, letters("alpha"))) return MaskBorderMode.Alpha;
    throw thrownParseErrorParserError(loc.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: id }));
  };
  return f(input);
}

export function maskBorderModeParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): MaskBorderMode {
  return maskBorderModeParseParse(input);
}

function maskBorderModeToCss(self: MaskBorderMode, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return maskBorderModeToCssToCss(self, dest);
}

export function maskBorderModeToCssToCss(self: MaskBorderMode, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  if (self === MaskBorderMode.Luminance) return dest.writeStr(letters("luminance"));
  return dest.writeStr(letters("alpha"));
}

/** A value for the [mask-border-mode](https://www.w3.org/TR/css-masking-1/#the-mask-border-mode) property. */
export const enum MaskBorderMode {
  /** The luminance values of the mask image is used. */
  Luminance,
  /** The alpha values of the mask image is used. */
  Alpha,
}

/** A value for the [mask-border](https://www.w3.org/TR/css-masking-1/#the-mask-border) shorthand property. */
export class MaskBorder implements Value {
  unused: u8 = 0;

  constructor(
    /** The mask image. */
    readonly source: Image,
    /** The offsets that define where the image is sliced. */
    readonly slice: BorderImageSlice,
    /** The width of the mask image. */
    readonly width: Rect2<BorderImageSideWidth>,
    /** The amount that the image extends beyond the border box. */
    readonly outset: Rect2<LengthOrNumber>,
    /** How the mask image is scaled and tiled. */
    readonly repeat: BorderImageRepeat,
    /** How the mask image is interpreted. */
    readonly mode: MaskBorderMode,
  ) {}

  deepClone(this: Pinned<MaskBorder>): MaskBorder {
    "use inline";
    return new MaskBorder(
      imageDeepClone(this.source),
      this.slice.deepCloneDeepClone(),
      this.width.deepCloneDeepClone(borderImageSideWidthClone),
      this.outset.deepCloneDeepClone(lengthOrNumberClone),
      this.repeat.deepCloneDeepClone(),
      this.mode,
    );
  }

  eql(this: Pinned<MaskBorder>, other: Pinned<MaskBorder>): boolean {
    return (
      imageEql(this.source, other.source) &&
      this.slice.eqlBorderImageSlice(other.slice) &&
      this.width.eqlRectBorderImageSideWidth(other.width, borderImageSideWidthEq) &&
      this.outset.eqlRectBorderImageSideWidth(other.outset, lengthOrNumberEq) &&
      this.repeat.eqlBorderImageRepeat(other.repeat) &&
      maskBorderModeEql(this.mode, other.mode)
    );
  }

  static parse(input: Pinned<Parser>): MaskBorder {
    let mode: MaskBorderMode | null = null as MaskBorderMode | null;
    let borderImage: Pinned<BorderImage> | ThrownParseErrorParserError;
    try {
      borderImage = BorderImage.parseWithCallback(input, p => {
        if (mode === null) {
          const result = caught(() => p.tryParse<MaskBorderMode>(maskBorderModeParse), ThrownParseErrorParserError);
          if (!(result instanceof ThrownParseErrorParserError)) {
            mode = result;
            return true;
          }
        }
        return false;
      });
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      borderImage = e;
    }
    if (!(borderImage instanceof ThrownParseErrorParserError) || mode !== null) {
      // PERF: could const-eval the default
      let bi: Pinned<BorderImage>;
      try {
        if (borderImage instanceof ThrownParseErrorParserError) throw borderImage;
        bi = borderImage;
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        bi = BorderImage.default();
      }
      return new MaskBorder(bi.source, bi.slice, bi.width, bi.outset, bi.repeat, mode ?? MaskBorderMode.Alpha);
    }
    throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_declaration }));
  }

  toCss(this: Pinned<MaskBorder>, dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = BorderImage.toCssInternal(this.source, this.slice, this.width, this.outset, this.repeat, dest);
    if (result instanceof ThrownPrintErr) return result;
    if (this.mode !== MaskBorderMode.Alpha) {
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      const css = maskBorderModeToCss(this.mode, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): MaskBorder {
    return MaskBorder.parse(input);
  }

  toCssPrinter(this: Pinned<MaskBorder>, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

export function webKitMaskCompositeParse(input: Pinned<Parser>): WebKitMaskComposite {
  const f = (p: Pinned<Parser>): WebKitMaskComposite => {
    const loc = p.currentSourceLocation();
    const id = p.expectIdent();
    if (eqIgnoreAsciiCase(id, letters("clear"))) return WebKitMaskComposite.Clear;
    if (eqIgnoreAsciiCase(id, letters("copy"))) return WebKitMaskComposite.Copy;
    if (eqIgnoreAsciiCase(id, letters("source-over"))) return WebKitMaskComposite.SourceOver;
    if (eqIgnoreAsciiCase(id, letters("source-in"))) return WebKitMaskComposite.SourceIn;
    if (eqIgnoreAsciiCase(id, letters("source-out"))) return WebKitMaskComposite.SourceOut;
    if (eqIgnoreAsciiCase(id, letters("source-atop"))) return WebKitMaskComposite.SourceAtop;
    if (eqIgnoreAsciiCase(id, letters("destination-over"))) return WebKitMaskComposite.DestinationOver;
    if (eqIgnoreAsciiCase(id, letters("destination-in"))) return WebKitMaskComposite.DestinationIn;
    if (eqIgnoreAsciiCase(id, letters("destination-out"))) return WebKitMaskComposite.DestinationOut;
    if (eqIgnoreAsciiCase(id, letters("destination-atop"))) return WebKitMaskComposite.DestinationAtop;
    if (eqIgnoreAsciiCase(id, letters("xor"))) return WebKitMaskComposite.Xor;
    throw thrownParseErrorParserError(loc.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: id }));
  };
  return f(input);
}

export function webKitMaskCompositeToCss(self: WebKitMaskComposite, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self) {
    case WebKitMaskComposite.Clear:
      return dest.writeStr(letters("clear"));
    case WebKitMaskComposite.Copy:
      return dest.writeStr(letters("copy"));
    case WebKitMaskComposite.SourceOver:
      return dest.writeStr(letters("source-over"));
    case WebKitMaskComposite.SourceIn:
      return dest.writeStr(letters("source-in"));
    case WebKitMaskComposite.SourceOut:
      return dest.writeStr(letters("source-out"));
    case WebKitMaskComposite.SourceAtop:
      return dest.writeStr(letters("source-atop"));
    case WebKitMaskComposite.DestinationOver:
      return dest.writeStr(letters("destination-over"));
    case WebKitMaskComposite.DestinationIn:
      return dest.writeStr(letters("destination-in"));
    case WebKitMaskComposite.DestinationOut:
      return dest.writeStr(letters("destination-out"));
    case WebKitMaskComposite.DestinationAtop:
      return dest.writeStr(letters("destination-atop"));
    default:
      return dest.writeStr(letters("xor"));
  }
}

/**
 * A value for the [-webkit-mask-composite](https://developer.mozilla.org/en-US/docs/Web/CSS/-webkit-mask-composite)
 * property.
 *
 * See also [MaskComposite](MaskComposite).
 * A value for the [-webkit-mask-composite](https://developer.mozilla.org/en-US/docs/Web/CSS/-webkit-mask-composite)
 * property.
 *
 * See also [MaskComposite](MaskComposite).
 */
export const enum WebKitMaskComposite {
  Clear,
  Copy,
  /** Equivalent to `add` in the standard `mask-composite` syntax. */
  SourceOver,
  /** Equivalent to `intersect` in the standard `mask-composite` syntax. */
  SourceIn,
  /** Equivalent to `subtract` in the standard `mask-composite` syntax. */
  SourceOut,
  SourceAtop,
  DestinationOver,
  DestinationIn,
  DestinationOut,
  DestinationAtop,
  /** Equivalent to `exclude` in the standard `mask-composite` syntax. */
  Xor,
}

export function webKitMaskSourceTypeParse(input: Pinned<Parser>): WebKitMaskSourceType {
  const f = (p: Pinned<Parser>): WebKitMaskSourceType => {
    const loc = p.currentSourceLocation();
    const id = p.expectIdent();
    if (eqIgnoreAsciiCase(id, letters("auto"))) return WebKitMaskSourceType.Auto;
    if (eqIgnoreAsciiCase(id, letters("luminance"))) return WebKitMaskSourceType.Luminance;
    if (eqIgnoreAsciiCase(id, letters("alpha"))) return WebKitMaskSourceType.Alpha;
    throw thrownParseErrorParserError(loc.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: id }));
  };
  return f(input);
}

export function webKitMaskSourceTypeToCss(self: WebKitMaskSourceType, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self) {
    case WebKitMaskSourceType.Auto:
      return dest.writeStr(letters("auto"));
    case WebKitMaskSourceType.Luminance:
      return dest.writeStr(letters("luminance"));
    default:
      return dest.writeStr(letters("alpha"));
  }
}

/**
 * A value for the [-webkit-mask-source-type](https://github.com/WebKit/WebKit/blob/6eece09a1c31e47489811edd003d1e36910e9fd3/Source/WebCore/css/CSSProperties.json#L6578-L6587)
 * property.
 *
 * See also [MaskMode](MaskMode).
 * A value for the [-webkit-mask-source-type](https://github.com/WebKit/WebKit/blob/6eece09a1c31e47489811edd003d1e36910e9fd3/Source/WebCore/css/CSSProperties.json#L6578-L6587)
 * property.
 *
 * See also [MaskMode](MaskMode).
 */
export const enum WebKitMaskSourceType {
  /** Equivalent to `match-source` in the standard `mask-mode` syntax. */
  Auto,
  /** The luminance values of the mask image is used. */
  Luminance,
  /** The alpha values of the mask image is used. */
  Alpha,
}

export function getWebkitMaskProperty(propertyId: PropertyId): PropertyId | null {
  switch (propertyId.kind) {
    case PropertyIdKind.MaskBorderSource:
      return { kind: PropertyIdKind.MaskBoxImageSource, value: VENDOR_PREFIX_WEBKIT };
    case PropertyIdKind.MaskBorderSlice:
      return { kind: PropertyIdKind.MaskBoxImageSlice, value: VENDOR_PREFIX_WEBKIT };
    case PropertyIdKind.MaskBorderWidth:
      return { kind: PropertyIdKind.MaskBoxImageWidth, value: VENDOR_PREFIX_WEBKIT };
    case PropertyIdKind.MaskBorderOutset:
      return { kind: PropertyIdKind.MaskBoxImageOutset, value: VENDOR_PREFIX_WEBKIT };
    case PropertyIdKind.MaskBorderRepeat:
      return { kind: PropertyIdKind.MaskBoxImageRepeat, value: VENDOR_PREFIX_WEBKIT };
    case PropertyIdKind.MaskBorder:
      return { kind: PropertyIdKind.MaskBoxImage, value: VENDOR_PREFIX_WEBKIT };
    case PropertyIdKind.MaskComposite:
      return { kind: PropertyIdKind.WebKitMaskComposite };
    case PropertyIdKind.MaskMode:
      return { kind: PropertyIdKind.MaskSourceType, value: VENDOR_PREFIX_WEBKIT };
    default:
      return null;
  }
}
