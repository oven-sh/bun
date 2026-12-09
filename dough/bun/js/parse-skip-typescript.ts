import { Ref } from "../rust/core.ts";
import { Failure, ThrownFailure, hasStack } from "./base/failure.ts";
import { T } from "./ast-lexer-tables.ts";
import { Level } from "./ast-op.ts";
import { SkipTypeOptions } from "./parser-typescript.ts";
import { skipTypeScriptTypeWithOpts } from "./parse-skip-typescript-2.ts";
import { trySkipTypeScriptArrowArgsWithBacktracking } from "./parse-skip-typescript-3.ts";
import { isIdentifierOrKeyword } from "./parser-lexer.ts";
import { expect } from "./parser-lexer-2.ts";
import { next, unexpected } from "./parser-lexer-3.ts";
import { METADATA_DEFAULT, MetadataKind } from "./ast-ts.ts";
import type { Metadata } from "./ast-ts.ts";
import { P } from "./parser-p.ts";
import { markTypeScriptOnly } from "./parser-p-6.ts";

export function skipTypescriptReturnType(p: P): void {
  "use inline";
  skipTypeScriptTypeWithOpts(false, p, Level.Lowest, 1 << SkipTypeOptions.IsReturnType, null);
}

export function skipTypescriptReturnTypeWithMetadata(p: P): Metadata {
  "use inline";
  let result: Metadata = METADATA_DEFAULT;
  const it = new Ref<Metadata>(result);
  skipTypeScriptTypeWithOpts(true, p, Level.Lowest, 1 << SkipTypeOptions.IsReturnType, it);
  result = it.value;
  return result;
}

export function skipTypeScriptType(p: P, level: Level): void {
  "use inline";
  markTypeScriptOnly(p);
  skipTypeScriptTypeWithOpts(false, p, level, 0, null);
}

export function skipTypeScriptTypeWithMetadata(p: P, level: Level): Metadata {
  "use inline";
  markTypeScriptOnly(p);
  let result: Metadata = METADATA_DEFAULT;
  const it = new Ref<Metadata>(result);
  skipTypeScriptTypeWithOpts(true, p, level, 0, it);
  result = it.value;
  return result;
}

function skipTypeScriptBinding(p: P): void {
  markTypeScriptOnly(p);
  // Nested destructuring patterns in skipped type positions recurse through
  // this function; bound it like `parse_binding` does.
  if (!hasStack()) throw new ThrownFailure(Failure.StackOverflow);
  switch (p.lexer.token as T) {
    case T.TIdentifier:
    case T.TThis:
      next(p.lexer);
      break;
    case T.TOpenBracket:
      next(p.lexer);
      // "[, , a]"
      while (p.lexer.is(T.TComma)) next(p.lexer);
      // "[a, b]"
      while (!p.lexer.is(T.TCloseBracket)) {
        // "[...a]"
        if (p.lexer.is(T.TDotDotDot)) next(p.lexer);
        skipTypeScriptBinding(p);
        if (!p.lexer.is(T.TComma)) break;
        next(p.lexer);
      }
      expect(p.lexer, T.TCloseBracket);
      break;
    case T.TOpenBrace:
      next(p.lexer);
      while (!p.lexer.is(T.TCloseBrace)) {
        let foundIdentifier: boolean = false;
        switch (p.lexer.token as T) {
          case T.TIdentifier:
            foundIdentifier = true;
            next(p.lexer);
            break;
          case T.TDotDotDot:
            next(p.lexer);
            if (!p.lexer.is(T.TIdentifier)) unexpected(p.lexer);
            foundIdentifier = true;
            next(p.lexer);
            break;
          case T.TStringLiteral:
          case T.TNumericLiteral:
            next(p.lexer);
            break;
          default:
            if (isIdentifierOrKeyword(p.lexer)) {
              // "{if: x}"
              next(p.lexer);
            } else {
              unexpected(p.lexer);
            }
        }
        if (p.lexer.is(T.TColon) || !foundIdentifier) {
          expect(p.lexer, T.TColon);
          skipTypeScriptBinding(p);
        }
        if (!p.lexer.is(T.TComma)) break;
        next(p.lexer);
      }
      expect(p.lexer, T.TCloseBrace);
      break;
    default:
      unexpected(p.lexer);
      throw new ThrownFailure(Failure.SyntaxError);
  }
}

export function skipTypescriptFnArgs(p: P): void {
  markTypeScriptOnly(p);
  expect(p.lexer, T.TOpenParen);
  while (!p.lexer.is(T.TCloseParen)) {
    // "(...a)"
    if (p.lexer.is(T.TDotDotDot)) next(p.lexer);
    skipTypeScriptBinding(p);
    // "(a?)"
    if (p.lexer.is(T.TQuestion)) next(p.lexer);
    // "(a: any)"
    if (p.lexer.is(T.TColon)) {
      next(p.lexer);
      skipTypeScriptType(p, Level.Lowest);
    }
    // "(a, b)"
    if (!p.lexer.is(T.TComma)) break;
    next(p.lexer);
  }
  expect(p.lexer, T.TCloseParen);
}

/**
 * This is a spot where the TypeScript grammar is highly ambiguous. Here are
 * some cases that are valid:
 *
 * ```ts
 * let x = (y: any): (() => {}) => { };
 * let x = (y: any): () => {} => { };
 * let x = (y: any): (y) => {} => { };
 * let x = (y: any): (y[]) => {};
 * let x = (y: any): (a | b) => {};
 * ```
 *
 * Here are some cases that aren't valid:
 *
 * ```ts
 * let x = (y: any): (y) => {};
 * let x = (y: any): (y) => {return 0};
 * let x = (y: any): asserts y is (y) => {};
 * ```
 *
 */
export function skipTypeScriptParenOrFnType<GET_METADATA extends Exact<boolean>>(
  getMetadata: GET_METADATA,
  p: P,
  result: Ref<Metadata> | null,
): void {
  markTypeScriptOnly(p);
  if (trySkipTypeScriptArrowArgsWithBacktracking(p)) {
    skipTypescriptReturnType(p);
    if (getMetadata) result!.value = { kind: MetadataKind.MFunction };
  } else {
    expect(p.lexer, T.TOpenParen);
    if (getMetadata) {
      result!.value = skipTypeScriptTypeWithMetadata(p, Level.Lowest);
    } else {
      skipTypeScriptType(p, Level.Lowest);
    }
    expect(p.lexer, T.TCloseParen);
  }
}
