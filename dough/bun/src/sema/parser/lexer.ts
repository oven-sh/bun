"use on demand";
"use among threads";
import { Buf, charIn, fourBytes, stripPrefix, stripSuffix, stripSuffixBytes, trimAsciiEnd, utf8Of, zeros } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesNear,
  cut,
  endsWithText,
  isAsciiAlphanumeric,
  isAsciiDigit,
  isAsciiHexDigit,
  isText,
  kept,
  startsWith,
  startsWithText,
  storeWtf8,
} from "../../../rust/bytes.ts";
import { Ref, holdsFor, orNull, unreachable } from "../../../rust/core.ts";
import { Formatter, isAsciiCode } from "../../../rust/formatting.ts";
import { isAscii } from "../../../rust/highway.ts";
import {
  fromU32,
  isDigit,
  parseU32,
  saturatingAddI64,
  saturatingAddU32,
  saturatingMulI64,
  saturatingMulU32,
  toDigit,
} from "../../../rust/integers.ts";
import { ctz32 } from "../../../rust/numbers.ts";
import { floatIn } from "../../../rust/rare.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, filled, partitionPoint, pinned, vecOf } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { bitOf, ch, floatOf, i64, int, latin1, letters, subarray, u64, wrapU64 } from "dough";
import { jsxentityGet } from "../../ast/lexer-tables.ts";
import { RadixInteger, ThrownParseIntError, parseInt } from "../../bun-core/fmt.ts";
import {
  Cursor,
  NewCodePointIterator,
  containsChar,
  indexOf,
  indexOfAny,
  indexOfCharUsize,
  isValidUtf8,
  lastIndexOfAny,
} from "../../bun-core/string/immutable.ts";
import { isJsLineTerminator } from "../../bun-core/string/immutable/whitespace.ts";
import { pushCodepointWtf8Joined, pushWtf8 } from "../../bun-core/string/immutable/wtf8-text.ts";
import {
  isIdentifierPart,
  isIdentifierStart,
  isRecentIdentifierPart,
  isRecentIdentifierStart,
  isTypeScriptIdentifierPart,
  isWhiteSpaceLike,
  isWhiteSpaceSingleLine,
  isWhitespace as string_IsWhitespace,
} from "../../bun-core/string/index.ts";
import type { StackCheck } from "../../bun-core/util.ts";
import { i32TryFromTryFrom, i32TryFromWide } from "../../common/answers.ts";
import { init, isSafeToRecurse, withAtMost } from "../../model/core/util.ts";
import { type ScannerStops, stopsNext, stopsRun } from "../../model/highway.ts";
import { ATOM_NONE, type Intern, type SemaAtom } from "../atom.ts";
import {
  Comment,
  CommentDirective,
  CommentDirectiveKind,
  DIAGNOSTIC_NO_LENGTH,
  Diagnostic,
  DiagnosticKind,
  IGNORE_COMMENT_MARKER,
  NodeOrNameKind,
} from "../hir.ts";
import { Rejection } from "./index.ts";
import { decodeAsBunRun, pushAsBunRun, readAsBunRun } from "./lexer/runtime-text.ts";
import { type Names, Text, shortWords } from "./names.ts";
import { TokenT, keyword, tIsIdentifierOrKeyword, tIsReservedWord } from "./token.ts";
import { DEFAULT_THREAD_STACK_SIZE } from "../../threading/thread-pool.ts";

/** The class of a token's first byte, or of a byte between tokens. */
const enum First {
  Blank,
  LineFeed,
  CarriageReturn,
  Name,
  OpenParen,
  CloseParen,
  OpenBrace,
  CloseBrace,
  OpenBracket,
  CloseBracket,
  Semicolon,
  Comma,
  Colon,
  Tilde,
  At,
  Dot,
  Equals,
  Quote,
  Slash,
  Digit,
  Exclamation,
  Question,
  LessThan,
  GreaterThan,
  Plus,
  Minus,
  Asterisk,
  Percent,
  Ampersand,
  Bar,
  Caret,
  Backtick,
  Hash,
  Backslash,
  NotAscii,
  Invalid,
}

/** Indexed by byte. */
const FIRST: Lasting<First[]> = ((): Lasting<First[]> => {
  const table = filled(256, First.Invalid);
  let byte: u8 = 0;
  for (;;) {
    let x: First;
    matched: {
      switch (byte) {
        case ch(" "):
        case 9:
        case 11:
        case 12:
          x = First.Blank;
          break matched;
        case 10:
          x = First.LineFeed;
          break matched;
        case 13:
          x = First.CarriageReturn;
          break matched;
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
        case ch("_"):
        case ch("$"):
          x = First.Name;
          break matched;
        case ch("("):
          x = First.OpenParen;
          break matched;
        case ch(")"):
          x = First.CloseParen;
          break matched;
        case ch("{"):
          x = First.OpenBrace;
          break matched;
        case ch("}"):
          x = First.CloseBrace;
          break matched;
        case ch("["):
          x = First.OpenBracket;
          break matched;
        case ch("]"):
          x = First.CloseBracket;
          break matched;
        case ch(";"):
          x = First.Semicolon;
          break matched;
        case ch(","):
          x = First.Comma;
          break matched;
        case ch(":"):
          x = First.Colon;
          break matched;
        case ch("~"):
          x = First.Tilde;
          break matched;
        case ch("@"):
          x = First.At;
          break matched;
        case ch("."):
          x = First.Dot;
          break matched;
        case ch("="):
          x = First.Equals;
          break matched;
        case ch("'"):
        case ch('"'):
          x = First.Quote;
          break matched;
        case ch("/"):
          x = First.Slash;
          break matched;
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
          x = First.Digit;
          break matched;
        case ch("!"):
          x = First.Exclamation;
          break matched;
        case ch("?"):
          x = First.Question;
          break matched;
        case ch("<"):
          x = First.LessThan;
          break matched;
        case ch(">"):
          x = First.GreaterThan;
          break matched;
        case ch("+"):
          x = First.Plus;
          break matched;
        case ch("-"):
          x = First.Minus;
          break matched;
        case ch("*"):
          x = First.Asterisk;
          break matched;
        case ch("%"):
          x = First.Percent;
          break matched;
        case ch("&"):
          x = First.Ampersand;
          break matched;
        case ch("|"):
          x = First.Bar;
          break matched;
        case ch("^"):
          x = First.Caret;
          break matched;
        case ch("`"): {
          x = First.Backtick;
          break matched;
        }
        case ch("#"): {
          x = First.Hash;
          break matched;
        }
        case ch("\\"): {
          x = First.Backslash;
          break matched;
        }
      }
      if (byte >= 128) {
        x = First.NotAscii;
        break matched;
      }
      x = First.Invalid;
    }
    table[byte] = x;
    if (byte === 255) return table.slice();
    byte = (byte + 1) & 255;
  }
})();

const LEXER_FIRST_AT_HAND: Inline<Lasting<First[]>, 256> = FIRST.slice();

export class Lexer implements Value {
  constructor(
    /** The start of the token. */
    public start: u32,
    /** The end of the token. */
    public end: u32,
    /** The end of the previous token: `node.Pos()` of a node that starts with the token. */
    public fullStart: u32,
    /** The text of a name, keyword or bigint, or the value of a string or template piece. */
    public atom: SemaAtom,
    /** See `Parser::finish_node`. A node that starts after this offset can't affect any pending comment. */
    public maxRelevantNodeStart: u32,
    public token: TokenT,
    /** A line break precedes the token. */
    public newlineBefore: boolean,
    /** The name or keyword has a Unicode escape, or the template piece has an invalid escape. */
    public hasEscape: boolean,
    public rejection: Rejection | null,
    public number: number,
    readonly stackCheck: StackCheck,
    public src: Bytes,
    /**
     * Every scanned private name that wasn't declared by a class that has ended since, for
     * `hir::rare::ODD_PRIVATE_NAME`. `Atom::NONE` marks one after `super.`.
     */
    readonly privateNames: Inline<Pinned<Vec<SemaAtom>>>,
    /** `hir::File::comment_directives` */
    readonly commentDirectives: Inline<Pinned<Vec<CommentDirective>>>,
    /** `hir::File::ignore_comments` */
    readonly ignoreComments: Inline<Pinned<Vec<[u32, u32]>>>,
    /** The comments before the first token. */
    readonly leadingComments: Inline<Pinned<Vec<[u32, u32]>>>,
    /** `hir::File::comments` */
    readonly comments: Inline<Pinned<Vec<Comment>>>,
    /**
     * Errors that TypeScript's scanner reports about syntax ECMAScript allows outside strict mode: the message code,
     * start and end. Only filled in with `is_ecmascript`. Otherwise the text is rejected.
     */
    readonly flagged: Inline<Pinned<Vec<[u32, u32, u32]>>>,
    /**
     * The errors that [`Lexer::error`] reported and the parser hasn't taken yet (`Parser::take_scanner_errors`), in
     * the order they were reported.
     */
    readonly errors: Inline<Pinned<Records<Diagnostic>>>,
    /** `hir::File::jsdoc_asterisks`, in scan order: unsorted, and possibly with duplicates. */
    readonly jsdocAsterisks: Inline<Pinned<Vec<u32>>>,
    /** For each of `errors`, where the scan that reported it began. See [`Lexer::error`]. */
    readonly origins: Inline<Pinned<Vec<u32>>>,
    /** Scratch space for decoding values that have escapes. */
    readonly buffer: Inline<Pinned<Buf>>,
    /** Only filled in if `records_html_opens` is set. */
    readonly htmlOpens: Inline<Pinned<HtmlOpens>>,
    /** Computed for the whole text, even while `src` is cut short. */
    readonly stops: ScannerStops,
    readonly atoms: Intern,
    readonly names: Pinned<Names>,
    /** Where the text was rejected, and by which line of this crate. */
    public rejectedAt: [u32, string],
    /** The start of the last string whose contents are only printable ASCII, with no backslash. */
    public plainString: u32,
    /** `full_start` at that point. */
    public rejectedAfter: u32,
    /** `</` is one token. */
    public isJsx: boolean,
    /** `Dialect::ecmascript`, in a JavaScript file. */
    public isEcmascript: boolean,
    /** The goal symbol is Script. */
    public isScript: boolean,
    /** `Options::compiles`: text that is not UTF-8 is read as `bun run` reads it, so the value of every token is WTF-8, and the lines of JSX text are trimmed as `bun run` trims them. */
    public decodesIllFormedText: boolean,
    /** `Dialect::typescript_5` */
    public isTypescript5: boolean,
    /** `Dialect::babel` */
    public isBabel: boolean,
    /** `Dialect::oxc` */
    public isOxc: boolean,
    /** Records `<!--` positions in `html_opens`. The caller may reparse a text that has one as a script. */
    public recordsHtmlOpens: boolean,
    /**
     * While scanning the comments between two tokens: true if a line break was seen since the last comment, or since
     * the previous token if there was no comment yet.
     */
    public newlineSinceComment: boolean,
    /** `Options::attach_comments` */
    public attachComments: boolean,
    /** `hir::rare::LEGACY_OCTAL` */
    public hasLegacyOctal: boolean,
    /** A contextual keyword is written with an escape: `let`. */
    public hasEscapedKeyword: boolean,
    /** `Options::accepts_legacy_octal` */
    public acceptsLegacyOctal: boolean,
    /** `Options::recovers` */
    public recovers: boolean,
    /** `skipJSDocLeadingAsterisks`: the lexer is inside a type in a JSDoc comment. */
    public skipsJsdocAsterisks: boolean,
  ) {}

  moved(): Lexer {
    return new Lexer(
      this.start,
      this.end,
      this.fullStart,
      this.atom,
      this.maxRelevantNodeStart,
      this.token,
      this.newlineBefore,
      this.hasEscape,
      this.rejection,
      this.number,
      this.stackCheck,
      this.src,
      this.privateNames.moved(),
      this.commentDirectives.moved(),
      this.ignoreComments.moved(),
      this.leadingComments.moved(),
      this.comments.moved(),
      this.flagged.moved(),
      this.errors.moved(),
      this.jsdocAsterisks.moved(),
      this.origins.moved(),
      this.buffer.moved(),
      this.htmlOpens.copy(),
      this.stops,
      this.atoms,
      this.names,
      this.rejectedAt,
      this.plainString,
      this.rejectedAfter,
      this.isJsx,
      this.isEcmascript,
      this.isScript,
      this.decodesIllFormedText,
      this.isTypescript5,
      this.isBabel,
      this.isOxc,
      this.recordsHtmlOpens,
      this.newlineSinceComment,
      this.attachComments,
      this.hasLegacyOctal,
      this.hasEscapedKeyword,
      this.acceptsLegacyOctal,
      this.recovers,
      this.skipsJsdocAsterisks,
    );
  }

  readsHtmlComments(this: Pinned<Lexer>): boolean {
    return this.isScript || this.compiles();
  }

  isWhiteSpaceBetweenTokens(this: Pinned<Lexer>, c: i32): boolean {
    "use inline";
    if (this.decodesIllFormedText) return string_IsWhitespace(c);
    return isWhiteSpaceSingleLine(c);
  }

  htmlOpenError(this: Pinned<Lexer>, pos: usize): boolean {
    "use cold";
    return this.error(Rejection.UnexpectedCharacter, 1127, [pos, pos + 4], []);
  }

  decodeEscapedByte(this: Pinned<Lexer>, at: usize): [u32, usize] {
    "use inline";
    if (this.decodesIllFormedText) return decodeAsBunRun(at <= this.src.length ? cut(this.src, at) : NOTHING);
    return [65533, 1];
  }

  pushWritten(this: Pinned<Lexer>, written: Bytes, text: Pinned<Buf>): void {
    "use inline";
    if (this.decodesIllFormedText && !isAscii(written) && !lexerIsUtf8(written)) {
      pushAsBunRun(written, text);
      return;
    }
    text.add(written);
  }

  atomOfWritten(this: Pinned<Lexer>, start: usize, end: usize, isWellFormed: boolean): SemaAtom {
    const src = this.src;
    if (this.decodesIllFormedText && !isWellFormed) {
      const read = pinned(readAsBunRun(start <= end && end <= src.length ? cut(src, start, end) : NOTHING));
      return this.names.atom(Text.notInSource(src, read.bytes()), this.atoms);
    }
    return this.names.atom(Text.fromSource(src, start, end), this.atoms);
  }

  templateRaw(this: Pinned<Lexer>): SemaAtom {
    const text = this.text();
    const token = this.token;
    let closerLen: usize;
    if (token === TokenT.TemplateHead || token === TokenT.TemplateMiddle) {
      closerLen = 2;
    } else if (token === TokenT.NoSubstitutionTemplate || token === TokenT.TemplateTail) {
      closerLen = bitOf(text.length > 0 && text[text.length - 1] === ch("`"));
    } else {
      return ATOM_NONE;
    }
    const to = Math.max(text.length - closerLen, 0);
    const piece: Bytes = 1 <= to && to <= text.length ? cut(text, 1, to) : NOTHING;
    if (indexOfAny(piece, letters("\\\r")) === null) return this.atom;
    const raw = pinned(this.buffer.taken());
    raw.length = 0;
    let rest: Bytes = piece;
    for (;;) {
      const at: usize | null = indexOfCharUsize(rest, 13);
      if (at === null) break;
      this.pushWritten(cut(rest, 0, at), raw);
      raw.push(10);
      rest = cut(rest, at + 1);
      rest = stripPrefix(rest, "\n") ?? rest;
    }
    this.pushWritten(rest, raw);
    const atom = this.names.atom(Text.notInSource(this.src, raw.bytes()), this.atoms);
    this.buffer.become(raw);
    return atom;
  }

  jsxTextValue(this: Pinned<Lexer>, text: Bytes): Buf {
    "use inline";
    if (this.decodesIllFormedText) return fixWhitespaceAndDecodeJsxEntities(text, string_IsWhitespace);
    return fixWhitespaceAndDecodeJsxEntities(text, isWhiteSpaceSingleLine);
  }

  jsxAttributeText(this: Pinned<Lexer>): SemaAtom {
    const token = this.text();
    const afterQuote: Bytes = 1 <= token.length ? cut(token, 1) : NOTHING;
    const written = stripSuffixBytes(afterQuote, 1 <= token.length ? cut(token, 0, 1) : NOTHING) ?? afterQuote;
    const hasBackslash = containsChar(written, ch("\\"));
    let needsDecoding = written.some(x => x === ch("&") || x >= 128);
    if (!needsDecoding) {
      let holds = hasBackslash;
      if (holds) {
        const count = Math.min(written.length, written.length - 1);
        let found: boolean = false;
        for (let i = 0; i < count; i++) {
          const it = written[i];
          const item = written[1 + i];
          let holds: boolean;
          switch (item) {
            case 117:
            case 0:
            case 8:
            case 9:
            case 11:
            case 12:
              if (it === 92) {
                holds = true;
                break;
              }
              holds = false;
              break;
            default:
              holds = false;
          }
          if (holds) {
            found = true;
            break;
          }
        }
        holds = found;
      }
      needsDecoding = holds;
    }
    if (needsDecoding) {
      const decoded = isUtf8(written)
        ? pinned(fixWhitespaceAndDecodeJsxEntities(written, string_IsWhitespace))
        : pinned(fixWhitespaceAndDecodeJsxEntities(readAsBunRun(written).bytes(), string_IsWhitespace));
      return this.names.atom(Text.notInSource(this.src, decoded.bytes()), this.atoms);
    }
    if (!hasBackslash) return this.atom;
    const from = this.start + 1;
    const text = Text.fromSource(this.src, from, from + written.length);
    return this.names.atom(text, this.atoms);
  }

  /** The file is JavaScript parsed for `bun compile`. */
  compiles(this: Pinned<Lexer>): boolean {
    return this.decodesIllFormedText && this.isEcmascript;
  }

  static new(src: Bytes, stops: ScannerStops, atoms: Intern, names: Pinned<Names>): Lexer {
    "use inline";
    // Use at most the stack size of a thread in Bun's pool. On a larger stack, the rest is left for the code
    // that walks the tree.
    const rejectedAt = "";
    const stackCheck = withAtMost(init(), DEFAULT_THREAD_STACK_SIZE);
    return new Lexer(
      /* start */ 0,
      /* end */ 0,
      /* fullStart */ 0,
      ATOM_NONE,
      /* maxRelevantNodeStart */ 0,
      TokenT.Eof,
      /* newlineBefore */ false,
      /* hasEscape */ false,
      /* rejection */ null,
      /* number */ 0,
      stackCheck,
      src,
      /* privateNames */ new Vec<u32>(),
      new Vec<CommentDirective>(),
      /* ignoreComments */ new Vec<[u32, u32]>(),
      /* leadingComments */ new Vec<[u32, u32]>(),
      /* comments */ new Vec<Comment>(),
      /* flagged */ new Vec<[u32, u32, u32]>(),
      /* errors */ new Records<Diagnostic>(),
      /* jsdocAsterisks */ new Vec<u32>(),
      /* origins */ new Vec<u32>(),
      new Buf(),
      HtmlOpens.default(),
      stops,
      atoms,
      names,
      [0, rejectedAt],
      /* plainString */ 0xffffffff,
      /* rejectedAfter */ 0,
      /* isJsx */ false,
      /* isEcmascript */ false,
      /* isScript */ false,
      /* decodesIllFormedText */ false,
      /* isTypescript5 */ false,
      /* isBabel */ false,
      /* isOxc */ false,
      /* recordsHtmlOpens */ false,
      /* newlineSinceComment */ false,
      /* attachComments */ false,
      /* hasLegacyOctal */ false,
      /* hasEscapedKeyword */ false,
      /* acceptsLegacyOctal */ false,
      /* recovers */ false,
      /* skipsJsdocAsterisks */ false,
    );
  }

  mark(this: Pinned<Lexer>): Mark {
    "use inline";
    return new Mark(this.token, this.newlineBefore, this.hasEscape, this.start, this.end, this.fullStart, this.atom, this.number);
  }

  reset(this: Pinned<Lexer>, mark: Mark): void {
    "use inline";
    this.token = mark.token;
    this.newlineBefore = mark.newlineBefore;
    this.hasEscape = mark.hasEscape;
    this.start = mark.start;
    this.end = mark.end;
    this.fullStart = mark.fullStart;
    this.atom = mark.atom;
    this.number = mark.number;
    if (this.comments.length > 0 && this.comments.room[this.comments.length - 1].pos >= mark.end) this.discardCommentsFrom(mark.end);
    if (this.flagged.length > 0 && this.flagged.room[this.flagged.length - 1][1] >= mark.end) this.discardFlaggedFrom(mark.end);
    if (this.errors.length !== 0) this.discardErrorsFrom(saturatingAddU32(mark.start, 1));
  }

  /** Drops the errors from scans that began at `pos` or later, because those scans will run again. */
  discardErrorsFrom(this: Pinned<Lexer>, pos: u32): void {
    "use cold";
    const keepLen = partitionPoint(this.origins.room, 0, this.origins.length, given => given < pos);
    this.errors.truncate(keepLen);
    this.origins.truncate(keepLen);
  }

  /**
   * `s.errorAt(message, pos, length)`: reports message `code` with `args`, from `start` to `end`. Returns true if
   * the scanner continues. Without recovery it rejects the text for `why` and returns false, and the caller has to
   * return.
   */
  error(this: Pinned<Lexer>, why: Rejection, code: u32, given: [usize, usize], args: Lasting<Bytes[]>): boolean {
    "use cold";
    const [start, end] = given;
    if (!this.recovers) {
      this.reject(why);
      return false;
    }
    const at: [u32, u32] = start === end ? [start >>> 0, DIAGNOSTIC_NO_LENGTH] : [start >>> 0, end >>> 0];
    // A scan begins at the end of the previous token. A rescan of the current token begins just after its start.
    const origin = this.fullStart === this.end ? this.fullStart : saturatingAddU32(this.start, 1);
    // The parser has already taken the other errors.
    this.origins.truncate(this.errors.length);
    this.origins.push(origin);
    this.errors.push(Diagnostic.new(DiagnosticKind.Parse, at, code, args));
    return true;
  }

  /**
   * Takes the reported errors. "Keywords cannot contain escape characters." about the current token stays behind,
   * because `nextToken` only reports it when it moves past the token.
   */
  takeErrors(this: Pinned<Lexer>): Records<Diagnostic> {
    "use cold";
    const drained = pinned(this.errors.taken());
    if (drained.length > 0) {
      const it = drained.room[drained.length - 1];
      if (it.code === 1260 && it.start === this.start) {
        const pending: Pinned<Diagnostic> | null = drained.length > 0 ? drained.pop() : null;
        if (pending !== null) {
          const at = drained.length;
          const origin = at < this.origins.length ? this.origins.room[at] : this.fullStart;
          this.origins.length = 0;
          this.origins.push(origin);
          this.errors.push(pending);
        }
      }
    }
    return drained.moved();
  }

  /**
   * `nextTokenWithoutCheck`: the token is used as a name, so that error about it is dropped. Returns true if the
   * error was still here.
   */
  discardEscapedKeywordError(this: Pinned<Lexer>): boolean {
    "use cold";
    const isPending =
      this.errors.length > 0 && holdsFor(this.errors.room[this.errors.length - 1], it => it.code === 1260 && it.start === this.start);
    if (isPending) this.errors.length > 0 ? pinned(this.errors.pop()) : null;
    return isPending;
  }

  /** `Lexer.error`, for code that only runs with recovery. */
  report(this: Pinned<Lexer>, code: u32, at: [usize, usize], args: Lasting<Bytes[]>): void {
    "use cold";
    this.error(Rejection.Unsupported, code, at, args);
  }

  discardFlaggedFrom(this: Pinned<Lexer>, pos: u32): void {
    "use cold";
    const keepLen = partitionPoint(this.flagged.room, 0, this.flagged.length, it => it[1] < pos);
    this.flagged.truncate(keepLen);
  }

  /** Adds an entry to `flagged`. Returns false if the caller has to reject the text instead. */
  flag(this: Pinned<Lexer>, code: u32, start: usize, end: usize): boolean {
    "use cold";
    if (this.isEcmascript && !this.compiles()) this.flagged.push([code, start >>> 0, end >>> 0]);
    this.hasLegacyOctal ||= this.compiles() || this.acceptsLegacyOctal;
    return this.isEcmascript || this.acceptsLegacyOctal;
  }

  /** Drops the comments from `pos` on. That text is scanned again, possibly as something else. */
  discardCommentsFrom(this: Pinned<Lexer>, pos: u32): void {
    "use cold";
    const keepLen = partitionPoint(this.comments.room, 0, this.comments.length, comment => comment.pos < pos);
    this.comments.truncate(keepLen);
  }

  /** Forgets the comments from `pos` on, which is the end of a token. */
  discardTriviaFrom(this: Pinned<Lexer>, pos: u32): void {
    this.discardCommentsFrom(pos);
    const directives = partitionPoint(this.commentDirectives.room, 0, this.commentDirectives.length, it => it.start < pos);
    this.commentDirectives.truncate(directives);
    const ignored = partitionPoint(this.ignoreComments.room, 0, this.ignoreComments.length, it => it[0] < pos);
    this.ignoreComments.truncate(ignored);
  }

  /** Returns the text of `atom`, which came from a token of this file. Empty for `Atom.NONE`. */
  textOf(this: Pinned<Lexer>, atom: SemaAtom): Bytes {
    "use inline";
    if (this.names.isOwn) return this.names.bytes(atom, this.src);
    return this.atoms.bytes(atom);
  }

  /** Gives up on the file, or on the speculative parse in progress. */
  reject(this: Pinned<Lexer>, why: Rejection): void {
    "use cold";
    if (this.rejection === null) {
      this.rejection = why;
      this.rejectedAt = [this.start, ""];
      this.rejectedAfter = this.fullStart;
    }
    this.token = TokenT.Eof;
    this.start = this.src.length >>> 0;
    this.end = this.start;
  }

  /** Stops reading the text. */
  stop(this: Pinned<Lexer>): void {
    this.token = TokenT.Eof;
  }

  /** Makes the scan for the first token start at `pos`. */
  startAt(this: Pinned<Lexer>, pos: u32): void {
    this.end = pos;
  }

  /** From now on the text ends where `src` ends: before a comment's `* /`, or at the end of the file. */
  setSrc(this: Pinned<Lexer>, src: Bytes): void {
    this.src = src;
  }

  /** The text of the token. */
  text(this: Pinned<Lexer>): Bytes {
    "use inline";
    return this.start <= this.end && this.end <= this.src.length ? cut(this.src, this.start, this.end) : NOTHING;
  }

  /**
   * Returns the first byte of the next token if it follows the current token directly or after one space. Returns 0
   * if more than that separates them, or if the byte doesn't determine the token.
   */
  firstByteOfNext(this: Pinned<Lexer>): u8 {
    const rest = this.end <= this.src.length ? cut(this.src, this.end) : NOTHING;
    if (this.readsHtmlComments()) return 0;
    if (
      (rest.length >= 2 && rest[0] === ch(" ") && (rest[1] === ch("/") || rest[1] === ch("\\"))) ||
      (rest.length >= 1 && (rest[0] === ch("/") || rest[0] === ch("\\")))
    )
      return 0;
    if (
      (rest.length >= 2 && rest[0] === ch(" ") && rest[1] >= ch("!") && rest[1] <= ch("~")) ||
      (rest.length >= 1 && rest[0] >= ch("!") && rest[0] <= ch("~"))
    ) {
      const first =
        rest.length >= 2 && rest[0] === ch(" ") && rest[1] >= ch("!") && rest[1] <= ch("~")
          ? rest[1]
          : rest.length >= 1 && rest[0] >= ch("!") && rest[0] <= ch("~")
            ? rest[0]
            : unreachable();
      return first;
    }
    // `<!--` starts a comment.
    return 0;
  }

  /** At a `const`: true if the next bytes rule out a following `enum` without a scan. False means one may follow. */
  isConstBeforeBinding(this: Pinned<Lexer>): boolean {
    if (!(this.end <= this.src.length && this.src.length - this.end >= 2 && this.src[this.end] === ch(" "))) return false;
    const first = this.src[this.end + 1];
    switch (first) {
      case 97:
      case 98:
      case 99:
      case 100:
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
      case 95:
      case 36:
      case 123:
      case 91:
        return true;
      default:
        return false;
    }
  }

  set(this: Pinned<Lexer>, token: TokenT, start: usize, end: usize): void {
    "use inline";
    this.token = token;
    this.start = start >>> 0;
    this.end = end >>> 0;
  }

  at(this: Pinned<Lexer>, pos: usize): u8 {
    "use inline";
    // No token contains a zero byte outside a string or a comment, so 0 can represent the end.
    return pos < this.src.length ? this.src[pos] : 0;
  }

  /** Scans the next token. */
  next(this: Pinned<Lexer>): void {
    "use inline";
    this.fullStart = this.end;
    this.newlineBefore = false;
    this.scan(this.end);
  }

  /** Scans the token whose full start is `pos`. */
  seek(this: Pinned<Lexer>, pos: u32): void {
    "use cold";
    const start = Math.max(pos - 1, 0);
    const base = this.mark();
    this.reset(new Mark(base.token, base.newlineBefore, base.hasEscape, start, /* end */ pos, base.fullStart, base.atom, base.number));
    this.next();
  }

  /**
   * Scans the token at `pos`, or after the whitespace and comments there. Every call it makes is a tail call, so it
   * doesn't have to save any registers.
   */
  scan(this: Pinned<Lexer>, pos: usize): void {
    const src = this.src;
    for (;;) {
      const at = pos;
      if (at >= src.length) {
        this.set(TokenT.Eof, src.length, src.length);
        return;
      }
      const byte = src[at];
      const next = pos + 1;
      switch (LEXER_FIRST_AT_HAND[byte]) {
        case First.Blank:
          pos = next;
          continue;
        case First.LineFeed:
          // How far a line is indented is hard to predict, so the indentation isn't skipped byte by byte.
          this.newlineBefore = true;
          pos = stopsNext(this.stops.afterBlanks, next);
          continue;
        case First.CarriageReturn:
          this.newlineBefore = true;
          pos = next;
          continue;
        case First.Name:
          this.withName(pos);
          return;
        case First.OpenParen:
          this.set(TokenT.OpenParen, pos, next);
          break;
        case First.CloseParen:
          this.set(TokenT.CloseParen, pos, next);
          break;
        case First.OpenBrace:
          this.set(TokenT.OpenBrace, pos, next);
          break;
        case First.CloseBrace:
          this.set(TokenT.CloseBrace, pos, next);
          break;
        case First.OpenBracket:
          this.set(TokenT.OpenBracket, pos, next);
          break;
        case First.CloseBracket:
          this.set(TokenT.CloseBracket, pos, next);
          break;
        case First.Semicolon:
          this.set(TokenT.Semicolon, pos, next);
          break;
        case First.Comma:
          this.set(TokenT.Comma, pos, next);
          break;
        case First.Colon:
          this.set(TokenT.Colon, pos, next);
          break;
        case First.Tilde:
          this.set(TokenT.Tilde, pos, next);
          break;
        case First.At:
          this.set(TokenT.At, pos, next);
          break;
        case First.Dot: {
          const c = next < src.length ? src[next] : 0;
          matched2: {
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
                this.withNumber(pos);
                return;
              case ch("."): {
                const at = next + 1;
                if ((at < src.length ? src[at] : 0) === ch(".")) {
                  this.set(TokenT.DotDotDot, pos, pos + 3);
                  break matched2;
                }
                break;
              }
            }
            this.set(TokenT.Dot, pos, next);
          }
          break;
        }
        case First.Equals:
          switch (next < src.length ? src[next] : 0) {
            case ch("="): {
              const at = next + 1;
              if ((at < src.length ? src[at] : 0) !== ch("=")) {
                this.set(TokenT.EqualsEquals, pos, pos + 2);
                break;
              }
              const at2 = pos + 3;
              if ((at2 < src.length ? src[at2] : 0) === ch("=")) {
                this.scanAtPossibleConflictMarker(pos);
                return;
              }
              this.set(TokenT.EqualsEqualsEquals, pos, pos + 3);
              break;
            }
            case ch(">"):
              this.set(TokenT.EqualsGreaterThan, pos, pos + 2);
              break;
            default:
              this.set(TokenT.Equals, pos, next);
          }
          break;
        case First.Quote:
          this.string(pos, byte);
          return;
        case First.Slash: {
          const c = next < src.length ? src[next] : 0;
          if (c === ch("/") || c === ch("*")) {
            this.scanAfterComments(pos);
            return;
          }
          if (c === ch("=")) this.set(TokenT.SlashEquals, pos, pos + 2);
          else this.set(TokenT.Slash, pos, next);
          break;
        }
        case First.Digit:
          this.withNumber(pos);
          return;
        case First.Exclamation: {
          const at = next + 1;
          const c = next < src.length ? src[next] : 0;
          const c2 = at < src.length ? src[at] : 0;
          if (c === ch("=") && c2 === ch("=")) this.set(TokenT.ExclamationEqualsEquals, pos, pos + 3);
          else if (c === ch("=")) this.set(TokenT.ExclamationEquals, pos, pos + 2);
          else this.set(TokenT.Exclamation, pos, next);
          break;
        }
        case First.Question: {
          const at = next + 1;
          const c = next < src.length ? src[next] : 0;
          const after = at < src.length ? src[at] : 0;
          if (c === ch(".") && !isAsciiDigit(after)) this.set(TokenT.QuestionDot, pos, pos + 2);
          else if (c === ch("?") && after === ch("=")) this.set(TokenT.QuestionQuestionEquals, pos, pos + 3);
          else if (c === ch("?")) this.set(TokenT.QuestionQuestion, pos, pos + 2);
          else this.set(TokenT.Question, pos, next);
          break;
        }
        case First.LessThan: {
          const at = next + 1;
          const c = next < src.length ? src[next] : 0;
          const after = at < src.length ? src[at] : 0;
          if (c === ch("<") && after === ch("<")) {
            const at = pos + 3;
            if ((at < src.length ? src[at] : 0) === ch("<")) {
              this.scanAtPossibleConflictMarker(pos);
              return;
            }
          }
          if (c === ch("<") && after === ch("=")) {
            this.set(TokenT.LessThanLessThanEquals, pos, pos + 3);
          } else if (c === ch("<")) {
            this.set(TokenT.LessThanLessThan, pos, pos + 2);
          } else if (c === ch("=")) {
            this.set(TokenT.LessThanEquals, pos, pos + 2);
          } else if (c === ch("/") && this.isJsx && !this.isEcmascript && after !== ch("*")) {
            this.set(TokenT.LessThanSlash, pos, pos + 2);
          } else {
            if (c === ch("!") && after === ch("-")) {
              if (this.readsHtmlComments() || this.recordsHtmlOpens) {
                const at = pos + 3;
                if ((at < src.length ? src[at] : 0) === ch("-")) {
                  this.scanAtHtmlOpen(pos);
                  return;
                }
              }
            }
            this.set(TokenT.LessThan, pos, next);
          }
          break;
        }
        case First.GreaterThan:
          // The parser rescans for `>=`, `>>` and so on where they're allowed.
          if ((next < src.length ? src[next] : 0) === ch(">")) {
            const to = pos + 4;
            if (pos <= to && to <= src.length && isText(cut(src, pos, to), ">>>>")) {
              this.scanAtPossibleConflictMarker(pos);
              return;
            }
          }
          this.set(TokenT.GreaterThan, pos, next);
          break;
        case First.Plus: {
          const c = next < src.length ? src[next] : 0;
          if (c === ch("+")) this.set(TokenT.PlusPlus, pos, pos + 2);
          else if (c === ch("=")) this.set(TokenT.PlusEquals, pos, pos + 2);
          else this.set(TokenT.Plus, pos, next);
          break;
        }
        case First.Minus: {
          const at = next + 1;
          const c = next < src.length ? src[next] : 0;
          const c2 = at < src.length ? src[at] : 0;
          if (c === ch("-") && c2 === ch(">") && this.readsHtmlComments() && (this.newlineBefore || this.fullStart === 0)) {
            // Only whitespace and comments precede it on its line.
            this.scanAfterComments(pos);
            return;
          }
          if (c === ch("-")) this.set(TokenT.MinusMinus, pos, pos + 2);
          else if (c === ch("=")) this.set(TokenT.MinusEquals, pos, pos + 2);
          else this.set(TokenT.Minus, pos, next);
          break;
        }
        case First.Asterisk: {
          const at = next + 1;
          const c = next < src.length ? src[next] : 0;
          const c2 = at < src.length ? src[at] : 0;
          if (c === ch("*") && c2 === ch("=")) {
            this.set(TokenT.AsteriskAsteriskEquals, pos, pos + 3);
          } else if (c === ch("*")) {
            this.set(TokenT.AsteriskAsterisk, pos, pos + 2);
          } else if (c === ch("=")) {
            this.set(TokenT.AsteriskEquals, pos, pos + 2);
          } else {
            if (this.newlineBefore && this.skipsJsdocAsterisks) {
              this.scanAtJsdocAsterisk(pos);
              return;
            }
            this.set(TokenT.Asterisk, pos, next);
          }
          break;
        }
        case First.Percent:
          if ((next < src.length ? src[next] : 0) === ch("=")) this.set(TokenT.PercentEquals, pos, pos + 2);
          else this.set(TokenT.Percent, pos, next);
          break;
        case First.Ampersand: {
          const at = next + 1;
          const c = next < src.length ? src[next] : 0;
          const c2 = at < src.length ? src[at] : 0;
          if (c === ch("&") && c2 === ch("=")) this.set(TokenT.AmpersandAmpersandEquals, pos, pos + 3);
          else if (c === ch("&")) this.set(TokenT.AmpersandAmpersand, pos, pos + 2);
          else if (c === ch("=")) this.set(TokenT.AmpersandEquals, pos, pos + 2);
          else this.set(TokenT.Ampersand, pos, next);
          break;
        }
        case First.Bar: {
          const at = next + 1;
          const c = next < src.length ? src[next] : 0;
          const c2 = at < src.length ? src[at] : 0;
          if (c === ch("|") && c2 === ch("|")) {
            const at = pos + 3;
            if ((at < src.length ? src[at] : 0) === ch("|")) {
              this.scanAtPossibleConflictMarker(pos);
              return;
            }
          }
          if (c === ch("|") && c2 === ch("=")) this.set(TokenT.BarBarEquals, pos, pos + 3);
          else if (c === ch("|")) this.set(TokenT.BarBar, pos, pos + 2);
          else if (c === ch("=")) this.set(TokenT.BarEquals, pos, pos + 2);
          else this.set(TokenT.Bar, pos, next);
          break;
        }
        case First.Caret:
          if ((next < src.length ? src[next] : 0) === ch("=")) this.set(TokenT.CaretEquals, pos, pos + 2);
          else this.set(TokenT.Caret, pos, next);
          break;
        case First.Backtick:
          this.template(pos, true);
          return;
        case First.Hash:
          this.hash(pos);
          return;
        case First.Backslash:
          this.nameSlow(pos, pos);
          return;
        case First.NotAscii:
          this.scanAfterComments(pos);
          return;
        default:
          this.invalidCharacter(Rejection.UnexpectedCharacter, pos);
          return;
      }
      return;
    }
  }

  /** See `Parser.isTooDeep`. */
  isTooDeep(this: Pinned<Lexer>): boolean {
    "use inline";
    if (isSafeToRecurse(this.stackCheck)) return false;
    this.reject(Rejection.TooDeep);
    return true;
  }

  /** The `default:` case of `Scan`, at a character that can't start a token. Go decodes invalid UTF-8 as U+FFFD. */
  invalidCharacter(this: Pinned<Lexer>, why: Rejection, pos: usize): void {
    "use cold";
    if (!this.recovers) {
      this.reject(why);
      return;
    }
    const src = this.src;
    const x = decode(pos <= src.length ? cut(src, pos) : NOTHING);
    if (x !== null) {
      const [c, len] = x;
      if (c !== 65533) {
        this.report(1127, [pos, pos + len], []);
        this.set(TokenT.Invalid, pos, pos + len);
        return;
      }
    }
    // "File appears to be binary."
    this.report(1490, [0, 0], []);
    this.set(TokenT.NotText, pos, src.length);
  }

  /**
   * At a comment or a non-ASCII character: scans the token after it and after any whitespace and comments that
   * follow.
   */
  scanAfterComments(this: Pinned<Lexer>, pos: usize): void {
    "use noinline";
    const first = this.comments.length;
    // The start of the file counts as a line break.
    this.newlineSinceComment = this.newlineBefore || this.fullStart === 0;
    this.skipCommentsAndScan(pos);
    const nextTokenStart = this.start;
    const comments: Lasting<Comment[]> = first <= this.comments.length ? subarray(this.comments.room, first, this.comments.length) : [];
    for (let i = 0; i < comments.length; i++) comments[i] = comments[i].withNextTokenStart(nextTokenStart);
    const last = comments.length - 1;
    if (comments.length > 0) comments[last] = comments[last].withHasNewlineAfter(this.newlineSinceComment || !comments[last].isBlock);
  }

  /**
   * Skips the comments in a loop instead of recursing, because not every build turns a tail call into a jump and a
   * file can start with thousands of comments.
   */
  skipCommentsAndScan(this: Pinned<Lexer>, pos: usize): void {
    if (this.isTooDeep()) return;
    for (;;) {
      const x = this.at(pos);
      let end: usize | null;
      matched: {
        switch (x) {
          case ch("/"): {
            const x = this.at(pos + 1);
            if (x === ch("/")) {
              end = this.lineComment(pos);
            } else if (x === ch("*")) {
              end = this.blockComment(pos);
            } else {
              this.scan(pos);
              return;
            }
            break matched;
          }
          case 10:
            this.newlineBefore = true;
            this.newlineSinceComment = true;
            end = stopsNext(this.stops.afterBlanks, pos + 1);
            break matched;
          case 13:
            this.newlineBefore = true;
            this.newlineSinceComment = true;
            end = pos + 1;
            break matched;
          case ch(" "):
          case 9:
          case 11:
          case 12:
            end = pos + 1;
            break matched;
          case ch("<"):
          case ch("-"):
          case ch("#"): {
            const end2 = this.endOfHtmlOrHashbangComment(pos);
            if (end2 !== null) {
              if (this.compiles() && this.at(pos) === ch("<") && !this.htmlOpenError(pos)) return;
              // A formatter has to print `<!-- comment` and `--> comment` too.
              if (this.attachComments && this.at(pos) !== ch("#")) this.noteComment(pos, end2, CommentForm.Line);
              end = end2;
            } else {
              this.scan(pos);
              return;
            }
            break matched;
          }
        }
        if (x >= 128) {
          end = this.notAscii(pos);
          break matched;
        }
        this.scan(pos);
        return;
      }
      // `null` means the token is already set.
      if (end !== null) pos = end;
      else return;
    }
  }

  /**
   * Scans at a `<!--`, in a script or with `recordsHtmlOpens` set. In a script it starts a comment. Otherwise its
   * position is recorded and it's scanned as `<`.
   */
  scanAtHtmlOpen(this: Pinned<Lexer>, pos: usize): void {
    "use cold";
    if (this.readsHtmlComments()) {
      this.scanAfterComments(pos);
      return;
    }
    if (this.htmlOpens.first === null) this.htmlOpens.first = pos >>> 0;
    if (this.newlineBefore || this.fullStart === 0) {
      if (this.htmlOpens.firstOnItsLine === null) this.htmlOpens.firstOnItsLine = pos >>> 0;
    }
    this.set(TokenT.LessThan, pos, pos + 1);
  }

  /**
   * `Scan`, at a `*` after a line break, with `skipJSDocLeadingAsterisks`: the first one in a token's trivia is
   * trivia too (`TokenFlagsPrecedingJSDocLeadingAsterisks`).
   */
  scanAtJsdocAsterisk(this: Pinned<Lexer>, pos: usize): void {
    "use cold";
    if (this.isTooDeep()) return;
    const at = pos >>> 0;
    const fullStart = this.fullStart;
    // Trivia can be scanned twice. The second time, the last recorded asterisk is this one or a later one.
    if (this.jsdocAsterisks.length > 0) {
      const last = this.jsdocAsterisks.room[this.jsdocAsterisks.length - 1];
      if (fullStart <= last && last < at) {
        this.set(TokenT.Asterisk, pos, pos + 1);
        return;
      }
    }
    this.jsdocAsterisks.push(at);
    this.scan(pos + 1);
  }

  /**
   * At a non-ASCII character: returns its end if it's whitespace or a line break. Otherwise scans the name it
   * starts, or rejects the text, and returns `null`.
   */
  notAscii(this: Pinned<Lexer>, pos: usize): usize | null {
    "use cold";
    const decode2 = decode(cut(this.src, pos));
    if (decode2 === null) {
      this.invalidCharacter(Rejection.NotUtf8, pos);
      return null;
    }
    const [c, len] = decode2;
    if (c === 8232 || c === 8233) {
      this.newlineBefore = true;
      this.newlineSinceComment = true;
    } else if (!this.isWhiteSpaceBetweenTokens(c | 0)) {
      this.nameSlow(pos, pos);
      return null;
    }
    return pos + len;
  }

  /** Returns the end of the line at `pos` if a `<!--`, `-->` or `#!` there makes the rest of the line a comment. */
  endOfHtmlOrHashbangComment(this: Pinned<Lexer>, pos: usize): usize | null {
    "use cold";
    const rest = cut(this.src, pos);
    // Only whitespace and comments precede it on its line.
    const readsHtmlComments = this.readsHtmlComments();
    const isComment =
      (readsHtmlComments && startsWithText(rest, "<!--")) ||
      (readsHtmlComments && startsWithText(rest, "-->")
        ? this.newlineBefore || this.fullStart === 0
        : startsWithText(rest, "#!") && (pos === 0 || (pos === 3 && startsWithText(this.src, "\xef\xbb\xbf"))));
    return isComment ? this.endOfLine(pos) : null;
  }

  /** `isConflictMarkerTrivia` */
  isConflictMarker(this: Pinned<Lexer>, pos: usize): boolean {
    const src = this.src;
    const isFirstInLine = pos === 0 || holdsFor(pos - 1, at => at < src.length && (src[at] === 10 || src[at] === 13));
    const to = pos + 8;
    if (!(pos <= to && to <= src.length && to - pos >= 1)) return false;
    const after = src[to - 1];
    const marker = cut(src, pos, to - 1);
    return (
      marker.every(x => x === marker[0]) &&
      (marker[0] === ch("=") || after === ch(" ")) &&
      (isFirstInLine || (this.recovers && this.isThirdInLine(pos)))
    );
  }

  /** `isConflictMarkerTrivia` also treats the third byte of a line as its start. */
  isThirdInLine(this: Pinned<Lexer>, pos: usize): boolean {
    let before: Bytes | null;
    if (pos >= 2) {
      const to = pos - 2;
      before = to <= this.src.length ? cut(this.src, 0, to) : null;
    } else {
      before = null;
    }
    const decodeLast2 = decodeLast(before ?? NOTHING);
    if (decodeLast2 === null) return false;
    const c = decodeLast2[0];
    return c === 10 || c === 13 || c === 8232 || c === 8233;
  }

  /** `scanConflictMarkerTrivia`, at `pos`. Returns the end of the skipped text. */
  conflictMarker(this: Pinned<Lexer>, pos: usize): usize {
    this.report(1185, [pos, pos + 7], []);
    const marker = this.at(pos);
    if (marker === 60 || marker === 62) return this.endOfLine(pos);
    // Skip to the next `=======` or `>>>>>>>`.
    let end: usize = pos;
    for (;;) {
      if (end >= this.src.length) break;
      const c = this.src[end];
      if ((c === 61 || c === 62) && c !== marker && this.isConflictMarker(end)) break;
      end++;
    }
    return end;
  }

  /** At `====`, `<<<<`, `>>>>` or `||||`. */
  scanAtPossibleConflictMarker(this: Pinned<Lexer>, pos: usize): void {
    "use cold";
    if (this.isConflictMarker(pos)) {
      if (!this.recovers) {
        this.reject(Rejection.ConflictMarker);
        return;
      }
      const end = this.conflictMarker(pos);
      this.scanAfterComments(end);
      return;
    }
    switch (this.at(pos)) {
      case ch("="):
        this.set(TokenT.EqualsEqualsEquals, pos, pos + 3);
        return;
      case ch("<"):
        this.set(TokenT.LessThanLessThan, pos, pos + 2);
        return;
      case ch("|"):
        this.set(TokenT.BarBar, pos, pos + 2);
        return;
      default:
        this.set(TokenT.GreaterThan, pos, pos + 1);
        return;
    }
  }

  /**
   * Scans a name or keyword that starts at `start` with an ASCII letter, `_` or `$`. It's inlined into `scan`, and
   * like it doesn't save any registers.
   */
  withName(this: Pinned<Lexer>, start: usize): void {
    "use inline";
    this.hasEscape = false;
    if (!(start <= this.src.length && this.src.length - start >= 16)) {
      this.nameOfAnyLength(start);
      return;
    }
    const chunk = cut(this.src, start, start + 16);
    const len = stopsRun(this.stops.afterName, start);
    if (len >= 16) {
      this.longName(start, len);
      return;
    }
    const after = chunk[len & 15];
    if (after >= 128 || after === ch("\\")) {
      this.nameSlow(start, start + len);
      return;
    }
    const words = shortWords(chunk, len);
    const short = this.names.findShort(words);
    if (short !== null) {
      const [atom, kind] = short;
      this.atom = atom;
      this.set(kind, start, start + len);
      return;
    }
    this.newShortName(start, len, words);
  }

  /** The slow path of `name`, for a name of `len` bytes that isn't in its first slot of the table. */
  newShortName(this: Pinned<Lexer>, start: usize, len: u32, words: [u64, u64]): void {
    "use cold";
    const src = this.src;
    const [atom, kind]: [SemaAtom, TokenT] = this.names.shortNameSlow(words, src, [start, len], this.atoms);
    this.atom = atom;
    this.set(kind, start, start + len);
  }

  /** `name` for a name of 16 bytes or more. */
  longName(this: Pinned<Lexer>, start: usize, len: usize): void {
    "use noinline";
    const src = this.src;
    const from = start + 16;
    if (!(from <= src.length && src.length - from >= 16)) {
      this.nameOfAnyLength(start);
      return;
    }
    const chunk = cut(src, from, from + 16);
    if (len >= 32) {
      this.nameOfAnyLength(start);
      return;
    }
    const after = chunk[len & 15];
    if (after >= 128 || after === ch("\\")) {
      this.nameSlow(start, start + len);
      return;
    }
    const text = Text.fromSource(src, start, start + len);
    this.atom = this.names.withLong(text, this.atoms);
    // No keyword is that long.
    this.set(TokenT.Identifier, start, start + len);
  }

  /** `name` for a name of 32 bytes or more, or one near the end of the text. */
  nameOfAnyLength(this: Pinned<Lexer>, start: usize): void {
    "use cold";
    const src = this.src;
    const end = Math.min(stopsNext(this.stops.afterName, start), src.length);
    if (end < src.length && (src[end] === 92 || src[end] >= 128)) {
      this.nameSlow(start, end);
      return;
    }
    const text = start <= end && end <= src.length ? cut(src, start, end) : NOTHING;
    this.atom = this.names.atom(Text.fromSource(src, start, end), this.atoms);
    this.set(keyword(text), start, end);
  }

  /** Scans a name that starts at `start` and has a non-ASCII character or an escape at `from` or later. */
  nameSlow(this: Pinned<Lexer>, start: usize, from: usize): void {
    "use cold";
    const src = this.src;
    const text = pinned(this.buffer.taken());
    text.length = 0;
    text.add(cut(src, start, from));
    let pos: usize = from;
    this.hasEscape = false;
    // A private name's text includes the `#`.
    const isPrivate = start < src.length && src[start] === ch("#");
    for (;;) {
      // `scanIdentifierParts`: with `recovers`, the name ends before the first character that can't be part of
      // it.
      let c: u32;
      let len: usize;
      if (pos < src.length && src[pos] === ch("\\")) {
        const x = this.unicodeEscape(pos + 1);
        if (x !== null) {
          const [c2, end] = x;
          c = c2;
          len = end - pos;
        } else {
          if (x === null && this.recovers) break;
          this.buffer.become(text);
          this.reject(Rejection.InvalidEscape);
          return;
        }
      } else if (pos < src.length) {
        const decoded = decode(cut(src, pos));
        if (decoded !== null) {
          c = decoded[0];
          len = decoded[1];
        } else {
          if (decoded === null && this.recovers) break;
          this.buffer.become(text);
          this.reject(Rejection.NotUtf8);
          return;
        }
      } else {
        break;
      }
      const x = text.length === bitOf(isPrivate);
      const isNameChar = x
        ? isIdentifierStart(c) || (this.isEcmascript && isRecentIdentifierStart(c | 0))
        : isIdentifierPart(c) || isTypeScriptIdentifierPart(c | 0) || (this.isEcmascript && isRecentIdentifierPart(c | 0));
      const isEscape = src[pos] === ch("\\");
      if (!isNameChar) {
        if (isEscape && !this.recovers) {
          this.buffer.become(text);
          this.reject(Rejection.InvalidEscape);
          return;
        }
        break;
      }
      const c2 = fromU32(c);
      if (c2 === null) {
        this.buffer.become(text);
        this.reject(Rejection.InvalidEscape);
        return;
      }
      this.hasEscape ||= isEscape;
      const room = zeros(4);
      const length = storeWtf8(room, c2);
      text.addText(latin1(room.subarray(0, length)));
      pos += len;
    }
    if (text.length === bitOf(isPrivate)) {
      this.buffer.become(text);
      if (isPrivate) {
        this.hashWithoutName(start);
        return;
      }
      this.invalidCharacter(Rejection.UnexpectedCharacter, start);
      return;
    }
    this.atom = this.names.atom(Text.notInSource(src, text.bytes()), this.atoms);
    let kind: TokenT = keyword(text.bytes());
    this.buffer.become(text);
    if (isPrivate) {
      this.notePrivateName(start);
      this.set(TokenT.PrivateIdentifier, start, pos);
      return;
    }
    if (this.hasEscape && kind !== TokenT.Identifier) {
      // `GetIdentifierToken`. See `takeErrors`.
      if (this.recovers) {
        this.report(1260, [start, pos], []);
        this.set(kind, start, pos);
        return;
      }
      const t = kind as TokenT;
      if (t === TokenT.Await || t === TokenT.Yield || t === TokenT.Async) {
        this.reject(Rejection.EscapedKeyword);
        return;
      }
      // It's an error wherever it's parsed as the keyword. TypeScript parses a contextual keyword as the keyword
      // wherever it can.
      const reservedWord = tIsReservedWord(kind);
      let t2: TokenT;
      if (reservedWord) {
        t2 = TokenT.EscapedReservedWord;
      } else if (!reservedWord && this.isEcmascript) {
        this.hasEscapedKeyword = true;
        t2 = TokenT.Identifier;
      } else {
        this.reject(Rejection.EscapedKeyword);
        return;
      }
      kind = t2 as TokenT;
    }
    this.set(kind, start, pos);
  }

  /** Parses `u1234` or `u{1234}` at `pos`. Returns the code point and the end. */
  unicodeEscape(this: Pinned<Lexer>, pos: usize): [u32, usize] | null {
    const src = this.src;
    if (!(pos < src.length && src[pos] === ch("u"))) return null;
    const at = pos + 1;
    if (at < src.length && src[at] === ch("{")) {
      const digits = cut(src, pos + 2);
      let count = 0;
      for (const digit of digits) {
        if (!isAsciiHexDigit(digit)) break;
        count++;
      }
      if (count === 0 || !(count < digits.length && digits[count] === ch("}"))) return null;
      let count2 = 0;
      for (const digit of digits) {
        if (digit !== ch("0")) break;
        count2++;
      }
      const significant = cut(digits, count2, count);
      if (significant.length > 6) return null;
      if (!isUtf8(significant)) return null;
      const significant2 = latin1(significant);
      const x = significant2 === "";
      let c: u32;
      if (x) {
        c = 0;
      } else {
        const u322 = parseU32(significant2, 16);
        if (u322 === null) return null;
        c = u322;
      }
      return c <= 0x10ffff ? [c, pos + 2 + count + 1] : null;
    }
    const from = pos + 1;
    const to = pos + 5;
    if (!(from <= to && to <= src.length)) return null;
    const digits = cut(src, from, to);
    if (!digits.every(x => isAsciiHexDigit(x))) return null;
    if (!isUtf8(digits)) return null;
    const c = parseU32(latin1(digits), 16);
    if (c === null) return null;
    return [c, pos + 5];
  }

  /** At a `#`. */
  hash(this: Pinned<Lexer>, pos: usize): void {
    "use noinline";
    const isFirst = pos === 0 || (pos === 3 && startsWithText(this.src, "\xef\xbb\xbf"));
    if (isFirst && this.at(pos + 1) === ch("!")) {
      this.scanAfterComments(pos);
      return;
    }
    this.privateName(pos);
  }

  /** Scans `#name` at `start`. Its text includes the `#`. */
  privateName(this: Pinned<Lexer>, start: usize): void {
    "use noinline";
    const src = this.src;
    let end: usize = start + 1;
    const at = end;
    if (at < src.length && isAsciiDigit(src[at])) {
      this.hashWithoutName(start);
      return;
    }
    for (;;) {
      if (!(end < src.length && isNameByte(src[end]))) break;
      end++;
    }
    if (end === start + 1 || holdsFor(end, at => at < src.length && (src[at] === 92 || src[at] >= 128))) {
      this.nameSlow(start, end);
      return;
    }
    this.hasEscape = false;
    this.atom = this.names.atom(Text.fromSource(src, start, end), this.atoms);
    this.notePrivateName(start);
    this.set(TokenT.PrivateIdentifier, start, end);
  }

  /** Records the private name at `start`, whose atom is `this.atom`. */
  notePrivateName(this: Pinned<Lexer>, start: usize): void {
    this.privateNames.push(this.atom);
    const before = trimAsciiEnd(start <= this.src.length ? cut(this.src, 0, start) : NOTHING);
    const object = stripSuffix(before, ".");
    if (object !== null && endsWithText(trimAsciiEnd(object), "super")) this.privateNames.push(ATOM_NONE);
  }

  /** The `#` case of `Scan`, for a `#` at `start` that isn't followed by a name. */
  hashWithoutName(this: Pinned<Lexer>, start: usize): void {
    "use cold";
    if (!this.recovers) {
      this.reject(Rejection.UnexpectedCharacter);
      return;
    }
    // "'#!' can only be used at the start of a file."
    if (this.at(start + 1) === ch("!")) {
      this.report(18026, [start, start + 2], []);
      this.set(TokenT.Invalid, start, start + 1);
      return;
    }
    this.report(1127, [start, start + 1], []);
    this.hasEscape = false;
    const text = Text.fromSource(this.src, start, start + 1);
    this.atom = this.names.atom(text, this.atoms);
    this.set(TokenT.PrivateIdentifier, start, start + 1);
  }

  /** Returns the position of the line break that ends the line at `pos`, or the end of the text. */
  endOfLine(this: Pinned<Lexer>, pos: usize): usize {
    const src = this.src;
    for (;;) {
      pos = stopsNext(this.stops.inString, pos);
      if (pos >= src.length) return src.length;
      if (pos < src.length && (src[pos] === 10 || src[pos] === 13)) return pos;
      if (pos < src.length && src[pos] >= 128) return this.endOfNonAsciiLine(pos);
      pos++;
    }
  }

  /** `endOfLine` for a line with non-ASCII text, where every byte is a stop in `ScannerStops.inString`. */
  endOfNonAsciiLine(this: Pinned<Lexer>, pos: usize): usize {
    "use cold";
    const src = this.src;
    for (;;) {
      const len = indexOfAny(pos <= src.length ? cut(src, pos) : NOTHING, letters("\n\r\xe2"));
      if (len === null) break;
      pos += len;
      if (src[pos] !== 226) return pos;
      const to = pos + 3;
      if (pos <= to && to <= src.length && to - pos === 3 && src[pos + 1] === 128 && (src[pos + 2] === 168 || src[pos + 2] === 169))
        return pos;
      pos++;
    }
    return src.length;
  }

  /**
   * Records a comment. `Lexer.scanAfterComments` fills in `nextTokenStart`, and `hasNewlineAfter` for the
   * last comment before a token.
   */
  noteComment(this: Pinned<Lexer>, start: usize, end: usize, form: CommentForm): void {
    "use inline";
    const hasNewlineBefore = this.newlineSinceComment;
    this.newlineSinceComment = false;
    const last = this.comments.length - 1;
    if (
      this.comments.length > 0 &&
      this.comments.room[last].prevTokenEnd === this.fullStart &&
      this.comments.room[last].pos >= this.fullStart
    )
      this.comments.room[last] = this.comments.room[last].withHasNewlineAfter(hasNewlineBefore);
    this.comments.push(
      new Comment(
        /* pos */ start >>> 0,
        end >>> 0,
        /* prevTokenEnd */ this.fullStart,
        /* nextTokenStart */ end >>> 0,
        /* isBlock */ form !== CommentForm.Line,
        /* isMultiline */ form === CommentForm.MultilineBlock,
        hasNewlineBefore,
        /* hasNewlineAfter */ false,
        /* enclosingNode */ { kind: NodeOrNameKind.None },
        /* precedingNode */ { kind: NodeOrNameKind.None },
        /* followingNode */ { kind: NodeOrNameKind.None },
      ),
    );
    // Until the parser has looked at the new comment, any node could be next to it.
    if (this.attachComments) this.maxRelevantNodeStart = 0xffffffff;
  }

  /** Records the `//` comment at `start`. Returns its end. */
  lineComment(this: Pinned<Lexer>, start: usize): usize {
    "use noinline";
    const end = this.endOfLine(start + 2);
    if (this.fullStart === 0) this.leadingComments.push([start >>> 0, end >>> 0]);
    this.noteComment(start, end, CommentForm.Line);
    // `processCommentDirective`: "Skip opening //", "Skip another / if present"
    const src = this.src;
    let pos: usize = start + 2;
    while (pos < end && src[pos] === ch("/")) pos++;
    this.commentDirective(start, pos, end);
    return end;
  }

  /** Records the `/*` comment at `start`. Returns its end, or `null` if it's unterminated and the text is rejected. */
  blockComment(this: Pinned<Lexer>, start: usize): usize | null {
    "use noinline";
    const src = this.src;
    const from = start + 2;
    const rest = from <= src.length ? cut(src, from) : NOTHING;
    const len = indexOf(rest, letters("*/"));
    const body = cut(rest, 0, len ?? rest.length);
    // The start of its last line.
    let lastLine: usize = start;
    let before: usize = body.length;
    for (;;) {
      const at = lastIndexOfAny(cut(body, 0, before), letters("\n\r\xe2"));
      if (at === null) break;
      const x = cut(body, at);
      let lineBreak: usize;
      if (x.length >= 3 && x[0] === 226 && x[1] === 128 && (x[2] === 168 || x[2] === 169)) {
        lineBreak = 3;
      } else {
        if (x.length >= 1 && x[0] === 226) {
          before = at;
          continue;
        }
        lineBreak = 1;
      }
      this.newlineBefore = true;
      lastLine = start + 2 + at + lineBreak;
      break;
    }
    let end: usize;
    if (len !== null) {
      end = start + 2 + len + 2;
    } else if (len === null && this.error(Rejection.Unterminated, 1010, [src.length, src.length], [])) {
      // "'*/' expected.", at the end of the text. The comment ends there.
      end = src.length;
    } else {
      return null;
    }
    if (this.fullStart === 0) this.leadingComments.push([start >>> 0, end >>> 0]);
    const form = lastLine !== start ? CommentForm.MultilineBlock : CommentForm.Block;
    this.noteComment(start, end, form);
    // `processCommentDirective`: "Skip whitespace", "Skip combinations of / and *"
    let pos: usize = lastLine;
    while (pos < end) {
      const c = src[pos];
      if (!(c === 32 || c === 9)) break;
      pos++;
    }
    while (pos < end) {
      const c = src[pos];
      if (!(c === 47 || c === 42)) break;
      pos++;
    }
    this.commentDirective(lastLine, pos, end);
    if (lastLine !== start) {
      // A `bun-ignore` comment may go on below its first line.
      let first: usize = start + 2;
      while (first < end) {
        const c = src[first];
        if (!(c === 42 || c === 32 || c === 9)) break;
        first++;
      }
      if (first < end && src[first] === ch("b")) this.ignoreCommentAt(first, end);
    }
    return end;
  }

  /** `processCommentDirective`, starting at the whitespace before the `@`. */
  commentDirective(this: Pinned<Lexer>, start: usize, pos: usize, end: usize): void {
    "use inline";
    const src = this.src;
    while (pos < end) {
      const c = src[pos];
      if (!(c === 32 || c === 9)) break;
      pos++;
    }
    if (pos < end && src[pos] === ch("@")) {
      this.commentDirectiveAt(start, pos + 1, end);
      return;
    }
    if (pos < end && src[pos] === ch("b")) this.ignoreCommentAt(pos, end);
  }

  ignoreCommentAt(this: Pinned<Lexer>, name: usize, end: usize): void {
    "use cold";
    // After a lookahead, the same comment is scanned again.
    const isNew = this.ignoreComments.length === 0 || this.ignoreComments.room[this.ignoreComments.length - 1][1] < end >>> 0;
    if (isNew && startsWith(cut(this.src, name, end), IGNORE_COMMENT_MARKER)) this.ignoreComments.push([name >>> 0, end >>> 0]);
  }

  commentDirectiveAt(this: Pinned<Lexer>, start: usize, name: usize, end: usize): void {
    "use cold";
    let kind: CommentDirectiveKind;
    if (startsWithText(cut(this.src, name), "ts-expect-error")) kind = CommentDirectiveKind.ExpectError;
    else if (startsWithText(cut(this.src, name), "ts-ignore")) kind = CommentDirectiveKind.Ignore;
    else return;
    // After a lookahead, the same comment is scanned again.
    const isNew = this.commentDirectives.length === 0 || this.commentDirectives.room[this.commentDirectives.length - 1].end < end >>> 0;
    if (isNew) this.commentDirectives.push(new CommentDirective(start >>> 0, end >>> 0, kind));
  }

  /** Scans the string at `start`, quoted with `quote`. */
  string(this: Pinned<Lexer>, start: usize, quote: u8): void {
    "use noinline";
    const src = this.src;
    let end: usize = start + 1;
    for (;;) {
      end = stopsNext(this.stops.inString, end);
      if (end < src.length) {
        const c = src[end];
        if (c === quote) break;
      }
      if (end < src.length && (src[end] === ch('"') || src[end] === ch("'") || src[end] === ch("`") || src[end] === ch("$"))) {
        end++;
      } else {
        // A backslash, a control character, or anything non-ASCII.
        this.stringSlow(start, quote);
        return;
      }
    }
    this.atom = this.atomOfSource(start + 1, end);
    this.plainString = start >>> 0;
    this.set(TokenT.String, start, end + 1);
  }

  /**
   * Returns the position of the first byte from `pos` on that's in `ends`, or the end of the text. Every byte in
   * `ends` must be a stop in `ScannerStops::in_string`.
   */
  endOfRunBefore(this: Pinned<Lexer>, pos: usize, ends: Bytes): usize {
    const src = this.src;
    for (;;) {
      pos = stopsNext(this.stops.inString, pos);
      // Every byte of non-ASCII text is a stop.
      if (pos >= src.length) return src.length;
      if (pos < src.length) {
        const c = src[pos];
        if (c === ends[0] || c === ends[1] || c === ends[2] || c === ends[3]) return pos;
      }
      if (pos < src.length && src[pos] >= 128) break;
      pos++;
    }
    const rest = cut(src, pos);
    return pos + (indexOfAny(rest, ends) ?? rest.length);
  }

  /** Returns the atom of the text from `start` to `end`, which contains no zero byte. */
  atomOfSource(this: Pinned<Lexer>, start: usize, end: usize): SemaAtom {
    const text = Text.fromSource(this.src, start, end);
    const len = Math.max(end - start, 0);
    if (len >= 16) {
      switch (len) {
        case 16:
        case 17:
        case 18:
        case 19:
        case 20:
        case 21:
        case 22:
        case 23:
        case 24:
        case 25:
        case 26:
        case 27:
        case 28:
        case 29:
        case 30:
        case 31:
        case 32:
          return this.names.withLong(text, this.atoms);
        default:
          return this.names.withOther(text, this.atoms);
      }
    }
    if (!(start <= this.src.length && this.src.length - start >= 16)) return this.names.atom(text, this.atoms);
    const chunk = cut(this.src, start, start + 16);
    if (len === 0) return this.names.atom(text, this.atoms);
    const words = shortWords(chunk, len >>> 0);
    const short = this.names.findShort(words);
    if (short !== null) {
      const atom = short[0];
      return atom;
    }
    return this.names.shortSlow(words, text, this.atoms)[0];
  }

  /** Decodes `\1` to `\377`, `\8` or `\9` at `pos` in a string that `quote` ends. Returns its end. */
  legacyEscape(this: Pinned<Lexer>, pos: usize, quote: u8, text: Pinned<Buf>): usize | null {
    const end = this.endOfInvalidEscape(pos);
    const from = pos + 1;
    if (!(from <= end && end <= this.src.length)) return null;
    const digits = cut(this.src, from, end);
    if (digits.length === 0) return null;
    const digitsC = digits[0];
    let code: u32;
    let c: u32;
    switch (digitsC) {
      case ch("0"):
      case ch("1"):
      case ch("2"):
      case ch("3"):
      case ch("4"):
      case ch("5"):
      case ch("6"):
      case ch("7"): {
        if (!isUtf8(digits)) return null;
        const u322 = parseU32(latin1(digits), 8);
        if (u322 === null) return null;
        code = 1487;
        c = u322;
        break;
      }
      case ch("8"):
      case ch("9"):
        code = 1488;
        c = digitsC;
        break;
      default:
        return null;
    }
    // `bun run` reports an octal escape of one or two digits before an `8`, a `9` or the end of the string or of
    // the template piece.
    const next = this.at(end);
    const endsHere = next === quote || (quote === ch("`") && next === ch("$") && this.at(end + 1) === ch("{"));
    const isReportedByBunRun = code === 1487 && digits.length < 3 && (next === 56 || next === 57 || endsHere);
    if (!this.flag(code, pos, end)) return null;
    if (isReportedByBunRun && (this.compiles() || this.acceptsLegacyOctal)) this.flagged.push([code, pos >>> 0, end >>> 0]);
    pushCodepointWtf8Joined(text, c);
    return end;
  }

  /** `scanEscapeSequence`: returns the end of the invalid escape at `pos`. */
  endOfInvalidEscape(this: Pinned<Lexer>, pos: usize): usize {
    let end: usize = pos + 2;
    switch (this.at(pos + 1)) {
      case ch("0"):
      case ch("1"):
      case ch("2"):
      case ch("3"): {
        const x = this.at(end);
        let holds: boolean;
        switch (x) {
          case 48:
          case 49:
          case 50:
          case 51:
          case 52:
          case 53:
          case 54:
          case 55:
            holds = true;
            break;
          default:
            holds = false;
        }
        end += bitOf(holds);
        const x2 = this.at(end);
        let holds2: boolean;
        switch (x2) {
          case 48:
          case 49:
          case 50:
          case 51:
          case 52:
          case 53:
          case 54:
          case 55:
            holds2 = true;
            break;
          default:
            holds2 = false;
        }
        end += bitOf(holds2);
        break;
      }
      case ch("4"):
      case ch("5"):
      case ch("6"):
      case ch("7"): {
        const x = this.at(end);
        let holds: boolean;
        switch (x) {
          case 48:
          case 49:
          case 50:
          case 51:
          case 52:
          case 53:
          case 54:
          case 55:
            holds = true;
            break;
          default:
            holds = false;
        }
        end += bitOf(holds);
        break;
      }
      case ch("x"):
        while (end < pos + 4) {
          if (!(end < this.src.length && isAsciiHexDigit(this.src[end]))) break;
          end++;
        }
        break;
      case ch("u"):
        if (this.at(end) === ch("{")) {
          end++;
          for (;;) {
            if (!(end < this.src.length && isAsciiHexDigit(this.src[end]))) break;
            end++;
          }
          end += bitOf(this.at(end) === ch("}"));
          break;
        }
        while (end < pos + 6) {
          if (!(end < this.src.length && isAsciiHexDigit(this.src[end]))) break;
          end++;
        }
        break;
    }
    return Math.min(end, this.src.length);
  }

  /**
   * Decodes the escape whose backslash is at `pos` and appends its value to `text`. Returns its end, or `null` if
   * TypeScript reports an error for it.
   */
  escape(this: Pinned<Lexer>, pos: usize, text: Pinned<Buf>): usize | null {
    const src = this.src;
    const at = pos + 1;
    if (at >= src.length) return null;
    const c = src[at];
    let simple: u8;
    matched: {
      switch (c) {
        case ch("n"):
          simple = 10;
          break matched;
        case ch("t"):
          simple = 9;
          break matched;
        case ch("r"):
          simple = 13;
          break matched;
        case ch("b"):
          simple = 8;
          break matched;
        case ch("f"):
          simple = 12;
          break matched;
        case ch("v"):
          simple = 11;
          break matched;
        case ch("0"): {
          const at = pos + 2;
          if (!(at < src.length && isAsciiDigit(src[at]))) {
            simple = 0;
            break matched;
          }
          return null;
        }
        case ch("1"):
        case ch("2"):
        case ch("3"):
        case ch("4"):
        case ch("5"):
        case ch("6"):
        case ch("7"):
        case ch("8"):
        case ch("9"):
          return null;
        case ch("x"): {
          const from = pos + 2;
          const to = pos + 4;
          if (!(from <= to && to <= src.length)) return null;
          const digits = cut(src, from, to);
          if (!digits.every(x => isAsciiHexDigit(x))) return null;
          if (!isUtf8(digits)) return null;
          const c = parseU32(latin1(digits), 16);
          if (c === null) return null;
          pushCodepointWtf8Joined(text, c);
          return pos + 4;
        }
        case ch("u"): {
          const x = this.unicodeEscape(pos + 1);
          if (x === null) return null;
          const [c, end] = x;
          pushCodepointWtf8Joined(text, c);
          // A line continuation.
          return end;
        }
        case 13: {
          const at = pos + 2;
          if (at < src.length && src[at] === 10) return pos + 3;
          return pos + 2;
        }
        case 10:
          return pos + 2;
      }
      if (c >= 128) {
        const x = decode(cut(src, pos + 1));
        if (x === null) return this.escapedByte(pos, text);
        const [c2, len] = x;
        if (c2 !== 8232 && c2 !== 8233) text.add(cut(src, pos + 1, pos + 1 + len));
        return pos + 1 + len;
      }
      simple = c;
    }
    text.push(simple);
    return pos + 2;
  }

  /** `scanEscapeSequence`, at a backslash before a byte that isn't valid UTF-8. */
  escapedByte(this: Pinned<Lexer>, pos: usize, text: Pinned<Buf>): usize | null {
    "use cold";
    if (!this.recovers) return null;
    const [c, len]: [u32, usize] = this.decodeEscapedByte(pos + 1);
    pushCodepointWtf8Joined(text, c);
    return pos + 1 + len;
  }

  stringSlow(this: Pinned<Lexer>, start: usize, quote: u8): void {
    "use cold";
    const src = this.src;
    const text = pinned(this.buffer.taken());
    text.length = 0;
    let pos: usize = start + 1;
    let isAscii2: boolean = true;
    let hasEnd: boolean;
    for (;;) {
      const at = pos;
      if (at >= src.length || (at < src.length && (src[at] === 10 || src[at] === 13))) {
        // "Unterminated string literal." The string ends there.
        if (!this.error(Rejection.Unterminated, 1002, [pos, pos], [])) {
          this.buffer.become(text);
          return;
        }
        hasEnd = false;
        break;
      }
      if (at < src.length) {
        const c = src[at];
        if (c === quote) {
          hasEnd = true;
          break;
        }
      }
      if (at < src.length && src[at] === ch("\\")) {
        const at2 = pos + 1;
        if (at2 < src.length && (src[at2] === 34 || src[at2] === 39 || src[at2] === 92)) {
          const c = src[at2];
          // The most common escapes whose value is the character after the backslash.
          text.push(c);
          pos += 2;
          continue;
        }
      }
      if (at < src.length && src[at] === ch("\\")) {
        const end = this.escape(pos, text);
        if (end !== null) {
          pos = end;
        } else {
          const end = this.legacyEscape(pos, quote, text);
          if (end !== null) {
            pos = end;
          } else if (end === null && this.recovers) {
            pos = this.invalidEscape(pos, text, true);
          } else {
            this.buffer.become(text);
            this.reject(Rejection.InvalidEscape);
            return;
          }
        }
      } else {
        const end = this.endOfRunBefore(pos + 1, fourBytes(quote, ch("\\"), 10, 13));
        const raw = pos <= end && end <= src.length ? cut(src, pos, end) : NOTHING;
        isAscii2 &&= isAscii(raw);
        this.pushWritten(raw, text);
        pos = end;
      }
    }
    // TypeScript's scanner accepts the bytes as they are.
    if (!isAscii2 && !this.recovers && !lexerIsUtf8(cut(src, start + 1, pos))) {
      this.buffer.become(text);
      this.reject(Rejection.NotUtf8);
      return;
    }
    this.atom = this.names.atom(Text.notInSource(src, text.bytes()), this.atoms);
    this.buffer.become(text);
    this.set(TokenT.String, start, pos + bitOf(hasEnd));
  }

  /** `scanEscapeSequence`, for escapes that `escape` doesn't decode. `reports` is `ReportErrors`. */
  invalidEscape(this: Pinned<Lexer>, pos: usize, text: Pinned<Buf>, reports: boolean): usize {
    "use cold";
    const src = this.src;
    const end = this.endOfInvalidEscape(pos);
    const raw = pos <= end && end <= src.length ? cut(src, pos, end) : NOTHING;
    const at = pos + 1;
    if (at >= src.length) {
      // "Unexpected end of text." The escape has no value.
      this.error(Rejection.Unterminated, 1126, [end, end], []);
      return end;
    }
    const c = src[at];
    if (!reports) {
      text.add(raw);
      return end;
    }
    switch (c) {
      case ch("0"):
      case ch("1"):
      case ch("2"):
      case ch("3"):
      case ch("4"):
      case ch("5"):
      case ch("6"):
      case ch("7"): {
        let cp: u32 = 0;
        for (let i = 1; i < raw.length; i++) cp = ((Math.imul(cp, 8) >>> 0) + ((raw[i] - ch("0")) & 255)) >>> 0;
        const how = Formatter.with(1761607712, 2, null);
        const syntax = `\\x${how.number(cp.toString(16), "0x")}`;
        this.report(1487, [pos, end], [bytesNear(syntax)]);
        pushCodepointWtf8Joined(text, cp);
        break;
      }
      case ch("8"):
      case ch("9"):
        this.report(1488, [pos, end], [raw]);
        text.push(c);
        break;
      case ch("x"):
        // "Hexadecimal digit expected."
        this.report(1125, [end, end], []);
        text.add(raw);
        break;
      case ch("u"):
        this.reportInvalidUnicodeEscape(pos, end);
        text.add(raw);
        break;
      default:
        // `escape` decodes the others.
        return pos + 1;
    }
    return end;
  }

  /** `scanUnicodeEscape(true)`, for the invalid `\u` escape from `pos` to `end`. */
  reportInvalidUnicodeEscape(this: Pinned<Lexer>, pos: usize, end: usize): void {
    const src = this.src;
    const at = pos + 2;
    if (!(at < src.length && src[at] === ch("{"))) {
      this.report(1125, [end, end], []);
      return;
    }
    const first = pos + 3;
    const digits = first <= src.length ? cut(src, first) : NOTHING;
    let after: usize = first;
    let value: u32 = 0;
    for (const digit of digits) {
      if (!isAsciiHexDigit(digit)) break;
      const digit2 = toDigit(digit, 16) ?? 0;
      value = saturatingAddU32(saturatingMulU32(value, 16), digit2);
      after++;
    }
    if (after === first) {
      this.report(1125, [after, after], []);
      return;
    }
    if (value > 0x10ffff) this.report(1198, [first, after], []);
    if (after >= src.length) {
      this.report(1126, [after, after], []);
      return;
    }
    if (after < src.length && src[after] === ch("}")) return;
    this.report(1199, [after, after], []);
  }

  /** Scans a template piece that starts at `start` with a `` ` `` (`is_head`) or a `}`. */
  template(this: Pinned<Lexer>, start: usize, isHead: boolean): void {
    "use noinline";
    this.templatePiece(start, isHead, false);
  }

  /** `scanTemplateAndSetTokenValue`. `reports` is `shouldEmitInvalidEscapeError`. */
  templatePiece(this: Pinned<Lexer>, start: usize, isHead: boolean, reports: boolean): void {
    "use inline";
    const src = this.src;
    const text = pinned(this.buffer.taken());
    text.length = 0;
    let pos: usize = start + 1;
    let isAscii2: boolean = true;
    this.hasEscape = false;
    const last = isHead ? TokenT.NoSubstitutionTemplate : TokenT.TemplateTail;
    let token: TokenT;
    let end: usize;
    for (;;) {
      const at = pos;
      if (at >= src.length) {
        // "Unterminated template literal." The template ends there.
        if (!this.error(Rejection.Unterminated, 1160, [pos, pos], [])) {
          this.buffer.become(text);
          return;
        }
        token = last;
        end = pos;
        break;
      }
      if (at < src.length && src[at] === ch("`")) {
        token = last;
        end = pos + 1;
        break;
      }
      if (at < src.length && src[at] === ch("$")) {
        const at2 = pos + 1;
        if (at2 < src.length && src[at2] === ch("{")) {
          if (isHead) {
            token = TokenT.TemplateHead;
            end = pos + 2;
          } else {
            token = TokenT.TemplateMiddle;
            end = pos + 2;
          }
          break;
        }
      }
      if (at < src.length && src[at] === ch("\\")) {
        const end: usize | null = this.escape(pos, text);
        if (end !== null) {
          pos = end;
        } else if (end === null && reports && this.takesLegacyEscapesInTemplates()) {
          isAscii2 = false;
          const end2 = this.legacyEscape(pos, ch("`"), text);
          if (end2 !== null) {
            pos = end2;
          } else if (end2 === null && this.recovers) {
            this.hasEscape ||= pos + 1 < src.length;
            pos = this.invalidEscape(pos, text, reports);
          } else {
            this.buffer.become(text);
            this.reject(Rejection.Reported);
            return;
          }
        } else {
          // An invalid escape is an error unless the template is tagged.
          this.hasEscape ||= pos + 1 < src.length;
          isAscii2 = false;
          pos = this.invalidEscape(pos, text, reports);
        }
      } else if (at < src.length && src[at] === 13) {
        // Every line break is normalized to a line feed.
        text.push(10);
        const at2 = pos + 1;
        pos += at2 < src.length && src[at2] === 10 ? 2 : 1;
      } else {
        const end = this.endOfRunBefore(pos + 1, kept(letters("`$\\\r")));
        const raw: Bytes = pos <= end && end <= src.length ? cut(src, pos, end) : NOTHING;
        isAscii2 &&= isAscii(raw);
        this.pushWritten(raw, text);
        pos = end;
      }
    }
    if (!isAscii2 && !this.recovers && !lexerIsUtf8(cut(src, start + 1, pos))) {
      this.buffer.become(text);
      this.reject(Rejection.NotUtf8);
      return;
    }
    this.atom = this.names.atom(Text.notInSource(src, text.bytes()), this.atoms);
    this.buffer.become(text);
    this.set(token, start, end);
  }

  /** `ReScanTemplateToken`: the token is the `}` that ends a substitution. */
  rescanTemplateContinuation(this: Pinned<Lexer>): void {
    this.template(this.start, false);
  }

  /** `bun run` decodes the octal escapes of a template that has no tag. */
  takesLegacyEscapesInTemplates(this: Pinned<Lexer>): boolean {
    return this.compiles() || this.acceptsLegacyOctal;
  }

  /** `ReScanTemplateToken(false)`, at a template piece that has an invalid escape. */
  rescanTemplateWithoutTag(this: Pinned<Lexer>): void {
    "use cold";
    if (!this.recovers && !this.takesLegacyEscapesInTemplates()) {
      this.reject(Rejection.Reported);
      return;
    }
    // TypeScript only scans the text after a `}` once.
    this.discardErrorsFrom(saturatingAddU32(this.start, 1));
    const start = this.start;
    this.templatePiece(start, this.at(start) === ch("`"), true);
  }

  /** Scans base-`radix` digits from `pos` on, with optional separators between them. Returns their end. */
  digits(this: Pinned<Lexer>, pos: usize, radix: u32): usize | null {
    const src = this.src;
    const first = pos;
    for (;;) {
      const at = pos;
      if (at < src.length) {
        const c = src[at];
        if (isDigit(c, radix)) {
          // A separator is only valid between two digits.
          pos++;
          continue;
        }
      }
      done2: {
        if (at < src.length && src[at] === ch("_")) {
          if (pos > first && src[pos - 1] !== ch("_")) {
            const at = pos + 1;
            if (at < src.length && isDigit(src[at], radix)) {
              pos++;
              break done2;
            }
          }
        }
        if (at < src.length && src[at] === ch("_")) return null;
        break;
      }
    }
    return pos > first ? pos : null;
  }

  withNumber(this: Pinned<Lexer>, start: usize): void {
    "use noinline";
    const src = this.src;
    // The common case: a few digits.
    let pos: usize = start;
    let value: u64 = 0n;
    for (;;) {
      if (!(pos < src.length && src[pos] >= 48 && src[pos] <= 57)) break;
      const c = src[pos];
      value = wrapU64(wrapU64(value * 10n) + u64((c - ch("0")) & 255));
      pos++;
    }
    const isPlain2 = !(
      pos < src.length &&
      (src[pos] === 46 ||
        src[pos] === 95 ||
        src[pos] === 36 ||
        src[pos] === 92 ||
        (src[pos] >= 97 && src[pos] <= 122) ||
        (src[pos] >= 65 && src[pos] <= 90) ||
        src[pos] >= 128)
    );
    if (isPlain2 && pos - start <= 15 && (src[start] !== ch("0") || pos - start === 1)) {
      this.number = Number(value);
      this.set(TokenT.Number, start, pos);
      return;
    }
    this.numberSlow(start);
  }

  /** The slow path of `number`, for anything but a few plain digits. */
  numberSlow(this: Pinned<Lexer>, start: usize): void {
    "use noinline";
    const unusualNumber = this.unusualNumber(start);
    if (unusualNumber !== null) {
      const [token, end] = unusualNumber;
      this.set(token, start, end);
      return;
    }
    this.invalidNumber(start);
  }

  /** True if the character at `pos` can't directly follow a number. */
  isAtStartOfName(this: Pinned<Lexer>, pos: usize): boolean {
    if (pos < this.src.length && this.src[pos] < 128) {
      const c = this.src[pos];
      return isNameByte(c) || c === ch("\\");
    }
    if (pos < this.src.length) {
      const decode2 = decode(cut(this.src, pos));
      return decode2 === null || isIdentifierPart(decode2[0]);
    }
    return false;
  }

  /** Scans `010`, which is 8, or `08` and `08.5`, which are decimal. */
  numberWithLeadingZero(this: Pinned<Lexer>, start: usize): [TokenT, usize] | null {
    const src = this.src;
    let end: usize = start;
    for (;;) {
      if (!(end < src.length && isAsciiDigit(src[end]))) break;
      end++;
    }
    let found: boolean = true;
    for (let i = start; i < end; i++) {
      const c = src[i];
      let holds: boolean;
      switch (c) {
        case 48:
        case 49:
        case 50:
        case 51:
        case 52:
        case 53:
        case 54:
        case 55:
          holds = true;
          break;
        default:
          holds = false;
      }
      if (!holds) {
        found = false;
        break;
      }
    }
    if (found) {
      // The error covers all of `-010`.
      const from = start - bitOf(this.token === TokenT.Minus && this.end === start);
      if (!this.flag(1121, from, end)) return null;
      this.number = numberFromDigits(cut(src, start, end), 8);
    } else {
      if (end < src.length && src[end] === ch(".")) {
        end++;
        if (end < src.length && isAsciiDigit(src[end])) {
          const digits = this.digits(end, 10);
          if (digits === null) return null;
          end = digits;
        } else {
          if (end < src.length && src[end] === ch("_")) return null;
        }
      }
      if (end < src.length && (src[end] === 101 || src[end] === 69)) {
        end++;
        if (end < src.length && (src[end] === 43 || src[end] === 45)) end++;
        const digits = this.digits(end, 10);
        if (digits === null) return null;
        end = digits;
      }
      if (!this.flag(1489, start, end)) return null;
      const text = pinned(new Buf());
      for (let i = start; i < end; i++) {
        const c = src[i];
        if (c === ch("_")) continue;
        text.push(c);
      }
      const bytes = text.bytes();
      if (!isUtf8(bytes)) return null;
      const float = floatIn(latin1(bytes));
      if (float === null) return null;
      this.number = float;
    }
    if (this.isAtStartOfName(end)) return null;
    return [TokenT.Number, end];
  }

  unusualNumber(this: Pinned<Lexer>, start: usize): [TokenT, usize] | null {
    const src = this.src;
    const at = start + 1;
    const c = src[start];
    let radix: u32;
    if (c === ch("0") && at < src.length && (src[at] === ch("x") || src[at] === ch("X"))) {
      radix = 16;
    } else if (c === ch("0") && at < src.length && (src[at] === ch("o") || src[at] === ch("O"))) {
      radix = 8;
    } else if (c === ch("0") && at < src.length && (src[at] === ch("b") || src[at] === ch("B"))) {
      radix = 2;
    } else {
      if (c === ch("0") && at < src.length && src[at] === ch("_")) return null;
      if (c === ch("0") && at < src.length && src[at] >= ch("0") && src[at] <= ch("9")) return this.numberWithLeadingZero(start);
      radix = 10;
    }
    let isInteger: boolean = true;
    let end: usize;
    if (radix !== 10) {
      const x = this.digits(start + 2, radix);
      if (x === null) return null;
      end = x;
    } else {
      end = start;
      if (src[start] !== ch(".")) {
        const digits = this.digits(start, 10);
        if (digits === null) return null;
        end = digits;
      }
      if (end < src.length && src[end] === ch(".")) {
        isInteger = false;
        end++;
        if (end < src.length && isAsciiDigit(src[end])) {
          const digits = this.digits(end, 10);
          if (digits === null) return null;
          end = digits;
        } else {
          if (end < src.length && src[end] === ch("_")) return null;
        }
      }
      if (end < src.length && (src[end] === 101 || src[end] === 69)) {
        isInteger = false;
        end++;
        if (end < src.length && (src[end] === 43 || src[end] === 45)) end++;
        const digits = this.digits(end, 10);
        if (digits === null) return null;
        end = digits;
      }
    }
    const isBigint = isInteger && holdsFor(end, at => at < src.length && src[at] === ch("n"));
    const text = pinned(this.buffer.taken());
    text.length = 0;
    for (let i = start; i < end; i++) {
      const c = src[i];
      if (c !== ch("_")) text.push(c);
    }
    let token: TokenT;
    if (isBigint) {
      end++;
      const decimal = radix === 10 ? pinned(text.clone()) : pinned(decimalDigits(cut(text.room, 2, text.length), radix));
      this.atom = this.names.atom(Text.notInSource(this.src, decimal.bytes()), this.atoms);
      token = TokenT.BigInt;
    } else {
      let x: number;
      if (radix === 10) {
        const bytes = text.bytes();
        const x2 = isUtf8(bytes) ? floatIn(latin1(bytes)) : null;
        x = x2 ?? floatOf(0x7ff8000000000000n);
      } else {
        x = numberFromDigits(cut(text.room, 2, text.length), radix);
      }
      this.number = x;
      token = TokenT.Number;
    }
    this.buffer.become(text);
    if (this.isAtStartOfName(end)) return null;
    return [token, end];
  }

  /** `scanNumberFragment`, `scanHexDigits`, `scanBinaryOrOctalDigits`. Returns the end. */
  digitsAndSeparators(this: Pinned<Lexer>, pos: usize, radix: u32, digits: Pinned<Buf>): usize {
    let allowsSeparator: boolean = false;
    let isAfterSeparator: boolean = false;
    for (;;) {
      if (pos >= this.src.length) break;
      const c = this.src[pos];
      if (isDigit(c, radix)) {
        digits.push(c);
        allowsSeparator = true;
        isAfterSeparator = false;
      } else {
        if (c !== ch("_")) break;
        if (allowsSeparator) {
          allowsSeparator = false;
          isAfterSeparator = true;
        } else if (isAfterSeparator) {
          this.report(6189, [pos, pos + 1], []);
        } else {
          this.report(6188, [pos, pos + 1], []);
        }
      }
      pos++;
    }
    if (isAfterSeparator) this.report(6188, [pos - 1, pos], []);
    return pos;
  }

  /** `scanIdentifierParts`: returns the end of the identifier characters that start at `pos`. */
  endOfIdentifierParts(this: Pinned<Lexer>, pos: usize): usize {
    for (;;) {
      let part: [u32, usize] | null;
      if (pos < this.src.length && this.src[pos] === ch("\\")) {
        const x = this.unicodeEscape(pos + 1);
        part = x !== null ? [x[0], x[1] - pos] : null;
      } else {
        part = decode(pos <= this.src.length ? cut(this.src, pos) : NOTHING);
      }
      if (part !== null) {
        const [c, len] = part;
        if (isIdentifierPart(c)) {
          pos += len;
          continue;
        }
      }
      return pos;
    }
  }

  /** `scanNumber`, and the `0x`, `0b` and `0o` cases of `Scan`, for numbers that `unusualNumber` rejects. */
  invalidNumber(this: Pinned<Lexer>, start: usize): void {
    "use cold";
    if (!this.recovers) {
      this.reject(Rejection.UnusualNumber);
      return;
    }
    const digits = pinned(this.buffer.taken());
    digits.length = 0;
    const [token, end]: [TokenT, usize] = this.numberWithErrors(start, digits);
    this.buffer.become(digits);
    this.set(token, start, end);
  }

  /** Returns the token and its end. `digits` is an empty scratch buffer. */
  numberWithErrors(this: Pinned<Lexer>, start: usize, digits: Pinned<Buf>): [TokenT, usize] {
    const src = this.src;
    const x = this.at(start);
    const x2 = this.at(start + 1);
    let radix: u32;
    switch (x2) {
      case ch("x"):
      case ch("X"):
        if (x === ch("0")) {
          radix = 16;
          break;
        }
        radix = 10;
        break;
      case ch("b"):
      case ch("B"):
        if (x === ch("0")) {
          radix = 2;
          break;
        }
        radix = 10;
        break;
      case ch("o"):
      case ch("O"):
        if (x === ch("0")) {
          radix = 8;
          break;
        }
        radix = 10;
        break;
      default:
        radix = 10;
    }
    if (radix !== 10) {
      const end = this.digitsAndSeparators(start + 2, radix, digits);
      if (digits.length === 0) {
        const code = radix === 16 ? 1125 : radix === 2 ? 1177 : 1178;
        this.report(code, [end, end], []);
        digits.push(ch("0"));
      }
      // `scanBigIntSuffix`. Whatever follows is the next token.
      if (this.at(end) === ch("n")) {
        const decimal = pinned(decimalDigits(digits.bytes(), radix));
        this.atom = this.names.atom(Text.notInSource(src, decimal.bytes()), this.atoms);
        return [TokenT.BigInt, end + 1];
      }
      this.number = numberFromDigits(digits.bytes(), radix);
      return [TokenT.Number, end];
    }
    let hasLeadingZero: boolean = false;
    let end: usize;
    if (this.at(start) === ch("0") && this.at(start + 1) === ch("_")) {
      this.report(6188, [start + 1, start + 2], []);
      end = this.digitsAndSeparators(start, 10, digits);
    } else if (this.at(start) === ch("0") && isAsciiDigit(this.at(start + 1))) {
      // `scanDigits`
      end = start + 1;
      while (isAsciiDigit(this.at(end))) end++;
      const from = start + 1;
      const rest = from <= end && end <= src.length ? cut(src, from, end) : NOTHING;
      let found: boolean = true;
      for (const item of rest) {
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
            holds = true;
            break;
          default:
            holds = false;
        }
        if (!holds) {
          found = false;
          break;
        }
      }
      if (found) {
        // `strconv.ParseInt(digits, 8, 64)`
        let sum: i64 = 0n;
        for (const item of rest) sum = saturatingAddI64(saturatingMulI64(sum, 8n), i64((item - ch("0")) & 255));
        this.number = Number(sum);
        // After a `-`, the error starts one byte earlier, no matter what's between the two.
        let sign: string;
        let from2: usize;
        if (this.token === TokenT.Minus) {
          sign = "-";
          from2 = Math.max(start - 1, 0);
        } else {
          sign = "";
          from2 = start;
        }
        const syntax = `${sign}0o${sum.toString(8)}`;
        this.report(1121, [from2, end], [bytesNear(syntax)]);
        return [TokenT.Number, end];
      }
      hasLeadingZero = true;
      digits.add(rest);
    } else {
      end = this.digitsAndSeparators(start, 10, digits);
    }
    const endOfFixedPart = end;
    if (this.at(end) === ch(".")) {
      digits.push(ch("."));
      end = this.digitsAndSeparators(end + 1, 10, digits);
    }
    const x3 = this.at(end);
    const isScientific = x3 === 101 || x3 === 69;
    if (isScientific) {
      const mantissa = digits.length;
      digits.push(ch("e"));
      end++;
      const sign = this.at(end);
      if (sign === 43 || sign === 45) {
        digits.push(sign);
        end++;
      }
      const preamble = digits.length;
      end = this.digitsAndSeparators(end, 10, digits);
      if (digits.length === preamble) {
        // "Digit expected."
        this.report(1124, [end, end], []);
        digits.truncate(mantissa);
      }
    }
    const bytes = digits.bytes();
    const x4 = isUtf8(bytes) ? floatIn(latin1(bytes)) : null;
    this.number = x4 ?? floatOf(0x7ff8000000000000n);
    if (hasLeadingZero) {
      // Neither an `n` suffix nor whatever follows is checked.
      this.report(1489, [start, end], []);
      return [TokenT.Number, end];
    }
    let token = TokenT.Number;
    if (endOfFixedPart === end && this.at(end) === ch("n")) {
      // `scanBigIntSuffix`, `ParsePseudoBigInt`
      let count = 0;
      for (const item of digits.bytes()) {
        if (item !== ch("0")) break;
        count++;
      }
      const zeros = Math.min(count, Math.max(digits.length - 1, 0));
      const decimal = zeros <= digits.length ? cut(digits.room, zeros, digits.length) : NOTHING;
      this.atom = this.names.atom(Text.notInSource(src, decimal), this.atoms);
      token = TokenT.BigInt;
      end++;
    }
    const follows = decode(end <= src.length ? cut(src, end) : NOTHING);
    const isBeforeName = follows !== null && isIdentifierStart(follows[0]);
    if (!isBeforeName) return [token, end];
    const endOfName = this.endOfIdentifierParts(end);
    if (token !== TokenT.BigInt && end <= endOfName && endOfName <= src.length && isText(cut(src, end, endOfName), "n")) {
      // The `n` is part of the token.
      if (isScientific) {
        this.report(1352, [start, endOfName], []);
        return [token, endOfName];
      }
      if (endOfFixedPart < end) {
        this.report(1353, [start, endOfName], []);
        return [token, endOfName];
      }
    }
    // The name is the next token.
    this.report(1351, [end, endOfName], []);
    return [token, end];
  }

  /** `ReScanGreaterThanToken`: the token is a `>`. */
  rescanGreaterThan(this: Pinned<Lexer>): void {
    const pos = this.start;
    const x = this.at(pos + 1);
    const x2 = this.at(pos + 2);
    const x3 = this.at(pos + 3);
    let token: TokenT;
    let len: usize;
    if (x === ch(">") && x2 === ch(">") && x3 === ch("=")) {
      token = TokenT.GreaterThanGreaterThanGreaterThanEquals;
      len = 4;
    } else if (x === ch(">") && x2 === ch(">")) {
      token = TokenT.GreaterThanGreaterThanGreaterThan;
      len = 3;
    } else if (x === ch(">") && x2 === ch("=")) {
      token = TokenT.GreaterThanGreaterThanEquals;
      len = 3;
    } else if (x === ch(">")) {
      token = TokenT.GreaterThanGreaterThan;
      len = 2;
    } else if (x === ch("=")) {
      token = TokenT.GreaterThanEquals;
      len = 2;
    } else {
      return;
    }
    this.token = token;
    this.end = (pos + len) >>> 0;
  }

  /** `ReScanSlashToken`: the token is a `/` or a `/=` where an expression starts. */
  rescanSlash(this: Pinned<Lexer>): void {
    const { src, start } = this;
    let pos: usize = start + 1;
    let isInClass: boolean = false;
    for (;;) {
      const at = pos;
      if (at >= src.length || (at < src.length && (src[at] === 10 || src[at] === 13))) {
        this.unterminatedRegex(pos);
        return;
      }
      if (at < src.length && src[at] === ch("/") && !isInClass) break;
      if (at < src.length && src[at] === ch("[")) {
        isInClass = true;
      } else if (at < src.length && src[at] === ch("]")) {
        isInClass = false;
      } else if (at < src.length && src[at] === ch("\\")) {
        const at2 = pos + 1;
        if (at2 >= src.length || (at2 < src.length && (src[at2] === 10 || src[at2] === 13))) {
          this.unterminatedRegex(pos + 1);
          return;
        }
        // Skip the escaped character only if it's one byte. A longer one is handled like an unescaped
        // character.
        const at3 = pos + 1;
        if (at3 < src.length && isAsciiCode(src[at3])) pos++;
      } else if (at < src.length && src[at] === 226) {
        if (this.isTypescript5 || this.decodesIllFormedText) {
          const to = pos + 3;
          if (pos <= to && to <= src.length && to - pos === 3 && src[pos + 1] === 128 && (src[pos + 2] === 168 || src[pos + 2] === 169)) {
            // TypeScript 7's scanner reads bytes here, so only "\n" and "\r" end a line. In the language U+2028 and U+2029 do too.
            this.unterminatedRegex(pos);
            return;
          }
        }
      }
      pos++;
    }
    pos++;
    // The flags: any characters that can be part of a name.
    for (;;) {
      const at = pos;
      if (at < src.length) {
        const c = src[at];
        if (isNameByte(c)) {
          pos++;
          continue;
        }
      }
      if (at < src.length && src[at] >= 128) {
        const decode2 = decode(cut(src, pos));
        done3: {
          if (decode2 !== null) {
            const [c, len] = decode2;
            if (isIdentifierPart(c)) {
              pos += len;
              break done3;
            }
          }
          if (decode2 !== null) break;
          if (decode2 === null && this.recovers) break;
          this.reject(Rejection.NotUtf8);
          return;
        }
      } else {
        break;
      }
    }
    const bytes = cut(src, start, pos);
    if (!isUtf8(bytes) && !this.recovers) {
      this.reject(Rejection.NotUtf8);
      return;
    }
    this.set(TokenT.Regex, start, pos);
  }

  /** `ReScanSlashToken`, for a regular expression whose line ends at `endOfLine`. */
  unterminatedRegex(this: Pinned<Lexer>, endOfLine: usize): void {
    "use cold";
    if (!this.recovers) {
      this.reject(Rejection.Unterminated);
      return;
    }
    const { src, start } = this;
    // "Search for the nearest unbalanced bracket for better recovery."
    let isInEscape: boolean = false;
    let isInQuantifier: boolean = false;
    let classes: usize = 0;
    let groups: usize = 0;
    let end: usize = start + 1;
    outer: for (const c of end <= endOfLine && endOfLine <= src.length ? cut(src, end, endOfLine) : NOTHING) {
      matched: {
        if (isInEscape) {
          isInEscape = false;
          break matched;
        }
        switch (c) {
          case ch("\\"):
            isInEscape = true;
            break matched;
          case ch("["):
            classes++;
            break matched;
          case ch("]"):
            if (classes !== 0) {
              classes--;
              break matched;
            }
            break;
        }
        if (classes !== 0) break matched;
        switch (c) {
          case ch("{"):
            isInQuantifier = true;
            break matched;
          case ch("}"):
            if (isInQuantifier) {
              isInQuantifier = false;
              break matched;
            }
            break;
        }
        if (isInQuantifier) break matched;
        switch (c) {
          case ch("("):
            groups++;
            break matched;
          case ch(")"):
            if (groups !== 0) {
              groups--;
              break matched;
            }
            break outer;
          case ch("]"):
          case ch("}"):
            break outer;
        }
      }
      end++;
    }
    // "Whitespaces and semicolons at the end are not likely to be part of the regex"
    while (end > start + 1) {
      const x = decodeLast(end <= src.length ? cut(src, 0, end) : NOTHING);
      if (x !== null) {
        const [c, len] = x;
        if (isWhiteSpaceLike(c | 0) || c === 59) {
          end -= len;
          continue;
        }
      }
      break;
    }
    this.report(1161, [start, end], []);
    this.set(TokenT.Regex, start, end);
  }

  /** `ScanJsxIdentifier`: the token is a name or keyword, which is extended across any `-`. */
  scanJsxIdentifier(this: Pinned<Lexer>): void {
    if (!tIsIdentifierOrKeyword(this.token) || this.token === TokenT.PrivateIdentifier) return;
    const src = this.src;
    let end: usize = this.end;
    if (end < src.length && src[end] === ch("-")) {
      for (;;) {
        if (end >= src.length) break;
        const c = src[end];
        if (!(isNameByte(c) || c === ch("-"))) break;
        end++;
      }
      if (end < src.length && (src[end] === 92 || src[end] >= 128)) {
        this.reject(Rejection.Unsupported);
        return;
      }
      const text = Text.fromSource(src, this.start, end);
      this.atom = this.names.atom(text, this.atoms);
      this.end = end >>> 0;
    }
    this.token = TokenT.Identifier;
  }

  /**
   * `ScanJsxAttributeValue`: scans the token after an attribute's `=`. A string has no escapes, and its value is the
   * text between the quotes.
   */
  scanJsxAttributeValue(this: Pinned<Lexer>): void {
    const before = this.end;
    // `next` scans a JavaScript string, so it rejects one that contains a line break.
    const savedRejection = this.rejection;
    const firstComment = this.comments.length;
    this.next();
    const src = this.src;
    const x = this.rejection === savedRejection;
    if (x && this.token !== TokenT.String) return;
    if (x && this.plainString === this.start && this.flagged.length === 0 && this.errors.length === 0) return;
    let start: usize;
    if (x) {
      start = this.start;
    } else {
      if (!x && this.recovers) return;
      // Rescan it from the quote.
      this.rejection = savedRejection;
      let pos: usize = before;
      for (;;) {
        const at = pos;
        const at2 = pos + 1;
        if (at < src.length && (src[at] === ch(" ") || src[at] === 9 || src[at] === 10 || src[at] === 13)) {
          pos++;
        } else if (
          at < src.length &&
          src[at] === ch("/") &&
          at2 < src.length &&
          src[at2] === ch("/") &&
          this.skipsCommentsBeforeJsxStrings()
        ) {
          pos = this.endOfLine(pos);
        } else if (
          at < src.length &&
          src[at] === ch("/") &&
          at2 < src.length &&
          src[at2] === ch("*") &&
          this.skipsCommentsBeforeJsxStrings()
        ) {
          const from = pos + 2;
          const rest: Bytes = from <= src.length ? cut(src, from) : NOTHING;
          const len = indexOf(rest, letters("*/"));
          if (len === null) break;
          pos += len + 4;
        } else {
          break;
        }
      }
      if (!(pos < src.length && (src[pos] === 34 || src[pos] === 39))) {
        this.reject(Rejection.Unsupported);
        // The string reads the same in JSX as in JavaScript.
        return;
      }
      // TypeScript 5 scans a JavaScript string there, and rejects it as one.
      if (pos > before && this.scansJsxStringsAsTypescript5()) {
        this.reject(Rejection.Unterminated);
        return;
      }
      // The rejected string wasn't a token. The next token is the string at `pos`.
      const all = this.comments.all();
      for (let i = firstComment; i < all.length; i++) all[i] = all[i].withNextTokenStart(pos >>> 0);
      start = pos;
    }
    // What looked like an escape isn't one in JSX.
    this.discardFlaggedFrom(start >>> 0);
    if (this.errors.length !== 0 && this.isJavascriptString(before, start)) return;
    const quote = src[start];
    const len = indexOfCharUsize(cut(src, start + 1), quote);
    if (len === null) {
      this.unterminatedJsxString(before, start);
      return;
    }
    const text = cut(src, start + 1, start + 1 + len);
    const isWellFormed = isUtf8(text);
    if (!isWellFormed && !this.recovers) {
      this.reject(Rejection.NotUtf8);
      return;
    }
    if (start !== before && containsChar(text, ch("\\")) && this.isStringWithEscapes(before, start)) return;
    this.atom = this.atomOfWritten(start + 1, start + 1 + len, isWellFormed);
    this.set(TokenT.String, start, start + len + 2);
  }

  /** True if the string at `start`, which has a backslash, stays the way `next` scanned it. */
  isStringWithEscapes(this: Pinned<Lexer>, before: usize, start: usize): boolean {
    "use cold";
    if (!this.recovers) {
      this.reject(Rejection.Unsupported);
      return true;
    }
    return this.isJavascriptString(before, start);
  }

  /**
   * In TypeScript 5 and 6, which typescript-estree runs on, whitespace before the quote is enough for
   * `scanJsxAttributeValue` to leave the string to `scan`. Babel, acorn-jsx and oxc scan it like TypeScript 7.
   */
  scansJsxStringsAsTypescript5(this: Pinned<Lexer>): boolean {
    "use inline";
    return this.isTypescript5 && !this.isEcmascript && !this.isBabel && !this.isOxc;
  }

  /**
   * acorn, Babel and oxc skip a comment between the `=` and the quote, like anywhere else. TypeScript scans a
   * JavaScript string after one.
   */
  skipsCommentsBeforeJsxStrings(this: Pinned<Lexer>): boolean {
    return this.isEcmascript || this.isOxc;
  }

  /** `ScanJsxAttributeValue`: true if the string at `start` is left to `Scan`, which happens after a comment. */
  isJavascriptString(this: Pinned<Lexer>, before: usize, start: usize): boolean {
    "use cold";
    let pos: usize = before;
    for (;;) {
      const x = decode(pos <= start && start <= this.src.length ? cut(this.src, pos, start) : NOTHING);
      if (x === null) break;
      const [c, len] = x;
      if (!isWhiteSpaceLike(c | 0)) break;
      pos += len;
    }
    if ((pos < start && !this.skipsCommentsBeforeJsxStrings()) || (before < start && this.scansJsxStringsAsTypescript5())) return true;
    this.discardErrorsFrom(before >>> 0);
    return false;
  }

  /** `scanString(true)`, for a string at `start` that runs to the end of the text. */
  unterminatedJsxString(this: Pinned<Lexer>, before: usize, start: usize): void {
    "use cold";
    const src = this.src;
    const end = src.length;
    if (!this.error(Rejection.Unterminated, 1002, [end, end], [])) return;
    // The error belongs to the scan that began at `before`, so resetting to a mark at the string must keep it.
    const last = this.origins.length - 1;
    if (this.origins.length > 0) this.origins.room[last] = before >>> 0;
    const text = Text.fromSource(src, start + 1, end);
    this.atom = this.names.atom(text, this.atoms);
    this.set(TokenT.String, start, end);
  }

  /**
   * `ScanJsxToken`: scans an element's child, starting at the end of the current token. Whitespace-only text that
   * contains a line break isn't a child.
   */
  nextJsxChild(this: Pinned<Lexer>): void {
    const src = this.src;
    this.fullStart = this.end;
    let newlineBefore: boolean = false;
    let start: usize = this.end;
    for (;;) {
      const at = start;
      if (at >= src.length) {
        this.newlineBefore = newlineBefore;
        this.set(TokenT.Eof, src.length, src.length);
        return;
      }
      if (at < src.length && src[at] === ch("{")) {
        this.newlineBefore = newlineBefore;
        this.set(TokenT.OpenBrace, start, start + 1);
        return;
      }
      if (at < src.length && src[at] === ch("<")) {
        const at2 = start + 1;
        if (at2 < src.length && src[at2] === ch("/") && !this.isEcmascript && !this.isOxc) {
          this.newlineBefore = newlineBefore;
          this.set(TokenT.LessThanSlash, start, start + 2);
          return;
        }
      }
      if (at < src.length && src[at] === ch("<")) {
        this.newlineBefore = newlineBefore;
        this.set(TokenT.LessThan, start, start + 1);
        return;
      }
      // Usually only a line break and indentation separate two elements.
      let end: usize = start;
      let hasLineBreak: boolean = false;
      for (;;) {
        if (!(end < src.length && (src[end] === 32 || src[end] === 9 || src[end] === 10 || src[end] === 13))) break;
        const c = src[end];
        hasLineBreak ||= c === 10 || c === 13;
        end++;
      }
      let isOnlyWhitespace: boolean;
      if (end >= src.length || (end < src.length && src[end] === ch("{"))) {
        isOnlyWhitespace = true;
      } else if (end < src.length && src[end] === ch("<")) {
        // `<<` may start a conflict marker.
        const at = end + 1;
        isOnlyWhitespace = !(at < src.length && src[at] === ch("<"));
      } else {
        isOnlyWhitespace = false;
      }
      if (isOnlyWhitespace && hasLineBreak) {
        newlineBefore = true;
        start = end;
        continue;
      }
      const rest = cut(src, start);
      const len = indexOfAny(rest, letters("{<")) ?? rest.length;
      const text = cut(rest, 0, len);
      // Each `>` or `}` is an error but stays part of the text.
      if (indexOfAny(text, letters(">}")) !== null && !this.closersInJsxText(start, text)) return;
      const to = len + 2;
      if (len <= to && to <= rest.length && isText(cut(rest, len, to), "<<") && this.conflictMarkerInJsx(start + len)) return;
      this.newlineBefore = newlineBefore;
      const needsFixing = text.some(x => x === 38 || x === 10 || x === 13 || x >= 128);
      if (!needsFixing) {
        const text = Text.fromSource(src, start, start + len);
        this.atom = this.names.atom(text, this.atoms);
        this.set(TokenT.JsxText, start, start + len);
        return;
      }
      let fixed: Pinned<Buf>;
      if (isUtf8(text)) {
        fixed = this.jsxTextValue(text);
      } else {
        const decoded = this.decodeIllFormedJsxText(text);
        if (decoded !== null) fixed = this.jsxTextValue(decoded.bytes());
        else return;
      }
      if (fixed.length === 0) {
        newlineBefore = true;
        start += len;
        continue;
      }
      this.atom = this.names.atom(Text.notInSource(src, fixed.bytes()), this.atoms);
      this.set(TokenT.JsxText, start, start + len);
      return;
    }
  }

  /** `ScanJsxTokenEx`: reports each `>` and `}` in `text`. Returns true if the scanner continues. */
  closersInJsxText(this: Pinned<Lexer>, start: usize, text: Bytes): boolean {
    "use cold";
    if (!this.recovers) {
      this.reject(Rejection.Reported);
      return false;
    }
    for (let at = 0; at < text.length; at++) {
      const c = text[at];
      let code: u32;
      if (c === ch(">")) code = 1382;
      else if (c === ch("}")) code = 1381;
      else continue;
      this.report(code, [start + at, start + at + 1], []);
    }
    return true;
  }

  /**
   * `ScanJsxTokenEx`: true if a conflict marker ends the JSX text at `pos`. The text and the marker become one
   * token.
   */
  conflictMarkerInJsx(this: Pinned<Lexer>, pos: usize): boolean {
    "use cold";
    if (!this.isConflictMarker(pos)) return false;
    if (!this.recovers) {
      this.reject(Rejection.ConflictMarker);
      return true;
    }
    const end = this.conflictMarker(pos);
    // `newlineBefore` keeps the previous token's value, like `tokenFlags`.
    this.set(TokenT.ConflictMarker, this.fullStart, end);
    return true;
  }

  /** Returns the JSX text `text`, which isn't valid UTF-8, as WTF-8. `null`: the file's text is rejected. */
  decodeIllFormedJsxText(this: Pinned<Lexer>, text: Bytes): Pinned<Buf> | null {
    "use cold";
    if (!this.recovers) {
      this.reject(Rejection.NotUtf8);
      return null;
    }
    return this.decodesIllFormedText ? readAsBunRun(text) : Buf.ofText(withReplacementCharacters(text));
  }
}

/**
 * Outside a script: the position of the first `<!--` that was scanned as `<`, and of the first one preceded only by
 * whitespace and comments on its line. For oxc, the former starts a comment unless the file's name makes it a module,
 * and the latter is an error in such a module.
 */
export class HtmlOpens implements Value {
  constructor(
    public first: u32 | null,
    public firstOnItsLine: u32 | null,
  ) {}

  copy(): HtmlOpens {
    return new HtmlOpens(this.first, this.firstOnItsLine);
  }

  become(this: Pinned<HtmlOpens>, other: HtmlOpens): void {
    this.first = other.first;
    this.firstOnItsLine = other.firstOnItsLine;
  }

  static default(): HtmlOpens {
    return new HtmlOpens(null, null);
  }
}

/** The state a lookahead restores. */
export class Mark implements Value {
  constructor(
    readonly token: TokenT,
    readonly newlineBefore: boolean,
    readonly hasEscape: boolean,
    readonly start: u32,
    readonly end: u32,
    readonly fullStart: u32,
    readonly atom: SemaAtom,
    readonly number: number,
  ) {}
}

const enum CommentForm {
  /** `// comment`, `<!-- comment` or `--> comment` */
  Line,
  /** `/* comment * /` on one line */
  Block,
  MultilineBlock,
}

function isNameByte(byte: u8): boolean {
  "use inline";
  return isAsciiAlphanumeric(byte) || byte === ch("_") || byte === ch("$");
}

/** Returns the code point at the start of `text` and its length in bytes, or `null` if it isn't valid UTF-8. */
function decode(text: Bytes): [u32, usize] | null {
  if (text.length === 0) return null;
  const first = text[0];
  let len: usize;
  matched: {
    if (first <= 127) return [first, 1];
    if (first >= 194 && first <= 223) {
      len = 2;
      break matched;
    }
    switch (first) {
      case 224:
      case 225:
      case 226:
      case 227:
      case 228:
      case 229:
      case 230:
      case 231:
      case 232:
      case 233:
      case 234:
      case 235:
      case 236:
      case 237:
      case 238:
      case 239:
        len = 3;
        break matched;
      case 240:
      case 241:
      case 242:
      case 243:
      case 244:
        len = 4;
        break matched;
    }
    return null;
  }
  if (len > text.length) return null;
  const bytes = cut(text, 0, len);
  if (!isUtf8(bytes)) return null;
  const valid = latin1(bytes);
  let found: u32 | null = null;
  for (let next: usize = 0; next < valid.length;) {
    const char = charIn(valid, next);
    next = next + char[1];
    found = char[0];
    break;
  }
  if (found === null) return null;
  return [found, len];
}

/** `DecodeLastRuneInString`: returns the code point at the end of `text` and its length in bytes. */
function decodeLast(text: Bytes): [u32, usize] | null {
  let found: [u32, usize] | null = null;
  for (let item = 1; item < 5; item++) {
    const f = (len: usize): [u32, usize] | null => {
      if (text.length < len) return null;
      const from = text.length - len;
      if (from > text.length) return null;
      const last = cut(text, from);
      const lastDecode = decode(last);
      return lastDecode !== null && lastDecode[1] === len ? lastDecode : null;
    };
    const f2 = f(item);
    if (f2 !== null) {
      found = f2;
      break;
    }
  }
  return found;
}

/** Validates a text that can be long. */
function lexerIsUtf8(text: Bytes): boolean {
  "use inline";
  const isValid = isValidUtf8(text);
  return isValid;
}

/** Decodes `text` the way Go does. Each byte that isn't valid UTF-8 becomes U+FFFD. */
function withReplacementCharacters(text: Bytes): string {
  let read: string = "";
  while (text.length !== 0) {
    const [c, len]: [u32, usize] = decode(text) ?? [65533, 1];
    read += utf8Of(fromU32(c) ?? 65533);
    text = len <= text.length ? cut(text, len) : NOTHING;
  }
  return read;
}

/** Returns the value of the JSX text `text`, which is WTF-8: lines are trimmed and joined with a space, whitespace-only lines are dropped, and entities are decoded. */
function fixWhitespaceAndDecodeJsxEntities(text: Bytes, isWhiteSpace: (a: i32) => boolean): Buf {
  const decoded = pinned(new Buf());
  let afterLastNonWhitespace: usize | null = null;
  // Leading whitespace on the first line is kept.
  let firstNonWhitespace: usize | null = 0;
  const codePoints = NewCodePointIterator.init(text);
  let cursor = Cursor.default();
  for (;;) {
    const ref = new Ref<Cursor>(cursor);
    const result = codePoints.next(ref);
    cursor = ref.value;
    if (!result) break;
    const at = cursor.i;
    let isLineBreak: boolean;
    let isWhitespace: boolean;
    if (cursor.c >= 33 && cursor.c <= 126) {
      isLineBreak = false;
      isWhitespace = false;
    } else if (cursor.c === 32 || cursor.c === 9) {
      isLineBreak = false;
      isWhitespace = true;
    } else {
      const c = cursor.c;
      isLineBreak = isJsLineTerminator(c >>> 0);
      isWhitespace = isWhiteSpace(c);
    }
    if (isLineBreak) {
      if (firstNonWhitespace !== null && afterLastNonWhitespace !== null) {
        if (decoded.length !== 0) decoded.push(ch(" "));
        decodeJsxEntities(cut(text, firstNonWhitespace, afterLastNonWhitespace), decoded);
      }
      firstNonWhitespace = null;
    } else if (!isWhitespace) {
      afterLastNonWhitespace = at + cursor.width;
      if (firstNonWhitespace === null) firstNonWhitespace = at;
    }
  }
  // So is trailing whitespace on the last line.
  if (firstNonWhitespace !== null) {
    if (decoded.length !== 0) decoded.push(ch(" "));
    decodeJsxEntities(cut(text, firstNonWhitespace), decoded);
  }
  return decoded.moved();
}

function decodeJsxEntities(text: Bytes, decoded: Pinned<Buf>): void {
  for (;;) {
    const at = indexOfCharUsize(text, ch("&"));
    if (at === null) break;
    pushWtf8(decoded, cut(text, 0, at));
    text = cut(text, at + 1);
    const index = indexOfCharUsize(text, ch(";"));
    const entity = index !== null && 0 !== index ? cut(text, 0, index) : null;
    let c: u32 | null;
    if (entity !== null) {
      const number = stripPrefix(entity, "#");
      if (number !== null) {
        const hex = stripPrefix(number, "x");
        const parsed = hex !== null && number.length > 1 ? parseEntityNumber(hex, 16) : parseEntityNumber(number, 10);
        c = parsed ?? 65533;
      } else {
        const x = jsxentityGet(entity);
        c = x !== null ? x >>> 0 : null;
      }
    } else {
      c = null;
    }
    if (c !== null && entity !== null) {
      pushCodepointWtf8Joined(decoded, c);
      text = cut(text, entity.length + 1);
    } else {
      decoded.push(ch("&"));
    }
  }
  pushWtf8(decoded, text);
}

/** Returns the code point for the digits of `&#..;`. */
function parseEntityNumber(digits: Bytes, radix: u8): u32 | null {
  const number: i32 | null = orNull(() => parseInt<i32>(digits, radix, i32TryFromTryFrom, i32TryFromWide), ThrownParseIntError);
  if (number === null) return null;
  return number >= 0 && number <= 0x10ffff ? number : null;
}

/** `ParsePseudoBigInt`: converts the base-`radix` digits `digits` to base 10. */
function decimalDigits(digits: Bytes, radix: u32): Buf {
  const limbs = pinned(vecOf<u32>([0]));
  // Base 1e9, least significant first.
  for (const digit of digits) {
    let carry = u64(toDigit(digit, radix) ?? 0);
    const all = limbs.all();
    for (let i = 0; i < all.length; i++) {
      const value = wrapU64(u64(all[i]) * u64(radix) + carry);
      all[i] = int(value % 0x3b9aca00n);
      carry = value / 0x3b9aca00n;
    }
    if (carry > 0n) limbs.push(int(carry & 0xffffffffn));
  }
  let limbs2 = limbs.all();
  const left = limbs2;
  if (left.length > 0) limbs2 = subarray(left, 0, left.length - 1);
  let decimal: string = left.length > 0 ? String(left[left.length - 1]) : "";
  for (let i = limbs2.length - 1; i >= 0; i--) {
    const limb = limbs2[i];
    const how = Formatter.with(1761607712, 9, null);
    decimal += how.number(String(limb));
  }
  return Buf.ofText(decimal);
}

/** Returns the value of the base-`radix` digits `digits`, rounded once. `radix` is a power of two. */
function numberFromDigits(digits: Bytes, radix: u32): number {
  let integer = RadixInteger.default();
  for (const digit of digits) {
    const digit2 = toDigit(digit, radix);
    if (digit2 === null) continue;
    integer = integer.pushDigit(ctz32(radix), digit2);
  }
  return integer.toF64();
}
