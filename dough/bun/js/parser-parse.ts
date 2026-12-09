import { fixedOf } from "dough";
import { bytesOf, isText, kept } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { Ref } from "../rust/core.ts";
import { Failure, ThrownFailure, attemptFailure, hasStack } from "./base/failure.ts";
import { NO_REF } from "./base/ref.ts";
import { storeNameInRef } from "./by-hand.ts";
import { toUtf8 } from "./base/text.ts";
import { T, tIsCloseBraceOrEof } from "./ast-lexer-tables.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import { SymbolKind } from "./ast-symbol.ts";
import { Level, levelGt, levelGte, levelLt, levelSub } from "./ast-op.ts";
import { isStartOfExpression } from "./parser-typescript.ts";
import { LocalKind, LocalOrigin, SClass, SLocal } from "./ast-s.ts";
import { parseSuffix } from "./parse-suffix-2.ts";
import { maybeCommaSpreadError } from "./parser-fold.ts";
import { Binding, BindingTag } from "./ast-binding.ts";
import { parseArrowBody } from "./parse-fn.ts";
import { Arg, Class, Property, PropertyKind } from "./ast-g.ts";
import { skipTypeScriptType, skipTypescriptReturnType } from "./parse-skip-typescript.ts";
import {
  isTypeScriptArrowReturnTypeAfterQuestionAndBeforeColon,
  skipTypeScriptTypeArguments,
  skipTypeScriptTypeParameters,
  trySkipTypeScriptArrowReturnTypeWithBacktracking,
} from "./parse-skip-typescript-3.ts";
import { SOURCE_RANGE_NONE, SourceRange } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { parsePrefix } from "./parse-prefix-2.ts";
import { CallKind, CallUnwrap, ECall, ESpread } from "./ast-e.ts";
import { EAwait, EYield, TemplateContentsKind, TemplatePart } from "./ast-e-2.ts";
import type { TemplateContents } from "./ast-e-2.ts";
import { parseTypeScriptDecorators } from "./parse-typescript.ts";
import { EFlags, EXPR_EMPTY, Expr, ExprTag } from "./ast-expr.ts";
import { parseProperty } from "./parse-property.ts";
import { isIdentifierOrKeyword, loc } from "./parser-lexer.ts";
import { expect } from "./parser-lexer-2.ts";
import { expected, isContextualKeyword, next, raw, unexpected } from "./parser-lexer-3.ts";
import { nextInsideJsxElement, range, toEString } from "./parser-lexer-4.ts";
import { expectInsideJsxElement, rawTemplateContents, rescanCloseBraceAsTemplateToken } from "./parser-lexer-5.ts";
import { ExprListLoc, ExprOrLetStmt } from "./parser-parser.ts";
import {
  AwaitOrYield,
  DeferredErrors,
  FnOrArrowDataParse,
  InvalidLoc,
  LexicalDecl,
  ParenExprOpts,
  ParseClassOptions,
  ParseStatementOptions,
  PropertyOpts,
  statementScopeIsNamespace,
} from "./parser-parser-2.ts";
import { DeferredArrowArgErrors } from "./parser-parser-3.ts";
import { parseAndDeclareDecls } from "./parser-parse-2.ts";
import { MetadataKind } from "./ast-ts.ts";
import { P } from "./parser-p.ts";
import {
  newExprEArrow,
  newExprEAwait,
  newExprECall,
  newExprEIdentifier,
  newExprESpread,
  newExprEString,
  newExprEYield,
} from "./parser-p-3.ts";
import { logArrowArgErrors } from "./parser-p-4.ts";
import {
  convertExprToBindingAndInitializer,
  forbidLexicalDecl,
  logExprErrors,
  popAndDiscardScope,
  pushScopeForParsePass,
} from "./parser-p-6.ts";
import { checkForNonBmpCodePoint, discardScopesUpTo, requireInitializers } from "./parser-p-7.ts";
import { declareSymbol, markExprAsParenthesized, popScope } from "./parser-p-8.ts";
import { popAndFlattenScope } from "./parser-p-11.ts";
import { LocRef, NoOptionalChain, StmtOrExprKind } from "./ast-nodes.ts";
import { ScopeKind } from "./ast-scope.ts";
import {
  NO_DECLS,
  NO_EXPRS,
  TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER,
  TYPE_PARAMETER_FLAG_ALLOW_IN_OUT_VARIANCE_ANNOTATIONS,
} from "./tables.ts";

const BYTES_IMPLEMENTS = bytesOf("implements");
const BYTES_CONSTRUCTOR = bytesOf("constructor");
const BYTES_ASYNC = bytesOf("async");

export function parseExprOrBindings(p: P, level: Level, errors: DeferredErrors | null, expr: Expr): Expr {
  "use inline";
  return parseExprCommon(p, level, errors, EFlags.None, expr);
}

export function parseExpr(p: P, level: Level): Expr {
  "use inline";
  let expr: Expr = EXPR_EMPTY;
  expr = parseExprCommon(p, level, null, EFlags.None, expr);
  return expr;
}

export function parseExprWithFlags(p: P, level: Level, flags: EFlags, expr: Expr): Expr {
  "use inline";
  return parseExprCommon(p, level, null, flags, expr);
}

function parseExprCommon(p: P, level: Level, errors: DeferredErrors | null, flags: EFlags, expr: Expr): Expr {
  if (!hasStack()) throw new ThrownFailure(Failure.StackOverflow);
  const hadPureCommentBefore = p.lexer.hasPureCommentBefore && !p.options.ignoreDceAnnotations;
  expr = parsePrefix(p, level, errors, flags);
  if (hadPureCommentBefore && levelLt(level, Level.Call)) {
    expr = parseSuffix(p, expr, levelSub(Level.Call, 1), errors, flags);
    const data = expr.data;
    if (data.kind === ExprTag.ECall) {
      const ex = data.value;
      ex.canBeUnwrappedIfUnused = CallUnwrap.IfUnused;
    } else if (data.kind === ExprTag.ENew) {
      const ex2 = data.value;
      ex2.canBeUnwrappedIfUnused = CallUnwrap.IfUnused;
    }
  }
  const token = p.lexer.token;
  if (
    token === T.TCloseParen ||
    token === T.TSemicolon ||
    token === T.TCloseBracket ||
    token === T.TCloseBrace ||
    token === T.TColon ||
    (token === T.TComma && levelGte(level, Level.Comma))
  )
    return expr;
  return parseSuffix(p, expr, level, errors, flags);
}

export function parseYieldExpr(p: P, loc2: Loc): Expr {
  const p2 = p;
  let isStar: boolean = false;
  let value: Expr | null = null;
  // Nothing after a line break belongs to the "yield".
  if (!p2.lexer.hasNewlineBefore) {
    // Parse a yield-from expression, which yields from an iterator
    isStar = p2.lexer.is(T.TAsterisk);
    if (isStar) next(p2.lexer);
    // After "*" the operand is parsed whatever follows.
    if (isStar || isStartOfExpressionOrShiftAssign(p2)) value = parseExpr(p2, Level.Yield);
  }
  // `parseAssignmentExpressionOrHigher` returns it as it is: like the body of an arrow
  // function it ends the assignment expression.
  p2.afterArrowBodyLoc = loc(p2.lexer);
  return newExprEYield(p2, new EYield(value, isStar), loc2);
}

/**
 * `isStartOfExpression`. TypeScript's scanner always produces `>` first and only rescans on request, so until then `>>=` and `>>>=`
 * count as binary operators, and a binary operator counts as the start of an expression with a missing left operand.
 */
function isStartOfExpressionOrShiftAssign(p: P): boolean {
  "use cold";
  return isStartOfExpression(p) || p.lexer.is(T.TGreaterThanGreaterThanEquals) || p.lexer.is(T.TGreaterThanGreaterThanGreaterThanEquals);
}

export function parseClass(p: P, classKeyword: SourceRange, name: LocRef | null, classOpts: ParseClassOptions): Class {
  const p2 = p;
  let extends_: Expr | null = null;
  let hasDecorators: boolean = false;
  let hasAutoAccessor: boolean = false;
  if (p2.lexer.is(T.TExtends)) {
    next(p2.lexer);
    extends_ = parseExpr(p2, Level.New);
    // TypeScript's type argument parser inside expressions backtracks if the
    // first token after the end of the type parameter list is "{", so the
    // parsed expression above will have backtracked if there are any type
    // arguments. This means we have to re-parse for any type arguments here.
    // This seems kind of wasteful to me but it's what the official compiler
    // does and it probably doesn't have that high of a performance overhead
    // because "extends" clauses aren't that frequent, so it should be ok.
    if (p.typescript) skipTypeScriptTypeArguments(false, false, p2);
  }
  if (p.typescript) {
    if (isContextualKeyword(p2.lexer, BYTES_IMPLEMENTS)) {
      next(p2.lexer);
      for (;;) {
        skipTypeScriptType(p2, Level.Lowest);
        if (!p2.lexer.is(T.TComma)) break;
        next(p2.lexer);
      }
    }
  }
  const bodyLoc = loc(p2.lexer);
  expect(p2.lexer, T.TOpenBrace);
  const properties: Property[] = [];
  // Allow "in" and private fields inside class bodies
  const { allowIn: oldAllowIn, allowPrivateIdentifiers: oldAllowPrivateIdentifiers } = p2;
  p2.allowIn = true;
  p2.allowPrivateIdentifiers = true;
  // A scope is needed for private identifiers
  const scopeIndex = pushScopeForParsePass(p2, ScopeKind.ClassBody, bodyLoc);
  while (!tIsCloseBraceOrEof(p2.lexer.token)) {
    if (p2.lexer.is(T.TSemicolon)) {
      next(p2.lexer);
      continue;
    }
    // `opts` is fully
    // reinitialized here every iteration before any read, so declare
    // per-iteration.
    const opts = new PropertyOpts(
      SOURCE_RANGE_NONE,
      false,
      false,
      false,
      true,
      extends_ !== null,
      classOpts.allowTsDecorators,
      false,
      NO_EXPRS,
      false,
      false,
    );
    // Parse decorators for this property
    const firstDecoratorLoc = loc(p2.lexer);
    const propertyScopeIndex = p2.scopesInOrder.length;
    if (opts.allowTsDecorators) {
      opts.tsDecorators = parseTypeScriptDecorators(p2);
      opts.hasClassDecorators = classOpts.tsDecorators.length > 0;
      hasDecorators = hasDecorators || opts.tsDecorators.length > 0;
    }
    // This property may turn out to be a type in TypeScript, which should be ignored
    const property = parseProperty(p2, PropertyKind.Normal, opts, null);
    if (property !== null) {
      const starts = p2.startsForParseOnly;
      if (starts !== null) {
        const block = property.classStaticBlockRef();
        const namedAt = block !== null ? block.loc : property.key !== null ? property.key.loc : null;
        if (namedAt !== null) starts.classElements.set(namedAt, firstDecoratorLoc);
      }
      properties.push(property);
      hasAutoAccessor = hasAutoAccessor || property.kind === PropertyKind.AutoAccessor;
      // Forbid decorators on class constructors
      if (opts.tsDecorators.length > 0) {
        const key = property.key;
        if (key !== null) {
          const data = key.data;
          if (data.kind === ExprTag.EString) {
            const str = data.value;
            if (str.eqlComptime(BYTES_CONSTRUCTOR))
              p2.log.errorAt(p2.source, firstDecoratorLoc, "TypeScript does not allow decorators on class constructors");
          }
        }
      }
      hasDecorators = hasDecorators || opts.hasArgumentDecorators;
    } else {
      // The property was dropped (e.g. a TypeScript overload signature or
      // abstract method), which drops its decorators and computed key too.
      // Discard any scopes recorded while parsing them or the visit pass
      // will hit a scope order mismatch.
      discardScopesUpTo(p2, propertyScopeIndex);
    }
  }
  if (classOpts.isTypeScriptDeclare) {
    popAndDiscardScope(p2, scopeIndex);
  } else {
    popScope(p2);
  }
  p2.allowIn = oldAllowIn;
  p2.allowPrivateIdentifiers = oldAllowPrivateIdentifiers;
  const closeBraceLoc = loc(p2.lexer);
  expect(p2.lexer, T.TCloseBrace);
  const hasAnyDecorators = hasDecorators || classOpts.tsDecorators.length > 0;
  return new Class(
    classKeyword,
    classOpts.tsDecorators,
    name,
    extends_,
    bodyLoc,
    closeBraceLoc,
    fixedOf(properties),
    hasAnyDecorators,
    p2.options.features.standardDecorators && (hasAnyDecorators || hasAutoAccessor),
    false,
    NO_REF,
  );
}

export function parseTemplateParts(p: P, includeRaw: boolean): [Fixed<TemplatePart>, Loc] {
  const p2 = p;
  const parts: TemplatePart[] = [];
  // Allow "in" inside template literals
  const oldAllowIn = p2.allowIn;
  p2.allowIn = true;
  // Reassigned every iteration of the (always-entered) loop body before
  // any read; the loop's only `break` is after the assignment.
  let tailLoc: Loc;
  for (;;) {
    next(p2.lexer);
    const value = parseExpr(p2, Level.Lowest);
    tailLoc = loc(p2.lexer);
    rescanCloseBraceAsTemplateToken(p2.lexer);
    const tail: TemplateContents = !includeRaw
      ? { kind: TemplateContentsKind.Cooked, value: toEString(p2.lexer) }
      : { kind: TemplateContentsKind.Raw, value: rawTemplateContents(p2.lexer) };
    parts.push(new TemplatePart(value, tailLoc, tail));
    if (p2.lexer.is(T.TTemplateTail)) {
      next(p2.lexer);
      break;
    }
  }
  p2.allowIn = oldAllowIn;
  // `from_bump` leaks into the arena and wraps the unique `&'bump mut [T]`
  // so mutable provenance is preserved for the visit pass.
  return [fixedOf(parts), tailLoc];
}

export function parseStringLiteral(p: P): Expr {
  const p2 = p;
  const loc2 = loc(p2.lexer);
  const str = toEString(p2.lexer);
  str.preferTemplate = p2.lexer.is(T.TNoSubstitutionTemplateLiteral);
  const expr = newExprEString(p2, str, loc2);
  next(p2.lexer);
  return expr;
}

export function parseCallArgs(p: P): ExprListLoc {
  // Allow "in" inside call arguments; restored on every exit path
  const oldAllowIn = p.allowIn;
  p.allowIn = true;
  const result = attemptFailure(() => parseCallArgsInner(p));
  p.allowIn = oldAllowIn;
  if (result instanceof ThrownFailure) throw new ThrownFailure(result.error);
  return result;
}

function parseCallArgsInner(p: P): ExprListLoc {
  const p2 = p;
  const args: Expr[] = [];
  expect(p2.lexer, T.TOpenParen);
  while (!p2.lexer.is(T.TCloseParen)) {
    const loc2 = loc(p2.lexer);
    const isSpread = p2.lexer.is(T.TDotDotDot);
    if (isSpread) {
      // p.mark_syntax_feature(compat.rest_argument, p.lexer.range());
      next(p2.lexer);
    }
    let arg: Expr = parseExpr(p2, Level.Comma);
    if (isSpread) arg = newExprESpread(p2, new ESpread(arg), loc2);
    args.push(arg);
    if (!p2.lexer.is(T.TComma)) break;
    next(p2.lexer);
  }
  const closeParenLoc = loc(p2.lexer);
  expect(p2.lexer, T.TCloseParen);
  return new ExprListLoc(fixedOf(args), closeParenLoc);
}

export function parseJsxPropValueIdentifier(p: P, previousStringWithBackslashLoc: Ref<Loc>): Expr {
  const p2 = p;
  // Use NextInsideJSXElement() not Next() so we can parse a JSX-style string literal
  nextInsideJsxElement(p2.lexer);
  if (p2.lexer.is(T.TStringLiteral)) {
    previousStringWithBackslashLoc.value = Math.max(loc(p2.lexer), p2.lexer.previousBackslashQuoteInJsx.loc);
    const estr = toEString(p2.lexer);
    const expr = newExprEString(p2, estr, previousStringWithBackslashLoc.value);
    nextInsideJsxElement(p2.lexer);
    return expr;
  }
  // Use Expect() not ExpectInsideJSXElement() so we can parse expression tokens
  expect(p2.lexer, T.TOpenBrace);
  const value = parseExpr(p2, Level.Lowest);
  expectInsideJsxElement(p2.lexer, T.TCloseBrace);
  return value;
}

/** This assumes that the open parenthesis has already been parsed by the caller */
export function parseParenExpr(p: P, loc2: Loc, level: Level, opts: ParenExprOpts): Expr {
  const p2 = p;
  const itemsList: Expr[] = [];
  const errors = DeferredErrors.initial();
  let arrowArgErrors: DeferredArrowArgErrors = DeferredArrowArgErrors.initial();
  let spreadRange: SourceRange = SourceRange.initial();
  let typeColonRange: SourceRange = SourceRange.initial();
  let commaAfterSpread: Loc = -1;
  // Push a scope assuming this is an arrow function. It may not be, in which
  // case we'll need to roll this change back. This has to be done ahead of
  // parsing the arguments instead of later on when we hit the "=>" token and
  // we know it's an arrow function because the arguments may have default
  // values that introduce new scopes and declare new symbols. If this is an
  // arrow function, then those new scopes will need to be parented under the
  // scope of the arrow function itself.
  const scopeIndex = pushScopeForParsePass(p2, ScopeKind.FunctionArgs, loc2);
  // Allow "in" inside parentheses
  const oldAllowIn = p2.allowIn;
  p2.allowIn = true;
  // Forbid "await" and "yield", but only for arrow functions
  const oldFnOrArrowData = p2.fnOrArrowDataParse.copy();
  p2.fnOrArrowDataParse.arrowArgErrors = arrowArgErrors;
  p2.fnOrArrowDataParse.trackArrowArgErrors = true;
  // Scan over the comma-separated arguments or expressions
  while (!p2.lexer.is(T.TCloseParen)) {
    const isSpread = p2.lexer.is(T.TDotDotDot);
    if (isSpread) {
      spreadRange = range(p2.lexer);
      // p.markSyntaxFeature()
      next(p2.lexer);
    }
    // We don't know yet whether these are arguments or expressions, so parse
    p2.latestArrowArgLoc = loc(p2.lexer);
    let item: Expr = EXPR_EMPTY;
    item = parseExprOrBindings(p2, Level.Comma, errors, item);
    if (isSpread) item = newExprESpread(p2, new ESpread(item), loc2);
    // Skip over types
    if (p.typescript && p2.lexer.is(T.TColon)) {
      typeColonRange = range(p2.lexer);
      next(p2.lexer);
      skipTypeScriptType(p2, Level.Lowest);
    }
    // There may be a "=" after the type (but not after an "as" cast)
    if (p.typescript && p2.lexer.is(T.TEquals) && p2.forbidSuffixAfterAsLoc !== loc(p2.lexer)) {
      next(p2.lexer);
      const rhs = parseExpr(p2, Level.Comma);
      item = Expr.assign(item, rhs);
    }
    itemsList.push(item);
    if (!p2.lexer.is(T.TComma)) break;
    // Spread arguments must come last. If there's a spread argument followed
    if (isSpread) commaAfterSpread = loc(p2.lexer);
    // Eat the comma token
    next(p2.lexer);
  }
  const items = itemsList;
  // The parenthetical construct must end with a close parenthesis
  expect(p2.lexer, T.TCloseParen);
  // Restore "in" operator status before we parse the arrow function body
  p2.allowIn = oldAllowIn;
  // Also restore "await" and "yield" expression errors
  p2.fnOrArrowDataParse = oldFnOrArrowData;
  // Are these arguments to an arrow function?
  let isArrowFn: boolean = p2.lexer.is(T.TEqualsGreaterThan);
  if (isArrowFn || opts.forceArrowFn || (p.typescript && p2.lexer.is(T.TColon))) {
    // Arrow functions are not allowed inside certain expressions
    if (levelGt(level, Level.Assign)) {
      unexpected(p2.lexer);
      throw new ThrownFailure(Failure.SyntaxError);
    }
    const invalidLog: InvalidLoc[] = [];
    const args: Arg[] = [];
    if (opts.isAsync) {
    }
    // First, try converting the expressions to bindings
    for (let i = 0; i < items.length; i++) {
      let isSpread: boolean = false;
      const data = items[i].data;
      if (data.kind === ExprTag.ESpread) {
        const v = data.value;
        isSpread = true;
        const inner = v.value;
        items[i] = inner;
      }
      const item = new Ref<Expr>(items[i]);
      const tuple = convertExprToBindingAndInitializer(p2, item, invalidLog, isSpread);
      // double allocations
      args.push(
        new Arg(
          NO_EXPRS,
          tuple.binding !== null ? tuple.binding : new Binding(item.value.loc, { kind: BindingTag.BMissing }),
          tuple.expr,
          false,
          { kind: MetadataKind.MNone },
        ),
      );
    }
    const arrowData = new FnOrArrowDataParse(
      -1,
      opts.isAsync ? AwaitOrYield.AllowExpr : AwaitOrYield.AllowIdent,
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
    // Avoid parsing TypeScript code like "a ? (1 + 2) : (3 + 4)" as an arrow
    // function. The ":" after the ")" may be a return type annotation, so we
    // attempt to convert the expressions to bindings first before deciding
    // whether this is an arrow function, and only pick an arrow function if
    // there were no conversion errors.
    if (p.typescript && p2.lexer.is(T.TColon) && invalidLog.length === 0) {
      if (opts.isAfterQuestionAndBeforeColon) {
        // Only do this very expensive check if we must
        isArrowFn = isTypeScriptArrowReturnTypeAfterQuestionAndBeforeColon(p2, arrowData);
        if (isArrowFn) {
          // We know this will succeed because we've already done it once above
          next(p2.lexer);
          skipTypescriptReturnType(p2);
        }
      } else {
        // Otherwise, do the less expensive check
        isArrowFn = trySkipTypeScriptArrowReturnTypeWithBacktracking(p2);
      }
    }
    if (isArrowFn || opts.forceArrowFn) {
      maybeCommaSpreadError(p2, commaAfterSpread);
      arrowArgErrors = logArrowArgErrors(p2, arrowArgErrors);
      // Now that we've decided we're an arrow function, report binding pattern
      // conversion errors
      if (invalidLog.length !== 0) for (const loc3 of invalidLog) loc3.addError(p2.log, p2.source);
      const argsSlice = fixedOf(args);
      const arrow = parseArrowBody(p2, argsSlice, arrowData);
      arrow.isAsync = opts.isAsync;
      arrow.hasRestArg = spreadRange.len > 0;
      popScope(p2);
      return newExprEArrow(p2, arrow, loc2);
    }
  }
  // If we get here, it's not an arrow function so undo the pushing of the
  // scope we did earlier. This needs to flatten any child scopes into the
  // parent scope as if the scope was never pushed in the first place.
  popAndFlattenScope(p2, scopeIndex);
  // If this isn't an arrow function, then types aren't allowed
  if (typeColonRange.len > 0) {
    p2.log.error(p2.source, typeColonRange, 'Unexpected ":"');
    throw new ThrownFailure(Failure.SyntaxError);
  }
  // Are these arguments for a call to a function named "async"?
  if (opts.isAsync) {
    logExprErrors(p2, errors);
    const asyncRef = storeNameInRef(p2, BYTES_ASYNC);
    const asyncExpr = newExprEIdentifier(p2, asyncRef, loc2);
    return newExprECall(p2, new ECall(asyncExpr, fixedOf(items), NoOptionalChain.None, CallKind.Plain, -1, CallUnwrap.Never, false), loc2);
  }
  // Is this a chain of expressions and comma operators?
  if (items.length > 0) {
    logExprErrors(p2, errors);
    if (spreadRange.len > 0) {
      p2.log.error(p2.source, typeColonRange, 'Unexpected "..."');
      throw new ThrownFailure(Failure.SyntaxError);
    }
    let value: Expr = Expr.joinAllWithComma(items);
    value = markExprAsParenthesized(p2, value);
    return value;
  }
  // Indicate that we expected an arrow function
  expected(p2.lexer, T.TEqualsGreaterThan);
  throw new ThrownFailure(Failure.SyntaxError);
}

export function parseLabelName(p: P): LocRef | null {
  const p2 = p;
  if (!p2.lexer.is(T.TIdentifier) || p2.lexer.hasNewlineBefore) return null;
  const name = new LocRef(loc(p2.lexer), storeNameInRef(p2, p2.lexer.identifier));
  next(p2.lexer);
  return name;
}

export function parseClassStmt(p: P, loc2: Loc, opts: ParseStatementOptions): Stmt {
  const p2 = p;
  let name: LocRef | null = null;
  const classKeyword = range(p2.lexer);
  if (p2.lexer.is(T.TClass)) {
    //marksyntaxfeature
    next(p2.lexer);
  } else {
    expected(p2.lexer, T.TClass);
  }
  const isIdentifier = p2.lexer.is(T.TIdentifier);
  if (!opts.isNameOptional || (isIdentifier && (!p.typescript || !isText(p2.lexer.identifier, "implements")))) {
    const nameLoc = loc(p2.lexer);
    const nameText = p2.lexer.identifier;
    expect(p2.lexer, T.TIdentifier);
    // We must return here
    // or the lexer will crash loop!
    // example:
    // export class {}
    if (!isIdentifier) throw new ThrownFailure(Failure.SyntaxError);
    if (p2.fnOrArrowDataParse.allowAwait !== AwaitOrYield.AllowIdent && isText(nameText, "await"))
      p2.log.error(p2.source, range(p2.lexer), 'Cannot use "await" as an identifier here');
    name = new LocRef(nameLoc, NO_REF);
    if (!opts.isTypescriptDeclare) name! = name!.withRef(declareSymbol(p2, SymbolKind.Class, nameLoc, nameText));
  }
  // Even anonymous classes can have TypeScript type parameters
  if (p.typescript)
    skipTypeScriptTypeParameters(p2, TYPE_PARAMETER_FLAG_ALLOW_IN_OUT_VARIANCE_ANNOTATIONS | TYPE_PARAMETER_FLAG_ALLOW_CONST_MODIFIER);
  const classOpts = new ParseClassOptions(NO_EXPRS, true, opts.isTypescriptDeclare);
  const dec = opts.tsDecorators;
  if (dec !== null) classOpts.tsDecorators = dec.values;
  const scopeIndex = pushScopeForParsePass(p2, ScopeKind.ClassName, loc2);
  const class_ = parseClass(p2, classKeyword, name, classOpts);
  if (p.typescript) {
    if (opts.isTypescriptDeclare) {
      popAndDiscardScope(p2, scopeIndex);
      if (statementScopeIsNamespace(opts.scope) && opts.isExport) p2.hasNonLocalExportDeclareInsideNamespace = true;
      return new Stmt(loc2, { kind: StmtTag.STypeScript });
    }
  }
  popScope(p2);
  return new Stmt(loc2, { kind: StmtTag.SClass, value: new SClass(class_, opts.isExport) });
}

export function parseClauseAlias(p: P, kind: Uint8Array): Bytes {
  const p2 = p;
  const loc2 = loc(p2.lexer);
  // The alias may now be a utf-16 (not wtf-16) string (see https://github.com/tc39/ecma262/pull/2154)
  if (p2.lexer.is(T.TStringLiteral)) {
    const estr = toEString(p2.lexer);
    if (estr.isUtf8()) return estr.slice8();
    // Lone surrogates are replaced with U+FFFD; the surrogate-error
    // diagnostic path is dropped until the strict variant lands.
    const aliasUtf8 = toUtf8(estr.units());
    const leaked = kept(aliasUtf8.view());
    return leaked;
  }
  // The alias may be a keyword
  if (!isIdentifierOrKeyword(p2.lexer)) expect(p2.lexer, T.TIdentifier);
  const alias = p2.lexer.identifier;
  checkForNonBmpCodePoint(p2, loc2, alias);
  return alias;
}

export function parseExprOrLetStmt(p: P, opts: ParseStatementOptions): ExprOrLetStmt {
  const p2 = p;
  const tokenRange = range(p2.lexer);
  if (!p2.lexer.is(T.TIdentifier)) return new ExprOrLetStmt({ kind: StmtOrExprKind.Expr, value: parseExpr(p2, Level.Lowest) }, NO_DECLS);
  const raw2 = raw(p2.lexer);
  if (isText(raw2, "let")) {
    next(p2.lexer);
    if (p2.lexer.is(T.TIdentifier) || p2.lexer.is(T.TOpenBracket) || p2.lexer.is(T.TOpenBrace)) {
      if (opts.lexicalDecl === LexicalDecl.AllowAll || !p2.lexer.hasNewlineBefore || p2.lexer.is(T.TOpenBracket)) {
        if (opts.lexicalDecl !== LexicalDecl.AllowAll) forbidLexicalDecl(p2, tokenRange.loc);
        const decls = parseAndDeclareDecls(p2, SymbolKind.Other, opts);
        const declsSlice = fixedOf(decls);
        return new ExprOrLetStmt(
          {
            kind: StmtOrExprKind.Stmt,
            value: new Stmt(tokenRange.loc, {
              kind: StmtTag.SLocal,
              value: new SLocal(LocalKind.KLet, fixedOf(decls), opts.isExport, LocalOrigin.Normal),
            }),
          },
          declsSlice,
        );
      }
    }
  } else if (isText(raw2, "using")) {
    // Handle an "using" declaration
    if (opts.isExport) p2.log.errorAt(p2.source, tokenRange.loc, 'Cannot use "export" with a "using" declaration');
    next(p2.lexer);
    if (p2.lexer.is(T.TIdentifier) && !p2.lexer.hasNewlineBefore) {
      if (opts.lexicalDecl !== LexicalDecl.AllowAll) forbidLexicalDecl(p2, tokenRange.loc);
      // p.markSyntaxFeature(.using, token_range.loc);
      opts.isUsingStatement = true;
      const decls = parseAndDeclareDecls(p2, SymbolKind.Constant, opts);
      const declsSlice = fixedOf(decls);
      if (opts.isTypescriptDeclare) {
        // TypeScript does not allow "using" declarations in ambient
        // contexts ("declare using x", "declare namespace { using x }").
        // Their bindings are also never declared as symbols, so
        // require_initializers (which looks up the binding's symbol)
        // must not run here.
        p2.log.errorAt(p2.source, tokenRange.loc, 'Cannot use "declare" with a "using" declaration');
      } else if (!opts.isForLoopInit) {
        requireInitializers(p2, LocalKind.KUsing, decls);
      }
      return new ExprOrLetStmt(
        {
          kind: StmtOrExprKind.Stmt,
          value: new Stmt(tokenRange.loc, {
            kind: StmtTag.SLocal,
            value: new SLocal(LocalKind.KUsing, fixedOf(decls), false, LocalOrigin.Normal),
          }),
        },
        declsSlice,
      );
    }
  } else {
    if (p2.fnOrArrowDataParse.allowAwait === AwaitOrYield.AllowExpr && isText(raw2, "await")) {
      // Handle an "await using" declaration
      if (opts.isExport) p2.log.errorAt(p2.source, tokenRange.loc, 'Cannot use "export" with an "await using" declaration');
      if (p2.fnOrArrowDataParse.isTopLevel) p2.topLevelAwaitKeyword = tokenRange;
      next(p2.lexer);
      const raw22 = raw(p2.lexer);
      let value: Expr;
      if (p2.lexer.is(T.TIdentifier) && isText(raw22, "using")) {
        value2: {
          // const using_loc = p.saveExprCommentsHere();
          const usingRange = range(p2.lexer);
          next(p2.lexer);
          if (p2.lexer.is(T.TIdentifier) && !p2.lexer.hasNewlineBefore) {
            // It's an "await using" declaration if we get here
            if (opts.lexicalDecl !== LexicalDecl.AllowAll) forbidLexicalDecl(p2, usingRange.loc);
            // p.markSyntaxFeature(.using, using_range.loc);
            opts.isUsingStatement = true;
            const decls = parseAndDeclareDecls(p2, SymbolKind.Constant, opts);
            const declsSlice = fixedOf(decls);
            if (opts.isTypescriptDeclare) {
              p2.log.errorAt(p2.source, tokenRange.loc, 'Cannot use "declare" with an "await using" declaration');
            } else if (!opts.isForLoopInit) {
              requireInitializers(p2, LocalKind.KAwaitUsing, decls);
            }
            return new ExprOrLetStmt(
              {
                kind: StmtOrExprKind.Stmt,
                value: new Stmt(tokenRange.loc, {
                  kind: StmtTag.SLocal,
                  value: new SLocal(LocalKind.KAwaitUsing, fixedOf(decls), false, LocalOrigin.Normal),
                }),
              },
              declsSlice,
            );
          }
          const r = storeNameInRef(p2, raw22);
          value = newExprEIdentifier(p2, r, usingRange.loc);
          break value2;
        }
      } else {
        value = parseExpr(p2, Level.Prefix);
      }
      if (p2.lexer.is(T.TAsteriskAsterisk)) unexpected(p2.lexer);
      value = parseSuffix(p2, value, Level.Prefix, null, EFlags.None);
      let expr: Expr = newExprEAwait(p2, new EAwait(value), tokenRange.loc);
      expr = parseSuffix(p2, expr, Level.Lowest, null, EFlags.None);
      return new ExprOrLetStmt({ kind: StmtOrExprKind.Expr, value: expr }, NO_DECLS);
    }
    return new ExprOrLetStmt({ kind: StmtOrExprKind.Expr, value: parseExpr(p2, Level.Lowest) }, NO_DECLS);
  }
  // Parse the remainder of this expression that starts with an identifier
  const ref = storeNameInRef(p2, raw2);
  const result = new ExprOrLetStmt({ kind: StmtOrExprKind.Expr, value: newExprEIdentifier(p2, ref, tokenRange.loc) }, NO_DECLS);
  const stmtOrExpr = result.stmtOrExpr;
  if (stmtOrExpr.kind === StmtOrExprKind.Expr) {
    let e: Expr = stmtOrExpr.value;
    e = parseSuffix(p2, e, Level.Lowest, null, EFlags.None);
    result.stmtOrExpr = { kind: StmtOrExprKind.Expr, value: e };
  }
  return result;
}
