import { ch, fixedOf } from "dough";
import { bytesOf, isSame, isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Failure, ThrownFailure, attemptFailure, hasStack } from "./base/failure.ts";
import { addLexerError, storeNameInRef } from "./by-hand.ts";
import { T } from "./ast-lexer-tables.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import type { StmtData } from "./ast-stmt.ts";
import { SymbolKind } from "./ast-symbol.ts";
import { Level, levelLt, levelLte } from "./ast-op.ts";
import { isTsArrowFnJsx } from "./parser-typescript.ts";
import { ImportRecordTag } from "./ast-import-record.ts";
import { SComment, SDirective } from "./ast-s.ts";
import { Binding, BindingTag } from "./ast-binding.ts";
import { parseArrowBody, parseFnExpr } from "./parse-fn.ts";
import { Arg, Decl } from "./ast-g.ts";
import { skipTypeScriptType } from "./parse-skip-typescript.ts";
import { trySkipTypeScriptTypeParametersThenOpenParenWithBacktracking } from "./parse-skip-typescript-3.ts";
import { ENUM_SET_PROPERTY_NONE, PropertyFlag, SourceRange, locI } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { EArrow, EBigInt, NoTomlDateTimeKind } from "./ast-e.ts";
import { EString } from "./ast-e-2.ts";
import { EFlags, Expr, ExprTag } from "./ast-expr.ts";
import { parseStmt } from "./parse-stmt-3.ts";
import { Loader, loaderFromString } from "./ast-loader.ts";
import { BArray, BIdentifier, BObject, BProperty } from "./ast-b.ts";
import { isIdentifierOrKeyword, loc, restore, snapshot } from "./parser-lexer.ts";
import { expect } from "./parser-lexer-2.ts";
import { isContextualKeyword, next } from "./parser-lexer-3.ts";
import { range, toUtf8EString } from "./parser-lexer-4.ts";
import { SkipTypeParameterResult } from "./parser-parser.ts";
import { AwaitOrYield, FnOrArrowDataParse, LexicalDecl, ParenExprOpts, ParseStatementOptions, ParsedPath } from "./parser-parser-2.ts";
import { DeferredArrowArgErrors, ParseBindingOptions } from "./parser-parser-3.ts";
import { parseExpr, parseParenExpr, parseStringLiteral } from "./parser-parse.ts";
import { MetadataKind } from "./ast-ts.ts";
import { P, isJsxEnabled } from "./parser-p.ts";
import { newExprEArrow, newExprEBigInt, newExprEIdentifier, newExprEMissing, newExprENumber, newExprEString } from "./parser-p-3.ts";
import { pushScopeForParsePass } from "./parser-p-6.ts";
import { declareBinding, popScope } from "./parser-p-8.ts";
import { ArrayBinding, StrictModeKind } from "./ast-nodes.ts";
import { Scope, ScopeKind } from "./ast-scope.ts";
import { NO_EXPRS } from "./tables.ts";

const BYTES_LET = bytesOf("let");
const BYTES_ASSERT = bytesOf("assert");
const BYTES_USE_SPACE_STRICT = bytesOf("use strict");
const BYTES_USE_SPACE_ASM = bytesOf("use asm");
const BYTES_ASYNC = bytesOf("async");

export function parseBinding(p: P, opts: ParseBindingOptions): Binding {
  const p2 = p;
  if (!hasStack()) throw new ThrownFailure(Failure.StackOverflow);
  const loc2 = loc(p2.lexer);
  switch (p2.lexer.token as T) {
    case T.TIdentifier: {
      const name = p2.lexer.identifier;
      if (
        (p2.fnOrArrowDataParse.allowAwait !== AwaitOrYield.AllowIdent && isText(name, "await")) ||
        (p2.fnOrArrowDataParse.allowYield !== AwaitOrYield.AllowIdent && isText(name, "yield"))
      )
        p2.log.error(p2.source, range(p2.lexer), 'Cannot use "yield" or "await" here.');
      const ref = storeNameInRef(p2, name);
      next(p2.lexer);
      return new Binding(loc2, { kind: BindingTag.BIdentifier, value: new BIdentifier(ref) });
    }
    case T.TOpenBracket:
      if (!opts.isUsingStatement) {
        next(p2.lexer);
        let isSingleLine: boolean = !p2.lexer.hasNewlineBefore;
        const items: ArrayBinding[] = [];
        let hasSpread: boolean = false;
        // "in" expressions are allowed
        const oldAllowIn = p2.allowIn;
        p2.allowIn = true;
        while (!p2.lexer.is(T.TCloseBracket)) {
          if (p2.lexer.is(T.TComma)) {
            items.push(new ArrayBinding(new Binding(loc(p2.lexer), { kind: BindingTag.BMissing }), null));
          } else {
            if (p2.lexer.is(T.TDotDotDot)) {
              next(p2.lexer);
              hasSpread = true;
              // This was a bug in the ES2015 spec that was fixed in ES2016
              if (!p2.lexer.is(T.TIdentifier)) {
              }
            }
            const binding = parseBinding(p2, opts);
            let defaultValue: Expr | null = null;
            if (!hasSpread && p2.lexer.is(T.TEquals)) {
              next(p2.lexer);
              defaultValue = parseExpr(p2, Level.Comma);
            }
            items.push(new ArrayBinding(binding, defaultValue));
            // Commas after spread elements are not allowed
            if (hasSpread && p2.lexer.is(T.TComma)) {
              p2.log.error(p2.source, range(p2.lexer), 'Unexpected "," after rest pattern');
              throw new ThrownFailure(Failure.SyntaxError);
            }
          }
          if (!p2.lexer.is(T.TComma)) break;
          if (p2.lexer.hasNewlineBefore) isSingleLine = false;
          next(p2.lexer);
          if (p2.lexer.hasNewlineBefore) isSingleLine = false;
        }
        p2.allowIn = oldAllowIn;
        if (p2.lexer.hasNewlineBefore) isSingleLine = false;
        expect(p2.lexer, T.TCloseBracket);
        return new Binding(loc2, { kind: BindingTag.BArray, value: new BArray(fixedOf(items), hasSpread, isSingleLine) });
      }
      break;
    case T.TOpenBrace:
      if (!opts.isUsingStatement) {
        // p.markSyntaxFeature(compat.Destructuring, p.lexer.Range())
        next(p2.lexer);
        let isSingleLine: boolean = !p2.lexer.hasNewlineBefore;
        const properties: BProperty[] = [];
        // "in" expressions are allowed
        const oldAllowIn = p2.allowIn;
        p2.allowIn = true;
        while (!p2.lexer.is(T.TCloseBrace)) {
          const property = parsePropertyBinding(p2);
          const isSpread = (property.flags & (1 << PropertyFlag.IsSpread)) !== 0;
          properties.push(property);
          // Commas after spread elements are not allowed
          if (isSpread && p2.lexer.is(T.TComma)) {
            p2.log.error(p2.source, range(p2.lexer), 'Unexpected "," after rest pattern');
            throw new ThrownFailure(Failure.SyntaxError);
          }
          if (!p2.lexer.is(T.TComma)) break;
          if (p2.lexer.hasNewlineBefore) isSingleLine = false;
          next(p2.lexer);
          if (p2.lexer.hasNewlineBefore) isSingleLine = false;
        }
        p2.allowIn = oldAllowIn;
        if (p2.lexer.hasNewlineBefore) isSingleLine = false;
        const closeBraceLoc = loc(p2.lexer);
        expect(p2.lexer, T.TCloseBrace);
        return new Binding(loc2, { kind: BindingTag.BObject, value: new BObject(fixedOf(properties), isSingleLine, closeBraceLoc) });
      }
      break;
  }
  expect(p2.lexer, T.TIdentifier);
  return new Binding(loc2, { kind: BindingTag.BMissing });
}

function parsePropertyBinding(p: P): BProperty {
  const p2 = p;
  // Every match arm below assigns `key` (or `return`s) before any read.
  let key: Expr;
  let isComputed: boolean = false;
  switch (p2.lexer.token as T) {
    case T.TDotDotDot: {
      next(p2.lexer);
      const identRef = storeNameInRef(p2, p2.lexer.identifier);
      const value = new Binding(loc(p2.lexer), { kind: BindingTag.BIdentifier, value: new BIdentifier(identRef) });
      expect(p2.lexer, T.TIdentifier);
      return new BProperty(1 << PropertyFlag.IsSpread, newExprEMissing(p2, loc(p2.lexer)), value, null);
    }
    case T.TNumericLiteral:
      key = newExprENumber(p2, p2.lexer.number, loc(p2.lexer));
      // check for legacy octal literal
      next(p2.lexer);
      break;
    case T.TStringLiteral:
      key = parseStringLiteral(p2);
      break;
    case T.TBigIntegerLiteral:
      key = newExprEBigInt(p2, new EBigInt(p2.lexer.identifier), loc(p2.lexer));
      // p.markSyntaxFeature(compat.BigInt, p.lexer.Range())
      next(p2.lexer);
      break;
    case T.TOpenBracket:
      isComputed = true;
      next(p2.lexer);
      key = parseExpr(p2, Level.Comma);
      expect(p2.lexer, T.TCloseBracket);
      break;
    default: {
      const name = p2.lexer.identifier;
      const loc2 = loc(p2.lexer);
      if (!isIdentifierOrKeyword(p2.lexer)) expect(p2.lexer, T.TIdentifier);
      next(p2.lexer);
      key = newExprEString(p2, new EString(name, null, null, 0, false, false, NoTomlDateTimeKind.None), loc2);
      if (!p2.lexer.is(T.TColon) && !p2.lexer.is(T.TOpenParen)) {
        const ref = storeNameInRef(p2, name);
        const value = new Binding(loc2, { kind: BindingTag.BIdentifier, value: new BIdentifier(ref) });
        let defaultValue: Expr | null = null;
        if (p2.lexer.is(T.TEquals)) {
          next(p2.lexer);
          defaultValue = parseExpr(p2, Level.Comma);
        }
        return new BProperty(ENUM_SET_PROPERTY_NONE, key, value, defaultValue);
      }
    }
  }
  expect(p2.lexer, T.TColon);
  const value = parseBinding(p2, ParseBindingOptions.initial());
  let defaultValue: Expr | null = null;
  if (p2.lexer.is(T.TEquals)) {
    next(p2.lexer);
    defaultValue = parseExpr(p2, Level.Comma);
  }
  return new BProperty(isComputed ? 1 << PropertyFlag.IsComputed : ENUM_SET_PROPERTY_NONE, key, value, defaultValue);
}

export function parseAndDeclareDecls(p: P, kind: SymbolKind, opts: ParseStatementOptions): Decl[] {
  const p2 = p;
  const decls: Decl[] = [];
  for (;;) {
    // Forbid "let let" and "const let" but not "var let"
    if ((kind === SymbolKind.Other || kind === SymbolKind.Constant) && isContextualKeyword(p2.lexer, BYTES_LET))
      p2.log.error(p2.source, range(p2.lexer), 'Cannot use "let" as an identifier here');
    let value: Expr | null = null;
    let local: Binding = parseBinding(p2, new ParseBindingOptions(opts.isUsingStatement));
    local = declareBinding(p2, kind, local, opts);
    // Skip over types
    if (p.typescript) {
      // "let foo!"
      const isDefiniteAssignmentAssertion = p2.lexer.is(T.TExclamation) && !p2.lexer.hasNewlineBefore;
      if (isDefiniteAssignmentAssertion) next(p2.lexer);
      // "let foo: number"
      if (isDefiniteAssignmentAssertion || p2.lexer.is(T.TColon)) {
        expect(p2.lexer, T.TColon);
        skipTypeScriptType(p2, Level.Lowest);
      }
    }
    if (p2.lexer.is(T.TEquals)) {
      next(p2.lexer);
      value = parseExpr(p2, Level.Comma);
    }
    decls.push(new Decl(local, value));
    if (!p2.lexer.is(T.TComma)) break;
    next(p2.lexer);
  }
  return decls;
}

export function parsePath(p: P): ParsedPath {
  const p2 = p;
  const pathText = toUtf8EString(p2.lexer);
  const path = new ParsedPath(loc(p2.lexer), pathText.slice8(), false, ImportRecordTag.None, null);
  if (p2.lexer.is(T.TNoSubstitutionTemplateLiteral)) {
    next(p2.lexer);
  } else {
    expect(p2.lexer, T.TStringLiteral);
  }
  if (!p2.lexer.hasNewlineBefore && (isContextualKeyword(p2.lexer, BYTES_ASSERT) || p2.lexer.is(T.TWith))) {
    next(p2.lexer);
    expect(p2.lexer, T.TOpenBrace);
    let hasSeenEmbedTrue: boolean = false;
    while (!p2.lexer.is(T.TCloseBrace)) {
      let supportedAttribute: SupportedAttribute | null;
      brk: {
        // Parse the key
        if (isIdentifierOrKeyword(p2.lexer)) {
          if (isText(p2.lexer.identifier, "type")) {
            supportedAttribute = SupportedAttribute.Type;
            break brk;
          }
          if (isText(p2.lexer.identifier, "embed")) {
            supportedAttribute = SupportedAttribute.Embed;
            break brk;
          }
          if (isText(p2.lexer.identifier, "bunBakeGraph")) {
            supportedAttribute = SupportedAttribute.BunBakeGraph;
            break brk;
          }
        } else if (p2.lexer.is(T.TStringLiteral)) {
          const estr = toUtf8EString(p2.lexer);
          const stringLiteralText = estr.slice8();
          if (isText(stringLiteralText, "type")) {
            supportedAttribute = SupportedAttribute.Type;
            break brk;
          }
          if (isText(stringLiteralText, "embed")) {
            supportedAttribute = SupportedAttribute.Embed;
            break brk;
          }
          if (isText(stringLiteralText, "bunBakeGraph")) {
            supportedAttribute = SupportedAttribute.BunBakeGraph;
            break brk;
          }
        } else {
          expect(p2.lexer, T.TIdentifier);
        }
        supportedAttribute = null;
        break brk;
      }
      next(p2.lexer);
      expect(p2.lexer, T.TColon);
      expect(p2.lexer, T.TStringLiteral);
      const estr = toUtf8EString(p2.lexer);
      const stringLiteralText = estr.slice8();
      if (supportedAttribute !== null) {
        if (supportedAttribute === SupportedAttribute.Type) {
          const typeAttr = stringLiteralText;
          if (isText(typeAttr, "macro")) {
            path.isMacro = true;
          } else {
            const loader = loaderFromString(typeAttr);
            if (loader !== null) {
              path.loader = loader;
              if (loader === Loader.Sqlite && hasSeenEmbedTrue) path.loader = Loader.SqliteEmbedded;
            }
          }
        } else if (supportedAttribute === SupportedAttribute.Embed) {
          if (isText(stringLiteralText, "true")) {
            hasSeenEmbedTrue = true;
            const found = path.loader;
            if (found !== null && found === Loader.Sqlite) path.loader = Loader.SqliteEmbedded;
          }
        } else if (isText(stringLiteralText, "ssr")) {
          path.importTag = ImportRecordTag.BakeResolveToSsrGraph;
        } else {
          const r = range(p2.lexer);
          addLexerError(p2.lexer, r.loc, r.len, "'bunBakeGraph' can only be set to 'ssr'");
        }
      }
      if (!p2.lexer.is(T.TComma)) break;
      next(p2.lexer);
    }
    expect(p2.lexer, T.TCloseBrace);
  }
  return path;
}

const enum SupportedAttribute {
  Type,
  Embed,
  BunBakeGraph,
}

/**
 * What the string literal statement at `loc`, a member of a directive prologue, becomes:
 * an `S::Directive`, or an `S::Empty` when it is dropped. `None` leaves it as it is.
 * `is_prologue` is false for the string that `keep_directives` keeps at the start of a
 * list that has no prologue: it does not make the code strict.
 */
function directiveData(p: P, loc: Loc, string: EString, isPrologue: boolean): StmtData | null {
  "use cold";
  const p2 = p;
  const source = p2.source;
  const dropped: StmtData | null = { kind: StmtTag.SEmpty };
  const isUseStrict = isPrologue && isUseStrictToken(source.contents, loc);
  if (isUseStrict) markUseStrict(p2.currentScope);
  let value: Bytes;
  if (p2.options.keepDirectives) {
    value = stringTokenText(source.contents, loc);
  } else {
    if (!isUseStrict && string.eqlComptime(BYTES_USE_SPACE_STRICT)) {
      // `"use\x20strict"` has the value of a Use Strict Directive but is not one, and
      // the printer writes the value. As the last statement of a REPL line it stays a
      // string expression, which is the result of the line.
      if (p2.options.replMode && p2.currentScope === p2.moduleScope && p2.lexer.is(T.TEndOfFile)) return null;
      return dropped;
    }
    if (string.eqlComptime(BYTES_USE_SPACE_ASM) && !p2.options.replMode) {
      // In the REPL the directive stays a string
      // statement so it evaluates as the result,
      // like node ('use asm' prints 'use asm').
      return dropped;
    }
    value = string.string();
  }
  const directive = new SDirective(value);
  return new Stmt(loc, { kind: StmtTag.SDirective, value: directive }).data;
}

export function parseStmtsUpTo(p: P, eend: T, opts: ParseStatementOptions): Stmt[] {
  const p2 = p;
  const opts2 = opts.copy();
  const stmts: Stmt[] = [];
  let returnWithoutSemicolonStart: i32 = -1;
  opts2.lexicalDecl = LexicalDecl.AllowAll;
  const isPrologue = opts2.allowDirectivePrologue;
  opts2.allowDirectivePrologue = false;
  // `keep_directives` keeps the string that starts any list of statements, as it is written.
  let isDirectivePrologue: boolean = isPrologue || p2.options.keepDirectives;
  for (;;) {
    for (const comment of p2.lexer.commentsToPreserveBefore) {
      const loc2 = loc(p2.lexer);
      stmts.push(new Stmt(loc2, { kind: StmtTag.SComment, value: new SComment(comment.text) }));
    }
    p2.lexer.commentsToPreserveBefore.length = 0;
    if (p2.lexer.token === eend) break;
    const currentOpts = opts2.copy();
    let stmt: Stmt = parseStmt(p2, currentOpts);
    // Skip TypeScript types entirely
    if (p.typescript) {
      const data = stmt.data;
      if (data.kind === StmtTag.STypeScript) continue;
    }
    const data = stmt.data;
    let skip: boolean = data.kind === StmtTag.SEmpty;
    // Parse one or more directives at the beginning
    if (isDirectivePrologue) {
      isDirectivePrologue = false;
      const data2 = stmt.data;
      if (data2.kind === StmtTag.SExpr) {
        const expr = data2.value;
        const data3 = expr.value.data;
        if (data3.kind === ExprTag.EString && !data3.value.preferTemplate && expr.value.loc === stmt.loc) {
          const str = data3.value;
          isDirectivePrologue = true;
          const string = str;
          const data4 = directiveData(p2, stmt.loc, string, isPrologue);
          if (data4 !== null) {
            if (data4.kind === StmtTag.SEmpty) {
              skip = true;
            } else {
              skip = false;
            }
            stmt = stmt.withData(data4);
          }
        }
      }
    }
    if (!skip) stmts.push(stmt);
    // Warn about ASI and return statements. Here's an example of code with
    // this problem: https://github.com/rollup/rollup/issues/3729
    if (!p2.options.suppressWarningsAboutWeirdCode) {
      let needsCheck: boolean = true;
      const data2 = stmt.data;
      if (data2.kind === StmtTag.SReturn) {
        const ret = data2.value;
        if (ret.value === null && !p2.latestReturnHadSemicolon) {
          returnWithoutSemicolonStart = stmt.loc;
          needsCheck = false;
        }
      }
      if (needsCheck && returnWithoutSemicolonStart !== -1) {
        const data3 = stmt.data;
        if (data3.kind === StmtTag.SExpr)
          p2.log.warningAt(
            p2.source,
            returnWithoutSemicolonStart + 6,
            "The following expression is not returned because of an automatically-inserted semicolon",
          );
        returnWithoutSemicolonStart = -1;
      }
    }
  }
  return stmts;
}

/**
 * One-token lookahead: advance past the current token, evaluate `pred`,
 * then unconditionally restore the lexer (including `is_log_disabled`).
 */
export function nextTokenMatches(p: P, pred: (a: P) => boolean): boolean {
  "use inline";
  const oldLexer = snapshot(p.lexer);
  p.lexer.isLogDisabled = true;
  const next2 = attemptFailure(() => next(p.lexer));
  const result = !(next2 instanceof ThrownFailure) && pred(p);
  restore(p.lexer, oldLexer);
  return result;
}

function checkForArrowAfterTheCurrentToken(p: P): boolean {
  "use inline";
  return nextTokenMatches(p, (p2: P): boolean => p2.lexer.is(T.TEqualsGreaterThan));
}

/**
 * This parses an expression. This assumes we've already parsed the "async"
 * keyword and are currently looking at the following token.
 */
export function parseAsyncPrefixExpr(p: P, asyncRange: SourceRange, level: Level, flags: EFlags): Expr {
  const p2 = p;
  const starts = p2.startsForParseOnly;
  if (starts !== null) starts.asyncArrowParameters.set(asyncRange.loc, loc(p2.lexer));
  // "async function() {}"
  if (!p2.lexer.hasNewlineBefore && p2.lexer.is(T.TFunction)) return parseFnExpr(p2, asyncRange.loc, true);
  // Check the precedence level to avoid parsing an arrow function in
  // "new async () => {}". This also avoids parsing "new async()" as
  // "new (async())()" instead.
  if (!p2.lexer.hasNewlineBefore && levelLt(level, Level.Member)) {
    switch (p2.lexer.token as T) {
      case T.TEqualsGreaterThan:
        if (levelLte(level, Level.Assign)) {
          const asyncRef = storeNameInRef(p2, BYTES_ASYNC);
          const argBinding = new Binding(asyncRange.loc, { kind: BindingTag.BIdentifier, value: new BIdentifier(asyncRef) });
          const args = fixedOf([new Arg(NO_EXPRS, argBinding, null, false, { kind: MetadataKind.MNone })]);
          pushScopeForParsePass(p2, ScopeKind.FunctionArgs, asyncRange.loc);
          const data = new FnOrArrowDataParse(
            asyncRange.loc,
            AwaitOrYield.AllowIdent,
            AwaitOrYield.AllowIdent,
            false,
            false,
            false,
            false,
            false,
            false,
            false,
            false,
            false,
            DeferredArrowArgErrors.initial(),
            false,
            false,
            false,
          );
          const arrowBody = parseArrowBody(p2, args, data);
          popScope(p2);
          return newExprEArrow(p2, arrowBody, asyncRange.loc);
        }
        break;
      case T.TIdentifier:
        if (levelLte(level, Level.Assign)) {
          // In TypeScript, "async <ident>" not followed by "=>" treats "async" as
          // a plain identifier (e.g. "async as T"), matching tsc's two-token
          // lookahead in isUnParenthesizedAsyncArrowFunctionWorker (TypeScript#8444).
          const isArrowFn = !p.typescript || checkForArrowAfterTheCurrentToken(p2);
          if (isArrowFn) {
            const ref = storeNameInRef(p2, p2.lexer.identifier);
            const argLoc = loc(p2.lexer);
            const argBinding = new Binding(argLoc, { kind: BindingTag.BIdentifier, value: new BIdentifier(ref) });
            const args = fixedOf([new Arg(NO_EXPRS, argBinding, null, false, { kind: MetadataKind.MNone })]);
            next(p2.lexer);
            pushScopeForParsePass(p2, ScopeKind.FunctionArgs, asyncRange.loc);
            const data = new FnOrArrowDataParse(
              args[0].binding.loc,
              AwaitOrYield.AllowExpr,
              AwaitOrYield.AllowIdent,
              false,
              false,
              false,
              false,
              false,
              false,
              false,
              false,
              false,
              DeferredArrowArgErrors.initial(),
              false,
              false,
              false,
            );
            // Pop the scope on the error path too.
            let arrowBody: EArrow;
            const arrowBody2 = attemptFailure(() => parseArrowBody(p2, args, data));
            if (!(arrowBody2 instanceof ThrownFailure)) {
              arrowBody = arrowBody2;
            } else {
              const e = arrowBody2.error;
              popScope(p2);
              throw new ThrownFailure(e);
            }
            arrowBody.isAsync = true;
            popScope(p2);
            return newExprEArrow(p2, arrowBody, asyncRange.loc);
          }
        }
        break;
      case T.TOpenParen:
        next(p2.lexer);
        return parseParenExpr(p2, asyncRange.loc, level, new ParenExprOpts(true, false, flags === EFlags.AfterQuestionAndBeforeColon));
      case T.TLessThan:
        if (p.typescript && (!isJsxEnabled(p2) || isTsArrowFnJsx(p2))) {
          const result = trySkipTypeScriptTypeParametersThenOpenParenWithBacktracking(p2);
          if (result !== SkipTypeParameterResult.DidNotSkipAnything) {
            next(p2.lexer);
            return parseParenExpr(
              p2,
              asyncRange.loc,
              level,
              new ParenExprOpts(true, result === SkipTypeParameterResult.DefinitelyTypeParameters, false),
            );
          }
        }
        break;
    }
  }
  // "async"
  // "async + 1"
  const asyncRef = storeNameInRef(p2, BYTES_ASYNC);
  return newExprEIdentifier(p2, asyncRef, asyncRange.loc);
}

/**
 * A Use Strict Directive is the token `"use strict"` or `'use strict'`. An escape or a line
 * continuation gives the same string value but no directive.
 */
function isUseStrictToken(contents: Uint8Array, loc: Loc): boolean {
  const start = locI(loc) + 1;
  const end = start + RAW.length;
  let holds = false;
  if (start <= end && end <= contents.length && isSame(contents.subarray(start, end), RAW)) {
    const i = locI(loc);
    if ((end < contents.length ? contents[end] : null) === (i < contents.length ? contents[i] : null)) holds = true;
  }
  return holds;
}

const RAW: Bytes = bytesOf("use strict");

/** What a Use Strict Directive does to the scope of the body it starts. */
function markUseStrict(scope: Scope): void {
  scope.strictMode = StrictModeKind.ExplicitStrictMode;
  // The directive of a function body also makes its parameters strict:
  // `function f(arguments) { "use strict" }` is a syntax error.
  let parent2: Scope;
  if (scope.kind === ScopeKind.FunctionBody) {
    const parent = scope.parent;
    if (
      parent !== null &&
      ((parent2 = parent), parent2.kind === ScopeKind.FunctionArgs) &&
      parent2.strictMode === StrictModeKind.SloppyMode
    ) {
      // The scopes that they already hold follow in `hoist_symbols`: this attempt at a function can still be abandoned.
      parent2.strictMode = StrictModeKind.ExplicitStrictMode;
      return;
    }
  }
}

/** The text between the quotes of the string literal token at `loc`, as it is written. */
function stringTokenText<A extends Uint8Array>(contents: A, loc: Loc): View<A> {
  const text = contents.subarray(locI(loc));
  let end: usize = 1;
  while (end < text.length && text[end] !== text[0]) end += 1 + (text[end] === ch("\\") ? 1 : 0);
  return text.subarray(1, Math.min(end, text.length)) as View<A>;
}
