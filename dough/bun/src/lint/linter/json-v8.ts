"use on demand";
"use among threads";
import { Buf, encodeUtf16, textOf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { fromU32, toDigit } from "../../../rust/integers.ts";
import { allFrom } from "../../../rust/lists.ts";
import { floatIn } from "../../../rust/rare.ts";
import { Vec, pinned, roomy, vecCopied } from "../../../rust/vec.ts";
import { bitOf, ch, floatOf, latin1, letters, subarray } from "dough";
import { toUtf8AppendToList } from "../../bun-core/index.ts";
import { ThrownVecU8 } from "../../common/records.ts";
import { QUOTE_TABLE } from "../../common/tables.ts";
import { Utf8Chunks } from "../../model/core/str/lossy.ts";
import { type Json, JsonKind, jsonObject } from "../../sema/json.ts";

/** `kMaxContextCharacters` */
const CONTEXT: usize = 10;

const enum Token {
  String,
  Number,
  LBrace,
  RBrace,
  LBrack,
  RBrack,
  True,
  False,
  Null,
  Colon,
  Comma,
  Illegal,
  Eos,
}

class Parser implements Value {
  constructor(
    public text: Lasting<u16[]>,
    public at: usize,
  ) {}

  current(this: Pinned<Parser>): u16 | null {
    "use inline";
    const at = this.at;
    return at < this.text.length ? this.text[at] : null;
  }

  next(this: Pinned<Parser>): u16 | null {
    "use inline";
    this.at++;
    return this.current();
  }

  static isDigit(c: u16 | null): boolean {
    "use inline";
    return c !== null && c >= 48 && c <= 57;
  }

  skipWhitespace(this: Pinned<Parser>): void {
    for (;;) {
      const current = this.current();
      if (!(current !== null && (current === 32 || current === 9 || current === 10 || current === 13))) break;
      this.at++;
    }
  }

  peek(this: Pinned<Parser>): Token {
    const c = this.current();
    if (c === null) return Token.Eos;
    switch (c <= 255 ? c : 0) {
      case ch('"'):
        return Token.String;
      case ch("-"):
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
        return Token.Number;
      case ch("{"):
        return Token.LBrace;
      case ch("}"):
        return Token.RBrace;
      case ch("["):
        return Token.LBrack;
      case ch("]"):
        return Token.RBrack;
      case ch("t"):
        return Token.True;
      case ch("f"):
        return Token.False;
      case ch("n"):
        return Token.Null;
      case ch(":"):
        return Token.Colon;
      case ch(","):
        return Token.Comma;
      default:
        return Token.Illegal;
    }
  }

  /** `message` followed by ` at position P (line L column C)`. */
  errorAt(this: Pinned<Parser>, message: string): Buf {
    const at = Math.min(this.at, this.text.length);
    let line: i32 = 1;
    let lineStart: usize = 0;
    let i: usize = 0;
    while (i < at) {
      if (this.text[i] === 13 && i + 1 < at && this.text[i + 1] === 10) i++;
      const c = this.text[i];
      if (c === 13 || c === 10) {
        line = (line + 1) | 0;
        lineStart = i + 1;
      }
      i++;
    }
    return Buf.ofText(`${message} at position ${at} (line ${line} column ${1 + at - lineStart})`);
  }

  /** `ReportUnexpectedToken` called without a custom message. */
  unexpected(this: Pinned<Parser>): Buf {
    switch (this.peek()) {
      case Token.Eos:
        return Buf.ofText("Unexpected end of JSON input");
      case Token.Number:
        return this.errorAt("Unexpected number in JSON");
      case Token.String:
        return this.errorAt("Unexpected string in JSON");
    }
    const len = this.text.length;
    const at = this.at;
    // `IsSpecialString`
    const all: Lasting<string[]> = ["NaN", "Infinity", "undefined", "[object Object]"];
    if (
      all.some(x => {
        const encodeUtf162 = encodeUtf16(x);
        const text = this.text;
        const count = encodeUtf162.length;
        return count === text.length && allFrom(0, count, i => encodeUtf162[i] === text[i]);
      })
    ) {
      const out = pinned(Buf.of(QUOTE_TABLE));
      toUtf8AppendToList(out, this.text);
      out.addText('" is not valid JSON');
      return out.moved();
    }
    let before: string;
    let start: usize;
    let end: usize;
    let after: string;
    if (len < CONTEXT * 2 + 1) {
      before = "";
      start = 0;
      end = len;
      after = "";
    } else if (at < CONTEXT) {
      before = "";
      start = 0;
      end = at + CONTEXT;
      after = "...";
    } else if (at < len - CONTEXT) {
      before = "...";
      start = at - CONTEXT;
      end = at + CONTEXT;
      after = "...";
    } else {
      before = "...";
      start = at - CONTEXT;
      end = len;
      after = "";
    }
    const out = pinned(Buf.ofText("Unexpected token '"));
    toUtf8AppendToList(out, subarray(this.text, at, at + 1));
    out.addShort(0x202c27n, 3);
    out.addText(before);
    out.push(ch('"'));
    toUtf8AppendToList(out, subarray(this.text, start, end));
    out.push(ch('"'));
    out.addText(after);
    out.addText(" is not valid JSON");
    return out.moved();
  }

  check(this: Pinned<Parser>, token: Token): boolean {
    "use inline";
    this.skipWhitespace();
    const found = this.peek() === token;
    this.at += bitOf(found);
    return found;
  }

  expectNext(this: Pinned<Parser>, token: Token, message: string): void {
    "use inline";
    if (this.check(token)) return;
    throw new ThrownVecU8(this.errorAt(message));
  }

  literal(this: Pinned<Parser>, word: Bytes, value: Json): Json {
    for (const expected of word) {
      if (this.current() !== expected) throw new ThrownVecU8(this.unexpected());
      this.at++;
    }
    return value;
  }

  number(this: Pinned<Parser>): Json {
    const start = this.at;
    let c: u16 | null = this.current();
    if (c === 45) c = this.next();
    if (c === 48) {
      if (Parser.isDigit(this.next())) throw new ThrownVecU8(this.errorAt("Unexpected number in JSON"));
    } else {
      const digits = this.at;
      while (Parser.isDigit(this.current())) this.at++;
      if (digits === this.at) throw new ThrownVecU8(this.errorAt("No number after minus sign in JSON"));
    }
    if (this.current() === 46) {
      if (!Parser.isDigit(this.next())) throw new ThrownVecU8(this.errorAt("Unterminated fractional number in JSON"));
      while (Parser.isDigit(this.current())) this.at++;
    }
    const current = this.current();
    if (current !== null && (current === 69 || current === 101)) {
      let c: u16 | null = this.next();
      if (c !== null && (c === 43 || c === 45)) c = this.next();
      if (!Parser.isDigit(c)) throw new ThrownVecU8(this.errorAt("Exponent part is missing a number in JSON"));
      while (Parser.isDigit(this.current())) this.at++;
    }
    const all = this.text;
    const to = this.at;
    const vec = pinned(new Vec<u32>());
    vec.reserve(Math.max(to - start, 0));
    for (let i = start; i < to; i++) vec.push(all[i] & 255);
    const numberText = textOf(vec.all());
    return { kind: JsonKind.Number, value: floatIn(numberText) ?? floatOf(0x7ff8000000000000n) };
  }

  /** Starts after the opening quote. */
  string(this: Pinned<Parser>): Buf {
    const start = this.at;
    for (;;) {
      const c = this.current();
      if (!(c !== null && c >= 32 && c !== 34 && c !== 92)) break;
      this.at++;
    }
    const plain = subarray(this.text, start, this.at);
    if (this.current() === 34) {
      this.at++;
      const out = pinned(new Buf(plain.length));
      toUtf8AppendToList(out, plain);
      return out.moved();
    }
    const units = pinned(vecCopied<u16>(plain));
    for (;;) {
      const c = this.current();
      if (c === null) throw new ThrownVecU8(this.errorAt("Unterminated string in JSON"));
      if (c === 34) {
        this.at++;
        const out = pinned(new Buf(units.length));
        toUtf8AppendToList(out, units.all());
        return out.moved();
      }
      if (c === 92) {
        const x = this.next();
        const escaped: u8 | null = x !== null ? (x <= 255 ? x : null) : null;
        if (escaped === null) throw new ThrownVecU8(this.unexpected());
        let x2: u16;
        if (escaped === ch('"') || escaped === ch("\\") || escaped === ch("/")) {
          x2 = escaped;
        } else if (escaped === ch("b")) {
          x2 = 8;
        } else if (escaped === ch("f")) {
          x2 = 12;
        } else if (escaped === ch("n")) {
          x2 = 10;
        } else if (escaped === ch("r")) {
          x2 = 13;
        } else if (escaped === ch("t")) {
          x2 = 9;
        } else if (escaped === ch("u")) {
          let value: u16 = 0;
          for (let i = 0; i < 4; i++) {
            const x = this.next();
            let digit: u32 | null;
            if (x !== null) {
              const f = (c: u16): u32 | null => {
                const fromU322 = fromU32(c);
                if (fromU322 === null) return null;
                return toDigit(fromU322, 16);
              };
              digit = f(x);
            } else {
              digit = null;
            }
            if (digit === null) throw new ThrownVecU8(this.errorAt("Bad Unicode escape in JSON"));
            value = (((value * 16) & 0xffff) + (digit & 0xffff)) & 0xffff;
          }
          x2 = value;
        } else {
          throw new ThrownVecU8(this.errorAt("Bad escaped character in JSON"));
        }
        units.push(x2);
        this.at++;
      } else {
        if (c < 32) throw new ThrownVecU8(this.errorAt("Bad control character in string literal in JSON"));
        units.push(c);
        this.at++;
      }
    }
  }

  /** Starts after a property name's opening quote. Reads the name and the colon after it. */
  propertyName(this: Pinned<Parser>): Buf {
    const name = pinned(this.string());
    this.expectNext(Token.Colon, "Expected ':' after property name in JSON");
    return name.moved();
  }

  /**
   * Like V8's `ParseJsonValue`, this keeps the enclosing containers in a list, so nesting uses heap instead of
   * stack.
   */
  value(this: Pinned<Parser>): Json {
    const open = pinned(new Vec<Open>());
    for (;;) {
      this.skipWhitespace();
      const peek = this.peek();
      let json: Json;
      switch (peek) {
        case Token.String:
          this.at++;
          json = { kind: JsonKind.String, value: this.string() };
          break;
        case Token.Number:
          json = this.number();
          break;
        case Token.True:
          json = this.literal(letters("true"), { kind: JsonKind.Bool, value: true });
          break;
        case Token.False:
          json = this.literal(letters("false"), { kind: JsonKind.Bool, value: false });
          break;
        case Token.Null:
          json = this.literal(letters("null"), { kind: JsonKind.Null });
          break;
        case Token.LBrace:
          this.at++;
          if (!this.check(Token.RBrace)) {
            this.expectNext(Token.String, "Expected property name or '}' in JSON");
            const name = pinned(this.propertyName());
            open.push({ kind: OpenKind.Object, first: new Vec<[Pinned<Buf>, Json]>(), second: name });
            continue;
          }
          json = { kind: JsonKind.Object, value: new Vec<[Pinned<Buf>, Json]>() };
          break;
        case Token.LBrack:
          this.at++;
          if (!this.check(Token.RBrack)) {
            open.push({ kind: OpenKind.Array, value: new Vec<Json>() });
            continue;
          }
          json = { kind: JsonKind.Array, value: new Vec<Json>() };
          break;
        default:
          throw new ThrownVecU8(this.unexpected());
      }
      let value2 = json;
      // `value` goes into the innermost open container. If that closes it, the container is the next `value`.
      for (;;) {
        const last = open.length - 1;
        const x = open.length > 0 ? open.room[last] : null;
        if (x === null) return value2;
        if (x !== null && x.kind === OpenKind.Array) {
          const items = x.value;
          items.push(value2);
          if (this.check(Token.Comma)) break;
          this.expectNext(Token.RBrack, "Expected ',' or ']' after array element in JSON");
          value2 = { kind: JsonKind.Array, value: pinned(items.taken()) } as Json;
        } else {
          if (!(x !== null && x.kind === OpenKind.Object)) unreachable();
          const { first: entries, second: name } = x;
          entries.push([pinned(name.taken()), value2]);
          if (this.check(Token.Comma)) {
            this.expectNext(Token.String, "Expected double-quoted property name in JSON");
            name.become(this.propertyName());
            break;
          }
          this.expectNext(Token.RBrace, "Expected ',' or '}' after property value in JSON");
          value2 = jsonObject(pinned(entries.taken()));
        }
        if (open.length > 0) open.pop();
      }
    }
  }
}

/** A container whose end the parser hasn't reached yet. */
const enum OpenKind {
  Array,
  /** With the name of the property whose value comes next. */
  Object,
}
type Open =
  | { readonly kind: OpenKind.Array; readonly value: Pinned<Vec<Json>> }
  | { readonly kind: OpenKind.Object; readonly first: Pinned<Vec<[Pinned<Buf>, Json]>>; readonly second: Pinned<Buf> };

/** `Err` holds the `SyntaxError`'s message. */
export function parse(text: Bytes): Json {
  const units = pinned(roomy<u16>(text.length));
  const iterator: Pinned<Utf8Chunks> = new Utf8Chunks(text);
  for (let chunk = iterator.next(); chunk !== null; chunk = iterator.next()) {
    units.add(encodeUtf16(latin1(chunk.valid)));
    if (chunk.invalid.length !== 0) units.push(65533);
  }
  const parser = pinned(new Parser(units.all(), 0));
  const value = parser.value();
  if (parser.check(Token.Eos)) return value;
  throw new ThrownVecU8(parser.errorAt("Unexpected non-whitespace character after JSON"));
}

// From src/lint/linter/json_v8.rs:
// `JSON.parse` as V8 implements it. ESLint quotes V8's error messages when it can't read an `/* eslint .. ` comment, and
// rules ported from JavaScript read `package.json` and other files with it. Like V8, it has no limit on nesting.
