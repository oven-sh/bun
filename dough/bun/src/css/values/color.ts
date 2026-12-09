"use on demand";
"use among threads";
import { bytesOf32, fourBytes } from "../../../rust/buf.ts";
import { type Bytes, isTextInAnyCase } from "../../../rust/bytes.ts";
import { Ref, caught, holdsFor, unreachable } from "../../../rust/core.ts";
import {
  Formatter,
  isolateLowestOneU8,
  numberAbs,
  numberClamp,
  numberIsFinite,
  numberMax,
  numberMin,
  numberPowf,
  numberPowi,
  numberRemEuclid,
  numberRound,
  u8OfFloat,
} from "../../../rust/formatting.ts";
import { type Aim, ToPlace, aim, aimed, boxed } from "../../../rust/pointers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { bitsOf32, ch, floatOf32, int, letters, rawEquals } from "dough";
import { eqlCaseInsensitiveAsciiCheckLength } from "../../bun-core/index.ts";
import { smallListAppend, smallListDefault } from "../../collections/index.ts";
import { OfF322, OfF323 } from "../../common/manuals.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { Feature, featureIsCompatible, featureIsPartiallyCompatible } from "../compat.ts";
import {
  type AngleOrNumber,
  AngleOrNumberKind,
  CssTokenKind,
  EnumPropertyParse,
  type Parser,
  type SourceLocation,
  hslToRgb,
  parseHashColor,
  parseNamedColor,
  parserOptsClipColors,
  toCss2,
} from "../css-parser.ts";
import { ParserErrorTag, ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import type { Printer } from "../printer.ts";
import { PropertyIdKind } from "../properties/property-table.ts";
import { Declaration, type SupportsCondition, SupportsConditionKind } from "../rules/supports.ts";
import type { Browsers, Targets } from "../targets.ts";
import { type Angle, AngleKind, OfAngle2, OfAngle3, OfAngle4, angleParse, angleToDegrees } from "./angle.ts";
import { type Calc, CalcKind, calcParseWith, calcParseWith_Percentage } from "./calc.ts";
import { cssNumberFnsParse, cssNumberFnsToCss } from "./number.ts";
import { type Percentage, percentageParse, percentageToCss } from "./percentage.ts";
import type { Wyhash } from "../../wyhash/index.ts";

/**
 * A CSS [system color](https://drafts.csswg.org/css-color/#css-system-colors) keyword.
 * *NOTE* these are intentionally in flat case
 */
const enum SystemColor {
  /** Background of accented user interface controls. */
  Accentcolor,
  /** Text of accented user interface controls. */
  Accentcolortext,
  /** Text in active links. For light backgrounds, traditionally red. */
  Activetext,
  /** The base border color for push buttons. */
  Buttonborder,
  /** The face background color for push buttons. */
  Buttonface,
  /** Text on push buttons. */
  Buttontext,
  /** Background of application content or documents. */
  Canvas,
  /** Text in application content or documents. */
  Canvastext,
  /** Background of input fields. */
  Field,
  /** Text in input fields. */
  Fieldtext,
  /** Disabled text. (Often, but not necessarily, gray.) */
  Graytext,
  /** Background of selected text, for example from ::selection. */
  Highlight,
  /** Text of selected text. */
  Highlighttext,
  /** Text in non-active, non-visited links. For light backgrounds, traditionally blue. */
  Linktext,
  /** Background of text that has been specially marked (such as by the HTML mark element). */
  Mark,
  /** Text that has been specially marked (such as by the HTML mark element). */
  Marktext,
  /** Background of selected items, for example a selected checkbox. */
  Selecteditem,
  /** Text of selected items. */
  Selecteditemtext,
  /** Text in visited links. For light backgrounds, traditionally purple. */
  Visitedtext,
  /** Active window border. Same as ButtonBorder. */
  Activeborder,
  /** Active window caption. Same as Canvas. */
  Activecaption,
  /** Background color of multiple document interface. Same as Canvas. */
  Appworkspace,
  /** Desktop background. Same as Canvas. */
  Background,
  /** The color of the border facing the light source for 3-D elements that appear 3-D due to one layer of surrounding border. Same as ButtonFace. */
  Buttonhighlight,
  /** The color of the border away from the light source for 3-D elements that appear 3-D due to one layer of surrounding border. Same as ButtonFace. */
  Buttonshadow,
  /** Text in caption, size box, and scrollbar arrow box. Same as CanvasText. */
  Captiontext,
  /** Inactive window border. Same as ButtonBorder. */
  Inactiveborder,
  /** Inactive window caption. Same as Canvas. */
  Inactivecaption,
  /** Color of text in an inactive caption. Same as GrayText. */
  Inactivecaptiontext,
  /** Background color for tooltip controls. Same as Canvas. */
  Infobackground,
  /** Text color for tooltip controls. Same as CanvasText. */
  Infotext,
  /** Menu background. Same as Canvas. */
  Menu,
  /** Text in menus. Same as CanvasText. */
  Menutext,
  /** Scroll bar gray area. Same as Canvas. */
  Scrollbar,
  /** The color of the darker (generally outer) of the two borders away from the light source for 3-D elements that appear 3-D due to two concentric layers of surrounding border. Same as ButtonBorder. */
  Threeddarkshadow,
  /** The face background color for 3-D elements that appear 3-D due to two concentric layers of surrounding border. Same as ButtonFace. */
  Threedface,
  /** The color of the lighter (generally outer) of the two borders facing the light source for 3-D elements that appear 3-D due to two concentric layers of surrounding border. Same as ButtonBorder. */
  Threedhighlight,
  /** The color of the darker (generally inner) of the two borders facing the light source for 3-D elements that appear 3-D due to two concentric layers of surrounding border. Same as ButtonBorder. */
  Threedlightshadow,
  /** The color of the lighter (generally inner) of the two borders away from the light source for 3-D elements that appear 3-D due to two concentric layers of surrounding border. Same as ButtonBorder. */
  Threedshadow,
  /** Window background. Same as Canvas. */
  Window,
  /** Window frame. Same as ButtonBorder. */
  Windowframe,
  /** Text in windows. Same as CanvasText. */
  Windowtext,
}

/**
 * A [color space](https://www.w3.org/TR/css-color-4/#interpolation-space) keyword
 * used in interpolation functions such as `color-mix()`.
 */
const enum ColorSpaceName {
  Srgb,
  SrgbLinear,
  Lab,
  Oklab,
  Xyz,
  XyzD50,
  XyzD65,
  Hsl,
  Hwb,
  Lch,
  Oklch,
}

/**
 * A hue [interpolation method](https://www.w3.org/TR/css-color-4/#typedef-hue-interpolation-method)
 * used in interpolation functions such as `color-mix()`.
 */
const enum HueInterpolationMethod {
  /** Angles are adjusted so that θ₂ - θ₁ ∈ [-180, 180]. */
  Shorter,
  /** Angles are adjusted so that θ₂ - θ₁ ∈ {0, [180, 360)}. */
  Longer,
  /** Angles are adjusted so that θ₂ - θ₁ ∈ [0, 360). */
  Increasing,
  /** Angles are adjusted so that θ₂ - θ₁ ∈ (-360, 0]. */
  Decreasing,
}

function a98ComponentsMut(self: Gc<Ref<A98>>): [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>] {
  "use inline";
  return [
    new ToPlace<f32>(
      () => self.value.r,
      x => {
        self.value = self.value.withR(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.g,
      x => {
        self.value = self.value.withG(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.b,
      x => {
        self.value = self.value.withB(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.alpha,
      x => {
        self.value = self.value.withAlpha(x);
      },
    ),
  ];
}

export function cloneCssColor(cssColor: CssColor): CssColor {
  switch (cssColor.kind) {
    case CssColorKind.CurrentColor:
      return { kind: CssColorKind.CurrentColor };
    case CssColorKind.Rgba:
      return { kind: CssColorKind.Rgba, value: cssColor.value };
    case CssColorKind.Lab:
      return { kind: CssColorKind.Lab, value: boxed<LABColor>(cssColor.value.value) };
    case CssColorKind.Predefined:
      return { kind: CssColorKind.Predefined, value: boxed<PredefinedColor>(cssColor.value.value) };
    case CssColorKind.Float:
      return { kind: CssColorKind.Float, value: boxed<FloatColor>(cssColor.value.value) };
    case CssColorKind.LightDark:
      return {
        kind: CssColorKind.LightDark,
        light: boxed<CssColor>(cloneCssColor(cssColor.light.value)),
        dark: boxed<CssColor>(cloneCssColor(cssColor.dark.value)),
      };
    case CssColorKind.System:
      return { kind: CssColorKind.System, value: cssColor.value };
  }
}

export function cssColorClone(self: CssColor): CssColor {
  return cloneCssColor(self);
}

export function cssColorEq(self: CssColor, other: CssColor): boolean {
  return equalsCssColor(self, other);
}

export function equalsCssColor(cssColor: CssColor, cssColor2: CssColor): boolean {
  switch (cssColor.kind) {
    case CssColorKind.CurrentColor:
      return cssColor2.kind === CssColorKind.CurrentColor;
    case CssColorKind.Rgba:
      return cssColor2.kind === CssColorKind.Rgba && cssColor.value.equals(cssColor2.value);
    case CssColorKind.Lab:
      return cssColor2.kind === CssColorKind.Lab && equalsLABColor(cssColor.value.value, cssColor2.value.value);
    case CssColorKind.Predefined:
      return cssColor2.kind === CssColorKind.Predefined && equalsPredefinedColor(cssColor.value.value, cssColor2.value.value);
    case CssColorKind.Float:
      return cssColor2.kind === CssColorKind.Float && equalsFloatColor(cssColor.value.value, cssColor2.value.value);
    case CssColorKind.LightDark:
      return (
        cssColor2.kind === CssColorKind.LightDark &&
        equalsCssColor(cssColor.light.value, cssColor2.light.value) &&
        equalsCssColor(cssColor.dark.value, cssColor2.dark.value)
      );
    case CssColorKind.System:
      return cssColor2.kind === CssColorKind.System && cssColor.value === cssColor2.value;
  }
}

function equalsFloatColor(floatColor: FloatColor, floatColor2: FloatColor): boolean {
  switch (floatColor.kind) {
    case FloatColorKind.Rgb:
      return floatColor2.kind === FloatColorKind.Rgb && floatColor.value.eq(floatColor2.value);
    case FloatColorKind.Hsl:
      return floatColor2.kind === FloatColorKind.Hsl && floatColor.value.eq(floatColor2.value);
    case FloatColorKind.Hwb:
      return floatColor2.kind === FloatColorKind.Hwb && floatColor.value.eq(floatColor2.value);
  }
}

function equalsLABColor(x: LABColor, y: LABColor): boolean {
  switch (x.kind) {
    case LABColorKind.Lab:
      return y.kind === LABColorKind.Lab && x.value.eq(y.value);
    case LABColorKind.Lch:
      return y.kind === LABColorKind.Lch && x.value.eq(y.value);
    case LABColorKind.Oklab:
      return y.kind === LABColorKind.Oklab && x.value.eq(y.value);
    case LABColorKind.Oklch:
      return y.kind === LABColorKind.Oklch && x.value.eq(y.value);
  }
}

function equalsPredefinedColor(predefinedColor: PredefinedColor, predefinedColor2: PredefinedColor): boolean {
  switch (predefinedColor.kind) {
    case PredefinedColorKind.Srgb:
      return predefinedColor2.kind === PredefinedColorKind.Srgb && predefinedColor.value.eq(predefinedColor2.value);
    case PredefinedColorKind.SrgbLinear:
      return predefinedColor2.kind === PredefinedColorKind.SrgbLinear && predefinedColor.value.eq(predefinedColor2.value);
    case PredefinedColorKind.DisplayP3:
      return predefinedColor2.kind === PredefinedColorKind.DisplayP3 && predefinedColor.value.eq(predefinedColor2.value);
    case PredefinedColorKind.A98:
      return predefinedColor2.kind === PredefinedColorKind.A98 && predefinedColor.value.eq(predefinedColor2.value);
    case PredefinedColorKind.Prophoto:
      return predefinedColor2.kind === PredefinedColorKind.Prophoto && predefinedColor.value.eq(predefinedColor2.value);
    case PredefinedColorKind.Rec2020:
      return predefinedColor2.kind === PredefinedColorKind.Rec2020 && predefinedColor.value.eq(predefinedColor2.value);
    case PredefinedColorKind.XyzD50:
      return predefinedColor2.kind === PredefinedColorKind.XyzD50 && predefinedColor.value.eq(predefinedColor2.value);
    case PredefinedColorKind.XyzD65:
      return predefinedColor2.kind === PredefinedColorKind.XyzD65 && predefinedColor.value.eq(predefinedColor2.value);
  }
}

function hslComponentsMut(self: Gc<Ref<HSL>>): [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>] {
  "use inline";
  return [
    new ToPlace<f32>(
      () => self.value.h,
      x => {
        self.value = self.value.withH(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.s,
      x => {
        self.value = self.value.withS(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.l,
      x => {
        self.value = self.value.withL(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.alpha,
      x => {
        self.value = self.value.withAlpha(x);
      },
    ),
  ];
}

function hwbComponentsMut(self: Gc<Ref<HWB>>): [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>] {
  "use inline";
  return [
    new ToPlace<f32>(
      () => self.value.h,
      x => {
        self.value = self.value.withH(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.w,
      x => {
        self.value = self.value.withW(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.b,
      x => {
        self.value = self.value.withB(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.alpha,
      x => {
        self.value = self.value.withAlpha(x);
      },
    ),
  ];
}

function labComponentsMut(self: Gc<Ref<LAB>>): [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>] {
  "use inline";
  return [
    new ToPlace<f32>(
      () => self.value.l,
      x => {
        self.value = self.value.withL(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.a,
      x => {
        self.value = self.value.withA(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.b,
      x => {
        self.value = self.value.withB(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.alpha,
      x => {
        self.value = self.value.withAlpha(x);
      },
    ),
  ];
}

function lchComponentsMut(self: Gc<Ref<LCH>>): [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>] {
  "use inline";
  return [
    new ToPlace<f32>(
      () => self.value.l,
      x => {
        self.value = self.value.withL(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.c,
      x => {
        self.value = self.value.withC(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.h,
      x => {
        self.value = self.value.withH(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.alpha,
      x => {
        self.value = self.value.withAlpha(x);
      },
    ),
  ];
}

function oklabComponentsMut(self: Gc<Ref<OKLAB>>): [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>] {
  "use inline";
  return [
    new ToPlace<f32>(
      () => self.value.l,
      x => {
        self.value = self.value.withL(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.a,
      x => {
        self.value = self.value.withA(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.b,
      x => {
        self.value = self.value.withB(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.alpha,
      x => {
        self.value = self.value.withAlpha(x);
      },
    ),
  ];
}

function oklchComponentsMut(self: Gc<Ref<OKLCH>>): [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>] {
  "use inline";
  return [
    new ToPlace<f32>(
      () => self.value.l,
      x => {
        self.value = self.value.withL(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.c,
      x => {
        self.value = self.value.withC(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.h,
      x => {
        self.value = self.value.withH(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.alpha,
      x => {
        self.value = self.value.withAlpha(x);
      },
    ),
  ];
}

function p3ComponentsMut(self: Gc<Ref<P3>>): [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>] {
  "use inline";
  return [
    new ToPlace<f32>(
      () => self.value.r,
      x => {
        self.value = self.value.withR(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.g,
      x => {
        self.value = self.value.withG(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.b,
      x => {
        self.value = self.value.withB(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.alpha,
      x => {
        self.value = self.value.withAlpha(x);
      },
    ),
  ];
}

function proPhotoComponentsMut(self: Gc<Ref<ProPhoto>>): [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>] {
  "use inline";
  return [
    new ToPlace<f32>(
      () => self.value.r,
      x => {
        self.value = self.value.withR(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.g,
      x => {
        self.value = self.value.withG(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.b,
      x => {
        self.value = self.value.withB(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.alpha,
      x => {
        self.value = self.value.withAlpha(x);
      },
    ),
  ];
}

function rec2020ComponentsMut(self: Gc<Ref<Rec2020>>): [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>] {
  "use inline";
  return [
    new ToPlace<f32>(
      () => self.value.r,
      x => {
        self.value = self.value.withR(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.g,
      x => {
        self.value = self.value.withG(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.b,
      x => {
        self.value = self.value.withB(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.alpha,
      x => {
        self.value = self.value.withAlpha(x);
      },
    ),
  ];
}

function srgbComponentsMut(self: Gc<Ref<SRGB>>): [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>] {
  "use inline";
  return [
    new ToPlace<f32>(
      () => self.value.r,
      x => {
        self.value = self.value.withR(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.g,
      x => {
        self.value = self.value.withG(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.b,
      x => {
        self.value = self.value.withB(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.alpha,
      x => {
        self.value = self.value.withAlpha(x);
      },
    ),
  ];
}

function srgbLinearComponentsMut(self: Gc<Ref<SRGBLinear>>): [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>] {
  "use inline";
  return [
    new ToPlace<f32>(
      () => self.value.r,
      x => {
        self.value = self.value.withR(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.g,
      x => {
        self.value = self.value.withG(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.b,
      x => {
        self.value = self.value.withB(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.alpha,
      x => {
        self.value = self.value.withAlpha(x);
      },
    ),
  ];
}

function xyZd50ComponentsMut(self: Gc<Ref<XYZd50>>): [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>] {
  "use inline";
  return [
    new ToPlace<f32>(
      () => self.value.x,
      x => {
        self.value = self.value.withX(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.y,
      x => {
        self.value = self.value.withY(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.z,
      x => {
        self.value = self.value.withZ(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.alpha,
      x => {
        self.value = self.value.withAlpha(x);
      },
    ),
  ];
}

function xyZd65ComponentsMut(self: Gc<Ref<XYZd65>>): [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>] {
  "use inline";
  return [
    new ToPlace<f32>(
      () => self.value.x,
      x => {
        self.value = self.value.withX(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.y,
      x => {
        self.value = self.value.withY(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.z,
      x => {
        self.value = self.value.withZ(x);
      },
    ),
    new ToPlace<f32>(
      () => self.value.alpha,
      x => {
        self.value = self.value.withAlpha(x);
      },
    ),
  ];
}

/** A channel type for a color space. */
type ChannelType = u8;

/**
 * A color type that is used as a fallback when compiling colors for
 * older browsers.
 */
export type ColorFallbackKind = u8;

/** A color with red, green, blue, and alpha components, in a byte each. */
export class RGBA implements Value {
  constructor(
    readonly red: u8,
    readonly green: u8,
    readonly blue: u8,
    readonly alpha: u8,
  ) {}

  equals(y: RGBA): boolean {
    return this.red === y.red && this.green === y.green && this.blue === y.blue && this.alpha === y.alpha;
  }

  static new(red: u8, green: u8, blue: u8, alpha: f32): RGBA {
    return new RGBA(red, green, blue, clampUnitF32(alpha));
  }

  static transparent(): RGBA {
    return new RGBA(/* red */ 0, /* green */ 0, /* blue */ 0, /* alpha */ 0);
  }

  redF32(): f32 {
    "use inline";
    return Math.fround(+Math.fround(this.red) / +Math.fround(255));
  }

  greenF32(): f32 {
    "use inline";
    return Math.fround(+Math.fround(this.green) / +Math.fround(255));
  }

  blueF32(): f32 {
    "use inline";
    return Math.fround(+Math.fround(this.blue) / +Math.fround(255));
  }

  alphaF32(): f32 {
    "use inline";
    return Math.fround(+Math.fround(this.alpha) / +Math.fround(255));
  }

  static fromFloats(red: f32, green: f32, blue: f32, alpha: f32): RGBA {
    return new RGBA(clampUnitF32(red), clampUnitF32(green), clampUnitF32(blue), clampUnitF32(alpha));
  }

  intoSrgb(): SRGB {
    return new SRGB(this.redF32(), this.greenF32(), this.blueF32(), this.alphaF32());
  }

  /** Convert any `CssColor` into `RGBA` by routing through `SRGB`. */
  static tryFromCssColor(color: CssColor): RGBA | null {
    "use inline";
    const fromCssColor = tryFromCssColor<SRGB, typeof OfSRGB>(color, OfSRGB);
    if (fromCssColor === null) return null;
    return fromCssColor.intoRgba();
  }

  static fromSRGB(rgb: SRGB): RGBA {
    "use inline";
    return rgb.intoRgba();
  }

  static fromHSL(c: HSL): RGBA {
    "use inline";
    return SRGB.fromHSL(c).intoRgba();
  }

  static fromHWB(c: HWB): RGBA {
    "use inline";
    return SRGB.fromHWB(c).intoRgba();
  }
}

export function internalBitFlagsDefault(): u8 {
  return 0;
}

/**
 * Convert a unit-interval f32 (nominally 0.0..=1.0) to a u8 in 0..=255.
 *
 * Whilst scaling by 256 and flooring would provide an equal distribution of
 * integers to percentage inputs, this is not what Gecko does so we instead
 * multiply by 255 and round (adding 0.5 and flooring is equivalent to rounding).
 *
 * Chrome does something similar for the alpha value, but not the rgb values.
 *
 * See <https://bugzilla.mozilla.org/show_bug.cgi?id=1340484>
 *
 * Clamping to 256 and rounding after would let 1.0 map to 256, and
 * `256.0_f32 as u8` saturates (historically UB):
 * <https://github.com/rust-lang/rust/issues/10184>
 *
 * NaN → 0 (clamp passes NaN through; `NaN as u8` saturates to 0).
 *
 * NOTE: this *rounds*. Do **not** use for thumbhash, whose spec truncates.
 */
export function clampUnitF32(val: f32): u8 {
  "use inline";
  return u8OfFloat(
    +Math.fround(numberClamp(+Math.fround(numberRound(+Math.fround(+val * +Math.fround(255)))), +Math.fround(0), +Math.fround(255))),
  );
}

/** A color in a LAB color space (`lab()`/`lch()`/`oklab()`/`oklch()`). */
export const enum LABColorKind {
  Lab,
  Lch,
  Oklab,
  Oklch,
}
export type LABColor =
  | { readonly kind: LABColorKind.Lab; readonly value: LAB }
  | { readonly kind: LABColorKind.Lch; readonly value: LCH }
  | { readonly kind: LABColorKind.Oklab; readonly value: OKLAB }
  | { readonly kind: LABColorKind.Oklch; readonly value: OKLCH };

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords44GetAsciiCaseInsensitive(key: Bytes): SystemColor | null {
  switch (key.length) {
    case 4:
      if (isTextInAnyCase(key, "mark")) return SystemColor.Mark;
      if (isTextInAnyCase(key, "menu")) return SystemColor.Menu;
      break;
    case 5:
      if (isTextInAnyCase(key, "field")) return SystemColor.Field;
      break;
    case 6:
      if (isTextInAnyCase(key, "canvas")) return SystemColor.Canvas;
      if (isTextInAnyCase(key, "window")) return SystemColor.Window;
      break;
    case 8:
      if (isTextInAnyCase(key, "graytext")) return SystemColor.Graytext;
      if (isTextInAnyCase(key, "linktext")) return SystemColor.Linktext;
      if (isTextInAnyCase(key, "marktext")) return SystemColor.Marktext;
      if (isTextInAnyCase(key, "infotext")) return SystemColor.Infotext;
      if (isTextInAnyCase(key, "menutext")) return SystemColor.Menutext;
      break;
    case 9:
      if (isTextInAnyCase(key, "fieldtext")) return SystemColor.Fieldtext;
      if (isTextInAnyCase(key, "highlight")) return SystemColor.Highlight;
      if (isTextInAnyCase(key, "scrollbar")) return SystemColor.Scrollbar;
      break;
    case 10:
      if (isTextInAnyCase(key, "activetext")) return SystemColor.Activetext;
      if (isTextInAnyCase(key, "buttonface")) return SystemColor.Buttonface;
      if (isTextInAnyCase(key, "buttontext")) return SystemColor.Buttontext;
      if (isTextInAnyCase(key, "canvastext")) return SystemColor.Canvastext;
      if (isTextInAnyCase(key, "background")) return SystemColor.Background;
      if (isTextInAnyCase(key, "threedface")) return SystemColor.Threedface;
      if (isTextInAnyCase(key, "windowtext")) return SystemColor.Windowtext;
      break;
    case 11:
      if (isTextInAnyCase(key, "accentcolor")) return SystemColor.Accentcolor;
      if (isTextInAnyCase(key, "visitedtext")) return SystemColor.Visitedtext;
      if (isTextInAnyCase(key, "captiontext")) return SystemColor.Captiontext;
      if (isTextInAnyCase(key, "windowframe")) return SystemColor.Windowframe;
      break;
    case 12:
      if (isTextInAnyCase(key, "buttonborder")) return SystemColor.Buttonborder;
      if (isTextInAnyCase(key, "selecteditem")) return SystemColor.Selecteditem;
      if (isTextInAnyCase(key, "activeborder")) return SystemColor.Activeborder;
      if (isTextInAnyCase(key, "appworkspace")) return SystemColor.Appworkspace;
      if (isTextInAnyCase(key, "buttonshadow")) return SystemColor.Buttonshadow;
      if (isTextInAnyCase(key, "threedshadow")) return SystemColor.Threedshadow;
      break;
    case 13:
      if (isTextInAnyCase(key, "highlighttext")) return SystemColor.Highlighttext;
      if (isTextInAnyCase(key, "activecaption")) return SystemColor.Activecaption;
      break;
    case 14:
      if (isTextInAnyCase(key, "inactiveborder")) return SystemColor.Inactiveborder;
      if (isTextInAnyCase(key, "infobackground")) return SystemColor.Infobackground;
      break;
    case 15:
      if (isTextInAnyCase(key, "accentcolortext")) return SystemColor.Accentcolortext;
      if (isTextInAnyCase(key, "buttonhighlight")) return SystemColor.Buttonhighlight;
      if (isTextInAnyCase(key, "inactivecaption")) return SystemColor.Inactivecaption;
      if (isTextInAnyCase(key, "threedhighlight")) return SystemColor.Threedhighlight;
      break;
    case 16:
      if (isTextInAnyCase(key, "selecteditemtext")) return SystemColor.Selecteditemtext;
      if (isTextInAnyCase(key, "threeddarkshadow")) return SystemColor.Threeddarkshadow;
      break;
    case 17:
      if (isTextInAnyCase(key, "threedlightshadow")) return SystemColor.Threedlightshadow;
      break;
    case 19:
      if (isTextInAnyCase(key, "inactivecaptiontext")) return SystemColor.Inactivecaptiontext;
      break;
  }
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords45GetAsciiCaseInsensitive(key: Bytes): ColorSpaceName | null {
  switch (key.length) {
    case 3:
      if (isTextInAnyCase(key, "lab")) return ColorSpaceName.Lab;
      if (isTextInAnyCase(key, "xyz")) return ColorSpaceName.Xyz;
      if (isTextInAnyCase(key, "hsl")) return ColorSpaceName.Hsl;
      if (isTextInAnyCase(key, "hwb")) return ColorSpaceName.Hwb;
      if (isTextInAnyCase(key, "lch")) return ColorSpaceName.Lch;
      break;
    case 4:
      if (isTextInAnyCase(key, "srgb")) return ColorSpaceName.Srgb;
      break;
    case 5:
      if (isTextInAnyCase(key, "oklab")) return ColorSpaceName.Oklab;
      if (isTextInAnyCase(key, "oklch")) return ColorSpaceName.Oklch;
      break;
    case 7:
      if (isTextInAnyCase(key, "xyz-d50")) return ColorSpaceName.XyzD50;
      if (isTextInAnyCase(key, "xyz-d65")) return ColorSpaceName.XyzD65;
      break;
    case 11:
      if (isTextInAnyCase(key, "srgb-linear")) return ColorSpaceName.SrgbLinear;
      break;
  }
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords46GetAsciiCaseInsensitive(key: Bytes): HueInterpolationMethod | null {
  switch (key.length) {
    case 6:
      if (isTextInAnyCase(key, "longer")) return HueInterpolationMethod.Longer;
      break;
    case 7:
      if (isTextInAnyCase(key, "shorter")) return HueInterpolationMethod.Shorter;
      break;
    case 10:
      if (isTextInAnyCase(key, "increasing")) return HueInterpolationMethod.Increasing;
      if (isTextInAnyCase(key, "decreasing")) return HueInterpolationMethod.Decreasing;
      break;
  }
  return null;
}

/** A color in a predefined color space, e.g. `display-p3`. */
export const enum PredefinedColorKind {
  Srgb,
  SrgbLinear,
  DisplayP3,
  A98,
  Prophoto,
  Rec2020,
  XyzD50,
  XyzD65,
}
export type PredefinedColor =
  | { readonly kind: PredefinedColorKind.Srgb; readonly value: SRGB }
  | { readonly kind: PredefinedColorKind.SrgbLinear; readonly value: SRGBLinear }
  | { readonly kind: PredefinedColorKind.DisplayP3; readonly value: P3 }
  | { readonly kind: PredefinedColorKind.A98; readonly value: A98 }
  | { readonly kind: PredefinedColorKind.Prophoto; readonly value: ProPhoto }
  | { readonly kind: PredefinedColorKind.Rec2020; readonly value: Rec2020 }
  | { readonly kind: PredefinedColorKind.XyzD50; readonly value: XYZd50 }
  | { readonly kind: PredefinedColorKind.XyzD65; readonly value: XYZd65 };

/** Floating-point RGB/HSL/HWB used when a color carries `none` components. */
const enum FloatColorKind {
  Rgb,
  Hsl,
  Hwb,
}
type FloatColor =
  | { readonly kind: FloatColorKind.Rgb; readonly value: SRGB }
  | { readonly kind: FloatColorKind.Hsl; readonly value: HSL }
  | { readonly kind: FloatColorKind.Hwb; readonly value: HWB };

/** `switch (e) { inline else => |v| v.into(T) }` */
function floatColorConvertTo<T_, TClass extends { fromSRGB(c: SRGB): T_; fromHSL(c: HSL): T_; fromHWB(c: HWB): T_ }>(
  self: FloatColor,
  classOfT: TClass,
): T_ {
  switch (self.kind) {
    case FloatColorKind.Rgb:
      return classOfT.fromSRGB(self.value);
    case FloatColorKind.Hsl:
      return classOfT.fromHSL(self.value);
    case FloatColorKind.Hwb:
      return classOfT.fromHWB(self.value);
  }
}

/** `switch (e) { inline else => |v| v.into(T) }` */
function floatColorConvertTo_HSL(self: FloatColor): HSL {
  "use inline";
  switch (self.kind) {
    case FloatColorKind.Rgb:
      return HSL.fromSRGB(self.value);
    case FloatColorKind.Hsl:
      return self.value;
    case FloatColorKind.Hwb:
      return HSL.fromHWB(self.value);
  }
}

/** `switch (e) { inline else => |v| v.into(T) }` */
function floatColorConvertTo_HWB(self: FloatColor): HWB {
  "use inline";
  switch (self.kind) {
    case FloatColorKind.Rgb:
      return HWB.fromSRGB(self.value);
    case FloatColorKind.Hsl:
      return HWB.fromHSL(self.value);
    case FloatColorKind.Hwb:
      return self.value;
  }
}

/** `switch (e) { inline else => |v| v.into(T) }` */
function floatColorConvertTo_LCH(self: FloatColor): LCH {
  "use inline";
  switch (self.kind) {
    case FloatColorKind.Rgb:
      return LCH.fromSRGB(self.value);
    case FloatColorKind.Hsl:
      return LCH.fromHSL(self.value);
    case FloatColorKind.Hwb:
      return LCH.fromHWB(self.value);
  }
}

/** `switch (e) { inline else => |v| v.into(T) }` */
function floatColorConvertTo_SRGB(self: FloatColor): SRGB {
  "use inline";
  switch (self.kind) {
    case FloatColorKind.Rgb:
      return self.value;
    case FloatColorKind.Hsl:
      return SRGB.fromHSL(self.value);
    case FloatColorKind.Hwb:
      return SRGB.fromHWB(self.value);
  }
}

/** `switch (e) { inline else => |v| v.into(T) }` */
function labColorConvertTo<
  T_,
  TClass extends { fromLAB(c: LAB): T_; fromLCH(c: LCH): T_; fromOKLAB(c: OKLAB): T_; fromOKLCH(c: OKLCH): T_ },
>(self: LABColor, classOfT: TClass): T_ {
  switch (self.kind) {
    case LABColorKind.Lab:
      return classOfT.fromLAB(self.value);
    case LABColorKind.Lch:
      return classOfT.fromLCH(self.value);
    case LABColorKind.Oklab:
      return classOfT.fromOKLAB(self.value);
    case LABColorKind.Oklch:
      return classOfT.fromOKLCH(self.value);
  }
}

/** `switch (e) { inline else => |v| v.into(T) }` */
function labColorConvertTo_LAB(self: LABColor): LAB {
  switch (self.kind) {
    case LABColorKind.Lab:
      return self.value;
    case LABColorKind.Lch:
      return LAB.fromLCH(self.value);
    case LABColorKind.Oklab:
      return LAB.fromOKLAB(self.value);
    case LABColorKind.Oklch:
      return LAB.fromOKLCH(self.value);
  }
}

/** `switch (e) { inline else => |v| v.into(T) }` */
function labColorConvertTo_LCH(self: LABColor): LCH {
  switch (self.kind) {
    case LABColorKind.Lab:
      return LCH.fromLAB(self.value);
    case LABColorKind.Lch:
      return self.value;
    case LABColorKind.Oklab:
      return LCH.fromOKLAB(self.value);
    case LABColorKind.Oklch:
      return LCH.fromOKLCH(self.value);
  }
}

/** `switch (e) { inline else => |v| v.into(T) }` */
function labColorConvertTo_OKLAB(self: LABColor): OKLAB {
  switch (self.kind) {
    case LABColorKind.Lab:
      return OKLAB.fromLAB(self.value);
    case LABColorKind.Lch:
      return OKLAB.fromLCH(self.value);
    case LABColorKind.Oklab:
      return self.value;
    case LABColorKind.Oklch:
      return OKLAB.fromOKLCH(self.value);
  }
}

/** `switch (e) { inline else => |v| v.into(T) }` */
function labColorConvertTo_OKLCH(self: LABColor): OKLCH {
  switch (self.kind) {
    case LABColorKind.Lab:
      return OKLCH.fromLAB(self.value);
    case LABColorKind.Lch:
      return OKLCH.fromLCH(self.value);
    case LABColorKind.Oklab:
      return OKLCH.fromOKLAB(self.value);
    case LABColorKind.Oklch:
      return self.value;
  }
}

/** `switch (e) { inline else => |v| v.into(T) }` */
function predefinedColorConvertTo_A98(self: PredefinedColor): A98 {
  switch (self.kind) {
    case PredefinedColorKind.Srgb:
      return A98.fromSRGB(self.value);
    case PredefinedColorKind.SrgbLinear:
      return A98.fromSRGBLinear(self.value);
    case PredefinedColorKind.DisplayP3:
      return A98.fromP3(self.value);
    case PredefinedColorKind.A98:
      return self.value;
    case PredefinedColorKind.Prophoto:
      return A98.fromProPhoto(self.value);
    case PredefinedColorKind.Rec2020:
      return A98.fromRec2020(self.value);
    case PredefinedColorKind.XyzD50:
      return A98.fromXYZd50(self.value);
    case PredefinedColorKind.XyzD65:
      return A98.fromXYZd65(self.value);
  }
}

/** `switch (e) { inline else => |v| v.into(T) }` */
function predefinedColorConvertTo<
  T_,
  TClass extends {
    fromSRGB(rgb_: SRGB): T_;
    fromSRGBLinear(c: SRGBLinear): T_;
    fromP3(c: P3): T_;
    fromA98(c: A98): T_;
    fromProPhoto(c: ProPhoto): T_;
    fromRec2020(c: Rec2020): T_;
    fromXYZd50(c: XYZd50): T_;
    fromXYZd65(c: XYZd65): T_;
  },
>(self: PredefinedColor, classOfT: TClass): T_ {
  switch (self.kind) {
    case PredefinedColorKind.Srgb:
      return classOfT.fromSRGB(self.value);
    case PredefinedColorKind.SrgbLinear:
      return classOfT.fromSRGBLinear(self.value);
    case PredefinedColorKind.DisplayP3:
      return classOfT.fromP3(self.value);
    case PredefinedColorKind.A98:
      return classOfT.fromA98(self.value);
    case PredefinedColorKind.Prophoto:
      return classOfT.fromProPhoto(self.value);
    case PredefinedColorKind.Rec2020:
      return classOfT.fromRec2020(self.value);
    case PredefinedColorKind.XyzD50:
      return classOfT.fromXYZd50(self.value);
    case PredefinedColorKind.XyzD65:
      return classOfT.fromXYZd65(self.value);
  }
}

/** `switch (e) { inline else => |v| v.into(T) }` */
function predefinedColorConvertTo_P3(self: PredefinedColor): P3 {
  switch (self.kind) {
    case PredefinedColorKind.Srgb:
      return P3.fromSRGB(self.value);
    case PredefinedColorKind.SrgbLinear:
      return P3.fromSRGBLinear(self.value);
    case PredefinedColorKind.DisplayP3:
      return self.value;
    case PredefinedColorKind.A98:
      return P3.fromA98(self.value);
    case PredefinedColorKind.Prophoto:
      return P3.fromProPhoto(self.value);
    case PredefinedColorKind.Rec2020:
      return P3.fromRec2020(self.value);
    case PredefinedColorKind.XyzD50:
      return P3.fromXYZd50(self.value);
    case PredefinedColorKind.XyzD65:
      return P3.fromXYZd65(self.value);
  }
}

/** `switch (e) { inline else => |v| v.into(T) }` */
function predefinedColorConvertTo_ProPhoto(self: PredefinedColor): ProPhoto {
  switch (self.kind) {
    case PredefinedColorKind.Srgb:
      return ProPhoto.fromSRGB(self.value);
    case PredefinedColorKind.SrgbLinear:
      return ProPhoto.fromSRGBLinear(self.value);
    case PredefinedColorKind.DisplayP3:
      return ProPhoto.fromP3(self.value);
    case PredefinedColorKind.A98:
      return ProPhoto.fromA98(self.value);
    case PredefinedColorKind.Prophoto:
      return self.value;
    case PredefinedColorKind.Rec2020:
      return ProPhoto.fromRec2020(self.value);
    case PredefinedColorKind.XyzD50:
      return ProPhoto.fromXYZd50(self.value);
    case PredefinedColorKind.XyzD65:
      return ProPhoto.fromXYZd65(self.value);
  }
}

/** `switch (e) { inline else => |v| v.into(T) }` */
function predefinedColorConvertTo_Rec2020(self: PredefinedColor): Rec2020 {
  switch (self.kind) {
    case PredefinedColorKind.Srgb:
      return Rec2020.fromSRGB(self.value);
    case PredefinedColorKind.SrgbLinear:
      return Rec2020.fromSRGBLinear(self.value);
    case PredefinedColorKind.DisplayP3:
      return Rec2020.fromP3(self.value);
    case PredefinedColorKind.A98:
      return Rec2020.fromA98(self.value);
    case PredefinedColorKind.Prophoto:
      return Rec2020.fromProPhoto(self.value);
    case PredefinedColorKind.Rec2020:
      return self.value;
    case PredefinedColorKind.XyzD50:
      return Rec2020.fromXYZd50(self.value);
    case PredefinedColorKind.XyzD65:
      return Rec2020.fromXYZd65(self.value);
  }
}

/** `switch (e) { inline else => |v| v.into(T) }` */
function predefinedColorConvertTo_SRGB(self: PredefinedColor): SRGB {
  switch (self.kind) {
    case PredefinedColorKind.Srgb:
      return self.value;
    case PredefinedColorKind.SrgbLinear:
      return SRGB.fromSRGBLinear(self.value);
    case PredefinedColorKind.DisplayP3:
      return SRGB.fromP3(self.value);
    case PredefinedColorKind.A98:
      return SRGB.fromA98(self.value);
    case PredefinedColorKind.Prophoto:
      return SRGB.fromProPhoto(self.value);
    case PredefinedColorKind.Rec2020:
      return SRGB.fromRec2020(self.value);
    case PredefinedColorKind.XyzD50:
      return SRGB.fromXYZd50(self.value);
    case PredefinedColorKind.XyzD65:
      return SRGB.fromXYZd65(self.value);
  }
}

/** `switch (e) { inline else => |v| v.into(T) }` */
function predefinedColorConvertTo_SRGBLinear(self: PredefinedColor): SRGBLinear {
  switch (self.kind) {
    case PredefinedColorKind.Srgb:
      return SRGBLinear.fromSRGB(self.value);
    case PredefinedColorKind.SrgbLinear:
      return self.value;
    case PredefinedColorKind.DisplayP3:
      return SRGBLinear.fromP3(self.value);
    case PredefinedColorKind.A98:
      return SRGBLinear.fromA98(self.value);
    case PredefinedColorKind.Prophoto:
      return SRGBLinear.fromProPhoto(self.value);
    case PredefinedColorKind.Rec2020:
      return SRGBLinear.fromRec2020(self.value);
    case PredefinedColorKind.XyzD50:
      return SRGBLinear.fromXYZd50(self.value);
    case PredefinedColorKind.XyzD65:
      return SRGBLinear.fromXYZd65(self.value);
  }
}

/** `switch (e) { inline else => |v| v.into(T) }` */
function predefinedColorConvertTo_XYZd50(self: PredefinedColor): XYZd50 {
  switch (self.kind) {
    case PredefinedColorKind.Srgb:
      return XYZd50.fromSRGB(self.value);
    case PredefinedColorKind.SrgbLinear:
      return XYZd50.fromSRGBLinear(self.value);
    case PredefinedColorKind.DisplayP3:
      return XYZd50.fromP3(self.value);
    case PredefinedColorKind.A98:
      return XYZd50.fromA98(self.value);
    case PredefinedColorKind.Prophoto:
      return XYZd50.fromProPhoto(self.value);
    case PredefinedColorKind.Rec2020:
      return XYZd50.fromRec2020(self.value);
    case PredefinedColorKind.XyzD50:
      return self.value;
    case PredefinedColorKind.XyzD65:
      return XYZd50.fromXYZd65(self.value);
  }
}

/** `switch (e) { inline else => |v| v.into(T) }` */
function predefinedColorConvertTo_XYZd65(self: PredefinedColor): XYZd65 {
  switch (self.kind) {
    case PredefinedColorKind.Srgb:
      return XYZd65.fromSRGB(self.value);
    case PredefinedColorKind.SrgbLinear:
      return XYZd65.fromSRGBLinear(self.value);
    case PredefinedColorKind.DisplayP3:
      return XYZd65.fromP3(self.value);
    case PredefinedColorKind.A98:
      return XYZd65.fromA98(self.value);
    case PredefinedColorKind.Prophoto:
      return XYZd65.fromProPhoto(self.value);
    case PredefinedColorKind.Rec2020:
      return XYZd65.fromRec2020(self.value);
    case PredefinedColorKind.XyzD50:
      return XYZd65.fromXYZd50(self.value);
    case PredefinedColorKind.XyzD65:
      return self.value;
  }
}

/** Stable per-enum ordinal — feeds `CssColor.hash`. Do NOT reorder rows. */
function floatColorOrdinal(self: FloatColor): u32 {
  "use inline";
  switch (self.kind) {
    case FloatColorKind.Rgb:
      return 0;
    case FloatColorKind.Hsl:
      return 1;
    case FloatColorKind.Hwb:
      return 2;
  }
}

/** Stable per-enum ordinal — feeds `CssColor.hash`. Do NOT reorder rows. */
function labColorOrdinal(self: LABColor): u32 {
  "use inline";
  switch (self.kind) {
    case LABColorKind.Lab:
      return 0;
    case LABColorKind.Lch:
      return 1;
    case LABColorKind.Oklab:
      return 2;
    case LABColorKind.Oklch:
      return 3;
  }
}

/** Stable per-enum ordinal — feeds `CssColor.hash`. Do NOT reorder rows. */
function predefinedColorOrdinal(self: PredefinedColor): u32 {
  return self.kind as int as u32;
}

function floatColorComponents(self: FloatColor): [f32, f32, f32, f32] {
  "use inline";
  switch (self.kind) {
    case FloatColorKind.Rgb:
      return self.value.components();
    case FloatColorKind.Hsl:
      return self.value.components();
    case FloatColorKind.Hwb:
      return self.value.components();
  }
}

function labColorComponents(self: LABColor): [f32, f32, f32, f32] {
  switch (self.kind) {
    case LABColorKind.Lab:
      return self.value.components();
    case LABColorKind.Lch:
      return self.value.components();
    case LABColorKind.Oklab:
      return self.value.components();
    case LABColorKind.Oklch:
      return self.value.components();
  }
}

function predefinedColorComponents(self: PredefinedColor): [f32, f32, f32, f32] {
  switch (self.kind) {
    case PredefinedColorKind.Srgb:
      return self.value.components();
    case PredefinedColorKind.SrgbLinear:
      return self.value.components();
    case PredefinedColorKind.DisplayP3:
      return self.value.components();
    case PredefinedColorKind.A98:
      return self.value.components();
    case PredefinedColorKind.Prophoto:
      return self.value.components();
    case PredefinedColorKind.Rec2020:
      return self.value.components();
    case PredefinedColorKind.XyzD50:
      return self.value.components();
    case PredefinedColorKind.XyzD65:
      return self.value.components();
  }
}

function floatColorChannelKinds(self: FloatColor): [ChannelKind, ChannelKind, ChannelKind] {
  "use inline";
  switch (self.kind) {
    case FloatColorKind.Rgb:
      return SRGB_CHANNEL_KINDS;
    case FloatColorKind.Hsl:
      return HSL_CHANNEL_KINDS;
    case FloatColorKind.Hwb:
      return HWB_CHANNEL_KINDS;
  }
}

function labColorChannelKinds(self: LABColor): [ChannelKind, ChannelKind, ChannelKind] {
  "use inline";
  switch (self.kind) {
    case LABColorKind.Lab:
      return LAB_CHANNEL_KINDS;
    case LABColorKind.Lch:
      return LCH_CHANNEL_KINDS;
    case LABColorKind.Oklab:
      return OKLAB_CHANNEL_KINDS;
    case LABColorKind.Oklch:
      return OKLCH_CHANNEL_KINDS;
  }
}

function predefinedColorChannelKinds(self: PredefinedColor): [ChannelKind, ChannelKind, ChannelKind] {
  "use inline";
  switch (self.kind) {
    case PredefinedColorKind.Srgb:
      return SRGB_CHANNEL_KINDS;
    case PredefinedColorKind.SrgbLinear:
      return SRGBLINEAR_CHANNEL_KINDS;
    case PredefinedColorKind.DisplayP3:
      return P3_CHANNEL_KINDS;
    case PredefinedColorKind.A98:
      return A98_CHANNEL_KINDS;
    case PredefinedColorKind.Prophoto:
      return PRO_PHOTO_CHANNEL_KINDS;
    case PredefinedColorKind.Rec2020:
      return REC2020_CHANNEL_KINDS;
    case PredefinedColorKind.XyzD50:
      return XYZD50_CHANNEL_KINDS;
    case PredefinedColorKind.XyzD65:
      return XYZD65_CHANNEL_KINDS;
  }
}

function labColorCssName(self: LABColor): string {
  "use inline";
  switch (self.kind) {
    case LABColorKind.Lab:
      return "lab";
    case LABColorKind.Lch:
      return "lch";
    case LABColorKind.Oklab:
      return "oklab";
    case LABColorKind.Oklch:
      return "oklch";
  }
}

function predefinedColorCssName(self: PredefinedColor): string {
  "use inline";
  switch (self.kind) {
    case PredefinedColorKind.Srgb:
      return "srgb";
    case PredefinedColorKind.SrgbLinear:
      return "srgb-linear";
    case PredefinedColorKind.DisplayP3:
      return "display-p3";
    case PredefinedColorKind.A98:
      return "a98-rgb";
    case PredefinedColorKind.Prophoto:
      return "prophoto-rgb";
    case PredefinedColorKind.Rec2020:
      return "rec2020";
    case PredefinedColorKind.XyzD50:
      return "xyz-d50";
    case PredefinedColorKind.XyzD65:
      return "xyz";
  }
}

export function cssColorEql(self: CssColor, other: CssColor): boolean {
  return equalsCssColor(self, other);
}

function FromFrom(v: SystemColor): string {
  switch (v) {
    case SystemColor.Accentcolor:
      return "accentcolor";
    case SystemColor.Accentcolortext:
      return "accentcolortext";
    case SystemColor.Activetext:
      return "activetext";
    case SystemColor.Buttonborder:
      return "buttonborder";
    case SystemColor.Buttonface:
      return "buttonface";
    case SystemColor.Buttontext:
      return "buttontext";
    case SystemColor.Canvas:
      return "canvas";
    case SystemColor.Canvastext:
      return "canvastext";
    case SystemColor.Field:
      return "field";
    case SystemColor.Fieldtext:
      return "fieldtext";
    case SystemColor.Graytext:
      return "graytext";
    case SystemColor.Highlight:
      return "highlight";
    case SystemColor.Highlighttext:
      return "highlighttext";
    case SystemColor.Linktext:
      return "linktext";
    case SystemColor.Mark:
      return "mark";
    case SystemColor.Marktext:
      return "marktext";
    case SystemColor.Selecteditem:
      return "selecteditem";
    case SystemColor.Selecteditemtext:
      return "selecteditemtext";
    case SystemColor.Visitedtext:
      return "visitedtext";
    case SystemColor.Activeborder:
      return "activeborder";
    case SystemColor.Activecaption:
      return "activecaption";
    case SystemColor.Appworkspace:
      return "appworkspace";
    case SystemColor.Background:
      return "background";
    case SystemColor.Buttonhighlight:
      return "buttonhighlight";
    case SystemColor.Buttonshadow:
      return "buttonshadow";
    case SystemColor.Captiontext:
      return "captiontext";
    case SystemColor.Inactiveborder:
      return "inactiveborder";
    case SystemColor.Inactivecaption:
      return "inactivecaption";
    case SystemColor.Inactivecaptiontext:
      return "inactivecaptiontext";
    case SystemColor.Infobackground:
      return "infobackground";
    case SystemColor.Infotext:
      return "infotext";
    case SystemColor.Menu:
      return "menu";
    case SystemColor.Menutext:
      return "menutext";
    case SystemColor.Scrollbar:
      return "scrollbar";
    case SystemColor.Threeddarkshadow:
      return "threeddarkshadow";
    case SystemColor.Threedface:
      return "threedface";
    case SystemColor.Threedhighlight:
      return "threedhighlight";
    case SystemColor.Threedlightshadow:
      return "threedlightshadow";
    case SystemColor.Threedshadow:
      return "threedshadow";
    case SystemColor.Window:
      return "window";
    case SystemColor.Windowframe:
      return "windowframe";
    default:
      return "windowtext";
  }
}

function systemColorFromAsciiCaseInsensitive(ident: Bytes): SystemColor | null {
  return keywords44GetAsciiCaseInsensitive(ident);
}

function systemColorToCss(self: SystemColor, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return toCss2(self, dest, FromFrom);
}

function systemColorIsCompatible(self: SystemColor, browsers: Browsers): boolean {
  "use inline";
  if (self === SystemColor.Accentcolor || self === SystemColor.Accentcolortext)
    return featureIsCompatible(Feature.AccentSystemColor, browsers);
  return true;
}

/** A CSS `<color>` value. */
export const enum CssColorKind {
  /** The `currentColor` keyword. */
  CurrentColor,
  /** An RGBA color (hex / `rgb()` / `hsl()` / `hwb()`). */
  Rgba,
  /** A LAB-space color (`lab()`/`lch()`/`oklab()`/`oklch()`). */
  Lab,
  /** A predefined-space color (`color(display-p3 …)`). */
  Predefined,
  /** Float RGB/HSL/HWB carrying `none` components. */
  Float,
  /** `light-dark()`. */
  LightDark,
  /** A system-color keyword. */
  System,
}
export type CssColor =
  | { readonly kind: CssColorKind.CurrentColor }
  | { readonly kind: CssColorKind.Rgba; readonly value: RGBA }
  | { readonly kind: CssColorKind.Lab; readonly value: Gc<Ref<LABColor>> }
  | { readonly kind: CssColorKind.Predefined; readonly value: Gc<Ref<PredefinedColor>> }
  | { readonly kind: CssColorKind.Float; readonly value: Gc<Ref<FloatColor>> }
  | { readonly kind: CssColorKind.LightDark; readonly light: Gc<Ref<CssColor>>; readonly dark: Gc<Ref<CssColor>> }
  | { readonly kind: CssColorKind.System; readonly value: SystemColor };

export function cssColorDefault(): CssColor {
  return { kind: CssColorKind.Rgba, value: RGBA.transparent() };
}

/** Parse a CSS `<color>` from the parser cursor. */
export function cssColorParse(input: Pinned<Parser>): CssColor {
  const location = input.currentSourceLocation();
  const token = input.next();
  let v: Bytes;
  switch (token.kind) {
    case CssTokenKind.UnrestrictedHash:
      v = token.value;
      break;
    case CssTokenKind.IdHash:
      v = token.value;
      break;
    case CssTokenKind.Ident: {
      const ident = token.value;
      if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("currentcolor"))) return { kind: CssColorKind.CurrentColor };
      if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("transparent"))) return { kind: CssColorKind.Rgba, value: RGBA.transparent() };
      const namedColor = parseNamedColor(ident);
      if (namedColor !== null) {
        const [r, g, b] = namedColor;
        return { kind: CssColorKind.Rgba, value: RGBA.new(r, g, b, Math.fround(255)) };
      }
      const systemColor = systemColorFromAsciiCaseInsensitive(ident);
      if (systemColor !== null) return { kind: CssColorKind.System, value: systemColor };
      throw thrownParseErrorParserError(location.newUnexpectedTokenError(token));
    }
    case CssTokenKind.Function: {
      const name = token.value;
      return parseColorFunction(location, name, input);
    }
    default:
      throw thrownParseErrorParserError(location.newUnexpectedTokenError(token));
  }
  const rgba = parseHashColor(v);
  if (rgba === null) throw thrownParseErrorParserError(location.newUnexpectedTokenError(token));
  return { kind: CssColorKind.Rgba, value: rgba };
}

/** Serialize this color to CSS text via `dest`. */
export function cssColorToCss(self: CssColor, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case CssColorKind.CurrentColor:
      return dest.writeStrString("currentColor");
    case CssColorKind.Rgba: {
      const color = self.value;
      if (color.alpha === 255) {
        const hex = (color.red << 16) | (color.green << 8) | color.blue;
        const name = shortColorName(hex);
        if (name !== null) return dest.writeStrString(name);
        const compact = compactHex(hex);
        if (hex === expandHex(compact)) {
          const how = Formatter.with(1761607712, 3, null);
          const result = dest.writeFmt(`#${how.number(compact.toString(16), "0x")}`);
          if (result instanceof ThrownPrintErr) return result;
        } else {
          const how = Formatter.with(1761607712, 6, null);
          const result = dest.writeFmt(`#${how.number(hex.toString(16), "0x")}`);
          if (result instanceof ThrownPrintErr) return result;
        }
      } else {
        // If the #rrggbbaa syntax is not supported by the browser targets, output rgba()
        if (dest.targets.shouldCompileSame(Feature.HexAlphaColors)) {
          // If the browser doesn't support `#rrggbbaa` color syntax, it is converted to `transparent` when compressed(minify = true).
          // https://www.w3.org/TR/css-color-4/#transparent-black
          if (dest.minify && color.red === 0 && color.green === 0 && color.blue === 0 && color.alpha === 0) {
            return dest.writeStrString("transparent");
          }
          const result = dest.writeFmt(`rgba(${color.red}`);
          if (result instanceof ThrownPrintErr) return result;
          const delim = dest.delim(ch(","), false);
          if (delim instanceof ThrownPrintErr) return delim;
          const writeFmt = dest.writeFmt(`${color.green}`);
          if (writeFmt instanceof ThrownPrintErr) return writeFmt;
          const destDelim = dest.delim(ch(","), false);
          if (destDelim instanceof ThrownPrintErr) return destDelim;
          const destWriteFmt = dest.writeFmt(`${color.blue}`);
          if (destWriteFmt instanceof ThrownPrintErr) return destWriteFmt;
          const delim2 = dest.delim(ch(","), false);
          if (delim2 instanceof ThrownPrintErr) return delim2;
          // Try first with two decimal places, then with three.
          let roundedAlpha = Math.fround(
            +Math.fround(numberRound(+Math.fround(+color.alphaF32() * +Math.fround(100)))) / +Math.fround(100),
          );
          const clamped = clampUnitF32(roundedAlpha);
          if (clamped !== color.alpha)
            roundedAlpha = Math.fround(
              +Math.fround(numberRound(+Math.fround(+color.alphaF32() * +Math.fround(1000)))) / +Math.fround(1000),
            );
          const css = cssNumberFnsToCss(roundedAlpha, dest);
          if (css instanceof ThrownPrintErr) return css;
          return dest.writeChar(ch(")"));
        }
        const hex = ((color.red << 24) | (color.green << 16) | (color.blue << 8) | color.alpha) >>> 0;
        const compact = compactHex(hex);
        if (hex === expandHex(compact)) {
          const how = Formatter.with(1761607712, 4, null);
          const result = dest.writeFmt(`#${how.number(compact.toString(16), "0x")}`);
          if (result instanceof ThrownPrintErr) return result;
        } else {
          const how = Formatter.with(1761607712, 8, null);
          const result = dest.writeFmt(`#${how.number(hex.toString(16), "0x")}`);
          if (result instanceof ThrownPrintErr) return result;
        }
      }
      return true;
    }
    case CssColorKind.Lab: {
      const lab = self.value;
      const [a, b, c, alpha] = labColorComponents(lab.value);
      return writeComponents(labColorCssName(lab.value), a, b, c, alpha, dest);
    }
    case CssColorKind.Predefined: {
      const predefined = self.value;
      return writePredefined(predefined.value, dest);
    }
    case CssColorKind.Float: {
      const float = self.value;
      // `asCssColor` drops here.
      // Serialize as hex.
      const srgb = resolveMissing<SRGB>(fromFloatColor_SRGB(float.value), srgbComponentsMut);
      const asCssColor = srgb.intoCssColor();
      return cssColorToCss(asCssColor, dest);
    }
    case CssColorKind.LightDark: {
      const { light, dark } = self;
      if (dest.targets.shouldCompileSame(Feature.LightDark)) {
        const result = dest.writeStrString("var(--buncss-light");
        if (result instanceof ThrownPrintErr) return result;
        const delim = dest.delim(ch(","), false);
        if (delim instanceof ThrownPrintErr) return delim;
        const css = cssColorToCss(light.value, dest);
        if (css instanceof ThrownPrintErr) return css;
        const writeChar = dest.writeChar(ch(")"));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
        const whitespace = dest.whitespace();
        if (whitespace instanceof ThrownPrintErr) return whitespace;
        const writeStrString = dest.writeStrString("var(--buncss-dark");
        if (writeStrString instanceof ThrownPrintErr) return writeStrString;
        const destDelim = dest.delim(ch(","), false);
        if (destDelim instanceof ThrownPrintErr) return destDelim;
        const css2 = cssColorToCss(dark.value, dest);
        if (css2 instanceof ThrownPrintErr) return css2;
        return dest.writeChar(ch(")"));
      }
      const result = dest.writeStrString("light-dark(");
      if (result instanceof ThrownPrintErr) return result;
      const css = cssColorToCss(light.value, dest);
      if (css instanceof ThrownPrintErr) return css;
      const delim = dest.delim(ch(","), false);
      if (delim instanceof ThrownPrintErr) return delim;
      const css2 = cssColorToCss(dark.value, dest);
      if (css2 instanceof ThrownPrintErr) return css2;
      return dest.writeChar(ch(")"));
    }
    case CssColorKind.System: {
      const system = self.value;
      return systemColorToCss(system, dest);
    }
  }
}

export function cssColorIsCompatible(self: CssColor, browsers: Browsers): boolean {
  switch (self.kind) {
    case CssColorKind.CurrentColor:
    case CssColorKind.Rgba:
    case CssColorKind.Float:
      return true;
    case CssColorKind.Lab: {
      const lab = self.value;
      const x = lab.value;
      if (x.kind === LABColorKind.Lab || x.kind === LABColorKind.Lch) return featureIsCompatible(Feature.LabColors, browsers);
      return featureIsCompatible(Feature.OklabColors, browsers);
    }
    case CssColorKind.Predefined: {
      const predefined = self.value;
      if (predefined.value.kind === PredefinedColorKind.DisplayP3) return featureIsCompatible(Feature.P3Colors, browsers);
      return featureIsCompatible(Feature.ColorFunction, browsers);
    }
    case CssColorKind.LightDark: {
      const { light, dark } = self;
      return (
        featureIsCompatible(Feature.LightDark, browsers) &&
        cssColorIsCompatible(light.value, browsers) &&
        cssColorIsCompatible(dark.value, browsers)
      );
    }
    case CssColorKind.System: {
      const system = self.value;
      return systemColorIsCompatible(system, browsers);
    }
  }
}

/** Channel represents an angle. */
const CHANNEL_TYPE_ANGLE: ChannelType = 1 << 1;

/** Channel represents a number. */
const CHANNEL_TYPE_NUMBER: ChannelType = 1 << 2;

/** Channel represents a percentage. */
const CHANNEL_TYPE_PERCENTAGE: ChannelType = 1 << 0;

export const COLOR_FALLBACK_KIND_LAB: ColorFallbackKind = 1 << 2;

const COLOR_FALLBACK_KIND_OKLAB: ColorFallbackKind = 1 << 3;

export const COLOR_FALLBACK_KIND_P3: ColorFallbackKind = 1 << 1;

export const COLOR_FALLBACK_KIND_RGB: ColorFallbackKind = 1 << 0;

/** Project this color into the given fallback colorspace. */
export function cssColorGetFallback(self: CssColor, kind: ColorFallbackKind): CssColor {
  if (self.kind === CssColorKind.Rgba || self.kind === CssColorKind.Float) return cloneCssColor(self);
  let converted: CssColor | null;
  if (kind === COLOR_FALLBACK_KIND_RGB) converted = cssColorToRgb(self);
  else if (kind === COLOR_FALLBACK_KIND_P3) converted = cssColorToP3(self);
  else if (kind === COLOR_FALLBACK_KIND_LAB) converted = cssColorToLab(self);
  else unreachable();
  return converted ?? cloneCssColor(self);
}

export function cssColorGetFallbacks(self: Ref<CssColor>, targets: Pinned<Targets>): Vec<CssColor> {
  const fallbacks = cssColorGetNecessaryFallbacks(self.value, targets);
  const res = pinned(smallListDefault<CssColor>());
  if ((fallbacks & COLOR_FALLBACK_KIND_RGB) === COLOR_FALLBACK_KIND_RGB) {
    const rgb = cssColorToRgb(self.value);
    if (rgb !== null) smallListAppend(res, rgb);
  }
  if ((fallbacks & COLOR_FALLBACK_KIND_P3) === COLOR_FALLBACK_KIND_P3) {
    const p = cssColorToP3(self.value);
    if (p !== null) smallListAppend(res, p);
  }
  if ((fallbacks & COLOR_FALLBACK_KIND_LAB) === COLOR_FALLBACK_KIND_LAB) {
    const lab = cssColorToLab(self.value);
    if (lab !== null) self.value = lab;
  }
  return res.moved();
}

/** Returns the color fallback types needed for the given browser targets. */
export function cssColorGetNecessaryFallbacks(self: CssColor, targets: Pinned<Targets>): ColorFallbackKind {
  "use inline";
  // Get the full set of possible fallbacks, and remove the highest one, which
  // will replace the original declaration. The remaining fallbacks need to be added.
  const fallbacks = cssColorGetPossibleFallbacks(self, targets);
  return fallbacks & (~colorFallbackKindHighest(fallbacks) & 255);
}

export function cssColorGetPossibleFallbacks(cssColor: CssColor, targets: Pinned<Targets>): ColorFallbackKind {
  // Fallbacks occur in levels: Oklab -> Lab -> P3 -> RGB. We start with all levels
  // below and including the authored color space, and remove the ones that aren't
  // compatible with our browser targets.
  let colorFallbackKind: ColorFallbackKind;
  switch (cssColor.kind) {
    case CssColorKind.CurrentColor:
    case CssColorKind.Rgba:
    case CssColorKind.Float:
    case CssColorKind.System:
      return 0;
    case CssColorKind.Lab: {
      const lab = cssColor.value;
      const x = lab.value;
      if ((x.kind === LABColorKind.Lab || x.kind === LABColorKind.Lch) && targets.shouldCompileSame(Feature.LabColors)) {
        colorFallbackKind = colorFallbackKindAndBelow(COLOR_FALLBACK_KIND_LAB);
      } else {
        const x = lab.value;
        if ((x.kind === LABColorKind.Oklab || x.kind === LABColorKind.Oklch) && targets.shouldCompileSame(Feature.OklabColors)) {
          colorFallbackKind = colorFallbackKindAndBelow(COLOR_FALLBACK_KIND_OKLAB);
        } else {
          return 0;
        }
      }
      break;
    }
    case CssColorKind.Predefined: {
      const predefined = cssColor.value;
      block: {
        if (predefined.value.kind === PredefinedColorKind.DisplayP3) {
          if (targets.shouldCompileSame(Feature.P3Colors)) {
            colorFallbackKind = colorFallbackKindAndBelow(COLOR_FALLBACK_KIND_P3);
            break block;
          }
          return 0;
        }
        if (targets.shouldCompileSame(Feature.ColorFunction)) {
          colorFallbackKind = colorFallbackKindAndBelow(COLOR_FALLBACK_KIND_LAB);
          break block;
        }
        return 0;
      }
      break;
    }
    case CssColorKind.LightDark: {
      const { light, dark } = cssColor;
      const self = cssColorGetPossibleFallbacks(light.value, targets);
      return self | cssColorGetPossibleFallbacks(dark.value, targets);
    }
  }
  let fallbacks: ColorFallbackKind = colorFallbackKind;
  if ((fallbacks & COLOR_FALLBACK_KIND_OKLAB) === COLOR_FALLBACK_KIND_OKLAB && !targets.shouldCompileSame(Feature.OklabColors))
    fallbacks &= ~colorFallbackKindAndBelow(COLOR_FALLBACK_KIND_LAB) & 255;
  if ((fallbacks & COLOR_FALLBACK_KIND_LAB) === COLOR_FALLBACK_KIND_LAB) {
    if (!targets.shouldCompileSame(Feature.LabColors)) {
      // We don't need P3 if Lab is supported by some of our targets.
      // No browser implements Lab but not P3.
      fallbacks &= ~colorFallbackKindAndBelow(COLOR_FALLBACK_KIND_P3) & 255;
    } else {
      const browsers = targets.browsers;
      if (browsers !== null && featureIsPartiallyCompatible(Feature.LabColors, browsers)) fallbacks &= ~COLOR_FALLBACK_KIND_P3 & 255;
    }
  }
  if ((fallbacks & COLOR_FALLBACK_KIND_P3) === COLOR_FALLBACK_KIND_P3) {
    if (!targets.shouldCompileSame(Feature.P3Colors)) {
      // Remove P3 if it isn't supported by any targets, and wasn't the
      // original authored color.
      fallbacks &= ~COLOR_FALLBACK_KIND_RGB & 255;
    } else {
      const holds =
        colorFallbackKindHighest(fallbacks) !== COLOR_FALLBACK_KIND_P3 &&
        (targets.browsers === null || !featureIsPartiallyCompatible(Feature.P3Colors, targets.browsers));
      if (holds) fallbacks &= ~COLOR_FALLBACK_KIND_P3 & 255;
    }
  }
  return fallbacks;
}

export function cssColorDeepClone(self: CssColor): CssColor {
  return cloneCssColor(self);
}

function cssColorToLightDark(self: CssColor): CssColor {
  "use inline";
  if (self.kind === CssColorKind.LightDark) return cloneCssColor(self);
  return { kind: CssColorKind.LightDark, light: boxed<CssColor>(cloneCssColor(self)), dark: boxed<CssColor>(cloneCssColor(self)) };
}

function cssColorLightDarkOwned(light: CssColor, dark: CssColor): CssColor {
  "use inline";
  return { kind: CssColorKind.LightDark, light: boxed<CssColor>(light), dark: boxed<CssColor>(dark) };
}

export function cssColorToRgb(self: CssColor): CssColor | null {
  if (self.kind === CssColorKind.LightDark) {
    const { light, dark } = self;
    const rgb = cssColorToRgb(light.value);
    if (rgb === null) return null;
    const cssColor = cssColorToRgb(dark.value);
    if (cssColor === null) return null;
    return { kind: CssColorKind.LightDark, light: boxed<CssColor>(rgb), dark: boxed<CssColor>(cssColor) };
  }
  const fromCssColor = RGBA.tryFromCssColor(self);
  if (fromCssColor === null) return null;
  return { kind: CssColorKind.Rgba, value: fromCssColor };
}

export function cssColorToP3(self: CssColor): CssColor | null {
  if (self.kind === CssColorKind.LightDark) {
    const { light: ldLight, dark: ldDark } = self;
    const light = cssColorToP3(ldLight.value);
    if (light === null) return null;
    const dark = cssColorToP3(ldDark.value);
    if (dark === null) return null;
    return { kind: CssColorKind.LightDark, light: boxed<CssColor>(light), dark: boxed<CssColor>(dark) };
  }
  const fromCssColor = tryFromCssColor<P3, typeof OfP3>(self, OfP3);
  if (fromCssColor === null) return null;
  return { kind: CssColorKind.Predefined, value: boxed<PredefinedColor>({ kind: PredefinedColorKind.DisplayP3, value: fromCssColor }) };
}

export function cssColorToLab(self: CssColor): CssColor | null {
  if (self.kind === CssColorKind.LightDark) {
    const { light: ldLight, dark: ldDark } = self;
    const light = cssColorToLab(ldLight.value);
    if (light === null) return null;
    const dark = cssColorToLab(ldDark.value);
    if (dark === null) return null;
    return { kind: CssColorKind.LightDark, light: boxed<CssColor>(light), dark: boxed<CssColor>(dark) };
  }
  const fromCssColor = tryFromCssColor<LAB, typeof OfLAB>(self, OfLAB);
  if (fromCssColor === null) return null;
  return { kind: CssColorKind.Lab, value: boxed<LABColor>({ kind: LABColorKind.Lab, value: fromCssColor }) };
}

/**
 * Converts to `T`. A color outside sRGB that `T` cannot hold is clipped, or `null`: no browser
 * maps it.
 */
function cssColorToSpace2<
  T_,
  TClass extends { readonly SRGB_ONLY: boolean | false; fromSRGB(rgb_: SRGB): T_ },
  OfSelf extends { tryFromCssColor(color: CssColor): T_ | null },
>(self: CssColor, clip: boolean, classOfT: TClass, ofSelf: OfSelf): T_ | null {
  "use inline";
  if (classOfT.SRGB_ONLY) {
    const srgb = tryFromCssColor<SRGB, typeof OfSRGB>(self, OfSRGB);
    if (srgb === null) return null;
    if (!srgb.isNearlyInGamut()) return clip ? classOfT.fromSRGB(srgb.clip()) : null;
  }
  return ofSelf.tryFromCssColor(self);
}

/**
 * Converts to `T`. A color outside sRGB that `T` cannot hold is clipped, or `null`: no browser
 * maps it.
 */
function cssColorToSpace<
  T_,
  TClass extends { readonly SRGB_ONLY: false; fromSRGB(c: SRGB): T_ },
  OfSelf extends { tryFromCssColor(color: CssColor): T_ | null },
>(self: CssColor, clip: boolean, classOfT: TClass, ofSelf: OfSelf): T_ | null {
  if (classOfT.SRGB_ONLY) {
    const srgb = tryFromCssColor<SRGB, typeof OfSRGB>(self, OfSRGB);
    if (srgb === null) return null;
    if (!srgb.isNearlyInGamut()) return clip ? classOfT.fromSRGB(srgb.clip()) : null;
  }
  return ofSelf.tryFromCssColor(self);
}

/**
 * Converts to `T`. A color outside sRGB that `T` cannot hold is clipped, or `null`: no browser
 * maps it.
 */
function cssColorToSpace_SRGB(self: CssColor, clip: boolean): SRGB | null {
  "use inline";
  if (SRGB.SRGB_ONLY) {
    const srgb = tryFromCssColor<SRGB, typeof OfSRGB>(self, OfSRGB);
    if (srgb === null) return null;
    if (!srgb.isNearlyInGamut()) return clip ? srgb.clip() : null;
  }
  return tryFromCssColor<SRGB, typeof OfSRGB>(self, OfSRGB);
}

/**
 * Converts to `T`, where a channel is missing if its analog in this color is.
 * https://drafts.csswg.org/css-color-4/#interpolation-missing
 */
function cssColorToInterpolationSpace2<
  T,
  TClass extends {
    readonly CHANNEL_KINDS: [ChannelKind, ChannelKind, ChannelKind];
    readonly SRGB_ONLY: boolean | false;
    fromSRGB(rgb_: SRGB): T;
  },
  OfT extends { componentsMut(self: Gc<Ref<T>>): [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>]; tryFromCssColor(color: CssColor): T | null },
>(self: CssColor, clip: boolean, classOfT: TClass, ofT: OfT): T | null {
  const space: T | null = cssColorToSpace2<T, TClass, OfT>(self, clip, classOfT, ofT);
  if (space === null) return null;
  const converted: Gc<Ref<T>> = new Ref<T>(space);
  let channelKind: [[ChannelKind, ChannelKind, ChannelKind], [f32, f32, f32, f32]];
  switch (self.kind) {
    case CssColorKind.Lab: {
      const color = self.value;
      channelKind = [labColorChannelKinds(color.value), labColorComponents(color.value)];
      break;
    }
    case CssColorKind.Predefined: {
      const color = self.value;
      channelKind = [predefinedColorChannelKinds(color.value), predefinedColorComponents(color.value)];
      break;
    }
    case CssColorKind.Float: {
      const color = self.value;
      channelKind = [floatColorChannelKinds(color.value), floatColorComponents(color.value)];
      break;
    }
    default:
      return converted.value;
  }
  const kinds: [ChannelKind, ChannelKind, ChannelKind] = channelKind[0];
  const a: f32 = channelKind[1][0];
  const b: f32 = channelKind[1][1];
  const c: f32 = channelKind[1][2];
  const alpha: f32 = channelKind[1][3];
  const componentsMut: [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>] = ofT.componentsMut(converted);
  const x: Aim<f32> = componentsMut[0];
  const y: Aim<f32> = componentsMut[1];
  const z: Aim<f32> = componentsMut[2];
  const convertedAlpha: Aim<f32> = componentsMut[3];
  const all: Lasting<Aim<f32>[]> = [x, y, z];
  const parts: [ChannelKind, ChannelKind, ChannelKind] = classOfT.CHANNEL_KINDS;
  const channelKinds2: Lasting<ChannelKind[]> = [parts[0], parts[1], parts[2]];
  const count = Math.min(all.length, 3);
  for (let i = 0; i < count; i++) {
    const channel = all[i];
    const kind = channelKinds2[i];
    const channelKinds3: Lasting<ChannelKind[]> = [kinds[0], kinds[1], kinds[2]];
    const all2: Lasting<f32[]> = [a, b, c];
    let found: boolean = false;
    for (let i2 = 0; i2 < 3; i2++) {
      if (channelKinds3[i2] === kind) {
        const x = +all2[i2];
        if (!rawEquals(x, x)) {
          found = true;
          break;
        }
      }
    }
    if (found) aim<f32>(channel, floatOf32(0x7fc00000));
  }
  const x2 = +alpha;
  if (!rawEquals(x2, x2)) aim<f32>(convertedAlpha, floatOf32(0x7fc00000));
  return converted.value;
}

/**
 * Converts to `T`, where a channel is missing if its analog in this color is.
 * https://drafts.csswg.org/css-color-4/#interpolation-missing
 */
function cssColorToInterpolationSpace<
  T,
  TClass extends { readonly CHANNEL_KINDS: [ChannelKind, ChannelKind, ChannelKind]; readonly SRGB_ONLY: false; fromSRGB(c: SRGB): T },
  OfT extends { componentsMut(self: Gc<Ref<T>>): [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>]; tryFromCssColor(color: CssColor): T | null },
>(self: CssColor, clip: boolean, classOfT: TClass, ofT: OfT): T | null {
  const space: T | null = cssColorToSpace<T, TClass, OfT>(self, clip, classOfT, ofT);
  if (space === null) return null;
  const converted: Gc<Ref<T>> = new Ref<T>(space);
  let channelKind: [[ChannelKind, ChannelKind, ChannelKind], [f32, f32, f32, f32]];
  switch (self.kind) {
    case CssColorKind.Lab: {
      const color = self.value;
      channelKind = [labColorChannelKinds(color.value), labColorComponents(color.value)];
      break;
    }
    case CssColorKind.Predefined: {
      const color = self.value;
      channelKind = [predefinedColorChannelKinds(color.value), predefinedColorComponents(color.value)];
      break;
    }
    case CssColorKind.Float: {
      const color = self.value;
      channelKind = [floatColorChannelKinds(color.value), floatColorComponents(color.value)];
      break;
    }
    default:
      return converted.value;
  }
  const kinds: [ChannelKind, ChannelKind, ChannelKind] = channelKind[0];
  const a: f32 = channelKind[1][0];
  const b: f32 = channelKind[1][1];
  const c: f32 = channelKind[1][2];
  const alpha: f32 = channelKind[1][3];
  const componentsMut: [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>] = ofT.componentsMut(converted);
  const x: Aim<f32> = componentsMut[0];
  const y: Aim<f32> = componentsMut[1];
  const z: Aim<f32> = componentsMut[2];
  const convertedAlpha: Aim<f32> = componentsMut[3];
  const all: Lasting<Aim<f32>[]> = [x, y, z];
  const parts: [ChannelKind, ChannelKind, ChannelKind] = classOfT.CHANNEL_KINDS;
  const channelKinds2: Lasting<ChannelKind[]> = [parts[0], parts[1], parts[2]];
  const count = Math.min(all.length, 3);
  for (let i = 0; i < count; i++) {
    const channel = all[i];
    const kind = channelKinds2[i];
    const channelKinds3: Lasting<ChannelKind[]> = [kinds[0], kinds[1], kinds[2]];
    const all2: Lasting<f32[]> = [a, b, c];
    let found: boolean = false;
    for (let i2 = 0; i2 < 3; i2++) {
      if (channelKinds3[i2] === kind) {
        const x = +all2[i2];
        if (!rawEquals(x, x)) {
          found = true;
          break;
        }
      }
    }
    if (found) aim<f32>(channel, floatOf32(0x7fc00000));
  }
  const x2 = +alpha;
  if (!rawEquals(x2, x2)) aim<f32>(convertedAlpha, floatOf32(0x7fc00000));
  return converted.value;
}

/**
 * Converts to `T`, where a channel is missing if its analog in this color is.
 * https://drafts.csswg.org/css-color-4/#interpolation-missing
 */
function cssColorToInterpolationSpace_SRGB(self: CssColor, clip: boolean): SRGB | null {
  const space: SRGB | null = cssColorToSpace_SRGB(self, clip);
  if (space === null) return null;
  const converted: Gc<Ref<SRGB>> = new Ref<SRGB>(space);
  let channelKind: [[ChannelKind, ChannelKind, ChannelKind], [f32, f32, f32, f32]];
  switch (self.kind) {
    case CssColorKind.Lab: {
      const color = self.value;
      channelKind = [labColorChannelKinds(color.value), labColorComponents(color.value)];
      break;
    }
    case CssColorKind.Predefined: {
      const color = self.value;
      channelKind = [predefinedColorChannelKinds(color.value), predefinedColorComponents(color.value)];
      break;
    }
    case CssColorKind.Float: {
      const color = self.value;
      channelKind = [floatColorChannelKinds(color.value), floatColorComponents(color.value)];
      break;
    }
    default:
      return converted.value;
  }
  const kinds: [ChannelKind, ChannelKind, ChannelKind] = channelKind[0];
  const a: f32 = channelKind[1][0];
  const b: f32 = channelKind[1][1];
  const c: f32 = channelKind[1][2];
  const alpha: f32 = channelKind[1][3];
  const mut: [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>] = srgbComponentsMut(converted);
  const x: Aim<f32> = mut[0];
  const y: Aim<f32> = mut[1];
  const z: Aim<f32> = mut[2];
  const convertedAlpha: Aim<f32> = mut[3];
  const all: Lasting<Aim<f32>[]> = [x, y, z];
  const parts: [ChannelKind, ChannelKind, ChannelKind] = SRGB.CHANNEL_KINDS;
  const channelKinds2: Lasting<ChannelKind[]> = [parts[0], parts[1], parts[2]];
  const count = Math.min(all.length, 3);
  for (let i = 0; i < count; i++) {
    const channel = all[i];
    const kind = channelKinds2[i];
    const channelKinds3: Lasting<ChannelKind[]> = [kinds[0], kinds[1], kinds[2]];
    const all2: Lasting<f32[]> = [a, b, c];
    let found: boolean = false;
    for (let i2 = 0; i2 < 3; i2++) {
      if (channelKinds3[i2] === kind) {
        const x = +all2[i2];
        if (!rawEquals(x, x)) {
          found = true;
          break;
        }
      }
    }
    if (found) aim<f32>(channel, floatOf32(0x7fc00000));
  }
  const x2 = +alpha;
  if (!rawEquals(x2, x2)) aim<f32>(convertedAlpha, floatOf32(0x7fc00000));
  return converted.value;
}

/**
 * Mixes this color with another color, including the specified amount of each.
 * Implemented according to the [`color-mix()`](https://www.w3.org/TR/css-color-5/#color-mix) function.
 */
function cssColorInterpolate2<
  T extends { interpolate(p1: f32, other: T, p2: f32): T; unpremultiply(alphaMultiplier: f32): T; intoCssColor(): CssColor },
  TClass extends { readonly CHANNEL_KINDS: [ChannelKind, ChannelKind, ChannelKind]; readonly SRGB_ONLY: boolean; fromSRGB(rgb_: SRGB): T },
  OfT extends {
    fillMissingComponents(self: Gc<Ref<T>>, other: T): void;
    adjustHue(hsl: Ref<T>, other: Ref<T>, method: HueInterpolationMethod): void;
    premultiply(hsl: Ref<T>): void;
    componentsMut(self: Gc<Ref<T>>): [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>];
    tryFromCssColor(color: CssColor): T | null;
  },
>(
  self: CssColor,
  p: f32,
  other: CssColor,
  p2: f32,
  method: HueInterpolationMethod,
  clip: boolean,
  classOfT: TClass,
  ofT: OfT,
): CssColor | null {
  // System colors cannot be converted to specific color spaces at parse time
  if (
    self.kind === CssColorKind.CurrentColor ||
    self.kind === CssColorKind.System ||
    other.kind === CssColorKind.CurrentColor ||
    other.kind === CssColorKind.System
  )
    return null;
  if (self.kind === CssColorKind.LightDark || other.kind === CssColorKind.LightDark) {
    const thisLightDark: CssColor = cssColorToLightDark(self);
    const otherLightDark: CssColor = cssColorToLightDark(other);
    if (thisLightDark.kind !== CssColorKind.LightDark) unreachable();
    const { light: al, dark: ad } = thisLightDark;
    if (otherLightDark.kind !== CssColorKind.LightDark) unreachable();
    const { light: bl, dark: bd } = otherLightDark;
    const cssColor: CssColor | null = cssColorInterpolate2<T, TClass, OfT>(al.value, p, bl.value, p2, method, clip, classOfT, ofT);
    if (cssColor === null) return null;
    const light: Gc<Ref<CssColor>> = boxed<CssColor>(cssColor);
    const interpolate2: CssColor | null = cssColorInterpolate2<T, TClass, OfT>(ad.value, p, bd.value, p2, method, clip, classOfT, ofT);
    if (interpolate2 === null) return null;
    return { kind: CssColorKind.LightDark, light, dark: boxed<CssColor>(interpolate2) };
  }
  // https://drafts.csswg.org/css-color-5/#color-mix-result
  // An operand stored as `T` is not converted (`From<T> for T`), so it is mixed as written.
  const interpolationSpace: T | null = cssColorToInterpolationSpace2<T, TClass, OfT>(self, clip, classOfT, ofT);
  if (interpolationSpace === null) return null;
  const firstColor: Gc<Ref<T>> = new Ref<T>(interpolationSpace);
  const space: T | null = cssColorToInterpolationSpace2<T, TClass, OfT>(other, clip, classOfT, ofT);
  if (space === null) return null;
  const secondColor: Gc<Ref<T>> = new Ref<T>(space);
  // https://drafts.csswg.org/css-color-4/#interpolation-missing
  ofT.fillMissingComponents(firstColor, secondColor.value);
  ofT.fillMissingComponents(secondColor, firstColor.value);
  // https://www.w3.org/TR/css-color-4/#hue-interpolation
  ofT.adjustHue(firstColor, secondColor, method);
  // https://www.w3.org/TR/css-color-4/#interpolation-alpha
  ofT.premultiply(firstColor);
  ofT.premultiply(secondColor);
  // https://drafts.csswg.org/css-color-5/#color-mix-percent-norm
  let alphaMultiplier: f32 = Math.fround(+p + +p2);
  if (alphaMultiplier !== Math.fround(1)) {
    p = Math.fround(+p / +alphaMultiplier);
    p2 = Math.fround(+p2 / +alphaMultiplier);
    if (alphaMultiplier > Math.fround(1)) alphaMultiplier = Math.fround(1);
  }
  let resultColor: T = firstColor.value.interpolate(p, secondColor.value, p2);
  resultColor = resultColor.unpremultiply(alphaMultiplier);
  return resultColor.intoCssColor();
}

/**
 * Mixes this color with another color, including the specified amount of each.
 * Implemented according to the [`color-mix()`](https://www.w3.org/TR/css-color-5/#color-mix) function.
 */
function cssColorInterpolate<
  T extends { interpolate(p1: f32, other: T, p2: f32): T; unpremultiply(alphaMultiplier: f32): T; intoCssColor(): CssColor },
  TClass extends { readonly CHANNEL_KINDS: [ChannelKind, ChannelKind, ChannelKind]; readonly SRGB_ONLY: false; fromSRGB(c: SRGB): T },
  OfT extends {
    fillMissingComponents(self: Gc<Ref<T>>, other: T): void;
    premultiply(lab: Ref<T>): void;
    componentsMut(self: Gc<Ref<T>>): [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>];
    tryFromCssColor(color: CssColor): T | null;
  },
>(
  self: CssColor,
  p: f32,
  other: CssColor,
  p2: f32,
  method: HueInterpolationMethod,
  clip: boolean,
  classOfT: TClass,
  ofT: OfT,
): CssColor | null {
  // System colors cannot be converted to specific color spaces at parse time
  if (
    self.kind === CssColorKind.CurrentColor ||
    self.kind === CssColorKind.System ||
    other.kind === CssColorKind.CurrentColor ||
    other.kind === CssColorKind.System
  )
    return null;
  if (self.kind === CssColorKind.LightDark || other.kind === CssColorKind.LightDark) {
    const thisLightDark: CssColor = cssColorToLightDark(self);
    const otherLightDark: CssColor = cssColorToLightDark(other);
    if (thisLightDark.kind !== CssColorKind.LightDark) unreachable();
    const { light: al, dark: ad } = thisLightDark;
    if (otherLightDark.kind !== CssColorKind.LightDark) unreachable();
    const { light: bl, dark: bd } = otherLightDark;
    const cssColor: CssColor | null = cssColorInterpolate<T, TClass, OfT>(al.value, p, bl.value, p2, method, clip, classOfT, ofT);
    if (cssColor === null) return null;
    const light: Gc<Ref<CssColor>> = boxed<CssColor>(cssColor);
    const interpolate2: CssColor | null = cssColorInterpolate<T, TClass, OfT>(ad.value, p, bd.value, p2, method, clip, classOfT, ofT);
    if (interpolate2 === null) return null;
    return { kind: CssColorKind.LightDark, light, dark: boxed<CssColor>(interpolate2) };
  }
  // https://drafts.csswg.org/css-color-5/#color-mix-result
  // An operand stored as `T` is not converted (`From<T> for T`), so it is mixed as written.
  const interpolationSpace: T | null = cssColorToInterpolationSpace<T, TClass, OfT>(self, clip, classOfT, ofT);
  if (interpolationSpace === null) return null;
  const firstColor: Gc<Ref<T>> = new Ref<T>(interpolationSpace);
  const space: T | null = cssColorToInterpolationSpace<T, TClass, OfT>(other, clip, classOfT, ofT);
  if (space === null) return null;
  const secondColor: Gc<Ref<T>> = new Ref<T>(space);
  // https://drafts.csswg.org/css-color-4/#interpolation-missing
  ofT.fillMissingComponents(firstColor, secondColor.value);
  ofT.fillMissingComponents(secondColor, firstColor.value);
  // https://www.w3.org/TR/css-color-4/#hue-interpolation
  // https://www.w3.org/TR/css-color-4/#interpolation-alpha
  ofT.premultiply(firstColor);
  ofT.premultiply(secondColor);
  // https://drafts.csswg.org/css-color-5/#color-mix-percent-norm
  let alphaMultiplier: f32 = Math.fround(+p + +p2);
  if (alphaMultiplier !== Math.fround(1)) {
    p = Math.fround(+p / +alphaMultiplier);
    p2 = Math.fround(+p2 / +alphaMultiplier);
    if (alphaMultiplier > Math.fround(1)) alphaMultiplier = Math.fround(1);
  }
  let resultColor: T = firstColor.value.interpolate(p, secondColor.value, p2);
  resultColor = resultColor.unpremultiply(alphaMultiplier);
  return resultColor.intoCssColor();
}

/**
 * Mixes this color with another color, including the specified amount of each.
 * Implemented according to the [`color-mix()`](https://www.w3.org/TR/css-color-5/#color-mix) function.
 */
function cssColorInterpolate3<
  T extends { interpolate(p1: f32, other: T, p2: f32): T; unpremultiply(alphaMultiplier: f32): T; intoCssColor(): CssColor },
  TClass extends { readonly CHANNEL_KINDS: [ChannelKind, ChannelKind, ChannelKind]; readonly SRGB_ONLY: false; fromSRGB(c: SRGB): T },
  OfT extends {
    fillMissingComponents(self: Gc<Ref<T>>, other: T): void;
    adjustHue(lch: Ref<T>, other: Ref<T>, method: HueInterpolationMethod): void;
    premultiply(lch: Ref<T>): void;
    componentsMut(self: Gc<Ref<T>>): [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>];
    tryFromCssColor(color: CssColor): T | null;
  },
>(
  self: CssColor,
  p: f32,
  other: CssColor,
  p2: f32,
  method: HueInterpolationMethod,
  clip: boolean,
  classOfT: TClass,
  ofT: OfT,
): CssColor | null {
  // System colors cannot be converted to specific color spaces at parse time
  if (
    self.kind === CssColorKind.CurrentColor ||
    self.kind === CssColorKind.System ||
    other.kind === CssColorKind.CurrentColor ||
    other.kind === CssColorKind.System
  )
    return null;
  if (self.kind === CssColorKind.LightDark || other.kind === CssColorKind.LightDark) {
    const thisLightDark: CssColor = cssColorToLightDark(self);
    const otherLightDark: CssColor = cssColorToLightDark(other);
    if (thisLightDark.kind !== CssColorKind.LightDark) unreachable();
    const { light: al, dark: ad } = thisLightDark;
    if (otherLightDark.kind !== CssColorKind.LightDark) unreachable();
    const { light: bl, dark: bd } = otherLightDark;
    const cssColor: CssColor | null = cssColorInterpolate3<T, TClass, OfT>(al.value, p, bl.value, p2, method, clip, classOfT, ofT);
    if (cssColor === null) return null;
    const light: Gc<Ref<CssColor>> = boxed<CssColor>(cssColor);
    const interpolate2: CssColor | null = cssColorInterpolate3<T, TClass, OfT>(ad.value, p, bd.value, p2, method, clip, classOfT, ofT);
    if (interpolate2 === null) return null;
    return { kind: CssColorKind.LightDark, light, dark: boxed<CssColor>(interpolate2) };
  }
  // https://drafts.csswg.org/css-color-5/#color-mix-result
  // An operand stored as `T` is not converted (`From<T> for T`), so it is mixed as written.
  const interpolationSpace: T | null = cssColorToInterpolationSpace<T, TClass, OfT>(self, clip, classOfT, ofT);
  if (interpolationSpace === null) return null;
  const firstColor: Gc<Ref<T>> = new Ref<T>(interpolationSpace);
  const space: T | null = cssColorToInterpolationSpace<T, TClass, OfT>(other, clip, classOfT, ofT);
  if (space === null) return null;
  const secondColor: Gc<Ref<T>> = new Ref<T>(space);
  // https://drafts.csswg.org/css-color-4/#interpolation-missing
  ofT.fillMissingComponents(firstColor, secondColor.value);
  ofT.fillMissingComponents(secondColor, firstColor.value);
  // https://www.w3.org/TR/css-color-4/#hue-interpolation
  ofT.adjustHue(firstColor, secondColor, method);
  // https://www.w3.org/TR/css-color-4/#interpolation-alpha
  ofT.premultiply(firstColor);
  ofT.premultiply(secondColor);
  // https://drafts.csswg.org/css-color-5/#color-mix-percent-norm
  let alphaMultiplier: f32 = Math.fround(+p + +p2);
  if (alphaMultiplier !== Math.fround(1)) {
    p = Math.fround(+p / +alphaMultiplier);
    p2 = Math.fround(+p2 / +alphaMultiplier);
    if (alphaMultiplier > Math.fround(1)) alphaMultiplier = Math.fround(1);
  }
  let resultColor: T = firstColor.value.interpolate(p, secondColor.value, p2);
  resultColor = resultColor.unpremultiply(alphaMultiplier);
  return resultColor.intoCssColor();
}

/**
 * Mixes this color with another color, including the specified amount of each.
 * Implemented according to the [`color-mix()`](https://www.w3.org/TR/css-color-5/#color-mix) function.
 */
function cssColorInterpolate_SRGB(
  self: CssColor,
  p: f32,
  other: CssColor,
  p2: f32,
  method: HueInterpolationMethod,
  clip: boolean,
): CssColor | null {
  // System colors cannot be converted to specific color spaces at parse time
  if (
    self.kind === CssColorKind.CurrentColor ||
    self.kind === CssColorKind.System ||
    other.kind === CssColorKind.CurrentColor ||
    other.kind === CssColorKind.System
  )
    return null;
  if (self.kind === CssColorKind.LightDark || other.kind === CssColorKind.LightDark) {
    const thisLightDark: CssColor = cssColorToLightDark(self);
    const otherLightDark: CssColor = cssColorToLightDark(other);
    if (thisLightDark.kind !== CssColorKind.LightDark) unreachable();
    const { light: al, dark: ad } = thisLightDark;
    if (otherLightDark.kind !== CssColorKind.LightDark) unreachable();
    const { light: bl, dark: bd } = otherLightDark;
    const cssColor: CssColor | null = cssColorInterpolate_SRGB(al.value, p, bl.value, p2, method, clip);
    if (cssColor === null) return null;
    const light: Gc<Ref<CssColor>> = boxed<CssColor>(cssColor);
    const interpolate2: CssColor | null = cssColorInterpolate_SRGB(ad.value, p, bd.value, p2, method, clip);
    if (interpolate2 === null) return null;
    return { kind: CssColorKind.LightDark, light, dark: boxed<CssColor>(interpolate2) };
  }
  // https://drafts.csswg.org/css-color-5/#color-mix-result
  // An operand stored as `T` is not converted (`From<T> for T`), so it is mixed as written.
  const interpolationSpace: SRGB | null = cssColorToInterpolationSpace_SRGB(self, clip);
  if (interpolationSpace === null) return null;
  const firstColor: Gc<Ref<SRGB>> = new Ref<SRGB>(interpolationSpace);
  const space: SRGB | null = cssColorToInterpolationSpace_SRGB(other, clip);
  if (space === null) return null;
  const secondColor: Gc<Ref<SRGB>> = new Ref<SRGB>(space);
  // https://drafts.csswg.org/css-color-4/#interpolation-missing
  fillMissingComponents(firstColor, secondColor.value, srgbComponentsMut);
  fillMissingComponents(secondColor, firstColor.value, srgbComponentsMut);
  // https://www.w3.org/TR/css-color-4/#hue-interpolation
  // https://www.w3.org/TR/css-color-4/#interpolation-alpha
  srgbPremultiply(firstColor);
  srgbPremultiply(secondColor);
  // https://drafts.csswg.org/css-color-5/#color-mix-percent-norm
  let alphaMultiplier: f32 = Math.fround(+p + +p2);
  if (alphaMultiplier !== Math.fround(1)) {
    p = Math.fround(+p / +alphaMultiplier);
    p2 = Math.fround(+p2 / +alphaMultiplier);
    if (alphaMultiplier > Math.fround(1)) alphaMultiplier = Math.fround(1);
  }
  let resultColor: SRGB = firstColor.value.interpolate(p, secondColor.value, p2);
  resultColor = resultColor.unpremultiply(alphaMultiplier);
  return resultColor.intoCssColor();
}

/**
 * Mixes this color with another color, including the specified amount of each.
 * Implemented according to the [`color-mix()`](https://www.w3.org/TR/css-color-5/#color-mix) function.
 */
function cssColorInterpolate_SRGBLinear(
  self: CssColor,
  p: f32,
  other: CssColor,
  p2: f32,
  method: HueInterpolationMethod,
  clip: boolean,
): CssColor | null {
  // System colors cannot be converted to specific color spaces at parse time
  if (
    self.kind === CssColorKind.CurrentColor ||
    self.kind === CssColorKind.System ||
    other.kind === CssColorKind.CurrentColor ||
    other.kind === CssColorKind.System
  )
    return null;
  if (self.kind === CssColorKind.LightDark || other.kind === CssColorKind.LightDark) {
    const thisLightDark: CssColor = cssColorToLightDark(self);
    const otherLightDark: CssColor = cssColorToLightDark(other);
    if (thisLightDark.kind !== CssColorKind.LightDark) unreachable();
    const { light: al, dark: ad } = thisLightDark;
    if (otherLightDark.kind !== CssColorKind.LightDark) unreachable();
    const { light: bl, dark: bd } = otherLightDark;
    const cssColor: CssColor | null = cssColorInterpolate_SRGBLinear(al.value, p, bl.value, p2, method, clip);
    if (cssColor === null) return null;
    const light: Gc<Ref<CssColor>> = boxed<CssColor>(cssColor);
    const interpolate2: CssColor | null = cssColorInterpolate_SRGBLinear(ad.value, p, bd.value, p2, method, clip);
    if (interpolate2 === null) return null;
    return { kind: CssColorKind.LightDark, light, dark: boxed<CssColor>(interpolate2) };
  }
  // https://drafts.csswg.org/css-color-5/#color-mix-result
  // An operand stored as `T` is not converted (`From<T> for T`), so it is mixed as written.
  const interpolationSpace: SRGBLinear | null = cssColorToInterpolationSpace2<SRGBLinear, typeof SRGBLinear, typeof OfSRGBLinear>(
    self,
    clip,
    SRGBLinear,
    OfSRGBLinear,
  );
  if (interpolationSpace === null) return null;
  const firstColor: Gc<Ref<SRGBLinear>> = new Ref<SRGBLinear>(interpolationSpace);
  const space: SRGBLinear | null = cssColorToInterpolationSpace2<SRGBLinear, typeof SRGBLinear, typeof OfSRGBLinear>(
    other,
    clip,
    SRGBLinear,
    OfSRGBLinear,
  );
  if (space === null) return null;
  const secondColor: Gc<Ref<SRGBLinear>> = new Ref<SRGBLinear>(space);
  // https://drafts.csswg.org/css-color-4/#interpolation-missing
  fillMissingComponents(firstColor, secondColor.value, srgbLinearComponentsMut);
  fillMissingComponents(secondColor, firstColor.value, srgbLinearComponentsMut);
  // https://www.w3.org/TR/css-color-4/#hue-interpolation
  // https://www.w3.org/TR/css-color-4/#interpolation-alpha
  srgbLinearPremultiply(firstColor);
  srgbLinearPremultiply(secondColor);
  // https://drafts.csswg.org/css-color-5/#color-mix-percent-norm
  let alphaMultiplier: f32 = Math.fround(+p + +p2);
  if (alphaMultiplier !== Math.fround(1)) {
    p = Math.fround(+p / +alphaMultiplier);
    p2 = Math.fround(+p2 / +alphaMultiplier);
    if (alphaMultiplier > Math.fround(1)) alphaMultiplier = Math.fround(1);
  }
  let resultColor: SRGBLinear = firstColor.value.interpolate(p, secondColor.value, p2);
  resultColor = resultColor.unpremultiply(alphaMultiplier);
  return resultColor.intoCssColor();
}

export function cssColorHash(self: CssColor, hasher: Pinned<Wyhash>): void {
  // Hash the discriminant + the active variant's f32 components explicitly;
  // never reinterpret a `repr(Rust)` enum as raw bytes (unspecified layout /
  // padding → UB and non-deterministic hashes).
  switch (self.kind) {
    case CssColorKind.CurrentColor:
      hasher.update(bytesOf32(0));
      return;
    case CssColorKind.Rgba: {
      const rgba = self.value;
      hasher.update(bytesOf32(1));
      hasher.update(fourBytes(rgba.red, rgba.green, rgba.blue, rgba.alpha));
      return;
    }
    case CssColorKind.Lab: {
      const lab = self.value;
      hasher.update(bytesOf32(2));
      hashComponents(hasher, labColorOrdinal(lab.value), labColorComponents(lab.value));
      return;
    }
    case CssColorKind.Predefined: {
      const p = self.value;
      hasher.update(bytesOf32(3));
      hashComponents(hasher, predefinedColorOrdinal(p.value), predefinedColorComponents(p.value));
      return;
    }
    case CssColorKind.Float: {
      const fl = self.value;
      hasher.update(bytesOf32(4));
      hashComponents(hasher, floatColorOrdinal(fl.value), floatColorComponents(fl.value));
      return;
    }
    case CssColorKind.LightDark: {
      const { light, dark } = self;
      hasher.update(bytesOf32(5));
      cssColorHash(light.value, hasher);
      cssColorHash(dark.value, hasher);
      return;
    }
    case CssColorKind.System: {
      const sys = self.value;
      hasher.update(bytesOf32(6));
      hasher.update(bytesOf32(sys));
      return;
    }
  }
}

function hashComponents(hasher: Pinned<Wyhash>, tag: u32, given: [f32, f32, f32, f32]): void {
  "use inline";
  const [a, b, c, alpha] = given;
  hasher.update(bytesOf32(tag));
  hasher.update(bytesOf32(bitsOf32(a)));
  hasher.update(bytesOf32(bitsOf32(b)));
  hasher.update(bytesOf32(bitsOf32(c)));
  hasher.update(bytesOf32(bitsOf32(alpha)));
}

export function cssColorToCssToCss(self: CssColor, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return cssColorToCss(self, dest);
}

function takeLightFreeDark(light: Gc<Ref<CssColor>>, dark: Gc<Ref<CssColor>>): Gc<Ref<CssColor>> {
  return light;
}

function takeDarkFreeLight(light: Gc<Ref<CssColor>>, dark: Gc<Ref<CssColor>>): Gc<Ref<CssColor>> {
  return dark;
}

export function colorFallbackKindLowest(self: ColorFallbackKind): ColorFallbackKind {
  return isolateLowestOneU8(self) & 15;
}

function colorFallbackKindHighest(self: ColorFallbackKind): ColorFallbackKind {
  "use inline";
  if (self === 0) return 0;
  const zeroes = (7 - (Math.clz32(self) - 24)) >>> 0;
  return (1 << zeroes) & 255 & 15;
}

function colorFallbackKindAndBelow(self: ColorFallbackKind): ColorFallbackKind {
  "use inline";
  if (self === 0) return 0;
  return self | ((self - 1) & 255 & 15);
}

export function colorFallbackKindSupportsCondition(self: ColorFallbackKind): SupportsCondition {
  let s: Bytes;
  if (self === COLOR_FALLBACK_KIND_P3) s = letters("color(display-p3 0 0 0)");
  else if (self === COLOR_FALLBACK_KIND_LAB) s = letters("lab(0% 0 0)");
  else unreachable();
  return { kind: SupportsConditionKind.Declaration, value: new Declaration({ kind: PropertyIdKind.Color }, s) };
}

/** Channels of one kind are [analogous](https://drafts.csswg.org/css-color-4/#analogous-components). */
const enum ChannelKind {
  Red,
  Green,
  Blue,
  Lightness,
  Colorfulness,
  Hue,
  OpponentA,
  OpponentB,
  Whiteness,
  Blackness,
}

function channels<Self, SelfClass extends { readonly CHANNEL_NAMES: [Bytes, Bytes, Bytes] }>(
  self: Self,
  classOfSelf: SelfClass,
): [Bytes, Bytes, Bytes] {
  return classOfSelf.CHANNEL_NAMES;
}

function types<Self, SelfClass extends { readonly CHANNEL_TYPES: [u8, u8, u8] }>(
  self: Self,
  classOfSelf: SelfClass,
): [ChannelType, ChannelType, ChannelType] {
  return classOfSelf.CHANNEL_TYPES;
}

function hasMissing<Self extends { components(): [f32, f32, f32, f32] }>(self: Self): boolean {
  const components: [f32, f32, f32, f32] = self.components();
  const a: f32 = components[0];
  const b: f32 = components[1];
  const c: f32 = components[2];
  const alpha: f32 = components[3];
  const x = +a;
  if (!rawEquals(x, x)) return true;
  const x2 = +b;
  if (!rawEquals(x2, x2)) return true;
  const x3 = +c;
  if (!rawEquals(x3, x3)) return true;
  const x4 = +alpha;
  return !rawEquals(x4, x4);
}

function resolveMissing<Self>(self: Self, componentsMut: (self: Gc<Ref<Self>>) => [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>]): Self {
  const result: Gc<Ref<Self>> = new Ref<Self>(self);
  const [a, b, c, alpha] = componentsMut(result);
  const aimed2 = +aimed<f32>(a);
  if (!rawEquals(aimed2, aimed2)) aim<f32>(a, Math.fround(0));
  const aimed3 = +aimed<f32>(b);
  if (!rawEquals(aimed3, aimed3)) aim<f32>(b, Math.fround(0));
  const aimed4 = +aimed<f32>(c);
  if (!rawEquals(aimed4, aimed4)) aim<f32>(c, Math.fround(0));
  const aimed5 = +aimed<f32>(alpha);
  if (!rawEquals(aimed5, aimed5)) aim<f32>(alpha, Math.fround(0));
  return result.value;
}

function resolve(self: SRGB): SRGB {
  "use inline";
  let resolved = resolveMissing<SRGB>(self, srgbComponentsMut);
  if (!resolved.inGamut()) resolved = mapGamut(resolved);
  return resolved;
}

function fromLabColor<
  Self,
  TClass extends { fromLAB(c: LAB): Self; fromLCH(c: LCH): Self; fromOKLAB(c: OKLAB): Self; fromOKLCH(c: OKLCH): Self },
>(c: LABColor, classOfT: TClass): Self {
  return labColorConvertTo<Self, TClass>(c, classOfT);
}

function fromLabColor_LAB(c: LABColor): LAB {
  return labColorConvertTo_LAB(c);
}

function fromLabColor_LCH(c: LABColor): LCH {
  return labColorConvertTo_LCH(c);
}

function fromLabColor_OKLAB(c: LABColor): OKLAB {
  return labColorConvertTo_OKLAB(c);
}

function fromLabColor_OKLCH(c: LABColor): OKLCH {
  return labColorConvertTo_OKLCH(c);
}

function fromPredefinedColor_A98(c: PredefinedColor): A98 {
  return predefinedColorConvertTo_A98(c);
}

function fromPredefinedColor<
  Self,
  TClass extends {
    fromSRGB(rgb_: SRGB): Self;
    fromSRGBLinear(c: SRGBLinear): Self;
    fromP3(c: P3): Self;
    fromA98(c: A98): Self;
    fromProPhoto(c: ProPhoto): Self;
    fromRec2020(c: Rec2020): Self;
    fromXYZd50(c: XYZd50): Self;
    fromXYZd65(c: XYZd65): Self;
  },
>(c: PredefinedColor, classOfT: TClass): Self {
  return predefinedColorConvertTo<Self, TClass>(c, classOfT);
}

function fromPredefinedColor_P3(c: PredefinedColor): P3 {
  return predefinedColorConvertTo_P3(c);
}

function fromPredefinedColor_ProPhoto(c: PredefinedColor): ProPhoto {
  return predefinedColorConvertTo_ProPhoto(c);
}

function fromPredefinedColor_Rec2020(c: PredefinedColor): Rec2020 {
  return predefinedColorConvertTo_Rec2020(c);
}

function fromPredefinedColor_SRGB(c: PredefinedColor): SRGB {
  return predefinedColorConvertTo_SRGB(c);
}

function fromPredefinedColor_SRGBLinear(c: PredefinedColor): SRGBLinear {
  return predefinedColorConvertTo_SRGBLinear(c);
}

function fromPredefinedColor_XYZd50(c: PredefinedColor): XYZd50 {
  return predefinedColorConvertTo_XYZd50(c);
}

function fromPredefinedColor_XYZd65(c: PredefinedColor): XYZd65 {
  return predefinedColorConvertTo_XYZd65(c);
}

function fromFloatColor<Self, TClass extends { fromSRGB(c: SRGB): Self; fromHSL(c: HSL): Self; fromHWB(c: HWB): Self }>(
  c: FloatColor,
  classOfT: TClass,
): Self {
  return floatColorConvertTo<Self, TClass>(c, classOfT);
}

function fromFloatColor_HSL(c: FloatColor): HSL {
  "use inline";
  return floatColorConvertTo_HSL(c);
}

function fromFloatColor_HWB(c: FloatColor): HWB {
  "use inline";
  return floatColorConvertTo_HWB(c);
}

function fromFloatColor_LCH(c: FloatColor): LCH {
  "use inline";
  return floatColorConvertTo_LCH(c);
}

function fromFloatColor_SRGB(c: FloatColor): SRGB {
  "use inline";
  return floatColorConvertTo_SRGB(c);
}

function fromRgba<Self, SelfClass extends { fromSRGB(c: SRGB): Self }>(rgba: RGBA, classOfSelf: SelfClass): Self {
  return classOfSelf.fromSRGB(rgba.intoSrgb());
}

function fromRgba_SRGB(rgba: RGBA): SRGB {
  return rgba.intoSrgb();
}

export function tryFromCssColor<
  Self,
  OfSelf extends {
    fromRgba(rgba: RGBA): Self;
    fromLabColor(c: LABColor): Self;
    fromPredefinedColor(c: PredefinedColor): Self;
    fromFloatColor(c: FloatColor): Self;
  },
>(color: CssColor, ofSelf: OfSelf): Self | null {
  switch (color.kind) {
    case CssColorKind.Rgba: {
      const rgba = color.value;
      return ofSelf.fromRgba(rgba);
    }
    case CssColorKind.Lab: {
      const lab = color.value;
      return ofSelf.fromLabColor(lab.value);
    }
    case CssColorKind.Predefined:
      return ofSelf.fromPredefinedColor(color.value.value);
    case CssColorKind.Float:
      return ofSelf.fromFloatColor(color.value.value);
    case CssColorKind.CurrentColor:
    case CssColorKind.LightDark:
    case CssColorKind.System:
      return null;
  }
}

function fillMissingComponents<Self extends { components(): [f32, f32, f32, f32] }>(
  self: Gc<Ref<Self>>,
  other: Self,
  componentsMut: (self: Gc<Ref<Self>>) => [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>],
): void {
  const [oa, ob, oc, oalpha] = other.components();
  const [a, b, c, alpha] = componentsMut(self);
  const aimed2 = +aimed<f32>(a);
  if (!rawEquals(aimed2, aimed2)) aim<f32>(a, oa);
  const aimed3 = +aimed<f32>(b);
  if (!rawEquals(aimed3, aimed3)) aim<f32>(b, ob);
  const aimed4 = +aimed<f32>(c);
  if (!rawEquals(aimed4, aimed4)) aim<f32>(c, oc);
  const aimed5 = +aimed<f32>(alpha);
  if (!rawEquals(aimed5, aimed5)) aim<f32>(alpha, oalpha);
}

function lerpComponents<T_ extends { components(): [f32, f32, f32, f32] }>(this_: T_, p: f32, other: T_, p2: f32): [f32, f32, f32, f32] {
  const [a, b, c, al] = this_.components();
  const [otherComponentsA, otherComponentsB, otherComponentsC, otherComponentsAl] = other.components();
  return [
    Math.fround(+Math.fround(+a * +p) + +Math.fround(+otherComponentsA * +p2)),
    Math.fround(+Math.fround(+b * +p) + +Math.fround(+otherComponentsB * +p2)),
    Math.fround(+Math.fround(+c * +p) + +Math.fround(+otherComponentsC * +p2)),
    Math.fround(+Math.fround(+al * +p) + +Math.fround(+otherComponentsAl * +p2)),
  ];
}

/** A missing channel (`none`, NaN) equals a missing channel. */
function channelEq(a: f32, b: f32): boolean {
  "use inline";
  if (a === b) return true;
  const x = +a;
  return !rawEquals(x, x) && holdsFor(+b, it => !rawEquals(it, it));
}

/** Whether a channel is `none` or in 0..=1, with room for the noise of a conversion. */
function isNearlyUnit(value: f32): boolean {
  "use inline";
  // 0.03 of an 8-bit step.
  const x = +value;
  return !rawEquals(x, x) || (value >= Math.fround(-TOLERANCE) && value <= Math.fround(+Math.fround(1) + +TOLERANCE));
}

const TOLERANCE: f32 = Math.fround(0.0001);

function parseColorFunction(location: SourceLocation, function_: Bytes, input: Pinned<Parser>): CssColor {
  const parser = pinned(ComponentParser.new(true));
  if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("lab"))) {
    return parseLab<LAB, typeof LAB, typeof OfLAB>(
      input,
      parser,
      Math.fround(100),
      Math.fround(125),
      (l: f32, a: f32, b: f32, alpha: f32): LABColor => ({ kind: LABColorKind.Lab, value: new LAB(l, a, b, alpha) }),
      LAB,
      OfLAB,
    );
  }
  if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("oklab"))) {
    return parseLab<OKLAB, typeof OKLAB, typeof OfOKLAB>(
      input,
      parser,
      Math.fround(1),
      Math.fround(0.4),
      (l: f32, a: f32, b: f32, alpha: f32): LABColor => ({ kind: LABColorKind.Oklab, value: new OKLAB(l, a, b, alpha) }),
      OKLAB,
      OfOKLAB,
    );
  }
  if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("lch"))) {
    return parseLch<LCH, typeof LCH, typeof OfLCH>(
      input,
      parser,
      Math.fround(100),
      Math.fround(150),
      (l: f32, c: f32, h: f32, alpha: f32): LABColor => ({ kind: LABColorKind.Lch, value: new LCH(l, c, h, alpha) }),
      LCH,
      OfLCH,
    );
  }
  if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("oklch"))) {
    return parseLch<OKLCH, typeof OKLCH, typeof OfOKLCH>(
      input,
      parser,
      Math.fround(1),
      Math.fround(0.4),
      (l: f32, c: f32, h: f32, alpha: f32): LABColor => ({ kind: LABColorKind.Oklch, value: new OKLCH(l, c, h, alpha) }),
      OKLCH,
      OfOKLCH,
    );
  }
  if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("color"))) return parsePredefined(input, parser);
  if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("hsl")) || eqlCaseInsensitiveAsciiCheckLength(function_, letters("hsla")))
    return parseHslHwb<HSL, typeof HSL, typeof OfHSL>(
      input,
      parser,
      true,
      (h: f32, s: f32, l: f32, alpha: f32): CssColor => new HSL(h, s, l, alpha).intoCssColor(),
      HSL,
      OfHSL,
    );
  if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("hwb")))
    return parseHslHwb<HWB, typeof HWB, typeof OfHWB>(
      input,
      parser,
      false,
      (h: f32, w: f32, b: f32, alpha: f32): CssColor => new HWB(h, w, b, alpha).intoCssColor(),
      HWB,
      OfHWB,
    );
  if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("rgb")) || eqlCaseInsensitiveAsciiCheckLength(function_, letters("rgba")))
    return parseRgb(input, parser);
  if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("color-mix"))) return input.parseNestedBlock<CssColor>(parseColorMix);
  if (eqlCaseInsensitiveAsciiCheckLength(function_, letters("light-dark"))) {
    return input.parseNestedBlock<CssColor>((i: Pinned<Parser>): CssColor => {
      const v: CssColor = cssColorParse(i);
      const light: Gc<Ref<CssColor>> = v.kind === CssColorKind.LightDark ? takeLightFreeDark(v.light, v.dark) : boxed<CssColor>(v);
      const light2: Gc<Ref<CssColor>> = light;
      i.expectComma();
      const v2: CssColor = cssColorParse(i);
      const dark: Gc<Ref<CssColor>> = v2.kind === CssColorKind.LightDark ? takeDarkFreeLight(v2.light, v2.dark) : boxed<CssColor>(v2);
      const dark2: Gc<Ref<CssColor>> = dark;
      return { kind: CssColorKind.LightDark, light: light2, dark: dark2 };
    });
  }
  throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: function_ }));
}

/**
 * The channels of an `rgb()` / `rgba()` call, up to but not including the
 * alpha: 0..=255 in the legacy comma syntax, otherwise 0..=1 (NaN for `none`).
 */
class RgbComponents implements Value {
  constructor(
    readonly r: f32,
    readonly g: f32,
    readonly b: f32,
    /** `rgb(0, 0, 0, 0.5)`: the alpha that follows is comma-separated too. */
    readonly isLegacy: boolean,
  ) {}
}

export function parseRgbComponents(input: Pinned<Parser>, parser: Pinned<ComponentParser>): RgbComponents {
  const from = parser.from;
  if (from !== null) from.scale = [Math.fround(255), Math.fround(255), Math.fround(255)];
  const red = parser.parseNumberOrPercentage(input);
  let isLegacySyntax: boolean =
    parser.from === null && holdsFor(+numberOrPercentageUnitValue(red, Math.fround(255)), unitValue2 => rawEquals(unitValue2, unitValue2));
  if (isLegacySyntax) {
    let result: true | ThrownParseErrorParserError;
    try {
      input.tryParseAParserVoid(i => {
        i.expectComma();
      });
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      result = e;
    }
    isLegacySyntax = !(result instanceof ThrownParseErrorParserError);
  }
  let r: f32;
  let g: f32;
  let b: f32;
  if (isLegacySyntax) {
    if (red.kind === NumberOrPercentageKind.Number) {
      const r2 = Math.fround(numberClamp(+Math.fround(numberRound(+red.value)), +Math.fround(0), +Math.fround(255)));
      const g2 = Math.fround(numberClamp(+Math.fround(numberRound(+parser.parseNumber(input))), +Math.fround(0), +Math.fround(255)));
      input.expectComma();
      const b2 = Math.fround(numberClamp(+Math.fround(numberRound(+parser.parseNumber(input))), +Math.fround(0), +Math.fround(255)));
      r = r2;
      g = g2;
      b = b2;
    } else {
      const r2 = Math.fround(
        numberClamp(+Math.fround(numberRound(+Math.fround(+red.unitValue * +Math.fround(255)))), +Math.fround(0), +Math.fround(255)),
      );
      const g2 = Math.fround(
        numberClamp(
          +Math.fround(numberRound(+Math.fround(+parser.parsePercentage(input) * +Math.fround(255)))),
          +Math.fround(0),
          +Math.fround(255),
        ),
      );
      input.expectComma();
      const b2 = Math.fround(
        numberClamp(
          +Math.fround(numberRound(+Math.fround(+parser.parsePercentage(input) * +Math.fround(255)))),
          +Math.fround(0),
          +Math.fround(255),
        ),
      );
      r = r2;
      g = g2;
      b = b2;
    }
  } else {
    const green = parser.parseNumberOrPercentage(input);
    const blue = parser.parseNumberOrPercentage(input);
    const unitValue =
      red.kind === NumberOrPercentageKind.Number ? Math.fround(+Math.fround(numberRound(+red.value)) / +Math.fround(255)) : red.unitValue;
    const clampUnit = parser.clampUnit(input, unitValue);
    const greenUnitValue =
      green.kind === NumberOrPercentageKind.Number
        ? Math.fround(+Math.fround(numberRound(+green.value)) / +Math.fround(255))
        : green.unitValue;
    const parserClampUnit = parser.clampUnit(input, greenUnitValue);
    const blueUnitValue =
      blue.kind === NumberOrPercentageKind.Number
        ? Math.fround(+Math.fround(numberRound(+blue.value)) / +Math.fround(255))
        : blue.unitValue;
    r = clampUnit;
    g = parserClampUnit;
    b = parser.clampUnit(input, blueUnitValue);
  }
  if (isLegacySyntax) {
    const x = +g;
    if (!rawEquals(x, x) || holdsFor(+b, it => !rawEquals(it, it))) {
      throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
    }
  }
  return new RgbComponents(r, g, b, isLegacySyntax);
}

function mapGamut(color: SRGB): SRGB {
  // https://www.w3.org/TR/css-color-4/#binsearch
  let current = OKLCH.fromSRGB(color);
  // If lightness is >= 100%, return pure white.
  if (Math.fround(numberAbs(+Math.fround(+current.l - +Math.fround(1)))) < EPSILON || current.l > Math.fround(1)) {
    const oklch = new OKLCH(/* l */ Math.fround(1), /* c */ Math.fround(0), Math.fround(0), current.alpha);
    return SRGB.fromOKLCH(oklch);
  }
  // If lightness <= 0%, return pure black.
  if (current.l < EPSILON) {
    const oklch = new OKLCH(/* l */ Math.fround(0), /* c */ Math.fround(0), Math.fround(0), current.alpha);
    return SRGB.fromOKLCH(oklch);
  }
  // Per CSS Color 4, if clipping the origin is already within the JND, use
  // the clip directly. Without this, colors sitting essentially on the gamut
  // boundary (e.g. sRGB blue) get desaturated by the chroma search below.
  const clipped = SRGB.fromOKLCH(current).clip();
  if (deltaEok(clipped, current) < JND) return clipped;
  let min = Math.fround(0);
  let max = current.c;
  while (Math.fround(+max - +min) > EPSILON) {
    const chroma = Math.fround(+Math.fround(+min + +max) / +Math.fround(2));
    current = current.withC(chroma);
    const converted = SRGB.fromOKLCH(current);
    if (converted.inGamut()) {
      min = chroma;
      continue;
    }
    const clipped = converted.clip();
    const deltaE = deltaEok(clipped, current);
    if (deltaE < JND) return clipped;
    max = chroma;
  }
  return SRGB.fromOKLCH(current);
}

const JND: f32 = Math.fround(0.02);

const EPSILON: f32 = Math.fround(0.00001);

function deltaEok(a_: SRGB, b_: OKLCH): f32 {
  // https://www.w3.org/TR/css-color-4/#color-difference-OK
  const a = OKLAB.fromSRGB(a_);
  const b = OKLAB.fromOKLCH(b_);
  const deltaL = Math.fround(+a.l - +b.l);
  const deltaA = Math.fround(+a.a - +b.a);
  const deltaB = Math.fround(+a.b - +b.b);
  return Math.fround(
    Math.sqrt(
      +Math.fround(
        +Math.fround(+Math.fround(numberPowi(+deltaL, 2)) + +Math.fround(numberPowi(+deltaA, 2))) + +Math.fround(numberPowi(+deltaB, 2)),
      ),
    ),
  );
}

/** `lBasis` and `abBasis` are the numbers that `100%` stands for. */
function parseLab<
  T_ extends { components(): [f32, f32, f32, f32] },
  TClass extends {
    readonly SRGB_ONLY: false;
    fromSRGB(c: SRGB): T_;
    readonly CHANNEL_NAMES: [Bytes, Bytes, Bytes];
    readonly CHANNEL_TYPES: [u8, u8, u8];
  },
  OfT extends { resolveMissing(self: T_): T_; tryFromCssColor(color: CssColor): T_ | null },
>(
  input: Pinned<Parser>,
  parser: Pinned<ComponentParser>,
  lBasis: f32,
  abBasis: f32,
  func: (a: f32, b: f32, c: f32, d: f32) => LABColor,
  classOfT: TClass,
  ofT: OfT,
): CssColor {
  // https://www.w3.org/TR/css-color-4/#funcdef-lab
  return input.parseNestedBlock(i =>
    parser.parseRelative<T_, TClass, OfT>(
      i,
      (i2, p) => {
        const from = p.from;
        if (from !== null) from.scale = [lBasis, from.scale[1], from.scale[2]];
        // f32::max() does not propagate NaN, so use clamp for now until f32::maximum() is stable.
        const l = numberOrPercentageUnitValue(p.parseNumberOrPercentage(i2), lBasis);
        const l2 = Math.fround(numberClamp(+l, +Math.fround(0), +floatOf32(0x7f7fffff)));
        const a = numberOrPercentageNumber(p.parseNumberOrPercentage(i2), abBasis);
        const b = numberOrPercentageNumber(p.parseNumberOrPercentage(i2), abBasis);
        const alpha = parseAlpha(i2, p);
        const lab = func(l2, a, b, alpha);
        return { kind: CssColorKind.Lab, value: boxed<LABColor>(lab) };
      },
      classOfT,
      ofT,
    ),
  );
}

/** `lBasis` and `cBasis` are the numbers that `100%` stands for. */
function parseLch<
  T_ extends { components(): [f32, f32, f32, f32] },
  TClass extends {
    readonly SRGB_ONLY: false;
    fromSRGB(c: SRGB): T_;
    readonly CHANNEL_NAMES: [Bytes, Bytes, Bytes];
    readonly CHANNEL_TYPES: [u8, u8, u8];
  },
  OfT extends { resolveMissing(self: T_): T_; tryFromCssColor(color: CssColor): T_ | null },
>(
  input: Pinned<Parser>,
  parser: Pinned<ComponentParser>,
  lBasis: f32,
  cBasis: f32,
  func: (a: f32, b: f32, c: f32, d: f32) => LABColor,
  classOfT: TClass,
  ofT: OfT,
): CssColor {
  return input.parseNestedBlock(i =>
    parser.parseRelative<T_, TClass, OfT>(
      i,
      (i2, p) => {
        const from = p.from;
        if (from !== null) {
          from.scale = [lBasis, from.scale[1], from.scale[2]];
          const ref = new Ref<f32>(from.components[2]);
          constrainHue(ref);
          from.components = [from.components[0], from.components[1], ref.value, from.components[3]];
        }
        const l = numberOrPercentageUnitValue(p.parseNumberOrPercentage(i2), lBasis);
        const l2 = Math.fround(numberClamp(+l, +Math.fround(0), +floatOf32(0x7f7fffff)));
        const c = numberOrPercentageNumber(p.parseNumberOrPercentage(i2), cBasis);
        const c2 = Math.fround(numberClamp(+c, +Math.fround(0), +floatOf32(0x7f7fffff)));
        const h = parseAngleOrNumber(i2, p);
        const alpha = parseAlpha(i2, p);
        const lab = func(l2, c2, h, alpha);
        return { kind: CssColorKind.Lab, value: boxed<LABColor>(lab) };
      },
      classOfT,
      ofT,
    ),
  );
}

/**
 * Parses the hsl() and hwb() functions.
 * The results of this function are stored as floating point if there are any `none` components.
 * https://drafts.csswg.org/css-color-4/#the-hsl-notation
 */
function parseHslHwb<
  T_ extends { components(): [f32, f32, f32, f32] },
  TClass extends {
    readonly SRGB_ONLY: boolean;
    fromSRGB(rgb_: SRGB): T_;
    readonly CHANNEL_NAMES: [Bytes, Bytes, Bytes];
    readonly CHANNEL_TYPES: [u8, u8, u8];
  },
  OfSelf extends { resolveMissing(self: T_): T_; tryFromCssColor(color: CssColor): T_ | null },
>(
  input: Pinned<Parser>,
  parser: Pinned<ComponentParser>,
  allowsLegacy: boolean,
  func: (a: f32, b: f32, c: f32, d: f32) => CssColor,
  classOfT: TClass,
  ofSelf: OfSelf,
): CssColor {
  return input.parseNestedBlock(i =>
    parser.parseRelative_2<T_, CssColor, TClass, OfSelf>(
      i,
      (i2, p) => {
        const [h, a, b, isLegacy] = parseHslHwbComponents(i2, p, allowsLegacy);
        const alpha = isLegacy ? parseLegacyAlpha(i2, p) : parseAlpha(i2, p);
        return func(h, a, b, alpha);
      },
      classOfT,
      ofSelf,
      cssColorLightDarkOwnedLightDarkOwned,
    ),
  );
}

export function parseHslHwbComponents(
  input: Pinned<Parser>,
  parser: Pinned<ComponentParser>,
  allowsLegacy: boolean,
): [f32, f32, f32, boolean] {
  const from = parser.from;
  if (from !== null) {
    from.scale = [Math.fround(1), Math.fround(100), Math.fround(100)];
    const ref = new Ref<f32>(from.components[0]);
    constrainHue(ref);
    from.components = [ref.value, from.components[1], from.components[2], from.components[3]];
  }
  const h = parseAngleOrNumber(input, parser);
  let isLegacySyntax: boolean = allowsLegacy && parser.from === null && holdsFor(+h, it => rawEquals(it, it));
  if (isLegacySyntax) {
    let result: true | ThrownParseErrorParserError;
    try {
      input.tryParseAParserVoid(i => {
        i.expectComma();
      });
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      result = e;
    }
    isLegacySyntax = !(result instanceof ThrownParseErrorParserError);
  }
  const unitValue = isLegacySyntax
    ? parser.parsePercentage(input)
    : numberOrPercentageUnitValue(parser.parseNumberOrPercentage(input), Math.fround(100));
  const a = parser.clampUnit(input, unitValue);
  if (isLegacySyntax) input.expectComma();
  // The legacy syntax takes no number: `hsl(120, 50, 40)` is invalid.
  const unitValue2 = isLegacySyntax
    ? parser.parsePercentage(input)
    : numberOrPercentageUnitValue(parser.parseNumberOrPercentage(input), Math.fround(100));
  const b = parser.clampUnit(input, unitValue2);
  if (isLegacySyntax) {
    const x = +a;
    if (!rawEquals(x, x) || holdsFor(+b, it => !rawEquals(it, it))) {
      throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
    }
  }
  return [h, a, b, isLegacySyntax];
}

function parseAngleOrNumber(input: Pinned<Parser>, parser: Pinned<ComponentParser>): f32 {
  if (parser.parseNone(input)) return floatOf32(0x7fc00000);
  const angleOrNumber: AngleOrNumber = parser.parseAngleOrNumber(input);
  let hue: f32 = angleOrNumber.kind === AngleOrNumberKind.Number ? angleOrNumber.value : angleOrNumber.degrees;
  // https://drafts.csswg.org/css-color-4/#example-hue-normalization
  return numberIsFinite(+hue) ? hue : Math.fround(0);
}

function parseRgb(input: Pinned<Parser>, parser: Pinned<ComponentParser>): CssColor {
  // https://drafts.csswg.org/css-color-4/#rgb-functions
  return input.parseNestedBlock((i: Pinned<Parser>): CssColor =>
    parser.parseRelativeSRGB(
      i,
      (i2, p): CssColor => {
        const rgbComponents = parseRgbComponents(i2, p);
        const r = rgbComponents.r;
        const g = rgbComponents.g;
        const b = rgbComponents.b;
        const isLegacy = rgbComponents.isLegacy;
        const alpha = isLegacy ? parseLegacyAlpha(i2, p) : parseAlpha(i2, p);
        const x = +r;
        if (rawEquals(x, x)) {
          const x2 = +g;
          if (rawEquals(x2, x2)) {
            const x = +b;
            if (rawEquals(x, x)) {
              const x2 = +alpha;
              if (rawEquals(x2, x2)) {
                if (isLegacy) return { kind: CssColorKind.Rgba, value: RGBA.new(u8OfFloat(+r), u8OfFloat(+g), u8OfFloat(+b), alpha) };
                return { kind: CssColorKind.Rgba, value: RGBA.fromFloats(r, g, b, alpha) };
              }
            }
          }
        }
        return { kind: CssColorKind.Float, value: boxed<FloatColor>({ kind: FloatColorKind.Rgb, value: new SRGB(r, g, b, alpha) }) };
      },
      cssColorLightDarkOwnedLightDarkOwned,
    ),
  );
}

function parseLegacyAlpha(input: Pinned<Parser>, parser: Pinned<ComponentParser>): f32 {
  if (!input.isExhausted()) {
    input.expectComma();
    return Math.fround(numberClamp(+parseNumberOrPercentage(input, parser), +Math.fround(0), +Math.fround(1)));
  }
  return Math.fround(1);
}

function parseAlpha(input: Pinned<Parser>, parser: Pinned<ComponentParser>): f32 {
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
  if (!(result instanceof ThrownParseErrorParserError))
    return Math.fround(numberClamp(+parseNumberOrPercentage(input, parser), +Math.fround(0), +Math.fround(1)));
  // A relative color without an alpha takes the alpha of its origin.
  const relativeComponentParser = parser.from;
  return relativeComponentParser !== null ? relativeComponentParser.components[3] : Math.fround(1);
}

function parseNumberOrPercentage(input: Pinned<Parser>, parser: Pinned<ComponentParser>): f32 {
  "use inline";
  return numberOrPercentageUnitValue(parser.parseNumberOrPercentage(input), Math.fround(1));
}

/** A color in the [`a98-rgb`](https://www.w3.org/TR/css-color-4/#predefined-a98-rgb) color space. */
class A98 implements Value {
  constructor(
    readonly r: f32,
    readonly g: f32,
    readonly b: f32,
    readonly alpha: f32,
  ) {}

  withR(value: f32): A98 {
    "use inline";
    return new A98(/* r */ value, this.g, this.b, this.alpha);
  }

  withG(value: f32): A98 {
    "use inline";
    return new A98(this.r, /* g */ value, this.b, this.alpha);
  }

  withB(value: f32): A98 {
    "use inline";
    return new A98(this.r, this.g, /* b */ value, this.alpha);
  }

  withAlpha(value: f32): A98 {
    "use inline";
    return new A98(this.r, this.g, this.b, /* alpha */ value);
  }

  static get CHANNEL_NAMES(): [Bytes, Bytes, Bytes] {
    return A98_CHANNEL_NAMES;
  }

  static get CHANNEL_TYPES(): [u8, u8, u8] {
    return A98_CHANNEL_TYPES;
  }

  static fromHSL(c: HSL): A98 {
    "use inline";
    const via = XYZd65.fromHSL(c);
    return A98.fromXYZd65(via);
  }

  static fromHWB(c: HWB): A98 {
    "use inline";
    const via = XYZd65.fromHWB(c);
    return A98.fromXYZd65(via);
  }

  static fromLAB(c: LAB): A98 {
    "use inline";
    const via = XYZd65.fromLAB(c);
    return A98.fromXYZd65(via);
  }

  static fromLCH(c: LCH): A98 {
    "use inline";
    const via = XYZd65.fromLCH(c);
    return A98.fromXYZd65(via);
  }

  static fromOKLAB(c: OKLAB): A98 {
    "use inline";
    const via = XYZd65.fromOKLAB(c);
    return A98.fromXYZd65(via);
  }

  static fromOKLCH(c: OKLCH): A98 {
    "use inline";
    const via = XYZd65.fromOKLCH(c);
    return A98.fromXYZd65(via);
  }

  static fromP3(c: P3): A98 {
    "use inline";
    const via = XYZd65.fromP3(c);
    return A98.fromXYZd65(via);
  }

  static fromProPhoto(c: ProPhoto): A98 {
    "use inline";
    const via = XYZd65.fromProPhoto(c);
    return A98.fromXYZd65(via);
  }

  static fromRec2020(c: Rec2020): A98 {
    "use inline";
    const via = XYZd65.fromRec2020(c);
    return A98.fromXYZd65(via);
  }

  static fromSRGB(c: SRGB): A98 {
    "use inline";
    const via = XYZd65.fromSRGB(c);
    return A98.fromXYZd65(via);
  }

  static fromSRGBLinear(c: SRGBLinear): A98 {
    "use inline";
    const via = XYZd65.fromSRGBLinear(c);
    return A98.fromXYZd65(via);
  }

  static fromXYZd50(c: XYZd50): A98 {
    "use inline";
    const via = XYZd65.fromXYZd50(c);
    return A98.fromXYZd65(via);
  }

  eq(other: A98): boolean {
    return channelEq(this.r, other.r) && channelEq(this.g, other.g) && channelEq(this.b, other.b) && channelEq(this.alpha, other.alpha);
  }

  components(): [f32, f32, f32, f32] {
    return [this.r, this.g, this.b, this.alpha];
  }

  static fromXYZd65(xyz_: XYZd65): A98 {
    // https://github.com/w3c/csswg-drafts/blob/fba005e2ce9bcac55b49e4aa19b87208b3a0631e/css-color-4/conversions.js#L222
    // convert XYZ to linear-light a98-rgb
    const xyz = resolveMissing(xyz_, xyZd65ComponentsMut);
    const [r, g, b] = multiplyMatrix(CSS_VALUES_COLOR_FROM_MATRIX_9, xyz.x, xyz.y, xyz.z);
    return new A98(gamA98Component(r), gamA98Component(g), gamA98Component(b), xyz.alpha);
  }
}

/** A color in the [`hsl`](https://www.w3.org/TR/css-color-4/#the-hsl-notation) color space. */
export class HSL implements Value {
  constructor(
    readonly h: f32,
    readonly s: f32,
    readonly l: f32,
    readonly alpha: f32,
  ) {}

  withH(value: f32): HSL {
    "use inline";
    return new HSL(/* h */ value, this.s, this.l, this.alpha);
  }

  withS(value: f32): HSL {
    "use inline";
    return new HSL(this.h, /* s */ value, this.l, this.alpha);
  }

  withL(value: f32): HSL {
    "use inline";
    return new HSL(this.h, this.s, value, this.alpha);
  }

  withAlpha(value: f32): HSL {
    "use inline";
    return new HSL(this.h, this.s, this.l, /* alpha */ value);
  }

  static get CHANNEL_KINDS(): [ChannelKind, ChannelKind, ChannelKind] {
    return HSL_CHANNEL_KINDS;
  }

  static get CHANNEL_NAMES(): [Bytes, Bytes, Bytes] {
    return HSL_CHANNEL_NAMES;
  }

  static get CHANNEL_TYPES(): [u8, u8, u8] {
    return HSL_CHANNEL_TYPES;
  }

  static get SRGB_ONLY(): boolean {
    return HSL_SRGB_ONLY;
  }

  static fromA98(c: A98): HSL {
    "use inline";
    const via = XYZd65.fromA98(c);
    return HSL.fromXYZd65(via);
  }

  static fromHWB(c: HWB): HSL {
    "use inline";
    const via = SRGB.fromHWB(c);
    return HSL.fromSRGB(via);
  }

  static fromLAB(c: LAB): HSL {
    "use inline";
    const via = XYZd65.fromLAB(c);
    return HSL.fromXYZd65(via);
  }

  static fromLCH(c: LCH): HSL {
    const via = XYZd65.fromLCH(c);
    return HSL.fromXYZd65(via);
  }

  static fromOKLAB(c: OKLAB): HSL {
    "use inline";
    const via = XYZd65.fromOKLAB(c);
    return HSL.fromXYZd65(via);
  }

  static fromOKLCH(c: OKLCH): HSL {
    "use inline";
    const via = XYZd65.fromOKLCH(c);
    return HSL.fromXYZd65(via);
  }

  static fromP3(c: P3): HSL {
    "use inline";
    const via = XYZd65.fromP3(c);
    return HSL.fromXYZd65(via);
  }

  static fromProPhoto(c: ProPhoto): HSL {
    "use inline";
    const via = XYZd65.fromProPhoto(c);
    return HSL.fromXYZd65(via);
  }

  static fromRec2020(c: Rec2020): HSL {
    "use inline";
    const via = XYZd65.fromRec2020(c);
    return HSL.fromXYZd65(via);
  }

  static fromSRGBLinear(c: SRGBLinear): HSL {
    "use inline";
    const via = XYZd65.fromSRGBLinear(c);
    return HSL.fromXYZd65(via);
  }

  static fromXYZd50(c: XYZd50): HSL {
    "use inline";
    const via = XYZd65.fromXYZd50(c);
    return HSL.fromXYZd65(via);
  }

  static fromXYZd65(c: XYZd65): HSL {
    "use inline";
    const via = SRGB.fromXYZd65(c);
    return HSL.fromSRGB(via);
  }

  eq(other: HSL): boolean {
    return channelEq(this.h, other.h) && channelEq(this.s, other.s) && channelEq(this.l, other.l) && channelEq(this.alpha, other.alpha);
  }

  components(): [f32, f32, f32, f32] {
    return [this.h, this.s, this.l, this.alpha];
  }

  intoCssColor(): CssColor {
    return hasMissing(this)
      ? { kind: CssColorKind.Float, value: boxed<FloatColor>({ kind: FloatColorKind.Hsl, value: this }) }
      : { kind: CssColorKind.Rgba, value: RGBA.fromHSL(this) };
  }

  interpolate(p: f32, other: HSL, p2: f32): HSL {
    return new HSL(
      Math.fround(+Math.fround(+this.h * +p) + +Math.fround(+other.h * +p2)),
      Math.fround(+Math.fround(+this.s * +p) + +Math.fround(+other.s * +p2)),
      Math.fround(+Math.fround(+this.l * +p) + +Math.fround(+other.l * +p2)),
      Math.fround(+Math.fround(+this.alpha * +p) + +Math.fround(+other.alpha * +p2)),
    );
  }

  unpremultiply(alphaMultiplier: f32): HSL {
    let self: HSL = this;
    // PERF: precalculate 1/alpha?
    self = self.withH(Math.fround(numberRemEuclid(+self.h, +Math.fround(360))));
    const alpha = +self.alpha;
    if (rawEquals(alpha, alpha) && self.alpha !== Math.fround(0)) {
      self = self.withS(Math.fround(+self.s / +self.alpha));
      self = self.withL(Math.fround(+self.l / +self.alpha));
      self = self.withAlpha(Math.fround(+self.alpha * +alphaMultiplier));
      return self;
    }
    return self;
  }

  static fromSRGB(rgb_: SRGB): HSL {
    // https://drafts.csswg.org/css-color/#rgb-to-hsl
    const rgb = resolve(rgb_);
    const { r, g, b } = rgb;
    const max = Math.fround(numberMax(+Math.fround(numberMax(+r, +g)), +b));
    const min = Math.fround(numberMin(+Math.fround(numberMin(+r, +g)), +b));
    let h = floatOf32(0x7fc00000);
    let s = Math.fround(0);
    const l = Math.fround(+Math.fround(+min + +max) / +Math.fround(2));
    const d = Math.fround(+max - +min);
    // A converted grey has rounding noise here. Near black and white it becomes any saturation.
    if (d > ACHROMATIC_NOISE_FLOOR) {
      s =
        l === Math.fround(0) || l === Math.fround(1)
          ? Math.fround(0)
          : Math.fround(+Math.fround(+max - +l) / +Math.fround(numberMin(+l, +Math.fround(+Math.fround(1) - +l))));
      if (max === r) h = Math.fround(+Math.fround(+Math.fround(+g - +b) / +d) + +(g < b ? Math.fround(6) : Math.fround(0)));
      else if (max === g) h = Math.fround(+Math.fround(+Math.fround(+b - +r) / +d) + +Math.fround(2));
      else if (max === b) h = Math.fround(+Math.fround(+Math.fround(+r - +g) / +d) + +Math.fround(4));
      h = Math.fround(+h * +Math.fround(60));
    }
    if (s <= HSL_POWERLESS_HUE_EPSILON) {
      h = floatOf32(0x7fc00000);
      s = Math.fround(0);
    }
    return new HSL(h, s, l, rgb.alpha);
  }
}

/** A color in the [`hwb`](https://www.w3.org/TR/css-color-4/#the-hwb-notation) color space. */
class HWB implements Value {
  constructor(
    readonly h: f32,
    readonly w: f32,
    readonly b: f32,
    readonly alpha: f32,
  ) {}

  withH(value: f32): HWB {
    "use inline";
    return new HWB(/* h */ value, this.w, this.b, this.alpha);
  }

  withW(value: f32): HWB {
    "use inline";
    return new HWB(this.h, /* w */ value, this.b, this.alpha);
  }

  withB(value: f32): HWB {
    "use inline";
    return new HWB(this.h, this.w, /* b */ value, this.alpha);
  }

  withAlpha(value: f32): HWB {
    "use inline";
    return new HWB(this.h, this.w, this.b, /* alpha */ value);
  }

  static get CHANNEL_KINDS(): [ChannelKind, ChannelKind, ChannelKind] {
    return HWB_CHANNEL_KINDS;
  }

  static get CHANNEL_NAMES(): [Bytes, Bytes, Bytes] {
    return HWB_CHANNEL_NAMES;
  }

  static get CHANNEL_TYPES(): [u8, u8, u8] {
    return HWB_CHANNEL_TYPES;
  }

  static get SRGB_ONLY(): boolean {
    return HWB_SRGB_ONLY;
  }

  static fromA98(c: A98): HWB {
    "use inline";
    const via = XYZd65.fromA98(c);
    return HWB.fromXYZd65(via);
  }

  static fromHSL(c: HSL): HWB {
    "use inline";
    const via = SRGB.fromHSL(c);
    return HWB.fromSRGB(via);
  }

  static fromLAB(c: LAB): HWB {
    "use inline";
    const via = XYZd65.fromLAB(c);
    return HWB.fromXYZd65(via);
  }

  static fromLCH(c: LCH): HWB {
    const via = XYZd65.fromLCH(c);
    return HWB.fromXYZd65(via);
  }

  static fromOKLAB(c: OKLAB): HWB {
    "use inline";
    const via = XYZd65.fromOKLAB(c);
    return HWB.fromXYZd65(via);
  }

  static fromOKLCH(c: OKLCH): HWB {
    "use inline";
    const via = XYZd65.fromOKLCH(c);
    return HWB.fromXYZd65(via);
  }

  static fromP3(c: P3): HWB {
    "use inline";
    const via = XYZd65.fromP3(c);
    return HWB.fromXYZd65(via);
  }

  static fromProPhoto(c: ProPhoto): HWB {
    "use inline";
    const via = XYZd65.fromProPhoto(c);
    return HWB.fromXYZd65(via);
  }

  static fromRec2020(c: Rec2020): HWB {
    "use inline";
    const via = XYZd65.fromRec2020(c);
    return HWB.fromXYZd65(via);
  }

  static fromSRGBLinear(c: SRGBLinear): HWB {
    "use inline";
    const via = XYZd65.fromSRGBLinear(c);
    return HWB.fromXYZd65(via);
  }

  static fromXYZd50(c: XYZd50): HWB {
    "use inline";
    const via = XYZd65.fromXYZd50(c);
    return HWB.fromXYZd65(via);
  }

  static fromXYZd65(c: XYZd65): HWB {
    "use inline";
    const via = SRGB.fromXYZd65(c);
    return HWB.fromSRGB(via);
  }

  eq(other: HWB): boolean {
    return channelEq(this.h, other.h) && channelEq(this.w, other.w) && channelEq(this.b, other.b) && channelEq(this.alpha, other.alpha);
  }

  components(): [f32, f32, f32, f32] {
    return [this.h, this.w, this.b, this.alpha];
  }

  intoCssColor(): CssColor {
    return hasMissing(this)
      ? { kind: CssColorKind.Float, value: boxed<FloatColor>({ kind: FloatColorKind.Hwb, value: this }) }
      : { kind: CssColorKind.Rgba, value: RGBA.fromHWB(this) };
  }

  interpolate(p: f32, other: HWB, p2: f32): HWB {
    return new HWB(
      Math.fround(+Math.fround(+this.h * +p) + +Math.fround(+other.h * +p2)),
      Math.fround(+Math.fround(+this.w * +p) + +Math.fround(+other.w * +p2)),
      Math.fround(+Math.fround(+this.b * +p) + +Math.fround(+other.b * +p2)),
      Math.fround(+Math.fround(+this.alpha * +p) + +Math.fround(+other.alpha * +p2)),
    );
  }

  unpremultiply(alphaMultiplier: f32): HWB {
    let self: HWB = this;
    // PERF: precalculate 1/alpha?
    self = self.withH(Math.fround(numberRemEuclid(+self.h, +Math.fround(360))));
    const alpha = +self.alpha;
    if (rawEquals(alpha, alpha) && self.alpha !== Math.fround(0)) {
      self = self.withW(Math.fround(+self.w / +self.alpha));
      self = self.withB(Math.fround(+self.b / +self.alpha));
      self = self.withAlpha(Math.fround(+self.alpha * +alphaMultiplier));
      return self;
    }
    return self;
  }

  static fromSRGB(rgb_: SRGB): HWB {
    const rgb = resolve(rgb_);
    const hsl = HSL.fromSRGB(rgb);
    const { r, g, b: b_ } = rgb;
    const w = Math.fround(numberMin(+Math.fround(numberMin(+r, +g)), +b_));
    const b = Math.fround(+Math.fround(1) - +Math.fround(numberMax(+Math.fround(numberMax(+r, +g)), +b_)));
    return new HWB(
      Math.fround(+w + +b) >= Math.fround(+Math.fround(1) - +HWB_POWERLESS_HUE_EPSILON) ? floatOf32(0x7fc00000) : hsl.h,
      w,
      b,
      rgb.alpha,
    );
  }
}

/** A color in the [CIE Lab](https://www.w3.org/TR/css-color-4/#cie-lab) color space. */
export class LAB implements Value {
  constructor(
    readonly l: f32,
    readonly a: f32,
    readonly b: f32,
    readonly alpha: f32,
  ) {}

  withL(value: f32): LAB {
    "use inline";
    return new LAB(value, this.a, this.b, this.alpha);
  }

  withA(value: f32): LAB {
    "use inline";
    return new LAB(this.l, value, this.b, this.alpha);
  }

  withB(value: f32): LAB {
    "use inline";
    return new LAB(this.l, this.a, /* b */ value, this.alpha);
  }

  withAlpha(value: f32): LAB {
    "use inline";
    return new LAB(this.l, this.a, this.b, /* alpha */ value);
  }

  static get CHANNEL_KINDS(): [ChannelKind, ChannelKind, ChannelKind] {
    return LAB_CHANNEL_KINDS;
  }

  static get CHANNEL_NAMES(): [Bytes, Bytes, Bytes] {
    return LAB_CHANNEL_NAMES;
  }

  static get CHANNEL_TYPES(): [u8, u8, u8] {
    return LAB_CHANNEL_TYPES;
  }

  static get SRGB_ONLY(): false {
    return false;
  }

  static fromA98(c: A98): LAB {
    "use inline";
    const via = XYZd65.fromA98(c);
    return LAB.fromXYZd65(via);
  }

  static fromHSL(c: HSL): LAB {
    "use inline";
    const via = XYZd65.fromHSL(c);
    return LAB.fromXYZd65(via);
  }

  static fromHWB(c: HWB): LAB {
    "use inline";
    const via = XYZd65.fromHWB(c);
    return LAB.fromXYZd65(via);
  }

  static fromOKLAB(c: OKLAB): LAB {
    "use inline";
    const via = XYZd65.fromOKLAB(c);
    return LAB.fromXYZd65(via);
  }

  static fromOKLCH(c: OKLCH): LAB {
    "use inline";
    const via = XYZd65.fromOKLCH(c);
    return LAB.fromXYZd65(via);
  }

  static fromP3(c: P3): LAB {
    "use inline";
    const via = XYZd65.fromP3(c);
    return LAB.fromXYZd65(via);
  }

  static fromProPhoto(c: ProPhoto): LAB {
    "use inline";
    const via = XYZd65.fromProPhoto(c);
    return LAB.fromXYZd65(via);
  }

  static fromRec2020(c: Rec2020): LAB {
    "use inline";
    const via = XYZd65.fromRec2020(c);
    return LAB.fromXYZd65(via);
  }

  static fromSRGB(c: SRGB): LAB {
    "use inline";
    const via = XYZd65.fromSRGB(c);
    return LAB.fromXYZd65(via);
  }

  static fromSRGBLinear(c: SRGBLinear): LAB {
    "use inline";
    const via = XYZd65.fromSRGBLinear(c);
    return LAB.fromXYZd65(via);
  }

  static fromXYZd65(c: XYZd65): LAB {
    "use inline";
    const via = XYZd50.fromXYZd65(c);
    return LAB.fromXYZd50(via);
  }

  eq(other: LAB): boolean {
    return channelEq(this.l, other.l) && channelEq(this.a, other.a) && channelEq(this.b, other.b) && channelEq(this.alpha, other.alpha);
  }

  components(): [f32, f32, f32, f32] {
    return [this.l, this.a, this.b, this.alpha];
  }

  intoCssColor(): CssColor {
    "use inline";
    return { kind: CssColorKind.Lab, value: boxed<LABColor>({ kind: LABColorKind.Lab, value: this }) };
  }

  interpolate(p: f32, other: LAB, p2: f32): LAB {
    const [a, b, c, alpha] = lerpComponents(this, p, other, p2);
    return new LAB(/* l */ a, /* a */ b, /* b */ c, alpha);
  }

  unpremultiply(alphaMultiplier: f32): LAB {
    let self: LAB = this;
    // PERF: precalculate 1/alpha?
    const alpha = +self.alpha;
    if (rawEquals(alpha, alpha) && self.alpha !== Math.fround(0)) {
      self = self.withL(Math.fround(+self.l / +self.alpha));
      self = self.withA(Math.fround(+self.a / +self.alpha));
      self = self.withB(Math.fround(+self.b / +self.alpha));
      self = self.withAlpha(Math.fround(+self.alpha * +alphaMultiplier));
      return self;
    }
    return self;
  }

  static fromXYZd50(xyz_: XYZd50): LAB {
    // https://github.com/w3c/csswg-drafts/blob/fba005e2ce9bcac55b49e4aa19b87208b3a0631e/css-color-4/conversions.js#L332
    // Assuming XYZ is relative to D50, convert to CIE LAB
    // from CIE standard, which now defines these as a rational fraction
    // compute xyz, which is XYZ scaled relative to reference white
    const xyz = resolveMissing<XYZd50>(xyz_, xyZd50ComponentsMut);
    const fround = Math.fround(+xyz.x / +D50[0]);
    const fround2 = Math.fround(+xyz.y / +D50[1]);
    const z = Math.fround(+xyz.z / +D50[2]);
    // now compute f
    const f0 =
      fround > CSS_VALUES_COLOR_FROM_E
        ? Math.fround(Math.cbrt(+fround))
        : Math.fround(+Math.fround(+Math.fround(+CSS_VALUES_COLOR_FROM_K * +fround) + +Math.fround(16)) / +Math.fround(116));
    const f1 =
      fround2 > CSS_VALUES_COLOR_FROM_E
        ? Math.fround(Math.cbrt(+fround2))
        : Math.fround(+Math.fround(+Math.fround(+CSS_VALUES_COLOR_FROM_K * +fround2) + +Math.fround(16)) / +Math.fround(116));
    const f2 =
      z > CSS_VALUES_COLOR_FROM_E
        ? Math.fround(Math.cbrt(+z))
        : Math.fround(+Math.fround(+Math.fround(+CSS_VALUES_COLOR_FROM_K * +z) + +Math.fround(16)) / +Math.fround(116));
    const l = Math.fround(+Math.fround(+Math.fround(+Math.fround(116) * +f1) - +Math.fround(16)) / +Math.fround(100));
    const a = Math.fround(+Math.fround(500) * +Math.fround(+f0 - +f1));
    const b = Math.fround(+Math.fround(200) * +Math.fround(+f1 - +f2));
    return new LAB(l, a, b, xyz.alpha);
  }

  static fromLCH(lch_: LCH): LAB {
    const lch = resolveMissing<LCH>(lch_, lchComponentsMut);
    const polar = polarToRectangular(lch.l, lch.c, lch.h);
    const l = polar.l;
    const a = polar.a;
    const b = polar.b;
    return new LAB(l, a, b, lch.alpha);
  }
}

/** A color in the [CIE LCH](https://www.w3.org/TR/css-color-4/#cie-lab) color space. */
class LCH implements Value {
  constructor(
    readonly l: f32,
    readonly c: f32,
    readonly h: f32,
    readonly alpha: f32,
  ) {}

  withH(value: f32): LCH {
    "use inline";
    return new LCH(this.l, this.c, /* h */ value, this.alpha);
  }

  withL(value: f32): LCH {
    "use inline";
    return new LCH(value, this.c, this.h, this.alpha);
  }

  withC(value: f32): LCH {
    "use inline";
    return new LCH(this.l, /* c */ value, this.h, this.alpha);
  }

  withAlpha(value: f32): LCH {
    "use inline";
    return new LCH(this.l, this.c, this.h, /* alpha */ value);
  }

  static get CHANNEL_KINDS(): [ChannelKind, ChannelKind, ChannelKind] {
    return LCH_CHANNEL_KINDS;
  }

  static get CHANNEL_NAMES(): [Bytes, Bytes, Bytes] {
    return LCH_CHANNEL_NAMES;
  }

  static get CHANNEL_TYPES(): [u8, u8, u8] {
    return LCH_CHANNEL_TYPES;
  }

  static get SRGB_ONLY(): false {
    return false;
  }

  static fromA98(c: A98): LCH {
    "use inline";
    const via = XYZd65.fromA98(c);
    return LCH.fromXYZd65(via);
  }

  static fromHSL(c: HSL): LCH {
    const via = XYZd65.fromHSL(c);
    return LCH.fromXYZd65(via);
  }

  static fromHWB(c: HWB): LCH {
    const via = XYZd65.fromHWB(c);
    return LCH.fromXYZd65(via);
  }

  static fromOKLAB(c: OKLAB): LCH {
    "use inline";
    const via = XYZd65.fromOKLAB(c);
    return LCH.fromXYZd65(via);
  }

  static fromOKLCH(c: OKLCH): LCH {
    "use inline";
    const via = XYZd65.fromOKLCH(c);
    return LCH.fromXYZd65(via);
  }

  static fromP3(c: P3): LCH {
    "use inline";
    const via = XYZd65.fromP3(c);
    return LCH.fromXYZd65(via);
  }

  static fromProPhoto(c: ProPhoto): LCH {
    "use inline";
    const via = XYZd65.fromProPhoto(c);
    return LCH.fromXYZd65(via);
  }

  static fromRec2020(c: Rec2020): LCH {
    "use inline";
    const via = XYZd65.fromRec2020(c);
    return LCH.fromXYZd65(via);
  }

  static fromSRGB(c: SRGB): LCH {
    "use inline";
    const via = XYZd65.fromSRGB(c);
    return LCH.fromXYZd65(via);
  }

  static fromSRGBLinear(c: SRGBLinear): LCH {
    "use inline";
    const via = XYZd65.fromSRGBLinear(c);
    return LCH.fromXYZd65(via);
  }

  static fromXYZd50(c: XYZd50): LCH {
    "use inline";
    const via = XYZd65.fromXYZd50(c);
    return LCH.fromXYZd65(via);
  }

  static fromXYZd65(c: XYZd65): LCH {
    "use inline";
    const via = LAB.fromXYZd65(c);
    return LCH.fromLAB(via);
  }

  eq(other: LCH): boolean {
    return channelEq(this.l, other.l) && channelEq(this.c, other.c) && channelEq(this.h, other.h) && channelEq(this.alpha, other.alpha);
  }

  components(): [f32, f32, f32, f32] {
    return [this.l, this.c, this.h, this.alpha];
  }

  intoCssColor(): CssColor {
    "use inline";
    return { kind: CssColorKind.Lab, value: boxed<LABColor>({ kind: LABColorKind.Lch, value: this }) };
  }

  interpolate(p: f32, other: LCH, p2: f32): LCH {
    return new LCH(
      Math.fround(+Math.fround(+this.l * +p) + +Math.fround(+other.l * +p2)),
      Math.fround(+Math.fround(+this.c * +p) + +Math.fround(+other.c * +p2)),
      Math.fround(+Math.fround(+this.h * +p) + +Math.fround(+other.h * +p2)),
      Math.fround(+Math.fround(+this.alpha * +p) + +Math.fround(+other.alpha * +p2)),
    );
  }

  unpremultiply(alphaMultiplier: f32): LCH {
    let self: LCH = this;
    // PERF: precalculate 1/alpha?
    self = self.withH(Math.fround(numberRemEuclid(+self.h, +Math.fround(360))));
    const alpha = +self.alpha;
    if (rawEquals(alpha, alpha) && self.alpha !== Math.fround(0)) {
      self = self.withL(Math.fround(+self.l / +self.alpha));
      self = self.withC(Math.fround(+self.c / +self.alpha));
      self = self.withAlpha(Math.fround(+self.alpha * +alphaMultiplier));
      return self;
    }
    return self;
  }

  static fromLAB(lab_: LAB): LCH {
    const lab = resolveMissing(lab_, labComponentsMut);
    const rectangular = rectangularToPolar(lab.l, lab.a, lab.b, LCH_POWERLESS_HUE_EPSILON);
    const l = rectangular.l;
    const c = rectangular.c;
    const h = rectangular.h;
    return new LCH(l, c, h, lab.alpha);
  }
}

/** A color in the [OKLab](https://www.w3.org/TR/css-color-4/#ok-lab) color space. */
class OKLAB implements Value {
  constructor(
    readonly l: f32,
    readonly a: f32,
    readonly b: f32,
    readonly alpha: f32,
  ) {}

  withL(value: f32): OKLAB {
    "use inline";
    return new OKLAB(value, this.a, this.b, this.alpha);
  }

  withA(value: f32): OKLAB {
    "use inline";
    return new OKLAB(this.l, value, this.b, this.alpha);
  }

  withB(value: f32): OKLAB {
    "use inline";
    return new OKLAB(this.l, this.a, /* b */ value, this.alpha);
  }

  withAlpha(value: f32): OKLAB {
    "use inline";
    return new OKLAB(this.l, this.a, this.b, /* alpha */ value);
  }

  static get CHANNEL_KINDS(): [ChannelKind, ChannelKind, ChannelKind] {
    return OKLAB_CHANNEL_KINDS;
  }

  static get CHANNEL_NAMES(): [Bytes, Bytes, Bytes] {
    return OKLAB_CHANNEL_NAMES;
  }

  static get CHANNEL_TYPES(): [u8, u8, u8] {
    return OKLAB_CHANNEL_TYPES;
  }

  static get SRGB_ONLY(): false {
    return false;
  }

  static fromA98(c: A98): OKLAB {
    "use inline";
    const via = XYZd65.fromA98(c);
    return OKLAB.fromXYZd65(via);
  }

  static fromHSL(c: HSL): OKLAB {
    "use inline";
    const via = XYZd65.fromHSL(c);
    return OKLAB.fromXYZd65(via);
  }

  static fromHWB(c: HWB): OKLAB {
    "use inline";
    const via = XYZd65.fromHWB(c);
    return OKLAB.fromXYZd65(via);
  }

  static fromLAB(c: LAB): OKLAB {
    "use inline";
    const via = XYZd65.fromLAB(c);
    return OKLAB.fromXYZd65(via);
  }

  static fromLCH(c: LCH): OKLAB {
    "use inline";
    const via = XYZd65.fromLCH(c);
    return OKLAB.fromXYZd65(via);
  }

  static fromP3(c: P3): OKLAB {
    "use inline";
    const via = XYZd65.fromP3(c);
    return OKLAB.fromXYZd65(via);
  }

  static fromProPhoto(c: ProPhoto): OKLAB {
    "use inline";
    const via = XYZd65.fromProPhoto(c);
    return OKLAB.fromXYZd65(via);
  }

  static fromRec2020(c: Rec2020): OKLAB {
    "use inline";
    const via = XYZd65.fromRec2020(c);
    return OKLAB.fromXYZd65(via);
  }

  static fromSRGB(c: SRGB): OKLAB {
    "use inline";
    const via = XYZd65.fromSRGB(c);
    return OKLAB.fromXYZd65(via);
  }

  static fromSRGBLinear(c: SRGBLinear): OKLAB {
    "use inline";
    const via = XYZd65.fromSRGBLinear(c);
    return OKLAB.fromXYZd65(via);
  }

  static fromXYZd50(c: XYZd50): OKLAB {
    "use inline";
    const via = XYZd65.fromXYZd50(c);
    return OKLAB.fromXYZd65(via);
  }

  eq(other: OKLAB): boolean {
    return channelEq(this.l, other.l) && channelEq(this.a, other.a) && channelEq(this.b, other.b) && channelEq(this.alpha, other.alpha);
  }

  components(): [f32, f32, f32, f32] {
    return [this.l, this.a, this.b, this.alpha];
  }

  intoCssColor(): CssColor {
    "use inline";
    return { kind: CssColorKind.Lab, value: boxed<LABColor>({ kind: LABColorKind.Oklab, value: this }) };
  }

  interpolate(p: f32, other: OKLAB, p2: f32): OKLAB {
    const [a, b, c, alpha] = lerpComponents(this, p, other, p2);
    return new OKLAB(/* l */ a, /* a */ b, /* b */ c, alpha);
  }

  unpremultiply(alphaMultiplier: f32): OKLAB {
    let self: OKLAB = this;
    // PERF: precalculate 1/alpha?
    const alpha = +self.alpha;
    if (rawEquals(alpha, alpha) && self.alpha !== Math.fround(0)) {
      self = self.withL(Math.fround(+self.l / +self.alpha));
      self = self.withA(Math.fround(+self.a / +self.alpha));
      self = self.withB(Math.fround(+self.b / +self.alpha));
      self = self.withAlpha(Math.fround(+self.alpha * +alphaMultiplier));
      return self;
    }
    return self;
  }

  static fromXYZd65(xyz_: XYZd65): OKLAB {
    // https://github.com/w3c/csswg-drafts/blob/fba005e2ce9bcac55b49e4aa19b87208b3a0631e/css-color-4/conversions.js#L400
    const xyz = resolveMissing(xyz_, xyZd65ComponentsMut);
    const [matrixA, matrixB, c] = multiplyMatrix(XYZ_TO_LMS, xyz.x, xyz.y, xyz.z);
    const multiplyMatrix2 = multiplyMatrix(
      LMS_TO_OKLAB,
      Math.fround(Math.cbrt(+matrixA)),
      Math.fround(Math.cbrt(+matrixB)),
      Math.fround(Math.cbrt(+c)),
    );
    const [l, a, b] = multiplyMatrix2;
    return new OKLAB(l, a, b, xyz.alpha);
  }

  static fromOKLCH(lch_: OKLCH): OKLAB {
    const lch = resolveMissing<OKLCH>(lch_, oklchComponentsMut);
    const polar = polarToRectangular(lch.l, lch.c, lch.h);
    const l = polar.l;
    const a = polar.a;
    const b = polar.b;
    return new OKLAB(l, a, b, lch.alpha);
  }
}

/** A color in the [OKLCH](https://www.w3.org/TR/css-color-4/#ok-lab) color space. */
class OKLCH implements Value {
  constructor(
    readonly l: f32,
    readonly c: f32,
    readonly h: f32,
    readonly alpha: f32,
  ) {}

  withC(value: f32): OKLCH {
    "use inline";
    return new OKLCH(this.l, /* c */ value, this.h, this.alpha);
  }

  withH(value: f32): OKLCH {
    "use inline";
    return new OKLCH(this.l, this.c, /* h */ value, this.alpha);
  }

  withL(value: f32): OKLCH {
    "use inline";
    return new OKLCH(value, this.c, this.h, this.alpha);
  }

  withAlpha(value: f32): OKLCH {
    "use inline";
    return new OKLCH(this.l, this.c, this.h, /* alpha */ value);
  }

  static get CHANNEL_KINDS(): [ChannelKind, ChannelKind, ChannelKind] {
    return OKLCH_CHANNEL_KINDS;
  }

  static get CHANNEL_NAMES(): [Bytes, Bytes, Bytes] {
    return OKLCH_CHANNEL_NAMES;
  }

  static get CHANNEL_TYPES(): [u8, u8, u8] {
    return OKLCH_CHANNEL_TYPES;
  }

  static get SRGB_ONLY(): false {
    return false;
  }

  static fromA98(c: A98): OKLCH {
    "use inline";
    const via = XYZd65.fromA98(c);
    return OKLCH.fromXYZd65(via);
  }

  static fromHSL(c: HSL): OKLCH {
    "use inline";
    const via = XYZd65.fromHSL(c);
    return OKLCH.fromXYZd65(via);
  }

  static fromHWB(c: HWB): OKLCH {
    "use inline";
    const via = XYZd65.fromHWB(c);
    return OKLCH.fromXYZd65(via);
  }

  static fromLAB(c: LAB): OKLCH {
    "use inline";
    const via = XYZd65.fromLAB(c);
    return OKLCH.fromXYZd65(via);
  }

  static fromLCH(c: LCH): OKLCH {
    "use inline";
    const via = XYZd65.fromLCH(c);
    return OKLCH.fromXYZd65(via);
  }

  static fromP3(c: P3): OKLCH {
    "use inline";
    const via = XYZd65.fromP3(c);
    return OKLCH.fromXYZd65(via);
  }

  static fromProPhoto(c: ProPhoto): OKLCH {
    "use inline";
    const via = XYZd65.fromProPhoto(c);
    return OKLCH.fromXYZd65(via);
  }

  static fromRec2020(c: Rec2020): OKLCH {
    "use inline";
    const via = XYZd65.fromRec2020(c);
    return OKLCH.fromXYZd65(via);
  }

  static fromSRGB(c: SRGB): OKLCH {
    "use inline";
    const via = XYZd65.fromSRGB(c);
    return OKLCH.fromXYZd65(via);
  }

  static fromSRGBLinear(c: SRGBLinear): OKLCH {
    "use inline";
    const via = XYZd65.fromSRGBLinear(c);
    return OKLCH.fromXYZd65(via);
  }

  static fromXYZd50(c: XYZd50): OKLCH {
    "use inline";
    const via = XYZd65.fromXYZd50(c);
    return OKLCH.fromXYZd65(via);
  }

  static fromXYZd65(c: XYZd65): OKLCH {
    "use inline";
    const via = OKLAB.fromXYZd65(c);
    return OKLCH.fromOKLAB(via);
  }

  eq(other: OKLCH): boolean {
    return channelEq(this.l, other.l) && channelEq(this.c, other.c) && channelEq(this.h, other.h) && channelEq(this.alpha, other.alpha);
  }

  components(): [f32, f32, f32, f32] {
    return [this.l, this.c, this.h, this.alpha];
  }

  intoCssColor(): CssColor {
    "use inline";
    return { kind: CssColorKind.Lab, value: boxed<LABColor>({ kind: LABColorKind.Oklch, value: this }) };
  }

  interpolate(p: f32, other: OKLCH, p2: f32): OKLCH {
    return new OKLCH(
      Math.fround(+Math.fround(+this.l * +p) + +Math.fround(+other.l * +p2)),
      Math.fround(+Math.fround(+this.c * +p) + +Math.fround(+other.c * +p2)),
      Math.fround(+Math.fround(+this.h * +p) + +Math.fround(+other.h * +p2)),
      Math.fround(+Math.fround(+this.alpha * +p) + +Math.fround(+other.alpha * +p2)),
    );
  }

  unpremultiply(alphaMultiplier: f32): OKLCH {
    let self: OKLCH = this;
    // PERF: precalculate 1/alpha?
    self = self.withH(Math.fround(numberRemEuclid(+self.h, +Math.fround(360))));
    const alpha = +self.alpha;
    if (rawEquals(alpha, alpha) && self.alpha !== Math.fround(0)) {
      self = self.withL(Math.fround(+self.l / +self.alpha));
      self = self.withC(Math.fround(+self.c / +self.alpha));
      self = self.withAlpha(Math.fround(+self.alpha * +alphaMultiplier));
      return self;
    }
    return self;
  }

  static fromOKLAB(labb: OKLAB): OKLCH {
    const lab = resolveMissing(labb, oklabComponentsMut);
    const rectangular = rectangularToPolar(lab.l, lab.a, lab.b, OKLCH_POWERLESS_HUE_EPSILON);
    const l = rectangular.l;
    const c = rectangular.c;
    const h = rectangular.h;
    return new OKLCH(l, c, h, lab.alpha);
  }
}

/** A color in the [`display-p3`](https://www.w3.org/TR/css-color-4/#predefined-display-p3) color space. */
class P3 implements Value {
  constructor(
    readonly r: f32,
    readonly g: f32,
    readonly b: f32,
    readonly alpha: f32,
  ) {}

  withR(value: f32): P3 {
    "use inline";
    return new P3(/* r */ value, this.g, this.b, this.alpha);
  }

  withG(value: f32): P3 {
    "use inline";
    return new P3(this.r, /* g */ value, this.b, this.alpha);
  }

  withB(value: f32): P3 {
    "use inline";
    return new P3(this.r, this.g, /* b */ value, this.alpha);
  }

  withAlpha(value: f32): P3 {
    "use inline";
    return new P3(this.r, this.g, this.b, /* alpha */ value);
  }

  static get CHANNEL_NAMES(): [Bytes, Bytes, Bytes] {
    return P3_CHANNEL_NAMES;
  }

  static get CHANNEL_TYPES(): [u8, u8, u8] {
    return P3_CHANNEL_TYPES;
  }

  static fromA98(c: A98): P3 {
    "use inline";
    const via = XYZd65.fromA98(c);
    return P3.fromXYZd65(via);
  }

  static fromHSL(c: HSL): P3 {
    "use inline";
    const via = XYZd65.fromHSL(c);
    return P3.fromXYZd65(via);
  }

  static fromHWB(c: HWB): P3 {
    "use inline";
    const via = XYZd65.fromHWB(c);
    return P3.fromXYZd65(via);
  }

  static fromLAB(c: LAB): P3 {
    "use inline";
    const via = XYZd65.fromLAB(c);
    return P3.fromXYZd65(via);
  }

  static fromLCH(c: LCH): P3 {
    "use inline";
    const via = XYZd65.fromLCH(c);
    return P3.fromXYZd65(via);
  }

  static fromOKLAB(c: OKLAB): P3 {
    "use inline";
    const via = XYZd65.fromOKLAB(c);
    return P3.fromXYZd65(via);
  }

  static fromOKLCH(c: OKLCH): P3 {
    "use inline";
    const via = XYZd65.fromOKLCH(c);
    return P3.fromXYZd65(via);
  }

  static fromProPhoto(c: ProPhoto): P3 {
    "use inline";
    const via = XYZd65.fromProPhoto(c);
    return P3.fromXYZd65(via);
  }

  static fromRec2020(c: Rec2020): P3 {
    "use inline";
    const via = XYZd65.fromRec2020(c);
    return P3.fromXYZd65(via);
  }

  static fromSRGB(c: SRGB): P3 {
    "use inline";
    const via = XYZd65.fromSRGB(c);
    return P3.fromXYZd65(via);
  }

  static fromSRGBLinear(c: SRGBLinear): P3 {
    "use inline";
    const via = XYZd65.fromSRGBLinear(c);
    return P3.fromXYZd65(via);
  }

  static fromXYZd50(c: XYZd50): P3 {
    "use inline";
    const via = XYZd65.fromXYZd50(c);
    return P3.fromXYZd65(via);
  }

  eq(other: P3): boolean {
    return channelEq(this.r, other.r) && channelEq(this.g, other.g) && channelEq(this.b, other.b) && channelEq(this.alpha, other.alpha);
  }

  components(): [f32, f32, f32, f32] {
    return [this.r, this.g, this.b, this.alpha];
  }

  static fromXYZd65(xyz_: XYZd65): P3 {
    // https://github.com/w3c/csswg-drafts/blob/fba005e2ce9bcac55b49e4aa19b87208b3a0631e/css-color-4/conversions.js#L105
    const xyz = resolveMissing(xyz_, xyZd65ComponentsMut);
    const [r, g, b] = multiplyMatrix(CSS_VALUES_COLOR_FROM_MATRIX_11, xyz.x, xyz.y, xyz.z);
    // display-p3 uses the sRGB transfer curve.
    return new P3(gamSrgbComponent(r), gamSrgbComponent(g), gamSrgbComponent(b), xyz.alpha);
  }
}

/** A color in the [`prophoto-rgb`](https://www.w3.org/TR/css-color-4/#predefined-prophoto-rgb) color space. */
class ProPhoto implements Value {
  constructor(
    readonly r: f32,
    readonly g: f32,
    readonly b: f32,
    readonly alpha: f32,
  ) {}

  withR(value: f32): ProPhoto {
    "use inline";
    return new ProPhoto(/* r */ value, this.g, this.b, this.alpha);
  }

  withG(value: f32): ProPhoto {
    "use inline";
    return new ProPhoto(this.r, /* g */ value, this.b, this.alpha);
  }

  withB(value: f32): ProPhoto {
    "use inline";
    return new ProPhoto(this.r, this.g, /* b */ value, this.alpha);
  }

  withAlpha(value: f32): ProPhoto {
    "use inline";
    return new ProPhoto(this.r, this.g, this.b, /* alpha */ value);
  }

  static get CHANNEL_NAMES(): [Bytes, Bytes, Bytes] {
    return PRO_PHOTO_CHANNEL_NAMES;
  }

  static get CHANNEL_TYPES(): [u8, u8, u8] {
    return PRO_PHOTO_CHANNEL_TYPES;
  }

  static fromA98(c: A98): ProPhoto {
    "use inline";
    const via = XYZd65.fromA98(c);
    return ProPhoto.fromXYZd65(via);
  }

  static fromHSL(c: HSL): ProPhoto {
    "use inline";
    const via = XYZd65.fromHSL(c);
    return ProPhoto.fromXYZd65(via);
  }

  static fromHWB(c: HWB): ProPhoto {
    "use inline";
    const via = XYZd65.fromHWB(c);
    return ProPhoto.fromXYZd65(via);
  }

  static fromLAB(c: LAB): ProPhoto {
    "use inline";
    const via = XYZd65.fromLAB(c);
    return ProPhoto.fromXYZd65(via);
  }

  static fromLCH(c: LCH): ProPhoto {
    "use inline";
    const via = XYZd65.fromLCH(c);
    return ProPhoto.fromXYZd65(via);
  }

  static fromOKLAB(c: OKLAB): ProPhoto {
    "use inline";
    const via = XYZd65.fromOKLAB(c);
    return ProPhoto.fromXYZd65(via);
  }

  static fromOKLCH(c: OKLCH): ProPhoto {
    "use inline";
    const via = XYZd65.fromOKLCH(c);
    return ProPhoto.fromXYZd65(via);
  }

  static fromP3(c: P3): ProPhoto {
    "use inline";
    const via = XYZd65.fromP3(c);
    return ProPhoto.fromXYZd65(via);
  }

  static fromRec2020(c: Rec2020): ProPhoto {
    "use inline";
    const via = XYZd65.fromRec2020(c);
    return ProPhoto.fromXYZd65(via);
  }

  static fromSRGB(c: SRGB): ProPhoto {
    "use inline";
    const via = XYZd65.fromSRGB(c);
    return ProPhoto.fromXYZd65(via);
  }

  static fromSRGBLinear(c: SRGBLinear): ProPhoto {
    "use inline";
    const via = XYZd65.fromSRGBLinear(c);
    return ProPhoto.fromXYZd65(via);
  }

  static fromXYZd65(c: XYZd65): ProPhoto {
    "use inline";
    const via = XYZd50.fromXYZd65(c);
    return ProPhoto.fromXYZd50(via);
  }

  eq(other: ProPhoto): boolean {
    return channelEq(this.r, other.r) && channelEq(this.g, other.g) && channelEq(this.b, other.b) && channelEq(this.alpha, other.alpha);
  }

  components(): [f32, f32, f32, f32] {
    return [this.r, this.g, this.b, this.alpha];
  }

  static fromXYZd50(xyz_: XYZd50): ProPhoto {
    // convert XYZ to linear-light prophoto-rgb
    const xyz = resolveMissing(xyz_, xyZd50ComponentsMut);
    const [r, g, b] = multiplyMatrix(CSS_VALUES_COLOR_FROM_MATRIX_6, xyz.x, xyz.y, xyz.z);
    return new ProPhoto(gamProPhotoComponent(r), gamProPhotoComponent(g), gamProPhotoComponent(b), xyz.alpha);
  }
}

/** A color in the [`rec2020`](https://www.w3.org/TR/css-color-4/#predefined-rec2020) color space. */
class Rec2020 implements Value {
  constructor(
    readonly r: f32,
    readonly g: f32,
    readonly b: f32,
    readonly alpha: f32,
  ) {}

  withR(value: f32): Rec2020 {
    "use inline";
    return new Rec2020(/* r */ value, this.g, this.b, this.alpha);
  }

  withG(value: f32): Rec2020 {
    "use inline";
    return new Rec2020(this.r, /* g */ value, this.b, this.alpha);
  }

  withB(value: f32): Rec2020 {
    "use inline";
    return new Rec2020(this.r, this.g, /* b */ value, this.alpha);
  }

  withAlpha(value: f32): Rec2020 {
    "use inline";
    return new Rec2020(this.r, this.g, this.b, /* alpha */ value);
  }

  static get CHANNEL_NAMES(): [Bytes, Bytes, Bytes] {
    return REC2020_CHANNEL_NAMES;
  }

  static get CHANNEL_TYPES(): [u8, u8, u8] {
    return REC2020_CHANNEL_TYPES;
  }

  static fromA98(c: A98): Rec2020 {
    "use inline";
    const via = XYZd65.fromA98(c);
    return Rec2020.fromXYZd65(via);
  }

  static fromHSL(c: HSL): Rec2020 {
    "use inline";
    const via = XYZd65.fromHSL(c);
    return Rec2020.fromXYZd65(via);
  }

  static fromHWB(c: HWB): Rec2020 {
    "use inline";
    const via = XYZd65.fromHWB(c);
    return Rec2020.fromXYZd65(via);
  }

  static fromLAB(c: LAB): Rec2020 {
    "use inline";
    const via = XYZd65.fromLAB(c);
    return Rec2020.fromXYZd65(via);
  }

  static fromLCH(c: LCH): Rec2020 {
    "use inline";
    const via = XYZd65.fromLCH(c);
    return Rec2020.fromXYZd65(via);
  }

  static fromOKLAB(c: OKLAB): Rec2020 {
    "use inline";
    const via = XYZd65.fromOKLAB(c);
    return Rec2020.fromXYZd65(via);
  }

  static fromOKLCH(c: OKLCH): Rec2020 {
    "use inline";
    const via = XYZd65.fromOKLCH(c);
    return Rec2020.fromXYZd65(via);
  }

  static fromP3(c: P3): Rec2020 {
    "use inline";
    const via = XYZd65.fromP3(c);
    return Rec2020.fromXYZd65(via);
  }

  static fromProPhoto(c: ProPhoto): Rec2020 {
    "use inline";
    const via = XYZd65.fromProPhoto(c);
    return Rec2020.fromXYZd65(via);
  }

  static fromSRGB(c: SRGB): Rec2020 {
    "use inline";
    const via = XYZd65.fromSRGB(c);
    return Rec2020.fromXYZd65(via);
  }

  static fromSRGBLinear(c: SRGBLinear): Rec2020 {
    "use inline";
    const via = XYZd65.fromSRGBLinear(c);
    return Rec2020.fromXYZd65(via);
  }

  static fromXYZd50(c: XYZd50): Rec2020 {
    "use inline";
    const via = XYZd65.fromXYZd50(c);
    return Rec2020.fromXYZd65(via);
  }

  eq(other: Rec2020): boolean {
    return channelEq(this.r, other.r) && channelEq(this.g, other.g) && channelEq(this.b, other.b) && channelEq(this.alpha, other.alpha);
  }

  components(): [f32, f32, f32, f32] {
    return [this.r, this.g, this.b, this.alpha];
  }

  static fromXYZd65(xyz_: XYZd65): Rec2020 {
    // convert XYZ to linear-light rec2020
    const xyz = resolveMissing(xyz_, xyZd65ComponentsMut);
    const [r, g, b] = multiplyMatrix(CSS_VALUES_COLOR_FROM_MATRIX_10, xyz.x, xyz.y, xyz.z);
    return new Rec2020(gamRec2020Component(r), gamRec2020Component(g), gamRec2020Component(b), xyz.alpha);
  }
}

/** A color in the [`sRGB`](https://www.w3.org/TR/css-color-4/#predefined-sRGB) color space. */
export class SRGB implements Value {
  constructor(
    readonly r: f32,
    readonly g: f32,
    readonly b: f32,
    readonly alpha: f32,
  ) {}

  withR(value: f32): SRGB {
    "use inline";
    return new SRGB(/* r */ value, this.g, this.b, this.alpha);
  }

  withG(value: f32): SRGB {
    "use inline";
    return new SRGB(this.r, /* g */ value, this.b, this.alpha);
  }

  withB(value: f32): SRGB {
    "use inline";
    return new SRGB(this.r, this.g, /* b */ value, this.alpha);
  }

  withAlpha(value: f32): SRGB {
    "use inline";
    return new SRGB(this.r, this.g, this.b, /* alpha */ value);
  }

  static get CHANNEL_KINDS(): [ChannelKind, ChannelKind, ChannelKind] {
    return SRGB_CHANNEL_KINDS;
  }

  static get CHANNEL_NAMES(): [Bytes, Bytes, Bytes] {
    return SRGB_CHANNEL_NAMES;
  }

  static get CHANNEL_TYPES(): [u8, u8, u8] {
    return SRGB_CHANNEL_TYPES;
  }

  static get SRGB_ONLY(): false {
    return false;
  }

  static fromA98(c: A98): SRGB {
    "use inline";
    const via = XYZd65.fromA98(c);
    return SRGB.fromXYZd65(via);
  }

  static fromLAB(c: LAB): SRGB {
    "use inline";
    const via = XYZd65.fromLAB(c);
    return SRGB.fromXYZd65(via);
  }

  static fromLCH(c: LCH): SRGB {
    "use inline";
    const via = XYZd65.fromLCH(c);
    return SRGB.fromXYZd65(via);
  }

  static fromOKLAB(c: OKLAB): SRGB {
    "use inline";
    const via = XYZd65.fromOKLAB(c);
    return SRGB.fromXYZd65(via);
  }

  static fromOKLCH(c: OKLCH): SRGB {
    "use inline";
    const via = XYZd65.fromOKLCH(c);
    return SRGB.fromXYZd65(via);
  }

  static fromP3(c: P3): SRGB {
    "use inline";
    const via = XYZd65.fromP3(c);
    return SRGB.fromXYZd65(via);
  }

  static fromProPhoto(c: ProPhoto): SRGB {
    "use inline";
    const via = XYZd65.fromProPhoto(c);
    return SRGB.fromXYZd65(via);
  }

  static fromRec2020(c: Rec2020): SRGB {
    "use inline";
    const via = XYZd65.fromRec2020(c);
    return SRGB.fromXYZd65(via);
  }

  static fromXYZd50(c: XYZd50): SRGB {
    "use inline";
    const via = XYZd65.fromXYZd50(c);
    return SRGB.fromXYZd65(via);
  }

  static fromXYZd65(c: XYZd65): SRGB {
    "use inline";
    const via = SRGBLinear.fromXYZd65(c);
    return SRGB.fromSRGBLinear(via);
  }

  eq(other: SRGB): boolean {
    return channelEq(this.r, other.r) && channelEq(this.g, other.g) && channelEq(this.b, other.b) && channelEq(this.alpha, other.alpha);
  }

  components(): [f32, f32, f32, f32] {
    return [this.r, this.g, this.b, this.alpha];
  }

  intoCssColor(): CssColor {
    return !this.isNearlyInGamut()
      ? { kind: CssColorKind.Predefined, value: boxed<PredefinedColor>({ kind: PredefinedColorKind.Srgb, value: this }) }
      : hasMissing(this)
        ? { kind: CssColorKind.Float, value: boxed<FloatColor>({ kind: FloatColorKind.Rgb, value: this }) }
        : { kind: CssColorKind.Rgba, value: RGBA.fromSRGB(this) };
  }

  inGamut(): boolean {
    return (
      this.r >= Math.fround(0) &&
      this.r <= Math.fround(1) &&
      this.g >= Math.fround(0) &&
      this.g <= Math.fround(1) &&
      this.b >= Math.fround(0) &&
      this.b <= Math.fround(1)
    );
  }

  clip(): SRGB {
    let result: SRGB = this;
    result = result.withR(Math.fround(numberClamp(+this.r, +Math.fround(0), +Math.fround(1))));
    result = result.withG(Math.fround(numberClamp(+this.g, +Math.fround(0), +Math.fround(1))));
    result = result.withB(Math.fround(numberClamp(+this.b, +Math.fround(0), +Math.fround(1))));
    result = result.withAlpha(Math.fround(numberClamp(+this.alpha, +Math.fround(0), +Math.fround(1))));
    return result;
  }

  interpolate(p: f32, other: SRGB, p2: f32): SRGB {
    const [a, b, c, alpha] = lerpComponents(this, p, other, p2);
    return new SRGB(/* r */ a, /* g */ b, /* b */ c, alpha);
  }

  unpremultiply(alphaMultiplier: f32): SRGB {
    let self: SRGB = this;
    // PERF: precalculate 1/alpha?
    const alpha = +self.alpha;
    if (rawEquals(alpha, alpha) && self.alpha !== Math.fround(0)) {
      self = self.withR(Math.fround(+self.r / +self.alpha));
      self = self.withG(Math.fround(+self.g / +self.alpha));
      self = self.withB(Math.fround(+self.b / +self.alpha));
      self = self.withAlpha(Math.fround(+self.alpha * +alphaMultiplier));
      return self;
    }
    return self;
  }

  intoRgba(): RGBA {
    "use inline";
    const rgb = resolve(this);
    return RGBA.fromFloats(rgb.r, rgb.g, rgb.b, rgb.alpha);
  }

  isNearlyInGamut(): boolean {
    return isNearlyUnit(this.r) && isNearlyUnit(this.g) && isNearlyUnit(this.b);
  }

  static fromHSL(hsl_: HSL): SRGB {
    // https://drafts.csswg.org/css-color/#hsl-to-rgb
    const hsl = resolveMissing<HSL>(hsl_, hslComponentsMut);
    const h = Math.fround(
      +Math.fround(+hsl.h - +Math.fround(+Math.fround(360) * +Math.fround(Math.floor(+Math.fround(+hsl.h / +Math.fround(360)))))) /
        +Math.fround(360),
    );
    const [r, g, b] = hslToRgb(h, hsl.s, hsl.l);
    return new SRGB(r, g, b, hsl.alpha);
  }

  static fromHWB(hwb_: HWB): SRGB {
    // https://drafts.csswg.org/css-color/#hwb-to-rgb
    const hwb = resolveMissing<HWB>(hwb_, hwbComponentsMut);
    const { h, w, b } = hwb;
    if (Math.fround(+w + +b) >= Math.fround(1)) {
      const gray = Math.fround(+w / +Math.fround(+w + +b));
      return new SRGB(gray, gray, /* b */ gray, hwb.alpha);
    }
    let rgba = SRGB.fromHSL(new HSL(h, /* s */ Math.fround(1), /* l */ Math.fround(0.5), hwb.alpha));
    const x = Math.fround(+Math.fround(+Math.fround(1) - +w) - +b);
    rgba = rgba.withR(Math.fround(+Math.fround(+rgba.r * +x) + +w));
    rgba = rgba.withG(Math.fround(+Math.fround(+rgba.g * +x) + +w));
    rgba = rgba.withB(Math.fround(+Math.fround(+rgba.b * +x) + +w));
    return rgba;
  }

  static fromSRGBLinear(rgb_: SRGBLinear): SRGB {
    const rgb = resolveMissing(rgb_, srgbLinearComponentsMut);
    return new SRGB(gamSrgbComponent(rgb.r), gamSrgbComponent(rgb.g), gamSrgbComponent(rgb.b), rgb.alpha);
  }
}

/** A color in the [`sRGB-linear`](https://www.w3.org/TR/css-color-4/#predefined-sRGB-linear) color space. */
class SRGBLinear implements Value {
  constructor(
    readonly r: f32,
    readonly g: f32,
    readonly b: f32,
    readonly alpha: f32,
  ) {}

  withR(value: f32): SRGBLinear {
    "use inline";
    return new SRGBLinear(/* r */ value, this.g, this.b, this.alpha);
  }

  withG(value: f32): SRGBLinear {
    "use inline";
    return new SRGBLinear(this.r, /* g */ value, this.b, this.alpha);
  }

  withB(value: f32): SRGBLinear {
    "use inline";
    return new SRGBLinear(this.r, this.g, /* b */ value, this.alpha);
  }

  withAlpha(value: f32): SRGBLinear {
    "use inline";
    return new SRGBLinear(this.r, this.g, this.b, /* alpha */ value);
  }

  static get CHANNEL_KINDS(): [ChannelKind, ChannelKind, ChannelKind] {
    return SRGBLINEAR_CHANNEL_KINDS;
  }

  static get CHANNEL_NAMES(): [Bytes, Bytes, Bytes] {
    return SRGBLINEAR_CHANNEL_NAMES;
  }

  static get CHANNEL_TYPES(): [u8, u8, u8] {
    return SRGBLINEAR_CHANNEL_TYPES;
  }

  static get SRGB_ONLY(): false {
    return false;
  }

  static fromA98(c: A98): SRGBLinear {
    "use inline";
    const via = XYZd65.fromA98(c);
    return SRGBLinear.fromXYZd65(via);
  }

  static fromHSL(c: HSL): SRGBLinear {
    "use inline";
    const via = XYZd65.fromHSL(c);
    return SRGBLinear.fromXYZd65(via);
  }

  static fromHWB(c: HWB): SRGBLinear {
    "use inline";
    const via = XYZd65.fromHWB(c);
    return SRGBLinear.fromXYZd65(via);
  }

  static fromLAB(c: LAB): SRGBLinear {
    "use inline";
    const via = XYZd65.fromLAB(c);
    return SRGBLinear.fromXYZd65(via);
  }

  static fromLCH(c: LCH): SRGBLinear {
    "use inline";
    const via = XYZd65.fromLCH(c);
    return SRGBLinear.fromXYZd65(via);
  }

  static fromOKLAB(c: OKLAB): SRGBLinear {
    "use inline";
    const via = XYZd65.fromOKLAB(c);
    return SRGBLinear.fromXYZd65(via);
  }

  static fromOKLCH(c: OKLCH): SRGBLinear {
    "use inline";
    const via = XYZd65.fromOKLCH(c);
    return SRGBLinear.fromXYZd65(via);
  }

  static fromP3(c: P3): SRGBLinear {
    "use inline";
    const via = XYZd65.fromP3(c);
    return SRGBLinear.fromXYZd65(via);
  }

  static fromProPhoto(c: ProPhoto): SRGBLinear {
    "use inline";
    const via = XYZd65.fromProPhoto(c);
    return SRGBLinear.fromXYZd65(via);
  }

  static fromRec2020(c: Rec2020): SRGBLinear {
    "use inline";
    const via = XYZd65.fromRec2020(c);
    return SRGBLinear.fromXYZd65(via);
  }

  static fromXYZd50(c: XYZd50): SRGBLinear {
    "use inline";
    const via = XYZd65.fromXYZd50(c);
    return SRGBLinear.fromXYZd65(via);
  }

  eq(other: SRGBLinear): boolean {
    return channelEq(this.r, other.r) && channelEq(this.g, other.g) && channelEq(this.b, other.b) && channelEq(this.alpha, other.alpha);
  }

  components(): [f32, f32, f32, f32] {
    return [this.r, this.g, this.b, this.alpha];
  }

  intoCssColor(): CssColor {
    "use inline";
    return { kind: CssColorKind.Predefined, value: boxed<PredefinedColor>({ kind: PredefinedColorKind.SrgbLinear, value: this }) };
  }

  interpolate(p: f32, other: SRGBLinear, p2: f32): SRGBLinear {
    const [a, b, c, alpha] = lerpComponents(this, p, other, p2);
    return new SRGBLinear(/* r */ a, /* g */ b, /* b */ c, alpha);
  }

  unpremultiply(alphaMultiplier: f32): SRGBLinear {
    let self: SRGBLinear = this;
    // PERF: precalculate 1/alpha?
    const alpha = +self.alpha;
    if (rawEquals(alpha, alpha) && self.alpha !== Math.fround(0)) {
      self = self.withR(Math.fround(+self.r / +self.alpha));
      self = self.withG(Math.fround(+self.g / +self.alpha));
      self = self.withB(Math.fround(+self.b / +self.alpha));
      self = self.withAlpha(Math.fround(+self.alpha * +alphaMultiplier));
      return self;
    }
    return self;
  }

  static fromSRGB(rgb: SRGB): SRGBLinear {
    const srgb = resolveMissing(rgb, srgbComponentsMut);
    return new SRGBLinear(linSrgbComponent(srgb.r), linSrgbComponent(srgb.g), linSrgbComponent(srgb.b), srgb.alpha);
  }

  static fromXYZd65(xyz_: XYZd65): SRGBLinear {
    // https://github.com/w3c/csswg-drafts/blob/fba005e2ce9bcac55b49e4aa19b87208b3a0631e/css-color-4/conversions.js#L62
    const xyz = resolveMissing(xyz_, xyZd65ComponentsMut);
    const [r, g, b] = multiplyMatrix(CSS_VALUES_COLOR_FROM_MATRIX_8, xyz.x, xyz.y, xyz.z);
    return new SRGBLinear(r, g, b, xyz.alpha);
  }
}

/** A color in the [`xyz-d50`](https://www.w3.org/TR/css-color-4/#predefined-xyz) color space. */
class XYZd50 implements Value {
  constructor(
    readonly x: f32,
    readonly y: f32,
    readonly z: f32,
    readonly alpha: f32,
  ) {}

  withX(value: f32): XYZd50 {
    "use inline";
    return new XYZd50(/* x */ value, this.y, this.z, this.alpha);
  }

  withY(value: f32): XYZd50 {
    "use inline";
    return new XYZd50(this.x, /* y */ value, this.z, this.alpha);
  }

  withZ(value: f32): XYZd50 {
    "use inline";
    return new XYZd50(this.x, this.y, /* z */ value, this.alpha);
  }

  withAlpha(value: f32): XYZd50 {
    "use inline";
    return new XYZd50(this.x, this.y, this.z, /* alpha */ value);
  }

  static get CHANNEL_KINDS(): [ChannelKind, ChannelKind, ChannelKind] {
    return XYZD50_CHANNEL_KINDS;
  }

  static get CHANNEL_NAMES(): [Bytes, Bytes, Bytes] {
    return XYZD50_CHANNEL_NAMES;
  }

  static get CHANNEL_TYPES(): [u8, u8, u8] {
    return XYZD50_CHANNEL_TYPES;
  }

  static get SRGB_ONLY(): false {
    return false;
  }

  static fromA98(c: A98): XYZd50 {
    "use inline";
    const via = XYZd65.fromA98(c);
    return XYZd50.fromXYZd65(via);
  }

  static fromHSL(c: HSL): XYZd50 {
    "use inline";
    const via = XYZd65.fromHSL(c);
    return XYZd50.fromXYZd65(via);
  }

  static fromHWB(c: HWB): XYZd50 {
    "use inline";
    const via = XYZd65.fromHWB(c);
    return XYZd50.fromXYZd65(via);
  }

  static fromLCH(c: LCH): XYZd50 {
    "use inline";
    const via = XYZd65.fromLCH(c);
    return XYZd50.fromXYZd65(via);
  }

  static fromOKLAB(c: OKLAB): XYZd50 {
    "use inline";
    const via = XYZd65.fromOKLAB(c);
    return XYZd50.fromXYZd65(via);
  }

  static fromOKLCH(c: OKLCH): XYZd50 {
    "use inline";
    const via = XYZd65.fromOKLCH(c);
    return XYZd50.fromXYZd65(via);
  }

  static fromP3(c: P3): XYZd50 {
    "use inline";
    const via = XYZd65.fromP3(c);
    return XYZd50.fromXYZd65(via);
  }

  static fromRec2020(c: Rec2020): XYZd50 {
    "use inline";
    const via = XYZd65.fromRec2020(c);
    return XYZd50.fromXYZd65(via);
  }

  static fromSRGB(c: SRGB): XYZd50 {
    "use inline";
    const via = XYZd65.fromSRGB(c);
    return XYZd50.fromXYZd65(via);
  }

  static fromSRGBLinear(c: SRGBLinear): XYZd50 {
    "use inline";
    const via = XYZd65.fromSRGBLinear(c);
    return XYZd50.fromXYZd65(via);
  }

  eq(other: XYZd50): boolean {
    return channelEq(this.x, other.x) && channelEq(this.y, other.y) && channelEq(this.z, other.z) && channelEq(this.alpha, other.alpha);
  }

  components(): [f32, f32, f32, f32] {
    return [this.x, this.y, this.z, this.alpha];
  }

  intoCssColor(): CssColor {
    "use inline";
    return { kind: CssColorKind.Predefined, value: boxed<PredefinedColor>({ kind: PredefinedColorKind.XyzD50, value: this }) };
  }

  interpolate(p: f32, other: XYZd50, p2: f32): XYZd50 {
    const [a, b, c, alpha] = lerpComponents(this, p, other, p2);
    return new XYZd50(/* x */ a, /* y */ b, /* z */ c, alpha);
  }

  unpremultiply(alphaMultiplier: f32): XYZd50 {
    let self: XYZd50 = this;
    // PERF: precalculate 1/alpha?
    const alpha = +self.alpha;
    if (rawEquals(alpha, alpha) && self.alpha !== Math.fround(0)) {
      self = self.withX(Math.fround(+self.x / +self.alpha));
      self = self.withY(Math.fround(+self.y / +self.alpha));
      self = self.withZ(Math.fround(+self.z / +self.alpha));
      self = self.withAlpha(Math.fround(+self.alpha * +alphaMultiplier));
      return self;
    }
    return self;
  }

  static fromLAB(lab_: LAB): XYZd50 {
    // https://github.com/w3c/csswg-drafts/blob/fba005e2ce9bcac55b49e4aa19b87208b3a0631e/css-color-4/conversions.js#L352
    const lab = resolveMissing<LAB>(lab_, labComponentsMut);
    const l = Math.fround(+lab.l * +Math.fround(100));
    const { a, b } = lab;
    // compute f, starting with the luminance-related term
    const f1 = Math.fround(+Math.fround(+l + +Math.fround(16)) / +Math.fround(116));
    const f0 = Math.fround(+Math.fround(+a / +Math.fround(500)) + +f1);
    const f2 = Math.fround(+f1 - +Math.fround(+b / +Math.fround(200)));
    // compute xyz
    const x =
      Math.fround(numberPowf(+f0, +Math.fround(3))) > COLOR_FROM_E
        ? Math.fround(numberPowf(+f0, +Math.fround(3)))
        : Math.fround(+Math.fround(+Math.fround(+Math.fround(116) * +f0) - +Math.fround(16)) / +COLOR_FROM_K);
    const y =
      l > Math.fround(+COLOR_FROM_K * +COLOR_FROM_E)
        ? Math.fround(numberPowf(+Math.fround(+Math.fround(+l + +Math.fround(16)) / +Math.fround(116)), +Math.fround(3)))
        : Math.fround(+l / +COLOR_FROM_K);
    const z =
      Math.fround(numberPowf(+f2, +Math.fround(3))) > COLOR_FROM_E
        ? Math.fround(numberPowf(+f2, +Math.fround(3)))
        : Math.fround(+Math.fround(+Math.fround(+Math.fround(116) * +f2) - +Math.fround(16)) / +COLOR_FROM_K);
    // Compute XYZ by scaling xyz by reference white
    return new XYZd50(Math.fround(+x * +D50[0]), Math.fround(+y * +D50[1]), Math.fround(+z * +D50[2]), lab.alpha);
  }

  static fromProPhoto(prophoto_: ProPhoto): XYZd50 {
    // https://github.com/w3c/csswg-drafts/blob/fba005e2ce9bcac55b49e4aa19b87208b3a0631e/css-color-4/conversions.js#L118
    // convert an array of prophoto-rgb values
    // where in-gamut colors are in the range [0.0 - 1.0]
    // to linear light (un-companded) form.
    // Transfer curve is gamma 1.8 with a small linear portion
    // Extended transfer function
    const prophoto = resolveMissing<ProPhoto>(prophoto_, proPhotoComponentsMut);
    const r = linProPhotoComponent(prophoto.r);
    const g = linProPhotoComponent(prophoto.g);
    const b = linProPhotoComponent(prophoto.b);
    // https://github.com/w3c/csswg-drafts/blob/fba005e2ce9bcac55b49e4aa19b87208b3a0631e/css-color-4/conversions.js#L155
    // convert an array of linear-light prophoto-rgb values to CIE XYZ
    // using  D50 (so no chromatic adaptation needed afterwards)
    // http://www.brucelindbloom.com/index.html?Eqn_RGB_XYZ_Matrix.html
    const [x, y, z] = multiplyMatrix(CSS_VALUES_COLOR_FROM_MATRIX_3, r, g, b);
    return new XYZd50(x, y, z, prophoto.alpha);
  }

  static fromXYZd65(xyz_: XYZd65): XYZd50 {
    // https://github.com/w3c/csswg-drafts/blob/fba005e2ce9bcac55b49e4aa19b87208b3a0631e/css-color-4/conversions.js#L319
    const xyz = resolveMissing<XYZd65>(xyz_, xyZd65ComponentsMut);
    const [x, y, z] = multiplyMatrix(CSS_VALUES_COLOR_FROM_MATRIX_7, xyz.x, xyz.y, xyz.z);
    return new XYZd50(x, y, z, xyz.alpha);
  }
}

/** A color in the [`xyz-d65`](https://www.w3.org/TR/css-color-4/#predefined-xyz) color space. */
class XYZd65 implements Value {
  constructor(
    readonly x: f32,
    readonly y: f32,
    readonly z: f32,
    readonly alpha: f32,
  ) {}

  withX(value: f32): XYZd65 {
    "use inline";
    return new XYZd65(/* x */ value, this.y, this.z, this.alpha);
  }

  withY(value: f32): XYZd65 {
    "use inline";
    return new XYZd65(this.x, /* y */ value, this.z, this.alpha);
  }

  withZ(value: f32): XYZd65 {
    "use inline";
    return new XYZd65(this.x, this.y, /* z */ value, this.alpha);
  }

  withAlpha(value: f32): XYZd65 {
    "use inline";
    return new XYZd65(this.x, this.y, this.z, /* alpha */ value);
  }

  static get CHANNEL_KINDS(): [ChannelKind, ChannelKind, ChannelKind] {
    return XYZD65_CHANNEL_KINDS;
  }

  static get CHANNEL_NAMES(): [Bytes, Bytes, Bytes] {
    return XYZD65_CHANNEL_NAMES;
  }

  static get CHANNEL_TYPES(): [u8, u8, u8] {
    return XYZD65_CHANNEL_TYPES;
  }

  static get SRGB_ONLY(): false {
    return false;
  }

  static fromHSL(c: HSL): XYZd65 {
    "use inline";
    const via = SRGB.fromHSL(c);
    return XYZd65.fromSRGB(via);
  }

  static fromHWB(c: HWB): XYZd65 {
    "use inline";
    const via = SRGB.fromHWB(c);
    return XYZd65.fromSRGB(via);
  }

  static fromLAB(c: LAB): XYZd65 {
    "use inline";
    const via = XYZd50.fromLAB(c);
    return XYZd65.fromXYZd50(via);
  }

  static fromLCH(c: LCH): XYZd65 {
    "use inline";
    const via = LAB.fromLCH(c);
    return XYZd65.fromLAB(via);
  }

  static fromOKLCH(c: OKLCH): XYZd65 {
    "use inline";
    const via = OKLAB.fromOKLCH(c);
    return XYZd65.fromOKLAB(via);
  }

  static fromProPhoto(c: ProPhoto): XYZd65 {
    "use inline";
    const via = XYZd50.fromProPhoto(c);
    return XYZd65.fromXYZd50(via);
  }

  static fromSRGB(c: SRGB): XYZd65 {
    "use inline";
    const via = SRGBLinear.fromSRGB(c);
    return XYZd65.fromSRGBLinear(via);
  }

  eq(other: XYZd65): boolean {
    return channelEq(this.x, other.x) && channelEq(this.y, other.y) && channelEq(this.z, other.z) && channelEq(this.alpha, other.alpha);
  }

  components(): [f32, f32, f32, f32] {
    return [this.x, this.y, this.z, this.alpha];
  }

  intoCssColor(): CssColor {
    "use inline";
    return { kind: CssColorKind.Predefined, value: boxed<PredefinedColor>({ kind: PredefinedColorKind.XyzD65, value: this }) };
  }

  interpolate(p: f32, other: XYZd65, p2: f32): XYZd65 {
    const [a, b, c, alpha] = lerpComponents(this, p, other, p2);
    return new XYZd65(/* x */ a, /* y */ b, /* z */ c, alpha);
  }

  unpremultiply(alphaMultiplier: f32): XYZd65 {
    let self: XYZd65 = this;
    // PERF: precalculate 1/alpha?
    const alpha = +self.alpha;
    if (rawEquals(alpha, alpha) && self.alpha !== Math.fround(0)) {
      self = self.withX(Math.fround(+self.x / +self.alpha));
      self = self.withY(Math.fround(+self.y / +self.alpha));
      self = self.withZ(Math.fround(+self.z / +self.alpha));
      self = self.withAlpha(Math.fround(+self.alpha * +alphaMultiplier));
      return self;
    }
    return self;
  }

  static fromSRGBLinear(rgb_: SRGBLinear): XYZd65 {
    // https://github.com/w3c/csswg-drafts/blob/fba005e2ce9bcac55b49e4aa19b87208b3a0631e/css-color-4/conversions.js#L50
    // convert an array of linear-light sRGB values to CIE XYZ
    // using sRGB's own white, D65 (no chromatic adaptation)
    const rgb = resolveMissing<SRGBLinear>(rgb_, srgbLinearComponentsMut);
    const [x, y, z] = multiplyMatrix(COLOR_FROM_MATRIX, rgb.r, rgb.g, rgb.b);
    return new XYZd65(x, y, z, rgb.alpha);
  }

  static fromP3(p3_: P3): XYZd65 {
    // https://github.com/w3c/csswg-drafts/blob/fba005e2ce9bcac55b49e4aa19b87208b3a0631e/css-color-4/conversions.js#L91
    // convert linear-light display-p3 values to CIE XYZ
    // using D65 (no chromatic adaptation)
    // http://www.brucelindbloom.com/index.html?Eqn_RGB_XYZ_Matrix.html
    const p = resolveMissing<P3>(p3_, p3ComponentsMut);
    const [x, y, z] = multiplyMatrix(CSS_VALUES_COLOR_FROM_MATRIX, linSrgbComponent(p.r), linSrgbComponent(p.g), linSrgbComponent(p.b));
    return new XYZd65(x, y, z, p.alpha);
  }

  static fromA98(a98_: A98): XYZd65 {
    // https://github.com/w3c/csswg-drafts/blob/fba005e2ce9bcac55b49e4aa19b87208b3a0631e/css-color-4/conversions.js#L181
    // convert an array of a98-rgb values in the range 0.0 - 1.0
    // to linear light (un-companded) form.
    // negative values are also now accepted
    const a98 = resolveMissing<A98>(a98_, a98ComponentsMut);
    const r = linA98rgbComponent(a98.r);
    const g = linA98rgbComponent(a98.g);
    const b = linA98rgbComponent(a98.b);
    // convert an array of linear-light a98-rgb values to CIE XYZ
    // http://www.brucelindbloom.com/index.html?Eqn_RGB_XYZ_Matrix.html
    // has greater numerical precision than section 4.3.5.3 of
    // https://www.adobe.com/digitalimag/pdfs/AdobeRGB1998.pdf
    // but the values below were calculated from first principles
    // from the chromaticity coordinates of R G B W
    // see matrixmaker.html
    const [x, y, z] = multiplyMatrix(CSS_VALUES_COLOR_FROM_MATRIX_2, r, g, b);
    return new XYZd65(x, y, z, a98.alpha);
  }

  static fromRec2020(rec2020_: Rec2020): XYZd65 {
    // https://github.com/w3c/csswg-drafts/blob/fba005e2ce9bcac55b49e4aa19b87208b3a0631e/css-color-4/conversions.js#L235
    // convert an array of rec2020 RGB values in the range 0.0 - 1.0
    // to linear light (un-companded) form.
    // ITU-R BT.2020-2 p.4
    const rec2020 = resolveMissing<Rec2020>(rec2020_, rec2020ComponentsMut);
    const r = linRec2020Component(rec2020.r);
    const g = linRec2020Component(rec2020.g);
    const b = linRec2020Component(rec2020.b);
    // https://github.com/w3c/csswg-drafts/blob/fba005e2ce9bcac55b49e4aa19b87208b3a0631e/css-color-4/conversions.js#L276
    // convert an array of linear-light rec2020 values to CIE XYZ
    // using  D65 (no chromatic adaptation)
    // http://www.brucelindbloom.com/index.html?Eqn_RGB_XYZ_Matrix.html
    const [x, y, z] = multiplyMatrix(CSS_VALUES_COLOR_FROM_MATRIX_4, r, g, b);
    return new XYZd65(x, y, z, rec2020.alpha);
  }

  static fromXYZd50(xyz_: XYZd50): XYZd65 {
    // https://github.com/w3c/csswg-drafts/blob/fba005e2ce9bcac55b49e4aa19b87208b3a0631e/css-color-4/conversions.js#L105
    const xyz = resolveMissing(xyz_, xyZd50ComponentsMut);
    const [x, y, z] = multiplyMatrix(CSS_VALUES_COLOR_FROM_MATRIX_5, xyz.x, xyz.y, xyz.z);
    return new XYZd65(x, y, z, xyz.alpha);
  }

  static fromOKLAB(lab_: OKLAB): XYZd65 {
    // https://github.com/w3c/csswg-drafts/blob/fba005e2ce9bcac55b49e4aa19b87208b3a0631e/css-color-4/conversions.js#L418
    const lab = resolveMissing<OKLAB>(lab_, oklabComponentsMut);
    const [a, b, c] = multiplyMatrix(OKLAB_TO_LMS, lab.l, lab.a, lab.b);
    const multiplyMatrix2 = multiplyMatrix(
      LMS_TO_XYZ,
      Math.fround(numberPowf(+a, +Math.fround(3))),
      Math.fround(numberPowf(+b, +Math.fround(3))),
      Math.fround(numberPowf(+c, +Math.fround(3))),
    );
    const [x, y, z] = multiplyMatrix2;
    return new XYZd65(x, y, z, lab.alpha);
  }
}

const A98_CHANNEL_NAMES: [Bytes, Bytes, Bytes] = [letters("r"), letters("g"), letters("b")];

const HSL_CHANNEL_NAMES: [Bytes, Bytes, Bytes] = [letters("h"), letters("s"), letters("l")];

const HWB_CHANNEL_NAMES: [Bytes, Bytes, Bytes] = [letters("h"), letters("w"), letters("b")];

const LAB_CHANNEL_NAMES: [Bytes, Bytes, Bytes] = [letters("l"), letters("a"), letters("b")];

const LCH_CHANNEL_NAMES: [Bytes, Bytes, Bytes] = [letters("l"), letters("c"), letters("h")];

const OKLAB_CHANNEL_NAMES: [Bytes, Bytes, Bytes] = [letters("l"), letters("a"), letters("b")];

const OKLCH_CHANNEL_NAMES: [Bytes, Bytes, Bytes] = [letters("l"), letters("c"), letters("h")];

const P3_CHANNEL_NAMES: [Bytes, Bytes, Bytes] = [letters("r"), letters("g"), letters("b")];

const PRO_PHOTO_CHANNEL_NAMES: [Bytes, Bytes, Bytes] = [letters("r"), letters("g"), letters("b")];

const REC2020_CHANNEL_NAMES: [Bytes, Bytes, Bytes] = [letters("r"), letters("g"), letters("b")];

const SRGBLINEAR_CHANNEL_NAMES: [Bytes, Bytes, Bytes] = [letters("r"), letters("g"), letters("b")];

const SRGB_CHANNEL_NAMES: [Bytes, Bytes, Bytes] = [letters("r"), letters("g"), letters("b")];

const XYZD50_CHANNEL_NAMES: [Bytes, Bytes, Bytes] = [letters("x"), letters("y"), letters("z")];

const XYZD65_CHANNEL_NAMES: [Bytes, Bytes, Bytes] = [letters("x"), letters("y"), letters("z")];

const CT_PCT: ChannelType = CHANNEL_TYPE_PERCENTAGE;

const A98_CHANNEL_TYPES: [ChannelType, ChannelType, ChannelType] = [CT_PCT, CT_PCT, CT_PCT];

const CT_ANG: ChannelType = CHANNEL_TYPE_ANGLE;

const HSL_CHANNEL_TYPES: [ChannelType, ChannelType, ChannelType] = [CT_ANG, CT_PCT, CT_PCT];

const HWB_CHANNEL_TYPES: [ChannelType, ChannelType, ChannelType] = [CT_ANG, CT_PCT, CT_PCT];

const CT_NUM: ChannelType = CHANNEL_TYPE_NUMBER;

const LAB_CHANNEL_TYPES: [ChannelType, ChannelType, ChannelType] = [CT_PCT, CT_NUM, CT_NUM];

const LCH_CHANNEL_TYPES: [ChannelType, ChannelType, ChannelType] = [CT_PCT, CT_NUM, CT_ANG];

const OKLAB_CHANNEL_TYPES: [ChannelType, ChannelType, ChannelType] = [CT_PCT, CT_NUM, CT_NUM];

const OKLCH_CHANNEL_TYPES: [ChannelType, ChannelType, ChannelType] = [CT_PCT, CT_NUM, CT_ANG];

const P3_CHANNEL_TYPES: [ChannelType, ChannelType, ChannelType] = [CT_PCT, CT_PCT, CT_PCT];

const PRO_PHOTO_CHANNEL_TYPES: [ChannelType, ChannelType, ChannelType] = [CT_PCT, CT_PCT, CT_PCT];

const REC2020_CHANNEL_TYPES: [ChannelType, ChannelType, ChannelType] = [CT_PCT, CT_PCT, CT_PCT];

const SRGBLINEAR_CHANNEL_TYPES: [ChannelType, ChannelType, ChannelType] = [CT_PCT, CT_PCT, CT_PCT];

const SRGB_CHANNEL_TYPES: [ChannelType, ChannelType, ChannelType] = [CT_PCT, CT_PCT, CT_PCT];

const XYZD50_CHANNEL_TYPES: [ChannelType, ChannelType, ChannelType] = [CT_PCT, CT_PCT, CT_PCT];

const XYZD65_CHANNEL_TYPES: [ChannelType, ChannelType, ChannelType] = [CT_PCT, CT_PCT, CT_PCT];

const A98_CHANNEL_KINDS: [ChannelKind, ChannelKind, ChannelKind] = [ChannelKind.Red, ChannelKind.Green, ChannelKind.Blue];

const HSL_CHANNEL_KINDS: [ChannelKind, ChannelKind, ChannelKind] = [ChannelKind.Hue, ChannelKind.Colorfulness, ChannelKind.Lightness];

const HWB_CHANNEL_KINDS: [ChannelKind, ChannelKind, ChannelKind] = [ChannelKind.Hue, ChannelKind.Whiteness, ChannelKind.Blackness];

const LAB_CHANNEL_KINDS: [ChannelKind, ChannelKind, ChannelKind] = [ChannelKind.Lightness, ChannelKind.OpponentA, ChannelKind.OpponentB];

const LCH_CHANNEL_KINDS: [ChannelKind, ChannelKind, ChannelKind] = [ChannelKind.Lightness, ChannelKind.Colorfulness, ChannelKind.Hue];

const OKLAB_CHANNEL_KINDS: [ChannelKind, ChannelKind, ChannelKind] = [ChannelKind.Lightness, ChannelKind.OpponentA, ChannelKind.OpponentB];

const OKLCH_CHANNEL_KINDS: [ChannelKind, ChannelKind, ChannelKind] = [ChannelKind.Lightness, ChannelKind.Colorfulness, ChannelKind.Hue];

const P3_CHANNEL_KINDS: [ChannelKind, ChannelKind, ChannelKind] = [ChannelKind.Red, ChannelKind.Green, ChannelKind.Blue];

const PRO_PHOTO_CHANNEL_KINDS: [ChannelKind, ChannelKind, ChannelKind] = [ChannelKind.Red, ChannelKind.Green, ChannelKind.Blue];

const REC2020_CHANNEL_KINDS: [ChannelKind, ChannelKind, ChannelKind] = [ChannelKind.Red, ChannelKind.Green, ChannelKind.Blue];

const SRGBLINEAR_CHANNEL_KINDS: [ChannelKind, ChannelKind, ChannelKind] = [ChannelKind.Red, ChannelKind.Green, ChannelKind.Blue];

const SRGB_CHANNEL_KINDS: [ChannelKind, ChannelKind, ChannelKind] = [ChannelKind.Red, ChannelKind.Green, ChannelKind.Blue];

const XYZD50_CHANNEL_KINDS: [ChannelKind, ChannelKind, ChannelKind] = [ChannelKind.Red, ChannelKind.Green, ChannelKind.Blue];

const XYZD65_CHANNEL_KINDS: [ChannelKind, ChannelKind, ChannelKind] = [ChannelKind.Red, ChannelKind.Green, ChannelKind.Blue];

const HSL_SRGB_ONLY: boolean = true;

const HWB_SRGB_ONLY: boolean = true;

function labPremultiply(self: Ref<LAB>): void {
  const alpha = +self.value.alpha;
  if (rawEquals(alpha, alpha)) {
    self.value = self.value.withL(Math.fround(+self.value.l * +self.value.alpha));
    self.value = self.value.withA(Math.fround(+self.value.a * +self.value.alpha));
    self.value = self.value.withB(Math.fround(+self.value.b * +self.value.alpha));
  }
}

function oklabPremultiply(self: Ref<OKLAB>): void {
  const alpha = +self.value.alpha;
  if (rawEquals(alpha, alpha)) {
    self.value = self.value.withL(Math.fround(+self.value.l * +self.value.alpha));
    self.value = self.value.withA(Math.fround(+self.value.a * +self.value.alpha));
    self.value = self.value.withB(Math.fround(+self.value.b * +self.value.alpha));
  }
}

function srgbLinearPremultiply(self: Ref<SRGBLinear>): void {
  const alpha = +self.value.alpha;
  if (rawEquals(alpha, alpha)) {
    self.value = self.value.withR(Math.fround(+self.value.r * +self.value.alpha));
    self.value = self.value.withG(Math.fround(+self.value.g * +self.value.alpha));
    self.value = self.value.withB(Math.fround(+self.value.b * +self.value.alpha));
  }
}

function srgbPremultiply(self: Ref<SRGB>): void {
  const alpha = +self.value.alpha;
  if (rawEquals(alpha, alpha)) {
    self.value = self.value.withR(Math.fround(+self.value.r * +self.value.alpha));
    self.value = self.value.withG(Math.fround(+self.value.g * +self.value.alpha));
    self.value = self.value.withB(Math.fround(+self.value.b * +self.value.alpha));
  }
}

function xyZd50Premultiply(self: Ref<XYZd50>): void {
  const alpha = +self.value.alpha;
  if (rawEquals(alpha, alpha)) {
    self.value = self.value.withX(Math.fround(+self.value.x * +self.value.alpha));
    self.value = self.value.withY(Math.fround(+self.value.y * +self.value.alpha));
    self.value = self.value.withZ(Math.fround(+self.value.z * +self.value.alpha));
  }
}

function xyZd65Premultiply(self: Ref<XYZd65>): void {
  const alpha = +self.value.alpha;
  if (rawEquals(alpha, alpha)) {
    self.value = self.value.withX(Math.fround(+self.value.x * +self.value.alpha));
    self.value = self.value.withY(Math.fround(+self.value.y * +self.value.alpha));
    self.value = self.value.withZ(Math.fround(+self.value.z * +self.value.alpha));
  }
}

function hslPremultiply(self: Ref<HSL>): void {
  const alpha = +self.value.alpha;
  if (rawEquals(alpha, alpha)) {
    self.value = self.value.withS(Math.fround(+self.value.s * +self.value.alpha));
    self.value = self.value.withL(Math.fround(+self.value.l * +self.value.alpha));
  }
}

function hwbPremultiply(self: Ref<HWB>): void {
  const alpha = +self.value.alpha;
  if (rawEquals(alpha, alpha)) {
    self.value = self.value.withW(Math.fround(+self.value.w * +self.value.alpha));
    self.value = self.value.withB(Math.fround(+self.value.b * +self.value.alpha));
  }
}

function lchPremultiply(self: Ref<LCH>): void {
  const alpha = +self.value.alpha;
  if (rawEquals(alpha, alpha)) {
    self.value = self.value.withL(Math.fround(+self.value.l * +self.value.alpha));
    self.value = self.value.withC(Math.fround(+self.value.c * +self.value.alpha));
  }
}

function oklchPremultiply(self: Ref<OKLCH>): void {
  const alpha = +self.value.alpha;
  if (rawEquals(alpha, alpha)) {
    self.value = self.value.withL(Math.fround(+self.value.l * +self.value.alpha));
    self.value = self.value.withC(Math.fround(+self.value.c * +self.value.alpha));
  }
}

function hslAdjustHue(self: Ref<HSL>, other: Ref<HSL>, method: HueInterpolationMethod): void {
  const ref = new Ref<f32>(self.value.h);
  const ref2 = new Ref<f32>(other.value.h);
  hueInterpolationMethodInterpolate(method, ref, ref2);
  self.value = self.value.withH(ref.value);
  other.value = other.value.withH(ref2.value);
}

function hwbAdjustHue(self: Ref<HWB>, other: Ref<HWB>, method: HueInterpolationMethod): void {
  const ref = new Ref<f32>(self.value.h);
  const ref2 = new Ref<f32>(other.value.h);
  hueInterpolationMethodInterpolate(method, ref, ref2);
  self.value = self.value.withH(ref.value);
  other.value = other.value.withH(ref2.value);
}

function lchAdjustHue(self: Ref<LCH>, other: Ref<LCH>, method: HueInterpolationMethod): void {
  const ref = new Ref<f32>(self.value.h);
  const ref2 = new Ref<f32>(other.value.h);
  hueInterpolationMethodInterpolate(method, ref, ref2);
  self.value = self.value.withH(ref.value);
  other.value = other.value.withH(ref2.value);
}

function oklchAdjustHue(self: Ref<OKLCH>, other: Ref<OKLCH>, method: HueInterpolationMethod): void {
  const ref = new Ref<f32>(self.value.h);
  const ref2 = new Ref<f32>(other.value.h);
  hueInterpolationMethodInterpolate(method, ref, ref2);
  self.value = self.value.withH(ref.value);
  other.value = other.value.withH(ref2.value);
}

export class ComponentParser implements Value {
  constructor(
    public allowNone: boolean,
    public from: Pinned<RelativeComponentParser> | null,
  ) {}

  static new(allowNone: boolean): ComponentParser {
    return new ComponentParser(allowNone, null);
  }

  /** `func` is called as `func(input, parser)`. */
  parseRelative_2<
    T_ extends { components(): [f32, f32, f32, f32] },
    C,
    TClass extends {
      readonly SRGB_ONLY: boolean;
      fromSRGB(rgb_: SRGB): T_;
      readonly CHANNEL_NAMES: [Bytes, Bytes, Bytes];
      readonly CHANNEL_TYPES: [u8, u8, u8];
    },
    OfSelf extends { resolveMissing(self: T_): T_; tryFromCssColor(color: CssColor): T_ | null },
  >(
    this: Pinned<ComponentParser>,
    input: Pinned<Parser>,
    func: (a: Pinned<Parser>, b: Pinned<ComponentParser>) => C,
    classOfT: TClass,
    ofSelf: OfSelf,
    lightDarkOwned: (light: C, dark: C) => C,
  ): C {
    let result: true | ThrownParseErrorParserError;
    try {
      input.tryParseAParserVoid(i => {
        i.expectIdentMatching(letters("from"));
      });
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      result = e;
    }
    if (!(result instanceof ThrownParseErrorParserError)) {
      const from = cssColorParse(input);
      return this.parseFrom_2<T_, C, TClass, OfSelf>(from, input, func, classOfT, ofSelf, lightDarkOwned);
    }
    return func(input, this);
  }

  /** `func` is called as `func(input, parser)`. */
  parseRelative<
    T_ extends { components(): [f32, f32, f32, f32] },
    TClass extends {
      readonly SRGB_ONLY: false;
      fromSRGB(c: SRGB): T_;
      readonly CHANNEL_NAMES: [Bytes, Bytes, Bytes];
      readonly CHANNEL_TYPES: [u8, u8, u8];
    },
    OfT extends { resolveMissing(self: T_): T_; tryFromCssColor(color: CssColor): T_ | null },
  >(
    this: Pinned<ComponentParser>,
    input: Pinned<Parser>,
    func: (a: Pinned<Parser>, b: Pinned<ComponentParser>) => CssColor,
    classOfT: TClass,
    ofT: OfT,
  ): CssColor {
    let result: true | ThrownParseErrorParserError;
    try {
      input.tryParseAParserVoid(i => {
        i.expectIdentMatching(letters("from"));
      });
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      result = e;
    }
    if (!(result instanceof ThrownParseErrorParserError)) {
      const from = cssColorParse(input);
      return this.parseFrom<T_, TClass, OfT>(from, input, func, classOfT, ofT);
    }
    return func(input, this);
  }

  /** `func` is called as `func(input, parser)`. */
  parseRelativeSRGB<C>(
    this: Pinned<ComponentParser>,
    input: Pinned<Parser>,
    func: (a: Pinned<Parser>, b: Pinned<ComponentParser>) => C,
    lightDarkOwned: (light: C, dark: C) => C,
  ): C {
    let result: true | ThrownParseErrorParserError;
    try {
      input.tryParseAParserVoid((i: Pinned<Parser>): void => {
        i.expectIdentMatching(letters("from"));
      });
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      result = e;
    }
    if (!(result instanceof ThrownParseErrorParserError)) {
      const from = cssColorParse(input);
      return this.parseFromSRGB(from, input, func, lightDarkOwned);
    }
    return func(input, this);
  }

  parseFrom_2<
    T_ extends { components(): [f32, f32, f32, f32] },
    C,
    TClass extends {
      readonly SRGB_ONLY: boolean;
      fromSRGB(rgb_: SRGB): T_;
      readonly CHANNEL_NAMES: [Bytes, Bytes, Bytes];
      readonly CHANNEL_TYPES: [u8, u8, u8];
    },
    OfSelf extends { resolveMissing(self: T_): T_; tryFromCssColor(color: CssColor): T_ | null },
  >(
    this: Pinned<ComponentParser>,
    from: CssColor,
    input: Pinned<Parser>,
    func: (a: Pinned<Parser>, b: Pinned<ComponentParser>) => C,
    classOfT: TClass,
    ofSelf: OfSelf,
    lightDarkOwned: (light: C, dark: C) => C,
  ): C {
    if (from.kind === CssColorKind.LightDark) {
      const { light, dark } = from;
      const state = input.state();
      const light2 = this.parseFrom_2<T_, C, TClass, OfSelf>(light.value, input, func, classOfT, ofSelf, lightDarkOwned);
      input.reset(state);
      const dark2 = this.parseFrom_2<T_, C, TClass, OfSelf>(dark.value, input, func, classOfT, ofSelf, lightDarkOwned);
      return lightDarkOwned(light2, dark2);
    }
    const newFrom = cssColorToSpace2<T_, TClass, OfSelf>(from, parserOptsClipColors(input.flags), classOfT, ofSelf);
    if (newFrom === null) throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
    this.from = pinned(RelativeComponentParser.new(ofSelf.resolveMissing(newFrom), classOfT));
    return func(input, this);
  }

  parseFrom<
    T_ extends { components(): [f32, f32, f32, f32] },
    TClass extends {
      readonly SRGB_ONLY: false;
      fromSRGB(c: SRGB): T_;
      readonly CHANNEL_NAMES: [Bytes, Bytes, Bytes];
      readonly CHANNEL_TYPES: [u8, u8, u8];
    },
    OfT extends { resolveMissing(self: T_): T_; tryFromCssColor(color: CssColor): T_ | null },
  >(
    this: Pinned<ComponentParser>,
    from: CssColor,
    input: Pinned<Parser>,
    func: (a: Pinned<Parser>, b: Pinned<ComponentParser>) => CssColor,
    classOfT: TClass,
    ofT: OfT,
  ): CssColor {
    if (from.kind === CssColorKind.LightDark) {
      const { light, dark } = from;
      const state = input.state();
      const light2 = this.parseFrom<T_, TClass, OfT>(light.value, input, func, classOfT, ofT);
      input.reset(state);
      const dark2 = this.parseFrom<T_, TClass, OfT>(dark.value, input, func, classOfT, ofT);
      return cssColorLightDarkOwnedLightDarkOwned(light2, dark2);
    }
    const newFrom = cssColorToSpace<T_, TClass, OfT>(from, parserOptsClipColors(input.flags), classOfT, ofT);
    if (newFrom === null) throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
    this.from = pinned(RelativeComponentParser.new(ofT.resolveMissing(newFrom), classOfT));
    return func(input, this);
  }

  parseFromSRGB<C>(
    this: Pinned<ComponentParser>,
    from: CssColor,
    input: Pinned<Parser>,
    func: (a: Pinned<Parser>, b: Pinned<ComponentParser>) => C,
    lightDarkOwned: (light: C, dark: C) => C,
  ): C {
    if (from.kind === CssColorKind.LightDark) {
      const { light, dark } = from;
      const state = input.state();
      const light2 = this.parseFromSRGB(light.value, input, func, lightDarkOwned);
      input.reset(state);
      const dark2 = this.parseFromSRGB(dark.value, input, func, lightDarkOwned);
      return lightDarkOwned(light2, dark2);
    }
    const newFrom = cssColorToSpace_SRGB(from, parserOptsClipColors(input.flags));
    if (newFrom === null) throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
    this.from = pinned(RelativeComponentParser.new(resolveMissing(newFrom, srgbComponentsMut), SRGB));
    return func(input, this);
  }

  /**
   * Clamps a channel of `rgb()`, `hsl()` or `hwb()`. A relative color out of range does not
   * parse: no browser clamps it.
   */
  clampUnit(this: Pinned<ComponentParser>, input: Pinned<Parser>, value: f32): f32 {
    if (this.from !== null && !parserOptsClipColors(input.flags) && !isNearlyUnit(value)) {
      throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
    }
    return Math.fround(numberClamp(+value, +Math.fround(0), +Math.fround(1)));
  }

  parseNone(this: Pinned<ComponentParser>, input: Pinned<Parser>): boolean {
    if (!this.allowNone) return false;
    let result: true | ThrownParseErrorParserError;
    try {
      input.tryParseAParserVoid((i: Pinned<Parser>): void => {
        i.expectIdentMatching(letters("none"));
      });
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      result = e;
    }
    return !(result instanceof ThrownParseErrorParserError);
  }

  parseNumberOrPercentage(this: Pinned<ComponentParser>, input: Pinned<Parser>): NumberOrPercentage {
    const from = this.from;
    if (from !== null) {
      const result = caught(
        (): NumberOrPercentage =>
          input.tryParse<NumberOrPercentage>((i: Pinned<Parser>): NumberOrPercentage =>
            RelativeComponentParser.parseNumberOrPercentage(i, from),
          ),
        ThrownParseErrorParserError,
        spareParseErrorParserError,
      );
      if (!(result instanceof ThrownParseErrorParserError)) {
        const res: NumberOrPercentage = result as NumberOrPercentage;
        return res;
      }
    }
    const result = caught((): f32 => input.tryParse<f32>(cssNumberFnsParse), ThrownParseErrorParserError, spareParseErrorParserError);
    if (!(result instanceof ThrownParseErrorParserError)) {
      return { kind: NumberOrPercentageKind.Number, value: nanAsZero(result as f32) };
    }
    const result2 = caught((): Percentage => input.tryParse<f32>(percentageParse), ThrownParseErrorParserError, spareParseErrorParserError);
    if (!(result2 instanceof ThrownParseErrorParserError)) {
      return { kind: NumberOrPercentageKind.Percentage, unitValue: nanAsZero(result2 as f32) };
    }
    if (this.parseNone(input)) {
      return { kind: NumberOrPercentageKind.Number, value: floatOf32(0x7fc00000) };
    }
    throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
  }

  parseAngleOrNumber(this: Pinned<ComponentParser>, input: Pinned<Parser>): AngleOrNumber {
    const from = this.from;
    if (from !== null) {
      const result = caught(
        (): AngleOrNumber =>
          input.tryParse<AngleOrNumber>((i: Pinned<Parser>): AngleOrNumber => RelativeComponentParser.parseAngleOrNumber(i, from)),
        ThrownParseErrorParserError,
        spareParseErrorParserError,
      );
      if (!(result instanceof ThrownParseErrorParserError)) {
        const res: AngleOrNumber = result as AngleOrNumber;
        return res;
      }
    }
    const result = caught((): Angle => input.tryParse<Angle>(angleParse), ThrownParseErrorParserError, spareParseErrorParserError);
    if (!(result instanceof ThrownParseErrorParserError)) {
      const angle: Angle = result as Angle;
      return { kind: AngleOrNumberKind.Angle, degrees: angleToDegrees(angle) };
    }
    const result2 = caught((): f32 => input.tryParse<f32>(cssNumberFnsParse), ThrownParseErrorParserError, spareParseErrorParserError);
    if (!(result2 instanceof ThrownParseErrorParserError)) {
      return { kind: AngleOrNumberKind.Number, value: result2 as f32 };
    }
    throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
  }

  parsePercentage(this: Pinned<ComponentParser>, input: Pinned<Parser>): f32 {
    const result = caught((): Percentage => input.tryParse<f32>(percentageParse), ThrownParseErrorParserError, spareParseErrorParserError);
    if (!(result instanceof ThrownParseErrorParserError)) {
      const val: Percentage = result as f32;
      return nanAsZero(val);
    }
    if (this.parseNone(input)) return floatOf32(0x7fc00000);
    throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
  }

  parseNumber(this: Pinned<ComponentParser>, input: Pinned<Parser>): f32 {
    const result = caught((): f32 => input.tryParse<f32>(cssNumberFnsParse), ThrownParseErrorParserError, spareParseErrorParserError);
    if (!(result instanceof ThrownParseErrorParserError)) {
      const val: f32 = result as f32;
      return nanAsZero(val);
    }
    if (this.parseNone(input)) return floatOf32(0x7fc00000);
    throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
  }
}

/**
 * A channel holds `none` as NaN. The NaN of a `calc()` is 0:
 * https://drafts.csswg.org/css-values-4/#calc-ieee
 */
function nanAsZero(value: f32): f32 {
  "use inline";
  const x = +value;
  if (!rawEquals(x, x)) return Math.fround(0);
  return value;
}

function cssColorLightDarkOwnedLightDarkOwned(light: CssColor, dark: CssColor): CssColor {
  return cssColorLightDarkOwned(light, dark);
}

/** Either a number or a percentage. */
const enum NumberOrPercentageKind {
  /** `<number>`. */
  Number,
  /** `<percentage>` */
  Percentage,
}
type NumberOrPercentage =
  | { readonly kind: NumberOrPercentageKind.Number; readonly value: f32 }
  | { readonly kind: NumberOrPercentageKind.Percentage; readonly unitValue: f32 };

/** The value as a fraction of `basis`, the number that `100%` stands for. */
function numberOrPercentageUnitValue(self: NumberOrPercentage, basis: f32): f32 {
  "use inline";
  if (self.kind === NumberOrPercentageKind.Number) return Math.fround(+self.value / +basis);
  return self.unitValue;
}

/** The value as a number, where `100%` stands for `basis`. */
function numberOrPercentageNumber(self: NumberOrPercentage, basis: f32): f32 {
  "use inline";
  if (self.kind === NumberOrPercentageKind.Number) return self.value;
  return Math.fround(+self.unitValue * +basis);
}

class RelativeComponentParser implements Value {
  constructor(
    readonly names: [Bytes, Bytes, Bytes],
    public components: [f32, f32, f32, f32],
    readonly types: [ChannelType, ChannelType, ChannelType],
    /** A keyword is the number `component * scale`: `r` runs to 255, the `l` of `lab()` to 100. */
    public scale: [f32, f32, f32],
  ) {}

  static new<
    C extends { components(): [f32, f32, f32, f32] },
    SelfClass extends { readonly CHANNEL_NAMES: [Bytes, Bytes, Bytes]; readonly CHANNEL_TYPES: [u8, u8, u8] },
  >(color: C, classOfSelf: SelfClass): RelativeComponentParser {
    "use inline";
    return new RelativeComponentParser(
      /* names */ channels(color, classOfSelf),
      color.components(),
      types(color, classOfSelf),
      /* scale */ [Math.fround(1), Math.fround(1), Math.fround(1)],
    );
  }

  static parseAngleOrNumber(input: Pinned<Parser>, this_: Pinned<RelativeComponentParser>): AngleOrNumber {
    const allowed = CHANNEL_TYPE_ANGLE | CHANNEL_TYPE_NUMBER;
    const result = caught(
      (): f32 => input.tryParse<f32>((i: Pinned<Parser>): f32 => RelativeComponentParser.parseIdent(i, this_, allowed)),
      ThrownParseErrorParserError,
      spareParseErrorParserError,
    );
    if (!(result instanceof ThrownParseErrorParserError)) return { kind: AngleOrNumberKind.Number, value: result };
    const result2 = caught(
      (): f32 => input.tryParse<f32>((i: Pinned<Parser>): f32 => RelativeComponentParser.parseCalc(i, this_, allowed)),
      ThrownParseErrorParserError,
      spareParseErrorParserError,
    );
    if (!(result2 instanceof ThrownParseErrorParserError)) return { kind: AngleOrNumberKind.Number, value: result2 };
    // `Calc.Value` is `Box<V>`, so box the temporary `Angle`.
    let angle: Angle | ThrownParseErrorParserError;
    try {
      angle = input.tryParse<Angle>((i: Pinned<Parser>): Angle => {
        let calc: Calc<Angle> | ThrownParseErrorParserError;
        try {
          calc = calcParseWith<Angle, typeof OfAngle3, typeof OfAngle2, typeof OfAngle4>(
            i,
            (ident: Bytes): Calc<Angle> | null => {
              "use noinline";
              const ident2 = this_.getIdent(ident, allowed);
              if (ident2 === null) return null;
              return { kind: CalcKind.Value, value: boxed<Angle>({ kind: AngleKind.Deg, value: ident2[0] }) };
            },
            OfAngle3,
            OfAngle2,
            OfAngle4,
          );
        } catch (e) {
          if (!(e instanceof ThrownParseErrorParserError)) throw e;
          spareParseErrorParserError(e);
          calc = e;
        }
        if (!(calc instanceof ThrownParseErrorParserError) && calc.kind === CalcKind.Value) {
          const v = calc.value;
          return v.value;
        }
        throw thrownParseErrorParserError(i.newCustomError({ kind: ParserErrorTag.invalid_value }));
      });
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      angle = e;
    }
    if (!(angle instanceof ThrownParseErrorParserError)) return { kind: AngleOrNumberKind.Angle, degrees: angleToDegrees(angle) };
    throw thrownParseErrorParserError(input.newErrorForNextToken());
  }

  static parseNumberOrPercentage(input: Pinned<Parser>, this_: Pinned<RelativeComponentParser>): NumberOrPercentage {
    const allowed = CHANNEL_TYPE_PERCENTAGE | CHANNEL_TYPE_NUMBER;
    const result = caught(
      (): f32 => input.tryParse<f32>((i: Pinned<Parser>): f32 => RelativeComponentParser.parseIdent(i, this_, allowed)),
      ThrownParseErrorParserError,
      spareParseErrorParserError,
    );
    if (!(result instanceof ThrownParseErrorParserError)) {
      return { kind: NumberOrPercentageKind.Number, value: result as f32 };
    }
    const result2 = caught(
      (): f32 => input.tryParse<f32>((i: Pinned<Parser>): f32 => RelativeComponentParser.parseCalc(i, this_, allowed)),
      ThrownParseErrorParserError,
      spareParseErrorParserError,
    );
    if (!(result2 instanceof ThrownParseErrorParserError)) {
      return { kind: NumberOrPercentageKind.Number, value: nanAsZero(result2 as f32) };
    }
    // A keyword as a percentage, `calc(l + 15%)`, which browsers reject.
    let percentage: Percentage | ThrownParseErrorParserError;
    try {
      percentage = input.tryParse<f32>((i: Pinned<Parser>): Percentage => {
        let calc: Calc<Percentage> | ThrownParseErrorParserError;
        try {
          calc = calcParseWith_Percentage(i, (ident: Bytes): Calc<Percentage> | null => {
            "use noinline";
            const ident2: [f32, f32] | null = this_.getIdent(ident, CHANNEL_TYPE_PERCENTAGE);
            if (ident2 === null) return null;
            const v: f32 = ident2[0];
            return { kind: CalcKind.Value, value: boxed<f32>(v) };
          });
        } catch (e) {
          if (!(e instanceof ThrownParseErrorParserError)) throw e;
          spareParseErrorParserError(e);
          calc = e;
        }
        const calc2: Calc<Percentage> | ThrownParseErrorParserError = calc;
        if (!(calc2 instanceof ThrownParseErrorParserError) && calc2.kind === CalcKind.Value) {
          const v: Gc<Ref<Percentage>> = calc2.value;
          return v.value;
        }
        throw thrownParseErrorParserError(i.newCustomError({ kind: ParserErrorTag.invalid_value }));
      });
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      percentage = e;
    }
    if (!(percentage instanceof ThrownParseErrorParserError)) {
      return { kind: NumberOrPercentageKind.Percentage, unitValue: nanAsZero(percentage as f32) };
    }
    throw thrownParseErrorParserError(input.newErrorForNextToken());
  }

  static parseIdent(input: Pinned<Parser>, this_: Pinned<RelativeComponentParser>, allowedTypes: ChannelType): f32 {
    const ident = input.expectIdent();
    const v = this_.getNumber(ident, allowedTypes);
    if (v !== null) return v;
    throw thrownParseErrorParserError(input.newErrorForNextToken());
  }

  static parseCalc(input: Pinned<Parser>, this_: Pinned<RelativeComponentParser>, allowedTypes: ChannelType): f32 {
    let result: Calc<f32> | ThrownParseErrorParserError;
    try {
      result = calcParseWith<f32, typeof OfF322, typeof OfF322, typeof OfF323>(
        input,
        ident => {
          "use noinline";
          const number2 = this_.getNumber(ident, allowedTypes);
          if (number2 === null) return null;
          return { kind: CalcKind.Number, value: number2 };
        },
        OfF322,
        OfF322,
        OfF323,
      );
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      result = e;
    }
    if (!(result instanceof ThrownParseErrorParserError)) {
      const calcVal = result;
      // PERF: I don't like this redundant allocation
      if (calcVal.kind === CalcKind.Value) return calcVal.value.value;
      if (calcVal.kind === CalcKind.Number) return calcVal.value;
    }
    throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
  }

  getNumber(this: Pinned<RelativeComponentParser>, ident: Bytes, allowedTypes: ChannelType): f32 | null {
    "use inline";
    const ident2 = this.getIdent(ident, allowedTypes);
    if (ident2 === null) return null;
    const [component, scale] = ident2;
    return Math.fround(+component * +scale);
  }

  /** The component that the keyword names, and its scale. */
  getIdent(this: Pinned<RelativeComponentParser>, ident: Bytes, allowedTypes: ChannelType): [f32, f32] | null {
    if (eqlCaseInsensitiveAsciiCheckLength(ident, this.names[0]) && (allowedTypes & this.types[0]) !== 0)
      return [this.components[0], this.scale[0]];
    if (eqlCaseInsensitiveAsciiCheckLength(ident, this.names[1]) && (allowedTypes & this.types[1]) !== 0)
      return [this.components[1], this.scale[1]];
    if (eqlCaseInsensitiveAsciiCheckLength(ident, this.names[2]) && (allowedTypes & this.types[2]) !== 0)
      return [this.components[2], this.scale[2]];
    if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("alpha")) && (allowedTypes & CHANNEL_TYPE_PERCENTAGE) !== 0)
      return [this.components[3], Math.fround(1)];
    return null;
  }
}

function parsePredefined(input: Pinned<Parser>, parser: Pinned<ComponentParser>): CssColor {
  const res = input.parseNestedBlock((i): CssColor => {
    // https://www.w3.org/TR/css-color-4/#color-function
    let result: true | ThrownParseErrorParserError;
    try {
      i.tryParseAParserVoid(i2 => {
        i2.expectIdentMatching(letters("from"));
      });
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      result = e;
    }
    const from = !(result instanceof ThrownParseErrorParserError) ? cssColorParse(i) : null;
    const colorspace = i.expectIdent();
    if (from !== null) {
      const cssColor = from;
      if (cssColor.kind === CssColorKind.LightDark) {
        const { light, dark } = cssColor;
        const state = i.state();
        const lightC = parsePredefinedRelative(i, parser, colorspace, light.value);
        i.reset(state);
        const darkC = parsePredefinedRelative(i, parser, colorspace, dark.value);
        return { kind: CssColorKind.LightDark, light: boxed<CssColor>(lightC), dark: boxed<CssColor>(darkC) };
      }
    }
    return parsePredefinedRelative(i, parser, colorspace, from);
  });
  return res;
}

function parsePredefinedRelative(
  input: Pinned<Parser>,
  parser: Pinned<ComponentParser>,
  colorspace: Bytes,
  from_: CssColor | null,
): CssColor {
  const location = input.currentSourceLocation();
  if (from_ !== null) {
    let relativeComponentParser: Pinned<RelativeComponentParser>;
    if (eqlCaseInsensitiveAsciiCheckLength(colorspace, letters("srgb"))) {
      const v = tryFromCssColor<SRGB, typeof OfSRGB>(from_, OfSRGB);
      if (v !== null) relativeComponentParser = pinned(RelativeComponentParser.new(resolveMissing(v, srgbComponentsMut), SRGB));
      else throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
    } else if (eqlCaseInsensitiveAsciiCheckLength(colorspace, letters("srgb-linear"))) {
      const v = tryFromCssColor<SRGBLinear, typeof OfSRGBLinear>(from_, OfSRGBLinear);
      if (v !== null) relativeComponentParser = pinned(RelativeComponentParser.new(resolveMissing(v, srgbLinearComponentsMut), SRGBLinear));
      else throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
    } else if (eqlCaseInsensitiveAsciiCheckLength(colorspace, letters("display-p3"))) {
      const v = tryFromCssColor<P3, typeof OfP3>(from_, OfP3);
      if (v !== null) relativeComponentParser = pinned(RelativeComponentParser.new(resolveMissing(v, p3ComponentsMut), P3));
      else throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
    } else if (eqlCaseInsensitiveAsciiCheckLength(colorspace, letters("a98-rgb"))) {
      const v = tryFromCssColor<A98, typeof OfA98>(from_, OfA98);
      if (v !== null) relativeComponentParser = pinned(RelativeComponentParser.new(resolveMissing(v, a98ComponentsMut), A98));
      else throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
    } else if (eqlCaseInsensitiveAsciiCheckLength(colorspace, letters("prophoto-rgb"))) {
      const v = tryFromCssColor<ProPhoto, typeof OfProPhoto>(from_, OfProPhoto);
      if (v !== null) relativeComponentParser = pinned(RelativeComponentParser.new(resolveMissing(v, proPhotoComponentsMut), ProPhoto));
      else throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
    } else if (eqlCaseInsensitiveAsciiCheckLength(colorspace, letters("rec2020"))) {
      const v = tryFromCssColor<Rec2020, typeof OfRec2020>(from_, OfRec2020);
      if (v !== null) relativeComponentParser = pinned(RelativeComponentParser.new(resolveMissing(v, rec2020ComponentsMut), Rec2020));
      else throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
    } else if (eqlCaseInsensitiveAsciiCheckLength(colorspace, letters("xyz-d50"))) {
      const v = tryFromCssColor<XYZd50, typeof OfXYZd50>(from_, OfXYZd50);
      if (v !== null) relativeComponentParser = pinned(RelativeComponentParser.new(resolveMissing(v, xyZd50ComponentsMut), XYZd50));
      else throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
    } else if (
      eqlCaseInsensitiveAsciiCheckLength(colorspace, letters("xyz")) ||
      eqlCaseInsensitiveAsciiCheckLength(colorspace, letters("xyz-d65"))
    ) {
      const v = tryFromCssColor<XYZd65, typeof OfXYZd65>(from_, OfXYZd65);
      if (v !== null) relativeComponentParser = pinned(RelativeComponentParser.new(resolveMissing(v, xyZd65ComponentsMut), XYZd65));
      else throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
    } else {
      throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: colorspace }));
    }
    parser.from = relativeComponentParser;
  }
  // Out of gamut values should not be clamped, i.e. values < 0 or > 1 should be preserved.
  // The browser will gamut-map the color for the target device that it is rendered on.
  const a = input.tryParse<f32>((i: Pinned<Parser>): f32 => parseNumberOrPercentage(i, parser));
  const b = input.tryParse<f32>((i: Pinned<Parser>): f32 => parseNumberOrPercentage(i, parser));
  const c = input.tryParse<f32>((i: Pinned<Parser>): f32 => parseNumberOrPercentage(i, parser));
  const alpha = parseAlpha(input, parser);
  let predefined: PredefinedColor;
  if (eqlCaseInsensitiveAsciiCheckLength(colorspace, letters("srgb"))) {
    predefined = { kind: PredefinedColorKind.Srgb, value: new SRGB(/* r */ a, /* g */ b, /* b */ c, alpha) };
  } else if (eqlCaseInsensitiveAsciiCheckLength(colorspace, letters("srgb-linear"))) {
    predefined = { kind: PredefinedColorKind.SrgbLinear, value: new SRGBLinear(/* r */ a, /* g */ b, /* b */ c, alpha) };
  } else if (eqlCaseInsensitiveAsciiCheckLength(colorspace, letters("display-p3"))) {
    predefined = { kind: PredefinedColorKind.DisplayP3, value: new P3(/* r */ a, /* g */ b, /* b */ c, alpha) };
  } else if (eqlCaseInsensitiveAsciiCheckLength(colorspace, letters("a98-rgb"))) {
    predefined = { kind: PredefinedColorKind.A98, value: new A98(/* r */ a, /* g */ b, /* b */ c, alpha) };
  } else if (eqlCaseInsensitiveAsciiCheckLength(colorspace, letters("prophoto-rgb"))) {
    predefined = { kind: PredefinedColorKind.Prophoto, value: new ProPhoto(/* r */ a, /* g */ b, /* b */ c, alpha) };
  } else if (eqlCaseInsensitiveAsciiCheckLength(colorspace, letters("rec2020"))) {
    predefined = { kind: PredefinedColorKind.Rec2020, value: new Rec2020(/* r */ a, /* g */ b, /* b */ c, alpha) };
  } else if (eqlCaseInsensitiveAsciiCheckLength(colorspace, letters("xyz-d50"))) {
    predefined = { kind: PredefinedColorKind.XyzD50, value: new XYZd50(/* x */ a, /* y */ b, /* z */ c, alpha) };
  } else if (
    eqlCaseInsensitiveAsciiCheckLength(colorspace, letters("xyz")) ||
    eqlCaseInsensitiveAsciiCheckLength(colorspace, letters("xyz-d65"))
  ) {
    predefined = { kind: PredefinedColorKind.XyzD65, value: new XYZd65(/* x */ a, /* y */ b, /* z */ c, alpha) };
  } else {
    throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: colorspace }));
  }
  return { kind: CssColorKind.Predefined, value: boxed<PredefinedColor>(predefined) };
}

function colorSpaceNameFromAsciiCaseInsensitive(ident: Bytes): ColorSpaceName | null {
  return keywords45GetAsciiCaseInsensitive(ident);
}

function colorSpaceNameParse(input: Pinned<Parser>): ColorSpaceName {
  return EnumPropertyParse<ColorSpaceName>(input, colorSpaceNameFromAsciiCaseInsensitive);
}

function parseColorMix(input: Pinned<Parser>): CssColor {
  input.expectIdentMatching(letters("in"));
  const method = colorSpaceNameParse(input);
  let hueMethod_: HueInterpolationMethod | ThrownParseErrorParserError;
  if (method === ColorSpaceName.Hsl || method === ColorSpaceName.Hwb || method === ColorSpaceName.Lch || method === ColorSpaceName.Oklch) {
    const hueMethod = caught(() => input.tryParse<HueInterpolationMethod>(hueInterpolationMethodParse), ThrownParseErrorParserError);
    if (!(hueMethod instanceof ThrownParseErrorParserError)) input.expectIdentMatching(letters("hue"));
    hueMethod_ = hueMethod;
  } else {
    hueMethod_ = HueInterpolationMethod.Shorter;
  }
  let hueMethod: HueInterpolationMethod;
  try {
    if (hueMethod_ instanceof ThrownParseErrorParserError) throw hueMethod_;
    hueMethod = hueMethod_;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    hueMethod = HueInterpolationMethod.Shorter;
  }
  input.expectComma();
  const firstPercent_ = caught(
    () => input.tryParse<f32>(i => i.expectPercentage()),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  const firstColor = cssColorParse(input);
  let firstPercent: f32 | null;
  if (!(firstPercent_ instanceof ThrownParseErrorParserError)) {
    firstPercent = firstPercent_;
  } else {
    try {
      firstPercent = input.tryParse<f32>(i => i.expectPercentage());
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      firstPercent = null;
    }
  }
  input.expectComma();
  const secondPercent_ = caught(() => input.tryParse<f32>(i => i.expectPercentage()), ThrownParseErrorParserError);
  const secondColor = cssColorParse(input);
  let secondPercent: f32 | null;
  if (!(secondPercent_ instanceof ThrownParseErrorParserError)) {
    secondPercent = secondPercent_;
  } else {
    try {
      secondPercent = input.tryParse<f32>(i => i.expectPercentage());
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      secondPercent = null;
    }
  }
  // https://drafts.csswg.org/css-color-5/#color-mix-percent-norm
  // The grammar is <percentage [0,100]>; values outside that range are invalid.
  if (
    (firstPercent !== null && !(firstPercent >= Math.fround(0) && firstPercent <= Math.fround(1))) ||
    (secondPercent !== null && !(secondPercent >= Math.fround(0) && secondPercent <= Math.fround(1)))
  ) {
    throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
  }
  let p: f32;
  let p2: f32;
  if (firstPercent === null && secondPercent === null) {
    p = Math.fround(0.5);
    p2 = Math.fround(0.5);
  } else {
    const p22: f32 = secondPercent ?? Math.fround(+Math.fround(1) - +firstPercent!);
    const p12: f32 = firstPercent ?? Math.fround(+Math.fround(1) - +secondPercent!);
    p = p12;
    p2 = p22;
  }
  if (Math.fround(+p + +p2) === Math.fround(0)) {
    throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
  }
  const clip = parserOptsClipColors(input.flags);
  let r: CssColor | null;
  switch (method) {
    case ColorSpaceName.Srgb:
      r = cssColorInterpolate_SRGB(firstColor, p, secondColor, p2, hueMethod, clip);
      break;
    case ColorSpaceName.SrgbLinear:
      r = cssColorInterpolate_SRGBLinear(firstColor, p, secondColor, p2, hueMethod, clip);
      break;
    case ColorSpaceName.Hsl:
      r = cssColorInterpolate2<HSL, typeof HSL, typeof OfHSL>(firstColor, p, secondColor, p2, hueMethod, clip, HSL, OfHSL);
      break;
    case ColorSpaceName.Hwb:
      r = cssColorInterpolate2<HWB, typeof HWB, typeof OfHWB>(firstColor, p, secondColor, p2, hueMethod, clip, HWB, OfHWB);
      break;
    case ColorSpaceName.Lab:
      r = cssColorInterpolate<LAB, typeof LAB, typeof OfLAB>(firstColor, p, secondColor, p2, hueMethod, clip, LAB, OfLAB);
      break;
    case ColorSpaceName.Lch:
      r = cssColorInterpolate3<LCH, typeof LCH, typeof OfLCH>(firstColor, p, secondColor, p2, hueMethod, clip, LCH, OfLCH);
      break;
    case ColorSpaceName.Oklab:
      r = cssColorInterpolate<OKLAB, typeof OKLAB, typeof OfOKLAB>(firstColor, p, secondColor, p2, hueMethod, clip, OKLAB, OfOKLAB);
      break;
    case ColorSpaceName.Oklch:
      r = cssColorInterpolate3<OKLCH, typeof OKLCH, typeof OfOKLCH>(firstColor, p, secondColor, p2, hueMethod, clip, OKLCH, OfOKLCH);
      break;
    case ColorSpaceName.Xyz:
    case ColorSpaceName.XyzD65:
      r = cssColorInterpolate<XYZd65, typeof XYZd65, typeof OfXYZd65>(firstColor, p, secondColor, p2, hueMethod, clip, XYZd65, OfXYZd65);
      break;
    default:
      r = cssColorInterpolate<XYZd50, typeof XYZd50, typeof OfXYZd50>(firstColor, p, secondColor, p2, hueMethod, clip, XYZd50, OfXYZd50);
      break;
  }
  if (r !== null) return r;
  throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_value }));
}

function hueInterpolationMethodFromAsciiCaseInsensitive(ident: Bytes): HueInterpolationMethod | null {
  return keywords46GetAsciiCaseInsensitive(ident);
}

function hueInterpolationMethodParse(input: Pinned<Parser>): HueInterpolationMethod {
  return EnumPropertyParse<HueInterpolationMethod>(input, hueInterpolationMethodFromAsciiCaseInsensitive);
}

/** Constrains a hue to [0, 360) and bounds the rounding error: as an f32, 370.1 gives 10.100006. */
function constrainHue(hue: Ref<f32>): f32 {
  if (hue.value >= Math.fround(0) && hue.value < Math.fround(360)) return Math.fround(0);
  const error: f32 = Math.fround(
    numberMin(
      +Math.fround(
        +Math.fround(+Math.fround(numberMax(+Math.fround(numberAbs(+hue.value)), +Math.fround(360))) * +Math.fround(2)) *
          +floatOf32(0x34000000),
      ),
      +MAX_ERROR,
    ),
  );
  // `rem_euclid` rounds a hue just below 0 up to 360.
  hue.value = Math.fround(+Math.fround(numberRemEuclid(+hue.value, +Math.fround(360))) % +Math.fround(360));
  return error;
}

const MAX_ERROR: f32 = Math.fround(0.001);

function hueInterpolationMethodInterpolate(self: HueInterpolationMethod, a: Ref<f32>, b: Ref<f32>): void {
  // https://drafts.csswg.org/css-color/#hue-interpolation
  const error: f32 = Math.fround(numberMax(+constrainHue(a), +constrainHue(b)));
  let delta: f32 = Math.fround(+b.value - +a.value);
  // Each fixup changes direction at a multiple of 180, and 10.1 and 370.1 are one hue.
  const nearestHalfTurn: f32 = Math.fround(+Math.fround(numberRound(+Math.fround(+delta / +Math.fround(180)))) * +Math.fround(180));
  if (Math.fround(numberAbs(+Math.fround(+delta - +nearestHalfTurn))) < error) {
    delta = Math.fround(+nearestHalfTurn % +Math.fround(360));
    b.value = Math.fround(+a.value + +delta);
  }
  switch (self) {
    case HueInterpolationMethod.Shorter:
      // https://www.w3.org/TR/css-color-4/#hue-shorter
      if (delta > Math.fround(180)) {
        a.value = Math.fround(+a.value + +Math.fround(360));
        return;
      }
      if (delta < Math.fround(-180)) {
        b.value = Math.fround(+b.value + +Math.fround(360));
        return;
      }
      return;
    case HueInterpolationMethod.Longer:
      // https://www.w3.org/TR/css-color-4/#hue-longer
      if (Math.fround(0) < delta && delta < Math.fround(180)) {
        a.value = Math.fround(+a.value + +Math.fround(360));
        return;
      }
      if (Math.fround(-180) < delta && delta <= Math.fround(0)) {
        b.value = Math.fround(+b.value + +Math.fround(360));
        return;
      }
      return;
    case HueInterpolationMethod.Increasing:
      // https://www.w3.org/TR/css-color-4/#hue-increasing
      if (delta < Math.fround(0)) {
        b.value = Math.fround(+b.value + +Math.fround(360));
        return;
      }
      return;
    default:
      // https://www.w3.org/TR/css-color-4/#hue-decreasing
      if (delta > Math.fround(0)) {
        a.value = Math.fround(+a.value + +Math.fround(360));
        return;
      }
      return;
  }
}

/** The channels of a polar lab-form space (`LCH`, `OKLCH`), without alpha. */
class LchComponents implements Value {
  constructor(
    readonly l: f32,
    readonly c: f32,
    readonly h: f32,
  ) {}
}

/** The "powerless hue ε" of each space: https://drafts.csswg.org/css-color-4/#powerless */
const LCH_POWERLESS_HUE_EPSILON: f32 = Math.fround(0.0015);

const OKLCH_POWERLESS_HUE_EPSILON: f32 = Math.fround(0.000004);

const HSL_POWERLESS_HUE_EPSILON: f32 = Math.fround(0.00001);

const HWB_POWERLESS_HUE_EPSILON: f32 = Math.fround(0.00001);

function rectangularToPolar(l: f32, a: f32, b: f32, powerlessHueEpsilon: f32): LchComponents {
  // https://github.com/w3c/csswg-drafts/blob/50337328484f7fcdd9ab6fe9ded6011815b1707e/css-color-4/conversions.js#L362-L449
  const c = Math.fround(Math.sqrt(+Math.fround(+Math.fround(numberPowi(+a, 2)) + +Math.fround(numberPowi(+b, 2)))));
  if (c <= powerlessHueEpsilon) return new LchComponents(l, Math.fround(0), floatOf32(0x7fc00000));
  let h = Math.fround(+Math.fround(+Math.fround(Math.atan2(+b, +a)) * +Math.fround(180)) / +floatOf32(0x40490fdb));
  if (h < Math.fround(0)) h = Math.fround(+h + +Math.fround(360));
  h = Math.fround(numberRemEuclid(+h, +Math.fround(360)));
  return new LchComponents(l, c, h);
}

function shortColorName(v: u32): string | null {
  // These names are shorter than their hex codes
  switch (v) {
    case 128:
      return "navy";
    case 0x8000:
      return "green";
    case 0x8080:
      return "teal";
    case 0x4b0082:
      return "indigo";
    case 0x800000:
      return "maroon";
    case 0x800080:
      return "purple";
    case 0x808000:
      return "olive";
    case 0x808080:
      return "gray";
    case 0xa0522d:
      return "sienna";
    case 0xa52a2a:
      return "brown";
    case 0xc0c0c0:
      return "silver";
    case 0xcd853f:
      return "peru";
    case 0xd2b48c:
      return "tan";
    case 0xda70d6:
      return "orchid";
    case 0xdda0dd:
      return "plum";
    case 0xee82ee:
      return "violet";
    case 0xf0e68c:
      return "khaki";
    case 0xf0ffff:
      return "azure";
    case 0xf5deb3:
      return "wheat";
    case 0xf5f5dc:
      return "beige";
    case 0xfa8072:
      return "salmon";
    case 0xfaf0e6:
      return "linen";
    case 0xff0000:
      return "red";
    case 0xff6347:
      return "tomato";
    case 0xff7f50:
      return "coral";
    case 0xffa500:
      return "orange";
    case 0xffc0cb:
      return "pink";
    case 0xffd700:
      return "gold";
    case 0xffe4c4:
      return "bisque";
    case 0xfffafa:
      return "snow";
    case 0xfffff0:
      return "ivory";
    default:
      return null;
  }
}

function compactHex(v: u32): u32 {
  "use inline";
  return ((v & 0xff00000) >> 12) | ((v & 4080) >> 4);
}

function expandHex(v: u32): u32 {
  "use inline";
  return (((v & 61440) << 16) | ((v & 65280) << 12) | ((v & 4080) << 8) | ((v & 255) << 4) | (v & 15)) >>> 0;
}

function writeComponents(name: string, a: f32, b: f32, c: f32, alpha: f32, dest: Pinned<Printer>): true | ThrownPrintErr {
  const result = dest.writeStrString(name);
  if (result instanceof ThrownPrintErr) return result;
  const writeChar = dest.writeChar(ch("("));
  if (writeChar instanceof ThrownPrintErr) return writeChar;
  const x = +a;
  if (!rawEquals(x, x)) {
    const writeStrString = dest.writeStrString("none");
    if (writeStrString instanceof ThrownPrintErr) return writeStrString;
  } else {
    const css = percentageToCss(a, dest);
    if (css instanceof ThrownPrintErr) return css;
  }
  const destWriteChar = dest.writeChar(ch(" "));
  if (destWriteChar instanceof ThrownPrintErr) return destWriteChar;
  const component = writeComponent(b, dest);
  if (component instanceof ThrownPrintErr) return component;
  const writeChar2 = dest.writeChar(ch(" "));
  if (writeChar2 instanceof ThrownPrintErr) return writeChar2;
  const writeComponent2 = writeComponent(c, dest);
  if (writeComponent2 instanceof ThrownPrintErr) return writeComponent2;
  const x2 = +alpha;
  if (!rawEquals(x2, x2) || Math.fround(numberAbs(+Math.fround(+alpha - +Math.fround(1)))) > floatOf32(0x34000000)) {
    const delim = dest.delim(ch("/"), true);
    if (delim instanceof ThrownPrintErr) return delim;
    const component = writeComponent(alpha, dest);
    if (component instanceof ThrownPrintErr) return component;
  }
  return dest.writeChar(ch(")"));
}

function writeComponent(c: f32, dest: Pinned<Printer>): true | ThrownPrintErr {
  const x = +c;
  if (!rawEquals(x, x)) return dest.writeStrString("none");
  return cssNumberFnsToCss(c, dest);
}

function writePredefined(predefined: PredefinedColor, dest: Pinned<Printer>): true | ThrownPrintErr {
  const [a, b, c, alpha] = predefinedColorComponents(predefined);
  const name = predefinedColorCssName(predefined);
  const result = dest.writeStrString("color(");
  if (result instanceof ThrownPrintErr) return result;
  const writeStrString = dest.writeStrString(name);
  if (writeStrString instanceof ThrownPrintErr) return writeStrString;
  const writeChar = dest.writeChar(ch(" "));
  if (writeChar instanceof ThrownPrintErr) return writeChar;
  const component = writeComponent(a, dest);
  if (component instanceof ThrownPrintErr) return component;
  const destWriteChar = dest.writeChar(ch(" "));
  if (destWriteChar instanceof ThrownPrintErr) return destWriteChar;
  const writeComponent2 = writeComponent(b, dest);
  if (writeComponent2 instanceof ThrownPrintErr) return writeComponent2;
  const writeChar2 = dest.writeChar(ch(" "));
  if (writeChar2 instanceof ThrownPrintErr) return writeChar2;
  const writeComponent3 = writeComponent(c, dest);
  if (writeComponent3 instanceof ThrownPrintErr) return writeComponent3;
  const x = +alpha;
  if (!rawEquals(x, x) || Math.fround(numberAbs(+Math.fround(+alpha - +Math.fround(1)))) > floatOf32(0x34000000)) {
    const delim = dest.delim(ch("/"), true);
    if (delim instanceof ThrownPrintErr) return delim;
    const component = writeComponent(alpha, dest);
    if (component instanceof ThrownPrintErr) return component;
  }
  return dest.writeChar(ch(")"));
}

function gamSrgbComponent(c: f32): f32 {
  // https://github.com/w3c/csswg-drafts/blob/fba005e2ce9bcac55b49e4aa19b87208b3a0631e/css-color-4/conversions.js#L31
  // convert a linear-light sRGB channel in the range 0.0-1.0
  // to gamma corrected form
  // https://en.wikipedia.org/wiki/SRGB
  // Extended transfer function:
  // For negative values, linear portion extends on reflection
  // of axis, then uses reflected pow below that
  const abs = Math.fround(numberAbs(+c));
  if (abs > Math.fround(0.0031308)) {
    const sign = c < Math.fround(0) ? Math.fround(-1) : Math.fround(1);
    const fround = Math.fround(numberPowf(+abs, +Math.fround(+Math.fround(1) / +Math.fround(2.4))));
    const z = Math.fround(+Math.fround(+Math.fround(1.055) * +fround) - +Math.fround(0.055));
    return Math.fround(+sign * +z);
  }
  return Math.fround(+Math.fround(12.92) * +c);
}

function linSrgbComponent(c: f32): f32 {
  // https://github.com/w3c/csswg-drafts/blob/fba005e2ce9bcac55b49e4aa19b87208b3a0631e/css-color-4/conversions.js#L11
  // convert an sRGB channel where in-gamut values are in the range [0 - 1]
  // to linear light (un-companded) form.
  // https://en.wikipedia.org/wiki/SRGB
  // Extended transfer function:
  // for negative values, linear portion is extended on reflection of axis,
  // then reflected power function is used.
  const abs = Math.fround(numberAbs(+c));
  if (abs < Math.fround(0.04045)) return Math.fround(+c / +Math.fround(12.92));
  const sign = c < Math.fround(0) ? Math.fround(-1) : Math.fround(1);
  return Math.fround(
    +sign * +Math.fround(numberPowf(+Math.fround(+Math.fround(+abs + +Math.fround(0.055)) / +Math.fround(1.055)), +Math.fround(2.4))),
  );
}

/** PERF: SIMD? */
function multiplyMatrix(m: Lasting<f32[]>, x: f32, y: f32, z: f32): [f32, f32, f32] {
  const a = Math.fround(+Math.fround(+Math.fround(+m[0] * +x) + +Math.fround(+m[1] * +y)) + +Math.fround(+m[2] * +z));
  const b = Math.fround(+Math.fround(+Math.fround(+m[3] * +x) + +Math.fround(+m[4] * +y)) + +Math.fround(+m[5] * +z));
  const c = Math.fround(+Math.fround(+Math.fround(+m[6] * +x) + +Math.fround(+m[7] * +y)) + +Math.fround(+m[8] * +z));
  return [a, b, c];
}

/** The channels of a rectangular lab-form space (`LAB`, `OKLAB`), without alpha. */
class LabComponents implements Value {
  constructor(
    readonly l: f32,
    readonly a: f32,
    readonly b: f32,
  ) {}
}

function polarToRectangular(l: f32, c: f32, h: f32): LabComponents {
  // https://github.com/w3c/csswg-drafts/blob/fba005e2ce9bcac55b49e4aa19b87208b3a0631e/css-color-4/conversions.js#L385
  const a = Math.fround(+c * +Math.fround(Math.cos(+Math.fround(+Math.fround(+h * +floatOf32(0x40490fdb)) / +Math.fround(180)))));
  const b = Math.fround(+c * +Math.fround(Math.sin(+Math.fround(+Math.fround(+h * +floatOf32(0x40490fdb)) / +Math.fround(180)))));
  return new LabComponents(l, a, b);
}

const D50: [f32, f32, f32] = [
  Math.fround(+Math.fround(0.3457) / +Math.fround(0.3585)),
  Math.fround(1),
  Math.fround(+Math.fround(+Math.fround(+Math.fround(1) - +Math.fround(0.3457)) - +Math.fround(0.3585)) / +Math.fround(0.3585)),
];

const COLOR_FROM_K: f32 = Math.fround(24389 / 27);

const COLOR_FROM_E: f32 = Math.fround(216 / 24389);

const ACHROMATIC_NOISE_FLOOR: f32 = Math.fround(0.000001);

const COLOR_FROM_MATRIX: Lasting<f32[]> = [
  Math.fround(0.41239079926595934),
  Math.fround(0.357584339383878),
  Math.fround(0.1804807884018343),
  Math.fround(0.21263900587151027),
  Math.fround(0.715168678767756),
  Math.fround(0.07219231536073371),
  Math.fround(0.01933081871559182),
  Math.fround(0.11919477979462598),
  Math.fround(0.9505321522496607),
];

const CSS_VALUES_COLOR_FROM_MATRIX: Lasting<f32[]> = [
  Math.fround(0.4865709486482162),
  Math.fround(0.26566769316909306),
  Math.fround(0.1982172852343625),
  Math.fround(0.2289745640697488),
  Math.fround(0.6917385218365064),
  Math.fround(0.079286914093745),
  Math.fround(0),
  Math.fround(0.04511338185890264),
  Math.fround(1.043944368900976),
];

function linA98rgbComponent(c: f32): f32 {
  const sign = c < Math.fround(0) ? Math.fround(-1) : Math.fround(1);
  return Math.fround(+sign * +Math.fround(numberPowf(+Math.fround(numberAbs(+c)), +Math.fround(+Math.fround(563) / +Math.fround(256)))));
}

const CSS_VALUES_COLOR_FROM_MATRIX_2: Lasting<f32[]> = [
  Math.fround(0.5766690429101305),
  Math.fround(0.1855582379065463),
  Math.fround(0.1882286462349947),
  Math.fround(0.29734497525053605),
  Math.fround(0.6273635662554661),
  Math.fround(0.07529145849399788),
  Math.fround(0.02703136138641234),
  Math.fround(0.07068885253582723),
  Math.fround(0.9913375368376388),
];

function linProPhotoComponent(c: f32): f32 {
  const abs = Math.fround(numberAbs(+c));
  if (abs <= ET2) return Math.fround(+c / +Math.fround(16));
  const sign = c < Math.fround(0) ? Math.fround(-1) : Math.fround(1);
  return Math.fround(+sign * +Math.fround(numberPowf(+abs, +Math.fround(1.8))));
}

const ET2: f32 = Math.fround(+Math.fround(16) / +Math.fround(512));

const CSS_VALUES_COLOR_FROM_MATRIX_3: Lasting<f32[]> = [
  Math.fround(0.7977604896723027),
  Math.fround(0.13518583717574031),
  Math.fround(0.0313493495815248),
  Math.fround(0.2880711282292934),
  Math.fround(0.7118432178101014),
  Math.fround(0.00008565396060525902),
  Math.fround(0),
  Math.fround(0),
  Math.fround(0.8251046025104601),
];

function linRec2020Component(c: f32): f32 {
  const abs = Math.fround(numberAbs(+c));
  if (abs < Math.fround(+LIN_REC2020_COMPONENT_B * +Math.fround(4.5))) return Math.fround(+c / +Math.fround(4.5));
  const sign = c < Math.fround(0) ? Math.fround(-1) : Math.fround(1);
  return Math.fround(
    +sign *
      +Math.fround(
        numberPowf(
          +Math.fround(+Math.fround(+Math.fround(+abs + +LIN_REC2020_COMPONENT_A) - +Math.fround(1)) / +LIN_REC2020_COMPONENT_A),
          +Math.fround(+Math.fround(1) / +Math.fround(0.45)),
        ),
      ),
  );
}

const LIN_REC2020_COMPONENT_A: f32 = Math.fround(1.09929682680944);

const LIN_REC2020_COMPONENT_B: f32 = Math.fround(0.018053968510807);

const CSS_VALUES_COLOR_FROM_MATRIX_4: Lasting<f32[]> = [
  Math.fround(0.6369580483012914),
  Math.fround(0.14461690358620832),
  Math.fround(0.1688809751641721),
  Math.fround(0.2627002120112671),
  Math.fround(0.6779980715188708),
  Math.fround(0.05930171646986196),
  Math.fround(0),
  Math.fround(0.028072693049087428),
  Math.fround(1.060985057710791),
];

const CSS_VALUES_COLOR_FROM_E: f32 = Math.fround(+Math.fround(216) / +Math.fround(24389));

const CSS_VALUES_COLOR_FROM_K: f32 = Math.fround(+Math.fround(24389) / +Math.fround(27));

const CSS_VALUES_COLOR_FROM_MATRIX_5: Lasting<f32[]> = [
  Math.fround(0.9554734527042182),
  Math.fround(-0.023098536874261423),
  Math.fround(0.0632593086610217),
  Math.fround(-0.028369706963208136),
  Math.fround(1.0099954580058226),
  Math.fround(0.021041398966943008),
  Math.fround(0.012314001688319899),
  Math.fround(-0.020507696433477912),
  Math.fround(1.3303659366080753),
];

const CSS_VALUES_COLOR_FROM_MATRIX_6: Lasting<f32[]> = [
  Math.fround(1.3457989731028281),
  Math.fround(-0.25558010007997534),
  Math.fround(-0.05110628506753401),
  Math.fround(-0.5446224939028347),
  Math.fround(1.5082327413132781),
  Math.fround(0.02053603239147973),
  Math.fround(0),
  Math.fround(0),
  Math.fround(1.2119675456389454),
];

function gamProPhotoComponent(c: f32): f32 {
  // https://github.com/w3c/csswg-drafts/blob/fba005e2ce9bcac55b49e4aa19b87208b3a0631e/css-color-4/conversions.js#L137
  // convert linear-light prophoto-rgb  in the range 0.0-1.0
  // to gamma corrected form
  // Transfer curve is gamma 1.8 with a small linear portion
  // For negative values, the linear portion is extended on
  // reflection of axis, with pow applied beyond it (csswg conversions.js).
  const abs = Math.fround(numberAbs(+c));
  if (abs >= ET) {
    const sign = c < Math.fround(0) ? Math.fround(-1) : Math.fround(1);
    return Math.fround(+sign * +Math.fround(numberPowf(+abs, +Math.fround(+Math.fround(1) / +Math.fround(1.8)))));
  }
  return Math.fround(+Math.fround(16) * +c);
}

const ET: f32 = Math.fround(+Math.fround(1) / +Math.fround(512));

const CSS_VALUES_COLOR_FROM_MATRIX_7: Lasting<f32[]> = [
  Math.fround(1.0479298208405488),
  Math.fround(0.022946793341019088),
  Math.fround(-0.05019222954313557),
  Math.fround(0.029627815688159344),
  Math.fround(0.990434484573249),
  Math.fround(-0.01707382502938514),
  Math.fround(-0.009243058152591178),
  Math.fround(0.015055144896577895),
  Math.fround(0.7518742899580008),
];

const CSS_VALUES_COLOR_FROM_MATRIX_8: Lasting<f32[]> = [
  Math.fround(3.2409699419045226),
  Math.fround(-1.537383177570094),
  Math.fround(-0.4986107602930034),
  Math.fround(-0.9692436362808796),
  Math.fround(1.8759675015077202),
  Math.fround(0.04155505740717559),
  Math.fround(0.05563007969699366),
  Math.fround(-0.20397695888897652),
  Math.fround(1.0569715142428786),
];

const CSS_VALUES_COLOR_FROM_MATRIX_9: Lasting<f32[]> = [
  Math.fround(2.0415879038107465),
  Math.fround(-0.5650069742788596),
  Math.fround(-0.34473135077832956),
  Math.fround(-0.9692436362808795),
  Math.fround(1.8759675015077202),
  Math.fround(0.04155505740717557),
  Math.fround(0.013444280632031142),
  Math.fround(-0.11836239223101838),
  Math.fround(1.0151749943912054),
];

function gamA98Component(c: f32): f32 {
  // https://github.com/w3c/csswg-drafts/blob/fba005e2ce9bcac55b49e4aa19b87208b3a0631e/css-color-4/conversions.js#L193
  // convert linear-light a98-rgb  in the range 0.0-1.0
  // to gamma corrected form
  // negative values are also now accepted
  const sign = c < Math.fround(0) ? Math.fround(-1) : Math.fround(1);
  return Math.fround(+sign * +Math.fround(numberPowf(+Math.fround(numberAbs(+c)), +Math.fround(+Math.fround(256) / +Math.fround(563)))));
}

const CSS_VALUES_COLOR_FROM_MATRIX_10: Lasting<f32[]> = [
  Math.fround(1.7166511879712674),
  Math.fround(-0.35567078377639233),
  Math.fround(-0.25336628137365974),
  Math.fround(-0.6666843518324892),
  Math.fround(1.6164812366349395),
  Math.fround(0.01576854581391113),
  Math.fround(0.017639857445310783),
  Math.fround(-0.042770613257808524),
  Math.fround(0.9421031212354738),
];

function gamRec2020Component(c: f32): f32 {
  // convert linear-light rec2020 RGB  in the range 0.0-1.0
  // to gamma corrected form
  // ITU-R BT.2020-2 p.4
  const abs = Math.fround(numberAbs(+c));
  if (abs > GAM_REC2020_COMPONENT_B) {
    const sign = c < Math.fround(0) ? Math.fround(-1) : Math.fround(1);
    return Math.fround(
      +sign *
        +Math.fround(
          +Math.fround(+GAM_REC2020_COMPONENT_A * +Math.fround(numberPowf(+abs, +Math.fround(0.45)))) -
            +Math.fround(+GAM_REC2020_COMPONENT_A - +Math.fround(1)),
        ),
    );
  }
  return Math.fround(+Math.fround(4.5) * +c);
}

const GAM_REC2020_COMPONENT_A: f32 = Math.fround(1.09929682680944);

const GAM_REC2020_COMPONENT_B: f32 = Math.fround(0.018053968510807);

const XYZ_TO_LMS: Lasting<f32[]> = [
  Math.fround(0.8190224432164319),
  Math.fround(0.3619062562801221),
  Math.fround(-0.12887378261216414),
  Math.fround(0.0329836671980271),
  Math.fround(0.9292868468965546),
  Math.fround(0.03614466816999844),
  Math.fround(0.048177199566046255),
  Math.fround(0.26423952494422764),
  Math.fround(0.6335478258136937),
];

const LMS_TO_OKLAB: Lasting<f32[]> = [
  Math.fround(0.2104542553),
  Math.fround(0.793617785),
  Math.fround(-0.0040720468),
  Math.fround(1.9779984951),
  Math.fround(-2.428592205),
  Math.fround(0.4505937099),
  Math.fround(0.0259040371),
  Math.fround(0.7827717662),
  Math.fround(-0.808675766),
];

const CSS_VALUES_COLOR_FROM_MATRIX_11: Lasting<f32[]> = [
  Math.fround(2.493496911941425),
  Math.fround(-0.9313836179191239),
  Math.fround(-0.40271078445071684),
  Math.fround(-0.8294889695615747),
  Math.fround(1.7626640603183463),
  Math.fround(0.023624685841943577),
  Math.fround(0.03584583024378447),
  Math.fround(-0.07617238926804182),
  Math.fround(0.9568845240076872),
];

const LMS_TO_XYZ: Lasting<f32[]> = [
  Math.fround(1.2268798733741557),
  Math.fround(-0.5578149965554813),
  Math.fround(0.28139105017721583),
  Math.fround(-0.04057576262431372),
  Math.fround(1.1122868293970594),
  Math.fround(-0.07171106666151701),
  Math.fround(-0.07637294974672142),
  Math.fround(-0.4214933239627914),
  Math.fround(1.5869240244272418),
];

const OKLAB_TO_LMS: Lasting<f32[]> = [
  Math.fround(0.9999999984505198),
  Math.fround(0.39633779217376786),
  Math.fround(0.2158037580607588),
  Math.fround(1.0000000088817609),
  Math.fround(-0.10556134232365635),
  Math.fround(-0.06385417477170591),
  Math.fround(1.0000000546724108),
  Math.fround(-0.08948418209496575),
  Math.fround(-1.2914855378640917),
];

export class OfLAB {
  static tryFromCssColor(color: CssColor): LAB | null {
    "use inline";
    return tryFromCssColor<LAB, typeof OfLAB>(color, OfLAB);
  }

  static componentsMut(self: Gc<Ref<LAB>>): [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>] {
    "use inline";
    return labComponentsMut(self);
  }

  static premultiply(lab: Ref<LAB>): void {
    "use inline";
    return labPremultiply(lab);
  }

  static fromRgba(rgba: RGBA): LAB {
    "use inline";
    return fromRgba<LAB, typeof LAB>(rgba, LAB);
  }

  static fromLabColor(c: LABColor): LAB {
    "use inline";
    return fromLabColor_LAB(c);
  }

  static fromPredefinedColor(c: PredefinedColor): LAB {
    "use inline";
    return fromPredefinedColor<LAB, typeof LAB>(c, LAB);
  }

  static fromFloatColor(c: FloatColor): LAB {
    "use inline";
    return fromFloatColor<LAB, typeof LAB>(c, LAB);
  }

  static resolveMissing(self: LAB): LAB {
    "use inline";
    return resolveMissing<LAB>(self, labComponentsMut);
  }

  static fillMissingComponents(self: Gc<Ref<LAB>>, other: LAB): void {
    "use inline";
    return fillMissingComponents<LAB>(self, other, labComponentsMut);
  }
}

class OfLCH {
  static tryFromCssColor(color: CssColor): LCH | null {
    "use inline";
    return tryFromCssColor<LCH, typeof OfLCH>(color, OfLCH);
  }

  static componentsMut(self: Gc<Ref<LCH>>): [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>] {
    "use inline";
    return lchComponentsMut(self);
  }

  static adjustHue(lch: Ref<LCH>, other: Ref<LCH>, method: HueInterpolationMethod): void {
    "use inline";
    return lchAdjustHue(lch, other, method);
  }

  static premultiply(lch: Ref<LCH>): void {
    "use inline";
    return lchPremultiply(lch);
  }

  static fromRgba(rgba: RGBA): LCH {
    "use inline";
    return fromRgba<LCH, typeof LCH>(rgba, LCH);
  }

  static fromLabColor(c: LABColor): LCH {
    "use inline";
    return fromLabColor_LCH(c);
  }

  static fromPredefinedColor(c: PredefinedColor): LCH {
    "use inline";
    return fromPredefinedColor<LCH, typeof LCH>(c, LCH);
  }

  static fromFloatColor(c: FloatColor): LCH {
    "use inline";
    return fromFloatColor_LCH(c);
  }

  static resolveMissing(self: LCH): LCH {
    "use inline";
    return resolveMissing<LCH>(self, lchComponentsMut);
  }

  static fillMissingComponents(self: Gc<Ref<LCH>>, other: LCH): void {
    "use inline";
    return fillMissingComponents<LCH>(self, other, lchComponentsMut);
  }
}

class OfOKLAB {
  static tryFromCssColor(color: CssColor): OKLAB | null {
    "use inline";
    return tryFromCssColor<OKLAB, typeof OfOKLAB>(color, OfOKLAB);
  }

  static componentsMut(self: Gc<Ref<OKLAB>>): [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>] {
    "use inline";
    return oklabComponentsMut(self);
  }

  static premultiply(oklab: Ref<OKLAB>): void {
    "use inline";
    return oklabPremultiply(oklab);
  }

  static fromRgba(rgba: RGBA): OKLAB {
    "use inline";
    return fromRgba<OKLAB, typeof OKLAB>(rgba, OKLAB);
  }

  static fromLabColor(c: LABColor): OKLAB {
    "use inline";
    return fromLabColor_OKLAB(c);
  }

  static fromPredefinedColor(c: PredefinedColor): OKLAB {
    "use inline";
    return fromPredefinedColor<OKLAB, typeof OKLAB>(c, OKLAB);
  }

  static fromFloatColor(c: FloatColor): OKLAB {
    "use inline";
    return fromFloatColor<OKLAB, typeof OKLAB>(c, OKLAB);
  }

  static resolveMissing(self: OKLAB): OKLAB {
    "use inline";
    return resolveMissing<OKLAB>(self, oklabComponentsMut);
  }

  static fillMissingComponents(self: Gc<Ref<OKLAB>>, other: OKLAB): void {
    "use inline";
    return fillMissingComponents<OKLAB>(self, other, oklabComponentsMut);
  }
}

class OfOKLCH {
  static tryFromCssColor(color: CssColor): OKLCH | null {
    "use inline";
    return tryFromCssColor<OKLCH, typeof OfOKLCH>(color, OfOKLCH);
  }

  static componentsMut(self: Gc<Ref<OKLCH>>): [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>] {
    "use inline";
    return oklchComponentsMut(self);
  }

  static adjustHue(oklch: Ref<OKLCH>, other: Ref<OKLCH>, method: HueInterpolationMethod): void {
    "use inline";
    return oklchAdjustHue(oklch, other, method);
  }

  static premultiply(oklch: Ref<OKLCH>): void {
    "use inline";
    return oklchPremultiply(oklch);
  }

  static fromRgba(rgba: RGBA): OKLCH {
    "use inline";
    return fromRgba<OKLCH, typeof OKLCH>(rgba, OKLCH);
  }

  static fromLabColor(c: LABColor): OKLCH {
    "use inline";
    return fromLabColor_OKLCH(c);
  }

  static fromPredefinedColor(c: PredefinedColor): OKLCH {
    "use inline";
    return fromPredefinedColor<OKLCH, typeof OKLCH>(c, OKLCH);
  }

  static fromFloatColor(c: FloatColor): OKLCH {
    "use inline";
    return fromFloatColor<OKLCH, typeof OKLCH>(c, OKLCH);
  }

  static resolveMissing(self: OKLCH): OKLCH {
    "use inline";
    return resolveMissing<OKLCH>(self, oklchComponentsMut);
  }

  static fillMissingComponents(self: Gc<Ref<OKLCH>>, other: OKLCH): void {
    "use inline";
    return fillMissingComponents<OKLCH>(self, other, oklchComponentsMut);
  }
}

class OfXYZd50 {
  static tryFromCssColor(color: CssColor): XYZd50 | null {
    "use inline";
    return tryFromCssColor<XYZd50, typeof OfXYZd50>(color, OfXYZd50);
  }

  static componentsMut(self: Gc<Ref<XYZd50>>): [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>] {
    "use inline";
    return xyZd50ComponentsMut(self);
  }

  static premultiply(xyZd50: Ref<XYZd50>): void {
    "use inline";
    return xyZd50Premultiply(xyZd50);
  }

  static fromRgba(rgba: RGBA): XYZd50 {
    "use inline";
    return fromRgba<XYZd50, typeof XYZd50>(rgba, XYZd50);
  }

  static fromLabColor(c: LABColor): XYZd50 {
    "use inline";
    return fromLabColor<XYZd50, typeof XYZd50>(c, XYZd50);
  }

  static fromPredefinedColor(c: PredefinedColor): XYZd50 {
    "use inline";
    return fromPredefinedColor_XYZd50(c);
  }

  static fromFloatColor(c: FloatColor): XYZd50 {
    "use inline";
    return fromFloatColor<XYZd50, typeof XYZd50>(c, XYZd50);
  }

  static fillMissingComponents(self: Gc<Ref<XYZd50>>, other: XYZd50): void {
    "use inline";
    return fillMissingComponents<XYZd50>(self, other, xyZd50ComponentsMut);
  }
}

class OfXYZd65 {
  static tryFromCssColor(color: CssColor): XYZd65 | null {
    "use inline";
    return tryFromCssColor<XYZd65, typeof OfXYZd65>(color, OfXYZd65);
  }

  static componentsMut(self: Gc<Ref<XYZd65>>): [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>] {
    "use inline";
    return xyZd65ComponentsMut(self);
  }

  static premultiply(xyZd65: Ref<XYZd65>): void {
    "use inline";
    return xyZd65Premultiply(xyZd65);
  }

  static fromRgba(rgba: RGBA): XYZd65 {
    "use inline";
    return fromRgba<XYZd65, typeof XYZd65>(rgba, XYZd65);
  }

  static fromLabColor(c: LABColor): XYZd65 {
    "use inline";
    return fromLabColor<XYZd65, typeof XYZd65>(c, XYZd65);
  }

  static fromPredefinedColor(c: PredefinedColor): XYZd65 {
    "use inline";
    return fromPredefinedColor_XYZd65(c);
  }

  static fromFloatColor(c: FloatColor): XYZd65 {
    "use inline";
    return fromFloatColor<XYZd65, typeof XYZd65>(c, XYZd65);
  }

  static fillMissingComponents(self: Gc<Ref<XYZd65>>, other: XYZd65): void {
    "use inline";
    return fillMissingComponents<XYZd65>(self, other, xyZd65ComponentsMut);
  }
}

export class OfHSL {
  static tryFromCssColor(color: CssColor): HSL | null {
    "use inline";
    return tryFromCssColor<HSL, typeof OfHSL>(color, OfHSL);
  }

  static componentsMut(self: Gc<Ref<HSL>>): [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>] {
    "use inline";
    return hslComponentsMut(self);
  }

  static adjustHue(hsl: Ref<HSL>, other: Ref<HSL>, method: HueInterpolationMethod): void {
    "use inline";
    return hslAdjustHue(hsl, other, method);
  }

  static premultiply(hsl: Ref<HSL>): void {
    "use inline";
    return hslPremultiply(hsl);
  }

  static fromRgba(rgba: RGBA): HSL {
    "use inline";
    return fromRgba<HSL, typeof HSL>(rgba, HSL);
  }

  static fromLabColor(c: LABColor): HSL {
    "use inline";
    return fromLabColor<HSL, typeof HSL>(c, HSL);
  }

  static fromPredefinedColor(c: PredefinedColor): HSL {
    "use inline";
    return fromPredefinedColor<HSL, typeof HSL>(c, HSL);
  }

  static fromFloatColor(c: FloatColor): HSL {
    "use inline";
    return fromFloatColor_HSL(c);
  }

  static resolveMissing(self: HSL): HSL {
    "use inline";
    return resolveMissing<HSL>(self, hslComponentsMut);
  }

  static fillMissingComponents(self: Gc<Ref<HSL>>, other: HSL): void {
    "use inline";
    return fillMissingComponents<HSL>(self, other, hslComponentsMut);
  }
}

class OfHWB {
  static tryFromCssColor(color: CssColor): HWB | null {
    "use inline";
    return tryFromCssColor<HWB, typeof OfHWB>(color, OfHWB);
  }

  static componentsMut(self: Gc<Ref<HWB>>): [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>] {
    "use inline";
    return hwbComponentsMut(self);
  }

  static adjustHue(hwb: Ref<HWB>, other: Ref<HWB>, method: HueInterpolationMethod): void {
    "use inline";
    return hwbAdjustHue(hwb, other, method);
  }

  static premultiply(hwb: Ref<HWB>): void {
    "use inline";
    return hwbPremultiply(hwb);
  }

  static fromRgba(rgba: RGBA): HWB {
    "use inline";
    return fromRgba<HWB, typeof HWB>(rgba, HWB);
  }

  static fromLabColor(c: LABColor): HWB {
    "use inline";
    return fromLabColor<HWB, typeof HWB>(c, HWB);
  }

  static fromPredefinedColor(c: PredefinedColor): HWB {
    "use inline";
    return fromPredefinedColor<HWB, typeof HWB>(c, HWB);
  }

  static fromFloatColor(c: FloatColor): HWB {
    "use inline";
    return fromFloatColor_HWB(c);
  }

  static resolveMissing(self: HWB): HWB {
    "use inline";
    return resolveMissing<HWB>(self, hwbComponentsMut);
  }

  static fillMissingComponents(self: Gc<Ref<HWB>>, other: HWB): void {
    "use inline";
    return fillMissingComponents<HWB>(self, other, hwbComponentsMut);
  }
}

class OfA98 {
  static fromRgba(rgba: RGBA): A98 {
    "use inline";
    return fromRgba<A98, typeof A98>(rgba, A98);
  }

  static fromLabColor(c: LABColor): A98 {
    "use inline";
    return fromLabColor<A98, typeof A98>(c, A98);
  }

  static fromPredefinedColor(c: PredefinedColor): A98 {
    "use inline";
    return fromPredefinedColor_A98(c);
  }

  static fromFloatColor(c: FloatColor): A98 {
    "use inline";
    return fromFloatColor<A98, typeof A98>(c, A98);
  }
}

class OfP3 {
  static fromRgba(rgba: RGBA): P3 {
    "use inline";
    return fromRgba<P3, typeof P3>(rgba, P3);
  }

  static fromLabColor(c: LABColor): P3 {
    "use inline";
    return fromLabColor<P3, typeof P3>(c, P3);
  }

  static fromPredefinedColor(c: PredefinedColor): P3 {
    "use inline";
    return fromPredefinedColor_P3(c);
  }

  static fromFloatColor(c: FloatColor): P3 {
    "use inline";
    return fromFloatColor<P3, typeof P3>(c, P3);
  }
}

class OfProPhoto {
  static fromRgba(rgba: RGBA): ProPhoto {
    "use inline";
    return fromRgba<ProPhoto, typeof ProPhoto>(rgba, ProPhoto);
  }

  static fromLabColor(c: LABColor): ProPhoto {
    "use inline";
    return fromLabColor<ProPhoto, typeof ProPhoto>(c, ProPhoto);
  }

  static fromPredefinedColor(c: PredefinedColor): ProPhoto {
    "use inline";
    return fromPredefinedColor_ProPhoto(c);
  }

  static fromFloatColor(c: FloatColor): ProPhoto {
    "use inline";
    return fromFloatColor<ProPhoto, typeof ProPhoto>(c, ProPhoto);
  }
}

class OfRec2020 {
  static fromRgba(rgba: RGBA): Rec2020 {
    "use inline";
    return fromRgba<Rec2020, typeof Rec2020>(rgba, Rec2020);
  }

  static fromLabColor(c: LABColor): Rec2020 {
    "use inline";
    return fromLabColor<Rec2020, typeof Rec2020>(c, Rec2020);
  }

  static fromPredefinedColor(c: PredefinedColor): Rec2020 {
    "use inline";
    return fromPredefinedColor_Rec2020(c);
  }

  static fromFloatColor(c: FloatColor): Rec2020 {
    "use inline";
    return fromFloatColor<Rec2020, typeof Rec2020>(c, Rec2020);
  }
}

export class OfSRGB {
  static fromRgba(rgba: RGBA): SRGB {
    "use inline";
    return fromRgba_SRGB(rgba);
  }

  static fromLabColor(c: LABColor): SRGB {
    "use inline";
    return fromLabColor<SRGB, typeof SRGB>(c, SRGB);
  }

  static fromPredefinedColor(c: PredefinedColor): SRGB {
    "use inline";
    return fromPredefinedColor_SRGB(c);
  }

  static fromFloatColor(c: FloatColor): SRGB {
    "use inline";
    return fromFloatColor_SRGB(c);
  }
}

class OfSRGBLinear {
  static tryFromCssColor(color: CssColor): SRGBLinear | null {
    "use inline";
    return tryFromCssColor<SRGBLinear, typeof OfSRGBLinear>(color, OfSRGBLinear);
  }

  static componentsMut(self: Gc<Ref<SRGBLinear>>): [Aim<f32>, Aim<f32>, Aim<f32>, Aim<f32>] {
    "use inline";
    return srgbLinearComponentsMut(self);
  }

  static fromRgba(rgba: RGBA): SRGBLinear {
    "use inline";
    return fromRgba<SRGBLinear, typeof SRGBLinear>(rgba, SRGBLinear);
  }

  static fromLabColor(c: LABColor): SRGBLinear {
    "use inline";
    return fromLabColor<SRGBLinear, typeof SRGBLinear>(c, SRGBLinear);
  }

  static fromPredefinedColor(c: PredefinedColor): SRGBLinear {
    "use inline";
    return fromPredefinedColor_SRGBLinear(c);
  }

  static fromFloatColor(c: FloatColor): SRGBLinear {
    "use inline";
    return fromFloatColor<SRGBLinear, typeof SRGBLinear>(c, SRGBLinear);
  }
}
