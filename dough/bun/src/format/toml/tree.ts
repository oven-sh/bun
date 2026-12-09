"use on demand";
"use among threads";
import { type Bytes, NOTHING, cut, isText, startsWith } from "../../../rust/bytes.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { indexOfAny } from "../../bun-core/string/immutable.ts";
import type { StackCheck } from "../../bun-core/util.ts";
import { FormatErrorKind, ThrownFormatError } from "../index.ts";
import { checkForTree } from "../stack.ts";
import { BOM } from "../text.ts";
import { isSafeToRecurse } from "../../model/core/util.ts";
import { type Token, TokenKind } from "../../parsers/toml.ts";

export const enum Kind {
  /** `[a]` or `[[a]]` */
  Header,
  /** `a = 1` */
  Entry,
  Key,
  Value,
  Array,
  InlineTable,
  /** A token that's copied verbatim. */
  Text,
  /** `[` of an array, `{` */
  Open,
  /** `]` of an array, `}` */
  Close,
  Comma,
  Comment,
  /** `\n` or `\r\n`, any number of times. */
  LineBreaks,
}

export class Element implements Value {
  constructor(
    readonly kind: Kind,
    /** The token's span. Empty for a node. */
    readonly start: u32,
    readonly end: u32,
    /** Index of the first element after this one and its descendants. */
    readonly next: u32,
  ) {}

  withNext(value: u32): Element {
    "use inline";
    return new Element(this.kind, this.start, this.end, /* next */ value);
  }
}

class Builder implements Value {
  constructor(
    readonly text: Bytes,
    public tokens: Lasting<Token[]>,
    /** Offset just past the last token. */
    public at: usize,
    readonly elements: Inline<Pinned<Vec<Element>>>,
    readonly stackCheck: StackCheck,
  ) {}

  peek(this: Pinned<Builder>): TokenKind | null {
    "use inline";
    return this.tokens.length > 0 ? this.tokens[0].kind : null;
  }

  push(this: Pinned<Builder>, kind: Kind, start: usize, end: usize): void {
    const next = this.elements.length + 1;
    this.elements.push(new Element(kind, start >>> 0, end >>> 0, next));
  }

  start(this: Pinned<Builder>, kind: Kind): usize {
    "use inline";
    this.push(kind, this.at, this.at);
    return this.elements.length - 1;
  }

  finish(this: Pinned<Builder>, node: usize): void {
    "use inline";
    this.elements.room[node] = this.elements.room[node].withNext(this.elements.length);
  }

  /** Pushes the next token as `kind`. */
  token(this: Pinned<Builder>, kind: Kind): void {
    const left = this.tokens;
    if (left.length > 0) this.tokens = subarray(left, 1);
    if (left.length > 0) {
      const token = left[0];
      this.push(kind, token.start, token.end);
      this.at = token.end;
    }
  }

  /** Start of the next token. */
  gapEnd(this: Pinned<Builder>): usize {
    "use inline";
    const next = this.tokens.length > 0 ? this.tokens[0] : null;
    return next !== null ? next.start : this.text.length;
  }

  skipSpacesAndTabs(this: Pinned<Builder>): void {
    const rest = this.at <= this.text.length ? cut(this.text, this.at) : NOTHING;
    let count = 0;
    for (const item of rest) {
      if (!(item === 32 || item === 9)) break;
      count++;
    }
    this.at += count;
  }

  /** taplo's `step`: a comment after a token on the same line belongs to the token's node. */
  sameLineComment(this: Pinned<Builder>): void {
    this.skipSpacesAndTabs();
    if (this.at < this.gapEnd() && this.text[this.at] === ch("#")) {
      const rest = cut(this.text, this.at);
      const len = indexOfAny(rest, letters("\r\n")) ?? rest.length;
      this.push(Kind.Comment, this.at, this.at + len);
      this.at += len;
    }
  }

  /** Pushes the comments and line breaks up to the next token. */
  trivia(this: Pinned<Builder>): void {
    const end = this.gapEnd();
    for (;;) {
      this.sameLineComment();
      if (this.at >= end) return;
      const rest = cut(this.text, this.at, end);
      const x = rest[0];
      let len: usize;
      if (x === 10) {
        let count = 0;
        for (const item of rest) {
          if (item !== 10) break;
          count++;
        }
        len = count;
      } else {
        const count = Math.trunc(rest.length / 2);
        let count2 = 0;
        for (let i = 0; i < count; i++) {
          if (!isText(rest.subarray(i * 2, (i + 1) * 2), "\r\n")) break;
          count2++;
        }
        len = 2 * count2;
      }
      // Nothing else can appear between two tokens.
      if (len === 0) {
        this.at = end;
        return;
      }
      this.push(Kind.LineBreaks, this.at, this.at + len);
      this.at += len;
    }
  }

  key(this: Pinned<Builder>): void {
    const key = this.start(Kind.Key);
    for (;;) {
      const peek = this.peek();
      if (!(peek !== null && (peek === TokenKind.Key || peek === TokenKind.Dot))) break;
      this.token(Kind.Text);
    }
    this.finish(key);
  }

  /** `a = 1` */
  keyAndValue(this: Pinned<Builder>): void {
    this.key();
    const left = this.tokens;
    if (left.length > 0) this.tokens = subarray(left, 1);
    if (left.length > 0) {
      const equals = left[0];
      this.at = equals.end;
    }
    this.value();
  }

  value(this: Pinned<Builder>): void {
    const start = this.start(Kind.Value);
    const peek = this.peek();
    if (peek !== null && peek === TokenKind.ArrayOpen) {
      this.container(Kind.Array);
    } else if (peek !== null && peek === TokenKind.InlineOpen) {
      this.container(Kind.InlineTable);
    } else {
      this.token(Kind.Text);
      this.sameLineComment();
    }
    this.finish(start);
  }

  /** An array or an inline table. */
  container(this: Pinned<Builder>, kind: Kind): void {
    if (!isSafeToRecurse(this.stackCheck)) throw new ThrownFormatError({ kind: FormatErrorKind.NestedTooDeeply });
    const container = this.start(kind);
    this.token(Kind.Open);
    for (;;) {
      this.trivia();
      const peek = this.peek();
      if (peek !== null && peek === TokenKind.Comma) {
        this.token(Kind.Comma);
      } else if (peek !== null && peek === TokenKind.Key) {
        const entry = this.start(Kind.Entry);
        this.keyAndValue();
        this.finish(entry);
      } else {
        if ((peek !== null && (peek === TokenKind.ArrayClose || peek === TokenKind.InlineClose)) || peek === null) break;
        this.value();
      }
    }
    this.token(Kind.Close);
    this.finish(container);
  }
}

/** `tokens` must be the tokens of `text`. */
export function build(text: Bytes, tokens: Lasting<Token[]>): Vec<Element> {
  const builder = pinned(
    new Builder(
      text,
      tokens,
      /* at */ startsWith(text, BOM) ? BOM.length : 0,
      /* elements */ roomy<Element>(tokens.length * 2),
      /* stackCheck */ checkForTree(),
    ),
  );
  for (;;) {
    builder.trivia();
    const kind = builder.peek();
    if (kind === null) return builder.elements.moved();
    if (kind === TokenKind.Key) {
      const entry = builder.start(Kind.Entry);
      builder.keyAndValue();
      builder.sameLineComment();
      builder.finish(entry);
    } else {
      const header = builder.start(Kind.Header);
      builder.token(Kind.Text);
      builder.key();
      builder.token(Kind.Text);
      builder.sameLineComment();
      builder.finish(header);
    }
  }
}
