import type { Bytes } from "../rust/bytes.ts";

export class JSON5Parser implements Value {
  constructor(
    readonly source: Bytes,
    public pos: usize,
    readonly token: Token,
    /** Set for [`SourceTokens`]: comments become tokens, and a string without escapes is a slice of the source. */
    readonly asWritten: boolean,
    /** [`SourceTokens::new`] */
    readonly isJsonc: boolean,
    /** [`SourceTokens::not_in_json`] */
    public notInJson: usize | null,
  ) {}
}

export class Token implements Value {
  constructor(
    public loc: i32,
    public data: TokenData,
  ) {}
}

export const enum TokenDataKind {
  Eof,
  LeftBrace,
  RightBrace,
  LeftBracket,
  RightBracket,
  Colon,
  Comma,
  String,
  Number,
  Boolean,
  Null,
  Identifier,
  LineComment,
  BlockComment,
}
export type TokenData =
  | { readonly kind: TokenDataKind.Eof }
  | { readonly kind: TokenDataKind.LeftBrace }
  | { readonly kind: TokenDataKind.RightBrace }
  | { readonly kind: TokenDataKind.LeftBracket }
  | { readonly kind: TokenDataKind.RightBracket }
  | { readonly kind: TokenDataKind.Colon }
  | { readonly kind: TokenDataKind.Comma }
  | { readonly kind: TokenDataKind.String; readonly value: Bytes }
  | { readonly kind: TokenDataKind.Number; readonly value: number }
  | { readonly kind: TokenDataKind.Boolean; readonly value: boolean }
  | { readonly kind: TokenDataKind.Null }
  | { readonly kind: TokenDataKind.Identifier; readonly value: Bytes }
  | { readonly kind: TokenDataKind.LineComment }
  | { readonly kind: TokenDataKind.BlockComment };

export function tokenDataCanStartValue(tokenData: TokenData): boolean {
  if (
    tokenData.kind === TokenDataKind.String ||
    tokenData.kind === TokenDataKind.Number ||
    tokenData.kind === TokenDataKind.Boolean ||
    tokenData.kind === TokenDataKind.Identifier ||
    tokenData.kind === TokenDataKind.Null ||
    tokenData.kind === TokenDataKind.LeftBrace ||
    tokenData.kind === TokenDataKind.LeftBracket
  )
    return true;
  return false;
}

export const enum ParseError {
  OutOfMemory,
  UnexpectedCharacter,
  UnexpectedToken,
  UnexpectedEof,
  UnterminatedString,
  UnterminatedComment,
  UnterminatedObject,
  UnterminatedArray,
  UnterminatedEscape,
  InvalidNumber,
  LeadingZeros,
  InvalidHexNumber,
  InvalidHexEscape,
  InvalidUnicodeEscape,
  OctalEscape,
  ExpectedColon,
  ExpectedComma,
  ExpectedClosingBrace,
  ExpectedClosingBracket,
  InvalidIdentifier,
  TrailingData,
  StackOverflow,
}

export const enum ErrorKind {
  Oom,
  StackOverflow,
  UnexpectedCharacter,
  UnexpectedToken,
  UnexpectedEof,
  UnterminatedString,
  UnterminatedComment,
  UnterminatedObject,
  UnterminatedArray,
  UnterminatedEscape,
  InvalidNumber,
  LeadingZeros,
  InvalidHexNumber,
  InvalidHexEscape,
  InvalidUnicodeEscape,
  OctalEscape,
  ExpectedColon,
  ExpectedComma,
  ExpectedClosingBrace,
  ExpectedClosingBracket,
  InvalidIdentifier,
  TrailingData,
}
export type Error =
  | { readonly kind: ErrorKind.Oom }
  | { readonly kind: ErrorKind.StackOverflow }
  | { readonly kind: ErrorKind.UnexpectedCharacter; readonly pos: usize }
  | { readonly kind: ErrorKind.UnexpectedToken; readonly pos: usize }
  | { readonly kind: ErrorKind.UnexpectedEof; readonly pos: usize }
  | { readonly kind: ErrorKind.UnterminatedString; readonly pos: usize }
  | { readonly kind: ErrorKind.UnterminatedComment; readonly pos: usize }
  | { readonly kind: ErrorKind.UnterminatedObject; readonly pos: usize }
  | { readonly kind: ErrorKind.UnterminatedArray; readonly pos: usize }
  | { readonly kind: ErrorKind.UnterminatedEscape; readonly pos: usize }
  | { readonly kind: ErrorKind.InvalidNumber; readonly pos: usize }
  | { readonly kind: ErrorKind.LeadingZeros; readonly pos: usize }
  | { readonly kind: ErrorKind.InvalidHexNumber; readonly pos: usize }
  | { readonly kind: ErrorKind.InvalidHexEscape; readonly pos: usize }
  | { readonly kind: ErrorKind.InvalidUnicodeEscape; readonly pos: usize }
  | { readonly kind: ErrorKind.OctalEscape; readonly pos: usize }
  | { readonly kind: ErrorKind.ExpectedColon; readonly pos: usize }
  | { readonly kind: ErrorKind.ExpectedComma; readonly pos: usize }
  | { readonly kind: ErrorKind.ExpectedClosingBrace; readonly pos: usize }
  | { readonly kind: ErrorKind.ExpectedClosingBracket; readonly pos: usize }
  | { readonly kind: ErrorKind.InvalidIdentifier; readonly pos: usize }
  | { readonly kind: ErrorKind.TrailingData; readonly pos: usize };

/** The error's offset in the text and its message. Returns `None` for an error that isn't about the text. */
export function errorDescribe(error: Error): [usize, string] | null {
  if (error.kind === ErrorKind.Oom || error.kind === ErrorKind.StackOverflow) return null;
  const pos = error.pos;
  let msg: string;
  switch (error.kind) {
    case ErrorKind.UnexpectedCharacter:
      msg = "Unexpected character";
      break;
    case ErrorKind.UnexpectedToken:
      msg = "Unexpected token";
      break;
    case ErrorKind.UnexpectedEof:
      msg = "Unexpected end of input";
      break;
    case ErrorKind.UnterminatedString:
      msg = "Unterminated string";
      break;
    case ErrorKind.UnterminatedComment:
      msg = "Unterminated multi-line comment";
      break;
    case ErrorKind.UnterminatedObject:
      msg = "Unterminated object";
      break;
    case ErrorKind.UnterminatedArray:
      msg = "Unterminated array";
      break;
    case ErrorKind.UnterminatedEscape:
      msg = "Unexpected end of input in escape sequence";
      break;
    case ErrorKind.InvalidNumber:
      msg = "Invalid number";
      break;
    case ErrorKind.LeadingZeros:
      msg = "Leading zeros are not allowed in JSON5";
      break;
    case ErrorKind.InvalidHexNumber:
      msg = "Invalid hex number";
      break;
    case ErrorKind.InvalidHexEscape:
      msg = "Invalid hex escape";
      break;
    case ErrorKind.InvalidUnicodeEscape:
      msg = "Invalid unicode escape: expected 4 hex digits";
      break;
    case ErrorKind.OctalEscape:
      msg = "Octal escape sequences are not allowed in JSON5";
      break;
    case ErrorKind.ExpectedColon:
      msg = "Expected ':' after object key";
      break;
    case ErrorKind.ExpectedComma:
      msg = "Expected ','";
      break;
    case ErrorKind.ExpectedClosingBrace:
      msg = "Expected '}'";
      break;
    case ErrorKind.ExpectedClosingBracket:
      msg = "Expected ']'";
      break;
    case ErrorKind.InvalidIdentifier:
      msg = "Invalid identifier start character";
      break;
    case ErrorKind.TrailingData:
      msg = "Unexpected token after JSON5 value";
      break;
  }
  return [pos, msg];
}

export function toError(err: ParseError, parser: JSON5Parser): Error {
  const tokenPos = parser.token.loc;
  const scanPos = parser.pos;
  switch (err) {
    case ParseError.OutOfMemory:
      return { kind: ErrorKind.Oom };
    case ParseError.StackOverflow:
      return { kind: ErrorKind.StackOverflow };
    case ParseError.UnexpectedCharacter:
      return { kind: ErrorKind.UnexpectedCharacter, pos: scanPos };
    case ParseError.UnterminatedString:
      return { kind: ErrorKind.UnterminatedString, pos: scanPos };
    case ParseError.UnterminatedComment:
      return { kind: ErrorKind.UnterminatedComment, pos: scanPos };
    case ParseError.UnterminatedEscape:
      return { kind: ErrorKind.UnterminatedEscape, pos: scanPos };
    case ParseError.InvalidNumber:
      return { kind: ErrorKind.InvalidNumber, pos: scanPos };
    case ParseError.LeadingZeros:
      return { kind: ErrorKind.LeadingZeros, pos: scanPos };
    case ParseError.InvalidHexNumber:
      return { kind: ErrorKind.InvalidHexNumber, pos: scanPos };
    case ParseError.InvalidHexEscape:
      return { kind: ErrorKind.InvalidHexEscape, pos: scanPos };
    case ParseError.InvalidUnicodeEscape:
      return { kind: ErrorKind.InvalidUnicodeEscape, pos: scanPos };
    case ParseError.OctalEscape:
      return { kind: ErrorKind.OctalEscape, pos: scanPos };
    case ParseError.InvalidIdentifier:
      return { kind: ErrorKind.InvalidIdentifier, pos: scanPos };
    case ParseError.UnexpectedToken:
      return { kind: ErrorKind.UnexpectedToken, pos: tokenPos };
    case ParseError.UnexpectedEof: {
      const data = parser.token.data;
      if (data.kind === TokenDataKind.Eof) return { kind: ErrorKind.UnexpectedEof, pos: tokenPos };
      return { kind: ErrorKind.UnexpectedToken, pos: tokenPos };
    }
    case ParseError.TrailingData:
      return { kind: ErrorKind.TrailingData, pos: tokenPos };
    case ParseError.ExpectedColon:
      return { kind: ErrorKind.ExpectedColon, pos: tokenPos };
    case ParseError.UnterminatedObject:
      return { kind: ErrorKind.UnterminatedObject, pos: tokenPos };
    case ParseError.ExpectedComma:
      return { kind: ErrorKind.ExpectedComma, pos: tokenPos };
    case ParseError.ExpectedClosingBrace:
      return { kind: ErrorKind.ExpectedClosingBrace, pos: tokenPos };
    case ParseError.UnterminatedArray:
      return { kind: ErrorKind.UnterminatedArray, pos: tokenPos };
    case ParseError.ExpectedClosingBracket:
      return { kind: ErrorKind.ExpectedClosingBracket, pos: tokenPos };
  }
}

export class ThrownParseError {
  constructor(readonly error: ParseError) {}
}

export function attemptParseError<T>(run: () => T): T | ThrownParseError {
  try {
    return run();
  } catch (e) {
    if (e instanceof ThrownParseError) return e;
    throw e;
  }
}
