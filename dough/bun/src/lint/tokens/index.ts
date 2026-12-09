"use on demand";
"use among threads";
import { Buf, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isSame, isText, startsWithText, storeWtf8 } from "../../../rust/bytes.ts";
import { Ref, orderOf } from "../../../rust/core.ts";
import { fromU32 } from "../../../rust/integers.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { Vec, isSameList, partitionPoint, pinned, searchBy } from "../../../rust/vec.ts";
import { ch, latin1, subarray } from "dough";
import { decodesNames, scan, scanComments, slice, span } from "../../ahead.ts";
import { containsChar } from "../../bun-core/string/immutable.ts";
import { charAndSize, isWhiteSpaceSingleLine, peekUnicodeEscape } from "../../bun-core/string/index.ts";
import type { Member } from "../ast/decl.ts";
import type { VarDecl } from "../ast/stmt.ts";
import type { TypeNode } from "../ast/ty.ts";
import type { File } from "../runner.ts";
import { Span, type SpannedSpan, spannedSpan } from "../span.ts";
import { type Cow, CowKind } from "../../model/alloc/borrow.ts";
import { splitOffFirst_RawToken, splitOffLast } from "../../model/core/slice.ts";
import { skipTrivia as checkSpansSkipTrivia, skipTriviaBack as spansSkipTriviaBack, tokenEnd } from "../../sema/check/spans.ts";

/**
 * Skips whitespace and comments from `at`. Returns the start of the next token, or the end of the text.
 *
 * `at` must be between tokens: at the end of a node or token, or inside whitespace. Don't use it among a JSX element's
 * children, where whitespace and `//` are text.
 */
export function skipTrivia(text: Bytes, at: u32): u32 {
  return checkSpansSkipTrivia(text, at) >>> 0;
}

/**
 * Skips whitespace and comments backward from `at`. Returns the end of the previous token, or 0.
 *
 * `at` must be between tokens and not among a JSX element's children. Going backward, a `//` comment can only be
 * recognized by scanning its line from the start, and only that line is scanned. So the result is wrong if the line
 * before `at` has a `//` that isn't a comment and isn't in a string that starts on the same line: in a regular
 * expression (`/\/\//`), or in a template that started on an earlier line. `file.tokenBefore(..)` is always right.
 */
export function skipTriviaBack(text: Bytes, at: u32): u32 {
  return spansSkipTriviaBack(text, at) >>> 0;
}

/**
 * Returns the length of the token at the start of `text`. It's 0 only if `text` is empty.
 *
 * It has no context from the preceding text:
 * - A `/` is a `/` or a `/=`, never a regular expression.
 * - A `>` is always its own token, even as the first character of `>=`, `>>` or `>>>=`.
 * - A `<<` is one token, even where it opens two type parameter lists.
 * - A template ends after its first `${`. A `}` is a `}`, not the continuation of a template.
 * - In a JSX tag, the name `a-b` ends at the `-`, and a `\` in a string skips a character.
 */
export function tokenLen(text: Bytes): usize {
  return tokenEnd(text, 0, false);
}

/**
 * Returns the token after `at`, skipping whitespace and comments. Empty at the end of the text.
 *
 * For the punctuation and keywords around a node: the `(` after a callee, the `=` after a pattern, the `,` after an
 * element. The limits of `skipTrivia` and `tokenLen` apply.
 */
export function nextToken(text: Bytes, at: u32): Span {
  "use inline";
  const start = skipTrivia(text, at);
  const len = tokenLen(start <= text.length ? cut(text, start) : NOTHING);
  return Span.new(start, (start + (len >>> 0)) >>> 0);
}

/**
 * ESLint's `token.type`.
 *
 * ESLint's parsers agree on where the tokens are, and on their types except for a few words. A JavaScript file gets
 * espree's types unless `languageOptions.parser` is `@typescript-eslint/parser`. Every other file gets
 * typescript-estree's:
 *
 * | | espree | typescript-estree |
 * | --- | --- | --- |
 * | `let`, `static`, `yield` used as a name: `a.static`, `{ let: 1 }`, `var yield` | `Keyword` | `Identifier` |
 * | the same with `ecmaVersion` 3 or 5 | only `static` is a `Keyword` | |
 * | `a` and `b` in the expression `a.b`, anywhere inside a JSX element: `<i>{a.b}</i>` | `Identifier` | `JsxIdentifier` |
 * | `a` and `b` in `<a:b c:d="">` | `JsxIdentifier` | `Identifier` |
 * | `this` in `<this.a>` | `JsxIdentifier` | `Keyword` |
 *
 * With an oxlint config every file gets the same types, whatever its language: espree's, except for the last row.
 *
 * In both parsers:
 * - A reserved word used as a name is an `Identifier`: `a.if`, `{ default: 1 }`, `class { new() {} }`,
 *   `export { a as default }`, `function (this: T) {}`, `a as const`.
 * - A contextual keyword is always an `Identifier`: `async`, `await`, `of`, `get`, `set`, `as`, `from`, `type`,
 *   `declare`, `readonly`, `abstract`, `namespace`, `any`, `string`, .. In TypeScript `implements`, `interface`,
 *   `private`, `protected`, `public` (and `let`, `static`, `yield`) are a `Keyword` where they act as one.
 * - A JSX attribute's string value is a `JsxText`.
 * - `` `a${ ``, `}b${` and `` }c` `` are one `Template` each.
 * - `</` and `/>` are two tokens each. The `>>` that closes two type argument lists is two tokens.
 */
export const enum TokenKind {
  Boolean,
  Identifier,
  JsxIdentifier,
  JsxText,
  Keyword,
  Null,
  Numeric,
  /** `#a`, including the `#` */
  PrivateIdentifier,
  Punctuator,
  RegularExpression,
  String,
  Template,
  /** `// ..`. In a non-module file, espree and oxc also count `<!-- ..` and, at the start of a line, `--> ..`. */
  Line,
  /** `/* .. * /` */
  Block,
  /** `#!..` on the first line */
  Shebang,
}

export function tokenKindIsComment(self: TokenKind): boolean {
  "use inline";
  if (self === TokenKind.Line || self === TokenKind.Block || self === TokenKind.Shebang) return true;
  return false;
}

export class RawToken implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
    readonly kind: TokenKind,
  ) {}

  span(): Span {
    return Span.new(this.start, this.end);
  }
}

/** A file's tokens and comments, each in source order and each computed on first use. */
export class TokenStore implements Value {
  constructor(
    public tokens: Pinned<Vec<RawToken>> | null,
    public comments: Pinned<Vec<RawToken>> | null,
  ) {}

  static default(): TokenStore {
    return new TokenStore(null, null);
  }
}

/** A token or a comment. */
export class TokensToken implements Value {
  constructor(
    readonly file: File,
    readonly raw: RawToken,
  ) {}

  span(): Span {
    return this.raw.span();
  }

  /** The source text. A comment includes its delimiters. */
  text(): Bytes {
    "use inline";
    return slice(this.file, this.span());
  }

  /** ESLint's `comment.value`: the comment's text without its delimiters. */
  commentValue(): Bytes {
    return slice(this.file, this.commentValueSpan());
  }

  /** The span of `Token.commentValue`, like oxc's `Comment.content_span`. */
  commentValueSpan(): Span {
    switch (this.raw.kind) {
      case TokenKind.Block:
        return this.span().shrink(2, 2);
      case TokenKind.Line:
        if (startsWithText(this.text(), "<!--")) return this.span().shrink(4, 0);
        if (startsWithText(this.text(), "-->")) return this.span().shrink(3, 0);
        return this.span().shrink(2, 0);
      case TokenKind.Shebang:
        return this.span().shrink(2, 0);
      default:
        return this.span();
    }
  }

  /**
   * ESLint's `token.value` minus espree's decoding: the source text, except that a comment loses its delimiters and
   * a private identifier its `#`.
   *
   * espree (but not typescript-estree) decodes two things that stay verbatim here:
   * - Escape sequences in a name: the value of `a\u0062` is `ab`. oxlint does this too. Use
   *   `Token.decodedValue` or `Token.hasSameValue` for that.
   * - Text between JSX tags (not an attribute's string): the value of `&amp;` is `&`, and a `\r\n` becomes `\n`.
   *   Nothing here does that.
   */
  value(): Bytes {
    if (this.raw.kind === TokenKind.PrivateIdentifier) return slice(this.file, this.span().shrink(1, 0));
    return this.commentValue();
  }

  /**
   * True if espree or oxlint would decode escape sequences in this token: the file uses one of those parsers, the
   * token is a name, and it contains a `\`.
   */
  hasDecodedValue(): boolean {
    const kind = this.raw.kind;
    let holds: boolean;
    switch (kind) {
      case TokenKind.Identifier:
      case TokenKind.Keyword:
      case TokenKind.PrivateIdentifier:
      case TokenKind.Boolean:
      case TokenKind.Null:
        holds = true;
        break;
      default:
        holds = false;
    }
    return holds && containsChar(this.text(), ch("\\")) && decodesNames(this.file);
  }

  /** `Token.value`, with `\u0061` and `\u{61}` in a name decoded where espree and oxlint decode them. */
  decodedValue(): Cow<Bytes, Pinned<Buf>> {
    if (!this.hasDecodedValue()) return { kind: CowKind.Borrowed, value: this.value() };
    const decoded = pinned(new Buf(this.value().length));
    const contents = this.value();
    let at: usize = 0;
    const next = (): u32 | null => {
      const at2 = at;
      if (at2 >= contents.length) return null;
      let c: i32;
      let size: usize;
      if (contents[at2] === ch("\\")) {
        const unicodeEscape = peekUnicodeEscape(contents, at) ?? [92, 1];
        c = unicodeEscape[0];
        size = unicodeEscape[1];
      } else {
        const andSize = charAndSize(contents, at);
        c = andSize[0];
        size = andSize[1];
      }
      at += Math.max(size, 1);
      return c >>> 0;
    };
    for (let c = next(); c !== null; c = next()) {
      const c2 = fromU32(c) ?? 65533;
      const room = zeros(4);
      const length = storeWtf8(room, c2);
      decoded.addText(latin1(room.subarray(0, length)));
    }
    return { kind: CowKind.Owned, value: decoded };
  }

  /** ESLint's `a.value === b.value`, without allocating. (But see `Token.value` for JSX text.) */
  hasSameValue(other: TokensToken): boolean {
    if (this.hasDecodedValue() || other.hasDecodedValue()) {
      const contents = this.value();
      let at: usize = 0;
      const next = (): u32 | null => {
        const at2 = at;
        if (at2 >= contents.length) return null;
        let c: i32;
        let size: usize;
        if (contents[at2] === ch("\\")) {
          const unicodeEscape = peekUnicodeEscape(contents, at) ?? [92, 1];
          c = unicodeEscape[0];
          size = unicodeEscape[1];
        } else {
          const andSize = charAndSize(contents, at);
          c = andSize[0];
          size = andSize[1];
        }
        at += Math.max(size, 1);
        return c >>> 0;
      };
      const bytes = other.value();
      let at2: usize = 0;
      const next2 = (): u32 | null => {
        const at = at2;
        if (at >= bytes.length) return null;
        let c: i32;
        let size: usize;
        if (bytes[at] === ch("\\")) {
          const unicodeEscape = peekUnicodeEscape(bytes, at2) ?? [92, 1];
          c = unicodeEscape[0];
          size = unicodeEscape[1];
        } else {
          const andSize = charAndSize(bytes, at2);
          c = andSize[0];
          size = andSize[1];
        }
        at2 += Math.max(size, 1);
        return c >>> 0;
      };
      const all = pinned(new Vec<u32>());
      for (let item = next(); item !== null; item = next()) all.push(item);
      const vec = pinned(new Vec<u32>());
      for (let item = next2(); item !== null; item = next2()) vec.push(item);
      return isSameList<u32>(all.all(), vec.all(), (x, y) => x === y);
    }
    return isSame(this.value(), other.value());
  }

  /** True if the source text is `text`. */
  is(text: string): boolean {
    "use inline";
    return isText(this.text(), text);
  }

  /** True if this is the punctuator `text`. */
  isPunctuator(text: string): boolean {
    return this.raw.kind === TokenKind.Punctuator && this.is(text);
  }

  /** True if this is the keyword `text`. */
  isKeyword(text: string): boolean {
    return this.raw.kind === TokenKind.Keyword && this.is(text);
  }

  isComment(): boolean {
    return tokenKindIsComment(this.raw.kind);
  }

  eq(other: TokensToken): boolean {
    "use inline";
    return this.raw.start === other.raw.start && this.raw.end === other.raw.end;
  }

  spannedSpan(): Span {
    return this.span();
  }
}

/** A run of consecutive tokens in a file. `Tokens.withComments` adds the comments among them. */
export class Tokens implements Value {
  constructor(
    public file: File,
    public tokens: Lasting<RawToken[]>,
    /** Empty unless comments are included. */
    public comments: Lasting<RawToken[]>,
    /** The text range `tokens` was selected by. `withComments` selects the comments by it too. */
    public within: Span,
    /** Nearest first, as `tokensBefore` returns them. */
    public isReversed: boolean,
  ) {}

  moved(): Tokens {
    return new Tokens(this.file, this.tokens, this.comments, this.within, this.isReversed);
  }

  become(this: Pinned<Tokens>, other: Tokens): void {
    this.file = other.file;
    this.tokens = other.tokens;
    this.comments = other.comments;
    this.within = other.within;
    this.isReversed = other.isReversed;
  }

  copy(): Tokens {
    return new Tokens(this.file, this.tokens, this.comments, this.within, this.isReversed);
  }

  /** ESLint's `{ includeComments: true }`. Call it before taking anything from the iterator. */
  withComments(this: Pinned<Tokens>): Tokens {
    "use inline";
    const self = pinned(this.copy());
    self.comments = within(rawComments(self.file), self.within);
    return self.copy();
  }

  front(this: Pinned<Tokens>): RawToken | null {
    let rawToken: RawToken | null;
    done: {
      if (this.tokens.length > 0 && this.comments.length > 0) {
        const token = this.tokens[0];
        const comment = this.comments[0];
        if (comment.start < token.start) {
          const ref = new Ref<Lasting<RawToken[]>>(this.comments);
          const result = splitOffFirst_RawToken(ref);
          this.comments = ref.value;
          rawToken = result;
          break done;
        }
      }
      if (this.tokens.length > 0) {
        const ref = new Ref<Lasting<RawToken[]>>(this.tokens);
        const result = splitOffFirst_RawToken(ref);
        this.tokens = ref.value;
        rawToken = result;
      } else {
        const ref = new Ref<Lasting<RawToken[]>>(this.comments);
        const result = splitOffFirst_RawToken(ref);
        this.comments = ref.value;
        rawToken = result;
      }
    }
    return rawToken;
  }

  back(this: Pinned<Tokens>): RawToken | null {
    let rawToken: RawToken | null;
    done: {
      if (this.tokens.length > 0 && this.comments.length > 0) {
        const token = this.tokens[this.tokens.length - 1];
        const comment = this.comments[this.comments.length - 1];
        if (comment.start > token.start) {
          const ref = new Ref<Lasting<RawToken[]>>(this.comments);
          const result = splitOffLast(ref);
          this.comments = ref.value;
          rawToken = result;
          break done;
        }
      }
      if (this.tokens.length > 0) {
        const ref = new Ref<Lasting<RawToken[]>>(this.tokens);
        const result = splitOffLast(ref);
        this.tokens = ref.value;
        rawToken = result;
      } else {
        const ref = new Ref<Lasting<RawToken[]>>(this.comments);
        const result = splitOffLast(ref);
        this.comments = ref.value;
        rawToken = result;
      }
    }
    return rawToken;
  }

  next(this: Pinned<Tokens>): TokensToken | null {
    "use inline";
    const raw = this.isReversed ? this.back() : this.front();
    if (raw === null) return null;
    return new TokensToken(this.file, raw);
  }

  sizeHint(this: Pinned<Tokens>): [usize, usize | null] {
    "use inline";
    const len = this.tokens.length + this.comments.length;
    return [len, len];
  }

  nextBack(this: Pinned<Tokens>): TokensToken | null {
    "use inline";
    const raw = this.isReversed ? this.front() : this.back();
    if (raw === null) return null;
    return new TokensToken(this.file, raw);
  }
}

/** Returns the tokens of `all` that are entirely inside `span`. */
function within(all: Lasting<RawToken[]>, span: Span): Lasting<RawToken[]> {
  const first = partitionPoint(all, 0, all.length, token => token.start < span.start);
  const count = partitionPoint(all, first, all.length, token => token.end <= span.end);
  return subarray(all, first, first + count);
}

/** Returns the token of `all` that contains `offset`. */
function containing(all: Lasting<RawToken[]>, offset: u32): RawToken | null {
  const after = partitionPoint(all, 0, all.length, token => token.start <= offset);
  if (after < 1) return null;
  const at = after - 1;
  return at < all.length && offset < all[at].end ? all[at] : null;
}

/** True if `text`, which is next to a comment, is all whitespace. */
function isWhitespace(text: Bytes): boolean {
  let at: usize = 0;
  for (;;) {
    if (at >= text.length) break;
    const byte = text[at];
    const andSize = charAndSize(text, at);
    let x: usize;
    if (byte <= ch(" ")) {
      x = 1;
    } else if (andSize[0] === 8232 || andSize[0] === 8233) {
      const size = andSize[1];
      x = size;
    } else {
      if (!(andSize[0] >= 128)) return false;
      const [c, size] = andSize;
      if (!isWhiteSpaceSingleLine(c)) return false;
      x = size;
    }
    at += x;
  }
  return true;
}

function rawTokens(self: File): Lasting<RawToken[]> {
  self.lazy.tokens ??= TokenStore.default();
  const store = self.lazy.tokens;
  if (store.tokens === null) {
    const [tokens, comments]: [Pinned<Vec<RawToken>>, Pinned<Vec<RawToken>>] = scan(self);
    // Already set if the comments were requested first.
    let x: true | ThrownVecRawToken;
    if (store.comments === null) {
      store.comments = comments;
      x = true;
    } else {
      x = new ThrownVecRawToken(comments);
    }
    store.tokens = tokens;
  }
  return store.tokens.all();
}

function rawComments(self: File): Lasting<RawToken[]> {
  self.lazy.tokens ??= TokenStore.default();
  const store = self.lazy.tokens;
  const comments = store.comments;
  if (comments !== null) return comments.all();
  const comments2 = scanComments(self);
  if (comments2 !== null) {
    store.comments ??= comments2 as Pinned<Vec<RawToken>> | null;
    return store.comments!.all();
  }
  rawTokens(self);
  const storeComments = store.comments;
  return storeComments !== null ? storeComments.all() : [];
}

function fileToken(self: File, raw: RawToken | null): TokensToken | null {
  return raw !== null ? new TokensToken(self, raw) : null;
}

function fileTokensWithin(self: File, span: Span, isReversed: boolean): Tokens {
  "use inline";
  return new Tokens(/* file */ self, within(rawTokens(self), span), /* comments */ [], /* within */ span, isReversed);
}

/** All tokens in the file. */
export function tokens(self: File): Tokens {
  "use inline";
  return new Tokens(/* file */ self, rawTokens(self), /* comments */ [], /* within */ span(self), /* isReversed */ false);
}

/** A node's tokens. */
export function tokensIn<U extends SpannedSpan>(self: File, at: U): Tokens {
  return fileTokensWithin(self, spannedSpan(at), false);
}

/** A node's tokens. */
export function tokensIn_DeclMember(self: File, at: Member): Tokens {
  return fileTokensWithin(self, at.span(), false);
}

/** The tokens after a node, a token or a comment, to the end of the file. */
export function tokensAfter<U extends { span(): Span }>(self: File, at: U): Tokens {
  "use inline";
  return fileTokensWithin(self, Span.new(at.span().end, span(self).end), false);
}

/** The tokens before a node, a token or a comment, **nearest first**. */
export function tokensBefore<U extends SpannedSpan>(self: File, at: U): Tokens {
  "use inline";
  return fileTokensWithin(self, Span.before(0, spannedSpan(at)), true);
}

/** The tokens before a node, a token or a comment, **nearest first**. */
export function tokensBefore2<U extends { span(): Span }>(self: File, at: U): Tokens {
  return fileTokensWithin(self, Span.before(0, at.span()), true);
}

/** The tokens between the end of `a` and the start of `b`. */
export function tokensBetween2<U extends { span(): Span }>(self: File, a: U, b: U): Tokens {
  "use inline";
  return fileTokensWithin(self, a.span().between(b.span()), false);
}

/** The tokens between the end of `a` and the start of `b`. */
export function tokensBetween<U extends { span(): Span }, V extends { span(): Span }>(self: File, a: U, b: V): Tokens {
  return fileTokensWithin(self, a.span().between(b.span()), false);
}

/** A node's first token. */
export function firstToken<U extends { span(): Span }>(self: File, at: U): TokensToken | null {
  const tokens = rawTokens(self);
  const span = at.span();
  const at2 = partitionPoint(tokens, 0, tokens.length, token => token.start < span.start);
  const first = at2 < tokens.length ? tokens[at2] : null;
  return fileToken(self, first !== null && first.end <= span.end ? first : null);
}

/** A node's first token. */
export function firstToken_SpanSpan(self: File, at: Span): TokensToken | null {
  const tokens = rawTokens(self);
  const span = at.span();
  const at2 = partitionPoint(tokens, 0, tokens.length, token => token.start < span.start);
  const first = at2 < tokens.length ? tokens[at2] : null;
  return fileToken(self, first !== null && first.end <= span.end ? first : null);
}

/** A node's last token. */
export function lastToken<U extends { span(): Span }>(self: File, at: U): TokensToken | null {
  const tokens = rawTokens(self);
  const span = at.span();
  const after = partitionPoint(tokens, 0, tokens.length, token => token.end <= span.end);
  let last: RawToken | null;
  if (after >= 1) {
    const at = after - 1;
    last = at < tokens.length ? tokens[at] : null;
  } else {
    last = null;
  }
  return fileToken(self, last !== null && last.start >= span.start ? last : null);
}

/** A node's last token. */
export function lastToken_SpanSpan(self: File, at: Span): TokensToken | null {
  const tokens = rawTokens(self);
  const span = at.span();
  const after = partitionPoint(tokens, 0, tokens.length, token => token.end <= span.end);
  let last: RawToken | null;
  if (after >= 1) {
    const at = after - 1;
    last = at < tokens.length ? tokens[at] : null;
  } else {
    last = null;
  }
  return fileToken(self, last !== null && last.start >= span.start ? last : null);
}

/** The token before a node, a token or a comment. */
export function tokenBefore<U extends { span(): Span }>(self: File, at: U): TokensToken | null {
  const tokens = rawTokens(self);
  const start = at.span().start;
  const after = partitionPoint(tokens, 0, tokens.length, token => token.end <= start);
  let raw: RawToken | null;
  if (after >= 1) {
    const at = after - 1;
    raw = at < tokens.length ? tokens[at] : null;
  } else {
    raw = null;
  }
  return fileToken(self, raw);
}

/** The token after a node, a token or a comment. */
export function tokenAfter<U extends { span(): Span }>(self: File, at: U): TokensToken | null {
  const tokens = rawTokens(self);
  const end = at.span().end;
  const at2 = partitionPoint(tokens, 0, tokens.length, token => token.start < end);
  return fileToken(self, at2 < tokens.length ? tokens[at2] : null);
}

/** The token that starts at `offset`. */
export function tokenAt(self: File, offset: u32): TokensToken | null {
  const tokens = rawTokens(self);
  const at = searchBy(tokens, x => orderOf(x.start, offset));
  if (!!(at instanceof ThrownUsize)) return null;
  return fileToken(self, at < tokens.length ? tokens[at] : null);
}

/** The token that contains `offset` (`start <= offset < end`). `null` between tokens. */
function tokenContaining(self: File, offset: u32): TokensToken | null {
  "use inline";
  return fileToken(self, containing(rawTokens(self), offset));
}

/** The comment that contains `offset`. */
export function commentContaining(self: File, offset: u32): TokensToken | null {
  "use inline";
  return fileToken(self, containing(rawComments(self), offset));
}

/** The token or comment that contains `offset`. `null` in whitespace. */
export function tokenOrCommentContaining(self: File, offset: u32): TokensToken | null {
  return commentContaining(self, offset) ?? tokenContaining(self, offset);
}

function commentsWithin(self: File, span: Span): Tokens {
  "use inline";
  return new Tokens(/* file */ self, /* tokens */ [], within(rawComments(self), span), /* within */ span, /* isReversed */ false);
}

/** All comments in the file. A `#!` line comes first. */
export function comments(self: File): Tokens {
  return commentsWithin(self, span(self));
}

/** The comments inside a node. */
export function commentsIn<U extends { span(): Span }>(self: File, at: U): Tokens {
  return commentsWithin(self, at.span());
}

/** The comments inside a node. */
export function commentsIn_StmtVarDecl(self: File, at: VarDecl): Tokens {
  return commentsWithin(self, at.span());
}

/** The comments between the end of `a` and the start of `b`. */
export function commentsBetween(self: File, a: Span, b: Span): Tokens {
  "use inline";
  return commentsWithin(self, a.span().between(b.span()));
}

/** True if there's a comment between the end of `a` and the start of `b`. */
export function commentsExistBetween<U extends { span(): Span }>(self: File, a: Span, b: U): boolean {
  const comments = rawComments(self);
  const between = a.span().between(b.span());
  const at = partitionPoint(comments, 0, comments.length, comment => comment.start < between.start);
  const first = at < comments.length ? comments[at] : null;
  return first !== null && first.end <= between.end;
}

/** True if there's a comment between the end of `a` and the start of `b`. */
export function commentsExistBetween2<U extends { span(): Span }>(self: File, a: TokensToken, b: U): boolean {
  const comments = rawComments(self);
  const between = a.span().between(b.span());
  const at = partitionPoint(comments, 0, comments.length, comment => comment.start < between.start);
  const first = at < comments.length ? comments[at] : null;
  return first !== null && first.end <= between.end;
}

/** The comments directly before a node, a token or a comment, that is, after the preceding token. In source order. */
export function commentsBefore<U extends SpannedSpan>(self: File, at: U): Tokens {
  return commentsEndingBefore(self, spannedSpan(at).start);
}

/** The comments directly before a node, a token or a comment, that is, after the preceding token. In source order. */
export function commentsBefore_TyTypeNode(self: File, at: TypeNode): Tokens {
  return commentsEndingBefore(self, at.span().start);
}

function commentsEndingBefore(self: File, end: u32): Tokens {
  const comments = rawComments(self);
  const after = partitionPoint(comments, 0, comments.length, comment => comment.end <= end);
  let first: usize = after;
  let start: u32 = end;
  while (first >= 1) {
    const at = first - 1;
    const comment: RawToken | null = at < comments.length ? comments[at] : null;
    if (comment === null) break;
    if (!isWhitespace(slice(self, Span.after(comment.span(), start)))) break;
    first -= 1;
    start = comment.start;
  }
  return new Tokens(
    /* file */ self,
    /* tokens */ [],
    subarray(comments, first, after),
    /* within */ Span.new(start, end),
    /* isReversed */ false,
  );
}

/** The comments directly after a node, a token or a comment, that is, before the next token. */
export function commentsAfter<U extends { span(): Span }>(self: File, at: U): Tokens {
  return commentsStartingAfter(self, at.span().end);
}

/** The comments directly after a node, a token or a comment, that is, before the next token. */
export function commentsAfter_TyTypeNode(self: File, at: TypeNode): Tokens {
  return commentsStartingAfter(self, at.span().end);
}

function commentsStartingAfter(self: File, start: u32): Tokens {
  const comments = rawComments(self);
  const first = partitionPoint(comments, 0, comments.length, comment => comment.start < start);
  let after: usize = first;
  let end: u32 = start;
  for (;;) {
    if (after >= comments.length) break;
    const comment = comments[after];
    if (!isWhitespace(slice(self, Span.before(end, comment.span())))) break;
    after += 1;
    end = comment.end;
  }
  return new Tokens(
    /* file */ self,
    /* tokens */ [],
    subarray(comments, first, after),
    /* within */ Span.new(start, end),
    /* isReversed */ false,
  );
}

/**
 * ESLint's `isSpaceBetween`: true if there's whitespace between `a` and `b`, in either order, outside tokens and
 * comments. Whitespace in a `JsxText` doesn't count. False if they overlap.
 */
export function isSpaceBetween(self: File, a: TokensToken, b: TokensToken): boolean {
  const a2 = a.span();
  const b2 = b.span();
  let first: Span;
  let second: Span;
  if (a2.end <= b2.start) {
    first = a2;
    second = b2;
  } else {
    first = b2;
    second = a2;
  }
  let at: u32 = first.end;
  const iterator = pinned(tokensBetween2(self, first, second).withComments());
  for (let token: TokensToken | null = iterator.next(); token !== null; token = iterator.next()) {
    if (token.raw.start > at) return true;
    at = token.raw.end;
  }
  return second.start > at;
}

class ThrownVecRawToken {
  constructor(readonly error: Pinned<Vec<RawToken>>) {}
}
