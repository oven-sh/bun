"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../../rust/core.ts";
import { saturatingAddU32 } from "../../../../rust/integers.ts";
import { at5, with5 } from "../../../../rust/lists.ts";
import { type Aim, aim, aimed } from "../../../../rust/pointers.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { u64, wrapU64 } from "dough";
import {
  awaited as symbolsAwaited,
  computeAcceptedPrimitives,
  filter,
  filterGrownUnion,
  growthOf,
  returnTypeOfFn,
  typeOfExpr,
  typeOfParam,
  typeOfPat,
  typeOfThisParameter,
} from "../../../ahead.ts";
import "../../../common/answers.ts";
import {
  type OfClassIdAndAtomAtom,
  OfFileIdAndTypeNodeId,
  OfMaybeInferredFromUseUsage,
  OfU32AndMaybeRefInferredFromUseMembersByName,
  OfU32AndTypeQuestion,
  OfU32AndUsizeAndUsize,
  OfUsize,
} from "../../../common/manuals.ts";
import { allocSliceCopy } from "../../../model/alloc/mimalloc-arena.ts";
import { Rc } from "../../../model/alloc/rcs/rc.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { HashSet } from "../../../model/std/collections/hash/set.ts";
import { OfU32, type SemaAtom } from "../../atom.ts";
import { type BoundInInArena, OfSymbolId, ParentKind, type SymbolId, symbolIdIsSome } from "../../bind/index.ts";
import { BindingKind } from "../../bind/runtime.ts";
import type { AliasMentions } from "./alias-mentions.ts";
import {
  type CallTarget,
  type ClassDeclaration,
  ClassDeclarationKind,
  type ClassRef,
  type ClassShape,
  type EnumConstant,
  type FunctionRef,
  GaveUp,
  type IndexSignature,
  type MemberLookup,
  type ObjectMember,
  OfClassDeclaration,
  OfFunctionRef,
  type QueryLimit,
  type QueryLimits,
  QueryStatistics,
  type SignatureShape,
  ThrownGaveUp,
  ToGaveUpOfQueryStatistics,
  ToMembersGaveUpOfQueryStatistics,
  type WrittenType,
  WrittenTypeKind,
  gaveUpIsFunctionOfKey,
  queryLimitsGet,
} from "./answers.ts";
import type { BuiltinTypeSymbols } from "./builtin-types.ts";
import {
  computeFunctionResult,
  computeFunctionSignature,
  computeResolvedCall,
  computeSignature,
  findFileOfSignature,
} from "./call-target.ts";
import { computeClassOfBinding, computeClassShape, computeConstructorFunctionShape } from "./class-shape.ts";
import { isDeadExpression } from "./compiled-file.ts";
import { completeConstructorFunctionShape } from "./constructor-function-parents.ts";
import { computeConstantEnumAccess, computeEnumConstant } from "./enum-constants.ts";
import {
  type MembersByName,
  type MembersOfClasses,
  type MethodsByName,
  OfInferredFromUseSubject,
  PartsRemembered,
  Queries,
  ReferenceIndex,
  type Subject,
  type TypeState,
  TypesInProgress,
  type Usage,
  type UsageState,
} from "./inferred-from-use.ts";
import {
  KeptMemo,
  type ObjectAnswers,
  ToAwaitedOfTypeAnswers,
  ToBuiltinBaseOfObjectAnswers,
  ToIdentityOfTypeAnswers,
  ToIndexSignaturesOfObjectAnswers,
  ToPrimitivesOfObjectAnswers,
  ToShapeOfTypeAnswers,
  type TypeAnswers,
  TypeQuestion,
  type TypeRow,
} from "./kept-answers.ts";
import { typeLeftByCheck } from "./lowering-hooks.ts";
import { computeFindMember, computeIndexSignatures, computeMemberAccess, computeObjectMembers } from "./object-members.ts";
import type { NamedValues } from "./prototype-links.ts";
import type { Trust } from "./trust.ts";
import type { ObjectOrigin, TypeIdentity } from "./type-identity.ts";
import { computeObjectOrigin, computeTypeIdentity } from "./type-identity/walk.ts";
import type { PrimitiveKinds, TypeShape } from "./type-shape.ts";
import { computeBuiltinBase } from "./type-shape/builtin-subtypes.ts";
import { computeTypeShape } from "./type-shape/walk.ts";
import { computeWrittenType, computeWrittenVariableType } from "./written-type.ts";
import { checkSourceFileSilently } from "../check-source-file.ts";
import {
  apparentTypeOfContextualType,
  contextualType as contextContextualType,
  contextualTypeOrUnresolved,
  popContextualType,
  pushContextualType,
} from "../context.ts";
import { reportsSemanticErrors } from "../errors-js.ts";
import type { Checker } from "../flow.ts";
import {
  Requested,
  WORK_TRAP_DISARMED,
  atoms,
  beginRecheck,
  beginStackOfQuestion,
  checkerBound,
  checkerFlags,
  checkerHir,
  endRecheck,
  endStackOfQuestion,
  everyType,
  forgetRejected,
  isErrorType,
  isNullish,
  isStackLow,
  isUnion,
  parts,
} from "../index.ts";
import { toValidUtf8, typeToString } from "../print.ts";
import type { Growth } from "../unions.ts";
import {
  type ClassId,
  type EnumMemberId,
  type ExprId,
  ExprKindTag,
  FN_ID_NONE,
  type FnId,
  OfExprId,
  type OfFnId,
  type ParamId,
  type PatId,
  type TypeNodeId,
  exprIdSome,
} from "../../hir.ts";
import type { FileInInArena } from "../../node.ts";
import { type FileId, type Files, OfSym, type Sym } from "../../program.ts";
import { FileRole } from "../../program/code-graph.ts";
import { type EnumValue, OfSigId, OfTypesTypeId, PRIMITIVE, type SigId, TYPE_ID_BLANK, TYPE_ID_NEVER, type TypeId } from "../../types.ts";

export class QueryInputs implements Value {
  constructor(
    public roles: Lasting<FileRole[]>,
    readonly checkedElsewhere: Lasting<FileId[]>,
    readonly builtinTypes: Pinned<BuiltinTypeSymbols>,
    readonly namedValues: NamedValues,
    readonly aliasMentions: AliasMentions | null,
    readonly maxInferenceNodes: u64,
    readonly limits: QueryLimits,
  ) {}
}

export class Memo {
  constructor(
    readonly gaveUp: Inline<Pinned<HashMap<[TypeId, TypeQuestion], GaveUp, typeof OfU32AndTypeQuestion>>>,
    readonly members: Inline<Pinned<HashMap<TypeId, Lasting<ObjectMember[]> | ThrownGaveUp, typeof OfTypesTypeId>>>,
    readonly signatures: Inline<Pinned<HashMap<SigId, SignatureShape, typeof OfSigId>>>,
    readonly functionSignatures: Inline<Pinned<HashMap<FunctionRef, SignatureShape, typeof OfFunctionRef>>>,
    readonly classes: Inline<Pinned<HashMap<ClassDeclaration, ClassShape | null, typeof OfClassDeclaration>>>,
    readonly namesOfFieldsAskedAbout: Inline<Pinned<HashMap<u32, [ClassId, SemaAtom], typeof OfU32>>>,
    public readsOfFieldsOffThis: Pinned<HashMap<[ClassId, SemaAtom], Pinned<Vec<ExprId>>, typeof OfClassIdAndAtomAtom>> | null,
    readonly ownConstructorFunctionShapes: Inline<Pinned<HashMap<FunctionRef, ClassShape | null, typeof OfFunctionRef>>>,
    readonly variables: Inline<Pinned<HashMap<Sym, WrittenType, typeof OfSym>>>,
    readonly memberTrusts: Inline<Pinned<HashMap<usize, Trust, typeof OfUsize>>>,
    readonly memberAccesses: Inline<Pinned<HashMap<ExprId, MemberLookup | ThrownGaveUp, typeof OfExprId>>>,
    readonly resolvedCalls: Inline<Pinned<HashMap<ExprId, CallTarget | null | ThrownGaveUp, typeof OfExprId>>>,
    readonly contextualTypes: Inline<Pinned<HashMap<ExprId, TypeId | null | ThrownGaveUp, typeof OfExprId>>>,
    readonly literalContexts: Inline<Pinned<HashMap<ExprId, TypeId | null, typeof OfExprId>>>,
    readonly unwrittenForms: Inline<Pinned<HashMap<[FileId, TypeNodeId], GaveUp, typeof OfFileIdAndTypeNodeId>>>,
    readonly aliasForms: Inline<Pinned<HashMap<Sym, AliasForm, typeof OfSym>>>,
    readonly referenceIndex: Inline<Pinned<ReferenceIndex>>,
    readonly firstSpreadArguments: Inline<Pinned<HashMap<ExprId, u32, typeof OfExprId>>>,
    public methodsByName: Pinned<Rc<Pinned<MethodsByName>, Pinned<MethodsByName>>> | null,
    public membersOfClasses: Pinned<Rc<Pinned<MembersOfClasses>, Pinned<MembersOfClasses>>> | null,
    public exportedSymbols: Pinned<HashSet<Sym, typeof OfSym>> | null,
    readonly parametersTakingElements: Inline<Pinned<HashMap<[SemaAtom, usize, usize], u8, typeof OfU32AndUsizeAndUsize, Buf>>>,
    readonly usages: Inline<Pinned<HashMap<Subject, UsageState, typeof OfInferredFromUseSubject>>>,
    readonly usagesThatLackedStack: Inline<Pinned<Vec<Subject>>>,
    readonly inferredTypes: Inline<Pinned<HashMap<Subject, TypeState, typeof OfInferredFromUseSubject>>>,
    /** The functions about whose results and parameters something has been inferred since `note_functions_inferred`. */
    public functionsInferred: Pinned<Vec<FnId>> | null,
    readonly typesOfParts: Inline<
      Pinned<HashMap<Pinned<Usage> | null, [Pinned<Rc<Pinned<Usage>, Pinned<Usage>>>, TypeId], typeof OfMaybeInferredFromUseUsage>>
    >,
    readonly partsRemembered: Pinned<Rc<Pinned<PartsRemembered>, Pinned<PartsRemembered>>>,
    readonly membersFound: Inline<
      Pinned<
        HashMap<
          [TypeId, Gc<Ref<MembersByName>> | null],
          [Pinned<Rc<MembersByName, Gc<Ref<MembersByName>>>>, boolean],
          typeof OfU32AndMaybeRefInferredFromUseMembersByName
        >
      >
    >,
    readonly unionsWithoutNullish: Inline<Pinned<HashMap<TypeId, TypeId, typeof OfTypesTypeId>>>,
    readonly typesInProgress: Inline<Pinned<TypesInProgress>>,
    readonly sumsUsedAsInt32: Inline<Pinned<HashMap<ExprId, boolean, typeof OfExprId>>>,
    readonly symbolsGivenProducts: Inline<Pinned<HashMap<SymbolId, GivenProduct, typeof OfSymbolId>>>,
    readonly evaluatedForSomeValuesOnly: Inline<Pinned<HashMap<ExprId, boolean, typeof OfExprId>>>,
    public declaredSignatures: Pinned<
      Rc<Pinned<HashMap<FnId, Pinned<Vec<SigId>>, typeof OfFnId>>, Pinned<HashMap<FnId, Pinned<Vec<SigId>>, typeof OfFnId>>>
    > | null,
  ) {}

  static default(): Memo {
    return new Memo(
      /* gaveUp */ HashMap.default2(OfU32AndTypeQuestion),
      /* members */ HashMap.default2(OfTypesTypeId),
      /* signatures */ HashMap.default2(OfSigId),
      /* functionSignatures */ HashMap.default2(OfFunctionRef),
      /* classes */ HashMap.default2(OfClassDeclaration),
      /* namesOfFieldsAskedAbout */ HashMap.default2(OfU32),
      /* readsOfFieldsOffThis */ null,
      /* ownConstructorFunctionShapes */ HashMap.default2(OfFunctionRef),
      /* variables */ HashMap.default2(OfSym),
      /* memberTrusts */ HashMap.default2(OfUsize),
      /* memberAccesses */ HashMap.default2(OfExprId),
      /* resolvedCalls */ HashMap.default2(OfExprId),
      /* contextualTypes */ HashMap.default2(OfExprId),
      /* literalContexts */ HashMap.default2(OfExprId),
      /* unwrittenForms */ HashMap.default2(OfFileIdAndTypeNodeId),
      /* aliasForms */ HashMap.default2(OfSym),
      ReferenceIndex.default(),
      /* firstSpreadArguments */ HashMap.default2(OfExprId),
      /* methodsByName */ null,
      /* membersOfClasses */ null,
      /* exportedSymbols */ null,
      /* parametersTakingElements */ HashMap.default2_3(OfU32AndUsizeAndUsize),
      /* usages */ HashMap.default2(OfInferredFromUseSubject),
      /* usagesThatLackedStack */ new Vec<Subject>(),
      /* inferredTypes */ HashMap.default2(OfInferredFromUseSubject),
      /* functionsInferred */ null,
      /* typesOfParts */ HashMap.default2(OfMaybeInferredFromUseUsage),
      Rc.default_2(PartsRemembered.default),
      /* membersFound */ HashMap.default2(OfU32AndMaybeRefInferredFromUseMembersByName),
      /* unionsWithoutNullish */ HashMap.default2(OfTypesTypeId),
      TypesInProgress.default(),
      /* sumsUsedAsInt32 */ HashMap.default2(OfExprId),
      /* symbolsGivenProducts */ HashMap.default2(OfSymbolId),
      /* evaluatedForSomeValuesOnly */ HashMap.default2(OfExprId),
      /* declaredSignatures */ null,
    );
  }
}

export class GivenProduct implements Value {
  constructor(
    readonly isGiven: boolean,
    readonly ranOutOfTerms: boolean,
  ) {}
}

export const enum AliasFormKind {
  InProgress,
  Computed,
}
export type AliasForm =
  { readonly kind: AliasFormKind.InProgress } | { readonly kind: AliasFormKind.Computed; readonly value: TypeId | ThrownGaveUp };

export const enum AliasScan {
  InProgress,
  MentionsUntrustedAlias,
  MentionsNone,
}

export function withQueries(self: Checker, file: FileId, inputs: Pinned<QueryInputs>, then: (a: Pinned<Queries>) => void): void {
  const readTypesAlone = self.readsTypesAlone;
  self.readsTypesAlone = true;
  if (checkerBound(self, file).hasLoopTypesThatDependOnOrder && !hasCheckedSourceFile(self, file)) checkSourceFileSilently(self, file);
  self.classMembersByName.isOn = true;
  const answeredLowering = self.answersLowering;
  self.answersLowering = true;
  const memoOfChecker = self.aotAnswers.take()[0];
  const flowAnalysisWasDisabled = pinned(self.flowAnalysisDisabled.taken());
  const hadRunOutOfStack = self.ranOutOfStack;
  const queries = pinned(
    new Queries(
      /* c */ self,
      file,
      inputs,
      Memo.default(),
      /* kept */ memoOfChecker.moved(),
      QueryStatistics.default(),
      /* depth */ 0,
      /* stackBaseOfTask */ 0,
      /* flowAnalysisDisabledAround */ new Vec<[u32, Pinned<Vec<u32>>]>(),
      /* unstableAnswers */ 0n,
      /* hasMetInferredMember */ false,
      flowAnalysisWasDisabled.moved(),
      hadRunOutOfStack,
      /* infersNothingFromUse */ false,
      /* answersNothing */ false,
      /* lacksStack */ false,
    ),
  );
  let queriesLives = true;
  try {
    then(queries);
    const memoOfChecker = pinned(queries.kept.moved());
    queries.kept.become(KeptMemo.default());
    queriesLives = false;
    queriesDrop(queries);
    const memoOfChecker2 = pinned(memoOfChecker.outlivingItsBorrow());
    self.aotAnswers.putBack(memoOfChecker2);
    self.answersLowering = answeredLowering;
    self.readsTypesAlone = readTypesAlone;
    return;
  } finally {
    if (queriesLives) queriesDrop(queries);
  }
}

function hasCheckedSourceFile(self: Checker, file: FileId): boolean {
  "use inline";
  const expected = self.expected;
  if (expected === Requested.All || expected === Requested.Types) return reportsSemanticErrors(self, file);
  return false;
}

function queriesDrop(self: Pinned<Queries>): void {
  self.c.classMembersByName.isOn = false;
  const x = pinned(self.flowAnalysisWasDisabled.taken());
  self.c.flowAnalysisDisabled.become(x);
  self.c.ranOutOfStack = self.hadRunOutOfStack;
  self.c.recheckedExprs.clear();
  self.c.recheckedMembers.clear();
  forgetRejected(self.c);
  self.c.workTrap = WORK_TRAP_DISARMED;
}

function forgetWhatAQuestionLeaves(self: Pinned<Queries>): void {
  "use inline";
  // Nothing has been rejected if the trap isn't set. This is called several times for each question.
  if (self.c.workTrap !== WORK_TRAP_DISARMED) {
    forgetRejected(self.c);
    self.c.workTrap = WORK_TRAP_DISARMED;
  }
}

function beginQuestion(self: Pinned<Queries>): [u64, boolean] {
  "use noinline";
  forgetWhatAQuestionLeaves(self);
  if (self.c.flowAnalysisDisabled.length !== 0) setFlowAnalysisDisabledAside(self);
  if (self.depth === 0) self.stackBaseOfTask = beginStackOfQuestion(self.c);
  self.depth = (self.depth + 1) >>> 0;
  const instantiationLimitHits = self.c.instantiationLimitHits;
  const old = self.c.ranOutOfStack;
  self.c.ranOutOfStack = false;
  return [instantiationLimitHits, old];
}

function setFlowAnalysisDisabledAside(self: Pinned<Queries>): void {
  "use cold";
  const disabled = pinned(self.c.flowAnalysisDisabled.taken());
  self.flowAnalysisDisabledAround.push([self.depth, disabled]);
}

function endQuestion(self: Pinned<Queries>, limitHits: u64, hadRunOutOfStack: boolean): GaveUp | null {
  "use noinline";
  self.depth = (self.depth - 1) >>> 0;
  if (self.depth === 0) endStackOfQuestion(self.c, self.stackBaseOfTask);
  if (self.c.leavesDepthLimitUnreported && self.c.instantiationLimitHits !== limitHits)
    self.unstableAnswers = wrapU64(self.unstableAnswers + 1n);
  forgetWhatAQuestionLeaves(self);
  const ranOutOfStack = self.c.ranOutOfStack;
  self.c.ranOutOfStack = hadRunOutOfStack;
  self.lacksStack ||= ranOutOfStack;
  const isFlowAnalysisDisabled = self.c.flowAnalysisDisabled.length !== 0;
  if (isFlowAnalysisDisabled || self.flowAnalysisDisabledAround.length !== 0) putFlowAnalysisDisabledBack(self);
  if (ranOutOfStack) return GaveUp.OutOfStack;
  if (isFlowAnalysisDisabled) return GaveUp.FlowAnalysisDisabled;
  return null;
}

function putFlowAnalysisDisabledBack(self: Pinned<Queries>): void {
  "use cold";
  const depth = self.depth;
  const around =
    self.flowAnalysisDisabledAround.length > 0 &&
    self.flowAnalysisDisabledAround.room[self.flowAnalysisDisabledAround.length - 1][0] === depth
      ? (() => self.flowAnalysisDisabledAround.pop())()
      : null;
  self.c.flowAnalysisDisabled.become(around !== null ? around[1] : pinned(new Vec<u32>()));
}

export function ask<U>(self: Pinned<Queries>, compute: (a: Pinned<Queries>) => U): U {
  if (self.answersNothing || self.lacksStack) return new ThrownGaveUp(refuseQuestion(self)) as U;
  const [limitHits, hadRunOutOfStack] = beginQuestion(self);
  const computed = compute(self);
  const reason = endQuestion(self, limitHits, hadRunOutOfStack);
  const answer: U = (reason !== null ? new ThrownGaveUp(reason) : computed) as U;
  if (answer instanceof ThrownGaveUp) {
    const reason = answer.error;
    noteGaveUp(self, reason, self.depth === 0);
  }
  const u = answer;
  if (u instanceof ThrownGaveUp) return u;
  return u;
}

export function ask_BoolFn(self: Pinned<Queries>, compute: (a: Pinned<Queries>) => boolean | ThrownGaveUp): boolean | ThrownGaveUp {
  if (self.answersNothing || self.lacksStack) return new ThrownGaveUp(refuseQuestion(self));
  const [limitHits, hadRunOutOfStack] = beginQuestion(self);
  const computed = compute(self);
  const reason = endQuestion(self, limitHits, hadRunOutOfStack);
  const answer = reason !== null ? new ThrownGaveUp(reason) : computed;
  if (answer instanceof ThrownGaveUp) {
    const reason = answer.error;
    noteGaveUp(self, reason, self.depth === 0);
  }
  if (answer instanceof ThrownGaveUp) return answer;
  return answer;
}

function ask_UnitFn(self: Pinned<Queries>, compute: (a: Pinned<Queries>) => true | ThrownGaveUp): true | ThrownGaveUp {
  if (self.answersNothing || self.lacksStack) return new ThrownGaveUp(refuseQuestion(self));
  const [limitHits, hadRunOutOfStack] = beginQuestion(self);
  const computed = compute(self);
  const reason = endQuestion(self, limitHits, hadRunOutOfStack);
  const answer = reason !== null ? new ThrownGaveUp(reason) : computed;
  if (answer instanceof ThrownGaveUp) {
    const reason = answer.error;
    noteGaveUp(self, reason, self.depth === 0);
  }
  if (answer instanceof ThrownGaveUp) return answer;
  return true;
}

function refuseQuestion(self: Pinned<Queries>): GaveUp {
  "use cold";
  const reason = self.answersNothing ? GaveUp.Unresolved : GaveUp.OutOfStack;
  noteGaveUp(self, reason, self.depth === 0);
  return reason;
}

function noteGaveUp(self: Pinned<Queries>, reason: GaveUp, isOutermost: boolean): void {
  "use cold";
  if (!gaveUpIsFunctionOfKey(reason)) self.unstableAnswers = wrapU64(self.unstableAnswers + 1n);
  const counts: Aim<[u32, u32, u32, u32, u32]> = isOutermost
    ? new ToGaveUpOfQueryStatistics(self.statistics)
    : new ToMembersGaveUpOfQueryStatistics(self.statistics);
  aim<[u32, u32, u32, u32, u32]>(counts, with5(aimed(counts), reason, (at5(aimed<[u32, u32, u32, u32, u32]>(counts), reason) + 1) >>> 0));
}

export function askWritten(self: Pinned<Queries>, compute: (a: Pinned<Queries>) => WrittenType): WrittenType {
  let asked: TypeId | null | ThrownGaveUp;
  {
    const result = ask<TypeId | null | ThrownGaveUp>(self, queries => {
      const writtenType = compute(queries);
      switch (writtenType.kind) {
        case WrittenTypeKind.Written:
          return writtenType.value;
        case WrittenTypeKind.Unwritten:
          return null;
        case WrittenTypeKind.GaveUp: {
          const reason = writtenType.value;
          return new ThrownGaveUp(reason);
        }
      }
      unreachable();
    });
    asked = result;
  }
  if (!(asked instanceof ThrownGaveUp) && asked !== null) {
    const ty = asked;
    return { kind: WrittenTypeKind.Written, value: ty };
  }
  if (!(asked instanceof ThrownGaveUp) && asked === null) return { kind: WrittenTypeKind.Unwritten };
  if (!(asked instanceof ThrownGaveUp)) unreachable();
  const reason = asked.error;
  return { kind: WrittenTypeKind.GaveUp, value: reason };
}

function askExpression<U>(self: Pinned<Queries>, expression: ExprId, compute: (a: Pinned<Queries>) => U): U {
  const result = ask<U>(self, queries => {
    const result2 = requireLiveExpression(queries, expression);
    if (result2 instanceof ThrownGaveUp) return result2 as U;
    const queriesCompute = compute(queries);
    if (queriesCompute instanceof ThrownGaveUp) return queriesCompute;
    return queriesCompute;
  });
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

function memoized_ExprIdAnswersMemberLookupFn(
  queries: Pinned<Queries>,
  key: ExprId,
  table: (a: Memo) => Pinned<HashMap<ExprId, MemberLookup | ThrownGaveUp, typeof OfExprId>>,
  compute: (a: Pinned<Queries>) => MemberLookup | ThrownGaveUp,
): MemberLookup | ThrownGaveUp {
  const self = table(queries.memo);
  const stored = self.lookUp(key);
  if (stored !== undefined) {
    const result = answerAsKnown(queries, stored);
    if (result instanceof ThrownGaveUp) return result;
    return result;
  }
  const unstableAnswers = queries.unstableAnswers;
  const answer = ask(queries, compute);
  if (queries.unstableAnswers === unstableAnswers) table(queries.memo).insert_7(key, answer);
  if (answer instanceof ThrownGaveUp) return answer;
  return answer;
}

function memoized<U>(
  queries: Pinned<Queries>,
  key: ExprId,
  table: (a: Memo) => Pinned<HashMap<ExprId, U, typeof OfExprId>>,
  compute: (a: Pinned<Queries>) => U,
): U {
  const self = table(queries.memo);
  const stored = self.lookUp(key);
  if (stored !== undefined) {
    const result = answerAsKnown<U>(queries, stored);
    if (result instanceof ThrownGaveUp) return result;
    return result;
  }
  const unstableAnswers = queries.unstableAnswers;
  const answer = ask<U>(queries, compute);
  if (queries.unstableAnswers === unstableAnswers) table(queries.memo).insert_7(key, answer);
  if (answer instanceof ThrownGaveUp) return answer;
  return answer;
}

function answerAsKnown<U>(self: Pinned<Queries>, stored: U): U {
  "use inline";
  if (!(stored instanceof ThrownGaveUp)) {
    noteAnswerIsKnown(self);
    return stored;
  }
  const reason = stored.error;
  return new ThrownGaveUp(giveUpAsKnown(self, reason)) as U;
}

function noteAnswerIsKnown(self: Pinned<Queries>): void {
  "use inline";
  if (self.depth === 0) return;
  forgetWhatAQuestionLeaves(self);
}

function giveUpAsKnown(self: Pinned<Queries>, reason: GaveUp): GaveUp {
  "use cold";
  const asked = ask_UnitFn(self, given => new ThrownGaveUp(reason));
  let e: ThrownGaveUp;
  let gaveUp: GaveUp | null;
  if (asked instanceof ThrownGaveUp) {
    e = asked;
    gaveUp = e.error;
  } else {
    gaveUp = null;
  }
  return gaveUp ?? reason;
}

export function noteInferredMember(self: Pinned<Queries>): void {
  self.hasMetInferredMember = true;
}

function notingInferredMembers(
  self: Pinned<Queries>,
  compute: (a: Pinned<Queries>) => Lasting<ObjectMember[]> | ThrownGaveUp,
): [Lasting<ObjectMember[]> | ThrownGaveUp, boolean] {
  "use inline";
  const hadMet = self.hasMetInferredMember;
  self.hasMetInferredMember = false;
  const computed = compute(self);
  const hasMet = self.hasMetInferredMember;
  self.hasMetInferredMember ||= hadMet;
  return [computed, hasMet];
}

function findGaveUp(self: Pinned<Queries>, ty: TypeId, question: TypeQuestion): GaveUp | null {
  if (self.memo.gaveUp.rows.keys.length === 0) return null;
  return self.memo.gaveUp.get([ty, question]);
}

function keptAboutType<T>(
  self: Pinned<Queries>,
  ty: TypeId,
  question: TypeQuestion,
  slot: (a: Pinned<TypeAnswers>) => Aim<T | null>,
  compute: (a: Pinned<Queries>) => T | ThrownGaveUp,
): T | ThrownGaveUp {
  const row = self.kept.typeRow(ty);
  const known = aimed<T | null>(slot(self.kept.typeAt(row)));
  if (known !== null) {
    const result = answerAsKnown<T | ThrownGaveUp>(self, known);
    if (result instanceof ThrownGaveUp) return result;
    return result;
  }
  const result = askAboutType<T>(self, ty, row, question, slot, compute);
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

function askAboutType<T>(
  self: Pinned<Queries>,
  ty: TypeId,
  row: TypeRow,
  question: TypeQuestion,
  slot: (a: Pinned<TypeAnswers>) => Aim<T | null>,
  compute: (a: Pinned<Queries>) => T | ThrownGaveUp,
): T | ThrownGaveUp {
  const reason = findGaveUp(self, ty, question);
  if (reason !== null) {
    const result = answerAsKnown<T | ThrownGaveUp>(self, new ThrownGaveUp(reason));
    if (result instanceof ThrownGaveUp) return result;
    return result;
  }
  const unstableAnswers = self.unstableAnswers;
  const answer = ask<T | ThrownGaveUp>(self, compute);
  if (self.unstableAnswers === unstableAnswers) {
    if (!(answer instanceof ThrownGaveUp)) {
      const to = slot(self.kept.typeToChange(row));
      aim<T | null>(to, answer);
    } else {
      const reason = answer.error;
      self.memo.gaveUp.insert([ty, question], reason);
    }
  }
  if (answer instanceof ThrownGaveUp) return answer;
  return answer;
}

function keptAboutObjectType<T>(
  self: Pinned<Queries>,
  ty: TypeId,
  question: TypeQuestion,
  slot: (a: Pinned<ObjectAnswers>) => Aim<T | null>,
  compute: (a: Pinned<Queries>) => T | ThrownGaveUp,
): T | ThrownGaveUp {
  const row = self.kept.objectRow(ty);
  const known = aimed<T | null>(slot(self.kept.objectAt(row)));
  if (known !== null) {
    const result = answerAsKnown<T | ThrownGaveUp>(self, known);
    if (result instanceof ThrownGaveUp) return result;
    return result;
  }
  const reason = findGaveUp(self, ty, question);
  if (reason !== null) {
    const result = answerAsKnown<T | ThrownGaveUp>(self, new ThrownGaveUp(reason));
    if (result instanceof ThrownGaveUp) return result;
    return result;
  }
  const unstableAnswers = self.unstableAnswers;
  const answer: T | ThrownGaveUp = ask(self, compute);
  if (self.unstableAnswers === unstableAnswers) {
    if (!(answer instanceof ThrownGaveUp)) {
      const to = slot(self.kept.objectToChange(row));
      aim<T | null>(to, answer);
    } else {
      const reason = answer.error;
      self.memo.gaveUp.insert([ty, question], reason);
    }
  }
  if (answer instanceof ThrownGaveUp) return answer;
  return answer;
}

function keptAboutObjectType_OptionTypeShapeTypeShapeFn(
  self: Pinned<Queries>,
  ty: TypeId,
  question: TypeQuestion,
  slot: (a: Pinned<ObjectAnswers>) => Aim<TypeShape | null | undefined>,
  compute: (a: Pinned<Queries>) => TypeShape | null | ThrownGaveUp,
): TypeShape | null | ThrownGaveUp {
  const row = self.kept.objectRow(ty);
  const known = aimed<TypeShape | null | undefined>(slot(self.kept.objectAt(row)));
  if (known !== undefined) {
    const result = answerAsKnown<TypeShape | null | ThrownGaveUp>(self, known);
    if (result instanceof ThrownGaveUp) return result;
    return result;
  }
  const reason = findGaveUp(self, ty, question);
  if (reason !== null) {
    const result = answerAsKnown<TypeShape | null | ThrownGaveUp>(self, new ThrownGaveUp(reason));
    if (result instanceof ThrownGaveUp) return result;
    return result;
  }
  const unstableAnswers = self.unstableAnswers;
  const answer = ask<TypeShape | null | ThrownGaveUp>(self, compute);
  if (self.unstableAnswers === unstableAnswers) {
    if (!(answer instanceof ThrownGaveUp)) {
      const to = slot(self.kept.objectToChange(row));
      aim<TypeShape | null | undefined>(to, answer);
    } else {
      const reason = answer.error;
      self.memo.gaveUp.insert([ty, question], reason);
    }
  }
  if (answer instanceof ThrownGaveUp) return answer;
  return answer;
}

export function findKnownIdentity(self: Pinned<Queries>, ty: TypeId): TypeIdentity | null {
  const type2 = self.kept.findType(ty);
  if (type2 === null) return null;
  return type2.identity;
}

export function rememberIdentity(self: Pinned<Queries>, ty: TypeId, identity: TypeIdentity, unstableAnswers: u64): void {
  if (self.unstableAnswers === unstableAnswers) {
    const row = self.kept.typeRow(ty);
    self.kept.typeToChange(row).identity = identity;
  }
}

function memoizedRecord(
  queries: Pinned<Queries>,
  key: ClassDeclaration,
  table: (a: Memo) => Pinned<HashMap<ClassDeclaration, ClassShape | null, typeof OfClassDeclaration>>,
  compute: (a: Pinned<Queries>) => ClassShape | null,
): ClassShape | null {
  const self = table(queries.memo);
  const stored = self.lookUp(key);
  if (stored !== undefined) {
    return stored;
  }
  const unstableAnswers = queries.unstableAnswers;
  queries.depth = (queries.depth + 1) >>> 0;
  const record = compute(queries);
  queries.depth = (queries.depth - 1) >>> 0;
  if (queries.unstableAnswers === unstableAnswers) table(queries.memo).insert_2(key, record);
  return record;
}

function memoizedRecord_FunctionRefOptionClassShapeFn(
  queries: Pinned<Queries>,
  key: FunctionRef,
  table: (a: Memo) => Pinned<HashMap<FunctionRef, ClassShape | null, typeof OfFunctionRef>>,
  compute: (a: Pinned<Queries>) => ClassShape | null,
): ClassShape | null {
  const self = table(queries.memo);
  const stored = self.lookUp(key);
  if (stored !== undefined) {
    return stored;
  }
  const unstableAnswers = queries.unstableAnswers;
  queries.depth = (queries.depth + 1) >>> 0;
  const record = compute(queries);
  queries.depth = (queries.depth - 1) >>> 0;
  if (queries.unstableAnswers === unstableAnswers) table(queries.memo).insert_2(key, record);
  return record;
}

function memoizedRecord_FunctionRefSignatureShapeFn(
  queries: Pinned<Queries>,
  key: FunctionRef,
  table: (a: Memo) => Pinned<HashMap<FunctionRef, SignatureShape, typeof OfFunctionRef>>,
  compute: (a: Pinned<Queries>) => SignatureShape,
): SignatureShape {
  const self = table(queries.memo);
  const stored = self.lookUp(key);
  if (stored !== undefined) {
    return stored;
  }
  const unstableAnswers = queries.unstableAnswers;
  queries.depth = (queries.depth + 1) >>> 0;
  const record = compute(queries);
  queries.depth = (queries.depth - 1) >>> 0;
  if (queries.unstableAnswers === unstableAnswers) table(queries.memo).insert(key, record);
  return record;
}

function memoizedRecord_SigIdSignatureShapeFn(
  queries: Pinned<Queries>,
  key: SigId,
  table: (a: Memo) => Pinned<HashMap<SigId, SignatureShape, typeof OfSigId>>,
  compute: (a: Pinned<Queries>) => SignatureShape,
): SignatureShape {
  const self = table(queries.memo);
  const stored = self.lookUp(key);
  if (stored !== undefined) {
    return stored;
  }
  const unstableAnswers = queries.unstableAnswers;
  queries.depth = (queries.depth + 1) >>> 0;
  const record = compute(queries);
  queries.depth = (queries.depth - 1) >>> 0;
  if (queries.unstableAnswers === unstableAnswers) table(queries.memo).insert(key, record);
  return record;
}

export function files(self: Pinned<Queries>): Files {
  return self.c.files;
}

export function queriesHir(self: Pinned<Queries>): Pinned<FileInInArena> {
  return checkerHir(self.c, self.file);
}

export function queriesBound(self: Pinned<Queries>): Pinned<BoundInInArena> {
  return checkerBound(self.c, self.file);
}

export function atomBytes(self: Pinned<Queries>, atom: SemaAtom): Bytes {
  return atoms(self.c).bytes(atom);
}

export function queriesRole(self: Pinned<Queries>, file: FileId): FileRole {
  "use inline";
  const role = file < self.inputs.roles.length ? self.inputs.roles[file] : null;
  return role ?? FileRole.TypesOnly;
}

export function queriesLimit(self: Pinned<Queries>, limit: QueryLimit): u64 {
  return queryLimitsGet(self.inputs.limits, limit);
}

export function noteWalkEndedBy(self: Pinned<Queries>, limit: QueryLimit): void {
  "use inline";
  self.statistics.limitHits[limit] = saturatingAddU32(self.statistics.limitHits[limit], 1);
}

export function canonicalSymbol(self: Pinned<Queries>, file: FileId, symbol: SymbolId): Sym {
  const bound = checkerBound(self.c, file);
  const isVariableBesideDeclaration = bound.isAppendedSymbol(symbol) && bound.bindingKind(symbol) === BindingKind.Var;
  if (!isVariableBesideDeclaration) {
    const decls = bound.symbol(symbol).decls;
    if (decls.length === 1) {
      const decl = decls[0];
      const own = bound.symbolOfDeclaration(decl);
      if (symbolIdIsSome(own)) return files(self).sym(file, own);
    }
  }
  return files(self).sym(file, bound.exportedValue(symbol));
}

export function classOfBinding(self: Pinned<Queries>, symbol: Sym): ClassRef | null {
  return computeClassOfBinding(self, symbol);
}

export function expressionType(self: Pinned<Queries>, expression: ExprId): TypeId | ThrownGaveUp {
  if (self.depth === 0 && !self.answersNothing && !self.lacksStack) {
    const result = requireLiveExpression(self, expression);
    if (result instanceof ThrownGaveUp) return result;
    const ty = typeLeftByCheck(self, expression);
    if (ty !== null) {
      const tyResolved = resolved(self, ty);
      if (tyResolved instanceof ThrownGaveUp) return tyResolved;
      return tyResolved;
    }
  }
  const result = askExpression<TypeId | ThrownGaveUp>(self, expression, queries => {
    const file = queries.file;
    const ty = typeOfExpr(queries.c, file, expression);
    const result2 = resolved(queries, ty);
    if (result2 instanceof ThrownGaveUp) return result2;
    return result2;
  });
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

export function predictedExpressionType(self: Pinned<Queries>, expression: ExprId): TypeId | ThrownGaveUp {
  const checked = expressionType(self, expression);
  if (checked instanceof ThrownGaveUp) return checked;
  const ask2 = ask<TypeId | ThrownGaveUp>(self, queries => queries.inferExpressionType(expression, checked));
  if (ask2 instanceof ThrownGaveUp) return ask2;
  return ask2;
}

export function contextualType(self: Pinned<Queries>, expression: ExprId): TypeId | null | ThrownGaveUp {
  const result = memoized(
    self,
    expression,
    memo => memo.contextualTypes,
    queries => {
      const result2 = requireLiveExpression(queries, expression);
      if (result2 instanceof ThrownGaveUp) return result2;
      const contextualType2 = computeContextualType(queries, expression, false);
      if (contextualType2 instanceof ThrownGaveUp) return contextualType2;
      return contextualType2;
    },
  );
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

function computeContextualType(self: Pinned<Queries>, expression: ExprId, isSettled: boolean): TypeId | null | ThrownGaveUp {
  const file = self.file;
  const outer = beginRecheck(self.c);
  const isPushed = pushEnclosingLiteralContext(self, expression);
  const plain = contextContextualType(self.c, file, expression, 0);
  let apparent2: TypeId | null;
  if (plain !== null) {
    if (isPushed) pushContextualType(self.c, file, expression, plain, true);
    const apparent = apparentTypeOfContextualType(self.c, file, expression, 0);
    if (isPushed) popContextualType(self.c);
    apparent2 = apparent;
  } else {
    apparent2 = null;
  }
  if (isPushed) popContextualType(self.c);
  endRecheck(self.c, outer);
  if (!(plain !== null && apparent2 !== null)) return null;
  let plain2: TypeId = plain;
  let apparent: TypeId = apparent2;
  if (isSettled) {
    plain2 = symbolsAwaited(self.c, plain2);
    apparent = symbolsAwaited(self.c, apparent);
  }
  const plain3 = withoutNullish(self, plain2);
  if (plain3 instanceof ThrownGaveUp) return plain3;
  const apparent3 = withoutNullish(self, apparent);
  if (apparent3 instanceof ThrownGaveUp) return apparent3;
  if (plain3 === TYPE_ID_NEVER || apparent3 === TYPE_ID_NEVER) return null;
  if (everyType(self.c, plain3, (c, member) => (checkerFlags(c, member) & PRIMITIVE) !== 0)) return plain3;
  return !isUnion(self.c, apparent3) ? apparent3 : null;
}

function enclosingLiteral(self: Pinned<Queries>, expression: ExprId): ExprId | null {
  const hir = queriesHir(self);
  const bound = queriesBound(self);
  const parentOfExpr = bound.parentOfExpr(expression);
  let literal: ExprId;
  if (parentOfExpr.kind === ParentKind.Prop) {
    const property = parentOfExpr.value;
    literal = bound.propOwner[property];
  } else if (parentOfExpr.kind === ParentKind.Expr) {
    literal = parentOfExpr.value;
  } else {
    return null;
  }
  const literal2 = exprIdSome(literal);
  if (literal2 === null) return null;
  const kind = hir.exprs[literal2].kind;
  return kind.kind === ExprKindTag.Object || kind.kind === ExprKindTag.Array ? literal2 : null;
}

function pushEnclosingLiteralContext(self: Pinned<Queries>, expression: ExprId): boolean {
  const literal = enclosingLiteral(self, expression);
  if (literal === null) return false;
  const expected = literalContext(self, literal);
  if (expected === undefined) return false;
  pushContextualType(self.c, self.file, literal, expected, true);
  return true;
}

function literalContext(self: Pinned<Queries>, literal: ExprId): TypeId | null | undefined {
  const known = self.memo.literalContexts.lookUp(literal);
  if (known !== undefined) {
    return known;
  }
  if (isStackLow(self.c) || self.c.flowAnalysisDisabled.length !== 0) return undefined;
  const isPushed = pushEnclosingLiteralContext(self, literal);
  const expected = contextualTypeOrUnresolved(self.c, self.file, literal, 0);
  if (isPushed) popContextualType(self.c);
  const isFinal = self.c.flowAnalysisDisabled.length === 0 && !self.c.ranOutOfStack && expected !== TYPE_ID_BLANK;
  if (!isFinal) return undefined;
  self.memo.literalContexts.insert_2(literal, expected);
  return expected;
}

export function withoutNullish(self: Pinned<Queries>, ty: TypeId): TypeId | ThrownGaveUp {
  const ty2 = resolved(self, ty);
  if (ty2 instanceof ThrownGaveUp) return ty2;
  if (!isUnion(self.c, ty2)) return isNullish(self.c, ty2) ? TYPE_ID_NEVER : ty2;
  const isUnionOfMany = parts(self.c, ty2).length > 8;
  if (isUnionOfMany) {
    const known = self.memo.unionsWithoutNullish.lookUp(ty2);
    if (known !== undefined) {
      return known;
    }
  }
  const growth = isUnionOfMany ? growthOf(self.c, ty2) : null;
  let grown: TypeId | null;
  if (growth !== null) {
    const f = (growth: Growth): TypeId | null => {
      const soFar = self.memo.unionsWithoutNullish.lookUp(growth.from);
      if (soFar === undefined) return null;
      const keepsAdded = !isNullish(self.c, growth.added);
      return filterGrownUnion(self.c, ty2, growth, soFar, keepsAdded);
    };
    grown = f(growth);
  } else {
    grown = null;
  }
  const filtered: TypeId = grown !== null ? grown : filter(self.c, ty2, (c, member) => !isNullish(c, member));
  if (isUnionOfMany) self.memo.unionsWithoutNullish.insert(ty2, filtered);
  return filtered;
}

export function memberAccess(self: Pinned<Queries>, access: ExprId): MemberLookup | ThrownGaveUp {
  const result = memoized_ExprIdAnswersMemberLookupFn(
    self,
    access,
    memo => memo.memberAccesses,
    (queries): MemberLookup | ThrownGaveUp => {
      const result2 = requireLiveExpression(queries, access);
      if (result2 instanceof ThrownGaveUp) return result2;
      const memberAccess2 = computeMemberAccess(queries, access);
      if (memberAccess2 instanceof ThrownGaveUp) return memberAccess2;
      return memberAccess2;
    },
  );
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

export function resolvedCall(self: Pinned<Queries>, call: ExprId): CallTarget | null | ThrownGaveUp {
  const result = memoized(
    self,
    call,
    memo => memo.resolvedCalls,
    queries => {
      const result2 = requireLiveExpression(queries, call);
      if (result2 instanceof ThrownGaveUp) return result2;
      const resolvedCall2 = computeResolvedCall(queries, call);
      if (resolvedCall2 instanceof ThrownGaveUp) return resolvedCall2;
      return resolvedCall2;
    },
  );
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

export function constantEnumAccess(self: Pinned<Queries>, access: ExprId): EnumValue | null | ThrownGaveUp {
  const result = askExpression(self, access, (queries): EnumValue | null | ThrownGaveUp => {
    const result2 = computeConstantEnumAccess(queries, access);
    if (result2 instanceof ThrownGaveUp) return result2;
    return result2;
  });
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

export function enumMemberValue(self: Pinned<Queries>, member: EnumMemberId): EnumConstant | null | ThrownGaveUp {
  "use inline";
  const result = ask<EnumConstant | null | ThrownGaveUp>(self, queries => computeEnumConstant(queries, queries.file, member));
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

export function writtenType(self: Pinned<Queries>, node: TypeNodeId): WrittenType {
  "use inline";
  return askWritten(self, queries => computeWrittenType(queries, queries.file, node));
}

export function parameterType(self: Pinned<Queries>, parameter: ParamId): TypeId | ThrownGaveUp {
  const result = ask<TypeId | ThrownGaveUp>(self, queries => {
    const file = queries.file;
    const function_ = queriesBound(queries).paramFn[parameter];
    const isThisParameter = function_ !== FN_ID_NONE && checkerHir(queries.c, file).fns[function_].thisParam === parameter;
    const ty = isThisParameter ? typeOfThisParameter(queries.c, file, function_) : typeOfParam(queries.c, file, parameter);
    const ty2 = resolved(queries, ty);
    if (ty2 instanceof ThrownGaveUp) return ty2;
    return queries.inferParameterType(file, parameter, ty2);
  });
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

export function bindingType(self: Pinned<Queries>, pattern: PatId): TypeId | ThrownGaveUp {
  const result = ask<TypeId | ThrownGaveUp>(self, queries => {
    const ty = typeOfPat(queries.c, queries.file, pattern);
    const ty2 = resolved(queries, ty);
    if (ty2 instanceof ThrownGaveUp) return ty2;
    return queries.inferBindingType(pattern, ty2);
  });
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

export function returnType(self: Pinned<Queries>, function_: FnId): TypeId | ThrownGaveUp {
  const result = ask<TypeId | ThrownGaveUp>(self, queries => {
    const ty = returnTypeOfFn(queries.c, queries.file, function_);
    const ty2 = resolved(queries, ty);
    if (ty2 instanceof ThrownGaveUp) return ty2;
    return queries.inferResultType(queries.file, function_, ty2);
  });
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

export function writtenVariableType(self: Pinned<Queries>, symbol: Sym): WrittenType {
  const known = self.kept.variables.lookUp(symbol);
  if (known !== undefined) {
    return known;
  }
  const stored = self.memo.variables.lookUp(symbol);
  if (stored !== undefined) {
    return stored;
  }
  const unstableAnswers = self.unstableAnswers;
  self.depth = (self.depth + 1) >>> 0;
  const written = computeWrittenVariableType(self, symbol);
  self.depth = (self.depth - 1) >>> 0;
  const isAnswer = written.kind !== WrittenTypeKind.GaveUp;
  if (self.unstableAnswers !== unstableAnswers) {
    if (isAnswer) {
      const i = self.memo.variables.find(symbol);
      if ((i !== null ? self.memo.variables.rows.remove(i) : null) !== null) self.kept.variables.insert(symbol, written);
    }
  } else if (isAnswer) {
    self.kept.variables.insert(symbol, written);
  } else {
    self.memo.variables.insert(symbol, written);
  }
  return written;
}

export function functionSignature(self: Pinned<Queries>, function_: FunctionRef): SignatureShape {
  return memoizedSignature(
    self,
    function_,
    function_.file,
    memo => memo.functionSignatures,
    kept => kept.functionSignatures,
    queries => computeFunctionSignature(queries, function_),
  );
}

export function functionResult(self: Pinned<Queries>, function_: FunctionRef): TypeId | ThrownGaveUp {
  "use inline";
  const result = computeFunctionResult(self, function_);
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

export function queriesSignature(self: Pinned<Queries>, signature: SigId): SignatureShape {
  "use inline";
  return memoizedSignature_SigIdFn(
    self,
    signature,
    findFileOfSignature(self, signature),
    memo => memo.signatures,
    kept => kept.signatures,
    queries => computeSignature(queries, signature),
  );
}

function memoizedSignature(
  queries: Pinned<Queries>,
  key: FunctionRef,
  fileOfParameters: FileId | null,
  table: (a: Memo) => Pinned<HashMap<FunctionRef, SignatureShape, typeof OfFunctionRef>>,
  kept: (a: Pinned<KeptMemo>) => Pinned<HashMap<FunctionRef, SignatureShape, typeof OfFunctionRef>>,
  compute: (a: Pinned<Queries>) => SignatureShape,
): SignatureShape {
  const holdsEverywhereElse = fileOfParameters !== queries.file;
  if (holdsEverywhereElse) {
    const self = kept(queries.kept);
    const known = self.lookUp(key);
    if (known !== undefined) {
      return known;
    }
  }
  let wasKnown = !holdsEverywhereElse;
  if (!wasKnown) {
    const self = table(queries.memo);
    wasKnown = self.has(key);
  }
  const shape = memoizedRecord_FunctionRefSignatureShapeFn(queries, key, table, compute);
  if (!wasKnown) {
    const self = table(queries.memo);
    const i = self.find(key);
    if ((i !== null ? self.rows.remove_3<SignatureShape, Vec<SignatureShape>, SignatureShape>(i) : null) !== null)
      kept(queries.kept).insert(key, shape);
  }
  return shape;
}

function memoizedSignature_SigIdFn(
  queries: Pinned<Queries>,
  key: SigId,
  fileOfParameters: FileId | null,
  table: (a: Memo) => Pinned<HashMap<SigId, SignatureShape, typeof OfSigId>>,
  kept: (a: Pinned<KeptMemo>) => Pinned<HashMap<SigId, SignatureShape, typeof OfSigId>>,
  compute: (a: Pinned<Queries>) => SignatureShape,
): SignatureShape {
  const holdsEverywhereElse = fileOfParameters !== queries.file;
  if (holdsEverywhereElse) {
    const self = kept(queries.kept);
    const known = self.lookUp(key);
    if (known !== undefined) {
      return known;
    }
  }
  let wasKnown = !holdsEverywhereElse;
  if (!wasKnown) {
    const self = table(queries.memo);
    wasKnown = self.has(key);
  }
  const shape = memoizedRecord_SigIdSignatureShapeFn(queries, key, table, compute);
  if (!wasKnown) {
    const self = table(queries.memo);
    const i = self.find(key);
    if ((i !== null ? self.rows.remove_3<SignatureShape, Vec<SignatureShape>, SignatureShape>(i) : null) !== null)
      kept(queries.kept).insert(key, shape);
  }
  return shape;
}

export function classShape(self: Pinned<Queries>, class_: ClassRef): ClassShape {
  "use inline";
  const shape = memoizedRecord(
    self,
    { kind: ClassDeclarationKind.Class, value: class_ },
    memo => memo.classes,
    queries => computeClassShape(queries, class_),
  );
  return shape!;
}

export function constructorFunctionShape(self: Pinned<Queries>, function_: FunctionRef): ClassShape | null {
  "use inline";
  return memoizedRecord(
    self,
    { kind: ClassDeclarationKind.Function, value: function_ },
    memo => memo.classes,
    queries => completeConstructorFunctionShape(queries, function_),
  );
}

export function ownConstructorFunctionShape(self: Pinned<Queries>, function_: FunctionRef): ClassShape | null {
  "use inline";
  return memoizedRecord_FunctionRefOptionClassShapeFn(
    self,
    function_,
    memo => memo.ownConstructorFunctionShapes,
    queries => computeConstructorFunctionShape(queries, function_),
  );
}

export function typeShape(self: Pinned<Queries>, ty: TypeId): TypeShape | ThrownGaveUp {
  const row = self.kept.typeRow(ty);
  const known = self.kept.typeAt(row).shape;
  if (known !== null) {
    noteAnswerIsKnown(self);
    return known;
  }
  const result = askForTypeShape(self, ty, row);
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

function askForTypeShape(self: Pinned<Queries>, ty: TypeId, row: TypeRow): TypeShape | ThrownGaveUp {
  "use noinline";
  const result = askAboutType<TypeShape>(
    self,
    ty,
    row,
    TypeQuestion.Shape,
    answers => new ToShapeOfTypeAnswers(answers),
    queries => {
      const typeShape = computeTypeShape(queries, ty);
      if (typeShape instanceof ThrownGaveUp) return typeShape;
      return typeShape;
    },
  );
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

export function acceptedPrimitives(self: Pinned<Queries>, objectType: TypeId): PrimitiveKinds | ThrownGaveUp {
  const result = keptAboutObjectType<PrimitiveKinds>(
    self,
    objectType,
    TypeQuestion.Primitives,
    answers => new ToPrimitivesOfObjectAnswers(answers),
    queries => {
      const result2 = computeAcceptedPrimitives(queries, objectType);
      if (result2 instanceof ThrownGaveUp) return result2;
      return result2;
    },
  );
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

export function builtinBase(self: Pinned<Queries>, ty: TypeId): TypeShape | null | ThrownGaveUp {
  const result = keptAboutObjectType_OptionTypeShapeTypeShapeFn(
    self,
    ty,
    TypeQuestion.BuiltinBase,
    answers => new ToBuiltinBaseOfObjectAnswers(answers),
    queries => {
      const result2 = computeBuiltinBase(queries, ty);
      if (result2 instanceof ThrownGaveUp) return result2;
      return result2;
    },
  );
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

export function objectMembers(self: Pinned<Queries>, objectType: TypeId): Lasting<ObjectMember[]> | ThrownGaveUp {
  const row = self.kept.objectRow(objectType);
  const known = self.kept.objectAt(row).members;
  if (known !== null) {
    const result = answerAsKnown<Lasting<ObjectMember[]> | ThrownGaveUp>(self, known);
    if (result instanceof ThrownGaveUp) return result;
    return result;
  }
  const stored = self.memo.members.lookUp(objectType);
  if (stored !== undefined) {
    const result = answerAsKnown(self, stored);
    if (result instanceof ThrownGaveUp) return result;
    return result;
  }
  const unstableAnswers = self.unstableAnswers;
  const objectMembers2 = notingInferredMembers(self, queries => {
    const result = ask(queries, (queries2): Lasting<ObjectMember[]> | ThrownGaveUp => {
      const result2 = computeObjectMembers(queries2, objectType);
      if (result2 instanceof ThrownGaveUp) return result2;
      return result2;
    });
    if (result instanceof ThrownGaveUp) return result;
    return result;
  });
  const [answer, hasInferredMember] = objectMembers2;
  if (self.unstableAnswers === unstableAnswers) {
    if (!(answer instanceof ThrownGaveUp) && !hasInferredMember) {
      self.kept.objectToChange(row).members = answer as Lasting<ObjectMember[]> | null;
    } else {
      self.memo.members.insert_7(objectType, answer);
    }
  }
  if (answer instanceof ThrownGaveUp) return answer;
  return answer;
}

export function indexSignatures(self: Pinned<Queries>, objectType: TypeId): Lasting<IndexSignature[]> | ThrownGaveUp {
  const result = keptAboutObjectType<Lasting<IndexSignature[]>>(
    self,
    objectType,
    TypeQuestion.IndexSignatures,
    answers => new ToIndexSignaturesOfObjectAnswers(answers),
    queries => {
      const result2 = computeIndexSignatures(queries, objectType);
      if (result2 instanceof ThrownGaveUp) return result2;
      return result2;
    },
  );
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

export function findMember(self: Pinned<Queries>, receiver: TypeId, name: SemaAtom): MemberLookup | ThrownGaveUp {
  const result = ask(self, (queries): MemberLookup | ThrownGaveUp => {
    const result2 = computeFindMember(queries, receiver, name);
    if (result2 instanceof ThrownGaveUp) return result2;
    return result2;
  });
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

export function awaitedType(self: Pinned<Queries>, ty: TypeId): TypeId | ThrownGaveUp {
  const result = keptAboutType<TypeId>(
    self,
    ty,
    TypeQuestion.Awaited,
    answers => new ToAwaitedOfTypeAnswers(answers),
    queries => {
      const ty2 = resolved(queries, ty);
      if (ty2 instanceof ThrownGaveUp) return ty2;
      const awaited = symbolsAwaited(queries.c, ty2);
      const resolved2 = resolved(queries, awaited);
      if (resolved2 instanceof ThrownGaveUp) return resolved2;
      return resolved2;
    },
  );
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

export function typeIdentity(self: Pinned<Queries>, ty: TypeId): TypeIdentity | ThrownGaveUp {
  const result = keptAboutType<TypeIdentity>(
    self,
    ty,
    TypeQuestion.Identity,
    answers => new ToIdentityOfTypeAnswers(answers),
    queries => {
      const result2 = computeTypeIdentity(queries, ty);
      if (result2 instanceof ThrownGaveUp) return result2;
      return result2;
    },
  );
  if (result instanceof ThrownGaveUp) return result;
  return result;
}

export function objectOrigin(self: Pinned<Queries>, objectType: TypeId): ObjectOrigin {
  return computeObjectOrigin(self, objectType);
}

export function typeText(self: Pinned<Queries>, ty: TypeId): Buf {
  return toValidUtf8(typeToString(self.c, ty));
}

export function list<T>(self: Pinned<Queries>, items: Lasting<T[]>): Lasting<T[]> {
  "use inline";
  if (items.length === 0) return [];
  return allocSliceCopy<T>(items);
}

export function resolved(self: Pinned<Queries>, ty: TypeId): TypeId | ThrownGaveUp {
  if (ty === TYPE_ID_BLANK) return new ThrownGaveUp(GaveUp.Unresolved);
  if (isErrorType(self.c, ty)) return new ThrownGaveUp(GaveUp.ErrorType);
  return ty;
}

export function requireLiveExpression(self: Pinned<Queries>, expression: ExprId): true | ThrownGaveUp {
  const isUnreached = queriesBound(self).parentOfExpr(expression).kind === ParentKind.None;
  if (isUnreached || isDeadExpression(self.c, self.file, expression)) return new ThrownGaveUp(GaveUp.UnreachedNode);
  return true;
}
