"use on demand";
"use among threads";
import { type Bytes, isTextInAnyCase } from "../../../rust/bytes.ts";
import { Ref, caught } from "../../../rust/core.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { eqlCaseInsensitiveAsciiCheckLength } from "../../bun-core/index.ts";
import {
  smallListAny,
  smallListAppendAssumeCapacity,
  smallListClearRetainingCapacity,
  smallListEnsureTotalCapacity,
  smallListInitCapacity,
  smallListInitCapacity_Background1,
  smallListLast,
  smallListLen,
  smallListSlice,
} from "../../collections/index.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { ownDeepClone } from "../../common/traits.ts";
import type { PropertyHandlerContext } from "../context.ts";
import { CssTokenKind, EnumPropertyParse, EnumPropertyToCss, type Parser } from "../css-parser.ts";
import { ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import {
  backgroundAttachmentDeepClone,
  backgroundClipDeepClone,
  backgroundClipEql,
  backgroundOriginDeepClone,
  backgroundSizeDeepClone as genericsBackgroundSizeDeepClone,
  cssColorIsCompatible,
  imageDeepClone as genericsImageDeepClone,
  positionComponentDeepClone_HorizontalPositionKeyword2,
  positionComponentDeepClone_VerticalPositionKeyword2,
  smallListDeepClone,
  smallListEql,
  smallListEql_Image12,
  smallListIsCompatible_Image12,
} from "../generics.ts";
import { VENDOR_PREFIX_NONE, type VendorPrefix, getFallbacks, getFallbacks_Image } from "../index.ts";
import { Feature } from "../prefixes.ts";
import type { Printer } from "../printer.ts";
import {
  type PropertyId,
  PropertyIdKind,
  type PropertyTableProperty,
  PropertyTablePropertyKind,
  propertyDeepClone,
} from "./property-table.ts";
import type { Targets } from "../targets.ts";
import {
  type ColorFallbackKind,
  type CssColor,
  cloneCssColor,
  cssColorDeepClone,
  cssColorDefault,
  cssColorEql,
  cssColorGetFallback,
  cssColorGetFallbacks,
  cssColorGetNecessaryFallbacks,
  cssColorParse,
  cssColorToCss,
  equalsCssColor,
} from "../values/color.ts";
import {
  type Image,
  imageDeepClone as imageImageDeepClone,
  imageDefault,
  imageEql,
  imageGetFallback,
  imageGetNecessaryFallbacks,
  imageHasVendorPrefix,
  imageParse,
  imageToCss,
} from "../values/image.ts";
import {
  type LengthPercentageOrAuto,
  LengthPercentageOrAutoKind,
  cloneLengthPercentageOrAuto,
  equalsLengthPercentageOrAuto,
  lengthPercentageOrAutoParse,
  lengthPercentageOrAutoToCss,
} from "../values/length.ts";
import {
  type HorizontalPositionKeyword,
  Position,
  type PositionComponent,
  type VerticalPositionKeyword,
  clonePositionComponent,
  equalsPositionComponent,
  positionParse,
} from "../values/position.ts";

/** A value for the [background-attachment](https://www.w3.org/TR/css-backgrounds-3/#background-attachment) property. */
export const enum BackgroundAttachment {
  /** The background scrolls with the container. */
  Scroll,
  /** The background is fixed to the viewport. */
  Fixed,
  /** The background is fixed with regard to the element's contents. */
  Local,
}

/** A value for the [background-clip](https://drafts.csswg.org/css-backgrounds-4/#background-clip) property. */
export const enum BackgroundClip {
  /** The background is clipped to the border box. */
  BorderBox,
  /** The background is clipped to the padding box. */
  PaddingBox,
  /** The background is clipped to the content box. */
  ContentBox,
  /** The background is clipped to the area painted by the border. */
  Border,
  /** The background is clipped to the text content of the element. */
  Text,
}

/** A value for the [background-origin](https://www.w3.org/TR/css-backgrounds-3/#background-origin) property. */
export const enum BackgroundOrigin {
  /** The position is relative to the border box. */
  BorderBox,
  /** The position is relative to the padding box. */
  PaddingBox,
  /** The position is relative to the content box. */
  ContentBox,
}

/**
 * A [`<repeat-style>`](https://www.w3.org/TR/css-backgrounds-3/#typedef-repeat-style) value,
 * used within the `background-repeat` property to represent how a background image is repeated
 * in a single direction.
 *
 * See [BackgroundRepeat](BackgroundRepeat).
 */
const enum BackgroundRepeatKeyword {
  /** The image is repeated in this direction. */
  Repeat,
  /** The image is repeated so that it fits, and then spaced apart evenly. */
  Space,
  /** The image is scaled so that it repeats an even number of times. */
  Round,
  /** The image is placed once and not repeated in this direction. */
  NoRepeat,
}

function cloneBackgroundSize(backgroundSize: BackgroundSize): BackgroundSize {
  switch (backgroundSize.kind) {
    case BackgroundSizeKind.Explicit:
      return { kind: BackgroundSizeKind.Explicit, value: backgroundSize.value.clone() };
    case BackgroundSizeKind.Cover:
      return { kind: BackgroundSizeKind.Cover };
    case BackgroundSizeKind.Contain:
      return { kind: BackgroundSizeKind.Contain };
  }
}

export function equalsBackgroundSize(backgroundSize: BackgroundSize, backgroundSize2: BackgroundSize): boolean {
  switch (backgroundSize.kind) {
    case BackgroundSizeKind.Explicit:
      return backgroundSize2.kind === BackgroundSizeKind.Explicit && backgroundSize.value.equals(backgroundSize2.value);
    case BackgroundSizeKind.Cover:
      return backgroundSize2.kind === BackgroundSizeKind.Cover;
    case BackgroundSizeKind.Contain:
      return backgroundSize2.kind === BackgroundSizeKind.Contain;
  }
}

export type BackgroundProperty = u16;

/** A value for the [background](https://www.w3.org/TR/css-backgrounds-3/#background) shorthand property. */
export class Background implements Value {
  constructor(
    /** The background image. */
    public image: Image,
    /** The background color. */
    public color: CssColor,
    /** The background position. */
    public position: BackgroundPosition,
    /** How the background image should repeat. */
    public repeat: BackgroundRepeat,
    /** The size of the background image. */
    public size: BackgroundSize,
    /** The background attachment. */
    public attachment: BackgroundAttachment,
    /** The background origin. */
    public origin: BackgroundOrigin,
    /** How the background should be clipped. */
    public clip: BackgroundClip,
  ) {}

  moved(): Background {
    return new Background(this.image, this.color, this.position, this.repeat, this.size, this.attachment, this.origin, this.clip);
  }

  become(this: Pinned<Background>, other: Background): void {
    this.image = other.image;
    this.color = other.color;
    this.position = other.position;
    this.repeat = other.repeat;
    this.size = other.size;
    this.attachment = other.attachment;
    this.origin = other.origin;
    this.clip = other.clip;
  }

  swapWith(this: Pinned<Background>, other: Pinned<Background>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  static parse(input: Pinned<Parser>): Background {
    let color: CssColor | null = null;
    let position: BackgroundPosition | null = null;
    let size: BackgroundSize | null = null;
    let image: Image | null = null;
    let repeat: BackgroundRepeat | null = null;
    let attachment: BackgroundAttachment | null = null;
    let origin: BackgroundOrigin | null = null;
    let clip: BackgroundClip | null = null;
    for (;;) {
      // TODO: only allowed on the last background.
      if (color === null) {
        const result = caught(() => input.tryParse<CssColor>(cssColorParse), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!(result instanceof ThrownParseErrorParserError)) {
          color = result;
          continue;
        }
      }
      if (position === null) {
        const result = caught(
          () => input.tryParse<BackgroundPosition>(backgroundPositionParse),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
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
      if (image === null) {
        const result = caught(() => input.tryParse<Image>(imageParse), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!(result instanceof ThrownParseErrorParserError)) {
          image = result;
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
      if (attachment === null) {
        const result = caught(
          () => input.tryParse<BackgroundAttachment>(backgroundAttachmentParse),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        if (!(result instanceof ThrownParseErrorParserError)) {
          attachment = result;
          continue;
        }
      }
      if (origin === null) {
        const result = caught(
          () => input.tryParse<BackgroundOrigin>(backgroundOriginParse),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        if (!(result instanceof ThrownParseErrorParserError)) {
          origin = result;
          continue;
        }
      }
      if (clip === null) {
        const result = caught(
          () => input.tryParse<BackgroundClip>(backgroundClipParse),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        if (!(result instanceof ThrownParseErrorParserError)) {
          clip = result;
          continue;
        }
      }
      break;
    }
    if (clip === null && origin !== null) {
      // BackgroundOrigin's three variants are a prefix of BackgroundClip;
      // map explicitly so the optimizer collapses to the identity move.
      const backgroundOrigin = origin as BackgroundOrigin;
      let backgroundClip: BackgroundClip;
      switch (backgroundOrigin) {
        case BackgroundOrigin.BorderBox:
          backgroundClip = BackgroundClip.BorderBox;
          break;
        case BackgroundOrigin.PaddingBox:
          backgroundClip = BackgroundClip.PaddingBox;
          break;
        default:
          backgroundClip = BackgroundClip.ContentBox;
          break;
      }
      clip = backgroundClip as BackgroundClip | null;
    }
    return new Background(
      image ?? imageDefault(),
      color ?? cssColorDefault(),
      position ?? BackgroundPosition.default(),
      repeat ?? BackgroundRepeat.default(),
      size ?? backgroundSizeDefault(),
      attachment ?? backgroundAttachmentDefault(),
      origin ?? BackgroundOrigin.PaddingBox,
      clip ?? BackgroundClip.BorderBox,
    );
  }

  toCss(this: Pinned<Background>, dest: Pinned<Printer>): true | ThrownPrintErr {
    let hasOutput: boolean = false;
    if (!equalsCssColor(this.color, cssColorDefault())) {
      const result = cssColorToCss(this.color, dest);
      if (result instanceof ThrownPrintErr) return result;
      hasOutput = true;
    }
    if (!imageEql(this.image, imageDefault())) {
      if (hasOutput) {
        const result = dest.writeStrString(" ");
        if (result instanceof ThrownPrintErr) return result;
      }
      const result = imageToCss(this.image, dest);
      if (result instanceof ThrownPrintErr) return result;
      hasOutput = true;
    }
    const position = this.position.intoPosition();
    if (!position.isZero() || !backgroundSizeEql(this.size, backgroundSizeDefault())) {
      if (hasOutput) {
        const result = dest.writeStrString(" ");
        if (result instanceof ThrownPrintErr) return result;
      }
      const result = position.toCss(dest);
      if (result instanceof ThrownPrintErr) return result;
      if (!backgroundSizeEql(this.size, backgroundSizeDefault())) {
        const delim = dest.delim(ch("/"), true);
        if (delim instanceof ThrownPrintErr) return delim;
        const css = backgroundSizeToCss(this.size, dest);
        if (css instanceof ThrownPrintErr) return css;
      }
      hasOutput = true;
    }
    if (!this.repeat.eql(BackgroundRepeat.default())) {
      if (hasOutput) {
        const result = dest.writeStrString(" ");
        if (result instanceof ThrownPrintErr) return result;
      }
      const result = this.repeat.toCss(dest);
      if (result instanceof ThrownPrintErr) return result;
      hasOutput = true;
    }
    if (this.attachment !== backgroundAttachmentDefault()) {
      if (hasOutput) {
        const result = dest.writeStrString(" ");
        if (result instanceof ThrownPrintErr) return result;
      }
      const result = backgroundAttachmentToCss(this.attachment, dest);
      if (result instanceof ThrownPrintErr) return result;
      hasOutput = true;
    }
    const outputPaddingBox =
      this.origin !== BackgroundOrigin.PaddingBox ||
      (!backgroundClipEqlOrigin(this.clip, BackgroundOrigin.BorderBox) && backgroundClipIsBackgroundBox(this.clip));
    if (outputPaddingBox) {
      if (hasOutput) {
        const result = dest.writeStrString(" ");
        if (result instanceof ThrownPrintErr) return result;
      }
      const result = backgroundOriginToCss(this.origin, dest);
      if (result instanceof ThrownPrintErr) return result;
      hasOutput = true;
    }
    if (
      (outputPaddingBox && !backgroundClipEqlOrigin(this.clip, this.origin)) ||
      !backgroundClipEqlOrigin(this.clip, BackgroundOrigin.BorderBox)
    ) {
      if (hasOutput) {
        const result = dest.writeStrString(" ");
        if (result instanceof ThrownPrintErr) return result;
      }
      const result = backgroundClipToCss(this.clip, dest);
      if (result instanceof ThrownPrintErr) return result;
      hasOutput = true;
    }
    // If nothing was output, then this is the initial value, e.g. background: transparent
    if (!hasOutput) {
      if (dest.minify) {
        // `0 0` is the shortest valid background value
        const result = this.position.toCss(dest);
        if (result instanceof ThrownPrintErr) return result;
      } else {
        const result = dest.writeStrString("none");
        if (result instanceof ThrownPrintErr) return result;
      }
    }
    return true;
  }

  withImage(this: Pinned<Background>, image: Image): Background {
    const ret = pinned(this.deepClone());
    ret.image = image;
    return ret.moved();
  }

  getFallback(this: Pinned<Background>, kind: ColorFallbackKind): Background {
    const ret = pinned(this.deepClone());
    ret.color = cssColorGetFallback(this.color, kind);
    ret.image = imageGetFallback(this.image, kind);
    return ret.moved();
  }

  getNecessaryFallbacks(this: Pinned<Background>, targets: Pinned<Targets>): ColorFallbackKind {
    const self = cssColorGetNecessaryFallbacks(this.color, targets);
    return self | imageGetNecessaryFallbacks(this.image, targets);
  }

  deepClone(this: Pinned<Background>): Background {
    "use inline";
    // `Image` is the only non-`Clone` field; it provides its own `deepClone`.
    return new Background(
      imageImageDeepClone(this.image),
      cloneCssColor(this.color),
      this.position.clone(),
      this.repeat,
      cloneBackgroundSize(this.size),
      this.attachment,
      this.origin,
      this.clip,
    );
  }

  eql(this: Pinned<Background>, rhs: Pinned<Background>): boolean {
    return (
      imageEql(this.image, rhs.image) &&
      equalsCssColor(this.color, rhs.color) &&
      this.position.equals(rhs.position) &&
      this.repeat.eql(rhs.repeat) &&
      backgroundSizeEql(this.size, rhs.size) &&
      this.attachment === rhs.attachment &&
      this.origin === rhs.origin &&
      this.clip === rhs.clip
    );
  }

  eqlBackground(this: Pinned<Background>, other: Pinned<Background>): boolean {
    return this.eql(other);
  }

  deepCloneDeepClone(this: Pinned<Background>): Background {
    return this.deepClone();
  }

  getImage(this: Pinned<Background>): Image {
    return this.image;
  }

  withImageImage(this: Pinned<Background>, image: Image): Background {
    return this.withImage(image);
  }

  getFallbackColorFallbackKind(this: Pinned<Background>, kind: ColorFallbackKind): Background {
    return this.getFallback(kind);
  }

  getNecessaryFallbacksTargets(this: Pinned<Background>, targets: Pinned<Targets>): ColorFallbackKind {
    return this.getNecessaryFallbacks(targets);
  }

  static parseParser(input: Pinned<Parser>): Background {
    return Background.parse(input);
  }

  toCssPrinter(this: Pinned<Background>, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

function internalBitFlagsDefault(): u16 {
  return 0;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords13GetAsciiCaseInsensitive(key: Bytes): BackgroundRepeatKeyword | null {
  if (isTextInAnyCase(key, "repeat")) return BackgroundRepeatKeyword.Repeat;
  if (isTextInAnyCase(key, "space")) return BackgroundRepeatKeyword.Space;
  if (isTextInAnyCase(key, "round")) return BackgroundRepeatKeyword.Round;
  if (isTextInAnyCase(key, "no-repeat")) return BackgroundRepeatKeyword.NoRepeat;
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords14GetAsciiCaseInsensitive(key: Bytes): BackgroundAttachment | null {
  if (isTextInAnyCase(key, "scroll")) return BackgroundAttachment.Scroll;
  if (isTextInAnyCase(key, "fixed")) return BackgroundAttachment.Fixed;
  if (isTextInAnyCase(key, "local")) return BackgroundAttachment.Local;
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords15GetAsciiCaseInsensitive(key: Bytes): BackgroundOrigin | null {
  if (isTextInAnyCase(key, "border-box")) return BackgroundOrigin.BorderBox;
  if (isTextInAnyCase(key, "padding-box")) return BackgroundOrigin.PaddingBox;
  if (isTextInAnyCase(key, "content-box")) return BackgroundOrigin.ContentBox;
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords16GetAsciiCaseInsensitive(key: Bytes): BackgroundClip | null {
  switch (key.length) {
    case 4:
      if (isTextInAnyCase(key, "text")) return BackgroundClip.Text;
      break;
    case 6:
      if (isTextInAnyCase(key, "border")) return BackgroundClip.Border;
      break;
    case 10:
      if (isTextInAnyCase(key, "border-box")) return BackgroundClip.BorderBox;
      break;
    case 11:
      if (isTextInAnyCase(key, "padding-box")) return BackgroundClip.PaddingBox;
      if (isTextInAnyCase(key, "content-box")) return BackgroundClip.ContentBox;
      break;
  }
  return null;
}

export function backgroundSizeEql(self: BackgroundSize, other: BackgroundSize): boolean {
  return equalsBackgroundSize(self, other);
}

/** A value for the [background-size](https://www.w3.org/TR/css-backgrounds-3/#background-size) property. */
export const enum BackgroundSizeKind {
  /** An explicit background size. */
  Explicit,
  /** The `cover` keyword. Scales the background image to cover both the width and height of the element. */
  Cover,
  /** The `contain` keyword. Scales the background image so that it fits within the element. */
  Contain,
}
export type BackgroundSize =
  | { readonly kind: BackgroundSizeKind.Explicit; readonly value: ExplicitBackgroundSize }
  | { readonly kind: BackgroundSizeKind.Cover }
  | { readonly kind: BackgroundSizeKind.Contain };

class ExplicitBackgroundSize implements Value {
  constructor(
    /** The width of the background. */
    readonly width: LengthPercentageOrAuto,
    /** The height of the background. */
    readonly height: LengthPercentageOrAuto,
  ) {}

  clone(): ExplicitBackgroundSize {
    return new ExplicitBackgroundSize(cloneLengthPercentageOrAuto(this.width), cloneLengthPercentageOrAuto(this.height));
  }

  equals(explicitBackgroundSize: ExplicitBackgroundSize): boolean {
    return (
      equalsLengthPercentageOrAuto(this.width, explicitBackgroundSize.width) &&
      equalsLengthPercentageOrAuto(this.height, explicitBackgroundSize.height)
    );
  }
}

export function backgroundSizeParse(input: Pinned<Parser>): BackgroundSize {
  const width = caught(
    () => input.tryParse<LengthPercentageOrAuto>(lengthPercentageOrAutoParse),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(width instanceof ThrownParseErrorParserError)) {
    const lengthPercentageOrAuto: LengthPercentageOrAuto = { kind: LengthPercentageOrAutoKind.Auto };
    let height: LengthPercentageOrAuto;
    try {
      height = input.tryParse<LengthPercentageOrAuto>(lengthPercentageOrAutoParse);
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      height = lengthPercentageOrAuto;
    }
    return { kind: BackgroundSizeKind.Explicit, value: new ExplicitBackgroundSize(width, height) };
  }
  const location = input.currentSourceLocation();
  const ident = input.expectIdent();
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("cover"))) return { kind: BackgroundSizeKind.Cover };
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("contain"))) return { kind: BackgroundSizeKind.Contain };
  throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: ident }));
}

export function backgroundSizeToCss(self: BackgroundSize, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case BackgroundSizeKind.Cover:
      return dest.writeStrString("cover");
    case BackgroundSizeKind.Contain:
      return dest.writeStrString("contain");
    case BackgroundSizeKind.Explicit: {
      const explicit = self.value;
      const result = lengthPercentageOrAutoToCss(explicit.width, dest);
      if (result instanceof ThrownPrintErr) return result;
      if (explicit.height.kind !== LengthPercentageOrAutoKind.Auto) {
        const writeStrString = dest.writeStrString(" ");
        if (writeStrString instanceof ThrownPrintErr) return writeStrString;
        const css = lengthPercentageOrAutoToCss(explicit.height, dest);
        if (css instanceof ThrownPrintErr) return css;
      }
      return true;
    }
  }
}

export function backgroundSizeDefault(): BackgroundSize {
  "use inline";
  return {
    kind: BackgroundSizeKind.Explicit,
    value: new ExplicitBackgroundSize({ kind: LengthPercentageOrAutoKind.Auto }, { kind: LengthPercentageOrAutoKind.Auto }),
  };
}

export function backgroundSizeDeepClone(self: BackgroundSize): BackgroundSize {
  return cloneBackgroundSize(self);
}

/** A value for the [background-position](https://drafts.csswg.org/css-backgrounds/#background-position) shorthand property. */
export class BackgroundPosition implements Value {
  constructor(
    /** The x-position. */
    readonly x: PositionComponent<HorizontalPositionKeyword>,
    /** The y-position. */
    readonly y: PositionComponent<VerticalPositionKeyword>,
  ) {}

  clone(): BackgroundPosition {
    return new BackgroundPosition(
      clonePositionComponent<HorizontalPositionKeyword>(this.x),
      clonePositionComponent<VerticalPositionKeyword>(this.y),
    );
  }

  equals(backgroundPosition: BackgroundPosition): boolean {
    return (
      equalsPositionComponent<HorizontalPositionKeyword>(this.x, backgroundPosition.x) &&
      equalsPositionComponent<VerticalPositionKeyword>(this.y, backgroundPosition.y)
    );
  }

  eql(other: BackgroundPosition): boolean {
    return this.equals(other);
  }

  deepCloneDeepClone(): BackgroundPosition {
    return this.deepClone();
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    const pos = this.intoPosition();
    return pos.toCss(dest);
  }

  static default(): BackgroundPosition {
    return BackgroundPosition.fromPosition(Position.default());
  }

  static fromPosition(pos: Position): BackgroundPosition {
    return new BackgroundPosition(pos.x, pos.y);
  }

  intoPosition(): Position {
    "use inline";
    return new Position(clonePositionComponent<HorizontalPositionKeyword>(this.x), clonePositionComponent<VerticalPositionKeyword>(this.y));
  }

  deepClone(): BackgroundPosition {
    return this.clone();
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

function backgroundPositionParse(input: Pinned<Parser>): BackgroundPosition {
  "use inline";
  const pos = positionParse(input);
  return BackgroundPosition.fromPosition(pos);
}

/** A value for the [background-repeat](https://www.w3.org/TR/css-backgrounds-3/#background-repeat) property. */
export class BackgroundRepeat implements Value {
  constructor(
    /** A repeat style for the x direction. */
    readonly x: BackgroundRepeatKeyword,
    /** A repeat style for the y direction. */
    readonly y: BackgroundRepeatKeyword,
  ) {}

  equals(backgroundRepeat: BackgroundRepeat): boolean {
    return this.x === backgroundRepeat.x && this.y === backgroundRepeat.y;
  }

  eql(other: BackgroundRepeat): boolean {
    return this.equals(other);
  }

  deepClone(): BackgroundRepeat {
    return this;
  }

  static default(): BackgroundRepeat {
    return new BackgroundRepeat(BackgroundRepeatKeyword.Repeat, BackgroundRepeatKeyword.Repeat);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    if (this.x === BackgroundRepeatKeyword.Repeat && this.y === BackgroundRepeatKeyword.NoRepeat) return dest.writeStrString("repeat-x");
    if (this.x === BackgroundRepeatKeyword.NoRepeat && this.y === BackgroundRepeatKeyword.Repeat) return dest.writeStrString("repeat-y");
    const result = backgroundRepeatKeywordToCss(this.x, dest);
    if (result instanceof ThrownPrintErr) return result;
    if (this.y !== this.x) {
      const writeStrString = dest.writeStrString(" ");
      if (writeStrString instanceof ThrownPrintErr) return writeStrString;
      const css = backgroundRepeatKeywordToCss(this.y, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

export function backgroundRepeatParse(input: Pinned<Parser>): BackgroundRepeat {
  const state = input.state();
  const ident = input.expectIdent();
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("repeat-x")))
    return new BackgroundRepeat(BackgroundRepeatKeyword.Repeat, BackgroundRepeatKeyword.NoRepeat);
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("repeat-y")))
    return new BackgroundRepeat(BackgroundRepeatKeyword.NoRepeat, BackgroundRepeatKeyword.Repeat);
  input.reset(state);
  const inputParse = backgroundRepeatKeywordParse(input);
  let y: BackgroundRepeatKeyword;
  try {
    y = input.tryParse<BackgroundRepeatKeyword>(backgroundRepeatKeywordParse);
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    y = inputParse;
  }
  return new BackgroundRepeat(inputParse, y);
}

function backgroundRepeatKeywordFromAsciiCaseInsensitive(ident: Bytes): BackgroundRepeatKeyword | null {
  return keywords13GetAsciiCaseInsensitive(ident);
}

function backgroundRepeatKeywordParse(input: Pinned<Parser>): BackgroundRepeatKeyword {
  return EnumPropertyParse<BackgroundRepeatKeyword>(input, backgroundRepeatKeywordFromAsciiCaseInsensitive);
}

function backgroundRepeatKeywordToCss(self: BackgroundRepeatKeyword, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<BackgroundRepeatKeyword>(self, dest, strFromBackgroundRepeatKeyword);
}

function strFromBackgroundRepeatKeyword(v: BackgroundRepeatKeyword): string {
  "use inline";
  switch (v) {
    case BackgroundRepeatKeyword.Repeat:
      return "repeat";
    case BackgroundRepeatKeyword.Space:
      return "space";
    case BackgroundRepeatKeyword.Round:
      return "round";
    default:
      return "no-repeat";
  }
}

function backgroundAttachmentFromAsciiCaseInsensitive(ident: Bytes): BackgroundAttachment | null {
  return keywords14GetAsciiCaseInsensitive(ident);
}

function backgroundAttachmentParse(input: Pinned<Parser>): BackgroundAttachment {
  return EnumPropertyParse<BackgroundAttachment>(input, backgroundAttachmentFromAsciiCaseInsensitive);
}

export function backgroundAttachmentParseParse(input: Pinned<Parser>): BackgroundAttachment {
  return EnumPropertyParse<BackgroundAttachment>(input, backgroundAttachmentFromAsciiCaseInsensitive);
}

function backgroundAttachmentToCss(self: BackgroundAttachment, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<BackgroundAttachment>(self, dest, strFromBackgroundAttachment);
}

export function backgroundAttachmentToCssToCss(self: BackgroundAttachment, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<BackgroundAttachment>(self, dest, strFromBackgroundAttachment);
}

function strFromBackgroundAttachment(v: BackgroundAttachment): string {
  "use inline";
  switch (v) {
    case BackgroundAttachment.Scroll:
      return "scroll";
    case BackgroundAttachment.Fixed:
      return "fixed";
    default:
      return "local";
  }
}

function backgroundAttachmentDefault(): BackgroundAttachment {
  return BackgroundAttachment.Scroll;
}

function backgroundOriginFromAsciiCaseInsensitive(ident: Bytes): BackgroundOrigin | null {
  return keywords15GetAsciiCaseInsensitive(ident);
}

function backgroundOriginParse(input: Pinned<Parser>): BackgroundOrigin {
  return EnumPropertyParse<BackgroundOrigin>(input, backgroundOriginFromAsciiCaseInsensitive);
}

export function backgroundOriginParseParse(input: Pinned<Parser>): BackgroundOrigin {
  return EnumPropertyParse<BackgroundOrigin>(input, backgroundOriginFromAsciiCaseInsensitive);
}

function backgroundOriginToCss(self: BackgroundOrigin, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<BackgroundOrigin>(self, dest, strFromBackgroundOrigin);
}

export function backgroundOriginToCssToCss(self: BackgroundOrigin, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<BackgroundOrigin>(self, dest, strFromBackgroundOrigin);
}

function strFromBackgroundOrigin(v: BackgroundOrigin): string {
  "use inline";
  switch (v) {
    case BackgroundOrigin.BorderBox:
      return "border-box";
    case BackgroundOrigin.PaddingBox:
      return "padding-box";
    default:
      return "content-box";
  }
}

function backgroundClipFromAsciiCaseInsensitive(ident: Bytes): BackgroundClip | null {
  return keywords16GetAsciiCaseInsensitive(ident);
}

function backgroundClipParse(input: Pinned<Parser>): BackgroundClip {
  return EnumPropertyParse<BackgroundClip>(input, backgroundClipFromAsciiCaseInsensitive);
}

export function backgroundClipParseParse(input: Pinned<Parser>): BackgroundClip {
  return EnumPropertyParse<BackgroundClip>(input, backgroundClipFromAsciiCaseInsensitive);
}

function backgroundClipToCss(self: BackgroundClip, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<BackgroundClip>(self, dest, strFromBackgroundClip);
}

export function backgroundClipToCssToCss(self: BackgroundClip, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<BackgroundClip>(self, dest, strFromBackgroundClip);
}

function strFromBackgroundClip(v: BackgroundClip): string {
  "use inline";
  switch (v) {
    case BackgroundClip.BorderBox:
      return "border-box";
    case BackgroundClip.PaddingBox:
      return "padding-box";
    case BackgroundClip.ContentBox:
      return "content-box";
    case BackgroundClip.Border:
      return "border";
    default:
      return "text";
  }
}

function backgroundClipDefault(): BackgroundClip {
  return BackgroundClip.BorderBox;
}

function backgroundClipEqlOrigin(self: BackgroundClip, other: BackgroundOrigin): boolean {
  "use inline";
  switch (self) {
    case BackgroundClip.BorderBox:
      return other === BackgroundOrigin.BorderBox;
    case BackgroundClip.PaddingBox:
      return other === BackgroundOrigin.PaddingBox;
    case BackgroundClip.ContentBox:
      return other === BackgroundOrigin.ContentBox;
    default:
      return false;
  }
}

function backgroundClipIsBackgroundBox(self: BackgroundClip): boolean {
  "use inline";
  if (self === BackgroundClip.BorderBox || self === BackgroundClip.PaddingBox || self === BackgroundClip.ContentBox) return true;
  return false;
}

const BACKGROUND_PROPERTY_ATTACHMENT: BackgroundProperty = 1 << 6;

export const BACKGROUND_PROPERTY_CLIP: BackgroundProperty = 1 << 8;

const BACKGROUND_PROPERTY_COLOR: BackgroundProperty = 1 << 0;

const BACKGROUND_PROPERTY_IMAGE: BackgroundProperty = 1 << 1;

const BACKGROUND_PROPERTY_ORIGIN: BackgroundProperty = 1 << 7;

const BACKGROUND_PROPERTY_POSITION_X: BackgroundProperty = 1 << 2;

const BACKGROUND_PROPERTY_POSITION_Y: BackgroundProperty = 1 << 3;

const BACKGROUND_PROPERTY_REPEAT: BackgroundProperty = 1 << 4;

const BACKGROUND_PROPERTY_SIZE: BackgroundProperty = 1 << 5;

const BACKGROUND_PROPERTY_BACKGROUND_COLOR: BackgroundProperty = BACKGROUND_PROPERTY_COLOR;

const BACKGROUND_PROPERTY_BACKGROUND_IMAGE: BackgroundProperty = BACKGROUND_PROPERTY_IMAGE;

const BACKGROUND_PROPERTY_BACKGROUND_POSITION_X: BackgroundProperty = BACKGROUND_PROPERTY_POSITION_X;

const BACKGROUND_PROPERTY_BACKGROUND_POSITION_Y: BackgroundProperty = BACKGROUND_PROPERTY_POSITION_Y;

const BACKGROUND_PROPERTY_BACKGROUND_POSITION: BackgroundProperty = BACKGROUND_PROPERTY_POSITION_X | BACKGROUND_PROPERTY_POSITION_Y;

const BACKGROUND_PROPERTY_BACKGROUND_REPEAT: BackgroundProperty = BACKGROUND_PROPERTY_REPEAT;

const BACKGROUND_PROPERTY_BACKGROUND_SIZE: BackgroundProperty = BACKGROUND_PROPERTY_SIZE;

const BACKGROUND_PROPERTY_BACKGROUND_ATTACHMENT: BackgroundProperty = BACKGROUND_PROPERTY_ATTACHMENT;

const BACKGROUND_PROPERTY_BACKGROUND_ORIGIN: BackgroundProperty = BACKGROUND_PROPERTY_ORIGIN;

const BACKGROUND_PROPERTY_BACKGROUND: BackgroundProperty =
  BACKGROUND_PROPERTY_COLOR |
  BACKGROUND_PROPERTY_IMAGE |
  BACKGROUND_PROPERTY_POSITION_X |
  BACKGROUND_PROPERTY_POSITION_Y |
  BACKGROUND_PROPERTY_REPEAT |
  BACKGROUND_PROPERTY_SIZE |
  BACKGROUND_PROPERTY_ATTACHMENT |
  BACKGROUND_PROPERTY_ORIGIN |
  BACKGROUND_PROPERTY_CLIP;

export function backgroundPropertyTryFromPropertyId(propertyId: PropertyId): BackgroundProperty | null {
  switch (propertyId.kind) {
    case PropertyIdKind.BackgroundColor:
      return BACKGROUND_PROPERTY_BACKGROUND_COLOR;
    case PropertyIdKind.BackgroundImage:
      return BACKGROUND_PROPERTY_BACKGROUND_IMAGE;
    case PropertyIdKind.BackgroundPositionX:
      return BACKGROUND_PROPERTY_BACKGROUND_POSITION_X;
    case PropertyIdKind.BackgroundPositionY:
      return BACKGROUND_PROPERTY_BACKGROUND_POSITION_Y;
    case PropertyIdKind.BackgroundPosition:
      return BACKGROUND_PROPERTY_BACKGROUND_POSITION;
    case PropertyIdKind.BackgroundRepeat:
      return BACKGROUND_PROPERTY_BACKGROUND_REPEAT;
    case PropertyIdKind.BackgroundSize:
      return BACKGROUND_PROPERTY_BACKGROUND_SIZE;
    case PropertyIdKind.BackgroundAttachment:
      return BACKGROUND_PROPERTY_BACKGROUND_ATTACHMENT;
    case PropertyIdKind.BackgroundOrigin:
      return BACKGROUND_PROPERTY_BACKGROUND_ORIGIN;
    case PropertyIdKind.Background:
      return BACKGROUND_PROPERTY_BACKGROUND;
    default:
      return null;
  }
}

export class BackgroundHandler implements Value {
  constructor(
    public color: CssColor | null,
    public images: Pinned<Vec<Image>> | null,
    public hasPrefix: boolean,
    public xPositions: Pinned<Vec<PositionComponent<HorizontalPositionKeyword>>> | null,
    public yPositions: Pinned<Vec<PositionComponent<VerticalPositionKeyword>>> | null,
    public repeats: Pinned<Vec<BackgroundRepeat>> | null,
    public sizes: Pinned<Vec<BackgroundSize>> | null,
    public attachments: Pinned<Vec<BackgroundAttachment>> | null,
    public origins: Pinned<Vec<BackgroundOrigin>> | null,
    public clips: [Pinned<Vec<BackgroundClip>>, VendorPrefix] | null,
    readonly decls: Inline<Pinned<Vec<PropertyTableProperty>>>,
    public flushedProperties: BackgroundProperty,
    public hasAny: boolean,
  ) {}

  static default(): BackgroundHandler {
    "use inline";
    return new BackgroundHandler(
      /* color */ null,
      /* images */ null,
      /* hasPrefix */ false,
      /* xPositions */ null,
      /* yPositions */ null,
      /* repeats */ null,
      /* sizes */ null,
      /* attachments */ null,
      /* origins */ null,
      /* clips */ null,
      /* decls */ new Vec<PropertyTableProperty>(),
      /* flushedProperties */ internalBitFlagsDefault(),
      /* hasAny */ false,
    );
  }

  handleProperty(
    this: Pinned<BackgroundHandler>,
    property: PropertyTableProperty,
    dest: Pinned<Vec<PropertyTableProperty>>,
    context: Pinned<PropertyHandlerContext>,
  ): boolean {
    switch (property.kind) {
      case PropertyTablePropertyKind.BackgroundColor: {
        const val = property.value;
        const existing = this.color;
        if (
          existing !== null &&
          !cssColorEql(existing, val) &&
          context.targets.browsers !== null &&
          !cssColorIsCompatible(val, context.targets.browsers)
        )
          this.flush(dest, context);
        this.color = cssColorDeepClone(val);
        break;
      }
      case PropertyTablePropertyKind.BackgroundImage: {
        const val = property.value;
        const existing = this.images;
        if (existing !== null) {
          if (
            !smallListEql_Image12(existing, val) &&
            context.targets.browsers !== null &&
            !smallListIsCompatible_Image12(val, context.targets.browsers)
          )
            this.flush(dest, context);
        }
        this.setImages(pinned(smallListDeepClone(val, genericsImageDeepClone)), property, dest, context);
        break;
      }
      case PropertyTablePropertyKind.BackgroundPosition: {
        const val = property.value;
        const len = smallListLen(val);
        const list = this.xPositions;
        let xPositions: Pinned<Vec<PositionComponent<HorizontalPositionKeyword>>>;
        if (list !== null) {
          smallListClearRetainingCapacity(list);
          smallListEnsureTotalCapacity(list, len);
          xPositions = list;
        } else {
          this.xPositions = smallListInitCapacity<PositionComponent<HorizontalPositionKeyword>>(len);
          xPositions = this.xPositions!;
        }
        for (const position of smallListSlice<Vec<BackgroundPosition>, BackgroundPosition>(val)) {
          smallListAppendAssumeCapacity(xPositions, clonePositionComponent<HorizontalPositionKeyword>(position.x));
        }
        const yPositions = this.yPositions;
        let yPositions2: Pinned<Vec<PositionComponent<VerticalPositionKeyword>>>;
        if (yPositions !== null) {
          smallListClearRetainingCapacity(yPositions);
          smallListEnsureTotalCapacity(yPositions, len);
          yPositions2 = yPositions;
        } else {
          this.yPositions = smallListInitCapacity<PositionComponent<VerticalPositionKeyword>>(len);
          yPositions2 = this.yPositions!;
        }
        for (const position of smallListSlice<Vec<BackgroundPosition>, BackgroundPosition>(val)) {
          smallListAppendAssumeCapacity(yPositions2, clonePositionComponent<VerticalPositionKeyword>(position.y));
        }
        break;
      }
      case PropertyTablePropertyKind.BackgroundPositionX: {
        const val = property.value;
        // Drop replaces deinit; just overwrite.
        this.xPositions = pinned(smallListDeepClone(val, positionComponentDeepClone_HorizontalPositionKeyword2));
        break;
      }
      case PropertyTablePropertyKind.BackgroundPositionY: {
        const val = property.value;
        this.yPositions = pinned(smallListDeepClone(val, positionComponentDeepClone_VerticalPositionKeyword2));
        break;
      }
      case PropertyTablePropertyKind.BackgroundRepeat: {
        const val = property.value;
        this.repeats = pinned(smallListDeepClone(val, ownDeepClone));
        break;
      }
      case PropertyTablePropertyKind.BackgroundSize: {
        const val = property.value;
        this.sizes = pinned(smallListDeepClone(val, genericsBackgroundSizeDeepClone));
        break;
      }
      case PropertyTablePropertyKind.BackgroundAttachment: {
        const val = property.value;
        this.attachments = pinned(smallListDeepClone(val, backgroundAttachmentDeepClone));
        break;
      }
      case PropertyTablePropertyKind.BackgroundOrigin: {
        const val = property.value;
        this.origins = pinned(smallListDeepClone(val, backgroundOriginDeepClone));
        break;
      }
      case PropertyTablePropertyKind.BackgroundClip: {
        const [val, vendorPrefix] = property.value;
        // Compute the predicate first, then dispatch (avoids holding
        // &mut self.clips across self.flush()).
        const clips = this.clips;
        const needsFlush =
          clips !== null &&
          vendorPrefix !== clips[1] &&
          !smallListEql<Vec<BackgroundClip>, BackgroundClip, BackgroundClip>(val, clips[0], backgroundClipEql);
        if (needsFlush) {
          // `flush()` takes ownership of `this.clips` via `take()` and
          // frees it, so any borrow into `this.clips` would be stale
          // once `flush()` returns. Do not touch it.
          this.flush(dest, context);
          this.clips = [pinned(smallListDeepClone(val, backgroundClipDeepClone)), vendorPrefix];
        } else {
          const clips = this.clips;
          if (clips !== null) {
            const clips2 = clips[0];
            if (!smallListEql<Vec<BackgroundClip>, BackgroundClip, BackgroundClip>(val, clips2, backgroundClipEql))
              clips2.become(smallListDeepClone(val, backgroundClipDeepClone));
            this.clips = [this.clips![0], this.clips![1] | vendorPrefix];
          } else {
            this.clips = [pinned(smallListDeepClone(val, backgroundClipDeepClone)), vendorPrefix];
          }
        }
        break;
      }
      case PropertyTablePropertyKind.Background: {
        const val = property.value;
        const images = pinned(smallListInitCapacity<Image>(smallListLen(val)));
        for (const item of smallListSlice<Records<Background>, Background>(val)) {
          smallListAppendAssumeCapacity(images, imageImageDeepClone(item.image));
        }
        const existing = this.images;
        if (existing !== null) {
          if (
            !smallListEql_Image12(existing, images) &&
            context.targets.browsers !== null &&
            !smallListIsCompatible_Image12(images, context.targets.browsers)
          )
            this.flush(dest, context);
        }
        const color = cssColorDeepClone(smallListLast<Pinned<Background>, Records<Background>>(val)!.color);
        const existing2 = this.color;
        if (
          existing2 !== null &&
          !cssColorEql(existing2, color) &&
          context.targets.browsers !== null &&
          !cssColorIsCompatible(color, context.targets.browsers)
        )
          this.flush(dest, context);
        const clips = pinned(smallListInitCapacity<BackgroundClip>(smallListLen(val)));
        for (const item of smallListSlice<Records<Background>, Background>(val)) smallListAppendAssumeCapacity(clips, item.clip);
        let clipsVp: VendorPrefix = VENDOR_PREFIX_NONE;
        // Drop the `this.clips` borrow before calling flush().
        const clips2 = this.clips;
        const needsFlush =
          clips2 !== null &&
          clipsVp !== clips2[1] &&
          !smallListEql<Vec<BackgroundClip>, BackgroundClip, BackgroundClip>(clips, clips2[0], backgroundClipEql);
        if (needsFlush) {
          this.flush(dest, context);
        } else {
          const clips = this.clips;
          if (clips !== null) {
            const existingVp = clips[1];
            clipsVp |= existingVp;
          }
        }
        this.color = color;
        this.setImages(images, property, dest, context);
        const len = smallListLen(val);
        const list = this.xPositions;
        let xPositions: Pinned<Vec<PositionComponent<HorizontalPositionKeyword>>>;
        if (list !== null) {
          smallListClearRetainingCapacity(list);
          smallListEnsureTotalCapacity(list, len);
          xPositions = list;
        } else {
          this.xPositions = smallListInitCapacity<PositionComponent<HorizontalPositionKeyword>>(len);
          xPositions = this.xPositions!;
        }
        for (const item of smallListSlice<Records<Background>, Background>(val)) {
          smallListAppendAssumeCapacity(xPositions, clonePositionComponent<HorizontalPositionKeyword>(item.position.x));
        }
        const yPositions = this.yPositions;
        let yPositions2: Pinned<Vec<PositionComponent<VerticalPositionKeyword>>>;
        if (yPositions !== null) {
          smallListClearRetainingCapacity(yPositions);
          smallListEnsureTotalCapacity(yPositions, len);
          yPositions2 = yPositions;
        } else {
          this.yPositions = smallListInitCapacity<PositionComponent<VerticalPositionKeyword>>(len);
          yPositions2 = this.yPositions!;
        }
        for (const item of smallListSlice<Records<Background>, Background>(val)) {
          smallListAppendAssumeCapacity(yPositions2, clonePositionComponent<VerticalPositionKeyword>(item.position.y));
        }
        const repeats = this.repeats;
        let repeats2: Pinned<Vec<BackgroundRepeat>>;
        if (repeats !== null) {
          smallListClearRetainingCapacity(repeats);
          smallListEnsureTotalCapacity(repeats, len);
          repeats2 = repeats;
        } else {
          this.repeats = smallListInitCapacity<BackgroundRepeat>(len);
          repeats2 = this.repeats!;
        }
        for (const item of smallListSlice<Records<Background>, Background>(val)) smallListAppendAssumeCapacity(repeats2, item.repeat);
        const sizes = this.sizes;
        let sizes2: Pinned<Vec<BackgroundSize>>;
        if (sizes !== null) {
          smallListClearRetainingCapacity(sizes);
          smallListEnsureTotalCapacity(sizes, len);
          sizes2 = sizes;
        } else {
          this.sizes = smallListInitCapacity<BackgroundSize>(len);
          sizes2 = this.sizes!;
        }
        for (const item of smallListSlice<Records<Background>, Background>(val)) {
          smallListAppendAssumeCapacity(sizes2, backgroundSizeDeepClone(item.size));
        }
        const attachments = this.attachments;
        let attachments2: Pinned<Vec<BackgroundAttachment>>;
        if (attachments !== null) {
          smallListClearRetainingCapacity(attachments);
          smallListEnsureTotalCapacity(attachments, len);
          attachments2 = attachments;
        } else {
          this.attachments = smallListInitCapacity<BackgroundAttachment>(len);
          attachments2 = this.attachments!;
        }
        for (const item of smallListSlice<Records<Background>, Background>(val)) {
          smallListAppendAssumeCapacity(attachments2, item.attachment);
        }
        const origins = this.origins;
        let origins2: Pinned<Vec<BackgroundOrigin>>;
        if (origins !== null) {
          smallListClearRetainingCapacity(origins);
          smallListEnsureTotalCapacity(origins, len);
          origins2 = origins;
        } else {
          this.origins = smallListInitCapacity<BackgroundOrigin>(len);
          origins2 = this.origins!;
        }
        for (const item of smallListSlice<Records<Background>, Background>(val)) smallListAppendAssumeCapacity(origins2, item.origin);
        this.clips = [clips, clipsVp];
        break;
      }
      case PropertyTablePropertyKind.Unparsed: {
        const val = property.value;
        if (isBackgroundProperty(val.propertyId)) {
          this.flush(dest, context);
          const unparsed = pinned(val.deepClone());
          context.addUnparsedFallbacks(unparsed, dest.length);
          const prop = backgroundPropertyTryFromPropertyId(val.propertyId);
          if (prop !== null) this.flushedProperties |= prop;
          dest.push({ kind: PropertyTablePropertyKind.Unparsed, value: unparsed });
        } else {
          return false;
        }
        break;
      }
      default:
        return false;
    }
    this.hasAny = true;
    return true;
  }

  /** Call it after every flush of the arm: to `flush`, the last of `this.decls` is `this.images`. */
  setImages(
    this: Pinned<BackgroundHandler>,
    images: Pinned<Vec<Image>>,
    property: PropertyTableProperty,
    dest: Pinned<Vec<PropertyTableProperty>>,
    context: Pinned<PropertyHandlerContext>,
  ): void {
    // Store prefixed properties. Clear if we hit an unprefixed property and we have
    // targets. In this case, the necessary prefixes will be generated.
    this.hasPrefix = smallListAny(images, image => imageHasVendorPrefix(image));
    if (this.hasPrefix) this.decls.push(propertyDeepClone(property));
    else if (context.targets.browsers !== null) this.decls.length = 0;
    this.images = images;
  }

  flush(this: Pinned<BackgroundHandler>, dest: Pinned<Vec<PropertyTableProperty>>, context: Pinned<PropertyHandlerContext>): void {
    if (!this.hasAny) return;
    this.hasAny = false;
    // If the last declaration is prefixed, pop the last value
    // so it isn't duplicated when we flush.
    if (this.hasPrefix) {
      if (this.decls.length > 0) this.decls.pop();
      this.hasPrefix = false;
    }
    dest.add(this.decls.drainFrom(0));
    const old = this.color;
    this.color = null;
    let maybeColor = old;
    const oldImages = this.images;
    this.images = null;
    let maybeImages = oldImages;
    const oldXPositions = this.xPositions;
    this.xPositions = null;
    let maybeXPositions = oldXPositions;
    const oldYPositions = this.yPositions;
    this.yPositions = null;
    let maybeYPositions = oldYPositions;
    const oldRepeats = this.repeats;
    this.repeats = null;
    let maybeRepeats = oldRepeats;
    const oldSizes = this.sizes;
    this.sizes = null;
    let maybeSizes = oldSizes;
    const oldAttachments = this.attachments;
    this.attachments = null;
    let maybeAttachments = oldAttachments;
    const oldOrigins = this.origins;
    this.origins = null;
    let maybeOrigins = oldOrigins;
    const oldClips = this.clips;
    this.clips = null;
    let maybeClips = oldClips;
    const backgroundClips = maybeClips;
    const color = maybeColor;
    const images = maybeImages;
    if (
      color !== null &&
      images !== null &&
      maybeXPositions !== null &&
      maybeYPositions !== null &&
      maybeRepeats !== null &&
      maybeSizes !== null &&
      maybeAttachments !== null &&
      maybeOrigins !== null &&
      backgroundClips !== null
    ) {
      // Only use shorthand syntax if the number of layers matches on all properties.
      const len = smallListLen(images);
      if (
        smallListLen(maybeXPositions) === len &&
        smallListLen(maybeYPositions) === len &&
        smallListLen(maybeRepeats) === len &&
        smallListLen(maybeSizes) === len &&
        smallListLen(maybeAttachments) === len &&
        smallListLen(maybeOrigins) === len &&
        smallListLen(maybeClips![0]) === len
      ) {
        const clipPrefixes = smallListAny(maybeClips![0], clip => clip === BackgroundClip.Text)
          ? context.targets.prefixes(maybeClips![1], Feature.BackgroundClip)
          : maybeClips![1];
        const clipProperty: PropertyTableProperty | null =
          clipPrefixes !== VENDOR_PREFIX_NONE
            ? {
                kind: PropertyTablePropertyKind.BackgroundClip,
                value: [pinned(smallListDeepClone(maybeClips![0], backgroundClipDeepClone)), clipPrefixes],
              }
            : null;
        const backgrounds = pinned(smallListInitCapacity_Background1(len));
        // Index by `i` and clone each element to avoid 8 simultaneous borrows.
        for (let i = 0; i < len; i++) {
          const color2 = i === len - 1 ? cssColorDeepClone(color) : cssColorDefault();
          const image = imageImageDeepClone(smallListSlice<Vec<Image>, Image>(images)[i]);
          const position = new BackgroundPosition(
            clonePositionComponent<HorizontalPositionKeyword>(
              smallListSlice<Vec<PositionComponent<HorizontalPositionKeyword>>, PositionComponent<HorizontalPositionKeyword>>(
                maybeXPositions,
              )[i],
            ),
            clonePositionComponent<VerticalPositionKeyword>(
              smallListSlice<Vec<PositionComponent<VerticalPositionKeyword>>, PositionComponent<VerticalPositionKeyword>>(maybeYPositions)[
                i
              ],
            ),
          );
          const repeat = smallListSlice<Vec<BackgroundRepeat>, BackgroundRepeat>(maybeRepeats)[i];
          const size = cloneBackgroundSize(smallListSlice<Vec<BackgroundSize>, BackgroundSize>(maybeSizes)[i]);
          const attachment = smallListSlice<Vec<BackgroundAttachment>, BackgroundAttachment>(maybeAttachments)[i];
          const origin = smallListSlice<Vec<BackgroundOrigin>, BackgroundOrigin>(maybeOrigins)[i];
          const clip =
            clipPrefixes === VENDOR_PREFIX_NONE
              ? smallListSlice<Vec<BackgroundClip>, BackgroundClip>(maybeClips![0])[i]
              : backgroundClipDefault();
          smallListAppendAssumeCapacity(
            backgrounds,
            pinned(new Background(image, color2, position, repeat, size, attachment, origin, clip)),
          );
        }
        // The elements were cloned into `backgrounds` above, so the
        // originals Drop normally; no explicit clear needed.
        // PERF: profile the clones if hot.
        if (this.flushedProperties === 0) {
          const fallbacks = pinned(getFallbacks(backgrounds, context.targets));
          // Pop in reverse then re-reverse via a temp Vec to
          // preserve order while consuming the list. `fallbacks` is
          // a plain Vec, so a direct `for fb in fallbacks` would
          // also work.
          const tmp = pinned(roomy<Pinned<Records<Background>>>(fallbacks.length));
          while (fallbacks.length > 0) {
            const fb = fallbacks.pop();
            tmp.push(fb);
          }
          const tmpBackgrounds = tmp.all();
          for (let i = tmpBackgrounds.length - 1; i >= 0; i--) {
            const fallback = tmpBackgrounds[i];
            dest.push({ kind: PropertyTablePropertyKind.Background, value: fallback });
            this.flushedProperties |= BACKGROUND_PROPERTY_BACKGROUND;
          }
        }
        dest.push({ kind: PropertyTablePropertyKind.Background, value: backgrounds });
        this.flushedProperties |= BACKGROUND_PROPERTY_BACKGROUND;
        if (clipProperty !== null) {
          dest.push(clipProperty);
          this.flushedProperties |= BACKGROUND_PROPERTY_CLIP;
        }
        this.reset();
        return;
      }
    }
    const old10 = maybeColor;
    maybeColor = null;
    if (old10 !== null) {
      let color = old10;
      if ((this.flushedProperties & BACKGROUND_PROPERTY_COLOR) !== BACKGROUND_PROPERTY_COLOR) {
        const ref = new Ref<CssColor>(color);
        const fallbacks = pinned(cssColorGetFallbacks(ref, context.targets));
        color = ref.value;
        for (const fallback of fallbacks.all()) {
          dest.push({ kind: PropertyTablePropertyKind.BackgroundColor, value: fallback });
          this.flushedProperties |= BACKGROUND_PROPERTY_BACKGROUND_COLOR;
        }
      }
      dest.push({ kind: PropertyTablePropertyKind.BackgroundColor, value: color });
      this.flushedProperties |= BACKGROUND_PROPERTY_BACKGROUND_COLOR;
    }
    const images2 = maybeImages;
    maybeImages = null;
    if (images2 !== null) {
      if ((this.flushedProperties & BACKGROUND_PROPERTY_IMAGE) !== BACKGROUND_PROPERTY_IMAGE) {
        const fallbacks = pinned(getFallbacks_Image(images2, context.targets));
        // Pop in reverse then re-reverse via a temp Vec to preserve
        // order while consuming the list. `fallbacks` is a plain Vec,
        // so a direct `for fb in fallbacks` would also work.
        const tmp = pinned(roomy<Pinned<Vec<Image>>>(fallbacks.length));
        while (fallbacks.length > 0) {
          const fb = fallbacks.pop();
          tmp.push(fb);
        }
        const images = tmp.all();
        for (let i = images.length - 1; i >= 0; i--) {
          const fallback = images[i];
          dest.push({ kind: PropertyTablePropertyKind.BackgroundImage, value: fallback });
          this.flushedProperties |= BACKGROUND_PROPERTY_BACKGROUND_IMAGE;
        }
      }
      dest.push({ kind: PropertyTablePropertyKind.BackgroundImage, value: images2 });
      this.flushedProperties |= BACKGROUND_PROPERTY_BACKGROUND_IMAGE;
    }
    if (maybeXPositions !== null && maybeYPositions !== null && smallListLen(maybeXPositions) === smallListLen(maybeYPositions)) {
      const xs = maybeXPositions;
      maybeXPositions = null;
      const ys = maybeYPositions;
      maybeYPositions = null;
      const positions = pinned(smallListInitCapacity<BackgroundPosition>(smallListLen(xs)));
      const positionComponents = smallListSlice<
        Vec<PositionComponent<HorizontalPositionKeyword>>,
        PositionComponent<HorizontalPositionKeyword>
      >(xs);
      const positionComponents2 = smallListSlice<
        Vec<PositionComponent<VerticalPositionKeyword>>,
        PositionComponent<VerticalPositionKeyword>
      >(ys);
      const count = Math.min(positionComponents.length, positionComponents2.length);
      for (let i = 0; i < count; i++) {
        const positionComponent = positionComponents[i];
        const positionComponent2 = positionComponents2[i];
        smallListAppendAssumeCapacity(
          positions,
          new BackgroundPosition(
            clonePositionComponent<HorizontalPositionKeyword>(positionComponent),
            clonePositionComponent<VerticalPositionKeyword>(positionComponent2),
          ),
        );
      }
      dest.push({ kind: PropertyTablePropertyKind.BackgroundPosition, value: positions });
      this.flushedProperties |= BACKGROUND_PROPERTY_BACKGROUND_POSITION;
    } else {
      const old12 = maybeXPositions;
      maybeXPositions = null;
      if (old12 !== null) {
        dest.push({ kind: PropertyTablePropertyKind.BackgroundPositionX, value: old12 });
        this.flushedProperties |= BACKGROUND_PROPERTY_BACKGROUND_POSITION_X;
      }
      const y = maybeYPositions;
      maybeYPositions = null;
      if (y !== null) {
        dest.push({ kind: PropertyTablePropertyKind.BackgroundPositionY, value: y });
        this.flushedProperties |= BACKGROUND_PROPERTY_BACKGROUND_POSITION_Y;
      }
    }
    const rep = maybeRepeats;
    maybeRepeats = null;
    if (rep !== null) {
      dest.push({ kind: PropertyTablePropertyKind.BackgroundRepeat, value: rep });
      this.flushedProperties |= BACKGROUND_PROPERTY_BACKGROUND_REPEAT;
    }
    const rep2 = maybeSizes;
    maybeSizes = null;
    if (rep2 !== null) {
      dest.push({ kind: PropertyTablePropertyKind.BackgroundSize, value: rep2 });
      this.flushedProperties |= BACKGROUND_PROPERTY_BACKGROUND_SIZE;
    }
    const rep3 = maybeAttachments;
    maybeAttachments = null;
    if (rep3 !== null) {
      dest.push({ kind: PropertyTablePropertyKind.BackgroundAttachment, value: rep3 });
      this.flushedProperties |= BACKGROUND_PROPERTY_BACKGROUND_ATTACHMENT;
    }
    const rep4 = maybeOrigins;
    maybeOrigins = null;
    if (rep4 !== null) {
      dest.push({ kind: PropertyTablePropertyKind.BackgroundOrigin, value: rep4 });
      this.flushedProperties |= BACKGROUND_PROPERTY_BACKGROUND_ORIGIN;
    }
    const old16 = maybeClips;
    maybeClips = null;
    if (old16 !== null) {
      const [clips, vp] = old16;
      const prefixes = smallListAny(clips, clip => clip === BackgroundClip.Text)
        ? context.targets.prefixes(vp, Feature.BackgroundClip)
        : vp;
      dest.push({
        kind: PropertyTablePropertyKind.BackgroundClip,
        value: [pinned(smallListDeepClone(clips, backgroundClipDeepClone)), prefixes],
      });
      this.flushedProperties |= BACKGROUND_PROPERTY_CLIP;
    }
    this.reset();
  }

  reset(this: Pinned<BackgroundHandler>): void {
    // Drop on assignment frees each field's old value.
    this.color = null;
    this.images = null;
    this.xPositions = null;
    this.yPositions = null;
    this.repeats = null;
    this.sizes = null;
    this.attachments = null;
    this.origins = null;
    this.clips = null;
  }

  finalize(this: Pinned<BackgroundHandler>, dest: Pinned<Vec<PropertyTableProperty>>, context: Pinned<PropertyHandlerContext>): void {
    "use inline";
    this.flush(dest, context);
    this.flushedProperties = 0;
  }
}

function isBackgroundProperty(propertyId: PropertyId): boolean {
  switch (propertyId.kind) {
    case PropertyIdKind.BackgroundColor:
    case PropertyIdKind.BackgroundImage:
    case PropertyIdKind.BackgroundPosition:
    case PropertyIdKind.BackgroundPositionX:
    case PropertyIdKind.BackgroundPositionY:
    case PropertyIdKind.BackgroundRepeat:
    case PropertyIdKind.BackgroundSize:
    case PropertyIdKind.BackgroundAttachment:
    case PropertyIdKind.BackgroundOrigin:
    case PropertyIdKind.BackgroundClip:
    case PropertyIdKind.Background:
      return true;
    default:
      return false;
  }
}

export function backgroundPositionParseParse(input: Pinned<Parser>): BackgroundPosition {
  return backgroundPositionParse(input);
}

export function backgroundRepeatParseParse(input: Pinned<Parser>): BackgroundRepeat {
  return backgroundRepeatParse(input);
}
