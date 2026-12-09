"use on demand";
"use among threads";
import { type Bytes, isTextInAnyCase } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, mappedList, pinned } from "../../../rust/vec.ts";
import { ch } from "dough";
import { ThrownPrintErr } from "../../common/records.ts";
import {
  CssTokenKind,
  EnumPropertyParse,
  EnumPropertyToCss,
  type Parser,
  type ParserOptions,
  type ParserState,
  RuleBodyParser,
  parseString,
  toCss2,
} from "../css-parser.ts";
import { DeclarationBlock, parseDeclaration } from "../declaration.ts";
import {
  type ParserError,
  ParserErrorTag,
  ThrownParseErrorParserError,
  parserErrorIntoParserError,
  spareParseErrorParserError,
  thrownParseErrorParserError,
} from "../error.ts";
import type { Location } from "../index.ts";
import type { Printer } from "../printer.ts";
import { type PropertyTableProperty, propertyToCss } from "../properties/property-table.ts";
import { declBlock as rulesDeclBlock, declBlockToCss } from "./index.ts";

/** A [page margin box](https://www.w3.org/TR/css-page-3/#margin-boxes). */
export const enum PageMarginBox {
  /** A fixed-size box defined by the intersection of the top and left margins of the page box. */
  TopLeftCorner,
  /** A variable-width box filling the top page margin between the top-left-corner and top-center page-margin boxes. */
  TopLeft,
  /**
   * A variable-width box centered horizontally between the page's left and right border edges and filling the
   * page top margin between the top-left and top-right page-margin boxes.
   */
  TopCenter,
  /** A variable-width box filling the top page margin between the top-center and top-right-corner page-margin boxes. */
  TopRight,
  /** A fixed-size box defined by the intersection of the top and right margins of the page box. */
  TopRightCorner,
  /** A variable-height box filling the left page margin between the top-left-corner and left-middle page-margin boxes. */
  LeftTop,
  /**
   * A variable-height box centered vertically between the page's top and bottom border edges and filling the
   * left page margin between the left-top and left-bottom page-margin boxes.
   */
  LeftMiddle,
  /** A variable-height box filling the left page margin between the left-middle and bottom-left-corner page-margin boxes. */
  LeftBottom,
  /** A variable-height box filling the right page margin between the top-right-corner and right-middle page-margin boxes. */
  RightTop,
  /**
   * A variable-height box centered vertically between the page's top and bottom border edges and filling the right
   * page margin between the right-top and right-bottom page-margin boxes.
   */
  RightMiddle,
  /** A variable-height box filling the right page margin between the right-middle and bottom-right-corner page-margin boxes. */
  RightBottom,
  /** A fixed-size box defined by the intersection of the bottom and left margins of the page box. */
  BottomLeftCorner,
  /** A variable-width box filling the bottom page margin between the bottom-left-corner and bottom-center page-margin boxes. */
  BottomLeft,
  /**
   * A variable-width box centered horizontally between the page's left and right border edges and filling the bottom
   * page margin between the bottom-left and bottom-right page-margin boxes.
   */
  BottomCenter,
  /** A variable-width box filling the bottom page margin between the bottom-center and bottom-right-corner page-margin boxes. */
  BottomRight,
  /** A fixed-size box defined by the intersection of the bottom and right margins of the page box. */
  BottomRightCorner,
}

/**
 * A page pseudo class within an `@page` selector.
 *
 * See [PageSelector](PageSelector).
 */
const enum PagePseudoClass {
  /** The `:left` pseudo class. */
  Left,
  /** The `:right` pseudo class. */
  Right,
  /** The `:first` pseudo class. */
  First,
  /** The `:last` pseudo class. */
  Last,
  /** The `:blank` pseudo class. */
  Blank,
}

/**
 * A [page selector](https://www.w3.org/TR/css-page-3/#typedef-page-selector)
 * within a `@page` rule.
 *
 * Either a name or at least one pseudo class is required.
 */
export class PageSelector implements Value {
  constructor(
    /** An optional named page type. */
    public name: Bytes | null,
    /** A list of page pseudo classes. */
    readonly pseudoClasses: Inline<Pinned<Vec<PagePseudoClass>>>,
  ) {}

  moved(): PageSelector {
    return new PageSelector(this.name, this.pseudoClasses.moved());
  }

  become(this: Pinned<PageSelector>, other: PageSelector): void {
    this.name = other.name;
    this.pseudoClasses.become(other.pseudoClasses);
  }

  toCss(this: Pinned<PageSelector>, dest: Pinned<Printer>): true | ThrownPrintErr {
    const name = this.name;
    if (name !== null) {
      const result = dest.serializeIdentifier(name);
      if (result instanceof ThrownPrintErr) return result;
    }
    for (const pseudo of this.pseudoClasses.all()) {
      const result = dest.writeChar(ch(":"));
      if (result instanceof ThrownPrintErr) return result;
      const css = pagePseudoClassToCss(pseudo, dest);
      if (css instanceof ThrownPrintErr) return css;
    }
    return true;
  }

  deepClone(this: Pinned<PageSelector>): PageSelector {
    // `name` is an arena-owned slice → identity copy; `PagePseudoClass` is `Copy`.
    return new PageSelector(this.name, mappedList<PagePseudoClass, PagePseudoClass>(this.pseudoClasses.all(), item => item).moved());
  }

  static parse(input: Pinned<Parser>): PageSelector {
    let name: Bytes | null;
    try {
      name = input.tryParse<Bytes>(i => i.expectIdent());
    } catch (e) {
      if (!(e instanceof ThrownParseErrorParserError)) throw e;
      spareParseErrorParserError(e);
      name = null;
    }
    const pseudoClasses = pinned(new Vec<PagePseudoClass>());
    for (;;) {
      // Whitespace is not allowed between pseudo classes
      const state = input.state();
      const result = caught(() => input.nextIncludingWhitespace(), ThrownParseErrorParserError, spareParseErrorParserError);
      const isColon = !(result instanceof ThrownParseErrorParserError) && result.kind === CssTokenKind.Colon;
      if (isColon) {
        const vv = pagePseudoClassParse(input);
        pseudoClasses.push(vv);
      } else {
        input.reset(state);
        break;
      }
    }
    if (name === null && pseudoClasses.length === 0) {
      throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_page_selector }));
    }
    return new PageSelector(name, pseudoClasses.moved());
  }
}

class PageMarginRule implements Value {
  constructor(
    /** The margin box identifier for this rule. */
    public marginBox: PageMarginBox,
    /** The declarations within the rule. */
    readonly declarations: Inline<Pinned<DeclarationBlock>>,
  ) {}

  moved(): PageMarginRule {
    return new PageMarginRule(this.marginBox, this.declarations.moved());
  }

  become(this: Pinned<PageMarginRule>, other: PageMarginRule): void {
    this.marginBox = other.marginBox;
    this.declarations.become(other.declarations);
  }

  toCss(this: Pinned<PageMarginRule>, dest: Pinned<Printer>): true | ThrownPrintErr {
    // #[cfg(feature = "sourcemap")]
    // dest.add_mapping(self.loc);
    const result = dest.writeChar(ch("@"));
    if (result instanceof ThrownPrintErr) return result;
    const css = pageMarginBoxToCss(this.marginBox, dest);
    if (css instanceof ThrownPrintErr) return css;
    return declBlockToCss(this.declarations, dest);
  }

  deepClone(this: Pinned<PageMarginRule>): PageMarginRule {
    return new PageMarginRule(this.marginBox, rulesDeclBlock(this.declarations));
  }
}

/** A [@page](https://www.w3.org/TR/css-page-3/#at-page-rule) rule. */
export class PageRule implements Value {
  constructor(
    /** A list of page selectors. */
    readonly selectors: Pinned<Records<PageSelector>>,
    /** The declarations within the `@page` rule. */
    readonly declarations: Pinned<DeclarationBlock>,
    /** The nested margin rules. */
    readonly rules: Pinned<Records<PageMarginRule>>,
  ) {}

  toCss(dest: Pinned<Printer>): true | ThrownPrintErr {
    // #[cfg(feature = "sourcemap")]
    // dest.add_mapping(self.loc);
    const result = dest.writeStrString("@page");
    if (result instanceof ThrownPrintErr) return result;
    if (this.selectors.length >= 1) {
      const firstsel = this.selectors.room[0];
      // Space is only required if the first selector has a name.
      if (firstsel.name !== null) {
        const writeChar = dest.writeChar(ch(" "));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
      }
      const result = dest.writeCommaSeparated<Pinned<Records<PageSelector>>, Pinned<PageSelector>, PageSelector>(
        this.selectors,
        (d, sel) => {
          const css = sel.toCss(d);
          if (css instanceof ThrownPrintErr) return css;
          return true;
        },
      );
      if (result instanceof ThrownPrintErr) return result;
    }
    const whitespace = dest.whitespace();
    if (whitespace instanceof ThrownPrintErr) return whitespace;
    const writeChar = dest.writeChar(ch("{"));
    if (writeChar instanceof ThrownPrintErr) return writeChar;
    dest.indent();
    let i: usize = 0;
    const len = this.declarations.len() + this.rules.length;
    // Both declaration fields are property lists; iterate as (slice, important) pairs.
    const declsGroups: [[Lasting<PropertyTableProperty[]>, boolean], [Lasting<PropertyTableProperty[]>, boolean]] = [
      [this.declarations.declarations.all(), false],
      [this.declarations.importantDeclarations.all(), true],
    ];
    const all: Lasting<[Lasting<PropertyTableProperty[]>, boolean][]> = [declsGroups[0], declsGroups[1]];
    for (const [decls, important] of all) {
      for (const decl of decls) {
        const newline = dest.newline();
        if (newline instanceof ThrownPrintErr) return newline;
        const css = propertyToCss(decl, dest, important);
        if (css instanceof ThrownPrintErr) return css;
        if (i !== len - 1 || !dest.minify) {
          const writeChar = dest.writeChar(ch(";"));
          if (writeChar instanceof ThrownPrintErr) return writeChar;
        }
        i++;
      }
    }
    if (this.rules.length !== 0) {
      if (!dest.minify && this.declarations.len() > 0) {
        const writeChar = dest.writeChar(10);
        if (writeChar instanceof ThrownPrintErr) return writeChar;
      }
      const newline = dest.newline();
      if (newline instanceof ThrownPrintErr) return newline;
      const result = dest.writeSeparated_2<Pinned<Records<PageMarginRule>>, Pinned<PageMarginRule>, PageMarginRule>(
        this.rules,
        d => {
          if (!d.minify) {
            const writeChar = d.writeChar(10);
            if (writeChar instanceof ThrownPrintErr) return writeChar;
          }
          const newline = d.newline();
          if (newline instanceof ThrownPrintErr) return newline;
          return true;
        },
        (d, rule) => {
          const css = rule.toCss(d);
          if (css instanceof ThrownPrintErr) return css;
          return true;
        },
      );
      if (result instanceof ThrownPrintErr) return result;
    }
    dest.dedent();
    const newline = dest.newline();
    if (newline instanceof ThrownPrintErr) return newline;
    return dest.writeChar(ch("}"));
  }

  deepClone(): PageRule {
    const all = this.selectors.all();
    const selectors = pinned(new Records<PageSelector>());
    selectors.reserve(all.length);
    for (const item of all) selectors.push(item.deepClone());
    const declarations = pinned(rulesDeclBlock(this.declarations));
    const pageMarginRules = this.rules.all();
    const rules = pinned(new Records<PageMarginRule>());
    rules.reserve(pageMarginRules.length);
    for (const pageMarginRule of pageMarginRules) rules.push(pageMarginRule.deepClone());
    return new PageRule(selectors, declarations, rules);
  }

  static parse(selectors: Pinned<Records<PageSelector>>, input: Pinned<Parser>, loc: Location, options: Pinned<ParserOptions>): PageRule {
    const declarations = pinned(DeclarationBlock.newIn());
    const rules = pinned(new Records<PageMarginRule>());
    const ruleParser = pinned(new PageRuleParser(declarations, rules, options));
    const parser = pinned(RuleBodyParser.new(input, ruleParser));
    for (
      let decl: true | ThrownParseErrorParserError | null = parser.nextPageRuleParser();
      decl !== null;
      decl = parser.nextPageRuleParser()
    ) {
      if (decl instanceof ThrownParseErrorParserError) {
        const e = decl.error;
        if (parser.parser.options.errorRecovery) {
          parser.parser.options.warn(e);
          continue;
        }
        throw new ThrownParseErrorParserError(e);
      }
    }
    return new PageRule(selectors, declarations, rules);
  }
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords40GetAsciiCaseInsensitive(key: Bytes): PagePseudoClass | null {
  switch (key.length) {
    case 4:
      if (isTextInAnyCase(key, "left")) return PagePseudoClass.Left;
      if (isTextInAnyCase(key, "last")) return PagePseudoClass.Last;
      break;
    case 5:
      if (isTextInAnyCase(key, "right")) return PagePseudoClass.Right;
      if (isTextInAnyCase(key, "first")) return PagePseudoClass.First;
      if (isTextInAnyCase(key, "blank")) return PagePseudoClass.Blank;
      break;
  }
  return null;
}

/**
 * ASCII-lowercases `key` into a stack buffer, then looks it up.
 * Keys must be declared in lowercase for this to match.
 */
function keywords41GetAsciiCaseInsensitive(key: Bytes): PageMarginBox | null {
  switch (key.length) {
    case 8:
      if (isTextInAnyCase(key, "top-left")) return PageMarginBox.TopLeft;
      if (isTextInAnyCase(key, "left-top")) return PageMarginBox.LeftTop;
      break;
    case 9:
      if (isTextInAnyCase(key, "top-right")) return PageMarginBox.TopRight;
      if (isTextInAnyCase(key, "right-top")) return PageMarginBox.RightTop;
      break;
    case 10:
      if (isTextInAnyCase(key, "top-center")) return PageMarginBox.TopCenter;
      break;
    case 11:
      if (isTextInAnyCase(key, "left-middle")) return PageMarginBox.LeftMiddle;
      if (isTextInAnyCase(key, "left-bottom")) return PageMarginBox.LeftBottom;
      if (isTextInAnyCase(key, "bottom-left")) return PageMarginBox.BottomLeft;
      break;
    case 12:
      if (isTextInAnyCase(key, "right-middle")) return PageMarginBox.RightMiddle;
      if (isTextInAnyCase(key, "right-bottom")) return PageMarginBox.RightBottom;
      if (isTextInAnyCase(key, "bottom-right")) return PageMarginBox.BottomRight;
      break;
    case 13:
      if (isTextInAnyCase(key, "bottom-center")) return PageMarginBox.BottomCenter;
      break;
    case 15:
      if (isTextInAnyCase(key, "top-left-corner")) return PageMarginBox.TopLeftCorner;
      break;
    case 16:
      if (isTextInAnyCase(key, "top-right-corner")) return PageMarginBox.TopRightCorner;
      break;
    case 18:
      if (isTextInAnyCase(key, "bottom-left-corner")) return PageMarginBox.BottomLeftCorner;
      break;
    case 19:
      if (isTextInAnyCase(key, "bottom-right-corner")) return PageMarginBox.BottomRightCorner;
      break;
  }
  return null;
}

function pagePseudoClassFromAsciiCaseInsensitive(ident: Bytes): PagePseudoClass | null {
  return keywords40GetAsciiCaseInsensitive(ident);
}

function pagePseudoClassParse(input: Pinned<Parser>): PagePseudoClass {
  return EnumPropertyParse<PagePseudoClass>(input, pagePseudoClassFromAsciiCaseInsensitive);
}

function pagePseudoClassToCss(self: PagePseudoClass, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return EnumPropertyToCss<PagePseudoClass>(self, dest, strFromPagePseudoClass);
}

function strFromPagePseudoClass(v: PagePseudoClass): string {
  "use inline";
  switch (v) {
    case PagePseudoClass.Left:
      return "left";
    case PagePseudoClass.Right:
      return "right";
    case PagePseudoClass.First:
      return "first";
    case PagePseudoClass.Last:
      return "last";
    default:
      return "blank";
  }
}

function pageMarginBoxFromAsciiCaseInsensitive(ident: Bytes): PageMarginBox | null {
  return keywords41GetAsciiCaseInsensitive(ident);
}

function pageMarginBoxParse(input: Pinned<Parser>): PageMarginBox {
  return EnumPropertyParse<PageMarginBox>(input, pageMarginBoxFromAsciiCaseInsensitive);
}

function pageMarginBoxToCss(self: PageMarginBox, dest: Pinned<Printer>): true | ThrownPrintErr {
  "use inline";
  return toCss2(self, dest, strFromPageMarginBox);
}

function strFromPageMarginBox(v: PageMarginBox): string {
  switch (v) {
    case PageMarginBox.TopLeftCorner:
      return "top-left-corner";
    case PageMarginBox.TopLeft:
      return "top-left";
    case PageMarginBox.TopCenter:
      return "top-center";
    case PageMarginBox.TopRight:
      return "top-right";
    case PageMarginBox.TopRightCorner:
      return "top-right-corner";
    case PageMarginBox.LeftTop:
      return "left-top";
    case PageMarginBox.LeftMiddle:
      return "left-middle";
    case PageMarginBox.LeftBottom:
      return "left-bottom";
    case PageMarginBox.RightTop:
      return "right-top";
    case PageMarginBox.RightMiddle:
      return "right-middle";
    case PageMarginBox.RightBottom:
      return "right-bottom";
    case PageMarginBox.BottomLeftCorner:
      return "bottom-left-corner";
    case PageMarginBox.BottomLeft:
      return "bottom-left";
    case PageMarginBox.BottomCenter:
      return "bottom-center";
    case PageMarginBox.BottomRight:
      return "bottom-right";
    default:
      return "bottom-right-corner";
  }
}

export class PageRuleParser implements Value {
  constructor(
    public declarations: Pinned<DeclarationBlock>,
    readonly rules: Pinned<Records<PageMarginRule>>,
    readonly options: Pinned<ParserOptions>,
  ) {}

  static parseValue(this_: Pinned<PageRuleParser>, name: Bytes, input: Pinned<Parser>): void {
    "use inline";
    parseDeclaration(name, input, this_.declarations.declarations, this_.declarations.importantDeclarations, this_.options);
  }

  static parseQualified(this_: Pinned<PageRuleParser>): boolean {
    return false;
  }

  static parseDeclarations(this_: Pinned<PageRuleParser>): boolean {
    return true;
  }

  static parsePrelude(this_: Pinned<PageRuleParser>, name: Bytes, input: Pinned<Parser>): PageMarginBox {
    const loc = input.currentSourceLocation();
    const result = caught(() => parseString(name, pageMarginBoxParse), ThrownParseErrorParserError, spareParseErrorParserError);
    if (!(result instanceof ThrownParseErrorParserError)) return result;
    throw thrownParseErrorParserError(
      loc.newCustomError<ParserError>({ kind: ParserErrorTag.at_rule_invalid, value: name }, parserErrorIntoParserError),
    );
  }

  static parseBlock(this_: Pinned<PageRuleParser>, prelude: PageMarginBox, start: ParserState, input: Pinned<Parser>): void {
    "use inline";
    const declarations = pinned(DeclarationBlock.parse(input, this_.options));
    this_.rules.push(new PageMarginRule(prelude, declarations.moved()));
  }
}
