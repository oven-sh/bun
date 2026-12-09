"use on demand";
import {
  Buf,
  bytesOf64,
  charIn,
  containsNewlineOrNonAsciiOrQuote,
  fourBytes,
  listed,
  oneByte,
  orderOfBytes,
  trimAsciiStart,
  twoBytes,
  utf8Of,
  zeros,
} from "../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesOf,
  isAsciiBlank,
  isAsciiDigit,
  isAsciiHexDigit,
  isSame,
  isText,
  kept,
  startsWith,
  startsWithText,
} from "../../rust/bytes.ts";
import { Ref, holdsFor, orNull, orderOf, unreachable } from "../../rust/core.ts";
import {
  Formatter,
  displayed,
  formatted,
  isAsciiCode,
  numberAbs,
  numberIsFinite,
  numberIsSignNegative,
  numberPowf,
  numberPowi,
  numberRound,
  shownFloat64,
} from "../../rust/formatting.ts";
import { asUtf8, storeNumber, storeText } from "../../rust/highway.ts";
import { saturatingAddU32, saturatingMulU64, toDigit, unsignedAbsI64, usizeOf } from "../../rust/integers.ts";
import { either } from "../../rust/lists.ts";
import { type Aim, ToRef, aim, aimed } from "../../rust/pointers.ts";
import { lenUtf8Char } from "../../rust/rare.ts";
import { Pulled, Vec, pinned, sortPart } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import { bitOf, ch, clz64, floatOf, i64, int, latin1, letters, load64, rawEquals, storeLatin1, subarray, u64, wrapU64 } from "dough";
import {
  Cursor as ImmutableCursor,
  Destination,
  Encoding,
  FormatterAsWrite_2,
  NewCodePointIterator,
  boxedZeroed,
  contains,
  containsChar,
  copyLatin1IntoUtf8,
  copyUtf16IntoUtf8,
  argumentsIntoPrettyBufPrettyFmtInput,
  enableColorFor,
  eqlAnyCaseInsensitiveAscii,
  eqlCaseInsensitiveAsciiCheckLength,
  findAuthorityUserinfo,
  findUrlUserinfo,
  firstNonAsciiUsize,
  indexOf,
  indexOfAny,
  indexOfCharUsize,
  indexOfNeedsEscapeForJavaScriptString,
  isAllAscii,
  isIdentifierContinue as string_IsIdentifierContinue,
  isIdentifierStart as string_IsIdentifierStart,
  isUuid,
  nextUrlUserinfo,
  pretty,
  printTo,
  startsWithNpmSecret,
  startsWithSecret,
  startsWithUuid,
  strUtf8,
  trimJsWhitespace,
  writePreQuotedString as string_WritePreQuotedString,
} from "../ahead.ts";
import { loaderVARIANTS } from "../ast/loader.ts";
import { SliceCursor, SliceCursorAsWrite_2, bufPrint, fmtCount, trimRight } from "../bun-alloc/index.ts";
import { ErrorTag, ThrownErrorError } from "./error.ts";
import {
  NS_PER_DAY,
  NS_PER_HOUR,
  NS_PER_MIN,
  NS_PER_MS,
  NS_PER_S,
  NS_PER_US,
  NS_PER_WEEK,
  standardEncode,
  zStrNulTerminate,
} from "./util.ts";
import { ANSI_RESET } from "../bun-output-tags/index.ts";
import { u8TryFromTryFrom, u8TryFromWide } from "../common/answers.ts";
import { ownFmt } from "../common/traits.ts";
import type { ResolutionFormatterU64 } from "../install/resolution.ts";
import { Display, WTF__parseDouble, Write, parseWithSign as coreFmtParseWithSign } from "../model/core/fmt.ts";
import { Cursor as CursorCursor } from "../model/core/io/cursor.ts";
import { type Utf8Chunk, Utf8Chunks } from "../model/core/str/lossy.ts";
import { LocalKey } from "../model/std/thread/local.ts";
import type { TarballNameFormatter } from "../runtime/cli/pack-command.ts";
import type { SemverStringFormatter } from "../semver/index.ts";

const ABCDEFGHJKMNPQRSTVWXYZ_TEXT: Bytes = bytesOf("0123456789abcdefghjkmnpqrstvwxyz");

const BYTES_CHARS_AT_HAND: Inline<Bytes, 32> = ABCDEFGHJKMNPQRSTVWXYZ_TEXT.slice();

const FF_FF_FF: Bytes = letters(
  "\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\u0000\u0001\u0002\u0003\u0004\u0005\u0006\u0007\b\t\xff\xff\xff\xff\xff\xff\xff\n\u000b\f\r\u000e\u000f\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\n\u000b\f\r\u000e\u000f\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff\xff",
);

const COLOR_CODE_TABLE: Inline<Lasting<ColorCode[]>, 62> = [
  1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0, 0, 1, 0, 0, 2, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 2, 0, 1, 1, 1, 0, 0, 0, 0, 2, 0, 0, 2, 0, 1, 0, 0,
  0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2,
];

export class EscapeControlCharsBStrAsDisplay extends Display {
  constructor(readonly it: Aim<Bytes>) {
    super();
  }

  fmt(a: Formatter): true | null {
    return escapeControlCharsFmt_BStr(aimed(this.it), a);
  }
}

export class EscapeControlCharsRedactedResolutionFormatterU64AsDisplay extends Display {
  constructor(readonly it: Gc<Ref<ResolutionFormatterU64>>) {
    super();
  }

  fmt(a: Formatter): true | null {
    return escapeControlCharsFmt<ResolutionFormatterU64>(this.it.value, a, redactedFmt);
  }
}

export class EscapeControlCharsWriterAsWrite_2 extends Write {
  constructor(readonly it: Pinned<EscapeControlCharsWriter>) {
    super();
  }

  writeStr(a: string): true | null {
    return this.it.writeStr(a);
  }

  writeChar(a: u32): true | null {
    return this.it.writeStr(utf8Of(a));
  }

  writeFmt(a: string): true | null {
    return this.it.writeStr(a);
  }
}

const COARSE: [[u64, u8], [u64, u8], [u64, u8], [u64, u8], [u64, u8]] = [
  [365n * NS_PER_DAY, ch("y")],
  [NS_PER_WEEK, ch("w")],
  [NS_PER_DAY, ch("d")],
  [NS_PER_HOUR, ch("h")],
  [NS_PER_MIN, ch("m")],
];

const FORMAT_DURATION_ONE_DECIMAL_TABLE: Lasting<[u64, u8][]> = [COARSE[0], COARSE[1], COARSE[2], COARSE[3], COARSE[4]];

const FINE: [[u64, Bytes], [u64, Bytes], [u64, Bytes]] = [
  [NS_PER_S, letters("s")],
  [NS_PER_MS, letters("ms")],
  [NS_PER_US, letters("us")],
];

const FORMAT_DURATION_ONE_DECIMAL_TABLE_2: Lasting<[u64, Bytes][]> = [FINE[0], FINE[1], FINE[2]];

export class FormatUTF8AsDisplay extends Display {
  constructor(readonly it: Gc<Ref<FormatUTF8>>) {
    super();
  }

  fmt(a: Formatter): true | null {
    return this.it.value.fmt(a);
  }
}

const LOWER_HEX_TABLE: Bytes = bytesOf("0123456789abcdef");

const LOWER_HEX_TABLE_AT_HAND: Inline<Bytes, 16> = LOWER_HEX_TABLE.slice();

const PARSE_F64_TABLE: Lasting<Bytes[]> = [letters("inf"), letters("infinity")];

let SHARED_TEMP_BUFFER_HERE: PerThread<Pinned<LocalKey<Bytes | null>> | null> = null;

function SHARED_TEMP_BUFFER(): Pinned<LocalKey<Bytes | null>> {
  return (SHARED_TEMP_BUFFER_HERE ??= pinned(new LocalKey<Bytes | null>(__RUST_STD_INTERNAL_INIT())));
}

const TABLE: Lasting<u64[]> = [
  0x100000000n,
  0x1fffffff6n,
  0x1fffffff6n,
  0x1fffffff6n,
  0x2ffffff9cn,
  0x2ffffff9cn,
  0x2ffffff9cn,
  0x3fffffc18n,
  0x3fffffc18n,
  0x3fffffc18n,
  0x4ffffd8f0n,
  0x4ffffd8f0n,
  0x4ffffd8f0n,
  0x4ffffd8f0n,
  0x5fffe7960n,
  0x5fffe7960n,
  0x5fffe7960n,
  0x6fff0bdc0n,
  0x6fff0bdc0n,
  0x6fff0bdc0n,
  0x7ff676980n,
  0x7ff676980n,
  0x7ff676980n,
  0x7ff676980n,
  0x8fa0a1f00n,
  0x8fa0a1f00n,
  0x8fa0a1f00n,
  0x9c4653600n,
  0x9c4653600n,
  0x9c4653600n,
  0xa00000000n,
  0xa00000000n,
];

const TABLE_AT_HAND: Inline<Lasting<u64[]>, 32> = TABLE.slice();

const CHARS: Bytes = bytesOf("0123456789abcdefghjkmnpqrstvwxyz");

const TRUNCATED_HASH32_BYTES_CHARS_AT_HAND: Inline<Bytes, 32> = CHARS.slice();

const UPPER_HEX_TABLE: Bytes = bytesOf("0123456789ABCDEF");

const UPPER_HEX_TABLE_AT_HAND: Inline<Bytes, 16> = UPPER_HEX_TABLE.slice();

function outOfRangeValueWriteReceived<T extends OutOfRangeValue>(self: T, f: Formatter): true | null {
  "use inline";
  if (typeof self === "number") return f64WriteReceived(self, f);
  if (typeof self === "bigint") return i64WriteReceived(self, f);
  if (self instanceof Uint8Array) return u8sWriteReceived(self, f);
  unreachable();
}

export type OutOfRangeValue = number | i64 | Bytes;

/**
 * ASCII fast path; bun_js_parser extends with the full Unicode ID_Start
 * table.
 */
function isIdentifierStart(c: i32): boolean {
  "use inline";
  // non-ASCII: the full Unicode table lives in bun_js_parser
  return c === 36 || c === 95 || (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c > 127;
}

export function isIdentifierContinue(c: i32): boolean {
  "use inline";
  return isIdentifierStart(c) || (c >= 48 && c <= 57);
}

/** Always valid JSON and valid UTF-8: lone surrogates become `\u` escapes, malformed bytes U+FFFD. */
function writeJsonString(input: Bytes, f: Formatter, enc: Encoding): true | null {
  f.add(utf8Of(ch('"')));
  if (writePreQuotedString(input, f, ch('"'), false, enc, fmtSinkWriteAll) === null) return null;
  f.add(utf8Of(ch('"')));
  return true;
}

/** Always valid JSON and valid UTF-8: lone surrogates become `\u` escapes, malformed bytes U+FFFD. */
export function writeJsonString_String(input: Bytes, f: Aim<string>, enc: Encoding): true | null {
  aim<string>(f, aimed<string>(f) + utf8Of(ch('"')));
  if (writePreQuotedString<Aim<string>>(input, f, ch('"'), false, enc, fmtSinkWriteAll_String) === null) return null;
  aim<string>(f, aimed<string>(f) + utf8Of(ch('"')));
  return true;
}

/** The escaped body without the quotes, in JSON mode (`json = true`). */
function writePreQuotedString<U>(
  input: Bytes,
  f: U,
  quote: u8,
  asciiOnly: boolean,
  enc: Encoding,
  writeAll: (fmtSink: U, buf: Bytes) => void,
): true | null {
  "use inline";
  try {
    string_WritePreQuotedString<U>(input, f, quote, asciiOnly, true, enc, writeAll);
    return true;
  } catch (e) {
    if (!(e instanceof ThrownErrorError)) throw e;
    return null;
  }
}

function __RUST_STD_INTERNAL_INIT(): Bytes | null {
  return null;
}

function fmtSinkWriteAll(self: Formatter, buf: Bytes): void {
  const s = strUtf8(buf);
  let x: true | null;
  if (s !== null) {
    self.add(s);
    x = true;
  } else {
    const iterator = pinned(new Utf8Chunks(buf));
    let found: boolean = true;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const f = (chunk: Utf8Chunk): true | null => {
        self.add(latin1(chunk.valid));
        if (chunk.invalid.length === 0) return true;
        self.add(utf8Of(65533));
        return true;
      };
      if (f(next) === null) {
        found = false;
        break;
      }
    }
    x = found ? true : null;
  }
  if (x === null) throw new ThrownErrorError({ kind: ErrorTag.FmtError });
}

function fmtSinkWriteAll_String(self: Aim<string>, buf: Bytes): void {
  const s = strUtf8(buf);
  let x: true | null;
  if (s !== null) {
    aim<string>(self, aimed<string>(self) + s);
    x = true;
  } else {
    const iterator = pinned(new Utf8Chunks(buf));
    let found: boolean = true;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const f = (chunk: Utf8Chunk): true | null => {
        aim<string>(self, aimed<string>(self) + latin1(chunk.valid));
        if (chunk.invalid.length === 0) return true;
        aim<string>(self, aimed<string>(self) + utf8Of(65533));
        return true;
      };
      if (f(next) === null) {
        found = false;
        break;
      }
    }
    x = found ? true : null;
  }
  if (x === null) throw new ThrownErrorError({ kind: ErrorTag.FmtError });
}

export const TABLE_SYMBOLS_UNICODE: boolean = true;

function tableSymbolsTopLeftSep(self: boolean): string {
  "use inline";
  if (self) return "\xe2\x94\x8c";
  return "|";
}

function tableSymbolsTopRightSep(self: boolean): string {
  "use inline";
  if (self) return "\xe2\x94\x90";
  return "|";
}

export function tableSymbolsTopColumnSep(self: boolean): string {
  "use inline";
  if (self) return "\xe2\x94\xac";
  return "-";
}

function tableSymbolsBottomLeftSep(self: boolean): string {
  "use inline";
  if (self) return "\xe2\x94\x94";
  return "|";
}

function tableSymbolsBottomRightSep(self: boolean): string {
  "use inline";
  if (self) return "\xe2\x94\x98";
  return "|";
}

function tableSymbolsBottomColumnSep(self: boolean): string {
  "use inline";
  if (self) return "\xe2\x94\xb4";
  return "-";
}

function tableSymbolsMiddleLeftSep(self: boolean): string {
  "use inline";
  if (self) return "\xe2\x94\x9c";
  return "|";
}

function tableSymbolsMiddleRightSep(self: boolean): string {
  "use inline";
  if (self) return "\xe2\x94\xa4";
  return "|";
}

function __ComptimeStringMapKEYWORDSGet(key: Bytes): Keyword | null {
  switch (key.length) {
    case 2:
      if (isText(key, "as")) return Keyword.As;
      if (isText(key, "do")) return Keyword.Do;
      if (isText(key, "if")) return Keyword.If;
      if (isText(key, "in")) return Keyword.In;
      return null;
    case 3:
      if (isText(key, "any")) return Keyword.Any;
      if (isText(key, "for")) return Keyword.For;
      if (isText(key, "let")) return Keyword.Let;
      if (isText(key, "new")) return Keyword.New;
      if (isText(key, "try")) return Keyword.Try;
      if (isText(key, "var")) return Keyword.Var;
      return null;
    case 4:
      if (isText(key, "case")) return Keyword.Case;
      if (isText(key, "else")) return Keyword.Else;
      if (isText(key, "enum")) return Keyword.Enum;
      if (isText(key, "null")) return Keyword.Null;
      if (isText(key, "this")) return Keyword.This;
      if (isText(key, "true")) return Keyword.True;
      if (isText(key, "type")) return Keyword.Type;
      if (isText(key, "void")) return Keyword.Void;
      if (isText(key, "with")) return Keyword.With;
      return null;
    case 5:
      if (isText(key, "async")) return Keyword.Async;
      if (isText(key, "await")) return Keyword.Await;
      if (isText(key, "break")) return Keyword.Break;
      if (isText(key, "catch")) return Keyword.Catch;
      if (isText(key, "class")) return Keyword.Class;
      if (isText(key, "const")) return Keyword.Const;
      if (isText(key, "false")) return Keyword.False;
      if (isText(key, "never")) return Keyword.Never;
      if (isText(key, "super")) return Keyword.Super;
      if (isText(key, "throw")) return Keyword.Throw;
      if (isText(key, "while")) return Keyword.While;
      if (isText(key, "yield")) return Keyword.Yield;
      return null;
    case 6:
      if (isText(key, "delete")) return Keyword.Delete;
      if (isText(key, "export")) return Keyword.Export;
      if (isText(key, "import")) return Keyword.Import;
      if (isText(key, "number")) return Keyword.Number;
      if (isText(key, "object")) return Keyword.Object;
      if (isText(key, "public")) return Keyword.Public;
      if (isText(key, "return")) return Keyword.Return;
      if (isText(key, "static")) return Keyword.Static;
      if (isText(key, "string")) return Keyword.String;
      if (isText(key, "switch")) return Keyword.Switch;
      if (isText(key, "symbol")) return Keyword.Symbol;
      if (isText(key, "typeof")) return Keyword.Typeof;
      return null;
    case 7:
      if (isText(key, "boolean")) return Keyword.Boolean;
      if (isText(key, "declare")) return Keyword.Declare;
      if (isText(key, "default")) return Keyword.Default;
      if (isText(key, "extends")) return Keyword.Extends;
      if (isText(key, "finally")) return Keyword.Finally;
      if (isText(key, "package")) return Keyword.Package;
      if (isText(key, "private")) return Keyword.Private;
      if (isText(key, "unknown")) return Keyword.Unknown;
      return null;
    case 8:
      if (isText(key, "abstract")) return Keyword.Abstract;
      if (isText(key, "continue")) return Keyword.Continue;
      if (isText(key, "debugger")) return Keyword.Debugger;
      if (isText(key, "function")) return Keyword.Function;
      if (isText(key, "readonly")) return Keyword.Readonly;
      return null;
    case 9:
      if (isText(key, "interface")) return Keyword.Interface;
      if (isText(key, "namespace")) return Keyword.Namespace;
      if (isText(key, "protected")) return Keyword.Protected;
      if (isText(key, "undefined")) return Keyword.Undefined;
      return null;
    case 10:
      if (isText(key, "implements")) return Keyword.Implements;
      if (isText(key, "instanceof")) return Keyword.Instanceof;
      return null;
    default:
      return null;
  }
}

function tableSymbolsMiddleColumnSep(self: boolean): string {
  "use inline";
  if (self) return "\xe2\x94\xbc";
  return "|";
}

export function tableSymbolsHorizontalEdge(self: boolean): string {
  "use inline";
  if (self) return "\xe2\x94\x80";
  return "-";
}

export function tableSymbolsVerticalEdge(self: boolean): string {
  "use inline";
  if (self) return "\xe2\x94\x82";
  return "|";
}

export class Table<ENABLE_ANSI_COLORS extends boolean> implements Value {
  constructor(
    readonly columnNames: Lasting<Bytes[]>,
    readonly columnInsideLengths: Lasting<usize[]>,
    readonly columnColor: string,
  ) {}

  static init<C extends boolean>(columnNames: Lasting<Bytes[]>, columnInsideLengths: Lasting<usize[]>, columnColor: string): Table<C> {
    return new Table<C>(columnNames, columnInsideLengths, columnColor);
  }

  printTopLineSeparator(): void {
    "use inline";
    this.printLine(tableSymbolsTopLeftSep(false), tableSymbolsTopRightSep(false), tableSymbolsTopColumnSep(false));
  }

  printTopLineSeparator_2(): void {
    "use inline";
    this.printLine_2(tableSymbolsTopLeftSep(true), tableSymbolsTopRightSep(true), tableSymbolsTopColumnSep(true));
  }

  printBottomLineSeparator(): void {
    "use inline";
    this.printLine(tableSymbolsBottomLeftSep(false), tableSymbolsBottomRightSep(false), tableSymbolsBottomColumnSep(false));
  }

  printBottomLineSeparator_2(): void {
    "use inline";
    this.printLine_2(tableSymbolsBottomLeftSep(true), tableSymbolsBottomRightSep(true), tableSymbolsBottomColumnSep(true));
  }

  printLineSeparator(): void {
    "use inline";
    this.printLine(tableSymbolsMiddleLeftSep(false), tableSymbolsMiddleRightSep(false), tableSymbolsMiddleColumnSep(false));
  }

  printLineSeparator_2(): void {
    "use inline";
    this.printLine_2(tableSymbolsMiddleLeftSep(true), tableSymbolsMiddleRightSep(true), tableSymbolsMiddleColumnSep(true));
  }

  printLine(leftEdgeSeparator: string, rightEdgeSeparator: string, columnSeparator: string): void {
    const all = this.columnInsideLengths;
    for (let i = 0; i < all.length; i++) {
      const columnInsideLength = all[i];
      if (i === 0) {
        printTo(Destination.Stdout, `${leftEdgeSeparator}`);
      } else if (enableColorFor(Destination.Stdout)) {
        printTo(Destination.Stdout, `${columnSeparator}`);
      } else {
        printTo(Destination.Stdout, `${columnSeparator}`);
      }
      const end = 1 + columnInsideLength + 1;
      for (let i2 = 0; i2 < end; i2++) {
        const p = tableSymbolsHorizontalEdge(false);
        printTo(Destination.Stdout, p);
      }
      if (i === this.columnInsideLengths.length - 1) {
        printTo(Destination.Stdout, `${rightEdgeSeparator}\n`);
      }
    }
  }

  printLine_2(leftEdgeSeparator: string, rightEdgeSeparator: string, columnSeparator: string): void {
    const all = this.columnInsideLengths;
    for (let i = 0; i < all.length; i++) {
      const columnInsideLength = all[i];
      if (i === 0) {
        printTo(Destination.Stdout, `${leftEdgeSeparator}`);
      } else if (enableColorFor(Destination.Stdout)) {
        printTo(Destination.Stdout, `${columnSeparator}`);
      } else {
        printTo(Destination.Stdout, `${columnSeparator}`);
      }
      const end = 1 + columnInsideLength + 1;
      for (let i2 = 0; i2 < end; i2++) {
        const p = tableSymbolsHorizontalEdge(true);
        printTo(Destination.Stdout, p);
      }
      if (i === this.columnInsideLengths.length - 1) {
        printTo(Destination.Stdout, `${rightEdgeSeparator}\n`);
      }
    }
  }

  printColumnNames(): void {
    const all = this.columnInsideLengths;
    for (let i = 0; i < all.length; i++) {
      const columnInsideLength = all[i];
      const p = tableSymbolsVerticalEdge(false);
      printTo(Destination.Stdout, p);
      for (let i2 = 0; i2 < 1; i2++) printTo(Destination.Stdout, " ");
      pretty(`<b><${this.columnColor}>${asUtf8(this.columnNames[i])}<r>`, argumentsIntoPrettyBufPrettyFmtInput);
      const from = this.columnNames[i].length;
      const end = columnInsideLength + 1;
      for (let i2 = from; i2 < end; i2++) printTo(Destination.Stdout, " ");
      if (i === this.columnInsideLengths.length - 1) {
        const p02 = tableSymbolsVerticalEdge(false);
        printTo(Destination.Stdout, `${p02}\n`);
      }
    }
  }

  printColumnNames_2(): void {
    const all = this.columnInsideLengths;
    for (let i = 0; i < all.length; i++) {
      const columnInsideLength = all[i];
      const p = tableSymbolsVerticalEdge(true);
      printTo(Destination.Stdout, p);
      for (let i2 = 0; i2 < 1; i2++) printTo(Destination.Stdout, " ");
      pretty(`<b><${this.columnColor}>${asUtf8(this.columnNames[i])}<r>`, argumentsIntoPrettyBufPrettyFmtInput);
      const from = this.columnNames[i].length;
      const end = columnInsideLength + 1;
      for (let i2 = from; i2 < end; i2++) printTo(Destination.Stdout, " ");
      if (i === this.columnInsideLengths.length - 1) {
        const p02 = tableSymbolsVerticalEdge(true);
        printTo(Destination.Stdout, `${p02}\n`);
      }
    }
  }
}

export class RedactedNpmUrlFormatter implements Value {
  constructor(readonly url: Bytes) {}

  fmt(f: Formatter): true | null {
    let i: usize = 0;
    let x: [usize, usize] | null;
    if (contains(this.url, letters("://"))) {
      x = nextUrlUserinfo(this.url, 0);
    } else {
      // A registry configured without a scheme: refused, and echoed in the refusal.
      const authority = startsWithText(this.url, "//") ? 2 : 0;
      const authorityUserinfo = findAuthorityUserinfo(this.url.subarray(authority));
      x = authorityUserinfo !== null ? [authority + authorityUserinfo[0], authorityUserinfo[1]] : null;
    }
    let userinfo = x;
    while (i < this.url.length) {
      if (userinfo !== null) {
        const [offset, len] = userinfo;
        if (i === offset) {
          f.add("***");
          i += len;
          userinfo = nextUrlUserinfo(this.url, i);
          continue;
        }
      }
      if (startsWithUuid(this.url.subarray(i))) {
        f.add("***");
        i += 36;
        continue;
      }
      const npmSecretLen = startsWithNpmSecret(this.url.subarray(i));
      if (npmSecretLen > 0) {
        f.add("***");
        i += npmSecretLen;
        continue;
      }
      // Emit the run of bytes up to the next position where a uuid/npm
      // secret could possibly start, so multi-byte UTF-8 sequences are
      // written intact (`BStr`: invalid UTF-8 becomes U+FFFD, not a bogus `&str`).
      let next: usize = i + 1;
      while (next < this.url.length) {
        const b = this.url[next];
        if (isAsciiHexDigit(b) || b === ch("n") || b === ch("N")) break;
        if (userinfo !== null && next === userinfo[0]) break;
        next++;
      }
      f.add(asUtf8(this.url.subarray(i, next)));
      i = next;
    }
    return true;
  }

  fmt2(f: Formatter): true | null {
    "use inline";
    return new EscapeControlCharsWriter(new FormatterAsWrite_2(f), false).writeStr(displayed(this));
  }
}

export function redactedNpmUrl(str: Bytes): RedactedNpmUrlFormatter {
  return new RedactedNpmUrlFormatter(str);
}

export function redactedFmt_BStr(self: Bytes, f: Formatter): true | null {
  "use inline";
  // Rendered in full first: the inner impl may write a URL in pieces.
  const text = asUtf8(self);
  if (!contains(bytesOf(text), letters("://"))) {
    f.add(text);
    return true;
  }
  return redactedNpmUrl(bytesOf(text)).fmt(f);
}

export function redactedFmt<T_ extends { fmt(writer: Formatter): true | null }>(self: T_, f: Formatter): true | null {
  // Rendered in full first: the inner impl may write a URL in pieces.
  const text = displayed(self);
  if (!contains(bytesOf(text), letters("://"))) {
    f.add(text);
    return true;
  }
  return redactedNpmUrl(bytesOf(text)).fmt(f);
}

export function redacted(value: Bytes): Bytes {
  return value;
}

/** `redacted` + [`EscapeControlChars`]: how untrusted specifiers/resolutions go to a terminal. */
export function forTerminal<T_>(value: T_): T_ {
  return value;
}

class RedactedSourceFormatter implements Value {
  constructor(readonly text: Bytes) {}

  fmt(f: Formatter): true | null {
    let i: usize = 0;
    while (i < this.text.length) {
      const starts = startsWithSecret(this.text.subarray(i));
      if (starts !== null) {
        const [offset, len] = starts;
        if (writeBytes(f, this.text.subarray(i, i + offset)) === null) return null;
        if (splatByteAll(f, ch("*"), len) === null) return null;
        i += offset + len;
        continue;
      }
      // Batch the non-secret span so multi-byte UTF-8 sequences pass
      // through intact (per-byte `as char` would re-encode each >=0x80
      // byte as a 2-byte sequence).
      let next: usize = i + 1;
      while (next < this.text.length && startsWithSecret(this.text.subarray(next)) === null) next++;
      if (writeBytes(f, this.text.subarray(i, next)) === null) return null;
      i = next;
    }
    return true;
  }
}

function redactedSource(str: Bytes): RedactedSourceFormatter {
  return new RedactedSourceFormatter(str);
}

class DependencyUrlFormatter implements Value {
  constructor(readonly url: Bytes) {}

  fmt(f: Formatter): true | null {
    let remain = this.url;
    for (;;) {
      const slash = indexOfCharUsize(remain, ch("/"));
      if (slash === null) break;
      if (writeBytes(f, remain.subarray(0, slash)) === null) return null;
      f.add("%2f");
      remain = remain.subarray(slash + 1);
    }
    return writeBytes(f, remain);
  }
}

export function dependencyUrl(url: Bytes): DependencyUrlFormatter {
  return new DependencyUrlFormatter(url);
}

class IntegrityFormatter<SHORT extends Exact<boolean>> implements Value {
  constructor(
    readonly bytes: Inline<Bytes, 64>,
    readonly short: SHORT,
  ) {}

  fmt(this: Pinned<IntegrityFormatter<SHORT>>, f: Formatter): true | null {
    const buf = zeros(88);
    const encoded = standardEncode(buf, this.bytes);
    if (this.short) {
      f.add(`sha512-${asUtf8(encoded.subarray(0, 13))}[...]${asUtf8(encoded.subarray(encoded.length - 15))}`);
      return true;
    }
    f.add(`sha512-${asUtf8(encoded)}`);
    return true;
  }
}

export function integrity<SHORT extends Exact<boolean>>(bytes: Bytes, short: SHORT): Pinned<IntegrityFormatter<SHORT>> {
  return new IntegrityFormatter<SHORT>(bytes.slice(), short);
}

class JSONFormatter implements Value {
  constructor(readonly input: Bytes) {}

  fmt(f: Formatter): true | null {
    return writeJsonString(this.input, f, Encoding.Latin1);
  }
}

export class JSONFormatterUTF8 implements Value {
  constructor(
    readonly input: Bytes,
    readonly opts: boolean,
  ) {}

  fmt(f: Formatter): true | null {
    if (this.opts) return writeJsonString(this.input, f, Encoding.Utf8);
    return writePreQuotedString<Formatter>(this.input, f, ch('"'), false, Encoding.Utf8, fmtSinkWriteAll);
  }

  fmt2(f: Formatter): true | null {
    "use inline";
    return new EscapeControlCharsWriter(new FormatterAsWrite_2(f), false).writeStr(displayed(this));
  }
}

export function jsonFormatterUTF8OptionsDefault(): boolean {
  return true;
}

/** Expects latin1 */
export function formatJsonStringLatin1(text: Bytes): JSONFormatter {
  return new JSONFormatter(text);
}

export function formatJsonStringUtf8(text: Bytes, opts: boolean): JSONFormatterUTF8 {
  return new JSONFormatterUTF8(text, opts);
}

/**
 * Replaces each `{[name]s}` placeholder in `template` with the value paired
 * with `name` in `args`. Anything else, including placeholders whose name is
 * not in `args`, is copied through unchanged.
 */
export function substituteNamed(template: Bytes, args: Lasting<[Bytes, Bytes][]>): Buf {
  const out = pinned(new Buf(template.length));
  let remaining = template;
  outer: for (;;) {
    const start = indexOf(remaining, letters("{["));
    if (start === null) break;
    out.add(remaining.subarray(0, start));
    const after = remaining.subarray(start + 2);
    for (const [name, value] of args) {
      if (startsWith(after, name) && startsWithText(after.subarray(name.length), "]s}")) {
        out.add(value);
        remaining = after.subarray(name.length + 3);
        continue outer;
      }
    }
    out.addShort(0x5b7bn, 2);
    remaining = after;
  }
  out.add(remaining);
  return out.moved();
}

/** Lends `f` the thread's temp buffer. The cell is empty meanwhile, so a recursive call allocates its own. */
function withSharedTempBuffer(f: (a: Bytes) => true | null): true | null {
  const localkey = SHARED_TEMP_BUFFER();
  const old = localkey.value;
  localkey.value = null;
  const buffer = old !== null ? old : boxedZeroed();
  const result = f(buffer);
  // Frees the buffer that a recursive call has put back.
  const localkey2 = SHARED_TEMP_BUFFER();
  localkey2.value = buffer;
  return result;
}

export function formatUtf16Type(slice_: Lasting<u16[]>, writer: Formatter): true | null {
  return withSharedTempBuffer(chunk => {
    let slice = slice_;
    while (slice.length !== 0) {
      const result = copyUtf16IntoUtf8(chunk, slice);
      if (result.read === 0 || result.written === 0) break;
      if (writeBytes(writer, chunk.subarray(0, result.written)) === null) return null;
      slice = subarray(slice, result.read);
    }
    return true;
  });
}

export function formatUtf16Type_String(slice_: Lasting<u16[]>, writer: Ref<string>): true | null {
  return withSharedTempBuffer(chunk => {
    let slice = slice_;
    while (slice.length !== 0) {
      const result = copyUtf16IntoUtf8(chunk, slice);
      if (result.read === 0 || result.written === 0) break;
      if (writeBytes_String(writer, chunk.subarray(0, result.written)) === null) return null;
      slice = subarray(slice, result.read);
    }
    return true;
  });
}

function formatUtf16TypeWithPathOptions(slice_: Lasting<u16[]>, writer: Formatter, opts: PathFormatOptions): true | null {
  return withSharedTempBuffer(chunk => {
    let slice = slice_;
    while (slice.length !== 0) {
      const result = copyUtf16IntoUtf8(chunk, slice);
      if (result.read === 0 || result.written === 0) break;
      const toWrite = chunk.subarray(0, result.written);
      if (!opts.escapeBackslashes && opts.pathSep === PathSep.Any) {
        if (writeBytes(writer, toWrite) === null) return null;
      } else {
        let ptr = toWrite;
        for (;;) {
          const i = indexOfAny(ptr, letters("\\/"));
          if (i === null) break;
          const sep = pathSepApply(opts.pathSep, ptr[i]);
          if (writeBytes(writer, ptr.subarray(0, i)) === null) return null;
          writer.add(utf8Of(sep));
          if (opts.escapeBackslashes && sep === ch("\\")) writer.add(utf8Of(sep));
          ptr = ptr.subarray(i + 1);
        }
        if (writeBytes(writer, ptr) === null) return null;
      }
      slice = subarray(slice, result.read);
    }
    return true;
  });
}

export function utf16(slice_: Lasting<u16[]>): FormatUTF16 {
  return new FormatUTF16(slice_, null);
}

class FormatUTF16 implements Value {
  constructor(
    readonly buf: Lasting<u16[]>,
    readonly pathFmtOpts: PathFormatOptions | null,
  ) {}

  fmt(f: Formatter): true | null {
    "use inline";
    const opts = this.pathFmtOpts;
    if (opts !== null) return formatUtf16TypeWithPathOptions(this.buf, f, opts);
    return formatUtf16Type(this.buf, f);
  }
}

export class FormatUTF8 implements Value {
  constructor(
    readonly buf: Bytes,
    readonly pathFmtOpts: PathFormatOptions | null,
  ) {}

  fmt(f: Formatter): true | null {
    const opts = this.pathFmtOpts;
    if (opts !== null) {
      if (opts.pathSep === PathSep.Any && !opts.escapeBackslashes) {
        f.add(asUtf8(this.buf));
        return true;
      }
      let ptr = this.buf;
      for (;;) {
        const i = indexOfAny(ptr, letters("\\/"));
        if (i === null) break;
        const sep = pathSepApply(opts.pathSep, ptr[i]);
        f.add(asUtf8(ptr.subarray(0, i)));
        f.add(utf8Of(sep));
        if (opts.escapeBackslashes && sep === ch("\\")) f.add(utf8Of(sep));
        ptr = ptr.subarray(i + 1);
      }
      f.add(asUtf8(ptr));
      return true;
    }
    return writeBytes(f, this.buf);
  }

  fmt2(f: Formatter): true | null {
    "use inline";
    return new EscapeControlCharsWriter(new FormatterAsWrite_2(f), false).writeStr(displayed(this));
  }
}

export class PathFormatOptions implements Value {
  constructor(
    /** The path separator used when formatting the path. */
    readonly pathSep: PathSep,
    /** Any backslashes are escaped, including backslashes added through `pathSep`. */
    readonly escapeBackslashes: boolean,
  ) {}

  static default(): PathFormatOptions {
    return new PathFormatOptions(PathSep.Any, false);
  }
}

/** Only Windows has two separators, so elsewhere a path is printed as is. */
export const enum PathSep {
  /** Keep paths separators as is. */
  Any,
  /** Replace all path separators with the current platform path separator. */
  Auto,
  /** Replace all path separators with `/`. */
  Posix,
}

function pathSepApply(self: PathSep, found: u8): u8 {
  return found;
}

export function fmtOsPath(buf: Bytes, options: PathFormatOptions): FormatUTF8 {
  return new FormatUTF8(buf, options);
}

export function fmtPathU8(path: Bytes, options: PathFormatOptions): FormatUTF8 {
  return new FormatUTF8(path, options);
}

/**
 * `bun.fmt.fmtPath` — `u8` is the overwhelmingly common instantiation; route it
 * here so callers can write `fmtPath(..)` without naming the
 * element type. Use `fmt_path_u16` for the wide variant.
 */
export function fmtPath(path: Bytes, options: PathFormatOptions): FormatUTF8 {
  return fmtPathU8(path, options);
}

export function rawFmt(self: Bytes, f: Formatter): true | null {
  "use inline";
  f.add(latin1(self));
  return true;
}

export function sliceCursorWriteAll(self: Pinned<SliceCursor>, bytes: Bytes): void {
  "use inline";
  const end = self.at + bytes.length;
  if (end > self.buf.length) throw new ThrownErrorError({ kind: ErrorTag.NoSpaceLeft });
  self.buf.set(bytes, self.at);
  self.at = end;
}

/**
 * `bufPrint` then append a NUL terminator and
 * return a `ZStr` borrowing `buf`. Fails if the formatted output
 * *plus* the trailing NUL doesn't fit.
 */
export function bufPrintZ(buf: Bytes, args: string): Bytes | null {
  const c = pinned(new SliceCursor(buf, 0));
  const writeStr: true | null = new SliceCursorAsWrite_2(c).writeStr(args);
  if (writeStr === null) return null;
  const n = c.at;
  if (n >= c.buf.length) return null;
  return zStrNulTerminate(c.buf, n);
}

/**
 * `bufPrint` that panics on overflow. Use when the
 * caller-supplied stack buffer is sized so overflow is a programmer error.
 */
export function bufPrintInfallible(buf: Bytes, args: string): Bytes {
  return bufPrint(buf, args)!;
}

export function vecWriterWriteStr(self: Pinned<Buf>, s: string): true | null {
  "use inline";
  self.addText(s);
  return true;
}

export function parseIntErrorFmt(self: ParseIntError, f: Formatter): true | null {
  "use inline";
  f.add(self === ParseIntError.InvalidCharacter ? "InvalidCharacter" : "Overflow");
  return true;
}

/** Error from `parseInt` / `parseUnsigned`. */
export const enum ParseIntError {
  InvalidCharacter,
  Overflow,
}

/**
 * Shared digit loop behind `parseInt` / `parseUnsigned`. `digits` has
 * any sign already stripped; `radix` is post-auto-detect (2..=36). Skips
 * embedded `_` separators, rejects leading/trailing `_`, accumulates in
 * `u128` with checked overflow.
 */
export function parseWithSign(digits: Bytes, radix: u8): Wide {
  let holds: boolean = digits.length === 0 || digits[0] === ch("_");
  if (!holds) {
    if (digits.length === 0) unreachable();
    holds = digits[digits.length - 1] === ch("_");
  }
  if (holds) throw new ThrownParseIntError(ParseIntError.InvalidCharacter);
  const radixU = new Wide(u64(radix), 0n);
  let acc: Wide = new Wide(0n, 0n);
  for (const c of digits) {
    if (c === ch("_")) continue;
    let d: Wide;
    switch (c) {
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
        d = new Wide(u64((c - ch("0")) & 255), 0n);
        break;
      case ch("a"):
      case ch("b"):
      case ch("c"):
      case ch("d"):
      case ch("e"):
      case ch("f"):
      case ch("g"):
      case ch("h"):
      case ch("i"):
      case ch("j"):
      case ch("k"):
      case ch("l"):
      case ch("m"):
      case ch("n"):
      case ch("o"):
      case ch("p"):
      case ch("q"):
      case ch("r"):
      case ch("s"):
      case ch("t"):
      case ch("u"):
      case ch("v"):
      case ch("w"):
      case ch("x"):
      case ch("y"):
      case ch("z"):
        d = new Wide(u64((((c - ch("a")) & 255) + 10) & 255), 0n);
        break;
      case ch("A"):
      case ch("B"):
      case ch("C"):
      case ch("D"):
      case ch("E"):
      case ch("F"):
      case ch("G"):
      case ch("H"):
      case ch("I"):
      case ch("J"):
      case ch("K"):
      case ch("L"):
      case ch("M"):
      case ch("N"):
      case ch("O"):
      case ch("P"):
      case ch("Q"):
      case ch("R"):
      case ch("S"):
      case ch("T"):
      case ch("U"):
      case ch("V"):
      case ch("W"):
      case ch("X"):
      case ch("Y"):
      case ch("Z"):
        d = new Wide(u64((((c - ch("A")) & 255) + 10) & 255), 0n);
        break;
      default:
        throw new ThrownParseIntError(ParseIntError.InvalidCharacter);
    }
    if (!d.isBelow(radixU)) throw new ThrownParseIntError(ParseIntError.InvalidCharacter);
    const checkedUnsignedMul = acc.checkedUnsignedMul(radixU);
    const wide = checkedUnsignedMul !== null ? checkedUnsignedMul.checkedUnsignedAdd(d) : null;
    if (wide === null) throw new ThrownParseIntError(ParseIntError.Overflow);
    acc = wide;
  }
  return acc;
}

/**
 * Strip an optional `0x`/`0o`/`0b` prefix when `radix == 0`; otherwise pass
 * through unchanged.
 */
function autoRadix(digits: Bytes, radix: u8): [Bytes, u8] {
  "use inline";
  if (radix !== 0) return [digits, radix];
  if (digits.length >= 2 && digits[0] === ch("0")) {
    switch (digits[1]) {
      case ch("x"):
      case ch("X"):
        return [digits.subarray(2), 16];
      case ch("o"):
      case ch("O"):
        return [digits.subarray(2), 8];
      case ch("b"):
      case ch("B"):
        return [digits.subarray(2), 2];
    }
  }
  return [digits, 10];
}

/**
 * Parse an integer of type `T` from `buf`.
 *
 * `radix` ∈ 2..=36, or `0` to auto-detect from a `0x`/`0o`/`0b` prefix
 * (defaulting to 10). Accepts an optional leading `+`/`-`. Embedded `_`
 * separators are skipped; leading/trailing `_` are rejected. Errors:
 * `Overflow` on range error, `InvalidCharacter` otherwise.
 *
 * Works directly on `&[u8]` so callers never need an intermediate
 * `core::str::from_utf8` round-trip.
 */
export function parseInt<T_>(buf: Bytes, radix: u8, tryFromT_: (self: Wide) => T_ | null, tryFromT_2: (self: Wide) => T_ | null): T_ {
  if (buf.length === 0) throw new ThrownParseIntError(ParseIntError.InvalidCharacter);
  const x = buf[0];
  let neg: boolean;
  let rest: Bytes;
  if (x === ch("+")) {
    neg = false;
    rest = buf.subarray(1);
  } else if (x === ch("-")) {
    neg = true;
    rest = buf.subarray(1);
  } else {
    neg = false;
    rest = buf;
  }
  const [digits, restAutoRadixRadix] = autoRadix(rest, radix);
  const acc = coreFmtParseWithSign(digits, restAutoRadixRadix);
  if (neg) {
    let signed: Wide;
    if (acc.equals(new Wide(0n, 0x8000000000000000n))) {
      signed = new Wide(0n, 0x8000000000000000n);
    } else {
      if (new Wide(0xffffffffffffffffn, 0x7fffffffffffffffn).isBelow(acc)) throw new ThrownParseIntError(ParseIntError.Overflow);
      signed = acc.neg();
    }
    const fromT = tryFromT_(signed);
    if (fromT === null) throw new ThrownParseIntError(ParseIntError.Overflow);
    return fromT;
  }
  const fromT = tryFromT_2(acc);
  if (fromT === null) throw new ThrownParseIntError(ParseIntError.Overflow);
  return fromT;
}

/**
 * Parse an integer of type `T` from `buf`.
 *
 * `radix` ∈ 2..=36, or `0` to auto-detect from a `0x`/`0o`/`0b` prefix
 * (defaulting to 10). Accepts an optional leading `+`/`-`. Embedded `_`
 * separators are skipped; leading/trailing `_` are rejected. Errors:
 * `Overflow` on range error, `InvalidCharacter` otherwise.
 *
 * Works directly on `&[u8]` so callers never need an intermediate
 * `core::str::from_utf8` round-trip.
 */
export function parseInt_U8(buf: Bytes, radix: u8): u8 {
  if (buf.length === 0) throw new ThrownParseIntError(ParseIntError.InvalidCharacter);
  const x = buf[0];
  let neg: boolean;
  let rest: Bytes;
  if (x === ch("+")) {
    neg = false;
    rest = buf.subarray(1);
  } else if (x === ch("-")) {
    neg = true;
    rest = buf.subarray(1);
  } else {
    neg = false;
    rest = buf;
  }
  const [digits, restAutoRadixRadix] = autoRadix(rest, radix);
  const acc = coreFmtParseWithSign(digits, restAutoRadixRadix);
  if (neg) {
    let signed: Wide;
    if (acc.equals(new Wide(0n, 0x8000000000000000n))) {
      signed = new Wide(0n, 0x8000000000000000n);
    } else {
      if (new Wide(0xffffffffffffffffn, 0x7fffffffffffffffn).isBelow(acc)) throw new ThrownParseIntError(ParseIntError.Overflow);
      signed = acc.neg();
    }
    const x = u8TryFromTryFrom(signed);
    if (x === null) throw new ThrownParseIntError(ParseIntError.Overflow);
    return x;
  }
  const x2 = u8TryFromWide(acc);
  if (x2 === null) throw new ThrownParseIntError(ParseIntError.Overflow);
  return x2;
}

/**
 * `parseInt` without sign
 * handling: a leading `+`/`-` is `InvalidCharacter`. Use when the grammar
 * being parsed forbids signs (semver components, HTTP status codes,
 * content-length, etc.).
 */
export function parseUnsigned<T_>(buf: Bytes, radix: u8, tryFrom: (self: Wide) => T_ | null): T_ {
  const [digits, bufAutoRadixRadix] = autoRadix(buf, radix);
  const acc = coreFmtParseWithSign(digits, bufAutoRadixRadix);
  const x = tryFrom(acc);
  if (x === null) throw new ThrownParseIntError(ParseIntError.Overflow);
  return x;
}

/**
 * `parseInt` without sign
 * handling: a leading `+`/`-` is `InvalidCharacter`. Use when the grammar
 * being parsed forbids signs (semver components, HTTP status codes,
 * content-length, etc.).
 */
export function parseUnsigned_U8(buf: Bytes, radix: u8): u8 {
  const [digits, bufAutoRadixRadix] = autoRadix(buf, radix);
  const acc = coreFmtParseWithSign(digits, bufAutoRadixRadix);
  const x = u8TryFromWide(acc);
  if (x === null) throw new ThrownParseIntError(ParseIntError.Overflow);
  return x;
}

/**
 * Decimal convenience wrapper over
 * `parseInt`. Replaces the ~12 file-local
 * `fn parse_T(s:&[u8])->Option<T>{ parse_int(s,10).ok() }` thin wrappers.
 */
export function parseDecimal<T_>(s: Bytes, tryFromT_: (self: Wide) => T_ | null, tryFromT_2: (self: Wide) => T_ | null): T_ | null {
  "use inline";
  return orNull(() => parseInt<T_>(s, 10, tryFromT_, tryFromT_2), ThrownParseIntError);
}

/**
 * Full-match parse of `s` as an `f64`.
 * Returns `null` on empty input, trailing garbage (`b"1.5x"`), or non-numeric
 * input. Backed by `WTF__parseDouble` (no `&str` round-trip — digits are
 * ASCII, validation is wasted work).
 *
 * `WTF::parseDouble` rejects `inf`/`nan` (JS-number semantics); those are
 * special-cased here.
 */
export function fmtParseF64(s: Bytes): number | null {
  if (s.length === 0) return null;
  const count: Gc<Ref<usize>> = new Ref<usize>(0);
  const res = WTF__parseDouble(s, s.length, new ToRef<usize>(count));
  if (count.value === s.length) return res;
  if (count.value === 0) {
    // WTF__parseDouble doesn't recognise inf/nan; handle them here.
    let neg: boolean;
    const x = s[0];
    let rest: Bytes;
    if (x === ch("-")) {
      neg = true;
      rest = s.subarray(1);
    } else if (x === ch("+")) {
      neg = false;
      rest = s.subarray(1);
    } else {
      neg = false;
      rest = s;
    }
    if (eqlAnyCaseInsensitiveAscii(rest, PARSE_F64_TABLE)) return neg ? floatOf(0xfff0000000000000n) : floatOf(0x7ff0000000000000n);
    if (eqlCaseInsensitiveAsciiCheckLength(rest, letters("nan"))) return floatOf(0x7ff8000000000000n);
    // partial match → trailing garbage
    return null;
  }
  return null;
}

/** The whole of `s` as a finite number of seconds that is not negative: a number, or digits with a unit (`90m`, `3d`, `1.5 hours`, `2 weeks`). */
export function parseSeconds(s: Bytes): number | null {
  const f642 = fmtParseF64(s);
  let seconds: number | null;
  if (f642 !== null) {
    seconds = f642;
  } else {
    const f = (): number | null => {
      let count = 0;
      for (const item of s) {
        let holds: boolean;
        switch (item) {
          case 48:
          case 49:
          case 50:
          case 51:
          case 52:
          case 53:
          case 54:
          case 55:
          case 56:
          case 57:
          case 46:
            holds = true;
            break;
          default:
            holds = false;
        }
        if (!holds) break;
        count++;
      }
      const rest = trimAsciiStart(s.subarray(count));
      let secondsPerUnit: number;
      if (
        (rest.length === 1 && rest[0] === ch("s")) ||
        isText(rest, "sec") ||
        isText(rest, "secs") ||
        isText(rest, "second") ||
        isText(rest, "seconds")
      ) {
        secondsPerUnit = 1;
      } else if (
        (rest.length === 1 && rest[0] === ch("m")) ||
        isText(rest, "min") ||
        isText(rest, "mins") ||
        isText(rest, "minute") ||
        isText(rest, "minutes")
      ) {
        secondsPerUnit = 60;
      } else if (
        (rest.length === 1 && rest[0] === ch("h")) ||
        isText(rest, "hr") ||
        isText(rest, "hrs") ||
        isText(rest, "hour") ||
        isText(rest, "hours")
      ) {
        secondsPerUnit = 3600;
      } else if ((rest.length === 1 && rest[0] === ch("d")) || isText(rest, "day") || isText(rest, "days")) {
        secondsPerUnit = 86400;
      } else if ((rest.length === 1 && rest[0] === ch("w")) || isText(rest, "week") || isText(rest, "weeks")) {
        secondsPerUnit = 604800;
      } else {
        return null;
      }
      const f642 = fmtParseF64(s.subarray(0, count));
      if (f642 === null) return null;
      return f642 * secondsPerUnit;
    };
    seconds = f();
  }
  if (seconds === null) return null;
  return seconds >= 0 && numberIsFinite(+seconds) ? seconds : null;
}

/** The digits of a binary, octal or hexadecimal integer, rounded to the nearest `f64` once, in `toF64`. */
export class RadixInteger implements Value {
  constructor(
    /** As many of the leading digits as fit. */
    readonly leading: u64,
    readonly droppedBits: u32,
    readonly isInexact: boolean,
  ) {}

  withLeading(value: u64): RadixInteger {
    "use inline";
    return new RadixInteger(value, this.droppedBits, this.isInexact);
  }

  withDroppedBits(value: u32): RadixInteger {
    "use inline";
    return new RadixInteger(this.leading, value, this.isInexact);
  }

  withIsInexact(value: boolean): RadixInteger {
    "use inline";
    return new RadixInteger(this.leading, this.droppedBits, value);
  }

  static default(): RadixInteger {
    return new RadixInteger(0n, 0, false);
  }

  /** `bitsPerDigit` is 1, 3 or 4. */
  pushDigit(bitsPerDigit: u32, digit: u32): RadixInteger {
    "use inline";
    let self: RadixInteger = this;
    if (self.leading >> u64((64 - bitsPerDigit) >>> 0) === 0n) {
      self = self.withLeading(wrapU64(self.leading << u64(bitsPerDigit)) | u64(digit));
      return self;
    }
    self = self.withDroppedBits(saturatingAddU32(self.droppedBits, bitsPerDigit));
    self = self.withIsInexact(either(self.isInexact, digit !== 0));
    return self;
  }

  toF64(): number {
    "use inline";
    // The dropped digits only give a power of two and decide a tie: nothing else of them can be seen in 53 bits.
    const scale = numberPowi(+2, this.droppedBits <= 0x7fffffff ? this.droppedBits : 0x7fffffff);
    return Number(this.leading | u64(bitOf(this.isInexact))) * scale;
  }
}

/**
 * The integer whose digits, of `bits` bits each, are `digits`, as the nearest `f64`. `null` if there
 * is no digit, or a byte that is none in that radix.
 */
export function parseDigitsOfBits(digits: Bytes, bits: u32): number | null {
  let integer = RadixInteger.default();
  for (const c of digits) {
    const digit = toDigit(c, (1 << bits) >>> 0);
    if (digit === null) return null;
    integer = integer.pushDigit(bits, digit);
  }
  return digits.length !== 0 ? integer.toF64() : null;
}

/**
 * `Number(text)` of JavaScript, for UTF-8: ECMAScript's `StringToNumber`. NaN if `text` is no number.
 * `JSC.jsToNumber` adds up the digits of `0b` and `0o` in a double, which is not the nearest one
 * from 2^53 on.
 */
export function jsStringToNumber(text: Bytes): number {
  const text2 = trimJsWhitespace(text);
  if (text2.length === 0) return 0;
  const bits =
    text2.length >= 2 && text2[0] === ch("0") && (text2[1] === ch("x") || text2[1] === ch("X"))
      ? 4
      : text2.length >= 2 && text2[0] === ch("0") && (text2[1] === ch("o") || text2[1] === ch("O"))
        ? 3
        : text2.length >= 2 && text2[0] === ch("0") && (text2[1] === ch("b") || text2[1] === ch("B"))
          ? 1
          : 0;
  if (bits !== 0) return parseDigitsOfBits(text2.subarray(2), bits) ?? floatOf(0x7ff8000000000000n);
  let unsigned: Bytes;
  if (text2.length >= 1 && (text2[0] === ch("+") || text2[0] === ch("-"))) {
    const rest = text2.subarray(1);
    unsigned = rest;
  } else {
    unsigned = text2;
  }
  if (isText(unsigned, "Infinity")) {
    if (text2[0] === ch("-")) return floatOf(0xfff0000000000000n);
    return floatOf(0x7ff0000000000000n);
  }
  if (jsDecimalLiteralLen(unsigned) === unsigned.length) return fmtParseF64(text2) ?? floatOf(0x7ff8000000000000n);
  return floatOf(0x7ff8000000000000n);
}

/**
 * The length of the `StrUnsignedDecimalLiteral` of ECMAScript that `text` starts with, `Infinity`
 * apart: what `parseFloat` reads behind the sign. 0: none.
 */
export function jsDecimalLiteralLen(text: Bytes): usize {
  const digits = (from: usize): usize => {
    const all = from <= text.length ? text.subarray(from) : NOTHING;
    let count = 0;
    for (const item of all) {
      if (!isAsciiDigit(item)) break;
      count++;
    }
    return count;
  };
  const whole = digits(0);
  let len: usize = whole;
  let fraction: usize = 0;
  const at = len;
  if (at < text.length && text[at] === ch(".")) {
    fraction = digits(len + 1);
    if (whole + fraction > 0) len += 1 + fraction;
  }
  if (whole + fraction === 0) return 0;
  if (len < text.length && (text[len] === 101 || text[len] === 69)) {
    const at = len + 1;
    const sign = bitOf(at < text.length && (text[at] === 43 || text[at] === 45));
    const exponent = digits(len + 1 + sign);
    if (exponent > 0) len += 1 + sign + exponent;
  }
  return len;
}

/**
 * The index that the property name `name` is for an array of JavaScript, if it is one: the digits of
 * a number below 2^32 - 1 as `String(n)` writes it. `Object.keys` has those first, in ascending
 * order.
 */
export function jsArrayIndex(name: Bytes): u32 | null {
  if (name.length === 0 || name.length > 10 || (name.length > 1 && name[0] === ch("0")) || !name.every(x => isAsciiDigit(x))) return null;
  let sum: u64 = 0n;
  for (const item of name) sum = wrapU64(wrapU64(sum * 10n) + u64((item - ch("0")) & 255));
  return sum <= 0xffffffffn && int(sum) !== 0xffffffff ? int(sum) : null;
}

export function formatLatin1(slice_: Bytes, writer: Formatter): true | null {
  return withSharedTempBuffer(chunk => {
    let slice = slice_;
    for (;;) {
      const i = firstNonAsciiUsize(slice);
      if (i === null) break;
      if (i > 0) {
        if (writeBytes(writer, slice.subarray(0, i)) === null) return null;
        slice = slice.subarray(i);
      }
      const take = Math.min(0x8000, slice.length);
      const result = copyLatin1IntoUtf8(chunk, slice.subarray(0, take));
      if (result.read === 0 || result.written === 0) break;
      if (writeBytes(writer, chunk.subarray(0, result.written)) === null) return null;
      slice = slice.subarray(result.read);
    }
    if (slice.length !== 0) {
      // write the remaining bytes
      if (writeBytes(writer, slice) === null) return null;
    }
    return true;
  });
}

/** Writes `host`, then `:port` unless `host` already carries one or `port` is the scheme default. */
export class HostFormatter implements Value {
  constructor(
    /** `example.com`, `example.com:8080`, `[::1]` or `[::1]:8080`. */
    readonly host: Bytes,
    readonly port: u16 | null,
    readonly isHttps: boolean,
  ) {}

  hostHasPort(): boolean {
    // The colons inside an IPv6 literal's brackets are not a port separator.
    let afterBrackets: Bytes;
    if (this.host.length > 0 && this.host[0] === ch("[")) {
      const index = indexOfCharUsize(this.host, ch("]"));
      afterBrackets = index !== null ? this.host.subarray(index + 1) : this.host;
    } else {
      afterBrackets = this.host;
    }
    return containsChar(afterBrackets, ch(":"));
  }

  fmt(f: Formatter): true | null {
    if (writeBytes(f, this.host) === null) return null;
    if (this.hostHasPort()) return true;
    const isPortOptional = this.port === null || (this.isHttps && this.port === 443) || (!this.isHttps && this.port === 80);
    if (!isPortOptional) {
      f.add(`:${this.port!}`);
    }
    return true;
  }
}

/** Format a string to an ECMAScript identifier. Always allocates/copies. */
export function fmtIdentifier(name: Bytes): FormatValidIdentifier {
  return new FormatValidIdentifier(name);
}

/**
 * Format a string to an ECMAScript identifier.
 * Different implementation than string_mutable because string_mutable may avoid allocating
 * This will always allocate
 */
export class FormatValidIdentifier implements Value {
  constructor(readonly name: Bytes) {}

  fmt(f: Formatter): true | null {
    let iterator = NewCodePointIterator.init(this.name);
    let cursor = ImmutableCursor.default();
    let hasNeededGap: boolean = false;
    let startI: usize = 0;
    const ref = new Ref<ImmutableCursor>(cursor);
    const result = iterator.next(ref);
    cursor = ref.value;
    if (!result) {
      f.add("_");
      return true;
    }
    let needsGap: boolean;
    // Common case: no gap necessary. No allocation necessary.
    needsGap = !string_IsIdentifierStart(cursor.c >>> 0);
    if (!needsGap) {
      // Are there any non-alphanumeric chars at all?
      for (;;) {
        const ref = new Ref<ImmutableCursor>(cursor);
        const result = iterator.next(ref);
        cursor = ref.value;
        if (!result) break;
        if (!string_IsIdentifierContinue(cursor.c >>> 0)) {
          needsGap = true;
          startI = cursor.i;
          break;
        }
      }
    }
    if (needsGap) {
      needsGap = false;
      if (startI > 0) {
        if (writeBytes(f, this.name.subarray(0, startI)) === null) return null;
      } else {
        // the first letter can be a non-identifier start
        // https://github.com/oven-sh/bun/issues/2946
        f.add("_");
      }
      const slice = this.name.subarray(startI);
      iterator = NewCodePointIterator.init(slice);
      cursor = ImmutableCursor.default();
      for (;;) {
        const ref = new Ref<ImmutableCursor>(cursor);
        const result = iterator.next(ref);
        cursor = ref.value;
        if (!result) break;
        // skip the code point, replace it with a single _
        if (string_IsIdentifierContinue(cursor.c >>> 0)) {
          if (needsGap) {
            f.add("_");
            needsGap = false;
            hasNeededGap = true;
          }
          const i = cursor.i;
          if (writeBytes(f, slice.subarray(i, i + cursor.width)) === null) return null;
        } else if (!needsGap) {
          needsGap = true;
        }
      }
      // If it ends with an emoji
      if (needsGap) {
        f.add("_");
        hasNeededGap = true;
      }
      return true;
    }
    return writeBytes(f, this.name);
  }
}

/**
 * Formats a string to be safe to use as a Github Actions workflow-command
 * *property* value (e.g. the `title=` in `::error title=...::`). Unlike
 * `github_action` (which only escapes the message-class metacharacters), this
 * escapes the property-class metacharacters per the actions/toolkit spec:
 * `%`->`%25`, `\r`->`%0D`, `\n`->`%0A`, `:`->`%3A`, `,`->`%2C`.
 * ANSI colour sequences are dropped, matching `github_action`.
 */
function githubActionPropertyWriter(writer: Formatter, self_: Bytes): true | null {
  let start: usize = 0;
  let i: usize = 0;
  while (i < self_.length) {
    const byte = self_[i];
    let skip: usize = 1;
    let replacement: string;
    matched: {
      switch (byte) {
        case ch("%"):
          replacement = "%25";
          break matched;
        case 13:
          replacement = "%0D";
          break matched;
        case 10:
          replacement = "%0A";
          break matched;
        case ch(":"):
          replacement = "%3A";
          break matched;
        case ch(","):
          replacement = "%2C";
          break matched;
        case 27: {
          const at = i + 1;
          if (at < self_.length && self_[at] === ch("[")) {
            skip = 2;
            if (i + 2 < self_.length) {
              const upper = Math.min(i + 5, self_.length);
              const remain = self_.subarray(i + 2, upper);
              const j = indexOfCharUsize(remain, ch("m"));
              if (j !== null) skip += j + 1;
            }
            replacement = "";
            break matched;
          }
          break;
        }
      }
      i++;
      continue;
    }
    if (i > start) {
      if (writeBytes(writer, self_.subarray(start, i)) === null) return null;
    }
    writer.add(replacement);
    i += skip;
    start = i;
  }
  if (start < self_.length) {
    if (writeBytes(writer, self_.subarray(start)) === null) return null;
  }
  return true;
}

class GithubActionPropertyFormatter implements Value {
  constructor(readonly text: Bytes) {}

  fmt(f: Formatter): true | null {
    return githubActionPropertyWriter(f, this.text);
  }
}

export function githubActionProperty(self_: Bytes): GithubActionPropertyFormatter {
  return new GithubActionPropertyFormatter(self_);
}

/** Prints `text` as a terminal hyperlink to `link` (OSC 8). Prints plain `text` if `enabled` is false. */
export class TerminalHyperlink implements Value {
  constructor(
    readonly link: Bytes,
    readonly text: Bytes,
    readonly enabled: boolean,
  ) {}

  static new(link: Bytes, text: Bytes, enabled: boolean): TerminalHyperlink {
    return new TerminalHyperlink(link, text, enabled);
  }

  fmt(f: Formatter): true | null {
    "use inline";
    // OSC8 = ESC ]8;; ; ST = ESC \
    if (this.enabled) {
      f.add(`${ESC}]8;;${asUtf8(this.link)}${ESC}\\${asUtf8(this.text)}${ESC}]8;;${ESC}\\`);
      return true;
    }
    f.add(asUtf8(this.text));
    return true;
  }
}

const ESC: string = "\u001b";

function quotedWriter(writer: Formatter, self_: Bytes): true | null {
  if (containsNewlineOrNonAsciiOrQuote(self_)) return writeJsonString(self_, writer, Encoding.Utf8);
  writer.add('"');
  if (writeBytes(writer, self_) === null) return null;
  writer.add('"');
  return true;
}

export class QuotedFormatter implements Value {
  constructor(readonly text: Bytes) {}

  fmt(f: Formatter): true | null {
    return quotedWriter(f, this.text);
  }

  fmt2(f: Formatter): true | null {
    "use inline";
    return new EscapeControlCharsWriter(new FormatterAsWrite_2(f), false).writeStr(displayed(this));
  }
}

/**
 * snake_case alias of `fmt_java_script`. Several
 * downstream crates spell it `fmtJavascript`.
 */
export function fmtJavascript(text: Bytes, opts: HighlighterOptions): QuickAndDirtyJavaScriptSyntaxHighlighter {
  return new QuickAndDirtyJavaScriptSyntaxHighlighter(text, opts);
}

export class QuickAndDirtyJavaScriptSyntaxHighlighter implements Value {
  constructor(
    readonly text: Bytes,
    readonly opts: HighlighterOptions,
  ) {}

  fmt(writer: Formatter): true | null {
    let text = this.text;
    if (this.opts.checkForUnhighlightedWrite) {
      if (!this.opts.enableColors || text.length > 0x800 || text.length === 0 || !isAllAscii(text)) {
        if (this.opts.redactSensitiveInformation) {
          writer.add(displayed(redactedSource(text)));
          return true;
        }
        writer.add(asUtf8(text));
        return true;
      }
    }
    let prevKeyword: Keyword | null = null;
    let shouldRedactValue: boolean = false;
    outer: while (text.length !== 0) {
      if (isIdentifierStart(text[0])) {
        let i: usize = 1;
        while (i < text.length && isIdentifierContinue(text[i])) i++;
        const keyword = keywordsGet(text.subarray(0, i));
        if (keyword !== null) {
          shouldRedactValue = false;
          if (keyword !== Keyword.As) prevKeyword = keyword as Keyword | null;
          const code = keywordColorCode(keyword);
          writer.add(`\u001b[0m${colorCodeColor(code)}${asUtf8(text.subarray(0, i))}\u001b[0m`);
        } else {
          shouldRedactValue = this.opts.redactSensitiveInformation && redactedKeywordsHas(text.subarray(0, i));
          block: {
            if (prevKeyword !== null) {
              switch (prevKeyword) {
                case Keyword.New:
                  prevKeyword = null;
                  if (i < text.length && text[i] === ch("(")) {
                    writer.add(`\u001b[0m\u001b[1m${asUtf8(text.subarray(0, i))}\u001b[0m`);
                    break block;
                  }
                  break;
                case Keyword.Abstract:
                case Keyword.Namespace:
                case Keyword.Declare:
                case Keyword.Type:
                case Keyword.Interface:
                  writer.add(`\u001b[0m\u001b[1m\u001b[34m${asUtf8(text.subarray(0, i))}\u001b[0m`);
                  prevKeyword = null;
                  break block;
                case Keyword.Import:
                  if (isText(text.subarray(0, i), "from")) {
                    writer.add(`${ANSI_RESET}${colorCodeColor(ColorCode.Magenta)}${asUtf8(text.subarray(0, i))}${ANSI_RESET}`);
                    prevKeyword = null;
                    break block;
                  }
                  break;
              }
            }
            if (writeBytes(writer, text.subarray(0, i)) === null) return null;
          }
        }
        text = text.subarray(i);
      } else {
        if (this.opts.redactSensitiveInformation && shouldRedactValue) {
          while (text.length !== 0 && isAsciiBlank(text[0])) {
            writer.add(utf8Of(text[0]));
            text = text.subarray(1);
          }
          // A redacted keyword followed by nothing but whitespace:
          // the loop above consumed the rest of the input, so there
          // is no value left to redact (`text[0]` below would be out
          // of bounds).
          if (text.length === 0) return true;
          if (text[0] === ch("=") || text[0] === ch(":")) {
            writer.add(utf8Of(text[0]));
            text = text.subarray(1);
            while (text.length !== 0 && isAsciiBlank(text[0])) {
              writer.add(utf8Of(text[0]));
              text = text.subarray(1);
            }
            if (text.length === 0) return true;
          }
        }
        const num = text[0];
        switch (num) {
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
            if (this.opts.redactSensitiveInformation) {
              if (shouldRedactValue) {
                shouldRedactValue = false;
                const end = indexOfCharUsize(text, 10) ?? text.length;
                text = text.subarray(end);
                writer.add("\u001b[0m\u001b[33m***\u001b[0m");
                continue;
              }
              if (startsWithUuid(text)) {
                text = text.subarray(36);
                writer.add(`${ANSI_RESET}\u001b[33m***${ANSI_RESET}`);
                continue;
              }
            }
            prevKeyword = null;
            let i: usize = 1;
            if (text.length > 1 && num === ch("0") && holdsFor(text[1], it => it === 120 || it === 88)) {
              i++;
              while (i < text.length && (isAsciiHexDigit(text[i]) || text[i] === ch("_"))) i++;
            } else {
              for (;;) {
                let holds: boolean = i < text.length;
                if (holds) {
                  switch (text[i]) {
                    case 48:
                    case 49:
                    case 50:
                    case 51:
                    case 52:
                    case 53:
                    case 54:
                    case 55:
                    case 56:
                    case 57:
                    case 46:
                    case 101:
                    case 69:
                    case 120:
                    case 88:
                    case 98:
                    case 66:
                    case 111:
                    case 79:
                    case 95:
                      holds = true;
                      break;
                    default:
                      holds = false;
                  }
                }
                if (!holds) break;
                i++;
              }
            }
            // BigInt suffix
            if (i < text.length && text[i] === ch("n")) i++;
            writer.add(`\u001b[0m\u001b[33m${asUtf8(text.subarray(0, i))}\u001b[0m`);
            text = text.subarray(i);
            break;
          }
          case ch("`"):
          case ch('"'):
          case ch("'"): {
            prevKeyword = null;
            let i: usize = 1;
            while (i < text.length && text[i] !== num) {
              // if we're redacting, no need to syntax highlight contents
              if (!shouldRedactValue && num === ch("`")) {
                if (text[i] === ch("$") && i + 1 < text.length && text[i + 1] === ch("{")) {
                  const curlyStart = i;
                  i += 2;
                  while (i < text.length && text[i] !== ch("}")) {
                    if (i + 1 < text.length && text[i] === ch("\\")) i++;
                    i++;
                  }
                  writer.add(`\u001b[0m\u001b[32m${asUtf8(text.subarray(0, curlyStart))}\u001b[0m`);
                  writer.add("${");
                  let opts = this.opts;
                  opts = opts.withCheckForUnhighlightedWrite(false);
                  const curlyRemain: QuickAndDirtyJavaScriptSyntaxHighlighter = new QuickAndDirtyJavaScriptSyntaxHighlighter(
                    text.subarray(curlyStart + 2, i),
                    opts,
                  );
                  if (curlyRemain.text.length !== 0) {
                    if (curlyRemain.fmt(writer) === null) return null;
                  }
                  if (i < text.length && text[i] === ch("}")) {
                    writer.add("}");
                    i++;
                  }
                  text = text.subarray(i);
                  i = 0;
                  if (text.length !== 0 && text[0] === num) {
                    writer.add("\u001b[0m\u001b[32m`\u001b[0m");
                    text = text.subarray(1);
                    continue outer;
                  }
                  continue;
                }
              }
              if (i + 1 < text.length && text[i] === ch("\\")) i++;
              i++;
            }
            // Include the trailing quote, if any
            i += bitOf(i < text.length);
            if (shouldRedactValue) {
              shouldRedactValue = false;
              if (i > 2 && text[i - 1] === num) {
                const len = i - 2;
                writer.add(`\u001b[0m\u001b[32m${utf8Of(num)}`);
                if (splatByteAll(writer, ch("*"), len) === null) return null;
                writer.add(`${utf8Of(num)}${ANSI_RESET}`);
              } else {
                if (splatByteAll(writer, ch("*"), i) === null) return null;
              }
              text = text.subarray(i);
              continue;
            }
            if (this.opts.redactSensitiveInformation) {
              // `i == 0` happens when a `${...}` interpolation ended
              // exactly at the end of the input: the scan loop above
              // resets `i` to 0 and exits with `text` empty, so there
              // is no quoted content to inspect (`text[1..0]` would
              // be out of range).
              if (i !== 0) {
                let inner: Bytes = text.subarray(1, i);
                if (inner.length !== 0 && inner[inner.length - 1] === num) inner = inner.subarray(0, inner.length - 1);
                if (inner.length !== 0) {
                  if (inner.length === 36 && isUuid(inner)) {
                    writer.add(`${ANSI_RESET}\u001b[32m${utf8Of(num)}`);
                    if (splatByteAll(writer, ch("*"), 36) === null) return null;
                    writer.add(`${utf8Of(num)}${ANSI_RESET}`);
                    text = text.subarray(i);
                    continue;
                  }
                  const npmSecretLen = startsWithNpmSecret(inner);
                  if (npmSecretLen !== 0) {
                    writer.add(`${ANSI_RESET}\u001b[32m${utf8Of(num)}`);
                    if (splatByteAll(writer, ch("*"), npmSecretLen) === null) return null;
                    writer.add(`${utf8Of(num)}${ANSI_RESET}`);
                    text = text.subarray(i);
                    continue;
                  }
                  const urlUserinfo: [usize, usize] | null = findUrlUserinfo(inner);
                  if (urlUserinfo !== null) {
                    const [offset, len] = urlUserinfo;
                    writer.add(`${ANSI_RESET}\u001b[32m${utf8Of(num)}${asUtf8(inner.subarray(0, offset))}`);
                    if (splatByteAll(writer, ch("*"), len) === null) return null;
                    writer.add(`${asUtf8(inner.subarray(offset + len))}${utf8Of(num)}${ANSI_RESET}`);
                    text = text.subarray(i);
                    continue;
                  }
                }
              }
              writer.add(`${ANSI_RESET}\u001b[32m${asUtf8(text.subarray(0, i))}${ANSI_RESET}`);
              text = text.subarray(i);
              continue;
            }
            writer.add(`${ANSI_RESET}\u001b[32m${asUtf8(text.subarray(0, i))}${ANSI_RESET}`);
            text = text.subarray(i);
            break;
          }
          case ch("/"): {
            prevKeyword = null;
            if (shouldRedactValue) {
              shouldRedactValue = false;
              const len = indexOfCharUsize(text, 10) ?? text.length;
              if (splatByteAll(writer, ch("*"), len) === null) return null;
              text = text.subarray(len);
              continue;
            }
            let i: usize = 1;
            // the start of a line comment
            if (i < text.length && text[i] === ch("/")) {
              while (i < text.length && text[i] !== 10) {
                i++;
              }
              const remainToPrint: Bytes = text.subarray(0, i);
              if (i < text.length && text[i] === 10) i++;
              if (i < text.length && text[i] === 13) i++;
              if (this.opts.redactSensitiveInformation) {
                writer.add(`\u001b[0m\u001b[2m${displayed(redactedSource(remainToPrint))}\u001b[0m`);
              } else {
                writer.add(`${ANSI_RESET}\u001b[2m${asUtf8(remainToPrint)}${ANSI_RESET}`);
              }
              text = text.subarray(i);
              continue;
            }
            if (i < text.length && text[i] === ch("*")) {
              i++;
              while (i + 2 < text.length && !isText(text.subarray(i, i + 2), "*/")) {
                i++;
              }
              if (i + 2 < text.length && isText(text.subarray(i, i + 2), "*/")) {
                i += 2;
                if (this.opts.redactSensitiveInformation) {
                  writer.add(`${ANSI_RESET}\u001b[2m${displayed(redactedSource(text.subarray(0, i)))}${ANSI_RESET}`);
                } else {
                  writer.add(`${ANSI_RESET}\u001b[2m${asUtf8(text.subarray(0, i))}${ANSI_RESET}`);
                }
                text = text.subarray(i);
                continue;
              }
              i = 1;
            }
            if (writeBytes(writer, text.subarray(0, i)) === null) return null;
            text = text.subarray(i);
            break;
          }
          case ch("}"):
          case ch("{"):
            // support potentially highlighting "from" in an import statement
            if ((prevKeyword ?? Keyword.Continue) !== Keyword.Import) prevKeyword = null as Keyword | null;
            if (shouldRedactValue) {
              shouldRedactValue = false;
              const len = indexOfCharUsize(text, 10) ?? text.length;
              if (splatByteAll(writer, ch("*"), len) === null) return null;
              text = text.subarray(len);
              continue;
            }
            writer.add(utf8Of(num));
            text = text.subarray(1);
            break;
          case ch("["):
          case ch("]"):
            prevKeyword = null;
            if (shouldRedactValue) {
              shouldRedactValue = false;
              const len = indexOfCharUsize(text, 10) ?? text.length;
              if (splatByteAll(writer, ch("*"), len) === null) return null;
              text = text.subarray(len);
              continue;
            }
            writer.add(utf8Of(num));
            text = text.subarray(1);
            break;
          case ch(";"):
            prevKeyword = null;
            if (shouldRedactValue) {
              shouldRedactValue = false;
              const len = indexOfCharUsize(text, 10) ?? text.length;
              if (splatByteAll(writer, ch("*"), len) === null) return null;
              text = text.subarray(len);
              continue;
            }
            writer.add("\u001b[0m\u001b[2m;\u001b[0m");
            text = text.subarray(1);
            break;
          case ch("."): {
            prevKeyword = null;
            if (shouldRedactValue) {
              shouldRedactValue = false;
              const len = indexOfCharUsize(text, 10) ?? text.length;
              if (splatByteAll(writer, ch("*"), len) === null) return null;
              text = text.subarray(len);
              continue;
            }
            let i: usize = 1;
            if (text.length > 1 && (isIdentifierStart(text[1]) || text[1] === ch("#"))) {
              i = 2;
              while (i < text.length && isIdentifierContinue(text[i])) {
                i++;
              }
              if (i < text.length && text[i] === ch("(")) {
                writer.add(`\u001b[0m\u001b[3m\u001b[1m${asUtf8(text.subarray(0, i))}\u001b[0m`);
                text = text.subarray(i);
                continue;
              }
              i = 1;
            }
            writer.add(utf8Of(text[0]));
            text = text.subarray(1);
            break;
          }
          case ch("<"): {
            if (shouldRedactValue) {
              shouldRedactValue = false;
              const len = indexOfCharUsize(text, 10) ?? text.length;
              if (splatByteAll(writer, ch("*"), len) === null) return null;
              text = text.subarray(len);
              continue;
            }
            let i: usize = 1;
            // JSX
            if (text.length > 1 && text[0] === ch("/")) i = 2;
            prevKeyword = null;
            // The identifier scan's result is intentionally
            // discarded: `i` resets to 1 below, so only the
            // leading `<` (or `</`) is emitted by this arm.
            while (i < text.length && isIdentifierContinue(text[i])) {
              i++;
            }
            i = 1;
            writer.add(`${ANSI_RESET}${asUtf8(text.subarray(0, i))}${ANSI_RESET}`);
            text = text.subarray(i);
            break;
          }
          default:
            if (shouldRedactValue) {
              shouldRedactValue = false;
              const len = indexOfCharUsize(text, 10) ?? text.length;
              if (splatByteAll(writer, ch("*"), len) === null) return null;
              text = text.subarray(len);
              continue;
            }
            writer.add(utf8Of(num));
            text = text.subarray(1);
        }
      }
    }
    return true;
  }
}

export class HighlighterOptions implements Value {
  constructor(
    readonly enableColors: boolean,
    readonly checkForUnhighlightedWrite: boolean,
    readonly redactSensitiveInformation: boolean,
  ) {}

  withCheckForUnhighlightedWrite(value: boolean): HighlighterOptions {
    "use inline";
    return new HighlighterOptions(this.enableColors, value, this.redactSensitiveInformation);
  }
}

const enum ColorCode {
  Magenta,
  Blue,
  Orange,
  Red,
  Pink,
}

function colorCodeColor(self: ColorCode): string {
  switch (self) {
    case ColorCode.Magenta:
      return "\u001b[35m";
    case ColorCode.Blue:
      return "\u001b[34m";
    case ColorCode.Orange:
      return "\u001b[33m";
    case ColorCode.Red:
      return "\u001b[31m";
    default:
      // light pink
      return "\u001b[38;5;206m";
  }
}

const enum Keyword {
  Abstract,
  As,
  Async,
  Await,
  Case,
  Catch,
  Class,
  Const,
  Continue,
  Debugger,
  Default,
  Delete,
  Do,
  Else,
  Enum,
  Export,
  Extends,
  False,
  Finally,
  For,
  Function,
  If,
  Implements,
  Import,
  In,
  Instanceof,
  Interface,
  Let,
  New,
  Null,
  Package,
  Private,
  Protected,
  Public,
  Return,
  Static,
  Super,
  Switch,
  This,
  Throw,
  Break,
  True,
  Try,
  Type,
  Typeof,
  Var,
  Void,
  While,
  With,
  Yield,
  String,
  Number,
  Boolean,
  Symbol,
  Any,
  Object,
  Unknown,
  Never,
  Namespace,
  Declare,
  Readonly,
  Undefined,
}

function keywordColorCode(self: Keyword): ColorCode {
  return COLOR_CODE_TABLE[self];
}

function keywordsGet(s: Bytes): Keyword | null {
  return __ComptimeStringMapKEYWORDSGet(s);
}

function redactedKeywordsHas(s: Bytes): boolean {
  "use inline";
  if (
    isText(s, "_auth") ||
    isText(s, "_authToken") ||
    isText(s, "token") ||
    isText(s, "_password") ||
    isText(s, "password") ||
    isText(s, "email")
  )
    return true;
  return false;
}

export function quote(self_: Bytes): QuotedFormatter {
  return new QuotedFormatter(self_);
}

export function enumTagListFormatterFmt(f: Formatter): true | null {
  "use inline";
  // PERF: could be precomputed as a single &'static str.
  const names = loaderVARIANTS();
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    f.add(`\n-  ${name}`);
  }
  return true;
}

/**
 * Number of bytes the formatted args would produce.
 *
 * `fmt::Arguments` drives a `fmt::Write` impl that only sums `s.len()`.
 * No allocation, no UTF-8 validation beyond what the formatter already did.
 */
export function count(args: string): usize {
  "use inline";
  // Implementation sunk to T0 so `bun_alloc` (which sits below `bun_core`)
  // can share it; this stays as the canonical higher-tier entry point so
  // existing `bun_core::fmt::count` / `bun_fmt::count` callers are unchanged.
  return fmtCount(args);
}

/**
 * Decimal digit count of an unsigned 64-bit integer — i.e. the byte length
 * of its default `{}` rendering (`0 → 1`).
 *
 * Values < 2³² use Lemire's branchless table
 * (<https://lemire.me/blog/2021/06/03/computing-the-number-of-digits-of-an-integer-even-faster/>);
 * the rare ≥ 2³² tail falls back to a `/= 10` loop so the full `u64` range is
 * covered (the old `fast_digit_count` panicked on table OOB there).
 */
function digitCountU64(x: u64): usize {
  "use inline";
  if (x === 0n) return 1;
  if (x < 0x100000000n) {
    const log = 63 - clz64(x);
    return int(wrapU64(x + TABLE_AT_HAND[log]) >> 32n);
  }
  let x2 = x;
  let d: usize = 0;
  while (x2 > 0n) {
    d++;
    x2 /= 10n;
  }
  return d;
}

/**
 * Decimal digit count of a signed 64-bit integer, including the leading `-`
 * for negatives. Handles `i64::MIN` via `unsigned_abs`.
 */
function digitCountI64(n: i64): usize {
  "use inline";
  return bitOf(n < 0n) + digitCountU64(unsignedAbsI64(n));
}

export function u32DigitCount(self: u32): usize {
  "use inline";
  return digitCountU64(u64(self));
}

export function u64DigitCount(self: u64): usize {
  "use inline";
  return digitCountU64(self);
}

export function usizeDigitCount(self: usize): usize {
  "use inline";
  return digitCountU64(u64(self));
}

export function i32DigitCount(self: i32): usize {
  "use inline";
  return digitCountI64(i64(self));
}

export function i64DigitCount(self: i64): usize {
  "use inline";
  return digitCountI64(self);
}

export class SizeFormatter implements Value {
  constructor(
    readonly value: usize,
    readonly opts: boolean,
  ) {}

  fmt(f: Formatter): true | null {
    const value = this.value;
    if (value === 0) {
      if (this.opts) {
        f.add("0 KB");
        return true;
      }
      f.add("0KB");
      return true;
    }
    if (value < 0x200) {
      f.add(`${this.value}`);
      if (this.opts) {
        f.add(" bytes");
        return true;
      }
      f.add(utf8Of(ch("B")));
      return true;
    }
    const log = (63 - clz64(u64(value))) >>> 0;
    // integer log2(1000) == 9
    const magnitude = Math.min(Math.trunc(log / 9), MAGS_SI.length - 1);
    const newValue: number = value / numberPowf(+1000, +magnitude);
    const suffix = MAGS_SI[magnitude];
    if (suffix === ch(" ")) {
      if (this.opts) {
        const how = Formatter.with(1879048224, null, 2);
        f.add(`${how.number(shownFloat64(newValue / 1000, how.precision))} KB`);
      } else {
        const how = Formatter.with(1879048224, null, 2);
        f.add(`${how.number(shownFloat64(newValue / 1000, how.precision))}KB`);
      }
      return true;
    }
    const precision = numberAbs(+(newValue - Math.trunc(+newValue))) <= 0.1 ? 1 : 2;
    const how = Formatter.with(1879048224, null, precision);
    f.add(how.number(shownFloat64(newValue, how.precision)));
    if (this.opts) {
      f.add(` ${utf8Of(suffix)}B`);
      return true;
    }
    f.add(`${utf8Of(suffix)}B`);
    return true;
  }
}

export function sizeFormatterOptionsDefault(): boolean {
  return true;
}

const MAGS_SI: Bytes = bytesOf(" KMGTPEZY");

export function size(bytes: usize, opts: boolean): SizeFormatter {
  return new SizeFormatter(bytes, opts);
}

/**
 * Short-name alias of `size(.., default)` for `{B}`-style formatting.
 * Downstream: `bun_fmt::bytes(rss)`.
 */
export function bytes(n: usize): SizeFormatter {
  return new SizeFormatter(n, sizeFormatterOptionsDefault());
}

/**
 * Lowercase hex encode into `out` (must be `2 * input.len()`). Used by
 * Bun's hash printers.
 */
export function bytesToHexLower(input: Bytes, out: Bytes): usize {
  "use inline";
  for (let i = 0; i < input.length; i++) {
    const b = input[i];
    out[i * 2] = LOWER_HEX_TABLE_AT_HAND[b >> 4];
    out[i * 2 + 1] = LOWER_HEX_TABLE_AT_HAND[b & 15];
  }
  return input.length * 2;
}

/** Allocating lowercase hex encode. Returns a `String` (output is always ASCII). */
export function bytesToHexLowerString(input: Bytes): string {
  const out = pinned(Buf.filled(input.length * 2, 0));
  bytesToHexLower(input, out.bytes());
  return latin1(out.bytes());
}

/** Sentinel returned by [`HEX_DECODE_TABLE`] for non-hex-digit bytes. */
export const HEX_INVALID: u8 = 255;

/**
 * 256-entry ASCII-hex-digit → nibble (0..=15) lookup. Non-hex bytes map to
 * [`HEX_INVALID`]. Decode-side counterpart of [`LOWER_HEX_TABLE`] /
 * [`UPPER_HEX_TABLE`].
 */
export const HEX_DECODE_TABLE: Bytes = kept(FF_FF_FF);

/**
 * Decode a single ASCII hex digit (`0-9`, `a-f`, `A-F`) to its nibble value `0..=15`.
 *
 * Returns `None` for any other byte. Callers needing a wider int cast with `as u16/u32`
 * or `.map(u32::from)`; callers needing `Result` use `.ok_or(..)`; callers with a
 * pre-validated byte use `.unwrap()`.
 */
export function hexDigitValue(b: u8): u8 | null {
  switch (b) {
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
      return (b - ch("0")) & 255;
    case ch("a"):
    case ch("b"):
    case ch("c"):
    case ch("d"):
    case ch("e"):
    case ch("f"):
      return (((b - ch("a")) & 255) + 10) & 255;
    case ch("A"):
    case ch("B"):
    case ch("C"):
    case ch("D"):
    case ch("E"):
    case ch("F"):
      return (((b - ch("A")) & 255) + 10) & 255;
    default:
      return null;
  }
}

/**
 * Widened wrapper over [`hex_digit_value`] for callers holding a decoded code
 * point (`u32`, or `i32` bit-cast via `as u32`). Any value outside `0..=0xFF`
 * — including a `-1i32 as u32` EOF sentinel — falls through to `None`.
 *
 * Returns the nibble `0..=15`; callers cast to their accumulator width.
 */
export function hexDigitValueU32(c: u32): u8 | null {
  "use inline";
  if (c <= 255) return hexDigitValue(c & 255);
  return null;
}

/**
 * Decode two ASCII hex digits into a single byte: `(hi << 4) | lo`.
 *
 * Returns `None` if either byte is not `[0-9a-fA-F]`. Callers adapt the
 * error channel exactly as for [`hex_digit_value`]: `.ok_or(..)?` for
 * `Result`, `.unwrap()` when pre-validated, `?` in `Option` context.
 */
export function hexPairValue(hi: u8, lo: u8): u8 | null {
  "use inline";
  const h = hexDigitValue(hi);
  const l = hexDigitValue(lo);
  if (h !== null && l !== null) return ((h << 4) & 255) | l;
  return null;
}

/**
 * Parse exactly 4 ASCII hex digits from `input[..4]` into a `u16`.
 *
 * Returns `None` if `input.len() < 4` or any of the first 4 bytes is not
 * `[0-9A-Fa-f]`. Non-consuming — caller advances its cursor by 4 on `Some`.
 *
 * This is the `\uHHHH` primitive for JSON/JS string-escape parsing. Surrogate
 * handling (WTF-8 pass-through vs U+FFFD replace, consume-both vs leave-trail
 * on a non-trail second unit) is intentionally **not** baked in: callers
 * compose this with [`crate::strings::u16_is_lead`] /
 * [`crate::strings::decode_surrogate_pair`] and apply their own policy, per
 * the `strings` module note on caller-specific surrogate policy.
 */
export function parseHex4(input: Bytes): u16 | null {
  if (input.length < 4) return null;
  const hi = hexPairValue(input[0], input[1]);
  const lo = hexPairValue(input[2], input[3]);
  if (hi !== null && lo !== null) return (hi << 8) | lo;
  return null;
}

/**
 * Consume a run of ASCII hex digits from the front of `input`, accumulating
 * into a `u32` and stopping at the first non-hex byte, end of slice, or after
 * `max_digits` (whichever comes first).
 *
 * Returns `(value, digits_consumed)`. With `max_digits <= 8` the accumulator
 * cannot overflow `u32`; callers passing larger caps are responsible for
 * validating the digit count themselves.
 *
 * This is the *prefix* primitive — it never fails. Callers needing exact-N
 * semantics (e.g. `\uHHHH`) check `digits_consumed == N` afterward; callers
 * needing a narrower result cast (`value as u8`, `value as i32`).
 */
export function parseHexPrefix(input: Bytes, maxDigits: usize): [u32, usize] {
  "use inline";
  let value: u32 = 0;
  let n: usize = 0;
  while (n < maxDigits && n < input.length) {
    const d = hexDigitValue(input[n]);
    if (d !== null) {
      value = ((value << 4) | d) >>> 0;
      n++;
    } else {
      break;
    }
  }
  return [value, n];
}

/** Pairwise hex-decode of exactly 16 chars, then `from_ne_bytes`: `"0100000000000000"` is 1 on little-endian. */
export function parseHexToU64(slice: Bytes): u64 | null {
  const length = slice.length;
  const count = Math.trunc(length / 2);
  if (slice.subarray(length - (length % 2)).length !== 0) return null;
  if (count !== 8) return null;
  const bytes = zeros(8);
  const count2 = Math.min(8, count);
  for (let i = 0; i < count2; i++) {
    const [hi, lo] = slice.subarray(i * 2, (i + 1) * 2);
    const pairValue = hexPairValue(hi, lo);
    if (pairValue === null) return null;
    bytes[i] = pairValue;
  }
  return load64(bytes, 0);
}

/**
 * Map the low 4 bits of `n` to a lowercase ASCII hex digit (`0-9`, `a-f`).
 * High bits are masked, so any `u8` is accepted.
 */
export function hexCharLower(n: u8): u8 {
  return LOWER_HEX_TABLE_AT_HAND[n & 15];
}

/**
 * Encode a single byte as two lowercase ASCII hex digits `[hi, lo]`.
 * For contiguous full-slice output prefer [`bytes_to_hex_lower`].
 */
export function hexByteLower(b: u8): Bytes {
  "use inline";
  return twoBytes(LOWER_HEX_TABLE_AT_HAND[b >> 4], LOWER_HEX_TABLE_AT_HAND[b & 15]);
}

/**
 * Encode a single byte as two UPPERCASE ASCII hex digits `[hi, lo]`.
 * Used by percent-encoders (RFC 3986 mandates uppercase).
 */
export function hexByteUpper(b: u8): Bytes {
  "use inline";
  return twoBytes(UPPER_HEX_TABLE_AT_HAND[b >> 4], UPPER_HEX_TABLE_AT_HAND[b & 15]);
}

export function hex2Upper(b: u8): Bytes {
  return hexByteUpper(b);
}

export function hex2Lower(b: u8): Bytes {
  return hexByteLower(b);
}

export function hex4Upper(v: u16): Bytes {
  return hexU16(v);
}

/** Four hex nibbles for a `u16` (`\\uXXXX`). `LOWER == false` → uppercase. */
function hexU16(v: u16): Bytes {
  "use inline";
  const t = UPPER_HEX_TABLE;
  return fourBytes(t[(v >> 12) & 15], t[(v >> 8) & 15], t[(v >> 4) & 15], t[v & 15]);
}

class HexIntFormatter implements Value {
  constructor(readonly value: u64) {}

  static getOutBuf<LOWER_ extends Exact<boolean>>(value: u64, lower: LOWER_): Bytes {
    const table = lower ? LOWER_HEX_TABLE : UPPER_HEX_TABLE;
    const buf = zeros(16);
    for (let i = 0; i < 16; i++) {
      // value relative to the current nibble
      const shift = (16 - i - 1) * 4;
      buf[i] = table[int((value >> u64(shift)) & 255n) & 15];
    }
    return kept(buf);
  }

  fmt(f: Formatter): true | null {
    "use inline";
    const buf = HexIntFormatter.getOutBuf(this.value, true);
    return writeBytes(f, buf);
  }
}

export function hexIntLower(value: u64): HexIntFormatter {
  return new HexIntFormatter(value);
}

/**
 * `{:0N x}` / `{:0N X}` — zero-padded fixed-width hex of a u64 into a stack
 * buffer. Thin alias over [`HexIntFormatter::get_out_buf`] for callers that
 * want bytes, not a `Display` adapter.
 */
export function u64HexFixed<LOWER_ extends Exact<boolean>>(v: u64, lower: LOWER_): Bytes {
  return HexIntFormatter.getOutBuf(v, lower);
}

/**
 * `{:x}` — variable-width lower-hex of a u64 (no leading zeros; `0` → `"0"`),
 * written into the tail of `buf` and returned as a slice borrow.
 */
export function u64HexVarLower(buf: Bytes, n: u64): Bytes {
  "use inline";
  let i: usize = 16;
  for (;;) {
    i--;
    buf[i] = LOWER_HEX_TABLE_AT_HAND[int(n & 15n)];
    n >>= 4n;
    if (n === 0n) break;
  }
  return buf.subarray(i, 16);
}

/**
 * Equivalent to `{d:.<precision>}` but trims trailing zeros
 * if decimal part is less than `precision` digits.
 */
class TrimmedPrecisionFormatter implements Value {
  constructor(readonly num: number) {}

  fmt(f: Formatter): true | null {
    const scale = numberPowi(+10, 6);
    const num: number = numberRound(+(this.num * scale)) / scale;
    const whole = Math.trunc(+num);
    f.add(shownFloat64(whole, null));
    const rem: number = num - whole;
    if (rem !== 0) {
      // buf size = "0." + PRECISION digits
      // Const-generic array length arithmetic is unstable, so use a small
      // fixed upper bound and const-assert it suffices.
      const buf = zeros(32);
      const cursor = pinned(new CursorCursor(buf, 0));
      const how = Formatter.with(1879048224, null, 6);
      cursor.writeAll(bytesOf(how.number(shownFloat64(rem, how.precision))))!;
      const written = usizeOf(u64(cursor.at));
      const formatted = buf.subarray(2, written);
      const trimmed = trimRight(formatted, letters("0"));
      f.add(`.${asUtf8(trimmed)}`);
    }
    return true;
  }
}

export function trimmedPrecision(value: number): TrimmedPrecisionFormatter {
  return new TrimmedPrecisionFormatter(value);
}

class FormatDurationData implements Value {
  constructor(
    readonly ns: u64,
    readonly negative: boolean,
  ) {}

  fmt(f: Formatter): true | null {
    return formatDurationOneDecimal(this, f);
  }
}

/** Format a duration, printing one decimal place instead of three. */
function formatDurationOneDecimal(data: FormatDurationData, writer: Formatter): true | null {
  // worst case: "-XXXyXXwXXdXXhXXmXX.XXXs".len = 24
  const buf = zeros(24);
  let pos: usize = 0;
  if (data.negative) {
    storeLatin1(buf, pos, "-");
    pos++;
  }
  let nsRemaining = data.ns;
  for (const [unitNs, sep] of FORMAT_DURATION_ONE_DECIMAL_TABLE) {
    if (nsRemaining >= unitNs) {
      const units: u64 = nsRemaining / unitNs;
      const cursor = pinned(new CursorCursor(buf.subarray(pos, 24), 0));
      cursor.writeAll(bytesOf(`${units}`))!;
      pos += usizeOf(u64(cursor.at));
      const s = oneByte(sep);
      buf.set(s, pos);
      pos += s.length;
      nsRemaining = wrapU64(nsRemaining - wrapU64(units * unitNs));
      if (nsRemaining === 0n) return writeBytes(writer, buf.subarray(0, pos));
    }
  }
  for (const [unitNs, sep] of FORMAT_DURATION_ONE_DECIMAL_TABLE_2) {
    const kunits: u64 = wrapU64(nsRemaining * 1000n) / unitNs;
    if (kunits >= 1000n) {
      const cursor = pinned(new CursorCursor(buf.subarray(pos, 24), 0));
      cursor.writeAll(bytesOf(`${kunits / 1000n}`))!;
      pos += usizeOf(u64(cursor.at));
      const frac: u64 = (kunits % 1000n) / 100n;
      if (frac > 0n) {
        const decimalBuf = twoBytes(ch("."), (ch("0") + int(frac)) & 255);
        buf.set(decimalBuf, pos);
        pos += decimalBuf.length;
      }
      buf.set(sep, pos);
      pos += sep.length;
      return writeBytes(writer, buf.subarray(0, pos));
    }
  }
  const cursor = pinned(new CursorCursor(buf.subarray(pos, 24), 0));
  cursor.writeAll(bytesOf(`${nsRemaining}`))!;
  pos += usizeOf(u64(cursor.at));
  storeLatin1(buf, pos, "ns");
  pos += 2;
  return writeBytes(writer, buf.subarray(0, pos));
}

export function fmtDurationOneDecimal(ns: u64): FormatDurationData {
  return new FormatDurationData(ns, false);
}

/**
 * Which connection-level timeout fired. Drives the message template in
 * [`fmt_conn_timeout`]; shared by the Postgres and MySQL backends.
 */
export const enum ConnTimeoutKind {
  Idle,
  Connection,
  MaxLifetime,
}

/**
 * Render the canonical SQL connection-timeout error message.
 *
 * `ms` is converted to nanoseconds with a saturating multiply and rendered
 * through [`fmt_duration_one_decimal`]. `suffix` is
 * appended verbatim — used for the per-status `(sent startup message…)` /
 * `(during authentication)` tails.
 */
export function fmtConnTimeout(kind: ConnTimeoutKind, ms: u32, suffix: string): F {
  return new F(kind, ms, suffix);
}

class F implements Value {
  constructor(
    readonly first: ConnTimeoutKind,
    readonly second: u32,
    readonly third: string,
  ) {}

  fmt(f2: Formatter): true | null {
    const x = this.first;
    let prefix: string;
    switch (x) {
      case ConnTimeoutKind.Idle:
        prefix = "Idle timeout reached after ";
        break;
      case ConnTimeoutKind.Connection:
        prefix = "Connection timeout after ";
        break;
      default:
        prefix = "Max lifetime timeout reached after ";
        break;
    }
    f2.add(prefix);
    if (fmtDurationOneDecimal(saturatingMulU64(u64(this.second), 0xf4240n)).fmt(f2) === null) return null;
    f2.add(this.third);
    return true;
  }
}

export function fmtSlice(data: Lasting<Bytes[]>, delim: string): FormatSlice {
  return new FormatSlice(data, delim);
}

class FormatSlice implements Value {
  constructor(
    readonly slice: Lasting<Bytes[]>,
    readonly delim: string,
  ) {}

  fmt(f: Formatter): true | null {
    if (this.slice.length === 0) return true;
    if (writeBytes(f, this.slice[0]) === null) return null;
    const all: Lasting<Bytes[]> = this.slice;
    for (let i = 1; i < all.length; i++) {
      const bytes = all[i];
      if (this.delim !== "") f.add(this.delim);
      if (writeBytes(f, bytes) === null) return null;
    }
    return true;
  }
}

/** Uses WebKit's double formatter */
export function double(number: number): FormatDouble {
  return new FormatDouble(number);
}

export class FormatDouble implements Value {
  constructor(readonly number: number) {}

  static dtoa(buf: Bytes, number: number): Bytes {
    "use inline";
    const len = storeNumber(buf, number);
    return buf.subarray(0, len);
  }

  static dtoaWithNegativeZero(buf: Bytes, number: number): Bytes {
    "use inline";
    if (number === 0 && numberIsSignNegative(+number)) return letters("-0");
    const len = storeNumber(buf, number);
    return buf.subarray(0, len);
  }

  /** `number.toFixed(fraction_digits)`. More than 100 digits are 100. */
  static toFixed(buf: Bytes, number: number, fractionDigits: u32): Bytes {
    // "If x ≥ 10^21, then let m be ToString(x)", and so for what is not finite.
    if (!rawEquals(number, number) || numberAbs(+number) >= 1e21) return FormatDouble.dtoa(buf, number);
    const len = storeText(buf, (+number).toFixed(Math.min(fractionDigits, 100)));
    return buf.subarray(0, len);
  }

  /** `number.toPrecision(precision)`, for a precision from 1 to 100. */
  static toPrecision(buf: Bytes, number: number, precision: u32): Bytes {
    if (!numberIsFinite(+number)) return FormatDouble.dtoa(buf, number);
    const len = storeText(buf, (+number).toPrecision(Math.min(Math.max(precision, 1), 100)));
    return buf.subarray(0, len);
  }

  /**
   * `number.toExponential(fraction_digits)`. `None`: as many digits as it takes. More than 100
   * are 100.
   */
  static toExponential(buf: Bytes, number: number, fractionDigits: u32 | null): Bytes {
    if (!numberIsFinite(+number)) return FormatDouble.dtoa(buf, number);
    const digits = fractionDigits !== null ? Math.min(fractionDigits, 100) : -1;
    const len = storeText(buf, digits < 0 ? (+number).toExponential() : (+number).toExponential(digits));
    return buf.subarray(0, len);
  }

  fmt(f: Formatter): true | null {
    "use inline";
    const buf = zeros(124);
    const slice = FormatDouble.dtoa(buf, this.number);
    return writeBytes(f, slice);
  }
}

/**
 * Format `n` as base-10 ASCII into `buf` and return the digits (with leading
 * `-` for negatives) as `&[u8]`. `core::fmt`-free; no `Formatter` vtable.
 */
export function itoa<T_>(n: T_): Bytes {
  return bytesOf(String(n));
}

/**
 * If `val` is exactly `10^e` for `e` in `4..=9`, return `Some(e)`; else `None`.
 *
 * Used by `js_printer`'s non-negative-integer fast path to emit the
 * minified-JS forms `1e4`..`1e9` (which are shorter than the full digit
 * expansion). `e ≤ 3` is not shorter; `e ≥ 10` exceeds `u32::MAX` and is
 * handled by the printer's f64 path.
 */
export function pow10Exp1e4To1e9(val: u64): u8 | null {
  "use inline";
  switch (val) {
    case 10000n:
      return 4;
    case 0x186a0n:
      return 5;
    case 0xf4240n:
      return 6;
    case 0x989680n:
      return 7;
    case 0x5f5e100n:
      return 8;
    case 0x3b9aca00n:
      return 9;
    default:
      return null;
  }
}

/**
 * Format `value`
 * into `buf` as base-10 ASCII and return the number of bytes written.
 * Panics if `buf` is too small — callers size the buffer by the type's max
 * digit count. Use [`itoa`] directly when you can own a fresh [`ItoaBuf`];
 * this exists for offset-writes into a larger caller buffer.
 */
export function printInt<T_>(buf: Bytes, value: T_): usize {
  "use inline";
  const s = bytesOf(String(value));
  buf.set(s);
  return s.length;
}

/**
 * [`print_int`] returning the written sub-slice of `buf`.
 * Use this when the caller wants the bytes; use [`print_int`] directly when
 * writing at an offset and only the byte-count is needed.
 */
export function intAsBytes(buf: Bytes, value: u64): Bytes {
  "use inline";
  const n = printInt(buf, value);
  return buf.subarray(0, n);
}

/**
 * [`print_int`] returning the written sub-slice of `buf`.
 * Use this when the caller wants the bytes; use [`print_int`] directly when
 * writing at an offset and only the byte-count is needed.
 */
export function intAsBytes_Usize(buf: Bytes, value: usize): Bytes {
  "use inline";
  const n = printInt<usize>(buf, value);
  return buf.subarray(0, n);
}

/**
 * NUL-terminated decimal `u64` → ASCII into a caller-owned scratch buffer,
 * returning a [`ZStr`](crate::ZStr) borrowing the head of `buf`.
 *
 * Used when handing an integer to a C API that wants a `*const c_char`
 * service/port string (e.g. `getaddrinfo`). 21 bytes
 * covers `u64::MAX` (20 digits) + NUL; `u16`/`u32` callers widen via `as u64`.
 */
export function itoaZ(buf: Bytes, n: u64): Bytes {
  "use inline";
  const s = bytesOf(String(n));
  buf.set(s);
  return zStrNulTerminate(buf, s.length);
}

export function nullableFallback(value: u64 | null, nullFallback: Bytes): NullableFallback {
  return new NullableFallback(value, nullFallback);
}

class NullableFallback implements Value {
  constructor(
    readonly value: u64 | null,
    readonly nullFallback: Bytes,
  ) {}

  fmt(f: Formatter): true | null {
    "use inline";
    const value = this.value;
    if (value !== null) {
      f.add(`${value}`);
      return true;
    }
    return writeBytes(f, this.nullFallback);
  }
}

export function escapePowershellFmt(self: Bytes, f: Formatter): true | null {
  return escapePowershellImpl(self, f);
}

function escapePowershellImpl(str: Bytes, writer: Formatter): true | null {
  let remain = str;
  for (;;) {
    const i = indexOfAny(remain, letters('"`$'));
    if (i === null) break;
    if (writeBytes(writer, remain.subarray(0, i)) === null) return null;
    writer.add("`");
    writer.add(utf8Of(remain[i]));
    remain = remain.subarray(i + 1);
  }
  return writeBytes(writer, remain);
}

/** Invalid UTF-8 renders as U+FFFD. */
export function escapeControlChars(text: Bytes): Bytes {
  return text;
}

export function escapeControlCharsMultiline(text: Bytes): Bytes {
  return text;
}

export function escapeControlCharsFmt_BStr(self: Bytes, f: Formatter): true | null {
  "use inline";
  return new EscapeControlCharsWriter(new FormatterAsWrite_2(f), false).writeStr(`${asUtf8(self)}`);
}

export function escapeControlCharsFmt<T_>(
  self: T_,
  f: Formatter,
  fmt: (errorFailure: T_, formatter: Formatter) => true | null,
): true | null {
  "use inline";
  return new EscapeControlCharsWriter(new FormatterAsWrite_2(f), false).writeStr(`${formatted(f => fmt(self, f))}`);
}

export function escapeControlCharsFmt_RedactedBStr(self: Bytes, f: Formatter): true | null {
  return new EscapeControlCharsWriter(new FormatterAsWrite_2(f), false).writeStr(`${formatted(f => redactedFmt_BStr(self, f))}`);
}

export function escapeControlCharsMultilineFmt(self: Bytes, f: Formatter): true | null {
  "use inline";
  return new EscapeControlCharsWriter(new FormatterAsWrite_2(f), true).writeStr(`${asUtf8(self)}`);
}

export function escapeControlCharsMultilineFmt_RedactedBStr(self: Bytes, f: Formatter): true | null {
  return new EscapeControlCharsWriter(new FormatterAsWrite_2(f), true).writeStr(`${formatted(f => redactedFmt_BStr(self, f))}`);
}

/** `.1`: keep `\t`, `\n`, `\r\n`. */
export class EscapeControlCharsWriter implements Value {
  constructor(
    public first: Write,
    public second: boolean,
  ) {}

  /**
   * `Raw` and `write_bytes` pass unvalidated bytes as a `str`, so `s` is validated here before
   * it is decoded. Invalid UTF-8 is written as U+FFFD.
   */
  writeStr(this: Pinned<EscapeControlCharsWriter>, s: string): true | null {
    const iterator = pinned(new Utf8Chunks(bytesOf(s)));
    let found: boolean = true;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const f = (chunk: Utf8Chunk): true | null => {
        if (this.writeValid(latin1(chunk.valid)) === null) return null;
        if (chunk.invalid.length === 0) return true;
        return this.first.writeChar(65533);
      };
      if (f(next) === null) {
        found = false;
        break;
      }
    }
    return found ? true : null;
  }

  writeValid(this: Pinned<EscapeControlCharsWriter>, s: string): true | null {
    const self = this;
    const sBytes = bytesOf(s);
    const f = self.first;
    let start: usize = 0;
    let next: usize = 0;
    // Stops at C0, DEL and the first byte of a non-ASCII character; also at `\` and `"`, which pass.
    for (;;) {
      const clean = indexOfNeedsEscapeForJavaScriptString(sBytes.subarray(next), ch('"'));
      if (clean === null) break;
      const i = next + clean;
      const text: string = s.slice(i);
      const chars = new Pulled<u32>(
        [],
        (function* (): Generator<u32> {
          for (let next: usize = 0; next < text.length;) {
            const found = charIn(text, next);
            next = next + found[1];
            yield found[0];
          }
        })(),
      );
      const c: u32 | null = chars.has() ? chars.take() : null;
      if (c === null) break;
      next = i + lenUtf8Char(c);
      matched: {
        switch (c) {
          case 9:
          case 10:
            if (self.second) continue;
            break matched;
          case 13:
            if (self.second && (chars.has() ? chars.take() : null) === 10) continue;
            break matched;
        }
        if (c <= 31 || c === 127 || (c >= 128 && c <= 159)) {
          break matched;
        }
        switch (c) {
          case 8232:
          case 8233:
          case 8234:
          case 8235:
          case 8236:
          case 8237:
          case 8238:
          case 8294:
          case 8295:
          case 8296:
          case 8297:
            break matched;
        }
        continue;
      }
      if (f.writeStr(s.slice(start, i)) === null) return null;
      matched2: {
        switch (c) {
          case 10:
            if (f.writeStr("\\n") === null) return null;
            break matched2;
          case 13:
            if (f.writeStr("\\r") === null) return null;
            break matched2;
          case 9:
            if (f.writeStr("\\t") === null) return null;
            break matched2;
        }
        if (isAsciiCode(c)) {
          const how = Formatter.with(1761607712, 2, null);
          if (f.writeStr(`\\x${how.number(c.toString(16), "0x")}`) === null) return null;
          break matched2;
        }
        const how = Formatter.with(1761607712, 4, null);
        if (f.writeStr(`\\u${how.number(c.toString(16), "0x")}`) === null) return null;
      }
      start = next;
    }
    return f.writeStr(s.slice(start));
  }
}

function f64WriteReceived(self: number, f: Formatter): true | null {
  f.add(` Received ${displayed(double(self))}`);
  return true;
}

export function f64TypeName(): string {
  return "f64";
}

function i64WriteReceived(self: i64, f: Formatter): true | null {
  "use inline";
  f.add(` Received ${self}`);
  return true;
}

export function i64TypeName(): string {
  return "i64";
}

function u8sWriteReceived(self: Bytes, f: Formatter): true | null {
  "use inline";
  f.add(` Received ${asUtf8(self)}`);
  return true;
}

export function u8sTypeName(): string {
  return "[]const u8";
}

export class NewOutOfRangeFormatter<T_ extends OutOfRangeValue> implements Value {
  constructor(
    readonly value: T_,
    readonly min: i64,
    readonly max: i64,
    readonly fieldName: Bytes,
    readonly msg: Bytes,
  ) {}

  fmt(f: Formatter, typeNameT_: () => string): true | null {
    if (this.fieldName.length !== 0) {
      f.add('The value of "');
      if (writeBytes(f, this.fieldName) === null) return null;
      f.add('" is out of range. It must be ');
    } else {
      f.add("The value is out of range. It must be ");
    }
    const { min, max, msg } = this;
    if (min !== 0x7fffffffffffffffn && max !== 0x7fffffffffffffffn) {
      f.add(`>= ${min} and <= ${max}.`);
    } else if (min !== 0x7fffffffffffffffn) {
      f.add(`>= ${min}.`);
    } else if (max !== 0x7fffffffffffffffn) {
      f.add(`<= ${max}.`);
    } else if (msg.length !== 0) {
      if (writeBytes(f, msg) === null) return null;
      f.add(utf8Of(ch(".")));
    } else {
      f.add("within the range of values for type ");
      f.add(typeNameT_());
      f.add(".");
    }
    return outOfRangeValueWriteReceived(this.value, f);
  }
}

export class OutOfRangeOptions implements Value {
  constructor(
    readonly min: i64,
    readonly max: i64,
    readonly fieldName: Bytes,
    readonly msg: Bytes,
  ) {}
}

export function outOfRange<T_ extends OutOfRangeValue>(value: T_, options: OutOfRangeOptions): NewOutOfRangeFormatter<T_> {
  "use inline";
  return new NewOutOfRangeFormatter<T_>(value, options.min, options.max, options.fieldName, options.msg);
}

/**
 * esbuild has an 8 character truncation of a base32 encoded bytes. this
 * is not exactly that, but it will appear as such. the character list
 * chosen omits similar characters in the unlikely case someone is
 * trying to memorize a hash.
 *
 * this hash is used primarily for the hashes in bundler chunk file names. the
 * output is all lowercase to avoid issues with case-insensitive filesystems.
 */
type TruncatedHash32 = u64;

export function truncatedHash32(int_: u64): TruncatedHash32 {
  return int_;
}

export function truncatedHash32Fmt(self: TruncatedHash32, f: Formatter): true | null {
  return truncatedHash32Impl(self, f);
}

function truncatedHash32Impl(int_: u64, writer: Formatter): true | null {
  return writeBytes(writer, truncatedHash32Bytes(int_));
}

/**
 * Const-fn core of [`truncated_hash32`] / [`TruncatedHash32`]: the 8-byte
 * base32-ish encoding (native-endian byte reinterpretation).
 */
function truncatedHash32Bytes(int_: u64): Bytes {
  const b = bytesOf64(int_);
  return listed([
    TRUNCATED_HASH32_BYTES_CHARS_AT_HAND[b[0] & 31],
    TRUNCATED_HASH32_BYTES_CHARS_AT_HAND[b[1] & 31],
    TRUNCATED_HASH32_BYTES_CHARS_AT_HAND[b[2] & 31],
    TRUNCATED_HASH32_BYTES_CHARS_AT_HAND[b[3] & 31],
    TRUNCATED_HASH32_BYTES_CHARS_AT_HAND[b[4] & 31],
    TRUNCATED_HASH32_BYTES_CHARS_AT_HAND[b[5] & 31],
    TRUNCATED_HASH32_BYTES_CHARS_AT_HAND[b[6] & 31],
    TRUNCATED_HASH32_BYTES_CHARS_AT_HAND[b[7] & 31],
  ]);
}

/**
 * A 64-bit content hash as bundler output names print it: `[hash]` is the
 * 8 characters of [`truncated_hash32`] (40 bits); `[hashN]` prints `N ≤ 13`,
 * the first 8 identical to `[hash]` and the rest carrying the remaining 24
 * bits, so `[hash13]` distinguishes any two distinct hashes. At 40 bits two
 * of a few thousand chunks share a name about once per million builds.
 */
export class ContentHash implements Value {
  constructor(
    readonly value: u64,
    readonly len: u8,
  ) {}

  static new(value: u64, len: usize): ContentHash {
    "use inline";
    const len2 = len === 0 ? 1 : len > CONTENT_HASH_MAX_LEN ? CONTENT_HASH_MAX_LEN : len;
    return new ContentHash(value, len2 & 255);
  }

  static short(value: u64): ContentHash {
    return ContentHash.new(value, CONTENT_HASH_DEFAULT_LEN);
  }

  bytes(): Bytes {
    const b = bytesOf64(this.value);
    const out = zeros(13);
    let rest: u32 = 0;
    let i: usize = 0;
    while (i < 8) {
      out[i] = BYTES_CHARS_AT_HAND[b[i] & 31];
      rest = (rest | ((b[i] >> 5) << (3 * i))) >>> 0;
      i++;
    }
    while (i < CONTENT_HASH_MAX_LEN) {
      out[i] = BYTES_CHARS_AT_HAND[rest & 31];
      rest = rest >>> 5;
      i++;
    }
    return kept(out);
  }

  /**
   * Widen any two names that have different values but print the same, to
   * one character past their common prefix. Returns whether any changed.
   */
  static widenToDistinguish(names: Lasting<ContentHash[]>): boolean {
    const end = names.length;
    const order = pinned(new Vec<usize>());
    order.reserve(end);
    for (let item = 0; item < end; item++) {
      order.push(item);
    }
    // Only equal-width names can print the same; sorting by width first keeps them adjacent.
    sortPart(order.room, 0, order.length, (x, y) => {
      return orderOf(names[x].len, names[y].len) || orderOfBytes(names[x].bytes(), names[y].bytes());
    });
    let widened: boolean = false;
    const count = Math.max(order.length + 1 - 2, 0);
    for (let i = 0; i < count; i++) {
      const to = i + 2;
      const pair = subarray(order.room, i, to);
      const a = names[pair[0]];
      const b = names[pair[1]];
      if (a.value === b.value || !isSame(a.bytes().subarray(0, a.len), b.bytes().subarray(0, b.len))) continue;
      const all = a.bytes();
      const all2 = b.bytes();
      let count2 = 0;
      for (let i2 = 0; i2 < 13; i2++) {
        const item = all[i2];
        const y = all2[i2];
        if (item !== y) break;
        count2++;
      }
      for (const item of pair) {
        if (names[item].len <= count2) {
          names[item] = ContentHash.new(names[item].value, count2 + 1);
          widened = true;
        }
      }
    }
    return widened;
  }

  fmt(f: Formatter): true | null {
    "use inline";
    return writeBytes(f, this.bytes().subarray(0, this.len));
  }
}

export const CONTENT_HASH_DEFAULT_LEN: usize = 8;

export const CONTENT_HASH_MAX_LEN: usize = 13;

/**
 * Zero-validation `&[u8] -> impl Display` adapter — short alias of [`raw`]
 * for terse call sites (`bun_fmt::name`).
 */
export function s(bytes: Bytes): Bytes {
  return bytes;
}

function writeBytes(w: Formatter, bytes: Bytes): true | null {
  "use inline";
  w.add(latin1(bytes));
  return true;
}

function writeBytes_String(w: Ref<string>, bytes: Bytes): true | null {
  "use inline";
  w.value = w.value + latin1(bytes);
  return true;
}

function splatByteAll(w: Formatter, byte: u8, count: usize): true | null {
  "use inline";
  // Mirrors std.Io.Writer.splatByteAll.
  for (let i = 0; i < count; i++) {
    w.add(utf8Of(byte));
  }
  return true;
}

export function encodeJsonString(w: Formatter, s: Bytes): true | null {
  return writeJsonString(s, w, Encoding.Utf8);
}

export class ThrownParseIntError {
  constructor(readonly error: ParseIntError) {}
}

export function escapeControlCharsFmt_RedactedSemverStringFormatter2(escapeControlChars: SemverStringFormatter, f: Formatter): true | null {
  return escapeControlCharsFmt<SemverStringFormatter>(escapeControlChars, f, redactedFmt);
}

export function escapeControlCharsFmt_RedactedResolutionFormatterU642(
  escapeControlChars: ResolutionFormatterU64,
  f: Formatter,
): true | null {
  return escapeControlCharsFmt<ResolutionFormatterU64>(escapeControlChars, f, redactedFmt);
}

export function escapeControlCharsFmt_TarballNameFormatter2(escapeControlChars: TarballNameFormatter, f: Formatter): true | null {
  return escapeControlCharsFmt<TarballNameFormatter>(escapeControlChars, f, ownFmt);
}
