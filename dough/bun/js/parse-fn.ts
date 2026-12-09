import { fixedOf } from "dough";
import { NOTHING, isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Failure, ThrownFailure, attemptFailure } from "./base/failure.ts";
import { NO_REF, innerIndex } from "./base/ref.ts";
import { T, isTypeScriptAccessibilityModifier } from "./ast-lexer-tables.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import { SymbolKind } from "./ast-symbol.ts";
import { Level } from "./ast-op.ts";
import { SFunction, SReturn } from "./ast-s.ts";
import { Binding } from "./ast-binding.ts";
import { Arg, Fn, FnBody } from "./ast-g.ts";
import {
  skipTypeScriptType,
  skipTypeScriptTypeWithMetadata,
  skipTypescriptReturnType,
  skipTypescriptReturnTypeWithMetadata,
} from "./parse-skip-typescript.ts";
import { skipTypeScriptTypeParameters } from "./parse-skip-typescript-3.ts";
import { FnFlag, SourceRange } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { EArrow, EFunction } from "./ast-e.ts";
import { parseTypeScriptDecorators } from "./parse-typescript.ts";
import { Expr } from "./ast-expr.ts";
import { loc } from "./parser-lexer.ts";
import { expect, expectOrInsertSemicolon } from "./parser-lexer-2.ts";
import { next } from "./parser-lexer-3.ts";
import { range } from "./parser-lexer-4.ts";
import { ARGUMENTS_STR } from "./parser-parser.ts";
import {
  AwaitOrYield,
  FnOrArrowDataParse,
  LexicalDecl,
  ParseStatementOptions,
  lexicalDeclDefault,
  statementScopeDefault,
  statementScopeIsNamespace,
} from "./parser-parser-2.ts";
import { DeferredArrowArgErrors, ParseBindingOptions } from "./parser-parser-3.ts";
import { parseExpr } from "./parser-parse.ts";
import { parseBinding, parseStmtsUpTo } from "./parser-parse-2.ts";
import { MetadataKind, metadataDefault } from "./ast-ts.ts";
import type { Metadata } from "./ast-ts.ts";
import { P } from "./parser-p.ts";
import { newExprEFunction } from "./parser-p-3.ts";
import { forbidLexicalDecl, popAndDiscardScope, pushScopeForParsePass } from "./parser-p-6.ts";
import { newSymbol } from "./parser-p-7.ts";
import { declareBinding, declareSymbol, popScope, validateFunctionName } from "./parser-p-8.ts";
import { LocRef } from "./ast-nodes.ts";
import { ScopeKind } from "./ast-scope.ts";
import { NO_ARGS, NO_EXPRS, NO_STMTS, TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER } from "./tables.ts";

/** This assumes the "function" token has already been parsed */
export function parseFnStmt(p: P, loc2: Loc, opts: ParseStatementOptions, asyncRange: SourceRange | null): Stmt {
  const p2 = p;
  const isGenerator = p2.lexer.is(T.TAsterisk);
  const isAsync = asyncRange !== null;
  if (isGenerator) {
    // p.markSyntaxFeature(compat.Generator, p.lexer.Range())
    next(p2.lexer);
  } else if (isAsync) {
  }
  if (opts.lexicalDecl === LexicalDecl.Forbid) {
    forbidLexicalDecl(p2, loc2);
  } else if (opts.lexicalDecl === LexicalDecl.AllowFnInsideIf || opts.lexicalDecl === LexicalDecl.AllowFnInsideLabel) {
    if (opts.isTypescriptDeclare || isGenerator || isAsync) forbidLexicalDecl(p2, loc2);
  }
  let name: LocRef | null = null;
  let nameText: Bytes = NOTHING;
  // The name is optional for "export default function() {}" pseudo-statements
  if (!opts.isNameOptional || p2.lexer.is(T.TIdentifier)) {
    const nameLoc = loc(p2.lexer);
    nameText = p2.lexer.identifier;
    expect(p2.lexer, T.TIdentifier);
    // Difference
    const ref = newSymbol(p2, SymbolKind.Other, nameText);
    name = new LocRef(nameLoc, ref);
  }
  // Even anonymous functions can have TypeScript type parameters
  if (p.typescript) skipTypeScriptTypeParameters(p2, TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER);
  // Introduce a fake block scope for function declarations inside if statements
  let ifStmtScopeIndex: usize = 0;
  const hasIfScope = opts.lexicalDecl === LexicalDecl.AllowFnInsideIf;
  if (hasIfScope) ifStmtScopeIndex = pushScopeForParsePass(p2, ScopeKind.Block, loc2);
  const scopeIndex = pushScopeForParsePass(p2, ScopeKind.FunctionArgs, loc(p2.lexer));
  const func = parseFn(
    p2,
    name,
    new FnOrArrowDataParse(
      loc2,
      isAsync ? AwaitOrYield.AllowExpr : AwaitOrYield.AllowIdent,
      isGenerator ? AwaitOrYield.AllowExpr : AwaitOrYield.AllowIdent,
      false,
      false,
      false,
      false,
      opts.isTypescriptDeclare,
      false,
      false,
      false,
      false,
      DeferredArrowArgErrors.initial(),
      false,
      p.typescript,
      false,
    ),
  );
  p2.fnOrArrowDataParse.hasArgumentDecorators = false;
  if (p.typescript) {
    if (opts.isTypescriptDeclare || (func.flags & (1 << FnFlag.IsForwardDeclaration)) !== 0) {
      popAndDiscardScope(p2, scopeIndex);
      // Discard the fake block scope introduced above. A forward declaration
      // emits nothing (`S::TypeScript`), so the block must be removed from
      // `scopes_in_order` too — a plain `pop_scope()` only updates
      // `current_scope` and would leave the block orphaned in the scope order,
      // desyncing the visit pass (scope mismatch / pop past the topmost scope).
      if (hasIfScope) popAndDiscardScope(p2, ifStmtScopeIndex);
      if (opts.isTypescriptDeclare && statementScopeIsNamespace(opts.scope) && opts.isExport)
        p2.hasNonLocalExportDeclareInsideNamespace = true;
      return new Stmt(loc2, { kind: StmtTag.STypeScript });
    }
  }
  popScope(p2);
  // Only declare the function after we know if it had a body or not. Otherwise
  // TypeScript code such as this will double-declare the symbol:
  //
  //     function foo(): void;
  //     function foo(): void {}
  //
  if (name !== null) {
    const kind: SymbolKind = isGenerator || isAsync ? SymbolKind.GeneratorOrAsyncFunction : SymbolKind.HoistedFunction;
    name = name.withRef(declareSymbol(p2, kind, name.loc, nameText));
  }
  func.name = name;
  // flags is freshly built so unset → only insert when true
  if (hasIfScope) func.flags |= 1 << FnFlag.HasIfScope;
  if (opts.isExport) func.flags |= 1 << FnFlag.IsExport;
  // Balance the fake block scope introduced above
  if (hasIfScope) popScope(p2);
  return new Stmt(loc2, { kind: StmtTag.SFunction, value: new SFunction(func) });
}

export function parseFn(p: P, name: LocRef | null, opts: Own<FnOrArrowDataParse>): Fn {
  const p2 = p;
  let initialFlags: u8 = 0;
  if (opts.allowAwait === AwaitOrYield.AllowExpr) initialFlags |= 1 << FnFlag.IsAsync;
  if (opts.allowYield === AwaitOrYield.AllowExpr) initialFlags |= 1 << FnFlag.IsGenerator;
  const func = new Fn(name, loc(p2.lexer), NO_ARGS, new FnBody(-1, NO_STMTS), NO_REF, initialFlags, { kind: MetadataKind.MNone });
  expect(p2.lexer, T.TOpenParen);
  // Await and yield are not allowed in function arguments
  // `FnOrArrowDataParse` is `Clone`, so save/restore is a clone.
  const oldFnOrArrowData = p2.fnOrArrowDataParse.copy();
  if (opts.allowAwait === AwaitOrYield.AllowExpr) {
    p2.fnOrArrowDataParse.allowAwait = AwaitOrYield.ForbidAll;
  } else {
    p2.fnOrArrowDataParse.allowAwait = AwaitOrYield.AllowIdent;
  }
  if (opts.allowYield === AwaitOrYield.AllowExpr) {
    p2.fnOrArrowDataParse.allowYield = AwaitOrYield.ForbidAll;
  } else {
    p2.fnOrArrowDataParse.allowYield = AwaitOrYield.AllowIdent;
  }
  // Don't suggest inserting "async" before anything if "await" is found
  p2.fnOrArrowDataParse.needsAsyncLoc = -1;
  // If "super()" is allowed in the body, it's allowed in the arguments
  p2.fnOrArrowDataParse.allowSuperCall = opts.allowSuperCall;
  p2.fnOrArrowDataParse.allowSuperProperty = opts.allowSuperProperty;
  let restArg: boolean = false;
  let argHasDecorators: boolean = false;
  const args: Arg[] = [];
  while (!p2.lexer.is(T.TCloseParen)) {
    // Skip over "this" type annotations
    if (p.typescript && p2.lexer.is(T.TThis)) {
      next(p2.lexer);
      if (p2.lexer.is(T.TColon)) {
        next(p2.lexer);
        skipTypeScriptType(p2, Level.Lowest);
      }
      if (!p2.lexer.is(T.TComma)) break;
      next(p2.lexer);
      continue;
    }
    let tsDecorators: Fixed<Expr> = NO_EXPRS;
    if (opts.allowTsDecorators) {
      tsDecorators = parseTypeScriptDecorators(p2);
      if (tsDecorators.length !== 0) argHasDecorators = true;
    }
    if ((func.flags & (1 << FnFlag.HasRestArg)) === 0 && p2.lexer.is(T.TDotDotDot)) {
      // p.markSyntaxFeature
      next(p2.lexer);
      restArg = true;
      func.flags |= 1 << FnFlag.HasRestArg;
    }
    let isTypescriptCtorField: boolean = false;
    const isIdentifier = p2.lexer.is(T.TIdentifier);
    let text: Bytes = p2.lexer.identifier;
    let arg: Binding = parseBinding(p2, ParseBindingOptions.initial());
    let tsMetadata: Metadata = metadataDefault();
    if (p.typescript) {
      if (isIdentifier && opts.isConstructor) {
        for (;;) {
          if (p2.lexer.is(T.TIdentifier) || p2.lexer.is(T.TOpenBrace) || p2.lexer.is(T.TOpenBracket)) {
            if (!isTypeScriptAccessibilityModifier(text)) break;
            isTypescriptCtorField = true;
            // TypeScript requires an identifier binding
            if (!p2.lexer.is(T.TIdentifier)) expect(p2.lexer, T.TIdentifier);
            text = p2.lexer.identifier;
            // Re-parse the binding (the current binding is the TypeScript keyword)
            arg = parseBinding(p2, ParseBindingOptions.initial());
          } else {
            break;
          }
        }
      }
      // "function foo(a?) {}"
      if (p2.lexer.is(T.TQuestion)) next(p2.lexer);
      // "function foo(a: any) {}"
      if (p2.lexer.is(T.TColon)) {
        next(p2.lexer);
        if (!restArg) {
          if (
            p2.options.features.emitDecoratorMetadata &&
            opts.allowTsDecorators &&
            (opts.hasArgumentDecorators || opts.hasDecorators || argHasDecorators)
          ) {
            tsMetadata = skipTypeScriptTypeWithMetadata(p2, Level.Lowest);
          } else {
            skipTypeScriptType(p2, Level.Lowest);
          }
        } else {
          // rest parameter is always object, leave metadata as m_none
          skipTypeScriptType(p2, Level.Lowest);
        }
      }
    }
    const parseStmtOpts = ParseStatementOptions.initial();
    arg = declareBinding(p2, SymbolKind.Hoisted, arg, parseStmtOpts);
    let defaultValue: Expr | null = null;
    if ((func.flags & (1 << FnFlag.HasRestArg)) === 0 && p2.lexer.is(T.TEquals)) {
      // p.markSyntaxFeature
      next(p2.lexer);
      defaultValue = parseExpr(p2, Level.Comma);
    }
    args.push(new Arg(tsDecorators, arg, defaultValue, isTypescriptCtorField, tsMetadata));
    if (!p2.lexer.is(T.TComma)) break;
    if ((func.flags & (1 << FnFlag.HasRestArg)) !== 0) {
      // JavaScript does not allow a comma after a rest argument
      if (opts.isTypescriptDeclare) {
        // TypeScript does allow a comma after a rest argument in a "declare" context
        next(p2.lexer);
      } else {
        expect(p2.lexer, T.TCloseParen);
      }
      break;
    }
    next(p2.lexer);
    restArg = false;
  }
  if (args.length !== 0) func.args = fixedOf(args);
  // Reserve the special name "arguments" in this scope. This ensures that it
  // shadows any variable called "arguments" in any parent scopes. But only do
  // this if it wasn't already declared above because arguments are allowed to
  // be called "arguments", in which case the real "arguments" is inaccessible.
  if (p2.currentScope.members.get(ARGUMENTS_STR) === null) {
    func.argumentsRef = declareSymbol(p2, SymbolKind.Arguments, func.openParensLoc, ARGUMENTS_STR);
    p2.symbols[innerIndex(func.argumentsRef)].setMustNotBeRenamed(true);
  }
  expect(p2.lexer, T.TCloseParen);
  p2.fnOrArrowDataParse = oldFnOrArrowData;
  p2.fnOrArrowDataParse.hasArgumentDecorators = argHasDecorators;
  // "function foo(): any {}"
  if (p.typescript) {
    if (p2.lexer.is(T.TColon)) {
      next(p2.lexer);
      if (p2.options.features.emitDecoratorMetadata && opts.allowTsDecorators && (opts.hasArgumentDecorators || opts.hasDecorators)) {
        func.returnTsMetadata = skipTypescriptReturnTypeWithMetadata(p2);
      } else {
        skipTypescriptReturnType(p2);
      }
    } else if (p2.options.features.emitDecoratorMetadata && opts.allowTsDecorators && (opts.hasArgumentDecorators || opts.hasDecorators)) {
      if ((func.flags & (1 << FnFlag.IsAsync)) !== 0) {
        func.returnTsMetadata = { kind: MetadataKind.MPromise };
      } else {
        func.returnTsMetadata = { kind: MetadataKind.MUndefined };
      }
    }
  }
  // "function foo(): any;"
  if (opts.allowMissingBodyForTypeScript && !p2.lexer.is(T.TOpenBrace)) {
    expectOrInsertSemicolon(p2.lexer);
    func.flags |= 1 << FnFlag.IsForwardDeclaration;
    return func;
  }
  const tempOpts = opts;
  func.body = parseFnBody(p2, tempOpts);
  if (p2.lexer.hasReactHooksSuppressionBefore || p2.lexer.hasReactHooksBlockSuppression) {
    func.flags |= 1 << FnFlag.HasReactHooksSuppression;
    // next-line semantics: a suppression marks the enclosing top-level
    // function and is consumed; it never reaches that function's siblings.
    if (p2.fnOrArrowDataParse.isTopLevel) p2.lexer.hasReactHooksSuppressionBefore = false;
  }
  return func;
}

export function parseFnExpr(p: P, loc2: Loc, isAsync: boolean): Expr {
  const p2 = p;
  next(p2.lexer);
  const isGenerator = p2.lexer.is(T.TAsterisk);
  if (isGenerator) {
    // p.markSyntaxFeature()
    next(p2.lexer);
  } else if (isAsync) {
  }
  let name: LocRef | null = null;
  pushScopeForParsePass(p2, ScopeKind.FunctionArgs, loc2);
  // The name is optional
  if (p2.lexer.is(T.TIdentifier)) {
    const text = p2.lexer.identifier;
    // Don't declare the name "arguments" since it's shadowed and inaccessible
    const nameLoc = loc(p2.lexer);
    const ref =
      text.length !== 0 && !isSame(text, ARGUMENTS_STR)
        ? declareSymbol(p2, SymbolKind.HoistedFunction, nameLoc, text)
        : newSymbol(p2, SymbolKind.HoistedFunction, text);
    name = new LocRef(nameLoc, ref);
    next(p2.lexer);
  }
  // Even anonymous functions can have TypeScript type parameters
  if (p.typescript) skipTypeScriptTypeParameters(p2, TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER);
  const func = parseFn(
    p2,
    name,
    new FnOrArrowDataParse(
      loc2,
      isAsync ? AwaitOrYield.AllowExpr : AwaitOrYield.AllowIdent,
      isGenerator ? AwaitOrYield.AllowExpr : AwaitOrYield.AllowIdent,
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
    ),
  );
  p2.fnOrArrowDataParse.hasArgumentDecorators = false;
  validateFunctionName(p2, func);
  popScope(p2);
  return newExprEFunction(p2, new EFunction(func), loc2);
}

function parseFnBody(p: P, data: FnOrArrowDataParse): FnBody {
  const p2 = p;
  const oldFnOrArrowData = p2.fnOrArrowDataParse.copy();
  const oldAllowIn = p2.allowIn;
  p2.fnOrArrowDataParse = data.copy();
  p2.allowIn = true;
  const loc2 = loc(p2.lexer);
  let pushedScopeForFunctionBody: boolean = false;
  if (p2.lexer.is(T.TOpenBrace)) {
    pushScopeForParsePass(p2, ScopeKind.FunctionBody, loc(p2.lexer));
    pushedScopeForFunctionBody = true;
  }
  expect(p2.lexer, T.TOpenBrace);
  const opts = new ParseStatementOptions(null, lexicalDeclDefault(), statementScopeDefault(), false, false, false, false, false, true);
  const stmts = parseStmtsUpTo(p2, T.TCloseBrace, opts);
  next(p2.lexer);
  if (pushedScopeForFunctionBody) popScope(p2);
  p2.allowIn = oldAllowIn;
  p2.fnOrArrowDataParse = oldFnOrArrowData;
  return new FnBody(loc2, fixedOf(stmts));
}

export function parseArrowBody(p: P, args: Fixed<Arg>, data: FnOrArrowDataParse): EArrow {
  const p2 = p;
  const arrowLoc = loc(p2.lexer);
  // Newlines are not allowed before "=>"
  if (p2.lexer.hasNewlineBefore) {
    p2.log.error(p2.source, range(p2.lexer), 'Unexpected newline before "=>"');
    throw new ThrownFailure(Failure.SyntaxError);
  }
  expect(p2.lexer, T.TEqualsGreaterThan);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const opts = ParseStatementOptions.initial();
    arg.binding = declareBinding(p2, SymbolKind.Hoisted, arg.binding, opts);
  }
  // The ability to use "this" and "super()" is inherited by arrow functions
  data.allowSuperCall = p2.fnOrArrowDataParse.allowSuperCall;
  data.allowSuperProperty = p2.fnOrArrowDataParse.allowSuperProperty;
  data.isThisDisallowed = p2.fnOrArrowDataParse.isThisDisallowed;
  const argsSlice = args;
  if (p2.lexer.is(T.TOpenBrace)) {
    const body = parseFnBody(p2, data);
    p2.afterArrowBodyLoc = loc(p2.lexer);
    const hasReactHooksSuppression = p2.lexer.hasReactHooksSuppressionBefore || p2.lexer.hasReactHooksBlockSuppression;
    if (hasReactHooksSuppression && p2.fnOrArrowDataParse.isTopLevel) p2.lexer.hasReactHooksSuppressionBefore = false;
    return new EArrow(argsSlice, body, false, false, false, hasReactHooksSuppression);
  }
  const starts = p2.startsForParseOnly;
  if (starts !== null) starts.arrowExpressionBodies.set(arrowLoc, loc(p2.lexer));
  pushScopeForParsePass(p2, ScopeKind.FunctionBody, arrowLoc);
  const oldFnOrArrowData = p2.fnOrArrowDataParse.copy();
  p2.fnOrArrowDataParse = data.copy();
  let expr: Expr;
  const expr2 = attemptFailure(() => parseExpr(p2, Level.Comma));
  if (!(expr2 instanceof ThrownFailure)) {
    expr = expr2;
  } else {
    const err = expr2.error;
    // The error path returns without restoring fn_or_arrow_data_parse;
    // only the scope pop runs.
    popScope(p2);
    throw new ThrownFailure(err);
  }
  p2.fnOrArrowDataParse = oldFnOrArrowData;
  const retStmt = new Stmt(expr.loc, { kind: StmtTag.SReturn, value: new SReturn(expr) });
  const stmts = fixedOf<Stmt>([retStmt]);
  popScope(p2);
  const hasReactHooksSuppression = p2.lexer.hasReactHooksSuppressionBefore || p2.lexer.hasReactHooksBlockSuppression;
  if (hasReactHooksSuppression && p2.fnOrArrowDataParse.isTopLevel) p2.lexer.hasReactHooksSuppressionBefore = false;
  return new EArrow(argsSlice, new FnBody(arrowLoc, stmts), false, false, true, hasReactHooksSuppression);
}
