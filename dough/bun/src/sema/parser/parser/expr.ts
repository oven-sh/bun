"use on demand";
"use among threads";
import { Buf, hasByte, stripSuffix, trimAsciiEnd, trimAsciiStart } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, endsWithText, isAsciiAlphanumeric, isSame, isText } from "../../../../rust/bytes.ts";
import { holdsFor, isSomeAnd, orderOf, unreachable, wrappingSub } from "../../../../rust/core.ts";
import { ThrownUsize, anyFrom, lastPositionFrom } from "../../../../rust/lists.ts";
import { Vec, partitionPoint, pinned, searchBy } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { contains, indexOfAny, indexOfCharUsize } from "../../../bun-core/string/immutable.ts";
import { charAndSize, endOfRun, isIdentifierStart, isTypeScriptIdentifierPart } from "../../../bun-core/string/index.ts";
import { ATOM_NONE, KNOWN_await, type SemaAtom, atomIsNone, empty, require } from "../../atom.ts";
import { DiagnosticClass } from "../../check/aot/diagnostic-class.ts";
import { skipTrivia } from "../../check/spans.ts";
import {
  BinOp,
  Branches,
  Call,
  type CallId,
  Chain,
  DEFAULT_IN_OBJECT,
  DELETES_A_NAME,
  DIAGNOSTIC_NO_LENGTH,
  DiagnosticKind,
  EMPTY_ID_LIST,
  EMPTY_SPAN,
  EXPR_ID_NONE,
  Expr,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  type Flags,
  type FnId,
  FnKind,
  IMPORT_META,
  INCOMPLETE_TEMPLATE,
  IdList,
  ModifierKindTag,
  NEW_TARGET,
  NameKind,
  ODD_PRIVATE_NAME,
  ODD_TARGET,
  Prop,
  type PropId,
  type PropKey,
  PropKeyKind,
  PropKind,
  ResolutionMode,
  Span,
  SpecifierKind,
  SpecifierUse,
  type TypeNodeId,
  UnOp,
  equalsPropKey,
  fileInAddCall,
  fileInDot,
  fileInDotInBrackets,
  fileInIdAt2,
  fileInListAt_GrowableTypeNodeId,
  fileInNamePos_Growable,
  fileInNumber,
  fileInStoreBranches,
  fileInStoreList,
  fileInTemplateTexts,
  propKeyName,
} from "../../hir.ts";
import {
  EXPR_FLAGS_BRACKET_ACCESS,
  EXPR_FLAGS_PARENTHESIZED,
  EXPR_FLAGS_TEMPLATE_LITERAL,
  MemberKeyKind,
  fileInAddFlags,
  fileInExprFlags_Growable,
  fileInIndexMemberKey_Growable,
} from "../../hir/expr-flags.ts";
import { type FileInGrowable, NodeDataKind } from "../../node.ts";
import { type Options, Rejection } from "../index.ts";
import type { Lexer } from "../lexer.ts";
import type { Ahead } from "./ahead.ts";
import { classExpression, decoratedExpression } from "./class.ts";
import {
  type CommentTracker,
  beforeNodeGrows,
  finishListElements,
  finishName,
  finishNode,
  popExpr,
  propAsNode,
  unfinishNode,
} from "./comments.ts";
import type { Declared } from "./declared.ts";
import { flowBracesAfterExpression, flowType, flowTypeArgumentsInExpression, flowTypeCast } from "./flow.ts";
import { arrowFunctionWithoutParameters, functionExpression, functionRest, simpleArrowFunction, tryArrowFunction } from "./func.ts";
import {
  AWAIT,
  DECORATOR,
  DISALLOW_IN,
  type FirstParse,
  IN_NAMESPACE,
  OUTSIDE_BODIES,
  type Stacks,
  TOP_LEVEL,
  TYPE,
  YIELD,
  disallowInIfClearedByBrackets,
  eat,
  enterContext,
  expect,
  expectMatching,
  fail,
  firstParseIsOff,
  flag,
  hasContext,
  hasFailed,
  identifierName,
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
  numberName,
  parserCheckpoint,
  peek,
  readsJsdoc,
  recovers,
  reject,
  report,
  rollback,
  takeAsName,
  takeIds,
  tryParse,
} from "./index.ts";
import { checkJsObjectMethod, jsError, jsErrorAtType } from "./js-syntax.ts";
import { type State, parenthesizedJsdoc, propertyJsdoc, takePropertyTypes } from "./jsdoc.ts";
import { jsxElementOrFragment, jsxElements } from "./jsx.ts";
import { badEscapeInTemplate, importCall, importWithoutCallLikeOxc, mixedCoalesce, newImport, objectMember } from "./oxc.ts";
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
  leaveList,
  missingExpression,
  missingIdentifier,
  missingName,
  takeScannerErrors,
} from "./recover.ts";
import {
  flagEarlyError,
  noteParentheses,
  notePrivateName,
  parserFlagsOf,
  pushMissingTemplatePart,
  pushTemplatePart,
  regexKind,
  takeTemplateParts,
} from "./runtime-syntax.ts";
import { type DeclarationScan, ModifiersOf, isLiteralPropertyName, modifiers as stmtModifiers, takeModifiers } from "./stmt.ts";
import { parserTy, typeArgumentList } from "./ty.ts";
import {
  TokenT,
  tBinaryPrecedence,
  tCanFollowMemberExpression,
  tEndsExpression,
  tIsAssignmentOperator,
  tIsIdentifierOrKeyword,
  tIsModifier,
  tOpensPrimaryExpression,
  tText,
} from "../token.ts";
import { Dialect } from "../../resolve.ts";

const BINARY_OPERATOR_TABLE: Inline<Lasting<BinOp[]>, 159> = [
  25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 12, 25, 14, 13, 15, 16, 17, 18, 19, 25, 0,
  1, 2, 5, 3, 4, 25, 25, 6, 7, 8, 9, 10, 11, 25, 25, 22, 23, 25, 25, 25, 24, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25,
  25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 20, 21, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25,
  25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25,
  25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25, 25,
];

function binaryOperator(token: TokenT): BinOp {
  return BINARY_OPERATOR_TABLE[token];
}

/**
 * TypeScript reports an error in a type and continues. If what follows ends with a `>`, these are type arguments with
 * an error in them. `lessThan` is the position of the `<`. The attempt failed at the token `failedToken` at
 * `failedAt`.
 */
function canBeTypeArgumentsWithAnError(src: Bytes, lessThan: usize, given: [TokenT, u32]): boolean {
  const [failedToken, failedAt] = given;
  const rest = lessThan <= src.length ? cut(src, lessThan) : NOTHING;
  const statement: Bytes = 0x100 <= rest.length ? cut(rest, 0, 0x100) : rest;
  const end = indexOfCharUsize(statement, ch(";"));
  const statement2 = end !== null ? cut(statement, 0, end) : statement;
  // TypeScript doesn't skip any token on the way, because any token but a comma ends a type argument list, which
  // makes `isInSomeParsingContext` true. So it never gets past a bracket that closes something opened before the `<`.
  let depth: u32 = 0;
  let end2: usize | null = null;
  let count = 0;
  for (const item of statement2) {
    let holds: boolean;
    switch (item) {
      case ch("("):
      case ch("["):
      case ch("{"):
        depth = (depth + 1) >>> 0;
        holds = false;
        break;
      case ch(")"):
      case ch("]"):
      case ch("}"):
        if (depth === 0) {
          holds = true;
          break;
        }
        depth = (depth - 1) >>> 0;
        holds = false;
        break;
      default:
        holds = false;
    }
    if (holds) {
      end2 = count;
      break;
    }
    count++;
  }
  const statement3 = end2 !== null ? cut(statement2, 0, end2) : statement2;
  // Everything before the error parsed cleanly.
  let from: usize = Math.max(failedAt - lessThan, 0);
  // An unexpected word is left for the enclosing construct. Only a list accepts it, as its next element after a
  // missing comma.
  if (tIsIdentifierOrKeyword(failedToken) && !isInsideTypeList(statement3, from) && !isAtReturnType(statement3, from))
    from = statement3.length;
  while (from <= statement3.length) {
    const rest = cut(statement3, from);
    const index = indexOfCharUsize(rest, ch(">"));
    if (index === null) break;
    const at = from + index;
    // `canFollowTypeArgumentsInExpression`
    const from2 = at + 1;
    const after: Bytes = from2 <= statement3.length ? cut(statement3, from2) : NOTHING;
    let next: u8 | null = null;
    for (const item of after) {
      if (!(item === 32 || item === 9)) {
        next = item;
        break;
      }
    }
    const at2 = wrappingSub(at, 1);
    if (
      !(at2 < statement3.length && statement3[at2] === ch("=")) &&
      !(after.length > 0 && (after[0] === 62 || after[0] === 61)) &&
      !(next !== null && (isAsciiAlphanumeric(next) || hasByte("_$\"'{[<+-~#@", next) || next >= 128))
    )
      return true;
    from += index + 1;
  }
  return false;
}

/**
 * `GetTextOfNodeFromSourceText`: returns the source range of `e`, including its parentheses if no other expression has
 * been parenthesized since.
 */
function sourceRangeOf(f: FileInGrowable, e: ExprId): [u32, u32] {
  if (f.parens.length > 0) {
    const inside = f.parens.room[f.parens.length - 1][0];
    const open = f.parens.room[f.parens.length - 1][1];
    const end = f.parens.room[f.parens.length - 1][2];
    if (inside === e) return [open, end];
  }
  if (e < f.exprs.length) {
    const unparenthesized = f.exprs.room[e];
    return [unparenthesized.pos, unparenthesized.end];
  }
  return [0, 0];
}

/**
 * True if offset `end` of `text`, which is the source of some types, is inside a tuple, an object type or a parameter
 * list.
 */
function isInsideTypeList(text: Bytes, end: usize): boolean {
  const open = pinned(new Vec<usize>());
  const count = Math.min(text.length, end);
  for (let i = 0; i < count; i++) {
    const c = text[i];
    switch (c) {
      case ch("("):
      case ch("["):
      case ch("{"):
        open.push(i);
        break;
      case ch(")"):
      case ch("]"):
      case ch("}"):
        if (open.length > 0) open.pop();
        break;
    }
  }
  const all = open.all();
  let found: boolean = false;
  for (const item of all) {
    let textCh = text[item] !== ch("(");
    if (!textCh) {
      const after = cut(text, item + 1);
      // `isUnambiguouslyStartOfFunctionType`: otherwise it's a parenthesized type.
      const after2 = trimAsciiStart(after);
      let count = 0;
      for (const item of after2) {
        if (!(isAsciiAlphanumeric(item) || item === 95 || item === 36 || item >= 128)) break;
        count++;
      }
      const all = trimAsciiStart(count <= after2.length ? cut(after2, count) : NOTHING);
      const next = all.length > 0 ? all[0] : null;
      textCh = count === 0 || next === null || (next !== null && (next === 58 || next === 44 || next === 63 || next === 61 || next === 41));
    }
    if (textCh) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * True if offset `end` of `text`, which is the source of some types, follows a `new` without parameters, or the `)` of
 * what may be parameters. After reporting what's missing there, TypeScript continues with the return type.
 */
function isAtReturnType(text: Bytes, end: usize): boolean {
  const before = trimAsciiEnd(end <= text.length ? cut(text, 0, end) : text);
  if (endsWithText(before, ")")) return true;
  const rest = stripSuffix(before, "new");
  return (
    rest !== null && !(rest.length > 0 && holdsFor(rest[rest.length - 1], c => isAsciiAlphanumeric(c) || c === 95 || c === 36 || c >= 128))
  );
}

/**
 * True for a name or a member access that isn't part of an optional chain.
 * `IsIdentifierText`
 */
function isIdentifierText(text: Bytes): boolean {
  "use inline";
  if (text.length === 0) return false;
  const [first, size]: [i32, usize] = charAndSize(text, 0);
  return isIdentifierStart(first >>> 0) && endOfRun(text, size, isTypeScriptIdentifierPart) === text.length;
}

function isPlainTarget(kind: ExprKind): boolean {
  "use inline";
  if (
    kind.kind === ExprKindTag.Ident ||
    (kind.kind === ExprKindTag.Dot && kind.chain === Chain.No) ||
    (kind.kind === ExprKindTag.Index && kind.chain === Chain.No)
  )
    return true;
  return false;
}

/** Returns the binary operator of a compound assignment, or `null` for `=`. */
function assignmentOperator(token: TokenT): BinOp | null {
  switch (token) {
    case TokenT.PlusEquals:
      return BinOp.Add;
    case TokenT.MinusEquals:
      return BinOp.Sub;
    case TokenT.AsteriskEquals:
      return BinOp.Mul;
    case TokenT.AsteriskAsteriskEquals:
      return BinOp.Pow;
    case TokenT.SlashEquals:
      return BinOp.Div;
    case TokenT.PercentEquals:
      return BinOp.Rem;
    case TokenT.LessThanLessThanEquals:
      return BinOp.Shl;
    case TokenT.GreaterThanGreaterThanEquals:
      return BinOp.Shr;
    case TokenT.GreaterThanGreaterThanGreaterThanEquals:
      return BinOp.UShr;
    case TokenT.AmpersandEquals:
      return BinOp.BitAnd;
    case TokenT.BarEquals:
      return BinOp.BitOr;
    case TokenT.CaretEquals:
      return BinOp.BitXor;
    case TokenT.BarBarEquals:
      return BinOp.Or;
    case TokenT.AmpersandAmpersandEquals:
      return BinOp.And;
    case TokenT.QuestionQuestionEquals:
      return BinOp.Nullish;
    default:
      return null;
  }
}

/**
 * `GENERAL`: the parser can recover from errors, read JSDoc comments and read Flow when the options enable them.
 * When it's false that code is compiled out, so parsing an error-free file doesn't pay for it.
 *
 * `COMMENTS`: the parser finds the nodes around each comment when the options enable it. See `comments`. When it's
 * false that code is compiled out, so `bun check` and `bun lint`, which don't need those nodes, don't pay for it.
 */
export class Parser<GENERAL extends Exact<boolean>, COMMENTS extends Exact<boolean>> {
  constructor(
    /** `ctx` */
    public context: u32,
    /** See `recovers()`. */
    readonly recovers: boolean,
    /** `Dialect.ecmascript`, in a JavaScript file. */
    public isEcmascript: boolean,
    readonly options: Inline<Pinned<Options>>,
    readonly lx: Inline<Pinned<Lexer>>,
    readonly comments: Inline<Pinned<CommentTracker>>,
    public f: FileInGrowable,
    readonly s: Inline<Pinned<Stacks>>,
    readonly jsdoc: Inline<Pinned<State>>,
    /** The private names the enclosing classes have declared so far. */
    readonly declaredPrivateNames: Inline<Pinned<Vec<SemaAtom>>>,
    readonly declared: Inline<Pinned<Declared>>,
    readonly ahead: Inline<Pinned<Ahead>>,
    /** `notParenthesizedArrow`: the sorted positions where a speculative parse found that no arrow function starts. */
    readonly notArrows: Inline<Pinned<Vec<u32>>>,
    /**
     * See `isAtParametersOfFunctionType`. Each entry is a position, the context and the answer, sorted by
     * position.
     */
    readonly functionTypeStarts: Inline<Pinned<Vec<[u32, u32, boolean]>>>,
    /** See `tryTypeArgumentsInExpression`. Each entry is the position of a `<` and the context. Sorted. */
    readonly notTypeArguments: Inline<Pinned<Vec<[u32, u32]>>>,
    public declarationScan: DeclarationScan,
    /** The token where `fail` was last called, and its position. */
    public failedAt: [TokenT, u32],
    /** `failedAt`, if that call is why the last `tryParse` rolled back. */
    public wasAbandonedAt: [TokenT, u32] | null,
    /** The start of the token where the last error was reported, and how many errors were reported there. */
    public errorsAt: [u32, u32],
    /**
     * For `rare::NESTED_MODULE_SYNTAX`, in a JavaScript file for oxc: how many `import` and `export` statements were
     * parsed at any depth, and how many of the file's top-level statements are one.
     */
    public moduleStatements: [u32, u32],
    /** See `Parsed.end`. */
    public end: [u32, u32],
    /** The last `T?` node and its end. */
    public lastNullableType: [TypeNodeId, u32],
    /** Number of enclosing classes. */
    public classDepth: u32,
    /** `parsingContexts`: one bit for each `ListKind` that has an open list. */
    public lists: u32,
    /** In Flow: the start of the last expression statement. */
    public flowStatementStart: u32,
    /**
     * `TypeExcludesFlags`: the context bits cleared inside a type, an enum's members and a top-level namespace. oxc
     * keeps the enclosing code's await and yield context there.
     */
    readonly clearedInTypes: u32,
    /** Number of `await` and `yield` expressions created so far. */
    public suspensions: u32,
    /** Number of parameters so far with a modifier, a `?` or `...`. It only grows. */
    public oddParameters: u32,
    /** While `reparsesRestOfFile` is set, the start of the previous statement. */
    public reparsedAt: u32,
    /**
     * The position of a JSX child's `<` for which the native parser still has the token from before the rescan. See
     * `rescanJsxChild`.
     */
    public jsxChildWithStaleToken: u32,
    /** The position of the `?` of the last optional parameter. */
    public parameterQuestionPos: u32,
    /** See `privateNameBeforeIn`. The position of the last one. */
    public privateNameBeforeIn: u32,
    /** Number of speculative parses in progress. */
    public speculations: u32,
    /** See `readsJsdoc()`. */
    readonly readsJsdoc: boolean,
    /** `Dialect.flow`, in a JavaScript file. */
    readonly flow: boolean,
    /** True if a `<` after an expression can start type arguments. False in JavaScript, except for Flow. */
    readonly hasTypeArgumentsInExpressions: boolean,
    /** `Dialect.oxc`, in a TypeScript file. See `oxc.rs`. */
    readonly isTypescriptForOxc: boolean,
    /** True while parsing a class's `implements` clause for oxc, which accepts any word as a name there. */
    public isInImplementsForOxc: boolean,
    /** True while parsing an interface's `extends` clause for oxc, which parses expressions there. */
    public isInInterfaceExtendsForOxc: boolean,
    /** With `reports_like_oxc`: the class being parsed has an abstract member or a method without a body. */
    public hasOddMembers: boolean,
    public hasTopLevelAwait: boolean,
    /**
     * True if some top-level `await` is unambiguous: `await a`, `for await`, `await using`. `await (a)` doesn't count,
     * because in a script it calls a function named `await`.
     */
    public hasPlainTopLevelAwait: boolean,
    /** True if `await` is a name somewhere outside every function, as in `var await`. */
    public namesAwaitAtTopLevel: boolean,
    /** True if the current top-level statement has an `await` outside functions. */
    public hasAwaitInStatement: boolean,
    /**
     * True if the current top-level statement has an `await` that was parsed outside the await context, either in a
     * computed name or as the first parameter of an arrow function.
     */
    public hasAwaitInName: boolean,
    /** `statementHasAwaitIdentifier`: a top-level `await` is a name unless the context makes it a keyword. */
    public hasAwaitIdentifier: boolean,
    /** True if `reparseTopLevelAwait` may reparse this top-level statement. */
    public isReparsePossible: boolean,
    /** True if error recovery in this top-level statement ended a list because the file's list of statements continues. */
    public usedListOfFile: boolean,
    /** True while a top-level statement is parsed without that list, as in `reparseTopLevelAwait`. */
    public isInReparse: boolean,
    /** True if property names are parsed in the await context too, as when `reparseTopLevelAwait` reparses a statement. */
    public namesAreInAwaitContext: boolean,
    /** True if error recovery hit an `await` in this statement where a name isn't allowed. */
    public recoveryHitAwait: boolean,
    /** True once the `reparseTopLevelAwait` reparse has run past the end of its statement. See `skipToElement`. */
    public reparsesRestOfFile: boolean,
    readonly firstParse: Inline<Pinned<FirstParse>>,
    /** True if `report` was called during one of them. */
    public hasReported: boolean,
    readonly comments2: COMMENTS,
    readonly general: GENERAL,
  ) {}

  addExpr(kind: ExprKind, pos: u32, end: u32): ExprId {
    "use inline";
    const id = this.f.exprs.length;
    finishNode(this, { kind: NodeDataKind.Expr, value: id }, pos, end);
    const flags = parserFlagsOf(this, kind);
    this.f.exprs.push(new Expr(kind, pos, end));
    this.f.exprFlags.push(flags);
    return id;
  }

  /** Adds an expression that ends with the previous token. */
  finishExpr(kind: ExprKind, pos: u32): ExprId {
    "use inline";
    const end = this.lx.fullStart;
    return this.addExpr(kind, pos, end);
  }

  /** Adds `obj.name`, which ends at the end of the previous token. */
  finishDot(obj: [ExprId, Chain], name: [SemaAtom, u32], pos: u32): ExprId {
    "use inline";
    const end = this.lx.fullStart;
    const kind = fileInDot(this.f, obj, name, end);
    const dot = this.addExpr(kind, pos, end);
    notePrivateName(this, dot, name[1]);
    return dot;
  }

  /** Adds an expression that consists of the current token, and consumes the token. */
  tokenExpr(kind: ExprKind): ExprId {
    "use inline";
    const id = this.addExpr(kind, this.lx.start, this.lx.end);
    parserParserNext(this);
    return id;
  }

  /** Records that an `await` was parsed as a keyword. */
  noteAwait(): void {
    "use inline";
    if (hasContext(this, TOP_LEVEL)) {
      this.hasTopLevelAwait = true;
      this.hasPlainTopLevelAwait = true;
      this.hasAwaitInStatement = true;
    }
  }

  /**
   * `newIdentifier` for an `await`, which sets `statementHasAwaitIdentifier`. A function body restores the flag. A
   * parameter default, a type and an arrow function's expression body don't, so an `await` there counts too. See
   * `topLevelStatement`.
   */
  noteAwaitAsAName(): void {
    "use cold";
    if (recovers(this) && !this.options.dialect.oxc) this.hasAwaitIdentifier = true as boolean;
    // It's an operator in the computed names of an exported class.
    if (hasContext(this, IN_NAMESPACE)) {
      this.leaveAwaitToRecovery();
    }
  }

  /** `allowInAnd(parseExpression)` */
  expressionAllowingIn(): ExprId {
    "use inline";
    const saved = enterContext(this, 0, DISALLOW_IN);
    const expression = this.expression();
    this.context = saved;
    return expression;
  }

  /** `allowInAnd(parseAssignmentExpressionOrHigher)` */
  assignmentExpressionAllowingIn(): ExprId {
    const saved = enterContext(this, 0, DISALLOW_IN);
    const expression = this.assignmentExpression();
    this.context = saved;
    return expression;
  }

  /** Call for an `await` that the parse of a module's text in the await context can read in another way. */
  leaveAwaitToRecovery(): void {
    "use cold";
    if (!recovers(this) && !this.namesAreInContextOfModule() && !this.options.dialect.oxc && !this.isEcmascript) {
      reject(this, Rejection.Unsupported);
    }
  }

  /** `parseExpression` */
  expression(): ExprId {
    return this.expressionMaybeInParentheses(false);
  }

  /** `parseExpression`. `isInParentheses` is set for `parseParenthesizedExpression`. */
  expressionMaybeInParentheses(isInParentheses: boolean): ExprId {
    "use inline";
    const saved = enterContext(this, 0, DECORATOR);
    let start: u32 = this.lx.start;
    let expression: ExprId = this.assignmentExpression();
    // The missing expression of `()` stays at the `)`.
    if (isInParentheses && recovers(this) && this.lx.token !== TokenT.CloseParen) start = this.moveMissingOperandBack(expression) ?? start;
    while (this.lx.token === TokenT.Comma) {
      parserParserNext(this);
      const right = this.assignmentExpression();
      if (isInParentheses && recovers(this)) this.moveMissingOperandBack(right);
      const kind: ExprKind = { kind: ExprKindTag.Binary, op: BinOp.Comma, left: expression, right };
      expression = this.finishExpr(kind, start);
    }
    this.context = saved;
    return expression;
  }

  /**
   * `createMissingIdentifier`: if `operand` is a missing identifier at the current token, as in `(a, )` and
   * `( , a)`, moves it to the end of the previous token and returns that position.
   */
  moveMissingOperandBack(operand: ExprId): u32 | null {
    "use cold";
    const { start: here, fullStart: afterPrevious } = this.lx;
    if (operand >= this.f.exprs.length) return null;
    if (this.f.exprs.room[operand].kind.kind !== ExprKindTag.Missing || this.f.exprs.room[operand].pos !== here) return null;
    this.f.exprs.room[operand] = this.f.exprs.room[operand].withPos(afterPrevious);
    return afterPrevious;
  }

  assignmentExpression(): ExprId {
    return this.assignmentExpressionOrHigher(true);
  }

  /** True if `e`, which was just parsed, is parenthesized. */
  isParenthesized(e: ExprId): boolean {
    "use inline";
    return this.f.parens.length > 0 && this.f.parens.room[this.f.parens.length - 1][0] === e;
  }

  /**
   * `IsLeftHandSideExpression` for `e`, which was just parsed and is followed by an assignment operator. Sets
   * `rare::ODD_TARGET` unless it's a plain name or member.
   */
  isLeftHandSide(e: ExprId): boolean {
    if (e >= this.f.exprs.length) return false;
    const expr = this.f.exprs.room[e];
    const kind = expr.kind;
    if (isPlainTarget(kind)) return true;
    this.f.rareSyntax = (this.f.rareSyntax | ODD_TARGET) >>> 0;
    switch (kind.kind) {
      case ExprKindTag.Fn: {
        const f = kind.value;
        return this.f.fns.room[f].kind !== FnKind.Arrow || this.isParenthesized(e);
      }
      case ExprKindTag.Unary:
      case ExprKindTag.Binary:
      case ExprKindTag.Await:
      case ExprKindTag.As:
      case ExprKindTag.Satisfies:
      case ExprKindTag.AsConst:
        // oxc converts these into a target, and reports what can't be one. `<T>a = 1` and `a as T = 1` pass,
        // `-a = 1` is "Cannot assign to this expression".
        return this.options.dialect.oxc || this.isParenthesized(e);
      case ExprKindTag.Assign:
      case ExprKindTag.Cond:
      case ExprKindTag.Spread:
      case ExprKindTag.Yield:
        return this.isParenthesized(e);
      default:
        return true;
    }
  }

  /** Sets `rare::ODD_TARGET` unless `target` is a plain name or member. */
  noteTarget(target: ExprId): void {
    "use inline";
    if (!(target < this.f.exprs.length && isPlainTarget(this.f.exprs.room[target].kind))) {
      this.f.rareSyntax = (this.f.rareSyntax | ODD_TARGET) >>> 0;
    }
  }

  /** `parseAssignmentExpressionOrHigher` */
  assignmentExpressionOrHigher(allowReturnType: boolean): ExprId {
    const { start, fullStart: full } = this.lx;
    // Most arguments, elements and initializers are a name or a literal and nothing more.
    const primary = this.nameOrLiteral();
    if (primary === null) return this.assignmentExpressionSlow(allowReturnType);
    if (tEndsExpression(this.lx.token)) return primary;
    if (isTooDeep(this)) return EXPR_ID_NONE;
    const operand = this.restOfOperand(start, primary);
    const expression = this.binaryExpressionRest(0, operand, start);
    return this.assignmentExpressionRest(expression, [start, full], allowReturnType);
  }

  /** `parsePrimaryExpression`, if the expression is a single token. */
  nameOrLiteral(): ExprId | null {
    "use inline";
    const token = this.lx.token;
    let kind: ExprKind;
    switch (token) {
      case TokenT.Identifier:
        kind = { kind: ExprKindTag.Ident, value: noteIdentifier(this, this.lx.atom, this.lx.start) };
        break;
      case TokenT.String:
        kind = { kind: ExprKindTag.String, value: this.lx.atom };
        break;
      case TokenT.Number: {
        const number = this.f.numbers.length;
        this.f.numbers.push(this.lx.number);
        kind = { kind: ExprKindTag.Number, value: number };
        break;
      }
      case TokenT.This:
        kind = { kind: ExprKindTag.This };
        break;
      case TokenT.True:
        kind = { kind: ExprKindTag.True };
        break;
      case TokenT.False:
        kind = { kind: ExprKindTag.False };
        break;
      case TokenT.Null:
        kind = { kind: ExprKindTag.Null };
        break;
      default:
        return null;
    }
    return this.tokenExpr(kind);
  }

  assignmentExpressionSlow(allowReturnType: boolean): ExprId {
    "use noinline";
    if (isTooDeep(this)) return EXPR_ID_NONE;
    const { start, fullStart: full, token: x } = this.lx;
    switch (x) {
      case TokenT.OpenParen:
      case TokenT.LessThan:
      case TokenT.Async: {
        // `isParenthesizedArrowFunctionExpression`: "If we see a standalone => try to parse it as an
        // arrow function expression as that's likely what the user intended to write."
        const arrow = tryArrowFunction(this, allowReturnType);
        if (arrow !== null) return arrow;
        break;
      }
      case TokenT.EqualsGreaterThan:
        if (recovers(this)) {
          const arrow = arrowFunctionWithoutParameters(this, allowReturnType);
          if (arrow !== null) return arrow;
          break;
        }
        break;
      case TokenT.Yield:
        if (hasContext(this, YIELD)) return this.yieldExpression();
        // `isYieldExpression`
        if (this.suspendsOutsideContext()) return this.yieldOutsideGenerator();
        break;
    }
    const primaryExpression = tOpensPrimaryExpression(this.lx.token);
    let expression: ExprId;
    if (primaryExpression) {
      const operand = this.operandFromPrimaryExpression(start);
      expression = this.binaryExpressionRest(0, operand, start);
    } else {
      expression = this.binaryExpression(0);
    }
    return this.assignmentExpressionRest(expression, [start, full], allowReturnType);
  }

  /** What `parseAssignmentExpressionOrHigher` does after `parseBinaryExpressionOrHigher`. */
  assignmentExpressionRest(expression: ExprId, given: [u32, u32], allowReturnType: boolean): ExprId {
    const [start, full] = given;
    const token = this.lx.token;
    if (tEndsExpression(token)) return expression;
    if (token === TokenT.EqualsGreaterThan) {
      // `parseSimpleArrowFunctionExpression`
      if (expression + 1 === this.f.exprs.length) {
        const expr = this.f.exprs.length > 0 ? this.f.exprs.room[this.f.exprs.length - 1] : null;
        if (expr !== null && expr.kind.kind === ExprKindTag.Ident) {
          const name = expr.kind.value;
          const { pos, end } = expr;
          if (pos === start) {
            popExpr(this);
            return simpleArrowFunction(this, name, [pos, end, full], false, pos, allowReturnType);
          }
        }
      }
      failUnlessRecovering(this);
      return expression;
    }
    if (tIsAssignmentOperator(token)) return this.assignment(expression, start, allowReturnType);
    if ((token as TokenT) === TokenT.Question) {
      // `parseConditionalExpressionRest`
      parserParserNext(this);
      const saved = enterContext(this, 0, DISALLOW_IN | DECORATOR);
      const yes = this.assignmentExpressionOrHigher(false);
      this.context = saved;
      const expect2 = expect(this, TokenT.Colon);
      const no = expect2
        ? this.assignmentExpressionOrHigher(allowReturnType)
        : this.addExpr({ kind: ExprKindTag.Missing }, this.lx.start, this.lx.fullStart);
      const kind: ExprKind = {
        kind: ExprKindTag.Cond,
        test: expression,
        branches: fileInStoreBranches(this.f, new Branches(yes, no)),
      };
      return this.finishExpr(kind, start);
    }
    return expression;
  }

  /**
   * `assignmentExpressionRest` at an assignment operator. Kept out of line because every expression goes through
   * the caller.
   */
  assignment(target: ExprId, start: u32, allowReturnType: boolean): ExprId {
    "use noinline";
    const token = this.lx.token;
    if (!this.isLeftHandSide(target)) {
      failUnlessRecovering(this);
      return target;
    }
    const expr = target < this.f.exprs.length ? this.f.exprs.room[target] : null;
    if (expr !== null && expr.kind.kind === ExprKindTag.Fn && !this.isParenthesized(target) && (!recovers(this) || this.isEcmascript))
      report(this);
    parserParserNext(this);
    const value = this.assignmentExpressionOrHigher(allowReturnType);
    const kind: ExprKind = { kind: ExprKindTag.Assign, op: assignmentOperator(token) ?? 255, target, value };
    return this.finishExpr(kind, start);
  }

  /** `nextTokenIsIdentifierOrKeywordOrLiteralOnSameLine` */
  nextIsWordOrLiteralOnSameLine(): boolean {
    return lookAhead<GENERAL, COMMENTS, boolean>(this, p => {
      parserParserNext(p);
      return (
        !p.lx.newlineBefore &&
        (tIsIdentifierOrKeyword(p.lx.token) || p.lx.token === TokenT.Number || p.lx.token === TokenT.BigInt || p.lx.token === TokenT.String)
      );
    });
  }

  /**
   * At an `await` or `yield` that could be a name here. It's still parsed as the keyword if a word or a literal
   * follows. TypeScript's checker reports that. oxc's parser reports it too, even in JavaScript, but treats the
   * `await` of `await in a` as a name.
   */
  suspendsOutsideContext(): boolean {
    "use noinline";
    if (!this.options.dialect.oxc) return !this.isEcmascript && this.nextIsWordOrLiteralOnSameLine();
    const isAwait = this.lx.token === TokenT.Await;
    if (!this.nextIsWordOrLiteralOnSameLine()) return false;
    const peek2 = peek(this);
    return !(peek2 === TokenT.In || peek2 === TokenT.InstanceOf) && (peek2 === TokenT.Of ? !isAwait : true);
  }

  /** oxc reports the `yield`, then parses what follows as if it were in a generator: `yield yield a` is one error. */
  yieldOutsideGenerator(): ExprId {
    "use cold";
    if (!this.options.dialect.oxc) return this.yieldExpression();
    flagEarlyError(this, 1163, [this.lx.start, 0], []);
    const saved = enterContext(this, YIELD, 0);
    const expression = this.yieldExpression();
    this.context = saved;
    return expression;
  }

  /** The same for the operand of the `await` at `start`. */
  operandOfAwaitOutsideAsync(start: u32): ExprId {
    "use cold";
    flagEarlyError(this, 1308, [start, 0], []);
    // Outside all function bodies, oxc tolerates it in a file that can be a module, and the file is a module from
    // then on. Examples: in a function's return type, or in a class field's initializer.
    if ((this.context & (OUTSIDE_BODIES | IN_NAMESPACE)) === OUTSIDE_BODIES) {
      this.hasTopLevelAwait = true;
      this.hasPlainTopLevelAwait = true;
    }
    const saved = enterContext(this, AWAIT, 0);
    const operand = this.simpleUnaryExpression();
    this.context = saved;
    return operand;
  }

  /** `parseYieldExpression` */
  yieldExpression(): ExprId {
    "use noinline";
    const start = this.lx.start;
    parserParserNext(this);
    let value: ExprId = EXPR_ID_NONE;
    let star: boolean = false;
    if (!this.lx.newlineBefore && (this.lx.token === TokenT.Asterisk || this.isStartOfExpression())) {
      star = eat(this, TokenT.Asterisk);
      value = this.assignmentExpression();
    }
    this.suspensions = (this.suspensions + 1) >>> 0;
    return this.finishExpr({ kind: ExprKindTag.Yield, value, star }, start);
  }

  /** `isBinaryOperator` */
  isBinaryOperator(): boolean {
    "use inline";
    if (this.lx.token === TokenT.In && hasContext(this, DISALLOW_IN)) return false;
    return tBinaryPrecedence(this.lx.token) > 0;
  }

  /** `isStartOfLeftHandSideExpression` */
  isStartOfLeftHandSideExpression(): boolean {
    switch (this.lx.token) {
      case TokenT.This:
      case TokenT.Super:
      case TokenT.Null:
      case TokenT.True:
      case TokenT.False:
      case TokenT.Number:
      case TokenT.BigInt:
      case TokenT.String:
      case TokenT.NoSubstitutionTemplate:
      case TokenT.TemplateHead:
      case TokenT.OpenParen:
      case TokenT.OpenBracket:
      case TokenT.OpenBrace:
      case TokenT.Function:
      case TokenT.Class:
      case TokenT.New:
      case TokenT.Slash:
      case TokenT.SlashEquals:
      case TokenT.Identifier:
        return true;
      case TokenT.Import: {
        const peek2 = peek(this);
        if (peek2 === TokenT.OpenParen || peek2 === TokenT.LessThan || peek2 === TokenT.Dot) return true;
        return false;
      }
      default:
        return isIdentifier(this);
    }
  }

  /** `isStartOfExpression` */
  isStartOfExpression(): boolean {
    if (this.isStartOfLeftHandSideExpression()) return true;
    switch (this.lx.token) {
      case TokenT.Plus:
      case TokenT.Minus:
      case TokenT.Tilde:
      case TokenT.Exclamation:
      case TokenT.Delete:
      case TokenT.TypeOf:
      case TokenT.Void:
      case TokenT.PlusPlus:
      case TokenT.MinusMinus:
      case TokenT.LessThan:
      case TokenT.Await:
      case TokenT.Yield:
      case TokenT.PrivateIdentifier:
      case TokenT.At:
        return true;
      default:
        // "Error tolerance. If we see the start of some binary operator, we consider that the
        // start of an expression."
        return this.isBinaryOperator() || isIdentifier(this);
    }
  }

  /** `parseBinaryExpressionOrHigher` */
  binaryExpression(precedence: u8): ExprId {
    const start = this.lx.start;
    if (this.lx.token === TokenT.PrivateIdentifier && this.isEcmascript) this.withPrivateNameBeforeIn(precedence);
    return this.binaryExpressionRest(precedence, this.unaryExpression(), start);
  }

  /** At a `#a` that's the first token of an operand, for acorn and Babel: it's only valid as the left side of `in`. */
  withPrivateNameBeforeIn(precedence: u8): void {
    "use cold";
    if (precedence < tBinaryPrecedence(TokenT.In) && !hasContext(this, DISALLOW_IN) && peek(this) === TokenT.In) {
      this.privateNameBeforeIn = this.lx.start;
    }
  }

  /** `parseBinaryExpressionRest` */
  binaryExpressionRest(precedence: u8, left: ExprId, start: u32): ExprId {
    "use inline";
    // The token isn't an operator, or a `>` that could start one.
    if (tBinaryPrecedence(this.lx.token) === 0) return left;
    return this.binaryExpressionRestAtOperator(precedence, left, start);
  }

  binaryExpressionRestAtOperator(precedence: u8, left: ExprId, start: u32): ExprId {
    // This recurses, because the right operand of `**` can use `**` again.
    if (isTooDeep(this)) return left;
    // The precedence of the operator of `left`, if this loop built `left`. Otherwise `OperatorPrecedenceHighest`.
    let lastPrecedence: u8 = 255;
    for (;;) {
      // "We either have a binary operator here, or we're finished."
      if (this.lx.token === TokenT.GreaterThan) this.lx.rescanGreaterThan();
      const token = this.lx.token;
      const newPrecedence = tBinaryPrecedence(token);
      // `**` is right associative.
      const consumes = token === TokenT.AsteriskAsterisk ? newPrecedence >= precedence : newPrecedence > precedence;
      if (!consumes) return left;
      switch (token) {
        case TokenT.In:
          if (hasContext(this, DISALLOW_IN)) return left;
          break;
        case TokenT.As:
        case TokenT.Satisfies: {
          // "Make sure we *do* perform ASI for constructs like this: var x = foo \n as
          // (Bar)"
          if (this.lx.newlineBefore) return left;
          parserParserNext(this);
          let kind: ExprKind;
          if (token === TokenT.As && this.lx.token === TokenT.Const && this.isAtBareConst()) {
            jsError(this, [this.lx.start, this.lx.end], 8016, NOTHING);
            this.constAssertionType();
            kind = { kind: ExprKindTag.AsConst, value: left };
          } else {
            const ty = isFlow(this) ? flowType(this) : parserTy(this);
            if (this.options.isJavascript) jsErrorAtType(this, ty, token === TokenT.As ? 8016 : 8037);
            if (token === TokenT.As) kind = { kind: ExprKindTag.As, expr: left, ty };
            else kind = { kind: ExprKindTag.Satisfies, expr: left, ty };
          }
          left = this.finishExpr(kind, start);
          // "Stop if the precedence of the next operator is too high": in `a + b as T * c`
          // the `as T` could not be erased, and typescript-go reports the `*`. `bun run` reads
          // `(a + b) * c`, as TypeScript 6 does.
          if (this.lx.token === TokenT.GreaterThan) this.lx.rescanGreaterThan();
          if (tBinaryPrecedence(this.lx.token) > lastPrecedence && !isFlow(this) && !this.options.compiles) return left;
          continue;
        }
        case TokenT.QuestionQuestion: {
          parserParserNext(this);
          // `checkNullishCoalesceOperands` reports `a ?? b || c`, and callers that emulate acorn or Babel
          // look for it in the tree.
          const allowsMixedCoalesce = recovers(this);
          const coalesceBindsLikeOr = allowsMixedCoalesce && !this.options.dialect.typescript5;
          // Check this before the right side records its parentheses.
          const checksMixedCoalesce = !allowsMixedCoalesce || this.options.dialect.oxc;
          const isLeftMixed = checksMixedCoalesce && this.isLogicalAndOrOr(left);
          // `OperatorPrecedenceCoalesce` is `OperatorPrecedenceLogicalOR`.
          const right = this.binaryExpression(coalesceBindsLikeOr ? tBinaryPrecedence(TokenT.BarBar) : newPrecedence);
          if (isLeftMixed || (checksMixedCoalesce && this.isLogicalAndOrOr(right))) {
            if (allowsMixedCoalesce) {
              const at = this.lx.fullStart;
              mixedCoalesce(this.f.diagnostics, [start, at]);
            } else {
              report(this);
            }
          }
          const kind: ExprKind = { kind: ExprKindTag.Binary, op: BinOp.Nullish, left, right };
          left = this.finishExpr(kind, start);
          lastPrecedence = newPrecedence;
          continue;
        }
      }
      parserParserNext(this);
      const right = this.binaryExpression(newPrecedence);
      const kind: ExprKind = { kind: ExprKindTag.Binary, op: binaryOperator(token), left, right };
      left = this.finishExpr(kind, start);
      lastPrecedence = newPrecedence;
    }
  }

  /** True if `e` is an unparenthesized `a || b` or `a && b`, which can't be an operand of `??`. */
  isLogicalAndOrOr(e: ExprId): boolean {
    const expr = e < this.f.exprs.length ? this.f.exprs.room[e] : null;
    if (!(expr !== null && expr.kind.kind === ExprKindTag.Binary && (expr.kind.op === BinOp.And || expr.kind.op === BinOp.Or)))
      return false;
    const all = this.f.parens.all();
    const count = Math.min(all.length, 2);
    return !anyFrom(0, count, i => all[all.length - 1 - i][0] === e);
  }

  /**
   * `IsConstTypeReference`, at a `const` in type position: true if the type doesn't continue after it, except with
   * an empty type argument list. Without recovery, see `constAssertionType`.
   */
  isAtBareConst(): boolean {
    "use inline";
    return !recovers(this) || this.isAtBareConstSlow();
  }

  isAtBareConstSlow(): boolean {
    "use cold";
    return lookAhead<GENERAL, COMMENTS, boolean>(this, p => {
      parserParserNext(p);
      switch (p.lx.token) {
        case TokenT.Dot:
          return false;
        case TokenT.OpenBracket:
          return p.lx.newlineBefore;
        case TokenT.LessThan:
          parserParserNext(p);
          return (p.lx.token as TokenT) === TokenT.GreaterThan;
        default:
          return true;
      }
    });
  }

  /** Consumes the `const` of `e as const` or `<const>e`. */
  constAssertionType(): void {
    parserParserNext(this);
    // `const<>`
    if (recovers(this) && this.lx.token === TokenT.LessThan) {
      parserParserNext(this);
      parserParserNext(this);
      return;
    }
    // The type continues after `const`.
    const token = this.lx.token;
    const holds =
      ((token === TokenT.Dot || token === TokenT.LessThan || token === TokenT.OpenBracket) && !this.lx.newlineBefore) ||
      holdsFor(this.lx.token, token => token === TokenT.Dot || token === TokenT.LessThan);
    if (holds) reject(this, Rejection.Reported);
  }

  /** `parseUnaryExpressionOrHigher` */
  unaryExpression(): ExprId {
    const start = this.lx.start;
    const primary = this.nameOrLiteral();
    if (primary !== null) return this.restOfOperand(start, primary);
    return this.unaryExpressionSlow();
  }

  unaryExpressionSlow(): ExprId {
    const { start, token } = this.lx;
    matched: {
      switch (token) {
        case TokenT.Plus:
        case TokenT.Minus:
        case TokenT.Tilde:
        case TokenT.Exclamation:
        case TokenT.Delete:
        case TokenT.TypeOf:
        case TokenT.Void:
        case TokenT.Await:
          break matched;
        case TokenT.LessThan:
          if (!this.options.isJsx) break matched;
          break;
      }
      if (tOpensPrimaryExpression(token)) return this.operandFromPrimaryExpression(start);
      const expression = this.updateExpression();
      return this.restOfPower(start, expression);
    }
    const operator = this.lx.token;
    const isAwaitName = operator === TokenT.Await && !this.isAwaitExpression();
    const expression = this.simpleUnaryExpression();
    if (this.lx.token === TokenT.AsteriskAsterisk) {
      if (isAwaitName && !recovers(this)) {
        const precedence = tBinaryPrecedence(TokenT.AsteriskAsterisk);
        return this.binaryExpressionRest(precedence, expression, start);
      }
      this.unaryExpressionBeforePower(operator, start);
    }
    return expression;
  }

  /** The end of `parseUnaryExpressionOrHigher`, at a `**` after an expression that starts with `operator`. */
  unaryExpressionBeforePower(operator: TokenT, start: u32): void {
    "use cold";
    if (!recovers(this)) {
      reject(this, Rejection.Reported);
      return;
    }
    const at = this.lx.fullStart;
    let text2: Bytes;
    switch (operator) {
      case TokenT.LessThan:
        error(this, 17007, [start, at], []);
        return;
      case TokenT.Plus:
        text2 = letters("+");
        break;
      case TokenT.Minus:
        text2 = letters("-");
        break;
      case TokenT.Tilde:
        text2 = letters("~");
        break;
      case TokenT.Exclamation:
        text2 = letters("!");
        break;
      default:
        text2 = tText(operator);
    }
    error(this, 17006, [start, at], [text2]);
  }

  /** What `parseUnaryExpressionOrHigher` does after `parseUpdateExpression`. */
  restOfPower(start: u32, base: ExprId): ExprId {
    "use inline";
    if (this.lx.token === TokenT.AsteriskAsterisk) {
      const precedence = tBinaryPrecedence(TokenT.AsteriskAsterisk);
      return this.binaryExpressionRest(precedence, base, start);
    }
    return base;
  }

  /**
   * `parseUnaryExpressionOrHigher`, where `T.opens_primary_expression`: the functions between it and
   * `parsePrimaryExpression` only look at the token, and each would be on the stack once per level of nesting.
   */
  operandFromPrimaryExpression(start: u32): ExprId {
    "use inline";
    const primary = this.primaryExpression();
    return this.restOfOperand(start, primary);
  }

  /** What `parseUnaryExpressionOrHigher` does after `parsePrimaryExpression`. */
  restOfOperand(start: u32, primary: ExprId): ExprId {
    const operand = this.expressionRest(start, primary, true);
    const operand2 = this.restOfUpdate(start, operand);
    return this.restOfPower(start, operand2);
  }

  /** `isAwaitExpression` */
  isAwaitExpression(): boolean {
    "use inline";
    if (hasContext(this, AWAIT)) return true;
    // "here we are using similar heuristics as 'isYieldExpression'"
    return this.suspendsOutsideContext();
  }

  /**
   * At a top-level `await` in a file that nothing has marked as a module yet. Before a token that can't follow a
   * name, oxc still parses a name and then gives up, no matter what comes later. Before any other token both
   * readings are possible, and `fileOf` tries both.
   */
  isAwaitANameToOxc(): boolean {
    "use cold";
    if (this.f.hasModuleSyntax || this.hasPlainTopLevelAwait) return false;
    const isJavascript = this.options.isJavascript;
    // `null`: the token can follow a name, but then it's scanned differently than after the operator.
    const cannotFollowName = lookAhead(this, (p): boolean | null => {
      parserParserNext(p);
      const isOnSameLine = !p.lx.newlineBefore;
      const token = p.lx.token;
      let cannotFollowName2: boolean;
      switch (token) {
        case TokenT.Slash:
        case TokenT.SlashEquals:
        case TokenT.LessThan:
          // `await!`
          return null;
        case TokenT.Exclamation:
          if (!isJavascript) return null;
          cannotFollowName2 = true;
          break;
        case TokenT.Tilde:
        case TokenT.OpenBrace:
        case TokenT.PrivateIdentifier:
        case TokenT.DotDotDot:
        case TokenT.At:
          cannotFollowName2 = true;
          break;
        case TokenT.Of:
          // `for (await of a)`
          cannotFollowName2 = !hasContext(p, DISALLOW_IN);
          break;
        case TokenT.PlusPlus:
        case TokenT.MinusMinus:
          // `await ++a`, not `await++`
          parserParserNext(p);
          cannotFollowName2 = !p.lx.newlineBefore && p.isStartOfExpression();
          break;
        case TokenT.OpenParen:
          // `await () => 1`
          parserParserNext(p);
          cannotFollowName2 = p.lx.token === TokenT.CloseParen && peek(p) === TokenT.EqualsGreaterThan;
          break;
        default:
          cannotFollowName2 = false;
      }
      return cannotFollowName2 && isOnSameLine;
    });
    if (cannotFollowName !== null) return cannotFollowName && !this.isModuleSoFar();
    return !this.isModuleSoFar() && !this.canAwaitBeAName();
  }

  /**
   * At an `await`: true if the expression that starts here parses with `await` as a name, up to a token that can
   * follow an expression.
   */
  canAwaitBeAName(): boolean {
    "use cold";
    const { hasPlainTopLevelAwait: savedFlags, hasAwaitInStatement: savedFlags2, hasAwaitIdentifier: savedFlags3 } = this;
    const canBe = lookAheadParsing(this, p => {
      const all = p.f.diagnostics.all();
      let count = 0;
      for (const item of all) {
        if (item.kind !== DiagnosticKind.Parse) continue;
        count++;
      }
      p.context = (p.context & ~AWAIT) >>> 0;
      p.assignmentExpression();
      takeScannerErrors(p);
      // oxc's lexer scans `</` as a `<` followed by a regular expression.
      let isBeforeOpenRegex = p.lx.token === TokenT.LessThanSlash;
      if (isBeforeOpenRegex) {
        const rest = p.lx.end <= p.lx.src.length ? cut(p.lx.src, p.lx.end) : NOTHING;
        const stop = indexOfAny(rest, letters("/\n\r"));
        isBeforeOpenRegex = (stop !== null ? (stop < rest.length ? rest[stop] : null) : null) !== ch("/");
      }
      const diagnostics = p.f.diagnostics.all();
      let count2 = 0;
      for (const diagnostic of diagnostics) {
        if (diagnostic.kind !== DiagnosticKind.Parse) continue;
        count2++;
      }
      return (
        count2 === count &&
        !isBeforeOpenRegex &&
        (p.lx.newlineBefore || !p.isStartOfExpression() || holdsFor(p.lx.token, token => token === TokenT.In || token === TokenT.Of))
      );
    });
    this.hasPlainTopLevelAwait = savedFlags;
    this.hasAwaitInStatement = savedFlags2;
    this.hasAwaitIdentifier = savedFlags3;
    return canBe;
  }

  /** True if something before the current token has already told oxc that the file is a module. */
  isModuleSoFar(): boolean {
    "use cold";
    let holds: boolean = this.f.hasModuleSyntax || this.hasPlainTopLevelAwait;
    if (!holds) {
      holds = this.f.exprs.all().some(x => {
        return x.kind.kind === ExprKindTag.ImportMeta;
      });
    }
    return holds;
  }

  /** `parseSimpleUnaryExpression` */
  simpleUnaryExpression(): ExprId {
    if (isTooDeep(this)) return EXPR_ID_NONE;
    const { start, token: x } = this.lx;
    let op: UnOp;
    matched: {
      switch (x) {
        case TokenT.Plus:
          op = UnOp.Plus;
          break matched;
        case TokenT.Minus:
          op = UnOp.Minus;
          break matched;
        case TokenT.Tilde:
          op = UnOp.BitNot;
          break matched;
        case TokenT.Exclamation:
          op = UnOp.Not;
          break matched;
        case TokenT.Delete:
          op = UnOp.Delete;
          break matched;
        case TokenT.TypeOf:
          op = UnOp.Typeof;
          break matched;
        case TokenT.Void:
          op = UnOp.Void;
          break matched;
        case TokenT.LessThan:
          if (!this.options.isJsx) return this.typeAssertion();
          if (!this.isEcmascript) return jsxElements(this, true);
          break;
        case TokenT.Await:
          if (this.isAwaitExpression()) {
            if (hasContext(this, TOP_LEVEL) && this.options.isModuleOrScript && this.isAwaitANameToOxc()) return this.updateExpression();
            const hadPlain = this.hasPlainTopLevelAwait;
            this.noteAwait();
            // Outside the await context it's a name, except before a word or a literal.
            if (firstParseIsOff(this) && hasContext(this, TOP_LEVEL) && !this.nextIsWordOrLiteralOnSameLine()) {
              this.hasAwaitIdentifier = true;
              this.hasPlainTopLevelAwait = hadPlain;
            }
            parserParserNext(this);
            const x = hasContext(this, AWAIT) || !this.options.dialect.oxc;
            const operand = x ? this.simpleUnaryExpression() : this.operandOfAwaitOutsideAsync(start);
            this.suspensions = (this.suspensions + 1) >>> 0;
            return this.finishExpr({ kind: ExprKindTag.Await, value: operand }, start);
          }
          break;
      }
      return this.updateExpression();
    }
    parserParserNext(this);
    const operand = this.simpleUnaryExpression();
    if ((op as UnOp) === UnOp.Delete) {
      const exprKind = operand < this.f.exprs.length ? this.f.exprs.room[operand].kind : null;
      if (exprKind !== null && exprKind.kind === ExprKindTag.Ident) {
        // oxc looks through these wrappers.
        this.f.rareSyntax = (this.f.rareSyntax | DELETES_A_NAME) >>> 0;
      } else {
        done3: {
          if (exprKind !== null && exprKind.kind === ExprKindTag.Dot) {
            const at = fileInNamePos_Growable(this.f, operand);
            if (at < this.lx.src.length && this.lx.src[at] === ch("#")) {
              this.f.rareSyntax = (this.f.rareSyntax | DELETES_A_NAME) >>> 0;
              break done3;
            }
          }
          if (
            exprKind !== null &&
            (exprKind.kind === ExprKindTag.As ||
              exprKind.kind === ExprKindTag.AsConst ||
              exprKind.kind === ExprKindTag.Satisfies ||
              exprKind.kind === ExprKindTag.NonNull ||
              exprKind.kind === ExprKindTag.Instantiation)
          )
            this.f.rareSyntax = (this.f.rareSyntax | DELETES_A_NAME) >>> 0;
        }
      }
    }
    return this.finishExpr({ kind: ExprKindTag.Unary, op, operand }, start);
  }

  /** `parseTypeAssertion` */
  typeAssertion(): ExprId {
    const start = this.lx.start;
    expect(this, TokenT.LessThan);
    const token = this.lx.token;
    let ty: TypeNodeId | null;
    if (token === TokenT.Const && this.isAtBareConst()) {
      this.constAssertionType();
      ty = null;
    } else {
      ty = parserTy(this);
    }
    expect(this, TokenT.GreaterThan);
    const expr = this.simpleUnaryExpression();
    const kind: ExprKind = ty !== null ? { kind: ExprKindTag.As, expr, ty } : { kind: ExprKindTag.AsConst, value: expr };
    return this.finishExpr(kind, start);
  }

  /** `parseUpdateExpression` */
  updateExpression(): ExprId {
    const start = this.lx.start;
    // For acorn a JSX element is a primary expression.
    const token = this.lx.token;
    if (token === TokenT.PlusPlus || token === TokenT.MinusMinus) return this.prefixUpdate();
    if (token === TokenT.LessThan && this.options.isJsx && !this.isEcmascript) return jsxElementOrFragment(this);
    const operand = this.leftHandSideExpression();
    return this.restOfUpdate(start, operand);
  }

  /** `parseUpdateExpression`, at a `++` or a `--`. */
  prefixUpdate(): ExprId {
    "use noinline";
    const start = this.lx.start;
    const op = this.lx.token === TokenT.PlusPlus ? UnOp.PreInc : UnOp.PreDec;
    parserParserNext(this);
    // oxc parses a unary expression here, so it accepts `++<T>a`.
    const operand = this.options.dialect.oxc ? this.simpleUnaryExpression() : this.leftHandSideExpression();
    this.noteTarget(operand);
    return this.finishExpr({ kind: ExprKindTag.Unary, op, operand }, start);
  }

  /** What `parseUpdateExpression` does after `parseLeftHandSideExpressionOrHigher`. */
  restOfUpdate(start: u32, operand: ExprId): ExprId {
    "use inline";
    const token = this.lx.token;
    if ((token === TokenT.PlusPlus || token === TokenT.MinusMinus) && !this.lx.newlineBefore) return this.postfixUpdate(start, operand);
    return operand;
  }

  /** Kept out of line because every operand goes through the caller. */
  postfixUpdate(start: u32, operand: ExprId): ExprId {
    "use noinline";
    const op = this.lx.token === TokenT.PlusPlus ? UnOp.PostInc : UnOp.PostDec;
    parserParserNext(this);
    this.noteTarget(operand);
    return this.finishExpr({ kind: ExprKindTag.Unary, op, operand }, start);
  }

  /** `parseDecoratorExpression` */
  decoratorExpression(): ExprId {
    if (this.lx.token === TokenT.Await && hasContext(this, AWAIT) && !this.options.dialect.oxc) return this.awaitAsDecorator();
    // A JSX element can't be a decorator.
    if (this.lx.token === TokenT.LessThan) failUnlessRecovering(this);
    return this.leftHandSideExpression();
  }

  /** `parseDecoratorExpression`, at an `await` that isn't a name. */
  awaitAsDecorator(): ExprId {
    "use cold";
    if (!recovers(this)) {
      reject(this, Rejection.Reported);
      return EXPR_ID_NONE;
    }
    // The top level's await context extends into the decorators of a method's parameters.
    this.hasTopLevelAwait = true;
    const start = this.lx.start;
    const missing = missingExpression(this, 1109);
    parserParserNext(this);
    return this.expressionRest(start, missing, true);
  }

  /** `parseLeftHandSideExpressionOrHigher` */
  leftHandSideExpression(): ExprId {
    const { start, token: x } = this.lx;
    let expression: ExprId;
    if (x === TokenT.Import) {
      expression = this.importExpression();
    } else if (x === TokenT.Super) {
      const expression2 = this.tokenExpr({ kind: ExprKindTag.Super });
      const token = this.lx.token;
      if (token === TokenT.OpenParen || token === TokenT.Dot || token === TokenT.OpenBracket) expression = expression2;
      else expression = this.superWithoutAccess(start, expression2);
    } else {
      expression = this.primaryExpression();
    }
    return this.expressionRest(start, expression, true);
  }

  /** What `parseSuperExpression` does after a `super` that isn't followed by `(`, `.` or `[`. */
  superWithoutAccess(start: u32, obj: ExprId): ExprId {
    "use cold";
    if (!recovers(this)) {
      fail(this);
      return obj;
    }
    if (this.lx.token === TokenT.LessThan && this.hasTypeArgumentsInExpressions) {
      const typeArgumentsOfSuper = this.typeArgumentsOfSuper(start, obj);
      if (typeArgumentsOfSuper[1]) {
        const withTypeArguments = typeArgumentsOfSuper[0];
        return withTypeArguments;
      }
      const withTypeArguments = typeArgumentsOfSuper[0];
      obj = withTypeArguments;
    }
    errorAtToken(this, 1034, []);
    const name = this.rightSideOfDot();
    return this.finishDot([obj, Chain.No], name, start);
  }

  /**
   * `parseSuperExpression`, at the `<` after `obj`. Returns `super` with its type arguments, and true if an argument
   * list or a member access follows them.
   */
  typeArgumentsOfSuper(start: u32, obj: ExprId): [ExprId, boolean] {
    "use cold";
    const afterSuper = this.lx.fullStart;
    const lessThan = this.lx.start;
    const checkpoint = pinned(parserCheckpoint(this));
    const reported = this.f.diagnostics.length;
    const typeArgs = this.tryTypeArgumentsInExpression(true);
    if (typeArgs === null) return [obj, false];
    error(this, 2754, [afterSuper, this.lx.fullStart], []);
    const token = this.lx.token;
    if (token === TokenT.NoSubstitutionTemplate || token === TokenT.TemplateHead) {
      // `isTemplateStartOfTaggedTemplate`: the type arguments aren't stored in any node.
      const template = this.lx.start;
      const errors = pinned(this.f.diagnostics.splitOff(reported));
      errors.retain(it => it.kind === DiagnosticKind.Parse);
      rollback(this, checkpoint);
      while (this.lx.start < template && this.lx.token !== TokenT.Eof) parserParserNext(this);
      // A token inside the type arguments was scanned differently this time.
      if (this.lx.start !== template) reject(this, Rejection.Unsupported);
      // `errors` already has whatever the scanner just reported again.
      this.lx.errors.length = 0;
      this.f.diagnostics.add(errors.all());
      return [obj, false];
    }
    if (token === TokenT.OpenParen) return [this.withCall(start, obj, typeArgs, Chain.No), true];
    const kind: ExprKind = { kind: ExprKindTag.Instantiation, expr: obj, typeArgs: fileInStoreList(this.f, typeArgs) };
    const instantiation = this.finishExpr(kind, start);
    const t = token as TokenT;
    if (t === TokenT.Dot) {
      const access = this.accessToInstantiation(start, instantiation, lessThan, true);
      return [access[0], true];
    }
    if (t === TokenT.OpenBracket) return [instantiation, true];
    return [instantiation, false];
  }

  /** `import(..)`, `import.meta` */
  importExpression(): ExprId {
    const start = this.lx.start;
    // `nextTokenIsOpenParenOrLessThan`, `nextTokenIsDot`: otherwise `parsePrimaryExpression`.
    if (recovers(this)) {
      const peek2 = peek(this);
      if (!(peek2 === TokenT.OpenParen || peek2 === TokenT.LessThan || peek2 === TokenT.Dot)) {
        if (this.options.dialect.oxc) {
          parserParserNext(this);
          importWithoutCallLikeOxc(this, start);
          return this.addExpr({ kind: ExprKindTag.Missing }, start, start);
        }
        return missingExpression(this, 1109);
      }
    }
    parserParserNext(this);
    let isDeferred: boolean = false;
    if (this.lx.token === TokenT.Dot) {
      parserParserNext(this);
      const nameAfterImportAndDot = this.nameAfterImportAndDot();
      if (isText(nameAfterImportAndDot, "meta") && (this.lx.token as TokenT) === TokenT.Identifier) {
        parserParserNext(this);
        this.f.rareSyntax = (this.f.rareSyntax | IMPORT_META) >>> 0;
        // For Babel and oxc, `source` is a phase too. It's stored like `defer`, and the source text
        // distinguishes them.
        return this.finishExpr({ kind: ExprKindTag.ImportMeta }, start);
      }
      if (!(isText(nameAfterImportAndDot, "defer") && peek(this) === TokenT.OpenParen)) {
        if (!(isText(nameAfterImportAndDot, "defer") && recovers(this) && this.isCallee(true))) {
          if (!(isText(nameAfterImportAndDot, "source") && (this.options.dialect.babel || this.options.dialect.oxc)))
            return this.unknownImportMetaProperty(start);
        }
      }
      // `parseIdentifierName`
      nextAfterName(this);
      isDeferred = true;
      // `IsImportCall` doesn't look at the `?.`.
      if (recovers(this)) eat(this, TokenT.QuestionDot);
    }
    if (this.lx.token === TokenT.OpenParen) return this.importCall(start, isDeferred)[0];
    return this.importWithoutArguments(start, isDeferred);
  }

  /**
   * Returns `meta`, `defer` or `source`, or an empty slice. TypeScript's parser recognizes these names even when
   * they contain an escape. acorn and Babel treat an escaped one as a different name, which is reported with its
   * decoded spelling.
   */
  nameAfterImportAndDot(): Bytes {
    const name = this.lx.hasEscape && !this.isEcmascript ? this.lx.textOf(this.lx.atom) : this.lx.text();
    let found: Bytes | null = null;
    for (const item of [letters("meta"), letters("defer"), letters("source")] as const) {
      if (isSame(item, name)) {
        found = item;
        break;
      }
    }
    return found ?? NOTHING;
  }

  /**
   * `parseCallExpressionRest`: true if the expression that ends here is called, that is, a `(` follows, optionally
   * after `?.` and type arguments. With `isAtLastToken`, the expression ends with the current token instead of
   * before it.
   */
  isCallee(isAtLastToken: boolean): boolean {
    "use cold";
    return lookAheadParsing(this, p => {
      if (isAtLastToken) parserParserNext(p);
      eat(p, TokenT.QuestionDot);
      const token = p.lx.token;
      if (
        (token === TokenT.LessThan || token === TokenT.LessThanLessThan) &&
        (!p.hasTypeArgumentsInExpressions || p.tryTypeArgumentsInExpression(true) === null)
      )
        return false;
      return p.lx.token === TokenT.OpenParen;
    });
  }

  /** At the `(` of an `import(..)` that starts at `start`. Returns the call and its arguments. */
  importCall(start: u32, isDeferred: boolean): [ExprId, IdList<ExprId>] {
    parserParserNext(this);
    const saved = enterContext(this, 0, DISALLOW_IN | DECORATOR);
    const base = this.s.ids.length;
    const parens = this.f.parens.length;
    // `checkGrammarImportCallExpression` reports a spread, and any number of arguments but one or two.
    const lists = enterList(this, ListKind.ArgumentExpressions);
    while (isInList(this, TokenT.CloseParen) && isAtElement(this, ListKind.ArgumentExpressions)) {
      const element = this.lx.fullStart;
      const argument = this.lx.token === TokenT.DotDotDot ? this.spreadElement() : this.assignmentExpression();
      this.s.ids.push(argument);
      // `IsStringLiteralLike`: `("m")` is a `ParenthesizedExpression`.
      if (this.s.ids.length === base + 1 && this.f.parens.length === parens) this.callSpecifier(argument, SpecifierKind.ImportCall);
      if (!eat(this, TokenT.Comma) && !continuesWithoutComma(this, ListKind.ArgumentExpressions, element)) break;
    }
    leaveList(this, lists);
    this.context = saved;
    const close = this.closeOfArgumentList();
    if (this.s.ids.length === base) {
      const missing = this.addExpr({ kind: ExprKindTag.Missing }, close, close);
      this.s.ids.push(missing);
    }
    const args = takeIds<GENERAL, COMMENTS, ExprId>(this, base);
    if (this.options.dialect.oxc) importCall(this.f, this.lx.src, start, args, close);
    if (isDeferred && !args.isEmpty()) {
      const specifier = fileInIdAt2(this.f, args, 0);
      this.f.deferredImportCalls.push([specifier, close]);
    }
    return [this.finishExpr({ kind: ExprKindTag.ImportCall, args }, start), args];
  }

  /**
   * `parseCallExpressionRest`, after an `import` that isn't followed by `(`. The keyword is stored as a missing
   * expression.
   */
  importWithoutArguments(start: u32, isDeferred: boolean): ExprId {
    "use cold";
    if (!recovers(this) || this.lx.token !== TokenT.LessThan) {
      fail(this);
      return EXPR_ID_NONE;
    }
    if (!isDeferred) importWithoutCallLikeOxc(this, start);
    const reported = this.f.diagnostics.length;
    const lessThan = this.lx.start;
    const typeArgs = this.hasTypeArgumentsInExpressions ? this.tryTypeArgumentsInExpression(true) : null;
    if (typeArgs === null) return this.addExpr({ kind: ExprKindTag.Missing }, start, start);
    if ((this.lx.token as TokenT) === TokenT.OpenParen) {
      // `checkImportCallExpression` doesn't look at the type arguments.
      let index: usize = 0;
      this.f.diagnostics.retain(it => {
        index++;
        return index <= reported || it.kind === DiagnosticKind.Parse;
      });
      const [call, args]: [ExprId, IdList<ExprId>] = this.importCall(start, isDeferred);
      if (!args.isEmpty()) {
        const specifier = fileInIdAt2(this.f, args, 0);
        this.f.importCallTypeArgs.push([specifier, typeArgs]);
      }
      return call;
    }
    const keyword = this.addExpr({ kind: ExprKindTag.Missing }, start, start);
    const token = this.lx.token as TokenT;
    if (token === TokenT.NoSubstitutionTemplate || token === TokenT.TemplateHead)
      return this.taggedTemplate(start, keyword, typeArgs, false);
    // `checkGrammarExpressionWithTypeArguments`
    flagEarlyError(this, 1326, [start, this.lx.fullStart], []);
    const kind: ExprKind = { kind: ExprKindTag.Instantiation, expr: keyword, typeArgs: fileInStoreList(this.f, typeArgs) };
    const instantiation = this.finishExpr(kind, start);
    const token2 = this.lx.token as TokenT;
    if (token2 === TokenT.Dot) return this.accessToInstantiation(start, instantiation, lessThan, true)[0];
    if (token2 === TokenT.QuestionDot) {
      // The chain would continue in `expressionRest`.
      reject(this, Rejection.Unsupported);
      return instantiation;
    }
    return instantiation;
  }

  /**
   * At the `x` of an `import.x` that starts at `start`. It's stored as a property access on a missing expression.
   * Reports the errors of `checkGrammarMetaProperty` and `checkGrammarImportCallExpression`.
   */
  unknownImportMetaProperty(start: u32): ExprId {
    "use cold";
    // `tokenIsIdentifierOrKeyword` is true for a private name.
    if (!tIsIdentifierOrKeyword(this.lx.token)) {
      const name = missingIdentifier(this, 0, 0);
      const obj = this.addExpr({ kind: ExprKindTag.Missing }, start, start);
      return this.finishDot([obj, Chain.No], name, start);
    }
    if (this.lx.token === TokenT.PrivateIdentifier && !recovers(this)) reject(this, Rejection.Unsupported);
    const isPrivate = this.lx.token === TokenT.PrivateIdentifier;
    const { atom: name, start: at, end: at2 } = this.lx;
    const word = this.lx.hasEscape ? pinned(Buf.of(this.lx.textOf(name))) : pinned(Buf.of(this.lx.text()));
    const word2 = word.bytes();
    // `parseIdentifierName`
    nextAfterName(this);
    // This looks past type arguments and a `?.` to find the call.
    const token = this.lx.token;
    let isCallee: boolean;
    switch (token) {
      case TokenT.OpenParen:
        isCallee = true;
        break;
      case TokenT.LessThan:
      case TokenT.LessThanLessThan:
      case TokenT.QuestionDot:
        if (recovers(this)) {
          isCallee = this.isCallee(false);
          break;
        }
        reject(this, Rejection.Unsupported);
        isCallee = false;
        break;
      default:
        isCallee = false;
    }
    if (isText(word2, "defer") && !isCallee) flagEarlyError(this, 1005, [at2, DIAGNOSTIC_NO_LENGTH], [letters("(")]);
    else if (isCallee) flagEarlyError(this, 18061, [at, at2], [word2]);
    else flagEarlyError(this, 17012, [at, at2], [word2, letters("import"), letters("meta")]);
    const obj = this.addExpr({ kind: ExprKindTag.Missing }, start, start);
    // `parseIdentifierName` turns a private name into an `Identifier`, and nothing else is reported about it.
    const name2: [SemaAtom, u32] = isPrivate ? [empty, start] : [name, at];
    const kind = fileInDot(this.f, [obj, Chain.No], name2, at2);
    return this.addExpr(kind, start, at2);
  }

  /**
   * `collectDynamicImportOrRequireOrJsDocImportCalls`: `argument` is the argument of `import()`
   * or `require()`.
   */
  callSpecifier(argument: ExprId, kind: SpecifierKind): void {
    if (argument >= this.f.exprs.length) return;
    const literal = this.f.exprs.room[argument].kind;
    const pos = this.f.exprs.room[argument].pos;
    let spec: SemaAtom;
    if (literal.kind === ExprKindTag.String) {
      spec = literal.value;
    } else {
      if (literal.kind === ExprKindTag.Template && literal.exprs.isEmpty()) {
        const exprs = literal.exprs;
        spec = fileInIdAt2(this.f, fileInTemplateTexts(this.f, exprs), 0);
      } else {
        return;
      }
    }
    this.f.specifierUses.push(new SpecifierUse(spec, pos, kind, ResolutionMode.None));
  }

  /** `parseRightSideOfDot`: parses the name after a `.` or `?.`. The name is the current token. */
  rightSideOfDot(): [SemaAtom, u32] {
    const token = this.lx.token;
    if (tIsIdentifierOrKeyword(token)) {
      // "a name on the next line that is followed by a word on its line belongs to the next
      // statement"
      if (this.lx.newlineBefore && !this.isEcmascript && this.isFollowedByWordOnSameLine()) {
        if (recovers(this)) {
          const afterDot = this.lx.fullStart;
          error(this, 1003, [afterDot, DIAGNOSTIC_NO_LENGTH], []);
          return [empty, afterDot];
        }
        reject(this, Rejection.Reported);
      }
    } else {
      // `createMissingIdentifier`
      const afterDot = this.lx.fullStart;
      return [missingIdentifier(this, 0, 0)[0], afterDot];
    }
    if (token === TokenT.Await) this.noteAwaitAsAName();
    const { atom: name, start: name2 } = this.lx;
    nextAfterName(this);
    return [name, name2];
  }

  /** `nextTokenIsIdentifierOrKeywordOnSameLine` */
  isFollowedByWordOnSameLine(): boolean {
    "use cold";
    return lookAhead<GENERAL, COMMENTS, boolean>(this, p => {
      parserParserNext(p);
      return tIsIdentifierOrKeyword(p.lx.token) && !p.lx.newlineBefore;
    });
  }

  /** `parseMemberExpressionRest` and, with `allowsCalls`, `parseCallExpressionRest`. */
  expressionRest(start: u32, expression: ExprId, allowsCalls: boolean): ExprId {
    "use inline";
    if (!tCanFollowMemberExpression(this.lx.token)) return expression;
    return this.expressionRestSlow(start, expression, allowsCalls);
  }

  expressionRestSlow(start: u32, expression: ExprId, allowsCalls: boolean): ExprId {
    let chain = Chain.No;
    // `expression`, if it's a `NonNull` with nothing after it yet.
    let nonNull: ExprId = EXPR_ID_NONE;
    for (;;) {
      const token = this.lx.token;
      matched: {
        switch (token) {
          case TokenT.Dot: {
            parserParserNext(this);
            if (chain !== Chain.No && this.lx.token === TokenT.PrivateIdentifier) this.privateNameInOptionalChain();
            const name = this.rightSideOfDot();
            expression = this.finishDot([expression, chain], name, start);
            break matched;
          }
          case TokenT.OpenParen:
            if (allowsCalls) {
              expression = this.withCall(start, expression, EMPTY_ID_LIST, chain);
              break matched;
            }
            break;
          case TokenT.OpenBracket:
            if (hasContext(this, DECORATOR)) return expression;
            expression = this.elementAccess(start, expression, chain);
            break matched;
          case TokenT.Exclamation:
            if (!this.lx.newlineBefore) {
              // `a! /* comment */ !`: the comment is after the node as it is now.
              beforeNodeGrows(this);
              parserParserNext(this);
              const end = this.lx.fullStart;
              if (this.options.isJavascript) jsError(this, [start, end], 8013, NOTHING);
              if (nonNull === expression) {
                const inner = this.f.exprs.room[expression].end;
                this.f.exprs.room[expression] = this.f.exprs.room[expression].withEnd(end);
                this.f.nonNullEnds.push([expression, inner]);
              } else {
                expression = this.addExpr({ kind: ExprKindTag.NonNull, value: expression }, start, end);
                nonNull = expression;
              }
              continue;
            }
            break;
          case TokenT.QuestionDot: {
            // `parseNewExpressionOrNewDotTarget` reports `new a?.b()`.
            if (!allowsCalls) return expression;
            parserParserNext(this);
            const token = this.lx.token;
            matched2: {
              switch (token) {
                case TokenT.OpenParen:
                  expression = this.withCall(start, expression, EMPTY_ID_LIST, Chain.Start);
                  break matched2;
                case TokenT.OpenBracket:
                  expression = this.elementAccess(start, expression, Chain.Start);
                  break matched2;
                case TokenT.LessThan:
                case TokenT.LessThanLessThan: {
                  // `parseTypeArgumentsInExpression` finds none in JavaScript.
                  const typeArgs = this.hasTypeArgumentsInExpressions ? this.tryTypeArgumentsInExpression(true) : null;
                  if (typeArgs === null) return this.missingNameAfterQuestionDot(start, expression);
                  if (typeArgs.isEmpty()) this.countEmptyTypeArgumentsAsEarlyError();
                  expression =
                    this.lx.token === TokenT.OpenParen
                      ? this.withCall(start, expression, typeArgs, Chain.Start)
                      : this.optionalCallWithoutOpenParen(start, expression, typeArgs);
                  break matched2;
                }
                case TokenT.NoSubstitutionTemplate:
                case TokenT.TemplateHead:
                  expression = this.taggedTemplate(start, expression, EMPTY_ID_LIST, true);
                  break matched2;
              }
              if (!tIsIdentifierOrKeyword(token)) return this.missingNameAfterQuestionDot(start, expression);
              if (this.lx.token === TokenT.PrivateIdentifier) this.privateNameInOptionalChain();
              const name = this.rightSideOfDot();
              expression = this.finishDot([expression, Chain.Start], name, start);
            }
            chain = Chain.Continue;
            break matched;
          }
          case TokenT.NoSubstitutionTemplate:
          case TokenT.TemplateHead: {
            // oxc treats `a?.b!` as still in the chain.
            const isInChain = chain !== Chain.No && (nonNull !== expression || this.isTypescriptForOxc);
            expression = this.taggedTemplate(start, expression, EMPTY_ID_LIST, isInChain);
            break matched;
          }
          case TokenT.LessThan:
          case TokenT.LessThanLessThan:
            if (this.hasTypeArgumentsInExpressions) {
              const lessThan = this.lx.start;
              const typeArgs = this.tryTypeArgumentsInExpression(allowsCalls);
              if (typeArgs === null) return expression;
              const token = this.lx.token;
              let exprId: ExprId;
              if (token === TokenT.OpenParen && allowsCalls) {
                exprId = this.withCall(start, expression, typeArgs, chain);
              } else if (token === TokenT.NoSubstitutionTemplate || token === TokenT.TemplateHead) {
                const isInChain = chain !== Chain.No && (nonNull !== expression || this.isTypescriptForOxc);
                exprId = this.taggedTemplate(start, expression, typeArgs, isInChain);
              } else {
                const kind: ExprKind = {
                  kind: ExprKindTag.Instantiation,
                  expr: expression,
                  typeArgs: fileInStoreList(this.f, typeArgs),
                };
                let instantiation: ExprId = this.finishExpr(kind, start);
                // `tryReparseOptionalChain`: it isn't part of a chain.
                if (!isFlow(this)) chain = Chain.No as Chain;
                const token = this.lx.token;
                if (token === TokenT.Dot || token === TokenT.QuestionDot) {
                  const [lhs, lhs2]: [ExprId, Chain] = this.accessToInstantiation(start, instantiation, lessThan, allowsCalls);
                  instantiation = lhs;
                  chain = lhs2;
                }
                exprId = instantiation;
              }
              expression = exprId;
              break matched;
            }
            break;
          case TokenT.OpenBrace:
            if (allowsCalls && isFlow(this)) {
              const withBraces = flowBracesAfterExpression(this, start, expression);
              if (withBraces !== null) expression = withBraces;
              else return expression;
              break matched;
            }
            break;
        }
        return expression;
      }
      nonNull = EXPR_ID_NONE;
    }
  }

  /**
   * `parsePropertyAccessExpressionRest`, at the `.` or `?.` after `obj`, which is `a<b>`. Returns the access and the
   * chain state that continues after it, or `obj` if this is a `?.` that isn't followed by a name.
   */
  accessToInstantiation(start: u32, obj: ExprId, lessThan: u32, allowsChain: boolean): [ExprId, Chain] {
    "use cold";
    if (!recovers(this)) {
      reject(this, Rejection.Reported);
      return [obj, Chain.No];
    }
    const isOptional = this.lx.token === TokenT.QuestionDot;
    // `isStartOfOptionalPropertyOrElementAccessChain`
    if (isOptional && !(allowsChain && tIsIdentifierOrKeyword(peek(this)))) return [obj, Chain.No];
    const greaterThanEnd = this.lx.fullStart;
    parserParserNext(this);
    if (isOptional && this.lx.token === TokenT.PrivateIdentifier) this.privateNameInOptionalChain();
    const name = this.rightSideOfDot();
    // `checkImplementedLikeOxc` already reported oxc's error.
    if (!this.isInImplementsForOxc) error(this, 1477, [lessThan, greaterThanEnd], []);
    let chain: Chain;
    let chainAfter: Chain;
    if (isOptional) {
      chain = Chain.Start;
      chainAfter = Chain.Continue;
    } else {
      chain = Chain.No;
      chainAfter = Chain.No;
    }
    return [this.finishDot([obj, chain], name, start), chainAfter];
  }

  /** The end of `parseCallExpressionRest`, after a `?.` with nothing valid after it. */
  missingNameAfterQuestionDot(start: u32, obj: ExprId): ExprId {
    "use cold";
    errorAtToken(this, 1003, []);
    const name = empty;
    const name2 = this.lx.fullStart;
    return this.finishDot([obj, Chain.Start], [name, name2], start);
  }

  /** `parseCallExpressionRest`, after `callee?.<T>` at a token that isn't `(`. */
  optionalCallWithoutOpenParen(start: u32, callee: ExprId, typeArgs: IdList<TypeNodeId>): ExprId {
    "use cold";
    if (!recovers(this)) {
      reject(this, Rejection.Reported);
      return callee;
    }
    const token = this.lx.token;
    if (token === TokenT.NoSubstitutionTemplate || token === TokenT.TemplateHead) return this.taggedTemplate(start, callee, typeArgs, true);
    expected(this, TokenT.OpenParen);
    const [args, closePos]: [IdList<ExprId>, u32] = this.restOfArgumentList();
    const typeArgs2 = fileInStoreList(this.f, typeArgs);
    const call = fileInAddCall(this.f, new Call(callee, args, typeArgs2, closePos, Chain.Start, /* isPure */ false));
    return this.finishExpr({ kind: ExprKindTag.Call, value: call }, start);
  }

  /** At the `#b` of `a?.#b` or `a?.b.#c`, which TypeScript's parser reports as an error. */
  privateNameInOptionalChain(): void {
    "use cold";
    if (this.isEcmascript) {
      flag(this, DiagnosticKind.Grammar, 18030, [this.lx.start, this.lx.end], []);
      return;
    }
    errorAndContinue(this, 18030, [this.lx.start, this.lx.end]);
  }

  /** `parseElementAccessExpressionRest`, at the `[`. */
  elementAccess(start: u32, obj: ExprId, chain: Chain): ExprId {
    parserParserNext(this);
    const token = this.lx.token;
    let index: ExprId;
    if (token === TokenT.CloseBracket) {
      error(this, 1011, [this.lx.fullStart, DIAGNOSTIC_NO_LENGTH], []);
      // `createMissingIdentifier`
      index = this.addExpr({ kind: ExprKindTag.Missing }, this.lx.fullStart, this.lx.fullStart);
    } else {
      index = this.expressionAllowingIn();
    }
    expect(this, TokenT.CloseBracket);
    const name = this.nameInBrackets(index);
    if (name === null) return this.finishExpr({ kind: ExprKindTag.Index, obj, index, chain }, start);
    const kind = fileInDotInBrackets(this.f, [obj, chain], name);
    const dot = this.finishExpr(kind, start);
    fileInAddFlags(this.f, dot, EXPR_FLAGS_BRACKET_ACCESS);
    return dot;
  }

  /**
   * In a build `a["b"]` is `a.b`: the name and where its literal starts, for a literal that holds what can stand behind
   * a dot. `FileIn::writtenKind` finds the literal in front of the access.
   */
  nameInBrackets(index: ExprId): [SemaAtom, u32] | null {
    const isLast = index + 1 === this.f.exprs.length;
    const isInParentheses = (fileInExprFlags_Growable(this.f, index) & EXPR_FLAGS_PARENTHESIZED) !== 0;
    if (!this.options.compiles || !isLast || isInParentheses) return null;
    const memberKey = fileInIndexMemberKey_Growable(this.f, index);
    if (memberKey.kind !== MemberKeyKind.Name) return null;
    const name = memberKey.value;
    const literal = this.f.exprs.room[index];
    const from = literal.pos + 1;
    const to = literal.end - 1;
    if (!(from <= to && to <= this.lx.src.length)) return null;
    const text = cut(this.lx.src, from, to);
    return isIdentifierText(text) ? [name, literal.pos] : null;
  }

  /** `parseArgumentList`, at the `(`. Returns the arguments and the position of the `)`. */
  argumentList(): [IdList<ExprId>, u32] {
    "use inline";
    parserParserNext(this);
    return this.restOfArgumentList();
  }

  /** `parseArgumentList`, after the `(`. */
  restOfArgumentList(): [IdList<ExprId>, u32] {
    const saved = enterContext(this, 0, DISALLOW_IN | DECORATOR);
    const base = this.s.ids.length;
    const lists = enterList(this, ListKind.ArgumentExpressions);
    while (isInList(this, TokenT.CloseParen) && isAtElement(this, ListKind.ArgumentExpressions)) {
      const element = this.lx.fullStart;
      const argument = this.lx.token === TokenT.DotDotDot ? this.spreadElement() : this.assignmentExpression();
      this.s.ids.push(argument);
      if (!eat(this, TokenT.Comma) && !continuesWithoutComma(this, ListKind.ArgumentExpressions, element)) break;
    }
    leaveList(this, lists);
    this.context = saved;
    const close = this.closeOfArgumentList();
    return [takeIds<GENERAL, COMMENTS, ExprId>(this, base), close];
  }

  /**
   * The end of `parseArgumentList`. Returns the position of the `)`, or of the previous token's last character if
   * the `)` is missing.
   */
  closeOfArgumentList(): u32 {
    "use inline";
    const close = this.lx.start;
    if (expect(this, TokenT.CloseParen)) return close;
    return Math.max(this.lx.fullStart - 1, 0);
  }

  /** `parseSpreadElement` */
  spreadElement(): ExprId {
    const start = this.lx.start;
    parserParserNext(this);
    const operand = this.assignmentExpression();
    return this.finishExpr({ kind: ExprKindTag.Spread, value: operand }, start);
  }

  withCall(start: u32, callee: ExprId, typeArgs: IdList<TypeNodeId>, chain: Chain): ExprId {
    // `IsRequireCall`
    const holds =
      this.options.isJavascript &&
      isSomeAnd(
        callee < this.f.exprs.length ? this.f.exprs.room[callee] : null,
        expr => expr.kind.kind === ExprKindTag.Ident && expr.kind.value === require,
      );
    const isRequire = holds && !this.isParenthesized(callee);
    const [args, closePos]: [IdList<ExprId>, u32] = this.argumentList();
    if (isRequire && args.len === 1) {
      const argument = fileInIdAt2(this.f, args, 0);
      if (!this.isParenthesized(argument)) this.callSpecifier(argument, SpecifierKind.RequireCall);
    }
    const typeArgs2 = typeArgs.isEmpty() ? 0xffffffff : fileInStoreList(this.f, typeArgs);
    const call = fileInAddCall(this.f, new Call(callee, args, typeArgs2, closePos, chain, /* isPure */ false));
    return this.finishExpr({ kind: ExprKindTag.Call, value: call }, start);
  }

  /** `parseTypeArgumentsInExpression`, in a `tryParse`. `allowsCalls` is false in the callee of `new`. */
  tryTypeArgumentsInExpression(allowsCalls: boolean): IdList<TypeNodeId> | null {
    if (isFlow(this)) return flowTypeArgumentsInExpression(this, !allowsCalls);
    const lessThan = this.lx.start;
    // When a `<` doesn't start type arguments, what follows it is reparsed as an expression, including every `<` in
    // it. So an attempt that got far before it failed is cached and not retried. Otherwise each level of
    // `a < ({b = a < ({b = ..` takes twice as long as the level inside it.
    const at = this.context;
    if (this.notTypeArguments.length !== 0) {
      // Outside a speculation the parser never goes back, so earlier positions can be dropped.
      if (this.speculations === 0) {
        const read = partitionPoint(this.notTypeArguments.room, 0, this.notTypeArguments.length, it => it[0] < lessThan);
        this.notTypeArguments.cut(0, read);
      }
      if (
        !(
          searchBy(this.notTypeArguments.all(), ([x2, x3]) => {
            return orderOf(x2, lessThan) || orderOf(x3, at);
          }) instanceof ThrownUsize
        )
      ) {
        return null;
      }
    }
    let end: u32 = lessThan;
    const typeArguments = tryParse<GENERAL, COMMENTS, IdList<TypeNodeId>>(this, p => {
      const typeArguments2 = p.typeArgumentsInExpression(lessThan);
      end = p.lx.start;
      return typeArguments2;
    });
    const wasAbandonedAt = this.wasAbandonedAt;
    if (wasAbandonedAt !== null) {
      const failedAt = wasAbandonedAt[1];
      end = failedAt;
    }
    if (typeArguments === null && !hasFailed(this) && Math.max(end - lessThan, 0) > 64) {
      const insertAt = partitionPoint(this.notTypeArguments.room, 0, this.notTypeArguments.length, ([x, x2]) => {
        return (orderOf(x, lessThan) || orderOf(x2, at)) < 0;
      });
      this.notTypeArguments.insert(insertAt, [lessThan, at]);
    }
    if (typeArguments === null) this.rejectTypeArgumentsWithAnError(lessThan);
    return typeArguments;
  }

  /** `parseTypeArgumentsInExpression`, at the `<` at `lessThan`. */
  typeArgumentsInExpression(lessThan: u32): IdList<TypeNodeId> | null {
    // `ReScanLessThanToken`
    if (this.lx.token === TokenT.LessThanLessThan) {
      this.lx.token = TokenT.LessThan;
      this.lx.end = (this.lx.start + 1) >>> 0;
    }
    parserParserNext(this);
    const base = this.s.ids.length;
    const argumentList = typeArgumentList(this, lessThan);
    if (argumentList !== null) {
      const [at, code] = argumentList;
      flag(this, DiagnosticKind.Grammar, code, at, []);
    }
    // The scanner never merges a `>` with what follows it.
    if (this.lx.token !== TokenT.GreaterThan) return null;
    // `ReScanGreaterThanToken`: `>=`, `>>` and so on don't end the list.
    this.lx.rescanGreaterThan();
    if (this.lx.token !== TokenT.GreaterThan) return null;
    parserParserNext(this);
    // `canFollowTypeArgumentsInExpression`
    const token = this.lx.token as TokenT;
    let follows: boolean;
    switch (token) {
      case TokenT.OpenParen:
      case TokenT.NoSubstitutionTemplate:
      case TokenT.TemplateHead:
        follows = true;
        break;
      case TokenT.LessThan:
      case TokenT.GreaterThan:
      case TokenT.Plus:
      case TokenT.Minus:
        follows = false;
        break;
      default:
        follows = this.lx.newlineBefore || this.isBinaryOperator() || !this.isStartOfExpression();
    }
    return follows ? takeIds<GENERAL, COMMENTS, TypeNodeId>(this, base) : null;
  }

  /** Call after a failed attempt to parse type arguments at the `<` at `lessThan`. */
  rejectTypeArgumentsWithAnError(lessThan: usize): void {
    "use inline";
    const failed = this.wasAbandonedAt;
    if (failed !== null && canBeTypeArgumentsWithAnError(this.lx.src, lessThan, failed)) reject(this, Rejection.Reported);
  }

  /** `parsePrimaryExpression`. What nests is kept out of line, so this has no frame while it's parsed. */
  primaryExpression(): ExprId {
    switch (this.lx.token) {
      case TokenT.Identifier: {
        const name = this.lx.atom;
        noteIdentifier(this, name, this.lx.start);
        return this.tokenExpr({ kind: ExprKindTag.Ident, value: name });
      }
      case TokenT.String:
        return this.tokenExpr({ kind: ExprKindTag.String, value: this.lx.atom });
      case TokenT.This:
        return this.tokenExpr({ kind: ExprKindTag.This });
      case TokenT.OpenParen:
        return this.parenthesizedExpression();
      case TokenT.Number: {
        const number = fileInNumber(this.f, this.lx.number);
        return this.tokenExpr({ kind: ExprKindTag.Number, value: number });
      }
      case TokenT.OpenBrace:
        return this.objectLiteral();
      case TokenT.OpenBracket:
        return this.arrayLiteral();
      case TokenT.True:
        return this.tokenExpr({ kind: ExprKindTag.True });
      case TokenT.False:
        return this.tokenExpr({ kind: ExprKindTag.False });
      case TokenT.Null:
        return this.tokenExpr({ kind: ExprKindTag.Null });
      case TokenT.New:
        return this.newExpression();
      case TokenT.Function:
        return functionExpression(this);
      case TokenT.Async:
        if (this.nextIsFunctionOnSameLine()) return functionExpression(this);
        break;
      case TokenT.NoSubstitutionTemplate:
      case TokenT.TemplateHead:
        return this.templateExpression();
      case TokenT.Class:
        return classExpression(this);
      case TokenT.At:
        return decoratedExpression(this);
      case TokenT.Slash:
      case TokenT.SlashEquals: {
        this.lx.rescanSlash();
        const kind = regexKind(this);
        return this.tokenExpr(kind);
      }
      case TokenT.BigInt:
        return this.tokenExpr({ kind: ExprKindTag.BigInt, value: this.lx.atom });
      case TokenT.PrivateIdentifier:
        this.f.rareSyntax = (this.f.rareSyntax | ODD_PRIVATE_NAME) >>> 0;
        if (this.isEcmascript && this.privateNameBeforeIn !== this.lx.start) fail(this);
        // Only reached after `new`.
        return this.tokenExpr({ kind: ExprKindTag.PrivateIdentifier, value: this.lx.atom });
      case TokenT.Super:
        return this.tokenExpr({ kind: ExprKindTag.Super });
      case TokenT.LessThan:
        if (this.isEcmascript) return jsxElementOrFragment(this);
        break;
      case TokenT.Import:
        if (this.isEcmascript || this.options.dialect.oxc) return this.importExpression();
        break;
    }
    if (isIdentifier(this)) {
      if ((this.lx.token as TokenT) === TokenT.Await) this.noteAwaitAsAName();
      takeAsName(this);
      const name = this.lx.atom;
      noteIdentifier(this, name, this.lx.start);
      return this.tokenExpr({ kind: ExprKindTag.Ident, value: name });
    }
    return missingExpression(this, 1109);
  }

  /** `nextTokenIsFunctionKeywordOnSameLine` */
  nextIsFunctionOnSameLine(): boolean {
    return lookAhead<GENERAL, COMMENTS, boolean>(this, p => {
      parserParserNext(p);
      return p.lx.token === TokenT.Function && !p.lx.newlineBefore;
    });
  }

  /** `parseParenthesizedExpression` */
  parenthesizedExpression(): ExprId {
    "use noinline";
    const open = this.lx.start;
    parserParserNext(this);
    const saved = enterContext(this, 0, DISALLOW_IN);
    const expression = this.expressionMaybeInParentheses(true);
    this.context = saved;
    if (this.lx.token !== TokenT.CloseParen) return this.unclosedParenthesizedExpression(open, expression);
    parserParserNext(this);
    const end = this.lx.fullStart;
    const expression2 = readsJsdoc(this) ? parenthesizedJsdoc(this, open, expression) : expression;
    this.f.parens.push([expression2, open, end]);
    noteParentheses(this, expression2);
    return expression2;
  }

  /** Handles a missing `)` after `expression`, which follows the `(` at `open`. */
  unclosedParenthesizedExpression(open: u32, expression: ExprId): ExprId {
    "use cold";
    if (this.lx.token === TokenT.Colon && isFlow(this)) return flowTypeCast(this, open, expression);
    expected(this, TokenT.CloseParen);
    if (recovers(this)) {
      const expression2 = readsJsdoc(this) ? parenthesizedJsdoc(this, open, expression) : expression;
      this.f.parens.push([expression2, open, this.lx.fullStart]);
      noteParentheses(this, expression2);
      return expression2;
    }
    return expression;
  }

  /** `parseArrayLiteralExpression` */
  arrayLiteral(): ExprId {
    "use noinline";
    const start = this.lx.start;
    parserParserNext(this);
    const cleared = (disallowInIfClearedByBrackets(this) | DECORATOR) >>> 0;
    const saved = enterContext(this, 0, cleared);
    const base = this.s.ids.length;
    const lists = enterList(this, ListKind.ArrayLiteralMembers);
    while (isInList(this, TokenT.CloseBracket) && isAtElement(this, ListKind.ArrayLiteralMembers)) {
      const full = this.lx.fullStart;
      // `NewOmittedExpression`
      const token = this.lx.token;
      const element =
        token === TokenT.DotDotDot
          ? this.spreadElement()
          : token === TokenT.Comma
            ? this.addExpr({ kind: ExprKindTag.Missing }, this.lx.start, this.lx.fullStart)
            : this.assignmentExpression();
      this.s.ids.push(element);
      if (!eat(this, TokenT.Comma) && !continuesWithoutComma(this, ListKind.ArrayLiteralMembers, full)) break;
    }
    leaveList(this, lists);
    this.context = saved;
    expectMatching(this, [TokenT.OpenBracket, TokenT.CloseBracket], start);
    const elements = takeIds<GENERAL, COMMENTS, ExprId>(this, base);
    return this.finishExpr({ kind: ExprKindTag.Array, value: elements }, start);
  }

  /** `parseTemplateExpression`, and a template without substitutions. */
  templateExpression(): ExprId {
    "use noinline";
    // A `NoSubstitutionTemplateLiteral` is a string.
    if (this.lx.token === TokenT.NoSubstitutionTemplate) {
      this.untaggedTemplatePiece();
      const literal = this.tokenExpr({ kind: ExprKindTag.String, value: this.lx.atom });
      fileInAddFlags(this.f, literal, EXPR_FLAGS_TEMPLATE_LITERAL);
      return literal;
    }
    const start = this.lx.start;
    const exprs = this.templateParts(false)[0];
    return this.finishExpr({ kind: ExprKindTag.Template, exprs }, start);
  }

  /** Call at a piece of an untagged template, where every escape has to be valid. */
  untaggedTemplatePiece(): void {
    "use inline";
    if (this.lx.hasEscape) this.rescanTemplatePiece();
  }

  /** `reScanTemplateToken(false)`: reports the piece's invalid escapes. */
  rescanTemplatePiece(): void {
    "use cold";
    // Prettier lets Babel recover from them.
    if (this.options.dialect.babel) return;
    // oxc reports one error for the whole piece and continues.
    if (this.options.dialect.oxc) {
      const token = this.lx.token;
      const closer = token === TokenT.TemplateHead || token === TokenT.TemplateMiddle ? 2 : 1;
      const at = (this.lx.start + 1) >>> 0;
      const at2 = Math.max(this.lx.end - closer, 0);
      badEscapeInTemplate(this.f.diagnostics, [at, at2]);
      return;
    }
    if (recovers(this) || this.lx.takesLegacyEscapesInTemplates()) {
      this.lx.rescanTemplateWithoutTag();
      return;
    }
    report(this);
  }

  /** `IsUnterminated` for a template's last piece, which is the current token. */
  isAtUnterminatedPiece(): boolean {
    "use inline";
    return recovers(this) && this.lx.end === this.lx.src.length && this.endsWithoutBacktick();
  }

  /** True if the template piece at the end of the text doesn't end with a closing `` ` ``. */
  endsWithoutBacktick(): boolean {
    "use cold";
    const all = this.lx.text();
    const piece: Bytes = 1 <= all.length ? cut(all, 1) : NOTHING;
    if (!(piece.length > 0 && piece[piece.length - 1] === 96)) return true;
    const before = cut(piece, 0, piece.length - 1);
    let count = 0;
    for (let i = before.length - 1; i >= 0; i--) {
      if (before[i] !== ch("\\")) break;
      count++;
    }
    return count % 2 === 1;
  }

  /**
   * Parses the template at the current token. Returns its substitutions, which are followed by its texts in the id
   * list, and `callIsIncomplete`.
   */
  templateParts(hasTag: boolean): [IdList<ExprId>, boolean] {
    // The first text, then each substitution and the text after it.
    const base = this.s.ids.length;
    const partsBase = this.s.templateParts.length;
    if (!hasTag) this.untaggedTemplatePiece();
    pushTemplatePart(this);
    this.s.ids.push(this.lx.atom);
    let hasMoreSpans = this.lx.token === TokenT.TemplateHead;
    let isIncomplete: boolean = hasTag && !hasMoreSpans && this.isAtUnterminatedPiece();
    parserParserNext(this);
    while (hasMoreSpans) {
      const expression = this.expressionAllowingIn();
      this.s.ids.push(expression);
      if (this.lx.token !== TokenT.CloseBrace) {
        // `parseLiteralOfTemplateSpan`
        expected(this, TokenT.CloseBrace);
        pushMissingTemplatePart(this);
        this.s.ids.push(empty);
        isIncomplete = true;
        break;
      }
      this.lx.rescanTemplateContinuation();
      if (!hasTag) this.untaggedTemplatePiece();
      pushTemplatePart(this);
      this.s.ids.push(this.lx.atom);
      hasMoreSpans = (this.lx.token as TokenT) === TokenT.TemplateMiddle;
      isIncomplete = hasTag && !hasMoreSpans && this.isAtUnterminatedPiece();
      parserParserNext(this);
    }
    const parts: Lasting<u32[]> = base <= this.s.ids.length ? subarray(this.s.ids.room, base, this.s.ids.length) : [];
    const start = this.f.ids.length;
    if (parts.length > 0) {
      const head = parts[0];
      const spans = subarray(parts, 1);
      const count = Math.trunc(spans.length / 2);
      for (let i = 0; i < count; i++) {
        const expression = [spans[i * 2], spans[i * 2 + 1]][0];
        this.f.ids.push(expression);
      }
      this.f.ids.push(head);
      for (let i = 0; i < count; i++) {
        const text = [spans[i * 2], spans[i * 2 + 1]][1];
        this.f.ids.push(text);
      }
    }
    const count = Math.trunc(parts.length / 2);
    this.s.ids.truncate(base);
    takeTemplateParts(this, partsBase);
    return [IdList.new(start, count), isIncomplete];
  }

  /** `a?.<>()` */
  countEmptyTypeArgumentsAsEarlyError(): void {
    "use cold";
    const last = this.f.diagnostics.length - 1;
    if (this.f.diagnostics.length > 0) {
      const lastDiagnostic = this.f.diagnostics.room[last];
      if (lastDiagnostic.code === 1099) lastDiagnostic.class_ = DiagnosticClass.EarlyError;
    }
  }

  /** `parseTaggedTemplateRest` */
  taggedTemplate(start: u32, callee: ExprId, typeArgs: IdList<TypeNodeId>, isInChain: boolean): ExprId {
    const { start: backtick, atom: head } = this.lx;
    if (this.lx.token === TokenT.NoSubstitutionTemplate && this.isAtUnterminatedPiece()) this.reReportUnterminatedTemplate();
    // `checkTaggedTemplateExpression`: `checkGrammarTypeArguments` isn't called after the error below.
    if (isInChain && typeArgs.isEmpty()) {
      const holds =
        this.f.diagnostics.length > 0 &&
        holdsFor(
          this.f.diagnostics.room[this.f.diagnostics.length - 1],
          it => it.code === 1099 && it.start >= start && it.start < backtick,
        );
      if (holds) this.f.diagnostics.length > 0 ? pinned(this.f.diagnostics.pop()) : null;
    }
    const [exprs, isIncomplete]: [IdList<ExprId>, boolean] = this.templateParts(true);
    // `checkGrammarTaggedTemplateChain`
    if (isInChain) flagEarlyError(this, 1358, [backtick, this.lx.fullStart], []);
    // A `NoSubstitutionTemplateLiteral` is a string, the same as without a tag.
    const kind: ExprKind = exprs.isEmpty() ? { kind: ExprKindTag.String, value: head } : { kind: ExprKindTag.Template, exprs };
    const template = this.finishExpr(kind, backtick);
    if (exprs.isEmpty()) fileInAddFlags(this.f, template, EXPR_FLAGS_TEMPLATE_LITERAL);
    const typeArgs2 = fileInStoreList(this.f, typeArgs);
    const call = fileInAddCall(
      this.f,
      new Call(
        callee,
        /* args */ exprs,
        typeArgs2,
        /* closePos */ isIncomplete ? INCOMPLETE_TEMPLATE : 0xffffffff,
        Chain.No,
        /* isPure */ false,
      ),
    );
    this.f.taggedTemplates.push([call, template]);
    return this.finishExpr({ kind: ExprKindTag.TaggedTemplate, value: call }, start);
  }

  /**
   * `reScanTemplateToken(true)` in `parseTaggedTemplateRest`: the scanner reports the unterminated template again.
   * That makes it the last error, so no other error is reported at the end of the text.
   */
  reReportUnterminatedTemplate(): void {
    "use cold";
    if (!this.options.dialect.equals(Dialect.default())) return;
    takeScannerErrors(this);
    const all = this.f.diagnostics.all();
    const at = lastPositionFrom(0, all.length, i => {
      const it = all[i];
      return it.code === 1160 && it.kind === DiagnosticKind.Parse;
    });
    if (at !== null) {
      const error = pinned(this.f.diagnostics.remove(at));
      this.f.diagnostics.push(error);
    }
  }

  /** `parseNewExpressionOrNewDotTarget` */
  newExpression(): ExprId {
    "use noinline";
    if (isTooDeep(this)) return EXPR_ID_NONE;
    const start = this.lx.start;
    parserParserNext(this);
    if (eat(this, TokenT.Dot)) return this.newTarget(start);
    const calleeStart = this.lx.start;
    const isImportCall = this.lx.token === TokenT.Import && peek(this) === TokenT.OpenParen;
    const callee = this.primaryExpression();
    let callee2: ExprId = this.expressionRest(calleeStart, callee, false);
    let typeArgs = EMPTY_ID_LIST;
    // The type arguments belong to the `new` expression.
    if (callee2 + 1 === this.f.exprs.length) {
      const expr = this.f.exprs.length > 0 ? this.f.exprs.room[this.f.exprs.length - 1] : null;
      if (expr !== null && expr.kind.kind === ExprKindTag.Instantiation) {
        const { expr: expr2, typeArgs: instantiationArgs } = expr.kind;
        if (!this.isParenthesized(callee2)) {
          popExpr(this);
          const next = fileInListAt_GrowableTypeNodeId(this.f, instantiationArgs);
          callee2 = expr2;
          typeArgs = next;
        }
      }
    }
    const token = this.lx.token;
    let args: IdList<ExprId>;
    let closePos: u32;
    if (token === TokenT.OpenParen) {
      const argumentList = this.argumentList();
      args = argumentList[0];
      closePos = argumentList[1];
    } else if (token === TokenT.QuestionDot) {
      this.optionalChainFromNewExpression(callee2);
      args = EMPTY_ID_LIST;
      closePos = 0xffffffff;
    } else {
      args = EMPTY_ID_LIST;
      closePos = 0xffffffff;
    }
    const typeArgs2 = fileInStoreList(this.f, typeArgs);
    const call = fileInAddCall(this.f, new Call(callee2, args, typeArgs2, closePos, Chain.No, /* isPure */ false));
    if (isImportCall && this.options.dialect.oxc) {
      const at = this.lx.fullStart;
      newImport(this.f.diagnostics, [calleeStart, at]);
    }
    return this.finishExpr({ kind: ExprKindTag.New, value: call }, start);
  }

  /** `parseNewExpressionOrNewDotTarget`, after the dot of the `new.` at `start`. */
  newTarget(start: u32): ExprId {
    "use noinline";
    // `checkGrammarMetaProperty`
    if (!isText(this.lx.text(), "target")) {
      const { start: at, end: at2 } = this.lx;
      const args = this.lx.text();
      flagEarlyError(this, 17012, [at, at2], [args, letters("new"), letters("target")]);
    }
    const name = identifierName(this)[0];
    this.f.rareSyntax = (this.f.rareSyntax | NEW_TARGET) >>> 0;
    return this.finishExpr({ kind: ExprKindTag.NewTarget, value: name }, start);
  }

  /** `parseNewExpressionOrNewDotTarget`, at the `?.` after `new callee`. */
  optionalChainFromNewExpression(callee: ExprId): void {
    "use cold";
    if (!recovers(this)) {
      reject(this, Rejection.Reported);
      return;
    }
    const [from, to]: [u32, u32] = sourceRangeOf(this.f, callee);
    const src = this.lx.src;
    const text = from <= to && to <= src.length ? cut(src, from, to) : NOTHING;
    errorAtToken(this, 1209, [text]);
  }

  /** `parseObjectLiteralExpression` */
  objectLiteral(): ExprId {
    const start = this.lx.start;
    // Only `parseJSONText` gets here at a token other than `{`.
    const open = expect(this, TokenT.OpenBrace) ? start : null;
    const cleared = (disallowInIfClearedByBrackets(this) | DECORATOR) >>> 0;
    const saved = enterContext(this, 0, cleared);
    const base = this.s.props.length;
    const modifiers = this.s.propModifiers.length;
    const lists = enterList(this, ListKind.ObjectLiteralMembers);
    while (isInList(this, TokenT.CloseBrace) && isAtElement(this, ListKind.ObjectLiteralMembers)) {
      const element = this.lx.fullStart;
      this.objectLiteralElement(base);
      if (!eat(this, TokenT.Comma) && !continuesWithoutComma(this, ListKind.ObjectLiteralMembers, element)) break;
    }
    leaveList(this, lists);
    this.context = saved;
    expectMatching(this, [TokenT.OpenBrace, TokenT.CloseBrace], open);
    const start2 = this.f.props.length;
    const items: Lasting<Prop[]> = base <= this.s.props.length ? subarray(this.s.props.room, base, this.s.props.length) : [];
    const len = items.length;
    if (items.length !== 0) {
      done2: {
        if (items.length === 1) {
          const only = items[0];
          if (this.f.props.length < this.f.props.capacity()) {
            this.f.props.push(only);
            if (this.s.props.length > 0) this.s.props.pop();
            break done2;
          }
        }
        this.f.props.add(items);
        this.s.props.truncate(base);
      }
    }
    if (this.comments2) {
      const first = start2 < this.f.props.length ? propAsNode(this.f.props.room[start2], start2, this.f) : null;
      if (first !== null && first[1] <= this.lx.maxRelevantNodeStart)
        finishListElements(this, start2, len, (file, index) =>
          index < file.props.length ? propAsNode(file.props.room[index], index, file) : null,
        );
    }
    const props = Span.new<PropId>(start2, len);
    if (readsJsdoc(this)) takePropertyTypes(this, base, props);
    const end = this.s.propModifiers.length;
    for (let index = modifiers; index < end; index++) {
      const [prop, list] = this.s.propModifiers.room[index];
      this.f.modifiersOfProps.push([props.at(prop), list]);
    }
    this.s.propModifiers.truncate(modifiers);
    return this.finishExpr({ kind: ExprKindTag.Object, value: props }, start);
  }

  /** `parsePropertyName`. Returns the key, its kind and its position. */
  propertyName(): [PropKey, NameKind, u32] {
    const { start: pos, token } = this.lx;
    let name: [PropKey, NameKind];
    matched: {
      switch (token) {
        case TokenT.String:
          name = [{ kind: PropKeyKind.Name, value: this.lx.atom }, NameKind.StringLiteral];
          break matched;
        case TokenT.Number: {
          const name2 = numberName(this, this.lx.number);
          name = [{ kind: PropKeyKind.Name, value: name2 }, NameKind.NumericLiteral];
          break matched;
        }
        case TokenT.OpenBracket: {
          // `parseComputedPropertyName`
          parserParserNext(this);
          const parens = this.f.parens.length;
          const hadIdentifier = this.hasAwaitIdentifier;
          this.hasAwaitIdentifier = false;
          const left = this.awaitContextOfModule();
          const saved = enterContext(this, 0, (DISALLOW_IN | TYPE | left) >>> 0);
          // "We parse any expression (including a comma expression)."
          const expression = this.isEcmascript ? this.assignmentExpression() : this.expression();
          this.context = saved;
          if ((saved & left) !== 0) this.computedNameOutsideAwaitContext(pos);
          // The native parser's `parsePropertyName` restores `statementHasAwaitIdentifier`, so an `await` in a
          // name doesn't cause the statement to be reparsed. See `topLevelStatement`.
          if (this.hasAwaitIdentifier && !this.namesAreInContextOfModule() && !this.isEcmascript && !recovers(this))
            reject(this, Rejection.Unsupported);
          this.hasAwaitIdentifier = hadIdentifier;
          expect(this, TokenT.CloseBracket);
          // `IsDynamicName`: only a bare literal is a name.
          const isBare = this.f.parens.length === parens;
          const nameExpr = expression < this.f.exprs.length ? this.f.exprs.room[expression] : null;
          const literal: [u32, u32] = nameExpr !== null ? [nameExpr.pos, nameExpr.end] : [0, 0];
          const exprKind = nameExpr !== null ? nameExpr.kind : null;
          if (exprKind !== null && exprKind.kind === ExprKindTag.String) {
            const name = exprKind.value;
            if (isBare) {
              this.dropLastExpr(expression);
              finishName(this, literal[0], literal[1]);
              return [{ kind: PropKeyKind.Name, value: name }, NameKind.ComputedString, pos];
            }
          }
          if (exprKind !== null && exprKind.kind === ExprKindTag.Number) {
            const n = exprKind.value;
            if (isBare) {
              const name = numberName(this, this.f.numbers.room[n]);
              this.dropLastExpr(expression);
              finishName(this, literal[0], literal[1]);
              return [{ kind: PropKeyKind.Name, value: name }, NameKind.ComputedNumber, pos];
            }
          }
          // The kind of the literal under casts and parentheses.
          let inner: ExprId = expression;
          for (;;) {
            const exprKind = inner < this.f.exprs.length ? this.f.exprs.room[inner].kind : null;
            if (!(
              exprKind !== null &&
              (exprKind.kind === ExprKindTag.As ||
                exprKind.kind === ExprKindTag.Satisfies ||
                exprKind.kind === ExprKindTag.AsConst ||
                exprKind.kind === ExprKindTag.NonNull)
            ))
              break;
            const expr =
              exprKind.kind === ExprKindTag.As
                ? exprKind.expr
                : exprKind.kind === ExprKindTag.Satisfies
                  ? exprKind.expr
                  : exprKind.kind === ExprKindTag.AsConst
                    ? exprKind.value
                    : exprKind.kind === ExprKindTag.NonNull
                      ? exprKind.value
                      : unreachable();
            inner = expr;
          }
          const exprKind2 = inner < this.f.exprs.length ? this.f.exprs.room[inner].kind : null;
          const nameKind =
            exprKind2 !== null && exprKind2.kind === ExprKindTag.String
              ? NameKind.ComputedString
              : exprKind2 !== null && exprKind2.kind === ExprKindTag.Number
                ? NameKind.ComputedNumber
                : NameKind.Identifier;
          return [{ kind: PropKeyKind.Computed, value: expression }, nameKind, pos];
        }
        case TokenT.PrivateIdentifier:
          name = [{ kind: PropKeyKind.Private, value: this.lx.atom }, NameKind.Identifier];
          break matched;
        case TokenT.BigInt:
          this.f.bigintNames.push([this.lx.start, this.lx.atom]);
          name = [{ kind: PropKeyKind.Name, value: this.lx.atom }, NameKind.Identifier];
          break matched;
      }
      if (tIsIdentifierOrKeyword(token)) {
        name = [{ kind: PropKeyKind.Name, value: this.lx.atom }, NameKind.Identifier];
        break matched;
      }
      const [name2, pos2]: [SemaAtom, u32] = missingName(this);
      const key: PropKey = atomIsNone(name2) ? { kind: PropKeyKind.None } : { kind: PropKeyKind.Name, value: name2 };
      return [key, NameKind.Identifier, pos2];
    }
    nextAfterName(this);
    return [name[0], name[1], pos];
  }

  /**
   * `parsePropertyName` restores `statementHasAwaitIdentifier`, so a name is parsed outside a module's top-level
   * await context. Returns `ctx::AWAIT` if there's such a context to clear here, otherwise 0.
   */
  awaitContextOfModule(): u32 {
    "use inline";
    const x = recovers(this) && hasContext(this, TOP_LEVEL);
    if (x && !this.namesAreInContextOfModule() && !this.namesAreInAwaitContext) return AWAIT;
    return 0;
  }

  /** True if an `await` in a name at the top level of a module is the operator, as in TypeScript 5 and `bun run`. */
  namesAreInContextOfModule(): boolean {
    return this.options.dialect.typescript5 || this.options.compiles;
  }

  /**
   * Call after the computed name that starts at `open`, which was parsed outside that context. See
   * `topLevelStatement`.
   */
  computedNameOutsideAwaitContext(open: u32): void {
    "use cold";
    const name = open <= this.lx.start && this.lx.start <= this.lx.src.length ? cut(this.lx.src, open, this.lx.start) : null;
    const more = contains(name ?? NOTHING, letters("await"));
    this.hasAwaitInName ||= more;
  }

  /** Removes `e`, which is the last expression and which nothing refers to. */
  dropLastExpr(e: ExprId): void {
    if (e + 1 === this.f.exprs.length) {
      const expr = popExpr(this);
      if (expr !== null && expr.kind.kind === ExprKindTag.Number) {
        if (expr.kind.value + 1 === this.f.numbers.length) {
          if (this.f.numbers.length > 0) this.f.numbers.pop();
        }
      }
    }
  }

  /**
   * `parseObjectLiteralElement`: pushes the property on the property stack, where the literal's properties start at
   * `base`.
   */
  objectLiteralElement(base: usize): void {
    const { start, token } = this.lx;
    if (token === TokenT.DotDotDot) {
      parserParserNext(this);
      const value = this.assignmentExpression();
      const pos = this.firstOperandPos(value);
      this.s.props.push(
        new Prop(
          PropKind.Spread,
          { kind: PropKeyKind.None },
          NameKind.Identifier,
          value,
          pos,
          start,
          /* end */ this.lx.fullStart,
          /* postfixToken */ 0,
        ),
      );
      return;
    }
    let flags: Flags = 0;
    let kind = PropKind.Init;
    const firstModifier = this.s.modifiers.length;
    if (tIsModifier(token) || (token as TokenT) === TokenT.At) {
      flags = stmtModifiers(this, ModifiersOf.Declaration);
      if (
        anyFrom(firstModifier, this.s.modifiers.length, i => {
          return this.s.modifiers.room[i].kind.kind === ModifierKindTag.Decorator;
        })
      ) {
        reject(this, Rejection.Reported);
      }
    }
    const token2 = this.lx.token;
    if (token2 === TokenT.Get || token2 === TokenT.Set) {
      // `parseContextualModifier`
      const accessor = this.lx.token;
      const mark = this.lx.mark();
      parserParserNext(this);
      if (this.canFollowAccessorKeyword()) kind = accessor === TokenT.Get ? PropKind.Getter : PropKind.Setter;
      else this.lx.reset(mark);
    }
    const isGenerator = kind === PropKind.Init && eat(this, TokenT.Asterisk);
    // Even for oxc, `{ await }` isn't a shorthand where `await` is a keyword.
    let isIdentifier = isIdentifierInContext(this);
    // As in a computed name.
    if (this.lx.token === TokenT.Await && this.awaitContextOfModule() !== 0) {
      isIdentifier = true;
      this.hasAwaitInName = true;
    }
    // oxc treats it as a name until it knows that the file is a module.
    if (this.lx.token === TokenT.Await && hasContext(this, TOP_LEVEL) && this.options.isModuleOrScript && !this.isModuleSoFar())
      isIdentifier = true;
    const isBigint = this.lx.token === TokenT.BigInt;
    const nameEnd = this.lx.end;
    const propertyName = this.propertyName();
    let propKey = propertyName[0];
    const [, nameKind, pos] = propertyName;
    if (propKey.kind === PropKeyKind.Private) this.f.rareSyntax = (this.f.rareSyntax | ODD_PRIVATE_NAME) >>> 0;
    // `getDeclarationName`: a private name outside a class doesn't declare anything. Neither does a bigint.
    if ((this.classDepth === 0 && propKey.kind === PropKeyKind.Private) || isBigint) propKey = { kind: PropKeyKind.None } as PropKey;
    // "Disallowing of optional property assignments and definite assignment assertion happens in
    // the grammar checker."
    let postfixToken: u32 = 0;
    if ((kind as PropKind) === PropKind.Init) {
      const token = this.lx.token;
      if ((token === TokenT.Question || token === TokenT.Exclamation) && !this.isEcmascript) {
        postfixToken = this.lx.start;
        parserParserNext(this);
      }
    }
    const isFunction =
      (kind as PropKind) !== PropKind.Init ||
      isGenerator ||
      holdsFor(this.lx.token, token => token === TokenT.OpenParen || token === TokenT.LessThan);
    let value: ExprId;
    if (isFunction) {
      const propKind = kind as PropKind;
      let fnKind: FnKind;
      if (propKind === PropKind.Getter) {
        fnKind = FnKind.Getter;
      } else if (propKind === PropKind.Setter) {
        fnKind = FnKind.Setter;
      } else {
        kind = PropKind.Method;
        fnKind = FnKind.Method;
      }
      let fnFlags: Flags = (kind as PropKind) === PropKind.Method ? (flags & FLAGS_ASYNC) >>> 0 : 0;
      if (isGenerator) fnFlags = (fnFlags | FLAGS_GENERATOR) >>> 0;
      const typeParameters = this.lx.start;
      const func = functionRest(this, fnKind, fnFlags, propKeyName(propKey) ?? ATOM_NONE, pos, start);
      // The function expression starts at its parameters.
      const parameters = recovers(this) ? this.startOfParameters(func) : this.f.fns.room[func].anchor;
      const finishExpr = this.finishExpr({ kind: ExprKindTag.Fn, value: func }, parameters);
      // In ESTree it starts at its type parameters: `{ a<T> /* comment */ () {} }`
      if (typeParameters < parameters) {
        unfinishNode(this, { kind: NodeDataKind.Expr, value: finishExpr });
        finishNode(this, { kind: NodeDataKind.Expr, value: finishExpr }, typeParameters, this.lx.fullStart);
      }
      value = finishExpr;
    } else if (isIdentifier && this.lx.token !== TokenT.Colon) {
      kind = PropKind.Shorthand;
      if (propKey.kind !== PropKeyKind.Name) {
        fail(this);
        return;
      }
      const name = propKey.value;
      noteIdentifier(this, name, pos);
      const target = this.addExpr({ kind: ExprKindTag.Ident, value: name }, pos, nameEnd);
      if ((this.lx.token as TokenT) === TokenT.Equals) {
        // `{ a = 1 }`, which only a destructuring assignment can have.
        parserParserNext(this);
        this.f.rareSyntax = (this.f.rareSyntax | DEFAULT_IN_OBJECT) >>> 0;
        const kind: ExprKind = { kind: ExprKindTag.Assign, op: 255, target, value: this.assignmentExpressionAllowingIn() };
        value = this.finishExpr(kind, pos);
      } else {
        value = target;
      }
    } else {
      // In a script `{ await }` is a shorthand.
      if (recovers(this) && equalsPropKey(propKey, { kind: PropKeyKind.Name, value: KNOWN_await })) this.noteAwait();
      expect(this, TokenT.Colon);
      value = this.assignmentExpressionAllowingIn();
    }
    let modifiers = EMPTY_SPAN;
    if (this.s.modifiers.length > firstModifier) {
      modifiers = takeModifiers(this, firstModifier);
      const index = this.s.props.length - base;
      this.s.propModifiers.push([index, modifiers]);
      const isMethod = (kind as PropKind) === PropKind.Method;
      if (!(isMethod && flags === FLAGS_ASYNC) && this.options.dialect.oxc) objectMember(this.f, modifiers, isMethod);
    }
    const prop = new Prop(kind, propKey, nameKind, value, pos, start, /* end */ this.lx.fullStart, postfixToken);
    if (this.options.isJavascript && isFunction) checkJsObjectMethod(this, prop, modifiers);
    const prop2 = readsJsdoc(this) ? propertyJsdoc(this, prop) : prop;
    this.s.props.push(prop2);
  }

  /** Returns the position of the `(` of the parameters of `func`, or of the token in its place. */
  startOfParameters(func: FnId): u32 {
    "use cold";
    const anchor = this.f.fns.room[func].anchor;
    if (anchor < this.lx.src.length && this.lx.src[anchor] === ch("(")) return anchor;
    // `createMissingList`: the anchor is before the end of the previous token.
    return skipTrivia(this.lx.src, anchor + 1) >>> 0;
  }

  /** Returns the position of the first token of `e` that's neither a parenthesis nor part of `<T>`. */
  firstOperandPos(e: ExprId): u32 {
    for (;;) {
      if (e >= this.f.exprs.length) return 0;
      const expr = this.f.exprs.room[e];
      const kind = expr.kind;
      let call: CallId;
      arm: {
        switch (kind.kind) {
          case ExprKindTag.Binary:
            e = kind.left;
            continue;
          case ExprKindTag.Assign:
            e = kind.target;
            continue;
          case ExprKindTag.Cond:
            e = kind.test;
            continue;
          case ExprKindTag.Dot:
            e = kind.obj;
            continue;
          case ExprKindTag.Index:
            e = kind.obj;
            continue;
          case ExprKindTag.Call:
            call = kind.value;
            break arm;
          case ExprKindTag.TaggedTemplate:
            call = kind.value;
            break arm;
          case ExprKindTag.Unary:
            if (kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) {
              e = kind.operand;
              continue;
            }
            break;
          case ExprKindTag.As:
            e = kind.expr;
            continue;
          case ExprKindTag.Satisfies:
            e = kind.expr;
            continue;
          case ExprKindTag.Instantiation:
            e = kind.expr;
            continue;
          case ExprKindTag.AsConst:
            e = kind.value;
            continue;
          case ExprKindTag.NonNull:
            e = kind.value;
            continue;
        }
        return expr.pos;
      }
      e = this.f.calls.room[call].callee;
    }
  }

  /** `canFollowGetOrSetKeyword` */
  canFollowAccessorKeyword(): boolean {
    switch (this.lx.token) {
      case TokenT.OpenBracket:
      case TokenT.PrivateIdentifier:
        return true;
      case TokenT.OpenBrace:
      case TokenT.Asterisk:
      case TokenT.DotDotDot:
        // acorn's `isClassElementNameStart`. Without recovery an accessor fails at them.
        return !this.isEcmascript && !recovers(this);
      default:
        return isLiteralPropertyName(this);
    }
  }
}
