"use on demand";
"use among threads";
import { cut, isText } from "../../../../rust/bytes.ts";
import { Ref, holdsFor, orderOf } from "../../../../rust/core.ts";
import { ThrownUsize, anyFrom } from "../../../../rust/lists.ts";
import { Vec, partitionPoint, pinned, searchBy } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { ATOM_NONE, KNOWN_this, type SemaAtom, empty } from "../../atom.ts";
import {
  Alias,
  Chain,
  DIAGNOSTIC_NO_LENGTH,
  DiagnosticKind,
  EMPTY_ID_LIST,
  EMPTY_SPAN,
  EXPR_ID_NONE,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FLAGS_ABSTRACT,
  FLAGS_COMPUTED_NAME,
  FLAGS_DEFAULT,
  FLAGS_LITERAL_NAME,
  FLAGS_OPTIONAL,
  FLAGS_READONLY,
  FLAGS_REST,
  FLAGS_STRING_NAME,
  FN_ID_NONE,
  type Flags,
  FnBodyKind,
  type FnId,
  FnKind,
  Func,
  IdList,
  ImportAttributesToken,
  Interface,
  JSDOC_TYPE,
  JSDocTypeKind,
  Keyword,
  Mapped,
  MappedModifier,
  Member,
  type MemberId,
  MemberKind,
  type ModifierId,
  NAME_QUALIFIED,
  Name,
  type NameId,
  NameKind,
  PARAM_ID_NONE,
  type ParamId,
  type PropKey,
  PropKeyKind,
  ResolutionMode,
  STMT_ID_NONE,
  Span,
  SpecifierKind,
  SpecifierUse,
  type StmtId,
  StmtKindTag,
  TYPE_NODE_ID_NONE,
  TYPE_PREDICATE,
  TextRange,
  TupleElem,
  type TupleElemId,
  TupleMemberType,
  TypeNode,
  type TypeNodeId,
  type TypeNodeKind,
  TypeNodeKindTag,
  TypeParam,
  exprIdIsNone,
  exprIdIsSome,
  fileInAddAlias,
  fileInAddFn,
  fileInAddInterface,
  fileInAddMapped,
  fileInAddTypeParam,
  fileInDot,
  fileInList,
  fileInListAt_GrowableTypeNodeId,
  fileInNumber,
  propKeyName,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
} from "../../hir.ts";
import { NodeDataKind } from "../../node.ts";
import { Rejection } from "../index.ts";
import type { Mark } from "../lexer.ts";
import { declaredKey } from "./class.ts";
import { finishListElements, finishName, finishNode, memberAsNode, popExpr, popType, tupleElemAsNode } from "./comments.ts";
import { Declares, declare } from "./declared.ts";
import type { Parser } from "./expr.ts";
import { flowReturnTypeOfFunction, flowType, flowTypeArguments } from "./flow.ts";
import { functionBlock, noteOddAccessorParameters, parameterList, parameters, typeParameters } from "./func.ts";
import {
  CONDITIONAL_EXTENDS,
  DISALLOW_CONDITIONAL_TYPES,
  TYPE,
  YIELD,
  ambient,
  canParseSemicolon,
  discardNodes,
  eat,
  enterContext,
  expect,
  fail,
  firstParseIsOff,
  flag,
  hasContext,
  hasFailed,
  identifier,
  identifierName,
  identifierOrPattern,
  isBindingIdentifier,
  isFlow,
  isIdentifier,
  isIdentifierInContext,
  isInList,
  isTooDeep,
  lookAhead,
  lookAheadParsing,
  next as parserParserNext,
  nextAfterName,
  noteIdentifier,
  noteNameInType,
  parserCheckpoint,
  peek,
  recovers,
  reject,
  semicolon,
  takeIds,
  tryParse,
} from "./index.ts";
import { jsErrorAtType } from "./js-syntax.ts";
import { importAttributes, unclosedImportAttributes } from "./module.ts";
import {
  TypeName,
  argumentOfImportType as oxcArgumentOfImportType,
  checkFunctionLikeOxc,
  checkImplementedLikeOxc,
  checkTypeNameLikeOxc,
  expectedLikeOxc,
  indexSignature as oxcIndexSignature,
  indexSignatureParameter,
  indexSignatureWithoutType,
  inferType as oxcInferType,
  interfaceExtendsExpression,
  interfaceImplements,
  isNameInTypeForOxc,
  misplacedClause,
  parserIsOddFunction,
  readonlyType,
  trailingComma,
  tupleElements,
  typeMember as oxcTypeMember,
  unexpectedLikeOxc,
} from "./oxc.ts";
import {
  ListKind,
  continuesWithoutComma,
  enterList,
  error,
  errorAndContinue,
  errorAtToken,
  expected,
  failUnlessRecovering,
  isAtElement,
  isAtHeritageClause,
  leaveList,
  missingIdentifier,
  rangeOfToken,
  takeScannerErrors,
} from "./recover.ts";
import { Prologue, flagEarlyError, isStrictBody } from "./runtime-syntax.ts";
import {
  ModifiersOf,
  type Start,
  addStmt,
  isLiteralPropertyName,
  modifiers,
  optionalInitializer,
  parserStart,
  takeModifiers,
} from "./stmt.ts";
import { TokenT, tIsIdentifierOrKeyword, tIsModifier, tText } from "../token.ts";

/** The flags a type member gets from its name. `nameToken`: the name's first token. */
function flagsOfTypeMemberName(nameToken: TokenT, nameKind: NameKind, key: PropKey): Flags {
  switch (nameKind) {
    case NameKind.StringLiteral:
      return FLAGS_STRING_NAME;
    case NameKind.NumericLiteral:
      return FLAGS_LITERAL_NAME;
    case NameKind.ComputedString:
      if (key.kind === PropKeyKind.Name) return FLAGS_STRING_NAME | FLAGS_COMPUTED_NAME;
      break;
  }
  if (nameToken === TokenT.OpenBracket) return FLAGS_COMPUTED_NAME;
  return 0;
}

export function addType<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  kind: TypeNodeKind,
  pos: u32,
  end: u32,
): TypeNodeId {
  "use inline";
  const id = self.f.types.length;
  finishNode(self, { kind: NodeDataKind.Type, value: id }, pos, end);
  self.f.types.push(new TypeNode(kind, pos, end));
  return id;
}

/** Adds a type that ends with the previous token. */
export function finishType<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  kind: TypeNodeKind,
  pos: u32,
): TypeNodeId {
  "use inline";
  const end = self.lx.fullStart;
  return addType(self, kind, pos, end);
}

/** Adds a type that consists of the current token, and consumes it. */
export function tokenType<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  kind: TypeNodeKind,
): TypeNodeId {
  "use inline";
  const id = addType(self, kind, self.lx.start, self.lx.end);
  parserParserNext(self);
  return id;
}

/** `parseTypeAnnotation` */
export function typeAnnotation<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  "use inline";
  if (self.lx.token !== TokenT.Colon) return TYPE_NODE_ID_NONE;
  parserParserNext(self);
  if (self.options.isJavascript) return typeAnnotationInJavascript(self);
  return parserTy(self);
}

/** `parseTypeAnnotation`, after the `:`. */
function typeAnnotationInJavascript<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  "use cold";
  if (isFlow(self)) return flowType(self);
  const ty = parserTy(self);
  jsErrorAtType(self, ty, 8010);
  return ty;
}

/** `parseType` */
export function parserTy<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  if (isTooDeep(self)) return TYPE_NODE_ID_NONE;
  if (tIsIdentifierOrKeyword(self.lx.token)) {
    const word = singleWordType(self);
    if (word !== null) return word;
  }
  const saved = enterContext(self, TYPE, self.clearedInTypes);
  const ty = typeInContext(self);
  self.context = saved;
  return ty;
}

/**
 * Fast path of `parseType` for a single word, when the next byte shows that the type can't
 * continue. Most types are like that. Returns `null` if the type might continue, or if the
 * word isn't a plain identifier or a keyword type.
 */
function singleWordType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId | null {
  "use noinline";
  const follows = self.lx.firstByteOfNext();
  switch (follows) {
    case 44:
    case 41:
    case 59:
    case 61:
    case 62:
    case 123:
    case 125:
    case 93:
      break;
    default:
      return null;
  }
  const token = self.lx.token;
  let keyword: Keyword;
  switch (token) {
    case TokenT.Identifier:
      return typeReference(self);
    case TokenT.Any:
      keyword = Keyword.Any;
      break;
    case TokenT.Unknown:
      keyword = Keyword.Unknown;
      break;
    case TokenT.StringKeyword:
      keyword = Keyword.String;
      break;
    case TokenT.NumberKeyword:
      keyword = Keyword.Number;
      break;
    case TokenT.BigIntKeyword:
      keyword = Keyword.BigInt;
      break;
    case TokenT.Symbol:
      keyword = Keyword.Symbol;
      break;
    case TokenT.Boolean:
      keyword = Keyword.Boolean;
      break;
    case TokenT.Undefined:
      keyword = Keyword.Undefined;
      break;
    case TokenT.Never:
      keyword = Keyword.Never;
      break;
    case TokenT.Object:
      keyword = Keyword.Object;
      break;
    case TokenT.Void:
      keyword = Keyword.Void;
      break;
    case TokenT.Null:
      keyword = Keyword.Null;
      break;
    default:
      return null;
  }
  return tokenType(self, { kind: TypeNodeKindTag.Keyword, value: keyword });
}

function typeInContext<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  if (isStartOfFunctionOrConstructorType(self)) return functionOrConstructorType(self);
  const start = self.lx.start;
  const check_ = unionType(self);
  if (self.lx.token !== TokenT.Extends || hasContext(self, DISALLOW_CONDITIONAL_TYPES) || self.lx.newlineBefore) return check_;
  parserParserNext(self);
  // "The type following 'extends' is not permitted to be another conditional type"
  const inside = DISALLOW_CONDITIONAL_TYPES | CONDITIONAL_EXTENDS;
  const saved = enterContext(self, inside, 0);
  const extends_ = parserTy(self);
  self.context = saved;
  expect(self, TokenT.Question);
  const savedEnterContext = enterContext(self, 0, DISALLOW_CONDITIONAL_TYPES);
  const yes = parserTy(self);
  expect(self, TokenT.Colon);
  const no = parserTy(self);
  self.context = savedEnterContext;
  const kind: TypeNodeKind = { kind: TypeNodeKindTag.Cond, check_, extends_, yes, no };
  return finishType(self, kind, start);
}

/** `isStartOfFunctionTypeOrConstructorType` */
function isStartOfFunctionOrConstructorType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  switch (self.lx.token) {
    case TokenT.LessThan:
    case TokenT.New:
      return true;
    case TokenT.OpenParen:
      return isAtParametersOfFunctionType(self);
    case TokenT.Abstract:
      return peek(self) === TokenT.New;
    default:
      return false;
  }
}

/** `lookAhead(isUnambiguouslyStartOfFunctionType)` */
function isAtParametersOfFunctionType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  if (!recovers(self)) {
    const answer = lookAhead(self, isStartOfFunctionTypeByTokens);
    if (answer !== null) return answer;
  }
  // A pattern after the `(` has to be parsed to get past it, including the types in it, and each `(` in those
  // types asks this question again, twice. So an answer that took a long scan is cached. Otherwise each level of
  // `({[a as ({[b as ..` takes three times as long as the level inside it.
  const at = self.lx.start;
  const at2 = self.context;
  let insertAt: usize = 0;
  if (self.functionTypeStarts.length !== 0) {
    // Outside speculation, nothing before the current token is read again, so drop those entries.
    if (self.speculations === 0) {
      const read = partitionPoint(self.functionTypeStarts.room, 0, self.functionTypeStarts.length, it => it[0] < at);
      self.functionTypeStarts.cut(0, read);
    }
    const cache = self.functionTypeStarts;
    const known = searchBy(cache.all(), ([x2, x3]) => {
      return orderOf(x2, at) || orderOf(x3, at2);
    });
    if (!(known instanceof ThrownUsize)) return known < cache.length && cache.room[known][2];
    insertAt = known.error;
  }
  let end: u32 = at;
  const answer = lookAheadParsing(self, p => {
    const answer2 = isUnambiguouslyStartOfFunctionType(p);
    end = p.lx.start;
    return answer2;
  });
  // Entries cached during the lookahead sort after this one, so `insertAt` is still right.
  if (Math.max(end - at, 0) > 64) self.functionTypeStarts.insert(insertAt, [at, at2, answer]);
  return answer;
}

function isStartOfFunctionTypeByTokens<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean | null {
  parserParserNext(self);
  const token = self.lx.token;
  if (token === TokenT.CloseParen || token === TokenT.DotDotDot) return true;
  if (tIsModifier(self.lx.token)) return null;
  const token2 = self.lx.token;
  if (token2 === TokenT.OpenBracket || token2 === TokenT.OpenBrace) return null;
  if (!isIdentifier(self) && self.lx.token !== TokenT.This) return false;
  parserParserNext(self);
  switch (self.lx.token) {
    case TokenT.Colon:
    case TokenT.Comma:
    case TokenT.Question:
    case TokenT.Equals:
      return true;
    case TokenT.CloseParen:
      parserParserNext(self);
      return (self.lx.token as TokenT) === TokenT.EqualsGreaterThan;
    default:
      return false;
  }
}

/** `isUnambiguouslyStartOfFunctionType` */
function isUnambiguouslyStartOfFunctionType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  parserParserNext(self);
  const token = self.lx.token;
  if (token === TokenT.CloseParen || token === TokenT.DotDotDot) return true;
  // `skipParameterStart`
  if (tIsModifier(self.lx.token)) {
    const base = self.s.modifiers.length;
    modifiers(self, ModifiersOf.TypeMember);
    self.s.modifiers.truncate(base);
    eat(self, TokenT.DotDotDot);
  }
  if (isIdentifier(self) || self.lx.token === TokenT.This) {
    parserParserNext(self);
  } else {
    const token = self.lx.token;
    if (token === TokenT.OpenBracket || token === TokenT.OpenBrace) {
      // "Return true if we can parse an array or object binding pattern with no errors"
      const errors = numberOfErrors(self);
      identifierOrPattern(self);
      if (hasFailed(self) || numberOfErrors(self) !== errors) return false;
    } else {
      return false;
    }
  }
  switch (self.lx.token) {
    case TokenT.Colon:
    case TokenT.Comma:
    case TokenT.Question:
    case TokenT.Equals:
      // "( )", "( ..."
      // "( xxx :", "( xxx ,", "( xxx ?", "( xxx ="
      return true;
    case TokenT.CloseParen:
      parserParserNext(self);
      // "( xxx ) =>"
      return (self.lx.token as TokenT) === TokenT.EqualsGreaterThan;
    default:
      return false;
  }
}

/** `len(p.diagnostics)`. Without recovery there are none. */
function numberOfErrors<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): usize {
  "use inline";
  if (recovers(self)) return countErrors(self);
  return 0;
}

function countErrors<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): usize {
  "use cold";
  // A scanner error that starts where the last error starts is dropped, so it doesn't count.
  takeScannerErrors(self);
  const all = self.f.diagnostics.all();
  let count = 0;
  for (const item of all) {
    if (item.kind !== DiagnosticKind.Parse) continue;
    count++;
  }
  return count;
}

/** `parseFunctionOrConstructorType` */
function functionOrConstructorType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  const start = self.lx.start;
  let flags: Flags = 0;
  if (eat(self, TokenT.Abstract)) flags = (flags | FLAGS_ABSTRACT) >>> 0;
  const kind = eat(self, TokenT.New) ? FnKind.ConstructorType : FnKind.FunctionType;
  const namePos = self.lx.start;
  const typeParams = typeParameters(self);
  const anchor = self.lx.start;
  const oddParameters = self.oddParameters;
  const [thisParam, params]: [ParamId, Span<ParamId>] = parameters(self, 0);
  expect(self, TokenT.EqualsGreaterThan);
  const ret = typeOrTypePredicate(self);
  const func = fileInAddFn(
    self.f,
    new Func(
      kind,
      flags,
      /* name */ ATOM_NONE,
      namePos,
      typeParams,
      params,
      thisParam,
      ret,
      { kind: FnBodyKind.None },
      anchor,
      start,
      start,
      /* isStrict */ false,
      /* isStrictBySyntax */ false,
    ),
  );
  if (parserIsOddFunction(self, [kind, flags], [oddParameters, thisParam], { kind: FnBodyKind.None })) checkFunctionLikeOxc(self, func, 0);
  return finishType(self, { kind: TypeNodeKindTag.Fn, value: func }, start);
}

/** `parseTypeOrTypePredicate` */
export function typeOrTypePredicate<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  if (isFlow(self)) return flowReturnTypeOfFunction(self);
  // `parseReturnType`: `T extends () => A extends B ? 1 : 0 ? C : D`
  const saved = enterContext(self, 0, DISALLOW_CONDITIONAL_TYPES);
  const ty = typeOrTypePredicateInContext(self);
  self.context = saved;
  return ty;
}

function typeOrTypePredicateInContext<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  if (isIdentifier(self)) {
    const firstByteOfNext = self.lx.firstByteOfNext();
    if (firstByteOfNext === 0 || firstByteOfNext === 105) {
      // `parseTypePredicatePrefix`
      const isPredicate = lookAhead(self, p => {
        parserParserNext(p);
        return p.lx.token === TokenT.Is && !p.lx.newlineBefore;
      });
      if (isPredicate) {
        const [param, start]: [SemaAtom, u32] = identifier(self);
        parserParserNext(self);
        const ty = parserTy(self);
        self.f.rareSyntax = (self.f.rareSyntax | TYPE_PREDICATE) >>> 0;
        const kind: TypeNodeKind = { kind: TypeNodeKindTag.Predicate, param, ty, asserts: false };
        return finishType(self, kind, start);
      }
    }
  }
  return parserTy(self);
}

/** `parseUnionTypeOrHigher` */
function unionType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  const start = self.lx.start;
  const hasLeadingOperator = eat(self, TokenT.Bar);
  const first = hasLeadingOperator ? memberOfUnion(self) : intersectionType(self);
  if (self.lx.token !== TokenT.Bar && !hasLeadingOperator) return first;
  const base = self.s.ids.length;
  self.s.ids.push(first);
  while (eat(self, TokenT.Bar)) {
    const member = memberOfUnion(self);
    self.s.ids.push(member);
  }
  const members = takeIds<GENERAL, COMMENTS, TypeNodeId>(self, base);
  return finishType(self, { kind: TypeNodeKindTag.Union, value: members }, start);
}

/** `parseIntersectionTypeOrHigher` */
function intersectionType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  const start = self.lx.start;
  const hasLeadingOperator = eat(self, TokenT.Ampersand);
  const first = hasLeadingOperator ? memberOfIntersection(self) : typeOperator(self);
  if (self.lx.token !== TokenT.Ampersand && !hasLeadingOperator) return first;
  const base = self.s.ids.length;
  self.s.ids.push(first);
  while (eat(self, TokenT.Ampersand)) {
    const member = memberOfIntersection(self);
    self.s.ids.push(member);
  }
  const members = takeIds<GENERAL, COMMENTS, TypeNodeId>(self, base);
  return finishType(self, { kind: TypeNodeKindTag.Intersection, value: members }, start);
}

/**
 * `parseFunctionOrConstructorTypeToError(true, parseIntersectionTypeOrHigher)`, after a `|`. oxc doesn't look for a function
 * type there.
 */
function memberOfUnion<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  "use inline";
  if (isStartOfFunctionOrConstructorType(self) && !self.options.dialect.oxc) return functionTypeWithoutParentheses(self, TokenT.Bar);
  return intersectionType(self);
}

/** `parseFunctionOrConstructorTypeToError(false, parseTypeOperatorOrHigher)`, after a `&`. */
function memberOfIntersection<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  "use inline";
  if (isStartOfFunctionOrConstructorType(self) && !self.options.dialect.oxc) return functionTypeWithoutParentheses(self, TokenT.Ampersand);
  return typeOperator(self);
}

/** `parseFunctionOrConstructorTypeToError`, where a function type starts after `operator`. */
function functionTypeWithoutParentheses<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  operator: TokenT,
): TypeNodeId {
  "use cold";
  if (!recovers(self)) {
    reject(self, Rejection.Reported);
    return TYPE_NODE_ID_NONE;
  }
  const { fullStart: full, token: x } = self.lx;
  const isConstructor = x === TokenT.New || x === TokenT.Abstract;
  const ty = functionOrConstructorType(self);
  const x2 = operator === TokenT.Bar;
  const code = !isConstructor && x2 ? 1385 : isConstructor && x2 ? 1386 : !isConstructor && !x2 ? 1387 : 1388;
  error(self, code, [full, self.lx.fullStart], []);
  return ty;
}

/** `parseTypeOperatorOrHigher` */
function typeOperator<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  const start = self.lx.start;
  switch (self.lx.token) {
    case TokenT.KeyOf: {
      parserParserNext(self);
      const operand = nestedTypeOperator(self);
      return finishType(self, { kind: TypeNodeKindTag.Keyof, value: operand }, start);
    }
    case TokenT.Readonly: {
      parserParserNext(self);
      const operandStart = self.lx.start;
      const operand = nestedTypeOperator(self);
      if (self.isTypescriptForOxc) {
        let holds: boolean;
        if (operand < self.f.types.length) {
          const it = self.f.types.room[operand];
          const kind = it.kind;
          holds = (kind.kind === TypeNodeKindTag.Array || kind.kind === TypeNodeKindTag.Tuple) && it.pos === operandStart;
        } else {
          holds = false;
        }
        if (!holds) readonlyType(self.f.diagnostics, start);
      }
      return finishType(self, { kind: TypeNodeKindTag.Readonly, value: operand }, start);
    }
    case TokenT.Unique: {
      parserParserNext(self);
      const operandStart = self.lx.start;
      const operand = nestedTypeOperator(self);
      const typeNode = self.f.types.length > 0 ? self.f.types.room[self.f.types.length - 1] : null;
      if (typeNode !== null && typeNode.kind.kind === TypeNodeKindTag.Keyword && typeNode.kind.value === Keyword.Symbol) {
        if (typeNode.pos === operandStart && operand + 1 === self.f.types.length) {
          popType(self);
          // `checkGrammarTypeOperatorNode` reports it.
          return finishType(self, { kind: TypeNodeKindTag.UniqueSymbol }, start);
        }
      }
      return finishType(self, { kind: TypeNodeKindTag.Unique, value: operand }, start);
    }
    case TokenT.Infer:
      return inferType(self);
    default: {
      const saved = enterContext(self, 0, DISALLOW_CONDITIONAL_TYPES);
      const ty = postfixType(self);
      self.context = saved;
      return ty;
    }
  }
}

function nestedTypeOperator<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  "use inline";
  if (isTooDeep(self)) return TYPE_NODE_ID_NONE;
  return typeOperator(self);
}

/** `parseInferType` */
function inferType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  const start = self.lx.start;
  parserParserNext(self);
  // `parseTypeParameterOfInferType`
  const [name, pos]: [SemaAtom, u32] = identifier(self);
  // `tryParseConstraintOfInferType`
  const token = self.lx.token;
  const constraint =
    token === TokenT.Extends
      ? tryParse<GENERAL, COMMENTS, TypeNodeId>(self, p => {
          parserParserNext(p);
          const saved = enterContext(p, DISALLOW_CONDITIONAL_TYPES, 0);
          const constraint2 = parserTy(p);
          p.context = saved;
          const isConstraint = hasContext(p, DISALLOW_CONDITIONAL_TYPES) || p.lx.token !== TokenT.Question;
          return isConstraint ? constraint2 : null;
        })
      : null;
  finishNode(self, { kind: NodeDataKind.TypeParam, value: self.f.typeParams.length }, pos, self.lx.fullStart);
  const param = fileInAddTypeParam(
    self.f,
    new TypeParam(
      name,
      pos,
      /* start */ pos,
      /* end */ self.lx.fullStart,
      constraint ?? TYPE_NODE_ID_NONE,
      /* default_ */ TYPE_NODE_ID_NONE,
      /* flags */ 0,
      /* modifiers */ EMPTY_SPAN,
    ),
  );
  if (!hasContext(self, CONDITIONAL_EXTENDS) && self.isTypescriptForOxc) oxcInferType(self.f.diagnostics, [start, self.lx.fullStart]);
  return finishType(self, { kind: TypeNodeKindTag.Infer, value: param }, start);
}

/** `parsePostfixTypeOrHigher` */
function postfixType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  const start = self.lx.start;
  let ty: TypeNodeId = nonArrayType(self);
  outer: while (!self.lx.newlineBefore) {
    switch (self.lx.token) {
      case TokenT.OpenBracket:
        // A `JSDocNullableType`, which the checker reports unless it's an element of a
        // tuple: see `unwrapNullableType`.
        parserParserNext(self);
        if (eat(self, TokenT.CloseBracket)) {
          ty = finishType(self, { kind: TypeNodeKindTag.Array, value: ty }, start);
        } else if (recovers(self) && !isStartOfType(self)) {
          expected(self, TokenT.CloseBracket);
          ty = finishType(self, { kind: TypeNodeKindTag.Array, value: ty }, start);
        } else {
          const index = typeInList(self);
          expect(self, TokenT.CloseBracket);
          ty = finishType(self, { kind: TypeNodeKindTag.IndexedAccess, obj: ty, index }, start);
        }
        break;
      case TokenT.Question: {
        const isBeforeType = lookAhead<GENERAL, COMMENTS, boolean>(self, p => {
          parserParserNext(p);
          return isStartOfType(p);
        });
        if (isBeforeType) return ty;
        parserParserNext(self);
        self.f.rareSyntax = (self.f.rareSyntax | JSDOC_TYPE) >>> 0;
        const kind: TypeNodeKind = { kind: TypeNodeKindTag.JSDoc, ty, what: JSDocTypeKind.Nullable, isPostfix: true };
        ty = finishType(self, kind, start);
        self.lastNullableType = [ty, self.lx.fullStart];
        break;
      }
      case TokenT.Exclamation: {
        // A `JSDocNonNullableType`, which the checker reports.
        parserParserNext(self);
        self.f.rareSyntax = (self.f.rareSyntax | JSDOC_TYPE) >>> 0;
        const kind: TypeNodeKind = { kind: TypeNodeKindTag.JSDoc, ty, what: JSDocTypeKind.NonNullable, isPostfix: true };
        ty = finishType(self, kind, start);
        break;
      }
      default:
        break outer;
    }
  }
  return ty;
}

/** `isStartOfType(false)` */
export function isStartOfType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  if (self.lx.token !== TokenT.OpenParen) return isStartOfTypeWithoutParenthesis(self, false);
  // "Only consider '(' the start of a type if followed by ')', '...', an identifier, a
  // modifier, or something that starts a type."
  // TypeScript recurses on consecutive `(`. This loops instead.
  return lookAhead<GENERAL, COMMENTS, boolean>(self, p => {
    for (;;) {
      parserParserNext(p);
      if (p.lx.token === TokenT.CloseParen || isStartOfParameter(p)) return true;
      if ((p.lx.token as TokenT) !== TokenT.OpenParen) return isStartOfTypeWithoutParenthesis(p, false);
    }
  });
}

/** `isStartOfType`, at any token but a `(`. */
function isStartOfTypeWithoutParenthesis<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  isInParameter: boolean,
): boolean {
  switch (self.lx.token) {
    case TokenT.Any:
    case TokenT.Unknown:
    case TokenT.StringKeyword:
    case TokenT.NumberKeyword:
    case TokenT.BigIntKeyword:
    case TokenT.Boolean:
    case TokenT.Readonly:
    case TokenT.Symbol:
    case TokenT.Unique:
    case TokenT.Void:
    case TokenT.Undefined:
    case TokenT.Null:
    case TokenT.This:
    case TokenT.TypeOf:
    case TokenT.Never:
    case TokenT.OpenBrace:
    case TokenT.OpenBracket:
    case TokenT.LessThan:
    case TokenT.Bar:
    case TokenT.Ampersand:
    case TokenT.New:
    case TokenT.String:
    case TokenT.Number:
    case TokenT.BigInt:
    case TokenT.True:
    case TokenT.False:
    case TokenT.Object:
    case TokenT.Asterisk:
    case TokenT.Question:
    case TokenT.Exclamation:
    case TokenT.DotDotDot:
    case TokenT.Infer:
    case TokenT.Import:
    case TokenT.Asserts:
    case TokenT.NoSubstitutionTemplate:
    case TokenT.TemplateHead:
      return true;
    case TokenT.Function:
      return !isInParameter;
    case TokenT.Minus: {
      if (isInParameter) return false;
      const peek2 = peek(self);
      return peek2 === TokenT.Number || peek2 === TokenT.BigInt;
    }
    default:
      // `await` doesn't start a type here, not even for oxc: `a as T ? await b : c`.
      return isIdentifierInContext(self);
  }
}

/** `isStartOfParameter` */
export function isStartOfParameter<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  const holds =
    self.lx.token === TokenT.DotDotDot ||
    isBindingIdentifier(self) ||
    holdsFor(
      self.lx.token as TokenT,
      token => token === TokenT.PrivateIdentifier || token === TokenT.OpenBracket || token === TokenT.OpenBrace,
    );
  return holds || tIsModifier(self.lx.token) || self.lx.token === TokenT.At || isStartOfTypeWithoutParenthesis(self, true);
}

/** `parseNonArrayType` */
function nonArrayType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  const token = self.lx.token;
  let keyword: Keyword;
  switch (token) {
    case TokenT.Identifier:
      return typeReference(self);
    case TokenT.Any:
      keyword = Keyword.Any;
      break;
    case TokenT.Unknown:
      keyword = Keyword.Unknown;
      break;
    case TokenT.StringKeyword:
      keyword = Keyword.String;
      break;
    case TokenT.NumberKeyword:
      keyword = Keyword.Number;
      break;
    case TokenT.BigIntKeyword:
      keyword = Keyword.BigInt;
      break;
    case TokenT.Symbol:
      keyword = Keyword.Symbol;
      break;
    case TokenT.Boolean:
      keyword = Keyword.Boolean;
      break;
    case TokenT.Undefined:
      keyword = Keyword.Undefined;
      break;
    case TokenT.Never:
      keyword = Keyword.Never;
      break;
    case TokenT.Object:
      keyword = Keyword.Object;
      break;
    case TokenT.Void:
      return tokenType(self, { kind: TypeNodeKindTag.Keyword, value: Keyword.Void });
    case TokenT.Null:
      return tokenType(self, { kind: TypeNodeKindTag.Keyword, value: Keyword.Null });
    case TokenT.True:
      return tokenType(self, { kind: TypeNodeKindTag.BoolLit, value: true });
    case TokenT.False:
      return tokenType(self, { kind: TypeNodeKindTag.BoolLit, value: false });
    case TokenT.String:
      return tokenType(self, { kind: TypeNodeKindTag.StringLit, value: self.lx.atom });
    case TokenT.NoSubstitutionTemplate:
      // `parseLiteralExpression` doesn't rescan it, so an invalid escape is accepted.
      if (self.lx.hasEscape && self.isTypescriptForOxc) self.untaggedTemplatePiece();
      return tokenType(self, { kind: TypeNodeKindTag.StringLit, value: self.lx.atom });
    case TokenT.EscapedReservedWord:
      // It may be meant as the keyword, which is an error.
      reject(self, Rejection.EscapedKeyword);
      return TYPE_NODE_ID_NONE;
    case TokenT.Number: {
      const number = fileInNumber(self.f, self.lx.number);
      return tokenType(self, { kind: TypeNodeKindTag.NumberLit, value: number });
    }
    case TokenT.BigInt: {
      const kind: TypeNodeKind = { kind: TypeNodeKindTag.BigIntLit, text: self.lx.atom, negative: false };
      return tokenType(self, kind);
    }
    case TokenT.Minus: {
      const peek2 = peek(self);
      if (peek2 === TokenT.Number || peek2 === TokenT.BigInt) return negativeLiteralType(self);
      return typeReference(self);
    }
    case TokenT.This: {
      const start = self.lx.start;
      const this_ = tokenType(self, { kind: TypeNodeKindTag.Keyword, value: Keyword.This });
      if (self.lx.token === TokenT.Is && !self.lx.newlineBefore) {
        // `parseThisTypePredicate`
        popType(self);
        parserParserNext(self);
        const ty = parserTy(self);
        self.f.rareSyntax = (self.f.rareSyntax | TYPE_PREDICATE) >>> 0;
        const kind: TypeNodeKind = { kind: TypeNodeKindTag.Predicate, param: KNOWN_this, ty, asserts: false };
        return finishType(self, kind, start);
      }
      return this_;
    }
    case TokenT.TypeOf:
      if (peek(self) === TokenT.Import) return importType(self);
      return typeQuery(self);
    case TokenT.OpenBrace: {
      const first = self.lx.firstByteOfNext();
      let canBeMapped: boolean;
      switch (first) {
        case 0:
        case 43:
        case 45:
        case 114:
        case 91:
          canBeMapped = true;
          break;
        default:
          canBeMapped = false;
      }
      const x = canBeMapped && lookAhead(self, isStartOfMappedType);
      if (x) return mappedType(self);
      return typeLiteral(self);
    }
    case TokenT.OpenBracket:
      return tupleType(self);
    case TokenT.OpenParen: {
      // `parseParenthesizedType`, which has no node.
      parserParserNext(self);
      const ty = parserTy(self);
      if (self.lx.token === TokenT.CloseParen) parserParserNext(self);
      else unclosedTypeInParentheses(self);
      return ty;
    }
    case TokenT.Import:
      return importType(self);
    case TokenT.Asserts: {
      const isPredicate = lookAhead(self, p => {
        parserParserNext(p);
        // `nextTokenIsIdentifierOrKeywordOnSameLine`
        const isName = recovers(p) ? tIsIdentifierOrKeyword(p.lx.token) : isIdentifier(p) || p.lx.token === TokenT.This;
        return isName && !p.lx.newlineBefore;
      });
      if (isPredicate) return assertsTypePredicate(self);
      return typeReference(self);
    }
    case TokenT.TemplateHead:
      return templateType(self);
    case TokenT.Asterisk:
    case TokenT.AsteriskEquals:
    case TokenT.Question:
    case TokenT.QuestionQuestion:
    case TokenT.Exclamation:
      return jsdocPrefixType(self);
    default:
      return typeReference(self);
  }
  // `parseKeywordAndNoDot`
  const firstByteOfNext = self.lx.firstByteOfNext();
  if (!(firstByteOfNext === 0 || firstByteOfNext === 46)) return tokenType(self, { kind: TypeNodeKindTag.Keyword, value: keyword });
  if (self.comments2) {
    if (peek(self) === TokenT.Dot) return typeReference(self);
    return tokenType(self, { kind: TypeNodeKindTag.Keyword, value: keyword });
  }
  const mark = self.lx.mark();
  const ty = tokenType(self, { kind: TypeNodeKindTag.Keyword, value: keyword });
  if (self.lx.token === TokenT.Dot) {
    popType(self);
    self.lx.reset(mark);
    return typeReference(self);
  }
  return ty;
}

/** `parseJSDocAllType`, `parseJSDocNullableType`, `parseJSDocNonNullableType`. The checker reports them. */
function jsdocPrefixType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  "use cold";
  const token = self.lx.token;
  const start = self.lx.start;
  // `ReScanAsteriskEqualsToken`, `ReScanQuestionToken`
  if (token === TokenT.AsteriskEquals || token === TokenT.QuestionQuestion) self.lx.end = (start + 1) >>> 0;
  parserParserNext(self);
  // TypeScript 5's `parseJSDocUnknownOrNullableType`: a `?` by itself.
  let isUnknownType: boolean = token === TokenT.Question && self.options.dialect.typescript5;
  if (isUnknownType) {
    switch (self.lx.token) {
      case TokenT.Comma:
      case TokenT.CloseBrace:
      case TokenT.CloseParen:
      case TokenT.GreaterThan:
      case TokenT.Equals:
      case TokenT.Bar:
        isUnknownType = true;
        break;
      default:
        isUnknownType = false;
    }
  }
  if (token === TokenT.Asterisk || token === TokenT.AsteriskEquals || isUnknownType) {
    // `checkJSDocTypeIsInJsFile`
    if (!self.options.isJavascript) flagEarlyError(self, 8020, [start, (start + 1) >>> 0], []);
    return addType(self, { kind: TypeNodeKindTag.Keyword, value: Keyword.Any }, start, (start + 1) >>> 0);
  }
  const ty = nestedTypeOperator(self);
  self.f.rareSyntax = (self.f.rareSyntax | JSDOC_TYPE) >>> 0;
  const kind = token === TokenT.Exclamation ? JSDocTypeKind.NonNullable : JSDocTypeKind.Nullable;
  const kind2: TypeNodeKind = { kind: TypeNodeKindTag.JSDoc, ty, what: kind, isPostfix: false };
  return finishType(self, kind2, start);
}

/** `parseAssertsTypePredicate` */
function assertsTypePredicate<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  const start = self.lx.start;
  parserParserNext(self);
  const token = self.lx.token;
  let param: SemaAtom;
  if (token === TokenT.This) {
    parserParserNext(self);
    param = KNOWN_this;
  } else if (isIdentifier(self)) {
    const name = self.lx.atom;
    noteNameInType(self, name, start);
    nextAfterName(self);
    param = name;
  } else {
    param = missingIdentifier(self, 0, 0)[0];
  }
  const ty = eat(self, TokenT.Is) ? parserTy(self) : TYPE_NODE_ID_NONE;
  self.f.rareSyntax = (self.f.rareSyntax | TYPE_PREDICATE) >>> 0;
  const kind: TypeNodeKind = { kind: TypeNodeKindTag.Predicate, param, ty, asserts: true };
  return finishType(self, kind, start);
}

/** `-1` or `-1n`, at the `-`. */
export function negativeLiteralType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  const start = self.lx.start;
  parserParserNext(self);
  const token = self.lx.token;
  let kind: TypeNodeKind;
  if (token === TokenT.Number) {
    kind = { kind: TypeNodeKindTag.NumberLit, value: fileInNumber(self.f, -self.lx.number) };
  } else if (token === TokenT.BigInt) {
    kind = { kind: TypeNodeKindTag.BigIntLit, text: self.lx.atom, negative: true };
  } else {
    fail(self);
    return TYPE_NODE_ID_NONE;
  }
  parserParserNext(self);
  return finishType(self, kind, start);
}

/** `parseEntityName`, with reserved words allowed. */
function entityName<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): Span<NameId> {
  const base = self.s.names.length;
  // "Type expected."
  const identifierOrKeyword = tIsIdentifierOrKeyword(self.lx.token);
  const first = identifierOrKeyword ? identifierName(self) : missingIdentifier(self, 1110, 0);
  noteNameInType(self, first[0], first[1]);
  if (self.lx.token !== TokenT.Dot) {
    const start = self.f.names.length;
    for (const [text, packedPos] of [first] as const) self.f.names.push(new Name(text, packedPos));
    const names = self.f.names.all();
    const from = start + 1;
    for (let i = from; i < names.length; i++) names[i] = names[i].withPackedPos((names[i].packedPos | NAME_QUALIFIED) >>> 0);
    return Span.new(start, self.f.names.length - start);
  }
  self.s.names.push(first);
  // `checkTypeReferenceNode`: `A.<T>`
  if (restOfEntityName(self) && !self.lx.newlineBefore) {
    const dot = Math.max(self.lx.fullStart - 1, 0);
    flag(self, DiagnosticKind.Grammar, 8020, [dot, (dot + 1) >>> 0], []);
  }
  const names: Lasting<[SemaAtom, u32][]> = base <= self.s.names.length ? subarray(self.s.names.room, base, self.s.names.length) : [];
  const start = self.f.names.length;
  for (const [text, packedPos] of names) self.f.names.push(new Name(text, packedPos));
  const all = self.f.names.all();
  const from = start + 1;
  for (let i = from; i < all.length; i++) all[i] = all[i].withPackedPos((all[i].packedPos | NAME_QUALIFIED) >>> 0);
  const name = Span.new<NameId>(start, self.f.names.length - start);
  self.s.names.truncate(base);
  return name;
}

/**
 * `parseEntityName`'s loop: pushes the names after the first on `s.names`. Returns true if it
 * stopped between the dot and the `<` of `A.<T>`.
 */
function restOfEntityName<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  while (self.lx.token === TokenT.Dot) {
    parserParserNext(self);
    const token = self.lx.token as TokenT;
    if (tIsIdentifierOrKeyword(token) && token !== TokenT.PrivateIdentifier && !self.lx.newlineBefore) {
      self.s.names.push([self.lx.atom, self.lx.start]);
      if (!firstParseIsOff(self) && (token as TokenT) === TokenT.Await) self.noteAwaitAsAName();
      nextAfterName(self);
      continue;
    }
    const name = nameAfterDotInType(self);
    if (name !== null) self.s.names.push(name);
    else return true;
  }
  return false;
}

/**
 * `parseRightSideOfDot(allowIdentifierNames, !allowPrivateIdentifiers)`. Returns `null` at a
 * `<`, where `parseEntityName` doesn't call it.
 */
function nameAfterDotInType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): [SemaAtom, u32] | null {
  "use cold";
  const token = self.lx.token;
  // Flow's `typeof a.b` is parsed here too, and Flow has neither this rule nor the next one.
  if (token === TokenT.LessThan && !isFlow(self)) return null;
  const isWord = tIsIdentifierOrKeyword(token);
  const startsSomethingElse = isWord && self.lx.newlineBefore && !isFlow(self) && self.isFollowedByWordOnSameLine();
  if (startsSomethingElse && !recovers(self)) reject(self, Rejection.Reported);
  if (isWord && !startsSomethingElse) {
    if (token !== TokenT.PrivateIdentifier) return identifierName(self);
    // `parsePrivateIdentifier`
    if (recovers(self)) parserParserNext(self);
    else fail(self);
  }
  const at = self.lx.fullStart;
  if (isWord) {
    // "Report that we need an identifier. However, report it right after the dot"
    error(self, 1003, [at, DIAGNOSTIC_NO_LENGTH], []);
  } else {
    missingIdentifier(self, 0, 0);
  }
  return [empty, at];
}

/** `scanTypeMemberStart`, at a modifier. Returns true if the token continues the member list. */
function scanTypeMemberStart<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  // "Eat up all modifiers, but hold on to the last one in case it is actually an identifier"
  while (tIsModifier(self.lx.token)) parserParserNext(self);
  // "Index signatures and computed property names are type members"
  if (self.lx.token === TokenT.OpenBracket) return true;
  if (isLiteralPropertyName(self)) parserParserNext(self);
  const token = self.lx.token as TokenT;
  let holds: boolean;
  switch (token) {
    case TokenT.OpenParen:
    case TokenT.LessThan:
    case TokenT.Question:
    case TokenT.Colon:
    case TokenT.Comma:
      holds = true;
      break;
    default:
      holds = false;
  }
  return holds || canParseSemicolon(self);
}

/** `parseTypeArguments`, at the `<`, and `checkGrammarTypeArguments`. */
export function typeArguments<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): IdList<TypeNodeId> {
  const [list, error] = typeArgumentsUnchecked(self);
  if (error !== null) {
    const [at, code] = error;
    flagTypeArguments(self, at, code);
  }
  return list;
}

/** Out of line because `flag`'s last argument is passed on the stack, which would grow `jsxElement`'s frame. */
function flagTypeArguments<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  at: [u32, u32],
  code: u32,
): void {
  "use cold";
  flagEarlyError(self, code, at, []);
}

/**
 * Call after a heritage clause's expression or a JSX element's name. `parseTypeArguments`
 * doesn't rescan a `<<`, but Babel's does.
 */
export function isAtTypeArgumentsOfHeritageElement<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
): boolean {
  "use inline";
  if (self.lx.token === TokenT.LessThanLessThan && self.options.dialect.babel) {
    self.lx.token = TokenT.LessThan;
    self.lx.end = (self.lx.start + 1) >>> 0;
  }
  return self.lx.token === TokenT.LessThan;
}

/**
 * `parseTypeArguments`, at the `<`. Returns the list, and what `checkGrammarTypeArguments`
 * reports about it in the places where TypeScript calls that.
 */
export function typeArgumentsUnchecked<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
): [IdList<TypeNodeId>, [[u32, u32], u32] | null] {
  if (isFlow(self)) return [flowTypeArguments(self), null];
  const lessThan = self.lx.start;
  parserParserNext(self);
  const base = self.s.ids.length;
  const error = typeArgumentList(self, lessThan);
  expect(self, TokenT.GreaterThan);
  return [takeIds<GENERAL, COMMENTS, TypeNodeId>(self, base), error];
}

/**
 * `parseDelimitedList(PCTypeArguments, parseType)`, after the `<` at `lessThan`: pushes the
 * types on `s.ids`. "The list ends before any token that is neither a comma nor the start of a
 * type", so it can be empty (1099) and can end with a comma (1009).
 */
export function typeArgumentList<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  lessThan: u32,
): [[u32, u32], u32] | null {
  const base = self.s.ids.length;
  const lists = enterList(self, ListKind.TypeArguments);
  let error: [[u32, u32], u32] | null;
  for (;;) {
    if (self.lx.token !== TokenT.Comma && !isStartOfType(self) && !isNameInTypeForOxc(self)) {
      // Up to the end of the token after the list, which is one character long.
      error =
        self.s.ids.length === base
          ? [[lessThan, (self.lx.start + 1) >>> 0], 1099]
          : [[(self.lx.fullStart - 1) >>> 0, self.lx.fullStart], 1009];
      break;
    }
    const ty = parserTy(self);
    self.s.ids.push(ty);
    if (!eat(self, TokenT.Comma)) {
      error = null;
      break;
    }
  }
  leaveList(self, lists);
  return error;
}

/**
 * `parseType` where TypeScript checks `isStartOfType` first, as `isListElement` does. For `isStartOfType` a
 * reserved word doesn't start a type, although it can be the name in a type reference.
 */
function typeInList<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  if (!isStartOfListType(self)) {
    fail(self);
    return TYPE_NODE_ID_NONE;
  }
  return parserTy(self);
}

/** `parseTypeArgumentsOfTypeReference` */
function typeArgumentsOfTypeReference<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  isChecked: boolean,
): IdList<TypeNodeId> {
  "use inline";
  if (self.lx.newlineBefore) return EMPTY_ID_LIST;
  const token = self.lx.token;
  if (token !== TokenT.LessThan) {
    if (token === TokenT.LessThanLessThan) {
      // `ReScanLessThanToken`
      self.lx.token = TokenT.LessThan;
      self.lx.end = (self.lx.start + 1) >>> 0;
    } else {
      return EMPTY_ID_LIST;
    }
  }
  return typeArgumentsCheckedIf(self, isChecked);
}

function isStartOfListType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  "use inline";
  // With recovery, `isAtElement` has already checked, and a comma is an element whose type is missing.
  return recovers(self) || isStartOfType(self) || isNameInTypeForOxc(self);
}

/** `parseTypeArguments`, at the `<`. `isChecked`: also run `checkGrammarTypeArguments`. */
function typeArgumentsCheckedIf<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  isChecked: boolean,
): IdList<TypeNodeId> {
  "use inline";
  if (isChecked) return typeArguments(self);
  return typeArgumentsUnchecked(self)[0];
}

/** `parseTypeReference` */
function typeReference<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  const start = self.lx.start;
  const name = entityName(self);
  const args = typeArgumentsOfTypeReference(self, true);
  return finishType(self, { kind: TypeNodeKindTag.Ref, name, args }, start);
}

/** `isListElement(PCHeritageClauseElement)` */
export function isHeritageElement<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  if (self.isInImplementsForOxc && tIsIdentifierOrKeyword(self.lx.token)) return true;
  if (self.isInInterfaceExtendsForOxc) return self.lx.token !== TokenT.OpenBrace && self.isStartOfExpression();
  // For oxc a class extends an expression, which `{` can start. In a clause that lists
  // names, `{` is the body.
  // oxc treats it as a name.
  switch (self.lx.token) {
    case TokenT.OpenBrace:
      if (self.options.dialect.oxc) return !hasContext(self, TYPE);
      // `isValidHeritageClauseObjectLiteral`: `{}` is the body unless something follows that
      // can follow an element.
      return lookAhead<GENERAL, COMMENTS, boolean>(self, p => {
        parserParserNext(p);
        if (p.lx.token !== TokenT.CloseBrace) return true;
        parserParserNext(p);
        const token = p.lx.token as TokenT;
        if (token === TokenT.Comma || token === TokenT.OpenBrace || token === TokenT.Extends || token === TokenT.Implements) return true;
        return false;
      });
    case TokenT.Implements:
      if (self.options.dialect.oxc) return true;
      // `isHeritageClauseExtendsOrImplementsKeyword`
      return !lookAhead(self, p => {
        parserParserNext(p);
        return p.isStartOfExpression();
      });
    case TokenT.Extends:
      return false;
    case TokenT.LessThan:
      if (self.isEcmascript) return true;
      break;
    case TokenT.Await:
    case TokenT.Yield:
      if (hasContext(self, TYPE) && self.options.dialect.oxc) return true;
      break;
  }
  return self.isStartOfLeftHandSideExpression();
}

/**
 * `parseDelimitedList(PCHeritageClauseElement, ..)`, after `extends` or `implements`: calls
 * `element` for each element, with its index. Returns the element count, and the range of the
 * trailing comma if there is one.
 */
export function heritageElements<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  element: (a: Parser<GENERAL, COMMENTS>, b: u32) => void,
): [u32, [u32, u32] | null] {
  let count: u32 = 0;
  let comma: [u32, u32] | null = null;
  const lists = enterList(self, ListKind.HeritageClauseElement);
  while (isAtElement(self, ListKind.HeritageClauseElement)) {
    if (!recovers(self) && !isHeritageElement(self)) break;
    const full = self.lx.fullStart;
    element(self, count);
    count = (count + 1) >>> 0;
    comma = self.lx.token === TokenT.Comma ? [self.lx.start, self.lx.end] : null;
    if (hasFailed(self) || (!eat(self, TokenT.Comma) && !continuesWithoutComma(self, ListKind.HeritageClauseElement, full))) break;
  }
  leaveList(self, lists);
  // `isListTerminator`
  const token = self.lx.token;
  if (!(token === TokenT.OpenBrace || token === TokenT.Extends || token === TokenT.Implements)) failUnlessRecovering(self);
  return [count, comma];
}

/**
 * `parseExpressionWithTypeArguments` in a clause whose elements are types: any clause of an
 * interface, or a class's `implements`. `isChecked`: `checkTypeReferenceNode` reaches it.
 * `notEntityName`: the code of the error about `A?.B`.
 */
export function heritageType<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  isChecked: boolean,
  notEntityName: u32,
): TypeNodeId {
  const before = self.lx.mark();
  // If the expression continues after the type arguments, the nodes they added are rolled back.
  const recovers2 = recovers(self);
  const reference = recovers2
    ? tryParse<GENERAL, COMMENTS, TypeNodeId>(self, p => heritageEntityName(p, isChecked, notEntityName))
    : heritageEntityName(self, isChecked, notEntityName);
  if (reference !== null) return reference;
  if (reference === null && hasFailed(self)) return TYPE_NODE_ID_NONE;
  if (reference === null && isFlow(self)) {
    // A syntax error in Flow's parser.
    reject(self, Rejection.Reported);
    return TYPE_NODE_ID_NONE;
  }
  self.lx.reset(before);
  if (self.isInImplementsForOxc) {
    checkImplementedLikeOxc(self);
    // oxc doesn't scan a regular expression there.
    const token = self.lx.token;
    if (token === TokenT.Slash || token === TokenT.SlashEquals) {
      const start = self.lx.start;
      parserParserNext(self);
      return finishType(self, { kind: TypeNodeKindTag.Error }, start);
    }
  }
  return heritageExpression(self, isChecked);
}

/**
 * `heritageType` for an expression that satisfies `IsEntityNameExpression`. Returns `null` if
 * it doesn't. In that case, without recovery, only the lexer's position has changed.
 */
function heritageEntityName<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  isChecked: boolean,
  notEntityName: u32,
): TypeNodeId | null {
  if (
    !isIdentifier(self) &&
    !isNameInTypeForOxc(self) &&
    !(self.isInImplementsForOxc && tIsIdentifierOrKeyword(self.lx.token) && self.lx.token !== TokenT.PrivateIdentifier)
  )
    return null;
  const start = self.lx.start;
  const base = self.s.names.length;
  const first = identifierName(self);
  self.s.names.push(first);
  let isOptionalChain: boolean = false;
  for (;;) {
    const token2 = self.lx.token;
    if (!(token2 === TokenT.Dot || token2 === TokenT.QuestionDot)) break;
    // For oxc the name ends here.
    if (self.lx.token === TokenT.QuestionDot && self.isInImplementsForOxc) {
      self.s.names.truncate(base);
      return null;
    }
    isOptionalChain ||= self.lx.token === TokenT.QuestionDot;
    parserParserNext(self);
    const token = self.lx.token;
    if (
      !tIsIdentifierOrKeyword(token) ||
      token === TokenT.PrivateIdentifier ||
      (self.lx.newlineBefore && self.isFollowedByWordOnSameLine())
    ) {
      self.s.names.truncate(base);
      return null;
    }
    self.s.names.push([self.lx.atom, self.lx.start]);
    nextAfterName(self);
  }
  // `parseMemberExpressionRest` and `parseCallExpressionRest` would continue the expression.
  const token = self.lx.token;
  if (
    token === TokenT.OpenParen ||
    token === TokenT.OpenBracket ||
    token === TokenT.NoSubstitutionTemplate ||
    token === TokenT.TemplateHead ||
    (self.lx.token === TokenT.Exclamation && !self.lx.newlineBefore)
  ) {
    self.s.names.truncate(base);
    return null;
  }
  noteNameInType(self, first[0], first[1]);
  const names: Lasting<[SemaAtom, u32][]> = base <= self.s.names.length ? subarray(self.s.names.room, base, self.s.names.length) : [];
  const start2 = self.f.names.length;
  for (const [text, packedPos] of names) self.f.names.push(new Name(text, packedPos));
  const all = self.f.names.all();
  const from = start2 + 1;
  for (let i = from; i < all.length; i++) all[i] = all[i].withPackedPos((all[i].packedPos | NAME_QUALIFIED) >>> 0);
  const name = Span.new<NameId>(start2, self.f.names.length - start2);
  self.s.names.truncate(base);
  if (isOptionalChain && isChecked) flag(self, DiagnosticKind.Checker, notEntityName, [start, self.lx.fullStart], []);
  if (isOptionalChain && notEntityName === 2499 && self.isTypescriptForOxc) {
    const at = self.lx.fullStart;
    interfaceExtendsExpression(self.f.diagnostics, [start, at]);
  }
  let args = EMPTY_ID_LIST;
  if (self.lx.token === TokenT.LessThan) {
    args = typeArgumentsCheckedIf(self, isChecked);
    const token = self.lx.token as TokenT;
    let holds: boolean;
    switch (token) {
      case TokenT.OpenParen:
      case TokenT.OpenBracket:
      case TokenT.Dot:
      case TokenT.QuestionDot:
      case TokenT.Exclamation:
      case TokenT.NoSubstitutionTemplate:
      case TokenT.TemplateHead:
        holds = true;
        break;
      default:
        holds = false;
    }
    if (holds && continuesAfterTypeArguments(self)) return null;
  }
  return finishType(self, { kind: TypeNodeKindTag.Ref, name, args }, start);
}

/**
 * True if `parseLeftHandSideExpressionOrHigher` accepts the type arguments before the current
 * token and continues with that token (`canFollowTypeArgumentsInExpression`).
 */
function continuesAfterTypeArguments<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  "use cold";
  if (!recovers(self)) {
    reject(self, Rejection.Reported);
    // In JavaScript no expression takes type arguments.
    // `[` starts an expression, so the type arguments are only accepted if it's on the next line.
    // So does `!`, and on the next line it isn't a postfix operator.
    return false;
  }
  const token = self.lx.token;
  if (!self.hasTypeArgumentsInExpressions) return false;
  if (token === TokenT.OpenBracket) return self.lx.newlineBefore;
  if (token === TokenT.Exclamation) return false;
  return true;
}

/** `parseParenthesizedType`, where the `)` is missing. oxc doesn't expect a comma there. */
function unclosedTypeInParentheses<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use cold";
  if (recovers(self) && self.options.dialect.oxc) expectedLikeOxc(self, ")");
  expect(self, TokenT.CloseParen);
}

/** True at a `yield` in a generator. */
function isAtYieldOperator<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  "use inline";
  return self.lx.token === TokenT.Yield && hasContext(self, YIELD);
}

/**
 * Parses an element of an interface's `extends` clause the way oxc does: as a name with type
 * arguments if the clause continues or ends right after it, otherwise as an expression.
 */
function extendedLikeOxc<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  isChecked: boolean,
): TypeNodeId {
  "use cold";
  const isAtYieldOperator2 = isAtYieldOperator(self);
  const name = isAtYieldOperator2
    ? null
    : tryParse<GENERAL, COMMENTS, TypeNodeId>(self, p => {
        const typeNodeId = heritageEntityName(p, isChecked, 2499);
        if (typeNodeId === null) return null;
        const token = p.lx.token;
        let isAll: boolean;
        switch (token) {
          case TokenT.Comma:
          case TokenT.OpenBrace:
          case TokenT.Extends:
          case TokenT.Implements:
          case TokenT.Eof:
            isAll = true;
            break;
          default:
            isAll = false;
        }
        return isAll ? typeNodeId : null;
      });
  if (name !== null) return name;
  const start = self.lx.start;
  const saved = enterContext(self, 0, TYPE);
  const expr = self.assignmentExpression();
  self.context = saved;
  const args = EMPTY_ID_LIST;
  return finishType(self, { kind: TypeNodeKindTag.Heritage, expr, args }, start);
}

/** `parseExpressionWithTypeArguments`, for an expression that isn't an entity name. The checker reports it. */
function heritageExpression<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  isChecked: boolean,
): TypeNodeId {
  "use cold";
  const start = self.lx.start;
  const saved = enterContext(self, 0, TYPE);
  let expr: ExprId = self.leftHandSideExpression();
  self.context = saved;
  let args: IdList<TypeNodeId> = EMPTY_ID_LIST;
  done: {
    if (expr + 1 === self.f.exprs.length) {
      const expr2 = self.f.exprs.length > 0 ? self.f.exprs.room[self.f.exprs.length - 1] : null;
      if (expr2 !== null && expr2.kind.kind === ExprKindTag.Instantiation) {
        const { expr: instantiated, typeArgs } = expr2.kind;
        if (self.f.parens.length === 0 || self.f.parens.room[self.f.parens.length - 1][0] !== expr) {
          popExpr(self);
          const next = fileInListAt_GrowableTypeNodeId(self.f, typeArgs);
          expr = instantiated;
          args = next;
          break done;
        }
      }
    }
    if (self.lx.token === TokenT.LessThan) args = typeArgumentsCheckedIf(self, isChecked);
  }
  return finishType(self, { kind: TypeNodeKindTag.Heritage, expr, args }, start);
}

/**
 * `checkGrammarExpressionWithTypeArguments`, after a heritage clause element whose first token
 * is at `firstToken`. Returns its error about `import<T>`. The caller reports that error or a
 * different one for the clause.
 */
export function importWithTypeArguments<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  firstToken: [u32, u32],
): [[u32, u32], u32] | null {
  "use inline";
  if (recovers(self)) return importWithTypeArgumentsSlowly(self, firstToken);
  return null;
}

function importWithTypeArgumentsSlowly<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  given: [u32, u32],
): [[u32, u32], u32] | null {
  "use cold";
  const [start, end] = given;
  const word = start <= end && end <= self.lx.src.length ? cut(self.lx.src, start, end) : null;
  if (!(word !== null && isText(word, "import")) || (end < self.lx.src.length && self.lx.src[end] === ch("("))) return null;
  // The expression parser already reported it if it consumed the type arguments itself.
  self.f.diagnostics.retain(it => it.code !== 1326 || it.start !== start);
  const endsWithList: usize | null = self.lx.fullStart >= 1 ? self.lx.fullStart - 1 : null;
  const endsWithList2 = (endsWithList !== null ? (endsWithList < self.lx.src.length ? self.lx.src[endsWithList] : null) : null) === ch(">");
  return endsWithList2 ? [[start, self.lx.fullStart], 1326] : null;
}

/**
 * `parseHeritageClauses` for an interface, plus what `checkGrammarInterfaceDeclaration`
 * reports, except for `implements`, which the checker finds in the text. Returns the types of
 * the first `extends` clause and the types of the other clauses.
 */
function interfaceHeritage<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
): [IdList<TypeNodeId>, IdList<TypeNodeId>] {
  let extends_ = EMPTY_ID_LIST;
  const others = pinned(new Vec<u32>());
  // The checker returns after 1172 or at `implements`.
  let hasExtends: boolean = false;
  let isChecked: boolean = true;
  // For oxc: the `implements` keywords.
  const implements_ = pinned(new Vec<[u32, u32]>());
  const lists = enterList(self, ListKind.HeritageClauses);
  let isFirst: boolean = true;
  for (;;) {
    const old = isFirst;
    isFirst = false;
    if (!isAtHeritageClause(self, old)) break;
    const { start: keyword, end: keyword2 } = self.lx;
    const isExtends = self.lx.token === TokenT.Extends;
    const isFirstExtends = isExtends && !hasExtends;
    if (!isFirstExtends && isChecked) {
      isChecked = false;
      if (isExtends) flagEarlyError(self, 1172, [keyword, 0], []);
    }
    if (isExtends && self.options.dialect.oxc) {
      const errors = self.f.diagnostics;
      if (hasExtends) {
        misplacedClause(errors, 1172, [keyword, keyword2], [keyword, keyword2]);
      } else if (!hasExtends && implements_.length > 0) {
        const first = implements_.room[0];
        misplacedClause(errors, 1173, first, [keyword, keyword2]);
      }
    }
    hasExtends ||= isExtends;
    if (!isExtends && self.options.dialect.oxc) implements_.push([keyword, keyword2]);
    parserParserNext(self);
    const base = self.s.ids.length;
    let elementError: [[u32, u32], u32] | null = null as [[u32, u32], u32] | null;
    self.isInInterfaceExtendsForOxc = isExtends && self.options.dialect.oxc;
    self.isInImplementsForOxc = !isExtends && self.options.dialect.oxc;
    const x = heritageElements(self, (p, given) => {
      const { start: firstToken, end: firstToken2 } = p.lx;
      const isYield = p.isInInterfaceExtendsForOxc && isAtYieldOperator(p);
      const x2 = p.isInInterfaceExtendsForOxc && (recovers(p) || isYield);
      const ty = x2 ? extendedLikeOxc(p, isFirstExtends) : heritageType(p, isFirstExtends, 2499);
      // oxc gives up after a bare `#a`, and after a `yield` that needs an operand.
      const isOneToken = p.lx.fullStart === firstToken2;
      const isPrivateName = firstToken < p.lx.src.length && p.lx.src[firstToken] === ch("#") && isOneToken;
      let canEnd = p.lx.newlineBefore;
      if (!canEnd) {
        switch (p.lx.token) {
          case TokenT.Comma:
          case TokenT.OpenBrace:
          case TokenT.Extends:
          case TokenT.Implements:
          case TokenT.Eof:
            canEnd = true;
            break;
          default:
            canEnd = false;
        }
      }
      const holds =
        isExtends &&
        p.options.dialect.oxc &&
        !isPrivateName &&
        !(isYield && isOneToken && !canEnd) &&
        !(ty < p.f.types.length && p.f.types.room[ty].kind.kind !== TypeNodeKindTag.Heritage);
      if (holds) {
        const at = p.lx.fullStart;
        interfaceExtendsExpression(p.f.diagnostics, [firstToken, at]);
      }
      p.s.ids.push(ty);
      elementError = elementError ?? importWithTypeArguments(p, [firstToken, firstToken2]);
    });
    const [count, comma] = x;
    self.isInInterfaceExtendsForOxc = false;
    self.isInImplementsForOxc = false;
    // oxc requires an element after the keyword and after a comma. Only `extends` can end
    // with a comma, right before the body.
    if ((comma !== null || count === 0) && self.options.dialect.oxc) {
      if (comma !== null && isExtends && self.lx.token === TokenT.OpenBrace) trailingComma(self.f.diagnostics, comma);
      else if (!(comma === null && isExtends && self.lx.token === TokenT.OpenBrace)) unexpectedLikeOxc(self);
    }
    // `checkGrammarHeritageClause`
    if (isChecked) {
      if (comma !== null) {
        // oxc has already given up.
        flagEarlyError(self, 1009, [comma[0], 0], []);
      } else if (!(comma === null && count === 0 && self.lx.token !== TokenT.OpenBrace && self.options.dialect.oxc)) {
        if (comma === null && count === 0) {
          flagEarlyError(self, 1097, [keyword2, keyword2], [letters("extends")]);
        } else {
          const x = elementError;
          if (x !== null) {
            const [at, code] = x;
            flagEarlyError(self, code, at, []);
          }
        }
      }
    }
    if (isFirstExtends) {
      extends_ = takeIds<GENERAL, COMMENTS, TypeNodeId>(self, base);
    } else {
      const types: Lasting<u32[]> = base <= self.s.ids.length ? subarray(self.s.ids.room, base, self.s.ids.length) : [];
      for (const type2 of types) others.push(type2);
      self.s.ids.truncate(base);
    }
  }
  leaveList(self, lists);
  // oxc reports these once it's through with the clauses.
  for (const keyword of implements_.all()) interfaceImplements(self.f.diagnostics, keyword, self.lx.start);
  return [extends_, fileInList(self.f, others.all())];
}

/** `parseTypeQuery` */
export function typeQuery<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  const start = self.lx.start;
  parserParserNext(self);
  // `parseEntityName(allowReservedWords, nil)`
  const base = self.s.names.length;
  const identifierOrKeyword = tIsIdentifierOrKeyword(self.lx.token);
  let first: [SemaAtom, u32];
  if (identifierOrKeyword) {
    first = identifierName(self);
  } else {
    const at = self.lx.fullStart;
    missingIdentifier(self, 0, 0);
    first = [empty, at];
  }
  self.s.names.push(first);
  restOfEntityName(self);
  // Don't look up the atom of a missing name.
  if (hasFailed(self)) {
    self.s.names.truncate(base);
    return TYPE_NODE_ID_NONE;
  }
  // `a.b.c` as an expression.
  let expr: ExprId = EXPR_ID_NONE;
  const end = self.s.names.length;
  for (let index = base; index < end; index++) {
    const [name, pos] = self.s.names.room[index];
    // No name here has an escape, so its length in the source is the length of its text.
    const end2 = (pos + (self.lx.textOf(name).length >>> 0)) >>> 0;
    const none = exprIdIsNone(expr);
    const kind: ExprKind =
      none && name === KNOWN_this
        ? { kind: ExprKindTag.This }
        : none
          ? { kind: ExprKindTag.Ident, value: name }
          : fileInDot(self.f, [expr, Chain.No], [name, pos], end2);
    expr = self.addExpr(kind, first[1], end2);
  }
  const end2 = self.s.names.length;
  for (let index = base; index < end2; index++) {
    const [name, pos] = self.s.names.room[index];
    noteNameInType(self, name, pos);
  }
  const names: Lasting<[SemaAtom, u32][]> = base <= self.s.names.length ? subarray(self.s.names.room, base, self.s.names.length) : [];
  const start2 = self.f.names.length;
  for (const [text, packedPos] of names) self.f.names.push(new Name(text, packedPos));
  const all = self.f.names.all();
  const from = start2 + 1;
  for (let i = from; i < all.length; i++) all[i] = all[i].withPackedPos((all[i].packedPos | NAME_QUALIFIED) >>> 0);
  const name = Span.new<NameId>(start2, self.f.names.length - start2);
  self.s.names.truncate(base);
  const hasTypeArguments = self.lx.token === TokenT.LessThan && !self.lx.newlineBefore;
  const args = hasTypeArguments ? typeArguments(self) : EMPTY_ID_LIST;
  const kind: TypeNodeKind = { kind: TypeNodeKindTag.Typeof, name, args, hasTypeArguments, expr };
  return finishType(self, kind, start);
}

/** `parseImportType` */
function importType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  const start = self.lx.start;
  const isTypeof2 = eat(self, TokenT.TypeOf);
  expect(self, TokenT.Import);
  expect(self, TokenT.OpenParen);
  let spec: SemaAtom = self.lx.atom;
  const { start: specPos, end: specEnd } = self.lx;
  const before = self.lx.mark();
  // `IsLiteralImportTypeNode`
  const x = eat(self, TokenT.String) && (self.lx.token === TokenT.Comma || self.lx.token === TokenT.CloseParen);
  let argument: TypeNodeId;
  if (x) {
    finishName(self, specPos, specEnd);
    argument = TYPE_NODE_ID_NONE;
  } else {
    argument = argumentOfImportType(self, before);
  }
  let mode: ResolutionMode = ResolutionMode.None;
  let attributes = ImportAttributesToken.None;
  if (eat(self, TokenT.Comma)) {
    const [lhs, lhs2]: [ResolutionMode, ImportAttributesToken] = attributesOfImportType(self);
    mode = lhs;
    attributes = lhs2;
  }
  expect(self, TokenT.CloseParen);
  if (typeNodeIdIsNone(argument)) self.f.specifierUses.push(new SpecifierUse(spec, specPos, SpecifierKind.ImportType, mode));
  let name: Span<NameId> = EMPTY_SPAN;
  if (eat(self, TokenT.Dot)) {
    // `parseEntityNameOfTypeReference`
    const base = self.s.names.length;
    if (tIsIdentifierOrKeyword(self.lx.token)) {
      const first = identifierName(self);
      self.s.names.push(first);
    } else {
      missingQualifierOfImportType(self);
    }
    restOfEntityName(self);
    const names: Lasting<[SemaAtom, u32][]> = base <= self.s.names.length ? subarray(self.s.names.room, base, self.s.names.length) : [];
    if (names.length !== 0) {
      const start = self.f.names.length;
      for (const [text, packedPos] of names) self.f.names.push(new Name(text, packedPos));
      const all = self.f.names.all();
      const from = start + 1;
      for (let i = from; i < all.length; i++) all[i] = all[i].withPackedPos((all[i].packedPos | NAME_QUALIFIED) >>> 0);
      name = Span.new(start, self.f.names.length - start);
    }
    self.s.names.truncate(base);
  }
  // `checkImportType` doesn't check the list.
  const none = typeNodeIdIsNone(argument);
  let args: IdList<TypeNodeId>;
  if (none) {
    args = typeArgumentsOfTypeReference(self, self.isTypescriptForOxc);
  } else {
    spec = ATOM_NONE;
    mode = ResolutionMode.None;
    args = argumentInPlaceOfTypeArguments(self, argument);
  }
  const kind: TypeNodeKind = { kind: TypeNodeKindTag.Import, spec, name, args, isTypeof: isTypeof2, mode, attributes };
  return finishType(self, kind, start);
}

/**
 * Parses the argument of `import(..)`, which starts at `before`. Returns `NONE` if it's just a
 * string. `getTypeFromImportTypeNode` reports anything else.
 */
function argumentOfImportType<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  before: Mark,
): TypeNodeId {
  "use cold";
  if (hasFailed(self)) return TYPE_NODE_ID_NONE;
  self.lx.reset(before);
  const isString = self.lx.token === TokenT.String;
  const start = self.lx.start;
  const argument = parserTy(self);
  if (isString && argument + 1 === self.f.types.length) {
    const typeNode = self.f.types.length > 0 ? self.f.types.room[self.f.types.length - 1] : null;
    if (typeNode !== null && typeNode.kind.kind === TypeNodeKindTag.StringLit) {
      const { pos, end } = typeNode;
      if (pos === start) {
        popType(self);
        finishName(self, pos, end);
        return TYPE_NODE_ID_NONE;
      }
    }
  }
  const at = self.lx.fullStart;
  flag(self, DiagnosticKind.Checker, 1141, [start, at], []);
  // If there's no type at all, oxc has already given up.
  if (start < at && self.isTypescriptForOxc) oxcArgumentOfImportType(self.f.diagnostics, [start, at]);
  return argument;
}

/**
 * Returns the `args` of `import(argument)`. `checkImportType` checks an argument that isn't a
 * string, so it's stored there. That leaves no room for the type arguments, so they're parsed
 * (the current token may be their `<`) and dropped.
 */
function argumentInPlaceOfTypeArguments<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  argument: TypeNodeId,
): IdList<TypeNodeId> {
  "use cold";
  const before = pinned(parserCheckpoint(self));
  typeArgumentsOfTypeReference(self, false);
  discardNodes(self, before);
  return fileInList<TypeNodeId>(self.f, [argument]);
}

/** `parseImportType`, after the comma: `{ with: { name: "value" } }` */
function attributesOfImportType<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
): [ResolutionMode, ImportAttributesToken] {
  "use cold";
  const open = self.lx.start;
  expect(self, TokenT.OpenBrace);
  const token = self.lx.token;
  let attributes: ImportAttributesToken;
  if (token === TokenT.With) {
    attributes = ImportAttributesToken.With;
  } else if (token === TokenT.Assert) {
    // A syntax error in the native parser, a grammar error in TypeScript 5.
    const at = self.lx.start;
    if (self.options.dialect.typescript5) flag(self, DiagnosticKind.Grammar, 2880, [at, 0], []);
    else errorAndContinue(self, 2880, [at, 0]);
    attributes = ImportAttributesToken.Assert;
  } else {
    // The token isn't consumed, and `importAttributes` continues at it.
    errorAtToken(self, 1005, [tText(TokenT.With)]);
    attributes = ImportAttributesToken.With;
  }
  const mode = importAttributes(self, true);
  eat(self, TokenT.Comma);
  if (!eat(self, TokenT.CloseBrace)) unclosedImportAttributes(self, open);
  return [mode, attributes];
}

/** `parseIdentifierNameWithDiagnostic(Type_expected)` after `import(..).`, at a token that isn't a name. */
function missingQualifierOfImportType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use cold";
  const at = self.lx.fullStart;
  missingIdentifier(self, 1110, 0);
  // `NodeIsMissing(n.Qualifier)`: a missing name with no name after it isn't a qualifier.
  if (self.lx.token === TokenT.Dot && peek(self) !== TokenT.LessThan) self.s.names.push([empty, at]);
}

/** `parseTemplateType` */
function templateType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  const start = self.lx.start;
  // The first text, then each type and the text after it.
  const base = self.s.ids.length;
  self.untaggedTemplatePiece();
  self.s.ids.push(self.lx.atom);
  parserParserNext(self);
  for (;;) {
    const ty = parserTy(self);
    // `parseLiteralOfTemplateSpan`
    if (self.lx.token !== TokenT.CloseBrace) {
      expected(self, TokenT.CloseBrace);
      self.s.ids.push(ty);
      self.s.ids.push(empty);
      break;
    }
    self.lx.rescanTemplateContinuation();
    self.untaggedTemplatePiece();
    self.s.ids.push(ty);
    self.s.ids.push(self.lx.atom);
    const hasMore = (self.lx.token as TokenT) === TokenT.TemplateMiddle;
    parserParserNext(self);
    if (!hasMore) break;
  }
  const parts: Lasting<u32[]> = base <= self.s.ids.length ? subarray(self.s.ids.room, base, self.s.ids.length) : [];
  const count = Math.trunc(parts.length / 2);
  const first = self.f.ids.length;
  for (let i = 1; i < parts.length; i += 2) self.f.ids.push(parts[i]);
  for (let i = 0; i < parts.length; i += 2) self.f.ids.push(parts[i]);
  self.s.ids.truncate(base);
  const kind: TypeNodeKind = {
    kind: TypeNodeKindTag.Template,
    types: IdList.new<TypeNodeId>(first, count),
    texts: IdList.new<SemaAtom>(first + count, count + 1),
  };
  return finishType(self, kind, start);
}

/** `parseTupleType` */
function tupleType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  const start = self.lx.start;
  parserParserNext(self);
  const base = self.s.tupleElems.length;
  const lists = enterList(self, ListKind.TupleElementTypes);
  while (isInList(self, TokenT.CloseBracket) && isAtElement(self, ListKind.TupleElementTypes)) {
    const element = self.lx.fullStart;
    tupleElement(self);
    if (!eat(self, TokenT.Comma) && !continuesWithoutComma(self, ListKind.TupleElementTypes, element)) break;
  }
  leaveList(self, lists);
  expect(self, TokenT.CloseBracket);
  if (self.isTypescriptForOxc && anyFrom(base, self.s.tupleElems.length, i => self.s.tupleElems.room[i].optional))
    tupleElements(self.f.diagnostics, subarray(self.s.tupleElems.room, base, self.s.tupleElems.length));
  const start2 = self.f.tupleElems.length;
  const items: Lasting<TupleElem[]> =
    base <= self.s.tupleElems.length ? subarray(self.s.tupleElems.room, base, self.s.tupleElems.length) : [];
  const len = items.length;
  if (items.length !== 0) {
    done2: {
      if (items.length === 1) {
        const only = items[0];
        if (self.f.tupleElems.length < self.f.tupleElems.capacity()) {
          self.f.tupleElems.push(only);
          if (self.s.tupleElems.length > 0) self.s.tupleElems.pop();
          break done2;
        }
      }
      self.f.tupleElems.add(items);
      self.s.tupleElems.truncate(base);
    }
  }
  if (self.comments2) {
    const first = start2 < self.f.tupleElems.length ? tupleElemAsNode(self.f.tupleElems.room[start2], start2, self.f) : null;
    if (first !== null && first[1] <= self.lx.maxRelevantNodeStart)
      finishListElements(self, start2, len, (file, index) =>
        index < file.tupleElems.length ? tupleElemAsNode(file.tupleElems.room[index], index, file) : null,
      );
  }
  const elements = Span.new<TupleElemId>(start2, len);
  return finishType(self, { kind: TypeNodeKindTag.Tuple, value: elements }, start);
}

/** `parseTupleElementNameOrTupleElementType` */
function tupleElement<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  const start = self.lx.start;
  // `isTupleElementName`
  const isNamed = lookAhead<GENERAL, COMMENTS, boolean>(self, p => {
    eat(p, TokenT.DotDotDot);
    if (!tIsIdentifierOrKeyword(p.lx.token)) return false;
    parserParserNext(p);
    return p.lx.token === TokenT.Colon || (eat(p, TokenT.Question) && (p.lx.token as TokenT) === TokenT.Colon);
  });
  const hasDots = eat(self, TokenT.DotDotDot);
  if (isNamed && !hasDots && !isStartOfListType(self) && !self.options.dialect.oxc) {
    fail(self);
    return;
  }
  let element: TupleElem = new TupleElem(
    TYPE_NODE_ID_NONE,
    /* written */ TYPE_NODE_ID_NONE,
    TupleMemberType.Plain,
    /* name */ ATOM_NONE,
    /* optional */ false,
    /* rest */ hasDots,
    hasDots,
    start,
    /* end */ 0,
  );
  if (isNamed) {
    element = element.withName(self.lx.atom);
    noteNameInType(self, element.name, start);
    nextAfterName(self);
    const next = eat(self, TokenT.Question);
    element = element.withOptional(next);
    expect(self, TokenT.Colon);
    // `parseTupleElementType`
    const typeStart = self.lx.start;
    const hasDotsBeforeType = eat(self, TokenT.DotDotDot);
    const nextTy = parserTy(self);
    element = element.withTy(nextTy);
    element = element.withWritten(element.ty);
    element = element.withEnd(self.lx.fullStart);
    if (
      hasDotsBeforeType ||
      (hasDots && element.optional) ||
      (self.lastNullableType[0] === element.ty && self.lastNullableType[1] === element.end)
    ) {
      const ref = new Ref<TupleElem>(element);
      checkNamedTupleMember(self, ref, typeStart, hasDotsBeforeType);
      element = ref.value;
    }
  } else {
    // `parseTupleElementType`: a `JSDocNullableType` that is the whole type is an
    // optional element.
    const next = typeInList(self);
    element = element.withTy(next);
    if (!hasDots) {
      const ty = unwrapNullableType(self, element.ty);
      if (ty !== null) {
        element = element.withTy(ty);
        element = element.withOptional(true);
      }
    }
    element = element.withWritten(element.ty);
    element = element.withEnd(self.lx.fullStart);
  }
  self.s.tupleElems.push(element);
}

/** If `ty` is the `T?` that ends with the previous token, removes its node and returns `T`. */
function unwrapNullableType<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  ty: TypeNodeId,
): TypeNodeId | null {
  if (!(self.lastNullableType[0] === ty && self.lastNullableType[1] === self.lx.fullStart) || ty + 1 !== self.f.types.length) return null;
  const typeNode = self.f.types.length > 0 ? self.f.types.room[self.f.types.length - 1] : null;
  if (!(
    typeNode !== null &&
    typeNode.kind.kind === TypeNodeKindTag.JSDoc &&
    typeNode.kind.what === JSDocTypeKind.Nullable &&
    typeNode.kind.isPostfix
  ))
    return null;
  const operand = typeNode.kind.ty;
  popType(self);
  return operand;
}

/** `getTypeFromRestTypeNode`: the element type if `ty` is an array type, otherwise `ty`. */
function restElementType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, ty: TypeNodeId): TypeNodeId {
  const typeNode = ty < self.f.types.length ? self.f.types.room[ty] : null;
  if (typeNode !== null && typeNode.kind.kind === TypeNodeKindTag.Array) return typeNode.kind.value;
  return ty;
}

/**
 * `checkNamedTupleMember`, for `name: ...T`, `name: T?` and `...name?: T`. The type, including
 * its dots, starts at `typeStart`.
 */
function checkNamedTupleMember<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  element: Ref<TupleElem>,
  typeStart: u32,
  hasDotsBeforeType: boolean,
): void {
  "use cold";
  const at = element.value.end;
  if (hasDotsBeforeType) {
    element.value = element.value.withMemberType(TupleMemberType.Rest);
    flagEarlyError(self, 5087, [typeStart, at], []);
    element.value = element.value.withTy(restElementType(self, element.value.ty));
  } else {
    const operand = unwrapNullableType(self, element.value.ty);
    if (operand !== null) {
      element.value = element.value.withMemberType(TupleMemberType.Optional);
      element.value = element.value.withWritten(operand);
      flagEarlyError(self, 5086, [typeStart, at], []);
      // `getTypeFromOptionalTypeNode`
      const undefined_: TypeNodeKind = { kind: TypeNodeKindTag.Keyword, value: Keyword.Undefined };
      const undefined2 = addType(self, undefined_, typeStart, typeStart);
      const members = fileInList<TypeNodeId>(self.f, [operand, undefined2]);
      const next = addType(self, { kind: TypeNodeKindTag.Union, value: members }, typeStart, element.value.end);
      element.value = element.value.withTy(next);
    }
  }
  if (element.value.hasDots && element.value.optional) {
    flag(self, DiagnosticKind.Grammar, 5085, [element.value.start, element.value.end], []);
    // `getTupleElementFlags`: it counts as optional, not as rest.
    element.value = element.value.withRest(false);
    element.value = element.value.withTy(restElementType(self, element.value.ty));
  }
}

/** `isStartOfMappedType` */
function isStartOfMappedType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  parserParserNext(self);
  const token = self.lx.token;
  if (token === TokenT.Plus || token === TokenT.Minus) {
    parserParserNext(self);
    return self.lx.token === TokenT.Readonly;
  }
  if (self.lx.token === TokenT.Readonly) parserParserNext(self);
  if (self.lx.token !== TokenT.OpenBracket) return false;
  parserParserNext(self);
  if (!isIdentifier(self)) return false;
  parserParserNext(self);
  return (self.lx.token as TokenT) === TokenT.In;
}

/** `parseMappedType` */
function mappedType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  const start = self.lx.start;
  parserParserNext(self);
  let readonly = MappedModifier.None;
  let isReadonlyWithPlus: boolean = false;
  switch (self.lx.token) {
    case TokenT.Readonly:
      parserParserNext(self);
      readonly = MappedModifier.Add;
      break;
    case TokenT.Plus:
      parserParserNext(self);
      expect(self, TokenT.Readonly);
      readonly = MappedModifier.Add;
      isReadonlyWithPlus = true;
      break;
    case TokenT.Minus:
      parserParserNext(self);
      expect(self, TokenT.Readonly);
      readonly = MappedModifier.Remove;
      break;
  }
  expect(self, TokenT.OpenBracket);
  // `parseMappedTypeParameter`
  const [name, pos]: [SemaAtom, u32] = identifierName(self);
  noteIdentifier(self, name, pos);
  expect(self, TokenT.In);
  const constraint = parserTy(self);
  const paramEnd = self.lx.fullStart;
  const nameTy = eat(self, TokenT.As) ? parserTy(self) : TYPE_NODE_ID_NONE;
  expect(self, TokenT.CloseBracket);
  let optional = MappedModifier.None;
  let isOptionalWithPlus: boolean = false;
  switch (self.lx.token) {
    case TokenT.Question:
      parserParserNext(self);
      optional = MappedModifier.Add;
      break;
    case TokenT.Plus:
      parserParserNext(self);
      expect(self, TokenT.Question);
      optional = MappedModifier.Add;
      isOptionalWithPlus = true;
      break;
    case TokenT.Minus:
      parserParserNext(self);
      expect(self, TokenT.Question);
      optional = MappedModifier.Remove;
      break;
  }
  const ty = typeAnnotation(self);
  if (self.options.dialect.oxc) {
    // oxc expects the `}` next, with or without a `;` first.
    eat(self, TokenT.Semicolon);
  } else {
    semicolon(self);
  }
  const members = self.lx.token === TokenT.CloseBrace ? EMPTY_SPAN : membersAfterMappedType(self);
  expect(self, TokenT.CloseBrace);
  const param = fileInAddTypeParam(
    self.f,
    new TypeParam(
      name,
      pos,
      /* start */ pos,
      paramEnd,
      constraint,
      /* default_ */ TYPE_NODE_ID_NONE,
      /* flags */ 0,
      /* modifiers */ EMPTY_SPAN,
    ),
  );
  const mapped = fileInAddMapped(
    self.f,
    new Mapped(param, nameTy, ty, readonly, optional, isReadonlyWithPlus, isOptionalWithPlus, members),
  );
  return finishType(self, { kind: TypeNodeKindTag.Mapped, value: mapped }, start);
}

/**
 * `parseMappedType`'s `parseList(PCTypeMembers, parseTypeMember)`, plus
 * `checkGrammarMappedType`.
 */
function membersAfterMappedType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): Span<MemberId> {
  "use cold";
  if (self.options.dialect.oxc) expectedLikeOxc(self, "}");
  const members = typeMemberList(self);
  const at = members.start;
  const first = at < self.f.members.length ? self.f.members.room[at] : null;
  // `GetErrorRangeForNode`
  if (first !== null && !members.isEmpty()) {
    const kind = first.kind;
    const at: [u32, u32] | null =
      kind === MemberKind.Property || kind === MemberKind.Getter || kind === MemberKind.Setter
        ? [first.namePos, 0]
        : [first.start, first.loc.end];
    if (at !== null) flag(self, DiagnosticKind.Grammar, 7061, at, []);
  }
  return members;
}

/** `parseTypeLiteral` */
function typeLiteral<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  const start = self.lx.start;
  const members = objectTypeMembers(self);
  return finishType(self, { kind: TypeNodeKindTag.Object, value: members }, start);
}

/** `parseObjectTypeMembers`, at the `{`. */
function objectTypeMembers<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): Span<MemberId> {
  if (!expect(self, TokenT.OpenBrace)) return EMPTY_SPAN;
  const members = typeMemberList(self);
  expect(self, TokenT.CloseBrace);
  return members;
}

/** `parseList(PCTypeMembers, parseTypeMember)` */
function typeMemberList<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): Span<MemberId> {
  const base = self.s.members.length;
  const lists = enterList(self, ListKind.TypeMembers);
  while (isInList(self, TokenT.CloseBrace) && isAtElement(self, ListKind.TypeMembers)) {
    const member = typeMember(self);
    self.s.members.push(member);
  }
  leaveList(self, lists);
  const start = self.f.members.length;
  const items: Lasting<Member[]> = base <= self.s.members.length ? subarray(self.s.members.room, base, self.s.members.length) : [];
  const len = items.length;
  if (items.length !== 0) {
    done2: {
      if (items.length === 1) {
        const only = items[0];
        if (self.f.members.length < self.f.members.capacity()) {
          self.f.members.push(only);
          if (self.s.members.length > 0) self.s.members.pop();
          break done2;
        }
      }
      self.f.members.add(items);
      self.s.members.truncate(base);
    }
  }
  if (self.comments2) {
    const first = start < self.f.members.length ? memberAsNode(self.f.members.room[start], start, self.f) : null;
    if (first !== null && first[1] <= self.lx.maxRelevantNodeStart)
      finishListElements(self, start, len, (file, index) =>
        index < file.members.length ? memberAsNode(file.members.room[index], index, file) : null,
      );
  }
  return Span.new(start, len);
}

/** `parseTypeMemberSemicolon` */
function typeMemberSemicolon<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  // "We allow type members to be separated by commas or (possibly ASI) semicolons."
  if (!eat(self, TokenT.Comma)) semicolon(self);
}

/** `isIndexSignature`, at a `[`. */
export function isIndexSignature<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  // `isUnambiguouslyIndexSignature`
  return lookAhead<GENERAL, COMMENTS, boolean>(self, p => {
    parserParserNext(p);
    const token = p.lx.token;
    if (token === TokenT.DotDotDot || token === TokenT.CloseBracket) return true;
    if (tIsModifier(p.lx.token)) {
      parserParserNext(p);
      if (isIdentifier(p)) return true;
    } else {
      if (!isIdentifier(p)) return false;
      parserParserNext(p);
    }
    const token2 = p.lx.token;
    if (token2 === TokenT.Colon || token2 === TokenT.Comma) return true;
    if (p.lx.token !== TokenT.Question) return false;
    parserParserNext(p);
    const token3 = p.lx.token as TokenT;
    if (token3 === TokenT.Colon || token3 === TokenT.Comma || token3 === TokenT.CloseBracket) return true;
    return false;
  });
}

/**
 * `checkGrammarIndexSignatureParameters`, up to the check of the parameter's type. `comma`:
 * the trailing comma's position. `member`: the signature's range.
 */
function checkIndexSignatureParameters<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  params: Span<ParamId>,
  comma: u32 | null,
  member: [u32, u32],
): void {
  if (hasFailed(self)) return;
  const at = params.start;
  if (!(at < self.f.params.length && !params.isEmpty())) {
    flagEarlyError(self, 1096, member, []);
    return;
  }
  const first = self.f.params.room[at];
  const firstAt = first.pat;
  const name = firstAt < self.f.pats.length ? self.f.pats.room[firstAt].pos : 0;
  if (params.len !== 1) {
    flagEarlyError(self, 1096, [name, 0], []);
    return;
  }
  if (comma !== null) flagEarlyError(self, 0x401, [comma, 0], []);
  const error: [u32, u32] | null =
    (first.flags & FLAGS_REST) !== 0
      ? [first.pos, 1017]
      : first.pos !== name
        ? [name, 1018]
        : (first.flags & FLAGS_OPTIONAL) !== 0
          ? [self.parameterQuestionPos, 1019]
          : exprIdIsSome(first.default_)
            ? [name, 1020]
            : typeNodeIdIsNone(first.ty)
              ? [name, 1022]
              : null;
  if (error !== null) {
    const [at, code] = error;
    flagEarlyError(self, code, [at, 0], []);
  }
}

/** `parseIndexSignatureDeclaration`, at the `[`. */
export function indexSignature<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  flags: Flags,
  modifiers: Span<ModifierId>,
): Member {
  const bracket = self.lx.start;
  parserParserNext(self);
  const saved = enterContext(self, TYPE, 0);
  const params = parameterList(self, 0, TokenT.CloseBracket);
  const last = Math.max(self.lx.fullStart - 1, 0);
  const comma = !params.isEmpty() && last < self.lx.src.length && self.lx.src[last] === ch(",") ? last : null;
  expect(self, TokenT.CloseBracket);
  const ty = typeAnnotation(self);
  if (typeNodeIdIsNone(ty) && self.isTypescriptForOxc) {
    const brackets = self.lx.fullStart;
    indexSignatureWithoutType(self.f.diagnostics, [bracket, brackets]);
  }
  self.context = saved;
  typeMemberSemicolon(self);
  checkIndexSignatureParameters(self, params, comma, [start.pos, self.lx.fullStart]);
  if (params.len === 1 && self.isTypescriptForOxc) indexSignatureParameter(self.f, self.lx.src, params.at(0), bracket);
  const func = fileInAddFn(
    self.f,
    new Func(
      FnKind.IndexSignature,
      flags,
      /* name */ ATOM_NONE,
      /* namePos */ bracket,
      /* typeParams */ EMPTY_SPAN,
      params,
      /* thisParam */ PARAM_ID_NONE,
      /* ret */ ty,
      { kind: FnBodyKind.None },
      /* anchor */ bracket,
      start.pos,
      start.pos,
      /* isStrict */ false,
      /* isStrictBySyntax */ false,
    ),
  );
  return new Member(
    MemberKind.IndexSignature,
    { kind: PropKeyKind.None },
    flags,
    ty,
    /* init */ EXPR_ID_NONE,
    func,
    start.pos,
    start.pos,
    /* loc */ new TextRange(start.full, self.lx.fullStart),
    modifiers,
  );
}

/** Parses a signature, from its type parameters to its return type. */
function signature<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  kind: FnKind,
  flags: Flags,
  name: SemaAtom,
  namePos: u32,
  start: u32,
): FnId {
  const typeParams = typeParameters(self);
  // `createMissingList`
  const anchor = self.lx.token === TokenT.OpenParen ? self.lx.start : Math.max(self.lx.fullStart - 1, 0);
  const oddParameters = self.oddParameters;
  const [thisParam, params]: [ParamId, Span<ParamId>] = parameters(self, 0);
  noteOddAccessorParameters(self, kind, params);
  // `shouldParseReturnType`: "This is easy to get backward, especially in type contexts, so
  // parse the type anyway"
  if (self.lx.token === TokenT.EqualsGreaterThan && recovers(self) && !(kind === FnKind.Getter || kind === FnKind.Setter)) {
    expected(self, TokenT.Colon);
    self.lx.token = TokenT.Colon;
  }
  const ret = eat(self, TokenT.Colon) ? typeOrTypePredicate(self) : TYPE_NODE_ID_NONE;
  const func = fileInAddFn(
    self.f,
    new Func(
      kind,
      flags,
      name,
      namePos,
      typeParams,
      params,
      thisParam,
      ret,
      { kind: FnBodyKind.None },
      anchor,
      start,
      start,
      /* isStrict */ false,
      /* isStrictBySyntax */ false,
    ),
  );
  if (parserIsOddFunction(self, [kind, flags], [oddParameters, thisParam], { kind: FnBodyKind.None })) checkFunctionLikeOxc(self, func, 0);
  return func;
}

/** `parseTypeMember` */
function typeMember<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): Member {
  const start = parserStart(self);
  let member: Member = new Member(
    MemberKind.Property,
    { kind: PropKeyKind.None },
    /* flags */ 0,
    TYPE_NODE_ID_NONE,
    /* init */ EXPR_ID_NONE,
    /* func */ FN_ID_NONE,
    start.pos,
    start.pos,
    /* loc */ TextRange.default(),
    /* modifiers */ EMPTY_SPAN,
  );
  const token = self.lx.token;
  let signatureKind: [MemberKind, FnKind] | null;
  if (token === TokenT.OpenParen || token === TokenT.LessThan) {
    signatureKind = [MemberKind.CallSignature, FnKind.CallSignature];
  } else {
    done2: {
      if (token === TokenT.New) {
        const peek2 = peek(self);
        if (peek2 === TokenT.OpenParen || peek2 === TokenT.LessThan) {
          parserParserNext(self);
          signatureKind = [MemberKind.ConstructSignature, FnKind.ConstructSignature];
          break done2;
        }
      }
      signatureKind = null;
    }
  }
  if (signatureKind !== null) {
    const [kind, fnKind] = signatureKind;
    member = member.withKind(kind);
    const next = signature(self, fnKind, 0, ATOM_NONE, start.pos, start.pos);
    member = member.withFunc(next);
  } else {
    const firstModifier = self.s.modifiers.length;
    if (tIsModifier(self.lx.token)) {
      // With recovery, `isAtElement` has already checked.
      if (!recovers(self) && !lookAhead(self, scanTypeMemberStart)) fail(self);
      const next = modifiers(self, ModifiersOf.TypeMember);
      member = member.withFlags(next);
    }
    const next = takeModifiers(self, firstModifier);
    member = member.withModifiers(next);
    let fnKind = FnKind.Method;
    const token = self.lx.token;
    if (token === TokenT.Get || token === TokenT.Set) {
      // `parseContextualModifier`
      const accessor = self.lx.token;
      const mark = self.lx.mark();
      parserParserNext(self);
      if (self.canFollowAccessorKeyword()) {
        let lhs: MemberKind;
        let lhs2: FnKind;
        if (accessor === TokenT.Get) {
          lhs = MemberKind.Getter;
          lhs2 = FnKind.Getter;
        } else {
          lhs = MemberKind.Setter;
          lhs2 = FnKind.Setter;
        }
        member = member.withKind(lhs);
        fnKind = lhs2;
      } else {
        self.lx.reset(mark);
      }
    }
    if (member.kind === MemberKind.Property && self.lx.token === TokenT.OpenBracket && isIndexSignature(self)) {
      if ((member.flags & (~FLAGS_READONLY & 0x1fbfffff)) !== 0 && self.isTypescriptForOxc)
        oxcIndexSignature(self.f, member.modifiers, FLAGS_READONLY);
      return indexSignature(self, start, member.flags, member.modifiers);
    }
    // `parsePropertyOrMethodSignature`
    const nameToken = self.lx.token;
    const [key, nameKind, namePos] = self.propertyName();
    const isDefault = (member.flags & FLAGS_DEFAULT) !== 0;
    let propKey = declaredKey(key, nameToken, isDefault);
    // `getDeclarationName`: a private name outside a class declares nothing.
    if (self.classDepth === 0 && propKey.kind === PropKeyKind.Private) propKey = { kind: PropKeyKind.None } as PropKey;
    member = member.withKey(propKey);
    member = member.withNamePos(namePos);
    member = member.withFlags((member.flags | flagsOfTypeMemberName(nameToken, nameKind, propKey)) >>> 0);
    // `parseAccessorDeclaration` doesn't accept a `?`.
    if (member.kind === MemberKind.Property && eat(self, TokenT.Question)) member = member.withFlags((member.flags | FLAGS_OPTIONAL) >>> 0);
    if (member.kind !== MemberKind.Property || holdsFor(self.lx.token, token => token === TokenT.OpenParen || token === TokenT.LessThan)) {
      if (member.kind === MemberKind.Property) member = member.withKind(MemberKind.Method);
      const name = propKeyName(propKey) ?? ATOM_NONE;
      const flags = (member.flags & ~FLAGS_LITERAL_NAME) >>> 0;
      const nextSignature = signature(self, fnKind, flags, name, namePos, start.pos);
      member = member.withFunc(nextSignature);
      // `parseFunctionBlockOrSemicolon`: nothing has to follow a body.
      if (self.lx.token === TokenT.OpenBrace && bodyInType(self, member.kind, member.func)) {
        member = member.withLoc(new TextRange(start.full, self.lx.fullStart));
        return member;
      }
    } else {
      const nextTypeAnnotation = typeAnnotation(self);
      member = member.withTy(nextTypeAnnotation);
      // The checker reports the initializer. In `scanTypeMemberStart`, `a =` doesn't start a member, but
      // `[a] =` and `get =` do.
      const startsBeforeEquals =
        nameToken === TokenT.OpenBracket || ((nameToken === TokenT.Get || nameToken === TokenT.Set) && member.modifiers.isEmpty());
      if (typeNodeIdIsSome(member.ty) || (member.flags & FLAGS_OPTIONAL) !== 0 || startsBeforeEquals) {
        const saved = enterContext(self, 0, TYPE);
        const nextOptionalInitializer = optionalInitializer(self);
        member = member.withInit(nextOptionalInitializer);
        self.context = saved;
      }
    }
  }
  typeMemberSemicolon(self);
  member = member.withLoc(new TextRange(start.full, self.lx.fullStart));
  if (!member.modifiers.isEmpty() && self.isTypescriptForOxc) oxcTypeMember(self.f, member);
  return member;
}

/**
 * At the `{` after a type member's signature `func`. Returns true for an accessor, whose body
 * `parseAccessorDeclaration` parses and `checkGrammarAccessor` reports.
 */
function bodyInType<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  kind: MemberKind,
  func: FnId,
): boolean {
  "use cold";
  if (!(kind === MemberKind.Getter || kind === MemberKind.Setter)) {
    // `parseTypeMemberSemicolon` reports the `{`.
    if (!recovers(self)) reject(self, Rejection.Reported);
    return false;
  }
  const saved = enterContext(self, 0, TYPE);
  const [body, open] = functionBlock(self, 0, Prologue.Directives);
  self.context = saved;
  const isStrict = isStrictBody(self, body);
  if (func < self.f.fns.length) {
    self.f.fns.room[func] = self.f.fns.room[func].withBody(body);
    self.f.fns.room[func] = self.f.fns.room[func].withIsStrict(isStrict);
    self.f.fns.room[func] = self.f.fns.room[func].withIsStrictBySyntax(isStrict);
  }
  self.f.bodyStarts.push([func, open]);
  flagEarlyError(self, 1183, [open, self.lx.fullStart], []);
  return true;
}

/** `parseInterfaceDeclaration` */
export function interfaceDeclaration<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  base: usize,
  flags: Flags,
): StmtId {
  parserParserNext(self);
  if (self.lx.token !== TokenT.Identifier && self.isTypescriptForOxc) checkTypeNameLikeOxc(self, TypeName.Interface);
  const [name, namePos]: [SemaAtom, u32] = identifier(self);
  declare(self, name, Declares.Interface);
  const saved = enterContext(self, TYPE, 0);
  const typeParams = typeParameters(self);
  const [extends_, otherHeritage]: [IdList<TypeNodeId>, IdList<TypeNodeId>] = interfaceHeritage(self);
  const members = objectTypeMembers(self);
  self.context = saved;
  const interface_ = fileInAddInterface(
    self.f,
    new Interface(name, namePos, (flags | ambient(self)) >>> 0, typeParams, extends_, otherHeritage, members, STMT_ID_NONE),
  );
  const modifiers = takeModifiers(self, base);
  const statement = addStmt(self, { kind: StmtKindTag.Interface, value: interface_ }, start, modifiers);
  self.f.interfaces.room[interface_] = self.f.interfaces.room[interface_].withStmt(statement);
  return statement;
}

/** `parseTypeAliasDeclaration` */
export function typeAliasDeclaration<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  base: usize,
  flags: Flags,
): StmtId {
  parserParserNext(self);
  // A line break can only get here after `declare type`, and it's an error.
  if (self.lx.newlineBefore) errorAndContinue(self, 1142, rangeOfToken(self));
  if (self.lx.token !== TokenT.Identifier && self.isTypescriptForOxc) checkTypeNameLikeOxc(self, TypeName.TypeAlias);
  const [name, namePos]: [SemaAtom, u32] = identifier(self);
  declare(self, name, Declares.Alias);
  const saved = enterContext(self, TYPE, 0);
  const typeParams = typeParameters(self);
  self.context = saved;
  expect(self, TokenT.Equals);
  const token = self.lx.token;
  const ty =
    token === TokenT.Intrinsic && peek(self) !== TokenT.Dot
      ? tokenType(self, { kind: TypeNodeKindTag.Keyword, value: Keyword.Intrinsic })
      : parserTy(self);
  semicolon(self);
  const alias = fileInAddAlias(self.f, new Alias(name, namePos, (flags | ambient(self)) >>> 0, typeParams, ty, STMT_ID_NONE));
  const modifiers = takeModifiers(self, base);
  const statement = addStmt(self, { kind: StmtKindTag.TypeAlias, value: alias }, start, modifiers);
  self.f.aliases.room[alias] = self.f.aliases.room[alias].withStmt(statement);
  return statement;
}
