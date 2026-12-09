"use on demand";
"use among threads";
import { type Bytes, isTextInAnyCase } from "../../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import {
  smallListAppend,
  smallListAppendAssumeCapacity,
  smallListDefault2,
  smallListInitCapacity2,
  smallListLen,
  smallListSlice,
} from "../../collections/index.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { Feature } from "../compat.ts";
import type { PropertyHandlerContext } from "../context.ts";
import { CssTokenKind, EnumPropertyParse, EnumPropertyToCss, type Parser, type ParserOptions } from "../css-parser.ts";
import { ParserErrorTag, ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import {
  borderSideWidthIsCompatible as genericsBorderSideWidthIsCompatible,
  cssColorIsCompatible,
  genericsToCss_LineStyle2,
  lineStyleDeepClone,
  lineStyleEql,
  lineStyleIsCompatible as genericsLineStyleIsCompatible,
  optionEql_BorderSideWidth2,
  optionEql_CssColor2,
  optionEql_LineStyle2,
  outlineStyleEql,
} from "../generics.ts";
import {
  Rect,
  Rect2,
  Size2D,
  Size2DCssColor,
  rectValParse_BorderSideWidth2,
  rectValParse_CssColor2,
  rectValParse_LineStyle2,
} from "../index.ts";
import { PropertyCategory } from "../logical.ts";
import type { Printer } from "../printer.ts";
import { BorderImageHandler } from "./border-image.ts";
import { BorderRadiusHandler } from "./border-radius.ts";
import type { UnparsedProperty } from "./custom.ts";
import { OfOutlineStyle, type OutlineStyle, outlineStyleDefault, outlineStyleParse } from "./outline.ts";
import {
  PropertyIdKind,
  PropertyIdTag,
  type PropertyTableProperty,
  PropertyTablePropertyKind,
  propertyIdTag,
  propertyPropertyId,
} from "./property-table.ts";
import type { Browsers, Targets } from "../targets.ts";
import {
  COLOR_FALLBACK_KIND_LAB,
  COLOR_FALLBACK_KIND_P3,
  COLOR_FALLBACK_KIND_RGB,
  type ColorFallbackKind,
  type CssColor,
  CssColorKind,
  cloneCssColor,
  cssColorClone,
  cssColorDeepClone,
  cssColorEq,
  cssColorEql,
  cssColorGetFallback,
  cssColorGetFallbacks,
  cssColorGetNecessaryFallbacks,
  cssColorParse,
  cssColorToCss,
  cssColorToCssToCss,
  equalsCssColor,
} from "../values/color.ts";
import { type Length, cloneLength, equalsLength, lengthIsCompatible, lengthParse, lengthToCss } from "../values/length.ts";

/** A [`<line-style>`](https://drafts.csswg.org/css-backgrounds/#typedef-line-style) value, used in the `border-style` property. */
export const enum LineStyle {
  /** No border. */
  None,
  /** Similar to `none` but with different rules for tables. */
  Hidden,
  /** Looks as if the content on the inside of the border is sunken into the canvas. */
  Inset,
  /** Looks as if it were carved in the canvas. */
  Groove,
  /** Looks as if the content on the inside of the border is coming out of the canvas. */
  Outset,
  /** Looks as if it were coming out of the canvas. */
  Ridge,
  /** A series of round dots. */
  Dotted,
  /** A series of square-ended dashes. */
  Dashed,
  /** A single line segment. */
  Solid,
  /** Two parallel solid lines with some space between them. */
  Double,
}

function borderSideWidthClone(self: BorderSideWidth): BorderSideWidth {
  return cloneBorderSideWidth(self);
}

function borderSideWidthEq(self: BorderSideWidth, other: BorderSideWidth): boolean {
  return equalsBorderSideWidth(self, other);
}

function cloneBorderSideWidth(borderSideWidth: BorderSideWidth): BorderSideWidth {
  switch (borderSideWidth.kind) {
    case BorderSideWidthKind.Thin:
      return { kind: BorderSideWidthKind.Thin };
    case BorderSideWidthKind.Medium:
      return { kind: BorderSideWidthKind.Medium };
    case BorderSideWidthKind.Thick:
      return { kind: BorderSideWidthKind.Thick };
    case BorderSideWidthKind.Length:
      return { kind: BorderSideWidthKind.Length, value: cloneLength(borderSideWidth.value) };
  }
}

function equalsBorderSideWidth(borderSideWidth: BorderSideWidth, borderSideWidth2: BorderSideWidth): boolean {
  switch (borderSideWidth.kind) {
    case BorderSideWidthKind.Thin:
      return borderSideWidth2.kind === BorderSideWidthKind.Thin;
    case BorderSideWidthKind.Medium:
      return borderSideWidth2.kind === BorderSideWidthKind.Medium;
    case BorderSideWidthKind.Thick:
      return borderSideWidth2.kind === BorderSideWidthKind.Thick;
    case BorderSideWidthKind.Length:
      return borderSideWidth2.kind === BorderSideWidthKind.Length && equalsLength(borderSideWidth.value, borderSideWidth2.value);
  }
}

function lineStyleClone(self: LineStyle): LineStyle {
  return self;
}

function lineStyleDefault(): LineStyle {
  return LineStyle.None;
}

function lineStyleEqPartialEq(self: LineStyle, other: LineStyle): boolean {
  return self === other;
}

function lineStyleNe(self: LineStyle, other: LineStyle): boolean {
  return self !== other;
}

export type BorderProperty = u32;

export function internalBitFlagsDefault(): u32 {
  return 0;
}

/** A generic type that represents the `border` and `outline` shorthand properties. */
export class GenericBorder<S, P extends number> implements Value {
  constructor(
    /** The width of the border. */
    readonly width: BorderSideWidth,
    /** The border style. */
    readonly style: S,
    /** The border color. */
    readonly color: CssColor,
  ) {}

  withColor(value: CssColor): GenericBorder<S, P> {
    "use inline";
    return new GenericBorder<S, P>(this.width, this.style, value);
  }

  clone(): GenericBorder<S, P> {
    return new GenericBorder<S, P>(cloneBorderSideWidth(this.width), this.style, cloneCssColor(this.color));
  }

  static parse<P extends number>(input: Pinned<Parser>): GenericBorder<LineStyle, P> {
    // Order doesn't matter
    let color: CssColor | null = null;
    let style: LineStyle | null = null;
    let width: BorderSideWidth | null = null;
    let any_: boolean = false;
    for (;;) {
      if (width === null) {
        const result = caught(
          () => input.tryParse<BorderSideWidth>(borderSideWidthParse),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        if (!(result instanceof ThrownParseErrorParserError)) {
          width = result;
          any_ = true;
        }
      }
      if (style === null) {
        const result = caught(
          () => input.tryParse<LineStyle>(lineStyleParseParse),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        if (!(result instanceof ThrownParseErrorParserError)) {
          style = result;
          any_ = true;
          continue;
        }
      }
      if (color === null) {
        const result = caught(() => input.tryParse<CssColor>(cssColorParse), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!(result instanceof ThrownParseErrorParserError)) {
          color = result;
          any_ = true;
          continue;
        }
      }
      break;
    }
    if (any_) {
      return new GenericBorder<LineStyle, P>(
        width ?? { kind: BorderSideWidthKind.Medium },
        style ?? LineStyle.None,
        color ?? { kind: CssColorKind.CurrentColor },
      );
    }
    throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_declaration }));
  }

  static parse_2(input: Pinned<Parser>): GenericBorder<OutlineStyle, 11> {
    // Order doesn't matter
    let color: CssColor | null = null;
    let style: OutlineStyle | null = null;
    let width: BorderSideWidth | null = null;
    let any_: boolean = false;
    for (;;) {
      if (width === null) {
        const result = caught(
          () => input.tryParse<BorderSideWidth>(borderSideWidthParse),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        if (!(result instanceof ThrownParseErrorParserError)) {
          width = result;
          any_ = true;
        }
      }
      if (style === null) {
        const result = caught(
          () => input.tryParse<OutlineStyle>(outlineStyleParse),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        if (!(result instanceof ThrownParseErrorParserError)) {
          style = result;
          any_ = true;
          continue;
        }
      }
      if (color === null) {
        const result = caught(() => input.tryParse<CssColor>(cssColorParse), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!(result instanceof ThrownParseErrorParserError)) {
          color = result;
          any_ = true;
          continue;
        }
      }
      break;
    }
    if (any_) {
      return new GenericBorder<OutlineStyle, 11>(
        width ?? { kind: BorderSideWidthKind.Medium },
        style ?? outlineStyleDefault(),
        color ?? { kind: CssColorKind.CurrentColor },
      );
    }
    throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_declaration }));
  }

  genericBorderImplToCss<
    OfS extends {
      default2(): S;
      eq(self: S, other: S): boolean;
      toCss(lineStyle: S, dest: Pinned<Printer>): true | ThrownPrintErr;
      ne(self: S, other: S): boolean;
    },
  >(dest: Pinned<Printer>, ofS: OfS): true | ThrownPrintErr {
    const defaultStyle = ofS.default2();
    if (
      this.width.kind === BorderSideWidthKind.Medium &&
      ofS.eq(this.style, defaultStyle) &&
      this.color.kind === CssColorKind.CurrentColor
    ) {
      return ofS.toCss(this.style, dest);
    }
    let needsSpace: boolean = false;
    if (!equalsBorderSideWidth(this.width, borderSideWidthDefault())) {
      const result = borderSideWidthToCss(this.width, dest);
      if (result instanceof ThrownPrintErr) return result;
      needsSpace = true;
    }
    if (ofS.ne(this.style, defaultStyle)) {
      if (needsSpace) {
        const result = dest.writeStr(letters(" "));
        if (result instanceof ThrownPrintErr) return result;
      }
      const result = ofS.toCss(this.style, dest);
      if (result instanceof ThrownPrintErr) return result;
      needsSpace = true;
    }
    if (this.color.kind !== CssColorKind.CurrentColor) {
      if (needsSpace) {
        const result = dest.writeStr(letters(" "));
        if (result instanceof ThrownPrintErr) return result;
      }
      const result = cssColorToCss(this.color, dest);
      if (result instanceof ThrownPrintErr) return result;
    }
    return true;
  }

  deepClone(this: GenericBorder<LineStyle, P>): GenericBorder<LineStyle, P> {
    "use inline";
    return this.deepCloneDeepClone();
  }

  /**
   * Deep-clone into a `GenericBorder` with a different const-generic
   * discriminant `Q`. The fields are identical regardless of `P`. Needed
   * when one logical value must be emitted as two distinct physical
   * `Property` variants (e.g. inline-start → BorderLeft + BorderRight).
   */
  cloneAs<Q extends number>(this: GenericBorder<LineStyle, P>): GenericBorder<LineStyle, Q> {
    const cloned = this.deepClone();
    return new GenericBorder<LineStyle, Q>(cloned.width, cloned.style, cloned.color);
  }

  static parseWithOptions<S, P extends number>(
    input: Pinned<Parser>,
    o: Pinned<ParserOptions>,
    parse: (input: Pinned<Parser>) => GenericBorder<S, P>,
  ): GenericBorder<S, P> {
    return parse(input);
  }

  toCssToCss<
    OfS extends {
      default2(): S;
      eq(self: S, other: S): boolean;
      toCss(lineStyle: S, dest: Pinned<Printer>): true | ThrownPrintErr;
      ne(self: S, other: S): boolean;
    },
  >(dest: Pinned<Printer>, ofS: OfS): true | ThrownPrintErr {
    "use inline";
    return this.genericBorderImplToCss(dest, ofS);
  }

  eql(other: GenericBorder<S, P>, eql: (lineStyle: S, other: S) => boolean): boolean {
    "use inline";
    return borderSideWidthEql(this.width, other.width) && eql(this.style, other.style) && cssColorEql(this.color, other.color);
  }

  deepCloneDeepClone(this: GenericBorder<LineStyle, P>): GenericBorder<LineStyle, P> {
    return new GenericBorder<LineStyle, P>(borderSideWidthDeepClone(this.width), this.style, cssColorDeepClone(this.color));
  }

  deepCloneDeepClone_2(this: GenericBorder<OutlineStyle, P>): GenericBorder<OutlineStyle, P> {
    "use inline";
    return new GenericBorder<OutlineStyle, P>(borderSideWidthDeepClone(this.width), this.style, cssColorDeepClone(this.color));
  }
}

/** A value for the [border-color](https://drafts.csswg.org/css-backgrounds/#propdef-border-color) shorthand property. */
export class BorderColor implements Value {
  constructor(
    public top: CssColor,
    public right: CssColor,
    public bottom: CssColor,
    public left: CssColor,
  ) {}

  moved(): BorderColor {
    return new BorderColor(this.top, this.right, this.bottom, this.left);
  }

  become(this: Pinned<BorderColor>, other: BorderColor): void {
    this.top = other.top;
    this.right = other.right;
    this.bottom = other.bottom;
    this.left = other.left;
  }

  clone(this: Pinned<BorderColor>): BorderColor {
    return new BorderColor(cloneCssColor(this.top), cloneCssColor(this.right), cloneCssColor(this.bottom), cloneCssColor(this.left));
  }

  equals(this: Pinned<BorderColor>, borderColor: Pinned<BorderColor>): boolean {
    return (
      equalsCssColor(this.top, borderColor.top) &&
      equalsCssColor(this.right, borderColor.right) &&
      equalsCssColor(this.bottom, borderColor.bottom) &&
      equalsCssColor(this.left, borderColor.left)
    );
  }

  static parse(input: Pinned<Parser>): BorderColor {
    "use inline";
    const r = pinned(Rect.parse<CssColor>(input, cssColorClone, rectValParse_CssColor2));
    return new BorderColor(r.top, r.right, r.bottom, r.left);
  }

  toCss(this: Pinned<BorderColor>, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return new Rect<CssColor>(this.top, this.right, this.bottom, this.left).toCss(dest, cssColorEq, cssColorToCssToCss);
  }

  getFallbacks(this: Pinned<BorderColor>, targets: Pinned<Targets>): Records<BorderColor> {
    let fallbacks: ColorFallbackKind = 0;
    const other = cssColorGetNecessaryFallbacks(this.top, targets);
    fallbacks |= other;
    const other2 = cssColorGetNecessaryFallbacks(this.right, targets);
    fallbacks |= other2;
    const other3 = cssColorGetNecessaryFallbacks(this.bottom, targets);
    fallbacks |= other3;
    const other4 = cssColorGetNecessaryFallbacks(this.left, targets);
    fallbacks |= other4;
    const res = pinned(new Records<BorderColor>(320));
    if ((fallbacks & COLOR_FALLBACK_KIND_RGB) === COLOR_FALLBACK_KIND_RGB)
      smallListAppend(
        res,
        pinned(
          new BorderColor(
            cssColorGetFallback(this.top, COLOR_FALLBACK_KIND_RGB),
            cssColorGetFallback(this.right, COLOR_FALLBACK_KIND_RGB),
            cssColorGetFallback(this.bottom, COLOR_FALLBACK_KIND_RGB),
            cssColorGetFallback(this.left, COLOR_FALLBACK_KIND_RGB),
          ),
        ),
      );
    if ((fallbacks & COLOR_FALLBACK_KIND_P3) === COLOR_FALLBACK_KIND_P3)
      smallListAppend(
        res,
        pinned(
          new BorderColor(
            cssColorGetFallback(this.top, COLOR_FALLBACK_KIND_P3),
            cssColorGetFallback(this.right, COLOR_FALLBACK_KIND_P3),
            cssColorGetFallback(this.bottom, COLOR_FALLBACK_KIND_P3),
            cssColorGetFallback(this.left, COLOR_FALLBACK_KIND_P3),
          ),
        ),
      );
    if ((fallbacks & COLOR_FALLBACK_KIND_LAB) === COLOR_FALLBACK_KIND_LAB) {
      this.top = cssColorGetFallback(this.top, COLOR_FALLBACK_KIND_LAB);
      this.right = cssColorGetFallback(this.right, COLOR_FALLBACK_KIND_LAB);
      this.bottom = cssColorGetFallback(this.bottom, COLOR_FALLBACK_KIND_LAB);
      this.left = cssColorGetFallback(this.left, COLOR_FALLBACK_KIND_LAB);
    }
    return res.moved();
  }

  deepClone(this: Pinned<BorderColor>): BorderColor {
    return this.clone();
  }

  eql(this: Pinned<BorderColor>, other: Pinned<BorderColor>): boolean {
    return this.equals(other);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): BorderColor {
    return BorderColor.parse(input);
  }

  toCssPrinter(this: Pinned<BorderColor>, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

/** A value for the [border-style](https://drafts.csswg.org/css-backgrounds/#propdef-border-style) shorthand property. */
export class BorderStyle implements Value {
  constructor(
    readonly top: LineStyle,
    readonly right: LineStyle,
    readonly bottom: LineStyle,
    readonly left: LineStyle,
  ) {}

  equals(borderStyle: BorderStyle): boolean {
    return (
      this.top === borderStyle.top &&
      this.right === borderStyle.right &&
      this.bottom === borderStyle.bottom &&
      this.left === borderStyle.left
    );
  }

  static parse(input: Pinned<Parser>): BorderStyle {
    "use inline";
    const r = Rect2.parse<LineStyle>(input, lineStyleClone, rectValParse_LineStyle2);
    return new BorderStyle(r.top, r.right, r.bottom, r.left);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return new Rect2<LineStyle>(this.top, this.right, this.bottom, this.left).toCss(dest, genericsToCss_LineStyle2, lineStyleEqPartialEq);
  }

  deepClone(): BorderStyle {
    return this;
  }

  eql(other: BorderStyle): boolean {
    return this.equals(other);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): BorderStyle {
    return BorderStyle.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

/** A value for the [border-width](https://drafts.csswg.org/css-backgrounds/#propdef-border-width) shorthand property. */
export class BorderWidth implements Value {
  constructor(
    readonly top: BorderSideWidth,
    readonly right: BorderSideWidth,
    readonly bottom: BorderSideWidth,
    readonly left: BorderSideWidth,
  ) {}

  clone(): BorderWidth {
    return new BorderWidth(
      cloneBorderSideWidth(this.top),
      cloneBorderSideWidth(this.right),
      cloneBorderSideWidth(this.bottom),
      cloneBorderSideWidth(this.left),
    );
  }

  equals(borderWidth: BorderWidth): boolean {
    return (
      equalsBorderSideWidth(this.top, borderWidth.top) &&
      equalsBorderSideWidth(this.right, borderWidth.right) &&
      equalsBorderSideWidth(this.bottom, borderWidth.bottom) &&
      equalsBorderSideWidth(this.left, borderWidth.left)
    );
  }

  static parse(input: Pinned<Parser>): BorderWidth {
    "use inline";
    const r = pinned(Rect.parse<BorderSideWidth>(input, borderSideWidthClone, rectValParse_BorderSideWidth2));
    return new BorderWidth(r.top, r.right, r.bottom, r.left);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return new Rect<BorderSideWidth>(this.top, this.right, this.bottom, this.left).toCss(
      dest,
      borderSideWidthEq,
      borderSideWidthToCssToCss,
    );
  }

  deepClone(): BorderWidth {
    return this.clone();
  }

  eql(other: BorderWidth): boolean {
    return this.equals(other);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): BorderWidth {
    return BorderWidth.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywordsGetAsciiCaseInsensitive(key: Bytes): LineStyle | null {
  switch (key.length) {
    case 4:
      if (isTextInAnyCase(key, "none")) return LineStyle.None;
      break;
    case 5:
      if (isTextInAnyCase(key, "inset")) return LineStyle.Inset;
      if (isTextInAnyCase(key, "ridge")) return LineStyle.Ridge;
      if (isTextInAnyCase(key, "solid")) return LineStyle.Solid;
      break;
    case 6:
      if (isTextInAnyCase(key, "hidden")) return LineStyle.Hidden;
      if (isTextInAnyCase(key, "groove")) return LineStyle.Groove;
      if (isTextInAnyCase(key, "outset")) return LineStyle.Outset;
      if (isTextInAnyCase(key, "dotted")) return LineStyle.Dotted;
      if (isTextInAnyCase(key, "dashed")) return LineStyle.Dashed;
      if (isTextInAnyCase(key, "double")) return LineStyle.Double;
      break;
  }
  return null;
}

function genericBorderGetFallbacks<P extends number>(
  self: Ref<GenericBorder<LineStyle, P>>,
  targets: Pinned<Targets>,
): Vec<GenericBorder<LineStyle, P>> {
  const ref = new Ref<CssColor>(self.value.color);
  const fallbacks = pinned(cssColorGetFallbacks(ref, targets));
  self.value = self.value.withColor(ref.value);
  const out = pinned(smallListInitCapacity2<GenericBorder<LineStyle, P>>(smallListLen(fallbacks)));
  for (const color of smallListSlice<Vec<CssColor>, CssColor>(fallbacks)) {
    smallListAppendAssumeCapacity(
      out,
      new GenericBorder<LineStyle, P>(borderSideWidthDeepClone(self.value.width), self.value.style, cloneCssColor(color)),
    );
  }
  return out.moved();
}

function lineStyleFromAsciiCaseInsensitive(ident: Bytes): LineStyle | null {
  return keywordsGetAsciiCaseInsensitive(ident);
}

export function lineStyleParse(input: Pinned<Parser>): LineStyle {
  return EnumPropertyParse<LineStyle>(input, lineStyleFromAsciiCaseInsensitive);
}

export function lineStyleParseParse(input: Pinned<Parser>): LineStyle {
  return EnumPropertyParse<LineStyle>(input, lineStyleFromAsciiCaseInsensitive);
}

export function lineStyleParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): LineStyle {
  return EnumPropertyParse<LineStyle>(input, lineStyleFromAsciiCaseInsensitive);
}

export function lineStyleToCss(self: LineStyle, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<LineStyle>(self, dest, FromFrom);
}

export function lineStyleToCssToCss(self: LineStyle, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<LineStyle>(self, dest, FromFrom);
}

function FromFrom(v: LineStyle): string {
  "use inline";
  switch (v) {
    case LineStyle.None:
      return "none";
    case LineStyle.Hidden:
      return "hidden";
    case LineStyle.Inset:
      return "inset";
    case LineStyle.Groove:
      return "groove";
    case LineStyle.Outset:
      return "outset";
    case LineStyle.Ridge:
      return "ridge";
    case LineStyle.Dotted:
      return "dotted";
    case LineStyle.Dashed:
      return "dashed";
    case LineStyle.Solid:
      return "solid";
    default:
      return "double";
  }
}

export function lineStyleIsCompatible(self: LineStyle, given: Browsers): boolean {
  return true;
}

function borderSideWidthDefault(): BorderSideWidth {
  return { kind: BorderSideWidthKind.Medium };
}

function borderSideWidthParse(input: Pinned<Parser>): BorderSideWidth {
  return borderSideWidthParseParse(input);
}

export function borderSideWidthParseParse(input: Pinned<Parser>): BorderSideWidth {
  let result: BorderSideWidth | ThrownParseErrorParserError;
  try {
    result = input.tryParse<BorderSideWidth>(p => {
      const loc = p.currentSourceLocation();
      const id = p.expectIdent();
      if (eqIgnoreAsciiCase(id, letters("thin"))) return { kind: BorderSideWidthKind.Thin };
      if (eqIgnoreAsciiCase(id, letters("medium"))) return { kind: BorderSideWidthKind.Medium };
      if (eqIgnoreAsciiCase(id, letters("thick"))) return { kind: BorderSideWidthKind.Thick };
      throw thrownParseErrorParserError(loc.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: id }));
    });
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result = e;
  }
  if (!(result instanceof ThrownParseErrorParserError)) return result;
  return { kind: BorderSideWidthKind.Length, value: lengthParse(input) };
}

export function borderSideWidthParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): BorderSideWidth {
  return borderSideWidthParseParse(input);
}

function borderSideWidthToCss(self: BorderSideWidth, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return borderSideWidthToCssToCss(self, dest);
}

export function borderSideWidthToCssToCss(self: BorderSideWidth, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case BorderSideWidthKind.Thin:
      return dest.writeStr(letters("thin"));
    case BorderSideWidthKind.Medium:
      return dest.writeStr(letters("medium"));
    case BorderSideWidthKind.Thick:
      return dest.writeStr(letters("thick"));
    case BorderSideWidthKind.Length: {
      const inner = self.value;
      return lengthToCss(inner, dest);
    }
  }
}

/** A value for the [border-width](https://www.w3.org/TR/css-backgrounds-3/#border-width) property. */
export const enum BorderSideWidthKind {
  /** A UA defined `thin` value. */
  Thin,
  /** A UA defined `medium` value. */
  Medium,
  /** A UA defined `thick` value. */
  Thick,
  /** An explicit width. */
  Length,
}
export type BorderSideWidth =
  | { readonly kind: BorderSideWidthKind.Thin }
  | { readonly kind: BorderSideWidthKind.Medium }
  | { readonly kind: BorderSideWidthKind.Thick }
  | { readonly kind: BorderSideWidthKind.Length; readonly value: Length };

export function borderSideWidthIsCompatible(self: BorderSideWidth, browsers: Browsers): boolean {
  "use inline";
  if (self.kind === BorderSideWidthKind.Length) {
    const len = self.value;
    return lengthIsCompatible(len, browsers);
  }
  return true;
}

export function borderSideWidthDeepClone(self: BorderSideWidth): BorderSideWidth {
  "use inline";
  // css.implementDeepClone — Length is value-type; Clone suffices.
  return cloneBorderSideWidth(self);
}

export function borderSideWidthEql(self: BorderSideWidth, other: BorderSideWidth): boolean {
  return equalsBorderSideWidth(self, other);
}

function borderBlockColorGetFallbacks(self: Ref<BorderBlockColor>, targets: Pinned<Targets>): Vec<BorderBlockColor> {
  let fallbacks: ColorFallbackKind = 0;
  const other = cssColorGetNecessaryFallbacks(self.value.start, targets);
  fallbacks |= other;
  const other2 = cssColorGetNecessaryFallbacks(self.value.end, targets);
  fallbacks |= other2;
  const res = pinned(smallListDefault2<BorderBlockColor>());
  if ((fallbacks & COLOR_FALLBACK_KIND_RGB) === COLOR_FALLBACK_KIND_RGB)
    smallListAppend(
      res,
      new BorderBlockColor(
        cssColorGetFallback(self.value.start, COLOR_FALLBACK_KIND_RGB),
        cssColorGetFallback(self.value.end, COLOR_FALLBACK_KIND_RGB),
      ),
    );
  if ((fallbacks & COLOR_FALLBACK_KIND_P3) === COLOR_FALLBACK_KIND_P3)
    smallListAppend(
      res,
      new BorderBlockColor(
        cssColorGetFallback(self.value.start, COLOR_FALLBACK_KIND_P3),
        cssColorGetFallback(self.value.end, COLOR_FALLBACK_KIND_P3),
      ),
    );
  if ((fallbacks & COLOR_FALLBACK_KIND_LAB) === COLOR_FALLBACK_KIND_LAB) {
    const next = cssColorGetFallback(self.value.start, COLOR_FALLBACK_KIND_LAB);
    self.value = self.value.withStart(next);
    const nextFallback = cssColorGetFallback(self.value.end, COLOR_FALLBACK_KIND_LAB);
    self.value = self.value.withEnd(nextFallback);
  }
  return res.moved();
}

function borderInlineColorGetFallbacks(self: Ref<BorderInlineColor>, targets: Pinned<Targets>): Vec<BorderInlineColor> {
  let fallbacks: ColorFallbackKind = 0;
  const other = cssColorGetNecessaryFallbacks(self.value.start, targets);
  fallbacks |= other;
  const other2 = cssColorGetNecessaryFallbacks(self.value.end, targets);
  fallbacks |= other2;
  const res = pinned(smallListDefault2<BorderInlineColor>());
  if ((fallbacks & COLOR_FALLBACK_KIND_RGB) === COLOR_FALLBACK_KIND_RGB)
    smallListAppend(
      res,
      new BorderInlineColor(
        cssColorGetFallback(self.value.start, COLOR_FALLBACK_KIND_RGB),
        cssColorGetFallback(self.value.end, COLOR_FALLBACK_KIND_RGB),
      ),
    );
  if ((fallbacks & COLOR_FALLBACK_KIND_P3) === COLOR_FALLBACK_KIND_P3)
    smallListAppend(
      res,
      new BorderInlineColor(
        cssColorGetFallback(self.value.start, COLOR_FALLBACK_KIND_P3),
        cssColorGetFallback(self.value.end, COLOR_FALLBACK_KIND_P3),
      ),
    );
  if ((fallbacks & COLOR_FALLBACK_KIND_LAB) === COLOR_FALLBACK_KIND_LAB) {
    const next = cssColorGetFallback(self.value.start, COLOR_FALLBACK_KIND_LAB);
    self.value = self.value.withStart(next);
    const nextFallback = cssColorGetFallback(self.value.end, COLOR_FALLBACK_KIND_LAB);
    self.value = self.value.withEnd(nextFallback);
  }
  return res.moved();
}

/** A value for the [border-block-color](https://drafts.csswg.org/css-logical/#propdef-border-block-color) shorthand property. */
export class BorderBlockColor implements Value {
  constructor(
    /** The start value. */
    readonly start: CssColor,
    /** The end value. */
    readonly end: CssColor,
  ) {}

  withStart(value: CssColor): BorderBlockColor {
    "use inline";
    return new BorderBlockColor(value, this.end);
  }

  withEnd(value: CssColor): BorderBlockColor {
    "use inline";
    return new BorderBlockColor(this.start, value);
  }

  clone(): BorderBlockColor {
    return new BorderBlockColor(cloneCssColor(this.start), cloneCssColor(this.end));
  }

  equals(borderBlockColor: BorderBlockColor): boolean {
    return equalsCssColor(this.start, borderBlockColor.start) && equalsCssColor(this.end, borderBlockColor.end);
  }

  static parse(input: Pinned<Parser>): BorderBlockColor {
    const s = pinned(Size2DCssColor.parse(input));
    return new BorderBlockColor(s.a, s.b);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = cssColorToCss(this.start, dest);
    if (result instanceof ThrownPrintErr) return result;
    if (!equalsCssColor(this.start, this.end)) {
      const writeStr = dest.writeStr(letters(" "));
      if (writeStr instanceof ThrownPrintErr) return writeStr;
      const css = cssColorToCss(this.end, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  deepClone(): BorderBlockColor {
    return this.clone();
  }

  eql(other: BorderBlockColor): boolean {
    return this.equals(other);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): BorderBlockColor {
    return BorderBlockColor.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

/** A value for the [border-block-style](https://drafts.csswg.org/css-logical/#propdef-border-block-style) shorthand property. */
export class BorderBlockStyle implements Value {
  constructor(
    /** The start value. */
    readonly start: LineStyle,
    /** The end value. */
    readonly end: LineStyle,
  ) {}

  equals(borderBlockStyle: BorderBlockStyle): boolean {
    return this.start === borderBlockStyle.start && this.end === borderBlockStyle.end;
  }

  static parse(input: Pinned<Parser>): BorderBlockStyle {
    "use inline";
    const s = Size2D.parse<LineStyle, typeof OfLineStyle>(input, OfLineStyle);
    return new BorderBlockStyle(s.a, s.b);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = lineStyleToCss(this.start, dest);
    if (result instanceof ThrownPrintErr) return result;
    if (this.start !== this.end) {
      const writeStr = dest.writeStr(letters(" "));
      if (writeStr instanceof ThrownPrintErr) return writeStr;
      const css = lineStyleToCss(this.end, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  deepClone(): BorderBlockStyle {
    return this;
  }

  eql(other: BorderBlockStyle): boolean {
    return this.equals(other);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): BorderBlockStyle {
    return BorderBlockStyle.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

/** A value for the [border-block-width](https://drafts.csswg.org/css-logical/#propdef-border-block-width) shorthand property. */
export class BorderBlockWidth implements Value {
  constructor(
    /** The start value. */
    readonly start: BorderSideWidth,
    /** The end value. */
    readonly end: BorderSideWidth,
  ) {}

  clone(): BorderBlockWidth {
    return new BorderBlockWidth(cloneBorderSideWidth(this.start), cloneBorderSideWidth(this.end));
  }

  equals(borderBlockWidth: BorderBlockWidth): boolean {
    return equalsBorderSideWidth(this.start, borderBlockWidth.start) && equalsBorderSideWidth(this.end, borderBlockWidth.end);
  }

  static parse(input: Pinned<Parser>): BorderBlockWidth {
    "use inline";
    const s = Size2D.parse<BorderSideWidth, typeof OfBorderSideWidth>(input, OfBorderSideWidth);
    return new BorderBlockWidth(s.a, s.b);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = borderSideWidthToCss(this.start, dest);
    if (result instanceof ThrownPrintErr) return result;
    if (!equalsBorderSideWidth(this.start, this.end)) {
      const writeStr = dest.writeStr(letters(" "));
      if (writeStr instanceof ThrownPrintErr) return writeStr;
      const css = borderSideWidthToCss(this.end, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  deepClone(): BorderBlockWidth {
    return this.clone();
  }

  eql(other: BorderBlockWidth): boolean {
    return this.equals(other);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): BorderBlockWidth {
    return BorderBlockWidth.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

/** A value for the [border-inline-color](https://drafts.csswg.org/css-logical/#propdef-border-inline-color) shorthand property. */
export class BorderInlineColor implements Value {
  constructor(
    /** The start value. */
    readonly start: CssColor,
    /** The end value. */
    readonly end: CssColor,
  ) {}

  withStart(value: CssColor): BorderInlineColor {
    "use inline";
    return new BorderInlineColor(value, this.end);
  }

  withEnd(value: CssColor): BorderInlineColor {
    "use inline";
    return new BorderInlineColor(this.start, value);
  }

  clone(): BorderInlineColor {
    return new BorderInlineColor(cloneCssColor(this.start), cloneCssColor(this.end));
  }

  equals(borderInlineColor: BorderInlineColor): boolean {
    return equalsCssColor(this.start, borderInlineColor.start) && equalsCssColor(this.end, borderInlineColor.end);
  }

  static parse(input: Pinned<Parser>): BorderInlineColor {
    const s = pinned(Size2DCssColor.parse(input));
    return new BorderInlineColor(s.a, s.b);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = cssColorToCss(this.start, dest);
    if (result instanceof ThrownPrintErr) return result;
    if (!equalsCssColor(this.start, this.end)) {
      const writeStr = dest.writeStr(letters(" "));
      if (writeStr instanceof ThrownPrintErr) return writeStr;
      const css = cssColorToCss(this.end, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  deepClone(): BorderInlineColor {
    return this.clone();
  }

  eql(other: BorderInlineColor): boolean {
    return this.equals(other);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): BorderInlineColor {
    return BorderInlineColor.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

/** A value for the [border-inline-style](https://drafts.csswg.org/css-logical/#propdef-border-inline-style) shorthand property. */
export class BorderInlineStyle implements Value {
  constructor(
    /** The start value. */
    readonly start: LineStyle,
    /** The end value. */
    readonly end: LineStyle,
  ) {}

  equals(borderInlineStyle: BorderInlineStyle): boolean {
    return this.start === borderInlineStyle.start && this.end === borderInlineStyle.end;
  }

  static parse(input: Pinned<Parser>): BorderInlineStyle {
    "use inline";
    const s = Size2D.parse<LineStyle, typeof OfLineStyle>(input, OfLineStyle);
    return new BorderInlineStyle(s.a, s.b);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = lineStyleToCss(this.start, dest);
    if (result instanceof ThrownPrintErr) return result;
    if (this.start !== this.end) {
      const writeStr = dest.writeStr(letters(" "));
      if (writeStr instanceof ThrownPrintErr) return writeStr;
      const css = lineStyleToCss(this.end, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  deepClone(): BorderInlineStyle {
    return this;
  }

  eql(other: BorderInlineStyle): boolean {
    return this.equals(other);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): BorderInlineStyle {
    return BorderInlineStyle.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

/** A value for the [border-inline-width](https://drafts.csswg.org/css-logical/#propdef-border-inline-width) shorthand property. */
export class BorderInlineWidth implements Value {
  constructor(
    /** The start value. */
    readonly start: BorderSideWidth,
    /** The end value. */
    readonly end: BorderSideWidth,
  ) {}

  clone(): BorderInlineWidth {
    return new BorderInlineWidth(cloneBorderSideWidth(this.start), cloneBorderSideWidth(this.end));
  }

  equals(borderInlineWidth: BorderInlineWidth): boolean {
    return equalsBorderSideWidth(this.start, borderInlineWidth.start) && equalsBorderSideWidth(this.end, borderInlineWidth.end);
  }

  static parse(input: Pinned<Parser>): BorderInlineWidth {
    "use inline";
    const s = Size2D.parse<BorderSideWidth, typeof OfBorderSideWidth>(input, OfBorderSideWidth);
    return new BorderInlineWidth(s.a, s.b);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = borderSideWidthToCss(this.start, dest);
    if (result instanceof ThrownPrintErr) return result;
    if (!equalsBorderSideWidth(this.start, this.end)) {
      const writeStr = dest.writeStr(letters(" "));
      if (writeStr instanceof ThrownPrintErr) return writeStr;
      const css = borderSideWidthToCss(this.end, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  deepClone(): BorderInlineWidth {
    return this.clone();
  }

  eql(other: BorderInlineWidth): boolean {
    return this.equals(other);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): BorderInlineWidth {
    return BorderInlineWidth.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

class BorderShorthand implements Value {
  constructor(
    public width: BorderSideWidth | null,
    public style: LineStyle | null,
    public color: CssColor | null,
  ) {}

  static default(): BorderShorthand {
    return new BorderShorthand(null, null, null);
  }

  eql(this: Pinned<BorderShorthand>, rhs: Pinned<BorderShorthand>): boolean {
    return (
      optionEql_BorderSideWidth2(this.width, rhs.width) &&
      optionEql_LineStyle2(this.style, rhs.style) &&
      optionEql_CssColor2(this.color, rhs.color)
    );
  }

  setBorder<P extends number>(this: Pinned<BorderShorthand>, border: GenericBorder<LineStyle, P>): void {
    "use inline";
    this.width = borderSideWidthDeepClone(border.width);
    this.style = border.style;
    this.color = cssColorDeepClone(border.color);
  }

  reset(this: Pinned<BorderShorthand>): void {
    "use inline";
    this.width = null;
    this.style = null;
    this.color = null;
  }

  isValid(this: Pinned<BorderShorthand>): boolean {
    "use inline";
    return this.width !== null && this.style !== null && this.color !== null;
  }

  toBorder(this: Pinned<BorderShorthand>): AnyBorder {
    return new GenericBorder<LineStyle, 10>(this.width!, this.style!, this.color!).deepClone();
  }
}

const BORDER_PROPERTY_BLOCK_END_COLOR: BorderProperty = 1 << 5;

const BORDER_PROPERTY_BLOCK_END_STYLE: BorderProperty = 1 << 21;

const BORDER_PROPERTY_BLOCK_END_WIDTH: BorderProperty = 1 << 13;

const BORDER_PROPERTY_BLOCK_START_COLOR: BorderProperty = 1 << 4;

const BORDER_PROPERTY_BLOCK_START_STYLE: BorderProperty = 1 << 20;

const BORDER_PROPERTY_BLOCK_START_WIDTH: BorderProperty = 1 << 12;

const BORDER_PROPERTY_LEFT_WIDTH: BorderProperty = 1 << 10;

const BORDER_PROPERTY_RIGHT_WIDTH: BorderProperty = 1 << 11;

const BORDER_PROPERTY_TOP_WIDTH: BorderProperty = 1 << 8;

const BORDER_PROPERTY_BOTTOM_WIDTH: BorderProperty = 1 << 9;

export const BORDER_PROPERTY_BORDER_WIDTH: BorderProperty =
  BORDER_PROPERTY_LEFT_WIDTH | BORDER_PROPERTY_RIGHT_WIDTH | BORDER_PROPERTY_TOP_WIDTH | BORDER_PROPERTY_BOTTOM_WIDTH;

const BORDER_PROPERTY_LEFT_STYLE: BorderProperty = 1 << 18;

const BORDER_PROPERTY_RIGHT_STYLE: BorderProperty = 1 << 19;

const BORDER_PROPERTY_TOP_STYLE: BorderProperty = 1 << 16;

const BORDER_PROPERTY_BOTTOM_STYLE: BorderProperty = 1 << 17;

export const BORDER_PROPERTY_BORDER_STYLE: BorderProperty =
  BORDER_PROPERTY_LEFT_STYLE | BORDER_PROPERTY_RIGHT_STYLE | BORDER_PROPERTY_TOP_STYLE | BORDER_PROPERTY_BOTTOM_STYLE;

const BORDER_PROPERTY_LEFT_COLOR: BorderProperty = 1 << 2;

const BORDER_PROPERTY_RIGHT_COLOR: BorderProperty = 1 << 3;

const BORDER_PROPERTY_TOP_COLOR: BorderProperty = 1 << 0;

const BORDER_PROPERTY_BOTTOM_COLOR: BorderProperty = 1 << 1;

export const BORDER_PROPERTY_BORDER_COLOR: BorderProperty =
  BORDER_PROPERTY_LEFT_COLOR | BORDER_PROPERTY_RIGHT_COLOR | BORDER_PROPERTY_TOP_COLOR | BORDER_PROPERTY_BOTTOM_COLOR;

export const BORDER_PROPERTY_BORDER: BorderProperty =
  BORDER_PROPERTY_BORDER_WIDTH | BORDER_PROPERTY_BORDER_STYLE | BORDER_PROPERTY_BORDER_COLOR;

export const BORDER_PROPERTY_BORDER_BLOCK_COLOR: BorderProperty = BORDER_PROPERTY_BLOCK_START_COLOR | BORDER_PROPERTY_BLOCK_END_COLOR;

export const BORDER_PROPERTY_BORDER_BLOCK_WIDTH: BorderProperty = BORDER_PROPERTY_BLOCK_START_WIDTH | BORDER_PROPERTY_BLOCK_END_WIDTH;

export const BORDER_PROPERTY_BORDER_BLOCK_STYLE: BorderProperty = BORDER_PROPERTY_BLOCK_START_STYLE | BORDER_PROPERTY_BLOCK_END_STYLE;

const BORDER_PROPERTY_BORDER_BLOCK: BorderProperty =
  BORDER_PROPERTY_BORDER_BLOCK_COLOR | BORDER_PROPERTY_BORDER_BLOCK_WIDTH | BORDER_PROPERTY_BORDER_BLOCK_STYLE;

const BORDER_PROPERTY_BORDER_BLOCK_END: BorderProperty =
  BORDER_PROPERTY_BLOCK_END_COLOR | BORDER_PROPERTY_BLOCK_END_WIDTH | BORDER_PROPERTY_BLOCK_END_STYLE;

const BORDER_PROPERTY_BORDER_BLOCK_END_COLOR: BorderProperty = BORDER_PROPERTY_BLOCK_END_COLOR;

const BORDER_PROPERTY_BORDER_BLOCK_END_STYLE: BorderProperty = BORDER_PROPERTY_BLOCK_END_STYLE;

const BORDER_PROPERTY_BORDER_BLOCK_END_WIDTH: BorderProperty = BORDER_PROPERTY_BLOCK_END_WIDTH;

const BORDER_PROPERTY_BORDER_BLOCK_START: BorderProperty =
  BORDER_PROPERTY_BLOCK_START_COLOR | BORDER_PROPERTY_BLOCK_START_WIDTH | BORDER_PROPERTY_BLOCK_START_STYLE;

const BORDER_PROPERTY_BORDER_BLOCK_START_COLOR: BorderProperty = BORDER_PROPERTY_BLOCK_START_COLOR;

const BORDER_PROPERTY_BORDER_BLOCK_START_STYLE: BorderProperty = BORDER_PROPERTY_BLOCK_START_STYLE;

const BORDER_PROPERTY_BORDER_BLOCK_START_WIDTH: BorderProperty = BORDER_PROPERTY_BLOCK_START_WIDTH;

const BORDER_PROPERTY_BORDER_BOTTOM: BorderProperty =
  BORDER_PROPERTY_BOTTOM_COLOR | BORDER_PROPERTY_BOTTOM_WIDTH | BORDER_PROPERTY_BOTTOM_STYLE;

const BORDER_PROPERTY_BORDER_BOTTOM_COLOR: BorderProperty = BORDER_PROPERTY_BOTTOM_COLOR;

const BORDER_PROPERTY_BORDER_BOTTOM_STYLE: BorderProperty = BORDER_PROPERTY_BOTTOM_STYLE;

const BORDER_PROPERTY_BORDER_BOTTOM_WIDTH: BorderProperty = BORDER_PROPERTY_BOTTOM_WIDTH;

const BORDER_PROPERTY_INLINE_START_COLOR: BorderProperty = 1 << 6;

const BORDER_PROPERTY_INLINE_END_COLOR: BorderProperty = 1 << 7;

export const BORDER_PROPERTY_BORDER_INLINE_COLOR: BorderProperty = BORDER_PROPERTY_INLINE_START_COLOR | BORDER_PROPERTY_INLINE_END_COLOR;

const BORDER_PROPERTY_INLINE_START_WIDTH: BorderProperty = 1 << 14;

const BORDER_PROPERTY_INLINE_END_WIDTH: BorderProperty = 1 << 15;

export const BORDER_PROPERTY_BORDER_INLINE_WIDTH: BorderProperty = BORDER_PROPERTY_INLINE_START_WIDTH | BORDER_PROPERTY_INLINE_END_WIDTH;

const BORDER_PROPERTY_INLINE_START_STYLE: BorderProperty = 1 << 22;

const BORDER_PROPERTY_INLINE_END_STYLE: BorderProperty = 1 << 23;

export const BORDER_PROPERTY_BORDER_INLINE_STYLE: BorderProperty = BORDER_PROPERTY_INLINE_START_STYLE | BORDER_PROPERTY_INLINE_END_STYLE;

const BORDER_PROPERTY_BORDER_INLINE: BorderProperty =
  BORDER_PROPERTY_BORDER_INLINE_COLOR | BORDER_PROPERTY_BORDER_INLINE_WIDTH | BORDER_PROPERTY_BORDER_INLINE_STYLE;

const BORDER_PROPERTY_BORDER_INLINE_END: BorderProperty =
  BORDER_PROPERTY_INLINE_END_COLOR | BORDER_PROPERTY_INLINE_END_WIDTH | BORDER_PROPERTY_INLINE_END_STYLE;

const BORDER_PROPERTY_BORDER_INLINE_END_COLOR: BorderProperty = BORDER_PROPERTY_INLINE_END_COLOR;

const BORDER_PROPERTY_BORDER_INLINE_END_STYLE: BorderProperty = BORDER_PROPERTY_INLINE_END_STYLE;

const BORDER_PROPERTY_BORDER_INLINE_END_WIDTH: BorderProperty = BORDER_PROPERTY_INLINE_END_WIDTH;

const BORDER_PROPERTY_BORDER_INLINE_START: BorderProperty =
  BORDER_PROPERTY_INLINE_START_COLOR | BORDER_PROPERTY_INLINE_START_WIDTH | BORDER_PROPERTY_INLINE_START_STYLE;

const BORDER_PROPERTY_BORDER_INLINE_START_COLOR: BorderProperty = BORDER_PROPERTY_INLINE_START_COLOR;

const BORDER_PROPERTY_BORDER_INLINE_START_STYLE: BorderProperty = BORDER_PROPERTY_INLINE_START_STYLE;

const BORDER_PROPERTY_BORDER_INLINE_START_WIDTH: BorderProperty = BORDER_PROPERTY_INLINE_START_WIDTH;

const BORDER_PROPERTY_BORDER_LEFT: BorderProperty = BORDER_PROPERTY_LEFT_COLOR | BORDER_PROPERTY_LEFT_WIDTH | BORDER_PROPERTY_LEFT_STYLE;

const BORDER_PROPERTY_BORDER_LEFT_COLOR: BorderProperty = BORDER_PROPERTY_LEFT_COLOR;

const BORDER_PROPERTY_BORDER_LEFT_STYLE: BorderProperty = BORDER_PROPERTY_LEFT_STYLE;

const BORDER_PROPERTY_BORDER_LEFT_WIDTH: BorderProperty = BORDER_PROPERTY_LEFT_WIDTH;

const BORDER_PROPERTY_BORDER_RIGHT: BorderProperty =
  BORDER_PROPERTY_RIGHT_COLOR | BORDER_PROPERTY_RIGHT_WIDTH | BORDER_PROPERTY_RIGHT_STYLE;

const BORDER_PROPERTY_BORDER_RIGHT_COLOR: BorderProperty = BORDER_PROPERTY_RIGHT_COLOR;

const BORDER_PROPERTY_BORDER_RIGHT_STYLE: BorderProperty = BORDER_PROPERTY_RIGHT_STYLE;

const BORDER_PROPERTY_BORDER_RIGHT_WIDTH: BorderProperty = BORDER_PROPERTY_RIGHT_WIDTH;

const BORDER_PROPERTY_BORDER_TOP: BorderProperty = BORDER_PROPERTY_TOP_COLOR | BORDER_PROPERTY_TOP_WIDTH | BORDER_PROPERTY_TOP_STYLE;

const BORDER_PROPERTY_BORDER_TOP_COLOR: BorderProperty = BORDER_PROPERTY_TOP_COLOR;

const BORDER_PROPERTY_BORDER_TOP_STYLE: BorderProperty = BORDER_PROPERTY_TOP_STYLE;

const BORDER_PROPERTY_BORDER_TOP_WIDTH: BorderProperty = BORDER_PROPERTY_TOP_WIDTH;

export function borderPropertyTryFromPropertyId(propertyId: PropertyIdTag): BorderProperty | null {
  // An explicit match over every PropertyIdTag whose name starts
  // with "border" and has a matching const above — keep in sync when new
  // Border* PropertyIdTag variants are added.
  switch (propertyId) {
    case PropertyIdTag.BorderTopColor:
      return BORDER_PROPERTY_BORDER_TOP_COLOR;
    case PropertyIdTag.BorderBottomColor:
      return BORDER_PROPERTY_BORDER_BOTTOM_COLOR;
    case PropertyIdTag.BorderLeftColor:
      return BORDER_PROPERTY_BORDER_LEFT_COLOR;
    case PropertyIdTag.BorderRightColor:
      return BORDER_PROPERTY_BORDER_RIGHT_COLOR;
    case PropertyIdTag.BorderBlockStartColor:
      return BORDER_PROPERTY_BORDER_BLOCK_START_COLOR;
    case PropertyIdTag.BorderBlockEndColor:
      return BORDER_PROPERTY_BORDER_BLOCK_END_COLOR;
    case PropertyIdTag.BorderInlineStartColor:
      return BORDER_PROPERTY_BORDER_INLINE_START_COLOR;
    case PropertyIdTag.BorderInlineEndColor:
      return BORDER_PROPERTY_BORDER_INLINE_END_COLOR;
    case PropertyIdTag.BorderTopWidth:
      return BORDER_PROPERTY_BORDER_TOP_WIDTH;
    case PropertyIdTag.BorderBottomWidth:
      return BORDER_PROPERTY_BORDER_BOTTOM_WIDTH;
    case PropertyIdTag.BorderLeftWidth:
      return BORDER_PROPERTY_BORDER_LEFT_WIDTH;
    case PropertyIdTag.BorderRightWidth:
      return BORDER_PROPERTY_BORDER_RIGHT_WIDTH;
    case PropertyIdTag.BorderBlockStartWidth:
      return BORDER_PROPERTY_BORDER_BLOCK_START_WIDTH;
    case PropertyIdTag.BorderBlockEndWidth:
      return BORDER_PROPERTY_BORDER_BLOCK_END_WIDTH;
    case PropertyIdTag.BorderInlineStartWidth:
      return BORDER_PROPERTY_BORDER_INLINE_START_WIDTH;
    case PropertyIdTag.BorderInlineEndWidth:
      return BORDER_PROPERTY_BORDER_INLINE_END_WIDTH;
    case PropertyIdTag.BorderTopStyle:
      return BORDER_PROPERTY_BORDER_TOP_STYLE;
    case PropertyIdTag.BorderBottomStyle:
      return BORDER_PROPERTY_BORDER_BOTTOM_STYLE;
    case PropertyIdTag.BorderLeftStyle:
      return BORDER_PROPERTY_BORDER_LEFT_STYLE;
    case PropertyIdTag.BorderRightStyle:
      return BORDER_PROPERTY_BORDER_RIGHT_STYLE;
    case PropertyIdTag.BorderBlockStartStyle:
      return BORDER_PROPERTY_BORDER_BLOCK_START_STYLE;
    case PropertyIdTag.BorderBlockEndStyle:
      return BORDER_PROPERTY_BORDER_BLOCK_END_STYLE;
    case PropertyIdTag.BorderInlineStartStyle:
      return BORDER_PROPERTY_BORDER_INLINE_START_STYLE;
    case PropertyIdTag.BorderInlineEndStyle:
      return BORDER_PROPERTY_BORDER_INLINE_END_STYLE;
    case PropertyIdTag.BorderBlockColor:
      return BORDER_PROPERTY_BORDER_BLOCK_COLOR;
    case PropertyIdTag.BorderInlineColor:
      return BORDER_PROPERTY_BORDER_INLINE_COLOR;
    case PropertyIdTag.BorderBlockWidth:
      return BORDER_PROPERTY_BORDER_BLOCK_WIDTH;
    case PropertyIdTag.BorderInlineWidth:
      return BORDER_PROPERTY_BORDER_INLINE_WIDTH;
    case PropertyIdTag.BorderBlockStyle:
      return BORDER_PROPERTY_BORDER_BLOCK_STYLE;
    case PropertyIdTag.BorderInlineStyle:
      return BORDER_PROPERTY_BORDER_INLINE_STYLE;
    case PropertyIdTag.BorderTop:
      return BORDER_PROPERTY_BORDER_TOP;
    case PropertyIdTag.BorderBottom:
      return BORDER_PROPERTY_BORDER_BOTTOM;
    case PropertyIdTag.BorderLeft:
      return BORDER_PROPERTY_BORDER_LEFT;
    case PropertyIdTag.BorderRight:
      return BORDER_PROPERTY_BORDER_RIGHT;
    case PropertyIdTag.BorderBlockStart:
      return BORDER_PROPERTY_BORDER_BLOCK_START;
    case PropertyIdTag.BorderBlockEnd:
      return BORDER_PROPERTY_BORDER_BLOCK_END;
    case PropertyIdTag.BorderInlineStart:
      return BORDER_PROPERTY_BORDER_INLINE_START;
    case PropertyIdTag.BorderInlineEnd:
      return BORDER_PROPERTY_BORDER_INLINE_END;
    case PropertyIdTag.BorderBlock:
      return BORDER_PROPERTY_BORDER_BLOCK;
    case PropertyIdTag.BorderInline:
      return BORDER_PROPERTY_BORDER_INLINE;
    case PropertyIdTag.BorderWidth:
      return BORDER_PROPERTY_BORDER_WIDTH;
    case PropertyIdTag.BorderStyle:
      return BORDER_PROPERTY_BORDER_STYLE;
    case PropertyIdTag.BorderColor:
      return BORDER_PROPERTY_BORDER_COLOR;
    case PropertyIdTag.Border:
      return BORDER_PROPERTY_BORDER;
    default:
      return null;
  }
}

export class BorderHandler {
  constructor(
    readonly borderTop: Inline<Pinned<BorderShorthand>>,
    readonly borderBottom: Inline<Pinned<BorderShorthand>>,
    readonly borderLeft: Inline<Pinned<BorderShorthand>>,
    readonly borderRight: Inline<Pinned<BorderShorthand>>,
    readonly borderBlockStart: Inline<Pinned<BorderShorthand>>,
    readonly borderBlockEnd: Inline<Pinned<BorderShorthand>>,
    readonly borderInlineStart: Inline<Pinned<BorderShorthand>>,
    readonly borderInlineEnd: Inline<Pinned<BorderShorthand>>,
    public category: PropertyCategory,
    readonly borderImageHandler: Inline<Pinned<BorderImageHandler>>,
    readonly borderRadiusHandler: Inline<Pinned<BorderRadiusHandler>>,
    public flushedProperties: BorderProperty,
    /** `border` also resets `border-image`, so `flush` writes one only if the rule did. */
    public hasBorderShorthand: boolean,
    public hasAny: boolean,
  ) {}

  static default(): BorderHandler {
    return new BorderHandler(
      /* borderTop */ BorderShorthand.default(),
      /* borderBottom */ BorderShorthand.default(),
      /* borderLeft */ BorderShorthand.default(),
      /* borderRight */ BorderShorthand.default(),
      /* borderBlockStart */ BorderShorthand.default(),
      /* borderBlockEnd */ BorderShorthand.default(),
      /* borderInlineStart */ BorderShorthand.default(),
      /* borderInlineEnd */ BorderShorthand.default(),
      PropertyCategory.Physical,
      BorderImageHandler.default(),
      BorderRadiusHandler.default(),
      /* flushedProperties */ internalBitFlagsDefault(),
      /* hasBorderShorthand */ false,
      /* hasAny */ false,
    );
  }

  handleProperty(
    property: PropertyTableProperty,
    dest: Pinned<Vec<PropertyTableProperty>>,
    context: Pinned<PropertyHandlerContext>,
  ): boolean {
    switch (property.kind) {
      case PropertyTablePropertyKind.BorderTopColor:
        this.setColor(this.borderTop, property.value, PropertyCategory.Physical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderBottomColor:
        this.setColor(this.borderBottom, property.value, PropertyCategory.Physical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderLeftColor:
        this.setColor(this.borderLeft, property.value, PropertyCategory.Physical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderRightColor:
        this.setColor(this.borderRight, property.value, PropertyCategory.Physical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderBlockStartColor:
        this.setColor(this.borderBlockStart, property.value, PropertyCategory.Logical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderBlockEndColor:
        this.setColor(this.borderBlockEnd, property.value, PropertyCategory.Logical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderBlockColor:
        this.setColor(this.borderBlockStart, property.value.start, PropertyCategory.Logical, dest, context);
        this.setColor(this.borderBlockEnd, property.value.end, PropertyCategory.Logical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderInlineStartColor:
        this.setColor(this.borderInlineStart, property.value, PropertyCategory.Logical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderInlineEndColor:
        this.setColor(this.borderInlineEnd, property.value, PropertyCategory.Logical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderInlineColor:
        this.setColor(this.borderInlineStart, property.value.start, PropertyCategory.Logical, dest, context);
        this.setColor(this.borderInlineEnd, property.value.end, PropertyCategory.Logical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderTopWidth:
        this.setWidth(this.borderTop, property.value, PropertyCategory.Physical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderBottomWidth:
        this.setWidth(this.borderBottom, property.value, PropertyCategory.Physical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderLeftWidth:
        this.setWidth(this.borderLeft, property.value, PropertyCategory.Physical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderRightWidth:
        this.setWidth(this.borderRight, property.value, PropertyCategory.Physical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderBlockStartWidth:
        this.setWidth(this.borderBlockStart, property.value, PropertyCategory.Logical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderBlockEndWidth:
        this.setWidth(this.borderBlockEnd, property.value, PropertyCategory.Logical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderBlockWidth:
        this.setWidth(this.borderBlockStart, property.value.start, PropertyCategory.Logical, dest, context);
        this.setWidth(this.borderBlockEnd, property.value.end, PropertyCategory.Logical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderInlineStartWidth:
        this.setWidth(this.borderInlineStart, property.value, PropertyCategory.Logical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderInlineEndWidth:
        this.setWidth(this.borderInlineEnd, property.value, PropertyCategory.Logical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderInlineWidth:
        this.setWidth(this.borderInlineStart, property.value.start, PropertyCategory.Logical, dest, context);
        this.setWidth(this.borderInlineEnd, property.value.end, PropertyCategory.Logical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderTopStyle:
        this.setStyle(this.borderTop, property.value, PropertyCategory.Physical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderBottomStyle:
        this.setStyle(this.borderBottom, property.value, PropertyCategory.Physical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderLeftStyle:
        this.setStyle(this.borderLeft, property.value, PropertyCategory.Physical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderRightStyle:
        this.setStyle(this.borderRight, property.value, PropertyCategory.Physical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderBlockStartStyle:
        this.setStyle(this.borderBlockStart, property.value, PropertyCategory.Logical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderBlockEndStyle:
        this.setStyle(this.borderBlockEnd, property.value, PropertyCategory.Logical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderBlockStyle:
        this.setStyle(this.borderBlockStart, property.value.start, PropertyCategory.Logical, dest, context);
        this.setStyle(this.borderBlockEnd, property.value.end, PropertyCategory.Logical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderInlineStartStyle:
        this.setStyle(this.borderInlineStart, property.value, PropertyCategory.Logical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderInlineEndStyle:
        this.setStyle(this.borderInlineEnd, property.value, PropertyCategory.Logical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderInlineStyle:
        this.setStyle(this.borderInlineStart, property.value.start, PropertyCategory.Logical, dest, context);
        this.setStyle(this.borderInlineEnd, property.value.end, PropertyCategory.Logical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderTop:
        this.setBorder(this.borderTop, property.value, PropertyCategory.Physical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderBottom:
        this.setBorder(this.borderBottom, property.value, PropertyCategory.Physical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderLeft:
        this.setBorder(this.borderLeft, property.value, PropertyCategory.Physical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderRight:
        this.setBorder(this.borderRight, property.value, PropertyCategory.Physical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderBlockStart:
        this.setBorder(this.borderBlockStart, property.value, PropertyCategory.Logical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderBlockEnd:
        this.setBorder(this.borderBlockEnd, property.value, PropertyCategory.Logical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderInlineStart:
        this.setBorder(this.borderInlineStart, property.value, PropertyCategory.Logical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderInlineEnd:
        this.setBorder(this.borderInlineEnd, property.value, PropertyCategory.Logical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderBlock:
        this.setBorder(this.borderBlockStart, property.value, PropertyCategory.Logical, dest, context);
        this.setBorder(this.borderBlockEnd, property.value, PropertyCategory.Logical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderInline:
        this.setBorder(this.borderInlineStart, property.value, PropertyCategory.Logical, dest, context);
        this.setBorder(this.borderInlineEnd, property.value, PropertyCategory.Logical, dest, context);
        break;
      case PropertyTablePropertyKind.BorderWidth:
        this.setWidth(this.borderTop, property.value.top, PropertyCategory.Physical, dest, context);
        this.setWidth(this.borderRight, property.value.right, PropertyCategory.Physical, dest, context);
        this.setWidth(this.borderBottom, property.value.bottom, PropertyCategory.Physical, dest, context);
        this.setWidth(this.borderLeft, property.value.left, PropertyCategory.Physical, dest, context);
        this.borderBlockStart.width = null;
        this.borderBlockEnd.width = null;
        this.borderInlineStart.width = null;
        this.borderInlineEnd.width = null;
        break;
      case PropertyTablePropertyKind.BorderStyle:
        this.setStyle(this.borderTop, property.value.top, PropertyCategory.Physical, dest, context);
        this.setStyle(this.borderRight, property.value.right, PropertyCategory.Physical, dest, context);
        this.setStyle(this.borderBottom, property.value.bottom, PropertyCategory.Physical, dest, context);
        this.setStyle(this.borderLeft, property.value.left, PropertyCategory.Physical, dest, context);
        this.borderBlockStart.style = null;
        this.borderBlockEnd.style = null;
        this.borderInlineStart.style = null;
        this.borderInlineEnd.style = null;
        break;
      case PropertyTablePropertyKind.BorderColor:
        this.setColor(this.borderTop, property.value.top, PropertyCategory.Physical, dest, context);
        this.setColor(this.borderRight, property.value.right, PropertyCategory.Physical, dest, context);
        this.setColor(this.borderBottom, property.value.bottom, PropertyCategory.Physical, dest, context);
        this.setColor(this.borderLeft, property.value.left, PropertyCategory.Physical, dest, context);
        this.borderBlockStart.color = null;
        this.borderBlockEnd.color = null;
        this.borderInlineStart.color = null;
        this.borderInlineEnd.color = null;
        break;
      case PropertyTablePropertyKind.Border: {
        const val = property.value;
        this.borderTop.setBorder(val);
        this.borderBottom.setBorder(val);
        this.borderLeft.setBorder(val);
        this.borderRight.setBorder(val);
        this.borderBlockStart.reset();
        this.borderBlockEnd.reset();
        this.borderInlineStart.reset();
        this.borderInlineEnd.reset();
        // Setting the `border` property resets `border-image`
        this.borderImageHandler.reset();
        this.hasBorderShorthand = true;
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.Unparsed: {
        const val = property.value;
        if (isBorderProperty(propertyIdTag(val.propertyId))) {
          this.flush(dest, context);
          if (propertyIdTag(val.propertyId) === PropertyIdTag.Border) {
            if (val.isAlwaysValid()) {
              this.borderImageHandler.reset();
            } else {
              this.borderImageHandler.flush(dest, context);
            }
          }
          this.flushUnparsed(val, dest, context);
        } else {
          if (this.borderImageHandler.willFlush(property, context.targets)) this.flush(dest, context);
          return (
            this.borderImageHandler.handleProperty(property, dest, context) ||
            this.borderRadiusHandler.handleProperty(property, dest, context)
          );
        }
        break;
      }
      default:
        if (this.borderImageHandler.willFlush(property, context.targets)) this.flush(dest, context);
        return (
          this.borderImageHandler.handleProperty(property, dest, context) ||
          this.borderRadiusHandler.handleProperty(property, dest, context)
        );
    }
    return true;
  }

  setWidth(
    side: Pinned<BorderShorthand>,
    value: BorderSideWidth,
    category: PropertyCategory,
    dest: Pinned<Vec<PropertyTableProperty>>,
    context: Pinned<PropertyHandlerContext>,
  ): void {
    if (category !== this.category) this.flush(dest, context);
    const existing = side.width;
    const { browsers } = context.targets;
    if (
      existing !== null &&
      !borderSideWidthEql(existing, value) &&
      browsers !== null &&
      !genericsBorderSideWidthIsCompatible(value, browsers)
    )
      this.flush(dest, context);
    side.width = borderSideWidthDeepClone(value);
    this.category = category;
    this.hasAny = true;
  }

  setStyle(
    side: Pinned<BorderShorthand>,
    value: LineStyle,
    category: PropertyCategory,
    dest: Pinned<Vec<PropertyTableProperty>>,
    context: Pinned<PropertyHandlerContext>,
  ): void {
    if (category !== this.category) this.flush(dest, context);
    const existing = side.style;
    const { browsers } = context.targets;
    if (existing !== null && !lineStyleEql(existing, value) && browsers !== null && !genericsLineStyleIsCompatible(value, browsers))
      this.flush(dest, context);
    side.style = value;
    this.category = category;
    this.hasAny = true;
  }

  setColor(
    side: Pinned<BorderShorthand>,
    value: CssColor,
    category: PropertyCategory,
    dest: Pinned<Vec<PropertyTableProperty>>,
    context: Pinned<PropertyHandlerContext>,
  ): void {
    if (category !== this.category) this.flush(dest, context);
    const existing = side.color;
    const { browsers } = context.targets;
    if (existing !== null && !cssColorEql(existing, value) && browsers !== null && !cssColorIsCompatible(value, browsers))
      this.flush(dest, context);
    side.color = cssColorDeepClone(value);
    this.category = category;
    this.hasAny = true;
  }

  setBorder<P extends number>(
    side: Pinned<BorderShorthand>,
    value: GenericBorder<LineStyle, P>,
    category: PropertyCategory,
    dest: Pinned<Vec<PropertyTableProperty>>,
    context: Pinned<PropertyHandlerContext>,
  ): void {
    if (category !== this.category) this.flush(dest, context);
    side.setBorder(value);
    this.category = category;
    this.hasAny = true;
  }

  finalize(dest: Pinned<Vec<PropertyTableProperty>>, context: Pinned<PropertyHandlerContext>): void {
    "use inline";
    this.flush(dest, context);
    this.flushedProperties = 0;
    this.borderImageHandler.finalize(dest, context);
    this.borderRadiusHandler.finalize(dest, context);
  }

  flush(dest: Pinned<Vec<PropertyTableProperty>>, context: Pinned<PropertyHandlerContext>): void {
    if (!this.hasAny) return;
    this.hasAny = false;
    // A whole `border-image` behind it undoes the reset.
    this.hasBorderShorthand ||= this.borderImageHandler.willFlushShorthand();
    new Flush(this, dest, context, false, this.borderTop, this.borderBottom, this.borderLeft, this.borderRight).run();
    new Flush(this, dest, context, true, this.borderBlockStart, this.borderBlockEnd, this.borderInlineStart, this.borderInlineEnd).run();
    this.hasBorderShorthand = false;
    this.borderTop.reset();
    this.borderBottom.reset();
    this.borderLeft.reset();
    this.borderRight.reset();
    this.borderBlockStart.reset();
    this.borderBlockEnd.reset();
    this.borderInlineStart.reset();
    this.borderInlineEnd.reset();
  }

  flushUnparsed(
    unparsed: Pinned<UnparsedProperty>,
    dest: Pinned<Vec<PropertyTableProperty>>,
    context: Pinned<PropertyHandlerContext>,
  ): void {
    const logicalSupported = !context.shouldCompileLogical(Feature.LogicalBorders);
    if (logicalSupported) {
      const up = pinned(unparsed.deepClone());
      context.addUnparsedFallbacks(up, dest.length);
      this.flushedProperties = (this.flushedProperties | borderPropertyTryFromPropertyId(propertyIdTag(up.propertyId))!) >>> 0;
      dest.push({ kind: PropertyTablePropertyKind.Unparsed, value: up });
      return;
    }
    switch (propertyIdTag(unparsed.propertyId)) {
      case PropertyIdTag.BorderInlineStart:
        context.addLogicalRule(
          { kind: PropertyTablePropertyKind.Unparsed, value: unparsed.withPropertyId({ kind: PropertyIdKind.BorderLeft }) },
          { kind: PropertyTablePropertyKind.Unparsed, value: unparsed.withPropertyId({ kind: PropertyIdKind.BorderRight }) },
        );
        return;
      case PropertyIdTag.BorderInlineStartWidth:
        context.addLogicalRule(
          { kind: PropertyTablePropertyKind.Unparsed, value: unparsed.withPropertyId({ kind: PropertyIdKind.BorderLeftWidth }) },
          { kind: PropertyTablePropertyKind.Unparsed, value: unparsed.withPropertyId({ kind: PropertyIdKind.BorderRightWidth }) },
        );
        return;
      case PropertyIdTag.BorderInlineStartColor:
        context.addLogicalRule(
          { kind: PropertyTablePropertyKind.Unparsed, value: unparsed.withPropertyId({ kind: PropertyIdKind.BorderLeftColor }) },
          { kind: PropertyTablePropertyKind.Unparsed, value: unparsed.withPropertyId({ kind: PropertyIdKind.BorderRightColor }) },
        );
        return;
      case PropertyIdTag.BorderInlineStartStyle:
        context.addLogicalRule(
          { kind: PropertyTablePropertyKind.Unparsed, value: unparsed.withPropertyId({ kind: PropertyIdKind.BorderLeftStyle }) },
          { kind: PropertyTablePropertyKind.Unparsed, value: unparsed.withPropertyId({ kind: PropertyIdKind.BorderRightStyle }) },
        );
        return;
      case PropertyIdTag.BorderInlineEnd:
        context.addLogicalRule(
          { kind: PropertyTablePropertyKind.Unparsed, value: unparsed.withPropertyId({ kind: PropertyIdKind.BorderRight }) },
          { kind: PropertyTablePropertyKind.Unparsed, value: unparsed.withPropertyId({ kind: PropertyIdKind.BorderLeft }) },
        );
        return;
      case PropertyIdTag.BorderInlineEndWidth:
        context.addLogicalRule(
          { kind: PropertyTablePropertyKind.Unparsed, value: unparsed.withPropertyId({ kind: PropertyIdKind.BorderRightWidth }) },
          { kind: PropertyTablePropertyKind.Unparsed, value: unparsed.withPropertyId({ kind: PropertyIdKind.BorderLeftWidth }) },
        );
        return;
      case PropertyIdTag.BorderInlineEndColor:
        context.addLogicalRule(
          { kind: PropertyTablePropertyKind.Unparsed, value: unparsed.withPropertyId({ kind: PropertyIdKind.BorderRightColor }) },
          { kind: PropertyTablePropertyKind.Unparsed, value: unparsed.withPropertyId({ kind: PropertyIdKind.BorderLeftColor }) },
        );
        return;
      case PropertyIdTag.BorderInlineEndStyle:
        context.addLogicalRule(
          { kind: PropertyTablePropertyKind.Unparsed, value: unparsed.withPropertyId({ kind: PropertyIdKind.BorderRightStyle }) },
          { kind: PropertyTablePropertyKind.Unparsed, value: unparsed.withPropertyId({ kind: PropertyIdKind.BorderLeftStyle }) },
        );
        return;
      case PropertyIdTag.BorderBlockStart: {
        const up = pinned(unparsed.withPropertyId({ kind: PropertyIdKind.BorderTop }));
        context.addUnparsedFallbacks(up, dest.length);
        this.flushedProperties = (this.flushedProperties | borderPropertyTryFromPropertyId(PropertyIdTag.BorderTop)!) >>> 0;
        dest.push({ kind: PropertyTablePropertyKind.Unparsed, value: up });
        return;
      }
      case PropertyIdTag.BorderBlockStartWidth: {
        const up = pinned(unparsed.withPropertyId({ kind: PropertyIdKind.BorderTopWidth }));
        context.addUnparsedFallbacks(up, dest.length);
        this.flushedProperties = (this.flushedProperties | borderPropertyTryFromPropertyId(PropertyIdTag.BorderTopWidth)!) >>> 0;
        dest.push({ kind: PropertyTablePropertyKind.Unparsed, value: up });
        return;
      }
      case PropertyIdTag.BorderBlockStartColor: {
        const up = pinned(unparsed.withPropertyId({ kind: PropertyIdKind.BorderTopColor }));
        context.addUnparsedFallbacks(up, dest.length);
        this.flushedProperties = (this.flushedProperties | borderPropertyTryFromPropertyId(PropertyIdTag.BorderTopColor)!) >>> 0;
        dest.push({ kind: PropertyTablePropertyKind.Unparsed, value: up });
        return;
      }
      case PropertyIdTag.BorderBlockStartStyle: {
        const up = pinned(unparsed.withPropertyId({ kind: PropertyIdKind.BorderTopStyle }));
        context.addUnparsedFallbacks(up, dest.length);
        this.flushedProperties = (this.flushedProperties | borderPropertyTryFromPropertyId(PropertyIdTag.BorderTopStyle)!) >>> 0;
        dest.push({ kind: PropertyTablePropertyKind.Unparsed, value: up });
        return;
      }
      case PropertyIdTag.BorderBlockEnd: {
        const up = pinned(unparsed.withPropertyId({ kind: PropertyIdKind.BorderBottom }));
        context.addUnparsedFallbacks(up, dest.length);
        this.flushedProperties = (this.flushedProperties | borderPropertyTryFromPropertyId(PropertyIdTag.BorderBottom)!) >>> 0;
        dest.push({ kind: PropertyTablePropertyKind.Unparsed, value: up });
        return;
      }
      case PropertyIdTag.BorderBlockEndWidth: {
        const up = pinned(unparsed.withPropertyId({ kind: PropertyIdKind.BorderBottomWidth }));
        context.addUnparsedFallbacks(up, dest.length);
        this.flushedProperties = (this.flushedProperties | borderPropertyTryFromPropertyId(PropertyIdTag.BorderBottomWidth)!) >>> 0;
        dest.push({ kind: PropertyTablePropertyKind.Unparsed, value: up });
        return;
      }
      case PropertyIdTag.BorderBlockEndColor: {
        const up = pinned(unparsed.withPropertyId({ kind: PropertyIdKind.BorderBottomColor }));
        context.addUnparsedFallbacks(up, dest.length);
        this.flushedProperties = (this.flushedProperties | borderPropertyTryFromPropertyId(PropertyIdTag.BorderBottomColor)!) >>> 0;
        dest.push({ kind: PropertyTablePropertyKind.Unparsed, value: up });
        return;
      }
      case PropertyIdTag.BorderBlockEndStyle: {
        const up = pinned(unparsed.withPropertyId({ kind: PropertyIdKind.BorderBottomStyle }));
        context.addUnparsedFallbacks(up, dest.length);
        this.flushedProperties = (this.flushedProperties | borderPropertyTryFromPropertyId(PropertyIdTag.BorderBottomStyle)!) >>> 0;
        dest.push({ kind: PropertyTablePropertyKind.Unparsed, value: up });
        return;
      }
      default: {
        const up = pinned(unparsed.deepClone());
        context.addUnparsedFallbacks(up, dest.length);
        this.flushedProperties = (this.flushedProperties | borderPropertyTryFromPropertyId(propertyIdTag(up.propertyId))!) >>> 0;
        dest.push({ kind: PropertyTablePropertyKind.Unparsed, value: up });
        return;
      }
    }
  }
}

function isBorderProperty(propertyId: PropertyIdTag): boolean {
  switch (propertyId) {
    case PropertyIdTag.BorderTopColor:
    case PropertyIdTag.BorderBottomColor:
    case PropertyIdTag.BorderLeftColor:
    case PropertyIdTag.BorderRightColor:
    case PropertyIdTag.BorderBlockStartColor:
    case PropertyIdTag.BorderBlockEndColor:
    case PropertyIdTag.BorderBlockColor:
    case PropertyIdTag.BorderInlineStartColor:
    case PropertyIdTag.BorderInlineEndColor:
    case PropertyIdTag.BorderInlineColor:
    case PropertyIdTag.BorderTopWidth:
    case PropertyIdTag.BorderBottomWidth:
    case PropertyIdTag.BorderLeftWidth:
    case PropertyIdTag.BorderRightWidth:
    case PropertyIdTag.BorderBlockStartWidth:
    case PropertyIdTag.BorderBlockEndWidth:
    case PropertyIdTag.BorderBlockWidth:
    case PropertyIdTag.BorderInlineStartWidth:
    case PropertyIdTag.BorderInlineEndWidth:
    case PropertyIdTag.BorderInlineWidth:
    case PropertyIdTag.BorderTopStyle:
    case PropertyIdTag.BorderBottomStyle:
    case PropertyIdTag.BorderLeftStyle:
    case PropertyIdTag.BorderRightStyle:
    case PropertyIdTag.BorderBlockStartStyle:
    case PropertyIdTag.BorderBlockEndStyle:
    case PropertyIdTag.BorderBlockStyle:
    case PropertyIdTag.BorderInlineStartStyle:
    case PropertyIdTag.BorderInlineEndStyle:
    case PropertyIdTag.BorderInlineStyle:
    case PropertyIdTag.BorderTop:
    case PropertyIdTag.BorderBottom:
    case PropertyIdTag.BorderLeft:
    case PropertyIdTag.BorderRight:
    case PropertyIdTag.BorderBlockStart:
    case PropertyIdTag.BorderBlockEnd:
    case PropertyIdTag.BorderInlineStart:
    case PropertyIdTag.BorderInlineEnd:
    case PropertyIdTag.BorderBlock:
    case PropertyIdTag.BorderInline:
    case PropertyIdTag.BorderWidth:
    case PropertyIdTag.BorderStyle:
    case PropertyIdTag.BorderColor:
    case PropertyIdTag.Border:
      return true;
    default:
      return false;
  }
}

class OfBorderSideWidth {
  static parse(input: Pinned<Parser>): BorderSideWidth {
    "use inline";
    return borderSideWidthParseParse(input);
  }

  static clone(self: BorderSideWidth): BorderSideWidth {
    "use inline";
    return borderSideWidthClone(self);
  }
}

class OfLineStyle {
  static parse(input: Pinned<Parser>): LineStyle {
    "use inline";
    return lineStyleParseParse(input);
  }

  static clone(self: LineStyle): LineStyle {
    "use inline";
    return self;
  }

  static default2(): LineStyle {
    "use inline";
    return lineStyleDefault();
  }

  static eq(self: LineStyle, other: LineStyle): boolean {
    "use inline";
    return lineStyleEqPartialEq(self, other);
  }

  static toCss(lineStyle: LineStyle, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return lineStyleToCssToCss(lineStyle, dest);
  }

  static ne(self: LineStyle, other: LineStyle): boolean {
    "use inline";
    return lineStyleNe(self, other);
  }
}

export function genericBorderToCssToCss_LineStyle10(
  genericBorder: GenericBorder<LineStyle, 10>,
  dest: Pinned<Printer>,
): true | ThrownPrintErr {
  return genericBorder.toCssToCss(dest, OfLineStyle);
}

export function genericBorderToCssToCss_LineStyle0(
  genericBorder: GenericBorder<LineStyle, 0>,
  dest: Pinned<Printer>,
): true | ThrownPrintErr {
  return genericBorder.toCssToCss(dest, OfLineStyle);
}

export function genericBorderToCssToCss_LineStyle2(
  genericBorder: GenericBorder<LineStyle, 2>,
  dest: Pinned<Printer>,
): true | ThrownPrintErr {
  return genericBorder.toCssToCss(dest, OfLineStyle);
}

export function genericBorderToCssToCss_LineStyle3(
  genericBorder: GenericBorder<LineStyle, 3>,
  dest: Pinned<Printer>,
): true | ThrownPrintErr {
  return genericBorder.toCssToCss(dest, OfLineStyle);
}

export function genericBorderToCssToCss_LineStyle1(
  genericBorder: GenericBorder<LineStyle, 1>,
  dest: Pinned<Printer>,
): true | ThrownPrintErr {
  return genericBorder.toCssToCss(dest, OfLineStyle);
}

export function genericBorderToCssToCss_LineStyle8(
  genericBorder: GenericBorder<LineStyle, 8>,
  dest: Pinned<Printer>,
): true | ThrownPrintErr {
  return genericBorder.toCssToCss(dest, OfLineStyle);
}

export function genericBorderToCssToCss_LineStyle4(
  genericBorder: GenericBorder<LineStyle, 4>,
  dest: Pinned<Printer>,
): true | ThrownPrintErr {
  return genericBorder.toCssToCss(dest, OfLineStyle);
}

export function genericBorderToCssToCss_LineStyle5(
  genericBorder: GenericBorder<LineStyle, 5>,
  dest: Pinned<Printer>,
): true | ThrownPrintErr {
  return genericBorder.toCssToCss(dest, OfLineStyle);
}

export function genericBorderToCssToCss_LineStyle9(
  genericBorder: GenericBorder<LineStyle, 9>,
  dest: Pinned<Printer>,
): true | ThrownPrintErr {
  return genericBorder.toCssToCss(dest, OfLineStyle);
}

export function genericBorderToCssToCss_LineStyle6(
  genericBorder: GenericBorder<LineStyle, 6>,
  dest: Pinned<Printer>,
): true | ThrownPrintErr {
  return genericBorder.toCssToCss(dest, OfLineStyle);
}

export function genericBorderToCssToCss_LineStyle7(
  genericBorder: GenericBorder<LineStyle, 7>,
  dest: Pinned<Printer>,
): true | ThrownPrintErr {
  return genericBorder.toCssToCss(dest, OfLineStyle);
}

export function genericBorderToCssToCss_OutlineStyle11(
  genericBorder: GenericBorder<OutlineStyle, 11>,
  dest: Pinned<Printer>,
): true | ThrownPrintErr {
  return genericBorder.toCssToCss(dest, OfOutlineStyle);
}

export function genericBorderParseWithOptions_LineStyle10(input: Pinned<Parser>, o: Pinned<ParserOptions>): GenericBorder<LineStyle, 10> {
  return GenericBorder.parseWithOptions(input, o, genericBorderParse_LineStyle10);
}

export function genericBorderParseWithOptions_LineStyle0(input: Pinned<Parser>, o: Pinned<ParserOptions>): GenericBorder<LineStyle, 0> {
  return GenericBorder.parseWithOptions(input, o, genericBorderParse_LineStyle0);
}

export function genericBorderParseWithOptions_LineStyle2(input: Pinned<Parser>, o: Pinned<ParserOptions>): GenericBorder<LineStyle, 2> {
  return GenericBorder.parseWithOptions(input, o, genericBorderParse_LineStyle2);
}

export function genericBorderParseWithOptions_LineStyle3(input: Pinned<Parser>, o: Pinned<ParserOptions>): GenericBorder<LineStyle, 3> {
  return GenericBorder.parseWithOptions(input, o, genericBorderParse_LineStyle3);
}

export function genericBorderParseWithOptions_LineStyle1(input: Pinned<Parser>, o: Pinned<ParserOptions>): GenericBorder<LineStyle, 1> {
  return GenericBorder.parseWithOptions(input, o, genericBorderParse_LineStyle1);
}

export function genericBorderParseWithOptions_LineStyle8(input: Pinned<Parser>, o: Pinned<ParserOptions>): GenericBorder<LineStyle, 8> {
  return GenericBorder.parseWithOptions(input, o, genericBorderParse_LineStyle8);
}

export function genericBorderParseWithOptions_LineStyle4(input: Pinned<Parser>, o: Pinned<ParserOptions>): GenericBorder<LineStyle, 4> {
  return GenericBorder.parseWithOptions(input, o, genericBorderParse_LineStyle4);
}

export function genericBorderParseWithOptions_LineStyle5(input: Pinned<Parser>, o: Pinned<ParserOptions>): GenericBorder<LineStyle, 5> {
  return GenericBorder.parseWithOptions(input, o, genericBorderParse_LineStyle5);
}

export function genericBorderParseWithOptions_LineStyle9(input: Pinned<Parser>, o: Pinned<ParserOptions>): GenericBorder<LineStyle, 9> {
  return GenericBorder.parseWithOptions(input, o, genericBorderParse_LineStyle9);
}

export function genericBorderParseWithOptions_LineStyle6(input: Pinned<Parser>, o: Pinned<ParserOptions>): GenericBorder<LineStyle, 6> {
  return GenericBorder.parseWithOptions(input, o, genericBorderParse_LineStyle6);
}

export function genericBorderParseWithOptions_LineStyle7(input: Pinned<Parser>, o: Pinned<ParserOptions>): GenericBorder<LineStyle, 7> {
  return GenericBorder.parseWithOptions(input, o, genericBorderParse_LineStyle7);
}

export function genericBorderParseWithOptions_OutlineStyle11(
  input: Pinned<Parser>,
  o: Pinned<ParserOptions>,
): GenericBorder<OutlineStyle, 11> {
  return GenericBorder.parseWithOptions(input, o, GenericBorder.parse_2);
}

export function genericBorderEql_LineStyle10(genericBorder: GenericBorder<LineStyle, 10>, other: GenericBorder<LineStyle, 10>): boolean {
  return genericBorder.eql(other, lineStyleEql);
}

export function genericBorderEql_LineStyle0(genericBorder: GenericBorder<LineStyle, 0>, other: GenericBorder<LineStyle, 0>): boolean {
  return genericBorder.eql(other, lineStyleEql);
}

export function genericBorderEql_LineStyle2(genericBorder: GenericBorder<LineStyle, 2>, other: GenericBorder<LineStyle, 2>): boolean {
  return genericBorder.eql(other, lineStyleEql);
}

export function genericBorderEql_LineStyle3(genericBorder: GenericBorder<LineStyle, 3>, other: GenericBorder<LineStyle, 3>): boolean {
  return genericBorder.eql(other, lineStyleEql);
}

export function genericBorderEql_LineStyle1(genericBorder: GenericBorder<LineStyle, 1>, other: GenericBorder<LineStyle, 1>): boolean {
  return genericBorder.eql(other, lineStyleEql);
}

export function genericBorderEql_LineStyle8(genericBorder: GenericBorder<LineStyle, 8>, other: GenericBorder<LineStyle, 8>): boolean {
  return genericBorder.eql(other, lineStyleEql);
}

export function genericBorderEql_LineStyle4(genericBorder: GenericBorder<LineStyle, 4>, other: GenericBorder<LineStyle, 4>): boolean {
  return genericBorder.eql(other, lineStyleEql);
}

export function genericBorderEql_LineStyle5(genericBorder: GenericBorder<LineStyle, 5>, other: GenericBorder<LineStyle, 5>): boolean {
  return genericBorder.eql(other, lineStyleEql);
}

export function genericBorderEql_LineStyle9(genericBorder: GenericBorder<LineStyle, 9>, other: GenericBorder<LineStyle, 9>): boolean {
  return genericBorder.eql(other, lineStyleEql);
}

export function genericBorderEql_LineStyle6(genericBorder: GenericBorder<LineStyle, 6>, other: GenericBorder<LineStyle, 6>): boolean {
  return genericBorder.eql(other, lineStyleEql);
}

export function genericBorderEql_LineStyle7(genericBorder: GenericBorder<LineStyle, 7>, other: GenericBorder<LineStyle, 7>): boolean {
  return genericBorder.eql(other, lineStyleEql);
}

export function genericBorderEql_OutlineStyle11(
  genericBorder: GenericBorder<OutlineStyle, 11>,
  other: GenericBorder<OutlineStyle, 11>,
): boolean {
  return genericBorder.eql(other, outlineStyleEql);
}

function genericBorderParse_LineStyle10(input: Pinned<Parser>): GenericBorder<LineStyle, 10> {
  return GenericBorder.parse<10>(input);
}

function genericBorderParse_LineStyle0(input: Pinned<Parser>): GenericBorder<LineStyle, 0> {
  return GenericBorder.parse<0>(input);
}

function genericBorderParse_LineStyle2(input: Pinned<Parser>): GenericBorder<LineStyle, 2> {
  return GenericBorder.parse<2>(input);
}

function genericBorderParse_LineStyle3(input: Pinned<Parser>): GenericBorder<LineStyle, 3> {
  return GenericBorder.parse<3>(input);
}

function genericBorderParse_LineStyle1(input: Pinned<Parser>): GenericBorder<LineStyle, 1> {
  return GenericBorder.parse<1>(input);
}

function genericBorderParse_LineStyle8(input: Pinned<Parser>): GenericBorder<LineStyle, 8> {
  return GenericBorder.parse<8>(input);
}

function genericBorderParse_LineStyle4(input: Pinned<Parser>): GenericBorder<LineStyle, 4> {
  return GenericBorder.parse<4>(input);
}

function genericBorderParse_LineStyle5(input: Pinned<Parser>): GenericBorder<LineStyle, 5> {
  return GenericBorder.parse<5>(input);
}

function genericBorderParse_LineStyle9(input: Pinned<Parser>): GenericBorder<LineStyle, 9> {
  return GenericBorder.parse<9>(input);
}

function genericBorderParse_LineStyle6(input: Pinned<Parser>): GenericBorder<LineStyle, 6> {
  return GenericBorder.parse<6>(input);
}

function genericBorderParse_LineStyle7(input: Pinned<Parser>): GenericBorder<LineStyle, 7> {
  return GenericBorder.parse<7>(input);
}

type AnyBorder = GenericBorder<LineStyle, 10>;

const enum Side {
  Top,
  Bottom,
  Left,
  Right,
  BlockStart,
  BlockEnd,
  InlineStart,
  InlineEnd,
  Block,
  Inline,
  All,
}

function widthAt(side: Side, value: BorderSideWidth): PropertyTableProperty {
  switch (side) {
    case Side.Top:
      return { kind: PropertyTablePropertyKind.BorderTopWidth, value };
    case Side.Bottom:
      return { kind: PropertyTablePropertyKind.BorderBottomWidth, value };
    case Side.Left:
      return { kind: PropertyTablePropertyKind.BorderLeftWidth, value };
    case Side.Right:
      return { kind: PropertyTablePropertyKind.BorderRightWidth, value };
    case Side.BlockStart:
      return { kind: PropertyTablePropertyKind.BorderBlockStartWidth, value };
    case Side.BlockEnd:
      return { kind: PropertyTablePropertyKind.BorderBlockEndWidth, value };
    case Side.InlineStart:
      return { kind: PropertyTablePropertyKind.BorderInlineStartWidth, value };
    case Side.InlineEnd:
      return { kind: PropertyTablePropertyKind.BorderInlineEndWidth, value };
    default:
      unreachable();
  }
}

function styleAt(side: Side, value: LineStyle): PropertyTableProperty {
  switch (side) {
    case Side.Top:
      return { kind: PropertyTablePropertyKind.BorderTopStyle, value };
    case Side.Bottom:
      return { kind: PropertyTablePropertyKind.BorderBottomStyle, value };
    case Side.Left:
      return { kind: PropertyTablePropertyKind.BorderLeftStyle, value };
    case Side.Right:
      return { kind: PropertyTablePropertyKind.BorderRightStyle, value };
    case Side.BlockStart:
      return { kind: PropertyTablePropertyKind.BorderBlockStartStyle, value };
    case Side.BlockEnd:
      return { kind: PropertyTablePropertyKind.BorderBlockEndStyle, value };
    case Side.InlineStart:
      return { kind: PropertyTablePropertyKind.BorderInlineStartStyle, value };
    case Side.InlineEnd:
      return { kind: PropertyTablePropertyKind.BorderInlineEndStyle, value };
    default:
      unreachable();
  }
}

function colorAt(side: Side, value: CssColor): PropertyTableProperty {
  switch (side) {
    case Side.Top:
      return { kind: PropertyTablePropertyKind.BorderTopColor, value };
    case Side.Bottom:
      return { kind: PropertyTablePropertyKind.BorderBottomColor, value };
    case Side.Left:
      return { kind: PropertyTablePropertyKind.BorderLeftColor, value };
    case Side.Right:
      return { kind: PropertyTablePropertyKind.BorderRightColor, value };
    case Side.BlockStart:
      return { kind: PropertyTablePropertyKind.BorderBlockStartColor, value };
    case Side.BlockEnd:
      return { kind: PropertyTablePropertyKind.BorderBlockEndColor, value };
    case Side.InlineStart:
      return { kind: PropertyTablePropertyKind.BorderInlineStartColor, value };
    case Side.InlineEnd:
      return { kind: PropertyTablePropertyKind.BorderInlineEndColor, value };
    default:
      unreachable();
  }
}

function borderAt(side: Side, value: AnyBorder): PropertyTableProperty {
  switch (side) {
    case Side.Top:
      return { kind: PropertyTablePropertyKind.BorderTop, value: value.cloneAs<0>() };
    case Side.Bottom:
      return { kind: PropertyTablePropertyKind.BorderBottom, value: value.cloneAs<2>() };
    case Side.Left:
      return { kind: PropertyTablePropertyKind.BorderLeft, value: value.cloneAs<3>() };
    case Side.Right:
      return { kind: PropertyTablePropertyKind.BorderRight, value: value.cloneAs<1>() };
    case Side.BlockStart:
      return { kind: PropertyTablePropertyKind.BorderBlockStart, value: value.cloneAs<4>() };
    case Side.BlockEnd:
      return { kind: PropertyTablePropertyKind.BorderBlockEnd, value: value.cloneAs<5>() };
    case Side.InlineStart:
      return { kind: PropertyTablePropertyKind.BorderInlineStart, value: value.cloneAs<6>() };
    case Side.InlineEnd:
      return { kind: PropertyTablePropertyKind.BorderInlineEnd, value: value.cloneAs<7>() };
    case Side.Block:
      return { kind: PropertyTablePropertyKind.BorderBlock, value: value.cloneAs<8>() };
    case Side.Inline:
      return { kind: PropertyTablePropertyKind.BorderInline, value: value.cloneAs<9>() };
    case Side.All:
      return { kind: PropertyTablePropertyKind.Border, value };
  }
}

function flagOf(property: PropertyTableProperty): BorderProperty {
  return borderPropertyTryFromPropertyId(propertyIdTag(propertyPropertyId(property)))!;
}

/** Writes the four physical or the four logical sides. */
class Flush implements Value {
  readonly logicalSupported: boolean;
  readonly logicalShorthandSupported: boolean;

  constructor(
    readonly handler: BorderHandler,
    readonly dest: Pinned<Vec<PropertyTableProperty>>,
    readonly ctx: Pinned<PropertyHandlerContext>,
    readonly isLogical: boolean,
    readonly blockStart: Pinned<BorderShorthand>,
    readonly blockEnd: Pinned<BorderShorthand>,
    readonly inlineStart: Pinned<BorderShorthand>,
    readonly inlineEnd: Pinned<BorderShorthand>,
  ) {
    this.logicalSupported = !ctx.shouldCompileLogical(Feature.LogicalBorders);
    this.logicalShorthandSupported = !ctx.shouldCompileLogical(Feature.LogicalBorderShorthand);
  }

  isFlushed(property: PropertyTableProperty): boolean {
    const flag = flagOf(property);
    return (this.handler.flushedProperties & flag) >>> 0 === flag;
  }

  push(property: PropertyTableProperty): void {
    this.handler.flushedProperties = (this.handler.flushedProperties | flagOf(property)) >>> 0;
    this.dest.push(property);
  }

  pushWithFallbacks<T>(
    value: T,
    fallbacksOf: (it: Ref<T>, targets: Pinned<Targets>) => Vec<T>,
    make: (it: T) => PropertyTableProperty,
  ): void {
    const ref = new Ref<T>(value);
    if (!this.isFlushed(make(value))) for (const it of pinned(fallbacksOf(ref, this.ctx.targets)).all()) this.dest.push(make(it));
    this.push(make(ref.value));
  }

  /** An inline side that the targets do not know depends on the direction of the text. */
  addsLogicalRule<T>(side: Side, value: T, make: (side: Side, value: T) => PropertyTableProperty, clone: (it: T) => T): boolean {
    if (this.logicalSupported) return false;
    if (side === Side.InlineStart) this.ctx.addLogicalRule(make(Side.Left, clone(value)), make(Side.Right, value));
    else if (side === Side.InlineEnd) this.ctx.addLogicalRule(make(Side.Right, clone(value)), make(Side.Left, value));
    else return false;
    return true;
  }

  supported(side: Side): Side {
    if (this.logicalSupported) return side;
    return side === Side.BlockStart ? Side.Top : side === Side.BlockEnd ? Side.Bottom : side;
  }

  width(side: Side, value: BorderSideWidth): void {
    if (this.addsLogicalRule(side, value, widthAt, borderSideWidthDeepClone)) return;
    this.push(widthAt(this.supported(side), value));
  }

  hasOneWidth(): boolean {
    const { blockStart, blockEnd, inlineStart, inlineEnd } = this;
    return (
      optionEql_BorderSideWidth2(blockStart.width, blockEnd.width) &&
      optionEql_BorderSideWidth2(inlineStart.width, inlineEnd.width) &&
      optionEql_BorderSideWidth2(inlineStart.width, blockStart.width)
    );
  }

  widthShorthand(): void {
    const { blockStart, blockEnd, inlineStart, inlineEnd } = this;
    const [top, right, bottom, left] = [blockStart.width, inlineEnd.width, blockEnd.width, inlineStart.width];
    if (top === null || right === null || bottom === null || left === null || (this.isLogical && !this.hasOneWidth())) return;
    blockStart.width = blockEnd.width = inlineStart.width = inlineEnd.width = null;
    this.push({ kind: PropertyTablePropertyKind.BorderWidth, value: new BorderWidth(top, right, bottom, left) });
  }

  widthPair(side: Side.Block | Side.Inline, start: BorderSideWidth, end: BorderSideWidth): void {
    if (side === Side.Block) this.push({ kind: PropertyTablePropertyKind.BorderBlockWidth, value: new BorderBlockWidth(start, end) });
    else this.push({ kind: PropertyTablePropertyKind.BorderInlineWidth, value: new BorderInlineWidth(start, end) });
  }

  style(side: Side, value: LineStyle): void {
    if (this.addsLogicalRule(side, value, styleAt, lineStyleDeepClone)) return;
    this.push(styleAt(this.supported(side), value));
  }

  hasOneStyle(): boolean {
    const { blockStart, blockEnd, inlineStart, inlineEnd } = this;
    return (
      optionEql_LineStyle2(blockStart.style, blockEnd.style) &&
      optionEql_LineStyle2(inlineStart.style, inlineEnd.style) &&
      optionEql_LineStyle2(inlineStart.style, blockStart.style)
    );
  }

  styleShorthand(): void {
    const { blockStart, blockEnd, inlineStart, inlineEnd } = this;
    const [top, right, bottom, left] = [blockStart.style, inlineEnd.style, blockEnd.style, inlineStart.style];
    if (top === null || right === null || bottom === null || left === null || (this.isLogical && !this.hasOneStyle())) return;
    blockStart.style = blockEnd.style = inlineStart.style = inlineEnd.style = null;
    this.push({ kind: PropertyTablePropertyKind.BorderStyle, value: new BorderStyle(top, right, bottom, left) });
  }

  stylePair(side: Side.Block | Side.Inline, start: LineStyle, end: LineStyle): void {
    if (side === Side.Block) this.push({ kind: PropertyTablePropertyKind.BorderBlockStyle, value: new BorderBlockStyle(start, end) });
    else this.push({ kind: PropertyTablePropertyKind.BorderInlineStyle, value: new BorderInlineStyle(start, end) });
  }

  color(side: Side, value: CssColor): void {
    if (this.addsLogicalRule(side, value, colorAt, cssColorDeepClone)) return;
    const at = this.supported(side);
    this.pushWithFallbacks(value, cssColorGetFallbacks, it => colorAt(at, it));
  }

  hasOneColor(): boolean {
    const { blockStart, blockEnd, inlineStart, inlineEnd } = this;
    return (
      optionEql_CssColor2(blockStart.color, blockEnd.color) &&
      optionEql_CssColor2(inlineStart.color, inlineEnd.color) &&
      optionEql_CssColor2(inlineStart.color, blockStart.color)
    );
  }

  colorShorthand(): void {
    const { blockStart, blockEnd, inlineStart, inlineEnd } = this;
    const [top, right, bottom, left] = [blockStart.color, inlineEnd.color, blockEnd.color, inlineStart.color];
    if (top === null || right === null || bottom === null || left === null || (this.isLogical && !this.hasOneColor())) return;
    blockStart.color = blockEnd.color = inlineStart.color = inlineEnd.color = null;
    const rect = pinned(new BorderColor(top, right, bottom, left));
    if (!this.isFlushed({ kind: PropertyTablePropertyKind.BorderColor, value: rect })) {
      for (const it of pinned(rect.getFallbacks(this.ctx.targets)).all())
        this.dest.push({ kind: PropertyTablePropertyKind.BorderColor, value: it.clone() });
    }
    this.push({ kind: PropertyTablePropertyKind.BorderColor, value: rect });
  }

  colorPair(side: Side.Block | Side.Inline, start: CssColor, end: CssColor): void {
    if (side === Side.Block)
      this.pushWithFallbacks(new BorderBlockColor(start, end), borderBlockColorGetFallbacks, value => ({
        kind: PropertyTablePropertyKind.BorderBlockColor,
        value,
      }));
    else
      this.pushWithFallbacks(new BorderInlineColor(start, end), borderInlineColorGetFallbacks, value => ({
        kind: PropertyTablePropertyKind.BorderInlineColor,
        value,
      }));
  }

  border(side: Side, from: Pinned<BorderShorthand>): void {
    const value = from.toBorder();
    if (this.addsLogicalRule(side, value, borderAt, it => it)) return;
    const at = this.supported(side);
    this.pushWithFallbacks(value, genericBorderGetFallbacks, it => borderAt(at, it));
  }

  logicalShorthands(side: Side.Block | Side.Inline, start: Pinned<BorderShorthand>, end: Pinned<BorderShorthand>): void {
    const [styleStart, styleEnd] = [start.style, end.style];
    if (styleStart !== null && styleEnd !== null) {
      start.style = end.style = null;
      this.stylePair(side, styleStart, styleEnd);
    }
    const [widthStart, widthEnd] = [start.width, end.width];
    if (widthStart !== null && widthEnd !== null) {
      start.width = end.width = null;
      this.widthPair(side, widthStart, widthEnd);
    }
    const [colorStart, colorEnd] = [start.color, end.color];
    if (colorStart !== null && colorEnd !== null) {
      start.color = end.color = null;
      this.colorPair(side, colorStart, colorEnd);
    }
  }

  /** If both values of an inline logical property are equal, then we can just convert them to physical properties. */
  equalInlineValues(): void {
    const { inlineStart, inlineEnd } = this;
    const [styleStart, styleEnd] = [inlineStart.style, inlineEnd.style];
    if (styleStart !== null && styleEnd !== null && optionEql_LineStyle2(styleStart, styleEnd)) {
      inlineStart.style = inlineEnd.style = null;
      this.style(Side.Left, styleStart);
      this.style(Side.Right, styleEnd);
    }
    const [widthStart, widthEnd] = [inlineStart.width, inlineEnd.width];
    if (widthStart !== null && widthEnd !== null && optionEql_BorderSideWidth2(widthStart, widthEnd)) {
      inlineStart.width = inlineEnd.width = null;
      this.width(Side.Left, widthStart);
      this.width(Side.Right, widthEnd);
    }
    const [colorStart, colorEnd] = [inlineStart.color, inlineEnd.color];
    if (colorStart !== null && colorEnd !== null && optionEql_CssColor2(colorStart, colorEnd)) {
      inlineStart.color = inlineEnd.color = null;
      this.color(Side.Left, colorStart);
      this.color(Side.Right, colorEnd);
    }
  }

  /** If only one of the sub-properties is different, only emit that. Otherwise, emit the full border value. */
  sideDiff(border: Pinned<BorderShorthand>, other: Pinned<BorderShorthand>, side: Side): void {
    const eqWidth = optionEql_BorderSideWidth2(border.width, other.width);
    const eqStyle = optionEql_LineStyle2(border.style, other.style);
    const eqColor = optionEql_CssColor2(border.color, other.color);
    if (eqWidth && eqStyle) this.color(side, cssColorDeepClone(other.color!));
    else if (eqWidth && eqColor) this.style(side, other.style!);
    else if (eqStyle && eqColor) this.width(side, borderSideWidthDeepClone(other.width!));
    else this.border(side, other);
  }

  /** Writes `border`, and returns true if one more shorthand has been enough for the other sides. */
  propDiff(border: Pinned<BorderShorthand>): boolean {
    this.border(Side.All, border);
    if (this.isLogical) return false;
    if (this.hasOneColor() && this.hasOneStyle()) this.widthShorthand();
    else if (this.hasOneWidth() && this.hasOneStyle()) this.colorShorthand();
    else if (this.hasOneWidth() && this.hasOneColor()) this.styleShorthand();
    else return false;
    return true;
  }

  side(side: Side, from: Pinned<BorderShorthand>): void {
    if (from.isValid()) return this.border(side, from);
    const { style, width, color } = from;
    if (style !== null) this.style(side, style);
    if (width !== null) this.width(side, borderSideWidthDeepClone(width));
    if (color !== null) this.color(side, cssColorDeepClone(color));
  }

  /** Tries the `border-inline` shorthands for what differs from the block sides. */
  inlineDiff(): boolean {
    const { blockStart, inlineStart, inlineEnd } = this;
    let diff = 0;
    if (!optionEql_BorderSideWidth2(inlineStart.width, blockStart.width) || !optionEql_BorderSideWidth2(inlineEnd.width, blockStart.width))
      diff++;
    if (!optionEql_LineStyle2(inlineStart.style, blockStart.style) || !optionEql_LineStyle2(inlineEnd.style, blockStart.style)) diff++;
    if (!optionEql_CssColor2(inlineStart.color, blockStart.color) || !optionEql_CssColor2(inlineEnd.color, blockStart.color)) diff++;
    if (diff === 1) {
      if (!optionEql_BorderSideWidth2(inlineStart.width, blockStart.width)) {
        this.widthPair(Side.Inline, borderSideWidthDeepClone(inlineStart.width!), borderSideWidthDeepClone(inlineEnd.width!));
        return true;
      }
      if (!optionEql_LineStyle2(inlineStart.style, blockStart.style)) {
        this.stylePair(Side.Inline, inlineStart.style!, inlineEnd.style!);
        return true;
      }
      if (!optionEql_CssColor2(inlineStart.color, blockStart.color)) {
        this.colorPair(Side.Inline, cssColorDeepClone(inlineStart.color!), cssColorDeepClone(inlineEnd.color!));
        return true;
      }
      return false;
    }
    if (diff === 0 || !inlineStart.eql(inlineEnd)) return false;
    this.border(Side.Inline, inlineStart);
    return true;
  }

  /** Both sides of a logical direction, which are the same. */
  both(from: Pinned<BorderShorthand>, shorthand: Side, start: Side, end: Side, physicalStart: Side, physicalEnd: Side): void {
    if (this.logicalSupported && this.logicalShorthandSupported) return this.border(shorthand, from);
    this.border(this.logicalSupported ? start : physicalStart, from);
    this.border(this.logicalSupported ? end : physicalEnd, from);
  }

  run(): void {
    const { blockStart, blockEnd, inlineStart, inlineEnd, isLogical } = this;
    const top = isLogical ? Side.BlockStart : Side.Top;
    const bottom = isLogical ? Side.BlockEnd : Side.Bottom;
    const left = isLogical ? Side.InlineStart : Side.Left;
    const right = isLogical ? Side.InlineEnd : Side.Right;
    const allValid = blockStart.isValid() && blockEnd.isValid() && inlineStart.isValid() && inlineEnd.isValid();
    if (allValid && this.handler.hasBorderShorthand) {
      const topEqBottom = blockStart.eql(blockEnd);
      const leftEqRight = inlineStart.eql(inlineEnd);
      const topEqLeft = blockStart.eql(inlineStart);
      const topEqRight = blockStart.eql(inlineEnd);
      const bottomEqLeft = blockEnd.eql(inlineStart);
      const bottomEqRight = blockEnd.eql(inlineEnd);
      if (topEqBottom && topEqLeft && topEqRight) {
        this.border(Side.All, blockStart);
      } else if (topEqBottom && topEqLeft) {
        this.border(Side.All, blockStart);
        this.sideDiff(blockStart, inlineEnd, right);
      } else if (topEqBottom && topEqRight) {
        this.border(Side.All, blockStart);
        this.sideDiff(blockStart, inlineStart, left);
      } else if (leftEqRight && bottomEqLeft) {
        this.border(Side.All, inlineStart);
        this.sideDiff(inlineStart, blockStart, top);
      } else if (leftEqRight && topEqLeft) {
        this.border(Side.All, inlineStart);
        this.sideDiff(inlineStart, blockEnd, bottom);
      } else if (topEqBottom) {
        if (this.propDiff(blockStart) || (isLogical && this.inlineDiff())) return;
        this.sideDiff(blockStart, inlineStart, left);
        this.sideDiff(blockStart, inlineEnd, right);
      } else if (leftEqRight) {
        if (this.propDiff(inlineStart)) return;
        // We know already that top != bottom, so no need to try to use border-block.
        this.sideDiff(inlineStart, blockStart, top);
        this.sideDiff(inlineStart, blockEnd, bottom);
      } else if (bottomEqRight) {
        if (this.propDiff(blockEnd)) return;
        this.sideDiff(blockEnd, blockStart, top);
        this.sideDiff(blockEnd, inlineStart, left);
      } else {
        if (this.propDiff(blockStart)) return;
        this.border(bottom, blockEnd);
        if (!topEqLeft) this.border(left, inlineStart);
        if (!topEqRight) this.border(right, inlineEnd);
      }
      return;
    }
    if (
      allValid &&
      !isLogical &&
      !(this.hasOneWidth() || this.hasOneStyle() || this.hasOneColor()) &&
      !(blockStart.eql(blockEnd) && inlineStart.eql(inlineEnd))
    ) {
      // Shorter than `border-style`, `border-width` and `border-color` of several values.
      this.border(top, blockStart);
      this.border(bottom, blockEnd);
      this.border(left, inlineStart);
      this.border(right, inlineEnd);
      return;
    }
    // Complete logical sides that differ are shorter as `border-block` and `border-inline`.
    if (!isLogical || !allValid || (blockStart.eql(blockEnd) && blockStart.eql(inlineStart) && blockStart.eql(inlineEnd))) {
      this.styleShorthand();
      this.widthShorthand();
      this.colorShorthand();
    }
    if (isLogical && blockStart.eql(blockEnd) && blockStart.isValid()) {
      this.both(blockStart, Side.Block, Side.BlockStart, Side.BlockEnd, Side.Top, Side.Bottom);
    } else {
      if (isLogical && this.logicalShorthandSupported && !blockStart.isValid() && !blockEnd.isValid())
        this.logicalShorthands(Side.Block, blockStart, blockEnd);
      this.side(top, blockStart);
      this.side(bottom, blockEnd);
    }
    if (isLogical && inlineStart.eql(inlineEnd) && inlineStart.isValid()) {
      this.both(inlineStart, Side.Inline, Side.InlineStart, Side.InlineEnd, Side.Left, Side.Right);
    } else {
      if (isLogical && !inlineStart.isValid() && !inlineEnd.isValid()) {
        if (this.logicalShorthandSupported) this.logicalShorthands(Side.Inline, inlineStart, inlineEnd);
        else this.equalInlineValues();
      }
      this.side(left, inlineStart);
      this.side(right, inlineEnd);
    }
  }
}
