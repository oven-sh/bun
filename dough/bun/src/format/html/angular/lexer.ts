"use on demand";
"use among threads";
import {
  type Bytes,
  NOTHING,
  cut,
  isAsciiAlphanumeric,
  isAsciiDigit,
  isAsciiHexDigit,
  isAsciiLetter,
  isText,
} from "../../../../rust/bytes.ts";
import { holdsFor, unreachable } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { ch, subarray } from "dough";

export function equalsKind(kind: LexerKind, kind2: LexerKind): boolean {
  switch (kind.kind) {
    case LexerKindKind.Character:
      return kind2.kind === LexerKindKind.Character && kind.value === kind2.value;
    case LexerKindKind.Identifier:
      return kind2.kind === LexerKindKind.Identifier;
    case LexerKindKind.PrivateIdentifier:
      return kind2.kind === LexerKindKind.PrivateIdentifier;
    case LexerKindKind.Keyword:
      return kind2.kind === LexerKindKind.Keyword;
    case LexerKindKind.String:
      return kind2.kind === LexerKindKind.String;
    case LexerKindKind.TemplatePart:
      return kind2.kind === LexerKindKind.TemplatePart;
    case LexerKindKind.TemplateEnd:
      return kind2.kind === LexerKindKind.TemplateEnd;
    case LexerKindKind.Operator:
      return kind2.kind === LexerKindKind.Operator;
    case LexerKindKind.Number:
      return kind2.kind === LexerKindKind.Number;
    case LexerKindKind.RegExpBody:
      return kind2.kind === LexerKindKind.RegExpBody;
    case LexerKindKind.RegExpFlags:
      return kind2.kind === LexerKindKind.RegExpFlags;
    case LexerKindKind.Error:
      return kind2.kind === LexerKindKind.Error;
  }
}

export const enum LexerKindKind {
  /** One of `( ) [ ] { } , : ; .` */
  Character,
  Identifier,
  PrivateIdentifier,
  /** One of `KEYWORDS`. */
  Keyword,
  String,
  /** The text of a template up to a `${`. */
  TemplatePart,
  /** The text of a template up to its end. */
  TemplateEnd,
  /** The operator is the token's source text. */
  Operator,
  Number,
  RegExpBody,
  RegExpFlags,
  Error,
}
export type LexerKind =
  | { readonly kind: LexerKindKind.Character; readonly value: u8 }
  | { readonly kind: LexerKindKind.Identifier }
  | { readonly kind: LexerKindKind.PrivateIdentifier }
  | { readonly kind: LexerKindKind.Keyword }
  | { readonly kind: LexerKindKind.String }
  | { readonly kind: LexerKindKind.TemplatePart }
  | { readonly kind: LexerKindKind.TemplateEnd }
  | { readonly kind: LexerKindKind.Operator }
  | { readonly kind: LexerKindKind.Number }
  | { readonly kind: LexerKindKind.RegExpBody }
  | { readonly kind: LexerKindKind.RegExpFlags }
  | { readonly kind: LexerKindKind.Error };

export class Token implements Value {
  constructor(
    readonly kind: LexerKind,
    readonly start: u32,
    readonly end: u32,
  ) {}
}

function isKeyword(name: Bytes): boolean {
  if (
    isText(name, "var") ||
    isText(name, "let") ||
    isText(name, "as") ||
    isText(name, "null") ||
    isText(name, "undefined") ||
    isText(name, "true") ||
    isText(name, "false") ||
    isText(name, "if") ||
    isText(name, "else") ||
    isText(name, "this") ||
    isText(name, "typeof") ||
    isText(name, "void") ||
    isText(name, "in") ||
    isText(name, "instanceof")
  )
    return true;
  return false;
}

function isIdentifierStart(byte: u8): boolean {
  "use inline";
  return isAsciiLetter(byte) || byte === 95 || byte === 36;
}

function isIdentifierPart(byte: u8): boolean {
  "use inline";
  return isAsciiAlphanumeric(byte) || byte === 95 || byte === 36;
}

/** The construct that a `}` closes. */
const enum Brace {
  Expression,
  Interpolation,
}

class Scanner implements Value {
  constructor(
    readonly input: Bytes,
    public index: usize,
    readonly tokens: Pinned<Vec<Token>>,
    /** Offsets of characters that are whitespace to Angular but not to TypeScript. */
    readonly angularOnlyWhitespace: Pinned<Vec<u32>>,
    readonly braceStack: Inline<Pinned<Vec<Brace>>>,
  ) {}

  /** Returns 0 at the end, the same as for a NUL. */
  peek(this: Pinned<Scanner>): u8 {
    "use inline";
    const at = this.index;
    return at < this.input.length ? this.input[at] : 0;
  }

  advance(this: Pinned<Scanner>): void {
    this.index++;
  }

  token(this: Pinned<Scanner>, kind: LexerKind, start: usize): Token {
    "use inline";
    return new Token(kind, start >>> 0, Math.min(this.index, this.input.length) >>> 0);
  }

  /** `start` is where the invalid text starts. */
  error(this: Pinned<Scanner>, start: usize): Token {
    return this.token({ kind: LexerKindKind.Error }, start);
  }

  scanToken(this: Pinned<Scanner>): Token | null {
    for (;;) {
      if (this.index > this.input.length) return null;
      const x = cut(this.input, this.index);
      if (x.length === 0) return null;
      if (x.length >= 1 && ((x[0] >= 9 && x[0] <= 13) || x[0] === ch(" "))) {
        this.index++;
      } else if (x.length >= 1 && x[0] <= ch(" ")) {
        this.angularOnlyWhitespace.push(this.index >>> 0);
        this.index++;
      } else if (x.length >= 2 && x[0] === 194 && x[1] === 160) {
        // A no-break space.
        this.index += 2;
      } else {
        break;
      }
    }
    const peek = this.peek();
    const start = this.index;
    if (isIdentifierStart(peek)) return this.scanIdentifier();
    if (isAsciiDigit(peek)) return this.scanNumber(start);
    arm: {
      switch (peek) {
        case ch("."):
          this.advance();
          if (isAsciiDigit(this.peek())) return this.scanNumber(start);
          if (this.peek() !== ch(".")) return this.token({ kind: LexerKindKind.Character, value: ch(".") }, start);
          this.advance();
          if (this.peek() !== ch(".")) return this.error(start);
          this.advance();
          return this.token({ kind: LexerKindKind.Operator }, start);
        case ch("("):
        case ch(")"):
        case ch("["):
        case ch("]"):
        case ch(","):
        case ch(":"):
        case ch(";"):
          this.advance();
          return this.token({ kind: LexerKindKind.Character, value: peek }, start);
        case ch("{"):
          this.braceStack.push(Brace.Expression);
          this.advance();
          return this.token({ kind: LexerKindKind.Character, value: peek }, start);
        case ch("}"): {
          this.advance();
          const brace = this.token({ kind: LexerKindKind.Character, value: peek }, start);
          if ((this.braceStack.length > 0 ? this.braceStack.pop() : null) !== Brace.Interpolation) return brace;
          this.tokens.push(brace);
          return this.scanTemplateLiteralPart(this.index);
        }
        case ch("'"):
        case ch('"'):
          return this.scanString();
        case ch("`"):
          this.advance();
          return this.scanTemplateLiteralPart(start);
        case ch("#"):
          this.advance();
          if (!isIdentifierStart(this.peek())) return this.error(start);
          while (isIdentifierPart(this.peek())) {
            this.advance();
          }
          return this.token({ kind: LexerKindKind.PrivateIdentifier }, start);
        case ch("/"):
          if (this.isStartOfRegex()) {
            return this.scanRegex(start);
          }
          break arm;
        case ch("+"):
        case ch("-"):
        case ch("%"):
        case ch("<"):
        case ch(">"):
          break arm;
        case ch("^"):
          this.advance();
          return this.token({ kind: LexerKindKind.Operator }, start);
        case ch("*"):
          this.advance();
          if (this.peek() === ch("*")) this.advance();
          if (this.peek() === ch("=")) this.advance();
          return this.token({ kind: LexerKindKind.Operator }, start);
        case ch("?"): {
          this.advance();
          const peek = this.peek();
          if (peek === ch("?")) {
            this.advance();
            if (this.peek() === ch("=")) {
              this.advance();
            }
          } else if (peek === ch(".")) {
            this.advance();
          }
          return this.token({ kind: LexerKindKind.Operator }, start);
        }
        case ch("!"):
          return this.scanComplexOperator(start, ch("="), ch("="));
        case ch("="): {
          // Skip the whole non-ASCII character.
          this.advance();
          const peek = this.peek();
          if (peek === ch(">")) {
            this.advance();
          } else if (peek === ch("=")) {
            this.advance();
            if (this.peek() === ch("=")) this.advance();
          }
          return this.token({ kind: LexerKindKind.Operator }, start);
        }
        case ch("&"):
        case ch("|"):
          return this.scanComplexOperator(start, peek, ch("="));
        default:
          this.advance();
          for (;;) {
            const peek = this.peek();
            if (!(peek >= 128 && peek <= 191)) break;
            this.advance();
          }
          return this.error(start);
      }
      unreachable();
    }
    return this.scanComplexOperator(start, ch("="), null);
  }

  scanComplexOperator(this: Pinned<Scanner>, start: usize, two: u8, three: u8 | null): Token {
    this.advance();
    if (this.peek() === two) this.advance();
    if (three !== null && this.peek() === three) this.advance();
    return this.token({ kind: LexerKindKind.Operator }, start);
  }

  scanIdentifier(this: Pinned<Scanner>): Token {
    const start = this.index;
    this.advance();
    while (isIdentifierPart(this.peek())) {
      this.advance();
    }
    const isKeyword2 = start <= this.index && this.index <= this.input.length && isKeyword(cut(this.input, start, this.index));
    return this.token(isKeyword2 ? { kind: LexerKindKind.Keyword } : { kind: LexerKindKind.Identifier }, start);
  }

  /** `start` is where the number starts, which is one character back if that's a `.`. */
  scanNumber(this: Pinned<Scanner>, start: usize): Token {
    const input = this.input;
    this.advance();
    outer: for (;;) {
      switch (this.peek()) {
        case ch("0"):
        case ch("1"):
        case ch("2"):
        case ch("3"):
        case ch("4"):
        case ch("5"):
        case ch("6"):
        case ch("7"):
        case ch("8"):
        case ch("9"):
        case ch("."):
          break;
        case ch("_"): {
          const at = this.index - 1;
          if (
            !(at < input.length && isAsciiDigit(input[at])) ||
            holdsFor(this.index + 1, at => !(at < input.length && isAsciiDigit(input[at])))
          )
            return this.error(start);
          break;
        }
        case ch("e"):
        case ch("E"): {
          this.advance();
          const peek = this.peek();
          if (peek === 45 || peek === 43) this.advance();
          if (!isAsciiDigit(this.peek())) return this.error(start);
          break;
        }
        default:
          break outer;
      }
      this.advance();
    }
    return this.token({ kind: LexerKindKind.Number }, start);
  }

  /** Scans what follows a `\`. Returns false if it's invalid. */
  scanStringBackslash(this: Pinned<Scanner>): boolean {
    this.advance();
    if (this.peek() !== ch("u")) {
      this.advance();
      return true;
    }
    const from = this.index + 1;
    const rest = from <= this.input.length ? cut(this.input, from) : NOTHING;
    const hex = cut(rest, 0, Math.min(rest.length, 4));
    if (hex.length === 0 || !hex.every(x => isAsciiHexDigit(x))) return false;
    this.index += 5;
    return true;
  }

  scanString(this: Pinned<Scanner>): Token {
    const quote = this.peek();
    const start = this.index;
    this.advance();
    while (this.peek() !== quote) {
      const peek = this.peek();
      if (peek === ch("\\")) {
        if (!this.scanStringBackslash()) {
          return this.error(start);
        }
      } else {
        if (peek === 0) return this.error(start);
        this.advance();
      }
    }
    this.advance();
    return this.token({ kind: LexerKindKind.String }, start);
  }

  scanTemplateLiteralPart(this: Pinned<Scanner>, start: usize): Token {
    while (this.peek() !== ch("`")) {
      switch (this.peek()) {
        case ch("\\"):
          if (!this.scanStringBackslash()) return this.error(start);
          break;
        case ch("$"): {
          const dollar = this.index;
          this.advance();
          if (this.peek() === ch("{")) {
            this.braceStack.push(Brace.Interpolation);
            this.tokens.push(new Token({ kind: LexerKindKind.TemplatePart }, start >>> 0, dollar >>> 0));
            this.advance();
            return this.token({ kind: LexerKindKind.Operator }, dollar);
          }
          break;
        }
        case 0:
          return this.error(start);
        default:
          this.advance();
      }
    }
    this.advance();
    return this.token({ kind: LexerKindKind.TemplateEnd }, start);
  }

  isStartOfRegex(this: Pinned<Scanner>): boolean {
    if (this.tokens.length === 0) return true;
    if (this.tokens.length >= 1) {
      const previous = this.tokens.room[this.tokens.length - 1];
      const before = subarray(this.tokens.room, 0, this.tokens.length - 1);
      if (
        previous.kind.kind === LexerKindKind.Operator &&
        previous.start <= previous.end &&
        previous.end <= this.input.length &&
        isText(cut(this.input, previous.start, previous.end), "!")
      ) {
        // Here `!` negates what follows. After one of these tokens it's a non-null assertion on what comes
        // before.
        const holds =
          before.length > 0 &&
          holdsFor(
            before[before.length - 1].kind,
            it => it.kind === LexerKindKind.Identifier || (it.kind === LexerKindKind.Character && (it.value === 41 || it.value === 93)),
          );
        return !holds;
      }
    }
    if (this.tokens.length < 1) unreachable();
    const previous = this.tokens.room[this.tokens.length - 1];
    const kind = previous.kind;
    if (
      kind.kind === LexerKindKind.Operator ||
      (kind.kind === LexerKindKind.Character && (kind.value === 40 || kind.value === 91 || kind.value === 44 || kind.value === 58))
    )
      return true;
    return false;
  }

  scanRegex(this: Pinned<Scanner>, start: usize): Token {
    this.advance();
    let isInEscape: boolean = false;
    let isInCharacterClass: boolean = false;
    outer: for (;;) {
      const peek = this.peek();
      matched: {
        switch (peek) {
          case 0:
            return this.error(start);
        }
        if (isInEscape) {
          isInEscape = false;
          break matched;
        }
        switch (peek) {
          case ch("\\"):
            isInEscape = true;
            break matched;
          case ch("["):
            isInCharacterClass = true;
            break matched;
          case ch("]"):
            isInCharacterClass = false;
            break matched;
          case ch("/"):
            if (!isInCharacterClass) break outer;
            break;
        }
      }
      this.advance();
    }
    this.advance();
    const body = this.token({ kind: LexerKindKind.RegExpBody }, start);
    if (!isAsciiLetter(this.peek())) return body;
    this.tokens.push(body);
    const flagsStart = this.index;
    while (isAsciiLetter(this.peek())) this.advance();
    return this.token({ kind: LexerKindKind.RegExpFlags }, flagsStart);
  }
}

/**
 * Appends the tokens of `input` to `tokens`. Appends to `angularOnlyWhitespace` the offset of every character
 * between tokens that's whitespace to Angular but not to TypeScript.
 */
export function tokenize(input: Bytes, tokens: Pinned<Vec<Token>>, angularOnlyWhitespace: Pinned<Vec<u32>>): void {
  "use inline";
  const scanner = pinned(new Scanner(input, /* index */ 0, tokens, angularOnlyWhitespace, /* braceStack */ new Vec<Brace>()));
  for (let token = scanner.scanToken(); token !== null; token = scanner.scanToken()) scanner.tokens.push(token);
}
