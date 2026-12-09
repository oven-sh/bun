"use on demand";
"use among threads";
import { orderOfBytes, zeros } from "../../../../rust/buf.ts";
import { type Bytes, cut, isAsciiLetter, isText } from "../../../../rust/bytes.ts";
import { Ref, USIZE_MAX, holdsFor, isSomeAnd, orderOf, unreachable } from "../../../../rust/core.ts";
import { numberFract, numberIsSignNegative } from "../../../../rust/formatting.ts";
import { absDiff, i32OfFloat, minU64, saturatingAddU64, saturatingSubU64 } from "../../../../rust/integers.ts";
import { ThrownUsize, allFrom, either, lastPositionFrom, positionFrom } from "../../../../rust/lists.ts";
import { type Aim, type One, aimed, boxed, identityOf, oneOf } from "../../../../rust/pointers.ts";
import { swapped64 } from "../../../../rust/rare.ts";
import { Records, areSameRecords, recordsMade, recordsOver, reverseRecords } from "../../../../rust/records.ts";
import { makeOnce } from "../../../../rust/threads.ts";
import {
  Vec,
  filled,
  isSameList,
  mappedList,
  partitionPoint,
  pinned,
  roomy,
  searchBy,
  sortPart,
  vecCopied,
  vecOf,
} from "../../../../rust/vec.ts";
import { bitOf, catchUp, floatOf, int, load64, subarray, swap, u64, wrapU64 } from "dough";
import {
  Places,
  checkerUnion,
  checkerWidened,
  classOfMemberFn,
  growthOf,
  hasNamedUnions,
  isClosedObjectLiteralType,
  propertyThatSomeLiteralsHave,
  returnTypeOfFn,
  thisContainer,
  typeOfPat,
  widenedMemberByMember,
} from "../../../ahead.ts";
import { atomEq, fnIdLt, partsHashOne, symbolIdLt, u32Hash } from "../../../common/answers.ts";
import {
  OfClassIdAndAtomAtom,
  OfMaybeInferredFromUseUsage,
  OfMaybeInferredFromUseUsageAndMaybeInferredFro,
  OfU32AndExprIdAndBoolean,
  OfU32AndStepToPart,
  OfU32AndU322,
  OfU32AndVecU32AndU32AndU32,
} from "../../../common/manuals.ts";
import { allocSliceCopy } from "../../../model/alloc/mimalloc-arena.ts";
import { Rc } from "../../../model/alloc/rcs/rc.ts";
import { type FxHasher } from "../../../model/rustc-hash.ts";
import { sortByU64 } from "../../../model/sort-by-number.ts";
import { EntryKind, HashMap, Values, ValuesMut } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import {
  CallableFunction,
  KNOWN_Error,
  KNOWN_Function,
  KNOWN_Map,
  KNOWN_Object,
  KNOWN_Promise,
  KNOWN_RegExp,
  KNOWN_Set,
  KNOWN_WeakMap,
  OfU32,
  type SemaAtom,
  apply,
  call as atomCall,
  length,
  prototype,
} from "../../atom.ts";
import {
  type BoundInInArena,
  DeclKind,
  FnOwnerKind,
  ParentKind,
  PatParentKind,
  type SymbolId,
  patParentHasTypeAnnotation,
  scopeIdSome,
  symbolIdCmp,
  symbolIdSome,
} from "../../bind/index.ts";
import { BindingInitializerKind, BindingTag, CodeUnitKind, StoreKindTag } from "../../bind/runtime.ts";
import {
  type ClassDeclaration,
  ClassDeclarationKind,
  ClassRef,
  FunctionRef,
  GaveUp,
  MemberLookupKind,
  ObjectMemberKind,
  QueryLimit,
  type QueryStatistics,
  ThrownGaveUp,
  classDeclarationCmp,
  equalsClassDeclaration,
} from "./answers.ts";
import { type BindingStore, BindingStoreKindTag, ThisOwnerKind, findStoredFunction, storeIndex, writtenStores } from "./class-stores.ts";
import { instanceTypeOfFunction } from "./constructor-functions.ts";
import { findDeclaredParameterType } from "./declared-signatures.ts";
import type { KeptMemo } from "./kept-answers.ts";
import { NamedValueKind, PrototypeOperationKind } from "./prototype-links.ts";
import {
  GivenProduct,
  type Memo,
  type QueryInputs,
  ask,
  atomBytes,
  expressionType,
  files as aotQueriesFiles,
  findMember,
  list,
  noteWalkEndedBy,
  predictedExpressionType,
  queriesBound,
  queriesHir,
  queriesLimit,
  queriesRole,
  requireLiveExpression,
  resolved,
  resolvedCall,
  typeShape,
  withoutNullish,
} from "./queries.ts";
import { ObjectOriginKind, objectOriginCmp } from "./type-identity.ts";
import { computeObjectOrigin } from "./type-identity/walk.ts";
import { type ShapeKind, ShapeKindTag } from "./type-shape.ts";
import { enclosingFnOfExpr } from "../context.ts";
import { declaredType, sigDecl, sigParams, sigReturn } from "../decl.ts";
import { rootDeclaration } from "../errors-names-and-exports.ts";
import type { Checker } from "../flow.ts";
import {
  arrayElement,
  arrayOf,
  atoms as check_Atoms,
  baseOfLiteral,
  checkerFlags,
  checkerHir,
  data,
  everyType,
  exprsByKind,
  globalRef,
  hasTypeVariables,
  isAny,
  isArray,
  isArrayOrTuple,
  isHalfOfStackInUse,
  isNullish,
  isNumberLike,
  isStackLow,
  isStringLike,
  isUnion,
  parts,
  someType,
  synth,
} from "../index.ts";
import { ThrownClassIdAndBool } from "../records.ts";
import { isEmptyAnonymousObjectType, isEmptyObjectType } from "../relate.ts";
import {
  type PropertyHolder,
  checkerMembers,
  getPropertyOfType,
  propertyHolderForEveryName,
  propertyNameOfType,
  propertyOfHolder,
  signatures as shapeSignatures,
  typeOfProp,
  typeOfProperty,
} from "../shape.ts";
import { indexesOfParts } from "../shared-indexes.ts";
import {
  BinOp,
  type CallId,
  Chain,
  type ClassId,
  EXPR_ID_NONE,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  ExprTag,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FLAGS_REST,
  FLAGS_STATIC,
  FN_ID_NONE,
  FnBodyKind,
  type FnId,
  FnKind,
  MemberKind,
  type OfExprId,
  OfFnId,
  type ParamId,
  type PatId,
  PatKindTag,
  type PropId,
  PropKeyKind,
  PropKind,
  type StmtId,
  StmtKindTag,
  UnOp,
  VarKind,
  equalsPropKey,
  exprIdCmp,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  exprIdSome,
  fileInBranches,
  fileInIdAt,
  fnIdCmp,
  memberIdFrom,
  paramIdFrom,
  paramIdIsNone,
  patElemIdFrom,
  patIdCmp,
  patPropIdFrom,
  propIdFrom,
  stmtIdFrom,
  stmtIdSome,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
  varDeclIdFrom,
} from "../../hir.ts";
import {
  EXPR_FLAGS_OPTIONAL_CHAIN_LINK,
  MemberKeyKind,
  fileInExprFlags,
  fileInMemberKey,
  getValueOfMemberKey,
} from "../../hir/expr-flags.ts";
import { fileInRuntimeBindingKey, fileInRuntimePropertyKey } from "../../hir/runtime-syntax.ts";
import type { FileInInArena } from "../../node.ts";
import { type FileId, OfSym, type Sym } from "../../program.ts";
import { FileRole } from "../../program/code-graph.ts";
import {
  MAPPER_ID_IDENTITY,
  OBJECT,
  OfTypesTypeId,
  PROP_FLAGS_METHOD,
  PROP_FLAGS_OPTIONAL,
  Prop,
  type PropFlags,
  PropSourceKind,
  Shape,
  type SigId,
  type SigParam,
  TYPE_ID_ANY,
  TYPE_ID_BLANK,
  TYPE_ID_NEVER,
  TYPE_ID_NUMBER,
  TYPE_ID_OBJECT,
  TYPE_ID_STRING,
  TYPE_ID_UNDEFINED,
  TYPE_ID_UNKNOWN,
  TypeDataKind,
  type TypeId,
  equalsPropSource,
  typeIdIsNever,
} from "../../types.ts";
import { isListed, listDefault, listDeref } from "../../util.ts";
import { numberOfPair } from "../../../sort-by-number/index.ts";

function cloneMembers(members: Members): Members {
  switch (members.kind) {
    case MembersKind.Few:
      return {
        kind: MembersKind.Few,
        value: pinned(recordsOver(recordsMade(members.value.length, i => pinned(members.value.room[i].clone())))),
      };
    case MembersKind.Many:
      return { kind: MembersKind.Many, value: pinned(members.value.clone()) };
  }
}

function cloneMembersByName(membersByName: MembersByName): MembersByName {
  switch (membersByName.kind) {
    case MembersByNameKind.One:
      return { kind: MembersByNameKind.One, member: pinned(membersByName.member.clone()), nodes: membersByName.nodes };
    case MembersByNameKind.Both:
      return {
        kind: MembersByNameKind.Both,
        bit: membersByName.bit,
        prefix: membersByName.prefix,
        withoutBit: Rc.another(membersByName.withoutBit.it),
        withBit: Rc.another(membersByName.withBit.it),
        count: membersByName.count,
        nodes: membersByName.nodes,
      };
  }
}

function equalsSubject(subject: Subject, subject2: Subject): boolean {
  switch (subject.kind) {
    case SubjectKind.Binding:
      return subject2.kind === SubjectKind.Binding && subject.value === subject2.value;
    case SubjectKind.Pattern:
      return subject2.kind === SubjectKind.Pattern && subject.value === subject2.value;
    case SubjectKind.This:
      return subject2.kind === SubjectKind.This && subject.value === subject2.value;
    case SubjectKind.Field:
      return subject2.kind === SubjectKind.Field && subject.value === subject2.value;
    case SubjectKind.Result:
      return subject2.kind === SubjectKind.Result && subject.value === subject2.value;
    case SubjectKind.Expression:
      return subject2.kind === SubjectKind.Expression && subject.value === subject2.value;
    case SubjectKind.Number:
      return subject2.kind === SubjectKind.Number && subject.value === subject2.value;
  }
}

function equalsStepToPart(stepToPart: StepToPart, stepToPart2: StepToPart): boolean {
  switch (stepToPart.kind) {
    case StepToPartKind.Member:
      return stepToPart2.kind === StepToPartKind.Member && stepToPart.value === stepToPart2.value;
    case StepToPartKind.Elements:
      return stepToPart2.kind === StepToPartKind.Elements;
  }
}

function subjectEq(self: Subject, other: Subject): boolean {
  return equalsSubject(self, other);
}

export function ptrInferredFromUseUsageEq(self: Pinned<Usage> | null, other: Pinned<Usage> | null): boolean {
  return self === other;
}

export function ptrInferredFromUseUsageHash(self: Pinned<Usage> | null, other: Pinned<FxHasher>): void {
  other.writeUsize(identityOf(self));
}

export function stepToPartEq(self: StepToPart, other: StepToPart): boolean {
  return equalsStepToPart(self, other);
}

function withCountOfMembersByName(membersByName: MembersByName, value: u32): MembersByName {
  switch (membersByName.kind) {
    case MembersByNameKind.Both:
      return {
        kind: MembersByNameKind.Both,
        bit: membersByName.bit,
        prefix: membersByName.prefix,
        withoutBit: membersByName.withoutBit,
        withBit: membersByName.withBit,
        count: value,
        nodes: membersByName.nodes,
      };
    default:
      unreachable();
  }
}

function withNodesOfMembersByName(membersByName: MembersByName, value: u64): MembersByName {
  switch (membersByName.kind) {
    case MembersByNameKind.One:
      return { kind: MembersByNameKind.One, member: membersByName.member, nodes: value };
    case MembersByNameKind.Both:
      return {
        kind: MembersByNameKind.Both,
        bit: membersByName.bit,
        prefix: membersByName.prefix,
        withoutBit: membersByName.withoutBit,
        withBit: membersByName.withBit,
        count: membersByName.count,
        nodes: value,
      };
  }
}

type Facts = u16;

function subjectCmp(self: Subject, other: Subject): int {
  switch (self.kind) {
    case SubjectKind.Binding:
      if (other.kind === SubjectKind.Binding) {
        const self0 = self.value;
        const arg10 = other.value;
        return symbolIdCmp(self0, arg10);
      }
      break;
    case SubjectKind.Pattern:
      if (other.kind === SubjectKind.Pattern) {
        const self0 = self.value;
        const arg10 = other.value;
        return patIdCmp(self0, arg10);
      }
      break;
    case SubjectKind.This:
      if (other.kind === SubjectKind.This) {
        const self0 = self.value;
        const arg10 = other.value;
        return fnIdCmp(self0, arg10);
      }
      break;
    case SubjectKind.Field:
      if (other.kind === SubjectKind.Field) {
        const self0 = self.value;
        const arg10 = other.value;
        return orderOf(self0, arg10);
      }
      break;
    case SubjectKind.Result:
      if (other.kind === SubjectKind.Result) {
        const self0 = self.value;
        const arg10 = other.value;
        return fnIdCmp(self0, arg10);
      }
      break;
    case SubjectKind.Expression:
      if (other.kind === SubjectKind.Expression) {
        const self0 = self.value;
        const arg10 = other.value;
        return exprIdCmp(self0, arg10);
      }
      break;
    case SubjectKind.Number:
      if (other.kind === SubjectKind.Number) {
        const self0 = self.value;
        const arg10 = other.value;
        return symbolIdCmp(self0, arg10);
      }
      break;
  }
  return orderOf(self.kind, other.kind);
}

function subjectHash_36(self: Subject, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  switch (self.kind) {
    case SubjectKind.Binding: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case SubjectKind.Pattern: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case SubjectKind.This: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case SubjectKind.Field: {
      const self0 = self.value;
      state.writeU32(self0);
      return;
    }
    case SubjectKind.Result: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case SubjectKind.Expression: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case SubjectKind.Number: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
  }
}

export const enum SubjectKind {
  Binding,
  Pattern,
  This,
  Field,
  Result,
  Expression,
  Number,
}
export type Subject =
  | { readonly kind: SubjectKind.Binding; readonly value: SymbolId }
  | { readonly kind: SubjectKind.Pattern; readonly value: PatId }
  | { readonly kind: SubjectKind.This; readonly value: FnId }
  | { readonly kind: SubjectKind.Field; readonly value: u32 }
  | { readonly kind: SubjectKind.Result; readonly value: FnId }
  | { readonly kind: SubjectKind.Expression; readonly value: ExprId }
  | { readonly kind: SubjectKind.Number; readonly value: SymbolId };

export const enum UsageStateKind {
  InProgress,
  InCycle,
  Assumed,
  Known,
  NotKept,
}
export type UsageState =
  | { readonly kind: UsageStateKind.InProgress; readonly index: usize; readonly assumed: Pinned<Rc<Pinned<Usage>, Pinned<Usage>>> | null }
  | { readonly kind: UsageStateKind.InCycle; readonly index: usize; readonly found: Pinned<Rc<Pinned<Usage>, Pinned<Usage>>> }
  | { readonly kind: UsageStateKind.Assumed; readonly value: Pinned<Rc<Pinned<Usage>, Pinned<Usage>>> }
  | { readonly kind: UsageStateKind.Known; readonly value: Pinned<Rc<Pinned<Usage>, Pinned<Usage>>> }
  | { readonly kind: UsageStateKind.NotKept };

function internalBitFlagsDefault(): u16 {
  return 0;
}

export class Queries implements Value {
  constructor(
    readonly c: Checker,
    readonly file: FileId,
    readonly inputs: Pinned<QueryInputs>,
    public memo: Memo,
    readonly kept: Inline<Pinned<KeptMemo>>,
    readonly statistics: Inline<Pinned<QueryStatistics>>,
    public depth: u32,
    public stackBaseOfTask: usize,
    readonly flowAnalysisDisabledAround: Inline<Pinned<Vec<[u32, Pinned<Vec<FileId>>]>>>,
    public unstableAnswers: u64,
    public hasMetInferredMember: boolean,
    readonly flowAnalysisWasDisabled: Inline<Pinned<Vec<FileId>>>,
    readonly hadRunOutOfStack: boolean,
    readonly infersNothingFromUse: boolean,
    readonly answersNothing: boolean,
    public lacksStack: boolean,
  ) {}

  arePositionsOnlyExpected(this: Pinned<Queries>, of: FileId): boolean {
    "use inline";
    if (queriesRole(this, of) === FileRole.Inferred) return true;
    return false;
  }

  isNullOrUndefinedAlone(this: Pinned<Queries>, ty: TypeId): boolean {
    const data2 = data(this.c, ty);
    if (data2.it.kind === TypeDataKind.Union) {
      const members = data2.it.value;
      return members.every(x => isNullish(this.c, x));
    }
    return isNullish(this.c, ty);
  }

  saysNothingOfWhatIsStoredLater(this: Pinned<Queries>, checked: TypeId): boolean {
    return isAny(this.c, checked) || (this.arePositionsOnlyExpected(this.file) && this.isNullOrUndefinedAlone(checked));
  }

  saysNothingOfWhatIsHanded(this: Pinned<Queries>, checked: TypeId): boolean {
    return (
      this.saysNothingOfWhatIsStoredLater(checked) ||
      (this.arePositionsOnlyExpected(this.file) && isEmptyAnonymousObjectType(this.c, checked))
    );
  }

  inferParameterType(this: Pinned<Queries>, of: FileId, parameter: ParamId, checked: TypeId): TypeId {
    const subject = this.findParameterSubject(of, parameter, checked);
    if (subject !== null && this.arePositionsOnlyExpected(of)) return this.inferredArgumentTypeOr(subject, checked);
    return checked;
  }

  inferBindingType(this: Pinned<Queries>, pattern: PatId, checked: TypeId): TypeId {
    const hir = queriesHir(this);
    const bound = queriesBound(this);
    const isUntypedName =
      hir.pats[pattern].kind.kind === PatKindTag.Ident &&
      (isAny(this.c, checked) || !hasWrittenType(hir, bound, pattern)) &&
      this.arePositionsOnlyExpected(this.file);
    const symbolId = findInitializedSymbol(bound, pattern);
    if (!(symbolId !== null && isUntypedName)) return checked;
    if (checked === TYPE_ID_NUMBER) return this.inferredTypeOr({ kind: SubjectKind.Number, value: symbolId }, checked);
    const item = bound.patParent[pattern];
    let saysNothing: boolean;
    switch (item.kind) {
      case PatParentKind.Param: {
        const parameter = item.value;
        if (hasEmptyDefault(hir, parameter)) {
          saysNothing = this.saysNothingOfWhatIsHanded(checked);
          break;
        }
        saysNothing = this.saysNothingOfWhatIsStoredLater(checked);
        break;
      }
      case PatParentKind.None:
      case PatParentKind.Var:
      case PatParentKind.Prop:
      case PatParentKind.Elem:
        saysNothing = this.saysNothingOfWhatIsStoredLater(checked);
        break;
    }
    if (!saysNothing) return checked;
    if (bound.patParent[pattern].kind === PatParentKind.Param) {
      return this.inferredArgumentTypeOr({ kind: SubjectKind.Binding, value: symbolId }, checked);
    }
    return this.inferredTypeOr({ kind: SubjectKind.Binding, value: symbolId }, checked);
  }

  inferThisType(this: Pinned<Queries>, of: FileId, function_: FnId): TypeId {
    "use inline";
    const subject = this.findThisSubject(of, function_);
    if (subject !== null) return this.inferredType(subject);
    return TYPE_ID_ANY;
  }

  inferResultType(this: Pinned<Queries>, of: FileId, function_: FnId, checked: TypeId): TypeId {
    const isUntyped = isAny(this.c, checked) && this.arePositionsOnlyExpected(of);
    const subject = this.findResultSubject(of, function_);
    if (subject !== null && isUntyped) return this.inferredTypeOr(subject, checked);
    return checked;
  }

  inferExpressionType(this: Pinned<Queries>, expression: ExprId, checked: TypeId): TypeId {
    "use inline";
    const subject = this.findSubjectOfExpression(expression, checked);
    if (subject !== null) return this.inferredTypeOr(subject, checked);
    return checked;
  }

  findSubjectOfExpression(this: Pinned<Queries>, expression: ExprId, checked: TypeId): Subject | null {
    if (isAny(this.c, checked)) return { kind: SubjectKind.Expression, value: expression };
    return this.findNumberSubject(expression, checked);
  }

  inferredArgumentTypeOr(this: Pinned<Queries>, subject: Subject, checked: TypeId): TypeId {
    "use inline";
    const inferred = this.inferredTypeOr(subject, checked);
    if (inferred === TYPE_ID_NUMBER) return checked;
    return inferred;
  }

  inferredTypeOr(this: Pinned<Queries>, subject: Subject, checked: TypeId): TypeId {
    const inferred = this.inferredType(subject);
    const isAny2 = isAny(this.c, inferred);
    if (isAny2) return checked;
    if (!isAny2 && this.isNullOrUndefinedAlone(checked)) return checkerUnion(this.c, [checked, inferred]);
    return inferred;
  }

  findParameterSubject(this: Pinned<Queries>, of: FileId, parameter: ParamId, checked: TypeId): Subject | null {
    if (of !== this.file) return null;
    const hir = queriesHir(this);
    const bound = queriesBound(this);
    const node = hir.params[parameter];
    if (typeNodeIdIsSome(node.ty) && !isAny(this.c, checked)) return null;
    switch (hir.pats[node.pat].kind.kind) {
      case PatKindTag.Ident:
        if (hasEmptyDefault(hir, parameter) ? this.saysNothingOfWhatIsHanded(checked) : this.saysNothingOfWhatIsStoredLater(checked)) {
          const initializedSymbol = findInitializedSymbol(bound, node.pat);
          return initializedSymbol !== null ? { kind: SubjectKind.Binding, value: initializedSymbol } : null;
        }
        return null;
      case PatKindTag.Object:
        if (this.isImpliedByPattern(checked, node.pat)) return { kind: SubjectKind.Pattern, value: node.pat };
        return null;
      case PatKindTag.Array:
      case PatKindTag.Missing:
        return null;
    }
  }

  isImpliedByPattern(this: Pinned<Queries>, ty: TypeId, pattern: PatId): boolean {
    const position = this.file;
    const position2 = queriesHir(this).pats[pattern].pos;
    const it = data(this.c, ty).it;
    if (it.kind === TypeDataKind.Synth) {
      const shape = it.value;
      if (shape.patternAt !== null && shape.patternAt[0] === position && shape.patternAt[1] === position2) return true;
    }
    return false;
  }

  findThisSubject(this: Pinned<Queries>, of: FileId, function_: FnId): Subject | null {
    if (of !== this.file) return null;
    const node = queriesHir(this).fns[function_];
    const kind = node.kind;
    const hasOwnThis =
      kind === FnKind.Decl || kind === FnKind.Expr || kind === FnKind.Method || kind === FnKind.Getter || kind === FnKind.Setter;
    const isUntyped = paramIdIsNone(node.thisParam) && classOfMemberFn(this.c, of, function_) === null;
    return hasOwnThis && isUntyped ? { kind: SubjectKind.This, value: function_ } : null;
  }

  /** `@param {AcornToken} token` where nothing declares AcornToken. */
  isVariableWrittenAsAny(this: Pinned<Queries>, symbol: SymbolId): boolean {
    const bound = queriesBound(this);
    if (!isVariableOrParameter(bound, symbol) || !this.arePositionsOnlyExpected(this.file)) return false;
    const found = bound.symbol(symbol).decls.every(item => {
      if (!(item.kind === DeclKind.Var || item.kind === DeclKind.Param)) return false;
      const name = item.value;
      const checked = this.checkedBindingType(name);
      return !(checked instanceof ThrownGaveUp) && isAny(this.c, checked);
    });
    return found;
  }

  /** `@returns {EsprimaToken}` where nothing declares EsprimaToken. */
  isResultWrittenAsAny(this: Pinned<Queries>, function_: FnId): boolean {
    const file = this.file;
    let written: TypeId | ThrownGaveUp;
    {
      const result = ask<TypeId | ThrownGaveUp>(this, queries => {
        const ty = returnTypeOfFn(queries.c, file, function_);
        const resolved2 = resolved(queries, ty);
        if (resolved2 instanceof ThrownGaveUp) return resolved2;
        return resolved2;
      });
      written = result;
    }
    return this.arePositionsOnlyExpected(file) && !(written instanceof ThrownGaveUp) && isAny(this.c, written);
  }

  findResultSubject(this: Pinned<Queries>, of: FileId, function_: FnId): Subject | null {
    if (of !== this.file) return null;
    const node = queriesHir(this).fns[function_];
    const kind = node.kind;
    const returnsAValue =
      kind === FnKind.Decl || kind === FnKind.Expr || kind === FnKind.Arrow || kind === FnKind.Method || kind === FnKind.Getter;
    const wrapsTheValue = (node.flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) !== 0;
    return returnsAValue && !wrapsTheValue && (typeNodeIdIsNone(node.ret) || this.isResultWrittenAsAny(function_))
      ? { kind: SubjectKind.Result, value: function_ }
      : null;
  }

  findResultSubjectOfCall(this: Pinned<Queries>, call: ExprId): Subject | null {
    if (queriesHir(this).exprs[call].kind.kind !== ExprKindTag.Call) return null;
    const resolvedCall2 = resolvedCall(this, call);
    const result = resolvedCall2 instanceof ThrownGaveUp ? undefined : resolvedCall2;
    if (result === undefined) return null;
    if (result === null) return null;
    const declaration = result.declaration;
    if (declaration === null) return null;
    return this.findResultSubject(declaration.file, declaration.function_);
  }

  findNamedCallResultSubject(this: Pinned<Queries>, call: ExprId): Subject | null {
    const kind = queriesHir(this).exprs[call].kind;
    if (kind.kind !== ExprKindTag.Call) return null;
    const site = kind.value;
    const method = this.findMethodByName(queriesHir(this).calls[site].callee);
    if (method === null) return null;
    return this.findResultSubject(this.file, method);
  }

  findReferencedSubject(this: Pinned<Queries>, expression: ExprId): Subject | null {
    const hir = queriesHir(this);
    const bound = queriesBound(this);
    if (hir.exprs[expression].kind.kind === ExprKindTag.This) {
      const function_ = thisContainer(this.c, this.file, expression);
      if (function_ !== null && !(function_ instanceof ThrownClassIdAndBool)) return this.findThisSubject(this.file, function_);
      return null;
    }
    if ((hir.exprs[expression].kind as ExprKind).kind !== ExprKindTag.Ident) return null;
    const binding = bound.binding(expression);
    if (binding.kind === BindingTag.Symbol) {
      const symbol = binding.value;
      if (isUntypedVariable(hir, bound, symbol) || this.isVariableWrittenAsAny(symbol)) return { kind: SubjectKind.Binding, value: symbol };
    }
    return null;
  }

  findNumberSubject(this: Pinned<Queries>, expression: ExprId, checked: TypeId): Subject | null {
    if (checked !== TYPE_ID_NUMBER) return null;
    const referencedSubject = this.findReferencedSubject(expression);
    if (referencedSubject !== null && referencedSubject.kind === SubjectKind.Binding) {
      const symbol = referencedSubject.value;
      return { kind: SubjectKind.Number, value: symbol };
    }
    return null;
  }

  inferredType(this: Pinned<Queries>, subject: Subject): TypeId {
    if (this.memo.typesInProgress.subjects.depth !== 0) return this.inferredTypeWithinAllowance(subject);
    const typeState = this.memo.inferredTypes.get(subject);
    if (typeState !== null && typeState.kind === TypeStateKind.Known) return typeState.value;
    if (this.inputs.maxInferenceNodes === 0n) return TYPE_ID_ANY;
    const question = this.memo.typesInProgress.enter();
    const firstAnswer = this.inferredTypeWithNewAllowance(subject);
    const inProgress = this.memo.typesInProgress;
    if (inProgress.inCycles.length !== 0 || inProgress.outOfReach.length !== 0) this.inferTypesOutOfReach();
    this.memo.typesInProgress.leave(question);
    const typeState2 = this.memo.inferredTypes.get(subject);
    if (typeState2 !== null && typeState2.kind === TypeStateKind.Known) return typeState2.value;
    return firstAnswer;
  }

  noteFunctionInferred(this: Pinned<Queries>, subject: Subject): void {
    "use cold";
    let function_: FnId | null;
    if (subject.kind === SubjectKind.Result || subject.kind === SubjectKind.This) {
      function_ = subject.value;
    } else if (subject.kind === SubjectKind.Binding) {
      const symbol = subject.value;
      const decls = queriesBound(this).symbol(symbol).decls;
      const item = decls.length === 1 ? decls[0] : null;
      if (decls.length === 1 && item !== null && item.kind === DeclKind.Param) {
        const scope = scopeIdSome(queriesBound(this).symbolScope(symbol));
        if (scope !== null) {
          const codeUnit = queriesBound(this).codeUnit(scope);
          const fnId = codeUnit.kind === CodeUnitKind.Function ? codeUnit.value : null;
          function_ = fnId;
        } else {
          function_ = null;
        }
      } else {
        function_ = null;
      }
    } else {
      function_ = null;
    }
    const noted = this.memo.functionsInferred;
    if (noted !== null && function_ !== null) noted.push(function_);
  }

  inferredTypeWithNewAllowance(this: Pinned<Queries>, subject: Subject): TypeId {
    "use inline";
    this.memo.typesInProgress.remainingTypes = this.inputs.maxInferenceNodes;
    return this.inferredTypeWithinAllowance(subject);
  }

  inferTypesOutOfReach(this: Pinned<Queries>): void {
    "use cold";
    for (;;) {
      const walks = pinned(new Vec<usize>(64));
      walks.push(0);
      while (this.memo.typesInProgress.outOfReach.length > 0) {
        const next = this.memo.typesInProgress.outOfReach.pop();
        const state2 = this.memo.inferredTypes.get(next);
        if (!(state2 !== null && typeStateWasComputed(state2))) {
          walks.push(this.memo.typesInProgress.inCycles.length);
          this.inferredTypeWithNewAllowance(next);
        }
      }
      const unsettled = pinned(this.memo.typesInProgress.inCycles.taken());
      if (unsettled.length === 0) return;
      this.assumeTypesFound(unsettled.all());
      this.memo.typesInProgress.isComputingAgain = true;
      let end: usize = unsettled.length;
      const all = walks.all();
      for (let i = all.length - 1; i >= 0; i--) {
        const start = all[i];
        for (let i2 = start; i2 < end; i2++) this.inferredTypeWithNewAllowance(unsettled.room[i2]);
        end = start;
      }
      this.memo.typesInProgress.isComputingAgain = false;
    }
  }

  assumeTypesFound(this: Pinned<Queries>, inCycle: Lasting<Subject[]>): void {
    for (const other of inCycle) {
      const i = this.memo.inferredTypes.find(other);
      if (i !== null) {
        const value = this.memo.inferredTypes.rows.values.room[i];
        if (value.kind === TypeStateKind.InCycle) {
          const found = value.found;
          this.memo.inferredTypes.rows.values.room[i] = { kind: TypeStateKind.Assumed, value: found } as TypeState;
        }
      }
    }
  }

  inferTypesOfCycleAgain(this: Pinned<Queries>, firstInCycle: usize): void {
    const inCycle = pinned(vecOf(this.memo.typesInProgress.inCycles.drainFrom(firstInCycle).slice()));
    this.assumeTypesFound(inCycle.all());
    for (const other of inCycle.all()) this.inferredTypeWithinAllowance(other);
    if (this.memo.typesInProgress.remainingTypes !== 0n) return;
    for (const other of inCycle.all()) {
      const typeState = this.memo.inferredTypes.get(other);
      if (typeState !== null && typeState.kind === TypeStateKind.Assumed) this.leaveTypeInCycle(other, typeState.value);
    }
  }

  leaveTypeInCycle(this: Pinned<Queries>, subject: Subject, found: TypeId): void {
    "use inline";
    const inCycles = this.memo.typesInProgress.inCycles;
    const position = inCycles.length;
    inCycles.push(subject);
    const state: TypeState = { kind: TypeStateKind.InCycle, found, position };
    this.memo.inferredTypes.insert(subject, state);
  }

  countAnswersNotKept(this: Pinned<Queries>): u64 {
    return wrapU64(this.unstableAnswers + this.memo.typesInProgress.subjectsNotKept);
  }

  inferredTypeWithinAllowance(this: Pinned<Queries>, subject: Subject): TypeId {
    if (this.infersNothingFromUse) return TYPE_ID_ANY;
    const inProgress = this.memo.typesInProgress;
    const state2 = this.memo.inferredTypes.get(subject);
    if (state2 !== null && state2.kind === TypeStateKind.Known) return state2.value;
    if (state2 !== null && state2.kind === TypeStateKind.InProgress && state2.assumed === null) {
      const depth = state2.depth;
      inProgress.subjects.revisit(depth);
      return TYPE_ID_ANY;
    }
    if (state2 !== null && state2.kind === TypeStateKind.InProgress && state2.assumed !== null) return state2.assumed;
    if (state2 !== null && state2.kind === TypeStateKind.InCycle) {
      const found = state2.found;
      inProgress.revisitInCycle(state2.position);
      return found;
    }
    const assumed = state2 !== null && state2.kind === TypeStateKind.Assumed ? state2.value : null;
    const wasComputed = state2 !== null && typeStateWasComputed(state2);
    if (inProgress.subjects.depth > 1 && isHalfOfStackInUse(this.c)) inProgress.remainingTypes = 0n;
    if (inProgress.remainingTypes === 0n) {
      if (assumed !== null) {
        if (!inProgress.isComputingAgain) inProgress.subjects.revisit(0);
        return assumed;
      }
      if (!wasComputed) {
        if (!inProgress.isComputingAgain) inProgress.subjects.revisit(0);
        inProgress.outOfReach.push(subject);
      } else {
        inProgress.subjectsNotKept = wrapU64(inProgress.subjectsNotKept + 1n);
      }
      return TYPE_ID_ANY;
    }
    const mayBeInCycle = !wasComputed && !(state2 !== null && state2.kind === TypeStateKind.Alone);
    if (mayBeInCycle && this.inferTypesOfCycleAround(subject)) return this.inferredTypeWithinAllowance(subject);
    const inProgress2 = this.memo.typesInProgress;
    inProgress2.remainingTypes = wrapU64(inProgress2.remainingTypes - 1n);
    const firstInCycle = inProgress2.inCycles.length;
    const entered = inProgress2.enter();
    const state3: TypeState = { kind: TypeStateKind.InProgress, depth: entered.depth >>> 0, assumed };
    this.memo.inferredTypes.insert(subject, state3);
    const answersNotKept = this.countAnswersNotKept();
    let inferred: TypeId | ThrownGaveUp;
    {
      const result = ask<TypeId | ThrownGaveUp>(this, queries => {
        let typeId: TypeId;
        switch (subject.kind) {
          case SubjectKind.Expression: {
            const expression = subject.value;
            typeId = queries.computeExpressionType(expression);
            break;
          }
          case SubjectKind.Result: {
            const function_ = subject.value;
            typeId = queries.computeResultType(function_);
            break;
          }
          case SubjectKind.Number: {
            const symbol = subject.value;
            typeId = queries.computeNumberType(symbol);
            break;
          }
          case SubjectKind.Binding: {
            const symbol = subject.value;
            typeId = queries.computeBindingType(symbol);
            break;
          }
          case SubjectKind.Pattern:
          case SubjectKind.This:
          case SubjectKind.Field:
            typeId = queries.computeTypeFromUses(subject);
            break;
        }
        return typeId;
      });
      inferred = result;
    }
    const inferred2 = inferred instanceof ThrownGaveUp ? TYPE_ID_ANY : inferred;
    const leadsBack = this.memo.typesInProgress.leave(entered);
    if (this.countAnswersNotKept() !== answersNotKept) {
      for (const other of this.memo.typesInProgress.inCycles.drainFrom(firstInCycle)) {
        this.memo.inferredTypes.insert(other, { kind: TypeStateKind.NotKept });
      }
      this.memo.inferredTypes.insert(subject, { kind: TypeStateKind.NotKept });
    } else if (leadsBack) {
      this.leaveTypeInCycle(subject, inferred2);
    } else {
      const known: TypeState = { kind: TypeStateKind.Known, value: inferred2 };
      this.memo.inferredTypes.insert(subject, known);
      if (this.memo.functionsInferred !== null) this.noteFunctionInferred(subject);
      const inProgress = this.memo.typesInProgress;
      if (inProgress.inCycles.length > firstInCycle && inProgress.remainingTypes !== 0n) this.inferTypesOfCycleAgain(firstInCycle);
    }
    return inferred2;
  }

  inferTypesOfCycleAround(this: Pinned<Queries>, subject: Subject): boolean {
    "use noinline";
    const cycle = this.takeCycleOf(subject);
    if (cycle === null) return false;
    for (const member of cycle) this.inferredTypeWithinAllowance(member);
    return true;
  }

  takeCycleOf(this: Pinned<Queries>, subjects: Subject): Lasting<Subject[]> | null {
    if (subjects.kind === SubjectKind.Pattern || subjects.kind === SubjectKind.This || subjects.kind === SubjectKind.Field) return null;
    const equalsInferredFromUseSubject2 = this.memo.inferredTypes.lookUp(subjects);
    let typeState: TypeState | null = equalsInferredFromUseSubject2 !== undefined ? equalsInferredFromUseSubject2 : null;
    if (typeState === null) {
      this.findCyclesFrom(subjects);
      typeState = this.memo.inferredTypes.get(subjects);
    }
    if (typeState !== null && typeState.kind === TypeStateKind.Member) {
      const cycle = typeState.cycle;
      const old = this.memo.typesInProgress.cycles.room[cycle];
      this.memo.typesInProgress.cycles.room[cycle] = null;
      return old;
    }
    return null;
  }

  findCyclesFrom(this: Pinned<Queries>, start: Subject): void {
    const path = pinned(new Records<SubjectSearched>(256));
    const open = pinned(new Vec<Subject>(64));
    let next: Subject | null = start;
    let count: u32 = 0;
    for (;;) {
      const subject = next;
      next = null;
      if (subject !== null) {
        const asksFor = pinned(this.findSubjectsAskedFor(subject));
        const types = this.memo.inferredTypes;
        const found = asksFor.all().some(item => {
          const equalsInferredFromUseSubject2 = types.find(item);
          return (
            ((equalsInferredFromUseSubject2 !== null &&
              types.rows.values.room[equalsInferredFromUseSubject2].kind === TypeStateKind.Searched) ||
              equalsInferredFromUseSubject2 === null) &&
            !equalsSubject(item, subject)
          );
        });
        if (found) {
          const index = count;
          count = (count + 1) >>> 0;
          types.insert(subject, { kind: TypeStateKind.Searched, index });
          open.push(subject);
          path.push(new SubjectSearched(subject, index, index, asksFor.moved(), /* next */ 0));
        } else {
          types.insert(subject, { kind: TypeStateKind.Alone });
        }
      }
      const last = path.length - 1;
      if (path.length === 0) return;
      const searched = path.room[last];
      const at = searched.next;
      if (at < searched.asksFor.length) {
        const askedFor = searched.asksFor.room[at];
        searched.next++;
        const typeState = this.memo.inferredTypes.get(askedFor);
        if (typeState !== null && typeState.kind === TypeStateKind.Searched) {
          const index = typeState.index;
          searched.lowestIndex = Math.min(searched.lowestIndex, index);
        } else if (typeState === null) {
          next = askedFor;
        }
        continue;
      }
      const { subject: subject2, index, lowestIndex } = searched;
      path.length > 0 ? pinned(path.pop()) : null;
      const pathLast = path.length - 1;
      if (path.length > 0) {
        const askedForIt = path.room[pathLast];
        askedForIt.lowestIndex = Math.min(askedForIt.lowestIndex, lowestIndex);
      }
      if (lowestIndex !== index) continue;
      if (open.length > 0 && equalsSubject(open.room[open.length - 1], subject2)) {
        if (open.length > 0) open.pop();
        this.memo.inferredTypes.insert(subject2, { kind: TypeStateKind.Alone });
        continue;
      }
      const all = open.all();
      const first = lastPositionFrom(0, all.length, i => equalsSubject(all[i], subject2));
      const members = pinned(vecOf(open.drainFrom(first ?? 0).slice()));
      sortPart(members.room, 0, members.length, (x, y) => subjectCmp(x, y));
      const cycles = this.memo.typesInProgress.cycles;
      const cycle = cycles.length;
      for (const member of members.all()) {
        const state: TypeState = { kind: TypeStateKind.Member, cycle };
        this.memo.inferredTypes.insert(member, state);
      }
      cycles.push(members.all());
    }
  }

  findSubjectsAskedFor(this: Pinned<Queries>, subjects: Subject): Vec<Subject> {
    const askedFor = pinned(new Vec<Subject>(64));
    switch (subjects.kind) {
      case SubjectKind.Binding: {
        const symbol = subjects.value;
        this.addSubjectsABindingAsksFor(symbol, askedFor);
        break;
      }
      case SubjectKind.Expression: {
        const expression = subjects.value;
        const referenced = this.findReferencedSubject(expression);
        if (referenced !== null) {
          if (referenced.kind !== SubjectKind.This) askedFor.push(referenced);
          return askedFor.moved();
        }
        const receiver = this.findUntypedReceiver(expression);
        if (receiver !== null) askedFor.push({ kind: SubjectKind.Expression, value: receiver });
        const receiver2 = this.findUntypedReceiverOfMethodCall(expression);
        if (receiver2 !== null) askedFor.push({ kind: SubjectKind.Expression, value: receiver2 });
        const resultSubjectOfCall = this.findResultSubjectOfCall(expression);
        if (resultSubjectOfCall !== null) askedFor.push(resultSubjectOfCall);
        const namedCallResultSubject = this.findNamedCallResultSubject(expression);
        if (namedCallResultSubject !== null) askedFor.push(namedCallResultSubject);
        break;
      }
      case SubjectKind.Result: {
        const function_ = subjects.value;
        const all = this.findReturnedExpressions(function_).all();
        for (const [returned, checked] of all) {
          const subjectOfExpression = this.findSubjectOfExpression(returned, checked);
          if (subjectOfExpression !== null) askedFor.push(subjectOfExpression);
        }
        break;
      }
      case SubjectKind.Number: {
        const symbol = subjects.value;
        const walk = pinned(this.newWalk());
        walk.numbersListed = askedFor;
        this.holdsIntegers(walk, symbol);
        return (walk.numbersListed ?? pinned(new Vec<Subject>(64))).moved();
      }
      case SubjectKind.Pattern:
      case SubjectKind.This:
      case SubjectKind.Field:
        break;
    }
    return askedFor.moved();
  }

  addSubjectsABindingAsksFor(this: Pinned<Queries>, symbol: SymbolId, askedFor: Pinned<Vec<Subject>>): void {
    const decls = queriesBound(this).symbol(symbol).decls;
    const item = decls.length === 1 ? decls[0] : null;
    if (!(decls.length === 1 && item !== null && item.kind === DeclKind.Param)) {
      const initializer = this.findInitializerOfConstant(symbol);
      if (initializer !== null) {
        const receiver = this.findUntypedReceiverOfMethodCall(initializer);
        if (receiver !== null) askedFor.push({ kind: SubjectKind.Expression, value: receiver });
        const namedCallResultSubject = this.findNamedCallResultSubject(initializer);
        if (namedCallResultSubject !== null) askedFor.push(namedCallResultSubject);
      }
      return;
    }
    const name = item.value;
    const declared = findDeclaredParameterType(this, name);
    if (!isAny(this.c, declared)) return;
    const walk = pinned(this.newWalk());
    const usage = this.usageOf(walk, { kind: SubjectKind.Binding, value: symbol });
    if (usage !== null && membersIsEmpty(usage.it.value.members) && !usage.it.value.isIncomplete()) {
      const usedAs = this.typeOfUsage(usage.it.value);
      if (!isAny(this.c, usedAs) && usedAs !== TYPE_ID_OBJECT) return;
    }
    const given = this.findArgumentsGiven(name);
    for (const argument of (given !== null ? given.written : pinned(new Vec<u32>(64))).all()) {
      const argument2 = exprIdSome(argument);
      if (argument2 !== null) {
        const checked = expressionType(this, argument2);
        if (!(checked instanceof ThrownGaveUp)) {
          const subjectOfExpression = this.findSubjectOfExpression(argument2, checked);
          if (subjectOfExpression !== null) askedFor.push(subjectOfExpression);
        }
      }
    }
  }

  computeBindingType(this: Pinned<Queries>, symbol: SymbolId): TypeId {
    const decls = queriesBound(this).symbol(symbol).decls;
    const item = decls.length === 1 ? decls[0] : null;
    if (!(decls.length === 1 && item !== null && item.kind === DeclKind.Param)) {
      const made = this.findTypeAConstantIsMadeWith(symbol);
      if (made !== null) return made;
      return this.computeTypeFromUses({ kind: SubjectKind.Binding, value: symbol });
    }
    const name = item.value;
    const declared = findDeclaredParameterType(this, name);
    if (!isAny(this.c, declared)) return declared;
    const walk = pinned(this.newWalk());
    const usage = this.usageOf(walk, { kind: SubjectKind.Binding, value: symbol });
    if (usage === null) return this.computeTypeFromArguments(name)[0];
    if (membersIsEmpty(usage.it.value.members) && !usage.it.value.isIncomplete()) {
      const usedAs = this.typeOfUsage(usage.it.value);
      if (!isAny(this.c, usedAs) && usedAs !== TYPE_ID_OBJECT) return usedAs;
      const given = this.computeTypeFromArguments(name)[0];
      const saysMore = usedAs !== TYPE_ID_OBJECT || everyType(this.c, given, (c, part) => (checkerFlags(c, part) & OBJECT) !== 0);
      if (!isAny(this.c, given) && saysMore) return given;
      return usedAs;
    }
    const [given, othersMayCall]: [TypeId, boolean] = this.computeTypeFromArguments(name);
    if (!isAny(this.c, given) && this.isPassedOnlyByName(name)) return given;
    // A record is one layout by its names. Where others may call and the uses name every member of what is given, the
    // record of the uses is that layout, and says what the members are used as.
    const isNamedWhole =
      othersMayCall &&
      isSomeAnd(checkerMembers(this.c, given), members2 => members2.resolved.shape.props.length === membersLen(usage.it.value.members));
    if (!isAny(this.c, given) && !isNamedWhole && this.hasEveryMember(given, usage.it.value.members)) return given;
    const usedAs = this.typeOfUsage(usage.it.value);
    if (isAny(this.c, usedAs)) return given;
    return usedAs;
  }

  isPassedOnlyByName(this: Pinned<Queries>, name: PatId): boolean {
    "use inline";
    const argumentsGiven = this.findArgumentsGiven(name);
    return argumentsGiven !== null && argumentsGiven.areCallsByName;
  }

  findTypeAConstantIsMadeWith(this: Pinned<Queries>, symbol: SymbolId): TypeId | null {
    const initializer = this.findInitializerOfConstant(symbol);
    if (initializer === null) return null;
    const made = this.findResultOfInferredMethod(initializer);
    if (made === null) return null;
    const element = arrayElement(this.c, made);
    if (element !== null && isAny(this.c, element)) return null;
    return made;
  }

  findInitializerOfConstant(this: Pinned<Queries>, symbol: SymbolId): ExprId | null {
    const hir = queriesHir(this);
    const bound = queriesBound(this);
    const decls = bound.symbol(symbol).decls;
    const item = decls.length === 1 ? decls[0] : null;
    if (!(decls.length === 1 && item !== null && item.kind === DeclKind.Var)) return null;
    const name = item.value;
    const boundItem = bound.patParent[name];
    if (boundItem.kind !== PatParentKind.Var) return null;
    const variable = boundItem.value;
    const holdsInitializerAlone = hir.varDecls[variable].kind === VarKind.Const || bound.isStableBinding(symbol);
    if (holdsInitializerAlone) return exprIdSome(hir.varDecls[variable].init);
    return null;
  }

  findArgumentsGiven(this: Pinned<Queries>, name: PatId): ArgumentsGiven | null {
    const hir = queriesHir(this);
    const bound = queriesBound(this);
    const item = bound.patParent[name];
    if (item.kind !== PatParentKind.Param) return null;
    const parameter = item.value;
    const function_ = bound.paramFn[parameter];
    if (function_ === FN_ID_NONE || (hir.params[parameter].flags & FLAGS_REST) !== 0) return null;
    const index = hir.fns[function_].params.positionOf(parameter);
    if (index === null) return null;
    const callee = findNameOfFunction(hir, bound, function_);
    if (callee === null) return this.findArgumentsGivenByName(function_, index);
    const references = referencesTo<SymbolId>(this.referencesToBindings(), callee, symbolIdLt);
    const isExported = this.isExported(callee);
    const firstSpreads = this.memo.firstSpreadArguments;
    const written = pinned(new Vec<u32>(64));
    for (const [, reference] of references) {
      const argumentOfCall = findArgumentOfCall(hir, bound, firstSpreads, reference, index);
      if (argumentOfCall === null) continue;
      written.push(argumentOfCall);
    }
    const othersMayCall = isExported || written.length < references.length;
    return written.length !== 0 ? new ArgumentsGiven(written, othersMayCall, false) : null;
  }

  findArgumentsGivenByName(this: Pinned<Queries>, function_: FnId, index: usize): ArgumentsGiven | null {
    if (!this.arePositionsOnlyExpected(this.file)) return null;
    const methods = this.methodsByName();
    const hir = queriesHir(this);
    const bound = queriesBound(this);
    const firstSpreads = this.memo.firstSpreadArguments;
    const finish = methods.it.value.callees.find(function_);
    if (finish === null) {
      const made = this.findInstanceHandedByName(methods.it.value, function_, index);
      if (made === null) return null;
      return new ArgumentsGiven(vecOf([made]), true, true);
    }
    const callees = methods.it.value.callees.rows.values.room[finish];
    const all = callees.all();
    const written = pinned(new Vec<u32>(64));
    for (const item of all) {
      const argumentOfCall = findArgumentOfCall(hir, bound, firstSpreads, item, index);
      if (argumentOfCall === null) continue;
      written.push(argumentOfCall);
    }
    return written.length !== 0 ? new ArgumentsGiven(written, true, true) : null;
  }

  /**
   * `options.onToken(new Token(this))`: a method of a literal may be called by its name, and is handed what is made in place.
   * A bundle may hold one class twice: the nearer answers.
   */
  findInstanceHandedByName(this: Pinned<Queries>, methods: Pinned<MethodsByName>, function_: FnId, index: usize): ExprId | null {
    const name = methods.namesInLiterals.lookUp(function_);
    if (name === undefined) return null;
    const hir = queriesHir(this);
    const bound = queriesBound(this);
    const here = hir.fns[function_].start;
    let className: SemaAtom | null = null;
    let nearest: [u32, ExprId] | null = null;
    const methodsFinish = methods.calleesByName.lookUp(name);
    if (methodsFinish === undefined) return null;
    for (const callee of methodsFinish.all()) {
      const firstSpreads = this.memo.firstSpreadArguments;
      const argument = findArgumentOfCall(hir, bound, firstSpreads, callee, index);
      const argument2 = argument !== null ? exprIdSome(argument) : null;
      if (argument2 === null) continue;
      const kind = hir.exprs[argument2].kind;
      if (kind.kind !== ExprKindTag.New) continue;
      const site = kind.value;
      const kind2 = hir.exprs[hir.calls[site].callee].kind;
      if (kind2.kind !== ExprKindTag.Ident) continue;
      const constructor_ = kind2.value;
      if (className !== null && className !== constructor_) return null;
      className = constructor_;
      const distance = absDiff(hir.exprs[argument2].pos, here);
      if (nearest === null || distance < nearest[0]) nearest = [distance, argument2];
    }
    return nearest !== null ? nearest[1] : null;
  }

  methodsByName(this: Pinned<Queries>): Pinned<Rc<Pinned<MethodsByName>, Pinned<MethodsByName>>> {
    const found = this.memo.methodsByName;
    if (found !== null) return Rc.another(found.it);
    const file = this.file;
    const hir = queriesHir(this);
    const bound = queriesBound(this);
    const methods = pinned(MethodsByName.default());
    const end = bound.fns.length;
    for (let number = 0; number < end; number++) {
      const owner = bound.fns[number].owner;
      let name: SemaAtom | null;
      switch (owner.kind) {
        case FnOwnerKind.Member: {
          const member = owner.value;
          if (hir.fns[number].kind === FnKind.Method) {
            const key = hir.members[member].key;
            if (key.kind === PropKeyKind.Name) name = key.value;
            else name = null;
            break;
          }
          name = null;
          break;
        }
        case FnOwnerKind.Expr: {
          const expression = owner.value;
          const nameInLiteral = findNameInLiteral(hir, bound, expression);
          if (nameInLiteral !== null && nameInLiteral[1]) {
            const nameInLiteralName = nameInLiteral[0];
            name = nameInLiteralName;
          } else if (nameInLiteral !== null && !nameInLiteral[1]) {
            const nameInLiteralName = nameInLiteral[0];
            methods.namesInLiterals.insert(number, nameInLiteralName);
            name = null;
          } else {
            name = findNameStoredUnder(hir, bound, expression);
          }
          break;
        }
        case FnOwnerKind.None:
        case FnOwnerKind.Stmt:
        case FnOwnerKind.Type:
          name = null;
          break;
      }
      if (name !== null) {
        const name2 = name;
        methods.names.insert(number, name2);
        const length = hir.fns[number].params.len;
        const bearersOfName = methods.functions.getOrInsertWith(name2, () => BearersOfName.default());
        bearersOfName.add(number, length);
      }
    }
    const iterator = pinned(methods.names.iter<u32, u32>());
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const [function_, name] = next;
      if (!methods.functions.rows.values.room[methods.functions.find(name)!].areSeveral) continue;
      const length = hir.fns[function_].params.len;
      let scope: FnId = bound.fns[function_].enclosing;
      while (scope !== FN_ID_NONE) {
        const within = methods.functionsWithin.getOrInsertWith([name, scope], () => BearersOfName.default());
        within.add(function_, length);
        scope = bound.fns[scope].enclosing;
      }
    }
    const values: Pinned<Values<FnId, SemaAtom, u32>> = new Values<FnId, SemaAtom, u32>(methods.namesInLiterals.iter<u32, u32>());
    for (;;) {
      const name = values.next<SemaAtom, u32>();
      if (name === null) break;
      const exprIds = methods.calleesByName.getOrInsertWith(name, () => new Vec<u32>());
    }
    const expressions = exprsByKind(this.c, file);
    for (const call of expressions.of(ExprTag.Call)) {
      const kind = hir.exprs[call].kind;
      if (kind.kind !== ExprKindTag.Call) continue;
      const site = kind.value;
      const callee = hir.calls[site].callee;
      const key = fileInMemberKey(hir, callee);
      if (!(key !== null && key[1].kind === MemberKeyKind.Name)) continue;
      const name = getValueOfMemberKey(key[1]);
      const callees = methods.calleesByName.lookUp(name);
      if (callees !== undefined) {
        callees.push(callee);
      }
      const finish = methods.functions.find(name);
      let bearer: FnId | null;
      done: {
        if (finish !== null) {
          const bearers = methods.functions.rows.values.room[finish];
          if (!bearers.areSeveral) {
            bearer = bearers.only;
            break done;
          }
        }
        if (finish !== null) {
          const around = enclosingFnOfExpr(this.c, file, call);
          bearer = methods.findNearest(bound, name, hir.calls[site].args.len, around);
        } else {
          bearer = null;
        }
      }
      if (bearer !== null) {
        const exprIds = methods.callees.getOrInsertWith(bearer, () => new Vec<u32>());
        exprIds.push(callee);
      }
    }
    const methods2 = Rc.of<Pinned<MethodsByName>, Pinned<MethodsByName>>(methods);
    this.memo.methodsByName = Rc.another(methods2.it);
    return methods2;
  }

  /** What the one method that bears the name returns, where nothing is known of the receiver. */
  findNamedMethodResult(this: Pinned<Queries>, callee: ExprId): TypeId | null {
    const method = this.findMethodByName(callee);
    if (method === null) return null;
    const subject = this.findResultSubject(this.file, method);
    if (subject === null) return null;
    const ty = this.inferredType(subject);
    const isNamed = this.isInstanceOfClass(ty) || arrayElement(this.c, ty) !== null;
    return isNamed ? ty : null;
  }

  findMethodByName(this: Pinned<Queries>, callee: ExprId): FnId | null {
    if (!this.arePositionsOnlyExpected(this.file)) return null;
    const key = fileInMemberKey(queriesHir(this), callee);
    if (!(key !== null && key[1].kind === MemberKeyKind.Name)) return null;
    const name = getValueOfMemberKey(key[1]);
    if (this.findUntypedReceiver(callee) === null) return null;
    const methods = this.methodsByName();
    const bearers = methods.it.value.functions.lookUp(name);
    if (bearers === undefined) return null;
    if (!bearers.areSeveral) return bearers.only;
    const parentOfExpr = queriesBound(this).parentOfExpr(callee);
    let length: usize;
    if (parentOfExpr.kind === ParentKind.Expr) {
      const call = parentOfExpr.value;
      const hir2 = queriesHir(this);
      const exprId = exprIdSome(call);
      if (exprId === null) return null;
      const kind = hir2.exprs[exprId].kind;
      if (kind.kind === ExprKindTag.Call) {
        const site = kind.value;
        length = queriesHir(this).calls[site].args.len;
      } else {
        return null;
      }
    } else {
      return null;
    }
    const around = enclosingFnOfExpr(this.c, this.file, callee);
    return methods.it.value.findNearest(queriesBound(this), name, length, around);
  }

  /** The class of which those calls whose operand is known hand an instance. */
  findClassPassedByName(this: Pinned<Queries>, arguments_: Lasting<ExprId[]>): TypeId {
    let only: TypeId = TYPE_ID_ANY;
    for (const argument of arguments_) {
      const argument2 = exprIdSome(argument);
      if (argument2 === null) continue;
      const given = predictedExpressionType(this, argument2);
      if (!!(given instanceof ThrownGaveUp)) continue;
      if (isAny(this.c, given) || this.isNullOrUndefinedAlone(given)) continue;
      if (this.isInstanceOfClass(given)) {
        if (only !== TYPE_ID_ANY && only !== given) return TYPE_ID_ANY;
        only = given;
      } else if ((checkerFlags(this.c, given) & OBJECT) === 0) {
        return TYPE_ID_ANY;
      }
    }
    return only;
  }

  isInstanceOfClass(this: Pinned<Queries>, ty: TypeId): boolean {
    const shape = typeShape(this, ty);
    let e: ThrownGaveUp;
    let result: ShapeKind | ThrownGaveUp;
    if (shape instanceof ThrownGaveUp) {
      e = shape;
      result = e;
    } else {
      result = shape.kind;
    }
    if (
      !(result instanceof ThrownGaveUp) &&
      (result.kind === ShapeKindTag.Class || result.kind === ShapeKindTag.ConstructorFunctionInstance)
    )
      return true;
    return false;
  }

  computeTypeFromArguments(this: Pinned<Queries>, name: PatId): [TypeId, boolean] {
    const given = this.findArgumentsGiven(name);
    if (given === null) return [TYPE_ID_ANY, true];
    const othersMayCall = given.othersMayCall;
    if (given.areCallsByName) return [this.findClassPassedByName(given.written.all()), true];
    if (given.written.length > 1 && this.arePositionsOnlyExpected(this.file)) {
      const class_ = this.findClassPassedByName(given.written.all());
      if (class_ !== TYPE_ID_ANY) return [class_, true];
    }
    const handed = this.computeTypeOfArguments(given.written);
    if (othersMayCall && isUnion(this.c, handed)) return [TYPE_ID_ANY, true];
    return [handed, othersMayCall];
  }

  computeTypeOfArguments(this: Pinned<Queries>, arguments_: Pinned<Vec<ExprId>>): TypeId {
    const isCalledOnce = arguments_.length === 1;
    const parts = pinned(new Vec<u32>(64));
    const literalsListed = pinned(
      HashMap.default2<[FileId, Pinned<Vec<[SemaAtom, PropFlags, TypeId]>>], usize, typeof OfU32AndVecU32AndU32AndU32>(
        OfU32AndVecU32AndU32AndU32,
      ),
    );
    const allGiven = pinned(new Vec<u32>(64));
    const givenListed = pinned(HashSet.default2<TypeId, typeof OfTypesTypeId>(OfTypesTypeId));
    for (const argument of arguments_.all()) {
      const argument2 = exprIdSome(argument);
      const given = argument2 !== null ? predictedExpressionType(this, argument2) : TYPE_ID_UNDEFINED;
      if (!(given instanceof ThrownGaveUp) && !isAny(this.c, given)) {
        if (!isListed(allGiven.all(), givenListed, given)) {
          allGiven.push(given);
          this.addPartsThatDiffer(baseOfLiteral(this.c, given), parts, literalsListed);
        }
        continue;
      }
      return TYPE_ID_ANY;
    }
    if (parts.length === 0) return TYPE_ID_ANY;
    if (parts.length === 1 && parts.room[0] === TYPE_ID_UNDEFINED && isCalledOnce) return TYPE_ID_ANY;
    return checkerUnion(this.c, parts.all());
  }

  addPartsThatDiffer(
    this: Pinned<Queries>,
    given: TypeId,
    parts: Pinned<Vec<TypeId>>,
    literalsListed: Pinned<HashMap<[FileId, Pinned<Vec<[SemaAtom, PropFlags, TypeId]>>], usize, typeof OfU32AndVecU32AndU32AndU32>>,
  ): void {
    const data2 = data(this.c, given);
    const typeIds: Lasting<TypeId[]> = data2.it.kind === TypeDataKind.Union ? data2.it.value : [given];
    for (const member of typeIds) {
      const contents = this.findContentsOfLiteral(member);
      let listed: usize | null;
      if (contents !== null) {
        const default_ = parts.length;
        listed = literalsListed.getOrInsert(contents, default_);
      } else {
        listed = null;
      }
      if (listed !== null && listed < parts.length) {
        if (objectOriginCmp(computeObjectOrigin(this, member), computeObjectOrigin(this, parts.room[listed])) < 0)
          parts.room[listed] = member;
        continue;
      }
      parts.push(member);
    }
  }

  findContentsOfLiteral(this: Pinned<Queries>, ty: TypeId): [FileId, Pinned<Vec<[SemaAtom, PropFlags, TypeId]>>] | null {
    if (!isClosedObjectLiteralType(this.c, ty)) return null;
    const objectOrigin = computeObjectOrigin(this, ty);
    if (objectOrigin.kind !== ObjectOriginKind.ObjectLiteral) return null;
    const file = objectOrigin.file;
    const members2 = checkerMembers(this.c, ty);
    if (members2 === null) return null;
    const shape = members2.resolved.shape;
    if (shape.props.length === 0 || members2.hasSignatures() || shape.index.length !== 0) return null;
    const found = shape.props.every(item => {
      const atomBytes2 = atomBytes(this, item.name);
      return isText(atomBytes2, "__proto__") || isText(atomBytes2, "Infinity") || isText(atomBytes2, "NaN") || atomBytes2.length === 0
        ? false
        : isAsciiLetter(atomBytes2[0]) || atomBytes2[0] === 95 || atomBytes2[0] === 36;
    });
    if (!found) return null;
    const all = shape.props;
    const vec = pinned(new Vec<[u32, u32, u32]>(64));
    vec.reserve(all.length);
    for (const item of all) {
      const typeOfProp2 = typeOfProp(this.c, item, members2.mapper);
      vec.push([item.name, item.flags, typeOfProp2]);
    }
    return [file, vec];
  }

  isExported(this: Pinned<Queries>, symbol: SymbolId): boolean {
    const files = aotQueriesFiles(this);
    const filesSymbol = files.sym(this.file, symbol);
    const file = this.file;
    if (this.memo.exportedSymbols === null) {
      const exports = files.exportsOfModule(files.fileSymbol(file));
      const set = pinned(HashSet.default2<Sym, typeof OfSym>(OfSym));
      for (const value of exports) {
        const aliasIfNeeded = files.resolveAliasIfNeeded(value[1]);
        if (aliasIfNeeded === null) continue;
        set.insert(aliasIfNeeded);
      }
      this.memo.exportedSymbols = set;
    }
    const exported = this.memo.exportedSymbols;
    return exported.has(filesSymbol);
  }

  computeResultType(this: Pinned<Queries>, function_: FnId): TypeId {
    const result = pinned(Usage.default2());
    const all = this.findReturnedExpressions(function_).all();
    for (const [returned, checked] of all) {
      const expected = this.inferExpressionType(returned, checked);
      const expected2 = widenedMemberByMember(this.c, expected);
      this.addArm(result, expected2);
    }
    return this.typeOfUsage(result);
  }

  findReturnedExpressions(this: Pinned<Queries>, function_: FnId): Vec<[ExprId, TypeId]> {
    const hir = queriesHir(this);
    const bound = queriesBound(this);
    const found = pinned(new Vec<[u32, u32]>(64));
    const body = hir.fns[function_].body;
    switch (body.kind) {
      case FnBodyKind.None:
        break;
      case FnBodyKind.Expr: {
        const returned = body.value;
        this.addReturnedExpressions(returned, found);
        break;
      }
      case FnBodyKind.Block: {
        const range = bound.fns[function_].returns.range();
        const all = bound.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const statement = stmtIdFrom(all[i]);
          const kind = hir.stmts[statement].kind;
          if (kind.kind === StmtKindTag.Return) {
            const returned = kind.value;
            if (exprIdIsSome(returned)) this.addReturnedExpressions(returned, found);
          }
        }
        break;
      }
    }
    return found.moved();
  }

  typeForEvidence(this: Pinned<Queries>, expression: ExprId): TypeId | null {
    const checked = expressionType(this, expression);
    if (!(checked instanceof ThrownGaveUp)) return checked;
    if (checked instanceof ThrownGaveUp && (checked.error === GaveUp.UnreachedNode || checked.error === GaveUp.ErrorType)) return null;
    return null;
  }

  addReturnedExpressions(this: Pinned<Queries>, returned: ExprId, found: Pinned<Vec<[ExprId, TypeId]>>): void {
    if (isStackLow(this.c)) return;
    const checked = this.typeForEvidence(returned);
    if (checked === null) return;
    const alternatives = pinned(findAlternatives(queriesHir(this), returned));
    if (isAny(this.c, checked) && alternatives.length !== 0) {
      for (const alternative of alternatives.all()) this.addReturnedExpressions(alternative, found);
      return;
    }
    found.push([returned, checked]);
  }

  computeNumberType(this: Pinned<Queries>, symbol: SymbolId): TypeId {
    const walk = pinned(this.newWalk());
    const int32 = this.c.p.aotSymbols.int32;
    if (int32 !== null && this.holdsIntegers(walk, symbol)) return declaredType(this.c, int32);
    return TYPE_ID_ANY;
  }

  holdsIntegers(this: Pinned<Queries>, walk: Pinned<Walk>, symbol: SymbolId): boolean {
    const hir = queriesHir(this);
    const bound = queriesBound(this);
    const references = this.referencesToBindings();
    const answers = this.memo.sumsUsedAsInt32;
    const hasInt32Use = referencesTo(references, symbol, symbolIdLt).some(([, reference]) => {
      return isUsedAsInt32(hir, bound, reference, answers);
    });
    return hasInt32Use && this.startsAsInteger(walk, symbol) && this.getsOnlyIntegers(walk, symbol);
  }

  startsAsInteger(this: Pinned<Queries>, walk: Pinned<Walk>, symbol: SymbolId): boolean {
    const hir = queriesHir(this);
    const bound = queriesBound(this);
    let hasInitializer: boolean = false;
    for (const declaration of bound.symbol(symbol).decls) {
      if (declaration.kind !== DeclKind.Var) return false;
      const name = declaration.value;
      const item = bound.patParent[name];
      if (item.kind !== PatParentKind.Var) return false;
      const variable = item.value;
      const initializer = exprIdSome(hir.varDecls[variable].init);
      if (initializer !== null) {
        if (!this.isInteger(walk, initializer)) return false;
        hasInitializer = true;
      }
    }
    return hasInitializer;
  }

  getsOnlyIntegers(this: Pinned<Queries>, walk: Pinned<Walk>, symbol: SymbolId): boolean {
    const hir = queriesHir(this);
    const bound = queriesBound(this);
    const all = bound.storesTo(symbol);
    let found: boolean = true;
    for (const item of all) {
      const kind = item.kind;
      let holds: boolean;
      switch (kind.kind) {
        case StoreKindTag.Update:
          holds = true;
          break;
        case StoreKindTag.Assign:
        case StoreKindTag.CompoundAssign: {
          const use = findUse(hir, bound, item.target);
          switch (use.kind) {
            case UseKind.Stored: {
              const op = use.op !== 255 ? (use.op as BinOp) : null;
              holds = this.storesInteger(walk, op, use.value);
              break;
            }
            case UseKind.Nothing:
            case UseKind.PassedOn:
            case UseKind.Initializes:
            case UseKind.Destructured:
            case UseKind.Member:
            case UseKind.Keyed:
            case UseKind.Key:
            case UseKind.Called:
            case UseKind.Argument:
            case UseKind.Iterated:
            case UseKind.Object:
            case UseKind.Number:
            case UseKind.Int32:
            case UseKind.Updated:
            case UseKind.AddedTo:
            case UseKind.ComparedWith:
              holds = false;
              break;
          }
          break;
        }
        case StoreKindTag.Destructure:
        case StoreKindTag.ForIn:
        case StoreKindTag.ForOf:
          holds = false;
          break;
      }
      if (!holds) {
        found = false;
        break;
      }
    }
    return found;
  }

  storesInteger(this: Pinned<Queries>, walk: Pinned<Walk>, op: BinOp | null, value: ExprId): boolean {
    if (
      op === null ||
      (op !== null && (op === BinOp.Add || op === BinOp.Sub || op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish))
    ) {
      const checked = expressionType(this, value);
      const isUnknown = !(checked instanceof ThrownGaveUp) && isAny(this.c, checked);
      return isUnknown || this.isInteger(walk, value);
    }
    return yieldsInt32(op);
  }

  isInteger(this: Pinned<Queries>, walk: Pinned<Walk>, expression: ExprId): boolean {
    if (isStackLow(this.c) || !walk.enterNode()) return false;
    const checked = expressionType(this, expression);
    if (!!(checked instanceof ThrownGaveUp)) return false;
    if (this.isInt32Type(checked)) return true;
    const subject = this.findNumberSubject(expression, checked);
    if (subject !== null) {
      const listed = walk.numbersListed;
      if (listed !== null) {
        listed.push(subject);
        return true;
      }
      return this.isExpectedInt32(subject);
    }
    const hir = queriesHir(this);
    const key = fileInMemberKey(hir, expression);
    if (key !== null && key[1].kind === MemberKeyKind.Name) {
      const object = key[0];
      const name = getValueOfMemberKey(key[1]);
      return name === length && this.isList(object);
    }
    const kind = hir.exprs[expression].kind;
    if (kind.kind === ExprKindTag.Unary) return kind.op === UnOp.BitNot;
    const kind2 = hir.exprs[expression].kind;
    if (kind2.kind !== ExprKindTag.Binary) return false;
    const { op, left, right } = kind2;
    const isSum = op === BinOp.Add || op === BinOp.Sub;
    return yieldsInt32(op) || (isSum && this.isInteger(walk, left) && this.isInteger(walk, right));
  }

  isInt32Type(this: Pinned<Queries>, ty: TypeId): boolean {
    const int32 = this.c.p.aotSymbols.int32;
    const int322 = int32 !== null ? declaredType(this.c, int32) : null;
    return everyType(this.c, ty, (c, part) => {
      const it = data(c, part).it;
      const isInt32Literal = it.kind === TypeDataKind.NumberLit && isInt32Value(floatOf(it.bits));
      return isInt32Literal || int322 === part;
    });
  }

  isExpectedInt32(this: Pinned<Queries>, number: Subject): boolean {
    const typeState = this.memo.inferredTypes.get(number);
    if (typeState !== null && typeState.kind === TypeStateKind.InProgress && typeState.assumed === null) {
      const depth = typeState.depth;
      this.memo.typesInProgress.subjects.revisit(depth);
      return true;
    }
    const inferred = this.inferredType(number);
    return !isAny(this.c, inferred);
  }

  computeExpressionType(this: Pinned<Queries>, expression: ExprId): TypeId {
    if (isStackLow(this.c)) return TYPE_ID_ANY;
    const subject = this.findReferencedSubject(expression);
    if (subject !== null) return this.inferredType(subject);
    const found = this.findTypeInInferredReceiver(expression);
    if (found !== null && !isAny(this.c, found)) return found;
    const result = this.findResultOfInferredMethod(expression);
    if (result !== null) return result;
    const subject2 = this.findResultSubjectOfCall(expression);
    if (subject2 !== null) {
      const ty = this.inferredType(subject2);
      if (!isAny(this.c, ty)) return ty;
    }
    return this.computeTypeFromUses({ kind: SubjectKind.Expression, value: expression });
  }

  findUntypedReceiver(this: Pinned<Queries>, access: ExprId): ExprId | null {
    const key = fileInMemberKey(queriesHir(this), access);
    if (key === null) return null;
    const object = key[0];
    const objectExpressionType = expressionType(this, object);
    const checked = objectExpressionType instanceof ThrownGaveUp ? null : objectExpressionType;
    if (checked === null) return null;
    return isAny(this.c, checked) ? object : null;
  }

  findUntypedReceiverOfMethodCall(this: Pinned<Queries>, call: ExprId): ExprId | null {
    "use inline";
    const hir = queriesHir(this);
    const kind = hir.exprs[call].kind;
    if (kind.kind === ExprKindTag.Call) {
      const site = kind.value;
      return this.findUntypedReceiver(hir.calls[site].callee);
    }
    return null;
  }

  findTypeInInferredReceiver(this: Pinned<Queries>, access: ExprId): TypeId | null {
    const exprId = fileInMemberKey(queriesHir(this), access);
    if (exprId === null) return null;
    const key = exprId[1];
    const object2 = this.findUntypedReceiver(access);
    if (object2 === null) return null;
    const receiver = this.inferredType({ kind: SubjectKind.Expression, value: object2 });
    if (isAny(this.c, receiver)) return null;
    let name: SemaAtom;
    switch (key.kind) {
      case MemberKeyKind.Name:
        name = key.value;
        break;
      case MemberKeyKind.PrivateName:
        return null;
      case MemberKeyKind.Computed: {
        const key2 = key.value;
        const expressionType2 = expressionType(this, key2);
        const keyType = expressionType2 instanceof ThrownGaveUp ? null : expressionType2;
        if (keyType === null) return null;
        if (this.isNumberType(keyType)) return this.findElementType(receiver);
        const propertyName = propertyNameOfType(this.c, keyType);
        if (propertyName === null) return null;
        name = propertyName;
        break;
      }
    }
    const member = findMember(this, receiver, name);
    const result = member instanceof ThrownGaveUp ? null : member;
    if (result === null) return null;
    switch (result.kind) {
      case MemberLookupKind.Member: {
        const member = result.value;
        const checked = member.types.checked;
        if (checked instanceof ThrownGaveUp) return null;
        return checked;
      }
      case MemberLookupKind.Index: {
        const signature = result.value;
        const checked = signature.types.checked;
        if (checked instanceof ThrownGaveUp) return null;
        return checked;
      }
      case MemberLookupKind.Absent:
        return null;
    }
  }

  findResultOfInferredMethod(this: Pinned<Queries>, call: ExprId): TypeId | null {
    const hir = queriesHir(this);
    const kind = hir.exprs[call].kind;
    if (kind.kind !== ExprKindTag.Call) return null;
    const site = kind.value;
    const callee = hir.calls[site].callee;
    if (fileInMemberKey(hir, callee) === null) return null;
    return this.findInferredReceiverMethodResult(callee) ?? this.findNamedMethodResult(callee);
  }

  findInferredReceiverMethodResult(this: Pinned<Queries>, callee: ExprId): TypeId | null {
    const method = this.findTypeInInferredReceiver(callee);
    if (method === null) return null;
    let typeId: TypeId | null = null;
    for (const signature of listDeref<SigId>(shapeSignatures(this.c, method, false))) {
      const returned = sigReturn(this.c, signature);
      if (hasTypeVariables(this.c, returned)) continue;
      if (typeId !== null && typeId !== returned) return null;
      typeId = returned;
    }
    return typeId !== null && !isAny(this.c, typeId) ? typeId : null;
  }

  findElementType(this: Pinned<Queries>, list: TypeId): TypeId | null {
    const elements = pinned(new Vec<u32>(64));
    for (const part of parts(this.c, list)) {
      if (isStringLike(this.c, part)) {
        elements.push(TYPE_ID_STRING);
      } else {
        const element = arrayElement(this.c, part);
        if (element === null) return null;
        elements.push(element);
      }
    }
    return checkerUnion(this.c, elements.all());
  }

  newWalk(this: Pinned<Queries>): Walk {
    const base = pinned(Walk.new(this.inputs.maxInferenceNodes));
    return new Walk(
      base.maxNodes,
      base.remainingNodes,
      base.lowestIndex,
      base.inCycles.moved(),
      base.foundSomethingNew,
      base.root,
      base.subjectsNotKept,
      base.unstableAnswersAtStart,
      base.sharesBudget,
      base.subjectsOnStack,
      base.isFreeingStack,
      base.setAside.moved(),
      base.numbersListed,
      base.mergesMemberByMember,
      base.passedOn.moved(),
      base.levelsOfPartsEntered,
      Rc.another(this.memo.partsRemembered.it),
    );
  }

  computeTypeFromUses(this: Pinned<Queries>, subject: Subject): TypeId {
    const walk = pinned(this.newWalk());
    const usage = this.usageOf(walk, subject);
    if (usage !== null) return this.typeOfUsage(usage.it.value);
    return TYPE_ID_ANY;
  }

  referencesToBindings(this: Pinned<Queries>): Lasting<[SymbolId, ExprId][]> {
    const references = this.memo.referenceIndex.toBindings;
    if (references !== null) return references;
    const indexes = indexesOfParts(this.c, this.file);
    let references2: Lasting<[SymbolId, ExprId][]>;
    if (indexes !== null) {
      makeOnce(indexes.referencesToBindingsAt, 0, () => {
        const references = pinned(this.computeReferencesToBindings());
        return allocSliceCopy<[SymbolId, ExprId]>(references.all());
      });
      catchUp();
      references2 = indexes.referencesToBindingsAt[0]!;
    } else {
      const references = pinned(this.computeReferencesToBindings());
      references2 = list<[SymbolId, ExprId]>(this, references.all());
    }
    this.memo.referenceIndex.toBindings = references2;
    return references2;
  }

  addUsesOfField(this: Pinned<Queries>, walk: Pinned<Walk>, position: u32, usage: Pinned<Usage>): void {
    "use noinline";
    const finish = this.memo.namesOfFieldsAskedAbout.find(position);
    if (finish === null) return;
    const class_ = this.memo.namesOfFieldsAskedAbout.rows.values.room[finish][0];
    const field = this.memo.namesOfFieldsAskedAbout.rows.values.room[finish][1];
    for (const access of this.readsOfFieldOffThis(class_, field).all()) this.addEvidence(walk, access, usage);
  }

  readsOfFieldOffThis(this: Pinned<Queries>, class_: ClassId, field: SemaAtom): Vec<ExprId> {
    "use noinline";
    this.findThisFieldReads();
    const reads = this.memo.readsOfFieldsOffThis;
    let exprIds: Pinned<Vec<ExprId>> | null;
    if (reads !== null) {
      const x = reads.lookUp([class_, field]);
      exprIds = x !== undefined ? x.clone() : null;
    } else {
      exprIds = null;
    }
    return (exprIds ?? pinned(new Vec<u32>())).moved();
  }

  findThisFieldReads(this: Pinned<Queries>): void {
    if (this.memo.readsOfFieldsOffThis === null) {
      const indexes = indexesOfParts(this.c, this.file);
      let reads: Pinned<HashMap<[ClassId, SemaAtom], Pinned<Vec<ExprId>>, typeof OfClassIdAndAtomAtom>>;
      if (indexes !== null) {
        makeOnce(indexes.readsOfFieldsOffThisAt, 0, () => pinned(this.computeReadsOfFields()));
        reads = indexes.readsOfFieldsOffThisAt[0]!;
      } else {
        reads = this.computeReadsOfFields();
      }
      this.memo.readsOfFieldsOffThis = reads;
    }
  }

  computeReadsOfFields(this: Pinned<Queries>): HashMap<[ClassId, SemaAtom], Pinned<Vec<ExprId>>, typeof OfClassIdAndAtomAtom> {
    const file = this.file;
    const hir = queriesHir(this);
    const bound = queriesBound(this);
    const reads = pinned(HashMap.default2<[ClassId, SemaAtom], Pinned<Vec<ExprId>>, typeof OfClassIdAndAtomAtom>(OfClassIdAndAtomAtom));
    const all = this.referencesToThis();
    for (const [function_, reference] of all) {
      const boundOwner = bound.fns[function_].owner;
      if (boundOwner.kind !== FnOwnerKind.Member) continue;
      const member = boundOwner.value;
      if ((hir.members[member].flags & FLAGS_STATIC) !== 0) continue;
      const owner = classOfMemberFn(this.c, file, function_);
      if (owner === null) continue;
      const use = findUse(hir, bound, reference);
      if (use.kind === UseKind.Member) {
        const { access, name } = use;
        const exprIds = reads.getOrInsertWith([owner, name], () => new Vec<u32>());
        exprIds.push(access);
      }
    }
    return reads.moved();
  }

  referencesToThis(this: Pinned<Queries>): Lasting<[FnId, ExprId][]> {
    const references = this.memo.referenceIndex.toThis;
    if (references !== null) return references;
    const indexes = indexesOfParts(this.c, this.file);
    let references2: Lasting<[FnId, ExprId][]>;
    if (indexes !== null) {
      makeOnce(indexes.referencesToThisAt, 0, () => {
        const references = pinned(this.computeReferencesToThis());
        return allocSliceCopy<[FnId, ExprId]>(references.all());
      });
      catchUp();
      references2 = indexes.referencesToThisAt[0]!;
    } else {
      const references = pinned(this.computeReferencesToThis());
      references2 = list<[FnId, ExprId]>(this, references.all());
    }
    this.memo.referenceIndex.toThis = references2;
    return references2;
  }

  computeReferencesToBindings(this: Pinned<Queries>): Vec<[SymbolId, ExprId]> {
    const file = this.file;
    const hir = queriesHir(this);
    const bound = queriesBound(this);
    const expressions = exprsByKind(this.c, file);
    let toBindings: Pinned<Vec<[SymbolId, ExprId]>> = roomy<[u32, u32]>(expressions.of(ExprTag.Ident).length);
    for (const reference of expressions.of(ExprTag.Ident)) {
      const isEvaluated = bound.isEvaluatedIdent(reference) && !(requireLiveExpression(this, reference) instanceof ThrownGaveUp);
      if (!isEvaluated) continue;
      const binding = bound.binding(reference);
      if (binding.kind === BindingTag.Symbol) {
        const symbol = binding.value;
        toBindings.push([symbol, reference]);
      }
    }
    toBindings = groupedBySymbol(toBindings.all());
    if (
      !allFrom(1, toBindings.length, i => {
        const toBinding = toBindings.room[i - 1];
        const toBindingsToBinding = toBindings.room[i];
        return (
          orderOf(
            numberOfPair(toBinding[0], hir.exprs[toBinding[1]].pos),
            numberOfPair(toBindingsToBinding[0], hir.exprs[toBindingsToBinding[1]].pos),
          ) <= 0
        );
      })
    ) {
      sortByU64(toBindings.all(), ([symbol, reference]) => {
        return numberOfPair(symbol, hir.exprs[reference].pos);
      });
    }
    return toBindings.moved();
  }

  computeReferencesToThis(this: Pinned<Queries>): Vec<[FnId, ExprId]> {
    const file = this.file;
    const hir = queriesHir(this);
    const expressions = exprsByKind(this.c, file);
    const toThis = pinned(new Vec<[u32, u32]>());
    for (const reference of expressions.of(ExprTag.This)) {
      const isEvaluated = !(requireLiveExpression(this, reference) instanceof ThrownGaveUp);
      const function_ = thisContainer(this.c, file, reference);
      if (function_ !== null && !(function_ instanceof ThrownClassIdAndBool) && isEvaluated) toThis.push([function_, reference]);
    }
    sortByU64(toThis.all(), ([function_, reference]) => {
      return numberOfPair(function_, hir.exprs[reference].pos);
    });
    return toThis.moved();
  }

  usageOf(this: Pinned<Queries>, walk: Pinned<Walk>, subject: Subject): Pinned<Rc<Pinned<Usage>, Pinned<Usage>>> | null {
    "use inline";
    const isOutermost = walk.lowestIndex === USIZE_MAX;
    const usage = this.usageWithinReach(walk, subject);
    if (isOutermost && walk.isFreeingStack) return this.walkSubjectsSetAside(walk);
    return usage;
  }

  walkSubjectsSetAside(this: Pinned<Queries>, walk: Pinned<Walk>): Pinned<Rc<Pinned<Usage>, Pinned<Usage>>> | null {
    "use cold";
    let firstSetAside: usize = 0;
    for (;;) {
      reverseRecords(walk.setAside.room, firstSetAside, walk.setAside.length);
      walk.isFreeingStack = false;
      let usage: Pinned<Rc<Pinned<Usage>, Pinned<Usage>>> | null = null;
      while (!walk.isFreeingStack) {
        if (walk.setAside.length === 0) return usage;
        const innermost = walk.setAside.pop();
        firstSetAside = walk.setAside.length;
        usage = this.walkSubject(walk, innermost, true);
        if (!walk.isFreeingStack) {
          const last = walk.setAside.length - 1;
          if (walk.setAside.length > 0) {
            const askedForIt = walk.setAside.room[last];
            askedForIt.lowestIndex = walk.lowestIndex;
            askedForIt.foundSomethingNew = walk.foundSomethingNew;
          }
        }
      }
    }
  }

  usageWithinReach(this: Pinned<Queries>, walk: Pinned<Walk>, subject: Subject): Pinned<Rc<Pinned<Usage>, Pinned<Usage>>> | null {
    if (walk.isFreeingStack) return null;
    const unstableAnswers = wrapU64(this.unstableAnswers + walk.subjectsNotKept);
    const isOutermost = walk.lowestIndex === USIZE_MAX;
    if (isOutermost) {
      walk.unstableAnswersAtStart = unstableAnswers;
      walk.sharesBudget = false;
    }
    const usageState = this.memo.usages.get(subject);
    if (usageState !== null && usageState.kind === UsageStateKind.Known) {
      const usage = usageState.value;
      return Rc.another(usage.it);
    }
    if (usageState !== null && usageState.kind === UsageStateKind.InProgress) {
      const { index, assumed } = usageState;
      walk.lowestIndex = Math.min(walk.lowestIndex, index);
      return assumed !== null ? Rc.another(assumed.it) : null;
    }
    if (usageState !== null && usageState.kind === UsageStateKind.InCycle) {
      const { index, found } = usageState;
      walk.lowestIndex = Math.min(walk.lowestIndex, index);
      return Rc.another(found.it);
    }
    let assumed: Pinned<Rc<Pinned<Usage>, Pinned<Usage>>> | null;
    if (usageState !== null && usageState.kind === UsageStateKind.Assumed) {
      const usage = usageState.value;
      assumed = Rc.another(usage.it);
    } else if (usageState !== null && usageState.kind === UsageStateKind.NotKept) {
      walk.sharesBudget = true;
      assumed = null;
    } else {
      assumed = null;
    }
    if (walk.subjectsOnStack > 1 && isHalfOfStackInUse(this.c)) {
      walk.isFreeingStack = true;
      return null;
    }
    walk.sharesBudget ||= unstableAnswers !== walk.unstableAnswersAtStart;
    const firstInCycle = walk.inCycles.length;
    const outerLowest = walk.lowestIndex;
    const outerNodes = walk.remainingNodes;
    const outerRoot = walk.root;
    const old = walk.foundSomethingNew;
    walk.foundSomethingNew = false;
    const entered = pinned(
      new SubjectInProgress(
        subject,
        isOutermost,
        unstableAnswers,
        assumed,
        /* index */ 0,
        firstInCycle,
        /* firstInRound */ 0,
        /* lowestIndex */ 0,
        /* foundSomethingNew */ false,
        outerLowest,
        outerNodes,
        outerRoot,
        /* outerFoundSomethingNew */ old,
      ),
    );
    return this.walkSubject(walk, entered, false);
  }

  walkSubject(
    this: Pinned<Queries>,
    walk: Pinned<Walk>,
    entered: Pinned<SubjectInProgress>,
    wasSetAside: boolean,
  ): Pinned<Rc<Pinned<Usage>, Pinned<Usage>>> | null {
    const { subject, isOutermost } = entered;
    let canBeMerged: boolean;
    switch (subject.kind) {
      case SubjectKind.Binding:
      case SubjectKind.Pattern:
      case SubjectKind.This:
      case SubjectKind.Field:
        canBeMerged = true;
        break;
      case SubjectKind.Result:
      case SubjectKind.Expression:
      case SubjectKind.Number:
        canBeMerged = false;
        break;
    }
    let usage: Pinned<Rc<Pinned<Usage>, Pinned<Usage>>> | null;
    let isStable: boolean;
    let isEntryOfCycle: boolean;
    for (;;) {
      if (wasSetAside) {
        walk.lowestIndex = entered.lowestIndex;
        walk.foundSomethingNew = entered.foundSomethingNew;
        wasSetAside = false;
      } else {
        entered.index = this.memo.typesInProgress.nextUsageIndex;
        this.memo.typesInProgress.nextUsageIndex++;
        const assumed = entered.assumed;
        const state: UsageState = {
          kind: UsageStateKind.InProgress,
          index: entered.index,
          assumed: assumed !== null ? Rc.another(assumed.it) : null,
        };
        this.memo.usages.insert(subject, state);
        walk.lowestIndex = entered.index;
        entered.firstInRound = walk.inCycles.length;
      }
      if (isOutermost || !walk.sharesBudget) walk.remainingNodes = walk.maxNodes;
      walk.subjectsOnStack++;
      let result: Pinned<Usage> | ThrownGaveUp;
      {
        const ask2 = ask(this, (queries: Pinned<Queries>): Pinned<Usage> | ThrownGaveUp => queries.computeUsage(walk, subject));
        result = ask2;
      }
      walk.subjectsOnStack--;
      if (walk.isFreeingStack) {
        entered.lowestIndex = walk.lowestIndex;
        entered.foundSomethingNew = walk.foundSomethingNew;
        walk.lowestIndex = entered.outerLowest;
        walk.foundSomethingNew = entered.outerFoundSomethingNew;
        walk.root = entered.outerRoot;
        walk.setAside.push(entered);
        return null;
      }
      let isAsAssumed: boolean = false;
      const assumed = entered.assumed;
      if (!(result instanceof ThrownGaveUp) && assumed !== null) {
        result.members = membersWriteOutOrder(result.members);
        isAsAssumed = result.equals(assumed.it.value);
        if (!isAsAssumed) {
          // New names come behind those of the round before: if each round had an order of its own, two orders
          // could take turns without an end.
          const ofRound = pinned(result.moved());
          result.become(assumed.it.value.clone());
          result.merge(pinned(Walk.new(0xffffffffffffffffn)), ofRound);
          if (result.isIncomplete()) result.forgetParts();
          result.members = membersWriteOutOrder(result.members);
        }
      }
      const usage2 = result instanceof ThrownGaveUp ? null : result;
      const usage3 = usage2 !== null ? Rc.of<Pinned<Usage>, Pinned<Usage>>(usage2) : null;
      let holds = !isAsAssumed;
      if (holds) {
        let holds2: boolean = false;
        if (usage3 !== null && entered.assumed !== null) {
          const other = entered.assumed;
          holds2 = usage3.it.value.equals(other.it.value);
        }
        holds = !((usage3 === null && entered.assumed === null) || holds2);
      }
      walk.foundSomethingNew ||= holds;
      const isStable2 = wrapU64(this.unstableAnswers + walk.subjectsNotKept) === entered.unstableAnswers;
      walk.sharesBudget ||= !isStable2;
      const isEntryOfCycle2 = walk.lowestIndex === entered.index && walk.inCycles.length > entered.firstInRound;
      if (!isEntryOfCycle2 || !walk.foundSomethingNew || walk.sharesBudget) {
        usage = usage3;
        isStable = isStable2;
        isEntryOfCycle = isEntryOfCycle2;
        break;
      }
      const from = entered.firstInRound;
      for (let i = from; i < walk.inCycles.length; i++) {
        const other = walk.inCycles.room[i];
        const i2 = this.memo.usages.find(other);
        if (i2 !== null) {
          const value = this.memo.usages.rows.values.room[i2];
          if (value.kind === UsageStateKind.InCycle) {
            const next: UsageState = { kind: UsageStateKind.Assumed, value: Rc.another(value.found.it) };
            this.memo.usages.rows.values.room[i2] = next;
          }
        }
      }
      entered.assumed = usage3;
      walk.foundSomethingNew = false;
    }
    const { index, firstInCycle } = entered;
    const leadsBack = walk.lowestIndex < index;
    const hasSettled = !walk.foundSomethingNew || !isEntryOfCycle;
    const isCutShort = walk.sharesBudget && walk.isOutOfBudget();
    const foundSomethingNew = walk.foundSomethingNew;
    walk.foundSomethingNew = entered.outerFoundSomethingNew;
    walk.root = entered.outerRoot;
    walk.remainingNodes =
      (walk.sharesBudget as boolean) && !isOutermost ? minU64(entered.outerNodes, walk.remainingNodes) : entered.outerNodes;
    if (leadsBack && !isOutermost) {
      walk.lowestIndex = Math.min(walk.lowestIndex, entered.outerLowest);
      walk.foundSomethingNew ||= foundSomethingNew;
      walk.inCycles.push(subject);
      const rc = usage !== null ? Rc.another(usage.it) : null;
      const state: UsageState = {
        kind: UsageStateKind.InCycle,
        index,
        found: rc ?? Rc.default_2<Pinned<Usage>>(Usage.default),
      };
      this.memo.usages.insert(subject, state);
      return usage;
    }
    walk.lowestIndex = entered.outerLowest;
    const isKept = canBeMerged && isStable && hasSettled && !leadsBack && !isCutShort;
    for (const other of walk.inCycles.drainFrom(firstInCycle)) {
      const i = this.memo.usages.find(other);
      if (i === null) continue;
      const x = this.memo.usages.rows.values.room[i] as UsageState;
      switch (x.kind) {
        case UsageStateKind.InCycle: {
          const found = x.found;
          if (isKept) {
            const next: UsageState = { kind: UsageStateKind.Known, value: Rc.another(found.it) };
            this.memo.usages.rows.values.room[i] = next;
            break;
          }
          this.memo.usages.rows.values.room[i] = { kind: UsageStateKind.NotKept } as UsageState;
          if (this.lacksStack) this.memo.usagesThatLackedStack.push(other);
          break;
        }
        case UsageStateKind.Assumed: {
          const i = this.memo.usages.find(other);
          if (i !== null) this.memo.usages.rows.remove_3<UsageState, Vec<UsageState>, UsageState>(i);
          break;
        }
        case UsageStateKind.InProgress:
        case UsageStateKind.Known:
        case UsageStateKind.NotKept:
          break;
      }
    }
    if (usage !== null && isKept) {
      const known: UsageState = { kind: UsageStateKind.Known, value: Rc.another(usage.it) };
      this.memo.usages.insert(subject, known);
    } else {
      walk.subjectsNotKept = wrapU64(walk.subjectsNotKept + 1n);
      if (canBeMerged) {
        this.memo.usages.insert(subject, { kind: UsageStateKind.NotKept });
      } else {
        const i = this.memo.usages.find(subject);
        if (i !== null) this.memo.usages.rows.remove_3<UsageState, Vec<UsageState>, UsageState>(i);
      }
      if (canBeMerged && this.lacksStack) this.memo.usagesThatLackedStack.push(subject);
    }
    return usage;
  }

  computeUsage(this: Pinned<Queries>, walk: Pinned<Walk>, subject: Subject): Usage {
    const usage = pinned(Usage.default2());
    walk.root = usage;
    const passedOnAround = pinned(walk.passedOn.moved());
    walk.passedOn.become(PassedOn.default());
    walk.passedOn.partEntered = usage;
    switch (subject.kind) {
      case SubjectKind.Binding: {
        const symbol = subject.value;
        const references = this.referencesToBindings();
        const all = referencesTo(references, symbol, symbolIdLt);
        for (const [, reference] of all) this.addEvidence(walk, reference, usage);
        break;
      }
      case SubjectKind.This: {
        const function_ = subject.value;
        const references = this.referencesToThis();
        const all = referencesTo(references, function_, fnIdLt);
        for (const [, reference] of all) {
          const checked = expressionType(this, reference);
          if (!(checked instanceof ThrownGaveUp) && isAny(this.c, checked)) this.addEvidence(walk, reference, usage);
        }
        break;
      }
      case SubjectKind.Field: {
        const position = subject.value;
        this.addUsesOfField(walk, position, usage);
        break;
      }
      case SubjectKind.Pattern: {
        const pattern = subject.value;
        this.addUsesOfPattern(walk, pattern, usage);
        break;
      }
      case SubjectKind.Expression: {
        const expression = subject.value;
        this.addEvidence(walk, expression, usage);
        break;
      }
      case SubjectKind.Result:
      case SubjectKind.Number:
        break;
    }
    walk.passedOn.become(passedOnAround);
    if (walk.isOutOfBudget()) usage.facts |= FACTS_INCOMPLETE;
    if (usage.isIncomplete()) usage.forgetParts();
    return usage.moved();
  }

  addUsesOfSubject(this: Pinned<Queries>, walk: Pinned<Walk>, subject: Subject, usage: Pinned<Usage>): void {
    const isPart = usage !== walk.root;
    const found = this.usageOf(walk, subject);
    if (found === null) return;
    const usageState = this.memo.usages.get(subject);
    const isKept = usageState !== null && usageState.kind === UsageStateKind.Known;
    if (isPart && !isKept) return;
    const ownStores = FACTS_STORED | FACTS_OBJECT_LITERAL_STORED | FACTS_UINT32_STORED;
    const isStored = usage.facts & ownStores;
    const ownArms: Pinned<Arms> | null = (found.it.value.facts & FACTS_STORED) === FACTS_STORED ? usage.arms.clone() : null;
    usage.merge(walk, found.it.value);
    if (ownArms !== null) usage.arms.become(ownArms);
    usage.facts = (usage.facts & (~ownStores & 0xffff)) | isStored;
  }

  callsItsObject(this: Pinned<Queries>, access: ExprId): boolean {
    "use inline";
    const named = this.inputs.namedValues.findNamedValue(this.file, access);
    if (named !== null && named.kind === NamedValueKind.PrototypeOperation && named.value.kind === PrototypeOperationKind.CallFunction)
      return true;
    return false;
  }

  addEvidence(this: Pinned<Queries>, walk: Pinned<Walk>, value: ExprId, usage: Pinned<Usage>): void {
    if (isStackLow(this.c) || !walk.looksAtUsesOf(usage)) return;
    const checked = this.typeForEvidence(value);
    if (checked === null) return;
    if (!isAny(this.c, checked)) {
      const saysNothing = this.saysNothingOfWhatIsHanded(checked);
      if (!saysNothing || this.isNullOrUndefinedAlone(checked)) this.addArm(usage, checked);
      if (checked !== TYPE_ID_NEVER && !saysNothing) return;
    }
    const use = findUse(queriesHir(this), queriesBound(this), value);
    switch (use.kind) {
      case UseKind.Nothing:
        return;
      case UseKind.PassedOn: {
        const outer = use.value;
        if (walk.passedOn.isFollowedAnew(outer, usage)) {
          this.addEvidence(walk, outer, usage);
          return;
        }
        return;
      }
      case UseKind.Initializes: {
        const pattern = use.value;
        this.addUsesOfPattern(walk, pattern, usage);
        return;
      }
      case UseKind.Destructured: {
        const pattern = use.value;
        this.addMembersOfAssignmentPattern(pattern, usage);
        return;
      }
      case UseKind.Member: {
        const { access, name, isOptional } = use;
        usage.facts |= requiredIf(!isOptional);
        const callsItsObject = this.callsItsObject(access);
        if (callsItsObject) {
          usage.facts |= FACTS_FUNCTION;
          return;
        }
        if (!callsItsObject && walk.isOutOfBudget()) return;
        this.addEvidenceOfPart(walk, access, usage, { kind: StepToPartKind.Member, value: name });
        this.addUsesOfElementsInCallbacks(walk, access, name, usage);
        return;
      }
      case UseKind.Keyed: {
        const { access, key, isOptional } = use;
        usage.facts |= requiredIf(!isOptional);
        this.addKeyedAccess(walk, access, key, usage);
        return;
      }
      case UseKind.Key: {
        const x = this.isList(use.object) || this.findsWhatIsReadByNumber(value);
        usage.facts |= x ? FACTS_NUMBER_AT_EVERY_VALUE | FACTS_INT32 : FACTS_KEY;
        return;
      }
      case UseKind.Called: {
        const isOptional = use.isOptional;
        usage.facts |= FACTS_FUNCTION;
        usage.facts |= requiredIf(!isOptional);
        return;
      }
      case UseKind.Argument:
        this.addUsesOfArgument(walk, use.call, use.index, usage);
        return;
      case UseKind.Iterated: {
        const pattern = use.value;
        usage.facts |= FACTS_REQUIRED;
        const elements = usage.elementsMut();
        if (pattern !== null) {
          this.addUsesOfPattern(walk, pattern, elements);
          return;
        }
        return;
      }
      case UseKind.Object: {
        const isRequired = use.isRequired;
        usage.facts |= FACTS_OBJECT;
        usage.facts |= requiredIf(isRequired);
        return;
      }
      case UseKind.Number: {
        if (this.isCombinedIntoWhatIsNoNumber(value)) return;
        const other = this.numberFactOfOperand(value);
        usage.facts |= other;
        return;
      }
      case UseKind.Int32: {
        if (this.isCombinedIntoWhatIsNoNumber(value)) return;
        const other = this.numberFactOfOperand(value);
        usage.facts |= other;
        const given = this.findProductGivenTo(value);
        if (!given.isGiven && !isTruncatedElement(queriesHir(this), queriesBound(this), value)) usage.facts |= FACTS_INT32;
        if (given.ranOutOfTerms) {
          noteWalkEndedBy(this, QueryLimit.TermsReadForProduct);
          return;
        }
        return;
      }
      case UseKind.Updated:
        usage.facts = usage.facts | (FACTS_NUMBER_AT_EVERY_VALUE | FACTS_STORED);
        this.addUseOfUpdate(value, usage);
        return;
      case UseKind.AddedTo:
        this.addAddition(use.value, usage);
        return;
      case UseKind.ComparedWith:
        this.addComparison(use.value, usage);
        return;
      case UseKind.Stored: {
        const op = use.op !== 255 ? (use.op as BinOp) : null;
        this.addStore(op, use.value, usage);
        return;
      }
    }
  }

  addUsesOfElementsInCallbacks(this: Pinned<Queries>, walk: Pinned<Walk>, access: ExprId, method: SemaAtom, usage: Pinned<Usage>): void {
    const hir = queriesHir(this);
    const bound = queriesBound(this);
    const parentOfExpr = bound.parentOfExpr(access);
    if (parentOfExpr.kind !== ParentKind.Expr) return;
    const call = parentOfExpr.value;
    const call2 = exprIdSome(call);
    if (call2 === null) return;
    const kind = hir.exprs[call2].kind;
    if (kind.kind !== ExprKindTag.Call) return;
    const site = kind.value;
    if (hir.calls[site].callee !== access) return;
    const [from, to]: [usize, usize] = hir.calls[site].args.range();
    const given = to - from;
    const range = hir.calls[site].args.range();
    const ids = hir.ids;
    const [rangeFrom, rangeTo] = range;
    const count = rangeTo - rangeFrom;
    for (let index = 0; index < count; index++) {
      const argument = exprIdFrom(ids[rangeFrom + index]);
      const kind = hir.exprs[argument].kind;
      if (kind.kind !== ExprKindTag.Fn) {
        if (kind.kind === ExprKindTag.Spread) break;
        continue;
      }
      const callback = kind.value;
      const takingElements = this.findParametersTakingElements(method, index, given);
      const self = hir.fns[callback].params;
      const fromStart = self.start;
      const end = (self.start + self.len) >>> 0;
      const count2 = end - fromStart;
      const count3 = Math.min(count2, 8);
      for (let i = 0; i < count3; i++) {
        const parameter = paramIdFrom(fromStart + i);
        if ((takingElements & ((1 << i) & 255)) === 0) continue;
        const checked = this.checkedBindingType(hir.params[parameter].pat);
        if (!!(checked instanceof ThrownGaveUp)) continue;
        const parameterSubject = this.findParameterSubject(this.file, parameter, checked);
        if (parameterSubject === null) continue;
        const found = pinned(Usage.default2());
        this.addUsesOfSubject(walk, parameterSubject, found);
        if ((found.facts & FACTS_NUMBER_AT_EVERY_VALUE) !== FACTS_NUMBER_AT_EVERY_VALUE)
          found.facts &= ~(FACTS_NUMBER | FACTS_INT32) & 0xffff;
        const says = this.typeOfUsage(found);
        if (this.isNumberType(says) || this.isStringType(says)) usage.elementsMut().merge(walk, found);
      }
    }
  }

  /** The parameters of the callback that take elements in every overload that fits the number of arguments. */
  findParametersTakingElements(this: Pinned<Queries>, method: SemaAtom, index: usize, given: usize): u8 {
    const known = this.memo.parametersTakingElements.lookUp([method, index, given]);
    if (known !== undefined) {
      return known;
    }
    const ty = arrayOf(this.c, TYPE_ID_NEVER);
    let takingElements: u8 | null = null;
    const method2 = typeOfProperty(this.c, ty, method);
    const signatures = method2 !== null ? shapeSignatures(this.c, method2, false) : listDefault<SigId>();
    for (const signature of listDeref<SigId>(signatures)) {
      const parameters = sigParams(this.c, signature);
      const callback = findParameter(listDeref(parameters), index);
      if (callback === null) continue;
      const sigParams2 = listDeref<SigParam>(parameters);
      const required = lastPositionFrom(0, sigParams2.length, i => {
        const it = sigParams2[i];
        return !it.optional && !it.rest;
      });
      if (required !== null && required >= given) continue;
      let takingHere: u8 = 0;
      const ty = callback.ty;
      const rest = withoutNullish(this, callback.ty);
      const callback2 = rest instanceof ThrownGaveUp ? ty : rest;
      for (const signature of listDeref<SigId>(shapeSignatures(this.c, callback2, false))) {
        const parameters = sigParams(this.c, signature);
        const sigParams2 = listDeref<SigParam>(parameters);
        const count = Math.min(sigParams2.length, 8);
        for (let i = 0; i < count; i++) {
          const parameter = sigParams2[i];
          if (parameter.ty === TYPE_ID_NEVER && !parameter.rest) takingHere |= (1 << i) & 255;
        }
      }
      if (takingElements === null) takingElements = takingHere;
      takingElements &= takingHere;
    }
    const takingElements2 = takingElements ?? 0;
    this.memo.parametersTakingElements.insert([method, index, given], takingElements2);
    return takingElements2;
  }

  /** `changed |= flag` where `changed` is a boolean, `whole *= factor` where `whole` is a big integer. */
  isCombinedIntoWhatIsNoNumber(this: Pinned<Queries>, value: ExprId): boolean {
    const parentOfExpr = queriesBound(this).parentOfExpr(value);
    if (parentOfExpr.kind !== ParentKind.Expr) return false;
    const parent = parentOfExpr.value;
    const exprId = exprIdSome(parent);
    const exprKind = exprId !== null ? queriesHir(this).exprs[exprId].kind : null;
    if (!(exprKind !== null && exprKind.kind === ExprKindTag.Assign && exprKind.op !== 255)) return false;
    const { target, value: stored } = exprKind;
    if (stored !== value) return false;
    const result = expressionType(this, target);
    const x =
      !(result instanceof ThrownGaveUp) &&
      holdsFor(result, ty => !isAny(this.c, ty) && !someType(this.c, ty, (c, part) => isNumberLike(c, part)));
    return x;
  }

  findProductGivenTo(this: Pinned<Queries>, reference: ExprId): GivenProduct {
    const hir = queriesHir(this);
    const bound = queriesBound(this);
    const kind = hir.exprs[reference].kind;
    const binding = bound.binding(reference);
    if (!(kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol)) return new GivenProduct(false, false);
    const symbol = binding.value;
    const known = this.memo.symbolsGivenProducts.lookUp(symbol);
    if (known !== undefined) {
      return known;
    }
    const read = pinned(new TermsRead(queriesLimit(this, QueryLimit.TermsReadForProduct), false));
    const given = new GivenProduct(isGivenProduct(hir, bound, symbol, read), read.ranOut);
    this.memo.symbolsGivenProducts.insert(symbol, given);
    return given;
  }

  numberFactOfOperand(this: Pinned<Queries>, operand: ExprId): Facts {
    "use inline";
    const hir = queriesHir(this);
    const bound = queriesBound(this);
    const answers = this.memo.evaluatedForSomeValuesOnly;
    if (isEvaluatedForSomeValuesOnly(hir, bound, operand, answers)) return FACTS_NUMBER;
    return FACTS_NUMBER_AT_EVERY_VALUE;
  }

  addArm(this: Pinned<Queries>, usage: Pinned<Usage>, ty: TypeId): void {
    const result = withoutNullish(this, ty);
    if (!(result instanceof ThrownGaveUp)) {
      const typesTypeId = arrayElement(this.c, result);
      const holdsNothing = typesTypeId !== null && typeIdIsNever(typesTypeId);
      const ty2 = holdsNothing ? arrayOf(this.c, TYPE_ID_ANY) : result;
      const saysNothing =
        isAny(this.c, ty2) || ty2 === TYPE_ID_UNKNOWN || typeIdIsNever(ty2) || (ty2 !== TYPE_ID_OBJECT && isEmptyObjectType(this.c, ty2));
      if (!saysNothing) usage.addArm(ty2);
    }
  }

  isNumberType(this: Pinned<Queries>, ty: TypeId): boolean {
    "use inline";
    return everyType(this.c, ty, (c, part) => isNumberLike(c, part));
  }

  isStringType(this: Pinned<Queries>, ty: TypeId): boolean {
    "use inline";
    return everyType(this.c, ty, (c, part) => isStringLike(c, part));
  }

  findsWhatIsReadByNumber(this: Pinned<Queries>, key: ExprId): boolean {
    const hir = queriesHir(this);
    const bound = queriesBound(this);
    const parentOfExpr = bound.parentOfExpr(key);
    if (parentOfExpr.kind !== ParentKind.Expr) return false;
    const access = parentOfExpr.value;
    const access2 = exprIdSome(access);
    if (access2 === null) return false;
    const use = findUse(hir, bound, access2);
    if (use.kind !== UseKind.Keyed) return false;
    const inner = use.key;
    const inner2 = this.typeForEvidence(inner);
    return inner2 !== null && this.isNumberType(inner2);
  }

  isList(this: Pinned<Queries>, object: ExprId): boolean {
    const ty = expressionType(this, object);
    if (!!(ty instanceof ThrownGaveUp)) return false;
    return everyType(this.c, ty, (c, part) => isArrayOrTuple(c, part) || isStringLike(c, part));
  }

  addUseOfUpdate(this: Pinned<Queries>, updated: ExprId, usage: Pinned<Usage>): void {
    const hir = queriesHir(this);
    const bound = queriesBound(this);
    const parentOfExpr = bound.parentOfExpr(updated);
    if (parentOfExpr.kind !== ParentKind.Expr) return;
    const update = parentOfExpr.value;
    const update2 = exprIdSome(update);
    if (update2 === null) return;
    const use = findUse(hir, bound, update2);
    if (use.kind === UseKind.Key) {
      const isList = this.isList(use.object);
      usage.facts |= isList ? FACTS_INT32 : FACTS_KEY;
      return;
    }
    if (use.kind === UseKind.ComparedWith && isInt32Literal(hir, use.value)) usage.facts |= FACTS_INT32;
  }

  addAddition(this: Pinned<Queries>, other: ExprId, usage: Pinned<Usage>): void {
    const ty = expressionType(this, other);
    if (!(ty instanceof ThrownGaveUp) && this.isNumberType(ty)) usage.facts |= FACTS_NUMBER_AT_EVERY_VALUE;
  }

  addComparison(this: Pinned<Queries>, other: ExprId, usage: Pinned<Usage>): void {
    const ty = this.typeForEvidence(other);
    if (ty === null) return;
    if (this.isNumberType(ty)) {
      usage.facts |= FACTS_NUMBER_AT_EVERY_VALUE;
      return;
    }
    if (this.isStringType(ty)) usage.facts |= FACTS_STRING;
  }

  addStore(this: Pinned<Queries>, op: BinOp | null, value: ExprId, usage: Pinned<Usage>): void {
    usage.facts |= FACTS_STORED;
    if (op === null || (op !== null && (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish))) {
      if (queriesHir(this).exprs[value].kind.kind === ExprKindTag.Object) usage.facts |= FACTS_OBJECT_LITERAL_STORED;
      const ty = expressionType(this, value);
      if (!(ty instanceof ThrownGaveUp)) {
        const ty2 = checkerWidened(this.c, ty);
        this.addArm(usage, ty2);
        return;
      }
      return;
    }
    if (op !== null && op === BinOp.Add) {
      this.addAddition(value, usage);
      return;
    }
    if (op !== null && (op === BinOp.Sub || op === BinOp.Mul || op === BinOp.Div || op === BinOp.Rem || op === BinOp.Pow)) {
      usage.facts |= FACTS_NUMBER_AT_EVERY_VALUE;
      return;
    }
    if (op !== null && op === BinOp.UShr) {
      usage.facts |= FACTS_NUMBER_AT_EVERY_VALUE | FACTS_UINT32_STORED;
      return;
    }
    if (op !== null && (op === BinOp.Shl || op === BinOp.Shr || op === BinOp.BitAnd || op === BinOp.BitOr || op === BinOp.BitXor)) {
      usage.facts |= FACTS_NUMBER_AT_EVERY_VALUE | FACTS_INT32;
    }
  }

  addEvidenceOfPart(this: Pinned<Queries>, walk: Pinned<Walk>, access: ExprId, usage: Pinned<Usage>, step: StepToPart): void {
    const number = walk.passedOn.numberOfPart(usage, step);
    const around = walk.passedOn.partEntered;
    const walkAround = walk.passedOn.numberOfPartEntered;
    const part = step.kind === StepToPartKind.Member ? usage.memberMut(step.value) : usage.elementsMut();
    walk.passedOn.partEntered = number !== null ? part : null;
    walk.passedOn.numberOfPartEntered = number ?? 0;
    this.addEvidence(walk, access, part);
    walk.passedOn.partEntered = around;
    walk.passedOn.numberOfPartEntered = walkAround;
  }

  addKeyedAccess(this: Pinned<Queries>, walk: Pinned<Walk>, access: ExprId, key: ExprId, usage: Pinned<Usage>): void {
    const keyType = this.typeForEvidence(key);
    if (keyType === null) return;
    const isIndex = this.isNumberType(keyType) || (isAny(this.c, keyType) && this.isUsedAsNumber(walk, key));
    if (isIndex) {
      this.addEvidenceOfPart(walk, access, usage, { kind: StepToPartKind.Elements });
      return;
    }
    const name = propertyNameOfType(this.c, keyType);
    if (name !== null) {
      if (!walk.isOutOfBudget()) {
        this.addEvidenceOfPart(walk, access, usage, { kind: StepToPartKind.Member, value: name });
        return;
      }
      return;
    }
    usage.facts |= FACTS_OBJECT;
  }

  isUsedAsNumber(this: Pinned<Queries>, walk: Pinned<Walk>, expression: ExprId): boolean {
    const subject = this.findReferencedSubject(expression);
    if (subject === null) return false;
    return this.usageOf(walk, subject)?.it.value.isNumber() === true;
  }

  addUsesOfPattern(this: Pinned<Queries>, walk: Pinned<Walk>, pattern: PatId, usage: Pinned<Usage>): void {
    if (isStackLow(this.c) || !walk.looksAtUsesOf(usage)) return;
    const hir = queriesHir(this);
    const kind = hir.pats[pattern].kind;
    switch (kind.kind) {
      case PatKindTag.Missing:
        return;
      case PatKindTag.Ident:
        this.addUsesOfName(walk, pattern, usage);
        return;
      case PatKindTag.Object: {
        const properties = kind.value;
        usage.facts |= FACTS_REQUIRED;
        const from = properties.start;
        const end = (properties.start + properties.len) >>> 0;
        for (let i = from; i < end; i++) {
          const property = patPropIdFrom(i);
          if (!!hir.patProps[property].isRest) continue;
          const bindingKey = fileInRuntimeBindingKey(hir, property);
          switch (bindingKey.kind) {
            case PropKeyKind.Name: {
              const name = bindingKey.value;
              const member = usage.memberMut(name);
              this.addUsesOfPattern(walk, hir.patProps[property].value, member);
              break;
            }
            case PropKeyKind.Computed:
              usage.facts |= FACTS_OBJECT;
              break;
            case PropKeyKind.None:
            case PropKeyKind.Private:
              break;
          }
        }
        return;
      }
      case PatKindTag.Array: {
        const elements = kind.value;
        usage.facts |= FACTS_REQUIRED;
        const contents = usage.elementsMut();
        const from = elements.start;
        const end = (elements.start + elements.len) >>> 0;
        for (let i = from; i < end; i++) {
          const element = patElemIdFrom(i);
          if (!!hir.patElems[element].isRest) continue;
          this.addUsesOfPattern(walk, hir.patElems[element].pat, contents);
        }
        return;
      }
    }
    unreachable();
  }

  addUsesOfName(this: Pinned<Queries>, walk: Pinned<Walk>, name: PatId, usage: Pinned<Usage>): void {
    const checked = this.checkedBindingType(name);
    if (!!(checked instanceof ThrownGaveUp)) return;
    if (!isAny(this.c, checked)) {
      this.addArm(usage, checked);
      return;
    }
    const bound = queriesBound(this);
    const symbol = findInitializedSymbol(bound, name);
    if (symbol === null) return;
    if (bound.storesTo(symbol).length === 0 && bound.symbol(symbol).decls.length === 1) {
      this.addUsesOfSubject(walk, { kind: SubjectKind.Binding, value: symbol }, usage);
    }
  }

  checkedBindingType(this: Pinned<Queries>, pattern: PatId): TypeId | ThrownGaveUp {
    const result = ask<TypeId | ThrownGaveUp>(this, queries => {
      const ty = typeOfPat(queries.c, queries.file, pattern);
      const result2 = resolved(queries, ty);
      if (result2 instanceof ThrownGaveUp) return result2;
      return result2;
    });
    if (result instanceof ThrownGaveUp) return result;
    return result;
  }

  addMembersOfAssignmentPattern(this: Pinned<Queries>, pattern: ExprId, usage: Pinned<Usage>): void {
    const hir = queriesHir(this);
    const kind = hir.exprs[pattern].kind;
    if (kind.kind !== ExprKindTag.Object) return;
    const properties = kind.value;
    usage.facts |= FACTS_REQUIRED;
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    for (let i = from; i < end; i++) {
      const property = propIdFrom(i);
      const propertyKey = fileInRuntimePropertyKey(hir, property);
      switch (propertyKey.kind) {
        case PropKeyKind.Name: {
          const name = propertyKey.value;
          usage.memberMut(name);
          break;
        }
        case PropKeyKind.Computed:
          usage.facts |= FACTS_OBJECT;
          break;
        case PropKeyKind.None:
        case PropKeyKind.Private:
          break;
      }
    }
  }

  addUsesOfArgument(this: Pinned<Queries>, walk: Pinned<Walk>, call: ExprId, index: usize, usage: Pinned<Usage>): void {
    const indirect = this.findCallWithReceiver(call);
    if (indirect !== null && index === 0) {
      this.addUsesOfReceiver(walk, indirect.signature, usage);
      return;
    }
    if (indirect !== null && indirect.takesArgumentList) return;
    let signature: u32;
    let index2: usize;
    if (indirect !== null) {
      signature = indirect.signature;
      index2 = index - 1;
    } else {
      const target = resolvedCall(this, call);
      if (!(target instanceof ThrownGaveUp) && target !== null) {
        signature = target.signature;
        index2 = index;
      } else {
        return;
      }
    }
    if (index2 === 0 && this.isLoopHelper(signature)) {
      usage.facts |= FACTS_REQUIRED;
      usage.elementsMut();
      return;
    }
    const parameters = sigParams(this.c, signature);
    const parameter = findParameter(listDeref(parameters), index2);
    if (parameter === null) return;
    const declaration = parameter.declaration;
    const subject = declaration !== null ? this.findParameterSubject(declaration[0], declaration[1], parameter.ty) : null;
    if (subject === null) {
      this.addArm(usage, parameter.ty);
      return;
    }
    const numberFacts = FACTS_NUMBER | FACTS_INT32;
    const knownHere = usage.facts & numberFacts;
    this.addUsesOfSubject(walk, subject, usage);
    if ((usage.facts & FACTS_NUMBER_AT_EVERY_VALUE) !== FACTS_NUMBER_AT_EVERY_VALUE) {
      usage.facts = (usage.facts & (~numberFacts & 0xffff)) | knownHere;
    }
  }

  /** `var t = "undefined" != typeof Symbol && r[Symbol.iterator] || r["@@iterator"];`, where `r` is the first parameter */
  isLoopHelper(this: Pinned<Queries>, signature: SigId): boolean {
    const decl = sigDecl(this.c, signature);
    if (decl === null) return false;
    const [file, function_] = decl;
    return this.readsIteratorFirst(checkerHir(this.c, file), function_) === true;
  }

  readsIteratorFirst(this: Pinned<Queries>, hir: Pinned<FileInInArena>, function_: FnId): boolean | null {
    const body = hir.fns[function_].body;
    if (body.kind !== FnBodyKind.Block) return null;
    const statements = body.value;
    const range = statements.range();
    const ids = hir.ids;
    const [rangeFrom, to] = range;
    if (rangeFrom >= to) return null;
    const kind = hir.stmts[stmtIdFrom(ids[rangeFrom])].kind;
    if (kind.kind !== StmtKindTag.Var) return null;
    const declarations = kind.value;
    const fromStart = declarations.start;
    const end = (declarations.start + declarations.len) >>> 0;
    if (fromStart >= end) return null;
    const initializer = exprIdSome(hir.varDecls[varDeclIdFrom(fromStart)].init);
    if (initializer === null) return null;
    const kind2 = hir.exprs[initializer].kind;
    if (!(kind2.kind === ExprKindTag.Binary && kind2.op === BinOp.Or)) return null;
    const left = kind2.left;
    const kind3 = hir.exprs[left].kind;
    if (!(kind3.kind === ExprKindTag.Binary && kind3.op === BinOp.And)) return null;
    const read = kind3.right;
    const exprId = fileInMemberKey(hir, read);
    if (exprId === null) return null;
    if (exprId[1].kind !== MemberKeyKind.Computed) return null;
    const list = exprId[0];
    const key = getValueOfMemberKey(exprId[1]);
    const memberKey2 = fileInMemberKey(hir, key);
    if (memberKey2 === null) return null;
    if (memberKey2[1].kind !== MemberKeyKind.Name) return null;
    const holder = memberKey2[0];
    const name = getValueOfMemberKey(memberKey2[1]);
    const self2 = hir.fns[function_].params;
    const from2 = self2.start;
    const end2 = (self2.start + self2.len) >>> 0;
    if (from2 >= end2) return null;
    const parameter = hir.params[paramIdFrom(from2)].pat;
    const kind4 = hir.pats[parameter].kind;
    const kind5 = hir.exprs[list].kind;
    const kind6 = hir.exprs[holder].kind;
    if (!(kind4.kind === PatKindTag.Ident && kind5.kind === ExprKindTag.Ident && kind6.kind === ExprKindTag.Ident)) return null;
    const parameter2 = kind4.value;
    const list2 = kind5.value;
    const holder2 = kind6.value;
    const isIterator = isText(atomBytes(this, holder2), "Symbol") && isText(atomBytes(this, name), "iterator");
    return list2 === parameter2 && isIterator;
  }

  addUsesOfReceiver(this: Pinned<Queries>, walk: Pinned<Walk>, signature: SigId, usage: Pinned<Usage>): void {
    const declaration = sigDecl(this.c, signature);
    const subject = declaration !== null ? this.findThisSubject(declaration[0], declaration[1]) : null;
    if (subject !== null) this.addUsesOfSubject(walk, subject, usage);
  }

  findCallWithReceiver(this: Pinned<Queries>, call: ExprId): CallWithReceiver | null {
    const hir = queriesHir(this);
    const kind = hir.exprs[call].kind;
    if (kind.kind !== ExprKindTag.Call) return null;
    const site = kind.value;
    const key = fileInMemberKey(hir, hir.calls[site].callee);
    if (key === null) return null;
    if (key[1].kind !== MemberKeyKind.Name) return null;
    const function_ = key[0];
    const name = getValueOfMemberKey(key[1]);
    const expressionType2 = expressionType(this, function_);
    const functionType = expressionType2 instanceof ThrownGaveUp ? null : expressionType2;
    if (functionType === null) return null;
    const all = listDeref<SigId>(shapeSignatures(this.c, functionType, false));
    if (all.length !== 1) return null;
    const signature = all[0];
    const propertyOfType = getPropertyOfType(this.c, functionType, name);
    if (propertyOfType === null) return null;
    const method = propertyOfType[0];
    const forms: [[SemaAtom, boolean], [SemaAtom, boolean]] = [
      [atomCall, false],
      [apply, true],
    ];
    let found: [u32, boolean] | null = null;
    for (const item of [forms[0], forms[1]] as const) {
      const form = item[0];
      if (this.isFunctionMethod(method, form)) {
        found = item;
        break;
      }
    }
    if (found === null) return null;
    const takesArgumentList = found[1];
    return new CallWithReceiver(signature, takesArgumentList);
  }

  isFunctionMethod(this: Pinned<Queries>, method: Pinned<Prop>, name: SemaAtom): boolean {
    const all: Lasting<u32[]> = [CallableFunction, KNOWN_Function];
    return all.some(x => {
      const functions = globalRef(this.c, x, []);
      const declared = getPropertyOfType(this.c, functions, name);
      return declared !== null && equalsPropSource(declared[0].source, method.source);
    });
  }

  typeOfUsage(this: Pinned<Queries>, usage: Pinned<Usage>): TypeId {
    if (isStackLow(this.c)) return TYPE_ID_ANY;
    const parts = pinned(vecCopied(usage.arms.list.all(), 64));
    this.dropArmsThatOthersHaveGrownFrom(parts);
    if ((usage.facts & FACTS_NUMBER) === FACTS_NUMBER) parts.push(this.numberType(usage.facts));
    if ((usage.facts & FACTS_STRING) === FACTS_STRING) parts.push(TYPE_ID_STRING);
    if ((usage.facts & FACTS_FUNCTION) === FACTS_FUNCTION) parts.push(globalRef(this.c, KNOWN_Function, []));
    else if ((usage.facts & FACTS_INCOMPLETE) !== FACTS_INCOMPLETE) this.addObjectParts(usage, parts);
    if (parts.length === 0) return TYPE_ID_ANY;
    if (parts.length === 1) {
      const only = parts.room[0];
      return only;
    }
    return checkerUnion(this.c, parts.all());
  }

  dropArmsThatOthersHaveGrownFrom(this: Pinned<Queries>, arms: Pinned<Vec<TypeId>>): void {
    if (arms.length <= ARMS_FEW) return;
    const grownFrom = pinned(HashSet.default2<TypeId, typeof OfTypesTypeId>(OfTypesTypeId));
    for (const arm of arms.all()) {
      let union: TypeId = arm;
      for (;;) {
        const growth = growthOf(this.c, union);
        if (growth === null) break;
        if (hasNamedUnions(this.c, growth.from)) break;
        if (!grownFrom.insert(growth.from)) break;
        union = growth.from;
      }
    }
    let kept = 0;
    for (let i = 0; i < arms.length; i++) {
      if (!grownFrom.has(arms.room[i])) swap(arms.room, kept++, i);
    }
    arms.length = kept;
  }

  typeOfPart(this: Pinned<Queries>, part: Pinned<Rc<Pinned<Usage>, Pinned<Usage>>>): TypeId {
    if (membersIsEmpty(part.it.value.members) && part.it.value.elements === null) return this.typeOfUsage(part.it.value);
    const finish = this.memo.typesOfParts.lookUp(part.it.value);
    if (finish !== undefined) {
      const known = finish[1];
      return known;
    }
    const notKept = this.countAnswersNotKept();
    const notKept2 = this.c.timesCutShort;
    const ty = this.typeOfUsage(part.it.value);
    if (notKept === this.countAnswersNotKept() && notKept2 === this.c.timesCutShort) {
      const kept = Rc.another(part.it);
      this.memo.typesOfParts.insert(part.it.value, [kept, ty]);
    }
    return ty;
  }

  numberType(this: Pinned<Queries>, facts: Facts): TypeId {
    const int32 = this.c.p.aotSymbols.int32;
    if (int32 !== null && (facts & (FACTS_INT32 | FACTS_KEY)) !== 0 && (facts & FACTS_UINT32_STORED) !== FACTS_UINT32_STORED)
      return declaredType(this.c, int32);
    return TYPE_ID_NUMBER;
  }

  addObjectParts(this: Pinned<Queries>, usage: Pinned<Usage>, parts: Pinned<Vec<TypeId>>): void {
    const usageElements = usage.elements;
    const elements = usageElements !== null ? usageElements.it.value : null;
    if ((usage.facts & FACTS_OBJECT) === FACTS_OBJECT && elements === null) {
      parts.push(TYPE_ID_OBJECT);
      return;
    }
    const storesObject = (usage.facts & FACTS_OBJECT_LITERAL_STORED) !== 0;
    if (membersIsEmpty(usage.members) && (elements === null || storesObject)) return;
    const elements2 = usage.elements;
    const elementType = elements2 !== null ? this.typeOfPart(elements2) : TYPE_ID_ANY;
    const array = arrayOf(this.c, elementType);
    const canBeArray = !storesObject && this.hasEveryMemberBesideElements(array, usage);
    const canBeString =
      !storesObject &&
      !usage.hasStoredPart() &&
      (elementType === TYPE_ID_ANY || elementType === TYPE_ID_STRING) &&
      this.hasEveryMemberBesideElements(TYPE_ID_STRING, usage);
    const anyArray = arrayOf(this.c, TYPE_ID_ANY);
    if (canBeArray) {
      const all = parts.all();
      const at = positionFrom(0, all.length, i => all[i] === anyArray);
      if (at !== null) {
        parts.room[at] = array;
        if (canBeString && elements !== null && !parts.all().includes(TYPE_ID_STRING)) parts.push(TYPE_ID_STRING);
        return;
      }
    }
    const fitting = pinned(new Vec<u32>(64));
    const all: Lasting<[boolean, u32][]> = [
      [canBeArray, array],
      [canBeString, TYPE_ID_STRING],
    ];
    for (const [fits, candidate] of all) if (fits && elements !== null) fitting.push(candidate);
    const isDecided = parts.all().some(x => fitting.all().includes(x) || isArray(this.c, x));
    const function_ = globalRef(this.c, KNOWN_Function, []);
    const canBeFunction = membersAny(usage.members, memberIsCalled) && this.hasEveryMember(function_, usage.members);
    const canBeBuiltin = canBeArray || canBeString || canBeFunction;
    if (fitting.length === 0 && canBeBuiltin) {
      // `t = list; t.call(r)`: what is called off a list is no method of lists.
      const isFunctionAtTimes = canBeFunction && !canBeArray && !canBeString && parts.all().some(x => !isNullish(this.c, x));
      const knownParts = pinned(parts.clone());
      const all = knownParts.all();
      if (isFunctionAtTimes && !all.some(x => this.hasEveryMember(x, usage.members))) {
        parts.push(function_);
        return;
      }
      return;
    }
    if (fitting.length === 0) {
      const knownParts = pinned(parts.clone());
      if (!knownParts.all().some(x => this.hasEveryMember(x, usage.members))) {
        const instance = this.findClassWithEveryMember(usage.members);
        if (instance !== null) {
          parts.push(instance);
          return;
        }
        parts.push(this.objectTypeOf(usage.members));
        return;
      }
      return;
    }
    if (fitting.length === 1) {
      const only = fitting.room[0];
      parts.push(only);
      return;
    }
    if (isDecided) return;
    parts.add(fitting.all());
  }

  membersOfClasses(this: Pinned<Queries>): Pinned<Rc<Pinned<MembersOfClasses>, Pinned<MembersOfClasses>>> {
    const found = this.memo.membersOfClasses;
    if (found !== null) return Rc.another(found.it);
    const classes = Rc.of<Pinned<MembersOfClasses>, Pinned<MembersOfClasses>>(this.collectMembersOfClasses());
    this.memo.membersOfClasses = Rc.another(classes.it);
    return classes;
  }

  collectMembersOfClasses(this: Pinned<Queries>): MembersOfClasses {
    const file = this.file;
    const hir = queriesHir(this);
    const bound = queriesBound(this);
    const classes = pinned(MembersOfClasses.default());
    const properties = pinned(new Vec<[u32, ClassDeclaration]>());
    const end = hir.classes.length;
    for (let class_ = 0; class_ < end; class_++) {
      const declared: ClassDeclaration = { kind: ClassDeclarationKind.Class, value: new ClassRef(file, class_) };
      const self = hir.classes[class_].members;
      const from = self.start;
      const end2 = (self.start + self.len) >>> 0;
      for (let i = from; i < end2; i++) {
        const member = hir.members[memberIdFrom(i)];
        const key = member.key;
        if (key.kind !== PropKeyKind.Name) continue;
        const name = key.value;
        if ((member.flags & FLAGS_STATIC) !== 0) continue;
        switch (member.kind) {
          case MemberKind.Method:
            classes.addToPrototype(name, declared, true);
            break;
          case MemberKind.Getter:
          case MemberKind.Setter:
            classes.addToPrototype(name, declared, false);
            break;
          case MemberKind.Property:
            properties.push([name, declared]);
            break;
        }
      }
    }
    const storesIntoPrototypes: Lasting<BindingStore[]> = bound.runtime.isComputed() ? writtenStores(this.c, file).bindingStores : [];
    const constructorsOfMethods = pinned(HashMap.default2<FnId, Pinned<Vec<FnId>>, typeof OfFnId>(OfFnId));
    for (const store of storesIntoPrototypes) {
      const storeKind = store.kind;
      if (storeKind.kind !== BindingStoreKindTag.Prototype) continue;
      const kind = storeKind.value;
      const bindingInitializer = bound.bindingInitializer(hir, store.symbol);
      let function_: FnId;
      switch (bindingInitializer.kind) {
        case BindingInitializerKind.Function:
          function_ = bindingInitializer.value;
          break;
        case BindingInitializerKind.Expression: {
          const value = bindingInitializer.value;
          const kind = hir.exprs[value].kind;
          if (kind.kind === ExprKindTag.Fn) function_ = kind.value;
          else continue;
          break;
        }
        case BindingInitializerKind.Class: {
          const class_ = bindingInitializer.value;
          const declared: ClassDeclaration = { kind: ClassDeclarationKind.Class, value: new ClassRef(file, class_) };
          properties.push([store.name, declared]);
          continue;
        }
        default:
          continue;
      }
      if (bound.isStableBesideEvals(store.symbol)) {
        const declared: ClassDeclaration = {
          kind: ClassDeclarationKind.Function,
          value: new FunctionRef(file, function_),
        };
        const isMethod = kind === ObjectMemberKind.Method;
        classes.addToPrototype(store.name, declared, isMethod);
        const method = findStoredFunction(hir, bound, store.value);
        if (method !== null) {
          const constructors = constructorsOfMethods.getOrInsertWith(method, () => new Vec<u32>(64));
          if (!(constructors.length > 0 && constructors.room[constructors.length - 1] === function_)) constructors.push(function_);
        }
      }
    }
    if (classes.byName.rows.keys.length === 0) return classes.moved();
    const all = properties.all();
    for (const [name, class_] of all) classes.addToInstances(name, class_);
    for (const store of storeIndex(this, file).thisStores) {
      const owner = store.owner;
      switch (owner.kind) {
        case ThisOwnerKind.Instance: {
          const class_ = owner.value;
          const declared: ClassDeclaration = { kind: ClassDeclarationKind.Class, value: new ClassRef(file, class_) };
          classes.addToInstances(store.name, declared);
          break;
        }
        case ThisOwnerKind.Function: {
          const function_ = owner.value;
          const constructors = constructorsOfMethods.get(function_);
          const fnIds: Lasting<FnId[]> = constructors !== null ? constructors.all() : [function_];
          for (const function2 of fnIds) {
            const declared: ClassDeclaration = {
              kind: ClassDeclarationKind.Function,
              value: new FunctionRef(file, function2),
            };
            classes.addToInstances(store.name, declared);
          }
          break;
        }
        case ThisOwnerKind.Static:
          break;
      }
    }
    const classesWithMembers = classes.byName.rows.values.all();
    const iterator: Pinned<ValuesMut<SemaAtom, Pinned<ClassesWithMember>, ClassesWithMember>> = new ValuesMut<
      SemaAtom,
      Pinned<ClassesWithMember>,
      ClassesWithMember
    >(classesWithMembers);
    for (;;) {
      const left = iterator.inner;
      if (left.length > 0) iterator.inner = subarray(left, 1);
      if (left.length === 0) break;
      const listed = left[0];
      sortPart(listed.onPrototype.room, 0, listed.onPrototype.length, (x, y) => {
        const x2 = x[1];
        const x3 = y[1];
        return classDeclarationCmp(x[0], y[0]) || bitOf(x2) - bitOf(x3);
      });
      listed.onPrototype.dedup((x, y) => equalsClassDeclaration(x[0], y[0]));
      sortPart(listed.inInstances.room, 0, listed.inInstances.length, (x, y) => classDeclarationCmp(x, y));
      listed.inInstances.dedup((x, y) => equalsClassDeclaration(x, y));
    }
    return classes.moved();
  }

  isNameOfBuiltin(this: Pinned<Queries>, name: SemaAtom, listed: Pinned<ClassesWithMember>): boolean {
    const known = listed.isBuiltinName;
    if (known !== null) return known;
    const array = arrayOf(this.c, TYPE_ID_ANY);
    const types = pinned(vecOf<u32>([array, TYPE_ID_STRING, TYPE_ID_NUMBER]));
    const all: Lasting<u32[]> = [
      KNOWN_Object,
      KNOWN_Function,
      KNOWN_Map,
      KNOWN_Set,
      KNOWN_WeakMap,
      KNOWN_Promise,
      KNOWN_RegExp,
      KNOWN_Error,
    ];
    for (const name of all) types.push(globalRef(this.c, name, []));
    const isBuiltin = types.all().some(x => getPropertyOfType(this.c, x, name) !== null);
    listed.isBuiltinName = isBuiltin;
    return isBuiltin;
  }

  baseInFile(this: Pinned<Queries>, class_: ClassDeclaration): BaseClass {
    if (class_.kind !== ClassDeclarationKind.Class) return { kind: BaseClassKind.None };
    const { file, class_: class2 } = class_.value;
    const hir = queriesHir(this);
    const bound = queriesBound(this);
    const heritage = exprIdSome(hir.classes[class2].extends_);
    if (heritage === null) return { kind: BaseClassKind.None };
    if (hir.exprs[heritage].kind.kind !== ExprKindTag.Ident) return { kind: BaseClassKind.Elsewhere };
    const binding = bound.binding(heritage);
    if (binding.kind === BindingTag.Symbol) {
      const symbol = binding.value;
      const bindingInitializer = bound.bindingInitializer(hir, symbol);
      if (bindingInitializer.kind === BindingInitializerKind.Class) {
        const bindingInitializerClass = bindingInitializer.value;
        return {
          kind: BaseClassKind.InFile,
          value: { kind: ClassDeclarationKind.Class, value: new ClassRef(file, bindingInitializerClass) },
        };
      }
      if (bindingInitializer.kind === BindingInitializerKind.Expression) {
        const value = bindingInitializer.value;
        const kind = hir.exprs[value].kind;
        if (kind.kind === ExprKindTag.Class) {
          const class2 = kind.value;
          return { kind: BaseClassKind.InFile, value: { kind: ClassDeclarationKind.Class, value: new ClassRef(file, class2) } };
        }
        return { kind: BaseClassKind.Elsewhere };
      }
      return { kind: BaseClassKind.Elsewhere };
    }
    return { kind: BaseClassKind.Elsewhere };
  }

  extendsInFile(this: Pinned<Queries>, below: ClassDeclaration, above: ClassDeclaration): boolean {
    let current = below;
    const end = queriesHir(this).classes.length;
    for (let i = 0; i < end; i++) {
      const baseInFile = this.baseInFile(current);
      switch (baseInFile.kind) {
        case BaseClassKind.InFile: {
          const base = baseInFile.value;
          if (equalsClassDeclaration(base, above)) return true;
          const base2 = baseInFile.value;
          current = base2;
          break;
        }
        case BaseClassKind.None:
        case BaseClassKind.Elsewhere:
          return false;
      }
    }
    return false;
  }

  /** Whether the members that the file writes leave it open that the instances of a class have them all. */
  mayHaveEveryMember(this: Pinned<Queries>, classes: Pinned<MembersOfClasses>, class_: ClassDeclaration, members: Members): boolean {
    const chain = pinned(vecOf([class_]));
    let endsInFile: boolean;
    outer: for (;;) {
      const baseClass = this.baseInFile(chain.room[chain.length - 1]);
      switch (baseClass.kind) {
        case BaseClassKind.None:
          endsInFile = true;
          break outer;
        case BaseClassKind.InFile: {
          const above = baseClass.value;
          if (chain.length <= queriesHir(this).classes.length) {
            chain.push(above);
            break;
          }
          endsInFile = false;
          break outer;
        }
        case BaseClassKind.Elsewhere:
          endsInFile = false;
          break outer;
      }
    }
    const endsInFile2 = endsInFile;
    return !membersAny(members, member => {
      const listed = classes.byName.lookUp(member.name);
      const isDeclared = listed !== undefined && chain.all().some(x => listed.mayBeDeclaredBy(x, member));
      if (!(!isDeclared && endsInFile2)) return false;
      const object = globalRef(this.c, KNOWN_Object, []);
      return getPropertyOfType(this.c, object, member.name) === null;
    });
  }

  literalsByName(this: Pinned<Queries>, classes: Pinned<MembersOfClasses>): Pinned<HashMap<SemaAtom, Pinned<Vec<ExprId>>, typeof OfU32>> {
    if (classes.literals === null) {
      const hir = queriesHir(this);
      const bound = queriesBound(this);
      const literals = pinned(HashMap.default2<SemaAtom, Pinned<Vec<ExprId>>, typeof OfU32>(OfU32));
      const end = hir.props.length;
      for (let property = 0; property < end; property++) {
        const literal = bound.propOwner[property];
        if (exprIdIsSome(literal) && hir.exprs[literal].kind.kind === ExprKindTag.Object) {
          const key = hir.props[property].key;
          if (key.kind === PropKeyKind.Name) {
            const name = key.value;
            const listed = classes.byName.lookUp(name);
            if (listed !== undefined) {
              if (listed.onPrototype.length !== 0) {
                const exprIds = literals.getOrInsertWith(name, () => new Vec<u32>());
                exprIds.push(literal);
              }
            }
          }
        }
      }
      classes.literals = literals;
    }
    return classes.literals;
  }

  /** The one class of the file whose instances answer every name, some of them by their prototype. A literal under all the names leaves it open. */
  findClassWithEveryMember(this: Pinned<Queries>, members: Members): TypeId | null {
    if (!this.arePositionsOnlyExpected(this.file)) return null;
    const classes = this.membersOfClasses();
    if (classes.it.value.byName.rows.keys.length === 0) return null;
    let fewest: [SemaAtom, Pinned<ClassesWithMember>] | null = null as [u32, Pinned<ClassesWithMember>] | null;
    membersAny(members, member => {
      const listed = classes.it.value.byName.lookUp(member.name);
      if (listed !== undefined) {
        if (listed.onPrototype.length !== 0) {
          const atom = fewest;
          if ((atom === null || listed.count() < atom[1].count()) && !this.isNameOfBuiltin(member.name, listed))
            fewest = [member.name, listed];
        }
      }
      return false;
    });
    const atom = fewest;
    if (atom === null) return null;
    const [rarest, atomFewest] = atom;
    const candidates = pinned(new Vec<ClassDeclaration>(64));
    const all = atomFewest.onPrototype.all();
    const classDeclarations = atomFewest.inInstances.all();
    let tops: usize = 0;
    for (const [class_] of all) {
      if (!this.mayHaveEveryMember(classes.it.value, class_, members)) continue;
      candidates.push(class_);
      const baseInFile = this.baseInFile(class_);
      tops += bitOf(baseInFile.kind === BaseClassKind.None);
      if (tops > 1) return null;
    }
    for (const class_ of classDeclarations) {
      if (!(searchBy(atomFewest.onPrototype.all(), x => classDeclarationCmp(x[0], class_)) instanceof ThrownUsize)) continue;
      if (!this.mayHaveEveryMember(classes.it.value, class_, members)) continue;
      candidates.push(class_);
      const baseInFile = this.baseInFile(class_);
      tops += bitOf(baseInFile.kind === BaseClassKind.None);
      if (tops > 1) return null;
    }
    if (candidates.length === 0) return null;
    sortPart(candidates.room, 0, candidates.length, (x, y) => classDeclarationCmp(x, y));
    const hir = queriesHir(this);
    const self = this.literalsByName(classes.it.value);
    const literals = self.get(rarest);
    if (literals !== null) {
      const all = literals.all();
      let found: boolean = false;
      for (const item of all) {
        const kind = hir.exprs[item].kind;
        let holds: boolean;
        if (kind.kind === ExprKindTag.Object) {
          const properties = kind.value;
          holds = !membersAny(members, member => {
            const from = properties.start;
            const end = (properties.start + properties.len) >>> 0;
            const vec: Pinned<Vec<PropId>> = new Vec<u32>();
            vec.reserve(Math.max(end - from, 0));
            for (let i = from; i < end; i++) vec.push(propIdFrom(i));
            let left = vec.all();
            let holds2: boolean = false;
            for (;;) {
              const left2 = left;
              if (left2.length === 0) break;
              left = subarray(left2, 1);
              const item = left2[0];
              if (equalsPropKey(hir.props[item].key, { kind: PropKeyKind.Name, value: member.name })) {
                holds2 = true;
                break;
              }
            }
            return !holds2;
          });
        } else {
          holds = false;
        }
        if (holds) {
          found = true;
          break;
        }
      }
      if (found) return null;
    }
    let topmost: [ClassDeclaration, TypeId] | null = null as [ClassDeclaration, u32] | null;
    for (const class_ of candidates.all()) {
      let instance: TypeId | null;
      if (class_.kind === ClassDeclarationKind.Class) {
        const { file, class_: class2 } = class_.value;
        const symbol = symbolIdSome(queriesBound(this).classSymbol[class2]);
        instance = symbol !== null ? declaredType(this.c, aotQueriesFiles(this).sym(file, symbol)) : null;
      } else {
        const { file, function_ } = class_.value;
        instance = instanceTypeOfFunction(this.c, file, function_);
      }
      if (instance === null) continue;
      if (!this.hasEveryMember(instance, members)) continue;
      const classDeclaration = topmost;
      if (classDeclaration === null) {
        topmost = [class_, instance];
      } else {
        if (classDeclaration !== null) {
          const [found, above] = classDeclaration;
          if (above === instance || this.extendsInFile(class_, found)) continue;
        }
        if (classDeclaration !== null && this.extendsInFile(classDeclaration[0], class_)) topmost = [class_, instance];
        else return null;
      }
    }
    if (topmost === null) return null;
    return topmost[1];
  }

  hasEveryMember(this: Pinned<Queries>, receiver: TypeId, members: Members): boolean {
    const holder = propertyHolderForEveryName(this.c, receiver);
    if (members.kind === MembersKind.Few) {
      const members2 = members.value;
      return members2.all().every(x => this.hasMember(receiver, holder, x, false));
    }
    const members2 = members.value;
    return this.hasAllOfMany(receiver, holder, members2.byName);
  }

  hasEveryMemberBesideElements(this: Pinned<Queries>, receiver: TypeId, usage: Pinned<Usage>): boolean {
    const members = usage.members;
    if (members.kind === MembersKind.Few) {
      const members2 = members.value;
      if (usage.elements !== null) {
        const holder = propertyHolderForEveryName(this.c, receiver);
        return members2.all().every(x => this.hasMember(receiver, holder, x, true));
      }
    }
    return this.hasEveryMember(receiver, members);
  }

  hasMember(
    this: Pinned<Queries>,
    receiver: TypeId,
    holder: PropertyHolder | null,
    member: Pinned<Member>,
    methodsMayBeRead: boolean,
  ): boolean {
    const found = holder !== null ? propertyOfHolder(this.c, holder, member.name, false) : getPropertyOfType(this.c, receiver, member.name);
    const propertyThatSomeLiteralsHave2 = found ?? propertyThatSomeLiteralsHave(this.c, receiver, member.name);
    if (propertyThatSomeLiteralsHave2 === null) return false;
    const isMethod = (propertyThatSomeLiteralsHave2[0].flags & PROP_FLAGS_METHOD) !== 0;
    return isMethod === memberIsCalled(member) || (isMethod && methodsMayBeRead);
  }

  hasAllOfMany(
    this: Pinned<Queries>,
    receiver: TypeId,
    holder: PropertyHolder | null,
    members: Pinned<Rc<MembersByName, Gc<Ref<MembersByName>>>>,
  ): boolean {
    const x = members.it.value.value;
    if (x.kind === MembersByNameKind.One) return this.hasMember(receiver, holder, x.member, false);
    const { withoutBit: withoutBit2, withBit: withBit2 } = x;
    const x2 = this.memo.membersFound.lookUp([receiver, members.it.value]);
    if (x2 !== undefined) {
      const known = x2[1];
      return known;
    }
    const notKept = this.countAnswersNotKept();
    const notKept2 = this.c.timesCutShort;
    const hasAll = this.hasAllOfMany(receiver, holder, withoutBit2) && this.hasAllOfMany(receiver, holder, withBit2);
    if (notKept === this.countAnswersNotKept() && notKept2 === this.c.timesCutShort) {
      const kept = Rc.another(members.it);
      this.memo.membersFound.insert([receiver, members.it.value], [kept, hasAll]);
    }
    return hasAll;
  }

  objectTypeOf(this: Pinned<Queries>, members: Members): TypeId {
    const props = pinned(roomy<Pinned<Prop>>(membersLen(members)));
    for (const member of membersInOrder(members).all()) {
      let flags: PropFlags = (member.usage.it.value.facts & FACTS_REQUIRED) !== 0 ? 0 : PROP_FLAGS_OPTIONAL;
      if (memberIsCalled(member)) flags = (flags | PROP_FLAGS_METHOD) >>> 0;
      props.push(
        new Prop(
          member.name,
          flags,
          { kind: PropSourceKind.Type, value: this.typeOfPart(member.usage) },
          MAPPER_ID_IDENTITY,
          /* nameType */ TYPE_ID_BLANK,
        ),
      );
    }
    const atoms = check_Atoms(this.c);
    const props2 = props.all();
    const props3 = pinned(new Vec<[u64, Pinned<Prop>]>());
    props3.reserve(props2.length);
    for (const item of props2) props3.push([firstBytesOf(atoms.bytes(item.name)), item]);
    sortPart(props3.room, 0, props3.length, (x, y) => {
      const order = orderOf(x[0], y[0]);
      return order !== 0 ? order : orderOfBytes(atoms.bytes(x[1].name), atoms.bytes(y[1].name));
    });
    const props4 = props3.all();
    const vec = pinned(new Vec<Pinned<Prop>>());
    vec.reserve(props4.length);
    for (const item of props4) vec.push(item[1]);
    const base = pinned(Shape.newIn());
    return synth(
      this.c,
      new Shape(
        base.symbolDeclaredAt,
        base.symbol,
        /* props */ vec.moved(),
        base.call.moved(),
        base.construct.moved(),
        base.index.moved(),
        base.literal,
        base.isRegular,
        base.containsWideningType,
        base.isJsLiteral,
        base.isObjectRestType,
        base.instantiationExpression,
        base.instantiationTarget,
        base.defaultOf,
        base.createdFrom,
        base.spreadRank,
        base.propertiesOf,
        base.singleSignatureArguments,
        base.hasNoInstantiableSymbol,
        base.patternAt,
        base.constructedBy,
        base.mapper,
      ),
    );
  }
}

export const enum TypeStateKind {
  Searched,
  Alone,
  Member,
  InProgress,
  InCycle,
  Assumed,
  Known,
  NotKept,
}
export type TypeState =
  | { readonly kind: TypeStateKind.Searched; readonly index: u32 }
  | { readonly kind: TypeStateKind.Alone }
  | { readonly kind: TypeStateKind.Member; readonly cycle: u32 }
  | { readonly kind: TypeStateKind.InProgress; readonly depth: u32; readonly assumed: TypeId | null }
  | { readonly kind: TypeStateKind.InCycle; readonly found: TypeId; readonly position: u32 }
  | { readonly kind: TypeStateKind.Assumed; readonly value: TypeId }
  | { readonly kind: TypeStateKind.Known; readonly value: TypeId }
  | { readonly kind: TypeStateKind.NotKept };

class SubjectSearched implements Value {
  constructor(
    public subject: Subject,
    public index: u32,
    public lowestIndex: u32,
    readonly asksFor: Inline<Pinned<Vec<Subject>>>,
    public next: usize,
  ) {}

  moved(): SubjectSearched {
    return new SubjectSearched(this.subject, this.index, this.lowestIndex, this.asksFor.moved(), this.next);
  }

  become(this: Pinned<SubjectSearched>, other: SubjectSearched): void {
    this.subject = other.subject;
    this.index = other.index;
    this.lowestIndex = other.lowestIndex;
    this.asksFor.become(other.asksFor);
    this.next = other.next;
  }
}

function typeStateWasComputed(self: TypeState): boolean {
  "use inline";
  return !(self.kind === TypeStateKind.Searched || self.kind === TypeStateKind.Alone || self.kind === TypeStateKind.Member);
}

class SubjectStack implements Value {
  constructor(
    public depth: usize,
    public outermostRevisited: usize | null,
  ) {}

  static default(): SubjectStack {
    return new SubjectStack(0, null);
  }

  enter(this: Pinned<SubjectStack>): EnteredSubject {
    "use inline";
    const { depth: x, outermostRevisited: old } = this;
    this.outermostRevisited = null;
    const entered = new EnteredSubject(x, old);
    this.depth++;
    return entered;
  }

  revisit(this: Pinned<SubjectStack>, depth: usize): void {
    "use inline";
    const outermostRevisited = this.outermostRevisited;
    const outermost = outermostRevisited !== null ? Math.min(outermostRevisited, depth) : depth;
    this.outermostRevisited = outermost;
  }

  leave(this: Pinned<SubjectStack>, entered: EnteredSubject): boolean {
    this.depth = entered.depth;
    const outermostRevisited = this.outermostRevisited;
    const outer = outermostRevisited !== null && outermostRevisited < entered.depth ? outermostRevisited : null;
    this.outermostRevisited = entered.revisitedEarlier;
    if (outer !== null) this.revisit(outer);
    return outer !== null;
  }
}

class EnteredSubject implements Value {
  constructor(
    readonly depth: usize,
    readonly revisitedEarlier: usize | null,
  ) {}
}

export class TypesInProgress implements Value {
  constructor(
    readonly subjects: Inline<Pinned<SubjectStack>>,
    public remainingTypes: u64,
    readonly inCycles: Inline<Pinned<Vec<Subject>>>,
    readonly firstInCycle: Inline<Pinned<Vec<usize>>>,
    readonly outOfReach: Inline<Pinned<Vec<Subject>>>,
    public isComputingAgain: boolean,
    public subjectsNotKept: u64,
    public nextUsageIndex: usize,
    readonly cycles: Inline<Pinned<Vec<Lasting<Subject[]> | null>>>,
  ) {}

  static default(): TypesInProgress {
    "use inline";
    return new TypesInProgress(
      SubjectStack.default(),
      /* remainingTypes */ 0n,
      /* inCycles */ new Vec<Subject>(),
      /* firstInCycle */ new Vec<usize>(),
      /* outOfReach */ new Vec<Subject>(),
      /* isComputingAgain */ false,
      /* subjectsNotKept */ 0n,
      /* nextUsageIndex */ 0,
      /* cycles */ new Vec<Lasting<Subject[]> | null>(),
    );
  }

  enter(this: Pinned<TypesInProgress>): EnteredSubject {
    this.firstInCycle.push(this.inCycles.length);
    return this.subjects.enter();
  }

  leave(this: Pinned<TypesInProgress>, entered: EnteredSubject): boolean {
    "use inline";
    if (this.firstInCycle.length > 0) this.firstInCycle.pop();
    return this.subjects.leave(entered);
  }

  revisitInCycle(this: Pinned<TypesInProgress>, position: u32): void {
    const enteredEarlier = partitionPoint(this.firstInCycle.room, 0, this.firstInCycle.length, given => given <= position);
    this.subjects.revisit(Math.max(enteredEarlier - 1, 0));
  }
}

export class ReferenceIndex implements Value {
  constructor(
    public toBindings: Lasting<[SymbolId, ExprId][]> | null,
    public toThis: Lasting<[FnId, ExprId][]> | null,
  ) {}

  static default(): ReferenceIndex {
    return new ReferenceIndex(null, null);
  }
}

function referencesTo<K extends number>(
  references: Lasting<[K, ExprId][]>,
  exprIds: K,
  lt: (self: K, other: K) => boolean,
): Lasting<[K, ExprId][]> {
  const start = partitionPoint(references, 0, references.length, reference => lt(reference[0], exprIds));
  const len = partitionPoint(references, start, references.length, reference => atomEq(reference[0], exprIds));
  return subarray(references, start, start + len);
}

function groupedBySymbol(references: Lasting<[SymbolId, ExprId][]>): Vec<[SymbolId, ExprId]> {
  let best: usize | null = null;
  let top: usize | null = null;
  for (const reference of references) {
    const item = reference[0] + 1;
    if (top === null || orderOf(item, top) >= 0) {
      best = item;
      top = item;
    }
  }
  const nextPlaces = pinned(vecOf(filled<u32>(best ?? 0, 0)));
  for (const [at] of references) nextPlaces.room[at] = (nextPlaces.room[at] + 1) >>> 0;
  let firstPlace: u32 = 0;
  const all = nextPlaces.all();
  for (let i = 0; i < all.length; i++) {
    const count = all[i];
    all[i] = firstPlace;
    firstPlace = (firstPlace + count) >>> 0;
  }
  const grouped = pinned(vecCopied<[u32, u32]>(references));
  for (const reference of references) {
    const at = reference[0];
    grouped.room[nextPlaces.room[at]] = reference;
    nextPlaces.room[at] = (nextPlaces.room[at] + 1) >>> 0;
  }
  return grouped.moved();
}

function firstBytesOf(name: Bytes): u64 {
  "use inline";
  const first = zeros(8);
  const count = Math.min(name.length, 8);
  first.set(cut(name, 0, count));
  return swapped64(load64(first, 0));
}

function requiredIf(isRequired: boolean): Facts {
  "use inline";
  if (isRequired) return FACTS_REQUIRED;
  return 0;
}

class Member implements Value {
  constructor(
    public name: SemaAtom,
    public usage: Pinned<Rc<Pinned<Usage>, Pinned<Usage>>>,
  ) {}

  moved(): Member {
    return new Member(this.name, this.usage);
  }

  become(this: Pinned<Member>, other: Member): void {
    this.name = other.name;
    this.usage = other.usage;
  }

  clone(this: Pinned<Member>): Member {
    return new Member(this.name, Rc.another(this.usage.it));
  }

  equals(this: Pinned<Member>, member: Pinned<Member>): boolean {
    const other = member.usage;
    return this.name === member.name && this.usage.it.value.equals(other.it.value);
  }
}

function memberIsCalled(self: Pinned<Member>): boolean {
  return (self.usage.it.value.facts & FACTS_FUNCTION) !== 0;
}

const enum MembersKind {
  Few,
  Many,
}
type Members =
  | { readonly kind: MembersKind.Few; readonly value: Pinned<Records<Member>> }
  | { readonly kind: MembersKind.Many; readonly value: Pinned<ManyMembers> };

class ManyMembers implements Value {
  constructor(
    public byName: Pinned<Rc<MembersByName, Gc<Ref<MembersByName>>>>,
    public order: Pinned<Rc<Pinned<OrderOfNames>, Pinned<OrderOfNames>>>,
  ) {}

  clone(this: Pinned<ManyMembers>): ManyMembers {
    return new ManyMembers(Rc.another(this.byName.it), Rc.another(this.order.it));
  }

  static of(few: Lasting<Member[]>): Pinned<ManyMembers> | null {
    if (few.length === 0) return null;
    const first = few[0];
    const rest = subarray(few, 1);
    const byName = membersByNameOne(first.clone());
    for (const item of rest) membersByNameInsert(byName, item.clone());
    const pieces = pinned(new Vec<PieceOfOrder>());
    pieces.reserve(few.length);
    for (const item of few) pieces.push({ kind: PieceOfOrderKind.Name, value: item.name });
    return new ManyMembers(byName, Rc.of<Pinned<OrderOfNames>, Pinned<OrderOfNames>>(new OrderOfNames(pieces.moved(), u64(pieces.length))));
  }

  push(this: Pinned<ManyMembers>, member: Pinned<Member>): void {
    "use inline";
    this.pushToOrder({ kind: PieceOfOrderKind.Name, value: member.name });
    membersByNameInsert(this.byName, member);
  }

  pushToOrder(this: Pinned<ManyMembers>, piece: PieceOfOrder): void {
    const order = this.order.it.isCloned ? null : this.order.it.value;
    if (order !== null) {
      order.push(piece);
      return;
    }
    const order2 = pinned(OrderOfNames.default());
    order2.push({ kind: PieceOfOrderKind.All, value: Rc.another(this.order.it) });
    order2.push(piece);
    this.order = Rc.of<Pinned<OrderOfNames>, Pinned<OrderOfNames>>(order2);
  }

  pushOrderOf(this: Pinned<ManyMembers>, others: Pinned<ManyMembers>): void {
    this.pushToOrder({ kind: PieceOfOrderKind.All, value: Rc.another(others.order.it) });
    if (this.order.it.value.weight > 4n * u64(membersByNameCount(this.byName.it.value.value)) + 16n) this.writeOutOrder();
  }

  namesInOrder(this: Pinned<ManyMembers>): Vec<SemaAtom> {
    const count = membersByNameCount(this.byName.it.value.value);
    const names = pinned(roomy<u32>(count));
    if (this.order.it.value.isListOfNames()) {
      for (const piece of this.order.it.value.pieces.all()) {
        const atom = piece.kind === PieceOfOrderKind.Name ? piece.value : null;
        if (atom === null) continue;
        names.push(atom);
      }
      return names.moved();
    }
    const namesMet = pinned(new HashSet<SemaAtom, typeof OfU32>(Places.new(), new Vec<u32>(), OfU32));
    const all = this.order.it.value.pieces.all();
    const open = pinned(vecOf([all]));
    while (names.length < count) {
      const last = open.length - 1;
      if (open.length === 0) break;
      const left = open.room[last];
      if (left.length > 0) open.room[last] = subarray(left, 1);
      const pieceOfOrder = left.length > 0 ? left[0] : null;
      if (pieceOfOrder === null) {
        if (open.length > 0) open.pop();
      } else if (pieceOfOrder !== null && pieceOfOrder.kind === PieceOfOrderKind.Name) {
        const name = pieceOfOrder.value;
        if (namesMet.insert(name)) names.push(name);
      } else {
        if (!(pieceOfOrder !== null && pieceOfOrder.kind === PieceOfOrderKind.All)) unreachable();
        const names = pieceOfOrder.value;
        open.push(names.it.value.pieces.all());
      }
    }
    return names.moved();
  }

  inOrder(this: Pinned<ManyMembers>): Vec<Pinned<Member>> {
    const names = pinned(this.namesInOrder());
    const all = names.all();
    const vec = pinned(new Vec<Pinned<Member>>());
    for (const item of all) {
      const member = membersByNameGet(this.byName.it.value.value, item);
      if (member === null) continue;
      vec.push(member);
    }
    return vec.moved();
  }

  writeOutOrder(this: Pinned<ManyMembers>): void {
    if (!this.order.it.value.isListOfNames()) {
      const pieces = mappedList<u32, PieceOfOrder>(this.namesInOrder().all(), item => ({
        kind: PieceOfOrderKind.Name,
        value: item,
      }));
      this.order = Rc.of<Pinned<OrderOfNames>, Pinned<OrderOfNames>>(new OrderOfNames(pieces.moved(), u64(pieces.length)));
    }
  }
}

class OrderOfNames implements Value {
  constructor(
    readonly pieces: Inline<Pinned<Vec<PieceOfOrder>>>,
    public weight: u64,
  ) {}

  static default(): OrderOfNames {
    return new OrderOfNames(new Vec<PieceOfOrder>(), 0n);
  }

  push(this: Pinned<OrderOfNames>, piece: PieceOfOrder): void {
    const weight = piece.kind === PieceOfOrderKind.Name ? 1n : saturatingAddU64(piece.value.it.value.weight, 1n);
    this.weight = saturatingAddU64(this.weight, weight);
    this.pieces.push(piece);
  }

  isListOfNames(this: Pinned<OrderOfNames>): boolean {
    return this.weight === u64(this.pieces.length);
  }

  hasThePiecesOf(this: Pinned<OrderOfNames>, other: Pinned<OrderOfNames>): boolean {
    if (this.weight !== other.weight) return false;
    const all = this.pieces.all();
    const pieceOfOrders = other.pieces.all();
    const open = pinned(vecOf<[Lasting<PieceOfOrder[]>, Lasting<PieceOfOrder[]>]>([[all, pieceOfOrders]]));
    for (;;) {
      const last = open.length - 1;
      if (open.length === 0) break;
      const left = open.room[last][0];
      if (left.length > 0) open.room[last] = [subarray(left, 1), open.room[last][1]];
      const pieceOfOrder = left.length > 0 ? left[0] : null;
      const openLeft = open.room[last][1];
      if (openLeft.length > 0) open.room[last] = [open.room[last][0], subarray(openLeft, 1)];
      const openLeftPieceOfOrder = openLeft.length > 0 ? openLeft[0] : null;
      if (pieceOfOrder === null && openLeftPieceOfOrder === null) {
        if (open.length > 0) open.pop();
      } else {
        if (
          pieceOfOrder !== null &&
          pieceOfOrder.kind === PieceOfOrderKind.Name &&
          openLeftPieceOfOrder !== null &&
          openLeftPieceOfOrder.kind === PieceOfOrderKind.Name
        ) {
          const name = pieceOfOrder.value;
          if (name === openLeftPieceOfOrder.value) continue;
        }
        if (
          pieceOfOrder !== null &&
          pieceOfOrder.kind === PieceOfOrderKind.All &&
          openLeftPieceOfOrder !== null &&
          openLeftPieceOfOrder.kind === PieceOfOrderKind.All
        ) {
          const names = pieceOfOrder.value;
          const found = openLeftPieceOfOrder.value;
          if (names.it === found.it) continue;
          if (names.it.value.weight !== found.it.value.weight) return false;
          open.push([names.it.value.pieces.all(), found.it.value.pieces.all()]);
        } else {
          return false;
        }
      }
    }
    return true;
  }
}

const enum PieceOfOrderKind {
  Name,
  All,
}
type PieceOfOrder =
  | { readonly kind: PieceOfOrderKind.Name; readonly value: SemaAtom }
  | { readonly kind: PieceOfOrderKind.All; readonly value: Pinned<Rc<Pinned<OrderOfNames>, Pinned<OrderOfNames>>> };

export const enum MembersByNameKind {
  One,
  Both,
}
export type MembersByName =
  | { readonly kind: MembersByNameKind.One; readonly member: Pinned<Member>; readonly nodes: u64 }
  | {
      readonly kind: MembersByNameKind.Both;
      readonly bit: u32;
      readonly prefix: u32;
      readonly withoutBit: Pinned<Rc<MembersByName, Gc<Ref<MembersByName>>>>;
      readonly withBit: Pinned<Rc<MembersByName, Gc<Ref<MembersByName>>>>;
      readonly count: u32;
      readonly nodes: u64;
    };

function bitsAbove(bit: u32, name: u32): u32 {
  "use inline";
  return (name & ~(bit | (bit - 1))) >>> 0;
}

function membersByNameOne(member: Pinned<Member>): Pinned<Rc<MembersByName, Gc<Ref<MembersByName>>>> {
  "use inline";
  const nodes: u64 = 0n;
  return Rc.of<MembersByName, Gc<Ref<MembersByName>>>(boxed({ kind: MembersByNameKind.One, member, nodes }));
}

function membersByNameBoth(
  given: [u32, u32],
  withoutBit: Pinned<Rc<MembersByName, Gc<Ref<MembersByName>>>>,
  withBit: Pinned<Rc<MembersByName, Gc<Ref<MembersByName>>>>,
): Pinned<Rc<MembersByName, Gc<Ref<MembersByName>>>> {
  const [bit, prefix] = given;
  return Rc.of<MembersByName, Gc<Ref<MembersByName>>>(
    boxed({
      kind: MembersByNameKind.Both,
      bit,
      prefix,
      withoutBit,
      withBit,
      count: (membersByNameCount(withoutBit.it.value.value) + membersByNameCount(withBit.it.value.value)) >>> 0,
      nodes: 0n,
    }),
  );
}

function membersByNameBeside(
  given: [u32, Pinned<Rc<MembersByName, Gc<Ref<MembersByName>>>>],
  given2: [u32, Pinned<Rc<MembersByName, Gc<Ref<MembersByName>>>>],
): Pinned<Rc<MembersByName, Gc<Ref<MembersByName>>>> {
  const [name, members] = given;
  const [otherName, others] = given2;
  const bit = 0x80000000 >>> Math.clz32((name ^ otherName) >>> 0);
  const place = bitsAbove(bit, name);
  if ((name & bit) === 0) return membersByNameBoth([bit, place], members, others);
  return membersByNameBoth([bit, place], others, members);
}

function membersByNameCount(self: MembersByName): u32 {
  "use inline";
  if (self.kind === MembersByNameKind.One) return 1;
  return self.count;
}

function membersByNamePlace(self: MembersByName): [u32, u32] {
  "use inline";
  if (self.kind === MembersByNameKind.One) return [0, self.member.name];
  return [self.bit, self.prefix];
}

function membersByNameCountNodes(self: MembersByName): u64 {
  if (self.nodes === 0n) {
    let x: u64;
    if (self.kind === MembersByNameKind.One) {
      x = self.member.usage.it.value.countNodes(0xffffffffffffffffn) ?? 0xffffffffffffffffn;
    } else {
      const { withoutBit, withBit } = self;
      x = saturatingAddU64(membersByNameCountNodes(withoutBit.it.value.value), membersByNameCountNodes(withBit.it.value.value));
    }
    self = withNodesOfMembersByName(self, x);
  }
  return self.nodes;
}

function membersByNameGet(self: MembersByName, name: SemaAtom): Pinned<Member> | null {
  let at = self;
  for (;;) {
    if (at.kind === MembersByNameKind.One) {
      const member = at.member;
      return member.name === name ? member : null;
    }
    const { bit, withoutBit, withBit } = at;
    at = (name & bit) === 0 ? withoutBit.it.value.value : withBit.it.value.value;
  }
}

function membersByNameMemberMut(at: Pinned<Rc<MembersByName, Gc<Ref<MembersByName>>>>, name: SemaAtom): Pinned<Member> {
  for (;;) {
    if (at.it.isCloned) at.become(Rc.of<MembersByName, Gc<Ref<MembersByName>>>(boxed(cloneMembersByName(at.it.value.value))));
    const box = at.it.value;
    const x = box.value;
    if (x.kind === MembersByNameKind.One) {
      const member = x.member;
      let nodes = x.nodes;
      nodes = 0n;
      box.value = withNodesOfMembersByName(box.value, nodes);
      return member;
    }
    const bit = x.bit;
    const { withoutBit, withBit } = x;
    let nodes = x.nodes;
    nodes = 0n;
    box.value = withNodesOfMembersByName(box.value, nodes);
    at = (name & bit) === 0 ? withoutBit : withBit;
  }
}

function membersByNameInsert(at: Pinned<Rc<MembersByName, Gc<Ref<MembersByName>>>>, member: Pinned<Member>): void {
  const name = member.name;
  const [bit, prefix]: [u32, u32] = membersByNamePlace(at.it.value.value);
  if (bit === 0 || bitsAbove(bit, name) !== prefix) {
    const added = membersByNameOne(member);
    at.become(membersByNameBeside([prefix, Rc.another(at.it)], [name, added]));
    return;
  }
  if (at.it.isCloned) at.become(Rc.of<MembersByName, Gc<Ref<MembersByName>>>(boxed(cloneMembersByName(at.it.value.value))));
  const box = at.it.value;
  const x = box.value;
  if (x.kind === MembersByNameKind.Both) {
    const bit = x.bit;
    const { withoutBit, withBit } = x;
    let count: u32 = x.count;
    let nodes = x.nodes;
    count = (count + 1) >>> 0;
    box.value = withCountOfMembersByName(box.value, count);
    nodes = 0n;
    box.value = withNodesOfMembersByName(box.value, nodes);
    const half = (name & bit) === 0 ? withoutBit : withBit;
    membersByNameInsert(half, member);
  }
}

function membersByNameAny(self: MembersByName, isFound: (a: Pinned<Member>) => boolean): boolean {
  if (self.kind === MembersByNameKind.One) return isFound(self.member);
  const { withoutBit, withBit } = self;
  return membersByNameAny(withoutBit.it.value.value, isFound) || membersByNameAny(withBit.it.value.value, isFound);
}

function membersByNameHasTheMembersOf(
  own: Pinned<Rc<MembersByName, Gc<Ref<MembersByName>>>>,
  other: Pinned<Rc<MembersByName, Gc<Ref<MembersByName>>>>,
): boolean {
  if (own.it === other.it) return true;
  const x = own.it.value.value;
  const otherX = other.it.value.value;
  if (x.kind === MembersByNameKind.One && otherX.kind === MembersByNameKind.One) return x.member.equals(otherX.member);
  if (x.kind === MembersByNameKind.Both && otherX.kind === MembersByNameKind.Both) {
    const { withoutBit, withBit, count } = x;
    const { withoutBit: othersWithoutBit, withBit: othersWithBit, count: othersCount } = otherX;
    let holds = count === othersCount;
    if (holds) {
      const place2 = membersByNamePlace(own.it.value.value);
      const place3 = membersByNamePlace(other.it.value.value);
      holds = place2[0] === place3[0] && place2[1] === place3[1];
    }
    return holds && membersByNameHasTheMembersOf(withoutBit, othersWithoutBit) && membersByNameHasTheMembersOf(withBit, othersWithBit);
  }
  return false;
}

const FACTS_FUNCTION: Facts = 1 << 4;

const FACTS_INCOMPLETE: Facts = 1 << 8;

const FACTS_INT32: Facts = 1 << 1;

const FACTS_KEY: Facts = 1 << 2;

const FACTS_NUMBER: Facts = 1 << 0;

const FACTS_NUMBER_AT_EVERY_VALUE: Facts = (1 << 9) | FACTS_NUMBER;

const FACTS_OBJECT: Facts = 1 << 5;

const FACTS_OBJECT_LITERAL_STORED: Facts = 1 << 10;

const FACTS_REQUIRED: Facts = 1 << 7;

const FACTS_STORED: Facts = 1 << 6;

const FACTS_STRING: Facts = 1 << 3;

const FACTS_UINT32_STORED: Facts = 1 << 11;

class MergeOfMany implements Value {
  constructor(
    public walk: Pinned<Walk>,
    public added: u32,
  ) {}

  takeOver(
    this: Pinned<MergeOfMany>,
    other: Pinned<Rc<MembersByName, Gc<Ref<MembersByName>>>>,
  ): Pinned<Rc<MembersByName, Gc<Ref<MembersByName>>>> {
    const nodes = membersByNameCountNodes(other.it.value.value);
    this.walk.remainingNodes = saturatingSubU64(this.walk.remainingNodes, nodes);
    this.added = (this.added + membersByNameCount(other.it.value.value)) >>> 0;
    return Rc.another(other.it);
  }

  mergeMember(
    this: Pinned<MergeOfMany>,
    own: Pinned<Rc<MembersByName, Gc<Ref<MembersByName>>>>,
    member: Pinned<Member>,
    other: Pinned<Member>,
  ): Pinned<Rc<MembersByName, Gc<Ref<MembersByName>>>> {
    const usage = Rc.another(member.usage.it);
    mergePart(usage, this.walk, other.usage);
    if (usage.it === member.usage.it) return Rc.another(own.it);
    return membersByNameOne(new Member(member.name, usage));
  }

  merge(
    this: Pinned<MergeOfMany>,
    own: Pinned<Rc<MembersByName, Gc<Ref<MembersByName>>>>,
    other: Pinned<Rc<MembersByName, Gc<Ref<MembersByName>>>>,
  ): Pinned<Rc<MembersByName, Gc<Ref<MembersByName>>>> {
    if (own.it === other.it || this.walk.isOutOfBudget()) return Rc.another(own.it);
    const place = membersByNamePlace(own.it.value.value);
    const otherPlace = membersByNamePlace(other.it.value.value);
    const [bit, prefix] = place;
    const [otherBit, otherPrefix] = otherPlace;
    const x = own.it.value.value;
    const otherX = other.it.value.value;
    if (x.kind === MembersByNameKind.One && otherX.kind === MembersByNameKind.One) {
      const member = x.member;
      const found = otherX.member;
      if (place[0] === otherPlace[0] && place[1] === otherPlace[1]) return this.mergeMember(own, member, found);
    }
    if (x.kind === MembersByNameKind.Both && otherX.kind === MembersByNameKind.Both) {
      const { withoutBit, withBit } = x;
      const { withoutBit: othersWithoutBit, withBit: othersWithBit } = otherX;
      if (place[0] === otherPlace[0] && place[1] === otherPlace[1]) {
        const without = this.merge(withoutBit, othersWithoutBit);
        const with_ = this.merge(withBit, othersWithBit);
        if (without.it === withoutBit.it && with_.it === withBit.it) return Rc.another(own.it);
        if (without.it === othersWithoutBit.it && with_.it === othersWithBit.it) return Rc.another(other.it);
        return membersByNameBoth(place, without, with_);
      }
    }
    if (x.kind === MembersByNameKind.Both) {
      const { withoutBit, withBit } = x;
      if (bit > otherBit && bitsAbove(bit, otherPrefix) === prefix) {
        const half = (otherPrefix & bit) === 0 ? withoutBit : withBit;
        const merged = this.merge(half, other);
        if (merged.it === half.it) return Rc.another(own.it);
        if ((otherPrefix & bit) === 0) return membersByNameBoth(place, merged, Rc.another(withBit.it));
        return membersByNameBoth(place, Rc.another(withoutBit.it), merged);
      }
    }
    if (otherX.kind === MembersByNameKind.Both) {
      const { withoutBit, withBit } = otherX;
      if (otherBit > bit && bitsAbove(otherBit, prefix) === otherPrefix) {
        if ((prefix & otherBit) === 0) {
          const merged = this.merge(own, withoutBit);
          return membersByNameBoth(otherPlace, merged, this.takeOver(withBit));
        }
        const taken = this.takeOver(withoutBit);
        return membersByNameBoth(otherPlace, taken, this.merge(own, withBit));
      }
    }
    const taken = this.takeOver(other);
    return membersByNameBeside([prefix, Rc.another(own.it)], [otherPrefix, taken]);
  }
}

function membersDefault(): Members {
  return { kind: MembersKind.Few, value: new Records<Member>() };
}

function membersEq(self: Members, other: Members): boolean {
  if (self.kind === MembersKind.Few && other.kind === MembersKind.Few) {
    const members = self.value;
    const others = other.value;
    return areSameRecords<Member>(members.all(), others.all(), (x, y) => x.equals(y));
  }
  if (self.kind === MembersKind.Many && other.kind === MembersKind.Many) {
    const members = self.value;
    const others = other.value;
    if (!membersByNameHasTheMembersOf(members.byName, others.byName)) return false;
    if (members.order.it === others.order.it || members.order.it.value.hasThePiecesOf(others.order.it.value)) return true;
    const list = pinned(members.namesInOrder());
    const namesInOrder = pinned(others.namesInOrder());
    return isSameList<u32>(list.all(), namesInOrder.all(), (x, y) => x === y);
  }
  if (membersLen(self) !== membersLen(other)) return false;
  const list = pinned(membersInOrder(self));
  const list2 = pinned(membersInOrder(other));
  return isSameList<Pinned<Member>>(list.all(), list2.all(), (x, y) => x.equals(y));
}

const MEMBERS_FEW: usize = 64;

function membersIsEmpty(self: Members): boolean {
  "use inline";
  if (self.kind === MembersKind.Few) {
    const members = self.value;
    if (members.length === 0) return true;
  }
  return false;
}

function membersLen(self: Members): usize {
  if (self.kind === MembersKind.Few) return self.value.length;
  const members = self.value;
  return membersByNameCount(members.byName.it.value.value);
}

function membersGet(self: Members, name: SemaAtom): Pinned<Member> | null {
  if (self.kind === MembersKind.Few) {
    const members = self.value;
    return members.all().find(item => item.name === name) ?? null;
  }
  const members = self.value;
  return membersByNameGet(members.byName.it.value.value, name);
}

function membersMemberMut(self: Ref<Members>, name: SemaAtom): Pinned<Member> | null {
  const x = self.value;
  if (x.kind === MembersKind.Few) {
    const members = x.value;
    return members.all().find(item => item.name === name) ?? null;
  }
  const members = x.value;
  if (membersByNameGet(members.byName.it.value.value, name) === null) return null;
  return membersByNameMemberMut(members.byName, name);
}

function membersPush(self: Members, member: Pinned<Member>): Members {
  if (self.kind === MembersKind.Few) {
    const few = self.value;
    if (few.length >= MEMBERS_FEW) {
      const many = ManyMembers.of(few.all());
      if (many !== null) self = { kind: MembersKind.Many, value: many } as Members;
    }
  }
  const members = self;
  if (members.kind === MembersKind.Few) {
    members.value.push(member);
    return self;
  }
  members.value.push(member);
  return self;
}

function membersInOrder(self: Members): Vec<Pinned<Member>> {
  if (self.kind === MembersKind.Few) {
    const members = self.value;
    const all = members.all();
    const vec = pinned(new Vec<Pinned<Member>>());
    vec.reserve(all.length);
    for (const item of all) vec.push(item);
    return vec.moved();
  }
  return self.value.inOrder();
}

function membersWriteOutOrder(self: Members): Members {
  "use inline";
  if (self.kind === MembersKind.Many) {
    self.value.writeOutOrder();
    return self;
  }
  return self;
}

function membersAny(self: Members, isFound: (a: Pinned<Member>) => boolean): boolean {
  if (self.kind === MembersKind.Few) return self.value.all().some(x => isFound(x));
  const members = self.value;
  return membersByNameAny(members.byName.it.value.value, isFound);
}

function membersMergeMember(self: Ref<Members>, walk: Pinned<Walk>, member: Pinned<Member>): boolean {
  const x = self.value;
  if (x.kind === MembersKind.Few) {
    const few = x.value;
    const own = few.all().find(item => item.name === member.name) ?? null;
    if (own !== null) {
      const before: Pinned<Usage> | null = own.usage.it.value;
      mergePart(own.usage, walk, member.usage);
      return before !== own.usage.it.value;
    }
  } else {
    const many = x.value;
    const own = membersByNameGet(many.byName.it.value.value, member.name);
    if (own !== null) {
      const usage = Rc.another(own.usage.it);
      mergePart(usage, walk, member.usage);
      if (usage.it === own.usage.it) return false;
      membersByNameMemberMut(many.byName, member.name).usage = usage;
      return true;
    }
  }
  if (walk.enterAllNodesOf(member.usage)) {
    self.value = membersPush(self.value, member.clone());
    return true;
  }
  if (!walk.enterNode()) return false;
  const usage = pinned(Usage.default2());
  usage.merge(walk, member.usage.it.value);
  self.value = membersPush(self.value, new Member(member.name, Rc.of<Pinned<Usage>, Pinned<Usage>>(usage)));
  return true;
}

function membersMergedWithMany(self: Members, walk: Pinned<Walk>, others: Pinned<ManyMembers>): Members | null {
  if (!walk.mergesMemberByMember) {
    const nodesBefore = walk.remainingNodes;
    const merged = membersMergedAtOnceWithMany(self, walk, others);
    if (!walk.isOutOfBudget()) return merged;
    walk.remainingNodes = nodesBefore;
  }
  const wasMemberByMember = walk.mergesMemberByMember;
  walk.mergesMemberByMember = true;
  let merged = cloneMembers(self);
  let isChanged: boolean = false;
  for (const member of others.inOrder().all()) {
    const ref = new Ref<Members>(merged);
    const result = membersMergeMember(ref, walk, member);
    merged = ref.value;
    isChanged ||= result;
  }
  walk.mergesMemberByMember = wasMemberByMember;
  return isChanged ? merged : null;
}

function membersMergedAtOnceWithMany(self: Members, walk: Pinned<Walk>, others: Pinned<ManyMembers>): Members | null {
  let few: Pinned<ManyMembers>;
  let own: Pinned<ManyMembers>;
  if (self.kind === MembersKind.Many) {
    own = self.value;
  } else {
    const own2 = self.value;
    const own3 = ManyMembers.of(own2.all());
    if (own3 !== null) {
      few = own3;
      own = few;
    } else {
      new MergeOfMany(walk, 0).takeOver(others.byName);
      return { kind: MembersKind.Many, value: pinned(others.clone()) };
    }
  }
  const merge = pinned(new MergeOfMany(walk, 0));
  const byName = merge.merge(own.byName, others.byName);
  if (byName.it === own.byName.it) return null;
  const hasMoreNames = merge.added !== 0;
  const merged = pinned(new ManyMembers(byName, Rc.another(own.order.it)));
  if (hasMoreNames && !walk.isOutOfBudget()) merged.pushOrderOf(others);
  return { kind: MembersKind.Many, value: merged };
}

class Arms implements Value {
  constructor(
    readonly list: Inline<Pinned<Vec<TypeId>>>,
    public listed: Pinned<HashSet<TypeId, typeof OfTypesTypeId>> | null,
  ) {}

  moved(): Arms {
    return new Arms(this.list.moved(), this.listed);
  }

  become(this: Pinned<Arms>, other: Arms): void {
    this.list.become(other.list);
    this.listed = other.listed;
  }

  clone(this: Pinned<Arms>): Arms {
    const listed = this.listed;
    return new Arms(this.list.clone(), listed !== null ? listed.clone() : null);
  }

  static default(): Arms {
    return new Arms(new Vec<u32>(64), null);
  }

  contains(this: Pinned<Arms>, arm: TypeId): boolean {
    const listed = this.listed;
    if (listed !== null) {
      return listed.has(arm);
    }
    return this.list.all().includes(arm);
  }

  add(this: Pinned<Arms>, arm: TypeId): void {
    if (this.contains(arm)) return;
    this.list.push(arm);
    const listed = this.listed;
    if (listed !== null) {
      listed.insert(arm);
      return;
    }
    if (listed === null && this.list.length > ARMS_FEW) {
      const all = this.list.all();
      const set = pinned(HashSet.default2<TypeId, typeof OfTypesTypeId>(OfTypesTypeId));
      for (const value of all) set.insert(value);
      this.listed = set;
    }
  }

  eq(this: Pinned<Arms>, other: Pinned<Arms>): boolean {
    "use inline";
    return isSameList<u32>(this.list.all(), other.list.all(), (x, y) => x === y);
  }
}

const ARMS_FEW: usize = 16;

export class Usage implements Value {
  constructor(
    public facts: Facts,
    readonly arms: Inline<Pinned<Arms>>,
    public members: Members,
    public elements: Pinned<Rc<Pinned<Usage>, Pinned<Usage>>> | null,
  ) {}

  moved(): Usage {
    return new Usage(this.facts, this.arms.moved(), this.members, this.elements);
  }

  become(this: Pinned<Usage>, other: Usage): void {
    this.facts = other.facts;
    this.arms.become(other.arms);
    this.members = other.members;
    this.elements = other.elements;
  }

  clone(this: Pinned<Usage>): Usage {
    const elements = this.elements;
    return new Usage(this.facts, this.arms.clone(), cloneMembers(this.members), elements !== null ? Rc.another(elements.it) : null);
  }

  equals(this: Pinned<Usage>, usage: Pinned<Usage>): boolean {
    let holds: boolean = false;
    if (this.elements !== null && usage.elements !== null) {
      const other = usage.elements;
      holds = this.elements.it.value.equals(other.it.value);
    }
    return (
      this.facts === usage.facts &&
      this.arms.eq(usage.arms) &&
      membersEq(this.members, usage.members) &&
      ((this.elements === null && usage.elements === null) || holds)
    );
  }

  cloneClone(this: Pinned<Usage>): Pinned<Usage> {
    return this.clone();
  }

  static default(): Pinned<Usage> {
    return Usage.default2();
  }

  static default2(): Usage {
    "use inline";
    return new Usage(/* facts */ internalBitFlagsDefault(), Arms.default(), membersDefault(), /* elements */ null);
  }

  memberMut(this: Pinned<Usage>, name: SemaAtom): Pinned<Usage> {
    if (membersGet(this.members, name) === null) {
      const ref = new Ref<Members>(this.members);
      ref.value = membersPush(ref.value, new Member(name, Rc.default_2(Usage.default)));
      this.members = ref.value;
    }
    const ref = new Ref<Members>(this.members);
    const member = membersMemberMut(ref, name);
    this.members = ref.value;
    return Rc.makeMut_2(member!.usage);
  }

  elementsMut(this: Pinned<Usage>): Pinned<Usage> {
    if (this.elements === null) this.elements = Rc.default_2(Usage.default);
    return Rc.makeMut_2(this.elements);
  }

  countNodes(this: Pinned<Usage>, most: u64): u64 | null {
    "use inline";
    if (membersIsEmpty(this.members) && this.elements === null) return most !== 0n ? 1n : null;
    return this.countNodesOfParts(most);
  }

  countNodesOfParts(this: Pinned<Usage>, most: u64): u64 | null {
    let count: u64 = 1n;
    const members = this.members;
    if (members.kind === MembersKind.Few) {
      const members2 = members.value;
      for (const item of members2.all()) {
        if (!(most >= count)) return null;
        const x = item.usage.it.value.countNodes(most - count);
        if (x === null) return null;
        count = wrapU64(count + x);
      }
    } else {
      const members2 = members.value;
      count = saturatingAddU64(count, membersByNameCountNodes(members2.byName.it.value.value));
    }
    const elements = this.elements;
    if (elements !== null) {
      if (!(most >= count)) return null;
      const x = elements.it.value.countNodes(most - count);
      if (x === null) return null;
      count = wrapU64(count + x);
    }
    return count <= most ? count : null;
  }

  addArm(this: Pinned<Usage>, arm: TypeId): void {
    this.arms.add(arm);
  }

  merge(this: Pinned<Usage>, walk: Pinned<Walk>, other: Pinned<Usage>): void {
    if (walk.isOutOfBudget() && !walk.looksAtEveryUseOf(this)) return;
    this.facts |= other.facts;
    for (const arm of other.arms.list.all()) this.addArm(arm);
    if (walk.isOutOfBudget()) return;
    const members = other.members;
    if (members.kind === MembersKind.Few) {
      const others = members.value;
      for (const other of others.all()) {
        const ref = new Ref<Members>(this.members);
        membersMergeMember(ref, walk, other);
        this.members = ref.value;
      }
    } else {
      const others = members.value;
      const merged = membersMergedWithMany(this.members, walk, others);
      if (merged !== null) this.members = merged;
    }
    const own = this.elements;
    const elements = other.elements;
    if (elements === null) return;
    if (own !== null && elements !== null) {
      mergePart(own, walk, elements);
      return;
    }
    if (own === null && elements !== null && walk.enterAllNodesOf(elements)) {
      this.elements = Rc.another(elements.it);
      return;
    }
    if (!(own === null && elements !== null)) unreachable();
    if (walk.enterNode()) this.elementsMut().merge(walk, elements.it.value);
  }

  isIncomplete(this: Pinned<Usage>): boolean {
    return (this.facts & FACTS_INCOMPLETE) !== 0;
  }

  forgetParts(this: Pinned<Usage>): void {
    "use inline";
    this.members = membersDefault();
    this.elements = null;
  }

  isNumber(this: Pinned<Usage>): boolean {
    "use inline";
    return (this.facts & FACTS_NUMBER) === FACTS_NUMBER || this.arms.contains(TYPE_ID_NUMBER);
  }

  hasStoredPart(this: Pinned<Usage>): boolean {
    "use inline";
    const elements = this.elements;
    return (
      (elements !== null && (elements.it.value.facts & FACTS_STORED) !== 0) ||
      membersAny(this.members, member => (member.usage.it.value.facts & FACTS_STORED) === FACTS_STORED)
    );
  }
}

function mergePart(
  own: Pinned<Rc<Pinned<Usage>, Pinned<Usage>>>,
  walk: Pinned<Walk>,
  other: Pinned<Rc<Pinned<Usage>, Pinned<Usage>>>,
): void {
  if (own.it === other.it || (walk.isOutOfBudget() && !walk.looksAtEveryUseOf(own.it.value))) return;
  walk.levelsOfPartsEntered = (walk.levelsOfPartsEntered + 1) >>> 0;
  if (!walk.mergesByWhatIsRemembered(own, other)) mergePartByPart(own, walk, other);
  walk.levelsOfPartsEntered = (walk.levelsOfPartsEntered - 1) >>> 0;
}

function mergePartByPart(
  own: Pinned<Rc<Pinned<Usage>, Pinned<Usage>>>,
  walk: Pinned<Walk>,
  other: Pinned<Rc<Pinned<Usage>, Pinned<Usage>>>,
): void {
  if (
    (own.it.value.facts & other.it.value.facts) !== other.it.value.facts ||
    other.it.value.arms.list.all().some(x => !own.it.value.arms.contains(x))
  ) {
    const own2 = Rc.makeMut_2(own);
    own2.facts |= other.it.value.facts;
    for (const arm of other.it.value.arms.list.all()) own2.addArm(arm);
  }
  if (walk.isOutOfBudget()) return;
  const members = other.it.value.members;
  if (members.kind === MembersKind.Few) {
    const others = members.value;
    for (const other of others.all()) {
      const found = membersGet(own.it.value.members, other.name);
      if (found !== null) {
        const part = Rc.another(found.usage.it);
        mergePart(part, walk, other.usage);
        if (part.it !== found.usage.it) {
          const usage = Rc.makeMut_2(own);
          const ref = new Ref<Members>(usage.members);
          const found2 = membersMemberMut(ref, other.name);
          usage.members = ref.value;
          if (found2 !== null) found2.usage = part;
        }
      } else if (found === null && walk.enterAllNodesOf(other.usage)) {
        const usage = Rc.makeMut_2(own);
        const ref = new Ref<Members>(usage.members);
        ref.value = membersPush(ref.value, other.clone());
        usage.members = ref.value;
      } else if (found === null && walk.enterNode()) {
        Rc.makeMut_2(own).memberMut(other.name).merge(walk, other.usage.it.value);
      }
    }
  } else {
    const others = members.value;
    const merged = membersMergedWithMany(own.it.value.members, walk, others);
    if (merged !== null) Rc.makeMut_2(own).members = merged;
  }
  const elementsOfOwn = own.it.value.elements;
  const elements = other.it.value.elements;
  if (elements === null) return;
  if (elementsOfOwn !== null && elements !== null) {
    const part = Rc.another(elementsOfOwn.it);
    mergePart(part, walk, elements);
    if (part.it !== elementsOfOwn.it) {
      Rc.makeMut_2(own).elements = part;
      return;
    }
    return;
  }
  if (elementsOfOwn === null && elements !== null && walk.enterAllNodesOf(elements)) {
    const next = Rc.another(elements.it);
    Rc.makeMut_2(own).elements = next;
    return;
  }
  if (!(elementsOfOwn === null && elements !== null)) unreachable();
  if (walk.enterNode()) Rc.makeMut_2(own).elementsMut().merge(walk, elements.it.value);
}

class Walk implements Value {
  constructor(
    readonly maxNodes: u64,
    public remainingNodes: u64,
    public lowestIndex: usize,
    readonly inCycles: Inline<Pinned<Vec<Subject>>>,
    public foundSomethingNew: boolean,
    public root: Pinned<Usage> | null,
    public subjectsNotKept: u64,
    public unstableAnswersAtStart: u64,
    public sharesBudget: boolean,
    public subjectsOnStack: usize,
    public isFreeingStack: boolean,
    readonly setAside: Inline<Pinned<Records<SubjectInProgress>>>,
    public numbersListed: Pinned<Vec<Subject>> | null,
    public mergesMemberByMember: boolean,
    readonly passedOn: Inline<Pinned<PassedOn>>,
    public levelsOfPartsEntered: u32,
    readonly remembered: Pinned<Rc<Pinned<PartsRemembered>, Pinned<PartsRemembered>>>,
  ) {}

  static new(maxNodes: u64): Walk {
    "use inline";
    return new Walk(
      maxNodes,
      /* remainingNodes */ maxNodes,
      /* lowestIndex */ USIZE_MAX,
      /* inCycles */ new Vec<Subject>(),
      /* foundSomethingNew */ false,
      /* root */ null,
      /* subjectsNotKept */ 0n,
      /* unstableAnswersAtStart */ 0n,
      /* sharesBudget */ false,
      /* subjectsOnStack */ 0,
      /* isFreeingStack */ false,
      /* setAside */ new Records<SubjectInProgress>(),
      /* numbersListed */ null,
      /* mergesMemberByMember */ false,
      PassedOn.default(),
      /* levelsOfPartsEntered */ 0,
      Rc.default_2(PartsRemembered.default),
    );
  }

  enterNode(this: Pinned<Walk>): boolean {
    "use inline";
    const hasBudget = this.remainingNodes > 0n && !this.isFreeingStack;
    this.remainingNodes = saturatingSubU64(this.remainingNodes, 1n);
    return hasBudget;
  }

  enterAllNodesOf(this: Pinned<Walk>, usage: Pinned<Rc<Pinned<Usage>, Pinned<Usage>>>): boolean {
    "use inline";
    const count = this.countNodesOf(usage);
    if (count > this.remainingNodes) return false;
    this.remainingNodes = wrapU64(this.remainingNodes - count);
    return true;
  }

  countNodesOf(this: Pinned<Walk>, part: Pinned<Rc<Pinned<Usage>, Pinned<Usage>>>): u64 {
    const count = part.it.value.countNodes(WALK_NODES_COUNTED_WITHOUT_MEMORY);
    if (count !== null) return count;
    const finish = this.remembered.it.value.counts.lookUp(part.it.value);
    if (finish !== undefined) {
      const count = finish[1];
      return count;
    }
    let count2: u64 = 1n;
    const members = part.it.value.members;
    if (members.kind === MembersKind.Few) {
      const members2 = members.value;
      for (const item of members2.all()) count2 = saturatingAddU64(count2, this.countNodesOf(item.usage));
    } else {
      const members2 = members.value;
      count2 = saturatingAddU64(count2, membersByNameCountNodes(members2.byName.it.value.value));
    }
    const elements = part.it.value.elements;
    if (elements !== null) count2 = saturatingAddU64(count2, this.countNodesOf(elements));
    const kept = Rc.another(part.it);
    this.remembered.it.value.counts.insert(part.it.value, [kept, count2]);
    return count2;
  }

  mergesByWhatIsRemembered(
    this: Pinned<Walk>,
    own: Pinned<Rc<Pinned<Usage>, Pinned<Usage>>>,
    other: Pinned<Rc<Pinned<Usage>, Pinned<Usage>>>,
  ): boolean {
    if (this.levelsOfPartsEntered <= WALK_LEVELS_MERGED_WITHOUT_MEMORY || this.isOutOfBudget()) return false;
    if (this.holdsAllOf(own, other, false)) return true;
    if (this.holdsAllOf(other, own, true)) {
      const added = wrapU64(this.countNodesOf(other) - this.countNodesOf(own));
      if (added < this.remainingNodes) {
        this.remainingNodes = wrapU64(this.remainingNodes - added);
        own.become(Rc.another(other.it));
        return true;
      }
    }
    return false;
  }

  holdsAllOf(
    this: Pinned<Walk>,
    whole: Pinned<Rc<Pinned<Usage>, Pinned<Usage>>>,
    part: Pinned<Rc<Pinned<Usage>, Pinned<Usage>>>,
    inItsOrder: boolean,
  ): boolean {
    if (whole.it === part.it) return true;
    const x = this.remembered.it.value.compared.lookUp([whole.it.value, part.it.value, inItsOrder]);
    if (x !== undefined) return x[2];
    const holdsEachOf = this.holdsEachOf(whole, part, inItsOrder);
    const kept = Rc.another(whole.it);
    const kept2 = Rc.another(part.it);
    this.remembered.it.value.compared.insert([whole.it.value, part.it.value, inItsOrder], [kept, kept2, holdsEachOf]);
    return holdsEachOf;
  }

  holdsEachOf(
    this: Pinned<Walk>,
    whole: Pinned<Rc<Pinned<Usage>, Pinned<Usage>>>,
    part: Pinned<Rc<Pinned<Usage>, Pinned<Usage>>>,
    inItsOrder: boolean,
  ): boolean {
    if ((whole.it.value.facts & part.it.value.facts) !== part.it.value.facts) return false;
    const members = whole.it.value.members;
    const partMembers = part.it.value.members;
    if (!(members.kind === MembersKind.Few && partMembers.kind === MembersKind.Few)) return false;
    const all = members.value;
    const some = partMembers.value;
    if (inItsOrder) {
      if (!(
        whole.it.value.arms.list.length >= part.it.value.arms.list.length &&
        isSameList(
          subarray(whole.it.value.arms.list.room, 0, part.it.value.arms.list.length),
          part.it.value.arms.list.all(),
          (x, y) => x === y,
        ) &&
        all.length >= some.length
      ))
        return false;
      const members = all.all();
      const someMembers = some.all();
      const count = Math.min(members.length, someMembers.length);
      if (!allFrom(0, count, i => members[i].name === someMembers[i].name)) return false;
    } else if (!part.it.value.arms.list.all().every(x => whole.it.value.arms.contains(x))) return false;
    for (const item of some.all()) {
      const held = all.all().find(item2 => item2.name === item.name) ?? null;
      if (held === null) return false;
      if (!this.holdsAllOf(held.usage, item.usage, inItsOrder)) return false;
    }
    const held = whole.it.value.elements;
    const elements = part.it.value.elements;
    if (elements === null) return true;
    if (held !== null && elements !== null) return this.holdsAllOf(held, elements, inItsOrder);
    return false;
  }

  isOutOfBudget(this: Pinned<Walk>): boolean {
    return this.remainingNodes === 0n;
  }

  looksAtEveryUseOf(this: Pinned<Walk>, usage: Pinned<Usage>): boolean {
    "use inline";
    return usage === this.root && !this.sharesBudget && !this.isFreeingStack;
  }

  looksAtUsesOf(this: Pinned<Walk>, usage: Pinned<Usage>): boolean {
    "use inline";
    return (!this.isOutOfBudget() && !this.isFreeingStack) || this.looksAtEveryUseOf(usage);
  }
}

export class PartsRemembered implements Value {
  constructor(
    readonly counts: Inline<
      Pinned<HashMap<Pinned<Usage> | null, [Pinned<Rc<Pinned<Usage>, Pinned<Usage>>>, u64], typeof OfMaybeInferredFromUseUsage>>
    >,
    readonly compared: Inline<
      Pinned<
        HashMap<
          [Pinned<Usage> | null, Pinned<Usage> | null, boolean],
          [Pinned<Rc<Pinned<Usage>, Pinned<Usage>>>, Pinned<Rc<Pinned<Usage>, Pinned<Usage>>>, boolean],
          typeof OfMaybeInferredFromUseUsageAndMaybeInferredFro
        >
      >
    >,
  ) {}

  static default(): Pinned<PartsRemembered> {
    return PartsRemembered.default2();
  }

  static default2(): PartsRemembered {
    "use inline";
    return new PartsRemembered(
      HashMap.default2(OfMaybeInferredFromUseUsage),
      HashMap.default2(OfMaybeInferredFromUseUsageAndMaybeInferredFro),
    );
  }
}

export function stepToPartHash_1150(self: StepToPart, state: Pinned<FxHasher>): void {
  "use inline";
  state.writeIsize(self.kind);
  if (self.kind === StepToPartKind.Member) {
    const self0 = self.value;
    u32Hash(self0, state);
  }
}

export const enum StepToPartKind {
  Member,
  Elements,
}
export type StepToPart = { readonly kind: StepToPartKind.Member; readonly value: SemaAtom } | { readonly kind: StepToPartKind.Elements };

class PassedOn implements Value {
  constructor(
    readonly followed: Inline<Pinned<HashSet<[u32, ExprId, boolean], typeof OfU32AndExprIdAndBoolean>>>,
    readonly numbersOfParts: Inline<Pinned<HashMap<[u32, StepToPart], u32, typeof OfU32AndStepToPart>>>,
    public partEntered: Pinned<Usage> | null,
    public numberOfPartEntered: u32,
  ) {}

  moved(): PassedOn {
    return new PassedOn(this.followed.moved(), this.numbersOfParts.moved(), this.partEntered, this.numberOfPartEntered);
  }

  become(this: Pinned<PassedOn>, other: PassedOn): void {
    this.followed.become(other.followed);
    this.numbersOfParts.become(other.numbersOfParts);
    this.partEntered = other.partEntered;
    this.numberOfPartEntered = other.numberOfPartEntered;
  }

  static default(): PassedOn {
    "use inline";
    return new PassedOn(
      /* followed */ HashSet.default2(OfU32AndExprIdAndBoolean),
      /* numbersOfParts */ HashMap.default2(OfU32AndStepToPart),
      /* partEntered */ null,
      /* numberOfPartEntered */ 0,
    );
  }

  numberOf(this: Pinned<PassedOn>, usage: Pinned<Usage>): u32 | null {
    return usage === this.partEntered ? this.numberOfPartEntered : null;
  }

  isFollowedAnew(this: Pinned<PassedOn>, outer: ExprId, usage: Pinned<Usage>): boolean {
    const holdsNumber = (usage.facts & FACTS_NUMBER_AT_EVERY_VALUE) === FACTS_NUMBER_AT_EVERY_VALUE;
    const part = this.numberOf(usage);
    if (part !== null) return this.followed.insert([part, outer, holdsNumber]);
    return true;
  }

  numberOfPart(this: Pinned<PassedOn>, whole: Pinned<Usage>, step: StepToPart): u32 | null {
    const whole2 = this.numberOf(whole);
    if (whole2 === null) return null;
    const next = ((this.numbersOfParts.rows.keys.length >>> 0) + 1) >>> 0;
    return this.numbersOfParts.getOrInsert([whole2, step], next);
  }
}

class SubjectInProgress implements Value {
  constructor(
    public subject: Subject,
    public isOutermost: boolean,
    public unstableAnswers: u64,
    public assumed: Pinned<Rc<Pinned<Usage>, Pinned<Usage>>> | null,
    public index: usize,
    public firstInCycle: usize,
    public firstInRound: usize,
    public lowestIndex: usize,
    public foundSomethingNew: boolean,
    public outerLowest: usize,
    public outerNodes: u64,
    public outerRoot: Pinned<Usage> | null,
    public outerFoundSomethingNew: boolean,
  ) {}

  moved(): SubjectInProgress {
    return new SubjectInProgress(
      this.subject,
      this.isOutermost,
      this.unstableAnswers,
      this.assumed,
      this.index,
      this.firstInCycle,
      this.firstInRound,
      this.lowestIndex,
      this.foundSomethingNew,
      this.outerLowest,
      this.outerNodes,
      this.outerRoot,
      this.outerFoundSomethingNew,
    );
  }

  become(this: Pinned<SubjectInProgress>, other: SubjectInProgress): void {
    this.subject = other.subject;
    this.isOutermost = other.isOutermost;
    this.unstableAnswers = other.unstableAnswers;
    this.assumed = other.assumed;
    this.index = other.index;
    this.firstInCycle = other.firstInCycle;
    this.firstInRound = other.firstInRound;
    this.lowestIndex = other.lowestIndex;
    this.foundSomethingNew = other.foundSomethingNew;
    this.outerLowest = other.outerLowest;
    this.outerNodes = other.outerNodes;
    this.outerRoot = other.outerRoot;
    this.outerFoundSomethingNew = other.outerFoundSomethingNew;
  }
}

const WALK_LEVELS_MERGED_WITHOUT_MEMORY: u32 = 8;

const WALK_NODES_COUNTED_WITHOUT_MEMORY: u64 = 32n;

const enum UseKind {
  Nothing,
  PassedOn,
  Initializes,
  Destructured,
  Member,
  Keyed,
  Key,
  Called,
  Argument,
  Iterated,
  Object,
  Number,
  Int32,
  Updated,
  AddedTo,
  ComparedWith,
  Stored,
}
type Use =
  | { readonly kind: UseKind.Nothing }
  | { readonly kind: UseKind.PassedOn; readonly value: ExprId }
  | { readonly kind: UseKind.Initializes; readonly value: PatId }
  | { readonly kind: UseKind.Destructured; readonly value: ExprId }
  | { readonly kind: UseKind.Member; readonly access: ExprId; readonly name: SemaAtom; readonly isOptional: boolean }
  | { readonly kind: UseKind.Keyed; readonly access: ExprId; readonly key: ExprId; readonly isOptional: boolean }
  | { readonly kind: UseKind.Key; readonly object: ExprId }
  | { readonly kind: UseKind.Called; readonly isOptional: boolean }
  | { readonly kind: UseKind.Argument; readonly call: ExprId; readonly index: usize }
  | { readonly kind: UseKind.Iterated; readonly value: PatId | null }
  | { readonly kind: UseKind.Object; readonly isRequired: boolean }
  | { readonly kind: UseKind.Number }
  | { readonly kind: UseKind.Int32 }
  | { readonly kind: UseKind.Updated }
  | { readonly kind: UseKind.AddedTo; readonly value: ExprId }
  | { readonly kind: UseKind.ComparedWith; readonly value: ExprId }
  | { readonly kind: UseKind.Stored; readonly op: u8; readonly value: ExprId };

function findUse(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, value: ExprId): Use {
  const parentOfExpr = bound.parentOfExpr(value);
  switch (parentOfExpr.kind) {
    case ParentKind.Expr: {
      const parent = parentOfExpr.value;
      const parent2 = exprIdSome(parent);
      if (parent2 !== null) return findUseInExpression(hir, bound, parent2, value);
      return { kind: UseKind.Nothing };
    }
    case ParentKind.Stmt: {
      const statement = parentOfExpr.value;
      const statement2 = stmtIdSome(statement);
      if (statement2 !== null) return findUseInStatement(hir, statement2);
      return { kind: UseKind.Nothing };
    }
    case ParentKind.VarInit: {
      const declaration = parentOfExpr.value;
      return { kind: UseKind.Initializes, value: hir.varDecls[declaration].pat };
    }
    case ParentKind.Prop: {
      const property = parentOfExpr.value;
      return findUseInProperty(hir, bound, property, value);
    }
    case ParentKind.None:
    case ParentKind.File:
    case ParentKind.ParamDefault:
    case ParentKind.PatPropDefault:
    case ParentKind.PatElemDefault:
    case ParentKind.PropKey:
    case ParentKind.PatKey:
    case ParentKind.MemberKey:
    case ParentKind.MethodKey:
    case ParentKind.MemberInit:
    case ParentKind.FnBody:
    case ParentKind.EnumInit:
    case ParentKind.Case:
    case ParentKind.ClassExtends:
    case ParentKind.ClassDecorator:
    case ParentKind.MemberDecorator:
    case ParentKind.ParamDecorator:
    case ParentKind.Module:
      return { kind: UseKind.Nothing };
  }
}

function findUseInExpression(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, parent: ExprId, value: ExprId): Use {
  const kind = hir.exprs[parent].kind;
  switch (kind.kind) {
    case ExprKindTag.Dot:
    case ExprKindTag.Index:
      return findUseInAccess(hir, parent, value);
    case ExprKindTag.Call: {
      const site = kind.value;
      return findUseInCall(hir, parent, site, value);
    }
    case ExprKindTag.New: {
      const site = kind.value;
      return findUseInCall(hir, parent, site, value);
    }
    case ExprKindTag.TaggedTemplate: {
      const site = kind.value;
      if (hir.calls[site].callee === value) return { kind: UseKind.Called, isOptional: false };
      return { kind: UseKind.Nothing };
    }
    case ExprKindTag.Spread:
      if (bound.getAssignmentTarget(hir, value) === null) return { kind: UseKind.Iterated, value: null };
      return { kind: UseKind.Nothing };
    case ExprKindTag.Unary:
      return findUseAsUnaryOperand(kind.op);
    case ExprKindTag.Binary: {
      const op = kind.op;
      const { left, right } = kind;
      if (left === value) return findUseAsBinaryOperand(op, parent, Side.Left, right);
      return findUseAsBinaryOperand(op, parent, Side.Right, left);
    }
    case ExprKindTag.Assign: {
      const op = kind.op !== 255 ? (kind.op as BinOp) : null;
      const { target, value: stored } = kind;
      if (target === value) return { kind: UseKind.Stored, op: op ?? 255, value: stored };
      if (kind.op !== 255) {
        const op = kind.op as BinOp;
        const target = kind.target;
        if (!(op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish)) return findUseAsBinaryOperand(op, parent, Side.Right, target);
      }
      if (kind.op === 255) {
        const target = kind.target;
        if (hir.exprs[target].kind.kind === ExprKindTag.Array) return { kind: UseKind.Iterated, value: null };
      }
      if (kind.op === 255) {
        const target = kind.target;
        if (hir.exprs[target].kind.kind === ExprKindTag.Object) return { kind: UseKind.Destructured, value: target };
      }
      return { kind: UseKind.Nothing };
    }
    case ExprKindTag.Cond:
      if (kind.test !== value) return { kind: UseKind.PassedOn, value: parent };
      return { kind: UseKind.Nothing };
    case ExprKindTag.As:
    case ExprKindTag.Satisfies:
    case ExprKindTag.AsConst:
    case ExprKindTag.NonNull:
    case ExprKindTag.Instantiation:
      return { kind: UseKind.PassedOn, value: parent };
    case ExprKindTag.Missing:
    case ExprKindTag.Ident:
    case ExprKindTag.PrivateIdentifier:
    case ExprKindTag.This:
    case ExprKindTag.Super:
    case ExprKindTag.Null:
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Number:
    case ExprKindTag.String:
    case ExprKindTag.BigInt:
    case ExprKindTag.Regex:
    case ExprKindTag.Template:
    case ExprKindTag.Array:
    case ExprKindTag.Object:
    case ExprKindTag.Fn:
    case ExprKindTag.Class:
    case ExprKindTag.Await:
    case ExprKindTag.Yield:
    case ExprKindTag.Jsx:
    case ExprKindTag.ImportCall:
    case ExprKindTag.ImportMeta:
    case ExprKindTag.NewTarget:
    case ExprKindTag.JsxText:
      return { kind: UseKind.Nothing };
  }
}

function findUseInAccess(hir: Pinned<FileInInArena>, access: ExprId, value: ExprId): Use {
  const exprId = fileInMemberKey(hir, access);
  if (exprId === null) return { kind: UseKind.Nothing };
  const [object, key] = exprId;
  if (object !== value) return { kind: UseKind.Key, object };
  const isOptional = (fileInExprFlags(hir, access) & EXPR_FLAGS_OPTIONAL_CHAIN_LINK) !== 0;
  switch (key.kind) {
    case MemberKeyKind.Name: {
      const name = key.value;
      return { kind: UseKind.Member, access, name, isOptional };
    }
    case MemberKeyKind.PrivateName:
      return { kind: UseKind.Object, isRequired: !isOptional };
    case MemberKeyKind.Computed: {
      const key2 = key.value;
      return { kind: UseKind.Keyed, access, key: key2, isOptional };
    }
  }
}

function findUseInCall(hir: Pinned<FileInInArena>, call: ExprId, site: CallId, value: ExprId): Use {
  const node = hir.calls[site];
  if (node.callee === value) return { kind: UseKind.Called, isOptional: node.chain === Chain.Start };
  const range = node.args.range();
  const all = hir.ids;
  const [from, to] = range;
  const count = to - from;
  for (let index = 0; index < count; index++) {
    const argument = exprIdFrom(all[from + index]);
    if (argument === value) return { kind: UseKind.Argument, call, index };
    if (hir.exprs[argument].kind.kind === ExprKindTag.Spread) break;
  }
  return { kind: UseKind.Nothing };
}

function findUseAsUnaryOperand(op: UnOp): Use {
  switch (op) {
    case UnOp.Plus:
    case UnOp.Minus:
      return { kind: UseKind.Number };
    case UnOp.BitNot:
      return { kind: UseKind.Int32 };
    case UnOp.PreInc:
    case UnOp.PreDec:
    case UnOp.PostInc:
    case UnOp.PostDec:
      return { kind: UseKind.Updated };
    default:
      return { kind: UseKind.Nothing };
  }
}

const enum Side {
  Left,
  Right,
}

function findUseAsBinaryOperand(op: BinOp, whole: ExprId, side: Side, other: ExprId): Use {
  switch (op) {
    case BinOp.Add:
      return { kind: UseKind.AddedTo, value: other };
    case BinOp.Sub:
    case BinOp.Mul:
    case BinOp.Div:
    case BinOp.Rem:
    case BinOp.Pow:
      return { kind: UseKind.Number };
    case BinOp.Shl:
    case BinOp.Shr:
    case BinOp.UShr:
    case BinOp.BitAnd:
    case BinOp.BitOr:
    case BinOp.BitXor:
      return { kind: UseKind.Int32 };
    case BinOp.Lt:
    case BinOp.Le:
    case BinOp.Gt:
    case BinOp.Ge:
      return { kind: UseKind.ComparedWith, value: other };
    case BinOp.And:
    case BinOp.Or:
    case BinOp.Nullish:
      return { kind: UseKind.PassedOn, value: whole };
    case BinOp.Comma:
      if (side === Side.Right) return { kind: UseKind.PassedOn, value: whole };
      return { kind: UseKind.Nothing };
    case BinOp.In:
      if (side === Side.Right) return { kind: UseKind.Object, isRequired: true };
      return { kind: UseKind.Nothing };
    default:
      return { kind: UseKind.Nothing };
  }
}

function findUseInProperty(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, property: PropId, value: ExprId): Use {
  switch (hir.props[property].kind) {
    case PropKind.Spread:
      if (bound.getAssignmentTarget(hir, value) === null) return { kind: UseKind.Object, isRequired: false };
      return { kind: UseKind.Nothing };
    default:
      return { kind: UseKind.Nothing };
  }
}

function findUseInStatement(hir: Pinned<FileInInArena>, statement: StmtId): Use {
  const kind = hir.stmts[statement].kind;
  switch (kind.kind) {
    case StmtKindTag.ForOf:
      if (!kind.isAwait) return { kind: UseKind.Iterated, value: findDeclaredPattern(hir, kind.left) };
      if (kind.isAwait as boolean) return { kind: UseKind.Nothing };
      unreachable();
    case StmtKindTag.ForIn:
      return { kind: UseKind.Object, isRequired: false };
    case StmtKindTag.Empty:
    case StmtKindTag.Debugger:
    case StmtKindTag.Expr:
    case StmtKindTag.Var:
    case StmtKindTag.Fn:
    case StmtKindTag.Class:
    case StmtKindTag.Interface:
    case StmtKindTag.TypeAlias:
    case StmtKindTag.Enum:
    case StmtKindTag.Module:
    case StmtKindTag.Return:
    case StmtKindTag.If:
    case StmtKindTag.For:
    case StmtKindTag.While:
    case StmtKindTag.DoWhile:
    case StmtKindTag.Block:
    case StmtKindTag.Switch:
    case StmtKindTag.Try:
    case StmtKindTag.Throw:
    case StmtKindTag.Break:
    case StmtKindTag.Continue:
    case StmtKindTag.Labeled:
    case StmtKindTag.Import:
    case StmtKindTag.ImportEquals:
    case StmtKindTag.ExportNamed:
    case StmtKindTag.ExportStar:
    case StmtKindTag.ExportDefault:
    case StmtKindTag.ExportAssign:
    case StmtKindTag.ExportAsNamespace:
    case StmtKindTag.With:
    case StmtKindTag.Directive:
      return { kind: UseKind.Nothing };
  }
}

function findDeclaredPattern(hir: Pinned<FileInInArena>, loopHead: StmtId): PatId | null {
  const kind = hir.stmts[loopHead].kind;
  if (kind.kind !== StmtKindTag.Var) return null;
  const declarations = kind.value;
  const fromStart = declarations.start;
  const end = (declarations.start + declarations.len) >>> 0;
  if (fromStart >= end) return null;
  const declaration = varDeclIdFrom(fromStart);
  return hir.varDecls[declaration].pat;
}

function findInitializedSymbol(bound: Pinned<BoundInInArena>, name: PatId): SymbolId | null {
  const initializedBinding = bound.initializedBinding(name);
  if (initializedBinding.kind === BindingTag.Symbol) return initializedBinding.value;
  return null;
}

function hasWrittenType(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, name: PatId): boolean {
  return patParentHasTypeAnnotation(rootDeclaration(bound, name), hir);
}

function isVariableOrParameter(bound: Pinned<BoundInInArena>, symbol: SymbolId): boolean {
  const declarations = bound.symbol(symbol).decls;
  return declarations.length !== 0 && declarations.every(x => x.kind === DeclKind.Var || x.kind === DeclKind.Param);
}

function isUntypedVariable(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, symbol: SymbolId): boolean {
  const declarations = bound.symbol(symbol).decls;
  if (declarations.length === 0) return false;
  let found: boolean = true;
  for (const declaration of declarations) {
    let holds: boolean;
    matched: {
      let name: PatId;
      switch (declaration.kind) {
        case DeclKind.Var:
          name = declaration.value;
          break;
        case DeclKind.Param:
          name = declaration.value;
          break;
        case DeclKind.Fn:
        case DeclKind.Class:
        case DeclKind.Interface:
        case DeclKind.Alias:
        case DeclKind.Enum:
        case DeclKind.EnumMember:
        case DeclKind.Module:
        case DeclKind.TypeParam:
        case DeclKind.ImportDefault:
        case DeclKind.ImportNamespace:
        case DeclKind.ImportSpec:
        case DeclKind.ImportEquals:
        case DeclKind.ExportSpec:
        case DeclKind.ExportStarAs:
        case DeclKind.ExportExpr:
        case DeclKind.UmdGlobal:
        case DeclKind.File:
        case DeclKind.Require:
        case DeclKind.ModuleExports:
        case DeclKind.ExportsProperty:
        case DeclKind.Expando:
        case DeclKind.ObjectLiteral:
        case DeclKind.CommonJsVariable:
        case DeclKind.Member:
        case DeclKind.ParameterProperty:
        case DeclKind.ThisProperty:
        case DeclKind.Property:
        case DeclKind.TypeLiteral:
          holds = false;
          break matched;
      }
      holds = !hasWrittenType(hir, bound, name);
    }
    if (!holds) {
      found = false;
      break;
    }
  }
  return found;
}

function findAlternatives(hir: Pinned<FileInInArena>, expression: ExprId): Vec<ExprId> {
  const alternatives = pinned(new Vec<u32>(64));
  const kind = hir.exprs[expression].kind;
  if (kind.kind === ExprKindTag.Cond) {
    const branches2 = fileInBranches(hir, kind.branches);
    alternatives.pushAll(branches2.yes, branches2.no);
  } else {
    const kind = hir.exprs[expression].kind;
    if (kind.kind === ExprKindTag.Binary) {
      const { op, left, right } = kind;
      const all: Lasting<[Side, u32, u32][]> = [
        [Side.Left, left, right],
        [Side.Right, right, left],
      ];
      for (const item of all) {
        const [side, operand] = item;
        if (findUseAsBinaryOperand(op, expression, side, item[2]).kind === UseKind.PassedOn) alternatives.push(operand);
      }
    }
  }
  return alternatives.moved();
}

function hasEmptyDefault(hir: Pinned<FileInInArena>, parameter: ParamId): boolean {
  const default_ = hir.params[parameter].default_;
  if (!!exprIdIsNone(default_)) return false;
  const kind = hir.exprs[default_].kind;
  return kind.kind === ExprKindTag.Object && kind.value.isEmpty();
}

function isEvaluatedForSomeValuesOnly(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  expression: ExprId,
  answers: Pinned<HashMap<ExprId, boolean, typeof OfExprId>>,
): boolean {
  const climbed = pinned(new Vec<u32>(64));
  let inner: ExprId = expression;
  let answer: boolean;
  for (;;) {
    const known = answers.lookUp(inner);
    if (known !== undefined) {
      answer = known;
      break;
    }
    climbed.push(inner);
    const parentOfExpr = bound.parentOfExpr(inner);
    if (parentOfExpr.kind !== ParentKind.Expr) {
      answer = false;
      break;
    }
    const parent = parentOfExpr.value;
    const parent2 = exprIdSome(parent);
    if (parent2 === null) {
      answer = false;
      break;
    }
    const kind = hir.exprs[parent2].kind;
    if (
      kind.kind === ExprKindTag.Binary &&
      (kind.op === BinOp.And || kind.op === BinOp.Or || kind.op === BinOp.Nullish) &&
      kind.right === inner
    ) {
      answer = true;
      break;
    }
    if (kind.kind === ExprKindTag.Cond && kind.test !== inner) {
      answer = true;
      break;
    }
    inner = parent2;
  }
  for (const expression of climbed.all()) answers.insert(expression, answer);
  return answer;
}

function isInt32Value(value: number): boolean {
  "use inline";
  const isNegativeZero = value === 0 && numberIsSignNegative(+value);
  return numberFract(+value) === 0 && value >= (-0x80000000 as number) && value <= (0x7fffffff as number) && !isNegativeZero;
}

function yieldsInt32(op: BinOp): boolean {
  "use inline";
  switch (op) {
    case BinOp.Shl:
    case BinOp.Shr:
    case BinOp.BitAnd:
    case BinOp.BitOr:
    case BinOp.BitXor:
      return true;
    default:
      return false;
  }
}

function isInt32Literal(hir: Pinned<FileInInArena>, value: ExprId): boolean {
  "use inline";
  const kind = hir.exprs[value].kind;
  if (kind.kind !== ExprKindTag.Number) return false;
  const index = kind.value;
  const number = hir.numbers[index];
  return number === i32OfFloat(number);
}

class TermsRead implements Value {
  constructor(
    public most: u64,
    public ranOut: boolean,
  ) {}
}

function isSumWithProduct(hir: Pinned<FileInInArena>, value: ExprId, read: Pinned<TermsRead>): boolean {
  const terms = pinned(vecOf<u32>([value]));
  const end = read.most;
  for (let i: u64 = 0n; i < end; i++) {
    if (terms.length === 0) return false;
    const term = terms.pop();
    const kind = hir.exprs[term].kind;
    if (kind.kind === ExprKindTag.Binary && (kind.op === BinOp.Mul || kind.op === BinOp.Div || kind.op === BinOp.Pow)) return true;
    if (kind.kind === ExprKindTag.Binary && (kind.op === BinOp.Add || kind.op === BinOp.Sub)) terms.pushAll(kind.left, kind.right);
  }
  if (terms.length !== 0) read.ranOut = true;
  return false;
}

function isGivenProduct(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, symbol: SymbolId, read: Pinned<TermsRead>): boolean {
  const all = bound.symbol(symbol).decls;
  let found: boolean = false;
  for (const item of all) {
    if (item.kind === DeclKind.Var) {
      const name = item.value;
      const x = bound.patParent[name];
      if (x.kind === PatParentKind.Var) {
        const variable = x.value;
        const initializer = exprIdSome(hir.varDecls[variable].init);
        if (initializer !== null && isSumWithProduct(hir, initializer, read)) {
          found = true;
          break;
        }
      }
    }
  }
  if (found) return true;
  const boundFound = bound.storesTo(symbol).some(item => {
    const use = findUse(hir, bound, item.target);
    if (use.kind !== UseKind.Stored) return false;
    const op = use.op !== 255 ? (use.op as BinOp) : null;
    const value = use.value;
    if (op === null) return isSumWithProduct(hir, value, read);
    if (op === BinOp.Mul || op === BinOp.Div || op === BinOp.Pow) return true;
    return false;
  });
  return boundFound;
}

function findEnclosingSum(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, operand: ExprId): ExprId | null {
  const parentOfExpr = bound.parentOfExpr(operand);
  if (parentOfExpr.kind !== ParentKind.Expr) return null;
  const parent = parentOfExpr.value;
  const parent2 = exprIdSome(parent);
  if (parent2 === null) return null;
  const kind = hir.exprs[parent2].kind;
  const isSum = kind.kind === ExprKindTag.Binary && (kind.op === BinOp.Add || kind.op === BinOp.Sub);
  return isSum ? parent2 : null;
}

/** `list[i] | 0` and `~~list[i]` cut a number of any kind. They do not say that the list holds whole numbers. */
function isTruncatedElement(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, value: ExprId): boolean {
  if (hir.exprs[value].kind.kind !== ExprKindTag.Index) return false;
  const parentOfExpr = bound.parentOfExpr(value);
  const exprId = parentOfExpr.kind === ParentKind.Expr ? exprIdSome(parentOfExpr.value) : null;
  if (exprId === null) return false;
  const parent = exprId;
  const kind = hir.exprs[parent].kind;
  if (kind.kind === ExprKindTag.Binary && (kind.op === BinOp.BitOr || kind.op === BinOp.Shr)) {
    const { left, right } = kind;
    if (left !== value) return false;
    const kind2 = hir.exprs[right].kind;
    return kind2.kind === ExprKindTag.Number && hir.numbers[kind2.value] === 0;
  }
  if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.BitNot) {
    const parentOfExpr = bound.parentOfExpr(parent);
    const exprId = parentOfExpr.kind === ParentKind.Expr ? exprIdSome(parentOfExpr.value) : null;
    if (exprId === null) return false;
    const kind2 = hir.exprs[exprId].kind;
    return kind2.kind === ExprKindTag.Unary && kind2.op === UnOp.BitNot;
  }
  return false;
}

function isUsedAsInt32(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  number: ExprId,
  answers: Pinned<HashMap<ExprId, boolean, typeof OfExprId>>,
): boolean {
  const walked = pinned(new Vec<u32>(64));
  let operand: ExprId = number;
  let answer: boolean;
  outer: for (;;) {
    const use = findUse(hir, bound, operand);
    switch (use.kind) {
      case UseKind.Int32:
      case UseKind.Key:
        answer = true;
        break outer;
      case UseKind.Stored:
        if (use.op !== 255) {
          const op = use.op as BinOp;
          answer = yieldsInt32(op) || op === BinOp.UShr;
          break outer;
        }
        if (use.op === 255) {
          answer = false;
          break outer;
        }
        unreachable();
      case UseKind.AddedTo:
      case UseKind.Number: {
        const exprId = findEnclosingSum(hir, bound, operand);
        if (exprId !== null) {
          const known = answers.lookUp(exprId);
          if (known !== undefined) {
            answer = known;
            break outer;
          }
          walked.push(exprId);
          operand = exprId;
        } else {
          answer = false;
          break outer;
        }
        break;
      }
      case UseKind.Nothing:
      case UseKind.PassedOn:
      case UseKind.Initializes:
      case UseKind.Destructured:
      case UseKind.Member:
      case UseKind.Keyed:
      case UseKind.Called:
      case UseKind.Argument:
      case UseKind.Iterated:
      case UseKind.Object:
      case UseKind.Updated:
      case UseKind.ComparedWith:
        answer = false;
        break outer;
    }
  }
  for (const item of walked.all()) answers.insert(item, answer);
  return answer;
}

function findNameOfFunction(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, function_: FnId): SymbolId | null {
  const owner = bound.fns[function_].owner;
  switch (owner.kind) {
    case FnOwnerKind.Stmt:
      return symbolIdSome(bound.fnSymbol[function_]);
    case FnOwnerKind.Expr: {
      const expression = owner.value;
      const parentOfExpr = bound.parentOfExpr(expression);
      if (parentOfExpr.kind === ParentKind.VarInit) {
        const declaration = parentOfExpr.value;
        return findInitializedSymbol(bound, hir.varDecls[declaration].pat);
      }
      return null;
    }
    case FnOwnerKind.None:
    case FnOwnerKind.Member:
    case FnOwnerKind.Type:
      return null;
  }
}

/** `key` of `{ key: expression }`, and whether the literal is stored as a prototype. */
function findNameInLiteral(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, expression: ExprId): [SemaAtom, boolean] | null {
  const parentOfExpr = bound.parentOfExpr(expression);
  if (parentOfExpr.kind !== ParentKind.Prop) return null;
  const property = parentOfExpr.value;
  const kind = hir.props[property].kind;
  const key = hir.props[property].key;
  if (!((kind === PropKind.Method || kind === PropKind.Init) && key.kind === PropKeyKind.Name)) return null;
  const name = key.value;
  const literal = bound.propOwner[property];
  const storedUnder = findNameStoredUnder(hir, bound, literal);
  return [name, storedUnder === prototype];
}

/** `key` of `object.key = expression`. */
function findNameStoredUnder(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, expression: ExprId): SemaAtom | null {
  const parentOfExpr = bound.parentOfExpr(expression);
  if (parentOfExpr.kind !== ParentKind.Expr) return null;
  const store = parentOfExpr.value;
  const exprId = exprIdSome(store);
  if (exprId === null) return null;
  const kind = hir.exprs[exprId].kind;
  if (!(kind.kind === ExprKindTag.Assign && kind.op === 255)) return null;
  const { target, value } = kind;
  const key = fileInMemberKey(hir, target);
  if (key !== null && key[1].kind === MemberKeyKind.Name) {
    const name = getValueOfMemberKey(key[1]);
    if (value === expression) return name;
  }
  return null;
}

function findArgumentOfCall(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  firstSpreadArguments: Pinned<HashMap<ExprId, u32, typeof OfExprId>>,
  callee: ExprId,
  index: usize,
): ExprId | null {
  const parentOfExpr = bound.parentOfExpr(callee);
  if (parentOfExpr.kind !== ParentKind.Expr) return null;
  const call = parentOfExpr.value;
  const call2 = exprIdSome(call);
  if (call2 === null) return null;
  const key = fileInMemberKey(hir, call2);
  if (key !== null && key[1].kind === MemberKeyKind.Name && getValueOfMemberKey(key[1]) === atomCall) {
    const object = key[0];
    if (object === callee) return findArgumentOfCall(hir, bound, firstSpreadArguments, call2, index + 1);
  }
  const kind = hir.exprs[call2].kind;
  if (kind.kind !== ExprKindTag.Call) return null;
  const site = kind.value;
  const node = hir.calls[site];
  if (node.callee !== callee) return null;
  const entry = firstSpreadArguments.entry(call2);
  let x: Aim<u32>;
  if (entry.kind === EntryKind.Occupied) {
    const it = entry.value;
    const at = it.at;
    x = oneOf(it.rows.values.room, at);
  } else {
    const it = entry.value;
    const range = node.args.range();
    const all = hir.ids;
    const [from, to] = range;
    const spread = positionFrom(from, to, i => {
      const it = exprIdFrom(all[i]);
      return hir.exprs[it].kind.kind === ExprKindTag.Spread;
    });
    const at = it.rows.add(it.hash, it.key, spread !== null ? spread >>> 0 : 0xffffffff);
    x = oneOf(it.rows.values.room, at);
  }
  const firstSpread = aimed<u32>(x);
  if (firstSpread <= index) return null;
  if (index < node.args.len) return fileInIdAt(hir, node.args, index);
  return EXPR_ID_NONE;
}

function findParameter(parameters: Lasting<SigParam[]>, index: usize): SigParam | null {
  "use inline";
  return index < parameters.length && !parameters[index].rest ? parameters[index] : null;
}

class CallWithReceiver implements Value {
  constructor(
    readonly signature: SigId,
    readonly takesArgumentList: boolean,
  ) {}
}

/** The functions that a file lays under names, and its calls by name. */
export class MethodsByName implements Value {
  constructor(
    readonly functions: Inline<Pinned<HashMap<SemaAtom, Pinned<BearersOfName>, typeof OfU32, Records<BearersOfName>>>>,
    /** The same within one function: a bundle holds modules, and two of them may hold one library. */
    readonly functionsWithin: Inline<Pinned<HashMap<[SemaAtom, FnId], Pinned<BearersOfName>, typeof OfU32AndU322, Records<BearersOfName>>>>,
    readonly names: Inline<Pinned<HashMap<FnId, SemaAtom, typeof OfFnId>>>,
    readonly callees: Inline<Pinned<HashMap<FnId, Pinned<Vec<ExprId>>, typeof OfFnId>>>,
    /** The methods of literals that are no prototypes, and the calls under their names. */
    readonly namesInLiterals: Inline<Pinned<HashMap<FnId, SemaAtom, typeof OfFnId>>>,
    readonly calleesByName: Inline<Pinned<HashMap<SemaAtom, Pinned<Vec<ExprId>>, typeof OfU32>>>,
  ) {}

  static default(): MethodsByName {
    "use inline";
    return new MethodsByName(
      /* functions */ HashMap.default2_2(OfU32),
      /* functionsWithin */ HashMap.default2_2(OfU32AndU322),
      /* names */ HashMap.default2(OfFnId),
      /* callees */ HashMap.default2(OfFnId),
      /* namesInLiterals */ HashMap.default2(OfFnId),
      /* calleesByName */ HashMap.default2(OfU32),
    );
  }

  /** The one function that bears the name in the nearest scope around the call in which any does. */
  findNearest(this: Pinned<MethodsByName>, bound: Pinned<BoundInInArena>, name: SemaAtom, length: usize, around: FnId | null): FnId | null {
    if (around === null) return null;
    let scope: FnId = around;
    while (scope !== FN_ID_NONE) {
      const k = scope;
      const nearest = this.functionsWithin.lookUp([name, k]);
      if (nearest !== undefined) {
        return nearest.find(length);
      }
      scope = bound.fns[scope].enclosing;
    }
    const finish = this.functions.lookUp(name);
    if (finish === undefined) return null;
    return finish.find(length);
  }
}

/** The only function under a name, and the only one of each number of parameters. */
class BearersOfName implements Value {
  constructor(
    public only: FnId | null,
    public areSeveral: boolean,
    readonly byLength: Inline<Pinned<Vec<[usize, FnId | null]>>>,
  ) {}

  moved(): BearersOfName {
    return new BearersOfName(this.only, this.areSeveral, this.byLength.moved());
  }

  become(this: Pinned<BearersOfName>, other: BearersOfName): void {
    this.only = other.only;
    this.areSeveral = other.areSeveral;
    this.byLength.become(other.byLength);
  }

  static default(): BearersOfName {
    "use inline";
    return new BearersOfName(null, false, new Vec<[usize, u32 | null]>(64));
  }

  add(this: Pinned<BearersOfName>, function_: FnId, length: usize): void {
    this.areSeveral ||= this.only !== null;
    this.only = function_;
    const all = this.byLength.all();
    let found: One<[usize, u32 | null]> | null = null;
    for (let i = 0; i < all.length; i++) {
      if (all[i][0] === length) {
        found = oneOf(all, i);
        break;
      }
    }
    if (found !== null) {
      found[0] = [found[0][0], null];
      return;
    }
    this.byLength.push([length, function_]);
  }

  find(this: Pinned<BearersOfName>, length: usize): FnId | null {
    if (!this.areSeveral) return this.only;
    const all = this.byLength.all();
    let same: [usize, u32 | null] | null = null;
    for (const item of all) {
      if (item[0] === length) {
        same = item;
        break;
      }
    }
    return same !== null ? same[1] : null;
  }
}

/** What the calls in the file of a function pass to one of its parameters. */
class ArgumentsGiven implements Value {
  constructor(
    readonly written: Pinned<Vec<ExprId>>,
    /** The function is exported, or mentioned where it is not called. */
    readonly othersMayCall: boolean,
    readonly areCallsByName: boolean,
  ) {}
}

/** The classes and constructor functions of a file that declare a member. */
class ClassesWithMember implements Value {
  constructor(
    /** Those that declare it on their prototype, and whether as a method. */
    readonly onPrototype: Inline<Pinned<Vec<[ClassDeclaration, boolean]>>>,
    readonly inInstances: Inline<Pinned<Vec<ClassDeclaration>>>,
    public isBuiltinName: boolean | null,
  ) {}

  moved(): ClassesWithMember {
    return new ClassesWithMember(this.onPrototype.moved(), this.inInstances.moved(), this.isBuiltinName);
  }

  become(this: Pinned<ClassesWithMember>, other: ClassesWithMember): void {
    this.onPrototype.become(other.onPrototype);
    this.inInstances.become(other.inInstances);
    this.isBuiltinName = other.isBuiltinName;
  }

  static default(): ClassesWithMember {
    "use inline";
    return new ClassesWithMember(new Vec<[ClassDeclaration, boolean]>(64), new Vec<ClassDeclaration>(64), null);
  }

  count(this: Pinned<ClassesWithMember>): usize {
    return this.onPrototype.length + this.inInstances.length;
  }

  mayBeDeclaredBy(this: Pinned<ClassesWithMember>, class_: ClassDeclaration, member: Pinned<Member>): boolean {
    const found = searchBy(this.onPrototype.all(), x => classDeclarationCmp(x[0], class_));
    return (
      (!(found instanceof ThrownUsize) && this.onPrototype.room[found][1] === memberIsCalled(member)) ||
      !(searchBy(this.inInstances.all(), x => classDeclarationCmp(x, class_)) instanceof ThrownUsize)
    );
  }
}

export class MembersOfClasses implements Value {
  constructor(
    readonly byName: Inline<Pinned<HashMap<SemaAtom, Pinned<ClassesWithMember>, typeof OfU32, Records<ClassesWithMember>>>>,
    /** The literals with a property under a name that a prototype has. */
    public literals: Pinned<HashMap<SemaAtom, Pinned<Vec<ExprId>>, typeof OfU32>> | null,
  ) {}

  moved(): MembersOfClasses {
    return new MembersOfClasses(this.byName.moved(), this.literals);
  }

  static default(): MembersOfClasses {
    return new MembersOfClasses(HashMap.default2_2(OfU32), null);
  }

  addToPrototype(this: Pinned<MembersOfClasses>, name: SemaAtom, class_: ClassDeclaration, isMethod: boolean): void {
    const classesWithMember = this.byName.getOrInsertWith(name, () => ClassesWithMember.default());
    const listed = classesWithMember.onPrototype;
    const last = listed.length - 1;
    if (listed.length > 0 && equalsClassDeclaration(listed.room[last][0], class_)) {
      listed.room[last] = [listed.room[last][0], either(listed.room[last][1], isMethod)];
      return;
    }
    listed.push([class_, isMethod]);
  }

  addToInstances(this: Pinned<MembersOfClasses>, name: SemaAtom, class_: ClassDeclaration): void {
    const classesWithMember = this.byName.getOrInsertWith(name, () => ClassesWithMember.default());
    classesWithMember.inInstances.push(class_);
  }
}

const enum BaseClassKind {
  None,
  InFile,
  Elsewhere,
}
type BaseClass =
  | { readonly kind: BaseClassKind.None }
  | { readonly kind: BaseClassKind.InFile; readonly value: ClassDeclaration }
  | { readonly kind: BaseClassKind.Elsewhere };

export class OfInferredFromUseSubject {
  static hashOne(self: Subject): u64 {
    "use inline";
    return partsHashOne<Subject>(self, subjectHash_36);
  }

  static eq(self: Subject, other: Subject): boolean {
    "use inline";
    return subjectEq(self, other);
  }
}
