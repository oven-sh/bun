import { fixedOf } from "dough";
import { bytesOf } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Ref, append } from "../rust/core.ts";
import { Failure, ThrownFailure, hasStack } from "./base/failure.ts";
import type { SymbolRef } from "./base/ref.ts";
import { T } from "./ast-lexer-tables.ts";
import { findSymbol } from "./scan-symbols.ts";
import { Level, levelGte } from "./ast-op.ts";
import { SkipTypeOptions, TSIdentifierKind, kindForIdentifier } from "./parser-typescript.ts";
import {
  skipTypeScriptParenOrFnType,
  skipTypeScriptType,
  skipTypeScriptTypeWithMetadata,
  skipTypescriptFnArgs,
  skipTypescriptReturnType,
} from "./parse-skip-typescript.ts";
import {
  skipTypeScriptTypeArguments,
  skipTypeScriptTypeParameters,
  trySkipTypeScriptConstraintOfInferTypeWithBacktracking,
} from "./parse-skip-typescript-3.ts";
import { isIdentifierOrKeyword } from "./parser-lexer.ts";
import { expect } from "./parser-lexer-2.ts";
import { expected, isContextualKeyword, next, unexpected } from "./parser-lexer-3.ts";
import { range } from "./parser-lexer-4.ts";
import { rescanCloseBraceAsTemplateToken } from "./parser-lexer-5.ts";
import {
  METADATA_DEFAULT,
  MetadataKind,
  metadataFinishIntersection,
  metadataFinishUnion,
  metadataMergeIntersection,
  metadataMergeUnion,
} from "./ast-ts.ts";
import type { Metadata } from "./ast-ts.ts";
import { P } from "./parser-p.ts";
import { loadNameFromRef } from "./parser-p-3.ts";
import { markTypeScriptOnly } from "./parser-p-6.ts";
import { TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER } from "./tables.ts";

const BYTES_IS = bytesOf("is");
const BYTES_SYMBOL = bytesOf("symbol");
const BYTES_AS = bytesOf("as");

export function skipTypeScriptTypeWithOpts<GET_METADATA extends Exact<boolean>>(
  getMetadata: GET_METADATA,
  p: P,
  level: Level,
  opts: u8,
  result: Ref<Metadata> | null,
): void {
  markTypeScriptOnly(p);
  // Deeply nested types ("[[[[...", "A<A<A<...", ...) recurse through this
  // function, so bound it the same way `parse_expr_common` bounds expression
  // recursion instead of overflowing the stack.
  if (!hasStack()) throw new ThrownFailure(Failure.StackOverflow);
  loop: for (;;) {
    switch (p.lexer.token as T) {
      case T.TNumericLiteral:
        next(p.lexer);
        if (getMetadata) result!.value = { kind: MetadataKind.MNumber };
        break;
      case T.TBigIntegerLiteral:
        next(p.lexer);
        if (getMetadata) result!.value = { kind: MetadataKind.MBigint };
        break;
      case T.TStringLiteral:
      case T.TNoSubstitutionTemplateLiteral:
        next(p.lexer);
        if (getMetadata) result!.value = { kind: MetadataKind.MString };
        break;
      case T.TTrue:
      case T.TFalse:
        next(p.lexer);
        if (getMetadata) result!.value = { kind: MetadataKind.MBoolean };
        break;
      case T.TNull:
        next(p.lexer);
        if (getMetadata) result!.value = { kind: MetadataKind.MNull };
        break;
      case T.TVoid:
        next(p.lexer);
        if (getMetadata) result!.value = { kind: MetadataKind.MVoid };
        break;
      case T.TConst: {
        const r = range(p.lexer);
        next(p.lexer);
        // ["const: number]"
        if ((opts & (1 << SkipTypeOptions.AllowTupleLabels)) !== 0 && p.lexer.is(T.TColon)) p.log.error(p.source, r, 'Unexpected "const"');
        break;
      }
      case T.TThis:
        next(p.lexer);
        // "function check(): this is boolean"
        if (isContextualKeyword(p.lexer, BYTES_IS) && !p.lexer.hasNewlineBefore) {
          next(p.lexer);
          skipTypeScriptType(p, Level.Lowest);
          return;
        }
        if (getMetadata) result!.value = { kind: MetadataKind.MObject };
        break;
      case T.TMinus:
        // "-123"
        // "-123n"
        next(p.lexer);
        if (p.lexer.is(T.TBigIntegerLiteral)) {
          next(p.lexer);
          if (getMetadata) result!.value = { kind: MetadataKind.MBigint };
        } else {
          expect(p.lexer, T.TNumericLiteral);
          if (getMetadata) result!.value = { kind: MetadataKind.MNumber };
        }
        break;
      case T.TAmpersand:
      case T.TBar:
        // Support things like "type Foo = | A | B" and "type Foo = & A & B"
        next(p.lexer);
        continue;
      case T.TImport:
        // "import('fs')"
        next(p.lexer);
        // "[import: number]"
        // "[import?: number]"
        if ((opts & (1 << SkipTypeOptions.AllowTupleLabels)) !== 0 && (p.lexer.is(T.TColon) || p.lexer.is(T.TQuestion))) return;
        expect(p.lexer, T.TOpenParen);
        expect(p.lexer, T.TStringLiteral);
        // "import('./foo.json', { assert: { type: 'json' } })"
        // "import('./foo.json', { with: { type: 'json' } })"
        if (p.lexer.is(T.TComma)) {
          next(p.lexer);
          skipTypeScriptObjectType(p);
          // "import('./foo.json', { assert: { type: 'json' } }, )"
          // "import('./foo.json', { with: { type: 'json' } }, )"
          if (p.lexer.is(T.TComma)) next(p.lexer);
        }
        expect(p.lexer, T.TCloseParen);
        break;
      case T.TNew:
        // "new () => Foo"
        // "new <T>() => Foo<T>"
        next(p.lexer);
        // "[new: number]"
        // "[new?: number]"
        if ((opts & (1 << SkipTypeOptions.AllowTupleLabels)) !== 0 && (p.lexer.is(T.TColon) || p.lexer.is(T.TQuestion))) return;
        skipTypeScriptTypeParameters(p, TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER);
        skipTypeScriptParenOrFnType(getMetadata, p, result);
        break;
      case T.TLessThan:
        // "<T>() => Foo<T>"
        skipTypeScriptTypeParameters(p, TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER);
        skipTypeScriptParenOrFnType(getMetadata, p, result);
        break;
      case T.TOpenParen:
        // "(number | string)"
        skipTypeScriptParenOrFnType(getMetadata, p, result);
        break;
      case T.TIdentifier: {
        const kind: TSIdentifierKind = kindForIdentifier(p.lexer.identifier) ?? TSIdentifierKind.Normal;
        let checkTypeParameters: boolean = true;
        switch (kind) {
          case TSIdentifierKind.PrefixKeyof:
            next(p.lexer);
            // Valid:
            //   "[keyof: string]"
            //   "[keyof?: string]"
            //   "{[keyof: string]: number}"
            //   "{[keyof in string]: number}"
            //
            // Invalid:
            //   "A extends B ? keyof : string"
            //
            if (
              (!p.lexer.is(T.TColon) && !p.lexer.is(T.TQuestion) && !p.lexer.is(T.TIn)) ||
              ((opts & (1 << SkipTypeOptions.IsIndexSignature)) === 0 && (opts & (1 << SkipTypeOptions.AllowTupleLabels)) === 0)
            )
              skipTypeScriptType(p, Level.Prefix);
            if (getMetadata) result!.value = { kind: MetadataKind.MObject };
            break loop;
          case TSIdentifierKind.PrefixReadonly:
            next(p.lexer);
            if (
              (!p.lexer.is(T.TColon) && !p.lexer.is(T.TQuestion) && !p.lexer.is(T.TIn)) ||
              ((opts & (1 << SkipTypeOptions.IsIndexSignature)) === 0 && (opts & (1 << SkipTypeOptions.AllowTupleLabels)) === 0)
            )
              skipTypeScriptType(p, Level.Prefix);
            // assume array or tuple literal
            if (getMetadata) result!.value = { kind: MetadataKind.MArray };
            break loop;
          case TSIdentifierKind.Infer:
            next(p.lexer);
            // "type Foo = Bar extends [infer T] ? T : null"
            // "type Foo = Bar extends [infer T extends string] ? T : null"
            // "type Foo = Bar extends [infer T extends string ? infer T : never] ? T : null"
            // "type Foo = { [infer in Bar]: number }"
            // "type Foo = [infer?: number]"
            if (
              (!p.lexer.is(T.TColon) && !p.lexer.is(T.TQuestion) && !p.lexer.is(T.TIn)) ||
              ((opts & (1 << SkipTypeOptions.IsIndexSignature)) === 0 && (opts & (1 << SkipTypeOptions.AllowTupleLabels)) === 0)
            ) {
              expect(p.lexer, T.TIdentifier);
              if (p.lexer.is(T.TExtends)) trySkipTypeScriptConstraintOfInferTypeWithBacktracking(p, opts);
            }
            break loop;
          case TSIdentifierKind.Unique:
            next(p.lexer);
            // "let foo: unique symbol"
            if (isContextualKeyword(p.lexer, BYTES_SYMBOL)) {
              next(p.lexer);
              break loop;
            }
            break;
          case TSIdentifierKind.Abstract:
            next(p.lexer);
            // "let foo: abstract new () => {}" added in TypeScript 4.2
            if (p.lexer.is(T.TNew)) continue;
            break;
          case TSIdentifierKind.Asserts:
            next(p.lexer);
            // "function assert(x: boolean): asserts x"
            // "function assert(x: boolean): asserts x is boolean"
            if (
              (opts & (1 << SkipTypeOptions.IsReturnType)) !== 0 &&
              !p.lexer.hasNewlineBefore &&
              (p.lexer.is(T.TIdentifier) || p.lexer.is(T.TThis))
            )
              next(p.lexer);
            break;
          case TSIdentifierKind.PrimitiveAny:
            next(p.lexer);
            checkTypeParameters = false;
            if (getMetadata) result!.value = { kind: MetadataKind.MAny };
            break;
          case TSIdentifierKind.PrimitiveNever:
            next(p.lexer);
            checkTypeParameters = false;
            if (getMetadata) result!.value = { kind: MetadataKind.MNever };
            break;
          case TSIdentifierKind.PrimitiveUnknown:
            next(p.lexer);
            checkTypeParameters = false;
            if (getMetadata) result!.value = { kind: MetadataKind.MUnknown };
            break;
          case TSIdentifierKind.PrimitiveUndefined:
            next(p.lexer);
            checkTypeParameters = false;
            if (getMetadata) result!.value = { kind: MetadataKind.MUndefined };
            break;
          case TSIdentifierKind.PrimitiveObject:
            next(p.lexer);
            checkTypeParameters = false;
            if (getMetadata) result!.value = { kind: MetadataKind.MObject };
            break;
          case TSIdentifierKind.PrimitiveNumber:
            next(p.lexer);
            checkTypeParameters = false;
            if (getMetadata) result!.value = { kind: MetadataKind.MNumber };
            break;
          case TSIdentifierKind.PrimitiveString:
            next(p.lexer);
            checkTypeParameters = false;
            if (getMetadata) result!.value = { kind: MetadataKind.MString };
            break;
          case TSIdentifierKind.PrimitiveBoolean:
            next(p.lexer);
            checkTypeParameters = false;
            if (getMetadata) result!.value = { kind: MetadataKind.MBoolean };
            break;
          case TSIdentifierKind.PrimitiveBigint:
            next(p.lexer);
            checkTypeParameters = false;
            if (getMetadata) result!.value = { kind: MetadataKind.MBigint };
            break;
          case TSIdentifierKind.PrimitiveSymbol:
            next(p.lexer);
            checkTypeParameters = false;
            if (getMetadata) result!.value = { kind: MetadataKind.MSymbol };
            break;
          case TSIdentifierKind.Normal:
            if (getMetadata) {
              const ident = p.lexer.identifier;
              const findResult = findSymbol(p, -1, ident);
              result!.value = { kind: MetadataKind.MIdentifier, value: findResult.ref };
            }
            next(p.lexer);
            break;
        }
        // "function assert(x: any): x is boolean"
        if (isContextualKeyword(p.lexer, BYTES_IS) && !p.lexer.hasNewlineBefore) {
          next(p.lexer);
          skipTypeScriptType(p, Level.Lowest);
          return;
        }
        // "let foo: any \n <number>foo" must not become a single type
        if (checkTypeParameters && !p.lexer.hasNewlineBefore) skipTypeScriptTypeArguments(false, false, p);
        break;
      }
      case T.TTypeof:
        next(p.lexer);
        // "[typeof: number]"
        // "[typeof?: number]"
        if ((opts & (1 << SkipTypeOptions.AllowTupleLabels)) !== 0 && (p.lexer.is(T.TColon) || p.lexer.is(T.TQuestion))) return;
        // always `Object`
        if (getMetadata) result!.value = { kind: MetadataKind.MObject };
        if (p.lexer.is(T.TImport)) {
          // "typeof import('fs')"
          continue;
        }
        // "typeof x"
        if (!isIdentifierOrKeyword(p.lexer)) expected(p.lexer, T.TIdentifier);
        next(p.lexer);
        // "typeof x.#y"
        // "typeof x.y"
        while (p.lexer.is(T.TDot)) {
          next(p.lexer);
          if (!isIdentifierOrKeyword(p.lexer) && !p.lexer.is(T.TPrivateIdentifier)) expected(p.lexer, T.TIdentifier);
          next(p.lexer);
        }
        if (!p.lexer.hasNewlineBefore) skipTypeScriptTypeArguments(false, false, p);
        break;
      case T.TOpenBracket:
        // "[number, string]"
        // "[first: number, second: string]"
        next(p.lexer);
        if (getMetadata) result!.value = { kind: MetadataKind.MArray };
        while (!p.lexer.is(T.TCloseBracket)) {
          if (p.lexer.is(T.TDotDotDot)) next(p.lexer);
          skipTypeScriptTypeWithOpts(false, p, Level.Lowest, 1 << SkipTypeOptions.AllowTupleLabels, null);
          if (p.lexer.is(T.TQuestion)) next(p.lexer);
          if (p.lexer.is(T.TColon)) {
            next(p.lexer);
            skipTypeScriptType(p, Level.Lowest);
          }
          if (!p.lexer.is(T.TComma)) break;
          next(p.lexer);
        }
        expect(p.lexer, T.TCloseBracket);
        break;
      case T.TOpenBrace:
        skipTypeScriptObjectType(p);
        if (getMetadata) result!.value = { kind: MetadataKind.MObject };
        break;
      case T.TTemplateHead:
        // "`${'a' | 'b'}-${'c' | 'd'}`"
        for (;;) {
          next(p.lexer);
          skipTypeScriptType(p, Level.Lowest);
          rescanCloseBraceAsTemplateToken(p.lexer);
          if (p.lexer.is(T.TTemplateTail)) {
            next(p.lexer);
            break;
          }
        }
        if (getMetadata) result!.value = { kind: MetadataKind.MString };
        break;
      default:
        // "[function: number]"
        if ((opts & (1 << SkipTypeOptions.AllowTupleLabels)) !== 0 && isIdentifierOrKeyword(p.lexer)) {
          if (!p.lexer.is(T.TFunction)) unexpected(p.lexer);
          next(p.lexer);
          if (!p.lexer.is(T.TColon) && !p.lexer.is(T.TQuestion)) expect(p.lexer, T.TColon);
          return;
        }
        unexpected(p.lexer);
    }
    break;
  }
  for (;;) {
    switch (p.lexer.token as T) {
      case T.TBar:
        if (levelGte(level, Level.BitwiseOr)) return;
        next(p.lexer);
        if (getMetadata) {
          const left = new Ref<Metadata>(result!.value);
          const final = metadataFinishUnion(left, (r: SymbolRef): Bytes => loadNameFromRef(p, r));
          if (final !== null) {
            // finish skipping the rest of the type without collecting type metadata.
            result!.value = final;
            skipTypeScriptTypeWithOpts(false, p, Level.BitwiseOr, opts, null);
          } else {
            skipTypeScriptTypeWithOpts(getMetadata, p, Level.BitwiseOr, opts, result);
            result!.value = metadataMergeUnion(result!.value, left.value);
          }
        } else {
          skipTypeScriptTypeWithOpts(false, p, Level.BitwiseOr, opts, null);
        }
        break;
      case T.TAmpersand:
        if (levelGte(level, Level.BitwiseAnd)) return;
        next(p.lexer);
        if (getMetadata) {
          const left = new Ref<Metadata>(result!.value);
          const final = metadataFinishIntersection(left, (r: SymbolRef): Bytes => loadNameFromRef(p, r));
          if (final !== null) {
            // finish skipping the rest of the type without collecting type metadata.
            result!.value = final;
            skipTypeScriptTypeWithOpts(false, p, Level.BitwiseAnd, opts, null);
          } else {
            skipTypeScriptTypeWithOpts(getMetadata, p, Level.BitwiseAnd, opts, result);
            result!.value = metadataMergeIntersection(result!.value, left.value);
          }
        } else {
          skipTypeScriptTypeWithOpts(false, p, Level.BitwiseAnd, opts, null);
        }
        break;
      case T.TExclamation:
        // A postfix "!" is allowed in JSDoc types in TypeScript, which are only
        // present in comments. While it's not valid in a non-comment position,
        // it's still parsed and turned into a soft error by the TypeScript
        // compiler. It turns out parsing this is important for correctness for
        // "as" casts because the "!" token must still be consumed.
        if (p.lexer.hasNewlineBefore) return;
        next(p.lexer);
        break;
      case T.TDot: {
        const names: SymbolRef[] = [];
        if (getMetadata) {
          if (result !== null && result.value.kind === MetadataKind.MIdentifier) {
            const idRef = result.value.value;
            names.push(idRef);
          } else if (result !== null && result.value.kind === MetadataKind.MDot) {
            const dot = result.value.value;
            append(names, dot);
          }
        }
        for (;;) {
          next(p.lexer);
          if (!isIdentifierOrKeyword(p.lexer)) expect(p.lexer, T.TIdentifier);
          if (getMetadata && names.length !== 0) {
            const ident = p.lexer.identifier;
            names.push(findSymbol(p, -1, ident).ref);
          }
          next(p.lexer);
          // "{ <A extends B>(): c.d \n <E extends F>(): g.h }" must not become a single type
          if (!p.lexer.hasNewlineBefore) skipTypeScriptTypeArguments(false, false, p);
          if (!getMetadata || names.length === 0) break;
          // As in the arm above, so that "a.b!.c" is still one run of names.
          while (p.lexer.is(T.TExclamation) && !p.lexer.hasNewlineBefore) next(p.lexer);
          if (!p.lexer.is(T.TDot)) {
            result!.value = { kind: MetadataKind.MDot, value: fixedOf(names) };
            break;
          }
        }
        break;
      }
      case T.TOpenBracket: {
        // "{ ['x']: string \n ['y']: string }" must not become a single type
        if (p.lexer.hasNewlineBefore) return;
        next(p.lexer);
        let skipped: boolean = false;
        if (!p.lexer.is(T.TCloseBracket)) {
          skipped = true;
          skipTypeScriptType(p, Level.Lowest);
        }
        expect(p.lexer, T.TCloseBracket);
        if (getMetadata) {
          const it = result!.value;
          if (it.kind === MetadataKind.MNone) {
            result!.value = { kind: MetadataKind.MArray };
          } else if (skipped) {
            result!.value = { kind: MetadataKind.MObject };
          } else {
            result!.value = { kind: MetadataKind.MArray };
          }
        }
        break;
      }
      case T.TExtends: {
        // "{ x: number \n extends: boolean }" must not become a single type
        if (p.lexer.hasNewlineBefore || (opts & (1 << SkipTypeOptions.DisallowConditionalTypes)) !== 0) return;
        next(p.lexer);
        // The type following "extends" is not permitted to be another conditional type
        skipTypeScriptTypeWithOpts(
          getMetadata,
          p,
          Level.Lowest,
          1 << SkipTypeOptions.DisallowConditionalTypes,
          new Ref<Metadata>(METADATA_DEFAULT),
        );
        if (getMetadata) {
          // intersection
          expect(p.lexer, T.TQuestion);
          const left = new Ref<Metadata>(skipTypeScriptTypeWithMetadata(p, Level.Lowest));
          expect(p.lexer, T.TColon);
          const final = metadataFinishIntersection(left, (r: SymbolRef): Bytes => loadNameFromRef(p, r));
          if (final !== null) {
            result!.value = final;
            skipTypeScriptType(p, Level.Lowest);
          } else {
            skipTypeScriptTypeWithOpts(getMetadata, p, Level.BitwiseAnd, 0, result);
            result!.value = metadataMergeIntersection(result!.value, left.value);
          }
        } else {
          expect(p.lexer, T.TQuestion);
          skipTypeScriptType(p, Level.Lowest);
          expect(p.lexer, T.TColon);
          skipTypeScriptType(p, Level.Lowest);
        }
        break;
      }
      default:
        return;
    }
  }
}

export function skipTypeScriptObjectType(p: P): void {
  markTypeScriptOnly(p);
  expect(p.lexer, T.TOpenBrace);
  while (!p.lexer.is(T.TCloseBrace)) {
    // "{ -readonly [K in keyof T]: T[K] }"
    // "{ +readonly [K in keyof T]: T[K] }"
    if (p.lexer.is(T.TPlus) || p.lexer.is(T.TMinus)) next(p.lexer);
    // Skip over modifiers and the property identifier
    let foundKey: boolean = false;
    while (isIdentifierOrKeyword(p.lexer) || p.lexer.is(T.TStringLiteral) || p.lexer.is(T.TNumericLiteral)) {
      next(p.lexer);
      foundKey = true;
    }
    if (p.lexer.is(T.TOpenBracket)) {
      // Index signature or computed property
      next(p.lexer);
      skipTypeScriptTypeWithOpts(false, p, Level.Lowest, 1 << SkipTypeOptions.IsIndexSignature, null);
      // "{ [key: string]: number }"
      // "{ readonly [K in keyof T]: T[K] }"
      if (p.lexer.is(T.TColon)) {
        next(p.lexer);
        skipTypeScriptType(p, Level.Lowest);
      } else if (p.lexer.is(T.TIn)) {
        next(p.lexer);
        skipTypeScriptType(p, Level.Lowest);
        if (isContextualKeyword(p.lexer, BYTES_AS)) {
          // "{ [K in keyof T as `get-${K}`]: T[K] }"
          next(p.lexer);
          skipTypeScriptType(p, Level.Lowest);
        }
      }
      expect(p.lexer, T.TCloseBracket);
      // "{ [K in keyof T]+?: T[K] }"
      // "{ [K in keyof T]-?: T[K] }"
      if (p.lexer.is(T.TPlus) || p.lexer.is(T.TMinus)) next(p.lexer);
      foundKey = true;
    }
    // "?" indicates an optional property
    // "!" indicates an initialization assertion
    if (foundKey && (p.lexer.is(T.TQuestion) || p.lexer.is(T.TExclamation))) next(p.lexer);
    // Type parameters come right after the optional mark
    skipTypeScriptTypeParameters(p, TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER);
    if (p.lexer.is(T.TColon)) {
      // Regular property
      if (!foundKey) expect(p.lexer, T.TIdentifier);
      next(p.lexer);
      skipTypeScriptType(p, Level.Lowest);
    } else if (p.lexer.is(T.TOpenParen)) {
      // Method signature
      skipTypescriptFnArgs(p);
      if (p.lexer.is(T.TColon)) {
        next(p.lexer);
        skipTypescriptReturnType(p);
      }
    } else if (!foundKey) {
      unexpected(p.lexer);
      throw new ThrownFailure(Failure.SyntaxError);
    }
    if (!p.lexer.is(T.TCloseBrace)) {
      if (p.lexer.is(T.TComma) || p.lexer.is(T.TSemicolon)) {
        next(p.lexer);
      } else if (!p.lexer.hasNewlineBefore) {
        unexpected(p.lexer);
        throw new ThrownFailure(Failure.SyntaxError);
      }
    }
  }
  expect(p.lexer, T.TCloseBrace);
}
