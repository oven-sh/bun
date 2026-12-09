"use on demand";
import { isParsingGivenUp } from "../../../rust/threads.ts";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, isText } from "../../../rust/bytes.ts";
import { Ref, caught, unreachable } from "../../../rust/core.ts";
import { Formatter, displayed } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { letters, u64 } from "dough";
import { BKind } from "../../ast/b.ts";
import type { Binding } from "../../ast/binding.ts";
import { type Data as AstExprData, DataKind as AstExprDataKind, EFlags, type Expr } from "../../ast/expr.ts";
import { type Decl, ExportStarAlias } from "../../ast/g.ts";
import { FLAGS_CALLS_RUNTIME_RE_EXPORT_FN, Tag } from "../../ast/import-record.ts";
import { type AstRef, ImportKind, LOC_EMPTY, type Loc, REF_NONE, Range, type Source } from "../../ast/index.ts";
import { T, TypescriptStmtKeyword, typescriptStmtKeywordFromBytes } from "../../ast/lexer-tables.ts";
import { Case, Catch, Finally, LocRef, type StmtOrExpr, StmtOrExprKind, storeRefAsPtr, storeSliceFromPinned } from "../../ast/nodes.ts";
import { Level } from "../../ast/op.ts";
import {
  Block,
  Break,
  type Class,
  Continue,
  Debugger,
  DoWhile,
  ExportClause,
  ExportDefault,
  ExportEquals,
  ExportFrom,
  ExportStar,
  For,
  ForIn,
  ForOf,
  If,
  Import,
  Kind as AstSKind,
  Label,
  Local,
  LocalOrigin,
  Return,
  SExpr,
  type SFunction,
  Switch,
  Throw,
  Try,
  TypeScript,
  While,
  With,
} from "../../ast/s.ts";
import { Kind as AstScopeKind } from "../../ast/scope.ts";
import { type Data as AstStmtData, DataKind as AstStmtDataKind, Stmt, dataSFunction } from "../../ast/stmt.ts";
import { Kind as AstSymbolKind } from "../../ast/symbol.ts";
import { astAllocVec } from "../../bun-alloc/index.ts";
import { fmtIdentifier, quote } from "../../bun-core/fmt.ts";
import { vecLenU32, vecSlice } from "../../collections/vec-ext.ts";
import { ErrorKind, ThrownJsParserErrorError, viaJsParserLexerError } from "../error.ts";
import { rangeOfIdentifier } from "../lexer.ts";
import {
  type ImportRecordList,
  addImportRecord,
  createDefaultName,
  currentScopeMut,
  declareBinding,
  discardScopesUpTo,
  extractDeclsForBinding,
  forbidInitializers,
  forbidLexicalDecl,
  importRecordListItemsMut,
  pLog,
  pS,
  popScope,
  processImportStatement,
  pushScopeForParsePass,
  requireInitializers,
  storeNameInRef,
} from "../p.ts";
import type { P } from "./index.ts";
import { parseSuffix } from "./parse-suffix.ts";
import {
  parseTypeScriptDecorators,
  parseTypeScriptImportEqualsStmt,
  parseTypeScriptNamespaceStmt,
  parseTypescriptEnumStmt,
} from "./parse-typescript.ts";
import {
  AwaitOrYield,
  DeferredTsDecorators,
  LexicalDecl,
  ParseStatementOptions,
  type ParsedPath,
  StatementScope,
  isEvalOrArguments,
  statementScopeIsNamespace,
} from "../parser.ts";
import { StmtIdentifier, forStr } from "../typescript.ts";
import { allocSliceCopy2 } from "../../model/alloc/mimalloc-arena.ts";
import { isSafeToRecurse } from "../../model/core/util.ts";
import { PathName } from "../../paths/index.ts";

const LET_MUST_BE: Bytes = letters('"let" must be wrapped in parentheses to be used as an expression here');
const BYTES_AN_EXPORT_FROM_STATEMENT_C_2: Bytes = letters('An "export * from" statement cannot have a "type" import attribute');
const BYTES_AN_EXPORT_FROM_STATEME_2: Bytes = letters('An "export {...} from" statement cannot have a "type" import attribute');

/** The basename of `path` as an identifier, for the namespace of an `export * from`. */
function exportStarName(path: Bytes): Bytes {
  const base = PathName.init(path).nonUniqueNameStringBase();
  const buf = pinned(new Buf());
  buf.addText(displayed(fmtIdentifier(base)));
  // Strict code cannot declare these. esbuild has this suffix on every such name.
  if (isEvalOrArguments(buf.bytes())) buf.addShort(0x726174735fn, 5);
  return allocSliceCopy2(buf.bytes());
}

function tSemicolon<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(p: P<TYPESCRIPT, SCAN_ONLY>): Stmt {
  "use inline";
  viaJsParserLexerError(() => p.lexer.next());
  return Stmt.empty();
}

function tFunction<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  opts: Pinned<ParseStatementOptions>,
  loc: Loc,
): Stmt {
  "use inline";
  viaJsParserLexerError(() => p.lexer.next());
  return p.parseFnStmt(loc, opts, null);
}

function tEnum<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  opts: Pinned<ParseStatementOptions>,
  loc: Loc,
): Stmt {
  "use cold";
  if (!p.typescript) {
    viaJsParserLexerError(() => p.lexer.unexpected());
    throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
  }
  return parseTypescriptEnumStmt(p, loc, opts);
}

function tAt<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  opts: Pinned<ParseStatementOptions>,
): Stmt {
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
      p.lexer.token !== T.TClass &&
      !((p.lexer.token as T) === T.TExport && !opts.isExport) &&
      !(p.typescript && p.lexer.isContextualKeyword(letters("abstract"))) &&
      !(p.typescript && p.lexer.isContextualKeyword(letters("declare")))
    ) {
      viaJsParserLexerError(() => p.lexer.expected(T.TClass));
    }
    return parseStmt(p, opts);
  }
  // notimpl();
  viaJsParserLexerError(() => p.lexer.unexpected());
  throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
}

function tClass<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  opts: Pinned<ParseStatementOptions>,
  loc: Loc,
): Stmt {
  "use noinline";
  if (opts.lexicalDecl !== LexicalDecl.AllowAll) forbidLexicalDecl(p, loc);
  return p.parseClassStmt(loc, opts);
}

function tVar<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  opts: Pinned<ParseStatementOptions>,
  loc: Loc,
): Stmt {
  viaJsParserLexerError(() => p.lexer.next());
  const decls = pinned(p.parseAndDeclareDecls(AstSymbolKind.Hoisted, opts));
  viaJsParserLexerError(() => p.lexer.expectOrInsertSemicolon());
  return pS(p, pinned(new Local(AstSKind.KVar, decls.moved(), opts.isExport, LocalOrigin.Normal)), loc);
}

function tConst<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  opts: Pinned<ParseStatementOptions>,
  loc: Loc,
): Stmt {
  if (opts.lexicalDecl !== LexicalDecl.AllowAll) forbidLexicalDecl(p, loc);
  // p.markSyntaxFeature(compat.Const, p.lexer.Range())
  viaJsParserLexerError(() => p.lexer.next());
  if (p.typescript && p.lexer.token === T.TEnum) return parseTypescriptEnumStmt(p, loc, opts);
  const decls = pinned(p.parseAndDeclareDecls(AstSymbolKind.Constant, opts));
  viaJsParserLexerError(() => p.lexer.expectOrInsertSemicolon());
  if (!opts.isTypescriptDeclare) requireInitializers(p, AstSKind.KConst, vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(decls));
  return pS(p, pinned(new Local(AstSKind.KConst, decls.moved(), opts.isExport, LocalOrigin.Normal)), loc);
}

function tIf<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  given: Pinned<ParseStatementOptions>,
  loc: Loc,
): Stmt {
  "use noinline";
  let currentLoc: Loc = loc;
  let rootIf: Stmt | null = null;
  // `StoreRef` (arena back-pointer with safe `Deref`/`DerefMut`)
  // into the previous iteration's `S.If` allocation — borrowck cannot
  // express the cross-iteration back-reference, but the arena keeps every
  // node alive for `'a`.
  let currentIf: Pinned<If> | null = null;
  for (;;) {
    viaJsParserLexerError(() => p.lexer.next());
    viaJsParserLexerError(() => p.lexer.expect(T.TOpenParen));
    const test = p.parseExpr(Level.Lowest);
    viaJsParserLexerError(() => p.lexer.expect(T.TCloseParen));
    let stmtOpts: Pinned<ParseStatementOptions> = new ParseStatementOptions(
      /* tsDecorators */ null,
      LexicalDecl.AllowFnInsideIf,
      StatementScope.Nested,
      /* isExport */ false,
      /* isUsingStatement */ false,
      /* isNameOptional */ false,
      /* isTypescriptDeclare */ false,
      /* isForLoopInit */ false,
      /* allowDirectivePrologue */ false,
    );
    const yes = parseStmt(p, stmtOpts);
    // Create the if node
    const ifStmt = pS(p, pinned(new If(test, yes, /* no */ null, /* elseLoc */ LOC_EMPTY)), currentLoc);
    // First if statement becomes root
    if (rootIf === null) rootIf = ifStmt;
    // Link to previous if statement's else branch
    if (currentIf !== null) {
      // `StoreRef` `DerefMut` — arena-allocated S::If from prior iteration.
      storeRefAsPtr<Pinned<If>>(currentIf)!.no = ifStmt;
    }
    // Set current if for next iteration. The S::If was just allocated via Stmt::alloc;
    // recover its arena handle through the StmtData payload.
    const data = ifStmt.data;
    if (data.kind === AstStmtDataKind.SIf) currentIf = data.value;
    else unreachable();
    if (p.lexer.token !== T.TElse) return rootIf;
    const next = p.lexer.loc();
    const if_ = storeRefAsPtr<Pinned<If>>(currentIf)!;
    if_.elseLoc = next;
    viaJsParserLexerError(() => p.lexer.next());
    // Handle final else
    if ((p.lexer.token as T) !== T.TIf) {
      stmtOpts = new ParseStatementOptions(
        /* tsDecorators */ null,
        LexicalDecl.AllowFnInsideIf,
        StatementScope.Nested,
        /* isExport */ false,
        /* isUsingStatement */ false,
        /* isNameOptional */ false,
        /* isTypescriptDeclare */ false,
        /* isForLoopInit */ false,
        /* allowDirectivePrologue */ false,
      );
      // current_if was set just above in this iteration; `StoreRef` `DerefMut`.
      const no = parseStmt(p, stmtOpts);
      storeRefAsPtr<Pinned<If>>(currentIf)!.no = no;
      return rootIf;
    }
    // Continue with else if
    currentLoc = p.lexer.loc();
  }
}

function tDo<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  given: Pinned<ParseStatementOptions>,
  loc: Loc,
): Stmt {
  "use cold";
  viaJsParserLexerError(() => p.lexer.next());
  const stmtOpts = pinned(ParseStatementOptions.default());
  const body = parseStmt(p, stmtOpts);
  viaJsParserLexerError(() => p.lexer.expect(T.TWhile));
  viaJsParserLexerError(() => p.lexer.expect(T.TOpenParen));
  const test = p.parseExpr(Level.Lowest);
  viaJsParserLexerError(() => p.lexer.expect(T.TCloseParen));
  // This is a weird corner case where automatic semicolon insertion applies
  // even without a newline present
  if (p.lexer.token === T.TSemicolon) viaJsParserLexerError(() => p.lexer.next());
  return pS(p, pinned(new DoWhile(body, test)), loc);
}

function tWhile<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  given: Pinned<ParseStatementOptions>,
  loc: Loc,
): Stmt {
  "use noinline";
  viaJsParserLexerError(() => p.lexer.next());
  viaJsParserLexerError(() => p.lexer.expect(T.TOpenParen));
  const test = p.parseExpr(Level.Lowest);
  viaJsParserLexerError(() => p.lexer.expect(T.TCloseParen));
  const stmtOpts = pinned(ParseStatementOptions.default());
  const body = parseStmt(p, stmtOpts);
  return pS(p, pinned(new While(test, body)), loc);
}

function tWith<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  given: Pinned<ParseStatementOptions>,
  loc: Loc,
): Stmt {
  "use cold";
  viaJsParserLexerError(() => p.lexer.next());
  viaJsParserLexerError(() => p.lexer.expect(T.TOpenParen));
  const test = p.parseExpr(Level.Lowest);
  const bodyLoc = p.lexer.loc();
  viaJsParserLexerError(() => p.lexer.expect(T.TCloseParen));
  // Push a scope so we make sure to prevent any bare identifiers referenced
  // within the body from being renamed. Renaming them might change the
  // semantics of the code.
  pushScopeForParsePass(p, AstScopeKind.With, bodyLoc);
  const stmtOpts = pinned(ParseStatementOptions.default());
  const body = parseStmt(p, stmtOpts);
  popScope(p);
  return pS(p, pinned(new With(test, body, bodyLoc)), loc);
}

function tSwitch<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  given: Pinned<ParseStatementOptions>,
  loc: Loc,
): Stmt {
  "use noinline";
  viaJsParserLexerError(() => p.lexer.next());
  viaJsParserLexerError(() => p.lexer.expect(T.TOpenParen));
  const test = p.parseExpr(Level.Lowest);
  viaJsParserLexerError(() => p.lexer.expect(T.TCloseParen));
  const bodyLoc = p.lexer.loc();
  pushScopeForParsePass(p, AstScopeKind.Block, bodyLoc);
  // Wrap the body in an inner closure so `popScope` runs once on
  // its `Result`, covering every `?` early-exit as well as explicit returns.
  let result: Stmt | ThrownJsParserErrorError;
  try {
    viaJsParserLexerError(() => p.lexer.expect(T.TOpenBrace));
    const cases = pinned(new Vec<Pinned<Case>>());
    let foundDefault: boolean = false;
    while (p.lexer.token !== T.TCloseBrace) {
      const body = pinned(new Vec<Stmt>());
      // `value`/`stmtOpts` are reinitialized every iteration before any read, so
      // declare per-iteration.
      let value: Expr | null = null;
      const clauseLoc = p.lexer.loc();
      if ((p.lexer.token as T) === T.TDefault) {
        if (foundDefault) {
          pLog(p).addRangeError(p.source, p.lexer.range(), letters("Multiple default clauses are not allowed"));
          throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
        }
        foundDefault = true;
        viaJsParserLexerError(() => p.lexer.next());
        viaJsParserLexerError(() => p.lexer.expect(T.TColon));
      } else {
        viaJsParserLexerError(() => p.lexer.expect(T.TCase));
        value = p.parseExpr(Level.Lowest);
        viaJsParserLexerError(() => p.lexer.expect(T.TColon));
      }
      for (;;) {
        const token = p.lexer.token as T;
        if (token === T.TCloseBrace || token === T.TCase || token === T.TDefault) break;
        const stmtOpts = pinned(
          new ParseStatementOptions(
            /* tsDecorators */ null,
            LexicalDecl.AllowAll,
            StatementScope.Nested,
            /* isExport */ false,
            /* isUsingStatement */ false,
            /* isNameOptional */ false,
            /* isTypescriptDeclare */ false,
            /* isForLoopInit */ false,
            /* allowDirectivePrologue */ false,
          ),
        );
        body.push(parseStmt(p, stmtOpts));
      }
      cases.push(new Case(clauseLoc, value, body.all()));
    }
    viaJsParserLexerError(() => p.lexer.expect(T.TCloseBrace));
    result = pS(p, pinned(new Switch(test, bodyLoc, cases.all())), loc);
  } catch (e) {
    if (!(e instanceof ThrownJsParserErrorError)) throw e;
    result = e;
  }
  popScope(p);
  if (result instanceof ThrownJsParserErrorError) throw result;
  return result;
}

function tTry<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  given: Pinned<ParseStatementOptions>,
  loc: Loc,
): Stmt {
  "use noinline";
  viaJsParserLexerError(() => p.lexer.next());
  const bodyLoc = p.lexer.loc();
  viaJsParserLexerError(() => p.lexer.expect(T.TOpenBrace));
  pushScopeForParsePass(p, AstScopeKind.Block, loc);
  const stmtOpts = pinned(ParseStatementOptions.default());
  const body = pinned(p.parseStmtsUpTo(T.TCloseBrace, stmtOpts));
  popScope(p);
  viaJsParserLexerError(() => p.lexer.next());
  let catch_: Pinned<Catch> | null = null;
  let finally_: Pinned<Finally> | null = null;
  if (p.lexer.token === T.TCatch) {
    const catchLoc = p.lexer.loc();
    pushScopeForParsePass(p, AstScopeKind.CatchBinding, catchLoc);
    viaJsParserLexerError(() => p.lexer.next());
    let binding: Binding | null = null;
    // The catch binding is optional, and can be omitted
    if ((p.lexer.token as T) !== T.TOpenBrace) {
      viaJsParserLexerError(() => p.lexer.expect(T.TOpenParen));
      let value = p.parseBinding(false);
      // Skip over types
      if (p.typescript && (p.lexer.token as T) === T.TColon) {
        viaJsParserLexerError(() => p.lexer.expect(T.TColon));
        p.skipTypeScriptType(Level.Lowest);
      }
      viaJsParserLexerError(() => p.lexer.expect(T.TCloseParen));
      // Bare identifiers are a special case
      const kind = value.data.kind === BKind.BIdentifier ? AstSymbolKind.CatchIdentifier : AstSymbolKind.Other;
      const ref = new Ref<Binding>(value);
      try {
        declareBinding(p, kind, ref, stmtOpts);
      } finally {
        value = ref.value;
      }
      binding = value;
    }
    const catchBodyLoc = p.lexer.loc();
    viaJsParserLexerError(() => p.lexer.expect(T.TOpenBrace));
    pushScopeForParsePass(p, AstScopeKind.Block, catchBodyLoc);
    const stmts = pinned(p.parseStmtsUpTo(T.TCloseBrace, stmtOpts));
    popScope(p);
    viaJsParserLexerError(() => p.lexer.next());
    catch_ = new Catch(catchLoc, binding, /* body */ stmts.all(), catchBodyLoc);
    popScope(p);
  }
  if (p.lexer.token === T.TFinally || catch_ === null) {
    const finallyLoc = p.lexer.loc();
    pushScopeForParsePass(p, AstScopeKind.Block, finallyLoc);
    viaJsParserLexerError(() => p.lexer.expect(T.TFinally));
    const finallyBodyLoc = p.lexer.loc();
    viaJsParserLexerError(() => p.lexer.expect(T.TOpenBrace));
    const stmts = pinned(p.parseStmtsUpTo(T.TCloseBrace, stmtOpts));
    viaJsParserLexerError(() => p.lexer.next());
    finally_ = new Finally(finallyLoc, stmts.all(), finallyBodyLoc);
    popScope(p);
  }
  return pS(p, pinned(new Try(bodyLoc, body.all(), catch_, finally_)), loc);
}

function tFor<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  given: Pinned<ParseStatementOptions>,
  loc: Loc,
): Stmt {
  "use noinline";
  pushScopeForParsePass(p, AstScopeKind.Block, loc);
  // Wrap the body in an inner closure so `popScope` runs once on
  // its `Result`, covering every `?` early-exit as well as explicit returns.
  let result: Stmt | ThrownJsParserErrorError;
  try {
    const f = (): Stmt => {
      viaJsParserLexerError(() => p.lexer.next());
      // "for await (let x of y) {}"
      let isForAwait = p.lexer.isContextualKeyword(letters("await"));
      if (isForAwait) {
        const awaitRange = p.lexer.range();
        if (p.fnOrArrowDataParse.allowAwait !== AwaitOrYield.AllowExpr) {
          pLog(p).addRangeError(p.source, awaitRange, letters('Cannot use "await" outside an async function'));
          isForAwait = false;
        } else if (p.fnOrArrowDataParse.isTopLevel) {
          // TODO: improve error handling here
          //                 didGenerateError := p.markSyntaxFeature(compat.ForAwait, awaitRange)
          // p.markSyntaxFeature(compat.TopLevelAwait, awaitRange)
          p.topLevelAwaitKeyword = awaitRange;
        }
        viaJsParserLexerError(() => p.lexer.next());
      }
      viaJsParserLexerError(() => p.lexer.expect(T.TOpenParen));
      let init_: Stmt | null = null;
      let test: Expr | null = null;
      let update: Expr | null = null;
      // "in" expressions aren't allowed here
      p.allowIn = false;
      let badLetRange: Range | null = null;
      if (p.lexer.isContextualKeyword(letters("let"))) badLetRange = p.lexer.range();
      // "for (async of" is disallowed by the [lookahead != async of] restriction
      // on for-of; "for await (async of" is allowed. Cleared below when the init
      // parses to anything other than a bare identifier (e.g. "async of => {}").
      let badAsyncRange: Range | null = null as Range | null;
      if (
        !isForAwait &&
        p.lexer.isContextualKeyword(letters("async")) &&
        p.nextTokenMatches(p => p.lexer.isContextualKeyword(letters("of")))
      )
        badAsyncRange = p.lexer.range();
      // Track the decl slice separately so we can reference it after `decls` is moved into
      // an arena-backed S::Local. The Vec's heap buffer stays put across the move; the
      // arena outlives this fn, so the lifetime-erased view remains valid.
      let declsPtr: Lasting<Pinned<Decl>[]> = [];
      const initLoc = p.lexer.loc();
      let isVar: boolean = false;
      switch (p.lexer.token) {
        case T.TVar: {
          // for (var )
          isVar = true;
          viaJsParserLexerError(() => p.lexer.next());
          const stmtOpts = pinned(ParseStatementOptions.default());
          const decls = pinned(p.parseAndDeclareDecls(AstSymbolKind.Hoisted, stmtOpts));
          declsPtr = vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(decls);
          init_ = pS(p, pinned(new Local(AstSKind.KVar, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), initLoc);
          break;
        }
        case T.TConst: {
          // for (const )
          viaJsParserLexerError(() => p.lexer.next());
          const stmtOpts = pinned(ParseStatementOptions.default());
          const decls = pinned(p.parseAndDeclareDecls(AstSymbolKind.Constant, stmtOpts));
          declsPtr = vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(decls);
          init_ = pS(p, pinned(new Local(AstSKind.KConst, decls.moved(), /* isExport */ false, LocalOrigin.Normal)), initLoc);
          break;
        }
        case T.TSemicolon:
          break;
        default: {
          // for (;)
          const stmtOpts = pinned(
            new ParseStatementOptions(
              /* tsDecorators */ null,
              LexicalDecl.AllowAll,
              StatementScope.Nested,
              /* isExport */ false,
              /* isUsingStatement */ false,
              /* isNameOptional */ false,
              /* isTypescriptDeclare */ false,
              /* isForLoopInit */ true,
              /* allowDirectivePrologue */ false,
            ),
          );
          const res = p.parseExprOrLetStmt(stmtOpts);
          const stmtOrExpr = res.stmtOrExpr;
          if (stmtOrExpr.kind === StmtOrExprKind.Stmt) {
            const stmt = stmtOrExpr.value;
            badLetRange = null;
            badAsyncRange = null;
            // Keep the "let"/"using" declarations visible to the for-in/for-of
            // checks below ("forbid_initializers"), like the "var"/"const" arms.
            declsPtr = res.decls;
            init_ = stmt;
          } else {
            const expr = stmtOrExpr.value;
            if (expr.data.kind !== AstExprDataKind.EIdentifier) badAsyncRange = null as Range | null;
            init_ = pS(p, pinned(new SExpr(expr, false)), initLoc);
          }
        }
      }
      // "in" expressions are allowed again
      p.allowIn = true;
      // Detect for-of loops
      if (p.lexer.isContextualKeyword(letters("of")) || isForAwait) {
        if (badLetRange !== null) {
          pLog(p).addRangeError(p.source, badLetRange, LET_MUST_BE);
          throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
        }
        if (badAsyncRange !== null) {
          const full = new Range(badAsyncRange.loc, (p.lexer.range().end() - badAsyncRange.loc) | 0);
          pLog(p).addRangeError(p.source, full, letters('For loop initializers cannot start with "async of"'));
          throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
        }
        if (isForAwait && !p.lexer.isContextualKeyword(letters("of"))) {
          if (init_ !== null) {
            viaJsParserLexerError(() => p.lexer.expectedString(letters('"of"')));
          } else {
            viaJsParserLexerError(() => p.lexer.unexpected());
            throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
          }
        }
        forbidInitializers(p, declsPtr, "of", false);
        viaJsParserLexerError(() => p.lexer.next());
        const value = p.parseExpr(Level.Comma);
        viaJsParserLexerError(() => p.lexer.expect(T.TCloseParen));
        const stmtOpts = pinned(ParseStatementOptions.default());
        const body = parseStmt(p, stmtOpts);
        return pS(p, pinned(new ForOf(/* isAwait */ isForAwait, init_!, value, body)), loc);
      }
      // Detect for-in loops
      if (p.lexer.token === T.TIn) {
        forbidInitializers(p, declsPtr, "in", isVar);
        viaJsParserLexerError(() => p.lexer.next());
        const value = p.parseExpr(Level.Lowest);
        viaJsParserLexerError(() => p.lexer.expect(T.TCloseParen));
        const stmtOpts = pinned(ParseStatementOptions.default());
        const body = parseStmt(p, stmtOpts);
        return pS(p, pinned(new ForIn(init_!, value, body)), loc);
      }
      // Only require "const" statement initializers when we know we're a normal for loop
      if (init_ !== null) {
        const data = init_.data;
        if (data.kind === AstStmtDataKind.SLocal) {
          const local = data.value;
          if (storeRefAsPtr<Pinned<Local>>(local)!.kind === AstSKind.KConst) requireInitializers(p, AstSKind.KConst, declsPtr);
        }
      }
      viaJsParserLexerError(() => p.lexer.expect(T.TSemicolon));
      if (p.lexer.token !== T.TSemicolon) test = p.parseExpr(Level.Lowest);
      viaJsParserLexerError(() => p.lexer.expect(T.TSemicolon));
      if (p.lexer.token !== T.TCloseParen) update = p.parseExpr(Level.Lowest);
      viaJsParserLexerError(() => p.lexer.expect(T.TCloseParen));
      const stmtOpts = pinned(ParseStatementOptions.default());
      const body = parseStmt(p, stmtOpts);
      return pS(p, pinned(new For(init_, test, update, body)), loc);
    };
    result = f();
  } catch (e) {
    if (!(e instanceof ThrownJsParserErrorError)) throw e;
    result = e;
  }
  popScope(p);
  if (result instanceof ThrownJsParserErrorError) throw result;
  return result;
}

function tBreak<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  given: Pinned<ParseStatementOptions>,
  loc: Loc,
): Stmt {
  viaJsParserLexerError(() => p.lexer.next());
  const name = p.parseLabelName();
  viaJsParserLexerError(() => p.lexer.expectOrInsertSemicolon());
  return pS(p, pinned(new Break(name)), loc);
}

function tContinue<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  given: Pinned<ParseStatementOptions>,
  loc: Loc,
): Stmt {
  viaJsParserLexerError(() => p.lexer.next());
  const name = p.parseLabelName();
  viaJsParserLexerError(() => p.lexer.expectOrInsertSemicolon());
  return pS(p, pinned(new Continue(name)), loc);
}

function tReturn<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  given: Pinned<ParseStatementOptions>,
  loc: Loc,
): Stmt {
  if (p.fnOrArrowDataParse.isReturnDisallowed)
    pLog(p).addRangeError(p.source, p.lexer.range(), letters("A return statement cannot be used here"));
  viaJsParserLexerError(() => p.lexer.next());
  let value: Expr | null = null;
  if (
    p.lexer.token !== T.TSemicolon &&
    !p.lexer.hasNewlineBefore &&
    (p.lexer.token as T) !== T.TCloseBrace &&
    (p.lexer.token as T) !== T.TEndOfFile
  )
    value = p.parseExpr(Level.Lowest);
  p.latestReturnHadSemicolon = p.lexer.token === T.TSemicolon;
  viaJsParserLexerError(() => p.lexer.expectOrInsertSemicolon());
  return pS(p, pinned(new Return(value)), loc);
}

function tThrow<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  given: Pinned<ParseStatementOptions>,
  loc: Loc,
): Stmt {
  viaJsParserLexerError(() => p.lexer.next());
  if (p.lexer.hasNewlineBefore) {
    pLog(p).addError(p.source, (loc + 5) | 0, letters('Unexpected newline after "throw"'));
    throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
  }
  const expr = p.parseExpr(Level.Lowest);
  viaJsParserLexerError(() => p.lexer.expectOrInsertSemicolon());
  return pS(p, pinned(new Throw(expr)), loc);
}

function tDebugger<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  given: Pinned<ParseStatementOptions>,
  loc: Loc,
): Stmt {
  "use cold";
  viaJsParserLexerError(() => p.lexer.next());
  viaJsParserLexerError(() => p.lexer.expectOrInsertSemicolon());
  return pS(p, new Debugger(), loc);
}

function tOpenBrace<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  given: Pinned<ParseStatementOptions>,
  loc: Loc,
): Stmt {
  "use noinline";
  pushScopeForParsePass(p, AstScopeKind.Block, loc);
  // Wrap the body in an inner closure so `popScope` runs once on
  // its `Result`, covering every `?` early-exit.
  let result: Stmt | ThrownJsParserErrorError;
  try {
    viaJsParserLexerError(() => p.lexer.next());
    const stmtOpts = pinned(ParseStatementOptions.default());
    const stmts = pinned(p.parseStmtsUpTo(T.TCloseBrace, stmtOpts));
    const closeBraceLoc = p.lexer.loc();
    viaJsParserLexerError(() => p.lexer.next());
    result = pS(p, pinned(new Block(stmts.all(), closeBraceLoc)), loc);
  } catch (e) {
    if (!(e instanceof ThrownJsParserErrorError)) throw e;
    result = e;
  }
  popScope(p);
  if (result instanceof ThrownJsParserErrorError) throw result;
  return result;
}

function tExport<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  opts: Pinned<ParseStatementOptions>,
  loc: Loc,
): Stmt {
  "use noinline";
  const previousExportKeyword = p.esmExportKeyword;
  switch (opts.scope) {
    case StatementScope.Module:
      p.esmExportKeyword = p.lexer.range();
      break;
    case StatementScope.Namespace:
      break;
    default:
      viaJsParserLexerError(() => p.lexer.unexpected());
      throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
  }
  viaJsParserLexerError(() => p.lexer.next());
  // TypeScript decorators only work on class declarations
  // "@decorator export class Foo {}"
  // "@decorator export abstract class Foo {}"
  // "@decorator export default class Foo {}"
  // "@decorator export default abstract class Foo {}"
  // "@decorator export declare class Foo {}"
  // "@decorator export declare abstract class Foo {}"
  if (
    opts.tsDecorators !== null &&
    p.lexer.token !== T.TClass &&
    (p.lexer.token as T) !== T.TDefault &&
    !p.lexer.isContextualKeyword(letters("abstract")) &&
    !p.lexer.isContextualKeyword(letters("declare"))
  ) {
    viaJsParserLexerError(() => p.lexer.expected(T.TClass));
  }
  switch (p.lexer.token as T) {
    case T.TClass:
    case T.TConst:
    case T.TFunction:
    case T.TVar:
    case T.TAt:
      opts.isExport = true;
      return parseStmt(p, opts);
    case T.TImport:
      // "export import foo = bar"
      if (p.typescript && (opts.scope as StatementScope) !== StatementScope.Nested) {
        opts.isExport = true;
        return parseStmt(p, opts);
      }
      viaJsParserLexerError(() => p.lexer.unexpected());
      throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
    case T.TEnum:
      if (!p.typescript) {
        viaJsParserLexerError(() => p.lexer.unexpected());
        throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
      }
      opts.isExport = true;
      return parseStmt(p, opts);
    case T.TIdentifier:
      if (p.lexer.isContextualKeyword(letters("let"))) {
        opts.isExport = true;
        return parseStmt(p, opts);
      }
      if (p.typescript) {
        if (p.lexer.isContextualKeyword(letters("as"))) {
          // "export as namespace ns;"
          viaJsParserLexerError(() => p.lexer.next());
          viaJsParserLexerError(() => p.lexer.expectContextualKeyword(letters("namespace")));
          viaJsParserLexerError(() => p.lexer.expect(T.TIdentifier));
          viaJsParserLexerError(() => p.lexer.expectOrInsertSemicolon());
          return pS(p, new TypeScript(), loc);
        }
      }
      if (p.lexer.isContextualKeyword(letters("async"))) {
        const asyncRange = p.lexer.range();
        viaJsParserLexerError(() => p.lexer.next());
        if (p.lexer.hasNewlineBefore) pLog(p).addRangeError(p.source, asyncRange, letters('Unexpected newline after "async"'));
        viaJsParserLexerError(() => p.lexer.expect(T.TFunction));
        opts.isExport = true;
        return p.parseFnStmt(asyncRange.loc, opts, asyncRange);
      }
      if (p.typescript) {
        const ident = forStr(p.lexer.identifier);
        if (ident !== null) {
          switch (ident as StmtIdentifier) {
            case StmtIdentifier.SType: {
              // "export type foo = ..."
              const typeRange = p.lexer.range();
              viaJsParserLexerError(() => p.lexer.next());
              // "export type\n{ foo }" and "export type\n* from 'bar'" are fine
              if ((p.lexer.hasNewlineBefore as boolean) && (p.lexer.token as T) !== T.TOpenBrace && (p.lexer.token as T) !== T.TAsterisk) {
                pLog(p).addErrorFmt<Pinned<Source> | null>(p.source, typeRange.end(), 'Unexpected newline after "type"');
                throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
              }
              const skipper = pinned(
                new ParseStatementOptions(
                  /* tsDecorators */ null,
                  LexicalDecl.Forbid,
                  opts.scope,
                  /* isExport */ true,
                  /* isUsingStatement */ false,
                  /* isNameOptional */ false,
                  /* isTypescriptDeclare */ false,
                  /* isForLoopInit */ false,
                  /* allowDirectivePrologue */ false,
                ),
              );
              p.skipTypeScriptTypeStmt(skipper);
              return pS(p, new TypeScript(), loc);
            }
            case StmtIdentifier.SNamespace:
            case StmtIdentifier.SAbstract:
            case StmtIdentifier.SModule:
            case StmtIdentifier.SInterface:
              // "export namespace Foo {}"
              // "export abstract class Foo {}"
              // "export module Foo {}"
              // "export interface Foo {}"
              opts.isExport = true;
              return parseStmt(p, opts);
            default:
              // "export declare class Foo {}"
              opts.isExport = true;
              opts.lexicalDecl = LexicalDecl.AllowAll;
              return parseStmt(p, opts);
          }
        }
      }
      viaJsParserLexerError(() => p.lexer.unexpected());
      throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
    case T.TDefault: {
      if (!opts.allowsEsmImportExport()) {
        viaJsParserLexerError(() => p.lexer.unexpected());
        throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
      }
      const defaultLoc = p.lexer.loc();
      viaJsParserLexerError(() => p.lexer.next());
      // TypeScript decorators only work on class declarations
      // "@decorator export default class Foo {}"
      // "@decorator export default abstract class Foo {}"
      if (opts.tsDecorators !== null && (p.lexer.token as T) !== T.TClass && !p.lexer.isContextualKeyword(letters("abstract"))) {
        viaJsParserLexerError(() => p.lexer.expected(T.TClass));
      }
      if (p.lexer.isContextualKeyword(letters("async"))) {
        const asyncRange = p.lexer.range();
        viaJsParserLexerError(() => p.lexer.next());
        if ((p.lexer.token as T) === T.TFunction && !p.lexer.hasNewlineBefore) {
          viaJsParserLexerError(() => p.lexer.next());
          const stmtOpts = pinned(
            new ParseStatementOptions(
              /* tsDecorators */ null,
              LexicalDecl.AllowAll,
              StatementScope.Nested,
              /* isExport */ false,
              /* isUsingStatement */ false,
              /* isNameOptional */ true,
              /* isTypescriptDeclare */ false,
              /* isForLoopInit */ false,
              /* allowDirectivePrologue */ false,
            ),
          );
          const stmt = p.parseFnStmt(asyncRange.loc, stmtOpts, asyncRange);
          if (stmt.data.kind === AstStmtDataKind.STypeScript) return stmt;
          const func = dataSFunction(stmt.data);
          let defaultName: LocRef;
          if (func !== null) {
            const name = storeRefAsPtr<Pinned<SFunction>>(func)!.func.name;
            if (name !== null) defaultName = new LocRef(name.loc, name.ref_);
            else defaultName = createDefaultName(p, defaultLoc);
          } else {
            defaultName = createDefaultName(p, defaultLoc);
          }
          const value: StmtOrExpr = { kind: StmtOrExprKind.Stmt, value: stmt };
          return pS(p, pinned(new ExportDefault(defaultName, value)), loc);
        }
        const defaultName = createDefaultName(p, loc);
        let expr = p.parseAsyncPrefixExpr(asyncRange, Level.Comma, EFlags.None);
        const ref = new Ref<Expr>(expr);
        try {
          parseSuffix(p, ref, Level.Comma, null, EFlags.None);
        } finally {
          expr = ref.value;
        }
        viaJsParserLexerError(() => p.lexer.expectOrInsertSemicolon());
        const value: StmtOrExpr = { kind: StmtOrExprKind.Expr, value: expr };
        return pS(p, pinned(new ExportDefault(defaultName, value)), loc);
      }
      if (p.lexer.token === T.TFunction || p.lexer.token === T.TClass || p.lexer.isContextualKeyword(letters("interface"))) {
        const old = opts.tsDecorators;
        opts.tsDecorators = null as DeferredTsDecorators | null;
        const opts2 = pinned(
          new ParseStatementOptions(
            /* tsDecorators */ old,
            LexicalDecl.AllowAll,
            StatementScope.Nested,
            /* isExport */ false,
            /* isUsingStatement */ false,
            /* isNameOptional */ true,
            /* isTypescriptDeclare */ false,
            /* isForLoopInit */ false,
            /* allowDirectivePrologue */ false,
          ),
        );
        const stmt = parseStmt(p, opts2);
        let defaultName: LocRef;
        block: {
          const data = stmt.data;
          switch (data.kind) {
            case AstStmtDataKind.STypeScript:
              // This was just a type annotation
              // This was just a type annotation
              return stmt;
            case AstStmtDataKind.SFunction: {
              const funcContainer = data.value;
              const name = storeRefAsPtr<Pinned<SFunction>>(funcContainer)!.func.name;
              if (name !== null) {
                defaultName = new LocRef(name.loc, name.ref_);
                break block;
              }
              break;
            }
            case AstStmtDataKind.SClass: {
              const class_ = data.value;
              const name = storeRefAsPtr<Pinned<Class>>(class_)!.class_.className;
              if (name !== null) {
                defaultName = new LocRef(name.loc, name.ref_);
                break block;
              }
              break;
            }
            default: {
              // "interface" turned out not to start an interface
              // declaration: the nested statement came back as an
              // expression statement ("export default interface = 2",
              // "export default interface => 1") or a labeled statement
              // ("export default interface: 0"). None of these can be a
              // default export value, so report a syntax error instead of
              // building an S.ExportDefault that the visit and print
              // passes don't support.
              const r = rangeOfIdentifier(p.source, stmt.loc);
              pLog(p).addRangeErrorFmt(p.source, r, `Unexpected "${asUtf8(p.source.textForRange(r))}"`);
              throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
            }
          }
          defaultName = createDefaultName(p, defaultLoc);
        }
        p.hasEsModuleSyntax = true;
        return pS(p, pinned(new ExportDefault(defaultName, { kind: StmtOrExprKind.Stmt, value: stmt })), loc);
      }
      const isIdentifier = p.lexer.token === T.TIdentifier;
      const name = p.lexer.identifier;
      const expr = p.parseExpr(Level.Comma);
      // Handle the default export of an abstract class in TypeScript
      const holds =
        p.typescript &&
        isIdentifier &&
        ((p.lexer.token as T) === T.TClass || opts.tsDecorators !== null) &&
        isText(name, "abstract") &&
        !p.lexer.hasNewlineBefore &&
        expr.data.kind === AstExprDataKind.EIdentifier;
      if (holds) {
        const old = opts.tsDecorators;
        opts.tsDecorators = null as DeferredTsDecorators | null;
        const stmtOpts = pinned(
          new ParseStatementOptions(
            /* tsDecorators */ old,
            LexicalDecl.Forbid,
            StatementScope.Nested,
            /* isExport */ false,
            /* isUsingStatement */ false,
            /* isNameOptional */ true,
            /* isTypescriptDeclare */ false,
            /* isForLoopInit */ false,
            /* allowDirectivePrologue */ false,
          ),
        );
        const stmt = p.parseClassStmt(p.lexer.loc(), stmtOpts);
        // Use the statement name if present, since it's a better name
        let defaultName: LocRef;
        block: {
          const data = stmt.data as AstStmtData;
          switch (data.kind) {
            case AstStmtDataKind.STypeScript:
              // This was just a type annotation
              return stmt;
            case AstStmtDataKind.SFunction: {
              const funcContainer = data.value;
              const name = storeRefAsPtr<Pinned<SFunction>>(funcContainer)!.func.name;
              if (name !== null) {
                defaultName = new LocRef(defaultLoc, name.ref_);
                break block;
              }
              break;
            }
            case AstStmtDataKind.SClass: {
              const class_ = data.value;
              const name = storeRefAsPtr<Pinned<Class>>(class_)!.class_.className;
              if (name !== null) {
                defaultName = new LocRef(name.loc, name.ref_);
                break block;
              }
              break;
            }
          }
          defaultName = createDefaultName(p, defaultLoc);
        }
        return pS(p, pinned(new ExportDefault(defaultName, { kind: StmtOrExprKind.Stmt, value: stmt })), loc);
      }
      // "@decorator export default abstract = 1"
      // "@decorator export default abstract \n class Foo {}"
      if (opts.tsDecorators !== null) {
        if (
          isIdentifier &&
          isText(name, "abstract") &&
          p.lexer.hasNewlineBefore &&
          (expr.data as AstExprData).kind === AstExprDataKind.EIdentifier
        ) {
          const r = rangeOfIdentifier(p.source, expr.loc);
          pLog(p).addRangeError(p.source, r, letters('Unexpected "abstract"'));
          throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
        }
        viaJsParserLexerError(() => p.lexer.expected(T.TClass));
      }
      viaJsParserLexerError(() => p.lexer.expectOrInsertSemicolon());
      // A function or class expression binds its name in its own scope, so that name
      // can't be the module's binding for the default export.
      const data = expr.data as AstExprData;
      let defaultName: LocRef;
      if (data.kind === AstExprDataKind.EIdentifier) {
        const ident = data.value;
        // Not a symbol yet. The visit pass makes the default name for an identifier.
        defaultName = new LocRef(defaultLoc, ident);
      } else {
        defaultName = createDefaultName(p, defaultLoc);
      }
      return pS(p, pinned(new ExportDefault(defaultName, { kind: StmtOrExprKind.Expr, value: expr })), loc);
    }
    case T.TAsterisk: {
      if (!opts.allowsEsmImportExport()) {
        viaJsParserLexerError(() => p.lexer.unexpected());
        throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
      }
      viaJsParserLexerError(() => p.lexer.next());
      // Both arms below assign exactly once before any read.
      let alias: ExportStarAlias | null = null;
      let namespaceRef: u64;
      let path: ParsedPath;
      if (p.lexer.isContextualKeyword(letters("as"))) {
        // "export * as ns from 'path'"
        viaJsParserLexerError(() => p.lexer.next());
        const name = p.parseClauseAlias(letters("export"));
        namespaceRef = storeNameInRef(p, name);
        alias = new ExportStarAlias(p.lexer.loc(), name);
        viaJsParserLexerError(() => p.lexer.next());
        viaJsParserLexerError(() => p.lexer.expectContextualKeyword(letters("from")));
        path = p.parsePath();
      } else {
        // "export * from 'path'"
        viaJsParserLexerError(() => p.lexer.expectContextualKeyword(letters("from")));
        path = p.parsePath();
        const name = exportStarName(path.text);
        namespaceRef = storeNameInRef(p, name);
      }
      // TODO: import assertions
      // path.assertions
      const importRecordIndex = addImportRecord(p, ImportKind.Stmt, path.loc, path.text);
      if (path.isMacro) pLog(p).addError<Bytes>(p.source, path.loc, letters('An "export * from" statement cannot import a macro'));
      else if (path.importTag !== Tag.None) pLog(p).addError(p.source, loc, BYTES_AN_EXPORT_FROM_STATEMENT_C_2);
      if (p.scanOnly && p.typescript) {
        // In the scan pass, we need _some_ way of knowing *not* to mark as unused
        const ref = new Ref<ImportRecordList>(p.importRecords);
        const result = importRecordListItemsMut(ref);
        p.importRecords = ref.value;
        result[importRecordIndex].flags = (result[importRecordIndex].flags | FLAGS_CALLS_RUNTIME_RE_EXPORT_FN) >>> 0;
      }
      viaJsParserLexerError(() => p.lexer.expectOrInsertSemicolon());
      p.hasEsModuleSyntax = true;
      return pS(p, pinned(new ExportStar(namespaceRef, alias, importRecordIndex)), loc);
    }
    case T.TOpenBrace: {
      if (!opts.allowsEsmImportExport()) {
        viaJsParserLexerError(() => p.lexer.unexpected());
        throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
      }
      const exportClause = p.parseExportClause();
      if (p.lexer.isContextualKeyword(letters("from"))) {
        viaJsParserLexerError(() => p.lexer.expectContextualKeyword(letters("from")));
        const parsedPath = p.parsePath();
        viaJsParserLexerError(() => p.lexer.expectOrInsertSemicolon());
        if (p.typescript) {
          // export {type Foo} from 'bar';
          // ->
          // nothing
          // https://www.typescriptlang.org/play?useDefineForClassFields=true&esModuleInterop=false&declaration=false&target=99&isolatedModules=false&ts=4.5.4#code/KYDwDg9gTgLgBDAnmYcDeAxCEC+cBmUEAtnAOQBGAhlGQNwBQQA
          if (exportClause.clauses.length === 0 && exportClause.hadTypeOnlyExports) return pS(p, new TypeScript(), loc);
        }
        if (parsedPath.isMacro) pLog(p).addError<Bytes>(p.source, loc, letters('An "export {...} from" statement cannot import a macro'));
        else if (parsedPath.importTag !== Tag.None) pLog(p).addError(p.source, loc, BYTES_AN_EXPORT_FROM_STATEME_2);
        const importRecordIndex = addImportRecord(p, ImportKind.Stmt, parsedPath.loc, parsedPath.text);
        const pathName = PathName.init(parsedPath.text);
        const buf = pinned(new Buf());
        const formatter = new Formatter();
        fmtIdentifier(pathName.nonUniqueNameStringBase()).fmt(formatter);
        buf.addShort(0x5f74726f706d69n, 7);
        buf.addText(formatter.text);
        const namespaceRef = storeNameInRef(p, allocSliceCopy2(buf.bytes()));
        if (p.scanOnly && p.typescript) {
          // In the scan pass, we need _some_ way of knowing *not* to mark as unused
          const ref = new Ref<ImportRecordList>(p.importRecords);
          const result = importRecordListItemsMut(ref);
          p.importRecords = ref.value;
          result[importRecordIndex].flags = (result[importRecordIndex].flags | FLAGS_CALLS_RUNTIME_RE_EXPORT_FN) >>> 0;
        }
        currentScopeMut(p).isAfterConstLocalPrefix = true;
        p.hasEsModuleSyntax = true;
        return pS(
          p,
          pinned(
            new ExportFrom(
              /* items */ storeSliceFromPinned(exportClause.clauses),
              namespaceRef,
              importRecordIndex,
              exportClause.isSingleLine,
            ),
          ),
          loc,
        );
      }
      viaJsParserLexerError(() => p.lexer.expectOrInsertSemicolon());
      if (p.typescript) {
        // export {type Foo};
        // ->
        // nothing
        // https://www.typescriptlang.org/play?useDefineForClassFields=true&esModuleInterop=false&declaration=false&target=99&isolatedModules=false&ts=4.5.4#code/KYDwDg9gTgLgBDAnmYcDeAxCEC+cBmUEAtnAOQBGAhlGQNwBQQA
        if (exportClause.clauses.length === 0 && exportClause.hadTypeOnlyExports) return pS(p, new TypeScript(), loc);
      }
      p.hasEsModuleSyntax = true;
      return pS(p, pinned(new ExportClause(storeSliceFromPinned(exportClause.clauses), exportClause.isSingleLine)), loc);
    }
    case T.TEquals:
      // "export = value;"
      // This wasn't an ESM export statement after all
      p.esmExportKeyword = previousExportKeyword;
      if (p.typescript) {
        viaJsParserLexerError(() => p.lexer.next());
        const value = p.parseExpr(Level.Lowest);
        viaJsParserLexerError(() => p.lexer.expectOrInsertSemicolon());
        return pS(p, pinned(new ExportEquals(value)), loc);
      }
      viaJsParserLexerError(() => p.lexer.unexpected());
      throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
    default:
      viaJsParserLexerError(() => p.lexer.unexpected());
      throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
  }
}

function tImport<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  opts: Pinned<ParseStatementOptions>,
  loc: Loc,
): Stmt {
  "use noinline";
  const previousImportKeyword = p.esmImportKeyword;
  p.esmImportKeyword = p.lexer.range();
  viaJsParserLexerError(() => p.lexer.next());
  let stmt: Pinned<Import> = new Import(
    /* namespaceRef */ REF_NONE,
    /* defaultName */ null,
    /* items */ [],
    /* starNameLoc */ LOC_EMPTY,
    /* importRecordIndex */ 0xffffffff,
    /* isSingleLine */ false,
    /* phaseDefer */ false,
  );
  let wasOriginallyBareImport: boolean = false;
  // "export import foo = bar"
  if ((opts.isExport || (statementScopeIsNamespace(opts.scope) && !opts.isTypescriptDeclare)) && p.lexer.token !== T.TIdentifier) {
    viaJsParserLexerError(() => p.lexer.expected(T.TIdentifier));
  }
  switch (p.lexer.token as T) {
    case T.TOpenParen:
    case T.TDot: {
      // "import('path')"
      // "import.meta"
      // this wasn't an esm import statement after all
      p.esmImportKeyword = previousImportKeyword;
      let expr = p.parseImportExpr(loc, Level.Lowest);
      const ref = new Ref<Expr>(expr);
      try {
        parseSuffix(p, ref, Level.Lowest, null, EFlags.None);
      } finally {
        expr = ref.value;
      }
      viaJsParserLexerError(() => p.lexer.expectOrInsertSemicolon());
      return pS(p, pinned(new SExpr(expr, false)), loc);
    }
    case T.TStringLiteral:
    case T.TNoSubstitutionTemplateLiteral:
      // "import 'path'"
      if (!opts.allowsEsmImportExport()) {
        viaJsParserLexerError(() => p.lexer.unexpected());
        throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
      }
      wasOriginallyBareImport = true;
      break;
    case T.TAsterisk: {
      // "import * as ns from 'path'"
      if (!opts.allowsEsmImportExport()) {
        viaJsParserLexerError(() => p.lexer.unexpected());
        throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
      }
      viaJsParserLexerError(() => p.lexer.next());
      viaJsParserLexerError(() => p.lexer.expectContextualKeyword(letters("as")));
      const namespaceRef = storeNameInRef(p, p.lexer.identifier);
      const starNameLoc = p.lexer.loc();
      stmt = new Import(
        namespaceRef,
        /* defaultName */ null,
        /* items */ [],
        starNameLoc,
        /* importRecordIndex */ 0xffffffff,
        /* isSingleLine */ false,
        /* phaseDefer */ false,
      );
      viaJsParserLexerError(() => p.lexer.expect(T.TIdentifier));
      viaJsParserLexerError(() => p.lexer.expectContextualKeyword(letters("from")));
      break;
    }
    case T.TOpenBrace: {
      // "import {item1, item2} from 'path'"
      if (!opts.allowsEsmImportExport()) {
        viaJsParserLexerError(() => p.lexer.unexpected());
        throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
      }
      const importClause = p.parseImportClause();
      if (p.typescript) {
        if (importClause.hadTypeOnlyImports && importClause.items.length === 0) {
          viaJsParserLexerError(() => p.lexer.expectContextualKeyword(letters("from")));
          p.parsePath();
          viaJsParserLexerError(() => p.lexer.expectOrInsertSemicolon());
          return pS(p, new TypeScript(), loc);
        }
      }
      stmt = new Import(
        /* namespaceRef */ REF_NONE,
        /* defaultName */ null,
        storeSliceFromPinned(importClause.items),
        /* starNameLoc */ LOC_EMPTY,
        /* importRecordIndex */ 0xffffffff,
        importClause.isSingleLine,
        /* phaseDefer */ false,
      );
      viaJsParserLexerError(() => p.lexer.expectContextualKeyword(letters("from")));
      break;
    }
    case T.TIdentifier: {
      // "import defaultItem from 'path'"
      // "import foo = bar"
      if (opts.scope === StatementScope.Nested) {
        viaJsParserLexerError(() => p.lexer.unexpected());
        throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
      }
      const defaultName = p.lexer.identifier;
      const defaultNameRaw = p.lexer.raw();
      const defaultName2 = new LocRef(p.lexer.loc(), storeNameInRef(p, defaultName));
      stmt = new Import(
        /* namespaceRef */ REF_NONE,
        defaultName2,
        /* items */ [],
        /* starNameLoc */ LOC_EMPTY,
        /* importRecordIndex */ 0xffffffff,
        /* isSingleLine */ false,
        /* phaseDefer */ false,
      );
      viaJsParserLexerError(() => p.lexer.next());
      // "import defer * as ns from 'path'"
      //
      // https://tc39.es/proposal-defer-import-eval/
      //
      // `defer` is only a phase keyword when followed by `*`; in
      // every other position (`import defer from 'x'`,
      // `import defer, {x} from 'y'`) it is an ordinary default
      // binding named `defer`. Compare the raw token so
      // `def\u0065r` is not treated as the phase keyword.
      //
      // `opts.isExport` rules out `export import defer * as ...`
      // (only reachable via the TypeScript `export import foo = bar`
      // re-entry) so it falls through to the import-equals handler
      // and errors there.
      if (isText(defaultNameRaw, "defer") && (p.lexer.token as T) === T.TAsterisk && !opts.isExport) {
        // Same scope restriction as `import * as ns from 'path'`:
        // ESM import declarations are only valid at module scope
        // (or inside a TypeScript `declare namespace`).
        if (!opts.allowsEsmImportExport()) {
          viaJsParserLexerError(() => p.lexer.unexpected());
          throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
        }
        viaJsParserLexerError(() => p.lexer.next());
        viaJsParserLexerError(() => p.lexer.expectContextualKeyword(letters("as")));
        const namespaceRef = storeNameInRef(p, p.lexer.identifier);
        const starNameLoc = p.lexer.loc();
        stmt = new Import(
          namespaceRef,
          /* defaultName */ null,
          /* items */ [],
          starNameLoc,
          /* importRecordIndex */ 0xffffffff,
          /* isSingleLine */ false,
          /* phaseDefer */ true,
        );
        viaJsParserLexerError(() => p.lexer.expect(T.TIdentifier));
        viaJsParserLexerError(() => p.lexer.expectContextualKeyword(letters("from")));
        const path = p.parsePath();
        viaJsParserLexerError(() => p.lexer.expectOrInsertSemicolon());
        return processImportStatement(p, stmt, path, loc, false);
      }
      if (p.typescript) {
        // Skip over type-only imports
        if (isText(defaultName, "type")) {
          switch (p.lexer.token) {
            case T.TIdentifier: {
              // A name of "from" is left to the code below when this is
              // "import type from 'bar';" (a value import named "type"), or
              // when only "import foo = bar" is valid here and the guard
              // below has to reject everything but "import type from = bar".
              const importEqualsOnly = opts.isExport || (statementScopeIsNamespace(opts.scope) && !opts.isTypescriptDeclare);
              const leaveFrom =
                isText(p.lexer.identifier, "from") &&
                p.nextTokenMatches(p2 => {
                  if (importEqualsOnly) return p2.lexer.token !== T.TEquals;
                  const token = p2.lexer.token as T;
                  if (token === T.TStringLiteral || token === T.TNoSubstitutionTemplateLiteral) return true;
                  return false;
                });
              if (!leaveFrom) {
                const name = p.lexer.identifier;
                const nameLoc = p.lexer.loc();
                viaJsParserLexerError(() => p.lexer.next());
                if ((p.lexer.token as T) === T.TEquals) {
                  // "import type foo = require('bar');" (foo may be "from")
                  opts.isTypescriptDeclare = true;
                  return parseTypeScriptImportEqualsStmt(p, loc, opts, nameLoc, name);
                }
                // "import type foo from 'bar';" (foo may be "from")
                viaJsParserLexerError(() => p.lexer.expectContextualKeyword(letters("from")));
                p.parsePath();
                viaJsParserLexerError(() => p.lexer.expectOrInsertSemicolon());
                return pS(p, new TypeScript(), loc);
              }
              break;
            }
            case T.TAsterisk:
              // "import type * as foo from 'bar';"
              viaJsParserLexerError(() => p.lexer.next());
              viaJsParserLexerError(() => p.lexer.expectContextualKeyword(letters("as")));
              viaJsParserLexerError(() => p.lexer.expect(T.TIdentifier));
              viaJsParserLexerError(() => p.lexer.expectContextualKeyword(letters("from")));
              p.parsePath();
              viaJsParserLexerError(() => p.lexer.expectOrInsertSemicolon());
              return pS(p, new TypeScript(), loc);
            case T.TOpenBrace:
              // "import type {foo} from 'bar';"
              p.parseImportClause();
              viaJsParserLexerError(() => p.lexer.expectContextualKeyword(letters("from")));
              p.parsePath();
              viaJsParserLexerError(() => p.lexer.expectOrInsertSemicolon());
              return pS(p, new TypeScript(), loc);
          }
        }
        // Parse TypeScript import assignment statements
        if ((p.lexer.token as T) === T.TEquals || opts.isExport || (statementScopeIsNamespace(opts.scope) && !opts.isTypescriptDeclare)) {
          // This wasn't an ESM import statement after all;
          p.esmImportKeyword = previousImportKeyword;
          return parseTypeScriptImportEqualsStmt(p, loc, opts, LOC_EMPTY, defaultName);
        }
      }
      if ((p.lexer.token as T) === T.TComma) {
        viaJsParserLexerError(() => p.lexer.next());
        const token = p.lexer.token as T;
        if (token === T.TAsterisk) {
          // "import defaultItem, * as ns from 'path'"
          viaJsParserLexerError(() => p.lexer.next());
          viaJsParserLexerError(() => p.lexer.expectContextualKeyword(letters("as")));
          stmt.namespaceRef = storeNameInRef(p, p.lexer.identifier);
          stmt.starNameLoc = p.lexer.loc();
          viaJsParserLexerError(() => p.lexer.expect(T.TIdentifier));
        } else if (token === T.TOpenBrace) {
          // "import defaultItem, {item1, item2} from 'path'"
          const importClause = p.parseImportClause();
          stmt.items = storeSliceFromPinned(importClause.items);
          stmt.isSingleLine = importClause.isSingleLine;
        } else {
          viaJsParserLexerError(() => p.lexer.unexpected());
          throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
        }
      }
      viaJsParserLexerError(() => p.lexer.expectContextualKeyword(letters("from")));
      break;
    }
    default:
      viaJsParserLexerError(() => p.lexer.unexpected());
      throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
  }
  const path = p.parsePath();
  viaJsParserLexerError(() => p.lexer.expectOrInsertSemicolon());
  return processImportStatement(p, stmt, path, loc, wasOriginallyBareImport);
}

/**
 * Out-of-line tail for the (uncommon) `label: stmt` form reached from
 * `parseStmtFallthrough`. Keeping the nested `ParseStatementOptions` and the
 * recursive `parseStmt` call here keeps `parseStmtFallthrough`'s frame small.
 */
function parseLabeledStmt<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  opts: Pinned<ParseStatementOptions>,
  loc: Loc,
  labelLoc: Loc,
  labelRef: AstRef,
): Stmt {
  "use cold";
  pushScopeForParsePass(p, AstScopeKind.Label, loc);
  // Pop after parsing the labeled body; done explicitly so we can keep
  // `p` exclusively borrowed.
  // Parse a labeled statement
  viaJsParserLexerError(() => p.lexer.next());
  const name = new LocRef(labelLoc, labelRef);
  const nestedOpts = pinned(ParseStatementOptions.default());
  const lexicalDecl = opts.lexicalDecl;
  if (lexicalDecl === LexicalDecl.AllowAll || lexicalDecl === LexicalDecl.AllowFnInsideLabel)
    nestedOpts.lexicalDecl = LexicalDecl.AllowFnInsideLabel as LexicalDecl;
  const stmtResult = caught(() => parseStmt(p, nestedOpts), ThrownJsParserErrorError);
  popScope(p);
  if (stmtResult instanceof ThrownJsParserErrorError) throw stmtResult;
  return pS(p, pinned(new Label(name, stmtResult)), loc);
}

function parseStmtFallthrough<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  opts: Pinned<ParseStatementOptions>,
  loc: Loc,
): Stmt {
  const isIdentifier = p.lexer.token === T.TIdentifier;
  const name = p.lexer.identifier;
  let expr: Expr;
  // Parse either an async function, an async expression, or a normal expression.
  // Every branch below either assigns `expr` or `return`s.
  if (isIdentifier && isText(p.lexer.raw(), "async")) {
    const asyncRange = p.lexer.range();
    viaJsParserLexerError(() => p.lexer.next());
    if (p.lexer.token === T.TFunction && !p.lexer.hasNewlineBefore) {
      viaJsParserLexerError(() => p.lexer.next());
      return p.parseFnStmt(asyncRange.loc, opts, asyncRange);
    }
    expr = p.parseAsyncPrefixExpr(asyncRange, Level.Lowest, EFlags.None);
    const ref = new Ref<Expr>(expr);
    try {
      parseSuffix(p, ref, Level.Lowest, null, EFlags.None);
    } finally {
      expr = ref.value;
    }
  } else {
    const exprOrLet = p.parseExprOrLetStmt(opts);
    const stmtOrExpr = exprOrLet.stmtOrExpr;
    if (stmtOrExpr.kind === StmtOrExprKind.Stmt) {
      const stmt = stmtOrExpr.value;
      viaJsParserLexerError(() => p.lexer.expectOrInsertSemicolon());
      return stmt;
    }
    expr = stmtOrExpr.value;
  }
  if (isIdentifier) {
    const data = expr.data;
    if (data.kind === AstExprDataKind.EIdentifier) {
      const ident = data.value;
      if (p.lexer.token === T.TColon && !opts.hasDecorators()) return parseLabeledStmt(p, opts, loc, expr.loc, ident);
      if (p.typescript) {
        const tsStmt = typescriptStmtKeywordFromBytes(name);
        if (tsStmt !== null) {
          // Hand the cold TS-keyword statement forms (`type`/`interface`/`namespace`/
          // `module`/`abstract`/`global`/`declare`) to an out-of-line helper so the
          // common `SExpr` fall-through keeps a small stack frame.
          const stmt = parseStmtFallthroughTsKeyword(p, opts, loc, tsStmt);
          if (stmt !== null) return stmt;
        }
      }
    }
  }
  // Output.print("\n\nmVALUE {s}:{s}\n", .{ expr, name });
  viaJsParserLexerError(() => p.lexer.expectOrInsertSemicolon());
  return pS(p, pinned(new SExpr(expr, false)), loc);
}

/**
 * Cold TS-only statement keywords reached from `parseStmtFallthrough` once the
 * leading identifier has been recognised as one of the contextual statement keywords.
 * Returns `Some(stmt)` when the keyword form was consumed; `null` means the caller
 * should fall through to treating the already-parsed expression as an `SExpr`.
 */
function parseStmtFallthroughTsKeyword<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  p: P<TYPESCRIPT, SCAN_ONLY>,
  opts: Pinned<ParseStatementOptions>,
  loc: Loc,
  tsStmt: TypescriptStmtKeyword,
): Stmt | null {
  "use cold";
  switch (tsStmt) {
    case TypescriptStmtKeyword.TsStmtType:
      if (p.lexer.token === T.TIdentifier && !p.lexer.hasNewlineBefore) {
        // "type Foo = any"
        const stmtOpts = pinned(
          new ParseStatementOptions(
            /* tsDecorators */ null,
            LexicalDecl.Forbid,
            opts.scope,
            /* isExport */ false,
            /* isUsingStatement */ false,
            /* isNameOptional */ false,
            /* isTypescriptDeclare */ false,
            /* isForLoopInit */ false,
            /* allowDirectivePrologue */ false,
          ),
        );
        p.skipTypeScriptTypeStmt(stmtOpts);
        return pS(p, new TypeScript(), loc);
      }
      break;
    case TypescriptStmtKeyword.TsStmtNamespace:
    case TypescriptStmtKeyword.TsStmtModule:
      // "namespace Foo {}"
      // "module Foo {}"
      // "declare module 'fs' {}"
      // "declare module 'fs';"
      if (
        !p.lexer.hasNewlineBefore &&
        opts.scope !== StatementScope.Nested &&
        (p.lexer.token === T.TIdentifier || (p.lexer.token === T.TStringLiteral && opts.isTypescriptDeclare))
      )
        return parseTypeScriptNamespaceStmt(p, loc, opts);
      break;
    case TypescriptStmtKeyword.TsStmtInterface:
      // "interface Foo {}"
      // "export default interface Foo {}"
      // "export default interface \n Foo {}"
      if (!p.lexer.hasNewlineBefore || opts.isNameOptional) {
        const stmtOpts = pinned(
          new ParseStatementOptions(
            /* tsDecorators */ null,
            LexicalDecl.Forbid,
            opts.scope,
            /* isExport */ false,
            /* isUsingStatement */ false,
            /* isNameOptional */ false,
            /* isTypescriptDeclare */ false,
            /* isForLoopInit */ false,
            /* allowDirectivePrologue */ false,
          ),
        );
        p.skipTypeScriptInterfaceStmt(stmtOpts);
        return pS(p, new TypeScript(), loc);
      }
      // "interface \n Foo {}"
      // "export interface \n Foo {}"
      if (opts.isExport) {
        const r = rangeOfIdentifier(p.source, loc);
        pLog(p).addRangeError(p.source, r, letters('Unexpected "interface"'));
        throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
      }
      break;
    case TypescriptStmtKeyword.TsStmtAbstract:
      if (!p.lexer.hasNewlineBefore && (p.lexer.token === T.TClass || opts.tsDecorators !== null))
        return p.parseClassStmt(p.lexer.loc(), opts);
      if (opts.tsDecorators !== null) {
        const r = rangeOfIdentifier(p.source, loc);
        pLog(p).addRangeError(p.source, r, letters('Unexpected "abstract"'));
        throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
      }
      break;
    case TypescriptStmtKeyword.TsStmtGlobal:
      // "declare module 'fs' { global { namespace NodeJS {} } }"
      if (statementScopeIsNamespace(opts.scope) && opts.isTypescriptDeclare && p.lexer.token === T.TOpenBrace) {
        viaJsParserLexerError(() => p.lexer.next());
        opts.tsDecorators = null as DeferredTsDecorators | null;
        pinned(p.parseStmtsUpTo(T.TCloseBrace, opts));
        viaJsParserLexerError(() => p.lexer.next());
        return pS(p, new TypeScript(), loc);
      }
      break;
    default: {
      if (p.lexer.hasNewlineBefore) {
        if (opts.tsDecorators !== null) {
          const r = rangeOfIdentifier(p.source, loc);
          pLog(p).addRangeError(p.source, r, letters('Unexpected "declare"'));
          throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
        }
        return null;
      }
      opts.lexicalDecl = LexicalDecl.AllowAll;
      opts.isTypescriptDeclare = true;
      // "@decorator declare class Foo {}"
      // "@decorator declare abstract class Foo {}"
      if (opts.tsDecorators !== null && p.lexer.token !== T.TClass && !p.lexer.isContextualKeyword(letters("abstract"))) {
        viaJsParserLexerError(() => p.lexer.expected(T.TClass));
      }
      // "declare global { ... }"
      if (p.lexer.isContextualKeyword(letters("global"))) {
        viaJsParserLexerError(() => p.lexer.next());
        viaJsParserLexerError(() => p.lexer.expect(T.TOpenBrace));
        const scopeIndex = p.scopesInOrder.length;
        // The decorators belong to this statement, not to the statements in its body.
        opts.tsDecorators = null as DeferredTsDecorators | null;
        pinned(p.parseStmtsUpTo(T.TCloseBrace, opts));
        viaJsParserLexerError(() => p.lexer.next());
        // The statements inside are dropped, so discard any scopes they
        // recorded or the visit pass will hit a scope order mismatch.
        discardScopesUpTo(p, scopeIndex);
        return pS(p, new TypeScript(), loc);
      }
      // "declare const x: any"
      const afterDeclareRange = p.lexer.range();
      const scopeIndex = p.scopesInOrder.length;
      const stmt = parseStmt(p, opts);
      // Anything unexpected is a syntax error ("declare foo", "declare type \n Foo").
      // esbuild rewinds its lexer here; we point at the range captured above instead.
      const data = stmt.data;
      if (!(data.kind === AstStmtDataKind.STypeScript || data.kind === AstStmtDataKind.SLocal || data.kind === AstStmtDataKind.SEmpty)) {
        pLog(p).addRangeErrorFmt(p.source, afterDeclareRange, `Unexpected ${displayed(quote(p.source.textForRange(afterDeclareRange)))}`);
        throw new ThrownJsParserErrorError({ kind: ErrorKind.SyntaxError });
      }
      const decs = opts.tsDecorators;
      if (decs !== null) {
        discardScopesUpTo(p, decs.scopeIndex);
      } else {
        // The statement is dropped below (or reduced to just its bindings
        // for "export declare var" inside a namespace), so discard any
        // scopes it recorded or the visit pass will hit a scope order
        // mismatch (e.g. "declare foo: bar" parses a labeled statement
        // that records a Label scope).
        discardScopesUpTo(p, scopeIndex);
      }
      // Unlike almost all uses of "declare", statements that use
      // "export declare" with "var/let/const" inside a namespace affect
      // code generation. They cause any declared bindings to be
      // considered exports of the namespace. Identifier references to
      // those names must be converted into property accesses off the
      // namespace object:
      //
      //   namespace ns {
      //     export declare const x
      //     export function y() { return x }
      //   }
      //
      //   (ns as any).x = 1
      //   console.log(ns.y())
      //
      // In this example, "return x" must be replaced with "return ns.x".
      // This is handled by replacing each "export declare" statement
      // inside a namespace with an "export var" statement containing all
      // of the declared bindings. That "export var" statement will later
      // cause identifiers to be transformed into property accesses.
      if (statementScopeIsNamespace(opts.scope) && opts.isExport) {
        let decls: Pinned<Vec<Pinned<Decl>>> = astAllocVec<Pinned<Decl>>();
        const data = stmt.data;
        if (data.kind === AstStmtDataKind.SLocal) {
          const local = data.value;
          const decls2 = pinned(roomy<Pinned<Decl>>(vecLenU32(storeRefAsPtr<Pinned<Local>>(local)!.decls)));
          for (const decl of vecSlice<Vec<Pinned<Decl>>, Pinned<Decl>>(storeRefAsPtr<Pinned<Local>>(local)!.decls)) {
            extractDeclsForBinding(decl.binding, decls2);
          }
          decls = decls2;
        }
        if (vecLenU32(decls) > 0)
          return pS(p, pinned(new Local(AstSKind.KVar, decls.moved(), /* isExport */ true, LocalOrigin.Normal)), loc);
      }
      return pS(p, new TypeScript(), loc);
    }
  }
  return null;
}

export function parseStmt<TYPESCRIPT extends boolean, SCAN_ONLY extends boolean>(
  self: P<TYPESCRIPT, SCAN_ONLY>,
  opts: Pinned<ParseStatementOptions>,
): Stmt {
  if (!isSafeToRecurse(self.stackCheck) || isParsingGivenUp()) {
    // Sentinel error; mapped to a "Maximum call stack size exceeded"
    // syntax error at the catch site in parse_entry.rs.
    throw new ThrownJsParserErrorError({ kind: ErrorKind.StackOverflow });
  }
  const loc = self.lexer.loc();
  switch (self.lexer.token) {
    case T.TSemicolon:
      return tSemicolon(self);
    case T.TAt:
      return tAt(self, opts);
    case T.TExport:
      return tExport(self, opts, loc);
    case T.TFunction:
      return tFunction(self, opts, loc);
    case T.TEnum:
      return tEnum(self, opts, loc);
    case T.TClass:
      return tClass(self, opts, loc);
    case T.TVar:
      return tVar(self, opts, loc);
    case T.TConst:
      return tConst(self, opts, loc);
    case T.TIf:
      return tIf(self, opts, loc);
    case T.TDo:
      return tDo(self, opts, loc);
    case T.TWhile:
      return tWhile(self, opts, loc);
    case T.TWith:
      return tWith(self, opts, loc);
    case T.TSwitch:
      return tSwitch(self, opts, loc);
    case T.TTry:
      return tTry(self, opts, loc);
    case T.TFor:
      return tFor(self, opts, loc);
    case T.TImport:
      return tImport(self, opts, loc);
    case T.TBreak:
      return tBreak(self, opts, loc);
    case T.TContinue:
      return tContinue(self, opts, loc);
    case T.TReturn:
      return tReturn(self, opts, loc);
    case T.TThrow:
      return tThrow(self, opts, loc);
    case T.TDebugger:
      return tDebugger(self, opts, loc);
    case T.TOpenBrace:
      return tOpenBrace(self, opts, loc);
    default:
      return parseStmtFallthrough(self, opts, loc);
  }
}
