import { fixedOf } from "dough";
import { bytesOf, display, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Failure, ThrownFailure, attemptFailure } from "./base/failure.ts";
import { NO_REF } from "./base/ref.ts";
import { addLexerError, storeNameInRef } from "./by-hand.ts";
import { T } from "./ast-lexer-tables.ts";
import { Level, levelGt } from "./ast-op.ts";
import { ImportKind } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { EImport } from "./ast-e-2.ts";
import { EXPR_EMPTY, Expr, ExprTag } from "./ast-expr.ts";
import { loc } from "./parser-lexer.ts";
import { expect } from "./parser-lexer-2.ts";
import { expectedString, isContextualKeyword, next } from "./parser-lexer-3.ts";
import { rangeOfIdentifier503 } from "./parser-lexer-5.ts";
import { ExportClauseResult, ImportClause, isEvalOrArguments } from "./parser-parser-2.ts";
import { parseClauseAlias, parseExpr } from "./parser-parse.ts";
import { P } from "./parser-p.ts";
import { newExprEImport, newExprEImportMeta } from "./parser-p-3.ts";
import { addImportRecord } from "./parser-p-8.ts";
import { ClauseItem, LocRef } from "./ast-nodes.ts";

const BYTES_META = bytesOf("meta");
const BYTES_22_META_22 = bytesOf('"meta"');
const BYTES_IMPORT = bytesOf("import");
const BYTES_AS = bytesOf("as");
const BYTES_22_AS_22 = bytesOf('"as"');
const BYTES_EXPORT = bytesOf("export");
const BYTES_FROM = bytesOf("from");

/** Note: The caller has already parsed the "import" keyword */
export function parseImportExpr(p: P, loc: Loc, level: Level): Expr {
  const p2 = p;
  // Parse an "import.meta" expression
  if (p2.lexer.is(T.TDot)) {
    p2.esmImportKeyword = rangeOfIdentifier503(p2.source, loc);
    next(p2.lexer);
    if (isContextualKeyword(p2.lexer, BYTES_META)) {
      next(p2.lexer);
      p2.hasImportMeta = true;
      return newExprEImportMeta(p2, loc);
    }
    expectedString(p2.lexer, BYTES_22_META_22);
  }
  if (levelGt(level, Level.Call)) {
    const r = rangeOfIdentifier503(p2.source, loc);
    p2.log.error(p2.source, r, 'Cannot use an "import" expression here without parentheses');
  }
  // allow "in" inside call arguments;
  const oldAllowIn = p2.allowIn;
  p2.allowIn = true;
  p2.lexer.preserveAllCommentsBefore = true;
  expect(p2.lexer, T.TOpenParen);
  // const comments = try p.lexer.comments_to_preserve_before.toOwnedSlice();
  p2.lexer.commentsToPreserveBefore.length = 0;
  p2.lexer.preserveAllCommentsBefore = false;
  let value: Expr = parseExpr(p2, Level.Comma);
  let importOptions: Expr = EXPR_EMPTY;
  if (p2.lexer.is(T.TComma)) {
    // "import('./foo.json', )"
    next(p2.lexer);
    if (!p2.lexer.is(T.TCloseParen)) {
      // "import('./foo.json', { assert: { type: 'json' } })"
      importOptions = parseExpr(p2, Level.Comma);
      if (p2.lexer.is(T.TComma)) {
        // "import('./foo.json', { assert: { type: 'json' } }, )"
        next(p2.lexer);
      }
    }
  }
  expect(p2.lexer, T.TCloseParen);
  p2.allowIn = oldAllowIn;
  if (p.scanOnly) {
    let sliceOpt: Bytes | null;
    const data = value.data;
    if (data.kind === ExprTag.EString) {
      const eString = data.value;
      if (eString.isUtf8() && eString.isPresent()) {
        sliceOpt = eString.slice();
      } else {
        sliceOpt = null;
      }
    } else {
      sliceOpt = null;
    }
    if (sliceOpt !== null) {
      const importRecordIndex = addImportRecord(p2, ImportKind.Dynamic, value.loc, sliceOpt);
      return newExprEImport(p2, new EImport(value, importOptions, importRecordIndex, NO_REF), loc);
    }
  }
  return newExprEImport(p2, new EImport(value, importOptions, 0xffffffff, NO_REF), loc);
}

export function parseImportClause(p: P): ImportClause {
  const p2 = p;
  const items: ClauseItem[] = [];
  expect(p2.lexer, T.TOpenBrace);
  let isSingleLine: boolean = !p2.lexer.hasNewlineBefore;
  // this variable should not exist if we're not in a typescript file
  // Declared unconditionally — dead-store elim removes it when !TS.
  let hadTypeOnlyImports: boolean = false;
  while (!p2.lexer.is(T.TCloseBrace)) {
    // The alias may be a keyword;
    const isIdentifier = p2.lexer.is(T.TIdentifier);
    const aliasLoc = loc(p2.lexer);
    const alias = parseClauseAlias(p2, BYTES_IMPORT);
    let name: LocRef = new LocRef(aliasLoc, storeNameInRef(p2, alias));
    let originalName: Bytes = alias;
    next(p2.lexer);
    const probablyTypeOnlyImport = p.typescript && isText(alias, "type") && !p2.lexer.is(T.TComma) && !p2.lexer.is(T.TCloseBrace);
    // "import { type xx } from 'mod'"
    // "import { type xx as yy } from 'mod'"
    // "import { type 'xx' as yy } from 'mod'"
    // "import { type as } from 'mod'"
    // "import { type as as } from 'mod'"
    // "import { type as as as } from 'mod'"
    if (probablyTypeOnlyImport) {
      if (isContextualKeyword(p2.lexer, BYTES_AS)) {
        next(p2.lexer);
        if (isContextualKeyword(p2.lexer, BYTES_AS)) {
          originalName = p2.lexer.identifier;
          name = new LocRef(loc(p2.lexer), storeNameInRef(p2, originalName));
          next(p2.lexer);
          if (p2.lexer.is(T.TIdentifier)) {
            // "import { type as as as } from 'mod'"
            // "import { type as as foo } from 'mod'"
            hadTypeOnlyImports = true;
            next(p2.lexer);
          } else {
            items.push(new ClauseItem(alias, aliasLoc, name, originalName));
          }
        } else if (p2.lexer.is(T.TIdentifier)) {
          hadTypeOnlyImports = true;
          // "import { type as xxx } from 'mod'"
          originalName = p2.lexer.identifier;
          name = new LocRef(loc(p2.lexer), storeNameInRef(p2, originalName));
          expect(p2.lexer, T.TIdentifier);
          if (isEvalOrArguments(originalName)) {
            const r = p2.source.rangeOfString(name.loc);
            p2.log.error(p2.source, r, `Cannot use ${display(originalName)} as an identifier here`);
          }
          items.push(new ClauseItem(alias, aliasLoc, name, originalName));
        }
      } else {
        const isIdentifierInner = p2.lexer.is(T.TIdentifier);
        // "import { type xx } from 'mod'"
        // "import { type xx as yy } from 'mod'"
        // "import { type if as yy } from 'mod'"
        // "import { type 'xx' as yy } from 'mod'"
        parseClauseAlias(p2, BYTES_IMPORT);
        next(p2.lexer);
        if (isContextualKeyword(p2.lexer, BYTES_AS)) {
          next(p2.lexer);
          expect(p2.lexer, T.TIdentifier);
        } else if (!isIdentifierInner) {
          // An import where the name is a keyword must have an alias
          expectedString(p2.lexer, BYTES_22_AS_22);
        }
        hadTypeOnlyImports = true;
      }
    } else {
      if (isContextualKeyword(p2.lexer, BYTES_AS)) {
        next(p2.lexer);
        originalName = p2.lexer.identifier;
        name = new LocRef(aliasLoc, storeNameInRef(p2, originalName));
        expect(p2.lexer, T.TIdentifier);
      } else if (!isIdentifier) {
        // An import where the name is a keyword must have an alias
        expectedString(p2.lexer, BYTES_22_AS_22);
      }
      // Reject forbidden names
      if (isEvalOrArguments(originalName)) {
        const r = rangeOfIdentifier503(p2.source, name.loc);
        p2.log.error(p2.source, r, `Cannot use "${display(originalName)}" as an identifier here`);
      }
      items.push(new ClauseItem(alias, aliasLoc, name, originalName));
    }
    if (!p2.lexer.is(T.TComma)) break;
    if (p2.lexer.hasNewlineBefore) isSingleLine = false;
    next(p2.lexer);
    if (p2.lexer.hasNewlineBefore) isSingleLine = false;
  }
  if (p2.lexer.hasNewlineBefore) isSingleLine = false;
  expect(p2.lexer, T.TCloseBrace);
  return new ImportClause(fixedOf(items), isSingleLine, p.typescript && hadTypeOnlyImports);
}

export function parseExportClause(p: P): ExportClauseResult {
  const p2 = p;
  const items: ClauseItem[] = [];
  expect(p2.lexer, T.TOpenBrace);
  let isSingleLine: boolean = !p2.lexer.hasNewlineBefore;
  let firstNonIdentifierLoc: Loc = 0;
  let hadTypeOnlyExports: boolean = false;
  while (!p2.lexer.is(T.TCloseBrace)) {
    let alias: Bytes = parseClauseAlias(p2, BYTES_EXPORT);
    let aliasLoc: Loc = loc(p2.lexer);
    const name = new LocRef(aliasLoc, storeNameInRef(p2, alias));
    const originalName = alias;
    // The name can actually be a keyword if we're really an "export from"
    // statement. However, we won't know until later. Allow keywords as
    // identifiers for now and throw an error later if there's no "from".
    //
    //   // This is fine
    //   export { default } from 'path'
    //
    //   // This is a syntax error
    //   export { default }
    //
    if (!p2.lexer.is(T.TIdentifier) && firstNonIdentifierLoc === 0) firstNonIdentifierLoc = loc(p2.lexer);
    next(p2.lexer);
    if (p.typescript) {
      if (isText(alias, "type") && !p2.lexer.is(T.TComma) && !p2.lexer.is(T.TCloseBrace)) {
        if (isContextualKeyword(p2.lexer, BYTES_AS)) {
          next(p2.lexer);
          if (isContextualKeyword(p2.lexer, BYTES_AS)) {
            alias = parseClauseAlias(p2, BYTES_EXPORT);
            aliasLoc = loc(p2.lexer);
            next(p2.lexer);
            if (!p2.lexer.is(T.TComma) && !p2.lexer.is(T.TCloseBrace)) {
              // "export { type as as as }"
              // "export { type as as foo }"
              // "export { type as as 'foo' }"
              const it = attemptFailure(() => parseClauseAlias(p2, BYTES_EXPORT));
              hadTypeOnlyExports = true;
              next(p2.lexer);
            } else {
              // "export { type as as }"
              items.push(new ClauseItem(alias, aliasLoc, name, originalName));
            }
          } else if (!p2.lexer.is(T.TComma) && !p2.lexer.is(T.TCloseBrace)) {
            // "export { type as xxx }"
            // "export { type as 'xxx' }"
            alias = parseClauseAlias(p2, BYTES_EXPORT);
            aliasLoc = loc(p2.lexer);
            next(p2.lexer);
            items.push(new ClauseItem(alias, aliasLoc, name, originalName));
          } else {
            hadTypeOnlyExports = true;
          }
        } else {
          // The name can actually be a keyword if we're really an "export from"
          // statement. However, we won't know until later. Allow keywords as
          // identifiers for now and throw an error later if there's no "from".
          //
          //   // This is fine
          //   export { default } from 'path'
          //
          //   // This is a syntax error
          //   export { default }
          //
          if (!p2.lexer.is(T.TIdentifier) && firstNonIdentifierLoc === 0) firstNonIdentifierLoc = loc(p2.lexer);
          // "export { type xx }"
          // "export { type xx as yy }"
          // "export { type xx as if }"
          // "export { type default } from 'path'"
          // "export { type default as if } from 'path'"
          // "export { type xx as 'yy' }"
          // "export { type 'xx' } from 'mod'"
          const it = attemptFailure(() => parseClauseAlias(p2, BYTES_EXPORT));
          next(p2.lexer);
          if (isContextualKeyword(p2.lexer, BYTES_AS)) {
            next(p2.lexer);
            const it2 = attemptFailure(() => parseClauseAlias(p2, BYTES_EXPORT));
            next(p2.lexer);
          }
          hadTypeOnlyExports = true;
        }
      } else {
        if (isContextualKeyword(p2.lexer, BYTES_AS)) {
          next(p2.lexer);
          alias = parseClauseAlias(p2, BYTES_EXPORT);
          aliasLoc = loc(p2.lexer);
          next(p2.lexer);
        }
        items.push(new ClauseItem(alias, aliasLoc, name, originalName));
      }
    } else {
      if (isContextualKeyword(p2.lexer, BYTES_AS)) {
        next(p2.lexer);
        alias = parseClauseAlias(p2, BYTES_EXPORT);
        aliasLoc = loc(p2.lexer);
        next(p2.lexer);
      }
      items.push(new ClauseItem(alias, aliasLoc, name, originalName));
    }
    // we're done if there's no comma
    if (!p2.lexer.is(T.TComma)) break;
    if (p2.lexer.hasNewlineBefore) isSingleLine = false;
    next(p2.lexer);
    if (p2.lexer.hasNewlineBefore) isSingleLine = false;
  }
  if (p2.lexer.hasNewlineBefore) isSingleLine = false;
  expect(p2.lexer, T.TCloseBrace);
  // Throw an error here if we found a keyword earlier and this isn't an
  // "export from" statement after all
  if (firstNonIdentifierLoc !== 0 && !isContextualKeyword(p2.lexer, BYTES_FROM)) {
    const r = rangeOfIdentifier503(p2.source, firstNonIdentifierLoc);
    addLexerError(p2.lexer, r.loc, r.len, `Expected identifier but found "${display(p2.source.textForRange(r))}"`);
    throw new ThrownFailure(Failure.SyntaxError);
  }
  return new ExportClauseResult(fixedOf(items), isSingleLine, hadTypeOnlyExports);
}
