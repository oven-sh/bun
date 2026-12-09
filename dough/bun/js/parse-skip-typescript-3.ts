import { bytesOf, display } from "../rust/bytes.ts";
import { placeIn } from "../rust/rows.ts";
import { Failure, ThrownFailure, attemptFailure } from "./base/failure.ts";
import { T } from "./ast-lexer-tables.ts";
import { Level } from "./ast-op.ts";
import { SkipTypeOptions, canFollowTypeArgumentsInExpression } from "./parser-typescript.ts";
import { parseExportClause } from "./parse-import-export.ts";
import { parseArrowBody } from "./parse-fn.ts";
import { skipTypeScriptType, skipTypescriptFnArgs, skipTypescriptReturnType } from "./parse-skip-typescript.ts";
import { skipTypeScriptObjectType, skipTypeScriptTypeWithOpts } from "./parse-skip-typescript-2.ts";
import { SOURCE_RANGE_NONE, SourceRange } from "./ast.ts";
import { restore, snapshot } from "./parser-lexer.ts";
import { expect, expectContextualKeyword, expectGreaterThan, expectLessThan, expectOrInsertSemicolon } from "./parser-lexer-2.ts";
import { isContextualKeyword, next } from "./parser-lexer-3.ts";
import { range } from "./parser-lexer-4.ts";
import { expectInsideJsxElement } from "./parser-lexer-5.ts";
import { SkipTypeParameterResult } from "./parser-parser.ts";
import { FnOrArrowDataParse, ParseStatementOptions, statementScopeIsModule } from "./parser-parser-2.ts";
import { parseClauseAlias } from "./parser-parse.ts";
import { parsePath } from "./parser-parse-2.ts";
import { P } from "./parser-p.ts";
import { markTypeScriptOnly } from "./parser-p-6.ts";
import { parserSnapshot, restoreParserSnapshot } from "./parser-p-11.ts";
import {
  NO_ARGS,
  TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER,
  TYPE_PARAMETER_FLAG_ALLOW_EMPTY_TYPE_PARAMETERS,
  TYPE_PARAMETER_FLAG_ALLOW_IN_OUT_VARIANCE_ANNOTATIONS,
} from "./tables.ts";

const BYTES_OUT = bytesOf("out");
const BYTES_FROM = bytesOf("from");
const BYTES_AS = bytesOf("as");
const BYTES_EXPORT = bytesOf("export");
const BYTES_IMPLEMENTS = bytesOf("implements");

export function skipTypeScriptTypeParameters(p: P, flags: u8): SkipTypeParameterResult {
  markTypeScriptOnly(p);
  if (!p.lexer.is(T.TLessThan)) return SkipTypeParameterResult.DidNotSkipAnything;
  let result: SkipTypeParameterResult = SkipTypeParameterResult.CouldBeTypeCast;
  next(p.lexer);
  if (p.lexer.is(T.TGreaterThan) && (flags & TYPE_PARAMETER_FLAG_ALLOW_EMPTY_TYPE_PARAMETERS) !== 0) {
    next(p.lexer);
    return SkipTypeParameterResult.DefinitelyTypeParameters;
  }
  for (;;) {
    let hasIn: boolean = false;
    let hasOut: boolean = false;
    let expectIdentifier: boolean = true;
    let invalidModifierRange: SourceRange = SOURCE_RANGE_NONE;
    // Scan over a sequence of "in" and "out" modifiers (a.k.a. optional
    // variance annotations) as well as "const" modifiers
    for (;;) {
      if (p.lexer.is(T.TConst)) {
        if (invalidModifierRange.len === 0 && (flags & TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER) === 0) {
          // Valid:
          //   "class Foo<const T> {}"
          // Invalid:
          //   "interface Foo<const T> {}"
          invalidModifierRange = range(p.lexer);
        }
        result = SkipTypeParameterResult.DefinitelyTypeParameters;
        next(p.lexer);
        expectIdentifier = true;
        continue;
      }
      if (p.lexer.is(T.TIn)) {
        if (invalidModifierRange.len === 0 && ((flags & TYPE_PARAMETER_FLAG_ALLOW_IN_OUT_VARIANCE_ANNOTATIONS) === 0 || hasIn || hasOut)) {
          // Valid:
          //   "type Foo<in T> = T"
          // Invalid:
          //   "type Foo<in in T> = T"
          //   "type Foo<out in T> = T"
          invalidModifierRange = range(p.lexer);
        }
        next(p.lexer);
        hasIn = true;
        expectIdentifier = true;
        continue;
      }
      if (isContextualKeyword(p.lexer, BYTES_OUT)) {
        const r = range(p.lexer);
        if (invalidModifierRange.len === 0 && (flags & TYPE_PARAMETER_FLAG_ALLOW_IN_OUT_VARIANCE_ANNOTATIONS) === 0) {
          // Valid:
          //   "type Foo<out T> = T"
          // Invalid:
          //   "type Foo<out out T> = T"
          //   "type Foo<in out T> = T"
          invalidModifierRange = r;
        }
        next(p.lexer);
        if (invalidModifierRange.len === 0 && hasOut && (p.lexer.is(T.TIn) || p.lexer.is(T.TIdentifier))) {
          // Valid:
          //   "type Foo<out T> = T"
          //   "type Foo<out out> = T"
          //   "type Foo<out out, T> = T"
          //   "type Foo<out out = T> = T"
          //   "type Foo<out out extends T> = T"
          // Invalid:
          //   "type Foo<out out in T> = T"
          //   "type Foo<out out T> = T"
          invalidModifierRange = r;
        }
        hasOut = true;
        expectIdentifier = false;
        continue;
      }
      break;
    }
    // Only report an error for the first invalid modifier
    if (invalidModifierRange.len > 0)
      p.log.error(
        p.source,
        invalidModifierRange,
        `The modifier "${display(p.source.textForRange(invalidModifierRange))}" is not valid here`,
      );
    // expectIdentifier => Mandatory identifier (e.g. after "type Foo <in ___")
    // !expectIdentifier => Optional identifier (e.g. after "type Foo <out ___" since "out" may be the identifier)
    if (expectIdentifier || p.lexer.is(T.TIdentifier)) expect(p.lexer, T.TIdentifier);
    // "class Foo<T extends number> {}"
    if (p.lexer.is(T.TExtends)) {
      result = SkipTypeParameterResult.DefinitelyTypeParameters;
      next(p.lexer);
      skipTypeScriptType(p, Level.Lowest);
    }
    // "class Foo<T = void> {}"
    if (p.lexer.is(T.TEquals)) {
      result = SkipTypeParameterResult.DefinitelyTypeParameters;
      next(p.lexer);
      skipTypeScriptType(p, Level.Lowest);
    }
    if (!p.lexer.is(T.TComma)) break;
    next(p.lexer);
    if (p.lexer.is(T.TGreaterThan)) {
      result = SkipTypeParameterResult.DefinitelyTypeParameters;
      break;
    }
  }
  expectGreaterThan(false, p.lexer);
  return result;
}

export function skipTypeScriptTypeStmt(p: P, opts: ParseStatementOptions): void {
  if (opts.isExport) {
    if (p.lexer.is(T.TOpenBrace)) {
      // "export type {foo}"
      // "export type {foo} from 'bar'"
      parseExportClause(p);
      if (isContextualKeyword(p.lexer, BYTES_FROM)) {
        next(p.lexer);
        parsePath(p);
      }
      expectOrInsertSemicolon(p.lexer);
      return;
    }
    if (p.lexer.is(T.TAsterisk)) {
      // https://github.com/microsoft/TypeScript/pull/52217
      // - export type * as Foo from 'bar';
      // - export type Foo from 'bar';
      next(p.lexer);
      if (isContextualKeyword(p.lexer, BYTES_AS)) {
        // "export type * as ns from 'path'"
        next(p.lexer);
        parseClauseAlias(p, BYTES_EXPORT);
        next(p.lexer);
      }
      expectContextualKeyword(p.lexer, BYTES_FROM);
      parsePath(p);
      expectOrInsertSemicolon(p.lexer);
      return;
    }
  }
  const name = p.lexer.identifier;
  expect(p.lexer, T.TIdentifier);
  if (statementScopeIsModule(opts.scope)) {
    const result = p.localTypeNames.set(name, true);
  }
  skipTypeScriptTypeParameters(p, TYPE_PARAMETER_FLAG_ALLOW_IN_OUT_VARIANCE_ANNOTATIONS | TYPE_PARAMETER_FLAG_ALLOW_EMPTY_TYPE_PARAMETERS);
  expect(p.lexer, T.TEquals);
  skipTypeScriptType(p, Level.Lowest);
  expectOrInsertSemicolon(p.lexer);
}

export function skipTypeScriptInterfaceStmt(p: P, opts: ParseStatementOptions): void {
  const name = p.lexer.identifier;
  expect(p.lexer, T.TIdentifier);
  if (statementScopeIsModule(opts.scope)) {
    const result = p.localTypeNames.set(name, true);
  }
  skipTypeScriptTypeParameters(p, TYPE_PARAMETER_FLAG_ALLOW_IN_OUT_VARIANCE_ANNOTATIONS | TYPE_PARAMETER_FLAG_ALLOW_EMPTY_TYPE_PARAMETERS);
  if (p.lexer.is(T.TExtends)) {
    next(p.lexer);
    for (;;) {
      skipTypeScriptType(p, Level.Lowest);
      if (!p.lexer.is(T.TComma)) break;
      next(p.lexer);
    }
  }
  if (isContextualKeyword(p.lexer, BYTES_IMPLEMENTS)) {
    next(p.lexer);
    for (;;) {
      skipTypeScriptType(p, Level.Lowest);
      if (!p.lexer.is(T.TComma)) break;
      next(p.lexer);
    }
  }
  skipTypeScriptObjectType(p);
}

export function skipTypeScriptTypeArguments<
  IS_INSIDE_JSX_ELEMENT extends Exact<boolean>,
  IS_PARSE_TYPE_ARGUMENTS_IN_EXPRESSION extends Exact<boolean>,
>(isInsideJsxElement: IS_INSIDE_JSX_ELEMENT, isParseTypeArgumentsInExpression: IS_PARSE_TYPE_ARGUMENTS_IN_EXPRESSION, p: P): boolean {
  markTypeScriptOnly(p);
  if (
    !p.lexer.is(T.TLessThan) &&
    !p.lexer.is(T.TLessThanEquals) &&
    !p.lexer.is(T.TLessThanLessThan) &&
    !p.lexer.is(T.TLessThanLessThanEquals)
  )
    return false;
  expectLessThan(false, p.lexer);
  for (;;) {
    skipTypeScriptType(p, Level.Lowest);
    if (!p.lexer.is(T.TComma)) break;
    next(p.lexer);
  }
  // This type argument list must end with a ">"
  if (!isParseTypeArgumentsInExpression) {
    // Normally TypeScript allows any token starting with ">". For example,
    // "Array<Array<number>>()" is a type argument list even though there's
    // a ">>" token, because ">>" starts with ">".
    expectGreaterThan(isInsideJsxElement, p.lexer);
  } else if (isInsideJsxElement) {
    expectInsideJsxElement(p.lexer, T.TGreaterThan);
  } else {
    expect(p.lexer, T.TGreaterThan);
  }
  return true;
}

function lexerBacktrackerBoolBool(p: P, func: (a: P) => boolean): boolean {
  markTypeScriptOnly(p);
  // The Lexer
  // holds `&mut Log`, so backtracking goes through a POD `LexerSnapshot` + `restore()`.
  const oldLexer = snapshot(p.lexer);
  const oldLogDisabled = p.lexer.isLogDisabled;
  p.lexer.isLogDisabled = true;
  let backtrack: boolean = false;
  let exhausted: Failure | null = null;
  const it = attemptFailure(() => func(p));
  if (it instanceof ThrownFailure) {
    const err = it.error;
    backtrack = true;
    if (err === Failure.StackOverflow || err === Failure.OutOfMemory) exhausted = err;
  }
  if (backtrack) restore(p.lexer, oldLexer);
  p.lexer.isLogDisabled = oldLogDisabled;
  if (exhausted !== null) {
    const err = exhausted;
    throw new ThrownFailure(err);
  }
  return !backtrack;
}

function lexerBacktrackerBoolNothing(p: P, func: (a: P) => void): boolean {
  markTypeScriptOnly(p);
  // The Lexer
  // holds `&mut Log`, so backtracking goes through a POD `LexerSnapshot` + `restore()`.
  const oldLexer = snapshot(p.lexer);
  const oldLogDisabled = p.lexer.isLogDisabled;
  p.lexer.isLogDisabled = true;
  let backtrack: boolean = false;
  let exhausted: Failure | null = null;
  const it = attemptFailure(() => func(p));
  if (it instanceof ThrownFailure) {
    const err = it.error;
    backtrack = true;
    if (err === Failure.StackOverflow || err === Failure.OutOfMemory) exhausted = err;
  }
  if (backtrack) restore(p.lexer, oldLexer);
  p.lexer.isLogDisabled = oldLogDisabled;
  if (exhausted !== null) {
    const err = exhausted;
    throw new ThrownFailure(err);
  }
  return !backtrack;
}

function lexerBacktrackerResult(p: P, func: (a: P) => SkipTypeParameterResult): SkipTypeParameterResult {
  markTypeScriptOnly(p);
  const oldLexer = snapshot(p.lexer);
  const oldLogDisabled = p.lexer.isLogDisabled;
  p.lexer.isLogDisabled = true;
  let backtrack: boolean = false;
  let exhausted: Failure | null = null;
  let result: SkipTypeParameterResult;
  const it = attemptFailure(() => func(p));
  if (!(it instanceof ThrownFailure)) {
    result = it;
  } else {
    const err = it.error;
    backtrack = true;
    if (err === Failure.StackOverflow || err === Failure.OutOfMemory) exhausted = err;
    result = SkipTypeParameterResult.DidNotSkipAnything;
  }
  if (backtrack) restore(p.lexer, oldLexer);
  p.lexer.isLogDisabled = oldLogDisabled;
  if (exhausted !== null) {
    const err = exhausted;
    throw new ThrownFailure(err);
  }
  return result;
}

function skipTypeScriptTypeParametersThenOpenParenWithBacktracking(p: P): SkipTypeParameterResult {
  const result: SkipTypeParameterResult = skipTypeScriptTypeParameters(p, TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER);
  if (!p.lexer.is(T.TOpenParen)) throw new ThrownFailure(Failure.Backtrack);
  return result;
}

function skipTypeScriptConstraintOfInferTypeWithBacktracking(p: P, flags: u8): boolean {
  expect(p.lexer, T.TExtends);
  skipTypeScriptTypeWithOpts(false, p, Level.Prefix, 1 << SkipTypeOptions.DisallowConditionalTypes, null);
  if ((flags & (1 << SkipTypeOptions.DisallowConditionalTypes)) === 0 && p.lexer.is(T.TQuestion))
    throw new ThrownFailure(Failure.Backtrack);
  return true;
}

function skipTypeScriptArrowArgsWithBacktracking(p: P): boolean {
  skipTypescriptFnArgs(p);
  const result = attemptFailure(() => expect(p.lexer, T.TEqualsGreaterThan));
  if (result instanceof ThrownFailure) throw new ThrownFailure(Failure.Backtrack);
  return true;
}

function skipTypeScriptTypeArgumentsWithBacktracking(p: P): boolean {
  if (skipTypeScriptTypeArguments(false, true, p)) if (!canFollowTypeArgumentsInExpression(p)) throw new ThrownFailure(Failure.Backtrack);
  return true;
}

function skipTypeScriptArrowReturnTypeWithBacktracking(p: P): void {
  expect(p.lexer, T.TColon);
  skipTypescriptReturnType(p);
  // Check the token after this and backtrack if it's the wrong one
  if (!p.lexer.is(T.TEqualsGreaterThan)) throw new ThrownFailure(Failure.Backtrack);
}

/**
 * Whether the ":" after a parenthesized expression that sits between the
 * "?" and ":" of a conditional starts an arrow function return type. The
 * TypeScript compiler parses the whole arrow function and keeps it only
 * when another ":" follows its body:
 *
 *   x = a ? (b) : c => d;      // "(b)" is an expression, ":" pairs with "?"
 *   y = a ? (b) : c => d : e;  // "(b) : c => d" is an arrow function
 *
 * The body is parsed here and thrown away, then parsed again by the
 * caller when this returns true. Parsing an expression mutates parser
 * state, so the whole parser is restored from a snapshot. The current
 * scope is the arrow's `FunctionArgs` scope; no arguments are declared so
 * that its members stay untouched. The outcome is memoized by the offset
 * of the ":" in `ts_conditional_arrow_attempts`, so the real parse does not
 * repeat the attempts nested inside the body.
 */
export function isTypeScriptArrowReturnTypeAfterQuestionAndBeforeColon(p: P, arrowData: FnOrArrowDataParse): boolean {
  markTypeScriptOnly(p);
  const memoKey = p.lexer.start >>> 0;
  const place = placeIn(p.tsConditionalArrowAttempts, (x: u32) => (x >>> 1) - memoKey);
  if (place >= 0) return (p.tsConditionalArrowAttempts[place] & 1) === 1;
  const snapshot = parserSnapshot(p);
  p.lexer.isLogDisabled = true;
  // Metadata looks up type names, which adds unbound symbols to the module scope.
  const emitDecoratorMetadata = p.options.features.emitDecoratorMetadata;
  p.options.features.emitDecoratorMetadata = false;
  const data = arrowData.copy();
  const result = attemptFailure(() =>
    ((): void => {
      expect(p.lexer, T.TColon);
      skipTypescriptReturnType(p);
      parseArrowBody(p, NO_ARGS, data);
      // The ":" that pairs with the "?"
      expect(p.lexer, T.TColon);
    })(),
  );
  restoreParserSnapshot(p, snapshot);
  p.options.features.emitDecoratorMetadata = emitDecoratorMetadata;
  let isArrowFn: boolean;
  if (!(result instanceof ThrownFailure)) {
    isArrowFn = true;
  } else {
    if (result instanceof ThrownFailure && (result.error === Failure.StackOverflow || result.error === Failure.OutOfMemory)) {
      const err = result.error;
      throw new ThrownFailure(err);
    }
    isArrowFn = false;
  }
  // Re-search for the insertion point: attempts nested inside this one may
  // have added entries of their own.
  const place2 = placeIn(p.tsConditionalArrowAttempts, (x: u32) => (x >>> 1) - memoKey);
  if (place2 < 0) {
    const insertAt = -1 - place2;
    p.tsConditionalArrowAttempts.splice(insertAt, 0, (((memoKey << 1) >>> 0) | (isArrowFn ? 1 : 0)) >>> 0);
  }
  return isArrowFn;
}

export function trySkipTypeScriptTypeParametersThenOpenParenWithBacktracking(p: P): SkipTypeParameterResult {
  return lexerBacktrackerResult(p, skipTypeScriptTypeParametersThenOpenParenWithBacktracking);
}

export function trySkipTypeScriptTypeArgumentsWithBacktracking(p: P): boolean {
  return lexerBacktrackerBoolBool(p, skipTypeScriptTypeArgumentsWithBacktracking);
}

export function trySkipTypeScriptArrowReturnTypeWithBacktracking(p: P): boolean {
  return lexerBacktrackerBoolNothing(p, skipTypeScriptArrowReturnTypeWithBacktracking);
}

export function trySkipTypeScriptArrowArgsWithBacktracking(p: P): boolean {
  return lexerBacktrackerBoolBool(p, skipTypeScriptArrowArgsWithBacktracking);
}

export function trySkipTypeScriptConstraintOfInferTypeWithBacktracking(p: P, flags: u8): boolean {
  const memoKey = ((((p.lexer.start >>> 0) << 1) >>> 0) | ((flags & (1 << SkipTypeOptions.DisallowConditionalTypes)) !== 0 ? 1 : 0)) >>> 0;
  if (placeIn(p.tsInferConstraintBacktracks, (x: u32) => x - memoKey) >= 0) return false;
  const skipped = lexerBacktrackerBoolBool(p, (p2: P): boolean => skipTypeScriptConstraintOfInferTypeWithBacktracking(p2, flags));
  if (!skipped) {
    const place = placeIn(p.tsInferConstraintBacktracks, (x: u32) => x - memoKey);
    if (place < 0) {
      const insertAt = -1 - place;
      p.tsInferConstraintBacktracks.splice(insertAt, 0, memoKey);
    }
  }
  return skipped;
}
