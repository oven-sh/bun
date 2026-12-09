import { ch } from "dough";
import { Vec8 } from "../rust/bytes.ts";
import {
  CHOMP_DEFAULT,
  Chomp,
  INDENT_INDICATOR_DEFAULT,
  IndentIndicator,
  SourceTokenKind,
  indentIndicatorFromRaw,
  indentIndicatorGet,
} from "./positions.ts";
import type { Indent, Line, Pos } from "./positions.ts";
import { ParseError, YamlStringKind } from "./strings.ts";
import { NodeScalarKind, ScalarInit, ScalarStyleKind, Token, TokenScalar } from "./nodes.ts";
import { Parser, inc, newline, peek, remainStartsWith } from "./documents.ts";
import { next } from "./plain.ts";
import { noteWritten } from "./scan.ts";
import { isAnyOrEofAt, isAtLineStart, isBCharOrEof, isEof, skipSWhite } from "./skip.ts";
import { ThrownParseError, attemptParseError } from "./strings.ts";

function scanBlockHeader(p: Parser): [IndentIndicator, Chomp] {
  let indentIndicator: IndentIndicator | null = null;
  let chomp: Chomp | null = null;
  // labeled-switch loop
  let c: u32 = next(p);
  for (;;) {
    if (c === 0) {
      if (!isEof(p)) throw new ThrownParseError(ParseError.UnexpectedCharacter);
      return [indentIndicator !== null ? indentIndicator : INDENT_INDICATOR_DEFAULT, chomp !== null ? chomp : CHOMP_DEFAULT];
    }
    if (c >= ch("1") && c <= ch("9")) {
      if (indentIndicator !== null) throw new ThrownParseError(ParseError.UnexpectedCharacter);
      indentIndicator = indentIndicatorFromRaw(c - 0x30);
      inc(p, 1);
      c = next(p);
      continue;
    }
    if (c === ch("-")) {
      if (chomp !== null) throw new ThrownParseError(ParseError.UnexpectedCharacter);
      chomp = Chomp.Strip;
      inc(p, 1);
      c = next(p);
      continue;
    }
    if (c === ch("+")) {
      if (chomp !== null) throw new ThrownParseError(ParseError.UnexpectedCharacter);
      chomp = Chomp.Keep;
      inc(p, 1);
      c = next(p);
      continue;
    }
    if (c === ch(" ") || c === ch("\t")) {
      inc(p, 1);
      skipSWhite(p);
      if (next(p) === 0x23) {
        const start = p.pos;
        inc(p, 1);
        while (!isBCharOrEof(p)) {
          if (next(p) === 0) throw new ThrownParseError(ParseError.UnexpectedCharacter);
          inc(p, 1);
        }
        noteWritten(p, SourceTokenKind.Comment, start);
      }
      c = next(p);
      continue;
    }
    if (c === ch("\r")) {
      if (peek(p, 1) === 0x0a) inc(p, 1);
      c = 0x0a;
      continue;
    }
    if (c === ch("\n")) {
      // the first newline is always excluded from a literal
      newline(p);
      inc(p, 1);
      if (next(p) === 0x09) {
        // tab for indentation
        throw new ThrownParseError(ParseError.TabIndentation);
      }
      return [indentIndicator !== null ? indentIndicator : INDENT_INDICATOR_DEFAULT, chomp !== null ? chomp : CHOMP_DEFAULT];
    }
    throw new ThrownParseError(ParseError.UnexpectedCharacter);
  }
}

function scanAutoIndentedLiteralScalar(
  p: Parser,
  indentIndicator: IndentIndicator,
  chomp: Chomp,
  folded: boolean,
  start: Pos,
  line: Line,
): Token {
  const explicitIndent = indentIndicator === IndentIndicator.Auto ? null : (p.blockIndent ?? 0) + indentIndicatorGet(indentIndicator);
  const ctx = new LiteralScalarCtx(
    chomp,
    0,
    new Vec8(),
    start,
    explicitIndent !== null ? explicitIndent : 0,
    0,
    line,
    folded,
    explicitIndent !== null,
    false,
    false,
  );
  // Phase 1: find content_indent and first non-ws char
  // labeled-switch loop
  let consumedIndentThisLine: boolean = false;
  let it: [Indent, u32];
  phase1: for (;;) {
    const c = next(p);
    switch (c) {
      case 0:
        if (!isEof(p)) throw new ThrownParseError(ParseError.UnexpectedCharacter);
        // Official yaml-test-suite JEF9/02: trailing indentation
        // at EOF without a final break counts as one trailing
        // empty line for chomping (matches eemeli/yaml + js-yaml).
        if (consumedIndentThisLine) ctx.leadingNewlines++;
        if (explicitIndent === null) ctx.contentIndent = p.lineIndent;
        return ctx.done();
      case ch("\r"):
        if (peek(p, 1) === 0x0a) inc(p, 1);
        // fallthrough to '\n' handling
        newline(p);
        inc(p, 1);
        if (next(p) === 0x09) throw new ThrownParseError(ParseError.TabIndentation);
        ctx.leadingNewlines++;
        consumedIndentThisLine = false;
        continue;
      case ch("\n"):
        newline(p);
        inc(p, 1);
        if (next(p) === 0x09) throw new ThrownParseError(ParseError.TabIndentation);
        ctx.leadingNewlines++;
        consumedIndentThisLine = false;
        continue;
      case ch(" "): {
        let indent: Indent = 1;
        inc(p, 1);
        if (explicitIndent !== null) {
          while (indent < explicitIndent && next(p) === 0x20) {
            indent++;
            inc(p, 1);
          }
          p.lineIndent = indent;
          if (indent >= explicitIndent) consumedIndentThisLine = true;
          const wide = next(p);
          if (wide === 0 || wide === ch("\n") || wide === ch("\r")) continue;
          it = [explicitIndent, next(p)];
          break phase1;
        }
        consumedIndentThisLine = true;
        while (next(p) === 0x20) {
          indent++;
          inc(p, 1);
        }
        if (ctx.maxLeadingIndent < indent) ctx.maxLeadingIndent = indent;
        p.lineIndent = indent;
        continue;
      }
      default:
        if (explicitIndent !== null) {
          it = [explicitIndent, c];
          break phase1;
        }
        it = [p.lineIndent, c];
        break phase1;
    }
  }
  const [contentIndent, first] = it;
  ctx.contentIndent = contentIndent;
  if (first === ch(" ") || first === ch("\t")) {
    ctx.curMoreIndented = true;
  } else {
    ctx.curMoreIndented = false;
  }
  if (first === 0x09) p.tabAfterIndent = true;
  // A line is part of the body iff its indentation is >= content_indent
  // and strictly > the parent block's indent. Collapse both into one
  // bound so the per-character body loop does a single comparison.
  const b = p.blockIndent;
  const minIndent = b !== null ? Math.max(contentIndent, b + 1) : contentIndent;
  // Phase 2: scan body
  // labeled-switch loop with nested `newlines:` switch
  let c: u32 = first;
  for (;;) {
    switch (c) {
      case 0:
        if (!isEof(p)) throw new ThrownParseError(ParseError.UnexpectedCharacter);
        return ctx.done();
      case ch("\r"):
        if (peek(p, 1) === 0x0a) inc(p, 1);
        c = 0x0a;
        continue;
      case ch("\n"):
        ctx.leadingNewlines++;
        newline(p);
        inc(p, 1);
        // nested newlines: switch
        loop2: for (;;) {
          const nc = next(p);
          switch (nc) {
            case ch("\r"):
              if (peek(p, 1) === 0x0a) inc(p, 1);
              // fall into '\n'
              ctx.leadingNewlines++;
              newline(p);
              inc(p, 1);
              if (next(p) === 0x09) throw new ThrownParseError(ParseError.TabIndentation);
              continue;
            case ch("\n"):
              ctx.leadingNewlines++;
              newline(p);
              inc(p, 1);
              if (next(p) === 0x09) throw new ThrownParseError(ParseError.TabIndentation);
              continue;
            case ch(" "): {
              let indent: Indent = 0;
              while (indent < ctx.contentIndent && next(p) === 0x20) {
                indent++;
                inc(p, 1);
              }
              p.lineIndent = indent;
              const nc2 = next(p);
              if (nc2 === ch(" ") || nc2 === ch("\t")) {
                ctx.curMoreIndented = true;
              } else {
                ctx.curMoreIndented = false;
              }
              if (nc2 === 0x09) p.tabAfterIndent = true;
              c = nc2;
              break loop2;
            }
            default:
              ctx.curMoreIndented = nc === 0x09;
              if (nc === 0x09) p.tabAfterIndent = true;
              c = nc;
              break loop2;
          }
        }
        continue;
      case ch("-"):
        if (isAtLineStart(p) && p.lineIndent === 0 && remainStartsWith(p, "---") && isAnyOrEofAt(p, " \t\n\r", 3)) return ctx.done();
        if (p.lineIndent < minIndent) return ctx.done();
        ctx.append(ch("-"));
        inc(p, 1);
        c = next(p);
        continue;
      case ch("."):
        if (isAtLineStart(p) && p.lineIndent === 0 && remainStartsWith(p, "...") && isAnyOrEofAt(p, " \t\n\r", 3)) return ctx.done();
        if (p.lineIndent < minIndent) return ctx.done();
        ctx.append(ch("."));
        inc(p, 1);
        c = next(p);
        continue;
      default: {
        const c2: u32 = c;
        if (p.lineIndent < minIndent) return ctx.done();
        const unit = next(p);
        ctx.append(unit);
        inc(p, 1);
        c = next(p);
        continue;
      }
    }
  }
}

class LiteralScalarCtx implements Value {
  constructor(
    readonly chomp: Chomp,
    public leadingNewlines: usize,
    readonly text: Vec8,
    readonly start: Pos,
    public contentIndent: Indent,
    public maxLeadingIndent: Indent,
    readonly line: Line,
    readonly folded: boolean,
    readonly explicitIndent: boolean,
    /**
     * Folded: was the previous content line more-indented (started with
     * space/tab beyond content_indent)? Breaks adjacent to such lines
     * are not folded.
     */
    public prevMoreIndented: boolean,
    /** Folded: is the line currently being appended more-indented? */
    public curMoreIndented: boolean,
  ) {}

  done(this: Own<LiteralScalarCtx>): Token {
    // [165] b-chomped-last(CLIP|KEEP) ::= b-as-line-feed | <end-of-input>
    // When the last content line ends at EOF without a break, treat
    // the EOF as an implicit final break so Clip and Keep agree.
    // This matches the official test suite (L24T/01) and the 1.2.2
    // reference parsers eemeli/yaml + js-yaml.
    if (this.text.length !== 0 && this.leadingNewlines === 0) this.leadingNewlines = 1;
    if (this.chomp === Chomp.Keep) {
      const end = this.leadingNewlines;
      for (let i = 0; i < end; i++) this.text.push(ch("\n"));
    } else if (this.chomp === Chomp.Clip) {
      if (this.text.length !== 0) this.text.push(ch("\n"));
    }
    return Token.scalar(
      new ScalarInit(
        this.start,
        this.contentIndent,
        this.line,
        new TokenScalar(
          { kind: NodeScalarKind.String, value: { kind: YamlStringKind.List, value: this.text } },
          { kind: ScalarStyleKind.Block },
        ),
      ),
    );
  }

  append(c: u8): void {
    if (this.text.length === 0) {
      if (!this.explicitIndent && this.contentIndent < this.maxLeadingIndent) throw new ThrownParseError(ParseError.UnexpectedCharacter);
      this.text.reserve(this.leadingNewlines + 1);
      const end = this.leadingNewlines;
      for (let i = 0; i < end; i++) this.text.push(ch("\n"));
      this.text.push(c);
      this.leadingNewlines = 0;
      this.prevMoreIndented = this.curMoreIndented;
      return;
    }
    if (this.leadingNewlines === 0) {
      this.text.push(c);
      return;
    }
    // First content of a new line after one or more line breaks:
    // flush them, then remember whether *this* line is more-indented
    // for the next fold decision.
    if (this.folded && !this.prevMoreIndented && !this.curMoreIndented) {
      if (this.leadingNewlines === 1) {
        this.text.push(ch(" "));
      } else {
        this.text.reserve(this.leadingNewlines);
        const end = this.leadingNewlines - 1;
        for (let i = 0; i < end; i++) this.text.push(ch("\n"));
      }
    } else {
      this.text.reserve(this.leadingNewlines + 1);
      const end = this.leadingNewlines;
      for (let i = 0; i < end; i++) this.text.push(ch("\n"));
    }
    this.text.push(c);
    this.leadingNewlines = 0;
    this.prevMoreIndented = this.curMoreIndented;
  }
}

export function scanLiteralScalar(p: Parser): Token {
  const { pos: start, line } = p;
  const [indentIndicator, chomp] = scanBlockHeader(p);
  const result = attemptParseError(() => scanAutoIndentedLiteralScalar(p, indentIndicator, chomp, false, start, line));
  p.whitespaceBuf.length = 0;
  if (result instanceof ThrownParseError) throw new ThrownParseError(result.error);
  return result;
}

export function scanFoldedScalar(p: Parser): Token {
  const { pos: start, line } = p;
  const [indentIndicator, chomp] = scanBlockHeader(p);
  return scanAutoIndentedLiteralScalar(p, indentIndicator, chomp, true, start, line);
}
