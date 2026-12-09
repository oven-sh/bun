"use on demand";
"use among threads";
import { Ref } from "../../../../../rust/core.ts";
import { pinned } from "../../../../../rust/vec.ts";
import { subarray } from "dough";
import { Gap, T, tEndsExpression, tIsIdentifier, tIsWord } from "../lexer.ts";
import { Owner, type Parser } from "./expression.ts";
import {
  INFER,
  NO_CONDITIONAL_TYPE,
  UNTIL_BRACKET,
  parserAdd,
  parserAdd1,
  parserAdd2,
  parserAddLink,
  parserAddList,
  parserBindingName,
  parserCommaList,
  parserEat,
  parserEatBetween,
  parserEatInfix,
  parserEatSeparator,
  parserEatSuffix,
  parserEnter,
  parserExpect,
  parserFlag,
  parserHas,
  parserInBrackets,
  parserKind,
  parserLeaf,
  parserLeave,
  parserListBase,
  parserLookAhead,
  parserNewlineBefore,
  parserNext,
  parserNode,
  parserOdd,
  parserOddIf,
  parserPass,
  parserPassKeyword,
  parserPassOpenBrace,
  parserPassPrefix,
  parserPeek,
  parserPush,
  parserRequireTypescript,
  parserRewind,
  parserSnapshot,
  parserString,
  parserWith,
  parserWord,
  require,
} from "./index.ts";
import { ABSTRACT, ASSERTS, CHAIN, CONST, IN, K, NONE, ODD, OPTIONAL, OUT, PARENS, READONLY, REST, TYPEOF } from "../tree.ts";

function isTypeKeyword(token: T): boolean {
  switch (token) {
    case T.Any:
    case T.Bigint:
    case T.Boolean:
    case T.Never:
    case T.Null:
    case T.Number:
    case T.Object:
    case T.String:
    case T.Symbol:
    case T.This:
    case T.Undefined:
    case T.UnknownWord:
    case T.Void:
      return true;
    default:
      return false;
  }
}

/** The name of a class, interface, alias, enum, namespace or type parameter. */
export function parserTypeName(self: Pinned<Parser>): u32 | null {
  if (require(self.lx.at.token === T.Ident) === null) return null;
  return parserLeaf(self, K.Ident);
}

export function parserOptionalTypeAnnotation(self: Pinned<Parser>): u32 | null {
  "use inline";
  if (parserEatSeparator(self, T.Colon)) {
    if (parserRequireTypescript(self) === null) return null;
    return parserTy(self);
  }
  return NONE;
}

export function parserTypeInExpression(self: Pinned<Parser>): u32 | null {
  const ty2 = parserTy(self);
  if (ty2 === null) return null;
  // `a as B?`, `a as B!`
  if (require(self.lx.at.token !== T.Bang) === null) return null;
  if (self.lx.at.token === T.Question) {
    const next = parserPeek(self)[0];
    let startsType = tIsIdentifier(next);
    if (!startsType) {
      switch (next) {
        case T.Str:
        case T.Num:
        case T.Null:
        case T.OpenBrace:
        case T.OpenBracket:
          startsType = true;
          break;
        default:
          startsType = false;
      }
    }
    if (require(startsType) === null) return null;
  }
  return ty2;
}

export function parserTy(self: Pinned<Parser>): u32 | null {
  const token = self.lx.at.token;
  if (tIsWord(token)) {
    const next = parserPeek(self)[0];
    if (tEndsExpression(next) || next === T.Gt || next === T.Eq || next === T.OpenBrace) {
      if (token === T.Ident) {
        const name = parserLeaf(self, K.Ident);
        return parserAdd1(self, K.TypeRef, parserNode(self, name).start, name);
      }
      if (isTypeKeyword(token)) return parserLeaf(self, K.TypeKeyword);
    }
  }
  if (parserEnter(self) === null) return null;
  const ty2 = parserTypeInner(self);
  if (ty2 === null) return null;
  parserLeave(self);
  return ty2;
}

function parserTypeInner(self: Pinned<Parser>): u32 | null {
  const start = self.lx.at.start;
  switch (self.lx.at.token) {
    case T.Lt:
      return parserFunctionType(self, start, T.Unknown, 0);
    case T.New:
      parserNext(self);
      return parserFunctionType(self, start, T.New, 0);
    case T.Abstract:
      if (parserNextIs(self, T.New) === null) return null;
      parserNext(self);
      return parserFunctionType(self, start, T.New, ABSTRACT);
    case T.OpenParen: {
      if (require(self.budget > 0) === null) return null;
      const snapshot = pinned(parserSnapshot(self));
      const params = self.parameters(Gap.Open, Owner.Signature);
      if (params !== null && (self.lx.at.token as T) === T.Arrow) return parserFunctionTypeRest(self, start, T.Unknown, 0, NONE, params);
      parserRewind(self, snapshot);
      break;
    }
  }
  const check_ = parserUnion(self);
  if (check_ === null) return null;
  if ((self.lx.at.token as T) !== T.Extends || parserHas(self, NO_CONDITIONAL_TYPE)) return check_;
  if (require(!parserNewlineBefore(self)) === null) return null;
  parserNext(self);
  const extends_ = parserWith<u32>(self, (self.ctx | NO_CONDITIONAL_TYPE | INFER) >>> 0, parserTy);
  if (extends_ === null) return null;
  if (parserExpect(self, T.Question) === null) return null;
  const yes = parserTy(self);
  if (yes === null) return null;
  if (parserExpect(self, T.Colon) === null) return null;
  const no = parserTy(self);
  if (no === null) return null;
  return parserAdd(self, K.Conditional, T.Unknown, 0, start, [check_, extends_, yes, no]);
}

function parserNextIs(self: Pinned<Parser>, token: T): true | null {
  "use inline";
  parserNext(self);
  return require(self.lx.at.token === token && !parserNewlineBefore(self));
}

function parserFunctionType(self: Pinned<Parser>, start: u32, op: T, flags: u32): u32 | null {
  const typeParams = parserOptionalTypeParameters(self, CONST);
  if (typeParams === null) return null;
  const params = self.parameters(Gap.Open, Owner.Signature);
  if (params === null) return null;
  return parserFunctionTypeRest(self, start, op, flags, typeParams, params);
}

function parserFunctionTypeRest(self: Pinned<Parser>, start: u32, op: T, flags: u32, typeParams: u32, params: u32): u32 | null {
  if (require(parserEatInfix(self, T.Arrow)) === null) return null;
  const returnType2 = parserReturnType(self);
  if (returnType2 === null) return null;
  if (require(op !== T.New || parserKind(self, returnType2) !== K.Predicate) === null) return null;
  return self.addFunction(K.FnType, op, flags, start, [NONE, typeParams, returnType2, NONE], params);
}

export function parserReturnType(self: Pinned<Parser>): u32 | null {
  if (parserRequireTypescript(self) === null) return null;
  const { start, token } = self.lx.at;
  let flags: u32 = 0;
  if (token === T.Asserts) {
    parserNext(self);
    if (require(!parserNewlineBefore(self)) === null) return null;
    flags = ASSERTS;
  } else if (!(tIsIdentifier(token) || (token as T) === T.This) || !parserIsBeforeIs(self)) {
    return parserTy(self);
  }
  const token2 = self.lx.at.token;
  let name: u32;
  if (token2 === T.This) {
    name = parserLeaf(self, K.This);
  } else {
    if (token2 === T.Is) return null;
    const bindingName2 = parserBindingName(self);
    if (bindingName2 === null) return null;
    name = bindingName2;
  }
  let ty: u32 = NONE;
  if (self.lx.at.token === T.Is) {
    if (require(!parserNewlineBefore(self)) === null) return null;
    parserNext(self);
    const ty2 = parserTy(self);
    if (ty2 === null) return null;
    ty = ty2;
  }
  return parserAdd(self, K.Predicate, T.Unknown, flags, start, [name, ty, NONE, NONE]);
}

function parserIsBeforeIs(self: Pinned<Parser>): boolean {
  const at = self.lx.at.end;
  const after = at < self.lx.src.length ? self.lx.src[at] : null;
  return (
    !(after !== null && (after === 60 || after === 91 || after === 46 || after === 59 || after === 44 || after === 41)) &&
    parserPeek(self)[0] === T.Is
  );
}

function parserUnion(self: Pinned<Parser>): u32 | null {
  "use inline";
  return parserListOfTypes(self, K.Union, T.Bar, p => parserListOfTypes(p, K.Intersection, T.Amp, parserTypeOperator));
}

function parserListOfTypes(self: Pinned<Parser>, kind: K, separator: T, member: (a: Pinned<Parser>) => u32 | null): u32 | null {
  const start = self.lx.at.start;
  const hasLeadingSeparator = parserEat(self, separator);
  const first = member(self);
  if (first === null) return null;
  if (self.lx.at.token !== separator) return !hasLeadingSeparator ? first : null;
  const base = parserListBase(self);
  parserPush(self, first);
  while (parserEatInfix(self, separator)) {
    const next = member(self);
    if (next === null) return null;
    parserPush(self, next);
  }
  if (base > self.buffers.stack.length) return null;
  const members = subarray(self.buffers.stack.room, base, self.buffers.stack.length);
  parserOddIf(
    self,
    members.some(x => parserKind(self, x) === K.Intersection),
  );
  return parserAddList(self, kind, 0, start, base);
}

function parserTypeOperator(self: Pinned<Parser>): u32 | null {
  const start = self.lx.at.start;
  const op = self.lx.at.token;
  if (op === T.Keyof || op === T.Readonly || op === T.Unique) {
    parserPassKeyword(self);
    if (parserEnter(self) === null) return null;
    const operand = parserTypeOperator(self);
    if (operand === null) return null;
    parserLeave(self);
    parserOddIf(self, parserKind(self, operand) === K.TypeOperator);
    const node = parserNode(self, operand);
    const isBare = !node.has(PARENS);
    const t = op as T;
    const condition =
      t === T.Readonly
        ? (node.kind === K.ArrayType || node.kind === K.Tuple) && isBare
        : t === T.Unique
          ? node.kind === K.TypeKeyword && node.op === T.Symbol && isBare
          : true;
    if (require(condition) === null) return null;
    return parserAdd(self, K.TypeOperator, op, 0, start, [operand, NONE, NONE, NONE]);
  }
  if (op === T.Infer) {
    if (require(parserHas(self, INFER)) === null) return null;
    parserNext(self);
    const paramStart = self.lx.at.start;
    const name = parserTypeName(self);
    if (name === null) return null;
    let constraint: u32 = NONE;
    if (parserEat(self, T.Extends)) {
      const x = parserWith<u32>(self, (self.ctx | NO_CONDITIONAL_TYPE) >>> 0, parserTy);
      if (x === null) return null;
      constraint = x;
      const isCertain2 = parserHas(self, NO_CONDITIONAL_TYPE) || self.lx.at.token !== T.Question;
      if (require(isCertain2) === null) return null;
    }
    const param = parserAdd2(self, K.TypeParam, paramStart, name, constraint);
    return parserAdd1(self, K.Infer, start, param);
  }
  return parserWith<u32>(self, (self.ctx & ~UNTIL_BRACKET) >>> 0, parserPostfixType);
}

function parserPostfixType(self: Pinned<Parser>): u32 | null {
  const start = self.lx.at.start;
  const primaryType2 = parserPrimaryType(self);
  if (primaryType2 === null) return null;
  let ty: u32 = primaryType2;
  let count: u32 = 0;
  while (self.lx.at.token === T.OpenBracket && !parserNewlineBefore(self)) {
    const tyKind = parserKind(self, ty);
    parserOddIf(self, tyKind === K.TypeQuery || tyKind === K.ImportType);
    parserPass(self, Gap.None, Gap.None);
    const suffix = parserEatSuffix(self, T.CloseBracket);
    let x: u32;
    if (suffix) {
      x = parserAdd1(self, K.ArrayType, start, ty);
    } else {
      const index = parserTy(self);
      if (index === null) return null;
      if (require(parserEatSuffix(self, T.CloseBracket)) === null) return null;
      x = parserAdd2(self, K.IndexedAccess, start, ty, index);
    }
    ty = x;
    const ref = new Ref<u32>(count);
    const result = parserAddLink(self, ref);
    count = ref.value;
    if (result === null) return null;
  }
  return ty;
}

function parserPrimaryType(self: Pinned<Parser>): u32 | null {
  const { start, token } = self.lx.at;
  switch (token) {
    case T.Ident:
      return parserTypeReference(self);
  }
  if (isTypeKeyword(token)) {
    const id = parserLeaf(self, K.TypeKeyword);
    const token2 = self.lx.at.token;
    if (require(!(token2 === T.Dot || token2 === T.Lt || token2 === T.Is)) === null) return null;
    return id;
  }
  switch (token) {
    case T.Str:
    case T.Num:
    case T.BigInt:
    case T.True:
    case T.False:
    case T.Minus: {
      const t = token as T;
      let literal: u32;
      switch (t) {
        case T.Str: {
          const string2 = parserString(self);
          if (string2 === null) return null;
          literal = string2;
          break;
        }
        case T.Num:
          literal = parserLeaf(self, K.Num);
          break;
        case T.BigInt:
          literal = parserLeaf(self, K.BigInt);
          break;
        case T.Minus: {
          if (parserNextIs(self, T.Num) === null) return null;
          const number = parserLeaf(self, K.Num);
          literal = parserAdd(self, K.Unary, T.Minus, 0, start, [number, NONE, NONE, NONE]);
          break;
        }
        default:
          literal = parserLeaf(self, K.Bool);
      }
      return parserAdd(self, K.LiteralType, token, 0, start, [literal, NONE, NONE, NONE]);
    }
    case T.Template:
    case T.TemplateHead:
      return self.templateOf(K.TemplateType, false, parserTy);
    case T.OpenBrace:
      if (parserIsMappedType(self)) return parserMappedType(self, start);
      return parserTypeMembers(self, K.TypeLiteral);
    case T.OpenBracket:
      return parserTuple(self, start);
    case T.OpenParen: {
      parserNext(self);
      const ty2 = parserTy(self);
      if (ty2 === null) return null;
      if (parserExpect(self, T.CloseParen) === null) return null;
      parserFlag(self, ty2, (PARENS | ODD) >>> 0);
      return ty2;
    }
    case T.Typeof: {
      parserPassKeyword(self);
      if (self.lx.at.token === T.Import) return parserImportType(self, start, TYPEOF);
      if (require(tIsIdentifier(self.lx.at.token) || self.lx.at.token === T.This) === null) return null;
      const name = parserEntityName(self);
      if (name === null) return null;
      const typeArgs = parserOptionalTypeArguments(self);
      if (typeArgs === null) return null;
      return parserAdd2(self, K.TypeQuery, start, name, typeArgs);
    }
    case T.Import:
      return parserImportType(self, start, 0);
    case T.Component:
    case T.Global:
    case T.Hook:
    case T.Module:
    case T.Namespace:
    case T.Require:
      return parserTypeReference(self);
  }
  return null;
}

function parserEntityName(self: Pinned<Parser>): u32 | null {
  const start = self.lx.at.start;
  const word2 = parserWord(self);
  if (word2 === null) return null;
  let name: u32 = word2;
  let count: u32 = 0;
  while (parserEatBetween(self, Gap.None, T.Dot, Gap.None)) {
    if (require(!parserNewlineBefore(self)) === null) return null;
    const right = parserWord(self);
    if (right === null) return null;
    name = parserAdd2(self, K.QualifiedName, start, name, right);
    const ref = new Ref<u32>(count);
    const result = parserAddLink(self, ref);
    count = ref.value;
    if (result === null) return null;
  }
  return name;
}

function parserTypeReference(self: Pinned<Parser>): u32 | null {
  const start = self.lx.at.start;
  const name = parserEntityName(self);
  if (name === null) return null;
  const typeArgs = parserOptionalTypeArguments(self);
  if (typeArgs === null) return null;
  return parserAdd2(self, K.TypeRef, start, name, typeArgs);
}

/** At the `extends` of an interface or the `implements` of a class. */
export function parserHeritage(self: Pinned<Parser>): true | null {
  for (;;) {
    parserNext(self);
    if (require(self.lx.at.token === T.Ident) === null) return null;
    const ty = parserTypeReference(self);
    if (ty === null) return null;
    parserPush(self, ty);
    if (self.lx.at.token !== T.Comma) return true;
  }
}

function parserImportType(self: Pinned<Parser>, start: u32, flags: u32): u32 | null {
  parserNext(self);
  if (require(parserEatBetween(self, Gap.None, T.OpenParen, Gap.None)) === null) return null;
  const source = parserString(self);
  if (source === null) return null;
  if (require(parserEatSuffix(self, T.CloseParen)) === null) return null;
  const between = parserEatBetween(self, Gap.None, T.Dot, Gap.None);
  let name: u32;
  if (between) {
    const entityName2 = parserEntityName(self);
    if (entityName2 === null) return null;
    name = entityName2;
  } else {
    name = NONE;
  }
  const typeArgs = parserOptionalTypeArguments(self);
  if (typeArgs === null) return null;
  return parserAdd(self, K.ImportType, T.Unknown, flags, start, [source, name, typeArgs, NONE]);
}

function parserOptionalTypeArguments(self: Pinned<Parser>): u32 | null {
  "use inline";
  const token = self.lx.at.token;
  if (token === T.Lt && !parserNewlineBefore(self)) return parserTypeArguments(self);
  if (token === T.Shl) return null;
  return NONE;
}

export function parserTypeArguments(self: Pinned<Parser>): u32 | null {
  if (parserRequireTypescript(self) === null) return null;
  const base = parserListBase(self);
  const start = self.lx.at.start;
  parserPass(self, Gap.None, Gap.None);
  const flags = parserInBrackets(self, p => parserCommaList(p, T.Gt, parserTy));
  if (flags === null) return null;
  if (require(flags === 0 && parserListBase(self) > base) === null) return null;
  return parserAddList(self, K.TypeArgs, 0, start, base);
}

export function parserOptionalTypeParameters(self: Pinned<Parser>, allowedModifiers: u32): u32 | null {
  "use inline";
  if (self.lx.at.token === T.Lt) return parserTypeParameters(self, allowedModifiers);
  return NONE;
}

function parserTypeParameters(self: Pinned<Parser>, allowedModifiers: u32): u32 | null {
  if (parserRequireTypescript(self) === null) return null;
  const base = parserListBase(self);
  const start = self.lx.at.start;
  parserNext(self);
  let needsDefault: boolean = false;
  const flags = parserCommaList(self, T.Gt, p => {
    const start = p.lx.at.start;
    let flags2: u32 = 0;
    const all: Lasting<[T, u32][]> = [
      [T.Const, CONST],
      [T.In, IN],
      [T.Out, OUT],
    ];
    for (const [word, modifier] of all) if (parserEat(p, word)) flags2 = (flags2 | modifier) >>> 0;
    if (require((flags2 & ~allowedModifiers) === 0) === null) return null;
    const name = parserTypeName(p);
    if (name === null) return null;
    const eat2 = parserEat(p, T.Extends);
    let constraint: u32;
    if (eat2) {
      const ty2 = parserTy(p);
      if (ty2 === null) return null;
      constraint = ty2;
    } else {
      constraint = NONE;
    }
    const eat3 = parserEat(p, T.Eq);
    let default_: u32;
    if (eat3) {
      const ty2 = parserTy(p);
      if (ty2 === null) return null;
      default_ = ty2;
    } else {
      default_ = NONE;
    }
    if (require(default_ !== NONE || !needsDefault) === null) return null;
    needsDefault = default_ !== NONE;
    return parserAdd(p, K.TypeParam, T.Unknown, flags2, start, [name, constraint, default_, NONE]);
  });
  if (flags === null) return null;
  if (require(parserListBase(self) > base) === null) return null;
  return parserAddList(self, K.TypeParams, flags, start, base);
}

function parserTuple(self: Pinned<Parser>, start: u32): u32 | null {
  const base = parserListBase(self);
  parserPassPrefix(self);
  let isAfterOptional: boolean = false;
  const flags = parserCommaList(self, T.CloseBracket, p => {
    const start = p.lx.at.start;
    let flags2: u32 = parserEat(p, T.DotDotDot) ? REST : 0;
    const isNamed =
      tIsWord(p.lx.at.token) &&
      parserLookAhead(p, p2 => {
        parserNext(p2);
        parserEat(p2, T.Question);
        return p2.lx.at.token === T.Colon;
      });
    let id: u32;
    if (isNamed) {
      const name = parserBindingName(p);
      if (name === null) return null;
      if (parserEatSuffix(p, T.Question)) {
        if (require(flags2 === 0) === null) return null;
        flags2 = OPTIONAL;
      }
      parserPass(p, Gap.None, Gap.Space);
      const ty2 = parserTy(p);
      if (ty2 === null) return null;
      id = parserAdd(p, K.NamedElement, T.Unknown, flags2, start, [name, ty2, NONE, NONE]);
    } else {
      const ty2 = parserTy(p);
      if (ty2 === null) return null;
      if (flags2 !== 0) {
        id = parserAdd1(p, K.RestType, start, ty2);
      } else if (parserEat(p, T.Question)) {
        parserOdd(p);
        flags2 = OPTIONAL;
        const node = parserNode(p, ty2);
        let isPostfix = node.has(PARENS);
        if (!isPostfix) {
          switch (node.kind) {
            case K.TypeKeyword:
            case K.TypeRef:
            case K.ArrayType:
            case K.TypeLiteral:
            case K.Tuple:
            case K.IndexedAccess:
            case K.TypeQuery:
              isPostfix = true;
              break;
            default:
              isPostfix = false;
          }
        }
        if (require(isPostfix) === null) return null;
        id = parserAdd1(p, K.OptionalType, start, ty2);
      } else {
        id = ty2;
      }
    }
    if (require(flags2 !== 0 || !isAfterOptional) === null) return null;
    isAfterOptional ||= flags2 === OPTIONAL;
    return id;
  });
  if (flags === null) return null;
  return parserAddList(self, K.Tuple, flags, start, base);
}

function parserIsMappedType(self: Pinned<Parser>): boolean {
  return parserLookAhead<boolean>(self, p => {
    parserNext(p);
    const token = p.lx.at.token;
    if (token === T.Plus || token === T.Minus) return true;
    parserEat(p, T.Readonly);
    if (!(parserEat(p, T.OpenBracket) && tIsWord(p.lx.at.token))) return false;
    parserNext(p);
    return p.lx.at.token === T.In;
  });
}

function parserMappedType(self: Pinned<Parser>, start: u32): u32 | null {
  parserNext(self);
  let op = T.Unknown;
  let flags: u32 = 0;
  const token = self.lx.at.token;
  if (token === T.Plus || token === T.Minus) {
    op = self.lx.at.token;
    if (parserNextIs(self, T.Readonly) === null) return null;
  }
  if (parserEat(self, T.Readonly)) flags = (flags | READONLY) >>> 0;
  if (parserExpect(self, T.OpenBracket) === null) return null;
  const name = parserTypeName(self);
  if (name === null) return null;
  if (parserExpect(self, T.In) === null) return null;
  const constraint = parserTy(self);
  if (constraint === null) return null;
  const eat2 = parserEat(self, T.As);
  let rename: u32;
  if (eat2) {
    const ty2 = parserTy(self);
    if (ty2 === null) return null;
    rename = ty2;
  } else {
    rename = NONE;
  }
  if (parserExpect(self, T.CloseBracket) === null) return null;
  const token2 = self.lx.at.token;
  if (token2 === T.Plus) flags = (flags | IN) >>> 0;
  else if (token2 === T.Minus) flags = (flags | OUT) >>> 0;
  if ((flags & (IN | OUT)) !== 0) {
    if (parserNextIs(self, T.Question) === null) return null;
  }
  if (parserEat(self, T.Question)) flags = (flags | OPTIONAL) >>> 0;
  if (parserExpect(self, T.Colon) === null) return null;
  const ty2 = parserTy(self);
  if (ty2 === null) return null;
  parserEat(self, T.Semicolon);
  if (parserExpect(self, T.CloseBrace) === null) return null;
  return parserAdd(self, K.Mapped, op, flags, start, [name, constraint, rename, ty2]);
}

export function parserTypeMembers(self: Pinned<Parser>, kind: K): u32 | null {
  const base = parserListBase(self);
  const start = self.lx.at.start;
  if (require(self.lx.at.token === T.OpenBrace) === null) return null;
  parserPassOpenBrace(self);
  let beforeBrace = Gap.None;
  while (!parserEatBetween(self, beforeBrace, T.CloseBrace, Gap.Open)) {
    const member = parserTypeMember(self);
    if (member === null) return null;
    parserPush(self, member);
    if (parserEatSeparator(self, T.Semicolon)) {
      parserOddIf(self, self.lx.at.token === T.CloseBrace);
    } else if (parserEat(self, T.Comma)) {
      parserOdd(self);
    } else {
      if (require(self.lx.at.token === T.CloseBrace || parserNewlineBefore(self)) === null) return null;
    }
    beforeBrace = self.style.insideBraces;
  }
  return parserAddList(self, kind, 0, start, base);
}

function parserTypeMember(self: Pinned<Parser>): u32 | null {
  const { start, token } = self.lx.at;
  if (token === T.New) {
    const x = parserPeek(self)[0];
    if (x === T.OpenParen || x === T.Lt) parserNext(self);
  }
  const token2 = self.lx.at.token;
  if (token2 === T.OpenParen || token2 === T.Lt) {
    const value = parserBareSignature(self, Gap.Open);
    if (value === null) return null;
    return parserAdd(self, K.CallSignature, token, 0, start, [NONE, value, NONE, NONE]);
  }
  let op = T.OpenParen;
  let flags: u32 = 0;
  if (token === T.Readonly || token === T.Get || token === T.Set) {
    const isFollowedByKey = self.isFollowedByKey();
    if (isFollowedByKey === null) return null;
    if (isFollowedByKey) {
      parserPassKeyword(self);
      if (token === T.Readonly) flags = READONLY;
      else op = token;
    }
  }
  if (self.lx.at.token === T.OpenBracket && parserIsIndexSignature(self)) {
    if (require(op === T.OpenParen) === null) return null;
    return parserIndexSignature(self, start, flags);
  }
  const propertyKey = self.propertyKey();
  if (propertyKey === null) return null;
  const [key, keyFlags] = propertyKey;
  if (keyFlags !== 0) {
    const node = parserNode(self, key);
    const kind = node.kind;
    const isName = (kind === K.Ident || kind === K.Dot) && !node.has(CHAIN);
    if (require(isName) === null) return null;
  }
  flags = (flags | keyFlags) >>> 0;
  if (parserEatSuffix(self, T.Question)) {
    if (require(op === T.OpenParen) === null) return null;
    flags = (flags | OPTIONAL) >>> 0;
  }
  const token3 = self.lx.at.token;
  if (token3 === T.OpenParen || token3 === T.Lt) {
    if (require((flags & READONLY) === 0) === null) return null;
    const value = parserBareSignature(self, Gap.None);
    if (value === null) return null;
    if (self.checkAccessor(op, value) === null) return null;
    return parserAdd(self, K.MethodSignature, op, flags, start, [key, value, NONE, NONE]);
  }
  if (require(op === T.OpenParen && self.lx.at.token === T.Colon) === null) return null;
  const ty = parserOptionalTypeAnnotation(self);
  if (ty === null) return null;
  return parserAdd(self, K.PropertySignature, T.Unknown, flags, start, [key, ty, NONE, NONE]);
}

function parserBareSignature(self: Pinned<Parser>, before: Gap): u32 | null {
  const start = self.lx.at.start;
  const signature = self.signature(before, Owner.Signature);
  if (signature === null) return null;
  const [typeParams, params, returnType] = signature;
  return self.addFunction(K.Fn, T.Unknown, 0, start, [NONE, typeParams, returnType, NONE], params);
}

export function parserIsIndexSignature(self: Pinned<Parser>): boolean {
  return parserLookAhead<boolean>(self, p => {
    parserNext(p);
    if (!tIsWord(p.lx.at.token)) return false;
    parserNext(p);
    const token = p.lx.at.token;
    return token === T.Colon || token === T.Comma || token === T.Question;
  });
}

export function parserIndexSignature(self: Pinned<Parser>, start: u32, flags: u32): u32 | null {
  if (parserRequireTypescript(self) === null) return null;
  parserNext(self);
  const paramStart = self.lx.at.start;
  const name = parserBindingName(self);
  if (name === null) return null;
  if (parserExpect(self, T.Colon) === null) return null;
  const key = parserTy(self);
  if (key === null) return null;
  const node = parserNode(self, key);
  const op = node.op;
  const isAllowed = op === T.String || op === T.Number || op === T.Symbol;
  if (require((node.kind === K.TypeKeyword && isAllowed) || (node.kind === K.TemplateType && node.len > 1)) === null) return null;
  const param = parserAdd2(self, K.Param, paramStart, name, key);
  if (parserExpect(self, T.CloseBracket) === null) return null;
  if (parserExpect(self, T.Colon) === null) return null;
  const ty2 = parserTy(self);
  if (ty2 === null) return null;
  return parserAdd(self, K.IndexSignature, T.Unknown, flags, start, [param, ty2, NONE, NONE]);
}
