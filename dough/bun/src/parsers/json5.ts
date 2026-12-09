"use on demand";
import { Buf, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiDigit, isAsciiHexDigit, isSame, isText } from "../../rust/bytes.ts";
import { indexOfInterestingCharacterInStringLiteral } from "../../rust/highway.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { ch, floatOf, letters, u64 } from "dough";
import { EArray, type ENumber, EObject, EString, Null, newNumber, ownKeyPropertyFlags } from "../ast/e.ts";
import { Expr, booleanIntoDataStore, numberIntoDataStore } from "../ast/expr.ts";
import { Property, PropertyKind } from "../ast/g.ts";
import { LOC_EMPTY, type Loc, type Log, type Source, locDefault, locToUsize } from "../ast/index.ts";
import { MetadataKind } from "../ast/ts.ts";
import { babyVecIntoBumpSlice_U8 } from "../bun-alloc/mimalloc-arena.ts";
import { ThrownParseIntError, parseHexPrefix, parseInt } from "../bun-core/fmt.ts";
import { decodeSurrogatePair, encodeWtf8Rune, u16IsLead, wtf8ByteSequenceLength } from "../bun-core/index.ts";
import { decodeWtf8RuneT } from "../bun-core/string/immutable/unicode.ts";
import { isIdentifierPart, isIdentifierStart } from "../bun-core/string/index.ts";
import type { StackCheck } from "../bun-core/util.ts";
import { u64TryFromTryFrom, u64TryFromWide } from "../common/answers.ts";
import { OfI32 } from "../common/manuals.ts";
import { ThrownInvalidCharacter, ThrownSourceTooLarge } from "../common/records.ts";
import { ownIntoDataStore } from "../common/traits.ts";
import { vecFromIter, vecFromIter2 } from "../model/alloc/ast-alloc.ts";
import { cowDeref_U8s } from "../model/alloc/borrow.ts";
import { fmtParseDouble } from "../model/core/fmt.ts";
import { init, isSafeToRecurse } from "../model/core/util.ts";
import { ErrorKind as ParsersErrorErrorKind, type ParsersErrorError } from "./error.ts";

export class JSON5Parser implements Value {
  constructor(
    readonly source: Bytes,
    public pos: usize,
    readonly stackCheck: StackCheck,
    readonly token: Inline<Pinned<Token>>,
    /** Set for [`SourceTokens`]: comments become tokens, and a string without escapes is a slice of the source. */
    readonly asWritten: boolean,
    /** `SourceTokens::new` */
    readonly isJsonc: boolean,
    /** `SourceTokens::notInJson` */
    public notInJson: usize | null,
  ) {}

  moved(): JSON5Parser {
    return new JSON5Parser(this.source, this.pos, this.stackCheck, this.token.moved(), this.asWritten, this.isJsonc, this.notInJson);
  }

  /** Returns `Ok(None)` at the end of the text, and `Err` if there's no valid token at this position. */
  next(this: Pinned<JSON5Parser>): SourceToken | null | ThrownJson5Error {
    this.notInJson = null;
    const result = this.scan();
    if (result instanceof ThrownJson5ParseError) return new ThrownJson5Error(JSON5Parser.toError(result.error, this));
    const data = this.token.data;
    let kind: SourceTokenKind;
    let value: Bytes;
    switch (data.kind) {
      case TokenDataKind.Eof:
        return null;
      case TokenDataKind.LeftBrace:
        kind = SourceTokenKind.LeftBrace;
        value = NOTHING;
        break;
      case TokenDataKind.RightBrace:
        kind = SourceTokenKind.RightBrace;
        value = NOTHING;
        break;
      case TokenDataKind.LeftBracket:
        kind = SourceTokenKind.LeftBracket;
        value = NOTHING;
        break;
      case TokenDataKind.RightBracket:
        kind = SourceTokenKind.RightBracket;
        value = NOTHING;
        break;
      case TokenDataKind.Colon:
        kind = SourceTokenKind.Colon;
        value = NOTHING;
        break;
      case TokenDataKind.Comma:
        kind = SourceTokenKind.Comma;
        value = NOTHING;
        break;
      case TokenDataKind.String: {
        const value2 = data.value;
        kind = SourceTokenKind.String;
        value = value2;
        break;
      }
      case TokenDataKind.Number:
        kind = SourceTokenKind.Number;
        value = NOTHING;
        break;
      case TokenDataKind.Boolean:
        kind = SourceTokenKind.Boolean;
        value = NOTHING;
        break;
      case TokenDataKind.Null:
        kind = SourceTokenKind.Null;
        value = NOTHING;
        break;
      case TokenDataKind.Identifier: {
        const value2 = data.value;
        kind = SourceTokenKind.Identifier;
        value = value2;
        break;
      }
      case TokenDataKind.LineComment:
        kind = SourceTokenKind.LineComment;
        value = NOTHING;
        break;
      case TokenDataKind.BlockComment:
        kind = SourceTokenKind.BlockComment;
        value = NOTHING;
        break;
    }
    return new SourceToken(kind, /* start */ locToUsize(this.token.loc), /* end */ this.pos, value);
  }

  static toError(err: ParseError, parser: Pinned<JSON5Parser>): Json5Error {
    const tokenPos = locToUsize(parser.token.loc);
    const scanPos = parser.pos;
    switch (err) {
      case ParseError.OutOfMemory:
        return { kind: ErrorKind.Oom };
      case ParseError.StackOverflow:
        return { kind: ErrorKind.StackOverflow };
      case ParseError.UnexpectedCharacter:
        // Scanner errors use scan position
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
        // Parser errors use token position
        return { kind: ErrorKind.UnexpectedToken, pos: tokenPos };
      case ParseError.UnexpectedEof:
        if (parser.token.data.kind === TokenDataKind.Eof) return { kind: ErrorKind.UnexpectedEof, pos: tokenPos };
        return { kind: ErrorKind.UnexpectedToken, pos: tokenPos };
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
      default:
        return { kind: ErrorKind.ExpectedClosingBracket, pos: tokenPos };
    }
  }

  static parse(source: Pinned<Source>, log: Log): Expr | ThrownExternalError {
    try {
      source.checkParseableLen(log, "JSON5 document");
    } catch (e) {
      if (!(e instanceof ThrownSourceTooLarge)) throw e;
      return new ThrownExternalError(externalErrorFrom());
    }
    const parser = pinned(
      new JSON5Parser(
        cowDeref_U8s(source.contents),
        /* pos */ 0,
        init(),
        new Token(locDefault(), { kind: TokenDataKind.Eof }),
        /* asWritten */ false,
        /* isJsonc */ false,
        /* notInJson */ null,
      ),
    );
    const result = parser.parseRoot();
    if (!(result instanceof ThrownJson5ParseError)) return result;
    const err = result.error;
    const add = errorAddToLog(JSON5Parser.toError(err, parser), source, log);
    let e: ThrownAddToLogError;
    if (add instanceof ThrownAddToLogError) {
      e = add;
      return new ThrownExternalError(e.error === AddToLogError.OutOfMemory ? ExternalError.OutOfMemory : ExternalError.StackOverflow);
    }

    return new ThrownExternalError(ExternalError.SyntaxError);
  }

  /**
   * Returns the byte at the current position, or 0 if at EOF.
   * All source access in scan() goes through this to avoid bounds checks.
   */
  peek(this: Pinned<JSON5Parser>): u8 {
    "use inline";
    if (this.pos < this.source.length) return this.source[this.pos];
    return 0;
  }

  scan(this: Pinned<JSON5Parser>): true | ThrownJson5ParseError {
    let tokenData: TokenData;
    outer: for (;;) {
      const c = this.peek();
      switch (c) {
        case 0:
          if (this.pos < this.source.length) return new ThrownJson5ParseError(ParseError.UnexpectedCharacter);
          this.token.loc = this.pos;
          tokenData = { kind: TokenDataKind.Eof };
          break outer;
        case 11:
        case 12:
          // Whitespace — skip without setting loc
          this.notInJson = this.notInJson ?? this.pos;
          this.pos++;
          continue;
        case 9:
        case 10:
        case 13:
        case ch(" "):
          this.pos++;
          for (;;) {
            const at = this.pos;
            if (!(
              at < this.source.length &&
              (this.source[at] === 32 || this.source[at] === 10 || this.source[at] === 9 || this.source[at] === 13)
            ))
              break;
            this.pos++;
          }
          continue;
        case ch("{"):
          // Structural
          this.token.loc = this.pos;
          this.pos++;
          tokenData = { kind: TokenDataKind.LeftBrace };
          break outer;
        case ch("}"):
          this.token.loc = this.pos;
          this.pos++;
          tokenData = { kind: TokenDataKind.RightBrace };
          break outer;
        case ch("["):
          this.token.loc = this.pos;
          this.pos++;
          tokenData = { kind: TokenDataKind.LeftBracket };
          break outer;
        case ch("]"):
          this.token.loc = this.pos;
          this.pos++;
          tokenData = { kind: TokenDataKind.RightBracket };
          break outer;
        case ch(":"):
          this.token.loc = this.pos;
          this.pos++;
          tokenData = { kind: TokenDataKind.Colon };
          break outer;
        case ch(","):
          this.token.loc = this.pos;
          this.pos++;
          tokenData = { kind: TokenDataKind.Comma };
          break outer;
        case ch("+"): {
          this.token.loc = this.pos;
          this.pos++;
          const result = this.scanSignedValue(false);
          if (result instanceof ThrownJson5ParseError) return result;
          tokenData = { kind: TokenDataKind.Number, value: result };
          break outer;
        }
        case ch("-"): {
          this.token.loc = this.pos;
          this.pos++;
          const result = this.scanSignedValue(true);
          if (result instanceof ThrownJson5ParseError) return result;
          tokenData = { kind: TokenDataKind.Number, value: result };
          break outer;
        }
        case ch('"'):
        case ch("'"): {
          // Strings
          this.token.loc = this.pos;
          const result = this.scanString();
          if (result instanceof ThrownJson5ParseError) return result;
          tokenData = { kind: TokenDataKind.String, value: result };
          break outer;
        }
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
        case ch("."): {
          // Numbers
          this.token.loc = this.pos;
          const result = this.scanNumber();
          if (result instanceof ThrownJson5ParseError) return result;
          tokenData = { kind: TokenDataKind.Number, value: result };
          break outer;
        }
        case ch("/"): {
          // Comments — skipped, unless `asWritten` makes them tokens
          const n = this.pos + 1 < this.source.length ? this.source[this.pos + 1] : 0;
          if (this.asWritten) this.token.loc = this.pos;
          if (n === ch("/")) {
            this.pos += 2;
            this.skipToEndOfLine();
            if (this.asWritten) {
              tokenData = { kind: TokenDataKind.LineComment };
              break outer;
            }
            continue;
          }
          if (n === ch("*")) {
            this.pos += 2;
            const result = this.skipBlockComment();
            if (result instanceof ThrownJson5ParseError) return result;
            if (this.asWritten) {
              tokenData = { kind: TokenDataKind.BlockComment };
              break outer;
            }
            continue;
          }
          return new ThrownJson5ParseError(ParseError.UnexpectedCharacter);
        }
        default:
          if (c === ch("t")) {
            this.token.loc = this.pos;
            if (this.scanKeyword(letters("true"))) {
              tokenData = { kind: TokenDataKind.Boolean, value: true };
            } else {
              const result = this.scanIdentifier();
              if (result instanceof ThrownJson5ParseError) return result;
              tokenData = { kind: TokenDataKind.Identifier, value: result };
            }
            break outer;
          }
          if (c === ch("f")) {
            this.token.loc = this.pos;
            if (this.scanKeyword(letters("false"))) {
              tokenData = { kind: TokenDataKind.Boolean, value: false };
            } else {
              const result = this.scanIdentifier();
              if (result instanceof ThrownJson5ParseError) return result;
              tokenData = { kind: TokenDataKind.Identifier, value: result };
            }
            break outer;
          }
          if (c === ch("n")) {
            this.token.loc = this.pos;
            if (this.scanKeyword(letters("null"))) {
              tokenData = { kind: TokenDataKind.Null };
            } else {
              const result = this.scanIdentifier();
              if (result instanceof ThrownJson5ParseError) return result;
              tokenData = { kind: TokenDataKind.Identifier, value: result };
            }
            break outer;
          }
          if ((c >= ch("a") && c <= ch("z")) || (c >= ch("A") && c <= ch("Z")) || c === ch("_") || c === ch("$") || c === ch("\\")) {
            this.token.loc = this.pos;
            const result = this.scanIdentifier();
            if (result instanceof ThrownJson5ParseError) return result;
            tokenData = { kind: TokenDataKind.Identifier, value: result };
            break outer;
          }
          if (c >= 128) {
            // Multi-byte: check whitespace first, then identifier
            const mb = this.multiByteWhitespace();
            if (mb > 0) {
              this.notInJson = this.notInJson ?? this.pos;
              this.pos += mb;
              continue;
            }
            this.token.loc = this.pos;
            const cp = this.readCodepoint();
            if (cp === null) return new ThrownJson5ParseError(ParseError.UnexpectedCharacter);
            if (isIdentifierStart(cp.cp >>> 0)) {
              const result = this.scanIdentifier();
              if (result instanceof ThrownJson5ParseError) return result;
              tokenData = { kind: TokenDataKind.Identifier, value: result };
              break outer;
            }
            return new ThrownJson5ParseError(ParseError.UnexpectedCharacter);
          }
          return new ThrownJson5ParseError(ParseError.UnexpectedCharacter);
      }
    }
    this.token.data = tokenData;
    return true;
  }

  scanKeyword(this: Pinned<JSON5Parser>, keyword: Bytes): boolean {
    if (this.pos + keyword.length > this.source.length) return false;
    if (!isSame(cut(this.source, this.pos, this.pos + keyword.length), keyword)) return false;
    // Check word boundary
    if (this.pos + keyword.length < this.source.length) {
      const next = this.source[this.pos + keyword.length];
      if (isIdentContinueAscii(next) || next === ch("\\") || next >= 128) return false;
    }
    this.pos += keyword.length;
    return true;
  }

  scanSignedValue(this: Pinned<JSON5Parser>, isNegative: boolean): number | ThrownJson5ParseError {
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
      case ch("."): {
        const n = this.scanNumber();
        if (n instanceof ThrownJson5ParseError) return n;
        return isNegative ? -n : n;
      }
      case ch("I"):
        if (this.scanKeyword(letters("Infinity"))) return isNegative ? floatOf(0xfff0000000000000n) : floatOf(0x7ff0000000000000n);
        return new ThrownJson5ParseError(ParseError.UnexpectedCharacter);
      case ch("N"):
        if (this.scanKeyword(letters("NaN"))) {
          const nan = floatOf(0x7ff8000000000000n);
          return isNegative ? -nan : nan;
        }
        return new ThrownJson5ParseError(ParseError.UnexpectedCharacter);
      case 0:
        return new ThrownJson5ParseError(ParseError.UnexpectedEof);
      default:
        return new ThrownJson5ParseError(ParseError.UnexpectedCharacter);
    }
  }

  parseRoot(this: Pinned<JSON5Parser>): Expr | ThrownJson5ParseError {
    const result = this.scan();
    if (result instanceof ThrownJson5ParseError) return result;
    const result2 = this.parseValue();
    if (result2 instanceof ThrownJson5ParseError) return result2;
    if (this.token.data.kind !== TokenDataKind.Eof) return new ThrownJson5ParseError(ParseError.TrailingData);
    return result2;
  }

  parseValue(this: Pinned<JSON5Parser>): Expr | ThrownJson5ParseError {
    if (!isSafeToRecurse(this.stackCheck)) return new ThrownJson5ParseError(ParseError.StackOverflow);
    const { loc, data: x } = this.token;
    switch (x.kind) {
      case TokenDataKind.LeftBrace: {
        const result = this.parseObject();
        if (result instanceof ThrownJson5ParseError) return result;
        return result;
      }
      case TokenDataKind.LeftBracket: {
        const result = this.parseArray();
        if (result instanceof ThrownJson5ParseError) return result;
        return result;
      }
      case TokenDataKind.String: {
        const s = x.value;
        const result = this.scan();
        if (result instanceof ThrownJson5ParseError) return result;
        return Expr.init(pinned(EString.init(s)), loc, ownIntoDataStore);
      }
      case TokenDataKind.Number: {
        const n = x.value;
        const result = this.scan();
        if (result instanceof ThrownJson5ParseError) return result;
        return Expr.init<ENumber>(newNumber(n), loc, numberIntoDataStore);
      }
      case TokenDataKind.Boolean: {
        const b = x.value;
        const result = this.scan();
        if (result instanceof ThrownJson5ParseError) return result;
        return Expr.init<boolean>(b, loc, booleanIntoDataStore);
      }
      case TokenDataKind.Null: {
        const result = this.scan();
        if (result instanceof ThrownJson5ParseError) return result;
        return Expr.init(new Null(), loc, ownIntoDataStore);
      }
      case TokenDataKind.Identifier: {
        const s = x.value;
        if (isText(s, "NaN")) {
          const result = this.scan();
          if (result instanceof ThrownJson5ParseError) return result;
          return Expr.init<ENumber>(newNumber(floatOf(0x7ff8000000000000n)), loc, numberIntoDataStore);
        }
        if (isText(s, "Infinity")) {
          const result = this.scan();
          if (result instanceof ThrownJson5ParseError) return result;
          return Expr.init<ENumber>(newNumber(floatOf(0x7ff0000000000000n)), loc, numberIntoDataStore);
        }
        return new ThrownJson5ParseError(ParseError.UnexpectedToken);
      }
      case TokenDataKind.Eof:
        return new ThrownJson5ParseError(ParseError.UnexpectedEof);
      default:
        return new ThrownJson5ParseError(ParseError.UnexpectedToken);
    }
  }

  parseObject(this: Pinned<JSON5Parser>): Expr | ThrownJson5ParseError {
    const loc = this.token.loc;
    // advance past '{'
    const result = this.scan();
    if (result instanceof ThrownJson5ParseError) return result;
    const properties = pinned(new Vec<Pinned<Property>>());
    while (this.token.data.kind !== TokenDataKind.RightBrace) {
      const key = this.parseObjectKey();
      if (key instanceof ThrownJson5ParseError) return key;
      if ((this.token.data as TokenData).kind !== TokenDataKind.Colon) return new ThrownJson5ParseError(ParseError.ExpectedColon);
      // advance past ':'
      const scan = this.scan();
      if (scan instanceof ThrownJson5ParseError) return scan;
      const value = this.parseValue();
      if (value instanceof ThrownJson5ParseError) return value;
      const flags = ownKeyPropertyFlags(key);
      properties.push(
        new Property(/* initializer */ null, PropertyKind.Normal, flags, /* classStaticBlock */ null, /* tsDecorators */ [], key, value, {
          kind: MetadataKind.MNone,
        }),
      );
      switch ((this.token.data as TokenData).kind) {
        case TokenDataKind.Comma: {
          const scan = this.scan();
          if (scan instanceof ThrownJson5ParseError) return scan;
          break;
        }
        case TokenDataKind.RightBrace:
          break;
        case TokenDataKind.Eof:
          return new ThrownJson5ParseError(ParseError.UnterminatedObject);
        default:
          if (tokenDataCanStartValue(this.token.data)) return new ThrownJson5ParseError(ParseError.ExpectedComma);
          return new ThrownJson5ParseError(ParseError.ExpectedClosingBrace);
      }
    }
    // advance past '}'
    const scan = this.scan();
    if (scan instanceof ThrownJson5ParseError) return scan;
    const properties2 = pinned(vecFromIter2(properties));
    return Expr.init(
      new EObject(
        properties2.moved(),
        /* commaAfterSpread */ LOC_EMPTY,
        /* isSingleLine */ false,
        /* isParenthesized */ false,
        /* wasOriginallyMacro */ false,
        /* closeBraceLoc */ LOC_EMPTY,
      ),
      loc,
      ownIntoDataStore,
    );
  }

  parseObjectKey(this: Pinned<JSON5Parser>): Expr | ThrownJson5ParseError {
    const { loc, data: x } = this.token;
    switch (x.kind) {
      case TokenDataKind.String: {
        const s = x.value;
        const result = this.scan();
        if (result instanceof ThrownJson5ParseError) return result;
        return Expr.init(pinned(EString.init(s)), loc, ownIntoDataStore);
      }
      case TokenDataKind.Identifier: {
        const s = x.value;
        const result = this.scan();
        if (result instanceof ThrownJson5ParseError) return result;
        return Expr.init(pinned(EString.init(s)), loc, ownIntoDataStore);
      }
      case TokenDataKind.Number:
        return new ThrownJson5ParseError(ParseError.InvalidIdentifier);
      case TokenDataKind.Boolean: {
        const b = x.value;
        const result = this.scan();
        if (result instanceof ThrownJson5ParseError) return result;
        return Expr.init<boolean>(b, loc, booleanIntoDataStore);
      }
      case TokenDataKind.Null: {
        const result = this.scan();
        if (result instanceof ThrownJson5ParseError) return result;
        return Expr.init(new Null(), loc, ownIntoDataStore);
      }
      case TokenDataKind.Eof:
        return new ThrownJson5ParseError(ParseError.UnexpectedEof);
      default:
        return new ThrownJson5ParseError(ParseError.InvalidIdentifier);
    }
  }

  parseArray(this: Pinned<JSON5Parser>): Expr | ThrownJson5ParseError {
    const loc = this.token.loc;
    // advance past '['
    const result = this.scan();
    if (result instanceof ThrownJson5ParseError) return result;
    const items = pinned(new Vec<Expr>());
    while (this.token.data.kind !== TokenDataKind.RightBracket) {
      const value = this.parseValue();
      if (value instanceof ThrownJson5ParseError) return value;
      items.push(value);
      switch ((this.token.data as TokenData).kind) {
        case TokenDataKind.Comma: {
          const scan = this.scan();
          if (scan instanceof ThrownJson5ParseError) return scan;
          break;
        }
        case TokenDataKind.RightBracket:
          break;
        case TokenDataKind.Eof:
          return new ThrownJson5ParseError(ParseError.UnterminatedArray);
        default:
          if (tokenDataCanStartValue(this.token.data)) return new ThrownJson5ParseError(ParseError.ExpectedComma);
          return new ThrownJson5ParseError(ParseError.ExpectedClosingBracket);
      }
    }
    // advance past ']'
    const scan = this.scan();
    if (scan instanceof ThrownJson5ParseError) return scan;
    return Expr.init(
      new EArray(
        vecFromIter<Expr, Pinned<Vec<Expr>>>(items).moved(),
        /* commaAfterSpread */ LOC_EMPTY,
        /* isSingleLine */ false,
        /* isParenthesized */ false,
        /* wasOriginallyMacro */ false,
        /* closeBracketLoc */ LOC_EMPTY,
      ),
      loc,
      ownIntoDataStore,
    );
  }

  scanString(this: Pinned<JSON5Parser>): Bytes | ThrownJson5ParseError {
    const source = this.source;
    const quote = source[this.pos];
    // skip opening quote
    this.pos++;
    const start = this.pos;
    const buf = pinned(new Buf());
    // Everything except escape sequences is copied verbatim, a run at a time. This is the start of the run that
    // hasn't been copied yet.
    let uncopied: usize = start;
    for (;;) {
      const at = this.pos;
      if (at >= source.length) break;
      const c = source[at];
      if (c === quote) {
        const rest = cut(source, uncopied, this.pos);
        this.pos++;
        if (this.asWritten && uncopied === start) return rest;
        buf.add(rest);
        return babyVecIntoBumpSlice_U8(buf);
      }
      if (c === ch("\\")) {
        buf.add(cut(source, uncopied, this.pos));
        this.pos++;
        const result = this.parseEscapeSequence(buf);
        if (result instanceof ThrownJson5ParseError) return result;
        uncopied = this.pos;
      } else {
        if (c === 10 || c === 13) return new ThrownJson5ParseError(ParseError.UnterminatedString);
        if (c >= ch(" ") && c <= ch("~")) {
          const rest = cut(source, this.pos + 1);
          this.pos += 1 + (indexOfInterestingCharacterInStringLiteral(rest, quote) ?? rest.length);
        } else {
          if (c < 32) this.notInJson = this.notInJson ?? this.pos;
          this.pos++;
        }
      }
    }
    // Line terminators are not allowed unescaped in strings. U+2028 and U+2029 are.
    return new ThrownJson5ParseError(ParseError.UnterminatedString);
  }

  parseEscapeSequence(this: Pinned<JSON5Parser>, buf: Pinned<Buf>): true | ThrownJson5ParseError {
    if (this.pos >= this.source.length) return new ThrownJson5ParseError(ParseError.UnterminatedEscape);
    const c = this.source[this.pos];
    this.pos++;
    switch (c) {
      case ch("'"):
        buf.push(ch("'"));
        break;
      case ch('"'):
        buf.push(ch('"'));
        break;
      case ch("\\"):
        buf.push(ch("\\"));
        break;
      case ch("b"):
        buf.push(8);
        break;
      case ch("f"):
        buf.push(12);
        break;
      case ch("n"):
        buf.push(10);
        break;
      case ch("r"):
        buf.push(13);
        break;
      case ch("t"):
        buf.push(9);
        break;
      case ch("v"):
        buf.push(11);
        break;
      case ch("0"):
        // \0 null escape - must NOT be followed by a digit
        if (this.pos < this.source.length) {
          const next = this.source[this.pos];
          if (next >= ch("0") && next <= ch("9")) return new ThrownJson5ParseError(ParseError.OctalEscape);
        }
        buf.push(0);
        break;
      case ch("x"): {
        // \xHH hex escape (2 hex digits fit in 8 bits, cast is lossless)
        const value = this.readHexDigits(2, ParseError.InvalidHexEscape);
        if (value instanceof ThrownJson5ParseError) return value;
        const appendCodepoint = appendCodepointToUtf8(buf, value | 0);
        if (appendCodepoint instanceof ThrownJson5ParseError) return appendCodepoint;
        break;
      }
      case ch("u"): {
        // \uHHHH unicode escape
        const cp = this.readHex4();
        if (cp instanceof ThrownJson5ParseError) return cp;
        // Check for surrogate pair (read_hex4 returns 0..=0xFFFF, cast is lossless)
        if (u16IsLead(cp & 0xffff)) {
          // High surrogate - expect \uDCxx low surrogate
          if (this.pos + 1 < this.source.length && this.source[this.pos] === ch("\\") && this.source[this.pos + 1] === ch("u")) {
            this.pos += 2;
            const low = this.readHex4();
            if (low instanceof ThrownJson5ParseError) return low;
            const full = decodeSurrogatePair(cp & 0xffff, low & 0xffff);
            if (full !== null) {
              const appendCodepoint = appendCodepointToUtf8(buf, full | 0);
              if (appendCodepoint instanceof ThrownJson5ParseError) return appendCodepoint;
            } else {
              // Invalid low surrogate - just encode both independently
              const appendCodepoint = appendCodepointToUtf8(buf, cp);
              if (appendCodepoint instanceof ThrownJson5ParseError) return appendCodepoint;
              const appendCodepointToUtf82 = appendCodepointToUtf8(buf, low);
              if (appendCodepointToUtf82 instanceof ThrownJson5ParseError) return appendCodepointToUtf82;
            }
          } else {
            const appendCodepoint = appendCodepointToUtf8(buf, cp);
            if (appendCodepoint instanceof ThrownJson5ParseError) return appendCodepoint;
          }
        } else {
          const appendCodepoint = appendCodepointToUtf8(buf, cp);
          if (appendCodepoint instanceof ThrownJson5ParseError) return appendCodepoint;
        }
        break;
      }
      case 13:
        // Line continuation: \CR or \CRLF
        if (this.pos < this.source.length && this.source[this.pos] === 10) this.pos++;
        break;
      case 10:
        break;
      case ch("1"):
      case ch("2"):
      case ch("3"):
      case ch("4"):
      case ch("5"):
      case ch("6"):
      case ch("7"):
      case ch("8"):
      case ch("9"):
        // Line continuation: \LF
        return new ThrownJson5ParseError(ParseError.OctalEscape);
      case 226:
        // Check for U+2028/U+2029 line continuation
        if (
          this.pos + 1 < this.source.length &&
          this.source[this.pos] === 128 &&
          (this.source[this.pos + 1] === 168 || this.source[this.pos + 1] === 169)
        ) {
          // Line continuation with U+2028 or U+2029
          this.pos += 2;
        } else {
          // Identity escape for the byte 0xE2
          buf.push(226);
        }
        break;
      default:
        // Identity escape
        buf.push(c);
    }
    return true;
  }

  scanNumber(this: Pinned<JSON5Parser>): number | ThrownJson5ParseError {
    const start = this.pos;
    // Leading zero: check for hex prefix or invalid leading zeros
    if (this.peek() === ch("0") && this.pos + 1 < this.source.length) {
      switch (this.source[this.pos + 1]) {
        case ch("x"):
        case ch("X"): {
          const result = this.scanHexNumber();
          if (result instanceof ThrownJson5ParseError) return result;
          return result;
        }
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
          return new ThrownJson5ParseError(ParseError.LeadingZeros);
      }
    }
    // Integer part
    let hasDigits: boolean = false;
    outer: while (this.pos < this.source.length) {
      switch (this.source[this.pos]) {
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
          this.pos++;
          hasDigits = true;
          break;
        default:
          break outer;
      }
    }
    // Fractional part
    if (this.peek() === ch(".")) {
      this.pos++;
      let hasFracDigits: boolean = false;
      outer: while (this.pos < this.source.length) {
        switch (this.source[this.pos]) {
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
            this.pos++;
            hasFracDigits = true;
            break;
          default:
            break outer;
        }
      }
      if (!hasDigits && !hasFracDigits) return new ThrownJson5ParseError(ParseError.InvalidNumber);
      hasDigits = true;
    }
    if (!hasDigits) return new ThrownJson5ParseError(ParseError.InvalidNumber);
    // Exponent part
    const peek = this.peek();
    if (peek === ch("e") || peek === ch("E")) {
      this.pos++;
      const peek2 = this.peek();
      if (peek2 === ch("+") || peek2 === ch("-")) this.pos++;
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
          this.pos++;
          break;
        default:
          return new ThrownJson5ParseError(ParseError.InvalidNumber);
      }
      outer: while (this.pos < this.source.length) {
        switch (this.source[this.pos]) {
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
            this.pos++;
            break;
          default:
            break outer;
        }
      }
    }
    // Nothing reads the numeric value of a `SourceToken`.
    if (this.asWritten) return 0;
    try {
      return fmtParseDouble(cut(this.source, start, this.pos));
    } catch (e) {
      if (!(e instanceof ThrownInvalidCharacter)) throw e;
      return new ThrownJson5ParseError(ParseError.InvalidNumber);
    }
  }

  scanHexNumber(this: Pinned<JSON5Parser>): number | ThrownJson5ParseError {
    // skip '0x' or '0X'
    this.pos += 2;
    const hexStart = this.pos;
    while (this.pos < this.source.length && isAsciiHexDigit(this.source[this.pos])) this.pos++;
    if (this.pos === hexStart) return new ThrownJson5ParseError(ParseError.InvalidHexNumber);
    // Nothing reads the numeric value of a `SourceToken`.
    if (this.asWritten) return 0;
    // scanner pre-filters to is_ascii_hexdigit → `_`/sign unreachable
    let value: u64;
    try {
      value = parseInt(cut(this.source, hexStart, this.pos), 16, u64TryFromTryFrom, u64TryFromWide);
    } catch (e) {
      if (!(e instanceof ThrownParseIntError)) throw e;
      return new ThrownJson5ParseError(ParseError.InvalidHexNumber);
    }
    return Number(value);
  }

  scanIdentifier(this: Pinned<JSON5Parser>): Bytes | ThrownJson5ParseError {
    const buf = pinned(new Buf());
    // Fast path: nearly every identifier is all ASCII and has no escapes.
    const rest = cut(this.source, this.pos);
    let count = 0;
    for (const item of rest) {
      if (!isIdentContinueAscii(item)) break;
      count++;
    }
    if (count > 0 && !isAsciiDigit(rest[0]) && !(count < rest.length && (rest[count] === 92 || rest[count] >= 128))) {
      this.pos += count;
      if (this.asWritten) return cut(rest, 0, count);
      buf.add(cut(rest, 0, count));
      return babyVecIntoBumpSlice_U8(buf);
    }
    // First character must be IdentifierStart
    const startCp = this.readCodepoint();
    if (startCp === null) return new ThrownJson5ParseError(ParseError.InvalidIdentifier);
    if (startCp.cp === 92) {
      // Unicode escape in identifier
      const escapedCp = this.parseIdentifierUnicodeEscape();
      if (escapedCp instanceof ThrownJson5ParseError) return escapedCp;
      if (!isIdentifierStart(escapedCp >>> 0)) return new ThrownJson5ParseError(ParseError.InvalidIdentifier);
      const appendCodepoint = appendCodepointToUtf8(buf, escapedCp);
      if (appendCodepoint instanceof ThrownJson5ParseError) return appendCodepoint;
    } else if (isIdentifierStart(startCp.cp >>> 0)) {
      this.pos += startCp.len;
      const result = appendCodepointToUtf8(buf, startCp.cp);
      if (result instanceof ThrownJson5ParseError) return result;
    } else {
      return new ThrownJson5ParseError(ParseError.InvalidIdentifier);
    }
    // Continue characters
    while (this.pos < this.source.length) {
      const contCp = this.readCodepoint();
      if (contCp === null) break;
      if (contCp.cp === 92) {
        const escapedCp = this.parseIdentifierUnicodeEscape();
        if (escapedCp instanceof ThrownJson5ParseError) return escapedCp;
        if (!isIdentifierPart(escapedCp >>> 0)) return new ThrownJson5ParseError(ParseError.InvalidIdentifier);
        const appendCodepoint = appendCodepointToUtf8(buf, escapedCp);
        if (appendCodepoint instanceof ThrownJson5ParseError) return appendCodepoint;
      } else if (isIdentifierPart(contCp.cp >>> 0)) {
        this.pos += contCp.len;
        const result = appendCodepointToUtf8(buf, contCp.cp);
        if (result instanceof ThrownJson5ParseError) return result;
      } else {
        break;
      }
    }
    return babyVecIntoBumpSlice_U8(buf);
  }

  parseIdentifierUnicodeEscape(this: Pinned<JSON5Parser>): i32 | ThrownJson5ParseError {
    // We already consumed the '\', now expect 'u' + 4 hex digits
    // skip '\'
    this.pos++;
    if (this.pos >= this.source.length || this.source[this.pos] !== ch("u"))
      return new ThrownJson5ParseError(ParseError.InvalidUnicodeEscape);
    this.pos++;
    const result = this.readHex4();
    if (result instanceof ThrownJson5ParseError) return result;
    return result;
  }

  skipToEndOfLine(this: Pinned<JSON5Parser>): void {
    while (this.pos < this.source.length) {
      const cc = this.source[this.pos];
      if (cc === 10 || cc === 13) break;
      // Check for U+2028/U+2029 line terminators
      if (
        cc === 226 &&
        !this.isJsonc &&
        this.pos + 2 < this.source.length &&
        this.source[this.pos + 1] === 128 &&
        (this.source[this.pos + 2] === 168 || this.source[this.pos + 2] === 169)
      )
        break;
      this.pos++;
    }
  }

  skipBlockComment(this: Pinned<JSON5Parser>): true | ThrownJson5ParseError {
    while (this.pos < this.source.length) {
      if (this.source[this.pos] === ch("*") && this.pos + 1 < this.source.length && this.source[this.pos + 1] === ch("/")) {
        this.pos += 2;
        return true;
      }
      this.pos++;
    }
    return new ThrownJson5ParseError(ParseError.UnterminatedComment);
  }

  /**
   * Check if the current position has a multi-byte whitespace character.
   * Returns the number of bytes consumed, or 0 if not whitespace.
   */
  multiByteWhitespace(this: Pinned<JSON5Parser>): u8 {
    if (this.pos + 1 >= this.source.length) return 0;
    const b = this.source[this.pos];
    const b2 = this.source[this.pos + 1];
    // U+00A0 NBSP: C2 A0
    if (b === 194 && b2 === 160) return 2;
    if (this.pos + 2 >= this.source.length) return 0;
    const b3 = this.source[this.pos + 2];
    // U+FEFF BOM: EF BB BF
    if (b === 239 && b2 === 187 && b3 === 191) return 3;
    // U+2028 LS: E2 80 A8
    // U+2029 PS: E2 80 A9
    if (b === 226 && b2 === 128 && (b3 === 168 || b3 === 169)) return 3;
    // U+1680: E1 9A 80
    if (b === 225 && b2 === 154 && b3 === 128) return 3;
    // U+2000-U+200A: E2 80 80-8A
    if (b === 226 && b2 === 128 && b3 >= 128 && b3 <= 138) return 3;
    // U+202F: E2 80 AF
    if (b === 226 && b2 === 128 && b3 === 175) return 3;
    // U+205F: E2 81 9F
    if (b === 226 && b2 === 129 && b3 === 159) return 3;
    // U+3000: E3 80 80
    if (b === 227 && b2 === 128 && b3 === 128) return 3;
    return 0;
  }

  readHex4(this: Pinned<JSON5Parser>): i32 | ThrownJson5ParseError {
    "use inline";
    // 4 hex digits fit in 16 bits, cast is lossless
    const result = this.readHexDigits(4, ParseError.InvalidUnicodeEscape);
    if (result instanceof ThrownJson5ParseError) return result;
    return result | 0;
  }

  /**
   * Reads exactly `count` hex digits at `pos`. On failure `pos` is left on
   * the first byte that is not a hex digit (or at EOF), so the reported
   * error location points at the offending character.
   */
  readHexDigits(this: Pinned<JSON5Parser>, count: usize, err: ParseError): u32 | ThrownJson5ParseError {
    const [value, consumed]: [u32, usize] = parseHexPrefix(cut(this.source, this.pos), count);
    this.pos += consumed;
    if (consumed < count) return new ThrownJson5ParseError(err);
    return value;
  }

  readCodepoint(this: Pinned<JSON5Parser>): Codepoint | null {
    if (this.pos >= this.source.length) return null;
    const first = this.source[this.pos];
    if (first < 128) return new Codepoint(first, 1);
    const seqLen = wtf8ByteSequenceLength(first);
    if (this.pos + seqLen > this.source.length) return new Codepoint(first, 1);
    const bytes = zeros(4);
    bytes.set(cut(this.source, this.pos, this.pos + seqLen));
    const decoded = decodeWtf8RuneT<i32, typeof OfI32>(bytes, seqLen, -1, OfI32);
    if (decoded < 0) return new Codepoint(first, 1);
    return new Codepoint(decoded, seqLen);
  }
}

class Token implements Value {
  constructor(
    public loc: Loc,
    public data: TokenData,
  ) {}

  moved(): Token {
    return new Token(this.loc, this.data);
  }
}

const enum TokenDataKind {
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
type TokenData =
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

function tokenDataCanStartValue(self: TokenData): boolean {
  switch (self.kind) {
    case TokenDataKind.String:
    case TokenDataKind.Number:
    case TokenDataKind.Boolean:
    case TokenDataKind.Identifier:
    case TokenDataKind.Null:
    case TokenDataKind.LeftBrace:
    case TokenDataKind.LeftBracket:
      return true;
    case TokenDataKind.Eof:
    case TokenDataKind.RightBrace:
    case TokenDataKind.RightBracket:
    case TokenDataKind.Colon:
    case TokenDataKind.Comma:
    case TokenDataKind.LineComment:
    case TokenDataKind.BlockComment:
      return false;
  }
}

export const enum SourceTokenKind {
  LeftBrace,
  RightBrace,
  LeftBracket,
  RightBracket,
  Colon,
  Comma,
  String,
  /** Includes the sign. `Infinity` and `NaN` without a sign are identifiers. */
  Number,
  Boolean,
  Null,
  Identifier,
  LineComment,
  BlockComment,
}

export class SourceToken implements Value {
  constructor(
    readonly kind: SourceTokenKind,
    readonly start: usize,
    readonly end: usize,
    /** The value of a string or an identifier, with its escapes resolved. Empty for the other kinds. */
    readonly value: Bytes,
  ) {}
}

/**
 * With `isJsonc`, only `\n` and `\r` end a `//` comment, as in Microsoft's `jsonc-parser`. In JSON5, U+2028 and
 * U+2029 end one too. Returns `null` if the text is too long.
 */
export function newSourceTokens(text: Bytes, isJsonc: boolean): Pinned<JSON5Parser> | null {
  "use inline";
  if (text.length > 0x7fffffff) return null;
  return new JSON5Parser(
    /* source */ text,
    /* pos */ 0,
    init(),
    new Token(locDefault(), { kind: TokenDataKind.Eof }),
    /* asWritten */ true,
    isJsonc,
    /* notInJson */ null,
  );
}

const enum ParseError {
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
export type Json5Error =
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

const enum AddToLogError {
  OutOfMemory,
  StackOverflow,
}

/** The error's offset in the text and its message. Returns `null` for an error that isn't about the text. */
export function errorDescribe(self: Json5Error): [usize, Bytes] | null {
  let pos: usize;
  switch (self.kind) {
    case ErrorKind.Oom:
    case ErrorKind.StackOverflow:
      return null;
    case ErrorKind.UnexpectedCharacter:
      pos = self.pos;
      break;
    case ErrorKind.UnexpectedToken:
      pos = self.pos;
      break;
    case ErrorKind.UnexpectedEof:
      pos = self.pos;
      break;
    case ErrorKind.UnterminatedString:
      pos = self.pos;
      break;
    case ErrorKind.UnterminatedComment:
      pos = self.pos;
      break;
    case ErrorKind.UnterminatedObject:
      pos = self.pos;
      break;
    case ErrorKind.UnterminatedArray:
      pos = self.pos;
      break;
    case ErrorKind.UnterminatedEscape:
      pos = self.pos;
      break;
    case ErrorKind.InvalidNumber:
      pos = self.pos;
      break;
    case ErrorKind.LeadingZeros:
      pos = self.pos;
      break;
    case ErrorKind.InvalidHexNumber:
      pos = self.pos;
      break;
    case ErrorKind.InvalidHexEscape:
      pos = self.pos;
      break;
    case ErrorKind.InvalidUnicodeEscape:
      pos = self.pos;
      break;
    case ErrorKind.OctalEscape:
      pos = self.pos;
      break;
    case ErrorKind.ExpectedColon:
      pos = self.pos;
      break;
    case ErrorKind.ExpectedComma:
      pos = self.pos;
      break;
    case ErrorKind.ExpectedClosingBrace:
      pos = self.pos;
      break;
    case ErrorKind.ExpectedClosingBracket:
      pos = self.pos;
      break;
    case ErrorKind.InvalidIdentifier:
      pos = self.pos;
      break;
    case ErrorKind.TrailingData:
      pos = self.pos;
      break;
  }
  const error = self as Json5Error;
  let msg: Bytes;
  switch (error.kind) {
    case ErrorKind.Oom:
    case ErrorKind.StackOverflow:
      return null;
    case ErrorKind.UnexpectedCharacter:
      msg = letters("Unexpected character");
      break;
    case ErrorKind.UnexpectedToken:
      msg = letters("Unexpected token");
      break;
    case ErrorKind.UnexpectedEof:
      msg = letters("Unexpected end of input");
      break;
    case ErrorKind.UnterminatedString:
      msg = letters("Unterminated string");
      break;
    case ErrorKind.UnterminatedComment:
      msg = letters("Unterminated multi-line comment");
      break;
    case ErrorKind.UnterminatedObject:
      msg = letters("Unterminated object");
      break;
    case ErrorKind.UnterminatedArray:
      msg = letters("Unterminated array");
      break;
    case ErrorKind.UnterminatedEscape:
      msg = letters("Unexpected end of input in escape sequence");
      break;
    case ErrorKind.InvalidNumber:
      msg = letters("Invalid number");
      break;
    case ErrorKind.LeadingZeros:
      msg = letters("Leading zeros are not allowed in JSON5");
      break;
    case ErrorKind.InvalidHexNumber:
      msg = letters("Invalid hex number");
      break;
    case ErrorKind.InvalidHexEscape:
      msg = letters("Invalid hex escape");
      break;
    case ErrorKind.InvalidUnicodeEscape:
      msg = letters("Invalid unicode escape: expected 4 hex digits");
      break;
    case ErrorKind.OctalEscape:
      msg = letters("Octal escape sequences are not allowed in JSON5");
      break;
    case ErrorKind.ExpectedColon:
      msg = letters("Expected ':' after object key");
      break;
    case ErrorKind.ExpectedComma:
      msg = letters("Expected ','");
      break;
    case ErrorKind.ExpectedClosingBrace:
      msg = letters("Expected '}'");
      break;
    case ErrorKind.ExpectedClosingBracket:
      msg = letters("Expected ']'");
      break;
    case ErrorKind.InvalidIdentifier:
      msg = letters("Invalid identifier start character");
      break;
    case ErrorKind.TrailingData:
      msg = letters("Unexpected token after JSON5 value");
      break;
  }
  return [pos, msg];
}

function errorAddToLog(self: Json5Error, source: Pinned<Source>, log: Log): true | ThrownAddToLogError {
  const describe2 = errorDescribe(self);
  if (describe2 === null)
    return new ThrownAddToLogError(self.kind === ErrorKind.Oom ? AddToLogError.OutOfMemory : AddToLogError.StackOverflow);
  const [pos, msg] = describe2;
  log.addError(source, pos, msg);
  return true;
}

export const enum ExternalError {
  OutOfMemory,
  SyntaxError,
  StackOverflow,
}

function externalErrorFrom(): ExternalError {
  return ExternalError.SyntaxError;
}

export function errorFrom(e: ExternalError): ParsersErrorError {
  "use inline";
  switch (e) {
    case ExternalError.OutOfMemory:
      return { kind: ParsersErrorErrorKind.Alloc };
    case ExternalError.SyntaxError:
      return { kind: ParsersErrorErrorKind.SyntaxError };
    default:
      return { kind: ParsersErrorErrorKind.StackOverflow };
  }
}

class Codepoint implements Value {
  constructor(
    readonly cp: i32,
    readonly len: u8,
  ) {}
}

function appendCodepointToUtf8(buf: Pinned<Buf>, cp: i32): true | ThrownJson5ParseError {
  "use inline";
  if (cp < 0 || cp > 0x10ffff) return new ThrownJson5ParseError(ParseError.InvalidUnicodeEscape);
  const encoded = zeros(4);
  const len = encodeWtf8Rune(encoded, cp >>> 0);
  buf.add(cut(encoded, 0, len));
  return true;
}

function isIdentContinueAscii(c: u8): boolean {
  switch (c) {
    case 97:
    case 98:
    case 99:
    case 100:
    case 101:
    case 102:
    case 103:
    case 104:
    case 105:
    case 106:
    case 107:
    case 108:
    case 109:
    case 110:
    case 111:
    case 112:
    case 113:
    case 114:
    case 115:
    case 116:
    case 117:
    case 118:
    case 119:
    case 120:
    case 121:
    case 122:
    case 65:
    case 66:
    case 67:
    case 68:
    case 69:
    case 70:
    case 71:
    case 72:
    case 73:
    case 74:
    case 75:
    case 76:
    case 77:
    case 78:
    case 79:
    case 80:
    case 81:
    case 82:
    case 83:
    case 84:
    case 85:
    case 86:
    case 87:
    case 88:
    case 89:
    case 90:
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
    case 95:
    case 36:
      return true;
    default:
      return false;
  }
}

class ThrownAddToLogError implements Value {
  constructor(readonly error: AddToLogError) {}
}

export class ThrownExternalError implements Value {
  constructor(readonly error: ExternalError) {}
}

export class ThrownJson5Error implements Value {
  constructor(readonly error: Json5Error) {}
}

class ThrownJson5ParseError implements Value {
  constructor(readonly error: ParseError) {}
}

// From src/parsers/json5.rs:
// Parses JSON5 text into Expr AST values. JSON5 is a superset of JSON
// based on ECMAScript 5.1 that supports comments, trailing commas,
// unquoted keys, single-quoted strings, hex numbers, Infinity, NaN, etc.
