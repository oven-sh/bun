"use on demand";
"use among threads";
import { NOTHING } from "../../../../rust/bytes.ts";
import { holdsFor, orderOf, unreachable } from "../../../../rust/core.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { partitionPoint, pinned, searchBy } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { ATOM_NONE, KNOWN_this, type SemaAtom, atomIsNone, atomIsSome, empty } from "../../atom.ts";
import {
  DIAGNOSTIC_NO_LENGTH,
  DIRECTIVE_IN_FUNCTION,
  type DecoratorOwner,
  DecoratorOwnerKind,
  DiagnosticKind,
  EMPTY_SPAN,
  EXPR_ID_NONE,
  type ExprId,
  ExprKindTag,
  FLAGS_ABSTRACT,
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FLAGS_CONST,
  FLAGS_DEFAULT,
  FLAGS_EXPORT,
  FLAGS_GENERATOR,
  FLAGS_IN,
  FLAGS_MISSING_BODY,
  FLAGS_OPTIONAL,
  FLAGS_OUT,
  FLAGS_OVERRIDE,
  FLAGS_PARAMETER_PROPERTY,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_PUBLIC,
  FLAGS_READONLY,
  FLAGS_REST,
  FLAGS_STATIC,
  type Flags,
  type FnBody,
  FnBodyKind,
  type FnId,
  FnKind,
  Func,
  LEFT_OUT,
  type Modifier,
  type ModifierId,
  ModifierKindTag,
  ODD_ACCESSOR,
  PARAM_ID_NONE,
  Param,
  type ParamId,
  type PatId,
  PatKindTag,
  SUSPENDS_IN_PARAMETERS,
  Span,
  type StmtId,
  StmtKindTag,
  TYPE_NODE_ID_NONE,
  TYPE_PARAMETER_MODIFIER,
  TextRange,
  type TypeNodeId,
  TypeNodeKindTag,
  TypeParam,
  type TypeParamId,
  endOfExpr_Growable,
  equalsModifierKind,
  fileInAddFn,
  fileInAddParam,
  fileInPat,
  fileInSetParamModifiers,
  hasBody,
  modifierText,
} from "../../hir.ts";
import { Rejection } from "../index.ts";
import { addPat, finishListElements, paramAsNode, typeParamAsNode } from "./comments.ts";
import { Declares, closeScope, declare, noteParameters, openFunction } from "./declared.ts";
import type { Parser } from "./expr.ts";
import { flowReturnTypeOfArrowFunction, flowTypeParameters } from "./flow.ts";
import {
  AMBIENT,
  AWAIT,
  CLASS_MEMBER,
  DECORATOR,
  IN_LOOP,
  IN_SWITCH,
  OUTSIDE_BODIES,
  TOP_LEVEL,
  TYPE,
  YIELD,
  ambient,
  canParseSemicolon,
  disallowInIfClearedByBrackets,
  discardNodes,
  eat,
  enterContext,
  expect,
  expectMatching,
  fail,
  firstParseIsOff,
  flag,
  hasContext,
  hasFailed,
  identifierOrPattern,
  isBindingIdentifier,
  isFlow,
  isFollowedBy,
  isIdentifier,
  isInList,
  isTooDeep,
  lookAhead,
  missingBindingIdentifier,
  next,
  nextAfterName,
  noteIdentifier,
  noteStrayDecorators,
  parserCheckpoint,
  readsJsdoc,
  recovers,
  reject,
  report,
  semicolon,
  takeAsName,
  tryParse,
} from "./index.ts";
import { jsError, jsErrorAtType } from "./js-syntax.ts";
import { functionJsdoc, parametersJsdoc } from "./jsdoc.ts";
import {
  TypeName,
  arrowAfterLineBreak,
  checkFunctionLikeOxc,
  checkTypeNameLikeOxc,
  emptyTypeParameters as oxcEmptyTypeParameters,
  parserIsOddFunction,
  thisAfterParameter,
} from "./oxc.ts";
import {
  ListKind,
  continuesWithoutComma,
  enterList,
  error,
  errorAtToken,
  expected,
  failUnlessRecovering,
  isAtElement,
  isStartOfStatement,
  leaveList,
  missingExpression,
  missingIdentifier,
  rangeOfToken,
} from "./recover.ts";
import { Prologue, flagEarlyError, isStrictBody, textStartAfterModifiers } from "./runtime-syntax.ts";
import { findEndOfBlock } from "./skipped-blocks.ts";
import {
  ModifiersOf,
  type Start,
  addStmt,
  equalsAfterBlock,
  modifiers as stmtModifiers,
  optionalInitializer,
  parserStart,
  statementsUntilCloseBrace,
  takeModifiers,
} from "./stmt.ts";
import { isStartOfType, parserTy, typeAnnotation, typeOrTypePredicate } from "./ty.ts";
import { TokenT, tIsModifier } from "../token.ts";

/** `Tristate` */
const enum Tristate {
  False,
  True,
  Unknown,
}

/** `allowAmbiguity` */
const enum Ambiguity {
  Allowed,
  /** Anything that isn't definitely a parameter list is rejected. */
  Disallowed,
}

/** Returns the context bits for the parameters and body of a function with `flags`. */
function signatureContext(flags: Flags): u32 {
  "use inline";
  let context: u32 = 0;
  if ((flags & FLAGS_GENERATOR) !== 0) context = (context | YIELD) >>> 0;
  if ((flags & FLAGS_ASYNC) !== 0) context = (context | AWAIT) >>> 0;
  return context;
}

/** `parseFunctionDeclaration` */
export function functionDeclaration<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  base: usize,
  flags: Flags,
): StmtId {
  // For `default function f() {}` without `export`, `default` is only recorded in the modifiers.
  const flags2 = (flags & FLAGS_EXPORT) !== 0 ? flags : (flags & ~FLAGS_DEFAULT) >>> 0;
  const textStart = textStartAfterModifiers(self, base);
  next(self);
  let fnFlags: Flags = (ambient(self) | (flags2 & (FLAGS_EXPORT | FLAGS_DEFAULT | FLAGS_ASYNC))) >>> 0;
  if (eat(self, TokenT.Asterisk)) fnFlags = (fnFlags | FLAGS_GENERATOR) >>> 0;
  let name: u32;
  let namePos: u32;
  if (isBindingIdentifier(self)) {
    const { atom: name2, start: name3 } = self.lx;
    noteIdentifier(self, name2, name3);
    nextAfterName(self);
    name = name2;
    namePos = name3;
  } else if (
    (self.lx.token === TokenT.LessThan || ((self.lx.token as TokenT) === TokenT.OpenParen && (flags2 & FLAGS_AMBIENT) !== 0)) &&
    self.isTypescriptForOxc
  ) {
    // `declare function ();`, `function <T>() {}`: oxc doesn't require a name there.
    name = ATOM_NONE;
    namePos = self.lx.start;
  } else if ((flags2 & FLAGS_DEFAULT) === 0) {
    const full = self.lx.fullStart;
    const name2 = missingIdentifier(self, 0, 0);
    if (name2[0] === empty) {
      name = empty;
      namePos = full;
    } else {
      name = name2[0];
      namePos = name2[1];
    }
  } else {
    // An unnamed default export is positioned at `export`.
    const modifiers: Lasting<Modifier[]> =
      base <= self.s.modifiers.length ? subarray(self.s.modifiers.room, base, self.s.modifiers.length) : [];
    let found: Modifier | null = null;
    for (let i = modifiers.length - 1; i >= 0; i--) {
      const modifier = modifiers[i];
      if (equalsModifierKind(modifier.kind, { kind: ModifierKindTag.Keyword, value: FLAGS_EXPORT })) {
        found = modifier;
        break;
      }
    }
    name = ATOM_NONE;
    namePos = found !== null ? found.pos : start.pos;
  }
  if (atomIsSome(name)) declare(self, name, Declares.Function);
  const func = functionRest(self, FnKind.Decl, fnFlags, name, namePos, start.pos);
  self.f.fns.room[func] = self.f.fns.room[func].withTextStart(textStart);
  const modifiers = takeModifiers(self, base);
  return addStmt(self, { kind: StmtKindTag.Fn, value: func }, start, modifiers);
}

/** `parseFunctionExpression` */
export function functionExpression<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): ExprId {
  const start = self.lx.start;
  let flags: Flags = 0;
  if (eat(self, TokenT.Async)) flags = (flags | FLAGS_ASYNC) >>> 0;
  expect(self, TokenT.Function);
  if (eat(self, TokenT.Asterisk)) flags = (flags | FLAGS_GENERATOR) >>> 0;
  // Its name is parsed in its body's context.
  const cleared = YIELD | AWAIT | TOP_LEVEL;
  const saved = enterContext(self, signatureContext(flags), cleared);
  let name: SemaAtom = ATOM_NONE;
  let namePos: u32 = start;
  if (isBindingIdentifier(self)) {
    const next = self.lx.start;
    name = self.lx.atom;
    namePos = next;
    noteIdentifier(self, name, namePos);
    nextAfterName(self);
  }
  self.context = saved;
  const savedEnterContext = enterContext(self, 0, DECORATOR);
  const func = functionRest(self, FnKind.Expr, flags, name, namePos, start);
  self.context = savedEnterContext;
  if (!hasBody(self.f.fns.room[func])) failUnlessRecovering(self);
  if (readsJsdoc(self)) functionJsdoc(self, func, start);
  return self.finishExpr({ kind: ExprKindTag.Fn, value: func }, start);
}

/** Parses a function from its type parameters to the end of its body. */
export function functionRest<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  kind: FnKind,
  flags: Flags,
  name: SemaAtom,
  namePos: u32,
  start: u32,
): FnId {
  "use inline";
  // "'{' or ';' expected."
  const code = kind === FnKind.Decl ? 1144 : 1005;
  return functionRestWithErrorCode(self, code, kind, flags, [name, namePos], start);
}

/**
 * Like `functionRest`. `code` is the error reported at a token that's neither the body's `{` nor a `;` in its
 * place.
 */
export function functionRestWithErrorCode<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  code: u32,
  kind: FnKind,
  flags: Flags,
  given: [SemaAtom, u32],
  start: u32,
): FnId {
  const [name, namePos] = given;
  // In oxc, `await` and `yield` inside a type mean what they mean around the type. So for oxc the type parameters
  // and the return type are parsed in the function's context.
  const outer = self.context;
  if (self.options.dialect.oxc) {
    const cleared = YIELD | AWAIT | TOP_LEVEL;
    self.context = ((outer & ~cleared) | signatureContext(flags)) >>> 0;
  }
  const typeParams = typeParameters(self);
  // `createMissingList`
  const anchor = self.lx.token === TokenT.OpenParen ? self.lx.start : Math.max(self.lx.fullStart - 1, 0);
  const oddParameters = self.oddParameters;
  const [thisParam, params]: [ParamId, Span<ParamId>] = parameters(self, signatureContext(flags));
  noteOddAccessorParameters(self, kind, params);
  const token = self.lx.token;
  let ret: TypeNodeId;
  if (token === TokenT.Colon) {
    next(self);
    ret = typeOrTypePredicate(self);
  } else {
    ret = TYPE_NODE_ID_NONE;
  }
  self.context = outer;
  // `parseFunctionBlockOrSemicolon`
  let body: FnBody;
  let open: u32;
  if (self.lx.token === TokenT.OpenBrace) {
    noteParameters(self, typeParams, params);
    const block = functionBlock(self, signatureContext(flags), Prologue.Directives);
    body = block[0];
    open = block[1];
  } else if (kind === FnKind.Expr || (recovers(self) && !canParseSemicolon(self))) {
    // `parseBlock` without its `{`
    if (code === 1005) expected(self, TokenT.OpenBrace);
    else errorAtToken(self, code, []);
    flags = (flags | FLAGS_MISSING_BODY) >>> 0;
    body = { kind: FnBodyKind.None };
    open = 0;
  } else {
    // Flow only allows a function without a body in an ambient context.
    if (isFlow(self) && !hasContext(self, AMBIENT)) fail(self);
    semicolon(self);
    body = { kind: FnBodyKind.None };
    open = 0;
  }
  // Without a body, the whole function is reported instead.
  if (self.options.isJavascript && (body.kind !== FnBodyKind.None || (flags & FLAGS_MISSING_BODY) !== 0)) jsErrorAtType(self, ret, 8010);
  const isStrict = isStrictBody(self, body);
  const func = fileInAddFn(
    self.f,
    new Func(kind, flags, name, namePos, typeParams, params, thisParam, ret, body, anchor, start, start, isStrict, isStrict),
  );
  if (body.kind === FnBodyKind.Block) self.f.bodyStarts.push([func, open]);
  if (parserIsOddFunction(self, [kind, flags], [oddParameters, thisParam], body)) checkFunctionLikeOxc(self, func, open);
  return func;
}

/** `parseFunctionBlock`, at the `{`. Returns the body and the position of the `{`. */
export function functionBlock<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  context: u32,
  prologue: Prologue,
): [FnBody, u32] {
  const open = self.lx.start;
  const cleared = YIELD | AWAIT | TOP_LEVEL | DECORATOR | CLASS_MEMBER;
  const cleared2 = cleared | IN_LOOP | IN_SWITCH | OUTSIDE_BODIES;
  const cleared3 = (cleared2 | disallowInIfClearedByBrackets(self)) >>> 0;
  const saved = enterContext(self, context, cleared3);
  const hadAwaitIdentifier = self.hasAwaitIdentifier;
  if (self.options.skipsFunctionBlocks && self.lx.token === TokenT.OpenBrace) {
    const close = findEndOfBlock(self.lx.src, open);
    if (close !== null) {
      self.f.rareSyntax = (self.f.rareSyntax | LEFT_OUT) >>> 0;
      self.lx.startAt(close >>> 0);
    }
  }
  // `null` only for a block that recovery parses without its `{`.
  const openAt = expect(self, TokenT.OpenBrace) ? open : null;
  if (self.lx.token === TokenT.String) self.f.rareSyntax = (self.f.rareSyntax | DIRECTIVE_IN_FUNCTION) >>> 0;
  openFunction(self);
  const list = statementsUntilCloseBrace(self, prologue);
  closeScope(self);
  self.context = saved;
  self.hasAwaitIdentifier = hadAwaitIdentifier;
  expectMatching(self, [TokenT.OpenBrace, TokenT.CloseBrace], openAt);
  if (self.lx.token === TokenT.Equals) equalsAfterBlock(self);
  return [{ kind: FnBodyKind.Block, value: list }, open];
}

/**
 * `checkGrammarTypeParameterList`, for a list from `lessThan` to the current token that has no parameters but
 * isn't literally `<>`. The checker finds `<>` in the text.
 */
function emptyTypeParameters<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, lessThan: u32): void {
  "use cold";
  if (self.lx.token !== TokenT.GreaterThan || self.lx.fullStart !== (lessThan + 1) >>> 0) {
    flagEarlyError(self, 1098, [lessThan, (self.lx.start + 1) >>> 0], []);
  }
}

/** `parseTypeParameters` */
export function typeParameters<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): Span<TypeParamId> {
  if (self.lx.token !== TokenT.LessThan) return EMPTY_SPAN;
  if (isFlow(self)) return flowTypeParameters(self);
  const lessThan = self.lx.start;
  next(self);
  const base = self.s.typeParams.length;
  const lists = enterList(self, ListKind.TypeParameters);
  while (isInList(self, TokenT.GreaterThan) && isAtElement(self, ListKind.TypeParameters)) {
    // `isListElement`
    const token = self.lx.token as TokenT;
    if (!(token === TokenT.In || token === TokenT.Const) && !isIdentifier(self)) fail(self);
    // `parseTypeParameter`
    const { fullStart: element, start } = self.lx;
    const modifiers = self.s.modifiers.length;
    const modifier = tIsModifier(self.lx.token);
    let flags: Flags;
    if (modifier) {
      self.f.rareSyntax = (self.f.rareSyntax | TYPE_PARAMETER_MODIFIER) >>> 0;
      flags = stmtModifiers(self, ModifiersOf.TypeParameter);
    } else {
      flags = 0;
    }
    // The checker reports the other modifiers from the modifier list.
    const flags2 = (flags & (FLAGS_IN | FLAGS_OUT | FLAGS_CONST)) >>> 0;
    let name: u32;
    let pos: u32;
    let start2: u32;
    if (isIdentifier(self)) {
      if ((self.lx.token as TokenT) !== TokenT.Identifier && self.isTypescriptForOxc) checkTypeNameLikeOxc(self, TypeName.TypeParameter);
      const { atom: name2, start: pos2 } = self.lx;
      noteIdentifier(self, name2, pos2);
      if (!firstParseIsOff(self) && (self.lx.token as TokenT) === TokenT.Await) self.noteAwaitAsAName();
      nextAfterName(self);
      name = name2;
      pos = pos2;
      start2 = start;
    } else {
      const missingName = missingNameOfTypeParameter(self, start);
      name = missingName[0];
      pos = missingName[1];
      start2 = missingName[2];
    }
    const eat2 = eat(self, TokenT.Extends);
    let constraint: TypeNodeId;
    if (eat2 && !isStartOfType(self) && self.isStartOfExpression()) {
      expressionInPlaceOfConstraint(self);
      constraint = TYPE_NODE_ID_NONE;
    } else if (eat2) {
      constraint = parserTy(self);
    } else {
      constraint = TYPE_NODE_ID_NONE;
    }
    const default_ = eat(self, TokenT.Equals) ? parserTy(self) : TYPE_NODE_ID_NONE;
    const end = self.lx.fullStart;
    const modifiers2 = takeModifiers(self, modifiers);
    self.s.typeParams.push(new TypeParam(name, pos, start2, end, constraint, default_, flags2, modifiers2));
    if (!eat(self, TokenT.Comma) && !continuesWithoutComma(self, ListKind.TypeParameters, element)) break;
  }
  leaveList(self, lists);
  if (recovers(self) && self.s.typeParams.length === base) emptyTypeParameters(self, lessThan);
  if (self.s.typeParams.length === base && (self.lx.token as TokenT) === TokenT.GreaterThan && self.isTypescriptForOxc) {
    const list = self.lx.end;
    oxcEmptyTypeParameters(self.f.diagnostics, [lessThan, list]);
  }
  if (self.options.isJavascript && (self.s.typeParams.length - base >= 2 || self.s.typeParams.length - base === 1)) {
    const first = self.s.typeParams.room[base];
    const last =
      self.s.typeParams.length - base >= 2
        ? self.s.typeParams.room[self.s.typeParams.length - 1]
        : self.s.typeParams.length - base === 1
          ? self.s.typeParams.room[base]
          : unreachable();
    jsError(self, [first.start, last.end], 8004, NOTHING);
  } else if (self.isEcmascript) {
    if (self.options.dialect.oxc) {
      // As with a non-empty list, the error is at whatever follows the `<`.
      jsError(self, [(lessThan + 1) >>> 0, DIAGNOSTIC_NO_LENGTH], 8004, NOTHING);
    } else {
      report(self);
    }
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

/**
 * `parseIdentifier` in `parseTypeParameter`, at a token that isn't an identifier. Returns the name, its position
 * and the new `start`.
 */
function missingNameOfTypeParameter<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: u32,
): [SemaAtom, u32, u32] {
  "use cold";
  const { fullStart: full, start: token } = self.lx;
  // Without modifiers the type parameter consists only of the name, at `nodePos()`.
  const identifier = missingIdentifier(self, 0, 0);
  if (identifier[0] === empty && start === token) return [empty, full, full];
  if (identifier[0] === empty) return [empty, full, start];
  const [name, pos] = identifier;
  return [name, pos, start];
}

/**
 * `parseUnaryExpressionOrHigher` in `parseTypeParameter`: the tree has nowhere to store the expression, so it's
 * discarded.
 */
function expressionInPlaceOfConstraint<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use cold";
  if (!recovers(self)) {
    fail(self);
    return;
  }
  if (isTooDeep(self)) return;
  // `checkTypeParameter`
  flag(self, DiagnosticKind.Grammar, 1110, rangeOfToken(self), []);
  const before = pinned(parserCheckpoint(self));
  const strays = self.s.strayDecorators.length;
  self.unaryExpression();
  self.s.strayDecorators.truncate(strays);
  discardNodes(self, before);
}

/**
 * `parseParameters`, at the `(`. Returns the `this` parameter and the other parameters. `context` is the
 * function's context.
 */
export function parameters<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  context: u32,
): [ParamId, Span<ParamId>] {
  "use inline";
  return parametersIf(self, context, Ambiguity.Allowed) ?? [PARAM_ID_NONE, EMPTY_SPAN];
}

/** Like `parameters`, with the ambiguity handling of `parseParenthesizedArrowFunctionExpression`. */
function parametersIf<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  context: u32,
  ambiguity: Ambiguity,
): [ParamId, Span<ParamId>] | null {
  // `createMissingList`
  if (!expect(self, TokenT.OpenParen)) return ambiguity === Ambiguity.Allowed ? [PARAM_ID_NONE, EMPTY_SPAN] : null;
  const list = parameterListIf(self, context, TokenT.CloseParen, ambiguity);
  if (list === null) return null;
  if (!expect(self, TokenT.CloseParen) && ambiguity === Ambiguity.Disallowed) return null;
  // `GetThisParameter`: the first parameter, if it's named `this`.
  const at = list.start;
  const first = at < self.f.params.length && !list.isEmpty() ? self.f.params.room[at] : null;
  const name = first !== null ? (first.pat < self.f.pats.length ? self.f.pats.room[first.pat] : null) : null;
  return name !== null && name.kind.kind === PatKindTag.Ident && name.kind.value === KNOWN_this
    ? [list.start, Span.new((list.start + 1) >>> 0, (list.len - 1) >>> 0)]
    : [PARAM_ID_NONE, list];
}

/** Sets `rare::ODD_ACCESSOR`. Call after parsing a function's parameters. */
export function noteOddAccessorParameters<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  kind: FnKind,
  params: Span<ParamId>,
): void {
  "use inline";
  const at = params.start;
  const first = at < self.f.params.length ? self.f.params.room[at] : null;
  const isOdd =
    kind === FnKind.Getter
      ? !params.isEmpty()
      : kind === FnKind.Setter && (params.len !== 1 || (first !== null && (first.flags & FLAGS_REST) !== 0));
  if (isOdd) self.f.rareSyntax = (self.f.rareSyntax | ODD_ACCESSOR) >>> 0;
}

/** `parseParametersWorker` */
export function parameterList<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  context: u32,
  close: TokenT,
): Span<ParamId> {
  return parameterListIf(self, context, close, Ambiguity.Allowed) ?? EMPTY_SPAN;
}

/**
 * Sets `hir::File.mayBindAParameterTwice`. Call after parsing two or more parameters, which are on the stack
 * from `base` on.
 */
function noteDuplicateParameterNames<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  base: usize,
): void {
  const params: Lasting<Param[]> = base <= self.s.params.length ? subarray(self.s.params.room, base, self.s.params.length) : [];
  const pats = self.f.pats;
  // Don't compare all pairs in a long list.
  if (params.length > 8) {
    self.f.mayBindAParameterTwice = true;
    return;
  }
  let rest: Lasting<Param[]> = params;
  while (rest.length >= 1) {
    const first = rest[0];
    const others = subarray(rest, 1);
    const at = first.pat;
    const pat = at < pats.length ? pats.room[at] : null;
    const name = pat !== null && pat.kind.kind === PatKindTag.Ident ? pat.kind.value : ATOM_NONE;
    let none = atomIsNone(name);
    if (!none) {
      const found = others.some(item => {
        const at = item.pat;
        const pat = at < pats.length ? pats.room[at] : null;
        let atom: SemaAtom;
        if (pat !== null && pat.kind.kind === PatKindTag.Ident) {
          atom = pat.kind.value;
        } else {
          // Names bound by a pattern aren't checked here.
          atom = ATOM_NONE;
        }
        return atom === name;
      });
      none = found;
    }
    if (none) {
      self.f.mayBindAParameterTwice = true;
      return;
    }
    rest = others;
  }
}

/**
 * `parseParametersWorker`. Returns `null` if this isn't a parameter list. The speculative parse in progress then
 * rolls back what was built.
 */
function parameterListIf<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  context: u32,
  close: TokenT,
  ambiguity: Ambiguity,
): Span<ParamId> | null {
  const outerAwait = self.context & AWAIT;
  // oxc parses the parameters of a signature inside a type in the context around the type. At the top level, an
  // `await` there is treated like one outside the type.
  const hasContext2 = hasContext(self, TYPE);
  const cleared =
    hasContext2 && self.options.dialect.oxc
      ? self.clearedInTypes
      : hasContext2
        ? (self.clearedInTypes | TOP_LEVEL) >>> 0
        : YIELD | AWAIT | TOP_LEVEL;
  const cleared2 = (cleared | disallowInIfClearedByBrackets(self)) >>> 0;
  const saved = enterContext(self, context, cleared2);
  const suspensions = self.suspensions;
  const base = self.s.params.length;
  const modifiers = self.s.paramModifiers.length;
  const decorators = self.s.decorators.length;
  const lists = enterList(self, ListKind.Parameters);
  while (isInList(self, close) && isAtParameter(self)) {
    const element = self.lx.fullStart;
    if (!parameter(self, base, outerAwait, ambiguity)) return null;
    if (!eat(self, TokenT.Comma) && !continuesWithoutComma(self, ListKind.Parameters, element)) break;
  }
  leaveList(self, lists);
  self.context = saved;
  if (self.suspensions !== suspensions) self.f.rareSyntax = (self.f.rareSyntax | SUSPENDS_IN_PARAMETERS) >>> 0;
  if (self.s.params.length > base + 1) noteDuplicateParameterNames(self, base);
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
  const params = Span.new<ParamId>(start, len);
  const end = self.s.paramModifiers.length;
  for (let index = modifiers; index < end; index++) {
    const [param, list] = self.s.paramModifiers.room[index];
    fileInSetParamModifiers(self.f, params.at(param), list);
  }
  self.s.paramModifiers.truncate(modifiers);
  const end2 = self.s.decorators.length;
  for (let index = decorators; index < end2; index++) {
    const [param, decorator] = self.s.decorators.room[index];
    const owner: DecoratorOwner = { kind: DecoratorOwnerKind.Param, value: params.at(param) };
    self.f.decorators.push([owner, decorator]);
  }
  self.s.decorators.truncate(decorators);
  if (readsJsdoc(self)) {
    // `withJSDoc` for a parameter runs in the list's context.
    const saved = enterContext(self, context, cleared2);
    parametersJsdoc(self, params);
    self.context = saved;
  }
  return params;
}

/** `isAtElement` for a parameter. `isStartOfParameter`: a private name starts one. */
function isAtParameter<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  "use inline";
  return !recovers(self) || self.lx.token === TokenT.PrivateIdentifier || isAtElement(self, ListKind.Parameters);
}

/**
 * `parseParameterEx`: pushes the parameter on the parameter stack, where the list's parameters start at `base`.
 * Returns false if this isn't a parameter.
 */
function parameter<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  base: usize,
  outerAwait: u32,
  ambiguity: Ambiguity,
): boolean {
  const start = parserStart(self);
  let flags: Flags = 0;
  let hasModifiers: boolean = false;
  const token = self.lx.token;
  if (tIsModifier(token) || token === TokenT.At) {
    // "Decorators are parsed in the outer [Await] context, the rest of the parameter is
    // parsed in the function's [Await] context."
    const first = self.s.modifiers.length;
    const saved = enterContext(self, outerAwait, AWAIT);
    const modifierFlags = stmtModifiers(self, ModifiersOf.Declaration);
    self.context = saved;
    const index = self.s.params.length - base;
    const end = self.s.modifiers.length;
    for (let modifier = first; modifier < end; modifier++) {
      const kind = self.s.modifiers.room[modifier].kind;
      if (kind.kind === ModifierKindTag.Decorator) {
        const decorator = kind.value;
        self.s.decorators.push([index, decorator]);
      }
    }
    // The checker reports the other modifiers from the modifier list. `abstract` and `static` still count as
    // flags of the property (`getDeclarationModifierFlagsFromSymbol`).
    flags = (flags | (modifierFlags & PROPERTY_MODIFIERS)) >>> 0;
    if ((modifierFlags & PROPERTY_MODIFIERS) !== 0)
      flags = (flags | (FLAGS_PARAMETER_PROPERTY | (modifierFlags & (FLAGS_ABSTRACT | FLAGS_STATIC)))) >>> 0;
    // In a type, every modifier is kept as a flag.
    if (hasContext(self, TYPE)) flags = (flags | modifierFlags) >>> 0;
    if (self.options.isJavascript) checkJsParameterModifiers(self, first, start.pos);
    const list = takeModifiers(self, first);
    if (!list.isEmpty()) {
      hasModifiers = true;
      self.s.paramModifiers.push([index, list]);
    }
  }
  const isThis = self.lx.token === TokenT.This;
  let pat: u32;
  if (isThis) {
    pat = fileInPat(self.f, { kind: PatKindTag.Ident, value: KNOWN_this }, self.lx.start, self.lx.end);
    if (self.s.params.length > base && self.isTypescriptForOxc) thisAfterParameter(self.f.diagnostics, self.lx.start);
    next(self);
    // A modifier or decorator on `this` is a parse error.
    if (tIsModifier(token) || token === TokenT.At) {
      if (recovers(self)) return thisParameterAfterModifiers(self, base, start, pat, flags);
      reject(self, Rejection.Reported);
    }
  } else {
    if (eat(self, TokenT.DotDotDot)) flags = (flags | FLAGS_REST) >>> 0;
    // `isParameterNameStart`
    if (ambiguity === Ambiguity.Disallowed && !isBindingIdentifier(self)) {
      // `parseNameOfParameter`
      const token = self.lx.token;
      if (!(token === TokenT.OpenBracket || token === TokenT.OpenBrace)) return false;
    }
    pat = self.lx.token === TokenT.PrivateIdentifier ? missingBindingIdentifier(self, 18009) : identifierOrPattern(self);
    // "to avoid this we'll advance cursor to the next token."
    if (recovers(self) && !hasModifiers && tIsModifier(self.lx.token)) {
      if (pat < self.f.pats.length && holdsFor(self.f.pats.room[pat], it => it.pos === it.end)) next(self);
    }
    if (self.lx.token === TokenT.Question) {
      jsError(self, [self.lx.start, 0], 8009, letters("?"));
      self.parameterQuestionPos = self.lx.start;
      next(self);
      flags = (flags | FLAGS_OPTIONAL) >>> 0;
    }
  }
  if (flags !== 0 || hasModifiers) self.oddParameters = (self.oddParameters + 1) >>> 0;
  const ty = typeAnnotation(self);
  // `this` has no initializer.
  const default_ = isThis ? EXPR_ID_NONE : optionalInitializer(self);
  self.s.params.push(new Param(pat, ty, default_, flags, start.pos, /* loc */ new TextRange(start.full, self.lx.fullStart)));
  return true;
}

const PROPERTY_MODIFIERS: Flags = FLAGS_PUBLIC | FLAGS_PRIVATE | FLAGS_PROTECTED | FLAGS_READONLY | FLAGS_OVERRIDE;

/** The rest of `parseParameterEx` after a `this` with modifiers. Those modifiers are the file's last modifier list. */
function thisParameterAfterModifiers<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  base: usize,
  start: Start,
  pat: PatId,
  flags: Flags,
): boolean {
  "use cold";
  const index = self.s.params.length - base;
  let list: Span<ModifierId>;
  done: {
    if (self.s.paramModifiers.length > 0) {
      const param = self.s.paramModifiers.room[self.s.paramModifiers.length - 1][0];
      const list2 = self.s.paramModifiers.room[self.s.paramModifiers.length - 1][1];
      if (param === index) {
        list = list2;
        break done;
      }
    }
    list = EMPTY_SPAN;
  }
  const [from, to]: [usize, usize] = list.range();
  const modifiers: Lasting<Modifier[]> = from <= to && to <= self.f.modifiers.length ? subarray(self.f.modifiers.room, from, to) : [];
  // `modifiers.Nodes[0].Loc`
  let endOfFirst: u32 | null;
  if (modifiers.length > 0) {
    const first = modifiers[0];
    const kind = first.kind;
    const x =
      kind.kind === ModifierKindTag.Keyword
        ? (first.pos + (modifierText(kind.value).length >>> 0)) >>> 0
        : kind.value < self.f.exprs.length
          ? endOfExpr_Growable(self.f, kind.value)
          : null;
    endOfFirst = x;
  } else {
    endOfFirst = null;
  }
  // `GetThisParameter`: nothing reads its modifiers, and `checkDecorators` skips it.
  const strays = self.s.modifiers.length;
  if (index === 0 && !list.isEmpty() && !hasContext(self, TYPE)) {
    for (const modifier of modifiers) {
      if (modifier.kind.kind !== ModifierKindTag.Decorator) continue;
      self.s.modifiers.push(modifier);
    }
    const decorators = self.s.modifiers.length - strays;
    const othersLen = Math.max(self.s.decorators.length - decorators, 0);
    self.s.decorators.truncate(othersLen);
    if (self.s.paramModifiers.length > 0) self.s.paramModifiers.pop();
    self.f.modifiers.truncate(list.start);
    flags = 0;
  }
  const ty = typeAnnotation(self);
  if (endOfFirst !== null) error(self, 1433, [start.full, endOfFirst], []);
  if (self.s.modifiers.length > strays) {
    const namePos = pat < self.f.pats.length ? self.f.pats.room[pat].pos : start.pos;
    noteStrayDecorators(self, strays, namePos);
  }
  self.s.params.push(
    new Param(pat, ty, /* default_ */ EXPR_ID_NONE, flags, start.pos, /* loc */ new TextRange(start.full, self.lx.fullStart)),
  );
  return true;
}

/**
 * `checkJSSyntax` for the modifiers of the parameter that starts at `start`, which are on the stack from `first`
 * on. Reports `node.Modifiers().Loc` if a keyword is among them.
 */
function checkJsParameterModifiers<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  first: usize,
  start: u32,
): void {
  "use cold";
  if (hasFailed(self)) return;
  const modifiers: Lasting<Modifier[]> =
    first <= self.s.modifiers.length ? subarray(self.s.modifiers.room, first, self.s.modifiers.length) : [];
  if (
    modifiers.some(x => {
      return x.kind.kind === ModifierKindTag.Keyword;
    })
  ) {
    let best: u32 | null = null;
    let top: u32 | null = null;
    for (const modifier of modifiers) {
      const kind = modifier.kind;
      const x =
        kind.kind === ModifierKindTag.Keyword
          ? (modifier.pos + (modifierText(kind.value).length >>> 0)) >>> 0
          : endOfExpr_Growable(self.f, kind.value);
      if (top === null || orderOf(x, top) >= 0) {
        best = x;
        top = x;
      }
    }
    if (best !== null) jsError(self, [start, best], 8012, NOTHING);
  }
}

/**
 * `tryParseParenthesizedArrowFunctionExpression` and
 * `tryParseAsyncSimpleArrowFunctionExpression`, at a `(`, a `<` or `async`. Kept out of line because every nested
 * expression goes through the caller.
 */
export function tryArrowFunction<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  allowReturnType: boolean,
): ExprId | null {
  "use noinline";
  // For `() =>`, checking the text gives the same answer as scanning the tokens.
  const x = self.lx.token === TokenT.OpenParen && isFollowedBy(self, letters(") =>"));
  const arrowLookahead = x ? Tristate.True : lookAhead<GENERAL, COMMENTS, Tristate>(self, isParenthesizedArrowFunction);
  switch (arrowLookahead) {
    case Tristate.True:
      return parenthesizedArrowFunction(self, Tristate.True, true);
    case Tristate.Unknown: {
      // `parsePossibleParenthesizedArrowFunctionExpression`
      const at = self.lx.start;
      // Outside a speculation only `reparseTopLevelAwait` goes back, so earlier positions can be dropped.
      if (self.speculations === 0 && !self.isReparsePossible && firstParseIsOff(self)) {
        const read = partitionPoint(self.notArrows.room, 0, self.notArrows.length, given => given < at);
        self.notArrows.cut(0, read);
      }
      if (searchBy(self.notArrows.all(), x => orderOf(x, at)) instanceof ThrownUsize) {
        const arrow = tryParse<GENERAL, COMMENTS, ExprId>(self, p => parenthesizedArrowFunction(p, Tristate.Unknown, allowReturnType));
        if (arrow !== null) return arrow;
        const insertAt = partitionPoint(self.notArrows.room, 0, self.notArrows.length, given => given < at);
        self.notArrows.insert(insertAt, at);
      }
      break;
    }
    default:
      break;
  }
  if (self.lx.token !== TokenT.Async) return null;
  // `isUnParenthesizedAsyncArrowFunctionWorker`
  const isArrow = lookAhead(self, (p): boolean => {
    next(p);
    if (p.lx.newlineBefore || !isIdentifier(p)) return false;
    next(p);
    // oxc accepts the arrow function and reports the line break.
    return p.lx.token === TokenT.EqualsGreaterThan && (!p.lx.newlineBefore || p.options.dialect.oxc);
  });
  if (!isArrow) return null;
  const start = self.lx.start;
  next(self);
  const { fullStart: full, atom: name, start: pos, end } = self.lx;
  noteIdentifier(self, name, pos);
  if (!firstParseIsOff(self) && (self.lx.token as TokenT) === TokenT.Await) self.noteAwaitAsAName();
  nextAfterName(self);
  return simpleArrowFunction(self, name, [pos, end, full], true, start, allowReturnType);
}

/** `isParenthesizedArrowFunctionExpressionWorker` */
function isParenthesizedArrowFunction<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): Tristate {
  if (self.lx.token === TokenT.Async) {
    next(self);
    if (self.lx.newlineBefore) return Tristate.False;
    const token = self.lx.token as TokenT;
    if (!(token === TokenT.OpenParen || token === TokenT.LessThan)) return Tristate.False;
  }
  const first = self.lx.token;
  next(self);
  const second = self.lx.token;
  if (first === TokenT.OpenParen) {
    switch (second) {
      case TokenT.CloseParen: {
        // "Simple cases: '() =>', '(): ', and '() {'."
        next(self);
        const token = self.lx.token;
        if (token === TokenT.EqualsGreaterThan || token === TokenT.Colon || token === TokenT.OpenBrace) return Tristate.True;
        return Tristate.False;
      }
      case TokenT.OpenBracket:
      case TokenT.OpenBrace:
        // `(a: T)` can be a cast.
        // "If we have '(a,' or '(a=' or '(a)' this *could* be an arrow function"
        return Tristate.Unknown;
      case TokenT.DotDotDot:
        // "If we have something like '(a:', then we must have a type-annotated parameter"
        return Tristate.True;
    }
    // "Check for '(xxx yyy', where xxx is a modifier and yyy is an identifier."
    if (tIsModifier(second) && (second as TokenT) !== TokenT.Async) {
      const isBeforeIdentifier = lookAhead(self, p => {
        next(p);
        return isNameOfFirstParameter(p);
      });
      if (isBeforeIdentifier) {
        next(self);
        if (self.lx.token === TokenT.As) return Tristate.False;
        return Tristate.True;
      }
    }
    // "If we had '(' followed by something that's not an identifier, then this definitely
    // wasn't a lambda."
    if (!isNameOfFirstParameter(self) && (second as TokenT) !== TokenT.This) return Tristate.False;
    next(self);
    switch (self.lx.token) {
      case TokenT.Colon:
        if (isFlow(self)) return Tristate.Unknown;
        return Tristate.True;
      case TokenT.Question: {
        next(self);
        // "If we have '(a?:' or '(a?,' or '(a?=' or '(a?)' then it is definitely a
        // lambda."
        const token = self.lx.token as TokenT;
        if (token === TokenT.Colon || token === TokenT.Comma || token === TokenT.Equals || token === TokenT.CloseParen)
          return Tristate.True;
        return Tristate.False;
      }
      case TokenT.Comma:
      case TokenT.Equals:
      case TokenT.CloseParen:
        // "If encounter '([' or '({', this could be the start of a binding pattern."
        return Tristate.Unknown;
      default:
        return Tristate.False;
    }
  } else {
    // "If we have '<' not followed by an identifier, then this definitely is not an arrow
    // function."
    if (!isIdentifier(self) && self.lx.token !== TokenT.Const) return Tristate.False;
    if (!self.options.isJsx || isFlow(self)) return Tristate.Unknown;
    // "JSX overrides"
    eat(self, TokenT.Const);
    next(self);
    const token = self.lx.token;
    if (token === TokenT.Extends) {
      next(self);
      const token2 = self.lx.token;
      if (token2 === TokenT.Equals || token2 === TokenT.GreaterThan || token2 === TokenT.Slash) return Tristate.False;
      // "Simple case: '(...'"
      return Tristate.True;
    }
    if (token === TokenT.Comma || token === TokenT.Equals) return Tristate.True;
    return Tristate.False;
  }
}

/**
 * `isIdentifier`, after the `(` that may start an arrow function. TypeScript first parses a top-level statement of
 * a module outside the await context, where `(await) => {}` is an arrow function. A parameter name doesn't trigger
 * a reparse of the statement. See `topLevelStatement`.
 */
function isNameOfFirstParameter<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  if (self.lx.token === TokenT.Await && hasContext(self, AWAIT) && self.awaitContextOfModule() !== 0) {
    self.hasAwaitInName = true;
    return true;
  }
  return isIdentifier(self);
}

/** `parseParenthesizedArrowFunctionExpression` at a `=>`: the `(` is missing. */
export function arrowFunctionWithoutParameters<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  allowReturnType: boolean,
): ExprId | null {
  "use cold";
  return parenthesizedArrowFunction(self, Tristate.True, allowReturnType);
}

/** `parseParenthesizedArrowFunctionExpression`. `arrowLookahead` is the result of the lookahead. */
function parenthesizedArrowFunction<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  arrowLookahead: Tristate,
  allowReturnType: boolean,
): ExprId | null {
  const allowAmbiguity = arrowLookahead === Tristate.True;
  const start = self.lx.start;
  let flags: Flags = 0;
  if (eat(self, TokenT.Async)) flags = (flags | FLAGS_ASYNC) >>> 0;
  // For oxc, an `async` arrow function's type parameters and return type are parsed in its context, as in
  // `functionRestWithErrorCode`.
  const typeContext: [u32, u32] = self.options.dialect.oxc && (flags & FLAGS_ASYNC) !== 0 ? [AWAIT, TOP_LEVEL] : [0, 0];
  const saved = enterContext(self, typeContext[0], typeContext[1]);
  const typeParams = typeParameters(self);
  self.context = saved;
  const ambiguity = allowAmbiguity ? Ambiguity.Allowed : Ambiguity.Disallowed;
  // oxc first parses the parameters as an expression, in the context around the arrow function.
  const outerContext = self.options.dialect.oxc ? self.context & (YIELD | AWAIT | TOP_LEVEL) : 0;
  const context = (signatureContext(flags) | outerContext) >>> 0;
  const oddParameters = self.oddParameters;
  const paramId = parametersIf(self, context, ambiguity);
  if (paramId === null) return null;
  const [thisParam, params] = paramId;
  const errors = self.f.diagnostics.length;
  const hasReturnColon = self.lx.token === TokenT.Colon;
  // JavaScript has no return types. In `a ? b ? (c, d) : e => e : 5` the colon is the inner conditional's.
  const isColonOfConditional = self.isEcmascript && !isFlow(self) && !allowReturnType;
  if (hasReturnColon && !allowAmbiguity && (self.lx.compiles() || isColonOfConditional)) return null;
  let returnTypeStart: u32 = 0xffffffff;
  let ret: TypeNodeId;
  if (hasReturnColon && isFlow(self)) {
    next(self);
    ret = flowReturnTypeOfArrowFunction(self);
  } else if (hasReturnColon) {
    next(self);
    returnTypeStart = self.lx.start;
    const saved = enterContext(self, typeContext[0], typeContext[1]);
    const ret2 = typeOrTypePredicate(self);
    self.context = saved;
    ret = ret2;
  } else {
    ret = TYPE_NODE_ID_NONE;
  }
  if (!allowAmbiguity && recovers(self) && self.f.diagnostics.length > errors && hasArrowFunctionBlockingParseError(self, ret)) return null;
  const last = self.lx.token;
  if (last === TokenT.EqualsGreaterThan && self.lx.newlineBefore && self.options.dialect.oxc)
    arrowAfterLineBreak(self.f.diagnostics, self.lx.start);
  if (last !== TokenT.EqualsGreaterThan && !recovers(self)) {
    // Before a `{`, TypeScript treats it as an arrow function whose `=>` is missing.
    // In `case (a): { f(); { } }` TypeScript recovers inside the type literal and ends it at the second `{`.
    // Only the parse that recovers knows where the type ends.
    const rejection = self.lx.rejection;
    const mayEndAtBrace =
      rejection === null
        ? (last as TokenT) === TokenT.OpenBrace
        : rejection !== null &&
          rejection === Rejection.Syntax &&
          allowReturnType &&
          !allowAmbiguity &&
          !self.options.compiles &&
          !self.options.dialect.oxc &&
          returnTypeStart < self.failedAt[1];
    if (mayEndAtBrace && !self.isEcmascript) reject(self, Rejection.Reported);
    if (allowAmbiguity) fail(self);
    return null;
  }
  if (!allowAmbiguity) {
    if (!(last === TokenT.EqualsGreaterThan || last === TokenT.OpenBrace)) return null;
  }
  let anchor: u32 = self.lx.start;
  // `parseExpectedToken`: the missing token is at `nodePos()`.
  if (!expect(self, TokenT.EqualsGreaterThan)) anchor = self.lx.fullStart;
  let body: FnBody;
  let open: u32;
  if (last === TokenT.EqualsGreaterThan || last === TokenT.OpenBrace) {
    if (self.lx.token === TokenT.OpenBrace) noteParameters(self, typeParams, params);
    const functionBody = arrowFunctionBody(self, flags, allowReturnType);
    body = functionBody[0];
    open = functionBody[1];
  } else if (isIdentifier(self)) {
    // `parseIdentifier`
    if (!firstParseIsOff(self) && (self.lx.token as TokenT) === TokenT.Await) self.noteAwaitAsAName();
    takeAsName(self);
    const name = noteIdentifier(self, self.lx.atom, self.lx.start);
    body = { kind: FnBodyKind.Expr, value: self.tokenExpr({ kind: ExprKindTag.Ident, value: name }) };
    open = 0;
  } else {
    body = { kind: FnBodyKind.Expr, value: missingExpression(self, 0) };
    open = 0;
  }
  // "Given: x ? y => ({ y }) : z => ({ z }) .. we only allow a return type if it is followed
  // by a colon"
  if (!allowReturnType && hasReturnColon && self.lx.token !== TokenT.Colon) return null;
  if (hasFailed(self)) return null;
  if (self.options.isJavascript) jsErrorAtType(self, ret, 8010);
  const isStrict = isStrictBody(self, body);
  const func = fileInAddFn(
    self.f,
    new Func(
      FnKind.Arrow,
      flags,
      /* name */ ATOM_NONE,
      /* namePos */ start,
      typeParams,
      params,
      thisParam,
      ret,
      body,
      anchor,
      start,
      start,
      isStrict,
      isStrict,
    ),
  );
  if (body.kind === FnBodyKind.Block) self.f.bodyStarts.push([func, open]);
  if (parserIsOddFunction(self, [FnKind.Arrow, flags], [oddParameters, thisParam], body)) checkFunctionLikeOxc(self, func, open);
  if (readsJsdoc(self)) functionJsdoc(self, func, start);
  return self.finishExpr({ kind: ExprKindTag.Fn, value: func }, start);
}

/** `typeHasArrowFunctionBlockingParseError`, for a type in which an error was reported. */
function hasArrowFunctionBlockingParseError<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  ty: TypeNodeId,
): boolean {
  "use cold";
  for (;;) {
    const at = ty;
    const typeNodeKind = at < self.f.types.length ? self.f.types.room[at].kind : null;
    if (typeNodeKind !== null && typeNodeKind.kind === TypeNodeKindTag.Ref) {
      const name = typeNodeKind.name;
      const at = name.start;
      const first = at < self.f.names.length ? self.f.names.room[at] : null;
      return name.len === 1 && first !== null && first.text === empty;
    }
    if (typeNodeKind !== null && typeNodeKind.kind === TypeNodeKindTag.Fn) {
      const func = typeNodeKind.value;
      if (func >= self.f.fns.length) return false;
      const func2 = self.f.fns.room[func];
      // `isMissingNodeList`: `anchor` is where `parseParameters` started.
      const at = func2.anchor;
      if (!(at < self.lx.src.length && self.lx.src[at] === ch("("))) return true;
      ty = func2.ret;
    } else {
      return false;
    }
  }
}

/** `parseArrowFunctionExpressionBody`. Returns the body and the position of its `{`. */
function arrowFunctionBody<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  flags: Flags,
  allowReturnType: boolean,
): [FnBody, u32] {
  const context = signatureContext(flags);
  if (self.lx.token === TokenT.OpenBrace) return functionBlock(self, context, Prologue.Directives);
  // `@` starts a statement that isn't an expression statement, so this is a block whose `{` is missing.
  if ((self.lx.token as TokenT) === TokenT.At) failUnlessRecovering(self);
  // `isStartOfExpressionStatement`
  const holds =
    recovers(self) &&
    holdsFor(self.lx.token as TokenT, token => !(token === TokenT.Semicolon || token === TokenT.Function || token === TokenT.Class));
  if (holds && isStartOfStatement(self) && ((self.lx.token as TokenT) === TokenT.At || !self.isStartOfExpression()))
    return functionBlock(self, context, Prologue.Directives);
  const cleared = YIELD | AWAIT | TOP_LEVEL | OUTSIDE_BODIES;
  const saved = enterContext(self, context, cleared);
  const body = self.assignmentExpressionOrHigher(allowReturnType);
  self.context = saved;
  return [{ kind: FnBodyKind.Expr, value: body }, 0];
}

/**
 * `parseSimpleArrowFunctionExpression`, at the `=>`. `name` is the parameter's name, followed by its start, end
 * and full start.
 */
export function simpleArrowFunction<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  name: SemaAtom,
  given: [u32, u32, u32],
  isAsync: boolean,
  start: u32,
  allowReturnType: boolean,
): ExprId {
  "use noinline";
  const [pos, end, full] = given;
  const pat = addPat(self, { kind: PatKindTag.Ident, value: name }, pos, end);
  const param = fileInAddParam(
    self.f,
    new Param(pat, TYPE_NODE_ID_NONE, /* default_ */ EXPR_ID_NONE, /* flags */ 0, pos, /* loc */ new TextRange(full, end)),
  );
  const anchor = self.lx.start;
  if (self.lx.newlineBefore && self.options.dialect.oxc) arrowAfterLineBreak(self.f.diagnostics, anchor);
  next(self);
  const flags = isAsync ? FLAGS_ASYNC : 0;
  if (self.lx.token === TokenT.OpenBrace) noteParameters(self, EMPTY_SPAN, Span.new<ParamId>(param, 1));
  const [body, open] = arrowFunctionBody(self, flags, allowReturnType);
  const isStrict = isStrictBody(self, body);
  const func = fileInAddFn(
    self.f,
    new Func(
      FnKind.Arrow,
      flags,
      /* name */ ATOM_NONE,
      /* namePos */ start,
      /* typeParams */ EMPTY_SPAN,
      Span.new(param, 1),
      /* thisParam */ PARAM_ID_NONE,
      /* ret */ TYPE_NODE_ID_NONE,
      body,
      anchor,
      start,
      start,
      isStrict,
      isStrict,
    ),
  );
  if (body.kind === FnBodyKind.Block) self.f.bodyStarts.push([func, open]);
  if (readsJsdoc(self)) functionJsdoc(self, func, start);
  return self.finishExpr({ kind: ExprKindTag.Fn, value: func }, start);
}
