"use on demand";
"use among threads";
import { Buf, stripPrefix, stripSuffix } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  cut,
  endsWithText,
  isAsciiBlank,
  isAsciiDigit,
  isAsciiHexDigit,
  isAsciiLetter,
  isText,
  lower,
  startsWithText,
} from "../../../rust/bytes.ts";
import { Ref, isSomeAnd } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { allFrom, anyFrom, lastPositionFrom, positionFrom } from "../../../rust/lists.ts";
import { Ptr } from "../../../rust/pointers.ts";
import { mappedBytes } from "../../../rust/rare.ts";
import { Vec, pinned, roomy, vecCopied, vecOf } from "../../../rust/vec.ts";
import { ch, letters, subarray, u64 } from "dough";
import {
  containsChar,
  immutableLastIndexOfChar,
  indexOfAny,
  indexOfCharPos,
  indexOfCharUsize,
  isRegexpWordByte,
} from "../../bun-core/string/immutable.ts";
import { trimJsWhitespace, trimJsWhitespaceEnd } from "../../bun-core/string/immutable/whitespace.ts";
import { Parser as FormatCssParser } from "./index.ts";
import { ThrownRejected } from "../records.ts";
import { Message, SyntaxError, ThrownSyntaxErrorSyntaxError, rejectionNote, rejectionReason } from "../syntax-error.ts";
import { byteSetFind, indexOfFrom, leadingWhiteSpaceLen, newByteSet } from "../text.ts";

class ToRejectionOfTokenizer extends Ptr<SyntaxError> {
  constructor(private readonly it: Pinned<Tokenizer>) {
    super();
  }

  get(): SyntaxError {
    return this.it.rejection;
  }

  set(x: SyntaxError): void {
    this.it.rejection = x;
  }
}

function equalsTokenKind(tokenKind: TokenKind, tokenKind2: TokenKind): boolean {
  switch (tokenKind.kind) {
    case TokenKindTag.Space:
      return tokenKind2.kind === TokenKindTag.Space;
    case TokenKindTag.Control:
      return tokenKind2.kind === TokenKindTag.Control && tokenKind.value === tokenKind2.value;
    case TokenKindTag.Brackets:
      return tokenKind2.kind === TokenKindTag.Brackets;
    case TokenKindTag.String:
      return tokenKind2.kind === TokenKindTag.String;
    case TokenKindTag.AtWord:
      return tokenKind2.kind === TokenKindTag.AtWord;
    case TokenKindTag.Word:
      return tokenKind2.kind === TokenKindTag.Word;
    case TokenKindTag.Comment:
      return tokenKind2.kind === TokenKindTag.Comment;
  }
}

/** A range of the text. */
export class Range implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
  ) {}

  withEnd(value: u32): Range {
    "use inline";
    return new Range(this.start, value);
  }

  withStart(value: u32): Range {
    "use inline";
    return new Range(value, this.end);
  }

  static default(): Range {
    return new Range(0, 0);
  }

  static new(start: u32, end: u32): Range {
    return new Range(start, end);
  }

  isEmpty(): boolean {
    return this.start >= this.end;
  }

  of(text: Bytes): Bytes {
    "use inline";
    return this.start <= this.end && this.end <= text.length ? cut(text, this.start, this.end) : NOTHING;
  }
}

/**
 * The text, plus strings that aren't substrings of it. Those exist because `postcss-less` drops some tokens and uses
 * others twice. A range that starts past the end of the text points into `extra`.
 */
class Texts implements Value {
  constructor(
    readonly css: Bytes,
    readonly extra: Inline<Pinned<Buf>>,
    /** Consecutive tokens in a list are also adjacent in the text. Only `postcss-less` moves tokens around. */
    readonly isInOrder: boolean,
  ) {}

  of(this: Pinned<Texts>, range: Range): Bytes {
    return textOfRange(range, this.css, this.extra.bytes());
  }

  /** `a + b` */
  join(this: Pinned<Texts>, a: Range, b: Range): Range {
    "use inline";
    if (a.isEmpty()) return b;
    if (b.isEmpty()) return a;
    if (a.end === b.start) return Range.new(a.start, b.end);
    return this.joinNonAdjacent(a, b);
  }

  /** `a + b`, for non-empty ranges that aren't adjacent. */
  joinNonAdjacent(this: Pinned<Texts>, a: Range, b: Range): Range {
    const offset = extraStart(this.css);
    // If `a` is the last thing added to `extra`, extend it in place.
    let start: usize;
    let parts: Lasting<Range[]>;
    done: {
      if (a.start >= offset) {
        const start2 = a.start - offset;
        if (a.end - offset === this.extra.length) {
          start = start2;
          parts = [b];
          break done;
        }
      }
      start = this.extra.length;
      parts = [a, b];
    }
    for (const range of parts) {
      const start = extraStart(this.css);
      if (range.start >= start) {
        const from = range.start - start;
        this.extra.addFromWithin(from, range.end - extraStart(this.css));
      } else {
        this.extra.add(range.of(this.css));
      }
    }
    return Range.new((offset + start) >>> 0, (offset + this.extra.length) >>> 0);
  }

  /** Returns a range with the concatenated texts of `tokens`. */
  rangeOf(this: Pinned<Texts>, tokens: Lasting<Token[]>): Range {
    if (tokens.length >= 2) {
      const first = tokens[0];
      const last = tokens[tokens.length - 1];
      if (this.isInOrder) return Range.new(first.range.start, last.range.end);
    }
    let sum = Range.default();
    for (const token of tokens) sum = this.join(sum, token.range);
    return sum;
  }

  spacesAndCommentsFromEnd(this: Pinned<Texts>, tokens: Pinned<Vec<Token>>): Range {
    const all = tokens.all();
    const lastPosition = lastPositionFrom(0, all.length, i => !all[i].isSpaceOrComment());
    const keep = lastPosition !== null ? lastPosition + 1 : 0;
    const range = this.rangeOf(subarray(tokens.room, keep, tokens.length));
    tokens.truncate(keep);
    return range;
  }
}

/**
 * The offset where `extra`'s ranges start. The gap of one keeps a range that ends at the end of the text from looking
 * adjacent to one in `extra`.
 */
function extraStart(css: Bytes): usize {
  return css.length + 1;
}

/** Returns the text of `range`, which points into `css` or `extra`. */
export function textOfRange(range: Range, css: Bytes, extra: Bytes): Bytes {
  const start = extraStart(css);
  if (range.start >= start) {
    const rangeStart = range.start - start;
    const to = range.end - extraStart(css);
    return rangeStart <= to && to <= extra.length ? cut(extra, rangeStart, to) : NOTHING;
  }
  return range.of(css);
}

const enum TokenKindTag {
  Space,
  /** ``, ``, `{`, `}`, `:`, `;`, `(`, `)` */
  Control,
  Brackets,
  String,
  AtWord,
  Word,
  Comment,
}
type TokenKind =
  | { readonly kind: TokenKindTag.Space }
  | { readonly kind: TokenKindTag.Control; readonly value: u8 }
  | { readonly kind: TokenKindTag.Brackets }
  | { readonly kind: TokenKindTag.String }
  | { readonly kind: TokenKindTag.AtWord }
  | { readonly kind: TokenKindTag.Word }
  | { readonly kind: TokenKindTag.Comment };

class Token implements Value {
  constructor(
    readonly kind: TokenKind,
    /** `token[1]` */
    readonly range: Range,
    /**
     * `token[2]`, the start offset. It differs from `range.start` once `postcss-less` has restarted its tokenizer on
     * the rest of the text.
     */
    readonly start: u32,
    /** `token[3]`, roughly the offset of its last character. */
    readonly last: u32 | null,
    /** `token[4] === "inline"` */
    readonly inline: boolean,
  ) {}

  withKind(value: TokenKind): Token {
    "use inline";
    return new Token(/* kind */ value, this.range, this.start, this.last, this.inline);
  }

  withRange(value: Range): Token {
    "use inline";
    return new Token(this.kind, /* range */ value, this.start, this.last, this.inline);
  }

  is(control: u8): boolean {
    return equalsTokenKind(this.kind, { kind: TokenKindTag.Control, value: control });
  }

  isSpaceOrComment(): boolean {
    "use inline";
    const kind = this.kind;
    if (kind.kind === TokenKindTag.Space || kind.kind === TokenKindTag.Comment) return true;
    return false;
  }

  /** `token[3] || token[2]`. A space has no position. */
  lastPosition(): u32 | null {
    "use inline";
    if (this.kind.kind === TokenKindTag.Space) return null;
    return this.last ?? this.start;
  }
}

class Tokenizer implements Value {
  constructor(
    readonly css: Bytes,
    readonly syntax: FormatCssParser,
    /** Why the tokenizer or the parser rejected the text. */
    public rejection: SyntaxError,
    public pos: usize,
    /** Subtracted from an offset to get the offset that `postcss` reports. */
    public shift: usize,
    /** Words that no `(` has consumed yet. */
    readonly buffer: Inline<Pinned<Vec<Range>>>,
    /** Tokens pushed back with `back`. `null` is a pushed-back `undefined`. */
    readonly returned: Inline<Pinned<Vec<Token | null>>>,
    public lastBadParen: usize | null,
    /** Cached offset of the first `)` after the last `(` examined. The outer `null` means it isn't known. */
    public nextClose: usize | null | undefined,
  ) {}

  endOfFile(this: Pinned<Tokenizer>): boolean {
    "use inline";
    return this.returned.length === 0 && this.pos >= this.css.length;
  }

  back(this: Pinned<Tokenizer>, token: Token | null): void {
    this.returned.push(token);
  }

  /** Returns the offset of the next unescaped `byte`, a quote or a `)`, after `from`. */
  findUnescaped(this: Pinned<Tokenizer>, byte: u8, from: usize): usize | null {
    let next: usize = from;
    for (;;) {
      const x = indexOfCharPos(this.css, byte, next + 1);
      if (x === null) return null;
      next = x;
      const all = this.css;
      let count = 0;
      for (let i = next - 1; i >= 0; i--) {
        if (all[i] !== ch("\\")) break;
        count++;
      }
      if (count % 2 === 0) return next;
    }
  }

  /** `interpolation` in `postcss-scss`. `next` is the offset of the `#`. Returns the offset of the `}`. */
  interpolation(this: Pinned<Tokenizer>, next: usize): usize | ThrownRejected {
    const start = next >>> 0;
    let deep: i32 = 1;
    let stringQuote: u8 | null = null;
    let stringEscaped: boolean = false;
    while (deep > 0) {
      next++;
      const at = next;
      if (at >= this.css.length) {
        rejectionNote(new ToRejectionOfTokenizer(this), Message.UnclosedInterpolation, start);
        return new ThrownRejected(true);
      }
      const code = this.css[at];
      if (stringQuote !== null) {
        if (!stringEscaped && code === stringQuote) stringQuote = null;
        else if (code === ch("\\")) stringEscaped = !stringEscaped;
        else stringEscaped = false;
      } else if (code === 39 || code === 34) {
        stringQuote = code as u8 | null;
      } else if (code === ch("}")) {
        deep = (deep - 1) | 0;
      } else {
        if (code === ch("#")) {
          const at = next + 1;
          if (at < this.css.length && this.css[at] === ch("{")) deep = (deep + 1) | 0;
        }
      }
    }
    return next;
  }

  nextToken(this: Pinned<Tokenizer>, ignoreUnclosed: boolean): Token | null | ThrownRejected {
    const token = this.returned.length > 0 ? this.returned.pop() : undefined;
    if (token !== undefined) return token;
    const { css, pos } = this;
    if (pos >= css.length) return null;
    const code = css[pos];
    // Most tokens are whitespace, punctuation or words, so those are handled here.
    let kind: TokenKind;
    let next: usize;
    switch (code) {
      case 10:
      case ch(" "):
      case 9:
      case 13:
      case 12: {
        let end: usize = pos + 1;
        for (;;) {
          if (!(end < css.length && isAsciiBlank(css[end]))) break;
          end++;
        }
        kind = { kind: TokenKindTag.Space };
        next = end - 1;
        break;
      }
      case ch("["):
      case ch("]"):
      case ch("{"):
      case ch("}"):
      case ch(":"):
      case ch(";"):
      case ch(")"):
        kind = { kind: TokenKindTag.Control, value: code };
        next = pos;
        break;
      case ch(","):
      case ch("("):
      case ch("'"):
      case ch('"'):
      case ch("@"):
      case ch("\\"):
      case ch("#"):
      case ch("/"): {
        const result = this.nextSpecialToken(code, ignoreUnclosed);
        if (result instanceof ThrownRejected) return result;
        return result;
      }
      default:
        kind = { kind: TokenKindTag.Word };
        next = this.endOfWord(pos) - 1;
    }
    return this.token(kind, pos, next, false);
  }

  /** Returns the end of the word that starts at `pos`. */
  endOfWord(this: Pinned<Tokenizer>, pos: usize): usize {
    const css = this.css;
    const set = this.syntax === FormatCssParser.Scss ? SCSS_WORD_END : WORD_END;
    let end: usize = pos + 1;
    for (;;) {
      const at = byteSetFind(set, css, end);
      if (at === null) {
        end = css.length;
      } else {
        end = at;
        if (css[end] === ch("/")) {
          const at = end + 1;
          if (!(at < css.length && css[at] === ch("*"))) {
            end++;
            continue;
          }
        }
      }
      break;
    }
    this.buffer.push(Range.new(pos >>> 0, end >>> 0));
    return end;
  }

  /** Makes the token from `pos` through `next`, its last character, and moves the tokenizer past it. */
  token(this: Pinned<Tokenizer>, kind: TokenKind, pos: usize, next: usize, inline: boolean): Token {
    this.pos = next + 1;
    const start = (pos - this.shift) >>> 0;
    // `postcss-scss` reports this for a comma.
    const last =
      kind.kind === TokenKindTag.Space || kind.kind === TokenKindTag.Control
        ? null
        : kind.kind === TokenKindTag.Word && this.syntax === FormatCssParser.Scss && this.css[pos] === ch(",")
          ? (start + 1) >>> 0
          : (next - this.shift) >>> 0;
    return new Token(kind, Range.new(pos >>> 0, Math.min(next + 1, this.css.length) >>> 0), start, last, inline);
  }

  /** Reads the token at `this.pos`, which starts with `code`. */
  nextSpecialToken(this: Pinned<Tokenizer>, code: u8, ignoreUnclosed: boolean): Token | ThrownRejected {
    const { css, pos } = this;
    const isScss = this.syntax === FormatCssParser.Scss;
    // Offset of the token's last character.
    let inline: boolean = false;
    let next: usize;
    let kind: TokenKind;
    matched: {
      switch (code) {
        case ch(","):
          if (isScss) {
            kind = { kind: TokenKindTag.Word } as TokenKind;
            next = pos;
            break matched;
          }
          break;
        case ch("("): {
          const range = this.buffer.length > 0 ? this.buffer.pop() : null;
          const prev = range !== null ? range.of(css) : NOTHING;
          const at = pos + 1;
          const n = at < css.length ? css[at] : null;
          if (isText(prev, "url") && !(n !== null && (n === 39 || n === 34)) && isScss) {
            let brackets: i32 = 1;
            let at: usize = pos + 1;
            for (;;) {
              if (at >= css.length) break;
              const n = css[at];
              if (n === ch("(")) {
                brackets = (brackets + 1) | 0;
              } else if (n === ch(")")) {
                brackets = (brackets - 1) | 0;
                if (brackets === 0) break;
              }
              at++;
            }
            kind = { kind: TokenKindTag.Brackets } as TokenKind;
            next = at;
          } else if (isText(prev, "url") && !(n !== null && (n === 39 || n === 34)) && !(n !== null && isAsciiBlank(n))) {
            const close2 = this.findUnescaped(ch(")"), pos);
            let close: usize;
            if (close2 === null && ignoreUnclosed) {
              close = pos;
            } else {
              if (close2 === null) {
                rejectionNote(new ToRejectionOfTokenizer(this), Message.UnclosedBracket, pos >>> 0);
                return new ThrownRejected(true);
              }
              close = close2;
            }
            kind = { kind: TokenKindTag.Brackets } as TokenKind;
            next = close;
          } else {
            if (!isScss && this.lastBadParen !== null && pos <= this.lastBadParen) {
              kind = { kind: TokenKindTag.Control, value: ch("(") } as TokenKind;
              next = pos;
            } else {
              const close2 = this.nextClose;
              const close = close2 !== undefined && (close2 === null || close2 > pos) ? close2 : indexOfCharPos(css, ch(")"), pos + 1);
              this.nextClose = close;
              done4: {
                if (close !== null) {
                  const content = cut(css, pos, close + 1);
                  block: {
                    // `/.[\r\n"'(/\\]/`
                    let from: usize = 1;
                    for (;;) {
                      const at = byteSetFind(BAD, content, from);
                      if (at === null) break;
                      const item = content[at - 1];
                      if (!(item === 10 || item === 13)) break block;
                      from = at + 1;
                    }
                    kind = { kind: TokenKindTag.Brackets } as TokenKind;
                    next = close;
                    break done4;
                  }
                }
                this.lastBadParen = close ?? css.length;
                kind = { kind: TokenKindTag.Control, value: ch("(") } as TokenKind;
                next = pos;
              }
            }
          }
          break matched;
        }
        case ch("'"):
        case ch('"'): {
          if (isScss) {
            let at: usize = pos;
            let escaped: boolean = false;
            for (;;) {
              at++;
              const at2 = at;
              if (at2 >= css.length) {
                rejectionNote(new ToRejectionOfTokenizer(this), Message.UnclosedString, pos >>> 0);
                return new ThrownRejected(true);
              }
              const byte = css[at2];
              if (!escaped && byte === code) break;
              if (byte === ch("\\")) {
                escaped = !escaped;
              } else if (escaped) {
                escaped = false;
              } else {
                if (byte === ch("#")) {
                  const at2 = at + 1;
                  if (at2 < css.length && css[at2] === ch("{")) {
                    const result = this.interpolation(at);
                    if (result instanceof ThrownRejected) return result;
                    at = result;
                  }
                }
              }
            }
            kind = { kind: TokenKindTag.String } as TokenKind;
            next = at;
            break matched;
          }
          const close2 = this.findUnescaped(code, pos);
          let close: usize;
          if (close2 === null && ignoreUnclosed) {
            close = pos + 1;
          } else {
            if (close2 === null) {
              rejectionNote(new ToRejectionOfTokenizer(this), Message.UnclosedString, pos >>> 0);
              return new ThrownRejected(true);
            }
            close = close2;
          }
          kind = { kind: TokenKindTag.String } as TokenKind;
          next = close;
          break matched;
        }
        case ch("@"): {
          const end = byteSetFind(AT_END, css, pos + 1) ?? css.length;
          kind = { kind: TokenKindTag.AtWord } as TokenKind;
          next = end - 1;
          break matched;
        }
        case ch("\\"): {
          let last: usize = pos;
          let escape: boolean = true;
          for (;;) {
            const at = last + 1;
            if (!(at < css.length && css[at] === ch("\\"))) break;
            last++;
            escape = !escape;
          }
          const at = last + 1;
          const after = at < css.length ? css[at] : null;
          if (escape && after !== null && after !== ch("/") && !(after !== null && isAsciiBlank(after))) {
            last++;
            if (isAsciiHexDigit(css[last])) {
              for (;;) {
                const at = last + 1;
                if (!(at < css.length && isAsciiHexDigit(css[at]))) break;
                last++;
              }
              const at = last + 1;
              if (at < css.length && css[at] === ch(" ")) last++;
            }
          }
          kind = { kind: TokenKindTag.Word } as TokenKind;
          next = last;
          break matched;
        }
        case ch("#"):
          if (isScss) {
            const at = pos + 1;
            if (at < css.length && css[at] === ch("{")) {
              const tokenKind: TokenKind = { kind: TokenKindTag.Word };
              const result = this.interpolation(pos);
              if (result instanceof ThrownRejected) return result;
              kind = tokenKind;
              next = result;
              break matched;
            }
          }
          break;
        case ch("/"): {
          const at = pos + 1;
          if (at < css.length && css[at] === ch("*")) {
            const close2 = indexOfFrom(css, letters("*/"), pos + 2);
            let close: usize;
            if (close2 === null && ignoreUnclosed) {
              close = css.length;
            } else {
              if (close2 === null) {
                rejectionNote(new ToRejectionOfTokenizer(this), Message.UnclosedComment, pos >>> 0);
                return new ThrownRejected(true);
              }
              close = close2 + 1;
            }
            kind = { kind: TokenKindTag.Comment } as TokenKind;
            next = close;
            break matched;
          }
          if (isScss) {
            const at = pos + 1;
            if (at < css.length && css[at] === ch("/")) {
              const x = indexOfAny(cut(css, pos + 1), letters("\n\f\r"));
              const end = x !== null ? pos + 1 + x : css.length;
              kind = { kind: TokenKindTag.Comment } as TokenKind;
              next = end - 1;
              inline = true;
              break matched;
            }
          }
          break;
        }
      }
      const next2: TokenKind = { kind: TokenKindTag.Word };
      const next3 = this.endOfWord(pos) - 1;
      kind = next2;
      next = next3;
    }
    return this.token(kind, pos, next, inline);
  }
}

const AT_END: Lasting<u64[]> = newByteSet(letters("\t\n\f\r \"#'()/;[\\]{}"));
const WORD_END: Lasting<u64[]> = newByteSet(letters("\t\n\f\r !\"#'():;@[\\]{}/"));
const SCSS_WORD_END: Lasting<u64[]> = newByteSet(letters(",\t\n\f\r !\"#'():;@[\\]{}/"));
const BAD: Lasting<u64[]> = newByteSet(letters("\r\n\"'(/\\"));

export const enum Kind {
  Root,
  Comment,
  Rule,
  Decl,
  AtRule,
}

/** A node, with the fields of every kind of node. `raws.x` is stored as `x`. */
export class Node implements Value {
  constructor(
    readonly kind: Kind,
    public parent: u32,
    /** True if it has `nodes`, that is, a `{ .. }` block. */
    public hasBlock: boolean,
    /** The first and last of `nodes`, and the next node in the parent's `nodes`. 0 means none. */
    public firstChild: u32,
    public lastChild: u32,
    public nextSibling: u32,
    /** `source.start.offset` */
    public start: u32,
    /** `source.end.offset`, if it has been set. */
    public end: u32 | null,
    public before: Range,
    public after: Range,
    public between: Range,
    public semicolon: boolean,
    /** Comment: the text between the delimiters, trimmed. */
    public text: Range,
    /** Comment: `inline` (Less). */
    public inline: boolean,
    /** Comment: `raws.inline` (SCSS). */
    public rawInline: boolean,
    /** Rule: `raws.selector.raw`, or `selector` if that doesn't exist. */
    public selector: Range,
    /** `selector`, if it differs from `raws.selector.raw`. */
    public cleanSelector: Bytes | null,
    public prop: Range,
    /** Declaration: `raws.value.raw`, or `value`. */
    public value: Range,
    /** `value`, if it differs from `raws.value.raw`. */
    public cleanValue: Bytes | null,
    public important: boolean,
    public rawImportant: Range | null,
    /** Set for an SCSS declaration with a block. */
    public isNested: boolean,
    /** At-rule: the name without the `@`. */
    public name: Range,
    public afterName: Range,
    /** At-rule: `raws.params.raw`, or `params`. */
    public params: Range,
    /** `params`, if it differs from `raws.params.raw`. */
    public cleanParams: Bytes | null,
    /** Flags added by `postcss-less`. */
    public extend: boolean,
    public mixin: boolean,
    public function_: boolean,
    public variable: boolean,
    /** Variable whose params start with a colon: how many leading bytes of the params aren't part of `value`. */
    public valueSkips: u32,
    /** `raws.identifier` */
    public identifier: Range,
    /** True if `raws.ownSemicolon` is set. */
    public ownSemicolon: boolean,
  ) {}
}

export class Tree implements Value {
  constructor(
    /** Index 0 is the root. */
    readonly nodes: Pinned<Vec<Pinned<Node>>>,
    /** See `textOfRange`. */
    readonly extra: Pinned<Buf>,
  ) {}
}

class Parser implements Value {
  constructor(
    readonly css: Bytes,
    readonly texts: Inline<Pinned<Texts>>,
    readonly syntax: FormatCssParser,
    readonly tokenizer: Inline<Pinned<Tokenizer>>,
    readonly nodes: Inline<Pinned<Vec<Pinned<Node>>>>,
    public current: u32,
    /** `lastNode` in `postcss-less` */
    public lastNode: u32,
    public spaces: Range,
    public semicolon: boolean,
    /** The next word isn't a custom property's name, even if it starts with `--`. */
    public isCustomPropertySet: boolean,
    /** Reused buffer for a statement's tokens. */
    readonly tokenBuffer: Inline<Pinned<Vec<Token>>>,
    readonly placeholder: Placeholder,
  ) {}

  reject(this: Pinned<Parser>, message: Message, offset: u32): void {
    "use cold";
    rejectionNote(new ToRejectionOfTokenizer(this.tokenizer), message, offset);
  }

  /** The text ended where a token was expected. */
  atEnd(this: Pinned<Parser>): void {
    "use cold";
    this.reject(Message.UnexpectedEnd, this.css.length >>> 0);
  }

  node(this: Pinned<Parser>, id: u32): Pinned<Node> {
    return this.nodes.room[id];
  }

  textOf(this: Pinned<Parser>, token: Token): Bytes {
    return token.range.of(this.css);
  }

  /** `init` */
  newNode(this: Pinned<Parser>, kind: Kind, offset: u32): u32 {
    const id = this.nodes.length;
    const current = this.current;
    const parent = this.node(current);
    const previous = parent.lastChild;
    parent.lastChild = id;
    parent.hasBlock = true;
    if (previous === 0) parent.firstChild = id;
    else this.node(previous).nextSibling = id;
    const old = this.spaces;
    this.spaces = Range.default();
    this.nodes.push(
      new Node(
        kind,
        /* parent */ current,
        /* hasBlock */ false,
        /* firstChild */ 0,
        /* lastChild */ 0,
        /* nextSibling */ 0,
        /* start */ offset,
        /* end */ null,
        /* before */ old,
        /* after */ Range.default(),
        /* between */ Range.default(),
        /* semicolon */ false,
        /* text */ Range.default(),
        /* inline */ false,
        /* rawInline */ false,
        /* selector */ Range.default(),
        /* cleanSelector */ null,
        /* prop */ Range.default(),
        /* value */ Range.default(),
        /* cleanValue */ null,
        /* important */ false,
        /* rawImportant */ null,
        /* isNested */ false,
        /* name */ Range.default(),
        /* afterName */ Range.default(),
        /* params */ Range.default(),
        /* cleanParams */ null,
        /* extend */ false,
        /* mixin */ false,
        /* function_ */ false,
        /* variable */ false,
        /* valueSkips */ 0,
        /* identifier */ Range.default(),
        /* ownSemicolon */ false,
      ),
    );
    if (kind !== Kind.Comment) this.semicolon = false;
    this.lastNode = id;
    return id;
  }

  open(this: Pinned<Parser>, id: u32): void {
    "use inline";
    this.node(id).hasBlock = true;
    this.current = id;
  }

  parse(this: Pinned<Parser>): true | ThrownRejected {
    while (!this.tokenizer.endOfFile()) {
      const token = this.tokenizer.nextToken(false);
      if (token instanceof ThrownRejected) return token;
      if (token === null) {
        this.atEnd();
        return new ThrownRejected(true);
      }
      const kind = token.kind;
      switch (kind.kind) {
        case TokenKindTag.Space:
          this.spaces = this.texts.join(this.spaces, token.range);
          continue;
        case TokenKindTag.Control:
          switch (kind.value) {
            case ch(";"):
              this.freeSemicolon(token);
              continue;
            case ch("}"): {
              const end = this.end(token);
              if (end instanceof ThrownRejected) return end;
              continue;
            }
            case ch("{"): {
              const id = this.newNode(Kind.Rule, token.start);
              this.open(id);
              continue;
            }
          }
          break;
        case TokenKindTag.Comment:
          this.comment(token);
          continue;
        case TokenKindTag.AtWord: {
          const atrule = this.atrule(token);
          if (atrule instanceof ThrownRejected) return atrule;
          continue;
        }
      }
      let holds = this.syntax !== FormatCssParser.Less;
      if (!holds) {
        const lessInlineComment = this.lessInlineComment(token);
        if (lessInlineComment instanceof ThrownRejected) return lessInlineComment;
        holds = !lessInlineComment;
      }
      if (holds) {
        const other = this.other(token);
        if (other instanceof ThrownRejected) return other;
      }
    }
    // `endFile`
    if (this.current !== 0) {
      this.reject(Message.UnclosedBlock, this.nodes.room[this.current].start);
      return new ThrownRejected(true);
    }
    this.closeCurrent();
    return true;
  }

  /** The shared part of `end` and `endFile`. */
  closeCurrent(this: Pinned<Parser>): void {
    const { current, semicolon, spaces } = this;
    this.spaces = Range.default();
    const node = this.nodes.room[current];
    if (node.firstChild !== 0) node.semicolon = semicolon;
    node.after = this.texts.join(node.after, spaces);
    this.semicolon = false;
  }

  end(this: Pinned<Parser>, token: Token): true | ThrownRejected {
    this.closeCurrent();
    if (this.current === 0) {
      this.reject(Message.UnexpectedClosingBrace, token.range.start);
      return new ThrownRejected(true);
    }
    const current = this.current;
    const node = this.node(current);
    node.end = (token.start + 1) >>> 0;
    this.current = node.parent;
    return true;
  }

  freeSemicolon(this: Pinned<Parser>, token: Token): void {
    this.spaces = this.texts.join(this.spaces, token.range);
    const prev = this.node(this.current).lastChild;
    if (prev === 0) return;
    const spaces = this.spaces;
    const prev2 = this.node(prev);
    if (prev2.kind === Kind.Rule && !prev2.ownSemicolon) {
      prev2.end = (token.start + ((spaces.end - spaces.start) >>> 0)) >>> 0;
      prev2.ownSemicolon = true;
      this.spaces = Range.default();
    }
  }

  /** Returns `inner` with whitespace trimmed from both ends. */
  trimmed(this: Pinned<Parser>, inner: Range): Range {
    const content = inner.of(this.css);
    const trimmed = trimJsWhitespace(content);
    const left = Math.min(leadingWhiteSpaceLen(content), content.length - trimmed.length) >>> 0;
    return Range.new((inner.start + left) >>> 0, (((inner.start + left) >>> 0) + (trimmed.length >>> 0)) >>> 0);
  }

  comment(this: Pinned<Parser>, token: Token): void {
    const id = this.newNode(Kind.Comment, token.start);
    const start = (token.range.start + 2) >>> 0;
    const text = this.trimmed(
      token.inline ? Range.new(start, token.range.end) : Range.new(start, Math.max(Math.max(token.range.end - 2, 0), start)),
    );
    const node = this.node(id);
    const lastPosition = token.lastPosition();
    node.end = lastPosition !== null ? (lastPosition + 1) >>> 0 : null;
    node.text = text;
    node.rawInline = token.inline;
  }

  atrule(this: Pinned<Parser>, token: Token): true | ThrownRejected {
    const name = Range.new((token.range.start + 1) >>> 0, token.range.end);
    switch (this.syntax) {
      case FormatCssParser.Css:
        return this.baseAtrule(token.start, name);
      case FormatCssParser.Scss: {
        let name2 = name;
        let prev = token;
        while (!this.tokenizer.endOfFile()) {
          const next = this.tokenizer.nextToken(false);
          if (next instanceof ThrownRejected) return next;
          if (next === null) {
            this.atEnd();
            return new ThrownRejected(true);
          }
          let holds = next.kind.kind === TokenKindTag.Word;
          if (holds) {
            const x = prev.last;
            holds = x !== null && next.start === (x + 1) >>> 0;
          }
          if (holds) {
            name2 = name2.withEnd(next.range.end);
            prev = next;
          } else {
            this.tokenizer.back(next);
            break;
          }
        }
        return this.baseAtrule(token.start, name2);
      }
      default:
        return this.lessAtrule(token, name);
    }
  }

  /** `atrule` in `postcss`. `start` is `token[2]` and `name` is `token[1].slice(1)`. */
  baseAtrule(this: Pinned<Parser>, start: u32, name: Range): true | ThrownRejected {
    if (name.isEmpty()) {
      this.reject(Message.AtRuleWithoutName, start);
      return new ThrownRejected(true);
    }
    const id = this.newNode(Kind.AtRule, start);
    this.node(id).name = name;
    const isStatement = this.placeholder === Placeholder.Statement && isPlaceholder(this.texts.of(name));
    let last: boolean = false;
    let open: boolean = false;
    const params = pinned(new Vec<Token>());
    const brackets = pinned(new Buf());
    while (!this.tokenizer.endOfFile()) {
      const token = this.tokenizer.nextToken(false);
      if (token instanceof ThrownRejected) return token;
      if (token === null) {
        this.atEnd();
        return new ThrownRejected(true);
      }
      const kind = token.kind;
      matched: {
        switch (kind.kind) {
          case TokenKindTag.Control: {
            switch (kind.value) {
              case ch("("):
                brackets.push(ch(")"));
                break matched;
              case ch("["):
                brackets.push(ch("]"));
                break matched;
              case ch("{"):
                if (brackets.length !== 0) {
                  brackets.push(ch("}"));
                  break matched;
                }
                break;
            }
            const control = kind.value;
            if (brackets.length > 0 && brackets.room[brackets.length - 1] === control) {
              if (brackets.length > 0) brackets.pop();
              break matched;
            }
            break;
          }
        }
      }
      if (brackets.length === 0) {
        if (token.is(ch(";"))) {
          const next = (token.start + 1) >>> 0;
          this.node(id).end = next;
          this.semicolon = true;
          break;
        }
        if (token.is(ch("{"))) {
          open = true;
          break;
        }
        if (token.is(ch("}"))) {
          const all = params.all();
          let prev: Token | null = null;
          for (let i = all.length - 1; i >= 0; i--) {
            const item = all[i];
            if (item.kind.kind !== TokenKindTag.Space) {
              prev = item;
              break;
            }
          }
          if (prev !== null) {
            const lastPosition = prev.lastPosition();
            const next = lastPosition !== null ? (lastPosition + 1) >>> 0 : null;
            this.node(id).end = next;
          }
          const end = this.end(token);
          if (end instanceof ThrownRejected) return end;
          break;
        }
      }
      if (isStatement && token.kind.kind === TokenKindTag.Space && containsChar(this.textOf(token), 10)) {
        const found = params.all().every(item => {
          const kind = item.kind;
          if (kind.kind === TokenKindTag.Space) return true;
          if (kind.kind === TokenKindTag.AtWord) {
            const textOf = this.textOf(item);
            return isPlaceholder(1 <= textOf.length ? cut(textOf, 1) : NOTHING);
          }
          return false;
        });
        if (found) {
          this.tokenizer.back(token);
          const next = name.end;
          this.node(id).end = next;
          last = true;
          break;
        }
      }
      params.push(token);
      if (this.tokenizer.endOfFile()) {
        last = true;
        break;
      }
    }
    const between = this.texts.spacesAndCommentsFromEnd(params);
    this.node(id).between = between;
    if (params.length !== 0) {
      const all = params.all();
      const skip = positionFrom(0, all.length, i => !all[i].isSpaceOrComment()) ?? params.length;
      const afterName = subarray(params.room, 0, skip);
      const params2 = subarray(params.room, skip, params.length);
      const afterName2 = this.texts.rangeOf(afterName);
      const range = this.texts.rangeOf(params2);
      const cleanParams = clean(this.css, params2, false);
      const node = this.node(id);
      node.afterName = afterName2;
      node.params = range;
      node.cleanParams = cleanParams;
      if (last) {
        const x = params2.length > 0 ? params2[params2.length - 1].lastPosition() : null;
        node.end = x !== null ? (x + 1) >>> 0 : null;
        node.between = Range.default();
        this.spaces = between;
      }
    }
    if (open) this.open(id);
    return true;
  }

  other(this: Pinned<Parser>, start: Token): true | ThrownRejected {
    const tokens = pinned(this.tokenBuffer.taken());
    tokens.length = 0;
    const result = this.otherWith(start, tokens);
    this.tokenBuffer.become(tokens);
    if (result instanceof ThrownRejected) return result;
    return true;
  }

  /** `tokens` must be empty. */
  otherWith(this: Pinned<Parser>, start: Token, tokens: Pinned<Vec<Token>>): true | ThrownRejected {
    let end: boolean = false;
    let colon: boolean = false;
    const brackets = pinned(new Buf());
    const old = this.isCustomPropertySet;
    this.isCustomPropertySet = false;
    let customProperty: boolean = !old && startsWithText(this.textOf(start), "--");
    let next: Token | null = start;
    outer: for (;;) {
      if (next === null) break;
      tokens.push(next);
      const kind = next.kind;
      matched: {
        switch (kind.kind) {
          case TokenKindTag.Control: {
            switch (kind.value) {
              case ch("("):
                brackets.push(ch(")"));
                break matched;
              case ch("["):
                brackets.push(ch("]"));
                break matched;
              case ch("{"):
                if (customProperty && colon) {
                  brackets.push(ch("}"));
                  break matched;
                }
                break;
            }
            const control = kind.value;
            if (brackets.length === 0) {
              switch (control) {
                case ch(";"):
                  if (colon) return this.decl(tokens, customProperty);
                  break outer;
                case ch("{"): {
                  if (this.syntax === FormatCssParser.Less) {
                    const result = this.lessRuleInterpolation(tokens);
                    if (result instanceof ThrownRejected) return result;
                    if (result) {
                      // `postcss-less` restarts the statement with the word it made from `@{a}`. That produces the same
                      // tokens and the same state, so this just continues. Restarting rescans everything before the
                      // interpolation, which is quadratic for a selector with many of them.
                      customProperty = startsWithText(this.textOf(start), "--");
                      break;
                    }
                  }
                  return this.rule(tokens);
                }
                case ch("}"):
                  if (tokens.length > 0) tokens.pop();
                  this.tokenizer.back(next);
                  end = true;
                  break outer;
                case ch(":"):
                  colon = true;
                  break;
              }
              break matched;
            }
            const control2 = kind.value;
            if (brackets.length > 0 && brackets.room[brackets.length - 1] === control2) {
              if (brackets.length > 0) brackets.pop();
              break matched;
            }
            break;
          }
        }
      }
      const result = this.tokenizer.nextToken(false);
      if (result instanceof ThrownRejected) return result;
      next = result;
    }
    if (this.tokenizer.endOfFile()) end = true;
    if (brackets.length !== 0) {
      this.reject(Message.UnclosedBracket, unclosedBracket(tokens.all()));
      return new ThrownRejected(true);
    }
    if (!(end && colon)) return this.unknownWord(tokens);
    if (!customProperty) {
      while (tokens.length > 0 && tokens.room[tokens.length - 1].isSpaceOrComment()) {
        const token = tokens.room[tokens.length - 1];
        if (tokens.length > 0) tokens.pop();
        this.tokenizer.back(token);
      }
    }
    return this.decl(tokens, customProperty);
  }

  rule(this: Pinned<Parser>, tokens: Pinned<Vec<Token>>): true | ThrownRejected {
    switch (this.syntax) {
      case FormatCssParser.Css:
        return this.baseRule(tokens);
      case FormatCssParser.Scss:
        return this.scssRule(tokens);
      default:
        return this.lessRule(tokens);
    }
  }

  baseRule(this: Pinned<Parser>, tokens: Pinned<Vec<Token>>): true | ThrownRejected {
    if (tokens.length > 0) tokens.pop();
    const start = tokens.length > 0 ? tokens.room[0].start : 0;
    const id = this.newNode(Kind.Rule, start);
    const between = this.texts.spacesAndCommentsFromEnd(tokens);
    const cleanSelector = clean(this.css, tokens.all(), false);
    const selector = this.texts.rangeOf(tokens.all());
    const node = this.node(id);
    node.between = between;
    node.selector = selector;
    node.cleanSelector = cleanSelector;
    this.open(id);
    return true;
  }

  /** `colon`: returns the index of the first `:` outside of parentheses. Fails if no token comes before it. */
  colon(this: Pinned<Parser>, tokens: Lasting<Token[]>): usize | null | ThrownRejected {
    let brackets: i32 = 0;
    let prev: Token | null = null;
    for (let index = 0; index < tokens.length; index++) {
      const token = tokens[index];
      if (token.is(ch("("))) brackets = (brackets + 1) | 0;
      if (token.is(ch(")"))) brackets = (brackets - 1) | 0;
      if (brackets === 0 && token.is(ch(":"))) {
        if (prev === null) {
          this.reject(Message.UnexpectedColon, token.range.start);
          return new ThrownRejected(true);
        }
        if (prev !== null && prev.kind.kind === TokenKindTag.Word && isText(this.textOf(prev), "progid")) continue;
        return index;
      }
      prev = token;
    }
    return null;
  }

  /**
   * Removes `!important` from the end of `tokens`. Only `tokens[base..]` can be part of it, and of those only the
   * ones from index `lowest` on are examined. `anyCase` also accepts uppercase.
   */
  takeImportant(this: Pinned<Parser>, id: u32, tokens: Pinned<Vec<Token>>, base: usize, lowest: usize, anyCase: boolean): void {
    let index: usize = tokens.length;
    while (index > base + lowest) {
      index--;
      const token = tokens.room[index];
      const text = this.textOf(token);
      if (anyCase ? eqIgnoreAsciiCase(text, letters("!important")) : isText(text, "!important")) {
        const string_ = this.texts.rangeOf(subarray(tokens.room, index, tokens.length));
        tokens.truncate(index);
        const lastPosition = lastPositionFrom(base, tokens.length, i => tokens.room[i].kind.kind !== TokenKindTag.Space);
        const keep = base + (lastPosition !== null ? lastPosition + 1 : 0);
        const spaces = this.texts.rangeOf(subarray(tokens.room, keep, tokens.length));
        const string2 = this.texts.join(spaces, string_);
        tokens.truncate(keep);
        const isPlain2 = isText(this.texts.of(string2), " !important");
        const node = this.node(id);
        node.important = true;
        node.rawImportant = !isPlain2 ? string2 : null;
        break;
      }
      if (anyCase ? eqIgnoreAsciiCase(text, letters("important")) : isText(text, "important")) {
        const cache = pinned(vecCopied(subarray(tokens.room, base, tokens.length)));
        let string_ = Range.default();
        let j: usize = index - base;
        while (j > 0) {
          const startsWithBang = startsWithText(trimJsWhitespace(this.texts.of(string_)), "!");
          if (startsWithBang) {
            if (j < cache.length && cache.room[j].kind.kind !== TokenKindTag.Space) break;
          }
          const token = cache.length > 0 ? cache.pop() : null;
          if (token !== null) string_ = this.texts.join(token.range, string_);
          j--;
        }
        if (startsWithText(trimJsWhitespace(this.texts.of(string_)), "!")) {
          const node = this.node(id);
          node.important = true;
          node.rawImportant = string_;
          tokens.truncate(base);
          tokens.add(cache.all());
        }
      }
      if (!token.isSpaceOrComment()) break;
    }
  }

  decl(this: Pinned<Parser>, tokens: Pinned<Vec<Token>>, customProperty: boolean): true | ThrownRejected {
    if (!(tokens.length > 0 && tokens.length > 0)) {
      this.atEnd();
      return new ThrownRejected(true);
    }
    const first = tokens.room[0];
    const last = tokens.room[tokens.length - 1];
    const id = this.newNode(Kind.Decl, first.start);
    if (last.is(ch(";"))) {
      this.semicolon = true;
      if (tokens.length > 0) tokens.pop();
    }
    const lastPosition = last.lastPosition();
    let end: u32 | null;
    if (lastPosition !== null) {
      end = lastPosition;
    } else {
      const all = tokens.all();
      let found: u32 | null = null;
      for (let i = all.length - 1; i >= 0; i--) {
        const lastPosition = all[i].lastPosition();
        if (lastPosition !== null) {
          found = lastPosition;
          break;
        }
      }
      end = found;
    }
    const next = end !== null ? (end + 1) >>> 0 : null;
    this.node(id).end = next;
    const all = tokens.all();
    const start = positionFrom(0, all.length, i => all[i].kind.kind === TokenKindTag.Word);
    if (start === null) {
      this.reject(Message.PropertyWithoutName, first.range.start);
      return new ThrownRejected(true);
    }
    const before = this.texts.rangeOf(subarray(tokens.room, 0, start));
    const node = this.nodes.room[id];
    node.before = this.texts.join(node.before, before);
    node.start = tokens.room[start].start;
    const propLen =
      positionFrom(start, tokens.length, i => {
        const token = tokens.room[i];
        return token.is(ch(":")) || token.isSpaceOrComment();
      }) ?? tokens.length - start;
    let prop = this.texts.rangeOf(subarray(tokens.room, start, start + propLen));
    let at: usize = start + propLen;
    const betweenStart = at;
    for (;;) {
      if (at >= tokens.length) break;
      const token = tokens.room[at];
      at++;
      if (token.is(ch(":"))) break;
      if (token.kind.kind === TokenKindTag.Word && this.textOf(token).some(x => isRegexpWordByte(x))) {
        this.reject(Message.ExpectedColon, token.range.start);
        return new ThrownRejected(true);
      }
    }
    let between = this.texts.rangeOf(subarray(tokens.room, betweenStart, at));
    const all2 = this.texts.of(prop);
    if (all2.length > 0 && (all2[0] === 95 || all2[0] === 42)) {
      const node = this.nodes.room[id];
      node.before = this.texts.join(node.before, Range.new(prop.start, (prop.start + 1) >>> 0));
      prop = prop.withStart((prop.start + 1) >>> 0);
    }
    const firstSpacesStart = at;
    for (;;) {
      if (!(at < tokens.length && tokens.room[at].isSpaceOrComment())) break;
      at++;
    }
    this.takeImportant(id, tokens, at, 0, true);
    const at2 = at - firstSpacesStart;
    const to = firstSpacesStart + at2;
    const from = firstSpacesStart + at2;
    const firstSpaces = subarray(tokens.room, firstSpacesStart, to);
    const tokens2 = subarray(tokens.room, from, tokens.length);
    const hasWord = tokens2.some(x => !x.isSpaceOrComment());
    let value = this.texts.rangeOf(tokens2);
    const firstSpacesRange = this.texts.rangeOf(firstSpaces);
    let cleanValue: Bytes | null;
    if (hasWord) {
      between = this.texts.join(between, firstSpacesRange);
      cleanValue = clean(this.css, tokens2, customProperty);
    } else {
      value = this.texts.join(firstSpacesRange, value);
      const vec = pinned(new Vec<Token>());
      vec.add(firstSpaces);
      vec.add(tokens2);
      cleanValue = clean(this.css, vec.all(), customProperty);
    }
    const extend = this.syntax === FormatCssParser.Less && hasExtend(cleanValue ?? this.texts.of(value), letters("extend("));
    const node2 = this.node(id);
    node2.prop = prop;
    node2.between = between;
    node2.value = value;
    node2.cleanValue = cleanValue;
    node2.extend = extend;
    if (!customProperty) {
      const colon = this.colon(tokens2);
      if (colon instanceof ThrownRejected) return colon;
      if (colon !== null) {
        this.reject(Message.UnexpectedColon, tokens2[colon].range.start);
        return new ThrownRejected(true);
      }
    }
    return true;
  }

  unknownWord(this: Pinned<Parser>, tokens: Pinned<Vec<Token>>): true | ThrownRejected {
    if (!(this.syntax === FormatCssParser.Less && tokens.length > 0)) {
      if (tokens.length > 0) {
        const first = tokens.room[0];
        this.reject(Message.NeitherDeclarationNorRule, first.range.start);
      } else {
        this.atEnd();
      }
      return new ThrownRejected(true);
    }
    const first = tokens.room[0];
    const symbol = this.textOf(first);
    if (isText(symbol, "each")) {
      if (1 >= tokens.length) {
        this.reject(Message.NeitherDeclarationNorRule, first.range.start);
        return new ThrownRejected(true);
      }
      if (tokens.room[1].is(ch("("))) return this.lessEach(tokens);
    }
    // `isMixinToken`
    const isHashColor =
      startsWithText(symbol, "#") &&
      (symbol.length === 4 || symbol.length === 7) &&
      allFrom(1, symbol.length, i => isAsciiHexDigit(symbol[i]));
    const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([1, symbol.length]);
    const from = ref.value[0];
    const end = ref.value[1];
    const hasFraction = anyFrom(from, end, i => symbol[i - 1] === ch(".") && isAsciiDigit(symbol[i]));
    if (symbol.length > 0 && (symbol[0] === 46 || symbol[0] === 35) && !isHashColor && !hasFraction) return this.lessMixin(tokens);
    this.reject(Message.NeitherDeclarationNorRule, first.range.start);
    return new ThrownRejected(true);
  }

  scssRule(this: Pinned<Parser>, tokens: Pinned<Vec<Token>>): true | ThrownRejected {
    let withColon: boolean = false;
    let brackets: i32 = 0;
    // The first character after the colon, ignoring comments, and whether everything after the colon is whitespace.
    let firstByte: u8 | null = null;
    let isBlank: boolean = true;
    for (const token of tokens.all()) {
      const text = this.textOf(token);
      if (withColon) {
        if (token.kind.kind !== TokenKindTag.Comment && !token.is(ch("{"))) {
          firstByte = firstByte ?? (text.length > 0 ? text[0] : null);
          isBlank = isBlank && trimJsWhitespace(text).length === 0;
        }
      } else {
        if (token.kind.kind === TokenKindTag.Space && containsChar(text, 10)) break;
        if (token.is(ch("("))) brackets = (brackets + 1) | 0;
        else if (token.is(ch(")"))) brackets = (brackets - 1) | 0;
        else if (brackets === 0 && token.is(ch(":"))) withColon = true;
      }
    }
    if (!withColon || isBlank || isSomeAnd(firstByte, b => b === 35 || b === 58 || b === 45 || isAsciiLetter(b))) {
      return this.baseRule(tokens);
    }
    if (tokens.length > 0) tokens.pop();
    if (tokens.length === 0) {
      this.atEnd();
      return new ThrownRejected(true);
    }
    const id = this.newNode(Kind.Decl, tokens.room[0].start);
    this.node(id).isNested = true;
    const tokens2 = tokens.all();
    let last: Token | null = null;
    for (let i = tokens2.length - 1; i >= 0; i--) {
      const token = tokens2[i];
      if (token.kind.kind !== TokenKindTag.Space) {
        last = token;
        break;
      }
    }
    if (last === null) {
      this.atEnd();
      return new ThrownRejected(true);
    }
    const lastPosition = last.lastPosition();
    const next = lastPosition !== null ? (lastPosition + 1) >>> 0 : null;
    this.node(id).end = next;
    const tokens3 = tokens.all();
    const start = positionFrom(0, tokens3.length, i => tokens3[i].kind.kind === TokenKindTag.Word);
    if (start === null) {
      this.reject(Message.PropertyWithoutName, this.nodes.room[id].start);
      return new ThrownRejected(true);
    }
    const before = this.texts.rangeOf(subarray(tokens.room, 0, start));
    const node = this.nodes.room[id];
    node.before = this.texts.join(node.before, before);
    node.start = tokens.room[start].start;
    const propLen =
      positionFrom(start, tokens.length, i => {
        const token = tokens.room[i];
        return token.is(ch(":")) || token.isSpaceOrComment();
      }) ?? tokens.length - start;
    let prop = this.texts.rangeOf(subarray(tokens.room, start, start + propLen));
    let at: usize = start + propLen;
    const betweenStart = at;
    for (;;) {
      if (at >= tokens.length) break;
      const token = tokens.room[at];
      at++;
      if (token.is(ch(":"))) break;
    }
    const all = this.texts.of(prop);
    if (all.length > 0 && (all[0] === 95 || all[0] === 42)) {
      const node = this.nodes.room[id];
      node.before = this.texts.join(node.before, Range.new(prop.start, (prop.start + 1) >>> 0));
      prop = prop.withStart((prop.start + 1) >>> 0);
    }
    for (;;) {
      if (!(at < tokens.length && tokens.room[at].isSpaceOrComment())) break;
      at++;
    }
    const between = this.texts.rangeOf(subarray(tokens.room, betweenStart, at));
    this.takeImportant(id, tokens, at, 1, false);
    const tokens4 = subarray(tokens.room, at, tokens.length);
    const cleanValue = clean(this.css, tokens4, false);
    const value = this.texts.rangeOf(tokens4);
    const node2 = this.node(id);
    node2.prop = prop;
    node2.between = between;
    node2.value = value;
    node2.cleanValue = cleanValue;
    const colon = this.colon(tokens4);
    if (colon instanceof ThrownRejected) return colon;
    if (colon !== null) {
      this.reject(Message.UnexpectedColon, tokens4[colon].range.start);
      return new ThrownRejected(true);
    }
    this.open(id);
    return true;
  }

  /** `interpolation`: merges `@{a}` and whatever is attached to it into one word. */
  lessInterpolation(this: Pinned<Parser>, token: Token): boolean | ThrownRejected {
    const next = this.tokenizer.nextToken(false);
    if (next instanceof ThrownRejected) return next;
    let holds: boolean = (token.range.end - token.range.start) >>> 0 > 1;
    if (!holds) {
      if (next === null) {
        this.atEnd();
        return new ThrownRejected(true);
      }
      holds = !next.is(ch("{"));
    }
    if (holds) {
      this.tokenizer.back(next);
      return false;
    }
    if (next === null) {
      this.atEnd();
      return new ThrownRejected(true);
    }
    let last = next;
    const nextToken = this.tokenizer.nextToken(false);
    if (nextToken instanceof ThrownRejected) return nextToken;
    let following = nextToken;
    for (;;) {
      if (!(following !== null && (following.kind.kind === TokenKindTag.Word || following.is(ch("}"))))) break;
      last = following;
      const nextToken = this.tokenizer.nextToken(false);
      if (nextToken instanceof ThrownRejected) return nextToken;
      following = nextToken;
    }
    this.tokenizer.back(following);
    this.tokenizer.back(
      new Token({ kind: TokenKindTag.Word }, Range.new(token.range.start, last.range.end), token.start, last.start, /* inline */ false),
    );
    return true;
  }

  lessAtrule(this: Pinned<Parser>, token: Token, name: Range): true | ThrownRejected {
    const result = this.lessInterpolation(token);
    if (result instanceof ThrownRejected) return result;
    if (result) return true;
    const baseAtrule = this.baseAtrule(token.start, name);
    if (baseAtrule instanceof ThrownRejected) return baseAtrule;
    // `nodes/variable.js`
    const at = this.lastNode;
    const node = this.nodes.room[at];
    const name2 = this.texts.of(node.name);
    if (!endsWithText(name2, ":")) return true;
    // `name.replace(":", "")` removes the first colon, which isn't necessarily the last.
    const firstColon = (indexOfCharUsize(name2, ch(":")) ?? 0) >>> 0;
    const lastColon = Range.new((node.name.end - 1) >>> 0, node.name.end);
    node.name = this.texts.join(
      Range.new(node.name.start, (node.name.start + firstColon) >>> 0),
      Range.new((((node.name.start + firstColon) >>> 0) + 1) >>> 0, node.name.end),
    );
    node.afterName = this.texts.join(lastColon, node.afterName);
    node.variable = true;
    // `/^:(\s+)?/`
    const params = node.cleanParams ?? this.texts.of(node.params);
    const rest = stripPrefix(params, ":");
    if (rest !== null) {
      node.valueSkips = (1 + (leadingWhiteSpaceLen(rest) >>> 0)) >>> 0;
      const skipped = Range.new(node.params.start, (node.params.start + node.valueSkips) >>> 0);
      node.afterName = this.texts.join(node.afterName, skipped);
    }
    return true;
  }

  lessEach(this: Pinned<Parser>, tokens: Pinned<Vec<Token>>): true | ThrownRejected {
    const all = tokens.all();
    const firstParen = positionFrom(0, all.length, i => all[i].is(ch("(")));
    if (firstParen === null) {
      this.atEnd();
      return new ThrownRejected(true);
    }
    const tokens2 = tokens.all();
    const lastParen = lastPositionFrom(0, tokens2.length, i => tokens2[i].is(ch(")")));
    if (lastParen === null) {
      this.reject(Message.UnclosedBracket, unclosedBracket(tokens.all()));
      return new ThrownRejected(true);
    }
    const params = this.texts.rangeOf(subarray(tokens.room, firstParen, Math.min(firstParen + lastParen, tokens.length)));
    tokens.cut(firstParen, Math.min(firstParen + lastParen, tokens.length));
    const tokens3 = tokens.all();
    for (let i = tokens3.length - 1; i >= 0; i--) {
      const token = tokens3[i];
      this.tokenizer.back(token);
    }
    const first = this.tokenizer.nextToken(false);
    if (first instanceof ThrownRejected) return first;
    if (first === null) {
      this.atEnd();
      return new ThrownRejected(true);
    }
    // `postcss-less` prepends a space to the name, which `atrule` then strips instead of an `@`.
    const lessAtrule = this.lessAtrule(first, first.range);
    if (lessAtrule instanceof ThrownRejected) return lessAtrule;
    const node = this.node(this.lastNode);
    node.function_ = true;
    node.params = params;
    node.cleanParams = null;
    return true;
  }

  lessMixin(this: Pinned<Parser>, tokens: Pinned<Vec<Token>>): true | ThrownRejected {
    if (tokens.length === 0) {
      this.atEnd();
      return new ThrownRejected(true);
    }
    const first = tokens.room[0];
    const identifier = Range.new(first.range.start, (first.range.start + 1) >>> 0);
    const all = tokens.all();
    const bracketsIndex = positionFrom(0, all.length, i => all[i].kind.kind === TokenKindTag.Brackets);
    const tokens2 = tokens.all();
    const firstParen = positionFrom(0, tokens2.length, i => tokens2[i].is(ch("(")));
    // Rule sets as arguments: everything in the parentheses becomes one token.
    if ((bracketsIndex === null || bracketsIndex > 3) && firstParen !== null && firstParen > 0) {
      const tokens2 = tokens.all();
      const lastParen = lastPositionFrom(0, tokens2.length, i => tokens2[i].is(ch(")")));
      if (lastParen === null) {
        this.reject(Message.UnclosedBracket, unclosedBracket(tokens.all()));
        return new ThrownRejected(true);
      }
      // This is the end that `postcss-less` computes. It overshoots if more than the name comes before the
      // parenthesis.
      const to = Math.min(lastParen + firstParen, tokens.length);
      const contents: Lasting<Token[]> = firstParen <= to && to <= tokens.length ? subarray(tokens.room, firstParen, to) : [];
      const brackets = new Token(
        { kind: TokenKindTag.Brackets },
        Range.new(contents.length > 0 ? contents[0].range.start : 0, contents.length > 0 ? contents[contents.length - 1].range.end : 0),
        tokens.room[firstParen].start,
        /* last */ null,
        /* inline */ false,
      );
      const tokens3: Lasting<Token[]> = [brackets];
      tokens.splice(firstParen, Math.max(lastParen, firstParen) + 1, vecOf(tokens3));
    }
    let importantStart: usize | null = null;
    let importantEnd: usize = 0;
    const tokens3 = tokens.all();
    for (let index = 0; index < tokens3.length; index++) {
      const token = tokens3[index];
      const text = this.textOf(token);
      if (isText(text, "!") || importantStart !== null) {
        importantStart = importantStart ?? index;
        importantEnd = index + 1;
      }
      if (isText(text, "important")) break;
    }
    if (importantStart !== null) {
      const combined = new Token(
        { kind: TokenKindTag.Word },
        Range.new(tokens.room[importantStart].range.start, tokens.room[importantEnd - 1].range.end),
        tokens.room[importantStart].start,
        tokens.room[importantStart].last,
        /* inline */ false,
      );
      const tokens2: Lasting<Token[]> = [combined];
      tokens.splice(importantStart, importantEnd, vecOf(tokens2));
    }
    // `/(!\s*important)$/i`
    const tokens4 = tokens.all();
    const importantIndex = positionFrom(0, tokens4.length, i => {
      const text = this.textOf(tokens4[i]);
      return (
        text.length >= 9 &&
        eqIgnoreAsciiCase(cut(text, text.length - 9), letters("important")) &&
        endsWithText(trimJsWhitespaceEnd(cut(text, 0, text.length - 9)), "!")
      );
    });
    const important = importantIndex !== null && importantIndex > 0 ? tokens.remove(importantIndex).range : null;
    const tokens5 = tokens.all();
    for (let i = tokens5.length - 1; i >= 0; i--) {
      const token = tokens5[i];
      this.tokenizer.back(token);
    }
    const firstNextToken = this.tokenizer.nextToken(false);
    if (firstNextToken instanceof ThrownRejected) return firstNextToken;
    if (firstNextToken === null) {
      this.atEnd();
      return new ThrownRejected(true);
    }
    const result = this.lessAtrule(firstNextToken, Range.new((firstNextToken.range.start + 1) >>> 0, firstNextToken.range.end));
    if (result instanceof ThrownRejected) return result;
    const node = this.node(this.lastNode);
    node.mixin = true;
    node.identifier = identifier;
    if (important !== null) {
      node.important = true;
      node.rawImportant = important as Range | null;
    }
    return true;
  }

  /**
   * The first half of `rule`. Returns true if `tokens` ends with the `@{` of an interpolation. In that case those
   * two tokens are removed, and the tokenizer's next token is the whole interpolation.
   */
  lessRuleInterpolation(this: Pinned<Parser>, tokens: Pinned<Vec<Token>>): boolean | ThrownRejected {
    if (tokens.length < 2) return false;
    const prev = tokens.room[tokens.length - 2];
    const last = tokens.room[tokens.length - 1];
    if (prev.kind.kind !== TokenKindTag.AtWord || !last.is(ch("{"))) return false;
    this.tokenizer.back(last);
    const isInterpolation = this.lessInterpolation(prev);
    if (isInterpolation instanceof ThrownRejected) return isInterpolation;
    if (isInterpolation) tokens.truncate(tokens.length - 2);
    return isInterpolation;
  }

  lessRule(this: Pinned<Parser>, tokens: Pinned<Vec<Token>>): true | ThrownRejected {
    const result = this.baseRule(tokens);
    if (result instanceof ThrownRejected) return result;
    const at = this.lastNode;
    const node = this.nodes.room[at];
    node.extend = hasExtend(node.cleanSelector ?? this.texts.of(node.selector), letters(":extend("));
    return true;
  }

  /** `isInlineComment` */
  lessInlineComment(this: Pinned<Parser>, token: Token): boolean | ThrownRejected {
    const text = this.textOf(token);
    if (token.kind.kind === TokenKindTag.Word && startsWithText(text, "//")) {
      let end: u32 = token.range.start;
      let remainingInput: usize | null = null;
      let current: Token | null = token;
      for (;;) {
        if (current === null) break;
        const text = this.textOf(current);
        const lineBreak = indexOfCharUsize(text, 10);
        if (lineBreak !== null) {
          // `/['"].*\r?\n/`: a string that continues on the next line.
          const lastLineBreak = immutableLastIndexOfChar(text, 10) ?? lineBreak;
          if (indexOfAny(cut(text, 0, lastLineBreak), letters("'\"")) !== null) {
            end = (current.range.start + (lineBreak >>> 0)) >>> 0;
            remainingInput = end;
          } else {
            this.tokenizer.back(current);
          }
          break;
        }
        end = current.range.end;
        const result = this.tokenizer.nextToken(true);
        if (result instanceof ThrownRejected) return result;
        current = result;
      }
      const id = this.newNode(Kind.Comment, token.start);
      const text2 = this.trimmed(Range.new((token.range.start + 2) >>> 0, end));
      const node = this.node(id);
      node.inline = true;
      node.text = text2;
      // From here on, `postcss-less` counts offsets from the start of the remaining text.
      if (remainingInput !== null) {
        this.tokenizer.pos = remainingInput;
        this.tokenizer.shift = remainingInput;
        this.tokenizer.buffer.length = 0;
        this.tokenizer.returned.length = 0;
        this.tokenizer.lastBadParen = null;
      }
      return true;
    }
    // Otherwise `next` is lost, as in `postcss-less`.
    if (isText(text, "/")) {
      const result = this.tokenizer.nextToken(true);
      if (result instanceof ThrownRejected) return result;
      if (result === null) {
        this.atEnd();
        return new ThrownRejected(true);
      }
      let next = result;
      if (next.kind.kind === TokenKindTag.Comment && startsWithText(this.textOf(next), "/*")) {
        next = next.withKind({ kind: TokenKindTag.Word });
        next = next.withRange(next.range.withStart((next.range.start + 1) >>> 0));
        token = token.withRange(token.range.withEnd((token.range.end + 1) >>> 0));
        this.tokenizer.back(next);
        const lessInlineComment2 = this.lessInlineComment(token);
        if (lessInlineComment2 instanceof ThrownRejected) return lessInlineComment2;
        return lessInlineComment2;
      }
    }
    return false;
  }
}

/**
 * How to parse `@prettier-placeholder-1-id`, which replaces a `${}` of a JavaScript template, at the start of a
 * statement.
 */
export const enum Placeholder {
  /** As an at-rule's name, so the at-rule extends to the next `;` or `{`. This is what `postcss` does. */
  AtRule,
  /** As a statement, together with any other placeholders after it on the same line. This is what oxfmt does. */
  Statement,
}

/** True if `name` is exactly a placeholder's name, without the `@`. */
function isPlaceholder(name: Bytes): boolean {
  "use inline";
  const rest = stripPrefix(name, "prettier-placeholder-");
  const number2 = rest !== null ? stripSuffix(rest, "-id") : null;
  return number2 !== null && number2.length !== 0 && number2.every(x => isAsciiDigit(x));
}

/**
 * `raw` in `postcss`. Returns the text of `tokens` without the comments that have a space next to them, or `null` if
 * that's the same as their full text.
 */
function clean(css: Bytes, tokens: Lasting<Token[]>, customProperty: boolean): Bytes | null {
  const endsWithSpace = !customProperty && tokens.length > 0 && tokens[tokens.length - 1].kind.kind === TokenKindTag.Space;
  if (!endsWithSpace && !tokens.some(x => x.kind.kind === TokenKindTag.Comment)) return null;
  const value = pinned(new Buf());
  let isClean: boolean = true;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.kind.kind === TokenKindTag.Space && i + 1 === tokens.length && !customProperty) {
      isClean = false;
    } else if (token.kind.kind === TokenKindTag.Comment) {
      let prev: Token | null;
      if (i >= 1) {
        const at = i - 1;
        prev = at < tokens.length ? tokens[at] : null;
      } else {
        prev = null;
      }
      let holds: boolean = prev === null || prev.kind.kind === TokenKindTag.Space;
      if (!holds) {
        const at = i + 1;
        const token = at < tokens.length ? tokens[at] : null;
        holds = token === null || token.kind.kind === TokenKindTag.Space;
      }
      if (holds || endsWithText(value.bytes(), ",")) isClean = false;
      else value.add(token.range.of(css));
    } else {
      value.add(token.range.of(css));
    }
  }
  return !isClean ? value.bytes() : null;
}

/** `/extend\(.+\)/i.test(text)` */
function hasExtend(text: Bytes, prefix: Bytes): boolean {
  const lower2 = pinned(mappedBytes(text, lower));
  let from: usize = 0;
  for (;;) {
    const at = indexOfFrom(lower2.bytes(), prefix, from);
    if (at === null) break;
    const rest = cut(lower2.room, at + prefix.length, lower2.length);
    const line = cut(rest, 0, indexOfAny(rest, letters("\n\r")) ?? rest.length);
    const lastIndex = immutableLastIndexOfChar(line, ch(")"));
    if (lastIndex !== null && lastIndex > 0) return true;
    from = at + 1;
  }
  return false;
}

/** Returns the offset of the first unclosed `(` or `[` in `tokens`. */
function unclosedBracket(tokens: Lasting<Token[]>): u32 {
  "use cold";
  const open = pinned(new Vec<[u8, Token]>());
  for (const token of tokens) {
    const kind = token.kind;
    switch (kind.kind) {
      case TokenKindTag.Control: {
        if (kind.value === ch("(")) {
          open.push([ch(")"), token]);
          continue;
        }
        if (kind.value === ch("[")) {
          open.push([ch("]"), token]);
          continue;
        }
        const control = kind.value;
        if (open.length > 0 && open.room[open.length - 1][0] === control) {
          if (open.length > 0) open.pop();
          continue;
        }
        break;
      }
    }
  }
  const at = open.length > 0 ? open.room[0][1] : tokens.length > 0 ? tokens[0] : null;
  return at !== null ? at.range.start : 0;
}

export function parse(css: Bytes, syntax: FormatCssParser, placeholder: Placeholder): Tree | ThrownSyntaxErrorSyntaxError {
  "use inline";
  const result = parseFrom(css, syntax, 0, false, placeholder);
  if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
  return result;
}

/**
 * Parses `--a: { .. }`, which spans from `start` to the end of `css`, as if it were the rule `a: { .. }`. Prettier
 * does this by rewriting the name and replacing everything before it with spaces.
 */
export function parseCustomPropertySet(css: Bytes, syntax: FormatCssParser, start: u32): Tree | ThrownSyntaxErrorSyntaxError {
  "use inline";
  const result = parseFrom(css, syntax, start, true, Placeholder.AtRule);
  if (result instanceof ThrownSyntaxErrorSyntaxError) return result;
  return result;
}

function parseFrom(
  css: Bytes,
  syntax: FormatCssParser,
  pos: usize,
  isCustomPropertySet: boolean,
  placeholder: Placeholder,
): Tree | ThrownSyntaxErrorSyntaxError {
  // Half of the `u32` range is reserved for `Texts.extra`, which is never longer than the text.
  if (css.length >= 0x7fffffff) return new ThrownSyntaxErrorSyntaxError(new SyntaxError(Message.TooLarge, 0));
  const parser = pinned(
    new Parser(
      css,
      new Texts(css, new Buf(), syntax !== FormatCssParser.Less),
      syntax,
      new Tokenizer(
        css,
        syntax,
        /* rejection */ SyntaxError.default(),
        pos,
        /* shift */ 0,
        /* buffer */ new Vec<Range>(),
        /* returned */ new Vec<Token | null>(),
        /* lastBadParen */ null,
        /* nextClose */ undefined,
      ),
      /* nodes */ roomy<Pinned<Node>>(0 + Math.trunc((css.length - Math.min(pos, css.length)) / 32) + 1),
      /* current */ 0,
      /* lastNode */ 0,
      /* spaces */ Range.default(),
      /* semicolon */ false,
      isCustomPropertySet,
      /* tokenBuffer */ new Vec<Token>(),
      placeholder,
    ),
  );
  parser.nodes.push(
    new Node(
      Kind.Root,
      /* parent */ 0,
      /* hasBlock */ true,
      /* firstChild */ 0,
      /* lastChild */ 0,
      /* nextSibling */ 0,
      /* start */ 0,
      /* end */ null,
      /* before */ Range.default(),
      /* after */ Range.default(),
      /* between */ Range.default(),
      /* semicolon */ false,
      /* text */ Range.default(),
      /* inline */ false,
      /* rawInline */ false,
      /* selector */ Range.default(),
      /* cleanSelector */ null,
      /* prop */ Range.default(),
      /* value */ Range.default(),
      /* cleanValue */ null,
      /* important */ false,
      /* rawImportant */ null,
      /* isNested */ false,
      /* name */ Range.default(),
      /* afterName */ Range.default(),
      /* params */ Range.default(),
      /* cleanParams */ null,
      /* extend */ false,
      /* mixin */ false,
      /* function_ */ false,
      /* variable */ false,
      /* valueSkips */ 0,
      /* identifier */ Range.default(),
      /* ownSemicolon */ false,
    ),
  );
  if (parser.parse() instanceof ThrownRejected) {
    return new ThrownSyntaxErrorSyntaxError(rejectionReason(new ToRejectionOfTokenizer(parser.tokenizer)));
  }

  return new Tree(parser.nodes.moved(), parser.texts.extra.moved());
}
