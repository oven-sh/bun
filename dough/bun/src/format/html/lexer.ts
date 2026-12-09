"use on demand";
"use among threads";
import { listed, stripPrefixBytes, twoBytes, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiDigit, isAsciiHexDigit, isAsciiLetter, isSame, isText, startsWith } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, holdsFor, unreachable } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase, isSameLetter } from "../../../rust/formatting.ts";
import { saturatingAddU32, saturatingMulU32, toDigit } from "../../../rust/integers.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import { indexOfAny, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { jsWhitespaceLen, trimJsWhitespaceEnd, trimJsWhitespaceStart } from "../../bun-core/string/immutable/whitespace.ts";
import { ErrorKind, SyntaxError } from "./error.ts";
import { decodeEntityToUtf8 } from "../../md/helpers.ts";

export const enum TokenType {
  TagOpenStart,
  TagOpenEnd,
  TagOpenEndVoid,
  TagClose,
  IncompleteTagOpen,
  Text,
  EscapableRawText,
  RawText,
  Interpolation,
  EncodedEntity,
  CommentStart,
  CommentEnd,
  InElementComment,
  CdataStart,
  CdataEnd,
  AttrName,
  AttrQuote,
  AttrValueText,
  AttrValueInterpolation,
  DocTypeStart,
  DocTypeEnd,
  ExpansionFormStart,
  ExpansionCaseValue,
  ExpansionCaseExpStart,
  ExpansionCaseExpEnd,
  ExpansionFormEnd,
  BlockOpenStart,
  BlockOpenEnd,
  BlockClose,
  BlockParameter,
  IncompleteBlockOpen,
  LetStart,
  LetValue,
  LetEnd,
  IncompleteLet,
  Eof,
}

export class Span implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
  ) {}

  withEnd(value: u32): Span {
    "use inline";
    return new Span(this.start, value);
  }

  equals(span: Span): boolean {
    return this.start === span.start && this.end === span.end;
  }

  static default(): Span {
    return new Span(0, 0);
  }

  static new(start: u32, end: u32): Span {
    return new Span(start, end);
  }

  of(text: Bytes): Bytes {
    "use inline";
    return this.start <= this.end && this.end <= text.length ? cut(text, this.start, this.end) : NOTHING;
  }

  len(): u32 {
    return Math.max(this.end - this.start, 0);
  }
}

/** `token.parts`, where that isn't simply the token's whole text. */
export const enum PartsKind {
  /** No parts, or just the token's text. */
  None,
  /** The prefix and the name of a tag or an attribute. */
  Name,
  /** The name of a block or a declaration, or the value of a case. */
  Value,
  /** `else if`, with any amount of whitespace in between. */
  ElseIf,
  /** `default never`, with any amount of whitespace in between. */
  DefaultNever,
  /** The contents of a comment in a start tag, and whether the comment ends at the end of the line. */
  Comment,
}
export type Parts =
  | { readonly kind: PartsKind.None }
  | { readonly kind: PartsKind.Name; readonly first: Span; readonly second: Span }
  | { readonly kind: PartsKind.Value; readonly value: Span }
  | { readonly kind: PartsKind.ElseIf }
  | { readonly kind: PartsKind.DefaultNever }
  | { readonly kind: PartsKind.Comment; readonly first: Span; readonly second: boolean };

export class Token implements Value {
  constructor(
    readonly kind: TokenType,
    readonly span: Span,
    readonly parts: Parts,
  ) {}

  withSpan(value: Span): Token {
    "use inline";
    return new Token(this.kind, value, this.parts);
  }

  withKind(value: TokenType): Token {
    "use inline";
    return new Token(value, this.span, this.parts);
  }
}

export const enum ContentType {
  RawText,
  EscapableRawText,
  ParsableData,
}

/** An attribute, as passed to the callback that decides the element's content type. */
export class LexedAttribute implements Value {
  constructor(
    readonly name: Bytes,
    /** The last piece of text in the value. */
    readonly value: Bytes | null,
  ) {}
}

export class Options implements Value {
  constructor(
    /** `tokenizeExpansionForms` and `tokenizeBlocks` */
    readonly tokenizeAngularBlocks: boolean,
    readonly tokenizeLet: boolean,
    readonly canSelfClose: boolean,
    readonly allowHtmComponentClosingTags: boolean,
    readonly allowStartTagComments: boolean,
  ) {}

  static default(): Options {
    return new Options(
      /* tokenizeAngularBlocks */ false,
      /* tokenizeLet */ false,
      /* canSelfClose */ false,
      /* allowHtmComponentClosingTags */ false,
      /* allowStartTagComments */ false,
    );
  }
}

/** The exceptions that the lexer throws. */
const enum FailKind {
  /** A `ParseError`, with the start of its span. */
  Parse,
  /** A `CursorError`: the text ended where more was expected. */
  Cursor,
}
type Fail = { readonly kind: FailKind.Parse; readonly value: u32 } | { readonly kind: FailKind.Cursor; readonly value: u32 };

/** The condition that ends a text with interpolations. */
const enum EndKind {
  Text,
  TagStart,
  Quote,
  Name,
  UnquotedValue,
}
type End =
  | { readonly kind: EndKind.Text }
  | { readonly kind: EndKind.TagStart }
  | { readonly kind: EndKind.Quote; readonly value: u32 }
  | { readonly kind: EndKind.Name }
  | { readonly kind: EndKind.UnquotedValue };

/** The marker that ends a raw text. */
const enum EndMarkerKind {
  Str,
  GreaterThan,
  /** `</` and this name. */
  TagClose,
}
type EndMarker =
  | { readonly kind: EndMarkerKind.Str; readonly value: Bytes }
  | { readonly kind: EndMarkerKind.GreaterThan }
  | { readonly kind: EndMarkerKind.TagClose; readonly value: Bytes };

const SUPPORTED_BLOCKS: Lasting<Bytes[]> = [
  letters("@if"),
  letters("@else"),
  letters("@for"),
  letters("@switch"),
  letters("@case"),
  letters("@default"),
  letters("@empty"),
  letters("@defer"),
  letters("@placeholder"),
  letters("@loading"),
  letters("@boundary"),
  letters("@error"),
  letters("@content"),
];

/** Any non-ASCII character other than a no-break space. */
const OTHER: u32 = 0xffff;

const NBSP: u32 = 160;

function isWhitespace(code: u32): boolean {
  "use inline";
  return (code >= 9 && code <= 32) || code === NBSP;
}

function isNotWhitespace(code: u32): boolean {
  "use inline";
  return !isWhitespace(code) || code === 0;
}

function lexerIsAsciiLetter(code: u32): boolean {
  "use inline";
  return code < 128 && isAsciiLetter(code & 255);
}

function lexerIsDigit(code: u32): boolean {
  "use inline";
  return code < 128 && isAsciiDigit(code & 255);
}

function isNewLine(code: u32): boolean {
  "use inline";
  return code === 10 || code === 13;
}

function isQuote(code: u32): boolean {
  "use inline";
  if (code === 39 || code === 34 || code === 96) return true;
  return false;
}

function isNameEnd(code: u32): boolean {
  let whitespace = isWhitespace(code);
  if (!whitespace) {
    switch (code) {
      case 62:
      case 60:
      case 47:
      case 39:
      case 34:
      case 61:
      case 0:
        whitespace = true;
        break;
      default:
        whitespace = false;
    }
  }
  return whitespace;
}

/** HTML's "attribute value (unquoted) state". `=`, `<` and quotes are errors there but, like `/`, part of the value. */
function isUnquotedValueEnd(code: u32): boolean {
  "use inline";
  switch (code) {
    case 9:
    case 10:
    case 12:
    case 13:
    case 32:
    case 62:
    case 0:
      return true;
    default:
      return false;
  }
}

function isPrefixEnd(code: u32): boolean {
  "use inline";
  return !lexerIsAsciiLetter(code) && !lexerIsDigit(code);
}

function isDigitEntityEnd(code: u32): boolean {
  "use inline";
  return code === 59 || code === 0 || !(code < 128 && isAsciiHexDigit(code & 255));
}

function isNamedEntityEnd(code: u32): boolean {
  "use inline";
  return code === 59 || code === 0 || !(lexerIsAsciiLetter(code) || lexerIsDigit(code));
}

function isBlockNameChar(code: u32): boolean {
  "use inline";
  return lexerIsAsciiLetter(code) || lexerIsDigit(code) || code === 95;
}

function isBlockParameterChar(code: u32): boolean {
  "use inline";
  return code !== 59 && isNotWhitespace(code);
}

function isAttributeTerminator(code: u32): boolean {
  "use inline";
  if (code === 47 || code === 62 || code === 60 || code === 0) return true;
  return false;
}

/** `/^a[^\S\r\n]+b/` */
function isTwoWords(text: Bytes, first: Bytes, second: Bytes): boolean {
  const rest = stripPrefixBytes(text, first);
  if (rest === null) return false;
  let rest2 = rest;
  const before = rest2.length;
  while (!(rest2.length > 0 && (rest2[0] === 10 || rest2[0] === 13))) {
    const len = jsWhitespaceLen(rest2);
    if (len < 1) break;
    rest2 = cut(rest2, len);
  }
  return rest2.length < before && startsWith(rest2, second);
}

class Tokenizer implements Value {
  constructor(
    readonly text: Bytes,
    /** `_cursor` */
    public pos: usize,
    readonly getTagContentType: (a: Bytes, b: boolean, c: Lasting<LexedAttribute[]>) => ContentType,
    readonly options: Options,
    /** `_currentTokenStart` and `_currentTokenType` */
    public current: [u32, TokenType] | null,
    readonly expansionCaseStack: Inline<Pinned<Vec<TokenType>>>,
    /** Pairs of prefix and name. */
    readonly fullNameStack: Inline<Pinned<Vec<[Span, Span]>>>,
    /** The attributes of the start tag being read. */
    readonly attributes: Inline<Pinned<Vec<LexedAttribute>>>,
    readonly tokens: Inline<Pinned<Vec<Token>>>,
    readonly errors: Inline<Pinned<Vec<SyntaxError>>>,
    /** Details of the last `Fail.Parse`: its kind, the span of the name in its message, and `_isInExpansionForm()`. */
    public thrown: [ErrorKind, Span, boolean],
  ) {}

  peekAt(this: Pinned<Tokenizer>, pos: usize): u32 {
    if (pos >= this.text.length) return 0;
    if (pos < this.text.length) {
      const byte = this.text[pos];
      if (byte < 128) return byte;
    }
    if (pos < this.text.length && this.text[pos] === 194) {
      const at = pos + 1;
      if (at < this.text.length && this.text[at] === 160) return NBSP;
    }
    return OTHER;
  }

  peek(this: Pinned<Tokenizer>): u32 {
    return this.peekAt(this.pos);
  }

  advance(this: Pinned<Tokenizer>): void {
    "use inline";
    if (this.pos >= this.text.length) throw new ThrownFail({ kind: FailKind.Cursor, value: this.pos >>> 0 });
    this.pos += this.peek() === NBSP ? 2 : 1;
  }

  spanFrom(this: Pinned<Tokenizer>, start: usize): Span {
    "use inline";
    return Span.new(start >>> 0, this.pos >>> 0);
  }

  beginToken(this: Pinned<Tokenizer>, kind: TokenType): void {
    this.current = [this.pos >>> 0, kind];
  }

  beginTokenAt(this: Pinned<Tokenizer>, kind: TokenType, start: usize): void {
    this.current = [start >>> 0, kind];
  }

  /** Returns the index of the token. */
  endTokenAt(this: Pinned<Tokenizer>, parts: Parts, end: usize): usize {
    const old = this.current;
    this.current = null;
    if (old === null) throw new ThrownFail(this.errorOf(ErrorKind.Other, end, Span.new(0, 0)));
    const [start, kind] = old;
    this.tokens.push(new Token(kind, Span.new(start, end >>> 0), parts));
    return this.tokens.length - 1;
  }

  endToken(this: Pinned<Tokenizer>, parts: Parts): usize {
    return this.endTokenAt(parts, this.pos);
  }

  /** `_createError(_unexpectedCharacterErrorMsg(this._cursor.peek()), this._cursor.getSpan(start))` */
  error(this: Pinned<Tokenizer>, start: usize): Fail {
    "use inline";
    const rest = Span.new(this.pos >>> 0, this.text.length >>> 0);
    return this.errorOf(ErrorKind.UnexpectedCharacter, start, rest);
  }

  /** `_createError`. `named` is the span of the name in the message. */
  errorOf(this: Pinned<Tokenizer>, kind: ErrorKind, start: usize, named: Span): Fail {
    this.current = null;
    this.thrown = [kind, named, this.isInExpansionForm()];
    return { kind: FailKind.Parse, value: start >>> 0 };
  }

  /** `handleError` */
  handleError(this: Pinned<Tokenizer>, at: u32, given: [ErrorKind, Span, boolean]): void {
    const [kind, named, isInExpansionForm] = given;
    const base = SyntaxError.new(at, kind, named.of(this.text));
    this.errors.push(new SyntaxError(base.at, base.kind, base.prefix, base.name, isInExpansionForm));
  }

  attemptCharCode(this: Pinned<Tokenizer>, code: u32): boolean {
    "use inline";
    if (this.peek() === code && this.pos < this.text.length) {
      this.pos++;
      return true;
    }
    return false;
  }

  requireCharCode(this: Pinned<Tokenizer>, code: u32): void {
    if (this.attemptCharCode(code)) return;
    throw new ThrownFail(this.error(this.pos));
  }

  peekStr(this: Pinned<Tokenizer>, chars: Bytes): boolean {
    "use inline";
    return this.pos <= this.text.length && startsWith(cut(this.text, this.pos), chars);
  }

  attemptStr(this: Pinned<Tokenizer>, chars: Bytes): boolean {
    "use inline";
    const isNext = this.peekStr(chars);
    if (isNext) this.pos += chars.length;
    return isNext;
  }

  /** The part that matches is consumed even if the rest doesn't match. */
  attemptStrCaseInsensitive(this: Pinned<Tokenizer>, chars: Bytes): boolean {
    for (const expected of chars) {
      const at = this.pos;
      if (at < this.text.length) {
        const byte = this.text[at];
        if (isSameLetter(byte, expected)) {
          this.pos++;
          continue;
        }
      }
      return false;
    }
    return true;
  }

  requireStr(this: Pinned<Tokenizer>, chars: Bytes): void {
    if (this.attemptStr(chars)) return;
    throw new ThrownFail(this.error(this.pos));
  }

  attemptCharCodeUntil(this: Pinned<Tokenizer>, predicate: (a: u32) => boolean): void {
    while (!predicate(this.peek())) this.advance();
  }

  skipWhitespace(this: Pinned<Tokenizer>): void {
    "use inline";
    while (!isNotWhitespace(this.peek())) this.pos += this.peek() === NBSP ? 2 : 1;
  }

  requireCharCodeUntil(this: Pinned<Tokenizer>, predicate: (a: u32) => boolean, len: usize): void {
    const start = this.pos;
    this.attemptCharCodeUntil(predicate);
    if (this.pos - start < len) throw new ThrownFail(this.error(start));
  }

  attemptUntilIgnoreQuotes(this: Pinned<Tokenizer>, predicate: (a: u32) => boolean): void {
    while (this.peek() !== 0) {
      const char = this.peek();
      if (predicate(char)) break;
      if (isQuote(char)) {
        this.advance();
        for (;;) {
          const inner = this.peek();
          if (inner === 92) this.advance();
          else if (inner === char) break;
          this.advance();
        }
      }
      this.advance();
    }
  }

  isBlockStart(this: Pinned<Tokenizer>): boolean {
    "use inline";
    return this.peek() === 64 && SUPPORTED_BLOCKS.some(x => this.peekStr(x));
  }

  isLetStart(this: Pinned<Tokenizer>): boolean {
    return this.peekStr(letters("@let"));
  }

  isInExpansionCase(this: Pinned<Tokenizer>): boolean {
    "use inline";
    return (
      this.expansionCaseStack.length > 0 &&
      this.expansionCaseStack.room[this.expansionCaseStack.length - 1] === TokenType.ExpansionCaseExpStart
    );
  }

  isInExpansionForm(this: Pinned<Tokenizer>): boolean {
    "use inline";
    return (
      this.expansionCaseStack.length > 0 &&
      this.expansionCaseStack.room[this.expansionCaseStack.length - 1] === TokenType.ExpansionFormStart
    );
  }

  isExpansionFormStart(this: Pinned<Tokenizer>): boolean {
    "use inline";
    return this.peek() === 123 && !this.peekStr(letters("{{"));
  }

  isTagStart(this: Pinned<Tokenizer>): boolean {
    if (this.peek() !== 60) return false;
    const code = this.peekAt(this.pos + 1);
    return lexerIsAsciiLetter(code) || code === 47 || code === 33 || code === 63;
  }

  isTextEnd(this: Pinned<Tokenizer>): boolean {
    if (this.isTagStart() || this.peek() === 0) return true;
    if (!this.options.tokenizeAngularBlocks) return false;
    if (this.isExpansionFormStart() || (this.peek() === 125 && this.isInExpansionCase())) return true;
    return !this.isInExpansionCase() && !this.isInExpansionForm() && (this.isBlockStart() || this.isLetStart() || this.peek() === 125);
  }

  isEnd(this: Pinned<Tokenizer>, end: End): boolean {
    switch (end.kind) {
      case EndKind.Text:
        return this.isTextEnd();
      case EndKind.TagStart:
        return this.isTagStart();
      case EndKind.Quote: {
        const quote = end.value;
        return this.peek() === quote;
      }
      case EndKind.Name:
        return isNameEnd(this.peek());
      case EndKind.UnquotedValue:
        return isUnquotedValueEnd(this.peek());
    }
  }

  /** Skips to the next character that can end a text terminated by `end`, or start something inside it. */
  skipPlainText(this: Pinned<Tokenizer>, end: End): void {
    const rest = this.pos <= this.text.length ? cut(this.text, this.pos) : NOTHING;
    let next: usize | null;
    switch (end.kind) {
      case EndKind.Text:
        if (this.options.tokenizeAngularBlocks) {
          next = indexOfAny(rest, letters("<{&\u0000@}"));
          break;
        }
        next = indexOfAny(rest, letters("<{&\u0000"));
        break;
      case EndKind.Quote: {
        const quote = end.value;
        next = indexOfAny(rest, listed([quote & 255, ch("{"), ch("&")]));
        break;
      }
      case EndKind.TagStart:
      case EndKind.Name:
      case EndKind.UnquotedValue:
        return;
    }
    this.pos += next ?? rest.length;
  }

  tokenize(this: Pinned<Tokenizer>): void {
    while (this.peek() !== 0) {
      const start = this.pos;
      const result = failureOf(() => this.tokenizeOne(), ThrownFail);
      if (!(result instanceof ThrownFail) && this.pos === start) {
        // The lexer didn't advance, so it would loop forever.
        this.handleError(start >>> 0, [ErrorKind.Other, Span.new(0, 0), false]);
        break;
      }
      if (!!(result instanceof ThrownFail)) {
        if (result instanceof ThrownFail && result.error.kind === FailKind.Parse) {
          this.handleError(result.error.value, this.thrown);
        } else {
          if (!(result instanceof ThrownFail && result.error.kind === FailKind.Cursor)) unreachable();
          const at = result.error.value;
          this.current = null;
          const end = Span.new(this.text.length >>> 0, this.text.length >>> 0);
          const isInExpansionForm = this.isInExpansionForm();
          this.handleError(at, [ErrorKind.UnexpectedCharacter, end, isInExpansionForm]);
        }
      }
    }
    this.beginToken(TokenType.Eof);
    caught(() => this.endToken({ kind: PartsKind.None }), ThrownFail);
  }

  tokenizeOne(this: Pinned<Tokenizer>): void {
    const start = this.pos;
    const blocks = this.options.tokenizeAngularBlocks;
    if (this.attemptCharCode(60)) {
      if (this.attemptCharCode(33)) {
        if (this.attemptStr(letters("[CDATA["))) {
          this.consumeDelimited(start, TokenType.CdataStart, TokenType.CdataEnd, { kind: EndMarkerKind.Str, value: letters("]]>") });
          return;
        }
        if (this.attemptStr(letters("--"))) {
          this.consumeDelimited(start, TokenType.CommentStart, TokenType.CommentEnd, { kind: EndMarkerKind.Str, value: letters("-->") });
          return;
        }
        if (this.attemptStrCaseInsensitive(letters("doctype"))) {
          this.consumeDelimited(start, TokenType.DocTypeStart, TokenType.DocTypeEnd, { kind: EndMarkerKind.GreaterThan });
          return;
        }
        this.consumeDelimited(start, TokenType.CommentStart, TokenType.CommentEnd, { kind: EndMarkerKind.GreaterThan });
        return;
      }
      if (this.attemptCharCode(47)) {
        this.consumeTagClose(start);
        return;
      }
      if (this.peek() === 63) {
        this.consumeDelimited(start, TokenType.CommentStart, TokenType.CommentEnd, { kind: EndMarkerKind.GreaterThan });
        return;
      }
      this.consumeTagOpen(start);
      return;
    }
    if (this.options.tokenizeLet && this.isLetStart()) {
      this.consumeLetDeclaration(start);
      return;
    }
    if (blocks && this.isBlockStart()) {
      this.consumeBlockStart(start);
      return;
    }
    if (blocks && !this.isInExpansionCase() && !this.isInExpansionForm() && this.attemptCharCode(125)) {
      this.beginTokenAt(TokenType.BlockClose, start);
      this.endToken({ kind: PartsKind.None });
      return;
    }
    if (!(blocks && this.tokenizeExpansionForm())) {
      this.consumeWithInterpolation(TokenType.Text, TokenType.Interpolation, { kind: EndKind.Text }, { kind: EndKind.TagStart });
    }
  }

  blockName(this: Pinned<Tokenizer>): Parts {
    let spacesInNameAllowed: boolean = false;
    const start = this.pos;
    this.attemptCharCodeUntil(code => {
      if (isWhitespace(code)) return !spacesInNameAllowed;
      if (isBlockNameChar(code)) {
        spacesInNameAllowed = true;
        return false;
      }
      return true;
    });
    const name = trimmed(this.text, this.spanFrom(start));
    return isTwoWords(name.of(this.text), letters("else"), letters("if"))
      ? { kind: PartsKind.ElseIf }
      : isTwoWords(name.of(this.text), letters("default"), letters("never"))
        ? { kind: PartsKind.DefaultNever }
        : { kind: PartsKind.Value, value: name };
  }

  emptyToken(this: Pinned<Tokenizer>, kind: TokenType): void {
    "use inline";
    this.beginToken(kind);
    this.endToken({ kind: PartsKind.None });
  }

  consumeBlockStart(this: Pinned<Tokenizer>, start: usize): void {
    this.requireCharCode(64);
    this.beginTokenAt(TokenType.BlockOpenStart, start);
    const name = this.blockName();
    const startToken = this.endToken(name);
    if (this.peek() === 40) {
      this.advance();
      this.consumeBlockParameters();
      this.skipWhitespace();
      if (this.attemptCharCode(41)) {
        this.skipWhitespace();
      } else {
        this.tokens.room[startToken] = this.tokens.room[startToken].withKind(TokenType.IncompleteBlockOpen);
        return;
      }
    }
    if (name.kind === PartsKind.DefaultNever && this.attemptCharCode(59)) {
      this.emptyToken(TokenType.BlockOpenEnd);
      this.emptyToken(TokenType.BlockClose);
      return;
    }
    let isCase: boolean = false;
    if (name.kind === PartsKind.Value) {
      const name2 = name.value;
      const bytes = name2.of(this.text);
      if (isText(bytes, "case") || isText(bytes, "default")) isCase = true;
    }
    if (this.peek() === 123) {
      // The token starts after the brace.
      this.pos++;
      this.emptyToken(TokenType.BlockOpenEnd);
    } else if (this.isBlockStart() && isCase) {
      this.emptyToken(TokenType.BlockOpenEnd);
      this.emptyToken(TokenType.BlockClose);
    } else {
      this.tokens.room[startToken] = this.tokens.room[startToken].withKind(TokenType.IncompleteBlockOpen);
    }
  }

  consumeBlockParameters(this: Pinned<Tokenizer>): void {
    this.attemptCharCodeUntil(isBlockParameterChar);
    while (this.peek() !== 41 && this.peek() !== 0) {
      this.beginToken(TokenType.BlockParameter);
      let inQuote: u32 | null = null;
      let openParens: u32 = 0;
      while ((this.peek() !== 59 && this.peek() !== 0) || inQuote !== null) {
        const char = this.peek();
        if (char === 92) {
          this.advance();
        } else if (inQuote === char) {
          inQuote = null;
        } else if (inQuote === null && isQuote(char)) {
          inQuote = char;
        } else if (char === 40 && inQuote === null) {
          openParens = (openParens + 1) >>> 0;
        } else if (char === 41 && inQuote === null) {
          if (openParens === 0) break;
          openParens = (openParens - 1) >>> 0;
        }
        this.advance();
      }
      this.endToken({ kind: PartsKind.None });
      this.attemptCharCodeUntil(isBlockParameterChar);
    }
  }

  consumeLetDeclaration(this: Pinned<Tokenizer>, start: usize): void {
    this.requireStr(letters("@let"));
    this.beginTokenAt(TokenType.LetStart, start);
    if (isWhitespace(this.peek())) {
      this.skipWhitespace();
    } else {
      const parts: Parts = { kind: PartsKind.Value, value: this.spanFrom(start) };
      const token = this.endToken(parts);
      this.tokens.room[token] = this.tokens.room[token].withKind(TokenType.IncompleteLet);
      return;
    }
    const nameStart = this.pos;
    let allowDigit: boolean = false;
    this.attemptCharCodeUntil(code => {
      if (lexerIsAsciiLetter(code) || code === 36 || code === 95 || (allowDigit && lexerIsDigit(code))) {
        allowDigit = true;
        return false;
      }
      return true;
    });
    const name: Parts = { kind: PartsKind.Value, value: this.spanFrom(nameStart) };
    const startToken = this.endToken(name);
    this.skipWhitespace();
    if (!this.attemptCharCode(61)) {
      this.tokens.room[startToken] = this.tokens.room[startToken].withKind(TokenType.IncompleteLet);
      return;
    }
    this.attemptCharCodeUntil(code => isNotWhitespace(code) && !isNewLine(code));
    this.beginToken(TokenType.LetValue);
    this.attemptUntilIgnoreQuotes(char => char === 59);
    this.endToken({ kind: PartsKind.None });
    if (this.peek() === 59) {
      this.beginToken(TokenType.LetEnd);
      this.advance();
      this.endToken({ kind: PartsKind.None });
    } else {
      this.tokens.room[startToken] = this.tokens.room[startToken].withKind(TokenType.IncompleteLet);
      this.tokens.room[startToken] = this.tokens.room[startToken].withSpan(this.spanFrom(start));
    }
  }

  /** Returns true if it produced a token. */
  tokenizeExpansionForm(this: Pinned<Tokenizer>): boolean {
    if (this.isExpansionFormStart()) {
      this.consumeExpansionFormStart();
      return true;
    }
    if (this.peek() !== 125 && this.isInExpansionForm()) {
      this.consumeExpansionCaseStart();
      return true;
    }
    if (this.peek() === 125) {
      if (this.isInExpansionCase()) {
        this.beginToken(TokenType.ExpansionCaseExpEnd);
        this.requireCharCode(125);
        this.endToken({ kind: PartsKind.None });
        this.skipWhitespace();
        if (this.expansionCaseStack.length > 0) this.expansionCaseStack.pop();
        return true;
      }
      if (this.isInExpansionForm()) {
        this.beginToken(TokenType.ExpansionFormEnd);
        this.requireCharCode(125);
        this.endToken({ kind: PartsKind.None });
        if (this.expansionCaseStack.length > 0) this.expansionCaseStack.pop();
        return true;
      }
    }
    return false;
  }

  readUntil(this: Pinned<Tokenizer>, char: u32): Span {
    "use inline";
    const start = this.pos;
    this.attemptCharCodeUntil(code => code === char);
    return this.spanFrom(start);
  }

  consumeExpansionFormStart(this: Pinned<Tokenizer>): void {
    this.beginToken(TokenType.ExpansionFormStart);
    this.requireCharCode(123);
    this.endToken({ kind: PartsKind.None });
    this.expansionCaseStack.push(TokenType.ExpansionFormStart);
    for (let i = 0; i < 2; i++) {
      this.beginToken(TokenType.RawText);
      this.readUntil(44);
      this.endToken({ kind: PartsKind.None });
      this.requireCharCode(44);
      this.skipWhitespace();
    }
  }

  consumeExpansionCaseStart(this: Pinned<Tokenizer>): void {
    this.beginToken(TokenType.ExpansionCaseValue);
    const span = this.readUntil(123);
    this.endToken({ kind: PartsKind.Value, value: trimmed(this.text, span) });
    this.skipWhitespace();
    this.beginToken(TokenType.ExpansionCaseExpStart);
    this.requireCharCode(123);
    this.endToken({ kind: PartsKind.None });
    this.skipWhitespace();
    this.expansionCaseStack.push(TokenType.ExpansionCaseExpStart);
  }

  consumeEntity(this: Pinned<Tokenizer>, textTokenType: TokenType): void {
    this.beginToken(TokenType.EncodedEntity);
    const start = this.pos;
    this.advance();
    if (this.attemptCharCode(35)) {
      const isHex = this.attemptCharCode(120) || this.attemptCharCode(88);
      const codeStart = this.pos;
      this.attemptCharCodeUntil(isDigitEntityEnd);
      if (this.peek() !== 59) {
        this.advance();
        const kind = isHex ? ErrorKind.HexadecimalEntityWithoutSemicolon : ErrorKind.DecimalEntityWithoutSemicolon;
        throw new ThrownFail(this.errorOf(kind, this.pos, this.spanFrom(start)));
      }
      const digits = cut(this.text, codeStart, this.pos);
      this.advance();
      // `String.fromCodePoint(parseInt(digits, radix))`
      const radix = isHex ? 16 : 10;
      let code: u32 | null = null;
      for (const digit of digits) {
        const digit2 = toDigit(digit, radix);
        if (digit2 === null) break;
        code = saturatingAddU32(saturatingMulU32(code ?? 0, radix), digit2);
      }
      if (code === null || code > 0x10ffff) throw new ThrownFail(this.errorOf(ErrorKind.UnknownEntity, this.pos, this.spanFrom(start)));
      this.endToken({ kind: PartsKind.None });
      return;
    }
    const nameStart = this.pos;
    this.attemptCharCodeUntil(isNamedEntityEnd);
    if (this.peek() !== 59) {
      this.beginTokenAt(textTokenType, start);
      this.pos = nameStart;
      this.endToken({ kind: PartsKind.None });
      return;
    }
    this.advance();
    const entity = cut(this.text, start, this.pos);
    if (!isText(entity, "&ngsp;") && decodeEntityToUtf8(entity, zeros(8)) === null) {
      const name = Span.new(nameStart >>> 0, ((this.pos >>> 0) - 1) >>> 0);
      throw new ThrownFail(this.errorOf(ErrorKind.UnknownEntity, start, name));
    }
    this.endToken({ kind: PartsKind.None });
  }

  /** True if the raw text's end marker comes next. */
  isAtEndMarker(this: Pinned<Tokenizer>, marker: EndMarker): boolean {
    switch (marker.kind) {
      case EndMarkerKind.Str: {
        const chars = marker.value;
        return this.peekStr(chars);
      }
      case EndMarkerKind.GreaterThan:
        return this.peek() === 62;
      case EndMarkerKind.TagClose: {
        const name = marker.value;
        if (!this.peekStr(letters("</"))) return false;
        const pos = this.pos + 2;
        let pos2: usize = pos;
        while (!isNotWhitespace(this.peekAt(pos2))) pos2 += this.peekAt(pos2) === NBSP ? 2 : 1;
        const to = pos2 + name.length;
        const isName = pos2 <= to && to <= this.text.length && eqIgnoreAsciiCase(cut(this.text, pos2, to), name);
        if (!isName) return false;
        const pos4 = pos2 + name.length;
        let pos5: usize = pos4;
        while (!isNotWhitespace(this.peekAt(pos5))) pos5 += this.peekAt(pos5) === NBSP ? 2 : 1;
        return this.peekAt(pos5) === 62;
      }
    }
  }

  consumeRawText(this: Pinned<Tokenizer>, consumeEntities: boolean, marker: EndMarker): void {
    const kind = consumeEntities ? TokenType.EscapableRawText : TokenType.RawText;
    let first: u8;
    switch (marker.kind) {
      case EndMarkerKind.Str: {
        const chars = marker.value;
        first = chars[0];
        break;
      }
      case EndMarkerKind.GreaterThan:
        first = ch(">");
        break;
      case EndMarkerKind.TagClose:
        first = ch("<");
        break;
    }
    this.beginToken(kind);
    for (;;) {
      // Skip to the next character that can start anything.
      const rest = this.pos <= this.text.length ? cut(this.text, this.pos) : NOTHING;
      const next = consumeEntities ? indexOfAny(rest, twoBytes(first, ch("&"))) : indexOfCharUsize(rest, first);
      this.pos += next ?? rest.length;
      if (this.isAtEndMarker(marker)) break;
      if (consumeEntities && this.peek() === 38) {
        this.endToken({ kind: PartsKind.None });
        this.consumeEntity(TokenType.EscapableRawText);
        this.beginToken(TokenType.EscapableRawText);
      } else {
        this.advance();
      }
    }
    this.endToken({ kind: PartsKind.None });
  }

  /** A comment, a CDATA section or a document type. */
  consumeDelimited(this: Pinned<Tokenizer>, start: usize, startKind: TokenType, endKind: TokenType, marker: EndMarker): void {
    this.beginTokenAt(startKind, start);
    this.endToken({ kind: PartsKind.None });
    this.consumeRawText(false, marker);
    this.beginToken(endKind);
    if (marker.kind === EndMarkerKind.Str) {
      const chars = marker.value;
      this.requireStr(chars);
    } else {
      this.advance();
    }
    this.endToken({ kind: PartsKind.None });
  }

  consumePrefixAndName(this: Pinned<Tokenizer>, endPredicate: (a: u32) => boolean): Parts {
    const nameOrPrefixStart = this.pos;
    while (this.peek() !== 58 && !isPrefixEnd(this.peek())) this.advance();
    let prefix: Span;
    let nameStart: usize;
    if (this.peek() === 58) {
      const prefix2 = this.spanFrom(nameOrPrefixStart);
      this.advance();
      prefix = prefix2;
      nameStart = this.pos;
    } else {
      prefix = Span.new(nameOrPrefixStart >>> 0, nameOrPrefixStart >>> 0);
      nameStart = nameOrPrefixStart;
    }
    this.requireCharCodeUntil(endPredicate, bitOf(prefix.len() > 0));
    return { kind: PartsKind.Name, first: prefix, second: this.spanFrom(nameStart) };
  }

  consumeStartTagComment(this: Pinned<Tokenizer>, start: usize, isSingleLine: boolean): void {
    const contentStart = this.pos;
    if (isSingleLine) {
      this.attemptCharCodeUntil(code => isNewLine(code) || code === 0);
      const content = this.spanFrom(contentStart);
      this.beginTokenAt(TokenType.InElementComment, start);
      this.endToken({ kind: PartsKind.Comment, first: content, second: true });
      this.skipWhitespace();
      return;
    }
    while (this.peek() !== 0 && !this.peekStr(letters("*/"))) this.advance();
    const content = this.spanFrom(contentStart);
    let spanEnd: usize = this.pos;
    if (this.attemptStr(letters("*/"))) {
      spanEnd = this.pos;
      this.skipWhitespace();
    }
    this.beginTokenAt(TokenType.InElementComment, start);
    this.endTokenAt({ kind: PartsKind.Comment, first: content, second: false }, spanEnd);
  }

  /** The body of the `try` in `_consumeTagOpen`. `openToken` is set to the index of the first token once it exists. */
  consumeTagOpenTokens(this: Pinned<Tokenizer>, start: usize, openToken: Ref<usize | null>): void {
    if (!lexerIsAsciiLetter(this.peek())) throw new ThrownFail(this.error(start));
    this.beginTokenAt(TokenType.TagOpenStart, start);
    const parts = this.consumePrefixAndName(isNameEnd);
    openToken.value = this.endToken(parts);
    this.skipWhitespace();
    for (;;) {
      if (this.options.allowStartTagComments) {
        const commentStart = this.pos;
        if (this.attemptStr(letters("//"))) {
          this.consumeStartTagComment(commentStart, true);
          continue;
        }
        if (this.attemptStr(letters("/*"))) {
          this.consumeStartTagComment(commentStart, false);
          continue;
        }
      }
      if (isAttributeTerminator(this.peek())) break;
      const [name, value] = this.consumeAttribute();
      const text = this.text;
      this.attributes.push(new LexedAttribute(name.of(text), value !== null ? value.of(text) : null));
    }
    const kind = this.attemptCharCode(47) ? TokenType.TagOpenEndVoid : TokenType.TagOpenEnd;
    this.beginToken(kind);
    this.requireCharCode(62);
    this.endToken({ kind: PartsKind.None });
  }

  consumeTagOpen(this: Pinned<Tokenizer>, start: usize): void {
    let openToken: usize | null = null;
    this.attributes.length = 0;
    let result: true | ThrownFail;
    try {
      const ref = new Ref<usize | null>(openToken);
      try {
        this.consumeTagOpenTokens(start, ref);
      } finally {
        openToken = ref.value;
      }
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownFail)) throw e;
      result = e;
    }
    if (!!(result instanceof ThrownFail)) {
      if (result instanceof ThrownFail && result.error.kind === FailKind.Parse) {
        if (openToken !== null) {
          this.tokens.room[openToken] = this.tokens.room[openToken].withKind(TokenType.IncompleteTagOpen);
        } else {
          this.beginTokenAt(TokenType.Text, start);
          this.endToken({ kind: PartsKind.None });
        }
        return;
      }
      if (!(result instanceof ThrownFail)) unreachable();
      const fail: Fail = result.error;
      throw new ThrownFail(fail);
    }
    if (this.options.canSelfClose && this.tokens.length > 0 && this.tokens.room[this.tokens.length - 1].kind === TokenType.TagOpenEndVoid)
      return;
    const parts = openToken !== null ? this.tokens.room[openToken].parts : null;
    if (!(parts !== null && parts.kind === PartsKind.Name)) return;
    const { first: prefix, second: name } = parts;
    const text = this.text;
    const contentType = this.getTagContentType(name.of(text), this.fullNameStack.length !== 0, this.attributes.all());
    // `_handleFullNameStackForTagOpen`
    if (this.fullNameStack.length === 0 || this.isSameName(this.fullNameStack.room[this.fullNameStack.length - 1], [prefix, name]))
      this.fullNameStack.push([prefix, name]);
    if (contentType === ContentType.ParsableData) return;
    // `_consumeRawTextWithTagClose`
    const fullName = Span.new(prefix.len() > 0 ? prefix.start : name.start, name.end);
    this.consumeRawText((contentType as ContentType) === ContentType.EscapableRawText, {
      kind: EndMarkerKind.TagClose,
      value: fullName.of(text),
    });
    this.beginToken(TokenType.TagClose);
    this.requireCharCodeUntil(code => code === 62, 3);
    this.advance();
    this.endToken({ kind: PartsKind.Name, first: prefix, second: name });
    this.handleFullNameStackForTagClose(prefix, name);
  }

  isSameName(this: Pinned<Tokenizer>, a: [Span, Span], b: [Span, Span]): boolean {
    return isSame(a[0].of(this.text), b[0].of(this.text)) && isSame(a[1].of(this.text), b[1].of(this.text));
  }

  handleFullNameStackForTagClose(this: Pinned<Tokenizer>, prefix: Span, name: Span): void {
    "use inline";
    if (this.fullNameStack.length > 0 && this.isSameName(this.fullNameStack.room[this.fullNameStack.length - 1], [prefix, name])) {
      if (this.fullNameStack.length > 0) this.fullNameStack.pop();
    }
  }

  /** Returns the name and the last piece of text in the value. */
  consumeAttribute(this: Pinned<Tokenizer>): [Span, Span | null] {
    const nameStart = this.peek();
    if (nameStart === 39 || nameStart === 34) throw new ThrownFail(this.error(this.pos));
    this.beginToken(TokenType.AttrName);
    let parts: Parts;
    if (nameStart === 91) {
      let openBrackets: i32 = 0;
      parts = this.consumePrefixAndName(code => {
        if (code === 91) openBrackets = (openBrackets + 1) | 0;
        else if (code === 93) openBrackets = (openBrackets - 1) | 0;
        if (openBrackets <= 0) return isNameEnd(code);
        return isNewLine(code);
      });
    } else {
      parts = this.consumePrefixAndName(isNameEnd);
    }
    this.endToken(parts);
    const name = parts.kind === PartsKind.Name ? parts.second : Span.default();
    let value: Span | null = null;
    this.skipWhitespace();
    if (this.attemptCharCode(61)) {
      this.skipWhitespace();
      const quote = this.peek();
      if (quote === 39 || quote === 34) {
        this.consumeQuote(quote);
        const consumeWithInterpolation = this.consumeWithInterpolation(
          TokenType.AttrValueText,
          TokenType.AttrValueInterpolation,
          { kind: EndKind.Quote, value: quote },
          { kind: EndKind.Quote, value: quote },
        );
        this.consumeQuote(quote);
        value = consumeWithInterpolation;
      } else {
        // This is a port of Angular's lexer, which ends the value where a name would end: `a=b=c` becomes
        // `a="b" ="c"`. That's right for Angular templates. Prettier parses HTML and Vue that way too.
        const end: End = this.options.tokenizeAngularBlocks ? { kind: EndKind.Name } : { kind: EndKind.UnquotedValue };
        value = this.consumeWithInterpolation(TokenType.AttrValueText, TokenType.AttrValueInterpolation, end, end);
      }
    }
    this.skipWhitespace();
    return [name, value];
  }

  consumeQuote(this: Pinned<Tokenizer>, quote: u32): void {
    "use inline";
    this.beginToken(TokenType.AttrQuote);
    this.requireCharCode(quote);
    this.endToken({ kind: PartsKind.None });
  }

  consumeTagClose(this: Pinned<Tokenizer>, start: usize): void {
    this.beginTokenAt(TokenType.TagClose, start);
    this.skipWhitespace();
    if (this.options.allowHtmComponentClosingTags && this.attemptCharCode(47)) {
      this.skipWhitespace();
      this.requireCharCode(62);
      this.endToken({ kind: PartsKind.None });
      return;
    }
    const parts = this.consumePrefixAndName(isNameEnd);
    this.skipWhitespace();
    this.requireCharCode(62);
    this.endToken(parts);
    if (parts.kind === PartsKind.Name) {
      const { first: prefix, second: name } = parts;
      this.handleFullNameStackForTagClose(prefix, name);
    }
  }

  /** Returns the last piece of text. */
  consumeWithInterpolation(
    this: Pinned<Tokenizer>,
    textTokenType: TokenType,
    interpolationTokenType: TokenType,
    end: End,
    endInterpolation: End,
  ): Span {
    this.beginToken(textTokenType);
    let textStart: usize = this.pos;
    for (;;) {
      this.skipPlainText(end);
      if (this.isEnd(end)) break;
      const current = this.pos;
      if (this.attemptStr(letters("{{"))) {
        this.endTokenAt({ kind: PartsKind.None }, current);
        this.consumeInterpolation(interpolationTokenType, current, endInterpolation);
        this.beginToken(textTokenType);
        textStart = this.pos;
      } else if (this.peek() === 38) {
        this.endToken({ kind: PartsKind.None });
        this.consumeEntity(textTokenType);
        this.beginToken(textTokenType);
        textStart = this.pos;
      } else {
        this.advance();
      }
    }
    this.endToken({ kind: PartsKind.None });
    return this.spanFrom(textStart);
  }

  consumeInterpolation(this: Pinned<Tokenizer>, kind: TokenType, start: usize, prematureEnd: End): void {
    this.beginTokenAt(kind, start);
    let inQuote: u32 | null = null;
    let inComment: boolean = false;
    while (this.peek() !== 0 && !this.isEnd(prematureEnd)) {
      if (this.isTagStart()) {
        this.endToken({ kind: PartsKind.None });
        return;
      }
      if (inQuote === null) {
        if (this.attemptStr(letters("}}"))) {
          this.endToken({ kind: PartsKind.None });
          return;
        }
        if (this.attemptStr(letters("//"))) inComment = true;
      }
      const char = this.peek();
      this.advance();
      if (char === 92) this.advance();
      else if (inQuote === char) inQuote = null;
      else if (!inComment && inQuote === null && isQuote(char)) inQuote = char;
    }
    this.endToken({ kind: PartsKind.None });
  }
}

/** `text.trim()` */
function trimmed(text: Bytes, span: Span): Span {
  const all = span.of(text);
  const withoutStart = trimJsWhitespaceStart(all);
  const start = (span.start + ((all.length - withoutStart.length) >>> 0)) >>> 0;
  return Span.new(start, (start + (trimJsWhitespaceEnd(withoutStart).length >>> 0)) >>> 0);
}

/** `tokenize`, from `start` on. Returns the tokens and the errors. */
export function tokenize(
  text: Bytes,
  start: usize,
  getTagContentType: (a: Bytes, b: boolean, c: Lasting<LexedAttribute[]>) => ContentType,
  options: Options,
): [Pinned<Vec<Token>>, Pinned<Vec<SyntaxError>>] {
  // A token is typically about ten bytes.
  const tokenizer = pinned(
    new Tokenizer(
      text,
      /* pos */ start,
      getTagContentType,
      options,
      /* current */ null,
      /* expansionCaseStack */ new Vec<TokenType>(),
      /* fullNameStack */ new Vec<[Span, Span]>(),
      /* attributes */ new Vec<LexedAttribute>(),
      /* tokens */ roomy<Token>(0 + Math.trunc(Math.max(text.length - start, 0) / 8)),
      new Vec<SyntaxError>(),
      /* thrown */ [ErrorKind.Other, Span.new(0, 0), false],
    ),
  );
  tokenizer.tokenize();
  // `mergeTextTokens`
  const tokens = pinned(tokenizer.tokens.moved());
  tokens.dedupAt((i, k) => {
    const isMerged =
      tokens.room[k].kind === tokens.room[i].kind &&
      holdsFor(tokens.room[i].kind, kind => kind === TokenType.Text || kind === TokenType.AttrValueText);
    if (isMerged) tokens.room[k] = tokens.room[k].withSpan(tokens.room[k].span.withEnd(tokens.room[i].span.end));
    return isMerged;
  });
  return [tokens, tokenizer.errors.moved()];
}

class ThrownFail {
  constructor(readonly error: Fail) {}
}
