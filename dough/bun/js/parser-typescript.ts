import { bytesOf, isText } from "../rust/bytes.ts";
import { attemptFailure } from "./base/failure.ts";
import { T } from "./ast-lexer-tables.ts";
import { restore, snapshot } from "./parser-lexer.ts";
import { isContextualKeyword, next } from "./parser-lexer-3.ts";
import { AwaitOrYield } from "./parser-parser-2.ts";
import { P } from "./parser-p.ts";
import { lookUpKindMap, lookUpStmtIdentifierMap } from "./tables.ts";

const BYTES_AS = bytesOf("as");
const BYTES_SATISFIES = bytesOf("satisfies");

export function canFollowTypeArgumentsInExpression(p: P): boolean {
  const p2 = p;
  if (p2.lexer.is(T.TOpenParen) || p2.lexer.is(T.TNoSubstitutionTemplateLiteral) || p2.lexer.is(T.TTemplateHead)) return true;
  if (
    p2.lexer.is(T.TLessThan) ||
    p2.lexer.is(T.TGreaterThan) ||
    p2.lexer.is(T.TPlus) ||
    p2.lexer.is(T.TMinus) ||
    p2.lexer.is(T.TGreaterThanEquals) ||
    p2.lexer.is(T.TGreaterThanGreaterThan) ||
    p2.lexer.is(T.TGreaterThanGreaterThanEquals) ||
    p2.lexer.is(T.TGreaterThanGreaterThanGreaterThan) ||
    p2.lexer.is(T.TGreaterThanGreaterThanGreaterThanEquals)
  )
    return false;
  return p2.lexer.hasNewlineBefore || isBinaryOperator(p2) || !isStartOfExpression(p2);
}

export function isTsArrowFnJsx(p: P): boolean {
  const p2 = p;
  // Lexer holds `&mut Log` so it cannot Clone; use the LexerSnapshot POD
  // via `snapshot()`/`restore()`.
  const oldLexer = snapshot(p2.lexer);
  next(p2.lexer);
  // Look ahead to see if this should be an arrow function instead
  let isTsArrowFn: boolean = false;
  if (p2.lexer.is(T.TConst)) next(p2.lexer);
  if (p2.lexer.is(T.TIdentifier)) {
    next(p2.lexer);
    if (p2.lexer.is(T.TComma) || p2.lexer.is(T.TEquals)) {
      isTsArrowFn = true;
    } else if (p2.lexer.is(T.TExtends)) {
      next(p2.lexer);
      isTsArrowFn = !p2.lexer.is(T.TEquals) && !p2.lexer.is(T.TGreaterThan) && !p2.lexer.is(T.TSlash);
    }
  }
  // Restore the lexer
  restore(p2.lexer, oldLexer);
  return isTsArrowFn;
}

function isBinaryOperator(p: P): boolean {
  const p2 = p;
  switch (p2.lexer.token as T) {
    case T.TIn:
      return p2.allowIn;
    case T.TQuestionQuestion:
    case T.TBarBar:
    case T.TAmpersandAmpersand:
    case T.TBar:
    case T.TCaret:
    case T.TAmpersand:
    case T.TEqualsEquals:
    case T.TExclamationEquals:
    case T.TEqualsEqualsEquals:
    case T.TExclamationEqualsEquals:
    case T.TLessThan:
    case T.TGreaterThan:
    case T.TLessThanEquals:
    case T.TGreaterThanEquals:
    case T.TInstanceof:
    case T.TLessThanLessThan:
    case T.TGreaterThanGreaterThan:
    case T.TGreaterThanGreaterThanGreaterThan:
    case T.TPlus:
    case T.TMinus:
    case T.TAsterisk:
    case T.TSlash:
    case T.TPercent:
    case T.TAsteriskAsterisk:
      return true;
    case T.TIdentifier:
      return isContextualKeyword(p2.lexer, BYTES_AS) || isContextualKeyword(p2.lexer, BYTES_SATISFIES);
    default:
      return false;
  }
}

function isStartOfLeftHandSideExpression(p: P): boolean {
  const p2 = p;
  if (
    p2.lexer.is(T.TThis) ||
    p2.lexer.is(T.TSuper) ||
    p2.lexer.is(T.TNull) ||
    p2.lexer.is(T.TTrue) ||
    p2.lexer.is(T.TFalse) ||
    p2.lexer.is(T.TNumericLiteral) ||
    p2.lexer.is(T.TBigIntegerLiteral) ||
    p2.lexer.is(T.TStringLiteral) ||
    p2.lexer.is(T.TNoSubstitutionTemplateLiteral) ||
    p2.lexer.is(T.TTemplateHead) ||
    p2.lexer.is(T.TOpenParen) ||
    p2.lexer.is(T.TOpenBracket) ||
    p2.lexer.is(T.TOpenBrace) ||
    p2.lexer.is(T.TFunction) ||
    p2.lexer.is(T.TClass) ||
    p2.lexer.is(T.TNew) ||
    p2.lexer.is(T.TSlash) ||
    p2.lexer.is(T.TSlashEquals) ||
    p2.lexer.is(T.TIdentifier)
  )
    return true;
  if (p2.lexer.is(T.TImport)) return lookAheadNextTokenIsOpenParenOrLessThanOrDot(p2);
  return tsIsIdentifier(p2);
}

function lookAheadNextTokenIsOpenParenOrLessThanOrDot(p: P): boolean {
  const p2 = p;
  const oldLexer = snapshot(p2.lexer);
  const oldLogDisabled = p2.lexer.isLogDisabled;
  p2.lexer.isLogDisabled = true;
  attemptFailure(() => next(p2.lexer));
  const result = p2.lexer.is(T.TOpenParen) || p2.lexer.is(T.TLessThan) || p2.lexer.is(T.TDot);
  restore(p2.lexer, oldLexer);
  p2.lexer.isLogDisabled = oldLogDisabled;
  return result;
}

function tsIsIdentifier(p: P): boolean {
  const p2 = p;
  if (p2.lexer.is(T.TIdentifier)) {
    // If we have a 'yield' keyword, and we're in the [yield] context, then 'yield' is
    // considered a keyword and is not an identifier.
    if (p2.fnOrArrowDataParse.allowYield !== AwaitOrYield.AllowIdent && isText(p2.lexer.identifier, "yield")) return false;
    // If we have an 'await' keyword, and we're in the [await] context, then 'await' is
    // considered a keyword and is not an identifier.
    if (p2.fnOrArrowDataParse.allowAwait !== AwaitOrYield.AllowIdent && isText(p2.lexer.identifier, "await")) return false;
    return true;
  }
  return false;
}

export function isStartOfExpression(p: P): boolean {
  const p2 = p;
  if (isStartOfLeftHandSideExpression(p2)) return true;
  if (
    p2.lexer.is(T.TPlus) ||
    p2.lexer.is(T.TMinus) ||
    p2.lexer.is(T.TTilde) ||
    p2.lexer.is(T.TExclamation) ||
    p2.lexer.is(T.TDelete) ||
    p2.lexer.is(T.TTypeof) ||
    p2.lexer.is(T.TVoid) ||
    p2.lexer.is(T.TPlusPlus) ||
    p2.lexer.is(T.TMinusMinus) ||
    p2.lexer.is(T.TLessThan) ||
    p2.lexer.is(T.TPrivateIdentifier) ||
    p2.lexer.is(T.TAt)
  )
    return true;
  if (p2.lexer.is(T.TIdentifier) && (isText(p2.lexer.identifier, "await") || isText(p2.lexer.identifier, "yield"))) {
    // Yield/await always starts an expression.  Either it is an identifier (in which case
    // it is definitely an expression).  Or it's a keyword (either because we're in
    // a generator or async function, or in strict mode (or both)) and it started a yield or await expression.
    return true;
  }
  // Error tolerance.  If we see the start of some binary operator, we consider
  // that the start of an expression.  That way we'll parse out a missing identifier,
  // give a good message about an identifier being missing, and then consume the
  // rest of the binary expression.
  if (isBinaryOperator(p2)) return true;
  return tsIsIdentifier(p2);
}

export const enum StmtIdentifier {
  SType,
  SNamespace,
  SAbstract,
  SModule,
  SInterface,
  SDeclare,
}

export function forStr(str: Uint8Array): StmtIdentifier | null {
  return lookUpStmtIdentifierMap(str);
}

export function kindForIdentifier(ident: Uint8Array): TSIdentifierKind | null {
  "use inline";
  return lookUpKindMap(ident);
}

export const enum TSIdentifierKind {
  Normal,
  Unique,
  Abstract,
  Asserts,
  PrefixKeyof,
  PrefixReadonly,
  PrimitiveAny,
  PrimitiveNever,
  PrimitiveUnknown,
  PrimitiveUndefined,
  PrimitiveObject,
  PrimitiveNumber,
  PrimitiveString,
  PrimitiveBoolean,
  PrimitiveBigint,
  PrimitiveSymbol,
  Infer,
}

export const enum SkipTypeOptions {
  IsReturnType,
  IsIndexSignature,
  AllowTupleLabels,
  DisallowConditionalTypes,
}
