"use on demand";
"use among threads";
import { type Bytes, isTextInAnyCase } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { isSameInAnyCase } from "../../../rust/highway.ts";
import { ch, letters } from "dough";
import { ThrownPrintErr } from "../../common/records.ts";
import {
  CssTokenKind,
  EnumPropertyParse,
  EnumPropertyToCss,
  type Parser,
  type ParserOptions,
  toCss2,
  vendorPrefixToCss,
} from "../css-parser.ts";
import { ParserErrorTag, ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import { VENDOR_PREFIX_MOZ, VENDOR_PREFIX_MS, VENDOR_PREFIX_NONE, VENDOR_PREFIX_WEBKIT, type VendorPrefix } from "../index.ts";
import type { Printer } from "../printer.ts";

/**
 * A `display` keyword.
 *
 * See [Display](Display).
 */
const enum DisplayKeyword {
  None,
  Contents,
  TableRowGroup,
  TableHeaderGroup,
  TableFooterGroup,
  TableRow,
  TableCell,
  TableColumnGroup,
  TableColumn,
  TableCaption,
  RubyBase,
  RubyText,
  RubyBaseContainer,
  RubyTextContainer,
}

/** A [`<display-outside>`](https://drafts.csswg.org/css-display-3/#typedef-display-outside) value. */
const enum DisplayOutside {
  Block,
  Inline,
  RunIn,
}

/** A value for the [visibility](https://drafts.csswg.org/css-display-3/#visibility) property. */
export const enum Visibility {
  /** The element is visible. */
  Visible,
  /** The element is hidden. */
  Hidden,
  /** The element is collapsed. */
  Collapse,
}

export function equalsDisplay(display: Display, display2: Display): boolean {
  switch (display.kind) {
    case DisplayKind.Keyword:
      return display2.kind === DisplayKind.Keyword && display.value === display2.value;
    case DisplayKind.Pair:
      return display2.kind === DisplayKind.Pair && display.value.equals(display2.value);
  }
}

function equalsDisplayInside(displayInside: DisplayInside, displayInside2: DisplayInside): boolean {
  switch (displayInside.kind) {
    case DisplayInsideKind.Flow:
      return displayInside2.kind === DisplayInsideKind.Flow;
    case DisplayInsideKind.FlowRoot:
      return displayInside2.kind === DisplayInsideKind.FlowRoot;
    case DisplayInsideKind.Table:
      return displayInside2.kind === DisplayInsideKind.Table;
    case DisplayInsideKind.Flex:
      return displayInside2.kind === DisplayInsideKind.Flex && displayInside.value === displayInside2.value;
    case DisplayInsideKind.Box:
      return displayInside2.kind === DisplayInsideKind.Box && displayInside.value === displayInside2.value;
    case DisplayInsideKind.Grid:
      return displayInside2.kind === DisplayInsideKind.Grid;
    case DisplayInsideKind.Ruby:
      return displayInside2.kind === DisplayInsideKind.Ruby;
  }
}

/** A value for the [display](https://drafts.csswg.org/css-display-3/#the-display-properties) property. */
export const enum DisplayKind {
  /** A display keyword. */
  Keyword,
  /** The inside and outside display values. */
  Pair,
}
export type Display =
  { readonly kind: DisplayKind.Keyword; readonly value: DisplayKeyword } | { readonly kind: DisplayKind.Pair; readonly value: DisplayPair };

export function displayParse(input: Pinned<Parser>): Display {
  const kw = caught(() => input.tryParse<DisplayKeyword>(displayKeywordParse), ThrownParseErrorParserError, spareParseErrorParserError);
  if (!(kw instanceof ThrownParseErrorParserError)) return { kind: DisplayKind.Keyword, value: kw };
  return { kind: DisplayKind.Pair, value: DisplayPair.parse(input) };
}

export function displayToCss(self: Display, dest: Pinned<Printer>): true | ThrownPrintErr {
  if (self.kind === DisplayKind.Keyword) return displayKeywordToCss(self.value, dest);
  return self.value.toCss(dest);
}

function visibilityFromAsciiCaseInsensitive(ident: Bytes): Visibility | null {
  return keywords17GetAsciiCaseInsensitive(ident);
}

export function visibilityParseWithOptions(input: Pinned<Parser>, given: Pinned<ParserOptions>): Visibility {
  return EnumPropertyParse<Visibility>(input, visibilityFromAsciiCaseInsensitive);
}

export function visibilityToCss(self: Visibility, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<Visibility>(self, dest, strFromDisplayVisibility);
}

function strFromDisplayVisibility(v: Visibility): string {
  "use inline";
  switch (v) {
    case Visibility.Visible:
      return "visible";
    case Visibility.Hidden:
      return "hidden";
    default:
      return "collapse";
  }
}

function displayKeywordFromAsciiCaseInsensitive(ident: Bytes): DisplayKeyword | null {
  return keywords18GetAsciiCaseInsensitive(ident);
}

function displayKeywordParse(input: Pinned<Parser>): DisplayKeyword {
  return EnumPropertyParse<DisplayKeyword>(input, displayKeywordFromAsciiCaseInsensitive);
}

function displayKeywordToCss(self: DisplayKeyword, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return toCss2(self, dest, strFromDisplayKeyword);
}

function strFromDisplayKeyword(v: DisplayKeyword): string {
  switch (v) {
    case DisplayKeyword.None:
      return "none";
    case DisplayKeyword.Contents:
      return "contents";
    case DisplayKeyword.TableRowGroup:
      return "table-row-group";
    case DisplayKeyword.TableHeaderGroup:
      return "table-header-group";
    case DisplayKeyword.TableFooterGroup:
      return "table-footer-group";
    case DisplayKeyword.TableRow:
      return "table-row";
    case DisplayKeyword.TableCell:
      return "table-cell";
    case DisplayKeyword.TableColumnGroup:
      return "table-column-group";
    case DisplayKeyword.TableColumn:
      return "table-column";
    case DisplayKeyword.TableCaption:
      return "table-caption";
    case DisplayKeyword.RubyBase:
      return "ruby-base";
    case DisplayKeyword.RubyText:
      return "ruby-text";
    case DisplayKeyword.RubyBaseContainer:
      return "ruby-base-container";
    default:
      return "ruby-text-container";
  }
}

/**
 * A pair of inside and outside display values, as used in the `display` property.
 *
 * See [Display](Display).
 */
class DisplayPair implements Value {
  constructor(
    /** The outside display value. */
    readonly outside: DisplayOutside,
    /** The inside display value. */
    readonly inside: DisplayInside,
    /** Whether this is a list item. */
    readonly isListItem: boolean,
  ) {}

  equals(displayPair: DisplayPair): boolean {
    return (
      this.outside === displayPair.outside &&
      equalsDisplayInside(this.inside, displayPair.inside) &&
      this.isListItem === displayPair.isListItem
    );
  }

  static parse(input: Pinned<Parser>): DisplayPair {
    let listItem: boolean = false;
    let outside: DisplayOutside | null = null;
    let inside: DisplayInside | null = null;
    for (;;) {
      let result: true | ThrownParseErrorParserError;
      try {
        input.tryParseAParserVoid(i => {
          i.expectIdentMatching(letters("list-item"));
        });
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownParseErrorParserError)) throw e;
        spareParseErrorParserError(e);
        result = e;
      }
      if (!(result instanceof ThrownParseErrorParserError)) {
        listItem = true;
        continue;
      }
      if (outside === null) {
        const o = caught(
          () => input.tryParse<DisplayOutside>(displayOutsideParse),
          ThrownParseErrorParserError,
          spareParseErrorParserError,
        );
        if (!(o instanceof ThrownParseErrorParserError)) {
          outside = o;
          continue;
        }
      }
      if (inside === null) {
        const i = caught(() => input.tryParse<DisplayInside>(displayInsideParse), ThrownParseErrorParserError, spareParseErrorParserError);
        if (!(i instanceof ThrownParseErrorParserError)) {
          inside = i;
          continue;
        }
      }
      break;
    }
    if (listItem || inside !== null || outside !== null) {
      const finalInside = inside ?? { kind: DisplayInsideKind.Flow };
      // "If <display-outside> is omitted, the element’s outside display type
      // defaults to block — except for ruby, which defaults to inline."
      // https://drafts.csswg.org/css-display/#inside-model
      const finalOutside = outside ?? (finalInside.kind === DisplayInsideKind.Ruby ? DisplayOutside.Inline : DisplayOutside.Block);
      if (listItem && !(finalInside.kind === DisplayInsideKind.Flow || finalInside.kind === DisplayInsideKind.FlowRoot)) {
        throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_declaration }));
      }
      return new DisplayPair(finalOutside, finalInside, listItem);
    }
    const location = input.currentSourceLocation();
    const ident = input.expectIdent();
    // 8 keys → if-chain over `eql_case_insensitive_ascii::<true>` (phf values
    // would have to be const-eval, and `VendorPrefix` bitflags are not).
    let inside2: DisplayInside;
    if (isSameInAnyCase(ident, letters("inline-block"), true)) {
      inside2 = { kind: DisplayInsideKind.FlowRoot };
    } else if (isSameInAnyCase(ident, letters("inline-table"), true)) {
      inside2 = { kind: DisplayInsideKind.Table };
    } else if (isSameInAnyCase(ident, letters("inline-flex"), true)) {
      inside2 = { kind: DisplayInsideKind.Flex, value: VENDOR_PREFIX_NONE };
    } else if (isSameInAnyCase(ident, letters("-webkit-inline-flex"), true)) {
      inside2 = { kind: DisplayInsideKind.Flex, value: VENDOR_PREFIX_WEBKIT };
    } else if (isSameInAnyCase(ident, letters("-ms-inline-flexbox"), true)) {
      inside2 = { kind: DisplayInsideKind.Flex, value: VENDOR_PREFIX_MS };
    } else if (isSameInAnyCase(ident, letters("-webkit-inline-box"), true)) {
      inside2 = { kind: DisplayInsideKind.Box, value: VENDOR_PREFIX_WEBKIT };
    } else if (isSameInAnyCase(ident, letters("-moz-inline-box"), true)) {
      inside2 = { kind: DisplayInsideKind.Box, value: VENDOR_PREFIX_MOZ };
    } else if (isSameInAnyCase(ident, letters("inline-grid"), true)) {
      inside2 = { kind: DisplayInsideKind.Grid };
    } else {
      throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: ident }));
    }
    return new DisplayPair(DisplayOutside.Inline, inside2, false);
  }

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    const outside = this.outside;
    const inside = this.inside;
    switch (inside.kind) {
      case DisplayInsideKind.FlowRoot:
        if (outside === DisplayOutside.Inline && !this.isListItem) return dest.writeStrString("inline-block");
        break;
      case DisplayInsideKind.Table:
        if (outside === DisplayOutside.Inline && !this.isListItem) return dest.writeStrString("inline-table");
        break;
      case DisplayInsideKind.Flex:
        if (outside === DisplayOutside.Inline && !this.isListItem) {
          const prefix = inside.value;
          const result = vendorPrefixToCss(prefix, dest);
          if (result instanceof ThrownPrintErr) return result;
          if (prefix === VENDOR_PREFIX_MS) return dest.writeStrString("inline-flexbox");
          return dest.writeStrString("inline-flex");
        }
        break;
      case DisplayInsideKind.Box:
        if (outside === DisplayOutside.Inline && !this.isListItem) {
          const prefix = inside.value;
          const result = vendorPrefixToCss(prefix, dest);
          if (result instanceof ThrownPrintErr) return result;
          return dest.writeStrString("inline-box");
        }
        break;
      case DisplayInsideKind.Grid:
        if (outside === DisplayOutside.Inline && !this.isListItem) return dest.writeStrString("inline-grid");
        break;
    }
    const defaultOutside = this.inside.kind === DisplayInsideKind.Ruby ? DisplayOutside.Inline : DisplayOutside.Block;
    let needsSpace: boolean = false;
    if (this.outside !== defaultOutside || (this.inside.kind === DisplayInsideKind.Flow && !this.isListItem)) {
      const result = displayOutsideToCss(this.outside, dest);
      if (result instanceof ThrownPrintErr) return result;
      needsSpace = true;
    }
    if (this.inside.kind !== DisplayInsideKind.Flow) {
      if (needsSpace) {
        const result = dest.writeChar(ch(" "));
        if (result instanceof ThrownPrintErr) return result;
      }
      const result = displayInsideToCss(this.inside, dest);
      if (result instanceof ThrownPrintErr) return result;
      needsSpace = true;
    }
    if (this.isListItem) {
      if (needsSpace) {
        const result = dest.writeChar(ch(" "));
        if (result instanceof ThrownPrintErr) return result;
      }
      const result = dest.writeStrString("list-item");
      if (result instanceof ThrownPrintErr) return result;
    }
    return true;
  }
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords17GetAsciiCaseInsensitive(key: Bytes): Visibility | null {
  if (isTextInAnyCase(key, "visible")) return Visibility.Visible;
  if (isTextInAnyCase(key, "hidden")) return Visibility.Hidden;
  if (isTextInAnyCase(key, "collapse")) return Visibility.Collapse;
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords18GetAsciiCaseInsensitive(key: Bytes): DisplayKeyword | null {
  switch (key.length) {
    case 4:
      if (isTextInAnyCase(key, "none")) return DisplayKeyword.None;
      break;
    case 8:
      if (isTextInAnyCase(key, "contents")) return DisplayKeyword.Contents;
      break;
    case 9:
      if (isTextInAnyCase(key, "table-row")) return DisplayKeyword.TableRow;
      if (isTextInAnyCase(key, "ruby-base")) return DisplayKeyword.RubyBase;
      if (isTextInAnyCase(key, "ruby-text")) return DisplayKeyword.RubyText;
      break;
    case 10:
      if (isTextInAnyCase(key, "table-cell")) return DisplayKeyword.TableCell;
      break;
    case 12:
      if (isTextInAnyCase(key, "table-column")) return DisplayKeyword.TableColumn;
      break;
    case 13:
      if (isTextInAnyCase(key, "table-caption")) return DisplayKeyword.TableCaption;
      break;
    case 15:
      if (isTextInAnyCase(key, "table-row-group")) return DisplayKeyword.TableRowGroup;
      break;
    case 18:
      if (isTextInAnyCase(key, "table-header-group")) return DisplayKeyword.TableHeaderGroup;
      if (isTextInAnyCase(key, "table-footer-group")) return DisplayKeyword.TableFooterGroup;
      if (isTextInAnyCase(key, "table-column-group")) return DisplayKeyword.TableColumnGroup;
      break;
    case 19:
      if (isTextInAnyCase(key, "ruby-base-container")) return DisplayKeyword.RubyBaseContainer;
      if (isTextInAnyCase(key, "ruby-text-container")) return DisplayKeyword.RubyTextContainer;
      break;
  }
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords19GetAsciiCaseInsensitive(key: Bytes): DisplayOutside | null {
  if (isTextInAnyCase(key, "block")) return DisplayOutside.Block;
  if (isTextInAnyCase(key, "inline")) return DisplayOutside.Inline;
  if (isTextInAnyCase(key, "run-in")) return DisplayOutside.RunIn;
  return null;
}

function displayOutsideFromAsciiCaseInsensitive(ident: Bytes): DisplayOutside | null {
  return keywords19GetAsciiCaseInsensitive(ident);
}

function displayOutsideParse(input: Pinned<Parser>): DisplayOutside {
  return EnumPropertyParse<DisplayOutside>(input, displayOutsideFromAsciiCaseInsensitive);
}

function displayOutsideToCss(self: DisplayOutside, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<DisplayOutside>(self, dest, strFromDisplayOutside);
}

function strFromDisplayOutside(v: DisplayOutside): string {
  "use inline";
  switch (v) {
    case DisplayOutside.Block:
      return "block";
    case DisplayOutside.Inline:
      return "inline";
    default:
      return "run-in";
  }
}

/** A [`<display-inside>`](https://drafts.csswg.org/css-display-3/#typedef-display-inside) value. */
const enum DisplayInsideKind {
  Flow,
  FlowRoot,
  Table,
  Flex,
  Box,
  Grid,
  Ruby,
}
type DisplayInside =
  | { readonly kind: DisplayInsideKind.Flow }
  | { readonly kind: DisplayInsideKind.FlowRoot }
  | { readonly kind: DisplayInsideKind.Table }
  | { readonly kind: DisplayInsideKind.Flex; readonly value: VendorPrefix }
  | { readonly kind: DisplayInsideKind.Box; readonly value: VendorPrefix }
  | { readonly kind: DisplayInsideKind.Grid }
  | { readonly kind: DisplayInsideKind.Ruby };

function displayInsideParse(input: Pinned<Parser>): DisplayInside {
  const location = input.currentSourceLocation();
  const ident = input.expectIdent();
  // 10 keys → if-chain over `eql_case_insensitive_ascii::<true>`.
  if (isSameInAnyCase(ident, letters("flow"), true)) return { kind: DisplayInsideKind.Flow };
  if (isSameInAnyCase(ident, letters("flow-root"), true)) return { kind: DisplayInsideKind.FlowRoot };
  if (isSameInAnyCase(ident, letters("table"), true)) return { kind: DisplayInsideKind.Table };
  if (isSameInAnyCase(ident, letters("flex"), true)) return { kind: DisplayInsideKind.Flex, value: VENDOR_PREFIX_NONE };
  if (isSameInAnyCase(ident, letters("-webkit-flex"), true)) return { kind: DisplayInsideKind.Flex, value: VENDOR_PREFIX_WEBKIT };
  if (isSameInAnyCase(ident, letters("-ms-flexbox"), true)) return { kind: DisplayInsideKind.Flex, value: VENDOR_PREFIX_MS };
  if (isSameInAnyCase(ident, letters("-webkit-box"), true)) return { kind: DisplayInsideKind.Box, value: VENDOR_PREFIX_WEBKIT };
  if (isSameInAnyCase(ident, letters("-moz-box"), true)) return { kind: DisplayInsideKind.Box, value: VENDOR_PREFIX_MOZ };
  if (isSameInAnyCase(ident, letters("grid"), true)) return { kind: DisplayInsideKind.Grid };
  if (isSameInAnyCase(ident, letters("ruby"), true)) return { kind: DisplayInsideKind.Ruby };
  throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: ident }));
}

function displayInsideToCss(self: DisplayInside, dest: Pinned<Printer>): true | ThrownPrintErr {
  switch (self.kind) {
    case DisplayInsideKind.Flow:
      return dest.writeStrString("flow");
    case DisplayInsideKind.FlowRoot:
      return dest.writeStrString("flow-root");
    case DisplayInsideKind.Table:
      return dest.writeStrString("table");
    case DisplayInsideKind.Flex: {
      const prefix = self.value;
      const result = vendorPrefixToCss(prefix, dest);
      if (result instanceof ThrownPrintErr) return result;
      if (prefix === VENDOR_PREFIX_MS) return dest.writeStrString("flexbox");
      return dest.writeStrString("flex");
    }
    case DisplayInsideKind.Box: {
      const prefix = self.value;
      const result = vendorPrefixToCss(prefix, dest);
      if (result instanceof ThrownPrintErr) return result;
      return dest.writeStrString("box");
    }
    case DisplayInsideKind.Grid:
      return dest.writeStrString("grid");
    case DisplayInsideKind.Ruby:
      return dest.writeStrString("ruby");
  }
}
