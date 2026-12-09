"use on demand";
"use among threads";
import { Buf, stripPrefix, zeros } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiDigit, isSame, isText, storeWtf8 } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { isAsciiCode } from "../../../../rust/formatting.ts";
import { fromU32, parseU32 } from "../../../../rust/integers.ts";
import { anyFrom } from "../../../../rust/lists.ts";
import { Vec, partitionPoint, pinned, vecOf } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { ch, latin1, letters, subarray } from "dough";
import { contains, immutableCountChar, indexOfAny, indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { trimJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import type { StackCheck } from "../../../bun-core/util.ts";
import { sortSliceByKey } from "../../../collections/index-sort.ts";
import { u32AndI32CmpOrd2 } from "../../../common/answers.ts";
import { LexerKindKind, Token, equalsKind, tokenize } from "./lexer.ts";
import { type Binding, BindingKind, Identifier, type Part, PartKind, withAliasOfPart, withFirstInCase } from "./microsyntax.ts";
import { ThrownParserFailed } from "../records.ts";
import { startsWithWhiteSpace } from "../../text.ts";
import { isSafeToRecurse } from "../../../model/core/util.ts";

function filled128Boolean(x: boolean): Lasting<boolean[]> {
  "use inline";
  return pinned(new Room128Boolean(new Array<boolean>(128).fill(x))).all;
}

/** The code to write for an expression. */
export const enum CodeKind {
  /** Prettier's output, for an expression whose document is a single string. */
  Printed,
  TypeScript,
}
export type Code =
  | { readonly kind: CodeKind.Printed; readonly value: Pinned<Buf> }
  | { readonly kind: CodeKind.TypeScript; readonly code: Pinned<Buf>; readonly displayCode: Pinned<Buf> | null };

export class Expression implements Value {
  constructor(
    readonly code: Code,
    /** Prettier's `hasNgSideEffect`: it contains a call or an assignment. */
    readonly hasSideEffect: boolean,
  ) {}
}

/** The kind of an expression, as far as it matters for where TypeScript needs parentheses to group it like Angular. */
const enum Shape {
  Pipe,
  Conditional,
  Or,
  And,
  Nullish,
  /** Any other binary operator. */
  Binary,
  /** `+a`, `-a` */
  Sign,
  /** `!a`, `typeof a`, `void a` */
  Prefix,
  Arrow,
  Assignment,
  Other,
}

class Operand implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
    readonly shape: Shape,
  ) {}
}

const enum ChangeKind {
  /** Insert `)` before the byte, to end the arguments of a pipe. */
  EndArguments,
  /**
   * Insert `)` before the byte. It's a space in `displayCode`, so code that looks at what follows an expression
   * sees the source text.
   */
  Close,
  /** Insert `(` before the byte. It's a space in `displayCode`. */
  Open,
  /** Replace the byte. */
  Put,
  /** Replace the byte, but keep showing the original. */
  Hide,
}
type Change =
  | { readonly kind: ChangeKind.EndArguments }
  | { readonly kind: ChangeKind.Close }
  | { readonly kind: ChangeKind.Open }
  | { readonly kind: ChangeKind.Put; readonly value: u8 }
  | { readonly kind: ChangeKind.Hide; readonly value: u8 };

class Edit implements Value {
  constructor(
    readonly at: u32,
    readonly change: Change,
  ) {}
}

/** Precedence levels of the binary operators, lowest first. */
const OR: u8 = 1;

const AND: u8 = 2;
const NULLISH: u8 = 3;
const EQUALITY: u8 = 4;
const RELATIONAL: u8 = 5;
const ADDITIVE: u8 = 6;
const MULTIPLICATIVE: u8 = 7;

/** True if TypeScript doesn't accept `name` as an identifier where it expects an expression or a parameter in a module. */
function isReservedWord(name: Bytes): boolean {
  if (
    isText(name, "as") ||
    isText(name, "do") ||
    isText(name, "if") ||
    isText(name, "in") ||
    isText(name, "for") ||
    isText(name, "let") ||
    isText(name, "new") ||
    isText(name, "try") ||
    isText(name, "var") ||
    isText(name, "case") ||
    isText(name, "else") ||
    isText(name, "enum") ||
    isText(name, "eval") ||
    isText(name, "null") ||
    isText(name, "this") ||
    isText(name, "true") ||
    isText(name, "void") ||
    isText(name, "with") ||
    isText(name, "await") ||
    isText(name, "break") ||
    isText(name, "catch") ||
    isText(name, "class") ||
    isText(name, "const") ||
    isText(name, "false") ||
    isText(name, "super") ||
    isText(name, "throw") ||
    isText(name, "while") ||
    isText(name, "yield") ||
    isText(name, "delete") ||
    isText(name, "export") ||
    isText(name, "import") ||
    isText(name, "public") ||
    isText(name, "return") ||
    isText(name, "static") ||
    isText(name, "switch") ||
    isText(name, "typeof") ||
    isText(name, "default") ||
    isText(name, "extends") ||
    isText(name, "finally") ||
    isText(name, "package") ||
    isText(name, "private") ||
    isText(name, "continue") ||
    isText(name, "debugger") ||
    isText(name, "function") ||
    isText(name, "arguments") ||
    isText(name, "interface") ||
    isText(name, "protected") ||
    isText(name, "undefined") ||
    isText(name, "implements") ||
    isText(name, "instanceof")
  )
    return true;
  return false;
}

/** `Binary.isAssignmentOperation` */
function isAssignmentOperation(operator: Bytes): boolean {
  "use inline";
  if (
    (operator.length === 1 && operator[0] === ch("=")) ||
    isText(operator, "+=") ||
    isText(operator, "-=") ||
    isText(operator, "*=") ||
    isText(operator, "/=") ||
    isText(operator, "%=") ||
    isText(operator, "**=") ||
    isText(operator, "&&=") ||
    isText(operator, "||=") ||
    isText(operator, "??=")
  )
    return true;
  return false;
}

/** `Parser._commentStart`: returns the start of the comment that runs to the end of `input`. */
export function commentStart(input: Bytes): usize | null {
  if (!contains(input, letters("//"))) return null;
  let outerQuote: u8 | null = null;
  for (let at = 0; at < input.length; at++) {
    const byte = input[at];
    if (byte === ch("/")) {
      const at2 = at + 1;
      if (at2 < input.length && input[at2] === ch("/") && outerQuote === null) return at;
    }
    if (outerQuote === byte) outerQuote = null;
    else if (outerQuote === null && (byte === 39 || byte === 34 || byte === 96)) outerQuote = byte as u8 | null;
  }
  return null;
}

export class Parser implements Value {
  constructor(
    readonly input: Bytes,
    readonly tokens: Inline<Pinned<Vec<Token>>>,
    readonly angularOnlyWhitespace: Inline<Pinned<Vec<u32>>>,
    public index: usize,
    /** `parseFlags & 1`: assignments are allowed and pipes aren't. */
    public isAction: boolean,
    /** The edits that turn the expression being parsed into TypeScript. */
    readonly edits: Inline<Pinned<Vec<Edit>>>,
    /** The number of calls and assignments parsed so far. */
    public sideEffects: u32,
    /**
     * The span of the most recently closed parentheses, and the span of their contents with any nested parentheses
     * stripped.
     */
    public lastParentheses: [[u32, u32], [u32, u32]],
    readonly stackCheck: StackCheck,
  ) {}

  /** Appends the decoded value of the string at `token`. */
  stringValue(this: Pinned<Parser>, token: Token, out: Pinned<Buf>): true | ThrownParserFailed {
    const textOf = this.textOf(token);
    if (textOf.length < 2) return new ThrownParserFailed(true);
    const content = cut(textOf, 1, textOf.length - 1);
    let rest = content;
    for (;;) {
      const at = indexOfCharUsize(rest, ch("\\"));
      if (at === null) break;
      out.add(cut(rest, 0, at));
      const from = at + 1;
      if (rest.length - from <= 0) return new ThrownParserFailed(true);
      const escaped = rest[from];
      const after = cut(rest, from + 1);
      rest = after;
      switch (escaped) {
        case ch("n"):
          out.push(10);
          break;
        case ch("f"):
          out.push(12);
          break;
        case ch("r"):
          out.push(13);
          break;
        case ch("t"):
          out.push(9);
          break;
        case ch("v"):
          out.push(11);
          break;
        case ch("u"): {
          let hex: string | null;
          if (4 <= rest.length) {
            const hex2 = cut(rest, 0, 4);
            hex = isUtf8(hex2) ? latin1(hex2) : null;
          } else {
            hex = null;
          }
          if (hex === null) return new ThrownParserFailed(true);
          // A lone surrogate can't be written as UTF-8.
          const u322 = parseU32(hex, 16);
          const character = u322 !== null ? fromU32(u322) : null;
          if (character === null) return new ThrownParserFailed(true);
          const room = zeros(4);
          const length = storeWtf8(room, character);
          out.addText(latin1(room.subarray(0, length)));
          rest = cut(rest, 4);
          break;
        }
        default:
          out.push(escaped);
      }
    }
    out.add(rest);
    return true;
  }

  expectTemplateBindingKey(this: Pinned<Parser>): Pinned<Identifier> | ThrownParserFailed {
    const source = pinned(new Buf());
    const start = this.inputIndex();
    for (;;) {
      const token = this.next();
      const kind = token.kind;
      if (kind.kind === LexerKindKind.Identifier || kind.kind === LexerKindKind.Keyword) {
        source.add(this.textOf(token));
      } else if (kind.kind === LexerKindKind.String) {
        const result = this.stringValue(token, source);
        if (result instanceof ThrownParserFailed) return result;
      } else {
        return new ThrownParserFailed(true);
      }
      this.advance();
      if (!this.consumeOptionalOperator(letters("-"))) return new Identifier(source.moved(), start);
      source.push(ch("-"));
    }
  }

  consumeStatementTerminator(this: Pinned<Parser>): void {
    "use inline";
    this.consumeOptionalCharacter(ch(";")) || this.consumeOptionalCharacter(ch(","));
  }

  parseAsBinding(this: Pinned<Parser>, value: Pinned<Identifier>): Binding | null | ThrownParserFailed {
    if (!this.isKeyword(letters("as"))) return null;
    this.advance();
    const key = this.expectTemplateBindingKey();
    if (key instanceof ThrownParserFailed) return key;
    this.consumeStatementTerminator();
    return { kind: BindingKind.Variable, start: value.start, key, value: pinned(value.clone()) };
  }

  parseLetBinding(this: Pinned<Parser>): Binding | null | ThrownParserFailed {
    if (!this.isKeyword(letters("let"))) return null;
    const start = this.inputIndex();
    this.advance();
    const key = this.expectTemplateBindingKey();
    if (key instanceof ThrownParserFailed) return key;
    const consumeOptionalOperator = this.consumeOptionalOperator(letters("="));
    let value: Pinned<Identifier> | null;
    if (consumeOptionalOperator) {
      const expectTemplateBindingKey = this.expectTemplateBindingKey();
      if (expectTemplateBindingKey instanceof ThrownParserFailed) return expectTemplateBindingKey;
      value = expectTemplateBindingKey;
    } else {
      value = null;
    }
    this.consumeStatementTerminator();
    return { kind: BindingKind.Variable, start, key, value };
  }

  parseDirectiveKeywordBindings(this: Pinned<Parser>, key: Pinned<Identifier>, bindings: Pinned<Vec<Binding>>): true | ThrownParserFailed {
    this.consumeOptionalCharacter(ch(":"));
    // `getDirectiveBoundTarget`
    const x = this.isAtEnd() || this.isKeyword(letters("as")) || this.isKeyword(letters("let"));
    let value: Expression | null;
    if (x) {
      value = null;
    } else {
      const firstToken = this.index;
      const operand = this.parsePipe();
      if (operand instanceof ThrownParserFailed) return operand;
      value = this.finish(firstToken, operand, false);
    }
    let end: u32 = this.inputIndex();
    const asBinding = this.parseAsBinding(key);
    if (asBinding instanceof ThrownParserFailed) return asBinding;
    if (asBinding === null) {
      this.consumeStatementTerminator();
      end = this.inputIndex();
    }
    bindings.push({ kind: BindingKind.Expression, end, key, value });
    if (asBinding !== null) bindings.push(asBinding);
    return true;
  }

  parseTemplateBindings(this: Pinned<Parser>): Pinned<Vec<Binding>> | ThrownParserFailed {
    const bindings = pinned(new Vec<Binding>());
    const templateKey = pinned(new Identifier(new Buf(), 0));
    const result = this.parseDirectiveKeywordBindings(templateKey, bindings);
    if (result instanceof ThrownParserFailed) return result;
    while (!this.isAtEnd()) {
      const binding = this.parseLetBinding();
      if (binding instanceof ThrownParserFailed) return binding;
      if (binding !== null) {
        bindings.push(binding);
      } else {
        const key = this.expectTemplateBindingKey();
        if (key instanceof ThrownParserFailed) return key;
        const binding = this.parseAsBinding(key);
        if (binding instanceof ThrownParserFailed) return binding;
        if (binding !== null) {
          bindings.push(binding);
        } else {
          key.source.become(withFirstInCase(key.source.bytes(), true));
          const directiveKeywordBindings = this.parseDirectiveKeywordBindings(key, bindings);
          if (directiveKeywordBindings instanceof ThrownParserFailed) return directiveKeywordBindings;
        }
      }
      this.consumeStatementTerminator();
    }
    return bindings;
  }

  /** `input` is the whole text, and `len` is how much of it isn't a comment. */
  static new(input: Bytes, len: usize, isAction: boolean, stackCheck: StackCheck): Parser {
    const tokens = pinned(new Vec<Token>());
    const angularOnlyWhitespace = pinned(new Vec<u32>());
    tokenize(len <= input.length ? cut(input, 0, len) : input, tokens, angularOnlyWhitespace);
    return new Parser(
      input,
      tokens.moved(),
      angularOnlyWhitespace.moved(),
      /* index */ 0,
      isAction,
      /* edits */ new Vec<Edit>(),
      /* sideEffects */ 0,
      /* lastParentheses */ [
        [0, 0],
        [0, 0],
      ],
      stackCheck,
    );
  }

  /** Returns the `body` of the `NGMicrosyntax` that `angular-estree-parser` builds from the text. */
  parseMicrosyntax(this: Pinned<Parser>): Pinned<Vec<Part>> | ThrownParserFailed {
    const result = this.parseTemplateBindings();
    if (result instanceof ThrownParserFailed) return result;
    let bindings = vecOf(result.all()).all();
    const binding = bindings.length > 0 ? bindings[0] : null;
    if (binding !== null && binding.kind === BindingKind.Expression) {
      const end = binding.end;
      if (trimJsWhitespace(end <= this.input.length ? cut(this.input, 0, end) : NOTHING).length === 0) {
        if (bindings.length > 0) bindings = subarray(bindings, 1);
      }
    }
    const body = pinned(new Vec<Part>());
    // The `key.source` of the previous binding, if that's an `ExpressionBinding`.
    let lastExpressionKey: Pinned<Buf> | null = null;
    for (let index = 0; index < bindings.length; index++) {
      const binding = bindings[index];
      if (binding.kind === BindingKind.Expression) {
        const { key, value } = binding;
        const name = pinned(withFirstInCase(key.source.bytes(), false));
        let part: Part;
        if (value === null) {
          part = { kind: PartKind.Key, value: name };
        } else if (value !== null && index === 0) {
          part = { kind: PartKind.Expression, expression: value, alias: null };
        } else {
          if (value === null) unreachable();
          part = { kind: PartKind.KeyedExpression, key: name, expression: value, alias: null };
        }
        body.push(part);
        lastExpressionKey = key.source;
      } else {
        const { start, key, value } = binding;
        const last = lastExpressionKey;
        const isAlias = last !== null && value !== null && isSame(last.bytes(), value.source.bytes());
        lastExpressionKey = null;
        if (isAlias) {
          const last = body.length - 1;
          const x = body.length > 0 ? body.room[last] : null;
          if (x !== null && (x.kind === PartKind.Expression || x.kind === PartKind.KeyedExpression)) {
            let alias = x.alias;
            alias = key.source;
            body.room[last] = withAliasOfPart(body.room[last], alias);
          } else {
            return new ThrownParserFailed(true);
          }
          continue;
        }
        // `/^let\s$/.test(text.slice(start, start + 4))`
        const text = start <= this.input.length ? stripPrefix(cut(this.input, start), "let") : null;
        const isLet = text !== null && startsWithWhiteSpace(text);
        let part: Part;
        if (isLet) {
          part = { kind: PartKind.Let, key: key.source, value: value !== null ? pinned(value.source.moved()) : null };
        } else {
          if (!isLet && value === null) return new ThrownParserFailed(true);
          if (!(!isLet && value !== null)) unreachable();
          part = {
            kind: PartKind.As,
            key: value.source.length === 0 ? pinned(Buf.ofText("$implicit")) : pinned(value.source.moved()),
            alias: key.source,
          };
        }
        body.push(part);
      }
    }
    return body;
  }

  next(this: Pinned<Parser>): Token {
    "use inline";
    const at = this.index;
    return at < this.tokens.length ? this.tokens.room[at] : END;
  }

  isAtEnd(this: Pinned<Parser>): boolean {
    return this.index >= this.tokens.length;
  }

  textOf(this: Pinned<Parser>, token: Token): Bytes {
    "use inline";
    return token.start <= token.end && token.end <= this.input.length ? cut(this.input, token.start, token.end) : NOTHING;
  }

  /** `inputIndex` */
  inputIndex(this: Pinned<Parser>): u32 {
    "use inline";
    const at = this.index;
    if (at < this.tokens.length) return this.tokens.room[at].start;
    return this.currentEndIndex();
  }

  /** `currentEndIndex` */
  currentEndIndex(this: Pinned<Parser>): u32 {
    if (this.index >= 1) {
      const at = this.index - 1;
      const token = at < this.tokens.length ? this.tokens.room[at] : null;
      if (token !== null) return token.end;
    }
    return this.tokens.length > 0 ? this.tokens.room[0].start : this.input.length >>> 0;
  }

  advance(this: Pinned<Parser>): void {
    this.index++;
  }

  isCharacter(this: Pinned<Parser>, byte: u8): boolean {
    "use inline";
    return equalsKind(this.next().kind, { kind: LexerKindKind.Character, value: byte });
  }

  isOperatorToken(this: Pinned<Parser>, token: Token, operator: Bytes): boolean {
    "use inline";
    return token.kind.kind === LexerKindKind.Operator && isSame(this.textOf(token), operator);
  }

  isOperator(this: Pinned<Parser>, operator: Bytes): boolean {
    return this.isOperatorToken(this.next(), operator);
  }

  isKeyword(this: Pinned<Parser>, keyword: Bytes): boolean {
    const next = this.next();
    return next.kind.kind === LexerKindKind.Keyword && isSame(this.textOf(next), keyword);
  }

  consumeOptionalCharacter(this: Pinned<Parser>, byte: u8): boolean {
    const isNext = this.isCharacter(byte);
    if (isNext) this.advance();
    return isNext;
  }

  consumeOptionalOperator(this: Pinned<Parser>, operator: Bytes): boolean {
    const isNext = this.isOperator(operator);
    if (isNext) this.advance();
    return isNext;
  }

  expectCharacter(this: Pinned<Parser>, byte: u8): true | ThrownParserFailed {
    "use inline";
    if (this.consumeOptionalCharacter(byte)) return true;
    return new ThrownParserFailed(true);
  }

  isAssignmentOperator(this: Pinned<Parser>): boolean {
    const next = this.next();
    return next.kind.kind === LexerKindKind.Operator && isAssignmentOperation(this.textOf(next));
  }

  edit(this: Pinned<Parser>, at: u32, change: Change): void {
    this.edits.push(new Edit(at, change));
  }

  /** Wraps `operand` in parentheses. */
  wrap(this: Pinned<Parser>, operand: Operand): void {
    "use inline";
    this.edit(operand.start, { kind: ChangeKind.Open });
    this.edit(operand.end, { kind: ChangeKind.Close });
  }

  /** Wraps `operand` in parentheses if, in TypeScript, only a comma, a colon or a bracket can be next to it. */
  wrapArrowOrAssignment(this: Pinned<Parser>, operand: Operand): void {
    const shape = operand.shape;
    if (shape === Shape.Arrow || shape === Shape.Assignment) this.wrap(operand);
  }

  /** Removes the line breaks before the next token, for a place where TypeScript doesn't allow one. */
  joinWithPreviousLine(this: Pinned<Parser>): void {
    const from = this.currentEndIndex();
    const to = this.inputIndex();
    for (let at = from; at < to; at++) {
      if (at < this.input.length && this.input[at] === 10) this.edit(at, { kind: ChangeKind.Hide, value: ch(" ") });
    }
  }

  /** Call where TypeScript expects `name` to be an identifier that isn't a reserved word. */
  hideReservedWord(this: Pinned<Parser>, name: Token): void {
    if (isReservedWord(this.textOf(name))) this.edit(name.start, { kind: ChangeKind.Hide, value: ch("_") });
  }

  /**
   * Angular accepts a line break and any escape sequence in a string. The parser doesn't care about a string's
   * contents.
   */
  hideStringContents(this: Pinned<Parser>, string_: Token): void {
    const text = this.textOf(string_);
    let at: usize = 0;
    while (at <= text.length) {
      const rest = cut(text, at);
      const index = indexOfAny(rest, letters("\\\n"));
      if (index === null) break;
      at += index;
      this.edit((string_.start + (at >>> 0)) >>> 0, { kind: ChangeKind.Hide, value: ch("_") });
      at++;
      if (text[at - 1] === ch("\\")) {
        if (at < text.length && isAsciiCode(text[at])) {
          this.edit((string_.start + (at >>> 0)) >>> 0, { kind: ChangeKind.Hide, value: ch("_") });
        }
        at++;
      }
    }
  }

  /** Angular accepts `1.2.3`, `1e2e3` and `01`. */
  hideInvalidNumber(this: Pinned<Parser>, number: Token): void {
    const text = this.textOf(number);
    const exponent = indexOfAny(text, letters("eE"));
    const at = exponent ?? text.length;
    const mantissa = cut(text, 0, at);
    const exponent2 = cut(text, at);
    const isNumber =
      immutableCountChar(mantissa, ch(".")) <= 1 &&
      !(
        mantissa.length >= 2 &&
        mantissa[0] === ch("0") &&
        ((mantissa[1] >= ch("0") && mantissa[1] <= ch("9")) || mantissa[1] === ch("_"))
      ) &&
      !anyFrom(1, exponent2.length, i => {
        const byte = exponent2[i];
        return byte === 101 || byte === 69 || byte === 46;
      });
    if (!isNumber) {
      const { start: from, end } = number;
      for (let at = from; at < end; at++) this.edit(at, { kind: ChangeKind.Hide, value: ch("1") });
    }
  }

  operand(this: Pinned<Parser>, start: u32, shape: Shape): Operand {
    return new Operand(start, this.currentEndIndex(), shape);
  }

  /**
   * Returns Prettier's output for the expression `tokens` if its document is only strings: `a`, `a.b`, `a()`,
   * `a.b()`, a keyword literal or digits, after any number of `!`. A member access after anything but a name can go
   * on its own line, and so can one after `a.b`.
   */
  printed(this: Pinned<Parser>, tokens: Lasting<Token[]>): Pinned<Buf> | null {
    let count = 0;
    for (const token of tokens) {
      if (!this.isOperatorToken(token, letters("!"))) break;
      count++;
    }
    if (count > tokens.length) return null;
    let withoutCall: Lasting<Token[]>;
    done: {
      if (tokens.length - count >= 2) {
        const open = tokens[tokens.length - 2];
        const close = tokens[tokens.length - 1];
        const callee = subarray(tokens, count, tokens.length - 2);
        if (
          equalsKind(open.kind, { kind: LexerKindKind.Character, value: ch("(") }) &&
          equalsKind(close.kind, { kind: LexerKindKind.Character, value: ch(")") })
        ) {
          withoutCall = callee;
          break done;
        }
      }
      if (tokens.length - count === 1) {
        const literal = tokens[count];
        if (literal.kind.kind === LexerKindKind.Keyword) return this.concatenated(tokens);
      }
      if (tokens.length - count === 1) {
        const number = tokens[count];
        if (number.kind.kind === LexerKindKind.Number) {
          return this.textOf(number).every(x => isAsciiDigit(x)) ? this.concatenated(tokens) : null;
        }
      }
      withoutCall = subarray(tokens, count);
    }
    let isPrinted: boolean;
    if (withoutCall.length === 1) {
      const name = withoutCall[0];
      isPrinted = name.kind.kind === LexerKindKind.Identifier;
    } else if (withoutCall.length === 3) {
      const object = withoutCall[0];
      const dot = withoutCall[1];
      const property = withoutCall[2];
      const holds =
        object.kind.kind === LexerKindKind.Identifier &&
        equalsKind(dot.kind, { kind: LexerKindKind.Character, value: ch(".") }) &&
        (property.kind.kind === LexerKindKind.Identifier || property.kind.kind === LexerKindKind.Keyword);
      isPrinted = holds;
    } else {
      isPrinted = false;
    }
    return isPrinted ? this.concatenated(tokens) : null;
  }

  concatenated(this: Pinned<Parser>, tokens: Lasting<Token[]>): Buf {
    const text = pinned(new Buf());
    for (const token of tokens) text.add(this.textOf(token));
    return text.moved();
  }

  /**
   * Turns `operand` into TypeScript. It must cover everything parsed since the last call, which is the tokens from
   * `firstToken` on.
   */
  finish(this: Pinned<Parser>, firstToken: usize, operand: Operand, hasSideEffect: boolean): Expression {
    if (firstToken <= this.index && this.index <= this.tokens.length) {
      const to = this.index;
      const tokens = subarray(this.tokens.room, firstToken, to);
      const printed = this.printed(tokens);
      if (printed !== null) {
        this.edits.length = 0;
        return new Expression({ kind: CodeKind.Printed, value: printed }, hasSideEffect);
      }
    }
    const { start, end } = operand;
    const firstWhitespace = partitionPoint(this.angularOnlyWhitespace.room, 0, this.angularOnlyWhitespace.length, at => at < start);
    const end2 = partitionPoint(this.angularOnlyWhitespace.room, 0, this.angularOnlyWhitespace.length, at => at < end);
    for (let index = firstWhitespace; index < end2; index++) {
      this.edit(this.angularOnlyWhitespace.room[index], { kind: ChangeKind.Put, value: ch(" ") });
    }
    sortSliceByKey(
      this.edits.all(),
      (edit: Edit): [u32, i32] => {
        const change = edit.change;
        let rank: i32;
        switch (change.kind) {
          case ChangeKind.EndArguments:
          case ChangeKind.Close:
            rank = 0;
            break;
          case ChangeKind.Open:
            rank = 1;
            break;
          case ChangeKind.Put:
          case ChangeKind.Hide:
            rank = 2;
            break;
        }
        return [edit.at, rank];
      },
      u32AndI32CmpOrd2,
    );
    const code = pinned(new Buf(((end - start) >>> 0) + this.edits.length + 3));
    code.push(ch("("));
    // The offset of each hidden byte, and the byte to show there.
    const hidden = pinned(new Vec<[usize, u8]>());
    let from: usize = start;
    for (const edit of this.edits.drainFrom(0)) {
      const at = edit.at;
      code.add(from <= at && at <= this.input.length ? cut(this.input, from, at) : NOTHING);
      from = at;
      const change = edit.change;
      switch (change.kind) {
        case ChangeKind.EndArguments:
          code.push(ch(")"));
          break;
        case ChangeKind.Close:
          hidden.push([code.length, ch(" ")]);
          code.push(ch(")"));
          break;
        case ChangeKind.Open:
          hidden.push([code.length, ch(" ")]);
          code.push(ch("("));
          break;
        case ChangeKind.Put: {
          const byte = change.value;
          code.push(byte);
          from = at + 1;
          break;
        }
        case ChangeKind.Hide: {
          const byte = change.value;
          hidden.push([code.length, at < this.input.length ? this.input[at] : byte]);
          code.push(byte);
          from = at + 1;
          break;
        }
      }
    }
    code.add(from <= end && end <= this.input.length ? cut(this.input, from, end) : NOTHING);
    code.addShort(0x290an, 2);
    let displayCode: Pinned<Buf> | null;
    if (hidden.length !== 0) {
      const displayCode2 = pinned(code.clone());
      const all = hidden.all();
      for (const [at, byte] of all) displayCode2.room[at] = byte;
      displayCode = displayCode2;
    } else {
      displayCode = null;
    }
    return new Expression({ kind: CodeKind.TypeScript, code, displayCode }, hasSideEffect);
  }

  /** Returns `operand`'s span without the parentheses that enclose all of it. */
  withoutParentheses(this: Pinned<Parser>, operand: Operand): [u32, u32] {
    "use inline";
    const pair = this.lastParentheses[0];
    if (pair[0] === operand.start && pair[1] === operand.end) return this.lastParentheses[1];
    return [operand.start, operand.end];
  }

  /** `parseChain`. Returns the expressions, and the span of the node that `angular-estree-parser` builds from them. */
  parseChain(this: Pinned<Parser>): [Pinned<Vec<Expression>>, [usize, usize]] | ThrownParserFailed {
    const expressions = pinned(new Vec<Expression>());
    const start = this.inputIndex();
    let node: [u32, u32] = [start, start];
    while (!this.isAtEnd()) {
      const { index: firstToken, sideEffects } = this;
      const operand = this.parsePipe();
      if (operand instanceof ThrownParserFailed) return operand;
      const hasSideEffect = this.sideEffects > sideEffects;
      expressions.push(this.finish(firstToken, operand, hasSideEffect));
      node = this.withoutParentheses(operand);
      if (this.consumeOptionalCharacter(ch(";"))) {
        if (!this.isAction) return new ThrownParserFailed(true);
        while (this.consumeOptionalCharacter(ch(";"))) {}
      } else if (!this.isAtEnd()) {
        return new ThrownParserFailed(true);
      }
    }
    if (expressions.length > 1) node = [start, this.currentEndIndex()];
    return [expressions, [node[0], node[1]]];
  }

  parsePipe(this: Pinned<Parser>): Operand | ThrownParserFailed {
    const start = this.inputIndex();
    const result = this.parseConditional();
    if (result instanceof ThrownParserFailed) return result;
    let operand = result;
    if (!this.isOperator(letters("|"))) return operand;
    if (this.isAction) return new ThrownParserFailed(true);
    switch (operand.shape) {
      case Shape.Or:
      case Shape.And:
      case Shape.Nullish:
      case Shape.Arrow:
      case Shape.Assignment:
        this.wrap(operand);
        break;
    }
    while (this.consumeOptionalOperator(letters("|"))) {
      const name = this.next();
      const kind = name.kind;
      if (!(kind.kind === LexerKindKind.Identifier || kind.kind === LexerKindKind.Keyword)) return new ThrownParserFailed(true);
      this.hideReservedWord(name);
      this.advance();
      let hasArguments: boolean = false;
      while (this.isCharacter(ch(":"))) {
        this.edit(this.next().start, { kind: ChangeKind.Put, value: hasArguments ? ch(",") : ch("(") });
        this.advance();
        hasArguments = true;
        const conditional = this.parseConditional();
        if (conditional instanceof ThrownParserFailed) return conditional;
      }
      if (hasArguments) this.edit(this.currentEndIndex(), { kind: ChangeKind.EndArguments });
      operand = this.operand(start, Shape.Pipe);
    }
    return operand;
  }

  /** `parseExpression` */
  parseConditional(this: Pinned<Parser>): Operand | ThrownParserFailed {
    const start = this.inputIndex();
    const result = this.parseBinary(OR);
    if (result instanceof ThrownParserFailed) return result;
    if (!this.consumeOptionalOperator(letters("?"))) return result;
    const pipe = this.parsePipe();
    if (pipe instanceof ThrownParserFailed) return pipe;
    const expectCharacter = this.expectCharacter(ch(":"));
    if (expectCharacter instanceof ThrownParserFailed) return expectCharacter;
    const pipe2 = this.parsePipe();
    if (pipe2 instanceof ThrownParserFailed) return pipe2;
    return this.operand(start, Shape.Conditional);
  }

  /** Returns the level of the next token if it's a binary operator. */
  binaryLevel(this: Pinned<Parser>): u8 | null {
    const next = this.next();
    const kind = next.kind;
    if (!(kind.kind === LexerKindKind.Operator || kind.kind === LexerKindKind.Keyword)) return null;
    const nextKind = next.kind;
    const textOf = this.textOf(next);
    if (nextKind.kind === LexerKindKind.Operator && isText(textOf, "||")) return OR;
    if (nextKind.kind === LexerKindKind.Operator && isText(textOf, "&&")) return AND;
    if (nextKind.kind === LexerKindKind.Operator && isText(textOf, "??")) return NULLISH;
    if (
      nextKind.kind === LexerKindKind.Operator &&
      (isText(textOf, "==") || isText(textOf, "===") || isText(textOf, "!=") || isText(textOf, "!=="))
    ) {
      return EQUALITY;
    }
    if (
      (nextKind.kind === LexerKindKind.Operator &&
        ((textOf.length === 1 && textOf[0] === ch("<")) ||
          (textOf.length === 1 && textOf[0] === ch(">")) ||
          isText(textOf, "<=") ||
          isText(textOf, ">="))) ||
      (nextKind.kind === LexerKindKind.Keyword && (isText(textOf, "in") || isText(textOf, "instanceof")))
    ) {
      return RELATIONAL;
    }
    if (
      nextKind.kind === LexerKindKind.Operator &&
      ((textOf.length === 1 && textOf[0] === ch("+")) || (textOf.length === 1 && textOf[0] === ch("-")))
    ) {
      return ADDITIVE;
    }
    if (
      nextKind.kind === LexerKindKind.Operator &&
      ((textOf.length === 1 && textOf[0] === ch("*")) ||
        (textOf.length === 1 && textOf[0] === ch("%")) ||
        (textOf.length === 1 && textOf[0] === ch("/")))
    ) {
      return MULTIPLICATIVE;
    }
    return null;
  }

  /** `parseLogicalOr` down to `parseMultiplicative`: parses operators of `level` and above. */
  parseBinary(this: Pinned<Parser>, level: u8): Operand | ThrownParserFailed {
    const start = this.inputIndex();
    const result = this.parseExponentiation();
    if (result instanceof ThrownParserFailed) return result;
    let left = result;
    for (;;) {
      const operatorLevel = this.binaryLevel();
      if (!(operatorLevel !== null && operatorLevel >= level)) break;
      const operator = this.next();
      this.advance();
      const right = this.parseBinary((operatorLevel + 1) & 255);
      if (right instanceof ThrownParserFailed) return right;
      this.wrapArrowOrAssignment(right);
      let shape: Shape;
      switch (operatorLevel) {
        case OR:
          shape = Shape.Or;
          break;
        case AND:
          shape = Shape.And;
          break;
        case NULLISH:
          shape = Shape.Nullish;
          break;
        default:
          shape = Shape.Binary;
      }
      switch (operatorLevel) {
        case OR:
        case AND: {
          // TypeScript rejects `??` next to these without parentheses.
          const all: Lasting<Operand[]> = [left, right];
          for (const operand of all) if (operand.shape === Shape.Nullish) this.wrap(operand);
          break;
        }
        case ADDITIVE: {
          const at = right.start;
          if (at < this.input.length && (this.input[at] === 43 || this.input[at] === 45)) {
            // `a--b`, `a++b % c`, `a//b/`
            this.wrap(right);
            break;
          }
          break;
        }
        case MULTIPLICATIVE:
          if (right.start === operator.end && right.start < this.input.length && this.input[right.start] === ch("/")) {
            this.wrap(right);
            break;
          }
          break;
      }
      left = this.operand(start, shape);
      if (isText(this.textOf(operator), "<")) this.wrap(left);
    }
    return left;
  }

  parseExponentiation(this: Pinned<Parser>): Operand | ThrownParserFailed {
    const start = this.inputIndex();
    const result = this.parsePrefix();
    if (result instanceof ThrownParserFailed) return result;
    let operand = result;
    while (this.isOperator(letters("**"))) {
      const shape = operand.shape;
      if (shape === Shape.Sign || shape === Shape.Prefix) return new ThrownParserFailed(true);
      this.advance();
      const right = this.parseExponentiation();
      if (right instanceof ThrownParserFailed) return right;
      this.wrapArrowOrAssignment(right);
      operand = this.operand(start, Shape.Binary);
    }
    return operand;
  }

  parsePrefix(this: Pinned<Parser>): Operand | ThrownParserFailed {
    if (!isSafeToRecurse(this.stackCheck)) return new ThrownParserFailed(true);
    const next = this.next();
    const kind = next.kind;
    const textOf = this.textOf(next);
    let shape: Shape;
    if (
      kind.kind === LexerKindKind.Operator &&
      ((textOf.length === 1 && textOf[0] === ch("+")) || (textOf.length === 1 && textOf[0] === ch("-")))
    ) {
      shape = Shape.Sign;
    } else if (
      (kind.kind === LexerKindKind.Operator && textOf.length === 1 && textOf[0] === ch("!")) ||
      (kind.kind === LexerKindKind.Keyword && (isText(textOf, "typeof") || isText(textOf, "void")))
    ) {
      shape = Shape.Prefix;
    } else {
      const result = this.parseCallChain();
      if (result instanceof ThrownParserFailed) return result;
      return result;
    }
    this.advance();
    const operand = this.parsePrefix();
    if (operand instanceof ThrownParserFailed) return operand;
    this.wrapArrowOrAssignment(operand);
    // `--a`
    if ((shape as Shape) === Shape.Sign && operand.shape === Shape.Sign) this.wrap(operand);
    return this.operand(next.start, shape);
  }

  parseCallChain(this: Pinned<Parser>): Operand | ThrownParserFailed {
    const start = this.inputIndex();
    const result = this.parsePrimary();
    if (result instanceof ThrownParserFailed) return result;
    let operand = result;
    // The chain has a `?.` so far.
    let isOptionalChain: boolean = false;
    for (;;) {
      if (this.consumeOptionalCharacter(ch("."))) {
        this.joinWithPreviousLine();
        const accessMember = this.parseAccessMember(start, false);
        if (accessMember instanceof ThrownParserFailed) return accessMember;
        operand = accessMember;
      } else if (this.consumeOptionalOperator(letters("?."))) {
        isOptionalChain = true;
        if (this.consumeOptionalCharacter(ch("("))) {
          const call = this.parseCall(start);
          if (call instanceof ThrownParserFailed) return call;
          operand = call;
        } else if (this.consumeOptionalCharacter(ch("["))) {
          const keyedReadOrWrite = this.parseKeyedReadOrWrite(start, true);
          if (keyedReadOrWrite instanceof ThrownParserFailed) return keyedReadOrWrite;
          operand = keyedReadOrWrite;
        } else {
          this.joinWithPreviousLine();
          const accessMember = this.parseAccessMember(start, true);
          if (accessMember instanceof ThrownParserFailed) return accessMember;
          operand = accessMember;
        }
      } else if (this.consumeOptionalCharacter(ch("["))) {
        const keyedReadOrWrite = this.parseKeyedReadOrWrite(start, false);
        if (keyedReadOrWrite instanceof ThrownParserFailed) return keyedReadOrWrite;
        operand = keyedReadOrWrite;
      } else if (this.consumeOptionalCharacter(ch("("))) {
        const call = this.parseCall(start);
        if (call instanceof ThrownParserFailed) return call;
        operand = call;
      } else if (this.isOperator(letters("!"))) {
        this.joinWithPreviousLine();
        this.advance();
        operand = this.operand(start, Shape.Other);
      } else {
        const kind = this.next().kind;
        if (kind.kind === LexerKindKind.TemplateEnd || kind.kind === LexerKindKind.TemplatePart) {
          // In TypeScript the optional chain would continue after the template.
          const old = isOptionalChain;
          isOptionalChain = false;
          if (old) this.wrap(operand);
          const templateLiteral = this.parseTemplateLiteral();
          if (templateLiteral instanceof ThrownParserFailed) return templateLiteral;
          operand = this.operand(start, Shape.Other);
        } else {
          return operand;
        }
      }
    }
  }

  parsePrimary(this: Pinned<Parser>): Operand | ThrownParserFailed {
    const start = this.inputIndex();
    if (this.isArrowFunction()) {
      const result = this.parseArrowFunction(start);
      if (result instanceof ThrownParserFailed) return result;
      return result;
    }
    const next = this.next();
    const kind = next.kind;
    matched: {
      switch (kind.kind) {
        case LexerKindKind.Character:
          switch (kind.value) {
            case ch("("): {
              this.advance();
              const inner = this.parsePipe();
              if (inner instanceof ThrownParserFailed) return inner;
              const expectCharacter = this.expectCharacter(ch(")"));
              if (expectCharacter instanceof ThrownParserFailed) return expectCharacter;
              this.lastParentheses = [[start, this.currentEndIndex()], this.withoutParentheses(inner)];
              break matched;
            }
            case ch("["): {
              const result = this.parseLiteralArray();
              if (result instanceof ThrownParserFailed) return result;
              break matched;
            }
            case ch("{"): {
              const result = this.parseLiteralMap();
              if (result instanceof ThrownParserFailed) return result;
              break matched;
            }
          }
          break;
        case LexerKindKind.Keyword: {
          const textOf = this.textOf(next);
          if (
            isText(textOf, "null") ||
            isText(textOf, "undefined") ||
            isText(textOf, "true") ||
            isText(textOf, "false") ||
            isText(textOf, "this")
          ) {
            this.advance();
            break matched;
          }
          break;
        }
        case LexerKindKind.Identifier: {
          this.hideReservedWord(next);
          // In TypeScript, `async(...a)` and `async() :` can only be the start of an arrow function.
          if (isText(this.textOf(next), "async")) {
            const at = this.index + 1;
            if (at < this.tokens.length && equalsKind(this.tokens.room[at].kind, { kind: LexerKindKind.Character, value: ch("(") })) {
              this.edit(next.start, { kind: ChangeKind.Hide, value: ch("_") });
            }
          }
          const result = this.parseAccessMember(start, false);
          if (result instanceof ThrownParserFailed) return result;
          return result;
        }
        case LexerKindKind.Number:
          this.hideInvalidNumber(next);
          this.advance();
          break matched;
        case LexerKindKind.String:
          this.hideStringContents(next);
          this.advance();
          break matched;
        case LexerKindKind.TemplateEnd:
        case LexerKindKind.TemplatePart: {
          const result = this.parseTemplateLiteral();
          if (result instanceof ThrownParserFailed) return result;
          break matched;
        }
        case LexerKindKind.RegExpBody: {
          const result = this.parseRegularExpressionLiteral();
          if (result instanceof ThrownParserFailed) return result;
          break matched;
        }
      }
      return new ThrownParserFailed(true);
    }
    return this.operand(start, Shape.Other);
  }

  /** Parses `...` and the spread expression, or a plain expression. */
  parseSpreadElementOrPipe(this: Pinned<Parser>): true | ThrownParserFailed {
    "use inline";
    this.consumeOptionalOperator(letters("..."));
    const outcome = this.parsePipe();
    if (outcome instanceof ThrownParserFailed) return outcome;
    return true;
  }

  parseLiteralArray(this: Pinned<Parser>): true | ThrownParserFailed {
    this.advance();
    while (!this.isCharacter(ch("]"))) {
      const result = this.parseSpreadElementOrPipe();
      if (result instanceof ThrownParserFailed) return result;
      if (!this.consumeOptionalCharacter(ch(","))) break;
    }
    return this.expectCharacter(ch("]"));
  }

  parseLiteralMap(this: Pinned<Parser>): true | ThrownParserFailed {
    this.advance();
    if (this.consumeOptionalCharacter(ch("}"))) return true;
    for (;;) {
      if (this.isOperator(letters("..."))) {
        const result = this.parseSpreadElementOrPipe();
        if (result instanceof ThrownParserFailed) return result;
      } else {
        const key = this.next();
        this.advance();
        switch (key.kind.kind) {
          case LexerKindKind.String: {
            this.hideStringContents(key);
            const result = this.expectCharacter(ch(":"));
            if (result instanceof ThrownParserFailed) return result;
            const pipe = this.parsePipe();
            if (pipe instanceof ThrownParserFailed) return pipe;
            break;
          }
          case LexerKindKind.TemplateEnd: {
            // Angular treats it like any other string.
            if (indexOfAny(this.textOf(key), letters("'\"\\\n")) !== null) return new ThrownParserFailed(true);
            this.edit(key.start, { kind: ChangeKind.Put, value: ch("'") });
            this.edit((key.end - 1) >>> 0, { kind: ChangeKind.Put, value: ch("'") });
            const result = this.expectCharacter(ch(":"));
            if (result instanceof ThrownParserFailed) return result;
            const pipe = this.parsePipe();
            if (pipe instanceof ThrownParserFailed) return pipe;
            break;
          }
          case LexerKindKind.Identifier:
          case LexerKindKind.Keyword:
            if (this.consumeOptionalCharacter(ch(":"))) {
              const result = this.parsePipe();
              if (result instanceof ThrownParserFailed) return result;
            } else {
              this.hideReservedWord(key);
            }
            break;
          default:
            return new ThrownParserFailed(true);
        }
      }
      if (!this.consumeOptionalCharacter(ch(",")) || this.isCharacter(ch("}"))) break;
    }
    return this.expectCharacter(ch("}"));
  }

  /**
   * Parses a property name, which is the next token. `start` is the start of the object, or of the name if there's
   * none.
   */
  parseAccessMember(this: Pinned<Parser>, start: u32, isSafe: boolean): Operand | ThrownParserFailed {
    const kind = this.next().kind;
    if (!(kind.kind === LexerKindKind.Identifier || kind.kind === LexerKindKind.Keyword)) return new ThrownParserFailed(true);
    this.advance();
    if (!this.isAssignmentOperator()) return this.operand(start, Shape.Other);
    if (isSafe || !this.isAction) return new ThrownParserFailed(true);
    const result = this.parseAssignedValue(start);
    if (result instanceof ThrownParserFailed) return result;
    return result;
  }

  /** Parses an assignment operator, which is the next token, and the value. */
  parseAssignedValue(this: Pinned<Parser>, start: u32): Operand | ThrownParserFailed {
    this.advance();
    const result = this.parseConditional();
    if (result instanceof ThrownParserFailed) return result;
    this.sideEffects = (this.sideEffects + 1) >>> 0;
    return this.operand(start, Shape.Assignment);
  }

  /** Parses the arguments after the `(`. */
  parseCall(this: Pinned<Parser>, start: u32): Operand | ThrownParserFailed {
    if (!this.isCharacter(ch(")"))) {
      for (;;) {
        const result = this.parseSpreadElementOrPipe();
        if (result instanceof ThrownParserFailed) return result;
        if (!this.consumeOptionalCharacter(ch(","))) break;
      }
    }
    const result = this.expectCharacter(ch(")"));
    if (result instanceof ThrownParserFailed) return result;
    this.sideEffects = (this.sideEffects + 1) >>> 0;
    return this.operand(start, Shape.Other);
  }

  /** Parses the key after the `[`. */
  parseKeyedReadOrWrite(this: Pinned<Parser>, start: u32, isSafe: boolean): Operand | ThrownParserFailed {
    const result = this.parsePipe();
    if (result instanceof ThrownParserFailed) return result;
    const expectCharacter = this.expectCharacter(ch("]"));
    if (expectCharacter instanceof ThrownParserFailed) return expectCharacter;
    if (!this.isAssignmentOperator()) return this.operand(start, Shape.Other);
    if (isSafe) return new ThrownParserFailed(true);
    const assignedValue = this.parseAssignedValue(start);
    if (assignedValue instanceof ThrownParserFailed) return assignedValue;
    return assignedValue;
  }

  /** `parseTemplateLiteral`, `parseNoInterpolationTemplateLiteral` */
  parseTemplateLiteral(this: Pinned<Parser>): true | ThrownParserFailed {
    outer: while (!this.isAtEnd()) {
      const token = this.next();
      this.advance();
      const kind = token.kind;
      switch (kind.kind) {
        case LexerKindKind.TemplatePart:
          continue;
        case LexerKindKind.TemplateEnd:
          break outer;
        case LexerKindKind.Operator:
          if (isText(this.textOf(token), "${")) {
            const result = this.parsePipe();
            if (result instanceof ThrownParserFailed) return result;
            continue;
          }
          break;
        case LexerKindKind.Character:
          if (kind.value === ch("}")) {
            const kind2 = this.next().kind;
            if ((kind2.kind === LexerKindKind.TemplatePart || kind2.kind === LexerKindKind.TemplateEnd) && this.next().start === token.end)
              continue;
          }
          break;
      }
      // The end of an interpolation.
      // Angular skips anything else.
      const { start: from, end } = token;
      for (let at = from; at < end; at++) this.edit(at, { kind: ChangeKind.Put, value: ch(" ") });
    }
    return true;
  }

  parseRegularExpressionLiteral(this: Pinned<Parser>): true | ThrownParserFailed {
    // Angular accepts `//`, which starts a comment in TypeScript. An identifier works because it's also printed
    // from `displayCode`.
    const body = this.next();
    if ((body.end - body.start) >>> 0 === 2) {
      this.edit(body.start, { kind: ChangeKind.Hide, value: ch("_") });
      this.edit((body.start + 1) >>> 0, { kind: ChangeKind.Hide, value: ch("_") });
    }
    // `/*` also starts a comment, and a line break ends a regular expression in TypeScript.
    const from = body.start;
    const all = this.textOf(body);
    const count = all.length;
    for (let i = 0; i < count; i++) {
      const at = from + i;
      const byte = all[i];
      if (byte === 10 || (byte === ch("*") && at === (body.start + 1) >>> 0)) this.edit(at, { kind: ChangeKind.Hide, value: ch("_") });
    }
    this.advance();
    const flags = this.next();
    if (flags.kind.kind !== LexerKindKind.RegExpFlags) return true;
    this.advance();
    const seen = filled128Boolean(false);
    for (const flag of this.textOf(flags)) {
      let holds: boolean;
      switch (flag) {
        case 100:
        case 103:
        case 105:
        case 109:
        case 115:
        case 117:
        case 118:
        case 121:
          holds = true;
          break;
        default:
          holds = false;
      }
      if (!holds || seen[flag]) return new ThrownParserFailed(true);
      seen[flag] = true;
    }
    return true;
  }

  isArrowFunction(this: Pinned<Parser>): boolean {
    const rest: Lasting<Token[]> = this.index <= this.tokens.length ? subarray(this.tokens.room, this.index, this.tokens.length) : [];
    if (rest.length >= 2) {
      const first = rest[0];
      const second = rest[1];
      if (first.kind.kind === LexerKindKind.Identifier) return this.isOperatorToken(second, letters("=>"));
    }
    if (rest.length >= 1) {
      const first = rest[0];
      const rest2 = subarray(rest, 1);
      if (equalsKind(first.kind, { kind: LexerKindKind.Character, value: ch("(") })) {
        let count = 0;
        for (const item of rest2) {
          const kind = item.kind;
          if (!(kind.kind === LexerKindKind.Identifier || (kind.kind === LexerKindKind.Character && kind.value === 44))) break;
          count++;
        }
        if (count <= rest2.length && rest2.length - count >= 2) {
          const close = rest2[count];
          const arrow = rest2[count + 1];
          if (equalsKind(close.kind, { kind: LexerKindKind.Character, value: ch(")") }) && this.isOperatorToken(arrow, letters("=>")))
            return true;
        }
        return false;
      }
    }
    return false;
  }

  parseArrowFunction(this: Pinned<Parser>, start: u32): Operand | ThrownParserFailed {
    if (!this.consumeOptionalCharacter(ch("("))) {
      this.hideReservedWord(this.next());
      this.advance();
    } else if (!this.consumeOptionalCharacter(ch(")"))) {
      for (;;) {
        const parameter = this.next();
        if (parameter.kind.kind !== LexerKindKind.Identifier) return new ThrownParserFailed(true);
        this.hideReservedWord(parameter);
        this.advance();
        if (this.consumeOptionalCharacter(ch(")"))) break;
        const result = this.expectCharacter(ch(","));
        if (result instanceof ThrownParserFailed) return result;
      }
    }
    this.joinWithPreviousLine();
    if (!this.consumeOptionalOperator(letters("=>")) || this.isCharacter(ch("{"))) return new ThrownParserFailed(true);
    const isAction = this.isAction;
    this.isAction = true;
    const body = this.parseConditional();
    this.isAction = isAction;
    if (body instanceof ThrownParserFailed) return body;
    return this.operand(start, Shape.Arrow);
  }
}

/** `EOF` */
const END: Token = new Token({ kind: LexerKindKind.Character, value: 0 }, 0xffffffff, 0xffffffff);

class Room128Boolean implements Value {
  constructor(readonly all: Inline<Lasting<boolean[]>, 128>) {}
}
