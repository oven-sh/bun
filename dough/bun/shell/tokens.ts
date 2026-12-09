import { bytesOf, isText } from "../rust/bytes.ts";
import type { Redirect } from "./ast.ts";
import { Parser } from "./parser.ts";
import { delimits, ifClauseTokAt, peekN } from "./commands.ts";

const BYTES_60_7c_60 = bytesOf("`|`");
const BYTES_60_7c_7c_60 = bytesOf("`||`");
const BYTES_60_26_60 = bytesOf("`&`");
const BYTES_60_26_26_60 = bytesOf("`&&`");
const BYTES_60_3e_60 = bytesOf("`>`");
const BYTES_60_STAR_60 = bytesOf("`*`");
const BYTES_60_STAR_STAR_60 = bytesOf("`**`");
const BYTES_60_3b_60 = bytesOf("`;`");
const BYTES_60_BACKSLASH_N_60 = bytesOf("`\\n`");
const BYTES_60_7b_60 = bytesOf("`{`");
const BYTES_60_2c_60 = bytesOf("`,`");
const BYTES_60_7d_60 = bytesOf("`}`");
const BYTES_60_DOLLAR_28_60 = bytesOf("`$(`");
const BYTES_60_22_DOLLAR_28_60 = bytesOf('`"$(`');
const BYTES_60_29_60 = bytesOf("`)`");
const BYTES_60_28_60 = bytesOf("`(`");
const BYTES_A_SPACE_JAVASCRIPT_SPACE_OBJECT = bytesOf("a JavaScript object");
const BYTES_5b_5b = bytesOf("[[");
const BYTES_5d_5d = bytesOf("]]");
const BYTES_WHITESPACE = bytesOf("whitespace");
const BYTES_THE_SPACE_END_SPACE_OF_SPACE_THE_SPACE_SCRIPT = bytesOf("the end of the script");

export class ParsedRedirect implements Value {
  constructor(
    readonly flags: u8,
    readonly redirect: Redirect | null,
  ) {}
}

/**
 * We make it so that `if`/`else`/`elif`/`then`/`fi` need to be single,
 * simple .Text tokens (so the whitespace logic remains the same).
 * This is used to convert them
 */
export const enum IfClauseTok {
  If,
  Else,
  Elif,
  Then,
  Fi,
}

/**
 * Classify the *current peeked* token as an if-clause keyword.
 *
 * `tok` must be `p.peek()`: like `match_if_clausetok` and
 * `is_if_clause_text_token`, this only treats the text as a keyword when
 * the *next* token delimits it, so `fi$x` / `else$x` / `elif$x` are not
 * misclassified and routed into the panicking
 * `expect_if_clause_text_token`.
 */
export function ifClauseTokFromTok(p: Parser, tok: Token): IfClauseTok | null {
  if (tok.kind === TokenTag.Text && delimits(p, peekN(p, 1))) {
    const range = tok.value;
    return ifClauseTokAt(p, range);
  }
  return null;
}

export function ifClauseTokFromText(txt: Uint8Array): IfClauseTok | null {
  if (isText(txt, "if")) return IfClauseTok.If;
  if (isText(txt, "else")) return IfClauseTok.Else;
  if (isText(txt, "elif")) return IfClauseTok.Elif;
  if (isText(txt, "then")) return IfClauseTok.Then;
  if (isText(txt, "fi")) return IfClauseTok.Fi;
  return null;
}

export function nameOfTokenTag(x: TokenTag): string {
  switch (x) {
    case TokenTag.Pipe:
      return "Pipe";
    case TokenTag.DoublePipe:
      return "DoublePipe";
    case TokenTag.Ampersand:
      return "Ampersand";
    case TokenTag.DoubleAmpersand:
      return "DoubleAmpersand";
    case TokenTag.Redirect:
      return "Redirect";
    case TokenTag.Asterisk:
      return "Asterisk";
    case TokenTag.DoubleAsterisk:
      return "DoubleAsterisk";
    case TokenTag.Semicolon:
      return "Semicolon";
    case TokenTag.Newline:
      return "Newline";
    case TokenTag.BraceBegin:
      return "BraceBegin";
    case TokenTag.Comma:
      return "Comma";
    case TokenTag.BraceEnd:
      return "BraceEnd";
    case TokenTag.CmdSubstBegin:
      return "CmdSubstBegin";
    case TokenTag.CmdSubstQuoted:
      return "CmdSubstQuoted";
    case TokenTag.CmdSubstEnd:
      return "CmdSubstEnd";
    case TokenTag.OpenParen:
      return "OpenParen";
    case TokenTag.CloseParen:
      return "CloseParen";
    case TokenTag.Var:
      return "Var";
    case TokenTag.VarArgv:
      return "VarArgv";
    case TokenTag.Text:
      return "Text";
    case TokenTag.SingleQuotedText:
      return "SingleQuotedText";
    case TokenTag.DoubleQuotedText:
      return "DoubleQuotedText";
    case TokenTag.JSObjRef:
      return "JSObjRef";
    case TokenTag.DoubleBracketOpen:
      return "DoubleBracketOpen";
    case TokenTag.DoubleBracketClose:
      return "DoubleBracketClose";
    case TokenTag.Delimit:
      return "Delimit";
    case TokenTag.Eof:
      return "Eof";
  }
}

export const enum TokenTag {
  Pipe,
  DoublePipe,
  Ampersand,
  DoubleAmpersand,
  Redirect,
  Asterisk,
  DoubleAsterisk,
  Semicolon,
  Newline,
  BraceBegin,
  Comma,
  BraceEnd,
  CmdSubstBegin,
  CmdSubstQuoted,
  CmdSubstEnd,
  OpenParen,
  CloseParen,
  Var,
  VarArgv,
  Text,
  SingleQuotedText,
  DoubleQuotedText,
  JSObjRef,
  DoubleBracketOpen,
  DoubleBracketClose,
  Delimit,
  Eof,
}

export type Token =
  | { readonly kind: TokenTag.Pipe }
  | { readonly kind: TokenTag.DoublePipe }
  | { readonly kind: TokenTag.Ampersand }
  | { readonly kind: TokenTag.DoubleAmpersand }
  | { readonly kind: TokenTag.Redirect; readonly value: u8 }
  | { readonly kind: TokenTag.Asterisk }
  | { readonly kind: TokenTag.DoubleAsterisk }
  | { readonly kind: TokenTag.Semicolon }
  | { readonly kind: TokenTag.Newline }
  | { readonly kind: TokenTag.BraceBegin }
  | { readonly kind: TokenTag.Comma }
  | { readonly kind: TokenTag.BraceEnd }
  | { readonly kind: TokenTag.CmdSubstBegin }
  | { readonly kind: TokenTag.CmdSubstQuoted }
  | { readonly kind: TokenTag.CmdSubstEnd }
  | { readonly kind: TokenTag.OpenParen }
  | { readonly kind: TokenTag.CloseParen }
  | { readonly kind: TokenTag.Var; readonly value: TextRange }
  | { readonly kind: TokenTag.VarArgv; readonly value: u8 }
  | { readonly kind: TokenTag.Text; readonly value: TextRange }
  | { readonly kind: TokenTag.SingleQuotedText; readonly value: TextRange }
  | { readonly kind: TokenTag.DoubleQuotedText; readonly value: TextRange }
  | { readonly kind: TokenTag.JSObjRef; readonly value: u32 }
  | { readonly kind: TokenTag.DoubleBracketOpen }
  | { readonly kind: TokenTag.DoubleBracketClose }
  | { readonly kind: TokenTag.Delimit }
  | { readonly kind: TokenTag.Eof };

export class TextRange implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
  ) {}

  len(): u32 {
    return this.end - this.start;
  }

  slice(buf: Uint8Array): View<Uint8Array> {
    return buf.subarray(this.start, this.end);
  }
}

export function tokenAsHumanReadable(token: Token, strpool: Uint8Array): View<Uint8Array> {
  let it: View<Uint8Array>;
  switch (token.kind) {
    case TokenTag.Pipe:
      it = BYTES_60_7c_60;
      break;
    case TokenTag.DoublePipe:
      it = BYTES_60_7c_7c_60;
      break;
    case TokenTag.Ampersand:
      it = BYTES_60_26_60;
      break;
    case TokenTag.DoubleAmpersand:
      it = BYTES_60_26_26_60;
      break;
    case TokenTag.Redirect:
      it = BYTES_60_3e_60;
      break;
    case TokenTag.Asterisk:
      it = BYTES_60_STAR_60;
      break;
    case TokenTag.DoubleAsterisk:
      it = BYTES_60_STAR_STAR_60;
      break;
    case TokenTag.Semicolon:
      it = BYTES_60_3b_60;
      break;
    case TokenTag.Newline:
      it = BYTES_60_BACKSLASH_N_60;
      break;
    case TokenTag.BraceBegin:
      it = BYTES_60_7b_60;
      break;
    case TokenTag.Comma:
      it = BYTES_60_2c_60;
      break;
    case TokenTag.BraceEnd:
      it = BYTES_60_7d_60;
      break;
    case TokenTag.CmdSubstBegin:
      it = BYTES_60_DOLLAR_28_60;
      break;
    case TokenTag.CmdSubstQuoted:
      it = BYTES_60_22_DOLLAR_28_60;
      break;
    case TokenTag.CmdSubstEnd:
      it = BYTES_60_29_60;
      break;
    case TokenTag.OpenParen:
      it = BYTES_60_28_60;
      break;
    case TokenTag.CloseParen:
      it = BYTES_60_29_60;
      break;
    case TokenTag.Var: {
      const r = token.value;
      it = strpool.subarray(r.start, r.end);
      break;
    }
    case TokenTag.VarArgv: {
      const n = token.value;
      it = bytesOf(VARARGV_STRINGS[n]);
      break;
    }
    case TokenTag.Text: {
      const r = token.value;
      it = strpool.subarray(r.start, r.end);
      break;
    }
    case TokenTag.SingleQuotedText: {
      const r = token.value;
      it = strpool.subarray(r.start, r.end);
      break;
    }
    case TokenTag.DoubleQuotedText: {
      const r = token.value;
      it = strpool.subarray(r.start, r.end);
      break;
    }
    case TokenTag.JSObjRef:
      it = BYTES_A_SPACE_JAVASCRIPT_SPACE_OBJECT;
      break;
    case TokenTag.DoubleBracketOpen:
      it = BYTES_5b_5b;
      break;
    case TokenTag.DoubleBracketClose:
      it = BYTES_5d_5d;
      break;
    case TokenTag.Delimit:
      it = BYTES_WHITESPACE;
      break;
    case TokenTag.Eof:
      it = BYTES_THE_SPACE_END_SPACE_OF_SPACE_THE_SPACE_SCRIPT;
      break;
  }
  return it;
}

const VARARGV_STRINGS: string[] = ["$0", "$1", "$2", "$3", "$4", "$5", "$6", "$7", "$8", "$9"];
