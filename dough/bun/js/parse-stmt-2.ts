import { Vec8, bytesOf, display, isText, kept } from "../rust/bytes.ts";
import { Failure, ThrownFailure, attemptFailure } from "./base/failure.ts";
import { NO_REF } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { storeNameInRef } from "./by-hand.ts";
import { PathName } from "./base/path.ts";
import { validIdentifier } from "./base/text.ts";
import { T } from "./ast-lexer-tables.ts";
import { Stmt, StmtTag, stmtDataSFunction } from "./ast-stmt.ts";
import { Level } from "./ast-op.ts";
import { StmtIdentifier, forStr } from "./parser-typescript.ts";
import { ImportRecordTag } from "./ast-import-record.ts";
import { parseExportClause, parseImportClause, parseImportExpr } from "./parse-import-export.ts";
import { SExportClause, SExportDefault, SExportEquals, SExportFrom, SExportStar, SExpr, SImport, SLabel } from "./ast-s.ts";
import { parseSuffix } from "./parse-suffix-2.ts";
import { parseFnStmt } from "./parse-fn.ts";
import { ExportStarAlias } from "./ast-g.ts";
import { skipTypeScriptTypeStmt } from "./parse-skip-typescript-3.ts";
import { ImportKind } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { parseTypeScriptImportEqualsStmt } from "./parse-typescript.ts";
import { EFlags, Expr, ExprTag } from "./ast-expr.ts";
import { exportStarName } from "./parse-stmt.ts";
import { parseStmt } from "./parse-stmt-3.ts";
import { loc } from "./parser-lexer.ts";
import { expect, expectContextualKeyword, expectOrInsertSemicolon } from "./parser-lexer-2.ts";
import { expected, isContextualKeyword, next, raw, unexpected } from "./parser-lexer-3.ts";
import { range } from "./parser-lexer-4.ts";
import { rangeOfIdentifier503 } from "./parser-lexer-5.ts";
import {
  LexicalDecl,
  ParseStatementOptions,
  ParsedPath,
  StatementScope,
  lexicalDeclDefault,
  statementScopeDefault,
  statementScopeIsNamespace,
} from "./parser-parser-2.ts";
import { parseClassStmt, parseClauseAlias, parseExpr } from "./parser-parse.ts";
import { nextTokenMatches, parseAsyncPrefixExpr, parsePath } from "./parser-parse-2.ts";
import { P } from "./parser-p.ts";
import { pushScopeForParsePass } from "./parser-p-6.ts";
import { createDefaultName, processImportStatement } from "./parser-p-7.ts";
import { addImportRecord, popScope } from "./parser-p-8.ts";
import { LocRef, StmtOrExprKind } from "./ast-nodes.ts";
import type { StmtOrExpr } from "./ast-nodes.ts";
import { ScopeKind } from "./ast-scope.ts";
import { IMPORT_RECORD_FLAGS_CALLS_RUNTIME_RE_EXPORT_FN, NO_CLAUSE_ITEMS } from "./tables.ts";

const BYTES_ABSTRACT = bytesOf("abstract");
const BYTES_DECLARE = bytesOf("declare");
const BYTES_LET = bytesOf("let");
const BYTES_AS = bytesOf("as");
const BYTES_NAMESPACE = bytesOf("namespace");
const BYTES_ASYNC = bytesOf("async");
const BYTES_INTERFACE = bytesOf("interface");
const BYTES_EXPORT = bytesOf("export");
const BYTES_FROM = bytesOf("from");

export function tExport(p: P, opts: ParseStatementOptions, loc2: Loc): Stmt {
  "use noinline";
  const previousExportKeyword = p.esmExportKeyword;
  if (opts.scope === StatementScope.Module) {
    p.esmExportKeyword = range(p.lexer);
  } else if (opts.scope !== StatementScope.Namespace) {
    unexpected(p.lexer);
    throw new ThrownFailure(Failure.SyntaxError);
  }
  next(p.lexer);
  // TypeScript decorators only work on class declarations
  // "@decorator export class Foo {}"
  // "@decorator export abstract class Foo {}"
  // "@decorator export default class Foo {}"
  // "@decorator export default abstract class Foo {}"
  // "@decorator export declare class Foo {}"
  // "@decorator export declare abstract class Foo {}"
  if (
    opts.tsDecorators !== null &&
    !p.lexer.is(T.TClass) &&
    !p.lexer.is(T.TDefault) &&
    !isContextualKeyword(p.lexer, BYTES_ABSTRACT) &&
    !isContextualKeyword(p.lexer, BYTES_DECLARE)
  )
    expected(p.lexer, T.TClass);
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
      if (p.typescript) {
        opts.isExport = true;
        return parseStmt(p, opts);
      }
      unexpected(p.lexer);
      throw new ThrownFailure(Failure.SyntaxError);
    case T.TEnum:
      if (!p.typescript) {
        unexpected(p.lexer);
        throw new ThrownFailure(Failure.SyntaxError);
      }
      opts.isExport = true;
      return parseStmt(p, opts);
    case T.TIdentifier:
      if (isContextualKeyword(p.lexer, BYTES_LET)) {
        opts.isExport = true;
        return parseStmt(p, opts);
      }
      if (p.typescript) {
        if (isContextualKeyword(p.lexer, BYTES_AS)) {
          // "export as namespace ns;"
          next(p.lexer);
          expectContextualKeyword(p.lexer, BYTES_NAMESPACE);
          expect(p.lexer, T.TIdentifier);
          expectOrInsertSemicolon(p.lexer);
          return new Stmt(loc2, { kind: StmtTag.STypeScript });
        }
      }
      if (isContextualKeyword(p.lexer, BYTES_ASYNC)) {
        const asyncRange = range(p.lexer);
        next(p.lexer);
        if (p.lexer.hasNewlineBefore) p.log.error(p.source, asyncRange, 'Unexpected newline after "async"');
        expect(p.lexer, T.TFunction);
        opts.isExport = true;
        return parseFnStmt(p, asyncRange.loc, opts, asyncRange);
      }
      if (p.typescript) {
        const ident = forStr(p.lexer.identifier);
        if (ident !== null) {
          if (ident === StmtIdentifier.SType) {
            // "export type foo = ..."
            const typeRange = range(p.lexer);
            next(p.lexer);
            // "export type\n{ foo }" and "export type\n* from 'bar'" are fine
            if (p.lexer.hasNewlineBefore && !p.lexer.is(T.TOpenBrace) && !p.lexer.is(T.TAsterisk)) {
              p.log.errorAt(p.source, typeRange.end(), 'Unexpected newline after "type"');
              throw new ThrownFailure(Failure.SyntaxError);
            }
            const skipper = new ParseStatementOptions(null, lexicalDeclDefault(), opts.scope, true, false, false, false, false, false);
            skipTypeScriptTypeStmt(p, skipper);
            return new Stmt(loc2, { kind: StmtTag.STypeScript });
          }
          if (
            ident === StmtIdentifier.SNamespace ||
            ident === StmtIdentifier.SAbstract ||
            ident === StmtIdentifier.SModule ||
            ident === StmtIdentifier.SInterface
          ) {
            // "export namespace Foo {}"
            // "export abstract class Foo {}"
            // "export module Foo {}"
            // "export interface Foo {}"
            opts.isExport = true;
            return parseStmt(p, opts);
          }
          // "export declare class Foo {}"
          opts.isExport = true;
          opts.lexicalDecl = LexicalDecl.AllowAll;
          return parseStmt(p, opts);
        }
      }
      unexpected(p.lexer);
      throw new ThrownFailure(Failure.SyntaxError);
    case T.TDefault: {
      if (!opts.allowsEsmImportExport()) {
        unexpected(p.lexer);
        throw new ThrownFailure(Failure.SyntaxError);
      }
      const defaultLoc = loc(p.lexer);
      next(p.lexer);
      // TypeScript decorators only work on class declarations
      // "@decorator export default class Foo {}"
      // "@decorator export default abstract class Foo {}"
      if (opts.tsDecorators !== null && !p.lexer.is(T.TClass) && !isContextualKeyword(p.lexer, BYTES_ABSTRACT)) expected(p.lexer, T.TClass);
      if (isContextualKeyword(p.lexer, BYTES_ASYNC)) {
        const asyncRange = range(p.lexer);
        next(p.lexer);
        if (p.lexer.is(T.TFunction) && !p.lexer.hasNewlineBefore) {
          next(p.lexer);
          const stmtOpts = new ParseStatementOptions(
            null,
            LexicalDecl.AllowAll,
            statementScopeDefault(),
            false,
            false,
            true,
            false,
            false,
            false,
          );
          const stmt = parseFnStmt(p, asyncRange.loc, stmtOpts, asyncRange);
          const data = stmt.data;
          if (data.kind === StmtTag.STypeScript) {
            // This was just a type annotation
            return stmt;
          }
          const func = stmtDataSFunction(stmt.data);
          const defaultName =
            func !== null
              ? func.func.name !== null
                ? new LocRef(func.func.name.loc, func.func.name.ref)
                : createDefaultName(p, defaultLoc)
              : createDefaultName(p, defaultLoc);
          const value: StmtOrExpr = { kind: StmtOrExprKind.Stmt, value: stmt };
          return new Stmt(loc2, { kind: StmtTag.SExportDefault, value: new SExportDefault(defaultName, value) });
        }
        const defaultName = createDefaultName(p, loc2);
        let expr: Expr = parseAsyncPrefixExpr(p, asyncRange, Level.Comma, EFlags.None);
        expr = parseSuffix(p, expr, Level.Comma, null, EFlags.None);
        expectOrInsertSemicolon(p.lexer);
        const value: StmtOrExpr = { kind: StmtOrExprKind.Expr, value: expr };
        return new Stmt(loc2, { kind: StmtTag.SExportDefault, value: new SExportDefault(defaultName, value) });
      }
      if (p.lexer.is(T.TFunction) || p.lexer.is(T.TClass) || isContextualKeyword(p.lexer, BYTES_INTERFACE)) {
        const old = opts.tsDecorators;
        opts.tsDecorators = null;
        const opts2 = new ParseStatementOptions(
          old,
          LexicalDecl.AllowAll,
          statementScopeDefault(),
          false,
          false,
          true,
          false,
          false,
          false,
        );
        const stmt = parseStmt(p, opts2);
        let defaultName: LocRef;
        defaultNameGetter: {
          const data = stmt.data;
          switch (data.kind) {
            case StmtTag.STypeScript:
              return stmt;
            case StmtTag.SFunction: {
              const funcContainer = data.value;
              const name = funcContainer.func.name;
              if (name !== null) {
                defaultName = new LocRef(name.loc, name.ref);
                break defaultNameGetter;
              }
              break;
            }
            case StmtTag.SClass: {
              const class_ = data.value;
              const name = class_.class_.className;
              if (name !== null) {
                defaultName = new LocRef(name.loc, name.ref);
                break defaultNameGetter;
              }
              break;
            }
            default: {
              const r = rangeOfIdentifier503(p.source, stmt.loc);
              p.log.error(p.source, r, `Unexpected "${display(p.source.textForRange(r))}"`);
              throw new ThrownFailure(Failure.SyntaxError);
            }
          }
          defaultName = createDefaultName(p, defaultLoc);
        }
        p.hasEsModuleSyntax = true;
        return new Stmt(loc2, {
          kind: StmtTag.SExportDefault,
          value: new SExportDefault(defaultName, { kind: StmtOrExprKind.Stmt, value: stmt }),
        });
      }
      const isIdentifier = p.lexer.is(T.TIdentifier);
      const name = p.lexer.identifier;
      const expr = parseExpr(p, Level.Comma);
      // Handle the default export of an abstract class in TypeScript
      if (
        p.typescript &&
        isIdentifier &&
        (p.lexer.is(T.TClass) || opts.tsDecorators !== null) &&
        isText(name, "abstract") &&
        !p.lexer.hasNewlineBefore
      ) {
        const data = expr.data;
        if (data.kind === ExprTag.EIdentifier) {
          const old = opts.tsDecorators;
          opts.tsDecorators = null;
          const stmtOpts = new ParseStatementOptions(
            old,
            lexicalDeclDefault(),
            statementScopeDefault(),
            false,
            false,
            true,
            false,
            false,
            false,
          );
          const stmt = parseClassStmt(p, loc(p.lexer), stmtOpts);
          // Use the statement name if present, since it's a better name
          let defaultName: LocRef;
          defaultNameGetter: {
            const data2 = stmt.data;
            switch (data2.kind) {
              case StmtTag.STypeScript:
                return stmt;
              case StmtTag.SFunction: {
                const funcContainer = data2.value;
                const name2 = funcContainer.func.name;
                if (name2 !== null) {
                  defaultName = new LocRef(defaultLoc, name2.ref);
                  break defaultNameGetter;
                }
                break;
              }
              case StmtTag.SClass: {
                const class_ = data2.value;
                const name2 = class_.class_.className;
                if (name2 !== null) {
                  defaultName = new LocRef(name2.loc, name2.ref);
                  break defaultNameGetter;
                }
                break;
              }
            }
            defaultName = createDefaultName(p, defaultLoc);
          }
          return new Stmt(loc2, {
            kind: StmtTag.SExportDefault,
            value: new SExportDefault(defaultName, { kind: StmtOrExprKind.Stmt, value: stmt }),
          });
        }
      }
      // "@decorator export default abstract = 1"
      // "@decorator export default abstract \n class Foo {}"
      if (opts.tsDecorators !== null) {
        if (isIdentifier && isText(name, "abstract") && p.lexer.hasNewlineBefore) {
          const data2 = expr.data;
          if (data2.kind === ExprTag.EIdentifier) {
            const r = rangeOfIdentifier503(p.source, expr.loc);
            p.log.error(p.source, r, 'Unexpected "abstract"');
            throw new ThrownFailure(Failure.SyntaxError);
          }
        }
        expected(p.lexer, T.TClass);
      }
      expectOrInsertSemicolon(p.lexer);
      // A function or class expression binds its name in its own scope, so that name
      // can't be the module's binding for the default export.
      const data2 = expr.data;
      const defaultName = data2.kind === ExprTag.EIdentifier ? new LocRef(defaultLoc, data2.value) : createDefaultName(p, defaultLoc);
      return new Stmt(loc2, {
        kind: StmtTag.SExportDefault,
        value: new SExportDefault(defaultName, { kind: StmtOrExprKind.Expr, value: expr }),
      });
    }
    case T.TAsterisk: {
      if (!opts.allowsEsmImportExport()) {
        unexpected(p.lexer);
        throw new ThrownFailure(Failure.SyntaxError);
      }
      next(p.lexer);
      // Both arms below assign exactly once before any read.
      let namespaceRef: SymbolRef;
      let alias: ExportStarAlias | null = null;
      let path: ParsedPath;
      if (isContextualKeyword(p.lexer, BYTES_AS)) {
        // "export * as ns from 'path'"
        next(p.lexer);
        const name = parseClauseAlias(p, BYTES_EXPORT);
        namespaceRef = storeNameInRef(p, name);
        alias = new ExportStarAlias(loc(p.lexer), name);
        next(p.lexer);
        expectContextualKeyword(p.lexer, BYTES_FROM);
        path = parsePath(p);
      } else {
        // "export * from 'path'"
        expectContextualKeyword(p.lexer, BYTES_FROM);
        path = parsePath(p);
        const name = exportStarName(path.text);
        namespaceRef = storeNameInRef(p, name);
      }
      const importRecordIndex = addImportRecord(p, ImportKind.Stmt, path.loc, path.text);
      if (path.isMacro) {
        p.log.errorAt(p.source, path.loc, 'An "export * from" statement cannot import a macro');
      } else if (path.importTag !== ImportRecordTag.None) {
        p.log.errorAt(p.source, loc2, 'An "export * from" statement cannot have a "type" import attribute');
      }
      if (p.scanOnly && p.typescript) {
        // In the scan pass, we need _some_ way of knowing *not* to mark as unused
        p.importRecords[importRecordIndex].flags |= IMPORT_RECORD_FLAGS_CALLS_RUNTIME_RE_EXPORT_FN;
      }
      expectOrInsertSemicolon(p.lexer);
      p.hasEsModuleSyntax = true;
      return new Stmt(loc2, { kind: StmtTag.SExportStar, value: new SExportStar(namespaceRef, alias, importRecordIndex) });
    }
    case T.TOpenBrace: {
      if (!opts.allowsEsmImportExport()) {
        unexpected(p.lexer);
        throw new ThrownFailure(Failure.SyntaxError);
      }
      const exportClause = parseExportClause(p);
      if (isContextualKeyword(p.lexer, BYTES_FROM)) {
        expectContextualKeyword(p.lexer, BYTES_FROM);
        const parsedPath = parsePath(p);
        expectOrInsertSemicolon(p.lexer);
        if (p.typescript)
          if (exportClause.clauses.length === 0 && exportClause.hadTypeOnlyExports) return new Stmt(loc2, { kind: StmtTag.STypeScript });
        if (parsedPath.isMacro) {
          p.log.errorAt(p.source, loc2, 'An "export {...} from" statement cannot import a macro');
        } else if (parsedPath.importTag !== ImportRecordTag.None) {
          p.log.errorAt(p.source, loc2, 'An "export {...} from" statement cannot have a "type" import attribute');
        }
        const importRecordIndex = addImportRecord(p, ImportKind.Stmt, parsedPath.loc, parsedPath.text);
        const pathName = PathName.of(parsedPath.text);
        const buf = new Vec8();
        const result = buf.addUtf8(`import_${validIdentifier(pathName.nonUniqueBase())}`);
        const namespaceRef = storeNameInRef(p, kept(buf.view()));
        if (p.scanOnly && p.typescript) {
          // In the scan pass, we need _some_ way of knowing *not* to mark as unused
          p.importRecords[importRecordIndex].flags |= IMPORT_RECORD_FLAGS_CALLS_RUNTIME_RE_EXPORT_FN;
        }
        p.currentScope.isAfterConstLocalPrefix = true;
        p.hasEsModuleSyntax = true;
        return new Stmt(loc2, {
          kind: StmtTag.SExportFrom,
          value: new SExportFrom(exportClause.clauses, namespaceRef, importRecordIndex, exportClause.isSingleLine),
        });
      }
      expectOrInsertSemicolon(p.lexer);
      if (p.typescript)
        if (exportClause.clauses.length === 0 && exportClause.hadTypeOnlyExports) return new Stmt(loc2, { kind: StmtTag.STypeScript });
      p.hasEsModuleSyntax = true;
      return new Stmt(loc2, { kind: StmtTag.SExportClause, value: new SExportClause(exportClause.clauses, exportClause.isSingleLine) });
    }
    case T.TEquals:
      p.esmExportKeyword = previousExportKeyword;
      if (p.typescript) {
        next(p.lexer);
        const value = parseExpr(p, Level.Lowest);
        expectOrInsertSemicolon(p.lexer);
        return new Stmt(loc2, { kind: StmtTag.SExportEquals, value: new SExportEquals(value) });
      }
      unexpected(p.lexer);
      throw new ThrownFailure(Failure.SyntaxError);
    default:
      unexpected(p.lexer);
      throw new ThrownFailure(Failure.SyntaxError);
  }
}

export function tImport(p: P, opts: ParseStatementOptions, loc2: Loc): Stmt {
  "use noinline";
  const previousImportKeyword = p.esmImportKeyword;
  p.esmImportKeyword = range(p.lexer);
  next(p.lexer);
  let stmt: SImport = new SImport(NO_REF, null, NO_CLAUSE_ITEMS, -1, 0xffffffff, false, false);
  let wasOriginallyBareImport: boolean = false;
  // "export import foo = bar"
  if ((opts.isExport || (statementScopeIsNamespace(opts.scope) && !opts.isTypescriptDeclare)) && !p.lexer.is(T.TIdentifier))
    expected(p.lexer, T.TIdentifier);
  switch (p.lexer.token as T) {
    case T.TOpenParen:
    case T.TDot: {
      p.esmImportKeyword = previousImportKeyword;
      let expr: Expr = parseImportExpr(p, loc2, Level.Lowest);
      expr = parseSuffix(p, expr, Level.Lowest, null, EFlags.None);
      expectOrInsertSemicolon(p.lexer);
      return new Stmt(loc2, { kind: StmtTag.SExpr, value: new SExpr(expr, false) });
    }
    case T.TStringLiteral:
    case T.TNoSubstitutionTemplateLiteral:
      // "import 'path'"
      if (!opts.allowsEsmImportExport()) {
        unexpected(p.lexer);
        throw new ThrownFailure(Failure.SyntaxError);
      }
      wasOriginallyBareImport = true;
      break;
    case T.TAsterisk:
      // "import * as ns from 'path'"
      if (!opts.allowsEsmImportExport()) {
        unexpected(p.lexer);
        throw new ThrownFailure(Failure.SyntaxError);
      }
      next(p.lexer);
      expectContextualKeyword(p.lexer, BYTES_AS);
      stmt = new SImport(storeNameInRef(p, p.lexer.identifier), null, NO_CLAUSE_ITEMS, loc(p.lexer), 0xffffffff, false, false);
      expect(p.lexer, T.TIdentifier);
      expectContextualKeyword(p.lexer, BYTES_FROM);
      break;
    case T.TOpenBrace: {
      // "import {item1, item2} from 'path'"
      if (!opts.allowsEsmImportExport()) {
        unexpected(p.lexer);
        throw new ThrownFailure(Failure.SyntaxError);
      }
      const importClause = parseImportClause(p);
      if (p.typescript) {
        if (importClause.hadTypeOnlyImports && importClause.items.length === 0) {
          expectContextualKeyword(p.lexer, BYTES_FROM);
          parsePath(p);
          expectOrInsertSemicolon(p.lexer);
          return new Stmt(loc2, { kind: StmtTag.STypeScript });
        }
      }
      stmt = new SImport(NO_REF, null, importClause.items, -1, 0xffffffff, importClause.isSingleLine, false);
      expectContextualKeyword(p.lexer, BYTES_FROM);
      break;
    }
    case T.TIdentifier: {
      // "import defaultItem from 'path'"
      // "import foo = bar"
      if (opts.scope === StatementScope.Nested) {
        unexpected(p.lexer);
        throw new ThrownFailure(Failure.SyntaxError);
      }
      const defaultName = p.lexer.identifier;
      const defaultNameRaw = raw(p.lexer);
      stmt = new SImport(NO_REF, new LocRef(loc(p.lexer), storeNameInRef(p, defaultName)), NO_CLAUSE_ITEMS, -1, 0xffffffff, false, false);
      next(p.lexer);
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
      // `opts.is_export` rules out `export import defer * as ...`
      // (only reachable via the TypeScript `export import foo = bar`
      // re-entry) so it falls through to the import-equals handler
      // and errors there.
      if (isText(defaultNameRaw, "defer") && p.lexer.is(T.TAsterisk) && !opts.isExport) {
        // Same scope restriction as `import * as ns from 'path'`:
        // ESM import declarations are only valid at module scope
        // (or inside a TypeScript `declare namespace`).
        if (!opts.allowsEsmImportExport()) {
          unexpected(p.lexer);
          throw new ThrownFailure(Failure.SyntaxError);
        }
        next(p.lexer);
        expectContextualKeyword(p.lexer, BYTES_AS);
        stmt = new SImport(storeNameInRef(p, p.lexer.identifier), null, NO_CLAUSE_ITEMS, loc(p.lexer), 0xffffffff, false, true);
        expect(p.lexer, T.TIdentifier);
        expectContextualKeyword(p.lexer, BYTES_FROM);
        const path = parsePath(p);
        expectOrInsertSemicolon(p.lexer);
        return processImportStatement(p, stmt, path, loc2, false);
      }
      if (p.typescript) {
        // Skip over type-only imports
        if (isText(defaultName, "type")) {
          switch (p.lexer.token as T) {
            case T.TIdentifier: {
              // A name of "from" is left to the code below when this is
              // "import type from 'bar';" (a value import named "type"), or
              // when only "import foo = bar" is valid here and the guard
              // below has to reject everything but "import type from = bar".
              const importEqualsOnly = opts.isExport || (statementScopeIsNamespace(opts.scope) && !opts.isTypescriptDeclare);
              const leaveFrom =
                isText(p.lexer.identifier, "from") &&
                nextTokenMatches(p, (p2: P): boolean => {
                  if (importEqualsOnly) return !p2.lexer.is(T.TEquals);
                  if (p2.lexer.is(T.TStringLiteral) || p2.lexer.is(T.TNoSubstitutionTemplateLiteral)) return true;
                  return false;
                });
              if (!leaveFrom) {
                const name = p.lexer.identifier;
                const nameLoc = loc(p.lexer);
                next(p.lexer);
                if (p.lexer.is(T.TEquals)) {
                  // "import type foo = require('bar');" (foo may be "from")
                  opts.isTypescriptDeclare = true;
                  return parseTypeScriptImportEqualsStmt(p, loc2, opts, nameLoc, name);
                }
                // "import type foo from 'bar';" (foo may be "from")
                expectContextualKeyword(p.lexer, BYTES_FROM);
                parsePath(p);
                expectOrInsertSemicolon(p.lexer);
                return new Stmt(loc2, { kind: StmtTag.STypeScript });
              }
              break;
            }
            case T.TAsterisk:
              // "import type * as foo from 'bar';"
              next(p.lexer);
              expectContextualKeyword(p.lexer, BYTES_AS);
              expect(p.lexer, T.TIdentifier);
              expectContextualKeyword(p.lexer, BYTES_FROM);
              parsePath(p);
              expectOrInsertSemicolon(p.lexer);
              return new Stmt(loc2, { kind: StmtTag.STypeScript });
            case T.TOpenBrace:
              // "import type {foo} from 'bar';"
              parseImportClause(p);
              expectContextualKeyword(p.lexer, BYTES_FROM);
              parsePath(p);
              expectOrInsertSemicolon(p.lexer);
              return new Stmt(loc2, { kind: StmtTag.STypeScript });
          }
        }
        // Parse TypeScript import assignment statements
        if (p.lexer.is(T.TEquals) || opts.isExport || (statementScopeIsNamespace(opts.scope) && !opts.isTypescriptDeclare)) {
          p.esmImportKeyword = previousImportKeyword;
          return parseTypeScriptImportEqualsStmt(p, loc2, opts, -1, defaultName);
        }
      }
      if (p.lexer.is(T.TComma)) {
        next(p.lexer);
        if (p.lexer.is(T.TAsterisk)) {
          next(p.lexer);
          expectContextualKeyword(p.lexer, BYTES_AS);
          stmt.namespaceRef = storeNameInRef(p, p.lexer.identifier);
          stmt.starNameLoc = loc(p.lexer);
          expect(p.lexer, T.TIdentifier);
        } else if (p.lexer.is(T.TOpenBrace)) {
          const importClause = parseImportClause(p);
          stmt.items = importClause.items;
          stmt.isSingleLine = importClause.isSingleLine;
        } else {
          unexpected(p.lexer);
          throw new ThrownFailure(Failure.SyntaxError);
        }
      }
      expectContextualKeyword(p.lexer, BYTES_FROM);
      break;
    }
    default:
      unexpected(p.lexer);
      throw new ThrownFailure(Failure.SyntaxError);
  }
  const path = parsePath(p);
  expectOrInsertSemicolon(p.lexer);
  return processImportStatement(p, stmt, path, loc2, wasOriginallyBareImport);
}

/**
 * Out-of-line tail for the (uncommon) `label: stmt` form reached from
 * `parse_stmt_fallthrough`. Keeping the nested `ParseStatementOptions` and the
 * recursive `parse_stmt` call here keeps `parse_stmt_fallthrough`'s frame small.
 */
export function parseLabeledStmt(p: P, opts: ParseStatementOptions, loc: Loc, labelLoc: Loc, labelRef: SymbolRef): Stmt {
  "use cold";
  pushScopeForParsePass(p, ScopeKind.Label, loc);
  // Parse a labeled statement
  next(p.lexer);
  const name = new LocRef(labelLoc, labelRef);
  const nestedOpts = ParseStatementOptions.initial();
  if (opts.lexicalDecl === LexicalDecl.AllowAll || opts.lexicalDecl === LexicalDecl.AllowFnInsideLabel)
    nestedOpts.lexicalDecl = LexicalDecl.AllowFnInsideLabel;
  const stmtResult = attemptFailure(() => parseStmt(p, nestedOpts));
  popScope(p);
  if (stmtResult instanceof ThrownFailure) throw new ThrownFailure(stmtResult.error);
  const stmt = stmtResult;
  return new Stmt(loc, { kind: StmtTag.SLabel, value: new SLabel(name, stmt) });
}
