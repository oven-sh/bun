"use on demand";
"use among threads";
import { stripPrefixBytes, trimAsciiEnd } from "../../../../../rust/buf.ts";
import { cut, isAsciiLetter, isSame } from "../../../../../rust/bytes.ts";
import { holdsFor } from "../../../../../rust/core.ts";
import { pinned } from "../../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { contains, immutableLastIndexOfChar, indexOfCharUsize } from "../../../../bun-core/string/immutable.ts";
import { Gap, T, tIsIdentifier, tIsWord } from "../lexer.ts";
import { parserClass, parserDecorators } from "./class.ts";
import { type Parser, parserAssignment, parserExpression } from "./expression.ts";
import {
  AMBIENT,
  AWAIT,
  BEFORE_COLON,
  BREAK,
  CASE_ITEM,
  CONTINUE,
  FOR_INIT,
  MODULE_ITEM,
  NO_IN,
  RETURN,
  type Snapshot,
  parserAdd,
  parserAdd1,
  parserAdd2,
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
  parserIsTooHigh,
  parserKind,
  parserLeaf,
  parserLeave,
  parserListBase,
  parserNewlineBefore,
  parserNext,
  parserNode,
  parserOdd,
  parserOddIf,
  parserPassKeyword,
  parserPassOpenBrace,
  parserPeek,
  parserPush,
  parserRequireTypescript,
  parserRewind,
  parserSemicolon,
  parserSlice,
  parserSnapshot,
  parserString,
  parserTakeList,
  parserText,
  parserUnsure,
  parserUnsureIf,
  parserWith,
  parserWord,
  require,
} from "./index.ts";
import {
  parserHeritage,
  parserOptionalTypeAnnotation,
  parserOptionalTypeParameters,
  parserTy,
  parserTypeMembers,
  parserTypeName,
} from "./types.ts";
import {
  ABSTRACT,
  ASYNC,
  COMMENT,
  CONST,
  DECLARATION,
  DECLARE,
  DEFINITE,
  IN,
  K,
  NONE,
  ODD,
  OUT,
  PARENS,
  TYPE_ONLY,
  UNSURE,
} from "../tree.ts";

/** Replaces the tree with that of the next statement of the file. */
export function parserTopLevelStatement(self: Pinned<Parser>, allowsDirective: boolean): u32 | null {
  self.tree.clear();
  self.lx.forgetPast();
  self.ctx = MODULE_ITEM;
  if (self.language.allowsModuleSyntax) self.ctx = (self.ctx | AWAIT) >>> 0;
  if (self.language.isDeclarationFile) self.ctx = MODULE_ITEM | AMBIENT;
  self.links = 0;
  self.mayBeTooHigh = false;
  const id = parserListItem(self, allowsDirective);
  if (id === null) return null;
  if (require(!self.mayBeTooHigh || !parserIsTooHigh(self)) === null) return null;
  return id;
}

function parserListItem(self: Pinned<Parser>, allowsDirective: boolean): u32 | null {
  const outer = self.isUnsure;
  const outer2 = self.shorthandDefaults;
  const old = self.isAfterSkipped;
  self.isAfterSkipped = false;
  self.isUnsure = old;
  self.shorthandDefaults = 0;
  const before = pinned(parserSnapshot(self));
  const id2 = parserStatement(self, true);
  let id: u32;
  if (id2 !== null && self.shorthandDefaults === 0) {
    id = id2;
  } else {
    const beforeSkipStatement = parserSkipStatement(self, before);
    if (beforeSkipStatement === null) return null;
    id = beforeSkipStatement;
  }
  const node = parserNode(self, id);
  if (node.kind === K.ExprStmt && parserKind(self, node.a) === K.Str) {
    parserFlag(self, id, ODD);
    if (allowsDirective && !parserNode(self, node.a).has(PARENS)) {
      if (id >= self.tree.nodes.length) return null;
      self.tree.nodes.room[id] = self.tree.nodes.room[id].withKind(K.Directive);
    } else {
      parserUnsure(self);
    }
  }
  // `"use strict" as any`
  const holds = allowsDirective && holdsFor(parserText(self, id), all => all.length > 0 && (all[0] === 34 || all[0] === 39));
  parserUnsureIf(self, holds && parserKind(self, id) !== K.Directive);
  if (self.isUnsure) parserFlag(self, id, UNSURE);
  self.isUnsure = outer;
  self.shorthandDefaults = outer2;
  return id;
}

/**
 * Goes by the indentation to find the end of the statement at `before`. That's a guess, which is right if the real
 * parser finds statements in the same places and the file is formatted.
 */
function parserSkipStatement(self: Pinned<Parser>, before: Pinned<Snapshot>): u32 | null {
  "use cold";
  parserRewind(self, before);
  if (require(self.budget > 0) === null) return null;
  const src = self.lx.src;
  const start = self.lx.at.start;
  if (start > src.length) return null;
  const textBefore = cut(src, 0, start);
  const lastIndex = immutableLastIndexOfChar(textBefore, 10);
  const line = lastIndex !== null ? lastIndex + 1 : 0;
  if (line > textBefore.length) return null;
  const indentation = cut(textBefore, line);
  if (require(indentation.every(x => x === 32 || x === 9)) === null) return null;
  let at: usize = start;
  for (;;) {
    if (at > src.length) return null;
    const index = indexOfCharUsize(cut(src, at), 10);
    if (index === null) return null;
    at += index + 1;
    if (at > src.length) return null;
    const rest = cut(src, at);
    const rest2 = stripPrefixBytes(rest, indentation);
    const hasEnded = rest2 !== null ? !(rest2.length > 0) || isAsciiLetter(rest2[0]) : !(rest.length > 0 && rest[0] === 10);
    if (hasEnded) break;
  }
  if (!(start <= at && at <= src.length)) return null;
  const text = trimAsciiEnd(cut(src, start, at));
  const more = self.depth === 0 && contains(text, letters("export")) && (!self.language.isTypescript || contains(text, letters("default")));
  self.hasSkippedExport ||= more;
  self.lx.skipTo((start + (text.length >>> 0)) >>> 0);
  self.hasSkipped = true;
  self.isAfterSkipped = true;
  self.isUnsure = true;
  const id = parserAdd1(self, K.Empty, start, NONE);
  parserFlag(self, id, COMMENT);
  return id;
}

/** Up to a `}`, `case` or `default`. */
function parserStatements(self: Pinned<Parser>, allowsDirective: boolean): true | null {
  for (;;) {
    const token = self.lx.at.token;
    if (!!(token === T.CloseBrace || token === T.Case || token === T.Default)) break;
    const id = parserListItem(self, allowsDirective);
    if (id === null) return null;
    allowsDirective &&= parserKind(self, id) === K.Directive;
    parserPush(self, id);
  }
  return true;
}

function parserBlock(self: Pinned<Parser>, kind: K): u32 | null {
  const base = parserListBase(self);
  const start = self.lx.at.start;
  if (parserExpect(self, T.OpenBrace) === null) return null;
  if (parserStatements(self, kind === K.Body) === null) return null;
  if (require(parserEatSuffix(self, T.CloseBrace)) === null) return null;
  parserOddIf(self, kind !== K.Body || parserListBase(self) > base);
  const old = self.isAfterSkipped;
  self.isAfterSkipped = false;
  self.isUnsure ||= old;
  return parserAddList(self, kind, 0, start, base);
}

function parserStatement(self: Pinned<Parser>, isInList: boolean): u32 | null {
  if (parserEnter(self) === null) return null;
  const outer = self.ctx;
  self.ctx = (self.ctx & ~(MODULE_ITEM | CASE_ITEM)) >>> 0;
  const id = parserStatementInner(self, isInList, outer);
  if (id === null) return null;
  self.ctx = outer;
  parserLeave(self);
  return id;
}

function parserStatementInner(self: Pinned<Parser>, isInList: boolean, outer: u32): u32 | null {
  const { start, token } = self.lx.at;
  const isModuleItem = (outer & MODULE_ITEM) !== 0;
  const allowsUsing = isInList && (outer & CASE_ITEM) === 0 && (!isModuleItem || (self.depth === 1 && self.hasModuleSyntax));
  if (parserHas(self, AMBIENT)) return parserAmbientStatement(self, start, isModuleItem);
  switch (token) {
    case T.Const:
    case T.Let:
    case T.Var:
    case T.Function:
    case T.Class:
    case T.Enum:
      if (require(isInList || (token as T) === T.Var) === null) return null;
      return parserDeclaration(self, start, 0);
    case T.Async: {
      const peek2 = parserPeek(self);
      if (peek2[0] === T.Function && peek2[1] === false) {
        if (require(isInList) === null) return null;
        return parserDeclaration(self, start, 0);
      }
      break;
    }
    case T.Type:
    case T.Interface:
    case T.Abstract:
    case T.Declare:
    case T.Namespace:
    case T.Module:
      if (parserIsBeforeWordOrString(self)) {
        if (require(isInList) === null) return null;
        return parserDeclaration(self, start, 0);
      }
      break;
    case T.Using:
      if (parserIsBeforeWordOrString(self)) {
        if (require(allowsUsing) === null) return null;
        return parserUsingDeclaration(self, start, token);
      }
      break;
    case T.Await:
      if (parserPeek(self)[0] === T.Using) {
        if (require(allowsUsing && parserHas(self, AWAIT)) === null) return null;
        if (parserNextOnLine(self) === null) return null;
        return parserUsingDeclaration(self, start, token);
      }
      break;
    case T.Global:
    case T.Component:
    case T.Hook:
      if (parserIsBeforeWordOrString(self)) return null;
      break;
    case T.Return: {
      if (require(parserHas(self, RETURN)) === null) return null;
      parserPassKeyword(self);
      const token = self.lx.at.token;
      const hasEnded = token === T.Semicolon || token === T.CloseBrace || token === T.Eof;
      const x = hasEnded || parserNewlineBefore(self);
      let argument: u32;
      if (x) {
        argument = NONE;
      } else {
        const expression2 = parserExpression(self);
        if (expression2 === null) return null;
        argument = expression2;
      }
      if (parserSemicolon(self) === null) return null;
      return parserAdd1(self, K.Return, start, argument);
    }
    case T.If: {
      const test = parserKeywordAndCondition(self);
      if (test === null) return null;
      const yes = parserStatement(self, false);
      if (yes === null) return null;
      const eat2 = parserEat(self, T.Else);
      let no: u32;
      if (eat2) {
        const falseStatement = parserStatement(self, false);
        if (falseStatement === null) return null;
        no = falseStatement;
      } else {
        no = NONE;
      }
      parserOddIf(self, no !== NONE);
      return parserAdd(self, K.If, T.Unknown, 0, start, [test, yes, no, NONE]);
    }
    case T.OpenBrace:
      return parserBlock(self, K.Block);
    case T.For:
      return parserForStatement(self, start);
    case T.While: {
      const test = parserKeywordAndCondition(self);
      if (test === null) return null;
      const body = parserLoopBody(self);
      if (body === null) return null;
      return parserAdd2(self, K.While, start, test, body);
    }
    case T.Do: {
      parserNext(self);
      const body = parserLoopBody(self);
      if (body === null) return null;
      if (require(self.lx.at.token === T.While) === null) return null;
      const test = parserKeywordAndCondition(self);
      if (test === null) return null;
      if (parserSemicolon(self) === null) return null;
      return parserAdd2(self, K.DoWhile, start, body, test);
    }
    case T.Throw: {
      parserPassKeyword(self);
      if (require(!parserNewlineBefore(self)) === null) return null;
      const argument = parserExpression(self);
      if (argument === null) return null;
      if (parserSemicolon(self) === null) return null;
      return parserAdd1(self, K.Throw, start, argument);
    }
    case T.Break:
    case T.Continue: {
      let kind: K;
      let needs: u32;
      if ((token as T) === T.Break) {
        kind = K.Break;
        needs = BREAK;
      } else {
        kind = K.Continue;
        needs = CONTINUE;
      }
      parserPassKeyword(self);
      let label: u32 = NONE;
      if (self.lx.at.token === T.Ident && !parserNewlineBefore(self)) {
        label = parserLeaf(self, K.Ident);
        const isLoop = parserFindLabel(self, label);
        if (isLoop === null) return null;
        if (require(isLoop || kind === K.Break) === null) return null;
      }
      if (require(label !== NONE || parserHas(self, needs)) === null) return null;
      if (parserSemicolon(self) === null) return null;
      return parserAdd1(self, kind, start, label);
    }
    case T.Ident: {
      const at = self.lx.at.end;
      if (at < self.lx.src.length && self.lx.src[at] === ch(":")) return parserLabeledStatement(self, start);
      break;
    }
    case T.At:
      if (require(isInList) === null) return null;
      return parserDecoratedStatement(self, start, isModuleItem);
    case T.Try:
      return parserTryStatement(self, start);
    case T.Switch:
      return parserSwitchStatement(self, start);
    case T.Debugger:
      parserNext(self);
      if (parserSemicolon(self) === null) return null;
      return parserAdd1(self, K.Debugger, start, NONE);
    case T.Semicolon: {
      parserUnsureIf(self, isInList);
      const id = parserLeaf(self, K.Empty);
      parserOdd(self);
      return id;
    }
    case T.Export:
      if (require(isModuleItem && self.language.allowsModuleSyntax) === null) return null;
      self.hasModuleSyntax ||= self.depth === 1;
      return parserExport(self, start);
    case T.Import: {
      const x = parserPeek(self)[0];
      if (!(x === T.OpenParen || x === T.Dot)) {
        if (require(isModuleItem && self.language.allowsModuleSyntax) === null) return null;
        self.hasModuleSyntax ||= self.depth === 1;
        return parserImport(self, start);
      }
      break;
    }
  }
  const before = self.lx.at.prevOdd;
  const id = parserExpression(self);
  if (id === null) return null;
  const node = parserNode(self, id);
  if (node.kind === K.Assign && !node.has(ODD)) {
    self.lx.at.prevOdd = Math.max(before, start);
  } else {
    const nodeKind = node.kind;
    parserOddIf(self, nodeKind === K.As || nodeKind === K.Satisfies);
  }
  if (parserSemicolon(self) === null) return null;
  const mayContinueLine = !tIsWord(token) || parserKind(self, id) === K.Arrow;
  parserOddIf(self, !self.style.hasSemicolons && mayContinueLine);
  return parserAdd1(self, K.ExprStmt, start, id);
}

/** Returns whether it labels a loop. */
function parserFindLabel(self: Pinned<Parser>, name: u32): boolean | null {
  if (self.firstLabel > self.buffers.labels.length) return null;
  const labels = subarray(self.buffers.labels.room, self.firstLabel, self.buffers.labels.length);
  const result = labels.find(item => isSame(parserSlice(self, item[0]), parserText(self, name))) ?? null;
  return result !== null ? result[1] : null;
}

/** For the body of a function or a static block. */
export function parserBlockWithoutLabels(self: Pinned<Parser>, kind: K): u32 | null {
  "use inline";
  const outer = self.firstLabel;
  self.firstLabel = self.buffers.labels.length;
  const block = parserBlock(self, kind);
  self.firstLabel = outer;
  return block;
}

function parserLabeledStatement(self: Pinned<Parser>, start: u32): u32 | null {
  "use cold";
  const label = parserLeaf(self, K.Ident);
  if (require(parserFindLabel(self, label) === null) === null) return null;
  parserNext(self);
  const token = self.lx.at.token;
  const isLoop = token === T.For || token === T.While || token === T.Do;
  if (
    require(
      isLoop || holdsFor(self.lx.at.token, token => token === T.OpenBrace || token === T.If || token === T.Switch || token === T.Try),
    ) === null
  )
    return null;
  self.buffers.labels.push([[start, parserNode(self, label).end], isLoop]);
  const body = parserStatement(self, false);
  if (self.buffers.labels.length > 0) self.buffers.labels.pop();
  parserOdd(self);
  if (body === null) return null;
  return parserAdd2(self, K.Labeled, start, label, body);
}

function parserDecoratedStatement(self: Pinned<Parser>, start: u32, isModuleItem: boolean): u32 | null {
  "use cold";
  const decorators2 = parserDecorators(self);
  if (decorators2 === null) return null;
  const token = self.lx.at.token;
  let statement: u32;
  if (token === T.Class || token === T.Abstract) {
    const declaration2 = parserDeclaration(self, self.lx.at.start, 0);
    if (declaration2 === null) return null;
    statement = declaration2;
  } else if (token === T.Export) {
    if (require(isModuleItem && self.language.allowsModuleSyntax) === null) return null;
    self.hasModuleSyntax ||= self.depth === 1;
    const export_ = parserExport(self, self.lx.at.start);
    if (export_ === null) return null;
    const class_ = parserNode(self, parserNode(self, export_).a);
    if (require(class_.kind === K.Class && class_.has(DECLARATION)) === null) return null;
    if (require(!class_.has(DECLARE)) === null) return null;
    statement = export_;
  } else {
    return null;
  }
  return parserAdd2(self, K.Decorated, start, decorators2, statement);
}

function parserAmbientStatement(self: Pinned<Parser>, start: u32, isModuleItem: boolean): u32 | null {
  if (require(isModuleItem) === null) return null;
  const isTopLevel = self.depth === 1;
  switch (self.lx.at.token) {
    case T.Export:
      return parserExport(self, start);
    case T.Import:
      return parserImport(self, start);
    case T.Interface:
    case T.Type:
      return parserDeclaration(self, start, 0);
    case T.Declare:
      if (isTopLevel) return parserDeclaration(self, start, 0);
      return null;
  }
  if (isTopLevel) return null;
  return parserDeclaration(self, start, 0);
}

function parserIsBeforeWordOrString(self: Pinned<Parser>): boolean {
  const next = parserPeek(self)[0];
  return tIsWord(next) || next === T.Str || next === T.OpenBrace;
}

function parserKeywordAndCondition(self: Pinned<Parser>): u32 | null {
  parserPassKeyword(self);
  if (require(parserEatBetween(self, Gap.Space, T.OpenParen, Gap.None)) === null) return null;
  const test = self.expressionInBrackets();
  if (test === null) return null;
  if (require(parserEatSeparator(self, T.CloseParen)) === null) return null;
  return test;
}

function parserLoopBody(self: Pinned<Parser>): u32 | null {
  return parserWith<u32>(self, (self.ctx | BREAK | CONTINUE) >>> 0, (p: Pinned<Parser>): u32 | null => parserStatement(p, false));
}

/** Moves on to a token that has to be on the same line. */
function parserNextOnLine(self: Pinned<Parser>): true | null {
  "use inline";
  parserPassKeyword(self);
  return require(!parserNewlineBefore(self));
}

function parserDeclaration(self: Pinned<Parser>, start: u32, flags: u32): u32 | null {
  const token = self.lx.at.token;
  switch (token) {
    case T.Const:
      if (parserPeek(self)[0] === T.Enum) {
        parserNext(self);
        return parserEnumDeclaration(self, start, (flags | CONST) >>> 0);
      }
      break;
    case T.Let:
    case T.Var:
      break;
    case T.Async:
    case T.Function: {
      let flags2: u32 = (flags | DECLARATION) >>> 0;
      if ((token as T) === T.Async) {
        flags2 = (flags2 | ASYNC) >>> 0;
        if (parserNextOnLine(self) === null) return null;
        if (require(self.lx.at.token === T.Function) === null) return null;
      }
      const id = self.function(start, flags2);
      if (id === null) return null;
      if (require(parserNode(self, id).a !== NONE) === null) return null;
      return id;
    }
    case T.Class:
    case T.Abstract: {
      let flags2: u32 = (flags | DECLARATION) >>> 0;
      if ((token as T) === T.Abstract) {
        flags2 = (flags2 | ABSTRACT) >>> 0;
        if (parserRequireTypescript(self) === null) return null;
        if (parserNextOnLine(self) === null) return null;
        if (require(self.lx.at.token === T.Class) === null) return null;
      }
      const id = parserClass(self, start, flags2);
      if (id === null) return null;
      if (require(parserNode(self, id).a !== NONE) === null) return null;
      return id;
    }
    case T.Enum:
      return parserEnumDeclaration(self, start, flags);
    case T.Type:
      return parserTypeAlias(self, start, flags);
    case T.Interface:
      return parserInterface(self, start, flags);
    case T.Namespace:
    case T.Module:
      return parserModuleDeclaration(self, start, flags);
    case T.Global:
      if ((flags & DECLARE) !== 0) return parserModuleDeclaration(self, start, flags);
      return null;
    case T.Declare:
      if ((flags & DECLARE) === 0) {
        if (parserRequireTypescript(self) === null) return null;
        if (require(self.depth === 1) === null) return null;
        if (parserNextOnLine(self) === null) return null;
        return parserWith<u32>(self, AMBIENT, p => parserDeclaration(p, start, (flags | DECLARE) >>> 0));
      }
      return null;
    default:
      return null;
  }
  const base = parserListBase(self);
  if (parserDeclarators(self, false) === null) return null;
  if (parserSemicolon(self) === null) return null;
  const id = parserAdd(self, K.Var, token, flags, start, [NONE, NONE, NONE, NONE]);
  return parserTakeList(self, id, base);
}

/** At the `using`. `keyword` is the first token. */
function parserUsingDeclaration(self: Pinned<Parser>, start: u32, keyword: T): u32 | null {
  const base = parserListBase(self);
  for (;;) {
    if (parserNextOnLine(self) === null) return null;
    const { start, token: x } = self.lx.at;
    let condition: boolean;
    switch (x) {
      case T.Ident:
      case T.Get:
      case T.Set:
      case T.Out:
      case T.Hook:
        condition = true;
        break;
      default:
        condition = false;
    }
    if (require(condition) === null) return null;
    const name = parserLeaf(self, K.Ident);
    const ty = parserOptionalTypeAnnotation(self);
    if (ty === null) return null;
    if (require(parserEatInfix(self, T.Eq)) === null) return null;
    const value = parserAssignment(self);
    if (value === null) return null;
    const id = parserAdd(self, K.Declarator, T.Unknown, 0, start, [name, ty, value, NONE]);
    parserPush(self, id);
    if (self.lx.at.token !== T.Comma) break;
    parserUnsure(self);
  }
  if (parserSemicolon(self) === null) return null;
  const id = parserAdd(self, K.Var, keyword, 0, start, [NONE, NONE, NONE, NONE]);
  return parserTakeList(self, id, base);
}

/** At the `var`, `let` or `const`. */
function parserDeclarators(self: Pinned<Parser>, isInFor: boolean): true | null {
  const keyword = self.lx.at.token;
  parserPassKeyword(self);
  for (;;) {
    const start = self.lx.at.start;
    const pattern = self.bindingPattern();
    if (pattern === null) return null;
    const isName = parserKind(self, pattern) === K.Ident;
    let flags: u32 = 0;
    if (self.lx.at.token === T.Bang && !parserNewlineBefore(self)) {
      if (require(isName && !isInFor && keyword !== T.Const) === null) return null;
      if (require(!parserHas(self, AMBIENT)) === null) return null;
      parserNext(self);
      if (require((self.lx.at.token as T) === T.Colon) === null) return null;
      flags = DEFINITE;
    }
    const ty = parserOptionalTypeAnnotation(self);
    if (ty === null) return null;
    let value: u32 = NONE;
    if (parserEatInfix(self, T.Eq)) {
      if (require(flags === 0 && !parserHas(self, AMBIENT)) === null) return null;
      const assignment2 = parserAssignment(self);
      if (assignment2 === null) return null;
      value = assignment2;
    } else if (parserHas(self, AMBIENT)) {
      if (require(isName) === null) return null;
    } else if (keyword === T.Const || !isName) {
      if (require(isInFor && holdsFor(self.lx.at.token, token => token === T.In || token === T.Of)) === null) return null;
    }
    const id = parserAdd(self, K.Declarator, T.Unknown, flags, start, [pattern, ty, value, NONE]);
    parserPush(self, id);
    if (!parserEat(self, T.Comma)) return true;
  }
}

function parserForStatement(self: Pinned<Parser>, start: u32): u32 | null {
  parserNext(self);
  let flags: u32 = 0;
  if (parserEat(self, T.Await)) {
    if (require(parserHas(self, RETURN) || self.hasModuleSyntax) === null) return null;
    if (require(parserHas(self, AWAIT)) === null) return null;
    flags = ASYNC;
  }
  if (parserExpect(self, T.OpenParen) === null) return null;
  const { start: initStart, token: first } = self.lx.at;
  const id = parserWith<u32>(self, (self.ctx | NO_IN | FOR_INIT) >>> 0, (p: Pinned<Parser>): u32 | null => {
    switch (first) {
      case T.Semicolon:
        return NONE;
      case T.Const:
      case T.Let:
      case T.Var: {
        const base = parserListBase(p);
        if (parserDeclarators(p, true) === null) return null;
        const id = parserAdd(p, K.Var, first, 0, initStart, [NONE, NONE, NONE, NONE]);
        return parserTakeList(p, id, base);
      }
      case T.Async:
      case T.Using:
      case T.Await:
      case T.Of:
        return null;
      default:
        return parserExpression(p);
    }
  });
  if (id === null) return null;
  const token = self.lx.at.token;
  if (token === T.In || token === T.Of) {
    const idKind = parserKind(self, id);
    const list = self.tree.list(id);
    if (idKind === K.Var && list.length === 1) {
      const id = list[0];
      if (require(parserNode(self, id).b === NONE && parserNode(self, id).c === NONE) === null) return null;
      const isName = parserKind(self, parserNode(self, id).a) === K.Ident;
      if (require((token as T) === T.Of || isName) === null) return null;
    } else {
      if (idKind === K.Var) return null;
      if (self.toTarget(id) === null) return null;
      const kind2 = parserKind(self, id);
      const isPlain2 = kind2 === K.Ident || kind2 === K.Dot;
      parserUnsureIf(self, !isPlain2);
    }
    parserNext(self);
    let kind: K;
    let right: u32;
    if ((token as T) === T.Of) {
      const assignment2 = parserAssignment(self);
      if (assignment2 === null) return null;
      kind = K.ForOf;
      right = assignment2;
    } else {
      const expression2 = parserExpression(self);
      if (expression2 === null) return null;
      kind = K.ForIn;
      right = expression2;
    }
    if (require(flags === 0 || kind === K.ForOf) === null) return null;
    if (parserExpect(self, T.CloseParen) === null) return null;
    const body = parserLoopBody(self);
    if (body === null) return null;
    return parserAdd(self, kind, T.Unknown, flags, start, [id, right, body, NONE]);
  }
  if (require(flags === 0) === null) return null;
  if (parserExpect(self, T.Semicolon) === null) return null;
  const token2 = self.lx.at.token;
  let test: u32;
  if (token2 === T.Semicolon) {
    test = NONE;
  } else {
    const expression2 = parserExpression(self);
    if (expression2 === null) return null;
    test = expression2;
  }
  if (parserExpect(self, T.Semicolon) === null) return null;
  const token3 = self.lx.at.token;
  let update: u32;
  if (token3 === T.CloseParen) {
    update = NONE;
  } else {
    const expression2 = parserExpression(self);
    if (expression2 === null) return null;
    update = expression2;
  }
  if (parserExpect(self, T.CloseParen) === null) return null;
  const body = parserLoopBody(self);
  if (body === null) return null;
  return parserAdd(self, K.For, T.Unknown, 0, start, [id, test, update, body]);
}

function parserTryStatement(self: Pinned<Parser>, start: u32): u32 | null {
  parserNext(self);
  const block2 = parserBlock(self, K.Block);
  if (block2 === null) return null;
  let handler: u32 = NONE;
  let finalizer: u32 = NONE;
  const catchStart = self.lx.at.start;
  if (parserEat(self, T.Catch)) {
    let param: u32 = NONE;
    if (parserEat(self, T.OpenParen)) {
      const start = self.lx.at.start;
      const pattern = self.bindingPattern();
      if (pattern === null) return null;
      const ty = parserOptionalTypeAnnotation(self);
      if (ty === null) return null;
      if (require(ty === NONE || holdsFor(parserNode(self, ty).op, op => op === T.Any || op === T.UnknownWord)) === null) return null;
      param = parserAdd2(self, K.Param, start, pattern, ty);
      if (parserExpect(self, T.CloseParen) === null) return null;
    }
    const body = parserBlock(self, K.Block);
    if (body === null) return null;
    handler = parserAdd2(self, K.Catch, catchStart, param, body);
  }
  if (parserEat(self, T.Finally)) {
    const body = parserBlock(self, K.Block);
    if (body === null) return null;
    finalizer = body;
  }
  if (require(handler !== NONE || finalizer !== NONE) === null) return null;
  return parserAdd(self, K.Try, T.Unknown, 0, start, [block2, handler, finalizer, NONE]);
}

function parserSwitchStatement(self: Pinned<Parser>, start: u32): u32 | null {
  const discriminant = parserKeywordAndCondition(self);
  if (discriminant === null) return null;
  if (parserExpect(self, T.OpenBrace) === null) return null;
  const base = parserListBase(self);
  let hasDefault: boolean = false;
  while (!parserEat(self, T.CloseBrace)) {
    const start = self.lx.at.start;
    const eat2 = parserEat(self, T.Default);
    let test: u32;
    if (eat2) {
      const old = hasDefault;
      hasDefault = true;
      if (require(!old) === null) return null;
      test = NONE;
    } else {
      if (parserExpect(self, T.Case) === null) return null;
      const x = parserWith<u32>(self, (self.ctx | BEFORE_COLON) >>> 0, parserExpression);
      if (x === null) return null;
      test = x;
    }
    if (parserExpect(self, T.Colon) === null) return null;
    const base2 = parserListBase(self);
    const x = parserWith<true>(self, (self.ctx | BREAK | CASE_ITEM) >>> 0, (p: Pinned<Parser>): true | null => parserStatements(p, false));
    if (x === null) return null;
    const case_ = parserAdd1(self, K.Case, start, test);
    if (parserTakeList(self, case_, base2) === null) return null;
    parserPush(self, case_);
  }
  const id = parserAdd1(self, K.Switch, start, discriminant);
  return parserTakeList(self, id, base);
}

function parserSource(self: Pinned<Parser>): u32 | null {
  "use inline";
  if (require(parserEatInfix(self, T.From)) === null) return null;
  return parserString(self);
}

/** Adds an import or export, after its source. */
function parserEndWithAttributes(self: Pinned<Parser>, kind: K, op: T, flags: u32, start: u32, children: [u32, u32, u32, u32]): u32 | null {
  const base = parserListBase(self);
  if (self.lx.at.token === T.With && !parserNewlineBefore(self)) {
    if (require(flags === 0) === null) return null;
    parserNext(self);
    if (parserExpect(self, T.OpenBrace) === null) return null;
    if (parserExpect(self, T.Type) === null) return null;
    if (parserExpect(self, T.Colon) === null) return null;
    const value = parserString(self);
    if (value === null) return null;
    parserPush(self, value);
    if (parserExpect(self, T.CloseBrace) === null) return null;
    parserOdd(self);
  }
  if (parserSemicolon(self) === null) return null;
  const id = parserAdd(self, kind, op, flags, start, children);
  return parserTakeList(self, id, base);
}

function parserImport(self: Pinned<Parser>, start: u32): u32 | null {
  parserPassKeyword(self);
  let flags: u32 = 0;
  let default_: u32 = NONE;
  let namespace: u32 = NONE;
  let specifiers: u32 = NONE;
  if (self.lx.at.token === T.Str) {
    const source2 = parserString(self);
    if (source2 === null) return null;
    return parserEndWithAttributes(self, K.Import, T.Str, 0, start, [NONE, NONE, NONE, source2]);
  }
  if ((self.lx.at.token as T) === T.Type) {
    if (parserRequireTypescript(self) === null) return null;
    parserPassKeyword(self);
    const token = self.lx.at.token as T;
    if (require(!(token === T.From || token === T.Comma || token === T.Eq)) === null) return null;
    flags = TYPE_ONLY;
  }
  const token = self.lx.at.token as T;
  if (!(token === T.OpenBrace || token === T.Star)) {
    const name = parserBindingName(self);
    if (name === null) return null;
    default_ = name;
  }
  if (default_ === NONE || (flags === 0 && parserEatSeparator(self, T.Comma))) {
    if (parserEat(self, T.Star)) {
      if (require(parserEatInfix(self, T.As)) === null) return null;
      const name = parserBindingName(self);
      if (name === null) return null;
      namespace = name;
    } else {
      const trueSpecifiers = parserSpecifiers(self, true, flags);
      if (trueSpecifiers === null) return null;
      specifiers = trueSpecifiers;
      parserOddIf(self, default_ !== NONE && parserNode(self, specifiers).len === 0);
    }
  }
  const source2 = parserSource(self);
  if (source2 === null) return null;
  return parserEndWithAttributes(self, K.Import, T.Unknown, flags, start, [default_, namespace, specifiers, source2]);
}

function parserSpecifiers(self: Pinned<Parser>, isImport: boolean, outerFlags: u32): u32 | null {
  const base = parserListBase(self);
  const start = self.lx.at.start;
  if (require(self.lx.at.token === T.OpenBrace) === null) return null;
  parserPassOpenBrace(self);
  const flags = parserCommaList(self, T.CloseBrace, p => {
    const start = p.lx.at.start;
    let flags2: u32 = 0;
    if (p.lx.at.token === T.Type && tIsWord(parserPeek(p)[0])) {
      parserPassKeyword(p);
      if (require(outerFlags === 0 && (p.lx.at.token as T) !== T.As) === null) return null;
      if (parserRequireTypescript(p) === null) return null;
      flags2 = TYPE_ONLY;
    }
    const token = p.lx.at.token;
    const name = parserWord(p);
    if (name === null) return null;
    const infix = parserEatInfix(p, T.As);
    let alias: u32;
    if (infix && isImport) {
      const name = parserBindingName(p);
      if (name === null) return null;
      alias = name;
    } else if (infix) {
      const word2 = parserWord(p);
      if (word2 === null) return null;
      alias = word2;
    } else {
      alias = NONE;
    }
    const isBinding = tIsIdentifier(token) && token !== T.Eval;
    if (require(!isImport || alias !== NONE || isBinding) === null) return null;
    return parserAdd(p, K.Specifier, token, flags2, start, [name, alias, NONE, NONE]);
  });
  if (flags === null) return null;
  return parserAddList(self, K.Specifiers, flags, start, base);
}

function parserExport(self: Pinned<Parser>, start: u32): u32 | null {
  parserPassKeyword(self);
  let flags: u32 = 0;
  if (self.lx.at.token === T.Type) {
    const x = parserPeek(self)[0];
    if (x === T.OpenBrace || x === T.Star) {
      if (parserRequireTypescript(self) === null) return null;
      parserPassKeyword(self);
      flags = TYPE_ONLY;
    }
  }
  switch (self.lx.at.token) {
    case T.Star: {
      if (require(self.depth === 1) === null) return null;
      parserNext(self);
      const infix = parserEatInfix(self, T.As);
      let name: u32;
      if (infix) {
        const word2 = parserWord(self);
        if (word2 === null) return null;
        name = word2;
      } else {
        name = NONE;
      }
      if (parserExported(self, name) === null) return null;
      const source2 = parserSource(self);
      if (source2 === null) return null;
      if (parserSemicolon(self) === null) return null;
      return parserAdd(self, K.ExportAll, T.Unknown, flags, start, [name, NONE, NONE, source2]);
    }
    case T.OpenBrace: {
      if (require(self.depth === 1) === null) return null;
      const falseSpecifiers = parserSpecifiers(self, false, flags);
      if (falseSpecifiers === null) return null;
      const token = self.lx.at.token as T;
      let source: u32;
      if (token === T.From) {
        const source2 = parserSource(self);
        if (source2 === null) return null;
        source = source2;
      } else {
        source = NONE;
      }
      if (parserSemicolon(self) === null) return null;
      const end = parserNode(self, falseSpecifiers).len;
      for (let i = 0; i < end; i++) {
        const all = self.tree.list(falseSpecifiers);
        if (i >= all.length) return null;
        const it = parserNode(self, all[i]);
        if (require(source !== NONE || tIsIdentifier(it.op)) === null) return null;
        if (parserExported(self, it.b === NONE ? it.a : it.b) === null) return null;
      }
      return parserAdd(self, K.ExportNamed, T.Unknown, flags, start, [NONE, NONE, falseSpecifiers, source]);
    }
    case T.Default: {
      if (require(self.depth === 1 && !parserHas(self, AMBIENT)) === null) return null;
      const old = self.hasDefaultExport;
      self.hasDefaultExport = true;
      if (require(!old) === null) return null;
      parserNext(self);
      const value = parserDefaultExport(self);
      if (value === null) return null;
      return parserAdd1(self, K.ExportDefault, start, value);
    }
    default: {
      const declaration2 = parserDeclaration(self, self.lx.at.start, 0);
      if (declaration2 === null) return null;
      const node = parserNode(self, declaration2);
      const kind = node.kind;
      if (!self.language.isTypescript) {
        if (kind === K.Var) {
          const end = node.len;
          for (let i = 0; i < end; i++) {
            const all = self.tree.listOf(node);
            if (i >= all.length) return null;
            const declarator = all[i];
            if (parserExported(self, parserNode(self, declarator).a) === null) return null;
          }
        } else {
          if (parserExported(self, node.a) === null) return null;
        }
      }
      if (require(node.kind !== K.Module || node.op === T.Namespace) === null) return null;
      return parserAdd1(self, K.Export, start, declaration2);
    }
  }
}

function parserDefaultExport(self: Pinned<Parser>): u32 | null {
  const { start, token: x } = self.lx.at;
  switch (x) {
    case T.Function:
      return self.function(start, DECLARATION);
    case T.Async: {
      const peek2 = parserPeek(self);
      if (peek2[0] === T.Function && peek2[1] === false) {
        parserNext(self);
        return self.function(start, DECLARATION | ASYNC);
      }
      break;
    }
    case T.Class:
      return parserClass(self, start, DECLARATION);
    case T.Abstract:
    case T.Interface:
      if (tIsWord(parserPeek(self)[0])) return parserDeclaration(self, start, 0);
      break;
  }
  const assignment2 = parserAssignment(self);
  if (assignment2 === null) return null;
  if (parserSemicolon(self) === null) return null;
  return assignment2;
}

function parserExported(self: Pinned<Parser>, id: u32): true | null {
  const node = parserNode(self, id);
  const kind = node.kind;
  switch (kind) {
    case K.Ident:
      if (node.op === T.Default) {
        const old = self.hasDefaultExport;
        self.hasDefaultExport = true;
        if (require(!old) === null) return null;
        return true;
      }
      if (!self.language.isTypescript) {
        self.buffers.exports.push([node.start, node.end]);
        return true;
      }
      break;
    case K.ObjectPattern:
    case K.ArrayPattern: {
      const end = node.len;
      for (let i = 0; i < end; i++) {
        const all = self.tree.listOf(node);
        if (i >= all.length) return null;
        if (parserExported(self, all[i]) === null) return null;
      }
      return true;
    }
    case K.PatternProp:
      if (parserExported(self, node.b) === null) return null;
      return true;
    case K.AssignPattern:
    case K.Rest:
      if (parserExported(self, node.a) === null) return null;
      return true;
  }
  return true;
}

function parserTypeAlias(self: Pinned<Parser>, start: u32, flags: u32): u32 | null {
  if (parserRequireTypescript(self) === null) return null;
  if (parserNextOnLine(self) === null) return null;
  const name = parserTypeName(self);
  if (name === null) return null;
  const typeParams = parserOptionalTypeParameters(self, IN | OUT);
  if (typeParams === null) return null;
  if (require(parserEatInfix(self, T.Eq)) === null) return null;
  if (require(self.lx.at.token !== T.Intrinsic) === null) return null;
  const ty2 = parserTy(self);
  if (ty2 === null) return null;
  if (parserSemicolon(self) === null) return null;
  return parserAdd(self, K.TypeAlias, T.Unknown, flags, start, [name, typeParams, ty2, NONE]);
}

function parserInterface(self: Pinned<Parser>, start: u32, flags: u32): u32 | null {
  if (parserRequireTypescript(self) === null) return null;
  if (parserNextOnLine(self) === null) return null;
  const name = parserTypeName(self);
  if (name === null) return null;
  const typeParams = parserOptionalTypeParameters(self, IN | OUT);
  if (typeParams === null) return null;
  const base = parserListBase(self);
  if (self.lx.at.token === T.Extends) {
    if (parserHeritage(self) === null) return null;
  }
  const body = parserTypeMembers(self, K.TypeBody);
  if (body === null) return null;
  const id = parserAdd(self, K.Interface, T.Unknown, flags, start, [name, typeParams, body, NONE]);
  return parserTakeList(self, id, base);
}

function parserEnumDeclaration(self: Pinned<Parser>, start: u32, flags: u32): u32 | null {
  if (parserRequireTypescript(self) === null) return null;
  parserNext(self);
  const name = parserTypeName(self);
  if (name === null) return null;
  const base = parserListBase(self);
  if (parserExpect(self, T.OpenBrace) === null) return null;
  let needsValue: boolean = false;
  const x = parserWith<u32>(self, 0, p =>
    parserCommaList(p, T.CloseBrace, p2 => {
      const { start, token: x2 } = p2.lx.at;
      let name: u32;
      if (x2 === T.Str) {
        const name2 = parserString(p2);
        if (name2 === null) return null;
        const all = parserText(p2, name2);
        const first = 1 < all.length ? all[1] : 0;
        if (require(isAsciiLetter(first) && !(first === 73 || first === 78)) === null) return null;
        name = name2;
      } else {
        const word2 = parserWord(p2);
        if (word2 === null) return null;
        name = word2;
      }
      const eat2 = parserEat(p2, T.Eq);
      let value: u32;
      if (eat2) {
        const assignment2 = parserAssignment(p2);
        if (assignment2 === null) return null;
        value = assignment2;
      } else {
        value = NONE;
      }
      if (require(value !== NONE || !needsValue) === null) return null;
      const kind2 = parserKind(p2, value);
      needsValue = !(kind2 === K.None || kind2 === K.Num);
      return parserAdd2(p2, K.EnumMember, start, name, value);
    }),
  );
  if (x === null) return null;
  const id = parserAdd(self, K.Enum, T.Unknown, (flags | x) >>> 0, start, [name, NONE, NONE, NONE]);
  return parserTakeList(self, id, base);
}

function parserModuleDeclaration(self: Pinned<Parser>, start: u32, flags: u32): u32 | null {
  if (parserRequireTypescript(self) === null) return null;
  const keyword = self.lx.at.token;
  let name: u32;
  if (keyword === T.Global) {
    parserNext(self);
    name = NONE;
  } else if (keyword === T.Module) {
    if (require((flags & DECLARE) !== 0) === null) return null;
    if (parserNextOnLine(self) === null) return null;
    const string2 = parserString(self);
    if (string2 === null) return null;
    name = string2;
  } else {
    if (require(!parserHas(self, RETURN | BREAK)) === null) return null;
    if (parserNextOnLine(self) === null) return null;
    const typeName2 = parserTypeName(self);
    if (typeName2 === null) return null;
    name = typeName2;
  }
  const ctx = (self.ctx & AMBIENT) | MODULE_ITEM;
  const body = parserWith<u32>(self, ctx, p => parserBlock(p, K.ModuleBlock));
  if (body === null) return null;
  return parserAdd(self, K.Module, keyword, flags, start, [name, body, NONE, NONE]);
}
