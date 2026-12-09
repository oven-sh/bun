"use on demand";
"use among threads";
import { Buf, twoBytes } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiDigit, isAsciiLetter, isText, startsWithText } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { isAsciiCode, shownFloat64 } from "../../../../rust/formatting.ts";
import { allFrom, both } from "../../../../rust/lists.ts";
import { floatIn } from "../../../../rust/rare.ts";
import { partitionPoint, pinned } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { ch, latin1, letters } from "dough";
import { isIdentifier } from "../../../bun-core/string/identifier.ts";
import { containsChar, immutableCountChar, indexOf, splitOnceChar } from "../../../bun-core/string/immutable.ts";
import { pushCrlfAsLf } from "../../../bun-core/string/immutable/whitespace.ts";
import { type Wtf8Codepoints, wtf8Codepoints, wtf8CodepointsNext } from "../../../bun-core/string/immutable/wtf8-text.ts";
import { isIdentifierStart, isTypeScriptIdentifierPart } from "../../../bun-core/string/index.ts";
import { buildersText } from "../../ir/builders.ts";
import { textWidthSingle } from "../../ir/element.ts";
import type { IrFormatterFormatter } from "../../ir/formatter.ts";
import { stringWidth } from "../../ir/width.ts";
import { PART_LESS, PART_MORE, START_LESS, START_MORE } from "./es5-identifier-tables.ts";
import {
  type Flavor,
  QuoteProperties,
  QuoteStyle,
  flavorIsOxfmt,
  quoteStyleAsByte,
  quoteStyleFromByte,
  quoteStyleOther,
} from "../../options.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../../model/alloc/borrow.ts";

export const enum StringLiteralParentKind {
  /** An expression, or the value of a JSX attribute. */
  Expression,
  /** The name of an import attribute. */
  ImportAttribute,
  /** `"use strict"`. Only the quotes change, and only if there are no quotes inside. */
  Directive,
}

/** A string literal's source text, with its quotes. */
export class FormatLiteralStringToken implements Value {
  constructor(
    readonly string_: Bytes,
    readonly jsx: boolean,
    readonly parentKind: StringLiteralParentKind,
  ) {}

  static new(string_: Bytes, jsx: boolean, parentKind: StringLiteralParentKind): FormatLiteralStringToken {
    return new FormatLiteralStringToken(string_, jsx, parentKind);
  }

  rawContent(): Bytes {
    "use inline";
    const to = Math.max(this.string_.length - 1, 0);
    return 1 <= to && to <= this.string_.length ? cut(this.string_, 1, to) : NOTHING;
  }

  /** Prettier's `getPreferredQuote`. */
  computeStringInformation(chosenQuote: QuoteStyle): StringInformation {
    const content = this.rawContent();
    const chosenQuoteCount = immutableCountChar(content, quoteStyleAsByte(chosenQuote));
    const alternateQuoteCount = immutableCountChar(content, quoteStyleAsByte(quoteStyleOther(chosenQuote)));
    const quoteStyle = this.string_.length > 0 ? quoteStyleFromByte(this.string_[0]) : null;
    const x = chosenQuoteCount > alternateQuoteCount;
    return new StringInformation(
      quoteStyle ?? QuoteStyle.Double,
      x ? quoteStyleOther(chosenQuote) : chosenQuote,
      chosenQuoteCount > 0 || alternateQuoteCount > 0,
    );
  }

  /** The text that's printed for the literal. */
  cleanText(f: Pinned<IrFormatterFormatter>): CleanedStringLiteralText {
    const options = f.options();
    const chosenQuoteStyle = this.jsx ? options.jsxQuoteStyle : options.quoteStyle;
    const quoteProperties = options.quoteProperties;
    let isQuoteNeeded: boolean;
    switch (quoteProperties) {
      case QuoteProperties.AsNeeded:
        isQuoteNeeded = false;
        break;
      case QuoteProperties.Preserve:
        isQuoteNeeded = true;
        break;
      default:
        isQuoteNeeded = f.context.isQuoteNeeded();
        break;
    }
    if (this.jsx && this.parentKind === StringLiteralParentKind.Expression)
      return new CleanedStringLiteralText(this.normalizeJsxAttribute(chosenQuoteStyle));
    const isDirective = this.parentKind === StringLiteralParentKind.Directive;
    const information = pinned(
      this.computeStringInformation(options.inHtml.isInAttribute && isDirective ? options.inHtml.quoteStyle : chosenQuoteStyle),
    );
    if (options.inHtml.isInAttribute && !isDirective) information.preferredQuote = QuoteStyle.Single as QuoteStyle;
    const content = this.rawContent();
    const parentKind = this.parentKind;
    let text: Cow<Bytes, Pinned<Buf>>;
    switch (parentKind) {
      case StringLiteralParentKind.Expression:
        text = this.normalizeStringLiteral(information);
        break;
      case StringLiteralParentKind.Directive:
        text = this.normalizeDirective(information);
        break;
      default:
        if (!isQuoteNeeded && isNameWithoutQuotes(content, options.flavor)) {
          text = { kind: CowKind.Borrowed, value: content };
          break;
        }
        text = this.normalizeStringLiteral(information);
        break;
    }
    return new CleanedStringLiteralText(text);
  }

  normalizeDirective(information: Pinned<StringInformation>): Cow<Bytes, Pinned<Buf>> {
    const quote = information.rawContentHasQuotes ? information.currentQuote : information.preferredQuote;
    const content = this.rawContent();
    if (quote === information.currentQuote && !containsChar(content, 13)) return { kind: CowKind.Borrowed, value: this.string_ };
    const text = pinned(new Buf(this.string_.length));
    text.push(quoteStyleAsByte(quote));
    pushCrlfAsLf(text, content);
    text.push(quoteStyleAsByte(quote));
    return { kind: CowKind.Owned, value: text };
  }

  /** Prettier's `makeString`. */
  normalizeStringLiteral(information: Pinned<StringInformation>): Cow<Bytes, Pinned<Buf>> {
    const content = this.rawContent();
    const quotesWillChange = information.currentQuote !== information.preferredQuote;
    if (!quotesWillChange && !containsChar(content, 13)) return { kind: CowKind.Borrowed, value: this.string_ };
    const preferredQuote = quoteStyleAsByte(information.preferredQuote);
    const alternateQuote = quoteStyleAsByte(quoteStyleOther(information.preferredQuote));
    const text = pinned(new Buf(this.string_.length + 2));
    text.push(preferredQuote);
    let bytes = content;
    for (;;) {
      const left = bytes;
      if (left.length > 0) bytes = cut(left, 1);
      if (left.length === 0) break;
      const byte = left[0];
      if (byte === ch("\\")) {
        if (bytes.length > 0) {
          const escaped = bytes[0];
          if (quotesWillChange && escaped === alternateQuote) continue;
        }
        if (bytes.length > 0 && bytes[0] === 13) {
          // It no longer needs escaping.
          text.push(ch("\\"));
        } else if (bytes.length > 0) {
          const escaped = bytes[0];
          text.add(twoBytes(ch("\\"), escaped));
          if (bytes.length > 0) bytes = cut(bytes, 1);
        } else {
          text.push(ch("\\"));
        }
      } else if (byte === 13) {
        const left = bytes;
        let x: u8 | null;
        if (left.length > 0 && left[0] === 10) {
          bytes = cut(left, 1);
          x = left[0];
        } else {
          x = null;
        }
        text.push(10);
      } else if (byte === preferredQuote) {
        text.add(twoBytes(ch("\\"), byte));
      } else {
        text.push(byte);
      }
    }
    text.push(preferredQuote);
    return { kind: CowKind.Owned, value: text };
  }

  /** In the value of a JSX attribute, a quote is escaped as `&quot;` or `&apos;`. */
  normalizeJsxAttribute(preferredQuote: QuoteStyle): Cow<Bytes, Pinned<Buf>> {
    const content = this.rawContent();
    const quoteStyle = this.string_.length > 0 ? quoteStyleFromByte(this.string_[0]) : null;
    const currentQuote = quoteStyle ?? QuoteStyle.Double;
    const quote = ch("'");
    let count: usize = immutableCountChar(content, quote);
    let rest = content;
    for (;;) {
      const at = indexOf(rest, letters("&apos;"));
      if (at === null) break;
      count++;
      rest = cut(rest, at + 6);
    }
    const quote2 = ch('"');
    let doubleCount: usize = immutableCountChar(content, quote2);
    let rest2 = content;
    for (;;) {
      const at = indexOf(rest2, letters("&quot;"));
      if (at === null) break;
      doubleCount++;
      rest2 = cut(rest2, at + 6);
    }
    const chosenQuote =
      preferredQuote === QuoteStyle.Double && doubleCount > count
        ? QuoteStyle.Single
        : preferredQuote === QuoteStyle.Single && count > doubleCount
          ? QuoteStyle.Double
          : preferredQuote;
    if (count === 0 && doubleCount === 0 && currentQuote === chosenQuote && !containsChar(content, 13)) {
      return { kind: CowKind.Borrowed, value: this.string_ };
    }
    const unescaped = pinned(new Buf(this.string_.length));
    let rest3 = content;
    while (rest3.length > 0) {
      const byte = rest3[0];
      const tail = cut(rest3, 1);
      let quote: QuoteStyle | null;
      let len: usize;
      matched: {
        switch (byte) {
          case ch("&"):
            if (startsWithText(rest3, "&apos;")) {
              quote = QuoteStyle.Single;
              len = 6;
              break matched;
            }
            if (startsWithText(rest3, "&quot;")) {
              quote = QuoteStyle.Double;
              len = 6;
              break matched;
            }
            break;
          case ch("'"):
            quote = QuoteStyle.Single;
            len = 1;
            break matched;
          case ch('"'):
            quote = QuoteStyle.Double;
            len = 1;
            break matched;
        }
        quote = null;
        len = 1;
      }
      if (quote !== null && quote === QuoteStyle.Single && chosenQuote === QuoteStyle.Single) unescaped.addShort(0x3b736f706126n, 6);
      else if (quote !== null && quote === QuoteStyle.Double && chosenQuote === QuoteStyle.Double) unescaped.addShort(0x3b746f757126n, 6);
      else if (quote !== null) unescaped.push(quoteStyleAsByte(quote));
      else unescaped.push(byte);
      rest3 = len === 1 ? tail : cut(rest3, len);
    }
    const text = pinned(new Buf(unescaped.length + 2));
    text.push(quoteStyleAsByte(chosenQuote));
    pushCrlfAsLf(text, unescaped.bytes());
    text.push(quoteStyleAsByte(chosenQuote));
    return { kind: CowKind.Owned, value: text };
  }

  /**
   * Sufficient for `FormatLiteralStringToken.cleanText` to return the literal's source text unchanged, and for
   * its width to equal its length. Most literals qualify.
   */
  isCleanAscii(f: Pinned<IrFormatterFormatter>): boolean {
    const quote = quoteStyleAsByte(f.options().quoteStyle);
    if (!(!this.jsx && this.parentKind === StringLiteralParentKind.Expression)) return false;
    const string2 = this.string_;
    if (string2.length >= 2) {
      const first = string2[0];
      const last = string2[string2.length - 1];
      const content = cut(string2, 1, string2.length - 1);
      if (first === quote && last === quote && isPrintableAsciiWithout(content, quote)) return true;
    }
    return false;
  }

  fmt(f: Pinned<IrFormatterFormatter>): void {
    "use inline";
    if (this.isCleanAscii(f)) {
      f.writeText(this.string_, textWidthSingle(this.string_.length >>> 0));
      return;
    }
    this.cleanText(f).fmt(f);
  }
}

/**
 * ES5's `IdentifierName` as the `is-es5-identifier-name` package defines it, with the letters of an old Unicode
 * version: Bun's current tables, adjusted by the differences listed in `es5_identifier_tables`. Prettier only unquotes
 * such names.
 */
export function isEs5IdentifierName(name: Bytes): boolean {
  if (name.length === 0) return false;
  const ref: Gc<Ref<Wtf8Codepoints>> = new Ref<Wtf8Codepoints>(wtf8Codepoints(name));
  let found: boolean = true;
  for (let next = wtf8CodepointsNext(ref); next !== null; next = wtf8CodepointsNext(ref)) {
    const [at, c] = next;
    let holds: boolean;
    if (c <= 255 && isAsciiCode(c)) {
      holds = isAsciiLetter(c) || c === 36 || c === 95 || (at !== 0 && isAsciiDigit(c));
    } else if (c > 0xffff) {
      holds = false;
    } else if (at === 0) {
      let identifierStart = isIdentifierStart(c);
      if (identifierStart) {
        const table = START_LESS;
        let holds: boolean;
        if (c <= 0xffff) {
          const index = partitionPoint(table, 0, table.length, ([, end]) => {
            return end < c;
          });
          holds = index < table.length && table[index][0] <= c;
        } else {
          holds = false;
        }
        identifierStart = !holds;
      }
      let holds2 = identifierStart;
      if (!holds2) {
        const table = START_MORE;
        if (c <= 0xffff) {
          const index = partitionPoint(table, 0, table.length, ([, end]) => {
            return end < c;
          });
          holds2 = index < table.length && table[index][0] <= c;
        } else {
          holds2 = false;
        }
      }
      holds = holds2;
    } else {
      let typeScriptIdentifierPart = isTypeScriptIdentifierPart(c | 0);
      if (typeScriptIdentifierPart) {
        const table = PART_LESS;
        let holds: boolean;
        if (c <= 0xffff) {
          const index = partitionPoint(table, 0, table.length, ([, end]) => {
            return end < c;
          });
          holds = index < table.length && table[index][0] <= c;
        } else {
          holds = false;
        }
        typeScriptIdentifierPart = !holds;
      }
      let holds2 = typeScriptIdentifierPart;
      if (!holds2) {
        const table = PART_MORE;
        if (c <= 0xffff) {
          const index = partitionPoint(table, 0, table.length, ([, end]) => {
            return end < c;
          });
          holds2 = index < table.length && table[index][0] <= c;
        } else {
          holds2 = false;
        }
      }
      holds = holds2;
    }
    if (!holds) {
      found = false;
      break;
    }
  }
  return found;
}

/** True if a property name doesn't need its quotes. oxfmt accepts anything that's an identifier today: `{ ℘: 1 }`. */
export function isNameWithoutQuotes(name: Bytes, flavor: Flavor): boolean {
  "use inline";
  if (flavorIsOxfmt(flavor)) return isIdentifier(name);
  return isEs5IdentifierName(name);
}

/** Prettier's `isSimpleNumber`: `123` and `2.5`, but not `1_000`, `1e+100` or `0b10`. */
export function isSimpleNumber(text: Bytes): boolean {
  const parts = splitOnceChar(text, ch("."));
  if (parts !== null) {
    const [integer, fraction] = parts;
    return integer.length !== 0 && integer.every(x => isAsciiDigit(x)) && fraction.length !== 0 && fraction.every(x => isAsciiDigit(x));
  }
  return text.length !== 0 && text.every(x => isAsciiDigit(x));
}

/** `String(Number(text)) === text`, for a simple number. */
export function isCanonicalSimpleNumber(text: Bytes): boolean {
  "use inline";
  const number = isUtf8(text) ? floatIn(latin1(text)) : null;
  if (number === null) return false;
  // Rust and JavaScript print the same digits. JavaScript changes notation at 1e21 and below 1e-6.
  return (number === 0 || (number >= 0.000001 && number < 1e21)) && isText(text, shownFloat64(number, null));
}

class StringInformation implements Value {
  constructor(
    readonly currentQuote: QuoteStyle,
    /** The one that needs fewer escapes. */
    public preferredQuote: QuoteStyle,
    public rawContentHasQuotes: boolean,
  ) {}
}

/** True if `text` is printable ASCII without `quote`. */
function isPrintableAsciiWithout(text: Bytes, quote: u8): boolean {
  if (text.length >= 16) {
    const last = cut(text, text.length - 16);
    const count = Math.trunc(text.length / 16);
    return allFrom(0, count, i => all(text.subarray(i * 16, (i + 1) * 16), quote)) && all(last, quote);
  }
  if (text.length >= 8 && text.length >= 8) {
    const first = cut(text, 0, 8);
    const last = cut(text, text.length - 8);
    return both(all(first, quote), all(last, quote));
  }
  return text.every(x => x >= 32 && x <= 126 && x !== quote);
}

function all(block: Bytes, quote: u8): boolean {
  "use inline";
  let sum: boolean = true;
  for (const item of block) sum = both(both(sum, item >= 32 && item <= 126), item !== quote);
  return sum;
}

class CleanedStringLiteralText implements Value {
  constructor(readonly text: Cow<Bytes, Pinned<Buf>>) {}

  /** Its width in columns. */
  width(): usize {
    return stringWidth(cowDeref_U8s(this.text));
  }

  fmt(f: Pinned<IrFormatterFormatter>): void {
    buildersText(cowDeref_U8s(this.text)).fmt(f);
  }
}
