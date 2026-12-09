"use on demand";
"use among threads";
import { holdsFor, unreachable } from "../../../rust/core.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { type One, oneOf } from "../../../rust/pointers.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import {
  type Reported,
  accessorOfLiteral,
  cachedTypeOfExpr,
  checkFirstMembersOfEnumDeclarations,
  checkSpread,
  checkTestingKnownTruthyCallableOrAwaitableOrEnumMemberType,
  checkTestingKnownTruthyLeftOperand,
  checkedExpressionOfLiteralMember,
  checkerUnion,
  containingGenerator,
  isContextSensitive,
  produceTypeNotIterableErrors,
  reportOnCircularPat,
  resolveAlias,
  resolvedSignature,
  returnTypeOfFn,
  typeOfExpr,
  typeOfLiteralProp,
  typeOfParam,
  typeOfPat,
  typeOfSymbol,
  typeOfThisParameter,
} from "../../ahead.ts";
import { u32Cmp } from "../../common/answers.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { init, remaining } from "../../model/core/util.ts";
import "../../model/rustc-hash.ts";
import { ATOM_NONE, KNOWN_this, type SemaAtom, atomIsNone, atomIsSome, constructor } from "../atom.ts";
import {
  ClassOwnerKind,
  type Decl,
  DeclKind,
  FnOwnerKind,
  type Parent,
  ParentKind,
  PatParentKind,
  SYM_FLAGS_CLASS,
  flowIdIsSome,
  patParentInitializer,
  scopeIdIsSome,
  symbolIdIsSome,
} from "../bind/index.ts";
import { isDeadStatement, moduleOptions } from "./aot/compiled-file.ts";
import { isInDeadCode } from "./aot/dead-code.ts";
import { DiagnosticClass } from "./aot/diagnostic-class.ts";
import { specialConstructorErrorClass } from "./aot/early-errors/error-classes.ts";
import { earlyGrammarErrorAt } from "./aot/early-errors/sink.ts";
import { isInLeftOutFunction, isLeftOut } from "./aot/left-out-bodies.ts";
import { discardTaskUnlessItSeesEarlierVisits, idleBetweenStatements, isCheckedForGood, nodesOfLaterVisitsFoundEarlier } from "./commit.ts";
import { declaredType, getEnumMemberValue, typeFromNode } from "./decl.ts";
import { checkPropertyInitialization, reportUnresolvedIdentifiers, startInsideParentheses, startOf } from "./errors.ts";
import { checkBindingElementAccessibility } from "./errors-access.ts";
import {
  checkAssertionDeferred,
  checkBindingElementInitializer,
  checkMappedTypeKeys,
  checkParameterInitializer,
  checkPlainAssignmentOperator,
  checkPropertyInitializer,
  checkReturnStatement,
  checkReturnedBody,
  checkTypeArgumentsOfBase,
  checkTypeReferenceOrImport,
  checkVariableInitializer,
  isAssignmentElementWithInitializer,
} from "./errors-assign.ts";
import { checkCallLike, isSilentNeverSignature, isSuperCallWithoutCandidates } from "./errors-call.ts";
import { checkBasesOfInterface, checkSuperCallInConstructor, reportClassLikeDeclaration } from "./errors-classes.ts";
import {
  checkCollisionsForDeclarationName,
  checkTypeNameIsReserved,
  markSuperPropertyInStaticInitializer,
  setNodeLinksForPrivateIdentifierScope,
} from "./errors-collisions.ts";
import { checkVariableLikeDeclaration } from "./errors-decl.ts";
import { checkObjectTypeForDuplicateDeclarations, reportOnDeclarationName } from "./errors-duplicates.ts";
import { checkConstEnumAccess } from "./errors-enums-names.ts";
import {
  checkAllCodePathsInNonVoidFunctionReturnOrThrow,
  checkFullSignature,
  checkGeneratorReturnAnnotation,
  checkSourceElementUnreachable,
} from "./errors-flow.ts";
import {
  checkCommaOperator,
  checkGrammarExportEquals,
  checkGrammarImportCallExpression,
  checkGrammarYieldExpression,
} from "./errors-grammar.ts";
import {
  checkGrammarClassLikeDeclaration,
  checkGrammarModifiers,
  checkGrammarModifiersOfMember,
  checkGrammarModifiersOfStatement,
} from "./errors-grammar-modifiers.ts";
import { checkClassHeritage, checkIndexConstraints, checkInterfaceHeritage } from "./errors-heritage.ts";
import { checkSignatureImplicitlyAny } from "./errors-implicit.ts";
import {
  checkDestructuringAssignment,
  checkEmptyBindingPattern,
  checkForInStatement,
  checkForOfInitializer,
  typeOfSpreadExpression,
} from "./errors-iteration.ts";
import { areJsxAttributesNeverChecked } from "./errors-jsx.ts";
import { checkCaseClause, checkGetterReturnsAValue, checkTruthinessOfType } from "./errors-misc.ts";
import {
  isCheckedToResolveExportEquals,
  isExportEqualsResolvedByImport,
  neverCheckOptionsOfImportTypes,
  neverCheckUnresolvedArgumentsOfImportTypes,
  noteLookAtExportEquals,
  noteLookAtExportEqualsOfModule,
} from "./errors-modules.ts";
import { rootDeclaration } from "./errors-names-and-exports.ts";
import {
  checkConstAssertion,
  checkGrammarBigIntLiteral,
  checkGrammarRestElement,
  checkInstanceOfExpression,
  checkSatisfies,
  checkTaggedTemplate,
  checkTemplateSpans,
  checkYieldResult,
} from "./errors-operators.ts";
import { checkFunctionOrConstructorSymbolsOf, checkMergedSymbols } from "./errors-overloads.ts";
import {
  checkAsyncFunctionReturnType,
  checkGeneratorReturnType,
  checkTypeParameterDefault,
  checkTypeParametersDeferred,
  checkTypePredicate,
} from "./errors-signatures.ts";
import {
  checkCatchClause,
  checkEmptyThenStatement,
  checkForAwaitInClassStaticBlock,
  checkGrammarAwaitExpression,
  checkGrammarForInOrForOfStatement,
  checkGrammarFunctionBodyInAmbientContext,
  checkGrammarReturnStatement,
  checkGrammarStatementInAmbientContext,
  checkGrammarTypeDeclaration,
  checkGrammarVariableDeclarationList,
  checkGrammarVariableStatement,
  checkInitializerOfUsingDeclaration,
  checkWithStatement,
  neverCheck,
  neverCheckSpecifierExpressions,
  neverCheckUnlessVisitedByQuery,
  neverCheckWithBodies,
} from "./errors-statements.ts";
import {
  checkGrammarIndexSignatureParameters,
  checkGrammarInterfaceDeclaration,
  checkGrammarTypeOperatorNode,
  checkIndexedAccessType,
  checkInferType,
  checkIntrinsicAlias,
  checkPrivateNameInSignature,
  checkTemplateLiteralType,
  checkTupleType,
  hasParseDiagnostics,
  restElementTypeNode,
} from "./errors-type-nodes.ts";
import { NO_LENGTH, sourceText } from "./explain.ts";
import type { Checker } from "./flow.ts";
import {
  checkGrammarAccessor,
  checkGrammarBreakOrContinueStatement,
  checkGrammarComputedPropertyName,
  checkGrammarConstructorTypeAnnotation,
  checkGrammarConstructorTypeParameters,
  checkGrammarDuplicateLabel,
  checkGrammarForGenerator,
  checkGrammarFunctionLikeDeclaration,
  checkGrammarMethod,
  checkGrammarProperty,
  checkGrammarVariableDeclaration,
} from "./grammarchecks.ts";
import {
  type CurrentNode,
  CurrentNodeKind,
  QueryKind,
  beginStackOfFile,
  checkerBound,
  checkerHir,
  data,
  exprsByKind,
  interruptions,
  isInFlight,
  isStackLow,
  optional,
  readonlyArrayOf,
  stackPointer,
  typeParam,
} from "./index.ts";
import { jsxIntrinsicTagName } from "./jsx.ts";
import { declarationsOfMember, lateBoundMembers } from "./late-bound.ts";
import { checkGrammarRegularExpressionLiteral } from "./regexp-scanner.ts";
import { isAssignable } from "./relate.ts";
import { spanOfToken } from "./related.ts";
import { baseConstraint, getMembersOfTypeLiteral, isConstEnumObject, reduced, symbolOfMember } from "./shape.ts";
import { type Arg, ArgKind, MAX_SERIALIZATION_LEVEL, error, errorAt, grammarErrorAt } from "./sink.ts";
import {
  endInsideParentheses,
  endOfExpr,
  endOfNode,
  endOfTypeNode,
  endOfTypeParam,
  getErrorRangeForNode,
  skipTriviaBack,
} from "./spans.ts";
import { newStored } from "./task.ts";
import {
  type AliasId,
  BinOp,
  type CallId,
  type CaseId,
  type ClassId,
  type DecoratorOwner,
  DecoratorOwnerKind,
  EXPR_ID_NONE,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  ExprTag,
  FLAGS_ABSTRACT,
  FLAGS_AMBIENT,
  FLAGS_GENERATOR,
  FLAGS_IN,
  FLAGS_MISSING_BODY,
  FLAGS_OPTIONAL,
  FLAGS_OUT,
  FLAGS_PARAMETER_PROPERTY,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_REPARSED,
  FLAGS_REST,
  FileKind,
  type Flags,
  FnBodyKind,
  type FnId,
  FnKind,
  type IdList,
  type InterfaceId,
  JSDocTypeKind,
  type JsxId,
  Keyword,
  type MemberId,
  MemberKind,
  type ModifierId,
  ModifierKindTag,
  ModuleNameKind,
  OfExprId,
  type ParamId,
  type PatElemId,
  type PatId,
  PatKindTag,
  type PatPropId,
  PropKeyKind,
  PropKind,
  type Span,
  type StmtId,
  type StmtKind,
  StmtKindTag,
  type TupleElem,
  type TypeNodeId,
  TypeNodeKindTag,
  type TypeParamId,
  UnOp,
  type VarDeclId,
  VarKind,
  caseIdFrom,
  enumMemberIdFrom,
  equalsDecoratorOwner,
  equalsPropKey,
  exportSpecIdFrom,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  exprIdSome,
  fileInBranches,
  fileInListAt,
  fileInModifierList,
  fileInModifiersToFlags,
  fileInParamModifiers,
  fileInPropModifiers,
  fileInStmtModifiers,
  fnIdIsNone,
  fnIdIsSome,
  hasBody,
  hasBodyNode,
  importEqualsTargetSpec,
  importSpecIdFrom,
  isParenthesized,
  memberIdFrom,
  modifierKindFlag,
  paramIdFrom,
  paramIdIsSome,
  patElemIdFrom,
  patIdIsNone,
  patIdIsSome,
  patPropIdFrom,
  propIdFrom,
  stmtIdFrom,
  stmtIdIsNone,
  stmtIdIsSome,
  stmtIdSome,
  tupleElemIdFrom,
  typeNodeIdFrom,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
  typeParamIdFrom,
  varDeclIdFrom,
  varDeclIdIsSome,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import {
  type FileInInArena,
  Kind,
  type Node,
  NodeDataKind,
  aliasIdToNode,
  caseIdToNode,
  classIdToNode,
  declToNode,
  exprIdToNode,
  interfaceIdToNode,
  kindIsClassElement,
  kindIsClassLike,
  memberIdToNode,
  nodeToNode,
  paramIdToNode,
  patElemIdToNode,
  patIdToNode,
  patPropIdToNode,
  stmtIdToNode,
  typeNodeIdToNode,
  typeParamIdToNode,
  varDeclIdToNode,
} from "../node.ts";
import type { FileId } from "../program.ts";
import {
  Sharing,
  TYPE_ID_ANY,
  TYPE_ID_ERROR,
  TYPE_ID_NULL,
  TYPE_ID_SILENT_NEVER,
  TYPE_ID_UNDEFINED,
  TYPE_ID_VOID,
  TypeDataKind,
  type TypeId,
  typeIdIsNever,
} from "../types.ts";
import { listDeref, sharedSortUnstableByKey } from "../util.ts";
import { Records } from "../../../rust/records.ts";
import { VecDeque } from "../../model/alloc/collections/vec-deque.ts";
import { refersToEnclosingPattern } from "./context.ts";
import { checkDecorator } from "./decorators.ts";
import { contextCheckedUnderTaint } from "./expr.ts";
import { callDeferredDiagnostic } from "./symbols.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";

/**
 * How much native stack a checker may use, measured from `Checker.beginStackBudget`. It's the
 * same constant on every thread and platform, in the product and in the test harness, because the
 * point where a task runs out of stack has to be a function of the program. The smallest pool
 * thread stack is 4 MB (`DEFAULT_THREAD_STACK_SIZE`: Linux with glibc or musl, macOS).
 * `StackCheck` reserves up to 512 KB of that (under a sanitizer), and the pool's and the driver's
 * frames come out of it too.
 */
const TASK_STACK: usize = 3 << 20;

/**
 * The same on a thread with `WORKER_STACK_SIZE`, which the product checks on. What recurses between two
 * looks at the stack has the rest.
 */
const TASK_STACK_OF_WORKER: usize = 24 << 20;

/** The same in `runWithStackOfLastRound`, for the files that need more. With it an array type may be nested about as deep as in Bun. */
const TASK_STACK_OF_LAST_ROUND: usize = 160 << 20;

const WORKER_STACK_LEFT_OVER: usize = 4 << 20;

/** `stackLimitOfRings` there. In a ring of calls with functions as arguments, TypeScript goes around many times. */
const RING_STACK_OF_LAST_ROUND: usize = 300 << 20;

/** Call this before `beginStackBudget`. A ring that starts over holds more memory than one that's given up. */
export function setHasLittleMemory(self: Checker, hasLittleMemory: boolean): void {
  self.hasLittleMemory = hasLittleMemory;
}

/** Call this before the checker is used. See `TASK_STACK`. */
export function beginStackBudget(self: Checker): void {
  const left = remaining(init());
  if (left < TASK_STACK) unreachable();
  self.stackBase = stackPointer();
  let found: usize | null = null;
  for (const item of [TASK_STACK_OF_LAST_ROUND, TASK_STACK_OF_WORKER] as const) {
    if (left >= item + WORKER_STACK_LEFT_OVER) {
      found = item;
      break;
    }
  }
  self.stackLimit = found ?? TASK_STACK;
  const hasStackOfRings = hasStackOfLastRound(self) && left >= RING_STACK_OF_LAST_ROUND + WORKER_STACK_LEFT_OVER;
  self.mostStackOfRings = hasStackOfRings ? RING_STACK_OF_LAST_ROUND : self.stackLimit;
  beginStackOfFile(self);
  self.hasStackForQuestions = self.stackLimit !== TASK_STACK && left >= 2 * self.mostStackOfRings + WORKER_STACK_LEFT_OVER;
}

export function hasStackOfLastRound(self: Checker): boolean {
  return self.stackLimit === TASK_STACK_OF_LAST_ROUND;
}

/**
 * Call this before `checkFile`. `round` counts from 0, and no other task of the round has `index`. Without this
 * call the checker shares nothing, and its writes are dropped with it.
 */
export function beginTask(self: Checker, round: u32, index: u32): void {
  self.task.begin(round, index);
  self.task.own.setSharing(Sharing.Publishes);
  self.orderDependent.clear();
  self.unionsAwaited.clear();
  self.nodesDeferredInEarlierFiles.places.clear();
  self.nodesDeferredInEarlierFiles.all.length = 0;
  self.hasUncommittedMeasurementCycle = false;
  self.variancesAwaitingCommit.length = 0;
  self.fixedLengthAskedLast = null;
  self.refusedInstantiationsTried.places.clear();
  self.refusedInstantiationsTried.all.length = 0;
  self.returnTypesAssignedWithin.clear();
  self.literalMembersAssignedWithin.places.clear();
  self.literalMembersAssignedWithin.all.length = 0;
  self.cachedInCycles.clear();
  self.checkedForPredicates.places.clear();
  self.checkedForPredicates.all.length = 0;
  self.provisionalAliases.places.clear();
  self.provisionalAliases.all.length = 0;
  self.signatureReturnTypesAssignedWithin.clear();
}

/**
 * Call after `checkFile`. Returns true if a query in that file is so deep that the task was discarded, and resets the
 * flag.
 */
export function takeNeedsStackOfLastRound(self: Checker): boolean {
  "use inline";
  const old = self.needsStackOfLastRound;
  self.needsStackOfLastRound = false;
  return old;
}

/** `checkSourceFile` */
export function checkSourceFile(self: Checker, file: FileId): void {
  self.deferredNodes.all.length = 0;
  self.deferredNodes.head = 0;
  self.deferredTypeParameters.length = 0;
  self.isDeferredNode.places.clear();
  self.isDeferredNode.all.length = 0;
  self.renamedBindingElementsInTypes.length = 0;
  self.unvisitedExprs.length = 0;
  const hir = checkerHir(self, file);
  // `parseDeclaration`, `parseClassElement`: outside a declaration file only a `declare`
  // sets `NodeFlagsAmbient`.
  const all = hir.modifiers;
  self.hasAmbientContext = hir.kind === FileKind.Declaration || all.some(x => modifierKindFlag(x.kind) === FLAGS_AMBIENT);
  self.reparsedForAwait = null;
  // The kinds that `typeOfExprUncached` defers. Sorted by position, because a single
  // evaluation reaches them in that order.
  const index = exprsByKind(self, file);
  const earlier = pinned(new Vec<u32>());
  for (const part of [ExprTag.Fn, ExprTag.Class, ExprTag.Jsx, ExprTag.Unary, ExprTag.As] as const) {
    for (const item of index.of(part)) {
      if (self.p.deferredNodes.get(self.task, [file, item]) === null) continue;
      earlier.push(item);
    }
  }
  const found = pinned(nodesOfLaterVisitsFoundEarlier(self, file));
  if (found.length !== 0) {
    const known = HashSet.default<ExprId, typeof OfExprId>(OfExprId);
    known.extend(earlier.all());
    for (const e of found.all()) if (!known.has(e)) earlier.push(e);
  }
  sharedSortUnstableByKey<ExprId, u32>(earlier.all(), given => hir.exprs[given].pos, u32Cmp);
  for (const e of earlier.all()) checkNodeDeferred(self, file, e);
  checkSourceElements(self, file, checkerHir(self, file).body);
  checkDeferredNodes(self, file);
  checkMergedSymbols(self, file);
  checkExprsVisitedByQueries(self, file);
  self.reportedUnreachableNodes.places.clear();
  self.reportedUnreachableNodes.all.length = 0;
}

/**
 * Runs `checkSourceFile` on the task's file and discards its diagnostics. For a file that `checkFile` skips
 * because it reports no semantic errors (`// @ts-nocheck`, JavaScript without `checkJs`), when lint rules are
 * about to request its types out of source order. A diagnostic that belongs to a query stays with that query's
 * entry.
 */
export function checkSourceFileSilently(self: Checker, file: FileId): void {
  const reported = self.reported.length;
  const logged = self.task.diagnostics.length;
  self.isTypeChecked = false;
  self.saveDeferredDiagnostics = true;
  checkSourceFile(self, file);
  produceTypeNotIterableErrors(self, logged);
  self.isTypeChecked = true;
  self.reported.truncate(reported);
  for (const item of self.task.diagnostics.splitOff(logged).all()) {
    const owner = item[0];
    if (owner === null) continue;
    self.task.diagnostics.push(item);
  }
  self.neverChecked.length = 0;
}

/**
 * Processes `unvisitedExprs`. A query that computes a type from one of them checks all of it
 * (`checkDeclarationInitializer`, `checkComputedPropertyName`,
 * `checkAndAggregateYieldOperandTypes`). Any that no query has reached by the end of
 * `checkSourceFile` is only checked if a message of `produceDeferredDiagnostics` prints that type.
 */
function checkExprsVisitedByQueries(self: Checker, file: FileId): void {
  if (
    self.unvisitedExprs.length !== 0 ||
    holdsFor(checkerHir(self, file).withBodies, list => (list !== null ? list.all() : []).length !== 0)
  ) {
    discardTaskUnlessItSeesEarlierVisits(self, file);
    if (self.task.getWasDiscarded()) return;
  }
  let unvisited: Pinned<Vec<[u32, ExprId]>> = new Vec<[u32, u32]>();
  for (;;) {
    // `onFailedToResolveSymbol` is part of the walk: `getSpellingSuggestionForName` resolves
    // the aliases among its candidates, and `getTargetOfAliasLikeExpression` checks.
    reportUnresolvedIdentifiers(self);
    unvisited.add(self.unvisitedExprs.all());
    self.unvisitedExprs.length = 0;
    const all = unvisited.all();
    const yes = pinned(new Vec<[u32, u32]>());
    const no = pinned(new Vec<[u32, u32]>());
    for (const item of all) {
      const e = item[1];
      if (
        cachedTypeOfExpr(self, file, e) !== null ||
        self.checkedWithContextualType.all().some(other => other[0] === file && other[1] === e) ||
        self.p.deferredNodes.get(self.task, [file, e]) !== null
      ) {
        yes.push(item);
      } else {
        no.push(item);
      }
    }
    unvisited = no;
    if (yes.length === 0) break;
    for (const ye of yes.all()) checkExpression(self, file, ye[1]);
    checkDeferredNodes(self, file);
  }
  if (unvisited.length !== 0) checkExprsVisitedByDeferredMessages(self, file, unvisited);
  const all = unvisited.all();
  for (const [start, e] of all) {
    const range = endOfExpr(self, file, e);
    neverCheckUnlessVisitedByQuery(self, file, checkerHir(self, file).node<ExprId>(e, exprIdToNode), [start, range]);
  }
  neverCheckWithBodies(self, file);
  neverCheckSpecifierExpressions(self, file);
  neverCheckOptionsOfImportTypes(self, file);
}

/** True if `pos` is in a range given to `neverCheck`. */
export function isNeverChecked(self: Checker, pos: u32): boolean {
  "use inline";
  return self.neverChecked.all().some(x => pos >= x[0] && pos < x[1]) || isInLeftOutFunction(self, pos) || isInDeadCode(self, pos);
}

/** Records that `getTypeFromBindingElement` has checked `initializer`, in the parameter `root`. */
export function noteCheckedWithContextualType(self: Checker, file: FileId, root: ParamId, initializer: ExprId): void {
  const func = checkerBound(self, file).paramFn[root];
  if (fnIdIsSome(func) && !hasBody(checkerHir(self, file).fns[func])) self.checkedWithContextualType.push([file, initializer]);
}

/** `checkSourceElements` */
function checkSourceElements(self: Checker, file: FileId, statements: IdList<StmtId>): void {
  const range = statements.range();
  const all = checkerHir(self, file).ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const s = stmtIdFrom(all[i]);
    idleBetweenStatements(self);
    if (self.task.getWasDiscarded()) return;
    checkSourceElement(self, file, s);
  }
}

/** `checkTruthinessExpression` */
function checkTruthinessExpression(self: Checker, file: FileId, node: ExprId): void {
  "use inline";
  if (exprIdIsSome(node)) {
    checkExpression(self, file, node);
    const ty = typeOfExpr(self, file, node);
    checkTruthinessOfType(self, file, node, ty);
  }
}

/**
 * `produceDeferredDiagnostics` runs after `checkDeferredNodes` and prints types. Checks those of `unvisited` that
 * this reaches, and removes them. What they defer is never checked.
 */
function checkExprsVisitedByDeferredMessages(checker: Checker, file: FileId, unvisited: Pinned<Vec<[u32, ExprId]>>): void {
  const all = checker.task.diagnostics.all();
  const reporteds = checker.reported.all();
  const callbacks = pinned(new Records<Reported>());
  {
    for (const reported of reporteds) {
      if (reported.deferred === null) continue;
      callbacks.push(reported.clone());
    }
    for (const [, item] of all) {
      if (item.deferred === null) continue;
      callbacks.push(item.clone());
    }
  }
  if (callbacks.length === 0) return;
  const saves = checker.saveDeferredDiagnostics;
  checker.saveDeferredDiagnostics = false as boolean;
  for (const callback of callbacks.all()) {
    pinned(callDeferredDiagnostic(checker, callback));
  }
  checker.saveDeferredDiagnostics = saves;
  const reported = checker.reported.length;
  for (;;) {
    const drainFrom = unvisited.drainFrom(0);
    const yes = pinned(new Vec<[u32, u32]>());
    const no = pinned(new Vec<[u32, u32]>());
    for (const item of drainFrom) {
      if (cachedTypeOfExpr(checker, file, item[1]) !== null) {
        yes.push(item);
      } else {
        no.push(item);
      }
    }
    unvisited.become(no);
    if (yes.length === 0) break;
    for (const ye of yes.all()) {
      checkExpression(checker, file, ye[1]);
    }
  }
  const since = pinned(checker.reported.splitOff(reported));
  since.retain((d): boolean => d.deferred === null);
  checker.reported.add(since.all());
  since.length = 0;
  const hir = checkerHir(checker, file);
  const old = pinned(checker.deferredNodes.moved());
  checker.deferredNodes.become(VecDeque.default<ExprId>());
  for (const deferred of pinned(old.all.splitOff(old.head)).all()) {
    const neverChecked = pinned(new Vec<[u32, [u32, u32]]>());
    const uncheckedExprs = pinned(new Vec<u32>());
    const kind = hir.exprs[deferred].kind;
    matched: {
      let c: CallId;
      arm: {
        switch (kind.kind) {
          case ExprKindTag.Fn: {
            const func = kind.value;
            const body = hir.fns[func].body;
            switch (body.kind) {
              case FnBodyKind.None:
                break;
              case FnBodyKind.Expr: {
                if (cachedTypeOfExpr(checker, file, body.value) !== null) break;
                const e = body.value;
                neverChecked.push([hir.node<ExprId>(e, exprIdToNode), [startOf(checker, file, e), endOfExpr(checker, file, e)]]);
                break;
              }
              case FnBodyKind.Block: {
                const statements = body.value;
                const range: [usize, usize] = statements.range();
                const ids = hir.ids;
                const from = range[0];
                const to = range[1];
                for (let i = from; i < to; i++) {
                  const s = stmtIdFrom(ids[i]);
                  neverChecked.push([hir.node<StmtId>(s, stmtIdToNode), [hir.stmts[s].start, hir.stmts[s].loc.end]]);
                }
                break;
              }
            }
            break matched;
          }
          case ExprKindTag.Class: {
            const class_ = kind.value;
            const self = hir.classes[class_].members;
            const from = self.start;
            const end = (self.start + self.len) >>> 0;
            for (let i = from; i < end; i++) {
              const m = memberIdFrom(i);
              const node = hir.node<MemberId>(m, memberIdToNode);
              neverChecked.push([node, [hir.start(node), endOfNode(checker, file, node)]]);
            }
            break matched;
          }
          case ExprKindTag.Unary:
            uncheckedExprs.push(kind.operand);
            break matched;
          case ExprKindTag.Call:
            c = kind.value;
            break arm;
          case ExprKindTag.New:
            c = kind.value;
            break arm;
          case ExprKindTag.TaggedTemplate:
            c = kind.value;
            break arm;
          case ExprKindTag.As: {
            const ty = kind.ty;
            if (checker.p.typeNodeTypes.get(checker.task, [file, ty]) === null) {
              const range = hir.types[ty].pos;
              const range2 = endOfTypeNode(checker, file, ty);
              neverChecked.push([hir.node<TypeNodeId>(ty, typeNodeIdToNode), [range, range2]]);
            }
            break matched;
          }
          case ExprKindTag.Jsx: {
            const range = startOf(checker, file, deferred);
            const range2 = endOfExpr(checker, file, deferred);
            neverChecked.push([hir.node<ExprId>(deferred, exprIdToNode), [range, range2]]);
            break matched;
          }
          default:
            break matched;
        }
        unreachable();
      }
      const range = hir.calls[c].args.range();
      const ids = hir.ids;
      const from = range[0];
      const to = range[1];
      for (let i = from; i < to; i++) {
        uncheckedExprs.push(exprIdFrom(ids[i]));
      }
    }
    for (const e of uncheckedExprs.all()) {
      if (cachedTypeOfExpr(checker, file, e) === null) {
        const range = startOf(checker, file, e);
        const range2 = endOfExpr(checker, file, e);
        neverChecked.push([hir.node<ExprId>(e, exprIdToNode), [range, range2]]);
      }
    }
    const all: Lasting<[u32, [u32, u32]][]> = neverChecked.all();
    for (const [node, range] of all) {
      neverCheckUnlessVisitedByQuery(checker, file, node, range);
    }
  }
}

/**
 * `checkNodeDeferred`. `links.deferredNodes` belongs to the node's file and is in call order,
 * no matter which file was being checked at the time. So nodes evaluated on demand before
 * their file's `checkSourceFile` come first. `Program.deferredNodes` stores them until then.
 */
export function checkNodeDeferred(self: Checker, file: FileId, e: ExprId): void {
  "use inline";
  if (self.task.file !== file) {
    checkNodeOfAnotherFileDeferred(self, file, e);
    return;
  }
  if (!self.isTypeChecked && self.isDeferredNode.insert(e)) self.deferredNodes.all.push(e);
}

/**
 * `checkNodeDeferred(node)` at the end of `checkTypeParameter`, for the type parameters
 * `params` of the class expression `e`. It comes before whatever the heritage clauses defer,
 * and before the class. Only `in` and `out` have a deferred check. A class that another file's
 * check has deferred has one entry.
 */
function checkTypeParametersNodeDeferred(self: Checker, file: FileId, e: ExprId, params: Span<TypeParamId>): void {
  const hir = checkerHir(self, file);
  if (self.task.file === file && !self.isTypeChecked) {
    if (!self.isDeferredNode.has(e) && !self.deferredTypeParameters.all().some(x => x[0] === e)) {
      const from = params.start;
      const end = (params.start + params.len) >>> 0;
      if (anyFrom(from, end, i => (hir.typeParams[typeParamIdFrom(i)].flags & (FLAGS_IN | FLAGS_OUT)) !== 0)) {
        self.deferredTypeParameters.push([e, false]);
        self.deferredNodes.all.push(e);
      }
    }
  }
}

/** `checkDeferredNodes`: nodes deferred in the meantime are appended to the queue. */
function checkDeferredNodes(self: Checker, file: FileId): void {
  for (let e: ExprId | null = self.deferredNodes.popFront(); e !== null; e = self.deferredNodes.popFront()) {
    idleBetweenStatements(self);
    if (self.task.getWasDiscarded()) return;
    const saved = enterSourceElement(self, { kind: CurrentNodeKind.Expr, first: file, second: e });
    checkDeferredNode(self, file, e);
    self.currentSourceElement = saved;
  }
}

/**
 * `checkSourceElement`: `c.currentNode = node`, `c.instantiationCount = 0`. Returns
 * `saveCurrentNode`.
 */
export function enterSourceElement(self: Checker, node: CurrentNode): CurrentNode | null {
  "use inline";
  self.instantiationCount = 0;
  const old = self.currentSourceElement;
  self.currentSourceElement = node;
  return old;
}

/** `checkDeferredNode` */
function checkDeferredNode(self: Checker, file: FileId, e: ExprId): void {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  {
    let c: CallId;
    arm: {
      switch (kind.kind) {
        case ExprKindTag.Fn: {
          const func = kind.value;
          if (isLeftOut(self, file, func)) return;
          const func2 = kind.value;
          // `checkFunctionExpressionOrObjectLiteralMethodDeferred`, `checkAccessorDeclaration`
          const outer = self.functionWithoutParameterTypes;
          if (isCheckedBeforeFailedCall(self, file, e, func2)) self.functionWithoutParameterTypes = [file, func2];
          const kind2 = hir.fns[func2].kind;
          if (kind2 === FnKind.Getter || kind2 === FnKind.Setter) {
            if (!checkGrammarFunctionLikeDeclaration(self, file, func2) && !checkGrammarAccessor(self, file, func2)) {
              const parentOfExpr = checkerBound(self, file).parentOfExpr(e);
              if (parentOfExpr.kind === ParentKind.Prop) {
                const p = parentOfExpr.value;
                checkGrammarComputedPropertyName(self, file, hir.props[p].key);
              }
            }
            checkSignatureDeclaration(self, file, func2);
            const parentOfExpr = checkerBound(self, file).parentOfExpr(e);
            if (parentOfExpr.kind === ParentKind.Prop) {
              const p = parentOfExpr.value;
              if (!fileInPropModifiers(hir, p).isEmpty()) {
                checkAccessorPair(self, file, { kind: DeclKind.Property, value: p });
              }
            }
          }
          checkGetterReturnsAValue(self, file, func2);
          const kind3 = hir.fns[func2].kind as FnKind;
          if (kind3 === FnKind.Getter || kind3 === FnKind.Setter) {
            // `checkAccessorDeclaration`: `getTypeOfAccessors` of the symbol, whose getter comes first.
            const parentOfExpr = checkerBound(self, file).parentOfExpr(e);
            if (parentOfExpr.kind === ParentKind.Prop) {
              const p = parentOfExpr.value;
              const getter = hir.props[p].kind === PropKind.Setter ? accessorOfLiteral(self, file, p, PropKind.Getter) : null;
              typeOfLiteralProp(self, file, getter ?? p);
            }
          } else if (typeNodeIdIsNone(hir.fns[func2].ret)) {
            returnTypeOfFn(self, file, func2);
          }
          checkAllCodePathsInNonVoidFunctionReturnOrThrow(self, file, func2);
          checkFunctionBody(self, file, func2);
          self.functionWithoutParameterTypes = outer;
          return;
        }
        case ExprKindTag.Class: {
          const class_ = kind.value;
          // `checkTypeParameterDeferred`, `checkClassExpressionDeferred`
          // `null` means the class has a single entry that covers both.
          const all = self.deferredTypeParameters.all();
          let found: One<[u32, boolean]> | null = null;
          for (let i = 0; i < all.length; i++) {
            if (all[i][0] === e) {
              found = oneOf(all, i);
              break;
            }
          }
          const it: One<[u32, boolean]> | null = found;
          let isSecond: boolean | null;
          if (it !== null) {
            const old = it[0][1];
            it[0] = [it[0][0], true];
            isSecond = old;
          } else {
            isSecond = null;
          }
          if (isSecond !== true) {
            const symbol = checkerBound(self, file).classSymbol[class_];
            checkTypeParametersDeferred(self, file, symbol, hir.classes[class_].typeParams, false);
          }
          if (isSecond !== false) {
            // `checkClassLikeDeclaration` begins with it. Here no query is in progress.
            if (!hir.classes[class_].modifiers.isEmpty()) checkGrammarClassLikeDeclaration(self, file, class_);
            checkMembers(self, file, hir.classes[class_].members);
            return;
          }
          return;
        }
        case ExprKindTag.Jsx: {
          const jsx = kind.value;
          checkJsxElementDeferred(self, file, jsx);
          return;
        }
        case ExprKindTag.As:
          checkAssertionDeferred(self, file, e, kind.expr, kind.ty);
          return;
        case ExprKindTag.Unary:
          // `checkVoidExpression`
          checkExpression(self, file, kind.operand);
          return;
        case ExprKindTag.Call:
          c = kind.value;
          break arm;
        case ExprKindTag.New:
          c = kind.value;
          break arm;
        case ExprKindTag.TaggedTemplate:
          c = kind.value;
          break arm;
        default:
          return;
      }
      unreachable();
    }
    // `resolveUntypedCall`
    const range = hir.calls[c].args.range();
    const all = hir.ids;
    const from = range[0];
    const to = range[1];
    for (let i = from; i < to; i++) {
      checkExpression(self, file, exprIdFrom(all[i]));
    }
    // `checkExpression(node.Template)`
    if ((hir.exprs[e].kind as ExprKind).kind === ExprKindTag.TaggedTemplate) {
      checkTemplateSpans(self, file, hir.calls[c].args);
    }
  }
}

/** `checkBlock` of an `IsFunctionOrModuleBlock` */
function checkFunctionOrModuleBlock(self: Checker, file: FileId, statements: IdList<StmtId>): void {
  "use inline";
  const saveFlowAnalysisDisabled = self.flowAnalysisDisabled.length;
  checkSourceElements(self, file, statements);
  self.flowAnalysisDisabled.truncate(saveFlowAnalysisDisabled);
}

/** `checkSourceElement(node.Body())`, `checkExpressionCached(node.Body())` */
function checkFunctionBody(self: Checker, file: FileId, func: FnId): void {
  if (isLeftOut(self, file, func)) return;
  const function_ = checkerHir(self, file).fns[func];
  // `checkBlock`
  if (function_.body.kind === FnBodyKind.Block) checkGrammarFunctionBodyInAmbientContext(self, file, func);
  const body = function_.body;
  switch (body.kind) {
    case FnBodyKind.Block: {
      const statements = body.value;
      if (function_.kind === FnKind.StaticBlock) {
        // A static block isn't function-like.
        checkSourceElements(self, file, statements);
        return;
      }
      checkFunctionOrModuleBlock(self, file, body.value);
      return;
    }
    case FnBodyKind.Expr: {
      const e = body.value;
      checkExpression(self, file, e);
      checkReturnedBody(self, file, func, e);
      return;
    }
    case FnBodyKind.None:
      return;
  }
}

/**
 * True if the function `e` is an argument of a call that fails. `inferTypeArguments` calls `checkNodeDeferred` for it
 * under `CheckModeSkipContextSensitive`, before `getCandidateForOverloadFailure` does for the call, whose deferred
 * check is the one that assigns types to the function's parameters.
 */
function isCheckedBeforeFailedCall(self: Checker, file: FileId, e: ExprId, func: FnId): boolean {
  const hir = checkerHir(self, file);
  const parentOfExpr = checkerBound(self, file).parentOfExpr(e);
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const call = parentOfExpr.value;
  const kind = hir.exprs[call].kind;
  if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New)) return false;
  const c = kind.value;
  // With another number of arguments or type arguments, `resolveCall` doesn't check any of them.
  let holds: boolean = hir.calls[c].callee !== e;
  if (holds) {
    const reported: Pinned<Records<Reported>> | null = self.p.callDiagnostics.get(self.task, [file, call]);
    if (reported !== null) {
      const all = reported.all();
      let found: boolean = false;
      for (const item of all) {
        const code = item.code;
        let holds: boolean;
        switch (code) {
          case 2554:
          case 2555:
          case 2556:
          case 2557:
          case 2558:
          case 2575:
          case 2743:
            holds = true;
            break;
          default:
            holds = false;
        }
        if (holds) {
          found = true;
          break;
        }
      }
      holds = !found;
    } else {
      holds = false;
    }
  }
  return (
    holds &&
    isContextSensitive(self, file, e) &&
    contextCheckedUnderTaint(self, file, func) === null &&
    self.p.contextChecked.get(self.task, [file, func]) === null
  );
}

/**
 * In tsc, the check of a later file gets there after the check of `file`. The order of the deferred nodes decides where
 * a cycle is entered.
 */
function checkNodeOfAnotherFileDeferred(self: Checker, file: FileId, e: ExprId): void {
  "use noinline";
  const files = self.files;
  const rank = files.rankOfFile(file);
  const file2 = self.task.file;
  if (file2 === null || files.rankOfFile(file2) < rank) {
    self.p.deferredNodes.insert(self.task, [file, e], true, newStored());
    return;
  }
  if (!isCheckedForGood(self, file)) {
    self.nodesDeferredInEarlierFiles.insert([file, e]);
  }
}

/** `checkDecorators` */
function checkDecorators(self: Checker, file: FileId, owner: DecoratorOwner, modifiers: Span<ModifierId>): void {
  for (const modifier of fileInModifierList(checkerHir(self, file), modifiers)) {
    const kind = modifier.kind;
    if (kind.kind === ModifierKindTag.Decorator) {
      checkDecoratorIfAllowed(self, file, owner, kind.value);
    }
  }
}

/** `checkDecorators` returns before it checks the decorators of a node that can't be decorated. */
function checkDecoratorIfAllowed(self: Checker, file: FileId, owner: DecoratorOwner, e: ExprId): void {
  const list = checkerBound(self, file).rejectedDecorators;
  if ((list !== null ? list.all() : []).includes(e)) {
    neverCheck(self, file, startOf(self, file, e), endOfExpr(self, file, e));
    return;
  }
  checkDecorator(self, file, owner, e);
}

/** `checkTypeParameters`: 2300 2706. */
function checkTypeParameters(self: Checker, file: FileId, typeParams: Span<TypeParamId>): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const symbols = bound.typeParamSymbol;
  let seenDefault: boolean = false;
  const from = typeParams.start;
  const end = (typeParams.start + typeParams.len) >>> 0;
  const count = end - from;
  for (let index = 0; index < count; index++) {
    const tp = typeParamIdFrom(from + index);
    checkTypeParameter(self, file, tp);
    if (typeNodeIdIsSome(hir.typeParams[tp].default_)) {
      seenDefault = true;
      checkTypeParametersNotReferenced(self, file, hir.typeParams[tp].default_, typeParams, index);
    } else if (seenDefault) {
      errorAt(self, [file, hir.typeParams[tp].start, endOfTypeParam(self, file, tp)], 2706, []);
    }
    const symbol = symbols[tp];
    const fromStart = typeParams.start;
    const end = (typeParams.start + typeParams.len) >>> 0;
    const count2 = Math.min(end - fromStart, index);
    if (
      symbolIdIsSome(symbol) &&
      bound.symbol(symbol).decls.length > 1 &&
      anyFrom(0, count2, i => symbols[typeParamIdFrom(fromStart + i)] === symbol)
    ) {
      reportOnDeclarationName(self, file, { kind: DeclKind.TypeParam, value: tp }, 2300);
    }
  }
}

/**
 * `checkTypeParametersNotReferenced`: 2744, for the nodes in the default `root` of the type
 * parameter at `index`.
 */
function checkTypeParametersNotReferenced(
  self: Checker,
  file: FileId,
  root: TypeNodeId,
  typeParams: Span<TypeParamId>,
  index: usize,
): void {
  const hir = checkerHir(self, file);
  const references = pinned(new Vec<u32>(64));
  visit(hir, hir.node<TypeNodeId>(root, typeNodeIdToNode), references);
  for (const node of references.all()) {
    // `getTypeFromTypeReference`, which comes before `getConditionalFlowTypeOfType`.
    const t = typeFromNode(self, file, node);
    const data2 = data(self, t);
    const t2 = data2.it.kind === TypeDataKind.Substitution ? data2.it.base : t;
    const from = typeParams.start;
    const end = (typeParams.start + typeParams.len) >>> 0;
    const from2 = from + index;
    if (anyFrom(from2, end, i => typeParam(self, file, typeParamIdFrom(i)) === t2))
      error<TypeNodeId>(self, file, node, 2744, [], typeNodeIdToNode);
  }
}

function visit(hir: Pinned<FileInInArena>, node: Node, references: Pinned<Vec<TypeNodeId>>): void {
  const data = hir.data(node);
  if (data.kind === NodeDataKind.Type) {
    const t = data.value;
    const kind = hir.types[t].kind;
    if (kind.kind === TypeNodeKindTag.Ref && kind.name.len === 1) references.push(t);
  }
  hir.forEachChild(node, child => {
    visit(hir, child, references);
    return false;
  });
}

/** `checkTypeParameter` */
function checkTypeParameter(self: Checker, file: FileId, tp: TypeParamId): void {
  const decl = checkerHir(self, file).typeParams[tp];
  if (!decl.modifiers.isEmpty()) checkGrammarModifiers<TypeParamId>(self, file, tp, typeParamIdToNode);
  checkTypeNode(self, file, decl.constraint);
  checkTypeNode(self, file, decl.default_);
  const ty = typeParam(self, file, tp);
  baseConstraint(self, ty);
  checkTypeParameterDefault(self, file, tp, ty);
  checkTypeNameIsReserved<TypeParamId>(self, file, tp, decl.name, 2368, typeParamIdToNode);
}

/** `checkSignatureDeclaration` */
function checkSignatureDeclaration(checker: Checker, file: FileId, func: FnId): void {
  if (isLeftOut(checker, file, func)) return;
  const hir = checkerHir(checker, file);
  switch (hir.fns[func].kind) {
    case FnKind.FunctionType:
    case FnKind.Decl:
    case FnKind.ConstructorType:
    case FnKind.CallSignature:
    case FnKind.Constructor:
    case FnKind.ConstructSignature:
      checkGrammarFunctionLikeDeclaration(checker, file, func);
      break;
  }
  checkTypeParameters(checker, file, hir.fns[func].typeParams);
  const saved = checker.currentSourceElement;
  if (paramIdIsSome(hir.fns[func].thisParam)) {
    enterSourceElement(checker, {
      kind: CurrentNodeKind.Node,
      first: file,
      second: hir.node<ParamId>(hir.fns[func].thisParam, paramIdToNode),
    });
    checkParameter(checker, file, func, hir.fns[func].thisParam);
    typeOfThisParameter(checker, file, func);
  }
  const self = hir.fns[func].params;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  for (let i = from; i < end; i++) {
    const p = paramIdFrom(i);
    enterSourceElement(checker, { kind: CurrentNodeKind.Node, first: file, second: hir.node<ParamId>(p, paramIdToNode) });
    checkParameter(checker, file, func, p);
  }
  checker.currentSourceElement = saved;
  checkSignatureImplicitlyAny(checker, file, func);
  checkTypeNode(checker, file, hir.fns[func].ret);
  checkGeneratorReturnType(checker, file, func);
  checkAsyncFunctionReturnType(checker, file, func);
  checkGeneratorReturnAnnotation(checker, file, func);
  checkFullSignature(checker, file, func);
}

/** `checkParameter` */
function checkParameter(self: Checker, file: FileId, func: FnId, p: ParamId): void {
  const hir = checkerHir(self, file);
  const node = hir.params[p];
  const kind = hir.fns[func].kind;
  if (!fileInParamModifiers(hir, p).isEmpty()) checkGrammarModifiers<ParamId>(self, file, p, paramIdToNode);
  const list = hir.decorators;
  const all: Lasting<[DecoratorOwner, u32][]> = list !== null ? list.all() : [];
  for (const [owner, decorator] of all) {
    if (equalsDecoratorOwner(owner, { kind: DecoratorOwnerKind.Param, value: p })) checkDecoratorIfAllowed(self, file, owner, decorator);
  }
  checkTypeNode(self, file, node.ty);
  const kind2 = hir.pats[node.pat].kind;
  const name = kind2.kind === PatKindTag.Ident ? kind2.value : ATOM_NONE;
  // `NodeIsPresent(fn.Body())`: present in the source, whether or not it is stored.
  const body = hasBody(hir.fns[func]);
  const kind3 = hir.pats[node.pat].kind;
  const isPattern = kind3.kind === PatKindTag.Object || kind3.kind === PatKindTag.Array;
  if (p !== hir.fns[func].thisParam) {
    // `checkExpressionCached(initializer)`: a loop that's being analyzed is hidden from it.
    const check_ = (c: Checker): boolean => {
      const exits = checkNameAndInitializer(c, file, node.pat, node.default_, !body)[0];
      if (!exits) checkParameterInitializer(c, file, p);
      return exits;
    };
    const exits = self.flowLoops.length === 0 ? check_(self) : self.outsideFlowLoops(check_);
    if (exits) error<ParamId>(self, file, p, 2371, [], paramIdToNode);
  }
  if ((node.flags & FLAGS_PARAMETER_PROPERTY) !== 0) {
    if (shouldCheckErasableSyntax(self, file)) error<ParamId>(self, file, p, 1294, [], paramIdToNode);
    if (!(kind === FnKind.Constructor && body)) error<ParamId>(self, file, p, 2369, [], paramIdToNode);
    if (kind === FnKind.Constructor && name === constructor) error<PatId>(self, file, node.pat, 2398, [], patIdToNode);
  }
  // `fn.Body() != nil`, which holds for a block whose `{` is missing.
  if (
    exprIdIsNone(node.default_) &&
    (node.flags & FLAGS_OPTIONAL) !== 0 &&
    isPattern &&
    (body || (hir.fns[func].flags & FLAGS_MISSING_BODY) !== 0)
  )
    error<ParamId>(self, file, p, 2463, [], paramIdToNode);
  if (name === KNOWN_this && p !== hir.fns[func].thisParam) {
    error<ParamId>(self, file, p, 2680, [{ kind: ArgKind.Atom, value: name }], paramIdToNode);
  }
  if (name === KNOWN_this && (node.flags & FLAGS_REPARSED) === 0) {
    switch (kind) {
      case FnKind.Constructor:
      case FnKind.ConstructSignature:
      case FnKind.ConstructorType:
        error<ParamId>(self, file, p, 2681, [], paramIdToNode);
        break;
      case FnKind.Arrow:
        error<ParamId>(self, file, p, 2730, [], paramIdToNode);
        break;
      case FnKind.Getter:
      case FnKind.Setter:
        error<ParamId>(self, file, p, 2784, [], paramIdToNode);
        break;
    }
  }
  if ((node.flags & FLAGS_REST) !== 0 && !isPattern) checkRestParameterType(self, file, func, p);
}

/**
 * True if `assignParameterType` adds `undefined` for the `?` of `func`'s parameter `p`. It
 * only assigns the parameters of a context sensitive function expression or method.
 */
export function isOptionalInAssignParameterType(self: Checker, file: FileId, func: FnId, p: ParamId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const param = hir.params[p];
  const f = hir.fns[func];
  const holds =
    (param.flags & FLAGS_OPTIONAL) !== 0 &&
    typeNodeIdIsNone(param.ty) &&
    exprIdIsNone(param.default_) &&
    f.typeParams.isEmpty() &&
    (f.kind === FnKind.Expr || f.kind === FnKind.Arrow || f.kind === FnKind.Method);
  return holds && bound.fns[func].owner.kind === FnOwnerKind.Expr;
}

/** The end of `checkParameter`: 2370. */
export function checkRestParameterType(self: Checker, file: FileId, func: FnId, p: ParamId): void {
  let ty: TypeId = typeOfParam(self, file, p);
  // `assignParameterType`: by the time it's checked, a parameter of a context sensitive
  // function expression already has the `undefined` for its `?`.
  if (isOptionalInAssignParameterType(self, file, func, p)) ty = optional(self, ty);
  const ty2 = reduced(self, ty);
  if (!isAssignable(self, ty2, readonlyArrayOf(self, TYPE_ID_ANY))) error<ParamId>(self, file, p, 2370, [], paramIdToNode);
}

/** `shouldCheckErasableSyntax` */
function shouldCheckErasableSyntax(self: Checker, file: FileId): boolean {
  return moduleOptions(self, file).erasableSyntaxOnly && !checkerHir(self, file).isJs;
}

/**
 * From `checkAssertion`: reports 1294 for `<T>operand`, from the `<` up to
 * `node.Expression().Pos()`.
 */
function checkErasableTypeAssertion(self: Checker, file: FileId, e: ExprId, operand: ExprId): void {
  const hir = checkerHir(self, file);
  const start = startInsideParentheses(self, file, e);
  const operandStart = startOf(self, file, operand);
  if (start < operandStart && shouldCheckErasableSyntax(self, file)) {
    const end = skipTriviaBack(cowDeref_U8s(hir.text), operandStart) >>> 0;
    errorAt(self, [file, start, end], 1294, []);
  }
}

/** `checkFunctionOrMethodDeclaration`: the body isn't deferred. */
function checkFunctionOrMethodDeclaration(self: Checker, file: FileId, func: FnId): void {
  if (fnIdIsNone(func) || isLeftOut(self, file, func)) return;
  const hir = checkerHir(self, file);
  checkSignatureDeclaration(self, file, func);
  checkFunctionOrConstructorSymbolsOf(self, file, { kind: DeclKind.Fn, value: func });
  checkFunctionBody(self, file, func);
  checkAllCodePathsInNonVoidFunctionReturnOrThrow(self, file, func);
  if (typeNodeIdIsNone(hir.fns[func].ret) && (hir.fns[func].flags & FLAGS_GENERATOR) !== 0 && hir.fns[func].body.kind !== FnBodyKind.None) {
    returnTypeOfFn(self, file, func);
  }
}

/**
 * The part of `checkVariableLikeDeclaration` from `node.Name()` to the initializer, for a
 * parameter or a binding element. `isBodiless` means the declaration belongs to a parameter
 * of a function without a body. Returns true where tsgo reports TS2371 and returns early. The
 * caller reports it on its own node. Also returns the result of `checkBindingName`.
 */
function checkNameAndInitializer(
  self: Checker,
  file: FileId,
  name: PatId,
  initializer: ExprId,
  isBodiless: boolean,
): [boolean, TypeId | null] {
  const exits = isBodiless && exprIdIsSome(initializer);
  // Binding pattern elements are checked before the early return. An identifier's type is
  // resolved after it.
  let typeOfName: TypeId | null = null;
  if (!exits || checkerHir(self, file).pats[name].kind.kind !== PatKindTag.Ident)
    typeOfName = checkBindingName(self, file, name, isBodiless);
  if (exits || isBindingPatternInAmbientOrTypeNode(self, file, name)) leaveUnvisited(self, file, initializer);
  else checkExpression(self, file, initializer);
  return [exits, typeOfName];
}

/**
 * `IsBindingPattern(name) && isInAmbientOrTypeNode(node)`, for `name`'s declaration `node`. If
 * true, `checkVariableLikeDeclaration` returns before it validates the initializer.
 */
export function isBindingPatternInAmbientOrTypeNode(self: Checker, file: FileId, name: PatId): boolean {
  const hir = checkerHir(self, file);
  const holds =
    patIdIsSome(name) && holdsFor(hir.pats[name].kind, kind => kind.kind === PatKindTag.Object || kind.kind === PatKindTag.Array);
  return holds && hir.isInAmbientOrTypeNode(hir.node<PatId>(name, patIdToNode));
}

/** Records that the check of `e`'s parent returns before it checks `e`. */
export function leaveUnvisited(self: Checker, file: FileId, e: ExprId): void {
  "use inline";
  if (exprIdIsSome(e) && !self.isCheckingInFlowLoop) {
    const start = startOf(self, file, e);
    self.unvisitedExprs.push([start, e]);
  }
}

/**
 * `checkVariableLikeDeclaration`, the part for `node.Name()`: a name, or the elements of a
 * pattern (`checkBindingElement`). Returns what `getTypeOfSymbol` returns for a name.
 */
function checkBindingName(self: Checker, file: FileId, pat: PatId, isBodiless: boolean): TypeId | null {
  if (patIdIsNone(pat) || isStackLow(self)) return null;
  const hir = checkerHir(self, file);
  const kind = hir.pats[pat].kind;
  switch (kind.kind) {
    case PatKindTag.Missing:
      break;
    case PatKindTag.Ident: {
      const name = kind.value;
      const cuts = interruptions(self);
      const ty = typeOfPat(self, file, pat);
      const interruptions2 = interruptions(self);
      const isComplete = cuts[0] === interruptions2[0] && cuts[1] === interruptions2[1] && cuts[2] === interruptions2[2];
      reportOnCircularPat(self, file, pat);
      checkCollisionsForDeclarationName<PatId>(self, file, pat, name, patIdToNode);
      return isComplete ? ty : null;
    }
    case PatKindTag.Object: {
      const props = kind.value;
      checkEmptyBindingPattern(self, file, pat);
      const saved = self.currentSourceElement;
      const from = props.start;
      const end = (props.start + props.len) >>> 0;
      const count = end - from;
      for (let i = 0; i < count; i++) {
        const p = patPropIdFrom(from + i);
        enterSourceElement(self, { kind: CurrentNodeKind.Node, first: file, second: hir.node<PatPropId>(p, patPropIdToNode) });
        if (hir.patProps[p].isRest && !hasParseDiagnostics(hir)) {
          const isLast = i + 1 === props.len;
          const isNamed = hir.patProps[p].key.kind !== PropKeyKind.None;
          checkGrammarRestElement(self, file, hir.patProps[p].value, isLast, isNamed, hir.patProps[p].default_);
        }
        const name = hir.patProps[p].value;
        const prop = hir.patProps[p];
        if (isBodiless && isRenamedBindingElement(self, file, p)) {
          if (!self.isCheckingInFlowLoop) {
            self.renamedBindingElementsInTypes.push(p);
            const key = prop.key;
            if (key.kind === PropKeyKind.Computed) {
              const key2 = key.value;
              self.unvisitedExprs.push([prop.keyPos, key2]);
            }
          }
          leaveUnvisited(self, file, prop.default_);
          continue;
        }
        const key = prop.key;
        if (key.kind === PropKeyKind.Computed) {
          const key2 = key.value;
          checkExpression(self, file, key2);
        }
        checkBindingElementAccessibility(self, file, pat, name);
        // "For a commonjs `const x = require`, validate the alias and exit"
        if (hir.pats[name].kind.kind === PatKindTag.Ident && checkerBound(self, file).requiredBy(hir, name) !== null) continue;
        const [exits, typeOfName] = checkNameAndInitializer(self, file, name, prop.default_, isBodiless);
        if (exits) error<PatId>(self, file, name, 2371, [], patIdToNode);
        checkBindingElementInitializer(self, file, name, prop.default_, typeOfName);
      }
      self.currentSourceElement = saved;
      break;
    }
    case PatKindTag.Array: {
      const elems = kind.value;
      checkEmptyBindingPattern(self, file, pat);
      const saved = self.currentSourceElement;
      const from = elems.start;
      const end = (elems.start + elems.len) >>> 0;
      const count = end - from;
      for (let i = 0; i < count; i++) {
        const e = patElemIdFrom(from + i);
        enterSourceElement(self, { kind: CurrentNodeKind.Node, first: file, second: hir.node<PatElemId>(e, patElemIdToNode) });
        if (hir.patElems[e].isRest && !hasParseDiagnostics(hir)) {
          const isLast = i + 1 === elems.len;
          checkGrammarRestElement(self, file, hir.patElems[e].pat, isLast, false, hir.patElems[e].default_);
        }
        checkBindingElementAccessibility(self, file, pat, hir.patElems[e].pat);
        // "For a commonjs `const x = require`, validate the alias and exit"
        if (
          hir.pats[hir.patElems[e].pat].kind.kind === PatKindTag.Ident &&
          checkerBound(self, file).requiredBy(hir, hir.patElems[e].pat) !== null
        )
          continue;
        const name = hir.patElems[e].pat;
        const default_ = hir.patElems[e].default_;
        const [exits, typeOfName] = checkNameAndInitializer(self, file, name, default_, isBodiless);
        if (exits) error<PatId>(self, file, name, 2371, [], patIdToNode);
        checkBindingElementInitializer(self, file, name, default_, typeOfName);
      }
      self.currentSourceElement = saved;
      break;
    }
  }
  return null;
}

/** True if the pattern element `p` has a `PropertyName` and a name: `{ a: b }`, not `{ a }`. */
export function isRenamedBindingElement(self: Checker, file: FileId, p: PatPropId): boolean {
  const hir = checkerHir(self, file);
  return hir.pats[hir.patProps[p].value].kind.kind === PatKindTag.Ident && hir.pats[hir.patProps[p].value].pos !== hir.patProps[p].keyPos;
}

/**
 * True if `checkVariableLikeDeclaration` returns before `getTypeOfSymbol` for the parameter or
 * the binding element whose name is the identifier `name`. That happens if it's part of a
 * parameter of a function without a body, and it's renamed or has an initializer.
 */
export function returnsBeforeTypeOfSymbol(self: Checker, file: FileId, name: PatId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const patParent = rootDeclaration(bound, name);
  if (patParent.kind !== PatParentKind.Param) return false;
  const root = patParent.value;
  const func = bound.paramFn[root];
  if (!(fnIdIsSome(func) && !hasBody(hir.fns[func]))) return false;
  const declaration = bound.patParent[name];
  return (
    (declaration.kind === PatParentKind.Prop && isRenamedBindingElement(self, file, declaration.second)) ||
    exprIdIsSome(patParentInitializer(declaration, hir))
  );
}

/** `checkVariableDeclarationList`, `checkVariableDeclaration`. `parent` is `node.Parent.Kind`. */
function checkVariableDeclarationList(self: Checker, file: FileId, decls: Span<VarDeclId>, parent: Kind): void {
  const saved = self.currentSourceElement;
  const from = decls.start;
  const end = (decls.start + decls.len) >>> 0;
  for (let i = from; i < end; i++) {
    const d = varDeclIdFrom(i);
    enterSourceElement(self, {
      kind: CurrentNodeKind.Node,
      first: file,
      second: checkerHir(self, file).node<VarDeclId>(d, varDeclIdToNode),
    });
    checkGrammarVariableDeclaration(self, file, d, parent);
    checkVariableDeclaration(self, file, d, parent === Kind.ForInStatement);
  }
  self.currentSourceElement = saved;
}

/** Checks a loop's initializer, which is a `VariableDeclarationList` or an expression. */
function checkForInitializer(self: Checker, file: FileId, initializer: StmtId, parent: Kind): void {
  const stmtId = stmtIdSome(initializer);
  const stmtKind = stmtId !== null ? checkerHir(self, file).stmts[stmtId].kind : null;
  if (stmtKind !== null && stmtKind.kind === StmtKindTag.Var) {
    const decls = stmtKind.value;
    checkVariableDeclarationList(self, file, decls, parent);
    return;
  }
  if (stmtKind !== null && stmtKind.kind === StmtKindTag.Expr) {
    const target = stmtKind.value;
    if (parent === Kind.ForOfStatement) {
      // `checkForOfStatement`: `checkDestructuringAssignment`
      checkDestructuringAssignmentTarget(self, file, target);
      return;
    }
  }
  checkSourceElementWorker(self, file, initializer);
}

/**
 * `checkVariableLikeDeclaration` for a variable. `isInForIn` is
 * `IsForInStatement(node.Parent.Parent)`.
 */
function checkVariableDeclaration(self: Checker, file: FileId, d: VarDeclId, isInForIn: boolean): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const decl = hir.varDecls[d];
  checkTypeNode(self, file, decl.ty);
  // "For a commonjs `const x = require`, validate the alias and exit". `checkAliasSymbol`
  // begins with `resolveAlias`.
  if (patIdIsSome(decl.pat) && hir.pats[decl.pat].kind.kind === PatKindTag.Ident && bound.requiredBy(hir, decl.pat) !== null) {
    const symbol = bound.patSymbol[decl.pat];
    if (symbolIdIsSome(symbol)) resolveAlias(self, self.files.sym(file, symbol));
    return;
  }
  const typeOfName = checkBindingName(self, file, decl.pat, false);
  // "Don't validate for-in initializer as it is already an error"
  if (isInForIn) {
    leaveUnvisited(self, file, decl.init);
    return;
  }
  if (isBindingPatternInAmbientOrTypeNode(self, file, decl.pat)) leaveUnvisited(self, file, decl.init);
  else checkExpression(self, file, decl.init);
  checkVariableInitializer(self, file, d, typeOfName);
  const kind = decl.kind;
  if (kind === VarKind.Using || kind === VarKind.AwaitUsing) checkInitializerOfUsingDeclaration(self, file, d);
}

/** `checkClassLikeDeclaration` */
export function checkClassLikeDeclaration(self: Checker, file: FileId, class_: ClassId): void {
  const decl = checkerHir(self, file).classes[class_];
  checkDecorators(self, file, { kind: DecoratorOwnerKind.Class, value: class_ }, decl.modifiers);
  checkCollisionsForDeclarationName<ClassId>(self, file, class_, decl.name, classIdToNode);
  checkTypeParameters(self, file, decl.typeParams);
  const symbol = checkerBound(self, file).classSymbol[class_];
  // A class expression is checked while its holder is being resolved.
  const x = checkerBound(self, file).classOwner[class_];
  if (x.kind === ClassOwnerKind.Stmt) checkTypeParametersDeferred(self, file, symbol, decl.typeParams, false);
  else checkTypeParametersNodeDeferred(self, file, x.value, decl.typeParams);
  if (symbolIdIsSome(symbol)) {
    const sym = self.files.sym(file, symbol);
    declaredType(self, sym);
    typeOfSymbol(self, sym);
    // `getSymbolOfDeclaration(member)` is the first to request a computed name, before
    // anything requests the class's members.
    const node = checkerHir(self, file).node<ClassId>(class_, classIdToNode);
    checkObjectTypeForDuplicateDeclarations(self, file, node, decl.members, true);
    checkTypeNodes(self, file, decl.extendsArgs);
    // `getBaseConstructorTypeOfClass` checks it.
    if (!isInFlight(self, { kind: QueryKind.BaseConstructor, value: sym })) checkExpression(self, file, decl.extends_);
    checkTypeArgumentsOfBase(self, file, class_, sym);
    reportClassLikeDeclaration(self, file, class_, sym);
  } else {
    checkHeritageClauseElements(self, file, decl.implements_);
  }
  const range = decl.otherExtends.range();
  const all = checkerHir(self, file).ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const other = exprIdFrom(all[i]);
    leaveUnvisited(self, file, other);
  }
  leaveHeritageExpressionsUnvisited(self, file, decl.implements_);
  leaveHeritageExpressionsUnvisited(self, file, decl.otherImplements);
  if (symbolIdIsSome(symbol)) {
    checkClassHeritage(self, file, class_);
    checkPropertyInitialization(self, file, class_);
  }
}

/** `checkInterfaceDeclaration` */
function checkInterfaceDeclaration(self: Checker, file: FileId, interface_: InterfaceId): void {
  const decl = checkerHir(self, file).interfaces[interface_];
  checkTypeParameters(self, file, decl.typeParams);
  checkTypeNameIsReserved<InterfaceId>(self, file, interface_, decl.name, 2427, interfaceIdToNode);
  const symbol = checkerBound(self, file).interfaceSymbol[interface_];
  checkTypeParametersDeferred(self, file, symbol, decl.typeParams, false);
  if (symbolIdIsSome(symbol)) {
    checkGrammarInterfaceDeclaration(self, file, interface_);
    checkInterfaceHeritage(self, file, interface_);
    // `getMembersOfSymbol`: `checkInheritedPropertiesAreIdentical` or
    // `checkIndexConstraints` has requested the members.
    lateBoundMembers(self, self.files.sym(file, symbol), false);
  }
  const node = checkerHir(self, file).node<InterfaceId>(interface_, interfaceIdToNode);
  checkObjectTypeForDuplicateDeclarations(self, file, node, decl.members, false);
  checkBasesOfInterface(self, file, interface_);
  checkHeritageClauseElements(self, file, decl.extends_);
  leaveHeritageExpressionsUnvisited(self, file, decl.extends_);
  leaveHeritageExpressionsUnvisited(self, file, decl.otherHeritage);
  checkMembers(self, file, decl.members);
  // Its accessors may pair with those of a class it merges with.
  if (symbolIdIsSome(symbol)) {
    const files = self.files;
    if ((files.flags(files.sym(file, symbol)) & SYM_FLAGS_CLASS) >>> 0 === SYM_FLAGS_CLASS) {
      const from = decl.members.start;
      const end = (decl.members.start + decl.members.len) >>> 0;
      for (let i = from; i < end; i++) {
        const m = memberIdFrom(i);
        checkAbstractMemberOrAccessorPair(self, file, m);
      }
    }
  }
}

/** `checkTypeAliasDeclaration` */
function checkTypeAliasDeclaration(self: Checker, file: FileId, alias: AliasId): void {
  const decl = checkerHir(self, file).aliases[alias];
  checkTypeNameIsReserved<AliasId>(self, file, alias, decl.name, 2457, aliasIdToNode);
  const symbol = checkerBound(self, file).aliasSymbol[alias];
  checkTypeParameters(self, file, decl.typeParams);
  checkTypeParametersDeferred(self, file, symbol, decl.typeParams, true);
  checkIntrinsicAlias(self, file, alias);
  checkTypeNode(self, file, decl.ty);
}

/**
 * `checkSourceElements(node.Members())`, of a class, an interface or a type literal: `checkPropertyDeclaration`,
 * `checkMethodDeclaration`, `checkConstructorDeclaration`, `checkAccessorDeclaration`, `checkClassStaticBlockDeclaration`,
 * `checkSignatureDeclaration`.
 */
function checkMembers(self: Checker, file: FileId, members: Span<MemberId>): void {
  const hir = checkerHir(self, file);
  const saved = self.currentSourceElement;
  const from = members.start;
  const end = (members.start + members.len) >>> 0;
  for (let i = from; i < end; i++) {
    const m = memberIdFrom(i);
    enterSourceElement(self, { kind: CurrentNodeKind.Node, first: file, second: hir.node<MemberId>(m, memberIdToNode) });
    const member = hir.members[m];
    if (!member.modifiers.isEmpty()) checkGrammarModifiersOfMember(self, file, m);
    if (member.kind === MemberKind.IndexSignature) checkGrammarIndexSignatureParameters(self, file, m);
    checkPrivateNameInSignature(self, file, m);
    const kind = member.kind;
    matched: {
      switch (kind) {
        case MemberKind.Property:
          if (
            (member.modifiers.isEmpty() || !checkGrammarModifiers<MemberId>(self, file, m, memberIdToNode)) &&
            !checkGrammarProperty(self, file, m)
          )
            checkGrammarComputedPropertyName(self, file, member.key);
          break matched;
      }
      if (fnIdIsNone(member.func)) break matched;
      switch (kind) {
        case MemberKind.Method:
          if (!checkGrammarMethod(self, file, member.func)) {
            checkGrammarComputedPropertyName(self, file, member.key);
            if ((hir.fns[member.func].flags & FLAGS_GENERATOR) !== 0 && isIdentifierNamedConstructor(self, file, m)) {
              const class_ = specialConstructorErrorClass(self, file, m);
              error<Node>(self, file, hir.withName(hir.node<MemberId>(m, memberIdToNode)), 1368, [], nodeToNode).class_ = class_;
            }
          }
          break matched;
        case MemberKind.Getter:
        case MemberKind.Setter:
          if (!checkGrammarFunctionLikeDeclaration(self, file, member.func) && !checkGrammarAccessor(self, file, member.func))
            checkGrammarComputedPropertyName(self, file, member.key);
          if (
            isIdentifierNamedConstructor(self, file, m) &&
            kindIsClassLike(hir.withKind(hir.parent(hir.node<MemberId>(m, memberIdToNode))))
          ) {
            const class_ = specialConstructorErrorClass(self, file, m);
            error<Node>(self, file, hir.withName(hir.node<MemberId>(m, memberIdToNode)), 1341, [], nodeToNode).class_ = class_;
          }
          break matched;
      }
    }
    checkDecorators(self, file, { kind: DecoratorOwnerKind.Member, value: m }, member.modifiers);
    // `checkVariableLikeDeclaration`. The type of an index signature is the return type of
    // its signature, the same node.
    if (member.kind !== MemberKind.IndexSignature) checkTypeNode(self, file, member.ty);
    if (fnIdIsSome(member.func)) {
      checkSignatureDeclaration(self, file, member.func);
      checkGetterReturnsAValue(self, file, member.func);
    }
    if (member.kind === MemberKind.Constructor && !checkGrammarConstructorTypeParameters(self, file, member.func))
      checkGrammarConstructorTypeAnnotation(self, file, member.func);
    // `checkComputedPropertyName`
    const key = member.key;
    if (key.kind === PropKeyKind.Computed) {
      const key2 = key.value;
      if (isComputedNameNeverChecked(self, file, key2)) leaveUnvisited(self, file, key2);
      else checkExpression(self, file, key2);
    }
    if (member.kind === MemberKind.Method) checkFunctionOrConstructorSymbolsOf(self, file, { kind: DeclKind.Member, value: m });
    // `checkAccessorDeclaration`: `getTypeOfAccessors` comes before the body, whose
    // `return` requests the signature's return type, which is a separate resolution.
    const memberKind = member.kind;
    if (
      (memberKind === MemberKind.Getter || memberKind === MemberKind.Setter) &&
      symbolIdIsSome(checkerBound(self, file).memberSymbol[m]) &&
      !isLeftOut(self, file, member.func)
    ) {
      const symbol = symbolOfMember(self, file, m);
      typeOfSymbol(self, symbol);
    }
    if (fnIdIsSome(member.func)) {
      checkFunctionBody(self, file, member.func);
      checkAllCodePathsInNonVoidFunctionReturnOrThrow(self, file, member.func);
    }
    if (member.kind === MemberKind.Constructor) {
      checkFunctionOrConstructorSymbolsOf(self, file, { kind: DeclKind.Member, value: m });
      checkSuperCallInConstructor(self, file, m);
    }
    // `checkVariableLikeDeclaration`: `getTypeOfSymbol` comes before
    // `checkExpressionCached(initializer)`, unless the name is computed.
    const holds = member.kind === MemberKind.Property && member.key.kind !== PropKeyKind.Computed;
    if (holds && !isResolvedByCheckSourceElement(hir, member.ty) && symbolIdIsSome(checkerBound(self, file).memberSymbol[m])) {
      const symbol = symbolOfMember(self, file, m);
      typeOfSymbol(self, symbol);
    }
    checkExpression(self, file, member.init);
    checkPropertyInitializer(self, file, m);
    if (member.kind === MemberKind.Property) checkVariableLikeDeclaration(self, file, { kind: DeclKind.Member, value: m });
    if ((member.flags & (FLAGS_ABSTRACT | FLAGS_PRIVATE | FLAGS_PROTECTED)) !== 0) checkAbstractMemberOrAccessorPair(self, file, m);
    const memberKey = member.key;
    if (memberKey.kind === PropKeyKind.Private && kindIsClassElement(hir.withKind(hir.node<MemberId>(m, memberIdToNode))))
      setNodeLinksForPrivateIdentifierScope(self, file, m);
  }
  self.currentSourceElement = saved;
}

/** `IsIdentifier(node.Name()) && node.Name().Text() == "constructor"` */
function isIdentifierNamedConstructor(self: Checker, file: FileId, m: MemberId): boolean {
  const hir = checkerHir(self, file);
  return (
    equalsPropKey(hir.members[m].key, { kind: PropKeyKind.Name, value: constructor }) &&
    hir.withKind(hir.withName(hir.node<MemberId>(m, memberIdToNode))) === Kind.Identifier
  );
}

/**
 * The first test of `checkComputedPropertyName`: `e` is `a in b`, and `[e]` is the name of a
 * member of a type literal, a class or an interface that isn't an accessor. Its type is the
 * error type, and it isn't checked.
 */
export function isComputedNameNeverChecked(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.In && !isParenthesized(hir, e))) return false;
  const parentOfExpr = checkerBound(self, file).parentOfExpr(e);
  if (parentOfExpr.kind === ParentKind.MemberKey) {
    const m = parentOfExpr.value;
    const kind = hir.members[m].kind;
    if (!(kind === MemberKind.Getter || kind === MemberKind.Setter)) return true;
  }
  return false;
}

/**
 * `checkComputedPropertyName` of the name `[e]`. `checkComputedNames` reports 2464.
 * `checkExpression(e)` has no such test: `checkIndexConstraints` and `getTypeOfNode` check
 * `a in b`.
 */
export function checkComputedPropertyName(self: Checker, file: FileId, e: ExprId): TypeId {
  "use inline";
  if (isComputedNameNeverChecked(self, file, e)) return TYPE_ID_ERROR;
  return typeOfExpr(self, file, e);
}

/**
 * `checkPropertyDeclaration`: 1267. `checkMethodDeclaration`: 1245.
 * `checkAccessorDeclaration`: 2676, 2808. For a class member declared `abstract`, `private` or
 * `protected`.
 */
function checkAbstractMemberOrAccessorPair(self: Checker, file: FileId, m: MemberId): void {
  const hir = checkerHir(self, file);
  const member = hir.members[m];
  const name = hir.withName(hir.node<MemberId>(m, memberIdToNode));
  const isAbstract = (member.flags & FLAGS_ABSTRACT) !== 0;
  const kind = member.kind;
  let code: u32;
  switch (kind) {
    case MemberKind.Property:
      if (isAbstract && exprIdIsSome(member.init)) {
        code = 1267;
        break;
      }
      return;
    case MemberKind.Method:
      if (isAbstract && fnIdIsSome(member.func) && hasBodyNode(hir.fns[member.func])) {
        code = 1245;
        break;
      }
      return;
    case MemberKind.Getter:
    case MemberKind.Setter:
      code = 0;
      break;
    default:
      return;
  }
  if (!kindIsClassElement(hir.withKind(hir.node<MemberId>(m, memberIdToNode)))) return;
  if (code !== 0) {
    const [start, end]: [u32, u32] = getErrorRangeForNode(self, file, name);
    const text = pinned(sourceText(self, file, start, end));
    errorAt(self, [file, start, end], code, [{ kind: ArgKind.Bytes, value: text.bytes() }]);
    return;
  }
  checkAccessorPair(self, file, { kind: DeclKind.Member, value: m });
}

/**
 * `checkAccessorDeclaration`, "Accessors for the same member name must specify the same
 * accessibility": 2676, 2808. `accessor` belongs to a class or an object literal.
 */
function checkAccessorPair(self: Checker, file: FileId, accessor: Decl): void {
  // `GetDeclarationOfKind(symbol, KindGetAccessor)`, `KindSetAccessor`
  const declarations = declarationsOfMember(self, file, accessor);
  const found =
    listDeref<[FileId, Decl]>(declarations).find(item => {
      const hir = checkerHir(self, item[0]);
      return hir.withKind(hir.node<Decl>(item[1], declToNode)) === Kind.GetAccessor;
    }) ?? null;
  const getter = found;
  const decl =
    listDeref<[FileId, Decl]>(declarations).find(item => {
      const hir = checkerHir(self, item[0]);
      return hir.withKind(hir.node<Decl>(item[1], declToNode)) === Kind.SetAccessor;
    }) ?? null;
  if (!(getter !== null && decl !== null)) return;
  const declaredIn = getter[0];
  const declaration = getter[1];
  const hir = checkerHir(self, declaredIn);
  const declarationGet: Flags =
    declaration.kind === DeclKind.Member
      ? hir.members[declaration.value].flags
      : declaration.kind === DeclKind.Property
        ? fileInModifiersToFlags(hir, fileInPropModifiers(hir, declaration.value))
        : 0;
  const declaredIn2 = decl[0];
  const declaration2 = decl[1];
  // `ModifierFlags()`
  const hir2 = checkerHir(self, declaredIn2);
  const set2: Flags =
    declaration2.kind === DeclKind.Member
      ? hir2.members[declaration2.value].flags
      : declaration2.kind === DeclKind.Property
        ? fileInModifiersToFlags(hir2, fileInPropModifiers(hir2, declaration2.value))
        : 0;
  const isLessAccessible =
    ((declarationGet & FLAGS_PROTECTED) !== 0 && (set2 & (FLAGS_PROTECTED | FLAGS_PRIVATE)) === 0) ||
    ((declarationGet & FLAGS_PRIVATE) !== 0 && (set2 & FLAGS_PRIVATE) === 0);
  // Each file reports its own.
  const fileHir = checkerHir(self, file);
  const decls: Lasting<[u32, Decl][]> = [getter, decl];
  for (const decl of decls) {
    if (decl[0] !== file) continue;
    const accessor = decl[1];
    const name = fileHir.withName(fileHir.node(accessor, declToNode));
    if (((declarationGet & FLAGS_ABSTRACT) !== 0) !== ((set2 & FLAGS_ABSTRACT) !== 0)) error<Node>(self, file, name, 2676, [], nodeToNode);
    if (isLessAccessible) error<Node>(self, file, name, 2808, [], nodeToNode);
  }
}

/** `checkSourceElements` for type nodes. */
function checkTypeNodes(self: Checker, file: FileId, nodes: IdList<TypeNodeId>): void {
  const range = nodes.range();
  const all = checkerHir(self, file).ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const node = typeNodeIdFrom(all[i]);
    checkTypeNode(self, file, node);
  }
}

/**
 * `checkTypeReferenceNode` for the elements of a heritage clause. `checkSourceElement` doesn't
 * visit them, so `c.currentNode` stays the declaration.
 */
function checkHeritageClauseElements(self: Checker, file: FileId, elements: IdList<TypeNodeId>): void {
  const range = elements.range();
  const all = checkerHir(self, file).ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const element = typeNodeIdFrom(all[i]);
    if (typeNodeIdIsSome(element)) checkTypeNodeWorker(self, file, element);
  }
}

/**
 * `checkTypeReferenceNode` never visits the expression of an element that isn't an entity
 * name. The keyword `import` is stored as a missing expression and has nothing below it.
 */
function leaveHeritageExpressionsUnvisited(self: Checker, file: FileId, elements: IdList<TypeNodeId>): void {
  const hir = checkerHir(self, file);
  const range = elements.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const element = typeNodeIdFrom(all[i]);
    if (typeNodeIdIsSome(element)) {
      const kind = hir.types[element].kind;
      if (kind.kind === TypeNodeKindTag.Heritage) {
        const expr = kind.expr;
        if (hir.exprs[expr].kind.kind !== ExprKindTag.Missing) leaveUnvisited(self, file, expr);
      }
    }
  }
}

/**
 * `checkSourceElement` for a type node.
 * `checkJSDocTypeIsInJsFile` for `?T`, `!T`, `T?` and `T!`: 17019 17020.
 */
export function reportJsdocType(self: Checker, file: FileId, node: TypeNodeId, class_: DiagnosticClass): void {
  const hir = checkerHir(self, file);
  const kind2 = hir.types[node].kind;
  if (kind2.kind !== TypeNodeKindTag.JSDoc) return;
  const { ty, what: kind, isPostfix } = kind2;
  if (hasParseDiagnostics(hir)) return;
  const isNullable = kind === JSDocTypeKind.Nullable;
  let suggestion: TypeId = typeFromNode(self, file, ty);
  // `getNullableType`
  if (isNullable && !typeIdIsNever(suggestion) && suggestion !== TYPE_ID_VOID) {
    const null_: Lasting<TypeId[]> = isPostfix ? [] : [TYPE_ID_NULL];
    const all = pinned(new Vec<u32>());
    all.pushAll(suggestion, TYPE_ID_UNDEFINED);
    all.add(null_);
    suggestion = checkerUnion(self, all.all());
  }
  const token: Arg = { kind: ArgKind.Text, value: isNullable ? "?" : "!" };
  const code = isPostfix ? 17019 : 17020;
  const arguments_: Arg = { kind: ArgKind.Type, value: suggestion };
  error<TypeNodeId>(self, file, node, code, [token, arguments_], typeNodeIdToNode).class_ = class_;
}

export function checkTypeNode(self: Checker, file: FileId, node: TypeNodeId): void {
  if (typeNodeIdIsNone(node) || isStackLow(self)) return;
  const saved = enterSourceElement(self, { kind: CurrentNodeKind.TypeNode, first: file, second: node });
  checkTypeNodeWorker(self, file, node);
  self.currentSourceElement = saved;
}

/** `checkSourceElementWorker` for a type node. */
export function checkTypeNodeWorker(self: Checker, file: FileId, node: TypeNodeId): void {
  const hir = checkerHir(self, file);
  const kind = hir.types[node].kind;
  {
    let of: TypeNodeId;
    let parts: IdList<TypeNodeId>;
    arm2: {
      arm: {
        switch (kind.kind) {
          case TypeNodeKindTag.Ref:
            // `checkTypeReferenceNode`
            checkTypeNodes(self, file, kind.args);
            checkTypeReferenceOrImport(self, file, node);
            return;
          case TypeNodeKindTag.Heritage:
            // `checkTypeReferenceNode`: `getTypeReferenceName` is nil, so it has the error type.
            checkTypeNodes(self, file, kind.args);
            return;
          case TypeNodeKindTag.Import: {
            const { spec, args } = kind;
            // `checkImportType` checks the argument, never the type arguments. A non-literal argument is stored in `args` (`spec` is `NONE`).
            if (atomIsNone(spec)) checkTypeNodes(self, file, args);
            checkTypeReferenceOrImport(self, file, node);
            if (!atomIsNone(spec) && !args.isEmpty()) {
              neverCheckUnresolvedArgumentsOfImportTypes(self, file, node);
              return;
            }
            return;
          }
          case TypeNodeKindTag.Keyword:
            if (kind.value === Keyword.This) {
              // `checkThisType`
              typeFromNode(self, file, node);
              return;
            }
            break;
          case TypeNodeKindTag.Typeof: {
            const { args, expr } = kind;
            // `checkTypeQuery`: `checkExpressionWithTypeArguments`
            checkTypeNodes(self, file, args);
            typeFromNode(self, file, node);
            // `getTypeFromTypeQueryNode` checks the operand only if it doesn't know the type. A name of the enclosing
            // pattern is `any` if the type is first requested to find out what the pattern implies for its initializer,
            // and it can be circular in a later check.
            const isAnyAtFirst = refersToEnclosingPattern(self, file, expr);
            if (!isAnyAtFirst) {
              checkExpression(self, file, expr);
              return;
            }
            return;
          }
          case TypeNodeKindTag.Object: {
            const members = kind.value;
            // `checkTypeLiteral`
            checkMembers(self, file, members);
            const ty = typeFromNode(self, file, node);
            const from = members.start;
            const end = (members.start + members.len) >>> 0;
            if (anyFrom(from, end, i => hir.members[memberIdFrom(i)].kind === MemberKind.IndexSignature))
              checkIndexConstraints(self, file, ty, [[file, members]], false, null);
            // Another task may have stored `ty`.
            getMembersOfTypeLiteral(self, file, members);
            const literal = hir.node<TypeNodeId>(node, typeNodeIdToNode);
            checkObjectTypeForDuplicateDeclarations(self, file, literal, members, false);
            return;
          }
          case TypeNodeKindTag.Array:
            // `checkArrayType`, `checkTypeOperator`
            checkTypeNode(self, file, kind.value);
            return;
          case TypeNodeKindTag.Keyof:
            checkTypeNode(self, file, kind.value);
            return;
          case TypeNodeKindTag.Readonly:
            of = kind.value;
            break arm;
          case TypeNodeKindTag.Unique:
            of = kind.value;
            break arm;
          case TypeNodeKindTag.UniqueSymbol:
            checkGrammarTypeOperatorNode(self, file, node);
            // `checkSourceElementWorker` has no case for these two, so nothing below them is
            // checked.
            return;
          case TypeNodeKindTag.JSDoc: {
            if (kind.what === JSDocTypeKind.Optional || kind.what === JSDocTypeKind.Variadic) return;
            const ty = kind.ty;
            // `checkJSDocType`: `checkJSDocTypeIsInJsFile`
            if (!hir.isJs) reportJsdocType(self, file, node, DiagnosticClass.TypeScriptGrammar);
            checkTypeNode(self, file, ty);
            return;
          }
          case TypeNodeKindTag.Tuple: {
            const elems = kind.value;
            // `checkTupleType`, `checkNamedTupleMember`
            checkTupleType(self, file, elems);
            const from = elems.start;
            const end = (elems.start + elems.len) >>> 0;
            for (let i = from; i < end; i++) {
              const id = tupleElemIdFrom(i);
              const list = hir.tupleElems;
              const elem: TupleElem = (list !== null ? list.all() : [])[id];
              checkTypeNode(self, file, elem.ty);
              // `getTypeFromNamedTupleTypeNode`
              if (!atomIsNone(elem.name)) {
                const element = (elem.hasDots as boolean) ? restElementTypeNode(hir, elem) : null;
                typeFromNode(self, file, element ?? elem.ty);
              }
            }
            typeFromNode(self, file, node);
            return;
          }
          case TypeNodeKindTag.Union:
            parts = kind.value;
            break arm2;
          case TypeNodeKindTag.Intersection:
            parts = kind.value;
            break arm2;
          case TypeNodeKindTag.Fn: {
            const func = kind.value;
            // `checkSignatureDeclaration`
            checkSignatureDeclaration(self, file, func);
            return;
          }
          case TypeNodeKindTag.Cond: {
            const { check_, extends_, yes, no } = kind;
            // `checkConditionalType`
            checkTypeNode(self, file, check_);
            checkTypeNode(self, file, extends_);
            checkTypeNode(self, file, yes);
            checkTypeNode(self, file, no);
            return;
          }
          case TypeNodeKindTag.Infer: {
            const tp = kind.value;
            // `checkInferType`
            checkInferType(self, file, node, tp);
            const saved = enterSourceElement(self, {
              kind: CurrentNodeKind.Node,
              first: file,
              second: hir.node<TypeParamId>(tp, typeParamIdToNode),
            });
            checkTypeParameter(self, file, tp);
            self.currentSourceElement = saved;
            return;
          }
          case TypeNodeKindTag.Template: {
            const types = kind.types;
            // `checkTemplateLiteralType`
            const range: [usize, usize] = types.range();
            const all = hir.ids;
            const from = range[0];
            const to = range[1];
            for (let i = from; i < to; i++) {
              const placeholder = typeNodeIdFrom(all[i]);
              checkTypeNode(self, file, placeholder);
            }
            checkTemplateLiteralType(self, file, types);
            typeFromNode(self, file, node);
            return;
          }
          case TypeNodeKindTag.IndexedAccess: {
            const { obj, index } = kind;
            // `checkIndexedAccessType`
            checkTypeNode(self, file, obj);
            checkTypeNode(self, file, index);
            checkIndexedAccessType(self, file, node);
            return;
          }
          case TypeNodeKindTag.Mapped: {
            const mapped = kind.value;
            // `checkMappedType`
            const list = hir.mapped;
            const param: CurrentNode = {
              kind: CurrentNodeKind.Node,
              first: file,
              second: hir.node<TypeParamId>((list !== null ? list.all() : [])[mapped].param, typeParamIdToNode),
            } as CurrentNode;
            const saved = enterSourceElement(self, param);
            const list2 = hir.mapped;
            checkTypeParameter(self, file, (list2 !== null ? list2.all() : [])[mapped].param);
            self.currentSourceElement = saved;
            const list3 = hir.mapped;
            checkTypeNode(self, file, (list3 !== null ? list3.all() : [])[mapped].nameTy);
            const list4 = hir.mapped;
            checkTypeNode(self, file, (list4 !== null ? list4.all() : [])[mapped].ty);
            const list5 = hir.mapped;
            if (typeNodeIdIsNone((list5 !== null ? list5.all() : [])[mapped].ty) && moduleOptions(self, file).noImplicitAny)
              error<TypeNodeId>(self, file, node, 7039, [], typeNodeIdToNode);
            typeFromNode(self, file, node);
            checkMappedTypeKeys(self, file, mapped);
            return;
          }
          case TypeNodeKindTag.Predicate:
            checkTypePredicate(self, file, node);
            // The rest have no `check` function.
            return;
        }
        return;
      }
      checkGrammarTypeOperatorNode(self, file, node);
      checkTypeNode(self, file, of);
      return;
    }
    // `checkUnionOrIntersectionType`
    checkTypeNodes(self, file, parts);
    typeFromNode(self, file, node);
  }
}

/**
 * `checkSourceElement` for a statement. The last call of `checkIfStatement`,
 * `checkSourceElement(node.ElseStatement)`, is the next loop iteration here, so a chain of
 * `else if` doesn't use any stack.
 */
function checkSourceElement(self: Checker, file: FileId, s: StmtId): void {
  if (stmtIdIsNone(s) || isStackLow(self) || isDeadStatement(self, file, s)) return;
  const hir = checkerHir(self, file);
  const { currentSourceElement: saveCurrentNode, withinUnreachableCode: saveWithinUnreachableCode } = self;
  let node: StmtId = s;
  for (;;) {
    enterSourceElement(self, { kind: CurrentNodeKind.Node, first: file, second: hir.node<StmtId>(node, stmtIdToNode) });
    if (
      !self.withinUnreachableCode &&
      moduleOptions(self, file).allowUnreachableCode !== true &&
      checkSourceElementUnreachable(self, file, node)
    )
      self.withinUnreachableCode = true;
    checkSourceElementWorker(self, file, node);
    const kind = hir.stmts[node].kind;
    if (kind.kind === StmtKindTag.If && stmtIdIsSome(kind.no) && !isDeadStatement(self, file, kind.no)) node = kind.no;
    else break;
  }
  self.currentSourceElement = saveCurrentNode;
  self.withinUnreachableCode = saveWithinUnreachableCode;
}

/** `checkSourceElementWorker`. */
function checkSourceElementWorker(checker: Checker, file: FileId, s: StmtId): void {
  if (stmtIdIsNone(s)) return;
  const hir = checkerHir(checker, file);
  const bound = checkerBound(checker, file);
  // `checkGrammarStatementInAmbientContext`, for the statements that continue regardless of
  // its result.
  let hasAmbientContext = checker.hasAmbientContext;
  if (hasAmbientContext) {
    switch (hir.stmts[s].kind.kind) {
      case StmtKindTag.Empty:
      case StmtKindTag.Debugger:
      case StmtKindTag.Expr:
      case StmtKindTag.Directive:
      case StmtKindTag.Block:
      case StmtKindTag.If:
      case StmtKindTag.While:
      case StmtKindTag.DoWhile:
      case StmtKindTag.Switch:
      case StmtKindTag.Try:
        hasAmbientContext = true;
        break;
      default:
        hasAmbientContext = false;
    }
  }
  if (hasAmbientContext) checkGrammarStatementInAmbientContext(checker, file, s);
  if (!fileInStmtModifiers(hir, s).isEmpty()) checkGrammarModifiersOfStatement(checker, file, s);
  const kind = hir.stmts[s].kind as StmtKind;
  {
    let e: ExprId;
    arm: {
      switch (kind.kind) {
        case StmtKindTag.Expr:
          checkExpression(checker, file, kind.value);
          return;
        case StmtKindTag.Directive:
          checkExpression(checker, file, kind.expr);
          return;
        case StmtKindTag.Throw: {
          const e = kind.value;
          // `checkThrowStatement`: after a line break the thrown expression is missing.
          if (!checkGrammarStatementInAmbientContext(checker, file, s) && hir.exprs[e].kind.kind === ExprKindTag.Missing) {
            earlyGrammarErrorAt(checker, [file, hir.exprs[e].pos, NO_LENGTH], 1142, []);
          }
          checkExpression(checker, file, e);
          return;
        }
        case StmtKindTag.ExportDefault:
          e = kind.value;
          break arm;
        case StmtKindTag.ExportAssign:
          e = kind.value;
          break arm;
        case StmtKindTag.Import: {
          const x = kind.value;
          // `checkImportBinding` for the default name, `* as ns` and each name in braces:
          // `checkAliasSymbol` begins with `resolveAlias`. A later statement that uses the alias
          // finds it resolved, or being resolved. The first use of a module decides whether it
          // has a synthetic `default`.
          const files = checker.files;
          if (files.moduleOfSpecifier(file, hir.imports[x].spec)?.equals(files.fileSymbol(file)) === true)
            noteLookAtExportEquals(checker, file);
          const scope = bound.importScope[x];
          if (scopeIdIsSome(scope)) {
            const locals = bound.scopes[scope].locals;
            const self = hir.imports[x].named;
            const from = self.start;
            const end = (self.start + self.len) >>> 0;
            const all: Lasting<u32[]> = [hir.imports[x].default_, hir.imports[x].namespace];
            {
              for (const name of all) {
                if (atomIsSome(name)) {
                  const local = bound.lookup(locals, name);
                  if (local !== null) resolveAlias(checker, checker.files.sym(file, local));
                }
              }
              for (let i = from; i < end; i++) {
                const name = hir.importSpecs[importSpecIdFrom(i)].local;
                if (atomIsSome(name)) {
                  const local = bound.lookup(locals, name);
                  if (local !== null) resolveAlias(checker, checker.files.sym(file, local));
                }
              }
            }
            return;
          }
          return;
        }
        case StmtKindTag.ExportNamed: {
          const x = kind.value;
          // `checkGrammarTypeOnlyNamedImportsOrExports`: `type` on the statement and again on a
          // name in it. Reported on the first such name, after
          // `checkGrammarModuleElementContext`. For an import, see `checkGrammarImportClause`.
          // `checkExportSpecifier`
          const holds =
            hir.exports[x].hasModuleSpecifier && !hir.exports[x].items.isEmpty() && bound.parentOfStmt(s).kind === ParentKind.File;
          if (holds) noteLookAtExportEqualsOfModule(checker, file, hir.exports[x].spec);
          if (hir.exports[x].typeOnly) {
            const parentOfStmt = bound.parentOfStmt(s);
            if (parentOfStmt.kind === ParentKind.File || parentOfStmt.kind === ParentKind.Module) {
              const self = hir.exports[x].items;
              const from = self.start;
              const end = (self.start + self.len) >>> 0;
              let found: u32 | null = null;
              for (let i = from; i < end; i++) {
                const item = exportSpecIdFrom(i);
                if (hir.exportSpecs[item].typeOnly) {
                  found = item;
                  break;
                }
              }
              const item = found;
              if (item !== null) {
                grammarErrorAt(checker, [file, hir.exportSpecs[item].start, 0], 2207, []);
                return;
              }
            }
          }
          return;
        }
        case StmtKindTag.ImportEquals: {
          const i = kind.value;
          // `checkImportEqualsDeclaration`, past `checkGrammarModuleElementContext`
          // `checkImportBinding`
          const list = hir.importEquals;
          const spec: SemaAtom = importEqualsTargetSpec((list !== null ? list.all() : [])[i].target);
          if (atomIsSome(spec) && bound.parentOfStmt(s).kind === ParentKind.File) noteLookAtExportEqualsOfModule(checker, file, spec);
          const parentOfStmt = bound.parentOfStmt(s);
          if (
            (parentOfStmt.kind === ParentKind.File || parentOfStmt.kind === ParentKind.Module) &&
            shouldCheckErasableSyntax(checker, file) &&
            !hir.isAmbient(hir.node<StmtId>(s, stmtIdToNode))
          ) {
            error<StmtId>(checker, file, s, 1294, [], stmtIdToNode);
            return;
          }
          return;
        }
        case StmtKindTag.Return: {
          const e = kind.value;
          // `checkReturnStatement`: outside a function, or in a static block, the returned
          // expression isn't checked. Elsewhere the function's return type is resolved first.
          const func = checkGrammarReturnStatement(checker, file, s);
          if (func !== null) {
            returnTypeOfFn(checker, file, func);
            checkExpression(checker, file, e);
            checkReturnStatement(checker, file, s, func, e);
            return;
          }
          return;
        }
        case StmtKindTag.Var: {
          const decls = kind.value;
          checkGrammarVariableStatement(checker, file, s, decls);
          checkVariableDeclarationList(checker, file, decls, Kind.VariableStatement);
          return;
        }
        case StmtKindTag.Fn: {
          const func = kind.value;
          // `checkFunctionDeclaration`
          checkFunctionOrMethodDeclaration(checker, file, func);
          checkGrammarForGenerator(checker, file, func);
          checkCollisionsForDeclarationName<StmtId>(checker, file, s, hir.fns[func].name, stmtIdToNode);
          return;
        }
        case StmtKindTag.Class: {
          const class_ = kind.value;
          // `checkClassDeclaration`
          checkClassLikeDeclaration(checker, file, class_);
          checkMembers(checker, file, hir.classes[class_].members);
          return;
        }
        case StmtKindTag.Interface: {
          const interface_ = kind.value;
          checkGrammarTypeDeclaration(checker, file, s, hir.interfaces[interface_].namePos, "interface");
          checkInterfaceDeclaration(checker, file, interface_);
          return;
        }
        case StmtKindTag.TypeAlias: {
          const alias = kind.value;
          checkGrammarTypeDeclaration(checker, file, s, hir.aliases[alias].namePos, "type");
          checkTypeAliasDeclaration(checker, file, alias);
          return;
        }
        case StmtKindTag.If: {
          const { test, yes } = kind;
          // `checkIfStatement`, up to `node.ElseStatement`. See `checkSourceElement`.
          checkTruthinessExpression(checker, file, test);
          const body: Parent = { kind: ParentKind.Stmt, value: yes } as Parent;
          checkTestingKnownTruthyCallableOrAwaitableOrEnumMemberType(checker, file, test, body);
          checkSourceElement(checker, file, yes);
          if (hir.stmts[yes].kind.kind === StmtKindTag.Empty) {
            checkEmptyThenStatement(checker, file, s, yes);
            return;
          }
          return;
        }
        case StmtKindTag.For: {
          const { init, test, update, body } = kind;
          if (!checkGrammarStatementInAmbientContext(checker, file, s)) {
            const stmtId = stmtIdSome(init);
            const stmtKind = stmtId !== null ? hir.stmts[stmtId].kind : null;
            if (stmtKind !== null && stmtKind.kind === StmtKindTag.Var) {
              const decls = stmtKind.value;
              checkGrammarVariableDeclarationList(checker, file, init, decls);
            }
          }
          checkForInitializer(checker, file, init, Kind.ForStatement);
          checkTruthinessExpression(checker, file, test);
          checkExpression(checker, file, update);
          checkSourceElement(checker, file, body);
          return;
        }
        case StmtKindTag.ForIn: {
          const { left, expr, body } = kind;
          // `checkForInStatement`: the object expression is checked first.
          checkGrammarForInOrForOfStatement(checker, file, s, left);
          checkExpression(checker, file, expr);
          checkForInitializer(checker, file, left, Kind.ForInStatement);
          checkForInStatement(checker, file, left, expr);
          // An object's keys are strings, so there's nothing to destructure.
          const kind2 = hir.stmts[left].kind;
          if (kind2.kind === StmtKindTag.Var) {
            const decls = kind2.value;
            const end = (decls.start + decls.len) >>> 0;
            const fromStart = decls.start;
            const end2 = (decls.start + decls.len) >>> 0;
            if (fromStart < end2) {
              const d = varDeclIdFrom(fromStart);
              const kind = hir.pats[hir.varDecls[d].pat].kind;
              if (kind.kind === PatKindTag.Object || kind.kind === PatKindTag.Array)
                error<PatId>(checker, file, hir.varDecls[d].pat, 2491, [], patIdToNode);
            }
          } else if (kind2.kind === StmtKindTag.Expr) {
            const x = kind2.value;
            const kind = hir.exprs[x].kind;
            if ((kind.kind === ExprKindTag.Object || kind.kind === ExprKindTag.Array) && !isParenthesized(hir, x)) {
              const end = endInsideParentheses(checker, file, x);
              errorAt(checker, [file, hir.exprs[x].pos, end], 2491, []);
            }
          }
          checkSourceElement(checker, file, body);
          return;
        }
        case StmtKindTag.ForOf: {
          const { left, expr, body, isAwait } = kind;
          // `checkForOfStatement`: the iterated expression is checked for the variable
          // (`checkRightHandSideOfForOf`), so not at all if none is declared, and before an
          // expression that takes the place of a declaration.
          checkGrammarForInOrForOfStatement(checker, file, s, left);
          if (isAwait) checkForAwaitInClassStaticBlock(checker, file, s);
          const kind2 = hir.stmts[left].kind as StmtKind;
          if (kind2.kind === StmtKindTag.Var && kind2.value.isEmpty()) {
            // `parseVariableDeclarationList` leaves the list empty only before `of Identifier )`.
            const start = startOf(checker, file, expr);
            neverCheck(checker, file, start, (start + 1) >>> 0);
          } else if (kind2.kind === StmtKindTag.Var) {
            checkForInitializer(checker, file, left, Kind.ForOfStatement);
            checkExpression(checker, file, expr);
          } else {
            checkExpression(checker, file, expr);
            checkForInitializer(checker, file, left, Kind.ForOfStatement);
            const kind = hir.stmts[left].kind as StmtKind;
            if (kind.kind === StmtKindTag.Expr) {
              const varExpr = kind.value;
              checkForOfInitializer(checker, file, varExpr, expr, isAwait);
            }
          }
          checkSourceElement(checker, file, body);
          return;
        }
        case StmtKindTag.While: {
          const { test, body } = kind;
          checkTruthinessExpression(checker, file, test);
          checkSourceElement(checker, file, body);
          return;
        }
        case StmtKindTag.DoWhile: {
          const { body, test } = kind;
          checkSourceElement(checker, file, body);
          checkTruthinessExpression(checker, file, test);
          return;
        }
        case StmtKindTag.With:
          // `checkWithStatement`: checks the object, not the body.
          checkWithStatement(checker, file, s, kind.object, kind.body);
          return;
        case StmtKindTag.Block:
          checkSourceElements(checker, file, kind.value);
          return;
        case StmtKindTag.Switch: {
          const { expr, cases } = kind;
          checkExpression(checker, file, expr);
          const expressionType = typeOfExpr(checker, file, expr);
          const from = cases.start;
          const end = (cases.start + cases.len) >>> 0;
          for (let i = from; i < end; i++) {
            const c = caseIdFrom(i);
            if (exprIdIsSome(hir.cases[c].test)) {
              checkExpression(checker, file, hir.cases[c].test);
              checkCaseClause(checker, file, expressionType, hir.cases[c].test);
            }
            checkSourceElements(checker, file, hir.cases[c].body);
            const fallthrough = bound.caseFallthrough[c];
            if (
              moduleOptions(checker, file).noFallthroughCasesInSwitch &&
              flowIdIsSome(fallthrough) &&
              checker.isReachable(file, fallthrough)
            )
              error<CaseId>(checker, file, c, 7029, [], caseIdToNode);
          }
          return;
        }
        case StmtKindTag.Try: {
          const { block, param, handler, finalizer } = kind;
          // `checkTryStatement`, `checkCatchClause`
          checkSourceElement(checker, file, block);
          if (varDeclIdIsSome(param)) {
            checkVariableDeclaration(checker, file, param, false);
            checkCatchClause(checker, file, param, handler);
          }
          checkSourceElement(checker, file, handler);
          checkSourceElement(checker, file, finalizer);
          return;
        }
        case StmtKindTag.Break:
        case StmtKindTag.Continue:
          // `checkBreakOrContinueStatement`
          if (!checkGrammarStatementInAmbientContext(checker, file, s)) {
            checkGrammarBreakOrContinueStatement(checker, file, s);
            return;
          }
          return;
        case StmtKindTag.Labeled: {
          const { label, body } = kind;
          if (!checkGrammarStatementInAmbientContext(checker, file, s)) checkGrammarDuplicateLabel(checker, file, s, label);
          const holds =
            moduleOptions(checker, file).allowUnusedLabels === false &&
            (bound.unusedLabels !== null ? bound.unusedLabels.all() : []).includes(s);
          if (holds) errorAt(checker, spanOfToken(checker, file, hir.stmts[s].start), 7028, []);
          checkSourceElement(checker, file, body);
          return;
        }
        case StmtKindTag.Module: {
          const module = kind.value;
          const list = hir.modules;
          checkFunctionOrModuleBlock(checker, file, (list !== null ? list.all() : [])[module].body);
          // `checkGrammarModuleElementContext`
          const parentOfStmt = bound.parentOfStmt(s);
          if (parentOfStmt.kind === ParentKind.File || parentOfStmt.kind === ParentKind.Module) {
            const list = hir.modules;
            const moduleName = (list !== null ? list.all() : [])[module].name;
            if (moduleName.kind === ModuleNameKind.Ident) {
              const name = moduleName.value;
              checkCollisionsForDeclarationName<StmtId>(checker, file, s, name, stmtIdToNode);
            }
            const options = moduleOptions(checker, file);
            // `ShouldPreserveConstEnums`
            const preservesConstEnums = options.preserveConstEnums || options.isolatedModules;
            if (
              shouldCheckErasableSyntax(checker, file) &&
              !hir.isAmbient(hir.node<StmtId>(s, stmtIdToNode)) &&
              bound.isInstantiatedModule(module, preservesConstEnums)
            ) {
              error<StmtId>(checker, file, s, 1294, [], stmtIdToNode);
              return;
            }
            return;
          }
          return;
        }
        case StmtKindTag.Enum: {
          const e = kind.value;
          if (shouldCheckErasableSyntax(checker, file) && !hir.isAmbient(hir.node<StmtId>(s, stmtIdToNode)))
            error<StmtId>(checker, file, s, 1294, [], stmtIdToNode);
          const list = hir.enums;
          checkCollisionsForDeclarationName<StmtId>(checker, file, s, (list !== null ? list.all() : [])[e].name, stmtIdToNode);
          const enums = hir.enums;
          const self = (enums !== null ? enums.all() : [])[e].members;
          const from = self.start;
          const end = (self.start + self.len) >>> 0;
          for (let i = from; i < end; i++) {
            const m = enumMemberIdFrom(i);
            const list = hir.enumMembers;
            checkExpression(checker, file, (list !== null ? list.all() : [])[m].init);
          }
          // `computeEnumMemberValues`
          const list2 = hir.enums;
          const self2 = (list2 !== null ? list2.all() : [])[e].members;
          const fromStart = self2.start;
          const end2 = (self2.start + self2.len) >>> 0;
          for (let i = fromStart; i < end2; i++) {
            const m = enumMemberIdFrom(i);
            getEnumMemberValue(checker, file, m);
          }
          checkFirstMembersOfEnumDeclarations(checker, file, e);
          return;
        }
        default:
          return;
      }
      unreachable();
    }
    // `checkExportAssignment`: it isn't checked if it's misplaced or in a namespace.
    const parentOfStmt = bound.parentOfStmt(s);
    let isVisited: boolean;
    if (parentOfStmt.kind === ParentKind.File) {
      isVisited = true;
    } else if (parentOfStmt.kind === ParentKind.Module) {
      const m = parentOfStmt.value;
      const list = hir.modules;
      const moduleName = (list !== null ? list.all() : [])[m].name;
      isVisited = moduleName.kind !== ModuleNameKind.Ident;
    } else {
      isVisited = false;
    }
    if (!isVisited && isCheckedToResolveExportEquals(checker, file, s, e)) {
      // Nothing resolves it here, only what it's checked for does.
      const isDiscarded = checker.discardsErrorsOfExportEquals;
      checkExpression(checker, file, e);
      checker.discardsErrorsOfExportEquals = isDiscarded;
      // `checkDeferredNodes` has been called by then, unless an import resolves it earlier.
      const kind = hir.exprs[e].kind;
      if (kind.kind === ExprKindTag.Class) {
        const class_ = kind.value;
        const resolved: boolean | null = isExportEqualsResolvedByImport(checker, file);
        if (resolved !== true) {
          const self = hir.classes[class_].members;
          const from = self.start;
          const end = (self.start + self.len) >>> 0;
          for (let i = from; i < end; i++) {
            const member = memberIdFrom(i);
            const end2 = endOfNode(checker, file, hir.node<MemberId>(member, memberIdToNode));
            let start: u32 = resolved !== null ? hir.members[member].start : hir.members[member].namePos;
            // The type of the class needs the name.
            const key = hir.members[member].key;
            if (key.kind === PropKeyKind.Computed) {
              const name = key.value;
              neverCheck(checker, file, start, hir.members[member].namePos);
              start = endOfExpr(checker, file, name);
            }
            neverCheck(checker, file, start, end2);
          }
        }
      }
    } else if (isVisited) {
      checkExpression(checker, file, e);
      if ((hir.stmts[s].kind as StmtKind).kind === StmtKindTag.ExportAssign) {
        checkGrammarExportEquals(checker, file, s);
      }
    } else {
      leaveUnvisited(checker, file, e);
    }
    let holds: boolean = (hir.stmts[s].kind as StmtKind).kind === StmtKindTag.ExportAssign;
    if (holds) {
      const parentOfStmt = bound.parentOfStmt(s);
      holds = parentOfStmt.kind === ParentKind.File || parentOfStmt.kind === ParentKind.Module;
    }
    if (holds && shouldCheckErasableSyntax(checker, file) && !hir.isAmbient(hir.node<StmtId>(s, stmtIdToNode))) {
      error<StmtId>(checker, file, s, 1294, [], stmtIdToNode);
    }
  }
}

/** `checkExpression` for the callee or an argument of a call. */
function checkOperandOfCall(self: Checker, file: FileId, e: ExprId): void {
  "use inline";
  checkExpression(self, file, self.p.hasAccessesOfAnyInCyclesAt[0] ? checkAccessOfAnyInCycle(self, file, e) : e);
}

/**
 * `checkExpression`: checks `e`, then the subexpressions that checking `e` didn't need to
 * visit.
 */
export function checkExpression(self: Checker, file: FileId, e: ExprId): void {
  if (exprIdIsNone(e) || isStackLow(self)) return;
  const hir = checkerHir(self, file);
  const ty = typeOfExpr(self, file, e);
  if (ty === TYPE_ID_ERROR) reachFlowDepthLimitAgain(self, file, e);
  // `checkExpressionEx`
  const ty2 = hir.exprs[e].kind.kind === ExprKindTag.Spread ? typeOfSpreadExpression(self, file, e, ty) : ty;
  if (isConstEnumObject(self, ty2)) checkConstEnumAccess(self, file, e, ty2);
  const kind = fileInCheckedKind(hir, e);
  {
    let exprs: IdList<ExprId>;
    let c: CallId;
    arm2: {
      arm: {
        switch (kind.kind) {
          case ExprKindTag.Template:
            exprs = kind.exprs;
            break arm;
          case ExprKindTag.Array:
            exprs = kind.value;
            break arm;
          case ExprKindTag.Call:
            c = kind.value;
            break arm2;
          case ExprKindTag.New:
            c = kind.value;
            break arm2;
          case ExprKindTag.TaggedTemplate:
            c = kind.value;
            break arm2;
          case ExprKindTag.BigInt:
            checkGrammarBigIntLiteral(self, file, e);
            return;
          case ExprKindTag.Object: {
            const props = kind.value;
            const from = props.start;
            const end = (props.start + props.len) >>> 0;
            for (let i = from; i < end; i++) {
              const p = propIdFrom(i);
              if (hir.props[p].kind === PropKind.Spread) checkSpread(self, file, e, p);
              const key = hir.props[p].key;
              if (key.kind === PropKeyKind.Computed) {
                const key2 = key.value;
                checkExpression(self, file, key2);
              }
              const kind = hir.props[p].kind as PropKind;
              if (kind === PropKind.Getter || kind === PropKind.Setter) {
                checkNodeDeferred(self, file, hir.props[p].value);
                continue;
              }
              const expr = checkedExpressionOfLiteralMember(self, file, p);
              checkExpression(self, file, expr);
            }
            return;
          }
          case ExprKindTag.Fn: {
            const func = kind.value;
            // `checkFunctionExpressionOrObjectLiteralMethod`: `typeOfExpr` has run
            // `contextuallyCheckFunctionExpressionOrObjectLiteralMethod`, with the contextual
            // signature that existed the first time it was evaluated.
            if (hir.fns[func].kind === FnKind.Expr)
              checkCollisionsForDeclarationName<ExprId>(self, file, e, hir.fns[func].name, exprIdToNode);
            // `checkObjectLiteralMethod`
            if ((hir.fns[func].kind as FnKind) === FnKind.Method) {
              checkGrammarMethod(self, file, func);
            } else if (!checkGrammarFunctionLikeDeclaration(self, file, func) && (hir.fns[func].kind as FnKind) === FnKind.Expr) {
              checkGrammarForGenerator(self, file, func);
            }
            // `contextuallyCheckFunctionExpressionOrObjectLiteralMethod` checks the signature the first time, and that
            // check is in progress.
            if (!self.isCheckingInFlowLoop || !self.contextChecking.contains(file, func)) checkSignatureDeclaration(self, file, func);
            // `checkClassExpression`: `typeOfExpr` has run `checkClassLikeDeclaration`.
            checkNodeDeferred(self, file, e);
            return;
          }
          case ExprKindTag.Class:
            checkNodeDeferred(self, file, e);
            return;
          case ExprKindTag.Yield: {
            const value = kind.value;
            // `checkYieldExpression`: outside a generator the yielded expression isn't checked.
            // `forEachYieldExpression` attributes a `yield` in the computed name of a method or an
            // accessor to the enclosing generator, and `checkAndAggregateYieldOperandTypes` checks
            // it.
            checkGrammarYieldExpression(self, file, e);
            if (containingGenerator(self, file, e) !== null) {
              checkExpression(self, file, value);
            } else {
              leaveUnvisited(self, file, value);
            }
            const kind2 = hir.exprs[e].kind as ExprKind;
            if (kind2.kind === ExprKindTag.Yield && !kind2.star) {
              checkYieldResult(self, file, e);
              return;
            }
            return;
          }
          case ExprKindTag.Await: {
            const x = kind.value;
            // `checkAwaitExpression`
            checkGrammarAwaitExpression(self, file, e);
            checkExpression(self, file, x);
            return;
          }
          case ExprKindTag.Super:
            markSuperPropertyInStaticInitializer(self, file, e);
            return;
          case ExprKindTag.Regex:
            checkGrammarRegularExpressionLiteral(self, file, e);
            return;
          case ExprKindTag.Unary:
            if (kind.op === UnOp.Void) {
              checkNodeDeferred(self, file, e);
              return;
            }
            checkExpression(self, file, kind.operand);
            return;
          case ExprKindTag.Dot:
            checkExpression(self, file, kind.obj);
            return;
          case ExprKindTag.Spread:
            checkExpression(self, file, kind.value);
            return;
          case ExprKindTag.NonNull:
            checkExpression(self, file, kind.value);
            return;
          case ExprKindTag.AsConst: {
            const operand = kind.value;
            // `checkAssertion`
            checkErasableTypeAssertion(self, file, e, operand);
            checkExpression(self, file, operand);
            checkConstAssertion(self, file, operand);
            return;
          }
          case ExprKindTag.ImportCall: {
            const args = kind.args;
            // `checkImportCallExpression`
            checkGrammarImportCallExpression(self, file, e);
            const range: [usize, usize] = args.range();
            const all = hir.ids;
            const from = range[0];
            const to = range[1];
            for (let i = from; i < to; i++) {
              checkExpression(self, file, exprIdFrom(all[i]));
            }
            return;
          }
          case ExprKindTag.As: {
            const { expr, ty } = kind;
            // `checkAssertion`
            checkErasableTypeAssertion(self, file, e, expr);
            checkExpression(self, file, expr);
            checkTypeNode(self, file, ty);
            checkNodeDeferred(self, file, e);
            return;
          }
          case ExprKindTag.Satisfies: {
            const { expr, ty } = kind;
            // `checkSatisfiesExpression`
            checkTypeNode(self, file, ty);
            checkExpression(self, file, expr);
            const source = typeOfExpr(self, file, expr);
            checkSatisfies(self, file, e, expr, source, ty, null);
            return;
          }
          case ExprKindTag.Instantiation: {
            const expr = kind.expr;
            // `checkExpressionWithTypeArguments`
            const typeArgs = fileInListAt(hir, kind.typeArgs);
            checkTypeNodes(self, file, typeArgs);
            checkExpression(self, file, expr);
            return;
          }
          case ExprKindTag.Assign: {
            if (kind.op === 255) {
              const { target, value } = kind;
              if (exprIdIsSome(target)) {
                const kind = hir.exprs[target].kind;
                if ((kind.kind === ExprKindTag.Object || kind.kind === ExprKindTag.Array) && !isParenthesized(hir, target)) {
                  // `checkBinaryLikeExpression`: `checkDestructuringAssignment(left, checkExpression(right))`
                  checkExpression(self, file, value);
                  checkDestructuringAssignmentTarget(self, file, target);
                  if (!isAssignmentElementWithInitializer(self, file, e)) {
                    const sourceType = typeOfExpr(self, file, value);
                    // `checkExpressionEx`: `c.currentNode = node`
                    const saved = enterSourceElement(self, { kind: CurrentNodeKind.Expr, first: file, second: e });
                    checkDestructuringAssignment(self, file, target, sourceType);
                    self.currentSourceElement = saved;
                    return;
                  }
                  return;
                }
              }
            }
            const { target, value } = kind;
            // `checkBinaryLikeExpression`: `checkAssignmentOperator`. `typeOfExpr` handles it for
            // a compound assignment.
            checkExpression(self, file, target);
            checkExpression(self, file, value);
            // `checkExpressionEx`: `c.currentNode = node`
            const saved = enterSourceElement(self, { kind: CurrentNodeKind.Expr, first: file, second: e });
            checkPlainAssignmentOperator(self, file, e, null);
            self.currentSourceElement = saved;
            return;
          }
          case ExprKindTag.Binary: {
            // `checkBinaryLikeExpression`. It iterates over the left spine, like TypeScript's
            // trampoline, so that a long chain (`a + b + c + ..`) doesn't recurse. The checks run
            // in the same order as with recursion.
            // On the way down, run the start of this function for each operator on the spine.
            const spine = pinned(new Vec<u32>(64));
            spine.push(e);
            for (;;) {
              const x = hir.exprs[spine.room[spine.length - 1]].kind;
              if (x.kind !== ExprKindTag.Binary) break;
              const left = x.left;
              if (!exprIdIsSome(left)) break;
              if (hir.exprs[left].kind.kind !== ExprKindTag.Binary) break;
              const ty = typeOfExpr(self, file, left);
              if (isConstEnumObject(self, ty)) checkConstEnumAccess(self, file, left, ty);
              spine.push(left);
            }
            // On the way up, check the leftmost operand, then each operator's right operand and
            // its own checks.
            let isInnermost: boolean = true;
            for (;;) {
              const e: ExprId | null = spine.length > 0 ? spine.pop() : null;
              if (e === null) break;
              const kind = hir.exprs[e].kind;
              if (kind.kind !== ExprKindTag.Binary) unreachable();
              const { op, left, right } = kind;
              const old = isInnermost;
              isInnermost = false;
              if (old) checkExpression(self, file, left);
              checkExpression(self, file, right);
              switch (op) {
                case BinOp.And:
                case BinOp.Or:
                case BinOp.Nullish: {
                  const isAnd = (op as BinOp) === BinOp.And;
                  checkTestingKnownTruthyLeftOperand(self, file, e, isAnd, left);
                  break;
                }
                case BinOp.Comma:
                  checkCommaOperator(self, file, e, left, right);
                  break;
                case BinOp.Instanceof:
                  checkInstanceOfExpression(self, file, e, left, right);
                  break;
              }
            }
            return;
          }
          case ExprKindTag.Index: {
            const { obj, index } = kind;
            checkExpression(self, file, obj);
            checkExpression(self, file, index);
            return;
          }
          case ExprKindTag.Cond: {
            const test = kind.test;
            const branches2 = fileInBranches(hir, kind.branches);
            const { yes, no } = branches2;
            checkExpression(self, file, test);
            const body: Parent = { kind: ParentKind.Expr, value: yes } as Parent;
            checkTestingKnownTruthyCallableOrAwaitableOrEnumMemberType(self, file, test, body);
            checkExpression(self, file, yes);
            checkExpression(self, file, no);
            return;
          }
          case ExprKindTag.Jsx: {
            const jsx = kind.value;
            const list = hir.jsx;
            if (exprIdIsNone((list !== null ? list.all() : [])[jsx].tag)) {
              // `checkJsxFragment`
              checkJsxElementDeferred(self, file, jsx);
              return;
            }
            // `checkJsxElement`, `checkJsxSelfClosingElement`
            checkNodeDeferred(self, file, e);
            return;
          }
          default:
            return;
        }
        unreachable();
      }
      const range: [usize, usize] = exprs.range();
      const all = hir.ids;
      const from = range[0];
      const to = range[1];
      for (let i = from; i < to; i++) {
        checkExpression(self, file, exprIdFrom(all[i]));
      }
      // `checkTemplateExpression`. `checkTaggedTemplateExpression` never reaches it.
      if ((hir.exprs[e].kind as ExprKind).kind === ExprKindTag.Template) {
        checkTemplateSpans(self, file, exprs);
        return;
      }
      return;
    }
    // `resolveCall`: the type arguments of `super<T>()` are those of the `extends` clause.
    const serializationLevel = self.serializationLevel;
    if (self.task.file === file && self.signaturesResolvedWithErrorsDiscarded.all().includes(e))
      self.serializationLevel = Math.max(serializationLevel, MAX_SERIALIZATION_LEVEL);
    const callee = hir.calls[c].callee;
    checkOperandOfCall(self, file, callee);
    if (exprIdIsNone(callee) || hir.exprs[callee].kind.kind !== ExprKindTag.Super)
      checkTypeNodes(self, file, fileInListAt(hir, hir.calls[c].typeArgs));
    // The first check of an expression that `checkExpressionCached` hides a loop from hasn't hidden it. Whether
    // the call fails is needed below.
    // `getCandidateForOverloadFailure` begins with `checkNodeDeferred(node)`.
    if (self.isCheckingInFlowLoop && !self.isInFlowLoop()) resolvedSignature(self, file, e);
    if (self.p.callDiagnostics.get(self.task, [file, e]) !== null) {
      checkNodeDeferred(self, file, e);
    } else if (
      (ty2 === TYPE_ID_SILENT_NEVER && isSilentNeverSignature(self, file, e)) ||
      isSuperCallWithoutCandidates(self, file, e, callee)
    ) {
      const range = hir.calls[c].args.range();
      const all = hir.ids;
      const from = range[0];
      const to = range[1];
      for (let i = from; i < to; i++) {
        leaveUnvisited(self, file, exprIdFrom(all[i]));
      }
    } else {
      const range = hir.calls[c].args.range();
      const all = hir.ids;
      const from = range[0];
      const to = range[1];
      for (let i = from; i < to; i++) {
        checkOperandOfCall(self, file, exprIdFrom(all[i]));
      }
    }
    self.serializationLevel = serializationLevel;
    if ((hir.exprs[e].kind as ExprKind).kind === ExprKindTag.TaggedTemplate) checkTaggedTemplate(self, file, c);
    // Otherwise `checkCalls` does this after the walk.
    if (self.isCheckingInFlowLoop as boolean) {
      checkCallLike(self, file, e);
    }
  }
}

/**
 * `getTypeAtFlowNode`, `c.flowAnalysisDisabled = true`, for a reference `e` whose stored type
 * is `errorType`. TypeScript doesn't store a reference's type, so a reference that a query
 * checked earlier, and whose walk reached the depth limit, reaches the limit again.
 */
function reachFlowDepthLimitAgain(self: Checker, file: FileId, e: ExprId): void {
  "use cold";
  if (checkerBound(self, file).canReachFlowDepthLimit() && self.p.flowsTooDeep.get(self.task, [file, e]) !== null) {
    self.disableFlowAnalysis(file);
  }
}

/**
 * Returns what is accessed if `e` is among `Program.accessesOfAnyInCycles`, otherwise `e`. Checks the indexes in
 * between.
 */
function checkAccessOfAnyInCycle(self: Checker, file: FileId, e: ExprId): ExprId {
  "use cold";
  const hir = checkerHir(self, file);
  let accessed: ExprId = e;
  if (exprIdIsSome(e)) {
    const kind = hir.exprs[e].kind;
    if (
      (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) &&
      self.p.accessesOfAnyInCycles.get(self.task, [file, e]) !== null
    ) {
      for (;;) {
        const kind = hir.exprs[accessed].kind;
        if (kind.kind === ExprKindTag.Dot) {
          accessed = kind.obj;
        } else if (kind.kind === ExprKindTag.Index) {
          const obj = kind.obj;
          checkExpression(self, file, kind.index);
          accessed = obj;
        } else {
          break;
        }
      }
    }
  }
  return accessed;
}

/**
 * True if `e` is the name of `{ e = 1 }` outside a destructuring pattern. There
 * `checkShorthandPropertyAssignment` checks the `ObjectAssignmentInitializer` instead, so
 * nothing resolves the name.
 */
export function isNameWithObjectAssignmentInitializer(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const parentOfExpr = bound.parentOfExpr(e);
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const assignment = parentOfExpr.value;
  const kind = hir.exprs[assignment].kind;
  if (!(kind.kind === ExprKindTag.Assign && kind.op === 255 && kind.target === e)) return false;
  const boundParentOfExpr = bound.parentOfExpr(assignment);
  return (
    boundParentOfExpr.kind === ParentKind.Prop &&
    hir.props[boundParentOfExpr.value].kind === PropKind.Shorthand &&
    bound.getAssignmentTarget(hir, bound.propOwner[boundParentOfExpr.value]) === null
  );
}

/**
 * `checkDestructuringAssignment`, restricted to what it visits. A literal is destructured, and
 * anything else, including a parenthesized literal, is an expression
 * (`checkReferenceAssignment`). A target with a default is its own assignment.
 */
function checkDestructuringAssignmentTarget(self: Checker, file: FileId, e: ExprId): void {
  const hir = checkerHir(self, file);
  if (exprIdIsNone(e)) return;
  const kind = hir.exprs[e].kind;
  if (kind.kind === ExprKindTag.Object) {
    const properties = kind.value;
    if (!isParenthesized(hir, e)) {
      const from = properties.start;
      const end = (properties.start + properties.len) >>> 0;
      const count = end - from;
      for (let i = 0; i < count; i++) {
        const p = propIdFrom(from + i);
        // A rest element that isn't last is rejected and not visited. Neither is a
        // member that isn't a property assignment, nor its name.
        const kind = hir.props[p].kind;
        const continues = kind === PropKind.Init || kind === PropKind.Shorthand || (kind === PropKind.Spread && i + 1 === properties.len);
        const key = hir.props[p].key;
        if (key.kind === PropKeyKind.Computed && continues) {
          const key2 = key.value;
          checkExpression(self, file, key2);
        } else if (key.kind === PropKeyKind.Computed) {
          const key2 = key.value;
          leaveUnvisited(self, file, key2);
        }
        if (continues) checkDestructuringAssignmentTarget(self, file, hir.props[p].value);
      }
      return;
    }
  }
  if (kind.kind === ExprKindTag.Array) {
    const elements = kind.value;
    if (!isParenthesized(hir, e)) {
      const range = elements.range();
      const all = hir.ids;
      const [from, to] = range;
      const count = to - from;
      for (let i = 0; i < count; i++) {
        const element = exprIdFrom(all[from + i]);
        const kind = hir.exprs[element].kind;
        if (kind.kind === ExprKindTag.Spread) {
          const rest = kind.value;
          const kind2 = hir.exprs[rest].kind;
          const hasDefault = kind2.kind === ExprKindTag.Assign && kind2.op === 255 && !isParenthesized(hir, rest);
          if (i + 1 === elements.len && !hasDefault) checkDestructuringAssignmentTarget(self, file, rest);
        } else {
          checkDestructuringAssignmentTarget(self, file, element);
        }
      }
      return;
    }
  }
  checkExpression(self, file, e);
}

/** `checkJsxElementDeferred`, `checkJsxSelfClosingElementDeferred` */
function checkJsxElementDeferred(checker: Checker, file: FileId, jsx: JsxId): void {
  const hir = checkerHir(checker, file);
  const list = hir.jsx;
  const tag = (list !== null ? list.all() : [])[jsx].tag;
  const tag2 = exprIdSome(tag);
  checkExpression(checker, file, tag2 !== null && jsxIntrinsicTagName(checker, file, tag2) === null ? tag2 : EXPR_ID_NONE);
  const list2 = hir.jsx;
  checkTypeNodes(checker, file, (list2 !== null ? list2.all() : [])[jsx].typeArgs);
  const list3 = hir.jsx;
  const jsx2 = (list3 !== null ? list3.all() : [])[jsx];
  const list4 = hir.jsx;
  const jsx3 = (list4 !== null ? list4.all() : [])[jsx];
  const fromStart = jsx3.attrs.start;
  const end = (jsx3.attrs.start + jsx3.attrs.len) >>> 0;
  const first = fromStart < end ? propIdFrom(fromStart) : null;
  const element = first !== null ? checkerBound(checker, file).propOwner[first] : null;
  const isNeverChecked = element !== null && areJsxAttributesNeverChecked(checker, file, element);
  const list5 = hir.jsx;
  const self = (list5 !== null ? list5.all() : [])[jsx].attrs;
  const from2 = self.start;
  const end2 = (self.start + self.len) >>> 0;
  for (let i = from2; i < end2; i++) {
    const p = propIdFrom(i);
    const exprId = hir.props[p].value;
    if (isNeverChecked) {
      if (exprIdIsSome(exprId)) {
        const start = startOf(checker, file, exprId);
        neverCheck(checker, file, start, endOfExpr(checker, file, exprId));
      }
      continue;
    }
    checkExpression(checker, file, exprId);
    if (hir.props[p].kind === PropKind.Spread) checkSpread(checker, file, checkerBound(checker, file).propOwner[p], p);
  }
  const list6 = hir.jsx;
  const tag3 = (list6 !== null ? list6.all() : [])[jsx].closeTag;
  const tag4 = exprIdSome(tag3);
  checkExpression(checker, file, tag4 !== null && jsxIntrinsicTagName(checker, file, tag4) === null ? tag4 : EXPR_ID_NONE);
  const list7 = hir.jsx;
  const pair = (list7 !== null ? list7.all() : [])[jsx].children.range();
  const all = hir.ids;
  const [pairFrom, to] = pair;
  for (let i = pairFrom; i < to; i++) checkExpression(checker, file, exprIdFrom(all[i]));
}

/**
 * FOR SPEED: true if `checkSourceElement(node)` leaves nothing for `getTypeFromTypeNode(node)` to
 * resolve, so `getTypeOfSymbol` of the property that `node` annotates can't close a cycle.
 * `checkTypeOperator`, `checkConditionalType`, `checkArrayType` and `checkJSDocType` visit the
 * children and don't request the type of `node`.
 */
function isResolvedByCheckSourceElement(hir: Pinned<FileInInArena>, node: TypeNodeId): boolean {
  // The parser builds `T[][][]..` in a loop, so nothing bounds its depth.
  while (typeNodeIdIsSome(node)) {
    const kind = hir.types[node].kind;
    if (!(kind.kind === TypeNodeKindTag.Array || kind.kind === TypeNodeKindTag.Readonly)) break;
    node = kind.value;
  }
  if (!typeNodeIdIsSome(node)) return false;
  const kind = hir.types[node].kind;
  return !(kind.kind === TypeNodeKindTag.Keyof || kind.kind === TypeNodeKindTag.Cond || kind.kind === TypeNodeKindTag.JSDoc);
}
