"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { pinned } from "../../../rust/vec.ts";
import { ch, letters } from "dough";
import { eqlCaseInsensitiveAsciiCheckLength } from "../../bun-core/index.ts";
import { ThrownPrintErr } from "../../common/records.ts";
import { CssTokenKind, DELIMITERS_SEMICOLON, type Parser, type ParserState, RuleBodyParser } from "../css-parser.ts";
import { ParserErrorTag, ThrownParseErrorParserError, spareParseErrorParserError, thrownParseErrorParserError } from "../error.ts";
import type { Location } from "../index.ts";
import type { Printer } from "../printer.ts";
import { dashedIdentToCss } from "./index.ts";
import { Targets } from "../targets.ts";
import {
  type ParsedComponent,
  type SyntaxString,
  SyntaxStringKind,
  parsedComponentDeepClone,
  parsedComponentToCss,
  syntaxStringDeepClone,
  syntaxStringParse,
  syntaxStringParseValue,
  syntaxStringToCss,
} from "../values/syntax.ts";

export class PropertyRule implements Value {
  constructor(
    public name: Bytes,
    readonly syntax: SyntaxString,
    readonly inherits: boolean,
    readonly initialValue: ParsedComponent | null,
  ) {}

  toCss(this: Pinned<PropertyRule>, dest: Pinned<Printer>): true | ThrownPrintErr {
    // #[cfg(feature = "sourcemap")]
    // dest.add_mapping(self.loc);
    const result = dest.writeStrString("@property ");
    if (result instanceof ThrownPrintErr) return result;
    const dashedIdent = dashedIdentToCss(this.name, dest);
    if (dashedIdent instanceof ThrownPrintErr) return dashedIdent;
    const whitespace = dest.whitespace();
    if (whitespace instanceof ThrownPrintErr) return whitespace;
    const writeChar = dest.writeChar(ch("{"));
    if (writeChar instanceof ThrownPrintErr) return writeChar;
    dest.indent();
    const newline = dest.newline();
    if (newline instanceof ThrownPrintErr) return newline;
    const writeStrString = dest.writeStrString("syntax:");
    if (writeStrString instanceof ThrownPrintErr) return writeStrString;
    const destWhitespace = dest.whitespace();
    if (destWhitespace instanceof ThrownPrintErr) return destWhitespace;
    const css = syntaxStringToCss(this.syntax, dest);
    if (css instanceof ThrownPrintErr) return css;
    const destWriteChar = dest.writeChar(ch(";"));
    if (destWriteChar instanceof ThrownPrintErr) return destWriteChar;
    const destNewline = dest.newline();
    if (destNewline instanceof ThrownPrintErr) return destNewline;
    const destWriteStrString = dest.writeStrString("inherits:");
    if (destWriteStrString instanceof ThrownPrintErr) return destWriteStrString;
    const whitespace2 = dest.whitespace();
    if (whitespace2 instanceof ThrownPrintErr) return whitespace2;
    if (this.inherits) {
      const writeStrString = dest.writeStrString("true");
      if (writeStrString instanceof ThrownPrintErr) return writeStrString;
    } else {
      const writeStrString = dest.writeStrString("false");
      if (writeStrString instanceof ThrownPrintErr) return writeStrString;
    }
    const initialValue = this.initialValue;
    if (initialValue !== null) {
      const writeChar = dest.writeChar(ch(";"));
      if (writeChar instanceof ThrownPrintErr) return writeChar;
      const newline = dest.newline();
      if (newline instanceof ThrownPrintErr) return newline;
      const writeStrString = dest.writeStrString("initial-value:");
      if (writeStrString instanceof ThrownPrintErr) return writeStrString;
      const whitespace = dest.whitespace();
      if (whitespace instanceof ThrownPrintErr) return whitespace;
      // Printed without the targets: they lower `light-dark()` to `var()`, not valid here.
      const targets = pinned(dest.targets.moved());
      dest.targets.become(Targets.default());
      const result = parsedComponentToCss(initialValue, dest);
      dest.targets.become(targets.copy());
      if (result instanceof ThrownPrintErr) return result;
      if (!dest.minify) {
        const writeChar = dest.writeChar(ch(";"));
        if (writeChar instanceof ThrownPrintErr) return writeChar;
      }
    }
    dest.dedent();
    const newline2 = dest.newline();
    if (newline2 instanceof ThrownPrintErr) return newline2;
    return dest.writeChar(ch("}"));
  }

  deepClone(this: Pinned<PropertyRule>): PropertyRule {
    "use inline";
    // `SyntaxString` and `ParsedComponent` provide inherent
    // `deepClone(&self, &Arena)` impls.
    const parsedComponent = this.initialValue;
    return new PropertyRule(
      this.name,
      syntaxStringDeepClone(this.syntax),
      this.inherits,
      /* initialValue */ parsedComponent !== null ? parsedComponentDeepClone(parsedComponent) : null,
    );
  }

  static parse(name: Bytes, input: Pinned<Parser>, loc: Location): PropertyRule {
    const p = pinned(new PropertyRuleDeclarationParser(null, null, null));
    // `RuleBodyParser` borrows `input`+`p`; re-borrow `input` after
    // dropping `declParser`.
    const declParser = pinned(RuleBodyParser.new(input, p));
    for (
      let decl: true | ThrownParseErrorParserError | null = declParser.next_2(PropertyRuleDeclarationParser);
      decl !== null;
      decl = declParser.next_2(PropertyRuleDeclarationParser)
    ) {
      const result = decl;
      if (result instanceof ThrownParseErrorParserError) throw result;
    }
    // `syntax` and `inherits` are always required.
    // TODO(zack): source clones these two, but I omitted here becaues it seems 100% unnecessary
    const s = p.syntax;
    p.syntax = null;
    if (s === null) throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.at_rule_body_invalid }));
    const syntax2 = s;
    const i = p.inherits;
    if (i === null) throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.at_rule_body_invalid }));
    // `initial-value` is required unless the syntax is a universal definition.
    const start = p.initialValue;
    let initialValue: ParsedComponent | null;
    if (start !== null) {
      input.reset(start);
      const value = input.parseUntilBefore<ParsedComponent>(DELIMITERS_SEMICOLON, i2 => syntaxStringParseValue(syntax2, i2));
      while (!(caught(() => input.next(), ThrownParseErrorParserError) instanceof ThrownParseErrorParserError)) {}
      initialValue = value;
    } else {
      if (start === null && syntax2.kind === SyntaxStringKind.Universal) initialValue = null;
      else throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.at_rule_body_invalid }));
    }
    return new PropertyRule(name, syntax2, i, initialValue);
  }
}

class PropertyRuleDeclarationParser implements Value {
  constructor(
    public syntax: SyntaxString | null,
    public inherits: boolean | null,
    /** Where the value starts. It is read once the whole body has given the `syntax`. */
    public initialValue: ParserState | null,
  ) {}

  static parseValue(this_: Pinned<PropertyRuleDeclarationParser>, name: Bytes, input: Pinned<Parser>): void {
    if (eqlCaseInsensitiveAsciiCheckLength(name, letters("syntax"))) {
      this_.syntax = syntaxStringParse(input);
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("inherits"))) {
      const location = input.currentSourceLocation();
      const ident = input.expectIdent();
      let inherits: boolean;
      if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("true"))) inherits = true;
      else if (eqlCaseInsensitiveAsciiCheckLength(ident, letters("false"))) inherits = false;
      else throw thrownParseErrorParserError(location.newUnexpectedTokenError({ kind: CssTokenKind.Ident, value: ident }));
      this_.inherits = inherits;
    } else if (eqlCaseInsensitiveAsciiCheckLength(name, letters("initial-value"))) {
      this_.initialValue = input.state();
      while (
        !(caught(() => input.next(), ThrownParseErrorParserError, spareParseErrorParserError) instanceof ThrownParseErrorParserError)
      ) {}
    } else {
      throw thrownParseErrorParserError(input.newCustomError({ kind: ParserErrorTag.invalid_declaration }));
    }
  }

  static parseQualified(this_: Pinned<PropertyRuleDeclarationParser>): boolean {
    return false;
  }

  static parseDeclarations(this_: Pinned<PropertyRuleDeclarationParser>): boolean {
    return true;
  }
}
