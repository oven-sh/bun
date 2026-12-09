import { fixedOf } from "dough";
import { bytesOf, isText } from "../rust/bytes.ts";
import { Failure, ThrownFailure, hasStack } from "./base/failure.ts";
import { quoted } from "./base/quoting.ts";
import { T, TypescriptStmtKeyword, typescriptStmtKeywordFromBytes } from "./ast-lexer-tables.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import { Level } from "./ast-op.ts";
import { LocalKind, LocalOrigin, SExpr, SLocal } from "./ast-s.ts";
import { parseSuffix } from "./parse-suffix-2.ts";
import { parseFnStmt } from "./parse-fn.ts";
import { Decl } from "./ast-g.ts";
import { skipTypeScriptInterfaceStmt, skipTypeScriptTypeStmt } from "./parse-skip-typescript-3.ts";
import type { Loc } from "./ast.ts";
import { parseTypeScriptNamespaceStmt } from "./parse-typescript.ts";
import { EFlags, Expr, ExprTag } from "./ast-expr.ts";
import {
  tAt,
  tBreak,
  tClass,
  tConst,
  tContinue,
  tDebugger,
  tDo,
  tEnum,
  tFor,
  tFunction,
  tIf,
  tOpenBrace,
  tReturn,
  tSemicolon,
  tSwitch,
  tThrow,
  tTry,
  tVar,
  tWhile,
  tWith,
} from "./parse-stmt.ts";
import { parseLabeledStmt, tExport, tImport } from "./parse-stmt-2.ts";
import { loc } from "./parser-lexer.ts";
import { expect, expectOrInsertSemicolon } from "./parser-lexer-2.ts";
import { expected, isContextualKeyword, next, raw } from "./parser-lexer-3.ts";
import { range } from "./parser-lexer-4.ts";
import { rangeOfIdentifier503 } from "./parser-lexer-5.ts";
import { LexicalDecl, ParseStatementOptions, StatementScope, lexicalDeclDefault, statementScopeIsNamespace } from "./parser-parser-2.ts";
import { parseClassStmt, parseExprOrLetStmt } from "./parser-parse.ts";
import { parseAsyncPrefixExpr, parseStmtsUpTo } from "./parser-parse-2.ts";
import { P } from "./parser-p.ts";
import { discardScopesUpTo } from "./parser-p-7.ts";
import { extractDeclsForBinding } from "./parser-p-11.ts";
import { StmtOrExprKind } from "./ast-nodes.ts";
import { NO_DECLS } from "./tables.ts";

const BYTES_ABSTRACT = bytesOf("abstract");
const BYTES_GLOBAL = bytesOf("global");

function parseStmtFallthrough(p: P, opts: ParseStatementOptions, loc: Loc): Stmt {
  const isIdentifier = p.lexer.is(T.TIdentifier);
  const name = p.lexer.identifier;
  // Parse either an async function, an async expression, or a normal expression.
  // Every branch below either assigns `expr` or `return`s.
  let expr: Expr;
  if (isIdentifier && isText(raw(p.lexer), "async")) {
    const asyncRange = range(p.lexer);
    next(p.lexer);
    if (p.lexer.is(T.TFunction) && !p.lexer.hasNewlineBefore) {
      next(p.lexer);
      return parseFnStmt(p, asyncRange.loc, opts, asyncRange);
    }
    expr = parseAsyncPrefixExpr(p, asyncRange, Level.Lowest, EFlags.None);
    expr = parseSuffix(p, expr, Level.Lowest, null, EFlags.None);
  } else {
    const exprOrLet = parseExprOrLetStmt(p, opts);
    const stmtOrExpr = exprOrLet.stmtOrExpr;
    if (stmtOrExpr.kind === StmtOrExprKind.Stmt) {
      const stmt = stmtOrExpr.value;
      expectOrInsertSemicolon(p.lexer);
      return stmt;
    }
    const expr2 = stmtOrExpr.value;
    expr = expr2;
  }
  if (isIdentifier) {
    const data = expr.data;
    if (data.kind === ExprTag.EIdentifier) {
      const ident = data.value;
      if (p.lexer.is(T.TColon) && !opts.hasDecorators()) return parseLabeledStmt(p, opts, loc, expr.loc, ident);
      if (p.typescript) {
        const tsStmt = typescriptStmtKeywordFromBytes(name);
        if (tsStmt !== null) {
          const stmt = parseStmtFallthroughTsKeyword(p, opts, loc, tsStmt);
          if (stmt !== null) return stmt;
        }
      }
    }
  }
  // Output.print("\n\nmVALUE {s}:{s}\n", .{ expr, name });
  expectOrInsertSemicolon(p.lexer);
  return new Stmt(loc, { kind: StmtTag.SExpr, value: new SExpr(expr, false) });
}

/**
 * Cold TS-only statement keywords reached from `parse_stmt_fallthrough` once the
 * leading identifier has been recognised as one of the contextual statement keywords.
 * Returns `Some(stmt)` when the keyword form was consumed; `None` means the caller
 * should fall through to treating the already-parsed expression as an `SExpr`.
 */
function parseStmtFallthroughTsKeyword(p: P, opts: ParseStatementOptions, loc2: Loc, tsStmt: TypescriptStmtKeyword): Stmt | null {
  "use cold";
  switch (tsStmt) {
    case TypescriptStmtKeyword.TsStmtType:
      if (p.lexer.is(T.TIdentifier) && !p.lexer.hasNewlineBefore) {
        // "type Foo = any"
        const stmtOpts = new ParseStatementOptions(null, lexicalDeclDefault(), opts.scope, false, false, false, false, false, false);
        skipTypeScriptTypeStmt(p, stmtOpts);
        return new Stmt(loc2, { kind: StmtTag.STypeScript });
      }
      break;
    case TypescriptStmtKeyword.TsStmtNamespace:
    case TypescriptStmtKeyword.TsStmtModule:
      if (
        !p.lexer.hasNewlineBefore &&
        opts.scope !== StatementScope.Nested &&
        (p.lexer.is(T.TIdentifier) || (p.lexer.is(T.TStringLiteral) && opts.isTypescriptDeclare))
      )
        return parseTypeScriptNamespaceStmt(p, loc2, opts);
      break;
    case TypescriptStmtKeyword.TsStmtInterface:
      // "interface Foo {}"
      // "export default interface Foo {}"
      // "export default interface \n Foo {}"
      if (!p.lexer.hasNewlineBefore || opts.isNameOptional) {
        const stmtOpts = new ParseStatementOptions(null, lexicalDeclDefault(), opts.scope, false, false, false, false, false, false);
        skipTypeScriptInterfaceStmt(p, stmtOpts);
        return new Stmt(loc2, { kind: StmtTag.STypeScript });
      }
      // "interface \n Foo {}"
      // "export interface \n Foo {}"
      if (opts.isExport) {
        const r = rangeOfIdentifier503(p.source, loc2);
        p.log.error(p.source, r, 'Unexpected "interface"');
        throw new ThrownFailure(Failure.SyntaxError);
      }
      break;
    case TypescriptStmtKeyword.TsStmtAbstract:
      if (!p.lexer.hasNewlineBefore && (p.lexer.is(T.TClass) || opts.tsDecorators !== null)) return parseClassStmt(p, loc(p.lexer), opts);
      if (opts.tsDecorators !== null) {
        const r = rangeOfIdentifier503(p.source, loc2);
        p.log.error(p.source, r, 'Unexpected "abstract"');
        throw new ThrownFailure(Failure.SyntaxError);
      }
      break;
    case TypescriptStmtKeyword.TsStmtGlobal:
      if (statementScopeIsNamespace(opts.scope) && opts.isTypescriptDeclare && p.lexer.is(T.TOpenBrace)) {
        next(p.lexer);
        opts.tsDecorators = null;
        parseStmtsUpTo(p, T.TCloseBrace, opts);
        next(p.lexer);
        return new Stmt(loc2, { kind: StmtTag.STypeScript });
      }
      break;
    case TypescriptStmtKeyword.TsStmtDeclare: {
      if (p.lexer.hasNewlineBefore) {
        if (opts.tsDecorators !== null) {
          const r = rangeOfIdentifier503(p.source, loc2);
          p.log.error(p.source, r, 'Unexpected "declare"');
          throw new ThrownFailure(Failure.SyntaxError);
        }
        return null;
      }
      opts.lexicalDecl = LexicalDecl.AllowAll;
      opts.isTypescriptDeclare = true;
      // "@decorator declare class Foo {}"
      // "@decorator declare abstract class Foo {}"
      if (opts.tsDecorators !== null && !p.lexer.is(T.TClass) && !isContextualKeyword(p.lexer, BYTES_ABSTRACT)) expected(p.lexer, T.TClass);
      // "declare global { ... }"
      if (isContextualKeyword(p.lexer, BYTES_GLOBAL)) {
        next(p.lexer);
        expect(p.lexer, T.TOpenBrace);
        const scopeIndex = p.scopesInOrder.length;
        // The decorators belong to this statement, not to the statements in its body.
        opts.tsDecorators = null;
        parseStmtsUpTo(p, T.TCloseBrace, opts);
        next(p.lexer);
        // The statements inside are dropped, so discard any scopes they
        // recorded or the visit pass will hit a scope order mismatch.
        discardScopesUpTo(p, scopeIndex);
        return new Stmt(loc2, { kind: StmtTag.STypeScript });
      }
      // "declare const x: any"
      const afterDeclareRange = range(p.lexer);
      const scopeIndex = p.scopesInOrder.length;
      const stmt = parseStmt(p, opts);
      // Anything unexpected is a syntax error ("declare foo", "declare type \n Foo").
      // esbuild rewinds its lexer here; we point at the range captured above instead.
      const data = stmt.data;
      if (data.kind !== StmtTag.STypeScript && data.kind !== StmtTag.SLocal && data.kind !== StmtTag.SEmpty) {
        p.log.error(p.source, afterDeclareRange, `Unexpected ${quoted(p.source.textForRange(afterDeclareRange))}`);
        throw new ThrownFailure(Failure.SyntaxError);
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
        let decls: Fixed<Decl> = NO_DECLS;
        const data2 = stmt.data;
        if (data2.kind === StmtTag.SLocal) {
          const local = data2.value;
          const decls2: Decl[] = [];
          for (const decl of local.decls) extractDeclsForBinding(decl.binding, decls2);
          decls = fixedOf(decls2);
        }
        if (decls.length > 0)
          return new Stmt(loc2, { kind: StmtTag.SLocal, value: new SLocal(LocalKind.KVar, decls, true, LocalOrigin.Normal) });
      }
      return new Stmt(loc2, { kind: StmtTag.STypeScript });
    }
  }
  return null;
}

export function parseStmt(p: P, opts: ParseStatementOptions): Stmt {
  if (!hasStack()) {
    // Sentinel error; mapped to a "Maximum call stack size exceeded"
    // syntax error at the catch site in parse_entry.rs.
    throw new ThrownFailure(Failure.StackOverflow);
  }
  const loc2 = loc(p.lexer);
  switch (p.lexer.token as T) {
    case T.TSemicolon:
      return tSemicolon(p);
    case T.TAt:
      return tAt(p, opts);
    case T.TExport:
      return tExport(p, opts, loc2);
    case T.TFunction:
      return tFunction(p, opts, loc2);
    case T.TEnum:
      return tEnum(p, opts, loc2);
    case T.TClass:
      return tClass(p, opts, loc2);
    case T.TVar:
      return tVar(p, opts, loc2);
    case T.TConst:
      return tConst(p, opts, loc2);
    case T.TIf:
      return tIf(p, opts, loc2);
    case T.TDo:
      return tDo(p, opts, loc2);
    case T.TWhile:
      return tWhile(p, opts, loc2);
    case T.TWith:
      return tWith(p, opts, loc2);
    case T.TSwitch:
      return tSwitch(p, opts, loc2);
    case T.TTry:
      return tTry(p, opts, loc2);
    case T.TFor:
      return tFor(p, opts, loc2);
    case T.TImport:
      return tImport(p, opts, loc2);
    case T.TBreak:
      return tBreak(p, opts, loc2);
    case T.TContinue:
      return tContinue(p, opts, loc2);
    case T.TReturn:
      return tReturn(p, opts, loc2);
    case T.TThrow:
      return tThrow(p, opts, loc2);
    case T.TDebugger:
      return tDebugger(p, opts, loc2);
    case T.TOpenBrace:
      return tOpenBrace(p, opts, loc2);
    default:
      return parseStmtFallthrough(p, opts, loc2);
  }
}
