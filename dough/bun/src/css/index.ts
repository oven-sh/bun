"use on demand";
"use among threads";
import { type Bytes, cut } from "../../rust/bytes.ts";
import { caught, unreachable } from "../../rust/core.ts";
import { Formatter } from "../../rust/formatting.ts";
import { Records } from "../../rust/records.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { letters } from "dough";
import {
  Combinator,
  GenericComponentKind,
  OfDimensionPercentageLengthValue,
  OfLength2,
  SpecificityAndFlags,
  ThrownParseErrorParserError,
  borderImageSideWidthClone,
  borderImageSideWidthEq,
  borderImageSideWidthParse,
  borderImageSideWidthToCss,
  borderSideWidthParseParse,
  computeSpecificity,
  cssColorClone,
  cssColorParseParse as cssColorParse,
  dimensionPercentageClone,
  dimensionPercentageParse,
  genericsToCss_BorderSideWidth,
  getFallbacksImage,
  getFallbacksImage_Image,
  lengthOrNumberClone,
  lengthOrNumberEq,
  lengthOrNumberParse,
  lengthOrNumberToCss,
  lengthPercentageOrAutoClone,
  lengthPercentageOrAutoParseParse,
  lengthValueClone,
  lineStyleParseParse,
  numberOrPercentageParse,
  spareParseErrorParserError,
  tokenToCssGeneric,
} from "../ahead.ts";
import { ThrownErrorError } from "../bun-core/error.ts";
import { startsWithCaseInsensitiveAscii } from "../bun-core/string/immutable.ts";
import { smallListAppend, smallListInsert, smallListLast, smallListLen, smallListPop, smallListSlice } from "../collections/index.ts";
import { ThrownPrintErr } from "../common/records.ts";
import type { Parser, ParserOptions, Token } from "./css-parser.ts";
import type { Printer } from "./printer.ts";
import type { Background } from "./properties/background.ts";
import type { BorderSideWidth, LineStyle } from "./properties/border.ts";
import type { BorderImageSideWidth } from "./properties/border-image.ts";
import type { GenericComponent, SelectorFlags } from "./selectors/parser.ts";
import type { Browsers, Targets } from "./targets.ts";
import type { CssColor } from "./values/color.ts";
import type { Image } from "./values/image.ts";
import type { Length, LengthOrNumber, LengthPercentageOrAuto, LengthValue } from "./values/length.ts";
import type { DimensionPercentage, NumberOrPercentage } from "./values/percentage.ts";
import { FmtAdapter } from "../io/write.ts";
import { Iter } from "../model/bitflags/iter.ts";
import { Flag } from "../model/bitflags/traits.ts";

/**
 * A generic value that represents a value with two components, e.g. a border radius.
 *
 * When serialized, only a single component will be written if both are equal.
 */
export class Size2D<T_, OfT extends { clone(self: T_): T_ }> implements Value {
  constructor(
    readonly a: T_,
    readonly b: T_,
    readonly ofT: OfT,
  ) {}

  static parse<T_, OfT extends { parse(input: Pinned<Parser>): T_; clone(self: T_): T_ }>(
    input: Pinned<Parser>,
    ofT: OfT,
  ): Size2D<T_, OfT> {
    return Size2D.parseWith(input, ofT.parse, ofT);
  }

  static parse_2(input: Pinned<Parser>): Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue> {
    return Size2D.parseWithDimensionPercentage(input, dimensionPercentageParse);
  }

  static parseWith<T_, OfT extends { clone(self: T_): T_ }>(
    input: Pinned<Parser>,
    parseFn: (a: Pinned<Parser>) => T_,
    ofT: OfT,
  ): Size2D<T_, OfT> {
    const first = parseFn(input);
    let second: T_;
    try {
      second = input.tryParse<T_>(parseFn);
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      second = ofT.clone(first);
    }
    return new Size2D<T_, OfT>(first, second, ofT);
  }

  static parseWithDimensionPercentage(
    input: Pinned<Parser>,
    parseFn: (a: Pinned<Parser>) => DimensionPercentage<LengthValue>,
  ): Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue> {
    "use inline";
    const first = parseFn(input);
    let second: DimensionPercentage<LengthValue>;
    try {
      second = input.tryParse<DimensionPercentage<LengthValue>>(parseFn);
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      second = dimensionPercentageClone(first, lengthValueClone);
    }
    return new Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue>(
      first,
      second,
      OfDimensionPercentageLengthValue,
    );
  }

  toCss<
    OfT extends { toCss(angle: T_, dest: Pinned<Printer>): true | ThrownPrintErr; eq(self: T_, other: T_): boolean; clone(self: T_): T_ },
  >(this: Size2D<T_, OfT>, dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = size2DValToCss(this.a, dest, this.ofT.toCss);
    if (result instanceof ThrownPrintErr) return result;
    if (!size2DValEql(this.b, this.a, this.ofT.eq)) {
      const writeStr = dest.writeStr(letters(" "));
      if (writeStr instanceof ThrownPrintErr) return writeStr;
      const val = size2DValToCss(this.b, dest, this.ofT.toCss);
      if (val instanceof ThrownPrintErr) return val;
    }
    return true;
  }

  deepClone<OfT extends { clone(self: T_): T_ }>(this: Size2D<T_, OfT>): Size2D<T_, OfT> {
    "use inline";
    // `T: Clone` covers this (Box payloads deep-clone via their Clone impls).
    return new Size2D<T_, OfT>(this.ofT.clone(this.a), this.ofT.clone(this.b), this.ofT);
  }

  static eql<T_, U extends { eq(self: T_, other: T_): boolean; clone(self: T_): T_ }>(lhs: Size2D<T_, U>, rhs: Size2D<T_, U>): boolean {
    "use inline";
    return lhs.ofT.eq(lhs.a, rhs.a) && lhs.ofT.eq(lhs.b, rhs.b);
  }

  eqlSize2DDimensionPercentageLengthValue<
    OfT extends { eq(dimensionPercentage: T_, other: T_): boolean; clone(dimensionPercentage: T_): T_ },
  >(this: Size2D<T_, OfT>, other: Size2D<T_, OfT>): boolean {
    return Size2D.eql(this, other);
  }

  deepCloneDeepClone(): Size2D<T_, OfT> {
    return this.deepClone();
  }

  static parseWithOptions(
    input: Pinned<Parser>,
    options: Pinned<ParserOptions>,
  ): Size2D<DimensionPercentage<LengthValue>, typeof OfDimensionPercentageLengthValue> {
    return Size2D.parse_2(input);
  }

  static parseWithOptions_2(input: Pinned<Parser>, options: Pinned<ParserOptions>): Size2D<Length, typeof OfLength2> {
    return Size2D.parse(input, OfLength2);
  }

  toCssPrinter<
    OfT extends {
      clone(dimensionPercentage: T_): T_;
      toCss(dimensionPercentage: T_, dest: Pinned<Printer>): true | ThrownPrintErr;
      eq(dimensionPercentage: T_, other: T_): boolean;
    },
  >(this: Size2D<T_, OfT>, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

/**
 * A generic value that represents a value with two components, e.g. a border radius.
 *
 * When serialized, only a single component will be written if both are equal.
 */
export class Size2DCssColor implements Value {
  unused: u8 = 0;

  constructor(
    readonly a: CssColor,
    readonly b: CssColor,
  ) {}

  static parse(input: Pinned<Parser>): Size2DCssColor {
    return Size2DCssColor.parseWith(input, cssColorParse);
  }

  static parseWith(input: Pinned<Parser>, parseFn: (a: Pinned<Parser>) => CssColor): Size2DCssColor {
    const first = parseFn(input);
    let second: CssColor;
    try {
      second = input.tryParse<CssColor>(parseFn);
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      second = cssColorClone(first);
    }
    return new Size2DCssColor(first, second);
  }
}

/**
 * A generic value that represents a value for four sides of a box,
 * e.g. border-width, margin, padding, etc.
 *
 * When serialized, as few components as possible are written when
 * there are duplicate values.
 */
export class Rect2<T_> implements Value {
  constructor(
    /** The top component. */
    readonly top: T_,
    /** The right component. */
    readonly right: T_,
    /** The bottom component. */
    readonly bottom: T_,
    /** The left component. */
    readonly left: T_,
  ) {}

  eql(other: Rect2<T_>, eq: (self: T_, other: T_) => boolean): boolean {
    return eq(this.top, other.top) && eq(this.right, other.right) && eq(this.bottom, other.bottom) && eq(this.left, other.left);
  }

  deepClone(clone: (self: T_) => T_): Rect2<T_> {
    // The `Clone` trait on `T` covers everything — the cheap-copy types
    // (`f32`, `NumberOrPercentage`, `LineStyle`) impl it as a bit copy.
    return new Rect2<T_>(clone(this.top), clone(this.right), clone(this.bottom), clone(this.left));
  }

  deepCloneNumberOrPercentage(this: Rect2<NumberOrPercentage>): Rect2<NumberOrPercentage> {
    "use inline";
    // The `Clone` trait on `T` covers everything — the cheap-copy types
    // (`f32`, `NumberOrPercentage`, `LineStyle`) impl it as a bit copy.
    return new Rect2<NumberOrPercentage>(this.top, this.right, this.bottom, this.left);
  }

  static all<T_>(val: T_, clone: (self: T_) => T_): Rect2<T_> {
    "use inline";
    return new Rect2<T_>(/* top */ clone(val), /* right */ clone(val), /* bottom */ clone(val), /* left */ val);
  }

  static parse<T_>(input: Pinned<Parser>, clone: (self: T_) => T_, rectValParse_LengthOrNumber: (i: Pinned<Parser>) => T_): Rect2<T_> {
    return Rect2.parseWith(input, rectValParse_LengthOrNumber, clone);
  }

  static parse_2(input: Pinned<Parser>): Rect2<NumberOrPercentage> {
    return Rect2.parseWithNumberOrPercentage(input, rectValParse_PercentageNumberOrPercentage2);
  }

  static parseWith<T_>(input: Pinned<Parser>, parseFn: (a: Pinned<Parser>) => T_, clone: (self: T_) => T_): Rect2<T_> {
    const first = parseFn(input);
    const second = caught(() => input.tryParse<T_>(parseFn), ThrownParseErrorParserError, spareParseErrorParserError);
    if (second instanceof ThrownParseErrorParserError) {
      // <first>
      return new Rect2<T_>(/* top */ clone(first), /* right */ clone(first), /* bottom */ clone(first), /* left */ first);
    }
    const third = caught(() => input.tryParse<T_>(parseFn), ThrownParseErrorParserError, spareParseErrorParserError);
    if (third instanceof ThrownParseErrorParserError) {
      // <first> <second>
      return new Rect2<T_>(/* top */ clone(first), /* right */ clone(second), /* bottom */ first, /* left */ second);
    }
    const fourth = caught(() => input.tryParse<T_>(parseFn), ThrownParseErrorParserError, spareParseErrorParserError);
    if (fourth instanceof ThrownParseErrorParserError) {
      // <first> <second> <third>
      return new Rect2<T_>(/* top */ first, /* right */ clone(second), /* bottom */ third, /* left */ second);
    }
    // <first> <second> <third> <fourth>
    return new Rect2<T_>(/* top */ first, /* right */ second, /* bottom */ third, /* left */ fourth);
  }

  static parseWithNumberOrPercentage(input: Pinned<Parser>, parseFn: (a: Pinned<Parser>) => NumberOrPercentage): Rect2<NumberOrPercentage> {
    const first = parseFn(input);
    const second = caught(() => input.tryParse<NumberOrPercentage>(parseFn), ThrownParseErrorParserError, spareParseErrorParserError);
    if (second instanceof ThrownParseErrorParserError) {
      // <first>
      return new Rect2<NumberOrPercentage>(/* top */ first, /* right */ first, /* bottom */ first, /* left */ first);
    }
    const third = caught(() => input.tryParse<NumberOrPercentage>(parseFn), ThrownParseErrorParserError, spareParseErrorParserError);
    if (third instanceof ThrownParseErrorParserError) {
      // <first> <second>
      return new Rect2<NumberOrPercentage>(/* top */ first, /* right */ second, /* bottom */ first, /* left */ second);
    }
    const fourth = caught(() => input.tryParse<NumberOrPercentage>(parseFn), ThrownParseErrorParserError, spareParseErrorParserError);
    if (fourth instanceof ThrownParseErrorParserError) {
      // <first> <second> <third>
      // <first> <second> <third> <fourth>
      return new Rect2<NumberOrPercentage>(/* top */ first, /* right */ second, /* bottom */ third, /* left */ second);
    }
    return new Rect2<NumberOrPercentage>(/* top */ first, /* right */ second, /* bottom */ third, /* left */ fourth);
  }

  toCss(
    dest: Pinned<Printer>,
    toCss: (borderImageSideWidth: T_, dest: Pinned<Printer>) => true | ThrownPrintErr,
    eq: (self: T_, other: T_) => boolean,
  ): true | ThrownPrintErr {
    const result = toCss(this.top, dest);
    if (result instanceof ThrownPrintErr) return result;
    const sameVertical = eq(this.top, this.bottom);
    const sameHorizontal = eq(this.right, this.left);
    if (sameVertical && sameHorizontal && eq(this.top, this.right)) return true;
    const writeStr = dest.writeStr(letters(" "));
    if (writeStr instanceof ThrownPrintErr) return writeStr;
    const css = toCss(this.right, dest);
    if (css instanceof ThrownPrintErr) return css;
    if (sameVertical && sameHorizontal) return true;
    const destWriteStr = dest.writeStr(letters(" "));
    if (destWriteStr instanceof ThrownPrintErr) return destWriteStr;
    const css2 = toCss(this.bottom, dest);
    if (css2 instanceof ThrownPrintErr) return css2;
    if (sameHorizontal) return true;
    const writeStr2 = dest.writeStr(letters(" "));
    if (writeStr2 instanceof ThrownPrintErr) return writeStr2;
    return toCss(this.left, dest);
  }

  isCompatible(browsers: Browsers, isCompatible: (borderImageSideWidth: T_, browsers: Browsers) => boolean): boolean {
    return (
      isCompatible(this.top, browsers) &&
      isCompatible(this.right, browsers) &&
      isCompatible(this.bottom, browsers) &&
      isCompatible(this.left, browsers)
    );
  }

  eqlRectBorderImageSideWidth(other: Rect2<T_>, eq: (self: T_, other: T_) => boolean): boolean {
    return this.eql(other, eq);
  }

  deepCloneDeepClone(clone: (self: T_) => T_): Rect2<T_> {
    return this.deepClone(clone);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): Rect2<BorderImageSideWidth> {
    return rectParse(input);
  }

  static parseWithOptions_2(input: Pinned<Parser>, options: Pinned<ParserOptions>): Rect2<LengthOrNumber> {
    return Rect2.parse(input, lengthOrNumberClone, rectValParse_LengthOrNumber2);
  }

  toCssPrinter(
    dest: Pinned<Printer>,
    toCss: (borderImageSideWidth: T_, dest: Pinned<Printer>) => true | ThrownPrintErr,
    eq: (self: T_, other: T_) => boolean,
  ): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest, toCss, eq);
  }
}

/**
 * A generic value that represents a value for four sides of a box,
 * e.g. border-width, margin, padding, etc.
 *
 * When serialized, as few components as possible are written when
 * there are duplicate values.
 */
export class Rect<T_> implements Value {
  unused: u8 = 0;

  constructor(
    /** The top component. */
    readonly top: T_,
    /** The right component. */
    readonly right: T_,
    /** The bottom component. */
    readonly bottom: T_,
    /** The left component. */
    readonly left: T_,
  ) {}

  static parse<T_>(input: Pinned<Parser>, clone: (self: T_) => T_, rectValParse_BorderSideWidth: (i: Pinned<Parser>) => T_): Rect<T_> {
    return Rect.parseWith(input, rectValParse_BorderSideWidth, clone);
  }

  static parse_2(input: Pinned<Parser>): Rect<LengthPercentageOrAuto> {
    return Rect.parseWith_2(input, rectValParse_LengthPercentageOrAuto2, lengthPercentageOrAutoClone);
  }

  static parseWith<T_>(input: Pinned<Parser>, parseFn: (a: Pinned<Parser>) => T_, clone: (self: T_) => T_): Rect<T_> {
    const first = parseFn(input);
    const second = caught(() => input.tryParse<T_>(parseFn), ThrownParseErrorParserError, spareParseErrorParserError);
    if (second instanceof ThrownParseErrorParserError) {
      // <first>
      return new Rect<T_>(/* top */ clone(first), /* right */ clone(first), /* bottom */ clone(first), /* left */ first);
    }
    const third = caught(() => input.tryParse<T_>(parseFn), ThrownParseErrorParserError, spareParseErrorParserError);
    if (third instanceof ThrownParseErrorParserError) {
      // <first> <second>
      return new Rect<T_>(/* top */ clone(first), /* right */ clone(second), /* bottom */ first, /* left */ second);
    }
    const fourth = caught(() => input.tryParse<T_>(parseFn), ThrownParseErrorParserError, spareParseErrorParserError);
    if (fourth instanceof ThrownParseErrorParserError) {
      // <first> <second> <third>
      return new Rect<T_>(/* top */ first, /* right */ clone(second), /* bottom */ third, /* left */ second);
    }
    // <first> <second> <third> <fourth>
    return new Rect<T_>(/* top */ first, /* right */ second, /* bottom */ third, /* left */ fourth);
  }

  static parseWith_2<T_>(input: Pinned<Parser>, parseFn: (a: Pinned<Parser>) => T_, clone: (dimensionPercentage: T_) => T_): Rect<T_> {
    const first = parseFn(input);
    const second = caught(() => input.tryParse<T_>(parseFn), ThrownParseErrorParserError, spareParseErrorParserError);
    if (second instanceof ThrownParseErrorParserError) {
      // <first>
      return new Rect<T_>(/* top */ clone(first), /* right */ clone(first), /* bottom */ clone(first), /* left */ first);
    }
    const third = caught(() => input.tryParse<T_>(parseFn), ThrownParseErrorParserError, spareParseErrorParserError);
    if (third instanceof ThrownParseErrorParserError) {
      // <first> <second>
      return new Rect<T_>(/* top */ clone(first), /* right */ clone(second), /* bottom */ first, /* left */ second);
    }
    const fourth = caught(() => input.tryParse<T_>(parseFn), ThrownParseErrorParserError, spareParseErrorParserError);
    if (fourth instanceof ThrownParseErrorParserError) {
      // <first> <second> <third>
      // <first> <second> <third> <fourth>
      return new Rect<T_>(/* top */ first, /* right */ clone(second), /* bottom */ third, /* left */ second);
    }
    return new Rect<T_>(/* top */ first, /* right */ second, /* bottom */ third, /* left */ fourth);
  }

  toCss(
    this: Pinned<Rect<T_>>,
    dest: Pinned<Printer>,
    eq: (self: T_, other: T_) => boolean,
    toCss: (borderSideWidth: T_, dest: Pinned<Printer>) => true | ThrownPrintErr,
  ): true | ThrownPrintErr {
    const result = genericsToCss_BorderSideWidth(this.top, dest, toCss);
    if (result instanceof ThrownPrintErr) return result;
    const sameVertical = eq(this.top, this.bottom);
    const sameHorizontal = eq(this.right, this.left);
    if (sameVertical && sameHorizontal && eq(this.top, this.right)) return true;
    const writeStr = dest.writeStr(letters(" "));
    if (writeStr instanceof ThrownPrintErr) return writeStr;
    const css = genericsToCss_BorderSideWidth(this.right, dest, toCss);
    if (css instanceof ThrownPrintErr) return css;
    if (sameVertical && sameHorizontal) return true;
    const destWriteStr = dest.writeStr(letters(" "));
    if (destWriteStr instanceof ThrownPrintErr) return destWriteStr;
    const css2 = genericsToCss_BorderSideWidth(this.bottom, dest, toCss);
    if (css2 instanceof ThrownPrintErr) return css2;
    if (sameHorizontal) return true;
    const writeStr2 = dest.writeStr(letters(" "));
    if (writeStr2 instanceof ThrownPrintErr) return writeStr2;
    return genericsToCss_BorderSideWidth(this.left, dest, toCss);
  }
}

export type VendorPrefix = u8;

/**
 * Top-level SelectorBuilder struct. This should be stack-allocated by the
 * consumer and never moved (because it contains a lot of inline data that
 * would be slow to memmov).
 *
 * After instantiation, callers may call the push_simple_selector() and
 * push_combinator() methods to append selector data as it is encountered
 * (from left to right). Once the process is complete, callers should invoke
 * build(), which transforms the contents of the SelectorBuilder into a heap-
 * allocated Selector and leaves the builder in a drained state.
 */
export class SelectorBuilder implements Value {
  constructor(
    /**
     * The entire sequence of simple selectors, from left to right, without combinators.
     *
     * We make this large because the result of parsing a selector is fed into a new
     * Arc-ed allocation, so any spilled vec would be a wasted allocation. Also,
     * Components are large enough that we don't have much cache locality benefit
     * from reserving stack space for fewer of them.
     */
    readonly simpleSelectors: Inline<Pinned<Vec<GenericComponent>>>,
    /** The combinators, and the length of the compound selector to their left. */
    readonly combinators: Inline<Pinned<Vec<[Combinator, usize]>>>,
    /** The length of the current compound selector. */
    public currentLen: usize,
    readonly alloc: true | null,
  ) {}

  static initIn(alloc: true | null): SelectorBuilder {
    "use inline";
    return new SelectorBuilder(
      /* simpleSelectors */ new Vec<GenericComponent>(1024),
      /* combinators */ new Vec<[Combinator, usize]>(384),
      /* currentLen */ 0,
      alloc,
    );
  }

  /** Returns true if combinators have ever been pushed to this builder. */
  hasCombinators(this: Pinned<SelectorBuilder>): boolean {
    return smallListLen(this.combinators) > 0;
  }

  /**
   * Completes the current compound selector and starts a new one, delimited
   * by the given combinator.
   */
  pushCombinator(this: Pinned<SelectorBuilder>, combinator: Combinator): void {
    "use inline";
    // `SmallList` owns its spill buffer (global arena); the `bump` field
    // is retained for `BuildResult.components` (BumpVec) only.
    smallListAppend<[Combinator, usize]>(this.combinators, [combinator, this.currentLen]);
    this.currentLen = 0;
  }

  /** Pushes a simple selector onto the current compound selector. */
  pushSimpleSelector(this: Pinned<SelectorBuilder>, ss: GenericComponent): void {
    "use inline";
    smallListAppend(this.simpleSelectors, ss);
    this.currentLen++;
  }

  lastSimpleSelector(this: Pinned<SelectorBuilder>): GenericComponent | null {
    return smallListLast<GenericComponent, Vec<GenericComponent>>(this.simpleSelectors);
  }

  addNestingPrefix(this: Pinned<SelectorBuilder>): void {
    "use inline";
    smallListInsert(this.combinators, 0, [Combinator.Descendant, 1]);
    smallListInsert(this.simpleSelectors, 0, { kind: GenericComponentKind.Nesting });
  }

  /**
   * Consumes the builder, producing a Selector.
   *
   * *NOTE*: This will free all allocated memory in the builder
   */
  build(this: Pinned<SelectorBuilder>, flags: SelectorFlags): BuildResult {
    "use inline";
    const specificity = computeSpecificity(smallListSlice<Vec<GenericComponent>, GenericComponent>(this.simpleSelectors));
    // `buildWithSpecificityAndFlags()` drains the contents; `Drop` on
    // `SelectorBuilder` frees the SmallList capacity when the builder goes
    // out of scope.
    return this.buildWithSpecificityAndFlags(new SpecificityAndFlags(specificity, flags));
  }

  /**
   * Builds a selector with the given specificity and flags.
   *
   * PERF:
   * Recall that this code is ported from servo, which optimizes for matching speed, so
   * the final AST has the components of the selector stored in reverse order, which is
   * optimized for matching.
   *
   * We don't really care about matching selectors, and storing the components in reverse
   * order requires additional allocations, and undoing the reversal when serializing the
   * selector. So we could just change this code to store the components in the same order
   * as the source.
   */
  buildWithSpecificityAndFlags(this: Pinned<SelectorBuilder>, spec: SpecificityAndFlags): BuildResult {
    const components = pinned(new Vec<GenericComponent>());
    let compoundLen: usize = this.currentLen;
    for (;;) {
      const start = this.simpleSelectors.length - compoundLen;
      for (const component of this.simpleSelectors.drainFrom(start)) components.push(component);
      const combinator2 = smallListPop(this.combinators);
      if (combinator2 === null) break;
      const [combinator, len] = combinator2;
      components.push({ kind: GenericComponentKind.Combinator, value: combinator });
      compoundLen = len;
    }
    return new BuildResult(spec, components);
  }
}

export function internalBitFlagsDefault(): u8 {
  return 0;
}

function size2DValToCss<T_>(
  val: T_,
  dest: Pinned<Printer>,
  toCss: (angle: T_, dest: Pinned<Printer>) => true | ThrownPrintErr,
): true | ThrownPrintErr {
  "use inline";
  // f32 → CSSNumberFns::to_css, else → val.to_css — unified under `ToCss` trait.
  return toCss(val, dest);
}

class BuildResult implements Value {
  constructor(
    readonly specificityAndFlags: SpecificityAndFlags,
    readonly components: Pinned<Vec<GenericComponent>>,
  ) {}
}

/**
 * `getFallbacks` for `ImageFallback` element types.
 * The TextShadow variant is `getFallbacksTextShadow`.
 *
 * Free-standing (was an inherent on `SmallList<T,1>`) so it can live in this
 * crate now that `SmallList` is foreign. The lone caller threads `self`
 * explicitly.
 */
export function getFallbacks(this_: Pinned<Records<Background>>, targets: Pinned<Targets>): Vec<Pinned<Records<Background>>> {
  return getFallbacksImage(this_, targets);
}

/**
 * `getFallbacks` for `ImageFallback` element types.
 * The TextShadow variant is `getFallbacksTextShadow`.
 *
 * Free-standing (was an inherent on `SmallList<T,1>`) so it can live in this
 * crate now that `SmallList` is foreign. The lone caller threads `self`
 * explicitly.
 */
export function getFallbacks_Image(this_: Pinned<Vec<Image>>, targets: Pinned<Targets>): Vec<Pinned<Vec<Image>>> {
  return getFallbacksImage_Image(this_, targets);
}

export function rectParse(input: Pinned<Parser>): Rect2<BorderImageSideWidth> {
  return Rect2.parseWith(input, rectValParse_BorderImageSideWidth2, borderImageSideWidthClone);
}

function size2DValEql<T_>(lhs: T_, rhs: T_, eq: (self: T_, other: T_) => boolean): boolean {
  "use inline";
  // f32 → `lhs.* == rhs.*`, else → `lhs.eql(rhs)` — unified under PartialEq.
  return eq(lhs, rhs);
}

export function printErrName(): string {
  return "CSSPrintError";
}

function rectValParse<T_>(i: Pinned<Parser>, parse: (input: Pinned<Parser>) => T_): T_ {
  return parse(i);
}

export function vendorPrefixFromNameStr(name: string): VendorPrefix {
  "use inline";
  if (name === "none") return VENDOR_PREFIX_NONE;
  if (name === "webkit") return VENDOR_PREFIX_WEBKIT;
  if (name === "moz") return VENDOR_PREFIX_MOZ;
  if (name === "ms") return VENDOR_PREFIX_MS;
  if (name === "o") return VENDOR_PREFIX_O;
  unreachable();
}

/** Returns VendorPrefix::None if empty. */
export function vendorPrefixOrNone(self: VendorPrefix): VendorPrefix {
  return vendorPrefixOr(self, VENDOR_PREFIX_NONE);
}

/** **WARNING**: NOT THE SAME as bitwise-or!! */
export function vendorPrefixOr(self: VendorPrefix, other: VendorPrefix): VendorPrefix {
  "use inline";
  if (self === 0) return other;
  return self;
}

export function vendorPrefixAsBits(self: VendorPrefix): u8 {
  return self;
}

/**
 * Detects a leading vendor prefix on `name` (case-insensitive, ASCII) and
 * returns it together with the slice that follows the prefix.
 *
 * Returns `(VendorPrefix.NONE, name)` when no prefix matches. Prefix forms
 * are the canonical dash-terminated spellings (`-webkit-`, `-moz-`, `-o-`,
 * `-ms-`); callers that previously matched without the trailing dash were
 * only correct because their input domain was already constrained.
 */
export function vendorPrefixStripFrom(name: Bytes): [VendorPrefix, Bytes] {
  if (startsWithCaseInsensitiveAscii(name, letters("-webkit-"))) return [VENDOR_PREFIX_WEBKIT, cut(name, 8)];
  if (startsWithCaseInsensitiveAscii(name, letters("-moz-"))) return [VENDOR_PREFIX_MOZ, cut(name, 5)];
  if (startsWithCaseInsensitiveAscii(name, letters("-o-"))) return [VENDOR_PREFIX_O, cut(name, 3)];
  if (startsWithCaseInsensitiveAscii(name, letters("-ms-"))) return [VENDOR_PREFIX_MS, cut(name, 4)];
  return [VENDOR_PREFIX_NONE, name];
}

/** Cross-source location (carries a source-map source index). */
export class Location implements Value {
  constructor(
    /** The index of the source file within the source map. */
    readonly sourceIndex: u32,
    /** The line number, starting at 0. */
    readonly line: u32,
    /** The column number within a line, starting at 1. Counted in UTF-16 code units. */
    readonly column: u32,
  ) {}

  static default(): Location {
    return new Location(0, 0, 0);
  }
}

/**
 * Yield a set of contained flags values.
 *
 * Each yielded flags value will correspond to a defined named flag. Any unknown bits
 * will be yielded together as a final flags value.
 */
export function vendorPrefixIter(self: VendorPrefix): Iter {
  return Iter.privateConstNew(VENDOR_PREFIX_FLAGS, self, self);
}

export function tokenFmt(self: Token, f: Formatter): true | null {
  "use inline";
  try {
    tokenToCssGeneric(self, FmtAdapter.new<Formatter, Formatter>(f));
    return true;
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return null;
  }
}

/** The `-moz` vendor prefix. 0b00000100 */
export const VENDOR_PREFIX_MOZ: VendorPrefix = 4;

/** The `-ms` vendor prefix. 0b00001000 */
export const VENDOR_PREFIX_MS: VendorPrefix = 8;

/** No vendor prefixes. 0b00000001 */
export const VENDOR_PREFIX_NONE: VendorPrefix = 1;

/** The `-o` vendor prefix. 0b00010000 */
export const VENDOR_PREFIX_O: VendorPrefix = 16;

/** The `-webkit` vendor prefix. 0b00000010 */
export const VENDOR_PREFIX_WEBKIT: VendorPrefix = 2;

const VENDOR_PREFIX_FLAGS: Lasting<Flag[]> = [
  Flag.new("NONE", VENDOR_PREFIX_NONE),
  Flag.new("WEBKIT", VENDOR_PREFIX_WEBKIT),
  Flag.new("MOZ", VENDOR_PREFIX_MOZ),
  Flag.new("MS", VENDOR_PREFIX_MS),
  Flag.new("O", VENDOR_PREFIX_O),
];

export function rectValParse_LengthOrNumber2(i: Pinned<Parser>): LengthOrNumber {
  return rectValParse<LengthOrNumber>(i, lengthOrNumberParse);
}

function rectValParse_BorderImageSideWidth2(i: Pinned<Parser>): BorderImageSideWidth {
  return rectValParse<BorderImageSideWidth>(i, borderImageSideWidthParse);
}

function rectValParse_LengthPercentageOrAuto2(i: Pinned<Parser>): LengthPercentageOrAuto {
  return rectValParse<LengthPercentageOrAuto>(i, lengthPercentageOrAutoParseParse);
}

function rectValParse_PercentageNumberOrPercentage2(i: Pinned<Parser>): NumberOrPercentage {
  return rectValParse<NumberOrPercentage>(i, numberOrPercentageParse);
}

export function rectValParse_CssColor2(i: Pinned<Parser>): CssColor {
  return rectValParse<CssColor>(i, cssColorParse);
}

export function rectValParse_LineStyle2(i: Pinned<Parser>): LineStyle {
  return rectValParse<LineStyle>(i, lineStyleParseParse);
}

export function rectValParse_BorderSideWidth2(i: Pinned<Parser>): BorderSideWidth {
  return rectValParse<BorderSideWidth>(i, borderSideWidthParseParse);
}

export function rectToCssToCss_LengthOrNumber(rect: Rect2<LengthOrNumber>, dest: Pinned<Printer>): true | ThrownPrintErr {
  return rect.toCssPrinter(dest, lengthOrNumberToCss, lengthOrNumberEq);
}

export function rectToCssToCss_BorderImageSideWidth(rect: Rect2<BorderImageSideWidth>, dest: Pinned<Printer>): true | ThrownPrintErr {
  return rect.toCssPrinter(dest, borderImageSideWidthToCss, borderImageSideWidthEq);
}

export function rectDeepCloneDeepClone_LengthOrNumber(rect: Rect2<LengthOrNumber>): Rect2<LengthOrNumber> {
  return rect.deepCloneDeepClone(lengthOrNumberClone);
}

export function rectDeepCloneDeepClone_BorderImageSideWidth(rect: Rect2<BorderImageSideWidth>): Rect2<BorderImageSideWidth> {
  return rect.deepCloneDeepClone(borderImageSideWidthClone);
}

export function rectEql_LengthOrNumber(rect: Rect2<LengthOrNumber>, other: Rect2<LengthOrNumber>): boolean {
  return rect.eql(other, lengthOrNumberEq);
}

export function rectEql_BorderImageSideWidth(rect: Rect2<BorderImageSideWidth>, other: Rect2<BorderImageSideWidth>): boolean {
  return rect.eql(other, borderImageSideWidthEq);
}
