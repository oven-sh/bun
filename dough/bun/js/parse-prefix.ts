import { fixedOf } from "dough";
import { display, isText } from "../rust/bytes.ts";
import { Failure, ThrownFailure, attemptFailure } from "./base/failure.ts";
import { storeNameInRef } from "./by-hand.ts";
import { T } from "./ast-lexer-tables.ts";
import { SymbolKind } from "./ast-symbol.ts";
import { Level, OpCode, levelGt, levelGte, levelLt, levelLte } from "./ast-op.ts";
import { isTsArrowFnJsx } from "./parser-typescript.ts";
import { parseJsxElement } from "./parse-jsx.ts";
import { parseImportExpr } from "./parse-import-export.ts";
import { Binding, BindingTag } from "./ast-binding.ts";
import { parseArrowBody, parseFnExpr } from "./parse-fn.ts";
import { Arg, Property, PropertyKind } from "./ast-g.ts";
import { skipTypeScriptType } from "./parse-skip-typescript.ts";
import {
  skipTypeScriptTypeParameters,
  trySkipTypeScriptTypeArgumentsWithBacktracking,
  trySkipTypeScriptTypeParametersThenOpenParenWithBacktracking,
} from "./parse-skip-typescript-3.ts";
import { ENUM_SET_PROPERTY_NONE, SOURCE_RANGE_NONE, SourceRange, locDefault } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { parsePrefix } from "./parse-prefix-2.ts";
import { CallUnwrap, EArray, EBigInt, ENew, EObject, ESpread, EUnary } from "./ast-e.ts";
import { EAwait, ERegExp, ETemplate, TemplateContentsKind } from "./ast-e-2.ts";
import { parseTypeScriptDecorators } from "./parse-typescript.ts";
import { EFlags, EXPR_EMPTY, Expr, ExprTag } from "./ast-expr.ts";
import { parseProperty } from "./parse-property.ts";
import { BIdentifier } from "./ast-b.ts";
import { loc } from "./parser-lexer.ts";
import { expect, expectGreaterThan } from "./parser-lexer-2.ts";
import { expected, next, raw, unexpected } from "./parser-lexer-3.ts";
import { nextInsideJsxElement, range, scanRegExp, toEString } from "./parser-lexer-4.ts";
import { AsyncPrefixExpression, SkipTypeParameterResult, asyncPrefixExpressionFind } from "./parser-parser.ts";
import { AwaitOrYield, DeferredErrors, FnOrArrowDataParse, ParenExprOpts, ParseClassOptions, PropertyOpts } from "./parser-parser-2.ts";
import { DeferredArrowArgErrors } from "./parser-parser-3.ts";
import {
  parseCallArgs,
  parseClass,
  parseExpr,
  parseExprOrBindings,
  parseExprWithFlags,
  parseParenExpr,
  parseTemplateParts,
  parseYieldExpr,
} from "./parser-parse.ts";
import { parseAsyncPrefixExpr } from "./parser-parse-2.ts";
import { MetadataKind } from "./ast-ts.ts";
import { P, isJsxEnabled } from "./parser-p.ts";
import {
  loadNameFromRef,
  newExprClass,
  newExprEArray,
  newExprEArrow,
  newExprEAwait,
  newExprEBigInt,
  newExprEBoolean,
  newExprENew,
  newExprENewTarget,
  newExprENull,
  newExprENumber,
  newExprEObject,
  newExprEPrivateIdentifier,
  newExprERegExp,
  newExprESpread,
  newExprESuper,
  newExprETemplate,
  newExprEUnary,
} from "./parser-p-3.ts";
import { logExprErrors, pushScopeForParsePass } from "./parser-p-6.ts";
import { newSymbol } from "./parser-p-7.ts";
import { markExprAsParenthesized, popScope, willNeedBindingPattern } from "./parser-p-8.ts";
import { LocRef } from "./ast-nodes.ts";
import { ScopeKind } from "./ast-scope.ts";
import {
  NO_EXPRS,
  TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER,
  TYPE_PARAMETER_FLAG_ALLOW_IN_OUT_VARIANCE_ANNOTATIONS,
  UNARY_FLAGS_WAS_ORIGINALLY_DELETE_OF_IDENTIFIER_OR_PROPERTY_ACCESS,
  UNARY_FLAGS_WAS_ORIGINALLY_TYPEOF_IDENTIFIER,
} from "./tables.ts";

export function pfxTSuper(p: P, level: Level): Expr {
  const loc2 = loc(p.lexer);
  const superRange = range(p.lexer);
  next(p.lexer);
  if (p.lexer.is(T.TOpenParen)) {
    if (levelLt(level, Level.Call) && p.fnOrArrowDataParse.allowSuperCall) return newExprESuper(p, loc2);
  } else if (p.lexer.is(T.TDot) || p.lexer.is(T.TOpenBracket)) {
    if (p.fnOrArrowDataParse.allowSuperProperty) return newExprESuper(p, loc2);
  }
  p.log.error(p.source, superRange, 'Unexpected "super"');
  return newExprESuper(p, loc2);
}

export function pfxTOpenParen(p: P, level: Level, flags: EFlags): Expr {
  const loc2 = loc(p.lexer);
  next(p.lexer);
  // Arrow functions aren't allowed in the middle of expressions
  if (levelGt(level, Level.Assign)) {
    // Allow "in" inside parentheses
    const oldAllowIn = p.allowIn;
    p.allowIn = true;
    let value: Expr = parseExpr(p, Level.Lowest);
    value = markExprAsParenthesized(p, value);
    expect(p.lexer, T.TCloseParen);
    p.allowIn = oldAllowIn;
    return value;
  }
  return parseParenExpr(p, loc2, level, new ParenExprOpts(false, false, flags === EFlags.AfterQuestionAndBeforeColon));
}

export function pfxTFalse(p: P): Expr {
  "use inline";
  const loc2 = loc(p.lexer);
  next(p.lexer);
  return newExprEBoolean(p, false, loc2);
}

export function pfxTTrue(p: P): Expr {
  "use inline";
  const loc2 = loc(p.lexer);
  next(p.lexer);
  return newExprEBoolean(p, true, loc2);
}

export function pfxTNull(p: P): Expr {
  "use inline";
  const loc2 = loc(p.lexer);
  next(p.lexer);
  return newExprENull(p, loc2);
}

export function pfxTThis(p: P): Expr {
  "use inline";
  const loc2 = loc(p.lexer);
  if (p.fnOrArrowDataParse.isThisDisallowed) p.log.error(p.source, range(p.lexer), 'Cannot use "this" here');
  next(p.lexer);
  return new Expr(loc2, { kind: ExprTag.EThis });
}

export function pfxTPrivateIdentifier(p: P, level: Level): Expr {
  const loc2 = loc(p.lexer);
  if (!p.allowPrivateIdentifiers || !p.allowIn || levelGte(level, Level.Compare)) {
    unexpected(p.lexer);
    throw new ThrownFailure(Failure.SyntaxError);
  }
  const name = p.lexer.identifier;
  next(p.lexer);
  // Check for "#foo in bar"
  if (!p.lexer.is(T.TIn)) expected(p.lexer, T.TIn);
  const ref = storeNameInRef(p, name);
  return newExprEPrivateIdentifier(p, ref, loc2);
}

export function pfxTIdentifier(p: P, level: Level, flags: EFlags): Expr {
  const loc2 = loc(p.lexer);
  const name = p.lexer.identifier;
  // Fast path: only `async` / `await` / `yield` need `name_range` and the raw
  // (possibly escaped) token text. For every other identifier — the vast
  // majority of identifier-prefix expressions — skip the bounds-checked
  // `raw()` slice and the `range()` construction. Both must be read before
  // `lexer.next()` advances past the token, so compute them here when needed.
  const asyncKind: AsyncPrefixExpression = asyncPrefixExpressionFind(name);
  const [nameRange, raw2]: [SourceRange, View<Uint8Array>] =
    asyncKind === AsyncPrefixExpression.None ? [SOURCE_RANGE_NONE, name] : [range(p.lexer), raw(p.lexer)];
  next(p.lexer);
  // Handle async and await expressions
  switch (asyncKind) {
    case AsyncPrefixExpression.IsAsync:
      if (asyncPrefixExpressionFind(raw2) === AsyncPrefixExpression.IsAsync) return parseAsyncPrefixExpr(p, nameRange, level, flags);
      break;
    case AsyncPrefixExpression.IsAwait:
      if (p.fnOrArrowDataParse.allowAwait === AwaitOrYield.ForbidAll) {
        p.log.error(p.source, nameRange, 'The keyword "await" cannot be used here');
      } else if (p.fnOrArrowDataParse.allowAwait === AwaitOrYield.AllowExpr) {
        if (asyncPrefixExpressionFind(raw2) !== AsyncPrefixExpression.IsAwait) {
          p.log.error(p.source, nameRange, 'The keyword "await" cannot be escaped');
        } else {
          if (p.fnOrArrowDataParse.isTopLevel) p.topLevelAwaitKeyword = nameRange;
          if (p.fnOrArrowDataParse.trackArrowArgErrors)
            p.fnOrArrowDataParse.arrowArgErrors = p.fnOrArrowDataParse.arrowArgErrors.withInvalidExprAwait(nameRange);
          const value = parseExpr(p, Level.Prefix);
          if (p.lexer.is(T.TAsteriskAsterisk)) {
            unexpected(p.lexer);
            throw new ThrownFailure(Failure.SyntaxError);
          }
          return newExprEAwait(p, new EAwait(value), loc2);
        }
      } else {
        p.lexer.prevTokenWasAwaitKeyword = true;
        p.lexer.fnOrArrowStartLoc = p.fnOrArrowDataParse.needsAsyncLoc;
      }
      break;
    case AsyncPrefixExpression.IsYield:
      if (p.fnOrArrowDataParse.allowYield === AwaitOrYield.ForbidAll) {
        p.log.error(p.source, nameRange, 'The keyword "yield" cannot be used here');
      } else if (p.fnOrArrowDataParse.allowYield === AwaitOrYield.AllowExpr) {
        if (asyncPrefixExpressionFind(raw2) !== AsyncPrefixExpression.IsYield) {
          p.log.error(p.source, nameRange, 'The keyword "yield" cannot be escaped');
        } else {
          if (levelGt(level, Level.Assign)) p.log.error(p.source, nameRange, 'Cannot use a "yield" here without parentheses');
          if (p.fnOrArrowDataParse.trackArrowArgErrors)
            p.fnOrArrowDataParse.arrowArgErrors = p.fnOrArrowDataParse.arrowArgErrors.withInvalidExprYield(nameRange);
          return parseYieldExpr(p, loc2);
        }
      } else if (!p.lexer.hasNewlineBefore) {
        if (
          p.lexer.is(T.TNull) ||
          p.lexer.is(T.TIdentifier) ||
          p.lexer.is(T.TFalse) ||
          p.lexer.is(T.TTrue) ||
          p.lexer.is(T.TNumericLiteral) ||
          p.lexer.is(T.TBigIntegerLiteral) ||
          p.lexer.is(T.TStringLiteral)
        )
          p.log.error(p.source, nameRange, 'Cannot use "yield" outside a generator function');
      }
      break;
    case AsyncPrefixExpression.None:
      break;
  }
  // Handle the start of an arrow expression
  if (p.lexer.is(T.TEqualsGreaterThan) && levelLte(level, Level.Assign)) {
    const ref = storeNameInRef(p, name);
    const binding = new Binding(loc2, { kind: BindingTag.BIdentifier, value: new BIdentifier(ref) });
    const args = fixedOf<Arg>([new Arg(NO_EXPRS, binding, null, false, { kind: MetadataKind.MNone })]);
    pushScopeForParsePass(p, ScopeKind.FunctionArgs, loc2);
    // pop_scope runs before `?` propagates
    const fnOrArrowData = new FnOrArrowDataParse(
      loc2,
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
    const arrowResult = attemptFailure(() => parseArrowBody(p, args, fnOrArrowData));
    popScope(p);
    if (arrowResult instanceof ThrownFailure) throw new ThrownFailure(arrowResult.error);
    return newExprEArrow(p, arrowResult, loc2);
  }
  const ref = storeNameInRef(p, name);
  return Expr.initIdentifier(ref, loc2);
}

export function pfxTTemplateHead(p: P): Expr {
  const loc2 = loc(p.lexer);
  const head = toEString(p.lexer);
  const [parts, tailLoc] = parseTemplateParts(p, false);
  return newExprETemplate(p, new ETemplate(null, parts, { kind: TemplateContentsKind.Cooked, value: head }), loc2);
}

export function pfxTNumericLiteral(p: P): Expr {
  "use inline";
  const loc2 = loc(p.lexer);
  const value = newExprENumber(p, p.lexer.number, loc2);
  // p.checkForLegacyOctalLiteral()
  next(p.lexer);
  return value;
}

export function pfxTBigIntegerLiteral(p: P): Expr {
  "use inline";
  const loc2 = loc(p.lexer);
  const value = p.lexer.identifier;
  // markSyntaxFeature bigInt
  next(p.lexer);
  return newExprEBigInt(p, new EBigInt(value), loc2);
}

export function pfxTSlash(p: P): Expr {
  const loc2 = loc(p.lexer);
  scanRegExp(p.lexer);
  // always set regex_flags_start to null to make sure we don't accidentally use the wrong value later
  // Reset after both success and
  // the `next()?` error path: capture, advance, then unconditionally reset before
  // propagating any error from `next()`.
  const value = raw(p.lexer);
  const nextResult = attemptFailure(() => next(p.lexer));
  const flagsOffset = p.lexer.regexFlagsStart;
  p.lexer.regexFlagsStart = null;
  if (nextResult instanceof ThrownFailure) throw new ThrownFailure(nextResult.error);
  return newExprERegExp(p, new ERegExp(value, flagsOffset), loc2);
}

export function pfxTVoid(p: P): Expr {
  const loc2 = loc(p.lexer);
  next(p.lexer);
  const value = parseExpr(p, Level.Prefix);
  if (p.lexer.is(T.TAsteriskAsterisk)) {
    unexpected(p.lexer);
    throw new ThrownFailure(Failure.SyntaxError);
  }
  return newExprEUnary(p, new EUnary(OpCode.UnVoid, value, 0), loc2);
}

export function pfxTTypeof(p: P): Expr {
  const loc2 = loc(p.lexer);
  next(p.lexer);
  const value = parseExpr(p, Level.Prefix);
  if (p.lexer.is(T.TAsteriskAsterisk)) {
    unexpected(p.lexer);
    throw new ThrownFailure(Failure.SyntaxError);
  }
  let flags: u8 = 0;
  const data = value.data;
  if (data.kind === ExprTag.EIdentifier) flags |= UNARY_FLAGS_WAS_ORIGINALLY_TYPEOF_IDENTIFIER;
  return newExprEUnary(p, new EUnary(OpCode.UnTypeof, value, flags), loc2);
}

export function pfxTDelete(p: P): Expr {
  const loc2 = loc(p.lexer);
  next(p.lexer);
  const value = parseExpr(p, Level.Prefix);
  if (p.lexer.is(T.TAsteriskAsterisk)) {
    unexpected(p.lexer);
    throw new ThrownFailure(Failure.SyntaxError);
  }
  const data = value.data;
  if (data.kind === ExprTag.EIndex) {
    const eIndex = data.value;
    const data2 = eIndex.index.data;
    if (data2.kind === ExprTag.EPrivateIdentifier) {
      const private_ = data2.value;
      const name = loadNameFromRef(p, private_);
      const range = new SourceRange(value.loc, name.length);
      p.log.error(p.source, range, `Deleting the private name "${display(name)}" is forbidden`);
    }
  }
  let flags: u8 = 0;
  const data2 = value.data;
  if (data2.kind === ExprTag.EIdentifier || data2.kind === ExprTag.EDot || data2.kind === ExprTag.EIndex)
    flags |= UNARY_FLAGS_WAS_ORIGINALLY_DELETE_OF_IDENTIFIER_OR_PROPERTY_ACCESS;
  return newExprEUnary(p, new EUnary(OpCode.UnDelete, value, flags), loc2);
}

export function pfxTPlus(p: P): Expr {
  const loc2 = loc(p.lexer);
  next(p.lexer);
  const value = parseExpr(p, Level.Prefix);
  if (p.lexer.is(T.TAsteriskAsterisk)) {
    unexpected(p.lexer);
    throw new ThrownFailure(Failure.SyntaxError);
  }
  return newExprEUnary(p, new EUnary(OpCode.UnPos, value, 0), loc2);
}

export function pfxTMinus(p: P): Expr {
  const loc2 = loc(p.lexer);
  next(p.lexer);
  const value = parseExpr(p, Level.Prefix);
  if (p.lexer.is(T.TAsteriskAsterisk)) {
    unexpected(p.lexer);
    throw new ThrownFailure(Failure.SyntaxError);
  }
  return newExprEUnary(p, new EUnary(OpCode.UnNeg, value, 0), loc2);
}

export function pfxTTilde(p: P): Expr {
  const loc2 = loc(p.lexer);
  next(p.lexer);
  const value = parseExpr(p, Level.Prefix);
  if (p.lexer.is(T.TAsteriskAsterisk)) {
    unexpected(p.lexer);
    throw new ThrownFailure(Failure.SyntaxError);
  }
  return newExprEUnary(p, new EUnary(OpCode.UnCpl, value, 0), loc2);
}

export function pfxTExclamation(p: P): Expr {
  const loc2 = loc(p.lexer);
  next(p.lexer);
  const value = parseExpr(p, Level.Prefix);
  if (p.lexer.is(T.TAsteriskAsterisk)) {
    unexpected(p.lexer);
    throw new ThrownFailure(Failure.SyntaxError);
  }
  return newExprEUnary(p, new EUnary(OpCode.UnNot, value, 0), loc2);
}

export function pfxTMinusMinus(p: P): Expr {
  const loc2 = loc(p.lexer);
  next(p.lexer);
  const value = parseExpr(p, Level.Prefix);
  return newExprEUnary(p, new EUnary(OpCode.UnPreDec, value, 0), loc2);
}

export function pfxTPlusPlus(p: P): Expr {
  const loc2 = loc(p.lexer);
  next(p.lexer);
  const value = parseExpr(p, Level.Prefix);
  return newExprEUnary(p, new EUnary(OpCode.UnPreInc, value, 0), loc2);
}

export function pfxTFunction(p: P): Expr {
  "use inline";
  const loc2 = loc(p.lexer);
  return parseFnExpr(p, loc2, false);
}

export function pfxTClass(p: P): Expr {
  const loc2 = loc(p.lexer);
  const classKeyword = range(p.lexer);
  // markSyntaxFEatuer class
  next(p.lexer);
  let name: LocRef | null = null;
  pushScopeForParsePass(p, ScopeKind.ClassName, loc2);
  // Parse an optional class name
  if (p.lexer.is(T.TIdentifier)) {
    const nameText = p.lexer.identifier;
    if (!p.typescript || !isText(nameText, "implements")) {
      if (p.fnOrArrowDataParse.allowAwait !== AwaitOrYield.AllowIdent && isText(nameText, "await"))
        p.log.error(p.source, range(p.lexer), 'Cannot use "await" as an identifier here');
      name = new LocRef(loc(p.lexer), newSymbol(p, SymbolKind.Other, nameText));
      next(p.lexer);
    }
  }
  // Even anonymous classes can have TypeScript type parameters
  if (p.typescript)
    skipTypeScriptTypeParameters(p, TYPE_PARAMETER_FLAG_ALLOW_IN_OUT_VARIANCE_ANNOTATIONS | TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER);
  const class_ = parseClass(
    p,
    classKeyword,
    name,
    new ParseClassOptions(NO_EXPRS, p.typescript || p.options.features.standardDecorators, false),
  );
  popScope(p);
  return newExprClass(p, class_, loc2);
}

export function pfxTAt(p: P): Expr {
  // Parse decorators before a class expression: @dec class { ... }
  const tsDecorators = parseTypeScriptDecorators(p);
  // Expect class keyword after decorators
  if (!p.lexer.is(T.TClass)) {
    expected(p.lexer, T.TClass);
    throw new ThrownFailure(Failure.SyntaxError);
  }
  const loc2 = loc(p.lexer);
  const classKeyword = range(p.lexer);
  next(p.lexer);
  let name: LocRef | null = null;
  pushScopeForParsePass(p, ScopeKind.ClassName, loc2);
  // Parse an optional class name
  if (p.lexer.is(T.TIdentifier)) {
    const nameText = p.lexer.identifier;
    if (!p.typescript || !isText(nameText, "implements")) {
      if (p.fnOrArrowDataParse.allowAwait !== AwaitOrYield.AllowIdent && isText(nameText, "await"))
        p.log.error(p.source, range(p.lexer), 'Cannot use "await" as an identifier here');
      name = new LocRef(loc(p.lexer), newSymbol(p, SymbolKind.Other, nameText));
      next(p.lexer);
    }
  }
  // Even anonymous classes can have TypeScript type parameters
  if (p.typescript)
    skipTypeScriptTypeParameters(p, TYPE_PARAMETER_FLAG_ALLOW_IN_OUT_VARIANCE_ANNOTATIONS | TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER);
  const class_ = parseClass(p, classKeyword, name, new ParseClassOptions(tsDecorators, true, false));
  popScope(p);
  return newExprClass(p, class_, loc2);
}

export function pfxTNew(p: P, flags: EFlags): Expr {
  const loc2 = loc(p.lexer);
  next(p.lexer);
  // Special-case the weird "new.target" expression here
  if (p.lexer.is(T.TDot)) {
    next(p.lexer);
    if (!p.lexer.is(T.TIdentifier) || !isText(raw(p.lexer), "target")) {
      unexpected(p.lexer);
      throw new ThrownFailure(Failure.SyntaxError);
    }
    const range2 = new SourceRange(loc2, range(p.lexer).end() - loc2);
    next(p.lexer);
    return newExprENewTarget(p, range2, loc2);
  }
  // This will become the new expr
  // Parse target into a local, then construct E::New once.
  let target: Expr = EXPR_EMPTY;
  target = parseExprWithFlags(p, Level.Member, flags, target);
  if (p.typescript) if (p.lexer.is(T.TLessThan)) trySkipTypeScriptTypeArgumentsWithBacktracking(p);
  let it: [Fixed<Expr>, Loc];
  if (p.lexer.is(T.TOpenParen)) {
    const callArgs = parseCallArgs(p);
    it = [callArgs.list, callArgs.loc];
  } else {
    it = [NO_EXPRS, -1];
  }
  const [args, closeParensLoc] = it;
  return newExprENew(p, new ENew(target, args, CallUnwrap.Never, closeParensLoc, false), loc2);
}

export function pfxTOpenBracket(p: P, errors: DeferredErrors | null): Expr {
  const loc2 = loc(p.lexer);
  next(p.lexer);
  let isSingleLine: boolean = !p.lexer.hasNewlineBefore;
  const items: Expr[] = [];
  const selfErrors = DeferredErrors.initial();
  let commaAfterSpread: Loc = locDefault();
  // Allow "in" inside arrays
  const oldAllowIn = p.allowIn;
  p.allowIn = true;
  while (!p.lexer.is(T.TCloseBracket)) {
    if (p.lexer.is(T.TComma)) {
      items.push(new Expr(loc(p.lexer), { kind: ExprTag.EMissing }));
    } else if (p.lexer.is(T.TDotDotDot)) {
      const dotsLoc = loc(p.lexer);
      next(p.lexer);
      // Parse into a local then push.
      let value: Expr = EXPR_EMPTY;
      value = parseExprOrBindings(p, Level.Comma, selfErrors, value);
      items.push(newExprESpread(p, new ESpread(value), dotsLoc));
      // Commas are not allowed here when destructuring
      if (p.lexer.is(T.TComma)) commaAfterSpread = loc(p.lexer);
    } else {
      let item: Expr = EXPR_EMPTY;
      item = parseExprOrBindings(p, Level.Comma, selfErrors, item);
      items.push(item);
    }
    if (!p.lexer.is(T.TComma)) break;
    if (p.lexer.hasNewlineBefore) isSingleLine = false;
    next(p.lexer);
    if (p.lexer.hasNewlineBefore) isSingleLine = false;
  }
  if (p.lexer.hasNewlineBefore) isSingleLine = false;
  const closeBracketLoc = loc(p.lexer);
  expect(p.lexer, T.TCloseBracket);
  p.allowIn = oldAllowIn;
  // Is this a binding pattern?
  if (!willNeedBindingPattern(p)) {
    if (errors === null) {
      // Is this an expression?
      logExprErrors(p, selfErrors);
    } else {
      // In this case, we can't distinguish between the two yet
      selfErrors.mergeInto(errors!);
    }
  }
  const itemsList = fixedOf(items);
  return newExprEArray(p, new EArray(itemsList, commaAfterSpread, isSingleLine, false, false, closeBracketLoc), loc2);
}

export function pfxTOpenBrace(p: P, errors: DeferredErrors | null): Expr {
  const loc2 = loc(p.lexer);
  next(p.lexer);
  let isSingleLine: boolean = !p.lexer.hasNewlineBefore;
  const properties: Property[] = [];
  const selfErrors = DeferredErrors.initial();
  let commaAfterSpread: Loc = locDefault();
  // Allow "in" inside object literals
  const oldAllowIn = p.allowIn;
  p.allowIn = true;
  while (!p.lexer.is(T.TCloseBrace)) {
    if (p.lexer.is(T.TDotDotDot)) {
      next(p.lexer);
      let value: Expr = EXPR_EMPTY;
      value = parseExprOrBindings(p, Level.Comma, selfErrors, value);
      properties.push(
        new Property(null, PropertyKind.Spread, ENUM_SET_PROPERTY_NONE, null, NO_EXPRS, null, value, { kind: MetadataKind.MNone }),
      );
      // Commas are not allowed here when destructuring
      if (p.lexer.is(T.TComma)) commaAfterSpread = loc(p.lexer);
    } else {
      // This property may turn out to be a type in TypeScript, which should be ignored
      const propertyOpts = PropertyOpts.initial();
      const prop = parseProperty(p, PropertyKind.Normal, propertyOpts, selfErrors);
      if (prop !== null) properties.push(prop);
    }
    if (!p.lexer.is(T.TComma)) break;
    if (p.lexer.hasNewlineBefore) isSingleLine = false;
    next(p.lexer);
    if (p.lexer.hasNewlineBefore) isSingleLine = false;
  }
  if (p.lexer.hasNewlineBefore) isSingleLine = false;
  const closeBraceLoc = loc(p.lexer);
  expect(p.lexer, T.TCloseBrace);
  p.allowIn = oldAllowIn;
  if (!willNeedBindingPattern(p)) {
    if (errors === null) {
      // Is this an expression?
      logExprErrors(p, selfErrors);
    } else {
      // In this case, we can't distinguish between the two yet
      selfErrors.mergeInto(errors!);
    }
  }
  // BumpVec → Vec via arena slice; see pfx_t_open_bracket.
  const propertiesList = fixedOf(properties);
  return newExprEObject(p, new EObject(propertiesList, commaAfterSpread, isSingleLine, false, false, closeBraceLoc), loc2);
}

export function pfxTLessThan(p: P, level: Level, errors: DeferredErrors | null, flags: EFlags): Expr {
  const loc2 = loc(p.lexer);
  // This is a very complicated and highly ambiguous area of TypeScript
  // syntax. Many similar-looking things are overloaded.
  //
  // TS:
  //
  //   A type cast:
  //     <A>(x)
  //     <[]>(x)
  //     <A[]>(x)
  //
  //   An arrow function with type parameters:
  //     <A>(x) => {}
  //     <A, B>(x) => {}
  //     <A = B>(x) => {}
  //     <A extends B>(x) => {}
  //
  // TSX:
  //
  //   A JSX element:
  //     <A>(x) => {}</A>
  //     <A extends>(x) => {}</A>
  //     <A extends={false}>(x) => {}</A>
  //
  //   An arrow function with type parameters:
  //     <A, B>(x) => {}
  //     <A extends B>(x) => {}
  //
  //   A syntax error:
  //     <[]>(x)
  //     <A[]>(x)
  //     <A>(x) => {}
  //     <A = B>(x) => {}
  if (p.typescript && isJsxEnabled(p)) {
    if (isTsArrowFnJsx(p)) {
      skipTypeScriptTypeParameters(p, TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER);
      expect(p.lexer, T.TOpenParen);
      return parseParenExpr(p, loc2, level, new ParenExprOpts(false, true, false));
    }
  }
  if (isJsxEnabled(p)) {
    // Use NextInsideJSXElement() instead of Next() so we parse "<<" as "<"
    nextInsideJsxElement(p.lexer);
    const element = parseJsxElement(p, loc2);
    // The call to parseJSXElement() above doesn't consume the last
    // TGreaterThan because the caller knows what Next() function to call.
    // Use Next() instead of NextInsideJSXElement() here since the next
    // token is an expression.
    next(p.lexer);
    return element;
  }
  if (p.typescript) {
    // "<T>(x)"
    // "<T>(x) => {}"
    const result = trySkipTypeScriptTypeParametersThenOpenParenWithBacktracking(p);
    if (result !== SkipTypeParameterResult.DidNotSkipAnything) {
      expect(p.lexer, T.TOpenParen);
      return parseParenExpr(p, loc2, level, new ParenExprOpts(false, result === SkipTypeParameterResult.DefinitelyTypeParameters, false));
    }
    // "<T>x"
    next(p.lexer);
    skipTypeScriptType(p, Level.Lowest);
    expectGreaterThan(false, p.lexer);
    return parsePrefix(p, level, errors, flags);
  }
  unexpected(p.lexer);
  throw new ThrownFailure(Failure.SyntaxError);
}

export function pfxTImport(p: P, level: Level): Expr {
  "use inline";
  const loc2 = loc(p.lexer);
  next(p.lexer);
  return parseImportExpr(p, loc2, level);
}
