"use on demand";
"use among threads";
import { isText } from "../../../../rust/bytes.ts";
import { Ref, holdsFor } from "../../../../rust/core.ts";
import { popcount32 } from "../../../../rust/integers.ts";
import { pinned, vecOf } from "../../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { ATOM_NONE, type SemaAtom, atomIsSome, empty } from "../../atom.ts";
import {
  AWAIT_USING,
  Alias,
  BinOp,
  Case,
  type CaseId,
  DECLARATION_AS_BODY,
  DIAGNOSTIC_NO_LENGTH,
  DiagnosticKind,
  EMPTY_ID_LIST,
  EMPTY_SPAN,
  EXPR_ID_NONE,
  Enum,
  EnumMember,
  type EnumMemberId,
  type ExprId,
  ExprKindTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FLAGS_CONST,
  FLAGS_DEFAULT,
  FLAGS_DEFINITE,
  FLAGS_EXPORT,
  FLAGS_IN,
  FLAGS_OUT,
  FLAGS_OVERRIDE,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_PUBLIC,
  FLAGS_READONLY,
  FLAGS_STATIC,
  FOR_AWAIT,
  type Flags,
  type IdList,
  Modifier,
  type ModifierId,
  ModifierKindTag,
  Module,
  type ModuleName,
  ModuleNameKind,
  NESTED_DECLARE,
  NameKind,
  ODD_DECLARATION,
  ODD_JUMP,
  ODD_LOOP_HEAD,
  type PatId,
  PatKindTag,
  type PropKey,
  PropKeyKind,
  STMT_ID_NONE,
  Span,
  Stmt,
  type StmtId,
  type StmtKind,
  StmtKindTag,
  TextRange,
  type TypeNodeId,
  UnOp,
  VAR_DECL_ID_NONE,
  VarDecl,
  type VarDeclId,
  VarKind,
  exprIdIsNone,
  exprIdIsSome,
  fileInAddAlias,
  fileInAddEnum,
  fileInAddModule,
  fileInAddVarDecl,
  fileInBranches_Growable,
  fileInList,
  stmtIdIsNone,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
} from "../../hir.ts";
import { fileInErasesNamespace } from "../../hir/runtime-syntax.ts";
import { NodeDataKind } from "../../node.ts";
import { Goal, Rejection } from "../index.ts";
import { mayBeParsedAhead, takeParsedAhead } from "./ahead.ts";
import { classDeclaration } from "./class.ts";
import {
  caseAsNode,
  enumMemberAsNode,
  finishListElements,
  finishName,
  finishStatement,
  modifierAsNode,
  popExpr,
  unfinishNode,
  varDeclAsNode,
} from "./comments.ts";
import { Declares, closeScope, declare, declarePattern, mayRedeclare, openScope, openScopeForVars } from "./declared.ts";
import type { Parser } from "./expr.ts";
import {
  flowDeclarationAfterExpression,
  flowDeclarationAtWord,
  flowDeclareBeforeExport,
  flowDeclareClass,
  flowDeclareExportDefaultType,
  flowDeclareFunction,
  flowDeclareModuleExports,
  flowEnum,
  flowInterface,
  flowIsAtDeclarationWord,
  flowTypeAlias,
} from "./flow.ts";
import { functionDeclaration } from "./func.ts";
import {
  AMBIENT,
  AWAIT,
  DECORATOR,
  DISALLOW_IN,
  IN_LOOP,
  IN_NAMESPACE,
  IN_SWITCH,
  TOP_LEVEL,
  YIELD,
  ambient,
  atom,
  canParseSemicolon,
  eat,
  eatSemicolon,
  enterContext,
  expect,
  expectMatching,
  fail,
  firstParseIsOff,
  hasContext,
  identifier as parserIdentifier,
  identifierName,
  identifierOrPattern,
  isBindingIdentifier,
  isFlow,
  isFollowedByBytes,
  isFollowedByBytes2,
  isFollowedByBytes3,
  isFollowedByBytes4,
  isIdentifier,
  isInList,
  isTooDeep,
  lookAhead,
  missingBindingIdentifier,
  next as parserParserNext,
  nextAfterName,
  nextAfterString,
  noteIdentifier,
  peek,
  readsJsdoc,
  recovers,
  reject,
  report,
  semicolon,
  takeIds,
  takeStrayDecorators,
} from "./index.ts";
import { checkJsStatement } from "./js-syntax.ts";
import {
  clauseJsdoc,
  listReparsed,
  listReparsedOfClause,
  statementJsdoc,
  variableDeclarationJsdoc,
  variableDeclarationsJsdoc,
} from "./jsdoc.ts";
import { exportAssignment, exportDeclaration, importDeclarationOrImportEquals, namespaceExportDeclaration } from "./module.ts";
import {
  TypeName,
  asyncBeforeOf,
  awaitWithoutOf,
  callSite,
  checkExportedUsingLikeOxc,
  checkTypeNameLikeOxc,
  declaration as parserOxcDeclaration,
  declarationAsBody,
  enumMemberName,
  enumMembers,
  letBeforeOf,
  lineBreakAfterThrow,
  missingDeclarationLikeOxc,
  modifierAfter,
  namespaceBody,
  optionalDeclaration,
  patternWithoutInitializer,
  unexpectedLikeOxc,
  variable,
} from "./oxc.ts";
import {
  ListKind,
  continuesWithoutComma,
  enterList,
  error,
  errorAtToken,
  failUnlessRecovering,
  isAtElement,
  leaveList,
  missingIdentifier,
  missingName,
  missingSemicolonAfter,
  missingSemicolonAfterDeclare,
  outsideAwaitNames,
} from "./recover.ts";
import { Prologue, flagEarlyError, takeDirective } from "./runtime-syntax.ts";
import { interfaceDeclaration, parserTy, typeAliasDeclaration, typeAnnotation } from "./ty.ts";
import { TokenT, tIsIdentifierOrKeyword, tIsModifier } from "../token.ts";

/** Where a node's first token starts (`pos`), and `node.Pos()` (`full`). */
export class Start implements Value {
  constructor(
    readonly pos: u32,
    readonly full: u32,
  ) {}
}

/** `ModifierToFlag` */
function modifierFlag(token: TokenT): Flags {
  switch (token) {
    case TokenT.Abstract:
      return FLAGS_ABSTRACT;
    case TokenT.Accessor:
      return FLAGS_ACCESSOR;
    case TokenT.Async:
      return FLAGS_ASYNC;
    case TokenT.Const:
      return FLAGS_CONST;
    case TokenT.Declare:
      return FLAGS_AMBIENT;
    case TokenT.Default:
      return FLAGS_DEFAULT;
    case TokenT.Export:
      return FLAGS_EXPORT;
    case TokenT.In:
      return FLAGS_IN;
    case TokenT.Out:
      return FLAGS_OUT;
    case TokenT.Override:
      return FLAGS_OVERRIDE;
    case TokenT.Private:
      return FLAGS_PRIVATE;
    case TokenT.Protected:
      return FLAGS_PROTECTED;
    case TokenT.Public:
      return FLAGS_PUBLIC;
    case TokenT.Readonly:
      return FLAGS_READONLY;
    case TokenT.Static:
      return FLAGS_STATIC;
    default:
      return 0;
  }
}

/**
 * Caches `isStartOfDeclaration`'s result for a long run of modifiers. `answer` applies to every
 * token that starts between `from` and `to`, in `context`.
 */
export class DeclarationScan implements Value {
  constructor(
    readonly from: u32,
    readonly to: u32,
    readonly context: u32,
    readonly answer: boolean,
  ) {}
}

/** `parseModifiersEx`'s arguments, which depend on what the modifiers are on. */
export const enum ModifiersOf {
  /** A statement, a class expression, a parameter or a member of an object literal. Decorators are allowed. */
  Declaration,
  /** `const` is a modifier. */
  TypeParameter,
  TypeMember,
  /** Decorators are allowed, `const` is a modifier, and the `static` of `static {` isn't. */
  ClassMember,
}

export function parserStart<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): Start {
  return new Start(self.lx.start, self.lx.fullStart);
}

/** `finishNode` for a statement that ends with the previous token. */
export function addStmt<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  kind: StmtKind,
  start: Start,
  modifiers: Span<ModifierId>,
): StmtId {
  const id = self.f.stmts.length;
  finishStatement(self, id, kind, start.pos, self.lx.fullStart);
  self.f.stmts.push(new Stmt(kind, start.pos, new TextRange(start.full, self.lx.fullStart)));
  if (!modifiers.isEmpty()) self.f.modifiersOfStmts.push([id, modifiers]);
  return id;
}

/**
 * `parseStatement`
 *
 * Anything with a large stack frame is kept out of line, because this frame is paid at each
 * level of `if (a) if (b) ..`.
 */
export function parserStatement<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): StmtId {
  if (isTooDeep(self)) return STMT_ID_NONE;
  const start = parserStart(self);
  switch (self.lx.token) {
    case TokenT.Semicolon:
      parserParserNext(self);
      return addStmt(self, { kind: StmtKindTag.Empty }, start, EMPTY_SPAN);
    case TokenT.OpenBrace:
      return parserBlock(self);
    case TokenT.Var:
    case TokenT.Const:
      return declaration(self);
    case TokenT.Let:
      if (isLetDeclaration(self)) return declaration(self);
      break;
    case TokenT.Await:
      if (isAwaitUsingDeclaration(self)) return declaration(self);
      break;
    case TokenT.Using:
      if (isUsingDeclaration(self)) return declaration(self);
      break;
    case TokenT.Function:
    case TokenT.Class:
    case TokenT.Enum:
    case TokenT.At:
      return declaration(self);
    case TokenT.If:
      return ifStatement(self);
    case TokenT.Do:
      return doStatement(self);
    case TokenT.While:
      return whileStatement(self);
    case TokenT.For:
      return forStatement(self);
    case TokenT.Continue:
    case TokenT.Break:
      return breakOrContinue(self);
    case TokenT.Return:
      return returnStatement(self);
    case TokenT.With:
      return withStatement(self);
    case TokenT.Switch:
      return switchStatement(self);
    case TokenT.Throw:
      return throwStatement(self);
    case TokenT.Try:
      return tryStatement(self);
    case TokenT.Catch:
    case TokenT.Finally:
      if (recovers(self)) return tryStatement(self);
      break;
    case TokenT.Debugger:
      parserParserNext(self);
      semicolon(self);
      return addStmt(self, { kind: StmtKindTag.Debugger }, start, EMPTY_SPAN);
    case TokenT.Async:
      if (self.isEcmascript && !self.nextIsFunctionOnSameLine()) return expressionOrLabeledStatement(self);
      if (isStartOfDeclaration(self)) return declaration(self);
      break;
    case TokenT.Interface:
    case TokenT.Type:
    case TokenT.Module:
    case TokenT.Namespace:
    case TokenT.Declare:
    case TokenT.Export:
    case TokenT.Import:
    case TokenT.Abstract:
    case TokenT.Global:
      if (isStartOfDeclaration(self)) return declaration(self);
      break;
    case TokenT.Private:
    case TokenT.Protected:
    case TokenT.Public:
    case TokenT.Accessor:
    case TokenT.Static:
    case TokenT.Readonly:
      if (isStartOfDeclaration(self)) return declaration(self);
      if (!self.isEcmascript && !recovers(self) && !self.options.dialect.oxc && self.isFollowedByWordOnSameLine()) {
        // `isStartOfStatement`: "they may be the start of a class member if an identifier
        // immediately follows. Otherwise they're an identifier in an expression statement."
        // oxc treats them as names: `static as any = 1`.
        fail(self);
        return STMT_ID_NONE;
      }
      break;
  }
  // In a declaration, only `function` can follow `async`.
  return expressionOrLabeledStatement(self);
}

/** `nextTokenIsBindingIdentifierOrStartOfDestructuring` */
function isLetDeclaration<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  const isEcmascript = self.isEcmascript || self.options.dialect.oxc;
  return lookAhead<GENERAL, COMMENTS, boolean>(self, p => {
    parserParserNext(p);
    const token = p.lx.token;
    switch (token) {
      case TokenT.OpenBrace:
      case TokenT.OpenBracket:
        // acorn's `isLet`
        return true;
      case TokenT.In:
      case TokenT.InstanceOf:
        if (isEcmascript) return false;
        break;
    }
    if (isEcmascript) return tIsIdentifierOrKeyword(token);
    return isBindingIdentifier(p);
  });
}

/**
 * `parseStatement` where a declaration isn't allowed: the body of an `if`, a loop, a `with` or a label. For acorn
 * and oxc, `let` is a name there unless a `[` or a name with an escape follows.
 */
function embeddedStatement<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): StmtId {
  // `let: let: ..` recurses without going through `statement`.
  if (isTooDeep(self)) return STMT_ID_NONE;
  if (self.lx.token === TokenT.Let && (self.isEcmascript || self.options.dialect.oxc)) {
    const isDeclaration = lookAhead(self, p => {
      parserParserNext(p);
      return p.lx.token === TokenT.OpenBracket || ((p.lx.token as TokenT) === TokenT.Identifier && p.lx.hasEscape);
    });
    if (!isDeclaration) return expressionOrLabeledStatement(self);
  }
  const statement = parserStatement(self);
  if (readsJsdoc(self)) statementJsdoc(self, statement);
  const stmtKind = statement < self.f.stmts.length ? self.f.stmts.room[statement].kind : null;
  if (stmtKind !== null && (stmtKind.kind === StmtKindTag.Var || stmtKind.kind === StmtKindTag.Fn || stmtKind.kind === StmtKindTag.Class)) {
    self.f.rareSyntax = (self.f.rareSyntax | DECLARATION_AS_BODY) >>> 0;
    if (self.isTypescriptForOxc) declarationAsBody(self.f, statement);
  } else if (
    stmtKind !== null &&
    (stmtKind.kind === StmtKindTag.Interface ||
      stmtKind.kind === StmtKindTag.TypeAlias ||
      stmtKind.kind === StmtKindTag.Enum ||
      stmtKind.kind === StmtKindTag.Module) &&
    self.isTypescriptForOxc
  ) {
    declarationAsBody(self.f, statement);
  }
  return statement;
}

/** `nextTokenIsBindingIdentifierOrStartOfDestructuringOnSameLine` */
function nextIsBindingOnSameLine<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  disallowOf: boolean,
): boolean {
  parserParserNext(self);
  if (disallowOf && self.lx.token === TokenT.Of) {
    const peek2 = peek(self);
    if (peek2 === TokenT.Equals || peek2 === TokenT.Semicolon || peek2 === TokenT.Colon) return true;
    return false;
  }
  return (isBindingIdentifier(self) || self.lx.token === TokenT.OpenBrace) && !self.lx.newlineBefore;
}

function isUsingDeclaration<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  "use inline";
  return lookAhead<GENERAL, COMMENTS, boolean>(self, p => nextIsBindingOnSameLine(p, false));
}

function isAwaitUsingDeclaration<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  return lookAhead<GENERAL, COMMENTS, boolean>(self, p => {
    parserParserNext(p);
    // acorn and oxc require `using` on the same line as `await`.
    return (
      p.lx.token === TokenT.Using && !(p.lx.newlineBefore && (p.isEcmascript || p.options.dialect.oxc)) && nextIsBindingOnSameLine(p, false)
    );
  });
}

/** `isStartOfDeclaration` */
export function isStartOfDeclaration<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  // Fast path for the most common case, where the text is enough to know the scan's answer.
  const token = self.lx.token;
  const isKnownByText =
    token === TokenT.Import
      ? isFollowedByBytes2(self, letters(" {"))
      : token === TokenT.Export &&
        (isFollowedByBytes3(self, letters(" const ")) ||
          isFollowedByBytes(self, letters(" function ")) ||
          isFollowedByBytes3(self, letters(" class ")) ||
          isFollowedByBytes4(self, letters(" default ")) ||
          isFollowedByBytes2(self, letters(" {")));
  if (isKnownByText) return true;
  // The scan steps over one modifier at a time and keeps no state, so it gives the same answer from each of them.
  // Without this cache, `declare declare ..` is scanned once from each word.
  const from = self.lx.start;
  const context = self.context & (YIELD | AWAIT);
  const known = self.declarationScan;
  if (known.context === context && known.from <= from && from <= known.to) return known.answer;
  let to: u32 = from;
  const answer = lookAhead(self, p => {
    const ref = new Ref<u32>(to);
    const result = isDeclaration(p, ref);
    to = ref.value;
    return result;
  });
  if ((to - from) >>> 0 > 64) self.declarationScan = new DeclarationScan(from, to, context, answer);
  return answer;
}

/** `nextTokenIsIdentifierOnSameLine` */
function nextIsIdentifierOnSameLine<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  parserParserNext(self);
  return isIdentifier(self) && !self.lx.newlineBefore;
}

/** `isDeclaration`. `last`: set to the start of the last token the loop looked at. */
function isDeclaration<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, last: Ref<u32>): boolean {
  const first = self.lx.start;
  for (;;) {
    last.value = self.lx.start;
    const token = self.lx.token;
    switch (token) {
      case TokenT.Var:
      case TokenT.Let:
      case TokenT.Const:
      case TokenT.Function:
      case TokenT.Class:
      case TokenT.Enum:
        // "If we see 'declare type', then commit to parsing a type alias."
        return true;
      case TokenT.Using:
        return isUsingDeclaration(self);
      case TokenT.Await:
        return isAwaitUsingDeclaration(self);
      case TokenT.Interface:
      case TokenT.Type:
        if (self.options.dialect.oxc) {
          // oxc accepts `type await = 1` and `interface await {}` in an async function.
          parserParserNext(self);
          return (isIdentifier(self) || self.lx.token === TokenT.Await) && !self.lx.newlineBefore;
        }
        return nextIsIdentifierOnSameLine(self);
      case TokenT.Defer:
        if (recovers(self)) return nextIsIdentifierOnSameLine(self);
        break;
      case TokenT.Module:
      case TokenT.Namespace:
        parserParserNext(self);
        // oxc clears the await context for the declaration.
        return (
          !self.lx.newlineBefore &&
          (isIdentifier(self) || self.lx.token === TokenT.String || (self.lx.token === TokenT.Await && self.options.dialect.oxc))
        );
      case TokenT.Abstract:
      case TokenT.Accessor:
      case TokenT.Async:
      case TokenT.Declare:
      case TokenT.Private:
      case TokenT.Protected:
      case TokenT.Public:
      case TokenT.Readonly: {
        const previous = self.lx.token;
        parserParserNext(self);
        // "ASI takes effect for this modifier."
        if (self.lx.newlineBefore) return false;
        if (previous === TokenT.Declare && self.lx.token === TokenT.Type) return true;
        // Before these, oxc treats a `declare` that starts the statement as a name.
        const holds = previous === TokenT.Declare && holdsFor(self.lx.token, token => token === TokenT.Using || token === TokenT.Await);
        if (holds && last.value === first && self.options.dialect.oxc) return false;
        // `declare module.exports: T`
        if (previous === TokenT.Declare && self.lx.token === TokenT.Module && isFlow(self)) return true;
        continue;
      }
      case TokenT.Global: {
        // `bun run` reads a `global` that begins a statement of code that runs as a name, and the next line as a statement of its own.
        const isNameAtEndOfLine = last.value === first && self.options.compiles && !hasContext(self, AMBIENT);
        parserParserNext(self);
        if (!(!self.isEcmascript && !(isNameAtEndOfLine && self.lx.newlineBefore))) return false;
        const token = self.lx.token;
        return token === TokenT.OpenBrace || token === TokenT.Identifier || token === TokenT.Export;
      }
      case TokenT.Import: {
        parserParserNext(self);
        const token = self.lx.token;
        return token === TokenT.String || token === TokenT.Asterisk || token === TokenT.OpenBrace || tIsIdentifierOrKeyword(self.lx.token);
      }
      case TokenT.Export: {
        parserParserNext(self);
        let current = self.lx.token;
        if (current === TokenT.Type) {
          // The native parser only looks at the token after `type`.
          if (recovers(self)) {
            parserParserNext(self);
            const token = self.lx.token;
            return token === TokenT.Asterisk || token === TokenT.OpenBrace || (isIdentifier(self) && !self.lx.newlineBefore);
          }
          current = peek(self);
        }
        switch (current) {
          case TokenT.Equals:
          case TokenT.Asterisk:
          case TokenT.OpenBrace:
          case TokenT.Default:
          case TokenT.As:
          case TokenT.At:
            return true;
        }
        continue;
      }
      case TokenT.Static:
        parserParserNext(self);
        continue;
    }
    return isFlow(self) && flowIsAtDeclarationWord(self);
  }
}

/** `isLiteralPropertyName` */
export function isLiteralPropertyName<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  "use inline";
  return (
    tIsIdentifierOrKeyword(self.lx.token) ||
    self.lx.token === TokenT.String ||
    self.lx.token === TokenT.Number ||
    self.lx.token === TokenT.BigInt
  );
}

/** `canFollowModifier` */
function canFollowModifier<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  const token = self.lx.token;
  if (
    token === TokenT.OpenBracket ||
    token === TokenT.OpenBrace ||
    token === TokenT.Asterisk ||
    token === TokenT.DotDotDot ||
    isLiteralPropertyName(self)
  )
    return true;
  const token2 = self.lx.token;
  return (token2 === TokenT.Plus || token2 === TokenT.Minus) && isFlow(self);
}

/** `canFollowExportModifier` */
function canFollowExportModifier<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  if (self.lx.token === TokenT.At) return true;
  const token = self.lx.token as TokenT;
  return !(token === TokenT.Asterisk || token === TokenT.As || token === TokenT.OpenBrace) && canFollowModifier(self);
}

/** `nextTokenCanFollowDefaultKeyword` */
function nextCanFollowDefaultKeyword<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  parserParserNext(self);
  switch (self.lx.token) {
    case TokenT.Class:
    case TokenT.Function:
    case TokenT.At:
      return true;
    case TokenT.Interface:
      // oxc requires the name on the same line.
      return (
        !self.options.dialect.oxc ||
        lookAhead(self, p => {
          parserParserNext(p);
          return !p.lx.newlineBefore;
        })
      );
    case TokenT.Abstract:
      return lookAhead<GENERAL, COMMENTS, boolean>(self, p => {
        parserParserNext(p);
        return p.lx.token === TokenT.Class && !p.lx.newlineBefore;
      });
    case TokenT.Async:
      return lookAhead<GENERAL, COMMENTS, boolean>(self, p => {
        parserParserNext(p);
        return p.lx.token === TokenT.Function && !p.lx.newlineBefore;
      });
    case TokenT.Enum:
      return isFlow(self);
    default:
      return isFlow(self) && flowIsAtDeclarationWord(self);
  }
}

/** `nextTokenCanFollowModifier`. Leaves the parser positioned after the modifier. */
function nextCanFollowModifier<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  switch (self.lx.token) {
    case TokenT.Const:
      // "'const' is only a modifier if followed by 'enum'."
      parserParserNext(self);
      return (self.lx.token as TokenT) === TokenT.Enum;
    case TokenT.Export: {
      parserParserNext(self);
      const token = self.lx.token as TokenT;
      if (token === TokenT.Default) return lookAhead<GENERAL, COMMENTS, boolean>(self, nextCanFollowDefaultKeyword);
      if (token === TokenT.Type) {
        return lookAhead<GENERAL, COMMENTS, boolean>(self, p => {
          parserParserNext(p);
          return canFollowExportModifier(p);
        });
      }
      return canFollowExportModifier(self);
    }
    case TokenT.Default:
      return nextCanFollowDefaultKeyword(self);
    case TokenT.Static:
    case TokenT.Get:
    case TokenT.Set:
      parserParserNext(self);
      return canFollowModifier(self);
    default:
      parserParserNext(self);
      return !self.lx.newlineBefore && canFollowModifier(self);
  }
}

/**
 * `parseModifiers`: pushes the modifiers at the current token on `s.modifiers` and returns
 * their flags. The caller pops them down to `base`, the stack's length before the call.
 */
export function modifiers<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, of: ModifiersOf): Flags {
  const allowDecorators = of === ModifiersOf.Declaration || of === ModifiersOf.ClassMember;
  const permitConst = of === ModifiersOf.TypeParameter || of === ModifiersOf.ClassMember;
  const stopOnStaticBlock = of === ModifiersOf.ClassMember;
  let flags: Flags = 0;
  // The modifiers oxc has in the same list as the next one. It starts a new list after `export @d`.
  let seen: Flags = 0;
  // "[...leadingDecorators, ...leadingModifiers, ...trailingDecorators, ...trailingModifiers]"
  let hasTrailingDecorators: boolean = false;
  let hasTrailingModifiers: boolean = false;
  for (;;) {
    const token = self.lx.token;
    if (token === TokenT.At) {
      if (!allowDecorators) {
        failUnlessRecovering(self);
        return flags;
      }
      if (hasTrailingModifiers) return flags;
      hasTrailingDecorators = flags !== 0;
      seen = 0;
      decorator(self);
      continue;
    }
    if (!tIsModifier(token)) return flags;
    if ((token as TokenT) === TokenT.Const && !permitConst && self.lx.isConstBeforeBinding()) return flags;
    const pos = self.lx.start;
    const mark = self.lx.mark();
    let isModifier2: boolean;
    if ((token as TokenT) === TokenT.Const && permitConst) {
      // "We need to ensure that any subsequent modifiers appear on the same line"
      // oxc treats it like any other modifier.
      parserParserNext(self);
      isModifier2 = !self.lx.newlineBefore && canFollowModifier(self);
    } else {
      if ((token as TokenT) === TokenT.Static && ((flags & FLAGS_STATIC) !== 0 || (stopOnStaticBlock && peek(self) === TokenT.OpenBrace)))
        return flags;
      if ((token as TokenT) === TokenT.Default && of === ModifiersOf.ClassMember && self.options.dialect.oxc) {
        parserParserNext(self);
        isModifier2 = !self.lx.newlineBefore && canFollowModifier(self);
      } else {
        isModifier2 = nextCanFollowModifier(self);
      }
    }
    if (!isModifier2) {
      self.lx.reset(mark);
      return flags;
    }
    const flag = modifierFlag(token);
    if (seen !== 0 && self.options.dialect.oxc) modifierAfter(self.f.diagnostics, seen, flag, pos);
    seen = (seen | flag) >>> 0;
    flags = (flags | flag) >>> 0;
    hasTrailingModifiers = hasTrailingDecorators;
    self.s.modifiers.push(new Modifier({ kind: ModifierKindTag.Keyword, value: flag }, pos));
  }
}

/** `tryParseDecorator`: pushes the decorator on `s.modifiers`. */
function decorator<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  // The expression can be a class with decorators.
  if (isTooDeep(self)) return;
  const pos = self.lx.start;
  expect(self, TokenT.At);
  const saved = enterContext(self, DECORATOR, 0);
  const expression = self.decoratorExpression();
  self.context = saved;
  self.s.modifiers.push(new Modifier({ kind: ModifierKindTag.Decorator, value: expression }, pos));
}

/** Pops the modifiers above `base` and moves them into the file. */
export function takeModifiers<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  base: usize,
): Span<ModifierId> {
  if (self.s.modifiers.length === base) return EMPTY_SPAN;
  const start = self.f.modifiers.length;
  const items: Lasting<Modifier[]> = base <= self.s.modifiers.length ? subarray(self.s.modifiers.room, base, self.s.modifiers.length) : [];
  const len = items.length;
  if (items.length !== 0) {
    done2: {
      if (items.length === 1) {
        const only = items[0];
        if (self.f.modifiers.length < self.f.modifiers.capacity()) {
          self.f.modifiers.push(only);
          if (self.s.modifiers.length > 0) self.s.modifiers.pop();
          break done2;
        }
      }
      self.f.modifiers.add(items);
      self.s.modifiers.truncate(base);
    }
  }
  if (self.comments2) {
    const first = start < self.f.modifiers.length ? modifierAsNode(self.f.modifiers.room[start], start, self.f) : null;
    if (first !== null && first[1] <= self.lx.maxRelevantNodeStart)
      finishListElements(self, start, len, (file, index) =>
        index < file.modifiers.length ? modifierAsNode(file.modifiers.room[index], index, file) : null,
      );
  }
  return Span.new(start, len);
}

/** `parseDeclaration` */
function declaration<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): StmtId {
  const start = parserStart(self);
  const base = self.s.modifiers.length;
  // acorn stops here, no matter what else is wrong later.
  const holds =
    recovers(self) && self.lx.isScript && !self.options.dialect.oxc && (self.lx.token === TokenT.Import || self.lx.token === TokenT.Export);
  if (holds) errorAtToken(self, 1128, []);
  // Fast path: the common declarations have no modifiers.
  let flags: u32;
  const token = self.lx.token;
  let isDecorated: boolean;
  matched: {
    switch (token) {
      case TokenT.Var:
      case TokenT.Let:
      case TokenT.Function:
      case TokenT.Class:
      case TokenT.Enum:
      case TokenT.Import:
      case TokenT.Interface:
      case TokenT.Type:
        flags = 0;
        isDecorated = false;
        break matched;
      case TokenT.Const:
        if (self.lx.isConstBeforeBinding()) {
          flags = 0;
          isDecorated = false;
          break matched;
        }
        break;
    }
    const flags2 = modifiers(self, ModifiersOf.Declaration);
    // Also true if a keyword is repeated.
    const keywords = popcount32(flags2);
    flags = flags2;
    isDecorated = self.s.modifiers.length - base > keywords;
  }
  // JavaScript allows no other modifier before a declaration.
  const isInvalidJavascript =
    self.isEcmascript &&
    ((flags & (~(FLAGS_EXPORT | FLAGS_DEFAULT | FLAGS_ASYNC) & 0x1fbfffff)) !== 0 ||
      ((flags & FLAGS_ASYNC) !== 0 && self.lx.token !== TokenT.Function) ||
      hasDuplicateModifier(self, base, flags));
  if (isInvalidJavascript) {
    const flow = isFlow(self);
    if (flow) {
      flowDeclareBeforeExport(self, base, flags);
    } else if (!(!flow && self.options.dialect.oxc)) {
      // `oxc::declaration` reports what oxc reports.
      report(self);
    }
  }
  const saved = self.context;
  if ((flags & (FLAGS_AMBIENT | FLAGS_ABSTRACT)) !== 0) clearAwaitLikeOxc(self, flags);
  if ((flags & FLAGS_AMBIENT) !== 0) {
    if ((self.context & (TOP_LEVEL | IN_NAMESPACE)) !== TOP_LEVEL) self.f.rareSyntax = (self.f.rareSyntax | NESTED_DECLARE) >>> 0;
    self.context = (self.context | AMBIENT) >>> 0;
    // `parseClassDeclarationOrExpression`: an `await` in it never gets the statement reparsed.
    if (recovers(self) && self.lx.token === TokenT.Class && (flags & FLAGS_EXPORT) === 0 && hasContext(self, TOP_LEVEL))
      self.context = (self.context & ~AWAIT) >>> 0;
  }
  const statement = declarationWorker(self, start, base, flags);
  self.context = saved;
  const isOdd = self.options.isJavascript ? isInvalidJavascript : (flags & (~(FLAGS_EXPORT | FLAGS_DEFAULT) & 0x1fbfffff)) !== 0;
  if ((isDecorated || isOdd) && self.options.dialect.oxc) {
    const site = callSite(self);
    parserOxcDeclaration(self.f, self.lx.src, statement, site);
  }
  if (self.options.isJavascript) checkJsStatement(self, statement);
  return statement;
}

/** True if a keyword is repeated among the modifiers above `base`, whose combined flags are `flags`. */
function hasDuplicateModifier<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  base: usize,
  flags: Flags,
): boolean {
  const modifierList: Lasting<Modifier[]> =
    base <= self.s.modifiers.length ? subarray(self.s.modifiers.room, base, self.s.modifiers.length) : [];
  let count = 0;
  for (const item of modifierList) {
    if (item.kind.kind !== ModifierKindTag.Keyword) continue;
    count++;
  }
  return count !== popcount32(flags);
}

/**
 * oxc's `parse_ts_declaration_statement` clears the await context before `declare`, `abstract`
 * and the TypeScript-only declarations. `export` and `const enum` take a different path.
 * `declaration` restores the context.
 */
function clearAwaitLikeOxc<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, flags: Flags): void {
  "use inline";
  if (self.options.dialect.oxc && (flags & (FLAGS_EXPORT | FLAGS_CONST)) === 0) self.context = (self.context & ~AWAIT) >>> 0;
}

/** `parseDeclarationWorker` */
function declarationWorker<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  base: usize,
  flags: Flags,
): StmtId {
  const token = self.lx.token;
  matched: {
    arm: {
      switch (token) {
        case TokenT.Var:
        case TokenT.Let:
        case TokenT.Const:
        case TokenT.Using:
          return variableStatement(self, start, base, flags);
        case TokenT.Await:
          if (!recovers(self) || isAwaitUsingDeclaration(self)) return variableStatement(self, start, base, flags);
          break;
        case TokenT.Function:
          if ((flags & FLAGS_AMBIENT) !== 0 && isFlow(self)) return flowDeclareFunction(self, start, base, flags);
          return functionDeclaration(self, start, base, flags);
        case TokenT.Class:
          if ((flags & FLAGS_AMBIENT) !== 0 && isFlow(self)) return flowDeclareClass(self, start, base, flags);
          return classDeclaration(self, start, base, flags);
        case TokenT.Interface:
          if (isFlow(self)) return flowInterface(self, start, base, flags);
          clearAwaitLikeOxc(self, flags);
          return interfaceDeclaration(self, start, base, flags);
        case TokenT.Type:
          if (isFlow(self)) return flowTypeAlias(self, start, base, flags);
          clearAwaitLikeOxc(self, flags);
          return typeAliasDeclaration(self, start, base, flags);
        case TokenT.Enum:
          if (isFlow(self)) return flowEnum(self, start, base, flags);
          clearAwaitLikeOxc(self, flags);
          return outsideAwaitNames<GENERAL, COMMENTS, StmtId>(self, (p: Parser<GENERAL, COMMENTS>): StmtId =>
            enumDeclaration(p, start, base, flags),
          );
        case TokenT.Module:
          if (isFlow(self) && peek(self) === TokenT.Dot) return flowDeclareModuleExports(self, start, base);
          break arm;
        case TokenT.Global:
          if (self.isEcmascript) {
            fail(self);
            return STMT_ID_NONE;
          }
          break arm;
        case TokenT.Namespace:
          break arm;
        case TokenT.Import:
          return importDeclarationOrImportEquals(self, start, base, flags);
        case TokenT.Export: {
          const export_ = self.lx.start;
          parserParserNext(self);
          switch (self.lx.token) {
            case TokenT.Default:
              if ((flags & FLAGS_AMBIENT) !== 0 && isFlow(self)) return flowDeclareExportDefaultType(self, start, base, export_);
              return exportAssignment(self, start, base);
            case TokenT.Equals:
              return exportAssignment(self, start, base);
            case TokenT.As:
              return namespaceExportDeclaration(self, start, base);
            default:
              return exportDeclaration(self, start, base);
          }
          break matched;
        }
      }
      if (isFlow(self)) return flowDeclarationAtWord(self, start, base, flags);
      return missingDeclaration(self, start, base);
    }
    clearAwaitLikeOxc(self, flags);
    return outsideAwaitNames<GENERAL, COMMENTS, StmtId>(self, (p: Parser<GENERAL, COMMENTS>): StmtId =>
      moduleDeclaration(p, start, base, flags),
    );
  }
}

/**
 * The tail of `parseDeclarationWorker`: a `MissingDeclaration`, stored as an empty statement.
 * Its decorators become statements before it in the list being parsed.
 */
function missingDeclaration<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  base: usize,
): StmtId {
  "use cold";
  if (!recovers(self)) {
    fail(self);
    return STMT_ID_NONE;
  }
  const end = self.lx.fullStart;
  if (self.options.dialect.oxc) missingDeclarationLikeOxc(self, base);
  else error(self, 1146, [end, DIAGNOSTIC_NO_LENGTH], []);
  const base2 = Math.min(base, self.s.modifiers.length);
  for (const modifier of self.s.modifiers.splitOff(base2).all()) {
    const kind = modifier.kind;
    if (kind.kind === ModifierKindTag.Decorator) {
      const expression = kind.value;
      const statement = strayDecorator(self, expression, modifier.pos, end);
      self.s.ids.push(statement);
    }
  }
  return addStmt(self, { kind: StmtKindTag.Empty }, start, EMPTY_SPAN);
}

/**
 * Wraps `expression` in a statement. It belongs to a decorator that decorates nothing, which
 * `checkDecorators` doesn't visit. `at`: its `@`. `end`: the end of the decorators.
 */
function strayDecorator<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  expression: ExprId,
  at: u32,
  end: u32,
): StmtId {
  const expressionSpan = expression < self.f.exprs.length ? self.f.exprs.room[expression] : null;
  const expressionSpan2: [u32, u32] = expressionSpan !== null ? [expressionSpan.pos, expressionSpan.end] : [at, at];
  // The outermost parentheses are the last.
  let start: u32;
  const all = self.f.parens.all();
  let found: [u32, u32, u32] | null = null;
  for (let i = all.length - 1; i >= 0; i--) {
    const item = all[i];
    if (item[0] === expression) {
      found = item;
      break;
    }
  }
  let last: u32;
  if (found !== null) {
    const [, open, close] = found;
    start = open;
    last = close;
  } else {
    start = expressionSpan2[0];
    last = expressionSpan2[1];
  }
  self.f.strayDecorators.push([start, end]);
  const id = self.f.stmts.length;
  self.f.stmts.push(new Stmt({ kind: StmtKindTag.Expr, value: expression }, start, new TextRange((at + 1) >>> 0, last)));
  return id;
}

/** Adds `statement` to the list that is parsed. In compiled JavaScript `a, b;` is the statements `a;` and `b;`. */
export function pushStatement<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, statement: StmtId): void {
  "use inline";
  self.s.ids.push(statement);
  if (self.isEcmascript && self.options.compiles) {
    const stmtKind = statement < self.f.stmts.length ? self.f.stmts.room[statement].kind : null;
    if (stmtKind !== null && stmtKind.kind === StmtKindTag.Expr) {
      const expression = stmtKind.value;
      if (isComma(self, expression)) splitCommaStatement(self, statement, expression);
    }
  }
}

function isComma<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, expression: ExprId): boolean {
  const written = expression < self.f.exprs.length ? self.f.exprs.room[expression].kind : null;
  if (written !== null && written.kind === ExprKindTag.Binary && written.op === BinOp.Comma) return true;
  return false;
}

/** `bun run` leaves out what only reads, and the text of a function and the module format go by the whole list. */
function isKept<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, operand: ExprId): boolean {
  const waiting = pinned(vecOf<u32>([operand]));
  while (waiting.length > 0) {
    const part = waiting.pop();
    // An operand that is missing has been reported as a syntax error.
    if (part >= self.f.exprs.length) continue;
    const expression = self.f.exprs.room[part];
    const kind = expression.kind;
    switch (kind.kind) {
      case ExprKindTag.Call:
      case ExprKindTag.Assign:
      case ExprKindTag.Await:
      case ExprKindTag.Yield:
        return true;
      case ExprKindTag.Unary:
        switch (kind.op) {
          case UnOp.Delete:
          case UnOp.PreInc:
          case UnOp.PreDec:
          case UnOp.PostInc:
          case UnOp.PostDec:
            return true;
          default:
            waiting.push(kind.operand);
            continue;
        }
        break;
      case ExprKindTag.Binary:
        waiting.pushAll(kind.left, kind.right);
        break;
      case ExprKindTag.Cond: {
        const { test, branches } = kind;
        const branches2 = fileInBranches_Growable(self.f, branches);
        waiting.pushAll(test, branches2.yes, branches2.no);
        break;
      }
    }
  }
  return false;
}

function keepsAllOperands<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, expression: ExprId): boolean {
  const waiting = pinned(vecOf<u32>([expression]));
  while (waiting.length > 0) {
    const operand = waiting.pop();
    if (operand >= self.f.exprs.length) return false;
    const kind = self.f.exprs.room[operand].kind;
    if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma) waiting.pushAll(kind.left, kind.right);
    else if (!isKept(self, operand)) return false;
  }
  return true;
}

function splitCommaStatement<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  statement: StmtId,
  expression: ExprId,
): void {
  if (!keepsAllOperands(self, expression)) return;
  const end = self.f.stmts.room[statement].loc.end;
  const waiting = pinned(vecOf<u32>([expression]));
  let last: StmtId = statement;
  let isFirst: boolean = true;
  while (waiting.length > 0) {
    const operand = waiting.pop();
    const expr = self.f.exprs.room[operand];
    if (expr.kind.kind === ExprKindTag.Binary && expr.kind.op === BinOp.Comma) {
      const { left, right } = expr.kind;
      // An operand that is missing has been reported as a syntax error.
      self.f.exprs.room[operand] = self.f.exprs.room[operand].withKind({ kind: ExprKindTag.Null });
      for (const item of [right, left] as const) {
        if (!exprIdIsSome(item)) continue;
        waiting.push(item);
      }
      continue;
    }
    const expr2 = self.f.exprs.room[operand];
    const { pos, end } = expr2;
    const old = isFirst;
    isFirst = false;
    if (old) {
      self.f.stmts.room[statement] = self.f.stmts.room[statement].withKind({ kind: StmtKindTag.Expr, value: operand });
      self.f.stmts.room[statement] = self.f.stmts.room[statement].withLoc(self.f.stmts.room[statement].loc.withEnd(end));
      continue;
    }
    last = self.f.stmts.length;
    self.f.stmts.push(new Stmt({ kind: StmtKindTag.Expr, value: operand }, pos, new TextRange(pos, end)));
    self.s.ids.push(last);
  }
  self.f.stmts.room[last] = self.f.stmts.room[last].withLoc(self.f.stmts.room[last].loc.withEnd(end));
}

/** Parses `Options.part`, at its first token, into the file's only statement. Nothing after it is read. */
export function part<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, goal: Goal): StmtId {
  const start = parserStart(self);
  let statement: StmtId;
  switch (goal) {
    case Goal.Expression: {
      const expression = self.expressionAllowingIn();
      statement = addStmt(self, { kind: StmtKindTag.Expr, value: expression }, start, EMPTY_SPAN);
      break;
    }
    case Goal.Declaration: {
      const token = self.lx.token;
      if (!(token === TokenT.Var || token === TokenT.Let || token === TokenT.Const)) fail(self);
      const declarations = variableDeclarationList(self, false, 0);
      statement = addStmt(self, { kind: StmtKindTag.Var, value: declarations }, start, EMPTY_SPAN);
      break;
    }
    default: {
      const ty = parserTy(self);
      const alias = fileInAddAlias(
        self.f,
        new Alias(/* name */ empty, start.pos, /* flags */ 0, /* typeParams */ EMPTY_SPAN, ty, STMT_ID_NONE),
      );
      const statement2 = addStmt(self, { kind: StmtKindTag.TypeAlias, value: alias }, start, EMPTY_SPAN);
      self.f.aliases.room[alias] = self.f.aliases.room[alias].withStmt(statement2);
      statement = statement2;
      break;
    }
  }
  self.end = [self.lx.fullStart, self.lx.end];
  self.lx.stop();
  return statement;
}

/** `parseVariableStatement` */
function variableStatement<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  base: usize,
  flags: Flags,
): StmtId {
  const decls = variableDeclarationList(self, false, (flags & FLAGS_EXPORT) >>> 0);
  semicolon(self);
  const modifiers = takeModifiers(self, base);
  return addStmt(self, { kind: StmtKindTag.Var, value: decls }, start, modifiers);
}

/** `parseVariableDeclarationList` */
function variableDeclarationList<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  isInFor: boolean,
  flags: Flags,
): Span<VarDeclId> {
  const token = self.lx.token;
  let kind: VarKind;
  switch (token) {
    case TokenT.Var:
      kind = VarKind.Var;
      break;
    case TokenT.Let:
      kind = VarKind.Let;
      break;
    case TokenT.Const:
      kind = VarKind.Const;
      break;
    case TokenT.Using:
      self.f.rareSyntax = (self.f.rareSyntax | ODD_DECLARATION) >>> 0;
      checkExportedUsingLikeOxc(self, flags, self.lx.start);
      kind = VarKind.Using;
      break;
    default: {
      self.noteAwait();
      self.suspensions = (self.suspensions + 1) >>> 0;
      self.f.rareSyntax = (self.f.rareSyntax | (AWAIT_USING | ODD_DECLARATION)) >>> 0;
      // Same as for an `await` expression: see `operandOfAwaitOutsideAsync`.
      if (self.options.dialect.oxc && !hasContext(self, AWAIT)) flagEarlyError(self, 1308, [self.lx.start, 0], []);
      const keyword = self.lx.start;
      parserParserNext(self);
      if (self.lx.token !== TokenT.Using) fail(self);
      checkExportedUsingLikeOxc(self, flags, keyword);
      kind = VarKind.AwaitUsing;
    }
  }
  parserParserNext(self);
  // `for (let of X) { }`: the list is empty, and `of` is the keyword.
  if (recovers(self) && self.lx.token === TokenT.Of && !self.options.dialect.oxc && isBeforeIdentifierAndCloseParen(self)) {
    self.f.rareSyntax = (self.f.rareSyntax | ODD_DECLARATION) >>> 0;
    return EMPTY_SPAN;
  }
  const flags2 = (flags | ambient(self)) >>> 0;
  const saved = isInFor ? enterContext(self, DISALLOW_IN, 0) : enterContext(self, 0, DISALLOW_IN);
  const declares = kind === VarKind.Var ? Declares.Var : Declares.Lexical;
  const base = self.s.varDecls.length;
  const lists = enterList(self, ListKind.VariableDeclarations);
  while (isAtElement(self, ListKind.VariableDeclarations)) {
    // `isListElement`, `isListTerminator`: the list can be empty, and can end with a comma.
    // The checker reports both.
    const holds =
      !isBindingIdentifier(self) &&
      holdsFor(self.lx.token, token => !(token === TokenT.OpenBracket || token === TokenT.OpenBrace || token === TokenT.PrivateIdentifier));
    const holds2 =
      holds &&
      (!self.isEcmascript || (self.options.dialect.oxc && self.s.varDecls.length > base)) &&
      (canParseSemicolon(self) || holdsFor(self.lx.token, token => token === TokenT.In || token === TokenT.Of));
    if (holds2) {
      // The linter reports what follows the comma with oxc's message.
      self.f.rareSyntax = (self.f.rareSyntax | ODD_DECLARATION) >>> 0;
      break;
    }
    // `parseVariableDeclaration`
    const full = self.lx.fullStart;
    const token = self.lx.token;
    let pat: PatId;
    if (token === TokenT.PrivateIdentifier) {
      pat = missingBindingIdentifier(self, 18029);
    } else if ((token === TokenT.OpenBracket || token === TokenT.OpenBrace) && isInFor && recovers(self)) {
      // `parseArrayBindingPattern`, `parseObjectBindingPattern`: `in` is an operator.
      const saved = enterContext(self, 0, DISALLOW_IN);
      const pat2 = identifierOrPattern(self);
      self.context = saved;
      pat = pat2;
    } else {
      pat = identifierOrPattern(self);
    }
    declarePattern(self, pat, declares);
    let flags: Flags = flags2;
    if (!isInFor && self.lx.token === TokenT.Exclamation && !self.lx.newlineBefore) {
      const pat2 = pat < self.f.pats.length ? self.f.pats.room[pat] : null;
      if (pat2 !== null && pat2.kind.kind === PatKindTag.Ident) {
        parserParserNext(self);
        flags = (flags | FLAGS_DEFINITE) >>> 0;
      }
    }
    let ty: TypeNodeId = typeAnnotation(self);
    let init: ExprId;
    for (;;) {
      const token = self.lx.token;
      if (token === TokenT.Equals) {
        init = initializer(self);
        break;
      }
      if (token === TokenT.Question && typeNodeIdIsNone(ty) && self.isTypescriptForOxc) {
        // oxc reports the `?` and continues.
        const { start: at, end: at2 } = self.lx;
        optionalDeclaration(self.f.diagnostics, [at, at2]);
        parserParserNext(self);
        ty = typeAnnotation(self);
        continue;
      }
      const holds = (flags & FLAGS_AMBIENT) === 0 && !(isInFor && holdsFor(token as TokenT, t => t === TokenT.Of || t === TokenT.In));
      const holds2 =
        holds && (kind === VarKind.Const || !(pat < self.f.pats.length && self.f.pats.room[pat].kind.kind === PatKindTag.Ident));
      if (holds2) self.f.rareSyntax = (self.f.rareSyntax | ODD_DECLARATION) >>> 0;
      const holds3 =
        self.isTypescriptForOxc &&
        (flags & FLAGS_AMBIENT) === 0 &&
        !(pat < self.f.pats.length && self.f.pats.room[pat].kind.kind === PatKindTag.Ident);
      if (holds3 && !(isInFor && holdsFor(token as TokenT, t => t === TokenT.Of || t === TokenT.In))) {
        const next = self.lx.start;
        patternWithoutInitializer(self.f, pat, next);
      }
      init = EXPR_ID_NONE;
      break;
    }
    const declaration: VarDecl = new VarDecl(pat, ty, init, kind, flags, /* loc */ new TextRange(full, self.lx.fullStart));
    const holds3 =
      (flags & (FLAGS_AMBIENT | FLAGS_DEFINITE)) !== 0 &&
      (exprIdIsSome(init) ||
        (flags & FLAGS_DEFINITE) !== 0 ||
        holdsFor(kind, varKind => varKind === VarKind.Using || varKind === VarKind.AwaitUsing));
    if (holds3 && self.isTypescriptForOxc) variable(self.f, self.lx.src, declaration);
    self.s.varDecls.push(declaration);
    if (!eat(self, TokenT.Comma) && !continuesWithoutComma(self, ListKind.VariableDeclarations, full)) break;
  }
  leaveList(self, lists);
  self.context = saved;
  const start = self.f.varDecls.length;
  const items: Lasting<VarDecl[]> = base <= self.s.varDecls.length ? subarray(self.s.varDecls.room, base, self.s.varDecls.length) : [];
  const len = items.length;
  if (items.length !== 0) {
    done2: {
      if (items.length === 1) {
        const only = items[0];
        if (self.f.varDecls.length < self.f.varDecls.capacity()) {
          self.f.varDecls.push(only);
          if (self.s.varDecls.length > 0) self.s.varDecls.pop();
          break done2;
        }
      }
      self.f.varDecls.add(items);
      self.s.varDecls.truncate(base);
    }
  }
  if (self.comments2) {
    const first = start < self.f.varDecls.length ? varDeclAsNode(self.f.varDecls.room[start], start, self.f) : null;
    if (first !== null && first[1] <= self.lx.maxRelevantNodeStart)
      finishListElements(self, start, len, (file, index) =>
        index < file.varDecls.length ? varDeclAsNode(file.varDecls.room[index], index, file) : null,
      );
  }
  const decls = Span.new<VarDeclId>(start, len);
  if (decls.len !== 1 && (decls.len === 0 || holdsFor(self.lx.token, token => token === TokenT.Of || token === TokenT.In)))
    self.f.rareSyntax = (self.f.rareSyntax | ODD_DECLARATION) >>> 0;
  if (readsJsdoc(self)) variableDeclarationsJsdoc(self, decls);
  return decls;
}

/** `nextIsIdentifierAndCloseParen`, in a `lookAhead`. */
function isBeforeIdentifierAndCloseParen<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  "use cold";
  return lookAhead<GENERAL, COMMENTS, boolean>(self, p => {
    parserParserNext(p);
    if (!isIdentifier(p)) return false;
    parserParserNext(p);
    return p.lx.token === TokenT.CloseParen;
  });
}

/** `parseInitializer`, at the `=`. */
function initializer<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): ExprId {
  parserParserNext(self);
  return self.assignmentExpression();
}

/** `parseInitializer` */
export function optionalInitializer<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): ExprId {
  "use inline";
  if (self.lx.token === TokenT.Equals) return initializer(self);
  return EXPR_ID_NONE;
}

/** `parseEnumDeclaration` */
function enumDeclaration<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  base: usize,
  flags: Flags,
): StmtId {
  // `enum` is a reserved word in JavaScript. After `const` it's where a name belongs, which
  // `oxc::declaration` reports. For `let enum;` it has already been reported.
  if (self.options.isJavascript && (flags & FLAGS_CONST) === 0 && self.options.dialect.oxc) {
    const holds =
      self.f.diagnostics.length > 0 &&
      holdsFor(
        self.f.diagnostics.room[self.f.diagnostics.length - 1],
        it => it.kind === DiagnosticKind.Parse && it.start === self.lx.start,
      );
    if (!holds) unexpectedLikeOxc(self);
  }
  parserParserNext(self);
  if (self.lx.token !== TokenT.Identifier && self.isTypescriptForOxc) checkTypeNameLikeOxc(self, TypeName.Enum);
  let name: u32;
  let namePos: u32;
  if (isIdentifier(self)) {
    const identifier2 = parserIdentifier(self);
    name = identifier2[0];
    namePos = identifier2[1];
  } else {
    const missingName2 = missingName(self);
    name = missingName2[0];
    namePos = missingName2[1];
  }
  const x = (flags & FLAGS_CONST) !== 0;
  declare(self, name, x ? Declares.ConstEnum : Declares.Enum);
  const hasMembers = expect(self, TokenT.OpenBrace);
  openScope(self);
  const saved = enterContext(self, 0, self.clearedInTypes);
  const members = self.s.enumMembers.length;
  const lists = enterList(self, ListKind.EnumMembers);
  while (hasMembers && isInList(self, TokenT.CloseBrace) && isAtElement(self, ListKind.EnumMembers)) {
    // `parseEnumMember`
    const member = parserStart(self);
    // The checker reports a number, a computed name and so on.
    const bigint_ = self.lx.token === TokenT.BigInt ? self.lx.text() : null;
    const token = self.lx.token;
    const isOdd = token === TokenT.OpenBracket || token === TokenT.Number || token === TokenT.BigInt || token === TokenT.PrivateIdentifier;
    const propertyName = self.propertyName();
    let propKey = propertyName[0];
    let nameKind = propertyName[1];
    if (isOdd && self.isTypescriptForOxc) {
      const name = member.pos;
      const name2 = self.lx.fullStart;
      enumMemberName(self.f.diagnostics, self.lx.src, [name, name2]);
    }
    if (bigint_ !== null) propKey = { kind: PropKeyKind.Name, value: atom(self, bigint_) } as PropKey;
    let name: u32;
    let computedName: u32;
    matched: {
      let name2: SemaAtom;
      switch (propKey.kind) {
        case PropKeyKind.Name:
          name2 = propKey.value;
          break;
        case PropKeyKind.Private:
          name2 = propKey.value;
          break;
        case PropKeyKind.Computed: {
          const e = propKey.value;
          // oxc treats `["a"]` as a name.
          mayRedeclare(self);
          nameKind = NameKind.Identifier;
          name = ATOM_NONE;
          computedName = e;
          break matched;
        }
        case PropKeyKind.None:
          name = ATOM_NONE;
          computedName = EXPR_ID_NONE;
          break matched;
      }
      declare(self, name2, Declares.EnumMember);
      name = name2;
      computedName = EXPR_ID_NONE;
    }
    const saved = enterContext(self, 0, DISALLOW_IN);
    const init = optionalInitializer(self);
    self.context = saved;
    self.s.enumMembers.push(
      new EnumMember(name, nameKind, computedName, init, member.pos, /* loc */ new TextRange(member.full, self.lx.fullStart)),
    );
    if (!eat(self, TokenT.Comma) && !continuesWithoutComma(self, ListKind.EnumMembers, member.full)) break;
  }
  leaveList(self, lists);
  self.context = saved;
  closeScope(self);
  if (hasMembers) expect(self, TokenT.CloseBrace);
  if (self.isTypescriptForOxc) enumMembers(self.f, subarray(self.s.enumMembers.room, members, self.s.enumMembers.length));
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
    new Enum(name, namePos, (ambient(self) | (flags & (FLAGS_CONST | FLAGS_EXPORT))) >>> 0, members2, STMT_ID_NONE),
  );
  const modifiers = takeModifiers(self, base);
  const statement = addStmt(self, { kind: StmtKindTag.Enum, value: declaration }, start, modifiers);
  self.f.enums.room[declaration] = self.f.enums.room[declaration].withStmt(statement);
  return statement;
}

/** `parseModuleDeclaration` */
function moduleDeclaration<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  base: usize,
  flags: Flags,
): StmtId {
  const flags2 = (ambient(self) | (flags & FLAGS_EXPORT)) >>> 0;
  const keyword = self.lx.token;
  let name: ModuleName;
  let namePos: u32;
  let specifiesModule: boolean;
  if (keyword === TokenT.Global) {
    // `parseAmbientExternalModuleDeclaration`
    const next = self.lx.start;
    name = { kind: ModuleNameKind.Global } as ModuleName;
    namePos = next;
    specifiesModule = false;
    // `parseIdentifier`
    nextAfterName(self);
  } else {
    parserParserNext(self);
    let isString = self.lx.token === TokenT.String;
    // A string is only a valid name after `module`.
    if (isString && (keyword as TokenT) === TokenT.Namespace) {
      if (recovers(self)) isString = false;
      else report(self);
    }
    if (!isString) {
      const modifiers = takeModifiers(self, base);
      const identifier = parserIdentifier(self);
      declare(self, identifier[0], Declares.Namespace);
      return namespaceDeclaration(self, start, modifiers, flags2, (keyword as TokenT) === TokenT.Module, identifier);
    }
    const next = self.lx.start;
    name = { kind: ModuleNameKind.String, value: self.lx.atom } as ModuleName;
    namePos = next;
    specifiesModule = false;
    nextAfterString(self);
  }
  let body: IdList<StmtId>;
  let hasBody: boolean;
  if (self.lx.token === TokenT.OpenBrace) {
    body = moduleBlock(self);
    hasBody = true;
  } else {
    semicolon(self);
    body = EMPTY_ID_LIST;
    hasBody = false;
  }
  const declaration = fileInAddModule(
    self.f,
    new Module(name, namePos, flags2, body, hasBody, specifiesModule, /* isErased */ (flags2 & FLAGS_AMBIENT) !== 0, STMT_ID_NONE),
  );
  const modifiers = takeModifiers(self, base);
  const statement = addStmt(self, { kind: StmtKindTag.Module, value: declaration }, start, modifiers);
  self.f.modules.room[declaration] = self.f.modules.room[declaration].withStmt(statement);
  return statement;
}

/** `parseIdentifierName`, for the `b` of `namespace a.b`. */
function nameOfNestedNamespace<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): [SemaAtom, u32] {
  if (!recovers(self)) return parserIdentifier(self);
  const [name, namePos]: [SemaAtom, u32] = identifierName(self);
  return [noteIdentifier(self, name, namePos), namePos];
}

/** `parseModuleOrNamespaceDeclaration`, after the name. */
function namespaceDeclaration<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  modifiers: Span<ModifierId>,
  flags: Flags,
  specifiesModule: boolean,
  given: [SemaAtom, u32],
): StmtId {
  const [name, namePos] = given;
  if (isTooDeep(self)) return STMT_ID_NONE;
  let body: IdList<StmtId>;
  if (self.lx.token === TokenT.Dot) {
    parserParserNext(self);
    // The `b` of `namespace a.b` is exported from `a`, and its node starts at its name.
    const inner = parserStart(self);
    const nested = nameOfNestedNamespace(self);
    const flags2 = ((flags & FLAGS_AMBIENT) | FLAGS_EXPORT) >>> 0;
    const inner2 = namespaceDeclaration(self, inner, EMPTY_SPAN, flags2, specifiesModule, nested);
    // ESTree has one declaration for `a.b`.
    unfinishNode(self, { kind: NodeDataKind.Stmt, value: inner2 });
    if (self.options.isJavascript) checkJsStatement(self, inner2);
    body = fileInList(self.f, [inner2]);
  } else {
    const body2 = moduleBlock(self);
    if (self.isTypescriptForOxc) {
      const isAmbient = (flags & FLAGS_AMBIENT) !== 0;
      namespaceBody(self.f, self.lx.src, body2, isAmbient);
    }
    body = body2;
  }
  const declaration = fileInAddModule(
    self.f,
    new Module(
      { kind: ModuleNameKind.Ident, value: name },
      namePos,
      flags,
      body,
      /* hasBody */ true,
      specifiesModule,
      /* isErased */ fileInErasesNamespace(self.f, flags, body),
      STMT_ID_NONE,
    ),
  );
  const statement = addStmt(self, { kind: StmtKindTag.Module, value: declaration }, start, modifiers);
  self.f.modules.room[declaration] = self.f.modules.room[declaration].withStmt(statement);
  return statement;
}

/** `parseModuleBlock` */
function moduleBlock<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): IdList<StmtId> {
  if (!expect(self, TokenT.OpenBrace)) return EMPTY_ID_LIST;
  const saved = enterModuleBlock(self);
  openScopeForVars(self);
  const prologue = self.options.compiles ? Prologue.Directives : Prologue.NoneInModuleBlock;
  const list = statementsUntilCloseBrace(self, prologue);
  closeScope(self);
  self.context = saved;
  expect(self, TokenT.CloseBrace);
  return list;
}

/** Returns the context to restore. */
function enterModuleBlock<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): u32 {
  // Inside a function it keeps the function's context. oxc treats an `await` in an exported
  // namespace as a top-level `await`.
  // TypeScript reparses a namespace in the module's await context.
  const context = hasContext(self, TOP_LEVEL);
  const saved =
    context && self.options.dialect.oxc && hasContext(self, AWAIT)
      ? self.context
      : context && !firstParseIsOff(self)
        ? enterContext(self, 0, (TOP_LEVEL | (self.clearedInTypes & ~AWAIT)) >>> 0)
        : context
          ? enterContext(self, 0, (TOP_LEVEL | self.clearedInTypes) >>> 0)
          : self.context;
  self.context = ((self.context & ~(IN_LOOP | IN_SWITCH)) | IN_NAMESPACE) >>> 0;
  return saved;
}

/**
 * `parseList(PCBlockStatements, parseStatement)`. Always inlined, so an open `{` doesn't cost
 * an extra stack frame.
 */
export function statementsUntilCloseBrace<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  prologue: Prologue,
): IdList<StmtId> {
  "use inline";
  const base = self.s.ids.length;
  const lists = enterList(self, ListKind.BlockStatements);
  const reparsed = self.jsdoc.reparsed.length;
  const strays = self.s.strayDecorators.length;
  let isInPrologue = prologue === Prologue.Directives;
  while (isInList(self, TokenT.CloseBrace) && isAtElement(self, ListKind.BlockStatements)) {
    if (prologue === Prologue.NoneInModuleBlock && mayBeParsedAhead(self)) {
      for (const statement of takeParsedAhead(self).all()) pushStatement(self, statement);
      continue;
    }
    const statement = parserStatement(self);
    if (isInPrologue) isInPrologue = takeDirective(self, statement);
    takeStrayDecorators(self, strays);
    if (readsJsdoc(self)) {
      statementJsdoc(self, statement);
      listReparsed(self, reparsed);
    }
    pushStatement(self, statement);
  }
  leaveList(self, lists);
  return takeIds<GENERAL, COMMENTS, StmtId>(self, base);
}

/** `parseBlock` */
export function parserBlock<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): StmtId {
  "use inline";
  openScope(self);
  const block = blockInOpenScope(self);
  closeScope(self);
  return block;
}

/** `block` for a `catch` block, which shares a scope with the parameter. */
function blockInOpenScope<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): StmtId {
  "use inline";
  const start = parserStart(self);
  if (!expect(self, TokenT.OpenBrace)) {
    return addStmt(self, { kind: StmtKindTag.Block, value: EMPTY_ID_LIST }, start, EMPTY_SPAN);
  }
  const list = statementsUntilCloseBrace(self, Prologue.None);
  expectMatching(self, [TokenT.OpenBrace, TokenT.CloseBrace], start.pos);
  if (self.lx.token === TokenT.Equals) equalsAfterBlock(self);
  return addStmt(self, { kind: StmtKindTag.Block, value: list }, start, EMPTY_SPAN);
}

/** The tail of `parseBlock`, at a `=` after the `}`. Reports and skips it. */
export function equalsAfterBlock<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use cold";
  if (recovers(self)) {
    errorAtToken(self, 2809, []);
    parserParserNext(self);
  }
}

/** `(` expression `)` */
function parenthesizedCondition<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): ExprId {
  const open = self.lx.start;
  const open2 = expect(self, TokenT.OpenParen) ? open : null;
  const test = self.expressionAllowingIn();
  expectMatching(self, [TokenT.OpenParen, TokenT.CloseParen], open2);
  return test;
}

function ifStatement<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): StmtId {
  const start = parserStart(self);
  parserParserNext(self);
  const test = parenthesizedCondition(self);
  const yes = embeddedStatement(self);
  const no = eat(self, TokenT.Else) ? embeddedStatement(self) : STMT_ID_NONE;
  return addStmt(self, { kind: StmtKindTag.If, test, yes, no }, start, EMPTY_SPAN);
}

function bodyOfLoop<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): StmtId {
  "use inline";
  const saved = enterContext(self, IN_LOOP, 0);
  const body = embeddedStatement(self);
  self.context = saved;
  return body;
}

function doStatement<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): StmtId {
  const start = parserStart(self);
  parserParserNext(self);
  const body = bodyOfLoop(self);
  expect(self, TokenT.While);
  const test = parenthesizedCondition(self);
  // "do;while(0)x will have a semicolon inserted before x."
  eatSemicolon(self);
  return addStmt(self, { kind: StmtKindTag.DoWhile, body, test }, start, EMPTY_SPAN);
}

function whileStatement<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): StmtId {
  const start = parserStart(self);
  parserParserNext(self);
  const test = parenthesizedCondition(self);
  const body = bodyOfLoop(self);
  return addStmt(self, { kind: StmtKindTag.While, test, body }, start, EMPTY_SPAN);
}

/** `parseWithStatement` */
function withStatement<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): StmtId {
  "use noinline";
  const start = parserStart(self);
  parserParserNext(self);
  const open = self.lx.start;
  const open2 = expect(self, TokenT.OpenParen) ? open : null;
  const object = self.expressionAllowingIn();
  const close = self.lx.start;
  expectMatching(self, [TokenT.OpenParen, TokenT.CloseParen], open2);
  const body = embeddedStatement(self);
  const end = body < self.f.stmts.length ? self.f.stmts.room[body].loc.end : 0;
  self.f.withBodies.push([(close + 1) >>> 0, end]);
  return addStmt(self, { kind: StmtKindTag.With, object, body }, start, EMPTY_SPAN);
}

/** `parseForOrForInOrForOfStatement` */
function forStatement<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): StmtId {
  "use noinline";
  const start = parserStart(self);
  parserParserNext(self);
  const isAwait = self.lx.token === TokenT.Await;
  if (isAwait) {
    self.f.rareSyntax = (self.f.rareSyntax | FOR_AWAIT) >>> 0;
    const { hasTopLevelAwait: before, hasPlainTopLevelAwait: before2 } = self;
    self.noteAwait();
    // For oxc, `for await` says nothing about whether the file is a module.
    if (self.options.dialect.oxc) {
      self.hasTopLevelAwait = before;
      self.hasPlainTopLevelAwait = before2;
    }
    parserParserNext(self);
  }
  expect(self, TokenT.OpenParen);
  openScope(self);
  let init: StmtId = STMT_ID_NONE;
  let startsWithLet: boolean = false;
  let startsWithAsync: boolean = false;
  if (self.lx.token !== TokenT.Semicolon) {
    const at = parserStart(self);
    startsWithLet = self.lx.token === TokenT.Let;
    startsWithAsync = self.lx.token === TokenT.Async;
    const token = self.lx.token;
    let isDeclaration: boolean;
    switch (token) {
      case TokenT.Let:
        if (self.isEcmascript || self.options.dialect.oxc) {
          isDeclaration = isLetDeclaration(self);
          break;
        }
        isDeclaration = true;
        break;
      case TokenT.Var:
      case TokenT.Const:
        isDeclaration = true;
        break;
      case TokenT.Using:
        isDeclaration = lookAhead(self, p => nextIsBindingOnSameLine(p, true));
        break;
      case TokenT.Await:
        isDeclaration = isAwaitUsingDeclaration(self);
        break;
      default:
        isDeclaration = false;
    }
    let kind: StmtKind;
    if (isDeclaration) {
      kind = { kind: StmtKindTag.Var, value: variableDeclarationList(self, true, 0) };
    } else {
      const saved = enterContext(self, DISALLOW_IN, 0);
      const expression = self.expression();
      self.context = saved;
      kind = { kind: StmtKindTag.Expr, value: expression };
    }
    init = addStmt(self, kind, at, EMPTY_SPAN);
  }
  // Set in every dialect, because the JavaScript checks and the oxfmt checks read the bit too.
  const token = self.lx.token;
  if (token === TokenT.Of || token === TokenT.In) {
    const stmtKind = init < self.f.stmts.length ? self.f.stmts.room[init].kind : null;
    if (stmtKind !== null && stmtKind.kind === StmtKindTag.Var) {
      const [from, to]: [usize, usize] = stmtKind.value.range();
      if (from <= to && to <= self.f.varDecls.length) {
        if (subarray(self.f.varDecls.room, from, to).some(x => exprIdIsSome(x.init) || typeNodeIdIsSome(x.ty)))
          self.f.rareSyntax = (self.f.rareSyntax | ODD_LOOP_HEAD) >>> 0;
      }
    }
  }
  if (startsWithAsync && !isAwait && self.lx.token === TokenT.Of) {
    if (
      init < self.f.stmts.length &&
      holdsFor(self.f.stmts.room[init], it => it.loc.end === (it.start + 5) >>> 0) &&
      self.options.dialect.oxc
    ) {
      const at2 = (self.lx.fullStart - 5) >>> 0;
      asyncBeforeOf(self.f.diagnostics, at2);
    }
  }
  const token2 = self.lx.token;
  if (token2 === TokenT.Of || token2 === TokenT.In) {
    const stmtKind = init < self.f.stmts.length ? self.f.stmts.room[init].kind : null;
    if (stmtKind !== null && stmtKind.kind === StmtKindTag.Expr) {
      const target = stmtKind.value;
      self.noteTarget(target);
    }
  }
  if (self.lx.token === TokenT.Of && startsWithLet) {
    const at = init;
    const stmt = at < self.f.stmts.length ? (self.f.stmts.room[at].kind.kind === StmtKindTag.Expr ? self.f.stmts.room[at] : null) : null;
    if (stmt !== null) {
      const at = stmt.start;
      const stmtAt = stmt.loc.end;
      if (self.options.dialect.oxc) letBeforeOf(self.f.diagnostics, [at, stmtAt]);
      else report(self);
    }
  }
  // oxc also parses the other loop forms after `for await`.
  const isOtherLoop =
    isAwait && holdsFor(self.lx.token, token => token === TokenT.In || token === TokenT.Semicolon) && self.options.dialect.oxc;
  let kind: StmtKind;
  if (((isAwait && !isOtherLoop) || self.lx.token === TokenT.Of) && expect(self, TokenT.Of)) {
    const saved = enterContext(self, 0, DISALLOW_IN);
    const expr = self.assignmentExpression();
    self.context = saved;
    expect(self, TokenT.CloseParen);
    const body = bodyOfLoop(self);
    kind = { kind: StmtKindTag.ForOf, left: init, expr, body, isAwait };
  } else if (eat(self, TokenT.In)) {
    const expr = self.expressionAllowingIn();
    expect(self, TokenT.CloseParen);
    if (isOtherLoop) {
      const head = start.pos;
      const head2 = self.lx.fullStart;
      awaitWithoutOf(self.f.diagnostics, [head, head2]);
    }
    const body = bodyOfLoop(self);
    kind = { kind: StmtKindTag.ForIn, left: init, expr, body };
  } else {
    expect(self, TokenT.Semicolon);
    const token = self.lx.token;
    const test = token === TokenT.Semicolon || token === TokenT.CloseParen ? EXPR_ID_NONE : self.expressionAllowingIn();
    expect(self, TokenT.Semicolon);
    const update = self.lx.token === TokenT.CloseParen ? EXPR_ID_NONE : self.expressionAllowingIn();
    expect(self, TokenT.CloseParen);
    if (isOtherLoop) {
      const head = start.pos;
      const head2 = self.lx.fullStart;
      awaitWithoutOf(self.f.diagnostics, [head, head2]);
    }
    const body = bodyOfLoop(self);
    kind = { kind: StmtKindTag.For, init, test, update, body };
  }
  closeScope(self);
  if (stmtIdIsNone(init) && (kind as StmtKind).kind !== StmtKindTag.For) failUnlessRecovering(self);
  return addStmt(self, kind, start, EMPTY_SPAN);
}

function breakOrContinue<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): StmtId {
  "use noinline";
  const start = parserStart(self);
  const isBreak = self.lx.token === TokenT.Break;
  parserParserNext(self);
  const parseSemicolon = canParseSemicolon(self);
  let label: SemaAtom;
  if (parseSemicolon) {
    label = ATOM_NONE;
  } else if (!parseSemicolon && !isIdentifier(self)) {
    label = missingIdentifier(self, 0, 0)[0];
  } else {
    // `keywordIdentifierPositions` may hold the start of the parent node instead of the
    // identifier's own position. Only the oxc dialect records the label itself.
    const label2 = self.lx.atom;
    noteIdentifier(self, label2, self.options.dialect.oxc ? self.lx.start : start.pos);
    if (!firstParseIsOff(self) && (self.lx.token as TokenT) === TokenT.Await) self.noteAwaitAsAName();
    nextAfterName(self);
    label = label2;
  }
  const targets = isBreak ? IN_LOOP | IN_SWITCH : IN_LOOP;
  if (atomIsSome(label) || !hasContext(self, targets)) self.f.rareSyntax = (self.f.rareSyntax | ODD_JUMP) >>> 0;
  semicolon(self);
  const kind: StmtKind = isBreak ? { kind: StmtKindTag.Break, value: label } : { kind: StmtKindTag.Continue, value: label };
  return addStmt(self, kind, start, EMPTY_SPAN);
}

function returnStatement<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): StmtId {
  const start = parserStart(self);
  parserParserNext(self);
  const value = canParseSemicolon(self) ? EXPR_ID_NONE : self.expressionAllowingIn();
  semicolon(self);
  return addStmt(self, { kind: StmtKindTag.Return, value }, start, EMPTY_SPAN);
}

function throwStatement<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): StmtId {
  const start = parserStart(self);
  parserParserNext(self);
  let value: ExprId;
  if (self.lx.newlineBefore && self.options.dialect.oxc) {
    // oxc reports the line break and continues with the expression.
    const { start: next, end: next2 } = self.lx;
    lineBreakAfterThrow(self.f.diagnostics, start.pos, [next, next2]);
    if (self.isStartOfExpression()) {
      value = self.expressionAllowingIn();
    } else {
      unexpectedLikeOxc(self);
      const end = self.lx.fullStart;
      value = self.addExpr({ kind: ExprKindTag.Missing }, end, end);
    }
  } else if (self.lx.newlineBefore && !self.isEcmascript) {
    // The checker reports the line break.
    const end = self.lx.fullStart;
    value = self.addExpr({ kind: ExprKindTag.Missing }, end, end);
  } else if (self.lx.newlineBefore) {
    fail(self);
    value = EXPR_ID_NONE;
  } else {
    value = self.expressionAllowingIn();
  }
  if (!eatSemicolon(self) && !canParseSemicolon(self)) {
    if (recovers(self)) missingSemicolonAfter(self, value);
    else fail(self);
  }
  return addStmt(self, { kind: StmtKindTag.Throw, value }, start, EMPTY_SPAN);
}

function switchStatement<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): StmtId {
  "use noinline";
  const start = parserStart(self);
  parserParserNext(self);
  expect(self, TokenT.OpenParen);
  const expr = self.expressionAllowingIn();
  expect(self, TokenT.CloseParen);
  expect(self, TokenT.OpenBrace);
  openScope(self);
  const saved = enterContext(self, IN_SWITCH, 0);
  const base = self.s.cases.length;
  let defaults: i32 = 0;
  const lists = enterList(self, ListKind.SwitchClauses);
  while (isInList(self, TokenT.CloseBrace) && isAtElement(self, ListKind.SwitchClauses)) {
    const { start: pos, token: x } = self.lx;
    let test: ExprId;
    if (x === TokenT.Case) {
      parserParserNext(self);
      test = self.expressionAllowingIn();
    } else if (x === TokenT.Default) {
      defaults = (defaults + 1) | 0;
      parserParserNext(self);
      test = EXPR_ID_NONE;
    } else {
      fail(self);
      break;
    }
    expect(self, TokenT.Colon);
    // `checkSwitchStatement` reports the second one, up to its `:`.
    if (defaults === 2 && exprIdIsNone(test)) {
      defaults = (defaults + 1) | 0;
      flagEarlyError(self, 1113, [pos, self.lx.fullStart], []);
    }
    const ids = self.s.ids.length;
    const reparsed = self.jsdoc.reparsed.length;
    const lists = enterList(self, ListKind.SwitchClauseStatements);
    for (;;) {
      const token = self.lx.token;
      if (!(
        !(token === TokenT.Case || token === TokenT.Default || token === TokenT.CloseBrace || token === TokenT.Eof) &&
        isAtElement(self, ListKind.SwitchClauseStatements)
      ))
        break;
      const statement = parserStatement(self);
      if (readsJsdoc(self)) {
        statementJsdoc(self, statement);
        listReparsedOfClause(self, reparsed);
      }
      self.s.ids.push(statement);
    }
    leaveList(self, lists);
    const body = takeIds<GENERAL, COMMENTS, StmtId>(self, ids);
    if (readsJsdoc(self)) clauseJsdoc(self, pos);
    self.s.cases.push(new Case(test, body, pos, /* end */ self.lx.fullStart));
  }
  leaveList(self, lists);
  self.context = saved;
  closeScope(self);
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
  return addStmt(self, { kind: StmtKindTag.Switch, expr, cases }, start, EMPTY_SPAN);
}

function tryStatement<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): StmtId {
  "use noinline";
  const start = parserStart(self);
  expect(self, TokenT.Try);
  const block = parserBlock(self);
  let param: VarDeclId = VAR_DECL_ID_NONE;
  let handler: StmtId = STMT_ID_NONE;
  let finalizer: StmtId = STMT_ID_NONE;
  if (eat(self, TokenT.Catch)) {
    openScope(self);
    if (eat(self, TokenT.OpenParen)) {
      // `parseVariableDeclaration`
      const full = self.lx.fullStart;
      const pat = identifierOrPattern(self);
      const declares =
        pat < self.f.pats.length && self.f.pats.room[pat].kind.kind === PatKindTag.Ident ? Declares.Parameter : Declares.Lexical;
      declarePattern(self, pat, declares);
      const ty = typeAnnotation(self);
      // `checkCatchClause` reports the initializer.
      const token = self.lx.token;
      let init: ExprId;
      if (token === TokenT.Equals && recovers(self)) {
        init = initializer(self);
      } else if (token === TokenT.Equals) {
        reject(self, Rejection.Reported);
        init = EXPR_ID_NONE;
      } else {
        init = EXPR_ID_NONE;
      }
      param = fileInAddVarDecl(
        self.f,
        new VarDecl(pat, ty, init, VarKind.Let, /* flags */ 0, /* loc */ new TextRange(full, self.lx.fullStart)),
      );
      if (readsJsdoc(self)) variableDeclarationJsdoc(self, param);
      expect(self, TokenT.CloseParen);
    }
    handler = blockInOpenScope(self);
    closeScope(self);
  }
  if (self.lx.token === TokenT.Finally || stmtIdIsNone(handler)) {
    // The block starts at the keyword.
    const keyword = parserStart(self);
    if (!eat(self, TokenT.Finally)) errorAtToken(self, 1472, []);
    finalizer = parserBlock(self);
    if (finalizer < self.f.stmts.length) self.f.stmts.room[finalizer] = self.f.stmts.room[finalizer].withStart(keyword.pos);
  }
  const kind: StmtKind = { kind: StmtKindTag.Try, block, param, handler, finalizer };
  return addStmt(self, kind, start, EMPTY_SPAN);
}

/** `parseExpressionOrLabeledStatement` */
function expressionOrLabeledStatement<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): StmtId {
  const start = parserStart(self);
  if (isFlow(self)) self.flowStatementStart = start.pos;
  // TypeScript 5 has `allowInAnd(parseExpression)` here, the native parser doesn't.
  const expression = self.options.dialect.typescript5 || self.isEcmascript ? self.expressionAllowingIn() : self.expression();
  if (self.lx.token === TokenT.Colon && expression + 1 === self.f.exprs.length) {
    const expr = self.f.exprs.length > 0 ? self.f.exprs.room[self.f.exprs.length - 1] : null;
    if (expr !== null && expr.kind.kind === ExprKindTag.Ident) {
      const label = expr.kind.value;
      const { pos, end } = expr;
      if (pos === start.pos) {
        popExpr(self);
        finishName(self, pos, end);
        parserParserNext(self);
        const body = embeddedStatement(self);
        self.f.rareSyntax = (self.f.rareSyntax | ODD_JUMP) >>> 0;
        return addStmt(self, { kind: StmtKindTag.Labeled, label, body }, start, EMPTY_SPAN);
      }
    }
  }
  // The missing name is a label.
  if ((self.lx.token as TokenT) === TokenT.Colon && recovers(self) && self.lx.start === start.pos) {
    parserParserNext(self);
    const body = embeddedStatement(self);
    const label = empty;
    return addStmt(self, { kind: StmtKindTag.Labeled, label, body }, start, EMPTY_SPAN);
  }
  // `parseSemicolon`
  if (!eatSemicolon(self) && !canParseSemicolon(self)) return statementWithoutSemicolon(self, start, expression);
  return addStmt(self, { kind: StmtKindTag.Expr, value: expression }, start, EMPTY_SPAN);
}

/** The current token can't follow the expression statement `expression`. */
function statementWithoutSemicolon<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  expression: ExprId,
): StmtId {
  "use cold";
  if (isFlow(self)) return flowDeclarationAfterExpression(self, start, expression);
  if (!self.isEcmascript && !self.options.dialect.oxc) {
    const expr = expression < self.f.exprs.length ? self.f.exprs.room[expression] : null;
    if (expr !== null && expr.kind.kind === ExprKindTag.Ident) {
      const name = expr.kind.value;
      if (isText(self.lx.textOf(name), "declare") && !self.isParenthesized(expression)) {
        missingSemicolonAfterDeclare(self);
        return addStmt(self, { kind: StmtKindTag.Expr, value: expression }, start, EMPTY_SPAN);
      }
    }
  }
  if (recovers(self)) {
    missingSemicolonAfter(self, expression);
    return addStmt(self, { kind: StmtKindTag.Expr, value: expression }, start, EMPTY_SPAN);
  }
  fail(self);
  return STMT_ID_NONE;
}
