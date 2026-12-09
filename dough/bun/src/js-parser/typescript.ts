"use on demand";
import { type Bytes, isText } from "../../rust/bytes.ts";
import { failureOf } from "../../rust/core.ts";
import { letters } from "dough";
import { T } from "../ast/lexer-tables.ts";
import { viaJsParserLexerError } from "./error.ts";
import { ThrownJsParserLexerError } from "./lexer.ts";
import type { P } from "./parse/index.ts";
import { AwaitOrYield } from "./parser.ts";

export function canFollowTypeArgumentsInExpression<TS extends boolean, SCAN extends boolean>(self: P<TS, SCAN>): boolean {
  // foo<x>(
  // foo<T> `...`
  switch (self.lexer.token) {
    case T.TOpenParen:
    case T.TNoSubstitutionTemplateLiteral:
    case T.TTemplateHead:
      // These are the only tokens can legally follow a type argument list. So we
      // definitely want to treat them as type arg lists.
      // foo<T> `...${100}...`
      return true;
    case T.TLessThan:
    case T.TGreaterThan:
    case T.TPlus:
    case T.TMinus:
    case T.TGreaterThanEquals:
    case T.TGreaterThanGreaterThan:
    case T.TGreaterThanGreaterThanEquals:
    case T.TGreaterThanGreaterThanGreaterThan:
    case T.TGreaterThanGreaterThanGreaterThanEquals:
      // A type argument list followed by `<` never makes sense, and a type argument list followed
      // by `>` is ambiguous with a (re-scanned) `>>` operator, so we disqualify both. Also, in
      // this context, `+` and `-` are unary operators, not binary operators.
      // TypeScript always sees "t_greater_than" instead of these tokens since
      // their scanner works a little differently than our lexer. So since
      // "t_greater_than" is forbidden above, we also forbid these too.
      return false;
    default:
      // We favor the type argument list interpretation when it is immediately followed by
      // a line break, a binary operator, or something that can't start an expression.
      return self.lexer.hasNewlineBefore || isBinaryOperator(self) || !isStartOfExpression(self);
  }
}

export function isTsArrowFnJsx<TS extends boolean, SCAN extends boolean>(self: P<TS, SCAN>): boolean {
  // Lexer holds `&mut Log` so it cannot Clone; use the LexerSnapshot POD
  // via `snapshot()`/`restore()`.
  const oldLexer = self.lexer.snapshot();
  viaJsParserLexerError(() => self.lexer.next());
  // Look ahead to see if this should be an arrow function instead
  let isTsArrowFn: boolean = false;
  if (self.lexer.token === T.TConst) viaJsParserLexerError(() => self.lexer.next());
  if (self.lexer.token === T.TIdentifier) {
    viaJsParserLexerError(() => self.lexer.next());
    if ((self.lexer.token as T) === T.TComma || (self.lexer.token as T) === T.TEquals) {
      isTsArrowFn = true;
    } else if ((self.lexer.token as T) === T.TExtends) {
      viaJsParserLexerError(() => self.lexer.next());
      isTsArrowFn =
        (self.lexer.token as T) !== T.TEquals && (self.lexer.token as T) !== T.TGreaterThan && (self.lexer.token as T) !== T.TSlash;
    }
  }
  // Restore the lexer
  self.lexer.restore(oldLexer);
  return isTsArrowFn;
}

function isBinaryOperator<TS extends boolean, SCAN extends boolean>(self: P<TS, SCAN>): boolean {
  switch (self.lexer.token) {
    case T.TIn:
      return self.allowIn;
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
      return self.lexer.isContextualKeyword(letters("as")) || self.lexer.isContextualKeyword(letters("satisfies"));
    default:
      return false;
  }
}

function isStartOfLeftHandSideExpression<TS extends boolean, SCAN extends boolean>(self: P<TS, SCAN>): boolean {
  switch (self.lexer.token) {
    case T.TThis:
    case T.TSuper:
    case T.TNull:
    case T.TTrue:
    case T.TFalse:
    case T.TNumericLiteral:
    case T.TBigIntegerLiteral:
    case T.TStringLiteral:
    case T.TNoSubstitutionTemplateLiteral:
    case T.TTemplateHead:
    case T.TOpenParen:
    case T.TOpenBracket:
    case T.TOpenBrace:
    case T.TFunction:
    case T.TClass:
    case T.TNew:
    case T.TSlash:
    case T.TSlashEquals:
    case T.TIdentifier:
      return true;
    case T.TImport:
      return lookAheadNextTokenIsOpenParenOrLessThanOrDot(self);
    default:
      return tsIsIdentifier(self);
  }
}

function kindmapGet(key: Bytes): Kind | null {
  switch (key.length) {
    case 3:
      if (isText(key, "any")) return Kind.PrimitiveAny;
      return null;
    case 5:
      if (isText(key, "infer")) return Kind.Infer;
      if (isText(key, "keyof")) return Kind.PrefixKeyof;
      if (isText(key, "never")) return Kind.PrimitiveNever;
      return null;
    case 6:
      if (isText(key, "bigint")) return Kind.PrimitiveBigint;
      if (isText(key, "number")) return Kind.PrimitiveNumber;
      if (isText(key, "object")) return Kind.PrimitiveObject;
      if (isText(key, "string")) return Kind.PrimitiveString;
      if (isText(key, "symbol")) return Kind.PrimitiveSymbol;
      if (isText(key, "unique")) return Kind.Unique;
      return null;
    case 7:
      if (isText(key, "asserts")) return Kind.Asserts;
      if (isText(key, "boolean")) return Kind.PrimitiveBoolean;
      if (isText(key, "unknown")) return Kind.PrimitiveUnknown;
      return null;
    case 8:
      if (isText(key, "abstract")) return Kind.Abstract;
      if (isText(key, "readonly")) return Kind.PrefixReadonly;
      return null;
    case 9:
      if (isText(key, "undefined")) return Kind.PrimitiveUndefined;
      return null;
    default:
      return null;
  }
}

function stmtidentifiermapGet(key: Bytes): StmtIdentifier | null {
  switch (key.length) {
    case 4:
      if (isText(key, "type")) return StmtIdentifier.SType;
      return null;
    case 6:
      if (isText(key, "module")) return StmtIdentifier.SModule;
      return null;
    case 7:
      if (isText(key, "declare")) return StmtIdentifier.SDeclare;
      return null;
    case 8:
      if (isText(key, "abstract")) return StmtIdentifier.SAbstract;
      return null;
    case 9:
      if (isText(key, "interface")) return StmtIdentifier.SInterface;
      if (isText(key, "namespace")) return StmtIdentifier.SNamespace;
      return null;
    default:
      return null;
  }
}

function lookAheadNextTokenIsOpenParenOrLessThanOrDot<TS extends boolean, SCAN extends boolean>(self: P<TS, SCAN>): boolean {
  const oldLexer = self.lexer.snapshot();
  const oldLogDisabled = self.lexer.isLogDisabled;
  self.lexer.isLogDisabled = true;
  failureOf(() => self.lexer.next(), ThrownJsParserLexerError);
  const token = self.lexer.token;
  const result = token === T.TOpenParen || token === T.TLessThan || token === T.TDot;
  self.lexer.restore(oldLexer);
  self.lexer.isLogDisabled = oldLogDisabled;
  return result;
}

function tsIsIdentifier<TS extends boolean, SCAN extends boolean>(self: P<TS, SCAN>): boolean {
  if (self.lexer.token === T.TIdentifier) {
    // If we have a 'yield' keyword, and we're in the [yield] context, then 'yield' is
    // considered a keyword and is not an identifier.
    if (self.fnOrArrowDataParse.allowYield !== AwaitOrYield.AllowIdent && isText(self.lexer.identifier, "yield")) return false;
    // If we have an 'await' keyword, and we're in the [await] context, then 'await' is
    // considered a keyword and is not an identifier.
    if (self.fnOrArrowDataParse.allowAwait !== AwaitOrYield.AllowIdent && isText(self.lexer.identifier, "await")) return false;
    return true;
  }
  return false;
}

export function isStartOfExpression<TS extends boolean, SCAN extends boolean>(self: P<TS, SCAN>): boolean {
  if (isStartOfLeftHandSideExpression(self)) return true;
  switch (self.lexer.token) {
    case T.TPlus:
    case T.TMinus:
    case T.TTilde:
    case T.TExclamation:
    case T.TDelete:
    case T.TTypeof:
    case T.TVoid:
    case T.TPlusPlus:
    case T.TMinusMinus:
    case T.TLessThan:
    case T.TPrivateIdentifier:
    case T.TAt:
      // Yield/await always starts an expression.  Either it is an identifier (in which case
      // it is definitely an expression).  Or it's a keyword (either because we're in
      // a generator or async function, or in strict mode (or both)) and it started a yield or await expression.
      return true;
    default:
      if ((self.lexer.token as T) === T.TIdentifier && (isText(self.lexer.identifier, "await") || isText(self.lexer.identifier, "yield")))
        return true;
      // Error tolerance.  If we see the start of some binary operator, we consider
      // that the start of an expression.  That way we'll parse out a missing identifier,
      // give a good message about an identifier being missing, and then consume the
      // rest of the binary expression.
      if (isBinaryOperator(self)) return true;
      return tsIsIdentifier(self);
  }
}

export const enum StmtIdentifier {
  SType,
  SNamespace,
  SAbstract,
  SModule,
  SInterface,
  SDeclare,
}

export function forStr(str: Bytes): StmtIdentifier | null {
  return stmtidentifiermapGet(str);
}

export function kindForIdentifier(ident: Bytes): Kind | null {
  return kindmapGet(ident);
}

export const enum Kind {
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
