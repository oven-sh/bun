"use on demand";
"use among threads";
import { Buf, charIn, repeated, stripSuffix, utf8Of } from "../../../../rust/buf.ts";
import {
  type Bytes,
  endsWithText,
  isAsciiAlphanumeric,
  isAsciiDigit,
  isAsciiHexDigit,
  isAsciiLetter,
  isAsciiUpper,
  upper,
} from "../../../../rust/bytes.ts";
import { caught, holdsFor, isSomeAnd } from "../../../../rust/core.ts";
import { Formatter, isAsciiCode } from "../../../../rust/formatting.ts";
import { fromU32, parseU32 } from "../../../../rust/integers.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { lenUtf8Char } from "../../../../rust/rare.ts";
import { isAlphabeticChar, isAlphanumericChar, isCharBoundary, isWhitespaceChar } from "../../../../rust/texts.ts";
import { Vec, pinned, vecOf } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { bitOf, ch, latin1, letters } from "dough";
import { containsChar, split } from "../../../bun-core/string/immutable.ts";

class Position implements Value {
  constructor(
    readonly offset: usize,
    readonly line: usize,
    /** In characters, 1-based. */
    readonly column: usize,
  ) {}

  withLine(value: usize): Position {
    "use inline";
    return new Position(this.offset, value, this.column);
  }

  withColumn(value: usize): Position {
    "use inline";
    return new Position(this.offset, this.line, value);
  }

  withOffset(value: usize): Position {
    "use inline";
    return new Position(value, this.line, this.column);
  }

  equals(position: Position): boolean {
    return this.offset === position.offset && this.line === position.line && this.column === position.column;
  }
}

class Span implements Value {
  constructor(
    readonly start: Position,
    readonly end: Position,
  ) {}
}

class RustRegexError implements Value {
  constructor(
    public kind: string,
    public span: Span,
    /** The span of the first of two conflicting items. */
    public original: Span | null,
  ) {}

  become(this: Pinned<RustRegexError>, other: RustRegexError): void {
    this.kind = other.kind;
    this.span = other.span;
    this.original = other.original;
  }
}

const enum PrimitiveKind {
  Literal,
  /** `\d`, `\pL` */
  Class,
  /** `\b` */
  Assertion,
}
type Primitive =
  | { readonly kind: PrimitiveKind.Literal; readonly value: u32 }
  | { readonly kind: PrimitiveKind.Class }
  | { readonly kind: PrimitiveKind.Assertion };

/** The item a repetition operator would repeat. */
const enum Last {
  Nothing,
  Flags,
  Expression,
}

/** A flag group's settings for `x` and `u`. */
class Flags implements Value {
  constructor(
    readonly ignoreWhitespace: boolean | null,
    readonly unicode: boolean | null,
  ) {}

  static default(): Flags {
    return new Flags(null, null);
  }
}

/** The current state of those flags. */
class Modes implements Value {
  constructor(
    readonly ignoreWhitespace: boolean,
    readonly unicode: boolean,
  ) {}
}

const enum GroupStateKind {
  /** With the modes to restore after it. */
  Group,
  Alternation,
}
type GroupState =
  { readonly kind: GroupStateKind.Group; readonly span: Span; readonly modes: Modes } | { readonly kind: GroupStateKind.Alternation };

const enum GroupKind {
  /** `(?x)` */
  SetFlags,
  Open,
}
type Group =
  | { readonly kind: GroupKind.SetFlags; readonly value: Flags }
  | { readonly kind: GroupKind.Open; readonly first: Span; readonly second: Flags };

const DECIMAL_EMPTY: string = "decimal literal empty";
const COUNT_EMPTY: string = "repetition quantifier expects a valid decimal";
const COUNT_UNCLOSED: string = "unclosed counted repetition";
const REPETITION_MISSING: string = "repetition operator missing expression";
const ESCAPE_EOF: string = "incomplete escape sequence, reached end of pattern prematurely";
const BACKREFERENCE: string = "backreferences are not supported";
const CLASS_UNCLOSED: string = "unclosed character class";
const GROUP_UNCLOSED: string = "unclosed group";
const GROUP_UNOPENED: string = "unopened group";
const NAME_EOF: string = "unclosed capture group name";
const HEX_INVALID: string = "hexadecimal literal is not a Unicode scalar value";
const HEX_DIGIT: string = "invalid hexadecimal digit";
const INVALID_UTF8: string = "pattern can match invalid UTF-8";
const NO_UNICODE: string = "Unicode not allowed here";

class Parser implements Value {
  constructor(
    readonly pattern: string,
    public pos: Position,
    public modes: Modes,
    readonly stackGroup: Inline<Pinned<Vec<GroupState>>>,
    /** An open class and whether it's negated, or `null` for an operator inside one. */
    readonly stackClass: Inline<Pinned<Vec<[Span, boolean] | null>>>,
    readonly captureNames: Inline<Pinned<Vec<[string, Span]>>>,
    /** The first error that's only reported after the whole pattern has parsed. */
    public deferredError: Pinned<RustRegexError> | null,
  ) {}

  rest(this: Pinned<Parser>): string {
    "use inline";
    const text = this.pattern;
    const from = this.pos.offset;
    const to = text.length;
    return from <= to && isCharBoundary(text, from) && isCharBoundary(text, to) ? text.slice(from, to) : "";
  }

  char(this: Pinned<Parser>): u32 {
    const text = this.rest();
    let found: u32 | null = null;
    for (let next: usize = 0; next < text.length;) {
      const textCharIn = charIn(text, next);
      next = next + textCharIn[1];
      found = textCharIn[0];
      break;
    }
    return found ?? 0;
  }

  isEof(this: Pinned<Parser>): boolean {
    return this.pos.offset >= this.pattern.length;
  }

  bump(this: Pinned<Parser>): boolean {
    if (this.isEof()) return false;
    const c = this.char();
    if (c === 10) {
      this.pos = this.pos.withLine(this.pos.line + 1);
      this.pos = this.pos.withColumn(1);
    } else {
      this.pos = this.pos.withColumn(this.pos.column + 1);
    }
    this.pos = this.pos.withOffset(this.pos.offset + lenUtf8Char(c));
    return !this.isEof();
  }

  bumpIf(this: Pinned<Parser>, prefix: string): boolean {
    const hasPrefix = this.rest().startsWith(prefix);
    if (hasPrefix) {
      for (let next: usize = 0; next < prefix.length;) {
        next = next + charIn(prefix, next)[1];
        this.bump();
      }
    }
    return hasPrefix;
  }

  isLookaroundPrefix(this: Pinned<Parser>): boolean {
    "use inline";
    return this.bumpIf("?=") || this.bumpIf("?!") || this.bumpIf("?<=") || this.bumpIf("?<!");
  }

  bumpAndBumpSpace(this: Pinned<Parser>): boolean {
    "use inline";
    if (!this.bump()) return false;
    this.bumpSpace();
    return !this.isEof();
  }

  bumpSpace(this: Pinned<Parser>): void {
    if (!this.modes.ignoreWhitespace) return;
    while (!this.isEof()) {
      if (isWhitespaceChar(this.char())) {
        this.bump();
      } else if (this.char() === ch("#")) {
        this.bump();
        while (!this.isEof()) {
          const c = this.char();
          this.bump();
          if (c === 10) break;
        }
      } else {
        break;
      }
    }
  }

  peek(this: Pinned<Parser>): u32 | null {
    const text = this.rest();
    let found: u32 | null = null;
    let count = 0;
    for (let next: usize = 0; next < text.length;) {
      const char = charIn(text, next);
      next = next + char[1];
      if (!(count++ >= 1)) continue;
      found = char[0];
      break;
    }
    return found;
  }

  peekSpace(this: Pinned<Parser>): u32 | null {
    if (!this.modes.ignoreWhitespace) return this.peek();
    let isInComment: boolean = false;
    // Any non-space character inside a comment ends the search, as in upstream.
    const text = this.rest();
    let found: u32 | null = null;
    let count = 0;
    for (let next: usize = 0; next < text.length;) {
      const char = charIn(text, next);
      next = next + char[1];
      if (!(count++ >= 1)) continue;
      const c = char[0];
      if (isWhitespaceChar(c)) {
      } else if (!isInComment && c === ch("#")) {
        isInComment = true;
      } else if (isInComment && c === 10) {
        isInComment = false;
      } else {
        found = c;
        break;
      }
    }
    return found;
  }

  span(this: Pinned<Parser>): Span {
    return new Span(this.pos, this.pos);
  }

  spanFrom(this: Pinned<Parser>, start: Position): Span {
    return new Span(start, this.pos);
  }

  spanChar(this: Pinned<Parser>): Span {
    const c = this.char();
    const end =
      c === 10
        ? new Position(this.pos.offset + 1, this.pos.line + 1, 1)
        : new Position(this.pos.offset + lenUtf8Char(c), this.pos.line, this.pos.column + 1);
    return new Span(this.pos, end);
  }

  deferError(this: Pinned<Parser>, span: Span, kind: string): void {
    "use inline";
    if (this.deferredError === null) {
      const next = new RustRegexError(kind, span, null);
      this.deferredError = next;
    }
  }

  /** With `(?-u)` a pattern matches bytes, and it must not match invalid UTF-8. */
  deferErrorUnlessUnicode(this: Pinned<Parser>, span: Span, kind: string): void {
    if (!this.modes.unicode) this.deferError(span, kind);
  }

  setFlags(this: Pinned<Parser>, flags: Flags): void {
    "use inline";
    this.modes = new Modes(flags.ignoreWhitespace ?? this.modes.ignoreWhitespace, flags.unicode ?? this.modes.unicode);
  }

  pushGroup(this: Pinned<Parser>): Last {
    const group = this.parseGroup();
    if (group.kind === GroupKind.SetFlags) {
      const flags = group.value;
      this.setFlags(flags);
      return Last.Flags;
    }
    const { first: span, second: flags } = group;
    this.stackGroup.push({ kind: GroupStateKind.Group, span, modes: this.modes });
    this.setFlags(flags);
    return Last.Nothing;
  }

  popGroup(this: Pinned<Parser>): Last {
    let top: GroupState | null = this.stackGroup.length > 0 ? this.stackGroup.pop() : null;
    if (top !== null && top.kind === GroupStateKind.Alternation) top = this.stackGroup.length > 0 ? this.stackGroup.pop() : null;
    if (!(top !== null && top.kind === GroupStateKind.Group)) return error<Last>(this.spanChar(), GROUP_UNOPENED);
    this.modes = top.modes;
    this.bump();
    return Last.Expression;
  }

  popGroupEnd(this: Pinned<Parser>): void {
    let top: GroupState | null = this.stackGroup.length > 0 ? this.stackGroup.pop() : null;
    if (top !== null && top.kind === GroupStateKind.Alternation) top = this.stackGroup.length > 0 ? this.stackGroup.pop() : null;
    if (top !== null && top.kind === GroupStateKind.Group) error_Unit(top.span, GROUP_UNCLOSED);
  }

  unclosedClassError(this: Pinned<Parser>): void {
    const all = this.stackClass.all();
    let open: [Span, boolean] | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const item = all[i];
      if (item !== null) {
        open = item;
        break;
      }
    }
    error_Unit(open !== null ? open[0] : this.span(), CLASS_UNCLOSED);
  }

  popClassOp(this: Pinned<Parser>): void {
    const span = this.stackClass.length > 0 ? this.stackClass.room[this.stackClass.length - 1] : undefined;
    if (span !== undefined && span === null) this.stackClass.length > 0 ? this.stackClass.pop() : undefined;
  }

  parse(this: Pinned<Parser>): void {
    let last = Last.Nothing;
    for (;;) {
      this.bumpSpace();
      if (this.isEof()) break;
      const char = this.char();
      let last2: Last;
      switch (char) {
        case ch("("):
          last2 = this.pushGroup();
          break;
        case ch(")"):
          last2 = this.popGroup();
          break;
        case ch("|"): {
          const groupState = this.stackGroup.length > 0 ? this.stackGroup.room[this.stackGroup.length - 1] : null;
          if (!(groupState !== null && groupState.kind === GroupStateKind.Alternation)) {
            this.stackGroup.push({ kind: GroupStateKind.Alternation });
          }
          this.bump();
          last2 = Last.Nothing;
          break;
        }
        case ch("["):
          this.parseSetClass();
          last2 = Last.Expression;
          break;
        case ch("?"):
        case ch("*"):
        case ch("+"):
          last2 = this.parseUncountedRepetition(last);
          break;
        case ch("{"):
          last2 = this.parseCountedRepetition(last);
          break;
        default:
          this.parsePrimitive();
          last2 = Last.Expression;
      }
      last = last2;
    }
    this.popGroupEnd();
  }

  parseUncountedRepetition(this: Pinned<Parser>, last: Last): Last {
    if (last !== Last.Expression) return error<Last>(this.span(), REPETITION_MISSING);
    if (this.bump() && this.char() === ch("?")) this.bump();
    return Last.Expression;
  }

  parseCountedRepetition(this: Pinned<Parser>, last: Last): Last {
    const start = this.pos;
    if (last !== Last.Expression) return error<Last>(this.span(), REPETITION_MISSING);
    if (!this.bumpAndBumpSpace()) return error<Last>(this.spanFrom(start), COUNT_UNCLOSED);
    const countStart = caught(() => this.parseCount(), ThrownRustRegexError);
    if (this.isEof()) return error<Last>(this.spanFrom(start), COUNT_UNCLOSED);
    let isValid: boolean = true;
    if (this.char() === ch(",")) {
      if (!this.bumpAndBumpSpace()) return error<Last>(this.spanFrom(start), COUNT_UNCLOSED);
      if (countStart instanceof ThrownRustRegexError) throw countStart;
      if (this.char() !== ch("}")) isValid = countStart <= this.parseCount();
    } else if (countStart instanceof ThrownRustRegexError) {
      throw countStart;
    }
    if (this.isEof() || this.char() !== ch("}")) return error<Last>(this.spanFrom(start), COUNT_UNCLOSED);
    if (this.bumpAndBumpSpace() && this.char() === ch("?")) this.bump();
    if (!isValid) return error<Last>(this.spanFrom(start), "invalid repetition count range, the start must be <= the end");
    return Last.Expression;
  }

  parseGroup(this: Pinned<Parser>): Group {
    const openSpan = this.spanChar();
    this.bump();
    this.bumpSpace();
    if (this.isLookaroundPrefix())
      return error<Group>(this.spanFrom(openSpan.start), "look-around, including look-ahead and look-behind, is not supported");
    const innerSpan = this.span();
    if (this.bumpIf("?P<") || this.bumpIf("?<")) {
      this.parseCaptureName();
      return { kind: GroupKind.Open, first: openSpan, second: Flags.default() };
    }
    if (!this.bumpIf("?")) return { kind: GroupKind.Open, first: openSpan, second: Flags.default() };
    if (this.isEof()) return error<Group>(openSpan, GROUP_UNCLOSED);
    const [isEmpty, flags]: [boolean, Flags] = this.parseFlags();
    const charEnd = this.char();
    this.bump();
    if (charEnd === ch(")") && isEmpty) return error<Group>(innerSpan, REPETITION_MISSING);
    if (charEnd === ch(")")) return { kind: GroupKind.SetFlags, value: flags };
    return { kind: GroupKind.Open, first: openSpan, second: flags };
  }

  parseCaptureName(this: Pinned<Parser>): void {
    if (this.isEof()) {
      error_Unit(this.span(), NAME_EOF);
      return;
    }
    const start = this.pos;
    while (this.char() !== ch(">")) {
      if (!isCaptureChar(this.char(), this.pos.equals(start))) {
        error_Unit(this.spanChar(), "invalid capture group character");
        return;
      }
      if (!this.bump()) break;
    }
    const span = this.spanFrom(start);
    if (this.isEof()) {
      error_Unit(this.span(), NAME_EOF);
      return;
    }
    this.bump();
    const text = this.pattern;
    const from = start.offset;
    const to = span.end.offset;
    const name = from <= to && isCharBoundary(text, from) && isCharBoundary(text, to) ? text.slice(from, to) : "";
    if (name === "") {
      error_Unit(new Span(start, start), "empty capture group name");
      return;
    }
    const known = this.captureNames.all().find(item => item[0] === name) ?? null;
    if (known !== null) throw new ThrownRustRegexError(new RustRegexError("duplicate capture group name", span, known[1]));
    this.captureNames.push([name, span]);
  }

  /** Returns whether there are no flags, and what the flags set. */
  parseFlags(this: Pinned<Parser>): [boolean, Flags] {
    const items = pinned(new Vec<[u32, Span]>());
    let lastWasNegation: Span | null = null;
    while (this.char() !== ch(":") && this.char() !== ch(")")) {
      const c = this.char();
      const span = this.spanChar();
      lastWasNegation = c === ch("-") ? span : null;
      switch (c) {
        case 45:
        case 105:
        case 109:
        case 115:
        case 85:
        case 117:
        case 82:
        case 120:
          break;
        default:
          return error<[boolean, Flags]>(span, "unrecognized flag");
      }
      const known = items.all().find(item => item[0] === c) ?? null;
      if (known !== null)
        throw new ThrownRustRegexError(
          new RustRegexError(c === ch("-") ? "flag negation operator repeated" : "duplicate flag", span, known[1]),
        );
      items.push([c, span]);
      if (!this.bump()) return error<[boolean, Flags]>(this.span(), "expected flag but got end of regex");
    }
    if (lastWasNegation !== null) return error<[boolean, Flags]>(lastWasNegation, "dangling flag negation operator");
    const all = items.all();
    const negation = positionFrom(0, all.length, i => all[i][0] === ch("-"));
    const f = (flag: u32): boolean | null => {
      const spans = items.all();
      const at = positionFrom(0, spans.length, i => spans[i][0] === flag);
      if (at === null) return null;
      return negation === null || at < negation;
    };
    const ignoreWhitespace = f(ch("x"));
    const f2 = (flag: u32): boolean | null => {
      const spans = items.all();
      const at = positionFrom(0, spans.length, i => spans[i][0] === flag);
      if (at === null) return null;
      return negation === null || at < negation;
    };
    const flags = new Flags(ignoreWhitespace, f2(ch("u")));
    return [items.length === 0, flags];
  }

  parsePrimitive(this: Pinned<Parser>): void {
    "use inline";
    const char = this.char();
    if (char === ch("\\")) {
      this.parseEscape(false);
      return;
    }
    if (char === ch(".")) this.deferErrorUnlessUnicode(this.spanChar(), INVALID_UTF8);
    this.bump();
  }

  parseEscape(this: Pinned<Parser>, isInClass: boolean): [Primitive, Span] {
    const start = this.pos;
    if (!this.bump()) return error<[Primitive, Span]>(this.spanFrom(start), ESCAPE_EOF);
    const c = this.char();
    switch (c) {
      case ch("0"):
      case ch("1"):
      case ch("2"):
      case ch("3"):
      case ch("4"):
      case ch("5"):
      case ch("6"):
      case ch("7"):
      case ch("8"):
      case ch("9"): {
        const end = this.spanChar().end;
        return error<[Primitive, Span]>(new Span(start, end), BACKREFERENCE);
      }
      case ch("x"):
      case ch("u"):
      case ch("U"): {
        const [c, end, isByte]: [u32, Position, boolean] = this.parseHex();
        const span = new Span(start, end);
        const asciiCode = isAsciiCode(c);
        if (!asciiCode && isByte) this.deferErrorUnlessUnicode(span, INVALID_UTF8);
        else if (!asciiCode && isInClass) this.deferErrorUnlessUnicode(span, NO_UNICODE);
        return [{ kind: PrimitiveKind.Literal, value: c }, span];
      }
      case ch("p"):
      case ch("P"): {
        const isKnown = this.parseUnicodeClass();
        this.deferErrorUnlessUnicode(this.spanFrom(start), NO_UNICODE);
        if (!isKnown) this.deferError(this.spanFrom(start), "Unicode property not found");
        return [{ kind: PrimitiveKind.Class }, this.spanFrom(start)];
      }
      case ch("d"):
      case ch("s"):
      case ch("w"):
      case ch("D"):
      case ch("S"):
      case ch("W"):
        this.bump();
        if (isAsciiUpper(c)) this.deferErrorUnlessUnicode(this.spanFrom(start), INVALID_UTF8);
        return [{ kind: PrimitiveKind.Class }, this.spanFrom(start)];
    }
    this.bump();
    const span = this.spanFrom(start);
    if (isEscapeableCharacter(c)) return [{ kind: PrimitiveKind.Literal, value: c }, span];
    switch (c) {
      case ch("a"):
        return [{ kind: PrimitiveKind.Literal, value: 7 }, span];
      case ch("f"):
        return [{ kind: PrimitiveKind.Literal, value: 12 }, span];
      case ch("t"):
        return [{ kind: PrimitiveKind.Literal, value: 9 }, span];
      case ch("n"):
        return [{ kind: PrimitiveKind.Literal, value: 10 }, span];
      case ch("r"):
        return [{ kind: PrimitiveKind.Literal, value: 13 }, span];
      case ch("v"):
        return [{ kind: PrimitiveKind.Literal, value: 11 }, span];
      case ch("b"):
        if (!this.isEof() && this.char() === ch("{")) this.maybeParseSpecialWordBoundary(start);
        return [{ kind: PrimitiveKind.Assertion }, this.spanFrom(start)];
      case ch("A"):
      case ch("z"):
      case ch("B"):
      case ch("<"):
      case ch(">"):
        return [{ kind: PrimitiveKind.Assertion }, span];
      default:
        return error<[Primitive, Span]>(span, "unrecognized escape sequence");
    }
  }

  maybeParseSpecialWordBoundary(this: Pinned<Parser>, wbStart: Position): void {
    const start = this.pos;
    if (!this.bumpAndBumpSpace()) {
      error_Unit(
        this.spanFrom(wbStart),
        "found either the beginning of a special word boundary or a bounded repetition on a \\b with an opening brace, but no closing brace",
      );
      return;
    }
    const startContents = this.pos;
    const c = this.char();
    if (!(isAsciiLetter(c) || c === ch("-"))) {
      this.pos = start;
      return;
    }
    let name: string = "";
    while (!this.isEof()) {
      const c = this.char();
      if (!(isAsciiLetter(c) || c === ch("-"))) break;
      name += utf8Of(this.char());
      this.bumpAndBumpSpace();
    }
    if (this.isEof() || this.char() !== ch("}")) {
      error_Unit(this.spanFrom(start), "special word boundary assertion is either unclosed or contains an invalid character");
      return;
    }
    const contents = this.spanFrom(startContents);
    this.bump();
    const x = name.slice(0);
    if (x === "start" || x === "end" || x === "start-half" || x === "end-half") return;
    error_Unit(contents, "unrecognized special word boundary assertion, valid choices are: start, end, start-half or end-half");
  }

  /** Returns the character, the literal's end, and whether it's `\xFF`, which is a byte with `(?-u)`. */
  parseHex(this: Pinned<Parser>): [u32, Position, boolean] {
    const char = this.char();
    const digits = char === ch("x") ? 2 : char === ch("u") ? 4 : 8;
    if (!this.bumpAndBumpSpace()) return error<[u32, Position, boolean]>(this.span(), ESCAPE_EOF);
    if (this.char() === ch("{")) {
      const hexBrace = this.parseHexBrace();
      return [hexBrace[0], hexBrace[1], false];
    }
    const [c, end] = this.parseHexDigits(digits);
    return [c, end, digits === 2];
  }

  parseHexDigits(this: Pinned<Parser>, digits: usize): [u32, Position] {
    let hex: string = "";
    const start = this.pos;
    for (let i = 0; i < digits; i++) {
      if (i > 0 && !this.bumpAndBumpSpace()) return error<[u32, Position]>(this.span(), ESCAPE_EOF);
      if (!isAsciiHexDigit(this.char())) return error<[u32, Position]>(this.spanChar(), HEX_DIGIT);
      hex += utf8Of(this.char());
    }
    this.bumpAndBumpSpace();
    const c = scalarOf(hex);
    if (c !== null) return [c, this.pos];
    return error<[u32, Position]>(this.spanFrom(start), HEX_INVALID);
  }

  parseHexBrace(this: Pinned<Parser>): [u32, Position] {
    let hex: string = "";
    const bracePos = this.pos;
    const start = this.spanChar().end;
    while (this.bumpAndBumpSpace() && this.char() !== ch("}")) {
      if (!isAsciiHexDigit(this.char())) return error<[u32, Position]>(this.spanChar(), HEX_DIGIT);
      hex += utf8Of(this.char());
    }
    if (this.isEof()) return error<[u32, Position]>(this.spanFrom(bracePos), ESCAPE_EOF);
    const end = this.pos;
    this.bumpAndBumpSpace();
    if (hex === "") return error<[u32, Position]>(this.spanFrom(bracePos), "hexadecimal literal empty");
    const c = scalarOf(hex);
    if (c !== null) return [c, this.pos];
    return error<[u32, Position]>(new Span(start, end), HEX_INVALID);
  }

  parseDecimal(this: Pinned<Parser>): u32 {
    let digits: string = "";
    while (!this.isEof() && isWhitespaceChar(this.char())) this.bump();
    const start = this.pos;
    while (!this.isEof() && isAsciiDigit(this.char())) {
      digits += utf8Of(this.char());
      this.bumpAndBumpSpace();
    }
    const span = this.spanFrom(start);
    while (!this.isEof() && isWhitespaceChar(this.char())) this.bumpAndBumpSpace();
    if (digits === "") return error<u32>(span, DECIMAL_EMPTY);
    const number = parseU32(digits, 10);
    if (number !== null) return number;
    return error<u32>(span, "decimal literal invalid");
  }

  /** `parseDecimal` in a counted repetition. */
  parseCount(this: Pinned<Parser>): u32 {
    try {
      return this.parseDecimal();
    } catch (e) {
      if (!(e instanceof ThrownRustRegexError)) throw e;
      const it = e.error;
      const kind = it.kind;
      throw new ThrownRustRegexError(new RustRegexError(kind === "decimal literal empty" ? COUNT_EMPTY : kind, it.span, it.original));
    }
  }

  parseSetClass(this: Pinned<Parser>): void {
    for (;;) {
      this.bumpSpace();
      if (this.isEof()) {
        this.unclosedClassError();
        return;
      }
      const c = this.char();
      switch (c) {
        case ch("["): {
          if (this.stackClass.length !== 0 && this.maybeParseAsciiClass()) continue;
          const open = this.parseSetClassOpen();
          this.stackClass.push(open);
          continue;
        }
        case ch("]"): {
          this.popClassOp();
          const span = this.stackClass.length > 0 ? this.stackClass.pop() : undefined;
          const open = span !== undefined ? span : null;
          this.bump();
          if (open !== null && open[1]) {
            const open2 = open[0];
            this.deferErrorUnlessUnicode(this.spanFrom(open2.start), INVALID_UTF8);
          }
          if (this.stackClass.length === 0) return;
          continue;
        }
        case ch("&"):
        case ch("-"):
        case ch("~"):
          if (this.peek() === c) {
            this.bump();
            this.bump();
            this.popClassOp();
            this.stackClass.push(null);
            continue;
          }
          break;
      }
      this.parseSetClassRange();
    }
  }

  parseSetClassRange(this: Pinned<Parser>): void {
    const [first, firstSpan] = this.parseSetClassItem();
    this.bumpSpace();
    if (this.isEof()) {
      this.unclosedClassError();
      return;
    }
    if (this.char() !== ch("-") || isSomeAnd(this.peekSpace(), peekSpace => peekSpace === 93 || peekSpace === 45)) {
      if (first.kind === PrimitiveKind.Assertion) {
        error_Unit(firstSpan, "invalid escape sequence found in character class");
        return;
      }
      return;
    }
    if (!this.bumpAndBumpSpace()) {
      this.unclosedClassError();
      return;
    }
    const [second, secondSpan] = this.parseSetClassItem();
    if (first.kind !== PrimitiveKind.Literal) {
      error_Unit(firstSpan, NO_LITERAL);
      return;
    }
    const start = first.value;
    if (second.kind !== PrimitiveKind.Literal) {
      error_Unit(secondSpan, NO_LITERAL);
      return;
    }
    const end = second.value;
    if (start > end) {
      const span = new Span(firstSpan.start, secondSpan.end);
      error_Unit(span, "invalid character class range, the start must be <= the end");
    }
  }

  parseSetClassItem(this: Pinned<Parser>): [Primitive, Span] {
    if (this.char() === ch("\\")) return this.parseEscape(true);
    const primitive: Primitive = { kind: PrimitiveKind.Literal, value: this.char() };
    const spanChar = this.spanChar();
    if (!isAsciiCode(this.char())) this.deferErrorUnlessUnicode(spanChar, NO_UNICODE);
    this.bump();
    return [primitive, spanChar];
  }

  /** Returns its span, and whether the class is negated. */
  parseSetClassOpen(this: Pinned<Parser>): [Span, boolean] {
    const start = this.pos;
    if (!this.bumpAndBumpSpace()) return error<[Span, boolean]>(this.spanFrom(start), CLASS_UNCLOSED);
    const isNegated = this.char() === ch("^");
    if (isNegated && !this.bumpAndBumpSpace()) return error<[Span, boolean]>(this.spanFrom(start), CLASS_UNCLOSED);
    let isEmpty: boolean = true;
    while (this.char() === ch("-")) {
      isEmpty = false;
      if (!this.bumpAndBumpSpace()) return error<[Span, boolean]>(new Span(start, start), CLASS_UNCLOSED);
    }
    if (isEmpty && this.char() === ch("]") && !this.bumpAndBumpSpace()) return error<[Span, boolean]>(this.spanFrom(start), CLASS_UNCLOSED);
    return [this.spanFrom(start), isNegated];
  }

  /** True if `[:alpha:]` or similar was parsed here. */
  maybeParseAsciiClass(this: Pinned<Parser>): boolean {
    const start = this.pos;
    let isNegated: boolean = false;
    let isAsciiClass: boolean;
    if (!this.bump() || this.char() !== ch(":") || !this.bump()) {
      isAsciiClass = false;
    } else {
      isNegated = this.char() === ch("^");
      if (isNegated && !this.bump()) {
        isAsciiClass = false;
      } else {
        const nameStart = this.pos.offset;
        while (this.char() !== ch(":") && this.bump()) {}
        if (this.isEof()) {
          isAsciiClass = false;
        } else {
          const text = this.pattern;
          const to = this.pos.offset;
          const name = nameStart <= to && isCharBoundary(text, nameStart) && isCharBoundary(text, to) ? text.slice(nameStart, to) : null;
          const holds =
            this.bumpIf(":]") &&
            holdsFor(
              name ?? "",
              it =>
                it === "alnum" ||
                it === "alpha" ||
                it === "ascii" ||
                it === "blank" ||
                it === "cntrl" ||
                it === "digit" ||
                it === "graph" ||
                it === "lower" ||
                it === "print" ||
                it === "punct" ||
                it === "space" ||
                it === "upper" ||
                it === "word" ||
                it === "xdigit",
            );
          isAsciiClass = holds;
        }
      }
    }
    if (!isAsciiClass) this.pos = start;
    else if (isNegated) this.deferErrorUnlessUnicode(this.spanFrom(start), INVALID_UTF8);
    return isAsciiClass;
  }

  /** Returns whether such a class can exist. */
  parseUnicodeClass(this: Pinned<Parser>): boolean {
    if (!this.bumpAndBumpSpace()) return error<boolean>(this.span(), ESCAPE_EOF);
    const c = this.char();
    if (c === ch("{")) {
      while (this.bumpAndBumpSpace() && this.char() !== ch("}")) {}
      if (this.isEof()) return error<boolean>(this.span(), ESCAPE_EOF);
      this.bump();
      return true;
    }
    if (c === ch("\\")) return error<boolean>(this.spanChar(), "invalid Unicode character class");
    this.bumpAndBumpSpace();
    const category = upper(c);
    switch (category) {
      case 67:
      case 76:
      case 77:
      case 78:
      case 80:
      case 83:
      case 90:
        return true;
      default:
        return false;
    }
  }
}

function isMetaCharacter(c: u32): boolean {
  switch (c) {
    case 92:
    case 46:
    case 43:
    case 42:
    case 63:
    case 40:
    case 41:
    case 124:
    case 91:
    case 93:
    case 123:
    case 125:
    case 94:
    case 36:
    case 35:
    case 38:
    case 45:
    case 126:
      return true;
    default:
      return false;
  }
}

function isEscapeableCharacter(c: u32): boolean {
  "use inline";
  return isMetaCharacter(c) || (isAsciiCode(c) && !isAsciiAlphanumeric(c) && c !== ch("<") && c !== ch(">"));
}

function isCaptureChar(c: u32, isFirst: boolean): boolean {
  "use inline";
  if (isFirst) return c === ch("_") || isAlphabeticChar(c);
  return c === ch("_") || c === ch(".") || c === ch("[") || c === ch("]") || isAlphanumericChar(c);
}

function error<T>(span: Span, kind: string): T {
  throw new ThrownRustRegexError(new RustRegexError(kind, span, null));
}

function error_Unit(span: Span, kind: string): void {
  throw new ThrownRustRegexError(new RustRegexError(kind, span, null));
}

function scalarOf(hex: string): u32 | null {
  "use inline";
  const u322 = parseU32(hex, 16);
  return u322 !== null ? fromU32(u322) : null;
}

const NO_LITERAL: string = "invalid range boundary, must be a literal";

/** `str::lines` */
function rustRegexLines(pattern: Bytes): Vec<Bytes> {
  const iterator = split(pattern, letters("\n"));
  const all = pinned(new Vec<Bytes>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) all.push(next);
  if (pattern.length === 0 || endsWithText(pattern, "\n")) all.length > 0 ? all.pop() : null;
  const bytess = all.all();
  for (let i = 0; i < bytess.length; i++) bytess[i] = stripSuffix(bytess[i], "\r") ?? bytess[i];
  return all.moved();
}

/** `regex_syntax::Error`'s `Display`. */
function describe(pattern: Bytes, error: Pinned<RustRegexError>): Buf {
  const lines = pinned(rustRegexLines(pattern));
  const lineCount = lines.length + bitOf(endsWithText(pattern, "\n"));
  const numberWidth = lineCount === 0 || lineCount === 1 ? 0 : String(lineCount).length;
  // In pattern order.
  const original = error.original;
  const spans =
    original !== null && original.start.offset <= error.span.start.offset
      ? pinned(vecOf([original, error.span]))
      : original !== null
        ? pinned(vecOf([error.span, original]))
        : pinned(vecOf([error.span]));
  const isMultiLine = containsChar(pattern, 10);
  const divider = repeated(ch("~"), 79);
  const out = pinned(Buf.ofText("regex parse error:\n"));
  if (isMultiLine) {
    out.add(divider);
    out.push(10);
  }
  const all = lines.all();
  for (let at = 0; at < all.length; at++) {
    const line = all[at];
    if (numberWidth === 0) {
      out.addShort(0x20202020n, 4);
    } else {
      const how = Formatter.with(671088672, numberWidth, null);
      out.addText(`${how.number(String(at + 1))}: `);
    }
    out.add(line);
    out.push(10);
    if (!spans.all().some(x => x.start.line === x.end.line && x.start.line === at + 1)) continue;
    const padding = numberWidth === 0 ? 4 : numberWidth + 2;
    for (let i = 0; i < padding; i++) out.push(ch(" "));
    let column: usize = 0;
    for (const span of spans.all()) {
      if (!(span.start.line === span.end.line && span.start.line === at + 1)) continue;
      const blanks = Math.max(span.start.column - 1 - column, 0);
      const carets = Math.max(Math.max(span.end.column - span.start.column, 0), 1);
      for (let i = 0; i < blanks; i++) out.push(ch(" "));
      for (let i = 0; i < carets; i++) out.push(ch("^"));
      column += blanks + carets;
    }
    out.push(10);
  }
  if (isMultiLine) {
    out.add(divider);
    out.push(10);
    for (const span of spans.all()) {
      if (span.start.line === span.end.line) continue;
      const note = `on line ${span.start.line} (column ${span.start.column}) through line ${span.end.line} (column ${span.end.column - 1})\n`;
      out.addText(note);
    }
  }
  out.addShort(0x203a726f727265n, 7);
  out.addText(error.kind);
  return out.moved();
}

/** The printed error of `regex::Regex.new(pattern)`. `null` if the syntax is fine. */
export function syntaxError(pattern: Bytes): Pinned<Buf> | null {
  if (!isUtf8(pattern)) return null;
  const text = latin1(pattern);
  const parser = pinned(
    new Parser(
      /* pattern */ text,
      new Position(0, 1, 1),
      new Modes(false, true),
      /* stackGroup */ new Vec<GroupState>(),
      /* stackClass */ new Vec<[Span, boolean] | null>(),
      /* captureNames */ new Vec<[string, Span]>(),
      /* deferredError */ null,
    ),
  );
  let result: Pinned<RustRegexError> | null;
  try {
    parser.parse();
    result = null;
  } catch (e) {
    if (!(e instanceof ThrownRustRegexError)) throw e;
    result = e.error;
  }
  const error = result ?? parser.deferredError;
  if (error === null) return null;
  return describe(pattern, error);
}

class ThrownRustRegexError {
  constructor(readonly error: Pinned<RustRegexError>) {}
}
