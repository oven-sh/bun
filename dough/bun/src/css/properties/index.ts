"use on demand";
"use among threads";
import { type Bytes, isTextInAnyCase } from "../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../rust/core.ts";
import { type Aim, Ptr, aim } from "../../../rust/pointers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { letters } from "dough";
import { ThrownPrintErr } from "../../common/records.ts";
import { Feature } from "../compat.ts";
import type { PropertyHandlerContext } from "../context.ts";
import { EnumPropertyParse, EnumPropertyToCss, type Parser, type ParserOptions } from "../css-parser.ts";
import { Rect, Size2D } from "../index.ts";
import { PropertyCategory } from "../logical.ts";
import type { Printer } from "../printer.ts";
import {
  type PropertyId,
  PropertyIdKind,
  PropertyIdTag,
  type PropertyTableProperty,
  PropertyTablePropertyKind,
  propertyIdTag,
  propertyVariantTag,
} from "./property-table.ts";
import {
  type LengthPercentageOrAuto,
  OfLengthPercentageOrAuto,
  cloneLengthPercentageOrAuto,
  equalsLengthPercentageOrAuto,
  lengthPercentageOrAutoEq,
  lengthPercentageOrAutoIsCompatible,
  lengthPercentageOrAutoToCss,
  lengthPercentageOrAutoToCssToCss,
} from "../values/length.ts";

/** A [CSS-wide keyword](https://drafts.csswg.org/css-cascade-5/#defaulting-keywords). */
export const enum CSSWideKeyword {
  /** The property's initial value. */
  Initial,
  /** The property's computed value on the parent element. */
  Inherit,
  /** Either inherit or initial depending on whether the property is inherited. */
  Unset,
  /** Rolls back the cascade to the cascaded value of the earlier origin. */
  Revert,
  /** Rolls back the cascade to the value of the previous cascade layer. */
  RevertLayer,
}

class ToBlockEndOfSizeHandlerImpl extends Ptr<PropertyTableProperty | null> {
  constructor(private readonly it: Pinned<SizeHandlerImpl>) {
    super();
  }

  get(): PropertyTableProperty | null {
    return this.it.blockEnd;
  }

  set(x: PropertyTableProperty | null): void {
    this.it.blockEnd = x;
  }
}

class ToBlockStartOfSizeHandlerImpl extends Ptr<PropertyTableProperty | null> {
  constructor(private readonly it: Pinned<SizeHandlerImpl>) {
    super();
  }

  get(): PropertyTableProperty | null {
    return this.it.blockStart;
  }

  set(x: PropertyTableProperty | null): void {
    this.it.blockStart = x;
  }
}

class ToBottomOfSizeHandlerImpl extends Ptr<LengthPercentageOrAuto | null> {
  constructor(private readonly it: Pinned<SizeHandlerImpl>) {
    super();
  }

  get(): LengthPercentageOrAuto | null {
    return this.it.bottom;
  }

  set(x: LengthPercentageOrAuto | null): void {
    this.it.bottom = x;
  }
}

class ToInlineEndOfSizeHandlerImpl extends Ptr<PropertyTableProperty | null> {
  constructor(private readonly it: Pinned<SizeHandlerImpl>) {
    super();
  }

  get(): PropertyTableProperty | null {
    return this.it.inlineEnd;
  }

  set(x: PropertyTableProperty | null): void {
    this.it.inlineEnd = x;
  }
}

class ToInlineStartOfSizeHandlerImpl extends Ptr<PropertyTableProperty | null> {
  constructor(private readonly it: Pinned<SizeHandlerImpl>) {
    super();
  }

  get(): PropertyTableProperty | null {
    return this.it.inlineStart;
  }

  set(x: PropertyTableProperty | null): void {
    this.it.inlineStart = x;
  }
}

class ToLeftOfSizeHandlerImpl extends Ptr<LengthPercentageOrAuto | null> {
  constructor(private readonly it: Pinned<SizeHandlerImpl>) {
    super();
  }

  get(): LengthPercentageOrAuto | null {
    return this.it.left;
  }

  set(x: LengthPercentageOrAuto | null): void {
    this.it.left = x;
  }
}

class ToRightOfSizeHandlerImpl extends Ptr<LengthPercentageOrAuto | null> {
  constructor(private readonly it: Pinned<SizeHandlerImpl>) {
    super();
  }

  get(): LengthPercentageOrAuto | null {
    return this.it.right;
  }

  set(x: LengthPercentageOrAuto | null): void {
    this.it.right = x;
  }
}

class ToTopOfSizeHandlerImpl extends Ptr<LengthPercentageOrAuto | null> {
  constructor(private readonly it: Pinned<SizeHandlerImpl>) {
    super();
  }

  get(): LengthPercentageOrAuto | null {
    return this.it.top;
  }

  set(x: LengthPercentageOrAuto | null): void {
    this.it.top = x;
  }
}

/** A value for the [inset](https://drafts.csswg.org/css-logical/#propdef-inset) shorthand property. */
export class Inset implements Value {
  constructor(
    readonly top: LengthPercentageOrAuto,
    readonly right: LengthPercentageOrAuto,
    readonly bottom: LengthPercentageOrAuto,
    readonly left: LengthPercentageOrAuto,
  ) {}

  clone(): Inset {
    return new Inset(
      cloneLengthPercentageOrAuto(this.top),
      cloneLengthPercentageOrAuto(this.right),
      cloneLengthPercentageOrAuto(this.bottom),
      cloneLengthPercentageOrAuto(this.left),
    );
  }

  equals(inset: Inset): boolean {
    return (
      equalsLengthPercentageOrAuto(this.top, inset.top) &&
      equalsLengthPercentageOrAuto(this.right, inset.right) &&
      equalsLengthPercentageOrAuto(this.bottom, inset.bottom) &&
      equalsLengthPercentageOrAuto(this.left, inset.left)
    );
  }

  static parse(input: Pinned<Parser>): Inset {
    "use inline";
    const r = pinned(Rect.parse_2(input));
    return new Inset(r.top, r.right, r.bottom, r.left);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return new Rect<LengthPercentageOrAuto>(this.top, this.right, this.bottom, this.left).toCss(
      dest,
      lengthPercentageOrAutoEq,
      lengthPercentageOrAutoToCssToCss,
    );
  }

  deepClone(): Inset {
    return this.clone();
  }

  eql(other: Inset): boolean {
    return this.equals(other);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): Inset {
    return Inset.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

/** A value for the [margin](https://drafts.csswg.org/css-box-4/#propdef-margin) shorthand property. */
export class Margin implements Value {
  constructor(
    readonly top: LengthPercentageOrAuto,
    readonly right: LengthPercentageOrAuto,
    readonly bottom: LengthPercentageOrAuto,
    readonly left: LengthPercentageOrAuto,
  ) {}

  clone(): Margin {
    return new Margin(
      cloneLengthPercentageOrAuto(this.top),
      cloneLengthPercentageOrAuto(this.right),
      cloneLengthPercentageOrAuto(this.bottom),
      cloneLengthPercentageOrAuto(this.left),
    );
  }

  equals(margin: Margin): boolean {
    return (
      equalsLengthPercentageOrAuto(this.top, margin.top) &&
      equalsLengthPercentageOrAuto(this.right, margin.right) &&
      equalsLengthPercentageOrAuto(this.bottom, margin.bottom) &&
      equalsLengthPercentageOrAuto(this.left, margin.left)
    );
  }

  static parse(input: Pinned<Parser>): Margin {
    "use inline";
    const r = pinned(Rect.parse_2(input));
    return new Margin(r.top, r.right, r.bottom, r.left);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return new Rect<LengthPercentageOrAuto>(this.top, this.right, this.bottom, this.left).toCss(
      dest,
      lengthPercentageOrAutoEq,
      lengthPercentageOrAutoToCssToCss,
    );
  }

  deepClone(): Margin {
    return this.clone();
  }

  eql(other: Margin): boolean {
    return this.equals(other);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): Margin {
    return Margin.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

/** A value for the [padding](https://drafts.csswg.org/css-box-4/#propdef-padding) shorthand property. */
export class Padding implements Value {
  constructor(
    readonly top: LengthPercentageOrAuto,
    readonly right: LengthPercentageOrAuto,
    readonly bottom: LengthPercentageOrAuto,
    readonly left: LengthPercentageOrAuto,
  ) {}

  clone(): Padding {
    return new Padding(
      cloneLengthPercentageOrAuto(this.top),
      cloneLengthPercentageOrAuto(this.right),
      cloneLengthPercentageOrAuto(this.bottom),
      cloneLengthPercentageOrAuto(this.left),
    );
  }

  equals(padding: Padding): boolean {
    return (
      equalsLengthPercentageOrAuto(this.top, padding.top) &&
      equalsLengthPercentageOrAuto(this.right, padding.right) &&
      equalsLengthPercentageOrAuto(this.bottom, padding.bottom) &&
      equalsLengthPercentageOrAuto(this.left, padding.left)
    );
  }

  static parse(input: Pinned<Parser>): Padding {
    "use inline";
    const r = pinned(Rect.parse_2(input));
    return new Padding(r.top, r.right, r.bottom, r.left);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return new Rect<LengthPercentageOrAuto>(this.top, this.right, this.bottom, this.left).toCss(
      dest,
      lengthPercentageOrAutoEq,
      lengthPercentageOrAutoToCssToCss,
    );
  }

  deepClone(): Padding {
    return this.clone();
  }

  eql(other: Padding): boolean {
    return this.equals(other);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): Padding {
    return Padding.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

/** A value for the [scroll-margin](https://drafts.csswg.org/css-scroll-snap/#scroll-margin) shorthand property. */
export class ScrollMargin implements Value {
  constructor(
    readonly top: LengthPercentageOrAuto,
    readonly right: LengthPercentageOrAuto,
    readonly bottom: LengthPercentageOrAuto,
    readonly left: LengthPercentageOrAuto,
  ) {}

  clone(): ScrollMargin {
    return new ScrollMargin(
      cloneLengthPercentageOrAuto(this.top),
      cloneLengthPercentageOrAuto(this.right),
      cloneLengthPercentageOrAuto(this.bottom),
      cloneLengthPercentageOrAuto(this.left),
    );
  }

  equals(scrollMargin: ScrollMargin): boolean {
    return (
      equalsLengthPercentageOrAuto(this.top, scrollMargin.top) &&
      equalsLengthPercentageOrAuto(this.right, scrollMargin.right) &&
      equalsLengthPercentageOrAuto(this.bottom, scrollMargin.bottom) &&
      equalsLengthPercentageOrAuto(this.left, scrollMargin.left)
    );
  }

  static parse(input: Pinned<Parser>): ScrollMargin {
    "use inline";
    const r = pinned(Rect.parse_2(input));
    return new ScrollMargin(r.top, r.right, r.bottom, r.left);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return new Rect<LengthPercentageOrAuto>(this.top, this.right, this.bottom, this.left).toCss(
      dest,
      lengthPercentageOrAutoEq,
      lengthPercentageOrAutoToCssToCss,
    );
  }

  deepClone(): ScrollMargin {
    return this.clone();
  }

  eql(other: ScrollMargin): boolean {
    return this.equals(other);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): ScrollMargin {
    return ScrollMargin.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

/** A value for the [scroll-padding](https://drafts.csswg.org/css-scroll-snap/#scroll-padding) shorthand property. */
export class ScrollPadding implements Value {
  constructor(
    readonly top: LengthPercentageOrAuto,
    readonly right: LengthPercentageOrAuto,
    readonly bottom: LengthPercentageOrAuto,
    readonly left: LengthPercentageOrAuto,
  ) {}

  clone(): ScrollPadding {
    return new ScrollPadding(
      cloneLengthPercentageOrAuto(this.top),
      cloneLengthPercentageOrAuto(this.right),
      cloneLengthPercentageOrAuto(this.bottom),
      cloneLengthPercentageOrAuto(this.left),
    );
  }

  equals(scrollPadding: ScrollPadding): boolean {
    return (
      equalsLengthPercentageOrAuto(this.top, scrollPadding.top) &&
      equalsLengthPercentageOrAuto(this.right, scrollPadding.right) &&
      equalsLengthPercentageOrAuto(this.bottom, scrollPadding.bottom) &&
      equalsLengthPercentageOrAuto(this.left, scrollPadding.left)
    );
  }

  static parse(input: Pinned<Parser>): ScrollPadding {
    "use inline";
    const r = pinned(Rect.parse_2(input));
    return new ScrollPadding(r.top, r.right, r.bottom, r.left);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return new Rect<LengthPercentageOrAuto>(this.top, this.right, this.bottom, this.left).toCss(
      dest,
      lengthPercentageOrAutoEq,
      lengthPercentageOrAutoToCssToCss,
    );
  }

  deepClone(): ScrollPadding {
    return this.clone();
  }

  eql(other: ScrollPadding): boolean {
    return this.equals(other);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): ScrollPadding {
    return ScrollPadding.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

/** A value for the [inset-block](https://drafts.csswg.org/css-logical/#propdef-inset-block) shorthand property. */
export class InsetBlock implements Value {
  constructor(
    /** The block start value. */
    readonly blockStart: LengthPercentageOrAuto,
    /** The block end value. */
    readonly blockEnd: LengthPercentageOrAuto,
  ) {}

  clone(): InsetBlock {
    return new InsetBlock(cloneLengthPercentageOrAuto(this.blockStart), cloneLengthPercentageOrAuto(this.blockEnd));
  }

  equals(insetBlock: InsetBlock): boolean {
    return (
      equalsLengthPercentageOrAuto(this.blockStart, insetBlock.blockStart) &&
      equalsLengthPercentageOrAuto(this.blockEnd, insetBlock.blockEnd)
    );
  }

  static parse(input: Pinned<Parser>): InsetBlock {
    "use inline";
    const s = Size2D.parse<LengthPercentageOrAuto, typeof OfLengthPercentageOrAuto>(input, OfLengthPercentageOrAuto);
    return new InsetBlock(s.a, s.b);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = lengthPercentageOrAutoToCss(this.blockStart, dest);
    if (result instanceof ThrownPrintErr) return result;
    if (!equalsLengthPercentageOrAuto(this.blockStart, this.blockEnd)) {
      const writeStr = dest.writeStr(letters(" "));
      if (writeStr instanceof ThrownPrintErr) return writeStr;
      const css = lengthPercentageOrAutoToCss(this.blockEnd, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  deepClone(): InsetBlock {
    return this.clone();
  }

  eql(other: InsetBlock): boolean {
    return this.equals(other);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): InsetBlock {
    return InsetBlock.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

/** A value for the [inset-inline](https://drafts.csswg.org/css-logical/#propdef-inset-inline) shorthand property. */
export class InsetInline implements Value {
  constructor(
    /** The inline start value. */
    readonly inlineStart: LengthPercentageOrAuto,
    /** The inline end value. */
    readonly inlineEnd: LengthPercentageOrAuto,
  ) {}

  clone(): InsetInline {
    return new InsetInline(cloneLengthPercentageOrAuto(this.inlineStart), cloneLengthPercentageOrAuto(this.inlineEnd));
  }

  equals(insetInline: InsetInline): boolean {
    return (
      equalsLengthPercentageOrAuto(this.inlineStart, insetInline.inlineStart) &&
      equalsLengthPercentageOrAuto(this.inlineEnd, insetInline.inlineEnd)
    );
  }

  static parse(input: Pinned<Parser>): InsetInline {
    "use inline";
    const s = Size2D.parse<LengthPercentageOrAuto, typeof OfLengthPercentageOrAuto>(input, OfLengthPercentageOrAuto);
    return new InsetInline(s.a, s.b);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = lengthPercentageOrAutoToCss(this.inlineStart, dest);
    if (result instanceof ThrownPrintErr) return result;
    if (!equalsLengthPercentageOrAuto(this.inlineStart, this.inlineEnd)) {
      const writeStr = dest.writeStr(letters(" "));
      if (writeStr instanceof ThrownPrintErr) return writeStr;
      const css = lengthPercentageOrAutoToCss(this.inlineEnd, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  deepClone(): InsetInline {
    return this.clone();
  }

  eql(other: InsetInline): boolean {
    return this.equals(other);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): InsetInline {
    return InsetInline.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

/** A value for the [margin-block](https://drafts.csswg.org/css-logical/#propdef-margin-block) shorthand property. */
export class MarginBlock implements Value {
  constructor(
    /** The block start value. */
    readonly blockStart: LengthPercentageOrAuto,
    /** The block end value. */
    readonly blockEnd: LengthPercentageOrAuto,
  ) {}

  clone(): MarginBlock {
    return new MarginBlock(cloneLengthPercentageOrAuto(this.blockStart), cloneLengthPercentageOrAuto(this.blockEnd));
  }

  equals(marginBlock: MarginBlock): boolean {
    return (
      equalsLengthPercentageOrAuto(this.blockStart, marginBlock.blockStart) &&
      equalsLengthPercentageOrAuto(this.blockEnd, marginBlock.blockEnd)
    );
  }

  static parse(input: Pinned<Parser>): MarginBlock {
    "use inline";
    const s = Size2D.parse<LengthPercentageOrAuto, typeof OfLengthPercentageOrAuto>(input, OfLengthPercentageOrAuto);
    return new MarginBlock(s.a, s.b);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = lengthPercentageOrAutoToCss(this.blockStart, dest);
    if (result instanceof ThrownPrintErr) return result;
    if (!equalsLengthPercentageOrAuto(this.blockStart, this.blockEnd)) {
      const writeStr = dest.writeStr(letters(" "));
      if (writeStr instanceof ThrownPrintErr) return writeStr;
      const css = lengthPercentageOrAutoToCss(this.blockEnd, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  deepClone(): MarginBlock {
    return this.clone();
  }

  eql(other: MarginBlock): boolean {
    return this.equals(other);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): MarginBlock {
    return MarginBlock.parse(input);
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
function keywordsGetAsciiCaseInsensitive(key: Bytes): CSSWideKeyword | null {
  switch (key.length) {
    case 5:
      if (isTextInAnyCase(key, "unset")) return CSSWideKeyword.Unset;
      break;
    case 6:
      if (isTextInAnyCase(key, "revert")) return CSSWideKeyword.Revert;
      break;
    case 7:
      if (isTextInAnyCase(key, "initial")) return CSSWideKeyword.Initial;
      if (isTextInAnyCase(key, "inherit")) return CSSWideKeyword.Inherit;
      break;
    case 12:
      if (isTextInAnyCase(key, "revert-layer")) return CSSWideKeyword.RevertLayer;
      break;
  }
  return null;
}

/** A value for the [margin-inline](https://drafts.csswg.org/css-logical/#propdef-margin-inline) shorthand property. */
export class MarginInline implements Value {
  constructor(
    /** The inline start value. */
    readonly inlineStart: LengthPercentageOrAuto,
    /** The inline end value. */
    readonly inlineEnd: LengthPercentageOrAuto,
  ) {}

  clone(): MarginInline {
    return new MarginInline(cloneLengthPercentageOrAuto(this.inlineStart), cloneLengthPercentageOrAuto(this.inlineEnd));
  }

  equals(marginInline: MarginInline): boolean {
    return (
      equalsLengthPercentageOrAuto(this.inlineStart, marginInline.inlineStart) &&
      equalsLengthPercentageOrAuto(this.inlineEnd, marginInline.inlineEnd)
    );
  }

  static parse(input: Pinned<Parser>): MarginInline {
    "use inline";
    const s = Size2D.parse<LengthPercentageOrAuto, typeof OfLengthPercentageOrAuto>(input, OfLengthPercentageOrAuto);
    return new MarginInline(s.a, s.b);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = lengthPercentageOrAutoToCss(this.inlineStart, dest);
    if (result instanceof ThrownPrintErr) return result;
    if (!equalsLengthPercentageOrAuto(this.inlineStart, this.inlineEnd)) {
      const writeStr = dest.writeStr(letters(" "));
      if (writeStr instanceof ThrownPrintErr) return writeStr;
      const css = lengthPercentageOrAutoToCss(this.inlineEnd, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  deepClone(): MarginInline {
    return this.clone();
  }

  eql(other: MarginInline): boolean {
    return this.equals(other);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): MarginInline {
    return MarginInline.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

function cssWideKeywordFromAsciiCaseInsensitive(ident: Bytes): CSSWideKeyword | null {
  return keywordsGetAsciiCaseInsensitive(ident);
}

export function cssWideKeywordParse(input: Pinned<Parser>): CSSWideKeyword {
  return EnumPropertyParse<CSSWideKeyword>(input, cssWideKeywordFromAsciiCaseInsensitive);
}

export function cssWideKeywordToCss(self: CSSWideKeyword, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<CSSWideKeyword>(self, dest, FromFrom);
}

function FromFrom(v: CSSWideKeyword): string {
  "use inline";
  switch (v) {
    case CSSWideKeyword.Initial:
      return "initial";
    case CSSWideKeyword.Inherit:
      return "inherit";
    case CSSWideKeyword.Unset:
      return "unset";
    case CSSWideKeyword.Revert:
      return "revert";
    default:
      return "revert-layer";
  }
}

/** A value for the [padding-block](https://drafts.csswg.org/css-logical/#propdef-padding-block) shorthand property. */
export class PaddingBlock implements Value {
  constructor(
    /** The block start value. */
    readonly blockStart: LengthPercentageOrAuto,
    /** The block end value. */
    readonly blockEnd: LengthPercentageOrAuto,
  ) {}

  clone(): PaddingBlock {
    return new PaddingBlock(cloneLengthPercentageOrAuto(this.blockStart), cloneLengthPercentageOrAuto(this.blockEnd));
  }

  equals(paddingBlock: PaddingBlock): boolean {
    return (
      equalsLengthPercentageOrAuto(this.blockStart, paddingBlock.blockStart) &&
      equalsLengthPercentageOrAuto(this.blockEnd, paddingBlock.blockEnd)
    );
  }

  static parse(input: Pinned<Parser>): PaddingBlock {
    "use inline";
    const s = Size2D.parse<LengthPercentageOrAuto, typeof OfLengthPercentageOrAuto>(input, OfLengthPercentageOrAuto);
    return new PaddingBlock(s.a, s.b);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = lengthPercentageOrAutoToCss(this.blockStart, dest);
    if (result instanceof ThrownPrintErr) return result;
    if (!equalsLengthPercentageOrAuto(this.blockStart, this.blockEnd)) {
      const writeStr = dest.writeStr(letters(" "));
      if (writeStr instanceof ThrownPrintErr) return writeStr;
      const css = lengthPercentageOrAutoToCss(this.blockEnd, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  deepClone(): PaddingBlock {
    return this.clone();
  }

  eql(other: PaddingBlock): boolean {
    return this.equals(other);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): PaddingBlock {
    return PaddingBlock.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

/** A value for the [padding-inline](https://drafts.csswg.org/css-logical/#propdef-padding-inline) shorthand property. */
export class PaddingInline implements Value {
  constructor(
    /** The inline start value. */
    readonly inlineStart: LengthPercentageOrAuto,
    /** The inline end value. */
    readonly inlineEnd: LengthPercentageOrAuto,
  ) {}

  clone(): PaddingInline {
    return new PaddingInline(cloneLengthPercentageOrAuto(this.inlineStart), cloneLengthPercentageOrAuto(this.inlineEnd));
  }

  equals(paddingInline: PaddingInline): boolean {
    return (
      equalsLengthPercentageOrAuto(this.inlineStart, paddingInline.inlineStart) &&
      equalsLengthPercentageOrAuto(this.inlineEnd, paddingInline.inlineEnd)
    );
  }

  static parse(input: Pinned<Parser>): PaddingInline {
    "use inline";
    const s = Size2D.parse<LengthPercentageOrAuto, typeof OfLengthPercentageOrAuto>(input, OfLengthPercentageOrAuto);
    return new PaddingInline(s.a, s.b);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = lengthPercentageOrAutoToCss(this.inlineStart, dest);
    if (result instanceof ThrownPrintErr) return result;
    if (!equalsLengthPercentageOrAuto(this.inlineStart, this.inlineEnd)) {
      const writeStr = dest.writeStr(letters(" "));
      if (writeStr instanceof ThrownPrintErr) return writeStr;
      const css = lengthPercentageOrAutoToCss(this.inlineEnd, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  deepClone(): PaddingInline {
    return this.clone();
  }

  eql(other: PaddingInline): boolean {
    return this.equals(other);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): PaddingInline {
    return PaddingInline.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

/** A value for the [scroll-margin-block](https://drafts.csswg.org/css-scroll-snap/#propdef-scroll-margin-block) shorthand property. */
export class ScrollMarginBlock implements Value {
  constructor(
    /** The block start value. */
    readonly blockStart: LengthPercentageOrAuto,
    /** The block end value. */
    readonly blockEnd: LengthPercentageOrAuto,
  ) {}

  clone(): ScrollMarginBlock {
    return new ScrollMarginBlock(cloneLengthPercentageOrAuto(this.blockStart), cloneLengthPercentageOrAuto(this.blockEnd));
  }

  equals(scrollMarginBlock: ScrollMarginBlock): boolean {
    return (
      equalsLengthPercentageOrAuto(this.blockStart, scrollMarginBlock.blockStart) &&
      equalsLengthPercentageOrAuto(this.blockEnd, scrollMarginBlock.blockEnd)
    );
  }

  static parse(input: Pinned<Parser>): ScrollMarginBlock {
    "use inline";
    const s = Size2D.parse<LengthPercentageOrAuto, typeof OfLengthPercentageOrAuto>(input, OfLengthPercentageOrAuto);
    return new ScrollMarginBlock(s.a, s.b);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = lengthPercentageOrAutoToCss(this.blockStart, dest);
    if (result instanceof ThrownPrintErr) return result;
    if (!equalsLengthPercentageOrAuto(this.blockStart, this.blockEnd)) {
      const writeStr = dest.writeStr(letters(" "));
      if (writeStr instanceof ThrownPrintErr) return writeStr;
      const css = lengthPercentageOrAutoToCss(this.blockEnd, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  deepClone(): ScrollMarginBlock {
    return this.clone();
  }

  eql(other: ScrollMarginBlock): boolean {
    return this.equals(other);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): ScrollMarginBlock {
    return ScrollMarginBlock.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

/** A value for the [scroll-margin-inline](https://drafts.csswg.org/css-scroll-snap/#propdef-scroll-margin-inline) shorthand property. */
export class ScrollMarginInline implements Value {
  constructor(
    /** The inline start value. */
    readonly inlineStart: LengthPercentageOrAuto,
    /** The inline end value. */
    readonly inlineEnd: LengthPercentageOrAuto,
  ) {}

  clone(): ScrollMarginInline {
    return new ScrollMarginInline(cloneLengthPercentageOrAuto(this.inlineStart), cloneLengthPercentageOrAuto(this.inlineEnd));
  }

  equals(scrollMarginInline: ScrollMarginInline): boolean {
    return (
      equalsLengthPercentageOrAuto(this.inlineStart, scrollMarginInline.inlineStart) &&
      equalsLengthPercentageOrAuto(this.inlineEnd, scrollMarginInline.inlineEnd)
    );
  }

  static parse(input: Pinned<Parser>): ScrollMarginInline {
    "use inline";
    const s = Size2D.parse<LengthPercentageOrAuto, typeof OfLengthPercentageOrAuto>(input, OfLengthPercentageOrAuto);
    return new ScrollMarginInline(s.a, s.b);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = lengthPercentageOrAutoToCss(this.inlineStart, dest);
    if (result instanceof ThrownPrintErr) return result;
    if (!equalsLengthPercentageOrAuto(this.inlineStart, this.inlineEnd)) {
      const writeStr = dest.writeStr(letters(" "));
      if (writeStr instanceof ThrownPrintErr) return writeStr;
      const css = lengthPercentageOrAutoToCss(this.inlineEnd, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  deepClone(): ScrollMarginInline {
    return this.clone();
  }

  eql(other: ScrollMarginInline): boolean {
    return this.equals(other);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): ScrollMarginInline {
    return ScrollMarginInline.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

/** A value for the [scroll-padding-block](https://drafts.csswg.org/css-scroll-snap/#propdef-scroll-padding-block) shorthand property. */
export class ScrollPaddingBlock implements Value {
  constructor(
    /** The block start value. */
    readonly blockStart: LengthPercentageOrAuto,
    /** The block end value. */
    readonly blockEnd: LengthPercentageOrAuto,
  ) {}

  clone(): ScrollPaddingBlock {
    return new ScrollPaddingBlock(cloneLengthPercentageOrAuto(this.blockStart), cloneLengthPercentageOrAuto(this.blockEnd));
  }

  equals(scrollPaddingBlock: ScrollPaddingBlock): boolean {
    return (
      equalsLengthPercentageOrAuto(this.blockStart, scrollPaddingBlock.blockStart) &&
      equalsLengthPercentageOrAuto(this.blockEnd, scrollPaddingBlock.blockEnd)
    );
  }

  static parse(input: Pinned<Parser>): ScrollPaddingBlock {
    "use inline";
    const s = Size2D.parse<LengthPercentageOrAuto, typeof OfLengthPercentageOrAuto>(input, OfLengthPercentageOrAuto);
    return new ScrollPaddingBlock(s.a, s.b);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = lengthPercentageOrAutoToCss(this.blockStart, dest);
    if (result instanceof ThrownPrintErr) return result;
    if (!equalsLengthPercentageOrAuto(this.blockStart, this.blockEnd)) {
      const writeStr = dest.writeStr(letters(" "));
      if (writeStr instanceof ThrownPrintErr) return writeStr;
      const css = lengthPercentageOrAutoToCss(this.blockEnd, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  deepClone(): ScrollPaddingBlock {
    return this.clone();
  }

  eql(other: ScrollPaddingBlock): boolean {
    return this.equals(other);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): ScrollPaddingBlock {
    return ScrollPaddingBlock.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

/** A value for the [scroll-padding-inline](https://drafts.csswg.org/css-scroll-snap/#propdef-scroll-padding-inline) shorthand property. */
export class ScrollPaddingInline implements Value {
  constructor(
    /** The inline start value. */
    readonly inlineStart: LengthPercentageOrAuto,
    /** The inline end value. */
    readonly inlineEnd: LengthPercentageOrAuto,
  ) {}

  clone(): ScrollPaddingInline {
    return new ScrollPaddingInline(cloneLengthPercentageOrAuto(this.inlineStart), cloneLengthPercentageOrAuto(this.inlineEnd));
  }

  equals(scrollPaddingInline: ScrollPaddingInline): boolean {
    return (
      equalsLengthPercentageOrAuto(this.inlineStart, scrollPaddingInline.inlineStart) &&
      equalsLengthPercentageOrAuto(this.inlineEnd, scrollPaddingInline.inlineEnd)
    );
  }

  static parse(input: Pinned<Parser>): ScrollPaddingInline {
    "use inline";
    const s = Size2D.parse<LengthPercentageOrAuto, typeof OfLengthPercentageOrAuto>(input, OfLengthPercentageOrAuto);
    return new ScrollPaddingInline(s.a, s.b);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = lengthPercentageOrAutoToCss(this.inlineStart, dest);
    if (result instanceof ThrownPrintErr) return result;
    if (!equalsLengthPercentageOrAuto(this.inlineStart, this.inlineEnd)) {
      const writeStr = dest.writeStr(letters(" "));
      if (writeStr instanceof ThrownPrintErr) return writeStr;
      const css = lengthPercentageOrAutoToCss(this.inlineEnd, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  deepClone(): ScrollPaddingInline {
    return this.clone();
  }

  eql(other: ScrollPaddingInline): boolean {
    return this.equals(other);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): ScrollPaddingInline {
    return ScrollPaddingInline.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

/** Selector for the four physical slots on `SizeHandler`. */
const enum PhysicalSlot {
  Top,
  Bottom,
  Left,
  Right,
}

/** Selector for the four logical slots on `SizeHandler`. */
const enum LogicalSlot {
  BlockStart,
  BlockEnd,
  InlineStart,
  InlineEnd,
}

class SizeSpec implements Value {
  unused: u8 = 0;

  constructor(
    readonly top: PropertyIdTag,
    readonly bottom: PropertyIdTag,
    readonly left: PropertyIdTag,
    readonly right: PropertyIdTag,
    readonly blockStart: PropertyIdTag,
    readonly blockEnd: PropertyIdTag,
    readonly inlineStart: PropertyIdTag,
    readonly inlineEnd: PropertyIdTag,
    readonly shorthand: PropertyIdTag,
    readonly blockShorthand: PropertyIdTag,
    readonly inlineShorthand: PropertyIdTag,
    readonly topId: PropertyId,
    readonly bottomId: PropertyId,
    readonly leftId: PropertyId,
    readonly rightId: PropertyId,
    readonly shorthandCategory: PropertyCategory,
    /** Optional prefix feature for the shorthand. */
    readonly feature: Feature | null,
    readonly shorthandFeature: Feature | null,
    readonly extractTop: (a: PropertyTableProperty) => LengthPercentageOrAuto,
    readonly extractBottom: (a: PropertyTableProperty) => LengthPercentageOrAuto,
    readonly extractLeft: (a: PropertyTableProperty) => LengthPercentageOrAuto,
    readonly extractRight: (a: PropertyTableProperty) => LengthPercentageOrAuto,
    readonly extractBlockStart: (a: PropertyTableProperty) => LengthPercentageOrAuto,
    readonly extractBlockEnd: (a: PropertyTableProperty) => LengthPercentageOrAuto,
    readonly extractInlineStart: (a: PropertyTableProperty) => LengthPercentageOrAuto,
    readonly extractInlineEnd: (a: PropertyTableProperty) => LengthPercentageOrAuto,
    /** `[top, right, bottom, left]` of the 4-field shorthand. */
    readonly extractShorthand: (
      a: PropertyTableProperty,
    ) => [LengthPercentageOrAuto, LengthPercentageOrAuto, LengthPercentageOrAuto, LengthPercentageOrAuto],
    /** `[start, end]`. */
    readonly extractBlockShorthand: (a: PropertyTableProperty) => [LengthPercentageOrAuto, LengthPercentageOrAuto],
    readonly extractInlineShorthand: (a: PropertyTableProperty) => [LengthPercentageOrAuto, LengthPercentageOrAuto],
    readonly makeTop: (a: LengthPercentageOrAuto) => PropertyTableProperty,
    readonly makeBottom: (a: LengthPercentageOrAuto) => PropertyTableProperty,
    readonly makeLeft: (a: LengthPercentageOrAuto) => PropertyTableProperty,
    readonly makeRight: (a: LengthPercentageOrAuto) => PropertyTableProperty,
    readonly makeBlockStart: (a: LengthPercentageOrAuto) => PropertyTableProperty,
    readonly makeBlockEnd: (a: LengthPercentageOrAuto) => PropertyTableProperty,
    readonly makeInlineStart: (a: LengthPercentageOrAuto) => PropertyTableProperty,
    readonly makeInlineEnd: (a: LengthPercentageOrAuto) => PropertyTableProperty,
    /** `(top, bottom, left, right)`. */
    readonly makeShorthand: (
      a: LengthPercentageOrAuto,
      b: LengthPercentageOrAuto,
      c: LengthPercentageOrAuto,
      d: LengthPercentageOrAuto,
    ) => PropertyTableProperty,
    readonly makeBlockShorthand: (a: LengthPercentageOrAuto, b: LengthPercentageOrAuto) => PropertyTableProperty,
    readonly makeInlineShorthand: (a: LengthPercentageOrAuto, b: LengthPercentageOrAuto) => PropertyTableProperty,
  ) {}
}

/** Generic margin/padding/inset/scroll-* handler. */
export class SizeHandler<S> implements Value {
  constructor(readonly inner: Inline<Pinned<SizeHandlerImpl>>) {}

  static default<S>(): SizeHandler<S> {
    return new SizeHandler<S>(SizeHandlerImpl.default());
  }

  handleProperty<SClass extends { readonly SPEC: Pinned<SizeSpec> }>(
    this: Pinned<SizeHandler<S>>,
    property: PropertyTableProperty,
    dest: Pinned<Vec<PropertyTableProperty>>,
    context: Pinned<PropertyHandlerContext>,
    classOfS: SClass,
  ): boolean {
    return this.inner.handleProperty(classOfS.SPEC, property, dest, context);
  }

  finalize<SClass extends { readonly SPEC: Pinned<SizeSpec> }>(
    this: Pinned<SizeHandler<S>>,
    dest: Pinned<Vec<PropertyTableProperty>>,
    context: Pinned<PropertyHandlerContext>,
    classOfS: SClass,
  ): void {
    this.inner.flush(classOfS.SPEC, dest, context);
  }
}

class SizeHandlerImpl implements Value {
  constructor(
    public top: LengthPercentageOrAuto | null,
    public bottom: LengthPercentageOrAuto | null,
    public left: LengthPercentageOrAuto | null,
    public right: LengthPercentageOrAuto | null,
    public blockStart: PropertyTableProperty | null,
    public blockEnd: PropertyTableProperty | null,
    public inlineStart: PropertyTableProperty | null,
    public inlineEnd: PropertyTableProperty | null,
    public hasAny: boolean,
    public category: PropertyCategory,
  ) {}

  static default(): SizeHandlerImpl {
    "use inline";
    return new SizeHandlerImpl(
      /* top */ null,
      /* bottom */ null,
      /* left */ null,
      /* right */ null,
      /* blockStart */ null,
      /* blockEnd */ null,
      /* inlineStart */ null,
      /* inlineEnd */ null,
      /* hasAny */ false,
      PropertyCategory.Physical,
    );
  }

  physicalSlotIsSome(this: Pinned<SizeHandlerImpl>, slot: PhysicalSlot): boolean {
    "use inline";
    switch (slot) {
      case PhysicalSlot.Top:
        return this.top !== null;
      case PhysicalSlot.Bottom:
        return this.bottom !== null;
      case PhysicalSlot.Left:
        return this.left !== null;
      default:
        return this.right !== null;
    }
  }

  logicalSlotIsSome(this: Pinned<SizeHandlerImpl>, slot: LogicalSlot): boolean {
    "use inline";
    switch (slot) {
      case LogicalSlot.BlockStart:
        return this.blockStart !== null;
      case LogicalSlot.BlockEnd:
        return this.blockEnd !== null;
      case LogicalSlot.InlineStart:
        return this.inlineStart !== null;
      default:
        return this.inlineEnd !== null;
    }
  }

  handleProperty(
    this: Pinned<SizeHandlerImpl>,
    spec: Pinned<SizeSpec>,
    property: PropertyTableProperty,
    dest: Pinned<Vec<PropertyTableProperty>>,
    context: Pinned<PropertyHandlerContext>,
  ): boolean {
    // Match on the *raw* union discriminant (`Property.variant_tag()`).
    // The `Unparsed` arm needs the inner `propertyId` to decide whether
    // the unparsed value belongs to this handler, so it stays a
    // structural match.
    if (property.kind === PropertyTablePropertyKind.Unparsed) {
      const unparsed = property.value;
      const id = propertyIdTag(unparsed.propertyId);
      if (
        id === spec.top ||
        id === spec.bottom ||
        id === spec.left ||
        id === spec.right ||
        id === spec.blockStart ||
        id === spec.blockEnd ||
        id === spec.inlineStart ||
        id === spec.inlineEnd ||
        id === spec.blockShorthand ||
        id === spec.inlineShorthand ||
        id === spec.shorthand
      ) {
        // Even if we weren't able to parse the value (e.g. due to var() references),
        // we can still add vendor prefixes to the property itself.
        if (id === spec.blockStart) {
          this.logicalPropertyHelper(
            spec,
            LogicalSlot.BlockStart,
            { kind: PropertyTablePropertyKind.Unparsed, value: pinned(unparsed.deepClone()) },
            dest,
            context,
          );
        } else if (id === spec.blockEnd) {
          this.logicalPropertyHelper(
            spec,
            LogicalSlot.BlockEnd,
            { kind: PropertyTablePropertyKind.Unparsed, value: pinned(unparsed.deepClone()) },
            dest,
            context,
          );
        } else if (id === spec.inlineStart) {
          this.logicalPropertyHelper(
            spec,
            LogicalSlot.InlineStart,
            { kind: PropertyTablePropertyKind.Unparsed, value: pinned(unparsed.deepClone()) },
            dest,
            context,
          );
        } else if (id === spec.inlineEnd) {
          this.logicalPropertyHelper(
            spec,
            LogicalSlot.InlineEnd,
            { kind: PropertyTablePropertyKind.Unparsed, value: pinned(unparsed.deepClone()) },
            dest,
            context,
          );
        } else {
          this.flush(spec, dest, context);
          dest.push({ kind: PropertyTablePropertyKind.Unparsed, value: pinned(unparsed.deepClone()) });
        }
      } else {
        return false;
      }
      return true;
    }
    const tag = propertyVariantTag(property);
    if (tag === spec.top) {
      this.propertyHelper(spec, PhysicalSlot.Top, spec.extractTop(property), PropertyCategory.Physical, dest, context);
    } else if (tag === spec.bottom) {
      this.propertyHelper(spec, PhysicalSlot.Bottom, spec.extractBottom(property), PropertyCategory.Physical, dest, context);
    } else if (tag === spec.left) {
      this.propertyHelper(spec, PhysicalSlot.Left, spec.extractLeft(property), PropertyCategory.Physical, dest, context);
    } else if (tag === spec.right) {
      this.propertyHelper(spec, PhysicalSlot.Right, spec.extractRight(property), PropertyCategory.Physical, dest, context);
    } else if (tag === spec.blockStart) {
      this.flushHelperLogical(spec, LogicalSlot.BlockStart, spec.extractBlockStart(property), PropertyCategory.Logical, dest, context);
      // Reconstruct via the spec's `make_X(extract_X)` pair.
      this.logicalPropertyHelper(
        spec,
        LogicalSlot.BlockStart,
        spec.makeBlockStart(cloneLengthPercentageOrAuto(spec.extractBlockStart(property))),
        dest,
        context,
      );
    } else if (tag === spec.blockEnd) {
      this.flushHelperLogical(spec, LogicalSlot.BlockEnd, spec.extractBlockEnd(property), PropertyCategory.Logical, dest, context);
      this.logicalPropertyHelper(
        spec,
        LogicalSlot.BlockEnd,
        spec.makeBlockEnd(cloneLengthPercentageOrAuto(spec.extractBlockEnd(property))),
        dest,
        context,
      );
    } else if (tag === spec.inlineStart) {
      this.flushHelperLogical(spec, LogicalSlot.InlineStart, spec.extractInlineStart(property), PropertyCategory.Logical, dest, context);
      this.logicalPropertyHelper(
        spec,
        LogicalSlot.InlineStart,
        spec.makeInlineStart(cloneLengthPercentageOrAuto(spec.extractInlineStart(property))),
        dest,
        context,
      );
    } else if (tag === spec.inlineEnd) {
      this.flushHelperLogical(spec, LogicalSlot.InlineEnd, spec.extractInlineEnd(property), PropertyCategory.Logical, dest, context);
      this.logicalPropertyHelper(
        spec,
        LogicalSlot.InlineEnd,
        spec.makeInlineEnd(cloneLengthPercentageOrAuto(spec.extractInlineEnd(property))),
        dest,
        context,
      );
    } else if (tag === spec.blockShorthand) {
      const val = spec.extractBlockShorthand(property);
      this.flushHelperLogical(spec, LogicalSlot.BlockStart, val[0], PropertyCategory.Logical, dest, context);
      this.flushHelperLogical(spec, LogicalSlot.BlockEnd, val[1], PropertyCategory.Logical, dest, context);
      this.logicalPropertyHelper(spec, LogicalSlot.BlockStart, spec.makeBlockStart(cloneLengthPercentageOrAuto(val[0])), dest, context);
      this.logicalPropertyHelper(spec, LogicalSlot.BlockEnd, spec.makeBlockEnd(cloneLengthPercentageOrAuto(val[1])), dest, context);
    } else if (tag === spec.inlineShorthand) {
      const val = spec.extractInlineShorthand(property);
      this.flushHelperLogical(spec, LogicalSlot.InlineStart, val[0], PropertyCategory.Logical, dest, context);
      this.flushHelperLogical(spec, LogicalSlot.InlineEnd, val[1], PropertyCategory.Logical, dest, context);
      this.logicalPropertyHelper(spec, LogicalSlot.InlineStart, spec.makeInlineStart(cloneLengthPercentageOrAuto(val[0])), dest, context);
      this.logicalPropertyHelper(spec, LogicalSlot.InlineEnd, spec.makeInlineEnd(cloneLengthPercentageOrAuto(val[1])), dest, context);
    } else if (tag === spec.shorthand) {
      const val = spec.extractShorthand(property);
      this.flushHelperPhysical(spec, PhysicalSlot.Top, val[0], spec.shorthandCategory, dest, context);
      this.flushHelperPhysical(spec, PhysicalSlot.Right, val[1], spec.shorthandCategory, dest, context);
      this.flushHelperPhysical(spec, PhysicalSlot.Bottom, val[2], spec.shorthandCategory, dest, context);
      this.flushHelperPhysical(spec, PhysicalSlot.Left, val[3], spec.shorthandCategory, dest, context);
      this.top = cloneLengthPercentageOrAuto(val[0]);
      this.right = cloneLengthPercentageOrAuto(val[1]);
      this.bottom = cloneLengthPercentageOrAuto(val[2]);
      this.left = cloneLengthPercentageOrAuto(val[3]);
      this.blockStart = null;
      this.blockEnd = null;
      this.inlineStart = null;
      this.inlineEnd = null;
      this.hasAny = true;
    } else {
      return false;
    }
    return true;
  }

  /** Flush helper for the four physical slots (`top`/`bottom`/`left`/`right`). */
  flushHelperPhysical(
    this: Pinned<SizeHandlerImpl>,
    spec: Pinned<SizeSpec>,
    field: PhysicalSlot,
    val: LengthPercentageOrAuto,
    category: PropertyCategory,
    dest: Pinned<Vec<PropertyTableProperty>>,
    context: Pinned<PropertyHandlerContext>,
  ): void {
    // If the category changes betweet logical and physical,
    // or if the value contains syntax that isn't supported across all targets,
    // preserve the previous value as a fallback.
    if (
      category !== this.category ||
      (this.physicalSlotIsSome(field) &&
        context.targets.browsers !== null &&
        !lengthPercentageOrAutoIsCompatible(val, context.targets.browsers))
    ) {
      this.flush(spec, dest, context);
    }
  }

  /** Flush helper for the four logical slots (`blockStart`/.../`inlineEnd`). */
  flushHelperLogical(
    this: Pinned<SizeHandlerImpl>,
    spec: Pinned<SizeSpec>,
    field: LogicalSlot,
    val: LengthPercentageOrAuto,
    category: PropertyCategory,
    dest: Pinned<Vec<PropertyTableProperty>>,
    context: Pinned<PropertyHandlerContext>,
  ): void {
    // If the category changes betweet logical and physical,
    // or if the value contains syntax that isn't supported across all targets,
    // preserve the previous value as a fallback.
    if (
      category !== this.category ||
      (this.logicalSlotIsSome(field) &&
        context.targets.browsers !== null &&
        !lengthPercentageOrAutoIsCompatible(val, context.targets.browsers))
    ) {
      this.flush(spec, dest, context);
    }
  }

  propertyHelper(
    this: Pinned<SizeHandlerImpl>,
    spec: Pinned<SizeSpec>,
    field: PhysicalSlot,
    val: LengthPercentageOrAuto,
    category: PropertyCategory,
    dest: Pinned<Vec<PropertyTableProperty>>,
    context: Pinned<PropertyHandlerContext>,
  ): void {
    this.flushHelperPhysical(spec, field, val, category, dest, context);
    const next = cloneLengthPercentageOrAuto(val);
    let lengthPercentageOrAuto: Aim<LengthPercentageOrAuto | null>;
    switch (field) {
      case PhysicalSlot.Top:
        lengthPercentageOrAuto = new ToTopOfSizeHandlerImpl(this);
        break;
      case PhysicalSlot.Bottom:
        lengthPercentageOrAuto = new ToBottomOfSizeHandlerImpl(this);
        break;
      case PhysicalSlot.Left:
        lengthPercentageOrAuto = new ToLeftOfSizeHandlerImpl(this);
        break;
      default:
        lengthPercentageOrAuto = new ToRightOfSizeHandlerImpl(this);
        break;
    }
    aim<LengthPercentageOrAuto | null>(lengthPercentageOrAuto, next);
    this.category = category;
    this.hasAny = true;
  }

  logicalPropertyHelper(
    this: Pinned<SizeHandlerImpl>,
    spec: Pinned<SizeSpec>,
    field: LogicalSlot,
    val: PropertyTableProperty,
    dest: Pinned<Vec<PropertyTableProperty>>,
    context: Pinned<PropertyHandlerContext>,
  ): void {
    // Assume unparsed properties might contain unsupported syntax that we must preserve as a fallback.
    if (this.category !== PropertyCategory.Logical || (this.logicalSlotIsSome(field) && val.kind === PropertyTablePropertyKind.Unparsed))
      this.flush(spec, dest, context);
    // Assigning over the Option drops the old value.
    let property: Aim<PropertyTableProperty | null>;
    switch (field) {
      case LogicalSlot.BlockStart:
        property = new ToBlockStartOfSizeHandlerImpl(this);
        break;
      case LogicalSlot.BlockEnd:
        property = new ToBlockEndOfSizeHandlerImpl(this);
        break;
      case LogicalSlot.InlineStart:
        property = new ToInlineStartOfSizeHandlerImpl(this);
        break;
      default:
        property = new ToInlineEndOfSizeHandlerImpl(this);
        break;
    }
    aim<PropertyTableProperty | null>(property, val);
    this.category = PropertyCategory.Logical;
    this.hasAny = true;
  }

  flush(
    this: Pinned<SizeHandlerImpl>,
    spec: Pinned<SizeSpec>,
    dest: Pinned<Vec<PropertyTableProperty>>,
    context: Pinned<PropertyHandlerContext>,
  ): void {
    if (!this.hasAny) return;
    this.hasAny = false;
    const top = this.top;
    this.top = null;
    const bottom = this.bottom;
    this.bottom = null;
    const left = this.left;
    this.left = null;
    const right = this.right;
    this.right = null;
    const feature = spec.feature;
    const logicalSupported = feature !== null ? !context.shouldCompileLogical(feature) : true;
    if (
      top !== null &&
      bottom !== null &&
      left !== null &&
      right !== null &&
      (spec.shorthand !== PropertyIdTag.Inset || logicalSupported)
    ) {
      dest.push(spec.makeShorthand(top, bottom, left, right));
    } else {
      if (top !== null) dest.push(spec.makeTop(top));
      if (bottom !== null) dest.push(spec.makeBottom(bottom));
      if (left !== null) dest.push(spec.makeLeft(left));
      if (right !== null) dest.push(spec.makeRight(right));
    }
    const old = this.blockStart;
    this.blockStart = null;
    let blockStart = old;
    const oldBlockEnd = this.blockEnd;
    this.blockEnd = null;
    let blockEnd = oldBlockEnd;
    const oldInlineStart = this.inlineStart;
    this.inlineStart = null;
    let inlineStart = oldInlineStart;
    const oldInlineEnd = this.inlineEnd;
    this.inlineEnd = null;
    let inlineEnd = oldInlineEnd;
    if (logicalSupported) {
      const ref = new Ref<PropertyTableProperty | null>(blockStart);
      const ref2 = new Ref<PropertyTableProperty | null>(blockEnd);
      SizeHandlerImpl.logicalSideHelper(spec, ref, ref2, LogicalSidePair.Block, logicalSupported, dest, context);
      blockStart = ref.value;
      blockEnd = ref2.value;
    } else {
      const ref = new Ref<PropertyTableProperty | null>(blockStart);
      SizeHandlerImpl.prop(ref, spec.blockStart, spec.extractBlockStart, spec.makeTop, spec.topId, dest, context);
      blockStart = ref.value;
      const ref2 = new Ref<PropertyTableProperty | null>(blockEnd);
      SizeHandlerImpl.prop(ref2, spec.blockEnd, spec.extractBlockEnd, spec.makeBottom, spec.bottomId, dest, context);
      blockEnd = ref2.value;
    }
    if (logicalSupported) {
      const ref = new Ref<PropertyTableProperty | null>(inlineStart);
      const ref2 = new Ref<PropertyTableProperty | null>(inlineEnd);
      SizeHandlerImpl.logicalSideHelper(spec, ref, ref2, LogicalSidePair.Inline, logicalSupported, dest, context);
      inlineStart = ref.value;
      inlineEnd = ref2.value;
      return;
    }
    if (inlineStart !== null || inlineEnd !== null) {
      // Raw union-tag equality, which is `false` for `Unparsed`.
      const startMatches = inlineStart !== null && propertyVariantTag(inlineStart) === spec.inlineStart;
      const endMatches = inlineEnd !== null && propertyVariantTag(inlineEnd) === spec.inlineEnd;
      const valuesEqual =
        startMatches &&
        endMatches &&
        equalsLengthPercentageOrAuto(spec.extractInlineStart(inlineStart!), spec.extractInlineEnd(inlineEnd!));
      if (startMatches && endMatches && valuesEqual) {
        const ref = new Ref<PropertyTableProperty | null>(inlineStart);
        SizeHandlerImpl.prop(ref, spec.inlineStart, spec.extractInlineStart, spec.makeLeft, spec.leftId, dest, context);
        inlineStart = ref.value;
        const ref2 = new Ref<PropertyTableProperty | null>(inlineEnd);
        SizeHandlerImpl.prop(ref2, spec.inlineEnd, spec.extractInlineEnd, spec.makeRight, spec.rightId, dest, context);
        inlineEnd = ref2.value;
        return;
      }
      const ref = new Ref<PropertyTableProperty | null>(inlineStart);
      SizeHandlerImpl.logicalPropHelper(
        ref,
        spec.inlineStart,
        spec.extractInlineStart,
        spec.makeLeft,
        spec.leftId,
        spec.makeRight,
        spec.rightId,
        dest,
        context,
      );
      inlineStart = ref.value;
      const ref2 = new Ref<PropertyTableProperty | null>(inlineEnd);
      SizeHandlerImpl.logicalPropHelper(
        ref2,
        spec.inlineEnd,
        spec.extractInlineEnd,
        spec.makeRight,
        spec.rightId,
        spec.makeLeft,
        spec.leftId,
        dest,
        context,
      );
      inlineEnd = ref2.value;
    }
  }

  static logicalPropHelper(
    val: Ref<PropertyTableProperty | null>,
    logical: PropertyIdTag,
    extractLogical: (a: PropertyTableProperty) => LengthPercentageOrAuto,
    makeLtr: (a: LengthPercentageOrAuto) => PropertyTableProperty,
    ltr: PropertyId,
    makeRtl: (a: LengthPercentageOrAuto) => PropertyTableProperty,
    rtl: PropertyId,
    dest: Pinned<Vec<PropertyTableProperty>>,
    context: Pinned<PropertyHandlerContext>,
  ): void {
    // _ = this; // autofix
    const v_ = val.value;
    if (v_ !== null) {
      // Raw discriminant comparison.
      if (propertyVariantTag(v_) === logical) {
        const v = extractLogical(v_);
        context.addLogicalRule(makeLtr(cloneLengthPercentageOrAuto(v)), makeRtl(cloneLengthPercentageOrAuto(v)));
        return;
      }
      const property = v_;
      if (property.kind === PropertyTablePropertyKind.Unparsed) {
        const v = property.value;
        context.addLogicalRule(
          { kind: PropertyTablePropertyKind.Unparsed, value: v.withPropertyId(ltr) },
          { kind: PropertyTablePropertyKind.Unparsed, value: v.withPropertyId(rtl) },
        );
      }
    }
  }

  static logicalSideHelper(
    spec: Pinned<SizeSpec>,
    start: Ref<PropertyTableProperty | null>,
    end: Ref<PropertyTableProperty | null>,
    logicalSidePairs: LogicalSidePair,
    logicalSupported: boolean,
    dest: Pinned<Vec<PropertyTableProperty>>,
    context: Pinned<PropertyHandlerContext>,
  ): void {
    // _ = this; // autofix
    const shorthandSupported =
      logicalSupported && (spec.shorthandFeature !== null ? !context.shouldCompileLogical(spec.shorthandFeature) : true);
    let startProp: PropertyIdTag;
    let endProp: PropertyIdTag;
    if (logicalSidePairs === LogicalSidePair.Block) {
      startProp = spec.blockStart;
      endProp = spec.blockEnd;
    } else {
      startProp = spec.inlineStart;
      endProp = spec.inlineEnd;
    }
    // Raw discriminant comparison. `variant_tag()` keeps `Unparsed` distinct so an
    // unparsed longhand falls through to the else branch and is appended
    // as-is, instead of hitting `unreachable!()` in `extract_*`.
    const propertyTableProperty = start.value;
    if (
      propertyTableProperty !== null &&
      propertyVariantTag(propertyTableProperty) === startProp &&
      end.value !== null &&
      propertyVariantTag(end.value) === endProp &&
      shorthandSupported
    ) {
      // The ≤2-field invariant is upheld structurally by `make_*_shorthand`.
      const startV =
        logicalSidePairs === LogicalSidePair.Block
          ? cloneLengthPercentageOrAuto(spec.extractBlockStart(start.value!))
          : cloneLengthPercentageOrAuto(spec.extractInlineStart(start.value!));
      const endV =
        logicalSidePairs === LogicalSidePair.Block
          ? cloneLengthPercentageOrAuto(spec.extractBlockEnd(end.value))
          : cloneLengthPercentageOrAuto(spec.extractInlineEnd(end.value));
      const prop =
        logicalSidePairs === LogicalSidePair.Block ? spec.makeBlockShorthand(startV, endV) : spec.makeInlineShorthand(startV, endV);
      dest.push(prop);
      return;
    }
    const s = start.value;
    start.value = null;
    if (s !== null) dest.push(s);
    const old = end.value;
    end.value = null;
    if (old !== null) dest.push(old);
  }

  static prop(
    val: Ref<PropertyTableProperty | null>,
    logical: PropertyIdTag,
    extractLogical: (a: PropertyTableProperty) => LengthPercentageOrAuto,
    makePhysical: (a: LengthPercentageOrAuto) => PropertyTableProperty,
    physical: PropertyId,
    dest: Pinned<Vec<PropertyTableProperty>>,
    context: Pinned<PropertyHandlerContext>,
  ): void {
    // _ = this; // autofix
    const v = val.value;
    if (v !== null) {
      // Raw discriminant comparison.
      if (propertyVariantTag(v) === logical) {
        // Clone instead of moving out of `&Property`;
        // `LengthPercentageOrAuto` is small.
        dest.push(makePhysical(cloneLengthPercentageOrAuto(extractLogical(v))));
        return;
      }
      const property = v;
      if (property.kind === PropertyTablePropertyKind.Unparsed) {
        dest.push({ kind: PropertyTablePropertyKind.Unparsed, value: property.value.withPropertyId(physical) });
      }
    }
  }
}

const enum LogicalSidePair {
  Block,
  Inline,
}

const INSET_SPEC_SPEC: Pinned<SizeSpec> = new SizeSpec(
  PropertyIdTag.Top,
  PropertyIdTag.Bottom,
  PropertyIdTag.Left,
  PropertyIdTag.Right,
  PropertyIdTag.InsetBlockStart,
  PropertyIdTag.InsetBlockEnd,
  PropertyIdTag.InsetInlineStart,
  PropertyIdTag.InsetInlineEnd,
  /* shorthand */ PropertyIdTag.Inset,
  /* blockShorthand */ PropertyIdTag.InsetBlock,
  /* inlineShorthand */ PropertyIdTag.InsetInline,
  { kind: PropertyIdKind.Top },
  { kind: PropertyIdKind.Bottom },
  { kind: PropertyIdKind.Left },
  { kind: PropertyIdKind.Right },
  /* shorthandCategory */ PropertyCategory.Physical,
  Feature.LogicalInset,
  /* shorthandFeature */ Feature.LogicalInset,
  p => {
    if (p.kind === PropertyTablePropertyKind.Top) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  p => {
    if (p.kind === PropertyTablePropertyKind.Bottom) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  p => {
    if (p.kind === PropertyTablePropertyKind.Left) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  p => {
    if (p.kind === PropertyTablePropertyKind.Right) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  /* extractBlockStart */ (p: PropertyTableProperty): LengthPercentageOrAuto => {
    if (p.kind === PropertyTablePropertyKind.InsetBlockStart) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  /* extractBlockEnd */ (p: PropertyTableProperty): LengthPercentageOrAuto => {
    if (p.kind === PropertyTablePropertyKind.InsetBlockEnd) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  /* extractInlineStart */ (p: PropertyTableProperty): LengthPercentageOrAuto => {
    if (p.kind === PropertyTablePropertyKind.InsetInlineStart) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  /* extractInlineEnd */ (p: PropertyTableProperty): LengthPercentageOrAuto => {
    if (p.kind === PropertyTablePropertyKind.InsetInlineEnd) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  /* extractShorthand */ (
    p: PropertyTableProperty,
  ): [LengthPercentageOrAuto, LengthPercentageOrAuto, LengthPercentageOrAuto, LengthPercentageOrAuto] => {
    if (p.kind === PropertyTablePropertyKind.Inset) {
      const v = p.value;
      return [v.top, v.right, v.bottom, v.left];
    }
    unreachable();
  },
  /* extractBlockShorthand */ (p: PropertyTableProperty): [LengthPercentageOrAuto, LengthPercentageOrAuto] => {
    if (p.kind === PropertyTablePropertyKind.InsetBlock) {
      const v = p.value;
      return [v.blockStart, v.blockEnd];
    }
    unreachable();
  },
  /* extractInlineShorthand */ (p: PropertyTableProperty): [LengthPercentageOrAuto, LengthPercentageOrAuto] => {
    if (p.kind === PropertyTablePropertyKind.InsetInline) {
      const v = p.value;
      return [v.inlineStart, v.inlineEnd];
    }
    unreachable();
  },
  a => {
    return { kind: PropertyTablePropertyKind.Top, value: a };
  },
  a => {
    return { kind: PropertyTablePropertyKind.Bottom, value: a };
  },
  a => {
    return { kind: PropertyTablePropertyKind.Left, value: a };
  },
  a => {
    return { kind: PropertyTablePropertyKind.Right, value: a };
  },
  /* makeBlockStart */ (a: LengthPercentageOrAuto): PropertyTableProperty => {
    return { kind: PropertyTablePropertyKind.InsetBlockStart, value: a };
  },
  /* makeBlockEnd */ (a: LengthPercentageOrAuto): PropertyTableProperty => {
    return { kind: PropertyTablePropertyKind.InsetBlockEnd, value: a };
  },
  /* makeInlineStart */ (a: LengthPercentageOrAuto): PropertyTableProperty => {
    return { kind: PropertyTablePropertyKind.InsetInlineStart, value: a };
  },
  /* makeInlineEnd */ (a: LengthPercentageOrAuto): PropertyTableProperty => {
    return { kind: PropertyTablePropertyKind.InsetInlineEnd, value: a };
  },
  /* makeShorthand */ (
    top: LengthPercentageOrAuto,
    bottom: LengthPercentageOrAuto,
    left: LengthPercentageOrAuto,
    right: LengthPercentageOrAuto,
  ): PropertyTableProperty => ({ kind: PropertyTablePropertyKind.Inset, value: new Inset(top, right, bottom, left) }),
  /* makeBlockShorthand */ (blockStart: LengthPercentageOrAuto, blockEnd: LengthPercentageOrAuto): PropertyTableProperty => ({
    kind: PropertyTablePropertyKind.InsetBlock,
    value: new InsetBlock(blockStart, blockEnd),
  }),
  /* makeInlineShorthand */ (inlineStart: LengthPercentageOrAuto, inlineEnd: LengthPercentageOrAuto): PropertyTableProperty => ({
    kind: PropertyTablePropertyKind.InsetInline,
    value: new InsetInline(inlineStart, inlineEnd),
  }),
);

const MARGIN_SPEC_SPEC: Pinned<SizeSpec> = new SizeSpec(
  PropertyIdTag.MarginTop,
  PropertyIdTag.MarginBottom,
  PropertyIdTag.MarginLeft,
  PropertyIdTag.MarginRight,
  PropertyIdTag.MarginBlockStart,
  PropertyIdTag.MarginBlockEnd,
  PropertyIdTag.MarginInlineStart,
  PropertyIdTag.MarginInlineEnd,
  /* shorthand */ PropertyIdTag.Margin,
  /* blockShorthand */ PropertyIdTag.MarginBlock,
  /* inlineShorthand */ PropertyIdTag.MarginInline,
  /* topId */ { kind: PropertyIdKind.MarginTop },
  /* bottomId */ { kind: PropertyIdKind.MarginBottom },
  /* leftId */ { kind: PropertyIdKind.MarginLeft },
  /* rightId */ { kind: PropertyIdKind.MarginRight },
  /* shorthandCategory */ PropertyCategory.Physical,
  Feature.LogicalMargin,
  /* shorthandFeature */ Feature.LogicalMarginShorthand,
  /* extractTop */ (p: PropertyTableProperty): LengthPercentageOrAuto => {
    if (p.kind === PropertyTablePropertyKind.MarginTop) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  /* extractBottom */ (p: PropertyTableProperty): LengthPercentageOrAuto => {
    if (p.kind === PropertyTablePropertyKind.MarginBottom) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  /* extractLeft */ (p: PropertyTableProperty): LengthPercentageOrAuto => {
    if (p.kind === PropertyTablePropertyKind.MarginLeft) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  /* extractRight */ (p: PropertyTableProperty): LengthPercentageOrAuto => {
    if (p.kind === PropertyTablePropertyKind.MarginRight) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  /* extractBlockStart */ (p: PropertyTableProperty): LengthPercentageOrAuto => {
    if (p.kind === PropertyTablePropertyKind.MarginBlockStart) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  /* extractBlockEnd */ (p: PropertyTableProperty): LengthPercentageOrAuto => {
    if (p.kind === PropertyTablePropertyKind.MarginBlockEnd) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  /* extractInlineStart */ (p: PropertyTableProperty): LengthPercentageOrAuto => {
    if (p.kind === PropertyTablePropertyKind.MarginInlineStart) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  /* extractInlineEnd */ (p: PropertyTableProperty): LengthPercentageOrAuto => {
    if (p.kind === PropertyTablePropertyKind.MarginInlineEnd) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  /* extractShorthand */ (
    p: PropertyTableProperty,
  ): [LengthPercentageOrAuto, LengthPercentageOrAuto, LengthPercentageOrAuto, LengthPercentageOrAuto] => {
    if (p.kind === PropertyTablePropertyKind.Margin) {
      const v = p.value;
      return [v.top, v.right, v.bottom, v.left];
    }
    unreachable();
  },
  /* extractBlockShorthand */ (p: PropertyTableProperty): [LengthPercentageOrAuto, LengthPercentageOrAuto] => {
    if (p.kind === PropertyTablePropertyKind.MarginBlock) {
      const v = p.value;
      return [v.blockStart, v.blockEnd];
    }
    unreachable();
  },
  /* extractInlineShorthand */ (p: PropertyTableProperty): [LengthPercentageOrAuto, LengthPercentageOrAuto] => {
    if (p.kind === PropertyTablePropertyKind.MarginInline) {
      const v = p.value;
      return [v.inlineStart, v.inlineEnd];
    }
    unreachable();
  },
  /* makeTop */ (a: LengthPercentageOrAuto): PropertyTableProperty => {
    return { kind: PropertyTablePropertyKind.MarginTop, value: a };
  },
  /* makeBottom */ (a: LengthPercentageOrAuto): PropertyTableProperty => {
    return { kind: PropertyTablePropertyKind.MarginBottom, value: a };
  },
  /* makeLeft */ (a: LengthPercentageOrAuto): PropertyTableProperty => {
    return { kind: PropertyTablePropertyKind.MarginLeft, value: a };
  },
  /* makeRight */ (a: LengthPercentageOrAuto): PropertyTableProperty => {
    return { kind: PropertyTablePropertyKind.MarginRight, value: a };
  },
  /* makeBlockStart */ (a: LengthPercentageOrAuto): PropertyTableProperty => {
    return { kind: PropertyTablePropertyKind.MarginBlockStart, value: a };
  },
  /* makeBlockEnd */ (a: LengthPercentageOrAuto): PropertyTableProperty => {
    return { kind: PropertyTablePropertyKind.MarginBlockEnd, value: a };
  },
  /* makeInlineStart */ (a: LengthPercentageOrAuto): PropertyTableProperty => {
    return { kind: PropertyTablePropertyKind.MarginInlineStart, value: a };
  },
  /* makeInlineEnd */ (a: LengthPercentageOrAuto): PropertyTableProperty => {
    return { kind: PropertyTablePropertyKind.MarginInlineEnd, value: a };
  },
  /* makeShorthand */ (
    top: LengthPercentageOrAuto,
    bottom: LengthPercentageOrAuto,
    left: LengthPercentageOrAuto,
    right: LengthPercentageOrAuto,
  ): PropertyTableProperty => ({ kind: PropertyTablePropertyKind.Margin, value: new Margin(top, right, bottom, left) }),
  /* makeBlockShorthand */ (blockStart: LengthPercentageOrAuto, blockEnd: LengthPercentageOrAuto): PropertyTableProperty => ({
    kind: PropertyTablePropertyKind.MarginBlock,
    value: new MarginBlock(blockStart, blockEnd),
  }),
  /* makeInlineShorthand */ (inlineStart: LengthPercentageOrAuto, inlineEnd: LengthPercentageOrAuto): PropertyTableProperty => ({
    kind: PropertyTablePropertyKind.MarginInline,
    value: new MarginInline(inlineStart, inlineEnd),
  }),
);

const PADDING_SPEC_SPEC: Pinned<SizeSpec> = new SizeSpec(
  PropertyIdTag.PaddingTop,
  PropertyIdTag.PaddingBottom,
  PropertyIdTag.PaddingLeft,
  PropertyIdTag.PaddingRight,
  PropertyIdTag.PaddingBlockStart,
  PropertyIdTag.PaddingBlockEnd,
  PropertyIdTag.PaddingInlineStart,
  PropertyIdTag.PaddingInlineEnd,
  /* shorthand */ PropertyIdTag.Padding,
  /* blockShorthand */ PropertyIdTag.PaddingBlock,
  /* inlineShorthand */ PropertyIdTag.PaddingInline,
  /* topId */ { kind: PropertyIdKind.PaddingTop },
  /* bottomId */ { kind: PropertyIdKind.PaddingBottom },
  /* leftId */ { kind: PropertyIdKind.PaddingLeft },
  /* rightId */ { kind: PropertyIdKind.PaddingRight },
  /* shorthandCategory */ PropertyCategory.Physical,
  Feature.LogicalPadding,
  /* shorthandFeature */ Feature.LogicalPaddingShorthand,
  /* extractTop */ (p: PropertyTableProperty): LengthPercentageOrAuto => {
    if (p.kind === PropertyTablePropertyKind.PaddingTop) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  /* extractBottom */ (p: PropertyTableProperty): LengthPercentageOrAuto => {
    if (p.kind === PropertyTablePropertyKind.PaddingBottom) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  /* extractLeft */ (p: PropertyTableProperty): LengthPercentageOrAuto => {
    if (p.kind === PropertyTablePropertyKind.PaddingLeft) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  /* extractRight */ (p: PropertyTableProperty): LengthPercentageOrAuto => {
    if (p.kind === PropertyTablePropertyKind.PaddingRight) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  /* extractBlockStart */ (p: PropertyTableProperty): LengthPercentageOrAuto => {
    if (p.kind === PropertyTablePropertyKind.PaddingBlockStart) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  /* extractBlockEnd */ (p: PropertyTableProperty): LengthPercentageOrAuto => {
    if (p.kind === PropertyTablePropertyKind.PaddingBlockEnd) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  /* extractInlineStart */ (p: PropertyTableProperty): LengthPercentageOrAuto => {
    if (p.kind === PropertyTablePropertyKind.PaddingInlineStart) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  /* extractInlineEnd */ (p: PropertyTableProperty): LengthPercentageOrAuto => {
    if (p.kind === PropertyTablePropertyKind.PaddingInlineEnd) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  /* extractShorthand */ (
    p: PropertyTableProperty,
  ): [LengthPercentageOrAuto, LengthPercentageOrAuto, LengthPercentageOrAuto, LengthPercentageOrAuto] => {
    if (p.kind === PropertyTablePropertyKind.Padding) {
      const v = p.value;
      return [v.top, v.right, v.bottom, v.left];
    }
    unreachable();
  },
  /* extractBlockShorthand */ (p: PropertyTableProperty): [LengthPercentageOrAuto, LengthPercentageOrAuto] => {
    if (p.kind === PropertyTablePropertyKind.PaddingBlock) {
      const v = p.value;
      return [v.blockStart, v.blockEnd];
    }
    unreachable();
  },
  /* extractInlineShorthand */ (p: PropertyTableProperty): [LengthPercentageOrAuto, LengthPercentageOrAuto] => {
    if (p.kind === PropertyTablePropertyKind.PaddingInline) {
      const v = p.value;
      return [v.inlineStart, v.inlineEnd];
    }
    unreachable();
  },
  /* makeTop */ (a: LengthPercentageOrAuto): PropertyTableProperty => {
    return { kind: PropertyTablePropertyKind.PaddingTop, value: a };
  },
  /* makeBottom */ (a: LengthPercentageOrAuto): PropertyTableProperty => {
    return { kind: PropertyTablePropertyKind.PaddingBottom, value: a };
  },
  /* makeLeft */ (a: LengthPercentageOrAuto): PropertyTableProperty => {
    return { kind: PropertyTablePropertyKind.PaddingLeft, value: a };
  },
  /* makeRight */ (a: LengthPercentageOrAuto): PropertyTableProperty => {
    return { kind: PropertyTablePropertyKind.PaddingRight, value: a };
  },
  /* makeBlockStart */ (a: LengthPercentageOrAuto): PropertyTableProperty => {
    return { kind: PropertyTablePropertyKind.PaddingBlockStart, value: a };
  },
  /* makeBlockEnd */ (a: LengthPercentageOrAuto): PropertyTableProperty => {
    return { kind: PropertyTablePropertyKind.PaddingBlockEnd, value: a };
  },
  /* makeInlineStart */ (a: LengthPercentageOrAuto): PropertyTableProperty => {
    return { kind: PropertyTablePropertyKind.PaddingInlineStart, value: a };
  },
  /* makeInlineEnd */ (a: LengthPercentageOrAuto): PropertyTableProperty => {
    return { kind: PropertyTablePropertyKind.PaddingInlineEnd, value: a };
  },
  /* makeShorthand */ (
    top: LengthPercentageOrAuto,
    bottom: LengthPercentageOrAuto,
    left: LengthPercentageOrAuto,
    right: LengthPercentageOrAuto,
  ): PropertyTableProperty => ({ kind: PropertyTablePropertyKind.Padding, value: new Padding(top, right, bottom, left) }),
  /* makeBlockShorthand */ (blockStart: LengthPercentageOrAuto, blockEnd: LengthPercentageOrAuto): PropertyTableProperty => ({
    kind: PropertyTablePropertyKind.PaddingBlock,
    value: new PaddingBlock(blockStart, blockEnd),
  }),
  /* makeInlineShorthand */ (inlineStart: LengthPercentageOrAuto, inlineEnd: LengthPercentageOrAuto): PropertyTableProperty => ({
    kind: PropertyTablePropertyKind.PaddingInline,
    value: new PaddingInline(inlineStart, inlineEnd),
  }),
);

const SCROLL_MARGIN_SPEC_SPEC: Pinned<SizeSpec> = new SizeSpec(
  PropertyIdTag.ScrollMarginTop,
  PropertyIdTag.ScrollMarginBottom,
  PropertyIdTag.ScrollMarginLeft,
  PropertyIdTag.ScrollMarginRight,
  PropertyIdTag.ScrollMarginBlockStart,
  PropertyIdTag.ScrollMarginBlockEnd,
  PropertyIdTag.ScrollMarginInlineStart,
  PropertyIdTag.ScrollMarginInlineEnd,
  /* shorthand */ PropertyIdTag.ScrollMargin,
  /* blockShorthand */ PropertyIdTag.ScrollMarginBlock,
  /* inlineShorthand */ PropertyIdTag.ScrollMarginInline,
  /* topId */ { kind: PropertyIdKind.ScrollMarginTop },
  /* bottomId */ { kind: PropertyIdKind.ScrollMarginBottom },
  /* leftId */ { kind: PropertyIdKind.ScrollMarginLeft },
  /* rightId */ { kind: PropertyIdKind.ScrollMarginRight },
  /* shorthandCategory */ PropertyCategory.Physical,
  /* feature */ null,
  /* shorthandFeature */ null,
  /* extractTop */ (p: PropertyTableProperty): LengthPercentageOrAuto => {
    if (p.kind === PropertyTablePropertyKind.ScrollMarginTop) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  /* extractBottom */ (p: PropertyTableProperty): LengthPercentageOrAuto => {
    if (p.kind === PropertyTablePropertyKind.ScrollMarginBottom) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  /* extractLeft */ (p: PropertyTableProperty): LengthPercentageOrAuto => {
    if (p.kind === PropertyTablePropertyKind.ScrollMarginLeft) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  /* extractRight */ (p: PropertyTableProperty): LengthPercentageOrAuto => {
    if (p.kind === PropertyTablePropertyKind.ScrollMarginRight) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  /* extractBlockStart */ (p: PropertyTableProperty): LengthPercentageOrAuto => {
    if (p.kind === PropertyTablePropertyKind.ScrollMarginBlockStart) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  /* extractBlockEnd */ (p: PropertyTableProperty): LengthPercentageOrAuto => {
    if (p.kind === PropertyTablePropertyKind.ScrollMarginBlockEnd) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  /* extractInlineStart */ (p: PropertyTableProperty): LengthPercentageOrAuto => {
    if (p.kind === PropertyTablePropertyKind.ScrollMarginInlineStart) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  /* extractInlineEnd */ (p: PropertyTableProperty): LengthPercentageOrAuto => {
    if (p.kind === PropertyTablePropertyKind.ScrollMarginInlineEnd) {
      const v = p.value;
      return v;
    }
    unreachable();
  },
  /* extractShorthand */ (
    p: PropertyTableProperty,
  ): [LengthPercentageOrAuto, LengthPercentageOrAuto, LengthPercentageOrAuto, LengthPercentageOrAuto] => {
    if (p.kind === PropertyTablePropertyKind.ScrollMargin) {
      const v = p.value;
      return [v.top, v.right, v.bottom, v.left];
    }
    unreachable();
  },
  /* extractBlockShorthand */ (p: PropertyTableProperty): [LengthPercentageOrAuto, LengthPercentageOrAuto] => {
    if (p.kind === PropertyTablePropertyKind.ScrollMarginBlock) {
      const v = p.value;
      return [v.blockStart, v.blockEnd];
    }
    unreachable();
  },
  /* extractInlineShorthand */ (p: PropertyTableProperty): [LengthPercentageOrAuto, LengthPercentageOrAuto] => {
    if (p.kind === PropertyTablePropertyKind.ScrollMarginInline) {
      const v = p.value;
      return [v.inlineStart, v.inlineEnd];
    }
    unreachable();
  },
  /* makeTop */ (a: LengthPercentageOrAuto): PropertyTableProperty => {
    return { kind: PropertyTablePropertyKind.ScrollMarginTop, value: a };
  },
  /* makeBottom */ (a: LengthPercentageOrAuto): PropertyTableProperty => {
    return { kind: PropertyTablePropertyKind.ScrollMarginBottom, value: a };
  },
  /* makeLeft */ (a: LengthPercentageOrAuto): PropertyTableProperty => {
    return { kind: PropertyTablePropertyKind.ScrollMarginLeft, value: a };
  },
  /* makeRight */ (a: LengthPercentageOrAuto): PropertyTableProperty => {
    return { kind: PropertyTablePropertyKind.ScrollMarginRight, value: a };
  },
  /* makeBlockStart */ (a: LengthPercentageOrAuto): PropertyTableProperty => {
    return { kind: PropertyTablePropertyKind.ScrollMarginBlockStart, value: a };
  },
  /* makeBlockEnd */ (a: LengthPercentageOrAuto): PropertyTableProperty => {
    return { kind: PropertyTablePropertyKind.ScrollMarginBlockEnd, value: a };
  },
  /* makeInlineStart */ (a: LengthPercentageOrAuto): PropertyTableProperty => {
    return { kind: PropertyTablePropertyKind.ScrollMarginInlineStart, value: a };
  },
  /* makeInlineEnd */ (a: LengthPercentageOrAuto): PropertyTableProperty => {
    return { kind: PropertyTablePropertyKind.ScrollMarginInlineEnd, value: a };
  },
  /* makeShorthand */ (
    top: LengthPercentageOrAuto,
    bottom: LengthPercentageOrAuto,
    left: LengthPercentageOrAuto,
    right: LengthPercentageOrAuto,
  ): PropertyTableProperty => ({ kind: PropertyTablePropertyKind.ScrollMargin, value: new ScrollMargin(top, right, bottom, left) }),
  /* makeBlockShorthand */ (blockStart: LengthPercentageOrAuto, blockEnd: LengthPercentageOrAuto): PropertyTableProperty => ({
    kind: PropertyTablePropertyKind.ScrollMarginBlock,
    value: new ScrollMarginBlock(blockStart, blockEnd),
  }),
  /* makeInlineShorthand */ (inlineStart: LengthPercentageOrAuto, inlineEnd: LengthPercentageOrAuto): PropertyTableProperty => ({
    kind: PropertyTablePropertyKind.ScrollMarginInline,
    value: new ScrollMarginInline(inlineStart, inlineEnd),
  }),
);

export class MarginSpec implements Value {
  static get SPEC(): Pinned<SizeSpec> {
    return MARGIN_SPEC_SPEC;
  }
}

export class PaddingSpec implements Value {
  static get SPEC(): Pinned<SizeSpec> {
    return PADDING_SPEC_SPEC;
  }
}

export class ScrollMarginSpec implements Value {
  static get SPEC(): Pinned<SizeSpec> {
    return SCROLL_MARGIN_SPEC_SPEC;
  }
}

export class InsetSpec implements Value {
  static get SPEC(): Pinned<SizeSpec> {
    return INSET_SPEC_SPEC;
  }
}
