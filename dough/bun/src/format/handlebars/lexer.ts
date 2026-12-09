"use on demand";
"use among threads";
import { stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, cut, endsWithText, isAsciiAlphanumeric, isAsciiDigit, startsWithText } from "../../../rust/bytes.ts";
import { holdsFor } from "../../../rust/core.ts";
import type { Aim } from "../../../rust/pointers.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, letters, u64 } from "dough";
import { indexOf, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { jsWhitespaceLen } from "../../bun-core/string/immutable/whitespace.ts";
import { arrayBitSetHas, arrayBitSetOf, arrayBitSetWithRange } from "../../collections/bit-set.ts";
import { ErrorKind, type HandlebarsError, ThrownHandlebarsError } from "./index.ts";
import { Message, type SyntaxError, rejectionNote } from "../syntax-error.ts";
import { leadingWhiteSpaceLen } from "../text.ts";

export const enum TokenKind {
  /** `start..end` is its value, which excludes a backslash that escapes what follows. */
  Content,
  Comment,
  OpenSexpr,
  CloseSexpr,
  OpenRawBlock,
  CloseRawBlock,
  EndRawBlock,
  OpenPartial,
  OpenPartialBlock,
  OpenBlock,
  OpenEndBlock,
  Inverse,
  OpenInverse,
  OpenInverseChain,
  OpenUnescaped,
  Open,
  Equals,
  Id,
  Sep,
  PrivateSep,
  CloseUnescaped,
  Close,
  String,
  Data,
  Boolean,
  Undefined,
  Null,
  Number,
  OpenBlockParams,
  CloseBlockParams,
  Eof,
}

export class Token implements Value {
  constructor(
    readonly kind: TokenKind,
    readonly start: u32,
    readonly end: u32,
  ) {}
}

const enum State {
  Initial,
  Mu,
  Emu,
  Com,
  Raw,
}

/** The ASCII bytes that `[^\s!"#%-,\.\/;->@\[-\^`\{-~]` matches. */
const ASCII_OF_ID: Lasting<u64[]> = arrayBitSetWithRange(
  arrayBitSetWithRange(
    arrayBitSetWithRange(arrayBitSetWithRange(arrayBitSetWithRange(arrayBitSetOf(letters("$-:?_\x7f")), 0, 8), 14, 31), ch("0"), ch("9")),
    ch("A"),
    ch("Z"),
  ),
  ch("a"),
  ch("z"),
);

/** Returns how many bytes at the start of `text` can be part of an `ID`. */
export function idLen(text: Bytes): usize {
  let from: usize = 0;
  for (;;) {
    let count = 0;
    for (let i = from; i < text.length; i++) {
      if (!arrayBitSetHas(ASCII_OF_ID, text[i])) break;
      count++;
    }
    from += count;
    if (from < text.length && text[from] >= 128 && jsWhitespaceLen(cut(text, from)) === 0) from++;
    else return from;
  }
}

/** `LOOKAHEAD`: `[=~}\s\/.)\]|]` */
function isLookahead(rest: Bytes): boolean {
  return (
    (rest.length > 0 &&
      (rest[0] === 61 ||
        rest[0] === 126 ||
        rest[0] === 125 ||
        rest[0] === 47 ||
        rest[0] === 46 ||
        rest[0] === 41 ||
        rest[0] === 93 ||
        rest[0] === 124)) ||
    jsWhitespaceLen(rest) > 0
  );
}

/** `LITERAL_LOOKAHEAD`: `[~}\s)\]]` */
function isLiteralLookahead(rest: Bytes): boolean {
  "use inline";
  return (rest.length > 0 && (rest[0] === 126 || rest[0] === 125 || rest[0] === 41 || rest[0] === 93)) || jsWhitespaceLen(rest) > 0;
}

/**
 * Returns the length of the `open(\\close|[^close])*close` match, where `text` starts with the opening character. The
 * match ends at the first `close` that has no backslash before it or, if there's none, at the last one that has.
 */
function delimitedLen(text: Bytes, close: u8): usize | null {
  let at: usize = 1;
  let lastEscaped: usize | null = null;
  while (at <= text.length) {
    const rest = cut(text, at);
    const index = indexOfCharUsize(rest, close);
    if (index === null) break;
    at += index + 1;
    if (text[at - 2] !== ch("\\")) return at;
    lastEscaped = at;
  }
  return lastEscaped;
}

class Lexer implements Value {
  constructor(
    readonly text: Bytes,
    readonly rejection: Aim<SyntaxError>,
    public at: usize,
    readonly states: Inline<Pinned<Vec<State>>>,
    readonly tokens: Pinned<Vec<Token>>,
    /** Cached offset of the next `\0` at or after `at`. */
    public nextNul: usize | null,
  ) {}

  push(this: Pinned<Lexer>, kind: TokenKind, start: usize, end: usize): void {
    "use inline";
    this.tokens.push(new Token(kind, start >>> 0, end >>> 0));
  }

  /** Adds a token of `len` bytes. */
  token(this: Pinned<Lexer>, kind: TokenKind, len: usize): void {
    "use inline";
    this.push(kind, this.at, this.at + len);
    this.at += len;
  }

  popState(this: Pinned<Lexer>): void {
    "use inline";
    if (this.states.length > 1) {
      if (this.states.length > 0) this.states.pop();
    }
  }

  /** True if `[^\x00]` matches all of `text[at..end]`. */
  isWithoutNul(this: Pinned<Lexer>, end: usize): boolean {
    const next = this.nextNul;
    let next2: usize;
    if (next !== null && next >= this.at) {
      next2 = next;
    } else {
      const index = indexOfCharUsize(cut(this.text, this.at), 0);
      next2 = index !== null ? this.at + index : this.text.length;
    }
    this.nextNul = next2;
    return next2 >= end;
  }

  find(this: Pinned<Lexer>, needle: Bytes, from: usize): usize | null {
    "use inline";
    if (from > this.text.length) return null;
    const index = indexOf(cut(this.text, from), needle);
    if (index === null) return null;
    return from + index;
  }

  /** Reports `message` at the lexer's position. */
  error(this: Pinned<Lexer>, message: Message): HandlebarsError {
    "use cold";
    rejectionNote(this.rejection, message, this.at >>> 0);
    return { kind: ErrorKind.Syntax, value: true };
  }

  initial(this: Pinned<Lexer>): true | ThrownHandlebarsError {
    const at = this.at;
    const mustache = this.find(letters("{{"), at);
    if (mustache === null) {
      if (!this.isWithoutNul(this.text.length)) return new ThrownHandlebarsError(this.error(Message.UnexpectedCharacter));
      this.token(TokenKind.Content, this.text.length - at);
      return true;
    }
    if (!this.isWithoutNul(mustache)) return new ThrownHandlebarsError(this.error(Message.UnexpectedCharacter));
    const content = cut(this.text, at, mustache);
    let end: usize;
    let state: State;
    if (endsWithText(content, "\\\\")) {
      end = mustache - 1;
      state = State.Mu;
    } else if (endsWithText(content, "\\")) {
      end = mustache - 1;
      state = State.Emu;
    } else {
      end = mustache;
      state = State.Mu;
    }
    this.states.push(state);
    if (end > at) this.push(TokenKind.Content, at, end);
    this.at = mustache;
    return true;
  }

  /** `[^\x00]{2,}?/("{{"|"\\{{"|"\\\\{{"|<<EOF>>)` */
  escapedMustache(this: Pinned<Lexer>): true | ThrownHandlebarsError {
    const first = this.at + 2;
    const mustache = this.find(letters("{{"), first);
    let end: usize;
    if (mustache === null) {
      end = this.text.length;
    } else {
      const all = this.text;
      const count = Math.min(mustache - first, 2);
      let count2 = 0;
      for (let i = 0; i < count; i++) {
        if (all[mustache - 1 - i] !== ch("\\")) break;
        count2++;
      }
      end = mustache - count2;
    }
    if (!this.isWithoutNul(end)) return new ThrownHandlebarsError(this.error(Message.UnexpectedCharacter));
    this.popState();
    this.token(TokenKind.Content, end - this.at);
    return true;
  }

  /** `[\s\S]*?"--"{RIGHT_STRIP}?"}}"` */
  comment(this: Pinned<Lexer>): true | ThrownHandlebarsError {
    let from: usize = this.at;
    for (;;) {
      const dashes = this.find(letters("--"), from);
      if (dashes === null) return new ThrownHandlebarsError(this.error(Message.UnclosedComment));
      const rest = cut(this.text, dashes + 2);
      const restLen = rest.length;
      const rest2 = stripPrefix(stripPrefix(rest, "~") ?? rest, "}}");
      if (rest2 !== null) {
        this.popState();
        this.token(TokenKind.Comment, dashes + 2 + (restLen - rest2.length) - this.at);
        return true;
      }
      from = dashes + 1;
    }
  }

  raw(this: Pinned<Lexer>): true | ThrownHandlebarsError {
    const rest = cut(this.text, this.at);
    const after = stripPrefix(rest, "{{{{");
    if (after !== null) {
      if (after.length !== 0) {
        if (after.length >= 1 && after[0] === ch("/")) {
          const name = cut(after, 1);
          const len = idLen(name);
          if (len > 0 && startsWithText(cut(name, len), "}}}}")) {
            this.popState();
            const isNested = this.states.length > 0 && this.states.room[this.states.length - 1] === State.Raw;
            this.token(isNested ? TokenKind.Content : TokenKind.EndRawBlock, 5 + len + 4);
            return true;
          }
        } else {
          this.states.push(State.Raw);
          this.token(TokenKind.Content, 4);
          return true;
        }
      }
    }
    const end = this.find(letters("{{{{"), this.at + 1);
    if (end === null) return new ThrownHandlebarsError(this.error(Message.UnclosedBlock));
    if (!this.isWithoutNul(end)) return new ThrownHandlebarsError(this.error(Message.UnexpectedCharacter));
    this.token(TokenKind.Content, end - this.at);
    return true;
  }

  /** Reads a token that starts with `{{`. */
  open(this: Pinned<Lexer>): true | ThrownHandlebarsError {
    const rest = cut(this.text, this.at);
    if (startsWithText(rest, "{{{{")) {
      this.token(TokenKind.OpenRawBlock, 4);
      return true;
    }
    const at = 2 < rest.length && rest[2] === ch("~") ? 3 : 2;
    if (at < rest.length && rest[at] === ch(">")) {
      this.token(TokenKind.OpenPartial, at + 1);
    } else if (at < rest.length && rest[at] === ch("#")) {
      const at2 = at + 1;
      if (at2 < rest.length && rest[at2] === ch(">")) this.token(TokenKind.OpenPartialBlock, at + 2);
      else if (at2 < rest.length && rest[at2] === ch("*")) this.token(TokenKind.OpenBlock, at + 2);
      else this.token(TokenKind.OpenBlock, at + 1);
    } else if (at < rest.length && rest[at] === ch("/")) {
      this.token(TokenKind.OpenEndBlock, at + 1);
    } else if (at < rest.length && rest[at] === ch("^")) {
      const from = at + 1;
      const from2 = from + leadingWhiteSpaceLen(cut(rest, from));
      const from3 = from2 < rest.length && rest[from2] === ch("~") ? from2 + 1 : from2;
      if (startsWithText(cut(rest, from3), "}}")) {
        const len = from3 + 2;
        this.popState();
        this.token(TokenKind.Inverse, len);
      } else {
        this.token(TokenKind.OpenInverse, at + 1);
      }
    } else if (at < rest.length && rest[at] === ch("{")) {
      this.token(TokenKind.OpenUnescaped, at + 1);
    } else if (at < rest.length && rest[at] === ch("&")) {
      this.token(TokenKind.Open, at + 1);
    } else if (at < rest.length && rest[at] === ch("!") && startsWithText(cut(rest, at), "!--")) {
      this.popState();
      this.states.push(State.Com);
    } else if (at < rest.length && rest[at] === ch("!")) {
      const end = indexOf(cut(rest, at + 1), letters("}}"));
      if (end === null) return new ThrownHandlebarsError(this.error(Message.UnclosedComment));
      this.popState();
      this.token(TokenKind.Comment, at + 1 + end + 2);
    } else if (at < rest.length && rest[at] === ch("*")) {
      this.token(TokenKind.Open, at + 1);
    } else {
      const keyword = at + leadingWhiteSpaceLen(cut(rest, at));
      const after = keyword + 4;
      if (!startsWithText(cut(rest, keyword), "else")) {
        this.token(TokenKind.Open, at);
      } else {
        // `\s*{RIGHT_STRIP}?"}}"`
        const from = after + leadingWhiteSpaceLen(cut(rest, after));
        const from2 = from < rest.length && rest[from] === ch("~") ? from + 1 : from;
        if (startsWithText(cut(rest, from2), "}}")) {
          const len = from2 + 2;
          this.popState();
          this.token(TokenKind.Inverse, len);
        } else {
          if (after < rest.length && holdsFor(rest[after], byte => isAsciiAlphanumeric(byte) || byte === ch("_"))) {
            this.token(TokenKind.Open, at);
          } else {
            this.token(TokenKind.OpenInverseChain, after);
          }
        }
      }
    }
    return true;
  }

  mustache(this: Pinned<Lexer>): true | ThrownHandlebarsError {
    const rest = cut(this.text, this.at);
    if (rest.length === 0) return new ThrownHandlebarsError(this.error(Message.UnexpectedEnd));
    const quote = rest[0];
    switch (quote) {
      case ch("("):
        this.token(TokenKind.OpenSexpr, 1);
        return true;
      case ch(")"):
        this.token(TokenKind.CloseSexpr, 1);
        return true;
      case ch("["): {
        const len = delimitedLen(rest, ch("]"));
        if (len === null) return new ThrownHandlebarsError(this.error(Message.UnclosedBracket));
        this.token(TokenKind.Id, len);
        return true;
      }
      case ch("{"):
        if (startsWithText(rest, "{{")) return this.open();
        break;
      case ch("}"):
        if (startsWithText(rest, "}}}}")) {
          this.popState();
          this.states.push(State.Raw);
          this.token(TokenKind.CloseRawBlock, 4);
          return true;
        }
        if (startsWithText(rest, "}}}") || startsWithText(rest, "}~}}")) {
          this.popState();
          this.token(TokenKind.CloseUnescaped, rest[1] === ch("~") ? 4 : 3);
          return true;
        }
        if (startsWithText(rest, "}}")) {
          this.popState();
          this.token(TokenKind.Close, 2);
          return true;
        }
        break;
      case ch("~"):
        if (startsWithText(rest, "~}}")) {
          this.popState();
          this.token(TokenKind.Close, 3);
          return true;
        }
        break;
      case ch("="):
        this.token(TokenKind.Equals, 1);
        return true;
      case ch("."):
        if (startsWithText(rest, "..")) {
          this.token(TokenKind.Id, 2);
          return true;
        }
        if (isLookahead(cut(rest, 1))) {
          this.token(TokenKind.Id, 1);
          return true;
        }
        if (startsWithText(rest, ".#")) {
          this.token(TokenKind.PrivateSep, 2);
          return true;
        }
        this.token(TokenKind.Sep, 1);
        return true;
      case ch("/"):
        this.token(TokenKind.Sep, 1);
        return true;
      case ch('"'):
      case ch("'"): {
        const len = delimitedLen(rest, quote);
        if (len === null) return new ThrownHandlebarsError(this.error(Message.UnclosedString));
        this.token(TokenKind.String, len);
        return true;
      }
      case ch("@"):
        this.token(TokenKind.Data, 1);
        return true;
      case ch("|"):
        this.token(TokenKind.CloseBlockParams, 1);
        return true;
    }
    if (jsWhitespaceLen(rest) > 0) {
      this.at += leadingWhiteSpaceLen(rest);
      return true;
    }
    const prefix = stripPrefix(rest, "true");
    if (prefix !== null && isLiteralLookahead(prefix)) {
      this.token(TokenKind.Boolean, 4);
      return true;
    }
    const restStripPrefix = stripPrefix(rest, "false");
    if (restStripPrefix !== null && isLiteralLookahead(restStripPrefix)) {
      this.token(TokenKind.Boolean, 5);
      return true;
    }
    const stripPrefix2 = stripPrefix(rest, "undefined");
    if (stripPrefix2 !== null && isLiteralLookahead(stripPrefix2)) {
      this.token(TokenKind.Undefined, 9);
      return true;
    }
    const stripPrefix3 = stripPrefix(rest, "null");
    if (stripPrefix3 !== null && isLiteralLookahead(stripPrefix3)) {
      this.token(TokenKind.Null, 4);
      return true;
    }
    const len = numberLen(rest);
    if (len !== null) {
      this.token(TokenKind.Number, len);
      return true;
    }
    const after = stripPrefix(rest, "as");
    if (after !== null) {
      const whitespaceLen = leadingWhiteSpaceLen(after);
      if (whitespaceLen > 0 && whitespaceLen < after.length && after[whitespaceLen] === ch("|")) {
        this.token(TokenKind.OpenBlockParams, 2 + whitespaceLen + 1);
        return true;
      }
    }
    const restLen = idLen(rest);
    if (restLen === 0 || !isLookahead(cut(rest, restLen))) {
      const message = restLen === rest.length ? Message.UnexpectedEnd : Message.UnexpectedCharacter;
      rejectionNote(this.rejection, message, (this.at + restLen) >>> 0);
      return new ThrownHandlebarsError({ kind: ErrorKind.Syntax, value: true });
    }
    this.token(TokenKind.Id, restLen);
    return true;
  }
}

/** `\-?[0-9]+(?:\.[0-9]+)?/{LITERAL_LOOKAHEAD}` */
function numberLen(text: Bytes): usize | null {
  const sign = bitOf(text.length > 0 && text[0] === ch("-"));
  let count = 0;
  for (let i = sign; i < text.length; i++) {
    if (!isAsciiDigit(text[i])) break;
    count++;
  }
  if (count === 0) return null;
  let len: usize = sign + count;
  if (len < text.length && text[len] === ch(".")) {
    const from = len + 1;
    let count = 0;
    for (let i = from; i < text.length; i++) {
      if (!isAsciiDigit(text[i])) break;
      count++;
    }
    if (count === 0) return null;
    len += 1 + count;
  }
  return isLiteralLookahead(cut(text, len)) ? len : null;
}

/** Writes the tokens of `text` to `tokens`, which must be empty. The last one is `Eof`. */
export function lex(text: Bytes, tokens: Pinned<Vec<Token>>, rejection: Aim<SyntaxError>): true | ThrownHandlebarsError {
  const lexer = pinned(new Lexer(text, rejection, /* at */ 0, /* states */ vecOf<State>([State.Initial]), tokens, /* nextNul */ null));
  for (;;) {
    const state = lexer.states.length > 0 ? lexer.states.room[lexer.states.length - 1] : State.Initial;
    if (lexer.at >= text.length) {
      // The grammar only accepts the end of the text in the initial state.
      if (state !== State.Initial) return new ThrownHandlebarsError(lexer.error(Message.UnexpectedEnd));
      lexer.token(TokenKind.Eof, 0);
      return true;
    }
    switch (state) {
      case State.Initial: {
        const result = lexer.initial();
        if (result instanceof ThrownHandlebarsError) return result;
        break;
      }
      case State.Mu: {
        const result = lexer.mustache();
        if (result instanceof ThrownHandlebarsError) return result;
        break;
      }
      case State.Emu: {
        const result = lexer.escapedMustache();
        if (result instanceof ThrownHandlebarsError) return result;
        break;
      }
      case State.Com: {
        const result = lexer.comment();
        if (result instanceof ThrownHandlebarsError) return result;
        break;
      }
      default: {
        const result = lexer.raw();
        if (result instanceof ThrownHandlebarsError) return result;
        break;
      }
    }
  }
}
