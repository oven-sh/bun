import { ch, stackGuard } from "dough";
import { display, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { panicked } from "../rust/core.ts";
import {
  Binary,
  BinaryOp,
  COND_EXPR_OP_BINARY_OPS,
  COND_EXPR_OP_SINGLE_ARG_OPS,
  CondExpr,
  CondExprArgsKind,
  ExprTag,
  If,
  ParseError,
  Pipeline,
  Script,
  Stmt,
  Subshell,
  cmdOrAssignsToExpr,
  condExprOpIsSupported,
  exprAsPipelineItem,
} from "./ast.ts";
import type { Atom, Expr, PipelineItem } from "./ast.ts";
import {
  addError,
  addErrorExpectedPipelineItem,
  advance,
  delimits,
  expect,
  expectAny,
  expectDelimit,
  ifClauseTokAt,
  match,
  matchAny,
  matchIfClausetok,
  parseAtom,
  parseRedirect,
  parseSimpleCmd,
  peek,
  peekAny,
  peekAnyComptime,
  peekAnyComptimeIfclausetok,
  peekAnyIfclausetok,
  peekN,
  prev,
  text,
} from "./commands.ts";
import { IfClauseTok, TextRange, TokenTag, ifClauseTokFromTok, nameOfTokenTag, tokenAsHumanReadable } from "./tokens.ts";
import type { Token } from "./tokens.ts";
import { LexResult } from "./lexer.ts";
import { ThrownParseError, attemptParseError } from "./ast.ts";

export class Parser implements Value {
  constructor(
    readonly strpool: Bytes,
    readonly tokens: Gc<Token[]>,
    /**
     * Strpool ranges that came from interpolated JS values (`\x08__bunstr_N`
     * refs). See `Lexer::js_string_ranges`.
     */
    readonly jsStringRanges: Gc<TextRange[]>,
    public current: u32,
    public errors: string[],
    readonly insideSubshell: SubshellKind | null,
  ) {}
}

export const enum SubshellKind {
  CmdSubst,
  Normal,
}

export function subshellKindClosingTok(subshellKind: SubshellKind): TokenTag {
  if (subshellKind === SubshellKind.CmdSubst) return TokenTag.CmdSubstEnd;
  return TokenTag.CloseParen;
}

export function parserCreate(lexResult: LexResult): Parser {
  return new Parser(lexResult.strpool, lexResult.tokens, lexResult.jsStringRanges, 0, [], null);
}

/**
 * __WARNING__:
 * If you make a subparser and call some fallible functions on it, you need to catch the errors
 * and call `.continue_from_subparser()`, otherwise errors will not propagate upwards to the parent.
 */
export function makeSubparser(parser: Parser, kind: SubshellKind): Parser {
  const { current, errors: old } = parser;
  parser.errors = [];
  return new Parser(parser.strpool, parser.tokens, parser.jsStringRanges, current, old, kind);
}

export function continueFromSubparser(parser: Parser, subparser: Parser): void {
  if (subparser.current >= parser.tokens.length) {
    parser.current = subparser.current;
  } else {
    parser.current = subparser.current + 1;
  }
  const old = subparser.errors;
  subparser.errors = [];
  parser.errors = old;
}

/**
 * Main parse function
 *
 * Loosely based on the shell grammar documented in the spec:
 * https://pubs.opengroup.org/onlinepubs/009604499/utilities/xcu_chap02.html#tag_02_10
 */
export function parse(parser: Parser): Script {
  return parseImpl(parser);
}

export function parseImpl(parser: Parser): Script {
  const stmts: Stmt[] = [];
  let holds2 = parser.tokens.length === 0;
  if (!holds2) {
    let holds = false;
    if (parser.tokens.length === 1) {
      const it = parser.tokens[0];
      if (it.kind === TokenTag.Eof) holds = true;
    }
    holds2 = holds;
  }
  if (holds2) return new Script(stmts);
  while (
    parser.insideSubshell === null
      ? !match(parser, TokenTag.Eof)
      : !matchAny(parser, [TokenTag.Eof, subshellKindClosingTok(parser.insideSubshell!)])
  ) {
    skipNewlines(parser);
    stmts.push(parseStmt(parser));
    skipNewlines(parser);
  }
  const kind = parser.insideSubshell;
  if (kind !== null) {
    expectAny(parser, [TokenTag.Eof, subshellKindClosingTok(kind)]);
  } else {
    expect(parser, TokenTag.Eof);
  }
  return new Script(stmts);
}

function parseStmt(parser: Parser): Stmt {
  stackGuard();
  const exprs: Expr[] = [];
  while (
    parser.insideSubshell === null
      ? !matchAny(parser, [TokenTag.Semicolon, TokenTag.Newline, TokenTag.Eof])
      : !matchAny(parser, [TokenTag.Semicolon, TokenTag.Newline, TokenTag.Eof, subshellKindClosingTok(parser.insideSubshell!)])
  ) {
    const expr: Expr = parseExpr(parser);
    if (match(parser, TokenTag.Ampersand)) {
      addError(parser, 'Background commands "&" are not supported yet.');
      throw new ThrownParseError(ParseError.Unsupported);
    }
    exprs.push(expr);
  }
  return new Stmt(exprs);
}

function parseExpr(parser: Parser): Expr {
  return parseBinary(parser);
}

function parseBinary(parser: Parser): Expr {
  let left: Expr = parsePipeline(parser);
  while (matchAny(parser, [TokenTag.DoubleAmpersand, TokenTag.DoublePipe])) {
    let op: BinaryOp;
    const previous: TokenTag = prev(parser).kind;
    if (previous === TokenTag.DoubleAmpersand) {
      op = BinaryOp.And;
    } else if (previous === TokenTag.DoublePipe) {
      op = BinaryOp.Or;
    } else {
      panicked();
    }
    const right: Expr = parsePipeline(parser);
    const binary = new Binary(op, left, right);
    left = { kind: ExprTag.Binary, value: binary };
  }
  return left;
}

function parsePipeline(parser: Parser): Expr {
  let expr: Expr = parseCompoundCmd(parser);
  if (peek(parser).kind === TokenTag.Pipe) {
    const pipelineItems: PipelineItem[] = [];
    let item: PipelineItem;
    const i = exprAsPipelineItem(expr);
    if (i !== null) {
      item = i;
    } else {
      addErrorExpectedPipelineItem(parser, expr.kind);
      throw new ThrownParseError(ParseError.Expected);
    }
    pipelineItems.push(item);
    while (match(parser, TokenTag.Pipe)) {
      expr = parseCompoundCmd(parser);
      let item2: PipelineItem;
      const i2 = exprAsPipelineItem(expr);
      if (i2 !== null) {
        item2 = i2;
      } else {
        addErrorExpectedPipelineItem(parser, expr.kind);
        throw new ThrownParseError(ParseError.Expected);
      }
      pipelineItems.push(item2);
    }
    const pipeline = new Pipeline(pipelineItems);
    return { kind: ExprTag.Pipeline, value: pipeline };
  }
  return expr;
}

function extractIfClauseTextToken(ifClauseToken: IfClauseTok): string {
  let it: string;
  switch (ifClauseToken) {
    case IfClauseTok.If:
      it = "if";
      break;
    case IfClauseTok.Else:
      it = "else";
      break;
    case IfClauseTok.Elif:
      it = "elif";
      break;
    case IfClauseTok.Then:
      it = "then";
      break;
    case IfClauseTok.Fi:
      it = "fi";
      break;
  }
  return it;
}

function expectIfClauseTextToken(parser: Parser, ifClauseToken: IfClauseTok): Token {
  const tagname = extractIfClauseTextToken(ifClauseToken);
  const it = peek(parser);
  if (it.kind === TokenTag.Text) {
    const range = it.value;
    if (delimits(parser, peekN(parser, 1)) && isText(text(parser, range), tagname)) {
      const tok: Token = advance(parser);
      expectDelimit(parser);
      return tok;
    }
  }
  panicked();
}

function isIfClauseTextToken(parser: Parser, ifClauseToken: IfClauseTok): boolean {
  const it = peek(parser);
  if (it.kind === TokenTag.Text) {
    const range = it.value;
    return delimits(parser, peekN(parser, 1)) && isIfClauseTextTokenImpl(parser, range, ifClauseToken);
  }
  return false;
}

function isIfClauseTextTokenImpl(parser: Parser, range: TextRange, ifClauseToken: IfClauseTok): boolean {
  const found = ifClauseTokAt(parser, range);
  return found !== null && found === ifClauseToken;
}

function skipNewlines(parser: Parser): void {
  while (match(parser, TokenTag.Newline)) {}
}

function parseCompoundCmd(parser: Parser): Expr {
  // Placeholder for when we fully support subshells
  if (peek(parser).kind === TokenTag.OpenParen) {
    const subshell = parseSubshell(parser);
    if (subshell.redirectFlags !== 0) {
      addError(parser, "Subshells with redirections are currently not supported. Please open a GitHub issue.");
      throw new ThrownParseError(ParseError.Unsupported);
    }
    return { kind: ExprTag.Subshell, value: subshell };
  }
  if (isIfClauseTextToken(parser, IfClauseTok.If)) return parseIfClause(parser).toExpr();
  const tag = peek(parser).kind;
  if (tag === TokenTag.DoubleBracketOpen) return parseCondExpr(parser).toExpr();
  return cmdOrAssignsToExpr(parseSimpleCmd(parser));
}

function parseSubshell(parser: Parser): Subshell {
  expect(parser, TokenTag.OpenParen);
  const subparser = makeSubparser(parser, SubshellKind.Normal);
  let script: Script;
  const impl = attemptParseError(() => parseImpl(subparser));
  if (!(impl instanceof ThrownParseError)) {
    script = impl;
  } else {
    const e = impl.error;
    continueFromSubparser(parser, subparser);
    throw new ThrownParseError(e);
  }
  continueFromSubparser(parser, subparser);
  const parsedRedirect = parseRedirect(parser);
  return new Subshell(script, parsedRedirect.redirect, parsedRedirect.flags);
}

function parseCondExpr(parser: Parser): CondExpr {
  expect(parser, TokenTag.DoubleBracketOpen);
  // Quick check to see if it's a single operand operator
  // Operators are not allowed to be expanded (i.e. `FOO=-f; [[ $FOO package.json ]]` won't work)
  // So it must be a .Text token
  // Also, all single operand operators start with "-", so check it starts with "-".
  const it = peek(parser);
  if (it.kind === TokenTag.Text) {
    const range = it.value;
    const txt = text(parser, range);
    if (txt[0] === ch("-")) {
      // Is a potential single arg op
      for (const op of COND_EXPR_OP_SINGLE_ARG_OPS) {
        const [name, op2] = op;
        if (isText(txt, name)) {
          const isSupported = condExprOpIsSupported(op2);
          if (!isSupported) {
            addError(
              parser,
              `Conditional expression operation: ${name}, is not supported right now. Please open a GitHub issue if you would like it to be supported.`,
            );
            throw new ThrownParseError(ParseError.Unsupported);
          }
          expect(parser, TokenTag.Text);
          if (!match(parser, TokenTag.Delimit)) {
            addError(parser, "Expected a single, simple word");
            throw new ThrownParseError(ParseError.Expected);
          }
          let arg: Atom;
          const a = parseAtom(parser);
          if (a !== null) {
            arg = a;
          } else {
            addError(parser, `Expected a word, but got: ${display(tokenAsHumanReadable(peek(parser), parser.strpool))}`);
            throw new ThrownParseError(ParseError.Expected);
          }
          if (!match(parser, TokenTag.DoubleBracketClose)) {
            addError(parser, `Expected "]]" but got: ${display(tokenAsHumanReadable(peek(parser), parser.strpool))}`);
            throw new ThrownParseError(ParseError.Expected);
          }
          return new CondExpr(op2, { kind: CondExprArgsKind.Unary, value: [arg] });
        }
      }
      addError(parser, `Unknown conditional expression operation: ${display(txt)}`);
      throw new ThrownParseError(ParseError.Unknown);
    }
  }
  let arg1: Atom;
  const a = parseAtom(parser);
  if (a !== null) {
    arg1 = a;
  } else {
    addError(parser, `Expected a conditional expression operand, but got: ${display(tokenAsHumanReadable(peek(parser), parser.strpool))}`);
    throw new ThrownParseError(ParseError.Expected);
  }
  // Operator must be a regular text token
  if (peek(parser).kind !== TokenTag.Text) {
    addError(parser, `Expected a conditional expression operator, but got: ${display(tokenAsHumanReadable(peek(parser), parser.strpool))}`);
    throw new ThrownParseError(ParseError.Expected);
  }
  const opTok: Token = expect(parser, TokenTag.Text);
  if (!match(parser, TokenTag.Delimit)) {
    addError(parser, "Expected a single, simple word");
    throw new ThrownParseError(ParseError.Expected);
  }
  if (opTok.kind !== TokenTag.Text) panicked();
  const range2 = opTok.value;
  const txt = text(parser, range2);
  for (const op of COND_EXPR_OP_BINARY_OPS) {
    const [name, op2] = op;
    if (isText(txt, name)) {
      const isSupported = condExprOpIsSupported(op2);
      if (!isSupported) {
        addError(
          parser,
          `Conditional expression operation: ${name}, is not supported right now. Please open a GitHub issue if you would like it to be supported.`,
        );
        throw new ThrownParseError(ParseError.Unsupported);
      }
      let arg2: Atom;
      const a2 = parseAtom(parser);
      if (a2 !== null) {
        arg2 = a2;
      } else {
        addError(parser, `Expected a word, but got: ${display(tokenAsHumanReadable(peek(parser), parser.strpool))}`);
        throw new ThrownParseError(ParseError.Expected);
      }
      if (!match(parser, TokenTag.DoubleBracketClose)) {
        addError(parser, `Expected "]]" but got: ${display(tokenAsHumanReadable(peek(parser), parser.strpool))}`);
        throw new ThrownParseError(ParseError.Expected);
      }
      return new CondExpr(op2, { kind: CondExprArgsKind.Binary, value: [arg1, arg2] });
    }
  }
  addError(parser, `Unknown conditional expression operation: ${display(txt)}`);
  throw new ThrownParseError(ParseError.Unknown);
}

function parseIfBody(parser: Parser, until: IfClauseTok[]): Stmt[] {
  const ret: Stmt[] = [];
  while (
    parser.insideSubshell === null
      ? !peekAnyComptimeIfclausetok(parser, until) && !peekAnyComptime(parser, [TokenTag.Eof])
      : !peekAnyIfclausetok(parser, until) && !peekAny(parser, [subshellKindClosingTok(parser.insideSubshell!), TokenTag.Eof])
  ) {
    skipNewlines(parser);
    const stmt = parseStmt(parser);
    ret.push(stmt);
    skipNewlines(parser);
  }
  return ret;
}

function parseIfClause(parser: Parser): If {
  expectIfClauseTextToken(parser, IfClauseTok.If);
  const cond = parseIfBody(parser, [IfClauseTok.Then]);
  if (!matchIfClausetok(parser, IfClauseTok.Then)) {
    addError(parser, `Expected "then" but got: ${nameOfTokenTag(peek(parser).kind)}`);
    throw new ThrownParseError(ParseError.Expected);
  }
  const then = parseIfBody(parser, [IfClauseTok.Else, IfClauseTok.Elif, IfClauseTok.Fi]);
  const elseParts: Stmt[][] = [];
  let ifClauseTok: IfClauseTok;
  const t = ifClauseTokFromTok(parser, peek(parser));
  if (t !== null) {
    ifClauseTok = t;
  } else {
    addError(parser, `Expected "else", "elif", or "fi" but got: ${nameOfTokenTag(peek(parser).kind)}`);
    throw new ThrownParseError(ParseError.Expected);
  }
  switch (ifClauseTok) {
    case IfClauseTok.If:
    case IfClauseTok.Then:
      addError(parser, `Expected "else", "elif", or "fi" but got: ${nameOfTokenTag(peek(parser).kind)}`);
      throw new ThrownParseError(ParseError.Expected);
    case IfClauseTok.Else: {
      expectIfClauseTextToken(parser, IfClauseTok.Else);
      const else_ = parseIfBody(parser, [IfClauseTok.Fi]);
      if (!matchIfClausetok(parser, IfClauseTok.Fi)) {
        addError(parser, `Expected "fi" but got: ${nameOfTokenTag(peek(parser).kind)}`);
        throw new ThrownParseError(ParseError.Expected);
      }
      elseParts.push(else_);
      return new If(cond, then, elseParts);
    }
    case IfClauseTok.Elif:
      for (;;) {
        expectIfClauseTextToken(parser, IfClauseTok.Elif);
        const elifCond = parseIfBody(parser, [IfClauseTok.Then]);
        if (!matchIfClausetok(parser, IfClauseTok.Then)) {
          addError(parser, `Expected "then" but got: ${nameOfTokenTag(peek(parser).kind)}`);
          throw new ThrownParseError(ParseError.Expected);
        }
        const thenPart = parseIfBody(parser, [IfClauseTok.Elif, IfClauseTok.Else, IfClauseTok.Fi]);
        elseParts.push(elifCond);
        elseParts.push(thenPart);
        const found = ifClauseTokFromTok(parser, peek(parser));
        if (found === null) break;
        if (found !== null && found === IfClauseTok.Elif) continue;
        if (found !== null && found === IfClauseTok.Else) {
          expectIfClauseTextToken(parser, IfClauseTok.Else);
          const elsePart = parseIfBody(parser, [IfClauseTok.Fi]);
          elseParts.push(elsePart);
          break;
        }
        break;
      }
      if (!matchIfClausetok(parser, IfClauseTok.Fi)) {
        addError(parser, `Expected "fi" but got: ${nameOfTokenTag(peek(parser).kind)}`);
        throw new ThrownParseError(ParseError.Expected);
      }
      return new If(cond, then, elseParts);
    case IfClauseTok.Fi:
      expectIfClauseTextToken(parser, IfClauseTok.Fi);
      return new If(cond, then, []);
  }
}
