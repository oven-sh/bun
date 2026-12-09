import { ch } from "dough";
import { NOTHING, display } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { panicked } from "../rust/core.ts";
import {
  Assign,
  AtomKind,
  Cmd,
  CmdOrAssignsKind,
  CmdSubst,
  CompoundAtom,
  ExprTag,
  JSBuf,
  ParseError,
  RedirectKind,
  Redirects,
  Script,
  SimpleAtomKind,
  atomMerge,
  atomNewSimple,
  nameOfExprTag,
} from "./ast.ts";
import type { Atom, CmdOrAssigns, Redirect, SimpleAtom } from "./ast.ts";
import { Parser, SubshellKind, continueFromSubparser, makeSubparser, parseImpl, subshellKindClosingTok } from "./parser.ts";
import { IfClauseTok, ParsedRedirect, TextRange, TokenTag, ifClauseTokFromText, tokenAsHumanReadable } from "./tokens.ts";
import type { Token } from "./tokens.ts";
import { hasEqSign, isValidVarName } from "./chars.ts";
import { ThrownParseError, attemptParseError } from "./ast.ts";

export function parseSimpleCmd(parser: Parser): CmdOrAssigns {
  const assigns: Assign[] = [];
  while (
    parser.insideSubshell === null
      ? !checkAnyComptime(parser, [TokenTag.Semicolon, TokenTag.Newline, TokenTag.Eof])
      : !checkAny(parser, [TokenTag.Semicolon, TokenTag.Newline, TokenTag.Eof, subshellKindClosingTok(parser.insideSubshell!)])
  ) {
    const assign = parseAssign(parser);
    if (assign !== null) {
      assigns.push(assign);
    } else {
      break;
    }
  }
  const subshell = parser.insideSubshell;
  const atEnd =
    subshell !== null
      ? checkAny(parser, [TokenTag.Semicolon, TokenTag.Newline, TokenTag.Eof, subshellKindClosingTok(subshell)])
      : checkAnyComptime(parser, [TokenTag.Semicolon, TokenTag.Newline, TokenTag.Eof]);
  if (atEnd) {
    if (assigns.length === 0) {
      addError(parser, "expected a command or assignment");
      throw new ThrownParseError(ParseError.Expected);
    }
    return { kind: CmdOrAssignsKind.Assigns, value: assigns };
  }
  let name: Atom;
  const n = parseAtom(parser);
  if (n !== null) {
    name = n;
  } else {
    if (assigns.length === 0) {
      addError(parser, `expected a command or assignment but got: ${display(tokenAsHumanReadable(peek(parser), parser.strpool))}`);
      throw new ThrownParseError(ParseError.Expected);
    }
    return { kind: CmdOrAssignsKind.Assigns, value: assigns };
  }
  const nameAndArgs: Atom[] = [];
  nameAndArgs.push(name);
  for (;;) {
    const arg = parseAtom(parser);
    if (arg === null) break;
    nameAndArgs.push(arg);
  }
  const parsedRedirect = parseRedirect(parser);
  return { kind: CmdOrAssignsKind.Cmd, value: new Cmd(assigns, nameAndArgs, parsedRedirect.flags, parsedRedirect.redirect) };
}

export function parseRedirect(parser: Parser): ParsedRedirect {
  const hasRedirect = match(parser, TokenTag.Redirect);
  let redirect: u8;
  if (hasRedirect) {
    const prev2 = prev(parser);
    if (prev2.kind !== TokenTag.Redirect) panicked();
    const r = prev2.value;
    redirect = r;
  } else {
    redirect = 0;
  }
  let redirectFile: Redirect | null;
  redirectFile2: {
    if (hasRedirect) {
      if (match(parser, TokenTag.JSObjRef)) {
        const prev2 = prev(parser);
        if (prev2.kind !== TokenTag.JSObjRef) panicked();
        const objRef = prev2.value;
        redirectFile = { kind: RedirectKind.JsBuf, value: JSBuf.create(objRef) };
        break redirectFile2;
      }
      let file: Atom;
      const f = parseAtom(parser);
      if (f !== null) {
        file = f;
      } else {
        if ((redirect & Redirects.DUPLICATE_OUT) !== 0) {
          redirectFile = null;
          break redirectFile2;
        }
        addError(parser, "Redirection with no file");
        throw new ThrownParseError(ParseError.Expected);
      }
      redirectFile = { kind: RedirectKind.Atom, value: file };
      break redirectFile2;
    }
    redirectFile = null;
  }
  return new ParsedRedirect(redirect, redirectFile);
}

/**
 * Try to parse an assignment. If no assignment could be parsed then return
 * None and backtrack the parser state
 */
function parseAssign(parser: Parser): Assign | null {
  const it = peek(parser);
  if (it.kind === TokenTag.Text) {
    const txtrng = it.value;
    const startIdx = parser.current;
    expect(parser, TokenTag.Text);
    const txt = text(parser, txtrng);
    let varDecl: Assign | null;
    varDecl2: {
      const eqIdx = hasEqSign(txt);
      if (eqIdx !== null) {
        // If it starts with = then it's not valid assignment (e.g. `=FOO`)
        if (eqIdx === 0) {
          varDecl = null;
          break varDecl2;
        }
        // An `=` that came from an interpolated JS value is data, not
        // shell syntax — it must not turn the word into an env
        // assignment (e.g. interpolating "LD_PRELOAD=/evil.so").
        if (isInterpolatedPosition(parser, txtrng.start + eqIdx)) {
          varDecl = null;
          break varDecl2;
        }
        const label = txt.subarray(0, eqIdx);
        if (!isValidVarName(label)) {
          varDecl = null;
          break varDecl2;
        }
        if (eqIdx === txt.length - 1) {
          if (delimits(parser, peek(parser))) {
            expectDelimit(parser);
            varDecl = new Assign(label, { kind: AtomKind.Simple, value: { kind: SimpleAtomKind.Text, value: NOTHING } });
            break varDecl2;
          }
          let atom: Atom;
          const a = parseAtom(parser);
          if (a !== null) {
            atom = a;
          } else {
            addError(parser, "Expected an atom");
            throw new ThrownParseError(ParseError.Expected);
          }
          varDecl = new Assign(label, atom);
          break varDecl2;
        }
        const txtValue = txt.subarray(eqIdx + 1);
        if (delimits(parser, peek(parser))) {
          expectDelimit(parser);
          varDecl = new Assign(label, { kind: AtomKind.Simple, value: { kind: SimpleAtomKind.Text, value: txtValue } });
          break varDecl2;
        }
        let right: Atom;
        const a = parseAtom(parser);
        if (a !== null) {
          right = a;
        } else {
          addError(parser, "Expected an atom");
          throw new ThrownParseError(ParseError.Expected);
        }
        const left: Atom = { kind: AtomKind.Simple, value: { kind: SimpleAtomKind.Text, value: txtValue } };
        const merged: Atom = atomMerge(left, right);
        varDecl = new Assign(label, merged);
        break varDecl2;
      }
      varDecl = null;
    }
    if (varDecl !== null) return varDecl;
    // Rollback
    parser.current = startIdx;
    return null;
  }
  return null;
}

export function parseAtom(parser: Parser): Atom | null {
  const atoms: SimpleAtom[] = [];
  let hasBraceOpen: boolean = false;
  let hasBraceClose: boolean = false;
  let hasComma: boolean = false;
  let hasGlobSyntax: boolean = false;
  loop: for (;;) {
    let it: boolean;
    const t = peek(parser);
    if (t.kind === TokenTag.Delimit) {
      expect(parser, TokenTag.Delimit);
      it = false;
    } else if (t.kind === TokenTag.Eof || t.kind === TokenTag.Semicolon || t.kind === TokenTag.Newline) {
      it = false;
    } else {
      it = parser.insideSubshell === null || subshellKindClosingTok(parser.insideSubshell!) !== t.kind;
    }
    if (!it) break;
    const next: Token = peekN(parser, 1);
    const nextDelimits = delimits(parser, next);
    const peeked: Token = peek(parser);
    const shouldBreak = nextDelimits;
    switch (peeked.kind) {
      case TokenTag.Asterisk:
        hasGlobSyntax = true;
        expect(parser, TokenTag.Asterisk);
        atoms.push({ kind: SimpleAtomKind.Asterisk });
        if (nextDelimits) {
          match(parser, TokenTag.Delimit);
          break loop;
        }
        break;
      case TokenTag.DoubleAsterisk:
        hasGlobSyntax = true;
        expect(parser, TokenTag.DoubleAsterisk);
        atoms.push({ kind: SimpleAtomKind.DoubleAsterisk });
        if (nextDelimits) {
          match(parser, TokenTag.Delimit);
          break loop;
        }
        break;
      case TokenTag.BraceBegin:
        hasBraceOpen = true;
        expect(parser, TokenTag.BraceBegin);
        atoms.push({ kind: SimpleAtomKind.BraceBegin });
        if (nextDelimits) {
          match(parser, TokenTag.Delimit);
          if (shouldBreak) break loop;
        }
        break;
      case TokenTag.BraceEnd:
        hasBraceClose = true;
        expect(parser, TokenTag.BraceEnd);
        atoms.push({ kind: SimpleAtomKind.BraceEnd });
        if (nextDelimits) {
          match(parser, TokenTag.Delimit);
          break loop;
        }
        break;
      case TokenTag.Comma:
        hasComma = true;
        expect(parser, TokenTag.Comma);
        atoms.push({ kind: SimpleAtomKind.Comma });
        if (nextDelimits) {
          match(parser, TokenTag.Delimit);
          if (shouldBreak) break loop;
        }
        break;
      case TokenTag.CmdSubstBegin: {
        expect(parser, TokenTag.CmdSubstBegin);
        const isQuoted = match(parser, TokenTag.CmdSubstQuoted);
        const subparser = makeSubparser(parser, SubshellKind.CmdSubst);
        let script: Script;
        const impl = attemptParseError(() => parseImpl(subparser));
        if (!(impl instanceof ThrownParseError)) {
          script = impl;
        } else {
          const e = impl.error;
          continueFromSubparser(parser, subparser);
          throw new ThrownParseError(e);
        }
        atoms.push({ kind: SimpleAtomKind.CmdSubst, value: new CmdSubst(script, isQuoted) });
        continueFromSubparser(parser, subparser);
        if (delimits(parser, peek(parser))) {
          match(parser, TokenTag.Delimit);
          break loop;
        }
        break;
      }
      case TokenTag.SingleQuotedText:
      case TokenTag.DoubleQuotedText:
      case TokenTag.Text: {
        const txtrng = peeked.value;
        advance(parser);
        let txt: Bytes = text(parser, txtrng);
        if (peeked.kind === TokenTag.Text && txt.length !== 0 && txt[0] === ch("~")) {
          txt = txt.subarray(1);
          atoms.push({ kind: SimpleAtomKind.Tilde });
          if (txt.length !== 0) atoms.push({ kind: SimpleAtomKind.Text, value: txt });
        } else if (txt.length === 0 && (peeked.kind === TokenTag.SingleQuotedText || peeked.kind === TokenTag.DoubleQuotedText)) {
          // Preserve empty quoted strings ("", '') as explicit empty arguments
          atoms.push({ kind: SimpleAtomKind.QuotedEmpty });
        } else {
          atoms.push({ kind: SimpleAtomKind.Text, value: txt });
        }
        if (nextDelimits) {
          match(parser, TokenTag.Delimit);
          if (shouldBreak) break loop;
        }
        break;
      }
      case TokenTag.Var: {
        const txtrng = peeked.value;
        expect(parser, TokenTag.Var);
        const txt = text(parser, txtrng);
        atoms.push({ kind: SimpleAtomKind.Var, value: txt });
        if (nextDelimits) {
          match(parser, TokenTag.Delimit);
          if (shouldBreak) break loop;
        }
        break;
      }
      case TokenTag.VarArgv: {
        const int_ = peeked.value;
        expect(parser, TokenTag.VarArgv);
        atoms.push({ kind: SimpleAtomKind.VarArgv, value: int_ });
        if (nextDelimits) {
          match(parser, TokenTag.Delimit);
          if (shouldBreak) break loop;
        }
        break;
      }
      case TokenTag.OpenParen:
      case TokenTag.CloseParen:
        addError(parser, `Unexpected token: \`${peeked.kind === TokenTag.OpenParen ? "(" : ")"}\``);
        throw new ThrownParseError(ParseError.Unexpected);
      case TokenTag.Pipe:
      case TokenTag.DoublePipe:
      case TokenTag.Ampersand:
      case TokenTag.DoubleAmpersand:
      case TokenTag.Redirect:
      case TokenTag.Semicolon:
      case TokenTag.Newline:
      case TokenTag.CmdSubstQuoted:
      case TokenTag.CmdSubstEnd:
      case TokenTag.JSObjRef:
      case TokenTag.Delimit:
      case TokenTag.Eof:
      case TokenTag.DoubleBracketOpen:
      case TokenTag.DoubleBracketClose:
        return null;
    }
  }
  if (atoms.length === 0) return null;
  if (atoms.length === 1) return atomNewSimple(atoms.shift()!);
  return { kind: AtomKind.Compound, value: new CompoundAtom(atoms, hasBraceOpen && hasBraceClose && hasComma, hasGlobSyntax) };
}

export function text(parser: Parser, range: TextRange): Bytes {
  return parser.strpool.subarray(range.start, range.end);
}

/**
 * Whether the strpool position holds a byte that came from an
 * interpolated JS value (a `\x08__bunstr_N` ref spliced in by the lexer).
 */
function isInterpolatedPosition(parser: Parser, pos: u32): boolean {
  return parser.jsStringRanges.some(r => pos >= r.start && pos < r.end);
}

export function ifClauseTokAt(parser: Parser, range: TextRange): IfClauseTok | null {
  if (isInterpolatedPosition(parser, range.start)) return null;
  return ifClauseTokFromText(text(parser, range));
}

export function advance(parser: Parser): Token {
  if (!isAtEnd(parser)) parser.current++;
  return prev(parser);
}

function isAtEnd(parser: Parser): boolean {
  return (
    peek(parser).kind === TokenTag.Eof ||
    (parser.insideSubshell !== null && subshellKindClosingTok(parser.insideSubshell!) === peek(parser).kind)
  );
}

export function expect(parser: Parser, toktag: TokenTag): Token {
  if (check(parser, toktag)) return advance(parser);
  panicked();
}

export function expectAny(parser: Parser, toktags: TokenTag[]): Token {
  const peeked: Token = peek(parser);
  for (const toktag of toktags) if (toktag === peeked.kind) return advance(parser);
  panicked();
}

export function delimits(parser: Parser, tok: Token): boolean {
  const tag: TokenTag = tok.kind;
  return (
    tag === TokenTag.Delimit ||
    tag === TokenTag.Semicolon ||
    tag === TokenTag.Eof ||
    tag === TokenTag.Newline ||
    (parser.insideSubshell !== null && tag === subshellKindClosingTok(parser.insideSubshell!))
  );
}

export function expectDelimit(parser: Parser): Token {
  if (
    check(parser, TokenTag.Delimit) ||
    check(parser, TokenTag.Semicolon) ||
    check(parser, TokenTag.Newline) ||
    check(parser, TokenTag.Eof) ||
    (parser.insideSubshell !== null && check(parser, subshellKindClosingTok(parser.insideSubshell!)))
  )
    return advance(parser);
  panicked();
}

export function matchIfClausetok(parser: Parser, toktag: IfClauseTok): boolean {
  const it = peek(parser);
  let found: IfClauseTok | null;
  if (it.kind === TokenTag.Text) {
    const range = it.value;
    if (delimits(parser, peekN(parser, 1)) && (found = ifClauseTokAt(parser, range)) !== null && found === toktag) {
      advance(parser);
      expectDelimit(parser);
      return true;
    }
  }
  return false;
}

/** Consumes token if it matches */
export function match(parser: Parser, toktag: TokenTag): boolean {
  if (peek(parser).kind === toktag) {
    advance(parser);
    return true;
  }
  return false;
}

export function matchAny(parser: Parser, toktags: TokenTag[]): boolean {
  const peeked: TokenTag = peek(parser).kind;
  for (const tag of toktags) {
    if (peeked === tag) {
      advance(parser);
      return true;
    }
  }
  return false;
}

export function peekAnyIfclausetok(parser: Parser, toktags: IfClauseTok[]): boolean {
  const peektok: Token = peek(parser);
  if (peektok.kind !== TokenTag.Text) return false;
  const range = peektok.value;
  // A keyword like `fi` only terminates the if body when it is followed
  // by a delimiter. `fi$x`, `else$x`, etc. are ordinary command text and
  // must keep the body loop running so they go through the normal
  // command/atom path instead of the panicking `expect_if_clause_text_token`.
  if (!delimits(parser, peekN(parser, 1))) return false;
  const tok = ifClauseTokAt(parser, range);
  if (tok === null) return false;
  return toktags.includes(tok);
}

export function peekAnyComptimeIfclausetok(parser: Parser, toktags: IfClauseTok[]): boolean {
  return peekAnyIfclausetok(parser, toktags);
}

export function peekAnyComptime(parser: Parser, toktags: TokenTag[]): boolean {
  const peeked: TokenTag = peek(parser).kind;
  for (const tag of toktags) if (peeked === tag) return true;
  return false;
}

export function peekAny(parser: Parser, toktags: TokenTag[]): boolean {
  return peekAnyComptime(parser, toktags);
}

function checkAnyComptime(parser: Parser, toktags: TokenTag[]): boolean {
  return peekAnyComptime(parser, toktags);
}

function checkAny(parser: Parser, toktags: TokenTag[]): boolean {
  return peekAny(parser, toktags);
}

function check(parser: Parser, toktag: TokenTag): boolean {
  return peek(parser).kind === toktag;
}

export function peek(parser: Parser): Token {
  return parser.tokens[parser.current];
}

export function peekN(parser: Parser, n: u32): Token {
  if (parser.current + n >= parser.tokens.length) return parser.tokens[parser.tokens.length - 1];
  return parser.tokens[parser.current + n];
}

export function prev(parser: Parser): Token {
  return parser.tokens[parser.current - 1];
}

export function addError(parser: Parser, args: string): void {
  parser.errors.push(args);
}

export function addErrorExpectedPipelineItem(parser: Parser, kind: ExprTag): void {
  addError(parser, `Expected a command, assignment, or subshell but got: ${nameOfExprTag(kind)}`);
}
