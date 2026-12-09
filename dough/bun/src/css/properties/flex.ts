"use on demand";
"use among threads";
import { type Bytes, isTextInAnyCase } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { ThrownPrintErr } from "../../common/records.ts";
import type { PropertyHandlerContext } from "../context.ts";
import { EnumPropertyParse, EnumPropertyToCss, type Parser, type ParserOptions, toCss2 } from "../css-parser.ts";
import { ThrownParseErrorParserError, spareParseErrorParserError } from "../error.ts";
import { VENDOR_PREFIX_MOZ, VENDOR_PREFIX_MS, VENDOR_PREFIX_NONE, VENDOR_PREFIX_WEBKIT, type VendorPrefix } from "../index.ts";
import { Feature, featureIsFlex2009 } from "../prefixes.ts";
import type { Printer } from "../printer.ts";
import {
  type AlignContent,
  AlignContentKind,
  type AlignItems,
  AlignItemsKind,
  type AlignSelf,
  AlignSelfKind,
  ContentDistribution,
  ContentPosition,
  type JustifyContent,
  JustifyContentKind,
  SelfPosition,
} from "./align.ts";
import { type PropertyId, PropertyIdKind, type PropertyTableProperty, PropertyTablePropertyKind } from "./property-table.ts";
import {
  type LengthPercentageOrAuto,
  LengthPercentageOrAutoKind,
  cloneLengthPercentageOrAuto,
  equalsLengthPercentageOrAuto,
  lengthPercentageOrAutoParse,
  lengthPercentageOrAutoToCss,
  lengthValueIsZero,
} from "../values/length.ts";
import { cssNumberFnsParse, cssNumberFnsToCss } from "../values/number.ts";
import { DimensionPercentageKind, percentageIsZero } from "../values/percentage.ts";

/**
 * A value for the legacy (prefixed) [flex-item-align](https://www.w3.org/TR/2012/WD-css3-flexbox-20120322/#flex-align) property.
 * Equivalent to the `align-self` property in the standard syntax.
 * A value for the legacy (prefixed) [flex-item-align](https://www.w3.org/TR/2012/WD-css3-flexbox-20120322/#flex-align) property.
 * Equivalent to the `align-self` property in the standard syntax.
 */
export const enum FlexItemAlign {
  /** Equivalent to the value of `flex-align`. */
  Auto,
  /** The item is aligned to the start. */
  Start,
  /** The item is aligned to the end. */
  End,
  /** The item is centered. */
  Center,
  /** The item is aligned to the baseline. */
  Baseline,
  /** The item is stretched. */
  Stretch,
}

/**
 * A value for the legacy (prefixed) [flex-line-pack](https://www.w3.org/TR/2012/WD-css3-flexbox-20120322/#flex-line-pack) property.
 * Equivalent to the `align-content` property in the standard syntax.
 * A value for the legacy (prefixed) [flex-line-pack](https://www.w3.org/TR/2012/WD-css3-flexbox-20120322/#flex-line-pack) property.
 * Equivalent to the `align-content` property in the standard syntax.
 */
export const enum FlexLinePack {
  /** Content is aligned to the start. */
  Start,
  /** Content is aligned to the end. */
  End,
  /** Content is centered. */
  Center,
  /** Content is justified. */
  Justify,
  /** Content is distributed evenly, with half size spaces on either end. */
  Distribute,
  /** Content is stretched. */
  Stretch,
}

/**
 * A value for the [flex-direction](https://www.w3.org/TR/2018/CR-css-flexbox-1-20181119/#propdef-flex-direction) property.
 * A value for the [flex-direction](https://www.w3.org/TR/2018/CR-css-flexbox-1-20181119/#propdef-flex-direction) property.
 */
export const enum FlexDirection {
  /** Flex items are laid out in a row. */
  Row,
  /** Flex items are laid out in a row, and reversed. */
  RowReverse,
  /** Flex items are laid out in a column. */
  Column,
  /** Flex items are laid out in a column, and reversed. */
  ColumnReverse,
}

/**
 * A value for the [flex-wrap](https://www.w3.org/TR/2018/CR-css-flexbox-1-20181119/#flex-wrap-property) property.
 * A value for the [flex-wrap](https://www.w3.org/TR/2018/CR-css-flexbox-1-20181119/#flex-wrap-property) property.
 */
export const enum FlexWrap {
  /** The flex items do not wrap. */
  Nowrap,
  /** The flex items wrap. */
  Wrap,
  /** The flex items wrap, in reverse. */
  WrapReverse,
}

/**
 * A value for the legacy (prefixed) [box-orient](https://www.w3.org/TR/2009/WD-css3-flexbox-20090723/#orientation) property.
 * Partially equivalent to `flex-direction` in the standard syntax.
 * A value for the legacy (prefixed) [box-orient](https://www.w3.org/TR/2009/WD-css3-flexbox-20090723/#orientation) property.
 * Partially equivalent to `flex-direction` in the standard syntax.
 */
export const enum BoxOrient {
  /** Items are laid out horizontally. */
  Horizontal,
  /** Items are laid out vertically. */
  Vertical,
  /** Items are laid out along the inline axis, according to the writing direction. */
  InlineAxis,
  /** Items are laid out along the block axis, according to the writing direction. */
  BlockAxis,
}

/**
 * A value for the legacy (prefixed) [box-direction](https://www.w3.org/TR/2009/WD-css3-flexbox-20090723/#displayorder) property.
 * Partially equivalent to the `flex-direction` property in the standard syntax.
 */
export const enum BoxDirection {
  /** Items flow in the natural direction. */
  Normal,
  /** Items flow in the reverse direction. */
  Reverse,
}

/**
 * A value for the legacy (prefixed) [box-align](https://www.w3.org/TR/2009/WD-css3-flexbox-20090723/#alignment) property.
 * Equivalent to the `align-items` property in the standard syntax.
 * A value for the legacy (prefixed) [box-align](https://www.w3.org/TR/2009/WD-css3-flexbox-20090723/#alignment) property.
 * Equivalent to the `align-items` property in the standard syntax.
 */
export const enum BoxAlign {
  /** Items are aligned to the start. */
  Start,
  /** Items are aligned to the end. */
  End,
  /** Items are centered. */
  Center,
  /** Items are aligned to the baseline. */
  Baseline,
  /** Items are stretched. */
  Stretch,
}

/**
 * A value for the legacy (prefixed) [box-pack](https://www.w3.org/TR/2009/WD-css3-flexbox-20090723/#packing) property.
 * Equivalent to the `justify-content` property in the standard syntax.
 * A value for the legacy (prefixed) [box-pack](https://www.w3.org/TR/2009/WD-css3-flexbox-20090723/#packing) property.
 * Equivalent to the `justify-content` property in the standard syntax.
 */
export const enum BoxPack {
  /** Items are justified to the start. */
  Start,
  /** Items are justified to the end. */
  End,
  /** Items are centered. */
  Center,
  /** Items are justified to the start and end. */
  Justify,
}

/**
 * A value for the legacy (prefixed) [box-lines](https://www.w3.org/TR/2009/WD-css3-flexbox-20090723/#multiple) property.
 * Equivalent to the `flex-wrap` property in the standard syntax.
 * A value for the legacy (prefixed) [box-lines](https://www.w3.org/TR/2009/WD-css3-flexbox-20090723/#multiple) property.
 * Equivalent to the `flex-wrap` property in the standard syntax.
 */
export const enum BoxLines {
  /** Items are laid out in a single line. */
  Single,
  /** Items may wrap into multiple lines. */
  Multiple,
}

/**
 * A value for the legacy (prefixed) [flex-pack](https://www.w3.org/TR/2012/WD-css3-flexbox-20120322/#flex-pack) property.
 * Equivalent to the `justify-content` property in the standard syntax.
 * A value for the legacy (prefixed) [flex-pack](https://www.w3.org/TR/2012/WD-css3-flexbox-20120322/#flex-pack) property.
 * Equivalent to the `justify-content` property in the standard syntax.
 */
export const enum FlexPack {
  /** Items are justified to the start. */
  Start,
  /** Items are justified to the end. */
  End,
  /** Items are centered. */
  Center,
  /** Items are justified to the start and end. */
  Justify,
  /** Items are distributed evenly, with half size spaces on either end. */
  Distribute,
}

function flexDirectionFromAsciiCaseInsensitive(ident: Bytes): FlexDirection | null {
  return keywords20GetAsciiCaseInsensitive(ident);
}

function flexDirectionParse(input: Pinned<Parser>): FlexDirection {
  return EnumPropertyParse<FlexDirection>(input, flexDirectionFromAsciiCaseInsensitive);
}

export function flexDirectionParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): FlexDirection {
  return EnumPropertyParse<FlexDirection>(input, flexDirectionFromAsciiCaseInsensitive);
}

function flexDirectionToCss(self: FlexDirection, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<FlexDirection>(self, dest, strFromFlexDirection);
}

export function flexDirectionToCssToCss(self: FlexDirection, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<FlexDirection>(self, dest, strFromFlexDirection);
}

function strFromFlexDirection(v: FlexDirection): string {
  "use inline";
  switch (v) {
    case FlexDirection.Row:
      return "row";
    case FlexDirection.RowReverse:
      return "row-reverse";
    case FlexDirection.Column:
      return "column";
    default:
      return "column-reverse";
  }
}

function flexDirectionTo2009(self: FlexDirection): [BoxOrient, BoxDirection] {
  switch (self) {
    case FlexDirection.Row:
      return [BoxOrient.Horizontal, BoxDirection.Normal];
    case FlexDirection.Column:
      return [BoxOrient.Vertical, BoxDirection.Normal];
    case FlexDirection.RowReverse:
      return [BoxOrient.Horizontal, BoxDirection.Reverse];
    default:
      return [BoxOrient.Vertical, BoxDirection.Reverse];
  }
}

function flexWrapFromAsciiCaseInsensitive(ident: Bytes): FlexWrap | null {
  return keywords21GetAsciiCaseInsensitive(ident);
}

function flexWrapParse(input: Pinned<Parser>): FlexWrap {
  return EnumPropertyParse<FlexWrap>(input, flexWrapFromAsciiCaseInsensitive);
}

export function flexWrapParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): FlexWrap {
  return EnumPropertyParse<FlexWrap>(input, flexWrapFromAsciiCaseInsensitive);
}

function flexWrapToCss(self: FlexWrap, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<FlexWrap>(self, dest, strFromFlexWrap);
}

export function flexWrapToCssToCss(self: FlexWrap, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<FlexWrap>(self, dest, strFromFlexWrap);
}

function strFromFlexWrap(v: FlexWrap): string {
  "use inline";
  switch (v) {
    case FlexWrap.Nowrap:
      return "nowrap";
    case FlexWrap.Wrap:
      return "wrap";
    default:
      return "wrap-reverse";
  }
}

/** A value for the [flex-flow](https://www.w3.org/TR/2018/CR-css-flexbox-1-20181119/#flex-flow-property) shorthand property. */
export class FlexFlow implements Value {
  constructor(
    /** The direction that flex items flow. */
    readonly direction: FlexDirection,
    /** How the flex items wrap. */
    readonly wrap: FlexWrap,
  ) {}

  equals(flexFlow: FlexFlow): boolean {
    return this.direction === flexFlow.direction && this.wrap === flexFlow.wrap;
  }

  static parse(input: Pinned<Parser>): FlexFlow {
    let direction: FlexDirection | null = null;
    let wrap: FlexWrap | null = null;
    for (;;) {
      if (direction === null) {
        const result = caught(
          () => input.tryParse<FlexDirection>(flexDirectionParse),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        if (!(result instanceof ThrownParseErrorParserError)) {
          direction = result;
          continue;
        }
      }
      if (wrap === null) {
        const result = caught(() => input.tryParse<FlexWrap>(flexWrapParse), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!(result instanceof ThrownParseErrorParserError)) {
          wrap = result;
          continue;
        }
      }
      break;
    }
    return new FlexFlow(direction ?? FlexDirection.Row, wrap ?? FlexWrap.Nowrap);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    let needsSpace: boolean = false;
    if (this.direction !== FlexDirection.Row || this.wrap === FlexWrap.Nowrap) {
      const result = flexDirectionToCss(this.direction, dest);
      if (result instanceof ThrownPrintErr) return result;
      needsSpace = true;
    }
    if (this.wrap !== FlexWrap.Nowrap) {
      if (needsSpace) {
        const result = dest.writeStrString(" ");
        if (result instanceof ThrownPrintErr) return result;
      }
      const result = flexWrapToCss(this.wrap, dest);
      if (result instanceof ThrownPrintErr) return result;
    }
    return true;
  }

  deepClone(): FlexFlow {
    return this;
  }

  eql(other: FlexFlow): boolean {
    return this.equals(other);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): FlexFlow {
    return FlexFlow.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

/**
 * A value for the [flex](https://www.w3.org/TR/2018/CR-css-flexbox-1-20181119/#flex-property) shorthand property.
 * A value for the [flex](https://www.w3.org/TR/2018/CR-css-flexbox-1-20181119/#flex-property) shorthand property.
 */
export class Flex implements Value {
  constructor(
    /** The flex grow factor. */
    readonly grow: f32,
    /** The flex shrink factor. */
    readonly shrink: f32,
    /** The flex basis. */
    readonly basis: LengthPercentageOrAuto,
  ) {}

  clone(): Flex {
    return new Flex(this.grow, this.shrink, cloneLengthPercentageOrAuto(this.basis));
  }

  equals(flex: Flex): boolean {
    return this.grow === flex.grow && this.shrink === flex.shrink && equalsLengthPercentageOrAuto(this.basis, flex.basis);
  }

  static parse(input: Pinned<Parser>): Flex {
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
    if (!(result instanceof ThrownParseErrorParserError)) {
      return new Flex(Math.fround(0), Math.fround(0), { kind: LengthPercentageOrAutoKind.Auto });
    }
    let grow: f32 | null = null;
    let shrink: f32 | null = null;
    let basis: LengthPercentageOrAuto | null = null;
    for (;;) {
      if (grow === null) {
        const result = caught(() => input.tryParse<f32>(cssNumberFnsParse), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!(result instanceof ThrownParseErrorParserError)) {
          grow = result;
          try {
            shrink = input.tryParse<f32>(cssNumberFnsParse);
          } catch (e) {
            if (!(e instanceof ThrownParseErrorParserError)) throw e;
            spareParseErrorParserError(e);
            shrink = null;
          }
          continue;
        }
      }
      if (basis === null) {
        const result = caught(
          () => input.tryParse<LengthPercentageOrAuto>(lengthPercentageOrAutoParse),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        if (!(result instanceof ThrownParseErrorParserError)) {
          basis = result;
          continue;
        }
      }
      break;
    }
    return new Flex(
      grow ?? Math.fround(1),
      shrink ?? Math.fround(1),
      basis ?? {
        kind: LengthPercentageOrAutoKind.Length,
        value: { kind: DimensionPercentageKind.Percentage, value: Math.fround(0) },
      },
    );
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    if (this.grow === Math.fround(0) && this.shrink === Math.fround(0) && this.basis.kind === LengthPercentageOrAutoKind.Auto) {
      return dest.writeStrString("none");
    }
    // If the basis is unitless 0, we must write all three components to disambiguate.
    // If the basis is 0%, we can omit the basis.
    const basis = this.basis;
    let basisKind: ZeroKind;
    if (basis.kind === LengthPercentageOrAutoKind.Length) {
      const lp = basis.value;
      if (lp.kind === DimensionPercentageKind.Dimension && lengthValueIsZero(lp.value)) {
        basisKind = ZeroKind.Length;
      } else {
        if (lp.kind === DimensionPercentageKind.Percentage && percentageIsZero(lp.value)) basisKind = ZeroKind.Percentage;
        else basisKind = ZeroKind.NonZero;
      }
    } else {
      basisKind = ZeroKind.NonZero;
    }
    if (this.grow !== Math.fround(1) || this.shrink !== Math.fround(1) || basisKind !== ZeroKind.NonZero) {
      const result = cssNumberFnsToCss(this.grow, dest);
      if (result instanceof ThrownPrintErr) return result;
      if (this.shrink !== Math.fround(1) || basisKind === ZeroKind.Length) {
        const writeStrString = dest.writeStrString(" ");
        if (writeStrString instanceof ThrownPrintErr) return writeStrString;
        const css = cssNumberFnsToCss(this.shrink, dest);
        if (css instanceof ThrownPrintErr) return css;
      }
    }
    if (basisKind !== ZeroKind.Percentage) {
      if (this.grow !== Math.fround(1) || this.shrink !== Math.fround(1) || basisKind === ZeroKind.Length) {
        const result = dest.writeStrString(" ");
        if (result instanceof ThrownPrintErr) return result;
      }
      const result = lengthPercentageOrAutoToCss(this.basis, dest);
      if (result instanceof ThrownPrintErr) return result;
    }
    return true;
  }

  deepClone(): Flex {
    return this.clone();
  }

  eql(other: Flex): boolean {
    return this.equals(other);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): Flex {
    return Flex.parse(input);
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
function keywords20GetAsciiCaseInsensitive(key: Bytes): FlexDirection | null {
  if (isTextInAnyCase(key, "row")) return FlexDirection.Row;
  if (isTextInAnyCase(key, "row-reverse")) return FlexDirection.RowReverse;
  if (isTextInAnyCase(key, "column")) return FlexDirection.Column;
  if (isTextInAnyCase(key, "column-reverse")) return FlexDirection.ColumnReverse;
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords21GetAsciiCaseInsensitive(key: Bytes): FlexWrap | null {
  if (isTextInAnyCase(key, "nowrap")) return FlexWrap.Nowrap;
  if (isTextInAnyCase(key, "wrap")) return FlexWrap.Wrap;
  if (isTextInAnyCase(key, "wrap-reverse")) return FlexWrap.WrapReverse;
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords22GetAsciiCaseInsensitive(key: Bytes): BoxOrient | null {
  if (isTextInAnyCase(key, "horizontal")) return BoxOrient.Horizontal;
  if (isTextInAnyCase(key, "block-axis")) return BoxOrient.BlockAxis;
  if (isTextInAnyCase(key, "vertical")) return BoxOrient.Vertical;
  if (isTextInAnyCase(key, "inline-axis")) return BoxOrient.InlineAxis;
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords23GetAsciiCaseInsensitive(key: Bytes): BoxDirection | null {
  if (isTextInAnyCase(key, "normal")) return BoxDirection.Normal;
  if (isTextInAnyCase(key, "reverse")) return BoxDirection.Reverse;
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords24GetAsciiCaseInsensitive(key: Bytes): BoxAlign | null {
  switch (key.length) {
    case 3:
      if (isTextInAnyCase(key, "end")) return BoxAlign.End;
      break;
    case 5:
      if (isTextInAnyCase(key, "start")) return BoxAlign.Start;
      break;
    case 6:
      if (isTextInAnyCase(key, "center")) return BoxAlign.Center;
      break;
    case 7:
      if (isTextInAnyCase(key, "stretch")) return BoxAlign.Stretch;
      break;
    case 8:
      if (isTextInAnyCase(key, "baseline")) return BoxAlign.Baseline;
      break;
  }
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords25GetAsciiCaseInsensitive(key: Bytes): BoxPack | null {
  if (isTextInAnyCase(key, "start")) return BoxPack.Start;
  if (isTextInAnyCase(key, "end")) return BoxPack.End;
  if (isTextInAnyCase(key, "center")) return BoxPack.Center;
  if (isTextInAnyCase(key, "justify")) return BoxPack.Justify;
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords26GetAsciiCaseInsensitive(key: Bytes): BoxLines | null {
  if (isTextInAnyCase(key, "single")) return BoxLines.Single;
  if (isTextInAnyCase(key, "multiple")) return BoxLines.Multiple;
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords27GetAsciiCaseInsensitive(key: Bytes): FlexPack | null {
  switch (key.length) {
    case 3:
      if (isTextInAnyCase(key, "end")) return FlexPack.End;
      break;
    case 5:
      if (isTextInAnyCase(key, "start")) return FlexPack.Start;
      break;
    case 6:
      if (isTextInAnyCase(key, "center")) return FlexPack.Center;
      break;
    case 7:
      if (isTextInAnyCase(key, "justify")) return FlexPack.Justify;
      break;
    case 10:
      if (isTextInAnyCase(key, "distribute")) return FlexPack.Distribute;
      break;
  }
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords28GetAsciiCaseInsensitive(key: Bytes): FlexItemAlign | null {
  switch (key.length) {
    case 3:
      if (isTextInAnyCase(key, "end")) return FlexItemAlign.End;
      break;
    case 4:
      if (isTextInAnyCase(key, "auto")) return FlexItemAlign.Auto;
      break;
    case 5:
      if (isTextInAnyCase(key, "start")) return FlexItemAlign.Start;
      break;
    case 6:
      if (isTextInAnyCase(key, "center")) return FlexItemAlign.Center;
      break;
    case 7:
      if (isTextInAnyCase(key, "stretch")) return FlexItemAlign.Stretch;
      break;
    case 8:
      if (isTextInAnyCase(key, "baseline")) return FlexItemAlign.Baseline;
      break;
  }
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords29GetAsciiCaseInsensitive(key: Bytes): FlexLinePack | null {
  switch (key.length) {
    case 3:
      if (isTextInAnyCase(key, "end")) return FlexLinePack.End;
      break;
    case 5:
      if (isTextInAnyCase(key, "start")) return FlexLinePack.Start;
      break;
    case 6:
      if (isTextInAnyCase(key, "center")) return FlexLinePack.Center;
      break;
    case 7:
      if (isTextInAnyCase(key, "justify")) return FlexLinePack.Justify;
      if (isTextInAnyCase(key, "stretch")) return FlexLinePack.Stretch;
      break;
    case 10:
      if (isTextInAnyCase(key, "distribute")) return FlexLinePack.Distribute;
      break;
  }
  return null;
}

const enum ZeroKind {
  NonZero,
  Length,
  Percentage,
}

function boxOrientFromAsciiCaseInsensitive(ident: Bytes): BoxOrient | null {
  return keywords22GetAsciiCaseInsensitive(ident);
}

export function boxOrientParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): BoxOrient {
  return EnumPropertyParse<BoxOrient>(input, boxOrientFromAsciiCaseInsensitive);
}

export function boxOrientToCss(self: BoxOrient, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<BoxOrient>(self, dest, strFromBoxOrient);
}

function strFromBoxOrient(v: BoxOrient): string {
  "use inline";
  switch (v) {
    case BoxOrient.Horizontal:
      return "horizontal";
    case BoxOrient.Vertical:
      return "vertical";
    case BoxOrient.InlineAxis:
      return "inline-axis";
    default:
      return "block-axis";
  }
}

function boxDirectionFromAsciiCaseInsensitive(ident: Bytes): BoxDirection | null {
  return keywords23GetAsciiCaseInsensitive(ident);
}

export function boxDirectionParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): BoxDirection {
  return EnumPropertyParse<BoxDirection>(input, boxDirectionFromAsciiCaseInsensitive);
}

export function boxDirectionToCss(self: BoxDirection, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return toCss2(self, dest, strFromBoxDirection);
}

function strFromBoxDirection(v: BoxDirection): string {
  "use inline";
  if (v === BoxDirection.Normal) return "normal";
  return "reverse";
}

function boxAlignFromAsciiCaseInsensitive(ident: Bytes): BoxAlign | null {
  return keywords24GetAsciiCaseInsensitive(ident);
}

export function boxAlignParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): BoxAlign {
  return EnumPropertyParse<BoxAlign>(input, boxAlignFromAsciiCaseInsensitive);
}

export function boxAlignToCss(self: BoxAlign, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<BoxAlign>(self, dest, strFromBoxAlign);
}

function strFromBoxAlign(v: BoxAlign): string {
  "use inline";
  switch (v) {
    case BoxAlign.Start:
      return "start";
    case BoxAlign.End:
      return "end";
    case BoxAlign.Center:
      return "center";
    case BoxAlign.Baseline:
      return "baseline";
    default:
      return "stretch";
  }
}

export function boxAlignFromStandard(align: AlignItems): BoxAlign | null {
  if (align.kind === AlignItemsKind.SelfPosition) {
    const sp = align.value;
    if (sp.overflow === null) {
      switch (sp.value) {
        case SelfPosition.Start:
        case SelfPosition.FlexStart:
          return BoxAlign.Start;
        case SelfPosition.End:
        case SelfPosition.FlexEnd:
          return BoxAlign.End;
        case SelfPosition.Center:
          return BoxAlign.Center;
        default:
          return null;
      }
    } else {
      return null;
    }
  } else {
    if (align.kind === AlignItemsKind.Stretch) return BoxAlign.Stretch;
    return null;
  }
}

function boxPackFromAsciiCaseInsensitive(ident: Bytes): BoxPack | null {
  return keywords25GetAsciiCaseInsensitive(ident);
}

export function boxPackParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): BoxPack {
  return EnumPropertyParse<BoxPack>(input, boxPackFromAsciiCaseInsensitive);
}

export function boxPackToCss(self: BoxPack, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<BoxPack>(self, dest, strFromBoxPack);
}

function strFromBoxPack(v: BoxPack): string {
  "use inline";
  switch (v) {
    case BoxPack.Start:
      return "start";
    case BoxPack.End:
      return "end";
    case BoxPack.Center:
      return "center";
    default:
      return "justify";
  }
}

export function boxPackFromStandard(justify: JustifyContent): BoxPack | null {
  if (justify.kind === JustifyContentKind.ContentDistribution) {
    if (justify.value === ContentDistribution.SpaceBetween) return BoxPack.Justify;
    return null;
  }
  if (justify.kind === JustifyContentKind.ContentPosition) {
    const cp = justify.value;
    if (cp.overflow === null) {
      switch (cp.value) {
        case ContentPosition.Start:
        case ContentPosition.FlexStart:
          return BoxPack.Start;
        case ContentPosition.End:
        case ContentPosition.FlexEnd:
          return BoxPack.End;
        default:
          return BoxPack.Center;
      }
    } else {
      return null;
    }
  } else {
    return null;
  }
}

function boxLinesFromAsciiCaseInsensitive(ident: Bytes): BoxLines | null {
  return keywords26GetAsciiCaseInsensitive(ident);
}

export function boxLinesParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): BoxLines {
  return EnumPropertyParse<BoxLines>(input, boxLinesFromAsciiCaseInsensitive);
}

export function boxLinesToCss(self: BoxLines, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return toCss2(self, dest, strFromBoxLines);
}

function strFromBoxLines(v: BoxLines): string {
  "use inline";
  if (v === BoxLines.Single) return "single";
  return "multiple";
}

function boxLinesFromStandard(wrap: FlexWrap): BoxLines | null {
  "use inline";
  if (wrap === FlexWrap.Nowrap) return BoxLines.Single;
  if (wrap === FlexWrap.Wrap) return BoxLines.Multiple;
  return null;
}

function flexPackFromAsciiCaseInsensitive(ident: Bytes): FlexPack | null {
  return keywords27GetAsciiCaseInsensitive(ident);
}

export function flexPackParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): FlexPack {
  return EnumPropertyParse<FlexPack>(input, flexPackFromAsciiCaseInsensitive);
}

export function flexPackToCss(self: FlexPack, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<FlexPack>(self, dest, strFromFlexPack);
}

function strFromFlexPack(v: FlexPack): string {
  "use inline";
  switch (v) {
    case FlexPack.Start:
      return "start";
    case FlexPack.End:
      return "end";
    case FlexPack.Center:
      return "center";
    case FlexPack.Justify:
      return "justify";
    default:
      return "distribute";
  }
}

export function flexPackFromStandard(justify: JustifyContent): FlexPack | null {
  if (justify.kind === JustifyContentKind.ContentDistribution) {
    const cd = justify.value;
    if (cd === ContentDistribution.SpaceBetween) return FlexPack.Justify;
    if (cd === ContentDistribution.SpaceAround) return FlexPack.Distribute;
    return null;
  }
  if (justify.kind === JustifyContentKind.ContentPosition) {
    const cp = justify.value;
    if (cp.overflow === null) {
      switch (cp.value) {
        case ContentPosition.Start:
        case ContentPosition.FlexStart:
          return FlexPack.Start;
        case ContentPosition.End:
        case ContentPosition.FlexEnd:
          return FlexPack.End;
        default:
          return FlexPack.Center;
      }
    } else {
      return null;
    }
  } else {
    return null;
  }
}

function flexItemAlignFromAsciiCaseInsensitive(ident: Bytes): FlexItemAlign | null {
  return keywords28GetAsciiCaseInsensitive(ident);
}

export function flexItemAlignParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): FlexItemAlign {
  return EnumPropertyParse<FlexItemAlign>(input, flexItemAlignFromAsciiCaseInsensitive);
}

export function flexItemAlignToCss(self: FlexItemAlign, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<FlexItemAlign>(self, dest, strFromFlexItemAlign);
}

function strFromFlexItemAlign(v: FlexItemAlign): string {
  "use inline";
  switch (v) {
    case FlexItemAlign.Auto:
      return "auto";
    case FlexItemAlign.Start:
      return "start";
    case FlexItemAlign.End:
      return "end";
    case FlexItemAlign.Center:
      return "center";
    case FlexItemAlign.Baseline:
      return "baseline";
    default:
      return "stretch";
  }
}

export function flexItemAlignFromStandard(justify: AlignSelf): FlexItemAlign | null {
  switch (justify.kind) {
    case AlignSelfKind.Auto:
      return FlexItemAlign.Auto;
    case AlignSelfKind.Stretch:
      return FlexItemAlign.Stretch;
    case AlignSelfKind.SelfPosition: {
      const sp = justify.value;
      if (sp.overflow === null) {
        switch (sp.value) {
          case SelfPosition.Start:
          case SelfPosition.FlexStart:
            return FlexItemAlign.Start;
          case SelfPosition.End:
          case SelfPosition.FlexEnd:
            return FlexItemAlign.End;
          case SelfPosition.Center:
            return FlexItemAlign.Center;
          default:
            return null;
        }
      } else {
        return null;
      }
      break;
    }
    default:
      return null;
  }
}

function flexLinePackFromAsciiCaseInsensitive(ident: Bytes): FlexLinePack | null {
  return keywords29GetAsciiCaseInsensitive(ident);
}

export function flexLinePackParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): FlexLinePack {
  return EnumPropertyParse<FlexLinePack>(input, flexLinePackFromAsciiCaseInsensitive);
}

export function flexLinePackToCss(self: FlexLinePack, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<FlexLinePack>(self, dest, strFromFlexLinePack);
}

function strFromFlexLinePack(v: FlexLinePack): string {
  "use inline";
  switch (v) {
    case FlexLinePack.Start:
      return "start";
    case FlexLinePack.End:
      return "end";
    case FlexLinePack.Center:
      return "center";
    case FlexLinePack.Justify:
      return "justify";
    case FlexLinePack.Distribute:
      return "distribute";
    default:
      return "stretch";
  }
}

export function flexLinePackFromStandard(justify: AlignContent): FlexLinePack | null {
  if (justify.kind === AlignContentKind.ContentDistribution) {
    switch (justify.value) {
      case ContentDistribution.SpaceBetween:
        return FlexLinePack.Justify;
      case ContentDistribution.SpaceAround:
        return FlexLinePack.Distribute;
      case ContentDistribution.Stretch:
        return FlexLinePack.Stretch;
      default:
        return null;
    }
  } else if (justify.kind === AlignContentKind.ContentPosition) {
    const cp = justify.value;
    if (cp.overflow === null) {
      switch (cp.value) {
        case ContentPosition.Start:
        case ContentPosition.FlexStart:
          return FlexLinePack.Start;
        case ContentPosition.End:
        case ContentPosition.FlexEnd:
          return FlexLinePack.End;
        default:
          return FlexLinePack.Center;
      }
    } else {
      return null;
    }
  } else {
    return null;
  }
}

export class FlexHandler implements Value {
  constructor(
    /** The flex-direction property value and vendor prefix */
    public direction: [FlexDirection, VendorPrefix] | null,
    /** The box-orient property value and vendor prefix (legacy) */
    public boxOrient: [BoxOrient, VendorPrefix] | null,
    /** The box-direction property value and vendor prefix (legacy) */
    public boxDirection: [BoxDirection, VendorPrefix] | null,
    /** The flex-wrap property value and vendor prefix */
    public wrap: [FlexWrap, VendorPrefix] | null,
    /** The box-lines property value and vendor prefix (legacy) */
    public boxLines: [BoxLines, VendorPrefix] | null,
    /** The flex-grow property value and vendor prefix */
    public grow: [f32, VendorPrefix] | null,
    /** The box-flex property value and vendor prefix (legacy) */
    public boxFlex: [f32, VendorPrefix] | null,
    /** The flex-positive property value and vendor prefix (legacy) */
    public flexPositive: [f32, VendorPrefix] | null,
    /** The flex-shrink property value and vendor prefix */
    public shrink: [f32, VendorPrefix] | null,
    /** The flex-negative property value and vendor prefix (legacy) */
    public flexNegative: [f32, VendorPrefix] | null,
    /** The flex-basis property value and vendor prefix */
    public basis: [LengthPercentageOrAuto, VendorPrefix] | null,
    /** The preferred-size property value and vendor prefix (legacy) */
    public preferredSize: [LengthPercentageOrAuto, VendorPrefix] | null,
    /** The order property value and vendor prefix */
    public order: [i32, VendorPrefix] | null,
    /** The box-ordinal-group property value and vendor prefix (legacy) */
    public boxOrdinalGroup: [i32, VendorPrefix] | null,
    /** The flex-order property value and vendor prefix (legacy) */
    public flexOrder: [i32, VendorPrefix] | null,
    /** Whether any flex-related properties have been set */
    public hasAny: boolean,
  ) {}

  static default(): FlexHandler {
    "use inline";
    return new FlexHandler(
      /* direction */ null,
      /* boxOrient */ null,
      /* boxDirection */ null,
      /* wrap */ null,
      /* boxLines */ null,
      /* grow */ null,
      /* boxFlex */ null,
      /* flexPositive */ null,
      /* shrink */ null,
      /* flexNegative */ null,
      /* basis */ null,
      /* preferredSize */ null,
      /* order */ null,
      /* boxOrdinalGroup */ null,
      /* flexOrder */ null,
      /* hasAny */ false,
    );
  }

  handleProperty(
    this: Pinned<FlexHandler>,
    property: PropertyTableProperty,
    dest: Pinned<Vec<PropertyTableProperty>>,
    context: Pinned<PropertyHandlerContext>,
  ): boolean {
    switch (property.kind) {
      case PropertyTablePropertyKind.FlexDirection: {
        const val = property.value;
        // `display: -webkit-box` reads these two: drop them only if `flush` adds its own.
        const browsers = context.targets.browsers;
        if (browsers !== null && featureIsFlex2009(browsers)) {
          this.boxDirection = null as [BoxDirection, u8] | null;
          this.boxOrient = null as [BoxOrient, u8] | null;
        }
        const field = this.direction;
        if (field !== null && field[0] !== val[0] && (field[1] & val[1]) !== val[1]) this.flush(dest, context);
        const field2 = this.direction;
        if (field2 !== null) {
          this.direction = [val[0], this.direction![1]];
          this.direction = [this.direction[0], this.direction[1] | val[1]];
        } else {
          this.direction = [val[0], val[1]];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.BoxOrient: {
        const val = property.value;
        const field = this.boxOrient;
        if (field !== null && field[0] !== val[0] && (field[1] & val[1]) !== val[1]) this.flush(dest, context);
        const field2 = this.boxOrient;
        if (field2 !== null) {
          this.boxOrient = [val[0], this.boxOrient![1]];
          this.boxOrient = [this.boxOrient[0], this.boxOrient[1] | val[1]];
        } else {
          this.boxOrient = [val[0], val[1]];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.BoxDirection: {
        const val = property.value;
        const field = this.boxDirection;
        if (field !== null && field[0] !== val[0] && (field[1] & val[1]) !== val[1]) this.flush(dest, context);
        const field2 = this.boxDirection;
        if (field2 !== null) {
          this.boxDirection = [val[0], this.boxDirection![1]];
          this.boxDirection = [this.boxDirection[0], this.boxDirection[1] | val[1]];
        } else {
          this.boxDirection = [val[0], val[1]];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.FlexWrap: {
        const val = property.value;
        if (context.targets.browsers !== null) this.boxLines = null as [BoxLines, u8] | null;
        const field = this.wrap;
        if (field !== null && field[0] !== val[0] && (field[1] & val[1]) !== val[1]) this.flush(dest, context);
        const field2 = this.wrap;
        if (field2 !== null) {
          this.wrap = [val[0], this.wrap![1]];
          this.wrap = [this.wrap[0], this.wrap[1] | val[1]];
        } else {
          this.wrap = [val[0], val[1]];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.BoxLines: {
        const val = property.value;
        const field = this.boxLines;
        if (field !== null && field[0] !== val[0] && (field[1] & val[1]) !== val[1]) this.flush(dest, context);
        const field2 = this.boxLines;
        if (field2 !== null) {
          this.boxLines = [val[0], this.boxLines![1]];
          this.boxLines = [this.boxLines[0], this.boxLines[1] | val[1]];
        } else {
          this.boxLines = [val[0], val[1]];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.FlexFlow: {
        const val = property.value;
        const browsers = context.targets.browsers;
        if (browsers !== null && featureIsFlex2009(browsers)) {
          this.boxDirection = null;
          this.boxOrient = null;
        }
        const field = this.direction;
        if (field !== null && field[0] !== val[0].direction && (field[1] & val[1]) !== val[1]) this.flush(dest, context);
        const field2 = this.direction;
        if (field2 !== null) {
          this.direction = [val[0].direction, this.direction![1]];
          this.direction = [this.direction[0], this.direction[1] | val[1]];
        } else {
          this.direction = [val[0].direction, val[1]];
          this.hasAny = true;
        }
        const field3 = this.wrap;
        if (field3 !== null && field3[0] !== val[0].wrap && (field3[1] & val[1]) !== val[1]) this.flush(dest, context);
        const field4 = this.wrap;
        if (field4 !== null) {
          this.wrap = [val[0].wrap, this.wrap![1]];
          this.wrap = [this.wrap[0], this.wrap[1] | val[1]];
        } else {
          this.wrap = [val[0].wrap, val[1]];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.FlexGrow: {
        const val = property.value;
        if (context.targets.browsers !== null) {
          this.boxFlex = null as [f32, u8] | null;
          this.flexPositive = null as [f32, u8] | null;
        }
        const field = this.grow;
        if (field !== null && field[0] !== val[0] && (field[1] & val[1]) !== val[1]) this.flush(dest, context);
        const field2 = this.grow;
        if (field2 !== null) {
          this.grow = [val[0], this.grow![1]];
          this.grow = [this.grow[0], this.grow[1] | val[1]];
        } else {
          this.grow = [val[0], val[1]];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.BoxFlex: {
        const val = property.value;
        const field = this.boxFlex;
        if (field !== null && field[0] !== val[0] && (field[1] & val[1]) !== val[1]) this.flush(dest, context);
        const field2 = this.boxFlex;
        if (field2 !== null) {
          this.boxFlex = [val[0], this.boxFlex![1]];
          this.boxFlex = [this.boxFlex[0], this.boxFlex[1] | val[1]];
        } else {
          this.boxFlex = [val[0], val[1]];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.FlexPositive: {
        const val = property.value;
        const field = this.flexPositive;
        if (field !== null && field[0] !== val[0] && (field[1] & val[1]) !== val[1]) this.flush(dest, context);
        const field2 = this.flexPositive;
        if (field2 !== null) {
          this.flexPositive = [val[0], this.flexPositive![1]];
          this.flexPositive = [this.flexPositive[0], this.flexPositive[1] | val[1]];
        } else {
          this.flexPositive = [val[0], val[1]];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.FlexShrink: {
        const val = property.value;
        if (context.targets.browsers !== null) this.flexNegative = null as [f32, u8] | null;
        const field = this.shrink;
        if (field !== null && field[0] !== val[0] && (field[1] & val[1]) !== val[1]) this.flush(dest, context);
        const field2 = this.shrink;
        if (field2 !== null) {
          this.shrink = [val[0], this.shrink![1]];
          this.shrink = [this.shrink[0], this.shrink[1] | val[1]];
        } else {
          this.shrink = [val[0], val[1]];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.FlexNegative: {
        const val = property.value;
        const field = this.flexNegative;
        if (field !== null && field[0] !== val[0] && (field[1] & val[1]) !== val[1]) this.flush(dest, context);
        const field2 = this.flexNegative;
        if (field2 !== null) {
          this.flexNegative = [val[0], this.flexNegative![1]];
          this.flexNegative = [this.flexNegative[0], this.flexNegative[1] | val[1]];
        } else {
          this.flexNegative = [val[0], val[1]];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.FlexBasis: {
        const val = property.value;
        if (context.targets.browsers !== null) this.preferredSize = null as [LengthPercentageOrAuto, u8] | null;
        const field = this.basis;
        if (field !== null && !equalsLengthPercentageOrAuto(field[0], val[0]) && (field[1] & val[1]) !== val[1]) this.flush(dest, context);
        const field2 = this.basis;
        if (field2 !== null) {
          this.basis = [cloneLengthPercentageOrAuto(val[0]), this.basis![1]];
          this.basis = [this.basis[0], this.basis[1] | val[1]];
        } else {
          this.basis = [cloneLengthPercentageOrAuto(val[0]), val[1]];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.FlexPreferredSize: {
        const val = property.value;
        const field = this.preferredSize;
        if (field !== null && !equalsLengthPercentageOrAuto(field[0], val[0]) && (field[1] & val[1]) !== val[1]) this.flush(dest, context);
        const field2 = this.preferredSize;
        if (field2 !== null) {
          this.preferredSize = [cloneLengthPercentageOrAuto(val[0]), this.preferredSize![1]];
          this.preferredSize = [this.preferredSize[0], this.preferredSize[1] | val[1]];
        } else {
          this.preferredSize = [cloneLengthPercentageOrAuto(val[0]), val[1]];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.Flex: {
        const val = property.value;
        if (context.targets.browsers !== null) {
          this.boxFlex = null;
          this.flexPositive = null;
          this.flexNegative = null;
          this.preferredSize = null;
        }
        const field = this.grow;
        if (field !== null && field[0] !== val[0].grow && (field[1] & val[1]) !== val[1]) this.flush(dest, context);
        const field2 = this.shrink;
        if (field2 !== null && field2[0] !== val[0].shrink && (field2[1] & val[1]) !== val[1]) this.flush(dest, context);
        const field3 = this.basis;
        if (field3 !== null && !equalsLengthPercentageOrAuto(field3[0], val[0].basis) && (field3[1] & val[1]) !== val[1])
          this.flush(dest, context);
        const field4 = this.grow;
        if (field4 !== null && field4[0] !== val[0].grow && (field4[1] & val[1]) !== val[1]) this.flush(dest, context);
        const field5 = this.grow;
        if (field5 !== null) {
          this.grow = [val[0].grow, this.grow![1]];
          this.grow = [this.grow[0], this.grow[1] | val[1]];
        } else {
          this.grow = [val[0].grow, val[1]];
          this.hasAny = true;
        }
        const field6 = this.shrink;
        if (field6 !== null && field6[0] !== val[0].shrink && (field6[1] & val[1]) !== val[1]) this.flush(dest, context);
        const field7 = this.shrink;
        if (field7 !== null) {
          this.shrink = [val[0].shrink, this.shrink![1]];
          this.shrink = [this.shrink[0], this.shrink[1] | val[1]];
        } else {
          this.shrink = [val[0].shrink, val[1]];
          this.hasAny = true;
        }
        const field8 = this.basis;
        if (field8 !== null && !equalsLengthPercentageOrAuto(field8[0], val[0].basis) && (field8[1] & val[1]) !== val[1])
          this.flush(dest, context);
        const field9 = this.basis;
        if (field9 !== null) {
          this.basis = [cloneLengthPercentageOrAuto(val[0].basis), this.basis![1]];
          this.basis = [this.basis[0], this.basis[1] | val[1]];
        } else {
          this.basis = [cloneLengthPercentageOrAuto(val[0].basis), val[1]];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.Order: {
        const val = property.value;
        if (context.targets.browsers !== null) {
          this.boxOrdinalGroup = null as [i32, u8] | null;
          this.flexOrder = null as [i32, u8] | null;
        }
        const field = this.order;
        if (field !== null && field[0] !== val[0] && (field[1] & val[1]) !== val[1]) this.flush(dest, context);
        const field2 = this.order;
        if (field2 !== null) {
          this.order = [val[0], this.order![1]];
          this.order = [this.order[0], this.order[1] | val[1]];
        } else {
          this.order = [val[0], val[1]];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.BoxOrdinalGroup: {
        const val = property.value;
        const field = this.boxOrdinalGroup;
        if (field !== null && field[0] !== val[0] && (field[1] & val[1]) !== val[1]) this.flush(dest, context);
        const field2 = this.boxOrdinalGroup;
        if (field2 !== null) {
          this.boxOrdinalGroup = [val[0], this.boxOrdinalGroup![1]];
          this.boxOrdinalGroup = [this.boxOrdinalGroup[0], this.boxOrdinalGroup[1] | val[1]];
        } else {
          this.boxOrdinalGroup = [val[0], val[1]];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.FlexOrder: {
        const val = property.value;
        // If two vendor prefixes for the same property have different
        // values, we need to flush what we have immediately to preserve order.
        const field = this.flexOrder;
        if (field !== null && field[0] !== val[0] && (field[1] & val[1]) !== val[1]) this.flush(dest, context);
        // Otherwise, update the value and add the prefix
        // Every payload here is `Clone` (Copy enums / f32 / i32 /
        // LengthPercentageOrAuto), so `.clone()` suffices.
        const field2 = this.flexOrder;
        if (field2 !== null) {
          this.flexOrder = [val[0], this.flexOrder![1]];
          this.flexOrder = [this.flexOrder[0], this.flexOrder[1] | val[1]];
        } else {
          this.flexOrder = [val[0], val[1]];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.Unparsed: {
        const val = property.value;
        if (FlexHandler.isFlexProperty(val.propertyId)) {
          this.flush(dest, context);
          // `Property` has no blanket `deepClone` yet; reconstruct from the matched payload.
          dest.push({ kind: PropertyTablePropertyKind.Unparsed, value: pinned(val.deepClone()) });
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

  finalize(this: Pinned<FlexHandler>, dest: Pinned<Vec<PropertyTableProperty>>, context: Pinned<PropertyHandlerContext>): void {
    this.flush(dest, context);
  }

  flush(this: Pinned<FlexHandler>, dest: Pinned<Vec<PropertyTableProperty>>, context: Pinned<PropertyHandlerContext>): void {
    if (!this.hasAny) return;
    this.hasAny = false;
    const old = this.direction;
    this.direction = null;
    let direction = old;
    const oldWrap = this.wrap;
    this.wrap = null;
    let wrap = oldWrap;
    const oldGrow = this.grow;
    this.grow = null;
    let grow = oldGrow;
    const oldShrink = this.shrink;
    this.shrink = null;
    let shrink = oldShrink;
    const oldBasis = this.basis;
    this.basis = null;
    let basis = oldBasis;
    const oldBoxOrient = this.boxOrient;
    this.boxOrient = null;
    let boxOrient = oldBoxOrient;
    const oldBoxDirection = this.boxDirection;
    this.boxDirection = null;
    let boxDirection = oldBoxDirection;
    const oldBoxFlex = this.boxFlex;
    this.boxFlex = null;
    let boxFlex = oldBoxFlex;
    const oldBoxOrdinalGroup = this.boxOrdinalGroup;
    this.boxOrdinalGroup = null;
    let boxOrdinalGroup = oldBoxOrdinalGroup;
    const old10 = this.boxLines;
    this.boxLines = null;
    let boxLines = old10;
    const old11 = this.flexPositive;
    this.flexPositive = null;
    let flexPositive = old11;
    const old12 = this.flexNegative;
    this.flexNegative = null;
    let flexNegative = old12;
    const old13 = this.preferredSize;
    this.preferredSize = null;
    let preferredSize = old13;
    const old14 = this.order;
    this.order = null;
    let order = old14;
    const old15 = this.flexOrder;
    this.flexOrder = null;
    let flexOrder = old15;
    const value = boxOrient;
    boxOrient = null;
    if (value !== null) {
      const [val, prefix] = value;
      if (prefix !== 0) dest.push({ kind: PropertyTablePropertyKind.BoxOrient, value: [val, prefix] });
    }
    const value2 = boxDirection;
    boxDirection = null;
    if (value2 !== null) {
      const [val, prefix] = value2;
      if (prefix !== 0) dest.push({ kind: PropertyTablePropertyKind.BoxDirection, value: [val, prefix] });
    }
    const value3 = boxOrdinalGroup;
    boxOrdinalGroup = null;
    if (value3 !== null) {
      const [val, prefix] = value3;
      if (prefix !== 0) dest.push({ kind: PropertyTablePropertyKind.BoxOrdinalGroup, value: [val, prefix] });
    }
    const value4 = boxFlex;
    boxFlex = null;
    if (value4 !== null) {
      const [val, prefix] = value4;
      if (prefix !== 0) dest.push({ kind: PropertyTablePropertyKind.BoxFlex, value: [val, prefix] });
    }
    const value5 = boxLines;
    boxLines = null;
    if (value5 !== null) {
      const [val, prefix] = value5;
      if (prefix !== 0) dest.push({ kind: PropertyTablePropertyKind.BoxLines, value: [val, prefix] });
    }
    const value6 = flexPositive;
    flexPositive = null;
    if (value6 !== null) {
      const [val, prefix] = value6;
      if (prefix !== 0) dest.push({ kind: PropertyTablePropertyKind.FlexPositive, value: [val, prefix] });
    }
    const value7 = flexNegative;
    flexNegative = null;
    if (value7 !== null) {
      const [val, prefix] = value7;
      if (prefix !== 0) dest.push({ kind: PropertyTablePropertyKind.FlexNegative, value: [val, prefix] });
    }
    const value8 = preferredSize;
    preferredSize = null;
    if (value8 !== null) {
      const [val, prefix] = value8;
      if (prefix !== 0) dest.push({ kind: PropertyTablePropertyKind.FlexPreferredSize, value: [val, prefix] });
    }
    const value9 = flexOrder;
    flexOrder = null;
    if (value9 !== null) {
      const [val, prefix] = value9;
      // No prefix: the value is dropped here.
      if (prefix !== 0) dest.push({ kind: PropertyTablePropertyKind.FlexOrder, value: [val, prefix] });
    }
    // Legacy properties. These are only set if the final standard properties were unset.
    const val = direction;
    if (val !== null) {
      const dir = val[0];
      // The `prop_2009 = None` arms pass a no-op closure for the 2009 block.
      // That block has no side effects other than invoking the body (it only
      // reads `prefix`/`targets` into locals), so running it with a no-op
      // body is behaviorally identical to skipping it.
      const targets = context.targets.browsers;
      if (targets !== null) {
        const prefixes = context.targets.prefixes(VENDOR_PREFIX_NONE, Feature.FlexDirection);
        let prefixes2009: VendorPrefix = 0;
        if (featureIsFlex2009(targets)) prefixes2009 |= VENDOR_PREFIX_WEBKIT;
        if ((prefixes & VENDOR_PREFIX_MOZ) === VENDOR_PREFIX_MOZ) prefixes2009 |= VENDOR_PREFIX_MOZ;
        if (prefixes2009 !== 0) {
          const [orient, newdir]: [BoxOrient, BoxDirection] = flexDirectionTo2009(dir);
          dest.push({ kind: PropertyTablePropertyKind.BoxOrient, value: [orient, prefixes2009] });
          dest.push({ kind: PropertyTablePropertyKind.BoxDirection, value: [newdir, prefixes2009] });
        }
      }
    }
    const dirVal = direction;
    const wrapVal = wrap;
    if (dirVal !== null && wrapVal !== null) {
      const dir = direction![0];
      const wrapinner = wrap![0];
      const intersection = direction![1] & wrap![1];
      if (intersection !== 0) {
        let prefix: VendorPrefix = context.targets.prefixes(intersection, Feature.FlexFlow);
        // Firefox only implemented the 2009 spec prefixed.
        prefix &= ~VENDOR_PREFIX_MOZ & 255;
        dest.push({ kind: PropertyTablePropertyKind.FlexFlow, value: [new FlexFlow(dir, wrapinner), prefix] });
        direction = [direction![0], direction![1] & (~intersection & 255)];
        wrap = [wrap![0], wrap![1] & (~intersection & 255)];
      }
    }
    // prop_2009 = None
    const value10 = direction;
    direction = null;
    if (value10 !== null) {
      const val = value10[0];
      let prefix: VendorPrefix = value10[1];
      if (prefix !== 0) {
        prefix = context.targets.prefixes(prefix, Feature.FlexDirection);
        if ((prefix & VENDOR_PREFIX_NONE) === VENDOR_PREFIX_NONE) {
          const targets = context.targets.browsers;
          if (targets !== null) {
            let prefixes2009: VendorPrefix = 0;
            if (featureIsFlex2009(targets)) prefixes2009 |= VENDOR_PREFIX_WEBKIT;
            if ((prefix & VENDOR_PREFIX_MOZ) === VENDOR_PREFIX_MOZ) prefixes2009 |= VENDOR_PREFIX_MOZ;
          }
        }
        prefix &= ~VENDOR_PREFIX_MOZ & 255;
        dest.push({ kind: PropertyTablePropertyKind.FlexDirection, value: [val, prefix] });
      }
    }
    // prop_2012 = None, prop_2009 = Some(Type, Variant)
    const value11 = wrap;
    wrap = null;
    if (value11 !== null) {
      const val = value11[0];
      let prefix: VendorPrefix = value11[1];
      if (prefix !== 0) {
        prefix = context.targets.prefixes(prefix, Feature.FlexWrap);
        if ((prefix & VENDOR_PREFIX_NONE) === VENDOR_PREFIX_NONE) {
          const targets = context.targets.browsers;
          if (targets !== null) {
            let prefixes2009: VendorPrefix = 0;
            if (featureIsFlex2009(targets)) prefixes2009 |= VENDOR_PREFIX_WEBKIT;
            if ((prefix & VENDOR_PREFIX_MOZ) === VENDOR_PREFIX_MOZ) prefixes2009 |= VENDOR_PREFIX_MOZ;
            if (prefixes2009 !== 0) {
              const s = boxLinesFromStandard(val);
              if (s !== null) dest.push({ kind: PropertyTablePropertyKind.BoxLines, value: [s, prefixes2009] });
            }
          }
        }
        prefix &= ~VENDOR_PREFIX_MOZ & 255;
        dest.push({ kind: PropertyTablePropertyKind.FlexWrap, value: [val, prefix] });
      }
    }
    const targets = context.targets.browsers;
    if (targets !== null && grow !== null) {
      const g = grow[0];
      const prefixes = context.targets.prefixes(VENDOR_PREFIX_NONE, Feature.FlexGrow);
      let prefixes2009: VendorPrefix = 0;
      if (featureIsFlex2009(targets)) prefixes2009 |= VENDOR_PREFIX_WEBKIT;
      if ((prefixes & VENDOR_PREFIX_MOZ) === VENDOR_PREFIX_MOZ) prefixes2009 |= VENDOR_PREFIX_MOZ;
      if (prefixes2009 !== 0) dest.push({ kind: PropertyTablePropertyKind.BoxFlex, value: [g, prefixes2009] });
    }
    const gVal = grow;
    const sVal = shrink;
    const bVal = basis;
    if (gVal !== null && sVal !== null && bVal !== null) {
      const g = grow![0];
      const s = shrink![0];
      const b = cloneLengthPercentageOrAuto(basis![0]);
      const intersection = grow![1] & (shrink![1] & basis![1]);
      if (intersection !== 0) {
        let prefix: VendorPrefix = context.targets.prefixes(intersection, Feature.Flex);
        // Firefox only implemented the 2009 spec prefixed.
        prefix &= ~VENDOR_PREFIX_MOZ & 255;
        dest.push({ kind: PropertyTablePropertyKind.Flex, value: [new Flex(g, s, b), prefix] });
        grow = [grow![0], grow![1] & (~intersection & 255)];
        shrink = [shrink![0], shrink![1] & (~intersection & 255)];
        basis = [basis![0], basis![1] & (~intersection & 255)];
      }
    }
    const value12 = grow;
    grow = null;
    if (value12 !== null) {
      const val = value12[0];
      let prefix: VendorPrefix = value12[1];
      if (prefix !== 0) {
        prefix = context.targets.prefixes(prefix, Feature.FlexGrow);
        if ((prefix & VENDOR_PREFIX_NONE) === VENDOR_PREFIX_NONE) {
          const targets = context.targets.browsers;
          if (targets !== null) {
            let prefixes2009: VendorPrefix = 0;
            if (featureIsFlex2009(targets)) prefixes2009 |= VENDOR_PREFIX_WEBKIT;
            if ((prefix & VENDOR_PREFIX_MOZ) === VENDOR_PREFIX_MOZ) prefixes2009 |= VENDOR_PREFIX_MOZ;
          }
        }
        let ms: boolean = true;
        if ((prefix & VENDOR_PREFIX_MS) === VENDOR_PREFIX_MS) {
          dest.push({ kind: PropertyTablePropertyKind.FlexPositive, value: [val, VENDOR_PREFIX_MS] });
          ms = false;
        }
        if (!ms) prefix &= ~VENDOR_PREFIX_MS & 255;
        prefix &= ~VENDOR_PREFIX_MOZ & 255;
        dest.push({ kind: PropertyTablePropertyKind.FlexGrow, value: [val, prefix] });
      }
    }
    const value13 = shrink;
    shrink = null;
    if (value13 !== null) {
      const val = value13[0];
      let prefix: VendorPrefix = value13[1];
      if (prefix !== 0) {
        prefix = context.targets.prefixes(prefix, Feature.FlexShrink);
        if ((prefix & VENDOR_PREFIX_NONE) === VENDOR_PREFIX_NONE) {
          const targets = context.targets.browsers;
          if (targets !== null) {
            let prefixes2009: VendorPrefix = 0;
            if (featureIsFlex2009(targets)) prefixes2009 |= VENDOR_PREFIX_WEBKIT;
            if ((prefix & VENDOR_PREFIX_MOZ) === VENDOR_PREFIX_MOZ) prefixes2009 |= VENDOR_PREFIX_MOZ;
          }
        }
        let ms: boolean = true;
        if ((prefix & VENDOR_PREFIX_MS) === VENDOR_PREFIX_MS) {
          dest.push({ kind: PropertyTablePropertyKind.FlexNegative, value: [val, VENDOR_PREFIX_MS] });
          ms = false;
        }
        if (!ms) prefix &= ~VENDOR_PREFIX_MS & 255;
        prefix &= ~VENDOR_PREFIX_MOZ & 255;
        dest.push({ kind: PropertyTablePropertyKind.FlexShrink, value: [val, prefix] });
      }
    }
    // prop_2012 = Some, prop_2009 = None
    const value14 = basis;
    basis = null;
    if (value14 !== null) {
      const val = value14[0];
      let prefix: VendorPrefix = value14[1];
      if (prefix !== 0) {
        prefix = context.targets.prefixes(prefix, Feature.FlexBasis);
        if ((prefix & VENDOR_PREFIX_NONE) === VENDOR_PREFIX_NONE) {
          const targets = context.targets.browsers;
          if (targets !== null) {
            let prefixes2009: VendorPrefix = 0;
            if (featureIsFlex2009(targets)) prefixes2009 |= VENDOR_PREFIX_WEBKIT;
            if ((prefix & VENDOR_PREFIX_MOZ) === VENDOR_PREFIX_MOZ) prefixes2009 |= VENDOR_PREFIX_MOZ;
          }
        }
        const val2 = cloneLengthPercentageOrAuto(val);
        let ms: boolean = true;
        if ((prefix & VENDOR_PREFIX_MS) === VENDOR_PREFIX_MS) {
          dest.push({ kind: PropertyTablePropertyKind.FlexPreferredSize, value: [val2, VENDOR_PREFIX_MS] });
          ms = false;
        }
        if (!ms) prefix &= ~VENDOR_PREFIX_MS & 255;
        prefix &= ~VENDOR_PREFIX_MOZ & 255;
        dest.push({ kind: PropertyTablePropertyKind.FlexBasis, value: [val, prefix] });
      }
    }
    // prop_2012 = Some, prop_2009 = BoxOrdinalGroup special case
    const value15 = order;
    order = null;
    if (value15 !== null) {
      const val = value15[0];
      let prefix: VendorPrefix = value15[1];
      if (prefix !== 0) {
        prefix = context.targets.prefixes(prefix, Feature.Order);
        // 2009 block
        if ((prefix & VENDOR_PREFIX_NONE) === VENDOR_PREFIX_NONE) {
          // 2009 spec, implemented by webkit and firefox
          const targets = context.targets.browsers;
          if (targets !== null) {
            let prefixes2009: VendorPrefix = 0;
            if (featureIsFlex2009(targets)) prefixes2009 |= VENDOR_PREFIX_WEBKIT;
            if ((prefix & VENDOR_PREFIX_MOZ) === VENDOR_PREFIX_MOZ) prefixes2009 = prefixes2009 | VENDOR_PREFIX_MOZ;
            if (prefixes2009 !== 0) {
              const s = val as i32 | null;
              if (s !== null) dest.push({ kind: PropertyTablePropertyKind.BoxOrdinalGroup, value: [s, prefixes2009] });
            }
          }
        }
        // 2012 block
        let ms: boolean = true;
        if ((prefix & VENDOR_PREFIX_MS) === VENDOR_PREFIX_MS) {
          dest.push({ kind: PropertyTablePropertyKind.FlexOrder, value: [val, VENDOR_PREFIX_MS] });
          ms = false;
        }
        if (!ms) prefix = prefix & (~VENDOR_PREFIX_MS & 255);
        // Firefox only implemented the 2009 spec prefixed.
        prefix = prefix & (~VENDOR_PREFIX_MOZ & 255);
        dest.push({ kind: PropertyTablePropertyKind.Order, value: [val, prefix] });
      }
    }
  }

  static isFlexProperty(propertyId: PropertyId): boolean {
    switch (propertyId.kind) {
      case PropertyIdKind.FlexDirection:
      case PropertyIdKind.BoxOrient:
      case PropertyIdKind.BoxDirection:
      case PropertyIdKind.FlexWrap:
      case PropertyIdKind.BoxLines:
      case PropertyIdKind.FlexFlow:
      case PropertyIdKind.FlexGrow:
      case PropertyIdKind.BoxFlex:
      case PropertyIdKind.FlexPositive:
      case PropertyIdKind.FlexShrink:
      case PropertyIdKind.FlexNegative:
      case PropertyIdKind.FlexBasis:
      case PropertyIdKind.FlexPreferredSize:
      case PropertyIdKind.Flex:
      case PropertyIdKind.Order:
      case PropertyIdKind.BoxOrdinalGroup:
      case PropertyIdKind.FlexOrder:
        return true;
      default:
        return false;
    }
  }
}
