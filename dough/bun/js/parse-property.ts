import { fixedOf } from "dough";
import { bytesOf, display, isText } from "../rust/bytes.ts";
import { Ref } from "../rust/core.ts";
import { Failure, ThrownFailure, hasStack } from "./base/failure.ts";
import { quoted } from "./base/quoting.ts";
import { storeNameInRef } from "./by-hand.ts";
import { NoT, PropertyModifierKeyword, T, keyword, propertyModifierKeywordFind } from "./ast-lexer-tables.ts";
import { SymbolKind } from "./ast-symbol.ts";
import { Level } from "./ast-op.ts";
import { parseFn } from "./parse-fn.ts";
import { ClassStaticBlock, Property, PropertyKind } from "./ast-g.ts";
import { skipTypeScriptType, skipTypeScriptTypeWithMetadata } from "./parse-skip-typescript.ts";
import { skipTypeScriptTypeParameters } from "./parse-skip-typescript-3.ts";
import { ENUM_SET_PROPERTY_NONE, FnFlag, PropertyFlag, SourceRange, locDefault } from "./ast.ts";
import { EBigInt, EFunction, eIdentifierInit } from "./ast-e.ts";
import type { EPrivateIdentifier } from "./ast-e.ts";
import { EString } from "./ast-e-2.ts";
import { Expr, ExprTag } from "./ast-expr.ts";
import { isIdentifierOrKeyword, loc } from "./parser-lexer.ts";
import { expect, expectOrInsertSemicolon } from "./parser-lexer-2.ts";
import { expected, next, raw, unexpected } from "./parser-lexer-3.ts";
import { range } from "./parser-lexer-4.ts";
import { rangeOfIdentifier503 } from "./parser-lexer-5.ts";
import { SkipTypeParameterResult } from "./parser-parser.ts";
import { AwaitOrYield, DeferredErrors, FnOrArrowDataParse, ParseStatementOptions, PropertyOpts } from "./parser-parser-2.ts";
import { DeferredArrowArgErrors } from "./parser-parser-3.ts";
import { parseExpr, parseExprOrBindings, parseStringLiteral } from "./parser-parse.ts";
import { parseStmtsUpTo } from "./parser-parse-2.ts";
import { MetadataKind, metadataDefault } from "./ast-ts.ts";
import type { Metadata } from "./ast-ts.ts";
import { P } from "./parser-p.ts";
import {
  loadNameFromRef,
  newExprEBigInt,
  newExprEFunction,
  newExprEIdentifier,
  newExprENumber,
  newExprEPrivateIdentifier,
  newExprEString,
} from "./parser-p-3.ts";
import { keyNameForError } from "./parser-p-4.ts";
import { popAndDiscardScope, pushScopeForParsePass } from "./parser-p-6.ts";
import { discardScopesUpTo } from "./parser-p-7.ts";
import { declareSymbol, popScope } from "./parser-p-8.ts";
import { ScopeKind } from "./ast-scope.ts";
import { NO_EXPRS, TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER } from "./tables.ts";

const BYTES_CONSTRUCTOR = bytesOf("constructor");
const BYTES_PROTOTYPE = bytesOf("prototype");

function parseMethodExpression(
  p: P,
  kind: PropertyKind,
  opts: PropertyOpts,
  isComputed: boolean,
  key: Ref<Expr>,
  keyRange: SourceRange,
): Property | null {
  const p2 = p;
  if (p2.lexer.is(T.TOpenParen) && kind !== PropertyKind.Get && kind !== PropertyKind.Set) {
  }
  const loc2 = loc(p2.lexer);
  const scopeIndex = pushScopeForParsePass(p2, ScopeKind.FunctionArgs, loc2);
  let isConstructor: boolean = false;
  // Forbid the names "constructor" and "prototype" in some cases
  if (opts.isClass && !isComputed) {
    const data = key.value.data;
    if (data.kind === ExprTag.EString) {
      const str = data.value;
      if (!opts.isStatic && str.eqlComptime(BYTES_CONSTRUCTOR)) {
        if (kind === PropertyKind.Get) {
          p2.log.error(p2.source, keyRange, "Class constructor cannot be a getter");
        } else if (kind === PropertyKind.Set) {
          p2.log.error(p2.source, keyRange, "Class constructor cannot be a setter");
        } else if (opts.isAsync) {
          p2.log.error(p2.source, keyRange, "Class constructor cannot be an async function");
        } else if (opts.isGenerator) {
          p2.log.error(p2.source, keyRange, "Class constructor cannot be a generator function");
        } else {
          isConstructor = true;
        }
      } else if (opts.isStatic && str.eqlComptime(BYTES_PROTOTYPE)) {
        p2.log.error(p2.source, keyRange, 'Invalid static method name "prototype"');
      }
    }
  }
  const func = parseFn(
    p2,
    null,
    new FnOrArrowDataParse(
      key.value.loc,
      opts.isAsync ? AwaitOrYield.AllowExpr : AwaitOrYield.AllowIdent,
      opts.isGenerator ? AwaitOrYield.AllowExpr : AwaitOrYield.AllowIdent,
      opts.classHasExtends && isConstructor,
      true,
      false,
      isConstructor,
      false,
      false,
      opts.tsDecorators.length > 0 || (opts.hasClassDecorators && isConstructor),
      false,
      false,
      DeferredArrowArgErrors.initial(),
      false,
      p.typescript && opts.isClass,
      opts.allowTsDecorators,
    ),
  );
  opts.hasArgumentDecorators = opts.hasArgumentDecorators || p2.fnOrArrowDataParse.hasArgumentDecorators;
  p2.fnOrArrowDataParse.hasArgumentDecorators = false;
  // "class Foo { foo(): void; foo(): void {} }"
  if ((func.flags & (1 << FnFlag.IsForwardDeclaration)) !== 0) {
    // Skip this property entirely
    popAndDiscardScope(p2, scopeIndex);
    return null;
  }
  popScope(p2);
  const func2 = func;
  func2.flags |= 1 << FnFlag.IsUniqueFormalParameters;
  const args = func2.args;
  const value = newExprEFunction(p2, new EFunction(func2), loc2);
  // Enforce argument rules for accessors
  if (kind === PropertyKind.Get) {
    if (args.length > 0) {
      const r = rangeOfIdentifier503(p2.source, args[0].binding.loc);
      const keyName = keyNameForError(p2, key.value);
      p2.log.error(p2.source, r, `Getter ${display(keyName)} must have zero arguments`);
    }
  } else if (kind === PropertyKind.Set) {
    if (args.length !== 1) {
      let r: SourceRange = rangeOfIdentifier503(p2.source, args.length > 0 ? args[0].binding.loc : loc2);
      if (args.length > 1) r = rangeOfIdentifier503(p2.source, args[1].binding.loc);
      const keyName = keyNameForError(p2, key.value);
      p2.log.error(p2.source, r, `Setter ${display(keyName)} must have exactly 1 argument (there are ${args.length})`);
    }
  }
  // Special-case private identifiers
  const data = key.value.data;
  if (data.kind === ExprTag.EPrivateIdentifier) {
    let private_: EPrivateIdentifier = data.value;
    const declare: SymbolKind =
      kind === PropertyKind.Get
        ? opts.isStatic
          ? SymbolKind.PrivateStaticGet
          : SymbolKind.PrivateGet
        : kind === PropertyKind.Set
          ? opts.isStatic
            ? SymbolKind.PrivateStaticSet
            : SymbolKind.PrivateSet
          : opts.isStatic
            ? SymbolKind.PrivateStaticMethod
            : SymbolKind.PrivateMethod;
    const name = loadNameFromRef(p2, private_);
    if (isText(name, "#constructor")) p2.log.error(p2.source, keyRange, 'Invalid method name "#constructor"');
    private_ = declareSymbol(p2, declare, key.value.loc, name);
    key.value = key.value.withData({ kind: ExprTag.EPrivateIdentifier, value: private_ });
  }
  let propFlags: u8 = 0;
  if (isComputed) propFlags |= 1 << PropertyFlag.IsComputed;
  propFlags |= 1 << PropertyFlag.IsMethod;
  if (opts.isStatic) propFlags |= 1 << PropertyFlag.IsStatic;
  return new Property(null, kind, propFlags, null, opts.tsDecorators, key.value, value, { kind: MetadataKind.MFunction });
}

export function parseProperty(p: P, kind: PropertyKind, opts: PropertyOpts, errors: DeferredErrors | null): Property | null {
  const p2 = p;
  if (!hasStack()) throw new ThrownFailure(Failure.StackOverflow);
  let kind2: PropertyKind = kind;
  let errors2: View<DeferredErrors> | null = errors;
  // This while loop exists to conserve stack space by reducing (but not completely eliminating) recursion.
  for (;;) {
    // Every match arm below assigns `key` (or `continue 'restart` /
    // `return`) before any read.
    const key = new Ref<Expr>(Expr.initial());
    const keyRange = range(p2.lexer);
    let isComputed: boolean = false;
    switch (p2.lexer.token as T) {
      case T.TNumericLiteral:
        key.value = newExprENumber(p2, p2.lexer.number, loc(p2.lexer));
        // p.checkForLegacyOctalLiteral()
        next(p2.lexer);
        break;
      case T.TStringLiteral:
        key.value = parseStringLiteral(p2);
        break;
      case T.TBigIntegerLiteral:
        key.value = newExprEBigInt(p2, new EBigInt(p2.lexer.identifier), loc(p2.lexer));
        // markSyntaxFeature
        next(p2.lexer);
        break;
      case T.TPrivateIdentifier: {
        if (!opts.isClass || (opts.tsDecorators.length > 0 && !p2.options.features.standardDecorators)) expected(p2.lexer, T.TIdentifier);
        const ident = p2.lexer.identifier;
        const ref = storeNameInRef(p2, ident);
        key.value = newExprEPrivateIdentifier(p2, ref, loc(p2.lexer));
        next(p2.lexer);
        break;
      }
      case T.TOpenBracket: {
        isComputed = true;
        // p.markSyntaxFeature(compat.objectExtensions, p.lexer.range())
        next(p2.lexer);
        const wasIdentifier = p2.lexer.is(T.TIdentifier);
        const expr = parseExpr(p2, Level.Comma);
        if (p.typescript) {
          if (p2.lexer.is(T.TColon) && wasIdentifier && opts.isClass) {
            const data = expr.data;
            if (data.kind === ExprTag.EIdentifier) {
              next(p2.lexer);
              skipTypeScriptType(p2, Level.Lowest);
              expect(p2.lexer, T.TCloseBracket);
              expect(p2.lexer, T.TColon);
              skipTypeScriptType(p2, Level.Lowest);
              expectOrInsertSemicolon(p2.lexer);
              // Skip this property entirely
              return null;
            }
          }
        }
        expect(p2.lexer, T.TCloseBracket);
        key.value = expr;
        break;
      }
      case T.TAsterisk:
        if (kind2 !== PropertyKind.Normal || opts.isGenerator) {
          unexpected(p2.lexer);
          throw new ThrownFailure(Failure.SyntaxError);
        }
        next(p2.lexer);
        opts.isGenerator = true;
        kind2 = PropertyKind.Normal;
        continue;
      default: {
        const name = p2.lexer.identifier;
        const raw2 = raw(p2.lexer);
        const nameRange = range(p2.lexer);
        if (!isIdentifierOrKeyword(p2.lexer)) expect(p2.lexer, T.TIdentifier);
        next(p2.lexer);
        // Support contextual keywords
        if (kind2 === PropertyKind.Normal && !opts.isGenerator) {
          // Does the following token look like a key?
          const couldBeModifierKeyword =
            isIdentifierOrKeyword(p2.lexer) ||
            p2.lexer.is(T.TOpenBracket) ||
            p2.lexer.is(T.TNumericLiteral) ||
            p2.lexer.is(T.TStringLiteral) ||
            p2.lexer.is(T.TPrivateIdentifier) ||
            (p2.lexer.is(T.TAsterisk) && (opts.isAsync || (!isText(raw2, "get") && !isText(raw2, "set"))));
          // If so, check for a modifier keyword
          if (couldBeModifierKeyword) {
            const keyword2 = propertyModifierKeywordFind(name);
            if (keyword2 !== null) {
              switch (keyword2) {
                case PropertyModifierKeyword.PGet: {
                  let found: PropertyModifierKeyword | null;
                  if (!opts.isAsync && (found = propertyModifierKeywordFind(raw2)) !== null && found === PropertyModifierKeyword.PGet) {
                    kind2 = PropertyKind.Get;
                    errors2 = null;
                    continue;
                  }
                  break;
                }
                case PropertyModifierKeyword.PSet: {
                  let found: PropertyModifierKeyword | null;
                  if (!opts.isAsync && (found = propertyModifierKeywordFind(raw2)) !== null && found === PropertyModifierKeyword.PSet) {
                    // p.markSyntaxFeature(ObjectAccessors, name_range)
                    kind2 = PropertyKind.Set;
                    errors2 = null;
                    continue;
                  }
                  break;
                }
                case PropertyModifierKeyword.PAsync: {
                  let found: PropertyModifierKeyword | null;
                  if (
                    !opts.isAsync &&
                    (found = propertyModifierKeywordFind(raw2)) !== null &&
                    found === PropertyModifierKeyword.PAsync &&
                    !p2.lexer.hasNewlineBefore
                  ) {
                    opts.isAsync = true;
                    errors2 = null;
                    continue;
                  }
                  break;
                }
                case PropertyModifierKeyword.PStatic: {
                  let found: PropertyModifierKeyword | null;
                  if (
                    !opts.isStatic &&
                    !opts.isAsync &&
                    opts.isClass &&
                    (found = propertyModifierKeywordFind(raw2)) !== null &&
                    found === PropertyModifierKeyword.PStatic
                  ) {
                    opts.isStatic = true;
                    kind2 = PropertyKind.Normal;
                    errors2 = null;
                    continue;
                  }
                  break;
                }
                case PropertyModifierKeyword.PDeclare:
                  if (opts.isClass && p.typescript && !p2.lexer.hasNewlineBefore && isText(raw2, "declare")) {
                    const scopeIndex = p2.scopesInOrder.length;
                    const prop = parseProperty(p2, kind2, opts, null);
                    if (prop !== null) {
                      const prop2 = prop;
                      if (prop2.kind === PropertyKind.Normal && prop2.value === null && opts.tsDecorators.length > 0) {
                        prop2.kind = PropertyKind.Declare;
                        return prop2;
                      }
                    }
                    discardScopesUpTo(p2, scopeIndex);
                    return null;
                  }
                  break;
                case PropertyModifierKeyword.PAbstract:
                  if (opts.isClass && p.typescript && !p2.lexer.hasNewlineBefore && !opts.isTsAbstract && isText(raw2, "abstract")) {
                    opts.isTsAbstract = true;
                    const scopeIndex = p2.scopesInOrder.length;
                    const prop = parseProperty(p2, kind2, opts, null);
                    if (prop !== null) {
                      if (prop.kind === PropertyKind.Normal && prop.value === null && opts.tsDecorators.length > 0) {
                        const prop2 = prop;
                        prop2.kind = PropertyKind.Abstract;
                        return prop2;
                      }
                    }
                    discardScopesUpTo(p2, scopeIndex);
                    return null;
                  }
                  break;
                case PropertyModifierKeyword.PAccessor: {
                  let found: PropertyModifierKeyword | null;
                  if (
                    opts.isClass &&
                    !p2.lexer.hasNewlineBefore &&
                    p2.options.features.standardDecorators &&
                    (found = propertyModifierKeywordFind(raw2)) !== null &&
                    found === PropertyModifierKeyword.PAccessor
                  ) {
                    kind2 = PropertyKind.AutoAccessor;
                    errors2 = null;
                    continue;
                  }
                  break;
                }
                case PropertyModifierKeyword.PPrivate:
                case PropertyModifierKeyword.PProtected:
                case PropertyModifierKeyword.PPublic:
                case PropertyModifierKeyword.PReadonly:
                case PropertyModifierKeyword.POverride: {
                  let found: PropertyModifierKeyword | null;
                  if (opts.isClass && p.typescript && (found = propertyModifierKeywordFind(raw2)) !== null && found === keyword2) {
                    errors2 = null;
                    continue;
                  }
                  break;
                }
              }
            }
          } else if (opts.isClass && p2.lexer.is(T.TOpenBrace) && isText(name, "static")) {
            if (opts.tsDecorators.length > 0) {
              const decorator = opts.tsDecorators[0];
              p2.log.errorAt(p2.source, decorator.loc, "Decorators are not valid here");
              throw new ThrownFailure(Failure.SyntaxError);
            }
            const loc2 = loc(p2.lexer);
            next(p2.lexer);
            const oldFnOrArrowDataParse = p2.fnOrArrowDataParse.copy();
            p2.fnOrArrowDataParse = new FnOrArrowDataParse(
              -1,
              AwaitOrYield.ForbidAll,
              AwaitOrYield.AllowIdent,
              false,
              true,
              false,
              false,
              false,
              false,
              false,
              true,
              false,
              DeferredArrowArgErrors.initial(),
              false,
              false,
              false,
            );
            pushScopeForParsePass(p2, ScopeKind.ClassStaticInit, loc2);
            const parseOpts = ParseStatementOptions.initial();
            const stmts = parseStmtsUpTo(p2, T.TCloseBrace, parseOpts);
            popScope(p2);
            p2.fnOrArrowDataParse = oldFnOrArrowDataParse;
            expect(p2.lexer, T.TCloseBrace);
            const stmtList = fixedOf(stmts);
            const block = new ClassStaticBlock(stmtList, loc2);
            return new Property(null, PropertyKind.ClassStaticBlock, ENUM_SET_PROPERTY_NONE, block, NO_EXPRS, null, null, {
              kind: MetadataKind.MNone,
            });
          }
        }
        // Handle invalid identifiers in property names
        // https://github.com/oven-sh/bun/issues/12039
        if (p2.lexer.is(T.TSyntaxError)) {
          p2.log.error(p2.source, nameRange, `Unexpected ${quoted(name)}`);
          throw new ThrownFailure(Failure.SyntaxError);
        }
        key.value = newExprEString(p2, EString.init(name), nameRange.loc);
        // Parse a shorthand property
        const isShorthandProperty =
          !opts.isClass &&
          kind2 === PropertyKind.Normal &&
          !p2.lexer.is(T.TColon) &&
          !p2.lexer.is(T.TOpenParen) &&
          !p2.lexer.is(T.TLessThan) &&
          !opts.isGenerator &&
          !opts.isAsync &&
          keyword(name) === NoT.None;
        if (isShorthandProperty) {
          if (
            (p2.fnOrArrowDataParse.allowAwait !== AwaitOrYield.AllowIdent && isText(name, "await")) ||
            (p2.fnOrArrowDataParse.allowYield !== AwaitOrYield.AllowIdent && isText(name, "yield"))
          ) {
            if (isText(name, "await")) {
              p2.log.error(p2.source, nameRange, 'Cannot use "await" here');
            } else {
              p2.log.error(p2.source, nameRange, 'Cannot use "yield" here');
            }
          }
          const ref = storeNameInRef(p2, name);
          const value = newExprEIdentifier(p2, eIdentifierInit(ref), key.value.loc);
          // Destructuring patterns have an optional default value
          let initializer: Expr | null = null;
          if (errors2 !== null) {
            if (p2.lexer.is(T.TEquals)) {
              errors2.invalidExprDefaultValue = range(p2.lexer);
              next(p2.lexer);
              initializer = parseExpr(p2, Level.Comma);
            }
          }
          return new Property(initializer, kind2, 1 << PropertyFlag.WasShorthand, null, NO_EXPRS, key.value, value, {
            kind: MetadataKind.MNone,
          });
        }
      }
    }
    let hasTypeParameters: boolean = false;
    let hasDefiniteAssignmentAssertionOperator: boolean = false;
    if (p.typescript) {
      if (opts.isClass) {
        if (p2.lexer.is(T.TQuestion)) {
          // "class X { foo?: number }"
          // "class X { foo!: number }"
          next(p2.lexer);
        } else if (
          p2.lexer.is(T.TExclamation) &&
          !p2.lexer.hasNewlineBefore &&
          (kind2 === PropertyKind.Normal || kind2 === PropertyKind.AutoAccessor) &&
          !opts.isAsync &&
          !opts.isGenerator
        ) {
          // "class X { foo!: number }"
          next(p2.lexer);
          hasDefiniteAssignmentAssertionOperator = true;
        }
      }
      // "class X { foo?<T>(): T }"
      // "const x = { foo<T>(): T {} }"
      if (!hasDefiniteAssignmentAssertionOperator)
        hasTypeParameters =
          skipTypeScriptTypeParameters(p2, TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER) !== SkipTypeParameterResult.DidNotSkipAnything;
    }
    // Parse a class field with an optional initial value
    if (
      opts.isClass &&
      (kind2 === PropertyKind.Normal || kind2 === PropertyKind.AutoAccessor) &&
      !opts.isAsync &&
      !opts.isGenerator &&
      !p2.lexer.is(T.TOpenParen) &&
      !hasTypeParameters &&
      (!p2.lexer.is(T.TOpenParen) || hasDefiniteAssignmentAssertionOperator)
    ) {
      let initializer: Expr | null = null;
      let tsMetadata: Metadata = metadataDefault();
      // Forbid the names "constructor" and "prototype" in some cases
      if (!isComputed) {
        const data = key.value.data;
        if (data.kind === ExprTag.EString) {
          const str = data.value;
          if (str.eqlComptime(BYTES_CONSTRUCTOR) || (opts.isStatic && str.eqlComptime(BYTES_PROTOTYPE)))
            p2.log.error(p2.source, keyRange, "Invalid field name");
        }
      }
      if (p.typescript) {
        if (p2.lexer.is(T.TColon)) {
          next(p2.lexer);
          if (p2.options.features.emitDecoratorMetadata && opts.isClass && opts.tsDecorators.length > 0) {
            tsMetadata = skipTypeScriptTypeWithMetadata(p2, Level.Lowest);
          } else {
            skipTypeScriptType(p2, Level.Lowest);
          }
        }
      }
      if (p2.lexer.is(T.TEquals)) {
        if (p.typescript)
          if (!opts.declareRange.isEmpty())
            p2.log.error(p2.source, range(p2.lexer), 'Class fields that use "declare" cannot be initialized');
        next(p2.lexer);
        // "this" and "super" property access is allowed in field initializers
        const { isThisDisallowed: oldIsThisDisallowed, allowSuperProperty: oldAllowSuperProperty } = p2.fnOrArrowDataParse;
        p2.fnOrArrowDataParse.isThisDisallowed = false;
        p2.fnOrArrowDataParse.allowSuperProperty = true;
        initializer = parseExpr(p2, Level.Comma);
        p2.fnOrArrowDataParse.isThisDisallowed = oldIsThisDisallowed;
        p2.fnOrArrowDataParse.allowSuperProperty = oldAllowSuperProperty;
      }
      // Special-case private identifiers
      const data = key.value.data;
      if (data.kind === ExprTag.EPrivateIdentifier) {
        let private_: EPrivateIdentifier = data.value;
        const name = loadNameFromRef(p2, private_);
        if (isText(name, "#constructor")) p2.log.error(p2.source, keyRange, 'Invalid field name "#constructor"');
        const declare: SymbolKind = opts.isStatic ? SymbolKind.PrivateStaticField : SymbolKind.PrivateField;
        private_ = declareSymbol(p2, declare, key.value.loc, name);
        key.value = key.value.withData({ kind: ExprTag.EPrivateIdentifier, value: private_ });
      }
      expectOrInsertSemicolon(p2.lexer);
      let propFlags: u8 = 0;
      if (isComputed) propFlags |= 1 << PropertyFlag.IsComputed;
      if (opts.isStatic) propFlags |= 1 << PropertyFlag.IsStatic;
      return new Property(initializer, kind2, propFlags, null, opts.tsDecorators, key.value, null, tsMetadata);
    }
    // Auto-accessor fields cannot be methods
    if (kind2 === PropertyKind.AutoAccessor && p2.lexer.is(T.TOpenParen)) {
      p2.log.error(p2.source, keyRange, "auto-accessor properties cannot have a method body");
      throw new ThrownFailure(Failure.SyntaxError);
    }
    // Parse a method expression
    if (p2.lexer.is(T.TOpenParen) || kind2 !== PropertyKind.Normal || opts.isClass || opts.isAsync || opts.isGenerator)
      return parseMethodExpression(p2, kind2, opts, isComputed, key, keyRange);
    // Parse an object key/value pair
    expect(p2.lexer, T.TColon);
    let propFlags: u8 = 0;
    if (isComputed) propFlags |= 1 << PropertyFlag.IsComputed;
    const property = new Property(null, kind2, propFlags, null, NO_EXPRS, key.value, new Expr(locDefault(), { kind: ExprTag.EMissing }), {
      kind: MetadataKind.MNone,
    });
    // `errors` is Option<&mut _>; reborrow via as_deref_mut so the caller's binding stays usable
    property.value = parseExprOrBindings(p2, Level.Comma, errors2, property.value!);
    return property;
  }
}
