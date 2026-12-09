import { fixedOf } from "dough";
import { Vec8, bytesOf, kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { unreachable } from "../rust/core.ts";
import { Failure, ThrownFailure, attemptFailure } from "./base/failure.ts";
import { PathName } from "./base/path.ts";
import { validIdentifier } from "./base/text.ts";
import { T } from "./ast-lexer-tables.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import { SymbolKind } from "./ast-symbol.ts";
import { Level } from "./ast-op.ts";
import {
  LocalKind,
  LocalOrigin,
  SBlock,
  SBreak,
  SContinue,
  SDoWhile,
  SExpr,
  SFor,
  SForIn,
  SForOf,
  SIf,
  SLocal,
  SReturn,
  SSwitch,
  SThrow,
  STry,
  SWhile,
  SWith,
} from "./ast-s.ts";
import { Binding, BindingTag } from "./ast-binding.ts";
import { parseFnStmt } from "./parse-fn.ts";
import { Decl } from "./ast-g.ts";
import { skipTypeScriptType } from "./parse-skip-typescript.ts";
import { SourceRange } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { parseTypeScriptDecorators, parseTypescriptEnumStmt } from "./parse-typescript.ts";
import { Expr, ExprTag } from "./ast-expr.ts";
import { parseStmt } from "./parse-stmt-3.ts";
import { loc } from "./parser-lexer.ts";
import { expect, expectOrInsertSemicolon } from "./parser-lexer-2.ts";
import { expected, expectedString, isContextualKeyword, next, unexpected } from "./parser-lexer-3.ts";
import { range } from "./parser-lexer-4.ts";
import {
  AwaitOrYield,
  DeferredTsDecorators,
  LexicalDecl,
  ParseStatementOptions,
  isEvalOrArguments,
  statementScopeDefault,
} from "./parser-parser-2.ts";
import { ParseBindingOptions } from "./parser-parser-3.ts";
import { parseClassStmt, parseExpr, parseExprOrLetStmt, parseLabelName } from "./parser-parse.ts";
import { nextTokenMatches, parseAndDeclareDecls, parseBinding, parseStmtsUpTo } from "./parser-parse-2.ts";
import { P } from "./parser-p.ts";
import { forbidLexicalDecl, pushScopeForParsePass } from "./parser-p-6.ts";
import { forbidInitializers, requireInitializers } from "./parser-p-7.ts";
import { declareBinding, popScope } from "./parser-p-8.ts";
import { Case, Catch, Finally, StmtOrExprKind } from "./ast-nodes.ts";
import { ScopeKind } from "./ast-scope.ts";
import { NO_DECLS } from "./tables.ts";

const BYTES_ABSTRACT = bytesOf("abstract");
const BYTES_DECLARE = bytesOf("declare");
const BYTES_AWAIT = bytesOf("await");
const BYTES_LET = bytesOf("let");
const BYTES_ASYNC = bytesOf("async");
const BYTES_OF = bytesOf("of");
const BYTES_22_OF_22 = bytesOf('"of"');

/** The basename of `path` as an identifier, for the namespace of an `export * from`. */
export function exportStarName(path: Uint8Array): Bytes {
  const base = PathName.of(kept(path)).nonUniqueBase();
  const buf = new Vec8();
  const result = buf.addUtf8(`${validIdentifier(base)}`);
  // Strict code cannot declare these. esbuild has this suffix on every such name.
  if (isEvalOrArguments(buf.view())) buf.addText("_star");
  return kept(buf.view());
}

export function tSemicolon(p: P): Stmt {
  "use inline";
  next(p.lexer);
  return Stmt.empty();
}

export function tFunction(p: P, opts: ParseStatementOptions, loc: Loc): Stmt {
  "use inline";
  next(p.lexer);
  return parseFnStmt(p, loc, opts, null);
}

export function tEnum(p: P, opts: ParseStatementOptions, loc: Loc): Stmt {
  "use cold";
  if (!p.typescript) {
    unexpected(p.lexer);
    throw new ThrownFailure(Failure.SyntaxError);
  }
  return parseTypescriptEnumStmt(p, loc, opts);
}

export function tAt(p: P, opts: ParseStatementOptions): Stmt {
  "use cold";
  // Parse decorators before class statements, which are potentially exported
  if (p.typescript || p.options.features.standardDecorators) {
    const scopeIndex = p.scopesInOrder.length;
    const tsDecorators = parseTypeScriptDecorators(p);
    // If this turns out to be a "declare class" statement, we need to undo the
    // scopes that were potentially pushed while parsing the decorator arguments.
    // That can look like any one of the following:
    //
    //   "@decorator declare class Foo {}"
    //   "@decorator declare abstract class Foo {}"
    //   "@decorator export declare class Foo {}"
    //   "@decorator export declare abstract class Foo {}"
    opts.tsDecorators = new DeferredTsDecorators(tsDecorators, scopeIndex);
    // "@decorator class Foo {}"
    // "@decorator abstract class Foo {}"
    // "@decorator declare class Foo {}"
    // "@decorator declare abstract class Foo {}"
    // "@decorator export class Foo {}"
    // "@decorator export abstract class Foo {}"
    // "@decorator export declare class Foo {}"
    // "@decorator export declare abstract class Foo {}"
    // "@decorator export default class Foo {}"
    // "@decorator export default abstract class Foo {}"
    // (but reject "export @decorator export class Foo {}")
    if (
      !p.lexer.is(T.TClass) &&
      (!p.lexer.is(T.TExport) || opts.isExport) &&
      (!p.typescript || !isContextualKeyword(p.lexer, BYTES_ABSTRACT)) &&
      (!p.typescript || !isContextualKeyword(p.lexer, BYTES_DECLARE))
    )
      expected(p.lexer, T.TClass);
    return parseStmt(p, opts);
  }
  unexpected(p.lexer);
  throw new ThrownFailure(Failure.SyntaxError);
}

export function tClass(p: P, opts: ParseStatementOptions, loc: Loc): Stmt {
  "use noinline";
  if (opts.lexicalDecl !== LexicalDecl.AllowAll) forbidLexicalDecl(p, loc);
  return parseClassStmt(p, loc, opts);
}

export function tVar(p: P, opts: ParseStatementOptions, loc: Loc): Stmt {
  "use inline";
  next(p.lexer);
  const decls = parseAndDeclareDecls(p, SymbolKind.Hoisted, opts);
  expectOrInsertSemicolon(p.lexer);
  return new Stmt(loc, { kind: StmtTag.SLocal, value: new SLocal(LocalKind.KVar, fixedOf(decls), opts.isExport, LocalOrigin.Normal) });
}

export function tConst(p: P, opts: ParseStatementOptions, loc: Loc): Stmt {
  if (opts.lexicalDecl !== LexicalDecl.AllowAll) forbidLexicalDecl(p, loc);
  next(p.lexer);
  if (p.typescript && p.lexer.is(T.TEnum)) return parseTypescriptEnumStmt(p, loc, opts);
  const decls = parseAndDeclareDecls(p, SymbolKind.Constant, opts);
  expectOrInsertSemicolon(p.lexer);
  if (!opts.isTypescriptDeclare) requireInitializers(p, LocalKind.KConst, decls);
  return new Stmt(loc, { kind: StmtTag.SLocal, value: new SLocal(LocalKind.KConst, fixedOf(decls), opts.isExport, LocalOrigin.Normal) });
}

export function tIf(p: P, unused: ParseStatementOptions, loc2: Loc): Stmt {
  "use noinline";
  let currentLoc: Loc = loc2;
  let rootIf: Stmt | null = null;
  let currentIf: SIf | null = null;
  for (;;) {
    next(p.lexer);
    expect(p.lexer, T.TOpenParen);
    const test = parseExpr(p, Level.Lowest);
    expect(p.lexer, T.TCloseParen);
    let stmtOpts: ParseStatementOptions = new ParseStatementOptions(
      null,
      LexicalDecl.AllowFnInsideIf,
      statementScopeDefault(),
      false,
      false,
      false,
      false,
      false,
      false,
    );
    const yes = parseStmt(p, stmtOpts);
    // Create the if node
    const ifStmt = new Stmt(currentLoc, { kind: StmtTag.SIf, value: new SIf(test, yes, null, -1) });
    // First if statement becomes root
    if (rootIf === null) rootIf = ifStmt;
    // Link to previous if statement's else branch
    if (currentIf !== null) {
      let prevIf: SIf = currentIf;
      // `StoreRef` `DerefMut` — arena-allocated S::If from prior iteration.
      prevIf.no = ifStmt;
    }
    // Set current if for next iteration. The S::If was just allocated via Stmt::alloc;
    // recover its arena handle through the StmtData payload.
    const data = ifStmt.data;
    if (data.kind === StmtTag.SIf) {
      const sIf = data.value;
      currentIf = sIf;
    } else {
      unreachable();
    }
    if (!p.lexer.is(T.TElse)) return rootIf!;
    currentIf!.elseLoc = loc(p.lexer);
    next(p.lexer);
    // Handle final else
    if (!p.lexer.is(T.TIf)) {
      stmtOpts = new ParseStatementOptions(
        null,
        LexicalDecl.AllowFnInsideIf,
        statementScopeDefault(),
        false,
        false,
        false,
        false,
        false,
        false,
      );
      // current_if was set just above in this iteration; `StoreRef` `DerefMut`.
      const no = parseStmt(p, stmtOpts);
      let cur: SIf = currentIf!;
      cur.no = no;
      return rootIf!;
    }
    // Continue with else if
    currentLoc = loc(p.lexer);
  }
}

export function tDo(p: P, unused: ParseStatementOptions, loc: Loc): Stmt {
  "use cold";
  next(p.lexer);
  const stmtOpts = ParseStatementOptions.initial();
  const body = parseStmt(p, stmtOpts);
  expect(p.lexer, T.TWhile);
  expect(p.lexer, T.TOpenParen);
  const test = parseExpr(p, Level.Lowest);
  expect(p.lexer, T.TCloseParen);
  // This is a weird corner case where automatic semicolon insertion applies
  // even without a newline present
  if (p.lexer.is(T.TSemicolon)) next(p.lexer);
  return new Stmt(loc, { kind: StmtTag.SDoWhile, value: new SDoWhile(body, test) });
}

export function tWhile(p: P, unused: ParseStatementOptions, loc: Loc): Stmt {
  "use noinline";
  next(p.lexer);
  expect(p.lexer, T.TOpenParen);
  const test = parseExpr(p, Level.Lowest);
  expect(p.lexer, T.TCloseParen);
  const stmtOpts = ParseStatementOptions.initial();
  const body = parseStmt(p, stmtOpts);
  return new Stmt(loc, { kind: StmtTag.SWhile, value: new SWhile(test, body) });
}

export function tWith(p: P, unused: ParseStatementOptions, loc2: Loc): Stmt {
  "use cold";
  next(p.lexer);
  expect(p.lexer, T.TOpenParen);
  const test = parseExpr(p, Level.Lowest);
  const bodyLoc = loc(p.lexer);
  expect(p.lexer, T.TCloseParen);
  // Push a scope so we make sure to prevent any bare identifiers referenced
  // within the body from being renamed. Renaming them might change the
  // semantics of the code.
  pushScopeForParsePass(p, ScopeKind.With, bodyLoc);
  const stmtOpts = ParseStatementOptions.initial();
  const body = parseStmt(p, stmtOpts);
  popScope(p);
  return new Stmt(loc2, { kind: StmtTag.SWith, value: new SWith(test, body, bodyLoc) });
}

export function tSwitch(p: P, unused: ParseStatementOptions, loc2: Loc): Stmt {
  "use noinline";
  next(p.lexer);
  expect(p.lexer, T.TOpenParen);
  const test = parseExpr(p, Level.Lowest);
  expect(p.lexer, T.TCloseParen);
  const bodyLoc = loc(p.lexer);
  pushScopeForParsePass(p, ScopeKind.Block, bodyLoc);
  // Wrap the body in an inner closure so `pop_scope` runs once on
  // its `Result`, covering every `?` early-exit as well as explicit returns.
  const result = attemptFailure(() =>
    ((): Stmt => {
      expect(p.lexer, T.TOpenBrace);
      const cases: Case[] = [];
      let foundDefault: boolean = false;
      while (!p.lexer.is(T.TCloseBrace)) {
        const body: Stmt[] = [];
        // `value`/`stmt_opts` are reinitialized every iteration before any read, so
        // declare per-iteration.
        let value: Expr | null = null;
        const clauseLoc = loc(p.lexer);
        if (p.lexer.is(T.TDefault)) {
          if (foundDefault) {
            p.log.error(p.source, range(p.lexer), "Multiple default clauses are not allowed");
            throw new ThrownFailure(Failure.SyntaxError);
          }
          foundDefault = true;
          next(p.lexer);
          expect(p.lexer, T.TColon);
        } else {
          expect(p.lexer, T.TCase);
          value = parseExpr(p, Level.Lowest);
          expect(p.lexer, T.TColon);
        }
        for (;;) {
          if (p.lexer.is(T.TCloseBrace) || p.lexer.is(T.TCase) || p.lexer.is(T.TDefault)) break;
          const stmtOpts = new ParseStatementOptions(
            null,
            LexicalDecl.AllowAll,
            statementScopeDefault(),
            false,
            false,
            false,
            false,
            false,
            false,
          );
          body.push(parseStmt(p, stmtOpts));
        }
        cases.push(new Case(clauseLoc, value, fixedOf(body)));
      }
      expect(p.lexer, T.TCloseBrace);
      return new Stmt(loc2, { kind: StmtTag.SSwitch, value: new SSwitch(test, bodyLoc, fixedOf(cases)) });
    })(),
  );
  popScope(p);
  if (result instanceof ThrownFailure) throw new ThrownFailure(result.error);
  return result;
}

export function tTry(p: P, unused: ParseStatementOptions, loc2: Loc): Stmt {
  "use noinline";
  next(p.lexer);
  const bodyLoc = loc(p.lexer);
  expect(p.lexer, T.TOpenBrace);
  pushScopeForParsePass(p, ScopeKind.Block, loc2);
  const stmtOpts = ParseStatementOptions.initial();
  const body = parseStmtsUpTo(p, T.TCloseBrace, stmtOpts);
  popScope(p);
  next(p.lexer);
  let catch_: Catch | null = null;
  let finally_: Finally | null = null;
  if (p.lexer.is(T.TCatch)) {
    const catchLoc = loc(p.lexer);
    pushScopeForParsePass(p, ScopeKind.CatchBinding, catchLoc);
    next(p.lexer);
    let binding: Binding | null = null;
    // The catch binding is optional, and can be omitted
    if (!p.lexer.is(T.TOpenBrace)) {
      expect(p.lexer, T.TOpenParen);
      let value: Binding = parseBinding(p, ParseBindingOptions.initial());
      // Skip over types
      if (p.typescript && p.lexer.is(T.TColon)) {
        expect(p.lexer, T.TColon);
        skipTypeScriptType(p, Level.Lowest);
      }
      expect(p.lexer, T.TCloseParen);
      // Bare identifiers are a special case
      const data = value.data;
      const kind: SymbolKind = data.kind === BindingTag.BIdentifier ? SymbolKind.CatchIdentifier : SymbolKind.Other;
      value = declareBinding(p, kind, value, stmtOpts);
      binding = value;
    }
    const catchBodyLoc = loc(p.lexer);
    expect(p.lexer, T.TOpenBrace);
    pushScopeForParsePass(p, ScopeKind.Block, catchBodyLoc);
    const stmts = parseStmtsUpTo(p, T.TCloseBrace, stmtOpts);
    popScope(p);
    next(p.lexer);
    catch_ = new Catch(catchLoc, binding, fixedOf(stmts), catchBodyLoc);
    popScope(p);
  }
  if (p.lexer.is(T.TFinally) || catch_ === null) {
    const finallyLoc = loc(p.lexer);
    pushScopeForParsePass(p, ScopeKind.Block, finallyLoc);
    expect(p.lexer, T.TFinally);
    const finallyBodyLoc = loc(p.lexer);
    expect(p.lexer, T.TOpenBrace);
    const stmts = parseStmtsUpTo(p, T.TCloseBrace, stmtOpts);
    next(p.lexer);
    finally_ = new Finally(finallyLoc, fixedOf(stmts), finallyBodyLoc);
    popScope(p);
  }
  return new Stmt(loc2, { kind: StmtTag.STry, value: new STry(bodyLoc, fixedOf(body), catch_, finally_) });
}

export function tFor(p: P, unused: ParseStatementOptions, loc2: Loc): Stmt {
  "use noinline";
  pushScopeForParsePass(p, ScopeKind.Block, loc2);
  // Wrap the body in an inner closure so `pop_scope` runs once on
  // its `Result`, covering every `?` early-exit as well as explicit returns.
  const result: Stmt | ThrownFailure = attemptFailure(() =>
    ((): Stmt => {
      next(p.lexer);
      // "for await (let x of y) {}"
      let isForAwait: boolean = isContextualKeyword(p.lexer, BYTES_AWAIT);
      if (isForAwait) {
        const awaitRange = range(p.lexer);
        if (p.fnOrArrowDataParse.allowAwait !== AwaitOrYield.AllowExpr) {
          p.log.error(p.source, awaitRange, 'Cannot use "await" outside an async function');
          isForAwait = false;
        } else if (p.fnOrArrowDataParse.isTopLevel) {
          p.topLevelAwaitKeyword = awaitRange;
        }
        next(p.lexer);
      }
      expect(p.lexer, T.TOpenParen);
      let init: Stmt | null = null;
      let test: Expr | null = null;
      let update: Expr | null = null;
      // "in" expressions aren't allowed here
      p.allowIn = false;
      let badLetRange: SourceRange | null = null;
      if (isContextualKeyword(p.lexer, BYTES_LET)) badLetRange = range(p.lexer);
      // "for (async of" is disallowed by the [lookahead != async of] restriction
      // on for-of; "for await (async of" is allowed. Cleared below when the init
      // parses to anything other than a bare identifier (e.g. "async of => {}").
      let badAsyncRange: SourceRange | null = null;
      if (
        !isForAwait &&
        isContextualKeyword(p.lexer, BYTES_ASYNC) &&
        nextTokenMatches(p, (p2: P): boolean => isContextualKeyword(p2.lexer, BYTES_OF))
      )
        badAsyncRange = range(p.lexer);
      // Track the decl slice separately so we can reference it after `decls` is moved into
      // an arena-backed S::Local. The Vec's heap buffer stays put across the move; the
      // arena outlives this fn, so the lifetime-erased view remains valid.
      let declsPtr: Fixed<Decl> = NO_DECLS;
      const initLoc = loc(p.lexer);
      let isVar: boolean = false;
      switch (p.lexer.token as T) {
        case T.TVar: {
          isVar = true;
          next(p.lexer);
          const stmtOpts = ParseStatementOptions.initial();
          const decls = parseAndDeclareDecls(p, SymbolKind.Hoisted, stmtOpts);
          declsPtr = fixedOf(decls);
          init = new Stmt(initLoc, { kind: StmtTag.SLocal, value: new SLocal(LocalKind.KVar, fixedOf(decls), false, LocalOrigin.Normal) });
          break;
        }
        case T.TConst: {
          next(p.lexer);
          const stmtOpts = ParseStatementOptions.initial();
          const decls = parseAndDeclareDecls(p, SymbolKind.Constant, stmtOpts);
          declsPtr = fixedOf(decls);
          init = new Stmt(initLoc, {
            kind: StmtTag.SLocal,
            value: new SLocal(LocalKind.KConst, fixedOf(decls), false, LocalOrigin.Normal),
          });
          break;
        }
        case T.TSemicolon:
          break;
        default: {
          const stmtOpts = new ParseStatementOptions(
            null,
            LexicalDecl.AllowAll,
            statementScopeDefault(),
            false,
            false,
            false,
            false,
            true,
            false,
          );
          const res = parseExprOrLetStmt(p, stmtOpts);
          const stmtOrExpr = res.stmtOrExpr;
          if (stmtOrExpr.kind === StmtOrExprKind.Stmt) {
            const stmt = stmtOrExpr.value;
            badLetRange = null;
            badAsyncRange = null;
            // Keep the "let"/"using" declarations visible to the for-in/for-of
            // checks below ("forbid_initializers"), like the "var"/"const" arms.
            declsPtr = res.decls;
            init = stmt;
          } else {
            const expr = stmtOrExpr.value;
            const data = expr.data;
            if (data.kind !== ExprTag.EIdentifier) badAsyncRange = null;
            init = new Stmt(initLoc, { kind: StmtTag.SExpr, value: new SExpr(expr, false) });
          }
        }
      }
      // "in" expressions are allowed again
      p.allowIn = true;
      // Detect for-of loops
      if (isContextualKeyword(p.lexer, BYTES_OF) || isForAwait) {
        if (badLetRange !== null) {
          const r = badLetRange;
          p.log.error(p.source, r, '"let" must be wrapped in parentheses to be used as an expression here');
          throw new ThrownFailure(Failure.SyntaxError);
        }
        if (badAsyncRange !== null) {
          const r2 = badAsyncRange;
          const full = new SourceRange(r2.loc, range(p.lexer).end() - r2.loc);
          p.log.error(p.source, full, 'For loop initializers cannot start with "async of"');
          throw new ThrownFailure(Failure.SyntaxError);
        }
        if (isForAwait && !isContextualKeyword(p.lexer, BYTES_OF)) {
          if (init !== null) {
            expectedString(p.lexer, BYTES_22_OF_22);
          } else {
            unexpected(p.lexer);
            throw new ThrownFailure(Failure.SyntaxError);
          }
        }
        forbidInitializers(p, declsPtr, "of", false);
        next(p.lexer);
        const value = parseExpr(p, Level.Comma);
        expect(p.lexer, T.TCloseParen);
        const stmtOpts = ParseStatementOptions.initial();
        const body = parseStmt(p, stmtOpts);
        return new Stmt(loc2, { kind: StmtTag.SForOf, value: new SForOf(isForAwait, init!, value, body) });
      }
      // Detect for-in loops
      if (p.lexer.is(T.TIn)) {
        forbidInitializers(p, declsPtr, "in", isVar);
        next(p.lexer);
        const value = parseExpr(p, Level.Lowest);
        expect(p.lexer, T.TCloseParen);
        const stmtOpts = ParseStatementOptions.initial();
        const body = parseStmt(p, stmtOpts);
        return new Stmt(loc2, { kind: StmtTag.SForIn, value: new SForIn(init!, value, body) });
      }
      // Only require "const" statement initializers when we know we're a normal for loop
      if (init !== null) {
        const initStmt = init;
        const data = initStmt.data;
        if (data.kind === StmtTag.SLocal) {
          const local = data.value;
          if (local.kind === LocalKind.KConst) requireInitializers(p, LocalKind.KConst, declsPtr);
        }
      }
      expect(p.lexer, T.TSemicolon);
      if (!p.lexer.is(T.TSemicolon)) test = parseExpr(p, Level.Lowest);
      expect(p.lexer, T.TSemicolon);
      if (!p.lexer.is(T.TCloseParen)) update = parseExpr(p, Level.Lowest);
      expect(p.lexer, T.TCloseParen);
      const stmtOpts = ParseStatementOptions.initial();
      const body = parseStmt(p, stmtOpts);
      return new Stmt(loc2, { kind: StmtTag.SFor, value: new SFor(init, test, update, body) });
    })(),
  );
  popScope(p);
  if (result instanceof ThrownFailure) throw new ThrownFailure(result.error);
  return result;
}

export function tBreak(p: P, unused: ParseStatementOptions, loc: Loc): Stmt {
  "use inline";
  next(p.lexer);
  const name = parseLabelName(p);
  expectOrInsertSemicolon(p.lexer);
  return new Stmt(loc, { kind: StmtTag.SBreak, value: new SBreak(name) });
}

export function tContinue(p: P, unused: ParseStatementOptions, loc: Loc): Stmt {
  "use inline";
  next(p.lexer);
  const name = parseLabelName(p);
  expectOrInsertSemicolon(p.lexer);
  return new Stmt(loc, { kind: StmtTag.SContinue, value: new SContinue(name) });
}

export function tReturn(p: P, unused: ParseStatementOptions, loc: Loc): Stmt {
  if (p.fnOrArrowDataParse.isReturnDisallowed) p.log.error(p.source, range(p.lexer), "A return statement cannot be used here");
  next(p.lexer);
  let value: Expr | null = null;
  if (!p.lexer.is(T.TSemicolon) && !p.lexer.hasNewlineBefore && !p.lexer.is(T.TCloseBrace) && !p.lexer.is(T.TEndOfFile))
    value = parseExpr(p, Level.Lowest);
  p.latestReturnHadSemicolon = p.lexer.is(T.TSemicolon);
  expectOrInsertSemicolon(p.lexer);
  return new Stmt(loc, { kind: StmtTag.SReturn, value: new SReturn(value) });
}

export function tThrow(p: P, unused: ParseStatementOptions, loc: Loc): Stmt {
  next(p.lexer);
  if (p.lexer.hasNewlineBefore) {
    p.log.errorAt(p.source, loc + 5, 'Unexpected newline after "throw"');
    throw new ThrownFailure(Failure.SyntaxError);
  }
  const expr = parseExpr(p, Level.Lowest);
  expectOrInsertSemicolon(p.lexer);
  return new Stmt(loc, { kind: StmtTag.SThrow, value: new SThrow(expr) });
}

export function tDebugger(p: P, unused: ParseStatementOptions, loc: Loc): Stmt {
  "use cold";
  next(p.lexer);
  expectOrInsertSemicolon(p.lexer);
  return new Stmt(loc, { kind: StmtTag.SDebugger });
}

export function tOpenBrace(p: P, unused: ParseStatementOptions, loc2: Loc): Stmt {
  "use noinline";
  pushScopeForParsePass(p, ScopeKind.Block, loc2);
  // Wrap the body in an inner closure so `pop_scope` runs once on
  // its `Result`, covering every `?` early-exit.
  const result = attemptFailure(() =>
    ((): Stmt => {
      next(p.lexer);
      const stmtOpts = ParseStatementOptions.initial();
      const stmts = parseStmtsUpTo(p, T.TCloseBrace, stmtOpts);
      const closeBraceLoc = loc(p.lexer);
      next(p.lexer);
      return new Stmt(loc2, { kind: StmtTag.SBlock, value: new SBlock(fixedOf(stmts), closeBraceLoc) });
    })(),
  );
  popScope(p);
  if (result instanceof ThrownFailure) throw new ThrownFailure(result.error);
  return result;
}
