"use on demand";
"use among threads";
import { type Bytes, isTextInAnyCase } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { eqlCaseInsensitiveAsciiCheckLength } from "../../bun-core/index.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { Feature as CssCompatFeature } from "../compat.ts";
import type { PropertyHandlerContext } from "../context.ts";
import { CssTokenKind, EnumPropertyParse, EnumPropertyToCss, type Parser, type ParserOptions, toCss2 } from "../css-parser.ts";
import { ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import { VENDOR_PREFIX_MOZ, VENDOR_PREFIX_MS, VENDOR_PREFIX_NONE, VENDOR_PREFIX_WEBKIT, type VendorPrefix } from "../index.ts";
import { Feature as CssPrefixesFeature, featureIsFlex2009 } from "../prefixes.ts";
import type { Printer } from "../printer.ts";
import {
  type BoxAlign,
  type BoxPack,
  type FlexItemAlign,
  type FlexLinePack,
  type FlexPack,
  boxAlignFromStandard,
  boxPackFromStandard,
  flexItemAlignFromStandard,
  flexLinePackFromStandard,
  flexPackFromStandard,
} from "./flex.ts";
import { type PropertyId, PropertyIdKind, type PropertyTableProperty, PropertyTablePropertyKind } from "./property-table.ts";
import { type LengthValue, lengthValueClone, lengthValueEq, lengthValueToCssToCss } from "../values/length.ts";
import {
  type DimensionPercentage,
  OfDimensionPercentageLengthValue,
  dimensionPercentageClone,
  dimensionPercentageEq_136,
  dimensionPercentageParse,
  dimensionPercentageToCss,
} from "../values/percentage.ts";

/** A [`<self-position>`](https://www.w3.org/TR/css-align-3/#typedef-self-position) value. */
export const enum SelfPosition {
  /** Item is centered within the container. */
  Center,
  /** Item is aligned to the start of the container. */
  Start,
  /** Item is aligned to the end of the container. */
  End,
  /** Item is aligned to the edge of the container corresponding to the start side of the item. */
  SelfStart,
  /** Item is aligned to the edge of the container corresponding to the end side of the item. */
  SelfEnd,
  /** Item  is aligned to the start of the container, within flexbox layouts. */
  FlexStart,
  /** Item  is aligned to the end of the container, within flexbox layouts. */
  FlexEnd,
}

/** A [`<content-distribution>`](https://www.w3.org/TR/css-align-3/#typedef-content-distribution) value. */
export const enum ContentDistribution {
  /** Items are spaced evenly, with the first and last items against the edge of the container. */
  SpaceBetween,
  /** Items are spaced evenly, with half-size spaces at the start and end. */
  SpaceAround,
  /** Items are spaced evenly, with full-size spaces at the start and end. */
  SpaceEvenly,
  /** Items are stretched evenly to fill free space. */
  Stretch,
}

/** An [`<overflow-position>`](https://www.w3.org/TR/css-align-3/#typedef-overflow-position) value. */
const enum OverflowPosition {
  /**
   * If the size of the alignment subject overflows the alignment container,
   * the alignment subject is instead aligned as if the alignment mode were start.
   */
  Safe,
  /**
   * Regardless of the relative sizes of the alignment subject and alignment
   * container, the given alignment value is honored.
   */
  Unsafe,
}

/** A [`<content-position>`](https://www.w3.org/TR/css-align-3/#typedef-content-position) value. */
export const enum ContentPosition {
  /** Content is centered within the container. */
  Center,
  /** Content is aligned to the start of the container. */
  Start,
  /** Content is aligned to the end of the container. */
  End,
  /** Same as `start` when within a flexbox container. */
  FlexStart,
  /** Same as `end` when within a flexbox container. */
  FlexEnd,
}

export function cloneGapValue(gapValue: GapValue): GapValue {
  switch (gapValue.kind) {
    case GapValueKind.Normal:
      return { kind: GapValueKind.Normal };
    case GapValueKind.LengthPercentage:
      return { kind: GapValueKind.LengthPercentage, value: dimensionPercentageClone<LengthValue>(gapValue.value, lengthValueClone) };
  }
}

export function equalsAlignContent(alignContent: AlignContent, alignContent2: AlignContent): boolean {
  switch (alignContent.kind) {
    case AlignContentKind.Normal:
      return alignContent2.kind === AlignContentKind.Normal;
    case AlignContentKind.BaselinePosition:
      return alignContent2.kind === AlignContentKind.BaselinePosition && alignContent.value === alignContent2.value;
    case AlignContentKind.ContentDistribution:
      return alignContent2.kind === AlignContentKind.ContentDistribution && alignContent.value === alignContent2.value;
    case AlignContentKind.ContentPosition:
      return alignContent2.kind === AlignContentKind.ContentPosition && alignContent.value.equals(alignContent2.value);
  }
}

export function equalsAlignItems(alignItems: AlignItems, alignItems2: AlignItems): boolean {
  switch (alignItems.kind) {
    case AlignItemsKind.Normal:
      return alignItems2.kind === AlignItemsKind.Normal;
    case AlignItemsKind.Stretch:
      return alignItems2.kind === AlignItemsKind.Stretch;
    case AlignItemsKind.BaselinePosition:
      return alignItems2.kind === AlignItemsKind.BaselinePosition && alignItems.value === alignItems2.value;
    case AlignItemsKind.SelfPosition:
      return alignItems2.kind === AlignItemsKind.SelfPosition && alignItems.value.equals(alignItems2.value);
  }
}

export function equalsAlignSelf(alignSelf: AlignSelf, alignSelf2: AlignSelf): boolean {
  switch (alignSelf.kind) {
    case AlignSelfKind.Auto:
      return alignSelf2.kind === AlignSelfKind.Auto;
    case AlignSelfKind.Normal:
      return alignSelf2.kind === AlignSelfKind.Normal;
    case AlignSelfKind.Stretch:
      return alignSelf2.kind === AlignSelfKind.Stretch;
    case AlignSelfKind.BaselinePosition:
      return alignSelf2.kind === AlignSelfKind.BaselinePosition && alignSelf.value === alignSelf2.value;
    case AlignSelfKind.SelfPosition:
      return alignSelf2.kind === AlignSelfKind.SelfPosition && alignSelf.value.equals(alignSelf2.value);
  }
}

export function equalsGapValue(gapValue: GapValue, gapValue2: GapValue): boolean {
  switch (gapValue.kind) {
    case GapValueKind.Normal:
      return gapValue2.kind === GapValueKind.Normal;
    case GapValueKind.LengthPercentage:
      return gapValue2.kind === GapValueKind.LengthPercentage && dimensionPercentageEq_136(gapValue.value, gapValue2.value, lengthValueEq);
  }
}

export function equalsJustifyContent(justifyContent: JustifyContent, justifyContent2: JustifyContent): boolean {
  switch (justifyContent.kind) {
    case JustifyContentKind.Normal:
      return justifyContent2.kind === JustifyContentKind.Normal;
    case JustifyContentKind.ContentDistribution:
      return justifyContent2.kind === JustifyContentKind.ContentDistribution && justifyContent.value === justifyContent2.value;
    case JustifyContentKind.ContentPosition:
      return justifyContent2.kind === JustifyContentKind.ContentPosition && justifyContent.value.equals(justifyContent2.value);
    case JustifyContentKind.Left:
      return justifyContent2.kind === JustifyContentKind.Left && justifyContent.overflow === justifyContent2.overflow;
    case JustifyContentKind.Right:
      return justifyContent2.kind === JustifyContentKind.Right && justifyContent.overflow === justifyContent2.overflow;
  }
}

export function equalsJustifyItems(justifyItems: JustifyItems, justifyItems2: JustifyItems): boolean {
  switch (justifyItems.kind) {
    case JustifyItemsKind.Normal:
      return justifyItems2.kind === JustifyItemsKind.Normal;
    case JustifyItemsKind.Stretch:
      return justifyItems2.kind === JustifyItemsKind.Stretch;
    case JustifyItemsKind.BaselinePosition:
      return justifyItems2.kind === JustifyItemsKind.BaselinePosition && justifyItems.value === justifyItems2.value;
    case JustifyItemsKind.SelfPosition:
      return justifyItems2.kind === JustifyItemsKind.SelfPosition && justifyItems.value.equals(justifyItems2.value);
    case JustifyItemsKind.Left:
      return justifyItems2.kind === JustifyItemsKind.Left && justifyItems.overflow === justifyItems2.overflow;
    case JustifyItemsKind.Right:
      return justifyItems2.kind === JustifyItemsKind.Right && justifyItems.overflow === justifyItems2.overflow;
    case JustifyItemsKind.Legacy:
      return justifyItems2.kind === JustifyItemsKind.Legacy && justifyItems.value === justifyItems2.value;
  }
}

export function equalsJustifySelf(justifySelf: JustifySelf, justifySelf2: JustifySelf): boolean {
  switch (justifySelf.kind) {
    case JustifySelfKind.Auto:
      return justifySelf2.kind === JustifySelfKind.Auto;
    case JustifySelfKind.Normal:
      return justifySelf2.kind === JustifySelfKind.Normal;
    case JustifySelfKind.Stretch:
      return justifySelf2.kind === JustifySelfKind.Stretch;
    case JustifySelfKind.BaselinePosition:
      return justifySelf2.kind === JustifySelfKind.BaselinePosition && justifySelf.value === justifySelf2.value;
    case JustifySelfKind.SelfPosition:
      return justifySelf2.kind === JustifySelfKind.SelfPosition && justifySelf.value.equals(justifySelf2.value);
    case JustifySelfKind.Left:
      return justifySelf2.kind === JustifySelfKind.Left && justifySelf.overflow === justifySelf2.overflow;
    case JustifySelfKind.Right:
      return justifySelf2.kind === JustifySelfKind.Right && justifySelf.overflow === justifySelf2.overflow;
  }
}

function alignContentParse(input: Pinned<Parser>): AlignContent {
  return alignContentParseParse(input);
}

function alignContentParseParse(input: Pinned<Parser>): AlignContent {
  let result: AlignContent | ThrownParseErrorParserError;
  try {
    result = input.tryParse<AlignContent>(p => {
      const loc = p.currentSourceLocation();
      const id = p.expectIdent();
      if (eqIgnoreAsciiCase(id, letters("normal"))) return { kind: AlignContentKind.Normal };
      throw thrownParseErrorParserError(loc.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: id }));
    });
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result = e;
  }
  if (!(result instanceof ThrownParseErrorParserError)) return result;
  const result2 = caught(
    () => input.tryParse<BaselinePosition>(baselinePositionParse),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(result2 instanceof ThrownParseErrorParserError)) return { kind: AlignContentKind.BaselinePosition, value: result2 };
  const v = caught(
    () => input.tryParse<ContentDistribution>(contentDistributionParse),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(v instanceof ThrownParseErrorParserError)) return { kind: AlignContentKind.ContentDistribution, value: v };
  return { kind: AlignContentKind.ContentPosition, value: AlignContentContentPosition.parse(input) };
}

export function alignContentParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): AlignContent {
  return alignContentParseParse(input);
}

function alignContentToCss(self: AlignContent, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return alignContentToCssToCss(self, dest);
}

export function alignContentToCssToCss(self: AlignContent, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case AlignContentKind.Normal:
      return dest.writeStr(letters("normal"));
    case AlignContentKind.BaselinePosition: {
      const inner = self.value;
      return baselinePositionToCss(inner, dest);
    }
    case AlignContentKind.ContentDistribution: {
      const inner = self.value;
      return contentDistributionToCss(inner, dest);
    }
    case AlignContentKind.ContentPosition: {
      const inner = self.value;
      return inner.toCss(dest);
    }
  }
}

/** A value for the [align-content](https://www.w3.org/TR/css-align-3/#propdef-align-content) property. */
export const enum AlignContentKind {
  /** Default alignment. */
  Normal,
  /** A baseline position. */
  BaselinePosition,
  /** A content distribution keyword. */
  ContentDistribution,
  /** A content position keyword. */
  ContentPosition,
}
export type AlignContent =
  | { readonly kind: AlignContentKind.Normal }
  | { readonly kind: AlignContentKind.BaselinePosition; readonly value: BaselinePosition }
  | { readonly kind: AlignContentKind.ContentDistribution; readonly value: ContentDistribution }
  | { readonly kind: AlignContentKind.ContentPosition; readonly value: AlignContentContentPosition };

class AlignContentContentPosition implements Value {
  constructor(
    /** An overflow alignment mode. */
    readonly overflow: OverflowPosition | null,
    /** A content position keyword. */
    readonly value: ContentPosition,
  ) {}

  equals(alignContentContentPosition: AlignContentContentPosition): boolean {
    return this.overflow === alignContentContentPosition.overflow && this.value === alignContentContentPosition.value;
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCssPrinter(dest);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    const v = this.overflow;
    if (v !== null) {
      const result = overflowPositionToCss(v, dest);
      if (result instanceof ThrownPrintErr) return result;
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
    }
    return contentPositionToCss(this.value, dest);
  }

  static parse(input: Pinned<Parser>): AlignContentContentPosition {
    let overflow: OverflowPosition | null;
    try {
      overflow = input.tryParse<OverflowPosition>(overflowPositionParse);
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      overflow = null;
    }
    const value = contentPositionParse(input);
    return new AlignContentContentPosition(overflow, value);
  }

  toInner(): ContentPositionInner {
    return new ContentPositionInner(this.overflow, this.value);
  }
}

/**
 * A [`<baseline-position>`](https://www.w3.org/TR/css-align-3/#typedef-baseline-position) value,
 * as used in the alignment properties.
 */
const enum BaselinePosition {
  /** The first baseline. */
  First,
  /** The last baseline. */
  Last,
}

function baselinePositionParse(input: Pinned<Parser>): BaselinePosition {
  const location = input.currentSourceLocation();
  const ident = input.expectIdent();
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("baseline"))) return BaselinePosition.First;
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("first"))) {
    input.expectIdentMatching(letters("baseline"));
    return BaselinePosition.First;
  }
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("last"))) {
    input.expectIdentMatching(letters("baseline"));
    return BaselinePosition.Last;
  }
  throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: ident }));
}

function baselinePositionToCss(self: BaselinePosition, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (self === BaselinePosition.First) return dest.writeStrString("baseline");
  return dest.writeStrString("last baseline");
}

/** A value for the [justify-content](https://www.w3.org/TR/css-align-3/#propdef-justify-content) property. */
export const enum JustifyContentKind {
  /** Default justification. */
  Normal,
  /** A content distribution keyword. */
  ContentDistribution,
  /** A content position keyword. */
  ContentPosition,
  /** Justify to the left. */
  Left,
  /** Justify to the right. */
  Right,
}
export type JustifyContent =
  | { readonly kind: JustifyContentKind.Normal }
  | { readonly kind: JustifyContentKind.ContentDistribution; readonly value: ContentDistribution }
  | { readonly kind: JustifyContentKind.ContentPosition; readonly value: JustifyContentContentPosition }
  | { readonly kind: JustifyContentKind.Left; readonly overflow: OverflowPosition | null }
  | { readonly kind: JustifyContentKind.Right; readonly overflow: OverflowPosition | null };

class JustifyContentContentPosition implements Value {
  constructor(
    /** A content position keyword. */
    readonly value: ContentPosition,
    /** An overflow alignment mode. */
    readonly overflow: OverflowPosition | null,
  ) {}

  equals(justifyContentContentPosition: JustifyContentContentPosition): boolean {
    return this.value === justifyContentContentPosition.value && this.overflow === justifyContentContentPosition.overflow;
  }

  toInner(): ContentPositionInner {
    return new ContentPositionInner(this.overflow, this.value);
  }
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords6GetAsciiCaseInsensitive(key: Bytes): SelfPosition | null {
  switch (key.length) {
    case 3:
      if (isTextInAnyCase(key, "end")) return SelfPosition.End;
      break;
    case 5:
      if (isTextInAnyCase(key, "start")) return SelfPosition.Start;
      break;
    case 6:
      if (isTextInAnyCase(key, "center")) return SelfPosition.Center;
      break;
    case 8:
      if (isTextInAnyCase(key, "self-end")) return SelfPosition.SelfEnd;
      if (isTextInAnyCase(key, "flex-end")) return SelfPosition.FlexEnd;
      break;
    case 10:
      if (isTextInAnyCase(key, "self-start")) return SelfPosition.SelfStart;
      if (isTextInAnyCase(key, "flex-start")) return SelfPosition.FlexStart;
      break;
  }
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords7GetAsciiCaseInsensitive(key: Bytes): ContentDistribution | null {
  if (isTextInAnyCase(key, "space-between")) return ContentDistribution.SpaceBetween;
  if (isTextInAnyCase(key, "space-around")) return ContentDistribution.SpaceAround;
  if (isTextInAnyCase(key, "space-evenly")) return ContentDistribution.SpaceEvenly;
  if (isTextInAnyCase(key, "stretch")) return ContentDistribution.Stretch;
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords8GetAsciiCaseInsensitive(key: Bytes): OverflowPosition | null {
  if (isTextInAnyCase(key, "safe")) return OverflowPosition.Safe;
  if (isTextInAnyCase(key, "unsafe")) return OverflowPosition.Unsafe;
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords9GetAsciiCaseInsensitive(key: Bytes): ContentPosition | null {
  switch (key.length) {
    case 3:
      if (isTextInAnyCase(key, "end")) return ContentPosition.End;
      break;
    case 5:
      if (isTextInAnyCase(key, "start")) return ContentPosition.Start;
      break;
    case 6:
      if (isTextInAnyCase(key, "center")) return ContentPosition.Center;
      break;
    case 8:
      if (isTextInAnyCase(key, "flex-end")) return ContentPosition.FlexEnd;
      break;
    case 10:
      if (isTextInAnyCase(key, "flex-start")) return ContentPosition.FlexStart;
      break;
  }
  return null;
}

export function justifyContentParse(input: Pinned<Parser>): JustifyContent {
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
  if (!(result instanceof ThrownParseErrorParserError)) return { kind: JustifyContentKind.Normal };
  const val = caught(
    () => input.tryParse<ContentDistribution>(contentDistributionParse),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(val instanceof ThrownParseErrorParserError)) return { kind: JustifyContentKind.ContentDistribution, value: val };
  let overflow: OverflowPosition | null;
  try {
    overflow = input.tryParse<OverflowPosition>(overflowPositionParse);
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    overflow = null;
  }
  const contentPosition = caught(
    () => input.tryParse<ContentPosition>(contentPositionParse),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(contentPosition instanceof ThrownParseErrorParserError)) {
    return { kind: JustifyContentKind.ContentPosition, value: new JustifyContentContentPosition(contentPosition, overflow) };
  }
  const location = input.currentSourceLocation();
  const ident = input.expectIdent();
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("left"))) return { kind: JustifyContentKind.Left, overflow };
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("right"))) return { kind: JustifyContentKind.Right, overflow };
  throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: ident }));
}

export function justifyContentToCss(self: JustifyContent, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case JustifyContentKind.Normal:
      return dest.writeStrString("normal");
    case JustifyContentKind.ContentDistribution:
      return contentDistributionToCss(self.value, dest);
    case JustifyContentKind.ContentPosition: {
      const cp = self.value;
      const overflow = cp.overflow;
      if (overflow !== null) {
        const result = overflowPositionToCss(overflow, dest);
        if (result instanceof ThrownPrintErr) return result;
        const writeStrString = dest.writeStrString(" ");
        if (writeStrString instanceof ThrownPrintErr) return writeStrString;
      }
      return contentPositionToCss(cp.value, dest);
    }
    case JustifyContentKind.Left: {
      const overflow = self.overflow;
      if (overflow !== null) {
        const result = overflowPositionToCss(overflow, dest);
        if (result instanceof ThrownPrintErr) return result;
        const writeStrString = dest.writeStrString(" ");
        if (writeStrString instanceof ThrownPrintErr) return writeStrString;
      }
      return dest.writeStrString("left");
    }
    case JustifyContentKind.Right: {
      const overflow = self.overflow;
      if (overflow !== null) {
        const result = overflowPositionToCss(overflow, dest);
        if (result instanceof ThrownPrintErr) return result;
        const writeStrString = dest.writeStrString(" ");
        if (writeStrString instanceof ThrownPrintErr) return writeStrString;
      }
      return dest.writeStrString("right");
    }
  }
}

function alignSelfParse(input: Pinned<Parser>): AlignSelf {
  return alignSelfParseParse(input);
}

function alignSelfParseParse(input: Pinned<Parser>): AlignSelf {
  let result: AlignSelf | ThrownParseErrorParserError;
  try {
    result = input.tryParse<AlignSelf>(p => {
      const loc = p.currentSourceLocation();
      const id = p.expectIdent();
      if (eqIgnoreAsciiCase(id, letters("auto"))) return { kind: AlignSelfKind.Auto };
      if (eqIgnoreAsciiCase(id, letters("normal"))) return { kind: AlignSelfKind.Normal };
      if (eqIgnoreAsciiCase(id, letters("stretch"))) return { kind: AlignSelfKind.Stretch };
      throw thrownParseErrorParserError(loc.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: id }));
    });
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result = e;
  }
  if (!(result instanceof ThrownParseErrorParserError)) return result;
  const v = caught(() => input.tryParse<BaselinePosition>(baselinePositionParse), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(v instanceof ThrownParseErrorParserError)) return { kind: AlignSelfKind.BaselinePosition, value: v };
  return { kind: AlignSelfKind.SelfPosition, value: AlignSelfSelfPosition.parse(input) };
}

export function alignSelfParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): AlignSelf {
  return alignSelfParseParse(input);
}

function alignSelfToCss(self: AlignSelf, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return alignSelfToCssToCss(self, dest);
}

export function alignSelfToCssToCss(self: AlignSelf, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case AlignSelfKind.Auto:
      return dest.writeStr(letters("auto"));
    case AlignSelfKind.Normal:
      return dest.writeStr(letters("normal"));
    case AlignSelfKind.Stretch:
      return dest.writeStr(letters("stretch"));
    case AlignSelfKind.BaselinePosition: {
      const inner = self.value;
      return baselinePositionToCss(inner, dest);
    }
    case AlignSelfKind.SelfPosition: {
      const inner = self.value;
      return inner.toCss(dest);
    }
  }
}

/** A value for the [align-self](https://www.w3.org/TR/css-align-3/#align-self-property) property. */
export const enum AlignSelfKind {
  /** Automatic alignment. */
  Auto,
  /** Default alignment. */
  Normal,
  /** Item is stretched. */
  Stretch,
  /** A baseline position keyword. */
  BaselinePosition,
  /** A self position keyword. */
  SelfPosition,
}
export type AlignSelf =
  | { readonly kind: AlignSelfKind.Auto }
  | { readonly kind: AlignSelfKind.Normal }
  | { readonly kind: AlignSelfKind.Stretch }
  | { readonly kind: AlignSelfKind.BaselinePosition; readonly value: BaselinePosition }
  | { readonly kind: AlignSelfKind.SelfPosition; readonly value: AlignSelfSelfPosition };

class AlignSelfSelfPosition implements Value {
  constructor(
    /** An overflow alignment mode. */
    readonly overflow: OverflowPosition | null,
    /** A self position keyword. */
    readonly value: SelfPosition,
  ) {}

  equals(alignSelfSelfPosition: AlignSelfSelfPosition): boolean {
    return this.overflow === alignSelfSelfPosition.overflow && this.value === alignSelfSelfPosition.value;
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCssPrinter(dest);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    const v = this.overflow;
    if (v !== null) {
      const result = overflowPositionToCss(v, dest);
      if (result instanceof ThrownPrintErr) return result;
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
    }
    return selfPositionToCss(this.value, dest);
  }

  toInner(): SelfPositionInner {
    return new SelfPositionInner(this.overflow, this.value);
  }

  static parse(input: Pinned<Parser>): AlignSelfSelfPosition {
    let overflow: OverflowPosition | null;
    try {
      overflow = input.tryParse<OverflowPosition>(overflowPositionParse);
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      overflow = null;
    }
    const selfPosition = selfPositionParse(input);
    return new AlignSelfSelfPosition(overflow, selfPosition);
  }
}

/** A value for the [justify-self](https://www.w3.org/TR/css-align-3/#justify-self-property) property. */
export const enum JustifySelfKind {
  /** Automatic justification. */
  Auto,
  /** Default justification. */
  Normal,
  /** Item is stretched. */
  Stretch,
  /** A baseline position keyword. */
  BaselinePosition,
  /** A self position keyword. */
  SelfPosition,
  /** Item is justified to the left. */
  Left,
  /** Item is justified to the right. */
  Right,
}
export type JustifySelf =
  | { readonly kind: JustifySelfKind.Auto }
  | { readonly kind: JustifySelfKind.Normal }
  | { readonly kind: JustifySelfKind.Stretch }
  | { readonly kind: JustifySelfKind.BaselinePosition; readonly value: BaselinePosition }
  | { readonly kind: JustifySelfKind.SelfPosition; readonly value: JustifySelfSelfPosition }
  | { readonly kind: JustifySelfKind.Left; readonly overflow: OverflowPosition | null }
  | { readonly kind: JustifySelfKind.Right; readonly overflow: OverflowPosition | null };

class JustifySelfSelfPosition implements Value {
  constructor(
    /** A self position keyword. */
    readonly value: SelfPosition,
    /** An overflow alignment mode. */
    readonly overflow: OverflowPosition | null,
  ) {}

  equals(justifySelfSelfPosition: JustifySelfSelfPosition): boolean {
    return this.value === justifySelfSelfPosition.value && this.overflow === justifySelfSelfPosition.overflow;
  }

  toInner(): SelfPositionInner {
    return new SelfPositionInner(this.overflow, this.value);
  }
}

export function justifySelfParse(input: Pinned<Parser>): JustifySelf {
  let result: true | ThrownParseErrorParserError;
  try {
    input.tryParseAParserVoid(i => {
      i.expectIdentMatching(letters("auto"));
    });
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result = e;
  }
  if (!(result instanceof ThrownParseErrorParserError)) return { kind: JustifySelfKind.Auto };
  let result2: true | ThrownParseErrorParserError;
  try {
    input.tryParseAParserVoid(i => {
      i.expectIdentMatching(letters("normal"));
    });
    result2 = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result2 = e;
  }
  if (!(result2 instanceof ThrownParseErrorParserError)) return { kind: JustifySelfKind.Normal };
  let result3: true | ThrownParseErrorParserError;
  try {
    input.tryParseAParserVoid(i => {
      i.expectIdentMatching(letters("stretch"));
    });
    result3 = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result3 = e;
  }
  if (!(result3 instanceof ThrownParseErrorParserError)) return { kind: JustifySelfKind.Stretch };
  const val = caught(
    () => input.tryParse<BaselinePosition>(baselinePositionParse),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(val instanceof ThrownParseErrorParserError)) return { kind: JustifySelfKind.BaselinePosition, value: val };
  let overflow: OverflowPosition | null;
  try {
    overflow = input.tryParse<OverflowPosition>(overflowPositionParse);
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    overflow = null;
  }
  const selfPosition = caught(
    () => input.tryParse<SelfPosition>(selfPositionParse),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(selfPosition instanceof ThrownParseErrorParserError)) {
    return { kind: JustifySelfKind.SelfPosition, value: new JustifySelfSelfPosition(selfPosition, overflow) };
  }
  const location = input.currentSourceLocation();
  const ident = input.expectIdent();
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("left"))) return { kind: JustifySelfKind.Left, overflow };
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("right"))) return { kind: JustifySelfKind.Right, overflow };
  throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: ident }));
}

export function justifySelfToCss(self: JustifySelf, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case JustifySelfKind.Auto:
      return dest.writeStrString("auto");
    case JustifySelfKind.Normal:
      return dest.writeStrString("normal");
    case JustifySelfKind.Stretch:
      return dest.writeStrString("stretch");
    case JustifySelfKind.BaselinePosition: {
      const baselinePosition = self.value;
      return baselinePositionToCss(baselinePosition, dest);
    }
    case JustifySelfKind.SelfPosition: {
      const selfPosition = self.value;
      const overflow = selfPosition.overflow;
      if (overflow !== null) {
        const result = overflowPositionToCss(overflow, dest);
        if (result instanceof ThrownPrintErr) return result;
        const writeStrString = dest.writeStrString(" ");
        if (writeStrString instanceof ThrownPrintErr) return writeStrString;
      }
      return selfPositionToCss(selfPosition.value, dest);
    }
    case JustifySelfKind.Left: {
      const overflow = self.overflow;
      if (overflow !== null) {
        const result = overflowPositionToCss(overflow, dest);
        if (result instanceof ThrownPrintErr) return result;
        const writeStrString = dest.writeStrString(" ");
        if (writeStrString instanceof ThrownPrintErr) return writeStrString;
      }
      return dest.writeStrString("left");
    }
    case JustifySelfKind.Right: {
      const overflow = self.overflow;
      if (overflow !== null) {
        const result = overflowPositionToCss(overflow, dest);
        if (result instanceof ThrownPrintErr) return result;
        const writeStrString = dest.writeStrString(" ");
        if (writeStrString instanceof ThrownPrintErr) return writeStrString;
      }
      return dest.writeStrString("right");
    }
  }
}

function alignItemsParse(input: Pinned<Parser>): AlignItems {
  return alignItemsParseParse(input);
}

function alignItemsParseParse(input: Pinned<Parser>): AlignItems {
  let result: AlignItems | ThrownParseErrorParserError;
  try {
    result = input.tryParse<AlignItems>(p => {
      const loc = p.currentSourceLocation();
      const id = p.expectIdent();
      if (eqIgnoreAsciiCase(id, letters("normal"))) return { kind: AlignItemsKind.Normal };
      if (eqIgnoreAsciiCase(id, letters("stretch"))) return { kind: AlignItemsKind.Stretch };
      throw thrownParseErrorParserError(loc.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: id }));
    });
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result = e;
  }
  if (!(result instanceof ThrownParseErrorParserError)) return result;
  const v = caught(() => input.tryParse<BaselinePosition>(baselinePositionParse), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(v instanceof ThrownParseErrorParserError)) return { kind: AlignItemsKind.BaselinePosition, value: v };
  return { kind: AlignItemsKind.SelfPosition, value: AlignItemsSelfPosition.parse(input) };
}

export function alignItemsParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): AlignItems {
  return alignItemsParseParse(input);
}

function alignItemsToCss(self: AlignItems, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return alignItemsToCssToCss(self, dest);
}

export function alignItemsToCssToCss(self: AlignItems, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case AlignItemsKind.Normal:
      return dest.writeStr(letters("normal"));
    case AlignItemsKind.Stretch:
      return dest.writeStr(letters("stretch"));
    case AlignItemsKind.BaselinePosition: {
      const inner = self.value;
      return baselinePositionToCss(inner, dest);
    }
    case AlignItemsKind.SelfPosition: {
      const inner = self.value;
      return inner.toCss(dest);
    }
  }
}

/** A value for the [align-items](https://www.w3.org/TR/css-align-3/#align-items-property) property. */
export const enum AlignItemsKind {
  /** Default alignment. */
  Normal,
  /** Items are stretched. */
  Stretch,
  /** A baseline position keyword. */
  BaselinePosition,
  /** A self position keyword. */
  SelfPosition,
}
export type AlignItems =
  | { readonly kind: AlignItemsKind.Normal }
  | { readonly kind: AlignItemsKind.Stretch }
  | { readonly kind: AlignItemsKind.BaselinePosition; readonly value: BaselinePosition }
  | { readonly kind: AlignItemsKind.SelfPosition; readonly value: AlignItemsSelfPosition };

class AlignItemsSelfPosition implements Value {
  constructor(
    /** An overflow alignment mode. */
    readonly overflow: OverflowPosition | null,
    /** A self position keyword. */
    readonly value: SelfPosition,
  ) {}

  equals(alignItemsSelfPosition: AlignItemsSelfPosition): boolean {
    return this.overflow === alignItemsSelfPosition.overflow && this.value === alignItemsSelfPosition.value;
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCssPrinter(dest);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    const v = this.overflow;
    if (v !== null) {
      const result = overflowPositionToCss(v, dest);
      if (result instanceof ThrownPrintErr) return result;
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
    }
    return selfPositionToCss(this.value, dest);
  }

  toInner(): SelfPositionInner {
    return new SelfPositionInner(this.overflow, this.value);
  }

  static parse(input: Pinned<Parser>): AlignItemsSelfPosition {
    let overflow: OverflowPosition | null;
    try {
      overflow = input.tryParse<OverflowPosition>(overflowPositionParse);
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      overflow = null;
    }
    const selfPosition = selfPositionParse(input);
    return new AlignItemsSelfPosition(overflow, selfPosition);
  }
}

/** A value for the [justify-items](https://www.w3.org/TR/css-align-3/#justify-items-property) property. */
export const enum JustifyItemsKind {
  /** Default justification. */
  Normal,
  /** Items are stretched. */
  Stretch,
  /** A baseline position keyword. */
  BaselinePosition,
  /** A self position keyword, with optional overflow position. */
  SelfPosition,
  /** Items are justified to the left, with an optional overflow position. */
  Left,
  /** Items are justified to the right, with an optional overflow position. */
  Right,
  /** A legacy justification keyword. */
  Legacy,
}
export type JustifyItems =
  | { readonly kind: JustifyItemsKind.Normal }
  | { readonly kind: JustifyItemsKind.Stretch }
  | { readonly kind: JustifyItemsKind.BaselinePosition; readonly value: BaselinePosition }
  | { readonly kind: JustifyItemsKind.SelfPosition; readonly value: JustifyItemsSelfPosition }
  | { readonly kind: JustifyItemsKind.Left; readonly overflow: OverflowPosition | null }
  | { readonly kind: JustifyItemsKind.Right; readonly overflow: OverflowPosition | null }
  | { readonly kind: JustifyItemsKind.Legacy; readonly value: LegacyJustify };

class JustifyItemsSelfPosition implements Value {
  constructor(
    /** A self position keyword. */
    readonly value: SelfPosition,
    /** An overflow alignment mode. */
    readonly overflow: OverflowPosition | null,
  ) {}

  equals(justifyItemsSelfPosition: JustifyItemsSelfPosition): boolean {
    return this.value === justifyItemsSelfPosition.value && this.overflow === justifyItemsSelfPosition.overflow;
  }

  toInner(): SelfPositionInner {
    return new SelfPositionInner(this.overflow, this.value);
  }
}

export function justifyItemsParse(input: Pinned<Parser>): JustifyItems {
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
  if (!(result instanceof ThrownParseErrorParserError)) return { kind: JustifyItemsKind.Normal };
  let result2: true | ThrownParseErrorParserError;
  try {
    input.tryParseAParserVoid(i => {
      i.expectIdentMatching(letters("stretch"));
    });
    result2 = true;
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result2 = e;
  }
  if (!(result2 instanceof ThrownParseErrorParserError)) return { kind: JustifyItemsKind.Stretch };
  const result3 = caught(
    () => input.tryParse<BaselinePosition>(baselinePositionParse),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(result3 instanceof ThrownParseErrorParserError)) return { kind: JustifyItemsKind.BaselinePosition, value: result3 };
  const val = caught(() => input.tryParse<LegacyJustify>(legacyJustifyParse), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(val instanceof ThrownParseErrorParserError)) return { kind: JustifyItemsKind.Legacy, value: val };
  let overflow: OverflowPosition | null;
  try {
    overflow = input.tryParse<OverflowPosition>(overflowPositionParse);
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    overflow = null;
  }
  const selfPosition = caught(
    () => input.tryParse<SelfPosition>(selfPositionParse),
    ThrownParseErrorParserError,
    spareParseErrorParserError,
  );
  if (!(selfPosition instanceof ThrownParseErrorParserError)) {
    return { kind: JustifyItemsKind.SelfPosition, value: new JustifyItemsSelfPosition(selfPosition, overflow) };
  }
  const location = input.currentSourceLocation();
  const ident = input.expectIdent();
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("left"))) return { kind: JustifyItemsKind.Left, overflow };
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("right"))) return { kind: JustifyItemsKind.Right, overflow };
  throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: ident }));
}

export function justifyItemsToCss(self: JustifyItems, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case JustifyItemsKind.Normal:
      return dest.writeStrString("normal");
    case JustifyItemsKind.Stretch:
      return dest.writeStrString("stretch");
    case JustifyItemsKind.BaselinePosition: {
      const val = self.value;
      return baselinePositionToCss(val, dest);
    }
    case JustifyItemsKind.SelfPosition: {
      const sp = self.value;
      const overflow = sp.overflow;
      if (overflow !== null) {
        const result = overflowPositionToCss(overflow, dest);
        if (result instanceof ThrownPrintErr) return result;
        const writeStrString = dest.writeStrString(" ");
        if (writeStrString instanceof ThrownPrintErr) return writeStrString;
      }
      return selfPositionToCss(sp.value, dest);
    }
    case JustifyItemsKind.Left: {
      const overflow = self.overflow;
      if (overflow !== null) {
        const result = overflowPositionToCss(overflow, dest);
        if (result instanceof ThrownPrintErr) return result;
        const writeStrString = dest.writeStrString(" ");
        if (writeStrString instanceof ThrownPrintErr) return writeStrString;
      }
      return dest.writeStrString("left");
    }
    case JustifyItemsKind.Right: {
      const overflow = self.overflow;
      if (overflow !== null) {
        const result = overflowPositionToCss(overflow, dest);
        if (result instanceof ThrownPrintErr) return result;
        const writeStrString = dest.writeStrString(" ");
        if (writeStrString instanceof ThrownPrintErr) return writeStrString;
      }
      return dest.writeStrString("right");
    }
    case JustifyItemsKind.Legacy:
      return legacyJustifyToCss(self.value, dest);
  }
}

/** A legacy justification keyword, as used in the `justify-items` property. */
const enum LegacyJustify {
  /** Left justify. */
  Left,
  /** Right justify. */
  Right,
  /** Centered. */
  Center,
}

function legacyJustifyParse(input: Pinned<Parser>): LegacyJustify {
  const location = input.currentSourceLocation();
  const ident = input.expectIdent();
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("legacy"))) {
    const innerLocation = input.currentSourceLocation();
    const innerIdent = input.expectIdent();
    if (eqlCaseInsensitiveAsciiCheckLength(innerIdent, letters("left"))) return LegacyJustify.Left;
    if (eqlCaseInsensitiveAsciiCheckLength(innerIdent, letters("right"))) return LegacyJustify.Right;
    if (eqlCaseInsensitiveAsciiCheckLength(innerIdent, letters("center"))) return LegacyJustify.Center;
    throw thrownParseErrorParserError(innerLocation.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: innerIdent }));
  }
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("left"))) {
    input.expectIdentMatching(letters("legacy"));
    return LegacyJustify.Left;
  }
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("right"))) {
    input.expectIdentMatching(letters("legacy"));
    return LegacyJustify.Right;
  }
  if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("center"))) {
    input.expectIdentMatching(letters("legacy"));
    return LegacyJustify.Center;
  }
  throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: ident }));
}

function legacyJustifyToCss(self: LegacyJustify, dest: Pinned<Printer>): true | ThrownPrintErr {
  const result = dest.writeStrString("legacy ");
  if (result instanceof ThrownPrintErr) return result;
  switch (self) {
    case LegacyJustify.Left:
      return dest.writeStrString("left");
    case LegacyJustify.Right:
      return dest.writeStrString("right");
    default:
      return dest.writeStrString("center");
  }
}

function gapValueParse(input: Pinned<Parser>): GapValue {
  return gapValueParseParse(input);
}

function gapValueParseParse(input: Pinned<Parser>): GapValue {
  let result: GapValue | ThrownParseErrorParserError;
  try {
    result = input.tryParse<GapValue>(p => {
      const loc = p.currentSourceLocation();
      const id = p.expectIdent();
      if (eqIgnoreAsciiCase(id, letters("normal"))) return { kind: GapValueKind.Normal };
      throw thrownParseErrorParserError(loc.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: id }));
    });
  } catch (e) {
    if (!(e instanceof ThrownParseErrorParserError)) throw e;
    spareParseErrorParserError(e);
    result = e;
  }
  if (!(result instanceof ThrownParseErrorParserError)) return result;
  return { kind: GapValueKind.LengthPercentage, value: dimensionPercentageParse(input) };
}

export function gapValueParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): GapValue {
  return gapValueParseParse(input);
}

function gapValueToCss(self: GapValue, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return gapValueToCssToCss(self, dest);
}

export function gapValueToCssToCss(self: GapValue, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (self.kind === GapValueKind.Normal) return dest.writeStr(letters("normal"));
  const inner = self.value;
  return dimensionPercentageToCss(inner, dest, OfDimensionPercentageLengthValue, lengthValueToCssToCss);
}

/**
 * A [gap](https://www.w3.org/TR/css-align-3/#column-row-gap) value, as used in the
 * `column-gap` and `row-gap` properties.
 */
export const enum GapValueKind {
  /** Equal to `1em` for multi-column containers, and zero otherwise. */
  Normal,
  /** An explicit length. */
  LengthPercentage,
}
export type GapValue =
  | { readonly kind: GapValueKind.Normal }
  | { readonly kind: GapValueKind.LengthPercentage; readonly value: DimensionPercentage<LengthValue> };

/** A value for the [gap](https://www.w3.org/TR/css-align-3/#gap-shorthand) shorthand property. */
export class Gap implements Value {
  constructor(
    /** The row gap. */
    readonly row: GapValue,
    /** The column gap. */
    readonly column: GapValue,
  ) {}

  clone(): Gap {
    return new Gap(cloneGapValue(this.row), cloneGapValue(this.column));
  }

  equals(gap: Gap): boolean {
    return equalsGapValue(this.row, gap.row) && equalsGapValue(this.column, gap.column);
  }

  deepClone(): Gap {
    return this.clone();
  }

  eql(other: Gap): boolean {
    return this.equals(other);
  }

  static parse(input: Pinned<Parser>): Gap {
    const row = gapValueParse(input);
    let column: GapValue;
    try {
      column = input.tryParse<GapValue>(gapValueParse);
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      column = cloneGapValue(row);
    }
    return new Gap(row, column);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = gapValueToCss(this.row, dest);
    if (result instanceof ThrownPrintErr) return result;
    if (!equalsGapValue(this.column, this.row)) {
      const writeStrString = dest.writeStrString(" ");
      if (writeStrString instanceof ThrownPrintErr) return writeStrString;
      const css = gapValueToCss(this.column, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): Gap {
    return Gap.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

/** A value for the [place-items](https://www.w3.org/TR/css-align-3/#place-items-property) shorthand property. */
export class PlaceItems implements Value {
  constructor(
    /** The item alignment. */
    readonly align: AlignItems,
    /** The item justification. */
    readonly justify: JustifyItems,
  ) {}

  equals(placeItems: PlaceItems): boolean {
    return equalsAlignItems(this.align, placeItems.align) && equalsJustifyItems(this.justify, placeItems.justify);
  }

  deepClone(): PlaceItems {
    return this;
  }

  eql(other: PlaceItems): boolean {
    return this.equals(other);
  }

  static parse(input: Pinned<Parser>): PlaceItems {
    const align = alignItemsParse(input);
    const result = caught(() => input.tryParse<JustifyItems>(justifyItemsParse), ThrownParseErrorParserError, spareParseErrorParserError);
    let justify: JustifyItems;
    if (!(result instanceof ThrownParseErrorParserError)) {
      justify = result;
    } else {
      switch (align.kind) {
        case AlignItemsKind.Normal:
          justify = { kind: JustifyItemsKind.Normal };
          break;
        case AlignItemsKind.Stretch:
          justify = { kind: JustifyItemsKind.Stretch };
          break;
        case AlignItemsKind.BaselinePosition:
          justify = { kind: JustifyItemsKind.BaselinePosition, value: align.value };
          break;
        case AlignItemsKind.SelfPosition: {
          const sp = align.value;
          justify = { kind: JustifyItemsKind.SelfPosition, value: new JustifyItemsSelfPosition(sp.value, sp.overflow) };
          break;
        }
      }
    }
    return new PlaceItems(align, justify);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = alignItemsToCss(this.align, dest);
    if (result instanceof ThrownPrintErr) return result;
    const justify = this.justify;
    let isEqual: boolean;
    switch (justify.kind) {
      case JustifyItemsKind.Normal:
        isEqual = this.align.kind === AlignItemsKind.Normal;
        break;
      case JustifyItemsKind.Stretch:
        isEqual = this.align.kind === AlignItemsKind.Stretch;
        break;
      case JustifyItemsKind.BaselinePosition: {
        const p = justify.value;
        const align = this.align;
        if (align.kind === AlignItemsKind.BaselinePosition) isEqual = p === align.value;
        else isEqual = false;
        break;
      }
      case JustifyItemsKind.SelfPosition: {
        const p = justify.value;
        const align = this.align;
        if (align.kind === AlignItemsKind.SelfPosition) {
          const ap = align.value;
          isEqual = p.toInner().equals(ap.toInner());
        } else {
          isEqual = false;
        }
        break;
      }
      default:
        isEqual = false;
    }
    if (!isEqual) {
      const writeStrString = dest.writeStrString(" ");
      if (writeStrString instanceof ThrownPrintErr) return writeStrString;
      const css = justifyItemsToCss(this.justify, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  static fromAlignJustify(align: AlignItems, justify: JustifyItems): PlaceItems {
    return new PlaceItems(align, justify);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): PlaceItems {
    return PlaceItems.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

/** A value for the [place-self](https://www.w3.org/TR/css-align-3/#place-self-property) shorthand property. */
export class PlaceSelf implements Value {
  constructor(
    /** The item alignment. */
    readonly align: AlignSelf,
    /** The item justification. */
    readonly justify: JustifySelf,
  ) {}

  equals(placeSelf: PlaceSelf): boolean {
    return equalsAlignSelf(this.align, placeSelf.align) && equalsJustifySelf(this.justify, placeSelf.justify);
  }

  deepClone(): PlaceSelf {
    return this;
  }

  eql(other: PlaceSelf): boolean {
    return this.equals(other);
  }

  static parse(input: Pinned<Parser>): PlaceSelf {
    const align = alignSelfParse(input);
    const result = caught(() => input.tryParse<JustifySelf>(justifySelfParse), ThrownParseErrorParserError, spareParseErrorParserError);
    let justify: JustifySelf;
    if (!(result instanceof ThrownParseErrorParserError)) {
      justify = result;
    } else {
      switch (align.kind) {
        case AlignSelfKind.Auto:
          justify = { kind: JustifySelfKind.Auto };
          break;
        case AlignSelfKind.Normal:
          justify = { kind: JustifySelfKind.Normal };
          break;
        case AlignSelfKind.Stretch:
          justify = { kind: JustifySelfKind.Stretch };
          break;
        case AlignSelfKind.BaselinePosition:
          justify = { kind: JustifySelfKind.BaselinePosition, value: align.value };
          break;
        case AlignSelfKind.SelfPosition: {
          const sp = align.value;
          justify = { kind: JustifySelfKind.SelfPosition, value: new JustifySelfSelfPosition(sp.value, sp.overflow) };
          break;
        }
      }
    }
    return new PlaceSelf(align, justify);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = alignSelfToCss(this.align, dest);
    if (result instanceof ThrownPrintErr) return result;
    const justify = this.justify;
    let isEqual: boolean;
    switch (justify.kind) {
      case JustifySelfKind.Auto:
        isEqual = true;
        break;
      case JustifySelfKind.Normal:
        if (this.align.kind === AlignSelfKind.Normal) isEqual = true;
        else isEqual = false;
        break;
      case JustifySelfKind.Stretch:
        if (this.align.kind === AlignSelfKind.Stretch) isEqual = true;
        else isEqual = false;
        break;
      case JustifySelfKind.BaselinePosition: {
        const p = justify.value;
        const align = this.align;
        if (align.kind === AlignSelfKind.BaselinePosition) isEqual = p === align.value;
        else isEqual = false;
        break;
      }
      case JustifySelfKind.SelfPosition: {
        const sp = justify.value;
        const align = this.align;
        if (align.kind === AlignSelfKind.SelfPosition) {
          const ap = align.value;
          isEqual = sp.toInner().equals(ap.toInner());
        } else {
          isEqual = false;
        }
        break;
      }
      default:
        isEqual = false;
    }
    if (!isEqual) {
      const writeStrString = dest.writeStrString(" ");
      if (writeStrString instanceof ThrownPrintErr) return writeStrString;
      const css = justifySelfToCss(this.justify, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  static fromAlignJustify(align: AlignSelf, justify: JustifySelf): PlaceSelf {
    return new PlaceSelf(align, justify);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): PlaceSelf {
    return PlaceSelf.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

function selfPositionFromAsciiCaseInsensitive(ident: Bytes): SelfPosition | null {
  return keywords6GetAsciiCaseInsensitive(ident);
}

function selfPositionParse(input: Pinned<Parser>): SelfPosition {
  return EnumPropertyParse<SelfPosition>(input, selfPositionFromAsciiCaseInsensitive);
}

function selfPositionToCss(self: SelfPosition, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<SelfPosition>(self, dest, strFromSelfPosition);
}

function strFromSelfPosition(v: SelfPosition): string {
  "use inline";
  switch (v) {
    case SelfPosition.Center:
      return "center";
    case SelfPosition.Start:
      return "start";
    case SelfPosition.End:
      return "end";
    case SelfPosition.SelfStart:
      return "self-start";
    case SelfPosition.SelfEnd:
      return "self-end";
    case SelfPosition.FlexStart:
      return "flex-start";
    default:
      return "flex-end";
  }
}

/** A value for the [place-content](https://www.w3.org/TR/css-align-3/#place-content) shorthand property. */
export class PlaceContent implements Value {
  constructor(
    /** The content alignment. */
    readonly align: AlignContent,
    /** The content justification. */
    readonly justify: JustifyContent,
  ) {}

  equals(placeContent: PlaceContent): boolean {
    return equalsAlignContent(this.align, placeContent.align) && equalsJustifyContent(this.justify, placeContent.justify);
  }

  deepClone(): PlaceContent {
    return this;
  }

  eql(other: PlaceContent): boolean {
    return this.equals(other);
  }

  static parse(input: Pinned<Parser>): PlaceContent {
    const align = alignContentParse(input);
    const result = caught(() => justifyContentParse(input), ThrownParseErrorParserError, spareParseErrorParserError);
    let justify: JustifyContent;
    if (!(result instanceof ThrownParseErrorParserError)) {
      justify = result;
    } else {
      switch (align.kind) {
        case AlignContentKind.BaselinePosition:
          justify = { kind: JustifyContentKind.ContentPosition, value: new JustifyContentContentPosition(ContentPosition.Start, null) };
          break;
        case AlignContentKind.Normal:
          justify = { kind: JustifyContentKind.Normal };
          break;
        case AlignContentKind.ContentDistribution:
          justify = { kind: JustifyContentKind.ContentDistribution, value: align.value };
          break;
        case AlignContentKind.ContentPosition: {
          const pos = align.value;
          justify = { kind: JustifyContentKind.ContentPosition, value: new JustifyContentContentPosition(pos.value, pos.overflow) };
          break;
        }
      }
    }
    return new PlaceContent(align, justify);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = alignContentToCss(this.align, dest);
    if (result instanceof ThrownPrintErr) return result;
    const justify = this.justify;
    let isEqual: boolean;
    switch (justify.kind) {
      case JustifyContentKind.Normal:
        if (this.align.kind === AlignContentKind.Normal) isEqual = true;
        else isEqual = false;
        break;
      case JustifyContentKind.ContentDistribution: {
        const d = justify.value;
        const align = this.align;
        if (align.kind === AlignContentKind.ContentDistribution) isEqual = d === align.value;
        else isEqual = false;
        break;
      }
      case JustifyContentKind.ContentPosition: {
        const p = justify.value;
        const align = this.align;
        if (align.kind === AlignContentKind.ContentPosition) {
          const ap = align.value;
          isEqual = p.toInner().equals(ap.toInner());
        } else {
          isEqual = false;
        }
        break;
      }
      default:
        isEqual = false;
    }
    if (!isEqual) {
      const writeStrString = dest.writeStrString(" ");
      if (writeStrString instanceof ThrownPrintErr) return writeStrString;
      const css = justifyContentToCss(this.justify, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  static fromAlignJustify(align: AlignContent, justify: JustifyContent): PlaceContent {
    return new PlaceContent(align, justify);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): PlaceContent {
    return PlaceContent.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

function contentDistributionFromAsciiCaseInsensitive(ident: Bytes): ContentDistribution | null {
  return keywords7GetAsciiCaseInsensitive(ident);
}

function contentDistributionParse(input: Pinned<Parser>): ContentDistribution {
  return EnumPropertyParse<ContentDistribution>(input, contentDistributionFromAsciiCaseInsensitive);
}

function contentDistributionToCss(self: ContentDistribution, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<ContentDistribution>(self, dest, strFromContentDistribution);
}

function strFromContentDistribution(v: ContentDistribution): string {
  "use inline";
  switch (v) {
    case ContentDistribution.SpaceBetween:
      return "space-between";
    case ContentDistribution.SpaceAround:
      return "space-around";
    case ContentDistribution.SpaceEvenly:
      return "space-evenly";
    default:
      return "stretch";
  }
}

function overflowPositionFromAsciiCaseInsensitive(ident: Bytes): OverflowPosition | null {
  return keywords8GetAsciiCaseInsensitive(ident);
}

function overflowPositionParse(input: Pinned<Parser>): OverflowPosition {
  return EnumPropertyParse<OverflowPosition>(input, overflowPositionFromAsciiCaseInsensitive);
}

function overflowPositionToCss(self: OverflowPosition, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return toCss2(self, dest, strFromOverflowPosition);
}

function strFromOverflowPosition(v: OverflowPosition): string {
  "use inline";
  if (v === OverflowPosition.Safe) return "safe";
  return "unsafe";
}

function contentPositionFromAsciiCaseInsensitive(ident: Bytes): ContentPosition | null {
  return keywords9GetAsciiCaseInsensitive(ident);
}

function contentPositionParse(input: Pinned<Parser>): ContentPosition {
  return EnumPropertyParse<ContentPosition>(input, contentPositionFromAsciiCaseInsensitive);
}

function contentPositionToCss(self: ContentPosition, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<ContentPosition>(self, dest, strFromContentPosition);
}

function strFromContentPosition(v: ContentPosition): string {
  "use inline";
  switch (v) {
    case ContentPosition.Center:
      return "center";
    case ContentPosition.Start:
      return "start";
    case ContentPosition.End:
      return "end";
    case ContentPosition.FlexStart:
      return "flex-start";
    default:
      return "flex-end";
  }
}

class SelfPositionInner implements Value {
  constructor(
    /** An overflow alignment mode. */
    readonly overflow: OverflowPosition | null,
    /** A self position keyword. */
    readonly value: SelfPosition,
  ) {}

  equals(selfPositionInner: SelfPositionInner): boolean {
    return this.overflow === selfPositionInner.overflow && this.value === selfPositionInner.value;
  }
}

class ContentPositionInner implements Value {
  constructor(
    /** An overflow alignment mode. */
    readonly overflow: OverflowPosition | null,
    /** A content position keyword. */
    readonly value: ContentPosition,
  ) {}

  equals(contentPositionInner: ContentPositionInner): boolean {
    return this.overflow === contentPositionInner.overflow && this.value === contentPositionInner.value;
  }
}

export class AlignHandler implements Value {
  constructor(
    public alignContent: [AlignContent, VendorPrefix] | null,
    public flexLinePack: [FlexLinePack, VendorPrefix] | null,
    public justifyContent: [JustifyContent, VendorPrefix] | null,
    public boxPack: [BoxPack, VendorPrefix] | null,
    public flexPack: [FlexPack, VendorPrefix] | null,
    public alignSelf: [AlignSelf, VendorPrefix] | null,
    public flexItemAlign: [FlexItemAlign, VendorPrefix] | null,
    public justifySelf: JustifySelf | null,
    public alignItems: [AlignItems, VendorPrefix] | null,
    public boxAlign: [BoxAlign, VendorPrefix] | null,
    public flexAlign: [BoxAlign, VendorPrefix] | null,
    public justifyItems: JustifyItems | null,
    public rowGap: GapValue | null,
    public columnGap: GapValue | null,
    public hasAny: boolean,
  ) {}

  static default(): AlignHandler {
    "use inline";
    return new AlignHandler(
      /* alignContent */ null,
      /* flexLinePack */ null,
      /* justifyContent */ null,
      /* boxPack */ null,
      /* flexPack */ null,
      /* alignSelf */ null,
      /* flexItemAlign */ null,
      /* justifySelf */ null,
      /* alignItems */ null,
      /* boxAlign */ null,
      /* flexAlign */ null,
      /* justifyItems */ null,
      /* rowGap */ null,
      /* columnGap */ null,
      /* hasAny */ false,
    );
  }

  handleProperty(
    this: Pinned<AlignHandler>,
    property: PropertyTableProperty,
    dest: Pinned<Vec<PropertyTableProperty>>,
    context: Pinned<PropertyHandlerContext>,
  ): boolean {
    switch (property.kind) {
      case PropertyTablePropertyKind.AlignContent: {
        const val = property.value[0];
        const vp = property.value[1];
        // Only targets can tell that a legacy property the author wrote is not needed.
        if (context.targets.browsers !== null) this.flexLinePack = null as [FlexLinePack, u8] | null;
        const v = this.alignContent;
        if (v !== null && !equalsAlignContent(val, v[0]) && (v[1] & vp) !== vp) this.flush(dest, context);
        const tuple = this.alignContent;
        if (tuple !== null) {
          this.alignContent = [val, this.alignContent![1]];
          this.alignContent = [this.alignContent[0], this.alignContent[1] | vp];
        } else {
          this.alignContent = [val, vp];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.FlexLinePack: {
        const val = property.value[0];
        const vp = property.value[1];
        const v = this.flexLinePack;
        if (v !== null && val !== v[0] && (v[1] & vp) !== vp) this.flush(dest, context);
        const tuple = this.flexLinePack;
        if (tuple !== null) {
          this.flexLinePack = [val, this.flexLinePack![1]];
          this.flexLinePack = [this.flexLinePack[0], this.flexLinePack[1] | vp];
        } else {
          this.flexLinePack = [val, vp];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.JustifyContent: {
        const val = property.value[0];
        const vp = property.value[1];
        if (context.targets.browsers !== null) {
          this.boxPack = null as [BoxPack, u8] | null;
          this.flexPack = null as [FlexPack, u8] | null;
        }
        const v = this.justifyContent;
        if (v !== null && !equalsJustifyContent(val, v[0]) && (v[1] & vp) !== vp) this.flush(dest, context);
        const tuple = this.justifyContent;
        if (tuple !== null) {
          this.justifyContent = [val, this.justifyContent![1]];
          this.justifyContent = [this.justifyContent[0], this.justifyContent[1] | vp];
        } else {
          this.justifyContent = [val, vp];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.BoxPack: {
        const val = property.value[0];
        const vp = property.value[1];
        const v = this.boxPack;
        if (v !== null && val !== v[0] && (v[1] & vp) !== vp) this.flush(dest, context);
        const tuple = this.boxPack;
        if (tuple !== null) {
          this.boxPack = [val, this.boxPack![1]];
          this.boxPack = [this.boxPack[0], this.boxPack[1] | vp];
        } else {
          this.boxPack = [val, vp];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.FlexPack: {
        const val = property.value[0];
        const vp = property.value[1];
        const v = this.flexPack;
        if (v !== null && val !== v[0] && (v[1] & vp) !== vp) this.flush(dest, context);
        const tuple = this.flexPack;
        if (tuple !== null) {
          this.flexPack = [val, this.flexPack![1]];
          this.flexPack = [this.flexPack[0], this.flexPack[1] | vp];
        } else {
          this.flexPack = [val, vp];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.PlaceContent: {
        const val = property.value;
        if (context.targets.browsers !== null) {
          this.flexLinePack = null;
          this.boxPack = null;
          this.flexPack = null;
        }
        const v = this.alignContent;
        if (v !== null && !equalsAlignContent(val.align, v[0]) && (v[1] & VENDOR_PREFIX_NONE) !== VENDOR_PREFIX_NONE)
          this.flush(dest, context);
        const v2 = this.justifyContent;
        if (v2 !== null && !equalsJustifyContent(val.justify, v2[0]) && (v2[1] & VENDOR_PREFIX_NONE) !== VENDOR_PREFIX_NONE)
          this.flush(dest, context);
        const v3 = this.alignContent;
        if (v3 !== null && !equalsAlignContent(val.align, v3[0]) && (v3[1] & VENDOR_PREFIX_NONE) !== VENDOR_PREFIX_NONE)
          this.flush(dest, context);
        const tuple = this.alignContent;
        if (tuple !== null) {
          this.alignContent = [val.align, this.alignContent![1]];
          this.alignContent = [this.alignContent[0], this.alignContent[1] | VENDOR_PREFIX_NONE];
        } else {
          this.alignContent = [val.align, VENDOR_PREFIX_NONE];
          this.hasAny = true;
        }
        const v4 = this.justifyContent;
        if (v4 !== null && !equalsJustifyContent(val.justify, v4[0]) && (v4[1] & VENDOR_PREFIX_NONE) !== VENDOR_PREFIX_NONE)
          this.flush(dest, context);
        const tuple2 = this.justifyContent;
        if (tuple2 !== null) {
          this.justifyContent = [val.justify, this.justifyContent![1]];
          this.justifyContent = [this.justifyContent[0], this.justifyContent[1] | VENDOR_PREFIX_NONE];
        } else {
          this.justifyContent = [val.justify, VENDOR_PREFIX_NONE];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.AlignSelf: {
        const val = property.value[0];
        const vp = property.value[1];
        if (context.targets.browsers !== null) this.flexItemAlign = null as [FlexItemAlign, u8] | null;
        const v = this.alignSelf;
        if (v !== null && !equalsAlignSelf(val, v[0]) && (v[1] & vp) !== vp) this.flush(dest, context);
        const tuple = this.alignSelf;
        if (tuple !== null) {
          this.alignSelf = [val, this.alignSelf![1]];
          this.alignSelf = [this.alignSelf[0], this.alignSelf[1] | vp];
        } else {
          this.alignSelf = [val, vp];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.FlexItemAlign: {
        const val = property.value[0];
        const vp = property.value[1];
        const v = this.flexItemAlign;
        if (v !== null && val !== v[0] && (v[1] & vp) !== vp) this.flush(dest, context);
        const tuple = this.flexItemAlign;
        if (tuple !== null) {
          this.flexItemAlign = [val, this.flexItemAlign![1]];
          this.flexItemAlign = [this.flexItemAlign[0], this.flexItemAlign[1] | vp];
        } else {
          this.flexItemAlign = [val, vp];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.JustifySelf:
        this.justifySelf = property.value;
        this.hasAny = true;
        break;
      case PropertyTablePropertyKind.PlaceSelf: {
        const val = property.value;
        if (context.targets.browsers !== null) this.flexItemAlign = null as [FlexItemAlign, u8] | null;
        const v = this.alignSelf;
        if (v !== null && !equalsAlignSelf(val.align, v[0]) && (v[1] & VENDOR_PREFIX_NONE) !== VENDOR_PREFIX_NONE)
          this.flush(dest, context);
        const tuple = this.alignSelf;
        if (tuple !== null) {
          this.alignSelf = [val.align, this.alignSelf![1]];
          this.alignSelf = [this.alignSelf[0], this.alignSelf[1] | VENDOR_PREFIX_NONE];
        } else {
          this.alignSelf = [val.align, VENDOR_PREFIX_NONE];
          this.hasAny = true;
        }
        this.justifySelf = val.justify;
        break;
      }
      case PropertyTablePropertyKind.AlignItems: {
        const val = property.value[0];
        const vp = property.value[1];
        if (context.targets.browsers !== null) {
          this.boxAlign = null as [BoxAlign, u8] | null;
          this.flexAlign = null as [BoxAlign, u8] | null;
        }
        const v = this.alignItems;
        if (v !== null && !equalsAlignItems(val, v[0]) && (v[1] & vp) !== vp) this.flush(dest, context);
        const tuple = this.alignItems;
        if (tuple !== null) {
          this.alignItems = [val, this.alignItems![1]];
          this.alignItems = [this.alignItems[0], this.alignItems[1] | vp];
        } else {
          this.alignItems = [val, vp];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.BoxAlign: {
        const val = property.value[0];
        const vp = property.value[1];
        const v = this.boxAlign;
        if (v !== null && val !== v[0] && (v[1] & vp) !== vp) this.flush(dest, context);
        const tuple = this.boxAlign;
        if (tuple !== null) {
          this.boxAlign = [val, this.boxAlign![1]];
          this.boxAlign = [this.boxAlign[0], this.boxAlign[1] | vp];
        } else {
          this.boxAlign = [val, vp];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.FlexAlign: {
        const val = property.value[0];
        const vp = property.value[1];
        const v = this.flexAlign;
        if (v !== null && val !== v[0] && (v[1] & vp) !== vp) this.flush(dest, context);
        const tuple = this.flexAlign;
        if (tuple !== null) {
          this.flexAlign = [val, this.flexAlign![1]];
          this.flexAlign = [this.flexAlign[0], this.flexAlign[1] | vp];
        } else {
          this.flexAlign = [val, vp];
          this.hasAny = true;
        }
        break;
      }
      case PropertyTablePropertyKind.JustifyItems:
        this.justifyItems = property.value;
        this.hasAny = true;
        break;
      case PropertyTablePropertyKind.PlaceItems: {
        const val = property.value;
        if (context.targets.browsers !== null) {
          this.boxAlign = null;
          this.flexAlign = null;
        }
        const v = this.alignItems;
        if (v !== null && !equalsAlignItems(val.align, v[0]) && (v[1] & VENDOR_PREFIX_NONE) !== VENDOR_PREFIX_NONE)
          this.flush(dest, context);
        const tuple = this.alignItems;
        if (tuple !== null) {
          this.alignItems = [val.align, this.alignItems![1]];
          this.alignItems = [this.alignItems[0], this.alignItems[1] | VENDOR_PREFIX_NONE];
        } else {
          this.alignItems = [val.align, VENDOR_PREFIX_NONE];
          this.hasAny = true;
        }
        this.justifyItems = val.justify;
        break;
      }
      case PropertyTablePropertyKind.RowGap: {
        const val = property.value;
        this.rowGap = cloneGapValue(val);
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.ColumnGap: {
        const val = property.value;
        this.columnGap = cloneGapValue(val);
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.Gap: {
        const val = property.value;
        this.rowGap = cloneGapValue(val.row);
        this.columnGap = cloneGapValue(val.column);
        this.hasAny = true;
        break;
      }
      case PropertyTablePropertyKind.Unparsed: {
        const val = property.value;
        if (isAlignProperty(val.propertyId)) {
          this.flush(dest, context);
          // `Property` has no blanket `Clone` yet; reconstruct from
          // the matched payload (same as flex.rs).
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

  finalize(this: Pinned<AlignHandler>, dest: Pinned<Vec<PropertyTableProperty>>, context: Pinned<PropertyHandlerContext>): void {
    this.flush(dest, context);
  }

  flush(this: Pinned<AlignHandler>, dest: Pinned<Vec<PropertyTableProperty>>, context: Pinned<PropertyHandlerContext>): void {
    if (!this.hasAny) return;
    this.hasAny = false;
    const old = this.alignContent;
    this.alignContent = null;
    let alignContent = old;
    const oldJustifyContent = this.justifyContent;
    this.justifyContent = null;
    let justifyContent = oldJustifyContent;
    const oldAlignSelf = this.alignSelf;
    this.alignSelf = null;
    let alignSelf = oldAlignSelf;
    const oldJustifySelf = this.justifySelf;
    this.justifySelf = null;
    let justifySelf = oldJustifySelf;
    const oldAlignItems = this.alignItems;
    this.alignItems = null;
    let alignItems = oldAlignItems;
    const oldJustifyItems = this.justifyItems;
    this.justifyItems = null;
    let justifyItems = oldJustifyItems;
    const rowGap = this.rowGap;
    this.rowGap = null;
    const columnGap = this.columnGap;
    this.columnGap = null;
    const boxAlign = this.boxAlign;
    this.boxAlign = null;
    const boxPack = this.boxPack;
    this.boxPack = null;
    const flexLinePack = this.flexLinePack;
    this.flexLinePack = null;
    const flexPack = this.flexPack;
    this.flexPack = null;
    const flexAlign = this.flexAlign;
    this.flexAlign = null;
    const flexItemAlign = this.flexItemAlign;
    this.flexItemAlign = null;
    if (boxAlign !== null) {
      const [val, prefix] = boxAlign;
      dest.push({ kind: PropertyTablePropertyKind.BoxAlign, value: [val, prefix] });
    }
    if (boxPack !== null) {
      const [val, prefix] = boxPack;
      dest.push({ kind: PropertyTablePropertyKind.BoxPack, value: [val, prefix] });
    }
    if (flexPack !== null) {
      const [val, prefix] = flexPack;
      dest.push({ kind: PropertyTablePropertyKind.FlexPack, value: [val, prefix] });
    }
    if (flexAlign !== null) {
      const [val, prefix] = flexAlign;
      dest.push({ kind: PropertyTablePropertyKind.FlexAlign, value: [val, prefix] });
    }
    if (flexItemAlign !== null) {
      const [val, prefix] = flexItemAlign;
      dest.push({ kind: PropertyTablePropertyKind.FlexItemAlign, value: [val, prefix] });
    }
    if (flexLinePack !== null) {
      const [val, prefix] = flexLinePack;
      dest.push({ kind: PropertyTablePropertyKind.FlexLinePack, value: [val, prefix] });
    }
    if (alignContent !== null) {
      const [val, prefix] = alignContent;
      let contextPrefix: VendorPrefix = context.targets.prefixes(prefix, CssPrefixesFeature.AlignContent);
      if ((contextPrefix & VENDOR_PREFIX_MS) === VENDOR_PREFIX_MS) {
        const s = flexLinePackFromStandard(val);
        if (s !== null) dest.push({ kind: PropertyTablePropertyKind.FlexLinePack, value: [s, VENDOR_PREFIX_MS] });
      }
      contextPrefix &= ~VENDOR_PREFIX_MOZ & 255;
      contextPrefix &= ~VENDOR_PREFIX_MS & 255;
    }
    if (justifyContent !== null) {
      const [val, prefix] = justifyContent;
      let contextPrefix: VendorPrefix = context.targets.prefixes(prefix, CssPrefixesFeature.JustifyContent);
      if ((contextPrefix & VENDOR_PREFIX_NONE) === VENDOR_PREFIX_NONE) {
        const targets = context.targets.browsers;
        if (targets !== null) {
          const targets2 = targets.copy();
          let prefixes2009: VendorPrefix = 0;
          if (featureIsFlex2009(targets2)) prefixes2009 |= VENDOR_PREFIX_WEBKIT;
          if ((contextPrefix & VENDOR_PREFIX_MOZ) === VENDOR_PREFIX_MOZ) prefixes2009 |= VENDOR_PREFIX_MOZ;
          if (prefixes2009 !== 0) {
            const s = boxPackFromStandard(val);
            if (s !== null) dest.push({ kind: PropertyTablePropertyKind.BoxPack, value: [s, prefixes2009] });
          }
        }
      }
      if ((contextPrefix & VENDOR_PREFIX_MS) === VENDOR_PREFIX_MS) {
        const s = flexPackFromStandard(val);
        if (s !== null) dest.push({ kind: PropertyTablePropertyKind.FlexPack, value: [s, VENDOR_PREFIX_MS] });
      }
      contextPrefix &= ~VENDOR_PREFIX_MOZ & 255;
      contextPrefix &= ~VENDOR_PREFIX_MS & 255;
    }
    // 2009 properties
    // 2012 properties
    if (context.targets.isCompatible(CssCompatFeature.PlaceContent) && alignContent !== null && justifyContent !== null) {
      const intersection = alignContent[1] & justifyContent[1];
      if ((intersection & VENDOR_PREFIX_NONE) === VENDOR_PREFIX_NONE) {
        alignContent = [alignContent[0], this.flushPrefixesHelper(context, CssPrefixesFeature.AlignContent)];
        alignContent = [alignContent[0], alignContent[1] & (~VENDOR_PREFIX_NONE & 255)];
        if (alignContent[1] !== 0) dest.push({ kind: PropertyTablePropertyKind.AlignContent, value: [alignContent[0], alignContent[1]] });
        justifyContent = [justifyContent[0], this.flushPrefixesHelper(context, CssPrefixesFeature.JustifyContent)];
        justifyContent = [justifyContent[0], justifyContent[1] & (~VENDOR_PREFIX_NONE & 255)];
        if (justifyContent[1] !== 0) {
          dest.push({ kind: PropertyTablePropertyKind.JustifyContent, value: [justifyContent[0], justifyContent[1]] });
        }
        dest.push({
          kind: PropertyTablePropertyKind.PlaceContent,
          value: PlaceContent.fromAlignJustify(alignContent[0], justifyContent[0]),
        });
        alignContent = null;
        justifyContent = null;
      }
    }
    const old15 = alignContent;
    alignContent = null;
    if (old15 !== null) {
      const [val, prefix] = old15;
      const prefix2 =
        (prefix & VENDOR_PREFIX_NONE) === VENDOR_PREFIX_NONE ? this.flushPrefixesHelper(context, CssPrefixesFeature.AlignContent) : prefix;
      dest.push({ kind: PropertyTablePropertyKind.AlignContent, value: [val, prefix2] });
    }
    const old16 = justifyContent;
    justifyContent = null;
    if (old16 !== null) {
      const [val, prefix] = old16;
      const prefix2 =
        (prefix & VENDOR_PREFIX_NONE) === VENDOR_PREFIX_NONE
          ? this.flushPrefixesHelper(context, CssPrefixesFeature.JustifyContent)
          : prefix;
      dest.push({ kind: PropertyTablePropertyKind.JustifyContent, value: [val, prefix2] });
    }
    if (alignSelf !== null) {
      const [val, prefix] = alignSelf;
      let contextPrefix: VendorPrefix = context.targets.prefixes(prefix, CssPrefixesFeature.AlignSelf);
      if ((contextPrefix & VENDOR_PREFIX_MS) === VENDOR_PREFIX_MS) {
        const s = flexItemAlignFromStandard(val);
        if (s !== null) dest.push({ kind: PropertyTablePropertyKind.FlexItemAlign, value: [s, VENDOR_PREFIX_MS] });
      }
      contextPrefix &= ~VENDOR_PREFIX_MOZ & 255;
      contextPrefix &= ~VENDOR_PREFIX_MS & 255;
    }
    if (context.targets.isCompatible(CssCompatFeature.PlaceSelf) && alignSelf !== null) {
      const justify = justifySelf;
      if (justify !== null) {
        const intersection = alignSelf[1];
        if ((intersection & VENDOR_PREFIX_NONE) === VENDOR_PREFIX_NONE) {
          alignSelf = [alignSelf[0], this.flushPrefixesHelper(context, CssPrefixesFeature.AlignSelf)];
          alignSelf = [alignSelf[0], alignSelf[1] & (~VENDOR_PREFIX_NONE & 255)];
          if (alignSelf[1] !== 0) dest.push({ kind: PropertyTablePropertyKind.AlignSelf, value: [alignSelf[0], alignSelf[1]] });
          dest.push({ kind: PropertyTablePropertyKind.PlaceSelf, value: PlaceSelf.fromAlignJustify(alignSelf[0], justifySelf!) });
          alignSelf = null;
          justifySelf = null;
        }
      }
    }
    const old17 = alignSelf;
    alignSelf = null;
    if (old17 !== null) {
      const [val, prefix] = old17;
      const prefix2 =
        (prefix & VENDOR_PREFIX_NONE) === VENDOR_PREFIX_NONE ? this.flushPrefixesHelper(context, CssPrefixesFeature.AlignSelf) : prefix;
      dest.push({ kind: PropertyTablePropertyKind.AlignSelf, value: [val, prefix2] });
    }
    const old18 = justifySelf;
    justifySelf = null;
    if (old18 !== null) dest.push({ kind: PropertyTablePropertyKind.JustifySelf, value: old18 });
    if (alignItems !== null) {
      const [val, prefix] = alignItems;
      let contextPrefix: VendorPrefix = context.targets.prefixes(prefix, CssPrefixesFeature.AlignItems);
      if ((contextPrefix & VENDOR_PREFIX_NONE) === VENDOR_PREFIX_NONE) {
        const targets = context.targets.browsers;
        if (targets !== null) {
          const targets2 = targets.copy();
          let prefixes2009: VendorPrefix = 0;
          if (featureIsFlex2009(targets2)) prefixes2009 |= VENDOR_PREFIX_WEBKIT;
          if ((contextPrefix & VENDOR_PREFIX_MOZ) === VENDOR_PREFIX_MOZ) prefixes2009 |= VENDOR_PREFIX_MOZ;
          if (prefixes2009 !== 0) {
            const s = boxAlignFromStandard(val);
            if (s !== null) dest.push({ kind: PropertyTablePropertyKind.BoxAlign, value: [s, prefixes2009] });
          }
        }
      }
      if ((contextPrefix & VENDOR_PREFIX_MS) === VENDOR_PREFIX_MS) {
        const s = boxAlignFromStandard(val);
        if (s !== null) dest.push({ kind: PropertyTablePropertyKind.FlexAlign, value: [s, VENDOR_PREFIX_MS] });
      }
      contextPrefix &= ~VENDOR_PREFIX_MOZ & 255;
      contextPrefix &= ~VENDOR_PREFIX_MS & 255;
    }
    if (context.targets.isCompatible(CssCompatFeature.PlaceItems) && alignItems !== null) {
      const justify = justifyItems;
      if (justify !== null) {
        const intersection = alignItems[1];
        if ((intersection & VENDOR_PREFIX_NONE) === VENDOR_PREFIX_NONE) {
          alignItems = [alignItems[0], this.flushPrefixesHelper(context, CssPrefixesFeature.AlignItems)];
          alignItems = [alignItems[0], alignItems[1] & (~VENDOR_PREFIX_NONE & 255)];
          if (alignItems[1] !== 0) dest.push({ kind: PropertyTablePropertyKind.AlignItems, value: [alignItems[0], alignItems[1]] });
          dest.push({ kind: PropertyTablePropertyKind.PlaceItems, value: PlaceItems.fromAlignJustify(alignItems[0], justifyItems!) });
          alignItems = null;
          justifyItems = null;
        }
      }
    }
    const old19 = alignItems;
    alignItems = null;
    if (old19 !== null) {
      const [val, prefix] = old19;
      const prefix2 =
        (prefix & VENDOR_PREFIX_NONE) === VENDOR_PREFIX_NONE ? this.flushPrefixesHelper(context, CssPrefixesFeature.AlignItems) : prefix;
      dest.push({ kind: PropertyTablePropertyKind.AlignItems, value: [val, prefix2] });
    }
    const old20 = justifyItems;
    justifyItems = null;
    if (old20 !== null) dest.push({ kind: PropertyTablePropertyKind.JustifyItems, value: old20 });
    if (rowGap !== null && columnGap !== null) {
      dest.push({ kind: PropertyTablePropertyKind.Gap, value: new Gap(rowGap, columnGap) });
      return;
    }
    if (rowGap !== null) dest.push({ kind: PropertyTablePropertyKind.RowGap, value: rowGap });
    if (columnGap !== null) dest.push({ kind: PropertyTablePropertyKind.ColumnGap, value: columnGap });
  }

  /** Gets prefixes for standard properties. */
  flushPrefixesHelper(this: Pinned<AlignHandler>, context: Pinned<PropertyHandlerContext>, feature: CssPrefixesFeature): VendorPrefix {
    "use inline";
    let prefix: VendorPrefix = context.targets.prefixes(VENDOR_PREFIX_NONE, feature);
    // Firefox only implemented the 2009 spec prefixed.
    // Microsoft only implemented the 2012 spec prefixed.
    prefix &= ~VENDOR_PREFIX_MOZ & 255;
    prefix &= ~VENDOR_PREFIX_MS & 255;
    return prefix;
  }
}

function isAlignProperty(propertyId: PropertyId): boolean {
  switch (propertyId.kind) {
    case PropertyIdKind.AlignContent:
    case PropertyIdKind.FlexLinePack:
    case PropertyIdKind.JustifyContent:
    case PropertyIdKind.BoxPack:
    case PropertyIdKind.FlexPack:
    case PropertyIdKind.PlaceContent:
    case PropertyIdKind.AlignSelf:
    case PropertyIdKind.FlexItemAlign:
    case PropertyIdKind.JustifySelf:
    case PropertyIdKind.PlaceSelf:
    case PropertyIdKind.AlignItems:
    case PropertyIdKind.BoxAlign:
    case PropertyIdKind.FlexAlign:
    case PropertyIdKind.JustifyItems:
    case PropertyIdKind.PlaceItems:
    case PropertyIdKind.RowGap:
    case PropertyIdKind.ColumnGap:
    case PropertyIdKind.Gap:
      return true;
    default:
      return false;
  }
}
