import { ch } from "dough";
import { Vec8, bytesOf } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Redirects } from "./ast.ts";
import { TextRange, TokenTag } from "./tokens.ts";
import type { Token } from "./tokens.ts";
import {
  appendCharToStrPool,
  breakWord,
  eat,
  eatComment,
  eatJsObjRef,
  eatJsStringRef,
  eatRedirect,
  eatSimpleRedirect,
  eatSimpleRedirectOperator,
  eatSubshell,
  eatVar,
  handleJsStringRef,
  lexerPeek,
  looksLikeJsObjRef,
  looksLikeJsStringRef,
} from "./words.ts";
import { CharState, InputChar, SPECIAL_CHARS_TABLE, ShellCharIter, SrcKind } from "./chars.ts";

const BYTES_JS_SPACE_OBJECT_SPACE_REFERENCE_SPACE_NOT_SPACE_ALLOWED_SPACE_IN_SPACE_DOUBLE_SPACE_QUOTES = bytesOf(
  "JS object reference not allowed in double quotes",
);
const BYTES_UNEXPECTED_SPACE_27_29_27 = bytesOf("Unexpected ')'");
const BYTES_UNEXPECTED_SPACE_EOF = bytesOf("Unexpected EOF");
const BYTES_PIPING_SPACE_STDOUT_SPACE_AND_SPACE_STDERR_SPACE_28_60_7c_26_60_29_SPACE_IS_SPACE_NOT_SPACE_SUPPORTED_SPACE_YET_DOT_SPACE_PLEASE_SPACE_FILE_SPACE_AN_SPACE_ISSUE_SPACE_ON_SPACE_GITHUB_DOT =
  bytesOf("Piping stdout and stderr (`|&`) is not supported yet. Please file an issue on GitHub.");
const BYTES_UNCLOSED_SPACE_COMMAND_SPACE_SUBSTITUTION = bytesOf("Unclosed command substitution");
const BYTES_UNCLOSED_SPACE_SUBSHELL = bytesOf("Unclosed subshell");

export class LexResult implements Value {
  constructor(
    readonly errors: Gc<LexError[]>,
    readonly tokens: Gc<Token[]>,
    readonly strpool: Bytes,
    readonly jsStringRanges: Gc<TextRange[]>,
  ) {}
}

class LexError implements Value {
  constructor(
    /** Allocated with lexer arena */
    readonly msg: TextRange,
  ) {}
}

/**
 * A special char used to denote the beginning of a special token
 * used for substituting JS variables into the script string.
 *
 * \b (decimal value of 8) is deliberately chosen so that it is not
 * easy for the user to accidentally use this char in their script.
 */
export const SPECIAL_JS_CHAR = 8;

export const MAX_SUBSHELL_DEPTH = 128;

export const LEX_JS_OBJREF_PREFIX = "\x08__bun_";

export const LEX_JS_STRING_PREFIX = "\x08__bunstr_";

export const LEX_JS_REF_TERMINATOR = SPECIAL_JS_CHAR;

export const enum StringEncoding {
  Ascii,
  Wtf8,
}

export const enum LexerError {
  SubshellDepthExceeded,
}

export const enum SubShellKind {
  /** (echo hi; echo hello) */
  Normal,
  /** `echo hi; echo hello` */
  Backtick,
  /** $(echo hi; echo hello) */
  Dollar,
}

export const enum RedirectDirection {
  Out,
  In,
}

/** Whether `Lexer::break_word` follows the text it flushes with a `Token::Delimit`. */
export const enum AddDelimiter {
  /** More of the same word follows (`$VAR`, `*`, `{`, a quote). */
  No,
  /** Only after text that was pending; nothing is pushed otherwise. */
  AfterText,
  /** Whitespace or an operator: delimits the word even when its last part was already pushed. */
  AfterWord,
}

class BacktrackSnapshot implements Value {
  constructor(
    readonly chars: ShellCharIter,
    readonly j: u32,
    readonly wordStart: u32,
    readonly delimitQuote: boolean,
  ) {}

  copy(): BacktrackSnapshot {
    return new BacktrackSnapshot(this.chars.copy(), this.j, this.wordStart, this.delimitQuote);
  }
}

export class Lexer implements Value {
  constructor(
    public chars: ShellCharIter,
    /**
     * Tell us the beginning of a "word", indexes into the string pool (`buf`)
     * Anytime a word is added, this needs to be updated
     */
    public wordStart: u32,
    /**
     * Keeps track of the end of a "word", indexes into the string pool (`buf`),
     * anytime characters are added to the string pool this needs to be updated
     */
    public j: u32,
    public strpool: Vec8,
    public tokens: Token[],
    public delimitQuote: boolean,
    readonly inSubshell: SubShellKind | null,
    readonly subshellDepth: u32,
    public errors: LexError[],
    /**
     * Strpool ranges that hold bytes spliced in from interpolated JS values
     * (`\x08__bunstr_N` refs). Interpolated bytes are data, not shell
     * syntax, so the parser must not reinterpret them (e.g. an `=` inside
     * one must not create an env assignment).
     */
    public jsStringRanges: TextRange[],
    /**
     * Contains a list of strings we need to escape
     * Not owned by this struct
     */
    readonly stringRefs: Gc<string[]>,
    /** Number of JS object references expected (for bounds validation) */
    readonly jsobjsLen: u32,
  ) {}
}

export function lexerCreate<ENCODING extends Exact<StringEncoding>>(
  encoding: ENCODING,
  src: Bytes,
  stringsToEscape: Gc<string[]>,
  jsobjsLen: u32,
): Lexer {
  return new Lexer(ShellCharIter.init(encoding, src), 0, 0, new Vec8(), [], false, null, 0, [], [], stringsToEscape, jsobjsLen);
}

export function getResult(lexer: Own<Lexer>): LexResult {
  return new LexResult(lexer.errors, lexer.tokens, lexer.strpool.finish(), lexer.jsStringRanges);
}

export function lexerAddError(lexer: Lexer, msg: Uint8Array): void {
  const start = lexer.strpool.length;
  lexer.strpool.add(msg);
  const end = lexer.strpool.length;
  lexer.errors.push(new LexError(new TextRange(start, end)));
}

export function makeSublexer(lexer: Lexer, kind: SubShellKind): Lexer {
  const chars = lexer.chars.copy();
  const old = lexer.strpool;
  lexer.strpool = new Vec8();
  const old2 = lexer.tokens;
  lexer.tokens = [];
  const old3 = lexer.errors;
  lexer.errors = [];
  const old4 = lexer.jsStringRanges;
  lexer.jsStringRanges = [];
  const sublexer = new Lexer(
    chars,
    lexer.wordStart,
    lexer.j,
    old,
    old2,
    false,
    kind,
    lexer.subshellDepth + 1,
    old3,
    old4,
    lexer.stringRefs,
    lexer.jsobjsLen,
  );
  sublexer.chars.state = CharState.Normal;
  return sublexer;
}

export function continueFromSublexer(lexer: Lexer, sublexer: Lexer): void {
  const old = sublexer.strpool;
  sublexer.strpool = new Vec8();
  lexer.strpool = old;
  const old2 = sublexer.tokens;
  sublexer.tokens = [];
  lexer.tokens = old2;
  const old3 = sublexer.errors;
  sublexer.errors = [];
  lexer.errors = old3;
  const old4 = sublexer.jsStringRanges;
  sublexer.jsStringRanges = [];
  lexer.jsStringRanges = old4;
  lexer.chars = sublexer.chars.copy();
  lexer.wordStart = sublexer.wordStart;
  lexer.j = sublexer.j;
  lexer.delimitQuote = sublexer.delimitQuote;
}

function makeSnapshot(lexer: Lexer): BacktrackSnapshot {
  return new BacktrackSnapshot(lexer.chars.copy(), lexer.j, lexer.wordStart, lexer.delimitQuote);
}

function backtrack(lexer: Lexer, snap: BacktrackSnapshot): void {
  lexer.chars = snap.chars.copy();
  lexer.j = snap.j;
  lexer.wordStart = snap.wordStart;
  lexer.delimitQuote = snap.delimitQuote;
}

function lastTokTag(lexer: Lexer): TokenTag | null {
  if (lexer.tokens.length === 0) return null;
  return lexer.tokens[lexer.tokens.length - 1].kind;
}

export function lex<ENCODING extends Exact<StringEncoding>>(encoding: ENCODING, lexer: Lexer): void {
  for (;;) {
    // Fast path: bulk-consume runs of non-special bytes in Normal state.
    // The guard-arm chain below does not compile to a jump table in
    // debug, so a 1 MiB literal word (see
    // shell-leak-args.test.ts) walks ~20 guard comparisons per byte and
    // overruns the test timeout. This block mirrors what the slow path
    // would do for any byte NOT in SPECIAL_CHARS_TABLE: append to
    // strpool and advance, with no state change.
    if (encoding === StringEncoding.Ascii && lexer.chars.state === CharState.Normal) {
      let scan: [Bytes, usize, usize] | null;
      const src = lexer.chars.src;
      if (src.kind === SrcKind.Ascii) {
        const a = src.value;
        const { bytes, i: start } = a;
        let i: usize = start;
        while (i < bytes.length && !SPECIAL_CHARS_TABLE.isSet(bytes[i])) i++;
        if (i > start) {
          scan = [bytes, start, i];
        } else {
          scan = null;
        }
      } else {
        scan = null;
      }
      if (scan !== null) {
        const [bytes, start, i] = scan;
        const run = bytes.subarray(start, i);
        lexer.strpool.add(run);
        lexer.j += (i - start) >>> 0;
        const src2 = lexer.chars.src;
        if (src2.kind === SrcKind.Ascii) {
          const a2 = src2.value;
          a2.i = i;
        }
        // Keep prev/current consistent with what per-char eat()
        // would have left behind (read by `#` whitespace check
        // and is_immediately_escaped_quote).
        const last = new InputChar(run[run.length - 1] & 0x7f, false);
        if (run.length >= 2) {
          lexer.chars.prev = new InputChar(run[run.length - 2] & 0x7f, false);
        } else {
          lexer.chars.prev = lexer.chars.current;
        }
        lexer.chars.current = last;
        continue;
      }
    }
    let input: InputChar;
    const i = eat(lexer);
    if (i !== null) {
      input = i;
    } else {
      breakWord(lexer, AddDelimiter.AfterText);
      break;
    }
    const { char, escaped } = input;
    // Special token to denote substituted JS variables
    // we use 8 or \b which is a non printable char
    if (char === SPECIAL_JS_CHAR) {
      if (looksLikeJsStringRef(lexer)) {
        const bunstr = eatJsStringRef(encoding, lexer);
        if (bunstr !== null) {
          breakWord(lexer, AddDelimiter.No);
          handleJsStringRef(lexer, bunstr);
          continue;
        }
      } else if (looksLikeJsObjRef(lexer)) {
        const tok = eatJsObjRef(encoding, lexer);
        if (tok !== null) {
          if (lexer.chars.state === CharState.Double) {
            lexerAddError(lexer, BYTES_JS_SPACE_OBJECT_SPACE_REFERENCE_SPACE_NOT_SPACE_ALLOWED_SPACE_IN_SPACE_DOUBLE_SPACE_QUOTES);
            return;
          }
          breakWord(lexer, AddDelimiter.No);
          lexer.tokens.push(tok);
          continue;
        }
      }
    } else if (!escaped) {
      let fellThrough: boolean = false;
      escaped2: {
        if (char === ch("[")) {
          if (lexer.chars.state === CharState.Single || lexer.chars.state === CharState.Double) break escaped2;
          const p = lexerPeek(lexer);
          if (p !== null) {
            if (p.escaped || p.char !== ch("[")) break escaped2;
            const state = makeSnapshot(lexer);
            eat(lexer);
            doBacktrack: {
              let p2: InputChar;
              const p22 = lexerPeek(lexer);
              if (p22 !== null) {
                p2 = p22;
              } else {
                breakWord(lexer, AddDelimiter.AfterText);
                lexer.tokens.push({ kind: TokenTag.DoubleBracketClose });
                fellThrough = true;
                break escaped2;
              }
              if (p2.escaped) break doBacktrack;
              const c2 = p2.char;
              if (c2 === ch(" ") || c2 === ch("\r") || c2 === ch("\n") || c2 === ch("\t")) {
                breakWord(lexer, AddDelimiter.AfterText);
                lexer.tokens.push({ kind: TokenTag.DoubleBracketOpen });
              } else {
                break doBacktrack;
              }
              fellThrough = true;
              break escaped2;
            }
            backtrack(lexer, state);
          }
          break escaped2;
        }
        if (char === ch("]")) {
          if (lexer.chars.state === CharState.Single || lexer.chars.state === CharState.Double) break escaped2;
          const p = lexerPeek(lexer);
          if (p !== null) {
            if (p.escaped || p.char !== ch("]")) break escaped2;
            const state = makeSnapshot(lexer);
            eat(lexer);
            doBacktrack: {
              let p2: InputChar;
              const p22 = lexerPeek(lexer);
              if (p22 !== null) {
                p2 = p22;
              } else {
                breakWord(lexer, AddDelimiter.AfterText);
                lexer.tokens.push({ kind: TokenTag.DoubleBracketClose });
                fellThrough = true;
                break escaped2;
              }
              if (p2.escaped) break doBacktrack;
              const c2 = p2.char;
              if (
                c2 <= 255 &&
                (c2 === ch(" ") ||
                  c2 === ch("\r") ||
                  c2 === ch("\n") ||
                  c2 === ch("\t") ||
                  c2 === ch(";") ||
                  c2 === ch("&") ||
                  c2 === ch("|") ||
                  c2 === ch(">"))
              ) {
                breakWord(lexer, AddDelimiter.AfterText);
                lexer.tokens.push({ kind: TokenTag.DoubleBracketClose });
              } else {
                break doBacktrack;
              }
              fellThrough = true;
              break escaped2;
            }
            backtrack(lexer, state);
          }
          break escaped2;
        }
        if (char === ch("#")) {
          if (lexer.chars.state === CharState.Single || lexer.chars.state === CharState.Double) break escaped2;
          const prev = lexer.chars.prev;
          const whitespacePreceding = prev === null || ShellCharIter.isWhitespace(prev);
          if (!whitespacePreceding) break escaped2;
          breakWord(lexer, AddDelimiter.AfterText);
          eatComment(lexer);
          fellThrough = true;
        } else if (char === ch(";")) {
          if (lexer.chars.state === CharState.Single || lexer.chars.state === CharState.Double) break escaped2;
          breakWord(lexer, AddDelimiter.AfterText);
          lexer.tokens.push({ kind: TokenTag.Semicolon });
          fellThrough = true;
        } else if (char === ch("\n")) {
          if (lexer.chars.state === CharState.Single || lexer.chars.state === CharState.Double) break escaped2;
          breakWord(lexer, AddDelimiter.AfterWord);
          lexer.tokens.push({ kind: TokenTag.Newline });
          fellThrough = true;
        } else if (char === ch("*")) {
          if (lexer.chars.state === CharState.Single || lexer.chars.state === CharState.Double) break escaped2;
          const next = lexerPeek(lexer);
          if (next !== null) {
            if (!next.escaped && next.char === ch("*")) {
              eat(lexer);
              breakWord(lexer, AddDelimiter.No);
              lexer.tokens.push({ kind: TokenTag.DoubleAsterisk });
              fellThrough = true;
              break escaped2;
            }
          }
          breakWord(lexer, AddDelimiter.No);
          lexer.tokens.push({ kind: TokenTag.Asterisk });
          fellThrough = true;
        } else if (char === ch("{")) {
          if (lexer.chars.state === CharState.Single || lexer.chars.state === CharState.Double) break escaped2;
          breakWord(lexer, AddDelimiter.No);
          lexer.tokens.push({ kind: TokenTag.BraceBegin });
          fellThrough = true;
        } else if (char === ch(",")) {
          if (lexer.chars.state === CharState.Single || lexer.chars.state === CharState.Double) break escaped2;
          breakWord(lexer, AddDelimiter.No);
          lexer.tokens.push({ kind: TokenTag.Comma });
          fellThrough = true;
        } else if (char === ch("}")) {
          if (lexer.chars.state === CharState.Single || lexer.chars.state === CharState.Double) break escaped2;
          breakWord(lexer, AddDelimiter.No);
          lexer.tokens.push({ kind: TokenTag.BraceEnd });
          fellThrough = true;
        } else if (char === ch("`")) {
          if (lexer.chars.state === CharState.Single) break escaped2;
          const found = lexer.inSubshell;
          if (found !== null && found === SubShellKind.Backtick) {
            breakWord(lexer, AddDelimiter.AfterWord);
            const toktag = lastTokTag(lexer);
            if (toktag !== null) if (toktag !== TokenTag.Delimit) lexer.tokens.push({ kind: TokenTag.Delimit });
            lexer.tokens.push({ kind: TokenTag.CmdSubstEnd });
            return;
          }
          eatSubshell(encoding, lexer, SubShellKind.Backtick);
          fellThrough = true;
        } else if (char === ch("$")) {
          if (lexer.chars.state === CharState.Single) break escaped2;
          const peeked = lexerPeek(lexer) ?? new InputChar(0, false);
          if (!peeked.escaped && peeked.char === ch("(")) {
            breakWord(lexer, AddDelimiter.No);
            eatSubshell(encoding, lexer, SubShellKind.Dollar);
            fellThrough = true;
            break escaped2;
          }
          // Handle variable
          breakWord(lexer, AddDelimiter.No);
          const varTok = eatVar(encoding, lexer);
          const len = varTok.len();
          if (len === 0) {
            appendCharToStrPool(encoding, lexer, ch("$"));
            breakWord(lexer, AddDelimiter.No);
          } else if (len === 1) {
            blk: {
              const c = lexer.strpool.view()[varTok.start];
              if (c >= ch("0") && c <= ch("9")) {
                lexer.tokens.push({ kind: TokenTag.VarArgv, value: c - ch("0") });
                break blk;
              }
              lexer.tokens.push({ kind: TokenTag.Var, value: varTok });
            }
          } else {
            lexer.tokens.push({ kind: TokenTag.Var, value: varTok });
          }
          lexer.wordStart = lexer.j;
          fellThrough = true;
        } else if (char === ch("(")) {
          if (lexer.chars.state === CharState.Single || lexer.chars.state === CharState.Double) break escaped2;
          breakWord(lexer, AddDelimiter.AfterText);
          eatSubshell(encoding, lexer, SubShellKind.Normal);
          fellThrough = true;
        } else {
          if (char === ch(")")) {
            if (lexer.chars.state === CharState.Single || lexer.chars.state === CharState.Double) break escaped2;
            const found = lexer.inSubshell;
            if (found === null || found !== SubShellKind.Dollar) {
              const found2 = lexer.inSubshell;
              if (found2 === null || found2 !== SubShellKind.Normal) {
                lexerAddError(lexer, BYTES_UNEXPECTED_SPACE_27_29_27);
                fellThrough = true;
                break escaped2;
              }
            }
            breakWord(lexer, AddDelimiter.AfterText);
            // Command substitution can be put in a word so need to add delimiter
            const found3 = lexer.inSubshell;
            if (found3 !== null && found3 === SubShellKind.Dollar) {
              const toktag = lastTokTag(lexer);
              if (toktag !== null)
                if (toktag !== TokenTag.Delimit && toktag !== TokenTag.Semicolon && toktag !== TokenTag.Eof && toktag !== TokenTag.Newline)
                  lexer.tokens.push({ kind: TokenTag.Delimit });
            }
            const found4 = lexer.inSubshell;
            if (found4 !== null && found4 === SubShellKind.Dollar) {
              lexer.tokens.push({ kind: TokenTag.CmdSubstEnd });
            } else {
              const found5 = lexer.inSubshell;
              if (found5 !== null && found5 === SubShellKind.Normal) lexer.tokens.push({ kind: TokenTag.CloseParen });
            }
            return;
          }
          if (char >= ch("0") && char <= ch("9")) {
            if (lexer.chars.state !== CharState.Normal) break escaped2;
            const snapshot = makeSnapshot(lexer);
            const redirect = eatRedirect(lexer, input);
            if (redirect !== null) {
              breakWord(lexer, AddDelimiter.AfterText);
              lexer.tokens.push({ kind: TokenTag.Redirect, value: redirect });
              fellThrough = true;
              break escaped2;
            }
            backtrack(lexer, snapshot);
            break escaped2;
          }
          if (char === ch("|")) {
            if (lexer.chars.state === CharState.Single || lexer.chars.state === CharState.Double) break escaped2;
            breakWord(lexer, AddDelimiter.AfterWord);
            let next: InputChar;
            const n = lexerPeek(lexer);
            if (n !== null) {
              next = n;
            } else {
              lexerAddError(lexer, BYTES_UNEXPECTED_SPACE_EOF);
              return;
            }
            if (!next.escaped && next.char === ch("&")) {
              lexerAddError(
                lexer,
                BYTES_PIPING_SPACE_STDOUT_SPACE_AND_SPACE_STDERR_SPACE_28_60_7c_26_60_29_SPACE_IS_SPACE_NOT_SPACE_SUPPORTED_SPACE_YET_DOT_SPACE_PLEASE_SPACE_FILE_SPACE_AN_SPACE_ISSUE_SPACE_ON_SPACE_GITHUB_DOT,
              );
              return;
            }
            if (next.escaped || next.char !== ch("|")) {
              lexer.tokens.push({ kind: TokenTag.Pipe });
            } else {
              eat(lexer)!;
              lexer.tokens.push({ kind: TokenTag.DoublePipe });
            }
            fellThrough = true;
          } else if (char === ch(">")) {
            if (lexer.chars.state === CharState.Single || lexer.chars.state === CharState.Double) break escaped2;
            breakWord(lexer, AddDelimiter.AfterWord);
            const redirect = eatSimpleRedirect(lexer, RedirectDirection.Out);
            lexer.tokens.push({ kind: TokenTag.Redirect, value: redirect });
            fellThrough = true;
          } else if (char === ch("<")) {
            if (lexer.chars.state === CharState.Single || lexer.chars.state === CharState.Double) break escaped2;
            breakWord(lexer, AddDelimiter.AfterWord);
            const redirect = eatSimpleRedirect(lexer, RedirectDirection.In);
            lexer.tokens.push({ kind: TokenTag.Redirect, value: redirect });
            fellThrough = true;
          } else if (char === ch("&")) {
            if (lexer.chars.state === CharState.Single || lexer.chars.state === CharState.Double) break escaped2;
            breakWord(lexer, AddDelimiter.AfterWord);
            let next: InputChar;
            const n = lexerPeek(lexer);
            if (n !== null) {
              next = n;
            } else {
              lexer.tokens.push({ kind: TokenTag.Ampersand });
              fellThrough = true;
              break escaped2;
            }
            if (next.char === ch(">") && !next.escaped) {
              eat(lexer);
              const inner = eatSimpleRedirectOperator(lexer, RedirectDirection.Out)
                ? Redirects.APPEND | Redirects.STDOUT | Redirects.STDERR
                : Redirects.STDOUT | Redirects.STDERR;
              lexer.tokens.push({ kind: TokenTag.Redirect, value: inner });
            } else if (next.escaped || next.char !== ch("&")) {
              lexer.tokens.push({ kind: TokenTag.Ampersand });
            } else {
              eat(lexer)!;
              lexer.tokens.push({ kind: TokenTag.DoubleAmpersand });
            }
            fellThrough = true;
          } else {
            if (char === ch("'")) {
              if (lexer.chars.state === CharState.Single) {
                breakWord(lexer, AddDelimiter.No);
                lexer.chars.state = CharState.Normal;
                fellThrough = true;
                break escaped2;
              }
              if (lexer.chars.state === CharState.Normal) {
                breakWord(lexer, AddDelimiter.No);
                lexer.chars.state = CharState.Single;
                fellThrough = true;
                break escaped2;
              }
              break escaped2;
            }
            if (char === ch('"')) {
              if (lexer.chars.state === CharState.Single) break escaped2;
              if (lexer.chars.state === CharState.Normal) {
                breakWord(lexer, AddDelimiter.No);
                lexer.chars.state = CharState.Double;
              } else if (lexer.chars.state === CharState.Double) {
                breakWord(lexer, AddDelimiter.No);
                lexer.chars.state = CharState.Normal;
              }
              fellThrough = true;
            } else {
              if (char === ch(" ")) {
                if (lexer.chars.state === CharState.Normal) {
                  breakWord(lexer, AddDelimiter.AfterWord);
                  fellThrough = true;
                  break escaped2;
                }
                break escaped2;
              }
              break escaped2;
            }
          }
        }
      }
      if (fellThrough) continue;
    } else if (char === ch("\n")) {
      if (lexer.chars.state !== CharState.Double) breakWord(lexer, AddDelimiter.AfterWord);
      continue;
    }
    appendCharToStrPool(encoding, lexer, char);
  }
  const subshellKind = lexer.inSubshell;
  if (subshellKind !== null) {
    if (subshellKind === SubShellKind.Dollar || subshellKind === SubShellKind.Backtick) {
      lexerAddError(lexer, BYTES_UNCLOSED_SPACE_COMMAND_SPACE_SUBSTITUTION);
    } else {
      lexerAddError(lexer, BYTES_UNCLOSED_SPACE_SUBSHELL);
    }
    return;
  }
  lexer.tokens.push({ kind: TokenTag.Eof });
}

export class ThrownLexerError {
  constructor(readonly error: LexerError) {}
}

export function attemptLexerError<T>(run: () => T): T | ThrownLexerError {
  try {
    return run();
  } catch (e) {
    if (e instanceof ThrownLexerError) return e;
    throw e;
  }
}
