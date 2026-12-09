"use on demand";
"use among threads";
import { caught } from "../../../rust/core.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { smallListAppend, smallListInitCapacity_BoxShadow1, smallListLen, smallListSlice } from "../../collections/index.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { ownEql3 } from "../../common/traits.ts";
import type { PropertyHandlerContext } from "../context.ts";
import type { Parser } from "../css-parser.ts";
import { BasicParseErrorKindTag, ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import { smallListDeepClone_BoxShadow1, smallListEql, smallListIsCompatible_BoxShadow1 } from "../generics.ts";
import { VENDOR_PREFIX_NONE, type VendorPrefix } from "../index.ts";
import { Feature } from "../prefixes.ts";
import type { Printer } from "../printer.ts";
import { PropertyIdTag, type PropertyTableProperty, PropertyTablePropertyKind, propertyIdTag } from "./property-table.ts";
import type { Browsers } from "../targets.ts";
import {
  COLOR_FALLBACK_KIND_LAB,
  COLOR_FALLBACK_KIND_P3,
  COLOR_FALLBACK_KIND_RGB,
  type ColorFallbackKind,
  type CssColor,
  CssColorKind,
  cssColorDeepClone,
  cssColorEql,
  cssColorGetNecessaryFallbacks,
  cssColorIsCompatible,
  cssColorParse,
  cssColorToCss,
  cssColorToLab,
  cssColorToP3,
  cssColorToRgb,
} from "../values/color.ts";
import { type Length, cloneLength, equalsLength, lengthIsCompatible, lengthParse, lengthToCss, lengthZero } from "../values/length.ts";

/** A value for the [box-shadow](https://drafts.csswg.org/css-backgrounds/#box-shadow) property. */
export class BoxShadow implements Value {
  constructor(
    /** The color of the box shadow. */
    public color: CssColor,
    /** The x offset of the shadow. */
    public xOffset: Length,
    /** The y offset of the shadow. */
    public yOffset: Length,
    /** The blur radius of the shadow. */
    public blur: Length,
    /** The spread distance of the shadow. */
    public spread: Length,
    /** Whether the shadow is inset within the box. */
    public inset: boolean,
  ) {}

  moved(): BoxShadow {
    return new BoxShadow(this.color, this.xOffset, this.yOffset, this.blur, this.spread, this.inset);
  }

  become(this: Pinned<BoxShadow>, other: BoxShadow): void {
    this.color = other.color;
    this.xOffset = other.xOffset;
    this.yOffset = other.yOffset;
    this.blur = other.blur;
    this.spread = other.spread;
    this.inset = other.inset;
  }

  deepCloneDeepClone(this: Pinned<BoxShadow>): BoxShadow {
    "use inline";
    return this.deepClone();
  }

  eqlBoxShadow(this: Pinned<BoxShadow>, other: Pinned<BoxShadow>): boolean {
    return this.eql(other);
  }

  isCompatibleBrowsers(this: Pinned<BoxShadow>, browsers: Browsers): boolean {
    return this.isCompatible(browsers);
  }

  static parse(input: Pinned<Parser>): BoxShadow {
    let color: CssColor | null = null;
    let lengths: Lengths | null = null;
    let inset: boolean = false;
    for (;;) {
      if (!inset) {
        let result: true | ThrownParseErrorParserError;
        try {
          input.tryParseAParserVoid(p => {
            p.expectIdentMatching(letters("inset"));
          });
          result = true;
        } catch (e) {
          if (!(e instanceof ThrownParseErrorParserError)) throw e;
          spareParseErrorParserError(e);
          result = e;
        }
        if (!(result instanceof ThrownParseErrorParserError)) {
          inset = true;
          continue;
        }
      }
      if (lengths === null) {
        let value: Lengths | ThrownParseErrorParserError;
        try {
          value = input.tryParse<Lengths>(p => {
            const horizontal = lengthParse(p);
            const vertical = lengthParse(p);
            let length: Length | null;
            try {
              length = p.tryParse<Length>(lengthParse);
            } catch (e) {
              if (!(e instanceof ThrownParseErrorParserError)) throw e;
              spareParseErrorParserError(e);
              length = null;
            }
            const blur = length ?? lengthZero();
            let length2: Length | null;
            try {
              length2 = p.tryParse<Length>(lengthParse);
            } catch (e) {
              if (!(e instanceof ThrownParseErrorParserError)) throw e;
              spareParseErrorParserError(e);
              length2 = null;
            }
            const spread = length2 ?? lengthZero();
            return new Lengths(/* x */ horizontal, /* y */ vertical, blur, spread);
          });
        } catch (e) {
          if (!(e instanceof ThrownParseErrorParserError)) throw e;
          spareParseErrorParserError(e);
          value = e;
        }
        if (!(value instanceof ThrownParseErrorParserError)) {
          lengths = value;
          continue;
        }
      }
      if (color === null) {
        const c = caught(() => input.tryParse<CssColor>(cssColorParse), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!(c instanceof ThrownParseErrorParserError)) {
          color = c;
          continue;
        }
      }
      break;
    }
    if (lengths === null) throw thrownParseErrorParserError(input.newError({ kind: BasicParseErrorKindTag.qualified_rule_invalid }));
    return new BoxShadow(
      color ?? { kind: CssColorKind.CurrentColor },
      /* xOffset */ lengths.x,
      /* yOffset */ lengths.y,
      lengths.blur,
      lengths.spread,
      inset,
    );
  }

  toCss(this: Pinned<BoxShadow>, dest: Pinned<Printer>): true | ThrownPrintErr {
    if (this.inset) {
      const result = dest.writeStrString("inset ");
      if (result instanceof ThrownPrintErr) return result;
    }
    const result = lengthToCss(this.xOffset, dest);
    if (result instanceof ThrownPrintErr) return result;
    const writeChar = dest.writeChar(ch(" "));
    if (writeChar instanceof ThrownPrintErr) return writeChar;
    const css = lengthToCss(this.yOffset, dest);
    if (css instanceof ThrownPrintErr) return css;
    if (!equalsLength(this.blur, lengthZero()) || !equalsLength(this.spread, lengthZero())) {
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      const css = lengthToCss(this.blur, dest);
      if (css instanceof ThrownPrintErr) return css;
      if (!equalsLength(this.spread, lengthZero())) {
        const writeChar = dest.writeChar(ch(" "));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
        const css = lengthToCss(this.spread, dest);
        if (css instanceof ThrownPrintErr) return css;
      }
    }
    if (!cssColorEql(this.color, { kind: CssColorKind.CurrentColor })) {
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      const css = cssColorToCss(this.color, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  deepClone(this: Pinned<BoxShadow>): BoxShadow {
    "use inline";
    // Expanded field-wise — keep in sync with the BoxShadow field list. `Length`
    // has no `DeepClone` trait impl yet but is `Clone` (Box<Calc> deep-clones).
    return new BoxShadow(
      cssColorDeepClone(this.color),
      cloneLength(this.xOffset),
      cloneLength(this.yOffset),
      cloneLength(this.blur),
      cloneLength(this.spread),
      this.inset,
    );
  }

  eql(this: Pinned<BoxShadow>, rhs: Pinned<BoxShadow>): boolean {
    // Expanded field-wise — keep in sync with the BoxShadow field list.
    return (
      cssColorEql(this.color, rhs.color) &&
      equalsLength(this.xOffset, rhs.xOffset) &&
      equalsLength(this.yOffset, rhs.yOffset) &&
      equalsLength(this.blur, rhs.blur) &&
      equalsLength(this.spread, rhs.spread) &&
      this.inset === rhs.inset
    );
  }

  isCompatible(this: Pinned<BoxShadow>, browsers: Browsers): boolean {
    "use inline";
    return (
      cssColorIsCompatible(this.color, browsers) &&
      lengthIsCompatible(this.xOffset, browsers) &&
      lengthIsCompatible(this.yOffset, browsers) &&
      lengthIsCompatible(this.blur, browsers) &&
      lengthIsCompatible(this.spread, browsers)
    );
  }

  static parseParser(input: Pinned<Parser>): BoxShadow {
    return BoxShadow.parse(input);
  }

  toCssPrinter(this: Pinned<BoxShadow>, dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

class Lengths implements Value {
  constructor(
    readonly x: Length,
    readonly y: Length,
    readonly blur: Length,
    readonly spread: Length,
  ) {}
}

export class BoxShadowHandler implements Value {
  constructor(
    public boxShadows: [Pinned<Records<BoxShadow>>, VendorPrefix] | null,
    public flushed: boolean,
  ) {}

  static default(): BoxShadowHandler {
    return new BoxShadowHandler(null, false);
  }

  handleProperty(
    this: Pinned<BoxShadowHandler>,
    property: PropertyTableProperty,
    dest: Pinned<Vec<PropertyTableProperty>>,
    context: Pinned<PropertyHandlerContext>,
  ): boolean {
    if (property.kind === PropertyTablePropertyKind.BoxShadow) {
      const [boxShadows, prefix] = property.value;
      if (
        this.boxShadows !== null &&
        context.targets.browsers !== null &&
        !smallListIsCompatible_BoxShadow1(boxShadows, context.targets.browsers)
      )
        this.flush(dest, context);
      // Compute the predicate first, then either flush+replace or
      // update in place (avoids holding &mut self.box_shadows
      // across self.flush()).
      const bxs = this.boxShadows;
      const needsFlush =
        bxs !== null &&
        !smallListEql<Records<BoxShadow>, BoxShadow, Pinned<BoxShadow>>(bxs[0], boxShadows, ownEql3) &&
        (bxs[1] & prefix) !== prefix;
      const bxs2 = this.boxShadows;
      if (bxs2 !== null) {
        if (needsFlush) {
          this.flush(dest, context);
          this.boxShadows = [smallListDeepClone_BoxShadow1(boxShadows), prefix];
        } else {
          this.boxShadows = [smallListDeepClone_BoxShadow1(boxShadows), this.boxShadows![1]];
          this.boxShadows = [this.boxShadows[0], this.boxShadows[1] | prefix];
        }
      } else {
        this.boxShadows = [smallListDeepClone_BoxShadow1(boxShadows), prefix];
      }
    } else if (property.kind === PropertyTablePropertyKind.Unparsed) {
      const unp = property.value;
      if (propertyIdTag(unp.propertyId) === PropertyIdTag.BoxShadow) {
        this.flush(dest, context);
        const unparsed = pinned(unp.deepClone());
        context.addUnparsedFallbacks(unparsed, dest.length);
        dest.push({ kind: PropertyTablePropertyKind.Unparsed, value: unparsed });
        this.flushed = true;
      } else {
        return false;
      }
    } else {
      return false;
    }
    return true;
  }

  finalize(this: Pinned<BoxShadowHandler>, dest: Pinned<Vec<PropertyTableProperty>>, context: Pinned<PropertyHandlerContext>): void {
    "use inline";
    this.flush(dest, context);
    this.flushed = false;
  }

  flush(this: Pinned<BoxShadowHandler>, dest: Pinned<Vec<PropertyTableProperty>>, context: Pinned<PropertyHandlerContext>): void {
    if (this.boxShadows === null) return;
    const old = this.boxShadows;
    this.boxShadows = null;
    if (old === null) {
      this.flushed = true;
      return;
    }
    const [boxShadows, prefixes] = old;
    if (!this.flushed) {
      let contextPrefixes: VendorPrefix = context.targets.prefixes(prefixes, Feature.BoxShadow);
      let fallbacks: ColorFallbackKind = 0;
      for (const boxShadow of smallListSlice<Records<BoxShadow>, BoxShadow>(boxShadows)) {
        const other = cssColorGetNecessaryFallbacks(boxShadow.color, context.targets);
        fallbacks |= other;
      }
      if ((fallbacks & COLOR_FALLBACK_KIND_RGB) === COLOR_FALLBACK_KIND_RGB) {
        const out = pinned(smallListInitCapacity_BoxShadow1(smallListLen(boxShadows)));
        for (const boxShadow of smallListSlice<Records<BoxShadow>, BoxShadow>(boxShadows)) {
          const rgb = cssColorToRgb(boxShadow.color);
          smallListAppend(
            out,
            pinned(
              new BoxShadow(
                rgb ?? cssColorDeepClone(boxShadow.color),
                cloneLength(boxShadow.xOffset),
                cloneLength(boxShadow.yOffset),
                cloneLength(boxShadow.blur),
                cloneLength(boxShadow.spread),
                boxShadow.inset,
              ),
            ),
          );
        }
        dest.push({ kind: PropertyTablePropertyKind.BoxShadow, value: [out, contextPrefixes] });
        if ((contextPrefixes & VENDOR_PREFIX_NONE) === VENDOR_PREFIX_NONE) {
          contextPrefixes = VENDOR_PREFIX_NONE;
        } else {
          // Only output RGB for prefixed property (e.g. -webkit-box-shadow)
          return;
        }
      }
      if ((fallbacks & COLOR_FALLBACK_KIND_P3) === COLOR_FALLBACK_KIND_P3) {
        const out = pinned(smallListInitCapacity_BoxShadow1(smallListLen(boxShadows)));
        for (const boxShadow of smallListSlice<Records<BoxShadow>, BoxShadow>(boxShadows)) {
          const p3 = cssColorToP3(boxShadow.color);
          smallListAppend(
            out,
            pinned(
              new BoxShadow(
                p3 ?? cssColorDeepClone(boxShadow.color),
                cloneLength(boxShadow.xOffset),
                cloneLength(boxShadow.yOffset),
                cloneLength(boxShadow.blur),
                cloneLength(boxShadow.spread),
                boxShadow.inset,
              ),
            ),
          );
        }
        dest.push({ kind: PropertyTablePropertyKind.BoxShadow, value: [out, VENDOR_PREFIX_NONE] });
      }
      if ((fallbacks & COLOR_FALLBACK_KIND_LAB) === COLOR_FALLBACK_KIND_LAB) {
        const out = pinned(smallListInitCapacity_BoxShadow1(smallListLen(boxShadows)));
        for (const boxShadow of smallListSlice<Records<BoxShadow>, BoxShadow>(boxShadows)) {
          const lab = cssColorToLab(boxShadow.color);
          smallListAppend(
            out,
            pinned(
              new BoxShadow(
                lab ?? cssColorDeepClone(boxShadow.color),
                cloneLength(boxShadow.xOffset),
                cloneLength(boxShadow.yOffset),
                cloneLength(boxShadow.blur),
                cloneLength(boxShadow.spread),
                boxShadow.inset,
              ),
            ),
          );
        }
        dest.push({ kind: PropertyTablePropertyKind.BoxShadow, value: [out, VENDOR_PREFIX_NONE] });
      } else {
        dest.push({ kind: PropertyTablePropertyKind.BoxShadow, value: [boxShadows, contextPrefixes] });
      }
    } else {
      dest.push({ kind: PropertyTablePropertyKind.BoxShadow, value: [boxShadows, prefixes] });
    }
    this.flushed = true;
  }
}
