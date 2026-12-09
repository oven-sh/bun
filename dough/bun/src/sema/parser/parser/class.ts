"use on demand";
"use among threads";
import { NOTHING, isText } from "../../../../rust/bytes.ts";
import { Ref, holdsFor, orderOf } from "../../../../rust/core.ts";
import { ThrownUsize, anyFrom } from "../../../../rust/lists.ts";
import { Vec, pinned, searchBy } from "../../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { u32Cmp } from "../../../common/answers.ts";
import { ATOM_NONE, KNOWN_default, type SemaAtom, atomIsNone, atomIsSome, constructor, empty, prototype } from "../../atom.ts";
import {
  CLASS_ID_NONE,
  Class,
  type ClassId,
  DIAGNOSTIC_NO_LENGTH,
  type DecoratorOwner,
  DecoratorOwnerKind,
  type Diagnostic,
  DiagnosticKind,
  EMPTY_ID_LIST,
  EMPTY_SPAN,
  EXPR_ID_NONE,
  type ExprId,
  ExprKindTag,
  FLAGS_ABSTRACT,
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FLAGS_COMPUTED_NAME,
  FLAGS_CONST,
  FLAGS_DEFAULT,
  FLAGS_DEFINITE,
  FLAGS_EXPORT,
  FLAGS_GENERATOR,
  FLAGS_LITERAL_NAME,
  FLAGS_OPTIONAL,
  FLAGS_READONLY,
  FLAGS_STATIC,
  FLAGS_STRING_NAME,
  FN_ID_NONE,
  type Flags,
  FnKind,
  Func,
  type IdList,
  Member,
  type MemberId,
  MemberKind,
  type Modifier,
  type ModifierId,
  ModifierKindTag,
  NOTABLE_CLASS_MEMBER,
  NameKind,
  PARAM_ID_NONE,
  type PropKey,
  PropKeyKind,
  SUSPENDS_IN_STATIC_BLOCK,
  Span,
  type StmtId,
  StmtKindTag,
  TYPE_NODE_ID_NONE,
  TextRange,
  type TypeNodeId,
  type TypeParam,
  equalsModifierKind,
  equalsPropKey,
  exprIdIsSome,
  fileInAddClass,
  fileInAddFn,
  fileInList,
  fileInListAt_GrowableTypeNodeId,
  propKeyName,
  typeNodeIdIsSome,
} from "../../hir.ts";
import { Rejection } from "../index.ts";
import { finishListElements, memberAsNode, popExpr } from "./comments.ts";
import { Declares, declare, mayRedeclare } from "./declared.ts";
import type { Parser } from "./expr.ts";
import { flowRejectDecorators, flowVariance } from "./flow.ts";
import { functionBlock, functionRestWithErrorCode, typeParameters } from "./func.ts";
import {
  AMBIENT,
  AWAIT,
  CLASS_MEMBER,
  DISALLOW_IN,
  NO_RECORD,
  OUTSIDE_BODIES,
  STRICT,
  TOP_LEVEL,
  TYPE,
  YIELD,
  ambient,
  canParseSemicolon,
  discardNodes,
  eat,
  eatSemicolon,
  enterContext,
  expect,
  fail,
  firstParseIsOff,
  hasContext,
  isBindingIdentifier,
  isFlow,
  isInList,
  isTooDeep,
  lookAhead,
  next as parserParserNext,
  nextAfterName,
  noteIdentifier,
  noteStrayDecorators,
  parserCheckpoint,
  peek,
  readsJsdoc,
  recovers,
  reject,
  report,
  takeIds,
} from "./index.ts";
import { checkJsMember, checkJsTypeArguments, jsError } from "./js-syntax.ts";
import { classJsdoc, memberJsdoc, semicolonJsdoc, staticBlockJsdoc } from "./jsdoc.ts";
import {
  TypeName,
  callSite,
  checkClassMemberLikeOxc,
  checkTypeNameLikeOxc,
  classMembers,
  indexSignature as oxcIndexSignature,
  misplacedClause,
  optionalAndDefinite,
  returnsInStaticBlock,
  secondBaseClass,
  staticBlock,
  typeParametersOfQuotedConstructor,
  unexpectedLikeOxc,
} from "./oxc.ts";
import {
  ListKind,
  enterList,
  error,
  errorAtToken,
  isAtElement,
  isAtHeritageClause,
  leaveList,
  missingSemicolonAfterProperty,
  rangeOfToken,
} from "./recover.ts";
import { Prologue, flagEarlyError, textStartAfterModifiers } from "./runtime-syntax.ts";
import {
  ModifiersOf,
  type Start,
  addStmt,
  isLiteralPropertyName,
  modifiers as stmtModifiers,
  optionalInitializer,
  parserStart,
  takeModifiers,
} from "./stmt.ts";
import {
  heritageElements,
  heritageType,
  importWithTypeArguments,
  indexSignature as tyIndexSignature,
  isAtTypeArgumentsOfHeritageElement,
  isIndexSignature,
  typeAnnotation,
  typeArgumentsUnchecked,
} from "./ty.ts";
import { TokenT, tCmp, tIsIdentifierOrKeyword, tIsModifier } from "../token.ts";
import { sharedSortUnstableByKey } from "../../util.ts";

/** A class's heritage clauses. See `Class`. */
class Heritage implements Value {
  constructor(
    public extends_: ExprId,
    public extendsArgs: IdList<TypeNodeId>,
    public otherExtends: IdList<ExprId>,
    public implements_: IdList<TypeNodeId>,
    public otherImplements: IdList<TypeNodeId>,
    /** True once a misplaced clause or a second base class was reported. The checker stops looking after that. */
    public hasError: boolean,
  ) {}

  moved(): Heritage {
    return new Heritage(this.extends_, this.extendsArgs, this.otherExtends, this.implements_, this.otherImplements, this.hasError);
  }
}

/** Returns the flags a class member gets from its name. `nameToken` is the name's first token. */
export function memberNameFlags(nameToken: TokenT, nameKind: NameKind, key: PropKey): Flags {
  if (nameToken === TokenT.BigInt) return FLAGS_LITERAL_NAME;
  switch (nameKind) {
    case NameKind.StringLiteral:
      return FLAGS_STRING_NAME | FLAGS_LITERAL_NAME;
    case NameKind.NumericLiteral:
      return FLAGS_LITERAL_NAME;
    case NameKind.ComputedString:
      if (key.kind === PropKeyKind.Name) return FLAGS_STRING_NAME | FLAGS_COMPUTED_NAME;
      break;
  }
  if ((nameToken as TokenT) === TokenT.OpenBracket) return FLAGS_COMPUTED_NAME;
  return 0;
}

/**
 * Returns the key a member is declared under. `key` is the key as written, which starts with `nameToken`.
 * `isDefault` is true if `default` is among the member's modifiers.
 */
export function declaredKey(key: PropKey, nameToken: TokenT, isDefault: boolean): PropKey {
  "use inline";
  if (nameToken === TokenT.BigInt) {
    // `getDeclarationName`: a bigint name doesn't declare anything.
    return { kind: PropKeyKind.None };
  }
  if (key.kind === PropKeyKind.Name && isDefault) {
    // `declareSymbolEx`: `isDefaultExport && parent != nil`
    return { kind: PropKeyKind.Name, value: KNOWN_default };
  }
  return key;
}

/** `IsClassMemberModifier`: "it is certain that we are starting to parse class member" */
function isClassMemberModifier(token: TokenT): boolean {
  "use inline";
  switch (token) {
    case TokenT.Public:
    case TokenT.Private:
    case TokenT.Protected:
    case TokenT.Readonly:
    case TokenT.Override:
    case TokenT.Static:
    case TokenT.Accessor:
      return true;
    default:
      return false;
  }
}

/** `parseClassDeclaration` */
export function classDeclaration<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  base: usize,
  flags: Flags,
): StmtId {
  // For `default class {}` without `export`, `default` is only recorded in the modifiers.
  const flags2 = (flags & FLAGS_EXPORT) !== 0 ? flags : (flags & ~FLAGS_DEFAULT) >>> 0;
  const classFlags = (ambient(self) | (flags2 & (FLAGS_ABSTRACT | FLAGS_EXPORT | FLAGS_DEFAULT))) >>> 0;
  // An unnamed default export is positioned at `export`.
  const modifiers: Lasting<Modifier[]> =
    base <= self.s.modifiers.length ? subarray(self.s.modifiers.room, base, self.s.modifiers.length) : [];
  let export_: Modifier | null = null;
  for (let i = modifiers.length - 1; i >= 0; i--) {
    const modifier = modifiers[i];
    if (equalsModifierKind(modifier.kind, { kind: ModifierKindTag.Keyword, value: FLAGS_EXPORT })) {
      export_ = modifier;
      break;
    }
  }
  let unnamedAt: u32;
  if (export_ !== null && (flags2 & FLAGS_DEFAULT) !== 0) {
    unnamedAt = export_.pos;
  } else {
    done2: {
      if (modifiers.length > 0) {
        const last = modifiers[modifiers.length - 1];
        if (equalsModifierKind(last.kind, { kind: ModifierKindTag.Keyword, value: FLAGS_ABSTRACT })) {
          // Any other unnamed class is an error, positioned at the `abstract` right before the keyword if there is
          // one.
          unnamedAt = last.pos;
          break done2;
        }
      }
      unnamedAt = self.lx.start;
    }
  }
  const class_ = parserClass(self, [start.pos, unnamedAt], base, classFlags);
  if (class_ < self.f.classes.length) {
    const name = self.f.classes.room[class_].name;
    if (atomIsSome(name)) declare(self, name, Declares.Class);
  }
  // In a namespace, an unnamed class isn't exported. acorn and Babel only allow a default export to be unnamed.
  // At the top level of the file, `checkClassDeclaration` reports it.
  const isEcmascript = self.isEcmascript;
  if (class_ < self.f.classes.length) {
    const it = self.f.classes.room[class_];
    if (atomIsNone(it.name) && (it.flags & FLAGS_DEFAULT) === 0 && (isEcmascript || (it.flags & FLAGS_EXPORT) !== 0)) {
      const isAtTopLevel = self.lists === 1;
      const recovers2 = recovers(self);
      if (!(isEcmascript && self.options.dialect.oxc)) {
        if (!(recovers2 && isAtTopLevel)) {
          if (recovers2 && !isEcmascript) {
            // The linter reports this with oxc's message.
            if (class_ < self.f.classes.length) {
              const class2 = self.f.classes.room[class_];
              class2.flags = (class2.flags & ~FLAGS_EXPORT) >>> 0;
            }
          } else {
            report(self);
          }
        }
      }
    }
  }
  const modifiers2: Span<ModifierId> | null = class_ < self.f.classes.length ? self.f.classes.room[class_].modifiers : null;
  return addStmt(self, { kind: StmtKindTag.Class, value: class_ }, start, modifiers2 ?? Span.default());
}

/** `parseClassExpression` */
export function classExpression<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): ExprId {
  const start = self.lx.start;
  const base = self.s.modifiers.length;
  const class_ = parserClass(self, [start, start], base, 0);
  if (readsJsdoc(self)) classJsdoc(self, class_, start);
  return self.finishExpr({ kind: ExprKindTag.Class, value: class_ }, start);
}

/** `parseDecoratedExpression` */
export function decoratedExpression<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): ExprId {
  const start = self.lx.start;
  const base = self.s.modifiers.length;
  const flags = stmtModifiers(self, ModifiersOf.Declaration);
  if (self.lx.token !== TokenT.Class) return missingDeclarationExpression(self, start, base);
  const keyword = self.lx.start;
  const class_ = parserClass(self, [start, keyword], base, (flags & FLAGS_ABSTRACT) >>> 0);
  if (readsJsdoc(self)) classJsdoc(self, class_, start);
  return self.finishExpr({ kind: ExprKindTag.Class, value: class_ }, keyword);
}

/**
 * The end of `parseDecoratedExpression` when the token isn't `class`: creates a `MissingDeclaration` at the `@` at
 * `start`, with the modifiers on the stack from `base` on.
 */
function missingDeclarationExpression<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: u32,
  base: usize,
): ExprId {
  "use cold";
  if (!recovers(self)) {
    fail(self);
    return EXPR_ID_NONE;
  }
  const end = self.lx.fullStart;
  const at: [u32, u32] = self.options.dialect.oxc ? rangeOfToken(self) : [end, DIAGNOSTIC_NO_LENGTH];
  error(self, 1109, at, []);
  noteStrayDecorators(self, base, end);
  return self.addExpr({ kind: ExprKindTag.Missing }, start, start);
}

/**
 * `parseTypeArguments`, at the `<`, for an `extends` element that isn't the base class. The tree has nowhere to
 * store them, so they're discarded.
 */
function discardTypeArguments<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): void {
  "use cold";
  if (!recovers(self)) {
    reject(self, Rejection.Reported);
    return;
  }
  const before = pinned(parserCheckpoint(self));
  checkJsTypeArguments(self, typeArgumentsUnchecked(self)[0]);
  discardNodes(self, before);
}

/** `parseHeritageClauses` for a class, plus the errors of `checkGrammarClassDeclarationHeritageClauses`. */
function classHeritage<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): Heritage {
  const heritage = pinned(
    new Heritage(
      /* extends_ */ EXPR_ID_NONE,
      /* extendsArgs */ EMPTY_ID_LIST,
      /* otherExtends */ EMPTY_ID_LIST,
      /* implements_ */ EMPTY_ID_LIST,
      /* otherImplements */ EMPTY_ID_LIST,
      /* hasError */ false,
    ),
  );
  const otherExtends = pinned(new Vec<u32>());
  const otherImplements = pinned(new Vec<u32>());
  let hasExtends: boolean = false;
  let hasImplements: boolean = false;
  let firstImplements: [u32, u32] = [0, 0];
  const lists = enterList(self, ListKind.HeritageClauses);
  let isFirst: boolean = true;
  for (;;) {
    const old = isFirst;
    isFirst = false;
    if (!isAtHeritageClause(self, old)) break;
    const { start: keyword, end: keyword2 } = self.lx;
    const isExtends = self.lx.token === TokenT.Extends;
    const misplaced =
      isExtends && hasExtends ? 1172 : isExtends && !hasExtends && hasImplements ? 1173 : !isExtends && hasImplements ? 1175 : 0;
    if (!isExtends && !hasImplements) firstImplements = [keyword, keyword2];
    if (misplaced !== 0 && self.options.dialect.oxc) {
      const errors = self.f.diagnostics;
      misplacedClause(errors, misplaced, firstImplements, [keyword, keyword2]);
    }
    if (misplaced !== 0 && !heritage.hasError) {
      if (!(self.isEcmascript && self.options.dialect.oxc)) {
        if (self.isEcmascript) report(self);
        else flagEarlyError(self, misplaced, [keyword, keyword2], []);
      }
      heritage.hasError = true;
    }
    parserParserNext(self);
    // The `checkGrammarExpressionWithTypeArguments` error of the first element that has one.
    let elementError: [[u32, u32], u32] | null = null as [[u32, u32], u32] | null;
    const base = self.s.ids.length;
    let count: u32;
    let comma: [u32, u32] | null;
    if (isExtends) {
      const pair = heritageElements(self, (p, index) => {
        const { start: firstToken, end: firstToken2 } = p.lx;
        const errors = p.f.diagnostics.length;
        // `parseExpressionWithTypeArguments`
        const saved = enterContext(p, NO_RECORD, 0);
        const extended = p.leftHandSideExpression();
        p.context = saved;
        const importError = importWithTypeArguments(p, [firstToken, firstToken2]);
        if (index > 0 || hasExtends) {
          // Type arguments that the expression didn't consume aren't stored anywhere.
          if (p.lx.token === TokenT.LessThan) discardTypeArguments(p);
          otherExtends.push(extended);
          // Skip this if oxc already gave up inside the element.
          const found: Lasting<Diagnostic[]> =
            errors <= p.f.diagnostics.length ? subarray(p.f.diagnostics.room, errors, p.f.diagnostics.length) : [];
          if (index > 0 && p.options.dialect.oxc && !found.some(x => x.kind === DiagnosticKind.Parse)) {
            const at = p.lx.fullStart;
            secondBaseClass(p.f.diagnostics, [firstToken, at]);
          }
          if (index === 1 && !heritage.hasError) {
            if (!(p.isEcmascript && p.options.dialect.oxc)) {
              if (p.isEcmascript) report(p);
              else flagEarlyError(p, 1174, [firstToken, firstToken2], []);
            }
            heritage.hasError = true;
          }
          return;
        }
        heritage.extends_ = extended;
        done2: {
          if (extended + 1 === p.f.exprs.length) {
            const expr = p.f.exprs.length > 0 ? p.f.exprs.room[p.f.exprs.length - 1] : null;
            if (expr !== null && expr.kind.kind === ExprKindTag.Instantiation) {
              const { expr: expr2, typeArgs } = expr.kind;
              if (p.f.parens.length === 0 || p.f.parens.room[p.f.parens.length - 1][0] !== extended) {
                popExpr(p);
                const next = fileInListAt_GrowableTypeNodeId(p.f, typeArgs);
                heritage.extends_ = expr2;
                heritage.extendsArgs = next;
                break done2;
              }
            }
          }
          if (isAtTypeArgumentsOfHeritageElement(p)) {
            const [lhs, argumentsUncheckedLhs] = typeArgumentsUnchecked(p);
            heritage.extendsArgs = lhs;
            elementError = argumentsUncheckedLhs;
          }
        }
        checkJsTypeArguments(p, heritage.extendsArgs);
        // oxc reports this for an empty list too.
        const x = elementError;
        if (x !== null && x[1] === 1099) {
          const lessThan = x[0][0];
          if (p.options.dialect.oxc) jsError(p, [(lessThan + 1) >>> 0, DIAGNOSTIC_NO_LENGTH], 8011, NOTHING);
        }
        elementError = elementError ?? importWithTypeArguments(p, [firstToken, firstToken2]);
        elementError = elementError ?? importError;
      });
      count = pair[0];
      comma = pair[1];
    } else {
      const saved = enterContext(self, TYPE, 0);
      self.isInImplementsForOxc = self.options.dialect.oxc;
      const list = heritageElements(self, (p, given) => {
        const { start: firstToken, end: firstToken2 } = p.lx;
        const ty = heritageType(p, !hasImplements, 2500);
        p.s.ids.push(ty);
        elementError = elementError ?? importWithTypeArguments(p, [firstToken, firstToken2]);
      });
      self.isInImplementsForOxc = false;
      self.context = saved;
      jsError(self, [keyword, self.lx.fullStart], 8005, NOTHING);
      count = list[0];
      comma = list[1];
    }
    // oxc's parser requires a name after the keyword and after a comma.
    if ((comma !== null || count === 0) && !isExtends && self.options.dialect.oxc) unexpectedLikeOxc(self);
    const isRejected = self.isEcmascript && !self.options.dialect.oxc;
    // `checkGrammarHeritageClause`
    if (!heritage.hasError) {
      if (comma !== null && isRejected) {
        report(self);
      } else if (comma !== null) {
        flagEarlyError(self, 1009, comma, []);
      } else if (comma === null && count === 0 && isRejected) {
        report(self);
      } else if (comma === null && count === 0) {
        const keyword = isExtends ? letters("extends") : letters("implements");
        flagEarlyError(self, 1097, [keyword2, DIAGNOSTIC_NO_LENGTH], [keyword]);
      } else {
        const x = elementError;
        if (x !== null) {
          const [at, code] = x;
          flagEarlyError(self, code, at, []);
        }
      }
    }
    if (isExtends) {
      hasExtends = true;
    } else if (!isExtends && !hasImplements) {
      heritage.implements_ = takeIds<GENERAL, COMMENTS, TypeNodeId>(self, base);
      hasImplements = true;
    } else {
      const types: Lasting<u32[]> = base <= self.s.ids.length ? subarray(self.s.ids.room, base, self.s.ids.length) : [];
      for (const type2 of types) otherImplements.push(type2);
      self.s.ids.truncate(base);
    }
  }
  leaveList(self, lists);
  heritage.otherExtends = fileInList(self.f, otherExtends.all());
  heritage.otherImplements = fileInList(self.f, otherImplements.all());
  return heritage.moved();
}

/**
 * `parseClassDeclarationOrExpression`, at `class`. Its modifiers are on the stack from `base` on. `unnamedAt` is
 * the position it gets if it has no name.
 */
function parserClass<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  given: [u32, u32],
  base: usize,
  flags: Flags,
): ClassId {
  const [start, unnamedAt] = given;
  if (isTooDeep(self)) return CLASS_ID_NONE;
  const textStart = self.lx.start;
  const savedAwaitIdentifier = self.hasAwaitIdentifier;
  parserParserNext(self);
  const outer = enterContext(self, STRICT, 0);
  // `GetContainingClass`: a class also contains its heritage clauses.
  self.classDepth = (self.classDepth + 1) >>> 0;
  // `parseNameOfClassDeclarationOrExpression`
  let name: SemaAtom = ATOM_NONE;
  let namePos: u32 = unnamedAt;
  if (isBindingIdentifier(self) && !isImplementsClause(self)) {
    if (self.lx.token !== TokenT.Identifier && self.isTypescriptForOxc) checkTypeNameLikeOxc(self, TypeName.Class);
    const next = self.lx.start;
    name = self.lx.atom;
    namePos = next;
    noteIdentifier(self, name, namePos);
    nextAfterName(self);
  }
  const lessThan = self.lx.token === TokenT.LessThan ? self.lx.start : null;
  const typeParams = typeParameters(self);
  // A class expression's name shares a scope with its type parameters.
  const [from, to]: [usize, usize] = typeParams.range();
  const ownTypeParams: Lasting<TypeParam[]> | null =
    from <= to && to <= self.f.typeParams.length ? subarray(self.f.typeParams.room, from, to) : null;
  if (ownTypeParams !== null && ownTypeParams.some(x => x.name === name)) mayRedeclare(self);
  const emptyList = lessThan !== null && typeParams.isEmpty() ? lessThan : null;
  const emptyList2: [u32, u32] | null = emptyList !== null ? [emptyList, self.lx.fullStart] : null;
  // TypeScript parses the rest of an exported class in the await context even on the first parse.
  const savedNamesContext = self.namesAreInAwaitContext;
  self.namesAreInAwaitContext ||= (flags & FLAGS_EXPORT) !== 0 && !self.options.dialect.oxc;
  if (!firstParseIsOff(self) && (flags & FLAGS_EXPORT) !== 0) self.context = (self.context | AWAIT) >>> 0;
  const heritage = pinned(classHeritage(self));
  // `checkGrammarClassLikeDeclaration`, which checks the heritage clauses first. For every other kind of
  // declaration, the checker finds an empty type parameter list in the text.
  if (emptyList2 !== null && !heritage.hasError) flagEarlyError(self, 1098, emptyList2, []);
  // Private names scanned from here to the `}` are inside the class. Those in its `extends` clause and decorators
  // aren't.
  const privateNames = self.lx.privateNames.length;
  const privateNames2 = self.declaredPrivateNames.length;
  const hasMembers = expect(self, TokenT.OpenBrace);
  const members = self.s.members.length;
  const decorators = self.s.decorators.length;
  const hasOddMembers = self.hasOddMembers;
  self.hasOddMembers = false;
  const lists = enterList(self, ListKind.ClassMembers);
  while (hasMembers && isInList(self, TokenT.CloseBrace) && isAtElement(self, ListKind.ClassMembers)) {
    // A `SemicolonClassElement` isn't a member.
    if (eat(self, TokenT.Semicolon)) {
      if (readsJsdoc(self)) semicolonJsdoc(self);
      continue;
    }
    classElement(self, members);
  }
  leaveList(self, lists);
  if (self.lx.privateNames.length > privateNames) resolvePrivateNames(self, [privateNames, privateNames2]);
  if (hasMembers) expect(self, TokenT.CloseBrace);
  self.namesAreInAwaitContext = savedNamesContext;
  if (!firstParseIsOff(self) && (flags & FLAGS_AMBIENT) !== 0) self.hasAwaitIdentifier = savedAwaitIdentifier;
  self.context = outer;
  self.classDepth = (self.classDepth - 1) >>> 0;
  const old = self.hasOddMembers;
  self.hasOddMembers = hasOddMembers;
  if (old) {
    const site = callSite(self);
    const parsedMembers = subarray(self.s.members.room, members, self.s.members.length);
    const isAbstract = (flags & FLAGS_ABSTRACT) !== 0;
    classMembers(self.f, self.lx.src, parsedMembers, isAbstract, site);
  }
  const start2 = self.f.members.length;
  const items: Lasting<Member[]> = members <= self.s.members.length ? subarray(self.s.members.room, members, self.s.members.length) : [];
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
      self.s.members.truncate(members);
    }
  }
  if (self.comments2) {
    const first = start2 < self.f.members.length ? memberAsNode(self.f.members.room[start2], start2, self.f) : null;
    if (first !== null && first[1] <= self.lx.maxRelevantNodeStart)
      finishListElements(self, start2, len, (file, index) =>
        index < file.members.length ? memberAsNode(file.members.room[index], index, file) : null,
      );
  }
  const members2 = Span.new<MemberId>(start2, len);
  const end = self.s.decorators.length;
  for (let index = decorators; index < end; index++) {
    const [member, decorator] = self.s.decorators.room[index];
    const owner: DecoratorOwner = { kind: DecoratorOwnerKind.Member, value: members2.at(member) };
    self.f.decorators.push([owner, decorator]);
  }
  self.s.decorators.truncate(decorators);
  const all: Lasting<Modifier[]> = base <= self.s.modifiers.length ? subarray(self.s.modifiers.room, base, self.s.modifiers.length) : [];
  for (const modifier of all) {
    const kind = modifier.kind;
    if (kind.kind === ModifierKindTag.Decorator) {
      const decorator = kind.value;
      const owner: DecoratorOwner = { kind: DecoratorOwnerKind.Class, value: self.f.classes.length };
      self.f.decorators.push([owner, decorator]);
    }
  }
  const modifiers = takeModifiers(self, base);
  return fileInAddClass(
    self.f,
    new Class(
      name,
      namePos,
      flags,
      typeParams,
      heritage.extends_,
      heritage.extendsArgs,
      heritage.otherExtends,
      heritage.implements_,
      heritage.otherImplements,
      members2,
      start,
      textStart,
      modifiers,
    ),
  );
}

/** `isImplementsClause` */
function isImplementsClause<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  return self.lx.token === TokenT.Implements && tIsIdentifierOrKeyword(peek(self));
}

/** `scanClassMemberStart`, at a modifier: true if the token starts another class member. */
function scanClassMemberStart<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>): boolean {
  let last = TokenT.Eof;
  // "Eat up all modifiers, but hold on to the last one in case it is actually an identifier."
  while (tIsModifier(self.lx.token)) {
    last = self.lx.token;
    if (isClassMemberModifier(last)) return true;
    parserParserNext(self);
  }
  // In Flow: a property's variance.
  if (self.lx.token === TokenT.Asterisk) return true;
  const token = self.lx.token as TokenT;
  if ((token === TokenT.Plus || token === TokenT.Minus) && isFlow(self)) return true;
  if (isLiteralPropertyName(self)) {
    last = self.lx.token as TokenT;
    parserParserNext(self);
  }
  if ((self.lx.token as TokenT) === TokenT.OpenBracket) return true;
  // "If we have a non-keyword identifier, or if we have an accessor, then it's safe to parse."
  if (tCmp(last, TokenT.PrivateIdentifier) <= 0 || last === TokenT.Get || last === TokenT.Set) return true;
  const token2 = self.lx.token as TokenT;
  let holds: boolean;
  switch (token2) {
    case TokenT.OpenParen:
    case TokenT.LessThan:
    case TokenT.Exclamation:
    case TokenT.Colon:
    case TokenT.Equals:
    case TokenT.Question:
      holds = true;
      break;
    default:
      holds = false;
  }
  return holds || canParseSemicolon(self);
}

/**
 * `tryParseConstructorDeclaration` accepts the keyword no matter what follows it. `name` is the first token of the
 * name of a member that isn't followed by parameters.
 */
function isConstructorWithoutParameters<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  name: TokenT,
): boolean {
  "use cold";
  if (recovers(self)) return name === TokenT.Constructor;
  report(self);
  return false;
}

/**
 * At a class's `}`, for `rare::ODD_PRIVATE_NAME`: drops the private names that were scanned inside the class and
 * that it declares. The rest are left for the enclosing class. `(scanned, declared)` are the counts at the class's
 * `{`.
 */
function resolvePrivateNames<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  given: [usize, usize],
): void {
  "use noinline";
  const [scanned, declared] = given;
  const own: Lasting<SemaAtom[]> =
    declared <= self.declaredPrivateNames.length
      ? subarray(self.declaredPrivateNames.room, declared, self.declaredPrivateNames.length)
      : [];
  // Sorted so that lookups can binary search. A generated class can declare tens of thousands of private names.
  sharedSortUnstableByKey<SemaAtom, u32>(own, it => it, u32Cmp);
  const count = Math.max(own.length + 1 - 2, 0);
  if (
    anyFrom(0, count, i => {
      const to = i + 2;
      const a = own[i];
      const b = own[i + 1];
      return a === b;
    })
  ) {
    self.f.rareSyntax = (self.f.rareSyntax | NOTABLE_CLASS_MEMBER) >>> 0;
  }
  let at: usize = 0;
  self.lx.privateNames.retain(it => {
    at++;
    return at <= scanned || searchBy(own, x => orderOf(x, it)) instanceof ThrownUsize;
  });
  self.declaredPrivateNames.truncate(declared);
}

/** `parseClassElement`: pushes the member on the member stack, where the class's members start at `base`. */
function classElement<GENERAL extends boolean, COMMENTS extends boolean>(self: Parser<GENERAL, COMMENTS>, base: usize): void {
  const start = parserStart(self);
  const firstModifier = self.s.modifiers.length;
  const token = self.lx.token;
  if (tIsModifier(token) && !isClassMemberModifier(token) && !lookAhead(self, scanClassMemberStart)) fail(self);
  let flags: Flags = tIsModifier(token) || token === TokenT.At ? stmtModifiers(self, ModifiersOf.ClassMember) : 0;
  const index = self.s.members.length - base;
  const end = self.s.modifiers.length;
  for (let modifier = firstModifier; modifier < end; modifier++) {
    const kind = self.s.modifiers.room[modifier].kind;
    if (kind.kind === ModifierKindTag.Decorator) {
      const decorator = kind.value;
      self.s.decorators.push([index, decorator]);
    }
  }
  if (self.lx.token === TokenT.Static && peek(self) === TokenT.OpenBrace) {
    classStaticBlock(self, start, firstModifier);
    return;
  }
  const textStart = textStartAfterModifiers(self, firstModifier);
  const isParentAmbient = hasContext(self, AMBIENT);
  let kind = MemberKind.Property;
  const token2 = self.lx.token;
  if (token2 === TokenT.Get || token2 === TokenT.Set) {
    // `parseContextualModifier`
    const accessor = self.lx.token;
    const mark = self.lx.mark();
    parserParserNext(self);
    if (self.canFollowAccessorKeyword()) kind = accessor === TokenT.Get ? MemberKind.Getter : MemberKind.Setter;
    else self.lx.reset(mark);
  }
  if (kind === MemberKind.Property && self.lx.token === TokenT.OpenBracket && isIndexSignature(self)) {
    // It's positioned after its decorators.
    const ownModifiers: Lasting<Modifier[]> =
      firstModifier <= self.s.modifiers.length ? subarray(self.s.modifiers.room, firstModifier, self.s.modifiers.length) : [];
    const result: Modifier | null = ownModifiers.find(item => item.kind.kind === ModifierKindTag.Keyword) ?? null;
    const namePos = result !== null ? result.pos : self.lx.start;
    const modifiers = takeModifiers(self, firstModifier);
    if (!modifiers.isEmpty() && self.options.dialect.oxc) oxcIndexSignature(self.f, modifiers, FLAGS_READONLY | FLAGS_STATIC);
    let member: Member = tyIndexSignature(self, start, flags, modifiers);
    member = member.withNamePos(namePos);
    if (isParentAmbient) {
      member = member.withFlags((member.flags | FLAGS_AMBIENT) >>> 0);
      const id = member.func;
      self.f.fns.room[id] = self.f.fns.room[id].withFlags((self.f.fns.room[id].flags | FLAGS_AMBIENT) >>> 0);
    }
    if (self.options.isJavascript) checkJsMember(self, member, null);
    self.s.members.push(member);
    return;
  }
  const isDefault = (flags & FLAGS_DEFAULT) !== 0;
  const declaredFlags = flags;
  // The checker reports these from the modifier list.
  flags = (flags & ~(FLAGS_CONST | FLAGS_EXPORT | FLAGS_DEFAULT)) >>> 0;
  // `parseClassElement`: its own `declare` makes a property or a method ambient.
  const saved = self.context;
  if ((flags & FLAGS_AMBIENT) !== 0 && (kind as MemberKind) === MemberKind.Property) self.context = (self.context | AMBIENT) >>> 0;
  flags = (flags | ambient(self)) >>> 0;
  const isGenerator = (kind as MemberKind) === MemberKind.Property && eat(self, TokenT.Asterisk);
  const token3 = self.lx.token;
  if ((token3 === TokenT.Plus || token3 === TokenT.Minus) && isFlow(self)) flowVariance(self);
  const nameToken = self.lx.token;
  const nameEnd = self.lx.end;
  // `tryParseConstructorDeclaration` moves past the keyword with `nextToken`, which reports the escape.
  if (
    nameToken === TokenT.Constructor &&
    self.lx.hasEscape &&
    recovers(self) &&
    (kind as MemberKind) === MemberKind.Property &&
    !isGenerator
  )
    errorAtToken(self, 1260, []);
  const hasName =
    (kind as MemberKind) !== MemberKind.Property || isGenerator || nameToken === TokenT.OpenBracket || isLiteralPropertyName(self);
  let key: PropKey;
  let nameKind: NameKind;
  let namePos: u32;
  if (hasName) {
    const propertyName = self.propertyName();
    key = propertyName[0];
    nameKind = propertyName[1];
    namePos = propertyName[2];
  } else {
    // "treat this as a property declaration with a missing name."
    if (self.options.dialect.oxc && recovers(self)) unexpectedLikeOxc(self);
    else error(self, 1146, [self.lx.fullStart, DIAGNOSTIC_NO_LENGTH], []);
    key = { kind: PropKeyKind.Name, value: empty };
    nameKind = NameKind.Identifier;
    namePos = self.lx.fullStart;
  }
  let key2 = key;
  const name = self.lx.fullStart;
  // oxc treats `static constructor` like any other name.
  const isKeyword = nameToken === TokenT.Constructor && !((declaredFlags & FLAGS_STATIC) !== 0 && self.options.dialect.oxc);
  key2 = declaredKey(key2, nameToken, isDefault);
  flags = (flags | memberNameFlags(nameToken, nameKind, key2)) >>> 0;
  // Neither `tryParseConstructorDeclaration` nor a property with a missing name looks for a `?`.
  // `parseAccessorDeclaration` doesn't either.
  let question: u32 | null = null;
  if (
    self.lx.token === TokenT.Question &&
    hasName &&
    ((kind as MemberKind) === MemberKind.Property || self.options.compiles || self.isEcmascript || self.options.dialect.oxc) &&
    !(recovers(self) && isKeyword && (kind as MemberKind) === MemberKind.Property && !isGenerator)
  ) {
    question = self.lx.start;
    parserParserNext(self);
    flags = (flags | FLAGS_OPTIONAL) >>> 0;
  }
  let member: Member = new Member(
    kind,
    key2,
    flags,
    TYPE_NODE_ID_NONE,
    /* init */ EXPR_ID_NONE,
    /* func */ FN_ID_NONE,
    namePos,
    start.pos,
    /* loc */ TextRange.default(),
    /* modifiers */ EMPTY_SPAN,
  );
  // A member with a missing name is a property, no matter what follows.
  const holds =
    hasName &&
    ((kind as MemberKind) !== MemberKind.Property ||
      isGenerator ||
      holdsFor(self.lx.token, token => token === TokenT.OpenParen || token === TokenT.LessThan));
  let isFunction = holds;
  // See `oxc::typeParametersOfQuotedConstructor`.
  const isQuotedConstructor =
    nameToken === TokenT.String &&
    self.lx.token === TokenT.LessThan &&
    equalsPropKey(key2, { kind: PropKeyKind.Name, value: constructor }) &&
    (kind as MemberKind) === MemberKind.Property &&
    !isGenerator &&
    (declaredFlags & FLAGS_STATIC) === 0 &&
    question === null;
  // The checker reports the `async` of `async a!`.
  if (!isFunction && (isKeyword || ((flags & FLAGS_ASYNC) !== 0 && self.lx.token === TokenT.Exclamation)))
    isFunction = isConstructorWithoutParameters(self, nameToken);
  if (isFunction) {
    // `tryParseConstructorDeclaration`: the keyword, or a string literal with the same text. After `*` it's a
    // method name.
    const isConstructor =
      (kind as MemberKind) === MemberKind.Property &&
      !isGenerator &&
      equalsPropKey(key2, { kind: PropKeyKind.Name, value: constructor }) &&
      (nameToken === TokenT.Constructor || (nameToken === TokenT.String && self.lx.token === TokenT.OpenParen && question === null));
    // The parameters must directly follow the keyword.
    if (isConstructor && question !== null) fail(self);
    const memberKind = kind as MemberKind;
    let fnKind: FnKind;
    if (memberKind === MemberKind.Getter) {
      fnKind = FnKind.Getter;
    } else if (memberKind === MemberKind.Setter) {
      fnKind = FnKind.Setter;
    } else if (isConstructor) {
      member = member.withKind(MemberKind.Constructor);
      fnKind = FnKind.Constructor;
    } else {
      member = member.withKind(MemberKind.Method);
      fnKind = FnKind.Method;
    }
    // `parseClassElement`: `declare` doesn't make an accessor or a constructor ambient.
    if (member.kind !== MemberKind.Method) {
      self.context = saved;
      if (isParentAmbient) {
        member = member.withFlags((member.flags | FLAGS_AMBIENT) >>> 0);
      } else {
        // For `async constructor() {}`, `async` is only recorded in the modifiers.
        member = member.withFlags((member.flags & ~FLAGS_AMBIENT) >>> 0);
      }
      member = member.withFlags((member.flags & ~FLAGS_ASYNC) >>> 0);
    }
    let fnFlags: Flags = member.flags;
    if (isGenerator) fnFlags = (fnFlags | FLAGS_GENERATOR) >>> 0;
    if (self.options.compiles && isConstructor && (declaredFlags & FLAGS_STATIC) !== 0)
      fnFlags = (fnFlags | (declaredFlags & FLAGS_ASYNC)) >>> 0;
    const name2 = propKeyName(key2) ?? ATOM_NONE;
    // "'{' or ';' expected."
    const fnKind2 = fnKind as FnKind;
    const code = fnKind2 === FnKind.Method || fnKind2 === FnKind.Constructor ? 1144 : 1005;
    self.context = (self.context | CLASS_MEMBER) >>> 0;
    const next = functionRestWithErrorCode(self, code, fnKind, fnFlags, [name2, namePos], start.pos);
    member = member.withFunc(next);
    const id = member.func;
    self.f.fns.room[id] = self.f.fns.room[id].withTextStart(textStart);
  } else {
    // `parsePropertyDeclaration`
    if (self.lx.token === TokenT.Exclamation) {
      let isDefinite: boolean;
      if (question === null) {
        isDefinite = !self.lx.newlineBefore;
      } else {
        // oxc reports the combination and continues.
        if (self.options.dialect.oxc) optionalAndDefinite(self.f.diagnostics, question);
        isDefinite = self.options.dialect.oxc;
      }
      if (isDefinite) {
        parserParserNext(self);
        member = member.withFlags((member.flags | FLAGS_DEFINITE) >>> 0);
      }
    }
    const next = typeAnnotation(self);
    member = member.withTy(next);
    const cleared = YIELD | AWAIT | DISALLOW_IN | TOP_LEVEL;
    const inner = enterContext(self, 0, cleared);
    const nextOptionalInitializer = optionalInitializer(self);
    member = member.withInit(nextOptionalInitializer);
    self.context = inner;
    // `parseSemicolonAfterPropertyName`
    if ((self.lx.token === TokenT.OpenParen && recovers(self)) || (!eatSemicolon(self) && !canParseSemicolon(self))) {
      const isIdentifier = tIsIdentifierOrKeyword(nameToken) && nameToken !== TokenT.PrivateIdentifier;
      const atom = propKeyName(key2);
      const name2 = atom !== null && isIdentifier ? atom : null;
      const name3: [SemaAtom, [u32, u32]] | null = name2 !== null ? [name2, [namePos, nameEnd]] : null;
      const hasType = typeNodeIdIsSome(member.ty);
      const hasInitializer = exprIdIsSome(member.init);
      missingSemicolonAfterProperty(self, name3, hasType, hasInitializer);
    }
  }
  const context = self.context;
  self.context = saved;
  member = member.withLoc(new TextRange(start.full, self.lx.fullStart));
  if (readsJsdoc(self)) {
    const ref = new Ref<Member>(member);
    memberJsdoc(self, ref, firstModifier);
    member = ref.value;
  }
  const next = takeModifiers(self, firstModifier);
  member = member.withModifiers(next);
  if (self.options.dialect.oxc) checkClassMemberLikeOxc(self, member, declaredFlags, [namePos, name], context);
  if (isQuotedConstructor && self.isTypescriptForOxc) {
    const { fullStart: at, src } = self.lx;
    typeParametersOfQuotedConstructor(self.f, src, member.func, [name, at]);
  }
  if (self.options.isJavascript) checkJsMember(self, member, question);
  const before: Lasting<Member[]> = base <= self.s.members.length ? subarray(self.s.members.room, base, self.s.members.length) : [];
  const memberKind = member.kind;
  const memberKey = member.key;
  let isNotable: boolean;
  if (memberKind === MemberKind.Constructor) {
    isNotable = (flags & FLAGS_ASYNC) !== 0 || before.some(x => x.kind === MemberKind.Constructor);
  } else if (memberKey.kind === PropKeyKind.Private) {
    const memberKeyName = memberKey.value;
    // `resolvePrivateNames` detects duplicates.
    self.declaredPrivateNames.push(memberKeyName);
    isNotable = isText(self.lx.textOf(memberKeyName), "#constructor");
  } else if (memberKey.kind === PropKeyKind.Name) {
    const memberKeyName = memberKey.value;
    isNotable = memberKeyName === constructor || memberKeyName === prototype;
  } else {
    isNotable = false;
  }
  if (isNotable) self.f.rareSyntax = (self.f.rareSyntax | NOTABLE_CLASS_MEMBER) >>> 0;
  self.s.members.push(member);
}

/** `parseClassStaticBlockDeclaration`, at `static`. */
function classStaticBlock<GENERAL extends boolean, COMMENTS extends boolean>(
  self: Parser<GENERAL, COMMENTS>,
  start: Start,
  firstModifier: usize,
): void {
  if (isFlow(self)) flowRejectDecorators(self, firstModifier);
  // The checker reports modifiers on a static block.
  const modifiers = takeModifiers(self, firstModifier);
  if (!modifiers.isEmpty() && self.options.dialect.oxc) staticBlock(self.f, modifiers);
  parserParserNext(self);
  const open = self.lx.start;
  // `parseClassStaticBlockBody`
  const suspensions = self.suspensions;
  const context = AWAIT | (self.context & OUTSIDE_BODIES);
  const body = functionBlock(self, context, Prologue.None)[0];
  if (self.options.dialect.oxc) returnsInStaticBlock(self.f, body);
  if (self.suspensions !== suspensions) self.f.rareSyntax = (self.f.rareSyntax | SUSPENDS_IN_STATIC_BLOCK) >>> 0;
  const func = fileInAddFn(
    self.f,
    new Func(
      FnKind.StaticBlock,
      FLAGS_STATIC,
      /* name */ ATOM_NONE,
      /* namePos */ open,
      /* typeParams */ EMPTY_SPAN,
      /* params */ EMPTY_SPAN,
      /* thisParam */ PARAM_ID_NONE,
      /* ret */ TYPE_NODE_ID_NONE,
      body,
      /* anchor */ open,
      start.pos,
      start.pos,
      /* isStrict */ true,
      /* isStrictBySyntax */ true,
    ),
  );
  if (readsJsdoc(self)) staticBlockJsdoc(self, start);
  self.s.members.push(
    new Member(
      MemberKind.StaticBlock,
      { kind: PropKeyKind.None },
      FLAGS_STATIC,
      TYPE_NODE_ID_NONE,
      /* init */ EXPR_ID_NONE,
      func,
      /* namePos */ open,
      start.pos,
      /* loc */ new TextRange(start.full, self.lx.fullStart),
      modifiers,
    ),
  );
}
