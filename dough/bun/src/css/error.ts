"use on demand";
"use among threads";
import { Buf } from "../../rust/buf.ts";
import { type Bytes, kept } from "../../rust/bytes.ts";
import { Formatter, formatted } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { pinned } from "../../rust/vec.ts";
import { letters } from "dough";
import { Data, Kind0, Location as AstLocation, type Log, MetadataKind, Msg, RANGE_NONE, type Source } from "../ast/index.ts";
import { trim } from "../bun-alloc/index.ts";
import { boundedArrayAlignedAsSlice } from "../bun-core/bounded-array.ts";
import { getLinesInText } from "../bun-core/string/immutable.ts";
import type { SourceLocation, Token } from "./css-parser.ts";
import { type Location as CssLocation, tokenFmt } from "./index.ts";
import { MAX_SELECTOR_EXPANSION } from "./rules/index.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";

export function parserErrorIntoParserError(self: ParserError): ParserError {
  return self;
}

/** An error with a source location. */
export class Err<T extends number> implements Value {
  constructor(
    /** The type of error that occurred. */
    readonly kind: T,
    /** The location where the error occurred. */
    readonly loc: ErrorLocation | null,
  ) {}

  fmt(this: Err<PrinterErrorKind>, f: Formatter): true | null {
    return printerErrorKindFmt(this.kind, f);
  }

  addToLogger(this: Err<MinifyErrorKind>, log: Log, source: Pinned<Source>): void {
    const text = pinned(new Buf());
    text.addText(formatted(f => minifyErrorKindFmt(this.kind, f)));
    // An error with no location still reports the file name.
    const loc = this.loc;
    const location = loc !== null ? loc.toLocation(source) : AstLocation.initOrNull(source, RANGE_NONE);
    const text2: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Owned, value: text };
    log.addMsg(
      new Msg(Kind0.Err, new Data(text2, location), { kind: MetadataKind.Build }, /* notes */ [], /* redactSensitiveInformation */ false),
    );
    log.errors = (log.errors + 1) >>> 0;
  }
}

/** An error with a source location. */
export class ErrParserError implements Value {
  unused: u8 = 0;

  constructor(
    /** The type of error that occurred. */
    readonly kind: ParserError,
    /** The location where the error occurred. */
    readonly loc: ErrorLocation | null,
  ) {}

  fmt(this: Pinned<ErrParserError>, f: Formatter): true | null {
    return parserErrorFmt(this.kind, f);
  }

  static fromParseError(err: Pinned<ParseError>): ErrParserError {
    const errKind = err.kind;
    let kind: ParserError;
    if (errKind.kind === ParserErrorKindTag.basic) {
      const b = errKind.value;
      switch (b.kind) {
        case BasicParseErrorKindTag.unexpected_token:
          kind = { kind: ParserErrorTag.unexpected_token, value: b.value };
          break;
        case BasicParseErrorKindTag.end_of_input:
          kind = { kind: ParserErrorTag.end_of_input };
          break;
        case BasicParseErrorKindTag.at_rule_invalid:
          kind = { kind: ParserErrorTag.at_rule_invalid, value: b.value };
          break;
        case BasicParseErrorKindTag.at_rule_body_invalid:
          kind = { kind: ParserErrorTag.at_rule_body_invalid };
          break;
        case BasicParseErrorKindTag.qualified_rule_invalid:
          kind = { kind: ParserErrorTag.qualified_rule_invalid };
          break;
      }
    } else {
      kind = errKind.value;
    }
    return new ErrParserError(kind, new ErrorLocation(err.location.line, err.location.column));
  }

  addToLogger(this: Pinned<ErrParserError>, log: Log, source: Pinned<Source>): void {
    const text = pinned(new Buf());
    text.addText(formatted(f => parserErrorFmt(this.kind, f)));
    // An error with no location still reports the file name.
    const loc = this.loc;
    const location = loc !== null ? loc.toLocation(source) : AstLocation.initOrNull(source, RANGE_NONE);
    const text2: Cow<Bytes, Pinned<Buf>> = { kind: CowKind.Owned, value: text };
    log.addMsg(
      new Msg(Kind0.Err, new Data(text2, location), { kind: MetadataKind.Build }, /* notes */ [], /* redactSensitiveInformation */ false),
    );
    log.errors = (log.errors + 1) >>> 0;
  }
}

/** Extensible parse errors that can be encountered by client parsing implementations. */
export class ParseError implements Value {
  constructor(
    /** Details of this error */
    public kind: ParserErrorKind,
    /** Location where this error occurred */
    public location: SourceLocation,
  ) {}

  moved(): ParseError {
    return new ParseError(this.kind, this.location);
  }

  become(this: Pinned<ParseError>, other: ParseError): void {
    this.kind = other.kind;
    this.location = other.location;
  }
}

export const enum ParserErrorKindTag {
  /** A fundamental parse error from a built-in parsing routine. */
  basic,
  /** A parse error reported by downstream consumer code. */
  custom,
}
export type ParserErrorKind =
  | { readonly kind: ParserErrorKindTag.basic; readonly value: BasicParseErrorKind }
  | { readonly kind: ParserErrorKindTag.custom; readonly value: ParserError };

export function parserErrorKindFmt(self: ParserErrorKind, f: Formatter): true | null {
  "use inline";
  if (self.kind === ParserErrorKindTag.basic) {
    const kind = self.value;
    return basicParseErrorKindFmt(kind, f);
  }
  const kind = self.value;
  return parserErrorFmt(kind, f);
}

/** The fundamental parsing errors that can be triggered by built-in parsing routines. */
export const enum BasicParseErrorKindTag {
  /** An unexpected token was encountered. */
  unexpected_token,
  /** The end of the input was encountered unexpectedly. */
  end_of_input,
  /** An `@` rule was encountered that was invalid. */
  at_rule_invalid,
  /** The body of an '@' rule was invalid. */
  at_rule_body_invalid,
  /** A qualified rule was encountered that was invalid. */
  qualified_rule_invalid,
}
export type BasicParseErrorKind =
  | { readonly kind: BasicParseErrorKindTag.unexpected_token; readonly value: Token }
  | { readonly kind: BasicParseErrorKindTag.end_of_input }
  | { readonly kind: BasicParseErrorKindTag.at_rule_invalid; readonly value: Bytes }
  | { readonly kind: BasicParseErrorKindTag.at_rule_body_invalid }
  | { readonly kind: BasicParseErrorKindTag.qualified_rule_invalid };

function basicParseErrorKindFmt(self: BasicParseErrorKind, f: Formatter): true | null {
  switch (self.kind) {
    case BasicParseErrorKindTag.unexpected_token: {
      const token = self.value;
      f.add(`unexpected token: ${formatted(f => tokenFmt(token, f))}`);
      return true;
    }
    case BasicParseErrorKindTag.end_of_input:
      f.add("unexpected end of input");
      return true;
    case BasicParseErrorKindTag.at_rule_invalid: {
      const rule = self.value;
      f.add(`invalid @ rule encountered: '@${asUtf8(rule)}'`);
      return true;
    }
    case BasicParseErrorKindTag.at_rule_body_invalid:
      // try writer.print("invalid @ body rule encountered: '@{s}'", .{});
      f.add("invalid @ body rule encountered");
      return true;
    case BasicParseErrorKindTag.qualified_rule_invalid:
      f.add("invalid qualified rule encountered");
      return true;
  }
}

/** A line and column location within a source file. */
export class ErrorLocation implements Value {
  constructor(
    /** The line number, starting from 0. */
    readonly line: u32,
    /** The column number, starting from 1. */
    readonly column: u32,
  ) {}

  toLocation(source: Pinned<Source>): AstLocation {
    const boundedArrayAligned = getLinesInText(cowDeref_U8s(source.contents), this.line);
    const lineText = boundedArrayAligned !== null ? kept(trim(boundedArrayAlignedAsSlice(boundedArrayAligned)[0], letters("\r\n"))) : null;
    const line = (this.line + 1) >>> 0;
    return new AstLocation(
      /* file */ kept(source.path.text),
      kept(source.path.namespace),
      lineText,
      /* length */ 0,
      /* offset */ 0,
      line,
      this.column,
    );
  }
}

/** A printer error type. */
export const enum PrinterErrorKind {
  /** A [std::fmt::Error](std::fmt::Error) was encountered in the underlying destination. */
  fmt_error,
  /** The CSS modules pattern must end with `[local]` for use in CSS grid. */
  invalid_css_modules_pattern_in_grid,
  /**
   * Substituting parent selectors for `&` while compiling CSS nesting for
   * the configured targets exceeded the expansion limit.
   */
  maximum_nesting_expansion,
  /**
   * Serializing a style rule once per vendor prefix re-serializes its whole
   * body in every pass, so nesting vendor-prefixed multi-selector rules
   * expands the output multiplicatively with depth. The total bytes emitted
   * by those duplicate passes exceeded the expansion limit.
   */
  maximum_vendor_prefix_expansion,
  no_import_records,
}

export function printerErrorKindFmt(self: PrinterErrorKind, f: Formatter): true | null {
  switch (self) {
    case PrinterErrorKind.fmt_error:
      f.add("Formatting error occurred");
      return true;
    case PrinterErrorKind.invalid_css_modules_pattern_in_grid:
      f.add("CSS modules pattern must end with '[local]' when used in CSS grid");
      return true;
    case PrinterErrorKind.maximum_nesting_expansion:
      f.add("Maximum nesting expansion exceeded when compiling CSS nesting for the configured targets");
      return true;
    case PrinterErrorKind.maximum_vendor_prefix_expansion:
      f.add("Maximum vendor-prefix expansion exceeded when serializing deeply nested vendor-prefixed selectors");
      return true;
    default:
      f.add("No import records found");
      return true;
  }
}

/** A parser error. */
export const enum ParserErrorTag {
  /** An at rule body was invalid. */
  at_rule_body_invalid,
  /** An at rule prelude was invalid. */
  at_rule_prelude_invalid,
  /** An unknown or unsupported at rule was encountered. */
  at_rule_invalid,
  /** Unexpectedly encountered the end of input data. */
  end_of_input,
  /** A declaration was invalid. */
  invalid_declaration,
  /** A media query was invalid. */
  invalid_media_query,
  /** Invalid CSS nesting. */
  invalid_nesting,
  /** The @nest rule is deprecated. */
  deprecated_nest_rule,
  /** An invalid selector in an `@page` rule. */
  invalid_page_selector,
  /** An invalid value was encountered. */
  invalid_value,
  /** Invalid qualified rule. */
  qualified_rule_invalid,
  /** A selector was invalid. */
  selector_error,
  /** An `@import` rule was encountered after any rule besides `@charset` or `@layer`. */
  unexpected_import_rule,
  /** A `@namespace` rule was encountered after any rules besides `@charset`, `@import`, or `@layer`. */
  unexpected_namespace_rule,
  /** An unexpected token was encountered. */
  unexpected_token,
  /** Maximum nesting depth was reached. */
  maximum_nesting_depth,
  unexpected_value,
  input_too_large,
}
export type ParserError =
  | { readonly kind: ParserErrorTag.at_rule_body_invalid }
  | { readonly kind: ParserErrorTag.at_rule_prelude_invalid }
  | { readonly kind: ParserErrorTag.at_rule_invalid; readonly value: Bytes }
  | { readonly kind: ParserErrorTag.end_of_input }
  | { readonly kind: ParserErrorTag.invalid_declaration }
  | { readonly kind: ParserErrorTag.invalid_media_query }
  | { readonly kind: ParserErrorTag.invalid_nesting }
  | { readonly kind: ParserErrorTag.deprecated_nest_rule }
  | { readonly kind: ParserErrorTag.invalid_page_selector }
  | { readonly kind: ParserErrorTag.invalid_value }
  | { readonly kind: ParserErrorTag.qualified_rule_invalid }
  | { readonly kind: ParserErrorTag.selector_error; readonly value: SelectorError }
  | { readonly kind: ParserErrorTag.unexpected_import_rule }
  | { readonly kind: ParserErrorTag.unexpected_namespace_rule }
  | { readonly kind: ParserErrorTag.unexpected_token; readonly value: Token }
  | { readonly kind: ParserErrorTag.maximum_nesting_depth }
  | { readonly kind: ParserErrorTag.unexpected_value; readonly expected: Bytes; readonly received: Bytes }
  | { readonly kind: ParserErrorTag.input_too_large };

export function parserErrorFmt(self: ParserError, f: Formatter): true | null {
  switch (self.kind) {
    case ParserErrorTag.at_rule_body_invalid:
      f.add("Invalid at-rule body");
      return true;
    case ParserErrorTag.at_rule_prelude_invalid:
      f.add("Invalid at-rule prelude");
      return true;
    case ParserErrorTag.at_rule_invalid: {
      const name = self.value;
      f.add(`Unknown at-rule @${asUtf8(name)}`);
      return true;
    }
    case ParserErrorTag.end_of_input:
      f.add("Unexpected end of input");
      return true;
    case ParserErrorTag.invalid_declaration:
      f.add("Invalid declaration");
      return true;
    case ParserErrorTag.invalid_media_query:
      f.add("Invalid media query");
      return true;
    case ParserErrorTag.invalid_nesting:
      f.add("Invalid CSS nesting");
      return true;
    case ParserErrorTag.deprecated_nest_rule:
      f.add("The @nest rule is deprecated, use standard CSS nesting instead");
      return true;
    case ParserErrorTag.invalid_page_selector:
      f.add("Invalid @page selector");
      return true;
    case ParserErrorTag.invalid_value:
      f.add("Invalid value");
      return true;
    case ParserErrorTag.qualified_rule_invalid:
      f.add("Invalid qualified rule");
      return true;
    case ParserErrorTag.selector_error: {
      const err = self.value;
      f.add(`Invalid selector. ${formatted(f => selectorErrorFmt(err, f))}`);
      return true;
    }
    case ParserErrorTag.unexpected_import_rule:
      f.add("@import rules must come before any other rules except @charset and @layer");
      return true;
    case ParserErrorTag.unexpected_namespace_rule:
      f.add("@namespace rules must come before any other rules except @charset, @import, and @layer");
      return true;
    case ParserErrorTag.unexpected_token: {
      const token = self.value;
      f.add(`Unexpected token: ${formatted(f => tokenFmt(token, f))}`);
      return true;
    }
    case ParserErrorTag.maximum_nesting_depth:
      f.add("Maximum CSS nesting depth exceeded");
      return true;
    case ParserErrorTag.unexpected_value: {
      const { expected, received } = self;
      f.add(`Expected ${asUtf8(expected)}, received ${asUtf8(received)}`);
      return true;
    }
    case ParserErrorTag.input_too_large:
      f.add("CSS file is too large to parse (2 GiB maximum)");
      return true;
  }
}

/** A selector parsing error. */
export const enum SelectorErrorKind {
  /** An unexpected token was found in an attribute selector. */
  bad_value_in_attr,
  /** An unexpected token was found in a class selector. */
  class_needs_ident,
  /** A dangling combinator was found. */
  dangling_combinator,
  /** An empty selector. */
  empty_selector,
  /** A `|` was expected in an attribute selector. */
  expected_bar_in_attr,
  /** A namespace was expected. */
  expected_namespace,
  /** An unexpected token was encountered in a namespace. */
  explicit_namespace_unexpected_token,
  /** An invalid pseudo class was encountered after a pseudo element. */
  invalid_pseudo_class_after_pseudo_element,
  /** An invalid pseudo class was encountered after a `-webkit-scrollbar` pseudo element. */
  invalid_pseudo_class_after_webkit_scrollbar,
  /** Invalid qualified name in attribute selector. */
  invalid_qual_name_in_attr,
  /** The current token is not allowed in this state. */
  invalid_state,
  /** The selector is required to have the `&` nesting selector at the start. */
  missing_nesting_prefix,
  /** The selector is missing a `&` nesting selector. */
  missing_nesting_selector,
  /** No qualified name in attribute selector. */
  no_qualified_name_in_attribute_selector,
  /** An invalid token was encountered in a pseudo element. */
  pseudo_element_expected_ident,
  /** An unexpected identifier was encountered. */
  unexpected_ident,
  /** An unexpected token was encountered inside an attribute selector. */
  unexpected_token_in_attribute_selector,
  /** An unsupported pseudo class or pseudo element was encountered. */
  unsupported_pseudo_class_or_element,
  unexpected_selector_after_pseudo_element,
  ambiguous_css_module_class,
}
export type SelectorError =
  | { readonly kind: SelectorErrorKind.bad_value_in_attr; readonly value: Token }
  | { readonly kind: SelectorErrorKind.class_needs_ident; readonly value: Token }
  | { readonly kind: SelectorErrorKind.dangling_combinator }
  | { readonly kind: SelectorErrorKind.empty_selector }
  | { readonly kind: SelectorErrorKind.expected_bar_in_attr; readonly value: Token }
  | { readonly kind: SelectorErrorKind.expected_namespace; readonly value: Bytes }
  | { readonly kind: SelectorErrorKind.explicit_namespace_unexpected_token; readonly value: Token }
  | { readonly kind: SelectorErrorKind.invalid_pseudo_class_after_pseudo_element }
  | { readonly kind: SelectorErrorKind.invalid_pseudo_class_after_webkit_scrollbar }
  | { readonly kind: SelectorErrorKind.invalid_qual_name_in_attr; readonly value: Token }
  | { readonly kind: SelectorErrorKind.invalid_state }
  | { readonly kind: SelectorErrorKind.missing_nesting_prefix }
  | { readonly kind: SelectorErrorKind.missing_nesting_selector }
  | { readonly kind: SelectorErrorKind.no_qualified_name_in_attribute_selector; readonly value: Token }
  | { readonly kind: SelectorErrorKind.pseudo_element_expected_ident; readonly value: Token }
  | { readonly kind: SelectorErrorKind.unexpected_ident; readonly value: Bytes }
  | { readonly kind: SelectorErrorKind.unexpected_token_in_attribute_selector; readonly value: Token }
  | { readonly kind: SelectorErrorKind.unsupported_pseudo_class_or_element; readonly value: Bytes }
  | { readonly kind: SelectorErrorKind.unexpected_selector_after_pseudo_element; readonly value: Token }
  | { readonly kind: SelectorErrorKind.ambiguous_css_module_class; readonly value: Bytes };

function selectorErrorFmt(self: SelectorError, f: Formatter): true | null {
  switch (self.kind) {
    case SelectorErrorKind.dangling_combinator:
      f.add("Found a dangling combinator with no selector");
      return true;
    case SelectorErrorKind.empty_selector:
      f.add("Empty selector is not allowed");
      return true;
    case SelectorErrorKind.invalid_state:
      f.add("Token is not allowed in this state");
      return true;
    case SelectorErrorKind.missing_nesting_prefix:
      f.add("Selector must start with the '&' nesting selector");
      return true;
    case SelectorErrorKind.missing_nesting_selector:
      f.add("Missing '&' nesting selector");
      return true;
    case SelectorErrorKind.invalid_pseudo_class_after_pseudo_element:
      f.add("Invalid pseudo-class after pseudo-element");
      return true;
    case SelectorErrorKind.invalid_pseudo_class_after_webkit_scrollbar:
      f.add("Invalid pseudo-class after -webkit-scrollbar");
      return true;
    case SelectorErrorKind.expected_namespace:
      f.add(`Expected namespace '${asUtf8(self.value)}'`);
      return true;
    case SelectorErrorKind.unexpected_ident:
      f.add(`Unexpected identifier '${asUtf8(self.value)}'`);
      return true;
    case SelectorErrorKind.unsupported_pseudo_class_or_element:
      f.add(`Unsupported pseudo-class or pseudo-element '${asUtf8(self.value)}'`);
      return true;
    case SelectorErrorKind.bad_value_in_attr: {
      const tok = self.value;
      f.add(`Invalid value in attribute selector: ${formatted(f => tokenFmt(tok, f))}`);
      return true;
    }
    case SelectorErrorKind.class_needs_ident: {
      const tok = self.value;
      f.add(`Expected identifier after '.' in class selector, found: ${formatted(f => tokenFmt(tok, f))}`);
      return true;
    }
    case SelectorErrorKind.expected_bar_in_attr: {
      const tok = self.value;
      f.add(`Expected '|' in attribute selector, found: ${formatted(f => tokenFmt(tok, f))}`);
      return true;
    }
    case SelectorErrorKind.explicit_namespace_unexpected_token: {
      const tok = self.value;
      f.add(`Unexpected token in namespace: ${formatted(f => tokenFmt(tok, f))}`);
      return true;
    }
    case SelectorErrorKind.invalid_qual_name_in_attr: {
      const tok = self.value;
      f.add(`Invalid qualified name in attribute selector: ${formatted(f => tokenFmt(tok, f))}`);
      return true;
    }
    case SelectorErrorKind.no_qualified_name_in_attribute_selector: {
      const tok = self.value;
      f.add(`Missing qualified name in attribute selector: ${formatted(f => tokenFmt(tok, f))}`);
      return true;
    }
    case SelectorErrorKind.pseudo_element_expected_ident: {
      const tok = self.value;
      f.add(`Expected identifier in pseudo-element, found: ${formatted(f => tokenFmt(tok, f))}`);
      return true;
    }
    case SelectorErrorKind.unexpected_token_in_attribute_selector: {
      const tok = self.value;
      f.add(`Unexpected token in attribute selector: ${formatted(f => tokenFmt(tok, f))}`);
      return true;
    }
    case SelectorErrorKind.unexpected_selector_after_pseudo_element: {
      const tok = self.value;
      f.add(`Unexpected selector after pseudo-element: ${formatted(f => tokenFmt(tok, f))}`);
      return true;
    }
    case SelectorErrorKind.ambiguous_css_module_class: {
      const name = self.value;
      f.add(`CSS module class: '${asUtf8(name)}' is currently not supported.`);
      return true;
    }
  }
}

export class ErrorWithLocation implements Value {
  constructor(
    readonly kind: MinifyErrorKind,
    readonly loc: CssLocation,
  ) {}
}

/** A transformation error. */
export const enum MinifyErrorKind {
  /**
   * Compiling nested rules for the configured browser targets would expand to
   * more than `cssRules::MAX_SELECTOR_EXPANSION` selectors.
   */
  selector_expansion_limit_exceeded,
  /**
   * Rule minification failed without recording a more specific diagnostic on
   * `MinifyContext.err`. Defensive fallback — every failing path is expected
   * to record one before returning an error.
   */
  unknown,
}

export function minifyErrorKindFmt(self: MinifyErrorKind, f: Formatter): true | null {
  if (self === MinifyErrorKind.selector_expansion_limit_exceeded) {
    f.add(
      `Nested CSS rules expand to more than ${MAX_SELECTOR_EXPANSION} selectors when compiled for the configured browser targets. Reduce the nesting depth or the number of selectors per rule, or target browsers that support CSS nesting.`,
    );
    return true;
  }
  f.add("CSS minification failed");
  return true;
}

export class ThrownErrMinifyErrorKind {
  constructor(readonly error: Err<MinifyErrorKind>) {}
}

export class ThrownErrParserError {
  constructor(readonly error: Pinned<ErrParserError>) {}
}

export class ThrownErrPrinterErrorKind {
  constructor(readonly error: Err<PrinterErrorKind>) {}
}

export class ThrownParseErrorParserError {
  constructor(readonly error: Pinned<ParseError>) {}
}

let sparedParseErrorParserError: PerThread<ThrownParseErrorParserError | null> = null;
export function spareParseErrorParserError(it: ThrownParseErrorParserError): void {
  sparedParseErrorParserError = it;
}

export function thrownParseErrorParserError(error: ParseError): ThrownParseErrorParserError {
  const it = sparedParseErrorParserError;
  if (it === null) return new ThrownParseErrorParserError(pinned(error.moved()));
  sparedParseErrorParserError = null;
  it.error.become(error);
  return it;
}
