"use on demand";
"use among threads";
import { bytesOf32 } from "../../../rust/buf.ts";
import { type Bytes, isTextInAnyCase } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { ch } from "dough";
import { ThrownPrintErr } from "../../common/records.ts";
import { EnumPropertyParse, type Parser, type ParserOptions, toCss2 } from "../css-parser.ts";
import { BasicParseErrorKindTag, ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import type { Printer } from "../printer.ts";
import type { Browsers } from "../targets.ts";
import {
  type CssColor,
  CssColorKind,
  cloneCssColor,
  cssColorIsCompatible,
  cssColorParse,
  cssColorToCss,
  equalsCssColor,
} from "../values/color.ts";
import {
  type LengthValue,
  lengthValueEq,
  lengthValueIsCompatible,
  lengthValueParse,
  lengthValueToCss,
  lengthValueZero,
} from "../values/length.ts";
import type { Wyhash } from "../../wyhash/index.ts";

/** A value for the [direction](https://drafts.csswg.org/css-writing-modes-3/#direction) property. */
export const enum Direction {
  /** This value sets inline base direction (bidi directionality) to line-left-to-line-right. */
  Ltr,
  /** This value sets inline base direction (bidi directionality) to line-right-to-line-left. */
  Rtl,
}

/** A value for the [text-shadow](https://www.w3.org/TR/2020/WD-css-text-decor-4-20200506/#text-shadow-property) property. */
export class TextShadow implements Value {
  constructor(
    /** The color of the text shadow. */
    readonly color: CssColor,
    /** The x offset of the text shadow. */
    readonly xOffset: LengthValue,
    /** The y offset of the text shadow. */
    readonly yOffset: LengthValue,
    /** The blur radius of the text shadow. */
    readonly blur: LengthValue,
    /** The spread distance of the text shadow. */
    readonly spread: LengthValue,
  ) {}

  withColor(value: CssColor): TextShadow {
    "use inline";
    return new TextShadow(/* color */ value, this.xOffset, this.yOffset, this.blur, this.spread);
  }

  clone(): TextShadow {
    return new TextShadow(cloneCssColor(this.color), this.xOffset, this.yOffset, this.blur, this.spread);
  }

  equals(textShadow: TextShadow): boolean {
    return (
      equalsCssColor(this.color, textShadow.color) &&
      lengthValueEq(this.xOffset, textShadow.xOffset) &&
      lengthValueEq(this.yOffset, textShadow.yOffset) &&
      lengthValueEq(this.blur, textShadow.blur) &&
      lengthValueEq(this.spread, textShadow.spread)
    );
  }

  static parse(input: Pinned<Parser>): TextShadow {
    let color: CssColor | null = null;
    let lengths: [LengthValue, LengthValue, LengthValue, LengthValue] | null = null;
    for (;;) {
      if (lengths === null) {
        let value: [LengthValue, LengthValue, LengthValue, LengthValue] | ThrownParseErrorParserError;
        try {
          value = input.tryParse<[LengthValue, LengthValue, LengthValue, LengthValue]>(i => {
            const horizontal = lengthValueParse(i);
            const vertical = lengthValueParse(i);
            let lengthValue: LengthValue | null;
            try {
              lengthValue = i.tryParse<LengthValue>(lengthValueParse);
            } catch (e) {
              if (!(e instanceof ThrownParseErrorParserError)) throw e;
              spareParseErrorParserError(e);
              lengthValue = null;
            }
            const blur = lengthValue ?? lengthValueZero();
            let lengthValue2: LengthValue | null;
            try {
              lengthValue2 = i.tryParse<LengthValue>(lengthValueParse);
            } catch (e) {
              if (!(e instanceof ThrownParseErrorParserError)) throw e;
              spareParseErrorParserError(e);
              lengthValue2 = null;
            }
            const spread = lengthValue2 ?? lengthValueZero();
            return [horizontal, vertical, blur, spread];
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
        const result = caught(() => input.tryParse<CssColor>(cssColorParse), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!(result instanceof ThrownParseErrorParserError)) {
          color = result;
          continue;
        }
      }
      break;
    }
    if (lengths === null) throw thrownParseErrorParserError(input.newError({ kind: BasicParseErrorKindTag.qualified_rule_invalid }));
    return new TextShadow(
      color ?? { kind: CssColorKind.CurrentColor },
      /* xOffset */ lengths[0],
      /* yOffset */ lengths[1],
      /* blur */ lengths[2],
      /* spread */ lengths[3],
    );
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = lengthValueToCss(this.xOffset, dest);
    if (result instanceof ThrownPrintErr) return result;
    const writeChar = dest.writeChar(ch(" "));
    if (writeChar instanceof ThrownPrintErr) return writeChar;
    const css = lengthValueToCss(this.yOffset, dest);
    if (css instanceof ThrownPrintErr) return css;
    if (!lengthValueEq(this.blur, lengthValueZero()) || !lengthValueEq(this.spread, lengthValueZero())) {
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      const css = lengthValueToCss(this.blur, dest);
      if (css instanceof ThrownPrintErr) return css;
      if (!lengthValueEq(this.spread, lengthValueZero())) {
        const writeChar = dest.writeChar(ch(" "));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
        const css = lengthValueToCss(this.spread, dest);
        if (css instanceof ThrownPrintErr) return css;
      }
    }
    if (this.color.kind !== CssColorKind.CurrentColor) {
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      const css = cssColorToCss(this.color, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  isCompatible(browsers: Browsers): boolean {
    return (
      cssColorIsCompatible(this.color, browsers) &&
      lengthValueIsCompatible(this.xOffset, browsers) &&
      lengthValueIsCompatible(this.yOffset, browsers) &&
      lengthValueIsCompatible(this.blur, browsers) &&
      lengthValueIsCompatible(this.spread, browsers)
    );
  }

  deepClone(): TextShadow {
    "use inline";
    // Fields deep-clone via `#[derive(Clone)]` (`CssColor`/`Length`
    // `Box`-carrying variants clone deeply onto the global heap), so a
    // plain Clone is equivalent; arena param retained for signature
    // compatibility with the CSS deep_clone protocol.
    return this.clone();
  }

  isCompatibleBrowsers(browsers: Browsers): boolean {
    return this.isCompatible(browsers);
  }

  deepCloneDeepClone(): TextShadow {
    "use inline";
    return this.deepClone();
  }

  eql(other: TextShadow): boolean {
    return this.equals(other);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

function directionFromAsciiCaseInsensitive(ident: Bytes): Direction | null {
  return keywordsGetAsciiCaseInsensitive(ident);
}

export function directionHash(self: Direction, hasher: Pinned<Wyhash>): void {
  "use inline";
  if (self === Direction.Ltr) {
    hasher.update(bytesOf32(0));
    return;
  }
  hasher.update(bytesOf32(1));
}

export function directionParse(input: Pinned<Parser>): Direction {
  return EnumPropertyParse<Direction>(input, directionFromAsciiCaseInsensitive);
}

export function directionParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): Direction {
  return EnumPropertyParse<Direction>(input, directionFromAsciiCaseInsensitive);
}

export function directionToCss(self: Direction, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return toCss2(self, dest, FromFrom);
}

export function directionToCssToCss(self: Direction, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return toCss2(self, dest, FromFrom);
}

function FromFrom(v: Direction): string {
  "use inline";
  if (v === Direction.Ltr) return "ltr";
  return "rtl";
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywordsGetAsciiCaseInsensitive(key: Bytes): Direction | null {
  if (isTextInAnyCase(key, "ltr")) return Direction.Ltr;
  if (isTextInAnyCase(key, "rtl")) return Direction.Rtl;
  return null;
}

export function textShadowParse(input: Pinned<Parser>): TextShadow {
  return TextShadow.parse(input);
}
