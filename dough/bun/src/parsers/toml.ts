"use on demand";
import { Buf, utf8Of, zeros } from "../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesOf,
  cut,
  isAsciiAlphanumeric,
  isAsciiDigit,
  isAsciiGraphic,
  isAsciiHexDigit,
  isAsciiLetter,
  startsWith,
  startsWithText,
  storeWtf8,
} from "../../rust/bytes.ts";
import { Ref, caught, failureOf, unreachable, wrappingSub } from "../../rust/core.ts";
import { Formatter } from "../../rust/formatting.ts";
import { asUtf8, isAscii } from "../../rust/highway.ts";
import { checkedAddU64, checkedMulU64, fromU32 } from "../../rust/integers.ts";
import { serialIn } from "../../rust/pointers.ts";
import { Vec, pinned, roomy } from "../../rust/vec.ts";
import { bitOf, ch, floatOf, i64, latin1, letters, u64, wrapI64, wrapU64 } from "dough";
import { EArray, type ENumber, EObject, EString, TomlDateTimeKind, newNumber } from "../ast/e.ts";
import { Expr, booleanIntoDataStore, dataEArray, dataEObject, numberIntoDataStore } from "../ast/expr.ts";
import { AddErrorOptions, type Loc, Log, Source } from "../ast/index.ts";
import { storeRefAsPtr } from "../ast/nodes.ts";
import { babyVecIntoBumpSlice_U8 } from "../bun-alloc/mimalloc-arena.ts";
import { hexDigitValueU32 } from "../bun-core/fmt.ts";
import { contains, indexOfCharUsize } from "../bun-core/string/immutable.ts";
import type { StackCheck } from "../bun-core/util.ts";
import { type AutoHashContext, HashMap, OfAutoHashContext26 } from "../collections/zig-hash-map.ts";
import { ThrownInvalidCharacter, ThrownSourceTooLarge, ThrownVecU8AndUsize } from "../common/records.ts";
import { ownIntoDataStore } from "../common/traits.ts";
import { cowDeref_U8s } from "../model/alloc/borrow.ts";
import { fmtParseDouble } from "../model/core/fmt.ts";
import { init, isSafeToRecurse } from "../model/core/util.ts";
import { ErrorKind, ThrownParsersErrorError, errorFrom_42 } from "./error.ts";
import { withErrorsUtf8 } from "../simdutf-sys/simdutf.ts";

const A_SIGN_IS: Bytes = letters("A sign is not allowed on hexadecimal, octal, or binary integers");

const INTEGER_CANNOT_BE: Bytes = letters(
  "Integer cannot be losslessly represented as a JavaScript number; it must be within +/-(2^53 - 1)",
);

const INVALID_DATE_TIME: Bytes = letters("Invalid date-time offset: expected ':' between hours and minutes");
const INVALID_TIME_EXPECTED: Bytes = letters("Invalid time: expected at least one digit of fractional seconds");
const UNTERMINATED_STRING_NEWLINES: Bytes = letters("Unterminated string; newlines must be escaped in basic strings");

/**
 * Tracks how a table or array came to exist, which decides whether later
 * syntax may extend it. See "Table" and "Array of Tables" in the spec.
 */
const enum Kind {
  /** `[a]` — explicitly defined by a table header. */
  Header,
  /** Created on the way to a deeper header (`[a.b]` creates `a`). */
  HeaderImplicit,
  /**
   * Created by a dotted key (`a.b = 1` creates `a`); records the block so
   * only dotted keys from the same block may extend it.
   */
  Dotted,
  /** An element of an array of tables. */
  ArrayElem,
  /** `{ ... }` — closed to all later extension. */
  Inline,
  /** `[[a]]` — appendable only by another `[[a]]`. */
  AotArray,
  /** `a = [ ... ]` — a value; never extendable. */
  StaticArray,
}

class Meta implements Value {
  constructor(
    readonly kind: Kind,
    readonly block: u32,
  ) {}
}

const enum PErr {
  /** Already logged. */
  Syntax,
  Oom,
  StackOverflow,
}

/**
 * A decoded key segment: the key text (borrowed from the source or built in
 * the bump arena when escapes were involved) plus its source position.
 */
class KeySeg implements Value {
  constructor(
    readonly text: Bytes,
    readonly pos: usize,
  ) {}
}

/** What begins a top-level expression. */
const enum LineStartKind {
  Eof,
  /** `[` (`aot` for `[[`) at `pos`. */
  TableOpen,
  Key,
}
type LineStart =
  | { readonly kind: LineStartKind.Eof }
  | { readonly kind: LineStartKind.TableOpen; readonly aot: boolean; readonly pos: usize }
  | { readonly kind: LineStartKind.Key; readonly value: KeySeg };

/** What follows a key segment in a `key = value` path. */
const enum KeyvalSep {
  Dot,
  Equals,
}

/** What follows a key segment inside a `[...]` / `[[...]]` header. */
const enum HeaderSep {
  Dot,
  Close,
}

/** What begins an entry inside an inline table. */
const enum InlineKeyKind {
  Key,
  Close,
  Eof,
}
type InlineKey =
  | { readonly kind: InlineKeyKind.Key; readonly value: KeySeg }
  | { readonly kind: InlineKeyKind.Close }
  | { readonly kind: InlineKeyKind.Eof; readonly pos: usize };

/** What separates or ends list elements (arrays and inline tables). */
const enum ListSep {
  Comma,
  Close,
}

/** A value token: the payload is fully decoded by the scanner. */
class ValueToken implements Value {
  constructor(
    readonly pos: usize,
    readonly data: ValueData,
  ) {}
}

const enum ValueDataKind {
  String,
  Number,
  /** One of the four TOML date/time kinds, as its source text (always ASCII). */
  DateTime,
  Boolean,
  ArrayOpen,
  InlineOpen,
}
type ValueData =
  | { readonly kind: ValueDataKind.String; readonly text: Bytes; readonly isAscii: boolean }
  | { readonly kind: ValueDataKind.Number; readonly value: number }
  | { readonly kind: ValueDataKind.DateTime; readonly text: Bytes; readonly what: TomlDateTimeKind }
  | { readonly kind: ValueDataKind.Boolean; readonly value: boolean }
  | { readonly kind: ValueDataKind.ArrayOpen }
  | { readonly kind: ValueDataKind.InlineOpen };

/** What occupies an array element position. */
const enum ArrayItemKind {
  Value,
  Close,
  Eof,
}
type ArrayItem =
  | { readonly kind: ArrayItemKind.Value; readonly value: ValueToken }
  | { readonly kind: ArrayItemKind.Close }
  | { readonly kind: ArrayItemKind.Eof; readonly pos: usize };

/**
 * A token of a document, as a range of its text. What is between two tokens is white space, line
 * breaks and comments.
 */
export class Token implements Value {
  constructor(
    readonly kind: TokenKind,
    readonly start: u32,
    readonly end: u32,
  ) {}
}

export const enum TokenKind {
  /** `[` of `[a]` */
  TableOpen,
  /** `]` of `[a]` */
  TableClose,
  /** `[[` of `[[a]]` */
  ArrayTableOpen,
  /** `]]` of `[[a]]` */
  ArrayTableClose,
  /** One segment of a key, with its quotes. */
  Key,
  Dot,
  Equals,
  /** A string, a number, a date, a time or a boolean. */
  Scalar,
  ArrayOpen,
  ArrayClose,
  InlineOpen,
  InlineClose,
  Comma,
}

/**
 * The tokens of `text` in its order, for who wants a document as it is written. The syntax is
 * what `TOML.parse` takes. What tables and keys mean is not looked at (a key can be there
 * twice), and an integer can have any size. `Err`: what is wrong with the syntax, and at which byte.
 */
export function tomlTokens(text: Bytes): Vec<Token> {
  const source = pinned(Source.initPathString(NOTHING, text));
  const log = Log.init();
  const isShortEnough = !(
    failureOf(() => source.checkParseableLen(log, "TOML document"), ThrownSourceTooLarge) instanceof ThrownSourceTooLarge
  );
  const tokenizer = pinned(
    new Tokenizer(new Scanner(/* src */ text, /* pos */ 0, source, log, /* redact */ false, /* keepsText */ true), new Vec<Token>()),
  );
  if (isShortEnough && !(tokenizer.document() instanceof ThrownTomlPErr)) return tokenizer.tokens.moved();
  let error: [Pinned<Buf>, usize];
  if (log.msgs.length > 0) {
    const first = log.msgs.room[0];
    const location = first.data.location;
    error = [Buf.of(cowDeref_U8s(first.data.text)), location !== null ? location.offset : 0];
  } else {
    error = [Buf.ofText("Syntax error"), 0];
  }
  throw new ThrownVecU8AndUsize(error);
}

export function tomlParse(source: Pinned<Source>, log: Log, redactLogs: boolean): Expr | ThrownParsersErrorError {
  try {
    source.checkParseableLen(log, "TOML document");
  } catch (e) {
    if (!(e instanceof ThrownSourceTooLarge)) throw e;
    return new ThrownParsersErrorError(errorFrom_42());
  }
  const parser = pinned(
    new Parser(
      new Scanner(/* src */ cowDeref_U8s(source.contents), /* pos */ 0, source, log, redactLogs, /* keepsText */ false),
      init(),
      /* meta */ HashMap.default2(OfAutoHashContext26),
      /* block */ 0,
    ),
  );
  const root = parser.parseRoot();
  if (!(root instanceof ThrownTomlPErr)) return root;
  if (root instanceof ThrownTomlPErr && root.error === PErr.Syntax) return new ThrownParsersErrorError({ kind: ErrorKind.SyntaxError });
  if (root instanceof ThrownTomlPErr && root.error === PErr.Oom) return new ThrownParsersErrorError({ kind: ErrorKind.Alloc });
  return new ThrownParsersErrorError({ kind: ErrorKind.StackOverflow });
}

const MAX_SAFE_INTEGER: i64 = 0x1fffffffffffffn; // (1n << 53) - 1n

const BARE_CR: Bytes = bytesOf("Bare carriage return is not allowed; use \\r\\n or \\n");
const UNDERSCORE_IN_NUMBER: Bytes = bytesOf("Underscores in numbers must be surrounded by digits");

/**
 * TOML says excess fractional-second precision "should be truncated, not
 * rounded"; Temporal rejects more than its 9 digits, so drop the rest here.
 */
function truncateFractionalSeconds(text: Bytes): Bytes {
  const dot = indexOfCharUsize(text, ch("."));
  if (dot === null) return text;
  const fracStart = dot + 1;
  let fracEnd: usize = fracStart;
  while (fracEnd < text.length && isAsciiDigit(text[fracEnd])) fracEnd++;
  if (fracEnd - fracStart <= 9) return text;
  const keep = fracStart + 9;
  const out = pinned(new Buf(keep + (text.length - fracEnd)));
  out.add(cut(text, 0, keep));
  out.add(cut(text, fracEnd));
  return babyVecIntoBumpSlice_U8(out);
}

function isBareKeyChar(c: u8): boolean {
  "use inline";
  return isAsciiAlphanumeric(c) || c === ch("-") || c === ch("_");
}

function locOf(pos: usize): Loc {
  return pos;
}

/**
 * Owns the byte cursor. The only component that reads source bytes; every
 * public method scans one token (or one fixed construct) for one grammar
 * position and skips exactly the leading trivia that position allows.
 */
class Scanner implements Value {
  constructor(
    public src: Bytes,
    public pos: usize,
    readonly source: Pinned<Source>,
    readonly log: Log,
    readonly redact: boolean,
    /** The caller goes by the text of a number, so its value need not fit anything. */
    readonly keepsText: boolean,
  ) {}

  err(this: Pinned<Scanner>, pos: usize, msg: Bytes): PErr {
    return this.errFmt(pos, asUtf8(msg));
  }

  errFmt(this: Pinned<Scanner>, pos: usize, args: string): PErr {
    "use inline";
    this.log.addErrorFmtOpts(args, new AddErrorOptions(this.source, locOf(pos), /* len */ 0, this.redact));
    return PErr.Syntax;
  }

  /** `{before} '{key}'{after}`; the key text is omitted when redacting. */
  errKeyed(this: Pinned<Scanner>, pos: usize, before: string, key: Bytes, after: string): PErr {
    if (this.redact) {
      return this.errFmt(pos, `${before}${after}`);
    }
    return this.errFmt(pos, `${before} '${asUtf8(key)}'${after}`);
  }

  errChar(this: Pinned<Scanner>, pos: usize, what: string): PErr {
    if (pos >= this.src.length) {
      return this.errFmt(pos, `${what} end of file`);
    }
    if (pos < this.src.length && this.redact) {
      return this.errFmt(pos, `${what} (redacted)`);
    }
    if (pos < this.src.length) {
      const c = this.src[pos];
      if (isAsciiGraphic(c)) {
        return this.errFmt(pos, `${what} '${utf8Of(c)}'`);
      }
    }
    if (pos >= this.src.length) unreachable();
    const c = this.src[pos];
    const how = Formatter.with(1761607712, 2, null);
    return this.errFmt(pos, `${what} (0x${how.number(c.toString(16).toUpperCase(), "0x")})`);
  }

  /**
   * A bare word in value position is almost always an unquoted string,
   * which the old parser silently accepted; name the fix directly.
   */
  errUnquotedString(this: Pinned<Scanner>, pos: usize): PErr {
    let end: usize = pos;
    while (end < this.src.length && isBareKeyChar(this.peekAt(end)) && end - pos < 64) end++;
    if (this.redact || end === pos) return this.err(pos, letters("Strings must be quoted"));
    return this.errFmt(pos, `Strings must be quoted: "${asUtf8(cut(this.src, pos, end))}"`);
  }

  peek(this: Pinned<Scanner>): u8 {
    return this.peekAt(this.pos);
  }

  peekAt(this: Pinned<Scanner>, pos: usize): u8 {
    "use inline";
    if (pos < this.src.length) return this.src[pos];
    return 0;
  }

  atEof(this: Pinned<Scanner>): boolean {
    return this.pos >= this.src.length;
  }

  /** Skips spaces and tabs (`ws` in the ABNF). */
  skipWs(this: Pinned<Scanner>): void {
    "use inline";
    for (;;) {
      const peek = this.peek();
      if (!(peek === 32 || peek === 9)) break;
      this.pos++;
    }
  }

  /** Consumes a newline (LF or CRLF). Returns an error for a bare CR. */
  expectNewline(this: Pinned<Scanner>): true | ThrownTomlPErr {
    const peek = this.peek();
    if (peek === 10) {
      this.pos++;
      return true;
    }
    if (peek === 13) {
      if (this.peekAt(this.pos + 1) === 10) {
        this.pos += 2;
        return true;
      }
      return new ThrownTomlPErr(this.err(this.pos, BARE_CR));
    }
    return new ThrownTomlPErr(this.errChar(this.pos, "Expected a newline but found"));
  }

  /**
   * Scans a `# comment` up to (not including) the line terminator,
   * rejecting control characters.
   */
  skipComment(this: Pinned<Scanner>): true | ThrownTomlPErr {
    this.pos++;
    for (;;) {
      const c = this.peek();
      switch (c) {
        case 0:
          if (this.atEof()) return true;
          break;
        case 10:
          return true;
        case 13:
          if (this.peekAt(this.pos + 1) === 10) return true;
          return new ThrownTomlPErr(this.err(this.pos, BARE_CR));
        case 9:
          this.pos++;
          continue;
      }
      if (c < 32 || c === 127) return new ThrownTomlPErr(this.errChar(this.pos, "Control character is not allowed in a comment:"));
      this.pos++;
    }
  }

  /** Skips whitespace, comments, and newlines (`ws-comment-newline`). */
  skipWsCommentNewline(this: Pinned<Scanner>): true | ThrownTomlPErr {
    for (;;) {
      switch (this.peek()) {
        case ch(" "):
        case 9:
          this.pos++;
          break;
        case 10:
        case 13: {
          const result = this.expectNewline();
          if (result instanceof ThrownTomlPErr) return result;
          break;
        }
        case ch("#"): {
          const result = this.skipComment();
          if (result instanceof ThrownTomlPErr) return result;
          break;
        }
        default:
          return true;
      }
    }
  }

  /**
   * Whole-document validation and BOM handling, before any scanning.
   * Returns the position of the first content byte.
   */
  initDocument(this: Pinned<Scanner>): usize | ThrownTomlPErr {
    // A TOML document must be valid UTF-8 as a whole.
    const validation = withErrorsUtf8(this.src);
    if (!validation.isSuccessful()) return new ThrownTomlPErr(this.err(validation.count, letters("Invalid UTF-8 byte sequence")));
    // Skip a leading byte-order mark.
    if (startsWithText(this.src, "\xef\xbb\xbf")) this.pos = 3;
    return this.pos;
  }

  scanLineStart(this: Pinned<Scanner>): LineStart | ThrownTomlPErr {
    const result = this.skipWsCommentNewline();
    if (result instanceof ThrownTomlPErr) return result;
    if (this.atEof()) return { kind: LineStartKind.Eof };
    if (this.peek() === ch("[")) {
      const pos = this.pos;
      this.pos++;
      // `array-table-open = %x5B.5B`: the second bracket is adjacent.
      const aot = this.peek() === ch("[");
      if (aot) this.pos++;
      return { kind: LineStartKind.TableOpen, aot, pos };
    }
    const scanKeySegment = this.scanKeySegment();
    if (scanKeySegment instanceof ThrownTomlPErr) return scanKeySegment;
    return { kind: LineStartKind.Key, value: scanKeySegment };
  }

  /** One key segment (bare, basic-quoted, or literal-quoted). */
  scanKeySegment(this: Pinned<Scanner>): KeySeg | ThrownTomlPErr {
    const pos = this.pos;
    const c = this.peek();
    if (c === ch('"')) {
      const result = this.scanBasicString(false);
      if (result instanceof ThrownTomlPErr) return result;
      const text = result[0];
      return new KeySeg(text, pos);
    }
    if (c === ch("'")) {
      const result = this.scanLiteralString(false);
      if (result instanceof ThrownTomlPErr) return result;
      const text = result[0];
      return new KeySeg(text, pos);
    }
    if (isBareKeyChar(c)) {
      const start = this.pos;
      while (isBareKeyChar(this.peek())) this.pos++;
      return new KeySeg(cut(this.src, start, this.pos), pos);
    }
    return new ThrownTomlPErr(this.errChar(pos, "Expected a key but found"));
  }

  /**
   * The segment after a dot or a table-open bracket (`dot-sep = ws "." ws`
   * and `std-table-open = "[" ws`: spaces/tabs only, then a key).
   */
  scanKeyAfterSep(this: Pinned<Scanner>): KeySeg | ThrownTomlPErr {
    this.skipWs();
    const result = this.scanKeySegment();
    if (result instanceof ThrownTomlPErr) return result;
    return result;
  }

  /** After a key segment in a `key = value` path: `ws` then `.` or `=`. */
  scanKeyvalSep(this: Pinned<Scanner>): KeyvalSep | ThrownTomlPErr {
    this.skipWs();
    const peek = this.peek();
    if (peek === ch(".")) {
      this.pos++;
      return KeyvalSep.Dot;
    }
    if (peek === ch("=")) {
      this.pos++;
      return KeyvalSep.Equals;
    }
    return new ThrownTomlPErr(this.errChar(this.pos, "Expected '=' after a key but found"));
  }

  /**
   * After a key segment in a header: `ws` then `.` or the closing
   * bracket(s). `]]` must be adjacent (`array-table-close = %x5D.5D`).
   */
  scanHeaderSep(this: Pinned<Scanner>, aot: boolean): HeaderSep | ThrownTomlPErr {
    this.skipWs();
    const peek = this.peek();
    if (peek === ch(".")) {
      this.pos++;
      return HeaderSep.Dot;
    }
    if (peek === ch("]")) {
      this.pos++;
      if (aot) {
        if (this.peek() !== ch("]"))
          return new ThrownTomlPErr(this.errChar(this.pos, "Expected ']]' to close an array-of-tables header but found"));
        this.pos++;
      }
      return HeaderSep.Close;
    }
    return new ThrownTomlPErr(
      aot
        ? this.errChar(this.pos, "Expected ']]' to close an array-of-tables header but found")
        : this.errChar(this.pos, "Expected ']' to close a table header but found"),
    );
  }

  /**
   * What begins an inline-table entry: `ws-comment-newline` then a key or
   * the closing brace (TOML 1.1 allows multi-line inline tables).
   */
  scanInlineKey(this: Pinned<Scanner>): InlineKey | ThrownTomlPErr {
    const result = this.skipWsCommentNewline();
    if (result instanceof ThrownTomlPErr) return result;
    if (this.peek() === ch("}")) {
      this.pos++;
      return { kind: InlineKeyKind.Close };
    }
    if (this.atEof()) return { kind: InlineKeyKind.Eof, pos: this.pos };
    const scanKeySegment = this.scanKeySegment();
    if (scanKeySegment instanceof ThrownTomlPErr) return scanKeySegment;
    return { kind: InlineKeyKind.Key, value: scanKeySegment };
  }

  /**
   * The value after `=`: `keyval-sep = ws %x3D ws` — spaces/tabs only,
   * never a newline or comment, then exactly one value.
   */
  scanValueRequired(this: Pinned<Scanner>): ValueToken | ThrownTomlPErr {
    this.skipWs();
    const peek = this.peek();
    if (peek === 10 || peek === 13)
      return new ThrownTomlPErr(this.err(this.pos, letters("Missing value after '='; values must be on the same line")));
    if (peek === 0 && this.atEof()) return new ThrownTomlPErr(this.err(this.pos, letters("Missing value after '='")));
    const result = this.scanValueToken();
    if (result instanceof ThrownTomlPErr) return result;
    return result;
  }

  /**
   * An array element position: `ws-comment-newline` then a value, the
   * closing bracket (empty array or trailing comma), or EOF.
   */
  scanArrayItem(this: Pinned<Scanner>): ArrayItem | ThrownTomlPErr {
    const result = this.skipWsCommentNewline();
    if (result instanceof ThrownTomlPErr) return result;
    if (this.peek() === ch("]")) {
      this.pos++;
      return { kind: ArrayItemKind.Close };
    }
    if (this.atEof()) return { kind: ArrayItemKind.Eof, pos: this.pos };
    const scanValueToken = this.scanValueToken();
    if (scanValueToken instanceof ThrownTomlPErr) return scanValueToken;
    return { kind: ArrayItemKind.Value, value: scanValueToken };
  }

  /** After a list element: `ws-comment-newline` then `,` or the closer. */
  scanListSep(this: Pinned<Scanner>, close: u8, what: string): ListSep | ThrownTomlPErr {
    const result = this.skipWsCommentNewline();
    if (result instanceof ThrownTomlPErr) return result;
    const c = this.peek();
    if (c === ch(",")) {
      this.pos++;
      return ListSep.Comma;
    }
    if (c === close) {
      this.pos++;
      return ListSep.Close;
    }
    return new ThrownTomlPErr(this.errChar(this.pos, what));
  }

  /**
   * After an expression: optional whitespace, optional comment, then a
   * newline or EOF.
   */
  scanLineEnd(this: Pinned<Scanner>, after: Bytes): true | ThrownTomlPErr {
    this.skipWs();
    if (this.peek() === ch("#")) {
      const result = this.skipComment();
      if (result instanceof ThrownTomlPErr) return result;
    }
    if (this.atEof()) return true;
    const peek = this.peek();
    if (peek === 10 || peek === 13) return this.expectNewline();
    return new ThrownTomlPErr(this.errFmt(this.pos, `Expected a newline or end of file after ${asUtf8(after)}`));
  }

  /**
   * One value token at the cursor (leading trivia already handled by the
   * mode wrappers). Scalars are fully decoded here.
   */
  scanValueToken(this: Pinned<Scanner>): ValueToken | ThrownTomlPErr {
    const pos = this.pos;
    const c = this.peek();
    let data: ValueData;
    matched: {
      switch (c) {
        case ch('"'): {
          let text: Bytes;
          let isAscii2: boolean;
          if (startsWithText(cut(this.src, this.pos), '"""')) {
            const result = this.scanBasicString(true);
            if (result instanceof ThrownTomlPErr) return result;
            text = result[0];
            isAscii2 = result[1];
          } else {
            const result = this.scanBasicString(false);
            if (result instanceof ThrownTomlPErr) return result;
            text = result[0];
            isAscii2 = result[1];
          }
          data = { kind: ValueDataKind.String, text, isAscii: isAscii2 };
          break matched;
        }
        case ch("'"): {
          let text: Bytes;
          let isAscii2: boolean;
          if (startsWithText(cut(this.src, this.pos), "'''")) {
            const result = this.scanLiteralString(true);
            if (result instanceof ThrownTomlPErr) return result;
            text = result[0];
            isAscii2 = result[1];
          } else {
            const result = this.scanLiteralString(false);
            if (result instanceof ThrownTomlPErr) return result;
            text = result[0];
            isAscii2 = result[1];
          }
          data = { kind: ValueDataKind.String, text, isAscii: isAscii2 };
          break matched;
        }
        case ch("t"): {
          const result = this.expectKeyword(letters("true"));
          if (result instanceof ThrownTomlPErr) return result;
          data = { kind: ValueDataKind.Boolean, value: true };
          break matched;
        }
        case ch("f"): {
          const result = this.expectKeyword(letters("false"));
          if (result instanceof ThrownTomlPErr) return result;
          data = { kind: ValueDataKind.Boolean, value: false };
          break matched;
        }
        case ch("["):
          this.pos++;
          data = { kind: ValueDataKind.ArrayOpen };
          break matched;
        case ch("{"):
          this.pos++;
          data = { kind: ValueDataKind.InlineOpen };
          break matched;
        case ch("i"):
        case ch("n"):
        case ch("+"):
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
        case ch("9"): {
          const result = this.scanNumberOrDatetime();
          if (result instanceof ThrownTomlPErr) return result;
          data = result;
          break matched;
        }
      }
      if (isAsciiLetter(c)) return new ThrownTomlPErr(this.errUnquotedString(pos));
      return new ThrownTomlPErr(this.errChar(pos, "Expected a value but found"));
    }
    return new ValueToken(pos, data);
  }

  expectKeyword(this: Pinned<Scanner>, word: Bytes): true | ThrownTomlPErr {
    const pos = this.pos;
    if (startsWith(cut(this.src, this.pos), word)) {
      const after = this.peekAt(this.pos + word.length);
      // A keyword must be followed by a value terminator, not more
      // bare characters: `truex` and `tru` are both errors.
      if (!isBareKeyChar(after)) {
        this.pos += word.length;
        return true;
      }
    }
    return new ThrownTomlPErr(this.errUnquotedString(pos));
  }

  scanNumberOrDatetime(this: Pinned<Scanner>): ValueData | ThrownTomlPErr {
    // Date/times start with an unsigned digit run: `DDDD-` or `DD:`.
    if (isAsciiDigit(this.peek())) {
      const d = this.digitRunLen(this.pos);
      if (d === 4 && this.peekAt(this.pos + 4) === ch("-")) {
        const result = this.scanDatetimeFromDate();
        if (result instanceof ThrownTomlPErr) return result;
        const [text, kind] = result;
        const expectValueTerminator = this.expectValueTerminator();
        if (expectValueTerminator instanceof ThrownTomlPErr) return expectValueTerminator;
        return { kind: ValueDataKind.DateTime, text, what: kind };
      }
      if (d === 2 && this.peekAt(this.pos + 2) === ch(":")) {
        const start = this.pos;
        const scanTimeDigits = this.scanTimeDigits();
        if (scanTimeDigits instanceof ThrownTomlPErr) return scanTimeDigits;
        const expectValueTerminator = this.expectValueTerminator();
        if (expectValueTerminator instanceof ThrownTomlPErr) return expectValueTerminator;
        return { kind: ValueDataKind.DateTime, text: cut(this.src, start, this.pos), what: TomlDateTimeKind.LocalTime };
      }
    }
    const scanNumber = this.scanNumber();
    if (scanNumber instanceof ThrownTomlPErr) return scanNumber;
    return scanNumber;
  }

  digitRunLen(this: Pinned<Scanner>, start: usize): usize {
    "use inline";
    let i: usize = start;
    while (isAsciiDigit(this.peekAt(i))) i++;
    return i - start;
  }

  /** Exactly `n` ASCII digits starting at `pos`; returns their value. */
  readDigits(this: Pinned<Scanner>, n: usize, what: Bytes): u32 | ThrownTomlPErr {
    let value: u32 = 0;
    for (let i = 0; i < n; i++) {
      const c = this.peek();
      if (!isAsciiDigit(c)) return new ThrownTomlPErr(this.err(this.pos, what));
      value = ((Math.imul(value, 10) >>> 0) + ((c - ch("0")) & 255)) >>> 0;
      this.pos++;
    }
    return value;
  }

  /**
   * `YYYY-MM-DD` and everything that may follow it (time, offset).
   * Returns the full source text of the literal and which kind it is.
   */
  scanDatetimeFromDate(this: Pinned<Scanner>): [Bytes, TomlDateTimeKind] | ThrownTomlPErr {
    const start = this.pos;
    const year = this.readDigits(4, letters("Invalid date: expected a 4-digit year"));
    if (year instanceof ThrownTomlPErr) return year;
    if (this.peek() !== ch("-")) return new ThrownTomlPErr(this.err(this.pos, letters("Invalid date: expected '-' after the year")));
    this.pos++;
    const month = this.readDigits(2, letters("Invalid date: expected a 2-digit month"));
    if (month instanceof ThrownTomlPErr) return month;
    if (this.peek() !== ch("-")) return new ThrownTomlPErr(this.err(this.pos, letters("Invalid date: expected '-' after the month")));
    this.pos++;
    const dayPos = this.pos;
    const day = this.readDigits(2, letters("Invalid date: expected a 2-digit day"));
    if (day instanceof ThrownTomlPErr) return day;
    if (month < 1 || month > 12) return new ThrownTomlPErr(this.err(start, letters("Invalid date: month must be between 01 and 12")));
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    let maxDay: u32;
    switch (month) {
      case 1:
      case 3:
      case 5:
      case 7:
      case 8:
      case 10:
      case 12:
        maxDay = 31;
        break;
      case 4:
      case 6:
      case 9:
      case 11:
        maxDay = 30;
        break;
      default:
        if (leap) maxDay = 29;
        else maxDay = 28;
    }
    if (day < 1 || day > maxDay) return new ThrownTomlPErr(this.err(dayPos, letters("Invalid date: day is out of range for the month")));
    // Optional time part: 'T'/'t', or a space when a time clearly follows.
    const peek = this.peek();
    if (peek === ch("T") || peek === ch("t")) {
      this.pos++;
    } else if (
      peek === ch(" ") &&
      isAsciiDigit(this.peekAt(this.pos + 1)) &&
      isAsciiDigit(this.peekAt(this.pos + 2)) &&
      this.peekAt(this.pos + 3) === ch(":")
    ) {
      this.pos++;
    } else {
      return [cut(this.src, start, this.pos), TomlDateTimeKind.LocalDate];
    }
    const scanTimeDigits = this.scanTimeDigits();
    if (scanTimeDigits instanceof ThrownTomlPErr) return scanTimeDigits;
    // Optional offset.
    const peek2 = this.peek();
    let hasOffset: boolean;
    if (peek2 === ch("Z") || peek2 === ch("z")) {
      this.pos++;
      hasOffset = true;
    } else if (peek2 === ch("+") || peek2 === ch("-")) {
      this.pos++;
      const hour = this.readDigits(2, letters("Invalid date-time offset: expected 2-digit hours"));
      if (hour instanceof ThrownTomlPErr) return hour;
      if (this.peek() !== ch(":")) return new ThrownTomlPErr(this.err(this.pos, INVALID_DATE_TIME));
      this.pos++;
      const minute = this.readDigits(2, letters("Invalid date-time offset: expected 2-digit minutes"));
      if (minute instanceof ThrownTomlPErr) return minute;
      if (hour > 23) return new ThrownTomlPErr(this.err(start, letters("Invalid date-time offset: hours must be between 00 and 23")));
      if (minute > 59) return new ThrownTomlPErr(this.err(start, letters("Invalid date-time offset: minutes must be between 00 and 59")));
      hasOffset = true;
    } else {
      hasOffset = false;
    }
    const kind = hasOffset ? TomlDateTimeKind.OffsetDateTime : TomlDateTimeKind.LocalDateTime;
    return [cut(this.src, start, this.pos), kind];
  }

  /** `HH:MM[:SS[.frac]]` — seconds are optional in TOML 1.1. */
  scanTimeDigits(this: Pinned<Scanner>): true | ThrownTomlPErr {
    const start = this.pos;
    const hour = this.readDigits(2, letters("Invalid time: expected 2-digit hours"));
    if (hour instanceof ThrownTomlPErr) return hour;
    if (this.peek() !== ch(":")) return new ThrownTomlPErr(this.err(this.pos, letters("Invalid time: expected ':' after hours")));
    this.pos++;
    const minute = this.readDigits(2, letters("Invalid time: expected 2-digit minutes"));
    if (minute instanceof ThrownTomlPErr) return minute;
    if (hour > 23) return new ThrownTomlPErr(this.err(start, letters("Invalid time: hours must be between 00 and 23")));
    if (minute > 59) return new ThrownTomlPErr(this.err(start, letters("Invalid time: minutes must be between 00 and 59")));
    // Seconds are optional in TOML 1.1.
    if (this.peek() === ch(":")) {
      this.pos++;
      const secPos = this.pos;
      const second = this.readDigits(2, letters("Invalid time: expected 2-digit seconds"));
      if (second instanceof ThrownTomlPErr) return second;
      // 60 covers leap seconds, per RFC 3339.
      if (second > 60) return new ThrownTomlPErr(this.err(secPos, letters("Invalid time: seconds must be between 00 and 60")));
      if (this.peek() === ch(".")) {
        this.pos++;
        if (!isAsciiDigit(this.peek())) return new ThrownTomlPErr(this.err(this.pos, INVALID_TIME_EXPECTED));
        while (isAsciiDigit(this.peek())) this.pos++;
      }
    }
    return true;
  }

  /** Validates an `_` between digits (per `isDigit`) and consumes it. */
  checkUnderscore(this: Pinned<Scanner>, isDigit: (a: u8) => boolean): true | ThrownTomlPErr {
    if (!isDigit(this.peekAt(wrappingSub(this.pos, 1))) || !isDigit(this.peekAt(this.pos + 1)))
      return new ThrownTomlPErr(this.err(this.pos, UNDERSCORE_IN_NUMBER));
    this.pos++;
    return true;
  }

  /** Scans `digit (digit | _)*` with underscore placement validation. */
  scanDecimalDigits(this: Pinned<Scanner>): true | ThrownTomlPErr {
    for (;;) {
      const c = this.peek();
      if (isAsciiDigit(c)) {
        this.pos++;
      } else if (c === ch("_")) {
        const result = this.checkUnderscore(c => isAsciiDigit(c));
        if (result instanceof ThrownTomlPErr) return result;
      } else {
        return true;
      }
    }
  }

  scanNumber(this: Pinned<Scanner>): ValueData | ThrownTomlPErr {
    const start = this.pos;
    const peek = this.peek();
    let negative: boolean;
    if (peek === ch("-")) {
      this.pos++;
      negative = true;
    } else if (peek === ch("+")) {
      this.pos++;
      negative = false;
    } else {
      negative = false;
    }
    // inf / nan, optionally signed. A longer bare word that merely starts
    // with them (`infinity`, `nanoseconds`) is an unquoted string.
    if (startsWithText(cut(this.src, this.pos), "inf") && !isBareKeyChar(this.peekAt(this.pos + 3))) {
      this.pos += 3;
      const result = this.expectValueTerminator();
      if (result instanceof ThrownTomlPErr) return result;
      const value = negative ? floatOf(0xfff0000000000000n) : floatOf(0x7ff0000000000000n);
      return { kind: ValueDataKind.Number, value };
    }
    if (startsWithText(cut(this.src, this.pos), "nan") && !isBareKeyChar(this.peekAt(this.pos + 3))) {
      this.pos += 3;
      // The sign of NaN is not observable in TOML.
      const result = this.expectValueTerminator();
      if (result instanceof ThrownTomlPErr) return result;
      return { kind: ValueDataKind.Number, value: floatOf(0x7ff8000000000000n) };
    }
    // Radix-prefixed integers (unsigned only).
    if (this.peek() === ch("0")) {
      const x = this.peekAt(this.pos + 1);
      if (x === 120 || x === 111 || x === 98) {
        if (negative || this.src[start] === ch("+")) return new ThrownTomlPErr(this.err(start, A_SIGN_IS));
        const result = this.scanRadixInteger();
        if (result instanceof ThrownTomlPErr) return result;
        return result;
      }
    }
    if (!isAsciiDigit(this.peek())) {
      // An unsigned bare word (`linker = isolated`) is an unquoted
      // string; anything after a sign is a malformed number.
      if (start === this.pos && isAsciiLetter(this.peek())) return new ThrownTomlPErr(this.errUnquotedString(start));
      return new ThrownTomlPErr(this.errChar(this.pos, "Expected a number but found"));
    }
    // Integer part, accumulated as an unsigned magnitude so i64::MIN
    // (magnitude 2^63) is still distinguishable from a 64-bit overflow.
    const intStart = this.pos;
    let magnitude: u64 = 0n;
    let intOverflow: boolean = false;
    let digits: usize = 0;
    for (;;) {
      const c = this.peek();
      if (isAsciiDigit(c)) {
        digits++;
        const checkedMulU642 = checkedMulU64(magnitude, 10n);
        const v = checkedMulU642 !== null ? checkedAddU64(checkedMulU642, u64((c - ch("0")) & 255)) : null;
        if (v !== null) {
          magnitude = v;
        } else {
          intOverflow = true;
          magnitude = 0n;
        }
        this.pos++;
      } else if (c === ch("_")) {
        const result = this.checkUnderscore(c => isAsciiDigit(c));
        if (result instanceof ThrownTomlPErr) return result;
      } else {
        break;
      }
    }
    if (digits > 1 && this.src[intStart] === ch("0"))
      return new ThrownTomlPErr(this.err(intStart, letters("Leading zeros are not allowed in numbers")));
    let isFloat: boolean = false;
    // Fractional part.
    if (this.peek() === ch(".")) {
      isFloat = true;
      this.pos++;
      if (!isAsciiDigit(this.peek()))
        return new ThrownTomlPErr(this.err(this.pos, letters("A decimal point must be followed by at least one digit")));
      const result = this.scanDecimalDigits();
      if (result instanceof ThrownTomlPErr) return result;
    }
    // Exponent part.
    const peek2 = this.peek();
    if (peek2 === 101 || peek2 === 69) {
      isFloat = true;
      this.pos++;
      const peek = this.peek();
      if (peek === 43 || peek === 45) this.pos++;
      if (!isAsciiDigit(this.peek())) return new ThrownTomlPErr(this.err(this.pos, letters("An exponent must contain at least one digit")));
      const result = this.scanDecimalDigits();
      if (result instanceof ThrownTomlPErr) return result;
    }
    const result = this.expectValueTerminator();
    if (result instanceof ThrownTomlPErr) return result;
    if (isFloat) {
      // Strip underscores and parse the whole literal as f64.
      const raw = cut(this.src, start, this.pos);
      let value: number | ThrownInvalidCharacter;
      if (contains(raw, letters("_"))) {
        const cleaned = pinned(new Buf(raw.length));
        for (const c of raw) if (c !== ch("_")) cleaned.push(c);
        const result = caught(() => fmtParseDouble(cleaned.bytes()), ThrownInvalidCharacter);
        value = result;
      } else {
        const result = caught(() => fmtParseDouble(raw), ThrownInvalidCharacter);
        value = result;
      }
      if (value instanceof ThrownInvalidCharacter) return new ThrownTomlPErr(this.err(start, letters("Invalid number")));
      return { kind: ValueDataKind.Number, value };
    }
    // |i64::MIN|
    const signedLimit = negative ? 0x8000000000000000n : 0x7fffffffffffffffn;
    if (this.keepsText) return { kind: ValueDataKind.Number, value: 0 };
    if (intOverflow || magnitude > signedLimit)
      return new ThrownTomlPErr(this.err(start, letters("Integer is outside the 64-bit signed range")));
    if (magnitude > wrapU64(MAX_SAFE_INTEGER)) return new ThrownTomlPErr(this.err(start, INTEGER_CANNOT_BE));
    // magnitude <= 2^53 - 1, so the casts are exact.
    const signed = negative ? -wrapI64(magnitude) : wrapI64(magnitude);
    return { kind: ValueDataKind.Number, value: Number(signed) };
  }

  scanRadixInteger(this: Pinned<Scanner>): ValueData | ThrownTomlPErr {
    const start = this.pos;
    const radixChar = this.peekAt(this.pos + 1);
    const radix = radixChar === ch("x") ? 16n : radixChar === ch("o") ? 8n : 2n;
    this.pos += 2;
    const isDigit = (c: u8): boolean => {
      if (radix === 16n) return isAsciiHexDigit(c);
      if (radix === 8n) return c >= ch("0") && c <= ch("7");
      return c === ch("0") || c === ch("1");
    };
    if (!isDigit(this.peek())) return new ThrownTomlPErr(this.err(this.pos, letters("Expected at least one digit after the radix prefix")));
    let value: u64 = 0n;
    let overflow: boolean = false;
    for (;;) {
      const c = this.peek();
      if (isDigit(c)) {
        const digit = u64(hexDigitValueU32(c)!);
        const checkedMulU642 = checkedMulU64(value, radix);
        const v = checkedMulU642 !== null ? checkedAddU64(checkedMulU642, digit) : null;
        if (v !== null) {
          value = v;
        } else {
          overflow = true;
          value = 0n;
        }
        this.pos++;
      } else if (c === ch("_")) {
        const result = this.checkUnderscore(isDigit);
        if (result instanceof ThrownTomlPErr) return result;
      } else {
        if (isAsciiAlphanumeric(c)) return new ThrownTomlPErr(this.errChar(this.pos, "Invalid digit in number:"));
        break;
      }
    }
    const result = this.expectValueTerminator();
    if (result instanceof ThrownTomlPErr) return result;
    if (this.keepsText) return { kind: ValueDataKind.Number, value: 0 };
    if (overflow || value > 0x7fffffffffffffffn)
      return new ThrownTomlPErr(this.err(start, letters("Integer is outside the 64-bit signed range")));
    if (wrapI64(value) > MAX_SAFE_INTEGER) return new ThrownTomlPErr(this.err(start, INTEGER_CANNOT_BE));
    return { kind: ValueDataKind.Number, value: Number(value) };
  }

  /**
   * A number or keyword value must be followed by something that can
   * legitimately come after a value.
   */
  expectValueTerminator(this: Pinned<Scanner>): true | ThrownTomlPErr {
    switch (this.peek()) {
      case 0:
        if (this.atEof()) return true;
        break;
      case ch(" "):
      case 9:
      case 10:
      case 13:
      case ch(","):
      case ch("]"):
      case ch("}"):
      case ch("#"):
        return true;
    }
    return new ThrownTomlPErr(this.errChar(this.pos, "Unexpected character after a value:"));
  }

  /**
   * Counts the quote run at the cursor. Runs of 3-5 close a multi-line
   * string (the final 3 are the delimiter, up to 2 belong to the content);
   * longer runs are an error.
   */
  quoteRunClose(this: Pinned<Scanner>, quote: u8): [usize, boolean] | ThrownTomlPErr {
    let run: usize = 0;
    while (this.peekAt(this.pos + run) === quote) run++;
    if (run > 5) return new ThrownTomlPErr(this.err(this.pos, letters("Too many quotes at the end of a multi-line string")));
    return [run, run >= 3];
  }

  /**
   * Copies the borrowed prefix `src[start..end]` into a buffer the first
   * time decoding has to diverge from the source bytes.
   */
  static materialize(src: Bytes, start: usize, end: usize, buf: Ref<Pinned<Buf> | null>): Pinned<Buf> {
    "use inline";
    if (buf.value === null) {
      const b = pinned(new Buf(end - start + 16));
      b.add(cut(src, start, end));
      buf.value = b;
    }
    return buf.value;
  }

  /**
   * Returns (decoded bytes, is_ascii). The content borrows the source
   * until an escape, CRLF normalization, or quote-run handling forces a
   * copy — most strings have neither.
   */
  scanBasicString(this: Pinned<Scanner>, multiline: boolean): [Bytes, boolean] | ThrownTomlPErr {
    const openPos = this.pos;
    this.pos += multiline ? 3 : 1;
    if (multiline) {
      // A newline immediately after the opening delimiter is trimmed.
      const peek = this.peek();
      if (peek === 10) this.pos++;
      else if (peek === 13 && this.peekAt(this.pos + 1) === 10) this.pos += 2;
    }
    const start = this.pos;
    let buf: Pinned<Buf> | null = null as Pinned<Buf> | null;
    let isAscii2: boolean = true as boolean;
    for (;;) {
      if (this.atEof()) return new ThrownTomlPErr(this.err(openPos, letters("Unterminated string")));
      const c = this.peek();
      switch (c) {
        case ch('"'): {
          if (!multiline) {
            const text = buf !== null ? babyVecIntoBumpSlice_U8(buf) : cut(this.src, start, this.pos);
            this.pos++;
            return [text, isAscii2];
          }
          const result = this.quoteRunClose(ch('"'));
          if (result instanceof ThrownTomlPErr) return result;
          const [run, closes] = result;
          if (closes) {
            const extra = run - 3;
            const b = buf;
            buf = null;
            let text: Bytes;
            if (b !== null) {
              for (let i = 0; i < extra; i++) b.push(ch('"'));
              text = babyVecIntoBumpSlice_U8(b);
            } else {
              text = cut(this.src, start, this.pos + extra);
            }
            this.pos += run;
            return [text, isAscii2];
          }
          if (buf !== null) {
            for (let i = 0; i < run; i++) buf.push(ch('"'));
          }
          this.pos += run;
          continue;
        }
        case ch("\\"): {
          // Line-ending backslash (multi-line only): trim all
          // whitespace up to the next non-whitespace character.
          if (multiline) {
            let i: usize = this.pos + 1;
            for (;;) {
              const peekAt = this.peekAt(i);
              if (!(peekAt === 32 || peekAt === 9)) break;
              i++;
            }
            const peekAt = this.peekAt(i);
            const atLineEnd = peekAt === 10 || (peekAt === 13 && this.peekAt(i + 1) === 10);
            if (atLineEnd) {
              const ref = new Ref<Pinned<Buf> | null>(buf);
              Scanner.materialize(this.src, start, this.pos, ref);
              buf = ref.value;
              this.pos = i;
              for (;;) {
                const peek = this.peek();
                if (peek === ch(" ") || peek === 9 || peek === 10) this.pos++;
                else if (peek === 13 && this.peekAt(this.pos + 1) === 10) this.pos += 2;
                else break;
              }
              continue;
            }
          }
          const ref = new Ref<Pinned<Buf> | null>(buf);
          const b = Scanner.materialize(this.src, start, this.pos, ref);
          buf = ref.value;
          const ref2 = new Ref<boolean>(isAscii2);
          const scanEscape = this.scanEscape(b, ref2);
          isAscii2 = ref2.value;
          if (scanEscape instanceof ThrownTomlPErr) return scanEscape;
          continue;
        }
        case 10:
          if (!multiline) return new ThrownTomlPErr(this.err(openPos, UNTERMINATED_STRING_NEWLINES));
          if (buf !== null) buf.push(10);
          this.pos++;
          continue;
        case 13: {
          if (this.peekAt(this.pos + 1) !== 10) return new ThrownTomlPErr(this.err(this.pos, BARE_CR));
          // A CRLF in a single-line string is the same mistake
          // as a bare LF, so it gets the same diagnostic.
          if (!multiline) return new ThrownTomlPErr(this.err(openPos, UNTERMINATED_STRING_NEWLINES));
          // CRLF normalizes to LF in multi-line strings.
          const ref = new Ref<Pinned<Buf> | null>(buf);
          const b = Scanner.materialize(this.src, start, this.pos, ref);
          buf = ref.value;
          b.push(10);
          this.pos += 2;
          continue;
        }
        case 9:
          if (buf !== null) buf.push(9);
          this.pos++;
          continue;
      }
      if (c < 32 || c === 127) return new ThrownTomlPErr(this.errChar(this.pos, "Control character must be escaped in a string:"));
      if (c >= 128) isAscii2 = false;
      if (buf !== null) buf.push(c);
      this.pos++;
    }
  }

  scanEscape(this: Pinned<Scanner>, buf: Pinned<Buf>, isAscii2: Ref<boolean>): true | ThrownTomlPErr {
    const escapePos = this.pos;
    this.pos++;
    const c = this.peek();
    this.pos++;
    switch (c) {
      case ch("b"):
        buf.push(8);
        return true;
      case ch("t"):
        buf.push(9);
        return true;
      case ch("n"):
        buf.push(10);
        return true;
      case ch("f"):
        buf.push(12);
        return true;
      case ch("r"):
        buf.push(13);
        return true;
      case ch('"'):
        buf.push(ch('"'));
        return true;
      case ch("\\"):
        buf.push(ch("\\"));
        return true;
      case ch("e"):
        // TOML 1.1
        buf.push(27);
        return true;
      case ch("x"): {
        const cp = this.readHexCodepoint("hex escape", 2, escapePos);
        if (cp instanceof ThrownTomlPErr) return cp;
        return this.appendScalar(buf, cp, escapePos, isAscii2);
      }
      case ch("u"): {
        const cp = this.readHexCodepoint("Unicode escape", 4, escapePos);
        if (cp instanceof ThrownTomlPErr) return cp;
        return this.appendScalar(buf, cp, escapePos, isAscii2);
      }
      case ch("U"): {
        const cp = this.readHexCodepoint("Unicode escape", 8, escapePos);
        if (cp instanceof ThrownTomlPErr) return cp;
        return this.appendScalar(buf, cp, escapePos, isAscii2);
      }
      case 0:
        if (this.atEof()) return new ThrownTomlPErr(this.err(escapePos, letters("Unterminated escape sequence")));
        break;
    }
    this.pos--;
    return new ThrownTomlPErr(this.errChar(this.pos, "Invalid escape sequence:"));
    return true;
  }

  readHexCodepoint(this: Pinned<Scanner>, what: string, digits: usize, escapePos: usize): u32 | ThrownTomlPErr {
    let value: u32 = 0;
    for (let i = 0; i < digits; i++) {
      const d = hexDigitValueU32(this.peek());
      if (d === null) {
        return new ThrownTomlPErr(this.errFmt(escapePos, `A ${what} must be followed by exactly ${digits} hex digits`));
      }
      value = ((Math.imul(value, 16) >>> 0) + d) >>> 0;
      this.pos++;
    }
    return value;
  }

  appendScalar(this: Pinned<Scanner>, buf: Pinned<Buf>, cp: u32, escapePos: usize, isAscii2: Ref<boolean>): true | ThrownTomlPErr {
    const ch_ = fromU32(cp);
    if (ch_ === null) return new ThrownTomlPErr(this.err(escapePos, letters("Escaped code point must be a Unicode scalar value")));
    if (cp >= 128) isAscii2.value = false;
    const utf82 = zeros(4);
    const length = storeWtf8(utf82, ch_);
    const all = latin1(utf82.subarray(0, length));
    for (let i = 0; i < all.length; i++) {
      const b = all.charCodeAt(i);
      buf.push(b);
    }
    return true;
  }

  /**
   * Returns (decoded bytes, is_ascii). Literal strings have no escapes, so
   * the content borrows the source unless CRLF normalization forces a copy.
   */
  scanLiteralString(this: Pinned<Scanner>, multiline: boolean): [Bytes, boolean] | ThrownTomlPErr {
    const openPos = this.pos;
    this.pos += multiline ? 3 : 1;
    if (multiline) {
      // A newline immediately after the opening delimiter is trimmed.
      const peek = this.peek();
      if (peek === 10) this.pos++;
      else if (peek === 13 && this.peekAt(this.pos + 1) === 10) this.pos += 2;
    }
    const start = this.pos;
    let buf: Pinned<Buf> | null = null as Pinned<Buf> | null;
    let isAscii2: boolean = true;
    for (;;) {
      if (this.atEof()) return new ThrownTomlPErr(this.err(openPos, letters("Unterminated string")));
      const c = this.peek();
      switch (c) {
        case ch("'"): {
          if (!multiline) {
            const text = buf !== null ? babyVecIntoBumpSlice_U8(buf) : cut(this.src, start, this.pos);
            this.pos++;
            return [text, isAscii2];
          }
          const result = this.quoteRunClose(ch("'"));
          if (result instanceof ThrownTomlPErr) return result;
          const [run, closes] = result;
          if (closes) {
            const extra = run - 3;
            const b = buf;
            buf = null;
            let text: Bytes;
            if (b !== null) {
              for (let i = 0; i < extra; i++) b.push(ch("'"));
              text = babyVecIntoBumpSlice_U8(b);
            } else {
              text = cut(this.src, start, this.pos + extra);
            }
            this.pos += run;
            return [text, isAscii2];
          }
          if (buf !== null) {
            for (let i = 0; i < run; i++) buf.push(ch("'"));
          }
          this.pos += run;
          continue;
        }
        case 10:
          if (!multiline)
            return new ThrownTomlPErr(this.err(openPos, letters("Unterminated string; literal strings cannot contain newlines")));
          if (buf !== null) buf.push(10);
          this.pos++;
          continue;
        case 13: {
          if (this.peekAt(this.pos + 1) !== 10) return new ThrownTomlPErr(this.err(this.pos, BARE_CR));
          // A CRLF in a single-line string is the same mistake
          // as a bare LF, so it gets the same diagnostic.
          if (!multiline)
            return new ThrownTomlPErr(this.err(openPos, letters("Unterminated string; literal strings cannot contain newlines")));
          // CRLF normalizes to LF: switch to a copy if borrowing.
          const ref = new Ref<Pinned<Buf> | null>(buf);
          const result = Scanner.materialize(this.src, start, this.pos, ref);
          buf = ref.value;
          result.push(10);
          this.pos += 2;
          continue;
        }
        case 9:
          if (buf !== null) buf.push(9);
          this.pos++;
          continue;
      }
      if (c < 32 || c === 127) return new ThrownTomlPErr(this.errChar(this.pos, "Control character is not allowed in a literal string:"));
      if (c >= 128) isAscii2 = false;
      if (buf !== null) buf.push(c);
      this.pos++;
    }
  }
}

/**
 * Consumes tokens from the scanner and lists their ranges: `TOML.tokens`. The grammar is that
 * of `Parser`. There is no recursion.
 */
class Tokenizer implements Value {
  constructor(
    readonly scanner: Inline<Pinned<Scanner>>,
    readonly tokens: Inline<Pinned<Vec<Token>>>,
  ) {}

  /** A token from `start` to the cursor. */
  push(this: Pinned<Tokenizer>, kind: TokenKind, start: usize): void {
    "use inline";
    this.tokens.push(new Token(kind, start >>> 0, this.scanner.pos >>> 0));
  }

  /** A token of `len` bytes that ends at the cursor. */
  pushLast(this: Pinned<Tokenizer>, kind: TokenKind, len: usize): void {
    this.push(kind, this.scanner.pos - len);
  }

  document(this: Pinned<Tokenizer>): true | ThrownTomlPErr {
    const result = this.scanner.initDocument();
    if (result instanceof ThrownTomlPErr) return result;
    for (;;) {
      const scanLineStart = this.scanner.scanLineStart();
      if (scanLineStart instanceof ThrownTomlPErr) return scanLineStart;
      switch (scanLineStart.kind) {
        case LineStartKind.Eof:
          return true;
        case LineStartKind.TableOpen: {
          const { aot, pos } = scanLineStart;
          let open: TokenKind;
          let close: TokenKind;
          if (aot) {
            open = TokenKind.ArrayTableOpen;
            close = TokenKind.ArrayTableClose;
          } else {
            open = TokenKind.TableOpen;
            close = TokenKind.TableClose;
          }
          this.push(open, pos);
          for (;;) {
            const key = this.scanner.scanKeyAfterSep();
            if (key instanceof ThrownTomlPErr) return key;
            this.push(TokenKind.Key, key.pos);
            const scanHeaderSep = this.scanner.scanHeaderSep(aot);
            if (scanHeaderSep instanceof ThrownTomlPErr) return scanHeaderSep;
            if (scanHeaderSep === HeaderSep.Dot) this.pushLast(TokenKind.Dot, 1);
            else break;
          }
          this.pushLast(close, 1 + bitOf(aot));
          const scanLineEnd = this.scanner.scanLineEnd(letters("a table header"));
          if (scanLineEnd instanceof ThrownTomlPErr) return scanLineEnd;
          break;
        }
        case LineStartKind.Key: {
          const first = scanLineStart.value;
          const keyval = this.keyval(first);
          if (keyval instanceof ThrownTomlPErr) return keyval;
          const scanLineEnd = this.scanner.scanLineEnd(letters("a key/value pair"));
          if (scanLineEnd instanceof ThrownTomlPErr) return scanLineEnd;
          break;
        }
      }
    }
  }

  /** `first` has been scanned: the rest of its key, `=` and the value with all that is in it. */
  keyval(this: Pinned<Tokenizer>, first: KeySeg): true | ThrownTomlPErr {
    // What closes the arrays and inline tables that are open.
    const open = pinned(new Vec<TokenKind>());
    let key = first;
    outer: for (;;) {
      this.push(TokenKind.Key, key.pos);
      for (;;) {
        const result = this.scanner.scanKeyvalSep();
        if (result instanceof ThrownTomlPErr) return result;
        if (result !== KeyvalSep.Dot) break;
        this.pushLast(TokenKind.Dot, 1);
        const next = this.scanner.scanKeyAfterSep();
        if (next instanceof ThrownTomlPErr) return next;
        this.push(TokenKind.Key, next.pos);
      }
      this.pushLast(TokenKind.Equals, 1);
      const scanValueRequired = this.scanner.scanValueRequired();
      if (scanValueRequired instanceof ThrownTomlPErr) return scanValueRequired;
      let value = scanValueRequired;
      outer2: for (;;) {
        // Whether a value is complete. Otherwise an array or an inline table has been opened.
        let isAfterValue: boolean = false;
        const data = value.data;
        if (data.kind === ValueDataKind.ArrayOpen) {
          this.push(TokenKind.ArrayOpen, value.pos);
          open.push(TokenKind.ArrayClose);
        } else if (data.kind === ValueDataKind.InlineOpen) {
          this.push(TokenKind.InlineOpen, value.pos);
          open.push(TokenKind.InlineClose);
        } else {
          this.push(TokenKind.Scalar, value.pos);
          isAfterValue = true;
        }
        for (;;) {
          if (open.length === 0) return true;
          const close = open.room[open.length - 1];
          const isInline = close === TokenKind.InlineClose;
          if (isAfterValue) {
            let separator: ListSep;
            if (isInline) {
              const what = "Expected ',' or '}' in an inline table but found";
              const scanListSep = this.scanner.scanListSep(ch("}"), what);
              if (scanListSep instanceof ThrownTomlPErr) return scanListSep;
              separator = scanListSep;
            } else {
              const what = "Expected ',' or ']' in an array but found";
              const scanListSep = this.scanner.scanListSep(ch("]"), what);
              if (scanListSep instanceof ThrownTomlPErr) return scanListSep;
              separator = scanListSep;
            }
            if (separator === ListSep.Comma) {
              this.pushLast(TokenKind.Comma, 1);
            } else {
              this.pushLast(close, 1);
              if (open.length > 0) open.pop();
              continue;
            }
          }
          if (isInline) {
            const scanInlineKey = this.scanner.scanInlineKey();
            if (scanInlineKey instanceof ThrownTomlPErr) return scanInlineKey;
            switch (scanInlineKey.kind) {
              case InlineKeyKind.Close:
                break;
              case InlineKeyKind.Eof: {
                const pos = scanInlineKey.pos;
                return new ThrownTomlPErr(this.scanner.err(pos, letters("Unterminated inline table; expected '}'")));
              }
              case InlineKeyKind.Key:
                key = scanInlineKey.value;
                continue outer;
            }
          } else {
            const scanArrayItem = this.scanner.scanArrayItem();
            if (scanArrayItem instanceof ThrownTomlPErr) return scanArrayItem;
            switch (scanArrayItem.kind) {
              case ArrayItemKind.Close:
                break;
              case ArrayItemKind.Eof: {
                const pos = scanArrayItem.pos;
                return new ThrownTomlPErr(this.scanner.err(pos, letters("Unterminated array; expected ']'")));
              }
              case ArrayItemKind.Value:
                value = scanArrayItem.value;
                continue outer2;
            }
          }
          this.pushLast(close, 1);
          if (open.length > 0) open.pop();
          isAfterValue = true;
        }
      }
    }
  }
}

/**
 * Consumes tokens from the scanner and builds the `Expr` tree. Has no
 * access to source bytes; every decision is made on a typed token.
 */
class Parser implements Value {
  constructor(
    readonly scanner: Inline<Pinned<Scanner>>,
    readonly stackCheck: StackCheck,
    /** Keyed by `E.Object.asPtr()` / `E.Array.asPtr()` addresses. */
    readonly meta: Inline<Pinned<HashMap<usize, Meta, AutoHashContext, typeof OfAutoHashContext26>>>,
    /** Current definition block: bumped per table header and per inline table. */
    public block: u32,
  ) {}

  /**
   * Every table/array reachable during parsing was created by this parser
   * and registered in `meta` at construction.
   */
  metaOf(this: Pinned<Parser>, ptr: usize): Meta {
    return this.meta.get_2(ptr)!;
  }

  parseRoot(this: Pinned<Parser>): Expr | ThrownTomlPErr {
    const start = this.scanner.initDocument();
    if (start instanceof ThrownTomlPErr) return start;
    const root = Expr.init(EObject.default2(), locOf(start), ownIntoDataStore);
    const rootPtr = dataEObject(root.data)!;
    let current = rootPtr;
    for (;;) {
      const scanLineStart = this.scanner.scanLineStart();
      if (scanLineStart instanceof ThrownTomlPErr) return scanLineStart;
      switch (scanLineStart.kind) {
        case LineStartKind.Eof:
          return root;
        case LineStartKind.TableOpen: {
          const tableHeader = this.parseTableHeader(rootPtr, scanLineStart.aot, scanLineStart.pos);
          if (tableHeader instanceof ThrownTomlPErr) return tableHeader;
          current = tableHeader;
          const scanLineEnd = this.scanner.scanLineEnd(letters("a table header"));
          if (scanLineEnd instanceof ThrownTomlPErr) return scanLineEnd;
          break;
        }
        case LineStartKind.Key: {
          const first = scanLineStart.value;
          const keyval = this.parseKeyval(current, first);
          if (keyval instanceof ThrownTomlPErr) return keyval;
          const scanLineEnd = this.scanner.scanLineEnd(letters("a key/value pair"));
          if (scanLineEnd instanceof ThrownTomlPErr) return scanLineEnd;
          break;
        }
      }
    }
  }

  /**
   * The rest of `[a.b]` / `[[a.b]]` after the opening bracket(s).
   * Returns the table that becomes current.
   */
  parseTableHeader(this: Pinned<Parser>, root: EObject, aot: boolean, headerPos: usize): EObject | ThrownTomlPErr {
    const path = pinned(roomy<KeySeg>(0));
    const result = this.scanner.scanKeyAfterSep();
    if (result instanceof ThrownTomlPErr) return result;
    path.push(result);
    for (;;) {
      const scanHeaderSep = this.scanner.scanHeaderSep(aot);
      if (scanHeaderSep instanceof ThrownTomlPErr) return scanHeaderSep;
      if (scanHeaderSep === HeaderSep.Dot) {
        const scanKeyAfterSep = this.scanner.scanKeyAfterSep();
        if (scanKeyAfterSep instanceof ThrownTomlPErr) return scanKeyAfterSep;
        path.push(scanKeyAfterSep);
      } else {
        break;
      }
    }
    this.block = (this.block + 1) >>> 0;
    const navigateHeader = this.navigateHeader(root, path.all(), aot, headerPos);
    if (navigateHeader instanceof ThrownTomlPErr) return navigateHeader;
    return navigateHeader;
  }

  navigateHeader(this: Pinned<Parser>, root: EObject, path: Lasting<KeySeg[]>, isAot: boolean, headerPos: usize): EObject | ThrownTomlPErr {
    let cur = root;
    for (let i = 0; i < path.length; i++) {
      const seg = path[i];
      const last = i + 1 === path.length;
      const property = storeRefAsPtr<EObject>(cur)!.asProperty(seg.text);
      const existing = property !== null ? property.expr : null;
      if (existing === null) {
        if (last && isAot) {
          const array = this.newArray(seg.pos, Kind.AotArray);
          const elem = this.appendAotElem(array[1], seg.pos);
          if (elem instanceof ThrownTomlPErr) return elem;
          const insertKey = this.insertKey(cur, seg, array[0]);
          if (insertKey instanceof ThrownTomlPErr) return insertKey;
          cur = elem;
        } else {
          const kind = last ? Kind.Header : Kind.HeaderImplicit;
          const [expr, ptr]: [Expr, EObject] = this.newTable(seg.pos, kind);
          const result = this.insertKey(cur, seg, expr);
          if (result instanceof ThrownTomlPErr) return result;
          cur = ptr;
        }
      } else {
        const obj = dataEObject(existing.data);
        if (obj !== null) {
          const meta = this.metaOf(serialIn(storeRefAsPtr<EObject>(obj)!.serial));
          if (last) {
            if (isAot)
              return new ThrownTomlPErr(this.scanner.errKeyed(headerPos, "Cannot redefine table", seg.text, " as an array of tables"));
            const kind = meta.kind;
            if (kind === Kind.HeaderImplicit) {
              const ptr = storeRefAsPtr<EObject>(obj)!;
              this.meta.insert_4(serialIn(ptr.serial), new Meta(Kind.Header, this.block));
              cur = obj;
            } else {
              if (kind === Kind.Inline)
                return new ThrownTomlPErr(this.scanner.errKeyed(headerPos, "Cannot redefine inline table", seg.text, ""));
              return new ThrownTomlPErr(this.scanner.errKeyed(headerPos, "Cannot redefine table", seg.text, ""));
            }
          } else {
            if (meta.kind === Kind.Inline)
              return new ThrownTomlPErr(this.scanner.errKeyed(headerPos, "Cannot extend inline table", seg.text, ""));
            cur = obj;
          }
        } else {
          const arr = dataEArray(existing.data);
          if (arr !== null) {
            const meta = this.metaOf(serialIn(storeRefAsPtr<EArray>(arr)!.serial));
            if (meta.kind !== Kind.AotArray)
              return new ThrownTomlPErr(this.scanner.errKeyed(headerPos, "Cannot extend array", seg.text, ""));
            if (last) {
              if (!isAot)
                return new ThrownTomlPErr(this.scanner.errKeyed(headerPos, "Cannot redefine array of tables", seg.text, " as a table"));
              const result = this.appendAotElem(arr, seg.pos);
              if (result instanceof ThrownTomlPErr) return result;
              cur = result;
            } else {
              // Descend into the most recent element.
              const items = storeRefAsPtr<EArray>(arr)!.items.all();
              if (items.length === 0) unreachable();
              const lastElem = items[items.length - 1];
              cur = dataEObject(lastElem.data)!;
            }
          } else {
            return new ThrownTomlPErr(
              this.scanner.errKeyed(headerPos, "Cannot redefine key", seg.text, last && isAot ? " as an array of tables" : " as a table"),
            );
          }
        }
      }
    }
    return cur;
  }

  /**
   * The rest of `key = value` (including dotted keys) after the first key
   * segment, inserted into `table`.
   */
  parseKeyval(this: Pinned<Parser>, table: EObject, first: KeySeg): true | ThrownTomlPErr {
    const path = pinned(roomy<KeySeg>(0));
    path.push(first);
    for (;;) {
      const result = this.scanner.scanKeyvalSep();
      if (result instanceof ThrownTomlPErr) return result;
      if (result === KeyvalSep.Dot) {
        const scanKeyAfterSep = this.scanner.scanKeyAfterSep();
        if (scanKeyAfterSep instanceof ThrownTomlPErr) return scanKeyAfterSep;
        path.push(scanKeyAfterSep);
      } else {
        break;
      }
    }
    const token = this.scanner.scanValueRequired();
    if (token instanceof ThrownTomlPErr) return token;
    const value = this.parseValue(token);
    if (value instanceof ThrownTomlPErr) return value;
    return this.assignPath(table, path.all(), value);
  }

  /**
   * Walks the dotted path from `table`, creating dotted tables as needed,
   * and inserts `value` at the final segment.
   */
  assignPath(this: Pinned<Parser>, table: EObject, path: Lasting<KeySeg[]>, value: Expr): true | ThrownTomlPErr {
    let cur = table;
    const to = path.length - 1;
    for (let i = 0; i < to; i++) {
      const seg = path[i];
      const property = storeRefAsPtr<EObject>(cur)!.asProperty(seg.text);
      if (property === null) {
        const [expr, ptr]: [Expr, EObject] = this.newTable(seg.pos, Kind.Dotted);
        const result = this.insertKey(cur, seg, expr);
        if (result instanceof ThrownTomlPErr) return result;
        cur = ptr;
      } else {
        const obj = dataEObject(property.expr.data);
        if (obj === null) return new ThrownTomlPErr(this.scanner.errKeyed(seg.pos, "Cannot redefine key", seg.text, ""));
        const meta = this.metaOf(serialIn(storeRefAsPtr<EObject>(obj)!.serial));
        const extendable = meta.kind === Kind.Dotted && meta.block === this.block;
        if (!extendable) return new ThrownTomlPErr(this.scanner.errKeyed(seg.pos, "Cannot extend table", seg.text, " with a dotted key"));
        cur = obj;
      }
    }
    const last = path[path.length - 1];
    return this.insertKey(cur, last, value);
  }

  parseValue(this: Pinned<Parser>, token: ValueToken): Expr | ThrownTomlPErr {
    if (!isSafeToRecurse(this.stackCheck)) return new ThrownTomlPErr(PErr.StackOverflow);
    const loc = locOf(token.pos);
    const data = token.data;
    switch (data.kind) {
      case ValueDataKind.String:
        return this.stringExpr(data.text, data.isAscii, loc);
      case ValueDataKind.Number:
        return Expr.init<ENumber>(newNumber(data.value), loc, numberIntoDataStore);
      case ValueDataKind.DateTime: {
        const { text, what: kind } = data;
        const text2 = truncateFractionalSeconds(text);
        return Expr.init(pinned(EString.initTomlDatetime(text2, kind)), loc, ownIntoDataStore);
      }
      case ValueDataKind.Boolean:
        return Expr.init<boolean>(data.value, loc, booleanIntoDataStore);
      case ValueDataKind.ArrayOpen: {
        const result = this.parseArray(token.pos);
        if (result instanceof ThrownTomlPErr) return result;
        return result;
      }
      case ValueDataKind.InlineOpen: {
        const result = this.parseInlineTable(token.pos);
        if (result instanceof ThrownTomlPErr) return result;
        return result;
      }
    }
  }

  stringExpr(this: Pinned<Parser>, text: Bytes, isAscii2: boolean, loc: Loc): Expr {
    "use inline";
    if (isAscii2) return Expr.init(pinned(EString.init(text)), loc, ownIntoDataStore);
    return Expr.init(pinned(EString.initReEncodeUtf8(text)), loc, ownIntoDataStore);
  }

  /** The rest of `[ ... ]` after the opening bracket. */
  parseArray(this: Pinned<Parser>, pos: usize): Expr | ThrownTomlPErr {
    const [array, ptr] = this.newArray(pos, Kind.StaticArray);
    for (;;) {
      const result = this.scanner.scanArrayItem();
      if (result instanceof ThrownTomlPErr) return result;
      switch (result.kind) {
        case ArrayItemKind.Close:
          return array;
        case ArrayItemKind.Eof: {
          const pos = result.pos;
          return new ThrownTomlPErr(this.scanner.err(pos, letters("Unterminated array; expected ']'")));
        }
        case ArrayItemKind.Value: {
          const token = result.value;
          const value = this.parseValue(token);
          if (value instanceof ThrownTomlPErr) return value;
          storeRefAsPtr<EArray>(ptr)!.push(value);
          break;
        }
      }
      const scanListSep = this.scanner.scanListSep(ch("]"), "Expected ',' or ']' in an array but found");
      if (scanListSep instanceof ThrownTomlPErr) return scanListSep;
      if (scanListSep !== ListSep.Comma) return array;
    }
  }

  /** The rest of `{ ... }` after the opening brace. */
  parseInlineTable(this: Pinned<Parser>, pos: usize): Expr | ThrownTomlPErr {
    // An inline table is its own definition block so dotted keys inside it
    // cannot extend outer tables and vice versa.
    const outerBlock = this.block;
    this.block = (this.block + 1) >>> 0;
    const [table, ptr]: [Expr, EObject] = this.newTable(pos, Kind.Dotted);
    outer: for (;;) {
      const result = this.scanner.scanInlineKey();
      if (result instanceof ThrownTomlPErr) return result;
      switch (result.kind) {
        case InlineKeyKind.Close:
          break outer;
        case InlineKeyKind.Eof: {
          const pos = result.pos;
          return new ThrownTomlPErr(this.scanner.err(pos, letters("Unterminated inline table; expected '}'")));
        }
        case InlineKeyKind.Key: {
          const first = result.value;
          const keyval = this.parseKeyval(ptr, first);
          if (keyval instanceof ThrownTomlPErr) return keyval;
          // A trailing comma before '}' is allowed; a second comma
          // is not, which `scanInlineKey` will reject.
          break;
        }
      }
      const scanListSep = this.scanner.scanListSep(ch("}"), "Expected ',' or '}' in an inline table but found");
      if (scanListSep instanceof ThrownTomlPErr) return scanListSep;
      if (scanListSep !== ListSep.Comma) break;
    }
    // Inline tables are closed: nothing may extend them later.
    const ptr2 = storeRefAsPtr<EObject>(ptr)!;
    this.meta.insert_4(serialIn(ptr2.serial), new Meta(Kind.Inline, this.block));
    this.block = outerBlock;
    return table;
  }

  newTable(this: Pinned<Parser>, pos: usize, kind: Kind): [Expr, EObject] {
    const expr = Expr.init(EObject.default2(), locOf(pos), ownIntoDataStore);
    const ptr = dataEObject(expr.data)!;
    const ptr2 = storeRefAsPtr<EObject>(ptr)!;
    this.meta.insert_4(serialIn(ptr2.serial), new Meta(kind, this.block));
    return [expr, ptr];
  }

  newArray(this: Pinned<Parser>, pos: usize, kind: Kind): [Expr, EArray] {
    const expr = Expr.init(EArray.default(), locOf(pos), ownIntoDataStore);
    const ptr = dataEArray(expr.data)!;
    const ptr2 = storeRefAsPtr<EArray>(ptr)!;
    this.meta.insert_4(serialIn(ptr2.serial), new Meta(kind, this.block));
    return [expr, ptr];
  }

  appendAotElem(this: Pinned<Parser>, array: EArray, pos: usize): EObject | ThrownTomlPErr {
    "use inline";
    const [elem, ptr]: [Expr, EObject] = this.newTable(pos, Kind.ArrayElem);
    storeRefAsPtr<EArray>(array)!.push(elem);
    return ptr;
  }

  insertKey(this: Pinned<Parser>, obj: EObject, seg: KeySeg, value: Expr): true | ThrownTomlPErr {
    // The duplicate check must use the UTF-8 key bytes: `asProperty`
    // compares correctly against both 8-bit and UTF-16 stored keys.
    if (storeRefAsPtr<EObject>(obj)!.asProperty(seg.text) !== null)
      return new ThrownTomlPErr(this.scanner.errKeyed(seg.pos, "Cannot redefine key", seg.text, ""));
    const keyLoc = locOf(seg.pos);
    const keyExpr = isAscii(seg.text)
      ? Expr.init(pinned(EString.init(seg.text)), keyLoc, ownIntoDataStore)
      : Expr.init(pinned(EString.initReEncodeUtf8(seg.text)), keyLoc, ownIntoDataStore);
    storeRefAsPtr<EObject>(obj)!.appendProperty(keyExpr, value);
    return true;
  }
}

class ThrownTomlPErr implements Value {
  constructor(readonly error: PErr) {}
}
