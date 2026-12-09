"use on demand";
"use among threads";
import { type Bytes, NOTHING, cut, isAsciiLower, isSame, isText } from "../../../../rust/bytes.ts";
import { Ref, holdsFor } from "../../../../rust/core.ts";
import { anyFrom } from "../../../../rust/lists.ts";
import { ch, letters, subarray } from "dough";
import { ATOM_NONE, KNOWN_default, KNOWN_this, type SemaAtom, atomIsNone } from "../../atom.ts";
import {
  Alias,
  BinOp,
  Call,
  Case,
  type CaseId,
  Chain,
  Class,
  EMPTY_ID_LIST,
  EMPTY_SPAN,
  EXPR_ID_NONE,
  Enum,
  EnumMember,
  type EnumMemberId,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FLAGS_ABSTRACT,
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FLAGS_COMPUTED_NAME,
  FLAGS_CONST,
  FLAGS_DEFAULT,
  FLAGS_EXPORT,
  FLAGS_GENERATOR,
  FLAGS_IN,
  FLAGS_LITERAL_NAME,
  FLAGS_OPTIONAL,
  FLAGS_OUT,
  FLAGS_READONLY,
  FLAGS_REST,
  FLAGS_STATIC,
  FLAGS_STRING_NAME,
  FN_ID_NONE,
  type Flags,
  type FnBody,
  FnBodyKind,
  type FnId,
  FnKind,
  Func,
  type IdList,
  Interface,
  JSDocTypeKind,
  Keyword,
  Mapped,
  MappedModifier,
  Member,
  type MemberId,
  MemberKind,
  Modifier,
  type ModifierKind,
  ModifierKindTag,
  NAME_QUALIFIED,
  Name,
  type NameId,
  NameKind,
  PARAM_ID_NONE,
  PAT_ID_NONE,
  Param,
  type ParamId,
  PatKindTag,
  Prop,
  type PropId,
  type PropKey,
  PropKeyKind,
  PropKind,
  STMT_ID_NONE,
  Span,
  type StmtId,
  StmtKindTag,
  TYPE_NODE_ID_NONE,
  TextRange,
  TupleElem,
  type TupleElemId,
  TupleMemberType,
  type TypeNodeId,
  type TypeNodeKind,
  TypeNodeKindTag,
  TypeParam,
  type TypeParamId,
  UnOp,
  equalsModifierKind,
  exprIdIsNone,
  fileInAddAlias,
  fileInAddCall,
  fileInAddClass,
  fileInAddEnum,
  fileInAddFn,
  fileInAddInterface,
  fileInAddMapped,
  fileInAddTypeParam,
  fileInDot,
  fileInIdAt2,
  fileInList,
  fileInListAt_GrowableTypeNodeId,
  fileInNumber,
  fileInStoreList,
  fnIdIsSome,
  listAtIsEmpty,
  propKeyName,
  typeNodeIdIsSome,
} from "../../hir.ts";
import { memberNameFlags } from "./class.ts";
import {
  addPat,
  caseAsNode,
  enumMemberAsNode,
  finishListElements,
  memberAsNode,
  paramAsNode,
  popExpr,
  propAsNode,
  tupleElemAsNode,
  typeParamAsNode,
} from "./comments.ts";
import type { Parser } from "./expr.ts";
import { functionBlock, functionRest, typeParameters } from "./func.ts";
import {
  AMBIENT,
  AWAIT,
  DECORATOR,
  DISALLOW_CONDITIONAL_TYPES,
  DISALLOW_IN,
  NO_ANONYMOUS_FUNCTION_TYPE,
  NO_RECORD,
  TOP_LEVEL,
  TYPE,
  YIELD,
  ambient,
  atom,
  eat,
  enterContext,
  expect,
  fail,
  hasContext,
  identifier,
  identifierName,
  identifierOrPattern,
  isIdentifier,
  isInList,
  isTooDeep,
  lookAhead,
  lookAheadParsing,
  next as parserParserNext,
  peek,
  semicolon,
  takeIds,
  tryParse,
} from "./index.ts";
import { Prologue, isStrictBody } from "./runtime-syntax.ts";
import { type Start, addStmt, optionalInitializer, parserBlock, parserStart, takeModifiers } from "./stmt.ts";
import { finishType, negativeLiteralType, tokenType, typeAnnotation, typeQuery } from "./ty.ts";
import { TokenT, tIsIdentifierOrKeyword } from "../token.ts";

/** The kind of an object type's body, which determines the members it can have. */
const enum Body {
  /** `{ }` as a type */
  Type,
  /** An interface body */
  Interface,
  /** A `declare class` body, where `static` and `proto` are modifiers. */
  Class,
}

/** Builds a record property from its name alone. `nameToken` is the name's first token. */
function recordProperty(nameToken: TokenT, given: [PropKey, NameKind, u32], flags: Flags, start: u32): Member {
  const [key, nameKind, namePos] = given;
  const key2: PropKey = nameToken === TokenT.BigInt ? { kind: PropKeyKind.None } : key;
  return new Member(
    MemberKind.Property,
    key2,
    (flags | memberNameFlags(nameToken, nameKind, key2)) >>> 0,
    TYPE_NODE_ID_NONE,
    /* init */ EXPR_ID_NONE,
    /* func */ FN_ID_NONE,
    namePos,
    start,
    /* loc */ TextRange.default(),
    /* modifiers */ EMPTY_SPAN,
  );
}

/** True if the token is the name `word`, which isn't a TypeScript keyword. */
function isWord<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, word: Bytes): boolean {
  "use inline";
  return self.lx.token === TokenT.Identifier && !self.lx.hasEscape && isSame(self.lx.text(), word);
}

/** Shrinks the token to its first byte, which becomes the token `first`. */
function splitToken<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, first: TokenT): void {
  "use inline";
  self.lx.token = first;
  self.lx.end = (self.lx.start + 1) >>> 0;
}

/** True if the token is directly followed by `byte`. */
function isDirectlyFollowedBy<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, byte: u8): boolean {
  "use inline";
  const at = self.lx.end;
  return at < self.lx.src.length && self.lx.src[at] === byte;
}

/** Pushes the token on the modifier stack and consumes it. */
function modifierToken<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, flag: Flags): void {
  const kind: ModifierKind = { kind: ModifierKindTag.Keyword, value: flag };
  self.s.modifiers.push(new Modifier(kind, self.lx.start));
  parserParserNext(self);
}

/** Consumes any word. Returns its text, start and end. */
function word<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): [SemaAtom, u32, u32] {
  "use inline";
  const end = self.lx.end;
  const [name, pos]: [SemaAtom, u32] = identifierName(self);
  return [name, pos, end];
}

/** Parses a type. */
export function flowType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  return flowTypeIn(self, 0);
}

/** Parses a type with the context bits `context`, in addition to the ones every type gets. */
function flowTypeIn<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, context: u32): TypeNodeId {
  if (isTooDeep(self)) return TYPE_NODE_ID_NONE;
  const cleared = YIELD | AWAIT | DISALLOW_CONDITIONAL_TYPES | NO_ANONYMOUS_FUNCTION_TYPE;
  const saved = enterContext(self, (TYPE | context) >>> 0, cleared);
  const start = self.lx.start;
  let ty: TypeNodeId = flowUnionType(self);
  if (eat(self, TokenT.Extends)) {
    // `A extends infer B extends C ? D : E` is `A extends (infer B extends C) ? D : E`.
    const outer = enterContext(self, DISALLOW_CONDITIONAL_TYPES, 0);
    const extends_ = flowUnionType(self);
    self.context = outer;
    expect(self, TokenT.Question);
    const yes = flowType(self);
    expect(self, TokenT.Colon);
    const no = flowType(self);
    const kind: TypeNodeKind = { kind: TypeNodeKindTag.Cond, check_: ty, extends_, yes, no };
    ty = finishType(self, kind, start);
  }
  self.context = saved;
  return ty;
}

/** True if the token is the `|` of a union and not the `|` of `|}`. */
function isAtUnionOperator<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  "use inline";
  return self.lx.token === TokenT.Bar && !isDirectlyFollowedBy(self, ch("}"));
}

function flowUnionType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  const start = self.lx.start;
  if (isAtUnionOperator(self)) parserParserNext(self);
  const first = flowIntersectionType(self);
  if (!isAtUnionOperator(self)) return first;
  const base = self.s.ids.length;
  self.s.ids.push(first);
  while (isAtUnionOperator(self)) {
    parserParserNext(self);
    const member = flowIntersectionType(self);
    self.s.ids.push(member);
  }
  const members = takeIds<GENERAL, COMMENTS, TypeNodeId>(self, base);
  return finishType(self, { kind: TypeNodeKindTag.Union, value: members }, start);
}

function flowIntersectionType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  const start = self.lx.start;
  eat(self, TokenT.Ampersand);
  const first = flowFunctionTypeWithoutParentheses(self);
  if (self.lx.token !== TokenT.Ampersand) return first;
  const base = self.s.ids.length;
  self.s.ids.push(first);
  while (eat(self, TokenT.Ampersand)) {
    const member = flowFunctionTypeWithoutParentheses(self);
    self.s.ids.push(member);
  }
  const members = takeIds<GENERAL, COMMENTS, TypeNodeId>(self, base);
  return finishType(self, { kind: TypeNodeKindTag.Intersection, value: members }, start);
}

/** `A`, `A => B` */
function flowFunctionTypeWithoutParentheses<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
): TypeNodeId {
  const start = parserStart(self);
  const ty = flowPrefixType(self);
  if (self.lx.token !== TokenT.EqualsGreaterThan || hasContext(self, NO_ANONYMOUS_FUNCTION_TYPE)) return ty;
  const base = self.s.params.length;
  pushUnnamedParameter(self, start, ty, 0);
  const start2 = self.f.params.length;
  const items: Lasting<Param[]> = base <= self.s.params.length ? subarray(self.s.params.room, base, self.s.params.length) : [];
  const len = items.length;
  if (items.length !== 0) {
    done2: {
      if (items.length === 1) {
        const only = items[0];
        if (self.f.params.length < self.f.params.capacity()) {
          self.f.params.push(only);
          if (self.s.params.length > 0) self.s.params.pop();
          break done2;
        }
      }
      self.f.params.add(items);
      self.s.params.truncate(base);
    }
  }
  if (self.comments2) {
    const first = start2 < self.f.params.length ? paramAsNode(self.f.params.room[start2], start2, self.f) : null;
    if (first !== null && first[1] <= self.lx.maxRelevantNodeStart)
      finishListElements(self, start2, len, (file, index) =>
        index < file.params.length ? paramAsNode(file.params.room[index], index, file) : null,
      );
  }
  const params = Span.new<ParamId>(start2, len);
  return flowFunctionTypeRest(self, start.pos, EMPTY_SPAN, [PARAM_ID_NONE, params], start.pos);
}

/** Pushes a function type parameter that consists only of the type `ty`. */
function pushUnnamedParameter<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  ty: TypeNodeId,
  flags: Flags,
): void {
  self.s.params.push(
    new Param(PAT_ID_NONE, ty, /* default_ */ EXPR_ID_NONE, flags, start.pos, /* loc */ new TextRange(start.full, self.lx.fullStart)),
  );
}

/**
 * Parses the rest of a function type that starts at `start`, from its `=>` on. `anchor` is the `(` of its
 * parameters.
 */
function flowFunctionTypeRest<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: u32,
  typeParams: Span<TypeParamId>,
  given: [ParamId, Span<ParamId>],
  anchor: u32,
): TypeNodeId {
  const [thisParam, params] = given;
  expect(self, TokenT.EqualsGreaterThan);
  const ret = flowReturnType(self, self.context & NO_ANONYMOUS_FUNCTION_TYPE);
  const func = fileInAddFn(
    self.f,
    new Func(
      FnKind.FunctionType,
      /* flags */ 0,
      /* name */ ATOM_NONE,
      /* namePos */ start,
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
  return finishType(self, { kind: TypeNodeKindTag.Fn, value: func }, start);
}

/** `T`, `x is T`, `implies x is T`, `asserts x`, `asserts x is T` */
function flowReturnType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, context: u32): TypeNodeId {
  const start = self.lx.start;
  const hasPrefix =
    (self.lx.token === TokenT.Asserts || isWord(self, letters("implies"))) &&
    lookAhead(self, p => {
      parserParserNext(p);
      return p.lx.token === TokenT.This || isIdentifier(p);
    });
  const isGuard = hasPrefix || ((self.lx.token === TokenT.This || isIdentifier(self)) && peek(self) === TokenT.Is);
  if (!isGuard) return flowTypeIn(self, context);
  if (hasPrefix) parserParserNext(self);
  const param = word(self)[0];
  const ty = eat(self, TokenT.Is) ? flowTypeIn(self, context) : TYPE_NODE_ID_NONE;
  const kind: TypeNodeKind = { kind: TypeNodeKindTag.Predicate, param, ty, asserts: hasPrefix };
  return finishType(self, kind, start);
}

/**
 * Parses what follows the `:` after the parameters of a function with a body, an arrow function or a
 * `declare function`. For an arrow function, `context` disallows a function type without parentheses.
 */
function flowReturnTypeAndPredicate<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  context: u32,
): TypeNodeId {
  const start = self.lx.start;
  const ty = self.lx.token === TokenT.Percent ? TYPE_NODE_ID_NONE : flowReturnType(self, context);
  if (self.lx.token !== TokenT.Percent) return ty;
  parserParserNext(self);
  if (!isWord(self, letters("checks"))) fail(self);
  parserParserNext(self);
  if ((self.lx.token as TokenT) !== TokenT.OpenParen) {
    const kind: TypeNodeKind = {
      kind: TypeNodeKindTag.Predicate,
      param: atom(self, letters("%checks")),
      ty,
      asserts: false,
    };
    return finishType(self, kind, start);
  }
  parserParserNext(self);
  const saved = enterContext(self, 0, TYPE | DISALLOW_IN);
  const expr = self.assignmentExpression();
  self.context = saved;
  expect(self, TokenT.CloseParen);
  const args = typeNodeIdIsSome(ty) ? fileInList<TypeNodeId>(self.f, [ty]) : EMPTY_ID_LIST;
  const kind: TypeNodeKind = {
    kind: TypeNodeKindTag.Typeof,
    name: EMPTY_SPAN,
    args,
    hasTypeArguments: false,
    expr,
  };
  return finishType(self, kind, start);
}

/** Parses the return type of a function with a body. */
export function flowReturnTypeOfFunction<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  return flowReturnTypeAndPredicate(self, 0);
}

/** Parses an arrow function's return type. In `(a): B => c` it's `B`. */
export function flowReturnTypeOfArrowFunction<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
): TypeNodeId {
  return flowReturnTypeAndPredicate(self, NO_ANONYMOUS_FUNCTION_TYPE);
}

/** `?T` */
function flowPrefixType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  if (isTooDeep(self)) return TYPE_NODE_ID_NONE;
  if (self.lx.token === TokenT.QuestionQuestion) splitToken(self, TokenT.Question);
  if (self.lx.token !== TokenT.Question) return flowPostfixType(self);
  const start = self.lx.start;
  parserParserNext(self);
  const ty = flowPrefixType(self);
  const kind: TypeNodeKind = { kind: TypeNodeKindTag.JSDoc, ty, what: JSDocTypeKind.Nullable, isPostfix: false };
  return finishType(self, kind, start);
}

/** `T[]`, `T[K]`, `T?.[K]` */
function flowPostfixType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  const start = self.lx.start;
  let ty: TypeNodeId = flowPrimaryType(self);
  for (;;) {
    const token = self.lx.token;
    if (!((token === TokenT.OpenBracket || token === TokenT.QuestionDot) && !self.lx.newlineBefore)) break;
    const isOptional = eat(self, TokenT.QuestionDot);
    expect(self, TokenT.OpenBracket);
    if (!isOptional && eat(self, TokenT.CloseBracket)) {
      ty = finishType(self, { kind: TypeNodeKindTag.Array, value: ty }, start);
      continue;
    }
    const index = flowType(self);
    expect(self, TokenT.CloseBracket);
    ty = finishType(self, { kind: TypeNodeKindTag.IndexedAccess, obj: ty, index }, start);
  }
  return ty;
}

function flowPrimaryType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  const { start, token: x } = self.lx;
  let keyword: Keyword;
  matched: {
    switch (x) {
      case TokenT.Any:
        keyword = Keyword.Any;
        break matched;
      case TokenT.Unknown:
        keyword = Keyword.Unknown;
        break matched;
      case TokenT.Never:
        keyword = Keyword.Never;
        break matched;
      case TokenT.Undefined:
        keyword = Keyword.Undefined;
        break matched;
      case TokenT.NumberKeyword:
        keyword = Keyword.Number;
        break matched;
      case TokenT.StringKeyword:
        keyword = Keyword.String;
        break matched;
      case TokenT.Symbol:
        keyword = Keyword.Symbol;
        break matched;
      case TokenT.BigIntKeyword:
        keyword = Keyword.BigInt;
        break matched;
      case TokenT.Void:
        keyword = Keyword.Void;
        break matched;
      case TokenT.Null:
        keyword = Keyword.Null;
        break matched;
      case TokenT.This:
        keyword = Keyword.This;
        break matched;
      case TokenT.True:
        return tokenType(self, { kind: TypeNodeKindTag.BoolLit, value: true });
      case TokenT.False:
        return tokenType(self, { kind: TypeNodeKindTag.BoolLit, value: false });
      case TokenT.String:
        return tokenType(self, { kind: TypeNodeKindTag.StringLit, value: self.lx.atom });
      case TokenT.Number: {
        const number = fileInNumber(self.f, self.lx.number);
        return tokenType(self, { kind: TypeNodeKindTag.NumberLit, value: number });
      }
      case TokenT.BigInt: {
        const kind: TypeNodeKind = { kind: TypeNodeKindTag.BigIntLit, text: self.lx.atom, negative: false };
        return tokenType(self, kind);
      }
      case TokenT.Minus:
        return negativeLiteralType(self);
      case TokenT.Asterisk:
        return flowTypeCalled(self, letters("*"));
      case TokenT.Boolean:
        return flowTypeCalled(self, letters("boolean"));
      case TokenT.Identifier:
        if (isWord(self, letters("bool"))) return flowTypeCalled(self, letters("boolean"));
        if (isWord(self, letters("renders"))) return flowRendersType(self, false);
        if (isWord(self, letters("component"))) return flowComponentType(self);
        if (isWord(self, letters("hook"))) {
          const peek2 = peek(self);
          if (peek2 === TokenT.OpenParen || peek2 === TokenT.LessThan) {
            parserParserNext(self);
            const typeParams = typeParameters(self);
            const anchor = self.lx.start;
            const params = flowFunctionTypeParameters(self);
            return flowFunctionTypeRest(self, start, typeParams, params, anchor);
          }
        }
        break;
      case TokenT.LessThan:
      case TokenT.LessThanLessThan: {
        const typeParams = flowTypeParameters(self);
        const anchor = self.lx.start;
        const params = flowFunctionTypeParameters(self);
        return flowFunctionTypeRest(self, start, typeParams, params, anchor);
      }
      case TokenT.OpenParen:
        return flowFunctionTypeOrGroup(self);
      case TokenT.OpenBrace: {
        const members = flowObjectTypeMembers(self, Body.Type);
        return finishType(self, { kind: TypeNodeKindTag.Object, value: members }, start);
      }
      case TokenT.OpenBracket:
        return flowTupleType(self);
      case TokenT.TypeOf:
        return typeQuery(self);
      case TokenT.Interface:
        return flowInterfaceType(self);
      case TokenT.KeyOf: {
        parserParserNext(self);
        const operand = flowPrefixType(self);
        return finishType(self, { kind: TypeNodeKindTag.Keyof, value: operand }, start);
      }
      case TokenT.Infer:
        return flowInferType(self);
    }
    return flowGenericType(self);
  }
  return tokenType(self, { kind: TypeNodeKindTag.Keyword, value: keyword });
}

/**
 * `renders T`, `renders? T`, `renders* T`. `isOfDeclaration` is set after the parameters of a component
 * declaration, where `T` can be a union.
 */
function flowRendersType<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  isOfDeclaration: boolean,
): TypeNodeId {
  const start = self.lx.start;
  const hasMark = isDirectlyFollowedBy(self, ch("?")) || isDirectlyFollowedBy(self, ch("*"));
  parserParserNext(self);
  if (hasMark) {
    if (self.lx.token === TokenT.QuestionQuestion) splitToken(self, TokenT.Question);
    parserParserNext(self);
  }
  const operand = isOfDeclaration ? flowType(self) : flowPrefixType(self);
  return finishType(self, { kind: TypeNodeKindTag.Unique, value: operand }, start);
}

/** `infer A`, `infer A extends B` */
function flowInferType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  const start = self.lx.start;
  parserParserNext(self);
  const [name, pos]: [SemaAtom, u32] = identifier(self);
  const token = self.lx.token;
  const constraint =
    token === TokenT.Extends
      ? tryParse<GENERAL, COMMENTS, TypeNodeId>(self, p => {
          parserParserNext(p);
          const constraint2 = flowUnionType(p);
          // In `infer A extends B ? C : D` it's the `extends` of the conditional type.
          const isConstraint = hasContext(p, DISALLOW_CONDITIONAL_TYPES) || p.lx.token !== TokenT.Question;
          return isConstraint ? constraint2 : null;
        })
      : null;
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
  return finishType(self, { kind: TypeNodeKindTag.Infer, value: param }, start);
}

/** Consumes the token and returns a reference to the type `name`. */
function flowTypeCalled<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, name: Bytes): TypeNodeId {
  const name2 = atom(self, name);
  const all: Lasting<[u32, u32][]> = [[name2, self.lx.start]];
  const start = self.f.names.length;
  for (const [text, packedPos] of all) self.f.names.push(new Name(text, packedPos));
  const names = self.f.names.all();
  const from = start + 1;
  for (let i = from; i < names.length; i++) names[i] = names[i].withPackedPos((names[i].packedPos | NAME_QUALIFIED) >>> 0);
  const name3 = Span.new<NameId>(start, self.f.names.length - start);
  const args = EMPTY_ID_LIST;
  return tokenType(self, { kind: TypeNodeKindTag.Ref, name: name3, args });
}

/** `A.B<C>` */
function flowGenericType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  const start = self.lx.start;
  const base = self.s.names.length;
  for (;;) {
    const name = identifierName(self);
    self.s.names.push(name);
    if (!eat(self, TokenT.Dot)) break;
  }
  const names: Lasting<[SemaAtom, u32][]> = base <= self.s.names.length ? subarray(self.s.names.room, base, self.s.names.length) : [];
  const start2 = self.f.names.length;
  for (const [text, packedPos] of names) self.f.names.push(new Name(text, packedPos));
  const all = self.f.names.all();
  const from = start2 + 1;
  for (let i = from; i < all.length; i++) all[i] = all[i].withPackedPos((all[i].packedPos | NAME_QUALIFIED) >>> 0);
  const name = Span.new<NameId>(start2, self.f.names.length - start2);
  self.s.names.truncate(base);
  const token = self.lx.token;
  const args = token === TokenT.LessThan || token === TokenT.LessThanLessThan ? flowTypeArguments(self) : EMPTY_ID_LIST;
  return finishType(self, { kind: TypeNodeKindTag.Ref, name, args }, start);
}

/** `A, B<C>` after `extends`, `mixins` or `implements`. */
function flowHeritage<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): IdList<TypeNodeId> {
  const base = self.s.ids.length;
  for (;;) {
    const ty = flowGenericType(self);
    self.s.ids.push(ty);
    if (!eat(self, TokenT.Comma)) break;
  }
  return takeIds<GENERAL, COMMENTS, TypeNodeId>(self, base);
}

/** `interface { }`, `interface extends A { }` */
function flowInterfaceType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  const start = self.lx.start;
  parserParserNext(self);
  const base = self.s.ids.length;
  if (eat(self, TokenT.Extends)) {
    for (;;) {
      const ty = flowGenericType(self);
      self.s.ids.push(ty);
      if (!eat(self, TokenT.Comma)) break;
    }
  }
  const open = self.lx.start;
  const members = flowObjectTypeMembers(self, Body.Interface);
  const body = finishType(self, { kind: TypeNodeKindTag.Object, value: members }, open);
  self.s.ids.push(body);
  const parts = takeIds<GENERAL, COMMENTS, TypeNodeId>(self, base);
  return finishType(self, { kind: TypeNodeKindTag.Intersection, value: parts }, start);
}

/** Parses type arguments, at the `<`. */
export function flowTypeArguments<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): IdList<TypeNodeId> {
  if (self.lx.token === TokenT.LessThanLessThan) splitToken(self, TokenT.LessThan);
  expect(self, TokenT.LessThan);
  const base = self.s.ids.length;
  while (isInList(self, TokenT.GreaterThan)) {
    const ty = flowType(self);
    self.s.ids.push(ty);
    if (!eat(self, TokenT.Comma)) break;
  }
  expect(self, TokenT.GreaterThan);
  return takeIds<GENERAL, COMMENTS, TypeNodeId>(self, base);
}

/**
 * At a `<`: parses the type arguments of a call or a record expression, if that's what this is. `isInNew` is set
 * for a `new` expression, which doesn't need an argument list.
 */
export function flowTypeArgumentsInExpression<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  isInNew: boolean,
): IdList<TypeNodeId> | null {
  // flow-parser treats `async<T>(` as the start of an arrow function, and this isn't one.
  if (!self.options.dialect.babel) {
    const expr = self.f.exprs.length > 0 ? self.f.exprs.room[self.f.exprs.length - 1] : null;
    if (expr !== null && expr.kind.kind === ExprKindTag.Ident) {
      const name = expr.kind.value;
      if (expr.end === self.lx.fullStart) {
        if (isText(self.lx.textOf(name), "async")) {
          fail(self);
          return null;
        }
      }
    }
  }
  return tryParse<GENERAL, COMMENTS, IdList<TypeNodeId>>(self, p => {
    const typeArguments = flowTypeArguments(p);
    const isBeforeBraces = p.lx.token === TokenT.OpenBrace && !p.lx.newlineBefore;
    return isInNew || p.lx.token === TokenT.OpenParen || isBeforeBraces ? typeArguments : null;
  });
}

/** Parses type parameters, at the `<`. */
export function flowTypeParameters<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): Span<TypeParamId> {
  if (self.lx.token === TokenT.LessThanLessThan) splitToken(self, TokenT.LessThan);
  expect(self, TokenT.LessThan);
  const base = self.s.typeParams.length;
  for (;;) {
    flowTypeParameter(self);
    if (!eat(self, TokenT.Comma) || self.lx.token === TokenT.GreaterThan) break;
  }
  expect(self, TokenT.GreaterThan);
  const start = self.f.typeParams.length;
  const items: Lasting<TypeParam[]> =
    base <= self.s.typeParams.length ? subarray(self.s.typeParams.room, base, self.s.typeParams.length) : [];
  const len = items.length;
  if (items.length !== 0) {
    done2: {
      if (items.length === 1) {
        const only = items[0];
        if (self.f.typeParams.length < self.f.typeParams.capacity()) {
          self.f.typeParams.push(only);
          if (self.s.typeParams.length > 0) self.s.typeParams.pop();
          break done2;
        }
      }
      self.f.typeParams.add(items);
      self.s.typeParams.truncate(base);
    }
  }
  if (self.comments2) {
    const first = start < self.f.typeParams.length ? typeParamAsNode(self.f.typeParams.room[start], start, self.f) : null;
    if (first !== null && first[1] <= self.lx.maxRelevantNodeStart)
      finishListElements(self, start, len, (file, index) =>
        index < file.typeParams.length ? typeParamAsNode(file.typeParams.room[index], index, file) : null,
      );
  }
  return Span.new(start, len);
}

function flowTypeParameter<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  const start = self.lx.start;
  const firstModifier = self.s.modifiers.length;
  let flags: Flags = 0;
  if (self.lx.token === TokenT.Const) {
    flags = (flags | FLAGS_CONST) >>> 0;
    modifierToken(self, FLAGS_CONST);
  }
  const token = self.lx.token;
  let variance: Flags;
  switch (token) {
    case TokenT.Plus:
      variance = FLAGS_OUT;
      break;
    case TokenT.Minus:
      variance = FLAGS_IN;
      break;
    case TokenT.In:
    case TokenT.Out:
      if (tIsIdentifierOrKeyword(peek(self)) && peek(self) !== TokenT.Extends) {
        // `in` and `out` can also be the parameter's name.
        if (self.lx.token === TokenT.In) variance = FLAGS_IN;
        else variance = FLAGS_OUT;
        break;
      }
      variance = 0;
      break;
    default:
      variance = 0;
  }
  if (variance !== 0) {
    flags = (flags | variance) >>> 0;
    modifierToken(self, variance);
  }
  const [name, pos]: [SemaAtom, u32] = identifierName(self);
  const token2 = self.lx.token;
  let constraint: TypeNodeId;
  if (token2 === TokenT.Colon || token2 === TokenT.Extends) {
    parserParserNext(self);
    constraint = flowType(self);
  } else {
    constraint = TYPE_NODE_ID_NONE;
  }
  const default_ = eat(self, TokenT.Equals) ? flowType(self) : TYPE_NODE_ID_NONE;
  const end = self.lx.fullStart;
  const modifiers = takeModifiers(self, firstModifier);
  self.s.typeParams.push(new TypeParam(name, pos, start, end, constraint, default_, flags, modifiers));
}

/**
 * True if the token is a name followed by `:` or `?:`, which labels a function type parameter, a tuple element or
 * an indexer.
 */
function isAtLabel<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  return (
    tIsIdentifierOrKeyword(self.lx.token) &&
    self.lx.token !== TokenT.PrivateIdentifier &&
    lookAhead(self, p => {
      parserParserNext(p);
      eat(p, TokenT.Question);
      return p.lx.token === TokenT.Colon;
    })
  );
}

/** Parses a function type parameter: `T`, `name: T` or `name?: T`, each optionally after `...`. */
function flowFunctionTypeParameter<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  const start = parserStart(self);
  let flags: Flags = 0;
  if (eat(self, TokenT.DotDotDot)) flags = (flags | FLAGS_REST) >>> 0;
  if (!isAtLabel(self)) {
    const ty = flowType(self);
    pushUnnamedParameter(self, start, ty, flags);
    return;
  }
  const [name, pos, end]: [SemaAtom, u32, u32] = word(self);
  const pat = addPat(self, { kind: PatKindTag.Ident, value: name }, pos, end);
  if (eat(self, TokenT.Question)) flags = (flags | FLAGS_OPTIONAL) >>> 0;
  expect(self, TokenT.Colon);
  const ty = flowType(self);
  self.s.params.push(
    new Param(pat, ty, /* default_ */ EXPR_ID_NONE, flags, start.pos, /* loc */ new TextRange(start.full, self.lx.fullStart)),
  );
}

/** Takes the parameters on the stack from `base` on. Returns the `this` parameter and the others. */
function takeFunctionTypeParameters<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  base: usize,
): [ParamId, Span<ParamId>] {
  const start = self.f.params.length;
  const items: Lasting<Param[]> = base <= self.s.params.length ? subarray(self.s.params.room, base, self.s.params.length) : [];
  const len = items.length;
  if (items.length !== 0) {
    done2: {
      if (items.length === 1) {
        const only = items[0];
        if (self.f.params.length < self.f.params.capacity()) {
          self.f.params.push(only);
          if (self.s.params.length > 0) self.s.params.pop();
          break done2;
        }
      }
      self.f.params.add(items);
      self.s.params.truncate(base);
    }
  }
  if (self.comments2) {
    const first = start < self.f.params.length ? paramAsNode(self.f.params.room[start], start, self.f) : null;
    if (first !== null && first[1] <= self.lx.maxRelevantNodeStart)
      finishListElements(self, start, len, (file, index) =>
        index < file.params.length ? paramAsNode(file.params.room[index], index, file) : null,
      );
  }
  const list = Span.new<ParamId>(start, len);
  const at = list.start;
  const first = at < self.f.params.length && !list.isEmpty() ? self.f.params.room[at] : null;
  const name = first !== null ? (first.pat < self.f.pats.length ? self.f.pats.room[first.pat] : null) : null;
  if (name !== null && name.kind.kind === PatKindTag.Ident && name.kind.value === KNOWN_this)
    return [list.start, Span.new((list.start + 1) >>> 0, (list.len - 1) >>> 0)];
  return [PARAM_ID_NONE, list];
}

/** Parses a function type's parameters, at the `(`. */
function flowFunctionTypeParameters<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
): [ParamId, Span<ParamId>] {
  expect(self, TokenT.OpenParen);
  const base = self.s.params.length;
  flowFunctionTypeParameterList(self);
  expect(self, TokenT.CloseParen);
  return takeFunctionTypeParameters(self, base);
}

/** Pushes the parameters up to the `)`. */
function flowFunctionTypeParameterList<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  while (isInList(self, TokenT.CloseParen)) {
    flowFunctionTypeParameter(self);
    if (!eat(self, TokenT.Comma)) break;
  }
}

/** `(T)`, `(A, b: B) => C` */
function flowFunctionTypeOrGroup<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  const start = self.lx.start;
  parserParserNext(self);
  const base = self.s.params.length;
  const allowsFunction = !hasContext(self, NO_ANONYMOUS_FUNCTION_TYPE);
  const token = self.lx.token;
  let isFunction: boolean = token === TokenT.CloseParen || token === TokenT.DotDotDot || isAtLabel(self);
  if (!isFunction) {
    const first = parserStart(self);
    const ty = flowType(self);
    const holds =
      allowsFunction &&
      holdsFor(self.lx.token, token => token === TokenT.Comma || (token === TokenT.CloseParen && peek(self) === TokenT.EqualsGreaterThan));
    isFunction = holds;
    if (!isFunction) {
      expect(self, TokenT.CloseParen);
      return ty;
    }
    pushUnnamedParameter(self, first, ty, 0);
    eat(self, TokenT.Comma);
  }
  flowFunctionTypeParameterList(self);
  expect(self, TokenT.CloseParen);
  const params = takeFunctionTypeParameters(self, base);
  return flowFunctionTypeRest(self, start, EMPTY_SPAN, params, start);
}

/** `[A, b: B, +c?: C, ...D, ...]` */
function flowTupleType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  const start = self.lx.start;
  parserParserNext(self);
  const base = self.s.tupleElems.length;
  while (isInList(self, TokenT.CloseBracket)) {
    flowTupleElement(self);
    if (!eat(self, TokenT.Comma)) break;
  }
  expect(self, TokenT.CloseBracket);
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

function flowTupleElement<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  const start = self.lx.start;
  const hasDots = eat(self, TokenT.DotDotDot);
  let name: SemaAtom = ATOM_NONE;
  let optional: boolean = false;
  let ty: TypeNodeId = TYPE_NODE_ID_NONE;
  if (!hasDots) {
    const token = self.lx.token;
    const isVariance = token === TokenT.Plus || token === TokenT.Minus || isAtVarianceKeyword(self);
    if (isVariance) parserParserNext(self);
  }
  if (isAtLabel(self)) {
    const lhs = word(self)[0];
    name = lhs;
    optional = eat(self, TokenT.Question);
    if (optional && hasDots) fail(self);
    expect(self, TokenT.Colon);
  }
  // A bare `...` means there can be more elements.
  if (!(hasDots && atomIsNone(name) && self.lx.token === TokenT.CloseBracket)) ty = flowType(self);
  self.s.tupleElems.push(
    new TupleElem(
      ty,
      /* written */ ty,
      TupleMemberType.Plain,
      name,
      optional,
      /* rest */ hasDots,
      hasDots,
      start,
      /* end */ self.lx.fullStart,
    ),
  );
}

/** True if the token is `readonly` or `writeonly` before a property name, a tuple element name or an indexer. */
function isAtVarianceKeyword<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  if (!(self.lx.token === TokenT.Readonly || isWord(self, letters("writeonly")))) return false;
  const next = peek(self);
  return (
    tIsIdentifierOrKeyword(next) ||
    next === TokenT.String ||
    next === TokenT.Number ||
    next === TokenT.BigInt ||
    next === TokenT.OpenBracket
  );
}

/** Parses the `+` or `-` before a class member's name. The member can't be a method. */
export function flowVariance<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  flowVarianceToken(self);
  const isBeforeMethod = lookAheadParsing(self, p => {
    p.propertyName();
    const token = p.lx.token;
    if (token === TokenT.OpenParen || token === TokenT.LessThan) return true;
    return false;
  });
  if (isBeforeMethod) fail(self);
}

/** Pushes `+`, `-`, `readonly` or `writeonly` on the modifier stack, if the token is one of them. */
function flowVarianceToken<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  switch (self.lx.token) {
    case TokenT.Plus:
      modifierToken(self, FLAGS_OUT);
      return;
    case TokenT.Minus:
      modifierToken(self, FLAGS_IN);
      return;
    case TokenT.Readonly:
      if (isAtVarianceKeyword(self)) {
        modifierToken(self, FLAGS_READONLY);
        return;
      }
      break;
    case TokenT.Identifier:
      if (isAtVarianceKeyword(self)) {
        modifierToken(self, 0);
        return;
      }
      break;
  }
}

/** Parses an object type's members, at the `{`. */
function flowObjectTypeMembers<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  body: Body,
): Span<MemberId> {
  if (isTooDeep(self)) return EMPTY_SPAN;
  const isExact = isDirectlyFollowedBy(self, ch("|"));
  expect(self, TokenT.OpenBrace);
  const base = self.s.members.length;
  // `{||}`
  if (self.lx.token === TokenT.BarBar && isExact) splitToken(self, TokenT.Bar);
  if (isExact) expect(self, TokenT.Bar);
  const saved = enterContext(self, TYPE, 0);
  while (isInList(self, TokenT.CloseBrace) && self.lx.token !== TokenT.Bar) {
    const member = flowObjectTypeMember(self, body);
    self.s.members.push(member);
    const token = self.lx.token;
    if (!(token === TokenT.Comma || token === TokenT.Semicolon)) break;
    parserParserNext(self);
  }
  self.context = saved;
  if (isExact) expect(self, TokenT.Bar);
  expect(self, TokenT.CloseBrace);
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

/** Parses a method, accessor or call property from its type parameters to its return type. */
function flowMethodSignature<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  kind: FnKind,
  flags: Flags,
  name: SemaAtom,
  namePos: u32,
  start: u32,
): FnId {
  const typeParams = typeParameters(self);
  const anchor = self.lx.start;
  const [thisParam, params]: [ParamId, Span<ParamId>] = flowFunctionTypeParameters(self);
  expect(self, TokenT.Colon);
  const ret = flowReturnType(self, 0);
  return fileInAddFn(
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
}

/** Parses a property name in an object type. `@@iterator` is a valid name. */
function flowPropertyName<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, member: Ref<Member>): void {
  if (self.lx.token === TokenT.At && isDirectlyFollowedBy(self, ch("@"))) {
    const start = self.lx.start;
    parserParserNext(self);
    parserParserNext(self);
    const end = self.lx.end;
    identifierName(self);
    const text = start <= end && end <= self.lx.src.length ? cut(self.lx.src, start, end) : NOTHING;
    const next: PropKey = { kind: PropKeyKind.Name, value: atom(self, text) };
    member.value = member.value.withKey(next);
    member.value = member.value.withNamePos(start);
    return;
  }
  if (self.lx.token === TokenT.OpenBracket) {
    fail(self);
    return;
  }
  const [key, nameKind, namePos] = self.propertyName();
  member.value = member.value.withKey(key);
  member.value = member.value.withNamePos(namePos);
  if (nameKind === NameKind.StringLiteral) {
    member.value = member.value.withFlags((member.value.flags | FLAGS_STRING_NAME) >>> 0);
    return;
  }
  if (nameKind === NameKind.NumericLiteral) member.value = member.value.withFlags((member.value.flags | FLAGS_LITERAL_NAME) >>> 0);
}

function flowObjectTypeMember<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, body: Body): Member {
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
  const firstModifier = self.s.modifiers.length;
  const ref = new Ref<Member>(member);
  flowObjectTypeMemberRest(self, body, start, ref);
  member = ref.value;
  const ownModifiers: Lasting<Modifier[]> =
    firstModifier <= self.s.modifiers.length ? subarray(self.s.modifiers.room, firstModifier, self.s.modifiers.length) : [];
  if (fnIdIsSome(member.func) && member.kind !== MemberKind.IndexSignature) {
    let found: boolean = false;
    for (const ownModifier of ownModifiers) {
      const kind = ownModifier.kind;
      let holds: boolean;
      switch (kind.kind) {
        case ModifierKindTag.Keyword: {
          const flag = kind.value;
          if (flag === 0) {
            // A method, accessor or call property can't have a variance.
            const at = ownModifier.pos;
            holds = at < self.lx.src.length && self.lx.src[at] === ch("w");
            break;
          }
          const flag2 = kind.value;
          holds = (flag2 & (FLAGS_IN | FLAGS_OUT | FLAGS_READONLY)) !== 0;
          break;
        }
        case ModifierKindTag.Decorator:
          holds = false;
          break;
      }
      if (holds) {
        found = true;
        break;
      }
    }
    if (found) fail(self);
  }
  const next = takeModifiers(self, firstModifier);
  member = member.withModifiers(next);
  member = member.withLoc(new TextRange(start.full, self.lx.fullStart));
  return member;
}

function flowObjectTypeMemberRest<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  body: Body,
  start: Start,
  member: Ref<Member>,
): void {
  if (eat(self, TokenT.DotDotDot)) {
    member.value = member.value.withFlags((member.value.flags | FLAGS_REST) >>> 0);
    // A bare `...` means there can be more properties.
    const token = self.lx.token;
    if (!(token === TokenT.Comma || token === TokenT.Semicolon || token === TokenT.CloseBrace || token === TokenT.Bar)) {
      const next = flowType(self);
      member.value = member.value.withTy(next);
    }
    return;
  }
  // `static` and `proto` are names before `:` and `?`. Before a method's parameters they're names too, except for
  // `static` in `declare class`.
  const isStatic = self.lx.token === TokenT.Static;
  if (isStatic || isWord(self, letters("proto"))) {
    const peek2 = peek(self);
    const isModifier =
      !(peek2 === TokenT.Colon || peek2 === TokenT.Question) &&
      (peek2 === TokenT.OpenParen || peek2 === TokenT.LessThan ? body === Body.Class && isStatic : true);
    if (isModifier && isStatic) {
      member.value = member.value.withFlags((member.value.flags | FLAGS_STATIC) >>> 0);
      modifierToken(self, FLAGS_STATIC);
    } else if (isModifier) {
      modifierToken(self, 0);
    }
  }
  flowVarianceToken(self);
  const token = self.lx.token;
  if (token === TokenT.OpenBracket) {
    flowBracketedMember(self, start, member);
    return;
  }
  if (token === TokenT.OpenParen || token === TokenT.LessThan) {
    member.value = member.value.withKind(MemberKind.CallSignature);
    const next = flowMethodSignature(self, FnKind.CallSignature, member.value.flags, ATOM_NONE, start.pos, start.pos);
    member.value = member.value.withFunc(next);
    return;
  }
  let fnKind = FnKind.Method;
  const token2 = self.lx.token;
  if (token2 === TokenT.Get || token2 === TokenT.Set) {
    const peek2 = peek(self);
    if (!(peek2 === TokenT.Colon || peek2 === TokenT.Question || peek2 === TokenT.OpenParen || peek2 === TokenT.LessThan)) {
      let lhs: MemberKind;
      let lhs2: FnKind;
      if (self.lx.token === TokenT.Get) {
        lhs = MemberKind.Getter;
        lhs2 = FnKind.Getter;
      } else {
        lhs = MemberKind.Setter;
        lhs2 = FnKind.Setter;
      }
      member.value = member.value.withKind(lhs);
      fnKind = lhs2;
      parserParserNext(self);
    }
  }
  flowPropertyName(self, member);
  if (
    member.value.kind !== MemberKind.Property ||
    holdsFor(self.lx.token, token => token === TokenT.OpenParen || token === TokenT.LessThan)
  ) {
    if (member.value.kind === MemberKind.Property) member.value = member.value.withKind(MemberKind.Method);
    const name = propKeyName(member.value.key) ?? ATOM_NONE;
    const flags = (member.value.flags & ~FLAGS_LITERAL_NAME) >>> 0;
    const next = flowMethodSignature(self, fnKind, flags, name, member.value.namePos, start.pos);
    member.value = member.value.withFunc(next);
    return;
  }
  if (eat(self, TokenT.Question)) member.value = member.value.withFlags((member.value.flags | FLAGS_OPTIONAL) >>> 0);
  expect(self, TokenT.Colon);
  const next = flowType(self);
  member.value = member.value.withTy(next);
}

/** `[[slot]]: T`, `[K]: V`, `[k: K]: V`, `[K in T]: V`, at the `[`. */
function flowBracketedMember<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  member: Ref<Member>,
): void {
  const bracket = self.lx.start;
  parserParserNext(self);
  if (eat(self, TokenT.OpenBracket)) {
    const [name, namePos]: [SemaAtom, u32] = identifierName(self);
    expect(self, TokenT.CloseBracket);
    expect(self, TokenT.CloseBracket);
    member.value = member.value.withKey({ kind: PropKeyKind.Name, value: name });
    member.value = member.value.withNamePos(namePos);
    member.value = member.value.withFlags((member.value.flags | FLAGS_COMPUTED_NAME) >>> 0);
    const token = self.lx.token;
    if (token === TokenT.OpenParen || token === TokenT.LessThan) {
      member.value = member.value.withKind(MemberKind.Method);
      const next = flowMethodSignature(self, FnKind.Method, member.value.flags, name, namePos, start.pos);
      member.value = member.value.withFunc(next);
      return;
    }
    if (eat(self, TokenT.Question)) member.value = member.value.withFlags((member.value.flags | FLAGS_OPTIONAL) >>> 0);
    expect(self, TokenT.Colon);
    const next = flowType(self);
    member.value = member.value.withTy(next);
    return;
  }
  if (tIsIdentifierOrKeyword(self.lx.token) && peek(self) === TokenT.In) {
    const next = flowMappedTypeProperty(self, start.pos);
    member.value = member.value.withTy(next);
    return;
  }
  const base = self.s.params.length;
  flowFunctionTypeParameter(self);
  const start2 = self.f.params.length;
  const items: Lasting<Param[]> = base <= self.s.params.length ? subarray(self.s.params.room, base, self.s.params.length) : [];
  const len = items.length;
  if (items.length !== 0) {
    done2: {
      if (items.length === 1) {
        const only = items[0];
        if (self.f.params.length < self.f.params.capacity()) {
          self.f.params.push(only);
          if (self.s.params.length > 0) self.s.params.pop();
          break done2;
        }
      }
      self.f.params.add(items);
      self.s.params.truncate(base);
    }
  }
  if (self.comments2) {
    const first = start2 < self.f.params.length ? paramAsNode(self.f.params.room[start2], start2, self.f) : null;
    if (first !== null && first[1] <= self.lx.maxRelevantNodeStart)
      finishListElements(self, start2, len, (file, index) =>
        index < file.params.length ? paramAsNode(file.params.room[index], index, file) : null,
      );
  }
  const params = Span.new<ParamId>(start2, len);
  expect(self, TokenT.CloseBracket);
  expect(self, TokenT.Colon);
  const ty = flowType(self);
  member.value = member.value.withKind(MemberKind.IndexSignature);
  member.value = member.value.withTy(ty);
  const next = fileInAddFn(
    self.f,
    new Func(
      FnKind.IndexSignature,
      member.value.flags,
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
  member.value = member.value.withFunc(next);
}

/** `[K in T]: V`, `[K in T]?: V`, at the `K`. `start` is the member's start. */
function flowMappedTypeProperty<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: u32,
): TypeNodeId {
  const [name, pos]: [SemaAtom, u32] = identifierName(self);
  expect(self, TokenT.In);
  const constraint = flowType(self);
  const paramEnd = self.lx.fullStart;
  expect(self, TokenT.CloseBracket);
  let optional = MappedModifier.None;
  let isOptionalWithPlus: boolean = false;
  switch (self.lx.token) {
    case TokenT.Question:
      optional = MappedModifier.Add;
      break;
    case TokenT.Plus:
      parserParserNext(self);
      optional = MappedModifier.Add;
      isOptionalWithPlus = true;
      break;
    case TokenT.Minus:
      parserParserNext(self);
      optional = MappedModifier.Remove;
      break;
  }
  if (optional !== MappedModifier.None) expect(self, TokenT.Question);
  expect(self, TokenT.Colon);
  const ty = flowType(self);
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
    new Mapped(
      param,
      /* nameTy */ TYPE_NODE_ID_NONE,
      ty,
      /* readonly */ MappedModifier.None,
      optional,
      /* isReadonlyWithPlus */ false,
      isOptionalWithPlus,
      /* members */ EMPTY_SPAN,
    ),
  );
  return finishType(self, { kind: TypeNodeKindTag.Mapped, value: mapped }, start);
}

/** `(e: T)`, at the `:`. `open` is the position of the `(`. */
export function flowTypeCast<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  open: u32,
  expr: ExprId,
): ExprId {
  parserParserNext(self);
  const ty = flowType(self);
  expect(self, TokenT.CloseParen);
  return self.finishExpr({ kind: ExprKindTag.As, expr, ty }, open);
}

/**
 * True if the token is a word that starts a Flow declaration but is a plain name in TypeScript: `opaque type`,
 * `component A`, `hook useA`.
 */
export function flowIsAtDeclarationWord<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  if (self.lx.token !== TokenT.Identifier) return false;
  const text = self.lx.text();
  if (isText(text, "opaque")) return peek(self) === TokenT.Type;
  if (isText(text, "component") || isText(text, "hook") || isText(text, "record")) {
    return lookAhead<GENERAL, COMMENTS, boolean>(self, p => {
      parserParserNext(p);
      return isIdentifier(p) && !p.lx.newlineBefore;
    });
  }
  return false;
}

/**
 * Called when `expression`, which starts at `start`, is followed by a token that can't end a statement. Parses a
 * declaration if the expression is one of the words that start one.
 */
export function flowDeclarationAfterExpression<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  expression: ExprId,
): StmtId {
  if (self.lx.token === TokenT.OpenBrace && !self.lx.newlineBefore && flowIsMatchHead(self, expression))
    return flowMatchStatement(self, start, expression);
  const expr = self.f.exprs.length > 0 ? self.f.exprs.room[self.f.exprs.length - 1] : null;
  const word =
    expr !== null && expr.kind.kind === ExprKindTag.Ident && expr.pos === start.pos && expression + 1 === self.f.exprs.length
      ? expr.kind.value
      : ATOM_NONE;
  const base = self.s.modifiers.length;
  const isBeforeWord = flowIsAtDeclarationWord(self);
  const textOf = self.lx.textOf(word);
  let flag: u32;
  let first: u8 | null;
  if (isText(textOf, "async") && isBeforeWord) {
    flag = FLAGS_ASYNC;
    first = null;
  } else if (isText(textOf, "opaque")) {
    flag = 0;
    first = ch("o");
  } else if (isText(textOf, "component")) {
    flag = 0;
    first = ch("c");
  } else if (isText(textOf, "hook")) {
    flag = 0;
    first = ch("h");
  } else if (isText(textOf, "record")) {
    flag = 0;
    first = ch("r");
  } else {
    fail(self);
    return STMT_ID_NONE;
  }
  popExpr(self);
  self.s.modifiers.push(new Modifier({ kind: ModifierKindTag.Keyword, value: flag }, start.pos));
  if (first !== null) return flowDeclarationAfterModifiers(self, start, base, 0, first);
  return flowDeclarationAtWord(self, start, base, FLAGS_ASYNC);
}

/**
 * Parses a declaration whose modifiers, which are on the stack from `base` on, are followed by a word that passes
 * `flowIsAtDeclarationWord`.
 */
export function flowDeclarationAtWord<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  base: usize,
  flags: Flags,
): StmtId {
  if (!flowIsAtDeclarationWord(self)) {
    fail(self);
    return STMT_ID_NONE;
  }
  const all = self.lx.text();
  const first = all.length > 0 ? all[0] : null;
  modifierToken(self, 0);
  return flowDeclarationAfterModifiers(self, start, base, flags, first);
}

/** `first` is the first letter of the declaration word, which is the last modifier. */
function flowDeclarationAfterModifiers<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  base: usize,
  flags: Flags,
  first: u8 | null,
): StmtId {
  const isAmbient = (flags & FLAGS_AMBIENT) !== 0 || hasContext(self, AMBIENT);
  if (first !== null && first === ch("o")) return flowOpaqueType(self, start, base, flags);
  if (first !== null && first === ch("c")) return flowComponent(self, start, base, flags);
  if (first !== null && first === ch("r")) return flowRecord(self, start, base, flags);
  if (isAmbient) return flowDeclareFunctionRest(self, start, base, flags);
  const [name, namePos]: [SemaAtom, u32] = identifier(self);
  const fnFlags = (flags & (FLAGS_EXPORT | FLAGS_DEFAULT | FLAGS_ASYNC)) >>> 0;
  const func = functionRest(self, FnKind.Decl, fnFlags, name, namePos, start.pos);
  const modifiers = takeModifiers(self, base);
  return addStmt(self, { kind: StmtKindTag.Fn, value: func }, start, modifiers);
}

/**
 * Fails if there's a decorator among the modifiers on the stack from `base` on. They precede something that can't
 * have decorators.
 */
export function flowRejectDecorators<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  base: usize,
): void {
  const ownModifiers: Lasting<Modifier[]> =
    base <= self.s.modifiers.length ? subarray(self.s.modifiers.room, base, self.s.modifiers.length) : [];
  if (
    ownModifiers.some(x => {
      return x.kind.kind === ModifierKindTag.Decorator;
    })
  ) {
    fail(self);
  }
}

/**
 * Called when the modifiers on the stack from `base` on, whose flags are `flags`, aren't all JavaScript modifiers.
 * A `declare` before `export` belongs to the `export`, not to what's exported, so its flag is cleared.
 */
export function flowDeclareBeforeExport<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  base: usize,
  flags: Flags,
): void {
  const other = FLAGS_AMBIENT | FLAGS_EXPORT;
  if (
    (flags & other) >>> 0 === other &&
    base < self.s.modifiers.length &&
    equalsModifierKind(self.s.modifiers.room[base].kind, { kind: ModifierKindTag.Keyword, value: FLAGS_AMBIENT })
  ) {
    self.s.modifiers.room[base] = self.s.modifiers.room[base].withKind({ kind: ModifierKindTag.Keyword, value: 0 });
  }
}

/** Parses the name of a declared type, which can't be the name of a built-in type. */
function flowTypeName<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): [SemaAtom, u32] {
  const text = self.lx.text();
  if (
    isText(text, "any") ||
    isText(text, "bigint") ||
    isText(text, "bool") ||
    isText(text, "boolean") ||
    isText(text, "empty") ||
    isText(text, "extends") ||
    isText(text, "false") ||
    isText(text, "interface") ||
    isText(text, "mixed") ||
    isText(text, "null") ||
    isText(text, "number") ||
    isText(text, "static") ||
    isText(text, "string") ||
    isText(text, "symbol") ||
    isText(text, "true") ||
    isText(text, "typeof") ||
    isText(text, "void")
  )
    fail(self);
  return identifier(self);
}

/** `type A<T> = B`, at `type`. */
export function flowTypeAlias<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  base: usize,
  flags: Flags,
): StmtId {
  parserParserNext(self);
  const [name, namePos]: [SemaAtom, u32] = flowTypeName(self);
  const typeParams = typeParameters(self);
  expect(self, TokenT.Equals);
  const ty = flowType(self);
  semicolon(self);
  return addAlias(self, start, base, flags, [name, namePos], typeParams, ty);
}

function addAlias<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  base: usize,
  flags: Flags,
  given: [SemaAtom, u32],
  typeParams: Span<TypeParamId>,
  ty: TypeNodeId,
): StmtId {
  const [name, namePos] = given;
  const alias = fileInAddAlias(self.f, new Alias(name, namePos, (flags | ambient(self)) >>> 0, typeParams, ty, STMT_ID_NONE));
  const modifiers = takeModifiers(self, base);
  const statement = addStmt(self, { kind: StmtKindTag.TypeAlias, value: alias }, start, modifiers);
  self.f.aliases.room[alias] = self.f.aliases.room[alias].withStmt(statement);
  return statement;
}

function addInterface<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  base: usize,
  interface_: Interface,
): StmtId {
  const interface2 = fileInAddInterface(self.f, interface_);
  const modifiers = takeModifiers(self, base);
  const statement = addStmt(self, { kind: StmtKindTag.Interface, value: interface2 }, start, modifiers);
  self.f.interfaces.room[interface2] = self.f.interfaces.room[interface2].withStmt(statement);
  return statement;
}

/** `opaque type A<T>: B = C`, at `type`. */
function flowOpaqueType<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  base: usize,
  flags: Flags,
): StmtId {
  expect(self, TokenT.Type);
  const [name, namePos]: [SemaAtom, u32] = identifier(self);
  const typeParams = typeParameters(self);
  const bounds = self.s.ids.length;
  if (eat(self, TokenT.Super)) {
    const saved = enterContext(self, TYPE, 0);
    const lower = flowUnionType(self);
    self.context = saved;
    self.s.ids.push(lower);
  }
  if (eat(self, TokenT.Extends) || (self.s.ids.length === bounds && eat(self, TokenT.Colon))) {
    const upper = flowType(self);
    self.s.ids.push(upper);
  }
  const extends_ = takeIds<GENERAL, COMMENTS, TypeNodeId>(self, bounds);
  const eat2 = eat(self, TokenT.Equals);
  let otherHeritage: IdList<TypeNodeId>;
  if (eat2) {
    const ty = flowType(self);
    otherHeritage = fileInList(self.f, [ty]);
  } else {
    otherHeritage = EMPTY_ID_LIST;
  }
  semicolon(self);
  const interface_ = new Interface(
    name,
    namePos,
    (flags | ambient(self)) >>> 0,
    typeParams,
    extends_,
    otherHeritage,
    /* members */ EMPTY_SPAN,
    STMT_ID_NONE,
  );
  return addInterface(self, start, base, interface_);
}

/** `interface A<T> extends B { }`, at `interface`. */
export function flowInterface<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  base: usize,
  flags: Flags,
): StmtId {
  parserParserNext(self);
  const [name, namePos]: [SemaAtom, u32] = identifier(self);
  const typeParams = typeParameters(self);
  const extends_ = eat(self, TokenT.Extends) ? flowHeritage(self) : EMPTY_ID_LIST;
  const members = flowObjectTypeMembers(self, Body.Interface);
  const interface_ = new Interface(
    name,
    namePos,
    (flags | ambient(self)) >>> 0,
    typeParams,
    extends_,
    /* otherHeritage */ EMPTY_ID_LIST,
    members,
    STMT_ID_NONE,
  );
  return addInterface(self, start, base, interface_);
}

/** `declare class A<T> extends B<T> mixins C implements D { }`, at `class`. */
export function flowDeclareClass<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  base: usize,
  flags: Flags,
): StmtId {
  flowRejectDecorators(self, base);
  if ((flags & FLAGS_ABSTRACT) !== 0) fail(self);
  parserParserNext(self);
  const [name, namePos]: [SemaAtom, u32] = identifier(self);
  const typeParams = typeParameters(self);
  const extendsArgs = EMPTY_ID_LIST;
  let extends_: ExprId = EXPR_ID_NONE;
  let extendsArgs2 = extendsArgs;
  if (eat(self, TokenT.Extends)) {
    const first = self.lx.start;
    for (;;) {
      const [name, namePos, end]: [SemaAtom, u32, u32] = word(self);
      const kind: ExprKind = exprIdIsNone(extends_)
        ? { kind: ExprKindTag.Ident, value: name }
        : fileInDot(self.f, [extends_, Chain.No], [name, namePos], end);
      extends_ = self.addExpr(kind, first, end);
      if (!eat(self, TokenT.Dot)) break;
    }
    if (self.lx.token === TokenT.LessThan) extendsArgs2 = flowTypeArguments(self);
  }
  let otherImplements = EMPTY_ID_LIST;
  if (isWord(self, letters("mixins"))) {
    parserParserNext(self);
    otherImplements = flowHeritage(self);
  }
  const implements_ = eat(self, TokenT.Implements) ? flowHeritage(self) : EMPTY_ID_LIST;
  const members = flowObjectTypeMembers(self, Body.Class);
  const modifiers = takeModifiers(self, base);
  const class_ = fileInAddClass(
    self.f,
    new Class(
      name,
      namePos,
      (FLAGS_AMBIENT | (flags & (FLAGS_EXPORT | FLAGS_DEFAULT))) >>> 0,
      typeParams,
      extends_,
      extendsArgs2,
      /* otherExtends */ EMPTY_ID_LIST,
      implements_,
      otherImplements,
      members,
      start.pos,
      start.pos,
      modifiers,
    ),
  );
  return addStmt(self, { kind: StmtKindTag.Class, value: class_ }, start, modifiers);
}

/** `declare function f<T>(A, b: B): C %checks(e);`, at `function`. */
export function flowDeclareFunction<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  base: usize,
  flags: Flags,
): StmtId {
  "use inline";
  parserParserNext(self);
  return flowDeclareFunctionRest(self, start, base, flags);
}

/** Parses a `declare function` or `declare hook`, from its name on. */
function flowDeclareFunctionRest<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  base: usize,
  flags: Flags,
): StmtId {
  const [name, namePos]: [SemaAtom, u32] = identifier(self);
  const typeParams = typeParameters(self);
  const anchor = self.lx.start;
  const saved = enterContext(self, TYPE, 0);
  const [thisParam, params]: [ParamId, Span<ParamId>] = flowFunctionTypeParameters(self);
  self.context = saved;
  expect(self, TokenT.Colon);
  const ret = flowReturnTypeAndPredicate(self, 0);
  semicolon(self);
  const func = fileInAddFn(
    self.f,
    new Func(
      FnKind.Decl,
      (FLAGS_AMBIENT | (flags & (FLAGS_EXPORT | FLAGS_DEFAULT))) >>> 0,
      name,
      namePos,
      typeParams,
      params,
      thisParam,
      ret,
      { kind: FnBodyKind.None },
      anchor,
      start.pos,
      start.pos,
      /* isStrict */ false,
      /* isStrictBySyntax */ false,
    ),
  );
  const modifiers = takeModifiers(self, base);
  return addStmt(self, { kind: StmtKindTag.Fn, value: func }, start, modifiers);
}

/** `declare module.exports: T;`, at `module`. */
export function flowDeclareModuleExports<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  base: usize,
): StmtId {
  const namePos = self.lx.start;
  parserParserNext(self);
  expect(self, TokenT.Dot);
  if (!isWord(self, letters("exports"))) fail(self);
  parserParserNext(self);
  expect(self, TokenT.Colon);
  const ty = flowType(self);
  semicolon(self);
  const name = atom(self, letters("module.exports"));
  return addAlias(self, start, base, FLAGS_AMBIENT, [name, namePos], EMPTY_SPAN, ty);
}

/** `declare export default T;`, at the `default`. `export` isn't among the modifiers yet. */
export function flowDeclareExportDefaultType<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  base: usize,
  export_: u32,
): StmtId {
  self.s.modifiers.push(new Modifier({ kind: ModifierKindTag.Keyword, value: FLAGS_EXPORT }, export_));
  flowDeclareBeforeExport(self, base, FLAGS_AMBIENT | FLAGS_EXPORT);
  const name = KNOWN_default;
  const name2 = self.lx.start;
  modifierToken(self, FLAGS_DEFAULT);
  const ty = flowType(self);
  semicolon(self);
  const flags = FLAGS_AMBIENT | FLAGS_EXPORT | FLAGS_DEFAULT;
  return addAlias(self, start, base, flags, [name, name2], EMPTY_SPAN, ty);
}

/** `enum A of string { B = "b", ... }`, at `enum`. */
export function flowEnum<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  base: usize,
  flags: Flags,
): StmtId {
  parserParserNext(self);
  const [name, namePos]: [SemaAtom, u32] = identifier(self);
  if (eat(self, TokenT.Of)) identifierName(self);
  expect(self, TokenT.OpenBrace);
  const members = self.s.enumMembers.length;
  while (isInList(self, TokenT.CloseBrace)) {
    const member = parserStart(self);
    let name: SemaAtom = ATOM_NONE;
    let init: ExprId = EXPR_ID_NONE;
    if (!eat(self, TokenT.DotDotDot)) {
      const lhs = identifierName(self)[0];
      name = lhs;
      init = optionalInitializer(self);
    }
    self.s.enumMembers.push(
      new EnumMember(
        name,
        NameKind.Identifier,
        /* computedName */ EXPR_ID_NONE,
        init,
        member.pos,
        /* loc */ new TextRange(member.full, self.lx.fullStart),
      ),
    );
    if (!eat(self, TokenT.Comma)) break;
  }
  expect(self, TokenT.CloseBrace);
  const start2 = self.f.enumMembers.length;
  const items: Lasting<EnumMember[]> =
    members <= self.s.enumMembers.length ? subarray(self.s.enumMembers.room, members, self.s.enumMembers.length) : [];
  const len = items.length;
  if (items.length !== 0) {
    done2: {
      if (items.length === 1) {
        const only = items[0];
        if (self.f.enumMembers.length < self.f.enumMembers.capacity()) {
          self.f.enumMembers.push(only);
          if (self.s.enumMembers.length > 0) self.s.enumMembers.pop();
          break done2;
        }
      }
      self.f.enumMembers.add(items);
      self.s.enumMembers.truncate(members);
    }
  }
  if (self.comments2) {
    const first = start2 < self.f.enumMembers.length ? enumMemberAsNode(self.f.enumMembers.room[start2], start2, self.f) : null;
    if (first !== null && first[1] <= self.lx.maxRelevantNodeStart)
      finishListElements(self, start2, len, (file, index) =>
        index < file.enumMembers.length ? enumMemberAsNode(file.enumMembers.room[index], index, file) : null,
      );
  }
  const members2 = Span.new<EnumMemberId>(start2, len);
  const declaration = fileInAddEnum(
    self.f,
    new Enum(name, namePos, (ambient(self) | (flags & FLAGS_EXPORT)) >>> 0, members2, STMT_ID_NONE),
  );
  const modifiers = takeModifiers(self, base);
  const statement = addStmt(self, { kind: StmtKindTag.Enum, value: declaration }, start, modifiers);
  self.f.enums.room[declaration] = self.f.enums.room[declaration].withStmt(statement);
  return statement;
}

/** `component A<T>(a: B, 'c' as d: E = 1, ...f: G) renders H { }`, at the name. */
function flowComponent<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  base: usize,
  flags: Flags,
): StmtId {
  const isAmbient = (flags & FLAGS_AMBIENT) !== 0 || hasContext(self, AMBIENT);
  const [name, namePos]: [SemaAtom, u32] = identifier(self);
  const typeParams = typeParameters(self);
  const anchor = self.lx.start;
  const params = isAmbient ? flowComponentTypeParameters(self) : flowComponentParameters(self);
  const ret = isWord(self, letters("renders")) ? flowRendersType(self, true) : TYPE_NODE_ID_NONE;
  const context = (flags & FLAGS_ASYNC) !== 0 ? AWAIT : 0;
  // In an ambient context, such as a `.js.flow` file, it has no body either.
  let body: FnBody;
  let open: u32;
  if (self.lx.token === TokenT.OpenBrace && !isAmbient) {
    const block = functionBlock(self, context, Prologue.Directives);
    body = block[0];
    open = block[1];
  } else {
    semicolon(self);
    body = { kind: FnBodyKind.None };
    open = 0;
  }
  const retainedFlags = FLAGS_AMBIENT | FLAGS_EXPORT | FLAGS_DEFAULT | FLAGS_ASYNC;
  const isStrict = isStrictBody(self, body);
  const func = fileInAddFn(
    self.f,
    new Func(
      FnKind.Decl,
      (flags & retainedFlags) >>> 0,
      name,
      namePos,
      typeParams,
      params,
      /* thisParam */ PARAM_ID_NONE,
      ret,
      body,
      anchor,
      start.pos,
      start.pos,
      isStrict,
      isStrict,
    ),
  );
  if (body.kind === FnBodyKind.Block) self.f.bodyStarts.push([func, open]);
  const modifiers = takeModifiers(self, base);
  return addStmt(self, { kind: StmtKindTag.Fn, value: func }, start, modifiers);
}

/** Parses the parameters of a component with a body, at the `(`. */
function flowComponentParameters<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): Span<ParamId> {
  expect(self, TokenT.OpenParen);
  const base = self.s.params.length;
  while (isInList(self, TokenT.CloseParen)) {
    const start = parserStart(self);
    let flags: Flags = 0;
    if (eat(self, TokenT.DotDotDot)) {
      flags = (flags | FLAGS_REST) >>> 0;
    } else if (self.lx.token === TokenT.String || peek(self) === TokenT.As) {
      // The name that callers use for it.
      parserParserNext(self);
      expect(self, TokenT.As);
    }
    const pat = identifierOrPattern(self);
    if (eat(self, TokenT.Question)) flags = (flags | FLAGS_OPTIONAL) >>> 0;
    const ty = typeAnnotation(self);
    const default_ = optionalInitializer(self);
    self.s.params.push(new Param(pat, ty, default_, flags, start.pos, /* loc */ new TextRange(start.full, self.lx.fullStart)));
    if (!eat(self, TokenT.Comma)) break;
  }
  expect(self, TokenT.CloseParen);
  const start = self.f.params.length;
  const items: Lasting<Param[]> = base <= self.s.params.length ? subarray(self.s.params.room, base, self.s.params.length) : [];
  const len = items.length;
  if (items.length !== 0) {
    done2: {
      if (items.length === 1) {
        const only = items[0];
        if (self.f.params.length < self.f.params.capacity()) {
          self.f.params.push(only);
          if (self.s.params.length > 0) self.s.params.pop();
          break done2;
        }
      }
      self.f.params.add(items);
      self.s.params.truncate(base);
    }
  }
  if (self.comments2) {
    const first = start < self.f.params.length ? paramAsNode(self.f.params.room[start], start, self.f) : null;
    if (first !== null && first[1] <= self.lx.maxRelevantNodeStart)
      finishListElements(self, start, len, (file, index) =>
        index < file.params.length ? paramAsNode(file.params.room[index], index, file) : null,
      );
  }
  return Span.new(start, len);
}

/**
 * Parses the parameters of a component type or a `declare component`, at the `(`: `a: A`, `'b'?: B`, `...C`,
 * `...c: C`.
 */
function flowComponentTypeParameters<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): Span<ParamId> {
  expect(self, TokenT.OpenParen);
  const base = self.s.params.length;
  const saved = enterContext(self, TYPE, 0);
  while (isInList(self, TokenT.CloseParen)) {
    if (self.lx.token !== TokenT.String) {
      flowFunctionTypeParameter(self);
    } else {
      const start = parserStart(self);
      parserParserNext(self);
      const flags = eat(self, TokenT.Question) ? FLAGS_OPTIONAL : 0;
      expect(self, TokenT.Colon);
      const ty = flowType(self);
      pushUnnamedParameter(self, start, ty, flags);
    }
    if (!eat(self, TokenT.Comma)) break;
  }
  self.context = saved;
  expect(self, TokenT.CloseParen);
  const start = self.f.params.length;
  const items: Lasting<Param[]> = base <= self.s.params.length ? subarray(self.s.params.room, base, self.s.params.length) : [];
  const len = items.length;
  if (items.length !== 0) {
    done2: {
      if (items.length === 1) {
        const only = items[0];
        if (self.f.params.length < self.f.params.capacity()) {
          self.f.params.push(only);
          if (self.s.params.length > 0) self.s.params.pop();
          break done2;
        }
      }
      self.f.params.add(items);
      self.s.params.truncate(base);
    }
  }
  if (self.comments2) {
    const first = start < self.f.params.length ? paramAsNode(self.f.params.room[start], start, self.f) : null;
    if (first !== null && first[1] <= self.lx.maxRelevantNodeStart)
      finishListElements(self, start, len, (file, index) =>
        index < file.params.length ? paramAsNode(file.params.room[index], index, file) : null,
      );
  }
  return Span.new(start, len);
}

/** `component<T>(a: A, ...B) renders C` */
function flowComponentType<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): TypeNodeId {
  const start = self.lx.start;
  parserParserNext(self);
  const typeParams = typeParameters(self);
  const anchor = self.lx.start;
  const params = flowComponentTypeParameters(self);
  const ret = isWord(self, letters("renders")) ? flowRendersType(self, false) : TYPE_NODE_ID_NONE;
  const func = fileInAddFn(
    self.f,
    new Func(
      FnKind.FunctionType,
      /* flags */ 0,
      /* name */ ATOM_NONE,
      /* namePos */ start,
      typeParams,
      params,
      /* thisParam */ PARAM_ID_NONE,
      ret,
      { kind: FnBodyKind.None },
      anchor,
      start,
      start,
      /* isStrict */ false,
      /* isStrictBySyntax */ false,
    ),
  );
  return finishType(self, { kind: TypeNodeKindTag.Fn, value: func }, start);
}

/** True if `e`, which was just parsed, is `match (a)` or `match (a, b)`. */
function flowIsMatchHead<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, e: ExprId): boolean {
  const expr = e < self.f.exprs.length ? self.f.exprs.room[e] : null;
  if (!(expr !== null && expr.kind.kind === ExprKindTag.Call)) return false;
  const call = expr.kind.value;
  if (call >= self.f.calls.length) return false;
  const call2 = self.f.calls.room[call];
  let holds: boolean = call2.chain === Chain.No && listAtIsEmpty(call2.typeArgs) && !call2.args.isEmpty();
  if (holds) {
    const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, call2.args.len]);
    const from = ref.value[0];
    const end = ref.value[1];
    holds = !anyFrom(from, end, i => {
      const argument = fileInIdAt2(self.f, call2.args, i);
      const exprKind = argument < self.f.exprs.length ? self.f.exprs.room[argument].kind : null;
      return exprKind !== null && exprKind.kind === ExprKindTag.Spread;
    });
  }
  let holds2 = holds;
  if (holds2) {
    const at = call2.callee;
    if (at < self.f.exprs.length) {
      const it = self.f.exprs.room[at];
      const kind = it.kind;
      holds2 = kind.kind === ExprKindTag.Ident && (it.end - it.pos) >>> 0 === 5 && isText(self.lx.textOf(kind.value), "match");
    } else {
      holds2 = false;
    }
  }
  return holds2 && !self.isParenthesized(e);
}

/**
 * At a `{` after `expression`, which starts at `start`. Returns the match expression or record expression that the
 * two form, or `null` if the `{` isn't part of the expression.
 */
export function flowBracesAfterExpression<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: u32,
  expression: ExprId,
): ExprId | null {
  if (self.lx.newlineBefore || hasContext(self, NO_RECORD)) return null;
  if (flowIsMatchHead(self, expression)) {
    // At the start of a statement it's a match statement.
    if (start === self.flowStatementStart) return null;
    return flowMatchExpression(self, start, expression);
  }
  if (self.isParenthesized(expression)) return null;
  const typeArgs = EMPTY_ID_LIST;
  let constructor_: ExprId = expression;
  let typeArgs2: IdList<TypeNodeId> = typeArgs;
  done: {
    if (expression + 1 === self.f.exprs.length) {
      const expr = self.f.exprs.length > 0 ? self.f.exprs.room[self.f.exprs.length - 1] : null;
      if (expr !== null && expr.kind.kind === ExprKindTag.Instantiation) {
        const { expr: expr2, typeArgs: instantiationArgs } = expr.kind;
        const exprKind = expr2 < self.f.exprs.length ? self.f.exprs.room[expr2].kind : null;
        if (exprKind !== null && exprKind.kind === ExprKindTag.Ident) {
          const name = exprKind.value;
          const all = self.lx.textOf(name);
          if (all.length === 0 || isAsciiLower(all[0])) return null;
        } else if (
          exprKind !== null &&
          ((exprKind.kind === ExprKindTag.Dot && exprKind.chain === Chain.No) ||
            (exprKind.kind === ExprKindTag.Index && exprKind.chain === Chain.No))
        ) {
        } else {
          return null;
        }
        popExpr(self);
        const next = fileInListAt_GrowableTypeNodeId(self.f, instantiationArgs);
        constructor_ = expr2;
        typeArgs2 = next;
        break done;
      }
    }
    const exprKind = expression < self.f.exprs.length ? self.f.exprs.room[expression].kind : null;
    if (exprKind !== null && exprKind.kind === ExprKindTag.Ident) {
      const name = exprKind.value;
      const all = self.lx.textOf(name);
      if (all.length === 0 || isAsciiLower(all[0])) return null;
    } else if (
      exprKind !== null &&
      ((exprKind.kind === ExprKindTag.Dot && exprKind.chain === Chain.No) ||
        (exprKind.kind === ExprKindTag.Index && exprKind.chain === Chain.No))
    ) {
    } else {
      return null;
    }
  }
  const properties = self.objectLiteral();
  return flowExpressionWithBraces(self, start, constructor_, typeArgs2, properties);
}

/** `head { }` */
function flowExpressionWithBraces<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: u32,
  head: ExprId,
  typeArgs: IdList<TypeNodeId>,
  braces: ExprId,
): ExprId {
  const base = self.s.ids.length;
  self.s.ids.push(braces);
  const args = takeIds<GENERAL, COMMENTS, ExprId>(self, base);
  const typeArgs2 = fileInStoreList(self.f, typeArgs);
  const call = fileInAddCall(self.f, new Call(/* callee */ head, args, typeArgs2, /* closePos */ 0xffffffff, Chain.No, /* isPure */ false));
  return self.finishExpr({ kind: ExprKindTag.New, value: call }, start);
}

/**
 * `match (a, b)` means `match ((a, b))`. Rewrites `head`, which was just parsed, so that its argument is a single
 * expression.
 */
function flowMatchHead<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, head: ExprId): ExprId {
  const expr = self.f.exprs.length > 0 ? self.f.exprs.room[self.f.exprs.length - 1] : null;
  if (!(expr !== null && expr.kind.kind === ExprKindTag.Call)) return head;
  const call = expr.kind.value;
  const { pos, end } = expr;
  const args = call < self.f.calls.length ? self.f.calls.room[call].args : EMPTY_ID_LIST;
  if (args.len < 2 || head + 1 !== self.f.exprs.length) return head;
  popExpr(self);
  let left: ExprId = fileInIdAt2(self.f, args, 0);
  const start = left < self.f.exprs.length ? self.f.exprs.room[left].pos : pos;
  const argsEnd = args.len;
  for (let i = 1; i < argsEnd; i++) {
    const right = fileInIdAt2(self.f, args, i);
    const end2 = right < self.f.exprs.length ? self.f.exprs.room[right].end : end;
    left = self.addExpr({ kind: ExprKindTag.Binary, op: BinOp.Comma, left, right }, start, end2);
  }
  const base = self.s.ids.length;
  self.s.ids.push(left);
  const argument = takeIds<GENERAL, COMMENTS, ExprId>(self, base);
  if (call < self.f.calls.length) self.f.calls.room[call] = self.f.calls.room[call].withArgs(argument);
  return self.addExpr({ kind: ExprKindTag.Call, value: call }, pos, end);
}

/** `match (a) { b => c, d if (e) => f }`, at the `{`. `head` is the `match (a)`. */
function flowMatchExpression<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: u32,
  head: ExprId,
): ExprId {
  if (isTooDeep(self)) return EXPR_ID_NONE;
  const head2 = flowMatchHead(self, head);
  const open = self.lx.start;
  parserParserNext(self);
  const saved = enterContext(self, 0, DISALLOW_IN | DECORATOR | NO_RECORD);
  const base = self.s.props.length;
  while (isInList(self, TokenT.CloseBrace)) {
    const pos = self.lx.start;
    const pattern = flowMatchPatternAndGuard(self);
    expect(self, TokenT.EqualsGreaterThan);
    const value = self.assignmentExpression();
    self.s.props.push(
      new Prop(
        PropKind.Init,
        { kind: PropKeyKind.Computed, value: pattern },
        NameKind.Identifier,
        value,
        pos,
        /* start */ pos,
        /* end */ self.lx.fullStart,
        /* postfixToken */ 0,
      ),
    );
    if (!eat(self, TokenT.Comma)) break;
  }
  self.context = saved;
  expect(self, TokenT.CloseBrace);
  const start2 = self.f.props.length;
  const items: Lasting<Prop[]> = base <= self.s.props.length ? subarray(self.s.props.room, base, self.s.props.length) : [];
  const len = items.length;
  if (items.length !== 0) {
    done2: {
      if (items.length === 1) {
        const only = items[0];
        if (self.f.props.length < self.f.props.capacity()) {
          self.f.props.push(only);
          if (self.s.props.length > 0) self.s.props.pop();
          break done2;
        }
      }
      self.f.props.add(items);
      self.s.props.truncate(base);
    }
  }
  if (self.comments2) {
    const first = start2 < self.f.props.length ? propAsNode(self.f.props.room[start2], start2, self.f) : null;
    if (first !== null && first[1] <= self.lx.maxRelevantNodeStart)
      finishListElements(self, start2, len, (file, index) =>
        index < file.props.length ? propAsNode(file.props.room[index], index, file) : null,
      );
  }
  const cases = Span.new<PropId>(start2, len);
  const cases2 = self.finishExpr({ kind: ExprKindTag.Object, value: cases }, open);
  return flowExpressionWithBraces(self, start, head2, EMPTY_ID_LIST, cases2);
}

/** `match (a) { b => { } c if (d) => { } }`, at the `{`. `head` is the `match (a)`. */
function flowMatchStatement<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  head: ExprId,
): StmtId {
  const head2 = flowMatchHead(self, head);
  parserParserNext(self);
  const base = self.s.cases.length;
  while (isInList(self, TokenT.CloseBrace)) {
    const pos = self.lx.start;
    const test = flowMatchPatternAndGuard(self);
    expect(self, TokenT.EqualsGreaterThan);
    if (self.lx.token !== TokenT.OpenBrace) {
      fail(self);
      break;
    }
    const ids = self.s.ids.length;
    const block = parserBlock(self);
    self.s.ids.push(block);
    const body = takeIds<GENERAL, COMMENTS, StmtId>(self, ids);
    self.s.cases.push(new Case(test, body, pos, /* end */ self.lx.fullStart));
    eat(self, TokenT.Comma);
  }
  expect(self, TokenT.CloseBrace);
  const start2 = self.f.cases.length;
  const items: Lasting<Case[]> = base <= self.s.cases.length ? subarray(self.s.cases.room, base, self.s.cases.length) : [];
  const len = items.length;
  if (items.length !== 0) {
    done2: {
      if (items.length === 1) {
        const only = items[0];
        if (self.f.cases.length < self.f.cases.capacity()) {
          self.f.cases.push(only);
          if (self.s.cases.length > 0) self.s.cases.pop();
          break done2;
        }
      }
      self.f.cases.add(items);
      self.s.cases.truncate(base);
    }
  }
  if (self.comments2) {
    const first = start2 < self.f.cases.length ? caseAsNode(self.f.cases.room[start2], start2, self.f) : null;
    if (first !== null && first[1] <= self.lx.maxRelevantNodeStart)
      finishListElements(self, start2, len, (file, index) =>
        index < file.cases.length ? caseAsNode(file.cases.room[index], index, file) : null,
      );
  }
  const cases = Span.new<CaseId>(start2, len);
  return addStmt(self, { kind: StmtKindTag.Switch, expr: head2, cases }, start, EMPTY_SPAN);
}

/** `pattern`, `pattern if (guard)` */
function flowMatchPatternAndGuard<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): ExprId {
  const start = self.lx.start;
  const left = flowMatchPattern(self);
  if (!eat(self, TokenT.If)) return left;
  expect(self, TokenT.OpenParen);
  const right = self.expressionAllowingIn();
  expect(self, TokenT.CloseParen);
  return self.finishExpr({ kind: ExprKindTag.Binary, op: BinOp.And, left, right }, start);
}

/** `a`, `a | b`, `| a | b`, `a as b`, `a | b as const c` */
function flowMatchPattern<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): ExprId {
  if (isTooDeep(self)) return EXPR_ID_NONE;
  const start = self.lx.start;
  eat(self, TokenT.Bar);
  let left: ExprId = flowMatchSubpattern(self);
  while (eat(self, TokenT.Bar)) {
    const right = flowMatchSubpattern(self);
    left = self.finishExpr({ kind: ExprKindTag.Binary, op: BinOp.BitOr, left, right }, start);
  }
  if (eat(self, TokenT.As)) {
    const token = self.lx.token;
    const right = token === TokenT.Const || token === TokenT.Var || token === TokenT.Let ? flowMatchBinding(self) : flowMatchName(self);
    left = self.finishExpr({ kind: ExprKindTag.Binary, op: BinOp.In, left, right }, start);
  }
  return left;
}

/** Parses a name that a pattern binds or starts with. */
function flowMatchName<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): ExprId {
  const end = self.lx.end;
  const [name, pos]: [SemaAtom, u32] = identifier(self);
  return self.addExpr({ kind: ExprKindTag.Ident, value: name }, pos, end);
}

/** `const a`, at the keyword. */
function flowMatchBinding<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): ExprId {
  const start = self.lx.start;
  parserParserNext(self);
  const operand = flowMatchName(self);
  return self.finishExpr({ kind: ExprKindTag.Unary, op: UnOp.Void, operand }, start);
}

/** `...`, `...const a`, at the `...`. Returns what follows the dots. */
function flowMatchRest<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): ExprId {
  parserParserNext(self);
  const token = self.lx.token;
  if (token === TokenT.Const || token === TokenT.Var || token === TokenT.Let) return flowMatchBinding(self);
  const end = self.lx.fullStart;
  return self.addExpr({ kind: ExprKindTag.Missing }, end, end);
}

function flowMatchSubpattern<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): ExprId {
  const start = self.lx.start;
  switch (self.lx.token) {
    case TokenT.Null:
    case TokenT.True:
    case TokenT.False:
    case TokenT.Number:
    case TokenT.BigInt:
    case TokenT.String:
      return self.primaryExpression();
    case TokenT.Plus:
    case TokenT.Minus: {
      const op = (self.lx.token as TokenT) === TokenT.Plus ? UnOp.Plus : UnOp.Minus;
      parserParserNext(self);
      const token = self.lx.token as TokenT;
      if (!(token === TokenT.Number || token === TokenT.BigInt)) {
        fail(self);
        return EXPR_ID_NONE;
      }
      const operand = self.primaryExpression();
      return self.finishExpr({ kind: ExprKindTag.Unary, op, operand }, start);
    }
    case TokenT.Const:
    case TokenT.Var:
    case TokenT.Let:
      return flowMatchBinding(self);
    case TokenT.OpenParen: {
      parserParserNext(self);
      const pattern = flowMatchPattern(self);
      expect(self, TokenT.CloseParen);
      return pattern;
    }
    case TokenT.OpenBrace:
      return flowMatchObjectPattern(self);
    case TokenT.OpenBracket: {
      parserParserNext(self);
      const base = self.s.ids.length;
      while (isInList(self, TokenT.CloseBracket)) {
        if ((self.lx.token as TokenT) === TokenT.DotDotDot) {
          const dots = self.lx.start;
          const rest = flowMatchRest(self);
          const rest2 = self.finishExpr({ kind: ExprKindTag.Spread, value: rest }, dots);
          self.s.ids.push(rest2);
          break;
        }
        const element = flowMatchPattern(self);
        self.s.ids.push(element);
        if (!eat(self, TokenT.Comma)) break;
      }
      expect(self, TokenT.CloseBracket);
      const elements = takeIds<GENERAL, COMMENTS, ExprId>(self, base);
      return self.finishExpr({ kind: ExprKindTag.Array, value: elements }, start);
    }
    default: {
      let pattern: ExprId = flowMatchName(self);
      for (;;) {
        const obj = pattern;
        if (eat(self, TokenT.Dot)) {
          const name = identifierName(self);
          pattern = self.finishDot([obj, Chain.No], name, start);
        } else if (eat(self, TokenT.OpenBracket)) {
          const token = self.lx.token as TokenT;
          if (!(token === TokenT.Number || token === TokenT.BigInt || token === TokenT.String)) {
            fail(self);
            return EXPR_ID_NONE;
          }
          const index = self.primaryExpression();
          expect(self, TokenT.CloseBracket);
          pattern = self.finishExpr({ kind: ExprKindTag.Index, obj, index, chain: Chain.No }, start);
        } else {
          break;
        }
      }
      if ((self.lx.token as TokenT) !== TokenT.OpenBrace) return pattern;
      const properties = flowMatchObjectPattern(self);
      return flowExpressionWithBraces(self, start, pattern, EMPTY_ID_LIST, properties);
    }
  }
}

/** `{ a: b, const c, ...const d }`, at the `{`. */
function flowMatchObjectPattern<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): ExprId {
  const open = self.lx.start;
  parserParserNext(self);
  const base = self.s.props.length;
  while (isInList(self, TokenT.CloseBrace)) {
    const pos = self.lx.start;
    let prop: Prop = new Prop(
      PropKind.Init,
      { kind: PropKeyKind.None },
      NameKind.Identifier,
      /* value */ EXPR_ID_NONE,
      pos,
      /* start */ pos,
      /* end */ 0,
      /* postfixToken */ 0,
    );
    switch (self.lx.token) {
      case TokenT.DotDotDot: {
        prop = prop.withKind(PropKind.Spread);
        const next = flowMatchRest(self);
        prop = prop.withValue(next);
        break;
      }
      case TokenT.Const:
      case TokenT.Var:
      case TokenT.Let: {
        const next = flowMatchBinding(self);
        prop = prop.withValue(next);
        break;
      }
      case TokenT.OpenBracket:
      case TokenT.PrivateIdentifier:
        fail(self);
        break;
      default: {
        const [lhs, propertyNameLhs] = self.propertyName();
        prop = prop.withKey(lhs);
        prop = prop.withNameKind(propertyNameLhs);
        expect(self, TokenT.Colon);
        const next = flowMatchPattern(self);
        prop = prop.withValue(next);
      }
    }
    prop = prop.withEnd(self.lx.fullStart);
    self.s.props.push(prop);
    if (prop.kind === PropKind.Spread || !eat(self, TokenT.Comma)) break;
  }
  expect(self, TokenT.CloseBrace);
  const start = self.f.props.length;
  const items: Lasting<Prop[]> = base <= self.s.props.length ? subarray(self.s.props.room, base, self.s.props.length) : [];
  const len = items.length;
  if (items.length !== 0) {
    done2: {
      if (items.length === 1) {
        const only = items[0];
        if (self.f.props.length < self.f.props.capacity()) {
          self.f.props.push(only);
          if (self.s.props.length > 0) self.s.props.pop();
          break done2;
        }
      }
      self.f.props.add(items);
      self.s.props.truncate(base);
    }
  }
  if (self.comments2) {
    const first = start < self.f.props.length ? propAsNode(self.f.props.room[start], start, self.f) : null;
    if (first !== null && first[1] <= self.lx.maxRelevantNodeStart)
      finishListElements(self, start, len, (file, index) =>
        index < file.props.length ? propAsNode(file.props.room[index], index, file) : null,
      );
  }
  const properties = Span.new<PropId>(start, len);
  return self.finishExpr({ kind: ExprKindTag.Object, value: properties }, open);
}

/** `record A<T> implements B { a: T = b, static c: U = d, e() { } }`, after `record`, which is the last modifier. */
function flowRecord<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  base: usize,
  flags: Flags,
): StmtId {
  flowRejectDecorators(self, base);
  const [name, namePos]: [SemaAtom, u32] = identifier(self);
  const typeParams = typeParameters(self);
  const implements_ = eat(self, TokenT.Implements) ? flowHeritage(self) : EMPTY_ID_LIST;
  expect(self, TokenT.OpenBrace);
  self.classDepth = (self.classDepth + 1) >>> 0;
  const first = self.s.members.length;
  while (isInList(self, TokenT.CloseBrace)) flowRecordMember(self);
  self.classDepth = (self.classDepth - 1) >>> 0;
  expect(self, TokenT.CloseBrace);
  const start2 = self.f.members.length;
  const items: Lasting<Member[]> = first <= self.s.members.length ? subarray(self.s.members.room, first, self.s.members.length) : [];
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
      self.s.members.truncate(first);
    }
  }
  if (self.comments2) {
    const first = start2 < self.f.members.length ? memberAsNode(self.f.members.room[start2], start2, self.f) : null;
    if (first !== null && first[1] <= self.lx.maxRelevantNodeStart)
      finishListElements(self, start2, len, (file, index) =>
        index < file.members.length ? memberAsNode(file.members.room[index], index, file) : null,
      );
  }
  const members = Span.new<MemberId>(start2, len);
  const modifiers = takeModifiers(self, base);
  const class_ = fileInAddClass(
    self.f,
    new Class(
      name,
      namePos,
      (flags & (FLAGS_EXPORT | FLAGS_DEFAULT)) >>> 0,
      typeParams,
      /* extends_ */ EXPR_ID_NONE,
      /* extendsArgs */ EMPTY_ID_LIST,
      /* otherExtends */ EMPTY_ID_LIST,
      implements_,
      /* otherImplements */ EMPTY_ID_LIST,
      members,
      start.pos,
      start.pos,
      modifiers,
    ),
  );
  return addStmt(self, { kind: StmtKindTag.Class, value: class_ }, start, modifiers);
}

/** True if the token, which is `static` or `async`, is a modifier and not a name. */
function flowIsAtModifierInRecord<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  const peek2 = peek(self);
  let holds: boolean;
  switch (peek2) {
    case TokenT.Colon:
    case TokenT.LessThan:
    case TokenT.OpenParen:
    case TokenT.CloseBrace:
    case TokenT.Eof:
      holds = true;
      break;
    default:
      holds = false;
  }
  return !holds;
}

function flowRecordMember<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  const start = parserStart(self);
  const firstModifier = self.s.modifiers.length;
  let flags: Flags = 0;
  const all: Lasting<[TokenT, u32][]> = [
    [TokenT.Static, FLAGS_STATIC],
    [TokenT.Async, FLAGS_ASYNC],
  ];
  for (const [token, flag] of all) {
    if (self.lx.token === token && flowIsAtModifierInRecord(self)) {
      flags = (flags | flag) >>> 0;
      modifierToken(self, flag);
    }
  }
  const isGenerator = eat(self, TokenT.Asterisk);
  const token = self.lx.token;
  if (token === TokenT.OpenBracket || token === TokenT.PrivateIdentifier) {
    fail(self);
    return;
  }
  const nameToken = self.lx.token;
  const name = self.propertyName();
  let member = recordProperty(nameToken, name, flags, start.pos);
  const key = member.key;
  const memberFlags = member.flags;
  const namePos = member.namePos;
  let end: u32 = 0;
  if (self.lx.token === TokenT.Colon && !isGenerator && (memberFlags & FLAGS_ASYNC) === 0) {
    const next = typeAnnotation(self);
    member = member.withTy(next);
    const cleared = YIELD | AWAIT | DISALLOW_IN | TOP_LEVEL;
    const saved = enterContext(self, 0, cleared);
    const nextOptionalInitializer = optionalInitializer(self);
    member = member.withInit(nextOptionalInitializer);
    self.context = saved;
    end = self.lx.fullStart;
    if ((self.lx.token as TokenT) !== TokenT.CloseBrace) expect(self, TokenT.Comma);
  } else {
    const token = self.lx.token;
    if (token === TokenT.OpenParen || token === TokenT.LessThan) {
      member = member.withKind(MemberKind.Method);
      const fnFlags = isGenerator ? (memberFlags | FLAGS_GENERATOR) >>> 0 : memberFlags;
      const keyName = propKeyName(key) ?? ATOM_NONE;
      const next = functionRest(self, FnKind.Method, fnFlags, keyName, namePos, start.pos);
      member = member.withFunc(next);
      end = self.lx.fullStart;
    } else {
      fail(self);
    }
  }
  member = member.withLoc(new TextRange(start.full, end));
  const next = takeModifiers(self, firstModifier);
  member = member.withModifiers(next);
  self.s.members.push(member);
}
