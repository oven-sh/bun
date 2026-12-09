"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, isAsciiDigit, isAsciiHexDigit } from "../../../../rust/bytes.ts";
import { holdsFor } from "../../../../rust/core.ts";
import { numberIsInfinite } from "../../../../rust/formatting.ts";
import { parseU16 } from "../../../../rust/integers.ts";
import { floatIn } from "../../../../rust/rare.ts";
import { pinned } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { ch, latin1, letters } from "dough";
import { immutableCountChar, immutableLastIndexOfChar } from "../../../bun-core/string/immutable.ts";
import { ThrownVecU8 } from "../../../common/records.ts";

const WITH_ERROR_CUSTOM: Bytes = letters(' with error Custom { kind: InvalidData, error: "stream did not contain valid UTF-8" }');

/**
 * The output of `json_strip_comments::strip`: every byte of a comment becomes a space, except the line break that ends
 * one, and so does a comma before a `}` or a `]`. `null` if a `/` doesn't start a comment.
 */
function withoutComments(text: Bytes): Pinned<Buf> | null {
  const out = pinned(Buf.of(text));
  let state = State.Top;
  // The last comma, if only whitespace and comments have followed it.
  let comma: usize | null = null;
  for (let at = 0; at < text.length; at++) {
    const byte = text[at];
    const isInComment = !(state === State.Top || state === State.String || state === State.Escape);
    const state2 = state;
    let state3: State;
    switch (state2) {
      case State.Top: {
        if (byte === ch(" ") || byte === 9 || byte === 10 || byte === 13) {
          state3 = State.Top;
          break;
        }
        if (byte === ch("/")) {
          state3 = State.Slash;
          break;
        }
        if (byte === ch("#")) {
          state3 = State.Line;
          break;
        }
        const before = comma;
        comma = null;
        if (before !== null && (byte === ch("}") || byte === ch("]"))) out.room[before] = ch(" ");
        else if (before === null && byte === ch(",")) comma = at as usize | null;
        if (byte === ch('"')) state3 = State.String;
        else state3 = State.Top;
        break;
      }
      case State.String:
        if (byte === ch('"')) {
          state3 = State.Top;
          break;
        }
        if (byte === ch("\\")) {
          state3 = State.Escape;
          break;
        }
        state3 = State.String;
        break;
      case State.Escape:
        state3 = State.String;
        break;
      case State.Slash:
        if (byte === ch("*")) {
          state3 = State.Block;
          break;
        }
        if (byte === ch("/")) {
          state3 = State.Line;
          break;
        }
        return null;
      case State.Block:
        if (byte === ch("*")) {
          state3 = State.BlockEnd;
          break;
        }
        state3 = State.Block;
        break;
      case State.BlockEnd:
        if (byte === ch("*")) {
          state3 = State.BlockEnd;
          break;
        }
        if (byte === ch("/")) {
          state3 = State.Top;
          break;
        }
        state3 = State.Block;
        break;
      default:
        if (byte === 10) {
          state = State.Top;
          continue;
        }
        state3 = State.Line;
        break;
    }
    state = state3;
    if (isInComment || holdsFor(state, state2 => state2 === State.Slash || state2 === State.Line)) out.room[at] = ch(" ");
  }
  return out;
}

const enum State {
  Top,
  String,
  Escape,
  Slash,
  Block,
  /** After a `*` in a block comment. */
  BlockEnd,
  Line,
}

const EOF_IN_VALUE: string = "EOF while parsing a value";
const EOF_IN_OBJECT: string = "EOF while parsing an object";
const EOF_IN_STRING: string = "EOF while parsing a string";
const INVALID_NUMBER: string = "invalid number";
const NO_KEY: string = "key must be a string";
const LONE_SURROGATE: string = "lone leading surrogate in hex escape";

/** `serde_json::Deserializer`, reduced to the parts that reject input. */
class Reader implements Value {
  constructor(
    public text: Bytes,
    public at: usize,
    public remainingDepth: u8,
  ) {}

  peek(this: Pinned<Reader>): u8 | null {
    "use inline";
    const at = this.at;
    return at < this.text.length ? this.text[at] : null;
  }

  next(this: Pinned<Reader>): u8 | null {
    "use inline";
    const byte = this.peek();
    if (byte === null) return null;
    this.at++;
    return byte;
  }

  /** An error about the next byte. */
  peekError(this: Pinned<Reader>, why: string): void {
    "use inline";
    throw new ThrownStrAndUsize([why, Math.min(this.text.length, this.at + 1)]);
  }

  /** An error about the last byte read. */
  error(this: Pinned<Reader>, why: string): u16 {
    throw new ThrownStrAndUsize([why, this.at]);
  }

  /** An error about the last byte read. */
  error_2(this: Pinned<Reader>, why: string): void {
    throw new ThrownStrAndUsize([why, this.at]);
  }

  /** Skips whitespace and returns the next byte. */
  parseWhitespace(this: Pinned<Reader>): u8 | null {
    for (;;) {
      const peek = this.peek();
      if (!(peek !== null && (peek === 32 || peek === 10 || peek === 9 || peek === 13))) break;
      this.at++;
    }
    return this.peek();
  }

  value(this: Pinned<Reader>): void {
    const first = this.parseWhitespace();
    if (first === null) {
      this.peekError(EOF_IN_VALUE);
      return;
    }
    switch (first) {
      case ch("n"):
        this.ident(letters("ull"));
        return;
      case ch("t"):
        this.ident(letters("rue"));
        return;
      case ch("f"):
        this.ident(letters("alse"));
        return;
      case ch("-"):
        this.at++;
        this.number();
        return;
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
        this.number();
        return;
      case ch('"'):
        this.at++;
        this.string();
        return;
      case ch("["):
      case ch("{"):
        this.remainingDepth = (this.remainingDepth - 1) & 255;
        if (this.remainingDepth === 0) {
          this.peekError("recursion limit exceeded");
          return;
        }
        this.at++;
        if (first === ch("[")) this.list();
        else this.map();
        this.remainingDepth = (this.remainingDepth + 1) & 255;
        return;
      default:
        this.peekError("expected value");
        return;
    }
  }

  /** `rest` is the keyword without its first letter, which the caller has already matched. */
  ident(this: Pinned<Reader>, rest: Bytes): void {
    this.at++;
    for (const expected of rest) {
      const byte = this.next();
      if (byte === null) {
        this.error_2(EOF_IN_VALUE);
        return;
      }
      if (byte !== null && byte !== expected) {
        this.error_2("expected ident");
        return;
      }
    }
  }

  /** Skips digits and returns how many there were. */
  digits(this: Pinned<Reader>): usize {
    const start = this.at;
    for (;;) {
      const peek = this.peek();
      if (!(peek !== null && isAsciiDigit(peek))) break;
      this.at++;
    }
    return this.at - start;
  }

  /** Starts after the sign. */
  number(this: Pinned<Reader>): void {
    const start = this.at;
    const x = this.next();
    if (x === null) {
      this.error_2(EOF_IN_VALUE);
      return;
    }
    if (x !== null && x === ch("0")) {
      const peek = this.peek();
      if (peek !== null && isAsciiDigit(peek)) {
        this.peekError(INVALID_NUMBER);
        return;
      }
    }
    if (!(x !== null && x === ch("0"))) {
      if (x !== null && x >= ch("1") && x <= ch("9")) {
        this.digits();
      } else {
        this.error_2(INVALID_NUMBER);
        return;
      }
    }
    if (this.peek() === ch(".")) {
      this.at++;
      if (this.digits() === 0) {
        this.peekError(this.peek() !== null ? INVALID_NUMBER : EOF_IN_VALUE);
        return;
      }
    }
    const peek = this.peek();
    if (peek !== null && (peek === 101 || peek === 69)) {
      this.at++;
      const peek2 = this.peek();
      if (peek2 !== null && (peek2 === 43 || peek2 === 45)) this.at++;
      const byte = this.next();
      if (byte === null) {
        this.error_2(EOF_IN_VALUE);
        return;
      }
      if (byte !== null && !isAsciiDigit(byte)) {
        this.error_2(INVALID_NUMBER);
        return;
      }
      this.digits();
    }
    const numberText = start <= this.at && this.at <= this.text.length ? cut(this.text, start, this.at) : NOTHING;
    const number = isUtf8(numberText) ? floatIn(latin1(numberText)) : null;
    if (number !== null && numberIsInfinite(+number)) this.error_2("number out of range");
  }

  /** Starts after the quote. */
  string(this: Pinned<Reader>): void {
    for (;;) {
      const x = this.next();
      if (x === null) {
        this.error_2(EOF_IN_STRING);
        return;
      }
      if (x !== null && x === ch('"')) return;
      if (x !== null && x === ch("\\")) {
        this.escape();
      } else if (x !== null && x <= 31) {
        const why = "control character (\\u0000-\\u001F) found while parsing a string";
        this.error_2(why);
        return;
      }
    }
  }

  /** Starts after the backslash. */
  escape(this: Pinned<Reader>): void {
    const x = this.next();
    if (x === null) {
      this.error_2(EOF_IN_STRING);
      return;
    }
    if (
      x !== null &&
      (x === ch('"') ||
        x === ch("\\") ||
        x === ch("/") ||
        x === ch("b") ||
        x === ch("f") ||
        x === ch("n") ||
        x === ch("r") ||
        x === ch("t"))
    )
      return;
    if (x !== null && x === ch("u")) {
      const hex = this.hex();
      if (hex >= 56320 && hex <= 57343) {
        this.error_2(LONE_SURROGATE);
        return;
      }
      if (hex >= 55296 && hex <= 56319) {
        const all = "\\u";
        for (let i = 0; i < 2; i++) {
          const expected = all.charCodeAt(i);
          const byte = this.next();
          if (byte === null) {
            this.error_2(EOF_IN_STRING);
            return;
          }
          if (byte !== null && byte !== expected) {
            this.error_2("unexpected end of hex escape");
            return;
          }
        }
        const hex2 = this.hex();
        if (hex2 >= 56320 && hex2 <= 57343) return;
        this.error_2(LONE_SURROGATE);
        return;
      }
      return;
    }
    this.error_2("invalid escape");
  }

  /** The four digits after `\u`. */
  hex(this: Pinned<Reader>): u16 {
    const to = this.at + 4;
    if (!(this.at <= to && to <= this.text.length)) {
      this.at = this.text.length;
      return this.error(EOF_IN_STRING);
    }
    const digits = cut(this.text, this.at, to);
    this.at += 4;
    const text = isUtf8(digits) ? latin1(digits) : null;
    const text2 = text !== null && digits.every(x => isAsciiHexDigit(x)) ? text : null;
    const unit = text2 !== null ? parseU16(text2, 16) : null;
    if (unit !== null) return unit;
    return this.error("invalid escape");
  }

  /** Starts after the `[`. */
  list(this: Pinned<Reader>): void {
    let isFirst: boolean = true;
    for (;;) {
      const whitespace = this.parseWhitespace();
      if (whitespace === null) {
        this.peekError("EOF while parsing a list");
        return;
      }
      if (whitespace !== null && whitespace === ch("]")) {
        this.at++;
        return;
      }
      if (!(whitespace !== null && isFirst)) {
        if (whitespace !== null && whitespace === ch(",")) {
          this.at++;
          const whitespace2 = this.parseWhitespace();
          if (whitespace2 === null) {
            this.peekError(EOF_IN_VALUE);
            return;
          }
          if (whitespace2 !== null && whitespace2 === ch("]")) {
            this.peekError("trailing comma");
            return;
          }
        } else {
          this.peekError("expected `,` or `]`");
          return;
        }
      }
      isFirst = false;
      this.value();
    }
  }

  /** Starts after the `{`. */
  map(this: Pinned<Reader>): void {
    let isFirst: boolean = true;
    for (;;) {
      const whitespace = this.parseWhitespace();
      if (whitespace === null) {
        this.peekError(EOF_IN_OBJECT);
        return;
      }
      if (whitespace !== null && whitespace === ch("}")) {
        this.at++;
        return;
      }
      if (!(whitespace !== null && whitespace === ch('"') && isFirst)) {
        if (whitespace !== null && isFirst) {
          this.peekError(NO_KEY);
          return;
        }
        if (whitespace !== null && whitespace === ch(",")) {
          this.at++;
          const whitespace2 = this.parseWhitespace();
          if (whitespace2 === null) {
            this.peekError(EOF_IN_VALUE);
            return;
          }
          if (!(whitespace2 !== null && whitespace2 === ch('"'))) {
            if (whitespace2 !== null && whitespace2 === ch("}")) {
              this.peekError("trailing comma");
              return;
            }
            this.peekError(NO_KEY);
            return;
          }
        } else {
          this.peekError("expected `,` or `}`");
          return;
        }
      }
      isFirst = false;
      this.at++;
      this.string();
      const whitespace2 = this.parseWhitespace();
      if (whitespace2 === null) {
        this.peekError(EOF_IN_OBJECT);
        return;
      }
      if (whitespace2 !== null && whitespace2 === ch(":")) {
        this.at++;
      } else {
        this.peekError("expected `:`");
        return;
      }
      this.value();
    }
  }
}

/**
 * Returns the JSON in `text`, the contents of the file at `path`. `Err` holds oxlint's error for a file that it can't
 * parse.
 */
export function jsonForOxlint(path: Bytes, text: Bytes): Buf {
  if (!isUtf8(text)) throw new ThrownVecU8(concat(letters("Failed to parse config "), path, WITH_ERROR_CUSTOM));
  const text2 = withoutComments(text);
  if (text2 === null) {
    const error = pinned(new Buf());
    for (const item of [letters("Failed to parse jsonc file "), path, letters(": Kind(InvalidData)")] as const) error.add(item);
    throw new ThrownVecU8(error);
  }
  const reader = pinned(new Reader(text2.bytes(), 0, 128));
  let read: true | ThrownStrAndUsize;
  try {
    reader.value();
    if (reader.parseWhitespace() !== null) reader.peekError("trailing characters");
    read = true;
  } catch (e) {
    if (!(e instanceof ThrownStrAndUsize)) throw e;
    read = e;
  }
  if (!(read instanceof ThrownStrAndUsize)) return text2.moved();
  const why = read.error[0];
  const end = read.error[1];
  const before = end <= text2.length ? cut(text2.room, 0, end) : NOTHING;
  const lastIndex = immutableLastIndexOfChar(before, 10);
  const lineStart = lastIndex !== null ? lastIndex + 1 : 0;
  const line = 1 + immutableCountChar(before, 10);
  const positionText = ` at line ${line} column ${end - lineStart}`;
  throw new ThrownVecU8(concat(letters("Failed to parse oxlint config "), path, letters(".\n"), bytesNear(why), bytesNear(positionText)));
}

class ThrownStrAndUsize {
  constructor(readonly error: [string, usize]) {}
}
