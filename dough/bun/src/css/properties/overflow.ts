"use on demand";
"use among threads";
import { type Bytes, isTextInAnyCase } from "../../../rust/bytes.ts";
import { ch } from "dough";
import { ThrownPrintErr } from "../../common/records.ts";
import { EnumPropertyParse, EnumPropertyToCss, type Parser, type ParserOptions, toCss2 } from "../css-parser.ts";
import { ThrownParseErrorParserError } from "../error.ts";
import type { Printer } from "../printer.ts";

/** A value for the [text-overflow](https://www.w3.org/TR/css-overflow-3/#text-overflow) property. */
export const enum TextOverflow {
  /** Overflowing text is clipped. */
  Clip,
  /** Overflowing text is truncated with an ellipsis. */
  Ellipsis,
}

/**
 * An [overflow](https://www.w3.org/TR/css-overflow-3/#overflow-properties) keyword
 * as used in the `overflow-x`, `overflow-y`, and `overflow` properties.
 */
export const enum OverflowKeyword {
  /** Overflowing content is visible. */
  Visible,
  /** Overflowing content is hidden. Programmatic scrolling is allowed. */
  Hidden,
  /** Overflowing content is clipped. Programmatic scrolling is not allowed. */
  Clip,
  /** The element is scrollable. */
  Scroll,
  /** Overflowing content scrolls if needed. */
  Auto,
}

/** A value for the [overflow](https://www.w3.org/TR/css-overflow-3/#overflow-properties) shorthand property. */
export class Overflow implements Value {
  constructor(
    /** A value for the [overflow](https://www.w3.org/TR/css-overflow-3/#overflow-properties) shorthand property. */
    readonly x: OverflowKeyword,
    /** The overflow mode for the y direction. */
    readonly y: OverflowKeyword,
  ) {}

  equals(overflow: Overflow): boolean {
    return this.x === overflow.x && this.y === overflow.y;
  }

  static parse(input: Pinned<Parser>): Overflow {
    const inputParse = overflowKeywordParse(input);
    let y: OverflowKeyword;
    try {
      y = input.tryParse<OverflowKeyword>(overflowKeywordParse);
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      y = inputParse;
    }
    return new Overflow(inputParse, y);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const result = overflowKeywordToCss(this.x, dest);
    if (result instanceof ThrownPrintErr) return result;
    if (this.y !== this.x) {
      const writeChar = dest.writeChar(ch(" "));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      const css = overflowKeywordToCss(this.y, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  deepClone(): Overflow {
    return this;
  }

  eql(other: Overflow): boolean {
    return this.equals(other);
  }

  static parseWithOptions(input: Pinned<Parser>, options: Pinned<ParserOptions>): Overflow {
    return Overflow.parse(input);
  }

  toCssPrinter(dest: Pinned<Printer>): true | ThrownPrintErr {
    "use inline";
    return this.toCss(dest);
  }
}

function overflowKeywordFromAsciiCaseInsensitive(ident: Bytes): OverflowKeyword | null {
  return keywords35GetAsciiCaseInsensitive(ident);
}

function overflowKeywordParse(input: Pinned<Parser>): OverflowKeyword {
  return EnumPropertyParse<OverflowKeyword>(input, overflowKeywordFromAsciiCaseInsensitive);
}

export function overflowKeywordParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): OverflowKeyword {
  return EnumPropertyParse<OverflowKeyword>(input, overflowKeywordFromAsciiCaseInsensitive);
}

function overflowKeywordToCss(self: OverflowKeyword, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<OverflowKeyword>(self, dest, strFromOverflowKeyword);
}

export function overflowKeywordToCssToCss(self: OverflowKeyword, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<OverflowKeyword>(self, dest, strFromOverflowKeyword);
}

function strFromOverflowKeyword(v: OverflowKeyword): string {
  "use inline";
  switch (v) {
    case OverflowKeyword.Visible:
      return "visible";
    case OverflowKeyword.Hidden:
      return "hidden";
    case OverflowKeyword.Clip:
      return "clip";
    case OverflowKeyword.Scroll:
      return "scroll";
    default:
      return "auto";
  }
}

function strFromTextOverflow(v: TextOverflow): string {
  "use inline";
  if (v === TextOverflow.Clip) return "clip";
  return "ellipsis";
}

function textOverflowFromAsciiCaseInsensitive(ident: Bytes): TextOverflow | null {
  return keywords36GetAsciiCaseInsensitive(ident);
}

export function textOverflowParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): TextOverflow {
  return EnumPropertyParse<TextOverflow>(input, textOverflowFromAsciiCaseInsensitive);
}

export function textOverflowToCss(self: TextOverflow, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return toCss2(self, dest, strFromTextOverflow);
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords35GetAsciiCaseInsensitive(key: Bytes): OverflowKeyword | null {
  switch (key.length) {
    case 4:
      if (isTextInAnyCase(key, "clip")) return OverflowKeyword.Clip;
      if (isTextInAnyCase(key, "auto")) return OverflowKeyword.Auto;
      break;
    case 6:
      if (isTextInAnyCase(key, "hidden")) return OverflowKeyword.Hidden;
      if (isTextInAnyCase(key, "scroll")) return OverflowKeyword.Scroll;
      break;
    case 7:
      if (isTextInAnyCase(key, "visible")) return OverflowKeyword.Visible;
      break;
  }
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords36GetAsciiCaseInsensitive(key: Bytes): TextOverflow | null {
  if (isTextInAnyCase(key, "clip")) return TextOverflow.Clip;
  if (isTextInAnyCase(key, "ellipsis")) return TextOverflow.Ellipsis;
  return null;
}
