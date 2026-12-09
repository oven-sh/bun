"use on demand";
"use among threads";
import { cut, isSame, isText } from "../../../../../rust/bytes.ts";
import { Ref } from "../../../../../rust/core.ts";
import { pinned } from "../../../../../rust/vec.ts";
import { subarray } from "dough";
import { Gap, T, tIsIdentifier, tIsWord } from "../lexer.ts";
import { Owner, type Parser, parserAssignment } from "./expression.ts";
import {
  AMBIENT,
  FOR_INIT,
  NEW_TARGET,
  NO_ARGUMENTS,
  SUPER_CALL,
  SUPER_MEMBER,
  parserAdd,
  parserAdd1,
  parserAdd2,
  parserAddLink,
  parserAddList,
  parserEat,
  parserEatInfix,
  parserEatSuffix,
  parserEnter,
  parserExpect,
  parserHas,
  parserInBrackets_UnitFn,
  parserLeaf,
  parserLeave,
  parserListBase,
  parserNewlineBefore,
  parserNext,
  parserNode,
  parserOdd,
  parserOddIf,
  parserPass,
  parserPassKeyword,
  parserPassPrefix,
  parserPeek,
  parserPush,
  parserRequireTypescript,
  parserSemicolon,
  parserSlice,
  parserTakeList,
  parserText,
  parserUnsureIf,
  parserWith,
  parserWord,
  require,
} from "./index.ts";
import { parserBlockWithoutLabels } from "./statement.ts";
import {
  parserHeritage,
  parserIndexSignature,
  parserIsIndexSignature,
  parserOptionalTypeAnnotation,
  parserOptionalTypeParameters,
  parserTypeName,
} from "./types.ts";
import {
  ABSTRACT,
  ACCESSIBILITY,
  CONST,
  DECLARATION,
  DECLARE,
  DEFINITE,
  IN,
  K,
  NONE,
  OPTIONAL,
  OUT,
  OVERRIDE,
  PRIVATE,
  PROTECTED,
  PUBLIC,
  READONLY,
  STATIC as TREE_STATIC,
} from "../tree.ts";

const GETTER: u8 = 1;
const SETTER: u8 = 2;
const STATIC: u8 = 4;

/** At the `class`. */
export function parserClass(self: Pinned<Parser>, start: u32, flags: u32): u32 | null {
  if (parserEnter(self) === null) return null;
  parserNext(self);
  const token = self.lx.at.token;
  let name: u32;
  if (token === T.OpenBrace || token === T.Extends || token === T.Implements || token === T.Lt) {
    name = NONE;
  } else {
    const typeName2 = parserTypeName(self);
    if (typeName2 === null) return null;
    name = typeName2;
  }
  const typeParams = parserOptionalTypeParameters(self, CONST | IN | OUT);
  if (typeParams === null) return null;
  let extends_: u32 = NONE;
  if (parserEat(self, T.Extends)) {
    const start = self.lx.at.start;
    const superclass2 = parserSuperclass(self);
    if (superclass2 === null) return null;
    const [e, typeArgs] = superclass2;
    extends_ = parserAdd2(self, K.Extends, start, e, typeArgs);
  }
  const base = parserListBase(self);
  if (self.lx.at.token === T.Implements) {
    if (parserRequireTypescript(self) === null) return null;
    if (parserHeritage(self) === null) return null;
  }
  const body = parserClassBody(self, flags, extends_ !== NONE);
  if (body === null) return null;
  parserLeave(self);
  const id = parserAdd(self, K.Class, T.Unknown, flags, start, [name, typeParams, extends_, body]);
  return parserTakeList(self, id, base);
}

/** With its type arguments. */
function parserSuperclass(self: Pinned<Parser>): [u32, u32] | null {
  const start = self.lx.at.start;
  if (require(tIsIdentifier(self.lx.at.token)) === null) return null;
  let e: u32 = parserLeaf(self, K.Ident);
  let calls: u32 = 0;
  let count: u32 = 0;
  for (;;) {
    const ref = new Ref<u32>(count);
    const result = parserAddLink(self, ref);
    count = ref.value;
    if (result === null) return null;
    const token = self.lx.at.token;
    let typeArgs: u32;
    if (token === T.Lt) {
      const typeArgumentsInExpression = self.typeArgumentsInExpression();
      if (typeArgumentsInExpression === null) return null;
      typeArgs = typeArgumentsInExpression;
    } else {
      typeArgs = NONE;
    }
    const token2 = self.lx.at.token;
    let x: u32;
    matched: {
      switch (token2) {
        case T.OpenBrace:
        case T.Implements:
          return [e, typeArgs];
        case T.OpenParen:
          if (!parserHas(self, AMBIENT)) {
            const ref = new Ref<u32>(calls);
            const withCall = self.withCall(start, e, typeArgs, 0, ref);
            calls = ref.value;
            if (withCall === null) return null;
            x = withCall;
            break matched;
          }
          break;
        case T.Dot:
          if (typeArgs === NONE) {
            const startMember = parserMember(self, start, e);
            if (startMember === null) return null;
            x = startMember;
            break matched;
          }
          break;
      }
      return null;
    }
    e = x;
  }
}

function parserMember(self: Pinned<Parser>, start: u32, object: u32): u32 | null {
  parserPass(self, Gap.None, Gap.None);
  if (require(!parserNewlineBefore(self)) === null) return null;
  const name = parserWord(self);
  if (name === null) return null;
  return parserAdd2(self, K.Dot, start, object, name);
}

function parserOptionalDecorators(self: Pinned<Parser>): u32 | null {
  "use inline";
  if (self.lx.at.token === T.At) return parserDecorators(self);
  return NONE;
}

export function parserDecorators(self: Pinned<Parser>): u32 | null {
  if (require(!parserHas(self, AMBIENT)) === null) return null;
  const base = parserListBase(self);
  const start = self.lx.at.start;
  while (self.lx.at.token === T.At) {
    const id = parserWith<u32>(self, (self.ctx & FOR_INIT) | NO_ARGUMENTS, parserDecorator);
    if (id === null) return null;
    parserPush(self, id);
  }
  parserOdd(self);
  return parserAddList(self, K.Decorators, 0, start, base);
}

/** `@a`, `@a.b`, `@a.b()` */
function parserDecorator(self: Pinned<Parser>): u32 | null {
  parserPassPrefix(self);
  const firstNode = self.tree.nodes.length;
  const start = self.lx.at.start;
  if (require(self.lx.at.token === T.Ident && start === self.lx.at.prevEnd) === null) return null;
  let e: u32 = parserLeaf(self, K.Ident);
  let count: u32 = 0;
  while (self.lx.at.token === T.Dot) {
    const startMember = parserMember(self, start, e);
    if (startMember === null) return null;
    e = startMember;
    const ref = new Ref<u32>(count);
    const result = parserAddLink(self, ref);
    count = ref.value;
    if (result === null) return null;
  }
  const token = self.lx.at.token;
  let typeArgs: u32;
  if (token === T.Lt) {
    const typeArgumentsInExpression = self.typeArgumentsInExpression();
    if (typeArgumentsInExpression === null) return null;
    typeArgs = typeArgumentsInExpression;
  } else {
    typeArgs = NONE;
  }
  if (require(typeArgs === NONE || self.lx.at.token === T.OpenParen) === null) return null;
  if (self.lx.at.token === T.OpenParen) {
    const mayHaveTemplates = isText(parserText(self, e), "Component");
    const x = e;
    const ref: Gc<Ref<u32>> = new Ref<u32>(0);
    const withCall = self.withCall(start, x, typeArgs, 0, ref);
    if (withCall === null) return null;
    e = withCall;
    if (mayHaveTemplates) {
      if (firstNode > self.tree.nodes.length) return null;
      const nodes = subarray(self.tree.nodes.room, firstNode, self.tree.nodes.length);
      parserUnsureIf(
        self,
        nodes.some(x => x.kind === K.Template),
      );
    }
  }
  const next = self.lx.at.token;
  let condition: boolean = tIsWord(next);
  if (!condition) {
    switch (next) {
      case T.At:
      case T.Str:
      case T.PrivateName:
      case T.OpenBrace:
      case T.Star:
        condition = true;
        break;
      default:
        condition = false;
    }
  }
  if (require(condition) === null) return null;
  return e;
}

function parserClassBody(self: Pinned<Parser>, classFlags: u32, isDerived: boolean): u32 | null {
  const base = parserListBase(self);
  const start = self.lx.at.start;
  const firstName = self.buffers.privateNames.length;
  const firstUse = self.buffers.privateUses.length;
  if (parserExpect(self, T.OpenBrace) === null) return null;
  self.classDepth = (self.classDepth + 1) >>> 0;
  let hasConstructor: boolean = false;
  const members = parserInBrackets_UnitFn(self, p => {
    while (!parserEat(p, T.CloseBrace)) {
      const member = parserClassMember(p, classFlags, isDerived, firstName);
      if (member === null) return null;
      const node = parserNode(p, member);
      if (node.op === T.Constructor && parserNode(p, node.b).d !== NONE) {
        const old = hasConstructor;
        hasConstructor = true;
        if (require(!old) === null) return null;
      }
      parserPush(p, member);
    }
    return true;
  });
  self.classDepth = (self.classDepth - 1) >>> 0;
  const uses = pinned(self.buffers.privateUses.taken());
  if (firstName > self.buffers.privateNames.length) return null;
  const declared = subarray(self.buffers.privateNames.room, firstName, self.buffers.privateNames.length);
  let kept: usize = firstUse;
  const end = uses.length;
  for (let i = firstUse; i < end; i++) {
    if (i >= uses.length) return null;
    const name = uses.room[i];
    if (!declared.some(x => isSame(parserSlice(self, x[0]), parserSlice(self, name)))) {
      if (kept >= uses.length) return null;
      uses.room[kept] = name;
      kept++;
    }
  }
  uses.truncate(kept);
  self.buffers.privateUses.become(uses);
  self.buffers.privateNames.truncate(firstName);
  if (members === null) return null;
  if (require(self.classDepth > 0 || kept === 0) === null) return null;
  return parserAddList(self, K.ClassBody, 0, start, base);
}

export function parserModifiers(self: Pinned<Parser>): u32 | null {
  let flags: u32 = 0;
  for (;;) {
    const token = self.lx.at.token;
    let modifier: u32;
    switch (token) {
      case T.Declare:
        modifier = DECLARE;
        break;
      case T.Public:
        modifier = PUBLIC;
        break;
      case T.Protected:
        modifier = PROTECTED;
        break;
      case T.Private:
        modifier = PRIVATE;
        break;
      case T.Static:
        modifier = TREE_STATIC;
        break;
      case T.Abstract:
        modifier = ABSTRACT;
        break;
      case T.Override:
        modifier = OVERRIDE;
        break;
      case T.Readonly:
        modifier = READONLY;
        break;
      case T.Accessor:
      case T.Export:
      case T.Default:
      case T.Const:
      case T.In: {
        const isFollowedByKey = self.isFollowedByKey();
        if (isFollowedByKey === null) return null;
        if (isFollowedByKey) return null;
        return flags;
      }
      default:
        return flags;
    }
    const isFollowedByKey = self.isFollowedByKey();
    if (isFollowedByKey === null) return null;
    if (!isFollowedByKey) return flags;
    const isSecondAccessibility = (modifier & ACCESSIBILITY) !== 0 && (flags & ACCESSIBILITY) !== 0;
    if (require(modifier > flags && !isSecondAccessibility) === null) return null;
    if (require(modifier === TREE_STATIC || self.language.isTypescript) === null) return null;
    flags = (flags | modifier) >>> 0;
    parserPassKeyword(self);
  }
}

function parserClassMember(self: Pinned<Parser>, classFlags: u32, isDerived: boolean, firstName: usize): u32 | null {
  const start = self.lx.at.start;
  const kept = self.ctx & (FOR_INIT | AMBIENT);
  const isAmbient = parserHas(self, AMBIENT);
  if (self.lx.at.token === T.Static && parserPeek(self)[0] === T.OpenBrace) {
    if (require(!isAmbient) === null) return null;
    parserNext(self);
    const ctx = kept | SUPER_MEMBER | NEW_TARGET | NO_ARGUMENTS;
    const block = parserWith<u32>(self, ctx, p => parserBlockWithoutLabels(p, K.Block));
    if (block === null) return null;
    return parserAdd1(self, K.StaticBlock, start, block);
  }
  const decorators = parserOptionalDecorators(self);
  if (decorators === null) return null;
  const modifiers2 = parserModifiers(self);
  if (modifiers2 === null) return null;
  let flags: u32 = modifiers2;
  if (require(decorators === NONE || (flags & (ABSTRACT | DECLARE)) === 0) === null) return null;
  if (require((flags & OVERRIDE) === 0 || isDerived) === null) return null;
  if (require((flags & DECLARE) === 0 || ((flags & OVERRIDE) === 0 && !isAmbient)) === null) return null;
  if ((flags & ABSTRACT) !== 0) {
    if (require((classFlags & ABSTRACT) !== 0) === null) return null;
    if (require((flags & (PRIVATE | TREE_STATIC | DECLARE)) === 0) === null) return null;
  }
  if ((self.lx.at.token as T) === T.OpenBracket && parserIsIndexSignature(self)) {
    if (require((flags & ~(TREE_STATIC | READONLY)) === 0 && decorators === NONE) === null) return null;
    const id = parserIndexSignature(self, start, flags);
    if (id === null) return null;
    if (parserSemicolon(self) === null) return null;
    return parserExtend(self, id);
  }
  const methodPrefix = self.methodPrefix();
  if (methodPrefix === null) return null;
  let op: T = methodPrefix[0];
  const fnFlags = methodPrefix[1];
  const token = self.lx.at.token as T;
  let key: u32;
  let keyFlags: u32;
  if (token === T.PrivateName) {
    key = parserLeaf(self, K.PrivateName);
    keyFlags = 0;
  } else {
    const propertyKey = self.propertyKey();
    if (propertyKey === null) return null;
    key = propertyKey[0];
    keyFlags = propertyKey[1];
  }
  flags = (flags | keyFlags) >>> 0;
  const text = parserText(self, key);
  switch (token as T) {
    case T.PrivateName: {
      const notAllowed = ACCESSIBILITY | ABSTRACT | DECLARE;
      if (require((flags & (notAllowed | OVERRIDE)) === 0 && !isAmbient) === null) return null;
      if (require(!isText(text, "#constructor")) === null) return null;
      if (parserDeclarePrivateName(self, key, op, flags, firstName) === null) return null;
      break;
    }
    case T.Str:
      if (require(!(1 <= 4 && 4 <= text.length && (isText(cut(text, 1, 4), "con") || isText(cut(text, 1, 4), "pro")))) === null)
        return null;
      break;
    case T.Ident: {
      const all = TREE_STATIC as u32;
      if (require(!((flags & all) >>> 0 === all && isText(text, "prototype"))) === null) return null;
      break;
    }
  }
  if (parserEatSuffix(self, T.Question)) {
    if (parserRequireTypescript(self) === null) return null;
    if (require(!(op === T.Get || op === T.Set) && token !== T.Constructor) === null) return null;
    flags = (flags | OPTIONAL) >>> 0;
  }
  if (op === T.Unknown) {
    const token2 = self.lx.at.token;
    if (!(token2 === T.OpenParen || token2 === T.Lt)) {
      if (require(token !== T.Constructor) === null) return null;
      return parserField(self, start, key, flags, decorators);
    }
  }
  if (require((flags & (READONLY | DECLARE)) === 0) === null) return null;
  let ctx: u32 = SUPER_MEMBER;
  let owner: Owner = Owner.Method;
  if (token === T.Constructor) {
    if (require(op === T.Unknown && (flags & ~ACCESSIBILITY) === 0 && decorators === NONE) === null) return null;
    op = T.Constructor;
    owner = Owner.Constructor;
    if (isDerived) ctx = (ctx | SUPER_CALL) >>> 0;
  } else if (op === T.Unknown) {
    op = T.OpenParen;
  }
  const value = self.methodValue(op, fnFlags, ctx, owner);
  if (value === null) return null;
  const function_ = parserNode(self, value);
  if (require(op !== T.Constructor || (function_.b === NONE && function_.c === NONE)) === null) return null;
  if (
    self.tree.list(function_.list).some(x => parserNode(self, x).d !== NONE) &&
    require(function_.d !== NONE && (classFlags & DECLARATION) !== 0) === null
  )
    return null;
  if ((function_.d as u32) === NONE) {
    if (require(decorators === NONE) === null) return null;
    const t = op as T;
    const isAccessor = t === T.Get || t === T.Set;
    if (require(fnFlags === 0 && (token as T) !== T.PrivateName) === null) return null;
    let condition: boolean = !isAccessor || isAmbient;
    if (!condition) {
      const all = ABSTRACT as u32;
      condition = (flags & all) >>> 0 === all;
    }
    if (require(condition) === null) return null;
    if (parserSemicolon(self) === null) return null;
  } else {
    const all = ABSTRACT as u32;
    if (require((flags & all) >>> 0 !== all) === null) return null;
  }
  return parserAdd(self, K.Method, op, flags, start, [key, value, NONE, decorators]);
}

/** Makes `id` end with the previous token, a semicolon on the same line. */
function parserExtend(self: Pinned<Parser>, id: u32): u32 {
  const end = self.lx.at.prevEnd;
  const isAdjacent = end <= (parserNode(self, id).end + 1) >>> 0;
  parserUnsureIf(self, !isAdjacent);
  if (id < self.tree.nodes.length) self.tree.nodes.room[id] = self.tree.nodes.room[id].withEnd(end);
  return id;
}

function parserDeclarePrivateName(self: Pinned<Parser>, key: u32, op: T, flags: u32, firstName: usize): true | null {
  const kind = (op === T.Get ? GETTER : op === T.Set ? SETTER : GETTER | SETTER) | ((flags & TREE_STATIC) !== 0 ? STATIC : 0);
  if (firstName > self.buffers.privateNames.length) return null;
  const declared = subarray(self.buffers.privateNames.room, firstName, self.buffers.privateNames.length);
  const x = require(
    declared.length < 200 &&
      !declared.some(x => isSame(parserSlice(self, x[0]), parserText(self, key)) && (kind ^ x[1]) !== (GETTER | SETTER)),
  );
  if (x === null) return null;
  const name = parserNode(self, key).start;
  const name2 = parserNode(self, key).end;
  self.buffers.privateNames.push([[name, name2], kind]);
  return true;
}

function parserField(self: Pinned<Parser>, start: u32, key: u32, flags: u32, decorators: u32): u32 | null {
  const hasNoValue = (flags & (ABSTRACT | DECLARE)) !== 0 || parserHas(self, AMBIENT);
  if (self.lx.at.token === T.Bang && !parserNewlineBefore(self)) {
    if (require((flags & (OPTIONAL | TREE_STATIC)) === 0 && !hasNoValue) === null) return null;
    parserPass(self, Gap.None, Gap.Open);
    if (require((self.lx.at.token as T) === T.Colon) === null) return null;
    flags = (flags | DEFINITE) >>> 0;
  }
  const ty = parserOptionalTypeAnnotation(self);
  if (ty === null) return null;
  let value: u32 = NONE;
  if (parserEatInfix(self, T.Eq)) {
    if (require((flags & DEFINITE) === 0 && !hasNoValue) === null) return null;
    const ctx = SUPER_MEMBER | NEW_TARGET | NO_ARGUMENTS;
    const x = parserWith<u32>(self, ctx | (self.ctx & FOR_INIT), parserAssignment);
    if (x === null) return null;
    value = x;
  }
  if (parserSemicolon(self) === null) return null;
  parserOddIf(self, !self.style.hasSemicolons);
  return parserAdd(self, K.Field, T.Unknown, flags, start, [key, ty, value, decorators]);
}
